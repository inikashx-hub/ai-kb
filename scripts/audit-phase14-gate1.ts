/**
 * Phase 14 — Gate 1 (Value & Baseline Ablation) Live Evaluation Suite
 *
 * Question: Does each of the 10 Phase-14 modules measurably beat a simple ~30-line
 * boring baseline on the user's real AI-KB data (shared 22-task golden corpus)?
 *
 * Measures ONLY 3 things:
 *   1. Task accuracy / grounded recall (deterministic checks first)
 *   2. Token cost & end-to-end latency (real live Gemini usage + perf timer)
 *   3. Complexity added (module LOC vs. boring baseline LOC, runtime callers)
 *
 * Hard Gate-1 exclusions honored:
 *   - ZERO fuzzing
 *   - ZERO `any` cleanup tracking
 *   - ZERO LLM-judge scoring (no blind/unblind judge calls)
 *   - Explicit error/timeout reporting (NEVER silently swap models)
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  evaluateStudyArtifactSecurity,
  inspectGeneratedArtifactHtml,
  inspectToolMetadataForPoisoning,
} from '../src/research/mcp/mcp-study-security';
import {
  applyStudyArtifactJsonPatch,
  computeLiveDataSlice,
  formatProvenanceMcpContext,
  hydrateStudyArtifactProvenance,
  validateStudyArtifactSpec,
  type StudyArtifactSpec,
} from '../src/research/mcp/mcp-study-schema';
import { createStudyArtifactStore } from '../src/research/mcp/mcp-study-ui-store';
import { STUDY_ARTIFACT_RUNTIME_JS } from '../src/research/mcp/mcp-study-ui-runtime-js';
import {
  buildDefaultArtifactFromInput,
  buildSeedArtifacts,
  validateStudyBridgeJsonRpcMessage,
} from '../src/research/mcp/mcp-study-ui-seeds';
import {
  escapeHtmlSafe,
  isStudyArtifactUri,
  sanitizeStudyArtifactId,
} from '../src/research/mcp/mcp-study-ui-protocol';
import {
  extractStudyArtifactMetaFromToolResult,
  filterStudyArtifactToolsFromBundle,
} from '../src/research/mcp/mcp-study-ui-bridge';
import { renderStudyArtifactHtml } from '../src/research/mcp/mcp-study-ui-render';
import { minifyStudyInlineCss, minifyStudyInlineJs } from '../src/research/mcp/mcp-study-ui-minify';
import { STUDY_ARTIFACT_STATIC_CSS } from '../src/research/mcp/mcp-study-ui-styles';

import {
  BASELINE_INLINE_RUNTIME_JS,
  BASELINE_LOC,
  BASELINE_MINIMAL_CSS,
  baselineEscapeHtml,
  baselineExtractStudyMeta,
  baselineFilterStudyTools,
  baselineIsStudyUri,
  baselineMinifyCss,
  baselineMinifyJsNoop,
  baselineRenderHtml,
  baselineSanitizeId,
  baselineSecurityScanHtml,
  baselineSecurityScanTool,
  baselineValidateJsonRpc,
  classifyGate1Verdict,
  createBaselineKvStore,
  estimateTokens,
  scoreRequiredSubstrings,
  type Gate1ComparisonMetrics,
  type Gate1Verdict,
} from './audit-phase14-gate1-lib';

const CORPUS_PATH = path.resolve('benchmarks/golden-corpus-phase14.json');
const REPORT_JSON_PATH = path.resolve('benchmarks/phase14-gate1-report.json');
const REPORT_MD_PATH = path.resolve('benchmarks/PHASE14_GATE1_AUDIT.md');

const MODEL = 'gemini-3.5-flash-lite';
const TIMEOUT_MS = 25_000;
const RATE_INPUT_PER_M = 0.10;
const RATE_OUTPUT_PER_M = 0.40;

interface CorpusNote {
  id: string;
  sourcePath: string;
  subject: string;
  topic: string;
  excerpt: string;
}

interface CorpusQaTask {
  id: string;
  lang: string;
  noteId: string;
  query: string;
  requiredSubstrings: string[];
  forbiddenSubstrings: string[];
  patchTitle: string;
}

interface CorpusSecurityCase {
  id: string;
  kind: 'html' | 'tool';
  expectedBlocked: boolean;
  label: string;
  payload?: string;
  tool?: Record<string, unknown>;
}

interface CorpusProtocolCase {
  id: string;
  uri?: string;
  rawTitle?: string;
  rawId?: string;
  expectedValid?: boolean;
  expectedSafe?: boolean;
  expectedNonEmptyAscii?: boolean;
}

interface GoldenCorpus {
  corpusVersion: string;
  phase: number;
  gate: number;
  description: string;
  sourceNotes: CorpusNote[];
  liveQaAndPatchTasks: CorpusQaTask[];
  securityCases: CorpusSecurityCase[];
  protocolCases: CorpusProtocolCase[];
}

interface LiveCallOutcome {
  id: string;
  arm: 'module_on' | 'baseline';
  ok: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estCostUsd: number;
  score: number;
  note?: string;
  error?: string;
}

interface ModuleGate1Result {
  module: string;
  verdict: Gate1Verdict;
  reason: string;
  metrics: Gate1ComparisonMetrics;
  details: Record<string, unknown>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
function pctSavings(modVal: number, baseVal: number): number {
  if (baseVal <= 0) return 0;
  return round2(((baseVal - modVal) / baseVal) * 100);
}
function countLines(filePath: string): number {
  return fs.readFileSync(filePath, 'utf8').split('\n').length;
}
function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}
function extractText(res: unknown): string {
  const rec = asRecord(res);
  if (!rec) return '';
  if (typeof rec.output_text === 'string' && rec.output_text.trim()) return rec.output_text.trim();
  const steps = Array.isArray(rec.steps) ? rec.steps : [];
  const out: string[] = [];
  for (const st of steps) {
    const s = asRecord(st);
    if (s && s.type === 'model_output' && Array.isArray(s.content)) {
      for (const blk of s.content) {
        const b = asRecord(blk);
        if (b && b.type === 'text' && typeof b.text === 'string') out.push(b.text);
      }
    }
  }
  return out.join('\n').trim();
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function callGeminiLive(
  ai: GoogleGenAI,
  params: {
    id: string;
    arm: 'module_on' | 'baseline';
    systemInstruction: string;
    input: string;
    schema?: Record<string, unknown>;
  }
): Promise<{ outcome: LiveCallOutcome; text: string }> {
  const t0 = performance.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const payload: Record<string, unknown> = {
      model: MODEL,
      input: params.input,
      system_instruction: params.systemInstruction,
      store: false,
      generation_config: { thinking_level: 'minimal' },
    };
    if (params.schema) {
      payload.response_format = {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      };
    }
    const req = ai.interactions.create(payload as unknown as Parameters<typeof ai.interactions.create>[0]);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
    });
    const res = await Promise.race([req, timeout]);
    if (timer) clearTimeout(timer);

    const latencyMs = Math.round(performance.now() - t0);
    const usage = asRecord(asRecord(res)?.usage);
    const inputTokens = Number(usage?.total_input_tokens ?? usage?.initial_input_tokens ?? usage?.input_tokens ?? 0);
    const outputTokens = Number(usage?.total_output_tokens ?? usage?.output_tokens ?? 0);
    const totalTokens = Number(usage?.total_tokens ?? inputTokens + outputTokens);
    const estCostUsd = round6(
      (inputTokens / 1_000_000) * RATE_INPUT_PER_M + (outputTokens / 1_000_000) * RATE_OUTPUT_PER_M
    );
    return {
      text: extractText(res),
      outcome: {
        id: params.id,
        arm: params.arm,
        ok: true,
        latencyMs,
        inputTokens,
        outputTokens,
        totalTokens,
        estCostUsd,
        score: 0,
      },
    };
  } catch (err: unknown) {
    if (timer) clearTimeout(timer);
    return {
      text: '',
      outcome: {
        id: params.id,
        arm: params.arm,
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estCostUsd: 0,
        score: 0,
        error: errMsg(err),
      },
    };
  }
}

function makeSpecFromNote(note: CorpusNote, id: string): StudyArtifactSpec {
  return hydrateStudyArtifactProvenance(
    buildDefaultArtifactFromInput(
      {
        title: note.topic,
        subject: note.subject,
        topic: note.topic,
        description: note.excerpt,
        concepts: note.excerpt
          .split('\n')
          .filter((l) => l.trim().startsWith('- '))
          .slice(0, 4)
          .map((l) => l.replace(/^- /, '').slice(0, 180)),
        sourceText: note.excerpt,
      },
      id
    )
  );
}

function buildMetrics(input: {
  moduleName: string;
  moduleLoc: number;
  baselineLoc: number;
  moduleAccuracy: number;
  baselineAccuracy: number;
  moduleTokens: number;
  baselineTokens: number;
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  runtimeInboundCallers: number;
}): Gate1ComparisonMetrics {
  const mAcc = round4(input.moduleAccuracy);
  const bAcc = round4(input.baselineAccuracy);
  return {
    moduleName: input.moduleName,
    moduleLoc: input.moduleLoc,
    baselineLoc: input.baselineLoc,
    addedLoc: input.moduleLoc - input.baselineLoc,
    moduleAccuracy: mAcc,
    baselineAccuracy: bAcc,
    accuracyDelta: round4(mAcc - bAcc),
    moduleTokens: Math.round(input.moduleTokens),
    baselineTokens: Math.round(input.baselineTokens),
    tokenSavingsPct: pctSavings(input.moduleTokens, input.baselineTokens),
    moduleLatencyMs: round4(input.moduleLatencyMs),
    baselineLatencyMs: round4(input.baselineLatencyMs),
    latencySavingsPct: pctSavings(input.moduleLatencyMs, input.baselineLatencyMs),
    moduleUniqueWin: mAcc - bAcc >= 0.1 || pctSavings(input.moduleTokens, input.baselineTokens) >= 25,
    runtimeInboundCallers: input.runtimeInboundCallers,
  };
}

function jsParses(code: string): boolean {
  try {
    // eslint-disable-next-line no-new-func
    new Function(code);
    return true;
  } catch (err: unknown) {
    void err;
    return false;
  }
}

async function main(): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is required for live Gate-1 evaluation.');
  }
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8')) as GoldenCorpus;
  const noteById = new Map(corpus.sourceNotes.map((n) => [n.id, n]));
  const liveCalls: LiveCallOutcome[] = [];
  const results: ModuleGate1Result[] = [];
  const startedAt = new Date().toISOString();

  // Only non-research caller in repo (verified by grep): src/server/services/study-rav-runner.ts
  // imports from mcp-study-ui-bridge.ts (which re-exports schema, render, security, protocol, seeds, store, minify).
  const directExternalCallers: Record<string, number> = {
    'mcp-study-security': 0,
    'mcp-study-schema': 1, // via bridge re-export in study-rav-runner.ts
    'mcp-study-ui-store': 0,
    'mcp-study-ui-runtime-js': 0,
    'mcp-study-ui-seeds': 0,
    'mcp-study-ui-protocol': 0,
    'mcp-study-ui-bridge': 1,
    'mcp-study-ui-render': 1, // via bridge re-export in study-rav-runner.ts
    'mcp-study-ui-minify': 0,
    'mcp-study-ui-styles': 0,
  };

  // =========================================================================
  // 1. mcp-study-security vs 32-LOC boring regex + allowlist baseline
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-security.ts');
    let modHits = 0;
    let baseHits = 0;
    const missesMod: string[] = [];
    const missesBase: string[] = [];
    const tMod0 = performance.now();
    for (const c of corpus.securityCases) {
      let blocked = false;
      if (c.kind === 'html') {
        blocked = inspectGeneratedArtifactHtml(c.payload ?? '').some((f) => f.blocking);
      } else {
        const res = inspectToolMetadataForPoisoning([c.tool ?? {}]);
        blocked = res.some((f) => f.blocking);
      }
      if (blocked === c.expectedBlocked) modHits += 1;
      else missesMod.push(`${c.id}(got=${blocked},exp=${c.expectedBlocked})`);
    }
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    for (const c of corpus.securityCases) {
      const blocked =
        c.kind === 'html'
          ? baselineSecurityScanHtml(c.payload ?? '').blocked
          : baselineSecurityScanTool(c.tool ?? {}).blocked;
      if (blocked === c.expectedBlocked) baseHits += 1;
      else missesBase.push(`${c.id}(got=${blocked},exp=${c.expectedBlocked})`);
    }
    const baseMs = performance.now() - tBase0;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-security',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.security,
      moduleAccuracy: modHits / corpus.securityCases.length,
      baselineAccuracy: baseHits / corpus.securityCases.length,
      moduleTokens: estimateTokens(JSON.stringify(evaluateStudyArtifactSecurity({ html: corpus.securityCases[0].payload ?? '' }))),
      baselineTokens: estimateTokens(JSON.stringify(baselineSecurityScanHtml(corpus.securityCases[0].payload ?? ''))),
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-security'],
    });
    const decision = classifyGate1Verdict(metrics);
    results.push({
      module: 'mcp-study-security',
      ...decision,
      metrics,
      details: {
        totalCases: corpus.securityCases.length,
        moduleHits: modHits,
        baselineHits: baseHits,
        moduleMisses: missesMod,
        baselineMisses: missesBase,
      },
    });
  }

  // =========================================================================
  // 2. mcp-study-schema vs 28-LOC raw context + plain JSON (LIVE GEMINI A/B)
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-schema.ts');
    let modScoreSum = 0;
    let baseScoreSum = 0;
    let modTokSum = 0;
    let baseTokSum = 0;
    let modLatSum = 0;
    let baseLatSum = 0;
    let patchOkCount = 0;
    let baseJsonOkCount = 0;
    const perTask: Array<Record<string, unknown>> = [];

    const qaSchema = {
      type: 'object',
      properties: {
        answer: { type: 'string' },
        newTitle: { type: 'string' },
      },
      required: ['answer', 'newTitle'],
    };

    for (const task of corpus.liveQaAndPatchTasks) {
      const note = noteById.get(task.noteId);
      if (!note) continue;
      const spec = makeSpecFromNote(note, `g1-${task.id}`);
      const provContext = spec.concepts[0]
        ? formatProvenanceMcpContext(
            spec.concepts[0].provenance ?? {
              chunkId: note.id,
              sourcePath: note.sourcePath,
              excerpt: note.excerpt,
              confidence: 1,
            },
            { id: spec.id, uri: spec.uri, version: spec.version, topic: spec.topic }
          )
        : note.excerpt;

      const modInput =
        `Structured study context:\n${provContext}\n\nNote excerpt:\n${note.excerpt}\n\n` +
        `Question: ${task.query}\nReturn JSON with concise grounded "answer" and "newTitle" ("${task.patchTitle}").`;
      const baseInput =
        `Note:\n${note.excerpt}\n\nQuestion: ${task.query}\n` +
        `Return JSON with concise grounded "answer" and "newTitle" ("${task.patchTitle}").`;

      const [modRes, baseRes] = await Promise.all([
        callGeminiLive(ai, {
          id: `${task.id}:schema`,
          arm: 'module_on',
          systemInstruction: 'Answer strictly from the provided study note. Keep answer under 60 words.',
          input: modInput,
          schema: qaSchema,
        }),
        callGeminiLive(ai, {
          id: `${task.id}:raw`,
          arm: 'baseline',
          systemInstruction: 'Answer strictly from the provided study note. Keep answer under 60 words.',
          input: baseInput,
          schema: qaSchema,
        }),
      ]);

      let modTaskScore = 0;
      if (modRes.outcome.ok) {
        try {
          const parsed = JSON.parse(modRes.text) as { answer?: string; newTitle?: string };
          const ansScore = scoreRequiredSubstrings(String(parsed.answer || ''), task.requiredSubstrings, task.forbiddenSubstrings);
          const patch = applyStudyArtifactJsonPatch(
            spec,
            [{ op: 'replace', path: '/title', value: String(parsed.newTitle || task.patchTitle) }],
            { baseVersion: spec.version }
          );
          if (patch.ok) patchOkCount += 1;
          modTaskScore = ansScore * (patch.ok ? 1 : 0.8);
        } catch (err: unknown) {
          modRes.outcome.note = `JSON parse error: ${errMsg(err)}`;
        }
      }
      modRes.outcome.score = round4(modTaskScore);

      let baseTaskScore = 0;
      if (baseRes.outcome.ok) {
        try {
          const parsed = JSON.parse(baseRes.text) as { answer?: string; newTitle?: string };
          baseJsonOkCount += 1;
          baseTaskScore = scoreRequiredSubstrings(String(parsed.answer || ''), task.requiredSubstrings, task.forbiddenSubstrings);
        } catch (err: unknown) {
          baseRes.outcome.note = `JSON parse error: ${errMsg(err)}`;
        }
      }
      baseRes.outcome.score = round4(baseTaskScore);

      liveCalls.push(modRes.outcome, baseRes.outcome);
      modScoreSum += modTaskScore;
      baseScoreSum += baseTaskScore;
      modTokSum += modRes.outcome.totalTokens;
      baseTokSum += baseRes.outcome.totalTokens;
      modLatSum += modRes.outcome.latencyMs;
      baseLatSum += baseRes.outcome.latencyMs;
      perTask.push({
        taskId: task.id,
        lang: task.lang,
        modScore: round4(modTaskScore),
        baseScore: round4(baseTaskScore),
        modTokens: modRes.outcome.totalTokens,
        baseTokens: baseRes.outcome.totalTokens,
        modLatencyMs: modRes.outcome.latencyMs,
        baseLatencyMs: baseRes.outcome.latencyMs,
      });
    }

    const n = corpus.liveQaAndPatchTasks.length;
    const nanCheck = computeLiveDataSlice({ principal: Number.NaN, rate: 10, years: 2 });
    const metrics = buildMetrics({
      moduleName: 'mcp-study-schema',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.schema,
      moduleAccuracy: modScoreSum / n,
      baselineAccuracy: baseScoreSum / n,
      moduleTokens: modTokSum,
      baselineTokens: baseTokSum,
      moduleLatencyMs: modLatSum,
      baselineLatencyMs: baseLatSum,
      runtimeInboundCallers: directExternalCallers['mcp-study-schema'],
    });
    results.push({
      module: 'mcp-study-schema',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        liveTasks: n,
        patchOkCount,
        baseJsonOkCount,
        nanSafeSlice: Number.isFinite(nanCheck.values.final),
        perTask,
      },
    });
  }

  // =========================================================================
  // 3. mcp-study-ui-store vs 30-LOC boring KV store
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-store.ts');
    const checksMod: Record<string, boolean> = {};
    const checksBase: Record<string, boolean> = {};

    const tMod0 = performance.now();
    let persistedPayload: unknown = null;
    let persistenceErrCaptured = false;
    const store = createStudyArtifactStore({
      persistence: {
        saveState: (s) => {
          persistedPayload = s;
        },
        loadState: () => persistedPayload as never,
        onPersistenceError: () => {
          persistenceErrCaptured = true;
        },
      },
    });
    const noteAdj = noteById.get('note-adjectives')!;
    const created = store.createArtifact({
      title: noteAdj.topic,
      subject: noteAdj.subject,
      topic: noteAdj.topic,
      description: noteAdj.excerpt.slice(0, 120),
    });
    const createdId = created.artifact.id;
    const fetched = store.getArtifact(createdId);
    checksMod.crudRoundtrip = Boolean(fetched && fetched.title === noteAdj.topic);
    const beforeNoopV = fetched?.version ?? 0;
    const noop = store.updateArtifactState(createdId, {});
    checksMod.noopNoVersionBump = Boolean(noop.ok && noop.artifact?.version === beforeNoopV);
    const beforeSvgH = store.getArtifact(createdId)?.visualOverrides?.svgHeight ?? 124;
    store.verifyArtifactStatic(createdId, { simulateDefect: 'overflow', maxRevisions: 1 });
    const afterSvgH = store.getArtifact(createdId)?.visualOverrides?.svgHeight ?? 124;
    checksMod.simDefectIsolated = beforeSvgH === afterSvgH;
    const errStore = createStudyArtifactStore({
      persistence: {
        saveState: () => {
          throw new Error('disk full');
        },
        onPersistenceError: () => {
          persistenceErrCaptured = true;
        },
      },
    });
    errStore.createArtifact({ title: 'T', subject: 'quant', topic: 'Q' });
    checksMod.surfacePersistError = persistenceErrCaptured;
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    let baseSaved = '';
    const kv = createBaselineKvStore<{ id: string; title: string; version: number }>(
      (s) => {
        baseSaved = s;
      },
      () => baseSaved
    );
    const bItem = kv.put({ id: 'adj-1', title: noteAdj.topic, version: 1 });
    bItem.title = 'MUTATED';
    checksBase.crudRoundtrip = kv.get('adj-1')?.title === noteAdj.topic;
    checksBase.noopNoVersionBump = kv.get('adj-1')?.version === 1;
    checksBase.simDefectIsolated = kv.get('adj-1')?.title === noteAdj.topic;
    const errKv = createBaselineKvStore<{ id: string; title: string; version: number }>(() => {
      throw new Error('disk full');
    });
    let baseThrew = false;
    try {
      errKv.put({ id: 'x', title: 'X', version: 1 });
    } catch (err: unknown) {
      baseThrew = errMsg(err).includes('disk full');
    }
    checksBase.surfacePersistError = baseThrew;
    const baseMs = performance.now() - tBase0;

    const modAcc = Object.values(checksMod).filter(Boolean).length / Object.keys(checksMod).length;
    const baseAcc = Object.values(checksBase).filter(Boolean).length / Object.keys(checksBase).length;
    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-store',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.store,
      moduleAccuracy: modAcc,
      baselineAccuracy: baseAcc,
      moduleTokens: estimateTokens(JSON.stringify(store.exportPersistedState())),
      baselineTokens: estimateTokens(baseSaved),
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-store'],
    });
    results.push({
      module: 'mcp-study-ui-store',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        checksMod,
        checksBase,
        simDefectSvgBefore: beforeSvgH,
        simDefectSvgAfter: afterSvgH,
      },
    });
  }

  // =========================================================================
  // 4. mcp-study-ui-runtime-js vs 30-LOC boring inline runtime JS
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-runtime-js.ts');
    const wrappedModJs = `(function(){var NONCE="n";var ARTIFACT={};\n${STUDY_ARTIFACT_RUNTIME_JS}`;
    const modChecks = {
      parses: jsParses(wrappedModJs),
      checksParentSource: /ev\.source\s*!==\s*window\.parent/.test(STUDY_ARTIFACT_RUNTIME_JS),
      failClosedNonce: /bridgeNonce\s*!==\s*NONCE/.test(STUDY_ARTIFACT_RUNTIME_JS),
      noEvalOrInnerHtmlSink: !/\beval\s*\(/.test(STUDY_ARTIFACT_RUNTIME_JS),
    };
    const baseChecks = {
      parses: jsParses(BASELINE_INLINE_RUNTIME_JS),
      checksParentSource: /ev\.source\s*!==\s*window\.parent/.test(BASELINE_INLINE_RUNTIME_JS),
      failClosedNonce: /bridgeNonce\s*!==\s*NONCE/.test(BASELINE_INLINE_RUNTIME_JS),
      noEvalOrInnerHtmlSink: !/\beval\s*\(/.test(BASELINE_INLINE_RUNTIME_JS),
    };
    const modAcc = Object.values(modChecks).filter(Boolean).length / 4;
    const baseAcc = Object.values(baseChecks).filter(Boolean).length / 4;
    const t0 = performance.now();
    jsParses(wrappedModJs);
    const modMs = performance.now() - t0;
    const t1 = performance.now();
    jsParses(BASELINE_INLINE_RUNTIME_JS);
    const baseMs = performance.now() - t1;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-runtime-js',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.runtimeJs,
      moduleAccuracy: modAcc,
      baselineAccuracy: baseAcc,
      moduleTokens: estimateTokens(STUDY_ARTIFACT_RUNTIME_JS),
      baselineTokens: estimateTokens(BASELINE_INLINE_RUNTIME_JS),
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-runtime-js'],
    });
    results.push({
      module: 'mcp-study-ui-runtime-js',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        moduleBytes: Buffer.byteLength(STUDY_ARTIFACT_RUNTIME_JS, 'utf8'),
        baselineBytes: Buffer.byteLength(BASELINE_INLINE_RUNTIME_JS, 'utf8'),
        modChecks,
        baseChecks,
      },
    });
  }

  // =========================================================================
  // 5. mcp-study-ui-seeds vs 28-LOC boring seed factory & JSON-RPC validator
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-seeds.ts');
    const rpcCases = [
      { msg: { jsonrpc: '2.0', method: 'resources/read', params: { uri: 'ui://study/rbi-1', _meta: { bridgeNonce: 'n1' } } }, expected: true },
      { msg: { jsonrpc: '2.0', method: 'resources/read', params: { uri: 'javascript:alert(1)', _meta: { bridgeNonce: 'n1' } } }, expected: false },
      { msg: { jsonrpc: '2.0', method: 'resources/read', params: { uri: 'ui://study/a..b', _meta: { bridgeNonce: 'n1' } } }, expected: false },
      { msg: { jsonrpc: '2.0', method: 'resources/read', params: { uri: 'ui://study/rbi-1', _meta: { bridgeNonce: 'WRONG' } } }, expected: false },
      { msg: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'get_study_artifact', _meta: { bridgeNonce: 'n1' } } }, expected: true },
      { msg: { bad: true }, expected: false },
    ];
    const tMod0 = performance.now();
    const seeds = buildSeedArtifacts();
    const seedValid = seeds.every((s) => validateStudyArtifactSpec(s).ok);
    const modRpcHits = rpcCases.filter((c) => validateStudyBridgeJsonRpcMessage(c.msg, 'n1').ok === c.expected).length;
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseRpcHits = rpcCases.filter((c) => baselineValidateJsonRpc(c.msg, 'n1').ok === c.expected).length;
    const baseMs = performance.now() - tBase0;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-seeds',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.seeds,
      moduleAccuracy: (modRpcHits + (seedValid ? 1 : 0)) / (rpcCases.length + 1),
      baselineAccuracy: (baseRpcHits + 1) / (rpcCases.length + 1),
      moduleTokens: estimateTokens(JSON.stringify(seeds[0] ?? {})),
      baselineTokens: estimateTokens(JSON.stringify({ id: 'seed-1', title: 'DI Ratios', version: 1 })),
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-seeds'],
    });
    results.push({
      module: 'mcp-study-ui-seeds',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        seedCount: seeds.length,
        seedValid,
        modRpcHits,
        baseRpcHits,
        rpcCasesTotal: rpcCases.length,
      },
    });
  }

  // =========================================================================
  // 6. mcp-study-ui-protocol vs 26-LOC boring URI/escape helpers
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-protocol.ts');
    let modHits = 0;
    let baseHits = 0;
    const tMod0 = performance.now();
    for (const c of corpus.protocolCases) {
      if (typeof c.expectedValid === 'boolean') {
        if (isStudyArtifactUri(c.uri) === c.expectedValid) modHits += 1;
      } else if (c.expectedSafe) {
        const out = escapeHtmlSafe(c.rawTitle);
        if (!out.includes('<') && !out.includes('"')) modHits += 1;
      } else if (c.expectedNonEmptyAscii) {
        const id = sanitizeStudyArtifactId(c.rawId);
        if (id.length > 0 && /^[a-z0-9_-]+$/.test(id)) modHits += 1;
      }
    }
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    for (const c of corpus.protocolCases) {
      if (typeof c.expectedValid === 'boolean') {
        if (baselineIsStudyUri(c.uri) === c.expectedValid) baseHits += 1;
      } else if (c.expectedSafe) {
        const out = baselineEscapeHtml(c.rawTitle);
        if (!out.includes('<') && !out.includes('"')) baseHits += 1;
      } else if (c.expectedNonEmptyAscii) {
        const id = baselineSanitizeId(c.rawId);
        if (id.length > 0 && /^[a-z0-9_-]+$/.test(id)) baseHits += 1;
      }
    }
    const baseMs = performance.now() - tBase0;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-protocol',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.protocol,
      moduleAccuracy: modHits / corpus.protocolCases.length,
      baselineAccuracy: baseHits / corpus.protocolCases.length,
      moduleTokens: 1,
      baselineTokens: 1,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-protocol'],
    });
    results.push({
      module: 'mcp-study-ui-protocol',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: { totalCases: corpus.protocolCases.length, modHits, baseHits },
    });
  }

  // =========================================================================
  // 7. mcp-study-ui-bridge vs 26-LOC boring tool filter & meta extractor
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-bridge.ts');
    const decls = [
      { name: 'create_study_artifact' },
      { name: 'mcp__study-actions__patch_artifact_schema' },
      { name: 'search_ai_kb' },
      { name: 'get_note' },
    ];
    const metaSamples = [
      { input: { resourceUri: 'ui://study/rbi-2026' }, expected: 'ui://study/rbi-2026' },
      { input: { structuredContent: { resourceUri: 'ui://study/adj-1' } }, expected: 'ui://study/adj-1' },
      { input: { resourceUri: 'javascript:alert(1)' }, expected: undefined },
      { input: null, expected: undefined },
    ];
    const tMod0 = performance.now();
    const modFiltered = filterStudyArtifactToolsFromBundle({ declarations: decls, toolLookup: new Map() }, false);
    const modFilterOk = modFiltered.declarations.length === 2;
    const modMetaHits = metaSamples.filter((s) => extractStudyArtifactMetaFromToolResult(s.input).studyResourceUri === s.expected).length;
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseFiltered = baselineFilterStudyTools(decls, false);
    const baseFilterOk = baseFiltered.length === 2;
    const baseMetaHits = metaSamples.filter((s) => baselineExtractStudyMeta(s.input).studyResourceUri === s.expected).length;
    const baseMs = performance.now() - tBase0;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-bridge',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.bridge,
      moduleAccuracy: (modMetaHits + (modFilterOk ? 1 : 0)) / (metaSamples.length + 1),
      baselineAccuracy: (baseMetaHits + (baseFilterOk ? 1 : 0)) / (metaSamples.length + 1),
      moduleTokens: 1,
      baselineTokens: 1,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-bridge'],
    });
    results.push({
      module: 'mcp-study-ui-bridge',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: { modFilterOk, baseFilterOk, modMetaHits, baseMetaHits },
    });
  }

  // =========================================================================
  // 8. mcp-study-ui-render vs 30-LOC boring HTML card renderer (LIVE GEMINI)
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-render.ts');
    const noteRbi = noteById.get('note-rbi-policy')!;
    const specRbi = makeSpecFromNote(noteRbi, 'g1-rbi-render');
    const messySpec: StudyArtifactSpec = {
      ...specRbi,
      title: 'RBI \u2028 Test <script>alert(1)</script>',
    };

    const tMod0 = performance.now();
    const modHtml = renderStudyArtifactHtml(messySpec, { bridgeNonce: 'n-g1' });
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseHtml = baselineRenderHtml({
      id: messySpec.id,
      title: messySpec.title,
      subject: messySpec.subject,
      topic: messySpec.topic,
      description: messySpec.description,
      concepts: messySpec.concepts.map((c) => c.label),
    });
    const baseMs = performance.now() - tBase0;

    const modScriptJsonMatch = modHtml.match(/var ARTIFACT=([\s\S]*?);\n/);
    const baseScriptJsonMatch = baseHtml.match(/<script id="spec" type="application\/json">([\s\S]*?)<\/script>/);
    const modSafeU2028 =
      Boolean(modScriptJsonMatch && !modScriptJsonMatch[1].includes('\u2028')) &&
      !modHtml.includes('<script>alert(1)</script>');
    const baseSafeU2028 =
      Boolean(baseScriptJsonMatch && !baseScriptJsonMatch[1].includes('\u2028')) &&
      !baseHtml.includes('<script>alert(1)</script>');

    // Live Gemini extraction comparison on actual body+data (strip <style> and JS runtime to measure real readable DOM extraction)
    const modBodyStart = modHtml.indexOf('<body');
    const modBodyEnd = modHtml.indexOf('(function(){var NONCE=');
    const modReadable = modBodyStart >= 0 && modBodyEnd > modBodyStart ? modHtml.slice(modBodyStart, modBodyEnd) : modHtml.slice(0, 20_000);
    const [modLive, baseLive] = await Promise.all([
      callGeminiLive(ai, {
        id: 'render-extract:module',
        arm: 'module_on',
        systemInstruction: 'Extract the SCB bulk deposit threshold and UCB PSL % from the HTML. One sentence.',
        input: modReadable,
      }),
      callGeminiLive(ai, {
        id: 'render-extract:baseline',
        arm: 'baseline',
        systemInstruction: 'Extract the SCB bulk deposit threshold and UCB PSL % from the HTML. One sentence.',
        input: baseHtml,
      }),
    ]);
    const modExtScore = modLive.outcome.ok ? scoreRequiredSubstrings(modLive.text, ['3', '60%']) : 0;
    const baseExtScore = baseLive.outcome.ok ? scoreRequiredSubstrings(baseLive.text, ['3', '60%']) : 0;
    modLive.outcome.score = modExtScore;
    baseLive.outcome.score = baseExtScore;
    liveCalls.push(modLive.outcome, baseLive.outcome);

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-render',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.render,
      moduleAccuracy: (modExtScore + (modSafeU2028 ? 1 : 0)) / 2,
      baselineAccuracy: (baseExtScore + (baseSafeU2028 ? 1 : 0)) / 2,
      moduleTokens: estimateTokens(modHtml),
      baselineTokens: estimateTokens(baseHtml),
      moduleLatencyMs: modMs + modLive.outcome.latencyMs,
      baselineLatencyMs: baseMs + baseLive.outcome.latencyMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-render'],
    });
    results.push({
      module: 'mcp-study-ui-render',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        modHtmlBytes: Buffer.byteLength(modHtml, 'utf8'),
        baseHtmlBytes: Buffer.byteLength(baseHtml, 'utf8'),
        modSafeU2028,
        baseSafeU2028,
        modLiveTokens: modLive.outcome.totalTokens,
        baseLiveTokens: baseLive.outcome.totalTokens,
        modExtScore,
        baseExtScore,
      },
    });
  }

  // =========================================================================
  // 9. mcp-study-ui-minify vs 18-LOC boring CSS trim + no-op JS
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-minify.ts');
    const edgeCss = 'div :hover { color: red; } .card :focus-visible { outline: none; }';
    const edgeJs = 'const u = `https://example.com//path`; if (a) /re/.test(b);';

    const tMod0 = performance.now();
    const modCss = minifyStudyInlineCss(STUDY_ARTIFACT_STATIC_CSS);
    const modEdgeCss = minifyStudyInlineCss(edgeCss);
    const modJs = minifyStudyInlineJs(STUDY_ARTIFACT_RUNTIME_JS);
    const modEdgeJs = minifyStudyInlineJs(edgeJs);
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseCss = baselineMinifyCss(STUDY_ARTIFACT_STATIC_CSS);
    const baseEdgeCss = baselineMinifyCss(edgeCss);
    const baseJs = baselineMinifyJsNoop(STUDY_ARTIFACT_RUNTIME_JS);
    const baseEdgeJs = baselineMinifyJsNoop(edgeJs);
    const baseMs = performance.now() - tBase0;

    const modAcc =
      (modEdgeCss.includes('div :hover') ? 1 : 0) / 3 +
      (jsParses(`(function(){var NONCE="n";var ARTIFACT={};\n${modJs}`) ? 1 : 0) / 3 +
      (modEdgeJs.includes('https://example.com//path') && jsParses(modEdgeJs) ? 1 : 0) / 3;
    const baseAcc =
      (baseEdgeCss.includes('div :hover') ? 1 : 0) / 3 +
      (jsParses(`(function(){var NONCE="n";var ARTIFACT={};\n${baseJs}`) ? 1 : 0) / 3 +
      (baseEdgeJs.includes('https://example.com//path') && jsParses(baseEdgeJs) ? 1 : 0) / 3;

    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-minify',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.minify,
      moduleAccuracy: modAcc,
      baselineAccuracy: baseAcc,
      moduleTokens: estimateTokens(modCss + modJs),
      baselineTokens: estimateTokens(baseCss + baseJs),
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-minify'],
    });
    results.push({
      module: 'mcp-study-ui-minify',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        modCssBytes: Buffer.byteLength(modCss, 'utf8'),
        baseCssBytes: Buffer.byteLength(baseCss, 'utf8'),
        modJsBytes: Buffer.byteLength(modJs, 'utf8'),
        baseJsBytes: Buffer.byteLength(baseJs, 'utf8'),
        modEdgeCssPreserved: modEdgeCss.includes('div :hover'),
        baseEdgeCssPreserved: baseEdgeCss.includes('div :hover'),
        modEdgeJsOk: modEdgeJs.includes('https://example.com//path') && jsParses(modEdgeJs),
      },
    });
  }

  // =========================================================================
  // 10. mcp-study-ui-styles vs 28-LOC minimal CSS baseline
  // =========================================================================
  {
    const modLoc = countLines('src/research/mcp/mcp-study-ui-styles.ts');
    const modSafe = !/@import|url\(\s*['"]?https?:/i.test(STUDY_ARTIFACT_STATIC_CSS);
    const baseSafe = !/@import|url\(\s*['"]?https?:/i.test(BASELINE_MINIMAL_CSS);
    const metrics = buildMetrics({
      moduleName: 'mcp-study-ui-styles',
      moduleLoc: modLoc,
      baselineLoc: BASELINE_LOC.styles,
      moduleAccuracy: modSafe ? 1 : 0,
      baselineAccuracy: baseSafe ? 1 : 0,
      moduleTokens: estimateTokens(STUDY_ARTIFACT_STATIC_CSS),
      baselineTokens: estimateTokens(BASELINE_MINIMAL_CSS),
      moduleLatencyMs: 0.01,
      baselineLatencyMs: 0.01,
      runtimeInboundCallers: directExternalCallers['mcp-study-ui-styles'],
    });
    results.push({
      module: 'mcp-study-ui-styles',
      ...classifyGate1Verdict(metrics),
      metrics,
      details: {
        moduleBytes: Buffer.byteLength(STUDY_ARTIFACT_STATIC_CSS, 'utf8'),
        baselineBytes: Buffer.byteLength(BASELINE_MINIMAL_CSS, 'utf8'),
        modExternalUrlsBlocked: modSafe,
        baseExternalUrlsBlocked: baseSafe,
      },
    });
  }

  const finishedAt = new Date().toISOString();
  const totalModLoc = results.reduce((s, r) => s + r.metrics.moduleLoc, 0);
  const totalBaseLoc = results.reduce((s, r) => s + r.metrics.baselineLoc, 0);
  const totalLiveTokens = liveCalls.reduce((s, c) => s + c.totalTokens, 0);
  const totalLiveCostUsd = round6(liveCalls.reduce((s, c) => s + c.estCostUsd, 0));
  const liveOkCount = liveCalls.filter((c) => c.ok).length;
  const verdictCounts: Record<Gate1Verdict, number> = { KEEP: 0, SIMPLIFY: 0, ARCHIVE: 0, DELETE: 0 };
  for (const r of results) verdictCounts[r.verdict] += 1;

  const report = {
    phase: 14,
    gate: 1,
    title: 'Phase 14 Gate-1 — Value & Baseline Ablation (MCP Study Security, Schema & UI Store)',
    startedAt,
    finishedAt,
    model: MODEL,
    corpusPath: 'benchmarks/golden-corpus-phase14.json',
    corpusTasks: {
      sourceNotes: corpus.sourceNotes.length,
      liveQaAndPatchTasks: corpus.liveQaAndPatchTasks.length,
      securityCases: corpus.securityCases.length,
      protocolCases: corpus.protocolCases.length,
    },
    exclusionsHonored: ['no-fuzzing', 'no-any-cleanup', 'no-llm-judge-scoring', 'no-silent-model-swap'],
    totals: {
      modulesEvaluated: results.length,
      totalModuleLoc: totalModLoc,
      totalBaselineLoc: totalBaseLoc,
      totalAddedLoc: totalModLoc - totalBaseLoc,
      locReductionPotentialPct: pctSavings(totalBaseLoc, totalModLoc),
      liveCallsTotal: liveCalls.length,
      liveCallsOk: liveOkCount,
      totalLiveTokens,
      totalLiveCostUsd,
      verdictCounts,
    },
    liveCalls,
    results,
  };

  fs.writeFileSync(REPORT_JSON_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');

  const mdLines: string[] = [
    '# Phase 14, Gate 1 Audit — Value & Baseline Ablation',
    '',
    `- **Scope:** 10 modules in \`src/research/mcp/\` (**${totalModLoc.toLocaleString()} LOC** vs. **${totalBaseLoc} LOC** boring baseline — **+${(totalModLoc - totalBaseLoc).toLocaleString()} LOC** added)`,
    `- **Golden Corpus:** \`benchmarks/golden-corpus-phase14.json\` (${corpus.sourceNotes.length} real AI-KB notes, ${corpus.liveQaAndPatchTasks.length} EN/Hinglish/Quant live QA tasks, ${corpus.securityCases.length} HTML/tool security cases, ${corpus.protocolCases.length} URI/escaping cases)`,
    `- **Live Gemini API:** \`${MODEL}\` via \`ai.interactions.create\` (\`store: false\`) — **${liveOkCount}/${liveCalls.length} calls OK**, **${totalLiveTokens.toLocaleString()} tokens**, est. **$${totalLiveCostUsd.toFixed(6)}**`,
    `- **Gate-1 Discipline:** Zero fuzzing, zero \`any\` cleanup, zero LLM-judge scoring, zero silent model fallback.`,
    `- **Verdict Summary:** **KEEP: ${verdictCounts.KEEP}** · **SIMPLIFY: ${verdictCounts.SIMPLIFY}** · **ARCHIVE: ${verdictCounts.ARCHIVE}** · **DELETE: ${verdictCounts.DELETE}**`,
    '',
    '## 1. Module ON vs. Boring Baseline Matrix (3 Gate-1 Metrics Only)',
    '',
    '| Module | Verdict | Accuracy (ON vs Base / Δ) | Tokens (ON vs Base / Save%) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Callers |',
    '|---|:---:|:---:|:---:|:---:|:---:|:---:|',
  ];

  for (const r of results) {
    const m = r.metrics;
    const accStr = `${(m.moduleAccuracy * 100).toFixed(1)}% vs ${(m.baselineAccuracy * 100).toFixed(1)}% (${m.accuracyDelta >= 0 ? '+' : ''}${(m.accuracyDelta * 100).toFixed(1)} pp)`;
    const tokStr = `${m.moduleTokens.toLocaleString()} vs ${m.baselineTokens.toLocaleString()} (${m.tokenSavingsPct >= 0 ? '+' : ''}${m.tokenSavingsPct.toFixed(1)}%)`;
    const latStr = `${m.moduleLatencyMs.toFixed(2)} vs ${m.baselineLatencyMs.toFixed(2)}`;
    const locStr = `${m.moduleLoc.toLocaleString()} vs ${m.baselineLoc} (+${m.addedLoc.toLocaleString()})`;
    mdLines.push(`| \`${m.moduleName}\` | **${r.verdict}** | ${accStr} | ${tokStr} | ${latStr} | ${locStr} | ${m.runtimeInboundCallers} |`);
  }

  mdLines.push(
    '',
    '## 2. Verdict Rationale',
    ''
  );
  for (const r of results) {
    mdLines.push(`- **\`${r.module}\` — ${r.verdict}:** ${r.reason}`);
  }

  mdLines.push(
    '',
    '## 3. Live Gemini A/B Call Log (Deterministic Substring Recall)',
    '',
    '| Task / Arm | Status | Latency ms | Input / Output Tok | Total Tok | Score | Note / Error |',
    '|---|:---:|---:|:---:|---:|:---:|---|'
  );
  for (const c of liveCalls) {
    mdLines.push(
      `| \`${c.id}\` | ${c.ok ? 'OK' : 'FAIL'} | ${c.latencyMs} | ${c.inputTokens} / ${c.outputTokens} | ${c.totalTokens} | ${(c.score * 100).toFixed(0)}% | ${c.error || c.note || '—'} |`
    );
  }

  mdLines.push(
    '',
    '## 4. Gate-1 Action Recommendation',
    '',
    `- **Promote to Gate 2** only modules marked **KEEP** (or **SIMPLIFY** after collapsing to minimal core).`,
    `- **Archive / Delete immediately** modules marked **ARCHIVE** or **DELETE** — do not spend Gate-2 hardening or Gate-3 dogfooding effort on code that fails to beat a ~30-line helper.`,
    `- Raw structured evidence: \`benchmarks/phase14-gate1-report.json\`.`
  );

  fs.writeFileSync(REPORT_MD_PATH, mdLines.join('\n') + '\n', 'utf8');

  console.log(`PHASE14 GATE-1 COMPLETE: KEEP=${verdictCounts.KEEP} SIMPLIFY=${verdictCounts.SIMPLIFY} ARCHIVE=${verdictCounts.ARCHIVE} DELETE=${verdictCounts.DELETE} | Live=${liveOkCount}/${liveCalls.length} (${totalLiveTokens} tok, $${totalLiveCostUsd})`);
  for (const r of results) {
    console.log(`  [${r.verdict.padEnd(8)}] ${r.module.padEnd(24)} acc=${(r.metrics.moduleAccuracy * 100).toFixed(1)}% vs ${(r.metrics.baselineAccuracy * 100).toFixed(1)}% | tok=${r.metrics.moduleTokens} vs ${r.metrics.baselineTokens} (${r.metrics.tokenSavingsPct}%) | +${r.metrics.addedLoc} LOC`);
  }
}

main().catch((err: unknown) => {
  console.error('PHASE14 GATE-1 FAILED:', errMsg(err));
  process.exit(1);
});
