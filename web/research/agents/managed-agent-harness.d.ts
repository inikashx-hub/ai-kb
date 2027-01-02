/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces } from './speculative-tool-cache.js';
import { createAgenticPlanCache } from './agentic-plan-cache.js';
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, repairToolArgumentsFromSchema } from './self-healing.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, createAgenticPlanCache, SELF_HEALING_VERSION, createSelfHealingController, classifyToolFailureDiagnostic, repairToolArgumentsFromSchema, buildSchemaFirstDiagnosticEnvelope, };
import { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache } from "./harness-wrappers.js";
export { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, };
import { evaluateManifestChanged, mergeWorkspaceStateEpoch, type WorkspaceStateEpochSnapshot } from './harness-helpers.js';
import type { RunManagedToolLoopOptions } from './harness-types.js';
export { evaluateManifestChanged, mergeWorkspaceStateEpoch, type RunManagedToolLoopOptions, type WorkspaceStateEpochSnapshot, };
export declare function runManagedToolLoop({ keys, primaryModel, fallbackModels, requestedLevel, workerOffset: rawWorkerOffset, cooldownTracker: rawCooldownTracker, contents, systemInstruction, compactionSummary, toolDeclarations, resolveToolDeclarations, round, maxRounds, sliceRounds, alarmDelayMs: rawAlarmDelayMs, recentCallSignatures: rawRecentCallSignatures, loopGuardState: rawLoopGuardState, runId: rawRunId, workspaceId: rawWorkspaceId, thunkPool: rawThunkPool, onQuotaCharge, pendingCall, remainingCalls, completedResponseParts, forceDecision, traceSteps, offloadThresholdBytes: rawOffloadThresholdBytes, compactionTurnThreshold: rawCompactionTurnThreshold, compactionByteThreshold: rawCompactionByteThreshold, compactionRecentTurns: rawCompactionRecentTurns, compactionMode: rawCompactionMode, compactionTimeoutMs: rawCompactionTimeoutMs, compactionState, appendOnlyCompactFn, recapGraph, focusState, dtocState, dtocCompactMinBytes: rawDtocCompactMinBytes, enableDtocTools: rawEnableDtocTools, fetchArtifact, capabilityVars: rawCapabilityVars, onDtocRestored, contextIndex, enableFocusTools: rawEnableFocusTools, enableContextPilot, runSteps, taskQuery: rawTaskQuery, routingMode, latencyMode, pinPrimaryModel, banditRouter: rawBanditRouter, cscrRouter: rawCscrRouter, enableStepRoleRouting, quotaSummary: rawQuotaSummary, quotaToday: rawQuotaToday, qbatFeatures: rawQbatFeatures, resolveRoutingContext, threadRole: rawThreadRole, saveArtifact, beforeCompact, summarizeHistory, generateRound, streamFinalAnswer, executeCallBatch, executePrefetchRead, speculativeCache, enableSpeculativeCache, manageSpeculativeCacheInBatch, onSpeculativeCacheHit, onSpeculativePrefetch, isAborted, onMeta, onModelRouted, onChunk, onModelFallback, onContextCompacted, onFocusConsolidated, onRoundCheckpoint, onSlicePause, onLoopGuardStop, resolveWorkspaceStateEpoch: rawResolveWorkspaceStateEpoch, onWorkspaceDeltaSync, syncScheduler, enableCheckpointElision, estimatedSnapshotBytes: rawEstimatedSnapshotBytes, sleepFn, planCache, enablePlanCache, routineId: rawRoutineId, domainPackId: rawDomainPackId, topicScope: rawTopicScope, allowedConnectors: rawAllowedConnectors, memoryTainted: rawMemoryTainted, bindPlanSlots, onPlanCacheHit, onPlanTemplateExtracted, enableSelfHealing, selfHealingState, selfHealingController, maxHealAttemptsPerCall: rawMaxHealAttemptsPerCall, maxHealAttemptsPerRun: rawMaxHealAttemptsPerRun, maxRepairTokenBudget: rawMaxRepairTokenBudget, repairBackoffMs: rawRepairBackoffMs, resolveToolAccessLevel, refreshDriftedToolSchema, repairToolArgsWithModel, onSelfHealingEvent, onSchemaDriftDetected, enableObservationMasking, observationKeepLastTurns: rawObservationKeepLastTurns, observationMaskMinChars: rawObservationMaskMinChars, currentWorktreeEpoch, fileEpochs, onObservationMasked, escalationAdapter, onModelEscalated, codingTurnRouter, onCodingTurnRouted, enableLowGainStopping, lowGainPatienceRounds: rawLowGainPatienceRounds, enableTerminationLagGuard, enableLoopGuardRecovery, enableCycleAndStagnationDetection, enableGroundedProgressTracking, enableHarnessDedup, sharedStepBudget, }?: RunManagedToolLoopOptions): Promise<{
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
}>;
//# sourceMappingURL=managed-agent-harness.d.ts.map