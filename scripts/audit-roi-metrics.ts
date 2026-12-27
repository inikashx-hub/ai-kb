export interface AuditRunMetrics {
  techniqueId: number;
  label: string;
  arxiv: string;
  variant: 'on' | 'off';
  llmCalls: number;
  toolCalls: number;
  roundsExecuted: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  costUsd: number;
  wallClockMs: number;
  harnessCompactCalls: number;
  harnessPreRoundCompacts: number;
  harnessPostRoundCompacts: number;
  harnessToolReallocs: number;
  harnessOverheadMs: number;
  completed: boolean;
  loopStopped: boolean;
  loopRecoveryAttempted: boolean;
  earlyStopReason: string;
  taskSolved: boolean;
  noOpWritesDetected: number;
  stagnationRounds: number;
  passedVerification: boolean;
  postPassRounds: number;
  sharedBudgetUsed: number | null;
  sharedBudgetLimit: number | null;
  finalTextPreview: string;
}

export interface TechniqueRoiSummary {
  techniqueId: number;
  label: string;
  arxiv: string;
  on: AuditRunMetrics;
  off: AuditRunMetrics;
  deltaLlmCalls: number;
  deltaToolCalls: number;
  deltaTokens: number;
  tokenSavingsPct: number;
  deltaCostUsd: number;
  costSavingsPct: number;
  deltaWallClockMs: number;
  latencySavingsPct: number;
  deltaHarnessCompactCalls: number;
  deltaHarnessOverheadMs: number;
  solvedDelta: number;
  roiVerdict: 'HIGH_ROI' | 'POSITIVE' | 'NEUTRAL' | 'NET_COST';
  verdictReason: string;
}

function round4(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10_000) / 10_000 : 0;
}

function round6(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1_000_000) / 1_000_000 : 0;
}

function round2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function pctSaved(offVal: number, onVal: number): number {
  if (!Number.isFinite(offVal) || offVal <= 0) return 0;
  return round4(((offVal - onVal) / offVal) * 100);
}

/**
 * Pure ROI calculation comparing a technique enabled ("on") vs ablated ("off").
 * Positive savingsPct means ON used fewer tokens/cost/latency than OFF.
 */
export function computeTechniqueRoi(
  on: AuditRunMetrics,
  off: AuditRunMetrics
): TechniqueRoiSummary {
  const deltaLlmCalls = on.llmCalls - off.llmCalls;
  const deltaToolCalls = on.toolCalls - off.toolCalls;
  const deltaTokens = on.totalTokens - off.totalTokens;
  const tokenSavingsPct = pctSaved(off.totalTokens, on.totalTokens);
  const deltaCostUsd = round6(on.costUsd - off.costUsd);
  const costSavingsPct = pctSaved(off.costUsd, on.costUsd);
  const deltaWallClockMs = round2(on.wallClockMs - off.wallClockMs);
  const latencySavingsPct = pctSaved(off.wallClockMs, on.wallClockMs);
  const deltaHarnessCompactCalls = on.harnessCompactCalls - off.harnessCompactCalls;
  const deltaHarnessOverheadMs = round2(on.harnessOverheadMs - off.harnessOverheadMs);
  const solvedDelta = (on.taskSolved ? 1 : 0) - (off.taskSolved ? 1 : 0);

  let roiVerdict: TechniqueRoiSummary['roiVerdict'] = 'NEUTRAL';
  let verdictReason = '';

  if (solvedDelta > 0) {
    roiVerdict = 'HIGH_ROI';
    verdictReason = `Rescued task success (solved ON vs failed OFF) with ${deltaLlmCalls >= 0 ? '+' : ''}${deltaLlmCalls} LLM calls and ${costSavingsPct >= 0 ? `${costSavingsPct.toFixed(1)}% cost saved` : `${Math.abs(costSavingsPct).toFixed(1)}% extra cost`}.`;
  } else if (solvedDelta < 0) {
    roiVerdict = 'NET_COST';
    verdictReason = `Regressed task success (failed ON vs solved OFF) despite ${tokenSavingsPct.toFixed(1)}% token savings.`;
  } else if (tokenSavingsPct >= 20 || costSavingsPct >= 20) {
    roiVerdict = 'HIGH_ROI';
    verdictReason = `Saved ${tokenSavingsPct.toFixed(1)}% tokens (${costSavingsPct.toFixed(1)}% cost, ${-deltaLlmCalls} fewer LLM calls) with equal task outcome.`;
  } else if (
    tokenSavingsPct >= 5 ||
    costSavingsPct >= 5 ||
    deltaHarnessCompactCalls < 0 ||
    on.noOpWritesDetected > off.noOpWritesDetected ||
    on.postPassRounds < off.postPassRounds
  ) {
    roiVerdict = 'POSITIVE';
    const notes: string[] = [];
    if (tokenSavingsPct >= 5) notes.push(`${tokenSavingsPct.toFixed(1)}% fewer tokens`);
    if (deltaHarnessCompactCalls < 0) notes.push(`${-deltaHarnessCompactCalls} fewer compactions`);
    if (on.noOpWritesDetected > off.noOpWritesDetected) notes.push(`caught ${on.noOpWritesDetected} no-op write(s)`);
    if (on.postPassRounds < off.postPassRounds) notes.push(`${off.postPassRounds - on.postPassRounds} fewer post-pass rounds`);
    verdictReason = `Measurable gain: ${notes.join(', ')}.`;
  } else if (costSavingsPct <= -15 && solvedDelta === 0) {
    roiVerdict = 'NET_COST';
    verdictReason = `Added ${Math.abs(costSavingsPct).toFixed(1)}% cost (${Math.abs(tokenSavingsPct).toFixed(1)}% more tokens) with no accuracy gain.`;
  } else {
    roiVerdict = 'NEUTRAL';
    verdictReason = `Minimal delta (${tokenSavingsPct.toFixed(1)}% tokens, ${deltaLlmCalls >= 0 ? '+' : ''}${deltaLlmCalls} LLM calls); outcome unchanged.`;
  }

  return {
    techniqueId: on.techniqueId,
    label: on.label,
    arxiv: on.arxiv,
    on,
    off,
    deltaLlmCalls,
    deltaToolCalls,
    deltaTokens,
    tokenSavingsPct,
    deltaCostUsd,
    costSavingsPct,
    deltaWallClockMs,
    latencySavingsPct,
    deltaHarnessCompactCalls,
    deltaHarnessOverheadMs,
    solvedDelta,
    roiVerdict,
    verdictReason,
  };
}

export function computePortfolioRoi(summaries: TechniqueRoiSummary[]) {
  const totalOnTokens = summaries.reduce((s, r) => s + r.on.totalTokens, 0);
  const totalOffTokens = summaries.reduce((s, r) => s + r.off.totalTokens, 0);
  const totalOnCostUsd = round6(summaries.reduce((s, r) => s + r.on.costUsd, 0));
  const totalOffCostUsd = round6(summaries.reduce((s, r) => s + r.off.costUsd, 0));
  const totalOnCalls = summaries.reduce((s, r) => s + r.on.llmCalls, 0);
  const totalOffCalls = summaries.reduce((s, r) => s + r.off.llmCalls, 0);
  const totalOnMs = round2(summaries.reduce((s, r) => s + r.on.wallClockMs, 0));
  const totalOffMs = round2(summaries.reduce((s, r) => s + r.off.wallClockMs, 0));
  const totalSolvedOn = summaries.filter(r => r.on.taskSolved).length;
  const totalSolvedOff = summaries.filter(r => r.off.taskSolved).length;
  const totalSavedUsd = round6(totalOffCostUsd - totalOnCostUsd);

  return {
    totalOnTokens,
    totalOffTokens,
    deltaTokens: totalOnTokens - totalOffTokens,
    tokenSavingsPct: pctSaved(totalOffTokens, totalOnTokens),
    totalOnCostUsd,
    totalOffCostUsd,
    totalSavedUsd,
    costSavingsPct: pctSaved(totalOffCostUsd, totalOnCostUsd),
    totalOnCalls,
    totalOffCalls,
    callsSaved: totalOffCalls - totalOnCalls,
    totalOnMs,
    totalOffMs,
    latencySavingsPct: pctSaved(totalOffMs, totalOnMs),
    totalSolvedOn,
    totalSolvedOff,
    auditApiSpendUsd: round6(totalOnCostUsd + totalOffCostUsd),
    auditApiTotalTokens: totalOnTokens + totalOffTokens,
    auditApiTotalCalls: totalOnCalls + totalOffCalls,
  };
}
