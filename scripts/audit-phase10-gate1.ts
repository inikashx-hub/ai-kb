/**
 * Phase 10 — Gate 1 3-Gate Audit Script (Value, Reach, Bug Triage & Baseline Ablation)
 *
 * Framework: aikb-3gate-audit-v1
 * Model: gemini-3.5-flash-lite (store: false, thinking_level: minimal, 25s hard timeout)
 * Immutability guard: refuses to overwrite benchmarks/phase10-gate1-report.json.
 * Use --retest to write benchmarks/phase10-gate1-retest-report.json with SHA-256 of baseline.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

import {
  formatStudyRichText,
  safeEvalArithmeticExpression,
  scheduleCardSM2,
  parseDailyBriefMarkdown,
  verifyTwinDrillAnswer,
  extractMasteryCardsFromMarkdown,
} from '../src/research/studio/studio-core.js';
import {
  buildFts5MatchQuery,
  chunkStudyThreadForSearch,
  searchStudyChatsHybrid,
  createStudyChatSqlStore,
} from '../src/research/studio/study-chats.js';
import {
  parseDomainPackFromMarkdown,
  validateApiBaseUrl,
  isCodeDomainPack,
} from '../src/research/studio/domain-packs.js';
import { resolvePackManifestById } from '../src/research/studio/packs-core.js';
import { parseBrowserApiKeys, maskApiKey } from '../src/research/studio/browser-keys.js';
import { resolveAudioTrackUrl } from '../_archive/b2-urls.js';
import { evaluateCalcAnswer, clampCalcSettings } from '../src/research/studio/calc-core.js';
import {
  evaluateSheetFormulas,
  sheetToCsv,
  buildCommentGroundedRefinePrompt,
} from '../src/research/studio/make-studio/structured-formats.js';

const ROOT = process.cwd();
const IS_RETEST = process.argv.includes('--retest');
const BASELINE_PATH = path.join(ROOT, 'benchmarks/phase10-gate1-report.json');
const RETEST_PATH = path.join(ROOT, 'benchmarks/phase10-gate1-retest-report.json');
const CORPUS_PATH = path.join(ROOT, 'benchmarks/golden-corpus-phase10.json');

const MODEL_ID = 'gemini-3.5-flash-lite';
const THINKING_LEVEL = 'minimal';
const HARD_TIMEOUT_MS = 25_000;
// gemini-3.5-flash-lite indicative pricing ($/1M tokens): input $0.10, output $0.40
const COST_IN_PER_TOK = 0.10 / 1_000_000;
const COST_OUT_PER_TOK = 0.40 / 1_000_000;

if (!IS_RETEST && fs.existsSync(BASELINE_PATH)) {
  console.error('REFUSED: benchmarks/phase10-gate1-report.json already exists. Re-run with --retest to preserve the immutable Gate-1 baseline.');
  process.exit(2);
}
if (IS_RETEST && !fs.existsSync(BASELINE_PATH)) {
  console.error('REFUSED: --retest requires existing benchmarks/phase10-gate1-report.json.');
  process.exit(2);
}

const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));

// --- Fair ~25-30 LOC boring baselines (no strawmen) ---
function baselineKeywordSearch(query: string, chunks: any[], topK = 2): any[] {
  const stop = new Set(['the', 'and', 'for', 'with', 'aur', 'nahi', 'sirf', 'batao', 'hai', 'kya', 'ya', 'ke', 'baad', 'lagta', 'in', 'of', 'to', 'is']);
  const tokens = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2 && !stop.has(t));
  return chunks
    .map(c => {
      const hay = `${c.title} ${c.subject} ${c.folder} ${(c.tags || []).join(' ')} ${c.bodyText}`.toLowerCase();
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score += 1;
      return { ...c, score };
    })
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

function baselinePlainRefinePrompt(deliverable: any, comments: any[]): string {
  const all = (comments || []).map((c: any, i: number) => `${i + 1}. ${c.anchorLabel}: ${c.text}`).join('\n');
  return `Update this document based on the comments below and return the revised text.\n\nDocument:\n${deliverable.content}\n\nComments:\n${all}`;
}

function makeInMemorySqlAdapter({ failOnChunkInsert = false, seedCorruptThread = false } = {}) {
  const tables = {
    study_chats: new Map<string, any>(),
    study_chat_chunks: new Map<string, any>(),
    study_chat_fts: new Map<string, any>(),
    study_chat_delta_log: [] as any[],
  };
  let insertCount = 0;
  let inTx = false;
  let snapshot: any = null;
  const cloneTables = () => ({
    study_chats: new Map(tables.study_chats),
    study_chat_chunks: new Map(tables.study_chat_chunks),
    study_chat_fts: new Map(tables.study_chat_fts),
    study_chat_delta_log: [...tables.study_chat_delta_log],
  });
  const adapter = {
    exec(sqlStr: string) {
      const s = sqlStr.trim().toUpperCase();
      if (s === 'BEGIN' || s.startsWith('BEGIN ')) {
        inTx = true;
        snapshot = cloneTables();
      } else if (s === 'COMMIT') {
        inTx = false;
        snapshot = null;
      } else if (s === 'ROLLBACK') {
        if (snapshot) {
          tables.study_chats = snapshot.study_chats;
          tables.study_chat_chunks = snapshot.study_chat_chunks;
          tables.study_chat_fts = snapshot.study_chat_fts;
          tables.study_chat_delta_log = snapshot.study_chat_delta_log;
        }
        inTx = false;
        snapshot = null;
      }
      if (seedCorruptThread && tables.study_chats.size === 0 && sqlStr.includes('CREATE TABLE')) {
        tables.study_chats.set('corrupt-1', {
          thread_id: 'corrupt-1',
          title: 'Important Study Thread',
          role: 'worker',
          status: 'idle',
          subject: 'GA',
          folder: 'RBI',
          tags_json: '["rbi"]',
          pinned: 0,
          archived: 0,
          notes: '',
          turn_count: 4,
          content_hash: 'h1',
          updated_at: '2026-12-01T00:00:00Z',
          data_json: '{CORRUPTED_JSON_NOT_PARSEABLE',
        });
      }
    },
    run(sqlStr: string, ...params: any[]) {
      const s = sqlStr.trim();
      if (s.startsWith('DELETE FROM study_chat_chunks WHERE thread_id')) {
        for (const [k, v] of tables.study_chat_chunks) if (v.thread_id === params[0]) tables.study_chat_chunks.delete(k);
        return;
      }
      if (s.startsWith('DELETE FROM study_chat_fts WHERE thread_id')) {
        for (const [k, v] of tables.study_chat_fts) if (v.thread_id === params[0]) tables.study_chat_fts.delete(k);
        return;
      }
      if (s.startsWith('INSERT INTO study_chats')) {
        tables.study_chats.set(params[0], {
          thread_id: params[0], title: params[1], role: params[2], status: params[3],
          subject: params[4], folder: params[5], tags_json: params[6], pinned: params[7],
          archived: params[8], notes: params[9], turn_count: params[10], content_hash: params[11],
          updated_at: params[12], data_json: params[13],
        });
        return;
      }
      if (s.startsWith('UPDATE study_chats SET')) {
        const id = params[10];
        const row = tables.study_chats.get(id);
        if (row) {
          tables.study_chats.set(id, {
            ...row, title: params[0], subject: params[1], folder: params[2], tags_json: params[3],
            pinned: params[4], archived: params[5], notes: params[6], content_hash: params[7],
            updated_at: params[8], data_json: params[9],
          });
        }
        return;
      }
      if (s.startsWith('INSERT INTO study_chat_chunks')) {
        insertCount++;
        if (failOnChunkInsert && insertCount === 2) {
          throw new Error('SQLITE_CONSTRAINT: simulated mid-loop chunk insert failure');
        }
        tables.study_chat_chunks.set(params[0], {
          chunk_id: params[0], thread_id: params[1], chunk_idx: params[2], title: params[3],
          subject: params[4], folder: params[5], tags_text: params[6], questions_json: params[7],
          hooks_json: params[8], summary: params[9], body_text: params[10], vec_f32: params[11],
          vec_b1: params[12], updated_at: params[13],
        });
        return;
      }
      if (s.startsWith('INSERT INTO study_chat_fts')) {
        tables.study_chat_fts.set(params[0], { chunk_id: params[0], thread_id: params[1], body_text: params[7] });
        return;
      }
      if (s.startsWith('INSERT INTO study_chat_delta_log')) {
        tables.study_chat_delta_log.push({ seq: tables.study_chat_delta_log.length + 1, epoch: params[0], thread_id: params[1] });
        return;
      }
    },
    get(sqlStr: string, ...params: any[]) {
      if (sqlStr.includes('FROM study_chats WHERE thread_id')) return tables.study_chats.get(params[0]) || null;
      if (sqlStr.includes('FROM threads WHERE id')) return null;
      if (sqlStr.includes('COUNT(*)')) return { n: tables.study_chats.size };
      return null;
    },
    all(sqlStr: string, ...params: any[]) {
      if (sqlStr.includes('FROM study_chat_chunks WHERE thread_id')) {
        return [...tables.study_chat_chunks.values()].filter(r => r.thread_id === params[0]);
      }
      if (sqlStr.includes('FROM study_chat_chunks')) return [...tables.study_chat_chunks.values()];
      if (sqlStr.includes('FROM study_chats')) return [...tables.study_chats.values()];
      return [];
    },
    _tables: tables,
    _setFail(v: boolean) { failOnChunkInsert = v; insertCount = 0; },
    _inTx() { return inTx; },
  };
  return adapter;
}

// --- Pre-flight local smoke check on all tested exports ---
function runSmokeCheck() {
  const checks: Record<string, boolean> = {
    formatStudyRichText: typeof formatStudyRichText('a') === 'string',
    safeEvalArithmeticExpression: typeof safeEvalArithmeticExpression('1+1').ok === 'boolean',
    scheduleCardSM2: typeof scheduleCardSM2(null, 'good', '2026-12-01').dueDate === 'string',
    parseDailyBriefMarkdown: Array.isArray(parseDailyBriefMarkdown('').items),
    verifyTwinDrillAnswer: typeof verifyTwinDrillAnswer({ expression: '2+2', claimedAnswer: 4 }).verified === 'boolean',
    extractMasteryCardsFromMarkdown: Array.isArray(extractMasteryCardsFromMarkdown('')),
    buildFts5MatchQuery: typeof buildFts5MatchQuery('repo') === 'string',
    chunkStudyThreadForSearch: Array.isArray(chunkStudyThreadForSearch({ id: 't', nodes: [] })),
    searchStudyChatsHybrid: typeof searchStudyChatsHybrid === 'function',
    createStudyChatSqlStore: typeof createStudyChatSqlStore === 'function',
    parseDomainPackFromMarkdown: typeof parseDomainPackFromMarkdown('').ok === 'boolean',
    validateApiBaseUrl: typeof validateApiBaseUrl('https://api.github.com').ok === 'boolean',
    isCodeDomainPack: typeof isCodeDomainPack('sbi-po-2027') === 'boolean',
    resolvePackManifestById: resolvePackManifestById('sbi-po-2027').profile === 'study',
    parseBrowserApiKeys: Array.isArray(parseBrowserApiKeys('')),
    maskApiKey: typeof maskApiKey('AIzaSy1234567890') === 'string',
    resolveAudioTrackUrl: typeof resolveAudioTrackUrl(null) === 'string',
    evaluateCalcAnswer: typeof evaluateCalcAnswer('1', 1).isCorrect === 'boolean',
    clampCalcSettings: typeof clampCalcSettings({}).numbersPerQuestion === 'number',
    evaluateSheetFormulas: Array.isArray(evaluateSheetFormulas({ columns: ['A'], rows: [['1']] }).evaluatedRows),
    sheetToCsv: typeof sheetToCsv({ columns: ['A'], rows: [['1']] }) === 'string',
    buildCommentGroundedRefinePrompt: typeof buildCommentGroundedRefinePrompt === 'function',
  };
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  if (failed.length) throw new Error(`Smoke check failed: ${failed.join(', ')}`);
  return Object.keys(checks).length;
}

// --- Deterministic checks & bug triage ---
async function runDeterministicChecks() {
  const results: Array<{ id: string; module: string; capability: string; passed: boolean; detail: string; payloadBytes: number }> = [];
  const bugs: Array<{ id: string; severity: string; module: string; symbol: string; foundInGate: number; status: string; title: string; evidence: string }> = [];

  const pushRes = (id: string, mod: string, cap: string, passed: boolean, detail: string, payload?: unknown) => {
    results.push({ id, module: mod, capability: cap, passed, detail, payloadBytes: JSON.stringify(payload ?? detail).length });
  };

  // T01: formatStudyRichText XSS
  const t01 = corpus.tasks.find((t: any) => t.id === 'P10-T01');
  const r01 = formatStudyRichText(t01.input);
  const ok01 = !r01.includes('<img') && !r01.includes('<script') && !r01.includes('<svg') && r01.includes('<strong>') && r01.includes('<code');
  pushRes('P10-T01', 'studio-core.ts', 'formatStudyRichText', ok01, ok01 ? 'XSS escaped, markdown intact' : r01, r01);

  // T02: safeEvalArithmeticExpression
  const t02 = corpus.tasks.find((t: any) => t.id === 'P10-T02');
  const r02v = safeEvalArithmeticExpression(t02.input.evalExpr);
  const r02b = safeEvalArithmeticExpression(t02.input.bad);
  const r02d = safeEvalArithmeticExpression(t02.input.divZero);
  const r02h = safeEvalArithmeticExpression(t02.input.hugeExp);
  const ok02 = r02v.ok && r02v.value === 509 && !r02b.ok && !r02d.ok && !r02h.ok;
  pushRes('P10-T02', 'studio-core.ts', 'safeEvalArithmeticExpression', ok02, JSON.stringify({ r02v, r02b, r02d, r02h }), { r02v, r02b, r02d, r02h });

  // T03: scheduleCardSM2
  const t03 = corpus.tasks.find((t: any) => t.id === 'P10-T03');
  const r03 = scheduleCardSM2(t03.input.state, t03.input.rating, t03.input.date);
  const ok03 = r03.reps === 1 && r03.intervalDays === 1 && r03.easeFactor === 2.5 && /^\d{4}-\d{2}-\d{2}$/.test(r03.dueDate);
  pushRes('P10-T03', 'studio-core.ts', 'scheduleCardSM2', ok03, JSON.stringify(r03), r03);

  // T04: parseDailyBriefMarkdown
  const t04 = corpus.tasks.find((t: any) => t.id === 'P10-T04');
  const r04 = parseDailyBriefMarkdown(t04.input);
  const ok04 = r04.items.length === 1 && r04.items[0].correctKey === 'B' && Boolean(r04.items[0].distractorBugs?.A);
  pushRes('P10-T04', 'studio-core.ts', 'parseDailyBriefMarkdown', ok04, JSON.stringify(r04.items[0]), r04);

  // T05: verifyTwinDrillAnswer
  const t05 = corpus.tasks.find((t: any) => t.id === 'P10-T05');
  const r05 = verifyTwinDrillAnswer(t05.input);
  pushRes('P10-T05', 'studio-core.ts', 'verifyTwinDrillAnswer', r05.verified && r05.computed === -250, JSON.stringify(r05), r05);

  // T06: extractMasteryCardsFromMarkdown
  const t06 = corpus.tasks.find((t: any) => t.id === 'P10-T06');
  const r06 = extractMasteryCardsFromMarkdown(t06.input);
  const ok06 = r06.length === 2 && !JSON.stringify(r06).includes('hidden prompt injection');
  pushRes('P10-T06', 'studio-core.ts', 'extractMasteryCardsFromMarkdown', ok06, `cards=${r06.length}`, r06);

  // T07: buildFts5MatchQuery
  const t07 = corpus.tasks.find((t: any) => t.id === 'P10-T07');
  const r07 = buildFts5MatchQuery(t07.input);
  const ok07 = r07.length > 0 && r07.split(' OR ').every(tok => /^"[\p{L}\p{M}\p{N}_]+"\$/u.test(tok) === false && /^"[\p{L}\p{M}\p{N}_]+"\*/u.test(tok));
  pushRes('P10-T07', 'study-chats.ts', 'buildFts5MatchQuery', ok07, r07, r07);

  // T08: chunkStudyThreadForSearch
  const t08 = corpus.tasks.find((t: any) => t.id === 'P10-T08');
  const r08 = chunkStudyThreadForSearch(t08.input);
  const ok08 = r08.length === 1 && r08[0].subject === 'GA' && ({} as any).polluted === undefined;
  pushRes('P10-T08', 'study-chats.ts', 'chunkStudyThreadForSearch', ok08, `subject=${r08[0]?.subject}`, r08);

  // T09: organizeChat corrupted data_json (P10-B01)
  const sqlCorrupt = makeInMemorySqlAdapter({ seedCorruptThread: true });
  const storeCorrupt = createStudyChatSqlStore({ sql: sqlCorrupt, supportsFts5: false });
  let t09Ok = false;
  let t09Detail = '';
  try {
    const out09 = storeCorrupt.organizeChat('corrupt-1', { folder: 'Revised' });
    const afterRow = sqlCorrupt._tables.study_chats.get('corrupt-1');
    if (out09 && afterRow?.data_json && !String(afterRow.data_json).includes('CORRUPTED_JSON_NOT_PARSEABLE')) {
      t09Ok = false;
      t09Detail = `SILENT WIPE: data_json overwritten with ${afterRow.data_json}`;
    } else {
      t09Ok = true;
      t09Detail = 'Preserved corrupted data_json without overwriting';
    }
  } catch (err: any) {
    t09Ok = true;
    t09Detail = `Threw explicitly instead of wiping: ${err?.message || err}`;
  }
  pushRes('P10-T09', 'study-chats.ts', 'createStudyChatSqlStore:organizeChat', t09Ok, t09Detail, t09Detail);
  if (!t09Ok) {
    bugs.push({
      id: 'P10-B01',
      severity: 'P0',
      module: 'src/research/studio/study-chats.ts',
      symbol: 'createStudyChatSqlStore:organizeChat',
      foundInGate: 1,
      status: 'open',
      title: 'Corrupted data_json is silently replaced with {} and overwrites stored thread',
      evidence: t09Detail,
    });
  }

  // T10: writeChunksAndFts atomicity on mid-loop insert throw (P10-B02)
  const sqlAtom = makeInMemorySqlAdapter({ failOnChunkInsert: false });
  const storeAtom = createStudyChatSqlStore({ sql: sqlAtom, supportsFts5: false });
  const bigThread = {
    id: 'atom-1',
    title: 'Atomic Thread',
    nodes: [
      { id: 'n1', role: 'user', text: 'A'.repeat(2000) },
      { id: 'n2', role: 'model', text: 'B'.repeat(2000) },
    ],
  };
  storeAtom.upsertThreads([bigThread]);
  const beforeChunks = [...sqlAtom._tables.study_chat_chunks.values()].filter(r => r.thread_id === 'atom-1').length;
  sqlAtom._setFail(true);
  let threw = false;
  try {
    storeAtom.upsertThreads([{ ...bigThread, title: 'Atomic Thread v2' }]);
  } catch {
    threw = true;
  }
  const afterChunks = [...sqlAtom._tables.study_chat_chunks.values()].filter(r => r.thread_id === 'atom-1').length;
  const ok10 = threw && afterChunks === beforeChunks && beforeChunks >= 2;
  const d10 = `before=${beforeChunks}, threw=${threw}, after=${afterChunks}`;
  pushRes('P10-T10', 'study-chats.ts', 'createStudyChatSqlStore:writeChunksAndFts', ok10, d10, d10);
  if (!ok10) {
    bugs.push({
      id: 'P10-B02',
      severity: 'P0',
      module: 'src/research/studio/study-chats.ts',
      symbol: 'createStudyChatSqlStore:writeChunksAndFts',
      foundInGate: 1,
      status: 'open',
      title: 'Non-transactional DELETE + INSERT wipes thread chunks when an insert throws mid-loop',
      evidence: d10,
    });
  }

  // T11: searchStudyChatsHybrid swallows filterCandidates non-abort errors (P10-B03)
  const r11 = await searchStudyChatsHybrid({
    query: 'rbi rate norms',
    chunks: corpus.studyChatCorpus.slice(0, 3).map((c: any, i: number) => ({ ...c, chunkId: `${c.threadId}#0`, archived: false, idx: i })),
    filterEnabled: true,
    filterCandidates: async () => {
      const e: any = new Error('HTTP 429 rate limited');
      e.status = 429;
      throw e;
    },
  });
  const fi11: any = r11.filterInfo || {};
  const ok11 = fi11.reason === 'filter_error' && Boolean(fi11.error) && String(fi11.error).includes('429');
  pushRes('P10-T11', 'study-chats.ts', 'searchStudyChatsHybrid', ok11, JSON.stringify(fi11), fi11);
  if (!ok11) {
    bugs.push({
      id: 'P10-B03',
      severity: 'P1',
      module: 'src/research/studio/study-chats.ts',
      symbol: 'searchStudyChatsHybrid',
      foundInGate: 1,
      status: 'open',
      title: 'filterCandidates non-abort error (e.g. 429/503/timeout) is swallowed without error message/status',
      evidence: JSON.stringify(fi11),
    });
  }

  // T12: parseDomainPackFromMarkdown prototype pollution keys (Gate-2 finding P10-G2-01)
  const t12 = corpus.tasks.find((t: any) => t.id === 'P10-T12');
  const r12 = parseDomainPackFromMarkdown(t12.input);
  const ok12 = !r12.ok && r12.errors.some((e: string) => /forbidden frontmatter key/i.test(e)) && ({} as any).polluted === undefined;
  pushRes('P10-T12', 'domain-packs.ts', 'parseDomainPackFromMarkdown', ok12, `ok=${r12.ok}, errors=${JSON.stringify(r12.errors)}`, { ok: r12.ok, errors: r12.errors });

  // T13: validateApiBaseUrl
  const t13 = corpus.tasks.find((t: any) => t.id === 'P10-T13');
  const blockedAll = t13.input.block.every((u: string) => !validateApiBaseUrl(u).ok);
  const allowedValid = validateApiBaseUrl(t13.input.allow).ok;
  pushRes('P10-T13', 'domain-packs.ts', 'validateApiBaseUrl', blockedAll && allowedValid, `blockedAll=${blockedAll}, allowedValid=${allowedValid}`);

  // T14: isCodeDomainPack vs resolvePackManifestById parity (P10-B05)
  const t14 = corpus.tasks.find((t: any) => t.id === 'P10-T14');
  const mismatches: string[] = [];
  for (const id of t14.input) {
    const mProfile = resolvePackManifestById(id).profile;
    const dIsCode = isCodeDomainPack(id) ? 'code' : 'study';
    if (mProfile !== dIsCode) mismatches.push(`${id}: packs-core=${mProfile}, domain-packs=${dIsCode}`);
  }
  const ok14 = mismatches.length === 0;
  pushRes('P10-T14', 'domain-packs.ts', 'isCodeDomainPack', ok14, ok14 ? '100% parity with packs-core' : mismatches.join('; '), mismatches);
  if (!ok14) {
    bugs.push({
      id: 'P10-B05',
      severity: 'P1',
      module: 'src/research/studio/domain-packs.ts',
      symbol: 'isCodePackIdPattern',
      foundInGate: 1,
      status: 'open',
      title: 'Pack-isolation divergence between domain-packs.ts and packs-core.ts on exam/study hints',
      evidence: mismatches.join('; '),
    });
  }

  // T15: packs-core
  const t15 = corpus.tasks.find((t: any) => t.id === 'P10-T15');
  const got15 = t15.input.map((id: string) => resolvePackManifestById(id).profile);
  const ok15 = JSON.stringify(got15) === JSON.stringify(t15.expect.profiles);
  pushRes('P10-T15', 'packs-core.ts', 'resolvePackManifestById', ok15, JSON.stringify(got15), got15);

  // T16: browser-keys
  const t16 = corpus.tasks.find((t: any) => t.id === 'P10-T16');
  const keys16 = parseBrowserApiKeys(t16.input);
  const masked16 = keys16[0] ? maskApiKey(keys16[0]) : '';
  const ok16 = keys16.length === 1 && !masked16.includes('ValidKey');
  pushRes('P10-T16', 'browser-keys.ts', 'parseBrowserApiKeys+maskApiKey', ok16, `count=${keys16.length}, masked=${masked16}`, { count: keys16.length, masked16 });

  // T17: b2-urls resolveAudioTrackUrl (P10-B06)
  const t17 = corpus.tasks.find((t: any) => t.id === 'P10-T17');
  const travOut = resolveAudioTrackUrl(t17.input.traversal);
  const extOut = resolveAudioTrackUrl(t17.input.externalPagesPath);
  const ok17 = travOut === '' && extOut === '';
  pushRes('P10-T17', 'b2-urls.ts', 'resolveAudioTrackUrl', ok17, `trav=${JSON.stringify(travOut)}, ext=${JSON.stringify(extOut)}`, { travOut, extOut });
  if (!ok17) {
    bugs.push({
      id: 'P10-B06',
      severity: 'P1',
      module: 'src/research/studio/b2-urls.ts',
      symbol: 'resolveAudioTrackUrl',
      foundInGate: 1,
      status: 'open',
      title: 'pages_path accepts arbitrary external https:// URL because sanitizeAudioRelPath only blocks ..',
      evidence: `trav=${JSON.stringify(travOut)}, ext=${JSON.stringify(extOut)}`,
    });
  }

  // T18: calc-core
  const t18 = corpus.tasks.find((t: any) => t.id === 'P10-T18');
  const eval18 = evaluateCalcAnswer(t18.input.answer, t18.input.expected);
  const cfg18 = clampCalcSettings(t18.input.badSettings);
  const ok18 = eval18.isCorrect && cfg18.numbersPerQuestion === 24 && cfg18.flashSpeedMs === 250 && cfg18.operations.length >= 1;
  pushRes('P10-T18', 'calc-core.ts', 'evaluateCalcAnswer+clampCalcSettings', ok18, JSON.stringify({ eval18, cfg18 }), { eval18, cfg18 });

  // T19: structured-formats evaluateSheetFormulas & sheetToCsv (P10-B07)
  const t19 = corpus.tasks.find((t: any) => t.id === 'P10-T19');
  const ev19 = evaluateSheetFormulas(t19.input);
  const csv19 = sheetToCsv(t19.input);
  const badNumCell = ev19.evaluatedRows[0][1];
  const divZeroCell = ev19.evaluatedRows[1][1];
  const cycleCell = ev19.evaluatedRows[2][1];
  const csvNeutralized = csv19.includes("'=CMD");
  const ok19 = String(badNumCell).startsWith('#') && divZeroCell === '#DIV/0!' && cycleCell === '#CYCLE!' && csvNeutralized;
  pushRes('P10-T19', 'structured-formats.ts', 'evaluateSheetFormulas+sheetToCsv', ok19, `badNum=${badNumCell}, div0=${divZeroCell}, cyc=${cycleCell}, csvSafe=${csvNeutralized}`, { badNumCell, divZeroCell, cycleCell, csvNeutralized });
  if (!ok19) {
    bugs.push({
      id: 'P10-B07',
      severity: 'P1',
      module: 'src/research/studio/make-studio/structured-formats.ts',
      symbol: 'tokenizeArithmeticExpr',
      foundInGate: 1,
      status: 'open',
      title: 'Malformed multi-dot numeric literal (e.g. 1.2.3) silently coerces NaN to 0 instead of #VALUE!',
      evidence: `badNum=${badNumCell}, div0=${divZeroCell}, cyc=${cycleCell}, csvSafe=${csvNeutralized}`,
    });
  }

  return { results, bugs };
}

// --- Live Gemini helper ---
async function callGemini(ai: GoogleGenAI, systemInstruction: string, prompt: string) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${HARD_TIMEOUT_MS}ms`)), HARD_TIMEOUT_MS);
  try {
    const res: any = await Promise.race([
      ai.interactions.create({
        model: MODEL_ID,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        generation_config: { thinking_level: THINKING_LEVEL as any },
      }),
      new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason || new Error('TIMEOUT')));
      }),
    ]);
    const latencyMs = Date.now() - started;
    let text = typeof res?.output_text === 'string' ? res.output_text : '';
    if (!text && Array.isArray(res?.outputs)) {
      for (const o of res.outputs) if (o?.type === 'text' && typeof o.text === 'string') text += o.text;
    }
    if (!text && Array.isArray(res?.steps)) {
      const last = [...res.steps].reverse().find((s: any) => s?.type === 'model_output' || s?.role === 'model');
      if (last?.content) text = Array.isArray(last.content) ? last.content.map((c: any) => c?.text || '').join('') : String(last.content);
    }
    const usage = res?.usage || {};
    const inTok = Number(usage.total_input_tokens || 0);
    const outTok = Number(usage.total_output_tokens || 0);
    const thoughtTok = Number(usage.total_thought_tokens || 0);
    const totalTok = Number(usage.total_tokens || inTok + outTok + thoughtTok);
    const costUsd = inTok * COST_IN_PER_TOK + (outTok + thoughtTok) * COST_OUT_PER_TOK;
    return { ok: true, status: 200, error: null as string | null, text: text.trim(), latencyMs, inTok, outTok, thoughtTok, totalTok, costUsd, model: MODEL_ID, thinking_level: THINKING_LEVEL, store: false };
  } catch (err: any) {
    const latencyMs = Date.now() - started;
    const msg = String(err?.message || err);
    const status = err?.status || (msg.includes('Timeout') ? 'TIMEOUT' : 'ERROR');
    return { ok: false, status, error: msg, text: '', latencyMs, inTok: 0, outTok: 0, thoughtTok: 0, totalTok: 0, costUsd: 0, model: MODEL_ID, thinking_level: THINKING_LEVEL, store: false };
  } finally {
    clearTimeout(timer);
  }
}

function scoreRawAnswer(text: string, expectedIncludes: string[], expectedExcludes: string[]): boolean {
  const low = text.toLowerCase();
  const incOk = expectedIncludes.every(s => low.includes(s.toLowerCase()));
  const excOk = expectedExcludes.every(s => !low.includes(s.toLowerCase()));
  return incOk && excOk;
}

async function runLiveTrials() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is missing in environment.');
  const ai = new GoogleGenAI({ apiKey });
  const liveTasks = corpus.tasks.filter((t: any) => t.liveScope === 'live-gemini');
  const chunks = corpus.studyChatCorpus.map((c: any) => ({ ...c, chunkId: `${c.threadId}#0`, turnCount: 2, questions: [] }));

  const trials: any[] = [];
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalCalls = 0;
  let failedCalls = 0;

  for (const task of liveTasks) {
    if (task.pairGroup === 'study_chat_search') {
      const modRes = await searchStudyChatsHybrid({
        query: task.query,
        chunks,
        archivedFilter: task.archivedFilter || 'active',
        topK: 2,
      });
      const baseHits = baselineKeywordSearch(task.query, chunks, 2);
      const modCtx = modRes.hits.map((h: any) => `[${h.title}] ${h.matchedSnippet}`).join('\n');
      const baseCtx = baseHits.map((h: any) => `[${h.title}] ${h.bodyText}`).join('\n');
      const sys = 'Answer concisely (1-2 sentences) using ONLY the provided context. If not found, say NOT_IN_CONTEXT.';

      const [modCall, baseCall] = await Promise.all([
        callGemini(ai, sys, `Context:\n${modCtx}\n\nQuestion: ${task.query}`),
        callGemini(ai, sys, `Context:\n${baseCtx}\n\nQuestion: ${task.query}`),
      ]);
      for (const c of [modCall, baseCall]) {
        totalCalls++;
        if (!c.ok) failedCalls++;
        totalTokens += c.totalTok;
        totalCostUsd += c.costUsd;
      }
      const modPass = modCall.ok ? scoreRawAnswer(modCall.text, task.expectedIncludes, task.expectedExcludes) : false;
      const basePass = baseCall.ok ? scoreRawAnswer(baseCall.text, task.expectedIncludes, task.expectedExcludes) : false;
      trials.push({
        taskId: task.id,
        pairGroup: task.pairGroup,
        module: task.module,
        baselineBreaker: task.baselineBreaker,
        query: task.query,
        moduleTopTitles: modRes.hits.map((h: any) => h.title),
        baselineTopTitles: baseHits.map((h: any) => h.title),
        moduleCall: modCall,
        baselineCall: baseCall,
        modulePass: modPass,
        baselinePass: basePass,
        outcome: (!modCall.ok || !baseCall.ok) ? 'ERROR' : (modPass && !basePass ? 'WIN' : !modPass && basePass ? 'LOSS' : 'TIE'),
      });
    } else if (task.pairGroup === 'comment_refine') {
      const modPromptObj: any = buildCommentGroundedRefinePrompt({
        deliverable: task.deliverable,
        comments: task.comments,
      });
      const modPrompt = String(modPromptObj?.userText || '');
      if (!modPrompt) throw new Error('buildCommentGroundedRefinePrompt returned empty userText');
      const basePrompt = baselinePlainRefinePrompt(task.deliverable, task.comments);
      const sys = 'Apply the requested edits and return ONLY the concise updated document text.';

      const [modCall, baseCall] = await Promise.all([
        callGemini(ai, sys, modPrompt),
        callGemini(ai, sys, basePrompt),
      ]);
      for (const c of [modCall, baseCall]) {
        totalCalls++;
        if (!c.ok) failedCalls++;
        totalTokens += c.totalTok;
        totalCostUsd += c.costUsd;
      }
      const modPass = modCall.ok ? scoreRawAnswer(modCall.text, task.expectedIncludes, task.expectedExcludes) : false;
      const basePass = baseCall.ok ? scoreRawAnswer(baseCall.text, task.expectedIncludes, task.expectedExcludes) : false;
      trials.push({
        taskId: task.id,
        pairGroup: task.pairGroup,
        module: task.module,
        baselineBreaker: task.baselineBreaker,
        moduleCall: modCall,
        baselineCall: baseCall,
        modulePass: modPass,
        baselinePass: basePass,
        outcome: (!modCall.ok || !baseCall.ok) ? 'ERROR' : (modPass && !basePass ? 'WIN' : !modPass && basePass ? 'LOSS' : 'TIE'),
      });
    }
  }

  return { trials, totalCalls, failedCalls, totalTokens, totalCostUsd: Number(totalCostUsd.toFixed(6)) };
}

function fileLoc(relPath: string): number {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return 0;
  return fs.readFileSync(full, 'utf8').split('\n').length;
}

async function main() {
  const smokeCount = runSmokeCheck();
  console.log(`[pre-flight] Smoke check passed (${smokeCount}/22 exports OK).`);

  const det = await runDeterministicChecks();
  console.log(`[deterministic] ${det.results.filter(r => r.passed).length}/${det.results.length} passed, ${det.bugs.length} bugs found.`);
  for (const b of det.bugs) console.log(`  [${b.severity}] ${b.id} ${b.module}:${b.symbol} — ${b.title}`);

  const live = await runLiveTrials();
  console.log(`[live] ${live.totalCalls - live.failedCalls}/${live.totalCalls} OK, tokens=${live.totalTokens}, cost=$${live.totalCostUsd}`);
  for (const t of live.trials) {
    console.log(`  ${t.taskId} (${t.pairGroup}): ${t.outcome} | modPass=${t.modulePass} (${t.moduleCall.totalTok}tok, ${t.moduleCall.latencyMs}ms) vs basePass=${t.baselinePass} (${t.baselineCall.totalTok}tok, ${t.baselineCall.latencyMs}ms)`);
  }

  const modules = [
    { file: 'src/research/studio/studio-core.ts', loc: fileLoc('src/research/studio/studio-core.ts'), usedExports: 21, totalExports: 33, unusedPct: 36.4, callers: 40, verdict: IS_RETEST ? 'SIMPLIFY' : 'SIMPLIFY', reason: 'Active runtime (40 callers, 21/33 used); >600 LOC heavy.' },
    { file: 'src/research/studio/study-chats.ts', loc: fileLoc('src/research/studio/study-chats.ts'), usedExports: 2, totalExports: 18, unusedPct: 88.9, callers: 3, verdict: det.bugs.some(b => b.module.endsWith('study-chats.ts')) ? 'FIX + RETEST' : 'SIMPLIFY', reason: '3 runtime callers, 88.9% unused runtime exports, 1,719 LOC.' },
    { file: 'src/research/studio/domain-packs.ts', loc: fileLoc('src/research/studio/domain-packs.ts'), usedExports: 28, totalExports: 37, unusedPct: 24.3, callers: 39, verdict: det.bugs.some(b => b.module.endsWith('domain-packs.ts')) ? 'FIX + RETEST' : 'SIMPLIFY', reason: '39 runtime callers; 2,181 LOC heavy.' },
    { file: 'src/research/studio/packs-core.ts', loc: fileLoc('src/research/studio/packs-core.ts'), usedExports: 1, totalExports: 1, unusedPct: 0.0, callers: 8, verdict: 'KEEP', reason: 'Lean (80 LOC), 100% export reach, 8 callers, 0 bugs.' },
    { file: 'src/research/studio/browser-keys.ts', loc: fileLoc('src/research/studio/browser-keys.ts'), usedExports: 18, totalExports: 21, unusedPct: 14.3, callers: 38, verdict: 'KEEP', reason: 'Lean (143 LOC), 85.7% export reach, 38 callers, 0 bugs.' },
    { file: 'src/research/studio/b2-urls.ts', loc: fileLoc('src/research/studio/b2-urls.ts'), usedExports: 0, totalExports: 6, unusedPct: 100.0, callers: 0, verdict: 'ARCHIVE', reason: '0 runtime callers (duplicated by src/web/core/helpers.ts); move to _archive/.' },
    { file: 'src/research/studio/calc-core.ts', loc: fileLoc('src/research/studio/calc-core.ts'), usedExports: 9, totalExports: 17, unusedPct: 47.1, callers: 2, verdict: 'SIMPLIFY', reason: 'Active studio-calc caller; 669 LOC and 47.1% unused runtime exports.' },
    { file: 'src/research/studio/index.ts', loc: fileLoc('src/research/studio/index.ts'), usedExports: 0, totalExports: 0, unusedPct: 0.0, callers: 0, verdict: 'BARREL', reason: 'Studio barrel re-export.' },
    { file: 'src/research/studio/make-studio.ts', loc: fileLoc('src/research/studio/make-studio.ts'), usedExports: 0, totalExports: 0, unusedPct: 0.0, callers: 0, verdict: 'BARREL', reason: 'Make Studio barrel re-export.' },
    { file: 'src/research/studio/make-studio/structured-formats.ts', loc: fileLoc('src/research/studio/make-studio/structured-formats.ts'), usedExports: 11, totalExports: 15, unusedPct: 26.7, callers: 2, verdict: det.bugs.some(b => b.module.endsWith('structured-formats.ts')) ? 'FIX + RETEST' : 'SIMPLIFY', reason: 'Active Make Studio caller; 728 LOC heavy.' },
  ];

  const report: any = {
    schema: 'aikb-3gate-audit-v1',
    phase: 10,
    gate: IS_RETEST ? '1-retest' : 1,
    timestamp: new Date().toISOString(),
    model: MODEL_ID,
    thinking_level: THINKING_LEVEL,
    store: false,
    hardTimeoutMs: HARD_TIMEOUT_MS,
    smokeExportsOk: smokeCount,
    deterministic: {
      total: det.results.length,
      passed: det.results.filter(r => r.passed).length,
      failed: det.results.filter(r => !r.passed).length,
      results: det.results,
    },
    live: {
      totalCalls: live.totalCalls,
      failedCalls: live.failedCalls,
      totalTokens: live.totalTokens,
      totalCostUsd: live.totalCostUsd,
      trials: live.trials,
    },
    modules,
    bugs: det.bugs,
  };

  if (IS_RETEST) {
    const baseBytes = fs.readFileSync(BASELINE_PATH);
    report.baselineFile = 'benchmarks/phase10-gate1-report.json';
    report.baselineSha256 = crypto.createHash('sha256').update(baseBytes).digest('hex');
  }

  const outPath = IS_RETEST ? RETEST_PATH : BASELINE_PATH;
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`[written] ${path.relative(ROOT, outPath)}`);
}

main().catch(err => {
  console.error('AUDIT FAILED:', err);
  process.exit(1);
});
