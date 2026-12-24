import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyScalingExponent,
  computePortfolioAuditSummary,
  fitScalingExponent,
  pctSaved,
  summarizeIdeaRoi,
  type IdeaRunRecord,
} from './audit-5-metrics.ts';

function makeRecord(overrides: Partial<IdeaRunRecord> & { variant: 'on' | 'off' }): IdeaRunRecord {
  const { variant, ...rest } = overrides;
  return {
    ideaId: rest.ideaId ?? 1,
    name: rest.name ?? 'Test Idea',
    moduleFile: rest.moduleFile ?? 'src/research/studio/playground-patch.ts',
    references: rest.references ?? 'Test',
    variant,
    usage: rest.usage ?? {
      llmCalls: 1,
      inputTokens: 500,
      cachedInputTokens: 0,
      outputTokens: 100,
      thoughtTokens: 0,
      totalTokens: 600,
      costUsd: 0.0004,
      wallClockMs: 1000,
      firstTokenMs: null,
      payloadBytes: 1000,
    },
    quality: rest.quality ?? {
      taskPassed: true,
      accuracyOrScore: 80,
      accuracyLabel: 'score',
      secondaryMetrics: {},
    },
    notes: rest.notes ?? [],
  };
}

test('fitScalingExponent recovers O(1), O(n), and O(n^2) slopes accurately', () => {
  const constSamples = [10, 100, 1000, 10000].map((n) => ({
    inputSize: n,
    durationUs: 5,
    heapDeltaBytes: 0,
    outputBytes: 16,
  }));
  const expConst = fitScalingExponent(constSamples);
  assert.equal(expConst, 0);
  assert.equal(classifyScalingExponent(expConst), 'O(1) constant / capped');

  const linearSamples = [10, 100, 1000].map((n) => ({
    inputSize: n,
    durationUs: n * 2,
    heapDeltaBytes: n * 8,
    outputBytes: n,
  }));
  const expLinear = fitScalingExponent(linearSamples);
  assert.ok(expLinear >= 0.95 && expLinear <= 1.05, `expected ~1, got ${expLinear}`);
  assert.equal(classifyScalingExponent(expLinear), 'O(n) / O(n log n) linear-ish');

  const quadSamples = [10, 20, 40, 80].map((n) => ({
    inputSize: n,
    durationUs: n * n * 0.5,
    heapDeltaBytes: n * n * 4,
    outputBytes: n,
  }));
  const expQuad = fitScalingExponent(quadSamples);
  assert.ok(expQuad >= 1.95 && expQuad <= 2.05, `expected ~2, got ${expQuad}`);
  assert.equal(classifyScalingExponent(expQuad), 'O(n^2) quadratic');
});

test('summarizeIdeaRoi handles HIGH_ROI, POSITIVE, and NET_COST correctly', () => {
  assert.equal(pctSaved(1000, 250), 75);
  assert.equal(pctSaved(0, 100), 0);

  const high = summarizeIdeaRoi(
    makeRecord({
      variant: 'on',
      usage: {
        llmCalls: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        wallClockMs: 0.4,
        firstTokenMs: null,
        payloadBytes: 500,
      },
    }),
    makeRecord({ variant: 'off' }),
    []
  );
  assert.equal(high.verdict, 'HIGH_ROI');
  assert.equal(high.tokenSavingsPct, 100);
  assert.equal(high.costSavingsPct, 100);

  const regressed = summarizeIdeaRoi(
    makeRecord({
      variant: 'on',
      quality: { taskPassed: false, accuracyOrScore: 10, accuracyLabel: 'score', secondaryMetrics: {} },
    }),
    makeRecord({
      variant: 'off',
      quality: { taskPassed: true, accuracyOrScore: 90, accuracyLabel: 'score', secondaryMetrics: {} },
    }),
    []
  );
  assert.equal(regressed.verdict, 'NET_COST');

  const rescued = summarizeIdeaRoi(
    makeRecord({
      variant: 'on',
      quality: { taskPassed: true, accuracyOrScore: 95, accuracyLabel: 'score', secondaryMetrics: {} },
      usage: {
        llmCalls: 2,
        inputTokens: 520,
        cachedInputTokens: 0,
        outputTokens: 110,
        thoughtTokens: 0,
        totalTokens: 630,
        costUsd: 0.00043,
        wallClockMs: 900,
        firstTokenMs: null,
        payloadBytes: 400,
      },
    }),
    makeRecord({
      variant: 'off',
      quality: { taskPassed: false, accuracyOrScore: 0, accuracyLabel: 'score', secondaryMetrics: {} },
    }),
    []
  );
  assert.equal(rescued.verdict, 'HIGH_ROI');
});

test('computePortfolioAuditSummary aggregates totals and 1k-workflow savings', () => {
  const s1 = summarizeIdeaRoi(
    makeRecord({
      ideaId: 1,
      variant: 'on',
      usage: {
        llmCalls: 1,
        inputTokens: 200,
        cachedInputTokens: 50,
        outputTokens: 50,
        thoughtTokens: 0,
        totalTokens: 250,
        costUsd: 0.0002,
        wallClockMs: 500,
        firstTokenMs: null,
        payloadBytes: 200,
      },
    }),
    makeRecord({
      ideaId: 1,
      variant: 'off',
      usage: {
        llmCalls: 2,
        inputTokens: 800,
        cachedInputTokens: 0,
        outputTokens: 200,
        thoughtTokens: 0,
        totalTokens: 1000,
        costUsd: 0.001,
        wallClockMs: 1500,
        firstTokenMs: null,
        payloadBytes: 900,
      },
    }),
    []
  );

  const portfolio = computePortfolioAuditSummary([s1]);
  assert.equal(portfolio.tokenSavingsPct, 75);
  assert.equal(portfolio.costSavingsPct, 80);
  assert.equal(portfolio.callsSaved, 1);
  assert.equal(portfolio.costSavedPer1kWorkflowsUsd, 0.8);
  assert.equal(portfolio.totalAuditSpendUsd, 0.0012);
});
