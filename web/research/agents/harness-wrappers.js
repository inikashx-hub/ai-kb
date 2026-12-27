/**
 * Batch Execution Wrappers (Self-Healing Micro-Loops + Asteria Speculative Cache)
 * and shared helper utilities for Managed Agent Harness.
 */
import { RESTORE_TOOL_OUTPUT_DECLARATION } from "./agent-loop.js";
import { CHECKPOINT_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, START_FOCUS_DECLARATION, } from "./focus-compression.js";
import { annotateCachedToolResult, classifyToolCachePolicy, planSpeculativePrefetchFollowups, } from "./speculative-tool-cache.js";
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, estimateDiagnosticTokens, isToolFailureResult, repairToolArgumentsFromSchema, } from "./self-healing.js";
import { isPersistentSequence, isTransientSequence } from "../data/transient-seq.js";
import { resolveThinkingLevelForModel } from "./gemini-cascade.js";
import { classifyMcpToolAccess } from "../mcp/mcp-streamable-proxy.js";
import { logSwallowed } from '../error-log.js';
function asUnknownRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
function replacePartResult(part, result) {
    const base = part || {};
    const fr = base.functionResponse || {};
    const resp = fr.response || {};
    return {
        ...base,
        functionResponse: {
            ...fr,
            response: {
                ...resp,
                result,
            },
        },
    };
}
function hasCapabilityVarHandleInArgs(args) {
    if (!args || typeof args !== 'object')
        return false;
    try {
        return JSON.stringify(args).includes('$cap_var_');
    }
    catch (err) {
        logSwallowed('harness-wrappers:hasCapabilityVarHandleInArgs', err);
        return true;
    }
}
function isCacheableToolResultObject(resultObj) {
    const rec = asUnknownRecord(resultObj);
    if (!rec)
        return false;
    if (rec.ok === false ||
        rec.error ||
        rec.denied ||
        rec.blocked ||
        rec.authExpired ||
        rec.dlpBlocked ||
        rec.progentBlocked ||
        rec.racBlocked ||
        rec.camelBlocked ||
        rec.ifcBlocked ||
        rec.hardBlocked ||
        rec.policyBlocked ||
        rec.takeoverRequired) {
        return false;
    }
    const httpStatus = Number(rec.httpStatus);
    if (Number.isFinite(httpStatus) && httpStatus >= 400)
        return false;
    const status = Number(rec.status);
    if (Number.isFinite(status) && status >= 400)
        return false;
    return true;
}
const KNOWN_SAFE_READ_TOOLS = new Set([
    'web_browse_extract',
    'web_search_realtime',
    'web_read_passage',
    'web_verify_claims',
    'web_watch_delta',
    'query_episodic_timeline',
    'start_focus',
    'checkpoint_focus',
    'complete_focus',
    'restore_tool_output',
    'vm_list_files',
    'vm_read_file',
    'code_list_files',
    'code_read_file',
    'grep_kb',
    'grep_kb_corpus',
    'search_kb',
    'search_kb_hybrid',
    'read_pack',
    'read_pack_section',
    'get_source',
    'read_run_artifact',
    'get_project_memory',
    'get_tracker_summary',
]);
const KNOWN_WRITE_BUILTIN_TOOLS = new Set([
    'vm_write_file',
    'vm_edit_file',
    'vm_exec',
    'web_interactive_step',
    'code_exec',
    'code_session_start',
    'code_apply_patch',
    'code_rollback',
    'code_git_pr',
    'declassify_run_artifact',
]);
const READ_PREFIX_RE = /^(?:list|read|get|fetch|search|find|query|inspect|check|view|show)(?:_|$)/i;
export function inferDefaultToolAccessLevel(toolName = '', toolMeta = null) {
    const n = String(toolName || '').trim();
    if (!n)
        return 'write';
    const ann = toolMeta?.annotations;
    if (ann?.destructiveHint === true || ann?.readOnlyHint === false)
        return 'write';
    const explicitAccess = String(toolMeta?.accessLevel || '').trim().toLowerCase();
    if (explicitAccess === 'write')
        return 'write';
    if (explicitAccess === 'read')
        return 'read';
    const lowerN = n.toLowerCase();
    if (KNOWN_WRITE_BUILTIN_TOOLS.has(lowerN))
        return 'write';
    if (KNOWN_SAFE_READ_TOOLS.has(lowerN))
        return 'read';
    const bareName = lowerN
        .replace(/^mcp__[a-z0-9_-]+__/i, '')
        .replace(/^(?:ws_[a-z0-9]+_|vm_|code_|browser_|web_)/i, '');
    if (classifyMcpToolAccess({ name: bareName, annotations: ann }) === 'write' ||
        classifyMcpToolAccess({ name: n, annotations: ann }) === 'write') {
        return 'write';
    }
    if (ann?.readOnlyHint === true || READ_PREFIX_RE.test(bareName) || READ_PREFIX_RE.test(n)) {
        return 'read';
    }
    return 'write';
}
function inferConnectorIdFromToolName(toolName = '') {
    const n = String(toolName || '').trim();
    const mcpMatch = n.match(/^mcp__([a-z0-9_-]{1,28})__/i);
    if (mcpMatch)
        return `mcp:${mcpMatch[1]}`;
    if (n.startsWith('ws_'))
        return 'workspace';
    if (n.startsWith('web_'))
        return 'web';
    if (n.startsWith('vm_') || n.startsWith('code_') || n.startsWith('run_'))
        return 'sandbox';
    return 'builtin';
}
function stableJsonEqual(a, b) {
    try {
        return JSON.stringify(a) === JSON.stringify(b);
    }
    catch (err) {
        logSwallowed('harness-wrappers:stableJsonEqual', err);
        return false;
    }
}
export function wrapExecuteCallBatchWithSelfHealing({ executeCallBatch, controller = null, toolDeclarations = [], resolveToolDeclarations = null, resolveToolAccessLevel = null, refreshDriftedSchemaFn = null, repairArgsWithModelFn = null, isAborted = undefined, abortSignal = null, sleepFn = null, onSelfHealingEvent = null, onSchemaDriftDetected = null, }) {
    if (typeof executeCallBatch !== 'function') {
        return executeCallBatch;
    }
    const hasCustomIsAborted = typeof isAborted === 'function';
    const checkAborted = () => Boolean(abortSignal?.aborted || (hasCustomIsAborted && isAborted()));
    const activeController = controller || createSelfHealingController();
    const waitMs = async (ms) => {
        const bounded = Math.max(0, Math.min(2000, Math.round(Number(ms) || 0)));
        if (bounded <= 0 || checkAborted())
            return;
        if (typeof sleepFn === 'function') {
            await sleepFn(bounded);
            return;
        }
        await new Promise((resolve) => {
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
                if (abortSignal)
                    abortSignal.removeEventListener('abort', finish);
                resolve();
            };
            if (checkAborted()) {
                finish();
                return;
            }
            if (abortSignal)
                abortSignal.addEventListener('abort', finish, { once: true });
            timer = setTimeout(finish, bounded);
            if (hasCustomIsAborted && !abortSignal) {
                poll = setInterval(() => {
                    if (checkAborted())
                        finish();
                }, 25);
            }
        });
    };
    const resolveDeclMap = async (round = 0) => {
        let rawList = toolDeclarations;
        if (typeof resolveToolDeclarations === 'function') {
            try {
                const dyn = await resolveToolDeclarations({ round });
                if (Array.isArray(dyn) && dyn.length > 0)
                    rawList = dyn;
            }
            catch (err) {
                logSwallowed('harness-wrappers:resolveToolDeclarations', err);
            }
        }
        const map = new Map();
        if (Array.isArray(rawList)) {
            for (const d of rawList) {
                if (d?.name)
                    map.set(String(d.name), d);
            }
        }
        return map;
    };
    const cloneWithEnvelope = (resultObj, envelope, compactErrOverride = '') => {
        const rec = asUnknownRecord(resultObj);
        if (!rec)
            return resultObj;
        return {
            ...rec,
            ...(compactErrOverride && typeof rec.error === 'string' && rec.error.length > 320
                ? { error: compactErrOverride }
                : {}),
            _selfHealing: envelope,
        };
    };
    return async function wrappedExecuteCallBatchWithSelfHealing(batchParams = {}) {
        const initialRes = await executeCallBatch(batchParams);
        if (!initialRes || initialRes.paused) {
            return initialRes;
        }
        const calls = Array.isArray(batchParams?.calls) ? batchParams.calls : [];
        const responseParts = Array.isArray(initialRes.responseParts) ? [...initialRes.responseParts] : [];
        if (!calls.length || !responseParts.length) {
            return {
                ...initialRes,
                selfHealingStats: activeController.getStats(),
                selfHealingState: activeController.exportState(),
            };
        }
        const rawRound = Number(batchParams?.round ?? 0);
        const round = Number.isFinite(rawRound) ? Math.max(0, Math.round(rawRound)) : 0;
        const isFirstResumed = Boolean(batchParams?.isFirstResumed);
        const forceDecision = batchParams?.forceDecision || null;
        const initialCompleted = Array.isArray(batchParams?.completedResponseParts)
            ? batchParams.completedResponseParts
            : [];
        const tailOffset = responseParts.length >= initialCompleted.length + calls.length
            ? initialCompleted.length
            : 0;
        let declMap = null;
        const extraTraces = [];
        const emitEvent = async (evt) => {
            extraTraces.push({ kind: 'self_healing', ...evt });
            if (typeof onSelfHealingEvent !== 'function')
                return;
            try {
                await onSelfHealingEvent(evt);
            }
            catch (err) {
                logSwallowed('harness-wrappers:onSelfHealingEvent', err);
            }
        };
        const recordExhausted = async (ctx) => {
            activeController.recordExhausted({
                toolName: ctx.toolName,
                callKey: ctx.callKey,
                connectorId: ctx.connectorId,
                category: ctx.diagnostic.category,
                round,
                reason: ctx.reason,
            });
            const env = buildSchemaFirstDiagnosticEnvelope({
                toolName: ctx.toolName,
                args: ctx.currentArgs,
                schema: ctx.activeSchema,
                diagnostic: ctx.diagnostic,
                ...(ctx.repairResult !== undefined ? { repairResult: ctx.repairResult } : {}),
                attempts: ctx.attempts,
                state: ctx.state,
                budgetRemainingTokens: ctx.budgetRemainingTokens,
                connectorId: ctx.connectorId,
            });
            responseParts[ctx.partIdx] = replacePartResult(responseParts[ctx.partIdx], cloneWithEnvelope(ctx.resultObj, env, ctx.useCompactErr ? ctx.diagnostic.compactError : ''));
            await emitEvent({
                state: ctx.state,
                toolName: ctx.toolName,
                connectorId: ctx.connectorId,
                category: ctx.diagnostic.category,
                round,
                callKey: ctx.callKey,
                ...(ctx.includeAttemptsInEvent ? { attempts: ctx.attempts } : {}),
                reason: ctx.reason,
                diagnostic: env,
            });
        };
        const tryModelArgRepair = async (ctx) => {
            if (typeof repairArgsWithModelFn !== 'function')
                return null;
            try {
                const modRep = await repairArgsWithModelFn({
                    toolName: ctx.toolName,
                    args: ctx.currentArgs,
                    schema: ctx.activeSchema,
                    diagnostic: ctx.diagnostic,
                    remainingTokens: ctx.remainingTokens,
                });
                if (modRep?.args && typeof modRep.args === 'object' && !stableJsonEqual(modRep.args, ctx.currentArgs)) {
                    return {
                        args: modRep.args,
                        tokensUsed: Math.max(0, Math.round(Number(modRep.tokensUsed) || 0)),
                        changeTag: ctx.changeTag,
                    };
                }
            }
            catch (err) {
                logSwallowed('harness-wrappers:repairArgsWithModelFn', err);
            }
            return null;
        };
        for (let i = 0; i < calls.length; i++) {
            if (checkAborted())
                break;
            // Never auto-mutate or retry a human-approved/denied single-call resume action
            if (isFirstResumed && forceDecision && i === 0)
                continue;
            const partIdx = tailOffset + i;
            const part = responseParts[partIdx];
            if (!part?.functionResponse?.response)
                continue;
            let resultObj = part.functionResponse.response.result;
            if (!isToolFailureResult(resultObj))
                continue;
            if (!declMap)
                declMap = await resolveDeclMap(round);
            const rawEntry = calls[i];
            const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
            const toolName = String(fc?.name || part.functionResponse.name || '').trim();
            if (!toolName)
                continue;
            let currentArgs = fc?.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
                ? { ...fc.args }
                : fc?.args !== undefined
                    ? fc.args
                    : {};
            const toolDecl = declMap.get(toolName) || null;
            let activeSchema = toolDecl?.parameters || toolDecl || null;
            const accessLevel = typeof resolveToolAccessLevel === 'function'
                ? (resolveToolAccessLevel(toolName, fc, rawEntry) === 'write' ? 'write' : 'read')
                : inferDefaultToolAccessLevel(toolName, toolDecl);
            const connectorId = inferConnectorIdFromToolName(toolName);
            const callKey = String(fc?.id || `${round}:${i}:${toolName}`);
            let diagnostic = classifyToolFailureDiagnostic({
                toolName,
                args: currentArgs,
                result: resultObj,
                schema: activeSchema,
                accessLevel,
            });
            activeController.recordDetected({
                toolName,
                callKey,
                connectorId,
                category: diagnostic.category,
                round,
                compactError: diagnostic.compactError,
            });
            await emitEvent({
                state: diagnostic.category === 'security_blocked' ? 'blocked' : 'detect',
                toolName,
                connectorId,
                category: diagnostic.category,
                round,
                callKey,
                compactError: diagnostic.compactError,
            });
            if (diagnostic.category === 'security_blocked' || !diagnostic.healable || accessLevel === 'write') {
                await recordExhausted({
                    partIdx,
                    toolName,
                    callKey,
                    connectorId,
                    currentArgs,
                    activeSchema,
                    diagnostic,
                    resultObj,
                    attempts: 0,
                    state: diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted',
                    reason: diagnostic.reason,
                    budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
                });
                continue;
            }
            let attemptsUsed = 0;
            let lastRepairResult = null;
            while (!checkAborted()) {
                const estToks = estimateDiagnosticTokens({
                    toolName,
                    args: currentArgs,
                    err: diagnostic.compactError,
                    schema: activeSchema,
                });
                const gate = activeController.canAttemptHeal({
                    callKey,
                    connectorId,
                    category: diagnostic.category,
                    estimatedTokens: estToks,
                });
                if (!gate.allowed) {
                    await recordExhausted({
                        partIdx,
                        toolName,
                        callKey,
                        connectorId,
                        currentArgs,
                        activeSchema,
                        diagnostic,
                        resultObj,
                        repairResult: lastRepairResult,
                        attempts: attemptsUsed,
                        state: gate.state,
                        reason: gate.reason,
                        budgetRemainingTokens: gate.budgetRemainingTokens,
                        includeAttemptsInEvent: true,
                        useCompactErr: true,
                    });
                    break;
                }
                let nextArgs = currentArgs && typeof currentArgs === 'object' && !Array.isArray(currentArgs)
                    ? { ...currentArgs }
                    : currentArgs;
                let repairChanges = [];
                let schemaRefreshed = false;
                let modelTokensUsed = 0;
                if (diagnostic.category === 'schema_drift' || diagnostic.category === 'malformed_args') {
                    const isDrift = diagnostic.category === 'schema_drift';
                    if (isDrift) {
                        try {
                            await onSchemaDriftDetected?.({ toolName, connectorId, diagnostic, round, callKey });
                        }
                        catch (err) {
                            logSwallowed('harness-wrappers:onSchemaDriftDetected', err);
                        }
                        if (typeof refreshDriftedSchemaFn === 'function') {
                            try {
                                const refreshed = await refreshDriftedSchemaFn({
                                    toolName,
                                    connectorId,
                                    diagnostic,
                                    currentSchema: activeSchema,
                                });
                                if (refreshed?.schema) {
                                    activeSchema = refreshed.schema;
                                    schemaRefreshed = true;
                                    repairChanges.push('refreshed_connector_schema');
                                }
                            }
                            catch (err) {
                                logSwallowed('harness-wrappers:refreshDriftedSchemaFn', err);
                            }
                        }
                    }
                    lastRepairResult = repairToolArgumentsFromSchema({
                        toolName,
                        args: currentArgs,
                        schema: activeSchema,
                        diagnostic,
                        allowStripUnknown: isDrift || Boolean(activeSchema?.additionalProperties === false),
                    });
                    if (lastRepairResult.argsChanged) {
                        nextArgs = lastRepairResult.args;
                        repairChanges.push(...lastRepairResult.changes);
                    }
                    else {
                        const modRep = await tryModelArgRepair({
                            toolName,
                            currentArgs,
                            activeSchema,
                            diagnostic,
                            remainingTokens: Math.max(0, gate.budgetRemainingTokens - estToks),
                            changeTag: isDrift ? 'model_schema_drift_repair' : 'model_arg_repair',
                        });
                        if (modRep) {
                            nextArgs = modRep.args;
                            modelTokensUsed = modRep.tokensUsed;
                            repairChanges.push(modRep.changeTag);
                        }
                    }
                    if (!schemaRefreshed && stableJsonEqual(nextArgs, currentArgs)) {
                        await recordExhausted({
                            partIdx,
                            toolName,
                            callKey,
                            connectorId,
                            currentArgs,
                            activeSchema,
                            diagnostic,
                            resultObj,
                            repairResult: lastRepairResult,
                            attempts: attemptsUsed,
                            state: 'exhausted',
                            reason: isDrift ? 'no_repairable_drift_changes' : 'unrepairable_missing_or_invalid_args',
                            budgetRemainingTokens: gate.budgetRemainingTokens,
                            useCompactErr: true,
                        });
                        break;
                    }
                }
                else {
                    // transient_timeout or rate_limit (already guarded for read-only)
                    repairChanges.push(`bounded_backoff_retry:${gate.delayMs}ms`);
                    await waitMs(gate.delayMs);
                    if (checkAborted())
                        break;
                }
                await emitEvent({
                    state: 'repair',
                    toolName,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    callKey,
                    attempt: gate.attemptIndex,
                    repairChanges: repairChanges.slice(0, 6),
                    schemaRefreshed,
                });
                const repairedCall = rawEntry?.fc
                    ? { ...rawEntry, fc: { ...fc, args: nextArgs } }
                    : { ...fc, args: nextArgs };
                let verifyOut = null;
                try {
                    verifyOut = await executeCallBatch({
                        ...batchParams,
                        calls: [repairedCall],
                        completedResponseParts: [],
                        isFirstResumed: false,
                        forceDecision: null,
                    });
                }
                catch (verifyErr) {
                    const msg = verifyErr instanceof Error
                        ? verifyErr.message
                        : String(verifyErr?.message || 'Retry failed');
                    verifyOut = {
                        paused: false,
                        responseParts: [
                            {
                                functionResponse: {
                                    ...(fc?.id ? { id: fc.id } : {}),
                                    name: toolName,
                                    response: { result: { error: msg } },
                                },
                            },
                        ],
                    };
                }
                if (verifyOut?.paused) {
                    const preservedParts = responseParts.slice(0, partIdx);
                    const verifyParts = Array.isArray(verifyOut.responseParts) ? verifyOut.responseParts : [];
                    const combinedParts = [...preservedParts, ...verifyParts];
                    const initTraces = Array.isArray(initialRes.traceSteps) ? initialRes.traceSteps : [];
                    const verifyTraces = Array.isArray(verifyOut.traceSteps) ? verifyOut.traceSteps : [];
                    return {
                        ...verifyOut,
                        ...(combinedParts.length > 0 ? { responseParts: combinedParts } : {}),
                        traceSteps: [...initTraces, ...extraTraces, ...verifyTraces],
                        selfHealingStats: activeController.getStats(),
                        selfHealingState: activeController.exportState(),
                    };
                }
                attemptsUsed += 1;
                const verifyPart = Array.isArray(verifyOut?.responseParts) ? verifyOut.responseParts[0] : null;
                const verifyResult = verifyPart?.functionResponse?.response?.result;
                const verifiedOk = Boolean(verifyPart) && !isToolFailureResult(verifyResult);
                activeController.recordHealAttempt({
                    toolName,
                    callKey,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    repairChanges,
                    tokensUsed: estToks + modelTokensUsed,
                    schemaRefreshed,
                    verifiedOk,
                });
                if (verifiedOk) {
                    const healedEnvelope = {
                        version: SELF_HEALING_VERSION,
                        state: 'healed',
                        category: diagnostic.category,
                        attempts: attemptsUsed,
                        repairChanges: repairChanges.slice(0, 6),
                        replanningAvoided: true,
                    };
                    const annotatedVerifyResult = verifyResult && typeof verifyResult === 'object' && !Array.isArray(verifyResult)
                        ? { ...verifyResult, _selfHealing: healedEnvelope }
                        : verifyResult;
                    responseParts[partIdx] = replacePartResult(verifyPart, annotatedVerifyResult);
                    await emitEvent({
                        state: 'healed',
                        toolName,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        callKey,
                        attempts: attemptsUsed,
                        repairChanges: repairChanges.slice(0, 6),
                        replanningAvoided: true,
                    });
                    break;
                }
                currentArgs = nextArgs;
                resultObj = verifyResult ?? { error: 'Verification failed without tool result.' };
                responseParts[partIdx] = verifyPart || responseParts[partIdx];
                diagnostic = classifyToolFailureDiagnostic({
                    toolName,
                    args: currentArgs,
                    result: resultObj,
                    schema: activeSchema,
                    accessLevel,
                });
                if (diagnostic.category === 'security_blocked' || !diagnostic.healable) {
                    await recordExhausted({
                        partIdx,
                        toolName,
                        callKey,
                        connectorId,
                        currentArgs,
                        activeSchema,
                        diagnostic,
                        resultObj,
                        repairResult: lastRepairResult,
                        attempts: attemptsUsed,
                        state: diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted',
                        reason: diagnostic.reason,
                        budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
                        includeAttemptsInEvent: true,
                        useCompactErr: true,
                    });
                    break;
                }
            }
        }
        const baseTraces = Array.isArray(initialRes.traceSteps) ? initialRes.traceSteps : [];
        return {
            ...initialRes,
            responseParts,
            traceSteps: extraTraces.length > 0 ? [...baseTraces, ...extraTraces] : baseTraces,
            selfHealingStats: activeController.getStats(),
            selfHealingState: activeController.exportState(),
        };
    };
}
export function wrapExecuteCallBatchWithSpeculativeCache({ executeCallBatch, speculativeCache = null, workspaceId = 'default', executePrefetchRead = null, isAborted = () => false, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, getSelfHealingSnapshot = null, }) {
    if (typeof executeCallBatch !== 'function' || !speculativeCache) {
        return executeCallBatch;
    }
    const cleanWs = String(workspaceId || 'default').trim() || 'default';
    const schedulePrefetches = (toolName, args, resultObj, round) => {
        if (typeof executePrefetchRead !== 'function' || isAborted())
            return;
        const followups = planSpeculativePrefetchFollowups(toolName, asUnknownRecord(args) || {}, resultObj);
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
                catch (err) {
                    logSwallowed('harness-wrappers:onSpeculativePrefetch', err);
                }
            }
        }
    };
    const notifyCacheHit = async (h, round) => {
        await onSpeculativeCacheHit?.({
            call: h.fc,
            round,
            entry: h.entry,
            result: h.result,
            cachedValue: h.entry.value,
        });
        schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
    };
    return async function wrappedExecuteCallBatch(batchParams = {}) {
        const calls = Array.isArray(batchParams?.calls) ? batchParams.calls : [];
        const rawRound = Number(batchParams?.round ?? 0);
        const round = Number.isFinite(rawRound) ? Math.max(0, Math.round(rawRound)) : 0;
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
            const args = asUnknownRecord(fc?.args) || {};
            if (!toolName || (isFirstResumed && forceDecision && i === 0))
                continue;
            if (!classifyToolCachePolicy(toolName, args).cacheable || hasCapabilityVarHandleInArgs(args))
                continue;
            const hit = await speculativeCache.awaitOrGet(cleanWs, toolName, args);
            if (!hit?.hit || !hit.entry?.value)
                continue;
            const cachedVal = asUnknownRecord(hit.entry.value);
            const nestedFr = asUnknownRecord(cachedVal?.functionResponse);
            const nestedResp = asUnknownRecord(nestedFr?.response);
            const rawResult = cachedVal?.toolResult !== undefined
                ? cachedVal.toolResult
                : nestedResp?.result !== undefined
                    ? nestedResp.result
                    : hit.entry.value;
            const annotatedResult = annotateCachedToolResult(rawResult, hit.entry);
            hitByIdx.set(i, {
                part: {
                    functionResponse: {
                        ...(fc?.id ? { id: fc.id } : {}),
                        name: toolName,
                        response: { result: annotatedResult },
                    },
                },
                entry: hit.entry,
                result: annotatedResult,
                fc,
            });
        }
        if (hitByIdx.size === calls.length) {
            const responseParts = [...initialCompleted];
            for (let i = 0; i < calls.length; i++) {
                const h = hitByIdx.get(i);
                responseParts.push(h.part);
                await notifyCacheHit(h, round);
            }
            const shSnapshot = typeof getSelfHealingSnapshot === 'function' ? getSelfHealingSnapshot() : null;
            return {
                paused: false,
                responseParts,
                traceSteps: [],
                ...(shSnapshot?.selfHealingStats !== undefined ? { selfHealingStats: shSnapshot.selfHealingStats } : {}),
                ...(shSnapshot?.selfHealingState !== undefined ? { selfHealingState: shSnapshot.selfHealingState } : {}),
            };
        }
        let leadingIdx = 0;
        const leadingParts = [];
        while (leadingIdx < calls.length && hitByIdx.has(leadingIdx)) {
            const h = hitByIdx.get(leadingIdx);
            leadingParts.push(h.part);
            await notifyCacheHit(h, round);
            leadingIdx += 1;
        }
        const tailCalls = calls.slice(leadingIdx);
        const tailAllCacheable = tailCalls.every((raw, offset) => {
            if (isFirstResumed && forceDecision && leadingIdx + offset === 0)
                return false;
            const fc = raw?.fc ? raw.fc : raw;
            return classifyToolCachePolicy(String(fc?.name || '').trim(), asUnknownRecord(fc?.args) || {}).cacheable;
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
        const tailOffset = innerParts.length >= prefixLen + missingCalls.length
            ? prefixLen
            : innerParts.length === missingCalls.length
                ? 0
                : prefixLen;
        const executedTailParts = innerParts.slice(tailOffset);
        const finalTailPartsByIdx = new Map();
        for (let m = 0; m < missingCalls.length; m++) {
            const absIdx = missingOrigIndices[m];
            const part = executedTailParts[m];
            if (part)
                finalTailPartsByIdx.set(absIdx, part);
            const rawEntry = missingCalls[m];
            const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
            const toolName = String(fc?.name || '').trim();
            const args = asUnknownRecord(fc?.args) || {};
            const resultObj = part?.functionResponse?.response?.result;
            const policy = classifyToolCachePolicy(toolName, args);
            if (policy.cacheable) {
                if (!hasCapabilityVarHandleInArgs(args) && isCacheableToolResultObject(resultObj)) {
                    speculativeCache.set(cleanWs, toolName, args, { toolResult: resultObj });
                    schedulePrefetches(toolName, args, resultObj, round);
                }
            }
            else if (isCacheableToolResultObject(resultObj)) {
                speculativeCache.invalidateWorkspaceNamespace(cleanWs, toolName);
            }
        }
        if (tailAllCacheable) {
            for (let offset = 0; offset < tailCalls.length; offset++) {
                const absIdx = leadingIdx + offset;
                if (hitByIdx.has(absIdx) && !finalTailPartsByIdx.has(absIdx)) {
                    const h = hitByIdx.get(absIdx);
                    finalTailPartsByIdx.set(absIdx, h.part);
                    await notifyCacheHit(h, round);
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
export const FOCUS_TRIGGER_TOOL_RE = /^(?:vm_|code_|wasm_|search_kb|grep_kb|read_pack|read_topic_mastery|get_weak|ws_|mcp__)/i;
export function normalizeHarnessInputTurns(contents = []) {
    if (isPersistentSequence(contents) || isTransientSequence(contents)) {
        return contents;
    }
    if (!Array.isArray(contents))
        return [];
    return contents.map(c => {
        const turn = c && typeof c === "object" ? c : {};
        return {
            role: String(turn.role || "user"),
            parts: Array.isArray(turn.parts) ? turn.parts : [],
        };
    });
}
export function mergeHarnessToolDeclarations({ decls = [], enableFocusTools = true, enableDtocTools = true, hasFocusState = false, hasDtocEntries = false, hasFetchArtifact = false, }) {
    const base = Array.isArray(decls) ? decls : [];
    const seen = new Set(base.map(d => (typeof d?.name === 'string' ? d.name.trim() : '')).filter(Boolean));
    const additions = [];
    if (enableFocusTools !== false && (base.length > 0 || enableFocusTools === "always")) {
        const explicitFocusOn = enableFocusTools === true || enableFocusTools === "always";
        const hasCodingOrResearchTool = base.some(d => FOCUS_TRIGGER_TOOL_RE.test(String(d?.name || "")));
        if (explicitFocusOn || hasFocusState || hasCodingOrResearchTool) {
            for (const fd of [START_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, CHECKPOINT_FOCUS_DECLARATION]) {
                if (!seen.has(fd.name)) {
                    seen.add(fd.name);
                    additions.push(fd);
                }
            }
        }
    }
    if (enableDtocTools !== false) {
        const explicitDtocOn = enableDtocTools === true || enableDtocTools === "always";
        if (explicitDtocOn || hasDtocEntries || seen.has("read_run_artifact") || hasFetchArtifact) {
            if (!seen.has(RESTORE_TOOL_OUTPUT_DECLARATION.name)) {
                seen.add(RESTORE_TOOL_OUTPUT_DECLARATION.name);
                additions.push(RESTORE_TOOL_OUTPUT_DECLARATION);
            }
        }
    }
    return additions.length ? [...base, ...additions] : base;
}
function estimateBoundedJsonChars(value, maxChars = 65_536, depth = 0) {
    if (value === null || value === undefined)
        return 4;
    if (typeof value === 'string')
        return Math.min(maxChars, value.length + 2);
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value).length;
    if (depth >= 8)
        return 64;
    let total = 2;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length && total < maxChars; i++) {
            total += estimateBoundedJsonChars(value[i], maxChars - total, depth + 1) + (i > 0 ? 1 : 0);
        }
        return Math.min(maxChars, total);
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        for (let i = 0; i < entries.length && total < maxChars; i++) {
            const [k, v] = entries[i];
            total += k.length + 3 + estimateBoundedJsonChars(v, maxChars - total, depth + 1) + (i > 0 ? 1 : 0);
        }
        return Math.min(maxChars, total);
    }
    return 16;
}
export function estimateHarnessPromptChars(systemInstruction = "", arr = []) {
    let total = String(systemInstruction || "").length;
    if (Array.isArray(arr)) {
        for (const turn of arr) {
            const parts = turn?.parts;
            for (const p of parts || []) {
                if (typeof p?.text === "string")
                    total += p.text.length;
                else if (p?.functionResponse)
                    total += Math.max(40, estimateBoundedJsonChars(p.functionResponse, 128_000));
            }
        }
    }
    return total;
}
export function buildManagedLoopStepMeta({ targetStep, primaryModel, requestedLevel, decision = null, extraPlan = null, }) {
    const levelForModel = resolveThinkingLevelForModel(requestedLevel, targetStep.model);
    return {
        model: targetStep.model,
        fallbackFrom: targetStep.model !== primaryModel ? primaryModel : "",
        thinkingLevel: levelForModel,
        requestedThinkingLevel: requestedLevel,
        ...(decision
            ? {
                proactiveRouted: Boolean(decision.switchedFromPrimary),
                routingReason: decision.decisionReason || "",
                routingHardness: decision.hardnessScore,
                routingQuotaPressure: decision.quotaPressure,
                routingDualLambda: decision.effectiveDual,
            }
            : {}),
        ...(extraPlan?.stepRole
            ? {
                stepRole: extraPlan.stepRole,
                stepRoleReason: extraPlan.stepRoleInfo?.reason || "",
                cscrMargin: extraPlan.cscrDecision?.margin ?? null,
            }
            : {}),
    };
}
//# sourceMappingURL=harness-wrappers.js.map