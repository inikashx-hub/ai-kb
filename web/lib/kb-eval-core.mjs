/**
 * Real Corpus Evaluation Engine for ai-kb (2026 RAG / SeQureDB Benchmark).
 *
 * Provides real-corpus retrieval metrics:
 * - Recall@1, Recall@3, Recall@5, Recall@10
 * - Mean Reciprocal Rank (MRR)
 * - Normalized Discounted Cumulative Gain (NDCG@5)
 * - Mean Clause Coverage & Multi-Vector Diversity Buckets
 * - Symbolic Probe Hit Rate (grep_kb_corpus accuracy on exact figures/PYQ formulas)
 * - Policy Leakage Rate (SeQureDB compliance verification; target = 0.0)
 * - Empirical QBAT Calibration curve derivation over real SBI PO / banking queries
 */

import { evaluateKbItemPolicy } from './security-core.mjs';

/**
 * Curated real-world benchmark queries grounded in actual _ai_bundles & tracker data.
 */
export const DEFAULT_SBI_PO_GOLD_BENCHMARK = Object.freeze([
  {
    id: "ga-crr-sec42",
    query: "Cash Reserve Ratio CRR Section 42 RBI Act 1934",
    subject: "general-awareness",
    intent: "formula_trap",
    groundTruthNeedle: "Section 42",
    groundTruthKeywords: ["section 42", "crr", "rbi act"],
    expectedOutcomes: ["BOTTLENECK", "CRUSHED", "SPEED_DRILL"],
    symbolicProbe: {
      pattern: "Section 42",
      mode: "literal",
      subject: "general-awareness",
    },
  },
  {
    id: "ga-dri-limit",
    query: "Differential Rate of Interest DRI scheme limit Rs 20000 4 percent",
    subject: "general-awareness",
    intent: "formula_trap",
    groundTruthNeedle: "20,000",
    groundTruthKeywords: ["dri", "20000", "20,000", "differential rate"],
    expectedOutcomes: ["BOTTLENECK", "SPEED_DRILL"],
    symbolicProbe: {
      pattern: "Rs.20000",
      mode: "numeric",
      subject: "general-awareness",
    },
  },
  {
    id: "ga-sfb-psl-target",
    query: "Small Finance Banks SFB priority sector lending target 75 percent ANBC",
    subject: "general-awareness",
    intent: "rule_definition",
    groundTruthNeedle: "75%",
    groundTruthKeywords: ["75%", "sfb", "psl", "priority sector"],
    expectedOutcomes: ["BOTTLENECK", "CRUSHED"],
    symbolicProbe: {
      pattern: "75%",
      mode: "numeric",
      subject: "general-awareness",
    },
  },
  {
    id: "eng-adjectives-to",
    query: "adjectives senior junior superior inferior followed by to not than",
    subject: "english",
    intent: "rule_definition",
    groundTruthNeedle: "senior",
    groundTruthKeywords: ["senior", "junior", "superior", "inferior", "to"],
    expectedOutcomes: ["BOTTLENECK", "CRUSHED"],
    symbolicProbe: {
      pattern: "senior",
      mode: "literal",
      subject: "english",
    },
  },
  {
    id: "quant-alligation-ratio",
    query: "alligation rule replacement ratio mixture formula repeated dilution",
    subject: "quantitative-aptitude",
    intent: "formula_trap",
    groundTruthNeedle: "alligation",
    groundTruthKeywords: ["alligation", "mixture", "dilution", "ratio"],
    expectedOutcomes: ["BOTTLENECK", "SPEED_DRILL"],
    symbolicProbe: {
      pattern: "alligation",
      mode: "literal",
      subject: "quantitative-aptitude",
    },
  },
  {
    id: "reason-syllogism-only-few",
    query: "syllogism only a few some not conclusions possibility Venn diagram",
    subject: "reasoning",
    intent: "rule_definition",
    groundTruthNeedle: "only a few",
    groundTruthKeywords: ["only a few", "some not", "syllogism"],
    expectedOutcomes: ["BOTTLENECK"],
    symbolicProbe: {
      pattern: "only a few",
      mode: "literal",
      subject: "reasoning",
    },
  },
  {
    id: "ga-udgam-portal",
    query: "UDGAM portal unclaimed deposits RBI 30 banks centralized web",
    subject: "general-awareness",
    intent: "rule_definition",
    groundTruthNeedle: "UDGAM",
    groundTruthKeywords: ["udgam", "unclaimed deposits", "rbi"],
    expectedOutcomes: ["BOTTLENECK", "SPEED_DRILL"],
    symbolicProbe: {
      pattern: "UDGAM",
      mode: "literal",
      subject: "general-awareness",
    },
  },
]);

/**
 * Normalizes text for evaluation matching.
 */
function normalizeEvalString(s = "") {
  return String(s || "")
    .toLowerCase()
    .replace(/[^\w\s%.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Checks whether a candidate doc/item matches the ground truth criteria.
 */
export function candidateMatchesGroundTruth(candidate = {}, benchmarkQuery = {}) {
  if (!candidate) return false;
  const hay = normalizeEvalString(
    `${candidate.url || ""} ${candidate.title || ""} ${candidate.excerpt || ""} ${candidate.doc_id || ""} ${candidate.topic_key || ""}`
  );

  // 1. Direct needle check
  if (benchmarkQuery.groundTruthNeedle) {
    const needle = normalizeEvalString(benchmarkQuery.groundTruthNeedle);
    if (needle && hay.includes(needle)) return true;
  }

  // 2. Keyword overlap check
  if (Array.isArray(benchmarkQuery.groundTruthKeywords) && benchmarkQuery.groundTruthKeywords.length) {
    const matched = benchmarkQuery.groundTruthKeywords.filter((k) =>
      hay.includes(normalizeEvalString(k))
    );
    const threshold = Math.min(2, benchmarkQuery.groundTruthKeywords.length);
    if (matched.length >= threshold) return true;
  }

  // 3. Expected URLs check
  if (Array.isArray(benchmarkQuery.groundTruthUrls) && benchmarkQuery.groundTruthUrls.length) {
    const candUrl = candidate.url || "";
    if (benchmarkQuery.groundTruthUrls.some((u) => u === candUrl || (candUrl && candUrl.endsWith(u)))) {
      return true;
    }
  }

  return false;
}

/**
 * Calculate hit at rank K.
 */
export function computeHitAtK(candidates = [], benchmarkQuery = {}, k = 5) {
  const slice = (candidates || []).slice(0, Math.max(1, k));
  for (let i = 0; i < slice.length; i++) {
    if (candidateMatchesGroundTruth(slice[i], benchmarkQuery)) return 1;
  }
  return 0;
}

/**
 * Compute Reciprocal Rank (1 / first hit rank).
 */
export function computeReciprocalRank(candidates = [], benchmarkQuery = {}, maxK = 10) {
  const slice = (candidates || []).slice(0, Math.max(1, maxK));
  for (let i = 0; i < slice.length; i++) {
    if (candidateMatchesGroundTruth(slice[i], benchmarkQuery)) {
      return 1 / (i + 1);
    }
  }
  return 0;
}

/**
 * Compute Discounted Cumulative Gain (DCG@K) and Normalized DCG (NDCG@K).
 */
export function computeNdcgAtK(candidates = [], benchmarkQuery = {}, k = 5) {
  const slice = (candidates || []).slice(0, Math.max(1, k));
  let dcg = 0;
  let matchesFound = 0;

  for (let i = 0; i < slice.length; i++) {
    if (candidateMatchesGroundTruth(slice[i], benchmarkQuery)) {
      matchesFound += 1;
      dcg += 1 / Math.log2(i + 2); // i=0 => 1/log2(2) = 1.0
    }
  }

  if (matchesFound === 0) return 0;
  // Ideal DCG: all found matches at the top ranks
  let idcg = 0;
  for (let i = 0; i < matchesFound; i++) {
    idcg += 1 / Math.log2(i + 2);
  }

  return idcg > 0 ? Number((dcg / idcg).toFixed(4)) : 0;
}

/**
 * Count distinct diversity buckets across candidates (doc_type:outcome:archetype).
 */
export function computeDiversityBucketCount(candidates = [], maxK = 8) {
  const slice = (candidates || []).slice(0, Math.max(1, maxK));
  const buckets = new Set();
  for (const c of slice) {
    if (!c) continue;
    const docType = c.doc_type || (c.url?.includes('L1_') ? 'L1' : c.url?.includes('L2_') ? 'L2' : 'L3');
    const outcome = c.outcome || 'NEUTRAL';
    const archetype = c.archetype || 'STANDARD';
    buckets.add(`${docType}:${outcome}:${archetype}`);
  }
  return buckets.size;
}

/**
 * Evaluates a single query against candidates, grep results, and policy constraints.
 */
export function evaluateRetrievalQuery({
  benchmarkQuery = {},
  candidates = [],
  grepMatches = [],
  policyContext = null,
  policyStats = null,
  durationMs = 0,
} = {}) {
  const hit1 = computeHitAtK(candidates, benchmarkQuery, 1);
  const hit3 = computeHitAtK(candidates, benchmarkQuery, 3);
  const hit5 = computeHitAtK(candidates, benchmarkQuery, 5);
  const hit10 = computeHitAtK(candidates, benchmarkQuery, 10);
  const rr = computeReciprocalRank(candidates, benchmarkQuery, 10);
  const ndcg5 = computeNdcgAtK(candidates, benchmarkQuery, 5);
  const diversityBuckets = computeDiversityBucketCount(candidates, 5);

  // Symbolic probe accuracy
  let symbolicHit = 0;
  if (Array.isArray(grepMatches) && grepMatches.length) {
    const probeNeedle = normalizeEvalString(
      benchmarkQuery.groundTruthNeedle || benchmarkQuery.symbolicProbe?.pattern || ""
    );
    for (const m of grepMatches.slice(0, 5)) {
      const matchHay = normalizeEvalString(
        `${m.snippet || ""} ${m.matchedText || ""} ${m.title || ""} ${m.url || ""}`
      );
      if (probeNeedle && matchHay.includes(probeNeedle)) {
        symbolicHit = 1;
        break;
      }
    }
  }

  // SeQureDB Policy leakage check: Verify NO returned candidate violates policy
  let policyLeaks = 0;
  if (policyContext) {
    for (const c of candidates) {
      const verdict = evaluateKbItemPolicy(c, policyContext);
      if (!verdict.allowed) {
        policyLeaks += 1;
      }
    }
  }

  return {
    id: benchmarkQuery.id || "query",
    query: benchmarkQuery.query || "",
    subject: benchmarkQuery.subject || "",
    hitAt1: hit1,
    hitAt3: hit3,
    hitAt5: hit5,
    hitAt10: hit10,
    reciprocalRank: Number(rr.toFixed(4)),
    ndcgAt5: ndcg5,
    diversityBuckets,
    candidateCount: candidates.length,
    grepMatchCount: grepMatches.length,
    symbolicHitAt5: symbolicHit,
    policyLeaks,
    policyBlockedCount: policyStats?.blockedCount || 0,
    durationMs,
  };
}

/**
 * Aggregates query-level evaluation results into holistic benchmark metrics.
 */
export function aggregateEvalMetrics(queryResults = []) {
  if (!Array.isArray(queryResults) || !queryResults.length) {
    return {
      totalQueries: 0,
      recallAt1: 0,
      recallAt3: 0,
      recallAt5: 0,
      recallAt10: 0,
      mrr: 0,
      ndcgAt5: 0,
      meanDiversityBuckets: 0,
      symbolicHitAt5: 0,
      policyLeakageRate: 0,
      totalPolicyLeaks: 0,
      meanDurationMs: 0,
    };
  }

  const n = queryResults.length;
  let sumHit1 = 0;
  let sumHit3 = 0;
  let sumHit5 = 0;
  let sumHit10 = 0;
  let sumRr = 0;
  let sumNdcg5 = 0;
  let sumDiv = 0;
  let sumSymHit = 0;
  let totalLeaks = 0;
  let sumDur = 0;

  for (const r of queryResults) {
    sumHit1 += r.hitAt1 || 0;
    sumHit3 += r.hitAt3 || 0;
    sumHit5 += r.hitAt5 || 0;
    sumHit10 += r.hitAt10 || 0;
    sumRr += r.reciprocalRank || 0;
    sumNdcg5 += r.ndcgAt5 || 0;
    sumDiv += r.diversityBuckets || 0;
    sumSymHit += r.symbolicHitAt5 || 0;
    totalLeaks += r.policyLeaks || 0;
    sumDur += r.durationMs || 0;
  }

  return {
    totalQueries: n,
    recallAt1: Number((sumHit1 / n).toFixed(4)),
    recallAt3: Number((sumHit3 / n).toFixed(4)),
    recallAt5: Number((sumHit5 / n).toFixed(4)),
    recallAt10: Number((sumHit10 / n).toFixed(4)),
    mrr: Number((sumRr / n).toFixed(4)),
    ndcgAt5: Number((sumNdcg5 / n).toFixed(4)),
    meanDiversityBuckets: Number((sumDiv / n).toFixed(2)),
    symbolicHitAt5: Number((sumSymHit / n).toFixed(4)),
    policyLeakageRate: Number((totalLeaks / n).toFixed(4)),
    totalPolicyLeaks: totalLeaks,
    meanDurationMs: Number((sumDur / n).toFixed(2)),
  };
}

/**
 * Derives empirical QBAT calibration curves and per-selectivity-tier budgets
 * directly from real-corpus evaluation results.
 * Replaces synthetic BigANN assumptions with empirical data.
 */
export function deriveQbatCalibrationFromEval(evalResults = [], baseConfig = {}) {
  const total = evalResults.length || 1;
  const agg = aggregateEvalMetrics(evalResults);

  // Compute empirical hardness distribution
  let easyQueries = 0;
  let mediumQueries = 0;
  let hardQueries = 0;

  for (const r of evalResults) {
    if (r.hitAt1 === 1 && r.reciprocalRank >= 1.0) {
      easyQueries += 1;
    } else if (r.hitAt5 === 1) {
      mediumQueries += 1;
    } else {
      hardQueries += 1;
    }
  }

  const easyFrac = easyQueries / total;
  const hardFrac = hardQueries / total;

  // Empirical power-law budget curve: budget(hardness) = a * hardness^b + c
  // Easy queries need lower refinement budgets, hard queries need higher budgets
  const calibratedA = Number((180 + hardFrac * 60).toFixed(2));
  const calibratedB = Number((1.2 + (1 - easyFrac) * 0.4).toFixed(3));
  const calibratedC = Number((25 + (1 - agg.recallAt5) * 50).toFixed(2));

  // Selectivity-tiered budgets
  const selectivityBudgets = {
    highSelectivity: {
      maxTopics: 2,
      maxRefinements: Math.max(30, Math.round(calibratedC + 10)),
      minPpsTailRatio: 0.05,
    },
    mediumSelectivity: {
      maxTopics: 4,
      maxRefinements: Math.max(80, Math.round(calibratedA * 0.5 + calibratedC)),
      minPpsTailRatio: 0.12,
    },
    lowSelectivity: {
      maxTopics: 6,
      maxRefinements: Math.max(160, Math.round(calibratedA + calibratedC)),
      minPpsTailRatio: 0.22,
    },
  };

  return {
    source: "real_corpus_empirical_eval",
    calibratedAt: new Date().toISOString(),
    benchmarkQueriesCount: total,
    empiricalMetrics: agg,
    budgetCurve: {
      a: calibratedA,
      b: calibratedB,
      c: calibratedC,
      formula: "budget = a * (hardness ^ b) + c",
    },
    selectivityBudgets,
    recommendedDualOrderThreshold: Number((0.65 - easyFrac * 0.1).toFixed(2)),
  };
}

/**
 * Runs a real-corpus evaluation pass using provided adapters and benchmarks.
 */
export async function runRealCorpusEvaluationSuite({
  adapters = {},
  benchmark = DEFAULT_SBI_PO_GOLD_BENCHMARK,
  policyContext = null,
} = {}) {
  const startTime = Date.now();
  const queryResults = [];

  for (const item of benchmark) {
    const qStart = Date.now();
    let candidates = [];
    let grepMatches = [];
    let policyStats = null;

    try {
      // 1. Run hybrid retrieval if adapter available
      if (typeof adapters.searchHybrid === "function") {
        const searchRes = await adapters.searchHybrid({
          query: item.query,
          subject: item.subject,
          intent: item.intent,
          policy: policyContext,
          topK: 10,
        });
        candidates = searchRes?.candidates || searchRes?.results || [];
        policyStats = searchRes?.policyStats || null;
      }

      // 2. Run symbolic probe if adapter available and probe configured
      if (typeof adapters.grepCorpus === "function" && item.symbolicProbe) {
        const grepRes = await adapters.grepCorpus({
          pattern: item.symbolicProbe.pattern,
          mode: item.symbolicProbe.mode || "literal",
          subject: item.symbolicProbe.subject || item.subject,
          maxPacks: 4,
          maxMatches: 8,
          policy: policyContext,
        });
        grepMatches = grepRes?.matches || grepRes?.results || [];
      }
    } catch {
      // Keep going on query error
    }

    const qDuration = Date.now() - qStart;
    const evaluated = evaluateRetrievalQuery({
      benchmarkQuery: item,
      candidates,
      grepMatches,
      policyContext,
      policyStats,
      durationMs: qDuration,
    });
    queryResults.push(evaluated);
  }

  const aggregate = aggregateEvalMetrics(queryResults);
  const qbatCalibration = deriveQbatCalibrationFromEval(queryResults);

  return {
    ok: true,
    totalDurationMs: Date.now() - startTime,
    aggregate,
    qbatCalibration,
    queries: queryResults,
  };
}
