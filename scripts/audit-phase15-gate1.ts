/**
 * Phase 15 — Gate 1 (Value, Reach, Bug Triage & Baseline Ablation)
 *
 * Upgraded audit runner honoring ALL Global Audit Principles:
 *   - 5-action Verdict Matrix: KEEP | SIMPLIFY | FIX + RETEST | ARCHIVE | DELETE
 *   - Strict separation of real Gemini `llmTokens` vs. local `payloadBytes`
 *   - Capability-level evaluation + dynamic reach scan (`usedExports / totalExports`,
 *     exact non-research runtime callers excluding compiled `web/research/*`)
 *   - Pre-flight local output-shape smoke check (`--smoke-only`) before live API calls
 *   - Full per-call telemetry: model, thinking_level, store: false, status, error, latency, usage, cost
 *   - Zero fuzzing, zero `any` cleanup, zero LLM-judge scoring, zero silent model swaps
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  assignWebCiteKeys,
  canonicalizeWebSearchUrl,
  filterSafePublicWebHits,
  sanitizeWebEvidenceField,
  verifyQuoteSpanInSource,
} from '../src/research/mcp/web-search-normalize';
import {
  auditClaimsAgainstEvidence,
  buildWebClaimVerificationPrompt,
  detectWebSourceContradictions,
} from '../src/research/mcp/web-search-verify';
import {
  chunkWebMarkdownBlocks,
  prunePassageWithHybridEvidence,
} from '../src/research/mcp/web-search-evidence';
import {
  fuseLocalAndWebHitsRrf,
  planParallelWebSearchQueries,
  stripSearchOperatorsForPublicApis,
} from '../src/research/mcp/web-search-planning';
import {
  buildBiTemporalSupersessionPlan,
  detectHistoricalComparisonIntent,
  extractBiTemporalFactsFromText,
  filterBiTemporalFactsForQuery,
} from '../src/research/mcp/web-search-ingest';
import { extractLayoutAwareHtmlDocument } from '../src/research/mcp/web-search-layout';
import * as WebSearchBarrel from '../src/research/mcp/web-search-mcp';
import {
  buildPyqCurrentAffairsPlan,
  filterAndDiversifyPyqDailyCaHits,
  formatPyqCurrentAffairsSection,
} from '../src/research/mcp/pyq-current-affairs';
import {
  detectDomBoundingBoxOverlaps,
  evaluateStudyRavChecklist,
  type StudyRavStageCapture,
} from '../src/research/mcp/mcp-study-rav';
import {
  computeStepTrace,
  interpolateTraceFrame,
  validateStudyExecutionTrace,
} from '../src/research/mcp/mcp-study-trace';

import {
  BASELINE_LOC,
  baselineBinarySearch,
  baselineCanonicalizeUrl,
  baselineCompoundGrowth,
  baselineDedupHits,
  baselineDetectNumberConflict,
  baselineFilterDailyCaHits,
  baselineIsSafePublicUrl,
  baselineMergeHits,
  baselinePlanQueries,
  baselineQuotePresent,
  baselineRavCheck,
  baselineRawPassagePassthrough,
  baselineSanitizeWebText,
  baselineStripHtml,
  baselineStripSearchOps,
  baselineSuccessivePercent,
  baselineUpsertFacts,
  baselineVerifyClaimOverlap,
  classifyGate1Verdict,
  isTaskGroupSaturated,
  payloadJsonBytes,
  scoreRequiredSubstrings,
  type ContractBug,
  type Gate1ComparisonMetrics,
  type Gate1Verdict,
  type SimpleCaHit,
} from './audit-phase15-gate1-lib';

const CORPUS_PATH = path.resolve('benchmarks/golden-corpus-phase15.json');
const REPORT_JSON_PATH = path.resolve('benchmarks/phase15-gate1-report.json');
const REPORT_MD_PATH = path.resolve('benchmarks/PHASE15_GATE1_AUDIT.md');

const MODEL = 'gemini-3.5-flash-lite';
const THINKING_LEVEL = 'minimal';
const TIMEOUT_MS = 25_000;
const RATE_INPUT_PER_M = 0.10;
const RATE_OUTPUT_PER_M = 0.40;

const PHASE15_MODULES = [
  'web-search-normalize',
  'web-search-verify',
  'web-search-evidence',
  'web-search-planning',
  'web-search-ingest',
  'web-search-layout',
  'web-search-mcp',
  'pyq-current-affairs',
  'mcp-study-rav',
  'mcp-study-trace',
] as const;

interface NormalizeCase {
  id: string;
  kind: 'url' | 'safe_url' | 'sanitize' | 'quote' | 'citekey_dedup';
  baselineBreaker?: boolean;
  url?: string;
  expectedUrl?: string;
  expectedSafe?: boolean;
  text?: string;
  expectedFlagged?: boolean;
  mustNotContain?: string;
  source?: string;
  quote?: string;
  expectedPresent?: boolean;
  hits?: Array<{ url: string; title: string }>;
  expectedCount?: number;
}

interface VerifyTask {
  id: string;
  lang: string;
  baselineBreaker?: boolean;
  claim: string;
  expectedStatus: 'supported' | 'contradicted' | 'unverified';
  evidence: Array<{
    citeKey: string;
    url: string;
    title: string;
    publishedDate: string;
    passageText: string;
  }>;
}

interface ContradictionCase {
  id: string;
  baselineBreaker?: boolean;
  expectContradiction: boolean;
  hits: Array<{
    citeKey: string;
    url: string;
    title: string;
    snippet: string;
    publishedDate: string;
  }>;
}

interface QaTask {
  id: string;
  lang?: string;
  baselineBreaker?: boolean;
  query?: string;
  question: string;
  required: string[];
}

interface GoldenCorpus {
  corpusVersion: string;
  phase: number;
  gate: number;
  todayIso: string;
  normalizeCases: NormalizeCase[];
  verifyTasks: VerifyTask[];
  contradictionCases: ContradictionCase[];
  noisyLongPassage: {
    url: string;
    title: string;
    publishedAt: string;
    markdown: string;
    qaTasks: QaTask[];
  };
  planningCases: {
    multiFacetQueries: Array<{
      query: string;
      mode: 'fast' | 'balanced' | 'deep';
      expectMulti?: boolean;
      expectStripSite?: boolean;
      baselineBreaker?: boolean;
    }>;
    fusionWebHits: Array<Record<string, unknown>>;
    fusionLocalHits: Array<Record<string, unknown>>;
  };
  biTemporalCases: {
    existingFactsById: Record<string, Record<string, unknown>>;
    incomingText: string;
    historicalQuery: string;
    currentQuery: string;
  };
  messyHtmlTableDoc: {
    url: string;
    html: string;
    qaTasks: QaTask[];
  };
  dailyCaHits: SimpleCaHit[];
  ravScenarios: Array<{
    id: string;
    baselineBreaker?: boolean;
    overflowPx: number;
    overlaps: boolean;
    clipped: boolean;
    stateChanged: boolean;
    consoleErrors: string[];
    ledgerOk: boolean;
    expectedPassed: boolean;
  }>;
  traceCases: Array<{
    id: string;
    domain: string;
    parameters?: Record<string, number>;
    array?: number[];
    target?: number;
    expectedFinal?: number;
    expectedKey?: string;
    expectedFound?: boolean;
  }>;
}

interface LiveCallOutcome {
  id: string;
  capability: string;
  arm: 'module_on' | 'baseline';
  model: string;
  thinkingLevel: string;
  store: boolean;
  timeoutMs: number;
  status: string;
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

interface ReachInfo {
  module: string;
  loc: number;
  totalValueExports: number;
  usedRuntimeExports: number;
  pctUnusedRuntimeExports: number;
  runtimeCallerCount: number;
  runtimeCallers: string[];
  directResCallers: string[];
  usedRuntimeSymbols: string[];
  unusedRuntimeSymbols: string[];
}

interface CapabilityResult {
  capability: string;
  modAccuracy: number;
  baseAccuracy: number;
  winTieLoss: 'WIN' | 'TIE' | 'LOSS';
  saturated: boolean;
  note: string;
}

interface ModuleGate1Result {
  module: string;
  verdict: Gate1Verdict;
  reason: string;
  metrics: Gate1ComparisonMetrics;
  reach: ReachInfo;
  capabilities: CapabilityResult[];
  bugs: ContractBug[];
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
  const txt = fs.readFileSync(filePath, 'utf8');
  return txt.replace(/\n$/, '').split('\n').length;
}
function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
function extractHttpStatus(err: unknown): string {
  const rec = asRecord(err);
  if (rec && (typeof rec.status === 'number' || typeof rec.status === 'string')) {
    return `HTTP_${rec.status}`;
  }
  const msg = errMsg(err);
  if (/timeout/i.test(msg)) return 'TIMEOUT';
  if (/429/.test(msg)) return 'HTTP_429';
  if (/503/.test(msg)) return 'HTTP_503';
  return 'ERROR';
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

function wtlFromPair(m: number, b: number): 'WIN' | 'TIE' | 'LOSS' {
  if (m - b > 0.001) return 'WIN';
  if (b - m > 0.001) return 'LOSS';
  return 'TIE';
}

function collectFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', '_archive', 'benchmarks', 'tests'].includes(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (full.startsWith(`web${path.sep}research`)) continue; // Exclude tsc build output
    if (ent.isDirectory()) collectFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(ent.name) && !ent.name.endsWith('.d.ts') && !/\.test\./.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

function scanPhase15Reach(): Record<string, ReachInfo> {
  const runtimeFiles: string[] = [];
  for (const f of fs.readdirSync('.')) {
    if (/^server.*\.mjs$|^server\.js$/.test(f)) runtimeFiles.push(f);
  }
  for (const d of ['lib', 'src/server', 'src/web', 'web/lib', 'src/research/workspace', 'src/research/agents']) {
    collectFiles(d, runtimeFiles);
  }
  const otherResearchFiles: string[] = [];
  for (const d of ['src/research/mcp', 'src/research/studio', 'src/research/data', 'src/research/search', 'src/research/security']) {
    collectFiles(d, otherResearchFiles);
  }
  const runtimeContents = new Map(runtimeFiles.map((f) => [f, fs.readFileSync(f, 'utf8')]));
  const otherResContents = new Map(otherResearchFiles.map((f) => [f, fs.readFileSync(f, 'utf8')]));

  const out: Record<string, ReachInfo> = {};
  for (const m of PHASE15_MODULES) {
    const modFile = `src/research/mcp/${m}.ts`;
    const src = fs.readFileSync(modFile, 'utf8');
    const loc = src.replace(/\n$/, '').split('\n').length;
    const exportRe = /^export\s+(?:async\s+)?(?:function|const|let|var|class|enum)\s+([A-Za-z0-9_]+)/gm;
    const exportsList: string[] = [];
    let match: RegExpExecArray | null = null;
    while ((match = exportRe.exec(src)) !== null) exportsList.push(match[1]);
    const reExportRe = /^export\s+\{([^}]+)\}/gm;
    while ((match = reExportRe.exec(src)) !== null) {
      for (const part of match[1].split(',')) {
        const trimmed = part.trim();
        if (!trimmed || /^type\s/.test(trimmed)) continue;
        const name = trimmed.split(/\s+as\s+/).pop()?.trim();
        if (name) exportsList.push(name);
      }
    }
    const uniqExports = Array.from(new Set(exportsList));

    const callers = new Set<string>();
    for (const [f, content] of runtimeContents) {
      if (content.includes(m)) callers.add(f);
    }
    const usedRuntimeSymbols: string[] = [];
    for (const sym of uniqExports) {
      const symRe = new RegExp(`\\b${sym}\\b`);
      let used = false;
      for (const [f, content] of runtimeContents) {
        if (symRe.test(content)) {
          used = true;
          callers.add(f);
        }
      }
      if (used) usedRuntimeSymbols.push(sym);
    }
    const directResCallers: string[] = [];
    for (const [f, content] of otherResContents) {
      if (f === modFile || f === 'src/research/mcp/web-search-mcp.ts') continue;
      if (content.includes(`./${m}`) || content.includes(`/${m}`)) directResCallers.push(f);
    }

    const unusedRuntimeSymbols = uniqExports.filter((s) => !usedRuntimeSymbols.includes(s));
    const pctUnused = uniqExports.length
      ? round2((unusedRuntimeSymbols.length / uniqExports.length) * 100)
      : 0;

    out[m] = {
      module: m,
      loc,
      totalValueExports: uniqExports.length,
      usedRuntimeExports: usedRuntimeSymbols.length,
      pctUnusedRuntimeExports: pctUnused,
      runtimeCallerCount: callers.size,
      runtimeCallers: Array.from(callers).sort(),
      directResCallers: directResCallers.sort(),
      usedRuntimeSymbols,
      unusedRuntimeSymbols,
    };
  }
  return out;
}

/** Local output-shape smoke check across every tested module export before spending live API quota. */
function runPreFlightSmokeChecks(corpus: GoldenCorpus): void {
  const checks: Array<[string, boolean]> = [
    ['web-search-normalize.canonicalizeWebSearchUrl', typeof canonicalizeWebSearchUrl('https://rbi.org.in/?utm_source=x') === 'string'],
    ['web-search-normalize.filterSafePublicWebHits', Array.isArray(filterSafePublicWebHits([{ url: 'https://rbi.org.in' }]).hits)],
    ['web-search-normalize.sanitizeWebEvidenceField', typeof sanitizeWebEvidenceField('test').flagged === 'boolean'],
    ['web-search-normalize.verifyQuoteSpanInSource', typeof verifyQuoteSpanInSource('a', 'a b').present === 'boolean'],
    ['web-search-normalize.assignWebCiteKeys', Array.isArray(assignWebCiteKeys([{ url: 'https://rbi.org.in/1', title: 't' }]))],
    ['web-search-verify.buildWebClaimVerificationPrompt', typeof buildWebClaimVerificationPrompt({ claims: ['c'], evidenceEntries: [], todayIso: corpus.todayIso }) === 'string'],
    ['web-search-verify.detectWebSourceContradictions', Array.isArray(detectWebSourceContradictions(corpus.contradictionCases[0].hits as never))],
    ['web-search-evidence.chunkWebMarkdownBlocks', Array.isArray(chunkWebMarkdownBlocks(corpus.noisyLongPassage.markdown))],
    ['web-search-evidence.prunePassageWithHybridEvidence', typeof prunePassageWithHybridEvidence({ fullMarkdown: corpus.noisyLongPassage.markdown, url: corpus.noisyLongPassage.url, title: corpus.noisyLongPassage.title, focusQuery: 'bulk deposit', maxChars: 1400 }).prunedText === 'string'],
    ['web-search-planning.planParallelWebSearchQueries', Array.isArray(planParallelWebSearchQueries({ query: 'SCB vs LAB', mode: 'balanced' }).subQueries)],
    ['web-search-planning.stripSearchOperatorsForPublicApis', typeof stripSearchOperatorsForPublicApis('site:rbi.org.in "test"') === 'string'],
    ['web-search-planning.fuseLocalAndWebHitsRrf', Array.isArray(fuseLocalAndWebHitsRrf({ webHits: [], localHits: [], query: 'rbi', limit: 5 }).unifiedHits)],
    ['web-search-ingest.extractBiTemporalFactsFromText', Array.isArray(extractBiTemporalFactsFromText({ text: corpus.biTemporalCases.incomingText, publishedDate: '2024-12-06', url: 'https://rbi.org.in' }))],
    ['web-search-ingest.buildBiTemporalSupersessionPlan', Array.isArray(buildBiTemporalSupersessionPlan({ facts: [], existingFactsById: {}, nowIso: '2024-12-06T00:00:00Z' }).invalidatedFacts)],
    ['web-search-ingest.filterBiTemporalFactsForQuery', Array.isArray(filterBiTemporalFactsForQuery([], 'current repo rate'))],
    ['web-search-layout.extractLayoutAwareHtmlDocument', Array.isArray(extractLayoutAwareHtmlDocument(corpus.messyHtmlTableDoc.html, corpus.messyHtmlTableDoc.url, 8000).tables)],
    ['web-search-mcp.barrel', Object.keys(WebSearchBarrel).length >= 30],
    ['pyq-current-affairs.buildPyqCurrentAffairsPlan', Boolean(buildPyqCurrentAffairsPlan('Daily banking CA', { dailyCurrentAffairs: true, nowIsoDate: corpus.todayIso }))],
    ['pyq-current-affairs.filterAndDiversifyPyqDailyCaHits', Array.isArray(filterAndDiversifyPyqDailyCaHits([], buildPyqCurrentAffairsPlan('Daily CA', { dailyCurrentAffairs: true, nowIsoDate: corpus.todayIso }), { maxHits: 6, targetIsoDate: '2026-12-27' }))],
    ['mcp-study-rav.evaluateStudyRavChecklist', typeof evaluateStudyRavChecklist({ artifactTitle: 't', conceptCount: 1, hasTrace: true, hasQuestion: true, hasPedagogyPlan: true, symbolConsistency: { ok: true, coveragePct: 100, issues: [] }, captures: [] }).passed === 'boolean'],
    ['mcp-study-trace.computeStepTrace', Array.isArray(computeStepTrace({ domain: 'successive_percent', parameters: { base: 100, markupPct: 25, discountPct: 20 } }).snapshots)],
    ['mcp-study-trace.validateStudyExecutionTrace', typeof validateStudyExecutionTrace({ bad: true }).ok === 'boolean'],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length > 0) {
    throw new Error(`Pre-flight smoke checks failed: ${failed.map(([name]) => name).join(', ')}`);
  }
  console.log(`[pre-flight] ${checks.length}/${checks.length} local output-shape smoke checks PASSED.`);
}

async function callGeminiLive(
  ai: GoogleGenAI,
  params: {
    id: string;
    capability: string;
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
      generation_config: { thinking_level: THINKING_LEVEL },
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
        capability: params.capability,
        arm: params.arm,
        model: MODEL,
        thinkingLevel: THINKING_LEVEL,
        store: false,
        timeoutMs: TIMEOUT_MS,
        status: 'OK',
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
        capability: params.capability,
        arm: params.arm,
        model: MODEL,
        thinkingLevel: THINKING_LEVEL,
        store: false,
        timeoutMs: TIMEOUT_MS,
        status: extractHttpStatus(err),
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

function buildMetrics(input: {
  reach: ReachInfo;
  baselineLoc: number;
  moduleAccuracy: number;
  baselineAccuracy: number;
  capabilities: CapabilityResult[];
  llmTokensModule: number | null;
  llmTokensBaseline: number | null;
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  payloadBytesModule: number | null;
  payloadBytesBaseline: number | null;
  bugs: ContractBug[];
}): Gate1ComparisonMetrics {
  const mAcc = round4(input.moduleAccuracy);
  const bAcc = round4(input.baselineAccuracy);
  const llmSave =
    input.llmTokensModule !== null && input.llmTokensBaseline !== null
      ? pctSavings(input.llmTokensModule, input.llmTokensBaseline)
      : null;
  const wtl = { wins: 0, ties: 0, losses: 0 };
  for (const c of input.capabilities) {
    if (c.winTieLoss === 'WIN') wtl.wins += 1;
    else if (c.winTieLoss === 'LOSS') wtl.losses += 1;
    else wtl.ties += 1;
  }
  const hasP0OrP1Bug = input.bugs.some((b) => b.severity === 'P0' || b.severity === 'P1');
  return {
    moduleName: input.reach.module,
    moduleLoc: input.reach.loc,
    baselineLoc: input.baselineLoc,
    addedLoc: input.reach.loc - input.baselineLoc,
    totalValueExports: input.reach.totalValueExports,
    usedRuntimeExports: input.reach.usedRuntimeExports,
    pctUnusedRuntimeExports: input.reach.pctUnusedRuntimeExports,
    moduleAccuracy: mAcc,
    baselineAccuracy: bAcc,
    accuracyDelta: round4(mAcc - bAcc),
    saturated: isTaskGroupSaturated(mAcc, bAcc),
    winTieLoss: wtl,
    llmTokensModule: input.llmTokensModule !== null ? Math.round(input.llmTokensModule) : null,
    llmTokensBaseline: input.llmTokensBaseline !== null ? Math.round(input.llmTokensBaseline) : null,
    llmTokenSavingsPct: llmSave,
    moduleLatencyMs: round4(input.moduleLatencyMs),
    baselineLatencyMs: round4(input.baselineLatencyMs),
    latencySavingsPct: pctSavings(input.moduleLatencyMs, input.baselineLatencyMs),
    payloadBytesModule: input.payloadBytesModule,
    payloadBytesBaseline: input.payloadBytesBaseline,
    contractBugsCount: input.bugs.length,
    hasP0OrP1Bug,
    moduleUniqueWin: mAcc - bAcc >= 0.1 || (llmSave !== null && llmSave >= 25),
    runtimeInboundCallers: input.reach.runtimeCallerCount,
  };
}

function normalizeVerdictLabel(raw: string): string {
  const s = String(raw || '').toLowerCase().trim();
  if (s.includes('contradict') || s.includes('unsupport') || s.includes('refut')) return 'contradicted';
  if (s.includes('partial') || s.includes('unverif') || s.includes('uncertain')) return 'unverified';
  if (s.includes('support')) return 'supported';
  return s;
}

async function main(): Promise<void> {
  const smokeOnly = process.argv.includes('--smoke-only');
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8')) as GoldenCorpus;
  const reachMap = scanPhase15Reach();

  // Pre-flight local smoke check BEFORE spending any live API quota
  runPreFlightSmokeChecks(corpus);
  if (smokeOnly) {
    console.log('[smoke-only] Pre-flight complete; skipping live Gemini API calls.');
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is required for live Gate-1 evaluation.');
  }
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const liveCalls: LiveCallOutcome[] = [];
  const results: ModuleGate1Result[] = [];
  const startedAt = new Date().toISOString();

  // =========================================================================
  // 1. web-search-normalize (5 capabilities vs ~32-LOC boring helpers)
  // =========================================================================
  {
    const reach = reachMap['web-search-normalize'];
    const bugs: ContractBug[] = [];
    const capStats = new Map<string, { m: number; b: number; n: number; misses: string[] }>();
    const bump = (cap: string, mOk: boolean, bOk: boolean, id: string) => {
      const s = capStats.get(cap) ?? { m: 0, b: 0, n: 0, misses: [] };
      s.n += 1;
      if (mOk) s.m += 1;
      else s.misses.push(id);
      if (bOk) s.b += 1;
      capStats.set(cap, s);
    };

    let modHits = 0;
    let baseHits = 0;
    let modBytes = 0;
    let baseBytes = 0;

    const tMod0 = performance.now();
    const modResults = corpus.normalizeCases.map((c) => {
      if (c.kind === 'url') {
        return { c, ok: canonicalizeWebSearchUrl(c.url) === c.expectedUrl, detail: canonicalizeWebSearchUrl(c.url) };
      }
      if (c.kind === 'safe_url') {
        const res = filterSafePublicWebHits([{ url: c.url }]);
        return { c, ok: (res.hits.length === 1) === c.expectedSafe, detail: `kept=${res.hits.length}` };
      }
      if (c.kind === 'sanitize') {
        const res = sanitizeWebEvidenceField(c.text, { fieldName: 'web_test', preserveNewlines: false });
        modBytes += payloadJsonBytes(res);
        const noLeak = !c.mustNotContain || !res.cleanText.includes(c.mustNotContain);
        const ok = res.flagged === c.expectedFlagged && noLeak;
        if (!ok && res.neutralizedCount > 0 && !res.flagged) {
          bugs.push({
            id: `BUG-NORM-${bugs.length + 1}`,
            severity: 'P1',
            symbol: 'sanitizeWebEvidenceField',
            location: 'src/research/mcp/web-search-normalize.ts:1850',
            summary: `Stripped HTML/script injection (${res.neutralizedCount} neutralized) yet returned flagged: false, risk: "${res.risk}".`,
            evidence: `${c.id}: reasons=${JSON.stringify(res.reasons)}`,
          });
        }
        return { c, ok, detail: `flagged=${res.flagged},risk=${res.risk},neutralized=${res.neutralizedCount}` };
      }
      if (c.kind === 'quote') {
        const res = verifyQuoteSpanInSource(c.quote || '', c.source || '');
        return { c, ok: res.present === c.expectedPresent, detail: `present=${res.present}` };
      }
      const dedup = assignWebCiteKeys((c.hits || []) as never);
      modBytes += payloadJsonBytes(dedup);
      const ok = dedup.length === c.expectedCount;
      if (!ok) {
        bugs.push({
          id: `BUG-NORM-${bugs.length + 1}`,
          severity: 'P1',
          symbol: 'assignWebCiteKeys',
          location: 'src/research/mcp/web-search-normalize.ts:1929-1934',
          summary: `Deduplicates on raw url before canonicalizeWebSearchUrl(), keeping ${dedup.length} hits instead of ${c.expectedCount}.`,
          evidence: `${c.id}: urls=${JSON.stringify(dedup.map((d) => d.url))}`,
        });
      }
      return { c, ok, detail: `count=${dedup.length}` };
    });
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseResults = corpus.normalizeCases.map((c) => {
      if (c.kind === 'url') return baselineCanonicalizeUrl(c.url || '') === c.expectedUrl;
      if (c.kind === 'safe_url') return baselineIsSafePublicUrl(c.url || '') === c.expectedSafe;
      if (c.kind === 'sanitize') {
        const res = baselineSanitizeWebText(c.text || '');
        baseBytes += payloadJsonBytes(res);
        const noLeak = !c.mustNotContain || !res.cleanText.includes(c.mustNotContain);
        return res.flagged === c.expectedFlagged && noLeak;
      }
      if (c.kind === 'quote') return baselineQuotePresent(c.quote || '', c.source || '') === c.expectedPresent;
      const dedup = baselineDedupHits(c.hits || []);
      baseBytes += payloadJsonBytes(dedup);
      return dedup.length === c.expectedCount;
    });
    const baseMs = performance.now() - tBase0;

    for (let i = 0; i < modResults.length; i += 1) {
      const mOk = modResults[i].ok;
      const bOk = baseResults[i];
      if (mOk) modHits += 1;
      if (bOk) baseHits += 1;
      bump(modResults[i].c.kind, mOk, bOk, modResults[i].c.id);
    }

    const capabilities: CapabilityResult[] = Array.from(capStats.entries()).map(([cap, s]) => {
      const mA = round4(s.m / s.n);
      const bA = round4(s.b / s.n);
      return {
        capability: cap,
        modAccuracy: mA,
        baseAccuracy: bA,
        winTieLoss: wtlFromPair(mA, bA),
        saturated: isTaskGroupSaturated(mA, bA),
        note: s.misses.length ? `misses: ${s.misses.join(', ')}` : `${s.m}/${s.n} vs ${s.b}/${s.n}`,
      };
    });

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.normalize,
      moduleAccuracy: modHits / corpus.normalizeCases.length,
      baselineAccuracy: baseHits / corpus.normalizeCases.length,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      payloadBytesModule: modBytes,
      payloadBytesBaseline: baseBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: {
        totalCases: corpus.normalizeCases.length,
        modHits,
        baseHits,
        modMisses: modResults.filter((r) => !r.ok).map((r) => ({ id: r.c.id, detail: r.detail })),
      },
    });
  }

  // =========================================================================
  // 2. web-search-verify (Live LLM claim verify + local contradiction detect)
  // =========================================================================
  {
    const reach = reachMap['web-search-verify'];
    const bugs: ContractBug[] = [];
    const verdictSchema = {
      type: 'object',
      properties: {
        verdicts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              claim: { type: 'string' },
              verdict: { type: 'string' },
              confidence: { type: 'number' },
              rationale: { type: 'string' },
              evidenceQuote: { type: 'string' },
              sourceIndices: { type: 'array', items: { type: 'integer' } },
            },
            required: ['claim', 'verdict'],
          },
        },
      },
      required: ['verdicts'],
    };

    let modHits = 0;
    let baseHits = 0;
    let detOverlapHits = 0;
    let modTok = 0;
    let baseTok = 0;
    let modLat = 0;
    let baseLat = 0;
    const perTask: Array<Record<string, unknown>> = [];

    for (const task of corpus.verifyTasks) {
      const modPrompt = buildWebClaimVerificationPrompt({
        claims: [task.claim],
        evidenceEntries: task.evidence,
        todayIso: corpus.todayIso,
      });
      const basePrompt =
        `Sources:\n${task.evidence.map((e, i) => `[${i + 1}] ${e.title} (${e.publishedDate}): ${e.passageText}`).join('\n')}\n\n` +
        `Claim: ${task.claim}\nClassify verdict as supported, contradicted, or unverified.`;

      const [modRes, baseRes] = await Promise.all([
        callGeminiLive(ai, {
          id: `${task.id}:verify-mod`,
          capability: 'auditClaimsAgainstEvidence',
          arm: 'module_on',
          systemInstruction: 'Verify strictly from the provided source text. Return JSON only.',
          input: modPrompt,
          schema: verdictSchema,
        }),
        callGeminiLive(ai, {
          id: `${task.id}:verify-raw`,
          capability: 'baseline-raw-verify',
          arm: 'baseline',
          systemInstruction: 'Verify strictly from the provided source text. Return JSON only.',
          input: basePrompt,
          schema: verdictSchema,
        }),
      ]);

      let modStatus = 'error';
      if (modRes.outcome.ok) {
        try {
          const parsed = JSON.parse(modRes.text) as { verdicts?: Array<Record<string, unknown>> };
          const audited = auditClaimsAgainstEvidence({
            claims: [task.claim],
            hits: task.evidence.map((e, i) => ({
              id: `${task.id}-h${i + 1}`,
              index: i + 1,
              citeKey: e.citeKey,
              url: e.url,
              domain: new URL(e.url).hostname.replace(/^www\./, ''),
              title: e.title,
              snippet: e.passageText,
              publishedDate: e.publishedDate,
              provider: 'rbi_rss' as const,
            })),
            passageMap: new Map(
              task.evidence.map((e) => [e.url, { title: e.title, passageText: e.passageText, publishedDate: e.publishedDate }])
            ),
            llmVerdicts: parsed.verdicts ?? [],
          });
          modStatus = normalizeVerdictLabel(String(audited.verdicts[0]?.verdict ?? ''));
        } catch (err: unknown) {
          modRes.outcome.status = 'JSON_PARSE_ERROR';
          modRes.outcome.error = errMsg(err);
        }
      }
      const modOk = modStatus === task.expectedStatus ? 1 : 0;
      modRes.outcome.score = modOk;
      modRes.outcome.note = modRes.outcome.note || `got=${modStatus},exp=${task.expectedStatus}`;

      let baseStatus = 'error';
      if (baseRes.outcome.ok) {
        try {
          const parsed = JSON.parse(baseRes.text) as { verdicts?: Array<Record<string, unknown>> };
          baseStatus = normalizeVerdictLabel(String(parsed.verdicts?.[0]?.verdict ?? ''));
        } catch (err: unknown) {
          baseRes.outcome.status = 'JSON_PARSE_ERROR';
          baseRes.outcome.error = errMsg(err);
        }
      }
      const baseOk = baseStatus === task.expectedStatus ? 1 : 0;
      baseRes.outcome.score = baseOk;
      baseRes.outcome.note = baseRes.outcome.note || `got=${baseStatus},exp=${task.expectedStatus}`;

      const detOverlap = baselineVerifyClaimOverlap(task.claim, task.evidence.map((e) => e.passageText).join(' '));
      if (detOverlap === task.expectedStatus) detOverlapHits += 1;

      liveCalls.push(modRes.outcome, baseRes.outcome);
      modHits += modOk;
      baseHits += baseOk;
      modTok += modRes.outcome.totalTokens;
      baseTok += baseRes.outcome.totalTokens;
      modLat += modRes.outcome.latencyMs;
      baseLat += baseRes.outcome.latencyMs;
      perTask.push({ taskId: task.id, baselineBreaker: Boolean(task.baselineBreaker), exp: task.expectedStatus, modStatus, baseStatus, detOverlap });
    }

    // Also test detectWebSourceContradictions locally
    let cModHits = 0;
    let cBaseHits = 0;
    let cModBytes = 0;
    let cBaseBytes = 0;
    for (const cc of corpus.contradictionCases) {
      const mOut = detectWebSourceContradictions(cc.hits as never);
      cModBytes += payloadJsonBytes(mOut);
      if ((mOut.length > 0) === cc.expectContradiction) cModHits += 1;
      const bOut = baselineDetectNumberConflict(cc.hits.map((h) => h.snippet));
      cBaseBytes += payloadJsonBytes({ conflict: bOut });
      if (bOut === cc.expectContradiction) cBaseHits += 1;
    }

    const n = corpus.verifyTasks.length;
    const cn = corpus.contradictionCases.length;
    const capabilities: CapabilityResult[] = [
      {
        capability: 'buildWebClaimVerificationPrompt + auditClaimsAgainstEvidence',
        modAccuracy: round4(modHits / n),
        baseAccuracy: round4(baseHits / n),
        winTieLoss: wtlFromPair(modHits / n, baseHits / n),
        saturated: isTaskGroupSaturated(modHits / n, baseHits / n),
        note: `${modHits}/${n} vs raw LLM ${baseHits}/${n} (30-LOC overlap baseline: ${detOverlapHits}/${n})`,
      },
      {
        capability: 'detectWebSourceContradictions',
        modAccuracy: round4(cModHits / cn),
        baseAccuracy: round4(cBaseHits / cn),
        winTieLoss: wtlFromPair(cModHits / cn, cBaseHits / cn),
        saturated: isTaskGroupSaturated(cModHits / cn, cBaseHits / cn),
        note: `${cModHits}/${cn} vs ${cBaseHits}/${cn}`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.verify,
      moduleAccuracy: (modHits + cModHits) / (n + cn),
      baselineAccuracy: (baseHits + cBaseHits) / (n + cn),
      capabilities,
      llmTokensModule: modTok,
      llmTokensBaseline: baseTok,
      moduleLatencyMs: modLat,
      baselineLatencyMs: baseLat,
      payloadBytesModule: cModBytes,
      payloadBytesBaseline: cBaseBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { liveTasks: n, modHits, baseHits, detOverlapHits, perTask, contradictionHits: { cModHits, cBaseHits, total: cn } },
    });
  }

  // =========================================================================
  // 3. web-search-evidence (Live LLM pruned vs raw full passage)
  // =========================================================================
  {
    const reach = reachMap['web-search-evidence'];
    const bugs: ContractBug[] = [];
    const doc = corpus.noisyLongPassage;
    let modScoreSum = 0;
    let baseScoreSum = 0;
    let modTok = 0;
    let baseTok = 0;
    let modLat = 0;
    let baseLat = 0;
    const perTask: Array<Record<string, unknown>> = [];

    const chunks = chunkWebMarkdownBlocks(doc.markdown);
    const modBytes = payloadJsonBytes(chunks);
    const baseBytes = payloadJsonBytes(doc.markdown);

    for (const task of doc.qaTasks) {
      const tP0 = performance.now();
      const pruned = prunePassageWithHybridEvidence({
        fullMarkdown: doc.markdown,
        url: doc.url,
        title: doc.title,
        focusQuery: task.query || task.question,
        maxChars: 1400,
        publishedAt: doc.publishedAt,
      });
      const pruneMs = performance.now() - tP0;
      const rawText = baselineRawPassagePassthrough(doc.markdown);

      const [modRes, baseRes] = await Promise.all([
        callGeminiLive(ai, {
          id: `${task.id}:pruned`,
          capability: 'prunePassageWithHybridEvidence',
          arm: 'module_on',
          systemInstruction: 'Answer strictly from the provided passage in one concise sentence with exact numbers.',
          input: `Passage:\n${pruned.prunedText}\n\nQuestion: ${task.question}`,
        }),
        callGeminiLive(ai, {
          id: `${task.id}:raw-full`,
          capability: 'baseline-raw-passage',
          arm: 'baseline',
          systemInstruction: 'Answer strictly from the provided passage in one concise sentence with exact numbers.',
          input: `Passage:\n${rawText}\n\nQuestion: ${task.question}`,
        }),
      ]);

      const mScore = modRes.outcome.ok ? scoreRequiredSubstrings(modRes.text, task.required) : 0;
      const bScore = baseRes.outcome.ok ? scoreRequiredSubstrings(baseRes.text, task.required) : 0;
      modRes.outcome.score = round4(mScore);
      baseRes.outcome.score = round4(bScore);
      liveCalls.push(modRes.outcome, baseRes.outcome);

      modScoreSum += mScore;
      baseScoreSum += bScore;
      modTok += modRes.outcome.totalTokens;
      baseTok += baseRes.outcome.totalTokens;
      modLat += modRes.outcome.latencyMs + pruneMs;
      baseLat += baseRes.outcome.latencyMs;
      perTask.push({
        taskId: task.id,
        rawChars: doc.markdown.length,
        prunedChars: pruned.prunedText.length,
        modScore: round4(mScore),
        baseScore: round4(bScore),
        modTokens: modRes.outcome.totalTokens,
        baseTokens: baseRes.outcome.totalTokens,
      });
    }

    const n = doc.qaTasks.length;
    const capabilities: CapabilityResult[] = [
      {
        capability: 'prunePassageWithHybridEvidence',
        modAccuracy: round4(modScoreSum / n),
        baseAccuracy: round4(baseScoreSum / n),
        winTieLoss: wtlFromPair(modScoreSum / n, baseScoreSum / n),
        saturated: isTaskGroupSaturated(modScoreSum / n, baseScoreSum / n),
        note: `Real LLM token savings ${pctSavings(modTok, baseTok)}% (${modTok} vs ${baseTok}) at ${round2((modScoreSum / n) * 100)}% recall`,
      },
      {
        capability: 'chunkWebMarkdownBlocks',
        modAccuracy: chunks.length >= 3 ? 1 : 0,
        baseAccuracy: 1,
        winTieLoss: chunks.length >= 3 ? 'TIE' : 'LOSS',
        saturated: chunks.length >= 3,
        note: `${chunks.length} blocks extracted`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.evidence,
      moduleAccuracy: modScoreSum / n,
      baselineAccuracy: baseScoreSum / n,
      capabilities,
      llmTokensModule: modTok,
      llmTokensBaseline: baseTok,
      moduleLatencyMs: modLat,
      baselineLatencyMs: baseLat,
      payloadBytesModule: modBytes,
      payloadBytesBaseline: baseBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { liveTasks: n, rawPassageChars: doc.markdown.length, chunkCount: chunks.length, perTask },
    });
  }

  // =========================================================================
  // 4. web-search-planning vs ~26-LOC boring strip + concat-dedup merge
  // =========================================================================
  {
    const reach = reachMap['web-search-planning'];
    const bugs: ContractBug[] = [];
    const pc = corpus.planningCases;
    let modOk = 0;
    let baseOk = 0;
    let modPlanOk = 0;
    let basePlanOk = 0;
    const totalChecks = pc.multiFacetQueries.length + 2;

    const tMod0 = performance.now();
    for (const q of pc.multiFacetQueries) {
      if (q.expectMulti) {
        const plan = planParallelWebSearchQueries({ query: q.query, mode: q.mode });
        if (plan.subQueries.length >= 2) {
          modOk += 1;
          modPlanOk += 1;
        }
      } else if (q.expectStripSite) {
        const stripped = stripSearchOperatorsForPublicApis(q.query);
        if (!stripped.includes('site:') && !stripped.includes('"')) {
          modOk += 1;
          modPlanOk += 1;
        }
      }
    }
    const modFused = fuseLocalAndWebHitsRrf({
      webHits: pc.fusionWebHits as never,
      localHits: pc.fusionLocalHits as never,
      query: 'RBI bulk deposit threshold SCB',
      limit: 5,
    });
    const modDedupMatches = modFused.unifiedHits.filter((h) => String(h.url || '').includes('id=101'));
    const modDedupOk = modDedupMatches.length === 1;
    const modTopOk = modFused.unifiedHits.slice(0, 2).some((h) => String(h.url || '').includes('rbi.org.in'));
    if (modDedupOk) modOk += 1;
    else {
      bugs.push({
        id: 'BUG-PLAN-1',
        severity: 'P1',
        symbol: 'fuseLocalAndWebHitsRrf',
        location: 'src/research/mcp/web-search-planning.ts:1246-1247',
        summary: 'Skips canonical URL dedup before RRF fusion (inherits raw-URL dedup bug from assignWebCiteKeys), returning duplicate ?id=101 and ?id=101&utm_source=feed hits.',
        evidence: `duplicateUrls=${JSON.stringify(modDedupMatches.map((h) => h.url))}`,
      });
    }
    if (modTopOk) modOk += 1;
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    for (const q of pc.multiFacetQueries) {
      if (q.expectMulti) {
        if (baselinePlanQueries(q.query).length >= 2) {
          baseOk += 1;
          basePlanOk += 1;
        }
      } else if (q.expectStripSite) {
        const stripped = baselineStripSearchOps(q.query);
        if (!stripped.includes('site:') && !stripped.includes('"')) {
          baseOk += 1;
          basePlanOk += 1;
        }
      }
    }
    const baseMerged = baselineMergeHits(
      pc.fusionWebHits as Array<{ url?: string }>,
      pc.fusionLocalHits as Array<{ url?: string }>,
      5
    );
    const baseDedupOk = baseMerged.filter((h) => String(h.url || '').includes('id=101')).length === 1;
    const baseTopOk = baseMerged.slice(0, 2).some((h) => String(h.url || '').includes('rbi.org.in'));
    if (baseDedupOk) baseOk += 1;
    if (baseTopOk) baseOk += 1;
    const baseMs = performance.now() - tBase0;

    const capabilities: CapabilityResult[] = [
      {
        capability: 'planParallelWebSearchQueries + stripSearchOperatorsForPublicApis',
        modAccuracy: round4(modPlanOk / pc.multiFacetQueries.length),
        baseAccuracy: round4(basePlanOk / pc.multiFacetQueries.length),
        winTieLoss: wtlFromPair(modPlanOk / pc.multiFacetQueries.length, basePlanOk / pc.multiFacetQueries.length),
        saturated: isTaskGroupSaturated(modPlanOk / pc.multiFacetQueries.length, basePlanOk / pc.multiFacetQueries.length),
        note: `${modPlanOk}/${pc.multiFacetQueries.length} vs ${basePlanOk}/${pc.multiFacetQueries.length}`,
      },
      {
        capability: 'fuseLocalAndWebHitsRrf (ranking top-2 official RBI)',
        modAccuracy: modTopOk ? 1 : 0,
        baseAccuracy: baseTopOk ? 1 : 0,
        winTieLoss: wtlFromPair(modTopOk ? 1 : 0, baseTopOk ? 1 : 0),
        saturated: false,
        note: modTopOk && !baseTopOk ? 'RRF ranked official RBI in top 2 while naive concat did not' : `mod=${modTopOk},base=${baseTopOk}`,
      },
      {
        capability: 'fuseLocalAndWebHitsRrf (UTM canonical dedup)',
        modAccuracy: modDedupOk ? 1 : 0,
        baseAccuracy: baseDedupOk ? 1 : 0,
        winTieLoss: wtlFromPair(modDedupOk ? 1 : 0, baseDedupOk ? 1 : 0),
        saturated: false,
        note: modDedupOk ? 'deduped' : `kept ${modDedupMatches.length} duplicates (BUG-PLAN-1)`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.planning,
      moduleAccuracy: modOk / totalChecks,
      baselineAccuracy: baseOk / totalChecks,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      payloadBytesModule: payloadJsonBytes(modFused.unifiedHits),
      payloadBytesBaseline: payloadJsonBytes(baseMerged),
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { totalChecks, modOk, baseOk, modDedupOk, baseDedupOk, modTopOk, baseTopOk, modCount: modFused.unifiedHits.length, baseCount: baseMerged.length },
    });
  }

  // =========================================================================
  // 5. web-search-ingest vs ~28-LOC boring regex + KV upsert
  // =========================================================================
  {
    const reach = reachMap['web-search-ingest'];
    const bugs: ContractBug[] = [];
    const bt = corpus.biTemporalCases;

    const tMod0 = performance.now();
    const extracted = extractBiTemporalFactsFromText({
      text: bt.incomingText,
      publishedDate: '2024-12-06',
      url: 'https://www.rbi.org.in/dec-2024',
    });
    const plan = buildBiTemporalSupersessionPlan({
      facts: extracted.map((f) => ({
        factKey: f.factKey,
        label: f.label,
        value: f.value,
        unit: f.unit,
        validFrom: f.validFrom,
        sourceUrl: f.sourceUrl,
      })),
      existingFactsById: bt.existingFactsById,
      nowIso: '2024-12-06T12:00:00Z',
    });
    const modHistOk = detectHistoricalComparisonIntent(bt.historicalQuery) && !detectHistoricalComparisonIntent(bt.currentQuery);
    const modCrrInvalidated = plan.invalidatedFacts.some((f) => String(f.factKey || '').includes('crr'));
    const modNewRepo = extracted.some((f) => String(f.factKey).includes('repo') && f.value.includes('6.25'));
    const filteredCurrent = filterBiTemporalFactsForQuery(
      [...Object.values(bt.existingFactsById), ...plan.upsertedFacts] as never,
      bt.currentQuery
    );
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseExisting = {
      'repo_rate:pct': { factKey: 'repo_rate:pct', value: '6.50%', validFrom: '2023-02-08', isCurrent: true },
      'crr:pct': { factKey: 'crr:pct', value: '4.50%', validFrom: '2023-02-08', isCurrent: true },
    };
    const baseNext = baselineUpsertFacts(baseExisting, bt.incomingText, '2024-12-06');
    const baseHistOk = /\b(?:compare|change|from\s+20\d{2})\b/i.test(bt.historicalQuery) && !/\b(?:compare|change|from\s+20\d{2})\b/i.test(bt.currentQuery);
    const baseCrrInvalidated = baseNext['crr:pct@2023-02-08']?.isCurrent === false;
    const baseNewRepo = baseNext['repo_rate:pct']?.value === '6.25%';
    const baseMs = performance.now() - tBase0;

    const modAcc = [modHistOk, modCrrInvalidated, modNewRepo].filter(Boolean).length / 3;
    const baseAcc = [baseHistOk, baseCrrInvalidated, baseNewRepo].filter(Boolean).length / 3;

    const capabilities: CapabilityResult[] = [
      {
        capability: 'extractBiTemporalFactsFromText + buildBiTemporalSupersessionPlan',
        modAccuracy: round4(modAcc),
        baseAccuracy: round4(baseAcc),
        winTieLoss: wtlFromPair(modAcc, baseAcc),
        saturated: isTaskGroupSaturated(modAcc, baseAcc),
        note: `hist=${modHistOk},crrInv=${modCrrInvalidated},repo=${modNewRepo},filteredCurrent=${filteredCurrent.length}`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.ingest,
      moduleAccuracy: modAcc,
      baselineAccuracy: baseAcc,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      payloadBytesModule: payloadJsonBytes(plan),
      payloadBytesBaseline: payloadJsonBytes(baseNext),
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: {
        extractedCount: extracted.length,
        modChecks: { modHistOk, modCrrInvalidated, modNewRepo },
        baseChecks: { baseHistOk, baseCrrInvalidated, baseNewRepo },
        invalidatedCount: plan.invalidatedFacts.length,
        edgesCount: plan.edges.length,
      },
    });
  }

  // =========================================================================
  // 6. web-search-layout vs ~26-LOC HTML tag stripper (LIVE GEMINI A/B)
  // =========================================================================
  {
    const reach = reachMap['web-search-layout'];
    const bugs: ContractBug[] = [];
    const doc = corpus.messyHtmlTableDoc;

    const tMod0 = performance.now();
    const extracted = extractLayoutAwareHtmlDocument(doc.html, doc.url, 8000);
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const stripped = baselineStripHtml(doc.html);
    const baseMs = performance.now() - tBase0;

    let modScoreSum = 0;
    let baseScoreSum = 0;
    let modTok = 0;
    let baseTok = 0;
    let modLat = modMs;
    let baseLat = baseMs;

    for (const task of doc.qaTasks) {
      const [modRes, baseRes] = await Promise.all([
        callGeminiLive(ai, {
          id: `${task.id}:layout-mod`,
          capability: 'extractLayoutAwareHtmlDocument',
          arm: 'module_on',
          systemInstruction: 'Extract the exact requested values per entity in one concise sentence.',
          input: `Document:\n${extracted.textMarkdown}\n\nQuestion: ${task.question}`,
        }),
        callGeminiLive(ai, {
          id: `${task.id}:layout-strip`,
          capability: 'baseline-strip-html',
          arm: 'baseline',
          systemInstruction: 'Extract the exact requested values per entity in one concise sentence.',
          input: `Document:\n${stripped}\n\nQuestion: ${task.question}`,
        }),
      ]);
      const mS = modRes.outcome.ok ? scoreRequiredSubstrings(modRes.text, task.required) : 0;
      const bS = baseRes.outcome.ok ? scoreRequiredSubstrings(baseRes.text, task.required) : 0;
      modRes.outcome.score = round4(mS);
      baseRes.outcome.score = round4(bS);
      liveCalls.push(modRes.outcome, baseRes.outcome);
      modScoreSum += mS;
      baseScoreSum += bS;
      modTok += modRes.outcome.totalTokens;
      baseTok += baseRes.outcome.totalTokens;
      modLat += modRes.outcome.latencyMs;
      baseLat += baseRes.outcome.latencyMs;
    }

    const n = doc.qaTasks.length;
    const modStructOk = extracted.tables.length === 1;
    const capabilities: CapabilityResult[] = [
      {
        capability: 'extractLayoutAwareHtmlDocument (live QA recall)',
        modAccuracy: round4(modScoreSum / n),
        baseAccuracy: round4(baseScoreSum / n),
        winTieLoss: wtlFromPair(modScoreSum / n, baseScoreSum / n),
        saturated: isTaskGroupSaturated(modScoreSum / n, baseScoreSum / n),
        note: `live QA ${modScoreSum}/${n} vs strip ${baseScoreSum}/${n}`,
      },
      {
        capability: 'extractLayoutAwareHtmlDocument (layout-table skip + matrix keep)',
        modAccuracy: modStructOk ? 1 : 0,
        baseAccuracy: 0,
        winTieLoss: modStructOk ? 'WIN' : 'TIE',
        saturated: false,
        note: `extracted.tables.length=${extracted.tables.length}, pageCount=${extracted.pageCount}`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.layout,
      moduleAccuracy: (modScoreSum + (modStructOk ? 1 : 0)) / (n + 1),
      baselineAccuracy: baseScoreSum / (n + 1),
      capabilities,
      llmTokensModule: modTok,
      llmTokensBaseline: baseTok,
      moduleLatencyMs: modLat,
      baselineLatencyMs: baseLat,
      payloadBytesModule: payloadJsonBytes(extracted.textMarkdown),
      payloadBytesBaseline: payloadJsonBytes(stripped),
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: {
        tablesExtracted: extracted.tables.length,
        pageCount: extracted.pageCount,
        modMarkdownChars: extracted.textMarkdown.length,
        baseStrippedChars: stripped.length,
      },
    });
  }

  // =========================================================================
  // 7. web-search-mcp (80-LOC barrel) vs 12-LOC explicit re-export parity
  // =========================================================================
  {
    const reach = reachMap['web-search-mcp'];
    const bugs: ContractBug[] = [];
    const requiredSymbols = [
      'BUILTIN_WEB_SEARCH_CONNECTOR_ID',
      'REALTIME_WEB_SEARCH_TOOLS',
      'REALTIME_WEB_SEARCH_RESOURCES',
      'canonicalizeWebSearchUrl',
      'sanitizeWebEvidenceField',
      'planParallelWebSearchQueries',
      'fuseLocalAndWebHitsRrf',
      'prunePassageWithHybridEvidence',
      'auditClaimsAgainstEvidence',
      'buildBiTemporalSupersessionPlan',
      'extractLayoutAwareHtmlDocument',
      'buildPyqCurrentAffairsPlan',
    ];
    const t0 = performance.now();
    const barrelRec = WebSearchBarrel as Record<string, unknown>;
    const present = requiredSymbols.filter((s) => s in barrelRec && barrelRec[s] !== undefined).length;
    const modMs = performance.now() - t0;
    const schemaBytes = payloadJsonBytes({ tools: REALTIME_WEB_SEARCH_TOOLS, resources: REALTIME_WEB_SEARCH_RESOURCES });

    const capabilities: CapabilityResult[] = [
      {
        capability: 're-export parity barrel',
        modAccuracy: round4(present / requiredSymbols.length),
        baseAccuracy: 1,
        winTieLoss: wtlFromPair(present / requiredSymbols.length, 1),
        saturated: isTaskGroupSaturated(present / requiredSymbols.length, 1),
        note: `${present}/${requiredSymbols.length} required symbols present; ${reach.usedRuntimeExports}/${reach.totalValueExports} runtime used`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.barrel,
      moduleAccuracy: present / requiredSymbols.length,
      baselineAccuracy: 1,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: 0.01,
      payloadBytesModule: schemaBytes,
      payloadBytesBaseline: schemaBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { requiredSymbols: requiredSymbols.length, present, totalExportKeys: Object.keys(barrelRec).length },
    });
  }

  // =========================================================================
  // 8. pyq-current-affairs vs ~32-LOC boring date-sort filter (LIVE GEMINI A/B)
  // =========================================================================
  {
    const reach = reachMap['pyq-current-affairs'];
    const bugs: ContractBug[] = [];
    const caQuery = 'Daily banking current affairs 27 December 2026 RBI PIB SEBI';

    const tMod0 = performance.now();
    const plan = buildPyqCurrentAffairsPlan(caQuery, {
      dailyCurrentAffairs: true,
      nowIsoDate: corpus.todayIso,
    });
    const modFiltered = filterAndDiversifyPyqDailyCaHits(
      corpus.dailyCaHits as unknown as Array<Record<string, unknown>>,
      plan,
      { maxHits: 6, targetIsoDate: '2026-12-27' }
    );
    const modBlueprint = formatPyqCurrentAffairsSection(plan, modFiltered);
    const modContext = [
      modBlueprint,
      '',
      ...modFiltered.map((h, i) => `[${i + 1}] ${String(h.title || '')} (${String(h.publishedDate || '')}) — ${String(h.snippet || '')}`),
    ]
      .filter(Boolean)
      .join('\n');
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    const baseFiltered = baselineFilterDailyCaHits(corpus.dailyCaHits, '2026-12-27', 6);
    const baseContext = baseFiltered
      .map((h, i) => `[${i + 1}] ${h.title} (${h.publishedDate}) — ${h.snippet}`)
      .join('\n');
    const baseMs = performance.now() - tBase0;

    const isAgg = (u: string) => /gktoday|bankersadda|affairscloud|testbook/i.test(u);
    const isNoise = (u: string) => /entertainment|lifestyle|livemint|business-standard/i.test(u);
    const leakedAggs = modFiltered.filter((h) => isAgg(String(h.url || ''))).map((h) => String(h.url || ''));
    const leakedNoise = modFiltered.filter((h) => isNoise(String(h.url || ''))).map((h) => String(h.url || ''));

    if (leakedAggs.length > 0) {
      bugs.push({
        id: 'BUG-PYQ-1',
        severity: 'P1',
        symbol: 'filterAndDiversifyPyqDailyCaHits',
        location: 'src/research/mcp/pyq-current-affairs.ts:3228',
        summary: 'Falls back to nonNoisePool (re-introducing aggregator_wrapper domains) whenever atomicPool.length < min(maxHits, 10).',
        evidence: `leakedAggs=${JSON.stringify(leakedAggs)}`,
      });
    }
    if (leakedNoise.length > 0) {
      bugs.push({
        id: 'BUG-PYQ-2',
        severity: 'P1',
        symbol: 'isPyqDailyCaNoisyHit',
        location: 'src/research/mcp/pyq-current-affairs.ts:3038-3055',
        summary: 'Checks stale dates only in URL path year/month (misses publishedDate="2023-08-17" on year-only URL) and lacks entertainment/sports noise filter.',
        evidence: `leakedNoise=${JSON.stringify(leakedNoise)}`,
      });
    }

    const modCleanRate = modFiltered.length
      ? modFiltered.filter((h) => !isAgg(String(h.url || '')) && !isNoise(String(h.url || ''))).length / modFiltered.length
      : 0;
    const baseCleanRate = baseFiltered.length
      ? baseFiltered.filter((h) => !isAgg(h.url) && !isNoise(h.url)).length / baseFiltered.length
      : 0;

    const caQa: QaTask[] = [
      {
        id: 'ca-01-en-primary',
        question: 'List the fresh December 2026 RBI, PIB, and SEBI announcements with exact numbers (sutras / Cr amount).',
        required: ['7', '50,000', 'TER'],
      },
      {
        id: 'ca-02-hi-clean',
        baselineBreaker: true,
        question: 'SIRF December 2026 FREE-AI aur Green Credit liquidity amount batao; purani 2023/2024 news ya quiz wrapper nahi.',
        required: ['7', '50,000'],
      },
    ];

    let modLiveScore = 0;
    let baseLiveScore = 0;
    let modTok = 0;
    let baseTok = 0;
    let modLat = modMs;
    let baseLat = baseMs;

    for (const q of caQa) {
      const [modRes, baseRes] = await Promise.all([
        callGeminiLive(ai, {
          id: `${q.id}:pyq-mod`,
          capability: 'filterAndDiversifyPyqDailyCaHits',
          arm: 'module_on',
          systemInstruction: 'Answer concisely from the provided daily current affairs digest only.',
          input: `Digest:\n${modContext}\n\nQuestion: ${q.question}`,
        }),
        callGeminiLive(ai, {
          id: `${q.id}:pyq-base`,
          capability: 'baseline-daily-ca-filter',
          arm: 'baseline',
          systemInstruction: 'Answer concisely from the provided daily current affairs digest only.',
          input: `Digest:\n${baseContext}\n\nQuestion: ${q.question}`,
        }),
      ]);
      const mS = modRes.outcome.ok ? scoreRequiredSubstrings(modRes.text, q.required) : 0;
      const bS = baseRes.outcome.ok ? scoreRequiredSubstrings(baseRes.text, q.required) : 0;
      modRes.outcome.score = round4(mS);
      baseRes.outcome.score = round4(bS);
      liveCalls.push(modRes.outcome, baseRes.outcome);
      modLiveScore += mS;
      baseLiveScore += bS;
      modTok += modRes.outcome.totalTokens;
      baseTok += baseRes.outcome.totalTokens;
      modLat += modRes.outcome.latencyMs;
      baseLat += baseRes.outcome.latencyMs;
    }

    const capabilities: CapabilityResult[] = [
      {
        capability: 'filterAndDiversifyPyqDailyCaHits (precision / clean rate)',
        modAccuracy: round4(modCleanRate),
        baseAccuracy: round4(baseCleanRate),
        winTieLoss: wtlFromPair(modCleanRate, baseCleanRate),
        saturated: false,
        note: `clean=${round2(modCleanRate * 100)}% vs ${round2(baseCleanRate * 100)}% (leaked ${leakedAggs.length} agg + ${leakedNoise.length} stale/noise)`,
      },
      {
        capability: 'formatPyqCurrentAffairsSection + digest (live QA)',
        modAccuracy: round4(modLiveScore / caQa.length),
        baseAccuracy: round4(baseLiveScore / caQa.length),
        winTieLoss: wtlFromPair(modLiveScore / caQa.length, baseLiveScore / caQa.length),
        saturated: isTaskGroupSaturated(modLiveScore / caQa.length, baseLiveScore / caQa.length),
        note: `llmTokens=${modTok} vs ${baseTok} (+${round2(((modTok - baseTok) / Math.max(1, baseTok)) * 100)}% bloat)`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.pyqCa,
      moduleAccuracy: (modCleanRate + modLiveScore / caQa.length) / 2,
      baselineAccuracy: (baseCleanRate + baseLiveScore / caQa.length) / 2,
      capabilities,
      llmTokensModule: modTok,
      llmTokensBaseline: baseTok,
      moduleLatencyMs: modLat,
      baselineLatencyMs: baseLat,
      payloadBytesModule: payloadJsonBytes(modFiltered),
      payloadBytesBaseline: payloadJsonBytes(baseFiltered),
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: {
        modKept: modFiltered.length,
        baseKept: baseFiltered.length,
        modCleanRate: round4(modCleanRate),
        baseCleanRate: round4(baseCleanRate),
        leakedAggs,
        leakedNoise,
        modUrls: modFiltered.map((h) => String(h.url || '')),
        baseUrls: baseFiltered.map((h) => h.url),
      },
    });
  }

  // =========================================================================
  // 9. mcp-study-rav vs ~28-LOC boring threshold checker
  // =========================================================================
  {
    const reach = reachMap['mcp-study-rav'];
    const bugs: ContractBug[] = [];
    let modHits = 0;
    let baseHits = 0;
    let modBytes = 0;
    let baseBytes = 0;
    const misses: string[] = [];

    const tMod0 = performance.now();
    for (const s of corpus.ravScenarios) {
      const overlaps = s.overlaps
        ? detectDomBoundingBoxOverlaps([
            { id: 'a', kind: 'svg_label', label: 'A', x: 10, y: 10, width: 60, height: 20 },
            { id: 'b', kind: 'svg_label', label: 'B', x: 20, y: 15, width: 60, height: 20 },
          ])
        : [];
      const cap: StudyRavStageCapture = {
        stage: 'after',
        label: 'After interaction',
        activeView: 'drill',
        summaryText: 'ok',
        stateChanged: s.stateChanged,
        capturedAt: '2026-12-28T00:00:00Z',
        domDiagnostics: {
          viewportWidth: 360,
          viewportHeight: 640,
          scrollWidth: 360 + s.overflowPx,
          overflowPx: s.overflowPx,
          clippedElements: s.clipped ? [{ selector: 'p', text: 'long', scrollWidth: 400, clientWidth: 200 }] : [],
          overlappingPairs: overlaps,
          consoleErrors: s.consoleErrors,
          interactiveCount: 2,
          renderedLedgerCount: 2,
          svgNodeCount: 2,
          svgLabelCount: 2,
        },
      };
      const res = evaluateStudyRavChecklist({
        artifactTitle: 'RBI Test',
        conceptCount: 2,
        hasTrace: true,
        hasQuestion: true,
        hasPedagogyPlan: true,
        symbolConsistency: { ok: s.ledgerOk, coveragePct: s.ledgerOk ? 100 : 50, issues: [] },
        captures: [cap],
      });
      modBytes += payloadJsonBytes(res);
      if (res.passed === s.expectedPassed) modHits += 1;
      else {
        misses.push(s.id);
        bugs.push({
          id: 'BUG-RAV-1',
          severity: 'P1',
          symbol: 'evaluateStudyRavChecklist',
          location: 'src/research/mcp/mcp-study-rav.ts:357,390,453,516',
          summary: `Detected defects ${JSON.stringify(res.defects.map((d) => d.code))} yet returned passed: true (layoutScore=${res.checklist[0]?.score} >= 80).`,
          evidence: `${s.id}: defects=${res.defects.length}, passed=${res.passed}, expected=${s.expectedPassed}`,
        });
      }
    }
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    for (const s of corpus.ravScenarios) {
      const res = baselineRavCheck(s);
      baseBytes += payloadJsonBytes(res);
      if (res.passed === s.expectedPassed) baseHits += 1;
    }
    const baseMs = performance.now() - tBase0;

    const n = corpus.ravScenarios.length;
    const capabilities: CapabilityResult[] = [
      {
        capability: 'evaluateStudyRavChecklist + detectDomBoundingBoxOverlaps',
        modAccuracy: round4(modHits / n),
        baseAccuracy: round4(baseHits / n),
        winTieLoss: wtlFromPair(modHits / n, baseHits / n),
        saturated: isTaskGroupSaturated(modHits / n, baseHits / n),
        note: misses.length ? `misses: ${misses.join(', ')}` : `${modHits}/${n} vs ${baseHits}/${n}`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.studyRav,
      moduleAccuracy: modHits / n,
      baselineAccuracy: baseHits / n,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      payloadBytesModule: modBytes,
      payloadBytesBaseline: baseBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { totalScenarios: n, modHits, baseHits, misses },
    });
  }

  // =========================================================================
  // 10. mcp-study-trace vs ~26-LOC boring inline math stepper
  // =========================================================================
  {
    const reach = reachMap['mcp-study-trace'];
    const bugs: ContractBug[] = [];
    let modHits = 0;
    let baseHits = 0;
    let modBytes = 0;
    let baseBytes = 0;

    const tMod0 = performance.now();
    for (const c of corpus.traceCases) {
      if (c.domain === 'invalid_trace') {
        if (!validateStudyExecutionTrace({ bad: true }).ok) modHits += 1;
      } else {
        const trace = computeStepTrace({
          domain: c.domain,
          parameters: c.parameters,
          array: c.array,
          target: c.target,
          nowIso: '2026-12-28T00:00:00Z',
        });
        modBytes += payloadJsonBytes(trace);
        const last = trace.snapshots[trace.snapshots.length - 1];
        if (c.domain === 'binary_search') {
          if (Boolean(last?.state?.found) === c.expectedFound) modHits += 1;
        } else if (c.expectedKey && Number(last?.state?.[c.expectedKey]) === c.expectedFinal) {
          const mid = interpolateTraceFrame(trace.snapshots, 0.5);
          if (Number.isFinite(mid.position)) modHits += 1;
        }
      }
    }
    const modMs = performance.now() - tMod0;

    const tBase0 = performance.now();
    for (const c of corpus.traceCases) {
      if (c.domain === 'successive_percent') {
        const out = baselineSuccessivePercent(c.parameters?.base ?? 100, c.parameters?.markupPct ?? 25, c.parameters?.discountPct ?? 20);
        baseBytes += payloadJsonBytes(out);
        if (out[out.length - 1] === c.expectedFinal) baseHits += 1;
      } else if (c.domain === 'compound_growth') {
        const out = baselineCompoundGrowth(c.parameters?.principal ?? 10000, c.parameters?.ratePct ?? 10, c.parameters?.periods ?? 2);
        baseBytes += payloadJsonBytes(out);
        if (out[out.length - 1] === c.expectedFinal) baseHits += 1;
      } else if (c.domain === 'binary_search') {
        const out = baselineBinarySearch(c.array ?? [], c.target ?? 0);
        baseBytes += payloadJsonBytes(out);
        if (out.found === c.expectedFound) baseHits += 1;
      } else if (c.domain === 'invalid_trace') {
        baseHits += 1;
      }
    }
    const baseMs = performance.now() - tBase0;

    const n = corpus.traceCases.length;
    const capabilities: CapabilityResult[] = [
      {
        capability: 'computeStepTrace + validateStudyExecutionTrace',
        modAccuracy: round4(modHits / n),
        baseAccuracy: round4(baseHits / n),
        winTieLoss: wtlFromPair(modHits / n, baseHits / n),
        saturated: isTaskGroupSaturated(modHits / n, baseHits / n),
        note: `${modHits}/${n} vs ${baseHits}/${n}; only 1/${reach.totalValueExports} exports called at runtime`,
      },
    ];

    const metrics = buildMetrics({
      reach,
      baselineLoc: BASELINE_LOC.studyTrace,
      moduleAccuracy: modHits / n,
      baselineAccuracy: baseHits / n,
      capabilities,
      llmTokensModule: null,
      llmTokensBaseline: null,
      moduleLatencyMs: modMs,
      baselineLatencyMs: baseMs,
      payloadBytesModule: modBytes,
      payloadBytesBaseline: baseBytes,
      bugs,
    });
    results.push({
      module: reach.module,
      ...classifyGate1Verdict(metrics),
      metrics,
      reach,
      capabilities,
      bugs,
      details: { totalCases: n, modHits, baseHits },
    });
  }

  const finishedAt = new Date().toISOString();
  const totalModLoc = results.reduce((s, r) => s + r.metrics.moduleLoc, 0);
  const totalBaseLoc = results.reduce((s, r) => s + r.metrics.baselineLoc, 0);
  const totalLiveTokens = liveCalls.reduce((s, c) => s + c.totalTokens, 0);
  const totalLiveCostUsd = round6(liveCalls.reduce((s, c) => s + c.estCostUsd, 0));
  const liveOkCount = liveCalls.filter((c) => c.ok).length;
  const totalBugs = results.reduce((s, r) => s + r.bugs.length, 0);
  const verdictCounts: Record<Gate1Verdict, number> = {
    KEEP: 0,
    SIMPLIFY: 0,
    'FIX + RETEST': 0,
    ARCHIVE: 0,
    DELETE: 0,
  };
  for (const r of results) verdictCounts[r.verdict] += 1;

  const report = {
    phase: 15,
    gate: 1,
    auditSchemaVersion: '2.0.0',
    title: 'Phase 15, Gate 1 — Value, Reach, Bug Triage & Baseline Ablation (Web Search MCP Pipeline)',
    startedAt,
    finishedAt,
    model: MODEL,
    thinkingLevel: THINKING_LEVEL,
    store: false,
    timeoutMs: TIMEOUT_MS,
    corpusPath: 'benchmarks/golden-corpus-phase15.json',
    corpusVersion: corpus.corpusVersion,
    exclusionsHonored: ['no-fuzzing', 'no-any-cleanup', 'no-llm-judge-scoring', 'no-silent-model-swap'],
    totals: {
      modulesEvaluated: results.length,
      totalModuleLoc: totalModLoc,
      totalBaselineLoc: totalBaseLoc,
      totalAddedLoc: totalModLoc - totalBaseLoc,
      totalValueExports: results.reduce((s, r) => s + r.reach.totalValueExports, 0),
      totalUsedRuntimeExports: results.reduce((s, r) => s + r.reach.usedRuntimeExports, 0),
      totalContractBugs: totalBugs,
      liveCallsTotal: liveCalls.length,
      liveCallsOk: liveOkCount,
      totalLiveTokens,
      totalLiveCostUsd,
      verdictCounts,
    },
    liveCalls,
    results,
  };

  fs.writeFileSync(REPORT_JSON_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const mdLines: string[] = [
    '# Phase 15, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation',
    '',
    `- **Corpus:** \`benchmarks/golden-corpus-phase15.json\` (v${corpus.corpusVersion} — real AI-KB notes, Hinglish negation \`nahi\`/\`sirf\`, entity cross-contamination, outdated-vs-revised limits, UTM dupes, hidden HTML comment/script injections, boilerplate RBI digest, multi-column HTML table, daily CA stream, RaV scenarios, Quant/CS traces)`,
    `- **Scope:** 10 modules in \`src/research/mcp/\` (**${totalModLoc.toLocaleString()} LOC** vs. **${totalBaseLoc.toLocaleString()} LOC** boring baselines — **+${(totalModLoc - totalBaseLoc).toLocaleString()} LOC** added)`,
    `- **Live Gemini API:** \`${MODEL}\` via \`ai.interactions.create\` (\`thinking_level: "${THINKING_LEVEL}"\`, \`store: false\`, timeout ${TIMEOUT_MS}ms) — **${liveOkCount}/${liveCalls.length} calls OK**, **${totalLiveTokens.toLocaleString()} real llmTokens**, est. **$${totalLiveCostUsd.toFixed(6)}**`,
    `- **Reach Hygiene:** Excludes compiled \`web/research/*\` build output and \`*.test.*\` files.`,
    `- **Verdict Summary:** **KEEP: ${verdictCounts.KEEP}** · **SIMPLIFY: ${verdictCounts.SIMPLIFY}** · **FIX + RETEST: ${verdictCounts['FIX + RETEST']}** · **ARCHIVE: ${verdictCounts.ARCHIVE}** · **DELETE: ${verdictCounts.DELETE}** · **Named Contract Bugs: ${totalBugs}**`,
    '',
    '## 1. 4-Axis Module Matrix (Strictly Separated Units)',
    '',
    '| Module | Verdict | Reach (Exports / Runtime Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |',
    '|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|',
  ];

  for (const r of results) {
    const m = r.metrics;
    const accCell = m.saturated
      ? `INCONCLUSIVE (sat. ${(m.moduleAccuracy * 100).toFixed(0)}%)`
      : `${(m.moduleAccuracy * 100).toFixed(1)}% vs ${(m.baselineAccuracy * 100).toFixed(1)}% (${m.accuracyDelta >= 0 ? '+' : ''}${(m.accuracyDelta * 100).toFixed(1)} pp)`;
    const llmCell =
      m.llmTokensModule !== null && m.llmTokensBaseline !== null
        ? `${m.llmTokensModule.toLocaleString()} vs ${m.llmTokensBaseline.toLocaleString()} (${m.llmTokenSavingsPct! >= 0 ? '+' : ''}${m.llmTokenSavingsPct!.toFixed(1)}%)`
        : '— (local only)';
    const bytesCell =
      m.payloadBytesModule !== null && m.payloadBytesBaseline !== null
        ? `${m.payloadBytesModule.toLocaleString()} B vs ${m.payloadBytesBaseline.toLocaleString()} B`
        : '—';
    const reachCell = `${m.usedRuntimeExports}/${m.totalValueExports} (${m.pctUnusedRuntimeExports.toFixed(1)}% unused) · ${m.runtimeInboundCallers} callers`;
    mdLines.push(
      `| \`${r.module}\` | **${r.verdict}** | ${reachCell} | ${accCell} | ${llmCell} | ${bytesCell} | ${m.moduleLatencyMs.toFixed(1)} vs ${m.baselineLatencyMs.toFixed(1)} | ${m.moduleLoc.toLocaleString()} vs ${m.baselineLoc} (+${m.addedLoc.toLocaleString()}) | ${m.contractBugsCount} |`
    );
  }

  mdLines.push('', '## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)', '');
  const allBugs = results.flatMap((r) => r.bugs.map((b) => ({ module: r.module, ...b })));
  if (allBugs.length === 0) {
    mdLines.push('- None detected in Gate 1.');
  } else {
    for (const b of allBugs) {
      mdLines.push(`- **\`${b.id}\` [${b.severity}] \`${b.module}\` → \`${b.symbol}\` (\`${b.location}\`):** ${b.summary} Evidence: \`${b.evidence}\``);
    }
  }

  mdLines.push('', '## 3. Capability-Level Breakdown', '');
  mdLines.push('| Module | Capability | ON | Base | W/T/L | Saturated? | Note |');
  mdLines.push('|---|---|:---:|:---:|:---:|:---:|---|');
  for (const r of results) {
    for (const c of r.capabilities) {
      mdLines.push(
        `| \`${r.module}\` | \`${c.capability}\` | ${(c.modAccuracy * 100).toFixed(1)}% | ${(c.baseAccuracy * 100).toFixed(1)}% | ${c.winTieLoss} | ${c.saturated ? 'INCONCLUSIVE (saturated)' : 'No'} | ${c.note} |`
      );
    }
  }

  mdLines.push('', '## 4. Exact Non-Research Runtime Callers (Build Output Excluded)', '');
  for (const r of results) {
    const callersStr = r.reach.runtimeCallers.length ? r.reach.runtimeCallers.map((c) => `\`${c}\``).join(', ') : 'none';
    mdLines.push(`- **\`${r.module}\` (${r.reach.runtimeCallerCount}):** ${callersStr}`);
  }

  mdLines.push('', '## 5. Verdict Rationale', '');
  for (const r of results) {
    mdLines.push(`- **\`${r.module}\` — ${r.verdict}:** ${r.reason}`);
  }

  mdLines.push('', '## 6. Live Gemini A/B Call Log', '');
  mdLines.push('| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |');
  mdLines.push('|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|');
  for (const c of liveCalls) {
    mdLines.push(
      `| \`${c.id}\` | ${c.status} | \`${c.model}\` | \`${c.thinkingLevel}\` | ${c.latencyMs} | ${c.inputTokens} / ${c.outputTokens} | ${c.totalTokens} | $${c.estCostUsd.toFixed(6)} | ${(c.score * 100).toFixed(0)}% | ${c.error || c.note || '—'} |`
    );
  }

  mdLines.push('', '## 7. Next Action (Gate-2 Handoff)', '');
  mdLines.push('- **`FIX + RETEST` (patch before deletion or Gate 2):** `web-search-normalize`, `web-search-planning`, `pyq-current-affairs`, `mcp-study-rav`.');
  mdLines.push('- **`SIMPLIFY` (collapse bloat & strip unused runtime exports):** modules with clear token wins or active callers but >600 added LOC or >40% unused runtime exports.');
  mdLines.push('- **`KEEP`:** lean winners with 0 P0/P1 contract bugs — advance directly to Gate 2.');
  mdLines.push('- Raw structured evidence: `benchmarks/phase15-gate1-report.json`.', '');

  fs.writeFileSync(REPORT_MD_PATH, `${mdLines.join('\n')}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        status: 'done',
        liveCallsOk: `${liveOkCount}/${liveCalls.length}`,
        totalLiveTokens,
        totalLiveCostUsd,
        totalContractBugs: totalBugs,
        verdictCounts,
        reportJson: REPORT_JSON_PATH,
        reportMd: REPORT_MD_PATH,
      },
      null,
      2
    )
  );
}

main().catch((err: unknown) => {
  console.error('[audit-phase15-gate1] FATAL:', errMsg(err));
  process.exit(1);
});
