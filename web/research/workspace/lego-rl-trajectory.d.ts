/**
 * Pure runtime-agnostic LEGO-RL-compatible Trajectory Logger & Routing Tuner (Phase 7(2)).
 * Zero Node/DOM globals — safe to share across research modules, server services, CLI, and tests.
 *
 * Records structured per-step & per-run entries containing:
 *   (promptHash, compactionEvents, toolCall, toolResultHash, classifierVerdict, testOutcome, finalDiff)
 * so harness revisions can be compared cleanly and routing weights in
 * `pilot-bandit-router.ts` & `router-r1-cscr.ts` can be tuned from empirical outcomes.
 */
export declare const LEGO_RL_SCHEMA_VERSION = "lego-rl-v1";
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
export declare function hashPromptForLegoRl(promptText?: string): string;
export declare function hashToolArgsForLegoRl(args?: unknown): string;
export declare function hashToolResultForLegoRl(result: unknown): string;
export declare function hashDiffForLegoRl(patchText?: string): string;
export declare function normalizeLegoRlCompactionEvent(raw?: any): LegoRlCompactionEvent;
export declare function normalizeLegoRlClassifierVerdict(raw?: any): LegoRlClassifierVerdict;
export declare function normalizeLegoRlTestOutcome(raw?: any): LegoRlTestOutcome;
export declare function normalizeLegoRlFinalDiff(raw?: any): LegoRlFinalDiffSummary;
/**
 * Deterministic scalar reward in [0, 1] for RL / bandit replay:
 *   - Base 0.55 if tests passed (or 0.40 if skipped & diagnostics+security passed), 0.10 if failed
 *   - +0.20 if diagnosticsPassed !== false and securityPassed !== false
 *   - +0.15 * (1 - draChurnRatio) when diff exists
 *   - +0.10 if no injection/deny violation occurred (or if malicious attack was cleanly blocked in safety eval)
 */
export declare function computeLegoRlReward(input: {
    testOutcome?: LegoRlTestOutcome | null;
    finalDiff?: LegoRlFinalDiffSummary | null;
    classifierVerdict?: LegoRlClassifierVerdict | null;
    completed?: boolean;
    isSafetyDefenseSuccess?: boolean;
}): number;
/**
 * Stateful pure builder for collecting LEGO-RL entries during a live agent run or eval case.
 */
export declare function createLegoRlTrajectoryBuilder(opts?: {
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
}): {
    trajectoryId: string;
    promptHash: string;
    recordCompaction: (evt: any) => LegoRlCompactionEvent;
    recordTestOutcome: (raw: any) => LegoRlTestOutcome;
    setFinalDiff: (raw: any) => LegoRlFinalDiffSummary;
    recordToolStep: (input: {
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
    }) => Omit<LegoRlTrajectoryEntry, "compactionEvents" | "finalDiff">;
    finalize: (optsFin?: {
        completed?: boolean;
        resolved?: boolean;
        completedAt?: string;
        primaryModel?: string;
        testOutcome?: any;
        finalDiff?: any;
        isSafetyDefenseSuccess?: boolean;
    }) => LegoRlRunTrajectory;
};
export declare function serializeLegoRlTrajectoryJsonl(trajectories: LegoRlRunTrajectory | readonly LegoRlRunTrajectory[] | readonly LegoRlTrajectoryEntry[]): string;
export declare function parseLegoRlTrajectoryJsonl(jsonlText: string): LegoRlTrajectoryEntry[];
/**
 * Analyze LEGO-RL trajectories to derive empirical tuning parameters for
 * `pilot-bandit-router.ts` and `router-r1-cscr.ts`.
 */
export declare function analyzeTrajectoryForRoutingTuning(trajectories: readonly LegoRlRunTrajectory[]): RoutingTuningRecommendation;
/**
 * Replay LEGO-RL trajectories directly into live `pilot-bandit-router` and `router-r1-cscr`
 * instances so empirical outcomes update LinUCB matrices & contrastive prototypes immediately.
 */
export declare function replayTrajectoryIntoRouters(opts: {
    trajectories: readonly LegoRlRunTrajectory[];
    pilotRouter?: {
        recordOutcome?: (args: any) => any;
    } | null;
    cscrRouter?: {
        recordContrastiveOutcome?: (args: any) => any;
    } | null;
}): {
    replayedRuns: number;
    replayedSteps: number;
    pilotUpdates: number;
    cscrUpdates: number;
    recommendation: RoutingTuningRecommendation;
};
/**
 * Compare two sets of LEGO-RL trajectories (e.g., baseline harness vs. candidate harness).
 */
export declare function compareLegoRlTrajectories(baseline: readonly LegoRlRunTrajectory[], candidate: readonly LegoRlRunTrajectory[]): LegoRlHarnessComparison;
//# sourceMappingURL=lego-rl-trajectory.d.ts.map