/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { DEFAULT_MAX_RUN_STEPS, DEFAULT_WORKER_ALARM_DELAY_MS, clampMaxRunSteps, } from './run-state.js';
import { DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, createGroundedProgressTracker, createLowGainStopTracker, createRepeatCallDetector, createTerminationLagGuard, isDtocTool, normalizeDtocState, planWorkerSliceExecution, prepareCompactedLoopContext, withSynthesisStopNote, } from './agent-loop.js';
import { appendRopeItem, commonPrefixLength, computeRopeStats, createRopeStore, fromArrayToRope, } from '../data/hashrope.js';
import { createTransientSequence, } from '../data/transient-seq.js';
import { createPersistentThunkPool } from '../data/persistent-thunk.js';
import { DEFAULT_FALLBACK_TEXT_MODELS, DEFAULT_PRIMARY_TEXT_MODEL, buildTextModelAttemptSequence, createCooldownTracker, resolveThinkingLevelForModel, unwrapGeminiError, } from './gemini-cascade.js';
import { buildOrUpdateContextGraph, normalizeContextGraph, } from './recap-context-graph.js';
import { isFocusMemoryTool, normalizeFocusState, } from './focus-compression.js';
import { canonicalizeToolDeclarations, computePrefixHash61, deduplicateConversationContextTurns, normalizeContextPilotIndex, trackPrefixCacheTelemetry, } from './contextpilot.js';
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, } from './speculative-tool-cache.js';
import { createOverlappedSyncScheduler, createTurnCheckpointElisionTracker, } from '../workspace/checkpoint-elision.js';
import { createAgenticPlanCache } from './agentic-plan-cache.js';
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, normalizeSelfHealingState, repairToolArgumentsFromSchema, } from './self-healing.js';
import { DEFAULT_OBSERVATION_KEEP_LAST_TURNS, DEFAULT_OBSERVATION_MASK_MIN_CHARS, createObservationMaskAccumulator, maskOldToolResponsesForPrompt, recordObservationMaskStats, } from './observation-masking.js';
import { accumulateUsageMetadata } from './provider-escalation.js';
import { logSwallowed } from '../error-log.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, createAgenticPlanCache, SELF_HEALING_VERSION, createSelfHealingController, classifyToolFailureDiagnostic, repairToolArgumentsFromSchema, buildSchemaFirstDiagnosticEnvelope, };
import { buildManagedLoopStepMeta, estimateHarnessPromptChars, mergeHarnessToolDeclarations, normalizeHarnessInputTurns as normalizeInputTurns, wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, } from "./harness-wrappers.js";
export { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, };
import { clonePlainState, collectWorkerCallOutcomes, detectWriteToolReportedOk, evaluateManifestChanged, executeHarnessDtocCalls, executeHarnessFocusCalls, mergeWorkspaceStateEpoch, parseNonNegativeIntEpoch, resolveHarnessDynamicRoute, } from './harness-helpers.js';
import { buildHarnessExitPayload, buildPlanTemplatePayloadArgs, createHarnessEscalationState, normalizeObservedFileEpochs, recordHarnessEscalationFeedback, resolveNextCascadeAttemptPos, resolveSharedBudgetStats, } from './harness-state-helpers.js';
import { tryExecuteHarnessPlanCacheFastPath } from './harness-plan-cache.js';
export { evaluateManifestChanged, mergeWorkspaceStateEpoch, };
export async function runManagedToolLoop({ keys = [], primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS, requestedLevel = 'HIGH', workerOffset: rawWorkerOffset = 0, cooldownTracker: rawCooldownTracker = null, contents = [], systemInstruction = '', compactionSummary = '', toolDeclarations = [], resolveToolDeclarations = undefined, round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, sliceRounds = 0, alarmDelayMs: rawAlarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS, recentCallSignatures: rawRecentCallSignatures = [], loopGuardState: rawLoopGuardState = null, runId: rawRunId = '', workspaceId: rawWorkspaceId = 'default', thunkPool: rawThunkPool = null, onQuotaCharge = undefined, pendingCall = null, remainingCalls = [], completedResponseParts = [], forceDecision = null, traceSteps = [], offloadThresholdBytes: rawOffloadThresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, compactionTurnThreshold: rawCompactionTurnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, compactionByteThreshold: rawCompactionByteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, compactionRecentTurns: rawCompactionRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, compactionMode: rawCompactionMode = 'recap_hybrid', compactionTimeoutMs: rawCompactionTimeoutMs = 8000, compactionState = null, appendOnlyCompactFn = undefined, recapGraph = null, focusState = null, dtocState = null, dtocCompactMinBytes: rawDtocCompactMinBytes = DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, enableDtocTools: rawEnableDtocTools = 'auto', fetchArtifact = undefined, capabilityVars: rawCapabilityVars = null, onDtocRestored = undefined, contextIndex = null, enableFocusTools: rawEnableFocusTools = 'auto', enableContextPilot = true, runSteps = [], taskQuery: rawTaskQuery = '', routingMode, banditRouter: rawBanditRouter = null, cscrRouter: rawCscrRouter = null, enableStepRoleRouting = false, quotaSummary: rawQuotaSummary = null, quotaToday: rawQuotaToday = null, qbatFeatures: rawQbatFeatures = null, resolveRoutingContext = undefined, threadRole: rawThreadRole = 'worker', saveArtifact = undefined, beforeCompact = undefined, summarizeHistory = null, generateRound, streamFinalAnswer = undefined, executeCallBatch, executePrefetchRead = null, speculativeCache = null, enableSpeculativeCache = true, manageSpeculativeCacheInBatch = true, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, isAborted = () => false, onMeta = undefined, onModelRouted = undefined, onChunk = undefined, onModelFallback = undefined, onContextCompacted = undefined, onFocusConsolidated = undefined, onRoundCheckpoint = undefined, onSlicePause = undefined, onLoopGuardStop = undefined, resolveWorkspaceStateEpoch: rawResolveWorkspaceStateEpoch = undefined, onWorkspaceDeltaSync = undefined, syncScheduler = null, enableCheckpointElision = true, estimatedSnapshotBytes: rawEstimatedSnapshotBytes = 64 * 1024, sleepFn = undefined, planCache = null, enablePlanCache = true, routineId: rawRoutineId = '', domainPackId: rawDomainPackId = '', topicScope: rawTopicScope = '', allowedConnectors: rawAllowedConnectors = [], memoryTainted: rawMemoryTainted = false, bindPlanSlots = undefined, onPlanCacheHit = undefined, onPlanTemplateExtracted = undefined, enableSelfHealing = true, selfHealingState = null, selfHealingController = null, maxHealAttemptsPerCall: rawMaxHealAttemptsPerCall = undefined, maxHealAttemptsPerRun: rawMaxHealAttemptsPerRun = undefined, maxRepairTokenBudget: rawMaxRepairTokenBudget = undefined, repairBackoffMs: rawRepairBackoffMs = undefined, resolveToolAccessLevel = null, refreshDriftedToolSchema = null, repairToolArgsWithModel = null, onSelfHealingEvent = null, onSchemaDriftDetected = null, enableObservationMasking = true, observationKeepLastTurns: rawObservationKeepLastTurns = DEFAULT_OBSERVATION_KEEP_LAST_TURNS, observationMaskMinChars: rawObservationMaskMinChars = DEFAULT_OBSERVATION_MASK_MIN_CHARS, currentWorktreeEpoch = null, fileEpochs = null, onObservationMasked = undefined, escalationAdapter = null, onModelEscalated = undefined, codingTurnRouter = null, onCodingTurnRouted = undefined, enableLowGainStopping = true, lowGainPatienceRounds: rawLowGainPatienceRounds = DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, enableTerminationLagGuard = true, enableLoopGuardRecovery = true, enableCycleAndStagnationDetection = true, enableGroundedProgressTracking = true, enableHarnessDedup = true, sharedStepBudget = null, } = {}) {
    const workerOffset = Number(rawWorkerOffset) || 0;
    const runId = String(rawRunId || '');
    const workspaceId = String(rawWorkspaceId || 'default');
    const alarmDelayMs = Number(rawAlarmDelayMs) || DEFAULT_WORKER_ALARM_DELAY_MS;
    const recentCallSignatures = Array.isArray(rawRecentCallSignatures) ? rawRecentCallSignatures : [];
    const loopGuardState = rawLoopGuardState && typeof rawLoopGuardState === 'object' ? rawLoopGuardState : null;
    const offloadThresholdBytes = Number(rawOffloadThresholdBytes) || DEFAULT_OFFLOAD_THRESHOLD_BYTES;
    const compactionTurnThreshold = Number(rawCompactionTurnThreshold) || DEFAULT_COMPACTION_TURN_THRESHOLD;
    const compactionByteThreshold = Number(rawCompactionByteThreshold) || DEFAULT_COMPACTION_BYTE_THRESHOLD;
    const compactionRecentTurns = Number(rawCompactionRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS;
    const compactionMode = String(rawCompactionMode || 'recap_hybrid');
    const compactionTimeoutMs = Number(rawCompactionTimeoutMs) || 8000;
    const dtocCompactMinBytes = Number(rawDtocCompactMinBytes) || DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES;
    const enableDtocTools = rawEnableDtocTools === false || rawEnableDtocTools === true || rawEnableDtocTools === 'always'
        ? rawEnableDtocTools
        : 'auto';
    const enableFocusTools = rawEnableFocusTools === false || rawEnableFocusTools === true || rawEnableFocusTools === 'always'
        ? rawEnableFocusTools
        : 'auto';
    const capabilityVars = rawCapabilityVars && typeof rawCapabilityVars === 'object' ? rawCapabilityVars : null;
    const taskQuery = String(rawTaskQuery || '');
    const threadRole = String(rawThreadRole || 'worker');
    const routineId = String(rawRoutineId || '');
    const domainPackId = String(rawDomainPackId || '');
    const topicScope = String(rawTopicScope || '');
    const allowedConnectors = Array.isArray(rawAllowedConnectors) ? rawAllowedConnectors.map(v => String(v || '')) : [];
    const memoryTainted = Boolean(rawMemoryTainted);
    const quotaSummary = rawQuotaSummary && typeof rawQuotaSummary === 'object' ? rawQuotaSummary : null;
    const quotaToday = rawQuotaToday && typeof rawQuotaToday === 'object' ? rawQuotaToday : null;
    const qbatFeatures = rawQbatFeatures && typeof rawQbatFeatures === 'object' ? rawQbatFeatures : null;
    const estimatedSnapshotBytes = Number(rawEstimatedSnapshotBytes) || 64 * 1024;
    const observationKeepLastTurns = Number(rawObservationKeepLastTurns) || DEFAULT_OBSERVATION_KEEP_LAST_TURNS;
    const observationMaskMinChars = Number(rawObservationMaskMinChars) || DEFAULT_OBSERVATION_MASK_MIN_CHARS;
    const lowGainPatienceRounds = Number(rawLowGainPatienceRounds) || DEFAULT_LOW_GAIN_PATIENCE_ROUNDS;
    const maxHealAttemptsPerCall = typeof rawMaxHealAttemptsPerCall === 'number' ? rawMaxHealAttemptsPerCall : undefined;
    const maxHealAttemptsPerRun = typeof rawMaxHealAttemptsPerRun === 'number' ? rawMaxHealAttemptsPerRun : undefined;
    const maxRepairTokenBudget = typeof rawMaxRepairTokenBudget === 'number' ? rawMaxRepairTokenBudget : undefined;
    const repairBackoffMs = typeof rawRepairBackoffMs === 'number' ? rawRepairBackoffMs : undefined;
    const banditRouter = rawBanditRouter;
    const cscrRouter = rawCscrRouter;
    const thunkPool = rawThunkPool;
    const resolveWorkspaceStateEpoch = rawResolveWorkspaceStateEpoch;
    const cooldownTracker = rawCooldownTracker;
    const tracker = cooldownTracker || createCooldownTracker();
    const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [];
    if (!keyList.length) {
        throw new Error('No Gemini API keys configured');
    }
    tracker.syncKeys(keyList);
    const clampedMaxRounds = clampMaxRunSteps(maxRounds);
    const effectiveSliceRounds = Number(sliceRounds) > 0 ? Math.max(1, Math.min(8, Math.round(Number(sliceRounds)))) : 0;
    const initialLoopGuard = loopGuardState && typeof loopGuardState === 'object' && !Array.isArray(loopGuardState) ? loopGuardState : null;
    const repeatDetector = createRepeatCallDetector({
        initialHistory: recentCallSignatures,
        initialState: initialLoopGuard?.repeatState || null,
        enableCycleDetection: enableCycleAndStagnationDetection !== false,
        enableErrorStagnation: enableCycleAndStagnationDetection !== false,
    });
    const lowGainTracker = enableLowGainStopping !== false || enableLoopGuardRecovery !== false
        ? createLowGainStopTracker({
            patienceRounds: lowGainPatienceRounds,
            initialState: initialLoopGuard?.lowGainState || null,
        })
        : null;
    const terminationLagGuard = enableTerminationLagGuard !== false ? createTerminationLagGuard() : null;
    const groundedProgressTracker = enableGroundedProgressTracking !== false ? createGroundedProgressTracker() : null;
    const activeSharedBudget = sharedStepBudget && typeof sharedStepBudget.consume === 'function' && typeof sharedStepBudget.snapshot === 'function'
        ? sharedStepBudget
        : null;
    let chargedSharedStepRound = -1;
    let pendingTerminationNudge = '';
    let loopRecoveryAttempted = Boolean(initialLoopGuard?.loopRecoveryAttempted);
    let earlyStopReason = '';
    let earlyStopNote = '';
    const getLoopGuardState = () => ({
        repeatState: repeatDetector.exportState
            ? repeatDetector.exportState()
            : {
                history: repeatDetector.getHistory(),
                cycleHistory: repeatDetector.getHistory(),
                outcomeErrorHistory: [],
            },
        lowGainState: lowGainTracker?.exportState ? lowGainTracker.exportState() : null,
        loopRecoveryAttempted,
    });
    const activeThunkPool = thunkPool && typeof thunkPool.resolveSummary === 'function'
        ? thunkPool
        : createPersistentThunkPool({ onQuotaCharge });
    const activeSelfHealingController = selfHealingController ||
        (enableSelfHealing !== false
            ? createSelfHealingController({
                ...(maxHealAttemptsPerCall !== undefined ? { maxAttemptsPerCall: maxHealAttemptsPerCall } : {}),
                ...(maxHealAttemptsPerRun !== undefined ? { maxAttemptsPerRun: maxHealAttemptsPerRun } : {}),
                ...(maxRepairTokenBudget !== undefined ? { maxRepairTokenBudget } : {}),
                ...(repairBackoffMs !== undefined ? { backoffMs: repairBackoffMs } : {}),
                initialState: selfHealingState ? normalizeSelfHealingState(selfHealingState) : null,
            })
            : null);
    const getSelfHealingSnapshot = () => activeSelfHealingController
        ? {
            selfHealingState: activeSelfHealingController.exportState(),
            selfHealingStats: activeSelfHealingController.getStats(),
        }
        : { selfHealingState: null, selfHealingStats: null };
    const buildExitPayload = (opts = {}) => {
        const gp = groundedProgressTracker ? groundedProgressTracker.getState() : null;
        const groundedProgress = gp && (gp.progressRounds > 0 || gp.stagnationRounds > 0 || gp.regressionCount > 0 || gp.noOpWritesDetected > 0)
            ? gp
            : undefined;
        return buildHarnessExitPayload({
            activeSummary,
            activeCompactionState,
            lastAppendOnlyCacheMetrics,
            activeRecapGraph,
            activeFocusState,
            activeDtocState,
            activeContextIndex,
            thunkStats: activeThunkPool.getStats(),
            speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
            observationMaskAcc,
            selfHealingSnapshot: getSelfHealingSnapshot(),
            apcStats: planCache?.getStats?.() || null,
            earlyStopReason,
            loopRecoveryAttempted,
            loopGuardState: getLoopGuardState(),
            sharedBudgetStats: resolveSharedBudgetStats(activeSharedBudget),
            lastPassingVerification: terminationLagGuard?.getState().hasPassedVerification
                ? terminationLagGuard.getState()
                : undefined,
            groundedProgress,
        }, { meta: lastMeta, ...opts });
    };
    const { hasExplicitInput: hasExplicitFileEpochsInput, epochs: observedFileEpochs } = normalizeObservedFileEpochs(fileEpochs);
    let hasObservedFileEpochUpdates = hasExplicitFileEpochsInput;
    const resolveEffectiveFileEpochs = () => hasObservedFileEpochUpdates ? observedFileEpochs : undefined;
    let lastObservedWorktreeEpoch = parseNonNegativeIntEpoch(currentWorktreeEpoch);
    const typedExecuteCallBatch = typeof executeCallBatch === 'function'
        ? executeCallBatch
        : undefined;
    let liveContentsProvider = () => [];
    const selfHealingWrappedExecuteCallBatch = typedExecuteCallBatch && activeSelfHealingController
        ? wrapExecuteCallBatchWithSelfHealing({
            executeCallBatch: typedExecuteCallBatch,
            controller: activeSelfHealingController,
            toolDeclarations: toolDeclarations,
            resolveToolDeclarations: resolveToolDeclarations
                ? (ctx) => resolveToolDeclarations({ round: ctx.round, activeContents: liveContentsProvider(), currentDeclarations: toolDeclarations })
                : null,
            resolveToolAccessLevel,
            refreshDriftedSchemaFn: refreshDriftedToolSchema,
            repairArgsWithModelFn: repairToolArgsWithModel,
            isAborted,
            sleepFn,
            onSelfHealingEvent,
            onSchemaDriftDetected,
        })
        : typedExecuteCallBatch;
    const activeSpeculativeCache = speculativeCache || (enableSpeculativeCache !== false ? createSpeculativeToolCache({ maxEntries: 160 }) : null);
    const effectiveExecuteCallBatch = typeof selfHealingWrappedExecuteCallBatch === 'function' && activeSpeculativeCache && manageSpeculativeCacheInBatch !== false
        ? wrapExecuteCallBatchWithSpeculativeCache({
            executeCallBatch: selfHealingWrappedExecuteCallBatch,
            speculativeCache: activeSpeculativeCache,
            workspaceId,
            executePrefetchRead,
            isAborted,
            onSpeculativeCacheHit,
            onSpeculativePrefetch,
            getSelfHealingSnapshot: activeSelfHealingController ? getSelfHealingSnapshot : null,
        })
        : selfHealingWrappedExecuteCallBatch;
    const activeSyncScheduler = syncScheduler && typeof syncScheduler.schedule === 'function' && typeof syncScheduler.flush === 'function'
        ? syncScheduler
        : createOverlappedSyncScheduler();
    const readWorkspaceEpochSnapshot = async (refresh = true) => {
        if (enableCheckpointElision === false || typeof resolveWorkspaceStateEpoch !== 'function') {
            return null;
        }
        try {
            return (await resolveWorkspaceStateEpoch({ workspaceId, refresh })) || null;
        }
        catch (err) {
            logSwallowed('managed-agent-harness:readWorkspaceEpochSnapshot', err);
            return null;
        }
    };
    const initialWsState = await readWorkspaceEpochSnapshot(true);
    const elisionTracker = enableCheckpointElision !== false
        ? createTurnCheckpointElisionTracker({
            estimatedSnapshotBytes,
            initialWorkspaceEpoch: Number(initialWsState?.stateEpoch ?? 0),
            initialWorkspaceHash: String(initialWsState?.manifestHash || ''),
        })
        : null;
    const scheduleOverlappedWorkspaceSync = ({ roundNum, decision, preState, postState, calls, }) => {
        if (!elisionTracker || decision?.elideWorkspaceSnapshot || typeof onWorkspaceDeltaSync !== 'function') {
            return;
        }
        elisionTracker.recordOverlappedSyncScheduled();
        activeSyncScheduler
            .schedule(String(workspaceId || 'default'), async () => onWorkspaceDeltaSync({
            workspaceId,
            runId,
            round: roundNum,
            decision,
            preState,
            postState,
            calls,
        }))
            .then((taskRes) => {
            if (taskRes?.ok) {
                elisionTracker.recordOverlappedSyncCompleted(taskRes.durationMs, { waitedMs: taskRes.waitedMs });
            }
        })
            .catch((err) => {
            logSwallowed('managed-agent-harness:onWorkspaceDeltaSync', err);
        });
    };
    const finalizeCheckpointElision = async () => {
        await activeSyncScheduler.flush().catch((err) => {
            logSwallowed('managed-agent-harness:syncFlush', err);
        });
        if (!elisionTracker)
            return null;
        return {
            ...elisionTracker.getStats(),
            scheduler: activeSyncScheduler.getStats(),
        };
    };
    let contentsSeq = createTransientSequence(normalizeInputTurns(contents));
    liveContentsProvider = () => contentsSeq.toArray();
    const traceSeq = createTransientSequence(Array.isArray(traceSteps) ? traceSteps : []);
    const ropeStore = createRopeStore();
    let activeRopeRoot = fromArrayToRope(ropeStore, contentsSeq.toArray());
    let activeSummary = String(compactionSummary || '');
    let activeRecapGraph = recapGraph
        ? normalizeContextGraph(recapGraph, runId)
        : buildOrUpdateContextGraph(contentsSeq.toArray(), {
            runId,
            ropeRootHash: activeRopeRoot,
            runSteps: Array.isArray(runSteps) && runSteps.length ? runSteps : traceSeq.toArray(),
        });
    let activeFocusState = normalizeFocusState(focusState);
    let activeDtocState = normalizeDtocState(dtocState);
    let activeContextIndex = normalizeContextPilotIndex(contextIndex);
    let activeCompactionState = compactionState && typeof compactionState === 'object' ? compactionState : null;
    let lastAppendOnlyCacheMetrics = null;
    const useAppendOnlyCompaction = String(compactionMode || '').trim().toLowerCase() === 'append_only_watermark' &&
        typeof appendOnlyCompactFn === 'function';
    const rawAppendOnlyContents = useAppendOnlyCompaction ? contentsSeq.toArray().slice() : [];
    let rawAppendOnlyRollbackLen = null;
    let lastNovelSnap = contentsSeq.snapshot();
    let lastNovelRopeRoot = activeRopeRoot;
    let lastNovelAppendOnlyLen = rawAppendOnlyContents.length;
    let lastNovelSummary = activeSummary;
    const loopGuardRecoveryEnabled = enableLoopGuardRecovery !== false;
    let lastNovelCompactionStateSrc = activeCompactionState;
    let lastNovelFocusStateSrc = activeFocusState;
    let lastNovelRecapGraphSrc = activeRecapGraph;
    let lastNovelDtocStateSrc = activeDtocState;
    let lastNovelContextIndexSrc = activeContextIndex;
    let contextIndexToolOrderDirty = false;
    let lastNovelCompactionState = loopGuardRecoveryEnabled && activeCompactionState ? clonePlainState(activeCompactionState) : null;
    let lastNovelFocusState = loopGuardRecoveryEnabled ? clonePlainState(activeFocusState) : activeFocusState;
    let lastNovelRecapGraph = loopGuardRecoveryEnabled ? clonePlainState(activeRecapGraph) : activeRecapGraph;
    let lastNovelDtocState = loopGuardRecoveryEnabled ? clonePlainState(activeDtocState) : activeDtocState;
    let lastNovelContextIndex = loopGuardRecoveryEnabled ? clonePlainState(activeContextIndex) : activeContextIndex;
    const pushContentTurn = (turn) => {
        contentsSeq.push(turn);
        if (useAppendOnlyCompaction) {
            rawAppendOnlyContents.push(turn);
        }
    };
    const systemPrefixHash = computePrefixHash61(String(systemInstruction || ''));
    if (systemPrefixHash && !activeContextIndex.systemPrefixHash) {
        activeContextIndex.systemPrefixHash = systemPrefixHash;
        contextIndexToolOrderDirty = true;
    }
    let prevRoundRopeRoot = '';
    let currentRound = Math.max(0, Math.round(Number(round) || 0));
    const loopStartedMs = Date.now();
    const executedToolCallsForApc = [];
    let apcRunResult = null;
    const observationMaskAcc = createObservationMaskAccumulator();
    const extractAndRecordPlanTemplate = async ({ modelUsed = '', finalSuccess = true } = {}) => {
        if (!finalSuccess || apcRunResult?.hit)
            return null;
        if (!planCache || enablePlanCache === false || memoryTainted)
            return null;
        if (!executedToolCallsForApc.length)
            return null;
        try {
            const rec = planCache.recordFromRun(buildPlanTemplatePayloadArgs({
                workspaceId,
                taskQuery,
                routineId,
                threadRole,
                domainPackId,
                topicScope,
                allowedConnectors,
                executedCalls: executedToolCallsForApc,
                memoryTainted,
                modelUsed,
                loopStartedMs,
            }));
            if (rec?.template) {
                await onPlanTemplateExtracted?.({
                    template: rec.template,
                    created: Boolean(rec.created),
                    updated: Boolean(rec.updated),
                    workspaceId,
                    routineId,
                });
            }
            return rec;
        }
        catch (err) {
            logSwallowed('managed-agent-harness:extractAndRecordPlanTemplate', err);
            return null;
        }
    };
    const mergeFocusDeclarations = (decls = []) => mergeHarnessToolDeclarations({
        decls,
        enableFocusTools,
        enableDtocTools,
        hasFocusState: Boolean(activeFocusState.activePhase || activeFocusState.knowledgeBlocks.length > 0),
        hasDtocEntries: activeDtocState.order.length > 0,
        hasFetchArtifact: typeof fetchArtifact === "function",
    });
    const executeDtocCalls = async ({ dtocCalls = [], roundNum = 0 } = {}) => {
        const out = await executeHarnessDtocCalls({
            dtocCalls,
            roundNum,
            dtocState: activeDtocState,
            fetchArtifact: fetchArtifact ?? null,
            capabilityVars,
            runId,
            traceSeq,
            onDtocRestored: onDtocRestored ?? null,
        });
        activeDtocState = out.dtocState;
        return { dtocResponseParts: out.dtocResponseParts };
    };
    const executeFocusCalls = async ({ focusCalls = [], roundNum = 0, protectedTailCount = 0 } = {}) => {
        const out = await executeHarnessFocusCalls({
            focusCalls,
            roundNum,
            protectedTailCount,
            focusState: activeFocusState,
            contentsSeq,
            ropeStore,
            activeRopeRoot,
            activeSummary,
            activeRecapGraph,
            traceSeq,
            onFocusConsolidated: onFocusConsolidated ?? null,
            onContextCompacted: onContextCompacted ?? null,
        });
        activeFocusState = out.focusState;
        contentsSeq = out.contentsSeq;
        activeRopeRoot = out.activeRopeRoot;
        return { focusResponseParts: out.focusResponseParts, prunedThisBatch: out.prunedThisBatch };
    };
    const getEffectiveRunSteps = () => {
        const tArr = traceSeq.toArray();
        return tArr.length ? tArr : (Array.isArray(runSteps) ? runSteps : []);
    };
    const refreshRecapGraph = () => {
        activeRecapGraph = buildOrUpdateContextGraph(contentsSeq.toArray(), {
            existingGraph: activeRecapGraph,
            runId,
            ropeRootHash: activeRopeRoot,
            runSteps: getEffectiveRunSteps(),
        });
        return activeRecapGraph;
    };
    let lastCompactedRopeRoot = '';
    let lastDedupRopeRoot = '';
    let cachedToolLayout = null;
    let lastRoundNeedsCompaction = true;
    const runCompaction = async (stage = 'pre_round') => {
        if (typeof beforeCompact === 'function') {
            try {
                const preCompactVerdict = await beforeCompact({
                    stage,
                    round: currentRound,
                    turnCount: contentsSeq.length,
                });
                if (preCompactVerdict?.blocked) {
                    return {
                        compacted: false,
                        offloadedCount: 0,
                        blockedByHook: true,
                        reason: String(preCompactVerdict.reason || 'Blocked by PreCompact hook.'),
                    };
                }
            }
            catch (err) {
                logSwallowed('managed-agent-harness:beforeCompact', err);
                return {
                    compacted: false,
                    offloadedCount: 0,
                    blockedByHook: true,
                    reason: 'Blocked by PreCompact hook error (fail-closed).',
                };
            }
        }
        const frozenBefore = contentsSeq.snapshot();
        const res = await prepareCompactedLoopContext({
            contents: frozenBefore.toArray(),
            contentsSeq: frozenBefore,
            compactionSummary: activeSummary,
            runId,
            workspaceId,
            thresholdBytes: offloadThresholdBytes,
            turnThreshold: compactionTurnThreshold,
            byteThreshold: compactionByteThreshold,
            keepRecentTurns: compactionRecentTurns,
            saveArtifactFn: saveArtifact,
            summarizeFn: summarizeHistory,
            ropeStore,
            ropeRootHash: activeRopeRoot,
            thunkPool: activeThunkPool,
            onQuotaCharge,
            recapGraph: activeRecapGraph,
            runSteps: getEffectiveRunSteps(),
            taskQuery,
            compactionMode,
            compactionTimeoutMs,
            compactionState: activeCompactionState,
            appendOnlyCompactFn: appendOnlyCompactFn,
            rawContents: useAppendOnlyCompaction ? rawAppendOnlyContents : null,
            dtocState: activeDtocState,
            dtocCompactMinBytes,
            round: currentRound,
        });
        if (res.offloadedCount > 0 || res.compacted || (useAppendOnlyCompaction && res.compactionState)) {
            contentsSeq = res.contentsSeq ? res.contentsSeq.thaw() : createTransientSequence(res.contents);
        }
        activeSummary = res.compactionSummary;
        if (res.compactionState && typeof res.compactionState === 'object') {
            activeCompactionState = res.compactionState;
        }
        if (res.cacheMetrics) {
            lastAppendOnlyCacheMetrics = res.cacheMetrics;
        }
        if (res.ropeRootHash) {
            activeRopeRoot = res.ropeRootHash;
        }
        if (res.recapGraph) {
            activeRecapGraph = res.recapGraph;
        }
        if (res.dtocState) {
            activeDtocState = normalizeDtocState(res.dtocState);
        }
        lastCompactedRopeRoot = activeRopeRoot;
        lastRoundNeedsCompaction = false;
        if (res.offloadedCount > 0 || res.compacted || (res.dtocCompactedPlaceholdersCount || 0) > 0) {
            await onContextCompacted?.({
                stage,
                round: currentRound,
                offloadedCount: res.offloadedCount,
                offloadDeduplicatedCount: res.offloadDeduplicatedCount || 0,
                savedBytes: res.savedBytes,
                compacted: res.compacted,
                foldedTurnCount: res.foldedTurnCount,
                compactorModel: res.compactorModel || DEFAULT_COMPACTION_MODEL,
                compactionSummary: activeSummary,
                compactionState: activeCompactionState,
                cacheMetrics: res.cacheMetrics || null,
                historyResetReason: res.historyResetReason || null,
                summaryThunkKey: res.summaryThunkKey || '',
                summaryThunkHit: Boolean(res.summaryThunkHit),
                compactionCreditCharged: Number(res.compactionCreditCharged || 0),
                artifacts: res.offloadedArtifacts,
                dtocFoldedArtifacts: res.dtocFoldedArtifacts || [],
                dtocCompactedPlaceholdersCount: res.dtocCompactedPlaceholdersCount || 0,
                dtocManifest: res.dtocManifest || '',
                dtocState: activeDtocState,
                ropeRootHash: activeRopeRoot,
                hashropeStats: res.hashropeStats,
                transientStats: contentsSeq.getStats(),
                thunkStats: res.thunkStats || activeThunkPool.getStats(),
                recapGraph: activeRecapGraph,
                focusState: activeFocusState,
                recapStats: res.recapStats || null,
                recapUsed: Boolean(res.recapUsed),
                llmCompactionSkipped: Boolean(res.llmCompactionSkipped),
                llmFallbackToRecap: Boolean(res.llmFallbackToRecap),
                preservedErrorChainIds: Array.isArray(res.preservedErrorChainIds) ? res.preservedErrorChainIds : [],
                comaStats: res.comaStats || null,
                triageStats: res.triageStats || null,
            });
        }
        return res;
    };
    let lastMeta = {
        model: primaryModel,
        fallbackFrom: '',
        thinkingLevel: resolveThinkingLevelForModel(requestedLevel, primaryModel),
        requestedThinkingLevel: requestedLevel,
    };
    if (pendingCall && typeof effectiveExecuteCallBatch === 'function') {
        const batchCalls = [pendingCall, ...(Array.isArray(remainingCalls) ? remainingCalls : [])];
        const preResumeSnap = contentsSeq.snapshot();
        const preResumeWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : null;
        const batchRes = await effectiveExecuteCallBatch({
            calls: batchCalls,
            round: currentRound,
            isFirstResumed: true,
            completedResponseParts: Array.isArray(completedResponseParts) ? [...completedResponseParts] : [],
            forceDecision,
            activeContents: preResumeSnap.toArray(),
            contentsSnapshot: preResumeSnap,
            compactionSummary: activeSummary,
            focusState: activeFocusState,
            dtocState: activeDtocState,
            modelMeta: lastMeta,
            repeatDetector,
            speculativeCache: activeSpeculativeCache,
        });
        if (batchRes?.dtocState) {
            activeDtocState = normalizeDtocState(batchRes.dtocState);
        }
        if (batchRes?.paused) {
            const checkpointElisionStats = await finalizeCheckpointElision();
            return buildExitPayload({
                pausedForApproval: Boolean(batchRes.pausedForApproval),
                pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                approval: batchRes.approval || null,
                round: currentRound,
                meta: lastMeta,
                contentsSnapshot: preResumeSnap,
                transientStats: preResumeSnap.getStats(),
                checkpointElisionStats,
                includeSpeculativeStats: true,
            });
        }
        const resumedTurn = { role: 'user', parts: batchRes?.responseParts || [] };
        pushContentTurn(resumedTurn);
        if (Array.isArray(batchRes?.traceSteps) && batchRes.traceSteps.length > 0) {
            traceSeq.push(...batchRes.traceSteps);
        }
        activeRopeRoot = appendRopeItem(ropeStore, activeRopeRoot, resumedTurn);
        await runCompaction('post_resume_batch');
        refreshRecapGraph();
        currentRound += 1;
        const postResumeWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : null;
        const resumeElisionDecision = elisionTracker
            ? elisionTracker.evaluateRound({
                round: currentRound,
                calls: batchCalls,
                ...(preResumeWsState ? { preWorkspaceEpoch: preResumeWsState.stateEpoch, preWorkspaceHash: preResumeWsState.manifestHash } : {}),
                ...(postResumeWsState ? { postWorkspaceEpoch: postResumeWsState.stateEpoch, postWorkspaceHash: postResumeWsState.manifestHash } : {}),
                ropeRootHash: activeRopeRoot,
                compactionSummary: activeSummary,
                focusState: activeFocusState,
            })
            : null;
        scheduleOverlappedWorkspaceSync({
            roundNum: currentRound,
            decision: resumeElisionDecision,
            preState: preResumeWsState,
            postState: postResumeWsState,
            calls: batchCalls,
        });
        const checkpointSnap = contentsSeq.checkpoint();
        const traceSnap = traceSeq.checkpoint();
        const checkpointStats = computeRopeStats(ropeStore, activeRopeRoot, { mode: 'dual_write' });
        const transientStats = checkpointSnap.getStats();
        const checkpointContentsArr = checkpointSnap.toArray();
        const checkpointTracesArr = traceSnap.toArray();
        await onRoundCheckpoint?.({
            round: currentRound,
            activeContents: checkpointContentsArr,
            contentsSnapshot: checkpointSnap,
            traceSteps: checkpointTracesArr,
            traceStepsSnapshot: traceSnap,
            transientStats,
            ropeStore,
            ropeRootHash: activeRopeRoot,
            hashropeStats: checkpointStats,
            recapGraph: activeRecapGraph,
            focusState: activeFocusState,
            dtocState: activeDtocState,
            contextIndex: activeContextIndex,
            compactionSummary: activeSummary,
            compactionState: activeCompactionState,
            recentCallSignatures: repeatDetector.getHistory(),
            loopGuardState: getLoopGuardState(),
            toolCount: batchCalls.length,
            thunkStats: activeThunkPool.getStats(),
            meta: lastMeta,
            ...(resumeElisionDecision ? { checkpointElision: resumeElisionDecision } : {}),
            ...getSelfHealingSnapshot(),
        });
        if (effectiveSliceRounds > 0) {
            const slicePlan = planWorkerSliceExecution({
                round: currentRound,
                maxRounds: clampedMaxRounds,
                roundsExecutedInSlice: 1,
                sliceRounds: effectiveSliceRounds,
                maxSliceRounds: 8,
                alarmDelayMs,
            });
            if (slicePlan.pauseForSlice && typeof onSlicePause === 'function') {
                const checkpointElisionStats = await finalizeCheckpointElision();
                const sliced = await onSlicePause({
                    round: currentRound,
                    maxRounds: clampedMaxRounds,
                    slicePlan,
                    activeContents: checkpointContentsArr,
                    contentsSnapshot: checkpointSnap,
                    traceSteps: checkpointTracesArr,
                    traceStepsSnapshot: traceSnap,
                    transientStats,
                    ropeStore,
                    ropeRootHash: activeRopeRoot,
                    hashropeStats: checkpointStats,
                    recapGraph: activeRecapGraph,
                    focusState: activeFocusState,
                    dtocState: activeDtocState,
                    contextIndex: activeContextIndex,
                    thunkStats: activeThunkPool.getStats(),
                    compactionSummary: activeSummary,
                    recentCallSignatures: repeatDetector.getHistory(),
                    loopGuardState: getLoopGuardState(),
                    meta: lastMeta,
                    ...(resumeElisionDecision ? { checkpointElision: resumeElisionDecision } : {}),
                    checkpointElisionStats,
                    ...getSelfHealingSnapshot(),
                });
                if (sliced !== false) {
                    return buildExitPayload({
                        sliced: true,
                        round: currentRound,
                        meta: lastMeta,
                        ropeRootHash: activeRopeRoot,
                        hashropeStats: checkpointStats,
                        contentsSnapshot: checkpointSnap,
                        traceStepsSnapshot: traceSnap,
                        transientStats,
                        checkpointElisionStats,
                    });
                }
            }
        }
    }
    const effectiveRoutingMode = routingMode ??
        (banditRouter || cscrRouter || enableStepRoleRouting === true ? 'auto' : 'deterministic');
    const isDeterministicRouting = routingMode === 'deterministic';
    const hasBanditRouter = !isDeterministicRouting && Boolean(banditRouter && typeof banditRouter.selectModelCascade === 'function');
    const hasCscrRouter = !isDeterministicRouting && Boolean(cscrRouter && typeof cscrRouter.routeStep === 'function');
    const hasAdaptiveRouter = isDeterministicRouting || hasBanditRouter || hasCscrRouter || enableStepRoleRouting === true;
    const estimatePromptChars = (arr = []) => estimateHarnessPromptChars(systemInstruction, arr);
    const resolveDynamicRoute = ({ roundNum = 0, isFinalSynthesis = false, activeContents = [], toolCount = 0, toolDeclarations: roundToolDecls = [], traceSteps: roundTraceSteps = [], } = {}) => resolveHarnessDynamicRoute({
        roundNum,
        isFinalSynthesis,
        activeContents,
        toolCount,
        toolDeclarations: roundToolDecls,
        traceSteps: roundTraceSteps,
        resolveRoutingContext: resolveRoutingContext
            ? (args) => resolveRoutingContext({
                round: Number(args.round || 0),
                isFinalSynthesis: Boolean(args.isFinalSynthesis),
                activeContents: Array.isArray(args.activeContents) ? args.activeContents : [],
                taskQuery: String(args.taskQuery || ''),
                qbatFeatures: args.qbatFeatures,
                quotaSummary: args.quotaSummary,
                quotaToday: args.quotaToday,
            })
            : null,
        estimatePromptChars,
        taskQuery,
        qbatFeatures,
        quotaSummary,
        quotaToday,
        threadRole,
        keyList,
        workerOffset,
        preferredKeyIndex: tracker.getPreferredKeyIndex(),
        primaryModel,
        fallbackModels,
        skippedModels: tracker.getSkippedModels(),
        cooldownPairs: tracker.getCooldownPairs(),
        disabledKeys: tracker.getDisabledKeySet(keyList),
        banditRouter,
        cscrRouter,
        enableStepRoleRouting: enableStepRoleRouting === true,
        hasCscrRouter,
        routingMode: effectiveRoutingMode,
    });
    let attempts = buildTextModelAttemptSequence({
        keys: keyList,
        workerOffset,
        preferredKeyIndex: tracker.getPreferredKeyIndex(),
        primaryModel,
        fallbackModels,
        skippedModels: tracker.getSkippedModels(),
        cooldownPairs: tracker.getCooldownPairs(),
        disabledKeys: tracker.getDisabledKeySet(keyList),
    });
    const requestDisabledKeys = new Set();
    let primaryTimeoutCount = 0;
    let lastErr = null;
    let streamedAnswerStarted = false;
    let roundsExecutedInSlice = 0;
    let pinnedAttemptPos = -1;
    let lastRoutedModel = '';
    const buildStepMeta = (targetStep, decision = null, extraPlan = null) => buildManagedLoopStepMeta({ targetStep, primaryModel, requestedLevel, decision, extraPlan });
    const escalationState = createHarnessEscalationState();
    const recordEscalationFeedbackOnce = (pass, finalRound, overrideTarget) => recordHarnessEscalationFeedback({
        escalationAdapter,
        escalationState,
        domainPackId,
        lastMeta,
        primaryModel,
        pass,
        finalRound,
        overrideTarget,
    });
    let pos = 0;
    let apcAttempted = false;
    while (pos >= 0 && pos < attempts.length) {
        if (isAborted())
            break;
        let activeStep = attempts[pos];
        if (requestDisabledKeys.has(activeStep.idx)) {
            pos += 1;
            continue;
        }
        if (activeStep.delayMs > 0 && !(hasAdaptiveRouter && pinnedAttemptPos === -1)) {
            if (typeof sleepFn === 'function') {
                await sleepFn(activeStep.delayMs, isAborted);
            }
            else {
                await new Promise(resolve => {
                    let settled = false;
                    let timer = null;
                    let poll = null;
                    const finish = () => {
                        if (settled)
                            return;
                        settled = true;
                        if (timer)
                            clearTimeout(timer);
                        if (poll)
                            clearInterval(poll);
                        resolve();
                    };
                    if (isAborted()) {
                        finish();
                        return;
                    }
                    timer = setTimeout(finish, activeStep.delayMs);
                    poll = setInterval(() => {
                        if (isAborted())
                            finish();
                    }, 25);
                });
            }
            if (isAborted())
                break;
        }
        let effectiveLevel = resolveThinkingLevelForModel(requestedLevel, activeStep.model);
        let hasMoreModels = attempts
            .slice(pos + 1)
            .some(a => a.model !== activeStep.model && !requestDisabledKeys.has(a.idx));
        let stepMeta = buildStepMeta(activeStep);
        if (!hasAdaptiveRouter) {
            lastMeta = stepMeta;
            onMeta?.(stepMeta);
        }
        let roundRollbackSnap = null;
        let activeCallStartMs = Date.now();
        let inFinalSynthesisPhase = false;
        let lastRoutingCtx = null;
        let lastStepRoleInfo = null;
        let lastCscrDecision = null;
        let lastEffectiveStep = activeStep;
        let lastEffectiveStepRole = '';
        let activeLlmPhase = false;
        try {
            // Test-Time Agentic Plan Caching (APC, arXiv:2506.14852):
            // Match cached parameterized plan via fast lookup and bind slots with small Flash-Lite model
            // before entering heavyweight multi-turn Plan-Act reasoning rounds.
            if (!apcAttempted &&
                currentRound === 0 &&
                !pendingCall &&
                enablePlanCache !== false &&
                planCache &&
                typeof planCache.lookup === 'function' &&
                typeof effectiveExecuteCallBatch === 'function' &&
                taskQuery &&
                (!activeSharedBudget || !activeSharedBudget.canConsume || activeSharedBudget.canConsume(1))) {
                apcAttempted = true;
                const apcOut = await tryExecuteHarnessPlanCacheFastPath({
                    planCache,
                    workspaceId,
                    taskQuery,
                    routineId,
                    threadRole,
                    domainPackId,
                    topicScope,
                    allowedConnectors,
                    toolDeclarations,
                    resolveToolDeclarations,
                    bindPlanSlots,
                    keyList,
                    tracker,
                    workerOffset,
                    activeSharedBudget,
                    contentsSeq,
                    ropeStore,
                    activeRopeRoot,
                    pushContentTurn,
                    effectiveExecuteCallBatch,
                    activeSummary,
                    activeFocusState,
                    activeRecapGraph,
                    activeContextIndex,
                    activeCompactionState,
                    stepMeta,
                    repeatDetector,
                    activeSpeculativeCache,
                    traceSeq,
                    isAborted,
                    runCompaction,
                    syncSeqAndRope: (nextSeq, nextRope) => {
                        contentsSeq = nextSeq;
                        activeRopeRoot = nextRope;
                    },
                    getLiveState: () => ({
                        contentsSeq,
                        activeRopeRoot,
                        activeSummary,
                        activeRecapGraph,
                        activeCompactionState,
                    }),
                    refreshRecapGraph,
                    elisionTracker,
                    readWorkspaceEpochSnapshot,
                    scheduleOverlappedWorkspaceSync,
                    onPlanCacheHit,
                    onRoundCheckpoint,
                    getLoopGuardState,
                    getThunkStats: () => activeThunkPool.getStats(),
                    getSelfHealingSnapshot,
                });
                contentsSeq = apcOut.contentsSeq;
                activeRopeRoot = apcOut.activeRopeRoot;
                if (apcOut.paused && apcOut.pausedRes) {
                    const checkpointElisionStats = await finalizeCheckpointElision();
                    const pausedSnap = contentsSeq.freeze();
                    return buildExitPayload({
                        pausedForApproval: Boolean(apcOut.pausedRes.pausedForApproval),
                        pausedForTakeover: Boolean(apcOut.pausedRes.pausedForTakeover),
                        approval: apcOut.pausedRes.approval || null,
                        round: currentRound,
                        meta: apcOut.pausedMeta,
                        contentsSnapshot: pausedSnap,
                        transientStats: pausedSnap.getStats(),
                        checkpointElisionStats,
                        includeSpeculativeStats: true,
                        includeApcStats: true,
                        apcResult: apcOut.pausedApcResult,
                    });
                }
                if (apcOut.apcRunResult) {
                    apcRunResult = apcOut.apcRunResult;
                    currentRound = apcOut.currentRound;
                }
            }
            const shouldSkipPlanActRounds = Boolean(apcRunResult?.hit && typeof streamFinalAnswer === 'function');
            for (let r = currentRound; !shouldSkipPlanActRounds && r < clampedMaxRounds; r++) {
                if (isAborted())
                    break;
                if (activeSharedBudget && typeof activeSharedBudget.consume === 'function' && chargedSharedStepRound !== r) {
                    const budgetVerdict = activeSharedBudget.consume(1);
                    if (!budgetVerdict.allowed) {
                        earlyStopReason = 'shared_budget_exhausted';
                        earlyStopNote = `Reached shared run step ceiling (${budgetVerdict.limit} steps across parent/subagent/candidate handoffs). Synthesize the best answer from evidence already gathered and clearly note any remaining unresolved items.`;
                        traceSeq.push({
                            round: r,
                            kind: 'shared_budget_stop',
                            toolName: 'loop_control',
                            status: 'done',
                            summary: `Shared run step ceiling (${budgetVerdict.used}/${budgetVerdict.limit}) reached; transitioning to synthesis (arXiv:2607.01641).`,
                        });
                        break;
                    }
                    chargedSharedStepRound = r;
                }
                inFinalSynthesisPhase = false;
                // System optimization (arXiv:2611.12122): avoid running pre_round compaction immediately after post_round already compacted the same RopeRoot
                if (enableHarnessDedup === false ||
                    lastRoundNeedsCompaction ||
                    !lastCompactedRopeRoot ||
                    activeRopeRoot !== lastCompactedRopeRoot) {
                    await runCompaction('pre_round');
                }
                const preRoundSnap = contentsSeq.snapshot();
                let activeContentsArr = preRoundSnap.toArray();
                if (enableContextPilot !== false &&
                    activeContentsArr.length > 2 &&
                    (enableHarnessDedup === false || activeRopeRoot !== lastDedupRopeRoot)) {
                    const dedupedRound = deduplicateConversationContextTurns(activeContentsArr, activeContextIndex);
                    activeContextIndex = dedupedRound.contextIndex;
                    if (dedupedRound.deduplicatedBlocks > 0) {
                        contentsSeq = createTransientSequence(dedupedRound.contents);
                        activeRopeRoot = fromArrayToRope(ropeStore, dedupedRound.contents);
                        activeContentsArr = dedupedRound.contents;
                    }
                    lastDedupRopeRoot = activeRopeRoot;
                }
                const rawToolDecls = typeof resolveToolDeclarations === 'function'
                    ? await resolveToolDeclarations({ round: r, activeContents: activeContentsArr, currentDeclarations: toolDeclarations })
                    : toolDeclarations;
                const mergedDecls = mergeFocusDeclarations(Array.isArray(rawToolDecls) ? rawToolDecls : toolDeclarations);
                let activeToolDecls = mergedDecls;
                let toolPrefixHash = '';
                if (enableContextPilot !== false && mergedDecls.length > 0) {
                    const declNames = mergedDecls.map((d) => String(d?.name || '')).join('|');
                    const schemaHash = computePrefixHash61(mergedDecls.map((d) => ({
                        n: String(d?.name || ''),
                        d: String(d?.description || ''),
                        p: d?.parameters ?? d?.parametersJsonSchema ?? null,
                    })));
                    const toolLayoutKey = `${declNames}#${activeContextIndex.toolOrder.join('|')}#${schemaHash}`;
                    if (enableHarnessDedup !== false && cachedToolLayout && cachedToolLayout.key === toolLayoutKey) {
                        activeToolDecls = cachedToolLayout.declarations;
                        toolPrefixHash = cachedToolLayout.prefixHash;
                    }
                    else {
                        const toolLayout = canonicalizeToolDeclarations(mergedDecls, activeContextIndex.toolOrder);
                        activeToolDecls = toolLayout.declarations;
                        activeContextIndex.toolOrder = toolLayout.order;
                        contextIndexToolOrderDirty = true;
                        toolPrefixHash = toolLayout.prefixHash;
                        cachedToolLayout = {
                            key: `${declNames}#${activeContextIndex.toolOrder.join('|')}#${schemaHash}`,
                            declarations: activeToolDecls,
                            prefixHash: toolPrefixHash,
                        };
                    }
                }
                let roundDyn = null;
                if (hasAdaptiveRouter && pinnedAttemptPos === -1) {
                    roundDyn = await resolveDynamicRoute({
                        roundNum: r,
                        isFinalSynthesis: false,
                        activeContents: activeContentsArr,
                        toolCount: activeToolDecls.length,
                        toolDeclarations: activeToolDecls,
                        traceSteps: traceSeq.toArray(),
                    });
                    lastRoutingCtx = roundDyn.routingCtx;
                    lastStepRoleInfo = roundDyn.stepRoleInfo;
                    lastCscrDecision = roundDyn.cscrDecision;
                    const dynAttempts = roundDyn.plan.attempts;
                    let pickedIdx = dynAttempts.findIndex((a) => !requestDisabledKeys.has(a.idx));
                    if (pickedIdx === -1 && dynAttempts.length > 0)
                        pickedIdx = 0;
                    if (pickedIdx >= 0) {
                        attempts = dynAttempts;
                        pos = pickedIdx;
                        const prevModel = lastRoutedModel || activeStep.model;
                        activeStep = attempts[pos];
                        effectiveLevel = resolveThinkingLevelForModel(requestedLevel, activeStep.model);
                        hasMoreModels = attempts
                            .slice(pos + 1)
                            .some(a => a.model !== activeStep.model && !requestDisabledKeys.has(a.idx));
                        stepMeta = buildStepMeta(activeStep, roundDyn.decision, roundDyn.plan);
                        lastMeta = stepMeta;
                        onMeta?.(stepMeta);
                        if (prevModel !== activeStep.model || roundDyn.decision?.switchedFromPrimary) {
                            if (lastRoutedModel !== activeStep.model) {
                                await onModelRouted?.({
                                    round: r,
                                    isFinalSynthesis: false,
                                    fromModel: prevModel,
                                    toModel: activeStep.model,
                                    decision: roundDyn.decision,
                                    routingContext: roundDyn.routingCtx,
                                    stepRole: roundDyn.plan?.stepRole || '',
                                    stepRoleInfo: roundDyn.stepRoleInfo,
                                    cscrDecision: roundDyn.cscrDecision,
                                });
                            }
                        }
                        lastRoutedModel = activeStep.model;
                    }
                }
                const roundRopeRoot = activeRopeRoot || fromArrayToRope(ropeStore, activeContentsArr);
                const sharedPrefixTurns = prevRoundRopeRoot
                    ? commonPrefixLength(ropeStore, prevRoundRopeRoot, ropeStore, roundRopeRoot)
                    : activeContentsArr.length;
                const msgPrefixHash = computePrefixHash61(activeContentsArr.slice(0, Math.max(1, activeContentsArr.length - 1)));
                const roundObsMask = enableObservationMasking !== false
                    ? maskOldToolResponsesForPrompt(activeContentsArr, {
                        enabled: true,
                        keepLastTurns: observationKeepLastTurns,
                        minChars: observationMaskMinChars,
                        currentWorktreeEpoch: typeof currentWorktreeEpoch === 'number' ? currentWorktreeEpoch : null,
                        fileEpochs: resolveEffectiveFileEpochs(),
                        maskStaleEpoch: true,
                        maskSupersededPaths: true,
                    })
                    : null;
                if (roundObsMask) {
                    recordObservationMaskStats(observationMaskAcc, roundObsMask.stats);
                    if (roundObsMask.stats.maskedCount > 0 && typeof onObservationMasked === 'function') {
                        await onObservationMasked({ round: r, stage: 'generate_round', stats: roundObsMask.stats });
                    }
                }
                // Step 2: SWE-Router (arXiv:2607.00053) partial-trajectory escalation + ACRouter (arXiv:2606.22902)
                if (escalationAdapter && typeof escalationAdapter.evaluateTurn === 'function') {
                    const escEval = escalationAdapter.evaluateTurn({
                        round: r,
                        currentModel: escalationState.activeTarget?.model || activeStep.model,
                        alreadyEscalated: Boolean(escalationState.activeTarget),
                        activeContents: activeContentsArr,
                        traceSteps: traceSeq.toArray(),
                        taskQuery,
                        domainPackId,
                        excludedTargetKeys: escalationState.failedTargetKeys,
                    });
                    if (escEval?.taskSignature)
                        escalationState.taskSignature = escEval.taskSignature;
                    if (escEval?.taskBucket)
                        escalationState.taskBucket = escEval.taskBucket;
                    if (escEval?.phase === 'explore' && !escalationState.activeTarget) {
                        // Keep cheap exploratory turns (0..minExplorationTurns-1) on primaryModel (gemini-4-hydrogen)
                        activeStep = { ...activeStep, model: escalationAdapter.explorationModel || primaryModel };
                        effectiveLevel = resolveThinkingLevelForModel(requestedLevel, activeStep.model);
                        const exploreMeta = { ...buildStepMeta(activeStep, roundDyn?.decision, roundDyn?.plan), explorationPhase: true };
                        stepMeta = exploreMeta;
                        lastMeta = exploreMeta;
                        onMeta?.(exploreMeta);
                    }
                    else if (escEval?.shouldEscalate && escEval.target) {
                        const fromModel = activeStep.model;
                        escalationState.activeTarget = escEval.target;
                        escalationState.reasons = Array.isArray(escEval.reasons) ? escEval.reasons : [];
                        const escStepMeta = {
                            ...buildStepMeta(activeStep, roundDyn?.decision, roundDyn?.plan),
                            model: escEval.target.model,
                            provider: escEval.target.provider,
                            escalatedFrom: fromModel,
                            escalationProvider: escEval.target.provider,
                            escalationReasons: escalationState.reasons,
                            taskSignature: escalationState.taskSignature,
                        };
                        stepMeta = escStepMeta;
                        lastMeta = escStepMeta;
                        onMeta?.(escStepMeta);
                        await onModelEscalated?.({
                            round: r,
                            fromModel,
                            toModel: escEval.target.model,
                            provider: escEval.target.provider,
                            reasons: escalationState.reasons,
                            signals: escEval.signals,
                            taskSignature: escalationState.taskSignature,
                            rankedTargets: escEval.rankedTargets,
                        });
                    }
                }
                // P3(1): Deterministic turn-by-turn coding model router (fast <-> frontier)
                let turnRoutedOverride = null;
                if (!escalationState.activeTarget &&
                    pinnedAttemptPos === -1 &&
                    codingTurnRouter &&
                    typeof codingTurnRouter.routeTurn === 'function') {
                    const decision = codingTurnRouter.routeTurn({
                        round: r + 1,
                        activeContents: activeContentsArr,
                    });
                    if (decision && decision.model) {
                        const prevModel = activeStep.model;
                        turnRoutedOverride = decision;
                        effectiveLevel = resolveThinkingLevelForModel(requestedLevel, decision.model);
                        if (decision.model !== prevModel || decision.escalated || decision.deescalated) {
                            const routedMeta = {
                                ...buildStepMeta(activeStep, roundDyn?.decision, roundDyn?.plan),
                                model: decision.model,
                                provider: decision.provider || 'gemini',
                                turnRoutingTier: decision.tier,
                                turnRoutingReason: decision.reason,
                            };
                            stepMeta = routedMeta;
                            lastMeta = routedMeta;
                            onMeta?.(routedMeta);
                            await onCodingTurnRouted?.({
                                round: r + 1,
                                fromModel: prevModel,
                                toModel: decision.model,
                                tier: decision.tier,
                                provider: decision.provider || 'gemini',
                                reason: decision.reason,
                                signals: decision.signals || [],
                                escalated: Boolean(decision.escalated),
                                deescalated: Boolean(decision.deescalated),
                            });
                        }
                    }
                }
                const effectiveRoundStep = escalationState.activeTarget
                    ? {
                        ...activeStep,
                        provider: escalationState.activeTarget.provider,
                        model: escalationState.activeTarget.model,
                        baseUrl: escalationState.activeTarget.baseUrl,
                        isEscalation: true,
                        isFallbackModel: false,
                    }
                    : turnRoutedOverride
                        ? {
                            ...activeStep,
                            provider: turnRoutedOverride.provider || 'gemini',
                            model: turnRoutedOverride.model || activeStep.model,
                            isFallbackModel: turnRoutedOverride.tier === 'fast',
                            turnRoutingTier: turnRoutedOverride.tier,
                            turnRoutingReason: turnRoutedOverride.reason,
                        }
                        : activeStep;
                activeCallStartMs = Date.now();
                const baseRoundContents = roundObsMask ? roundObsMask.contents : activeContentsArr;
                const roundContents = pendingTerminationNudge
                    ? withSynthesisStopNote(baseRoundContents, pendingTerminationNudge)
                    : baseRoundContents;
                pendingTerminationNudge = '';
                lastEffectiveStep = effectiveRoundStep;
                lastEffectiveStepRole = roundDyn?.plan?.stepRole || lastStepRoleInfo?.stepRole || 'general_reasoning';
                activeLlmPhase = true;
                const gen = generateRound
                    ? (await generateRound({
                        step: effectiveRoundStep,
                        attemptIdx: pos,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        contents: roundContents,
                        systemInstruction,
                        toolDeclarations: activeToolDecls,
                        round: r,
                    }))
                    : {};
                activeLlmPhase = false;
                accumulateUsageMetadata(escalationState.usage, gen?.usageMetadata ?? null);
                pinnedAttemptPos = -1;
                const roundElapsedMs = Date.now() - activeCallStartMs;
                const isGeminiRoundStep = String(effectiveRoundStep?.provider || 'gemini').toLowerCase() === 'gemini';
                if (hasBanditRouter && banditRouter && isGeminiRoundStep) {
                    banditRouter.recordOutcome({
                        model: effectiveRoundStep.model,
                        keyIdx: effectiveRoundStep.idx,
                        ok: true,
                        latencyMs: roundElapsedMs,
                        round: r,
                        isFinalSynthesis: false,
                        routingContext: roundDyn?.routingCtx || lastRoutingCtx,
                        qbatFeatures: roundDyn?.qbatFeatures ?? qbatFeatures,
                        quotaSummary: roundDyn?.quotaSummary ?? quotaSummary,
                        quotaToday: roundDyn?.quotaToday ?? quotaToday,
                        promptChars: roundDyn?.promptChars || 0,
                        taskQuery,
                    });
                }
                if (hasCscrRouter && cscrRouter && isGeminiRoundStep) {
                    cscrRouter.recordContrastiveOutcome({
                        model: effectiveRoundStep.model,
                        zPrompt: roundDyn?.cscrDecision?.zPrompt || lastCscrDecision?.zPrompt || null,
                        stepRole: lastEffectiveStepRole,
                        ok: true,
                        latencyMs: roundElapsedMs,
                    });
                }
                if (enableContextPilot !== false) {
                    const tracked = trackPrefixCacheTelemetry(activeContextIndex, {
                        systemPrefixHash,
                        toolPrefixHash,
                        messagePrefixHash: msgPrefixHash,
                        sharedPrefixTurns,
                        usageMetadata: gen?.usageMetadata || null,
                        round: r,
                    });
                    activeContextIndex = tracked.contextIndex;
                    prevRoundRopeRoot = roundRopeRoot;
                }
                const calls = Array.isArray(gen?.functionCalls) ? gen.functionCalls : [];
                const answerText = String(gen?.text || '');
                if (calls.length > 0 && r < clampedMaxRounds - 1) {
                    const repeatVerdict = repeatDetector.checkAndRecord(calls);
                    if (repeatVerdict.repeated) {
                        // One-shot rollback-and-retry recovery to last clean fact-gathering state (arXiv:2608.02464)
                        if (enableLoopGuardRecovery !== false && !loopRecoveryAttempted && r < clampedMaxRounds - 1) {
                            loopRecoveryAttempted = true;
                            if (lastNovelSnap) {
                                contentsSeq = lastNovelSnap.thaw();
                                activeRopeRoot = lastNovelRopeRoot;
                                activeSummary = lastNovelSummary;
                                activeCompactionState = lastNovelCompactionState ? clonePlainState(lastNovelCompactionState) : null;
                                activeFocusState = clonePlainState(lastNovelFocusState);
                                activeRecapGraph = clonePlainState(lastNovelRecapGraph);
                                activeDtocState = normalizeDtocState(clonePlainState(lastNovelDtocState));
                                if (lastNovelContextIndex)
                                    activeContextIndex = clonePlainState(lastNovelContextIndex);
                                lastNovelCompactionStateSrc = activeCompactionState;
                                lastNovelFocusStateSrc = activeFocusState;
                                lastNovelRecapGraphSrc = activeRecapGraph;
                                lastNovelDtocStateSrc = activeDtocState;
                                lastNovelContextIndexSrc = activeContextIndex;
                                contextIndexToolOrderDirty = false;
                                lastRoundNeedsCompaction = true;
                                lastDedupRopeRoot = '';
                                if (useAppendOnlyCompaction) {
                                    rawAppendOnlyContents.length = Math.min(rawAppendOnlyContents.length, lastNovelAppendOnlyLen);
                                }
                            }
                            repeatDetector.resetAfterRecovery?.();
                            const verdictReason = repeatVerdict.reason || 'loop_guard';
                            pendingTerminationNudge = `Recovery pivot (1/1): Rolled back to the last productive state because "${repeatVerdict.toolName}" triggered ${verdictReason}. Do NOT repeat that tool call sequence; choose a different tool/approach or synthesize your best answer from the gathered evidence.`;
                            traceSeq.push({
                                round: r,
                                kind: 'loop_guard_recovery',
                                toolName: repeatVerdict.toolName,
                                status: 'retrying',
                                summary: `Rolled back to last novel state on ${verdictReason} for "${repeatVerdict.toolName}"; retrying with steering note (arXiv:2608.02464).`,
                            });
                            currentRound = r + 1;
                            continue;
                        }
                        const loopMsg = `\n\n> **Loop Guard:** ${repeatVerdict.promptMessage}`;
                        const fullLoopText = `${answerText}${loopMsg}`.trim();
                        streamedAnswerStarted = true;
                        if (typeof onLoopGuardStop === 'function') {
                            await onLoopGuardStop({
                                verdict: repeatVerdict,
                                round: r,
                                loopMsg,
                                text: fullLoopText,
                                meta: stepMeta,
                            });
                        }
                        else {
                            onChunk?.(loopMsg);
                        }
                        if (String(lastEffectiveStep?.provider || 'gemini').toLowerCase() === 'gemini') {
                            tracker.markSuccess(lastEffectiveStep?.idx ?? activeStep.idx);
                        }
                        const checkpointElisionStats = await finalizeCheckpointElision();
                        const finalSnap = contentsSeq.freeze();
                        return buildExitPayload({
                            loopStopped: true,
                            round: r,
                            text: fullLoopText,
                            meta: stepMeta,
                            contentsSnapshot: finalSnap,
                            transientStats: finalSnap.getStats(),
                            checkpointElisionStats,
                        });
                    }
                    roundRollbackSnap = preRoundSnap;
                    let localRopeRoot = activeRopeRoot;
                    if (useAppendOnlyCompaction)
                        rawAppendOnlyRollbackLen = rawAppendOnlyContents.length;
                    if (gen.content) {
                        pushContentTurn(gen.content);
                        localRopeRoot = appendRopeItem(ropeStore, localRopeRoot, gen.content);
                    }
                    const roundSnap = contentsSeq.snapshot();
                    const focusCalls = [];
                    const dtocCalls = [];
                    const workerCalls = [];
                    const canHandleDtocInline = typeof fetchArtifact === 'function';
                    for (const c of calls) {
                        if (enableFocusTools !== false && isFocusMemoryTool(c?.name)) {
                            focusCalls.push(c);
                        }
                        else if (canHandleDtocInline && isDtocTool(c?.name)) {
                            dtocCalls.push(c);
                        }
                        else {
                            workerCalls.push(c);
                        }
                    }
                    const preWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : null;
                    let batchRes = { paused: false, responseParts: [], traceSteps: [] };
                    if (workerCalls.length > 0 && typeof effectiveExecuteCallBatch === 'function') {
                        batchRes = await effectiveExecuteCallBatch({
                            calls: workerCalls,
                            round: r,
                            isFirstResumed: false,
                            completedResponseParts: [],
                            forceDecision: null,
                            activeContents: roundSnap.toArray(),
                            contentsSnapshot: roundSnap,
                            compactionSummary: activeSummary,
                            focusState: activeFocusState,
                            dtocState: activeDtocState,
                            modelMeta: stepMeta,
                            repeatDetector,
                            speculativeCache: activeSpeculativeCache,
                        });
                    }
                    if (batchRes?.dtocState) {
                        activeDtocState = normalizeDtocState(batchRes.dtocState);
                    }
                    if (batchRes?.paused) {
                        const checkpointElisionStats = await finalizeCheckpointElision();
                        const pausedSnap = contentsSeq.freeze();
                        return buildExitPayload({
                            pausedForApproval: Boolean(batchRes.pausedForApproval),
                            pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                            approval: batchRes.approval || null,
                            round: r,
                            meta: stepMeta,
                            ropeRootHash: localRopeRoot,
                            hashropeStats: computeRopeStats(ropeStore, localRopeRoot, { mode: "dual_write" }),
                            contentsSnapshot: pausedSnap,
                            transientStats: pausedSnap.getStats(),
                            checkpointElisionStats,
                            includeSpeculativeStats: true,
                        });
                    }
                    const workerResponseParts = Array.isArray(batchRes?.responseParts) ? [...batchRes.responseParts] : [];
                    if (workerCalls.length > 0 && typeof repeatDetector.recordOutcome === 'function') {
                        repeatDetector.recordOutcome(workerCalls, workerResponseParts);
                    }
                    const preRoundMaxWorktreeEpoch = lastObservedWorktreeEpoch;
                    const preWtSid = String(preWsState?.worktreeSessionId || '').trim();
                    const workerOutcomes = collectWorkerCallOutcomes({
                        workerCalls,
                        workerResponseParts,
                        preWtSid,
                        observedFileEpochs,
                        executedToolCallsForApc,
                    });
                    const roundMaxWorktreeEpoch = workerOutcomes.roundMaxWorktreeEpoch;
                    if (workerOutcomes.fileEpochUpdated) {
                        hasObservedFileEpochUpdates = true;
                    }
                    if (roundMaxWorktreeEpoch !== null) {
                        lastObservedWorktreeEpoch = lastObservedWorktreeEpoch === null
                            ? roundMaxWorktreeEpoch
                            : Math.max(lastObservedWorktreeEpoch, roundMaxWorktreeEpoch);
                    }
                    let focusExecOut = { focusResponseParts: new Map(), prunedThisBatch: false };
                    if (focusCalls.length > 0) {
                        focusExecOut = await executeFocusCalls({
                            focusCalls,
                            roundNum: r,
                            protectedTailCount: gen.content ? 1 : 0,
                        });
                        if (focusExecOut.prunedThisBatch) {
                            localRopeRoot = activeRopeRoot;
                        }
                    }
                    let dtocExecOut = { dtocResponseParts: new Map() };
                    if (dtocCalls.length > 0) {
                        dtocExecOut = await executeDtocCalls({
                            dtocCalls,
                            roundNum: r,
                        });
                    }
                    let finalResponseParts = workerResponseParts;
                    if (focusCalls.length > 0 || dtocCalls.length > 0) {
                        let wIdx = 0;
                        finalResponseParts = [];
                        for (const c of calls) {
                            if (enableFocusTools !== false && isFocusMemoryTool(c?.name)) {
                                const fp = focusExecOut.focusResponseParts.get(c);
                                if (fp)
                                    finalResponseParts.push(fp);
                            }
                            else if (canHandleDtocInline && isDtocTool(c?.name)) {
                                const dp = dtocExecOut.dtocResponseParts.get(c);
                                if (dp)
                                    finalResponseParts.push(dp);
                            }
                            else {
                                const wp = workerResponseParts[wIdx];
                                wIdx += 1;
                                if (wp)
                                    finalResponseParts.push(wp);
                            }
                        }
                        while (wIdx < workerResponseParts.length) {
                            finalResponseParts.push(workerResponseParts[wIdx++]);
                        }
                    }
                    const responseTurn = { role: 'user', parts: finalResponseParts };
                    pushContentTurn(responseTurn);
                    roundRollbackSnap = null;
                    rawAppendOnlyRollbackLen = null;
                    if (Array.isArray(batchRes?.traceSteps) && batchRes.traceSteps.length > 0) {
                        traceSeq.push(...batchRes.traceSteps);
                    }
                    activeRopeRoot = appendRopeItem(ropeStore, localRopeRoot, responseTurn);
                    const postCompactRes = await runCompaction('post_round');
                    if (!postCompactRes || !('recapGraph' in postCompactRes) || !postCompactRes.recapGraph) {
                        refreshRecapGraph();
                    }
                    currentRound = r + 1;
                    roundsExecutedInSlice += 1;
                    const postWsState = elisionTracker && workerCalls.length > 0 ? await readWorkspaceEpochSnapshot(true) : preWsState;
                    const postWtEpoch = parseNonNegativeIntEpoch(postWsState?.worktreeEpoch);
                    if (postWtEpoch !== null) {
                        lastObservedWorktreeEpoch = lastObservedWorktreeEpoch === null
                            ? postWtEpoch
                            : Math.max(lastObservedWorktreeEpoch, postWtEpoch);
                    }
                    const worktreeEpochChanged = !postWsState?.worktreeSessionId &&
                        preRoundMaxWorktreeEpoch !== null &&
                        roundMaxWorktreeEpoch !== null &&
                        roundMaxWorktreeEpoch > preRoundMaxWorktreeEpoch;
                    const manifestChanged = evaluateManifestChanged(preWsState, postWsState, { worktreeEpochChanged });
                    const writeToolReportedOk = workerCalls.length > 0
                        ? detectWriteToolReportedOk(workerCalls, workerResponseParts)
                        : false;
                    // Out-of-band grounding (arXiv:2607.25152): trust manifestHash over self-reported write ok:true when available
                    const roundMutatedState = enableGroundedProgressTracking !== false && manifestChanged !== null
                        ? manifestChanged
                        : writeToolReportedOk;
                    const lowGainVerdict = lowGainTracker && workerCalls.length > 0
                        ? lowGainTracker.recordRound({
                            calls: workerCalls,
                            responseParts: workerResponseParts,
                            stateMutated: roundMutatedState,
                        })
                        : null;
                    const groundedVerdict = groundedProgressTracker && workerCalls.length > 0
                        ? groundedProgressTracker.recordRound({
                            manifestChanged,
                            writeToolReportedOk,
                            newEvidenceCount: lowGainVerdict?.newEvidenceCount || 0,
                            calls: workerCalls,
                            responseParts: workerResponseParts,
                        })
                        : null;
                    if (groundedVerdict?.regressed) {
                        traceSeq.push({
                            round: currentRound,
                            kind: 'grounded_regression_detected',
                            toolName: 'loop_control',
                            status: 'warn',
                            summary: `External verification/diagnostic regression detected (errors/tests regressed vs prior passing state).`,
                        });
                    }
                    const shouldLowGainStop = Boolean(enableLowGainStopping !== false && lowGainVerdict?.shouldStop && typeof streamFinalAnswer === 'function');
                    if (shouldLowGainStop && lowGainVerdict) {
                        earlyStopReason = 'low_gain_plateau';
                        earlyStopNote = `Stopped tool exploration after ${lowGainVerdict.streak} consecutive rounds produced no new evidence or workspace changes. Synthesize your final answer from the collected evidence and clearly note any unresolved gaps.`;
                        traceSeq.push({
                            round: currentRound,
                            kind: 'low_gain_stop',
                            toolName: 'loop_control',
                            status: 'done',
                            summary: `Low-gain plateau after ${lowGainVerdict.streak} rounds with no new evidence; transitioning to synthesis.`,
                        });
                    }
                    else if (loopGuardRecoveryEnabled && (groundedVerdict ? groundedVerdict.progressed : (roundMutatedState || (lowGainVerdict && lowGainVerdict.newEvidenceCount > 0)))) {
                        lastNovelSnap = contentsSeq.snapshot();
                        lastNovelRopeRoot = activeRopeRoot;
                        lastNovelAppendOnlyLen = rawAppendOnlyContents.length;
                        lastNovelSummary = activeSummary;
                        if (activeCompactionState !== lastNovelCompactionStateSrc) {
                            lastNovelCompactionStateSrc = activeCompactionState;
                            lastNovelCompactionState = activeCompactionState ? clonePlainState(activeCompactionState) : null;
                        }
                        if (activeFocusState !== lastNovelFocusStateSrc) {
                            lastNovelFocusStateSrc = activeFocusState;
                            lastNovelFocusState = clonePlainState(activeFocusState);
                        }
                        if (activeRecapGraph !== lastNovelRecapGraphSrc) {
                            lastNovelRecapGraphSrc = activeRecapGraph;
                            lastNovelRecapGraph = clonePlainState(activeRecapGraph);
                        }
                        if (activeDtocState !== lastNovelDtocStateSrc) {
                            lastNovelDtocStateSrc = activeDtocState;
                            lastNovelDtocState = clonePlainState(activeDtocState);
                        }
                        if (activeContextIndex !== lastNovelContextIndexSrc || contextIndexToolOrderDirty) {
                            lastNovelContextIndexSrc = activeContextIndex;
                            lastNovelContextIndex = clonePlainState(activeContextIndex);
                            contextIndexToolOrderDirty = false;
                        }
                    }
                    if (terminationLagGuard && workerCalls.length > 0) {
                        const lagVerdict = terminationLagGuard.recordRound({
                            round: currentRound,
                            calls: workerCalls,
                            responseParts: workerResponseParts,
                            stateMutated: roundMutatedState,
                            ropeRootHash: activeRopeRoot,
                        });
                        if (lagVerdict.shouldNudge && !shouldLowGainStop) {
                            pendingTerminationNudge = lagVerdict.nudgeMessage;
                            traceSeq.push({
                                round: currentRound,
                                kind: 'verification_pass_guard',
                                toolName: 'loop_control',
                                status: 'done',
                                summary: `Clean passing verification recorded; issued one-shot finish nudge (arXiv:2611.14960).`,
                            });
                        }
                    }
                    const elisionDecision = elisionTracker
                        ? elisionTracker.evaluateRound({
                            round: currentRound,
                            calls,
                            ...(preWsState ? { preWorkspaceEpoch: preWsState.stateEpoch, preWorkspaceHash: preWsState.manifestHash } : {}),
                            ...(postWsState ? { postWorkspaceEpoch: postWsState.stateEpoch, postWorkspaceHash: postWsState.manifestHash } : {}),
                            ropeRootHash: activeRopeRoot,
                            compactionSummary: activeSummary,
                            focusState: activeFocusState,
                        })
                        : null;
                    scheduleOverlappedWorkspaceSync({
                        roundNum: currentRound,
                        decision: elisionDecision,
                        preState: preWsState,
                        postState: postWsState,
                        calls,
                    });
                    const needsSlicePauseCheck = effectiveSliceRounds > 0 && typeof onSlicePause === 'function';
                    if (typeof onRoundCheckpoint === 'function' || needsSlicePauseCheck) {
                        const checkpointStats = computeRopeStats(ropeStore, activeRopeRoot, { mode: 'dual_write' });
                        const checkpointSnap = contentsSeq.checkpoint();
                        const traceSnap = traceSeq.checkpoint();
                        const transientStats = checkpointSnap.getStats();
                        const checkpointContentsArr = checkpointSnap.toArray();
                        const checkpointTracesArr = traceSnap.toArray();
                        await onRoundCheckpoint?.({
                            round: currentRound,
                            activeContents: checkpointContentsArr,
                            contentsSnapshot: checkpointSnap,
                            traceSteps: checkpointTracesArr,
                            traceStepsSnapshot: traceSnap,
                            transientStats,
                            ropeStore,
                            ropeRootHash: activeRopeRoot,
                            hashropeStats: checkpointStats,
                            recapGraph: activeRecapGraph,
                            focusState: activeFocusState,
                            dtocState: activeDtocState,
                            contextIndex: activeContextIndex,
                            compactionSummary: activeSummary,
                            compactionState: activeCompactionState,
                            ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}),
                            recentCallSignatures: repeatDetector.getHistory(),
                            loopGuardState: getLoopGuardState(),
                            toolCount: calls.length,
                            thunkStats: activeThunkPool.getStats(),
                            meta: stepMeta,
                            ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                            ...getSelfHealingSnapshot(),
                        });
                        if (shouldLowGainStop) {
                            break;
                        }
                        if (needsSlicePauseCheck) {
                            const slicePlan = planWorkerSliceExecution({
                                round: currentRound,
                                maxRounds: clampedMaxRounds,
                                roundsExecutedInSlice,
                                sliceRounds: effectiveSliceRounds,
                                maxSliceRounds: 8,
                                alarmDelayMs,
                            });
                            if (slicePlan.pauseForSlice && typeof onSlicePause === 'function') {
                                const checkpointElisionStats = await finalizeCheckpointElision();
                                const sliced = await onSlicePause({
                                    round: currentRound,
                                    maxRounds: clampedMaxRounds,
                                    slicePlan,
                                    activeContents: checkpointContentsArr,
                                    contentsSnapshot: checkpointSnap,
                                    traceSteps: checkpointTracesArr,
                                    traceStepsSnapshot: traceSnap,
                                    transientStats,
                                    ropeStore,
                                    ropeRootHash: activeRopeRoot,
                                    hashropeStats: checkpointStats,
                                    recapGraph: activeRecapGraph,
                                    focusState: activeFocusState,
                                    dtocState: activeDtocState,
                                    contextIndex: activeContextIndex,
                                    thunkStats: activeThunkPool.getStats(),
                                    compactionSummary: activeSummary,
                                    recentCallSignatures: repeatDetector.getHistory(),
                                    loopGuardState: getLoopGuardState(),
                                    meta: stepMeta,
                                    ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                                    checkpointElisionStats,
                                    ...getSelfHealingSnapshot(),
                                });
                                if (sliced !== false) {
                                    return buildExitPayload({
                                        sliced: true,
                                        round: currentRound,
                                        meta: stepMeta,
                                        ropeRootHash: activeRopeRoot,
                                        hashropeStats: checkpointStats,
                                        contentsSnapshot: checkpointSnap,
                                        traceStepsSnapshot: traceSnap,
                                        transientStats,
                                        checkpointElisionStats,
                                    });
                                }
                            }
                        }
                    }
                    else if (shouldLowGainStop) {
                        break;
                    }
                    continue;
                }
                if (answerText) {
                    if (String(lastEffectiveStep?.provider || 'gemini').toLowerCase() === 'gemini') {
                        tracker.markSuccess(lastEffectiveStep?.idx ?? activeStep.idx);
                    }
                    recordEscalationFeedbackOnce(true, r + 1);
                    streamedAnswerStarted = true;
                    onChunk?.(answerText);
                    refreshRecapGraph();
                    const extractedApc = await extractAndRecordPlanTemplate({ modelUsed: stepMeta.model, finalSuccess: true });
                    const checkpointElisionStats = await finalizeCheckpointElision();
                    const finalSnap = contentsSeq.freeze();
                    return buildExitPayload({
                        round: r,
                        text: answerText,
                        meta: {
                            ...stepMeta,
                            ...(apcRunResult?.hit ? { apcHit: true, planTemplateId: apcRunResult.templateId, apcBinderModel: apcRunResult.binderModel } : {}),
                        },
                        contentsSnapshot: finalSnap,
                        transientStats: finalSnap.getStats(),
                        checkpointElisionStats,
                        includeCacheMetrics: true,
                        includeSpeculativeStats: true,
                        includeApcStats: true,
                        apcResult: apcRunResult || (extractedApc?.template ? { hit: false, extractedTemplateId: extractedApc.template.id } : null),
                    });
                }
                if (calls.length > 0 && r >= clampedMaxRounds - 1) {
                    const droppedNames = calls.map((c) => String(c?.name || '').trim()).filter(Boolean).slice(0, 4);
                    earlyStopReason = 'max_rounds_reached';
                    earlyStopNote = `Reached maximum step budget (${clampedMaxRounds} rounds) before executing ${droppedNames.join(', ') || 'additional tool calls'}. Synthesize the best answer from evidence already gathered and clearly note any remaining unresolved items.`;
                }
                break;
            }
            if (isAborted())
                break;
            let streamedText = '';
            if (typeof streamFinalAnswer === 'function') {
                const streamSnap = contentsSeq.snapshot();
                const streamArr = streamSnap.toArray();
                inFinalSynthesisPhase = true;
                let synthDyn = null;
                if (hasAdaptiveRouter && pinnedAttemptPos === -1) {
                    synthDyn = await resolveDynamicRoute({
                        roundNum: currentRound,
                        isFinalSynthesis: true,
                        activeContents: streamArr,
                        toolCount: 0,
                        toolDeclarations: [],
                        traceSteps: traceSeq.toArray(),
                    });
                    lastRoutingCtx = synthDyn.routingCtx;
                    lastStepRoleInfo = synthDyn.stepRoleInfo;
                    lastCscrDecision = synthDyn.cscrDecision;
                    const dynAttempts = synthDyn.plan.attempts;
                    let pickedIdx = dynAttempts.findIndex((a) => !requestDisabledKeys.has(a.idx));
                    if (pickedIdx === -1 && dynAttempts.length > 0)
                        pickedIdx = 0;
                    if (pickedIdx >= 0) {
                        attempts = dynAttempts;
                        pos = pickedIdx;
                        const prevModel = lastRoutedModel || activeStep.model;
                        activeStep = attempts[pos];
                        effectiveLevel = resolveThinkingLevelForModel(requestedLevel, activeStep.model);
                        hasMoreModels = attempts
                            .slice(pos + 1)
                            .some(a => a.model !== activeStep.model && !requestDisabledKeys.has(a.idx));
                        stepMeta = buildStepMeta(activeStep, synthDyn.decision, synthDyn.plan);
                        lastMeta = stepMeta;
                        onMeta?.(stepMeta);
                        if (prevModel !== activeStep.model) {
                            await onModelRouted?.({
                                round: currentRound,
                                isFinalSynthesis: true,
                                fromModel: prevModel,
                                toModel: activeStep.model,
                                decision: synthDyn.decision,
                                routingContext: synthDyn.routingCtx,
                                stepRole: synthDyn.plan?.stepRole || '',
                                stepRoleInfo: synthDyn.stepRoleInfo,
                                cscrDecision: synthDyn.cscrDecision,
                            });
                        }
                        lastRoutedModel = activeStep.model;
                    }
                }
                const synthObsMask = enableObservationMasking !== false
                    ? maskOldToolResponsesForPrompt(streamArr, {
                        enabled: true,
                        keepLastTurns: observationKeepLastTurns,
                        minChars: observationMaskMinChars,
                        currentWorktreeEpoch: typeof currentWorktreeEpoch === 'number' ? currentWorktreeEpoch : null,
                        fileEpochs: resolveEffectiveFileEpochs(),
                        maskStaleEpoch: true,
                        maskSupersededPaths: true,
                    })
                    : null;
                if (synthObsMask) {
                    recordObservationMaskStats(observationMaskAcc, synthObsMask.stats);
                    if (synthObsMask.stats.maskedCount > 0 && typeof onObservationMasked === 'function') {
                        await onObservationMasked({ round: currentRound, stage: 'final_synthesis', stats: synthObsMask.stats });
                    }
                }
                const effectiveSynthStep = escalationState.activeTarget
                    ? {
                        ...activeStep,
                        provider: escalationState.activeTarget.provider,
                        model: escalationState.activeTarget.model,
                        baseUrl: escalationState.activeTarget.baseUrl,
                        isEscalation: true,
                        isFallbackModel: false,
                    }
                    : activeStep;
                activeCallStartMs = Date.now();
                const synthBaseContents = synthObsMask ? synthObsMask.contents : streamArr;
                const synthContents = earlyStopNote ? withSynthesisStopNote(synthBaseContents, earlyStopNote) : synthBaseContents;
                lastEffectiveStep = effectiveSynthStep;
                lastEffectiveStepRole = synthDyn?.plan?.stepRole || lastStepRoleInfo?.stepRole || 'aggregation_synthesis';
                activeLlmPhase = true;
                streamedText = String((await streamFinalAnswer({
                    step: effectiveSynthStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: synthContents,
                    systemInstruction,
                    onChunk: (txt) => {
                        if (!txt)
                            return;
                        streamedAnswerStarted = true;
                        try {
                            onChunk?.(txt);
                        }
                        catch (chunkErr) {
                            activeLlmPhase = false;
                            throw chunkErr;
                        }
                    },
                })) ?? '');
                activeLlmPhase = false;
                pinnedAttemptPos = -1;
                const synthElapsedMs = Date.now() - activeCallStartMs;
                const isGeminiSynthStep = String(effectiveSynthStep?.provider || 'gemini').toLowerCase() === 'gemini';
                if (hasBanditRouter && banditRouter && isGeminiSynthStep) {
                    banditRouter.recordOutcome({
                        model: effectiveSynthStep.model,
                        keyIdx: effectiveSynthStep.idx,
                        ok: true,
                        latencyMs: synthElapsedMs,
                        round: currentRound,
                        isFinalSynthesis: true,
                        routingContext: synthDyn?.routingCtx || lastRoutingCtx,
                        qbatFeatures: synthDyn?.qbatFeatures ?? qbatFeatures,
                        quotaSummary: synthDyn?.quotaSummary ?? quotaSummary,
                        quotaToday: synthDyn?.quotaToday ?? quotaToday,
                        promptChars: synthDyn?.promptChars || 0,
                        taskQuery,
                    });
                }
                if (hasCscrRouter && cscrRouter && isGeminiSynthStep) {
                    cscrRouter.recordContrastiveOutcome({
                        model: effectiveSynthStep.model,
                        zPrompt: synthDyn?.cscrDecision?.zPrompt || lastCscrDecision?.zPrompt || null,
                        stepRole: lastEffectiveStepRole,
                        ok: true,
                        latencyMs: synthElapsedMs,
                    });
                }
            }
            if (String(lastEffectiveStep?.provider || 'gemini').toLowerCase() === 'gemini') {
                tracker.markSuccess(lastEffectiveStep?.idx ?? activeStep.idx);
            }
            recordEscalationFeedbackOnce(true, currentRound);
            if (!activeRecapGraph || activeRecapGraph.ropeRootHash !== activeRopeRoot || activeRecapGraph.nodes.length !== contentsSeq.length) {
                refreshRecapGraph();
            }
            const extractedApc = await extractAndRecordPlanTemplate({ modelUsed: stepMeta.model, finalSuccess: true });
            const checkpointElisionStats = await finalizeCheckpointElision();
            const finalSnap = contentsSeq.freeze();
            return buildExitPayload({
                round: currentRound,
                text: String(streamedText || ""),
                meta: {
                    ...stepMeta,
                    ...(apcRunResult?.hit ? { apcHit: true, planTemplateId: apcRunResult.templateId, apcBinderModel: apcRunResult.binderModel } : {}),
                },
                contentsSnapshot: finalSnap,
                transientStats: finalSnap.getStats(),
                checkpointElisionStats,
                includeCacheMetrics: true,
                includeSpeculativeStats: true,
                includeObsStats: true,
                includeApcStats: true,
                apcResult: apcRunResult || (extractedApc?.template ? { hit: false, extractedTemplateId: extractedApc.template.id } : null),
            });
        }
        catch (err) {
            const errObj = err;
            if (roundRollbackSnap) {
                contentsSeq = roundRollbackSnap.thaw();
                roundRollbackSnap = null;
                lastRoundNeedsCompaction = true;
                lastDedupRopeRoot = '';
            }
            if (useAppendOnlyCompaction && rawAppendOnlyRollbackLen !== null) {
                rawAppendOnlyContents.length = rawAppendOnlyRollbackLen;
                rawAppendOnlyRollbackLen = null;
            }
            lastErr = err;
            if (!activeLlmPhase) {
                break;
            }
            // If an escalated external provider failed, record feedback and fall back cleanly to the Gemini cascade.
            if (escalationState.activeTarget && !streamedAnswerStarted && !isAborted()) {
                const failedTarget = escalationState.activeTarget;
                escalationState.failedTargetKeys.add(`${failedTarget.provider}:${failedTarget.model}`);
                recordEscalationFeedbackOnce(false, currentRound, failedTarget);
                escalationState.activeTarget = null;
                await onModelFallback?.({
                    round: currentRound,
                    fromModel: failedTarget.model,
                    toModel: activeStep.model,
                    fromKeyIdx: activeStep.idx,
                    toKeyIdx: activeStep.idx,
                    reason: `escalation_fallback:${String(errObj?.message || 'provider_error').slice(0, 160)}`,
                });
                continue;
            }
            const errElapsedMs = Date.now() - activeCallStartMs;
            const attributedStep = lastEffectiveStep || activeStep;
            const isGeminiAttributed = attributedStep && String(attributedStep?.provider || 'gemini').toLowerCase() === 'gemini';
            if (hasBanditRouter && banditRouter && isGeminiAttributed) {
                banditRouter.recordOutcome({
                    model: attributedStep.model,
                    keyIdx: attributedStep.idx,
                    ok: false,
                    err,
                    status: errObj?.status || errObj?.statusCode,
                    latencyMs: errElapsedMs,
                    round: currentRound,
                    isFinalSynthesis: inFinalSynthesisPhase,
                    routingContext: lastRoutingCtx,
                    qbatFeatures,
                    quotaSummary,
                    quotaToday,
                    taskQuery,
                });
            }
            if (hasCscrRouter && cscrRouter && isGeminiAttributed) {
                cscrRouter.recordContrastiveOutcome({
                    model: attributedStep.model,
                    zPrompt: lastCscrDecision?.zPrompt || null,
                    stepRole: lastEffectiveStepRole || lastStepRoleInfo?.stepRole || (inFinalSynthesisPhase ? 'aggregation_synthesis' : 'general_reasoning'),
                    ok: false,
                    latencyMs: errElapsedMs,
                });
            }
            if (isAborted() || streamedAnswerStarted)
                break;
            const unwrappedErr = unwrapGeminiError(err);
            const isTimeoutLikeErr = unwrappedErr.errName === 'TimeoutError' ||
                unwrappedErr.errName === 'AbortError' ||
                unwrappedErr.code === 504 ||
                unwrappedErr.code === 20 ||
                /\btimeout|timed out|aborted\b/i.test(unwrappedErr.message);
            if (attributedStep && !attributedStep.isFallbackModel && isTimeoutLikeErr) {
                primaryTimeoutCount += 1;
            }
            if (isGeminiAttributed) {
                tracker.recordFailure(attributedStep, err, attempts.slice(pos + 1), requestDisabledKeys);
            }
            const nextPos = resolveNextCascadeAttemptPos({
                attempts,
                pos,
                activeStep,
                err,
                primaryTimeoutCount,
                hasMoreModels,
                requestDisabledKeys,
            });
            if (nextPos === -1)
                break;
            const nextStep = attempts[nextPos];
            await onModelFallback?.({
                round: currentRound,
                fromModel: activeStep.model,
                toModel: nextStep.model,
                fromKeyIdx: activeStep.idx,
                toKeyIdx: nextStep.idx,
                reason: String(errObj?.message || 'transient_error').slice(0, 200),
            });
            pinnedAttemptPos = nextPos;
            pos = nextPos;
        }
    }
    const checkpointElisionStats = await finalizeCheckpointElision();
    return buildExitPayload({
        completed: false,
        round: currentRound,
        lastErr,
        meta: lastMeta,
        checkpointElisionStats,
        includeCacheMetrics: true,
        includeSpeculativeStats: true,
        includeObsStats: true,
        includeApcStats: true,
    });
}
//# sourceMappingURL=managed-agent-harness.js.map