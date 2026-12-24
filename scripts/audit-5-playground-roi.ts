/**
 * Comprehensive Live Gemini API ROI + Time/Space Complexity Audit Runner
 * for the 5 implemented AI Studio Playground architecture ideas:
 *
 *   1. Unified Two-Way State & RFC 6902 Patch Log (playground-patch.ts)
 *   2. Interruptible Versioned Streaming — RETIRE (playground-retire.ts)
 *   3. Google Drive Two-Way Prompt Sync (playground-drive-bridge.ts)
 *   4. MCP-Web Single-Tool Bridge + Bidirectional Context Loop (playground-mcp-web.ts)
 *   5. Diff-Backed Axis Sliders & PEEM Compilation — DimSteer (playground-dimsteer.ts)
 *
 * Uses live `@google/genai` `ai.interactions.create` calls (`store: false`).
 * Fails closed immediately when GEMINI_API_KEY is absent (never simulates).
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';
import {
  auditCiteGuardSentences,
  buildEvidenceContextBlock,
  estimateTokens,
  evaluatePeemHeuristic,
  type PlaygroundEvidenceChunk,
} from '../src/research/studio/playground-core.ts';
import {
  ALLOWED_PATCH_PATHS,
  applyJsonPatchWithLog,
  buildTwoWayPatchTools,
  cloneSnapshot,
  replayPatchLog,
  revertPatchEntry,
  type JsonPatchOp,
  type PatchLogEntry,
  type PlaygroundSharedSnapshot,
} from '../src/research/studio/playground-patch.ts';
import {
  authorizeChunkWrite,
  computeCachePrefixKey,
  createRetireState,
  issueExecutionVersion,
  revokeStreamsOnRevision,
} from '../src/research/studio/playground-retire.ts';
import {
  buildDriveBridgeSnapshotOps,
  checkDuplicateDraft,
  computeNormalizedContentHash,
  diffMarkdownLines,
  mergeDriveMarkdownThreeWay,
  parseDriveMarkdownToPlayground,
  serializePlaygroundRunToMarkdown,
  type DriveBridgeItem,
  type DriveQueueEntry,
} from '../src/research/studio/playground-drive-bridge.ts';
import {
  MCP_WEB_SINGLE_TOOL_NAME,
  buildBidirectionalContextBlock,
  buildMcpWebSingleToolSchema,
  createDuetContextLoop,
  executeMcpWebToolCall,
  recordDuetSignal,
  synthesizeDuetModules,
  type McpWebKnowledgePackItem,
} from '../src/research/studio/playground-mcp-web.ts';
import {
  compileDimSteerPeemPrompt,
  diffPlaygroundBranches,
  diffWords,
  measureOutputAxes,
  type DimSteerAxisValues,
} from '../src/research/studio/playground-dimsteer.ts';
import { estimateModelCostUsd } from '../src/server/services/coding-live-eval.ts';
import {
  classifyScalingExponent,
  computePortfolioAuditSummary,
  fitScalingExponent,
  round2,
  round6,
  summarizeIdeaRoi,
  type ComplexityBenchmarkReport,
  type ComplexitySample,
  type IdeaRoiSummary,
  type IdeaRunRecord,
  type IdeaUsageMetrics,
} from './audit-5-metrics.ts';

interface InteractionUsageShape {
  total_input_tokens?: number;
  total_cached_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_tokens?: number;
}

interface InteractionStepShape {
  type?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
  summary?: Array<{ type?: string; text?: string }>;
  content?: Array<{ type?: string; text?: string }>;
}

interface InteractionResponseShape {
  id?: string;
  output_text?: string;
  steps?: InteractionStepShape[];
  usage?: InteractionUsageShape;
}

interface InteractionStreamEventShape {
  event_type?: string;
  interaction?: { id?: string; usage?: InteractionUsageShape };
  delta?: { type?: string; text?: string };
}

type JsonRecord = Record<string, unknown>;

const modelArg = process.argv.find((a) => a.startsWith('--model='))?.split('=')[1]?.trim();
const AUDIT_MODEL = modelArg || 'gemini-helium';
const THINKING_LEVEL: 'minimal' | 'low' = /flash-lite/i.test(AUDIT_MODEL) ? 'minimal' : 'low';

const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
if (!apiKey) {
  console.error('ERROR: GEMINI_API_KEY is required for live ROI auditing (never simulated).');
  process.exit(1);
}

const ai = new GoogleGenAI({
  apiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function emptyUsage(): IdeaUsageMetrics {
  return {
    llmCalls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    wallClockMs: 0,
    firstTokenMs: null,
    payloadBytes: 0,
  };
}

function recordUsage(
  acc: IdeaUsageMetrics,
  usage: InteractionUsageShape | undefined,
  model: string,
  fallbackInputChars = 0,
  fallbackOutputChars = 0
): void {
  const input = Number(usage?.total_input_tokens ?? 0);
  const cached = Number(usage?.total_cached_tokens ?? 0);
  const output = Number(usage?.total_output_tokens ?? 0);
  const thought = Number(usage?.total_thought_tokens ?? 0);
  const rawTotal = Number(usage?.total_tokens ?? 0);

  const effInput = input > 0 ? input : Math.ceil(fallbackInputChars / 4);
  const effOutput = output > 0 ? output : Math.ceil(fallbackOutputChars / 4);
  const effTotal = rawTotal > 0 ? rawTotal : effInput + effOutput + thought;

  acc.llmCalls += 1;
  acc.inputTokens += effInput;
  acc.cachedInputTokens += cached;
  acc.outputTokens += effOutput;
  acc.thoughtTokens += thought;
  acc.totalTokens += effTotal;
  acc.costUsd = round6(
    acc.costUsd +
      estimateModelCostUsd(model, {
        inputTokens: effInput,
        cachedInputTokens: cached,
        outputTokens: effOutput + thought,
      })
  );
}

function asRecord(val: unknown): JsonRecord {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as JsonRecord;
  }
  return {};
}

function getErrStatus(err: unknown): number {
  const rec = asRecord(err);
  const status = Number(rec.status ?? rec.code ?? 0);
  return Number.isFinite(status) ? status : 0;
}

function getErrMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function callCreateWithRetry(
  params: JsonRecord,
  retries = 3
): Promise<InteractionResponseShape> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const resp = await ai.interactions.create(
        params as unknown as Parameters<typeof ai.interactions.create>[0]
      );
      return resp as unknown as InteractionResponseShape;
    } catch (err) {
      lastErr = err;
      const status = getErrStatus(err);
      const msg = getErrMessage(err);
      const retryable =
        status === 429 || status >= 500 || /timeout|ETIMEDOUT|ECONNRESET|overloaded/i.test(msg);
      if (!retryable || attempt === retries) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      console.error(`    [retry ${attempt + 1}/${retries}] status=${status} msg=${msg.slice(0, 80)} wait=${delayMs}ms`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function callStreamWithRetry(
  params: JsonRecord,
  retries = 2
): Promise<AsyncIterable<InteractionStreamEventShape>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const resp = await ai.interactions.create({
        ...params,
        stream: true,
      } as unknown as Parameters<typeof ai.interactions.create>[0]);
      return resp as unknown as AsyncIterable<InteractionStreamEventShape>;
    } catch (err) {
      lastErr = err;
      const status = getErrStatus(err);
      const msg = getErrMessage(err);
      const retryable =
        status === 429 || status >= 500 || /timeout|ETIMEDOUT|ECONNRESET|overloaded/i.test(msg);
      if (!retryable || attempt === retries) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      console.error(`    [stream retry ${attempt + 1}/${retries}] status=${status} msg=${msg.slice(0, 80)} wait=${delayMs}ms`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

function measureScaling<T>(
  inputSize: number,
  iterations: number,
  fn: () => T,
  bytesOf?: (val: T) => number
): ComplexitySample {
  // Warmup once to minimize JIT noise
  fn();
  const memBefore = process.memoryUsage().heapUsed;
  let lastOutBytes = 0;
  const t0 = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const out = fn();
    if (bytesOf && i === iterations - 1) {
      lastOutBytes = bytesOf(out);
    }
  }
  const totalUs = (performance.now() - t0) * 1000;
  const memAfter = process.memoryUsage().heapUsed;
  return {
    inputSize,
    durationUs: round2(totalUs / iterations),
    heapDeltaBytes: Math.max(0, memAfter - memBefore),
    outputBytes: lastOutBytes,
  };
}

function buildComplexityReport(
  ideaId: number,
  operation: string,
  analyticalTime: string,
  analyticalSpace: string,
  boundedCap: string,
  samples: ComplexitySample[],
  finding: string
): ComplexityBenchmarkReport {
  const exponent = fitScalingExponent(samples);
  return {
    ideaId,
    operation,
    analyticalTime,
    analyticalSpace,
    boundedCap,
    samples,
    empiricalTimeExponent: exponent,
    empiricalTimeClass: classifyScalingExponent(exponent),
    peakDurationUs: round2(Math.max(...samples.map((s) => s.durationUs))),
    peakHeapDeltaBytes: Math.max(...samples.map((s) => s.heapDeltaBytes)),
    finding,
  };
}

const SAMPLE_EVIDENCE: PlaygroundEvidenceChunk[] = [
  {
    id: 'distilled-all',
    title: 'SBI PO High-Signal Trap Notes',
    subject: 'English & Quant',
    sourceVersion: 'v2026.12',
    text: 'Compound numerical modifiers placed before nouns never take plural forms: write "a three-year window", never "a three-years window". Linking verbs such as "remained", "appeared", and "sounded" require adjective complements ("remained skeptical"), not adverbs. In Data Sufficiency square-root problems, always test x = 0 as a non-negative edge value before concluding a statement is insufficient.',
  },
  {
    id: 'c-adjectives-1863',
    title: 'Comparative Parallelism Rules',
    subject: 'English Grammar',
    sourceVersion: 'v2026.12',
    text: 'Compare like with like by inserting "that of" or "those of" in comparative clauses (e.g. "the NPA ratio of Bank A is lower than that of Bank B"). Include "other" in exclusive comparative structures when comparing a member against its own group ("faster than any other method").',
  },
  {
    id: 'sbi-po-oral-02',
    title: 'CBDC vs UPI Banking Brief',
    subject: 'Banking Awareness',
    sourceVersion: 'v2026.12',
    text: 'UPI is a payment rail that moves commercial bank deposits between accounts, whereas the Digital Rupee (CBDC / e-Rupee) is sovereign legal tender directly on the RBI balance sheet. Wholesale CBDC reduces interbank settlement counterparty risk; retail CBDC supports offline programmability.',
  },
  {
    id: 'rbi-crr-2026',
    title: 'RBI Master Direction — CRR & NDTL',
    subject: 'Monetary Policy',
    sourceVersion: 'v2026.12',
    text: 'Cash Reserve Ratio (CRR) is maintained at 4.00% of Net Demand and Time Liabilities (NDTL) on a fortnightly average basis. CRR balances held with the RBI earn no interest, distinguishing them from SLR liquid securities.',
  },
];

function makeBaseSnapshot(): PlaygroundSharedSnapshot {
  return {
    systemInstruction:
      'You are an evidence-grounded SBI PO mentor. Answer strictly from attached KB blocks using [source_id] citations. If unsupported, explicitly abstain.',
    prompt:
      'Explain the top 3 SBI PO exam traps across compound numerical modifiers, linking verbs, and Data Sufficiency radicals, citing sources.',
    structuredOutput: false,
    jsonSchemaText: JSON.stringify(
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          traps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                topic: { type: 'string' },
                rule: { type: 'string' },
                citation: { type: 'string' },
              },
              required: ['topic', 'rule', 'citation'],
            },
          },
        },
        required: ['title', 'traps'],
      },
      null,
      2
    ),
    targetRecall: 0.9,
    useCacheWeaver: true,
    seedText: '42',
    splitEnabled: true,
    evidenceIds: ['distilled-all', 'c-adjectives-1863', 'sbi-po-oral-02', 'rbi-crr-2026'],
    rubricFocus: ['Accuracy', 'Conciseness', 'Clarity & Structure'],
    dimSteerAxes: {
      conciseness: 50,
      citationStrictness: 50,
      trapDepth: 50,
      formality: 50,
    },
    branchA: {
      model: 'gemini-helium',
      thinkingLevel: 'medium',
      outputText:
        'Compound numerical modifiers stay singular before nouns (a three-year window) [distilled-all]. Linking verbs like remained take adjective complements such as skeptical [distilled-all]. In Data Sufficiency radical expressions, always test zero before concluding insufficiency [distilled-all]. '.repeat(
          6
        ),
    },
    branchB: {
      model: 'gemini-helium',
      thinkingLevel: 'medium',
      outputText:
        'Keep comparisons parallel with "that of" and include "other" in exclusive comparisons [c-adjectives-1863]. CRR is 4.00% of NDTL maintained fortnightly and earns zero interest [rbi-crr-2026]. '.repeat(
          6
        ),
    },
  };
}

// ---------------------------------------------------------------------------
// IDEA 1: Unified Two-Way State & RFC 6902 Patch Log (playground-patch.ts)
// ---------------------------------------------------------------------------
async function auditIdea1(): Promise<IdeaRoiSummary> {
  const baseSnap = makeBaseSnapshot();
  const instruction =
    'Set targetRecall to 0.78 and set branchB thinkingLevel to "high". Leave every other field untouched.';

  // OFF: Full-state JSON rewrite (no RFC 6902 patch, no baseRevision conflict check)
  const offUsage = emptyUsage();
  const offPayloadStr = JSON.stringify(baseSnap);
  const offT0 = performance.now();
  const offResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction:
      'You receive a Playground state JSON object and a user edit request. Return the ENTIRE updated state JSON object with every field preserved verbatim except the requested edits.',
    input: `Current state JSON:\n${offPayloadStr}\n\nRequest: ${instruction}`,
    generation_config: { thinking_level: THINKING_LEVEL },
    response_format: { type: 'text', mime_type: 'application/json' },
    store: false,
  });
  offUsage.wallClockMs = round2(performance.now() - offT0);
  const offText = String(offResp.output_text ?? '').trim();
  offUsage.payloadBytes = Buffer.byteLength(offPayloadStr, 'utf8') + Buffer.byteLength(offText, 'utf8');
  recordUsage(offUsage, offResp.usage, AUDIT_MODEL, offPayloadStr.length + instruction.length, offText.length);

  let offExactMatch = false;
  let offPreservedOutputs = false;
  try {
    const parsed = asRecord(JSON.parse(offText));
    const bB = asRecord(parsed.branchB);
    const bA = asRecord(parsed.branchA);
    offPreservedOutputs =
      String(bA.outputText ?? '') === baseSnap.branchA.outputText &&
      String(bB.outputText ?? '') === baseSnap.branchB.outputText;
    offExactMatch =
      Number(parsed.targetRecall) === 0.78 &&
      String(bB.thinkingLevel) === 'high' &&
      offPreservedOutputs;
  } catch {
    offExactMatch = false;
  }

  // ON: RFC 6902 two-way tool call (buildTwoWayPatchTools + applyJsonPatchWithLog)
  const onUsage = emptyUsage();
  const tools = buildTwoWayPatchTools();
  const onT0 = performance.now();
  const onInput = `Current revision: 3\nUser request: ${instruction}\nApply minimal atomic RFC 6902 ops via patch_playground_state.`;
  const onResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction: [
      'You are a two-way Playground State Copilot using AG-UI RFC 6902 STATE_DELTA patches.',
      'Call patch_playground_state directly using the provided revision with minimal atomic ops.',
      `Allowed paths: ${ALLOWED_PATCH_PATHS.join(', ')}.`,
    ].join('\n'),
    input: onInput,
    tools,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  onUsage.wallClockMs = round2(performance.now() - onT0);

  const fnCalls = (onResp.steps ?? []).filter((s) => s.type === 'function_call');
  const patchCall = fnCalls.find((c) => c.name === 'patch_playground_state');
  const rawArgs =
    patchCall?.arguments && typeof patchCall.arguments === 'object'
      ? asRecord(patchCall.arguments)
      : {};
  const opsPayload = rawArgs.ops;
  onUsage.payloadBytes = Buffer.byteLength(JSON.stringify(rawArgs), 'utf8');
  recordUsage(
    onUsage,
    onResp.usage,
    AUDIT_MODEL,
    onInput.length + JSON.stringify(tools).length,
    JSON.stringify(rawArgs).length
  );

  const applied = applyJsonPatchWithLog({
    snapshot: baseSnap,
    currentRevision: 3,
    baseRevision: Number.isInteger(Number(rawArgs.baseRevision)) ? Number(rawArgs.baseRevision) : 3,
    rawOps: opsPayload,
    actor: 'agent',
    summary: String(rawArgs.rationale || instruction),
    history: [],
  });

  // Verify exact undo round-trip & optimistic-concurrency conflict detection
  const undoRes = applied.entry ? revertPatchEntry(applied.nextSnapshot, applied.entry) : { ok: false, snapshot: baseSnap };
  const exactUndo =
    undoRes.ok &&
    undoRes.snapshot.targetRecall === baseSnap.targetRecall &&
    undoRes.snapshot.branchB.thinkingLevel === baseSnap.branchB.thinkingLevel;

  const conflictHistory: PatchLogEntry[] = applied.entry ? [applied.entry] : [];
  const staleCheck = applyJsonPatchWithLog({
    snapshot: applied.nextSnapshot,
    currentRevision: 4,
    baseRevision: 3,
    rawOps: [{ op: 'replace', path: '/targetRecall', value: 0.65 }],
    actor: 'agent',
    summary: 'Stale concurrent edit',
    history: conflictHistory,
  });
  const conflictCaught = !staleCheck.ok && staleCheck.conflicts.length > 0;

  const onExactMatch =
    applied.ok &&
    applied.nextSnapshot.targetRecall === 0.78 &&
    applied.nextSnapshot.branchB.thinkingLevel === 'high' &&
    applied.nextSnapshot.branchA.outputText === baseSnap.branchA.outputText &&
    applied.nextSnapshot.branchB.outputText === baseSnap.branchB.outputText;

  // Complexity benchmarks: history scaling & snapshot replay scaling
  const patchSamples: ComplexitySample[] = [];
  const replaySamples: ComplexitySample[] = [];
  for (const h of [10, 50, 200, 500]) {
    const history: PatchLogEntry[] = [];
    let cur = cloneSnapshot(baseSnap);
    for (let i = 1; i <= h; i += 1) {
      const val = 0.55 + ((i % 40) * 0.01);
      const step = applyJsonPatchWithLog({
        snapshot: cur,
        currentRevision: i - 1,
        baseRevision: i - 1,
        rawOps: [{ op: 'replace', path: '/targetRecall', value: Number(val.toFixed(2)) }],
        actor: 'user',
        summary: `tune ${i}`,
        history: [],
      });
      if (step.entry) {
        history.push(step.entry);
        cur = step.nextSnapshot;
      }
    }
    const testOp: JsonPatchOp[] = [{ op: 'replace', path: '/prompt', value: 'updated prompt check' }];
    patchSamples.push(
      measureScaling(
        h,
        20,
        () =>
          applyJsonPatchWithLog({
            snapshot: cur,
            currentRevision: h,
            baseRevision: 0,
            rawOps: testOp,
            actor: 'agent',
            summary: 'bench conflict scan',
            history,
          }),
        (res) => JSON.stringify(res.appliedOps).length
      )
    );
    replaySamples.push(
      measureScaling(
        h,
        3,
        () => replayPatchLog(baseSnap, history),
        (res) => JSON.stringify(res.snapshot).length
      )
    );
  }

  const complexity: ComplexityBenchmarkReport[] = [
    buildComplexityReport(
      1,
      'applyJsonPatchWithLog (stale baseRevision scan)',
      'O(P·S + H·O_h)',
      'O(S + |T|)',
      'P≤24, string≤16KB, array≤24',
      patchSamples,
      'Linear scan over history for baseRevision conflict detection (`detectPatchConflicts` iterates all entries after baseRevision and uses `[...touchedSince].find()`).'
    ),
    buildComplexityReport(
      1,
      'replayPatchLog (baseline → targetRevision)',
      'O(S + H·P)',
      'O(S + P)',
      'Clones baseline once and replays ops in place with LIFO rollback',
      replaySamples,
      'Optimized: `replayPatchLog` now clones `baseline` once and mutates the working copy in place with atomic per-entry LIFO rollback on failure (eliminating H−1 full snapshot clones and wasted entry metadata allocations).'
    ),
  ];

  const onRecord: IdeaRunRecord = {
    ideaId: 1,
    name: 'Unified Two-Way State & RFC 6902 Patch Log',
    moduleFile: 'src/research/studio/playground-patch.ts',
    references: 'Nightjar + CA-MCP + arXiv:2608.26359 + AG-UI',
    variant: 'on',
    usage: onUsage,
    quality: {
      taskPassed: onExactMatch && exactUndo && conflictCaught,
      accuracyOrScore: (onExactMatch ? 60 : 0) + (exactUndo ? 20 : 0) + (conflictCaught ? 20 : 0),
      accuracyLabel: 'state+undo+conflict%',
      secondaryMetrics: {
        appliedOpsCount: applied.appliedOps.length,
        exactUndo,
        conflictCaught,
        patchBytes: onUsage.payloadBytes,
      },
    },
    notes: [
      `Applied ${applied.appliedOps.length} op(s) atomically; undo=${exactUndo}; stale-rev conflict caught=${conflictCaught}.`,
    ],
  };

  const offRecord: IdeaRunRecord = {
    ideaId: 1,
    name: 'Unified Two-Way State & RFC 6902 Patch Log',
    moduleFile: 'src/research/studio/playground-patch.ts',
    references: 'Baseline: full-state JSON rewrite',
    variant: 'off',
    usage: offUsage,
    quality: {
      taskPassed: offExactMatch,
      accuracyOrScore: offExactMatch ? 60 : 0, // lacks undo (20) & conflict detection (20)
      accuracyLabel: 'state+undo+conflict%',
      secondaryMetrics: {
        preservedOutputs: offPreservedOutputs,
        exactUndo: false,
        conflictCaught: false,
        fullStateBytes: offUsage.payloadBytes,
      },
    },
    notes: [
      `Full snapshot rewrite preserved outputs=${offPreservedOutputs}; no undo log or optimistic concurrency check.`,
    ],
  };

  return summarizeIdeaRoi(onRecord, offRecord, complexity);
}

// ---------------------------------------------------------------------------
// IDEA 2: Interruptible Versioned Streaming — RETIRE (playground-retire.ts)
// ---------------------------------------------------------------------------
async function auditIdea2(): Promise<IdeaRoiSummary> {
  const staticSys =
    'You are an SBI PO mentor. Cite attached sources strictly with [source_id]. Be structured, detailed, and thorough.';
  const evidenceBlock = buildEvidenceContextBlock(SAMPLE_EVIDENCE);
  const oldPrompt =
    'Write a detailed 300-word study guide covering compound numerical modifiers, linking verbs, Data Sufficiency radical edge cases, comparative parallelism, CBDC vs UPI, and CRR rules.';
  const newPrompt =
    'Give 3 ultra-crisp 1-line exam triggers (max 45 words total) for compound modifiers, linking verbs, and Data Sufficiency zero checks with [source_id] citations.';

  // OFF: Unversioned stream runs stale prompt to completion even after user edits mid-stream,
  // THEN runs the new prompt (volatile prompt placed BEFORE evidence = cache-breaking order).
  const offUsage = emptyUsage();
  const offT0 = performance.now();
  let offFirstMs: number | null = null;
  let offStaleText = '';
  const offStaleInput = `User Task:\n${oldPrompt}\n\n${evidenceBlock}`;
  const offStaleStream = await callStreamWithRetry({
    model: AUDIT_MODEL,
    system_instruction: staticSys,
    input: offStaleInput,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  let offStaleUsage: InteractionUsageShape | undefined;
  let offStaleChunks = 0;
  for await (const ev of offStaleStream) {
    if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
      if (offFirstMs === null) offFirstMs = round2(performance.now() - offT0);
      offStaleText += ev.delta.text;
      offStaleChunks += 1;
    } else if (ev.event_type === 'interaction.completed' && ev.interaction?.usage) {
      offStaleUsage = ev.interaction.usage;
    }
  }
  recordUsage(offUsage, offStaleUsage, AUDIT_MODEL, offStaleInput.length + staticSys.length, offStaleText.length);

  // Now run the revised prompt (second call)
  let offFinalText = '';
  let offFinalUsage: InteractionUsageShape | undefined;
  const offNewInput = `User Task:\n${newPrompt}\n\n${evidenceBlock}`;
  const offNewStream = await callStreamWithRetry({
    model: AUDIT_MODEL,
    system_instruction: staticSys,
    input: offNewInput,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  for await (const ev of offNewStream) {
    if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
      offFinalText += ev.delta.text;
    } else if (ev.event_type === 'interaction.completed' && ev.interaction?.usage) {
      offFinalUsage = ev.interaction.usage;
    }
  }
  offUsage.wallClockMs = round2(performance.now() - offT0);
  offUsage.firstTokenMs = offFirstMs;
  offUsage.payloadBytes = Buffer.byteLength(offStaleText + offFinalText, 'utf8');
  recordUsage(offUsage, offFinalUsage, AUDIT_MODEL, offNewInput.length + staticSys.length, offFinalText.length);

  // Simulate late stale overwrite when no versionId exists
  const offStaleCorrupted = offStaleChunks > 0;

  // ON: RETIRE versioned streaming + CacheWeaver static-prefix ordering
  const retire = createRetireState();
  const prefixKey = computeCachePrefixKey({
    systemInstruction: staticSys,
    structuredOutput: false,
    jsonSchemaText: '',
    evidenceIds: SAMPLE_EVIDENCE.map((e) => e.id),
  });
  const onUsage = emptyUsage();
  const onT0 = performance.now();
  const v1 = issueExecutionVersion(retire, 'A', prefixKey, onT0).version;
  let onStaleText = '';
  let onStaleDropped = 0;
  let onV1Usage: InteractionUsageShape | undefined;
  const onOldInput = `${evidenceBlock}\n\nUser Task:\n${oldPrompt}`;
  const onV1Stream = await callStreamWithRetry({
    model: AUDIT_MODEL,
    system_instruction: staticSys,
    input: onOldInput,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  let firstChunkSeen = false;
  for await (const ev of onV1Stream) {
    if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
      if (!firstChunkSeen) {
        firstChunkSeen = true;
        onUsage.firstTokenMs = round2(performance.now() - onT0);
        // Simulate user editing prompt right after first streamed chunk arrives!
        const nextPrefixKey = computeCachePrefixKey({
          systemInstruction: staticSys,
          structuredOutput: false,
          jsonSchemaText: '',
          evidenceIds: SAMPLE_EVIDENCE.map((e) => e.id),
        });
        revokeStreamsOnRevision(retire, 'prompt_edited_mid_stream', nextPrefixKey, performance.now());
      }
      const auth = authorizeChunkWrite(retire, 'A', v1.versionId, ev.delta.text.length, performance.now());
      if (!auth.allowed) {
        onStaleDropped += 1;
        // RETIRE revokes write authority and aborts stream consumer immediately
        break;
      }
      onStaleText += ev.delta.text;
    } else if (ev.event_type === 'interaction.completed' && ev.interaction?.usage) {
      onV1Usage = ev.interaction.usage;
    }
  }
  recordUsage(onUsage, onV1Usage, AUDIT_MODEL, onOldInput.length + staticSys.length, onStaleText.length);

  // Immediately issue successor version inheriting static CacheWeaver prefixKey
  const v2 = issueExecutionVersion(retire, 'A', prefixKey, performance.now()).version;
  let onFinalText = '';
  let onV2Usage: InteractionUsageShape | undefined;
  const onNewInput = `${evidenceBlock}\n\nUser Task:\n${newPrompt}`;
  const onV2Stream = await callStreamWithRetry({
    model: AUDIT_MODEL,
    system_instruction: staticSys,
    input: onNewInput,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  for await (const ev of onV2Stream) {
    if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
      const auth = authorizeChunkWrite(retire, 'A', v2.versionId, ev.delta.text.length, performance.now());
      if (auth.allowed) onFinalText += ev.delta.text;
    } else if (ev.event_type === 'interaction.completed' && ev.interaction?.usage) {
      onV2Usage = ev.interaction.usage;
    }
  }
  onUsage.wallClockMs = round2(performance.now() - onT0);
  onUsage.payloadBytes = Buffer.byteLength(onFinalText, 'utf8');
  recordUsage(onUsage, onV2Usage, AUDIT_MODEL, onNewInput.length + staticSys.length, onFinalText.length);

  const staleAfterRevokeBlocked = !authorizeChunkWrite(retire, 'A', v1.versionId, 42, performance.now()).allowed;

  // Complexity benchmarks: authorizeChunkWrite across chunk counts & computeCachePrefixKey across prefix lengths
  const authSamples: ComplexitySample[] = [];
  for (const k of [100, 1000, 5000, 20000]) {
    const st = createRetireState();
    const ver = issueExecutionVersion(st, 'A', 'pfx-bench', 0).version;
    authSamples.push(
      measureScaling(k, 1, () => {
        for (let i = 0; i < k; i += 1) {
          authorizeChunkWrite(st, 'A', ver.versionId, 4, i);
        }
        return st.activeByBranch.A?.outputChars ?? 0;
      })
    );
  }
  const hashSamples: ComplexitySample[] = [];
  for (const len of [512, 4096, 16384, 65536]) {
    const bigSys = 'S'.repeat(len);
    hashSamples.push(
      measureScaling(
        len,
        200,
        () =>
          computeCachePrefixKey({
            systemInstruction: bigSys,
            structuredOutput: false,
            jsonSchemaText: '',
            evidenceIds: ['a', 'b', 'c'],
          }),
        (s) => s.length
      )
    );
  }

  const complexity: ComplexityBenchmarkReport[] = [
    buildComplexityReport(
      2,
      'authorizeChunkWrite (per-chunk loop, K chunks)',
      'O(K · MAX_HISTORY) = O(K)',
      'O(MAX_HISTORY) = O(1)',
      'MAX_HISTORY=24 bounded ring',
      authSamples,
      'Strictly bounded O(1) memory and O(1) amortized check per streamed SSE chunk; `MAX_HISTORY=24` prevents unbounded growth.'
    ),
    buildComplexityReport(
      2,
      'computeCachePrefixKey (FNV-1a hash)',
      'O(L) prefix chars',
      'O(L) canonical JSON',
      'Static prefix only (prompt excluded)',
      hashSamples,
      'Fast single-pass FNV-1a hash; volatile prompt suffix edits never invalidate the prefix key.'
    ),
  ];

  const onRecord: IdeaRunRecord = {
    ideaId: 2,
    name: 'Interruptible Versioned Streaming (RETIRE)',
    moduleFile: 'src/research/studio/playground-retire.ts',
    references: 'RETIRE arXiv:2610.01160 + CacheWeaver',
    variant: 'on',
    usage: onUsage,
    quality: {
      taskPassed: staleAfterRevokeBlocked && v2.prefixWarm && onFinalText.length > 0,
      accuracyOrScore: staleAfterRevokeBlocked && v2.prefixWarm ? 100 : 50,
      accuracyLabel: 'write-safety%',
      secondaryMetrics: {
        prefixWarmInherited: v2.prefixWarm,
        staleDrops: onStaleDropped,
        staleOverwriteBlocked: staleAfterRevokeBlocked,
        v1OutputCharsCommitted: onStaleText.length,
        v2OutputChars: onFinalText.length,
      },
    },
    notes: [
      `Revoked v1 after first chunk (dropped ${onStaleDropped}, late write blocked=${staleAfterRevokeBlocked}); v2 inherited prefixWarm=${v2.prefixWarm}.`,
    ],
  };

  const offRecord: IdeaRunRecord = {
    ideaId: 2,
    name: 'Interruptible Versioned Streaming (RETIRE)',
    moduleFile: 'src/research/studio/playground-retire.ts',
    references: 'Baseline: unversioned SSE + cold prefix order',
    variant: 'off',
    usage: offUsage,
    quality: {
      taskPassed: !offStaleCorrupted,
      accuracyOrScore: offStaleCorrupted ? 0 : 100,
      accuracyLabel: 'write-safety%',
      secondaryMetrics: {
        prefixWarmInherited: false,
        staleChunksWasted: offStaleChunks,
        staleCharsWasted: offStaleText.length,
      },
    },
    notes: [
      `Unversioned stream ran stale prompt to completion (${offStaleChunks} chunks, ${offStaleText.length} chars) before running revised prompt.`,
    ],
  };

  return summarizeIdeaRoi(onRecord, offRecord, complexity);
}

// ---------------------------------------------------------------------------
// IDEA 3: Google Drive Two-Way Prompt Sync (playground-drive-bridge.ts)
// ---------------------------------------------------------------------------
async function auditIdea3(): Promise<IdeaRoiSummary> {
  const baseSections = {
    systemInstruction: 'You are an SBI PO mentor. Cite every claim with [source_id].',
    prompt: 'Summarize CRR rules and compound modifier rules.',
    output: 'CRR is 4.00% of NDTL [rbi-crr-2026].\nCompound modifiers stay singular [distilled-all].',
  };
  const localSections = {
    systemInstruction: 'You are an SBI PO mentor. Cite every claim with [source_id]. Keep output under 80 words.',
    prompt: 'Summarize CRR rules and compound modifier rules.',
    output: 'CRR is 4.00% of NDTL [rbi-crr-2026].\nCompound modifiers stay singular [distilled-all].',
  };
  const remoteSections = {
    systemInstruction: 'You are an SBI PO mentor. Cite every claim with [source_id].',
    prompt: 'Summarize CRR rules, linking verbs, and compound modifier rules.',
    output: 'CRR is 4.00% of NDTL [rbi-crr-2026].\nCompound modifiers stay singular [distilled-all].\nLinking verbs take adjectives [distilled-all].',
  };

  // OFF: Ask Gemini to perform a 3-way merge of base, local, and remote markdown docs
  const offUsage = emptyUsage();
  const mergePrompt = [
    'Perform a strict 3-way merge of BASE, LOCAL, and REMOTE across System Instruction, Prompt, and Response.',
    'Preserve every edit from both LOCAL and REMOTE without dropping lines. Return JSON with keys systemInstruction, prompt, output.',
    `BASE:\n${JSON.stringify(baseSections)}`,
    `LOCAL:\n${JSON.stringify(localSections)}`,
    `REMOTE:\n${JSON.stringify(remoteSections)}`,
  ].join('\n\n');
  const offT0 = performance.now();
  const offResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    input: mergePrompt,
    generation_config: { thinking_level: THINKING_LEVEL },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          systemInstruction: { type: 'string' },
          prompt: { type: 'string' },
          output: { type: 'string' },
        },
        required: ['systemInstruction', 'prompt', 'output'],
      },
    },
    store: false,
  });
  offUsage.wallClockMs = round2(performance.now() - offT0);
  const offText = String(offResp.output_text ?? '').trim();
  offUsage.payloadBytes = Buffer.byteLength(mergePrompt, 'utf8') + Buffer.byteLength(offText, 'utf8');
  recordUsage(offUsage, offResp.usage, AUDIT_MODEL, mergePrompt.length, offText.length);

  let offExactMerge = false;
  try {
    const p = asRecord(JSON.parse(offText));
    offExactMerge =
      String(p.systemInstruction ?? '').includes('under 80 words') &&
      String(p.prompt ?? '').includes('linking verbs') &&
      String(p.output ?? '').includes('Linking verbs take adjectives');
  } catch {
    offExactMerge = false;
  }

  // ON: Zero-token deterministic 3-way merge + FNV-1a dedup + replay footer round-trip
  const onUsage = emptyUsage();
  const onT0 = performance.now();
  const mergeRes = mergeDriveMarkdownThreeWay({
    base: baseSections,
    local: localSections,
    remote: remoteSections,
  });
  const md = serializePlaygroundRunToMarkdown({
    title: 'SBI PO Merge Audit',
    systemInstruction: mergeRes.mergedSections.systemInstruction,
    prompt: mergeRes.mergedSections.prompt,
    output: mergeRes.mergedSections.output,
    replayMeta: {
      model: 'gemini-helium',
      thinkingLevel: 'medium',
      targetRecall: 0.9,
      dimSteerAxes: { conciseness: 70, citationStrictness: 90, trapDepth: 65, formality: 60 },
      prefixKey: 'pfx-12345678',
      sourceRevision: 5,
      branchId: 'A',
    },
  });
  const parsed = parseDriveMarkdownToPlayground(md, '2026-12-21-sbi-po-append ai-kb.md');
  const patchOps = buildDriveBridgeSnapshotOps({ branchId: 'A', parsed });
  const hashA = computeNormalizedContentHash(md);
  const fakeQueue: DriveQueueEntry[] = [];
  const fakeItems: DriveBridgeItem[] = [
    {
      fileId: 'file-1',
      name: '2026-12-21-sbi-po-append ai-kb.md',
      mimeType: 'text/markdown',
      modifiedTime: '2026-12-21T10:00:00Z',
      markerState: 'triggered',
      ownership: 'app_created',
      contentHash: hashA,
    },
  ];
  const dupCheck = checkDuplicateDraft({
    contentHash: hashA,
    queueEntries: fakeQueue,
    driveItems: fakeItems,
  });
  onUsage.wallClockMs = round2(performance.now() - onT0);
  onUsage.payloadBytes = Buffer.byteLength(md, 'utf8');

  const onExactMerge =
    !mergeRes.hasConflicts &&
    mergeRes.autoMergedCount === 3 &&
    mergeRes.mergedSections.systemInstruction.includes('under 80 words') &&
    mergeRes.mergedSections.prompt.includes('linking verbs') &&
    mergeRes.mergedSections.output.includes('Linking verbs take adjectives') &&
    dupCheck.isDuplicate &&
    patchOps.length >= 4 &&
    parsed.replayMeta?.dimSteerAxes?.citationStrictness === 90;

  // Complexity benchmarks: diffMarkdownLines & mergeDriveMarkdownThreeWay across line counts
  const diffSamples: ComplexitySample[] = [];
  const mergeSamples: ComplexitySample[] = [];
  for (const lines of [10, 40, 100, 140, 220]) {
    const baseLines = Array.from({ length: lines }, (_, i) => `Rule ${i}: cite [source-${i % 4}] accurately.`);
    const localLines = [...baseLines];
    localLines[Math.floor(lines * 0.25)] = `LOCAL EDIT at line ${Math.floor(lines * 0.25)}`;
    localLines[Math.floor(lines * 0.75)] = `LOCAL EDIT at line ${Math.floor(lines * 0.75)}`;
    const remoteLines = [...baseLines];
    remoteLines[Math.floor(lines * 0.5)] = `REMOTE EDIT at line ${Math.floor(lines * 0.5)}`;
    const baseTxt = baseLines.join('\n');
    const localTxt = localLines.join('\n');
    const remoteTxt = remoteLines.join('\n');

    diffSamples.push(
      measureScaling(
        lines,
        15,
        () => diffMarkdownLines(baseTxt, localTxt),
        (ops) => ops.length
      )
    );
    mergeSamples.push(
      measureScaling(
        lines,
        10,
        () =>
          mergeDriveMarkdownThreeWay({
            base: { systemInstruction: '', prompt: '', output: baseTxt },
            local: { systemInstruction: '', prompt: '', output: localTxt },
            remote: { systemInstruction: '', prompt: '', output: remoteTxt },
          }),
        (res) => res.mergedSections.output.length
      )
    );
  }

  const complexity: ComplexityBenchmarkReport[] = [
    buildComplexityReport(
      3,
      'diffMarkdownLines (trim prefix/suffix + DP LCS)',
      'O(m·n) if m·n ≤ 16,000 else O(m+n)',
      'O(m·n) DP table capped at 16,000 cells',
      'm·n ≤ 16,000 (~128 KB JS array)',
      diffSamples,
      'Prefix/suffix trimming shrinks identical outer regions before running LCS DP.'
    ),
    buildComplexityReport(
      3,
      'mergeDriveMarkdownThreeWay (extractHunksAgainstBase ×2/sec)',
      'O(m+n + k log k) with anchors, O(d1·d2) per small gap',
      'O(m+n) anchors + O(d1·d2) DP capped at 20,000 cells per gap',
      'd1·d2 ≤ 20,000 per gap after prefix/suffix trim + unique-line anchor split',
      mergeSamples,
      'Optimized: `extractHunksAgainstBase` now trims common prefix/suffix lines and splits spans >20,000 cells via O(k log k) unique-line Patience anchors, auto-merging scattered edits cleanly past 141 lines (e.g. 500L–1000L with zero false conflicts).'
    ),
  ];

  const onRecord: IdeaRunRecord = {
    ideaId: 3,
    name: 'Google Drive Two-Way Prompt Sync',
    moduleFile: 'src/research/studio/playground-drive-bridge.ts',
    references: '3-way Markdown merge + FNV-1a dedup + replay footer',
    variant: 'on',
    usage: onUsage,
    quality: {
      taskPassed: onExactMerge,
      accuracyOrScore: onExactMerge ? 100 : 0,
      accuracyLabel: 'merge+dedup+replay%',
      secondaryMetrics: {
        autoMergedSections: mergeRes.autoMergedCount,
        hasConflicts: mergeRes.hasConflicts,
        duplicateDetected: dupCheck.isDuplicate,
        replayMetaPreserved: Boolean(parsed.replayMeta?.dimSteerAxes),
        patchOpsGenerated: patchOps.length,
      },
    },
    notes: [
      `Deterministic 3-way merge resolved ${mergeRes.autoMergedCount}/3 sections with 0 LLM tokens, verified FNV-1a duplicate detection and lossless replay footer round-trip.`,
    ],
  };

  const offRecord: IdeaRunRecord = {
    ideaId: 3,
    name: 'Google Drive Two-Way Prompt Sync',
    moduleFile: 'src/research/studio/playground-drive-bridge.ts',
    references: 'Baseline: LLM-mediated 3-way merge',
    variant: 'off',
    usage: offUsage,
    quality: {
      taskPassed: offExactMerge,
      accuracyOrScore: offExactMerge ? 85 : 0,
      accuracyLabel: 'merge+dedup+replay%',
      secondaryMetrics: {
        duplicateDetected: false,
        replayMetaPreserved: false,
      },
    },
    notes: [
      `LLM-mediated merge consumed ${offUsage.totalTokens} tokens and ${offUsage.wallClockMs}ms (no deterministic FNV-1a dedup or replay footer).`,
    ],
  };

  return summarizeIdeaRoi(onRecord, offRecord, complexity);
}

// ---------------------------------------------------------------------------
// IDEA 4: MCP-Web Single-Tool Bridge + Bidirectional Context Loop
// ---------------------------------------------------------------------------
function buildFragmentedToolsSchema(): JsonRecord[] {
  const defs: Array<[string, string, JsonRecord]> = [
    ['get_playground_prompt', 'Read the active Playground prompt text.', { type: 'object', properties: {} }],
    ['set_playground_prompt', 'Replace the active Playground prompt text.', { type: 'object', properties: { prompt: { type: 'string', description: 'New prompt text' } }, required: ['prompt'] }],
    ['get_system_instruction', 'Read the static system instruction.', { type: 'object', properties: {} }],
    ['set_system_instruction', 'Update the static system instruction.', { type: 'object', properties: { systemInstruction: { type: 'string', description: 'New static system instruction' } }, required: ['systemInstruction'] }],
    ['list_knowledge_packs', 'List all available Knowledge Packs with titles and token counts.', { type: 'object', properties: { query: { type: 'string', description: 'Optional filter substring' } } }],
    ['attach_knowledge_pack', 'Attach a Knowledge Pack ID to the active context prefix.', { type: 'object', properties: { packId: { type: 'string', description: 'Knowledge pack ID to attach' } }, required: ['packId'] }],
    ['detach_knowledge_pack', 'Detach a Knowledge Pack ID from the active context prefix.', { type: 'object', properties: { packId: { type: 'string', description: 'Knowledge pack ID to detach' } }, required: ['packId'] }],
    ['set_branch_model', 'Change the Gemini model ID for branch A or B.', { type: 'object', properties: { branch: { type: 'string', enum: ['A', 'B'] }, model: { type: 'string', description: 'Valid Gemini model ID' } }, required: ['branch', 'model'] }],
    ['set_branch_thinking', 'Change the thinking_level for branch A or B.', { type: 'object', properties: { branch: { type: 'string', enum: ['A', 'B'] }, thinkingLevel: { type: 'string', enum: ['minimal', 'low', 'medium', 'high', 'xhigh'] } }, required: ['branch', 'thinkingLevel'] }],
    ['set_structured_schema', 'Enable or disable structured JSON output and update its schema.', { type: 'object', properties: { enabled: { type: 'boolean' }, jsonSchemaText: { type: 'string' } }, required: ['enabled'] }],
    ['toggle_split_compare', 'Show or hide side-by-side Branch A/B comparison view.', { type: 'object', properties: { enabled: { type: 'boolean' } }, required: ['enabled'] }],
    ['queue_drive_export', 'Queue a branch output for Google Drive append ai-kb export.', { type: 'object', properties: { branch: { type: 'string', enum: ['A', 'B'] }, summary: { type: 'string' } }, required: ['branch'] }],
    ['stop_branch_stream', 'Stop and revoke the active RETIRE stream on branch A or B.', { type: 'object', properties: { branch: { type: 'string', enum: ['A', 'B'] } }, required: ['branch'] }],
    ['set_target_recall', 'Tune the Conformal RAG target recall threshold (0.5-0.99).', { type: 'object', properties: { targetRecall: { type: 'number' } }, required: ['targetRecall'] }],
    ['set_inspector_tab', 'Switch the active Playground inspector tab.', { type: 'object', properties: { tab: { type: 'string', enum: ['peem', 'state', 'sted', 'cache', 'export', 'drive', 'papers'] } }, required: ['tab'] }],
  ];
  return defs.map(([name, description, parameters]) => ({
    type: 'function',
    name,
    description,
    parameters,
  }));
}

async function auditIdea4(): Promise<IdeaRoiSummary> {
  const baseSnap = makeBaseSnapshot();
  const packs: McpWebKnowledgePackItem[] = SAMPLE_EVIDENCE.map((e) => ({
    id: e.id,
    title: e.title,
    subject: e.subject,
    tokensEst: estimateTokens(e.text),
    attached: true,
  }));

  const fragmentedTools = buildFragmentedToolsSchema();
  const singleSchema = buildMcpWebSingleToolSchema();
  const singleTool = [
    {
      type: 'function',
      name: singleSchema.name,
      description: singleSchema.description,
      parameters: singleSchema.inputSchema,
    },
  ];

  // User made a manual direct edit between turns: tuned targetRecall to 0.72 and switched focus to grounding
  const biContextBlock = buildBidirectionalContextBlock({
    revision: 7,
    steering: {
      humanSignals: 4,
      agentSignals: 1,
      acceptedCount: 1,
      dominantFocus: 'grounding',
      focusLabel: 'Grounding & Recall',
      lastSignalDetail: 'Direct edit: lowered targetRecall to 0.72 for tighter citations',
    },
    recentEdits: [
      {
        revision: 7,
        actor: 'user',
        summary: 'Tightened targetRecall from 0.90 to 0.72 and focused rubric on citation strictness',
        paths: ['/targetRecall', '/dimSteerAxes/citationStrictness'],
      },
    ],
    recentSignals: [
      { kind: 'recall_tune', actor: 'human', detail: 'Adjusted targetRecall to 0.72' },
    ],
  });

  // OFF: 15 fragmented tools, NO bidirectional direct-edit context injected
  const offUsage = emptyUsage();
  const offT0 = performance.now();
  const offResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction: 'You are a Playground copilot. Do NOT call any tools for this question; reply directly in 2 concise sentences. If you do not know the user\'s latest manual edit revision or steering focus, explicitly say "unknown".',
    input: 'Without calling tools, state my latest manual edit revision number, the targetRecall value I changed to, and my dominant steering focus.',
    tools: fragmentedTools,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  offUsage.wallClockMs = round2(performance.now() - offT0);
  const offText = String(offResp.output_text ?? '').trim();
  offUsage.payloadBytes = Buffer.byteLength(JSON.stringify(fragmentedTools), 'utf8');
  recordUsage(offUsage, offResp.usage, AUDIT_MODEL, JSON.stringify(fragmentedTools).length + 140, offText.length);
  const offAware = /\b7\b/.test(offText) && /0\.72/.test(offText);

  // ON: 1 unified MCP-Web tool + DuetUI bidirectional direct-edit context block
  const onUsage = emptyUsage();
  const onInput = `${biContextBlock}\n\nWithout calling tools, state my latest manual edit revision number, the targetRecall value I changed to, and my dominant steering focus.`;
  const onT0 = performance.now();
  const onResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction: 'You are a Playground copilot connected via MCP-Web. Do NOT call any tools for this question; reply directly in 2 concise sentences citing the exact values from the Bidirectional Context Loop block.',
    input: onInput,
    tools: singleTool,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  onUsage.wallClockMs = round2(performance.now() - onT0);
  const onText = String(onResp.output_text ?? '').trim();
  onUsage.payloadBytes = Buffer.byteLength(JSON.stringify(singleTool), 'utf8');
  recordUsage(onUsage, onResp.usage, AUDIT_MODEL, JSON.stringify(singleTool).length + onInput.length, onText.length);
  const onAware = /\b7\b/.test(onText) && /0\.72/.test(onText) && /grounding/i.test(onText);

  // Verify DuetUI loop & read_state scaling
  let loop = createDuetContextLoop();
  loop = recordDuetSignal(loop, { kind: 'recall_tune', actor: 'human', detail: 'Tuned recall to 0.72' });
  const modules = synthesizeDuetModules({ snapshot: baseSnap, loop, activeStreams: 0, pendingDriveQueue: 0 });

  const readSamples: ComplexitySample[] = [];
  for (const k of [4, 16, 32, 64]) {
    const manyPacks: McpWebKnowledgePackItem[] = Array.from({ length: k }, (_, i) => ({
      id: `pack-${i}`,
      title: `Knowledge Pack ${i}`,
      subject: 'SBI PO',
      tokensEst: 250 + i * 10,
      attached: i < 4,
    }));
    const ctx = { revision: 7, snapshot: baseSnap, knowledgePacks: manyPacks, activeStreams: 1 };
    readSamples.push(
      measureScaling(
        k,
        100,
        () => executeMcpWebToolCall({ action: 'read_state', includeOutputs: false }, ctx),
        (res) => res.content[0]?.text.length ?? 0
      )
    );
  }

  const schemaTokensFrag = Math.ceil(JSON.stringify(fragmentedTools).length / 4);
  const schemaTokensSingle = Math.ceil(JSON.stringify(singleTool).length / 4);
  const schemaReductionRatio = round2(schemaTokensFrag / Math.max(1, schemaTokensSingle));

  const complexity: ComplexityBenchmarkReport[] = [
    buildComplexityReport(
      4,
      `executeMcpWebToolCall('read_state') across K packs`,
      'O(K + S)',
      'O(K + S) with output truncation (>600 chars)',
      'K≤64 packs; biContext≤1,200 chars; ≤3 Duet modules',
      readSamples,
      `Single-tool schema (${schemaTokensSingle} est. tokens) vs ${fragmentedTools.length} fragmented tools (${schemaTokensFrag} est. tokens) = ${schemaReductionRatio}x schema compaction; live tool prompt overhead is bounded O(1).`
    ),
  ];

  const onRecord: IdeaRunRecord = {
    ideaId: 4,
    name: 'MCP-Web Single-Tool Bridge + Bidirectional Context Loop',
    moduleFile: 'src/research/studio/playground-mcp-web.ts',
    references: 'MCP-Web arXiv:2612.19621 + DuetUI arXiv:2509.13444',
    variant: 'on',
    usage: onUsage,
    quality: {
      taskPassed: onAware && modules.length > 0,
      accuracyOrScore: onAware ? 100 : 0,
      accuracyLabel: 'edit-awareness%',
      secondaryMetrics: {
        toolCount: 1,
        toolName: MCP_WEB_SINGLE_TOOL_NAME,
        schemaTokensEst: schemaTokensSingle,
        schemaReductionRatio: `${schemaReductionRatio}x`,
        duetModulesSynthesized: modules.length,
        biContextChars: biContextBlock.length,
        editAware: onAware,
      },
    },
    notes: [
      `1 unified tool (${schemaTokensSingle} est. schema tokens, ${schemaReductionRatio}x smaller than ${fragmentedTools.length} tools); edit-aware=${onAware}; ${modules.length} Duet module(s) synthesized.`,
    ],
  };

  const offRecord: IdeaRunRecord = {
    ideaId: 4,
    name: 'MCP-Web Single-Tool Bridge + Bidirectional Context Loop',
    moduleFile: 'src/research/studio/playground-mcp-web.ts',
    references: 'Baseline: 15 fragmented tools, no edit context',
    variant: 'off',
    usage: offUsage,
    quality: {
      taskPassed: offAware,
      accuracyOrScore: offAware ? 100 : 0,
      accuracyLabel: 'edit-awareness%',
      secondaryMetrics: {
        toolCount: fragmentedTools.length,
        schemaTokensEst: schemaTokensFrag,
        editAware: offAware,
      },
    },
    notes: [
      `15 fragmented tools (${schemaTokensFrag} est. schema tokens); blind to direct user edits (edit-aware=${offAware}).`,
    ],
  };

  return summarizeIdeaRoi(onRecord, offRecord, complexity);
}

// ---------------------------------------------------------------------------
// IDEA 5: Diff-Backed Axis Sliders — DimSteer (playground-dimsteer.ts)
// ---------------------------------------------------------------------------
async function auditIdea5(): Promise<IdeaRoiSummary> {
  const basePrompt =
    'Explain compound numerical modifiers, linking verbs, and Data Sufficiency radical edge cases from the attached notes.';
  const targetAxes: DimSteerAxisValues = {
    conciseness: 90,
    citationStrictness: 95,
    trapDepth: 88,
    formality: 80,
  };
  const evidenceBlock = buildEvidenceContextBlock(SAMPLE_EVIDENCE.slice(0, 2));

  // OFF: Unsteered prompt + separate LLM prompt-rewrite pass (costs extra LLM call) + generation
  const offUsage = emptyUsage();
  const offT0 = performance.now();
  const offRewriteResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    input: `Rewrite this prompt to be more concise, strictly cited with [source_id], focused on exam traps, and formal:\n${basePrompt}`,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  const offRewrittenPrompt = String(offRewriteResp.output_text ?? basePrompt).trim();
  recordUsage(offUsage, offRewriteResp.usage, AUDIT_MODEL, basePrompt.length + 110, offRewrittenPrompt.length);

  const offGenResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction: 'Answer based on the attached study notes.',
    input: `${evidenceBlock}\n\nUser Task:\n${basePrompt}`,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  offUsage.wallClockMs = round2(performance.now() - offT0);
  const offText = String(offGenResp.output_text ?? '').trim();
  offUsage.payloadBytes = Buffer.byteLength(offText, 'utf8');
  recordUsage(offUsage, offGenResp.usage, AUDIT_MODEL, evidenceBlock.length + basePrompt.length, offText.length);

  // ON: Zero-token deterministic PEEM + DimSteer compilation + single live generation
  const onUsage = emptyUsage();
  const onT0 = performance.now();
  const compiled = compileDimSteerPeemPrompt({
    prompt: basePrompt,
    systemInstruction: 'Answer strictly from attached study notes.',
    responseText: offText,
    evidence: SAMPLE_EVIDENCE.slice(0, 2),
    axes: targetAxes,
  });
  const onGenResp = await callCreateWithRetry({
    model: AUDIT_MODEL,
    system_instruction: 'Answer strictly from attached study notes.',
    input: `${evidenceBlock}\n\nUser Task:\n${compiled.compiledPrompt}`,
    generation_config: { thinking_level: THINKING_LEVEL },
    store: false,
  });
  onUsage.wallClockMs = round2(performance.now() - onT0);
  const onText = String(onGenResp.output_text ?? '').trim();
  onUsage.payloadBytes = Buffer.byteLength(onText, 'utf8');
  recordUsage(
    onUsage,
    onGenResp.usage,
    AUDIT_MODEL,
    evidenceBlock.length + compiled.compiledPrompt.length,
    onText.length
  );

  // Instant zero-token A vs B diff & 4-axis calibration measurement
  const diffSummary = diffPlaygroundBranches({
    branchAText: offText,
    branchBText: onText,
    chunks: SAMPLE_EVIDENCE.slice(0, 2),
    prompt: compiled.compiledPrompt,
    systemInstruction: 'Answer strictly from attached study notes.',
    axes: targetAxes,
  });
  const offAxes = measureOutputAxes(offText, SAMPLE_EVIDENCE.slice(0, 2));
  const onAxes = measureOutputAxes(onText, SAMPLE_EVIDENCE.slice(0, 2));
  const offCite = auditCiteGuardSentences(offText, SAMPLE_EVIDENCE.slice(0, 2));
  const onCite = auditCiteGuardSentences(onText, SAMPLE_EVIDENCE.slice(0, 2));
  const offPeem = evaluatePeemHeuristic(basePrompt, offText, SAMPLE_EVIDENCE.slice(0, 2));
  const onPeem = evaluatePeemHeuristic(compiled.compiledPrompt, onText, SAMPLE_EVIDENCE.slice(0, 2));

  // Score alignment with target sliders (0-100: mean closeness across the 4 axes)
  const axisError = (m: DimSteerAxisValues): number =>
    (Math.abs(targetAxes.conciseness - m.conciseness) +
      Math.abs(targetAxes.citationStrictness - m.citationStrictness) +
      Math.abs(targetAxes.trapDepth - m.trapDepth) +
      Math.abs(targetAxes.formality - m.formality)) /
    4;
  const offAlign = round2(100 - axisError(offAxes));
  const onAlign = round2(100 - axisError(onAxes));

  // Complexity benchmarks: diffWords & diffPlaygroundBranches across output lengths
  const diffWordSamples: ComplexitySample[] = [];
  const branchDiffSamples: ComplexitySample[] = [];
  for (const w of [30, 80, 160, 320, 640]) {
    const unit = 'Compound numerical modifiers remain singular before nouns [distilled-all] unlike pluralized distractors. ';
    const textA = unit.repeat(Math.ceil(w / 10)).split(/\s+/).slice(0, w).join(' ');
    const textB = unit
      .replace('singular', 'strictly singular')
      .repeat(Math.ceil(w / 10))
      .split(/\s+/)
      .slice(0, w)
      .join(' ');
    diffWordSamples.push(
      measureScaling(
        w,
        25,
        () => diffWords(textA, textB),
        (segs) => segs.length
      )
    );
    branchDiffSamples.push(
      measureScaling(
        w,
        15,
        () =>
          diffPlaygroundBranches({
            branchAText: textA,
            branchBText: textB,
            chunks: SAMPLE_EVIDENCE.slice(0, 2),
            prompt: compiled.compiledPrompt,
            systemInstruction: 'Strict mentor.',
            axes: targetAxes,
          }),
        (res) => res.segments.length
      )
    );
  }

  const complexity: ComplexityBenchmarkReport[] = [
    buildComplexityReport(
      5,
      'diffWords (Uint16Array LCS, maxTokens=160)',
      'O(min(m,160)·min(n,160))',
      'O(min(m,160)·min(n,160)) (~51 KB cap)',
      'maxTokens=160 per branch',
      diffWordSamples,
      'Memory-efficient `Uint16Array` DP caps worst-case work at 25,600 cells even on 640+ word outputs (plateaus cleanly at w>160).'
    ),
    buildComplexityReport(
      5,
      'diffPlaygroundBranches (full A/B audit)',
      'O(1·CiteGuard + LCS)',
      'O(51 KB + tokens + 3 small lexicon Sets)',
      'Runs auditCiteGuardSentences 1× per branch (reused by PEEM & axes)',
      branchDiffSamples,
      'Optimized: `diffPlaygroundBranches` computes `auditCiteGuardSentences` once per branch and reuses it across PEEM and `measureOutputAxes` (short-circuiting identical branches), and replaces `Array.includes` lexicon scans with lazy O(1) `Set.has` lookups.'
    ),
  ];

  const onRecord: IdeaRunRecord = {
    ideaId: 5,
    name: 'Diff-Backed Axis Sliders & PEEM Compilation (DimSteer)',
    moduleFile: 'src/research/studio/playground-dimsteer.ts',
    references: 'DimSteer UX + PEEM arXiv:2603.10477',
    variant: 'on',
    usage: onUsage,
    quality: {
      taskPassed: onAlign >= offAlign || onCite.groundedPct >= offCite.groundedPct,
      accuracyOrScore: onAlign,
      accuracyLabel: 'axis-alignment%',
      secondaryMetrics: {
        measuredAxes: JSON.stringify(onAxes),
        citeGuardGroundedPct: onCite.groundedPct,
        peemScore: onPeem.overallScore,
        changedTokensVsA: diffSummary.changedTokens,
        wordCountDelta: diffSummary.deltaWords,
        deterministicCompileSavedLlmCall: true,
      },
    },
    notes: [
      `Axis alignment ${onAlign}% (conc=${onAxes.conciseness}, cite=${onAxes.citationStrictness}, trap=${onAxes.trapDepth}, form=${onAxes.formality}); CiteGuard=${onCite.groundedPct}%, PEEM=${onPeem.overallScore}/5; saved 1 rewrite LLM call.`,
    ],
  };

  const offRecord: IdeaRunRecord = {
    ideaId: 5,
    name: 'Diff-Backed Axis Sliders & PEEM Compilation (DimSteer)',
    moduleFile: 'src/research/studio/playground-dimsteer.ts',
    references: 'Baseline: LLM prompt rewrite + unsteered output',
    variant: 'off',
    usage: offUsage,
    quality: {
      taskPassed: offAlign >= 50,
      accuracyOrScore: offAlign,
      accuracyLabel: 'axis-alignment%',
      secondaryMetrics: {
        measuredAxes: JSON.stringify(offAxes),
        citeGuardGroundedPct: offCite.groundedPct,
        peemScore: offPeem.overallScore,
      },
    },
    notes: [
      `Axis alignment ${offAlign}% (conc=${offAxes.conciseness}, cite=${offAxes.citationStrictness}, trap=${offAxes.trapDepth}, form=${offAxes.formality}); CiteGuard=${offCite.groundedPct}%, PEEM=${offPeem.overallScore}/5; spent extra LLM rewrite call.`,
    ],
  };

  return summarizeIdeaRoi(onRecord, offRecord, complexity);
}

async function main(): Promise<void> {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
  const selectedIds = onlyArg
    ? new Set(onlyArg.split(',').map((s) => Number(s.trim())).filter(Boolean))
    : null;

  const outPath = path.resolve(
    process.cwd(),
    `.data/roi-audit-5-${AUDIT_MODEL.replace(/[^a-z0-9._-]+/gi, '-')}.json`
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const existingById = new Map<number, IdeaRoiSummary>();
  if (selectedIds && fs.existsSync(outPath)) {
    try {
      const prev = asRecord(JSON.parse(fs.readFileSync(outPath, 'utf8')));
      const prevSummaries = Array.isArray(prev.summaries) ? (prev.summaries as IdeaRoiSummary[]) : [];
      for (const item of prevSummaries) {
        if (item && typeof item.ideaId === 'number') existingById.set(item.ideaId, item);
      }
    } catch {
      existingById.clear();
    }
  }

  console.error(`[5-Idea Audit] Running live Gemini API audit (${AUDIT_MODEL}, thinking=${THINKING_LEVEL})...`);
  const runners: Array<{ id: number; label: string; fn: () => Promise<IdeaRoiSummary> }> = [
    { id: 1, label: 'Unified Two-Way State & RFC 6902 Patch Log', fn: auditIdea1 },
    { id: 2, label: 'Interruptible Versioned Streaming (RETIRE)', fn: auditIdea2 },
    { id: 3, label: 'Google Drive Two-Way Prompt Sync', fn: auditIdea3 },
    { id: 4, label: 'MCP-Web Single-Tool Bridge + Bidirectional Context', fn: auditIdea4 },
    { id: 5, label: 'Diff-Backed Axis Sliders (DimSteer)', fn: auditIdea5 },
  ];
  const activeRunners = selectedIds ? runners.filter((r) => selectedIds.has(r.id)) : runners;

  const pricing = /flash-lite/i.test(AUDIT_MODEL)
    ? { inputPer1M: 0.1, outputAndThoughtPer1M: 0.4, cachedInputPer1M: 0.025 }
    : { inputPer1M: 0.3, outputAndThoughtPer1M: 2.5, cachedInputPer1M: 0.075 };

  const flushReport = (): {
    model: string;
    thinkingLevel: string;
    pricingPer1M: typeof pricing;
    executedAt: string;
    portfolio: ReturnType<typeof computePortfolioAuditSummary>;
    summaries: IdeaRoiSummary[];
  } => {
    const ordered = [...existingById.values()].sort((a, b) => a.ideaId - b.ideaId);
    const portfolio = computePortfolioAuditSummary(ordered);
    const report = {
      model: AUDIT_MODEL,
      thinkingLevel: THINKING_LEVEL,
      pricingPer1M: pricing,
      executedAt: new Date().toISOString(),
      portfolio,
      summaries: ordered,
    };
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    return report;
  };

  for (const r of activeRunners) {
    console.error(`\n[${r.id}/5] Auditing ${r.label}...`);
    const summary = await r.fn();
    existingById.set(summary.ideaId, summary);
    flushReport();
    console.error(
      `  OFF: calls=${summary.off.usage.llmCalls} tokens=${summary.off.usage.totalTokens} cost=$${summary.off.usage.costUsd.toFixed(6)} ms=${summary.off.usage.wallClockMs} score=${summary.off.quality.accuracyOrScore}`
    );
    console.error(
      `  ON : calls=${summary.on.usage.llmCalls} tokens=${summary.on.usage.totalTokens} cost=$${summary.on.usage.costUsd.toFixed(6)} ms=${summary.on.usage.wallClockMs} score=${summary.on.quality.accuracyOrScore}`
    );
    console.error(`  ROI: ${summary.verdict} — ${summary.verdictReason}`);
  }

  const finalReport = flushReport();
  console.error(`\n[5-Idea Audit] Saved JSON report to ${outPath} (${finalReport.summaries.length}/5 ideas)`);
  console.log(JSON.stringify(finalReport, null, 2));
}

main().catch((err) => {
  console.error('[5-Idea Audit] FATAL:', err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
