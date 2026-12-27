/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { DEFAULT_MAX_RUN_STEPS, DEFAULT_WORKER_ALARM_DELAY_MS, clampMaxRunSteps, } from './run-state.js';
import { DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, createGroundedProgressTracker, createLowGainStopTracker, createRepeatCallDetector, createTerminationLagGuard, isDtocTool, normalizeDtocState, planWorkerSliceExecution, prepareCompactedLoopContext, resolveDtocRestoration, withSynthesisStopNote, } from './agent-loop.js';
import { appendRopeItem, commonPrefixLength, computeRopeStats, createRopeStore, fromArrayToRope, } from '../data/hashrope.js';
import { createTransientSequence, } from '../data/transient-seq.js';
import { createPersistentThunkPool } from '../data/persistent-thunk.js';
import { DEFAULT_FALLBACK_TEXT_MODELS, DEFAULT_PRIMARY_TEXT_MODEL, buildTextModelAttemptSequence, createCooldownTracker, extractRoutingContextVector, findNextCascadeIndex, planProactiveModelCascade, resolveThinkingLevelForModel, } from './gemini-cascade.js';
import { buildOrUpdateContextGraph, normalizeContextGraph, } from './recap-context-graph.js';
import { consolidateFocusPhase, isFocusMemoryTool, normalizeFocusState, startFocusPhase, } from './focus-compression.js';
import { canonicalizeToolDeclarations, computePrefixHash61, deduplicateConversationContextTurns, normalizeContextPilotIndex, trackPrefixCacheTelemetry, } from './contextpilot.js';
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, } from './speculative-tool-cache.js';
import { createOverlappedSyncScheduler, createTurnCheckpointElisionTracker, } from '../workspace/checkpoint-elision.js';
import { bindPlanTemplateSlotsWithCascade, createAgenticPlanCache, instantiatePlanSteps, resolvePlanStepArgs, } from './agentic-plan-cache.js';
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, normalizeSelfHealingState, repairToolArgumentsFromSchema, } from './self-healing.js';
import { DEFAULT_OBSERVATION_KEEP_LAST_TURNS, DEFAULT_OBSERVATION_MASK_MIN_CHARS, createObservationMaskAccumulator, maskOldToolResponsesForPrompt, recordObservationMaskStats, } from './observation-masking.js';
import { accumulateUsageMetadata, detectProviderForModel, } from './provider-escalation.js';
import { resolveCodeInspectDispatch } from '../workspace/coding-session.js';
import { logSwallowed } from '../error-log.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, createAgenticPlanCache, SELF_HEALING_VERSION, createSelfHealingController, classifyToolFailureDiagnostic, repairToolArgumentsFromSchema, buildSchemaFirstDiagnosticEnvelope, };
import { buildManagedLoopStepMeta, estimateHarnessPromptChars, mergeHarnessToolDeclarations, normalizeHarnessInputTurns as normalizeInputTurns, wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, } from "./harness-wrappers.js";
export { wrapExecuteCallBatchWithSelfHealing, wrapExecuteCallBatchWithSpeculativeCache, };
function parseNonNegativeIntEpoch(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0)
        return Math.floor(raw);
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim()))
        return Math.floor(Number(raw.trim()));
    return null;
}
export function mergeWorkspaceStateEpoch(sandboxState, worktreeState) {
    const base = sandboxState && typeof sandboxState === 'object' ? sandboxState : null;
    const wtSid = worktreeState?.ok ? String(worktreeState.sessionId || '').trim() : '';
    const wtEpoch = worktreeState?.ok ? parseNonNegativeIntEpoch(worktreeState.worktreeEpoch) : null;
    if (!wtSid || wtEpoch === null) {
        return base;
    }
    const baseHash = base?.manifestHash ? String(base.manifestHash) : '';
    const baseEpoch = base && Number.isFinite(Number(base.stateEpoch))
        ? Math.max(0, Math.floor(Number(base.stateEpoch)))
        : null;
    if (base && baseHash) {
        return {
            ...base,
            stateEpoch: (baseEpoch ?? 0) + wtEpoch,
            manifestHash: `${baseHash}|wt:${wtSid}:${wtEpoch}`,
            sandboxStateEpoch: baseEpoch,
            sandboxManifestHash: baseHash,
            worktreeSessionId: wtSid,
            worktreeEpoch: wtEpoch,
            dirty: Boolean(base.dirty || wtEpoch > 0),
        };
    }
    return {
        ok: true,
        workspaceId: String(base?.workspaceId || ''),
        stateEpoch: wtEpoch,
        manifestHash: `wt:${wtSid}:${wtEpoch}`,
        sandboxStateEpoch: null,
        sandboxManifestHash: '',
        worktreeSessionId: wtSid,
        worktreeEpoch: wtEpoch,
        dirty: wtEpoch > 0,
    };
}
export function evaluateManifestChanged(preWsState, postWsState, { worktreeEpochChanged = false } = {}) {
    const hasManifestPair = Boolean(preWsState?.manifestHash && postWsState?.manifestHash);
    if (!hasManifestPair) {
        return worktreeEpochChanged ? true : null;
    }
    const preWtSid = String(preWsState?.worktreeSessionId || '').trim();
    const postWtSid = String(postWsState?.worktreeSessionId || '').trim();
    let changed;
    if (preWtSid !== postWtSid) {
        // Coding session attached/switched mid-round (e.g. code_start_session):
        // compare underlying sandbox manifests and only count the new worktree as mutated
        // if its epoch already advanced past 0.
        const preBase = String(preWsState?.sandboxManifestHash ?? preWsState?.manifestHash ?? '');
        const postBase = String(postWsState?.sandboxManifestHash ?? postWsState?.manifestHash ?? '');
        const baseChanged = Boolean(preBase && postBase && preBase !== postBase);
        const postWtEpoch = parseNonNegativeIntEpoch(postWsState?.worktreeEpoch) ?? 0;
        changed = baseChanged || (Boolean(postWtSid) && postWtEpoch > 0);
    }
    else {
        changed = String(preWsState?.manifestHash) !== String(postWsState?.manifestHash);
    }
    return changed || Boolean(worktreeEpochChanged);
}
export async function runManagedToolLoop({ keys = [], primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS, requestedLevel = 'HIGH', workerOffset = 0, cooldownTracker = null, contents = [], systemInstruction = '', compactionSummary = '', toolDeclarations = [], resolveToolDeclarations = null, round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, sliceRounds = 0, alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS, recentCallSignatures = [], loopGuardState = null, runId = '', workspaceId = 'default', thunkPool = null, onQuotaCharge = null, pendingCall = null, remainingCalls = [], completedResponseParts = [], forceDecision = null, traceSteps = [], offloadThresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, compactionTurnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, compactionByteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, compactionRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, compactionMode = 'recap_hybrid', compactionTimeoutMs = 8000, compactionState = null, appendOnlyCompactFn = null, recapGraph = null, focusState = null, dtocState = null, dtocCompactMinBytes = DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, enableDtocTools = 'auto', fetchArtifact = null, capabilityVars = null, onDtocRestored = null, contextIndex = null, enableFocusTools = 'auto', enableContextPilot = true, runSteps = [], taskQuery = '', banditRouter = null, cscrRouter = null, enableStepRoleRouting = false, quotaSummary = null, quotaToday = null, qbatFeatures = null, resolveRoutingContext = null, threadRole = 'worker', saveArtifact = null, beforeCompact = null, summarizeHistory = null, generateRound, streamFinalAnswer = null, executeCallBatch, executePrefetchRead = null, speculativeCache = null, enableSpeculativeCache = true, manageSpeculativeCacheInBatch = true, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, isAborted = () => false, onMeta = null, onModelRouted = null, onChunk = null, onModelFallback = null, onContextCompacted = null, onFocusConsolidated = null, onRoundCheckpoint = null, onSlicePause = null, onLoopGuardStop = null, resolveWorkspaceStateEpoch = null, onWorkspaceDeltaSync = null, syncScheduler = null, enableCheckpointElision = true, estimatedSnapshotBytes = 64 * 1024, sleepFn = null, planCache = null, enablePlanCache = true, routineId = '', domainPackId = '', topicScope = '', allowedConnectors = [], memoryTainted = false, bindPlanSlots = null, onPlanCacheHit = null, onPlanTemplateExtracted = null, enableSelfHealing = true, selfHealingState = null, selfHealingController = null, maxHealAttemptsPerCall = undefined, maxHealAttemptsPerRun = undefined, maxRepairTokenBudget = undefined, repairBackoffMs = undefined, resolveToolAccessLevel = null, refreshDriftedToolSchema = null, repairToolArgsWithModel = null, onSelfHealingEvent = null, onSchemaDriftDetected = null, enableObservationMasking = true, observationKeepLastTurns = DEFAULT_OBSERVATION_KEEP_LAST_TURNS, observationMaskMinChars = DEFAULT_OBSERVATION_MASK_MIN_CHARS, currentWorktreeEpoch = null, fileEpochs = null, onObservationMasked = null, escalationAdapter = null, onModelEscalated = null, codingTurnRouter = null, onCodingTurnRouted = null, enableLowGainStopping = true, lowGainPatienceRounds = DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, enableTerminationLagGuard = true, enableLoopGuardRecovery = true, enableCycleAndStagnationDetection = true, enableGroundedProgressTracking = true, enableHarnessDedup = true, sharedStepBudget = null, } = {}) {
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
    const buildExitPayload = ({ completed = true, sliced = false, loopStopped = false, pausedForApproval = false, pausedForTakeover = false, approval = undefined, round = 0, text = undefined, lastErr = undefined, meta = lastMeta, ropeRootHash = undefined, hashropeStats = undefined, contentsSnapshot = undefined, traceStepsSnapshot = undefined, transientStats = undefined, checkpointElisionStats = null, apcResult = undefined, includeCacheMetrics = false, includeSpeculativeStats = false, includeObsStats = false, includeApcStats = false, } = {}) => ({
        completed,
        ...(sliced ? { sliced: true } : {}),
        ...(loopStopped ? { loopStopped: true } : {}),
        pausedForApproval,
        pausedForTakeover,
        ...(approval !== undefined ? { approval } : {}),
        round,
        ...(text !== undefined ? { text } : {}),
        ...(lastErr !== undefined ? { lastErr } : {}),
        meta,
        compactionSummary: activeSummary,
        ...(includeCacheMetrics ? { compactionState: activeCompactionState, ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}) } : {}),
        ...(ropeRootHash !== undefined ? { ropeRootHash } : {}),
        ...(hashropeStats !== undefined ? { hashropeStats } : {}),
        recapGraph: activeRecapGraph,
        focusState: activeFocusState,
        dtocState: activeDtocState,
        dtocStats: activeDtocState.stats,
        contextIndex: activeContextIndex,
        contextPilotStats: activeContextIndex.stats,
        ...(contentsSnapshot !== undefined ? { contentsSnapshot } : {}),
        ...(traceStepsSnapshot !== undefined ? { traceStepsSnapshot } : {}),
        ...(transientStats !== undefined ? { transientStats } : {}),
        thunkStats: activeThunkPool.getStats(),
        ...(includeSpeculativeStats ? { speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null } : {}),
        ...(checkpointElisionStats !== undefined ? { checkpointElisionStats } : {}),
        ...(includeObsStats ? { observationMaskStats: { ...observationMaskAcc } } : {}),
        ...getSelfHealingSnapshot(),
        ...(includeApcStats ? { apcStats: planCache?.getStats?.() || null } : {}),
        ...(apcResult !== undefined ? { apcResult } : {}),
        ...(earlyStopReason ? { earlyStopReason } : {}),
        ...(loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
        loopGuardState: getLoopGuardState(),
        ...(activeSharedBudget ? { sharedBudgetStats: activeSharedBudget.snapshot() } : {}),
        ...(terminationLagGuard?.getState().hasPassedVerification
            ? { lastPassingVerification: terminationLagGuard.getState() }
            : {}),
        ...((() => {
            if (!groundedProgressTracker)
                return {};
            const gp = groundedProgressTracker.getState();
            return gp.progressRounds > 0 || gp.stagnationRounds > 0 || gp.regressionCount > 0 || gp.noOpWritesDetected > 0
                ? { groundedProgress: gp }
                : {};
        })()),
    });
    const WRITE_FILE_EPOCH_TOOLS = new Set([
        'code_write_file',
        'code_edit_file',
        'code_apply_patch',
        'code_rollback',
        'code_prune_residue',
        'code_ultracode_scale',
        'code_lsp_rename',
        'vm_write_file',
        'vm_edit_file',
        'vm_exec',
    ]);
    const resolveWriteEpochToolCall = (rawName, rawArgs) => {
        const clean = String(rawName || '').trim();
        if (clean === 'code_inspect') {
            const resolved = resolveCodeInspectDispatch(rawArgs);
            if (!resolved.ok || resolved.isReadOnly)
                return null;
            return WRITE_FILE_EPOCH_TOOLS.has(resolved.targetToolName)
                ? { toolName: resolved.targetToolName, args: resolved.targetArgs }
                : null;
        }
        if (!WRITE_FILE_EPOCH_TOOLS.has(clean))
            return null;
        if (clean === 'code_lsp_rename' && rawArgs?.dryRun !== false)
            return null;
        if (clean === 'code_prune_residue' && rawArgs?.autoRevert !== true)
            return null;
        return { toolName: clean, args: rawArgs };
    };
    const hasExplicitFileEpochsInput = Boolean(fileEpochs && typeof fileEpochs === 'object' && !Array.isArray(fileEpochs));
    const observedFileEpochs = {};
    if (hasExplicitFileEpochsInput && fileEpochs) {
        for (const [rawKey, rawVal] of Object.entries(fileEpochs)) {
            const cleanPath = String(rawKey || '').trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
            const epNum = Number(rawVal);
            if (cleanPath && Number.isFinite(epNum) && epNum >= 0) {
                observedFileEpochs[cleanPath] = Math.floor(epNum);
            }
        }
    }
    let hasObservedFileEpochUpdates = hasExplicitFileEpochsInput;
    const resolveEffectiveFileEpochs = () => hasObservedFileEpochUpdates ? observedFileEpochs : undefined;
    let lastObservedWorktreeEpoch = parseNonNegativeIntEpoch(currentWorktreeEpoch);
    const selfHealingWrappedExecuteCallBatch = typeof executeCallBatch === 'function' && activeSelfHealingController
        ? wrapExecuteCallBatchWithSelfHealing({
            executeCallBatch,
            controller: activeSelfHealingController,
            toolDeclarations,
            resolveToolDeclarations,
            resolveToolAccessLevel,
            refreshDriftedSchemaFn: refreshDriftedToolSchema,
            repairArgsWithModelFn: repairToolArgsWithModel,
            isAborted,
            sleepFn,
            onSelfHealingEvent,
            onSchemaDriftDetected,
        })
        : executeCallBatch;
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
    const scheduleOverlappedWorkspaceSync = ({ roundNum, decision, preState, postState, calls }) => {
        if (!elisionTracker || decision?.elideWorkspaceSnapshot || typeof onWorkspaceDeltaSync !== 'function') {
            return;
        }
        elisionTracker.recordOverlappedSyncScheduled();
        activeSyncScheduler
            .schedule(String(workspaceId || 'default'), () => onWorkspaceDeltaSync({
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
    const clonePlainState = (val) => {
        if (val === null || val === undefined || typeof val !== 'object')
            return val;
        try {
            return JSON.parse(JSON.stringify(val));
        }
        catch (err) {
            logSwallowed('managed-agent-harness:clonePlainState', err);
            return val;
        }
    };
    let lastNovelSnap = contentsSeq.snapshot();
    let lastNovelRopeRoot = activeRopeRoot;
    let lastNovelAppendOnlyLen = rawAppendOnlyContents.length;
    let lastNovelSummary = activeSummary;
    let lastNovelCompactionState = clonePlainState(activeCompactionState);
    let lastNovelFocusState = clonePlainState(activeFocusState);
    let lastNovelRecapGraph = clonePlainState(activeRecapGraph);
    let lastNovelDtocState = clonePlainState(activeDtocState);
    let lastNovelContextIndex = clonePlainState(activeContextIndex);
    const pushContentTurn = (turn) => {
        contentsSeq.push(turn);
        if (useAppendOnlyCompaction) {
            rawAppendOnlyContents.push(turn);
        }
    };
    const systemPrefixHash = computePrefixHash61(String(systemInstruction || ''));
    if (systemPrefixHash && !activeContextIndex.systemPrefixHash) {
        activeContextIndex.systemPrefixHash = systemPrefixHash;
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
            const rec = planCache.recordFromRun({
                workspaceId,
                taskQuery,
                routineId,
                threadRole,
                domainPackId,
                topicScope,
                allowedConnectors,
                executedCalls: executedToolCallsForApc,
                memoryTainted,
                finalSuccess: true,
                modelUsed,
                latencyMs: Math.max(0, Date.now() - loopStartedMs),
            });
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
        const dtocResponseParts = new Map();
        for (const fc of dtocCalls) {
            const fnName = String(fc?.name || '').trim();
            const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
            const restoreRes = await resolveDtocRestoration({
                dtocState: activeDtocState,
                args,
                fetchArtifactFn: fetchArtifact,
                capabilityVars: capabilityVars || {},
                runId,
                currentRound: roundNum,
            });
            activeDtocState = normalizeDtocState(restoreRes.dtocState);
            const { dtocState: _omitState, ...publicResultRaw } = restoreRes;
            const publicResult = publicResultRaw;
            traceSeq.push({
                round: roundNum,
                kind: 'dtoc_restore',
                toolName: fnName,
                status: publicResult.ok ? 'done' : (publicResult.blocked ? 'blocked' : 'error'),
                summary: publicResult.ok
                    ? `Restored DTOC placeholder ${publicResult.placeholderId || publicResult.artifactId} (${publicResult.mode}, ${publicResult.returnedChars} chars)`
                    : `DTOC restore failed (${publicResult.error || 'blocked'})`,
            });
            if (publicResult.ok) {
                try {
                    await onDtocRestored?.({
                        round: roundNum,
                        placeholderId: publicResult.placeholderId,
                        artifactId: publicResult.artifactId,
                        mode: publicResult.mode,
                        returnedChars: publicResult.returnedChars,
                        dtocState: activeDtocState,
                    });
                }
                catch (err) {
                    logSwallowed('managed-agent-harness:onDtocRestored', err);
                }
            }
            dtocResponseParts.set(fc, {
                functionResponse: {
                    ...(fc.id ? { id: fc.id } : {}),
                    name: fnName,
                    response: { result: publicResult },
                },
            });
        }
        return { dtocResponseParts };
    };
    const executeFocusCalls = async ({ focusCalls = [], roundNum = 0, protectedTailCount = 0 } = {}) => {
        const focusResponseParts = new Map();
        let prunedThisBatch = false;
        for (const fc of focusCalls) {
            const fnName = String(fc?.name || '').trim();
            const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
            if (fnName === 'start_focus') {
                const startOut = startFocusPhase({
                    focusState: activeFocusState,
                    args,
                    contents: contentsSeq.toArray(),
                    round: roundNum,
                    protectedTailCount,
                });
                activeFocusState = startOut.focusState;
                traceSeq.push({
                    round: roundNum,
                    kind: 'focus_start',
                    toolName: fnName,
                    status: 'done',
                    summary: `Start focus phase "${startOut.phase.phaseLabel}" (${startOut.phase.phaseId})`,
                });
                focusResponseParts.set(fc, {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fnName,
                        response: { result: startOut.result },
                    },
                });
            }
            else {
                const consOut = consolidateFocusPhase({
                    focusState: activeFocusState,
                    toolName: fnName,
                    args,
                    contents: contentsSeq.toArray(),
                    currentRound: roundNum,
                    protectedTailCount,
                });
                activeFocusState = consOut.focusState;
                if (consOut.contents.length > 0 && (consOut.compacted || consOut.prunedTurnCount > 0)) {
                    contentsSeq = createTransientSequence(consOut.contents);
                    activeRopeRoot = fromArrayToRope(ropeStore, consOut.contents);
                    prunedThisBatch = true;
                }
                traceSeq.push({
                    round: roundNum,
                    kind: 'focus_consolidate',
                    toolName: fnName,
                    status: 'done',
                    summary: `Consolidated focus "${consOut.knowledgeBlock.phaseLabel}" (pruned ${consOut.prunedTurnCount} turns, saved ${consOut.savedBytes}B)`,
                });
                const focusEvt = {
                    round: roundNum,
                    toolName: fnName,
                    knowledgeBlock: consOut.knowledgeBlock,
                    prunedTurns: consOut.prunedTurnCount,
                    prunedBytes: consOut.prunedBytes,
                    savedBytes: consOut.savedBytes,
                    focusState: activeFocusState,
                    ropeRootHash: activeRopeRoot,
                    transientStats: contentsSeq.getStats(),
                };
                await onFocusConsolidated?.(focusEvt);
                if (consOut.prunedTurnCount > 0) {
                    await onContextCompacted?.({
                        stage: 'focus_phase',
                        round: roundNum,
                        offloadedCount: 0,
                        offloadDeduplicatedCount: 0,
                        savedBytes: consOut.savedBytes,
                        compacted: true,
                        foldedTurnCount: consOut.prunedTurnCount,
                        compactorModel: 'focus-active-compression',
                        compactionSummary: activeSummary,
                        artifacts: [],
                        ropeRootHash: activeRopeRoot,
                        transientStats: contentsSeq.getStats(),
                        recapGraph: activeRecapGraph,
                        focusState: activeFocusState,
                        knowledgeBlock: consOut.knowledgeBlock,
                    });
                }
                focusResponseParts.set(fc, {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fnName,
                        response: { result: consOut.result },
                    },
                });
            }
        }
        return { focusResponseParts, prunedThisBatch };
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
            appendOnlyCompactFn,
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
    if (pendingCall) {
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
    const hasBanditRouter = Boolean(banditRouter && typeof banditRouter.selectModelCascade === 'function');
    const hasCscrRouter = Boolean(cscrRouter && typeof cscrRouter.routeStep === 'function');
    const hasAdaptiveRouter = hasBanditRouter || hasCscrRouter || enableStepRoleRouting === true;
    const estimatePromptChars = (arr = []) => estimateHarnessPromptChars(systemInstruction, arr);
    const resolveDynamicRoute = async ({ roundNum = 0, isFinalSynthesis = false, activeContents = [], toolCount = 0, toolDeclarations: roundToolDecls = [], traceSteps: roundTraceSteps = [], } = {}) => {
        let dynExtra = null;
        if (typeof resolveRoutingContext === 'function') {
            try {
                dynExtra = await resolveRoutingContext({
                    round: roundNum,
                    isFinalSynthesis,
                    activeContents,
                    taskQuery,
                    qbatFeatures,
                    quotaSummary,
                    quotaToday,
                });
            }
            catch (err) {
                logSwallowed('managed-agent-harness:resolveRoutingContext', err);
            }
        }
        const effQbat = dynExtra?.qbatFeatures !== undefined ? dynExtra.qbatFeatures : qbatFeatures;
        const effQuotaSummary = dynExtra?.quotaSummary !== undefined ? dynExtra.quotaSummary : quotaSummary;
        const effQuotaToday = dynExtra?.quotaToday !== undefined ? dynExtra.quotaToday : quotaToday;
        const effTaskQuery = dynExtra?.taskQuery !== undefined ? dynExtra.taskQuery : taskQuery;
        const effThreadRole = dynExtra?.threadRole || threadRole;
        const promptChars = estimatePromptChars(activeContents);
        const hasToolResults = roundNum > 0 || (Array.isArray(activeContents) && activeContents.some(t => Array.isArray(t?.parts) && t.parts.some((p) => Boolean(p?.functionResponse))));
        const routingCtx = extractRoutingContextVector({
            qbatFeatures: effQbat,
            taskQuery: effTaskQuery,
            round: roundNum,
            isFinalSynthesis,
            hasToolResults,
            promptChars,
            toolCount,
            threadRole: effThreadRole,
            quotaSummary: effQuotaSummary,
            quotaToday: effQuotaToday,
        });
        const plan = planProactiveModelCascade({
            keys: keyList,
            workerOffset,
            preferredKeyIndex: tracker.getPreferredKeyIndex(),
            primaryModel,
            fallbackModels,
            skippedModels: tracker.getSkippedModels(),
            cooldownPairs: tracker.getCooldownPairs(),
            disabledKeys: tracker.getDisabledKeySet(keyList),
            banditRouter,
            cscrRouter,
            enableStepRoleRouting: enableStepRoleRouting === true || hasCscrRouter,
            routingContext: routingCtx,
            qbatFeatures: effQbat,
            taskQuery: effTaskQuery,
            round: roundNum,
            isFinalSynthesis,
            hasToolResults,
            promptChars,
            toolCount,
            threadRole: effThreadRole,
            quotaSummary: effQuotaSummary,
            quotaToday: effQuotaToday,
            activeContents,
            traceSteps: roundTraceSteps,
            toolDeclarations: roundToolDecls,
        });
        return {
            plan,
            routingCtx,
            decision: plan.routingDecision || null,
            stepRoleInfo: plan.stepRoleInfo || null,
            cscrDecision: plan.cscrDecision || null,
            qbatFeatures: effQbat,
            quotaSummary: effQuotaSummary,
            quotaToday: effQuotaToday,
            promptChars,
        };
    };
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
    const escalationState = {
        activeTarget: null,
        failedTargetKeys: new Set(),
        reasons: [],
        taskSignature: '',
        taskBucket: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        feedbackRecorded: false,
    };
    const recordEscalationFeedbackOnce = (pass, finalRound, overrideTarget) => {
        if (!escalationAdapter || typeof escalationAdapter.recordFeedback !== 'function')
            return;
        if (escalationState.feedbackRecorded && pass)
            return;
        const tgt = overrideTarget || escalationState.activeTarget;
        const model = String(tgt?.model || lastMeta?.model || primaryModel);
        const provider = String(tgt?.provider || detectProviderForModel(model));
        escalationAdapter.recordFeedback({
            signature: escalationState.taskSignature || `${domainPackId || 'coding'}|general|task`,
            bucket: escalationState.taskBucket || `${domainPackId || 'coding'}|general`,
            provider,
            model,
            pass,
            inputTokens: escalationState.usage.inputTokens,
            outputTokens: escalationState.usage.outputTokens,
            totalTokens: escalationState.usage.totalTokens,
            rounds: Math.max(0, Math.round(Number(finalRound || 0))),
            escalated: Boolean(tgt || escalationState.activeTarget),
            reasons: escalationState.reasons,
        });
        if (pass)
            escalationState.feedbackRecorded = true;
    };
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
                    const timer = setTimeout(resolve, activeStep.delayMs);
                    if (isAborted()) {
                        clearTimeout(timer);
                        resolve();
                    }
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
                (!activeSharedBudget || activeSharedBudget.canConsume(1))) {
                apcAttempted = true;
                const apcContentsArr = contentsSeq.snapshot().toArray();
                const apcRawToolDecls = typeof resolveToolDeclarations === 'function'
                    ? await resolveToolDeclarations({ round: 0, activeContents: apcContentsArr, currentDeclarations: toolDeclarations })
                    : toolDeclarations;
                const apcAvailNames = (Array.isArray(apcRawToolDecls) ? apcRawToolDecls : []).map((d) => String(d?.name || '').trim()).filter(Boolean);
                const match = planCache.lookup({
                    workspaceId,
                    taskQuery,
                    routineId,
                    threadRole,
                    domainPackId,
                    topicScope,
                    allowedConnectors,
                    availableToolNames: apcAvailNames.length ? apcAvailNames : null,
                });
                if (match?.matched && match.template) {
                    const tpl = match.template;
                    const bindOut = typeof bindPlanSlots === 'function'
                        ? await bindPlanSlots({
                            template: tpl,
                            taskQuery,
                            topicScope,
                            keys: keyList,
                            cooldownTracker: tracker,
                            workerOffset,
                        })
                        : await bindPlanTemplateSlotsWithCascade({
                            template: tpl,
                            taskQuery,
                            topicScope,
                            keys: keyList,
                            cooldownTracker: tracker,
                            workerOffset,
                        });
                    planCache.recordSlotBindResult?.({ templateId: tpl.id, ok: Boolean(bindOut?.ok) });
                    if (bindOut?.ok) {
                        const inst = instantiatePlanSteps(tpl, bindOut.bindings || {});
                        if (inst.ok && inst.calls.length > 0 && (!activeSharedBudget || activeSharedBudget.consume(1).allowed)) {
                            const preApcSnap = contentsSeq.snapshot();
                            const preApcRopeRoot = activeRopeRoot;
                            const preApcWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : null;
                            let apcPausedRes = null;
                            let apcStepFailedReason = '';
                            const priorStepResults = new Map();
                            const concreteExecutedCalls = [];
                            const allResponseParts = [];
                            const allTraceSteps = [];
                            const hasAnyStepRefs = inst.calls.some(c => c.hasStepRefs);
                            try {
                                if (!hasAnyStepRefs) {
                                    const callsOnly = inst.calls.map(c => ({ id: c.id, name: c.name, args: c.args }));
                                    pushContentTurn({
                                        role: 'model',
                                        parts: callsOnly.map(c => ({ functionCall: { id: c.id, name: c.name, args: c.args } })),
                                    });
                                    const batchOut = await effectiveExecuteCallBatch({
                                        calls: callsOnly,
                                        round: 0,
                                        isFirstResumed: false,
                                        completedResponseParts: [],
                                        forceDecision: null,
                                        activeContents: contentsSeq.snapshot().toArray(),
                                        contentsSnapshot: contentsSeq.snapshot(),
                                        compactionSummary: activeSummary,
                                        focusState: activeFocusState,
                                        modelMeta: stepMeta,
                                        repeatDetector,
                                        speculativeCache: activeSpeculativeCache,
                                    });
                                    if (batchOut?.paused) {
                                        apcPausedRes = batchOut;
                                    }
                                    else {
                                        const parts = Array.isArray(batchOut?.responseParts) ? batchOut.responseParts : [];
                                        if (Array.isArray(batchOut?.traceSteps))
                                            allTraceSteps.push(...batchOut.traceSteps);
                                        for (let si = 0; si < callsOnly.length; si++) {
                                            const resVal = parts[si]?.functionResponse?.response?.result;
                                            if (!parts[si] || (resVal && typeof resVal === 'object' && (resVal.error || resVal.denied || resVal.progentBlocked || resVal.dlpBlocked || resVal.ok === false))) {
                                                apcStepFailedReason = String(resVal?.error || `apc_step_${si}_failed`);
                                                break;
                                            }
                                            concreteExecutedCalls.push(callsOnly[si]);
                                            allResponseParts.push(parts[si]);
                                            priorStepResults.set(si, resVal);
                                        }
                                    }
                                }
                                else {
                                    for (let si = 0; si < tpl.steps.length; si++) {
                                        if (isAborted()) {
                                            apcStepFailedReason = 'aborted';
                                            break;
                                        }
                                        const stepDef = tpl.steps[si];
                                        const resolvedStep = resolvePlanStepArgs(stepDef, bindOut.bindings || {}, priorStepResults);
                                        if (!resolvedStep.ok) {
                                            apcStepFailedReason = `unresolved_step_ref:${resolvedStep.unresolvedRef || si}`;
                                            break;
                                        }
                                        const fc = {
                                            id: `apc-${tpl.id}-${si}`,
                                            name: stepDef.toolName,
                                            args: resolvedStep.args,
                                        };
                                        pushContentTurn({ role: 'model', parts: [{ functionCall: { id: fc.id, name: fc.name, args: fc.args } }] });
                                        const stepSnap = contentsSeq.snapshot();
                                        const stepOut = await effectiveExecuteCallBatch({
                                            calls: [fc],
                                            round: si,
                                            isFirstResumed: false,
                                            completedResponseParts: [],
                                            forceDecision: null,
                                            activeContents: stepSnap.toArray(),
                                            contentsSnapshot: stepSnap,
                                            compactionSummary: activeSummary,
                                            focusState: activeFocusState,
                                            modelMeta: stepMeta,
                                            repeatDetector,
                                            speculativeCache: activeSpeculativeCache,
                                        });
                                        if (stepOut?.paused) {
                                            apcPausedRes = stepOut;
                                            break;
                                        }
                                        const parts = Array.isArray(stepOut?.responseParts) ? stepOut.responseParts : [];
                                        if (Array.isArray(stepOut?.traceSteps))
                                            allTraceSteps.push(...stepOut.traceSteps);
                                        const resVal = parts[0]?.functionResponse?.response?.result;
                                        if (!parts[0] || (resVal && typeof resVal === 'object' && (resVal.error || resVal.denied || resVal.progentBlocked || resVal.dlpBlocked || resVal.ok === false))) {
                                            apcStepFailedReason = String(resVal?.error || `apc_step_${si}_failed`);
                                            break;
                                        }
                                        concreteExecutedCalls.push(fc);
                                        allResponseParts.push(parts[0]);
                                        priorStepResults.set(si, resVal);
                                        if (si < tpl.steps.length - 1) {
                                            pushContentTurn({ role: 'user', parts: [parts[0]] });
                                        }
                                    }
                                }
                            }
                            catch (apcErr) {
                                logSwallowed('managed-agent-harness:apcExecution', apcErr);
                                apcStepFailedReason = String(apcErr?.message || 'apc_step_threw');
                            }
                            if (apcPausedRes?.paused) {
                                const checkpointElisionStats = await finalizeCheckpointElision();
                                const pausedSnap = contentsSeq.freeze();
                                return buildExitPayload({
                                    pausedForApproval: Boolean(apcPausedRes.pausedForApproval),
                                    pausedForTakeover: Boolean(apcPausedRes.pausedForTakeover),
                                    approval: apcPausedRes.approval || null,
                                    round: currentRound,
                                    meta: { ...stepMeta, apcHit: true, planTemplateId: tpl.id },
                                    contentsSnapshot: pausedSnap,
                                    transientStats: pausedSnap.getStats(),
                                    checkpointElisionStats,
                                    includeSpeculativeStats: true,
                                    includeApcStats: true,
                                    apcResult: {
                                        hit: true,
                                        templateId: tpl.id,
                                        binderModel: bindOut.model,
                                        binderSource: bindOut.source,
                                        stepCount: concreteExecutedCalls.length,
                                    },
                                });
                            }
                            if (apcStepFailedReason || concreteExecutedCalls.length === 0) {
                                // Roll back cleanly and fall back to full Plan-Act reasoning
                                contentsSeq = preApcSnap.thaw();
                                activeRopeRoot = preApcRopeRoot;
                                planCache.recordExecutionOutcome?.({
                                    templateId: tpl.id,
                                    ok: false,
                                    reason: apcStepFailedReason || 'empty_execution',
                                });
                            }
                            else {
                                const finalApcParts = hasAnyStepRefs ? [allResponseParts[allResponseParts.length - 1]] : allResponseParts;
                                const apcRespTurn = { role: 'user', parts: finalApcParts };
                                pushContentTurn(apcRespTurn);
                                for (const fc of concreteExecutedCalls) {
                                    activeRopeRoot = appendRopeItem(ropeStore, activeRopeRoot, {
                                        role: 'model',
                                        parts: [{ functionCall: { id: fc.id, name: fc.name, args: fc.args } }],
                                    });
                                }
                                activeRopeRoot = appendRopeItem(ropeStore, activeRopeRoot, apcRespTurn);
                                if (allTraceSteps.length > 0)
                                    traceSeq.push(...allTraceSteps);
                                traceSeq.push({
                                    round: 0,
                                    kind: 'apc_plan_hit',
                                    toolName: tpl.id,
                                    status: 'done',
                                    summary: `APC template hit (${concreteExecutedCalls.length} steps bound via ${bindOut.model})`,
                                });
                                await runCompaction('post_apc_plan');
                                refreshRecapGraph();
                                const roundsSaved = Math.max(1, concreteExecutedCalls.length);
                                currentRound = 1;
                                const postApcWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : preApcWsState;
                                const apcElisionDecision = elisionTracker
                                    ? elisionTracker.evaluateRound({
                                        round: currentRound,
                                        calls: concreteExecutedCalls,
                                        ...(preApcWsState ? { preWorkspaceEpoch: preApcWsState.stateEpoch, preWorkspaceHash: preApcWsState.manifestHash } : {}),
                                        ...(postApcWsState ? { postWorkspaceEpoch: postApcWsState.stateEpoch, postWorkspaceHash: postApcWsState.manifestHash } : {}),
                                        ropeRootHash: activeRopeRoot,
                                        compactionSummary: activeSummary,
                                        focusState: activeFocusState,
                                    })
                                    : null;
                                scheduleOverlappedWorkspaceSync({
                                    roundNum: currentRound,
                                    decision: apcElisionDecision,
                                    preState: preApcWsState,
                                    postState: postApcWsState,
                                    calls: concreteExecutedCalls,
                                });
                                planCache.recordExecutionOutcome?.({
                                    templateId: tpl.id,
                                    ok: true,
                                    roundsSaved,
                                });
                                apcRunResult = {
                                    hit: true,
                                    templateId: tpl.id,
                                    score: match.score,
                                    bindings: bindOut.bindings,
                                    binderModel: bindOut.model,
                                    binderSource: bindOut.source,
                                    stepCount: concreteExecutedCalls.length,
                                    roundsSaved,
                                };
                                await onPlanCacheHit?.(apcRunResult);
                                const cpSnap = contentsSeq.checkpoint();
                                const traceSnap = traceSeq.checkpoint();
                                await onRoundCheckpoint?.({
                                    round: currentRound,
                                    activeContents: cpSnap.toArray(),
                                    contentsSnapshot: cpSnap,
                                    traceSteps: traceSnap.toArray(),
                                    traceStepsSnapshot: traceSnap,
                                    transientStats: cpSnap.getStats(),
                                    ropeStore,
                                    ropeRootHash: activeRopeRoot,
                                    hashropeStats: computeRopeStats(ropeStore, activeRopeRoot, { mode: 'dual_write' }),
                                    recapGraph: activeRecapGraph,
                                    focusState: activeFocusState,
                                    contextIndex: activeContextIndex,
                                    compactionSummary: activeSummary,
                                    compactionState: activeCompactionState,
                                    recentCallSignatures: repeatDetector.getHistory(),
                                    loopGuardState: getLoopGuardState(),
                                    toolCount: concreteExecutedCalls.length,
                                    thunkStats: activeThunkPool.getStats(),
                                    meta: { ...stepMeta, apcHit: true, planTemplateId: tpl.id },
                                    ...(apcElisionDecision ? { checkpointElision: apcElisionDecision } : {}),
                                    ...getSelfHealingSnapshot(),
                                });
                            }
                        }
                    }
                }
            }
            const shouldSkipPlanActRounds = Boolean(apcRunResult?.hit && typeof streamFinalAnswer === 'function');
            for (let r = currentRound; !shouldSkipPlanActRounds && r < clampedMaxRounds; r++) {
                if (isAborted())
                    break;
                if (activeSharedBudget && chargedSharedStepRound !== r) {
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
                        currentWorktreeEpoch,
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
                            model: turnRoutedOverride.model,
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
                const gen = await generateRound({
                    step: effectiveRoundStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: roundContents,
                    systemInstruction,
                    toolDeclarations: activeToolDecls,
                    round: r,
                });
                activeLlmPhase = false;
                accumulateUsageMetadata(escalationState.usage, gen?.usageMetadata);
                pinnedAttemptPos = -1;
                const roundElapsedMs = Date.now() - activeCallStartMs;
                const isGeminiRoundStep = String(effectiveRoundStep?.provider || 'gemini').toLowerCase() === 'gemini';
                if (hasBanditRouter && isGeminiRoundStep) {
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
                if (hasCscrRouter && isGeminiRoundStep) {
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
                                activeCompactionState = clonePlainState(lastNovelCompactionState);
                                activeFocusState = clonePlainState(lastNovelFocusState);
                                activeRecapGraph = clonePlainState(lastNovelRecapGraph);
                                activeDtocState = normalizeDtocState(clonePlainState(lastNovelDtocState));
                                if (lastNovelContextIndex)
                                    activeContextIndex = clonePlainState(lastNovelContextIndex);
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
                    let roundMaxWorktreeEpoch = null;
                    const preWtSid = String(preWsState?.worktreeSessionId || '').trim();
                    for (let wi = 0; wi < workerCalls.length; wi++) {
                        const rawW = workerCalls[wi];
                        const wfc = rawW?.fc ? rawW.fc : rawW;
                        const wRespObj = workerResponseParts[wi]?.functionResponse?.response;
                        const wResult = wRespObj?.result ?? wRespObj;
                        const wOk = Boolean(workerResponseParts[wi]) &&
                            !(wResult && typeof wResult === 'object' && (wResult.error || wResult.denied || wResult.dlpBlocked || wResult.progentBlocked || wResult.ok === false));
                        if (wfc?.name) {
                            const tName = String(wfc.name);
                            const tArgs = wfc.args && typeof wfc.args === 'object' ? wfc.args : {};
                            executedToolCallsForApc.push({
                                toolName: tName,
                                args: tArgs,
                                result: wResult,
                                ok: wOk,
                            });
                            if (wOk) {
                                const rawEpoch = wResult?.worktreeEpoch ?? wRespObj?.worktreeEpoch;
                                const parsedEpoch = parseNonNegativeIntEpoch(rawEpoch);
                                const respSid = String(wResult?.sessionId ?? wRespObj?.sessionId ?? '').trim();
                                if (parsedEpoch !== null && (!preWtSid || !respSid || respSid === preWtSid)) {
                                    roundMaxWorktreeEpoch = roundMaxWorktreeEpoch === null
                                        ? parsedEpoch
                                        : Math.max(roundMaxWorktreeEpoch, parsedEpoch);
                                }
                                const writeEpochCall = parsedEpoch !== null ? resolveWriteEpochToolCall(tName, tArgs) : null;
                                if (parsedEpoch !== null && writeEpochCall) {
                                    const effArgs = writeEpochCall.args && typeof writeEpochCall.args === 'object' ? writeEpochCall.args : tArgs;
                                    const candidatePaths = [];
                                    const pushPath = (rawP) => {
                                        if (typeof rawP !== 'string')
                                            return;
                                        const clean = rawP.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
                                        if (clean && !candidatePaths.includes(clean))
                                            candidatePaths.push(clean);
                                    };
                                    pushPath(wResult?.path ?? wResult?.filePath ?? wResult?.targetPath);
                                    pushPath(effArgs?.path ?? effArgs?.filePath ?? effArgs?.targetPath);
                                    if (Array.isArray(wResult?.changedFiles)) {
                                        for (const f of wResult.changedFiles)
                                            pushPath(typeof f === 'string' ? f : f?.path);
                                    }
                                    if (Array.isArray(wResult?.files)) {
                                        for (const f of wResult.files)
                                            pushPath(typeof f === 'string' ? f : f?.path);
                                    }
                                    if (candidatePaths.length > 0) {
                                        hasObservedFileEpochUpdates = true;
                                        for (const cp of candidatePaths) {
                                            observedFileEpochs[cp] = observedFileEpochs[cp] === undefined
                                                ? parsedEpoch
                                                : Math.max(observedFileEpochs[cp], parsedEpoch);
                                        }
                                    }
                                }
                            }
                        }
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
                    let writeToolReportedOk = false;
                    if (workerCalls.length > 0) {
                        for (let wi = 0; wi < workerCalls.length; wi++) {
                            const rawW = workerCalls[wi];
                            const wfc = rawW?.fc ? rawW.fc : rawW;
                            const tName = String(wfc?.name || '');
                            const wRespObj = workerResponseParts[wi]?.functionResponse?.response;
                            const wResult = wRespObj?.result ?? wRespObj;
                            const wOk = Boolean(workerResponseParts[wi]) &&
                                !(wResult && typeof wResult === 'object' && (wResult.error || wResult.denied || wResult.dlpBlocked || wResult.progentBlocked || wResult.ok === false));
                            const tArgs = wfc?.args && typeof wfc.args === 'object' ? wfc.args : {};
                            if (wOk && resolveWriteEpochToolCall(tName, tArgs)) {
                                writeToolReportedOk = true;
                                break;
                            }
                        }
                    }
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
                    else if (groundedVerdict ? groundedVerdict.progressed : (roundMutatedState || (lowGainVerdict && lowGainVerdict.newEvidenceCount > 0))) {
                        lastNovelSnap = contentsSeq.snapshot();
                        lastNovelRopeRoot = activeRopeRoot;
                        lastNovelAppendOnlyLen = rawAppendOnlyContents.length;
                        lastNovelSummary = activeSummary;
                        lastNovelCompactionState = clonePlainState(activeCompactionState);
                        lastNovelFocusState = clonePlainState(activeFocusState);
                        lastNovelRecapGraph = clonePlainState(activeRecapGraph);
                        lastNovelDtocState = clonePlainState(activeDtocState);
                        lastNovelContextIndex = clonePlainState(activeContextIndex);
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
                    if (effectiveSliceRounds > 0) {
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
                        currentWorktreeEpoch,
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
                streamedText = await streamFinalAnswer({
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
                });
                activeLlmPhase = false;
                pinnedAttemptPos = -1;
                const synthElapsedMs = Date.now() - activeCallStartMs;
                const isGeminiSynthStep = String(effectiveSynthStep?.provider || 'gemini').toLowerCase() === 'gemini';
                if (hasBanditRouter && isGeminiSynthStep) {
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
                if (hasCscrRouter && isGeminiSynthStep) {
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
            refreshRecapGraph();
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
            if (hasBanditRouter && isGeminiAttributed) {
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
            if (hasCscrRouter && isGeminiAttributed) {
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
            if (attributedStep && !attributedStep.isFallbackModel && (errObj?.name === 'TimeoutError' || Number(errObj?.status) === 504)) {
                primaryTimeoutCount += 1;
            }
            if (isGeminiAttributed) {
                tracker.recordFailure(attributedStep, err, attempts.slice(pos + 1), requestDisabledKeys);
            }
            else {
                tracker.recordFailure(activeStep, err, attempts.slice(pos + 1), requestDisabledKeys);
            }
            let nextPos = -1;
            if (!activeStep.isFallbackModel && (errObj?.name === 'TimeoutError' || Number(errObj?.status) === 504) && primaryTimeoutCount >= 2 && hasMoreModels) {
                nextPos = attempts.findIndex((a, idx) => idx > pos && a.model !== activeStep.model && !requestDisabledKeys.has(a.idx));
            }
            if (nextPos === -1) {
                nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
            }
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