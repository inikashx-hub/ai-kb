/**
 * Strict input/callback contracts for `runManagedToolLoop`.
 */
import type { createRepeatCallDetector, prepareCompactedLoopContext } from './agent-loop.js';
import type { createAgenticPlanCache } from './agentic-plan-cache.js';
import type { CascadeAttemptStep } from './gemini-cascade.js';
import type { HarnessBatchResult, HarnessGenResult, HarnessRecord, HarnessStepMeta, HarnessToolDecl } from './harness-helpers.js';
import type { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache } from './harness-wrappers.js';
import type { createSelfHealingController } from './self-healing.js';
import type { createSpeculativeToolCache } from './speculative-tool-cache.js';
import type { createOverlappedSyncScheduler } from '../workspace/checkpoint-elision.js';
export type Bivariant1<TArg, TRet> = {
    bivarianceHack(arg: TArg): TRet;
}['bivarianceHack'];
export type Bivariant2<TArg1, TArg2, TRet> = {
    bivarianceHack(arg1: TArg1, arg2: TArg2): TRet;
}['bivarianceHack'];
export interface RunManagedToolLoopOptions {
    keys?: string[];
    primaryModel?: string;
    fallbackModels?: string[];
    requestedLevel?: string;
    workerOffset?: unknown;
    cooldownTracker?: unknown;
    contents?: unknown;
    systemInstruction?: string;
    compactionSummary?: string;
    toolDeclarations?: HarnessToolDecl[];
    resolveToolDeclarations?: Bivariant1<{
        round: number;
        activeContents: unknown[];
        currentDeclarations: HarnessToolDecl[];
    }, Promise<HarnessToolDecl[]> | HarnessToolDecl[]> | null;
    round?: unknown;
    maxRounds?: unknown;
    sliceRounds?: unknown;
    alarmDelayMs?: unknown;
    recentCallSignatures?: unknown;
    loopGuardState?: unknown;
    runId?: unknown;
    workspaceId?: unknown;
    thunkPool?: unknown;
    onQuotaCharge?: Bivariant1<{
        creditKey?: string;
        model?: string;
        kind?: string;
        contentKey?: string;
        summaryKey?: string;
        creditCost?: number;
        byteWeight?: number;
        quotaSpec?: unknown;
        [key: string]: unknown;
    }, unknown> | null;
    pendingCall?: unknown;
    remainingCalls?: unknown;
    completedResponseParts?: unknown;
    forceDecision?: unknown;
    traceSteps?: unknown;
    offloadThresholdBytes?: unknown;
    compactionTurnThreshold?: unknown;
    compactionByteThreshold?: unknown;
    compactionRecentTurns?: unknown;
    compactionMode?: unknown;
    compactionTimeoutMs?: unknown;
    compactionState?: unknown;
    appendOnlyCompactFn?: Bivariant2<unknown[] | undefined, HarnessRecord | undefined, Promise<object | null> | object | null> | null;
    recapGraph?: unknown;
    focusState?: unknown;
    dtocState?: unknown;
    dtocCompactMinBytes?: unknown;
    enableDtocTools?: unknown;
    fetchArtifact?: Bivariant2<string, HarnessRecord | undefined, Promise<unknown> | unknown> | null;
    capabilityVars?: unknown;
    onDtocRestored?: Bivariant1<HarnessRecord, unknown> | null;
    contextIndex?: unknown;
    enableFocusTools?: unknown;
    enableContextPilot?: unknown;
    runSteps?: unknown;
    taskQuery?: unknown;
    routingMode?: 'auto' | 'deterministic' | 'adaptive';
    latencyMode?: 'default' | 'interactive' | 'background_quality';
    pinPrimaryModel?: boolean;
    banditRouter?: unknown;
    cscrRouter?: unknown;
    enableStepRoleRouting?: unknown;
    quotaSummary?: unknown;
    quotaToday?: unknown;
    qbatFeatures?: unknown;
    resolveRoutingContext?: Bivariant1<{
        round: number;
        isFinalSynthesis: boolean;
        activeContents: unknown[];
        taskQuery: string;
        qbatFeatures: unknown;
        quotaSummary: unknown;
        quotaToday: unknown;
    }, Promise<HarnessRecord | null> | HarnessRecord | null> | null;
    threadRole?: unknown;
    saveArtifact?: Bivariant1<unknown, unknown> | null;
    beforeCompact?: Bivariant1<{
        stage: string;
        round: number;
        turnCount: number;
    }, Promise<{
        blocked?: boolean;
        reason?: string;
    } | null> | {
        blocked?: boolean;
        reason?: string;
    } | null> | null;
    summarizeHistory?: NonNullable<Parameters<typeof prepareCompactedLoopContext>[0]>['summarizeFn'];
    generateRound?: Bivariant1<{
        step: CascadeAttemptStep;
        attemptIdx?: number;
        hasMoreModels: boolean;
        primaryTimeoutCount: number;
        effectiveLevel: string;
        contents: HarnessRecord[];
        systemInstruction: string;
        toolDeclarations: HarnessToolDecl[];
        round?: number;
    }, Promise<HarnessGenResult> | Promise<unknown>>;
    streamFinalAnswer?: Bivariant1<{
        step: CascadeAttemptStep;
        attemptIdx?: number;
        hasMoreModels: boolean;
        primaryTimeoutCount: number;
        effectiveLevel: string;
        contents: HarnessRecord[];
        systemInstruction: string;
        onChunk?: (txt: string) => void;
    }, Promise<string> | Promise<unknown>> | null;
    executeCallBatch?: Bivariant1<{
        calls: Array<{
            id?: string;
            name: string;
            args?: HarnessRecord;
            fc?: {
                id?: string;
                name: string;
                args?: HarnessRecord;
            };
            [key: string]: unknown;
        }>;
        round: number;
        isFirstResumed?: boolean;
        completedResponseParts?: HarnessRecord[];
        forceDecision?: HarnessRecord | null;
        activeContents: HarnessRecord[];
        compactionSummary?: string;
        modelMeta?: HarnessRecord | null;
        repeatDetector: ReturnType<typeof createRepeatCallDetector>;
        [key: string]: unknown;
    }, Promise<HarnessBatchResult> | Promise<unknown>>;
    executePrefetchRead?: Parameters<typeof wrapExecuteCallBatchWithSpeculativeCache>[0]['executePrefetchRead'];
    speculativeCache?: ReturnType<typeof createSpeculativeToolCache> | null;
    enableSpeculativeCache?: unknown;
    manageSpeculativeCacheInBatch?: unknown;
    onSpeculativeCacheHit?: Parameters<typeof wrapExecuteCallBatchWithSpeculativeCache>[0]['onSpeculativeCacheHit'];
    onSpeculativePrefetch?: Parameters<typeof wrapExecuteCallBatchWithSpeculativeCache>[0]['onSpeculativePrefetch'];
    isAborted?(): boolean;
    onMeta?: Bivariant1<HarnessStepMeta, unknown> | null;
    onModelRouted?: Bivariant1<HarnessRecord, unknown> | null;
    onChunk?: Bivariant1<string, unknown> | null;
    onModelFallback?: Bivariant1<HarnessRecord, unknown> | null;
    onContextCompacted?: Bivariant1<HarnessRecord, unknown> | null;
    onFocusConsolidated?: Bivariant1<HarnessRecord, unknown> | null;
    onRoundCheckpoint?: Bivariant1<HarnessRecord, unknown> | null;
    onSlicePause?: Bivariant1<HarnessRecord, unknown> | null;
    onLoopGuardStop?: Bivariant1<HarnessRecord, unknown> | null;
    resolveWorkspaceStateEpoch?: Bivariant1<{
        workspaceId?: string;
        refresh?: boolean;
    } | undefined, unknown> | null;
    onWorkspaceDeltaSync?: Bivariant1<HarnessRecord, unknown> | null;
    syncScheduler?: ReturnType<typeof createOverlappedSyncScheduler> | null;
    enableCheckpointElision?: unknown;
    estimatedSnapshotBytes?: unknown;
    sleepFn?(ms: number, isAborted?: () => boolean): Promise<void>;
    planCache?: ReturnType<typeof createAgenticPlanCache> | null;
    enablePlanCache?: unknown;
    routineId?: unknown;
    domainPackId?: unknown;
    topicScope?: unknown;
    allowedConnectors?: unknown;
    memoryTainted?: unknown;
    bindPlanSlots?(args: HarnessRecord): Promise<{
        ok?: boolean;
        bindings?: HarnessRecord;
        model?: string;
        source?: string;
    }> | {
        ok?: boolean;
        bindings?: HarnessRecord;
        model?: string;
        source?: string;
    };
    onPlanCacheHit?(evt: HarnessRecord): unknown;
    onPlanTemplateExtracted?(evt: HarnessRecord): unknown;
    enableSelfHealing?: unknown;
    selfHealingState?: unknown;
    selfHealingController?: ReturnType<typeof createSelfHealingController> | null;
    maxHealAttemptsPerCall?: unknown;
    maxHealAttemptsPerRun?: unknown;
    maxRepairTokenBudget?: unknown;
    repairBackoffMs?: unknown;
    resolveToolAccessLevel?: Parameters<typeof wrapExecuteCallBatchWithSelfHealing>[0]['resolveToolAccessLevel'];
    refreshDriftedToolSchema?: Parameters<typeof wrapExecuteCallBatchWithSelfHealing>[0]['refreshDriftedSchemaFn'];
    repairToolArgsWithModel?: Parameters<typeof wrapExecuteCallBatchWithSelfHealing>[0]['repairArgsWithModelFn'];
    onSelfHealingEvent?: Parameters<typeof wrapExecuteCallBatchWithSelfHealing>[0]['onSelfHealingEvent'];
    onSchemaDriftDetected?: Parameters<typeof wrapExecuteCallBatchWithSelfHealing>[0]['onSchemaDriftDetected'];
    enableObservationMasking?: unknown;
    observationKeepLastTurns?: unknown;
    observationMaskMinChars?: unknown;
    currentWorktreeEpoch?: unknown;
    fileEpochs?: Record<string, unknown> | null;
    onObservationMasked?(evt: HarnessRecord): unknown;
    escalationAdapter?: {
        explorationModel?: string;
        evaluateTurn?(args: HarnessRecord): {
            taskSignature?: string;
            taskBucket?: string;
            phase?: string;
            shouldEscalate?: boolean;
            target?: {
                provider: string;
                model: string;
                tier?: string;
                baseUrl?: string;
            } | null;
            reasons?: string[];
            signals?: unknown;
            rankedTargets?: unknown;
        } | null;
        recordFeedback?(args: HarnessRecord): unknown;
    } | null;
    onModelEscalated?(evt: HarnessRecord): unknown;
    codingTurnRouter?: {
        routeTurn?(args: HarnessRecord): {
            tier?: string;
            provider?: string;
            model?: string;
            reason?: string;
            signals?: string[];
            escalated?: boolean;
            deescalated?: boolean;
        } | null;
    } | null;
    onCodingTurnRouted?(evt: HarnessRecord): unknown;
    enableLowGainStopping?: unknown;
    lowGainPatienceRounds?: unknown;
    enableTerminationLagGuard?: unknown;
    enableLoopGuardRecovery?: unknown;
    enableCycleAndStagnationDetection?: unknown;
    enableGroundedProgressTracking?: unknown;
    enableHarnessDedup?: unknown;
    sharedStepBudget?: {
        consume?(n: number): {
            allowed: boolean;
            used?: number;
            limit?: number;
            [key: string]: unknown;
        };
        canConsume?(n: number): boolean;
        snapshot?(): unknown;
        remaining?(): number;
    } | null;
}
export interface HarnessEscalationState {
    activeTarget: {
        provider: string;
        model: string;
        tier?: string;
        baseUrl?: string;
    } | null;
    failedTargetKeys: Set<string>;
    reasons: string[];
    taskSignature: string;
    taskBucket: string;
    usage: {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
    };
    feedbackRecorded: boolean;
}
//# sourceMappingURL=harness-types.d.ts.map