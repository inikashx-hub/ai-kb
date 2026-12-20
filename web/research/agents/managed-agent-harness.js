/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 */
import { DEFAULT_MAX_RUN_STEPS, DEFAULT_WORKER_ALARM_DELAY_MS, clampMaxRunSteps, } from './run-state.js';
import { DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_OFFLOAD_THRESHOLD_BYTES, RESTORE_TOOL_OUTPUT_DECLARATION, createRepeatCallDetector, isDtocTool, normalizeDtocState, planWorkerSliceExecution, prepareCompactedLoopContext, resolveDtocRestoration, } from './agent-loop.js';
import { appendRopeItem, commonPrefixLength, computeRopeStats, createRopeStore, fromArrayToRope, } from '../data/hashrope.js';
import { createTransientSequence, isPersistentSequence, isTransientSequence, } from '../data/transient-seq.js';
import { createPersistentThunkPool } from '../data/persistent-thunk.js';
import { DEFAULT_FALLBACK_TEXT_MODELS, DEFAULT_PRIMARY_TEXT_MODEL, buildTextModelAttemptSequence, createCooldownTracker, extractRoutingContextVector, findNextCascadeIndex, planProactiveModelCascade, resolveThinkingLevelForModel, } from './gemini-cascade.js';
import { buildOrUpdateContextGraph, normalizeContextGraph, } from './recap-context-graph.js';
import { CHECKPOINT_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, START_FOCUS_DECLARATION, consolidateFocusPhase, isFocusMemoryTool, normalizeFocusState, startFocusPhase, } from './focus-compression.js';
import { canonicalizeToolDeclarations, computePrefixHash61, deduplicateConversationContextTurns, normalizeContextPilotIndex, trackPrefixCacheTelemetry, } from './contextpilot.js';
import { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, } from './speculative-tool-cache.js';
import { createOverlappedSyncScheduler, createTurnCheckpointElisionTracker, } from '../workspace/checkpoint-elision.js';
import { bindPlanTemplateSlotsWithCascade, createAgenticPlanCache, instantiatePlanSteps, resolvePlanStepArgs, } from './agentic-plan-cache.js';
import { SELF_HEALING_VERSION, buildSchemaFirstDiagnosticEnvelope, classifyToolFailureDiagnostic, createSelfHealingController, estimateDiagnosticTokens, isToolFailureResult, normalizeSelfHealingState, repairToolArgumentsFromSchema, } from './self-healing.js';
import { DEFAULT_OBSERVATION_KEEP_LAST_TURNS, DEFAULT_OBSERVATION_MASK_MIN_CHARS, createObservationMaskAccumulator, maskOldToolResponsesForPrompt, recordObservationMaskStats, } from './observation-masking.js';
import { accumulateUsageMetadata, detectProviderForModel, } from './provider-escalation.js';
export { annotateCachedToolResult, classifyToolCachePolicy, createSpeculativeToolCache, planSpeculativePrefetchFollowups, resolveMutationInvalidationNamespaces, createAgenticPlanCache, SELF_HEALING_VERSION, createSelfHealingController, classifyToolFailureDiagnostic, repairToolArgumentsFromSchema, buildSchemaFirstDiagnosticEnvelope, };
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
    catch {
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
            catch {
                // Fall back to static declarations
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
            catch { }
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
                catch { }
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
                    catch { }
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
                    catch { }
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
                        catch { }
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
                        catch { }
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
                        catch { }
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
                        catch { }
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
                        catch { }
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
                catch { }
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
                    catch { }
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
                    catch { }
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
export async function runManagedToolLoop({ keys = [], primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS, requestedLevel = 'HIGH', workerOffset = 0, cooldownTracker = null, contents = [], systemInstruction = '', compactionSummary = '', toolDeclarations = [], resolveToolDeclarations = null, round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, sliceRounds = 0, alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS, recentCallSignatures = [], runId = '', workspaceId = 'default', thunkPool = null, onQuotaCharge = null, pendingCall = null, remainingCalls = [], completedResponseParts = [], forceDecision = null, traceSteps = [], offloadThresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, compactionTurnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, compactionByteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, compactionRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, compactionMode = 'recap_hybrid', compactionTimeoutMs = 8000, compactionState = null, appendOnlyCompactFn = null, recapGraph = null, focusState = null, dtocState = null, dtocCompactMinBytes = DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, enableDtocTools = 'auto', fetchArtifact = null, capabilityVars = null, onDtocRestored = null, contextIndex = null, enableFocusTools = 'auto', enableContextPilot = true, runSteps = [], taskQuery = '', banditRouter = null, cscrRouter = null, enableStepRoleRouting = false, quotaSummary = null, quotaToday = null, qbatFeatures = null, resolveRoutingContext = null, threadRole = 'worker', saveArtifact = null, beforeCompact = null, summarizeHistory = null, generateRound, streamFinalAnswer = null, executeCallBatch, executePrefetchRead = null, speculativeCache = null, enableSpeculativeCache = true, manageSpeculativeCacheInBatch = true, onSpeculativeCacheHit = null, onSpeculativePrefetch = null, isAborted = () => false, onMeta = null, onModelRouted = null, onChunk = null, onModelFallback = null, onContextCompacted = null, onFocusConsolidated = null, onRoundCheckpoint = null, onSlicePause = null, onLoopGuardStop = null, resolveWorkspaceStateEpoch = null, onWorkspaceDeltaSync = null, syncScheduler = null, enableCheckpointElision = true, estimatedSnapshotBytes = 64 * 1024, sleepFn = null, planCache = null, enablePlanCache = true, routineId = '', domainPackId = '', topicScope = '', allowedConnectors = [], memoryTainted = false, bindPlanSlots = null, onPlanCacheHit = null, onPlanTemplateExtracted = null, enableSelfHealing = true, selfHealingState = null, selfHealingController = null, maxHealAttemptsPerCall = undefined, maxHealAttemptsPerRun = undefined, maxRepairTokenBudget = undefined, repairBackoffMs = undefined, resolveToolAccessLevel = null, refreshDriftedToolSchema = null, repairToolArgsWithModel = null, onSelfHealingEvent = null, onSchemaDriftDetected = null, enableObservationMasking = true, observationKeepLastTurns = DEFAULT_OBSERVATION_KEEP_LAST_TURNS, observationMaskMinChars = DEFAULT_OBSERVATION_MASK_MIN_CHARS, currentWorktreeEpoch = null, fileEpochs = null, onObservationMasked = null, escalationAdapter = null, onModelEscalated = null, codingTurnRouter = null, onCodingTurnRouted = null, } = {}) {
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
    const WRITE_FILE_EPOCH_TOOLS = new Set([
        'code_write_file',
        'code_edit_file',
        'code_apply_patch',
        'code_rollback',
        'code_prune_residue',
        'code_ultracode_scale',
    ]);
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
    let activeDtocState = normalizeDtocState(dtocState);
    let activeContextIndex = normalizeContextPilotIndex(contextIndex);
    let activeCompactionState = compactionState && typeof compactionState === 'object' ? compactionState : null;
    let lastAppendOnlyCacheMetrics = null;
    const useAppendOnlyCompaction = String(compactionMode || '').trim().toLowerCase() === 'append_only_watermark' &&
        typeof appendOnlyCompactFn === 'function';
    const rawAppendOnlyContents = useAppendOnlyCompaction ? contentsSeq.toArray().slice() : [];
    let rawAppendOnlyRollbackLen = null;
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
        catch {
            return null;
        }
    };
    const FOCUS_TRIGGER_TOOL_RE = /^(?:vm_|code_|wasm_|search_kb|grep_kb|read_pack|read_topic_mastery|get_weak_radar|web_browse|web_interactive|ws_)/i;
    const mergeFocusDeclarations = (decls = []) => {
        const base = Array.isArray(decls) ? decls : [];
        const seen = new Set(base.map(d => d?.name).filter(Boolean));
        const additions = [];
        if (enableFocusTools !== false && (base.length > 0 || enableFocusTools === 'always')) {
            const explicitFocusOn = enableFocusTools === true || enableFocusTools === 'always';
            const hasFocusState = Boolean(activeFocusState.activePhase || activeFocusState.knowledgeBlocks.length > 0);
            const hasCodingOrResearchTool = base.some(d => FOCUS_TRIGGER_TOOL_RE.test(String(d?.name || '')));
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
            const explicitDtocOn = enableDtocTools === true || enableDtocTools === 'always';
            const hasDtocEntries = activeDtocState.order.length > 0;
            const hasArtifactReader = seen.has('read_run_artifact');
            if (explicitDtocOn || hasDtocEntries || hasArtifactReader || typeof fetchArtifact === 'function') {
                if (!seen.has(RESTORE_TOOL_OUTPUT_DECLARATION.name)) {
                    seen.add(RESTORE_TOOL_OUTPUT_DECLARATION.name);
                    additions.push(RESTORE_TOOL_OUTPUT_DECLARATION);
                }
            }
        }
        return additions.length ? [...base, ...additions] : base;
    };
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
                catch { }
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
            catch { }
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
            return {
                completed: true,
                pausedForApproval: Boolean(batchRes.pausedForApproval),
                pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                approval: batchRes.approval || null,
                round: currentRound,
                meta: lastMeta,
                compactionSummary: activeSummary,
                focusState: activeFocusState,
                dtocState: activeDtocState,
                dtocStats: activeDtocState.stats,
                contentsSnapshot: preResumeSnap,
                transientStats: preResumeSnap.getStats(),
                speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                checkpointElisionStats,
                ...getSelfHealingSnapshot(),
            };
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
                    meta: lastMeta,
                    ...(resumeElisionDecision ? { checkpointElision: resumeElisionDecision } : {}),
                    checkpointElisionStats,
                    ...getSelfHealingSnapshot(),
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
                        dtocState: activeDtocState,
                        dtocStats: activeDtocState.stats,
                        contextIndex: activeContextIndex,
                        contextPilotStats: activeContextIndex.stats,
                        contentsSnapshot: checkpointSnap,
                        traceStepsSnapshot: traceSnap,
                        transientStats,
                        thunkStats: activeThunkPool.getStats(),
                        checkpointElisionStats,
                        ...getSelfHealingSnapshot(),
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
                taskQuery) {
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
                        if (inst.ok && inst.calls.length > 0) {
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
                                apcStepFailedReason = String(apcErr?.message || 'apc_step_threw');
                            }
                            if (apcPausedRes?.paused) {
                                const checkpointElisionStats = await finalizeCheckpointElision();
                                const pausedSnap = contentsSeq.freeze();
                                return {
                                    completed: true,
                                    pausedForApproval: Boolean(apcPausedRes.pausedForApproval),
                                    pausedForTakeover: Boolean(apcPausedRes.pausedForTakeover),
                                    approval: apcPausedRes.approval || null,
                                    round: currentRound,
                                    meta: { ...stepMeta, apcHit: true, planTemplateId: tpl.id },
                                    compactionSummary: activeSummary,
                                    recapGraph: activeRecapGraph,
                                    focusState: activeFocusState,
                                    contextIndex: activeContextIndex,
                                    contentsSnapshot: pausedSnap,
                                    transientStats: pausedSnap.getStats(),
                                    speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                                    checkpointElisionStats,
                                    ...getSelfHealingSnapshot(),
                                    apcStats: planCache.getStats?.() || null,
                                    apcResult: {
                                        hit: true,
                                        templateId: tpl.id,
                                        binderModel: bindOut.model,
                                        binderSource: bindOut.source,
                                        stepCount: concreteExecutedCalls.length,
                                    },
                                };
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
                let roundEscalationAttempt = null;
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
                        roundEscalationAttempt = escEval.target;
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
                    else if (escalationState.activeTarget) {
                        roundEscalationAttempt = escalationState.activeTarget;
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
                void roundEscalationAttempt;
                activeCallStartMs = Date.now();
                const gen = await generateRound({
                    step: effectiveRoundStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: roundObsMask ? roundObsMask.contents : activeContentsArr,
                    systemInstruction,
                    toolDeclarations: activeToolDecls,
                    round: r,
                });
                accumulateUsageMetadata(escalationState.usage, gen?.usageMetadata);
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
                            ...getSelfHealingSnapshot(),
                        };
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
                            dtocState: activeDtocState,
                            dtocStats: activeDtocState.stats,
                            contextIndex: activeContextIndex,
                            contextPilotStats: activeContextIndex.stats,
                            contentsSnapshot: pausedSnap,
                            transientStats: pausedSnap.getStats(),
                            speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                            checkpointElisionStats,
                            ...getSelfHealingSnapshot(),
                        };
                    }
                    const workerResponseParts = Array.isArray(batchRes?.responseParts) ? [...batchRes.responseParts] : [];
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
                            if (wOk && WRITE_FILE_EPOCH_TOOLS.has(tName)) {
                                const rawEpoch = wResult?.worktreeEpoch ?? wRespObj?.worktreeEpoch;
                                const parsedEpoch = typeof rawEpoch === 'number' && Number.isFinite(rawEpoch) && rawEpoch >= 0
                                    ? Math.floor(rawEpoch)
                                    : (typeof rawEpoch === 'string' && /^\d+$/.test(rawEpoch.trim()) ? Math.floor(Number(rawEpoch.trim())) : null);
                                if (parsedEpoch !== null) {
                                    const candidatePaths = [];
                                    const pushPath = (rawP) => {
                                        if (typeof rawP !== 'string')
                                            return;
                                        const clean = rawP.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
                                        if (clean && !candidatePaths.includes(clean))
                                            candidatePaths.push(clean);
                                    };
                                    pushPath(wResult?.path ?? wResult?.filePath ?? wResult?.targetPath);
                                    pushPath(tArgs?.path ?? tArgs?.filePath ?? tArgs?.targetPath);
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
                        dtocState: activeDtocState,
                        contextIndex: activeContextIndex,
                        compactionSummary: activeSummary,
                        compactionState: activeCompactionState,
                        ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}),
                        recentCallSignatures: repeatDetector.getHistory(),
                        toolCount: calls.length,
                        thunkStats: activeThunkPool.getStats(),
                        meta: stepMeta,
                        ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                        ...getSelfHealingSnapshot(),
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
                                dtocState: activeDtocState,
                                contextIndex: activeContextIndex,
                                thunkStats: activeThunkPool.getStats(),
                                compactionSummary: activeSummary,
                                recentCallSignatures: repeatDetector.getHistory(),
                                meta: stepMeta,
                                ...(elisionDecision ? { checkpointElision: elisionDecision } : {}),
                                checkpointElisionStats,
                                ...getSelfHealingSnapshot(),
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
                                    dtocState: activeDtocState,
                                    dtocStats: activeDtocState.stats,
                                    contextIndex: activeContextIndex,
                                    contextPilotStats: activeContextIndex.stats,
                                    contentsSnapshot: checkpointSnap,
                                    traceStepsSnapshot: traceSnap,
                                    transientStats,
                                    thunkStats: activeThunkPool.getStats(),
                                    checkpointElisionStats,
                                    ...getSelfHealingSnapshot(),
                                };
                            }
                        }
                    }
                    continue;
                }
                if (answerText) {
                    tracker.markSuccess(activeStep.idx);
                    recordEscalationFeedbackOnce(true, r + 1);
                    streamedAnswerStarted = true;
                    onChunk?.(answerText);
                    refreshRecapGraph();
                    const extractedApc = await extractAndRecordPlanTemplate({ modelUsed: stepMeta.model, finalSuccess: true });
                    const checkpointElisionStats = await finalizeCheckpointElision();
                    const finalSnap = contentsSeq.freeze();
                    return {
                        completed: true,
                        pausedForApproval: false,
                        pausedForTakeover: false,
                        round: r,
                        text: answerText,
                        meta: {
                            ...stepMeta,
                            ...(apcRunResult?.hit ? { apcHit: true, planTemplateId: apcRunResult.templateId, apcBinderModel: apcRunResult.binderModel } : {}),
                        },
                        compactionSummary: activeSummary,
                        compactionState: activeCompactionState,
                        ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}),
                        recapGraph: activeRecapGraph,
                        focusState: activeFocusState,
                        dtocState: activeDtocState,
                        dtocStats: activeDtocState.stats,
                        contextIndex: activeContextIndex,
                        contextPilotStats: activeContextIndex.stats,
                        contentsSnapshot: finalSnap,
                        transientStats: finalSnap.getStats(),
                        thunkStats: activeThunkPool.getStats(),
                        speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                        checkpointElisionStats,
                        ...getSelfHealingSnapshot(),
                        apcStats: planCache?.getStats?.() || null,
                        apcResult: apcRunResult || (extractedApc?.template ? { hit: false, extractedTemplateId: extractedApc.template.id } : null),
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
                streamedText = await streamFinalAnswer({
                    step: effectiveSynthStep,
                    attemptIdx: pos,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    contents: synthObsMask ? synthObsMask.contents : streamArr,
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
            recordEscalationFeedbackOnce(true, currentRound);
            refreshRecapGraph();
            const extractedApc = await extractAndRecordPlanTemplate({ modelUsed: stepMeta.model, finalSuccess: true });
            const checkpointElisionStats = await finalizeCheckpointElision();
            const finalSnap = contentsSeq.freeze();
            return {
                completed: true,
                pausedForApproval: false,
                pausedForTakeover: false,
                round: currentRound,
                text: String(streamedText || ''),
                meta: {
                    ...stepMeta,
                    ...(apcRunResult?.hit ? { apcHit: true, planTemplateId: apcRunResult.templateId, apcBinderModel: apcRunResult.binderModel } : {}),
                },
                compactionSummary: activeSummary,
                compactionState: activeCompactionState,
                ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}),
                recapGraph: activeRecapGraph,
                focusState: activeFocusState,
                dtocState: activeDtocState,
                dtocStats: activeDtocState.stats,
                contextIndex: activeContextIndex,
                contextPilotStats: activeContextIndex.stats,
                contentsSnapshot: finalSnap,
                transientStats: finalSnap.getStats(),
                thunkStats: activeThunkPool.getStats(),
                speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
                checkpointElisionStats,
                observationMaskStats: { ...observationMaskAcc },
                ...getSelfHealingSnapshot(),
                apcStats: planCache?.getStats?.() || null,
                apcResult: apcRunResult || (extractedApc?.template ? { hit: false, extractedTemplateId: extractedApc.template.id } : null),
            };
        }
        catch (err) {
            if (roundRollbackSnap) {
                contentsSeq = roundRollbackSnap.thaw();
                roundRollbackSnap = null;
            }
            if (useAppendOnlyCompaction && rawAppendOnlyRollbackLen !== null) {
                rawAppendOnlyContents.length = rawAppendOnlyRollbackLen;
                rawAppendOnlyRollbackLen = null;
            }
            lastErr = err;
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
                    reason: `escalation_fallback:${String(err?.message || 'provider_error').slice(0, 160)}`,
                });
                continue;
            }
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
        compactionState: activeCompactionState,
        ...(lastAppendOnlyCacheMetrics ? { cacheMetrics: lastAppendOnlyCacheMetrics } : {}),
        focusState: activeFocusState,
        dtocState: activeDtocState,
        dtocStats: activeDtocState.stats,
        contextIndex: activeContextIndex,
        contextPilotStats: activeContextIndex.stats,
        speculativeCacheStats: activeSpeculativeCache?.getStats?.() || null,
        checkpointElisionStats,
        observationMaskStats: { ...observationMaskAcc },
        ...getSelfHealingSnapshot(),
        apcStats: planCache?.getStats?.() || null,
    };
}
//# sourceMappingURL=managed-agent-harness.js.map