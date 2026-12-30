/**
 * Bounded 6D Telemetry Rollup & Correlation Store.
 * Pure runtime-agnostic rolling window (with mean-block compaction) for
 * study/retrieval telemetry and QBAT hardness-latency-mistake correlation.
 * Note: retains the `aerosketch-fd-v1` engine tag and `aerosketch_streams`
 * table name for backward compatibility with existing Worker/DO contracts.
 */

const DIMS = [
  'mistakeRate',
  'queryHardness',
  'retrievalLatencyMs',
  'budgetUtil',
  'quotaPressure',
  'selectivityInv',
] as const;

type DimKey = (typeof DIMS)[number];
type DimMetrics = Record<DimKey, number>;

const DIM_COUNT = DIMS.length;
const MAX_TAIL_BUFFER = 512;
const COMPACT_BATCH_SIZE = 128;
const MAX_BLOCKS = 64;
const DEFAULT_ENGINE = 'aerosketch-fd-v1';

export interface SqlRow {
  [key: string]: unknown;
}

export interface AeroSqlAdapter {
  exec?: (sql: string) => unknown;
  all: (sql: string, ...params: unknown[]) => SqlRow[];
  get: (sql: string, ...params: unknown[]) => SqlRow | undefined | null;
  run: (sql: string, ...params: unknown[]) => unknown;
}

export interface AeroSample {
  tsMs: number;
  vec: number[];
  topic: string;
  source: string;
}

export interface AeroBlock {
  count: number;
  minTsMs: number;
  maxTsMs: number;
  meanVec: number[];
}

export interface AeroSketchState {
  version: number;
  engine: string;
  streamKey: string;
  dim: number;
  totalIngested: number;
  minTsMs: number;
  maxTsMs: number;
  blocks: AeroBlock[];
  tailBuffer: AeroSample[];
}

export interface AeroPairMetric {
  correlation: number;
  slopeBPerA: number;
  covariance: number;
}

export interface AeroSummary {
  empty: boolean;
  sampleCount: number;
  means: DimMetrics;
  mins: DimMetrics;
  maxs: DimMetrics;
  stddevs: DimMetrics;
  pairs: Record<string, AeroPairMetric>;
}

export interface AeroObservationInput {
  tsMs?: number;
  vec?: unknown[];
  mistakeRate?: unknown;
  queryHardness?: unknown;
  retrievalLatencyMs?: unknown;
  avgLatencyMs?: unknown;
  budgetUtil?: unknown;
  quotaPressure?: unknown;
  selectivityInv?: unknown;
  topic?: unknown;
  source?: unknown;
  usedToday?: unknown;
  used?: unknown;
  interactiveCalls?: unknown;
  dailyCap?: unknown;
  cap?: unknown;
}

export interface AeroSnapshotInput {
  streamKey?: unknown;
  blocks?: Array<{
    count?: unknown;
    minTsMs?: unknown;
    maxTsMs?: unknown;
    meanVec?: unknown[];
  }>;
  tailBuffer?: AeroObservationInput[];
}

const finiteOrZero = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const clamp01 = (v: unknown): number => Math.max(0, Math.min(1, finiteOrZero(v)));
const round4 = (v: number): number => Number(v.toFixed(4));
const cleanStreamKey = (raw: unknown): string => String(raw || 'global').trim().slice(0, 120) || 'global';

function mapDims(fn: (dim: DimKey, idx: number) => number): DimMetrics {
  const out = {} as DimMetrics;
  for (let i = 0; i < DIM_COUNT; i += 1) {
    out[DIMS[i]] = fn(DIMS[i], i);
  }
  return out;
}

function updateTsBounds(state: AeroSketchState, minTs: number, maxTs: number): void {
  if (minTs > 0) state.minTsMs = state.minTsMs > 0 ? Math.min(state.minTsMs, minTs) : minTs;
  if (maxTs > 0) state.maxTsMs = Math.max(state.maxTsMs, maxTs);
}

function pushBlock(state: AeroSketchState, block: AeroBlock): void {
  state.blocks.push(block);
  if (state.blocks.length > MAX_BLOCKS) {
    state.blocks.shift();
  }
}

export function buildObservationFromQuotaToday(
  quotaToday: AeroObservationInput = {},
  tsMs = Date.now()
) {
  const src = quotaToday && typeof quotaToday === 'object' ? quotaToday : {};
  const used = finiteOrZero(src.usedToday ?? src.used ?? src.interactiveCalls ?? 0);
  const rawCap = Number(src.dailyCap ?? src.cap ?? 100);
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : 100;
  const quotaPressure = clamp01(used / cap);
  const rawTs = Number(src.tsMs);
  const safeFallbackTs = Number.isFinite(Number(tsMs)) && Number(tsMs) > 0 ? Number(tsMs) : Date.now();
  return {
    tsMs: Math.trunc(Number.isFinite(rawTs) && rawTs > 0 ? rawTs : safeFallbackTs),
    mistakeRate: clamp01(src.mistakeRate),
    queryHardness: clamp01(src.queryHardness ?? 0.4),
    retrievalLatencyMs: Math.max(0, finiteOrZero(src.retrievalLatencyMs ?? src.avgLatencyMs)),
    budgetUtil: clamp01(src.budgetUtil ?? quotaPressure),
    quotaPressure,
    selectivityInv: clamp01(src.selectivityInv),
    topic: String(src.topic || '').slice(0, 80),
    source: 'quota_today',
  };
}

function toObsVector(raw: AeroObservationInput = {}, fallbackTs = Date.now()): AeroSample {
  const safeFallback = Number.isFinite(fallbackTs) && fallbackTs > 0 ? fallbackTs : Date.now();
  const rawTs = Number(raw?.tsMs);
  const tsMs = Math.trunc(Number.isFinite(rawTs) && rawTs > 0 ? rawTs : safeFallback);
  const topic = String(raw?.topic || '').slice(0, 80);
  const vec = Array.isArray(raw?.vec) && raw.vec.length >= DIM_COUNT
    ? raw.vec.slice(0, DIM_COUNT).map(finiteOrZero)
    : [
        finiteOrZero(raw?.mistakeRate),
        finiteOrZero(raw?.queryHardness),
        finiteOrZero(raw?.retrievalLatencyMs),
        finiteOrZero(raw?.budgetUtil),
        finiteOrZero(raw?.quotaPressure),
        finiteOrZero(raw?.selectivityInv),
      ];
  const defaultSource = Array.isArray(raw?.vec) && raw.vec.length >= DIM_COUNT ? 'sketch' : 'telemetry';
  return { tsMs, vec, topic, source: String(raw?.source || defaultSource).slice(0, 48) };
}

function emptySketch(streamKey = 'global'): AeroSketchState {
  return {
    version: 1,
    engine: DEFAULT_ENGINE,
    streamKey,
    dim: DIM_COUNT,
    totalIngested: 0,
    minTsMs: 0,
    maxTsMs: 0,
    blocks: [],
    tailBuffer: [],
  };
}

function summarizeSamples(
  samples: Array<{ tsMs: number; vec: number[]; weight?: number }> = [],
  totalCountFallback = 0
): AeroSummary {
  const weights = samples.map(s => {
    const w = Number(s.weight);
    return Number.isFinite(w) && w > 0 ? w : 1;
  });
  let totalWeight = 0;
  for (const w of weights) totalWeight += w;
  if (samples.length === 0 || totalWeight <= 0) {
    const zeros = mapDims(() => 0);
    return {
      empty: true,
      sampleCount: Number(totalCountFallback) || 0,
      means: zeros,
      mins: { ...zeros },
      maxs: { ...zeros },
      stddevs: { ...zeros },
      pairs: {},
    };
  }

  const sums = new Float64Array(DIM_COUNT);
  const mins = new Float64Array(DIM_COUNT).fill(Infinity);
  const maxs = new Float64Array(DIM_COUNT).fill(-Infinity);
  for (let idx = 0; idx < samples.length; idx += 1) {
    const s = samples[idx];
    const w = weights[idx];
    for (let i = 0; i < DIM_COUNT; i += 1) {
      const val = finiteOrZero(s.vec[i]);
      sums[i] += val * w;
      if (val < mins[i]) mins[i] = val;
      if (val > maxs[i]) maxs[i] = val;
    }
  }
  const meansArr = Array.from(sums, s => s / totalWeight);
  const vars = new Float64Array(DIM_COUNT);
  for (let idx = 0; idx < samples.length; idx += 1) {
    const s = samples[idx];
    const w = weights[idx];
    for (let i = 0; i < DIM_COUNT; i += 1) {
      const diff = finiteOrZero(s.vec[i]) - meansArr[i];
      vars[i] += w * diff * diff;
    }
  }
  const stdArr = Array.from(vars, v => Math.sqrt(v / totalWeight));

  const pairMetric = (idxA: number, idxB: number): AeroPairMetric => {
    let cov = 0;
    let varA = 0;
    let varB = 0;
    for (let idx = 0; idx < samples.length; idx += 1) {
      const s = samples[idx];
      const w = weights[idx];
      const da = finiteOrZero(s.vec[idxA]) - meansArr[idxA];
      const db = finiteOrZero(s.vec[idxB]) - meansArr[idxB];
      cov += w * da * db;
      varA += w * da * da;
      varB += w * db * db;
    }
    const denom = Math.sqrt(varA * varB);
    return {
      correlation: round4(denom > 1e-12 ? cov / denom : 0),
      slopeBPerA: round4(varA > 1e-12 ? cov / varA : 0),
      covariance: round4(cov / totalWeight),
    };
  };

  return {
    empty: false,
    sampleCount: Math.max(totalWeight, Number(totalCountFallback) || 0),
    means: mapDims((_, i) => round4(meansArr[i])),
    mins: mapDims((_, i) => round4(mins[i])),
    maxs: mapDims((_, i) => round4(maxs[i])),
    stddevs: mapDims((_, i) => round4(stdArr[i])),
    pairs: {
      queryHardness__retrievalLatencyMs: pairMetric(1, 2),
      mistakeRate__queryHardness: pairMetric(0, 1),
      mistakeRate__quotaPressure: pairMetric(0, 4),
    },
  };
}

function appendSampleToSketch(sketch: AeroSketchState, rawObs: AeroObservationInput, fallbackTs: number): AeroSample {
  const sample = toObsVector(rawObs, fallbackTs);
  sketch.tailBuffer.push(sample);
  sketch.totalIngested += 1;
  updateTsBounds(sketch, sample.tsMs, sample.tsMs);

  if (sketch.tailBuffer.length > MAX_TAIL_BUFFER) {
    const compactSlice = sketch.tailBuffer.splice(0, COMPACT_BATCH_SIZE);
    const blockSum = new Float64Array(DIM_COUNT);
    let minT = Infinity;
    let maxT = 0;
    for (const s of compactSlice) {
      if (s.tsMs < minT) minT = s.tsMs;
      if (s.tsMs > maxT) maxT = s.tsMs;
      for (let i = 0; i < DIM_COUNT; i += 1) blockSum[i] += finiteOrZero(s.vec[i]);
    }
    pushBlock(sketch, {
      count: compactSlice.length,
      minTsMs: Number.isFinite(minT) ? minT : 0,
      maxTsMs: maxT,
      meanVec: Array.from(blockSum, x => x / compactSlice.length),
    });
  }
  return sample;
}

function streamStats(sketch: AeroSketchState) {
  return {
    streamKey: sketch.streamKey,
    engine: sketch.engine || DEFAULT_ENGINE,
    dim: DIM_COUNT,
    totalSamples: sketch.totalIngested,
    tailSize: sketch.tailBuffer.length,
    blockCount: sketch.blocks.length,
    minTsMs: sketch.minTsMs,
    maxTsMs: sketch.maxTsMs,
  };
}

export function createSqlAeroSketchStore({ sql }: { sql: AeroSqlAdapter }) {
  if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
    throw new Error('createSqlAeroSketchStore requires a valid sql adapter');
  }

  let schemaReady = false;
  const cache = new Map<string, AeroSketchState>();

  const ensureSchema = () => {
    if (schemaReady) return;
    const ddl = `
      CREATE TABLE IF NOT EXISTS aerosketch_streams (
        stream_key TEXT PRIMARY KEY,
        dim INTEGER NOT NULL DEFAULT 6,
        total_samples INTEGER NOT NULL DEFAULT 0,
        min_ts_ms INTEGER NOT NULL DEFAULT 0,
        max_ts_ms INTEGER NOT NULL DEFAULT 0,
        sketch_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `;
    if (typeof sql.exec === 'function') sql.exec(ddl);
    else sql.run(ddl);
    schemaReady = true;
  };

  const resetMemoryCache = () => {
    cache.clear();
    schemaReady = false;
  };

  const loadStream = (streamKey = 'global'): AeroSketchState => {
    ensureSchema();
    const key = cleanStreamKey(streamKey);
    const cached = cache.get(key);
    if (cached) return cached;
    const row = sql.get('SELECT * FROM aerosketch_streams WHERE stream_key = ?', key);
    let sketch: AeroSketchState;
    if (row?.sketch_json) {
      try {
        const parsed = JSON.parse(String(row.sketch_json)) as Partial<AeroSketchState>;
        sketch = {
          ...emptySketch(key),
          ...parsed,
          streamKey: key,
          totalIngested: Math.max(0, finiteOrZero(row.total_samples ?? parsed.totalIngested ?? 0)),
          minTsMs: Math.max(0, finiteOrZero(row.min_ts_ms ?? parsed.minTsMs ?? 0)),
          maxTsMs: Math.max(0, finiteOrZero(row.max_ts_ms ?? parsed.maxTsMs ?? 0)),
          blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
          tailBuffer: Array.isArray(parsed.tailBuffer) ? parsed.tailBuffer : [],
        };
      } catch (err) {
        console.warn(`[aerosketch] Corrupt sketch_json for stream "${key}":`, err instanceof Error ? err.message : String(err));
        sketch = {
          ...emptySketch(key),
          totalIngested: Math.max(0, finiteOrZero(row.total_samples ?? 0)),
          minTsMs: Math.max(0, finiteOrZero(row.min_ts_ms ?? 0)),
          maxTsMs: Math.max(0, finiteOrZero(row.max_ts_ms ?? 0)),
        };
      }
    } else {
      sketch = emptySketch(key);
    }
    cache.set(key, sketch);
    while (cache.size > 128) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    return sketch;
  };

  const saveStream = (sketch: AeroSketchState) => {
    ensureSchema();
    sql.run(
      `INSERT INTO aerosketch_streams (
        stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(stream_key) DO UPDATE SET
        total_samples=excluded.total_samples,
        min_ts_ms=excluded.min_ts_ms,
        max_ts_ms=excluded.max_ts_ms,
        sketch_json=excluded.sketch_json,
        updated_at=excluded.updated_at`,
      sketch.streamKey,
      DIM_COUNT,
      sketch.totalIngested,
      sketch.minTsMs,
      sketch.maxTsMs,
      JSON.stringify(sketch),
      new Date().toISOString()
    );
  };

  const record = (rawObs: AeroObservationInput = {}, { streamKey = 'global', tsMs = Date.now() } = {}) => {
    const sketch = loadStream(streamKey);
    const rawTs = Number(tsMs);
    appendSampleToSketch(sketch, rawObs, Number.isFinite(rawTs) && rawTs > 0 ? rawTs : Date.now());
    saveStream(sketch);
    return { ok: true, recorded: 1, stats: streamStats(sketch) };
  };

  const recordBatch = (observations: AeroObservationInput[] = [], { streamKey = 'global' } = {}) => {
    const sketch = loadStream(streamKey);
    const list = Array.isArray(observations) ? observations : [];
    const now = Date.now();
    for (const obs of list) appendSampleToSketch(sketch, obs, now);
    saveStream(sketch);
    return { ok: true, recorded: list.length, stats: streamStats(sketch) };
  };

  const mergeSnapshot = (snapshot: AeroSnapshotInput = {}, { streamKey = '' } = {}) => {
    const sketch = loadStream(cleanStreamKey(streamKey || snapshot?.streamKey));
    const blocks = Array.isArray(snapshot?.blocks) ? snapshot.blocks : [];
    const tail = Array.isArray(snapshot?.tailBuffer) ? snapshot.tailBuffer : [];

    for (const b of blocks) {
      const rawCount = Number(b?.count);
      const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.trunc(rawCount) : 0;
      if (b && count > 0 && Array.isArray(b.meanVec)) {
        const minTsMs = finiteOrZero(b.minTsMs);
        const maxTsMs = finiteOrZero(b.maxTsMs);
        pushBlock(sketch, {
          count,
          minTsMs,
          maxTsMs,
          meanVec: b.meanVec.slice(0, DIM_COUNT).map(finiteOrZero),
        });
        sketch.totalIngested += count;
        updateTsBounds(sketch, minTsMs, maxTsMs);
      }
    }

    const now = Date.now();
    for (const t of tail) appendSampleToSketch(sketch, t, now);
    saveStream(sketch);
    return {
      ok: true,
      mergedTailCount: tail.length,
      mergedBlockCount: blocks.length,
      stats: streamStats(sketch),
    };
  };

  const query = ({
    streamKey = 'global',
    fromMs = null,
    toMs = null,
    windowMs = null,
    comparePrevMs = null,
  }: {
    streamKey?: string;
    fromMs?: number | null;
    toMs?: number | null;
    windowMs?: number | null;
    comparePrevMs?: number | null;
  } = {}) => {
    const sketch = loadStream(streamKey);
    const now = Date.now();
    const rawTo = toMs !== null && toMs !== undefined ? Number(toMs) : Number.NaN;
    const effTo = Number.isFinite(rawTo) ? rawTo : null;
    const rawFrom = fromMs !== null && fromMs !== undefined ? Number(fromMs) : Number.NaN;
    const rawWin = windowMs !== null && windowMs !== undefined ? Number(windowMs) : Number.NaN;
    const effFrom = Number.isFinite(rawFrom)
      ? rawFrom
      : (Number.isFinite(rawWin) && rawWin >= 0 ? ((effTo ?? now) - rawWin) : null);

    const tailFiltered = sketch.tailBuffer.filter(
      s => (effFrom === null || s.tsMs >= effFrom) && (effTo === null || s.tsMs <= effTo)
    );
    const blockExpand = sketch.blocks
      .filter(b => (effFrom === null || b.maxTsMs >= effFrom) && (effTo === null || b.minTsMs <= effTo))
      .map(b => ({ tsMs: b.maxTsMs || 0, vec: b.meanVec, weight: Math.max(1, Number(b.count) || 1) }));
    const allSamples = [...blockExpand, ...tailFiltered];
    const hasFilter = effFrom !== null || effTo !== null;
    const summary = summarizeSamples(allSamples, hasFilter ? 0 : sketch.totalIngested);

    let previousSummary: AeroSummary | null = null;
    if (comparePrevMs && Number(comparePrevMs) > 0) {
      const endPrev = effFrom ?? (now - Number(comparePrevMs));
      const startPrev = endPrev - Number(comparePrevMs);
      const prevTail = sketch.tailBuffer.filter(s => s.tsMs >= startPrev && s.tsMs < endPrev);
      const prevBlocks = sketch.blocks
        .filter(b => b.maxTsMs >= startPrev && b.minTsMs < endPrev)
        .map(b => ({ tsMs: b.maxTsMs || 0, vec: b.meanVec, weight: Math.max(1, Number(b.count) || 1) }));
      const prevSamples = [...prevBlocks, ...prevTail];
      previousSummary = summarizeSamples(prevSamples, 0);
    }

    return {
      streamKey: sketch.streamKey,
      stats: streamStats(sketch),
      summary,
      ...(previousSummary ? { previousSummary } : {}),
      recentSamples: tailFiltered.slice(-24),
    };
  };

  const listStreams = () => {
    ensureSchema();
    return sql
      .all('SELECT stream_key, dim, total_samples, min_ts_ms, max_ts_ms, updated_at FROM aerosketch_streams ORDER BY updated_at DESC LIMIT 64')
      .map(r => ({
        streamKey: String(r.stream_key),
        dim: Number(r.dim || DIM_COUNT),
        totalSamples: Number(r.total_samples || 0),
        minTsMs: Number(r.min_ts_ms || 0),
        maxTsMs: Number(r.max_ts_ms || 0),
        updatedAt: String(r.updated_at || ''),
      }));
  };

  return {
    ensureSchema,
    resetMemoryCache,
    record,
    recordBatch,
    mergeSnapshot,
    query,
    listStreams,
  };
}
