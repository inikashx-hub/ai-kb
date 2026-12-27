import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  selectRunnableQueueCandidates,
  planNextRunSlice,
  clampMaxRunSteps,
} from '../src/research/agents/run-state';
import {
  buildTextModelAttemptSequence,
  createCooldownTracker,
  planProactiveModelCascade,
  selectDeterministicModelCascade,
} from '../src/research/agents/gemini-cascade';
import { accumulateUsageMetadata } from '../src/research/agents/gemini-usage';
import {
  computeQuotaPressureSnapshot,
  createPilotBanditRouter,
  createCscrRouter,
  classifyRoundStepRole,
} from '../src/research/agents/cascade-routers';
import {
  classifyToolFailureDiagnostic,
  repairToolArgumentsFromSchema,
  createSelfHealingController,
} from '../src/research/agents/self-healing';
import {
  wrapExecuteCallBatchWithSelfHealing,
  wrapExecuteCallBatchWithSpeculativeCache,
  estimateHarnessPromptChars,
} from '../src/research/agents/harness-wrappers';
import {
  compactLoopContents,
  buildLoopCheckpoint,
  planWorkerSliceExecution,
  createRepeatCallDetector,
} from '../src/research/agents/agent-loop';
import {
  sanitizeCheckpointTokens,
  resolvePreferenceChoiceSelection,
  validateAndAuthorizeToolApprovalCore,
} from '../src/research/agents/agent-runtime';
import { runManagedToolLoop } from '../src/research/agents/managed-agent-harness';
import { createSpeculativeToolCache } from '../src/research/agents/speculative-tool-cache';
import { maskOldToolResponsesForPrompt } from '../src/research/agents/observation-masking';
import * as compactionBarrel from '../src/research/agents/agent-loop-compaction';
import * as harnessWrappersBarrel from '../src/research/agents/harness-wrappers';
import * as agentsIndexBarrel from '../src/research/agents/index';

// ---------------------------------------------------------------------------
// Config & Helpers
// ---------------------------------------------------------------------------

const REPORT_PATH = path.resolve('benchmarks/phase7-audit-report.json');
const FAST_MODEL = 'gemini-3.5-flash-lite';
const EVAL_MODEL = 'gemini-helium';

const MODEL_RATES: Record<string, { inputPerM: number; outputPerM: number }> = {
  'gemini-3.5-flash-lite': { inputPerM: 0.10, outputPerM: 0.40 },
  'gemini-helium': { inputPerM: 0.25, outputPerM: 1.50 },
};

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('ERROR: GEMINI_API_KEY is not set.');
  process.exit(1);
}

const ai = new GoogleGenAI({
  apiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface LiveCallRecord {
  label: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  totalTokens: number;
  estCostUsd: number;
  textPreview?: string;
  error?: string;
}

const liveCalls: LiveCallRecord[] = [];

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
function round4(n: number) {
  return Math.round(n * 10_000) / 10_000;
}
function round6(n: number) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function estimateCostUsd(model: string, inputTokens: number, outputTokens: number, thoughtTokens: number): number {
  const rate = MODEL_RATES[model] ?? MODEL_RATES['gemini-helium'];
  return round6((inputTokens / 1_000_000) * rate.inputPerM + ((outputTokens + thoughtTokens) / 1_000_000) * rate.outputPerM);
}

function benchUs(label: string, iters: number, fn: () => unknown) {
  const warm = Math.min(15, Math.max(2, Math.floor(iters * 0.1)));
  for (let i = 0; i < warm; i += 1) fn();
  const heapBefore = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  for (let i = 0; i < iters; i += 1) fn();
  const elapsedMs = performance.now() - t0;
  const heapAfter = process.memoryUsage().heapUsed;
  return {
    label,
    iters,
    totalMs: round4(elapsedMs),
    avgUs: round2((elapsedMs * 1000) / iters),
    avgMs: round4(elapsedMs / iters),
    heapDeltaKb: round2((heapAfter - heapBefore) / 1024),
  };
}

async function callGemini(opts: {
  label: string;
  model?: string;
  input: string;
  systemInstruction?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium';
  schema?: Record<string, any>;
  tools?: any[];
}): Promise<{ record: LiveCallRecord; text: string; raw?: any }> {
  const model = opts.model || FAST_MODEL;
  const t0 = performance.now();
  try {
    const req: Record<string, any> = {
      model,
      input: opts.input,
      store: false,
      generation_config: {
        thinking_level: opts.thinkingLevel || (model === FAST_MODEL ? 'minimal' : 'low'),
      },
    };
    if (opts.systemInstruction) req.system_instruction = opts.systemInstruction;
    if (opts.schema) {
      req.response_format = {
        type: 'text',
        mime_type: 'application/json',
        schema: opts.schema,
      };
    }
    if (opts.tools) req.tools = opts.tools;

    const res: any = await ai.interactions.create(req as any);
    const latencyMs = Math.round(performance.now() - t0);
    const usage = res?.usage || {};
    const inputTokens = Number(usage.total_input_tokens ?? usage.initial_input_tokens ?? usage.input_tokens ?? 0);
    const outputTokens = Number(usage.total_output_tokens ?? usage.output_tokens ?? 0);
    const thoughtTokens = Number(usage.total_thought_tokens ?? usage.thought_tokens ?? 0);
    const cachedTokens = Number(usage.total_cached_tokens ?? usage.cached_tokens ?? 0);
    const totalTokens = Number(usage.total_tokens ?? inputTokens + outputTokens + thoughtTokens);
    const text = String(res?.output_text ?? '').trim();
    const record: LiveCallRecord = {
      label: opts.label,
      model,
      ok: true,
      latencyMs,
      inputTokens,
      outputTokens,
      thoughtTokens,
      cachedTokens,
      totalTokens,
      estCostUsd: estimateCostUsd(model, inputTokens, outputTokens, thoughtTokens),
      textPreview: text.slice(0, 240),
    };
    liveCalls.push(record);
    console.log(`      [LIVE OK] ${opts.label} (${model}) ${latencyMs}ms | in=${inputTokens} out=${outputTokens} thought=${thoughtTokens} | $${record.estCostUsd}`);
    return { record, text, raw: res };
  } catch (err: any) {
    const latencyMs = Math.round(performance.now() - t0);
    const record: LiveCallRecord = {
      label: opts.label,
      model,
      ok: false,
      latencyMs,
      inputTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      estCostUsd: 0,
      error: String(err?.message || err).slice(0, 400),
    };
    liveCalls.push(record);
    console.log(`      [LIVE ERR] ${opts.label} (${model}) ${latencyMs}ms | ${record.error?.slice(0, 140)}`);
    return { record, text: '' };
  }
}

function makeConversationTurns(turnPairs: number, payloadChars = 1500) {
  const contents: any[] = [
    { role: 'user', parts: [{ text: 'Research Indian Polity Article 368 amendment procedures and compare Basic Structure rulings.' }] },
  ];
  for (let i = 0; i < turnPairs; i += 1) {
    const callId = `call_${i}`;
    contents.push({
      role: 'model',
      parts: [{ functionCall: { id: callId, name: 'kb_search', args: { query: `article 368 ruling ${i}`, limit: 5 } } }],
    });
    const filler = `Passage ${i}: Article 368 governs constitutional amendments. Kesavananda Bharati (1973) established Basic Structure doctrine. `.repeat(
      Math.max(1, Math.ceil(payloadChars / 118))
    ).slice(0, payloadChars);
    contents.push({
      role: 'user',
      parts: [{ functionResponse: { id: callId, name: 'kb_search', response: { result: { ok: true, docId: `doc_${i}`, snippet: filler } } } }],
    });
  }
  return contents;
}

// ---------------------------------------------------------------------------
// 1. Static Module & Export Inventory
// ---------------------------------------------------------------------------

const PHASE7_FILES = [
  'src/research/agents/managed-agent-harness.ts',
  'src/research/agents/cascade-routers.ts',
  'src/research/agents/agent-runtime.ts',
  'src/research/agents/agent-loop.ts',
  'src/research/agents/harness-wrappers.ts',
  'src/research/agents/gemini-cascade.ts',
  'src/research/agents/self-healing.ts',
  'src/research/agents/gemini-usage.ts',
  'src/research/agents/run-state.ts',
  'src/research/agents/agent-loop-compaction.ts',
];

const EXTRACTED_HARNESS_HELPERS = [
  'src/research/agents/harness-helpers.ts',
  'src/research/agents/harness-plan-cache.ts',
  'src/research/agents/harness-state-helpers.ts',
  'src/research/agents/harness-types.ts',
];

function measureFileMetrics(rel: string) {
  const src = fs.readFileSync(rel, 'utf8');
  const linesArr = src.split(/\r?\n/);
  const lines = linesArr.length;
  const bytes = Buffer.byteLength(src, 'utf8');
  const anyCount = (src.match(/(?::\s*any\b|\bas\s+any\b|<any>)/g) || []).length;
  let catchTotal = 0;
  let emptyCatch = 0;
  let loggedCatch = 0;
  let handledCatch = 0;
  let silentCatch = 0;
  for (let i = 0; i < linesArr.length; i += 1) {
    if (/\bcatch\b/.test(linesArr[i])) {
      catchTotal += 1;
      const win = linesArr.slice(i, i + 16).join(' ');
      const winShort = linesArr.slice(i, i + 3).join(' ');
      if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(winShort)) emptyCatch += 1;
      else if (/logSwallowed|console\.(warn|error)/.test(linesArr.slice(i, i + 6).join(' '))) loggedCatch += 1;
      else if (/\bthrow\b|lastErr\s*=|response:\s*\{\s*result:\s*\{\s*error:|new URL\(|return String\(/.test(win) || /return fallback;/.test(winShort)) handledCatch += 1;
      else silentCatch += 1;
    }
  }
  const exportedDecls = (src.match(/^export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+\w+/gm) || []).length;
  const reexports = (src.match(/^export\s+(?:\*|\{)/gm) || []).length;
  return {
    module: path.basename(rel, '.ts'),
    path: rel,
    lines,
    bytes,
    anyCount,
    catchTotal,
    emptyCatch,
    loggedCatch,
    handledCatch,
    silentCatch,
    exportedDecls,
    reexports,
  };
}

function collectStaticMetrics() {
  return PHASE7_FILES.map(measureFileMetrics);
}

function collectExtractedHelperMetrics() {
  return EXTRACTED_HARNESS_HELPERS.map(measureFileMetrics);
}

// ---------------------------------------------------------------------------
// 2. Empirical Time & Space Complexity Benchmarks
// ---------------------------------------------------------------------------

async function runBenchmarks() {
  // --- run-state ---
  const mkJobs = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `job_${i}`,
      status: i % 5 === 0 ? 'running' : 'queued',
      queueSeq: i % 2 === 0 ? i : null,
      createdAt: new Date(1_700_000_000_000 + (n - i) * 1000).toISOString(),
    }));
  const runStateBenches = [
    ...[10, 50, 200].map(n => {
      const jobs = mkJobs(n);
      return benchUs(`selectRunnableQueueCandidates(N=${n})`, Math.max(200, Math.floor(4000 / Math.max(1, n / 10))), () =>
        selectRunnableQueueCandidates(jobs, { maxConcurrent: 4 })
      );
    }),
    benchUs('planNextRunSlice', 10000, () =>
      planNextRunSlice({ currentRound: 3, maxSteps: 12, sliceRounds: 2, roundsExecutedInSlice: 2 })
    ),
    benchUs('clampMaxRunSteps', 10000, () => clampMaxRunSteps(24)),
  ];

  // --- gemini-cascade ---
  const tracker = createCooldownTracker();
  tracker.syncKeys(['k1', 'k2', 'k3', 'k4', 'k5']);
  const cascadeBenches = [
    ...[1, 3, 10].map(k => {
      const keys = Array.from({ length: k }, (_, i) => `key_${i}`);
      return benchUs(`buildTextModelAttemptSequence(K=${k})`, 2000, () =>
        buildTextModelAttemptSequence({ keys, primaryModel: 'gemini-4-hydrogen', fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'] })
      );
    }),
    benchUs('planProactiveModelCascade(K=5)', 1000, () =>
      planProactiveModelCascade({
        keys: ['k1', 'k2', 'k3', 'k4', 'k5'],
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
        taskQuery: 'Compare Article 14 and Article 21 jurisprudence',
        round: 1,
      })
    ),
    benchUs('selectDeterministicModelCascade(3 models)', 5000, () =>
      selectDeterministicModelCascade({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
        round: 1,
        hasToolResults: true,
        stepRole: 'tool_output_parsing',
      })
    ),
  ];

  // --- gemini-usage ---
  const escBenches = [
    benchUs('accumulateUsageMetadata(100 calls)', 1000, () => {
      const acc = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      for (let i = 0; i < 100; i += 1) {
        accumulateUsageMetadata(acc, { promptTokenCount: 120, candidatesTokenCount: 80, totalTokenCount: 200 });
      }
    }),
  ];

  // --- cascade-routers ---
  const bandit = createPilotBanditRouter();
  const cscr = createCscrRouter();
  for (let i = 0; i < 72; i += 1) {
    cscr.recordContrastiveOutcome({
      model: i % 3 === 0 ? 'gemini-4-hydrogen' : i % 3 === 1 ? 'gemini-3.8-flash' : 'gemini-3.5-flash-lite',
      stepRole: i % 2 === 0 ? 'tool_output_parsing' : 'planning',
      ok: i % 5 !== 0,
      latencyMs: 900 + i * 20,
    });
  }
  const routerBenches = [
    benchUs('bandit.selectModelCascade(5 arms)', 1000, () =>
      bandit.selectModelCascade({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
        taskQuery: 'List the fundamental duties under Article 51A',
        round: 1,
        hasToolResults: true,
      })
    ),
    benchUs('bandit.recordOutcome(d=8, gamma=0.94)', 500, () =>
      bandit.recordOutcome({
        model: 'gemini-3.8-flash',
        ok: true,
        latencyMs: 1400,
        taskQuery: 'Compare federal and unitary features',
        round: 1,
      })
    ),
    benchUs('cscr.routeStep(E=72 k-NN)', 500, () =>
      cscr.routeStep({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
        taskQuery: 'Summarize tool output',
        round: 1,
      })
    ),
    benchUs('classifyRoundStepRole', 2000, () =>
      classifyRoundStepRole({
        round: 1,
        taskQuery: 'Implement pagination handler in TypeScript',
        activeContents: makeConversationTurns(2, 200),
      })
    ),
  ];

  // --- self-healing ---
  const mkSchema = (p: number) => {
    const props: Record<string, any> = {};
    for (let i = 0; i < p; i += 1) {
      props[`field_${i}`] = { type: i % 3 === 0 ? 'integer' : i % 3 === 1 ? 'boolean' : 'string' };
    }
    return { type: 'object', properties: props, required: ['field_0'] };
  };
  const selfHealBenches = [
    benchUs('classifyToolFailureDiagnostic', 5000, () =>
      classifyToolFailureDiagnostic({ toolName: 'kb_search', result: { error: 'Invalid argument: limit must be integer' } })
    ),
    ...[5, 25, 60].map(p => {
      const schema = mkSchema(p);
      const rawArgs: Record<string, any> = {};
      for (let i = 0; i < p; i += 1) rawArgs[`field_${i}`] = i % 3 === 0 ? '42' : i % 3 === 1 ? 'true' : 'ok';
      return benchUs(`repairToolArgumentsFromSchema(P=${p})`, 1000, () =>
        repairToolArgumentsFromSchema({ toolName: 't', args: rawArgs, schema })
      );
    }),
  ];

  // --- harness-wrappers ---
  const hwCache = createSpeculativeToolCache({ maxEntries: 32 });
  const hwCachedExec = wrapExecuteCallBatchWithSpeculativeCache({
    speculativeCache: hwCache,
    workspaceId: 'bench',
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({ functionResponse: { id: c.id, name: c.name, response: { result: { ok: true, items: [1, 2, 3] } } } })),
      traceSteps: [],
    }),
  });
  await hwCachedExec({ calls: [{ id: 'c0', name: 'kb_search', args: { q: 'article 14' } }], round: 0 });
  const hwCacheIters = 500;
  const hwCacheWarm = 20;
  for (let i = 0; i < hwCacheWarm; i += 1) {
    await hwCachedExec({ calls: [{ id: `cw_${i}`, name: 'kb_search', args: { q: 'article 14' } }], round: 1 });
  }
  const hwCacheHeapBefore = process.memoryUsage().heapUsed;
  const hwCacheT0 = performance.now();
  for (let i = 0; i < hwCacheIters; i += 1) {
    await hwCachedExec({ calls: [{ id: `ch_${i}`, name: 'kb_search', args: { q: 'article 14' } }], round: 1 });
  }
  const hwCacheElapsedMs = performance.now() - hwCacheT0;
  const hwCacheHeapAfter = process.memoryUsage().heapUsed;
  const hwBenches = [
    {
      label: 'wrapSpeculativeCache(awaited cache hit overhead)',
      iters: hwCacheIters,
      totalMs: round4(hwCacheElapsedMs),
      avgUs: round2((hwCacheElapsedMs * 1000) / hwCacheIters),
      avgMs: round4(hwCacheElapsedMs / hwCacheIters),
      heapDeltaKb: round2((hwCacheHeapAfter - hwCacheHeapBefore) / 1024),
    },
    ...[4, 20, 60].map(pairs => {
      const contents = makeConversationTurns(pairs, 2000);
      return benchUs(`estimateHarnessPromptChars(T=${pairs * 2 + 1})`, 5000, () =>
        estimateHarnessPromptChars('System prompt', contents)
      );
    }),
  ];

  // --- agent-loop ---
  const loopBenches = [
    ...[4, 20, 60].map(pairs => {
      const contents = makeConversationTurns(pairs, 1200);
      const b = benchUs(`buildLoopCheckpoint(T=${pairs * 2 + 1})`, Math.max(10, Math.floor(150 / Math.max(1, pairs / 4))), () =>
        buildLoopCheckpoint({ jobId: 'j1', runId: 'r1', loopContents: contents, toolCalls: Array.from({ length: 10 }, (_, i) => ({ name: `t_${i}` })) })
      );
      const cp = buildLoopCheckpoint({ jobId: 'j1', runId: 'r1', loopContents: contents });
      const rawBytes = Buffer.byteLength(JSON.stringify(contents));
      const cpBytes = Buffer.byteLength(JSON.stringify(cp));
      return { ...b, rawContentsBytes: rawBytes, checkpointBytes: cpBytes, dualWriteExpansionRatio: round2(cpBytes / Math.max(1, rawBytes)) };
    }),
    benchUs('createRepeatCallDetector(100 checks)', 200, () => {
      const det = createRepeatCallDetector();
      for (let i = 0; i < 100; i += 1) {
        det.checkAndRecord([{ name: `tool_${i % 10}`, args: { q: `v_${i}`, a: i } }]);
      }
    }),
  ];

  // --- agent-runtime ---
  const deepPayload = {
    apiKey: 'AIzaSyFakeKey12345678901234567890123',
    nested: { authorization: 'Bearer sk-secret-token-12345', data: 'normal study text', arr: Array.from({ length: 20 }, (_, i) => ({ k: i, cap: 'cap_handle_abc' })) },
  };
  const runtimeBenches = [
    benchUs('sanitizeCheckpointTokens', 2000, () => sanitizeCheckpointTokens(deepPayload)),
    benchUs('resolvePreferenceChoiceSelection', 5000, () =>
      resolvePreferenceChoiceSelection({
        body: { selectedChoiceId: 'opt_1' },
        pendingAction: { choiceOptions: [{ id: 'opt_1', label: 'A', argsPatch: { mode: 'fast' } }] },
        pendingArgs: { target: 'x' },
      })
    ),
  ];

  // --- managed-agent-harness ---
  const oneTurnStart = performance.now();
  const oneTurnIters = 25;
  for (let i = 0; i < oneTurnIters; i += 1) {
    await runManagedToolLoop({
      keys: ['fake-key-1'],
      primaryModel: 'gemini-3.5-flash-lite',
      fallbackModels: [],
      contents: [{ role: 'user', parts: [{ text: 'What is Article 14?' }] }],
      generateRound: async () => ({ text: 'Equality before law.', functionCalls: [] }),
      executeCallBatch: async () => ({ paused: false, responseParts: [], traceSteps: [] }),
    });
  }
  const oneTurnAvgMs = round4((performance.now() - oneTurnStart) / oneTurnIters);

  const fiveRoundStart = performance.now();
  const fiveRoundIters = 15;
  for (let i = 0; i < fiveRoundIters; i += 1) {
    let rnd = 0;
    await runManagedToolLoop({
      keys: ['fake-key-1'],
      primaryModel: 'gemini-3.5-flash-lite',
      fallbackModels: [],
      contents: [{ role: 'user', parts: [{ text: 'Search and summarize.' }] }],
      generateRound: async () => {
        rnd += 1;
        if (rnd <= 4) {
          return {
            text: '',
            content: { role: 'model', parts: [{ functionCall: { id: `c${rnd}`, name: 'kb_search', args: { q: `term_${rnd}` } } }] },
            functionCalls: [{ id: `c${rnd}`, name: 'kb_search', args: { q: `term_${rnd}` } }],
          };
        }
        return { text: 'Done.', functionCalls: [] };
      },
      executeCallBatch: async ({ calls }: any) => ({
        paused: false,
        responseParts: calls.map((c: any) => ({ functionResponse: { id: c.id, name: c.name, response: { result: { ok: true, snippet: `Hit ${c.id}` } } } })),
        traceSteps: [],
      }),
    });
  }
  const fiveRoundAvgMs = round4((performance.now() - fiveRoundStart) / fiveRoundIters);

  const harnessBenches = [
    { label: 'runManagedToolLoop(1-turn no-tool cold overhead)', iters: oneTurnIters, avgMs: oneTurnAvgMs },
    { label: 'runManagedToolLoop(5-round 4-tool mocked overhead)', iters: fiveRoundIters, avgMs: fiveRoundAvgMs },
  ];

  const barrels = {
    compactionBarrelExports: Object.keys(compactionBarrel).length,
    harnessWrappersExports: Object.keys(harnessWrappersBarrel).length,
    agentsIndexExports: Object.keys(agentsIndexBarrel).length,
  };

  return {
    runStateBenches,
    cascadeBenches,
    escBenches,
    routerBenches,
    selfHealBenches,
    hwBenches,
    loopBenches,
    runtimeBenches,
    harnessBenches,
    barrels,
  };
}

// ---------------------------------------------------------------------------
// 3. Automated Correctness, Security & Invariant Probes
// ---------------------------------------------------------------------------

async function runBugProbes() {
  const probes: Array<{ id: string; module: string; severity: 'P0' | 'P1' | 'P2' | 'P3'; title: string; triggered: boolean; evidence: string }> = [];

  // RS-01: non-transitive comparator in selectRunnableQueueCandidates
  const rsItems = [
    { id: 'A', status: 'queued', queueSeq: 1, createdAt: '2026-01-01T00:00:03.000Z' },
    { id: 'B', status: 'queued', queueSeq: null, createdAt: '2026-01-01T00:00:02.000Z' },
    { id: 'C', status: 'queued', queueSeq: 2, createdAt: '2026-01-01T00:00:01.000Z' },
  ];
  const rsForward = selectRunnableQueueCandidates(rsItems, { maxConcurrent: 3 }).selected.map((x: any) => x.id);
  const rsReverse = selectRunnableQueueCandidates([...rsItems].reverse(), { maxConcurrent: 3 }).selected.map((x: any) => x.id);
  const expectedRsOrder = ['A', 'C', 'B'];
  probes.push({
    id: 'RS-01',
    module: 'run-state',
    severity: 'P2',
    title: 'selectRunnableQueueCandidates sort comparator is non-transitive when mixing queueSeq and null',
    triggered: JSON.stringify(rsForward) !== JSON.stringify(rsReverse) || JSON.stringify(rsForward) !== JSON.stringify(expectedRsOrder),
    evidence: `forwardOrder=${JSON.stringify(rsForward)}, reverseOrder=${JSON.stringify(rsReverse)}, expected=${JSON.stringify(expectedRsOrder)}`,
  });

  // RS-02: planNextRunSlice omits pauseForSlice: false on budget_exceeded
  const rsPlan = planNextRunSlice({ currentRound: 10, maxSteps: 10, sliceRounds: 2, roundsExecutedInSlice: 1 });
  probes.push({
    id: 'RS-02',
    module: 'run-state',
    severity: 'P3',
    title: 'planNextRunSlice omits explicit pauseForSlice field when reason === "budget_exceeded"',
    triggered: rsPlan.reason === 'budget_exceeded' && !('pauseForSlice' in rsPlan),
    evidence: `keys=${JSON.stringify(Object.keys(rsPlan))}, reason=${rsPlan.reason}`,
  });

  // PE-06 (retained in gemini-usage): accumulateUsageMetadata lets totalTokens: 0 overwrite sum
  const usageAcc = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  accumulateUsageMetadata(usageAcc, { input_tokens: 120, output_tokens: 80, total_tokens: 0 });
  probes.push({
    id: 'PE-06',
    module: 'gemini-usage',
    severity: 'P2',
    title: 'accumulateUsageMetadata lets rawTotal: 0 override non-zero input + output sum',
    triggered: usageAcc.inputTokens === 120 && usageAcc.outputTokens === 80 && usageAcc.totalTokens === 0,
    evidence: `acc=${JSON.stringify(usageAcc)}`,
  });

  // GC-01: buildTextModelAttemptSequence drops non-Set/non-Array Iterable
  const genSkip = (function* () { yield 'gemini-4-hydrogen'; })();
  const gcSeq = buildTextModelAttemptSequence({
    keys: ['k1'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash'],
    skippedModels: genSkip,
  });
  probes.push({
    id: 'GC-01',
    module: 'gemini-cascade',
    severity: 'P2',
    title: 'buildTextModelAttemptSequence silently ignores non-Set/non-Array Iterable<string> (generators, Map.keys())',
    triggered: gcSeq.some((s: any) => s.model === 'gemini-4-hydrogen'),
    evidence: `yieldedModels=${JSON.stringify(gcSeq.map((s: any) => s.model))} (expected gemini-4-hydrogen skipped)`,
  });

  // GC-02: createCooldownTracker.syncKeys wipes all cooldowns on key reorder
  const gcTracker = createCooldownTracker();
  gcTracker.syncKeys(['keyA', 'keyB']);
  gcTracker.recordFailure({ model: 'gemini-4-hydrogen', idx: 0, isFallbackModel: false }, { status: 429, message: 'quota exhausted' }, [], new Set());
  const beforePairs = gcTracker.getCooldownPairs().size;
  gcTracker.syncKeys(['keyB', 'keyA']);
  const afterPairs = gcTracker.getCooldownPairs().size;
  probes.push({
    id: 'GC-02',
    module: 'gemini-cascade',
    severity: 'P2',
    title: 'createCooldownTracker.syncKeys wipes all cooldowns & disabled keys when key order changes',
    triggered: beforePairs > 0 && afterPairs === 0,
    evidence: `cooldownPairsBeforeReorder=${beforePairs}, cooldownPairsAfterReorder=${afterPairs}`,
  });

  // CR-01: computeQuotaPressureSnapshot ignores tier escalation when tier="normal"
  const crSnap = computeQuotaPressureSnapshot({
    quotaSummary: { pct5hTotal: 0.98, tier: 'normal' },
  });
  probes.push({
    id: 'CR-01',
    module: 'cascade-routers',
    severity: 'P2',
    title: 'computeQuotaPressureSnapshot leaves tier="normal" even at 98% quota pressure',
    triggered: crSnap.pressure >= 0.95 && crSnap.tier === 'normal',
    evidence: `pressure=${crSnap.pressure}, isCritical=${crSnap.isCritical}, tier="${crSnap.tier}"`,
  });

  // CR-02: selectModelCascade pins flash_lite primaryModel even when forceEscalate=true
  const crBandit = createPilotBanditRouter();
  const crEsc = crBandit.selectModelCascade({
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    stepRoleInfo: { stepRole: 'error_recovery', recommendedTier: 'frontier', forceEscalate: true, allowDowngrade: false },
  });
  probes.push({
    id: 'CR-02',
    module: 'cascade-routers',
    severity: 'P1',
    title: 'selectModelCascade pins flash_lite primaryModel on forceEscalate instead of promoting frontier fallback',
    triggered: crEsc.selectedModel === 'gemini-3.5-flash-lite',
    evidence: `selectedModel=${crEsc.selectedModel}, reason=${crEsc.decisionReason}, ordered=${JSON.stringify(crEsc.orderedModels)}`,
  });

  // CR-03: selectModelCascade / routeStep drops generator skippedModels
  const crGen1 = (function* () { yield 'gemini-4-hydrogen'; })();
  const crGen2 = (function* () { yield 'gemini-4-hydrogen'; })();
  const crBRes = crBandit.selectModelCascade({ primaryModel: 'gemini-4-hydrogen', fallbackModels: ['gemini-3.8-flash'], skippedModels: crGen1 });
  const crCRes = createCscrRouter().routeStep({ primaryModel: 'gemini-4-hydrogen', fallbackModels: ['gemini-3.8-flash'], skippedModels: crGen2 });
  probes.push({
    id: 'CR-03',
    module: 'cascade-routers',
    severity: 'P2',
    title: 'selectModelCascade and cscr.routeStep silently ignore generator Iterable skippedModels',
    triggered: crBRes.orderedModels.includes('gemini-4-hydrogen') || crCRes.orderedModels.includes('gemini-4-hydrogen'),
    evidence: `banditOrdered=${JSON.stringify(crBRes.orderedModels)}, cscrOrdered=${JSON.stringify(crCRes.orderedModels)}`,
  });

  // CR-04: recordOutcome inflates lambdaDual on cheap flash_lite 503 error
  const crDualBandit = createPilotBanditRouter();
  const dualOut = crDualBandit.recordOutcome({
    model: 'gemini-3.5-flash-lite',
    ok: false,
    status: 503,
    err: { status: 503, message: 'Service overloaded' },
    quotaSummary: { pct5hTotal: 0.8 },
  });
  probes.push({
    id: 'CR-04',
    module: 'cascade-routers',
    severity: 'P2',
    title: 'recordOutcome pushes lambdaDual upward on cheap flash_lite 503 overload (penalizing healthy frontier later)',
    triggered: (dualOut?.dualLambda ?? 0) > 0,
    evidence: `obsModel=gemini-3.5-flash-lite (cost=0.14), quotaPressure=0.8, resultingDualLambda=${dualOut?.dualLambda}`,
  });

  // CR-05: classifyRoundStepRole under-counts combined errors (1 tool err + 1 trace err -> 1 instead of 2)
  const crRole = classifyRoundStepRole({
    round: 2,
    activeContents: [
      { role: 'user', parts: [{ text: 'run' }] },
      { role: 'user', parts: [{ functionResponse: { name: 'kb_search', response: { result: { error: 'validation failed: missing query' } } } }] },
    ],
    traceSteps: [{ status: 'error' }],
  });
  probes.push({
    id: 'CR-05',
    module: 'cascade-routers',
    severity: 'P2',
    title: 'classifyRoundStepRole under-counts 1 tool error + 1 trace error as 1, staying on flash_lite instead of escalating',
    triggered: crRole.stepRole === 'schema_repair' && crRole.recommendedTier === 'flash_lite',
    evidence: `stepRole=${crRole.stepRole}, recommendedTier=${crRole.recommendedTier}, recentErrorRounds=${crRole.diagnostics.recentErrorRounds}`,
  });

  // SH-01: repairToolArgumentsFromSchema alias silently overwrites exact key
  const shRepair = repairToolArgumentsFromSchema({
    toolName: 'search',
    args: { query: 'canonical value', QUERY: 'stale alias value' },
    schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  });
  probes.push({
    id: 'SH-01',
    module: 'self-healing',
    severity: 'P1',
    title: 'repairToolArgumentsFromSchema silently overwrites exact canonical key with alias key',
    triggered: shRepair.args.query !== 'canonical value',
    evidence: `input={query:"canonical value",QUERY:"stale alias value"} -> repairedArgs=${JSON.stringify(shRepair.args)}`,
  });

  // SH-02: classifyToolFailureDiagnostic false-positive malformed_args on bare word "expected"/"schema"
  const shDiag = classifyToolFailureDiagnostic({
    toolName: 'vm_exec',
    result: { error: 'Unexpected runtime state: expected database migration table to exist' },
  });
  probes.push({
    id: 'SH-02',
    module: 'self-healing',
    severity: 'P2',
    title: 'classifyToolFailureDiagnostic matches bare words "expected"/"schema", risking false-positive malformed_args retries',
    triggered: shDiag.category === 'malformed_args',
    evidence: `category=${shDiag.category}, retryable=${shDiag.retryable}, reason=${shDiag.reason}`,
  });

  // SH-03: connectorDriftCircuitThreshold never trips on repeated auto-healed schema drift
  const shCtrl = createSelfHealingController({ connectorDriftCircuitThreshold: 2, maxAttemptsPerRun: 10 });
  for (let i = 0; i < 4; i += 1) {
    shCtrl.recordHealAttempt({ callKey: `k_${i}`, connectorId: 'mcp:srv', category: 'schema_drift', tokensUsed: 10, verifiedOk: true });
  }
  const shDriftDecision = shCtrl.canAttemptHeal({ callKey: 'k_5', connectorId: 'mcp:srv', category: 'schema_drift' });
  probes.push({
    id: 'SH-03',
    module: 'self-healing',
    severity: 'P2',
    title: 'connectorDriftCircuitThreshold never increments when schema drift keeps getting auto-healed',
    triggered: shDriftDecision.allowed === true,
    evidence: `after 4 healed drift events (threshold=2): allowed=${shDriftDecision.allowed}, stats=${JSON.stringify(shCtrl.getStats())}`,
  });

  // SH-04: coerceValueToPropertySchema coerces "1"->true and "abc"->["abc"]
  const shCoerce = repairToolArgumentsFromSchema({
    toolName: 'filter',
    args: { flag: '1', tags: 'abc' },
    schema: { type: 'object', properties: { flag: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } } } },
  });
  probes.push({
    id: 'SH-04',
    module: 'self-healing',
    severity: 'P2',
    title: 'coerceValueToPropertySchema coerces string "1" to boolean true and "abc" to ["abc"]',
    triggered: shCoerce.args.flag === true && Array.isArray(shCoerce.args.tags),
    evidence: `repairedArgs=${JSON.stringify(shCoerce.args)}`,
  });

  // HW-01: wrapExecuteCallBatchWithSelfHealing auto-retries mutating tools deploy/log/approve/publish (inferred as "read")
  const hwAutoRetried: Record<string, number> = {};
  for (const tName of ['mcp__gh__deploy_prod', 'mcp__study__log_mock_scorecard', 'ws_mail_approve', 'mcp__cms__publish_post']) {
    let callsSeen = 0;
    const wExec = wrapExecuteCallBatchWithSelfHealing({
      controller: createSelfHealingController({ backoffMs: 0 }),
      toolDeclarations: [{ name: tName, parameters: { type: 'object', properties: { id: { type: 'integer' } } } }],
      executeCallBatch: async () => {
        callsSeen += 1;
        return {
          paused: false,
          responseParts: [{ functionResponse: { id: 'c1', name: tName, response: { result: { error: '429 rate limit exceeded, try again' } } } }],
          traceSteps: [],
        };
      },
    });
    await wExec({ calls: [{ id: 'c1', name: tName, args: { id: 1 } }], round: 0 });
    hwAutoRetried[tName] = callsSeen;
  }
  probes.push({
    id: 'HW-01',
    module: 'harness-wrappers',
    severity: 'P1',
    title: 'inferDefaultToolAccessLevel omits deploy/log/approve/publish, causing wrapExecuteCallBatchWithSelfHealing to auto-retry mutating tools',
    triggered: Object.values(hwAutoRetried).some(c => c > 1),
    evidence: `execCallsPerMutatingTool=${JSON.stringify(hwAutoRetried)}`,
  });

  // HW-02: wrapExecuteCallBatchWithSpeculativeCache caches { ok: false }, racBlocked, ifcBlocked results
  const hwPoisonResults: Record<string, { callsExecuted: number; secondWasCached: boolean }> = {};
  for (const [label, payload] of [
    ['okFalse', { ok: false, data: 'transient failure' }],
    ['racBlocked', { racBlocked: true, data: 'blocked by RAC' }],
    ['ifcBlocked', { ifcBlocked: true, data: 'blocked by IFC' }],
    ['http500', { httpStatus: 500, body: 'server err' }],
  ] as Array<[string, Record<string, unknown>]>) {
    let callsExecuted = 0;
    let cacheHits = 0;
    const cache = createSpeculativeToolCache({ maxEntries: 16 });
    const wCache = wrapExecuteCallBatchWithSpeculativeCache({
      speculativeCache: cache,
      workspaceId: 'probe',
      onSpeculativeCacheHit: () => { cacheHits += 1; },
      executeCallBatch: async ({ calls }: any) => {
        callsExecuted += 1;
        return {
          paused: false,
          responseParts: calls.map((c: any) => ({ functionResponse: { id: c.id, name: c.name, response: { result: payload } } })),
          traceSteps: [],
        };
      },
    });
    await wCache({ calls: [{ id: 'p1', name: 'ws_calendar_list_events', args: { q: label } }], round: 0 });
    await wCache({ calls: [{ id: 'p2', name: 'ws_calendar_list_events', args: { q: label } }], round: 1 });
    hwPoisonResults[label] = { callsExecuted, secondWasCached: cacheHits > 0 };
  }
  probes.push({
    id: 'HW-02',
    module: 'harness-wrappers',
    severity: 'P1',
    title: 'wrapExecuteCallBatchWithSpeculativeCache caches and replays { ok: false }, racBlocked, ifcBlocked, and httpStatus=500 read results',
    triggered: Object.values(hwPoisonResults).some(v => v.secondWasCached),
    evidence: JSON.stringify(hwPoisonResults),
  });

  // HW-03: wrapExecuteCallBatchWithSelfHealing drops earlier healed responseParts on HITL pause
  let hwCallCount = 0;
  const hwWrapped = wrapExecuteCallBatchWithSelfHealing({
    controller: createSelfHealingController({ backoffMs: 0 }),
    toolDeclarations: [{ name: 'read_item', parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } }],
    executeCallBatch: async ({ calls }: any) => {
      hwCallCount += 1;
      if (hwCallCount === 1) {
        return {
          paused: false,
          responseParts: [
            { functionResponse: { id: 'c1', name: 'read_item', response: { result: { error: 'Invalid argument: id must be integer' } } } },
            { functionResponse: { id: 'c2', name: 'read_item', response: { result: { error: 'Invalid argument: id must be integer' } } } },
          ],
          traceSteps: [],
        };
      }
      if (hwCallCount === 2) {
        return {
          paused: false,
          responseParts: [{ functionResponse: { id: 'c1', name: 'read_item', response: { result: { ok: true, value: 'healed-c1' } } } }],
          traceSteps: [],
        };
      }
      return { paused: true, pausedForApproval: true, approval: { toolName: calls[0].name }, responseParts: [], traceSteps: [] };
    },
  });
  const hwPauseOut: any = await hwWrapped({
    calls: [
      { id: 'c1', name: 'read_item', args: { id: '1' } },
      { id: 'c2', name: 'read_item', args: { id: '2' } },
    ],
    round: 0,
  });
  probes.push({
    id: 'HW-03',
    module: 'harness-wrappers',
    severity: 'P2',
    title: 'wrapExecuteCallBatchWithSelfHealing drops earlier healed responseParts when a retry pauses for HITL',
    triggered: hwPauseOut?.paused === true && (!Array.isArray(hwPauseOut.responseParts) || hwPauseOut.responseParts.length === 0),
    evidence: `paused=${hwPauseOut?.paused}, responsePartsLen=${hwPauseOut?.responseParts?.length ?? 0}, traceStepsLen=${hwPauseOut?.traceSteps?.length ?? 0}`,
  });

  // HW-04: estimateHarnessPromptChars counts huge functionResponse as flat 240 chars
  const bigRespChars = estimateHarnessPromptChars('', [
    { role: 'user', parts: [{ functionResponse: { name: 'kb_search', response: { result: { text: 'A'.repeat(20_000) } } } }] },
  ]);
  probes.push({
    id: 'HW-04',
    module: 'harness-wrappers',
    severity: 'P2',
    title: 'estimateHarnessPromptChars counts every functionResponse as flat 240 chars regardless of payload size',
    triggered: bigRespChars < 1000,
    evidence: `actualPayloadChars=20000+, estimatedChars=${bigRespChars}`,
  });

  // AL-01: buildLoopCheckpoint keeps OLDEST 48 toolCalls / 60 traceSteps
  const alCp = buildLoopCheckpoint({
    toolCalls: Array.from({ length: 60 }, (_, i) => ({ name: `tc_${i}` })),
    traceSteps: Array.from({ length: 80 }, (_, i) => ({ step: i })),
  });
  probes.push({
    id: 'AL-01',
    module: 'agent-loop',
    severity: 'P2',
    title: 'buildLoopCheckpoint slices oldest 48 toolCalls / 60 traceSteps (.slice(0, N)), dropping latest entries',
    triggered: alCp.toolCalls[0]?.name === 'tc_0' && !alCp.toolCalls.some((t: any) => t.name === 'tc_59'),
    evidence: `toolCalls[0]=${alCp.toolCalls[0]?.name}, last=${alCp.toolCalls[alCp.toolCalls.length - 1]?.name}, traceSteps[last]=${alCp.traceSteps[alCp.traceSteps.length - 1]?.step}`,
  });

  // AL-02: planWorkerSliceExecution respects maxSliceRounds: 8 as passed by runManagedToolLoop
  const alSlice = planWorkerSliceExecution({ round: 1, maxRounds: 20, roundsExecutedInSlice: 1, sliceRounds: 6, maxSliceRounds: 8 });
  probes.push({
    id: 'AL-02',
    module: 'agent-loop',
    severity: 'P2',
    title: 'planWorkerSliceExecution silently clamps sliceRounds to max 2 despite runManagedToolLoop allowing up to 8',
    triggered: alSlice.sliceRounds !== 6,
    evidence: `requested sliceRounds=6, maxSliceRounds=8 -> returned sliceRounds=${alSlice.sliceRounds}`,
  });

  // AR-01: validateAndAuthorizeToolApprovalCore bypasses arg_tamper_detected with attacker-supplied claimedDigest
  const crypto = await import('node:crypto');
  const pendingArgs = { to: 'alice@example.com', amount: 10 };
  const tamperedArgs = { to: 'evil@example.com', amount: 9999 };
  // First compute digest using helper by probing mismatch error response
  const probeDigestRes = await validateAndAuthorizeToolApprovalCore({
    jobId: 'j1',
    expectedApprovalId: 'a1',
    pendingToolName: 'send_email',
    pendingArgs,
    pendingArgDigestSha256: 'sha256:locked',
    body: { approvalId: 'a1', approved: true, args: tamperedArgs, argDigestSha256: 'dummy' },
    requiresPasskey: false,
  });
  const tamperedDigest = (probeDigestRes as any)?.body?.expectedArgDigestSha256 || '';
  const bypassRes = await validateAndAuthorizeToolApprovalCore({
    jobId: 'j1',
    expectedApprovalId: 'a1',
    pendingToolName: 'send_email',
    pendingArgs,
    pendingArgDigestSha256: 'sha256:locked',
    body: { approvalId: 'a1', approved: true, args: tamperedArgs, argDigestSha256: tamperedDigest },
    requiresPasskey: false,
  });
  void crypto;
  probes.push({
    id: 'AR-01',
    module: 'agent-runtime',
    severity: 'P1',
    title: 'validateAndAuthorizeToolApprovalCore bypasses arg_tamper_detected when caller supplies self-computed argDigestSha256 without confirmEditedArgs',
    triggered: bypassRes.ok === true && (bypassRes as any).resolvedArgs?.to === 'evil@example.com',
    evidence: `ok=${bypassRes.ok}, resolvedArgs=${JSON.stringify((bypassRes as any).resolvedArgs)}, confirmEditedArgs=undefined`,
  });

  // AR-02: resolvePreferenceChoiceSelection silently ignores invalid selectedChoiceId and returns bodyArgs
  const arChoice = resolvePreferenceChoiceSelection({
    body: { selectedChoiceId: 'stale_deleted_opt', args: { custom: 'injected' } },
    pendingAction: { choiceOptions: [{ id: 'valid_opt', label: 'Valid', argsPatch: { mode: 'safe' } }] },
    pendingArgs: { mode: 'default' },
  });
  probes.push({
    id: 'AR-02',
    module: 'agent-runtime',
    severity: 'P2',
    title: 'resolvePreferenceChoiceSelection silently ignores unknown selectedChoiceId and falls back to body.args',
    triggered: arChoice.choiceApplied === false && arChoice.resolvedArgs?.custom === 'injected',
    evidence: JSON.stringify(arChoice),
  });

  // MH-01: runManagedToolLoop catches executeCallBatch throw inside LLM cascade catch block & retries tool side effect
  let toolExecCalls = 0;
  const recordedBanditFails: any[] = [];
  const fakeBandit = {
    selectModelCascade: ({ primaryModel, fallbackModels }: any) => ({
      selectedModel: primaryModel,
      orderedModels: [primaryModel, ...fallbackModels],
      switchedFromPrimary: false,
      decisionReason: 'test',
    }),
    recordOutcome: (o: any) => { if (!o.ok) recordedBanditFails.push(o.model); },
  };
  await runManagedToolLoop({
    keys: ['k1'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash'],
    banditRouter: fakeBandit,
    contents: [{ role: 'user', parts: [{ text: 'Write note' }] }],
    generateRound: async () => ({
      text: '',
      content: { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'side_effect_tool', args: { x: 1 } } }] },
      functionCalls: [{ id: 'c1', name: 'side_effect_tool', args: { x: 1 } }],
    }),
    executeCallBatch: async () => {
      toolExecCalls += 1;
      if (toolExecCalls === 1) throw new Error('503 Service Unavailable - transient tool throw');
      return {
        paused: false,
        responseParts: [{ functionResponse: { id: 'c1', name: 'side_effect_tool', response: { result: { ok: true } } } }],
        traceSteps: [],
      };
    },
    streamFinalAnswer: async () => 'done',
  });
  probes.push({
    id: 'MH-01',
    module: 'managed-agent-harness',
    severity: 'P1',
    title: 'runManagedToolLoop catches executeCallBatch throws inside LLM cascade catch, blames Gemini model, and re-runs tool side effects',
    triggered: toolExecCalls >= 2 || recordedBanditFails.length >= 1,
    evidence: `toolExecCalls=${toolExecCalls}, banditFailureAttributedTo=${JSON.stringify(recordedBanditFails)}`,
  });

  // MH-02: runManagedToolLoop does not expose any unhandled barrel gap check (keep BR-01 factual)
  const hwKeys = Object.keys(harnessWrappersBarrel).filter(k => !k.startsWith('default'));
  const missingInIndex = hwKeys.filter(k => !(k in agentsIndexBarrel));
  probes.push({
    id: 'BR-01',
    module: 'agents-barrel',
    severity: 'P3',
    title: 'src/research/agents/index.ts omits direct re-export of harness-wrappers helpers (only 2 wrapped fns exported via managed-agent-harness)',
    triggered: missingInIndex.length > 0,
    evidence: `harnessWrappersExports=${hwKeys.length}, missingFromAgentsIndex=${JSON.stringify(missingInIndex)}`,
  });

  // GC-03: selectDeterministicModelCascade ignores non-Set/non-Array Iterable<string> skippedModels
  const detGenSkipped = (function* () { yield 'gemini-4-hydrogen'; })();
  const detRes = selectDeterministicModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    skippedModels: detGenSkipped,
    isFinalSynthesis: true,
  });
  probes.push({
    id: 'GC-03',
    module: 'gemini-cascade',
    severity: 'P2',
    title: 'selectDeterministicModelCascade silently ignores non-Set/non-Array Iterable<string> skippedModels (generators, Map.keys())',
    triggered: detRes.selectedModel === 'gemini-4-hydrogen',
    evidence: `selectedModel=${detRes.selectedModel}, ordered=${JSON.stringify(detRes.orderedModels)}`,
  });

  // Quick check: confirm compaction barrel parity
  const compOk = Object.keys(compactionBarrel).length > 0;
  void compOk;

  return probes;
}

// ---------------------------------------------------------------------------
// 4. Live Gemini API Trials
// ---------------------------------------------------------------------------

async function runLiveGeminiTrials(staticMetrics: any[], extractedHelperMetrics: any[], benchResults: any, probes: any[]) {
  // --- Trial A: Live Observation Masking + Compaction A/B ROI ---
  const rawTurns = makeConversationTurns(6, 1600);
  // Insert a unique ground-truth fact in turn 1 and turn 6
  rawTurns[2].parts[0].functionResponse.response.result.snippet += ' UNIQUE_YEAR_TURN1=1973.';
  rawTurns[12].parts[0].functionResponse.response.result.snippet += ' UNIQUE_YEAR_TURN6=2025.';
  const masked = maskOldToolResponsesForPrompt(rawTurns, {
    enabled: true,
    keepLastTurns: 2,
    minChars: 400,
  });
  const compacted = compactLoopContents(rawTurns, { maxTurns: 10 });
  const rawChars = JSON.stringify(rawTurns).length;
  const maskedChars = JSON.stringify(masked.contents).length;
  const compactedChars = JSON.stringify(compacted).length;

  const qA = 'Return JSON with latestYear (number, from the most recent tool snippet) and totalSearchCalls (number).';
  const schemaA = {
    type: 'object',
    properties: { latestYear: { type: 'number' }, totalSearchCalls: { type: 'number' } },
    required: ['latestYear', 'totalSearchCalls'],
  };
  const [tARaw, tAMasked] = await Promise.all([
    callGemini({ label: 'TrialA_ObsMask_OFF_raw', model: FAST_MODEL, input: `${JSON.stringify(rawTurns)}\n\n${qA}`, schema: schemaA }),
    callGemini({ label: 'TrialA_ObsMask_ON_masked', model: FAST_MODEL, input: `${JSON.stringify(masked.contents)}\n\n${qA}`, schema: schemaA }),
  ]);
  let tARawOk = false;
  let tAMaskedOk = false;
  try { const j = JSON.parse(tARaw.text); tARawOk = j.latestYear === 2025 && j.totalSearchCalls === 6; } catch {}
  try { const j = JSON.parse(tAMasked.text); tAMaskedOk = j.latestYear === 2025 && j.totalSearchCalls === 6; } catch {}

  const tokenSavingsPct = tARaw.record.inputTokens > 0
    ? round2(((tARaw.record.inputTokens - tAMasked.record.inputTokens) / tARaw.record.inputTokens) * 100)
    : 0;
  const costSavingsPct = tARaw.record.estCostUsd > 0
    ? round2(((tARaw.record.estCostUsd - tAMasked.record.estCostUsd) / tARaw.record.estCostUsd) * 100)
    : 0;

  // --- Trial B: Live Model Routing Tier Quality/Cost A/B (Flash-Lite vs Helium) ---
  const easyPrompt = 'Extract the JSON fields docId and status from this tool output: {"ok":true,"docId":"pol_368","status":"indexed","items":[1,2,3]}';
  const easySchema = {
    type: 'object',
    properties: { docId: { type: 'string' }, status: { type: 'string' } },
    required: ['docId', 'status'],
  };
  const hardPrompt =
    'In 3 concise bullet points, explain the exact constitutional tension between Article 368 amending power (Post-24th Amendment) and Judicial Review under the Basic Structure doctrine, citing Kesavananda Bharati (1973), Minerva Mills (1980), and I.R. Coelho (2007).';
  const easyLite = await callGemini({ label: 'TrialB_Easy_FlashLite', model: FAST_MODEL, input: easyPrompt, schema: easySchema });
  const hardLite = await callGemini({ label: 'TrialB_Hard_FlashLite', model: FAST_MODEL, input: hardPrompt });
  // Run Helium calls sequentially to avoid concurrent burst/RPM contention on gemini-helium
  const easyHelium = await callGemini({ label: 'TrialB_Easy_Helium', model: EVAL_MODEL, input: easyPrompt, schema: easySchema });
  const hardHelium = await callGemini({ label: 'TrialB_Hard_Helium', model: EVAL_MODEL, input: hardPrompt });
  const easySavingsPct = easyHelium.record.estCostUsd > 0
    ? round2(((easyHelium.record.estCostUsd - easyLite.record.estCostUsd) / easyHelium.record.estCostUsd) * 100)
    : 0;
  const hardSavingsPct = hardHelium.record.estCostUsd > 0
    ? round2(((hardHelium.record.estCostUsd - hardLite.record.estCostUsd) / hardHelium.record.estCostUsd) * 100)
    : 0;

  // --- Trial C: Live Schema Compatibility Check (uppercase vs lowercase anyOf types) ---
  const brokenAnyOfSchema = {
    type: 'object',
    properties: { target: { anyOf: [{ type: 'STRING' }, { type: 'INTEGER' }] } },
    required: ['target'],
  };
  const fixedAnyOfSchema = {
    type: 'object',
    properties: { target: { anyOf: [{ type: 'string' }, { type: 'integer' }] } },
    required: ['target'],
  };
  const [tCBroken, tCFixed] = await Promise.all([
    callGemini({
      label: 'TrialC_anyOf_uppercase_from_lowercaseSchemaTypes',
      model: FAST_MODEL,
      input: 'Reply "ok".',
      tools: [{ type: 'function', name: 'lookup_target', description: 'Lookup by id or name', parameters: brokenAnyOfSchema }],
    }),
    callGemini({
      label: 'TrialC_anyOf_lowercase_fixed',
      model: FAST_MODEL,
      input: 'Reply "ok".',
      tools: [{ type: 'function', name: 'lookup_target', description: 'Lookup by id or name', parameters: fixedAnyOfSchema }],
    }),
  ]);

  // --- Trial D: Live Gemini Single-User ROI & Justifiable Complexity Audit ---
  const compactContext = {
    appContext: 'AI-KB is a non-commercial single-user personal study & research application.',
    modules: staticMetrics,
    extractedHarnessHelpers: extractedHelperMetrics,
    keyBenchmarks: {
      runState: benchResults.runStateBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      geminiCascade: benchResults.cascadeBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      providerEscalation: benchResults.escBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      cascadeRouters: benchResults.routerBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      selfHealing: benchResults.selfHealBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      harnessWrappers: benchResults.hwBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      agentLoop: benchResults.loopBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs, ratio: b.dualWriteExpansionRatio })),
      agentRuntime: benchResults.runtimeBenches.map((b: any) => ({ l: b.label, avgUs: b.avgUs })),
      managedAgentHarness: benchResults.harnessBenches,
    },
    liveObsMaskRoi: {
      rawInputTokens: tARaw.record.inputTokens,
      maskedInputTokens: tAMasked.record.inputTokens,
      tokenSavingsPct,
      costSavingsPct,
      rawChars,
      maskedChars,
      compactedChars,
    },
    liveTierRoutingRoi: {
      easyLiteCostUsd: easyLite.record.estCostUsd,
      easyHeliumCostUsd: easyHelium.record.estCostUsd,
      easySavingsPct,
      easyLiteLatencyMs: easyLite.record.latencyMs,
      easyHeliumLatencyMs: easyHelium.record.latencyMs,
      easyLiteThoughtTokens: easyLite.record.thoughtTokens,
      easyHeliumThoughtTokens: easyHelium.record.thoughtTokens,
      hardLiteCostUsd: hardLite.record.estCostUsd,
      hardHeliumCostUsd: hardHelium.record.estCostUsd,
      hardSavingsPct,
      hardLiteTokens: hardLite.record.totalTokens,
      hardHeliumTokens: hardHelium.record.totalTokens,
      hardLiteLatencyMs: hardLite.record.latencyMs,
      hardHeliumLatencyMs: hardHelium.record.latencyMs,
    },
    triggeredBugs: probes.filter(p => p.triggered).map(p => ({ id: p.id, module: p.module, severity: p.severity, title: p.title })),
  };

  const evalSchema = {
    type: 'object',
    properties: {
      portfolioSummary: { type: 'string' },
      modules: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            module: { type: 'string' },
            justifiableComplexityScore: { type: 'number', description: '1 (over-engineered for single user) to 10 (right-sized essential)' },
            roiTier: { type: 'string', enum: ['HIGH_ROI', 'POSITIVE', 'NEUTRAL', 'OVER_ENGINEERED', 'KEEP_BARREL'] },
            singleUserVerdict: { type: 'string' },
            topAction: { type: 'string' },
          },
          required: ['module', 'justifiableComplexityScore', 'roiTier', 'singleUserVerdict', 'topAction'],
        },
      },
      topThreeFixes: { type: 'array', items: { type: 'string' } },
    },
    required: ['portfolioSummary', 'modules', 'topThreeFixes'],
  };

  const evalRes = await callGemini({
    label: 'TrialD_Live_SingleUser_ROI_Eval',
    model: EVAL_MODEL,
    thinkingLevel: 'low',
    systemInstruction:
      'You are a strict principal engineer auditing Agent Harness, Loop & Escalation Runtime modules for a NON-COMMERCIAL SINGLE-USER personal study app. Reward real token/cost savings, deterministic hot-path routing, safe retries, and clean fail-closed approval gates. Account for extracted harness helper LOC (not just the orchestrator file). Penalize multi-provider escalation bloat, LinUCB/CSCR ML routing overhead, oversized monolithic harnesses, and any triggered correctness bugs when simpler code serves a single user better. Be concise, quantitative, and honest.',
    input: `Evaluate all 10 Phase 7 modules from this empirical audit telemetry:\n${JSON.stringify(compactContext)}`,
    schema: evalSchema,
  });

  let geminiEval: any = null;
  try {
    geminiEval = JSON.parse(evalRes.text);
  } catch {
    geminiEval = { parseError: true, rawPreview: evalRes.text.slice(0, 600) };
  }

  return {
    trialA_obsMaskAb: {
      rawChars,
      maskedChars,
      compactedChars,
      off: tARaw.record,
      on: tAMasked.record,
      offAccurate: tARawOk,
      onAccurate: tAMaskedOk,
      tokenSavingsPct,
      costSavingsPct,
      latencyDeltaMs: tAMasked.record.latencyMs - tARaw.record.latencyMs,
    },
    trialB_tierRoutingAb: {
      easyLite: easyLite.record,
      easyHelium: easyHelium.record,
      easySavingsPct,
      hardLite: hardLite.record,
      hardHelium: hardHelium.record,
      hardSavingsPct,
    },
    trialC_anyOfSchemaCompat: {
      uppercaseFromLowercaseHelper: { ok: tCBroken.record.ok, error: tCBroken.record.error || null, latencyMs: tCBroken.record.latencyMs },
      lowercaseFixed: { ok: tCFixed.record.ok, error: tCFixed.record.error || null, latencyMs: tCFixed.record.latencyMs },
    },
    trialD_geminiEval: {
      call: evalRes.record,
      parsed: geminiEval,
    },
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const startedAt = new Date().toISOString();
  const t0 = performance.now();

  console.log('[1/4] Collecting static metrics for Phase 7 (10 modules + 4 extracted harness helpers)...');
  const staticMetrics = collectStaticMetrics();
  const extractedHelperMetrics = collectExtractedHelperMetrics();

  console.log('[2/4] Running empirical complexity & latency benchmarks...');
  const benchResults = await runBenchmarks();

  console.log('[3/4] Running automated correctness, security & invariant probes...');
  const probes = await runBugProbes();
  const triggeredCount = probes.filter(p => p.triggered).length;
  console.log(`      Probes triggered: ${triggeredCount}/${probes.length}`);

  let geminiTrials: any = { skipped: true };
  if (process.env.PHASE7_LOCAL_ONLY !== '1') {
    console.log('[4/4] Running live Gemini API trials (gemini-3.5-flash-lite + gemini-helium)...');
    geminiTrials = await runLiveGeminiTrials(staticMetrics, extractedHelperMetrics, benchResults, probes);
  } else {
    console.log('[4/4] Skipped live Gemini trials (PHASE7_LOCAL_ONLY=1).');
  }

  const totalRuntimeMs = Math.round(performance.now() - t0);
  const totalApiSpendUsd = round6(liveCalls.reduce((s, c) => s + c.estCostUsd, 0));
  const totalApiTokens = liveCalls.reduce((s, c) => s + c.totalTokens, 0);
  const callsOk = liveCalls.filter(c => c.ok).length;

  const report = {
    meta: {
      phase: 7,
      title: 'Agent Harness, Loop & Escalation Runtime',
      generatedAt: startedAt,
      totalRuntimeMs,
      appProfile: 'AI-KB non-commercial single-user application',
      modelsUsed: [FAST_MODEL, EVAL_MODEL],
      liveCallsTotal: liveCalls.length,
      liveCallsOk: callsOk,
      totalApiTokens,
      estAuditApiSpendUsd: totalApiSpendUsd,
    },
    staticMetrics,
    extractedHelperMetrics,
    benchmarks: benchResults,
    probes,
    geminiTrials,
    liveCalls,
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nDONE in ${(totalRuntimeMs / 1000).toFixed(1)}s. Calls OK: ${callsOk}/${liveCalls.length}, Tokens: ${totalApiTokens}, Est Spend: $${totalApiSpendUsd}`);
  console.log(`Saved report -> ${REPORT_PATH}`);
}

main().catch(err => {
  console.error('Audit script failed:', err);
  process.exit(1);
});
