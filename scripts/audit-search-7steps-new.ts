import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';

import {
  FINAL_FILTER_MODEL,
  bm25fScore,
  decomposeQueryClausesDetailed,
  prepItemBm25,
  tokenizeQuery,
} from '../src/research/data/search/lexical';
import {
  assessChannelQuality,
  rrfFuseCandidates,
} from '../src/research/data/search/rerank-filter';
import {
  reorderForContextWindow,
  stitchCoherentDocumentUnits,
} from '../src/research/data/search/cdu-grounding';
import {
  ballCarving,
  decodeInt8B64,
  decodeInt8SlabRecord,
  dotFloat,
} from '../src/research/data/search/vectors-predicates';
import {
  scoreChamferMultiVec,
  siftMaxEstimateBinary,
} from '../src/research/data/search/siftmax';
import {
  inferItemHierarchyProfile,
} from '../src/research/data/search/hierarchy';
import { runHybridSearchPipeline } from '../src/research/data/search/pipeline';

const REPORT_PATH = path.resolve('benchmarks/search-7steps-new-audit-report.json');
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

function round(n: number, d = 4): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function estTokens(text: string): number {
  return Math.ceil(String(text || '').length / 4);
}

async function callGemini(opts: {
  label: string;
  prompt: string;
  schema?: Record<string, any>;
  thinkingLevel?: 'minimal' | 'low' | 'medium';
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
    totalTokens: 0,
    error: lastErr,
  };
  callLog.push(metrics);
  return { ok: false, text: '', parsed: null, metrics };
}

async function embedOne(text: string, maxRetries = 2): Promise<Float32Array | null> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res: any = await ai.models.embedContent({
        model: EMBED_MODEL,
        contents: `task: search result | query: ${text}`,
        config: { outputDimensionality: 256 },
      });
      const vals: number[] = res?.embeddings?.[0]?.values || [];
      if (vals.length !== 256) return null;
      const out = new Float32Array(256);
      let nSq = 0;
      for (let i = 0; i < 256; i++) {
        out[i] = vals[i];
        nSq += vals[i] * vals[i];
      }
      const inv = 1 / (Math.sqrt(nSq) || 1);
      for (let i = 0; i < 256; i++) out[i] *= inv;
      return out;
    } catch {
      if (attempt < maxRetries) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function embedMany(texts: string[], concurrency = 4): Promise<Array<Float32Array | null>> {
  const out = new Array<Float32Array | null>(texts.length).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, texts.length) }, async () => {
    while (cursor < texts.length) {
      const i = cursor++;
      out[i] = await embedOne(texts[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------------------
// Corpus loader (real KB index + real 256d int8/slab vectors)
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
  slabBytes: Uint8Array | null;
  decodedVecs: Array<{ f: string; o: string; d: Float32Array; b1?: string; h: number }>;
}

interface LoadedItem {
  item: any;
  shardId: string;
  shardPath: string;
  docVecs: Array<{ f: string; o: string; d: Float32Array; h: number }>;
  rawVecRefs: Array<{ shard: string; idx: number; h: number }>;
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

  const vecShards = new Map<string, RawVecShard>();
  let totalVecFiles = 0;
  let totalRawVecs = 0;
  let liveHubCount = 0;
  const vecJsonFiles = walkJsonFiles('_ai_bundles/vecs');
  for (const vf of vecJsonFiles) {
    const data = JSON.parse(fs.readFileSync(vf, 'utf8'));
    if (!Array.isArray(data.vecs)) continue;
    totalVecFiles++;
    const shardName = path.basename(vf, '.json');
    const relPath = vf.replace(/\\/g, '/');
    const dim = Number(data.dim || 256);
    const stride = Number(data.int8_stride || 4 + dim);
    let slabBytes: Uint8Array | null = null;
    if (data.int8_slab) {
      const binPath = path.join(path.dirname(vf), path.basename(String(data.int8_slab)));
      if (fs.existsSync(binPath)) {
        slabBytes = new Uint8Array(fs.readFileSync(binPath));
      } else {
        const altBin = vf.replace(/\.json$/, '.bin');
        if (fs.existsSync(altBin)) slabBytes = new Uint8Array(fs.readFileSync(altBin));
      }
    }
    const decodedVecs: RawVecShard['decodedVecs'] = [];
    for (let i = 0; i < data.vecs.length; i++) {
      totalRawVecs++;
      const v = data.vecs[i];
      if (typeof v?.h === 'number' && v.h > 0) liveHubCount++;
      let d: Float32Array | null = null;
      if (slabBytes) {
        d = decodeInt8SlabRecord(slabBytes, i * stride, dim);
      } else if (v?.b) {
        d = decodeInt8B64(v.b, Number(v.s || 1));
      }
      if (d && d.length === dim) {
        // unit normalize
        let nSq = 0;
        for (let k = 0; k < dim; k++) nSq += d[k] * d[k];
        if (nSq > 1e-12) {
          const inv = 1 / Math.sqrt(nSq);
          const u = new Float32Array(dim);
          for (let k = 0; k < dim; k++) u[k] = d[k] * inv;
          decodedVecs.push({ f: v.f || 'concept', o: v.o || '', d: u, b1: v.b1, h: Number(v.h || 0) });
          continue;
        }
      }
      decodedVecs.push({ f: v?.f || 'concept', o: v?.o || '', d: new Float32Array(dim), b1: v?.b1, h: Number(v?.h || 0) });
    }
    vecShards.set(shardName, { shardName, relPath, data, slabBytes, decodedVecs });
  }

  const idxShards = new Map<string, any>();
  const idxFiles = walkJsonFiles('_ai_bundles/idx').filter(f => !f.endsWith('catalog.json'));
  const entries: LoadedItem[] = [];
  let sumDocLen = 0;

  for (const f of idxFiles) {
    const relPath = f.replace(/\\/g, '/');
    const json = JSON.parse(fs.readFileSync(f, 'utf8'));
    idxShards.set(relPath, json);
    const shardId = path.basename(f, '.json');
    const vShard = vecShards.get(shardId);
    const p2v = vShard?.data?.p2v || null;
    const items: any[] = json.items || [];
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const prep = prepItemBm25(it);
      sumDocLen += prep.docLen;
      const docVecs: LoadedItem['docVecs'] = [];
      const rawVecRefs: LoadedItem['rawVecRefs'] = [];
      if (vShard && p2v && Array.isArray(p2v[idx])) {
        for (const vi of p2v[idx]) {
          const dv = vShard.decodedVecs[vi];
          if (dv && dv.d.some(x => x !== 0)) {
            docVecs.push({ f: dv.f, o: dv.o, d: dv.d, h: dv.h });
            rawVecRefs.push({ shard: shardId, idx: vi, h: dv.h });
          }
        }
      } else if (vShard && Array.isArray(it.vec_indices)) {
        for (const vi of it.vec_indices) {
          const dv = vShard.decodedVecs[vi];
          if (dv && dv.d.some(x => x !== 0)) {
            docVecs.push({ f: dv.f, o: dv.o, d: dv.d, h: dv.h });
            rawVecRefs.push({ shard: shardId, idx: vi, h: dv.h });
          }
        }
      } else if (vShard && vShard.decodedVecs[idx] && vShard.decodedVecs[idx].d.some(x => x !== 0)) {
        const dv = vShard.decodedVecs[idx];
        docVecs.push({ f: dv.f, o: dv.o, d: dv.d, h: dv.h });
        rawVecRefs.push({ shard: shardId, idx, h: dv.h });
      }
      entries.push({ item: it, shardId, shardPath: relPath, docVecs, rawVecRefs });
    }
  }

  // Build pipeline-compatible shard maps
  const shardByPath = new Map<string, any>();
  for (const [p, d] of idxShards.entries()) {
    shardByPath.set(p, d);
    shardByPath.set(p.replace(/^_ai_bundles\//, ''), d);
  }
  const vecByPath = new Map<string, any>();
  for (const [, vs] of vecShards.entries()) {
    vecByPath.set(vs.relPath, vs.data);
    vecByPath.set(vs.relPath.replace(/^_ai_bundles\//, ''), vs.data);
  }

  const fdeRouterTemplate = fs.existsSync('_ai_bundles/vecs/fde-router.json')
    ? JSON.parse(fs.readFileSync('_ai_bundles/vecs/fde-router.json', 'utf8'))
    : null;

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

  const makePipelineAdapters = () => {
    const clonedFde = fdeRouterTemplate ? JSON.parse(JSON.stringify(fdeRouterTemplate)) : null;
    const clonedVecByPath = new Map<string, any>();
    for (const [k, v] of vecByPath.entries()) {
      clonedVecByPath.set(k, v);
    }
    return {
      loadBootstrap: async () => ({ catalog, sessions: [], fdeRouter: clonedFde }),
      loadShards: async () => {},
      getShard: (p: string) => shardByPath.get(p) || shardByPath.get(p.replace(/^_ai_bundles\//, '')) || null,
      getVecShard: (p: string) => clonedVecByPath.get(p) || clonedVecByPath.get(p.replace(/^_ai_bundles\//, '')) || null,
      loadVecSlabRanges,
    };
  };

  return {
    catalog,
    idfMap,
    avgDocLen: entries.length ? sumDocLen / entries.length : 280,
    totalUnits: entries.length,
    entries,
    vecShards,
    idxShards,
    shardByPath,
    vecByPath,
    makePipelineAdapters,
    vecAudit: { totalVecFiles, totalRawVecs, liveHubCount },
  };
}

// Mirror of build-kb.py compute_corpus_hubness_scores (k=10, min_excess=0.005, max_hub=0.5)
function computeExactCorpusHubness(
  vecShards: Map<string, RawVecShard>,
  k = 10,
  minExcess = 0.005,
  maxHub = 0.5
) {
  const refs: Array<{ shard: string; idx: number; f: string; u: Float32Array }> = [];
  for (const [, vs] of vecShards.entries()) {
    for (let i = 0; i < vs.decodedVecs.length; i++) {
      const dv = vs.decodedVecs[i];
      if (!dv.d.some(x => x !== 0)) continue;
      refs.push({ shard: vs.shardName, idx: i, f: dv.f, u: dv.d });
    }
  }
  const n = refs.length;
  const t0 = performance.now();
  const rVals = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ui = refs[i].u;
    const sims = new Float32Array(n - 1);
    let ptr = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = dotFloat(ui, refs[j].u);
      sims[ptr++] = d > 0 ? d : 0;
    }
    sims.sort();
    let sum = 0;
    const effK = Math.min(k, n - 1);
    for (let t = sims.length - effK; t < sims.length; t++) sum += sims[t];
    rVals[i] = sum / effK;
  }
  const computeMs = performance.now() - t0;

  const sortedR = Array.from(rVals).sort((a, b) => a - b);
  const mid = n >>> 1;
  const rMed = (n & 1) === 1 ? sortedR[mid] : 0.5 * (sortedR[mid - 1] + sortedR[mid]);
  const rMin = sortedR[0];
  const rMax = sortedR[n - 1];
  const rP90 = sortedR[Math.floor(n * 0.9)];

  const hubMap = new Map<string, number>();
  let sparseBytes = 0;
  let hubSum = 0;
  const topHubs: Array<{ key: string; shard: string; idx: number; facet: string; rT: number; h: number }> = [];
  for (let i = 0; i < n; i++) {
    const excess = rVals[i] - rMed;
    if (excess > minExcess) {
      const h = round(Math.min(maxHub, excess), 4);
      const key = `${refs[i].shard}:${refs[i].idx}`;
      hubMap.set(key, h);
      hubSum += h;
      sparseBytes += `,"h":${h}`.length;
      topHubs.push({ key, shard: refs[i].shard, idx: refs[i].idx, facet: refs[i].f, rT: round(rVals[i], 4), h });
    }
  }
  topHubs.sort((a, b) => b.h - a.h);
  return {
    totalVecs: n,
    hubCount: hubMap.size,
    hubPct: round((hubMap.size / Math.max(1, n)) * 100, 1),
    rMin: round(rMin, 4),
    rMed: round(rMed, 4),
    rP90: round(rP90, 4),
    rMax: round(rMax, 4),
    avgHubExcess: hubMap.size ? round(hubSum / hubMap.size, 4) : 0,
    sparseJsonBytesAdded: sparseBytes,
    computeMs: round(computeMs, 2),
    topHubs: topHubs.slice(0, 10),
    hubMap,
  };
}

// ---------------------------------------------------------------------------
// Query suite grounded in real KB shards
// ---------------------------------------------------------------------------

const BENCH_QUERIES = [
  { id: 'q01_rbi', kind: 'exact_core', q: 'RBI monetary policy repo rate inflation target MPC' },
  { id: 'q02_banking', kind: 'exact_core', q: 'banking financial awareness priority sector lending KYC NBFC' },
  { id: 'q03_budget', kind: 'broad_chapter', q: 'Indian economy union budget fiscal deficit GDP growth' },
  { id: 'q04_schemes', kind: 'broad_chapter', q: 'government schemes financial inclusion pension insurance' },
  { id: 'q05_awards', kind: 'sharp_lookup', q: 'awards honours Nobel Booker Padma Bharat Ratna' },
  { id: 'q06_sports', kind: 'sharp_lookup', q: 'sports championships cricket grand slam Olympics trophy' },
  { id: 'q07_intl_org', kind: 'sharp_lookup', q: 'international organisations headquarters IMF World Bank UN' },
  { id: 'q08_polity', kind: 'broad_chapter', q: 'Indian polity constitution articles amendments parliament' },
  { id: 'q09_mcp', kind: 'distilled_tech', q: 'MCP scaling plug-and-play connectors tool routing' },
  { id: 'q10_llm_route', kind: 'distilled_tech', q: 'optimizing two-step LLM routing latency cost' },
  { id: 'q11_paraphrase_bank', kind: 'paraphrase', q: 'how central bank controls liquidity borrowing cost price stability' },
  { id: 'q12_paraphrase_rag', kind: 'paraphrase', q: 'connecting external tool servers without inflating prompt tokens' },
];

const CONTRAST_QUERIES = [
  { id: 'c01_no_nbfc', q: 'banking regulations without NBFCs', posClause: 'banking regulations', negClause: 'NBFCs' },
  { id: 'c02_except_budget', q: 'Indian economy policy except union budget', posClause: 'Indian economy policy', negClause: 'union budget' },
  { id: 'c03_no_awards', q: 'appointments and resignations excluding awards honours', posClause: 'appointments and resignations', negClause: 'awards honours' },
  { id: 'c04_no_sports', q: 'international organisations HQ without sports championships', posClause: 'international organisations HQ', negClause: 'sports championships' },
  { id: 'c05_instead_mcp', q: 'two-step LLM routing instead of MCP connectors', posClause: 'two-step LLM routing', negClause: 'MCP connectors' },
  { id: 'c06_no_polity', q: 'geography national parks Ramsar rather than constitution polity', posClause: 'geography national parks Ramsar', negClause: 'constitution polity' },
];

// Multi-clause bridge queries likely to leave one clause weak in Pass-1 and trigger Q-RAG residual hop
const RESIDUAL_HOP_QUERIES = [
  { id: 'rh01_mpc_slr', q: 'RBI repo rate MPC decisions and comparative adjectives grammar rules' },
  { id: 'rh02_mcp_sarfaesi', q: 'MCP plug and play connectors and SARFAESI NPA recovery timelines' },
  { id: 'rh03_basel_github', q: 'Basel III capital adequacy norms and GitHub Actions workflow errors' },
  { id: 'rh04_llm_dicgc', q: 'two step LLM routing optimization and DICGC deposit insurance coverage' },
];

// Simple deterministic local scorer matching Stage-2 pipeline components for controlled ablation
function runControlledAblation(
  corpus: ReturnType<typeof loadRealCorpus>,
  query: string,
  qVecs: Float32Array[],
  opts: {
    hubMap?: Map<string, number> | null;
    hubPenalty?: boolean;
    hubLambda?: number;
    clauseSigns?: number[] | null;
    signedMaxSim?: boolean;
    negMargin?: number;
    weakestLinkGuard?: boolean;
    packUShaped?: boolean;
  }
) {
  const qTokObj = tokenizeQuery(query.toLowerCase());
  const minChamfer = 0.28;
  const hubPenalty = Boolean(opts.hubPenalty);
  const hubLambda = opts.hubLambda ?? 0.5;
  const signedMaxSim = Boolean(opts.signedMaxSim);
  const negMargin = opts.negMargin;

  const tTotal0 = performance.now();

  // Lexical BM25F
  const tLex0 = performance.now();
  const scored: any[] = corpus.entries.map(e => {
    const res = bm25fScore(
      e.item,
      qTokObj,
      query.toLowerCase(),
      corpus.idfMap,
      corpus.avgDocLen
    );
    const docVecs = opts.hubMap
      ? e.docVecs.map((dv, idx) => {
          const ref = e.rawVecRefs[idx];
          const h = ref ? (opts.hubMap!.get(`${ref.shard}:${ref.idx}`) || 0) : dv.h;
          return { ...dv, h };
        })
      : e.docVecs;
    return {
      it: e.item,
      bm: res.score,
      origBm: res.score,
      hits: res.hits || [],
      matchedQs: res.matchedQs || [],
      lexClauseRisk: res.lexClauseRisk || 0,
      docVecs,
      chamfer: 0,
      origChamfer: 0,
      clauseSims: [] as number[],
      clauseRisk: 0,
      minClauseSim: 0,
      bestFacet: '',
      vecReason: '',
      negPenalty: 0,
      hubAdjusted: false,
      refined: docVecs.length > 0,
    };
  });
  const lexMs = performance.now() - tLex0;

  // Dense exact Chamfer MaxSim
  const tVec0 = performance.now();
  let hubAdjustedDocs = 0;
  let negPenalizedDocs = 0;
  let totalNegPenalty = 0;
  for (const s of scored) {
    if (!s.docVecs.length || !qVecs.length) continue;
    const ex = scoreChamferMultiVec(qVecs, s.docVecs, {
      hubPenalty,
      hubLambda,
      ...(opts.clauseSigns ? { clauseSigns: opts.clauseSigns } : {}),
      signedMaxSim,
      ...(negMargin !== undefined ? { negMargin } : {}),
    });
    s.chamfer = ex.chamfer;
    s.origChamfer = ex.chamfer;
    s.clauseSims = ex.clauseSims || [];
    s.clauseRisk = ex.clauseRisk || 0;
    s.minClauseSim = ex.minClauseSim || 0;
    s.bestFacet = ex.bestFacet || '';
    s.vecReason = ex.vecReason || '';
    s.negPenalty = ex.negPenalty || 0;
    s.hubAdjusted = Boolean(ex.hubAdjusted);
    if (ex.hubAdjusted) hubAdjustedDocs++;
    if ((ex.negPenalty || 0) > 0) {
      negPenalizedDocs++;
      totalNegPenalty += ex.negPenalty;
    }
  }
  const vecPass1Ms = performance.now() - tVec0;

  // Fusion (Step 2 Weakest-Link Guard + deterministic hierarchy prior)
  const tFuse0 = performance.now();
  const pool = scored.filter(e => e.bm > 0 || e.chamfer >= minChamfer);
  const fusionMeta: { degradedChannel: 'lex' | 'vec' | null; hierarchyPrior: any } = {
    degradedChannel: null,
    hierarchyPrior: null,
  };
  const fused = rrfFuseCandidates(pool, qVecs.length > 0, {
    query,
    intent: 'search',
    weakestLinkGuard: opts.weakestLinkGuard !== false,
    metaOut: fusionMeta,
  });
  const fuseMs = performance.now() - tFuse0;

  const cdus = stitchCoherentDocumentUnits(fused.slice(0, 15), fused, {
    maxUnits: 5,
    query,
    diverse: true,
    packUShaped: Boolean(opts.packUShaped),
  });
  const totalMs = performance.now() - tTotal0;

  const top5 = fused.slice(0, 5);
  const top1Margin = top5.length >= 2 && top5[0].rrf > 0 ? (top5[0].rrf - top5[1].rrf) / top5[0].rrf : 0;

  return {
    fused,
    top5,
    cdus,
    top1Margin: round(top1Margin, 4),
    degradedChannel: fusionMeta.degradedChannel,
    hierarchyPrior: fusionMeta.hierarchyPrior,
    hubAdjustedDocs,
    negPenalizedDocs,
    avgNegPenalty: negPenalizedDocs ? round(totalNegPenalty / negPenalizedDocs, 4) : 0,
    timings: {
      lexMs: round(lexMs, 3),
      vecPass1Ms: round(vecPass1Ms, 3),
      fuseMs: round(fuseMs, 3),
      totalMs: round(totalMs, 3),
    },
  };
}

function docKey(c: any): string {
  return String(c?.it?.url || c?.it?.doc_id || c?.it?.title || '');
}

function topKOverlap(a: any[], b: any[], k = 5): number {
  const sA = new Set(a.slice(0, k).map(docKey));
  let hit = 0;
  for (const x of b.slice(0, k)) if (sA.has(docKey(x))) hit++;
  return hit;
}

function formatPackForJudge(items: any[]): string {
  return items
    .map((c, idx) => {
      const it = c?.it || {};
      const title = String(it.title || 'Untitled').slice(0, 120);
      const summary = String(it.summary || (it.concepts || []).join(', ') || '').replace(/\s+/g, ' ').slice(0, 260);
      const gran = c?.granularity || inferItemHierarchyProfile(c).granularity;
      return `[${idx + 1}] (${gran}) ${title}\n${summary}`;
    })
    .join('\n\n');
}

async function main() {
  console.log('=== Comprehensive Audit: Consolidated & Calibrated Retrieval Stack (Live Gemini API) ===');
  const tStart = performance.now();

  const corpus = loadRealCorpus();
  const vecItems = corpus.entries.filter(e => e.docVecs.length > 0).length;
  console.log(
    `Loaded ${corpus.totalUnits} real KB items (${vecItems} vectorized). ` +
    `Live shards: ${corpus.vecAudit.totalVecFiles} files, ${corpus.vecAudit.totalRawVecs} vecs, ` +
    `liveHubCount=${corpus.vecAudit.liveHubCount}`
  );

  // Check Gemini API key
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not set in environment');
  }

  // Embed all benchmark, contrast (raw vs stripped neg clause), and residual-hop queries live with gemini-embedding-2
  const tEmb0 = performance.now();
  const benchTexts = BENCH_QUERIES.map(b => b.q);
  const contrastTexts: string[] = [];
  for (const c of CONTRAST_QUERIES) {
    const decomp = decomposeQueryClausesDetailed(c.q);
    const negIdx = (decomp.signs || []).findIndex(s => s === -1);
    const strippedNeg = negIdx >= 0 ? decomp.clauses[negIdx] : c.negClause;
    contrastTexts.push(c.q, c.posClause, strippedNeg, `without ${c.negClause}`);
  }
  const residualMeta = RESIDUAL_HOP_QUERIES.map(r => {
    const decomp = decomposeQueryClausesDetailed(r.q, { maxClauses: 4 });
    return { ...r, clauses: decomp.clauses.length >= 2 ? decomp.clauses : r.q.split(/\s+and\s+/i).map(x => x.trim()) };
  });
  const residualFlatTexts: string[] = [];
  for (const rm of residualMeta) {
    residualFlatTexts.push(rm.q, ...rm.clauses);
  }
  const allTexts = [...benchTexts, ...contrastTexts, ...residualFlatTexts];
  const allEmbs = await embedMany(allTexts, 6);
  const embedMs = Math.round(performance.now() - tEmb0);

  let offset = 0;
  const benchEmbs = allEmbs.slice(offset, offset + benchTexts.length);
  offset += benchTexts.length;
  const contrastEmbs = allEmbs.slice(offset, offset + contrastTexts.length);
  offset += contrastTexts.length;
  const residualVecBundles = residualMeta.map(rm => {
    const slice = allEmbs.slice(offset, offset + 1 + rm.clauses.length);
    offset += 1 + rm.clauses.length;
    return { ...rm, qVecs: slice.filter((v): v is Float32Array => Boolean(v)) };
  });

  const embOkCount = allEmbs.filter(Boolean).length;
  console.log(`Live ${EMBED_MODEL}: ${embOkCount}/${allTexts.length} 256d embeddings in ${embedMs} ms`);

  // =========================================================================
  // STEP 1 — U-Shaped Context Packing ("Lost in the Middle", arXiv:2410.05983)
  // =========================================================================
  console.log('\n[Step 1] Auditing U-Shaped Context Packing...');
  const step1Bench: Record<string, any> = {};
  for (const k of [5, 10, 50, 200, 1000]) {
    const arr = Array.from({ length: k }, (_, i) => ({ id: i, text: `doc_${i}` }));
    const iters = k <= 50 ? 5000 : 1000;
    const t0 = performance.now();
    for (let it = 0; it < iters; it++) reorderForContextWindow(arr);
    const usPerCall = ((performance.now() - t0) * 1000) / iters;
    step1Bench[`K${k}`] = { usPerCall: round(usPerCall, 3) };
  }

  // Harder live Gemini Lost-in-the-Middle test (~2,400–3,000 tokens, 12 dense excerpts)
  const filler = [
    'RBI Monetary Policy Committee (MPC) meets bi-monthly to review the repo rate, SDF, MSF, and CRR frameworks while keeping CPI inflation within the 4% +/- 2% tolerance band. Liquidity management uses 14-day variable rate repo auctions.',
    'Scheduled Commercial Banks must maintain Priority Sector Lending (PSL) at 40% of ANBC or CEOBE, whichever is higher. Domestic banks allocate 18% to agriculture and 7.5% to micro enterprises, reviewed quarterly by RBI FIDD.',
    'Basel III Capital Adequacy norms prescribe a minimum CRAR of 9% for Indian banks (11.5% including the 2.5% Capital Conservation Buffer). CET1 ratio must remain at least 5.5% excluding buffers, with AT1 capped at 1.5%.',
    'Under SARFAESI Act 2002, secured creditors issue a 60-day demand notice under Section 13(2) before enforcing security interest on non-performing assets exceeding Rs 1 lakh without court intervention.',
    'PM Jan Dhan Yojana provides basic savings bank deposit accounts with zero minimum balance, RuPay debit cards, and Rs 2 lakh accidental insurance cover for accounts opened after August 28, 2018.',
    'Atal Pension Yojana targets unorganized sector workers aged 18 to 40, guaranteeing monthly pensions of Rs 1,000 to Rs 5,000 starting at age 60, administered by PFRDA through bank branches.',
    'Small Finance Banks face a 75% PSL mandate and must open at least 25% of their banking outlets in unbanked rural centres. Minimum paid-up voting equity capital requirement was raised to Rs 200 crore.',
    'Payments Banks may accept demand deposits up to Rs 2 lakh per individual customer, issue ATM/debit cards, and distribute mutual funds, but cannot undertake direct lending activities or issue credit cards.',
    'National Bank for Financing Infrastructure and Development (NaBFID) operates as a statutory Development Finance Institution with initial authorised share capital of Rs 1 lakh crore focused on long-term infrastructure.',
    'Regional Rural Banks (RRBs) follow a 50:15:35 shareholding split among the Central Government, State Government, and Sponsor Bank respectively, and carry a 75% priority sector lending target.',
    'DICGC insures eligible bank deposits including principal and interest up to Rs 5 lakh per depositor per bank across commercial banks, RRBs, cooperative banks, and licensed foreign bank branches in India.',
    'TReDS platforms facilitate electronic discounting of trade receivables for MSMEs from corporate and PSU buyers without recourse to the seller, settling invoices through NPCI/clearing mechanisms.',
  ];
  const needleConfigs = [
    {
      id: 'needle_mid_rank6',
      needleRankIdx: 5, // 0-indexed: rank 6 of 12 (dead center in descending, moves toward edge in U-shaped)
      needle: 'CIRCULAR REF RBID/SLR-8842: For FY 2026-27 pilot green-deposit refinance windows, the concessional statutory reserve discount is exactly 1.65% capped at Rs 4,250 crore per bank.',
      question: 'According to the excerpts, what is the exact concessional statutory reserve discount percentage, cap amount, and circular reference code for the FY 2026-27 green-deposit refinance window? Return ONLY the percentage, cap, and circular code.',
      expectedTokens: ['1.65', '4,250', '8842'],
    },
    {
      id: 'needle_mid_rank4',
      needleRankIdx: 3, // rank 4 of 12
      needle: 'ANNEXURE NBFC/SBR-619: Upper-layer NBFCs transitioning to core banking telemetry must retain an incremental Tier-1 liquidity buffer of exactly 3.40% with quarterly filing code UBL-Q4-77.',
      question: 'What exact incremental Tier-1 liquidity buffer percentage and quarterly filing code apply to upper-layer NBFCs under Annexure NBFC/SBR-619? Return ONLY the percentage and code.',
      expectedTokens: ['3.40', 'UBL-Q4-77'],
    },
    {
      id: 'needle_mid_rank8',
      needleRankIdx: 7, // rank 8 of 12
      needle: 'DIRECTIVE UPI/SETTLE-531: Cross-border merchant QR settlements above USD 1,800 incur an escrow verification surcharge of exactly 0.42% under clearing batch ID XR-908.',
      question: 'What exact escrow verification surcharge percentage and clearing batch ID apply to cross-border merchant QR settlements above USD 1,800? Return ONLY the percentage and ID.',
      expectedTokens: ['0.42', 'XR-908'],
    },
  ];
  const step1Trials: any[] = [];
  for (const nc of needleConfigs) {
    const docs = filler.slice(0, 12);
    docs[nc.needleRankIdx] = nc.needle;
    const uDocs = reorderForContextWindow(docs, { minItems: 4 });
    const descPos = docs.indexOf(nc.needle) + 1;
    const uPos = uDocs.indexOf(nc.needle) + 1;
    const mkPrompt = (arr: string[]) =>
      `Answer strictly using the excerpts below.\n\n${arr.map((d, i) => `[Excerpt ${i + 1}] ${d}`).join('\n\n')}\n\nQuestion: ${nc.question}`;
    const [rDesc, rU] = await Promise.all([
      callGemini({ label: `step1_desc_${nc.id}`, prompt: mkPrompt(docs) }),
      callGemini({ label: `step1_ushape_${nc.id}`, prompt: mkPrompt(uDocs) }),
    ]);
    const scoreAns = (txt: string) => {
      const hit = nc.expectedTokens.filter(tok => txt.toLowerCase().includes(tok.toLowerCase())).length;
      return round(hit / nc.expectedTokens.length, 2);
    };
    step1Trials.push({
      id: nc.id,
      poolSize: 12,
      estPromptTokens: estTokens(mkPrompt(docs)),
      needlePosDescending: descPos,
      needlePosUShaped: uPos,
      descRecall: scoreAns(rDesc.text),
      uShapedRecall: scoreAns(rU.text),
      descLatencyMs: rDesc.metrics.latencyMs,
      uShapedLatencyMs: rU.metrics.latencyMs,
      descAns: rDesc.text.slice(0, 90),
      uShapedAns: rU.text.slice(0, 90),
    });
  }
  const step1AvgDesc = round(step1Trials.reduce((a, t) => a + t.descRecall, 0) / step1Trials.length, 3);
  const step1AvgU = round(step1Trials.reduce((a, t) => a + t.uShapedRecall, 0) / step1Trials.length, 3);

  // Extended 30-excerpt longer-context needle test (~4,000+ chars / ~2,200+ tokens) to test deeper-middle position
  const longFiller = [
    ...filler,
    'Priority Sector Lending Certificates (PSLCs) allow banks to trade shortfalls and surpluses across four categories: Agriculture, SF/MF, Micro Enterprises, and General without transferring underlying loan assets or risks.',
    'Statutory Liquidity Ratio (SLR) requires Scheduled Commercial Banks to maintain a prescribed percentage of Net Demand and Time Liabilities in liquid assets such as cash, gold, and unencumbered approved government securities.',
    'Cash Reserve Ratio (CRR) mandates holding a specified share of NDTL strictly in current account balances with the Reserve Bank of India, earning zero interest income for member banks.',
    'Standing Deposit Facility (SDF), introduced in April 2022 without collateral absorption requirements, serves as the floor of the Liquidity Adjustment Facility (LAF) corridor below the policy repo rate.',
    'Marginal Standing Facility (MSF) permits scheduled banks to borrow overnight from RBI against approved SLR securities up to a prescribed NDTL ceiling during acute interbank liquidity stress.',
    'Prompt Corrective Action (PCA) Framework tracks CRAR, Net NPA ratio, and Leverage Ratio thresholds to enforce mandatory risk-reduction and capital restoration triggers on stressed commercial banks and NBFCs.',
    'Integrated Ombudsman Scheme 2021 consolidated three erstwhile RBI ombudsman frameworks under One Nation One Ombudsman for cost-free resolution of customer complaints against regulated entities.',
    'Insolvency and Bankruptcy Code 2016 establishes a time-bound 180-day (extendable to 270/330 days) Corporate Insolvency Resolution Process overseen by IBBI through the National Company Law Tribunal.',
    'Foreign Exchange Management Act (FEMA) 1999 regulates current and capital account transactions, Liberalised Remittance Scheme (LRS) ceilings of USD 250,000 per financial year, and external commercial borrowings.',
    'Lead Bank Scheme assigns district-level credit coordination responsibility to designated public sector or private banks to align annual District Credit Plans with financial inclusion milestones.',
    'Kisan Credit Card (KCC) delivers short-term crop cultivation limits, post-harvest working capital, and allied animal husbandry/fisheries credit with interest subvention for prompt repayment.',
    'Sovereign Gold Bond (SGB) Scheme issues RBI-backed securities denominated in grams of gold with an 8-year tenor, 5th-year exit option, and 2.50% per annum fixed semi-annual coupon.',
    'Central KYC Records Registry (CKYCR), operated by CERSAI, assigns a unique 14-digit KYC Identifier eliminating repetitive identity verification across SEBI, IRDAI, PFRDA, and RBI institutions.',
    'Account Aggregator (AA) framework enables consent-based, encrypted, real-time sharing of financial information among Financial Information Providers and Financial Information Users licensed by RBI.',
    'Legal Entity Identifier (LEI) is a mandatory 20-character alphanumeric code for non-individual borrowers enjoying aggregate fund and non-fund based banking exposure of Rs 5 crore or above.',
    'Positive Pay System developed by NPCI re-confirms key cheque details for high-value clearing transactions above Rs 50,000 to mitigate alteration and counterfeit instrument fraud.',
    'Unified Payments Interface (UPI) Lite supports small-value offline/PIN-less wallet transactions up to Rs 500 per payment with an on-device wallet cap to decongest core banking switches.',
    'Trade Settlement in INR mechanism permits authorised dealer banks to open Special Rupee Vostro Accounts (SRVAs) for correspondent banks of partner trading countries.',
  ].slice(0, 30);
  const longNeedleConfigs = [
    {
      id: 'long30_mid_rank14',
      needleRankIdx: 13, // 14 of 30 -> deep middle descending, moves to edge in U-shaped
      needle: 'MASTER DIRECTION RBI/FIT-4490: Tokenized card-on-file vaults in Tier-3 clearing zones must rotate cryptographic key salts every 19 days under audit code TKZ-884.',
      question: 'According to the excerpts, what is the key rotation interval in days and the audit code under Master Direction RBI/FIT-4490? Return ONLY the days and audit code.',
      expectedTokens: ['19', 'TKZ-884'],
    },
    {
      id: 'long30_mid_rank16',
      needleRankIdx: 15, // 16 of 30 -> deep middle descending
      needle: 'CIRCULAR DFSS/PFR-702: Co-lending escrow reconciliations between sponsor RRBs and fintech BCs must settle within T+2 hours using settlement tag CLG-559.',
      question: 'What exact settlement window and settlement tag are required under Circular DFSS/PFR-702? Return ONLY the settlement window and tag.',
      expectedTokens: ['T+2', 'CLG-559'],
    },
  ];
  const step1LongTrials: any[] = [];
  for (const nc of longNeedleConfigs) {
    const docs = longFiller.slice(0, 30);
    docs[nc.needleRankIdx] = nc.needle;
    const uDocs = reorderForContextWindow(docs, { minItems: 4 });
    const descPos = docs.indexOf(nc.needle) + 1;
    const uPos = uDocs.indexOf(nc.needle) + 1;
    const mkPrompt = (arr: string[]) =>
      `Answer strictly using the excerpts below.\n\n${arr.map((d, i) => `[Excerpt ${i + 1}] ${d}`).join('\n\n')}\n\nQuestion: ${nc.question}`;
    const [rDesc, rU] = await Promise.all([
      callGemini({ label: `step1_long_desc_${nc.id}`, prompt: mkPrompt(docs) }),
      callGemini({ label: `step1_long_ushape_${nc.id}`, prompt: mkPrompt(uDocs) }),
    ]);
    const scoreAns = (txt: string) => {
      const hit = nc.expectedTokens.filter(tok => txt.toLowerCase().includes(tok.toLowerCase())).length;
      return round(hit / nc.expectedTokens.length, 2);
    };
    step1LongTrials.push({
      id: nc.id,
      poolSize: 30,
      estPromptTokens: estTokens(mkPrompt(docs)),
      needlePosDescending: descPos,
      needlePosUShaped: uPos,
      descRecall: scoreAns(rDesc.text),
      uShapedRecall: scoreAns(rU.text),
      descLatencyMs: rDesc.metrics.latencyMs,
      uShapedLatencyMs: rU.metrics.latencyMs,
      descAns: rDesc.text.slice(0, 90),
      uShapedAns: rU.text.slice(0, 90),
    });
  }
  const step1LongAvgDesc = round(step1LongTrials.reduce((a, t) => a + t.descRecall, 0) / step1LongTrials.length, 3);
  const step1LongAvgU = round(step1LongTrials.reduce((a, t) => a + t.uShapedRecall, 0) / step1LongTrials.length, 3);
  console.log(`  Recall: short12 desc=${step1AvgDesc} vs U=${step1AvgU} | long30 desc=${step1LongAvgDesc} vs U=${step1LongAvgU} | K=1000: ${step1Bench.K1000.usPerCall} us/call`);

  // =========================================================================
  // STEP 2 — Weakest-Link Channel Quality Guard (arXiv:2508.01405)
  // =========================================================================
  console.log('\n[Step 2] Auditing Weakest-Link Channel Quality Guard...');
  let step2RealTriggers = 0;
  const step2RealDetails: any[] = [];
  for (let i = 0; i < BENCH_QUERIES.length; i++) {
    const bq = BENCH_QUERIES[i];
    const qv = benchEmbs[i];
    if (!qv) continue;
    const on = runControlledAblation(corpus, bq.q, [qv], { weakestLinkGuard: true });
    if (on.degradedChannel) step2RealTriggers++;
    const lexQ = assessChannelQuality(on.fused.map((c: any) => c.bm), 'lex');
    const vecQ = assessChannelQuality(on.fused.map((c: any) => c.chamfer), 'vec', { minPositive: 0.25 });
    step2RealDetails.push({
      id: bq.id,
      degradedChannel: on.degradedChannel,
      lexReason: lexQ.reason,
      lexPeak: round(lexQ.peak, 3),
      lexRelGap: round(lexQ.relativeGap, 3),
      vecReason: vecQ.reason,
      vecStd: round(vecQ.std, 4),
      vecRelGap: round(vecQ.relativeGap, 3),
    });
  }

  // Synthetic fault-injection scenarios (using real corpus items)
  const faultScenarios = (() => {
    const makeBasePool = () =>
      Array.from({ length: 12 }, (_, i) => ({
        it: { doc_id: `d${i}`, title: `Doc ${i}`, date: '2026-01-01', doc_type: 'compendium', granularity: 'L3' },
        bm: 0,
        chamfer: 0,
      }));
    // (a) Healthy lex + flat noisy vec (margin expansion check)
    const flatVec = makeBasePool();
    flatVec.forEach((c, i) => {
      c.bm = i === 0 ? 9.5 : i === 1 ? 5.2 : 1.0 + i * 0.15;
      c.chamfer = 0.42 + (i % 4) * 0.004; // flat noise
    });
    flatVec[11].chamfer = 0.435;
    const flatVecOff = rrfFuseCandidates(flatVec.map(x => ({ ...x })), true, { weakestLinkGuard: false });
    const flatVecOn = rrfFuseCandidates(flatVec.map(x => ({ ...x })), true, { weakestLinkGuard: true });

    // (a2) Flat noisy vec actually hijacking top-1 over healthy lex winner
    const flatVecHijack = makeBasePool();
    flatVecHijack.forEach((c, i) => {
      c.bm = i === 0 ? 3.25 : i === 11 ? 3.20 : 1.0 + i * 0.08;
      c.chamfer = i === 11 ? 0.419 : 0.402 + (i % 3) * 0.004; // std < 0.018 & relGap 0.031 < 0.04 => degraded='vec'
    });
    const flatHijackOff = rrfFuseCandidates(flatVecHijack.map(x => ({ ...x })), true, { weakestLinkGuard: false });
    const flatHijackOn = rrfFuseCandidates(flatVecHijack.map(x => ({ ...x })), true, { weakestLinkGuard: true });

    // (b) Healthy vec + degenerate low-peak boilerplate lex (peak < 0.80)
    const weakLex = makeBasePool();
    weakLex.forEach((c, i) => {
      c.bm = i === 11 ? 0.65 : 0.25 + (i % 3) * 0.05; // boilerplate
      c.chamfer = i === 0 ? 0.88 : i === 1 ? 0.64 : 0.32 + (12 - i) * 0.01;
    });
    const weakLexOff = rrfFuseCandidates(weakLex.map(x => ({ ...x })), true, { weakestLinkGuard: false });
    const weakLexOn = rrfFuseCandidates(weakLex.map(x => ({ ...x })), true, { weakestLinkGuard: true });

    const marginOf = (arr: any[]) => arr.length >= 2 && arr[0].rrf > 0 ? round((arr[0].rrf - arr[1].rrf) / arr[0].rrf, 4) : 0;
    return {
      flatVecNoise: {
        offTop1: flatVecOff[0].it.doc_id,
        onTop1: flatVecOn[0].it.doc_id,
        degradedDetected: flatVecOn[0].degradedChannel,
        offMargin: marginOf(flatVecOff),
        onMargin: marginOf(flatVecOn),
        recoveredTruth: flatVecOff[0].it.doc_id !== 'd0' && flatVecOn[0].it.doc_id === 'd0',
      },
      flatVecHijack: {
        offTop1: flatHijackOff[0].it.doc_id,
        onTop1: flatHijackOn[0].it.doc_id,
        degradedDetected: flatHijackOn[0].degradedChannel,
        offMargin: marginOf(flatHijackOff),
        onMargin: marginOf(flatHijackOn),
        recoveredTruth: flatHijackOff[0].it.doc_id !== 'd0' && flatHijackOn[0].it.doc_id === 'd0',
      },
      lowPeakLexNoise: {
        offTop1: weakLexOff[0].it.doc_id,
        onTop1: weakLexOn[0].it.doc_id,
        degradedDetected: weakLexOn[0].degradedChannel,
        offMargin: marginOf(weakLexOff),
        onMargin: marginOf(weakLexOn),
        recoveredTruth: weakLexOff[0].it.doc_id !== 'd0' && weakLexOn[0].it.doc_id === 'd0',
      },
    };
  })();

  const step2Scaling: Record<string, any> = {};
  for (const n of [84, 500, 2000]) {
    const pool = Array.from({ length: n }, (_, i) => ({
      it: { doc_id: `d${i}`, title: `T${i}`, date: '2026-01-01', doc_type: 'compendium', granularity: 'L3' },
      bm: i % 3 === 0 ? 1 + (i % 17) * 0.5 : 0,
      chamfer: 0.28 + (i % 23) * 0.025,
    }));
    const iters = n <= 500 ? 200 : 50;
    const t0 = performance.now();
    for (let it = 0; it < iters; it++) rrfFuseCandidates(pool, true, { weakestLinkGuard: false });
    const baseMs = (performance.now() - t0) / iters;

    const t1 = performance.now();
    for (let it = 0; it < iters; it++) rrfFuseCandidates(pool, true, { weakestLinkGuard: true });
    const guardMs = (performance.now() - t1) / iters;

    step2Scaling[`N${n}`] = { baseMs: round(baseMs, 4), guardMs: round(guardMs, 4), deltaMs: round(guardMs - baseMs, 4), ratio: round(guardMs / Math.max(1e-6, baseMs), 3) };
  }
  console.log(`  Real triggers: ${step2RealTriggers}/${BENCH_QUERIES.length} | Fault recovery: flatVec=${faultScenarios.flatVecNoise.onTop1}(${faultScenarios.flatVecNoise.degradedDetected}), flatHijack=${faultScenarios.flatVecHijack.onTop1}(${faultScenarios.flatVecHijack.degradedDetected}), weakLex=${faultScenarios.lowPeakLexNoise.onTop1}(${faultScenarios.lowPeakLexNoise.degradedDetected})`);

  // =========================================================================
  // STEP 3 — Zero-Training Hubness Penalty (CSLS, arXiv:2605.26575)
  // =========================================================================
  console.log('\n[Step 3] Auditing CSLS Hubness Penalty...');
  const csls = computeExactCorpusHubness(corpus.vecShards, 10, 0.005, 0.5);
  // Count how many benchmark queries' top-5 change when CSLS hubMap is hydrated
  let step3Top1Changed = 0;
  let step3OverlapSum = 0;
  let step3HubTop5Off = 0;
  let step3HubTop5On = 0;
  let step3TimeOff = 0;
  let step3TimeOn = 0;
  let step3HubAdjDocsAvg = 0;
  let step3LiveTop1Changed = 0;
  let step3LiveOverlapSum = 0;
  let step3LiveTimeOff = 0;
  let step3LiveTimeOn = 0;
  let step3LiveAdjDocsAvg = 0;
  const topHubSet = new Set(csls.topHubs.map(h => h.key));
  const itemHasTopHub = (c: any) => {
    const it = c?.it;
    const match = corpus.entries.find(e => e.item === it);
    return match ? match.rawVecRefs.some(r => topHubSet.has(`${r.shard}:${r.idx}`)) : false;
  };
  const step3LambdaSensitivity: Record<string, any> = {};
  for (const lam of [0.25, 0.5, 1.0]) {
    let t1Ch = 0;
    let ov = 0;
    for (let i = 0; i < BENCH_QUERIES.length; i++) {
      const qv = benchEmbs[i];
      if (!qv) continue;
      const off = runControlledAblation(corpus, BENCH_QUERIES[i].q, [qv], { hubMap: null, hubPenalty: false });
      const on = runControlledAblation(corpus, BENCH_QUERIES[i].q, [qv], { hubMap: csls.hubMap, hubPenalty: true, hubLambda: lam });
      if (docKey(off.top5[0]) !== docKey(on.top5[0])) t1Ch++;
      ov += topKOverlap(off.top5, on.top5, 5);
      if (lam === 0.5) {
        const liveOn = runControlledAblation(corpus, BENCH_QUERIES[i].q, [qv], { hubMap: null, hubPenalty: true, hubLambda: lam });
        step3OverlapSum += topKOverlap(off.top5, on.top5, 5);
        if (docKey(off.top5[0]) !== docKey(on.top5[0])) step3Top1Changed++;
        step3HubTop5Off += off.top5.filter(itemHasTopHub).length;
        step3HubTop5On += on.top5.filter(itemHasTopHub).length;
        step3TimeOff += off.timings.vecPass1Ms;
        step3TimeOn += on.timings.vecPass1Ms;
        step3HubAdjDocsAvg += on.hubAdjustedDocs;

        step3LiveOverlapSum += topKOverlap(off.top5, liveOn.top5, 5);
        if (docKey(off.top5[0]) !== docKey(liveOn.top5[0])) step3LiveTop1Changed++;
        step3LiveTimeOff += off.timings.vecPass1Ms;
        step3LiveTimeOn += liveOn.timings.vecPass1Ms;
        step3LiveAdjDocsAvg += liveOn.hubAdjustedDocs;
      }
    }
    step3LambdaSensitivity[`lam_${lam}`] = { top1Changed: t1Ch, avgTop5Overlap: round(ov / BENCH_QUERIES.length, 2) };
  }
  const nBQ = BENCH_QUERIES.length;
  console.log(`  Live shard activation: ${corpus.vecAudit.liveHubCount}/${corpus.vecAudit.totalRawVecs} (${corpus.vecAudit.liveHubCount > 0 ? 'LIVE' : 'DORMANT!'}). Live@0.5: top1Changed=${step3LiveTop1Changed}/${nBQ}, overlap=${round(step3LiveOverlapSum / nBQ, 2)}, adjDocs=${round(step3LiveAdjDocsAvg / nBQ, 1)} | Sim CSLS: ${csls.hubCount}/${csls.totalVecs} (${csls.hubPct}%) hubs, r_med=${csls.rMed}, r_max=${csls.rMax}`);

  // =========================================================================
  // STEP 4 — Calibrated Negation-Aware "Signed MaxSim" (arXiv:2607.05803)
  // =========================================================================
  console.log('\n[Step 4] Auditing Calibrated Negation-Aware Signed MaxSim (stripped clause + negMargin=0.32)...');
  const step4Trials: any[] = [];
  let step4UnsignedVsSignedTop1Flip = 0;
  let step4ExcludedLeakUnsigned = 0;
  let step4ExcludedLeakSigned = 0;
  let step4ExcludedLeakGated032 = 0;
  let step4ExcludedLeakPrev055 = 0;
  let step4PenalizedExclDocsTotal = 0;
  let step4BgFalsePositives032Total = 0;
  let step4TimeOffSum = 0;
  let step4TimeOnSum = 0;
  let step4AvgBgNegCos = 0;
  let step4BgCount = 0;

  for (let i = 0; i < CONTRAST_QUERIES.length; i++) {
    const cq = CONTRAST_QUERIES[i];
    const decomp = decomposeQueryClausesDetailed(cq.q);
    const eRoot = contrastEmbs[i * 4];
    const ePos = contrastEmbs[i * 4 + 1];
    const eNeg = contrastEmbs[i * 4 + 2]; // Stripped concept embedding (live pipeline behavior)
    const eNegUnstripped = contrastEmbs[i * 4 + 3]; // Legacy unstripped "without <concept>"
    if (!eRoot || !ePos || !eNeg) continue;

    // Match pipeline clauseSigns: [root(+1), pos(+1), neg(-1)]
    const qVecs = [eRoot, ePos, eNeg];
    const signs = [1, 1, -1];
    const decompHasNeg = decomp.hasNegation;

    const negToks = tokenizeQuery(cq.negClause.toLowerCase()).origTokens;
    const mentionsExcluded = (c: any) => {
      const hay = `${c?.it?.title || ''} ${(c?.it?.concepts || []).join(' ')}`.toLowerCase();
      return negToks.some(t => t.length >= 3 && hay.includes(t));
    };

    // Inspect negative cosine on clean background docs vs excluded docs (comparing stripped vs unstripped)
    let bgSum = 0;
    let bgCnt = 0;
    let bgFalsePos032 = 0;
    let bgOver55 = 0;
    let cleanP90 = 0;
    const cleanMaxes: number[] = [];
    let maxNegOnLeaked = 0;
    let maxNegOnLeakedUnstripped = 0;
    let exclPenalized032 = 0;
    for (const e of corpus.entries) {
      if (!e.docVecs.length) continue;
      const isExcl = mentionsExcluded({ it: e.item });
      let m = 0;
      let mUnstripped = 0;
      for (const dv of e.docVecs) {
        const s = Math.max(0, dotFloat(eNeg, dv.d));
        if (s > m) m = s;
        if (eNegUnstripped) {
          const su = Math.max(0, dotFloat(eNegUnstripped, dv.d));
          if (su > mUnstripped) mUnstripped = su;
        }
      }
      if (isExcl) {
        if (m > maxNegOnLeaked) maxNegOnLeaked = m;
        if (mUnstripped > maxNegOnLeakedUnstripped) maxNegOnLeakedUnstripped = mUnstripped;
        if (m > 0.32) exclPenalized032++;
      } else {
        cleanMaxes.push(m);
        if (m > 0.32) bgFalsePos032++;
      }
      bgSum += m;
      bgCnt++;
      if (m > 0.55) bgOver55++;
    }
    cleanMaxes.sort((a, b) => a - b);
    cleanP90 = cleanMaxes.length ? cleanMaxes[Math.floor(cleanMaxes.length * 0.9)] : 0;

    step4AvgBgNegCos += bgSum;
    step4BgCount += bgCnt;
    step4PenalizedExclDocsTotal += exclPenalized032;
    step4BgFalsePositives032Total += bgFalsePos032;

    const unsigned = runControlledAblation(corpus, cq.q, [eRoot, ePos], { signedMaxSim: false });
    const signedRaw = runControlledAblation(corpus, cq.q, qVecs, { clauseSigns: signs, signedMaxSim: true, negMargin: 0 });
    const signedGated032 = runControlledAblation(corpus, cq.q, qVecs, { clauseSigns: signs, signedMaxSim: true, negMargin: 0.32 });
    const signedPrev055 = runControlledAblation(corpus, cq.q, qVecs, { clauseSigns: signs, signedMaxSim: true, negMargin: 0.55 });

    step4TimeOffSum += unsigned.timings.vecPass1Ms;
    step4TimeOnSum += signedGated032.timings.vecPass1Ms;

    const uLeak = unsigned.top5.filter(mentionsExcluded).length;
    const sLeak = signedRaw.top5.filter(mentionsExcluded).length;
    const g032Leak = signedGated032.top5.filter(mentionsExcluded).length;
    const g055Leak = signedPrev055.top5.filter(mentionsExcluded).length;
    step4ExcludedLeakUnsigned += uLeak;
    step4ExcludedLeakSigned += sLeak;
    step4ExcludedLeakGated032 += g032Leak;
    step4ExcludedLeakPrev055 += g055Leak;
    if (docKey(unsigned.top5[0]) !== docKey(signedGated032.top5[0])) step4UnsignedVsSignedTop1Flip++;

    // Check Stage-A upper-bound soundness & ballCarving sign preservation
    const sampleDoc = corpus.entries.find(e => e.docVecs.length > 0);
    const estSound = sampleDoc
      ? (() => {
          const b = siftMaxEstimateBinary({
            queryVecs: qVecs,
            docVecs: sampleDoc.docVecs.map(dv => ({ ...dv, b1: undefined })),
            clauseSigns: signs,
            signedMaxSim: true,
          });
          return b.binUpper >= 0;
        })()
      : true;

    step4Trials.push({
      id: cq.id,
      q: cq.q,
      decompHasNeg,
      decompClauses: decomp.clauses,
      decompSigns: decomp.signs,
      bgNegMeanCos: bgCnt ? round(bgSum / bgCnt, 3) : 0,
      cleanP90Cos: round(cleanP90, 3),
      maxNegOnLeakedRawUnstripped: round(maxNegOnLeakedUnstripped, 3),
      maxNegOnLeakedStripped: round(maxNegOnLeaked, 3),
      negPenalizedExclDocs032: exclPenalized032,
      bgFalsePositives032: bgFalsePos032,
      bgDocsOver0_55: bgOver55,
      unsignedTop1: String(unsigned.top5[0]?.it?.title || '').slice(0, 52),
      signedRawTop1: String(signedRaw.top5[0]?.it?.title || '').slice(0, 52),
      gated032Top1: String(signedGated032.top5[0]?.it?.title || '').slice(0, 52),
      excludedInTop5: { unsigned: uLeak, signedRaw0: sLeak, signedGated032: g032Leak, signedPrev055: g055Leak },
      avgNegPenaltyRaw0: signedRaw.avgNegPenalty,
      avgNegPenaltyGated032: signedGated032.avgNegPenalty,
      avgNegPenaltyPrev055: signedPrev055.avgNegPenalty,
      stageABoundOk: estSound,
    });
  }

  // Verify ballCarving preserves clauseSigns even when pruning sub-clauses
  const bcTest = ballCarving(
    [contrastEmbs[0]!, contrastEmbs[1]!, contrastEmbs[2]!],
    0.99,
    [1.0, 1.0, 0.85],
    [1, 1, -1]
  );
  const bcSigns = (bcTest as any)?.clauseSigns;
  const ballCarvingPreservesSigns = Array.isArray(bcSigns) && bcSigns.length === bcTest.length && bcSigns.includes(-1);

  console.log(
    `  Excluded-term leaks in top-5 (6Q × 5 = 30 slots): unsigned=${step4ExcludedLeakUnsigned} -> signedRaw(0)=${step4ExcludedLeakSigned} -> prev(0.55)=${step4ExcludedLeakPrev055} -> calibrated(0.32)=${step4ExcludedLeakGated032} | ` +
    `penalizedExcl=${step4PenalizedExclDocsTotal}, bgFP@0.32=${step4BgFalsePositives032Total} | ballCarvingPreservesSigns=${ballCarvingPreservesSigns}`
  );

  // =========================================================================
  // STEP 6 — Q-RAG Residual-Hop Vector PRF (arXiv:2504.01448 / 2503.14887)
  //   (Pass-1 global PRF was pruned; Q-RAG residual-hop shift retained ON)
  // =========================================================================
  console.log('\n[Step 6] Auditing Q-RAG Residual-Hop Vector PRF...');
  const step6ResidualDetails: any[] = [];
  const step6ResidualJudgeCands: Array<{ bq: any; offTop5: any[]; onTop5: any[] }> = [];
  let resHopTriggeredCount = 0;
  let resHopShiftedCount = 0;
  let resHopTop1Changed = 0;
  for (const rb of residualVecBundles) {
    if (rb.qVecs.length < 2) continue;
    const tOff0 = performance.now();
    const resOff = await runHybridSearchPipeline(
      {
        query: rb.q,
        queryVecs: rb.qVecs,
        vectorPrf: false,
        enableResidualHop: true,
        residualClauseFloor: 0.48,
        minTopics: 1,
        maxTopics: 1,
        maxGeneral: 1,
        expandGraph: false,
      },
      corpus.makePipelineAdapters()
    );
    const offMs = round(performance.now() - tOff0, 2);

    const tOn0 = performance.now();
    const resOn = await runHybridSearchPipeline(
      {
        query: rb.q,
        queryVecs: rb.qVecs,
        vectorPrf: true,
        enableResidualHop: true,
        residualClauseFloor: 0.48,
        minTopics: 1,
        maxTopics: 1,
        maxGeneral: 1,
        expandGraph: false,
      },
      corpus.makePipelineAdapters()
    );
    const onMs = round(performance.now() - tOn0, 2);

    const offTop5 = (resOff.candidates || []).slice(0, 5);
    const onTop5 = (resOn.candidates || []).slice(0, 5);
    const ov = topKOverlap(offTop5, onTop5, 5);
    const t1Ch = docKey(offTop5[0]) !== docKey(onTop5[0]);
    if (resOn.residualHop?.triggered) resHopTriggeredCount++;
    if (resOn.residualHop?.vectorPrfShifted) resHopShiftedCount++;
    if (t1Ch) resHopTop1Changed++;

    step6ResidualDetails.push({
      id: rb.id,
      q: rb.q,
      clauseCount: rb.qVecs.length,
      triggered: Boolean(resOn.residualHop?.triggered),
      vectorPrfShifted: Boolean(resOn.residualHop?.vectorPrfShifted),
      usedFeedbackCount: Number(resOn.residualHop?.vectorPrfUsedCount || 0),
      beforeMinClauseSimOff: round(Number(resOff.residualHop?.beforeMinClauseSim || 0), 4),
      afterMinClauseSimOff: round(Number(resOff.residualHop?.afterMinClauseSim || 0), 4),
      afterMinClauseSimOn: round(Number(resOn.residualHop?.afterMinClauseSim || 0), 4),
      extraShardsOff: Number(resOff.residualHop?.extraShardsLoaded || 0),
      extraShardsOn: Number(resOn.residualHop?.extraShardsLoaded || 0),
      addedCandsOff: Number(resOff.residualHop?.addedCandidates || 0),
      addedCandsOn: Number(resOn.residualHop?.addedCandidates || 0),
      top1Changed: t1Ch,
      top5Overlap: ov,
      offMs,
      onMs,
      deltaMs: round(onMs - offMs, 2),
    });
    if (ov < 5 || t1Ch) {
      step6ResidualJudgeCands.push({ bq: { id: rb.id, q: rb.q }, offTop5, onTop5 });
    }
  }
  console.log(`  Q-RAG Residual Hop: triggered=${resHopTriggeredCount}/${residualVecBundles.length}, prfShifted=${resHopShiftedCount}, top1Chg=${resHopTop1Changed}`);

  // =========================================================================
  // COMBINED END-TO-END BLINDED LIVE GEMINI JUDGE (Baseline OFF vs Survivors ON)
  // =========================================================================
  console.log('\n[E2E Judge] Running blinded A/B live judge (Baseline OFF vs Consolidated Survivors ON)...');
  const e2eResults: any[] = [];
  let e2eWinsOn = 0;
  let e2eWinsOff = 0;
  let e2eTies = 0;
  let e2eTotalOffScore = 0;
  let e2eTotalOnScore = 0;
  const judgeIndices = [0, 1, 3, 8, 9, 10, 11];
  for (let ji = 0; ji < judgeIndices.length; ji++) {
    const idx = judgeIndices[ji];
    const bq = BENCH_QUERIES[idx];
    const qv = benchEmbs[idx];
    if (!qv) continue;
    const off = runControlledAblation(corpus, bq.q, [qv], {
      hubMap: null,
      hubPenalty: false,
      signedMaxSim: false,
      weakestLinkGuard: false,
      packUShaped: false,
    });
    const on = runControlledAblation(corpus, bq.q, [qv], {
      hubMap: null, // uses live shard h populated in _ai_bundles/vecs/**
      hubPenalty: true,
      hubLambda: 0.5,
      signedMaxSim: true,
      negMargin: 0.32,
      weakestLinkGuard: true,
      packUShaped: false, // keep descending for fair ranking judge; Step 1 tested separately
    });
    const ov = topKOverlap(off.top5, on.top5, 5);
    if (ov === 5 && docKey(off.top5[0]) === docKey(on.top5[0])) {
      e2eTies++;
      e2eResults.push({ id: bq.id, kind: bq.kind, identical: true, winner: 'TIE', top5Overlap: ov, offMs: off.timings.totalMs, onMs: on.timings.totalMs });
      continue;
    }
    const swap = ji % 2 === 1;
    const packA = formatPackForJudge(swap ? on.top5 : off.top5);
    const packB = formatPackForJudge(swap ? off.top5 : on.top5);
    const prompt = `You are a strict search retrieval evaluator. Compare Context Pack A vs Context Pack B for the query below.
Query: "${bq.q}"

Context Pack A:
${packA}

Context Pack B:
${packB}

Score each pack 1-10 for relevance (exact topic match, utility, ranking quality) and pick winner ("A", "B", or "TIE"). Keep reason <= 25 words.`;
    const res = await callGemini({
      label: `e2e_judge_${bq.id}`,
      prompt,
      schema: {
        type: 'object',
        properties: {
          scoreA: { type: 'number' },
          scoreB: { type: 'number' },
          winner: { type: 'string', enum: ['A', 'B', 'TIE'] },
          reason: { type: 'string' },
        },
        required: ['scoreA', 'scoreB', 'winner', 'reason'],
      },
    });
    if (!res.ok || !res.parsed) {
      e2eResults.push({ id: bq.id, error: res.metrics.error || 'parse_fail' });
      continue;
    }
    const rawW = res.parsed.winner;
    const winner = rawW === 'TIE' ? 'TIE' : ((rawW === 'A') !== swap ? 'BASELINE' : 'ENHANCED');
    const offScore = swap ? Number(res.parsed.scoreB) : Number(res.parsed.scoreA);
    const onScore = swap ? Number(res.parsed.scoreA) : Number(res.parsed.scoreB);
    e2eTotalOffScore += offScore;
    e2eTotalOnScore += onScore;
    if (winner === 'ENHANCED') e2eWinsOn++;
    else if (winner === 'BASELINE') e2eWinsOff++;
    else e2eTies++;
    e2eResults.push({
      id: bq.id,
      kind: bq.kind,
      identical: false,
      winner,
      offScore,
      onScore,
      top5Overlap: ov,
      reason: String(res.parsed.reason || '').slice(0, 140),
      offMs: off.timings.totalMs,
      onMs: on.timings.totalMs,
    });
  }

  const residualPrfJudgeResults: any[] = [];
  for (let i = 0; i < Math.min(3, step6ResidualJudgeCands.length); i++) {
    const { bq, offTop5, onTop5 } = step6ResidualJudgeCands[i];
    const swap = i % 2 === 1;
    const packA = formatPackForJudge(swap ? onTop5 : offTop5);
    const packB = formatPackForJudge(swap ? offTop5 : onTop5);
    const res = await callGemini({
      label: `step6_resprf_judge_${bq.id}`,
      prompt: `Compare retrieval top-5 packs for multi-clause query: "${bq.q}"\n\nPack A:\n${packA}\n\nPack B:\n${packB}\n\nRate relevance 1-10 for A and B covering BOTH parts of the query, choose winner ("A","B","TIE"). Reason <= 20 words.`,
      schema: {
        type: 'object',
        properties: { scoreA: { type: 'number' }, scoreB: { type: 'number' }, winner: { type: 'string', enum: ['A', 'B', 'TIE'] }, reason: { type: 'string' } },
        required: ['scoreA', 'scoreB', 'winner', 'reason'],
      },
    });
    if (res.ok && res.parsed) {
      const winner = res.parsed.winner === 'TIE' ? 'TIE' : ((res.parsed.winner === 'A') !== swap ? 'OFF' : 'ON');
      residualPrfJudgeResults.push({
        id: bq.id,
        winner,
        offScore: swap ? res.parsed.scoreB : res.parsed.scoreA,
        onScore: swap ? res.parsed.scoreA : res.parsed.scoreB,
        reason: String(res.parsed.reason || '').slice(0, 120),
      });
    }
  }

  // Full runHybridSearchPipeline smoke test verifying end-to-end metadata wiring (with real FDE router + bin slab)
  const pipelineSmoke = await runHybridSearchPipeline(
    {
      query: 'banking regulations without NBFCs',
      queryVecs: [contrastEmbs[0]!, contrastEmbs[1]!, contrastEmbs[2]!],
      packUShaped: true,
    },
    corpus.makePipelineAdapters()
  );

  // Summarize API usage
  const succeeded = callLog.filter(c => c.ok);
  const failed = callLog.filter(c => !c.ok);
  const apiUsage = {
    embedModel: EMBED_MODEL,
    embedCount: embOkCount,
    embedTotal: allTexts.length,
    embedLatencyMs: embedMs,
    genModel: AUDIT_MODEL,
    genCalls: callLog.length,
    genSucceeded: succeeded.length,
    genFailed: failed.length,
    totalInputTokens: succeeded.reduce((a, c) => a + c.inputTokens, 0),
    totalOutputTokens: succeeded.reduce((a, c) => a + c.outputTokens, 0),
    totalThoughtTokens: succeeded.reduce((a, c) => a + c.thoughtTokens, 0),
    totalTokens: succeeded.reduce((a, c) => a + c.totalTokens, 0),
    avgGenLatencyMs: succeeded.length ? Math.round(succeeded.reduce((a, c) => a + c.latencyMs, 0) / succeeded.length) : 0,
  };

  // Compute Step-by-Step Timing/Space Summary
  const report = {
    generatedAt: new Date().toISOString(),
    suiteWallTimeMs: Math.round(performance.now() - tStart),
    corpusStats: {
      totalItems: corpus.totalUnits,
      vectorizedItems: vecItems,
      ...corpus.vecAudit,
      benchQueries: BENCH_QUERIES.length,
      contrastQueries: CONTRAST_QUERIES.length,
      residualHopQueries: RESIDUAL_HOP_QUERIES.length,
    },
    prunedSteps: {
      step5_rm3Expansion: 'PRUNED — redundant lexical complexity with zero benchmark benefit and filler-word drift on fallback prose',
      step6A_pass1GlobalVectorPrf: 'PRUNED — -9.0% top-1 margin compression and +128% dense Stage-2 latency tax',
      step7_entropyGranularityGate: 'PRUNED — deterministic regex classifyQueryGranularityIntent retained without post-hoc entropy mutation',
    },
    apiUsage,
    pipelineSmoke: {
      degradedChannel: pipelineSmoke.degradedChannel,
      hierarchyPriorLevel: pipelineSmoke.hierarchyPrior?.level,
      residualHopTriggered: Boolean(pipelineSmoke.residualHop?.triggered),
      candidateCount: pipelineSmoke.candidates?.length || 0,
      cduCount: pipelineSmoke.coherentUnits?.length || 0,
    },
    step1_uShapedPacking: {
      complexity: { time: 'O(K)', space: 'O(K)' },
      scaling: step1Bench,
      liveNeedleTrials: step1Trials,
      avgDescendingRecall: step1AvgDesc,
      avgUShapedRecall: step1AvgU,
      longContextNeedleTrials: step1LongTrials,
      longAvgDescendingRecall: step1LongAvgDesc,
      longAvgUShapedRecall: step1LongAvgU,
      wiringNote: 'pipeline.ts defaults packUShaped=false; kb-tools.ts defaults true; contextpilot.ts uses minItems=3 vs default 4',
    },
    step2_weakestLinkGuard: {
      complexity: { time: 'O(N) (3-way quickselect median)', space: 'O(N)' },
      realCorpusTriggers: step2RealTriggers,
      realDetails: step2RealDetails,
      faultScenarios,
      scaling: step2Scaling,
    },
    step3_cslsHubness: {
      complexity: { offlineTime: 'O(N * M * d), M<=512', onlineTime: 'O(nDoc) per exact Chamfer', onlineSpace: '1 sparse float/hub vec + Float32Array(nDoc)' },
      liveShardHubCount: corpus.vecAudit.liveHubCount,
      dormantInCurrentShards: corpus.vecAudit.liveHubCount === 0,
      liveShardAblationAtLambda0_5: {
        top1Changed: step3LiveTop1Changed,
        avgTop5Overlap: round(step3LiveOverlapSum / nBQ, 2),
        avgVecMsOff: round(step3LiveTimeOff / nBQ, 2),
        avgVecMsOn: round(step3LiveTimeOn / nBQ, 2),
        avgHubAdjustedDocs: round(step3LiveAdjDocsAvg / nBQ, 1),
      },
      simulatedCsls: { ...csls, hubMap: undefined },
      ablationAtLambda0_5: {
        top1Changed: step3Top1Changed,
        avgTop5Overlap: round(step3OverlapSum / nBQ, 2),
        topHubHitsInTop5Off: step3HubTop5Off,
        topHubHitsInTop5On: step3HubTop5On,
        avgVecMsOff: round(step3TimeOff / nBQ, 2),
        avgVecMsOn: round(step3TimeOn / nBQ, 2),
        avgHubAdjustedDocs: round(step3HubAdjDocsAvg / nBQ, 1),
      },
      lambdaSensitivity: step3LambdaSensitivity,
    },
    step4_signedMaxSim: {
      complexity: { time: 'O(|Q_pos| * nDoc * d + |Q_neg| * nDoc * d)', space: 'O(|Q| + nDoc)' },
      unsignedVsSignedTop1Flips: step4UnsignedVsSignedTop1Flip,
      excludedLeaksTop5TotalSlots: CONTRAST_QUERIES.length * 5,
      excludedLeaksUnsigned: step4ExcludedLeakUnsigned,
      excludedLeaksSignedRaw0: step4ExcludedLeakSigned,
      excludedLeaksPrev055: step4ExcludedLeakPrev055,
      excludedLeaksCalibrated032: step4ExcludedLeakGated032,
      negPenalizedExclDocs032: step4PenalizedExclDocsTotal,
      bgFalsePositives032: step4BgFalsePositives032Total,
      avgBgNegCos: round(step4AvgBgNegCos / Math.max(1, step4BgCount), 3),
      avgVecMsUnsigned: round(step4TimeOffSum / CONTRAST_QUERIES.length, 2),
      avgVecMsSigned: round(step4TimeOnSum / CONTRAST_QUERIES.length, 2),
      ballCarvingPreservesSigns,
      defaultNegMargin: 0.32,
      trials: step4Trials,
    },
    step6_residualHopVectorPrf: {
      complexity: {
        residualHopDefault: 'O(F * nDoc * d) + 1 packBinarySignWords [single shifted clause vector]',
        space: 'O(|Q| * d)',
      },
      queries: residualVecBundles.length,
      triggeredCount: resHopTriggeredCount,
      prfShiftedCount: resHopShiftedCount,
      top1Changed: resHopTop1Changed,
      details: step6ResidualDetails,
      judgeResults: residualPrfJudgeResults,
    },
    e2eCombinedJudge: {
      queriesEvaluated: e2eResults.length,
      winsEnhanced: e2eWinsOn,
      winsBaseline: e2eWinsOff,
      ties: e2eTies,
      judgedNonIdentical: e2eResults.filter(r => !r.identical && !r.error).length,
      avgOffScore: e2eResults.filter(r => typeof r.offScore === 'number').length
        ? round(e2eTotalOffScore / e2eResults.filter(r => typeof r.offScore === 'number').length, 2)
        : null,
      avgOnScore: e2eResults.filter(r => typeof r.onScore === 'number').length
        ? round(e2eTotalOnScore / e2eResults.filter(r => typeof r.onScore === 'number').length, 2)
        : null,
      details: e2eResults,
    },
    callLog,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nSaved JSON report -> ${REPORT_PATH}`);
  console.log(`API Summary: ${apiUsage.genSucceeded}/${apiUsage.genCalls} gen calls (${apiUsage.totalTokens} tokens), ${apiUsage.embedCount}/${apiUsage.embedTotal} embeddings, wall=${Math.round(report.suiteWallTimeMs / 1000)}s`);
}

main().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
