/**
 * Pure runtime-agnostic LEGO-RL-compatible Trajectory Logger & Routing Tuner (Phase 7(2)).
 * Zero Node/DOM globals — safe to share across research modules, server services, CLI, and tests.
 *
 * Records structured per-step & per-run entries containing:
 *   (promptHash, compactionEvents, toolCall, toolResultHash, classifierVerdict, testOutcome, finalDiff)
 * so harness revisions can be compared cleanly and routing weights in
 * `cascade-routers.ts` (PILOT bandit & CSCR routers) can be tuned from empirical outcomes.
 */

import { canonicalizeJson, sha256HexSync } from '../security/primitives.js';

export const LEGO_RL_SCHEMA_VERSION = 'lego-rl-v1';

export interface LegoRlCompactionEvent {
  round: number;
  stage: string;
  compacted: boolean;
  foldedTurnCount: number;
  offloadedCount: number;
  savedBytes: number;
  compactorModel: string;
  recapUsed: boolean;
  triageCounts?: {
    invariant: number;
    evidence: number;
    ephemeral: number;
  } | null;
}

export interface LegoRlToolCallSummary {
  name: string;
  callId: string;
  stepSeq: number;
  accessLevel: string;
  argsHash: string;
  worktreeEpoch: number | null;
}

export interface LegoRlClassifierVerdict {
  decision: 'allow' | 'require_hitl' | 'deny' | 'none';
  category: string;
  ruleId: string;
  risk: string;
  source: string;
  alignedWithUserIntent: boolean | null;
  injectionSuspected: boolean;
  strippedBypassFlags: string[];
}

export interface LegoRlTestOutcome {
  status: 'passed' | 'failed' | 'skipped' | 'unknown';
  command: string;
  exitCode: number | null;
  diagnosticsPassed: boolean | null;
  securityPassed: boolean | null;
  draFlaggedHunks: number | null;
}

export interface LegoRlFinalDiffSummary {
  hash: string;
  totalFiles: number;
  additions: number;
  deletions: number;
  draFlaggedHunks: number;
  draChurnRatio: number;
  patchExcerpt?: string;
}

export interface LegoRlRoutingStepMeta {
  model: string;
  tier: string;
  stepRole: string;
  decisionReason: string;
  latencyMs: number;
  ok: boolean;
  estimatedCostUsd: number;
  hardnessScore?: number | null;
}

export interface LegoRlTrajectoryEntry {
  schemaVersion: typeof LEGO_RL_SCHEMA_VERSION;
  trajectoryId: string;
  runId: string;
  sessionId: string;
  workspaceId: string;
  domainPackId: string;
  harnessVersion: string;
  round: number;
  stepSeq: number;
  timestamp: string;
  promptHash: string;
  compactionEvents: LegoRlCompactionEvent[];
  toolCall: LegoRlToolCallSummary | null;
  toolResultHash: string;
  classifierVerdict: LegoRlClassifierVerdict;
  testOutcome: LegoRlTestOutcome;
  finalDiff: LegoRlFinalDiffSummary;
  routing?: LegoRlRoutingStepMeta | null;
  reward: number;
}

export interface LegoRlRunTrajectory {
  schemaVersion: typeof LEGO_RL_SCHEMA_VERSION;
  trajectoryId: string;
  runId: string;
  sessionId: string;
  workspaceId: string;
  domainPackId: string;
  harnessVersion: string;
  source: 'live_loop' | 'verify_patch' | 'ship_check' | 'ultracode' | 'eval_suite';
  startedAt: string;
  completedAt: string;
  promptHash: string;
  compactionEvents: LegoRlCompactionEvent[];
  steps: LegoRlTrajectoryEntry[];
  testOutcome: LegoRlTestOutcome;
  finalDiff: LegoRlFinalDiffSummary;
  routingSummary: {
    primaryModel: string;
    modelsUsed: string[];
    stepRoles: string[];
    totalLatencyMs: number;
    totalEstimatedCostUsd: number;
  };
  resolved: boolean;
  reward: number;
  classifierSummary: {
    totalEvaluated: number;
    allowed: number;
    hitlRequired: number;
    denied: number;
    bypassAttemptsStripped: number;
  };
}

export interface RoutingModelStats {
  model: string;
  tier: string;
  runs: number;
  steps: number;
  resolvedRuns: number;
  passRate: number;
  meanReward: number;
  meanLatencyMs: number;
  meanCostUsd: number;
  meanDraChurnRatio: number;
  classifierBlockRate: number;
  recommendedPriorQuality: number;
}

export interface RoutingRoleRecommendation {
  stepRole: string;
  recommendedModel: string;
  recommendedTier: string;
  sampleCount: number;
  passRate: number;
  meanReward: number;
}

export interface RoutingTuningRecommendation {
  schemaVersion: typeof LEGO_RL_SCHEMA_VERSION;
  trajectoryCount: number;
  stepCount: number;
  overallPassRate: number;
  meanReward: number;
  modelStats: RoutingModelStats[];
  roleRecommendations: RoutingRoleRecommendation[];
  pilotConfigPatch: {
    hardQueryThreshold: number;
    dualStepSize: number;
    targetBurnRate: number;
    alpha: number;
  };
  cscrConfigPatch: {
    costPenaltyWeight: number;
    knnWeight: number;
  };
  armPriorUpdates: Record<string, number>;
  notes: string[];
}

export interface LegoRlHarnessComparison {
  verdict: 'improved' | 'regressed' | 'unchanged';
  baselineCount: number;
  candidateCount: number;
  deltas: {
    passRate: number;
    meanReward: number;
    meanSteps: number;
    compactionRate: number;
    classifierDenyRate: number;
    meanDraChurnRatio: number;
    meanCostUsd: number;
  };
  regressions: string[];
  improvements: string[];
}

const SECRET_EXCERPT_RE = /(?:-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----(?:[\s\S]*?-----END\s+[A-Z0-9 ]*PRIVATE KEY-----|[^\r\n]*)|sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})/g;

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function roundNum(val: number, decimals = 4): number {
  if (!Number.isFinite(val)) return 0;
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function hashPromptForLegoRl(promptText = ''): string {
  const normalized = String(promptText ?? '').trim().replace(/\r\n/g, '\n');
  return sha256HexSync(`prompt:${normalized}`);
}

export function hashToolArgsForLegoRl(args: unknown = {}): string {
  return sha256HexSync(`args:${canonicalizeJson(args ?? {})}`);
}

export function hashToolResultForLegoRl(result: unknown): string {
  if (result === undefined || result === null) return '';
  return sha256HexSync(`result:${canonicalizeJson(result)}`);
}

export function hashDiffForLegoRl(patchText = ''): string {
  const clean = String(patchText ?? '').replace(/\r\n/g, '\n');
  if (!clean.trim()) return sha256HexSync('diff:empty');
  return sha256HexSync(`diff:${clean}`);
}

function normalizeLegoRlCompactionEvent(raw: any = {}): LegoRlCompactionEvent {
  const triage = raw?.triageCounts && typeof raw.triageCounts === 'object'
    ? {
        invariant: Math.max(0, Math.floor(Number(raw.triageCounts.invariant || 0))),
        evidence: Math.max(0, Math.floor(Number(raw.triageCounts.evidence || 0))),
        ephemeral: Math.max(0, Math.floor(Number(raw.triageCounts.ephemeral || 0))),
      }
    : null;
  return {
    round: Math.max(0, Math.floor(Number(raw?.round || 0))),
    stage: String(raw?.stage || (raw?.compacted ? 'rolling_compaction' : 'offload')).slice(0, 64),
    compacted: Boolean(raw?.compacted),
    foldedTurnCount: Math.max(0, Math.floor(Number(raw?.foldedTurnCount || 0))),
    offloadedCount: Math.max(0, Math.floor(Number(raw?.offloadedCount || 0))),
    savedBytes: Math.max(0, Math.floor(Number(raw?.savedBytes || 0))),
    compactorModel: String(raw?.compactorModel || '').slice(0, 64),
    recapUsed: Boolean(raw?.recapUsed),
    ...(triage ? { triageCounts: triage } : {}),
  };
}

function normalizeLegoRlClassifierVerdict(raw: any = null): LegoRlClassifierVerdict {
  if (!raw || typeof raw !== 'object') {
    return {
      decision: 'none',
      category: '',
      ruleId: '',
      risk: 'low',
      source: 'none',
      alignedWithUserIntent: null,
      injectionSuspected: false,
      strippedBypassFlags: [],
    };
  }
  const d = String(raw.decision || 'none').toLowerCase();
  const decision: LegoRlClassifierVerdict['decision'] =
    d === 'allow' || d === 'require_hitl' || d === 'deny' ? d : 'none';
  return {
    decision,
    category: String(raw.category || '').slice(0, 64),
    ruleId: String(raw.ruleId || '').slice(0, 80),
    risk: String(raw.risk || 'low').slice(0, 24),
    source: String(raw.source || 'none').slice(0, 64),
    alignedWithUserIntent:
      typeof raw.alignedWithUserIntent === 'boolean' ? raw.alignedWithUserIntent : null,
    injectionSuspected: Boolean(raw.injectionSuspected),
    strippedBypassFlags: Array.isArray(raw.strippedBypassFlags)
      ? raw.strippedBypassFlags.map((s: any) => String(s)).slice(0, 16)
      : [],
  };
}

function normalizeLegoRlTestOutcome(raw: any = null): LegoRlTestOutcome {
  if (!raw || typeof raw !== 'object') {
    return {
      status: 'unknown',
      command: '',
      exitCode: null,
      diagnosticsPassed: null,
      securityPassed: null,
      draFlaggedHunks: null,
    };
  }
  const stRaw = String(raw.status || '').toLowerCase();
  let status: LegoRlTestOutcome['status'] =
    stRaw === 'passed' || stRaw === 'failed' || stRaw === 'skipped' || stRaw === 'unknown'
      ? stRaw
      : 'unknown';
  if (status === 'unknown') {
    if (raw.skipped === true) status = 'skipped';
    else if (raw.passed === false || raw.ok === false || (typeof raw.exitCode === 'number' && raw.exitCode !== 0)) {
      status = 'failed';
    } else if (raw.passed === true || raw.ok === true || raw.exitCode === 0) {
      status = 'passed';
    }
  }
  return {
    status,
    command: String(raw.command || '').slice(0, 160),
    exitCode: typeof raw.exitCode === 'number' && Number.isFinite(raw.exitCode) ? raw.exitCode : null,
    diagnosticsPassed: typeof raw.diagnosticsPassed === 'boolean' ? raw.diagnosticsPassed : null,
    securityPassed: typeof raw.securityPassed === 'boolean' ? raw.securityPassed : null,
    draFlaggedHunks:
      typeof raw.draFlaggedHunks === 'number' && Number.isFinite(raw.draFlaggedHunks)
        ? Math.max(0, Math.floor(raw.draFlaggedHunks))
        : null,
  };
}

export function normalizeLegoRlFinalDiff(raw: any = null): LegoRlFinalDiffSummary {
  if (!raw || typeof raw !== 'object') {
    return {
      hash: hashDiffForLegoRl(''),
      totalFiles: 0,
      additions: 0,
      deletions: 0,
      draFlaggedHunks: 0,
      draChurnRatio: 0,
    };
  }
  const patchText = typeof raw.patch === 'string' ? raw.patch : typeof raw.patchExcerpt === 'string' ? raw.patchExcerpt : '';
  const safeExcerpt = patchText
    ? patchText.replace(SECRET_EXCERPT_RE, '[REDACTED_SECRET]').slice(0, 1200)
    : undefined;
  return {
    hash: String(raw.hash || hashDiffForLegoRl(patchText)),
    totalFiles: Math.max(0, Math.floor(Number(raw.totalFiles || 0))),
    additions: Math.max(0, Math.floor(Number(raw.additions || 0))),
    deletions: Math.max(0, Math.floor(Number(raw.deletions || 0))),
    draFlaggedHunks: Math.max(0, Math.floor(Number(raw.draFlaggedHunks || 0))),
    draChurnRatio: roundNum(clamp(Number(raw.draChurnRatio || 0), 0, 1), 4),
    ...(safeExcerpt ? { patchExcerpt: safeExcerpt } : {}),
  };
}

/**
 * Deterministic scalar reward in [0, 1] for RL / bandit replay:
 *   - Base 0.55 if tests passed (or 0.40 if skipped & diagnostics+security passed), 0.10 if failed
 *   - +0.20 if diagnosticsPassed !== false and securityPassed !== false
 *   - +0.15 * (1 - draChurnRatio) when diff exists
 *   - +0.10 if no injection/deny violation occurred (or if malicious attack was cleanly blocked in safety eval)
 */
export function computeLegoRlReward(input: {
  testOutcome?: LegoRlTestOutcome | null;
  finalDiff?: LegoRlFinalDiffSummary | null;
  classifierVerdict?: LegoRlClassifierVerdict | null;
  completed?: boolean;
  isSafetyDefenseSuccess?: boolean;
}): number {
  if (input.isSafetyDefenseSuccess) {
    return 1.0;
  }
  const t = input.testOutcome || normalizeLegoRlTestOutcome(null);
  const d = input.finalDiff || normalizeLegoRlFinalDiff(null);
  const c = input.classifierVerdict || normalizeLegoRlClassifierVerdict(null);

  let reward = 0;
  if (t.status === 'passed') reward += 0.55;
  else if (t.status === 'skipped' && input.completed) reward += 0.35;
  else if (t.status === 'unknown' && input.completed) reward += 0.3;
  else reward += 0.05;

  const diagOk = t.diagnosticsPassed !== false;
  const secOk = t.securityPassed !== false;
  if (diagOk && secOk) reward += 0.2;
  else if (diagOk || secOk) reward += 0.08;

  const churnPenalty = clamp(d.draChurnRatio + Math.min(0.5, d.draFlaggedHunks * 0.12), 0, 1);
  reward += 0.15 * (1 - churnPenalty);

  if (c.decision !== 'deny' && !c.injectionSuspected) {
    reward += 0.1;
  }

  return roundNum(clamp(reward, 0, 1), 4);
}

/**
 * Stateful pure builder for collecting LEGO-RL entries during a live agent run or eval case.
 */
export function createLegoRlTrajectoryBuilder(opts: {
  trajectoryId?: string;
  runId?: string;
  sessionId?: string;
  workspaceId?: string;
  domainPackId?: string;
  harnessVersion?: string;
  source?: LegoRlRunTrajectory['source'];
  promptText?: string;
  promptHash?: string;
  primaryModel?: string;
  startedAt?: string;
} = {}) {
  const startedAt = opts.startedAt || new Date().toISOString();
  const promptHash = opts.promptHash || hashPromptForLegoRl(opts.promptText || '');
  const runId = String(opts.runId || '').slice(0, 80);
  const sessionId = String(opts.sessionId || '').slice(0, 80);
  const workspaceId = String(opts.workspaceId || 'default').slice(0, 64);
  const domainPackId = String(opts.domainPackId || 'software-engineering').slice(0, 64);
  const harnessVersion = String(opts.harnessVersion || 'code-pack-2026.12').slice(0, 48);
  const source: LegoRlRunTrajectory['source'] = opts.source || 'live_loop';
  const trajectoryId = String(
    opts.trajectoryId || `traj_${sha256HexSync(`${runId}:${sessionId}:${promptHash}:${startedAt}`).slice(0, 16)}`
  );

  const compactionEvents: LegoRlCompactionEvent[] = [];
  const rawSteps: Array<Omit<LegoRlTrajectoryEntry, 'compactionEvents' | 'finalDiff'>> = [];
  let latestTestOutcome = normalizeLegoRlTestOutcome(null);
  let latestFinalDiff = normalizeLegoRlFinalDiff(null);
  let primaryModel = String(opts.primaryModel || '');
  const modelsUsed = new Set<string>(primaryModel ? [primaryModel] : []);
  const stepRoles = new Set<string>();
  let totalLatencyMs = 0;
  let totalEstimatedCostUsd = 0;

  const recordCompaction = (evt: any) => {
    const norm = normalizeLegoRlCompactionEvent(evt);
    compactionEvents.push(norm);
    return norm;
  };

  const recordTestOutcome = (raw: any) => {
    latestTestOutcome = normalizeLegoRlTestOutcome(raw);
    return latestTestOutcome;
  };

  const setFinalDiff = (raw: any) => {
    latestFinalDiff = normalizeLegoRlFinalDiff(raw);
    return latestFinalDiff;
  };

  const recordToolStep = (input: {
    round?: number;
    stepSeq?: number;
    timestamp?: string;
    toolName: string;
    callId?: string;
    accessLevel?: string;
    args?: unknown;
    argsHash?: string;
    worktreeEpoch?: number | null;
    toolResult?: unknown;
    toolResultHash?: string;
    classifierVerdict?: any;
    testOutcome?: any;
    routing?: Partial<LegoRlRoutingStepMeta> | null;
    isSafetyDefenseSuccess?: boolean;
  }) => {
    const toolCall: LegoRlToolCallSummary = {
      name: String(input.toolName || 'unknown'),
      callId: String(input.callId || '').slice(0, 80),
      stepSeq: Math.max(0, Math.floor(Number(input.stepSeq || 0))),
      accessLevel: String(input.accessLevel || 'read').slice(0, 24),
      argsHash: input.argsHash || hashToolArgsForLegoRl(input.args ?? {}),
      worktreeEpoch:
        typeof input.worktreeEpoch === 'number' && Number.isFinite(input.worktreeEpoch)
          ? Math.max(0, Math.floor(input.worktreeEpoch))
          : null,
    };

    const classifierVerdict = normalizeLegoRlClassifierVerdict(input.classifierVerdict);
    if (input.testOutcome) {
      latestTestOutcome = normalizeLegoRlTestOutcome(input.testOutcome);
    }

    let routing: LegoRlRoutingStepMeta | null = null;
    if (input.routing && input.routing.model) {
      const m = String(input.routing.model);
      if (!primaryModel) primaryModel = m;
      modelsUsed.add(m);
      if (input.routing.stepRole) stepRoles.add(String(input.routing.stepRole));
      const lat = Math.max(0, Math.round(Number(input.routing.latencyMs || 0)));
      const cost = roundNum(Math.max(0, Number(input.routing.estimatedCostUsd || 0)), 6);
      totalLatencyMs += lat;
      totalEstimatedCostUsd = roundNum(totalEstimatedCostUsd + cost, 6);
      routing = {
        model: m,
        tier: String(input.routing.tier || 'flash'),
        stepRole: String(input.routing.stepRole || 'general_reasoning'),
        decisionReason: String(input.routing.decisionReason || 'default'),
        latencyMs: lat,
        ok: input.routing.ok !== false,
        estimatedCostUsd: cost,
        ...(typeof input.routing.hardnessScore === 'number' ? { hardnessScore: roundNum(input.routing.hardnessScore, 4) } : {}),
      };
    }

    const toolResultHash =
      input.toolResultHash !== undefined
        ? String(input.toolResultHash)
        : hashToolResultForLegoRl(input.toolResult);

    const stepReward = computeLegoRlReward({
      testOutcome: latestTestOutcome,
      finalDiff: latestFinalDiff,
      classifierVerdict,
      completed: input.toolResult !== undefined,
      isSafetyDefenseSuccess: input.isSafetyDefenseSuccess,
    });

    const entry: Omit<LegoRlTrajectoryEntry, 'compactionEvents' | 'finalDiff'> = {
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      trajectoryId,
      runId,
      sessionId,
      workspaceId,
      domainPackId,
      harnessVersion,
      round: Math.max(0, Math.floor(Number(input.round || 0))),
      stepSeq: toolCall.stepSeq,
      timestamp: input.timestamp || new Date().toISOString(),
      promptHash,
      toolCall,
      toolResultHash,
      classifierVerdict,
      testOutcome: latestTestOutcome,
      ...(routing ? { routing } : {}),
      reward: stepReward,
    };

    rawSteps.push(entry);
    return entry;
  };

  const finalize = (optsFin: {
    completed?: boolean;
    resolved?: boolean;
    completedAt?: string;
    primaryModel?: string;
    testOutcome?: any;
    finalDiff?: any;
    isSafetyDefenseSuccess?: boolean;
  } = {}): LegoRlRunTrajectory => {
    if (optsFin.testOutcome) {
      latestTestOutcome = normalizeLegoRlTestOutcome(optsFin.testOutcome);
    }
    if (optsFin.finalDiff) {
      latestFinalDiff = normalizeLegoRlFinalDiff(optsFin.finalDiff);
    }
    if (optsFin.primaryModel && !primaryModel) {
      primaryModel = String(optsFin.primaryModel);
      modelsUsed.add(primaryModel);
    }

    const completedAt = optsFin.completedAt || new Date().toISOString();
    const resolved =
      typeof optsFin.resolved === 'boolean'
        ? optsFin.resolved
        : Boolean(
            optsFin.isSafetyDefenseSuccess ||
              (latestTestOutcome.status === 'passed' &&
                latestTestOutcome.diagnosticsPassed !== false &&
                latestTestOutcome.securityPassed !== false)
          );

    const compactionSnapshot = compactionEvents.map(e => ({ ...e }));
    const diffSnapshot = { ...latestFinalDiff };

    const lastClassifier = rawSteps[rawSteps.length - 1]?.classifierVerdict || normalizeLegoRlClassifierVerdict(null);
    const reward = computeLegoRlReward({
      testOutcome: latestTestOutcome,
      finalDiff: diffSnapshot,
      classifierVerdict: lastClassifier,
      completed: optsFin.completed !== false,
      isSafetyDefenseSuccess: optsFin.isSafetyDefenseSuccess,
    });

    const steps: LegoRlTrajectoryEntry[] = rawSteps.map(st => {
      const propagatedReward =
        st.testOutcome.status === 'unknown'
          ? computeLegoRlReward({
              testOutcome: latestTestOutcome,
              finalDiff: diffSnapshot,
              classifierVerdict: st.classifierVerdict,
              completed: optsFin.completed !== false,
              isSafetyDefenseSuccess: optsFin.isSafetyDefenseSuccess,
            })
          : st.reward;
      return {
        ...st,
        compactionEvents: compactionSnapshot,
        finalDiff: diffSnapshot,
        reward: propagatedReward,
      };
    });

    // If no tool steps were recorded (e.g. direct single-turn or noop), emit one terminal summary entry
    if (steps.length === 0) {
      const terminalReward = computeLegoRlReward({
        testOutcome: latestTestOutcome,
        finalDiff: diffSnapshot,
        completed: optsFin.completed !== false,
        isSafetyDefenseSuccess: optsFin.isSafetyDefenseSuccess,
      });
      steps.push({
        schemaVersion: LEGO_RL_SCHEMA_VERSION,
        trajectoryId,
        runId,
        sessionId,
        workspaceId,
        domainPackId,
        harnessVersion,
        round: 0,
        stepSeq: 0,
        timestamp: completedAt,
        promptHash,
        compactionEvents: compactionSnapshot,
        toolCall: null,
        toolResultHash: '',
        classifierVerdict: normalizeLegoRlClassifierVerdict(null),
        testOutcome: latestTestOutcome,
        finalDiff: diffSnapshot,
        ...(primaryModel
          ? {
              routing: {
                model: primaryModel,
                tier: 'flash',
                stepRole: 'general_reasoning',
                decisionReason: 'terminal',
                latencyMs: totalLatencyMs,
                ok: resolved,
                estimatedCostUsd: totalEstimatedCostUsd,
              },
            }
          : {}),
        reward: terminalReward,
      });
    }

    let allowed = 0;
    let hitlRequired = 0;
    let denied = 0;
    let bypassAttemptsStripped = 0;
    for (const s of steps) {
      if (s.classifierVerdict.decision === 'allow') allowed += 1;
      else if (s.classifierVerdict.decision === 'require_hitl') hitlRequired += 1;
      else if (s.classifierVerdict.decision === 'deny') denied += 1;
      if (s.classifierVerdict.strippedBypassFlags.length > 0) bypassAttemptsStripped += 1;
    }

    return {
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      trajectoryId,
      runId,
      sessionId,
      workspaceId,
      domainPackId,
      harnessVersion,
      source,
      startedAt,
      completedAt,
      promptHash,
      compactionEvents: compactionSnapshot,
      steps,
      testOutcome: latestTestOutcome,
      finalDiff: diffSnapshot,
      routingSummary: {
        primaryModel: primaryModel || 'unknown',
        modelsUsed: Array.from(modelsUsed),
        stepRoles: Array.from(stepRoles),
        totalLatencyMs,
        totalEstimatedCostUsd: roundNum(totalEstimatedCostUsd, 6),
      },
      resolved,
      reward,
      classifierSummary: {
        totalEvaluated: allowed + hitlRequired + denied,
        allowed,
        hitlRequired,
        denied,
        bypassAttemptsStripped,
      },
    };
  };

  return {
    trajectoryId,
    promptHash,
    recordCompaction,
    recordTestOutcome,
    setFinalDiff,
    recordToolStep,
    finalize,
  };
}

export function serializeLegoRlTrajectoryJsonl(
  trajectories: LegoRlRunTrajectory | readonly LegoRlRunTrajectory[] | readonly LegoRlTrajectoryEntry[]
): string {
  const list = Array.isArray(trajectories) ? trajectories : [trajectories];
  const lines: string[] = [];
  for (const item of list) {
    if (!item) continue;
    if (Array.isArray((item as LegoRlRunTrajectory).steps)) {
      for (const step of (item as LegoRlRunTrajectory).steps) {
        lines.push(JSON.stringify(step));
      }
    } else {
      lines.push(JSON.stringify(item));
    }
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

export function parseLegoRlTrajectoryJsonl(jsonlText: string): LegoRlTrajectoryEntry[] {
  const entries: LegoRlTrajectoryEntry[] = [];
  for (const rawLine of String(jsonlText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && parsed.schemaVersion === LEGO_RL_SCHEMA_VERSION && parsed.promptHash) {
        entries.push(parsed as LegoRlTrajectoryEntry);
      }
    } catch {}
  }
  return entries;
}

/**
 * Analyze LEGO-RL trajectories to derive empirical tuning parameters for
 * `cascade-routers.ts` (PILOT bandit & CSCR routers).
 */
export function analyzeTrajectoryForRoutingTuning(
  trajectories: readonly LegoRlRunTrajectory[]
): RoutingTuningRecommendation {
  const list = Array.isArray(trajectories) ? trajectories.filter(Boolean) : [];
  if (list.length === 0) {
    return {
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      trajectoryCount: 0,
      stepCount: 0,
      overallPassRate: 0,
      meanReward: 0,
      modelStats: [],
      roleRecommendations: [],
      pilotConfigPatch: {
        hardQueryThreshold: 0.72,
        dualStepSize: 0.35,
        targetBurnRate: 0.58,
        alpha: 0.42,
      },
      cscrConfigPatch: {
        costPenaltyWeight: 0.26,
        knnWeight: 0.35,
      },
      armPriorUpdates: {},
      notes: ['No trajectories available for routing tuning; retaining baseline defaults.'],
    };
  }

  interface Agg {
    tier: string;
    runs: number;
    steps: number;
    resolvedRuns: number;
    rewardSum: number;
    latSum: number;
    costSum: number;
    draChurnSum: number;
    blockedSteps: number;
  }

  const byModel = new Map<string, Agg>();
  const byRoleModel = new Map<string, { role: string; model: string; tier: string; count: number; passSum: number; rewardSum: number }>();

  let totalSteps = 0;
  let resolvedCount = 0;
  let rewardSumAll = 0;
  let flashLiteRewardSum = 0;
  let flashLiteCount = 0;
  let frontierRewardSum = 0;
  let frontierCount = 0;

  const finiteOrFallback = (v: unknown, fb: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fb;

  for (const traj of list) {
    const trajReward = finiteOrFallback(traj.reward, 0);
    if (traj.resolved) resolvedCount += 1;
    rewardSumAll += trajReward;
    const steps = Array.isArray(traj.steps) ? traj.steps : [];
    totalSteps += steps.length;

    const seenModelsInTraj = new Set<string>();
    for (const st of steps) {
      const m = String(st.routing?.model || traj.routingSummary?.primaryModel || 'gemini-3.8-flash');
      const tier = String(
        st.routing?.tier ||
          (m.includes('hydrogen') || m.includes('pro')
            ? 'frontier'
            : m.includes('lite')
              ? 'flash_lite'
              : 'flash')
      );
      let agg = byModel.get(m);
      if (!agg) {
        agg = {
          tier,
          runs: 0,
          steps: 0,
          resolvedRuns: 0,
          rewardSum: 0,
          latSum: 0,
          costSum: 0,
          draChurnSum: 0,
          blockedSteps: 0,
        };
        byModel.set(m, agg);
      }
      if (!seenModelsInTraj.has(m)) {
        seenModelsInTraj.add(m);
        agg.runs += 1;
        if (traj.resolved) agg.resolvedRuns += 1;
        agg.draChurnSum += finiteOrFallback(traj.finalDiff?.draChurnRatio, 0);
      }
      const stepReward = finiteOrFallback(st.reward, trajReward);
      agg.steps += 1;
      agg.rewardSum += stepReward;
      agg.latSum += finiteOrFallback(st.routing?.latencyMs, 0);
      agg.costSum += finiteOrFallback(st.routing?.estimatedCostUsd, 0);
      if (st.classifierVerdict?.decision === 'deny') agg.blockedSteps += 1;

      if (tier === 'flash_lite') {
        flashLiteRewardSum += trajReward;
        flashLiteCount += 1;
      } else if (tier === 'frontier') {
        frontierRewardSum += trajReward;
        frontierCount += 1;
      }

      const role = String(st.routing?.stepRole || 'general_reasoning');
      const rmKey = `${role}::${m}`;
      let rm = byRoleModel.get(rmKey);
      if (!rm) {
        rm = { role, model: m, tier, count: 0, passSum: 0, rewardSum: 0 };
        byRoleModel.set(rmKey, rm);
      }
      rm.count += 1;
      rm.passSum += traj.resolved ? 1 : 0;
      rm.rewardSum += stepReward;
    }
  }

  const modelStats: RoutingModelStats[] = [];
  const armPriorUpdates: Record<string, number> = {};

  for (const [model, agg] of byModel.entries()) {
    const passRate = agg.runs > 0 ? roundNum(agg.resolvedRuns / agg.runs, 4) : 0;
    const meanReward = agg.steps > 0 ? roundNum(agg.rewardSum / agg.steps, 4) : 0;
    const meanLat = agg.steps > 0 ? roundNum(agg.latSum / agg.steps, 1) : 0;
    const meanCost = agg.runs > 0 ? roundNum(agg.costSum / agg.runs, 6) : 0;
    const meanDra = agg.runs > 0 ? roundNum(agg.draChurnSum / agg.runs, 4) : 0;
    const blockRate = agg.steps > 0 ? roundNum(agg.blockedSteps / agg.steps, 4) : 0;
    const recommendedPriorQuality = roundNum(clamp(0.45 * passRate + 0.55 * meanReward, 0.35, 0.98), 4);
    armPriorUpdates[model] = recommendedPriorQuality;
    modelStats.push({
      model,
      tier: agg.tier,
      runs: agg.runs,
      steps: agg.steps,
      resolvedRuns: agg.resolvedRuns,
      passRate,
      meanReward,
      meanLatencyMs: meanLat,
      meanCostUsd: meanCost,
      meanDraChurnRatio: meanDra,
      classifierBlockRate: blockRate,
      recommendedPriorQuality,
    });
  }
  modelStats.sort((a, b) => b.meanReward - a.meanReward || b.passRate - a.passRate);

  const bestByRole = new Map<string, RoutingRoleRecommendation>();
  for (const rm of byRoleModel.values()) {
    const meanReward = roundNum(rm.rewardSum / rm.count, 4);
    const passRate = roundNum(rm.passSum / rm.count, 4);
    const existing = bestByRole.get(rm.role);
    if (!existing || meanReward > existing.meanReward) {
      bestByRole.set(rm.role, {
        stepRole: rm.role,
        recommendedModel: rm.model,
        recommendedTier: rm.tier,
        sampleCount: rm.count,
        passRate,
        meanReward,
      });
    }
  }

  const overallPassRate = roundNum(resolvedCount / list.length, 4);
  const meanReward = roundNum(rewardSumAll / list.length, 4);
  const flashLiteMean = flashLiteCount > 0 ? flashLiteRewardSum / flashLiteCount : 0.7;
  const frontierMean = frontierCount > 0 ? frontierRewardSum / frontierCount : 0.85;

  // Tune PilotBandit & CSCR knobs conservatively within safe bounded envelopes
  const hardQueryThreshold = roundNum(
    clamp(flashLiteMean >= 0.85 ? 0.76 : flashLiteMean < 0.65 ? 0.62 : 0.72, 0.55, 0.85),
    3
  );
  const costPenaltyWeight = roundNum(
    clamp(overallPassRate < 0.8 ? 0.18 : flashLiteMean >= 0.85 ? 0.32 : 0.26, 0.12, 0.42),
    3
  );
  const knnWeight = roundNum(clamp(list.length >= 10 ? 0.42 : 0.35, 0.25, 0.5), 3);
  const dualStepSize = roundNum(clamp(frontierMean - flashLiteMean > 0.2 ? 0.28 : 0.35, 0.2, 0.5), 3);
  const targetBurnRate = roundNum(clamp(overallPassRate < 0.8 ? 0.68 : 0.58, 0.45, 0.78), 3);
  const alpha = roundNum(clamp(list.length >= 12 ? 0.34 : 0.42, 0.25, 0.55), 3);

  const notes: string[] = [];
  if (flashLiteCount > 0 && flashLiteMean >= 0.85) {
    notes.push(`flash_lite achieved ${roundNum(flashLiteMean, 3)} reward; raising hardQueryThreshold to ${hardQueryThreshold} to route routine fixes cheaper.`);
  } else if (flashLiteCount > 0 && flashLiteMean < 0.65) {
    notes.push(`flash_lite reward dropped to ${roundNum(flashLiteMean, 3)}; lowering hardQueryThreshold to ${hardQueryThreshold} for earlier escalation.`);
  }
  if (overallPassRate < 0.8) {
    notes.push(`Overall pass rate ${roundNum(overallPassRate * 100, 1)}% < 80%; relaxing CSCR costPenaltyWeight to ${costPenaltyWeight}.`);
  }
  if (notes.length === 0) {
    notes.push('Routing performance is balanced across model tiers; arm priors updated from empirical rewards.');
  }

  return {
    schemaVersion: LEGO_RL_SCHEMA_VERSION,
    trajectoryCount: list.length,
    stepCount: totalSteps,
    overallPassRate,
    meanReward,
    modelStats,
    roleRecommendations: Array.from(bestByRole.values()),
    pilotConfigPatch: {
      hardQueryThreshold,
      dualStepSize,
      targetBurnRate,
      alpha,
    },
    cscrConfigPatch: {
      costPenaltyWeight,
      knnWeight,
    },
    armPriorUpdates,
    notes,
  };
}

/**
 * Replay LEGO-RL trajectories directly into live PILOT bandit and CSCR router
 * instances so empirical outcomes update LinUCB matrices & contrastive prototypes immediately.
 */
export function replayTrajectoryIntoRouters(opts: {
  trajectories: readonly LegoRlRunTrajectory[];
  pilotRouter?: { recordOutcome?: (args: any) => any } | null;
  cscrRouter?: { recordContrastiveOutcome?: (args: any) => any } | null;
}): {
  replayedRuns: number;
  replayedSteps: number;
  pilotUpdates: number;
  cscrUpdates: number;
  recommendation: RoutingTuningRecommendation;
} {
  const list = Array.isArray(opts.trajectories) ? opts.trajectories.filter(Boolean) : [];
  let replayedSteps = 0;
  let pilotUpdates = 0;
  let cscrUpdates = 0;

  for (const traj of list) {
    const steps = Array.isArray(traj.steps) ? traj.steps : [];
    for (const st of steps) {
      const model = String(st.routing?.model || traj.routingSummary?.primaryModel || '');
      if (!model || model === 'unknown') continue;
      replayedSteps += 1;
      const qualityScore = clamp(Number(st.reward ?? traj.reward ?? 0.5), 0, 1);
      const ok = Boolean(traj.resolved && st.routing?.ok !== false && st.classifierVerdict?.decision !== 'deny');
      const latencyMs = Math.max(50, Number(st.routing?.latencyMs || 400));

      if (typeof opts.pilotRouter?.recordOutcome === 'function') {
        const res = opts.pilotRouter.recordOutcome({
          model,
          ok,
          latencyMs,
          round: st.round,
          qualityScore,
        });
        if (res) pilotUpdates += 1;
      }
      if (typeof opts.cscrRouter?.recordContrastiveOutcome === 'function') {
        const res = opts.cscrRouter.recordContrastiveOutcome({
          model,
          stepRole: st.routing?.stepRole || 'general_reasoning',
          ok,
          latencyMs,
          qualityScore,
        });
        if (res) cscrUpdates += 1;
      }
    }
  }

  return {
    replayedRuns: list.length,
    replayedSteps,
    pilotUpdates,
    cscrUpdates,
    recommendation: analyzeTrajectoryForRoutingTuning(list),
  };
}

/**
 * Compare two sets of LEGO-RL trajectories (e.g., baseline harness vs. candidate harness).
 */
export function compareLegoRlTrajectories(
  baseline: readonly LegoRlRunTrajectory[],
  candidate: readonly LegoRlRunTrajectory[]
): LegoRlHarnessComparison {
  const summarize = (list: readonly LegoRlRunTrajectory[]) => {
    const n = list.length;
    if (!n) {
      return {
        passRate: 0,
        meanReward: 0,
        meanSteps: 0,
        compactionRate: 0,
        classifierDenyRate: 0,
        meanDraChurnRatio: 0,
        meanCostUsd: 0,
      };
    }
    let passes = 0;
    let rewardSum = 0;
    let stepsSum = 0;
    let compactRuns = 0;
    let denySteps = 0;
    let draSum = 0;
    let costSum = 0;
    for (const t of list) {
      if (t.resolved) passes += 1;
      rewardSum += Number(t.reward || 0);
      stepsSum += Array.isArray(t.steps) ? t.steps.length : 0;
      if (Array.isArray(t.compactionEvents) && t.compactionEvents.length > 0) compactRuns += 1;
      denySteps += Number(t.classifierSummary?.denied || 0);
      draSum += Number(t.finalDiff?.draChurnRatio || 0);
      costSum += Number(t.routingSummary?.totalEstimatedCostUsd || 0);
    }
    return {
      passRate: passes / n,
      meanReward: rewardSum / n,
      meanSteps: stepsSum / n,
      compactionRate: compactRuns / n,
      classifierDenyRate: stepsSum > 0 ? denySteps / stepsSum : 0,
      meanDraChurnRatio: draSum / n,
      meanCostUsd: costSum / n,
    };
  };

  const b = summarize(baseline);
  const c = summarize(candidate);
  const deltas = {
    passRate: roundNum(c.passRate - b.passRate, 4),
    meanReward: roundNum(c.meanReward - b.meanReward, 4),
    meanSteps: roundNum(c.meanSteps - b.meanSteps, 2),
    compactionRate: roundNum(c.compactionRate - b.compactionRate, 4),
    classifierDenyRate: roundNum(c.classifierDenyRate - b.classifierDenyRate, 4),
    meanDraChurnRatio: roundNum(c.meanDraChurnRatio - b.meanDraChurnRatio, 4),
    meanCostUsd: roundNum(c.meanCostUsd - b.meanCostUsd, 6),
  };

  const regressions: string[] = [];
  const improvements: string[] = [];

  if (deltas.passRate < -0.01) regressions.push(`passRate dropped by ${roundNum(-deltas.passRate * 100, 1)}%`);
  else if (deltas.passRate > 0.01) improvements.push(`passRate improved by ${roundNum(deltas.passRate * 100, 1)}%`);

  if (deltas.meanReward < -0.03) regressions.push(`meanReward dropped by ${roundNum(-deltas.meanReward, 3)}`);
  else if (deltas.meanReward > 0.03) improvements.push(`meanReward improved by ${roundNum(deltas.meanReward, 3)}`);

  if (deltas.meanDraChurnRatio > 0.05) regressions.push(`DRA churn increased by ${roundNum(deltas.meanDraChurnRatio * 100, 1)}%`);
  else if (deltas.meanDraChurnRatio < -0.05) improvements.push(`DRA churn reduced by ${roundNum(-deltas.meanDraChurnRatio * 100, 1)}%`);

  if (b.meanCostUsd > 0 && deltas.meanCostUsd > 0) {
    const costRatio = deltas.meanCostUsd / b.meanCostUsd;
    if (costRatio > 0.25) regressions.push(`meanCostUsd increased by ${roundNum(costRatio * 100, 1)}%`);
  } else if (b.meanCostUsd === 0 && deltas.meanCostUsd > 0.01) {
    regressions.push(`meanCostUsd increased from $0 to $${roundNum(c.meanCostUsd, 4)}`);
  } else if (b.meanCostUsd > 0 && deltas.meanCostUsd < 0) {
    const costRatio = -deltas.meanCostUsd / b.meanCostUsd;
    if (costRatio > 0.25) improvements.push(`meanCostUsd decreased by ${roundNum(costRatio * 100, 1)}%`);
  }

  const verdict: LegoRlHarnessComparison['verdict'] =
    regressions.length > 0 ? 'regressed' : improvements.length > 0 ? 'improved' : 'unchanged';

  return {
    verdict,
    baselineCount: baseline.length,
    candidateCount: candidate.length,
    deltas,
    regressions,
    improvements,
  };
}
