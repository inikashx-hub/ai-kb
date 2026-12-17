/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { DEFAULT_MAX_RUN_STEPS, DEFAULT_WORKER_ALARM_DELAY_MS, clampMaxRunSteps, } from './run-state.js';
import { DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_OFFLOAD_THRESHOLD_BYTES, createRepeatCallDetector, planWorkerSliceExecution, prepareCompactedLoopContext, } from './agent-loop.js';
import { appendRopeItem, commonPrefixLength, computeRopeStats, createRopeStore, fromArrayToRope, } from '../data/hashrope.js';
import { createTransientSequence, isPersistentSequence, isTransientSequence, } from '../data/transient-seq.js';
import { createPersistentThunkPool } from '../data/persistent-thunk.js';
import { DEFAULT_FALLBACK_TEXT_MODELS, DEFAULT_PRIMARY_TEXT_MODEL, buildTextModelAttemptSequence, createCooldownTracker, extractRoutingContextVector, findNextCascadeIndex, planProactiveModelCascade, resolveThinkingLevelForModel, } from './gemini-cascade.js';
import { buildOrUpdateContextGraph, normalizeContextGraph, } from './recap-context-graph.js';
import { CHECKPOINT_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, START_FOCUS_DECLARATION, consolidateFocusPhase, isFocusMemoryTool, normalizeFocusState, startFocusPhase, } from './focus-compression.js';
import { canonicalizeToolDeclarations, computePrefixHash61, deduplicateConversationContextTurns, normalizeContextPilotIndex, trackPrefixCacheTelemetry, } from './contextpilot.js';
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, } from './speculative-tool-cache.js';
import { createOverlappedSyncScheduler, createTurnCheckpointElisionTracker, } from '../workspace/checkpoint-elision.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, };
function hasCapabilityVarHandleInArgs(args) {
    if (!args || typeof args !== 'object')
        return false;
    try {
        return JSON.stringify(args).includes('$cap_var_');
    }
    catch {
        return true;
    }
}
function isCacheableToolResultObject(resultObj) {
    if (!resultObj || typeof resultObj !== 'object')
        return false;
    if (resultObj.error ||
        resultObj.denied ||
        resultObj.authExpired ||
        resultObj.dlpBlocked ||
        resultObj.progentBlocked ||
        resultObj.takeoverRequired) {
        return false;
    }
    return true;
}
export function wrapExecuteCallBatchWithSpeculativeCache({ executeCallBatch, speculativeCache = null, workspaceId = 'default', executePrefetchRead = null, isAborted = () => false, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, }) {
    if (typeof executeCallBatch !== 'function' || !speculativeCache) {
        return executeCallBatch;
    }
    const cleanWs = String(workspaceId || 'default').trim() || 'default';
    const schedulePrefetches = (toolName, args, resultObj, round) => {
        if (typeof executePrefetchRead !== 'function' || isAborted())
            return;
        const followups = planSpeculativePrefetchFollowups(toolName, args || {}, resultObj);
        if (!followups.length)
            return;
        for (const step of followups) {
            if (isAborted())
                break;
            const p = speculativeCache.registerPrefetchPromise(cleanWs, step.toolName, step.args, async () => {
                const fetched = await executePrefetchRead({
                    toolName: step.toolName,
                    args: step.args,
                    workspaceId: cleanWs,
                    parentToolName: toolName,
                    reason: step.reason,
                    round,
                });
                if (!fetched || typeof fetched !== 'object')
                    return null;
                return fetched.toolResult && typeof fetched.toolResult === 'object' ? fetched : { toolResult: fetched };
            });
            if (p) {
                try {
                    onSpeculativePrefetch?.({ ...step, workspaceId: cleanWs, round, parentToolName: toolName });
                }
                catch { }
            }
        }
    };
    return async function wrappedExecuteCallBatch(batchParams = {}) {
        const calls = Array.isArray(batchParams?.calls) ? batchParams.calls : [];
        const round = Number(batchParams?.round || 0);
        const isFirstResumed = Boolean(batchParams?.isFirstResumed);
        const forceDecision = batchParams?.forceDecision || null;
        const initialCompleted = Array.isArray(batchParams?.completedResponseParts)
            ? [...batchParams.completedResponseParts]
            : [];
        if (!calls.length) {
            return await executeCallBatch({ ...batchParams, speculativeCache });
        }
        const hitByIdx = new Map();
        for (let i = 0; i < calls.length; i++) {
            const rawEntry = calls[i];
            const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
            const toolName = String(fc?.name || '').trim();
            const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
            if (!toolName)
                continue;
            if (isFirstResumed && forceDecision && i === 0)
                continue;
            const policy = classifyToolCachePolicy(toolName);
            if (!policy.cacheable || hasCapabilityVarHandleInArgs(args))
                continue;
            const hit = await speculativeCache.awaitOrGet(cleanWs, toolName, args);
            if (!hit?.hit || !hit.entry?.value)
                continue;
            const cachedVal = hit.entry.value;
            const rawResult = cachedVal?.toolResult !== undefined
                ? cachedVal.toolResult
                : cachedVal?.functionResponse?.response?.result !== undefined
                    ? cachedVal.functionResponse.response.result
                    : cachedVal;
            const annotatedResult = annotateCachedToolResult(rawResult, hit.entry);
            const part = {
                functionResponse: {
                    ...(fc?.id ? { id: fc.id } : {}),
                    name: toolName,
                    response: { result: annotatedResult },
                },
            };
            hitByIdx.set(i, { part, entry: hit.entry, result: annotatedResult, fc });
        }
        if (hitByIdx.size === calls.length) {
            const responseParts = [...initialCompleted];
            for (let i = 0; i < calls.length; i++) {
                const h = hitByIdx.get(i);
                responseParts.push(h.part);
                await onSpeculativeCacheHit?.({
                    call: h.fc,
                    round,
                    entry: h.entry,
                    result: h.result,
                    cachedValue: h.entry.value,
                });
                schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
            }
            return { paused: false, responseParts, traceSteps: [] };
        }
        let leadingIdx = 0;
        const leadingParts = [];
        while (leadingIdx < calls.length && hitByIdx.has(leadingIdx)) {
            const h = hitByIdx.get(leadingIdx);
            leadingParts.push(h.part);
            await onSpeculativeCacheHit?.({
                call: h.fc,
                round,
                entry: h.entry,
                result: h.result,
                cachedValue: h.entry.value,
            });
            schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
            leadingIdx += 1;
        }
        const tailCalls = calls.slice(leadingIdx);
        const tailAllCacheable = tailCalls.every((raw, offset) => {
            const absIdx = leadingIdx + offset;
            if (isFirstResumed && forceDecision && absIdx === 0)
                return false;
            const fc = raw?.fc ? raw.fc : raw;
            return classifyToolCachePolicy(String(fc?.name || '').trim()).cacheable;
        });
        const missingCalls = [];
        const missingOrigIndices = [];
        for (let offset = 0; offset < tailCalls.length; offset++) {
            const absIdx = leadingIdx + offset;
            if (tailAllCacheable && hitByIdx.has(absIdx))
                continue;
            missingCalls.push(tailCalls[offset]);
            missingOrigIndices.push(absIdx);
        }
        const innerRes = await executeCallBatch({
            ...batchParams,
            calls: missingCalls,
            completedResponseParts: [...initialCompleted, ...leadingParts],
            isFirstResumed: leadingIdx === 0 ? isFirstResumed : false,
            forceDecision: leadingIdx === 0 ? forceDecision : null,
            speculativeCache,
        });
        if (innerRes?.paused) {
            return innerRes;
        }
        const innerParts = Array.isArray(innerRes?.responseParts) ? innerRes.responseParts : [];
        const prefixLen = initialCompleted.length + leadingParts.length;
        const executedTailParts = innerParts.slice(prefixLen);
        const finalTailPartsByIdx = new Map();
        for (let m = 0; m < missingCalls.length; m++) {
            const absIdx = missingOrigIndices[m];
            const part = executedTailParts[m];
            if (part)
                finalTailPartsByIdx.set(absIdx, part);
            const rawEntry = missingCalls[m];
            const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
            const toolName = String(fc?.name || '').trim();
            const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
            const resultObj = part?.functionResponse?.response?.result;
            const policy = classifyToolCachePolicy(toolName);
            if (policy.cacheable) {
                if (!hasCapabilityVarHandleInArgs(args) && isCacheableToolResultObject(resultObj)) {
                    speculativeCache.set(cleanWs, toolName, args, { toolResult: resultObj });
                    schedulePrefetches(toolName, args, resultObj, round);
                }
            }
            else if (resultObj &&
                !resultObj.error &&
                !resultObj.denied &&
                !resultObj.authExpired &&
                !resultObj.dlpBlocked &&
                !resultObj.progentBlocked) {
                speculativeCache.invalidateWorkspaceNamespace(cleanWs, toolName);
            }
        }
        if (tailAllCacheable) {
            for (let offset = 0; offset < tailCalls.length; offset++) {
                const absIdx = leadingIdx + offset;
                if (hitByIdx.has(absIdx) && !finalTailPartsByIdx.has(absIdx)) {
                    const h = hitByIdx.get(absIdx);
                    finalTailPartsByIdx.set(absIdx, h.part);
                    await onSpeculativeCacheHit?.({
                        call: h.fc,
                        round,
                        entry: h.entry,
                        result: h.result,
                        cachedValue: h.entry.value,
                    });
                    schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
                }
            }
        }
        const assembledParts = [...initialCompleted, ...leadingParts];
        for (let absIdx = leadingIdx; absIdx < calls.length; absIdx++) {
            const p = finalTailPartsByIdx.get(absIdx);
            if (p)
                assembledParts.push(p);
        }
        if (executedTailParts.length > missingCalls.length) {
            assembledParts.push(...executedTailParts.slice(missingCalls.length));
        }
        return {
            ...innerRes,
            paused: false,
            responseParts: assembledParts,
        };
    };
}
function normalizeInputTurns(contents = []) {
    if (isPersistentSequence(contents) || isTransientSequence(contents)) {
        return contents;
    }
    if (!Array.isArray(contents))
        return [];
    return contents.map(c => ({
        role: String(c?.role || 'user'),
        parts: Array.isArray(c?.parts) ? c.parts : [],
    }));
}
export async function runManagedToolLoop({ keys = [], primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS, requestedLevel = 'HIGH', workerOffset = 0, cooldownTracker = null, contents = [], systemInstruction = '', compactionSummary = '', toolDeclarations = [], resolveToolDeclarations = null, round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, sliceRounds = 0, alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS, recentCallSignatures = [], runId = '', workspaceId = 'default', thunkPool = null, onQuotaCharge = null, pendingCall = null, remainingCalls = [], completedResponseParts = [], forceDecision = null, traceSteps = [], offloadThresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, compactionTurnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, compactionByteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, compactionRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, compactionMode = 'recap_hybrid', compactionTimeoutMs = 8000, recapGraph = null, focusState = null, contextIndex = null, enableFocusTools = 'auto', enableContextPilot = true, runSteps = [], taskQuery = '', banditRouter = null, cscrRouter = null, enableStepRoleRouting = false, quotaSummary = null, quotaToday = null, qbatFeatures = null, resolveRoutingContext = null, threadRole = 'worker', saveArtifact = null, summarizeHistory = null, generateRound, streamFinalAnswer = null, executeCallBatch, executePrefetchRead = null, speculativeCache = null, enableSpeculativeCache = true, manageSpeculativeCacheInBatch = true, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, isAborted = () => false, onMeta = null, onModelRouted = null, onChunk = null, onModelFallback = null, onContextCompacted = null, onFocusConsolidated = null, onRoundCheckpoint = null, onSlicePause = null, onLoopGuardStop = null, resolveWorkspaceStateEpoch = null, onWorkspaceDeltaSync = null, syncScheduler = null, enableCheckpointElision = true, estimatedSnapshotBytes = 64 * 1024, sleepFn = null, } = {}) {
    const tracker = cooldownTracker || createCooldownTracker();
    const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [];
    if (!keyList.length) {
        throw new Error('No Gemini API keys configured');
    }
    tracker.syncKeys(keyList);
    const clampedMaxRounds = clampMaxRunSteps(maxRounds);
    const effectiveSliceRounds = Number(sliceRounds) > 0 ? Math.max(1, Math.min(8, Math.round(Number(sliceRounds)))) : 0;
    const repeatDetector = createRepeatCallDetector({ initialHistory: recentCallSignatures });
    const activeThunkPool = thunkPool && typeof thunkPool.resolveSummary === 'function'
        ? thunkPool
        : createPersistentThunkPool({ onQuotaCharge });
    const activeSpeculativeCache = speculativeCache || (enableSpeculativeCache !== false ? createSpeculativeToolCache({ maxEntries: 160 }) : null);
    const effectiveExecuteCallBatch = typeof executeCallBatch === 'function' && activeSpeculativeCache && manageSpeculativeCacheInBatch !== false
        ? wrapExecuteCallBatchWithSpeculativeCache({
            executeCallBatch,
            speculativeCache: activeSpeculativeCache,
            workspaceId,
            executePrefetchRead,
            isAborted,
            onSpeculativeCacheHit,
            onSpeculativePrefetch,
        })
        : executeCallBatch;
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
        catch {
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
            .catch(() => { });
    };
    const finalizeCheckpointElision = async () => {
        await activeSyncScheduler.flush().catch(() => { });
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
    let activeContextIndex = normalizeContextPilotIndex(contextIndex);
    const systemPrefixHash = computePrefixHash61(String(systemInstruction || ''));
    if (systemPrefixHash && !activeContextIndex.systemPrefixHash) {
        activeContextIndex.systemPrefixHash = systemPrefixHash;
    }
    let prevRoundRopeRoot = '';
    let currentRound = Math.max(0, Math.round(Number(round) || 0));
    const FOCUS_TRIGGER_TOOL_RE = /^(?:vm_|code_|wasm_|search_kb|grep_kb|read_pack|read_topic_mastery|get_weak_radar|web_browse|web_interactive|ws_)/i;
    const mergeFocusDeclarations = (decls = []) => {
        const base = Array.isArray(decls) ? decls : [];
        if (enableFocusTools === false)
            return base;
        if (!base.length && enableFocusTools !== 'always')
            return base;
        const explicitOn = enableFocusTools === true || enableFocusTools === 'always';
        if (!explicitOn) {
            const hasFocusState = Boolean(activeFocusState.activePhase || activeFocusState.knowledgeBlocks.length > 0);
            const hasCodingOrResearchTool = base.some(d => FOCUS_TRIGGER_TOOL_RE.test(String(d?.name || '')));
            if (!hasFocusState && !hasCodingOrResearchTool)
                return base;
        }
        const seen = new Set(base.map(d => d?.name).filter(Boolean));
        const additions = [];
        for (const fd of [START_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, CHECKPOINT_FOCUS_DECLARATION]) {
            if (!seen.has(fd.name)) {
                seen.add(fd.name);
                additions.push(fd);
            }
        }
        return additions.length ? [...base, ...additions] : base;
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
    const runCompaction = async (stage = 'pre_round') => {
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
        });
        if (res.offloadedCount > 0 || res.compacted) {
            contentsSeq = res.contentsSeq ? res.contentsSeq.thaw() : createTransientSequence(res.contents);
        }
        activeSummary = res.compactionSummary;
        if (res.ropeRootHash) {
            activeRopeRoot = res.ropeRootHash;
        }
        if (res.recapGraph) {
            activeRecapGraph = res.recapGraph;
        }
        if (res.offloadedCount > 0 || res.compacted) {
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
                summaryThunkKey: res.summaryThunkKey || '',
                summaryThunkHit: Boolean(res.summaryThunkHit),
                compactionCreditCharged: Number(res.compactionCreditCharged || 0),
                artifacts: res.offloadedArtifacts,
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
            modelMeta: lastMeta,
            repeatDetector,
            speculativeCache: activeSpeculativeCache,
        });
        if (batchRes?.paused) {
            const checkpointElisionStats = await finalizeCheckpointElision();
            return {
                completed: true,
                pausedForApproval: Boolean(batchRes.pausedForApproval),
                pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                approval: batchRes.approval || null,
                round: currentRound,
                meta: lastMeta,
                compactionSummary: activeSummary,
                contentsSnapshot: preResumeSnap,
                transientStats: preResumeSnap.getStats(),
                speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                checkpointElisionStats,
            };
        }
        const resumedTurn = { role: 'user', parts: batchRes?.responseParts || [] };
        contentsSeq.push(resumedTurn);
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
            contextIndex: activeContextIndex,
            compactionSummary: activeSummary,
            recentCallSignatures: repeatDetector.getHistory(),
            toolCount: batchCalls.length,
            thunkStats: activeThunkPool.getStats(),
            meta: lastMeta,
            ...(resumeElisionDecision ? { checkpointElision: resumeElisionDecision } : {}),
        });
        if (effectiveSliceRounds > 0) {
            const slicePlan = planWorkerSliceExecution({
                round: currentRound,
                maxRounds: clampedMaxRounds,
                roundsExecutedInSlice: 1,
                sliceRounds: effectiveSliceRounds,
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
                    contextIndex: activeContextIndex,
                    thunkStats: activeThunkPool.getStats(),
                    compactionSummary: activeSummary,
                    recentCallSignatures: repeatDetector.getHistory(),
                    meta: lastMeta,
                    ...(resumeElisionDecision ? { checkpointElision: resumeElisionDecision } : {}),
                    checkpointElisionStats,
                });
                if (sliced !== false) {
                    return {
                        completed: true,
                        sliced: true,
                        pausedForApproval: false,
                        pausedForTakeover: false,
                        round: currentRound,
                        meta: lastMeta,
                        compactionSummary: activeSummary,
                        ropeRootHash: activeRopeRoot,
                        hashropeStats: checkpointStats,
                        recapGraph: activeRecapGraph,
                        focusState: activeFocusState,
                        contextIndex: activeContextIndex,
                        contextPilotStats: activeContextIndex.stats,
                        contentsSnapshot: checkpointSnap,
                        traceStepsSnapshot: traceSnap,
                        transientStats,
                        thunkStats: activeThunkPool.getStats(),
                        checkpointElisionStats,
                    };
                }
            }
        }
    }
    const hasBanditRouter = Boolean(banditRouter && typeof banditRouter.selectModelCascade === 'function');
    const hasCscrRouter = Boolean(cscrRouter && typeof cscrRouter.routeStep === 'function');
    const hasAdaptiveRouter = hasBanditRouter || hasCscrRouter || enableStepRoleRouting === true;
    const estimatePromptChars = (arr = []) => {
        let total = String(systemInstruction || '').length;
        if (Array.isArray(arr)) {
            for (const turn of arr) {
                for (const p of turn?.parts || []) {
                    if (typeof p?.text === 'string')
                        total += p.text.length;
                    else if (p?.functionResponse)
                        total += 240;
                }
            }
        }
        return total;
    };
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
            catch { }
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
    const buildStepMeta = (targetStep, decision = null, extraPlan = null) => {
        const levelForModel = resolveThinkingLevelForModel(requestedLevel, targetStep.model);
        return {
            model: targetStep.model,
            fallbackFrom: targetStep.model !== primaryModel ? primaryModel : '',
            thinkingLevel: levelForModel,
            requestedThinkingLevel: requestedLevel,
            ...(decision
                ? {
                    proactiveRouted: Boolean(decision.switchedFromPrimary),
                    routingReason: decision.decisionReason || '',
                    routingHardness: decision.hardnessScore,
                    routingQuotaPressure: decision.quotaPressure,
                    routingDualLambda: decision.effectiveDual,
                }
                : {}),
            ...(extraPlan?.stepRole
                ? {
                    stepRole: extraPlan.stepRole,
                    stepRoleReason: extraPlan.stepRoleInfo?.reason || '',
                    cscrMargin: extraPlan.cscrDecision?.margin ?? null,
                }
                : {}),
        };
    };
    let pos = 0;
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
        try {
            for (let r = currentRound; r < clampedMaxRounds; r++) {
                if (isAborted())
                    break;
                inFinalSynthesisPhase = false;
                await runCompaction('pre_round');
                const preRoundSnap = contentsSeq.snapshot();
                let activeContentsArr = preRoundSnap.toArray();
                if (enableContextPilot !== false && activeContentsArr.length > 2) {
                    const dedupedRound = deduplicateConversationContextTurns(activeContentsArr, activeContextIndex);
                    activeContextIndex = dedupedRound.contextIndex;
                    if (dedupedRound.deduplicatedBlocks > 0) {
                        contentsSeq = createTransientSequence(dedupedRound.contents);
                        activeRopeRoot = fromArrayToRope(ropeStore, dedupedRound.contents);
                        activeContentsArr = dedupedRound.contents;
                    }
                }
                const rawToolDecls = typeof resolveToolDeclarations === 'function'
                    ? await resolveToolDeclarations({ round: r, activeContents: activeContentsArr, currentDeclarations: toolDeclarations })
                    : toolDeclarations;
                const mergedDecls = mergeFocusDeclarations(Array.isArray(rawToolDecls) ? rawToolDecls : toolDeclarations);
                let activeToolDecls = mergedDecls;
                let toolPrefixHash = '';
                if (enableContextPilot !== false && mergedDecls.length > 0) {
                    const toolLayout = canonicalizeToolDeclarations(mergedDecls, activeContextIndex.toolOrder);
                    activeToolDecls = toolLayout.declarations;
                    activeContextIndex.toolOrder = toolLayout.order;
                    toolPrefixHash = toolLayout.prefixHash;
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
                activeCallStartMs = Date.now();
                const gen = await generateRound({
                    step: activeStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: activeContentsArr,
                    systemInstruction,
                    toolDeclarations: activeToolDecls,
                    round: r,
                });
                pinnedAttemptPos = -1;
                const roundElapsedMs = Date.now() - activeCallStartMs;
                if (hasBanditRouter) {
                    banditRouter.recordOutcome({
                        model: activeStep.model,
                        keyIdx: activeStep.idx,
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
                if (hasCscrRouter) {
                    cscrRouter.recordContrastiveOutcome({
                        model: activeStep.model,
                        zPrompt: roundDyn?.cscrDecision?.zPrompt || lastCscrDecision?.zPrompt || null,
                        stepRole: roundDyn?.plan?.stepRole || lastStepRoleInfo?.stepRole || 'general_reasoning',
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
                        tracker.markSuccess(activeStep.idx);
                        const checkpointElisionStats = await finalizeCheckpointElision();
                        const finalSnap = contentsSeq.freeze();
                        return {
                            completed: true,
                            loopStopped: true,
                            pausedForApproval: false,
                            pausedForTakeover: false,
                            round: r,
                            text: fullLoopText,
                            meta: stepMeta,
                            compactionSummary: activeSummary,
                            contentsSnapshot: finalSnap,
                            transientStats: finalSnap.getStats(),
                            checkpointElisionStats,
                        };
                    }
                    roundRollbackSnap = preRoundSnap;
                    let localRopeRoot = activeRopeRoot;
                    if (gen.content) {
                        contentsSeq.push(gen.content);
                        localRopeRoot = appendRopeItem(ropeStore, localRopeRoot, gen.content);
                    }
                    const roundSnap = contentsSeq.snapshot();
                    const focusCalls = [];
                    const workerCalls = [];
                    for (const c of calls) {
                        if (enableFocusTools !== false && isFocusMemoryTool(c?.name)) {
                            focusCalls.push(c);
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
                            modelMeta: stepMeta,
                            repeatDetector,
                            speculativeCache: activeSpeculativeCache,
                        });
                    }
                    if (batchRes?.paused) {
                        const checkpointElisionStats = await finalizeCheckpointElision();
                        const pausedSnap = contentsSeq.freeze();
                        return {
                            completed: true,
                            pausedForApproval: Boolean(batchRes.pausedForApproval),
                            pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                            approval: batchRes.approval || null,
                            round: r,
                            meta: stepMeta,
                            compactionSummary: activeSummary,
                            ropeRootHash: localRopeRoot,
                            hashropeStats: computeRopeStats(ropeStore, localRopeRoot, { mode: 'dual_write' }),
                            recapGraph: activeRecapGraph,
                            focusState: activeFocusState,
                            contextIndex: activeContextIndex,
                            contextPilotStats: activeContextIndex.stats,
                            contentsSnapshot: pausedSnap,
                            transientStats: pausedSnap.getStats(),
                            speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                            checkpointElisionStats,
                        };
                    }
                    const workerResponseParts = Array.isArray(batchRes?.responseParts) ? [...batchRes.responseParts] : [];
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
                    let finalResponseParts = workerResponseParts;
                    if (focusCalls.length > 0) {
                        let wIdx = 0;
                        finalResponseParts = [];
                        for (const c of calls) {
                            if (enableFocusTools !== false && isFocusMemoryTool(c?.name)) {
                                const fp = focusExecOut.focusResponseParts.get(c);
                                if (fp)
                                    finalResponseParts.push(fp);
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
                    contentsSeq.push(responseTurn);
                    roundRollbackSnap = null;
                    if (Array.isArray(batchRes?.traceSteps) && batchRes.traceSteps.length > 0) {
                        traceSeq.push(...batchRes.traceSteps);
                    }
                    activeRopeRoot = appendRopeItem(ropeStore, localRopeRoot, responseTurn);
                    await runCompaction('post_round');
                    refreshRecapGraph();
                    currentRound = r + 1;
                    roundsExecutedInSlice += 1;
                    const postWsState = elisionTracker && workerCalls.length > 0 ? await readWorkspaceEpochSnapshot(true) : preWsState;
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
                        contextIndex: activeContextIndex,
                        compactionSummary: activeSummary,
                        recentCallSignatures: repeatDetector.getHistory(),
                        toolCount: calls.length,
                        thunkStats: activeThunkPool.getStats(),
                        meta: stepMeta,
                        ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                    });
                    if (effectiveSliceRounds > 0) {
                        const slicePlan = planWorkerSliceExecution({
                            round: currentRound,
                            maxRounds: clampedMaxRounds,
                            roundsExecutedInSlice,
                            sliceRounds: effectiveSliceRounds,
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
                                contextIndex: activeContextIndex,
                                thunkStats: activeThunkPool.getStats(),
                                compactionSummary: activeSummary,
                                recentCallSignatures: repeatDetector.getHistory(),
                                meta: stepMeta,
                                ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                                checkpointElisionStats,
                            });
                            if (sliced !== false) {
                                return {
                                    completed: true,
                                    sliced: true,
                                    pausedForApproval: false,
                                    pausedForTakeover: false,
                                    round: currentRound,
                                    meta: stepMeta,
                                    compactionSummary: activeSummary,
                                    ropeRootHash: activeRopeRoot,
                                    hashropeStats: checkpointStats,
                                    recapGraph: activeRecapGraph,
                                    focusState: activeFocusState,
                                    contextIndex: activeContextIndex,
                                    contextPilotStats: activeContextIndex.stats,
                                    contentsSnapshot: checkpointSnap,
                                    traceStepsSnapshot: traceSnap,
                                    transientStats,
                                    thunkStats: activeThunkPool.getStats(),
                                    checkpointElisionStats,
                                };
                            }
                        }
                    }
                    continue;
                }
                if (answerText) {
                    tracker.markSuccess(activeStep.idx);
                    streamedAnswerStarted = true;
                    onChunk?.(answerText);
                    refreshRecapGraph();
                    const checkpointElisionStats = await finalizeCheckpointElision();
                    const finalSnap = contentsSeq.freeze();
                    return {
                        completed: true,
                        pausedForApproval: false,
                        pausedForTakeover: false,
                        round: r,
                        text: answerText,
                        meta: stepMeta,
                        compactionSummary: activeSummary,
                        recapGraph: activeRecapGraph,
                        focusState: activeFocusState,
                        contextIndex: activeContextIndex,
                        contextPilotStats: activeContextIndex.stats,
                        contentsSnapshot: finalSnap,
                        transientStats: finalSnap.getStats(),
                        thunkStats: activeThunkPool.getStats(),
                        speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                        checkpointElisionStats,
                    };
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
                activeCallStartMs = Date.now();
                streamedText = await streamFinalAnswer({
                    step: activeStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: streamArr,
                    systemInstruction,
                    onChunk: (txt) => {
                        if (!txt)
                            return;
                        streamedAnswerStarted = true;
                        onChunk?.(txt);
                    },
                });
                pinnedAttemptPos = -1;
                const synthElapsedMs = Date.now() - activeCallStartMs;
                if (hasBanditRouter) {
                    banditRouter.recordOutcome({
                        model: activeStep.model,
                        keyIdx: activeStep.idx,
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
                if (hasCscrRouter) {
                    cscrRouter.recordContrastiveOutcome({
                        model: activeStep.model,
                        zPrompt: synthDyn?.cscrDecision?.zPrompt || lastCscrDecision?.zPrompt || null,
                        stepRole: synthDyn?.plan?.stepRole || lastStepRoleInfo?.stepRole || 'aggregation_synthesis',
                        ok: true,
                        latencyMs: synthElapsedMs,
                    });
                }
            }
            tracker.markSuccess(activeStep.idx);
            refreshRecapGraph();
            const checkpointElisionStats = await finalizeCheckpointElision();
            const finalSnap = contentsSeq.freeze();
            return {
                completed: true,
                pausedForApproval: false,
                pausedForTakeover: false,
                round: currentRound,
                text: String(streamedText || ''),
                meta: stepMeta,
                compactionSummary: activeSummary,
                recapGraph: activeRecapGraph,
                focusState: activeFocusState,
                contextIndex: activeContextIndex,
                contextPilotStats: activeContextIndex.stats,
                contentsSnapshot: finalSnap,
                transientStats: finalSnap.getStats(),
                thunkStats: activeThunkPool.getStats(),
                speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                checkpointElisionStats,
            };
        }
        catch (err) {
            if (roundRollbackSnap) {
                contentsSeq = roundRollbackSnap.thaw();
                roundRollbackSnap = null;
            }
            lastErr = err;
            const errElapsedMs = Date.now() - activeCallStartMs;
            if (hasBanditRouter && activeStep) {
                banditRouter.recordOutcome({
                    model: activeStep.model,
                    keyIdx: activeStep.idx,
                    ok: false,
                    err,
                    status: err?.status || err?.statusCode,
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
            if (hasCscrRouter && activeStep) {
                cscrRouter.recordContrastiveOutcome({
                    model: activeStep.model,
                    zPrompt: lastCscrDecision?.zPrompt || null,
                    stepRole: lastStepRoleInfo?.stepRole || (inFinalSynthesisPhase ? 'aggregation_synthesis' : 'general_reasoning'),
                    ok: false,
                    latencyMs: errElapsedMs,
                });
            }
            if (isAborted() || streamedAnswerStarted)
                break;
            if (!activeStep.isFallbackModel && (err?.name === 'TimeoutError' || Number(err?.status) === 504)) {
                primaryTimeoutCount += 1;
            }
            tracker.recordFailure(activeStep, err, attempts.slice(pos + 1), requestDisabledKeys);
            let nextPos = -1;
            if (!activeStep.isFallbackModel && (err?.name === 'TimeoutError' || Number(err?.status) === 504) && primaryTimeoutCount >= 2 && hasMoreModels) {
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
                reason: String(err?.message || 'transient_error').slice(0, 200),
            });
            pinnedAttemptPos = nextPos;
            pos = nextPos;
        }
    }
    const checkpointElisionStats = await finalizeCheckpointElision();
    return {
        completed: false,
        pausedForApproval: false,
        pausedForTakeover: false,
        round: currentRound,
        lastErr,
        meta: lastMeta,
        compactionSummary: activeSummary,
        focusState: activeFocusState,
        contextIndex: activeContextIndex,
        contextPilotStats: activeContextIndex.stats,
        speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
        checkpointElisionStats,
    };
}
//# sourceMappingURL=managed-agent-harness.js.map