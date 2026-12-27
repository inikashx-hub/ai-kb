/**
 * Pure ROI & empirical Time/Space complexity metrics for the 5-idea
 * AI Studio Playground audit. Zero external dependencies, zero `any`.
 */

export type RoiVerdict = 'HIGH_ROI' | 'POSITIVE' | 'NEUTRAL' | 'NET_COST';

export interface IdeaUsageMetrics {
  llmCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  costUsd: number;
  wallClockMs: number;
  firstTokenMs: number | null;
  payloadBytes: number;
}

export interface IdeaQualityMetrics {
  taskPassed: boolean;
  accuracyOrScore: number;
  accuracyLabel: string;
  secondaryMetrics: Record<string, number | string | boolean>;
}

export interface IdeaRunRecord {
  ideaId: number;
  name: string;
  moduleFile: string;
  references: string;
  variant: 'on' | 'off';
  usage: IdeaUsageMetrics;
  quality: IdeaQualityMetrics;
  notes: string[];
}

export interface ComplexitySample {
  inputSize: number;
  durationUs: number;
  heapDeltaBytes: number;
  outputBytes: number;
}

export interface ComplexityBenchmarkReport {
  ideaId: number;
  operation: string;
  analyticalTime: string;
  analyticalSpace: string;
  boundedCap: string;
  samples: ComplexitySample[];
  empiricalTimeExponent: number;
  empiricalTimeClass: string;
  peakDurationUs: number;
  peakHeapDeltaBytes: number;
  finding: string;
}

export interface IdeaRoiSummary {
  ideaId: number;
  name: string;
  moduleFile: string;
  references: string;
  on: IdeaRunRecord;
  off: IdeaRunRecord;
  deltaTokens: number;
  tokenSavingsPct: number;
  deltaCostUsd: number;
  costSavingsPct: number;
  deltaWallClockMs: number;
  latencySavingsPct: number;
  deltaLlmCalls: number;
  deltaPayloadBytes: number;
  payloadSavingsPct: number;
  qualityDelta: number;
  verdict: RoiVerdict;
  verdictReason: string;
  complexity: ComplexityBenchmarkReport[];
}

export interface PortfolioAuditSummary {
  totalOnTokens: number;
  totalOffTokens: number;
  deltaTokens: number;
  tokenSavingsPct: number;
  totalOnCostUsd: number;
  totalOffCostUsd: number;
  savedCostUsd: number;
  costSavingsPct: number;
  totalOnCalls: number;
  totalOffCalls: number;
  callsSaved: number;
  totalOnMs: number;
  totalOffMs: number;
  latencySavingsPct: number;
  passedOn: number;
  passedOff: number;
  totalAuditSpendUsd: number;
  totalAuditTokens: number;
  totalAuditCalls: number;
  costSavedPer1kWorkflowsUsd: number;
}

export function round2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function round4(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10_000) / 10_000 : 0;
}

export function round6(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1_000_000) / 1_000_000 : 0;
}

export function pctSaved(baselineVal: number, treatmentVal: number): number {
  if (!Number.isFinite(baselineVal) || baselineVal <= 0) return 0;
  return round2(((baselineVal - treatmentVal) / baselineVal) * 100);
}

/**
 * Fits log(time) = a + b * log(n) via ordinary least squares to estimate the
 * empirical scaling exponent `b` (0 ≈ O(1), 1 ≈ O(n), 2 ≈ O(n^2)).
 */
export function fitScalingExponent(samples: readonly ComplexitySample[]): number {
  const valid = samples.filter((s) => s.inputSize > 0 && s.durationUs > 0);
  if (valid.length < 2) return 0;

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  const k = valid.length;

  for (const s of valid) {
    const x = Math.log(s.inputSize);
    const y = Math.log(Math.max(0.01, s.durationUs));
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denom = k * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) return 0;
  return round2((k * sumXY - sumX * sumY) / denom);
}

export function classifyScalingExponent(exponent: number): string {
  if (exponent < 0.25) return 'O(1) constant / capped';
  if (exponent < 0.75) return 'O(log n) / sub-linear';
  if (exponent < 1.35) return 'O(n) / O(n log n) linear-ish';
  if (exponent < 1.75) return 'O(n^1.5) super-linear';
  return 'O(n^2) quadratic';
}

export function summarizeIdeaRoi(
  on: IdeaRunRecord,
  off: IdeaRunRecord,
  complexity: ComplexityBenchmarkReport[]
): IdeaRoiSummary {
  const deltaTokens = on.usage.totalTokens - off.usage.totalTokens;
  const tokenSavingsPct = pctSaved(off.usage.totalTokens, on.usage.totalTokens);
  const deltaCostUsd = round6(on.usage.costUsd - off.usage.costUsd);
  const costSavingsPct = pctSaved(off.usage.costUsd, on.usage.costUsd);
  const deltaWallClockMs = round2(on.usage.wallClockMs - off.usage.wallClockMs);
  const latencySavingsPct = pctSaved(off.usage.wallClockMs, on.usage.wallClockMs);
  const deltaLlmCalls = on.usage.llmCalls - off.usage.llmCalls;
  const deltaPayloadBytes = on.usage.payloadBytes - off.usage.payloadBytes;
  const payloadSavingsPct = pctSaved(off.usage.payloadBytes, on.usage.payloadBytes);
  const qualityDelta = round2(on.quality.accuracyOrScore - off.quality.accuracyOrScore);

  const solvedDelta = (on.quality.taskPassed ? 1 : 0) - (off.quality.taskPassed ? 1 : 0);

  let verdict: RoiVerdict = 'NEUTRAL';
  let verdictReason = '';

  if (solvedDelta < 0) {
    verdict = 'NET_COST';
    verdictReason = `Task check regressed (ON failed vs OFF passed) despite ${tokenSavingsPct.toFixed(1)}% token delta.`;
  } else if (solvedDelta > 0 && (costSavingsPct >= 0 || tokenSavingsPct >= -10)) {
    verdict = 'HIGH_ROI';
    verdictReason = `Enabled task correctness (OFF failed → ON passed) with ${costSavingsPct >= 0 ? `${costSavingsPct.toFixed(1)}% cost saved` : `${Math.abs(costSavingsPct).toFixed(1)}% marginal cost`}.`;
  } else if (costSavingsPct >= 25 || tokenSavingsPct >= 25) {
    verdict = 'HIGH_ROI';
    verdictReason = `Saved ${tokenSavingsPct.toFixed(1)}% tokens and ${costSavingsPct.toFixed(1)}% cost (${latencySavingsPct.toFixed(1)}% latency delta) with preserved/improved quality.`;
  } else if (
    solvedDelta > 0 ||
    costSavingsPct >= 8 ||
    tokenSavingsPct >= 8 ||
    qualityDelta >= 10 ||
    payloadSavingsPct >= 25
  ) {
    verdict = 'POSITIVE';
    const reasons: string[] = [];
    if (solvedDelta > 0) reasons.push('unlocked task correctness');
    if (tokenSavingsPct >= 8) reasons.push(`${tokenSavingsPct.toFixed(1)}% fewer tokens`);
    if (costSavingsPct >= 8) reasons.push(`${costSavingsPct.toFixed(1)}% lower cost`);
    if (payloadSavingsPct >= 25) reasons.push(`${payloadSavingsPct.toFixed(1)}% smaller payload`);
    if (qualityDelta >= 10) reasons.push(`+${qualityDelta} ${on.quality.accuracyLabel}`);
    verdictReason = `Measurable positive ROI: ${reasons.join(', ')}.`;
  } else if (costSavingsPct <= -20 && solvedDelta === 0 && qualityDelta <= 2) {
    verdict = 'NET_COST';
    verdictReason = `Added ${Math.abs(costSavingsPct).toFixed(1)}% cost with no meaningful quality gain.`;
  } else {
    verdict = 'NEUTRAL';
    verdictReason = `Small net delta (${tokenSavingsPct.toFixed(1)}% tokens, ${costSavingsPct.toFixed(1)}% cost, ${qualityDelta >= 0 ? '+' : ''}${qualityDelta} quality).`;
  }

  return {
    ideaId: on.ideaId,
    name: on.name,
    moduleFile: on.moduleFile,
    references: on.references,
    on,
    off,
    deltaTokens,
    tokenSavingsPct,
    deltaCostUsd,
    costSavingsPct,
    deltaWallClockMs,
    latencySavingsPct,
    deltaLlmCalls,
    deltaPayloadBytes,
    payloadSavingsPct,
    qualityDelta,
    verdict,
    verdictReason,
    complexity,
  };
}

export function computePortfolioAuditSummary(
  summaries: readonly IdeaRoiSummary[]
): PortfolioAuditSummary {
  const totalOnTokens = summaries.reduce((s, r) => s + r.on.usage.totalTokens, 0);
  const totalOffTokens = summaries.reduce((s, r) => s + r.off.usage.totalTokens, 0);
  const totalOnCostUsd = round6(summaries.reduce((s, r) => s + r.on.usage.costUsd, 0));
  const totalOffCostUsd = round6(summaries.reduce((s, r) => s + r.off.usage.costUsd, 0));
  const totalOnCalls = summaries.reduce((s, r) => s + r.on.usage.llmCalls, 0);
  const totalOffCalls = summaries.reduce((s, r) => s + r.off.usage.llmCalls, 0);
  const totalOnMs = round2(summaries.reduce((s, r) => s + r.on.usage.wallClockMs, 0));
  const totalOffMs = round2(summaries.reduce((s, r) => s + r.off.usage.wallClockMs, 0));
  const passedOn = summaries.filter((r) => r.on.quality.taskPassed).length;
  const passedOff = summaries.filter((r) => r.off.quality.taskPassed).length;
  const savedCostUsd = round6(totalOffCostUsd - totalOnCostUsd);

  return {
    totalOnTokens,
    totalOffTokens,
    deltaTokens: totalOnTokens - totalOffTokens,
    tokenSavingsPct: pctSaved(totalOffTokens, totalOnTokens),
    totalOnCostUsd,
    totalOffCostUsd,
    savedCostUsd,
    costSavingsPct: pctSaved(totalOffCostUsd, totalOnCostUsd),
    totalOnCalls,
    totalOffCalls,
    callsSaved: totalOffCalls - totalOnCalls,
    totalOnMs,
    totalOffMs,
    latencySavingsPct: pctSaved(totalOffMs, totalOnMs),
    passedOn,
    passedOff,
    totalAuditSpendUsd: round6(totalOnCostUsd + totalOffCostUsd),
    totalAuditTokens: totalOnTokens + totalOffTokens,
    totalAuditCalls: totalOnCalls + totalOffCalls,
    costSavedPer1kWorkflowsUsd: round4(savedCostUsd * 1000),
  };
}
