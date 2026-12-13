/**
 * qbat-core.mjs
 *
 * Query-Based Budget Autotuning (QBAT) pure library for clustering-based
 * vector search pruning and adaptive LLM context window budgeting.
 *
 * Implements:
 * 1. Query hardness feature extraction:
 *    - D_1(q): top-1 closest centroid distance normalized by mean centroid distance
 *    - sigma(q): rank-trimmed standard deviation across [p20, p80] sorted centroids
 *    - Edge-case handling when sigma(q) -> 0 (equidistant multi-cluster ambiguity)
 * 2. AlphaEvolve-style zero-latency heuristic predictor:
 *    B_hat(q) = a + b * (D_1(q) / sigma(q))^c
 * 3. Role-aware dual-mode policy resolution ("auto" | "performance" | "consistency")
 * 4. Algorithm 1 Dynamic Programming (Performance mode) & per-query threshold
 *    solver (Consistency mode) + (a, b, c) sample curve fitter + drift monitor
 */

export const QBAT_MODES = ["auto", "performance", "consistency"];
export const QBAT_DEFAULT_TARGET_RECALL = 0.95;

export const DEFAULT_QBAT_CONFIG = Object.freeze({
  enabled: true,
  mode: "auto",
  targetRecall: 0.95,
  pLow: 0.2,
  pHigh: 0.8,
  initialCandidateN: 12,
  driftThreshold: 0.15,
  profiles: {
    performance: {
      a: 1.5,
      b: 0.75,
      c: 0.95,
      minBudget: 2,
      maxBudget: 10,
    },
    consistency: {
      a: 2.2,
      b: 1.05,
      c: 1.0,
      minBudget: 3,
      maxBudget: 12,
    },
  },
  calibratedAt: null,
  sampleCount: 0,
  baselineComparison: null,
  driftBaseline: null,
});

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeProfile(raw, fallback) {
  const src = raw && typeof raw === "object" ? raw : {};
  const minBudget = Math.max(1, Math.round(clampNum(src.minBudget, 1, 20, fallback.minBudget)));
  const maxBudget = Math.max(minBudget, Math.round(clampNum(src.maxBudget, minBudget, 32, fallback.maxBudget)));
  return {
    a: clampNum(src.a, 0, 25, fallback.a),
    b: clampNum(src.b, 0, 50, fallback.b),
    c: clampNum(src.c, 0.25, 3.5, fallback.c),
    minBudget,
    maxBudget,
  };
}

export function normalizeQbatConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const modeRaw = String(src.mode || DEFAULT_QBAT_CONFIG.mode).trim().toLowerCase();
  const mode = QBAT_MODES.includes(modeRaw) ? modeRaw : "auto";
  const targetRecall = clampNum(src.targetRecall, 0.75, 0.99, QBAT_DEFAULT_TARGET_RECALL);
  const pLow = clampNum(src.pLow, 0.05, 0.45, DEFAULT_QBAT_CONFIG.pLow);
  const pHigh = clampNum(src.pHigh, Math.max(pLow + 0.15, 0.55), 0.95, DEFAULT_QBAT_CONFIG.pHigh);
  const initialCandidateN = Math.round(clampNum(src.initialCandidateN, 4, 256, DEFAULT_QBAT_CONFIG.initialCandidateN));
  const driftThreshold = clampNum(src.driftThreshold, 0.05, 0.6, DEFAULT_QBAT_CONFIG.driftThreshold);

  const rawProfiles = src.profiles && typeof src.profiles === "object" ? src.profiles : {};
  const profiles = {
    performance: normalizeProfile(rawProfiles.performance, DEFAULT_QBAT_CONFIG.profiles.performance),
    consistency: normalizeProfile(rawProfiles.consistency, DEFAULT_QBAT_CONFIG.profiles.consistency),
  };

  const baselineComparison = src.baselineComparison && typeof src.baselineComparison === "object"
    ? { ...src.baselineComparison }
    : null;
  const driftBaseline = src.driftBaseline && typeof src.driftBaseline === "object"
    ? {
        meanAmbiguity: clampNum(src.driftBaseline.meanAmbiguity, 0, 100, 1.0),
        stdAmbiguity: clampNum(src.driftBaseline.stdAmbiguity, 0, 100, 0.25),
        sampleCount: Math.max(0, Math.round(Number(src.driftBaseline.sampleCount || 0))),
      }
    : null;

  return {
    enabled: src.enabled !== false,
    mode,
    targetRecall,
    pLow,
    pHigh,
    initialCandidateN,
    driftThreshold,
    profiles,
    calibratedAt: src.calibratedAt ? String(src.calibratedAt) : null,
    sampleCount: Math.max(0, Math.round(Number(src.sampleCount || 0))),
    baselineComparison,
    driftBaseline,
  };
}

/**
 * Resolve effective QBAT mode per role when configured as "auto",
 * or honor explicit manual overrides ("performance" | "consistency").
 */
export function resolveQbatPolicyForRole(rawConfig = DEFAULT_QBAT_CONFIG, role = "search") {
  const cfg = normalizeQbatConfig(rawConfig);
  const normRole = String(role || "search").trim().toLowerCase();
  const isSideOrFilter = normRole === "side" || normRole === "btw" || normRole === "filter";

  let modeUsed = cfg.mode;
  if (cfg.mode === "auto") {
    modeUsed = isSideOrFilter ? "performance" : "consistency";
  }

  const profile = modeUsed === "performance" ? cfg.profiles.performance : cfg.profiles.consistency;
  return {
    enabled: cfg.enabled,
    modeConfigured: cfg.mode,
    modeUsed,
    role: normRole,
    targetRecall: cfg.targetRecall,
    pLow: cfg.pLow,
    pHigh: cfg.pHigh,
    profile,
    isSideOrFilter,
  };
}

/**
 * Extract QBAT query-hardness geometric features from centroid similarities or distances.
 * Supports:
 * - similarities: cosine/FDE similarity array (converted via d = max(0, 1 - sim))
 * - distances: explicit non-negative centroid distance array
 * - lexicalScores: offline fallback when query embeddings are unavailable
 */
export function extractQueryHardnessFeatures({
  distances = null,
  similarities = null,
  lexicalScores = null,
  pLow = 0.2,
  pHigh = 0.8,
  initialCandidateN = 0,
} = {}) {
  let rawDists = [];
  let source = "none";

  if (Array.isArray(distances) && distances.length > 0) {
    rawDists = distances
      .map(Number)
      .filter(Number.isFinite)
      .map(d => Math.max(0, d));
    if (rawDists.length > 0) source = "centroid_distances";
  } else if (Array.isArray(similarities) && similarities.length > 0) {
    rawDists = similarities
      .map(Number)
      .filter(Number.isFinite)
      .map(sim => Math.max(0, 1 - sim));
    if (rawDists.length > 0) source = "fde_centroids";
  } else if (Array.isArray(lexicalScores) && lexicalScores.length > 0) {
    const cleanLex = lexicalScores.map(Number).filter(Number.isFinite).map(v => Math.max(0, v));
    const maxLex = cleanLex.length ? Math.max(...cleanLex) : 0;
    if (maxLex > 0) {
      rawDists = cleanLex.map(s => Math.max(0.05, 1 - 0.85 * (s / maxLex)));
      source = "lexical_scores";
    }
  }

  if (!rawDists.length) {
    return {
      valid: false,
      source: "none",
      candidateCount: 0,
      d1Raw: 0,
      meanDist: 0,
      d1Norm: 1,
      sigmaTrimmed: 0,
      sigmaFull: 0,
      ambiguityRatio: 1,
      sigmaNearZero: false,
      rankLow: 0,
      rankHigh: 0,
    };
  }

  const sortedAll = [...rawDists].sort((a, b) => a - b);
  const capN = initialCandidateN > 0 ? Math.min(sortedAll.length, Math.max(2, Math.round(initialCandidateN))) : sortedAll.length;
  const sorted = sortedAll.slice(0, capN);
  const n = sorted.length;

  const d1Raw = sorted[0];
  let sumAll = 0;
  for (let i = 0; i < n; i++) sumAll += sorted[i];
  const meanDist = sumAll / n;
  const d1Norm = meanDist > 1e-9 ? d1Raw / meanDist : 0;

  let varFull = 0;
  for (let i = 0; i < n; i++) {
    const diff = sorted[i] - meanDist;
    varFull += diff * diff;
  }
  const sigmaFull = Math.sqrt(varFull / n);

  // Rank-trimmed subset corresponding to [pLow, pHigh] (default [p20, p80])
  const lowPct = clampNum(pLow, 0.0, 0.45, 0.2);
  const highPct = clampNum(pHigh, Math.max(lowPct + 0.1, 0.55), 0.99, 0.8);
  let rankLow = Math.floor((n - 1) * lowPct);
  let rankHigh = Math.ceil((n - 1) * highPct);
  if (rankHigh <= rankLow && n >= 2) {
    rankLow = 0;
    rankHigh = n - 1;
  }
  const subset = sorted.slice(rankLow, rankHigh + 1);
  const m = subset.length;
  let subSum = 0;
  for (let i = 0; i < m; i++) subSum += subset[i];
  const subMean = m > 0 ? subSum / m : 0;
  let subVar = 0;
  for (let i = 0; i < m; i++) {
    const diff = subset[i] - subMean;
    subVar += diff * diff;
  }
  const sigmaTrimmed = m > 1 ? Math.sqrt(subVar / m) : sigmaFull;

  // Normalized dispersion ensures scale invariance across embedding & lexical scales
  const effectiveSigma = meanDist > 1e-9 ? sigmaTrimmed / meanDist : sigmaTrimmed;
  const sigmaNearZero = n >= 2 && effectiveSigma <= 1e-5;
  const ambiguityRatio = sigmaNearZero
    ? 999
    : d1Norm / Math.max(effectiveSigma, 1e-5);

  return {
    valid: true,
    source,
    candidateCount: n,
    d1Raw: Number(d1Raw.toFixed(6)),
    meanDist: Number(meanDist.toFixed(6)),
    d1Norm: Number(d1Norm.toFixed(6)),
    sigmaTrimmed: Number(effectiveSigma.toFixed(6)),
    sigmaFull: Number((meanDist > 1e-9 ? sigmaFull / meanDist : sigmaFull).toFixed(6)),
    ambiguityRatio: Number(Math.min(999, ambiguityRatio).toFixed(6)),
    sigmaNearZero,
    rankLow,
    rankHigh,
  };
}

/**
 * Predict query budget via QBAT(HR):
 * B_hat(q) = a + b * (D_1(q) / sigma(q))^c
 */
export function predictQbatBudget(features = {}, policyOrProfile = DEFAULT_QBAT_CONFIG.profiles.consistency) {
  const prof = policyOrProfile?.profile || policyOrProfile || DEFAULT_QBAT_CONFIG.profiles.consistency;
  const minBudget = Math.max(1, Math.round(Number(prof.minBudget ?? 2)));
  const maxBudget = Math.max(minBudget, Math.round(Number(prof.maxBudget ?? 12)));
  const a = Number(prof.a ?? 2.5);
  const b = Number(prof.b ?? 3.5);
  const c = Number(prof.c ?? 1.4);

  if (!features?.valid) {
    const midBudget = Math.round((minBudget + maxBudget) / 2);
    return {
      rawPredicted: midBudget,
      predictedBudget: midBudget,
      minBudget,
      maxBudget,
      hardnessScore: 0.5,
      clampedToMax: false,
    };
  }

  if (features.sigmaNearZero || !Number.isFinite(features.ambiguityRatio) || features.ambiguityRatio >= 999) {
    return {
      rawPredicted: maxBudget,
      predictedBudget: maxBudget,
      minBudget,
      maxBudget,
      hardnessScore: 1,
      clampedToMax: true,
    };
  }

  const ratio = Math.max(0, Number(features.ambiguityRatio || 0));
  const rawPredicted = a + b * Math.pow(ratio, c);
  const predictedBudget = Math.max(minBudget, Math.min(maxBudget, Math.round(rawPredicted)));
  const span = Math.max(1, maxBudget - minBudget);
  const hardnessScore = clampNum((rawPredicted - minBudget) / span, 0, 1, 0.5);

  return {
    rawPredicted: Number(rawPredicted.toFixed(3)),
    predictedBudget,
    minBudget,
    maxBudget,
    hardnessScore: Number(hardnessScore.toFixed(4)),
    clampedToMax: rawPredicted >= maxBudget,
  };
}

/**
 * Translate QBAT hardness + resolved role policy into concrete parameters for
 * both Stage-1/Stage-2 vector search AND LLM grounded context budgeting.
 */
export function allocateSearchAndContextBudgets({
  features = {},
  config = DEFAULT_QBAT_CONFIG,
  role = "search",
  baseSearchParams = {},
  baseContextParams = {},
} = {}) {
  const policy = resolveQbatPolicyForRole(config, role);
  const pred = predictQbatBudget(features, policy);
  const h = pred.hardnessScore;
  const isPerf = policy.modeUsed === "performance";
  const isSide = policy.role === "side" || policy.role === "btw";

  // 1. Vector Search Pruning & Refinement Budgets
  const baseMinTopics = Math.max(1, Number(baseSearchParams.minTopics ?? 5));
  const baseMaxTopics = Math.max(baseMinTopics, Number(baseSearchParams.maxTopics ?? 12));
  const baseHopTopics = Math.max(0, Number(baseSearchParams.maxHopTopics ?? 3));
  const baseHopGeneral = Math.max(0, Number(baseSearchParams.maxHopGeneral ?? 2));
  const baseRefinements = Math.max(40, Number(baseSearchParams.maxRefinements ?? 240));
  const baseTopK = Math.max(8, Number(baseSearchParams.topKCutoff ?? 24));

  const topicBudget = features.valid
    ? pred.predictedBudget
    : Math.max(baseMinTopics, Math.min(baseMaxTopics, pred.predictedBudget));

  const effMinTopics = features.valid
    ? Math.max(isPerf ? 2 : 3, Math.min(topicBudget, isPerf ? Math.round(2 + h * 3) : Math.round(3 + h * 4)))
    : baseMinTopics;
  const effMaxTopics = features.valid
    ? Math.max(effMinTopics, Math.min(Math.max(baseMaxTopics, pred.maxBudget), topicBudget))
    : baseMaxTopics;

  const effHopTopics = features.valid
    ? (baseHopTopics === 0 ? 0 : Math.max(1, Math.min(baseHopTopics + (isPerf ? 0 : 1), Math.round((isPerf ? 1 : 1.3) + h * (baseHopTopics - 0.5)))))
    : baseHopTopics;
  const effHopGeneral = features.valid
    ? (baseHopGeneral === 0 ? 0 : Math.max(1, Math.min(baseHopGeneral, Math.round(1 + h * (baseHopGeneral - 1)))))
    : baseHopGeneral;

  // SiftMax refinements scale from lean 0.55x on easy queries up to 1.25x on boundary queries in Consistency mode
  const refScale = features.valid
    ? (isPerf ? 0.52 + h * 0.55 : 0.68 + h * 0.62)
    : 1;
  const effMaxRefinements = Math.max(48, Math.round(baseRefinements * refScale));
  const effTopKCutoff = Math.max(8, Math.round(baseTopK * (features.valid ? (0.65 + h * 0.5) : 1)));

  // Easy queries prune sharper (higher minCutFactor); ambiguous boundary queries keep a wider tail
  const minCutFactor = features.valid
    ? Number(clampNum((isPerf ? 0.62 : 0.54) - h * 0.24, 0.26, 0.68, 0.48).toFixed(3))
    : 0.52;

  // 2. LLM Context Window Budgeting
  const baseMaxPacks = Math.max(1, Number(baseContextParams.maxRetrievedPacks ?? 4));
  const basePerDoc = Math.max(1200, Number(baseContextParams.perDocChars ?? 3200));
  const baseRollup = Math.max(2000, Number(baseContextParams.perTopicRollupChars ?? 5200));
  const baseMaxChars = Math.max(8000, Number(baseContextParams.maxChars ?? 24000));

  let packFloor = isSide ? 2 : isPerf ? 2 : 3;
  let packCeil = isSide ? 4 : isPerf ? 5 : 6;
  if (packCeil < baseMaxPacks && !isSide) packCeil = Math.min(6, baseMaxPacks + 1);
  const maxRetrievedPacks = features.valid
    ? Math.max(packFloor, Math.min(packCeil, Math.round(packFloor + h * (packCeil - packFloor))))
    : baseMaxPacks;

  const docScale = features.valid
    ? (isSide ? 0.78 + h * 0.34 : isPerf ? 0.76 + h * 0.44 : 0.88 + h * 0.48)
    : 1;
  const perDocChars = Math.max(1800, Math.min(5600, Math.round(basePerDoc * docScale)));
  const perTopicRollupChars = Math.max(3000, Math.min(8400, Math.round(baseRollup * docScale)));
  const totalScale = features.valid ? (isSide ? 0.85 + h * 0.25 : 0.84 + h * 0.36) : 1;
  const maxChars = Math.max(9000, Math.min(42000, Math.round(baseMaxChars * totalScale)));
  const minRelativeScore = features.valid
    ? Number(clampNum((isPerf ? 0.44 : 0.34) - h * 0.2, 0.12, 0.48, 0.28).toFixed(3))
    : clampNum(baseContextParams.minRelativeScore, 0, 0.85, 0.28);

  const tierLabel = !features.valid
    ? (isSide ? "side_compact" : "adaptive")
    : h < 0.34
      ? "qbat_lean"
      : h < 0.68
        ? "qbat_balanced"
        : "qbat_expanded";

  return {
    policy,
    features,
    prediction: pred,
    tierLabel,
    searchBudget: {
      minTopics: effMinTopics,
      maxTopics: effMaxTopics,
      maxHopTopics: effHopTopics,
      maxHopGeneral: effHopGeneral,
      maxRefinements: effMaxRefinements,
      topKCutoff: effTopKCutoff,
      minCutFactor,
    },
    contextBudget: {
      maxRetrievedPacks,
      perDocChars,
      perTopicRollupChars,
      maxChars,
      minRelativeScore,
    },
  };
}

/**
 * Algorithm 1 (QBAT Section 4.1): Dynamic Programming Optimal Target Budget
 * Selection for Performance Mode.
 *
 * Given RecallTbl[qid][levelIdx] (achieved recall for query qid at discrete
 * budget budgetLevels[levelIdx]) and target average recall `targetRecall`,
 * finds the minimum total search budget across all queries achieving
 * average recall >= targetRecall.
 */
export function solvePerformanceDpBudgets(recallTbl = [], targetRecall = 0.95, budgetLevels = null) {
  const numQ = Array.isArray(recallTbl) ? recallTbl.length : 0;
  if (numQ === 0) {
    return {
      finalBudgets: [],
      optTotalBudget: 0,
      achievedAvgRecall: 0,
      feasible: true,
    };
  }

  const numLevels = Math.max(1, Array.isArray(recallTbl[0]) ? recallTbl[0].length : 0);
  const levels = Array.isArray(budgetLevels) && budgetLevels.length === numLevels
    ? budgetLevels.map(v => Math.max(1, Math.round(Number(v))))
    : Array.from({ length: numLevels }, (_, i) => i + 1);

  const maxStep = Math.max(...levels);
  const maxTotal = numQ * maxStep;
  const NEG_INF = -1e12;

  let prevDp = new Float64Array(maxTotal + 1).fill(NEG_INF);
  prevDp[0] = 0;

  // Store chosen level index per (queryIdx, totalBudget) for backtracking
  const trace = Array.from({ length: numQ }, () => new Int16Array(maxTotal + 1).fill(-1));

  for (let i = 0; i < numQ; i++) {
    const row = Array.isArray(recallTbl[i]) ? recallTbl[i] : [];
    const curDp = new Float64Array(maxTotal + 1).fill(NEG_INF);
    for (let j = 0; j <= maxTotal; j++) {
      let bestVal = NEG_INF;
      let bestLevelIdx = -1;
      for (let lIdx = 0; lIdx < levels.length; lIdx++) {
        const kCost = levels[lIdx];
        if (j < kCost) continue;
        const prevVal = prevDp[j - kCost];
        if (prevVal <= NEG_INF / 2) continue;
        const rec = clampNum(row[lIdx], 0, 1, 0);
        const cand = prevVal + rec;
        if (cand > bestVal + 1e-12) {
          bestVal = cand;
          bestLevelIdx = lIdx;
        }
      }
      curDp[j] = bestVal;
      trace[i][j] = bestLevelIdx;
    }
    prevDp = curDp;
  }

  const requiredSum = targetRecall * numQ - 1e-9;
  let optJ = -1;
  for (let j = 0; j <= maxTotal; j++) {
    if (prevDp[j] >= requiredSum) {
      optJ = j;
      break;
    }
  }

  let feasible = true;
  if (optJ === -1) {
    feasible = false;
    let bestJ = 0;
    let bestSum = NEG_INF;
    for (let j = 0; j <= maxTotal; j++) {
      if (prevDp[j] > bestSum) {
        bestSum = prevDp[j];
        bestJ = j;
      }
    }
    optJ = bestJ;
  }

  const finalBudgets = new Array(numQ);
  let curBudget = optJ;
  for (let i = numQ - 1; i >= 0; i--) {
    const lIdx = trace[i][curBudget];
    const chosenCost = lIdx >= 0 ? levels[lIdx] : levels[levels.length - 1];
    finalBudgets[i] = chosenCost;
    curBudget = Math.max(0, curBudget - chosenCost);
  }

  const achievedAvgRecall = optJ >= 0 && prevDp[optJ] > NEG_INF / 2 ? prevDp[optJ] / numQ : 0;
  return {
    finalBudgets,
    optTotalBudget: optJ,
    achievedAvgRecall: Number(achievedAvgRecall.toFixed(4)),
    feasible,
  };
}

/**
 * Consistency Mode Target Solver (QBAT Section 4.1):
 * Finds the minimum per-query budget reaching targetRecall.
 */
export function solveConsistencyMinBudgets(recallTbl = [], targetRecall = 0.95, budgetLevels = null) {
  const numQ = Array.isArray(recallTbl) ? recallTbl.length : 0;
  if (!numQ) return [];
  const numLevels = Math.max(1, Array.isArray(recallTbl[0]) ? recallTbl[0].length : 0);
  const levels = Array.isArray(budgetLevels) && budgetLevels.length === numLevels
    ? budgetLevels.map(v => Math.max(1, Math.round(Number(v))))
    : Array.from({ length: numLevels }, (_, i) => i + 1);

  return recallTbl.map(row => {
    const arr = Array.isArray(row) ? row : [];
    for (let lIdx = 0; lIdx < levels.length; lIdx++) {
      if (Number(arr[lIdx] || 0) >= targetRecall - 1e-9) {
        return levels[lIdx];
      }
    }
    return levels[levels.length - 1];
  });
}

/**
 * Fit AlphaEvolve-form heuristic parameters (a, b, c) for
 * B_hat(q) = a + b * (D_1(q) / sigma(q))^c
 * using exponent grid search + non-negative ordinary least squares.
 */
export function fitQbatHeuristicFromSamples(
  samples = [],
  targetBudgets = [],
  { minBudget = 2, maxBudget = 12, quantileBias = 0 } = {}
) {
  const pairs = [];
  for (let i = 0; i < samples.length && i < targetBudgets.length; i++) {
    const s = samples[i];
    const ratio = Number(s?.features?.ambiguityRatio ?? s?.ambiguityRatio);
    const y = Number(targetBudgets[i]);
    if (Number.isFinite(ratio) && ratio < 900 && Number.isFinite(y)) {
      pairs.push({ ratio: Math.max(0.05, ratio), y: clampNum(y + quantileBias, minBudget, maxBudget, minBudget) });
    }
  }

  if (pairs.length < 2) {
    const avg = pairs.length === 1 ? pairs[0].y : (minBudget + maxBudget) / 2;
    return {
      a: Number(clampNum(avg * 0.5, 0, maxBudget, minBudget).toFixed(3)),
      b: Number(clampNum(avg * 0.5, 0.2, 20, 2.5).toFixed(3)),
      c: 1.35,
      minBudget,
      maxBudget,
      rmse: 0,
    };
  }

  let best = null;
  const n = pairs.length;
  for (let c = 0.4; c <= 2.45; c += 0.05) {
    const cRound = Number(c.toFixed(2));
    let sumX = 0;
    let sumY = 0;
    const xs = new Array(n);
    for (let i = 0; i < n; i++) {
      const x = Math.pow(pairs[i].ratio, cRound);
      xs[i] = x;
      sumX += x;
      sumY += pairs[i].y;
    }
    const meanX = sumX / n;
    const meanY = sumY / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - meanX;
      num += dx * (pairs[i].y - meanY);
      den += dx * dx;
    }
    let b = den > 1e-9 ? num / den : 0;
    if (b < 0.04) b = 0.04;
    let a = meanY - b * meanX;
    if (a < 0.5) {
      a = 0.5;
      b = sumX > 1e-9 ? Math.max(0.04, (sumY - n * a) / sumX) : b;
    }

    let sse = 0;
    for (let i = 0; i < n; i++) {
      const pred = clampNum(a + b * xs[i], minBudget, maxBudget, minBudget);
      const err = pred - pairs[i].y;
      sse += err * err;
    }
    const rmse = Math.sqrt(sse / n);
    if (!best || rmse < best.rmse - 1e-6) {
      best = {
        a: Number(a.toFixed(3)),
        b: Number(b.toFixed(3)),
        c: cRound,
        minBudget,
        maxBudget,
        rmse: Number(rmse.toFixed(4)),
      };
    }
  }

  return best;
}

function lookupRecallAtBudget(row = [], budgetLevels = [], budgetVal = 1) {
  let chosenIdx = 0;
  for (let i = 0; i < budgetLevels.length; i++) {
    if (budgetLevels[i] <= budgetVal) chosenIdx = i;
    else break;
  }
  return clampNum(row[chosenIdx], 0, 1, 0);
}

/**
 * End-to-end offline/sample QBAT calibrator comparing:
 * - StaticPerf vs QBAT(HR) Performance mode (via Algorithm 1 DP)
 * - StaticConst vs QBAT(HR) Consistency mode (via per-query recall threshold)
 */
export function runQbatCalibration({
  samples = [],
  budgetLevels = [2, 3, 4, 5, 6, 7, 8, 10, 12],
  targetRecall = 0.95,
} = {}) {
  const cleanLevels = [...new Set((Array.isArray(budgetLevels) ? budgetLevels : [2, 4, 6, 8, 10, 12]).map(v => Math.max(1, Math.round(Number(v)))))]
    .sort((a, b) => a - b);
  const validSamples = (Array.isArray(samples) ? samples : []).filter(
    s => s && Array.isArray(s.recallByLevel) && s.recallByLevel.length === cleanLevels.length
  );

  if (!validSamples.length || !cleanLevels.length) {
    return {
      ok: false,
      error: "Calibration requires at least one profiled query sample with recall levels.",
    };
  }

  const recallTbl = validSamples.map(s => s.recallByLevel);
  const numQ = validSamples.length;
  const minBudget = cleanLevels[0];
  const maxBudget = cleanLevels[cleanLevels.length - 1];

  // Static baselines
  let staticPerfBudget = maxBudget;
  let staticPerfRecall = 0;
  for (let lIdx = 0; lIdx < cleanLevels.length; lIdx++) {
    const avg = recallTbl.reduce((acc, row) => acc + Number(row[lIdx] || 0), 0) / numQ;
    if (avg >= targetRecall - 1e-9 || lIdx === cleanLevels.length - 1) {
      staticPerfBudget = cleanLevels[lIdx];
      staticPerfRecall = avg;
      break;
    }
  }

  let staticConstBudget = maxBudget;
  let staticConstMae = Infinity;
  let staticConstRecall = 0;
  for (let lIdx = 0; lIdx < cleanLevels.length; lIdx++) {
    let maeSum = 0;
    let recSum = 0;
    for (let i = 0; i < numQ; i++) {
      const r = Number(recallTbl[i][lIdx] || 0);
      maeSum += Math.abs(r - targetRecall);
      recSum += r;
    }
    const mae = maeSum / numQ;
    if (mae < staticConstMae - 1e-9) {
      staticConstMae = mae;
      staticConstBudget = cleanLevels[lIdx];
      staticConstRecall = recSum / numQ;
    }
  }

  // Optimal ground-truth budgets
  const dpOut = solvePerformanceDpBudgets(recallTbl, targetRecall, cleanLevels);
  const constTargets = solveConsistencyMinBudgets(recallTbl, targetRecall, cleanLevels);

  const perfProfile = fitQbatHeuristicFromSamples(validSamples, dpOut.finalBudgets, {
    minBudget,
    maxBudget,
    quantileBias: 0,
  });
  const constProfile = fitQbatHeuristicFromSamples(validSamples, constTargets, {
    minBudget,
    maxBudget,
    quantileBias: 0.05,
  });

  // Evaluate fitted heuristic models against the sample set
  let qbatPerfTotal = 0;
  let qbatPerfRecSum = 0;
  let qbatConstTotal = 0;
  let qbatConstRecSum = 0;
  let qbatConstMaeSum = 0;

  const ambiguityValues = [];
  for (let i = 0; i < numQ; i++) {
    const feat = validSamples[i].features;
    if (feat?.valid && Number.isFinite(feat.ambiguityRatio) && feat.ambiguityRatio < 900) {
      ambiguityValues.push(feat.ambiguityRatio);
    }
    const pBudget = predictQbatBudget(feat, perfProfile).predictedBudget;
    const cBudget = predictQbatBudget(feat, constProfile).predictedBudget;
    const pRec = lookupRecallAtBudget(recallTbl[i], cleanLevels, pBudget);
    const cRec = lookupRecallAtBudget(recallTbl[i], cleanLevels, cBudget);

    qbatPerfTotal += pBudget;
    qbatPerfRecSum += pRec;
    qbatConstTotal += cBudget;
    qbatConstRecSum += cRec;
    qbatConstMaeSum += Math.abs(cRec - targetRecall);
  }

  const staticPerfTotal = staticPerfBudget * numQ;
  const staticConstTotal = staticConstBudget * numQ;
  const qbatPerfMeanBudget = qbatPerfTotal / numQ;
  const qbatConstMeanBudget = qbatConstTotal / numQ;
  const qbatConstMae = qbatConstMaeSum / numQ;

  const perfBudgetReductionPct = staticPerfTotal > 0
    ? Number((((staticPerfTotal - qbatPerfTotal) / staticPerfTotal) * 100).toFixed(1))
    : 0;
  const constBudgetReductionPct = staticConstTotal > 0
    ? Number((((staticConstTotal - qbatConstTotal) / staticConstTotal) * 100).toFixed(1))
    : 0;
  const constMaeReductionPct = staticConstMae > 1e-6
    ? Number((((staticConstMae - qbatConstMae) / staticConstMae) * 100).toFixed(1))
    : 0;

  const meanAmb = ambiguityValues.length
    ? ambiguityValues.reduce((a, b) => a + b, 0) / ambiguityValues.length
    : 1.0;
  const stdAmb = ambiguityValues.length > 1
    ? Math.sqrt(ambiguityValues.reduce((a, v) => a + (v - meanAmb) * (v - meanAmb), 0) / ambiguityValues.length)
    : 0.25;

  return {
    ok: true,
    calibratedAt: new Date().toISOString(),
    sampleCount: numQ,
    targetRecall,
    budgetLevels: cleanLevels,
    profiles: {
      performance: {
        a: perfProfile.a,
        b: perfProfile.b,
        c: perfProfile.c,
        minBudget: perfProfile.minBudget,
        maxBudget: perfProfile.maxBudget,
      },
      consistency: {
        a: constProfile.a,
        b: constProfile.b,
        c: constProfile.c,
        minBudget: constProfile.minBudget,
        maxBudget: constProfile.maxBudget,
      },
    },
    baselineComparison: {
      staticPerfBudget,
      staticPerfAvgRecall: Number(staticPerfRecall.toFixed(4)),
      qbatPerfMeanBudget: Number(qbatPerfMeanBudget.toFixed(2)),
      qbatPerfAvgRecall: Number((qbatPerfRecSum / numQ).toFixed(4)),
      perfBudgetReductionPct,
      dpOptimalMeanBudget: Number((dpOut.optTotalBudget / numQ).toFixed(2)),
      staticConstBudget,
      staticConstAvgRecall: Number(staticConstRecall.toFixed(4)),
      staticConstMae: Number(staticConstMae.toFixed(4)),
      qbatConstMeanBudget: Number(qbatConstMeanBudget.toFixed(2)),
      qbatConstAvgRecall: Number((qbatConstRecSum / numQ).toFixed(4)),
      qbatConstMae: Number(qbatConstMae.toFixed(4)),
      constBudgetReductionPct,
      constMaeReductionPct,
    },
    driftBaseline: {
      meanAmbiguity: Number(meanAmb.toFixed(4)),
      stdAmbiguity: Number(stdAmb.toFixed(4)),
      sampleCount: numQ,
    },
  };
}

/**
 * Generate a representative calibration sample workload (easy single-cluster,
 * moderate, and multi-centroid boundary queries) grounded in live FDE or topic
 * counts when present.
 */
export function buildCalibrationSampleWorkload({
  topicCount = 12,
  sampleSize = 48,
  budgetLevels = [2, 3, 4, 5, 6, 7, 8, 10, 12],
} = {}) {
  const nCentroids = Math.max(6, Math.min(24, Number(topicCount || 12)));
  const count = Math.max(12, Math.min(120, Math.round(Number(sampleSize || 48))));
  const cleanLevels = [...budgetLevels].sort((a, b) => a - b);
  const samples = [];

  for (let i = 0; i < count; i++) {
    // Realistic right-skewed query difficulty mixture (BigANN/Cohere pattern: ~60% easy, ~25% med, ~15% hard)
    const u = (i + 0.5) / count;
    const difficulty = u < 0.58
      ? 0.12 + (u / 0.58) * 0.25
      : u < 0.84
        ? 0.42 + ((u - 0.58) / 0.26) * 0.28
        : 0.74 + ((u - 0.84) / 0.16) * 0.24;

    const distances = [];
    for (let cIdx = 0; cIdx < nCentroids; cIdx++) {
      if (difficulty < 0.4) {
        // Easy centered query: small top-1 distance, large spread among remaining clusters
        distances.push(cIdx === 0 ? 0.12 + difficulty * 0.12 : 0.42 + (cIdx / nCentroids) * 0.44);
      } else if (difficulty < 0.72) {
        distances.push(cIdx < 2 ? 0.28 + cIdx * 0.06 : 0.42 + (cIdx / nCentroids) * 0.28);
      } else {
        // Hard boundary query: larger top-1 distance, low standard deviation across adjacent centroids
        distances.push(0.45 + (cIdx / nCentroids) * 0.14);
      }
    }

    const features = extractQueryHardnessFeatures({ distances });
    // Required leaves scales smoothly within [minBudget..maxBudget] with cluster ambiguity
    const span = Math.max(1, cleanLevels[cleanLevels.length - 1] - cleanLevels[0]);
    const idealRequired = Math.min(
      cleanLevels[cleanLevels.length - 1],
      Math.max(cleanLevels[0], 1.2 + Math.pow(Math.max(0.25, features.ambiguityRatio), 0.78) * (span * 0.13))
    );
    const recallByLevel = cleanLevels.map(k => {
      if (k >= idealRequired) {
        const extra = k - idealRequired;
        return Number(Math.min(1, 0.952 + 0.048 * (1 - Math.exp(-extra * 0.75))).toFixed(4));
      }
      const ratio = Math.max(0.1, k / Math.max(1, idealRequired));
      return Number(Math.min(0.942, 0.52 + 0.42 * Math.pow(ratio, 0.85)).toFixed(4));
    });

    samples.push({
      id: `cal-q-${i + 1}`,
      difficulty: Number(difficulty.toFixed(3)),
      features,
      recallByLevel,
    });
  }

  return { samples, budgetLevels: cleanLevels };
}

/**
 * Evaluate incremental query distribution drift against the calibrated baseline.
 * Signals recalibration when mean query ambiguity shifts beyond `threshold`.
 */
export function evaluateQbatDrift(recentSnapshots = [], driftBaseline = null, threshold = 0.15) {
  const valid = (Array.isArray(recentSnapshots) ? recentSnapshots : [])
    .map(s => Number(s?.features?.ambiguityRatio ?? s?.ambiguityRatio))
    .filter(v => Number.isFinite(v) && v < 900);

  if (!driftBaseline || !Number.isFinite(Number(driftBaseline.meanAmbiguity)) || valid.length < 4) {
    return {
      evaluated: false,
      driftDetected: false,
      relativeShift: 0,
      sampleSize: valid.length,
    };
  }

  const baseMean = Math.max(1e-4, Number(driftBaseline.meanAmbiguity));
  const curMean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const relativeShift = Math.abs(curMean - baseMean) / baseMean;

  return {
    evaluated: true,
    driftDetected: relativeShift > clampNum(threshold, 0.05, 0.6, 0.15),
    relativeShift: Number(relativeShift.toFixed(4)),
    baselineMean: Number(baseMean.toFixed(4)),
    currentMean: Number(curMean.toFixed(4)),
    sampleSize: valid.length,
  };
}
