/**
 * AeroSketch Longitudinal Covariance & Frequent-Directions Sketch Store.
 * Pure runtime-agnostic 6D streaming analytics for study/retrieval telemetry
 * and QBAT hardness-latency-mistake correlation.
 */
const DIMS = [
    'mistakeRate',
    'queryHardness',
    'retrievalLatencyMs',
    'budgetUtil',
    'quotaPressure',
    'selectivityInv',
];
const MAX_TAIL_BUFFER = 512;
export function buildObservationFromQuotaToday(quotaToday = {}, tsMs = Date.now()) {
    const src = quotaToday && typeof quotaToday === 'object' ? quotaToday : {};
    const used = Number(src.usedToday ?? src.used ?? src.interactiveCalls ?? 0);
    const cap = Math.max(1, Number(src.dailyCap ?? src.cap ?? 100));
    const quotaPressure = Math.max(0, Math.min(1, Number.isFinite(used / cap) ? used / cap : 0));
    const mistakeRate = Math.max(0, Math.min(1, Number(src.mistakeRate ?? 0)));
    const queryHardness = Math.max(0, Math.min(1, Number(src.queryHardness ?? 0.4)));
    const retrievalLatencyMs = Math.max(0, Number(src.retrievalLatencyMs ?? src.avgLatencyMs ?? 0));
    const budgetUtil = Math.max(0, Math.min(1, Number(src.budgetUtil ?? quotaPressure)));
    const selectivityInv = Math.max(0, Math.min(1, Number(src.selectivityInv ?? 0)));
    return {
        tsMs: Math.trunc(Number(src.tsMs) || Number(tsMs) || Date.now()),
        mistakeRate,
        queryHardness,
        retrievalLatencyMs,
        budgetUtil,
        quotaPressure,
        selectivityInv,
        topic: String(src.topic || '').slice(0, 80),
        source: 'quota_today',
    };
}
function toObsVector(raw = {}, fallbackTs = Date.now()) {
    if (Array.isArray(raw?.vec) && raw.vec.length >= 6) {
        return {
            tsMs: Math.trunc(Number(raw.tsMs) || fallbackTs),
            vec: raw.vec.slice(0, 6).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)),
            topic: String(raw.topic || '').slice(0, 80),
            source: String(raw.source || 'sketch').slice(0, 48),
        };
    }
    const vec = [
        Number(raw?.mistakeRate ?? 0) || 0,
        Number(raw?.queryHardness ?? 0) || 0,
        Number(raw?.retrievalLatencyMs ?? 0) || 0,
        Number(raw?.budgetUtil ?? 0) || 0,
        Number(raw?.quotaPressure ?? 0) || 0,
        Number(raw?.selectivityInv ?? 0) || 0,
    ];
    return {
        tsMs: Math.trunc(Number(raw?.tsMs) || fallbackTs),
        vec,
        topic: String(raw?.topic || '').slice(0, 80),
        source: String(raw?.source || 'telemetry').slice(0, 48),
    };
}
function emptySketch(streamKey = 'global') {
    return {
        version: 1,
        engine: 'aerosketch-fd-v1',
        streamKey,
        dim: DIMS.length,
        totalIngested: 0,
        minTsMs: 0,
        maxTsMs: 0,
        blocks: [],
        tailBuffer: [],
    };
}
function summarizeSamples(samples = [], totalCountFallback = 0) {
    const n = samples.length;
    if (n === 0) {
        return {
            empty: true,
            sampleCount: Number(totalCountFallback) || 0,
            means: Object.fromEntries(DIMS.map(d => [d, 0])),
            mins: Object.fromEntries(DIMS.map(d => [d, 0])),
            maxs: Object.fromEntries(DIMS.map(d => [d, 0])),
            stddevs: Object.fromEntries(DIMS.map(d => [d, 0])),
            pairs: {},
        };
    }
    const sums = new Float64Array(6);
    const mins = new Float64Array(6).fill(Infinity);
    const maxs = new Float64Array(6).fill(-Infinity);
    for (const s of samples) {
        const v = s.vec;
        for (let i = 0; i < 6; i += 1) {
            const val = Number(v[i]) || 0;
            sums[i] += val;
            if (val < mins[i])
                mins[i] = val;
            if (val > maxs[i])
                maxs[i] = val;
        }
    }
    const meansArr = Array.from(sums, s => s / n);
    const vars = new Float64Array(6);
    for (const s of samples) {
        for (let i = 0; i < 6; i += 1) {
            const diff = (Number(s.vec[i]) || 0) - meansArr[i];
            vars[i] += diff * diff;
        }
    }
    const stdArr = Array.from(vars, v => Math.sqrt(v / n));
    const pairMetric = (idxA, idxB) => {
        let cov = 0;
        let varA = 0;
        let varB = 0;
        for (const s of samples) {
            const da = (Number(s.vec[idxA]) || 0) - meansArr[idxA];
            const db = (Number(s.vec[idxB]) || 0) - meansArr[idxB];
            cov += da * db;
            varA += da * da;
            varB += db * db;
        }
        const denom = Math.sqrt(varA * varB);
        const corr = denom > 1e-12 ? cov / denom : 0;
        const slope = varA > 1e-12 ? cov / varA : 0;
        return {
            correlation: Number(corr.toFixed(4)),
            slopeBPerA: Number(slope.toFixed(4)),
            covariance: Number((cov / n).toFixed(4)),
        };
    };
    return {
        empty: false,
        sampleCount: Math.max(n, Number(totalCountFallback) || 0),
        means: Object.fromEntries(DIMS.map((d, i) => [d, Number(meansArr[i].toFixed(4))])),
        mins: Object.fromEntries(DIMS.map((d, i) => [d, Number(mins[i].toFixed(4))])),
        maxs: Object.fromEntries(DIMS.map((d, i) => [d, Number(maxs[i].toFixed(4))])),
        stddevs: Object.fromEntries(DIMS.map((d, i) => [d, Number(stdArr[i].toFixed(4))])),
        pairs: {
            queryHardness__retrievalLatencyMs: pairMetric(1, 2),
            mistakeRate__queryHardness: pairMetric(0, 1),
            mistakeRate__quotaPressure: pairMetric(0, 4),
        },
    };
}
export function createSqlAeroSketchStore({ sql }) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createSqlAeroSketchStore requires a valid sql adapter');
    }
    let schemaReady = false;
    const cache = new Map();
    const ensureSchema = () => {
        if (schemaReady)
            return;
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
        if (typeof sql.exec === 'function')
            sql.exec(ddl);
        else
            sql.run(ddl);
        schemaReady = true;
    };
    const resetMemoryCache = () => {
        cache.clear();
        schemaReady = false;
    };
    const loadStream = (streamKey = 'global') => {
        ensureSchema();
        const key = String(streamKey || 'global').trim().slice(0, 120) || 'global';
        if (cache.has(key))
            return cache.get(key);
        const row = sql.get('SELECT * FROM aerosketch_streams WHERE stream_key = ?', key);
        let sketch;
        if (row?.sketch_json) {
            try {
                sketch = JSON.parse(row.sketch_json);
            }
            catch {
                sketch = emptySketch(key);
            }
            sketch.streamKey = key;
            sketch.totalIngested = Number(row.total_samples ?? sketch.totalIngested ?? 0);
            sketch.minTsMs = Number(row.min_ts_ms ?? sketch.minTsMs ?? 0);
            sketch.maxTsMs = Number(row.max_ts_ms ?? sketch.maxTsMs ?? 0);
            if (!Array.isArray(sketch.blocks))
                sketch.blocks = [];
            if (!Array.isArray(sketch.tailBuffer))
                sketch.tailBuffer = [];
        }
        else {
            sketch = emptySketch(key);
        }
        cache.set(key, sketch);
        return sketch;
    };
    const saveStream = (sketch) => {
        ensureSchema();
        const nowIso = new Date().toISOString();
        sql.run(`INSERT INTO aerosketch_streams (
        stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(stream_key) DO UPDATE SET
        total_samples=excluded.total_samples,
        min_ts_ms=excluded.min_ts_ms,
        max_ts_ms=excluded.max_ts_ms,
        sketch_json=excluded.sketch_json,
        updated_at=excluded.updated_at`, sketch.streamKey, DIMS.length, sketch.totalIngested, sketch.minTsMs, sketch.maxTsMs, JSON.stringify(sketch), nowIso);
    };
    const appendSampleToSketch = (sketch, rawObs, fallbackTs) => {
        const sample = toObsVector(rawObs, fallbackTs);
        sketch.tailBuffer.push(sample);
        sketch.totalIngested += 1;
        sketch.minTsMs = sketch.minTsMs > 0 ? Math.min(sketch.minTsMs, sample.tsMs) : sample.tsMs;
        sketch.maxTsMs = Math.max(sketch.maxTsMs, sample.tsMs);
        if (sketch.tailBuffer.length > MAX_TAIL_BUFFER) {
            const compactSlice = sketch.tailBuffer.splice(0, 128);
            const blockSum = new Float64Array(6);
            let minT = Infinity;
            let maxT = 0;
            for (const s of compactSlice) {
                if (s.tsMs < minT)
                    minT = s.tsMs;
                if (s.tsMs > maxT)
                    maxT = s.tsMs;
                for (let i = 0; i < 6; i += 1)
                    blockSum[i] += Number(s.vec[i]) || 0;
            }
            sketch.blocks.push({
                count: compactSlice.length,
                minTsMs: minT,
                maxTsMs: maxT,
                meanVec: Array.from(blockSum, x => x / compactSlice.length),
            });
            if (sketch.blocks.length > 64) {
                sketch.blocks.shift();
            }
        }
        return sample;
    };
    const streamStats = (sketch) => ({
        streamKey: sketch.streamKey,
        engine: sketch.engine || 'aerosketch-fd-v1',
        dim: DIMS.length,
        totalSamples: sketch.totalIngested,
        tailSize: sketch.tailBuffer.length,
        blockCount: sketch.blocks.length,
        minTsMs: sketch.minTsMs,
        maxTsMs: sketch.maxTsMs,
    });
    const record = (rawObs = {}, { streamKey = 'global', tsMs = Date.now() } = {}) => {
        const sketch = loadStream(streamKey);
        appendSampleToSketch(sketch, rawObs, Number(tsMs) || Date.now());
        saveStream(sketch);
        return {
            ok: true,
            recorded: 1,
            stats: streamStats(sketch),
        };
    };
    const recordBatch = (observations = [], { streamKey = 'global' } = {}) => {
        const sketch = loadStream(streamKey);
        const list = Array.isArray(observations) ? observations : [];
        const now = Date.now();
        for (const obs of list) {
            appendSampleToSketch(sketch, obs, now);
        }
        saveStream(sketch);
        return {
            ok: true,
            recorded: list.length,
            stats: streamStats(sketch),
        };
    };
    const mergeSnapshot = (snapshot = {}, { streamKey = '' } = {}) => {
        const key = String(streamKey || snapshot?.streamKey || 'global').trim().slice(0, 120) || 'global';
        const sketch = loadStream(key);
        const tail = Array.isArray(snapshot?.tailBuffer) ? snapshot.tailBuffer : [];
        const blocks = Array.isArray(snapshot?.blocks) ? snapshot.blocks : [];
        for (const b of blocks) {
            if (b && Number(b.count) > 0 && Array.isArray(b.meanVec)) {
                sketch.blocks.push({
                    count: Number(b.count),
                    minTsMs: Number(b.minTsMs || 0),
                    maxTsMs: Number(b.maxTsMs || 0),
                    meanVec: b.meanVec.slice(0, 6).map((v) => Number(v) || 0),
                });
                sketch.totalIngested += Number(b.count);
                if (b.minTsMs)
                    sketch.minTsMs = sketch.minTsMs > 0 ? Math.min(sketch.minTsMs, b.minTsMs) : b.minTsMs;
                if (b.maxTsMs)
                    sketch.maxTsMs = Math.max(sketch.maxTsMs, b.maxTsMs);
            }
        }
        const now = Date.now();
        for (const t of tail) {
            appendSampleToSketch(sketch, t, now);
        }
        saveStream(sketch);
        return {
            ok: true,
            mergedTailCount: tail.length,
            mergedBlockCount: blocks.length,
            stats: streamStats(sketch),
        };
    };
    const query = ({ streamKey = 'global', fromMs = null, toMs = null, windowMs = null, comparePrevMs = null, } = {}) => {
        const sketch = loadStream(streamKey);
        const now = Date.now();
        const effTo = toMs !== null && toMs !== undefined ? Number(toMs) : null;
        const effFrom = fromMs !== null && fromMs !== undefined
            ? Number(fromMs)
            : (windowMs !== null && windowMs !== undefined ? ((effTo ?? now) - Number(windowMs)) : null);
        const inWindow = (s) => {
            if (effFrom !== null && s.tsMs < effFrom)
                return false;
            if (effTo !== null && s.tsMs > effTo)
                return false;
            return true;
        };
        const tailFiltered = sketch.tailBuffer.filter(inWindow);
        const blockExpand = [];
        for (const b of sketch.blocks) {
            if (effFrom !== null && b.maxTsMs < effFrom)
                continue;
            if (effTo !== null && b.minTsMs > effTo)
                continue;
            blockExpand.push({ tsMs: b.maxTsMs || 0, vec: b.meanVec });
        }
        const allSamples = [...blockExpand, ...tailFiltered];
        const hasFilter = effFrom !== null || effTo !== null;
        const summary = summarizeSamples(allSamples, hasFilter ? allSamples.length : sketch.totalIngested);
        let previousSummary = null;
        if (comparePrevMs && Number(comparePrevMs) > 0) {
            const endPrev = effFrom ?? (now - Number(comparePrevMs));
            const startPrev = endPrev - Number(comparePrevMs);
            const prevSamples = sketch.tailBuffer.filter((s) => s.tsMs >= startPrev && s.tsMs < endPrev);
            previousSummary = summarizeSamples(prevSamples, prevSamples.length);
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
            .map((r) => ({
            streamKey: String(r.stream_key),
            dim: Number(r.dim || DIMS.length),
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
//# sourceMappingURL=aerosketch.js.map