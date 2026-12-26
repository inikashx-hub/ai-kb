/**
 * Batch Execution Wrappers (Self-Healing Micro-Loops + Asteria Speculative Cache)
 * and shared helper utilities for Managed Agent Harness.
 */
import { RESTORE_TOOL_OUTPUT_DECLARATION, } from "./agent-loop.js";
import { CHECKPOINT_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, START_FOCUS_DECLARATION, } from "./focus-compression.js";
import { annotateCachedToolResult, classifyToolCachePolicy, planSpeculativePrefetchFollowups, } from "./speculative-tool-cache.js";
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, estimateDiagnosticTokens, isToolFailureResult, repairToolArgumentsFromSchema, } from "./self-healing.js";
import { isPersistentSequence, isTransientSequence } from "../data/transient-seq.js";
import { resolveThinkingLevelForModel } from "./gemini-cascade.js";
import { logSwallowed } from '../error-log.js';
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
function inferDefaultToolAccessLevel(toolName = '') {
    const n = String(toolName || '').trim();
    if (!n)
        return 'read';
    if (n === 'vm_write_file' ||
        n === 'vm_edit_file' ||
        n === 'vm_exec' ||
        n === 'web_interactive_step' ||
        n === 'code_exec' ||
        n === 'code_session_start' ||
        n === 'code_apply_patch' ||
        n === 'code_rollback' ||
        n === 'code_git_pr' ||
        /^ws_.*_(?:create|send|write|upsert|save|delete|update|remove|sync|append|insert|post|schedule|modify|edit|assign|clear|revoke)(?:_|$)/i.test(n) ||
        /^mcp__.*__(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|save|modify|edit|assign|clear|revoke)/i.test(n) ||
        /_(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|save|modify|edit)(?:_|$)/i.test(n)) {
        return 'write';
    }
    return 'read';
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
    catch (_err) {
        logSwallowed('harness-wrappers:L91', _err);
        return false;
    }
}
export function wrapExecuteCallBatchWithSelfHealing({ executeCallBatch, controller = null, toolDeclarations = [], resolveToolDeclarations = null, resolveToolAccessLevel = null, refreshDriftedSchemaFn = null, repairArgsWithModelFn = null, isAborted = () => false, sleepFn = null, onSelfHealingEvent = null, onSchemaDriftDetected = null, }) {
    if (typeof executeCallBatch !== 'function') {
        return executeCallBatch;
    }
    const activeController = controller || createSelfHealingController();
    const waitMs = async (ms) => {
        const bounded = Math.max(0, Math.min(2000, Math.round(Number(ms) || 0)));
        if (bounded <= 0 || isAborted())
            return;
        if (typeof sleepFn === 'function') {
            await sleepFn(bounded);
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, bounded));
    };
    const resolveDeclMap = async (round = 0) => {
        let rawList = toolDeclarations;
        if (typeof resolveToolDeclarations === 'function') {
            try {
                const dyn = await resolveToolDeclarations({ round });
                if (Array.isArray(dyn) && dyn.length > 0) {
                    rawList = dyn;
                }
            }
            catch (_err) {
                // Fall back to static declarations
                logSwallowed('harness-wrappers:L143', _err);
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
        if (!resultObj || typeof resultObj !== 'object' || Array.isArray(resultObj)) {
            return resultObj;
        }
        return {
            ...resultObj,
            ...(compactErrOverride && typeof resultObj.error === 'string' && resultObj.error.length > 320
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
        const round = Number(batchParams?.round || 0);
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
        for (let i = 0; i < calls.length; i++) {
            if (isAborted())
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
            if (!declMap) {
                declMap = await resolveDeclMap(round);
            }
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
            let activeSchema = declMap.get(toolName)?.parameters || declMap.get(toolName) || null;
            const accessLevel = typeof resolveToolAccessLevel === 'function'
                ? (resolveToolAccessLevel(toolName, fc, rawEntry) === 'write' ? 'write' : 'read')
                : inferDefaultToolAccessLevel(toolName);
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
            const detectEvent = {
                state: diagnostic.category === 'security_blocked' ? 'blocked' : 'detect',
                toolName,
                connectorId,
                category: diagnostic.category,
                round,
                callKey,
                compactError: diagnostic.compactError,
            };
            extraTraces.push({ kind: 'self_healing', ...detectEvent });
            try {
                await onSelfHealingEvent?.(detectEvent);
            }
            catch (_err) {
                logSwallowed('harness-wrappers:L260', _err);
            }
            if (diagnostic.category === 'security_blocked' || !diagnostic.healable) {
                activeController.recordExhausted({
                    toolName,
                    callKey,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    reason: diagnostic.reason,
                });
                const terminalState = diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted';
                const env = buildSchemaFirstDiagnosticEnvelope({
                    toolName,
                    args: currentArgs,
                    schema: activeSchema,
                    diagnostic,
                    attempts: 0,
                    state: terminalState,
                    budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
                    connectorId,
                });
                responseParts[partIdx] = {
                    ...part,
                    functionResponse: {
                        ...part.functionResponse,
                        response: {
                            ...part.functionResponse.response,
                            result: cloneWithEnvelope(resultObj, env),
                        },
                    },
                };
                const termEvt = {
                    state: terminalState,
                    toolName,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    callKey,
                    reason: diagnostic.reason,
                    diagnostic: env,
                };
                extraTraces.push({ kind: 'self_healing', ...termEvt });
                try {
                    await onSelfHealingEvent?.(termEvt);
                }
                catch (_err) {
                    logSwallowed('harness-wrappers:L305', _err);
                }
                continue;
            }
            let attemptsUsed = 0;
            let lastRepairResult = null;
            let healedSuccessfully = false;
            while (!isAborted()) {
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
                    activeController.recordExhausted({
                        toolName,
                        callKey,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        reason: gate.reason,
                    });
                    const env = buildSchemaFirstDiagnosticEnvelope({
                        toolName,
                        args: currentArgs,
                        schema: activeSchema,
                        diagnostic,
                        repairResult: lastRepairResult,
                        attempts: attemptsUsed,
                        state: gate.state,
                        budgetRemainingTokens: gate.budgetRemainingTokens,
                        connectorId,
                    });
                    responseParts[partIdx] = {
                        ...responseParts[partIdx],
                        functionResponse: {
                            ...responseParts[partIdx].functionResponse,
                            response: {
                                ...responseParts[partIdx].functionResponse.response,
                                result: cloneWithEnvelope(resultObj, env, diagnostic.compactError),
                            },
                        },
                    };
                    const exhaustEvt = {
                        state: gate.state,
                        toolName,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        callKey,
                        attempts: attemptsUsed,
                        reason: gate.reason,
                        diagnostic: env,
                    };
                    extraTraces.push({ kind: 'self_healing', ...exhaustEvt });
                    try {
                        await onSelfHealingEvent?.(exhaustEvt);
                    }
                    catch (_err) {
                        logSwallowed('harness-wrappers:L371', _err);
                    }
                    break;
                }
                let nextArgs = currentArgs && typeof currentArgs === 'object' && !Array.isArray(currentArgs)
                    ? { ...currentArgs }
                    : currentArgs;
                let repairChanges = [];
                let schemaRefreshed = false;
                let modelTokensUsed = 0;
                if (diagnostic.category === 'schema_drift') {
                    try {
                        await onSchemaDriftDetected?.({
                            toolName,
                            connectorId,
                            diagnostic,
                            round,
                            callKey,
                        });
                    }
                    catch (_err) {
                        logSwallowed('harness-wrappers:L392', _err);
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
                        catch (_err) {
                            logSwallowed('harness-wrappers:L407', _err);
                        }
                    }
                    lastRepairResult = repairToolArgumentsFromSchema({
                        toolName,
                        args: currentArgs,
                        schema: activeSchema,
                        diagnostic,
                        allowStripUnknown: true,
                    });
                    if (lastRepairResult.argsChanged) {
                        nextArgs = lastRepairResult.args;
                        repairChanges.push(...lastRepairResult.changes);
                    }
                    else if (typeof repairArgsWithModelFn === 'function') {
                        try {
                            const modRep = await repairArgsWithModelFn({
                                toolName,
                                args: currentArgs,
                                schema: activeSchema,
                                diagnostic,
                                remainingTokens: Math.max(0, gate.budgetRemainingTokens - estToks),
                            });
                            if (modRep?.args && typeof modRep.args === 'object' && !stableJsonEqual(modRep.args, currentArgs)) {
                                nextArgs = modRep.args;
                                modelTokensUsed = Math.max(0, Math.round(Number(modRep.tokensUsed) || 0));
                                repairChanges.push('model_schema_drift_repair');
                            }
                        }
                        catch (_err) {
                            logSwallowed('harness-wrappers:L434', _err);
                        }
                    }
                    if (!schemaRefreshed && stableJsonEqual(nextArgs, currentArgs)) {
                        activeController.recordExhausted({
                            toolName,
                            callKey,
                            connectorId,
                            category: diagnostic.category,
                            round,
                            reason: 'no_repairable_drift_changes',
                        });
                        const env = buildSchemaFirstDiagnosticEnvelope({
                            toolName,
                            args: currentArgs,
                            schema: activeSchema,
                            diagnostic,
                            repairResult: lastRepairResult,
                            attempts: attemptsUsed,
                            state: 'exhausted',
                            budgetRemainingTokens: gate.budgetRemainingTokens,
                            connectorId,
                        });
                        responseParts[partIdx] = {
                            ...responseParts[partIdx],
                            functionResponse: {
                                ...responseParts[partIdx].functionResponse,
                                response: {
                                    ...responseParts[partIdx].functionResponse.response,
                                    result: cloneWithEnvelope(resultObj, env, diagnostic.compactError),
                                },
                            },
                        };
                        const driftExhaustEvt = {
                            state: 'exhausted',
                            toolName,
                            connectorId,
                            category: diagnostic.category,
                            round,
                            callKey,
                            reason: 'no_repairable_drift_changes',
                            diagnostic: env,
                        };
                        extraTraces.push({ kind: 'self_healing', ...driftExhaustEvt });
                        try {
                            await onSelfHealingEvent?.(driftExhaustEvt);
                        }
                        catch (_err) {
                            logSwallowed('harness-wrappers:L480', _err);
                        }
                        break;
                    }
                }
                else if (diagnostic.category === 'malformed_args') {
                    lastRepairResult = repairToolArgumentsFromSchema({
                        toolName,
                        args: currentArgs,
                        schema: activeSchema,
                        diagnostic,
                        allowStripUnknown: Boolean(activeSchema?.additionalProperties === false),
                    });
                    if (lastRepairResult.argsChanged) {
                        nextArgs = lastRepairResult.args;
                        repairChanges.push(...lastRepairResult.changes);
                    }
                    else if (typeof repairArgsWithModelFn === 'function') {
                        try {
                            const modRep = await repairArgsWithModelFn({
                                toolName,
                                args: currentArgs,
                                schema: activeSchema,
                                diagnostic,
                                remainingTokens: Math.max(0, gate.budgetRemainingTokens - estToks),
                            });
                            if (modRep?.args && typeof modRep.args === 'object' && !stableJsonEqual(modRep.args, currentArgs)) {
                                nextArgs = modRep.args;
                                modelTokensUsed = Math.max(0, Math.round(Number(modRep.tokensUsed) || 0));
                                repairChanges.push('model_arg_repair');
                            }
                        }
                        catch (_err) {
                            logSwallowed('harness-wrappers:L508', _err);
                        }
                    }
                    if (stableJsonEqual(nextArgs, currentArgs)) {
                        activeController.recordExhausted({
                            toolName,
                            callKey,
                            connectorId,
                            category: diagnostic.category,
                            round,
                            reason: 'unrepairable_missing_or_invalid_args',
                        });
                        const env = buildSchemaFirstDiagnosticEnvelope({
                            toolName,
                            args: currentArgs,
                            schema: activeSchema,
                            diagnostic,
                            repairResult: lastRepairResult,
                            attempts: attemptsUsed,
                            state: 'exhausted',
                            budgetRemainingTokens: gate.budgetRemainingTokens,
                            connectorId,
                        });
                        responseParts[partIdx] = {
                            ...responseParts[partIdx],
                            functionResponse: {
                                ...responseParts[partIdx].functionResponse,
                                response: {
                                    ...responseParts[partIdx].functionResponse.response,
                                    result: cloneWithEnvelope(resultObj, env, diagnostic.compactError),
                                },
                            },
                        };
                        const unrepEvt = {
                            state: 'exhausted',
                            toolName,
                            connectorId,
                            category: diagnostic.category,
                            round,
                            callKey,
                            reason: 'unrepairable_missing_or_invalid_args',
                            diagnostic: env,
                        };
                        extraTraces.push({ kind: 'self_healing', ...unrepEvt });
                        try {
                            await onSelfHealingEvent?.(unrepEvt);
                        }
                        catch (_err) {
                            logSwallowed('harness-wrappers:L554', _err);
                        }
                        break;
                    }
                }
                else {
                    // transient_timeout or rate_limit (already guarded for read-only)
                    repairChanges.push(`bounded_backoff_retry:${gate.delayMs}ms`);
                    await waitMs(gate.delayMs);
                    if (isAborted())
                        break;
                }
                const repairEvt = {
                    state: 'repair',
                    toolName,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    callKey,
                    attempt: gate.attemptIndex,
                    repairChanges: repairChanges.slice(0, 6),
                    schemaRefreshed,
                };
                extraTraces.push({ kind: 'self_healing', ...repairEvt });
                try {
                    await onSelfHealingEvent?.(repairEvt);
                }
                catch (_err) {
                    logSwallowed('harness-wrappers:L578', _err);
                }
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
                    verifyOut = {
                        paused: false,
                        responseParts: [
                            {
                                functionResponse: {
                                    ...(fc?.id ? { id: fc.id } : {}),
                                    name: toolName,
                                    response: { result: { error: String(verifyErr?.message || 'Retry failed') } },
                                },
                            },
                        ],
                    };
                }
                if (verifyOut?.paused) {
                    return verifyOut;
                }
                attemptsUsed += 1;
                const verifyPart = Array.isArray(verifyOut?.responseParts) ? verifyOut.responseParts[0] : null;
                const verifyResult = verifyPart?.functionResponse?.response?.result;
                const verifiedOk = Boolean(verifyPart) && !isToolFailureResult(verifyResult);
                const burnedTokens = estToks + modelTokensUsed;
                activeController.recordHealAttempt({
                    toolName,
                    callKey,
                    connectorId,
                    category: diagnostic.category,
                    round,
                    repairChanges,
                    tokensUsed: burnedTokens,
                    schemaRefreshed,
                    verifiedOk,
                });
                if (verifiedOk) {
                    healedSuccessfully = true;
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
                    responseParts[partIdx] = {
                        ...verifyPart,
                        functionResponse: {
                            ...verifyPart.functionResponse,
                            response: {
                                ...verifyPart.functionResponse.response,
                                result: annotatedVerifyResult,
                            },
                        },
                    };
                    const healedEvt = {
                        state: 'healed',
                        toolName,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        callKey,
                        attempts: attemptsUsed,
                        repairChanges: repairChanges.slice(0, 6),
                        replanningAvoided: true,
                    };
                    extraTraces.push({ kind: 'self_healing', ...healedEvt });
                    try {
                        await onSelfHealingEvent?.(healedEvt);
                    }
                    catch (_err) {
                        logSwallowed('harness-wrappers:L668', _err);
                    }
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
                    activeController.recordExhausted({
                        toolName,
                        callKey,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        reason: diagnostic.reason,
                    });
                    const terminalState = diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted';
                    const env = buildSchemaFirstDiagnosticEnvelope({
                        toolName,
                        args: currentArgs,
                        schema: activeSchema,
                        diagnostic,
                        repairResult: lastRepairResult,
                        attempts: attemptsUsed,
                        state: terminalState,
                        budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
                        connectorId,
                    });
                    responseParts[partIdx] = {
                        ...responseParts[partIdx],
                        functionResponse: {
                            ...responseParts[partIdx].functionResponse,
                            response: {
                                ...responseParts[partIdx].functionResponse.response,
                                result: cloneWithEnvelope(resultObj, env, diagnostic.compactError),
                            },
                        },
                    };
                    const postTermEvt = {
                        state: terminalState,
                        toolName,
                        connectorId,
                        category: diagnostic.category,
                        round,
                        callKey,
                        attempts: attemptsUsed,
                        reason: diagnostic.reason,
                        diagnostic: env,
                    };
                    extraTraces.push({ kind: 'self_healing', ...postTermEvt });
                    try {
                        await onSelfHealingEvent?.(postTermEvt);
                    }
                    catch (_err) {
                        logSwallowed('harness-wrappers:L727', _err);
                    }
                    break;
                }
            }
            if (!healedSuccessfully && !isAborted()) {
                // Ensure diagnostic state stays consistent
                void lastRepairResult;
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
                catch (_err) {
                    logSwallowed('harness-wrappers:L792', _err);
                }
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
            const policy = classifyToolCachePolicy(toolName, args);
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
            const fcArgs = fc?.args && typeof fc.args === 'object' ? fc.args : {};
            return classifyToolCachePolicy(String(fc?.name || '').trim(), fcArgs).cacheable;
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
            const policy = classifyToolCachePolicy(toolName, args);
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
    const seen = new Set(base.map(d => d?.name).filter(Boolean));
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
        const hasArtifactReader = seen.has("read_run_artifact");
        if (explicitDtocOn || hasDtocEntries || hasArtifactReader || hasFetchArtifact) {
            if (!seen.has(RESTORE_TOOL_OUTPUT_DECLARATION.name)) {
                seen.add(RESTORE_TOOL_OUTPUT_DECLARATION.name);
                additions.push(RESTORE_TOOL_OUTPUT_DECLARATION);
            }
        }
    }
    return additions.length ? [...base, ...additions] : base;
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
                    total += 240;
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