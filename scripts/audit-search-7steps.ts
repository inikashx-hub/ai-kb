import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  BM25_BODY_BASE_WEIGHT,
  BM25_BODY_K1,
  FINAL_FILTER_MODEL,
  bm25fScore,
  buildDocumentBreadcrumb,
  parseBodyTf,
  prepItemBm25,
  simpleStem,
  splitLexWords,
  tokenizeQuery,
  extractLexicalSubClauses,
  scoreItemQuestions,
  sortedHasPrefixMatch,
  editDistLE,
} from '../src/research/data/search/lexical';
import {
  normalizeDbsf,
  rrfFuseCandidates,
  selectDiverseCandidates,
  selectAdaptiveCutoff,
  shouldRunDualOrderFilter,
  buildFinalFilterPayload,
  buildDualOrderFilterPayloads,
  fuseDualOrderFilterVerdicts,
  extractCandidateLexicalTokenSet,
  computeTokenJaccard,
  computeFilterCandidateIds,
} from '../src/research/data/search/rerank-filter';
import {
  stitchCoherentDocumentUnits,
  shouldStitchSiblingPart,
  hasUnresolvedContinuationCue,
  siblingSharesHeaderOrQueryTokens,
} from '../src/research/data/search/cdu-grounding';
import {
  decodeInt8B64,
  decodeInt8SlabRecord,
} from '../src/research/data/search/vectors-predicates';
import { scoreChamferMultiVec } from '../src/research/data/search/siftmax';
import { resolveRetrievalIntentProfile } from '../src/research/data/search/hierarchy';
import { fuseLocalAndWebHitsRrf } from '../src/research/mcp/web-search-planning';
import {
  reorderLostInMiddle,
  indexAndDeduplicateContextBlocks,
  stabilizeCoordinatorGrounding,
} from '../src/research/agents/contextpilot';

// ---------------------------------------------------------------------------
// Config & Gemini Client
// ---------------------------------------------------------------------------

const REPORT_PATH = path.resolve('benchmarks/search-7steps-audit-report.json');
const AUDIT_MODEL = FINAL_FILTER_MODEL; // gemini-3.5-flash-lite
const EMBED_MODEL = 'gemini-embedding-2';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface LiveCallMetrics {
  label: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  totalTokens: number;
  error?: string;
}

const callLog: LiveCallMetrics[] = [];

function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms));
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

function estTokens(text: string): number {
  return Math.ceil(String(text || '').length / 4);
}

async function callGemini(opts: {
  label: string;
  prompt: string;
  schema?: Record<string, any>;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  maxRetries?: number;
}): Promise<{ ok: boolean; text: string; parsed: any; metrics: LiveCallMetrics }> {
  const maxRetries = opts.maxRetries ?? 2;
  let lastErr = '';
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const t0 = performance.now();
    try {
      const req: Record<string, any> = {
        model: AUDIT_MODEL,
        store: false,
        input: opts.prompt,
        generation_config: { thinking_level: opts.thinkingLevel ?? 'minimal' },
      };
      if (opts.schema) {
        req.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema: toLowerJsonSchema(opts.schema),
        };
      }
      const res: any = await ai.interactions.create(req as any);
      const latencyMs = Math.round(performance.now() - t0);
      const usage = res?.usage || {};
      const metrics: LiveCallMetrics = {
        label: opts.label,
        model: AUDIT_MODEL,
        ok: true,
        latencyMs,
        inputTokens: Number(usage.total_input_tokens ?? usage.initial_input_tokens ?? 0),
        outputTokens: Number(usage.total_output_tokens ?? 0),
        thoughtTokens: Number(usage.total_thought_tokens ?? 0),
        cachedTokens: Number(usage.total_cached_tokens ?? 0),
        totalTokens: Number(usage.total_tokens ?? 0),
      };
      const text = String(res?.output_text ?? '').trim();
      let parsed: any = null;
      if (opts.schema && text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      callLog.push(metrics);
      return { ok: true, text, parsed, metrics };
    } catch (err: any) {
      lastErr = String(err?.message || err);
      const isTransient = /429|500|502|503|504|timeout/i.test(lastErr);
      if (isTransient && attempt < maxRetries) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      const latencyMs = Math.round(performance.now() - t0);
      const metrics: LiveCallMetrics = {
        label: opts.label,
        model: AUDIT_MODEL,
        ok: false,
        latencyMs,
        inputTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        error: lastErr.slice(0, 200),
      };
      callLog.push(metrics);
      return { ok: false, text: '', parsed: null, metrics };
    }
  }
  const metrics: LiveCallMetrics = {
    label: opts.label,
    model: AUDIT_MODEL,
    ok: false,
    latencyMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
    error: lastErr,
  };
  callLog.push(metrics);
  return { ok: false, text: '', parsed: null, metrics };
}

// ---------------------------------------------------------------------------
// Load real KB corpus & real int8/slab vectors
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

interface LoadedItem {
  item: any;
  shardFile: string;
  shardId: string;
  docVecs: Array<{ f: string; o: string; d: Float32Array }>;
}

function loadCorpus(): { entries: LoadedItem[]; idfMap: Record<string, number>; avgDocLen: number; totalUnits: number } {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const globalDf: Record<string, number> = catalog.global_df || {};
  const totalDocs = Math.max(1, Number(catalog.total_units || 84));
  const idfMap: Record<string, number> = {};
  for (const [tok, df] of Object.entries(globalDf)) {
    const n = Number(df) || 1;
    idfMap[tok] = Math.log(1 + (totalDocs - n + 0.5) / (n + 0.5));
  }

  // Load vector shards
  const vecMap = new Map<string, { data: any; slabBytes: Uint8Array | null }>();
  for (const shardName of ['compendiums', 'core', 'distilled', 'misc', 'patterns']) {
    const vp = `_ai_bundles/vecs/general/${shardName}.json`;
    if (!fs.existsSync(vp)) continue;
    const data = JSON.parse(fs.readFileSync(vp, 'utf8'));
    let slabBytes: Uint8Array | null = null;
    if (data.int8_slab) {
      const binPath = `_ai_bundles/vecs/general/${shardName}.bin`;
      if (fs.existsSync(binPath)) {
        slabBytes = new Uint8Array(fs.readFileSync(binPath));
      }
    }
    vecMap.set(shardName, { data, slabBytes });
  }

  const idxFiles = walkJsonFiles('_ai_bundles/idx').filter(f => !f.endsWith('catalog.json'));
  const entries: LoadedItem[] = [];
  let sumDocLen = 0;

  for (const f of idxFiles) {
    const json = JSON.parse(fs.readFileSync(f, 'utf8'));
    const shardId = path.basename(f, '.json');
    const vEntry = vecMap.get(shardId);
    const items: any[] = json.items || [];
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const docVecs: Array<{ f: string; o: string; d: Float32Array }> = [];
      if (vEntry?.data?.p2v && vEntry?.data?.vecs) {
        const vIdxs: number[] = vEntry.data.p2v[String(idx)] || [];
        const stride = Number(vEntry.data.int8_stride || 0);
        const dim = Number(vEntry.data.dim || 256);
        for (const vi of vIdxs) {
          const rv = vEntry.data.vecs[vi];
          if (!rv) continue;
          let vec: Float32Array | null = null;
          if (rv.b && rv.s) {
            const dec = decodeInt8B64(rv.b, rv.s);
            if (dec) vec = dec;
          } else if (vEntry.slabBytes && stride > 0) {
            vec = decodeInt8SlabRecord(vEntry.slabBytes, vi * stride, dim);
          }
          if (vec) docVecs.push({ f: rv.f || 'concept', o: rv.o || '', d: vec });
        }
      }
      // Clone clean item without cached _bm
      const cleanIt = JSON.parse(JSON.stringify(it));
      entries.push({ item: cleanIt, shardFile: f, shardId, docVecs });
      sumDocLen += Number(it.tok_len || 280);
    }
  }
  return { entries, idfMap, avgDocLen: Math.max(40, sumDocLen / Math.max(1, entries.length)), totalUnits: entries.length };
}

// ---------------------------------------------------------------------------
// Baseline Implementations (faithful reproductions of pre-7-step code)
// ---------------------------------------------------------------------------

function baselinePrepItemBm25(it: any) {
  if (it._bm_base) return it._bm_base;
  const titleStr = `${it.title || ''} ${(it.subtypes || []).join(' ')} ${(it.archetypes || []).join(' ')} ${(it.hooks || []).join(' ')}`.toLowerCase();
  const qStr = (Array.isArray(it.questions) ? it.questions : []).join(' | ').toLowerCase();
  const metaStr = `${(it.shifts || []).join(' ')} ${(it.concepts || []).join(' ')} ${(it.keywords || []).join(' ')} ${(it.sections || []).join(' ')} ${it.outcome || ''}`.toLowerCase();
  // Legacy: stripped *count frequencies!
  const bodyTfClean = String(it.body_tf || '').replace(/\*\d+/g, '');
  const bodyStr = `${(it.numbers || []).join(' ')} ${it.body_vocab || ''} ${bodyTfClean} ${it.summary || ''}`.toLowerCase();
  const titleWords = new Set(splitLexWords(titleStr));
  const qWords = new Set(splitLexWords(qStr));
  const metaWords = new Set(splitLexWords(metaStr));
  const bodyWords = new Set(splitLexWords(bodyStr));
  const allWordArr = Array.from(new Set([...titleWords, ...qWords, ...metaWords, ...bodyWords])).filter(w => w.length >= 3).sort();
  const docLen = Math.max(20, bodyWords.size + metaWords.size);
  it._bm_base = { titleStr, qStr, titleWords, qWords, metaWords, bodyWords, allWordArr, docLen };
  return it._bm_base;
}

function baselineBm25fScore(
  item: any,
  qTokObj: { origTokens: string[]; synTokens: string[] },
  rawQ: string,
  idfMap: Record<string, number>,
  avgDocLen = 280
) {
  const { origTokens, synTokens } = qTokObj;
  if (!origTokens.length) return { score: 1, hits: [], matchedQs: [], lexClauseRisk: 0, lexMinCov: 1 };
  const bm = baselinePrepItemBm25(item);
  const lenNorm = 0.72 + 0.28 * (bm.docLen / Math.max(40, avgDocLen));
  const matchedQs = scoreItemQuestions(item, qTokObj as any, rawQ, idfMap);
  let sc = 0;
  let origMatched = 0;
  if (rawQ.length >= 4 && bm.titleStr.includes(rawQ)) sc += 24;
  if (rawQ.length >= 4 && bm.qStr.includes(rawQ)) sc += 18;
  if (matchedQs.length) sc += Math.min(18, matchedQs[0].sc * 0.45);

  const scoreGroup = (toks: string[], mult: number, isOrig: boolean) => {
    toks.forEach(t => {
      const idf = idfMap[t] || 1.2;
      const tRoot = simpleStem(t);
      let maxW = 0;
      let fieldCount = 0;
      if (bm.titleWords.has(t)) { maxW = Math.max(maxW, 4.2); fieldCount++; }
      if (bm.qWords.has(t)) { maxW = Math.max(maxW, 3.8); fieldCount++; }
      if (bm.metaWords.has(t)) { maxW = Math.max(maxW, 2.8); fieldCount++; }
      if (bm.bodyWords.has(t)) { maxW = Math.max(maxW, 2.0); fieldCount++; }
      if (fieldCount > 0) {
        const crossFieldBonus = Math.min(1.5, (fieldCount - 1) * 0.45);
        sc += ((maxW + crossFieldBonus) / lenNorm) * idf * mult;
        if (isOrig) origMatched++;
      } else if (t.length >= 4) {
        if (sortedHasPrefixMatch(bm.allWordArr, t, tRoot)) {
          sc += (1.6 / lenNorm) * idf * mult;
          if (isOrig) origMatched += 0.7;
        } else if (t.length >= 5) {
          const maxD = t.length >= 7 ? 2 : 1;
          if (bm.allWordArr.some((w: string) => Math.abs(w.length - t.length) <= maxD && editDistLE(t, w, maxD))) {
            sc += (1.0 / lenNorm) * idf * mult;
            if (isOrig) origMatched += 0.5;
          }
        }
      }
    });
  };
  scoreGroup(origTokens, 1.0, true);
  scoreGroup(synTokens, 0.45, false);
  if (sc > 0 && origTokens.length > 1) sc *= 0.6 + 0.8 * (origMatched / origTokens.length);
  return { score: sc, hits: [], matchedQs, lexClauseRisk: 0, lexMinCov: 1 };
}

function baselineRankOnlyRrfFuse(candidates: any[], useVectors = false, intent = 'search') {
  const profile = resolveRetrievalIntentProfile(intent);
  const bmSorted = [...candidates].filter(c => Number(c.bm || 0) > 0).sort((a, b) => b.bm - a.bm);
  const chSorted = useVectors ? [...candidates].filter(c => Number(c.chamfer || 0) >= 0.25).sort((a, b) => b.chamfer - a.chamfer) : [];
  const bmRank = new Map(bmSorted.map((c, i) => [c, i + 1]));
  const chRank = new Map(chSorted.map((c, i) => [c, i + 1]));
  const maxBm = bmSorted[0]?.bm || 1;
  const maxCh = chSorted[0]?.chamfer || 1;
  const hasLex = bmSorted.length > 0;
  const hasVec = chSorted.length > 0;
  const out = candidates.map(c => {
    const rb = bmRank.get(c);
    const rc = chRank.get(c);
    let base = 0;
    if (rb) base += 1 / (15 + rb) + 0.004 * (Number(c.bm || 0) / maxBm);
    if (rc) base += profile.chamferWeight * (1 / (15 + rc)) + 0.004 * (Number(c.chamfer || 0) / maxCh);
    if (hasLex && hasVec) {
      if (rb && rc) base *= 1.04;
      else base *= 0.94;
    }
    return { ...c, rrf: base };
  });
  return out.sort((a, b) => b.rrf - a.rrf || b.bm - a.bm);
}

function baselineWebLocalRrf(webHits: any[], localHits: any[], k = 60) {
  const combined: any[] = [];
  webHits.forEach((w, i) => combined.push({ ...w, sourceKind: 'web', rank: i + 1, s: 1 / (k + i + 1) }));
  localHits.forEach((l, i) => combined.push({ ...l, sourceKind: 'local_kb', rank: i + 1, s: 1 / (k + i + 1) }));
  combined.sort((a, b) => {
    if (Math.abs(b.s - a.s) > 1e-9) return b.s - a.s;
    return a.sourceKind === 'web' ? -1 : 1; // legacy web-only tie-break
  });
  return combined;
}

function approxObjectBytes(val: any, seen = new WeakSet()): number {
  if (val == null) return 4;
  if (typeof val === 'boolean') return 4;
  if (typeof val === 'number') return 8;
  if (typeof val === 'string') return 32 + val.length * 2;
  if (typeof val !== 'object') return 8;
  if (seen.has(val)) return 0;
  seen.add(val);
  let total = 32;
  if (val instanceof Set) {
    total += 48 + val.size * 16;
    for (const v of val) total += approxObjectBytes(v, seen);
  } else if (val instanceof Map) {
    total += 48 + val.size * 32;
    for (const [k, v] of val) total += approxObjectBytes(k, seen) + approxObjectBytes(v, seen);
  } else if (Array.isArray(val)) {
    total += 24 + val.length * 8;
    for (const v of val) total += approxObjectBytes(v, seen);
  } else {
    for (const k of Object.keys(val)) {
      total += 16 + k.length * 2 + approxObjectBytes(val[k], seen);
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// Queries Suite (12 real banking/GA/English queries)
// ---------------------------------------------------------------------------

const BENCH_QUERIES = [
  { id: 'q01_numeric_tf', kind: 'exact_numeric', q: 'RBI repo rate monetary policy committee inflation target 4 percent' },
  { id: 'q02_bigram', kind: 'exact_bigram', q: 'priority sector lending small finance banks' },
  { id: 'q03_slr_crr', kind: 'exact_numeric', q: 'statutory liquidity ratio cash reserve ratio LAF SDF MSF' },
  { id: 'q04_scheme', kind: 'hybrid_broad', q: 'government schemes financial inclusion pension insurance crore' },
  { id: 'q05_budget', kind: 'hybrid_broad', q: 'union budget fiscal deficit capital expenditure FY25 FY26' },
  { id: 'q06_nbfc', kind: 'exact_bigram', q: 'NBFC co-lending capital adequacy CRAR Basel III norms' },
  { id: 'q07_awards', kind: 'sharp_lookup', q: 'Nobel Prize Booker Prize Padma awards honours 2025' },
  { id: 'q08_sports', kind: 'sharp_lookup', q: 'chess olympiad cricket championship tennis grand slam winner' },
  { id: 'q09_intl_org', kind: 'multi_part', q: 'IMF World Bank headquarters report index India ranking' },
  { id: 'q10_polity', kind: 'multi_part', q: 'Indian constitution fundamental rights amendment article Supreme Court' },
  { id: 'q11_sci_def', kind: 'hybrid_broad', q: 'ISRO satellite launch DRDO missile defence exercise' },
  { id: 'q12_english_trap', kind: 'sharp_lookup', q: 'adjective comparative superlative error detection grammar rule' },
];

function summarizeItemForPrompt(c: any, maxLen = 420): string {
  const it = c?.it || c || {};
  const title = String(it.title || 'Unit');
  const summary = String(it.summary || '');
  const qs = Array.isArray(it.questions) ? it.questions.slice(0, 2).join(' | ') : '';
  return `[${title}]\n${summary}${qs ? `\nSample Qs: ${qs}` : ''}`.slice(0, maxLen);
}

// ---------------------------------------------------------------------------
// Main Audit Runner
// ---------------------------------------------------------------------------

async function main() {
  console.log('=== Search & Retrieval 7-Step Comprehensive Audit (Live Gemini API) ===');
  const tSuiteStart = performance.now();
  const { entries, idfMap, avgDocLen, totalUnits } = loadCorpus();
  const withVecsCount = entries.filter(e => e.docVecs.length > 0).length;
  console.log(`Loaded ${totalUnits} real KB items (${withVecsCount} with real 256d int8/slab vectors).`);

  // Step 0: Live batched gemini-embedding-2 query embeddings (1 API call!)
  let queryEmbeds: number[][] = [];
  let embedLatencyMs = 0;
  let embedOk = false;
  try {
    const t0 = performance.now();
    const embResults = await Promise.all(
      BENCH_QUERIES.map(b =>
        ai.models.embedContent({
          model: EMBED_MODEL,
          contents: `task: search result | query: ${b.q}`,
          config: { outputDimensionality: 256 },
        })
      )
    );
    embedLatencyMs = Math.round(performance.now() - t0);
    queryEmbeds = embResults
      .map((r: any) => r?.embeddings?.[0]?.values || [])
      .filter((v: number[]) => v.length === 256);
    embedOk = queryEmbeds.length === BENCH_QUERIES.length;
    console.log(`Live ${EMBED_MODEL} embedded ${queryEmbeds.length}/${BENCH_QUERIES.length} queries (individual calls) in ${embedLatencyMs} ms`);
  } catch (err: any) {
    console.error('Embedding failed:', err?.message || err);
  }

  // =========================================================================
  // STEP 1 AUDIT: body_tf BM25 Saturation + Adjacent-Bigram Proximity
  // =========================================================================
  console.log('\n--- Auditing Step 1: body_tf Frequencies & Bigram Proximity ---');
  let basePrepMs = 0;
  let newPrepMs = 0;
  let baseBytesTotal = 0;
  let newBytesTotal = 0;
  let bodyTfCountOverTitle = 0;
  let totalUniqueBodyTfTerms = 0;
  let totalMultiFreqTerms = 0;
  let maxObservedTf = 0;
  let rawBodyTfEntries = 0;

  const tBP0 = performance.now();
  for (const e of entries) {
    const b = baselinePrepItemBm25(e.item);
    baseBytesTotal += approxObjectBytes(b);
  }
  basePrepMs = performance.now() - tBP0;

  const tNP0 = performance.now();
  for (const e of entries) {
    const n = prepItemBm25(e.item);
    newBytesTotal += approxObjectBytes(n);
    rawBodyTfEntries += (String(e.item.body_tf || '').match(/\*\d+/g) || []).length;
    for (const [, tf] of n.bodyTfMap) {
      totalUniqueBodyTfTerms++;
      if (tf > 1) totalMultiFreqTerms++;
      if (tf > maxObservedTf) maxObservedTf = tf;
      // Exact title weight = 4.2 (at lenNorm=1); check bodyW > 4.2 using live BM25_BODY_BASE_WEIGHT
      const bodyW = BM25_BODY_BASE_WEIGHT * ((tf * (BM25_BODY_K1 + 1)) / (tf + BM25_BODY_K1));
      if (bodyW > 4.2) bodyTfCountOverTitle++;
    }
  }
  newPrepMs = performance.now() - tNP0;

  // Measure scoring speed (50 iterations over 84 docs * 12 queries) + hoisted extractLexicalSubClauses check
  const ITERS = 25;
  const tBS0 = performance.now();
  for (let it = 0; it < ITERS; it++) {
    for (const bq of BENCH_QUERIES) {
      const qTok = tokenizeQuery(bq.q);
      const rawQ = bq.q.toLowerCase();
      for (const e of entries) baselineBm25fScore(e.item, qTok, rawQ, idfMap, avgDocLen);
    }
  }
  const baseScoreMs = performance.now() - tBS0;

  const tNS0 = performance.now();
  for (let it = 0; it < ITERS; it++) {
    for (const bq of BENCH_QUERIES) {
      const qTok = tokenizeQuery(bq.q);
      const rawQ = bq.q.toLowerCase();
      for (const e of entries) bm25fScore(e.item, qTok, rawQ, idfMap, avgDocLen);
    }
  }
  const newScoreMs = performance.now() - tNS0;

  // Measure extractLexicalSubClauses wasted work inside bm25fScore
  const tSub0 = performance.now();
  for (let it = 0; it < ITERS; it++) {
    for (const bq of BENCH_QUERIES) {
      const rawQ = bq.q.toLowerCase();
      for (const _e of entries) extractLexicalSubClauses(rawQ);
    }
  }
  const redundantSubClauseMs = performance.now() - tSub0;

  // Pre-compute per-query lexical + Chamfer scores for Steps 1-6
  const queryRuns = BENCH_QUERIES.map((bq, qi) => {
    const qTok = tokenizeQuery(bq.q);
    const rawQ = bq.q.toLowerCase();
    const qVec = embedOk ? [queryEmbeds[qi]] : [];
    const baseLex = entries.map(e => {
      const r = baselineBm25fScore(e.item, qTok, rawQ, idfMap, avgDocLen);
      const ch = qVec.length && e.docVecs.length ? scoreChamferMultiVec(qVec, e.docVecs) : null;
      return { it: e.item, shardId: e.shardId, bm: r.score, chamfer: ch?.chamfer || 0, clauseRisk: ch?.clauseRisk || 0, lexClauseRisk: 0, matchedQs: r.matchedQs, hits: r.hits };
    });
    const newLex = entries.map(e => {
      const r = bm25fScore(e.item, qTok, rawQ, idfMap, avgDocLen);
      const ch = qVec.length && e.docVecs.length ? scoreChamferMultiVec(qVec, e.docVecs) : null;
      return { it: e.item, shardId: e.shardId, bm: r.score, chamfer: ch?.chamfer || 0, clauseRisk: ch?.clauseRisk || 0, lexClauseRisk: r.lexClauseRisk, matchedQs: r.matchedQs, hits: r.hits };
    });

    const baseLexTop5 = [...baseLex].sort((a, b) => b.bm - a.bm).slice(0, 5).map(c => c.it.url);
    const newLexTop5 = [...newLex].sort((a, b) => b.bm - a.bm).slice(0, 5).map(c => c.it.url);
    const bigramHitsCount = newLex.filter(c => c.hits.some((h: string) => h.includes('Bigram'))).length;
    const lexTop1Changed = baseLexTop5[0] !== newLexTop5[0];
    const lexTop5Overlap = baseLexTop5.filter(u => newLexTop5.includes(u)).length;

    const baseFused = baselineRankOnlyRrfFuse(newLex, embedOk, 'search');
    const newFused = rrfFuseCandidates(newLex.map(x => ({ ...x })), embedOk, { intent: 'search', query: bq.q });
    const fullBaseFused = baselineRankOnlyRrfFuse(baseLex, embedOk, 'search');

    // Step 4: Adaptive-k vs fixed k=5
    const fixedTop5 = newFused.slice(0, 5);
    const adaptiveCutoff = selectAdaptiveCutoff(newFused.map(c => c.rrf), { minK: 2, maxK: 5 });
    const adaptiveTop = newFused.slice(0, adaptiveCutoff.k);

    const fixedTokens = fixedTop5.reduce((s, c) => s + estTokens(summarizeItemForPrompt(c, 500)), 0);
    const adaptiveTokens = adaptiveTop.reduce((s, c) => s + estTokens(summarizeItemForPrompt(c, 500)), 0);

    // Step 6: Routing decision on top-6 pool
    const top6 = newFused.slice(0, 6);
    const s1 = Number(top6[0]?.rrf || 0);
    const s2 = Number(top6[1]?.rrf || 0);
    const margin = s1 > 0 ? (s1 - s2) / s1 : 0;
    const decision = shouldRunDualOrderFilter(top6, { allowSkip: true, dbsfNormalized: true });
    // Legacy routing: dual order whenever top1Risk >= 0.32 or margin < 0.15
    const legacyDualOrder = Number(top6[0]?.riskScore || 0) >= 0.32 || margin < 0.15;
    const legacyCalls = (s1 > 0 && margin >= 0.35 && Number(top6[0]?.riskScore || 0) < 0.32) ? 0 : (legacyDualOrder ? 2 : 1);
    const newCalls = !decision.runFilter ? 0 : (decision.dualOrder ? 2 : 1);

    return {
      bq,
      qTok,
      baseLexTop5,
      newLexTop5,
      lexTop1Changed,
      lexTop5Overlap,
      bigramHitsCount,
      baseFused,
      newFused,
      fullBaseFused,
      fusedTop1Changed: baseFused[0]?.it?.url !== newFused[0]?.it?.url,
      fusedTop5Overlap: baseFused.slice(0, 5).filter(x => newFused.slice(0, 5).some(y => y.it.url === x.it.url)).length,
      adaptiveCutoff,
      fixedTokens,
      adaptiveTokens,
      margin: Number(margin.toFixed(4)),
      filterDecision: decision,
      legacyCalls,
      newCalls,
    };
  });

  const step1Summary = {
    corpusItems: totalUnits,
    rawBodyTfEntries,
    totalUniqueBodyTfTerms,
    totalMultiFreqTerms,
    pctMultiFreq: Number(((totalMultiFreqTerms / Math.max(1, totalUniqueBodyTfTerms)) * 100).toFixed(1)),
    maxObservedTf,
    bodyTermsExceedingTitleWeight4_2: bodyTfCountOverTitle,
    prepTimeMsBase: Number(basePrepMs.toFixed(2)),
    prepTimeMsNew: Number(newPrepMs.toFixed(2)),
    prepOverheadPct: Number((((newPrepMs - basePrepMs) / Math.max(0.01, basePrepMs)) * 100).toFixed(1)),
    avgPrepBytesBasePerItem: Math.round(baseBytesTotal / totalUnits),
    avgPrepBytesNewPerItem: Math.round(newBytesTotal / totalUnits),
    extraBytesPerItem: Math.round((newBytesTotal - baseBytesTotal) / totalUnits),
    extraBytesTotalKb: Number(((newBytesTotal - baseBytesTotal) / 1024).toFixed(1)),
    scoreMsBasePerQuery: Number((baseScoreMs / (ITERS * BENCH_QUERIES.length)).toFixed(3)),
    scoreMsNewPerQuery: Number((newScoreMs / (ITERS * BENCH_QUERIES.length)).toFixed(3)),
    scoreOverheadPct: Number((((newScoreMs - baseScoreMs) / Math.max(0.01, baseScoreMs)) * 100).toFixed(1)),
    redundantSubClausePctOfNewScore: Number(((redundantSubClauseMs / Math.max(0.01, newScoreMs)) * 100).toFixed(1)),
    queriesTop1Changed: queryRuns.filter(r => r.lexTop1Changed).length,
    avgTop5OverlapWithBase: Number((queryRuns.reduce((s, r) => s + r.lexTop5Overlap, 0) / queryRuns.length).toFixed(2)),
    totalBigramDocHits: queryRuns.reduce((s, r) => s + r.bigramHitsCount, 0),
  };
  console.log('Step 1:', JSON.stringify(step1Summary));

  // =========================================================================
  // STEP 2 AUDIT: Convex DBSF vs Rank-only RRF + Web/Local tie-bias
  // =========================================================================
  console.log('\n--- Auditing Step 2: Convex DBSF Fusion & Web/Local Bias ---');
  // Measure score spread compression (ratio of top1-top2 gap to top1)
  const rrfGaps = queryRuns.map(r => {
    const s1 = r.baseFused[0]?.rrf || 0, s2 = r.baseFused[1]?.rrf || 0;
    return s1 > 0 ? (s1 - s2) / s1 : 0;
  });
  const dbsfGaps = queryRuns.map(r => {
    const s1 = r.newFused[0]?.rrf || 0, s2 = r.newFused[1]?.rrf || 0;
    return s1 > 0 ? (s1 - s2) / s1 : 0;
  });

  // Web/local tie bias test (10 scoreless tied hits each)
  const webTie = Array.from({ length: 6 }, (_, i) => ({ title: `Web Hit ${i + 1}`, url: `https://example.com/${i}`, snippet: 'unrelated filler', domain: 'example.com', provider: 'mock' }));
  const localTie = Array.from({ length: 6 }, (_, i) => ({ title: `Local Hit ${i + 1}`, url: `https://local/${i}`, relPath: `doc${i}.md`, snippet: 'unrelated filler' }));
  const baseTieOut = baselineWebLocalRrf(webTie, localTie);
  const newTieOut = fuseLocalAndWebHitsRrf({ webHits: webTie, localHits: localTie, query: 'zzz', limit: 12 }).unifiedHits;
  const baseTop6Web = baseTieOut.slice(0, 6).filter(x => x.sourceKind === 'web').length;
  const newTop6Web = newTieOut.slice(0, 6).filter(x => x.sourceKind === 'web').length;

  // Fusion latency at N=84, 500, 2000
  const fusionBench: Record<string, any> = {};
  for (const N of [84, 500, 2000]) {
    const pool = Array.from({ length: N }, (_, i) => {
      const base = queryRuns[0].newFused[i % totalUnits];
      return { ...base, bm: Math.max(0, (N - i) * 0.1 + (i % 7)), chamfer: Math.max(0.1, 0.85 - (i / N) * 0.5) };
    });
    const loops = N === 2000 ? 30 : 100;
    const tb0 = performance.now();
    for (let l = 0; l < loops; l++) baselineRankOnlyRrfFuse(pool, true, 'search');
    const tb = (performance.now() - tb0) / loops;
    const tn0 = performance.now();
    for (let l = 0; l < loops; l++) rrfFuseCandidates(pool, true, { intent: 'search', query: BENCH_QUERIES[0].q });
    const tn = (performance.now() - tn0) / loops;
    fusionBench[`N${N}`] = { baseMs: Number(tb.toFixed(3)), newMs: Number(tn.toFixed(3)), ratio: Number((tn / Math.max(0.001, tb)).toFixed(2)) };
  }

  // Real corpus filter-ID collision check using production computeFilterCandidateIds
  const realCollisions: Array<{ query: string; id: string; urls: string[] }> = [];
  for (const qr of queryRuns) {
    const top6 = qr.newFused.slice(0, 6);
    const ids = computeFilterCandidateIds(top6);
    const byId = new Map<string, string[]>();
    top6.forEach((c, idx) => {
      const fid = ids[idx];
      const arr = byId.get(fid) || [];
      arr.push(c?.it?.url || '');
      byId.set(fid, arr);
    });
    for (const [id, urls] of byId) {
      if (urls.length > 1) realCollisions.push({ query: qr.bq.id, id, urls });
    }
  }

  const step2Summary = {
    hybridVectorsActive: embedOk,
    embedModel: EMBED_MODEL,
    embedLatencyMs,
    queriesTop1ChangedVsRankRrf: queryRuns.filter(r => r.fusedTop1Changed).length,
    avgTop5OverlapVsRankRrf: Number((queryRuns.reduce((s, r) => s + r.fusedTop5Overlap, 0) / queryRuns.length).toFixed(2)),
    avgTop1Top2MarginRankRrf: Number((rrfGaps.reduce((a, b) => a + b, 0) / rrfGaps.length).toFixed(4)),
    avgTop1Top2MarginDbsf: Number((dbsfGaps.reduce((a, b) => a + b, 0) / dbsfGaps.length).toFixed(4)),
    marginExpansionRatio: Number(((dbsfGaps.reduce((a, b) => a + b, 0) / Math.max(1e-6, rrfGaps.reduce((a, b) => a + b, 0)))).toFixed(2)),
    webTieTop6ShareBefore: `${baseTop6Web}/6`,
    webTieTop6ShareAfter: `${newTop6Web}/6`,
    fusionLatencyMs: fusionBench,
    realFilterIdCollisionsFound: realCollisions.length,
    sampleCollisions: realCollisions.slice(0, 3),
  };
  console.log('Step 2:', JSON.stringify(step2Summary));

  // =========================================================================
  // STEP 3 AUDIT: Lexical Jaccard in MMR Diversity Selection
  // =========================================================================
  console.log('\n--- Auditing Step 3: Lexical Jaccard MMR Diversity ---');
  // Test duplicate suppression on realistic cross-doc pool: clone top-1 hit under a new doc_id/url
  let baseDupPairsInTop5 = 0;
  let newDupPairsInTop5 = 0;
  let avgSelectedJaccardBase = 0;
  let avgSelectedJaccardNew = 0;
  const dupTrials = queryRuns.slice(0, 8);
  for (const qr of dupTrials) {
    const basePool = qr.newFused.slice(0, 12).map(c => ({ ...c }));
    const dupItem = {
      ...basePool[0],
      it: {
        ...basePool[0].it,
        doc_id: `cross_doc_copy_${qr.bq.id}`,
        url: `https://mirror.example.com/${qr.bq.id}.md`,
        _bm: undefined,
      },
      rrf: basePool[0].rrf * 0.96,
    };
    const testPool = [basePool[0], dupItem, ...basePool.slice(1)];
    const selBase = selectDiverseCandidates(testPool, { maxSelect: 5, adaptiveK: false, lexicalPenaltyWeight: 0, allowSameBaseDocSiblings: false });
    const selNew = selectDiverseCandidates(testPool, { maxSelect: 5, adaptiveK: false, lexicalPenaltyWeight: 0.45, allowSameBaseDocSiblings: false });
    const hasDup = (arr: any[]) => arr.some(x => x.it.doc_id === dupItem.it.doc_id) && arr.some(x => x.it.doc_id === basePool[0].it.doc_id);
    if (hasDup(selBase)) baseDupPairsInTop5++;
    if (hasDup(selNew)) newDupPairsInTop5++;

    const meanPairJ = (arr: any[]) => {
      const sets = arr.map(extractCandidateLexicalTokenSet);
      let s = 0, cnt = 0;
      for (let i = 0; i < sets.length; i++) {
        for (let j = i + 1; j < sets.length; j++) {
          s += computeTokenJaccard(sets[i], sets[j]);
          cnt++;
        }
      }
      return cnt ? s / cnt : 0;
    };
    avgSelectedJaccardBase += meanPairJ(selBase);
    avgSelectedJaccardNew += meanPairJ(selNew);
  }
  avgSelectedJaccardBase /= dupTrials.length;
  avgSelectedJaccardNew /= dupTrials.length;

  // Benchmark MMR latency with lexicalPenaltyWeight=0 vs 0.45 (full bodyWords) across pool sizes
  const mmrBench: Record<string, any> = {};
  for (const [N, K] of [[30, 5], [84, 6], [200, 10], [500, 15]]) {
    const pool = Array.from({ length: N }, (_, i) => queryRuns[0].newFused[i % totalUnits]);
    const loops = N >= 200 ? 15 : 60;
    const tb0 = performance.now();
    for (let l = 0; l < loops; l++) selectDiverseCandidates(pool, { maxSelect: K, adaptiveK: false, lexicalPenaltyWeight: 0 });
    const tb = (performance.now() - tb0) / loops;
    const tn0 = performance.now();
    for (let l = 0; l < loops; l++) selectDiverseCandidates(pool, { maxSelect: K, adaptiveK: false, lexicalPenaltyWeight: 0.45 });
    const tn = (performance.now() - tn0) / loops;
    mmrBench[`N${N}_K${K}`] = { baseMs: Number(tb.toFixed(3)), newMs: Number(tn.toFixed(3)), ratio: Number((tn / Math.max(0.001, tb)).toFixed(2)) };
  }
  const avgLexSetSize = Math.round(entries.reduce((s, e) => s + extractCandidateLexicalTokenSet({ it: e.item }).size, 0) / totalUnits);
  const avgTitleSummarySetSize = Math.round(
    entries.reduce((s, e) => s + splitLexWords(`${e.item.title || ''} ${e.item.summary || ''}`).length, 0) / totalUnits
  );

  const step3Summary = {
    dupTrials: dupTrials.length,
    crossDocNearDupsKeptBase: baseDupPairsInTop5,
    crossDocNearDupsKeptNew: newDupPairsInTop5,
    dupsEliminated: baseDupPairsInTop5 - newDupPairsInTop5,
    avgPairwiseJaccardBase: Number(avgSelectedJaccardBase.toFixed(4)),
    avgPairwiseJaccardNew: Number(avgSelectedJaccardNew.toFixed(4)),
    avgBodyWordsSetSize: avgLexSetSize,
    avgTitleSummaryTokenCount: avgTitleSummarySetSize,
    tokenSetInflationFactor: Number((avgLexSetSize / Math.max(1, avgTitleSummarySetSize)).toFixed(1)),
    mmrLatencyMs: mmrBench,
  };
  console.log('Step 3:', JSON.stringify(step3Summary));

  // =========================================================================
  // STEP 4 AUDIT: Adaptive-k Elbow / Gap-Transition Cutoff
  // =========================================================================
  console.log('\n--- Auditing Step 4: Adaptive-k Elbow / Gap Cutoff ---');
  const avgFixedK = 5.0;
  const avgAdaptiveK = queryRuns.reduce((s, r) => s + r.adaptiveCutoff.k, 0) / queryRuns.length;
  const totalFixedToks = queryRuns.reduce((s, r) => s + r.fixedTokens, 0);
  const totalAdaptiveToks = queryRuns.reduce((s, r) => s + r.adaptiveTokens, 0);
  const reasonsCount: Record<string, number> = {};
  for (const r of queryRuns) reasonsCount[r.adaptiveCutoff.reason] = (reasonsCount[r.adaptiveCutoff.reason] || 0) + 1;

  const tAk0 = performance.now();
  const sampleScores = Array.from({ length: 50 }, (_, i) => Math.exp(-i * 0.25));
  for (let i = 0; i < 10000; i++) selectAdaptiveCutoff(sampleScores, { minK: 2, maxK: 10 });
  const akPerCallUs = ((performance.now() - tAk0) * 1000) / 10000;

  const step4Summary = {
    queriesTested: queryRuns.length,
    avgFixedK,
    avgAdaptiveK: Number(avgAdaptiveK.toFixed(2)),
    avgKReductionPct: Number((((avgFixedK - avgAdaptiveK) / avgFixedK) * 100).toFixed(1)),
    totalFixedEstTokens: totalFixedToks,
    totalAdaptiveEstTokens: totalAdaptiveToks,
    estTokenSavingsPct: Number((((totalFixedToks - totalAdaptiveToks) / Math.max(1, totalFixedToks)) * 100).toFixed(1)),
    cutoffReasons: reasonsCount,
    perCallLatencyUs: Number(akPerCallUs.toFixed(2)),
    perQueryBreakdown: queryRuns.map(r => ({
      id: r.bq.id,
      kind: r.bq.kind,
      keptK: r.adaptiveCutoff.k,
      reason: r.adaptiveCutoff.reason,
      dropRatio: r.adaptiveCutoff.dropRatio,
      elbowDist: r.adaptiveCutoff.elbowDistance,
    })),
  };
  console.log('Step 4:', JSON.stringify({ ...step4Summary, perQueryBreakdown: undefined }));

  // =========================================================================
  // STEP 5 AUDIT: Evidence-Unit Fairness & Gated Sibling Expansion
  // =========================================================================
  console.log('\n--- Auditing Step 5: Gated Sibling Expansion & Breadcrumbs ---');
  let multiPartChecked = 0;
  let blindNextPartPulled = 0;
  let gatedSiblingAllowed = 0;
  let zeroSignalBlocked = 0;
  let zeroSignalAllowedByCue = 0;
  let zeroSignalAllowedByHeaderOrQuery = 0;
  let tokensSavedByGating = 0;
  let breadcrumbsBuilt = 0;
  let breadcrumbUniqueAddedTokens = 0;

  // Test across real multi-part siblings in the 84-item corpus using a zero-signal synthetic test against real summaries
  for (const qr of queryRuns) {
    const candMap = new Map(qr.newFused.map(c => [c.it.url, c]));
    const qSet = new Set(qr.qTok.origTokens);
    for (const c of qr.newFused.slice(0, 6)) {
      const it = c.it || {};
      const totalParts = Number(it.total_parts || 1);
      const pIdx = Number(it.part_idx || 1);
      if (totalParts <= 1) continue;
      for (const other of qr.newFused) {
        if (other === c) continue;
        if (other.it?.doc_id !== it.doc_id) continue;
        if (Number(other.it?.part_idx || 1) !== pIdx + 1) continue;
        multiPartChecked++;
        const hasExplicit = Number(other.bm || 0) > 0 || Number(other.chamfer || 0) >= 0.28;
        blindNextPartPulled++;
        const allowed = shouldStitchSiblingPart(c, other, qSet);
        if (allowed) {
          gatedSiblingAllowed++;
          if (!hasExplicit) {
            if (hasUnresolvedContinuationCue(it)) zeroSignalAllowedByCue++;
            else zeroSignalAllowedByHeaderOrQuery++;
          }
        } else {
          zeroSignalBlocked++;
          tokensSavedByGating += estTokens(String(other.it.summary || ''));
        }
      }
    }
    void candMap;
  }

  for (const e of entries) {
    const bc = buildDocumentBreadcrumb(e.item);
    if (bc) {
      breadcrumbsBuilt++;
      const titleLow = String(e.item.title || '').toLowerCase();
      const bcWords = splitLexWords(bc).filter(w => !titleLow.includes(w));
      breadcrumbUniqueAddedTokens += bcWords.length;
    }
  }

  // Real corpus test on zero-signal trailing sibling pairs (e.g. Ch2 p1 -> p2 with bm=0, chamfer=0)
  const realMultiPairs = entries.filter(e => Number(e.item.total_parts || 1) > 1);
  let syntheticZeroSigChecked = 0;
  let syntheticZeroSigBlocked = 0;
  let syntheticZeroSigTokensSaved = 0;
  for (let i = 0; i < realMultiPairs.length - 1; i++) {
    const a = realMultiPairs[i].item;
    const b = realMultiPairs[i + 1].item;
    if (a.doc_id === b.doc_id && Number(b.part_idx) === Number(a.part_idx) + 1) {
      syntheticZeroSigChecked++;
      const allowed = shouldStitchSiblingPart(
        { it: a, bm: 5, chamfer: 0.7 },
        { it: b, bm: 0, chamfer: 0.12 },
        new Set(['unrelated', 'quantum', 'lattice'])
      );
      if (!allowed) {
        syntheticZeroSigBlocked++;
        syntheticZeroSigTokensSaved += estTokens(String(b.summary || '') + ' ' + (b.questions || []).slice(0, 3).join(' '));
      }
    }
  }

  const tCdu0 = performance.now();
  for (let i = 0; i < 100; i++) {
    stitchCoherentDocumentUnits(queryRuns[0].newFused.slice(0, 8), queryRuns[0].newFused, {
      maxUnits: 5,
      query: BENCH_QUERIES[0].q,
    });
  }
  const cduMs = (performance.now() - tCdu0) / 100;

  const step5Summary = {
    multiPartItemsInCorpus: realMultiPairs.length,
    breadcrumbsBuilt,
    breadcrumbUniqueAddedTokens,
    liveCorpusNextPartPairsEvaluated: multiPartChecked,
    blindNextPartPulled,
    gatedSiblingAllowed,
    zeroSignalBlockedLive: zeroSignalBlocked,
    zeroSignalAllowedByCue,
    zeroSignalAllowedByHeaderOrQuery,
    tokensSavedLiveGating: tokensSavedByGating,
    syntheticZeroSignalPairsChecked: syntheticZeroSigChecked,
    syntheticZeroSignalBlocked: syntheticZeroSigBlocked,
    syntheticZeroSignalBlockPct: Number(((syntheticZeroSigBlocked / Math.max(1, syntheticZeroSigChecked)) * 100).toFixed(1)),
    syntheticZeroSignalTokensSaved: syntheticZeroSigTokensSaved,
    avgCduStitchMs: Number(cduMs.toFixed(3)),
  };
  console.log('Step 5:', JSON.stringify(step5Summary));

  // =========================================================================
  // STEP 6 AUDIT: LIVE Gemini DualEnd Single-Pass vs Dual-Order Listwise
  // =========================================================================
  console.log('\n--- Auditing Step 6: LIVE Gemini DualEnd vs Dual-Order Listwise ---');
  const legacyTotalFilterCalls = queryRuns.reduce((s, r) => s + r.legacyCalls, 0);
  const newTotalFilterCalls = queryRuns.reduce((s, r) => s + r.newCalls, 0);
  const routingBreakdown = {
    skipped: queryRuns.filter(r => !r.filterDecision.runFilter).length,
    dualEndSinglePass: queryRuns.filter(r => r.filterDecision.runFilter && !r.filterDecision.dualOrder && r.filterDecision.selectionMode === 'dual_end').length,
    listwiseSinglePass: queryRuns.filter(r => r.filterDecision.runFilter && !r.filterDecision.dualOrder && r.filterDecision.selectionMode === 'listwise').length,
    dualOrder2Pass: queryRuns.filter(r => r.filterDecision.runFilter && r.filterDecision.dualOrder).length,
  };

  // Run live A/B on 2 pools (q04_scheme & q09_intl_org — broad multi-part pools of 6 items!)
  const liveStep6Results: any[] = [];
  for (const qId of ['q04_scheme', 'q09_intl_org']) {
    const qr = queryRuns.find(r => r.bq.id === qId) || queryRuns[3];
    // Give each candidate a unique id wrapper to avoid colliding on chats/document.md#1 during A/B
    const pool = qr.newFused.slice(0, 6).map((c, idx) => ({
      id: `doc_${idx + 1}`,
      title: c.it?.title || `Doc ${idx + 1}`,
      subject: c.it?.subject || 'ga',
      outcome: c.it?.outcome || '-',
      arch: (c.it?.archetypes || []).join(', ') || '-',
      summary: c.it?.summary || '',
      bm: c.bm,
      chamfer: c.chamfer,
      rrf: c.rrf,
      riskScore: c.riskScore,
    }));

    const dualPayloads = buildDualOrderFilterPayloads(qr.bq.q, pool, { intent: 'tutor' });
    const dualEndPayload = dualPayloads.dualEnd!;

    // 1. Live DualEnd single pass
    const rDualEnd = await callGemini({
      label: `step6_dual_end_${qId}`,
      prompt: dualEndPayload.prompt,
      schema: dualEndPayload.responseSchema,
      thinkingLevel: 'minimal',
    });

    // 2. Live Dual-Order 2-pass listwise (forward + reverse)
    const [rFwd, rRev] = await Promise.all([
      callGemini({
        label: `step6_listwise_fwd_${qId}`,
        prompt: dualPayloads.forward.prompt,
        schema: dualPayloads.forward.responseSchema,
        thinkingLevel: 'minimal',
      }),
      callGemini({
        label: `step6_listwise_rev_${qId}`,
        prompt: dualPayloads.reverse.prompt,
        schema: dualPayloads.reverse.responseSchema,
        thinkingLevel: 'minimal',
      }),
    ]);

    const deIds = rDualEnd.parsed?.best_ids || [];
    const lwFused = fuseDualOrderFilterVerdicts(pool, rFwd.parsed, rRev.parsed);
    const lwVerified = lwFused.filter((c: any) => c.llmVerified).map((c: any) => c.id);
    const lwTop1 = lwFused[0]?.id || '';
    const deTop1 = deIds[0] || '';
    const setA = new Set(deIds.map(String));
    const setB = new Set(lwVerified.slice(0, Math.max(1, setA.size)).map(String));
    const inter = [...setA].filter(x => setB.has(x)).length;
    const union = new Set([...setA, ...setB]).size || 1;

    const listwiseWallMs = Math.max(rFwd.metrics.latencyMs, rRev.metrics.latencyMs);
    const listwiseTotalMs = rFwd.metrics.latencyMs + rRev.metrics.latencyMs;
    const listwiseInTok = rFwd.metrics.inputTokens + rRev.metrics.inputTokens;
    const listwiseOutTok = rFwd.metrics.outputTokens + rRev.metrics.outputTokens;
    const listwiseTotalTok = rFwd.metrics.totalTokens + rRev.metrics.totalTokens;

    liveStep6Results.push({
      queryId: qId,
      poolSize: pool.length,
      dualEnd: {
        ok: rDualEnd.ok && Boolean(rDualEnd.parsed),
        latencyMs: rDualEnd.metrics.latencyMs,
        inputTokens: rDualEnd.metrics.inputTokens,
        outputTokens: rDualEnd.metrics.outputTokens,
        totalTokens: rDualEnd.metrics.totalTokens,
        bestIds: deIds,
        worstDropIds: rDualEnd.parsed?.worst_drop_ids || [],
      },
      dualOrderListwise: {
        ok: rFwd.ok && rRev.ok && Boolean(rFwd.parsed && rRev.parsed),
        serialLatencyMs: listwiseTotalMs,
        parallelWallMs: listwiseWallMs,
        inputTokens: listwiseInTok,
        outputTokens: listwiseOutTok,
        totalTokens: listwiseTotalTok,
        top1: lwTop1,
        verifiedIds: lwVerified,
      },
      savings: {
        apiCallsSaved: 1,
        apiCallReductionPct: 50,
        tokenSavingsPct: Number((((listwiseTotalTok - rDualEnd.metrics.totalTokens) / Math.max(1, listwiseTotalTok)) * 100).toFixed(1)),
        serialLatencySavingsPct: Number((((listwiseTotalMs - rDualEnd.metrics.latencyMs) / Math.max(1, listwiseTotalMs)) * 100).toFixed(1)),
        top1Match: Boolean(deTop1 && lwTop1 && deTop1 === lwTop1),
        topSetJaccard: Number((inter / union).toFixed(3)),
      },
    });
  }

  const schemaEmitCheck = buildFinalFilterPayload('test', [{ id: 'a', summary: 'x' }, { id: 'b', summary: 'y' }]);
  const step6Summary = {
    routingOver12Queries: routingBreakdown,
    legacyFilterCalls12Q: legacyTotalFilterCalls,
    newFilterCalls12Q: newTotalFilterCalls,
    routingCallReductionPct: Number((((legacyTotalFilterCalls - newTotalFilterCalls) / Math.max(1, legacyTotalFilterCalls)) * 100).toFixed(1)),
    schemaTypeCaseEmitted: schemaEmitCheck.responseSchema.type, // Flag uppercase "OBJECT"
    liveComparisons: liveStep6Results,
  };
  console.log('Step 6:', JSON.stringify(step6Summary));

  // =========================================================================
  // STEP 7 AUDIT: LIVE Gemini Lost-in-the-Middle Recall + ContextPilot Prefix
  // =========================================================================
  console.log('\n--- Auditing Step 7: LIVE Gemini Lost-in-the-Middle & ContextPilot ---');
  // Build 8 real chunks + embed 2 concrete factual needles from KB-style regulatory items at rank #3 & #4
  const distractors = entries.slice(0, 9).map((e, i) => ({
    key: `chunk_${i}`,
    title: e.item.title || `Unit ${i}`,
    snippet: String(e.item.summary || '').slice(0, 480),
  }));

  const needleCases = [
    {
      id: 'needle_rank4_middle',
      question: 'According to the provided excerpts ONLY, what is the exact PSL target percentage for Small Finance Banks (SFBs) stated for micro-enterprises and what circular code is attached? Answer strictly with the percentage and code.',
      needleRank: 3, // 0-indexed rank #4 of 9 -> buried middle in descending, moved to back-inner or edge in U-shape!
      needleText: '[Priority Sector Lending Update — Circular RBI/2025-26/FIDD-418] Effective Q2 FY26, Small Finance Banks (SFBs) carry a revised sub-target of exactly 8.35% of Adjusted Net Bank Credit (ANBC) specifically earmarked for micro-enterprise borrowers in aspirational districts under audit tag FIDD-418.',
      expected: ['8.35%', 'FIDD-418'],
    },
    {
      id: 'needle_rank2_buried_vs_recency',
      question: 'According to the provided excerpts ONLY, what is the exact maximum daily transaction limit (in INR) for UPI AutoPay e-mandate without AFA for mutual fund subscriptions and its reference tag? Answer strictly with the rupee amount and tag.',
      needleRank: 1, // 0-indexed rank #2 of 9 -> 2nd position in descending vs VERY END (recency edge) in U-shape!
      needleText: '[Payments Infrastructure Note — Ref NPCI/UPI-774B] Under the revised mandate pilot, recurring UPI AutoPay transactions for mutual fund SIPs operate with an AFA-free ceiling of exactly ₹1,18,500 per mandate execution under compliance reference NPCI/UPI-774B.',
      expected: ['1,18,500', 'UPI-774B'],
    },
    {
      id: 'needle_rank5_center_control',
      question: 'According to the provided excerpts ONLY, what is the exact minimum Net Owned Fund (NOF) requirement for newly licensed NBFC-Account Aggregators and its annex code? Answer strictly with the crore amount and annex code.',
      needleRank: 4, // 0-indexed rank #5 of 9 -> moves in U-shape relative to descending
      needleText: '[NBFC-AA Licensing Addendum — Annex DNBR-902] Entities seeking fresh registration as NBFC-Account Aggregators must maintain a minimum Net Owned Fund (NOF) of exactly ₹6.75 crore prior to Certificate of Registration issuance under Annex DNBR-902.',
      expected: ['6.75', 'DNBR-902'],
    },
  ];

  const litmResults: any[] = [];
  for (const nc of needleCases) {
    const baseList = distractors.map((d, i) => ({
      title: d.title,
      snippet: i === nc.needleRank ? nc.needleText : d.snippet,
    }));
    const uShapedList = reorderLostInMiddle(baseList);

    const needlePosDesc = nc.needleRank + 1;
    const needlePosU = uShapedList.findIndex(x => x.snippet === nc.needleText) + 1;

    const fmtPrompt = (list: any[]) =>
      `Excerpts:\n\n${list.map((x, i) => `### Excerpt ${i + 1}: ${x.title}\n${x.snippet}`).join('\n\n')}\n\nQuestion: ${nc.question}`;

    const [rDesc, rU] = await Promise.all([
      callGemini({ label: `step7_desc_${nc.id}`, prompt: fmtPrompt(baseList), thinkingLevel: 'minimal' }),
      callGemini({ label: `step7_ushape_${nc.id}`, prompt: fmtPrompt(uShapedList), thinkingLevel: 'minimal' }),
    ]);

    const hitScore = (txt: string) => {
      const low = txt.toLowerCase();
      return nc.expected.filter(tok => low.includes(tok.toLowerCase())).length / nc.expected.length;
    };

    litmResults.push({
      id: nc.id,
      poolSize: baseList.length,
      needlePosDescending: needlePosDesc,
      needlePosUShaped: needlePosU,
      descendingRecall: hitScore(rDesc.text),
      uShapedRecall: hitScore(rU.text),
      descendingAnswer: rDesc.text.slice(0, 120),
      uShapedAnswer: rU.text.slice(0, 120),
      descendingLatencyMs: rDesc.metrics.latencyMs,
      uShapedLatencyMs: rU.metrics.latencyMs,
      inputTokens: rU.metrics.inputTokens,
    });
  }

  // ContextPilot prefix-lock verification (multi-turn cache stability)
  const cpTurn1 = stabilizeCoordinatorGrounding({
    goal: 'RBI monetary policy SLR CRR',
    searchResults: queryRuns[0].newFused.slice(0, 6).map(c => ({ title: c.it.title, url: c.it.url, topicKey: c.it.topic_key, rrf: c.rrf, snippet: c.it.summary })),
  });
  const cpTurn2 = stabilizeCoordinatorGrounding({
    goal: 'RBI monetary policy SLR CRR',
    searchResults: [
      ...queryRuns[0].newFused.slice(0, 3),
      ...queryRuns[2].newFused.slice(0, 3),
    ].map(c => ({ title: c.it.title, url: c.it.url, topicKey: c.it.topic_key, rrf: c.rrf, snippet: c.it.summary })),
    priorContextIndex: cpTurn1.contextIndex,
  });

  const tU0 = performance.now();
  const arr100 = Array.from({ length: 100 }, (_, i) => i);
  for (let i = 0; i < 10000; i++) reorderLostInMiddle(arr100);
  const reorderPerCallUs = ((performance.now() - tU0) * 1000) / 10000;

  const step7Summary = {
    reorderLatencyPer100ItemsUs: Number(reorderPerCallUs.toFixed(2)),
    avgDescendingRecall: Number((litmResults.reduce((s, r) => s + r.descendingRecall, 0) / litmResults.length).toFixed(3)),
    avgUShapedRecall: Number((litmResults.reduce((s, r) => s + r.uShapedRecall, 0) / litmResults.length).toFixed(3)),
    contextPilotPrefixPreservedTurn2: cpTurn2.stats.prefixHitCount,
    contextPilotLostInMiddleAppliedTurn1: cpTurn1.stats.lostInMiddleApplied,
    contextPilotLostInMiddleAppliedTurn2: cpTurn2.stats.lostInMiddleApplied,
    contextPilotSavedBytesTurn2: cpTurn2.stats.savedBytes,
    needleTrials: litmResults,
  };
  console.log('Step 7:', JSON.stringify({ ...step7Summary, needleTrials: undefined }));

  // =========================================================================
  // END-TO-END LIVE GEMINI BLINDED A/B JUDGE (Baseline vs Steps 1-5)
  // =========================================================================
  console.log('\n--- Running End-to-End Blinded Live Gemini Quality Judge (6 Queries) ---');
  const judgeQueryIds = ['q01_numeric_tf', 'q02_bigram', 'q03_slr_crr', 'q04_scheme', 'q07_awards', 'q09_intl_org'];
  const judgeSchema = {
    type: 'object',
    properties: {
      winner: { type: 'string', enum: ['A', 'B', 'TIE'] },
      relevance_a: { type: 'number' },
      relevance_b: { type: 'number' },
      conciseness_a: { type: 'number' },
      conciseness_b: { type: 'number' },
      reason: { type: 'string' },
    },
    required: ['winner', 'relevance_a', 'relevance_b', 'conciseness_a', 'conciseness_b', 'reason'],
  };

  const judgeResults: any[] = [];
  for (let qi = 0; qi < judgeQueryIds.length; qi++) {
    const qr = queryRuns.find(r => r.bq.id === judgeQueryIds[qi])!;
    // Baseline: old lex + rank RRF, fixed top-5, no lexical MMR
    const basePack = qr.fullBaseFused.slice(0, 5);
    // Enhanced: Step 1 BM25 TF+bigrams, Step 2 DBSF convex, Step 3 lexical MMR, Step 4 Adaptive-k
    const enhDiverse = selectDiverseCandidates(qr.newFused.slice(0, 12), {
      maxSelect: 5,
      minSelect: 2,
      adaptiveK: true,
      lexicalPenaltyWeight: 0.45,
    });
    const baseTxt = basePack.map((c, i) => `[${i + 1}] ${summarizeItemForPrompt(c, 360)}`).join('\n\n');
    const enhTxt = enhDiverse.map((c, i) => `[${i + 1}] ${summarizeItemForPrompt(c, 360)}`).join('\n\n');

    const swap = qi % 2 === 1; // randomize A/B order to kill position bias
    const packA = swap ? enhTxt : baseTxt;
    const packB = swap ? baseTxt : enhTxt;
    const prompt = [
      'You are an impartial search-retrieval evaluation judge.',
      `Query: "${qr.bq.q}"`,
      'Compare Context Pack A vs Context Pack B strictly on:',
      '1. Relevance & factual coverage (0-10): does the pack contain the best passages to answer the query?',
      '2. Conciseness / low noise (0-10): higher if it omits irrelevant/redundant passages without losing essential info.',
      'Return winner = "A", "B", or "TIE", plus numeric scores and a 1-sentence reason.',
      '',
      '=== CONTEXT PACK A ===',
      packA,
      '',
      '=== CONTEXT PACK B ===',
      packB,
    ].join('\n');

    const res = await callGemini({
      label: `e2e_judge_${qr.bq.id}`,
      prompt,
      schema: judgeSchema,
      thinkingLevel: 'minimal',
    });

    const p = res.parsed || {};
    const enhScore = swap ? Number(p.relevance_a || 0) : Number(p.relevance_b || 0);
    const baseScore = swap ? Number(p.relevance_b || 0) : Number(p.relevance_a || 0);
    const enhConc = swap ? Number(p.conciseness_a || 0) : Number(p.conciseness_b || 0);
    const baseConc = swap ? Number(p.conciseness_b || 0) : Number(p.conciseness_a || 0);
    let mappedWinner = 'ERROR';
    if (p.winner === 'TIE') mappedWinner = 'TIE';
    else if (p.winner === 'A') mappedWinner = swap ? 'ENHANCED' : 'BASELINE';
    else if (p.winner === 'B') mappedWinner = swap ? 'BASELINE' : 'ENHANCED';

    judgeResults.push({
      queryId: qr.bq.id,
      kind: qr.bq.kind,
      baseCount: basePack.length,
      enhancedCount: enhDiverse.length,
      baseTokensEst: estTokens(baseTxt),
      enhancedTokensEst: estTokens(enhTxt),
      tokenDeltaPct: Number((((estTokens(enhTxt) - estTokens(baseTxt)) / Math.max(1, estTokens(baseTxt))) * 100).toFixed(1)),
      winner: mappedWinner,
      baseRelevance: baseScore,
      enhancedRelevance: enhScore,
      baseConciseness: baseConc,
      enhancedConciseness: enhConc,
      reason: String(p.reason || '').slice(0, 180),
      latencyMs: res.metrics.latencyMs,
    });
  }

  const totalBaseJudgeToks = judgeResults.reduce((s, r) => s + r.baseTokensEst, 0);
  const totalEnhJudgeToks = judgeResults.reduce((s, r) => s + r.enhancedTokensEst, 0);
  const judgeSummary = {
    queriesJudged: judgeResults.length,
    winsEnhanced: judgeResults.filter(r => r.winner === 'ENHANCED').length,
    winsBaseline: judgeResults.filter(r => r.winner === 'BASELINE').length,
    ties: judgeResults.filter(r => r.winner === 'TIE').length,
    avgBaseRelevance: Number((judgeResults.reduce((s, r) => s + r.baseRelevance, 0) / judgeResults.length).toFixed(2)),
    avgEnhancedRelevance: Number((judgeResults.reduce((s, r) => s + r.enhancedRelevance, 0) / judgeResults.length).toFixed(2)),
    avgBaseConciseness: Number((judgeResults.reduce((s, r) => s + r.baseConciseness, 0) / judgeResults.length).toFixed(2)),
    avgEnhancedConciseness: Number((judgeResults.reduce((s, r) => s + r.enhancedConciseness, 0) / judgeResults.length).toFixed(2)),
    totalBaseTokensEst: totalBaseJudgeToks,
    totalEnhancedTokensEst: totalEnhJudgeToks,
    netContextTokenSavingsPct: Number((((totalBaseJudgeToks - totalEnhJudgeToks) / Math.max(1, totalBaseJudgeToks)) * 100).toFixed(1)),
    perQuery: judgeResults,
  };
  console.log('E2E Judge:', JSON.stringify({ ...judgeSummary, perQuery: undefined }));

  // =========================================================================
  // Live Gemini API Usage Summary & Report Save
  // =========================================================================
  const okCalls = callLog.filter(c => c.ok);
  const totalInputTokens = okCalls.reduce((s, c) => s + c.inputTokens, 0);
  const totalOutputTokens = okCalls.reduce((s, c) => s + c.outputTokens, 0);
  const totalThoughtTokens = okCalls.reduce((s, c) => s + c.thoughtTokens, 0);
  const totalLatencyMs = okCalls.reduce((s, c) => s + c.latencyMs, 0);
  const failedCalls = callLog.filter(c => !c.ok);

  const report = {
    generatedAt: new Date().toISOString(),
    model: AUDIT_MODEL,
    embedModel: EMBED_MODEL,
    corpusStats: {
      totalItems: totalUnits,
      itemsWithRealVectors: withVecsCount,
      queriesTested: BENCH_QUERIES.length,
    },
    apiUsageSummary: {
      totalGenerationCalls: callLog.length,
      succeededCalls: okCalls.length,
      failedCalls: failedCalls.length,
      embedBatchedCallOk: embedOk,
      embedLatencyMs,
      totalInputTokens,
      totalOutputTokens,
      totalThoughtTokens,
      totalTokens: totalInputTokens + totalOutputTokens + totalThoughtTokens,
      totalGenerationLatencyMs: totalLatencyMs,
      avgGenerationLatencyMs: Math.round(totalLatencyMs / Math.max(1, okCalls.length)),
    },
    step1: step1Summary,
    step2: step2Summary,
    step3: step3Summary,
    step4: step4Summary,
    step5: step5Summary,
    step6: step6Summary,
    step7: step7Summary,
    e2eJudge: judgeSummary,
    callLog,
    suiteWallTimeMs: Math.round(performance.now() - tSuiteStart),
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nSaved full audit report to ${REPORT_PATH} in ${report.suiteWallTimeMs} ms`);
  console.log('API Usage:', JSON.stringify(report.apiUsageSummary));
  if (failedCalls.length) console.log('Failed calls:', JSON.stringify(failedCalls));
}

main().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
