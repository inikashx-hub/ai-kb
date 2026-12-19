import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_QBAT_CONFIG,
  normalizeQbatConfig,
  resolveQbatPolicyForRole,
  extractQueryHardnessFeatures,
  predictQbatBudget,
  allocateSearchAndContextBudgets,
  evaluateEarlyProbingTermination,
  solvePerformanceDpBudgets,
  solveConsistencyMinBudgets,
  fitQbatHeuristicFromSamples,
  runQbatCalibration,
  buildCalibrationSampleWorkload,
  evaluateQbatDrift,
} from "../web/lib/qbat-core.mjs";
import { selectStage1Shards, buildMuveraProjectionTables, buildQueryMuveraFDE } from "../web/lib/search-core.mjs";
import { computeAdaptiveContextBudget, assembleProjectContext } from "../web/lib/project-core.mjs";

test("extractQueryHardnessFeatures distinguishes easy centered queries from hard boundary queries", () => {
  // Easy query: small top-1 distance, large spread across remaining centroids
  const easy = extractQueryHardnessFeatures({
    distances: [0.12, 0.45, 0.52, 0.61, 0.68, 0.75, 0.82, 0.90],
  });
  // Hard boundary query: larger top-1 distance, small spread across centroids
  const hard = extractQueryHardnessFeatures({
    distances: [0.48, 0.49, 0.50, 0.51, 0.52, 0.53, 0.54, 0.55],
  });

  assert.equal(easy.valid, true);
  assert.equal(hard.valid, true);
  assert.ok(easy.d1Norm < hard.d1Norm, "Easy query should have smaller normalized top-1 distance");
  assert.ok(easy.sigmaTrimmed > hard.sigmaTrimmed, "Easy query should have larger p20..p80 standard deviation");
  assert.ok(easy.ambiguityRatio < hard.ambiguityRatio, "Hard boundary query must have strictly higher D1/sigma ratio");
});

test("extractQueryHardnessFeatures handles sigma -> 0 edge case gracefully", () => {
  const equidistant = extractQueryHardnessFeatures({
    distances: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  });
  assert.equal(equidistant.valid, true);
  assert.equal(equidistant.sigmaNearZero, true);

  const pred = predictQbatBudget(equidistant, DEFAULT_QBAT_CONFIG.profiles.consistency);
  assert.equal(pred.predictedBudget, DEFAULT_QBAT_CONFIG.profiles.consistency.maxBudget);
  assert.equal(pred.clampedToMax, true);
});

test("extractQueryHardnessFeatures supports lexical fallback when FDE vectors are absent", () => {
  const lexEasy = extractQueryHardnessFeatures({
    lexicalScores: [18.0, 2.1, 1.4, 0.9, 0.4, 0.2],
  });
  const lexHard = extractQueryHardnessFeatures({
    lexicalScores: [5.2, 5.1, 5.0, 4.95, 4.9, 4.85],
  });
  assert.equal(lexEasy.valid, true);
  assert.equal(lexEasy.source, "lexical_scores");
  assert.ok(lexEasy.d1Norm > 0.05);
  assert.ok(lexEasy.ambiguityRatio > 0.1);
  assert.ok(lexEasy.ambiguityRatio < lexHard.ambiguityRatio);
});

test("resolveQbatPolicyForRole applies Auto per role and respects manual overrides", () => {
  const autoSide = resolveQbatPolicyForRole({ mode: "auto" }, "side");
  const autoFilter = resolveQbatPolicyForRole({ mode: "auto" }, "filter");
  const autoCoord = resolveQbatPolicyForRole({ mode: "auto" }, "coordinator");
  const autoSearch = resolveQbatPolicyForRole({ mode: "auto" }, "search");

  assert.equal(autoSide.modeUsed, "performance");
  assert.equal(autoFilter.modeUsed, "performance");
  assert.equal(autoCoord.modeUsed, "consistency");
  assert.equal(autoSearch.modeUsed, "consistency");

  const manualPerf = resolveQbatPolicyForRole({ mode: "performance" }, "coordinator");
  const manualConst = resolveQbatPolicyForRole({ mode: "consistency" }, "side");
  assert.equal(manualPerf.modeUsed, "performance");
  assert.equal(manualConst.modeUsed, "consistency");
});

test("allocateSearchAndContextBudgets shrinks easy queries and expands hard boundary queries", () => {
  const easyFeatures = extractQueryHardnessFeatures({
    distances: [0.10, 0.48, 0.55, 0.62, 0.71, 0.80, 0.88, 0.94],
  });
  const hardFeatures = extractQueryHardnessFeatures({
    distances: [0.47, 0.49, 0.50, 0.51, 0.52, 0.53, 0.54, 0.55],
  });

  const easyAlloc = allocateSearchAndContextBudgets({
    features: easyFeatures,
    config: DEFAULT_QBAT_CONFIG,
    role: "coordinator",
    baseSearchParams: { minTopics: 5, maxTopics: 12, maxRefinements: 240, topKCutoff: 24 },
    baseContextParams: { maxRetrievedPacks: 4, perDocChars: 3400, maxChars: 24000 },
  });
  const hardAlloc = allocateSearchAndContextBudgets({
    features: hardFeatures,
    config: DEFAULT_QBAT_CONFIG,
    role: "coordinator",
    baseSearchParams: { minTopics: 5, maxTopics: 12, maxRefinements: 240, topKCutoff: 24 },
    baseContextParams: { maxRetrievedPacks: 4, perDocChars: 3400, maxChars: 24000 },
  });

  assert.ok(easyAlloc.searchBudget.maxTopics < hardAlloc.searchBudget.maxTopics);
  assert.ok(easyAlloc.searchBudget.maxRefinements < hardAlloc.searchBudget.maxRefinements);
  assert.ok(easyAlloc.contextBudget.maxRetrievedPacks <= hardAlloc.contextBudget.maxRetrievedPacks);
  assert.ok(easyAlloc.contextBudget.perDocChars < hardAlloc.contextBudget.perDocChars);
  assert.ok(easyAlloc.contextBudget.maxChars < hardAlloc.contextBudget.maxChars);
});

test("solvePerformanceDpBudgets (Algorithm 1) minimizes total budget while meeting target average recall", () => {
  // Query 0 is easy (hits 0.96 at cost 1), Query 1 is hard (needs cost 4 for 0.96)
  const recallTbl = [
    [0.96, 0.98, 0.99, 1.0],
    [0.50, 0.72, 0.85, 0.96],
  ];
  const dp = solvePerformanceDpBudgets(recallTbl, 0.95, [1, 2, 3, 4]);
  assert.equal(dp.feasible, true);
  assert.equal(dp.optTotalBudget, 5); // 1 + 4 achieves (0.96 + 0.96)/2 = 0.96 >= 0.95
  assert.deepEqual(dp.finalBudgets, [1, 4]);
  assert.ok(dp.achievedAvgRecall >= 0.95);
});

test("solveConsistencyMinBudgets picks minimum per-query budget reaching target", () => {
  const recallTbl = [
    [0.95, 0.98, 1.0],
    [0.70, 0.92, 0.96],
  ];
  const targets = solveConsistencyMinBudgets(recallTbl, 0.95, [2, 5, 8]);
  assert.deepEqual(targets, [2, 8]);
});

test("runQbatCalibration fits heuristic curves and outperforms static budget waste on mixed workloads", () => {
  const { samples, budgetLevels } = buildCalibrationSampleWorkload({ topicCount: 16, sampleSize: 40 });
  const cal = runQbatCalibration({ samples, budgetLevels, targetRecall: 0.95 });

  assert.equal(cal.ok, true);
  assert.equal(cal.sampleCount, 40);
  assert.ok(cal.profiles.performance.b > 0);
  assert.ok(cal.profiles.consistency.b > 0);
  assert.ok(cal.baselineComparison.perfBudgetReductionPct > 0, "QBAT Performance must beat static performance budget");
  assert.ok(cal.baselineComparison.constBudgetReductionPct > 0, "QBAT Consistency must beat static consistency budget");
  assert.ok(
    cal.baselineComparison.qbatConstMae <= cal.baselineComparison.staticConstMae + 0.01,
    "QBAT Consistency MAE should improve or match static consistency MAE"
  );

  const normalized = normalizeQbatConfig({
    mode: "auto",
    profiles: cal.profiles,
    calibratedAt: cal.calibratedAt,
    sampleCount: cal.sampleCount,
    baselineComparison: cal.baselineComparison,
    driftBaseline: cal.driftBaseline,
  });
  assert.equal(normalized.sampleCount, 40);
});

test("evaluateQbatDrift detects distribution shifts past 15% threshold", () => {
  const baseline = { meanAmbiguity: 1.0, stdAmbiguity: 0.2, sampleCount: 30 };
  const stable = evaluateQbatDrift(
    [{ ambiguityRatio: 0.98 }, { ambiguityRatio: 1.05 }, { ambiguityRatio: 1.02 }, { ambiguityRatio: 0.96 }],
    baseline,
    0.15
  );
  assert.equal(stable.evaluated, true);
  assert.equal(stable.driftDetected, false);

  const shifted = evaluateQbatDrift(
    [{ ambiguityRatio: 1.45 }, { ambiguityRatio: 1.60 }, { ambiguityRatio: 1.38 }, { ambiguityRatio: 1.52 }],
    baseline,
    0.15
  );
  assert.equal(shifted.evaluated, true);
  assert.equal(shifted.driftDetected, true);
  assert.ok(shifted.relativeShift > 0.15);
});

test("selectStage1Shards integrates QBAT hardness to allocate fewer shards on easy queries than hard queries", () => {
  const topics = Array.from({ length: 12 }, (_, i) => ({
    topic_key: `t-${i}`,
    title: i === 0 ? "Algebra Matrix" : `General Topic ${i}`,
    subject: "quant",
    keywords: i === 0 ? ["algebra", "matrix"] : [`topic${i}`],
  }));

  const fdeTables = buildMuveraProjectionTables();
  const qVec = new Float32Array(fdeTables.dim);
  qVec[0] = 1.0;
  const fq = buildQueryMuveraFDE([qVec], fdeTables);
  const scaleFq = sim => {
    const out = new Float32Array(fq.length);
    for (let k = 0; k < fq.length; k++) out[k] = fq[k] * sim;
    return out;
  };

  const easyEntries = topics.map((t, i) => ({
    topic_key: t.topic_key,
    subject: "quant",
    kind: "topic_cluster",
    _sim: i === 0 ? 0.92 : 0.14 + (i * 0.04),
  }));
  const hardEntries = topics.map((t, i) => ({
    topic_key: t.topic_key,
    subject: "quant",
    kind: "topic_cluster",
    _sim: 0.50 + (i * 0.004),
  }));

  const easyFdeStage1 = selectStage1Shards({
    allTopics: topics,
    fdeEntries: easyEntries,
    fdeTables,
    queryVecs: [qVec],
    qTokObj: { origTokens: ["algebra"], synTokens: [], allTokens: ["algebra"] },
    decodeEntryFde: e => scaleFq(e._sim),
    qbatConfig: { enabled: true, mode: "consistency" },
    qbatRole: "search",
  });
  const hardFdeStage1 = selectStage1Shards({
    allTopics: topics,
    fdeEntries: hardEntries,
    fdeTables,
    queryVecs: [qVec],
    qTokObj: { origTokens: ["topic"], synTokens: [], allTokens: ["topic"] },
    decodeEntryFde: e => scaleFq(e._sim),
    qbatConfig: { enabled: true, mode: "consistency" },
    qbatRole: "search",
  });
  assert.equal(easyFdeStage1.qbat?.features?.source, "fde_centroids");
  assert.equal(hardFdeStage1.qbat?.features?.source, "fde_centroids");
  assert.ok(easyFdeStage1.qbat.features.ambiguityRatio < hardFdeStage1.qbat.features.ambiguityRatio);

  // Direct lexical hardness contrast: easy has one clear winner, hard has uniform ties
  const easyLex = selectStage1Shards({
    allTopics: topics,
    qTokObj: { origTokens: ["algebra", "matrix"], synTokens: [], allTokens: ["algebra", "matrix"] },
    sessLexByTopic: { "t-0": 18, "t-1": 2, "t-2": 1.5, "t-3": 1, "t-4": 0.5 },
    qbatConfig: { enabled: true, mode: "performance" },
    qbatRole: "side",
  });
  const hardLex = selectStage1Shards({
    allTopics: topics,
    qTokObj: { origTokens: ["topic"], synTokens: [], allTokens: ["topic"] },
    sessLexByTopic: Object.fromEntries(topics.map((t, idx) => [t.topic_key, 4.9 + idx * 0.05])),
    qbatConfig: { enabled: true, mode: "consistency" },
    qbatRole: "coordinator",
  });

  assert.ok(easyLex.qbat?.features?.valid);
  assert.ok(hardLex.qbat?.features?.valid);
  assert.equal(easyLex.qbat.policy.modeUsed, "performance");
  assert.equal(hardLex.qbat.policy.modeUsed, "consistency");
  assert.ok(
    easyLex.targetTopics.length <= hardLex.targetTopics.length,
    `Expected easy Performance (${easyLex.targetTopics.length}) <= hard Consistency (${hardLex.targetTopics.length})`
  );
});

test("computeAdaptiveContextBudget and assembleProjectContext honor QBAT role policies and preserve telemetry", () => {
  const easyQbat = {
    active: true,
    features: extractQueryHardnessFeatures({
      distances: [0.10, 0.48, 0.55, 0.65, 0.72, 0.80],
    }),
  };
  const hardQbat = {
    active: true,
    features: extractQueryHardnessFeatures({
      distances: [0.48, 0.49, 0.50, 0.51, 0.52, 0.53],
    }),
  };

  const cands = [
    { rrf: 0.9, it: { url: "u1" } },
    { rrf: 0.8, it: { url: "u2" } },
    { rrf: 0.7, it: { url: "u3" } },
  ];

  const sideBudget = computeAdaptiveContextBudget("quick grammar rule check", cands, {
    qbat: easyQbat,
    qbatConfig: { enabled: true, mode: "auto" },
    role: "side",
  });
  const coordBudget = computeAdaptiveContextBudget("compare overlapping grammar exceptions across modifiers and clauses", cands, {
    qbat: hardQbat,
    qbatConfig: { enabled: true, mode: "auto" },
    role: "coordinator",
  });

  assert.equal(sideBudget.qbat?.modeUsed, "performance");
  assert.equal(coordBudget.qbat?.modeUsed, "consistency");
  assert.ok(sideBudget.maxChars < coordBudget.maxChars);
  assert.ok(sideBudget.maxRetrievedPacks <= coordBudget.maxRetrievedPacks);

  const packed = assembleProjectContext(
    [{ id: "s1", title: "Modifiers", category: "L2", text: "Modifier placement guide.", origin: "dynamic", score: 0.9 }],
    {
      maxChars: coordBudget.maxChars,
      budgetTier: coordBudget.tier,
      qbat: coordBudget.qbat,
      targetQuery: "modifiers",
    }
  );
  assert.equal(packed.budgetStats.qbat?.modeUsed, "consistency");
});

test("E2E filter-aware QBAT hardness and earlyStopBudget expand probe depth under low selectivity", () => {
  const baseDists = [0.15, 0.45, 0.55, 0.62, 0.70, 0.78, 0.85, 0.90];
  const unfilteredFeat = extractQueryHardnessFeatures({ distances: baseDists });
  const lowSelFeat = extractQueryHardnessFeatures({
    distances: baseDists,
    filterSelectivity: 0.18,
    hasFilter: true,
    predicateCount: 2,
  });

  assert.equal(unfilteredFeat.hasFilter, false);
  assert.equal(unfilteredFeat.filterMultiplier, 1);
  assert.equal(lowSelFeat.hasFilter, true);
  assert.equal(lowSelFeat.predicateCount, 2);
  assert.ok(lowSelFeat.filterMultiplier > 1.2);
  assert.ok(lowSelFeat.ambiguityRatio > unfilteredFeat.ambiguityRatio);

  const unfilteredAlloc = allocateSearchAndContextBudgets({
    features: unfilteredFeat,
    config: DEFAULT_QBAT_CONFIG,
    role: "search",
    baseSearchParams: { minTopics: 4, maxTopics: 12, maxRefinements: 220, topKCutoff: 16 },
  });
  const lowSelAlloc = allocateSearchAndContextBudgets({
    features: lowSelFeat,
    config: DEFAULT_QBAT_CONFIG,
    role: "search",
    baseSearchParams: { minTopics: 4, maxTopics: 12, maxRefinements: 220, topKCutoff: 16 },
  });

  assert.equal(unfilteredAlloc.earlyStopBudget.selectivityRegime, "unfiltered");
  assert.equal(lowSelAlloc.earlyStopBudget.selectivityRegime, "low");
  assert.ok(lowSelAlloc.searchBudget.maxRefinements > unfilteredAlloc.searchBudget.maxRefinements);
  assert.ok(lowSelAlloc.earlyStopBudget.probeK > unfilteredAlloc.earlyStopBudget.probeK);
  assert.ok(lowSelAlloc.earlyStopBudget.maxHeadroomEpsilon < unfilteredAlloc.earlyStopBudget.maxHeadroomEpsilon);
  assert.ok(lowSelAlloc.earlyStopBudget.maxPlateauWaves > unfilteredAlloc.earlyStopBudget.maxPlateauWaves);
});

test("evaluateEarlyProbingTermination stops on bound-gap closure & score plateau while guarding low-selectivity filters", () => {
  // 1) Still probing before probeK
  const probing = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: 6,
    nonZeroExactCount: 6,
    topKCutoff: 10,
    kthScore: 0.82,
    top1Score: 0.90,
    maxRemainingUpper: 0.60,
    remainingCount: 25,
    probeK: 10,
  });
  assert.equal(probing.shouldTerminate, false);
  assert.equal(probing.reason, "probing");

  // 2) Bound-gap closed: maxRemainingUpper <= kthScore + effEps triggers deterministic early stop
  const closed = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: 12,
    nonZeroExactCount: 12,
    topKCutoff: 10,
    kthScore: 0.84,
    top1Score: 0.92,
    maxRemainingUpper: 0.83,
    remainingCount: 40,
    dynamicFloor: 0.24,
    probeK: 10,
  });
  assert.equal(closed.shouldTerminate, true);
  assert.equal(closed.reason, "bound_gap_closed");

  // 3) Score plateau terminates easy unfiltered query after consecutive flat waves
  const plateau = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: 18,
    nonZeroExactCount: 18,
    topKCutoff: 10,
    kthScore: 0.78,
    top1Score: 0.88,
    maxRemainingUpper: 0.83,
    remainingCount: 30,
    dynamicFloor: 0.24,
    filterSelectivity: 1.0,
    hasFilter: false,
    probeK: 10,
    consecutivePlateauWaves: 2,
    maxPlateauWaves: 2,
    modeUsed: "consistency",
  });
  assert.equal(plateau.shouldTerminate, true);
  assert.equal(plateau.reason, "score_plateau");

  // 4) Restrictive low-selectivity filter resists premature plateau stop until stronger proof
  const lowSelResist = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: 18,
    nonZeroExactCount: 18,
    topKCutoff: 10,
    kthScore: 0.78,
    top1Score: 0.88,
    maxRemainingUpper: 0.84,
    remainingCount: 30,
    dynamicFloor: 0.24,
    filterSelectivity: 0.18,
    hasFilter: true,
    probeK: 10,
    consecutivePlateauWaves: 2,
    maxPlateauWaves: 2,
    modeUsed: "consistency",
  });
  assert.equal(lowSelResist.selectivityRegime, "low");
  assert.equal(lowSelResist.shouldTerminate, false);
});

test("filter-aware calibration and evaluateQbatDrift track selectivity mix and selectivity shifts", () => {
  const { samples, budgetLevels } = buildCalibrationSampleWorkload({
    topicCount: 14,
    sampleSize: 36,
    includeFilteredMix: true,
  });
  const cal = runQbatCalibration({ samples, budgetLevels, targetRecall: 0.95 });

  assert.equal(cal.ok, true);
  assert.equal(cal.filterAwareCalibrated, true);
  assert.ok(cal.filteredSampleCount >= 8);
  assert.ok(cal.earlyTermination?.enabled);
  assert.ok(cal.baselineComparison.earlyStopRefinementSavingsPct > 0);
  assert.ok(cal.driftBaseline.meanSelectivity > 0 && cal.driftBaseline.meanSelectivity < 1);

  const selDrift = evaluateQbatDrift(
    [
      { ambiguityRatio: cal.driftBaseline.meanAmbiguity, filterSelectivity: 0.15 },
      { ambiguityRatio: cal.driftBaseline.meanAmbiguity, filterSelectivity: 0.18 },
      { ambiguityRatio: cal.driftBaseline.meanAmbiguity, filterSelectivity: 0.20 },
      { ambiguityRatio: cal.driftBaseline.meanAmbiguity, filterSelectivity: 0.16 },
    ],
    cal.driftBaseline,
    0.15
  );
  assert.equal(selDrift.evaluated, true);
  assert.equal(selDrift.selectivityDriftDetected, true);
  assert.equal(selDrift.driftDetected, true);
});

