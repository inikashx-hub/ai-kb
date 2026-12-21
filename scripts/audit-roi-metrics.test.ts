import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePortfolioRoi,
  computeTechniqueRoi,
  type AuditRunMetrics,
} from './audit-roi-metrics.ts';

function makeRun(overrides: Partial<AuditRunMetrics>): AuditRunMetrics {
  return {
    techniqueId: 1,
    label: 'Test technique',
    arxiv: '2511.10650',
    variant: 'on',
    llmCalls: 4,
    toolCalls: 3,
    roundsExecuted: 3,
    inputTokens: 1000,
    cachedTokens: 0,
    outputTokens: 200,
    thoughtTokens: 100,
    totalTokens: 1300,
    costUsd: 0.001,
    wallClockMs: 5000,
    harnessCompactCalls: 4,
    harnessPreRoundCompacts: 1,
    harnessPostRoundCompacts: 3,
    harnessToolReallocs: 0,
    harnessOverheadMs: 50,
    completed: true,
    loopStopped: false,
    loopRecoveryAttempted: false,
    earlyStopReason: '',
    taskSolved: true,
    noOpWritesDetected: 0,
    stagnationRounds: 0,
    passedVerification: false,
    postPassRounds: 0,
    sharedBudgetUsed: null,
    sharedBudgetLimit: null,
    finalTextPreview: 'done',
    ...overrides,
  };
}

test('computeTechniqueRoi flags HIGH_ROI on large token/cost savings with equal outcome', () => {
  const on = makeRun({ variant: 'on', llmCalls: 3, totalTokens: 2000, costUsd: 0.002, wallClockMs: 4000 });
  const off = makeRun({ variant: 'off', llmCalls: 7, totalTokens: 5000, costUsd: 0.005, wallClockMs: 9000 });
  const roi = computeTechniqueRoi(on, off);
  assert.equal(roi.roiVerdict, 'HIGH_ROI');
  assert.equal(roi.tokenSavingsPct, 60);
  assert.equal(roi.costSavingsPct, 60);
  assert.equal(roi.deltaLlmCalls, -4);
});

test('computeTechniqueRoi flags HIGH_ROI when rescuing task success and NET_COST on regression', () => {
  const rescued = computeTechniqueRoi(
    makeRun({ variant: 'on', taskSolved: true, costUsd: 0.003, totalTokens: 3000 }),
    makeRun({ variant: 'off', taskSolved: false, costUsd: 0.002, totalTokens: 2000 })
  );
  assert.equal(rescued.roiVerdict, 'HIGH_ROI');
  assert.equal(rescued.solvedDelta, 1);

  const regressed = computeTechniqueRoi(
    makeRun({ variant: 'on', taskSolved: false, costUsd: 0.001, totalTokens: 1000 }),
    makeRun({ variant: 'off', taskSolved: true, costUsd: 0.003, totalTokens: 3000 })
  );
  assert.equal(regressed.roiVerdict, 'NET_COST');
  assert.equal(regressed.solvedDelta, -1);
});

test('computeTechniqueRoi flags POSITIVE for harness compaction and grounding gains', () => {
  const dedup = computeTechniqueRoi(
    makeRun({ variant: 'on', harnessCompactCalls: 6, harnessPreRoundCompacts: 1, totalTokens: 1300, costUsd: 0.001 }),
    makeRun({ variant: 'off', harnessCompactCalls: 11, harnessPreRoundCompacts: 6, totalTokens: 1300, costUsd: 0.001 })
  );
  assert.equal(dedup.roiVerdict, 'POSITIVE');
  assert.equal(dedup.deltaHarnessCompactCalls, -5);

  const grounded = computeTechniqueRoi(
    makeRun({ variant: 'on', noOpWritesDetected: 2, totalTokens: 1300, costUsd: 0.001 }),
    makeRun({ variant: 'off', noOpWritesDetected: 0, totalTokens: 1300, costUsd: 0.001 })
  );
  assert.equal(grounded.roiVerdict, 'POSITIVE');
});

test('computePortfolioRoi aggregates total savings and audit API spend accurately', () => {
  const r1 = computeTechniqueRoi(
    makeRun({ techniqueId: 1, variant: 'on', llmCalls: 3, totalTokens: 1000, costUsd: 0.001, wallClockMs: 2000 }),
    makeRun({ techniqueId: 1, variant: 'off', llmCalls: 6, totalTokens: 2000, costUsd: 0.002, wallClockMs: 4000 })
  );
  const r2 = computeTechniqueRoi(
    makeRun({ techniqueId: 2, variant: 'on', llmCalls: 2, totalTokens: 1000, costUsd: 0.001, wallClockMs: 1000 }),
    makeRun({ techniqueId: 2, variant: 'off', llmCalls: 4, totalTokens: 3000, costUsd: 0.003, wallClockMs: 3000 })
  );
  const p = computePortfolioRoi([r1, r2]);
  assert.equal(p.totalOnTokens, 2000);
  assert.equal(p.totalOffTokens, 5000);
  assert.equal(p.tokenSavingsPct, 60);
  assert.equal(p.totalSavedUsd, 0.003);
  assert.equal(p.callsSaved, 5);
  assert.equal(p.auditApiSpendUsd, 0.007);
});
