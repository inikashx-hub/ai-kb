import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  addDaysIso,
  buildFlashcardDeck,
  escapeHtml,
  evaluateQuizAttempt,
  extractMasteryCardsFromMarkdown,
  formatStudyRichText,
  inferSubjectFromText,
  parseDailyBriefMarkdown,
  safeEvalArithmeticExpression,
  scheduleCardSM2,
  sortStudyQueue,
  verifyTwinDrillAnswer,
} from '../src/research/studio/studio-core';
import {
  buildFts5MatchQuery,
  buildStudyChatSnippet,
  chunkStudyThreadForSearch,
  computeStudyChatHash,
  createStudyChatSqlStore,
  decodeFloat32VecBlob,
  encodeFloat32VecBlob,
  inferStudyChatOrganization,
  normalizeChatOrganization,
  normalizeChatTags,
  searchStudyChatsHybrid,
} from '../src/research/studio/study-chats';
import {
  BUILTIN_DOMAIN_PACKS,
  buildCodePackBriefSummary,
  computeMilestoneDays,
  duplicateDomainPack,
  getBuiltInDomainPack,
  getPackFunctionScope,
  isCodeDomainPack,
  mergeDomainPacksRegistry,
  normalizeDomainPack,
  parseDomainPackFromJson,
  parseDomainPackFromMarkdown,
  serializeDomainPackToJson,
  serializeDomainPackToMarkdown,
  serializePublicConnectorBinding,
  validateApiBaseUrl,
  validateDomainPackCandidate,
  validateRepoConnectorInput,
} from '../src/research/studio/domain-packs';
import { resolvePackManifestById } from '../src/research/studio/packs-core';
import {
  buildBrowserAttemptSequence,
  buildBrowserGeminiUrl,
  buildBrowserLiveWsUrl,
  extractNonThoughtText,
  maskApiKey,
  parseBrowserApiKeys,
} from '../src/research/studio/browser-keys';
import {
  buildPackFetchUrls,
  isLocalHostname,
  isOffloadedBundleUrl,
  resolveAudioFallbackUrl,
  resolveAudioTrackUrl,
} from '../src/research/studio/b2-urls';
import {
  applyCalcPreset,
  clampCalcSettings,
  createSeededRng,
  evaluateCalcAnswer,
  formatCalcTrackLog,
  generateCalcQuestion,
  generateChainQuestion,
  generateDiPercentQuestion,
  generatePowersSprintQuestion,
  normalizeCalcStore,
  summarizeCalcSession,
  updateCalcStoreAfterSession,
} from '../src/research/studio/calc-core';
import {
  addDeliverableComment,
  columnIndexToLetters,
  columnLettersToIndex,
  deleteDeliverableComment,
  evaluateSheetFormulas,
  extractDeliverableBlocks,
  normalizeDeliverableComments,
  parseDashboardData,
  parseSheetData,
  parseSlideDeck,
  serializeSheetData,
  serializeSlideDeck,
  sheetToCsv,
} from '../src/research/studio/make-studio/structured-formats';

import * as studioIndexBarrel from '../src/research/studio/index';
import * as makeStudioBarrel from '../src/research/studio/make-studio';
import * as studioCoreNs from '../src/research/studio/studio-core';
import * as studyChatsNs from '../src/research/studio/study-chats';
import * as domainPacksNs from '../src/research/studio/domain-packs';
import * as packsCoreNs from '../src/research/studio/packs-core';
import * as browserKeysNs from '../src/research/studio/browser-keys';
import * as b2UrlsNs from '../src/research/studio/b2-urls';
import * as calcCoreNs from '../src/research/studio/calc-core';
import * as structuredFormatsNs from '../src/research/studio/make-studio/structured-formats';

// ---------------------------------------------------------------------------
// Configuration & Types (0 `any`, 0 empty/silent catches for quality ratchet)
// ---------------------------------------------------------------------------

const REPORT_PATH = path.resolve('benchmarks/phase10-trl1-report.json');
const FAST_MODEL = 'gemini-3.5-flash-lite';
const JUDGE_MODEL = 'gemini-helium';
const CALL_TIMEOUT_MS = 60_000;
const JUDGE_PRIMARY_TIMEOUT_MS = 35_000;

const MODEL_RATES: Record<string, { inputPerM: number; outputPerM: number }> = {
  'gemini-3.5-flash-lite': { inputPerM: 0.10, outputPerM: 0.40 },
  'gemini-helium': { inputPerM: 0.25, outputPerM: 1.50 },
};

type Severity = 'P0' | 'P1' | 'P2' | 'P3';

interface FileMetrics {
  module: string;
  path: string;
  role: 'implementation' | 'barrel';
  lines: number;
  bytes: number;
  anyCount: number;
  catchTotal: number;
  emptyCatch: number;
  loggedCatch: number;
  handledCatch: number;
  silentCatch: number;
  exportedDecls: number;
  reexports: number;
  hasNodeImport: boolean;
  inStudioIndex: boolean;
  inMakeStudio: boolean;
  runtimeInboundRefs: number;
}

interface BenchEntry {
  label: string;
  iters: number;
  totalMs: number;
  avgUs: number;
  avgMs: number;
  heapDeltaKb: number;
  extra?: Record<string, number | string | boolean>;
}

interface ProbeResult {
  id: string;
  module: string;
  category: 'invariant' | 'boundary' | 'security' | 'error-handling' | 'contract' | 'architecture' | 'positive-check';
  severity: Severity;
  title: string;
  triggered: boolean;
  evidence: string;
}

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

interface GenericRecord {
  [key: string]: unknown;
}

interface Phase10TrialSummary {
  trial1DailyBrief: GenericRecord;
  trial2StudyChats: GenericRecord;
  trial3DomainPacks: GenericRecord;
  trial4CalcCore: GenericRecord;
  trial5StructuredFormats: GenericRecord;
  trial6Judge: GenericRecord;
}

const liveCalls: LiveCallRecord[] = [];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function estimateCostUsd(model: string, inputTokens: number, outputTokens: number, thoughtTokens: number): number {
  const rate = MODEL_RATES[model] ?? MODEL_RATES['gemini-helium'];
  return round6(
    (inputTokens / 1_000_000) * rate.inputPerM +
      ((outputTokens + thoughtTokens) / 1_000_000) * rate.outputPerM
  );
}

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function parseJsonSafe(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (err: unknown) {
    return { ok: false, error: errMsg(err) };
  }
}

function asRecord(val: unknown): GenericRecord | null {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as GenericRecord;
  }
  return null;
}

function benchUs(
  label: string,
  iters: number,
  fn: () => unknown,
  extra?: Record<string, number | string | boolean>
): BenchEntry {
  const warm = Math.min(12, Math.max(2, Math.floor(iters * 0.1)));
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
    ...(extra ? { extra } : {}),
  };
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not set.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callGemini(
  ai: GoogleGenAI,
  opts: {
    label: string;
    model?: string;
    input: string;
    systemInstruction?: string;
    thinkingLevel?: 'minimal' | 'low' | 'medium';
    schema?: Record<string, unknown>;
    timeoutMs?: number;
  }
): Promise<{ record: LiveCallRecord; text: string }> {
  const model = opts.model || FAST_MODEL;
  const timeoutMs = opts.timeoutMs ?? CALL_TIMEOUT_MS;
  const t0 = performance.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const payload: Record<string, unknown> = {
      model,
      input: opts.input,
      store: false,
      generation_config: {
        thinking_level: opts.thinkingLevel || (model === FAST_MODEL ? 'minimal' : 'low'),
      },
    };
    if (opts.systemInstruction) {
      payload.system_instruction = opts.systemInstruction;
    }
    if (opts.schema) {
      payload.response_format = {
        type: 'text',
        mime_type: 'application/json',
        schema: opts.schema,
      };
    }

    const requestPromise = ai.interactions.create(payload as Parameters<typeof ai.interactions.create>[0]);
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    const res = await Promise.race([requestPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    const latencyMs = Math.round(performance.now() - t0);
    const resObj = asRecord(res);
    const usage = asRecord(resObj?.usage);
    const inputTokens = Number(usage?.total_input_tokens ?? usage?.initial_input_tokens ?? usage?.input_tokens ?? 0);
    const outputTokens = Number(usage?.total_output_tokens ?? usage?.output_tokens ?? 0);
    const thoughtTokens = Number(usage?.total_thought_tokens ?? usage?.thought_tokens ?? 0);
    const cachedTokens = Number(usage?.total_cached_tokens ?? usage?.cached_tokens ?? 0);
    const totalTokens = Number(usage?.total_tokens ?? inputTokens + outputTokens + thoughtTokens);
    const text = typeof resObj?.output_text === 'string' ? resObj.output_text.trim() : '';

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
      textPreview: text.slice(0, 260),
    };
    liveCalls.push(record);
    console.log(
      `      [LIVE OK] ${opts.label} (${model}) ${latencyMs}ms | in=${inputTokens} out=${outputTokens} thought=${thoughtTokens} cached=${cachedTokens} | $${record.estCostUsd}`
    );
    return { record, text };
  } catch (err: unknown) {
    if (timer) clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - t0);
    const message = errMsg(err).slice(0, 400);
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
      error: message,
    };
    liveCalls.push(record);
    console.log(`      [LIVE ERR] ${opts.label} (${model}) ${latencyMs}ms | ${message.slice(0, 160)}`);
    return { record, text: '' };
  }
}

// ---------------------------------------------------------------------------
// 1. Static Module, Barrel Parity & Failure-Path Baseline
// ---------------------------------------------------------------------------

const PHASE10_SPECS: Array<{ path: string; module: string; role: 'implementation' | 'barrel' }> = [
  { path: 'src/research/studio/studio-core.ts', module: 'studio-core', role: 'implementation' },
  { path: 'src/research/studio/study-chats.ts', module: 'study-chats', role: 'implementation' },
  { path: 'src/research/studio/domain-packs.ts', module: 'domain-packs', role: 'implementation' },
  { path: 'src/research/studio/packs-core.ts', module: 'packs-core', role: 'implementation' },
  { path: 'src/research/studio/browser-keys.ts', module: 'browser-keys', role: 'implementation' },
  { path: 'src/research/studio/b2-urls.ts', module: 'b2-urls', role: 'implementation' },
  { path: 'src/research/studio/calc-core.ts', module: 'calc-core', role: 'implementation' },
  { path: 'src/research/studio/index.ts', module: 'studio (barrel)', role: 'barrel' },
  { path: 'src/research/studio/make-studio.ts', module: 'make-studio', role: 'barrel' },
  { path: 'src/research/studio/make-studio/structured-formats.ts', module: 'structured-formats', role: 'implementation' },
];

function collectAllSourceFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
      collectAllSourceFiles(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(ent.name) && !/\.test\.(ts|tsx|mjs|js)$/.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

function collectStaticMetrics(): {
  metrics: FileMetrics[];
  barrelAudit: {
    studioIndexExports: number;
    makeStudioExports: number;
    missingFromStudioIndex: Array<{ module: string; symbol: string }>;
    missingFromMakeStudio: Array<{ module: string; symbol: string }>;
  };
} {
  const studioIdxSrc = fs.readFileSync('src/research/studio/index.ts', 'utf8');
  const makeStudioSrc = fs.readFileSync('src/research/studio/make-studio.ts', 'utf8');
  const allSrcFiles = collectAllSourceFiles('src').map((f) => ({
    file: f,
    content: fs.readFileSync(f, 'utf8'),
  }));

  const metrics: FileMetrics[] = PHASE10_SPECS.map((spec): FileMetrics => {
    const src = fs.readFileSync(spec.path, 'utf8');
    const linesArr = src.split(/\r?\n/);
    const anyCount = (src.match(/(?::\s*any\b|\bas\s+any\b|<any>)/g) || []).length;
    let catchTotal = 0;
    let emptyCatch = 0;
    let loggedCatch = 0;
    let handledCatch = 0;
    let silentCatch = 0;
    for (let i = 0; i < linesArr.length; i += 1) {
      if (/\bcatch\b/.test(linesArr[i])) {
        catchTotal += 1;
        const winShort = linesArr.slice(i, i + 3).join(' ');
        const win = linesArr.slice(i, i + 6).join(' ');
        if (
          /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*\s*)?\}/.test(winShort) ||
          /\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(winShort)
        ) {
          emptyCatch += 1;
        } else if (/logSwallowed|console\.(warn|error)/.test(win)) {
          loggedCatch += 1;
        } else if (/\bthrow\b|return\s+\{\s*ok:\s*false/.test(win)) {
          handledCatch += 1;
        } else {
          silentCatch += 1;
        }
      }
    }
    const exportedDecls = (src.match(/^export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+\w+/gm) || []).length;
    const reexports = (src.match(/^export\s+(?:\*|\{)/gm) || []).length;
    const baseName = path.basename(spec.path, '.ts');
    const hasNodeImport = /(?:from|import\s*\()\s*["']node:/.test(src);
    const inMakeStudio =
      spec.path.endsWith('make-studio.ts') ||
      makeStudioSrc.includes(`./make-studio/${baseName}.js`);
    const inStudioIndex =
      spec.path.endsWith('studio/index.ts') ||
      studioIdxSrc.includes(`./${baseName}.js`) ||
      (inMakeStudio && studioIdxSrc.includes('./make-studio.js'));

    const refRe =
      baseName === 'index'
        ? /['"][^'"]*\/studio(?:\/index)?(?:\.js)?['"]/
        : new RegExp(`['"][^'"]*/${baseName}(?:\\.js)?['"]`);
    let runtimeInboundRefs = 0;
    for (const item of allSrcFiles) {
      if (path.resolve(item.file) === path.resolve(spec.path)) continue;
      if (refRe.test(item.content)) runtimeInboundRefs += 1;
    }

    return {
      module: spec.module,
      path: spec.path,
      role: spec.role,
      lines: linesArr.length,
      bytes: Buffer.byteLength(src, 'utf8'),
      anyCount,
      catchTotal,
      emptyCatch,
      loggedCatch,
      handledCatch,
      silentCatch,
      exportedDecls,
      reexports,
      hasNodeImport,
      inStudioIndex,
      inMakeStudio,
      runtimeInboundRefs,
    };
  });

  const studioIndexKeys = Object.keys(studioIndexBarrel);
  const makeStudioKeys = Object.keys(makeStudioBarrel);

  const directModules: Array<[string, Record<string, unknown>]> = [
    ['studio-core', studioCoreNs as Record<string, unknown>],
    ['study-chats', studyChatsNs as Record<string, unknown>],
    ['domain-packs', domainPacksNs as Record<string, unknown>],
    ['packs-core', packsCoreNs as Record<string, unknown>],
    ['browser-keys', browserKeysNs as Record<string, unknown>],
    ['b2-urls', b2UrlsNs as Record<string, unknown>],
    ['calc-core', calcCoreNs as Record<string, unknown>],
    ['make-studio', makeStudioBarrel as Record<string, unknown>],
    ['structured-formats', structuredFormatsNs as Record<string, unknown>],
  ];

  const missingFromStudioIndex: Array<{ module: string; symbol: string }> = [];
  for (const [mod, ns] of directModules) {
    for (const sym of Object.keys(ns)) {
      if (!studioIndexKeys.includes(sym)) {
        missingFromStudioIndex.push({ module: mod, symbol: sym });
      }
    }
  }

  const missingFromMakeStudio: Array<{ module: string; symbol: string }> = [];
  for (const sym of Object.keys(structuredFormatsNs as Record<string, unknown>)) {
    if (!makeStudioKeys.includes(sym)) {
      missingFromMakeStudio.push({ module: 'structured-formats', symbol: sym });
    }
  }

  return {
    metrics,
    barrelAudit: {
      studioIndexExports: studioIndexKeys.length,
      makeStudioExports: makeStudioKeys.length,
      missingFromStudioIndex,
      missingFromMakeStudio,
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Empirical Microbenchmarks (All 8 Implementation Modules)
// ---------------------------------------------------------------------------

function makeSampleBriefMd(): string {
  return [
    '# Daily Practice Brief (2026-12-27)',
    '## 1. Practice Drills',
    '### Drill 1: Quant — Profit Ratio',
    'If CP is 200 and markup is 40% with 10% discount, find profit%.',
    '- (A) 22%',
    '- (B) 26%',
    '- (C) 30%',
    '- (D) 24%',
    '## 2. General Awareness',
    '### GA 1: RBI Policy',
    'What is the statutory ceiling on SLR under Section 24 of the BR Act?',
    '- (A) 25%',
    '- (B) 40%',
    '- (C) 30%',
    '- (D) 18%',
    '## 3. Solutions',
    '### Drill 1: (B)',
    '- **Answer:** (B)',
    '- **5-Second Trigger:** Net factor = 1.4 × 0.9 = 1.26 → 26%',
    '- **Trap (C):** Subtracted 10% directly from 40% instead of multiplying.',
    '### GA 1: (B)',
    '- **Answer:** (B)',
    '- **5-Second Trigger:** BR Act Sec 24 cap is 40%.',
  ].join('\n');
}

function makeSampleThread(id: string, turns: number, subject = 'GA') {
  const nodes: Array<Record<string, unknown>> = [];
  for (let i = 0; i < turns; i += 1) {
    const uId = `${id}-u${i}`;
    const mId = `${id}-m${i}`;
    nodes.push({
      id: uId,
      parentId: i === 0 ? null : `${id}-m${i - 1}`,
      activeChildId: mId,
      role: 'user',
      text: `Explain ${subject} rule ${i} on RBI CRR, SLR, and Repo Rate policy shifts.`,
    });
    nodes.push({
      id: mId,
      parentId: uId,
      activeChildId: i === turns - 1 ? null : `${id}-u${i + 1}`,
      role: 'model',
      text: `Rule ${i}: CRR has no statutory floor/ceiling; SLR ceiling is 40%. [TRACK | Subject: ${subject} | Topic: RBI Policy | Error: Recall | Action: Drill ${i} | Conf: High]`,
    });
  }
  return {
    id,
    title: `${subject} Study Thread ${id}`,
    role: 'worker',
    status: 'idle',
    updatedAt: '2026-12-27T12:00:00Z',
    activeRootId: nodes[0]?.id || '',
    nodes,
  };
}

function runBenchmarks(): BenchEntry[] {
  const entries: BenchEntry[] = [];

  // studio-core
  const briefMd = makeSampleBriefMd();
  const parsedBrief = parseDailyBriefMarkdown(briefMd);
  entries.push(benchUs('studio-core: parseDailyBriefMarkdown(2 items)', 800, () => parseDailyBriefMarkdown(briefMd)));
  entries.push(
    benchUs('studio-core: formatStudyRichText', 2000, () =>
      formatStudyRichText('Compute $a \\times b \\implies c$ with `ratio = 3/5` and **profit%**.')
    )
  );
  entries.push(benchUs('studio-core: scheduleCardSM2', 5000, () => scheduleCardSM2({ reps: 2, intervalDays: 6, easeFactor: 2.5 }, 'good', '2026-12-27')));
  entries.push(benchUs('studio-core: safeEvalArithmeticExpression', 2000, () => safeEvalArithmeticExpression('(1.4 * 0.9 - 1) * 100 + 2^3')));
  entries.push(
    benchUs('studio-core: evaluateQuizAttempt(2 items)', 2000, () =>
      evaluateQuizAttempt(parsedBrief.items, { 'drill-1': 'C', 'ga-1': 'B' }, { 'drill-1': 52, 'ga-1': 18 }, 45, { 'drill-1': 'High' })
    )
  );

  // study-chats
  const sampleTh = makeSampleThread('th-b1', 6, 'GA');
  const sampleChunks = Array.from({ length: 12 }, (_, i) => chunkStudyThreadForSearch(makeSampleThread(`th-${i}`, 3, i % 2 === 0 ? 'GA' : 'Quant'))).flat();
  entries.push(benchUs('study-chats: chunkStudyThreadForSearch(12 nodes)', 300, () => chunkStudyThreadForSearch(sampleTh)));
  entries.push(benchUs('study-chats: computeStudyChatHash(12 nodes)', 250, () => computeStudyChatHash(sampleTh)));
  entries.push(benchUs('study-chats: buildFts5MatchQuery', 3000, () => buildFts5MatchQuery('RBI SLR statutory ceiling ratio')));
  const vec256 = new Float32Array(256).map((_, i) => Math.sin(i * 0.1));
  entries.push(benchUs('study-chats: encode/decodeFloat32VecBlob(256D)', 3000, () => decodeFloat32VecBlob(encodeFloat32VecBlob(vec256))));
  entries.push(
    benchUs('study-chats: searchStudyChatsHybrid(BM25F, 12 chunks)', 100, () => {
      void searchStudyChatsHybrid({ query: 'RBI SLR statutory ceiling', chunks: sampleChunks, topK: 5 });
    })
  );

  // domain-packs
  const sbiPack = getBuiltInDomainPack('sbi-po-2027');
  const packMd = serializeDomainPackToMarkdown(sbiPack);
  const packJson = serializeDomainPackToJson(sbiPack);
  entries.push(benchUs('domain-packs: normalizeDomainPack(sbi-po-2027)', 1000, () => normalizeDomainPack(sbiPack, { preserveBuiltInFlag: true })));
  entries.push(benchUs('domain-packs: serialize+parseMarkdown', 300, () => parseDomainPackFromMarkdown(packMd)));
  entries.push(benchUs('domain-packs: parseDomainPackFromJson', 500, () => parseDomainPackFromJson(packJson)));
  entries.push(benchUs('domain-packs: validateApiBaseUrl', 5000, () => validateApiBaseUrl('https://api.github.com', 'github')));

  // packs-core
  entries.push(benchUs('packs-core: resolvePackManifestById', 10000, () => resolvePackManifestById('software-engineering')));

  // browser-keys
  entries.push(benchUs('browser-keys: parseBrowserApiKeys(3 keys)', 5000, () => parseBrowserApiKeys('AIzaKeyOne111111111111, "AIzaKeyTwo222222222222"\n#comment\nAIzaKeyOne111111111111')));
  entries.push(
    benchUs('browser-keys: buildBrowserAttemptSequence(2 keys)', 2000, () =>
      buildBrowserAttemptSequence({ keys: ['AIzaK1', 'AIzaK2'], primaryModel: 'gemini-3.5-flash-lite' })
    )
  );

  // b2-urls
  entries.push(
    benchUs('b2-urls: buildPackFetchUrls', 5000, () =>
      buildPackFetchUrls('https://cdn.example.com/_ai_bundles/l1/topic.md', { hostname: 'localhost', resolveSiteUrl: (p) => `/${p || ''}` })
    )
  );

  // calc-core
  const rng = createSeededRng(42);
  entries.push(benchUs('calc-core: generateChainQuestion(12 nums)', 2000, () => generateChainQuestion({ numbersPerQuestion: 12, operations: ['+', '-'] }, rng)));
  entries.push(benchUs('calc-core: generateDiPercentQuestion', 3000, () => generateDiPercentQuestion(rng)));
  entries.push(benchUs('calc-core: generatePowersSprintQuestion', 5000, () => generatePowersSprintQuestion(rng)));
  const calcRes = Array.from({ length: 15 }, (_, i) => ({ isCorrect: i % 4 !== 0, elapsedSec: 3.2 + (i % 3), opsUsed: ['+', '-'] }));
  entries.push(benchUs('calc-core: summarizeCalcSession(15Q)', 3000, () => summarizeCalcSession(calcRes, { presetId: 'flash-anzan' })));

  // structured-formats
  const sampleSheet = {
    title: 'Q1 Budget',
    columns: ['Item', 'Jan', 'Feb', 'Mar', 'Total'],
    rows: [
      ['Ops', 100, 120, 130, '=SUM(B2:D2)'],
      ['Infra', 200, 210, 220, '=SUM(B3:D3)'],
      ['Avg', '=AVG(B2:B3)', '=AVG(C2:C3)', '=AVG(D2:D3)', '=SUM(E2:E3)'],
    ],
  };
  const sampleDeck = '# Slide 1\n- Point A\n- Point B\n---\n# Slide 2\n- Point C';
  entries.push(benchUs('structured-formats: evaluateSheetFormulas(3x5)', 500, () => evaluateSheetFormulas(sampleSheet)));
  entries.push(benchUs('structured-formats: sheetToCsv(3x5)', 400, () => sheetToCsv(sampleSheet)));
  entries.push(benchUs('structured-formats: parseSlideDeck(2 slides)', 1500, () => parseSlideDeck(sampleDeck, 'Deck')));
  entries.push(benchUs('structured-formats: parseDashboardData(JSON)', 1500, () => parseDashboardData('{"title":"KPI","kpis":[{"label":"Score","value":"92%"}]}')));

  return entries;
}

// ---------------------------------------------------------------------------
// 3. Deterministic TRL-1 Foundational Principle, Invariant & Security Probes
// ---------------------------------------------------------------------------

function makeInMemorySqlAdapter() {
  const chats = new Map<string, Record<string, unknown>>();
  const chunks = new Map<string, Record<string, unknown>>();
  const deltaLog: Array<Record<string, unknown>> = [];
  let seq = 0;

  return {
    exec(sqlText: string) {
      if (/fts5/i.test(sqlText)) {
        throw new Error('no such module: fts5');
      }
    },
    all(sqlText: string, ...args: unknown[]): Array<Record<string, unknown>> {
      if (/FROM study_chats/i.test(sqlText)) {
        return Array.from(chats.values());
      }
      if (/FROM study_chat_chunks/i.test(sqlText) && /WHERE thread_id = \?/i.test(sqlText)) {
        return Array.from(chunks.values()).filter((r) => r.thread_id === args[0]);
      }
      if (/FROM study_chat_chunks/i.test(sqlText) && /ORDER BY[\s\S]*LIMIT \?/i.test(sqlText)) {
        const limit = Number(args[args.length - 1] ?? 120);
        let rows = Array.from(chunks.values());
        let argIdx = 0;
        if (/LOWER\(subject\)\s*=\s*\?/i.test(sqlText)) {
          const subj = String(args[argIdx++] ?? '').toLowerCase();
          rows = rows.filter((r) => String(r.subject || '').toLowerCase() === subj);
        }
        if (/LOWER\(folder\)\s*=\s*\?/i.test(sqlText)) {
          const fld = String(args[argIdx++] ?? '').toLowerCase();
          rows = rows.filter((r) => String(r.folder || '').toLowerCase() === fld);
        }
        const inMatch = sqlText.match(/thread_id IN \(([^)]+)\)/i);
        if (inMatch) {
          const count = inMatch[1].split(',').length;
          const allowed = new Set(args.slice(argIdx, argIdx + count).map(String));
          rows = rows.filter((r) => allowed.has(String(r.thread_id)));
        }
        return rows
          .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
          .slice(0, limit);
      }
      if (/FROM study_chat_chunks/i.test(sqlText)) {
        return Array.from(chunks.values());
      }
      if (/FROM study_chat_delta_log/i.test(sqlText)) {
        return deltaLog.slice();
      }
      return [];
    },
    get(sqlText: string, ...args: unknown[]): Record<string, unknown> | null {
      if (/COUNT\(\*\)/i.test(sqlText) && /study_chats/i.test(sqlText)) {
        return { n: chats.size };
      }
      if (/COUNT\(\*\)/i.test(sqlText) && /study_chat_chunks/i.test(sqlText)) {
        return { n: chunks.size };
      }
      if (/COUNT\(\*\)/i.test(sqlText) && /study_chat_delta_log/i.test(sqlText)) {
        return { n: deltaLog.length };
      }
      if (/FROM study_chats WHERE thread_id = \?/i.test(sqlText)) {
        return chats.get(String(args[0])) ?? null;
      }
      if (/FROM study_chat_chunks WHERE chunk_id = \?/i.test(sqlText)) {
        return chunks.get(String(args[0])) ?? null;
      }
      return null;
    },
    run(sqlText: string, ...args: unknown[]) {
      if (/INSERT INTO study_chats/i.test(sqlText)) {
        const row: Record<string, unknown> = {
          thread_id: args[0],
          title: args[1],
          role: args[2],
          status: args[3],
          subject: args[4],
          folder: args[5],
          tags_json: args[6],
          pinned: args[7],
          archived: args[8],
          notes: args[9],
          turn_count: args[10],
          content_hash: args[11],
          updated_at: args[12],
          data_json: args[13],
        };
        chats.set(String(args[0]), row);
      } else if (/DELETE FROM study_chat_chunks WHERE thread_id = \?/i.test(sqlText)) {
        for (const [k, v] of Array.from(chunks.entries())) {
          if (v.thread_id === args[0]) chunks.delete(k);
        }
      } else if (/INSERT INTO study_chat_chunks/i.test(sqlText)) {
        const row: Record<string, unknown> = {
          chunk_id: args[0],
          thread_id: args[1],
          chunk_idx: args[2],
          title: args[3],
          subject: args[4],
          folder: args[5],
          tags_text: args[6],
          questions_json: args[7],
          hooks_json: args[8],
          summary: args[9],
          body_text: args[10],
          vec_f32: args[11],
          vec_b1: args[12],
          updated_at: args[13],
        };
        chunks.set(String(args[0]), row);
      } else if (/INSERT INTO study_chat_delta_log/i.test(sqlText)) {
        seq += 1;
        deltaLog.push({
          seq,
          epoch: args[0],
          thread_id: args[1],
          chunk_id: args[2],
          op: args[3],
          updated_at: args[4],
        });
      } else if (/DELETE FROM study_chats WHERE thread_id = \?/i.test(sqlText)) {
        chats.delete(String(args[0]));
      }
      return { changes: 1 };
    },
  };
}

async function runTrl1Probes(
  barrelAudit: ReturnType<typeof collectStaticMetrics>['barrelAudit']
): Promise<ProbeResult[]> {
  const probes: ProbeResult[] = [];

  // --- studio-core ---
  const codeSentinel = formatStudyRichText('Literal \u0000CODE0\u0000 beside `x=1`');
  const codeTagCount = (codeSentinel.match(/<code class="inline-code">/g) || []).length;
  probes.push({
    id: 'SC-01',
    module: 'studio-core',
    category: 'security',
    severity: 'P2',
    title: 'formatStudyRichText sentinel \\u0000CODE0\\u0000 collides with raw input and duplicates <code> HTML slots',
    triggered: codeTagCount > 1,
    evidence: `codeTagCount=${codeTagCount} for single backtick span; html="${codeSentinel}"`,
  });

  const deceptiveBrief = parseDailyBriefMarkdown([
    '# Daily Brief (2026-12-27)',
    '## 1. Practice Drills',
    '### Drill 1: Ratio Trap',
    'Find ratio.',
    '- (A) 1:2',
    '- (B) 2:1',
    '## 3. Solutions',
    '### Drill 1: (B)',
    '- **Answer:** (B)',
    '- **Thought Process:** Option (A) is a classic trap because you inverted the ratio.',
  ].join('\n'));
  const sc02Key = deceptiveBrief.items[0]?.correctKey || '';
  probes.push({
    id: 'SC-02',
    module: 'studio-core',
    category: 'invariant',
    severity: 'P1',
    title: 'parseDailyBriefMarkdown overrideM matches any "Option (A)" mention in explanation text and corrupts correctKey',
    triggered: sc02Key !== 'B',
    evidence: `expectedKey="B", parsedKey="${sc02Key}" (headingAnswer="${deceptiveBrief.items[0]?.headingAnswer}")`,
  });

  const sm2NaN = scheduleCardSM2({ reps: 2, intervalDays: -5, easeFactor: Number.NaN }, 'skip', '2026-12-27');
  probes.push({
    id: 'SC-03',
    module: 'studio-core',
    category: 'boundary',
    severity: 'P2',
    title: 'scheduleCardSM2 propagates NaN easeFactor/intervalDays and promotes unknown rating ("skip") as a passing review',
    triggered: Number.isNaN(sm2NaN.easeFactor) || sm2NaN.reps === 3 || sm2NaN.lastRating === 'skip',
    evidence: `rating="skip",ease=NaN -> reps=${sm2NaN.reps}, intervalDays=${sm2NaN.intervalDays}, easeFactor=${String(sm2NaN.easeFactor)}, lastRating="${sm2NaN.lastRating}"`,
  });

  const powAssoc = safeEvalArithmeticExpression('2^3^2');
  const commaGroup = safeEvalArithmeticExpression('1,2,3+1');
  probes.push({
    id: 'SC-04',
    module: 'studio-core',
    category: 'invariant',
    severity: 'P2',
    title: 'safeEvalArithmeticExpression rejects right-associative chained exponentiation ("2^3^2") and malformed commas',
    triggered: !powAssoc.ok,
    evidence: `eval("2^3^2")=${JSON.stringify(powAssoc)}, eval("1,2,3+1")=${JSON.stringify(commaGroup)}`,
  });

  const quizNanTime = evaluateQuizAttempt(
    [{ id: 'q1', title: 'T', subject: 'maths', correctKey: 'B' }],
    { q1: 'B' },
    { q1: Number.NaN }
  );
  probes.push({
    id: 'SC-05',
    module: 'studio-core',
    category: 'boundary',
    severity: 'P2',
    title: 'evaluateQuizAttempt propagates NaN elapsedSec into totalSec and avgSec',
    triggered: Number.isNaN(quizNanTime.totalSec) || Number.isNaN(quizNanTime.avgSec),
    evidence: `totalSec=${String(quizNanTime.totalSec)}, avgSec=${String(quizNanTime.avgSec)}`,
  });

  let addDaysErr = '';
  try {
    addDaysIso('2027-01-01', Number.NaN);
  } catch (err: unknown) {
    addDaysErr = errMsg(err);
  }
  probes.push({
    id: 'SC-06',
    module: 'studio-core',
    category: 'error-handling',
    severity: 'P2',
    title: 'addDaysIso throws unhandled RangeError on NaN day offset',
    triggered: addDaysErr.length > 0,
    evidence: addDaysErr ? `threw "${addDaysErr}"` : 'did not throw',
  });

  const gaMisclass = inferSubjectFromText('RBI Capital Adequacy Ratio CRAR norm under Basel III');
  probes.push({
    id: 'SC-07',
    module: 'studio-core',
    category: 'contract',
    severity: 'P3',
    title: 'inferSubjectFromText misclassifies banking GA prompts containing "ratio"/"profit" as "maths"',
    triggered: gaMisclass === 'maths',
    evidence: `input="RBI Capital Adequacy Ratio CRAR..." -> "${gaMisclass}"`,
  });

  const scHtml = escapeHtml('<img src=x onerror="alert(1)">');
  const scInject = safeEvalArithmeticExpression('process.exit(1)');
  const scEaseClamp = scheduleCardSM2({ reps: 1, intervalDays: 1, easeFactor: 1.3 }, 'again', '2026-12-27');
  probes.push({
    id: 'SC-08',
    module: 'studio-core',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: escapeHtml neutralizes XSS, safeEvalArithmeticExpression blocks identifiers, SM-2 clamps easeFactor >= 1.3',
    triggered: !(scHtml.includes('&lt;img') && !scInject.ok && scEaseClamp.easeFactor >= 1.3),
    evidence: `xssEscaped=${scHtml.includes('&lt;img')}, evalBlocked=${!scInject.ok}, minEase=${scEaseClamp.easeFactor}`,
  });

  // --- study-chats ---
  const sqlAdapter = makeInMemorySqlAdapter();
  const chatStore = createStudyChatSqlStore({ sql: sqlAdapter, supportsFts5: true });
  chatStore.upsertThreads([
    {
      id: 'tag-clear-1',
      title: 'Tag Clear Test',
      role: 'worker',
      tags: ['alpha', 'beta'],
      nodes: [{ id: 'u1', parentId: null, role: 'user', text: 'Test tagging' }],
    },
  ]);
  chatStore.upsertThreads([
    {
      id: 'tag-clear-1',
      title: 'Tag Clear Test',
      role: 'worker',
      org: { tags: [] },
      nodes: [{ id: 'u1', parentId: null, role: 'user', text: 'Test tagging updated' }],
    },
  ]);
  const storedAfterClear = chatStore.getChatById('tag-clear-1');
  probes.push({
    id: 'ST-01',
    module: 'study-chats',
    category: 'invariant',
    severity: 'P2',
    title: 'upsertThreads cannot clear existing tags via org.tags=[] because hasExplicitOrg ignores empty arrays',
    triggered: Boolean(storedAfterClear && storedAfterClear.org.tags.length > 0),
    evidence: `tagsAfterExplicitEmpty=${JSON.stringify(storedAfterClear?.org.tags ?? [])}`,
  });

  const infBlob = encodeFloat32VecBlob([1, Number.POSITIVE_INFINITY, Number.NaN]);
  const infDecoded = decodeFloat32VecBlob(infBlob);
  const f32Direct = new Float32Array([Number.NaN, Number.POSITIVE_INFINITY]);
  const f32Round = decodeFloat32VecBlob(encodeFloat32VecBlob(f32Direct));
  probes.push({
    id: 'ST-02',
    module: 'study-chats',
    category: 'boundary',
    severity: 'P2',
    title: 'encodeFloat32VecBlob / decodeFloat32VecBlob preserves Infinity and raw Float32Array NaN values',
    triggered: Boolean(
      (infDecoded && !Number.isFinite(infDecoded[1])) || (f32Round && (!Number.isFinite(f32Round[0]) || !Number.isFinite(f32Round[1])))
    ),
    evidence: `arrayDecode=[${infDecoded ? Array.from(infDecoded).join(',') : ''}], f32Decode=[${f32Round ? Array.from(f32Round).join(',') : ''}]`,
  });

  const unicodeFts = buildFts5MatchQuery('ब्याज दर मौद्रिक नीति');
  probes.push({
    id: 'ST-03',
    module: 'study-chats',
    category: 'boundary',
    severity: 'P2',
    title: 'buildFts5MatchQuery strips non-ASCII Unicode letters, returning empty match expression',
    triggered: unicodeFts === '',
    evidence: `unicodeQuery="ब्याज दर मौद्रिक नीति" -> fts="${unicodeFts}"`,
  });

  // Starvation check on getCandidateChunksForSearch fallback SQL ordering
  const starveStore = createStudyChatSqlStore({ sql: makeInMemorySqlAdapter(), supportsFts5: false });
  const oldTarget = {
    id: 'old-quant',
    title: 'Old Quant Thread',
    role: 'worker',
    subject: 'Quant',
    updatedAt: '2025-01-01T00:00:00Z',
    nodes: [{ id: 'oq-u1', parentId: null, role: 'user', text: 'Alligation shortcut formula' }],
  };
  const recentNoise = Array.from({ length: 25 }, (_, i) => ({
    id: `noise-ga-${i}`,
    title: `Recent GA ${i}`,
    role: 'worker',
    subject: 'GA',
    updatedAt: `2026-12-${String(Math.min(28, i + 1)).padStart(2, '0')}T12:00:00Z`,
    nodes: [{ id: `n-${i}`, parentId: null, role: 'user', text: `RBI news update ${i}` }],
  }));
  starveStore.upsertThreads([oldTarget, ...recentNoise]);
  const starvedRes = starveStore.getCandidateChunksForSearch({
    query: 'Alligation',
    subject: 'Quant',
    fallbackLimit: 20,
  });
  probes.push({
    id: 'ST-04',
    module: 'study-chats',
    category: 'invariant',
    severity: 'P2',
    title: 'getCandidateChunksForSearch applies LIMIT fallbackLimit globally BEFORE subject/archive filtering (starves older matching threads)',
    triggered: starvedRes.chunks.length === 0,
    evidence: `subject="Quant", totalNoise=25, fallbackLimit=20 -> returnedChunks=${starvedRes.chunks.length}`,
  });

  const tzEmptySearch = await searchStudyChatsHybrid({
    query: '',
    chunks: [
      { chunkId: 'c1', threadId: 't-older', title: 'Older Instant (04:30Z)', subject: 'GA', updatedAt: '2026-12-27T10:00:00+05:30', pinned: false, bodyText: 'a' },
      { chunkId: 'c2', threadId: 't-newer', title: 'Newer Instant (08:00Z)', subject: 'GA', updatedAt: '2026-12-27T08:00:00Z', pinned: false, bodyText: 'b' },
    ],
  });
  probes.push({
    id: 'ST-05',
    module: 'study-chats',
    category: 'invariant',
    severity: 'P2',
    title: 'searchStudyChatsHybrid empty-query sort uses string localeCompare for updatedAt (wrong across timezone offsets)',
    triggered: tzEmptySearch.hits[0]?.threadId === 't-older',
    evidence: `firstHit="${tzEmptySearch.hits[0]?.threadId}" (04:30Z beat 08:00Z)`,
  });

  const ftsInj = buildFts5MatchQuery('rbi"; DROP TABLE study_chats; -- OR NEAR/5');
  const vecOk = decodeFloat32VecBlob(encodeFloat32VecBlob([0.25, -0.5, 0.75]));
  const mvccSnap = starveStore.beginSearchSnapshot();
  probes.push({
    id: 'ST-06',
    module: 'study-chats',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: buildFts5MatchQuery strips quotes/SQL punctuation, valid Float32 vec round-trips, MVCC snapshot opens cleanly',
    triggered: !(ftsInj.includes('"rbi"*') && !ftsInj.includes(';') && vecOk?.length === 3 && Boolean(mvccSnap)),
    evidence: `fts="${ftsInj}", vecLen=${vecOk?.length ?? 0}, hasSnapshot=${Boolean(mvccSnap)}`,
  });

  // --- domain-packs ---
  const ssrfCases = [
    validateApiBaseUrl('https://[::ffff:127.0.0.1]/api'),
    validateApiBaseUrl('https://[::ffff:169.254.169.254]/latest'),
    validateApiBaseUrl('https://[::]/api'),
    validateApiBaseUrl('https://100.64.0.1/api'),
    validateApiBaseUrl('https://user:pass@api.github.com/'),
  ];
  const ssrfBypassed = ssrfCases.filter((r) => r.ok).map((r) => r.url);
  probes.push({
    id: 'DP-01',
    module: 'domain-packs',
    category: 'security',
    severity: 'P1',
    title: 'validateApiBaseUrl SSRF guard allows IPv4-mapped IPv6 loopback/metadata, ::, CGNAT 100.64.0.0/10, and URL credentials',
    triggered: ssrfBypassed.length > 0,
    evidence: `acceptedUrls=${JSON.stringify(ssrfBypassed)}`,
  });

  const feb30 = validateDomainPackCandidate({
    id: 'date-edge',
    name: 'Date Edge',
    workspaceSlots: [{ id: 's1', label: 'Slot 1' }],
    milestones: [{ id: 'm1', label: 'Impossible Date', targetDateIso: '2027-02-30' }],
  });
  probes.push({
    id: 'DP-02',
    module: 'domain-packs',
    category: 'boundary',
    severity: 'P2',
    title: 'validateDomainPackCandidate accepts impossible calendar date 2027-02-30 due to V8 Date.parse rollover',
    triggered: feb30.ok === true,
    evidence: `ok=${feb30.ok}, parsedTarget="${feb30.pack?.milestones[0]?.targetDateIso ?? ''}"`,
  });

  const mergedDup = mergeDomainPacksRegistry([
    { id: 'my-custom', name: 'First Copy', workspaceSlots: [{ id: 'a', label: 'A' }] },
    { id: 'my-custom', name: 'Second Copy', workspaceSlots: [{ id: 'a', label: 'A' }] },
  ]);
  const dupCount = mergedDup.packs.filter((p) => p.id === 'my-custom').length;
  probes.push({
    id: 'DP-03',
    module: 'domain-packs',
    category: 'invariant',
    severity: 'P2',
    title: 'mergeDomainPacksRegistry does not deduplicate custom packs sharing the same ID',
    triggered: dupCount > 1,
    evidence: `entriesWithId("my-custom")=${dupCount}`,
  });

  const badMdPack = parseDomainPackFromMarkdown([
    '---',
    'schema: aikb-domain-pack/v1',
    'id: bad-rtn-pack',
    'name: Bad Routine Pack',
    'gmailAlertKeywords: [not-valid-json',
    'slots:',
    '  - id: primary',
    '    label: Primary',
    '---',
    '## Routine Templates (JSON)',
    '```json',
    '{ broken json',
    '```',
  ].join('\n'));
  probes.push({
    id: 'DP-04',
    module: 'domain-packs',
    category: 'error-handling',
    severity: 'P2',
    title: 'parseDomainPackFromMarkdown silently swallows malformed YAML array & Routine Templates JSON in empty catch {} blocks',
    triggered: badMdPack.ok === true && (badMdPack.pack?.workflows.routineTemplates.length ?? 0) === 0,
    evidence: `ok=${badMdPack.ok}, routineTemplates=${badMdPack.pack?.workflows.routineTemplates.length ?? -1}, keywords=${JSON.stringify(badMdPack.pack?.gmailAlertKeywords ?? [])}`,
  });

  const wrongSchemaPack = parseDomainPackFromJson(
    JSON.stringify({
      schema: 'unrelated-app/v99',
      id: 'foreign-pack',
      name: 'Foreign Pack',
      workspaceSlots: [{ id: 'main', label: 'Main' }],
    })
  );
  probes.push({
    id: 'DP-05',
    module: 'domain-packs',
    category: 'contract',
    severity: 'P2',
    title: 'parseDomainPackFromJson ignores mismatched schema identifier ("unrelated-app/v99")',
    triggered: wrongSchemaPack.ok === true,
    evidence: `ok=${wrongSchemaPack.ok}, id="${wrongSchemaPack.pack?.id ?? ''}"`,
  });

  const medicalCode = isCodeDomainPack('medical-coding-2027');
  probes.push({
    id: 'DP-06',
    module: 'domain-packs',
    category: 'invariant',
    severity: 'P2',
    title: 'isCodeDomainPack substring-matches "medical-coding-2027" as a Code pack (disabling Study Studio & Audio Coach)',
    triggered: medicalCode,
    evidence: `isCode("medical-coding-2027")=${medicalCode}, isCode("software-qa-study")=${isCodeDomainPack('software-qa-study')}`,
  });

  const pubBind = serializePublicConnectorBinding({ slotId: 'code', provider: 'github', token: 'ghp_supersecret1234567890' });
  const badBranch = validateRepoConnectorInput('code', { repoSlug: 'org/../evil', targetBranch: '--upload-pack=sh' });
  const roundTripMd = parseDomainPackFromMarkdown(serializeDomainPackToMarkdown(getBuiltInDomainPack('sbi-po-2027')));
  probes.push({
    id: 'DP-07',
    module: 'domain-packs',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: serializePublicConnectorBinding masks tokens, validateRepoConnectorInput blocks traversal/flags, MD round-trip preserves built-in pack',
    triggered: !(!('token' in pubBind) && pubBind.maskedToken.includes('••••') && !badBranch.ok && roundTripMd.ok),
    evidence: `rawTokenLeaked=${'token' in pubBind}, masked="${pubBind.maskedToken}", badBranchBlocked=${!badBranch.ok}, mdRoundTripOk=${roundTripMd.ok}`,
  });

  // --- packs-core ---
  const mEmpty = resolvePackManifestById('');
  const origNs = mEmpty.memory.namespace;
  const origCmdLen = mEmpty.slashCommands.length;
  mEmpty.slashCommands.push('/mutated');
  mEmpty.memory.namespace = 'corrupted';
  const mEmptyAgain = resolvePackManifestById('');
  const singletonMutated = mEmptyAgain.memory.namespace === 'corrupted' || mEmptyAgain.slashCommands.includes('/mutated');
  // restore so subsequent tests are clean
  mEmpty.memory.namespace = origNs;
  mEmpty.slashCommands.length = origCmdLen;
  probes.push({
    id: 'PK-01',
    module: 'packs-core',
    category: 'invariant',
    severity: 'P2',
    title: 'resolvePackManifestById("") returns mutable global STUDY_MANIFEST singleton (caller mutation poisons all future calls)',
    triggered: singletonMutated,
    evidence: `singletonMutated=${singletonMutated}`,
  });

  const pcSwe = resolvePackManifestById('swe');
  const dpSwe = isCodeDomainPack('swe');
  const pcCode = resolvePackManifestById('software-engineering');
  const dpScope = getPackFunctionScope('software-engineering');
  probes.push({
    id: 'PK-02',
    module: 'packs-core',
    category: 'contract',
    severity: 'P2',
    title: 'packs-core diverges from domain-packs on "swe" classification and nav labels ("Repos"/"History" vs "Docs"/"Risk Log")',
    triggered: (pcSwe.profile === 'code') !== dpSwe || pcCode.capabilities.navPacksLabel !== dpScope.navPacksLabel,
    evidence: `swe: packs-core="${pcSwe.profile}" vs domain-packs=${dpSwe}; navPacksLabel: "${pcCode.capabilities.navPacksLabel}" vs "${dpScope.navPacksLabel}"`,
  });

  // --- browser-keys ---
  let injectedUrl = '';
  let injectedBlocked = false;
  try {
    injectedUrl = buildBrowserGeminiUrl('gemini-3.5-flash-lite', 'generateContent?evil=1&redirect=x#', 'AIzaTest123456789');
  } catch {
    injectedBlocked = true;
  }
  let emptyKeyUrl = '';
  let emptyKeyBlocked = false;
  try {
    emptyKeyUrl = buildBrowserGeminiUrl('gemini-3.5-flash-lite', 'generateContent', '');
  } catch {
    emptyKeyBlocked = true;
  }
  probes.push({
    id: 'BK-01',
    module: 'browser-keys',
    category: 'security',
    severity: 'P1',
    title: 'buildBrowserGeminiUrl interpolates unencoded `method` directly into URL path/query and permits empty apiKey',
    triggered: (!injectedBlocked && injectedUrl.includes('?evil=1&redirect=x#')) || (!emptyKeyBlocked && emptyKeyUrl.endsWith('?key=')),
    evidence: `injectedBlocked=${injectedBlocked}, emptyKeyBlocked=${emptyKeyBlocked}, injectedUrl="${injectedUrl}", emptyKeyEndsWithQuery=${!emptyKeyBlocked && emptyKeyUrl.endsWith('?key=')}`,
  });

  const badKeys = parseBrowserApiKeys('TODO, sk-openai-fake, undefined');
  const shortMasked = maskApiKey('123456');
  const wsUrl = buildBrowserLiveWsUrl('AIzaDemoKey');
  probes.push({
    id: 'BK-02',
    module: 'browser-keys',
    category: 'security',
    severity: 'P2',
    title: 'parseBrowserApiKeys accepts placeholder/non-Gemini tokens and maskApiKey exposes 5/6 chars of short keys',
    triggered: badKeys.length === 3 || shortMasked.replace('…', '').length >= 5,
    evidence: `acceptedBadKeys=${JSON.stringify(badKeys)}, mask("123456")="${shortMasked}", wsHasKeyParam=${wsUrl.includes('?key=')}`,
  });

  const cleanText = extractNonThoughtText([{ thought: true, text: 'secret reasoning' }, { text: 'Final answer' }, null]);
  probes.push({
    id: 'BK-03',
    module: 'browser-keys',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: extractNonThoughtText strips thought parts and safely skips null elements',
    triggered: cleanText !== 'Final answer',
    evidence: `extracted="${cleanText}"`,
  });

  // --- b2-urls ---
  const jsOffloaded = isOffloadedBundleUrl('javascript://evil/_ai_bundles/cold/x.js');
  const jsPackUrls = buildPackFetchUrls('javascript:alert(1)');
  const querySpoofOffloaded = isOffloadedBundleUrl('https://evil.example/?ref=/_ai_bundles/cold/x.md');
  probes.push({
    id: 'B2-01',
    module: 'b2-urls',
    category: 'security',
    severity: 'P1',
    title: 'isOffloadedBundleUrl & buildPackFetchUrls lack URL scheme allowlist (accept javascript: URLs and query-string spoofing)',
    triggered: jsOffloaded || jsPackUrls.includes('javascript:alert(1)') || querySpoofOffloaded,
    evidence: `jsOffloaded=${jsOffloaded}, jsPackUrls=${JSON.stringify(jsPackUrls)}, querySpoof=${querySpoofOffloaded}`,
  });

  const traversalAudio = resolveAudioTrackUrl(
    { storage: 'b2', rel_path: '../../private/secret.mp3' },
    { b2BaseUrl: 'https://b2.example.com' }
  );
  const protoRelFallback = resolveAudioFallbackUrl({ b2_url: 'javascript:alert(1)' }, 'https://cdn.example/a.mp3');
  probes.push({
    id: 'B2-02',
    module: 'b2-urls',
    category: 'security',
    severity: 'P2',
    title: 'resolveAudioTrackUrl / resolveAudioFallbackUrl allow path traversal in rel_path and unvalidated b2_url schemes',
    triggered: traversalAudio.includes('..') || protoRelFallback.startsWith('javascript:'),
    evidence: `traversalAudio="${traversalAudio}", fallback="${protoRelFallback}"`,
  });

  probes.push({
    id: 'B2-03',
    module: 'b2-urls',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: isLocalHostname accurately matches loopback hostnames and rejects external lookalikes',
    triggered: !(isLocalHostname('localhost') && isLocalHostname('[::1]') && !isLocalHostname('localhost.evil.com')),
    evidence: `localhost=${isLocalHostname('localhost')}, [::1]=${isLocalHostname('[::1]')}, spoof=${isLocalHostname('localhost.evil.com')}`,
  });

  // --- calc-core ---
  const clampedZero = clampCalcSettings({ numbersPerQuestion: 0, digitsPerNumber: 0, questionsPerSession: 0, flashSpeedMs: Number.NaN });
  const primeDivQ = generateChainQuestion({ operations: ['/'], numbersPerQuestion: 4, digitsPerNumber: 1, maxMultiplier: 5 }, createSeededRng(7));
  const trivialDivSteps = primeDivQ.steps.filter((s: GenericRecord) => s.op === '/' && s.value === 1).length;
  probes.push({
    id: 'CC-01',
    module: 'calc-core',
    category: 'boundary',
    severity: 'P2',
    title: 'clampCalcSettings replaces explicit 0 with defaults (via `||`) and division-only chains emit trivial "÷ 1" steps on primes',
    triggered: clampedZero.numbersPerQuestion === 12 || clampedZero.digitsPerNumber === 2 || trivialDivSteps > 0,
    evidence: `clamped(0)->nums=${clampedZero.numbersPerQuestion},digits=${clampedZero.digitsPerNumber},qs=${clampedZero.questionsPerSession}; trivialDiv1Steps=${trivialDivSteps} in "${primeDivQ.prompt}"`,
  });

  const evalPlus = evaluateCalcAnswer('+42', 42);
  const evalComma = evaluateCalcAnswer('1,200', 1200);
  const summaryBad = summarizeCalcSession([{ isCorrect: true, elapsedSec: 'abc', opsUsed: ['+'] }]);
  const storeBad = normalizeCalcStore({ stats: { sessions: 'oops', bestStreak: 'bad', bestAccuracy: 'bad' } });
  probes.push({
    id: 'CC-02',
    module: 'calc-core',
    category: 'boundary',
    severity: 'P2',
    title: 'evaluateCalcAnswer rejects "+42"/"1,200" and summarizeCalcSession/normalizeCalcStore propagate NaN on non-numeric strings',
    triggered: !evalPlus.isValid || !evalComma.isValid || Number.isNaN(summaryBad.totalSec) || Number.isNaN(storeBad.stats.sessions),
    evidence: `eval("+42").valid=${evalPlus.isValid}, eval("1,200").valid=${evalComma.isValid}, totalSec=${String(summaryBad.totalSec)}, sessions=${String(storeBad.stats.sessions)}`,
  });

  const rng0 = createSeededRng(0);
  const rng1 = createSeededRng(1);
  const seedAlias = rng0() === rng1() && rng0() === rng1();
  let allNonNeg = true;
  const checkRng = createSeededRng(99);
  for (let i = 0; i < 50; i += 1) {
    const q = generateChainQuestion({ operations: ['+', '-'], allowNegative: false, numbersPerQuestion: 8 }, checkRng);
    if (q.steps.some((s: GenericRecord) => Number(s.runningTotal) < 0)) allNonNeg = false;
  }
  probes.push({
    id: 'CC-03',
    module: 'calc-core',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: generateChainQuestion preserves non-negative invariant across 50 seeded trials (note seed 0 aliases seed 1)',
    triggered: !allNonNeg,
    evidence: `allNonNeg50=${allNonNeg}, seed0AliasesSeed1=${seedAlias}`,
  });

  // --- studio (barrel) & make-studio (barrel) ---
  probes.push({
    id: 'SI-01',
    module: 'studio (barrel)',
    category: 'architecture',
    severity: 'P2',
    title: 'src/research/studio/index.ts omits packs-core.ts exports from the studio barrel',
    triggered: barrelAudit.missingFromStudioIndex.length > 0,
    evidence: `missingCount=${barrelAudit.missingFromStudioIndex.length}: ${JSON.stringify(barrelAudit.missingFromStudioIndex.slice(0, 8))}`,
  });

  probes.push({
    id: 'MS-01',
    module: 'make-studio',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: make-studio.ts re-exports 100% of structured-formats.ts runtime symbols',
    triggered: barrelAudit.missingFromMakeStudio.length > 0,
    evidence: `missingFromMakeStudio=${barrelAudit.missingFromMakeStudio.length}`,
  });

  // --- structured-formats ---
  const formulaCsv = sheetToCsv({
    title: 'Export',
    columns: ['=CMD|\' /C calc\'!A0', 'Safe'],
    rows: [['+HYPERLINK("https://evil.test")', '@SUM(1+1)']],
  });
  probes.push({
    id: 'SF-01',
    module: 'structured-formats',
    category: 'security',
    severity: 'P1',
    title: 'sheetToCsv exports unescaped CSV formula-injection payloads (=, +, -, @ prefixes) in headers and cells',
    triggered: /(?:^|[,\n])"?[=+\-@\t\r]/.test(formulaCsv),
    evidence: `csv="${formulaCsv.replace(/\n/g, '\\n')}"`,
  });

  const divZeroMask = evaluateSheetFormulas({
    title: 'ErrMask',
    columns: ['A', 'B', 'C', 'D'],
    rows: [
      ['=1/0', '=SUM(A2:A2)', '=A2+10', '=D2'],
      ['=C2', '=B3', '=B2', '=D3+1'],
    ],
  });
  probes.push({
    id: 'SF-02',
    module: 'structured-formats',
    category: 'invariant',
    severity: 'P1',
    title: 'evaluateSheetFormulas silently coerces #DIV/0! and #CYCLE! errors to 0 inside cell refs/SUM/arithmetic (defeating cycle detection)',
    triggered:
      divZeroMask.evaluatedRows[0][0] === '#DIV/0!' &&
      (divZeroMask.evaluatedRows[0][1] === 0 ||
        divZeroMask.evaluatedRows[0][2] === 10 ||
        divZeroMask.evaluatedRows[0][3] === 0),
    evidence: `A2="${String(divZeroMask.evaluatedRows[0][0])}", SUM(A2:A2)=${String(divZeroMask.evaluatedRows[0][1])}, A2+10=${String(divZeroMask.evaluatedRows[0][2])}, selfCycle(=D2)=${String(divZeroMask.evaluatedRows[0][3])}, indirectCycle(=B3)=${String(divZeroMask.evaluatedRows[1][1])}`,
  });

  const fabricatedSheet = parseSheetData('totally blank or invalid prose with no table or csv', 'Empty Sheet');
  probes.push({
    id: 'SF-03',
    module: 'structured-formats',
    category: 'contract',
    severity: 'P2',
    title: 'parseSheetData silently fabricates fake placeholder rows (Metric A: 100/125, Metric B: 80/95) for non-tabular input',
    triggered: fabricatedSheet.rows.length === 3 && String(fabricatedSheet.rows[0][0]) === 'Metric A',
    evidence: `input="totally blank or invalid prose..." -> rows=${JSON.stringify(fabricatedSheet.rows)}`,
  });

  const dashFmt = parseDashboardData(
    JSON.stringify({
      title: 'Revenue',
      charts: [{ title: 'Sales', type: 'bar', labels: ['Q1', 'Q2'], values: ['$1,250', '42%'] }],
    })
  );
  probes.push({
    id: 'SF-04',
    module: 'structured-formats',
    category: 'boundary',
    severity: 'P2',
    title: 'parseDashboardData coerces formatted numeric strings ("$1,250", "42%") to 0 in chart values',
    triggered: dashFmt.charts[0]?.values[0] === 0 && dashFmt.charts[0]?.values[1] === 0,
    evidence: `values=["$1,250","42%"] -> ${JSON.stringify(dashFmt.charts[0]?.values ?? [])}`,
  });

  const c1 = addDeliverableComment([], { text: 'First', nowIso: '2026-12-27T00:00:00Z' });
  const c2 = addDeliverableComment(c1.comments, { text: 'Second', nowIso: '2026-12-27T00:00:00Z' });
  const afterDel = deleteDeliverableComment(c2.comments, c1.entry?.id || '');
  const c3 = addDeliverableComment(afterDel, { text: 'Third', nowIso: '2026-12-27T00:00:00Z' });
  const idCollision = c3.entry?.id === c2.entry?.id;
  probes.push({
    id: 'SF-05',
    module: 'structured-formats',
    category: 'invariant',
    severity: 'P2',
    title: 'addDeliverableComment can generate colliding comment IDs after delete+add within same millisecond (length+1 suffix)',
    triggered: idCollision || c3.comments.length < 2,
    evidence: `c2.id="${c2.entry?.id}", c3.id="${c3.entry?.id}", countAfterAdd=${c3.comments.length}`,
  });

  const topArrProse = parseSlideDeck('Intro text\n[{"title":"S1","bullets":["A"]}]\nOutro text');
  probes.push({
    id: 'SF-06',
    module: 'structured-formats',
    category: 'contract',
    severity: 'P2',
    title: 'extractJsonObjectOrArray ignores top-level JSON arrays embedded in prose (fallback only scans { ... })',
    triggered: topArrProse.slides[0]?.title !== 'S1',
    evidence: `proseArrayTitle="${topArrProse.slides[0]?.title}"`,
  });

  const goodEval = evaluateSheetFormulas({
    title: 'Calc',
    columns: ['Item', 'Val'],
    rows: [
      ['A', 10],
      ['B', 20],
      ['Sum', '=SUM(B2:B3)'],
      ['Avg', '=AVG(B2:B3)'],
      ['Round', '=ROUND(1.2345, 2)'],
    ],
  });
  probes.push({
    id: 'SF-07',
    module: 'structured-formats',
    category: 'positive-check',
    severity: 'P3',
    title: 'Positive check: evaluateSheetFormulas computes SUM/AVG/ROUND accurately and column index/letter round-trips',
    triggered: !(
      goodEval.evaluatedRows[2][1] === 30 &&
      goodEval.evaluatedRows[3][1] === 15 &&
      goodEval.evaluatedRows[4][1] === 1.23 &&
      columnLettersToIndex(columnIndexToLetters(27)) === 27
    ),
    evidence: `sum=${String(goodEval.evaluatedRows[2][1])}, avg=${String(goodEval.evaluatedRows[3][1])}, round=${String(goodEval.evaluatedRows[4][1])}, col27="${columnIndexToLetters(27)}"`,
  });

  return probes;
}

// ---------------------------------------------------------------------------
// 4. Live Gemini API TRL-1 Trials (6 trials across all 10 modules)
// ---------------------------------------------------------------------------

async function runLiveTrials(
  ai: GoogleGenAI,
  metrics: FileMetrics[],
  benchmarks: BenchEntry[],
  probes: ProbeResult[]
): Promise<Phase10TrialSummary> {
  // Trial 1: studio-core Daily Brief parsing + quiz eval + Twin Drill arithmetic verification
  console.log('  [Trial 1/6] studio-core: Live Daily Brief & Twin Drill round-trip...');
  const t1Call = await callGemini(ai, {
    label: 'trial1_daily_brief_twin_drill',
    model: FAST_MODEL,
    thinkingLevel: 'minimal',
    systemInstruction:
      'Generate a single valid Markdown Daily Practice Brief strictly matching the requested headings. Do not add extra prose or code fences.',
    input: [
      'Produce this exact structure for a Quant profit-and-loss problem (CP=400, markup 25%, discount 10%):',
      '# Daily Practice Brief (2026-12-27)',
      '## 1. Practice Drills',
      '### Drill 1: Profit & Discount Factor',
      '<1-sentence problem asking for final profit percentage>',
      '- (A) <wrong %>',
      '- (B) <correct %>',
      '- (C) <wrong %>',
      '- (D) <wrong %>',
      '## 3. Solutions',
      '### Drill 1: (B)',
      '- **Answer:** (B)',
      '- **5-Second Trigger:** <1-line factor formula>',
      '- **Trap (C):** <1-line common mistake>',
    ].join('\n'),
  });
  const t1Brief = parseDailyBriefMarkdown(t1Call.text);
  const t1Item = t1Brief.items[0];
  const t1Eval = t1Item ? evaluateQuizAttempt(t1Brief.items, { [t1Item.id]: t1Item.correctKey || 'B' }, { [t1Item.id]: 32 }) : null;
  const t1TwinCheck = verifyTwinDrillAnswer({ expression: '(1.25 * 0.9 - 1) * 100', claimedAnswer: '12.5' });
  const trial1DailyBrief: GenericRecord = {
    ok: Boolean(t1Call.record.ok && t1Item && t1Item.options.length >= 2 && t1Item.correctKey === 'B' && t1TwinCheck.verified),
    parsedDate: t1Brief.date,
    itemCount: t1Brief.items.length,
    optionCount: t1Item?.options.length ?? 0,
    correctKey: t1Item?.correctKey ?? '',
    hasTrigger: Boolean(t1Item?.trigger),
    hasDistractorBug: Boolean(t1Item?.distractorBugs && Object.keys(t1Item.distractorBugs).length > 0),
    quizAccuracyPct: t1Eval?.accuracyPct ?? 0,
    twinDrillVerified: t1TwinCheck.verified,
    twinDrillComputed: t1TwinCheck.computed ?? null,
  };

  // Trial 2: study-chats Organization + Chunking + Hybrid BM25F Retrieval
  console.log('  [Trial 2/6] study-chats: Live study chat classification & BM25F retrieval...');
  const t2Call = await callGemini(ai, {
    label: 'trial2_study_chat_classify',
    model: FAST_MODEL,
    thinkingLevel: 'minimal',
    input:
      'Write a 2-sentence study answer about RBI Repo Rate vs SDF corridor floor, and end with exactly one tag: [TRACK | Subject: GA | Topic: Monetary Policy | Error: Recall | Action: Revise SDF floor rule | Conf: High]',
  });
  const t2Thread = {
    id: 'live-ga-1',
    title: 'RBI Policy Corridor Revision',
    role: 'worker',
    updatedAt: '2026-12-27T17:30:00Z',
    nodes: [
      { id: 'u1', parentId: null, activeChildId: 'm1', role: 'user', text: 'Explain RBI Repo Rate and SDF corridor floor.' },
      { id: 'm1', parentId: 'u1', activeChildId: null, role: 'model', text: t2Call.text || 'SDF acts as the floor below Repo Rate.' },
    ],
  };
  const t2Org = inferStudyChatOrganization(t2Thread);
  const t2NormOrg = normalizeChatOrganization({}, t2Thread);
  const t2Chunks = chunkStudyThreadForSearch(t2Thread, { org: t2NormOrg });
  const t2Distractor = chunkStudyThreadForSearch(
    makeSampleThread('live-quant-distractor', 2, 'Quant'),
    { org: { subject: 'Quant', folder: 'Ratio', tags: ['math'] } }
  );
  const t2Search = await searchStudyChatsHybrid({
    query: 'SDF corridor floor Repo Rate',
    chunks: [...t2Chunks, ...t2Distractor],
    topK: 3,
  });
  const t2Fts = buildFts5MatchQuery('SDF corridor floor Repo Rate');
  const trial2StudyChats: GenericRecord = {
    ok: Boolean(t2Call.record.ok && t2Org.subject === 'GA' && t2Search.hits[0]?.threadId === 'live-ga-1' && t2Fts.length > 0),
    inferredOrg: t2Org,
    chunkCount: t2Chunks.length,
    ftsQuery: t2Fts,
    topHitThreadId: t2Search.hits[0]?.threadId ?? '',
    topHitScore: t2Search.hits[0]?.score ?? 0,
    snippetPreview: buildStudyChatSnippet(t2Chunks[0]?.bodyText || '', 'SDF corridor', 120),
  };

  // Trial 3: domain-packs + packs-core JSON -> Markdown round-trip
  console.log('  [Trial 3/6] domain-packs & packs-core: Live Domain Pack codec round-trip...');
  const t3Call = await callGemini(ai, {
    label: 'trial3_domain_pack_codec',
    model: FAST_MODEL,
    thinkingLevel: 'minimal',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        tagline: { type: 'string' },
        workspaceSlots: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              shortLabel: { type: 'string' },
              accent: { type: 'string' },
              description: { type: 'string' },
              keywords: { type: 'array', items: { type: 'string' } },
            },
            required: ['id', 'label', 'shortLabel', 'accent'],
          },
        },
        milestones: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              targetDateIso: { type: 'string' },
            },
            required: ['id', 'label', 'targetDateIso'],
          },
        },
      },
      required: ['id', 'name', 'tagline', 'workspaceSlots', 'milestones'],
    },
    input:
      'Generate a compact study Domain Pack JSON for "UPSC Prelims 2027" with id "upsc-prelims-2027", 2 workspaceSlots ("polity" and "economy", hex accents like "#3b82f6"), and 1 milestone with targetDateIso "2027-05-23".',
  });
  const t3ParsedJson = parseDomainPackFromJson(t3Call.text);
  const t3Md = t3ParsedJson.ok && t3ParsedJson.pack ? serializeDomainPackToMarkdown(t3ParsedJson.pack) : '';
  const t3ParsedMd = t3Md ? parseDomainPackFromMarkdown(t3Md) : { ok: false, errors: ['no md'], pack: null };
  const t3Manifest = t3ParsedMd.pack ? resolvePackManifestById(t3ParsedMd.pack.id) : null;
  const trial3DomainPacks: GenericRecord = {
    ok: Boolean(t3Call.record.ok && t3ParsedJson.ok && t3ParsedMd.ok && t3Manifest?.profile === 'study'),
    jsonOk: t3ParsedJson.ok,
    mdRoundTripOk: t3ParsedMd.ok,
    slotCount: t3ParsedMd.pack?.workspaceSlots.length ?? 0,
    milestoneDays: t3ParsedMd.pack?.milestones[0] ? computeMilestoneDays(t3ParsedMd.pack.milestones[0].targetDateIso, Date.parse('2026-12-27T00:00:00Z')) : -1,
    isCodePack: t3ParsedMd.pack ? isCodeDomainPack(t3ParsedMd.pack) : null,
    manifestProfile: t3Manifest?.profile ?? '',
    dupPackId: t3ParsedMd.pack ? duplicateDomainPack(t3ParsedMd.pack, [t3ParsedMd.pack]).id : '',
    errors: [...(t3ParsedJson.errors || []), ...(t3ParsedMd.errors || [])],
  };

  // Trial 4: calc-core live mental-math solver + session evaluator
  console.log('  [Trial 4/6] calc-core: Live mental arithmetic accuracy & session summary...');
  const calcRng = createSeededRng(20261227);
  const qChain = generateChainQuestion({ operations: ['+', '-'], numbersPerQuestion: 5, digitsPerNumber: 2, allowNegative: false }, calcRng);
  const qDi = generateDiPercentQuestion(calcRng);
  const qPow = generatePowersSprintQuestion(calcRng);
  const t4Call = await callGemini(ai, {
    label: 'trial4_calc_core_solve',
    model: FAST_MODEL,
    thinkingLevel: 'minimal',
    schema: {
      type: 'object',
      properties: {
        a1: { type: 'integer' },
        a2: { type: 'integer' },
        a3: { type: 'integer' },
      },
      required: ['a1', 'a2', 'a3'],
    },
    input: [
      'Solve strictly left-to-right (no BODMAS) for Q1, and exact integer answers for Q2 and Q3:',
      `Q1: ${qChain.prompt}`,
      `Q2: ${qDi.prompt}`,
      `Q3: ${qPow.prompt}`,
    ].join('\n'),
  });
  const t4Json = parseJsonSafe(t4Call.text);
  const t4Obj = t4Json.ok ? asRecord(t4Json.value) : null;
  const e1 = evaluateCalcAnswer(t4Obj?.a1, qChain.answer);
  const e2 = evaluateCalcAnswer(t4Obj?.a2, qDi.answer);
  const e3 = evaluateCalcAnswer(t4Obj?.a3, qPow.answer);
  const t4Summary = summarizeCalcSession(
    [
      { isCorrect: e1.isCorrect, elapsedSec: 1.1, opsUsed: qChain.opsUsed },
      { isCorrect: e2.isCorrect, elapsedSec: 1.4, opsUsed: qDi.opsUsed },
      { isCorrect: e3.isCorrect, elapsedSec: 0.9, opsUsed: qPow.opsUsed },
    ],
    { presetId: 'di-percent', mode: 'chain' }
  );
  const t4Store = updateCalcStoreAfterSession(null, t4Summary);
  const t4Track = formatCalcTrackLog(t4Summary);
  const trial4CalcCore: GenericRecord = {
    ok: Boolean(t4Call.record.ok && e1.isValid && e2.isValid && e3.isValid),
    prompts: [qChain.prompt, qDi.prompt, qPow.prompt],
    expected: [qChain.answer, qDi.answer, qPow.answer],
    modelAnswers: [t4Obj?.a1 ?? null, t4Obj?.a2 ?? null, t4Obj?.a3 ?? null],
    correctFlags: [e1.isCorrect, e2.isCorrect, e3.isCorrect],
    accuracyPct: t4Summary.accuracyPct,
    storeSessions: t4Store.stats.sessions,
    trackLogPreview: t4Track.slice(0, 140),
  };

  // Trial 5: make-studio/structured-formats live sheet formulas + slides + block anchors
  console.log('  [Trial 5/6] structured-formats: Live Sheet formula & Slide deck round-trip...');
  const t5Call = await callGemini(ai, {
    label: 'trial5_structured_formats',
    model: FAST_MODEL,
    thinkingLevel: 'minimal',
    schema: {
      type: 'object',
      properties: {
        sheet: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            columns: { type: 'array', items: { type: 'string' } },
            rows: {
              type: 'array',
              items: {
                type: 'array',
                items: { type: 'string' },
              },
            },
          },
          required: ['title', 'columns', 'rows'],
        },
        slides: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'bullets'],
          },
        },
      },
      required: ['sheet', 'slides'],
    },
    input:
      'Emit a compact JSON containing (1) sheet titled "Mock Scores" with columns ["Section","Test1","Test2","Total"], 2 data rows ("Quant","30","35","=SUM(B2:C2)" and "GA","20","25","=SUM(B3:C3)"), and 1 summary row ("Average","=AVG(B2:B3)","=AVG(C2:C3)","=SUM(D2:D3)"); and (2) slides with 2 concise slides.',
  });
  const t5Json = parseJsonSafe(t5Call.text);
  const t5Obj = t5Json.ok ? asRecord(t5Json.value) : null;
  const parsedSheet = t5Obj?.sheet ? parseSheetData(JSON.stringify(t5Obj.sheet), 'Mock Scores') : parseSheetData('');
  const evalSheet = evaluateSheetFormulas(parsedSheet);
  const t5Csv = sheetToCsv(evalSheet);
  const t5Deck = t5Obj?.slides ? parseSlideDeck(serializeSlideDeck({ title: 'Mock Review', slides: t5Obj.slides }), 'Mock Review') : parseSlideDeck('');
  const t5Blocks = extractDeliverableBlocks({ type: 'sheet', title: evalSheet.title, content: serializeSheetData(parsedSheet) });
  const t5Comments = normalizeDeliverableComments([{ id: 'c1', anchorId: t5Blocks[0]?.anchorId || 'row-2', text: 'Verify Quant sum' }]);
  const trial5StructuredFormats: GenericRecord = {
    ok: Boolean(
      t5Call.record.ok &&
        evalSheet.evaluatedRows.length >= 3 &&
        Number(evalSheet.evaluatedRows[0]?.[3]) === 65 &&
        Number(evalSheet.evaluatedRows[1]?.[3]) === 45 &&
        Number(evalSheet.evaluatedRows[2]?.[3]) === 110 &&
        t5Deck.slides.length === 2
    ),
    rowTotals: evalSheet.evaluatedRows.map((r) => r[3]),
    avgRow: evalSheet.evaluatedRows[2] ?? [],
    csvPreview: t5Csv.slice(0, 160),
    slideCount: t5Deck.slides.length,
    blockCount: t5Blocks.length,
    commentCount: t5Comments.length,
  };

  // Trial 6: TRL-1 Principle Judge (gemini-helium with transparent fallback to gemini-3.5-flash-lite)
  console.log('  [Trial 6/6] TRL-1 Principle Judge (10 modules)...');
  const triggeredDefects = probes.filter((p) => p.category !== 'positive-check' && p.triggered);
  const judgePayload = {
    phase: 'Phase 10 — Studio Core, Study Chats & Domain Packs',
    trl: 'TRL-1',
    modules: metrics.map((m) => ({
      module: m.module,
      role: m.role,
      loc: m.lines,
      any: m.anyCount,
      catch: { total: m.catchTotal, empty: m.emptyCatch, logged: m.loggedCatch, handled: m.handledCatch, silent: m.silentCatch },
      inboundRefs: m.runtimeInboundRefs,
      inStudioIndex: m.inStudioIndex,
    })),
    keyBenchmarks: benchmarks.slice(0, 12).map((b) => ({ label: b.label, avgUs: b.avgUs })),
    triggeredDefects: triggeredDefects.map((p) => ({ id: p.id, module: p.module, sev: p.severity, title: p.title })),
    liveTrials: {
      t1Ok: trial1DailyBrief.ok,
      t2Ok: trial2StudyChats.ok,
      t3Ok: trial3DomainPacks.ok,
      t4Ok: trial4CalcCore.ok,
      t5Ok: trial5StructuredFormats.ok,
    },
  };

  const judgeSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      overallVerdict: { type: 'string' },
      summary: { type: 'string' },
      modules: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            module: { type: 'string' },
            verdict: { type: 'string' },
            validityScore: { type: 'number' },
            complexityScore: { type: 'number' },
            rationale: { type: 'string' },
            topAction: { type: 'string' },
          },
          required: ['module', 'verdict', 'validityScore', 'complexityScore', 'rationale', 'topAction'],
        },
      },
    },
    required: ['overallVerdict', 'summary', 'modules'],
  };

  const judgePrompt = [
    'Evaluate all 10 Phase 10 modules at TRL-1 (Basic Principles Observed & Reported).',
    'Score validityScore and complexityScore on a 1-10 scale (10 = strongest validity / highest complexity).',
    'Use verdict values strictly from: TRL1_PASS, TRL1_PASS_WITH_FINDINGS, TRL1_NEEDS_HARDENING.',
    'Note: P1 findings MUST result in TRL1_NEEDS_HARDENING for that module.',
    `Telemetry JSON:\n${JSON.stringify(judgePayload)}`,
  ].join('\n');

  let judgeCall = await callGemini(ai, {
    label: 'trial6_trl1_judge_primary',
    model: JUDGE_MODEL,
    thinkingLevel: 'low',
    schema: judgeSchema,
    timeoutMs: JUDGE_PRIMARY_TIMEOUT_MS,
    input: judgePrompt,
  });
  let judgeUsedFallback = false;
  if (!judgeCall.record.ok || !judgeCall.text) {
    judgeUsedFallback = true;
    judgeCall = await callGemini(ai, {
      label: 'trial6_trl1_judge_fallback',
      model: FAST_MODEL,
      thinkingLevel: 'low',
      schema: judgeSchema,
      timeoutMs: CALL_TIMEOUT_MS,
      input: judgePrompt,
    });
  }
  const judgeParsed = parseJsonSafe(judgeCall.text);
  const trial6Judge: GenericRecord = {
    ok: judgeCall.record.ok && judgeParsed.ok,
    modelUsed: judgeCall.record.model,
    usedFallback: judgeUsedFallback,
    latencyMs: judgeCall.record.latencyMs,
    data: judgeParsed.ok ? judgeParsed.value : null,
    parseError: judgeParsed.ok ? '' : judgeParsed.error,
  };

  return {
    trial1DailyBrief,
    trial2StudyChats,
    trial3DomainPacks,
    trial4CalcCore,
    trial5StructuredFormats,
    trial6Judge,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('=== Phase 10 TRL-1 Evaluation Suite: Studio Core, Study Chats & Domain Packs ===\n');

  console.log('[1/4] Collecting static metrics, failure paths, and barrel parity...');
  const { metrics, barrelAudit } = collectStaticMetrics();
  const totalLoc = metrics.reduce((s, m) => s + m.lines, 0);
  const totalBytes = metrics.reduce((s, m) => s + m.bytes, 0);
  const totalAny = metrics.reduce((s, m) => s + m.anyCount, 0);
  const totalCatch = metrics.reduce((s, m) => s + m.catchTotal, 0);
  const totalEmptyCatch = metrics.reduce((s, m) => s + m.emptyCatch, 0);
  const totalSilentCatch = metrics.reduce((s, m) => s + m.silentCatch, 0);
  console.log(
    `      10 modules | ${totalLoc} LOC | ${totalBytes} B | ${totalAny} any | ${totalCatch} catch (${totalEmptyCatch} empty / ${totalSilentCatch} silent)`
  );
  console.log(
    `      Barrels: studio/index=${barrelAudit.studioIndexExports} (missing=${barrelAudit.missingFromStudioIndex.length}), make-studio=${barrelAudit.makeStudioExports} (missing=${barrelAudit.missingFromMakeStudio.length})`
  );

  console.log('\n[2/4] Running empirical microbenchmarks...');
  const benchmarks = runBenchmarks();
  for (const b of benchmarks) {
    console.log(`      ${b.label.padEnd(56)} avg=${String(b.avgUs).padStart(9)} us  (iters=${b.iters})`);
  }

  console.log('\n[3/4] Running deterministic TRL-1 invariant, boundary & security probes...');
  const probes = await runTrl1Probes(barrelAudit);
  const defectProbes = probes.filter((p) => p.category !== 'positive-check');
  const triggeredDefects = defectProbes.filter((p) => p.triggered);
  const posChecks = probes.filter((p) => p.category === 'positive-check');
  const posPassed = posChecks.filter((p) => !p.triggered);
  const sevCounts = {
    P0: triggeredDefects.filter((p) => p.severity === 'P0').length,
    P1: triggeredDefects.filter((p) => p.severity === 'P1').length,
    P2: triggeredDefects.filter((p) => p.severity === 'P2').length,
    P3: triggeredDefects.filter((p) => p.severity === 'P3').length,
  };
  console.log(
    `      Defects triggered: ${triggeredDefects.length}/${defectProbes.length} (P0=${sevCounts.P0}, P1=${sevCounts.P1}, P2=${sevCounts.P2}, P3=${sevCounts.P3}) | Positive checks passed: ${posPassed.length}/${posChecks.length}`
  );
  for (const p of triggeredDefects) {
    console.log(`      [TRIGGERED ${p.severity}] ${p.id} (${p.module}): ${p.title}`);
  }

  console.log('\n[4/4] Running live Gemini API TRL-1 trials...');
  const ai = createGeminiClient();
  const trials = await runLiveTrials(ai, metrics, benchmarks, probes);

  const totalTokens = liveCalls.reduce((s, c) => s + c.totalTokens, 0);
  const totalCostUsd = round6(liveCalls.reduce((s, c) => s + c.estCostUsd, 0));
  const okCalls = liveCalls.filter((c) => c.ok).length;

  const report = {
    phase: 'Phase 10',
    title: 'Studio Core, Study Chats & Domain Packs',
    trl: 'TRL-1',
    generatedAt: new Date().toISOString(),
    totals: {
      modules: metrics.length,
      lines: totalLoc,
      bytes: totalBytes,
      anyCount: totalAny,
      catchTotal: totalCatch,
      emptyCatch: totalEmptyCatch,
      loggedCatch: metrics.reduce((s, m) => s + m.loggedCatch, 0),
      handledCatch: metrics.reduce((s, m) => s + m.handledCatch, 0),
      silentCatch: totalSilentCatch,
      runtimeInboundRefs: metrics.reduce((s, m) => s + m.runtimeInboundRefs, 0),
    },
    barrelAudit,
    metrics,
    benchmarks,
    probeSummary: {
      totalProbes: probes.length,
      defectProbes: defectProbes.length,
      triggeredDefects: triggeredDefects.length,
      positiveChecks: posChecks.length,
      positivePassed: posPassed.length,
      severityCounts: sevCounts,
    },
    probes,
    liveCallSummary: {
      totalCalls: liveCalls.length,
      okCalls,
      totalTokens,
      totalCostUsd,
    },
    liveCalls,
    trials,
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nSaved Phase 10 TRL-1 report to ${REPORT_PATH}`);
  console.log(`Live calls: ${okCalls}/${liveCalls.length} OK | tokens=${totalTokens} | estCost=$${totalCostUsd.toFixed(6)}`);
}

main().catch((err: unknown) => {
  console.error('Phase 10 TRL-1 suite failed:', errMsg(err));
  process.exitCode = 1;
});
