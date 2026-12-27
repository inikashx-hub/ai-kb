/**
 * Focused state/exit/recovery helpers extracted from `managed-agent-harness.ts`
 * to keep the main loop orchestrator concise and single-responsibility.
 */
import { type CascadeAttemptStep } from './gemini-cascade.js';
import type { HarnessRecord, HarnessStepMeta } from './harness-helpers.js';
import type { HarnessEscalationState, RunManagedToolLoopOptions } from './harness-types.js';
export declare function normalizeObservedFileEpochs(fileEpochs: Record<string, unknown> | null | undefined): {
    hasExplicitInput: boolean;
    epochs: Record<string, number>;
};
export declare function createHarnessEscalationState(): HarnessEscalationState;
export declare function recordHarnessEscalationFeedback({ escalationAdapter, escalationState, domainPackId, lastMeta, primaryModel, pass, finalRound, overrideTarget, }: {
    escalationAdapter: RunManagedToolLoopOptions['escalationAdapter'];
    escalationState: HarnessEscalationState;
    domainPackId: string;
    lastMeta: HarnessStepMeta | null;
    primaryModel: string;
    pass: boolean;
    finalRound: number;
    overrideTarget?: {
        provider?: string;
        model?: string;
    } | null;
}): void;
export interface HarnessExitPayloadInput {
    completed?: boolean;
    sliced?: boolean;
    loopStopped?: boolean;
    pausedForApproval?: boolean;
    pausedForTakeover?: boolean;
    approval?: unknown;
    round?: number;
    text?: string | undefined;
    lastErr?: unknown;
    meta?: Record<string, unknown> | null;
    ropeRootHash?: string | undefined;
    hashropeStats?: unknown;
    contentsSnapshot?: unknown;
    traceStepsSnapshot?: unknown;
    transientStats?: unknown;
    checkpointElisionStats?: unknown;
    apcResult?: unknown;
    includeCacheMetrics?: boolean;
    includeSpeculativeStats?: boolean;
    includeObsStats?: boolean;
    includeApcStats?: boolean;
}
export declare function buildHarnessExitPayload(state: {
    activeSummary: string;
    activeCompactionState: Record<string, unknown> | null;
    lastAppendOnlyCacheMetrics: Record<string, unknown> | null;
    activeRecapGraph: unknown;
    activeFocusState: unknown;
    activeDtocState: {
        stats: unknown;
    };
    activeContextIndex: {
        stats: unknown;
    };
    thunkStats: unknown;
    speculativeCacheStats: unknown;
    observationMaskAcc: object;
    selfHealingSnapshot: {
        selfHealingState: unknown;
        selfHealingStats: unknown;
    };
    apcStats: unknown;
    earlyStopReason: string;
    loopRecoveryAttempted: boolean;
    loopGuardState: unknown;
    sharedBudgetStats?: unknown;
    lastPassingVerification?: unknown;
    groundedProgress?: unknown;
}, opts?: HarnessExitPayloadInput): {
    selfHealingState: unknown;
    selfHealingStats: unknown;
    completed: boolean;
    sliced?: boolean | undefined;
    loopStopped?: boolean | undefined;
    pausedForApproval: boolean;
    pausedForTakeover: boolean;
    approval?: {} | null | undefined;
    round: number;
    text?: string | undefined;
    lastErr?: {} | null | undefined;
    meta: Record<string, unknown> | null;
    compactionSummary: string;
    compactionState?: Record<string, unknown> | null | undefined;
    cacheMetrics?: Record<string, unknown> | undefined;
    ropeRootHash?: string | undefined;
    hashropeStats?: {} | null | undefined;
    recapGraph: unknown;
    focusState: unknown;
    dtocState: {
        stats: unknown;
    };
    dtocStats: unknown;
    contextIndex: {
        stats: unknown;
    };
    contextPilotStats: unknown;
    contentsSnapshot?: {} | null | undefined;
    traceStepsSnapshot?: {} | null | undefined;
    transientStats?: {} | null | undefined;
    thunkStats: unknown;
    speculativeCacheStats?: unknown;
    checkpointElisionStats?: {} | null | undefined;
    observationMaskStats?: {} | undefined;
    apcStats?: unknown;
    apcResult?: {} | null | undefined;
    earlyStopReason?: string | undefined;
    loopRecoveryAttempted?: boolean | undefined;
    loopGuardState: unknown;
    sharedBudgetStats?: {} | null | undefined;
    lastPassingVerification?: {} | null | undefined;
    groundedProgress?: {} | null | undefined;
};
export declare function resolveNextCascadeAttemptPos({ attempts, pos, activeStep, err, primaryTimeoutCount, hasMoreModels, requestDisabledKeys, }: {
    attempts: CascadeAttemptStep[];
    pos: number;
    activeStep: CascadeAttemptStep;
    err: unknown;
    primaryTimeoutCount: number;
    hasMoreModels: boolean;
    requestDisabledKeys: Set<number>;
}): number;
export declare function resolveSharedBudgetStats(sharedBudget: RunManagedToolLoopOptions['sharedStepBudget'] | null): unknown;
export declare function buildPlanTemplatePayloadArgs(ctx: {
    workspaceId: string;
    taskQuery: string;
    routineId: string;
    threadRole: string;
    domainPackId: string;
    topicScope: string;
    allowedConnectors: string[];
    executedCalls: Array<{
        toolName: string;
        args: HarnessRecord;
        result: unknown;
        ok: boolean;
    }>;
    memoryTainted: boolean;
    modelUsed: string;
    loopStartedMs: number;
}): {
    workspaceId: string;
    taskQuery: string;
    routineId: string;
    threadRole: string;
    domainPackId: string;
    topicScope: string;
    allowedConnectors: string[];
    executedCalls: {
        toolName: string;
        args: HarnessRecord;
        result: unknown;
        ok: boolean;
    }[];
    memoryTainted: boolean;
    finalSuccess: true;
    modelUsed: string;
    latencyMs: number;
};
//# sourceMappingURL=harness-state-helpers.d.ts.map