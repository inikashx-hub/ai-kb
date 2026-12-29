import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BaselineVersionedMap,
  baselineCanonicalHash,
  baselineClassifyGranularity,
  baselineDetectChronologicalCompare,
  baselineFixedBudget,
  baselineFreezeSnapshot,
  baselineKeywordRankTopics,
  baselineNormalizeErrorCategory,
  baselineOverlapsWindowInclusive,
  baselineParseTrackTags,
  baselineSafeSplice,
  baselineVerifyStrictProof,
  baselineWeightedSummary,
  baselineWordBoundaryMatch,
  classifyGate1Verdict,
  createBaselineThunkPool,
  isTaskGroupSaturated,
  type Gate1ComparisonMetrics,
} from './audit-phase20-gate1-lib';

function baseMetrics(overrides: Partial<Gate1ComparisonMetrics> = {}): Gate1ComparisonMetrics {
  return {
    moduleName: 'mod',
    moduleLoc: 200,
    baselineLoc: 30,
    addedLoc: 170,
    totalValueExports: 4,
    usedRuntimeExports: 4,
    pctUnusedRuntimeExports: 0,
    moduleAccuracy: 1,
    baselineAccuracy: 1,
    accuracyDelta: 0,
    saturated: true,
    winTieLoss: { wins: 0, ties: 1, losses: 0 },
    llmTokensModule: null,
    llmTokensBaseline: null,
    llmTokenSavingsPct: null,
    moduleLatencyMs: 1,
    baselineLatencyMs: 1,
    latencySavingsPct: 0,
    payloadBytesModule: 100,
    payloadBytesBaseline: 100,
    contractBugsCount: 0,
    hasP0OrP1Bug: false,
    moduleUniqueWin: false,
    runtimeInboundCallers: 2,
    ...overrides,
  };
}

test('classifyGate1Verdict applies 5-action matrix accurately', () => {
  assert.equal(classifyGate1Verdict(baseMetrics({ hasP0OrP1Bug: true, contractBugsCount: 1 })).verdict, 'FIX + RETEST');
  assert.equal(classifyGate1Verdict(baseMetrics({ accuracyDelta: 0.2, moduleAccuracy: 1, baselineAccuracy: 0.8, saturated: false })).verdict, 'KEEP');
  assert.equal(classifyGate1Verdict(baseMetrics({ addedLoc: 900, accuracyDelta: 0.2, saturated: false })).verdict, 'SIMPLIFY');
  assert.equal(classifyGate1Verdict(baseMetrics({ runtimeInboundCallers: 0 })).verdict, 'ARCHIVE');
  assert.equal(classifyGate1Verdict(baseMetrics({ runtimeInboundCallers: 0, accuracyDelta: -0.2, saturated: false })).verdict, 'DELETE');
});

test('isTaskGroupSaturated marks only 100% ties', () => {
  assert.equal(isTaskGroupSaturated(1, 1), true);
  assert.equal(isTaskGroupSaturated(0.9, 1), false);
});

test('baselineWeightedSummary preserves block weights accurately', () => {
  const s = baselineWeightedSummary([
    { tsMs: 1, latencyMs: 1000, hardness: 0.9, mistakeRate: 0.6, weight: 128 },
    { tsMs: 2, latencyMs: 100, hardness: 0.1, mistakeRate: 0.05, weight: 1 },
  ]);
  assert.equal(s.sampleCount, 129);
  assert.ok(s.meanLatencyMs > 990 && s.meanLatencyMs < 995);
});

test('baselineVerifyStrictProof rejects missing rootHash', () => {
  const h = baselineCanonicalHash({ b: 2, a: 1 });
  assert.equal(h, baselineCanonicalHash({ a: 1, b: 2 }));
  assert.equal(baselineVerifyStrictProof({ entryHash: h, payload: { a: 1, b: 2 }, rootHash: 'r' }, 'r'), true);
  assert.equal(baselineVerifyStrictProof({ entryHash: h }, 'r'), false);
});

test('BaselineVersionedMap preserves historical snapshots', () => {
  const m = new BaselineVersionedMap<string>();
  const e1 = m.apply('psl', '8%');
  m.apply('psl', '10%');
  assert.equal(m.snapshot(e1).map?.get('psl'), '8%');
  assert.equal(m.snapshot(99).ok, false);
});

test('createBaselineThunkPool coalesces concurrent calls', async () => {
  let runs = 0;
  const pool = createBaselineThunkPool<string>();
  const [a, b] = await Promise.all([
    pool.resolve('k', async () => { runs += 1; await new Promise((r) => setTimeout(r, 10)); return 'v'; }),
    pool.resolve('k', async () => { runs += 1; await new Promise((r) => setTimeout(r, 10)); return 'v'; }),
  ]);
  assert.equal(runs, 1);
  assert.equal(a.value, 'v');
  assert.equal(b.value, 'v');
  assert.equal(pool.getCredits(), 1);
});

test('baseline temporal, sequence, hierarchy, keyword, and error helpers handle breakers', () => {
  assert.equal(baselineFixedBudget([0.5, 0.5, 0.5]), 12);
  assert.equal(baselineOverlapsWindowInclusive(1000, 5000, 5000, 5000), true);
  assert.deepEqual(baselineDetectChronologicalCompare('this week vs last month'), { baseline: 'last month', target: 'this week' });
  assert.equal(baselineSafeSplice([1, 2, 3, 4], 2).length, 2);
  const src = [{ text: 'a' }];
  const frozen = baselineFreezeSnapshot(src);
  src[0].text = 'b';
  assert.equal(frozen[0].text, 'a');
  assert.equal(baselineClassifyGranularity('prelims overview nahi chahiye, sirf formula trick batao'), 'L3');
  assert.deepEqual(baselineWordBoundaryMatch('basic circle', ['si', 'ci']), []);
  assert.deepEqual(baselineKeywordRankTopics([{ topic_key: 'a', title: 'Repo Rate', keywords: ['repo'] }], 'repo policy', 1), ['a']);
  assert.equal(baselineParseTrackTags('`[TRACK | Topic: Fake]`\n[TRACK | Topic: Real]').length, 1);
  assert.equal(baselineNormalizeErrorCategory('systemic risk gap'), 'Conceptual');
});
