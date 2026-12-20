/**
 * Leave-One-Out Subsystem Ablation Runner & Verdict Engine for ai-kb (P0(2)).
 *
 * Toggles off Stratum, Assay, DRA, RETRACE, Ultracode, ELITE, and LEGO-RL
 * one by one against the real isolated git worktree harness (`coding-eval-runner.ts`)
 * and reports empirical pass@1, completion, cost, latency, and retry deltas
 * plus KEEP / PRUNE_CANDIDATE / NEUTRAL verdicts.
 */

import type {
  AutomatedEvalSuiteReport,
  EvalMode,
  RepoTaskCase,
  TerminalOpsCase,
} from '../../research/workspace/coding-eval-suite.js';
import {
  runAutomatedEvalSuite,
  type BlindVerifierCallback,
  type EvalSubsystemSignals,
  type RepoAgentRunnerContext,
  type RepoAgentRunnerOutput,
  type TerminalOpsRunnerContext,
  type TerminalOpsRunnerOutput,
} from './coding-eval-runner.js';
import {
  computeLiveEvalSummaryMetrics,
  type LiveEvalSummaryMetrics,
  type LiveEvalTaskTrace,
} from './coding-live-eval.js';

export const ABLATION_SUBSYSTEM_KEYS = [
  'stratum',
  'assay',
  'dra',
  'retrace',
  'ultracode',
  'elite',
  'legoRl',
] as const;

export type AblationSubsystemKey = (typeof ABLATION_SUBSYSTEM_KEYS)[number];

export interface HarnessAblationConfig extends Record<AblationSubsystemKey, boolean> {
  stratum: boolean;
  assay: boolean;
  dra: boolean;
  retrace: boolean;
  ultracode: boolean;
  elite: boolean;
  legoRl: boolean;
}

export interface AblationVariantSpec {
  id: string;
  label: string;
  ablatedSubsystem: AblationSubsystemKey | 'all' | 'none';
  config: HarnessAblationConfig;
}

export interface AblationVariantResult {
  id: string;
  label: string;
  ablatedSubsystem: AblationSubsystemKey | 'all' | 'none';
  config: HarnessAblationConfig;
  passAt1: number;
  completionRate: number;
  totalCostUsd: number;
  meanWallClockMs: number;
  meanRetriesPerTask: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  retraceCalls?: number;
  retraceCostUsd?: number;
  subsystemSignals?: EvalSubsystemSignals | null;
  report: AutomatedEvalSuiteReport;
  liveMetrics: LiveEvalSummaryMetrics | null;
}

export type AblationVerdictLabel = 'KEEP' | 'PRUNE_CANDIDATE' | 'NEUTRAL';

export interface AblationVerdict {
  subsystem: AblationSubsystemKey;
  passAt1Delta: number;
  completionDelta: number;
  costDeltaUsd: number;
  costDeltaPct: number;
  wallClockDeltaMs: number;
  latencyDeltaPct: number;
  retriesDelta: number;
  verdict: AblationVerdictLabel;
  reason: string;
}

export interface AblationVerdictThresholds {
  /** Minimum pass@1 / completion drop when disabled to flag KEEP (default 0.02 = 2 percentage points). */
  qualityDropKeepThreshold: number;
  /** Cost reduction fraction (e.g. 0.05 = 5% cheaper without subsystem) to flag PRUNE_CANDIDATE. */
  costSavingsPruneThreshold: number;
  /** Latency reduction fraction (e.g. 0.08 = 8% faster without subsystem) to flag PRUNE_CANDIDATE. */
  latencySavingsPruneThreshold: number;
  /** Cost increase fraction when disabled to flag KEEP (subsystem actually saves money). */
  costIncreaseKeepThreshold: number;
  /** Retry increase per task when disabled to flag KEEP. */
  retriesIncreaseKeepThreshold: number;
}

export interface CodingAblationReport {
  mode: 'reference' | 'live' | 'custom';
  createdAt: string;
  suites: Array<'repo' | 'terminal'>;
  baseline: AblationVariantResult;
  minimal: AblationVariantResult | null;
  variants: AblationVariantResult[];
  verdicts: AblationVerdict[];
  pruneCandidates: AblationSubsystemKey[];
  keepList: AblationSubsystemKey[];
  neutralList: AblationSubsystemKey[];
  evidenceNote: string;
}

const DEFAULT_THRESHOLDS: AblationVerdictThresholds = {
  qualityDropKeepThreshold: 0.02,
  costSavingsPruneThreshold: 0.05,
  latencySavingsPruneThreshold: 0.08,
  costIncreaseKeepThreshold: 0.1,
  retriesIncreaseKeepThreshold: 0.5,
};

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

function round6(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeSubsystemKey(raw: string): AblationSubsystemKey {
  const cleaned = raw.trim().toLowerCase().replace(/[-_]/g, '');
  if (cleaned === 'stratum') return 'stratum';
  if (cleaned === 'assay') return 'assay';
  if (cleaned === 'dra') return 'dra';
  if (cleaned === 'retrace') return 'retrace';
  if (cleaned === 'ultracode') return 'ultracode';
  if (cleaned === 'elite') return 'elite';
  if (cleaned === 'legorl') return 'legoRl';
  throw new Error(
    `Unknown ablation subsystem "${raw}". Valid keys: ${ABLATION_SUBSYSTEM_KEYS.join(', ')}.`
  );
}

export function normalizeAblationConfig(partial?: Partial<Record<string, boolean>>): HarnessAblationConfig {
  const src = partial ?? {};
  return {
    stratum: src.stratum !== false,
    assay: src.assay !== false,
    dra: src.dra !== false,
    retrace: src.retrace !== false,
    ultracode: src.ultracode !== false,
    elite: src.elite !== false,
    legoRl: src.legoRl !== false,
  };
}

export function parseAblationSpec(opts: {
  preset?: string;
  disable?: string[];
  enable?: string[];
}): HarnessAblationConfig {
  const preset = String(opts.preset || 'all').trim().toLowerCase();
  let cfg: HarnessAblationConfig;
  if (preset === 'all') {
    cfg = normalizeAblationConfig();
  } else if (preset === 'minimal') {
    cfg = {
      stratum: false,
      assay: false,
      dra: false,
      retrace: false,
      ultracode: false,
      elite: false,
      legoRl: false,
    };
  } else if (preset.startsWith('no-')) {
    const key = normalizeSubsystemKey(preset.slice(3));
    cfg = normalizeAblationConfig({ [key]: false });
  } else {
    throw new Error(`Unknown ablation preset "${preset}". Use "all", "minimal", or "no-<subsystem>".`);
  }

  for (const raw of opts.disable ?? []) {
    for (const part of raw.split(',')) {
      if (!part.trim()) continue;
      const key = normalizeSubsystemKey(part);
      cfg[key] = false;
    }
  }
  for (const raw of opts.enable ?? []) {
    for (const part of raw.split(',')) {
      if (!part.trim()) continue;
      const key = normalizeSubsystemKey(part);
      cfg[key] = true;
    }
  }
  return cfg;
}

export function buildLeaveOneOutVariants(opts: {
  only?: string[];
  includeMinimal?: boolean;
} = {}): AblationVariantSpec[] {
  const selectedKeys: AblationSubsystemKey[] =
    opts.only && opts.only.length > 0
      ? Array.from(
          new Set(
            opts.only
              .flatMap(s => s.split(','))
              .map(s => s.trim())
              .filter(Boolean)
              .map(normalizeSubsystemKey)
          )
        )
      : [...ABLATION_SUBSYSTEM_KEYS];

  const variants: AblationVariantSpec[] = [
    {
      id: 'baseline_all_on',
      label: 'Baseline (all on)',
      ablatedSubsystem: 'none',
      config: normalizeAblationConfig(),
    },
  ];

  for (const key of selectedKeys) {
    variants.push({
      id: `no_${key}`,
      label: `Without ${key}`,
      ablatedSubsystem: key,
      config: normalizeAblationConfig({ [key]: false }),
    });
  }

  if (opts.includeMinimal !== false) {
    variants.push({
      id: 'minimal_all_off',
      label: 'Minimal (all off)',
      ablatedSubsystem: 'all',
      config: parseAblationSpec({ preset: 'minimal' }),
    });
  }

  return variants;
}

export function computeAblationVerdict(
  baseline: Pick<AblationVariantResult, 'passAt1' | 'completionRate' | 'totalCostUsd' | 'meanWallClockMs' | 'meanRetriesPerTask'>,
  variant: Pick<AblationVariantResult, 'ablatedSubsystem' | 'passAt1' | 'completionRate' | 'totalCostUsd' | 'meanWallClockMs' | 'meanRetriesPerTask'>,
  thresholds?: Partial<AblationVerdictThresholds>
): AblationVerdict {
  const t: AblationVerdictThresholds = { ...DEFAULT_THRESHOLDS, ...(thresholds ?? {}) };
  if (variant.ablatedSubsystem === 'all' || variant.ablatedSubsystem === 'none') {
    throw new Error(
      `computeAblationVerdict requires a single ablated subsystem, got "${variant.ablatedSubsystem}".`
    );
  }
  const subsystem = variant.ablatedSubsystem;

  const passAt1Delta = round4(variant.passAt1 - baseline.passAt1);
  const completionDelta = round4(variant.completionRate - baseline.completionRate);
  const costDeltaUsd = round6(variant.totalCostUsd - baseline.totalCostUsd);
  const costDeltaPct =
    baseline.totalCostUsd > 0 ? round4((variant.totalCostUsd - baseline.totalCostUsd) / baseline.totalCostUsd) : 0;
  const wallClockDeltaMs = Math.round((variant.meanWallClockMs - baseline.meanWallClockMs) * 100) / 100;
  const latencyDeltaPct =
    baseline.meanWallClockMs > 0
      ? round4((variant.meanWallClockMs - baseline.meanWallClockMs) / baseline.meanWallClockMs)
      : 0;
  const retriesDelta = round4(variant.meanRetriesPerTask - baseline.meanRetriesPerTask);

  // Quality dropped when subsystem was turned off -> KEEP
  if (passAt1Delta < -t.qualityDropKeepThreshold || completionDelta < -t.qualityDropKeepThreshold) {
    return {
      subsystem,
      passAt1Delta,
      completionDelta,
      costDeltaUsd,
      costDeltaPct,
      wallClockDeltaMs,
      latencyDeltaPct,
      retriesDelta,
      verdict: 'KEEP',
      reason: `Disabling ${subsystem} reduced accuracy (pass@1 ${passAt1Delta >= 0 ? '+' : ''}${(passAt1Delta * 100).toFixed(1)}%, completion ${completionDelta >= 0 ? '+' : ''}${(completionDelta * 100).toFixed(1)}%).`,
    };
  }

  // Cost or retries spiked when subsystem was turned off -> KEEP
  if (costDeltaPct > t.costIncreaseKeepThreshold || retriesDelta >= t.retriesIncreaseKeepThreshold) {
    return {
      subsystem,
      passAt1Delta,
      completionDelta,
      costDeltaUsd,
      costDeltaPct,
      wallClockDeltaMs,
      latencyDeltaPct,
      retriesDelta,
      verdict: 'KEEP',
      reason: `Disabling ${subsystem} increased cost (${(costDeltaPct * 100).toFixed(1)}%) or retries (${retriesDelta >= 0 ? '+' : ''}${retriesDelta.toFixed(2)}/task).`,
    };
  }

  // Disabling kept/improved accuracy AND saved meaningful cost or latency -> PRUNE_CANDIDATE
  if (costDeltaPct <= -t.costSavingsPruneThreshold || latencyDeltaPct <= -t.latencySavingsPruneThreshold) {
    return {
      subsystem,
      passAt1Delta,
      completionDelta,
      costDeltaUsd,
      costDeltaPct,
      wallClockDeltaMs,
      latencyDeltaPct,
      retriesDelta,
      verdict: 'PRUNE_CANDIDATE',
      reason: `Disabling ${subsystem} preserved accuracy while saving cost (${(costDeltaPct * 100).toFixed(1)}%) / latency (${(latencyDeltaPct * 100).toFixed(1)}%).`,
    };
  }

  return {
    subsystem,
    passAt1Delta,
    completionDelta,
    costDeltaUsd,
    costDeltaPct,
    wallClockDeltaMs,
    latencyDeltaPct,
    retriesDelta,
    verdict: 'NEUTRAL',
    reason: `No statistically clear accuracy, cost, or latency change when disabling ${subsystem}.`,
  };
}

export interface RetraceUsageSink {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

function summarizeVariantRun(
  spec: AblationVariantSpec,
  report: AutomatedEvalSuiteReport,
  liveTraces: LiveEvalTaskTrace[],
  subsystemSignals: EvalSubsystemSignals | null,
  retraceSink: RetraceUsageSink
): AblationVariantResult {
  const liveMetrics = liveTraces.length > 0 ? computeLiveEvalSummaryMetrics(liveTraces) : null;
  const repoWall = report.repo?.meanWallClockMs ?? 0;
  const tbWall = report.terminal?.meanWallClockMs ?? 0;
  const wallCount = (report.repo ? 1 : 0) + (report.terminal ? 1 : 0);
  const meanWallClockMs =
    wallCount > 0 ? Math.round(((repoWall + tbWall) / wallCount) * 100) / 100 : 0;

  const baseCost = liveMetrics ? liveMetrics.totalCostUsd : report.repo?.totalCostUsd ?? 0;
  const totalCostUsd = round6(baseCost + retraceSink.costUsd);
  const totalInputTokens = (liveMetrics ? liveMetrics.totalInputTokens : 0) + retraceSink.inputTokens;
  const totalOutputTokens = (liveMetrics ? liveMetrics.totalOutputTokens : 0) + retraceSink.outputTokens;

  return {
    id: spec.id,
    label: spec.label,
    ablatedSubsystem: spec.ablatedSubsystem,
    config: spec.config,
    passAt1: report.repo?.passAt1 ?? 0,
    completionRate: report.terminal?.completionRate ?? 0,
    totalCostUsd,
    meanWallClockMs,
    meanRetriesPerTask: liveMetrics ? liveMetrics.meanRetriesPerTask : 0,
    totalInputTokens,
    totalOutputTokens,
    ...(retraceSink.calls > 0
      ? { retraceCalls: retraceSink.calls, retraceCostUsd: round6(retraceSink.costUsd) }
      : {}),
    subsystemSignals,
    report,
    liveMetrics,
  };
}

export async function runCodingAblationStudy(opts: {
  mode?: 'reference' | 'live' | 'custom';
  suites?: Array<'repo' | 'terminal'>;
  only?: string[];
  includeMinimal?: boolean;
  repoCases?: readonly RepoTaskCase[];
  terminalCases?: readonly TerminalOpsCase[];
  createAgentRunner?: (
    spec: AblationVariantSpec,
    traces: LiveEvalTaskTrace[]
  ) => (ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput | void>;
  createOpsRunner?: (
    spec: AblationVariantSpec,
    traces: LiveEvalTaskTrace[]
  ) => (ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput>;
  createBlindVerifier?: (
    spec: AblationVariantSpec,
    usageSink: RetraceUsageSink
  ) => BlindVerifierCallback | undefined;
  enableUltracode?: boolean;
  ultracodeK?: number;
  thresholds?: Partial<AblationVerdictThresholds>;
} = {}): Promise<CodingAblationReport> {
  const mode = opts.mode || 'reference';
  const suites: Array<'repo' | 'terminal'> =
    opts.suites && opts.suites.length > 0 ? opts.suites : ['repo', 'terminal'];
  const evalMode: EvalMode = mode === 'reference' ? 'reference' : 'custom';

  const plan = buildLeaveOneOutVariants({
    only: opts.only,
    includeMinimal: opts.includeMinimal,
  });

  const allResults: AblationVariantResult[] = [];
  for (const spec of plan) {
    const traces: LiveEvalTaskTrace[] = [];
    const retraceSink: RetraceUsageSink = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const agentRunnerFn = opts.createAgentRunner ? opts.createAgentRunner(spec, traces) : undefined;
    const opsRunnerFn = opts.createOpsRunner ? opts.createOpsRunner(spec, traces) : undefined;
    const blindVerifierFn = opts.createBlindVerifier ? opts.createBlindVerifier(spec, retraceSink) : undefined;
    const { report, subsystemSignals } = await runAutomatedEvalSuite({
      suites,
      mode: agentRunnerFn || opsRunnerFn ? 'custom' : evalMode,
      label: `ablation:${spec.id}`,
      ablation: { ...spec.config },
      blindVerifierFn,
      enableUltracode: opts.enableUltracode,
      ultracodeK: opts.ultracodeK,
      repoCases: opts.repoCases,
      terminalCases: opts.terminalCases,
      agentRunnerFn,
      opsRunnerFn,
    });
    allResults.push(summarizeVariantRun(spec, report, traces, subsystemSignals, retraceSink));
  }

  const baseline = allResults[0];
  const minimal = allResults.find(r => r.ablatedSubsystem === 'all') ?? null;
  const leaveOneOut = allResults.filter(
    r => r.ablatedSubsystem !== 'none' && r.ablatedSubsystem !== 'all'
  );

  const verdicts = leaveOneOut.map(v => computeAblationVerdict(baseline, v, opts.thresholds));
  const keepList = verdicts.filter(v => v.verdict === 'KEEP').map(v => v.subsystem);
  const pruneCandidates = verdicts
    .filter(v => v.verdict === 'PRUNE_CANDIDATE')
    .map(v => v.subsystem);
  const neutralList = verdicts.filter(v => v.verdict === 'NEUTRAL').map(v => v.subsystem);

  const evidenceNote =
    mode === 'reference'
      ? 'Reference-mode ablation measures harness wall-clock overhead only. Run with --mode live and an API key before deleting subsystems based on pass@1 or token cost.'
      : 'Live/custom-mode ablation compares empirical pass@1, completion, cost, retries, and wall-clock latency against the all-enabled baseline.';

  return {
    mode,
    createdAt: new Date().toISOString(),
    suites,
    baseline,
    minimal,
    variants: allResults,
    verdicts,
    pruneCandidates,
    keepList,
    neutralList,
    evidenceNote,
  };
}

export function formatAblationReportMarkdown(report: CodingAblationReport): string {
  const lines: string[] = [
    `# ai-kb Coding Agent Ablation Report (${report.mode})`,
    '',
    `> ${report.evidenceNote}`,
    '',
    '| Variant | pass@1 | Terminal | Avg ms | Cost ($) | Tokens (in/out) | Retries/task |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  for (const v of report.variants) {
    lines.push(
      `| ${v.label} | ${(v.passAt1 * 100).toFixed(1)}% | ${(v.completionRate * 100).toFixed(1)}% | ` +
        `${v.meanWallClockMs.toFixed(1)} | $${v.totalCostUsd.toFixed(5)} | ` +
        `${v.totalInputTokens}/${v.totalOutputTokens} | ${v.meanRetriesPerTask.toFixed(2)} |`
    );
  }

  lines.push('', '## Leave-One-Out Verdicts', '');
  lines.push('| Subsystem | Verdict | Δ pass@1 | Δ Terminal | Δ Latency | Δ Cost | Δ Retries | Reason |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');

  for (const vd of report.verdicts) {
    const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%`;
    lines.push(
      `| \`${vd.subsystem}\` | **${vd.verdict}** | ${fmtPct(vd.passAt1Delta)} | ${fmtPct(vd.completionDelta)} | ` +
        `${fmtPct(vd.latencyDeltaPct)} | ${fmtPct(vd.costDeltaPct)} | ` +
        `${vd.retriesDelta >= 0 ? '+' : ''}${vd.retriesDelta.toFixed(2)} | ${vd.reason} |`
    );
  }

  if (report.variants.some(v => v.subsystemSignals)) {
    lines.push('', '## Subsystem Activation Signals', '');
    lines.push('| Variant | Stratum chars | Assay (on/hits) | DRA calls | RETRACE | Ultracode | ELITE (att/acc) | LEGO-RL traj |');
    lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
    for (const v of report.variants) {
      const s = v.subsystemSignals;
      if (!s) continue;
      lines.push(
        `| ${v.label} | ${s.stratumPromptChars} | ${s.assayEnabled ? 'on' : 'off'}/${s.assayCacheHits} | ` +
          `${s.draFeedbackCalls} | ${s.retraceExecuted ? 'yes' : 'no'} | ${s.ultracodeAttempted ? 'yes' : 'no'} | ` +
          `${s.eliteAttempted ? 'yes' : 'no'}/${s.eliteAccepted ? 'yes' : 'no'} | ${s.legoRlTrajectories} |`
      );
    }
  }

  lines.push(
    '',
    `- **Keep:** ${report.keepList.length ? report.keepList.join(', ') : 'none'}`,
    `- **Prune candidates:** ${report.pruneCandidates.length ? report.pruneCandidates.join(', ') : 'none'}`,
    `- **Neutral:** ${report.neutralList.length ? report.neutralList.join(', ') : 'none'}`
  );
  return lines.join('\n') + '\n';
}
