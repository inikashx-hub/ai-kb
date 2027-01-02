/**
 * Cohesive typed helpers extracted from `managed-agent-harness.ts` to keep
 * the main loop orchestrator concise, readable, and strictly typed (0 `any`).
 */
import { fromArrayToRope, } from '../data/hashrope.js';
import { createTransientSequence, } from '../data/transient-seq.js';
import { normalizeDtocState, resolveDtocRestoration, } from './agent-loop.js';
import { planProactiveModelCascade, } from './gemini-cascade.js';
import { extractRoutingContextVector, } from './cascade-routers.js';
import { consolidateFocusPhase, startFocusPhase, } from './focus-compression.js';
import { resolveCodeInspectDispatch } from '../workspace/coding-session.js';
import { logSwallowed } from '../error-log.js';
export function parseNonNegativeIntEpoch(raw) {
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
export function clonePlainState(val) {
    if (val === null || val === undefined || typeof val !== 'object')
        return val;
    try {
        return JSON.parse(JSON.stringify(val));
    }
    catch (err) {
        logSwallowed('managed-agent-harness:clonePlainState', err);
        return val;
    }
}
export const WRITE_FILE_EPOCH_TOOLS = new Set([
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
export function resolveWriteEpochToolCall(rawName, rawArgs) {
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
}
export function isToolResultSuccess(part, wResult) {
    if (!part)
        return false;
    if (!wResult || typeof wResult !== 'object')
        return true;
    const rec = wResult;
    return !(rec.error || rec.denied || rec.dlpBlocked || rec.progentBlocked || rec.ok === false);
}
export function collectWorkerCallOutcomes({ workerCalls, workerResponseParts, preWtSid, observedFileEpochs, executedToolCallsForApc, }) {
    let roundMaxWorktreeEpoch = null;
    let fileEpochUpdated = false;
    for (let wi = 0; wi < workerCalls.length; wi++) {
        const rawW = workerCalls[wi];
        const wfc = rawW?.fc ? rawW.fc : rawW;
        const wRespObj = workerResponseParts[wi]?.functionResponse?.response;
        const wResult = wRespObj?.result ?? wRespObj;
        const wOk = isToolResultSuccess(workerResponseParts[wi], wResult);
        if (!wfc?.name)
            continue;
        const tName = String(wfc.name);
        const tArgs = wfc.args && typeof wfc.args === 'object' ? wfc.args : {};
        executedToolCallsForApc.push({
            toolName: tName,
            args: tArgs,
            result: wResult,
            ok: wOk,
        });
        if (!wOk)
            continue;
        const resRec = wResult && typeof wResult === 'object' ? wResult : null;
        const rawEpoch = resRec?.worktreeEpoch ?? wRespObj?.worktreeEpoch;
        const parsedEpoch = parseNonNegativeIntEpoch(rawEpoch);
        const respSid = String(resRec?.sessionId ?? wRespObj?.sessionId ?? '').trim();
        if (parsedEpoch !== null && (!preWtSid || !respSid || respSid === preWtSid)) {
            roundMaxWorktreeEpoch = roundMaxWorktreeEpoch === null
                ? parsedEpoch
                : Math.max(roundMaxWorktreeEpoch, parsedEpoch);
        }
        const writeEpochCall = parsedEpoch !== null ? resolveWriteEpochToolCall(tName, tArgs) : null;
        if (parsedEpoch === null || !writeEpochCall)
            continue;
        const effArgs = writeEpochCall.args && typeof writeEpochCall.args === 'object' ? writeEpochCall.args : tArgs;
        const candidatePaths = [];
        const pushPath = (rawP) => {
            if (typeof rawP !== 'string')
                return;
            const clean = rawP.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
            if (clean && !candidatePaths.includes(clean))
                candidatePaths.push(clean);
        };
        pushPath(resRec?.path ?? resRec?.filePath ?? resRec?.targetPath);
        pushPath(effArgs?.path ?? effArgs?.filePath ?? effArgs?.targetPath);
        if (Array.isArray(resRec?.changedFiles)) {
            for (const f of resRec.changedFiles) {
                pushPath(typeof f === 'string' ? f : f?.path);
            }
        }
        if (Array.isArray(resRec?.files)) {
            for (const f of resRec.files) {
                pushPath(typeof f === 'string' ? f : f?.path);
            }
        }
        if (candidatePaths.length > 0) {
            fileEpochUpdated = true;
            for (const cp of candidatePaths) {
                observedFileEpochs[cp] = observedFileEpochs[cp] === undefined
                    ? parsedEpoch
                    : Math.max(observedFileEpochs[cp], parsedEpoch);
            }
        }
    }
    return { roundMaxWorktreeEpoch, fileEpochUpdated };
}
export function detectWriteToolReportedOk(workerCalls, workerResponseParts) {
    for (let wi = 0; wi < workerCalls.length; wi++) {
        const rawW = workerCalls[wi];
        const wfc = rawW?.fc ? rawW.fc : rawW;
        const tName = String(wfc?.name || '');
        const wRespObj = workerResponseParts[wi]?.functionResponse?.response;
        const wResult = wRespObj?.result ?? wRespObj;
        const wOk = isToolResultSuccess(workerResponseParts[wi], wResult);
        const tArgs = wfc?.args && typeof wfc.args === 'object' ? wfc.args : {};
        if (wOk && resolveWriteEpochToolCall(tName, tArgs)) {
            return true;
        }
    }
    return false;
}
export async function executeHarnessDtocCalls({ dtocCalls, roundNum, dtocState, fetchArtifact, capabilityVars, runId, traceSeq, onDtocRestored, }) {
    let nextState = dtocState;
    const dtocResponseParts = new Map();
    for (const fc of dtocCalls) {
        const fnName = String(fc?.name || '').trim();
        const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
        const restoreRes = await resolveDtocRestoration({
            dtocState: nextState,
            args,
            fetchArtifactFn: fetchArtifact || (async () => null),
            capabilityVars: capabilityVars || {},
            runId,
            currentRound: roundNum,
        });
        nextState = normalizeDtocState(restoreRes.dtocState);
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
                    dtocState: nextState,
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
    return { dtocResponseParts, dtocState: nextState };
}
export async function executeHarnessFocusCalls({ focusCalls, roundNum, protectedTailCount, focusState, contentsSeq, ropeStore, activeRopeRoot, activeSummary, activeRecapGraph, traceSeq, onFocusConsolidated, onContextCompacted, }) {
    const focusResponseParts = new Map();
    let prunedThisBatch = false;
    let nextFocusState = focusState;
    let nextContentsSeq = contentsSeq;
    let nextRopeRoot = activeRopeRoot;
    for (const fc of focusCalls) {
        const fnName = String(fc?.name || '').trim();
        const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};
        if (fnName === 'start_focus') {
            const startOut = startFocusPhase({
                focusState: nextFocusState,
                args,
                contents: nextContentsSeq.toArray(),
                round: roundNum,
                protectedTailCount,
            });
            nextFocusState = startOut.focusState;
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
                focusState: nextFocusState,
                toolName: fnName,
                args,
                contents: nextContentsSeq.toArray(),
                currentRound: roundNum,
                protectedTailCount,
            });
            nextFocusState = consOut.focusState;
            if (consOut.contents.length > 0 && (consOut.compacted || consOut.prunedTurnCount > 0)) {
                nextContentsSeq = createTransientSequence(consOut.contents);
                nextRopeRoot = fromArrayToRope(ropeStore, consOut.contents);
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
                focusState: nextFocusState,
                ropeRootHash: nextRopeRoot,
                transientStats: nextContentsSeq.getStats(),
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
                    ropeRootHash: nextRopeRoot,
                    transientStats: nextContentsSeq.getStats(),
                    recapGraph: activeRecapGraph,
                    focusState: nextFocusState,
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
    return {
        focusResponseParts,
        prunedThisBatch,
        focusState: nextFocusState,
        contentsSeq: nextContentsSeq,
        activeRopeRoot: nextRopeRoot,
    };
}
export async function resolveHarnessDynamicRoute({ roundNum = 0, isFinalSynthesis = false, activeContents = [], toolCount = 0, toolDeclarations = [], traceSteps = [], resolveRoutingContext, estimatePromptChars, taskQuery, qbatFeatures, quotaSummary, quotaToday, threadRole, keyList, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, skippedModels, cooldownPairs, disabledKeys, banditRouter, cscrRouter, enableStepRoleRouting, hasCscrRouter, routingMode, latencyMode = 'default', pinPrimaryModel = false, }) {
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
    const effQbat = (dynExtra?.qbatFeatures !== undefined ? dynExtra.qbatFeatures : qbatFeatures);
    const effQuotaSummary = (dynExtra?.quotaSummary !== undefined ? dynExtra.quotaSummary : quotaSummary);
    const effQuotaToday = (dynExtra?.quotaToday !== undefined ? dynExtra.quotaToday : quotaToday);
    const effTaskQuery = String(dynExtra?.taskQuery !== undefined ? dynExtra.taskQuery : taskQuery);
    const effThreadRole = String(dynExtra?.threadRole || threadRole);
    const hasToolResults = roundNum > 0 ||
        (Array.isArray(activeContents) &&
            activeContents.some(rawTurn => {
                const turn = rawTurn;
                return Array.isArray(turn?.parts) && turn.parts.some(p => Boolean(p?.functionResponse));
            }));
    const effectiveRoutingMode = routingMode ??
        (banditRouter || cscrRouter || enableStepRoleRouting || hasCscrRouter ? 'auto' : 'deterministic');
    const isDeterministic = effectiveRoutingMode === 'deterministic';
    const promptChars = isDeterministic ? 0 : estimatePromptChars(activeContents);
    const routingCtx = isDeterministic
        ? null
        : extractRoutingContextVector({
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
        preferredKeyIndex,
        primaryModel,
        fallbackModels,
        skippedModels,
        cooldownPairs,
        disabledKeys,
        routingMode: effectiveRoutingMode,
        latencyMode,
        pinPrimaryModel,
        banditRouter: isDeterministic ? null : banditRouter,
        cscrRouter: isDeterministic ? null : cscrRouter,
        enableStepRoleRouting: isDeterministic ? false : (enableStepRoleRouting === true || hasCscrRouter),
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
        traceSteps,
        toolDeclarations,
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
}
//# sourceMappingURL=harness-helpers.js.map