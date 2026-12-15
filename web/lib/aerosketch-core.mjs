/**
 * AeroSketch: Persistent Matrix Sketching for Arbitrary Historical Windows,
 * Sliding Windows, and Distributed Telemetry Streams (Section B.4)
 *
 * Implements Yin et al. (SIGMOD 2026 — arXiv:2601.02019) tailored to `ai-kb`:
 * - Bounded-memory Frequent Directions (FD) centered-covariance matrix sketches
 * - Chan's parallel (count, mean, scatter) associative merge rule:
 *     S_total = B1^T B1 + B2^T B2 + (n1 * n2 / (n1 + n2)) * delta * delta^T
 *   preserving shift-invariant covariance without catastrophic cancellation
 * - Symmetric Jacobi eigendecomposition of small d x d / 2l x d Gram matrices (pure ESM)
 * - Persistent historical block tree/chain supporting:
 *   * Arbitrary historical window queries: `queryAeroWindow(sketch, fromMs, toMs)`
 *   * Sliding window queries: `queryAeroSlidingWindow(sketch, windowMs, nowMs)`
 *   * Window comparison ("last month vs this week"): `compareAeroWindows(sketch, winA, winB)`
 *   * Distributed stream merges (Express + Worker DO + `tracker/quota_today.json`)
 * - SQL-backed store (`createSqlAeroSketchStore`) sharing `wrapNodeSqlite` & `wrapDoSqlite`
 */

export const AEROSKETCH_FEATURES = Object.freeze([
  'mistakeRate',
  'queryHardness',
  'retrievalLatencyMs',
  'budgetUtil',
  'quotaPressure',
  'selectivityInv',
]);

export const AEROSKETCH_DIM = AEROSKETCH_FEATURES.length;

function clampFinite(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function roundNum(val, digits = 6) {
  if (!Number.isFinite(val)) return 0;
  const p = Math.pow(10, digits);
  return Math.round(val * p) / p;
}

/**
 * Normalize raw longitudinal telemetry / QBAT / quota metrics into a d-dim vector.
 * Features (d = 6):
 *   0: mistakeRate          [0..1]
 *   1: queryHardness        [0..1]
 *   2: retrievalLatencyMs   [0..60000] ms
 *   3: budgetUtil           [0..1]
 *   4: quotaPressure        [0..1]
 *   5: selectivityInv       [0..1] (= 1 - filterSelectivity)
 */
export function normalizeAeroObservation(raw = {}, fallbackTsMs = Date.now()) {
  if (Array.isArray(raw)) {
    const vec = new Array(AEROSKETCH_DIM).fill(0);
    for (let i = 0; i < AEROSKETCH_DIM; i++) {
      const v = Number(raw[i] ?? 0);
      vec[i] = Number.isFinite(v) ? v : 0;
    }
    return {
      tsMs: Math.trunc(Number(fallbackTsMs) || Date.now()),
      vec,
      topic: '',
      source: 'vector',
    };
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  const tsMs = Math.trunc(clampFinite(src.tsMs ?? src.ts ?? fallbackTsMs, 0, 9e15, fallbackTsMs));
  if (Array.isArray(src.vec)) {
    const vec = [
      roundNum(clampFinite(src.vec[0], 0, 1, 0), 6),
      roundNum(clampFinite(src.vec[1], 0, 1, 0), 6),
      roundNum(clampFinite(src.vec[2], 0, 120_000, 0), 4),
      roundNum(clampFinite(src.vec[3], 0, 1, 0), 6),
      roundNum(clampFinite(src.vec[4], 0, 1, 0), 6),
      roundNum(clampFinite(src.vec[5], 0, 1, 0), 6),
    ];
    return {
      tsMs,
      vec,
      topic: String(src.topic || '').trim().slice(0, 80),
      source: String(src.source || 'stream').trim().slice(0, 48),
    };
  }
  const mistakeRate = clampFinite(src.mistakeRate ?? src.errorRate ?? 0, 0, 1, 0);
  const queryHardness = clampFinite(src.queryHardness ?? src.hardnessScore ?? 0, 0, 1, 0);
  const retrievalLatencyMs = clampFinite(src.retrievalLatencyMs ?? src.latencyMs ?? 0, 0, 120_000, 0);
  const budgetUtil = clampFinite(src.budgetUtil ?? src.budgetRatio ?? 0, 0, 1, 0);
  const quotaPressure = clampFinite(src.quotaPressure ?? src.peakRatio ?? 0, 0, 1, 0);
  const selectivityInv =
    src.selectivityInv !== undefined
      ? clampFinite(src.selectivityInv, 0, 1, 0)
      : src.filterSelectivity !== undefined
        ? clampFinite(1 - Number(src.filterSelectivity), 0, 1, 0)
        : 0;

  return {
    tsMs,
    vec: [
      roundNum(mistakeRate, 6),
      roundNum(queryHardness, 6),
      roundNum(retrievalLatencyMs, 4),
      roundNum(budgetUtil, 6),
      roundNum(quotaPressure, 6),
      roundNum(selectivityInv, 6),
    ],
    topic: String(src.topic || '').trim().slice(0, 80),
    source: String(src.source || 'stream').trim().slice(0, 48),
  };
}

/**
 * Exact symmetric Jacobi eigendecomposition of a real symmetric d x d matrix.
 * Returns eigenpairs `{ values: number[], vectors: number[][] }` sorted descending by eigenvalue.
 * Fast & numerically exact for AeroSketch feature dimensions (d <= 16).
 */
export function jacobiEigenSymmetric(matrix, { maxSweeps = 48, eps = 1e-12 } = {}) {
  const d = Array.isArray(matrix) ? matrix.length : 0;
  if (d === 0) return { values: [], vectors: [] };

  const A = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => {
      const a = Number(matrix[i]?.[j] ?? 0);
      const b = Number(matrix[j]?.[i] ?? 0);
      return Number.isFinite(a) && Number.isFinite(b) ? 0.5 * (a + b) : 0;
    })
  );
  const V = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => (i === j ? 1 : 0))
  );

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOff = 0;
    let p = 0;
    let q = 1;
    for (let i = 0; i < d; i++) {
      for (let j = i + 1; j < d; j++) {
        const val = Math.abs(A[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff <= eps) break;

    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    A[p][p] = app - t * apq;
    A[q][q] = aqq + t * apq;
    A[p][q] = 0;
    A[q][p] = 0;

    for (let k = 0; k < d; k++) {
      if (k === p || k === q) continue;
      const akp = A[k][p];
      const akq = A[k][q];
      const newK = c * akp - s * akq;
      const newQ = s * akp + c * akq;
      A[k][p] = newK;
      A[p][k] = newK;
      A[k][q] = newQ;
      A[q][k] = newQ;
    }

    for (let k = 0; k < d; k++) {
      const vkp = V[k][p];
      const vkq = V[k][q];
      V[k][p] = c * vkp - s * vkq;
      V[k][q] = s * vkp + c * vkq;
    }
  }

  const pairs = Array.from({ length: d }, (_, idx) => ({
    val: Math.abs(A[idx][idx]) < 1e-13 ? 0 : A[idx][idx],
    vec: Array.from({ length: d }, (__, r) => V[r][idx]),
  })).sort((x, y) => y.val - x.val);

  return {
    values: pairs.map(p => p.val),
    vectors: pairs.map(p => p.vec), // vectors[k] is the k-th eigenvector (length d)
  };
}

/**
 * Frequent Directions matrix compression on an arbitrary list of d-dim rows `rows`:
 * Produces <= `sketchRows` rows `B` preserving B^T B ~= R^T R with FD shrinkage delta = sigma_l^2.
 */
export function frequentDirectionsCompress(rows = [], sketchRows = 5, dim = AEROSKETCH_DIM) {
  const d = Math.max(1, Number(dim) || AEROSKETCH_DIM);
  const ell = Math.max(1, Math.min(d, Math.trunc(Number(sketchRows) || 5)));
  const cleanRows = (Array.isArray(rows) ? rows : []).filter(r => Array.isArray(r) && r.length === d);
  if (!cleanRows.length) return [];

  // Scale-normalize columns before eigendecomposition so large-magnitude latency doesn't starve
  // unit-scale correlation directions, then invert scaling cleanly on output rows!
  const scales = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    let maxAbs = 0;
    for (let i = 0; i < cleanRows.length; i++) {
      const av = Math.abs(Number(cleanRows[i][j]) || 0);
      if (av > maxAbs) maxAbs = av;
    }
    scales[j] = maxAbs > 1e-9 ? maxAbs : 1;
  }

  // Gram matrix G = (R_norm)^T (R_norm) of size d x d
  const G = Array.from({ length: d }, () => new Array(d).fill(0));
  for (let rIdx = 0; rIdx < cleanRows.length; rIdx++) {
    const row = cleanRows[rIdx];
    for (let i = 0; i < d; i++) {
      const xi = (Number(row[i]) || 0) / scales[i];
      if (xi === 0) continue;
      for (let j = i; j < d; j++) {
        const xj = (Number(row[j]) || 0) / scales[j];
        G[i][j] += xi * xj;
      }
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < i; j++) {
      G[i][j] = G[j][i];
    }
  }

  const { values, vectors } = jacobiEigenSymmetric(G);
  const shrinkIndex = ell - 1;
  const delta = cleanRows.length > ell && shrinkIndex < values.length ? Math.max(0, values[shrinkIndex]) : 0;

  const outRows = [];
  for (let k = 0; k < ell && k < values.length; k++) {
    const shrunkSq = Math.max(0, values[k] - delta);
    if (shrunkSq <= 1e-12) continue;
    const sigma = Math.sqrt(shrunkSq);
    const eigVec = vectors[k];
    const rowOut = new Array(d);
    for (let j = 0; j < d; j++) {
      rowOut[j] = roundNum(sigma * eigVec[j] * scales[j], 8);
    }
    outRows.push(rowOut);
  }
  return outRows;
}

/**
 * Compute Gram matrix B^T B from a Frequent Directions sketch B.
 */
function computeSketchGram(rows = [], dim = AEROSKETCH_DIM) {
  const d = Math.max(1, Number(dim) || AEROSKETCH_DIM);
  const gram = Array.from({ length: d }, () => new Array(d).fill(0));
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row) || row.length !== d) continue;
    for (let i = 0; i < d; i++) {
      const xi = Number(row[i]) || 0;
      for (let j = i; j < d; j++) {
        gram[i][j] += xi * (Number(row[j]) || 0);
      }
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < i; j++) gram[i][j] = gram[j][i];
  }
  return gram;
}

/**
 * Summarize any list of vectors into an immutable AeroSketch block using
 * exact Chan mean + Frequent Directions centered scatter matrix.
 */
function buildBlockFromVectors(observations = [], sketchRows = 5, dim = AEROSKETCH_DIM, sourceTag = '') {
  const d = Math.max(1, Number(dim) || AEROSKETCH_DIM);
  const list = Array.isArray(observations) ? observations : [];
  if (!list.length) return null;

  let tStart = Infinity;
  let tEnd = -Infinity;
  const mean = new Array(d).fill(0);
  const minVec = new Array(d).fill(Infinity);
  const maxVec = new Array(d).fill(-Infinity);
  const topicCounts = {};

  for (const obs of list) {
    const ts = Number(obs.tsMs || 0);
    if (ts < tStart) tStart = ts;
    if (ts > tEnd) tEnd = ts;
    for (let j = 0; j < d; j++) {
      const v = Number(obs.vec[j]) || 0;
      mean[j] += v;
      if (v < minVec[j]) minVec[j] = v;
      if (v > maxVec[j]) maxVec[j] = v;
    }
    if (obs.topic) {
      topicCounts[obs.topic] = (topicCounts[obs.topic] || 0) + 1;
    }
  }

  const n = list.length;
  for (let j = 0; j < d; j++) {
    mean[j] = roundNum(mean[j] / n, 8);
  }

  const centeredRows = list.map(obs => obs.vec.map((v, j) => (Number(v) || 0) - mean[j]));
  const fdRows = frequentDirectionsCompress(centeredRows, sketchRows, d);

  const sortedTopics = Object.entries(topicCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const compactTopics = Object.fromEntries(sortedTopics);

  return {
    id: `${tStart}:${tEnd}:${n}:${sourceTag || 'blk'}`,
    tStart,
    tEnd,
    count: n,
    mean,
    minVec,
    maxVec,
    fdRows,
    topics: compactTopics,
  };
}

/**
 * Associatively merge two persistent AeroSketch summary states using Chan's parallel
 * mean/scatter formula + Frequent Directions compression.
 */
export function mergeAeroBlocks(blockA, blockB, sketchRows = 5, dim = AEROSKETCH_DIM) {
  if (!blockA) return blockB || null;
  if (!blockB) return blockA || null;
  const d = Math.max(1, Number(dim) || AEROSKETCH_DIM);
  const n1 = Math.max(0, Number(blockA.count) || 0);
  const n2 = Math.max(0, Number(blockB.count) || 0);
  if (n1 === 0) return blockB;
  if (n2 === 0) return blockA;

  const n = n1 + n2;
  const delta = new Array(d);
  const mean = new Array(d);
  const minVec = new Array(d);
  const maxVec = new Array(d);
  for (let j = 0; j < d; j++) {
    const m1 = Number(blockA.mean?.[j]) || 0;
    const m2 = Number(blockB.mean?.[j]) || 0;
    delta[j] = m2 - m1;
    mean[j] = roundNum(m1 + (n2 / n) * delta[j], 8);
    minVec[j] = Math.min(Number(blockA.minVec?.[j] ?? m1), Number(blockB.minVec?.[j] ?? m2));
    maxVec[j] = Math.max(Number(blockA.maxVec?.[j] ?? m1), Number(blockB.maxVec?.[j] ?? m2));
  }

  const bridgeScale = Math.sqrt((n1 * n2) / n);
  const bridgeRow = delta.map(dv => dv * bridgeScale);
  const stacked = [
    ...(Array.isArray(blockA.fdRows) ? blockA.fdRows : []),
    ...(Array.isArray(blockB.fdRows) ? blockB.fdRows : []),
    bridgeRow,
  ];
  const fdRows = frequentDirectionsCompress(stacked, sketchRows, d);

  const topics = { ...(blockA.topics || {}) };
  for (const [k, v] of Object.entries(blockB.topics || {})) {
    topics[k] = (topics[k] || 0) + Number(v || 0);
  }
  const cappedTopics = Object.fromEntries(
    Object.entries(topics)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
  );

  return {
    id: `${Math.min(blockA.tStart, blockB.tStart)}:${Math.max(blockA.tEnd, blockB.tEnd)}:${n}:m`,
    tStart: Math.min(blockA.tStart, blockB.tStart),
    tEnd: Math.max(blockA.tEnd, blockB.tEnd),
    count: n,
    mean,
    minVec,
    maxVec,
    fdRows,
    topics: cappedTopics,
  };
}

/**
 * Create a bounded-memory Persistent AeroSketch Stream:
 * - Buffers incoming points in an active tail buffer (`tailBuffer` up to `blockCapacity`).
 * - Compresses completed blocks into Frequent Directions summaries.
 * - Compacts oldest adjacent blocks when `blocks.length > maxBlocks` to preserve
 *   bounded space O(maxBlocks * sketchRows * d) while maintaining fine resolution on recent history.
 */
export function createAeroSketchStream({
  streamKey = 'global',
  features = AEROSKETCH_FEATURES,
  sketchRows = 5,
  blockCapacity = 24,
  maxBlocks = 40,
} = {}) {
  const dim = Math.max(2, Array.isArray(features) && features.length ? features.length : AEROSKETCH_DIM);
  const effSketchRows = Math.max(2, Math.min(dim, Math.trunc(Number(sketchRows) || 5)));
  const effBlockCap = Math.max(4, Math.min(256, Math.trunc(Number(blockCapacity) || 24)));
  const effMaxBlocks = Math.max(8, Math.min(256, Math.trunc(Number(maxBlocks) || 40)));

  const state = {
    version: 1,
    engine: 'aerosketch-fd-v1',
    streamKey: String(streamKey || 'global').slice(0, 120),
    features: [...features],
    dim,
    sketchRows: effSketchRows,
    blockCapacity: effBlockCap,
    maxBlocks: effMaxBlocks,
    totalIngested: 0,
    minTsMs: 0,
    maxTsMs: 0,
    compactions: 0,
    blocks: [],
    tailBuffer: [],
  };

  function compactOldestIfNeeded() {
    while (state.blocks.length > state.maxBlocks) {
      // Keep the newest half in full block resolution; merge the oldest pair with minimal combined span/count
      const mergeLimit = Math.max(2, Math.floor(state.blocks.length * 0.6));
      let bestIdx = 0;
      let bestCost = Infinity;
      for (let i = 0; i < mergeLimit - 1; i++) {
        const a = state.blocks[i];
        const b = state.blocks[i + 1];
        const cost = (a.count + b.count) + Math.max(0, b.tEnd - a.tStart) / 3_600_000;
        if (cost < bestCost) {
          bestCost = cost;
          bestIdx = i;
        }
      }
      const merged = mergeAeroBlocks(state.blocks[bestIdx], state.blocks[bestIdx + 1], state.sketchRows, state.dim);
      state.blocks.splice(bestIdx, 2, merged);
      state.compactions += 1;
    }
  }

  function flushTailBuffer() {
    if (!state.tailBuffer.length) return null;
    const sorted = [...state.tailBuffer].sort((a, b) => a.tsMs - b.tsMs);
    const blk = buildBlockFromVectors(sorted, state.sketchRows, state.dim, `b${state.blocks.length}`);
    state.tailBuffer = [];
    if (blk) {
      state.blocks.push(blk);
      state.blocks.sort((a, b) => a.tStart - b.tStart);
      compactOldestIfNeeded();
    }
    return blk;
  }

  function pushObservation(rawObs = {}, fallbackTsMs = Date.now()) {
    const obs = normalizeAeroObservation(rawObs, fallbackTsMs);
    state.totalIngested += 1;
    if (!state.minTsMs || obs.tsMs < state.minTsMs) state.minTsMs = obs.tsMs;
    if (!state.maxTsMs || obs.tsMs > state.maxTsMs) state.maxTsMs = obs.tsMs;

    state.tailBuffer.push(obs);
    if (state.tailBuffer.length >= state.blockCapacity) {
      flushTailBuffer();
    }
    return obs;
  }

  function getStats() {
    const persistedSamples = state.blocks.reduce((acc, b) => acc + b.count, 0);
    const totalSketchRows = state.blocks.reduce((acc, b) => acc + (b.fdRows?.length || 0), 0);
    return {
      engine: state.engine,
      streamKey: state.streamKey,
      dim: state.dim,
      sketchRows: state.sketchRows,
      blockCount: state.blocks.length,
      tailBuffered: state.tailBuffer.length,
      totalSamples: persistedSamples + state.tailBuffer.length,
      totalIngested: state.totalIngested,
      compactions: state.compactions,
      totalSketchRows,
      minTsMs: state.minTsMs,
      maxTsMs: state.maxTsMs,
      memoryBytesEst: (totalSketchRows * state.dim + state.tailBuffer.length * state.dim) * 8,
    };
  }

  return {
    state,
    pushObservation,
    flushTailBuffer,
    getStats,
    queryWindow(fromMs = 0, toMs = Infinity) {
      return queryAeroWindow(state, fromMs, toMs);
    },
    querySlidingWindow(windowMs = 7 * 86_400_000, nowMs = Date.now()) {
      return queryAeroSlidingWindow(state, windowMs, nowMs);
    },
    compareWindows(winA, winB) {
      return compareAeroWindows(state, winA, winB);
    },
    exportSnapshot() {
      return serializeAeroSketch(state);
    },
  };
}

function slicePartialBlock(blk, fromMs, toMs) {
  if (!blk || blk.count <= 0) return { block: null, exact: false };
  if (blk.tEnd < fromMs || blk.tStart > toMs) return { block: null, exact: false };
  if (blk.tStart >= fromMs && blk.tEnd <= toMs) {
    return { block: blk, exact: true };
  }
  const span = Math.max(1, blk.tEnd - blk.tStart);
  const ovStart = Math.max(fromMs, blk.tStart);
  const ovEnd = Math.min(toMs, blk.tEnd);
  if (ovEnd < ovStart) return { block: null, exact: false };
  const frac = blk.tEnd === blk.tStart ? 1 : Math.max(0.05, Math.min(1, (ovEnd - ovStart) / span));
  const rootFrac = Math.sqrt(frac);
  return {
    exact: false,
    block: {
      ...blk,
      tStart: ovStart,
      tEnd: ovEnd,
      count: Math.max(1, Math.round(blk.count * frac)),
      fdRows: (blk.fdRows || []).map(row => row.map(v => roundNum(v * rootFrac, 8))),
    },
  };
}

/**
 * Query covariance, Pearson correlation matrix, top PCA components, and regression
 * slopes over an arbitrary historical time range `[fromMs, toMs]`.
 */
export function queryAeroWindow(sketchStateOrInstance, fromMs = 0, toMs = Infinity) {
  const st = sketchStateOrInstance?.state || sketchStateOrInstance;
  const features = Array.isArray(st?.features) && st.features.length ? st.features : AEROSKETCH_FEATURES;
  const d = features.length;
  const lo = Number.isFinite(Number(fromMs)) ? Number(fromMs) : 0;
  const hi = Number.isFinite(Number(toMs)) ? Number(toMs) : Infinity;

  const selectedBlocks = [];
  let exactSamples = 0;
  let interpolatedSamples = 0;

  for (const blk of Array.isArray(st?.blocks) ? st.blocks : []) {
    const sliced = slicePartialBlock(blk, lo, hi);
    if (!sliced.block) continue;
    selectedBlocks.push(sliced.block);
    if (sliced.exact) exactSamples += sliced.block.count;
    else interpolatedSamples += sliced.block.count;
  }

  const tailInWindow = (Array.isArray(st?.tailBuffer) ? st.tailBuffer : []).filter(
    obs => obs.tsMs >= lo && obs.tsMs <= hi
  );
  if (tailInWindow.length) {
    const tailBlk = buildBlockFromVectors(tailInWindow, st.sketchRows || 5, d, 'tail');
    if (tailBlk) {
      selectedBlocks.push(tailBlk);
      exactSamples += tailBlk.count;
    }
  }

  if (!selectedBlocks.length) {
    return {
      ok: true,
      empty: true,
      streamKey: st?.streamKey || 'global',
      fromMs: lo,
      toMs: Number.isFinite(hi) ? hi : 0,
      sampleCount: 0,
      exactCoverageRatio: 1,
      features: [...features],
      means: {},
      stds: {},
      covariance: Array.from({ length: d }, () => new Array(d).fill(0)),
      correlation: Array.from({ length: d }, (_, i) => Array.from({ length: d }, (__, j) => (i === j ? 1 : 0))),
      pairs: {},
      topTopics: [],
      principalAxis: { varianceExplainedRatio: 0, weights: {} },
    };
  }

  let acc = selectedBlocks[0];
  for (let i = 1; i < selectedBlocks.length; i++) {
    acc = mergeAeroBlocks(acc, selectedBlocks[i], st?.sketchRows || 5, d);
  }

  const totalCount = acc.count;
  const denom = Math.max(1, totalCount - 1);
  const gram = computeSketchGram(acc.fdRows, d);
  const covariance = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => roundNum(gram[i][j] / denom, 8))
  );

  const stdArr = new Array(d);
  for (let i = 0; i < d; i++) {
    stdArr[i] = Math.sqrt(Math.max(0, covariance[i][i]));
  }

  const correlation = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => {
      if (i === j) return 1;
      const den = stdArr[i] * stdArr[j];
      if (den <= 1e-12) return 0;
      return roundNum(clampFinite(covariance[i][j] / den, -1, 1, 0), 4);
    })
  );

  const means = {};
  const stds = {};
  for (let i = 0; i < d; i++) {
    means[features[i]] = roundNum(acc.mean[i], 4);
    stds[features[i]] = roundNum(stdArr[i], 4);
  }

  // Named pairwise covariance + Pearson correlations + OLS slope for direct diagnostic consumption
  const pairs = {};
  for (let i = 0; i < d; i++) {
    for (let j = i + 1; j < d; j++) {
      const fA = features[i];
      const fB = features[j];
      const varA = covariance[i][i];
      const varB = covariance[j][j];
      pairs[`${fA}__${fB}`] = {
        a: fA,
        b: fB,
        covariance: roundNum(covariance[i][j], 6),
        correlation: correlation[i][j],
        slopeBPerA: varA > 1e-12 ? roundNum(covariance[i][j] / varA, 4) : 0,
        slopeAPerB: varB > 1e-12 ? roundNum(covariance[i][j] / varB, 4) : 0,
      };
    }
  }

  // Top principal axis of correlation matrix (scale-free joint drift direction)
  const corrEigen = jacobiEigenSymmetric(correlation);
  const sumEig = corrEigen.values.reduce((a, b) => a + Math.max(0, b), 0);
  const topWeights = {};
  if (corrEigen.vectors[0]) {
    for (let i = 0; i < d; i++) {
      topWeights[features[i]] = roundNum(corrEigen.vectors[0][i], 4);
    }
  }

  const topTopics = Object.entries(acc.topics || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([topic, count]) => ({ topic, count }));

  return {
    ok: true,
    empty: false,
    streamKey: st?.streamKey || 'global',
    fromMs: acc.tStart,
    toMs: acc.tEnd,
    sampleCount: totalCount,
    exactCoverageRatio: roundNum(exactSamples / Math.max(1, exactSamples + interpolatedSamples), 4),
    features: [...features],
    means,
    stds,
    covariance,
    correlation,
    pairs,
    topTopics,
    principalAxis: {
      varianceExplainedRatio: sumEig > 1e-9 ? roundNum(Math.max(0, corrEigen.values[0] || 0) / sumEig, 4) : 0,
      weights: topWeights,
    },
  };
}

export function queryAeroSlidingWindow(sketchStateOrInstance, windowMs = 7 * 86_400_000, nowMs = Date.now()) {
  const safeWin = Math.max(1_000, Number(windowMs) || 7 * 86_400_000);
  const end = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  return queryAeroWindow(sketchStateOrInstance, end - safeWin, end);
}

/**
 * Compare two arbitrary historical windows (e.g., last month's mock cycle vs this week)
 * to surface spikes in mistakeRate, queryHardness, retrievalLatencyMs, and correlation shifts.
 */
export function compareAeroWindows(sketchStateOrInstance, windowA = {}, windowB = {}) {
  const sumA = queryAeroWindow(sketchStateOrInstance, windowA.fromMs ?? 0, windowA.toMs ?? 0);
  const sumB = queryAeroWindow(sketchStateOrInstance, windowB.fromMs ?? 0, windowB.toMs ?? Infinity);
  const features = sumA.features || AEROSKETCH_FEATURES;
  const meanDeltas = {};
  for (const f of features) {
    const va = Number(sumA.means?.[f] ?? 0);
    const vb = Number(sumB.means?.[f] ?? 0);
    meanDeltas[f] = {
      baseline: va,
      current: vb,
      delta: roundNum(vb - va, 4),
      relativePct: va > 1e-6 ? roundNum(((vb - va) / va) * 100, 1) : 0,
    };
  }

  const corrShift = (key) => {
    const ca = Number(sumA.pairs?.[key]?.correlation ?? 0);
    const cb = Number(sumB.pairs?.[key]?.correlation ?? 0);
    return {
      baseline: ca,
      current: cb,
      delta: roundNum(cb - ca, 4),
    };
  };

  return {
    ok: true,
    baseline: sumA,
    current: sumB,
    meanDeltas,
    correlationShifts: {
      mistakeRate_queryHardness: corrShift('mistakeRate__queryHardness'),
      queryHardness_retrievalLatencyMs: corrShift('queryHardness__retrievalLatencyMs'),
      mistakeRate_retrievalLatencyMs: corrShift('mistakeRate__retrievalLatencyMs'),
      quotaPressure_retrievalLatencyMs: corrShift('quotaPressure__retrievalLatencyMs'),
    },
    mistakeSpikeDetected:
      sumA.sampleCount >= 2 &&
      sumB.sampleCount >= 2 &&
      meanDeltas.mistakeRate.delta >= 0.08,
    latencySpikeDetected:
      sumA.sampleCount >= 2 &&
      sumB.sampleCount >= 2 &&
      meanDeltas.retrievalLatencyMs.delta >= 40,
  };
}

export function serializeAeroSketch(sketchStateOrInstance) {
  const st = sketchStateOrInstance?.state || sketchStateOrInstance;
  return {
    version: 1,
    engine: 'aerosketch-fd-v1',
    streamKey: String(st?.streamKey || 'global'),
    features: Array.isArray(st?.features) ? [...st.features] : [...AEROSKETCH_FEATURES],
    dim: Number(st?.dim || AEROSKETCH_DIM),
    sketchRows: Number(st?.sketchRows || 5),
    blockCapacity: Number(st?.blockCapacity || 24),
    maxBlocks: Number(st?.maxBlocks || 40),
    totalIngested: Number(st?.totalIngested || 0),
    minTsMs: Number(st?.minTsMs || 0),
    maxTsMs: Number(st?.maxTsMs || 0),
    compactions: Number(st?.compactions || 0),
    blocks: (Array.isArray(st?.blocks) ? st.blocks : []).map(b => ({
      id: String(b.id || ''),
      tStart: Number(b.tStart || 0),
      tEnd: Number(b.tEnd || 0),
      count: Number(b.count || 0),
      mean: Array.isArray(b.mean) ? [...b.mean] : [],
      minVec: Array.isArray(b.minVec) ? [...b.minVec] : [],
      maxVec: Array.isArray(b.maxVec) ? [...b.maxVec] : [],
      fdRows: Array.isArray(b.fdRows) ? b.fdRows.map(r => [...r]) : [],
      topics: b.topics && typeof b.topics === 'object' ? { ...b.topics } : {},
    })),
    tailBuffer: (Array.isArray(st?.tailBuffer) ? st.tailBuffer : []).map(o => ({
      tsMs: Number(o.tsMs || 0),
      vec: Array.isArray(o.vec) ? [...o.vec] : [],
      topic: String(o.topic || ''),
      source: String(o.source || ''),
    })),
  };
}

export function hydrateAeroSketch(snapshot) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const stream = createAeroSketchStream({
    streamKey: src.streamKey || 'global',
    features: Array.isArray(src.features) && src.features.length ? src.features : AEROSKETCH_FEATURES,
    sketchRows: src.sketchRows || 5,
    blockCapacity: src.blockCapacity || 24,
    maxBlocks: src.maxBlocks || 40,
  });
  stream.state.totalIngested = Number(src.totalIngested || 0);
  stream.state.minTsMs = Number(src.minTsMs || 0);
  stream.state.maxTsMs = Number(src.maxTsMs || 0);
  stream.state.compactions = Number(src.compactions || 0);
  if (Array.isArray(src.blocks)) {
    stream.state.blocks = src.blocks
      .filter(b => b && Number(b.count) > 0 && Array.isArray(b.mean))
      .map(b => ({
        id: String(b.id || `${b.tStart}:${b.tEnd}:${b.count}`),
        tStart: Number(b.tStart || 0),
        tEnd: Number(b.tEnd || 0),
        count: Number(b.count || 0),
        mean: b.mean.map(Number),
        minVec: Array.isArray(b.minVec) ? b.minVec.map(Number) : [...b.mean.map(Number)],
        maxVec: Array.isArray(b.maxVec) ? b.maxVec.map(Number) : [...b.mean.map(Number)],
        fdRows: Array.isArray(b.fdRows) ? b.fdRows.map(r => r.map(Number)) : [],
        topics: b.topics && typeof b.topics === 'object' ? { ...b.topics } : {},
      }))
      .sort((a, b) => a.tStart - b.tStart);
  }
  if (Array.isArray(src.tailBuffer)) {
    stream.state.tailBuffer = src.tailBuffer
      .filter(o => o && Array.isArray(o.vec))
      .map(o => normalizeAeroObservation(o.vec, o.tsMs))
      .map((o, idx) => ({
        ...o,
        topic: String(src.tailBuffer[idx]?.topic || ''),
        source: String(src.tailBuffer[idx]?.source || ''),
      }));
  }
  return stream;
}

/**
 * Distributed stream merge: combines blocks and tail samples from two replicas
 * (e.g. Cloudflare DO + Express SQLite + offline tracker batch) with block ID deduplication
 * and Frequent Directions compaction.
 */
export function mergeDistributedAeroSketches(sketchA, sketchB) {
  const snapA = serializeAeroSketch(sketchA);
  const snapB = serializeAeroSketch(sketchB);
  const merged = hydrateAeroSketch({
    ...snapA,
    blocks: [],
    tailBuffer: [],
  });

  const blockById = new Map();
  for (const blk of [...snapA.blocks, ...snapB.blocks]) {
    const key = blk.id || `${blk.tStart}:${blk.tEnd}:${blk.count}`;
    if (!blockById.has(key)) {
      blockById.set(key, blk);
    }
  }
  merged.state.blocks = Array.from(blockById.values()).sort((a, b) => a.tStart - b.tStart);

  // Merge tail buffers deduplicating identical (tsMs, source, vec[0], vec[2]) entries
  const tailSeen = new Set();
  const tailMerged = [];
  for (const o of [...snapA.tailBuffer, ...snapB.tailBuffer]) {
    const sig = `${o.tsMs}:${o.source}:${o.vec.slice(0, 3).join(',')}`;
    if (tailSeen.has(sig)) continue;
    tailSeen.add(sig);
    tailMerged.push(o);
  }
  tailMerged.sort((a, b) => a.tsMs - b.tsMs);
  merged.state.tailBuffer = tailMerged;
  if (merged.state.tailBuffer.length >= merged.state.blockCapacity) {
    merged.flushTailBuffer();
  }

  // Recompute aggregate bounds & compact oldest if block limit exceeded
  let minTs = 0;
  let maxTs = 0;
  for (const b of merged.state.blocks) {
    if (!minTs || b.tStart < minTs) minTs = b.tStart;
    if (!maxTs || b.tEnd > maxTs) maxTs = b.tEnd;
  }
  for (const o of merged.state.tailBuffer) {
    if (!minTs || o.tsMs < minTs) minTs = o.tsMs;
    if (!maxTs || o.tsMs > maxTs) maxTs = o.tsMs;
  }
  merged.state.minTsMs = minTs;
  merged.state.maxTsMs = maxTs;
  merged.state.totalIngested = Math.max(
    snapA.totalIngested + snapB.totalIngested,
    merged.state.blocks.reduce((s, b) => s + b.count, 0) + merged.state.tailBuffer.length
  );
  while (merged.state.blocks.length > merged.state.maxBlocks) {
    const first = merged.state.blocks[0];
    const second = merged.state.blocks[1];
    const m = mergeAeroBlocks(first, second, merged.state.sketchRows, merged.state.dim);
    merged.state.blocks.splice(0, 2, m);
    merged.state.compactions += 1;
  }
  return merged;
}

/**
 * Derive an AeroSketch observation from Python/tracker `quota_today.json`.
 */
export function buildObservationFromQuotaToday(quotaToday = {}, nowMs = Date.now()) {
  const src = quotaToday && typeof quotaToday === 'object' ? quotaToday : {};
  const counts = src.counts && typeof src.counts === 'object' ? src.counts : {};
  const exhausted = src.exhausted && typeof src.exhausted === 'object' ? src.exhausted : {};
  const rpm429 = src.rpm_429s && typeof src.rpm_429s === 'object' ? src.rpm_429s : {};
  const totalCalls = Object.values(counts).reduce((a, v) => a + (Number(v) || 0), 0);
  const exhaustedCount = Object.values(exhausted).filter(Boolean).length;
  const keyCount = Math.max(1, Number(src.key_count) || 1);
  const rpmHits = Object.values(rpm429).reduce((a, v) => a + (Number(v) || 0), 0);
  const parsedUpdated = src.updated_at ? Date.parse(String(src.updated_at)) : NaN;
  const tsMs = Number.isFinite(parsedUpdated) ? parsedUpdated : nowMs;
  const pressure = clampFinite(
    Math.min(1, exhaustedCount / keyCount * 0.6 + Math.min(1, rpmHits / 10) * 0.25 + Math.min(1, totalCalls / (keyCount * 20)) * 0.25),
    0,
    1,
    0
  );
  return normalizeAeroObservation(
    {
      tsMs,
      quotaPressure: pressure,
      budgetUtil: clampFinite(totalCalls / (keyCount * 25), 0, 1, 0),
      source: 'quota_today',
    },
    tsMs
  );
}

/**
 * SQL-backed persistent AeroSketch manager supporting Express (`wrapNodeSqlite`)
 * and Cloudflare Durable Object (`wrapDoSqlite`) storage seamlessly.
 */
export function createSqlAeroSketchStore({ sql, defaultStreamKey = 'global', maxBlocks = 40 } = {}) {
  const streams = new Map();
  let tableReady = false;

  function ensureTable() {
    if (tableReady) return;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS aerosketch_streams (
        stream_key TEXT PRIMARY KEY,
        dim INTEGER NOT NULL DEFAULT 6,
        total_samples INTEGER NOT NULL DEFAULT 0,
        min_ts_ms INTEGER NOT NULL DEFAULT 0,
        max_ts_ms INTEGER NOT NULL DEFAULT 0,
        sketch_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT ''
      );
    `);
    tableReady = true;
  }

  function loadStream(streamKey = defaultStreamKey) {
    const cleanKey = String(streamKey || defaultStreamKey).trim().slice(0, 120) || 'global';
    if (streams.has(cleanKey)) return streams.get(cleanKey);
    ensureTable();
    const row = sql.get('SELECT sketch_json FROM aerosketch_streams WHERE stream_key = ?', cleanKey);
    let inst = null;
    if (row?.sketch_json) {
      try {
        const parsed = JSON.parse(String(row.sketch_json));
        if (parsed && parsed.engine) {
          inst = hydrateAeroSketch(parsed);
        }
      } catch {}
    }
    if (!inst) {
      inst = createAeroSketchStream({ streamKey: cleanKey, maxBlocks });
    }
    streams.set(cleanKey, inst);
    return inst;
  }

  function persistStream(inst, nowIso = new Date().toISOString()) {
    ensureTable();
    const snap = serializeAeroSketch(inst);
    const stats = inst.getStats();
    sql.run(
      'INSERT INTO aerosketch_streams (stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(stream_key) DO UPDATE SET dim=excluded.dim, total_samples=excluded.total_samples, min_ts_ms=excluded.min_ts_ms, max_ts_ms=excluded.max_ts_ms, sketch_json=excluded.sketch_json, updated_at=excluded.updated_at',
      snap.streamKey,
      stats.dim,
      stats.totalSamples,
      stats.minTsMs,
      stats.maxTsMs,
      JSON.stringify(snap),
      nowIso
    );
    return stats;
  }

  function record(observation = {}, { streamKey = defaultStreamKey, persist = true, tsMs = Date.now() } = {}) {
    const inst = loadStream(streamKey);
    const obs = inst.pushObservation(observation, tsMs);
    const stats = persist ? persistStream(inst, new Date(obs.tsMs || tsMs).toISOString()) : inst.getStats();
    return { ok: true, observation: obs, stats };
  }

  function recordBatch(observations = [], { streamKey = defaultStreamKey, tsMs = Date.now() } = {}) {
    const inst = loadStream(streamKey);
    const list = Array.isArray(observations) ? observations : [];
    let count = 0;
    for (const item of list) {
      inst.pushObservation(item, tsMs);
      count += 1;
    }
    const stats = persistStream(inst, new Date(tsMs).toISOString());
    return { ok: true, recorded: count, stats };
  }

  function mergeSnapshot(remoteSnapshot, { streamKey = defaultStreamKey } = {}) {
    const cleanKey = String(remoteSnapshot?.streamKey || streamKey || defaultStreamKey).trim().slice(0, 120);
    const local = loadStream(cleanKey);
    const remote = hydrateAeroSketch({ ...remoteSnapshot, streamKey: cleanKey });
    const merged = mergeDistributedAeroSketches(local, remote);
    streams.set(cleanKey, merged);
    const stats = persistStream(merged, new Date().toISOString());
    return { ok: true, streamKey: cleanKey, stats };
  }

  function query({
    streamKey = defaultStreamKey,
    fromMs = null,
    toMs = null,
    windowMs = null,
    comparePrevMs = null,
    nowMs = Date.now(),
  } = {}) {
    const inst = loadStream(streamKey);
    let summary;
    if (windowMs !== null && windowMs !== undefined && Number(windowMs) > 0) {
      summary = inst.querySlidingWindow(Number(windowMs), nowMs);
    } else if (fromMs !== null || toMs !== null) {
      summary = inst.queryWindow(fromMs ?? 0, toMs ?? Infinity);
    } else {
      summary = inst.queryWindow(0, Infinity);
    }

    let comparison = null;
    const prevSpan = Number(comparePrevMs || 0);
    if (prevSpan > 0) {
      const curFrom = summary.empty ? nowMs - prevSpan : summary.fromMs;
      const curTo = summary.empty ? nowMs : summary.toMs;
      comparison = inst.compareWindows(
        { fromMs: curFrom - prevSpan, toMs: curFrom - 1 },
        { fromMs: curFrom, toMs: curTo }
      );
    }

    return {
      ok: true,
      stats: inst.getStats(),
      summary,
      ...(comparison ? { comparison } : {}),
    };
  }

  function listStreams() {
    ensureTable();
    const rows = sql.all('SELECT stream_key, dim, total_samples, min_ts_ms, max_ts_ms, updated_at FROM aerosketch_streams ORDER BY updated_at DESC');
    return rows.map(r => ({
      streamKey: String(r.stream_key || ''),
      dim: Number(r.dim || AEROSKETCH_DIM),
      totalSamples: Number(r.total_samples || 0),
      minTsMs: Number(r.min_ts_ms || 0),
      maxTsMs: Number(r.max_ts_ms || 0),
      updatedAt: String(r.updated_at || ''),
    }));
  }

  function resetMemoryCache() {
    tableReady = false;
    streams.clear();
  }

  return {
    ensureTable,
    loadStream,
    record,
    recordBatch,
    mergeSnapshot,
    query,
    listStreams,
    exportStreamSnapshot(streamKey = defaultStreamKey) {
      return serializeAeroSketch(loadStream(streamKey));
    },
    resetMemoryCache,
  };
}
