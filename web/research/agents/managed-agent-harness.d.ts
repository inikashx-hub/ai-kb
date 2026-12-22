/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces } from './speculative-tool-cache.js';
import { createAgenticPlanCache } from './agentic-plan-cache.js';
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, repairToolArgumentsFromSchema } from './self-healing.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, createAgenticPlanCache, SELF_HEALING_VERSION, createSelfHealingController, classifyToolFailureDiagnostic, repairToolArgumentsFromSchema, buildSchemaFirstDiagnosticEnvelope, };
import { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache } from "./harness-wrappers.js";
export { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, };
export interface WorkspaceStateEpochSnapshot {
    ok?: boolean;
    workspaceId?: string;
    stateEpoch?: number;
    manifestHash?: string;
    fileCount?: number;
    lastSnapshotEpoch?: number;
    dirty?: boolean;
    sandboxStateEpoch?: number | null;
    sandboxManifestHash?: string;
    worktreeSessionId?: string;
    worktreeEpoch?: number;
}
export declare function mergeWorkspaceStateEpoch(sandboxState: WorkspaceStateEpochSnapshot | null | undefined, worktreeState: {
    ok?: boolean;
    sessionId?: string;
    worktreeEpoch?: unknown;
} | null | undefined): WorkspaceStateEpochSnapshot | null;
export declare function evaluateManifestChanged(preWsState: WorkspaceStateEpochSnapshot | null | undefined, postWsState: WorkspaceStateEpochSnapshot | null | undefined, { worktreeEpochChanged }?: {
    worktreeEpochChanged?: boolean;
}): boolean | null;
export declare function runManagedToolLoop({ keys, primaryModel, fallbackModels, requestedLevel, workerOffset, cooldownTracker, contents, systemInstruction, compactionSummary, toolDeclarations, resolveToolDeclarations, round, maxRounds, sliceRounds, alarmDelayMs, recentCallSignatures, loopGuardState, runId, workspaceId, thunkPool, onQuotaCharge, pendingCall, remainingCalls, completedResponseParts, forceDecision, traceSteps, offloadThresholdBytes, compactionTurnThreshold, compactionByteThreshold, compactionRecentTurns, compactionMode, compactionTimeoutMs, compactionState, appendOnlyCompactFn, recapGraph, focusState, dtocState, dtocCompactMinBytes, enableDtocTools, fetchArtifact, capabilityVars, onDtocRestored, contextIndex, enableFocusTools, enableContextPilot, runSteps, taskQuery, banditRouter, cscrRouter, enableStepRoleRouting, quotaSummary, quotaToday, qbatFeatures, resolveRoutingContext, threadRole, saveArtifact, beforeCompact, summarizeHistory, generateRound, streamFinalAnswer, executeCallBatch, executePrefetchRead, speculativeCache, enableSpeculativeCache, manageSpeculativeCacheInBatch, onSpeculativeCacheHit, onSpeculativePrefetch, isAborted, onMeta, onModelRouted, onChunk, onModelFallback, onContextCompacted, onFocusConsolidated, onRoundCheckpoint, onSlicePause, onLoopGuardStop, resolveWorkspaceStateEpoch, onWorkspaceDeltaSync, syncScheduler, enableCheckpointElision, estimatedSnapshotBytes, sleepFn, planCache, enablePlanCache, routineId, domainPackId, topicScope, allowedConnectors, memoryTainted, bindPlanSlots, onPlanCacheHit, onPlanTemplateExtracted, enableSelfHealing, selfHealingState, selfHealingController, maxHealAttemptsPerCall, maxHealAttemptsPerRun, maxRepairTokenBudget, repairBackoffMs, resolveToolAccessLevel, refreshDriftedToolSchema, repairToolArgsWithModel, onSelfHealingEvent, onSchemaDriftDetected, enableObservationMasking, observationKeepLastTurns, observationMaskMinChars, currentWorktreeEpoch, fileEpochs, onObservationMasked, escalationAdapter, onModelEscalated, codingTurnRouter, onCodingTurnRouted, enableLowGainStopping, lowGainPatienceRounds, enableTerminationLagGuard, enableLoopGuardRecovery, enableCycleAndStagnationDetection, enableGroundedProgressTracking, enableHarnessDedup, sharedStepBudget, }?: any): Promise<{
    selfHealingState: any;
    selfHealingStats: any;
    completed: unknown;
    sliced?: boolean | undefined;
    loopStopped?: boolean | undefined;
    pausedForApproval: unknown;
    pausedForTakeover: unknown;
    approval?: {} | null | undefined;
    round: unknown;
    text?: {} | null | undefined;
    lastErr?: {} | null | undefined;
    meta: unknown;
    compactionSummary: string;
    compactionState?: Record<string, unknown> | null | undefined;
    cacheMetrics?: Record<string, unknown> | undefined;
    ropeRootHash?: {} | null | undefined;
    hashropeStats?: {} | null | undefined;
    recapGraph: import("./recap-context-graph.js").RecapContextGraph;
    focusState: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    };
    dtocState: import("./dtoc-placeholders.js").DtocState;
    dtocStats: import("./dtoc-placeholders.js").DtocStats;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    contextPilotStats: {
        totalLookups: number;
        prefixHits: number;
        prefixMisses: number;
        deduplicatedBlocks: number;
        savedBytes: number;
        sharedPrefixTurns: number;
        lastRound: number;
        promptTokensTotal: number;
        cachedTokensTotal: number;
        lastCachedTokens: number;
        lastPromptTokens: number;
        kvCacheHitRatio: number;
    };
    contentsSnapshot?: {} | null | undefined;
    traceStepsSnapshot?: {} | null | undefined;
    transientStats?: {} | null | undefined;
    thunkStats: any;
    speculativeCacheStats?: any;
    checkpointElisionStats?: {} | null | undefined;
    observationMaskStats?: {
        maskedCount: number;
        totalToolResponses: number;
        charsBefore: number;
        charsAfter: number;
        charsSaved: number;
        savedChars: number;
        savedPct: number;
        skippedErrorCount: number;
        skippedShortCount: number;
        staleEpochMaskedCount: number;
        supersededPathMaskedCount: number;
        roundsEvaluated: number;
        roundsMasked: number;
        totalObservationsMasked: number;
        totalSavedChars: number;
        peakSavedPct: number;
    } | undefined;
    apcStats?: any;
    apcResult?: {} | null | undefined;
    earlyStopReason?: string | undefined;
    loopRecoveryAttempted?: boolean | undefined;
    loopGuardState: {
        repeatState: import("./loop-compaction.js").RepeatDetectorState;
        lowGainState: import("./loop-compaction.js").LowGainTrackerState | null;
        loopRecoveryAttempted: boolean;
    };
    sharedBudgetStats?: any;
    lastPassingVerification?: {
        hasPassedVerification: boolean;
        dirtySincePass: boolean;
        lastPassRound: number;
        lastPassLabel: string;
        lastPassRopeRoot: string;
        postPassRounds: number;
        nudgeSentForPass: boolean;
    } | undefined;
    groundedProgress?: undefined;
} | {
    selfHealingState: any;
    selfHealingStats: any;
    completed: unknown;
    sliced?: boolean | undefined;
    loopStopped?: boolean | undefined;
    pausedForApproval: unknown;
    pausedForTakeover: unknown;
    approval?: {} | null | undefined;
    round: unknown;
    text?: {} | null | undefined;
    lastErr?: {} | null | undefined;
    meta: unknown;
    compactionSummary: string;
    compactionState?: Record<string, unknown> | null | undefined;
    cacheMetrics?: Record<string, unknown> | undefined;
    ropeRootHash?: {} | null | undefined;
    hashropeStats?: {} | null | undefined;
    recapGraph: import("./recap-context-graph.js").RecapContextGraph;
    focusState: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    };
    dtocState: import("./dtoc-placeholders.js").DtocState;
    dtocStats: import("./dtoc-placeholders.js").DtocStats;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    contextPilotStats: {
        totalLookups: number;
        prefixHits: number;
        prefixMisses: number;
        deduplicatedBlocks: number;
        savedBytes: number;
        sharedPrefixTurns: number;
        lastRound: number;
        promptTokensTotal: number;
        cachedTokensTotal: number;
        lastCachedTokens: number;
        lastPromptTokens: number;
        kvCacheHitRatio: number;
    };
    contentsSnapshot?: {} | null | undefined;
    traceStepsSnapshot?: {} | null | undefined;
    transientStats?: {} | null | undefined;
    thunkStats: any;
    speculativeCacheStats?: any;
    checkpointElisionStats?: {} | null | undefined;
    observationMaskStats?: {
        maskedCount: number;
        totalToolResponses: number;
        charsBefore: number;
        charsAfter: number;
        charsSaved: number;
        savedChars: number;
        savedPct: number;
        skippedErrorCount: number;
        skippedShortCount: number;
        staleEpochMaskedCount: number;
        supersededPathMaskedCount: number;
        roundsEvaluated: number;
        roundsMasked: number;
        totalObservationsMasked: number;
        totalSavedChars: number;
        peakSavedPct: number;
    } | undefined;
    apcStats?: any;
    apcResult?: {} | null | undefined;
    earlyStopReason?: string | undefined;
    loopRecoveryAttempted?: boolean | undefined;
    loopGuardState: {
        repeatState: import("./loop-compaction.js").RepeatDetectorState;
        lowGainState: import("./loop-compaction.js").LowGainTrackerState | null;
        loopRecoveryAttempted: boolean;
    };
    sharedBudgetStats?: any;
    lastPassingVerification?: {
        hasPassedVerification: boolean;
        dirtySincePass: boolean;
        lastPassRound: number;
        lastPassLabel: string;
        lastPassRopeRoot: string;
        postPassRounds: number;
        nudgeSentForPass: boolean;
    } | undefined;
    groundedProgress: {
        progressRounds: number;
        stagnationRounds: number;
        regressionCount: number;
        stagnationStreak: number;
        noOpWritesDetected: number;
        lastErrorCount: number | null;
        lastVerifyPassed: boolean | null;
    };
}>;
//# sourceMappingURL=managed-agent-harness.d.ts.map