import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  BM25_BODY_MAX_WEIGHT,
  BM25_PLUS_DELTA,
  FINAL_FILTER_MODEL,
  bm25fScore,
  computeBm25BodyWeight,
  decomposeQueryClausesDetailed,
  prepItemBm25,
  tokenizeQuery,
} from '../src/research/data/search/lexical';
import {
  assessChannelQuality,
  calibrateSufficiencyThreshold,
  evaluateRetrievalSufficiency,
  normalizeDbsf,
  normalizeEmpiricalCdf,
  rrfFuseCandidates,
  selectDiverseCandidates,
} from '../src/research/data/search/rerank-filter';
import {
  SMOOTH_MAX_DEFAULT_BLEND,
  SMOOTH_MAX_DEFAULT_TEMP,
  scoreChamferMultiVec,
} from '../src/research/data/search/siftmax';
import {
  getFlixRuntime,
  buildMuveraProjectionTables,
} from '../src/research/data/search/succinct-flix';
import {
  centerNormalizeVec,
  centerQueryVecs,
  decodeInt8B64,
  decodeInt8SlabRecord,
  dotFloat,
} from '../src/research/data/search/vectors-predicates';
import { runHybridSearchPipeline } from '../src/research/data/search/pipeline';
import { inferItemHierarchyProfile } from '../src/research/data/search/hierarchy';
import {
  calibrateSufficiencyGateFromCases,
  evaluateBm25PlusLongVsShortRecall,
  evaluateFusionTaxWinLoss,
} from '../web/lib/kb-eval-core.mjs';

const REPORT_PATH = path.resolve('benchmarks/arxiv-7-ideas-audit-report.json');
const JUDGE_MODEL = FINAL_FILTER_MODEL; // gemini-3.5-flash-lite
const EMBED_MODEL = 'gemini-embedding-2';

if (!process.env.GEMINI_API_KEY) {
  throw new Error('GEMINI_API_KEY is not set in environment');
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface LiveCallLog {
  label: string;
  model: string;
  kind: 'embed' | 'judge';
  ok: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  error?: string;
}

const callLogs: LiveCallLog[] = [];

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function round(n: number, d = 4): number {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function mean(arr: number[]): number {
  if (!arr.length) return 0;
  let s = 0;
  for (const x of arr) s += x;
  return s / arr.length;
}

function stdDev(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  let s = 0;
  for (const x of arr) s += (x - m) * (x - m);
  return Math.sqrt(s / arr.length);
}

function normalizeUnit(vec: ArrayLike<number>): Float32Array {
  const n = vec.length;
  const out = new Float32Array(n);
  let nSq = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(vec[i]) || 0;
    out[i] = v;
    nSq += v * v;
  }
  const inv = 1 / (Math.sqrt(nSq) || 1);
  for (let i = 0; i < n; i++) out[i] *= inv;
  return out;
}

function toLowerJsonSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(toLowerJsonSchema);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') out[k] = v.toLowerCase();
    else out[k] = toLowerJsonSchema(v);
  }
  return out;
}

async function embedOne(
  label: string,
  text: string,
  mode: 'query' | 'document' = 'query',
  maxRetries = 4
): Promise<Float32Array | null> {
  const contents =
    mode === 'query'
      ? `task: search result | query: ${text}`
      : `title: none | text: ${text}`;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const t0 = performance.now();
    try {
      const res: any = await ai.models.embedContent({
        model: EMBED_MODEL,
        contents,
        config: { outputDimensionality: 256 },
      });
      const vals: number[] = res?.embeddings?.[0]?.values || [];
      if (vals.length !== 256) throw new Error(`unexpected dim ${vals.length}`);
      const latencyMs = Math.round(performance.now() - t0);
      callLogs.push({
        label,
        model: EMBED_MODEL,
        kind: 'embed',
        ok: true,
        latencyMs,
        inputTokens: Math.ceil(contents.length / 4),
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: Math.ceil(contents.length / 4),
      });
      return normalizeUnit(vals);
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (
        attempt < maxRetries &&
        /429|500|502|503|504|timeout|rate|fetch failed|econnreset|socket|unavailable|overloaded|resource exhausted|network/i.test(msg)
      ) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      callLogs.push({
        label,
        model: EMBED_MODEL,
        kind: 'embed',
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        inputTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        error: msg.slice(0, 180),
      });
      return null;
    }
  }
  return null;
}

async function embedMany(
  items: Array<{ label: string; text: string; mode?: 'query' | 'document' }>,
  concurrency = 6
): Promise<Array<Float32Array | null>> {
  const out = new Array<Float32Array | null>(items.length).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await embedOne(items[i].label, items[i].text, items[i].mode ?? 'query');
    }
  });
  await Promise.all(workers);
  return out;
}

async function callJudge(opts: {
  label: string;
  prompt: string;
  schema: Record<string, any>;
  maxRetries?: number;
}): Promise<{ ok: boolean; parsed: any; text: string; latencyMs: number }> {
  const maxRetries = opts.maxRetries ?? 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const t0 = performance.now();
    try {
      const res: any = await ai.interactions.create({
        model: JUDGE_MODEL,
        store: false,
        input: opts.prompt,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: toLowerJsonSchema(opts.schema),
        },
      } as any);
      const latencyMs = Math.round(performance.now() - t0);
      const usage = res?.usage || {};
      const text = String(res?.output_text ?? '').trim();
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      callLogs.push({
        label: opts.label,
        model: JUDGE_MODEL,
        kind: 'judge',
        ok: true,
        latencyMs,
        inputTokens: Number(usage.total_input_tokens ?? usage.initial_input_tokens ?? 0),
        outputTokens: Number(usage.total_output_tokens ?? 0),
        thoughtTokens: Number(usage.total_thought_tokens ?? 0),
        totalTokens: Number(usage.total_tokens ?? 0),
      });
      return { ok: true, parsed, text, latencyMs };
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (attempt < maxRetries && /429|500|502|503|504|timeout|rate/i.test(msg)) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      callLogs.push({
        label: opts.label,
        model: JUDGE_MODEL,
        kind: 'judge',
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        inputTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        error: msg.slice(0, 180),
      });
      return { ok: false, parsed: null, text: '', latencyMs: Math.round(performance.now() - t0) };
    }
  }
  return { ok: false, parsed: null, text: '', latencyMs: 0 };
}

// ---------------------------------------------------------------------------
// Corpus loader (real KB index + live ABTT shards + raw f16 vectors)
// ---------------------------------------------------------------------------

function walkJsonFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJsonFiles(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

interface RawVecShard {
  shardName: string;
  relPath: string;
  data: any;
  decodedVecs: Array<{ f: string; o: string; d: Float32Array; h: number }>;
}

interface LoadedItem {
  item: any;
  idxInShard: number;
  shardId: string;
  shardPath: string;
  bodyWordCount: number;
  isLongCompendium: boolean;
  docVecs: Array<{ f: string; o: string; d: Float32Array; h: number }>;
}

function loadRealCorpus() {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const globalDf: Record<string, number> = catalog.global_df || {};
  const totalUnits = Math.max(1, Number(catalog.total_units || 84));
  const idfMap: Record<string, number> = {};
  for (const [tok, df] of Object.entries(globalDf)) {
    const n = Number(df) || 1;
    idfMap[tok] = Math.log(1 + (totalUnits - n + 0.5) / (n + 0.5));
  }

  const fdeRouter = JSON.parse(fs.readFileSync('_ai_bundles/vecs/fde-router.json', 'utf8'));
  const fdeTables = buildMuveraProjectionTables(fdeRouter);
  const abttMetaBytes = JSON.stringify({ top_pcs: fdeRouter.top_pcs || [] }).length;
  const meanVecBytes = JSON.stringify({ mean_vec: fdeRouter.mean_vec || [] }).length;

  const vecShards = new Map<string, RawVecShard>();
  let totalRawVecs = 0;
  let totalHubs = 0;
  for (const vf of walkJsonFiles('_ai_bundles/vecs')) {
    const data = JSON.parse(fs.readFileSync(vf, 'utf8'));
    if (!Array.isArray(data.vecs)) continue;
    const shardName = path.basename(vf, '.json');
    const relPath = vf.replace(/\\/g, '/');
    const dim = Number(data.dim || 256);
    const stride = Number(data.int8_stride || 4 + dim);
    let slabBytes: Uint8Array | null = null;
    if (data.int8_slab) {
      const binPath = path.join(path.dirname(vf), path.basename(String(data.int8_slab)));
      const resolved = fs.existsSync(binPath) ? binPath : vf.replace(/\.json$/, '.bin');
      if (fs.existsSync(resolved)) slabBytes = new Uint8Array(fs.readFileSync(resolved));
    }
    const decodedVecs: RawVecShard['decodedVecs'] = [];
    for (let i = 0; i < data.vecs.length; i++) {
      totalRawVecs++;
      const v = data.vecs[i];
      const h = Number(v?.h || 0);
      if (h > 0) totalHubs++;
      let d: Float32Array | null = null;
      if (slabBytes) d = decodeInt8SlabRecord(slabBytes, i * stride, dim);
      else if (v?.b) d = decodeInt8B64(v.b, Number(v.s || 1));
      if (d && d.length === dim) {
        decodedVecs.push({ f: v?.f || 'concept', o: v?.o || '', d: normalizeUnit(d), h });
      } else {
        decodedVecs.push({ f: v?.f || 'concept', o: v?.o || '', d: new Float32Array(dim), h });
      }
    }
    vecShards.set(shardName, { shardName, relPath, data, decodedVecs });
  }

  const idxFiles = walkJsonFiles('_ai_bundles/idx').filter(f => !f.endsWith('catalog.json'));
  const idxShards = new Map<string, any>();
  const shardByPath = new Map<string, any>();
  const vecByPath = new Map<string, any>();
  const entries: LoadedItem[] = [];
  let sumDocLen = 0;
  let totalRawJsonBytes = 0;
  let totalFlixBytes = 0;
  let totalBm25pBytes = 0;
  let totalBm25pTerms = 0;
  let totalBm25pPairs = 0;
  const flixInitTimesMs: number[] = [];
  const flixInitNoBm25pTimesMs: number[] = [];

  for (const f of idxFiles) {
    const rawStr = fs.readFileSync(f, 'utf8');
    totalRawJsonBytes += Buffer.byteLength(rawStr, 'utf8');
    const relPath = f.replace(/\\/g, '/');
    const json = JSON.parse(rawStr);
    idxShards.set(relPath, json);
    shardByPath.set(relPath, json);
    shardByPath.set(relPath.replace(/^_ai_bundles\//, ''), json);

    if (json._flix) {
      const flixStr = JSON.stringify(json._flix);
      totalFlixBytes += Buffer.byteLength(flixStr, 'utf8');
      const bmMap = json._flix.bm25p_w;
      if (bmMap && typeof bmMap === 'object') {
        totalBm25pBytes += Buffer.byteLength(JSON.stringify(bmMap), 'utf8');
        totalBm25pTerms += Object.keys(bmMap).length;
        for (const pairs of Object.values(bmMap) as number[][]) {
          if (Array.isArray(pairs)) totalBm25pPairs += pairs.length >> 1;
        }
      }
      // Measure FlixRuntimeIndex cold init WITH vs WITHOUT bm25p_w
      const tA = performance.now();
      getFlixRuntime({ _flix: json._flix });
      flixInitTimesMs.push(performance.now() - tA);

      const stripped = { ...json._flix, bm25p_w: {} };
      const tB = performance.now();
      getFlixRuntime({ _flix: stripped });
      flixInitNoBm25pTimesMs.push(performance.now() - tB);
    }

    const shardId = path.basename(f, '.json');
    const vShard = vecShards.get(shardId);
    const p2v = vShard?.data?.p2v || null;
    const items: any[] = json.items || [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const prep = prepItemBm25(it);
      sumDocLen += prep.docLen;
      const bodyWordCount = String(it.body_tf || '').trim().split(/\s+/).filter(Boolean).length;
      const isLongCompendium = bodyWordCount >= 700 || /compendium/i.test(String(it.title || ''));
      const docVecs: LoadedItem['docVecs'] = [];
      if (vShard && p2v && Array.isArray(p2v[i])) {
        for (const vi of p2v[i]) {
          const dv = vShard.decodedVecs[vi];
          if (dv && dv.d.some(x => x !== 0)) docVecs.push(dv);
        }
      } else if (vShard && vShard.decodedVecs[i] && vShard.decodedVecs[i].d.some(x => x !== 0)) {
        docVecs.push(vShard.decodedVecs[i]);
      }
      entries.push({
        item: it,
        idxInShard: i,
        shardId,
        shardPath: relPath,
        bodyWordCount,
        isLongCompendium,
        docVecs,
      });
    }
  }

  for (const [, vs] of vecShards.entries()) {
    vecByPath.set(vs.relPath, vs.data);
    vecByPath.set(vs.relPath.replace(/^_ai_bundles\//, ''), vs.data);
  }

  const loadVecSlabRanges = async (slabPath: string, ranges: Array<{ start: number; end: number }>) => {
    const clean = String(slabPath || '').replace(/^\/+/, '');
    const candidates = [clean, clean.startsWith('_ai_bundles/') ? clean : `_ai_bundles/${clean}`];
    const resolved = candidates.find(p => fs.existsSync(p));
    if (!resolved) return [];
    const buf = fs.readFileSync(resolved);
    const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    return (ranges || []).map(r => ({
      start: r.start,
      end: r.end,
      bytes: u8.subarray(r.start, r.end),
    }));
  };

  const makePipelineAdapters = () => ({
    loadBootstrap: async () => ({
      catalog,
      sessions: [],
      fdeRouter: JSON.parse(JSON.stringify(fdeRouter)),
    }),
    loadShards: async () => {},
    getShard: (p: string) => shardByPath.get(p) || shardByPath.get(p.replace(/^_ai_bundles\//, '')) || null,
    getVecShard: (p: string) => vecByPath.get(p) || vecByPath.get(p.replace(/^_ai_bundles\//, '')) || null,
    loadVecSlabRanges,
  });

  return {
    catalog,
    idfMap,
    avgDocLen: entries.length ? sumDocLen / entries.length : 280,
    totalUnits: entries.length,
    entries,
    idxShards,
    vecShards,
    fdeRouter,
    fdeTables,
    storageAudit: {
      totalRawJsonBytes,
      totalFlixBytes,
      totalBm25pBytes,
      bm25pPctOfFlix: round((totalBm25pBytes / Math.max(1, totalFlixBytes)) * 100, 1),
      bm25pPctOfRawJson: round((totalBm25pBytes / Math.max(1, totalRawJsonBytes)) * 100, 1),
      totalBm25pTerms,
      totalBm25pPairs,
      flixColdInitWithBm25pMs: round(flixInitTimesMs.reduce((a, b) => a + b, 0), 3),
      flixColdInitWithoutBm25pMs: round(flixInitNoBm25pTimesMs.reduce((a, b) => a + b, 0), 3),
      meanVecBytes,
      abttTopPcsBytes: abttMetaBytes,
      totalRawVecs,
      totalHubs,
    },
    makePipelineAdapters,
  };
}

// ---------------------------------------------------------------------------
// Benchmark queries grounded in real KB items
// ---------------------------------------------------------------------------

interface EvalQuery {
  id: string;
  kind: 'long_compendium' | 'short_note' | 'acronym_sharp' | 'broad_chapter' | 'paraphrase' | 'multi_clause';
  q: string;
  matchHint: RegExp;
}

const EVAL_QUERIES: EvalQuery[] = [
  { id: 'q01_rbi_mpc', kind: 'long_compendium', q: 'RBI monetary policy committee repo rate inflation target MPC', matchHint: /rbi|monetary policy/i },
  { id: 'q02_banking_psl', kind: 'long_compendium', q: 'priority sector lending KYC NBFC scheduled commercial banks', matchHint: /banking|compendium|priority/i },
  { id: 'q03_budget_deficit', kind: 'broad_chapter', q: 'Indian economy union budget fiscal deficit GDP growth', matchHint: /budget|economy/i },
  { id: 'q04_govt_schemes', kind: 'broad_chapter', q: 'government schemes financial inclusion pension insurance yojana', matchHint: /scheme/i },
  { id: 'q05_awards', kind: 'acronym_sharp', q: 'Nobel Booker Padma Bharat Ratna awards honours', matchHint: /award/i },
  { id: 'q06_sports', kind: 'acronym_sharp', q: 'Olympics grand slam cricket sports championships trophy', matchHint: /sport/i },
  { id: 'q07_intl_hq', kind: 'acronym_sharp', q: 'IMF World Bank UN international organisations headquarters', matchHint: /international|organis/i },
  { id: 'q08_polity', kind: 'broad_chapter', q: 'Indian polity constitution articles amendments parliament', matchHint: /polity|constitution/i },
  { id: 'q09_mcp_short', kind: 'short_note', q: 'MCP scaling plug-and-play connectors tool routing', matchHint: /mcp/i },
  { id: 'q10_llm_route_short', kind: 'short_note', q: 'optimizing two-step LLM routing latency cost', matchHint: /routing|llm/i },
  { id: 'q11_gh_actions_short', kind: 'short_note', q: 'fixing GitHub Actions workflow errors CI yaml', matchHint: /github|workflow/i },
  { id: 'q12_adjectives_short', kind: 'short_note', q: 'comparative superlative adjectives grammar rules errors', matchHint: /adjective/i },
  { id: 'q13_paraphrase_cb', kind: 'paraphrase', q: 'how central bank controls liquidity borrowing cost and price stability', matchHint: /rbi|monetary|banking/i },
  { id: 'q14_paraphrase_mcp', kind: 'paraphrase', q: 'connecting external tool servers without inflating prompt tokens', matchHint: /mcp|routing/i },
  { id: 'q15_acronym_sarfaesi', kind: 'acronym_sharp', q: 'SARFAESI NPA DICGC 5 lakh deposit insurance', matchHint: /banking|compendium|rbi/i },
  { id: 'q16_multi_clause', kind: 'multi_clause', q: 'RBI repo rate decisions and comparative adjectives grammar rules', matchHint: /rbi|monetary|adjective/i },
];

const SUFFICIENCY_QUERIES: Array<{
  id: string;
  expected: 'sufficient' | 'insufficient';
  bucket: 'in_kb' | 'partial_bridge' | 'out_of_kb';
  q: string;
}> = [
  // In-KB (8)
  { id: 's01', expected: 'sufficient', bucket: 'in_kb', q: 'RBI monetary policy repo rate inflation target MPC' },
  { id: 's02', expected: 'sufficient', bucket: 'in_kb', q: 'Indian economy union budget fiscal deficit GDP growth' },
  { id: 's03', expected: 'sufficient', bucket: 'in_kb', q: 'MCP scaling plug-and-play connectors tool routing' },
  { id: 's04', expected: 'sufficient', bucket: 'in_kb', q: 'optimizing two-step LLM routing latency cost' },
  { id: 's05', expected: 'sufficient', bucket: 'in_kb', q: 'fixing GitHub Actions workflow errors' },
  { id: 's06', expected: 'sufficient', bucket: 'in_kb', q: 'comparative and superlative adjectives grammar rules' },
  { id: 's07', expected: 'sufficient', bucket: 'in_kb', q: 'awards and honours Nobel Padma Bharat Ratna' },
  { id: 's08', expected: 'sufficient', bucket: 'in_kb', q: 'how central bank controls liquidity and borrowing cost' },
  // Partial / Missing one clause (4)
  { id: 's09', expected: 'insufficient', bucket: 'partial_bridge', q: 'RBI repo rate policy and CRISPR Cas9 base editing guide RNA design' },
  { id: 's10', expected: 'insufficient', bucket: 'partial_bridge', q: 'MCP tool connectors and Roman aqueduct siphon hydraulics engineering' },
  { id: 's11', expected: 'insufficient', bucket: 'partial_bridge', q: 'GitHub Actions workflow errors and quantum surface code threshold theorem' },
  { id: 's12', expected: 'insufficient', bucket: 'partial_bridge', q: 'adjectives grammar rules and PostgreSQL MVCC autovacuum wraparound tuning' },
  // Out-of-KB (6)
  { id: 's13', expected: 'insufficient', bucket: 'out_of_kb', q: 'quantum error correction surface code logical qubit threshold' },
  { id: 's14', expected: 'insufficient', bucket: 'out_of_kb', q: 'CRISPR prime editing pegRNA reverse transcriptase efficiency' },
  { id: 's15', expected: 'insufficient', bucket: 'out_of_kb', q: 'Roman aqueduct concrete pozzolana hydraulic lime recipe' },
  { id: 's16', expected: 'insufficient', bucket: 'out_of_kb', q: 'PostgreSQL MVCC autovacuum freeze max age transaction wraparound' },
  { id: 's17', expected: 'insufficient', bucket: 'out_of_kb', q: 'Kubernetes etcd Raft consensus split brain recovery procedure' },
  { id: 's18', expected: 'insufficient', bucket: 'out_of_kb', q: 'photosynthesis Calvin cycle RuBisCO carboxylase kinetics' },
];

// Helpers for ranking evaluation
function getDocKey(item: any): string {
  return String(item?.url || item?.doc_id || item?.title || '');
}

function getRelevantMask(entries: LoadedItem[], hint: RegExp): Set<string> {
  const s = new Set<string>();
  for (const e of entries) {
    const txt = `${e.item.title || ''} ${e.item.doc_id || ''}`;
    if (hint.test(txt)) s.add(getDocKey(e.item));
  }
  return s;
}

function ndcgAtK(rankedKeys: string[], relSet: Set<string>, k = 5): number {
  if (!relSet.size) return 0;
  let dcg = 0;
  const lim = Math.min(k, rankedKeys.length);
  for (let i = 0; i < lim; i++) {
    if (relSet.has(rankedKeys[i])) dcg += 1 / Math.log2(i + 2);
  }
  let idcg = 0;
  const idealK = Math.min(k, relSet.size);
  for (let i = 0; i < idealK; i++) idcg += 1 / Math.log2(i + 2);
  return idcg > 0 ? dcg / idcg : 0;
}

function mrrAtK(rankedKeys: string[], relSet: Set<string>, k = 10): number {
  const lim = Math.min(k, rankedKeys.length);
  for (let i = 0; i < lim; i++) {
    if (relSet.has(rankedKeys[i])) return 1 / (i + 1);
  }
  return 0;
}

function hitAtK(rankedKeys: string[], relSet: Set<string>, k: number): number {
  const lim = Math.min(k, rankedKeys.length);
  for (let i = 0; i < lim; i++) {
    if (relSet.has(rankedKeys[i])) return 1;
  }
  return 0;
}

function ccbqpObjective(
  selectedIdx: number[],
  u: number[],
  S: number[][],
  penW: number
): number {
  let obj = 0;
  for (const i of selectedIdx) obj += u[i];
  let quad = 0;
  for (let a = 0; a < selectedIdx.length; a++) {
    for (let b = 0; b < selectedIdx.length; b++) {
      quad += S[selectedIdx[a]][selectedIdx[b]];
    }
  }
  return obj - 0.5 * penW * quad;
}

function decodePyRawEmbeddings(): Array<{ uid: string; vec: Float32Array }> {
  const out = execFileSync(
    'python3',
    [
      '-c',
      `
import json, base64, struct, glob, math
rows = []
for f in sorted(glob.glob('tracker/embeddings/*.json')):
    if f.endswith('manifest.json'): continue
    d = json.load(open(f))
    for uid, v in (d.get('items') or {}).items():
        b64 = v.get('vec_f16')
        if not b64: continue
        raw = base64.b64decode(b64)
        vals = list(struct.unpack(f'<{len(raw)//2}e', raw))
        if len(vals) >= 256:
            vals = vals[:256]
            if all(math.isfinite(x) for x in vals):
                n = math.sqrt(sum(x*x for x in vals)) or 1.0
                rows.append({'uid': uid, 'v': [round(x/n, 6) for x in vals]})
print(json.dumps(rows))
`,
    ],
    { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 }
  );
  const parsed = JSON.parse(out) as Array<{ uid: string; v: number[] }>;
  return parsed.map(r => ({ uid: r.uid, vec: Float32Array.from(r.v) }));
}

function buildAbttSpaces(rawDocs: Array<{ uid: string; vec: Float32Array }>) {
  // Run Python build-kb.py functions directly so we time the real production implementation
  const pyRes = execFileSync(
    'python3',
    [
      '-c',
      `
import json, time, importlib.util, math, pathlib, base64, struct, glob
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
vecs = {}
for f in sorted(glob.glob('tracker/embeddings/*.json')):
    if f.endswith('manifest.json'): continue
    d = json.load(open(f))
    for uid, v in (d.get('items') or {}).items():
        b64 = v.get('vec_f16')
        if not b64: continue
        raw = base64.b64decode(b64)
        vals = list(struct.unpack(f'<{len(raw)//2}e', raw))
        if len(vals) >= 256:
            vals = vals[:256]
            if all(math.isfinite(x) for x in vals):
                n = math.sqrt(sum(x*x for x in vals)) or 1.0
                vecs[uid] = [x/n for x in vals]

t0 = time.perf_counter()
mean_vec = m.compute_corpus_mean_mrl256(vecs)
t_mean = (time.perf_counter() - t0) * 1000

t1 = time.perf_counter()
top_pcs = m.compute_corpus_top_pcs_mrl256(vecs, mean_vec=mean_vec, top_k=2)
t_pcs = (time.perf_counter() - t1) * 1000

t2 = time.perf_counter()
proj_abtt = {uid: m.abtt_project_mrl256_unit(v, mean_vec, top_pcs) for uid, v in vecs.items()}
t_proj = (time.perf_counter() - t2) * 1000

# Variance explained by PC0 & PC1 on mean-centered vectors
centered = [[v[j] - mean_vec[j] for j in range(256)] for v in vecs.values()]
tot_var = sum(sum(x*x for x in row) for row in centered) / max(1, len(centered))
ev = []
for pc in top_pcs:
    v_pc = sum((sum(row[j]*pc[j] for j in range(256)))**2 for row in centered) / len(centered)
    ev.append(round(v_pc / max(1e-12, tot_var), 4))

print(json.dumps({
    "n": len(vecs),
    "mean_ms": round(t_mean, 2),
    "pcs_ms": round(t_pcs, 2),
    "proj_ms": round(t_proj, 2),
    "total_abtt_ms": round(t_mean + t_pcs + t_proj, 2),
    "total_var": round(tot_var, 4),
    "explained_var_ratios": ev,
    "mean_vec": mean_vec,
    "top_pcs": top_pcs,
}))
`,
    ],
    { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024 }
  );
  const info = JSON.parse(pyRes);
  const meanCenteredDocs = rawDocs.map(r => ({
    uid: r.uid,
    vec: centerNormalizeVec(r.vec, info.mean_vec, null),
  }));
  const abttDocs = rawDocs.map(r => ({
    uid: r.uid,
    vec: centerNormalizeVec(r.vec, info.mean_vec, info.top_pcs),
  }));
  return { info, rawDocs, meanCenteredDocs, abttDocs };
}

function measureSpaceGeometry(docs: Array<{ uid: string; vec: Float32Array }>, sampleSize = 180) {
  const step = Math.max(1, Math.floor(docs.length / sampleSize));
  const sub = docs.filter((_, i) => i % step === 0).slice(0, sampleSize);
  const pairSims: number[] = [];
  for (let i = 0; i < sub.length; i++) {
    for (let j = i + 1; j < sub.length; j++) {
      pairSims.push(dotFloat(sub[i].vec, sub[j].vec));
    }
  }
  // Hubness r_T (k=10)
  const k = 10;
  const rVals: number[] = [];
  for (let i = 0; i < sub.length; i++) {
    const sims: number[] = [];
    for (let j = 0; j < sub.length; j++) {
      if (i === j) continue;
      const d = dotFloat(sub[i].vec, sub[j].vec);
      sims.push(d > 0 ? d : 0);
    }
    sims.sort((a, b) => b - a);
    rVals.push(mean(sims.slice(0, k)));
  }
  const sortedR = [...rVals].sort((a, b) => a - b);
  const rMed = sortedR[sortedR.length >> 1];
  const rMax = sortedR[sortedR.length - 1];
  return {
    sampledDocs: sub.length,
    meanPairCos: round(mean(pairSims), 4),
    stdPairCos: round(stdDev(pairSims), 4),
    absMeanPairCos: round(mean(pairSims.map(Math.abs)), 4),
    hubMedian: round(rMed, 4),
    hubMax: round(rMax, 4),
    hubExcessMax: round(rMax - rMed, 4),
  };
}

// ---------------------------------------------------------------------------
// Main audit execution
// ---------------------------------------------------------------------------

async function main() {
  const tSuite0 = performance.now();
  console.log('=== Comprehensive Live Gemini API Audit: 7 arXiv Search Enhancements ===');

  const corpus = loadRealCorpus();
  console.log(
    `Corpus: ${corpus.totalUnits} items, ${corpus.storageAudit.totalRawVecs} vecs ` +
    `(hubs=${corpus.storageAudit.totalHubs}), rawIdx=${corpus.storageAudit.totalRawJsonBytes}B, ` +
    `flix=${corpus.storageAudit.totalFlixBytes}B, bm25p_w=${corpus.storageAudit.totalBm25pBytes}B ` +
    `(${corpus.storageAudit.bm25pPctOfRawJson}% of idx!)`
  );

  // =========================================================================
  // PRE-FETCH ALL LIVE GEMINI EMBEDDINGS (queries + sufficiency + boilerplate + contextual chapters)
  // =========================================================================
  console.log('\n[0] Fetching live gemini-embedding-2 (256d) embeddings...');
  const evalEmbedReq = EVAL_QUERIES.map(eq => ({ label: `eval_${eq.id}`, text: eq.q, mode: 'query' as const }));
  const suffEmbedReq = SUFFICIENCY_QUERIES.map(sq => ({ label: `suff_${sq.id}`, text: sq.q, mode: 'query' as const }));

  // Multi-clause embeddings for q16 + partial bridges s09..s12
  const mcTexts: Array<{ label: string; text: string; mode: 'query' }> = [];
  const mcRanges: Record<string, { start: number; count: number; clauses: string[] }> = {};
  const addMc = (id: string, q: string) => {
    const d = decomposeQueryClausesDetailed(q, { maxClauses: 4 });
    const cls = d.clauses.length >= 2 ? d.clauses : q.split(/\s+and\s+/i).map(x => x.trim());
    mcRanges[id] = { start: mcTexts.length, count: cls.length, clauses: cls };
    cls.forEach((c, idx) => mcTexts.push({ label: `mc_${id}_${idx}`, text: c, mode: 'query' }));
  };
  addMc('q16_multi_clause', EVAL_QUERIES[15].q);
  for (const sq of SUFFICIENCY_QUERIES.filter(x => x.bucket === 'partial_bridge')) {
    addMc(sq.id, sq.q);
  }

  // Idea 4: live boilerplate-spike distractor test docs
  const spikeQueryText = 'RBI standing deposit facility overnight liquidity absorption without collateral';
  const spikeDocTexts = [
    { label: 'spike_q', text: spikeQueryText, mode: 'query' as const },
    // Corroborated relevant doc (3 relevant facets + 1 neutral)
    { label: 'rel_f0', text: 'Standing Deposit Facility SDF allows banks to park surplus overnight liquidity with RBI', mode: 'document' as const },
    { label: 'rel_f1', text: 'No collateral is required for SDF under the Liquidity Adjustment Facility corridor floor', mode: 'document' as const },
    { label: 'rel_f2', text: 'SDF rate sits 25 basis points below the policy repo rate for absorbing excess funds', mode: 'document' as const },
    { label: 'rel_f3', text: 'RBI monetary policy committee reviews liquidity tools during bi-monthly meetings', mode: 'document' as const },
    // Spike distractor doc (1 matching buzzword sentence + 3 completely unrelated boilerplate/off-topic facets)
    { label: 'spk_f0', text: 'Exam syllabus keyword index: RBI standing deposit facility liquidity collateral overnight', mode: 'document' as const },
    { label: 'spk_f1', text: 'Download PDF mock test series weekly leaderboard score analysis instructions', mode: 'document' as const },
    { label: 'spk_f2', text: 'Practice English grammar comparative adjectives degrees of comparison exercise', mode: 'document' as const },
    { label: 'spk_f3', text: 'International sports tournaments cricket world cup tennis grand slam winners list', mode: 'document' as const },
  ];

  // Idea 6: Real long multi-part chapters via semantic.py slice_chapter_body
  const ctxChaptersPy = execFileSync(
    'python3',
    [
      '-c',
      `
import json, semantic
docs = [
    ("adjectives", "core/topic-mastery/sbi-po/english/adjectives.md", "SBI-PO English"),
    ("daily_brief", "core/Daily Practice Brief.md", "SBI-PO Study Plan"),
]
out = []
for key, path, prefix in docs:
    body = open(path, encoding="utf-8").read()
    leg = semantic.slice_chapter_body(1, path.split("/")[-1], body, 0, include_context_prefix=False)
    ctx = semantic.slice_chapter_body(1, path.split("/")[-1], body, 0, doc_context_prefix=prefix, include_context_prefix=True)
    out.append({
        "key": key,
        "path": path,
        "body_len": len(body),
        "leg_count": len(leg),
        "ctx_count": len(ctx),
        "leg_chars": sum(len(x[4]) for x in leg),
        "ctx_chars": sum(len(x[4]) for x in ctx),
        "leg": [{"idx": x[1], "tot": x[2], "text": x[4], "c0": x[5], "c1": x[6]} for x in leg],
        "ctx": [{"idx": x[1], "tot": x[2], "text": x[4], "c0": x[5], "c1": x[6]} for x in ctx],
    })
print(json.dumps(out))
`,
    ],
    { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 }
  );
  const ctxChapters = JSON.parse(ctxChaptersPy) as Array<{
    key: string;
    path: string;
    body_len: number;
    leg_count: number;
    ctx_count: number;
    leg_chars: number;
    ctx_chars: number;
    leg: Array<{ idx: number; tot: number; text: string; c0: number; c1: number }>;
    ctx: Array<{ idx: number; tot: number; text: string; c0: number; c1: number }>;
  }>;

  // Mid-chapter queries referencing Part-1 terms/definitions + mid-chapter body facts
  const ctxQueries = [
    { id: 'cx1_adj_p2', doc: 'adjectives', q: 'SBI-PO English adjectives 5-second optimal triggers thought-process habits mistakes', targetSpanRatio: [0.15, 0.45] },
    { id: 'cx2_adj_p4', doc: 'adjectives', q: 'adjectives mastery status tier rule cluster comparative superlative traps', targetSpanRatio: [0.35, 0.75] },
    { id: 'cx3_adj_p6', doc: 'adjectives', q: 'English adjectives practice drills error detection checklist', targetSpanRatio: [0.55, 0.98] },
    { id: 'cx4_brief_p3', doc: 'daily_brief', q: 'daily practice brief phase 1 baseline reading comprehension mock drill statements', targetSpanRatio: [0.20, 0.55] },
    { id: 'cx5_brief_p6', doc: 'daily_brief', q: 'study plan prelims mains drill questions solution explanation', targetSpanRatio: [0.50, 0.95] },
  ];

  const ctxEmbedReq: Array<{ label: string; text: string; mode: 'query' | 'document' }> = [];
  for (const ch of ctxChapters) {
    for (const s of ch.leg) ctxEmbedReq.push({ label: `ctx_${ch.key}_leg_${s.idx}`, text: s.text, mode: 'document' });
    for (const s of ch.ctx) ctxEmbedReq.push({ label: `ctx_${ch.key}_ctx_${s.idx}`, text: s.text, mode: 'document' });
  }
  for (const cq of ctxQueries) {
    ctxEmbedReq.push({ label: `ctxq_${cq.id}`, text: cq.q, mode: 'query' });
  }

  const allReq = [...evalEmbedReq, ...suffEmbedReq, ...mcTexts, ...spikeDocTexts, ...ctxEmbedReq];
  const tEmb0 = performance.now();
  const allVecsRaw = await embedMany(allReq, 6);
  const embWallMs = Math.round(performance.now() - tEmb0);

  let cur = 0;
  const evalQRaw = allVecsRaw.slice(cur, cur + evalEmbedReq.length); cur += evalEmbedReq.length;
  const suffQRaw = allVecsRaw.slice(cur, cur + suffEmbedReq.length); cur += suffEmbedReq.length;
  const mcVecsRaw = allVecsRaw.slice(cur, cur + mcTexts.length); cur += mcTexts.length;
  const spikeVecsRaw = allVecsRaw.slice(cur, cur + spikeDocTexts.length); cur += spikeDocTexts.length;
  const ctxVecsRaw = allVecsRaw.slice(cur, cur + ctxEmbedReq.length);

  // Properly center + ABTT-project query vectors using production fdeTables (meanVec + topPcs)!
  const evalQAbtt = evalQRaw.map(v => (v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : null));
  const evalQMeanOnly = evalQRaw.map(v => (v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, null) : null));
  const suffQAbtt = suffQRaw.map(v => (v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : null));
  const mcVecsAbtt = mcVecsRaw.map(v => (v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : null));

  const embOk = allVecsRaw.filter(Boolean).length;
  console.log(`  Live ${EMBED_MODEL}: ${embOk}/${allReq.length} embeddings in ${embWallMs} ms`);

  // Helper: score full corpus (lex + live ABTT dense) for controlled comparisons
  const scoreCorpusForQuery = (
    query: string,
    qVecs: Float32Array[],
    opts: { bm25PlusDelta?: number; smoothMaxTemp?: number; smoothMaxBlend?: number } = {}
  ) => {
    const qTokObj = tokenizeQuery(query.toLowerCase());
    const delta = opts.bm25PlusDelta ?? BM25_PLUS_DELTA;
    const tLex0 = performance.now();
    const scored = corpus.entries.map(e => {
      const bm = bm25fScore(e.item, qTokObj, query.toLowerCase(), corpus.idfMap, corpus.avgDocLen, undefined, { bm25PlusDelta: delta });
      return {
        it: e.item,
        docKey: getDocKey(e.item),
        isLongCompendium: e.isLongCompendium,
        bodyWordCount: e.bodyWordCount,
        docVecs: e.docVecs,
        bm: bm.score,
        hits: bm.hits || [],
        matchedQs: bm.matchedQs || [],
        lexClauseRisk: bm.lexClauseRisk || 0,
        chamfer: 0,
        clauseSims: [] as number[],
        clauseRisk: 0,
        minClauseSim: 0,
        bestFacet: '',
        spikeFlagged: false,
      };
    });
    const lexMs = performance.now() - tLex0;

    const tVec0 = performance.now();
    if (qVecs.length) {
      for (const s of scored) {
        if (!s.docVecs.length) continue;
        const ex = scoreChamferMultiVec(qVecs, s.docVecs, {
          hubPenalty: true,
          hubLambda: 0.5,
          smoothMaxTemp: opts.smoothMaxTemp ?? SMOOTH_MAX_DEFAULT_TEMP,
          smoothMaxBlend: opts.smoothMaxBlend ?? SMOOTH_MAX_DEFAULT_BLEND,
        });
        s.chamfer = ex.chamfer;
        s.clauseSims = ex.clauseSims || [];
        s.clauseRisk = ex.clauseRisk || 0;
        s.minClauseSim = ex.minClauseSim || 0;
        s.bestFacet = ex.bestFacet || '';
        s.spikeFlagged = Boolean(ex.spikeFlagged);
      }
    }
    const vecMs = performance.now() - tVec0;
    return { scored, lexMs, vecMs };
  };

  // =========================================================================
  // IDEA 1: BM25+ Lower-Bound TF Floor & Eager Weights (arXiv:2407.03618)
  // =========================================================================
  console.log('\n[Idea 1] Auditing BM25+ Lower-Bound TF Floor & Eager FLIX Weights...');
  const deltas = [0, 0.5, 0.75, 1.0];
  const idea1ByDelta: Record<string, any> = {};
  const idea1CasesByDelta: Record<string, any[]> = {};

  for (const delta of deltas) {
    const lexTimes: number[] = [];
    const mrrs: number[] = [];
    const ndcgs: number[] = [];
    const hit1s: number[] = [];
    const longScores: number[] = [];
    const shortScores: number[] = [];
    const cases: any[] = [];

    for (const eq of EVAL_QUERIES) {
      const relSet = getRelevantMask(corpus.entries, eq.matchHint);
      const { scored, lexMs } = scoreCorpusForQuery(eq.q, [], { bm25PlusDelta: delta });
      lexTimes.push(lexMs);
      const ranked = [...scored].filter(s => s.bm > 0).sort((a, b) => b.bm - a.bm);
      const keys = ranked.map(r => r.docKey);
      mrrs.push(mrrAtK(keys, relSet, 10));
      ndcgs.push(ndcgAtK(keys, relSet, 5));
      hit1s.push(hitAtK(keys, relSet, 1));
      const matchedLong = ranked.filter(r => r.isLongCompendium);
      const matchedShort = ranked.filter(r => !r.isLongCompendium);
      if (matchedLong.length) longScores.push(matchedLong[0].bm);
      if (matchedShort.length) shortScores.push(matchedShort[0].bm);
      cases.push({
        id: eq.id,
        lengthBucket: eq.kind === 'long_compendium' ? 'long_compendium' : (eq.kind === 'short_note' ? 'short_note' : 'other'),
        expectedIds: Array.from(relSet),
        retrievedIds: keys.slice(0, 5),
      });
    }
    idea1CasesByDelta[String(delta)] = cases;
    idea1ByDelta[`delta_${delta}`] = {
      delta,
      avgLexMs: round(mean(lexTimes), 3),
      mrr10: round(mean(mrrs), 4),
      ndcg5: round(mean(ndcgs), 4),
      hit1: round(mean(hit1s), 4),
      meanTopLongScore: round(mean(longScores), 3),
      meanTopShortScore: round(mean(shortScores), 3),
      longToShortRatio: round(mean(longScores) / Math.max(1e-6, mean(shortScores)), 4),
    };
  }

  // Evaluate recall delta using kb-eval-core.mjs helper
  const bm25RecallEval = evaluateBm25PlusLongVsShortRecall(
    idea1CasesByDelta['0'].map((base, idx) => ({
      id: base.id,
      lengthBucket: base.lengthBucket,
      expectedIds: base.expectedIds,
      legacyRetrievedIds: base.retrievedIds,
      bm25PlusRetrievedIds: idea1CasesByDelta[String(BM25_PLUS_DELTA)][idx].retrievedIds,
    })),
    3
  );

  // Measure eager scoreEagerBm25pBody speedup & uint8 quantization error on real shard
  const compShard = Array.from(corpus.idxShards.values()).find(s => s.items?.length >= 30);
  const compFlixRt = getFlixRuntime({ _flix: compShard._flix })!;
  const eagerSampleQ = tokenizeQuery('banking priority sector lending monetary policy repo rate');
  const tEager0 = performance.now();
  let eagerOut = new Float32Array(0);
  for (let it = 0; it < 200; it++) {
    eagerOut = compFlixRt.scoreEagerBm25pBody(eagerSampleQ.origTokens, corpus.idfMap);
  }
  const eagerMs = (performance.now() - tEager0) / 200;
  // Compare eager quantized body weight against exact float computeBm25BodyWeight on matched docs
  const compAvgDl = compShard._flix.avg_dl || corpus.avgDocLen;
  const maxQuantErrs: number[] = [];
  for (const tok of eagerSampleQ.origTokens) {
    const pairs = compFlixRt.bm25pWeights.get(tok) || [];
    for (let p = 0; p < pairs.length; p += 2) {
      const docIdx = pairs[p];
      const qVal = pairs[p + 1];
      const approxW = (qVal / 255) * compFlixRt.bm25pScale;
      const prep = prepItemBm25(compShard.items[docIdx]);
      const tf = Math.max(1, prep.bodyTfMap.get(tok) || 1);
      const lenNorm = 0.72 + 0.28 * (compFlixRt.docLens[docIdx] / Math.max(40, compAvgDl));
      const exactW = computeBm25BodyWeight(tf, lenNorm, BM25_PLUS_DELTA);
      maxQuantErrs.push(Math.abs(approxW - exactW));
    }
  }
  const tDynBody0 = performance.now();
  for (let it = 0; it < 200; it++) {
    for (const item of compShard.items) {
      bm25fScore(item, eagerSampleQ, 'banking priority sector lending monetary policy repo rate', corpus.idfMap, compAvgDl, undefined, { bm25PlusDelta: BM25_PLUS_DELTA });
    }
  }
  const dynBm25fMs = (performance.now() - tDynBody0) / 200;

  // Check pipeline.ts / server runtime wiring of eager weights
  const pipelineUsesEagerBm25p = fs.readFileSync('src/research/data/search/pipeline.ts', 'utf8').includes('scoreEagerBm25pBody');

  const bm25Top1Diffs: any[] = [];
  for (let i = 0; i < EVAL_QUERIES.length; i++) {
    const b0 = idea1CasesByDelta['0'][i];
    const b75 = idea1CasesByDelta[String(BM25_PLUS_DELTA)][i];
    if (b0.retrievedIds[0] !== b75.retrievedIds[0]) {
      bm25Top1Diffs.push({
        id: b0.id,
        kind: b0.lengthBucket,
        delta0Top1: b0.retrievedIds[0],
        delta75Top1: b75.retrievedIds[0],
        delta0Rel: b0.expectedIds.includes(b0.retrievedIds[0]),
        delta75Rel: b75.expectedIds.includes(b75.retrievedIds[0]),
      });
    }
  }
  console.log(
    `  BM25+ delta=0 MRR=${idea1ByDelta.delta_0.mrr10} vs 0.75 MRR=${idea1ByDelta['delta_0.75'].mrr10} | ` +
    `top1Diffs=${bm25Top1Diffs.length} | bm25p_w=${corpus.storageAudit.totalBm25pBytes}B (${corpus.storageAudit.bm25pPctOfRawJson}% of raw idx) | eagerWired=${pipelineUsesEagerBm25p}`
  );

  // =========================================================================
  // IDEA 2: "Fusion Tax" Guard via ECDF & Dominance Bypass (arXiv:2610.30612)
  // =========================================================================
  console.log('\n[Idea 2] Auditing Fusion Tax Guard (DBSF vs ECDF + Dominance Bypass)...');
  const fusionModes = [
    { name: 'dbsf_guard_off', scoreNorm: 'dbsf' as const, guard: false },
    { name: 'dbsf_guard_on', scoreNorm: 'dbsf' as const, guard: true },
    { name: 'ecdf_guard_off', scoreNorm: 'ecdf' as const, guard: false },
    { name: 'ecdf_guard_on', scoreNorm: 'ecdf' as const, guard: true },
  ];
  const fusionResults: Record<string, any> = {};
  const fusionRankedByMode: Record<string, string[][]> = {};
  const fusionBypassQueries: Record<string, string[]> = {};

  for (const fm of fusionModes) {
    const mrrs: number[] = [];
    const ndcgs: number[] = [];
    const hit1s: number[] = [];
    const bypasses: string[] = [];
    const rankedList: string[][] = [];

    for (let qi = 0; qi < EVAL_QUERIES.length; qi++) {
      const eq = EVAL_QUERIES[qi];
      const qv = evalQAbtt[qi];
      if (!qv) continue;
      const relSet = getRelevantMask(corpus.entries, eq.matchHint);
      const { scored } = scoreCorpusForQuery(eq.q, [qv]);
      const pool = scored.filter(s => s.bm > 0 || s.chamfer >= 0.25);
      const metaOut: any = {};
      const fused = rrfFuseCandidates(pool.map(x => ({ ...x })), true, {
        intent: 'search',
        query: eq.q,
        scoreNorm: fm.scoreNorm,
        fusionTaxGuard: fm.guard,
        weakestLinkGuard: true,
        metaOut,
      });
      if (metaOut.fusionTaxBypass) bypasses.push(`${eq.id}:${metaOut.fusionTaxBypass}`);
      const keys = fused.map(c => c.docKey);
      rankedList.push(keys.slice(0, 5));
      mrrs.push(mrrAtK(keys, relSet, 10));
      ndcgs.push(ndcgAtK(keys, relSet, 5));
      hit1s.push(hitAtK(keys, relSet, 1));
    }
    fusionRankedByMode[fm.name] = rankedList;
    fusionBypassQueries[fm.name] = bypasses;
    fusionResults[fm.name] = {
      mrr10: round(mean(mrrs), 4),
      ndcg5: round(mean(ndcgs), 4),
      hit1: round(mean(hit1s), 4),
      bypassTriggers: bypasses.length,
      bypassQueries: bypasses,
    };
  }

  // Per-query win/loss vs baseline dbsf_guard_off
  const fusionWinLoss: Record<string, any> = {};
  for (const fm of fusionModes.slice(1)) {
    fusionWinLoss[fm.name] = evaluateFusionTaxWinLoss(
      EVAL_QUERIES.map((eq, idx) => ({
        id: eq.id,
        expectedIds: Array.from(getRelevantMask(corpus.entries, eq.matchHint)),
        baselineIds: fusionRankedByMode['dbsf_guard_off'][idx] || [],
        candidateIds: fusionRankedByMode[fm.name][idx] || [],
      })),
      5
    );
  }

  // Complexity scaling: DBSF vs ECDF
  const normScaling: Record<string, any> = {};
  for (const n of [84, 500, 2000]) {
    const arr = Array.from({ length: n }, (_, i) => (i % 5 === 0 ? 0 : 1 + ((i * 37) % 100) * 0.23));
    const iters = n <= 500 ? 500 : 100;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) normalizeDbsf(arr);
    const dbsfUs = ((performance.now() - t0) * 1000) / iters;

    const t1 = performance.now();
    for (let i = 0; i < iters; i++) normalizeEmpiricalCdf(arr);
    const ecdfUs = ((performance.now() - t1) * 1000) / iters;

    const t2 = performance.now();
    for (let i = 0; i < iters; i++) assessChannelQuality(arr, 'lex');
    const aqUs = ((performance.now() - t2) * 1000) / iters;

    normScaling[`N${n}`] = {
      dbsfUs: round(dbsfUs, 2),
      ecdfUs: round(ecdfUs, 2),
      ecdfToDbsfRatio: round(ecdfUs / Math.max(0.01, dbsfUs), 2),
      assessQualityUs: round(aqUs, 2),
    };
  }

  // Synthetic heavy-tail & dominance spike test
  const spikeFaultPool = () => [
    { it: { doc_id: 'exact', title: 'Exact Target', date: '2026-01-01' }, bm: 12.0, chamfer: 0, clauseRisk: 0, lexClauseRisk: 0 },
    { it: { doc_id: 'd1', title: 'Dense Noise 1', date: '2026-01-01' }, bm: 5.5, chamfer: 0.62, clauseRisk: 0, lexClauseRisk: 0 },
    { it: { doc_id: 'd2', title: 'Dense Noise 2', date: '2026-01-01' }, bm: 4.0, chamfer: 0.60, clauseRisk: 0, lexClauseRisk: 0 },
    { it: { doc_id: 'd3', title: 'Dense Noise 3', date: '2026-01-01' }, bm: 3.5, chamfer: 0.59, clauseRisk: 0, lexClauseRisk: 0 },
    { it: { doc_id: 'd4', title: 'Dense Noise 4', date: '2026-01-01' }, bm: 3.0, chamfer: 0.58, clauseRisk: 0, lexClauseRisk: 0 },
    { it: { doc_id: 'd5', title: 'Dense Noise 5', date: '2026-01-01' }, bm: 2.5, chamfer: 0.57, clauseRisk: 0, lexClauseRisk: 0 },
  ];
  const fOffMeta: any = {};
  const fOnMeta: any = {};
  const fOff = rrfFuseCandidates(spikeFaultPool(), true, { fusionTaxGuard: false, weakestLinkGuard: false, metaOut: fOffMeta });
  const fOn = rrfFuseCandidates(spikeFaultPool(), true, { fusionTaxGuard: true, weakestLinkGuard: false, metaOut: fOnMeta });
  const ecdfHeavyTailPool = [
    { it: { doc_id: 'outlier', title: 'Outlier', date: '2026-01-01' }, bm: 42.0, chamfer: 0.55 },
    { it: { doc_id: 'runner', title: 'Runner', date: '2026-01-01' }, bm: 8.5, chamfer: 0.55 },
    { it: { doc_id: 'mid1', title: 'Mid1', date: '2026-01-01' }, bm: 5.0, chamfer: 0.55 },
    { it: { doc_id: 'mid2', title: 'Mid2', date: '2026-01-01' }, bm: 4.8, chamfer: 0.55 },
    { it: { doc_id: 'low1', title: 'Low1', date: '2026-01-01' }, bm: 2.1, chamfer: 0.55 },
  ];
  const dbsfTail = normalizeDbsf(ecdfHeavyTailPool.map(x => x.bm));
  const ecdfTail = normalizeEmpiricalCdf(ecdfHeavyTailPool.map(x => x.bm));

  console.log(
    `  DBSF(off): MRR=${fusionResults.dbsf_guard_off.mrr10} | DBSF(on): MRR=${fusionResults.dbsf_guard_on.mrr10} (bypasses=${fusionResults.dbsf_guard_on.bypassTriggers}) | ` +
    `ECDF(off): MRR=${fusionResults.ecdf_guard_off.mrr10} (W/L/T=${fusionWinLoss.ecdf_guard_off.wins}/${fusionWinLoss.ecdf_guard_off.losses}/${fusionWinLoss.ecdf_guard_off.ties}) | ` +
    `ECDF(on): MRR=${fusionResults.ecdf_guard_on.mrr10} (W/L/T=${fusionWinLoss.ecdf_guard_on.wins}/${fusionWinLoss.ecdf_guard_on.losses}/${fusionWinLoss.ecdf_guard_on.ties})`
  );

  // =========================================================================
  // IDEA 3: All-but-the-Top (ABTT) Dominant-PC Removal (arXiv:1702.01417)
  // =========================================================================
  console.log('\n[Idea 3] Auditing ABTT Dominant-PC Removal on raw tracker/embeddings...');
  const rawDocs = decodePyRawEmbeddings();
  const abtt = buildAbttSpaces(rawDocs);

  const geomRaw = measureSpaceGeometry(abtt.rawDocs);
  const geomMean = measureSpaceGeometry(abtt.meanCenteredDocs);
  const geomAbtt = measureSpaceGeometry(abtt.abttDocs);

  // Online query projection latency (µs/call)
  const sampleQ = evalQRaw[0] || new Float32Array(256).fill(0.0625);
  const tMeanQ0 = performance.now();
  for (let i = 0; i < 5000; i++) centerNormalizeVec(sampleQ, abtt.info.mean_vec, null);
  const meanQueryUs = ((performance.now() - tMeanQ0) * 1000) / 5000;

  const tAbttQ0 = performance.now();
  for (let i = 0; i < 5000; i++) centerNormalizeVec(sampleQ, abtt.info.mean_vec, abtt.info.top_pcs);
  const abttQueryUs = ((performance.now() - tAbttQ0) * 1000) / 5000;

  // Live retrieval comparison across Raw vs Mean-Centered vs ABTT-2 on same real raw embeddings!
  // Map UIDs to doc hints
  const abttUidMatch = (uid: string, hint: RegExp): boolean => {
    const low = uid.toLowerCase();
    if (hint.source.includes('adjective')) return low.includes('adjective');
    if (hint.source.includes('mcp')) return low.includes('mcp');
    if (hint.source.includes('github')) return low.includes('github');
    if (hint.source.includes('routing')) return low.includes('routing') || low.includes('two-step');
    return low.includes('document.md') || low.includes('general');
  };
  const spaceSpecs = [
    { name: 'raw', docs: abtt.rawDocs, proj: (v: Float32Array) => v },
    { name: 'mean_only', docs: abtt.meanCenteredDocs, proj: (v: Float32Array) => centerNormalizeVec(v, abtt.info.mean_vec, null) },
    { name: 'abtt_top2', docs: abtt.abttDocs, proj: (v: Float32Array) => centerNormalizeVec(v, abtt.info.mean_vec, abtt.info.top_pcs) },
  ];
  const abttRetrieval: Record<string, any> = {};
  const abttSpaceTop1s: Record<string, string[]> = {};
  const abttQuerySet = EVAL_QUERIES.filter(q => ['q01_rbi_mpc', 'q02_banking_psl', 'q03_budget_deficit', 'q04_govt_schemes', 'q05_awards', 'q06_sports', 'q07_intl_hq', 'q08_polity', 'q12_adjectives_short', 'q13_paraphrase_cb'].includes(q.id));
  for (const sp of spaceSpecs) {
    const margins: number[] = [];
    const top1Sims: number[] = [];
    const top10Spreads: number[] = [];
    const top1s: string[] = [];
    let adjHit = 0;
    for (const eq of abttQuerySet) {
      const qi = EVAL_QUERIES.findIndex(x => x.id === eq.id);
      const qRaw = evalQRaw[qi];
      if (!qRaw) continue;
      const qv = sp.proj(qRaw);
      const sims = sp.docs.map(d => ({ uid: d.uid, s: dotFloat(qv, d.vec) })).sort((a, b) => b.s - a.s);
      top1s.push(sims[0].uid);
      top1Sims.push(sims[0].s);
      margins.push(sims[0].s - sims[4].s);
      top10Spreads.push(sims[0].s - sims[9].s);
      if (eq.id === 'q12_adjectives_short' && sims.slice(0, 3).some(x => abttUidMatch(x.uid, eq.matchHint))) adjHit = 1;
    }
    abttSpaceTop1s[sp.name] = top1s;
    abttRetrieval[sp.name] = {
      meanTop1Cos: round(mean(top1Sims), 4),
      meanTop1To5Margin: round(mean(margins), 4),
      meanTop1To10Margin: round(mean(top10Spreads), 4),
      adjectivesHit3: adjHit,
      top1OverlapWithRaw: sp.name === 'raw' ? abttQuerySet.length : top1s.filter((u, i) => u === abttSpaceTop1s.raw[i]).length,
    };
  }
  console.log(
    `  Offline ABTT (${abtt.info.n}×256d): ${abtt.info.total_abtt_ms}ms (PCs=${abtt.info.pcs_ms}ms, expVar=${JSON.stringify(abtt.info.explained_var_ratios)}) | ` +
    `MeanPairCos: raw=${geomRaw.meanPairCos} → mean=${geomMean.meanPairCos} → abtt2=${geomAbtt.meanPairCos} | ` +
    `Top1-5 margin: raw=${abttRetrieval.raw.meanTop1To5Margin} → mean=${abttRetrieval.mean_only.meanTop1To5Margin} → abtt2=${abttRetrieval.abtt_top2.meanTop1To5Margin}`
  );

  // =========================================================================
  // IDEA 4: Smooth-MaxSim (LogSumExp) (arXiv:2604.05253)
  // =========================================================================
  console.log('\n[Idea 4] Auditing Smooth-MaxSim (LogSumExp) spike resilience & soundness...');
  const spQ = spikeVecsRaw[0] ? centerNormalizeVec(spikeVecsRaw[0], corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : null;
  const relDoc = spikeVecsRaw.slice(1, 5).map(v => ({ f: 'concept', d: v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : new Float32Array(256) }));
  const spkDoc = spikeVecsRaw.slice(5, 9).map(v => ({ f: 'boilerplate', d: v ? centerNormalizeVec(v, corpus.fdeTables.meanVec, corpus.fdeTables.topPcs) : new Float32Array(256) }));

  const smoothGrid: any[] = [];
  if (spQ) {
    for (const beta of [0, 0.2, 0.35, 0.6, 1.0]) {
      const r = scoreChamferMultiVec([spQ], relDoc, { smoothMaxTemp: 0.2, smoothMaxBlend: beta });
      const s = scoreChamferMultiVec([spQ], spkDoc, { smoothMaxTemp: 0.2, smoothMaxBlend: beta });
      smoothGrid.push({
        tau: 0.2,
        beta,
        corroboratedScore: round(r.chamfer, 4),
        spikeScore: round(s.chamfer, 4),
        marginRelMinusSpike: round(r.chamfer - s.chamfer, 4),
        relWins: r.chamfer > s.chamfer,
      });
    }
  }

  // Real corpus Hard vs Smooth-MaxSim (default τ=0.20, β=0.35) + upper-bound soundness check
  let hardSmoothTop1Flips = 0;
  let totalCheckedPairs = 0;
  let boundViolations = 0;
  let hardTotalMs = 0;
  let smoothTotalMs = 0;
  const overlaps: number[] = [];
  const top1Drops: number[] = [];
  let maxDrop = 0;

  for (let qi = 0; qi < EVAL_QUERIES.length; qi++) {
    const qv = evalQAbtt[qi];
    if (!qv) continue;
    const hRes: Array<{ key: string; sc: number }> = [];
    const sRes: Array<{ key: string; sc: number }> = [];
    for (const e of corpus.entries) {
      if (!e.docVecs.length) continue;
      totalCheckedPairs++;
      const t0 = performance.now();
      const h = scoreChamferMultiVec([qv], e.docVecs, { hubPenalty: true, hubLambda: 0.5, smoothMaxTemp: 0, smoothMaxBlend: 0 });
      hardTotalMs += performance.now() - t0;
      const t1 = performance.now();
      const sm = scoreChamferMultiVec([qv], e.docVecs, { hubPenalty: true, hubLambda: 0.5, smoothMaxTemp: SMOOTH_MAX_DEFAULT_TEMP, smoothMaxBlend: SMOOTH_MAX_DEFAULT_BLEND });
      smoothTotalMs += performance.now() - t1;
      if (sm.chamfer > h.chamfer + 1e-6) boundViolations++;
      hRes.push({ key: getDocKey(e.item), sc: h.chamfer });
      sRes.push({ key: getDocKey(e.item), sc: sm.chamfer });
    }
    hRes.sort((a, b) => b.sc - a.sc);
    sRes.sort((a, b) => b.sc - a.sc);
    if (hRes[0]?.key !== sRes[0]?.key) hardSmoothTop1Flips++;
    const hSet = new Set(hRes.slice(0, 5).map(x => x.key));
    overlaps.push(sRes.slice(0, 5).filter(x => hSet.has(x.key)).length);
    const drop = (hRes[0]?.sc || 0) - (sRes[0]?.sc || 0);
    top1Drops.push(drop);
    if (drop > maxDrop) maxDrop = drop;
  }

  // Note: synthetic scaling across nDoc=1, 4, 12, 32
  const smoothScale: Record<string, any> = {};
  for (const nDoc of [4, 12, 32]) {
    const dv = Array.from({ length: nDoc }, (_, i) => ({ f: 'concept', d: normalizeUnit(Array.from({ length: 256 }, (__, k) => Math.sin(i * 13 + k * 0.7))) }));
    const qv = [normalizeUnit(Array.from({ length: 256 }, (_, k) => Math.cos(k * 0.3)))];
    const iters = 1000;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) scoreChamferMultiVec(qv, dv, { smoothMaxTemp: 0, smoothMaxBlend: 0 });
    const hUs = ((performance.now() - t0) * 1000) / iters;
    const t1 = performance.now();
    for (let i = 0; i < iters; i++) scoreChamferMultiVec(qv, dv, { smoothMaxTemp: 0.2, smoothMaxBlend: 0.35 });
    const sUs = ((performance.now() - t1) * 1000) / iters;
    smoothScale[`nDoc_${nDoc}`] = { hardUs: round(hUs, 2), smoothUs: round(sUs, 2), overheadPct: round(((sUs - hUs) / Math.max(0.01, hUs)) * 100, 1) };
  }
  console.log(
    `  Real corpus (${totalCheckedPairs} pairs): boundViolations=${boundViolations}, top1Flips=${hardSmoothTop1Flips}/${EVAL_QUERIES.length}, ` +
    `avgTop5Overlap=${round(mean(overlaps), 2)}/5, avgTop1Drop=${round(mean(top1Drops), 4)} | ` +
    `ms: hard=${round(hardTotalMs, 2)} → smooth=${round(smoothTotalMs, 2)} (+${round(((smoothTotalMs - hardTotalMs) / Math.max(0.01, hardTotalMs)) * 100, 1)}%)`
  );

  // =========================================================================
  // IDEA 5: CCBQP (Frank-Wolfe) Set Selection vs Greedy MMR (arXiv:2604.02554)
  // =========================================================================
  console.log('\n[Idea 5] Auditing CCBQP Frank-Wolfe vs Greedy MMR...');
  let ccbqpDiffCount = 0;
  let ccbqpIntegralCount = 0;
  let ccbqpTotalSelected = 0;
  const mmrRelMeans: number[] = [];
  const ccbqpRelMeans: number[] = [];
  const mmrBucketCounts: number[] = [];
  const ccbqpBucketCounts: number[] = [];
  const mmrBaseCounts: number[] = [];
  const ccbqpBaseCounts: number[] = [];
  const mmrTimes: number[] = [];
  const ccbqpTimes: number[] = [];
  const ccbqpDiffCases: Array<{ id: string; q: string; mmr: any[]; ccbqp: any[] }> = [];

  for (let qi = 0; qi < EVAL_QUERIES.length; qi++) {
    const eq = EVAL_QUERIES[qi];
    const qv = evalQAbtt[qi];
    if (!qv) continue;
    const { scored } = scoreCorpusForQuery(eq.q, [qv]);
    const pool = rrfFuseCandidates(scored.filter(s => s.bm > 0 || s.chamfer >= 0.25), true, {
      intent: 'search',
      query: eq.q,
    }).slice(0, 20);

    const tM0 = performance.now();
    const mmr = selectDiverseCandidates(pool, { maxSelect: 5, adaptiveK: false, selectionMode: 'mmr' });
    mmrTimes.push(performance.now() - tM0);

    const tC0 = performance.now();
    const ccbqp = selectDiverseCandidates(pool, { maxSelect: 5, adaptiveK: false, selectionMode: 'ccbqp', ccbqpIterations: 20 });
    ccbqpTimes.push(performance.now() - tC0);

    const mmrKeys = mmr.map(x => getDocKey(x.it));
    const ccbqpKeys = ccbqp.map(x => getDocKey(x.it));
    const sameSet = mmrKeys.length === ccbqpKeys.length && mmrKeys.every(k => ccbqpKeys.includes(k));
    if (!sameSet) {
      ccbqpDiffCount++;
      ccbqpDiffCases.push({ id: eq.id, q: eq.q, mmr, ccbqp });
    }
    for (const c of ccbqp) {
      ccbqpTotalSelected++;
      const w = Number(c.ccbqpWeight ?? 0);
      if (w >= 0.99 || w <= 0.01) ccbqpIntegralCount++;
    }
    mmrRelMeans.push(mean(mmr.map(x => Number(x.rrf || 0))));
    ccbqpRelMeans.push(mean(ccbqp.map(x => Number(x.rrf || 0))));
    mmrBucketCounts.push(new Set(mmr.map(x => x.diversityBucket)).size);
    ccbqpBucketCounts.push(new Set(ccbqp.map(x => x.diversityBucket)).size);
    mmrBaseCounts.push(new Set(mmr.map(x => String(x.it?.doc_id || '').split('#')[0])).size);
    ccbqpBaseCounts.push(new Set(ccbqp.map(x => String(x.it?.doc_id || '').split('#')[0])).size);
  }

  // Scaling benchmark for MMR vs CCBQP (N = 10, 20, 40, 80)
  const divScaling: Record<string, any> = {};
  for (const n of [10, 20, 40, 80]) {
    const synthPool = Array.from({ length: n }, (_, i) => ({
      rrf: 1 - i / (n + 5),
      it: {
        doc_id: `doc_${i % Math.max(4, n >> 1)}`,
        url: `kb://doc_${i}`,
        subject: ['ga', 'english', 'quant', 'reasoning'][i % 4],
        kind: ['compendium', 'session_digest', 'topic_mastery', 'kb_pattern'][i % 4],
        outcome: i % 3 === 0 ? 'BOTTLENECK' : 'PASS',
        title: `Topic ${i % 8} banking awareness monetary policy rule ${i}`,
        summary: `Section covering reserve ratio liquidity norm and exam pattern variant ${i % 7}.`,
      },
    }));
    const iters = n <= 40 ? 200 : 50;
    const t0 = performance.now();
    for (let it = 0; it < iters; it++) selectDiverseCandidates(synthPool, { maxSelect: 5, adaptiveK: false, selectionMode: 'mmr' });
    const mmrMs = (performance.now() - t0) / iters;
    const t1 = performance.now();
    for (let it = 0; it < iters; it++) selectDiverseCandidates(synthPool, { maxSelect: 5, adaptiveK: false, selectionMode: 'ccbqp', ccbqpIterations: 20 });
    const ccMs = (performance.now() - t1) / iters;
    divScaling[`N${n}`] = { mmrMs: round(mmrMs, 3), ccbqpMs: round(ccMs, 3), ratio: round(ccMs / Math.max(1e-6, mmrMs), 2) };
  }

  // Live Gemini judge on up to 3 queries where CCBQP and MMR actually differ
  const ccbqpJudgeVerdicts: any[] = [];
  for (const dc of ccbqpDiffCases.slice(0, 3)) {
    const fmt = (arr: any[]) => arr.map((c, i) => `[${i + 1}] ${c.it?.title || ''} — ${String(c.it?.summary || '').slice(0, 140)}`).join('\n');
    const prompt = `Compare two top-5 retrieved study document sets for the query: "${dc.q}"\n\nSET A:\n${fmt(dc.mmr)}\n\nSET B:\n${fmt(dc.ccbqp)}\n\nWhich set offers better combined relevance AND non-redundant diverse coverage? Return JSON.`;
    const j = await callJudge({
      label: `ccbqp_judge_${dc.id}`,
      prompt,
      schema: {
        type: 'object',
        properties: {
          winner: { type: 'string', description: 'A, B, or TIE' },
          reason: { type: 'string' },
        },
        required: ['winner', 'reason'],
      },
    });
    ccbqpJudgeVerdicts.push({
      id: dc.id,
      winner: j.parsed?.winner || 'UNKNOWN',
      mapped: j.parsed?.winner === 'A' ? 'mmr' : (j.parsed?.winner === 'B' ? 'ccbqp' : 'tie'),
      reason: String(j.parsed?.reason || '').slice(0, 140),
    });
  }
  console.log(
    `  Diff sets: ${ccbqpDiffCount}/${EVAL_QUERIES.length} | Integrality(>=0.99 or <=0.01): ${ccbqpIntegralCount}/${ccbqpTotalSelected} | ` +
    `UniqueBuckets: MMR=${round(mean(mmrBucketCounts), 2)} vs CCBQP=${round(mean(ccbqpBucketCounts), 2)} | ` +
    `AvgMs: MMR=${round(mean(mmrTimes), 3)} vs CCBQP=${round(mean(ccbqpTimes), 3)} | ` +
    `Judge=${ccbqpJudgeVerdicts.map(v => `${v.id}:${v.mapped}`).join(', ')}`
  );

  // =========================================================================
  // IDEA 6: Deterministic Contextual Prefixes (arXiv:2409.04701 / 2504.19754)
  // =========================================================================
  console.log('\n[Idea 6] Auditing Deterministic Contextual Prefixes (semantic.py + live embeddings)...');
  let ctxCursor = 0;
  const ctxChapterVecs: Record<string, { leg: Float32Array[]; ctx: Float32Array[] }> = {};
  for (const ch of ctxChapters) {
    const legVecs = ctxVecsRaw.slice(ctxCursor, ctxCursor + ch.leg.length).map(v => v || new Float32Array(256));
    ctxCursor += ch.leg.length;
    const ctxVecs = ctxVecsRaw.slice(ctxCursor, ctxCursor + ch.ctx.length).map(v => v || new Float32Array(256));
    ctxCursor += ch.ctx.length;
    ctxChapterVecs[ch.key] = { leg: legVecs, ctx: ctxVecs };
  }
  const ctxQVecs = ctxVecsRaw.slice(ctxCursor, ctxCursor + ctxQueries.length).map(v => v || new Float32Array(256));

  const ctxEvalDetails: any[] = [];
  let legHit1 = 0, ctxHit1 = 0, legHit3 = 0, ctxHit3 = 0;
  const legMrrs: number[] = [], ctxMrrs: number[] = [];
  const legMargins: number[] = [], ctxMargins: number[] = [];
  for (let i = 0; i < ctxQueries.length; i++) {
    const cq = ctxQueries[i];
    const ch = ctxChapters.find(c => c.key === cq.doc)!;
    const qv = ctxQVecs[i];
    const evalMode = (slices: typeof ch.leg, vecs: Float32Array[]) => {
      const scored = slices.map((s, idx) => {
        const midRatio = ((s.c0 + s.c1) * 0.5) / Math.max(1, ch.body_len);
        const rel = midRatio >= cq.targetSpanRatio[0] && midRatio <= cq.targetSpanRatio[1];
        return { idx: s.idx, sim: dotFloat(qv, vecs[idx]), rel, midRatio: round(midRatio, 2) };
      }).sort((a, b) => b.sim - a.sim);
      const hit1 = scored[0]?.rel ? 1 : 0;
      const hit3 = scored.slice(0, 3).some(x => x.rel) ? 1 : 0;
      const rank = scored.findIndex(x => x.rel);
      const mrr = rank >= 0 ? 1 / (rank + 1) : 0;
      const margin = scored.length >= 2 ? scored[0].sim - scored[1].sim : 0;
      return { hit1, hit3, mrr, margin, top1Sim: round(scored[0]?.sim || 0, 4), top1Idx: scored[0]?.idx };
    };
    const l = evalMode(ch.leg, ctxChapterVecs[ch.key].leg);
    const c = evalMode(ch.ctx, ctxChapterVecs[ch.key].ctx);
    legHit1 += l.hit1; ctxHit1 += c.hit1;
    legHit3 += l.hit3; ctxHit3 += c.hit3;
    legMrrs.push(l.mrr); ctxMrrs.push(c.mrr);
    legMargins.push(l.margin); ctxMargins.push(c.margin);
    ctxEvalDetails.push({ id: cq.id, doc: cq.doc, legacy: l, contextual: c });
  }
  const totalLegSlices = ctxChapters.reduce((a, c) => a + c.leg_count, 0);
  const totalCtxSlices = ctxChapters.reduce((a, c) => a + c.ctx_count, 0);
  const totalLegChars = ctxChapters.reduce((a, c) => a + c.leg_chars, 0);
  const totalCtxChars = ctxChapters.reduce((a, c) => a + c.ctx_chars, 0);
  console.log(
    `  Slices: ${totalLegSlices} → ${totalCtxSlices} (+${round(((totalCtxSlices - totalLegSlices) / totalLegSlices) * 100, 1)}%), ` +
    `Chars: ${totalLegChars} → ${totalCtxChars} (+${round(((totalCtxChars - totalLegChars) / totalLegChars) * 100, 1)}%) | ` +
    `MRR: legacy=${round(mean(legMrrs), 3)} → ctx=${round(mean(ctxMrrs), 3)}`
  );

  // =========================================================================
  // IDEA 7: Zero-LLM Retrieval Sufficiency Gate (arXiv:2411.06037 / 2511.09803)
  // =========================================================================
  console.log('\n[Idea 7] Auditing Zero-LLM Retrieval Sufficiency Gate (live pipeline + Gemini judge)...');
  const suffRows: any[] = [];
  for (let i = 0; i < SUFFICIENCY_QUERIES.length; i++) {
    const sq = SUFFICIENCY_QUERIES[i];
    const qv = suffQAbtt[i];
    const mcInfo = mcRanges[sq.id];
    const qVecsForPipe = mcInfo
      ? [qv, ...mcVecsAbtt.slice(mcInfo.start, mcInfo.start + mcInfo.count)].filter((v): v is Float32Array => Boolean(v))
      : (qv ? [qv] : []);
    const res = await runHybridSearchPipeline(
      {
        query: sq.q,
        intent: 'search',
        includeMisc: true,
        queryVecs: qVecsForPipe,
        filterEnabled: false,
        enableResidualHop: sq.bucket === 'partial_bridge',
      },
      corpus.makePipelineAdapters()
    );
    const gate = res.retrievalSufficiency;
    const top5Snippets = (res.candidates || []).slice(0, 5).map((c: any, idx: number) => {
      const it = c.it || {};
      const parts = [String(it.summary || '').slice(0, 600)];
      if (Array.isArray(it.questions) && it.questions.length) {
        parts.push(`Questions: ${it.questions.slice(0, 3).map((q: any) => String(q || '').slice(0, 120)).join(' | ')}`);
      }
      if (Array.isArray(it.keywords) && it.keywords.length) {
        parts.push(`Keywords: ${it.keywords.slice(0, 12).join(', ')}`);
      }
      return `[${idx + 1}] ${it.title || 'Untitled'}: ${parts.filter(Boolean).join(' — ')}`;
    }).join('\n');
    const jPrompt =
      `You are a strict retrieval sufficiency judge. Given ONLY the excerpts below, ` +
      `is there SUFFICIENT factual evidence to accurately answer ALL parts of the user query without guessing?\n\n` +
      `Query: "${sq.q}"\n\nExcerpts:\n${top5Snippets || '(no results)'}\n\nReturn JSON.`;
    const j = await callJudge({
      label: `suff_judge_${sq.id}`,
      prompt: jPrompt,
      schema: {
        type: 'object',
        properties: {
          sufficient: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['sufficient', 'reason'],
      },
    });
    const judgeSuff = Boolean(j.parsed?.sufficient);
    suffRows.push({
      id: sq.id,
      bucket: sq.bucket,
      groundTruth: sq.expected === 'sufficient',
      geminiJudge: judgeSuff,
      gateScore: gate.score,
      gatePred: gate.sufficient,
      gateReason: gate.reason,
      signals: gate.signals,
      top1Title: res.candidates?.[0]?.it?.title?.slice(0, 60) || '',
      top1Bm: round(Number(res.candidates?.[0]?.bm || 0), 2),
      top1Ch: round(Number(res.candidates?.[0]?.chamfer || 0), 3),
    });
  }

  const evalGateAt = (thresh: number, labelKey: 'groundTruth' | 'geminiJudge') => {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    for (const r of suffRows) {
      const truth = Boolean(r[labelKey]);
      const pred = thresh === 0.48
        ? Boolean(r.gatePred)
        : (r.gateScore >= thresh && r.signals.top1Strength >= 0.45 && (r.bucket !== 'partial_bridge' || r.signals.clauseCoverage >= 0.25));
      if (truth && pred) tp++;
      else if (!truth && pred) fp++;
      else if (!truth && !pred) tn++;
      else fn++;
    }
    const prec = tp + fp ? tp / (tp + fp) : 0;
    const rec = tp + fn ? tp / (tp + fn) : 0;
    const f1 = prec + rec ? (2 * prec * rec) / (prec + rec) : 0;
    const fsr = fp + tn ? fp / (fp + tn) : 0;
    const fir = fn + tp ? fn / (fn + tp) : 0;
    return { threshold: thresh, tp, fp, tn, fn, accuracy: round((tp + tn) / suffRows.length, 3), precision: round(prec, 3), recall: round(rec, 3), f1: round(f1, 3), falseSufficientRate: round(fsr, 3), falseInsufficientRate: round(fir, 3) };
  };

  // Split-conformal calibration using negative (out_of_kb + partial_bridge) scores
  const negScores = suffRows.filter(r => !r.groundTruth).map(r => r.gateScore);
  const tau10 = calibrateSufficiencyThreshold(negScores, 0.10);
  const tau20 = calibrateSufficiencyThreshold(negScores, 0.20);
  const calReport = calibrateSufficiencyGateFromCases(
    suffRows.map(r => ({ id: r.id, hasSufficientEvidence: r.groundTruth, sufficiencyScore: r.gateScore })),
    { alpha: 0.15 }
  );

  // Latency overhead of evaluateRetrievalSufficiency
  const tSuff0 = performance.now();
  const sampleCands = Array.from({ length: 84 }, (_, i) => ({ rrf: 0.12 - i * 0.001, bm: Math.max(0, 14 - i * 0.3), chamfer: Math.max(0, 0.72 - i * 0.008) }));
  for (let i = 0; i < 2000; i++) evaluateRetrievalSufficiency({ candidates: sampleCands, useVectors: true, isMultiClause: true, minClauseSim: 0.41 });
  const suffGateUs = ((performance.now() - tSuff0) * 1000) / 2000;

  // AUROC
  const posS = suffRows.filter(r => r.groundTruth).map(r => r.gateScore);
  let aucWins = 0, aucPairs = 0;
  for (const p of posS) for (const n of negScores) {
    aucPairs++;
    if (p > n) aucWins += 1;
    else if (p === n) aucWins += 0.5;
  }
  const auroc = aucPairs ? round(aucWins / aucPairs, 4) : 0;

  const gateGt048 = evalGateAt(0.48, 'groundTruth');
  const gateJudge048 = evalGateAt(0.48, 'geminiJudge');
  const gateCal10 = evalGateAt(tau10, 'groundTruth');
  const gateCal20 = evalGateAt(tau20, 'groundTruth');
  console.log(
    `  AUROC=${auroc} | τ=0.48 (vs GT): Acc=${gateGt048.accuracy}, FSR=${gateGt048.falseSufficientRate}, FIR=${gateGt048.falseInsufficientRate} | ` +
    `τ=0.48 (vs GeminiJudge): Acc=${gateJudge048.accuracy}, FSR=${gateJudge048.falseSufficientRate} | ` +
    `Conformal τ(α=0.10)=${tau10} (FSR=${gateCal10.falseSufficientRate}) | ${round(suffGateUs, 2)} µs/call`
  );

  // =========================================================================
  // Aggregate API telemetry & write full JSON report
  // =========================================================================
  const embedCalls = callLogs.filter(c => c.kind === 'embed');
  const judgeCalls = callLogs.filter(c => c.kind === 'judge');
  const report = {
    meta: {
      date: new Date().toISOString(),
      suiteWallMs: Math.round(performance.now() - tSuite0),
      embedModel: EMBED_MODEL,
      judgeModel: JUDGE_MODEL,
      embedCallsTotal: embedCalls.length,
      embedCallsOk: embedCalls.filter(c => c.ok).length,
      embedAvgLatencyMs: Math.round(mean(embedCalls.filter(c => c.ok).map(c => c.latencyMs))),
      judgeCallsTotal: judgeCalls.length,
      judgeCallsOk: judgeCalls.filter(c => c.ok).length,
      judgeAvgLatencyMs: Math.round(mean(judgeCalls.filter(c => c.ok).map(c => c.latencyMs))),
      judgeTotalInputTokens: judgeCalls.reduce((a, c) => a + c.inputTokens, 0),
      judgeTotalOutputTokens: judgeCalls.reduce((a, c) => a + c.outputTokens, 0),
      judgeTotalThoughtTokens: judgeCalls.reduce((a, c) => a + c.thoughtTokens, 0),
    },
    corpus: {
      totalUnits: corpus.totalUnits,
      totalRawVecs: corpus.storageAudit.totalRawVecs,
      totalHubs: corpus.storageAudit.totalHubs,
      storageAudit: corpus.storageAudit,
    },
    idea1_bm25Plus: {
      byDelta: idea1ByDelta,
      top1Diffs0vs075: bm25Top1Diffs,
      longVsShortRecall: bm25RecallEval,
      pipelineUsesEagerBm25p,
      eagerWeightsStorageBytes: corpus.storageAudit.totalBm25pBytes,
      eagerWeightsPctOfRawIdx: corpus.storageAudit.bm25pPctOfRawJson,
      eagerWeightsPctOfFlix: corpus.storageAudit.bm25pPctOfFlix,
      eagerTerms: corpus.storageAudit.totalBm25pTerms,
      eagerPairs: corpus.storageAudit.totalBm25pPairs,
      flixColdInitWithBm25pMs: corpus.storageAudit.flixColdInitWithBm25pMs,
      flixColdInitWithoutBm25pMs: corpus.storageAudit.flixColdInitWithoutBm25pMs,
      eagerScoreBodyMs: round(eagerMs, 4),
      dynamicFullBm25fMs: round(dynBm25fMs, 4),
      quantizationMaxErr: round(Math.max(0, ...maxQuantErrs), 5),
      quantizationMeanErr: round(mean(maxQuantErrs), 5),
    },
    idea2_fusionTax: {
      resultsByMode: fusionResults,
      winLossVsDbsfOff: fusionWinLoss,
      scaling: normScaling,
      syntheticSpikeRescue: {
        offTop1: fOff[0].it.doc_id,
        onTop1: fOn[0].it.doc_id,
        bypassDetected: fOnMeta.fusionTaxBypass,
        offRankOfExact: fOff.findIndex(x => x.it.doc_id === 'exact') + 1,
        onRankOfExact: fOn.findIndex(x => x.it.doc_id === 'exact') + 1,
      },
      heavyTailExample: {
        rawBm: ecdfHeavyTailPool.map(x => x.bm),
        dbsf: dbsfTail.map(v => round(v, 3)),
        ecdf: ecdfTail.map(v => round(v, 3)),
      },
    },
    idea3_abtt: {
      offlineStats: abtt.info,
      geometry: { raw: geomRaw, meanOnly: geomMean, abttTop2: geomAbtt },
      retrieval: abttRetrieval,
      onlineLatencyUs: {
        meanOnly: round(meanQueryUs, 2),
        abttTop2: round(abttQueryUs, 2),
        deltaUs: round(abttQueryUs - meanQueryUs, 2),
      },
      storageBytes: {
        meanVecBytes: corpus.storageAudit.meanVecBytes,
        topPcsBytes: corpus.storageAudit.abttTopPcsBytes,
      },
    },
    idea4_smoothMaxSim: {
      liveBoilerplateGrid: smoothGrid,
      realCorpus: {
        checkedPairs: totalCheckedPairs,
        boundViolations,
        hardSmoothTop1Flips,
        avgTop5Overlap: round(mean(overlaps), 3),
        avgTop1ScoreDrop: round(mean(top1Drops), 4),
        maxTop1ScoreDrop: round(maxDrop, 4),
        hardTotalMs: round(hardTotalMs, 2),
        smoothTotalMs: round(smoothTotalMs, 2),
        overheadPct: round(((smoothTotalMs - hardTotalMs) / Math.max(0.01, hardTotalMs)) * 100, 1),
      },
      scaling: smoothScale,
    },
    idea5_ccbqp: {
      diffQueries: ccbqpDiffCount,
      totalQueries: EVAL_QUERIES.length,
      integralFraction: round(ccbqpIntegralCount / Math.max(1, ccbqpTotalSelected), 4),
      mmrMeanRrf: round(mean(mmrRelMeans), 5),
      ccbqpMeanRrf: round(mean(ccbqpRelMeans), 5),
      mmrUniqueBuckets: round(mean(mmrBucketCounts), 3),
      ccbqpUniqueBuckets: round(mean(ccbqpBucketCounts), 3),
      mmrUniqueBaseDocs: round(mean(mmrBaseCounts), 3),
      ccbqpUniqueBaseDocs: round(mean(ccbqpBaseCounts), 3),
      avgLatencyMs: { mmr: round(mean(mmrTimes), 3), ccbqp: round(mean(ccbqpTimes), 3) },
      scaling: divScaling,
      liveJudgeVerdicts: ccbqpJudgeVerdicts,
    },
    idea6_contextualPrefixes: {
      totalLegSlices,
      totalCtxSlices,
      sliceInflationPct: round(((totalCtxSlices - totalLegSlices) / Math.max(1, totalLegSlices)) * 100, 1),
      totalLegChars,
      totalCtxChars,
      charInflationPct: round(((totalCtxChars - totalLegChars) / Math.max(1, totalLegChars)) * 100, 1),
      sampleHeaders: ctxChapters.map(c => ({ key: c.key, p2Head: c.ctx[1]?.text.split('\n').slice(0, 3) || [] })),
      retrieval: {
        legacyHit1: round(legHit1 / ctxQueries.length, 3),
        contextualHit1: round(ctxHit1 / ctxQueries.length, 3),
        legacyHit3: round(legHit3 / ctxQueries.length, 3),
        contextualHit3: round(ctxHit3 / ctxQueries.length, 3),
        legacyMrr: round(mean(legMrrs), 4),
        contextualMrr: round(mean(ctxMrrs), 4),
        legacyMeanMargin: round(mean(legMargins), 4),
        contextualMeanMargin: round(mean(ctxMargins), 4),
      },
      perQuery: ctxEvalDetails,
    },
    idea7_sufficiencyGate: {
      auroc,
      latencyUsPerCall: round(suffGateUs, 2),
      defaultAt048VsGroundTruth: gateGt048,
      defaultAt048VsGeminiJudge: gateJudge048,
      conformalAlpha10: { tau: tau10, metrics: gateCal10 },
      conformalAlpha20: { tau: tau20, metrics: gateCal20 },
      conformalAlpha15Helper: calReport,
      rows: suffRows,
    },
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nSaved comprehensive audit report to ${REPORT_PATH} in ${Math.round(performance.now() - tSuite0)} ms`);
}

main().catch(err => {
  console.error('AUDIT FAILED:', err);
  process.exit(1);
});
