// Restored from compiled artifact: dist/server/services/chat-loop-tool-call.js
import { executeServerKbTool, } from '../../../server-kb-tools.mjs';
import { isValidAgentRunId, } from '../../../server-runs.mjs';
import { normalizeWorkspaceId, } from '../../../server-sandbox.mjs';
import { ChromiumUnavailableError, runWebBrowseExtract, runWebInteractiveStep, } from '../../../server-browser.mjs';
import { DEFAULT_PRIMARY_TEXT_MODEL, } from '../../../server-keys.mjs';
import { makeThreadUid, } from '../../../web/lib/project-core.mjs';
import { buildOriginIsolatedSamplingPrompt, buildSamplingResultPayload, buildUnifiedBlockingCheckpointApproval, detectServerInitiatedCheckpointFromToolResult, resolveServerInitiatedCheckpointSubmission, } from '../../../web/lib/mcp-reverse-primitives-core.mjs';
import { isToolAllowedByConnectors, validateEditedToolArgs, } from '../../../web/lib/duet-core.mjs';
import { executeWorkspaceTool, isWorkspaceTool, isWorkspaceWriteTool, } from '../../../web/lib/workspace-core.mjs';
import { detectLoginOr2faWall, formatWebCitationSource, isWebCredentialTool, isWebInteractiveTool, } from '../../../web/lib/web-runner-core.mjs';
import { buildCredentialFillToolResult, } from '../../../web/lib/credential-vault-core.mjs';
import { getSandboxLanguageForTool, isSandboxTool, isVmWorkspaceTool, sanitizeSandboxResult, } from '../../../web/lib/sandbox-core.mjs';
import { formatEditPlanPromptBlock, isCodingHitlWriteCall, isCodingTool, isCodeDomainPack, isToolAllowedInPlanMode, resolveCodeInspectDispatch, } from '../../../web/lib/coding-session-core.mjs';
import { annotateCachedToolResult, classifyToolCachePolicy, planSpeculativePrefetchFollowups, } from '../../../web/lib/managed-agent-harness.mjs';
import { buildHttpFallbackApprovalRequest, } from '../../../web/lib/browser-stream-core.mjs';
import { classifySourceIfcLabel, inspectOutboundPayloadDlp, recordRunIfcEvent, } from '../../../web/lib/security-core.mjs';
import { computeArgDigestSha256Async, evaluateWorkspaceScriptAndExecGate, verifyMutatingToolCommitReceipt, } from '../../../web/lib/structural-policy-core.mjs';
import { evaluateDeterministicFinancialGuardrail, evaluateProgentToolCall, } from '../../../web/lib/progent-policy-core.mjs';
import { commitRacStepOutcome, evaluateAndRecordDdgInvocation, evaluateRacStepAuthorization, reanchorRacLineage, } from '../../../web/lib/rac-lineage-core.mjs';
import { classifyUntrustedReadSource, evaluateCapabilityDataFlow, registerCapabilityVar, resolveCapabilityHandlesInArgs, } from '../../../web/lib/capability-isolation-core.mjs';
import { getKbToolLayerHint, } from '../config/env.js';
import { raceWithAbort, } from './ai-runtime.js';
import { executeIptcProgram, } from './iptc-runner.js';
import { stripClientBypassFlags, } from './auto-mode-classifier.js';
import type { ChatLoopDeps, FinalizeMcpArgs, FinalizeMcpResult } from './chat-loop-types.js';

type ToolRecord = Record<string, unknown>;

export interface SingleToolFc {
    id?: string;
    name: string;
    args?: ToolRecord;
}

export interface SingleToolMcpEntry extends ToolRecord {
    connector: ToolRecord & { id?: string; name?: string; builtIn?: boolean; transport?: string; discoveryCache?: { pinnedTools?: Record<string, unknown> } };
    tool: ToolRecord & { name?: string; inputSchema?: { properties?: ToolRecord } };
    accessLevel?: string;
}

export interface SingleToolCallbacks {
    onToolEvent?: (evt: ToolRecord) => void;
    onSources?: (sources: unknown[]) => void;
    onSourcesAppend?: (sources: unknown[]) => void;
    [key: string]: ((...args: never[]) => unknown) | undefined;
}

interface SingleToolCitedSource extends ToolRecord {
    citeKey?: string;
}

interface SingleToolSpeculativeCache {
    invalidateWorkspaceNamespace: (wsId: string, toolName: string) => void;
    registerPrefetchPromise: (wsId: string, toolName: string, args: unknown, fn: () => Promise<unknown>) => Promise<unknown>;
    awaitOrGet: (wsId: string, toolName: string, args: unknown) => Promise<{ hit?: boolean; entry?: { speculative?: boolean; value?: ToolRecord & { capabilityVar?: unknown; addedSources?: SingleToolCitedSource[]; toolResult?: ToolRecord; summary?: string; layerLabel?: string } } } | null>;
    set: (wsId: string, toolName: string, args: unknown, value: unknown) => void;
    setSessionEpoch?: (wsId: string, sessionId: string, epoch: unknown) => void;
}

export interface SingleToolContext extends ToolRecord {
    workspaceId?: string;
    runId?: string;
    threadId?: string;
    jobId?: string;
    topicScope?: string;
    codingSessionId?: string;
    currentRound?: number;
    planMode?: boolean;
    isPrefetchExecution?: boolean;
    abortSignal?: AbortSignal | null;
    allowedConnectors?: string[];
    citedSources?: SingleToolCitedSource[];
    taintedReasons?: string[];
    capabilityVars?: ToolRecord;
    ptcState?: ToolRecord;
    ifcState?: ToolRecord;
    progentPolicy?: (ToolRecord & Parameters<typeof evaluateProgentToolCall>[0]) | ToolRecord;
    racState?: ReturnType<typeof commitRacStepOutcome> | null;
    activePack?: ToolRecord & { id?: string; workspaceSlots?: unknown };
    speculativeCache?: SingleToolSpeculativeCache | null;
    ephemeralArtifacts?: Map<string, string>;
    workspaceTokens?: ToolRecord;
    geminiKeys?: unknown;
}

export interface SingleToolDecision extends ToolRecord {
    approved?: boolean;
    approvalId?: string;
    allowHttpFallback?: boolean;
    progentAuthorized?: boolean;
    credentialAuthorized?: boolean;
    racReanchor?: boolean;
    entryId?: string;
    args?: ToolRecord & { allowHttpFallback?: unknown };
    choiceApplied?: boolean;
    selectedChoice?: unknown;
    reverseCheckpointResolved?: boolean;
    formAction?: string;
    formContent?: unknown;
    checkpointEnvelope?: ToolRecord & { taskId?: string; elicitationId?: string; envelopeId?: string; rpcId?: unknown };
    pendingToolAction?: ToolRecord & { checkpointEnvelope?: ToolRecord; previewReceipt?: ToolRecord };
    previewReceipt?: ToolRecord & { externalStateEpoch?: unknown };
    commitDigestSha256?: string;
    confirmEditedArgs?: boolean;
    sandboxResult?: unknown;
    standingRule?: ToolRecord & { label?: unknown };
}

export interface SingleToolRunResult {
    responsePart?: {
        functionResponse?: {
            id?: string;
            name?: string;
            response?: { result?: ToolRecord };
        };
    };
    reverseCheckpointNeeded?: ToolRecord;
    httpFallbackApprovalNeeded?: ToolRecord;
    pendingCallMeta?: unknown;
    takeoverPaused?: ToolRecord;
    [key: string]: unknown;
}

interface ToolExecResult extends ToolRecord {
    toolResult?: ToolRecord & {
        error?: unknown;
        denied?: unknown;
        ok?: unknown;
        varHandle?: unknown;
        authExpired?: unknown;
        slot?: string;
        slotLabel?: string;
        fileId?: string;
        citeKey?: string;
        prewarmed?: unknown;
        session?: { sessionId?: unknown; [key: string]: unknown };
        studyResourceUri?: unknown;
        studyArtifactId?: unknown;
        studyArtifactTitle?: unknown;
        [key: string]: unknown;
    };
    allSources?: SingleToolCitedSource[];
    addedSources?: SingleToolCitedSource[];
    summary?: string;
    layerLabel?: string;
    durationMs?: number;
    takeoverPaused?: ToolRecord | null;
    outputPreview?: string;
    diffPreview?: string;
    previewImage?: unknown;
}

interface CreateSingleToolCallParams {
    deps: ChatLoopDeps;
    finalizeMcpToolExecution: (args: FinalizeMcpArgs) => Promise<FinalizeMcpResult>;
    executeCacheableReadForPrefetch: (toolName: string, args: unknown, prefetchCtx: unknown, wsId: string, mcpLookup?: Map<string, SingleToolMcpEntry> | null) => Promise<unknown>;
}

interface RunSingleToolCallParams {
    fc: SingleToolFc;
    mcpLookup: Map<string, SingleToolMcpEntry>;
    toolCtx: SingleToolContext;
    callbacks: SingleToolCallbacks;
    forceMcpDecision?: SingleToolDecision | null;
    stepSeq?: number;
}

export function createRunExpressSingleToolCall({ deps, finalizeMcpToolExecution, executeCacheableReadForPrefetch, }: CreateSingleToolCallParams) {
    async function runExpressSingleToolCall({ fc, mcpLookup, toolCtx, callbacks, forceMcpDecision = null, stepSeq = 0, }: {
        fc: SingleToolFc;
        mcpLookup: Map<string, SingleToolMcpEntry>;
        toolCtx: SingleToolContext;
        callbacks: SingleToolCallbacks;
        forceMcpDecision?: SingleToolDecision | null;
        stepSeq?: number;
    }): Promise<SingleToolRunResult> {
        const callId = fc.id || makeThreadUid('tc');
        const mcpEntry = mcpLookup.get(fc.name);
        const isWsWrite = isWorkspaceWriteTool(fc.name);
        const isWebCredential = isWebCredentialTool(fc.name);
        const isWebWrite = !isWebCredential && isWebInteractiveTool(fc.name);
        const isSandbox = isSandboxTool(fc.name);
        const layerHint = mcpEntry ? `MCP · ${mcpEntry.connector.name}` : getKbToolLayerHint(fc.name);
        const t0 = Date.now();
        const localEdge = deps.getLocalEdge();
        const serverRunStore = deps.getServerRunStore();
        const serverSandbox = deps.getServerSandbox();
        const dockerSandboxAdapter = deps.getDockerSandboxAdapter();
        const browserSessionRuntime = deps.getBrowserSessionRuntime();
        const codingManager = deps.getCodingManager();
        const serverCredentialBroker = deps.getCredentialBroker();
        const wsId = normalizeWorkspaceId(toolCtx.workspaceId || 'default');
        const isMutatingVmTool = fc.name === 'vm_write_file' || fc.name === 'vm_edit_file' || fc.name === 'vm_exec';
        const isMutatingCodingTool = isCodingHitlWriteCall(fc.name, fc.args);
        const isMutatingTool = Boolean(isMutatingVmTool ||
            isWsWrite ||
            isWebWrite ||
            isWebCredential ||
            isMutatingCodingTool ||
            (mcpEntry && mcpEntry.accessLevel === 'write'));
        if (toolCtx.planMode && !isToolAllowedInPlanMode(fc.name, mcpEntry?.accessLevel, fc.args)) {
            const blockedMsg = `Plan Mode is active (read-only gate): tool "${fc.name}" is blocked until you approve the plan and exit Plan Mode (Shift+Tab).`;
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args || {},
                status: 'error',
                summary: blockedMsg.slice(0, 120),
                layerLabel: 'Plan Mode · Read-Only Gate',
                durationMs: Date.now() - t0,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: { denied: true, planModeBlocked: true, error: blockedMsg } },
                    },
                },
            };
        }
        if (forceMcpDecision?.approved &&
            forceMcpDecision?.previewReceipt) {
            const effectivePreviewArgs = forceMcpDecision.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
                ? forceMcpDecision.args
                : fc.args || {};
            const rcptCheck = await verifyMutatingToolCommitReceipt({
                receipt: forceMcpDecision.previewReceipt,
                jobId: String(toolCtx?.jobId || ''),
                runId: String(toolCtx?.runId || ''),
                approvalId: String(forceMcpDecision.approvalId || ''),
                toolName: fc.name,
                args: effectivePreviewArgs,
                submittedCommitDigest: String(forceMcpDecision.commitDigestSha256 || ''),
                allowEditedArgs: Boolean(forceMcpDecision.confirmEditedArgs === true),
            });
            if (!rcptCheck.ok) {
                const errMsg = rcptCheck.reason || 'Preview-to-commit receipt verification failed.';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: effectivePreviewArgs,
                    status: 'error',
                    summary: errMsg.slice(0, 120),
                    layerLabel: 'SecureClaw · Commit Verification Failed',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: errMsg, code: rcptCheck.code || 'receipt_verification_failed' } },
                        },
                    },
                };
            }
        }
        const effectiveCommitArgs = forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
            ? forceMcpDecision.args
            : fc.args || {};
        let mutatingArgDigestSha256 = '';
        const canUseSideEffectLedger = Boolean(isMutatingTool &&
            (!forceMcpDecision || forceMcpDecision.approved !== false) &&
            isValidAgentRunId(toolCtx?.runId) &&
            serverRunStore?.getCommittedSideEffectAsync);
        if (canUseSideEffectLedger) {
            mutatingArgDigestSha256 = await computeArgDigestSha256Async(fc.name, effectiveCommitArgs);
            const existingEffect = await serverRunStore.getCommittedSideEffectAsync(toolCtx.runId, stepSeq, mutatingArgDigestSha256);
            if (existingEffect && existingEffect.status === 'committed') {
                const cachedResult = existingEffect.result && typeof existingEffect.result === 'object'
                    ? { ...existingEffect.result, replayedFromLedger: true, stepSeq }
                    : { ok: true, result: existingEffect.result, replayedFromLedger: true, stepSeq };
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: effectiveCommitArgs,
                    status: 'done',
                    summary: `ACRFence idempotent guard: skipped replay of committed ${fc.name} (step ${stepSeq})`,
                    layerLabel: 'ACRFence · Idempotent Replay Guard',
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: cachedResult },
                        },
                    },
                };
            }
        }
        const racCheckPreExecution = (argsForCheck = fc.args || {}) => {
            if (!toolCtx?.racState || fc.name === 'ptc_exec')
                return null;
            const verdict = evaluateRacStepAuthorization(toolCtx.racState, {
                toolName: fc.name,
                rawToolName: mcpEntry?.tool?.name || fc.name,
                args: argsForCheck || {},
                connectorId: mcpEntry?.connector?.id || '',
                accessLevel: mcpEntry ? mcpEntry.accessLevel : (isMutatingTool ? 'write' : 'read'),
                builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
                untrustedExternalReads: Boolean(mcpEntry?.connector?.untrustedExternalReads || mcpEntry?.connector?.id === 'realtime-web-search'),
                transport: mcpEntry?.connector?.transport || '',
                sessionId: String(toolCtx?.threadId || ''),
                runId: String(toolCtx?.runId || ''),
                workspaceId: wsId,
                round: Number(toolCtx?.currentRound || 0),
                singleCallApproved: Boolean(forceMcpDecision?.approved),
                racReanchor: Boolean(forceMcpDecision?.racReanchor),
                isAutonomous: Boolean(toolCtx?.isAutonomous),
                taintedReasons: toolCtx?.taintedReasons || [],
            });
            if (!verdict.allowed) {
                toolCtx.racState = commitRacStepOutcome(toolCtx.racState, {
                    toolName: fc.name,
                    rawToolName: mcpEntry?.tool?.name || fc.name,
                    args: argsForCheck || {},
                    connectorId: mcpEntry?.connector?.id || '',
                    accessLevel: mcpEntry ? mcpEntry.accessLevel : (isMutatingTool ? 'write' : 'read'),
                    builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
                    untrustedExternalReads: Boolean(mcpEntry?.connector?.untrustedExternalReads || mcpEntry?.connector?.id === 'realtime-web-search'),
                    transport: mcpEntry?.connector?.transport || '',
                    round: Number(toolCtx?.currentRound || 0),
                    ok: false,
                    blocked: true,
                    violationKind: verdict.violationKind,
                    reason: verdict.reason,
                });
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: argsForCheck,
                    status: 'error',
                    summary: verdict.reason.slice(0, 120),
                    layerLabel: verdict.layerLabel || 'RAC Lineage · Drift Block',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: {
                                result: {
                                    error: verdict.reason,
                                    racBlocked: true,
                                    racViolationKind: verdict.violationKind,
                                    racRuleId: verdict.ruleId,
                                },
                            },
                        },
                    },
                };
            }
            if (toolCtx?.racState && fc.name !== 'ptc_exec') {
                const ddgPin = mcpEntry?.connector?.discoveryCache?.pinnedTools?.[mcpEntry?.tool?.name || ''] as { definitionSha256?: string; driftDetected?: boolean; oauthMismatch?: boolean } | undefined;
                const trustedSet = new Set(Array.isArray(mcpEntry?.connector?.trustedTools) ? mcpEntry.connector.trustedTools.map(String) : []);
                const ddgVerdict = evaluateAndRecordDdgInvocation(toolCtx.racState, {
                    toolName: fc.name,
                    rawToolName: mcpEntry?.tool?.name || fc.name,
                    connectorId: mcpEntry?.connector?.id || '',
                    accessLevel: mcpEntry ? mcpEntry.accessLevel : (isMutatingTool ? 'write' : 'read'),
                    args: argsForCheck || {},
                    description: String(mcpEntry?.tool?.description || ''),
                    inputSchema: mcpEntry?.tool?.inputSchema || null,
                    definitionSha256: ddgPin?.definitionSha256 || '',
                    etdiDriftDetected: Boolean(ddgPin?.driftDetected || mcpEntry?.connector?.driftDetected),
                    etdiOAuthMismatch: Boolean(ddgPin?.oauthMismatch),
                    trustedOverride: trustedSet.has(String(mcpEntry?.tool?.name || '')),
                    singleCallApproved: Boolean(forceMcpDecision?.approved),
                    racReanchor: Boolean(forceMcpDecision?.racReanchor),
                    round: Number(toolCtx?.currentRound || 0),
                });
                toolCtx.racState = ddgVerdict.state;
                if (!ddgVerdict.allowed) {
                    callbacks.onToolEvent?.({
                        id: callId,
                        name: fc.name,
                        args: argsForCheck,
                        status: 'error',
                        summary: ddgVerdict.reason.slice(0, 120),
                        layerLabel: ddgVerdict.layerLabel || 'MindGuard DDG · Poison Block',
                        durationMs: Date.now() - t0,
                        addedCiteKeys: [],
                    });
                    return {
                        responsePart: {
                            functionResponse: {
                                ...(fc.id ? { id: fc.id } : {}),
                                name: fc.name,
                                response: {
                                    result: {
                                        error: ddgVerdict.reason,
                                        ddgBlocked: true,
                                        blockedEdge: ddgVerdict.blockedEdge,
                                    },
                                },
                            },
                        },
                    };
                }
            }
            return null;
        };
        const racCommitExecuted = (okFlag: boolean, argsUsed: ToolRecord = fc.args || {}, extra: { singleCallGrant?: boolean; tainted?: boolean } = {}) => {
            if (!toolCtx?.racState || fc.name === 'ptc_exec')
                return;
            if (forceMcpDecision?.racReanchor &&
                (toolCtx.racState.nonInheritableActive ||
                    toolCtx.racState.trustZone === 'external_untrusted' ||
                    toolCtx.racState.lockedToConnectorId)) {
                toolCtx.racState = reanchorRacLineage(toolCtx.racState, {
                    approvalId: String(forceMcpDecision?.approvalId || ''),
                    authorizedBy: 'interactive_hitl',
                    reason: 'Direct HITL root re-anchor',
                    round: Number(toolCtx?.currentRound || 0),
                });
            }
            toolCtx.racState = commitRacStepOutcome(toolCtx.racState, {
                toolName: fc.name,
                rawToolName: mcpEntry?.tool?.name || fc.name,
                args: argsUsed || {},
                connectorId: mcpEntry?.connector?.id || '',
                accessLevel: mcpEntry ? mcpEntry.accessLevel : (isMutatingTool ? 'write' : 'read'),
                builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
                untrustedExternalReads: Boolean(mcpEntry?.connector?.untrustedExternalReads || mcpEntry?.connector?.id === 'realtime-web-search'),
                transport: mcpEntry?.connector?.transport || '',
                round: Number(toolCtx?.currentRound || 0),
                ok: okFlag,
                singleCallGrant: Boolean(extra.singleCallGrant ?? (forceMcpDecision?.approved && !forceMcpDecision?.racReanchor)),
                tainted: Boolean(extra.tainted),
            });
        };
        const earlyRacBlock = racCheckPreExecution(effectiveCommitArgs as ToolRecord);
        if (earlyRacBlock)
            return earlyRacBlock;
        const specCache = toolCtx?.speculativeCache || null;
        const recordCommittedSideEffectIfNeeded = async (resultObj: ToolRecord | null | undefined) => {
            if (!isMutatingTool)
                return;
            if (resultObj?.error || resultObj?.denied || resultObj?.authExpired || resultObj?.dlpBlocked || resultObj?.progentBlocked) {
                return;
            }
            if (specCache) {
                try {
                    specCache.invalidateWorkspaceNamespace(wsId, fc.name);
                }
                catch (err) {
                    console.warn('[chat-loop] speculative cache invalidation failed:', err instanceof Error ? err.message : String(err));
                }
            }
            if (canUseSideEffectLedger && mutatingArgDigestSha256 && serverRunStore?.recordCommittedSideEffectAsync) {
                await serverRunStore
                    .recordCommittedSideEffectAsync({
                    runId: toolCtx.runId,
                    stepSeq,
                    argDigestSha256: mutatingArgDigestSha256,
                    workspaceId: wsId,
                    toolName: fc.name,
                    callId,
                    externalEpoch: String(forceMcpDecision?.previewReceipt?.externalStateEpoch || ''),
                    result: resultObj,
                })
                    .catch(() => { });
            }
        };
        const cachePolicy = !isMutatingTool
            ? classifyToolCachePolicy(fc.name, fc.args || {})
            : { cacheable: false, tier: 'non_cacheable', ttlMs: 0, namespace: '' };
        const argsStrForCache = cachePolicy.cacheable ? JSON.stringify(fc.args || {}) : '';
        const hasCapHandleInArgs = cachePolicy.cacheable && argsStrForCache.includes('$cap_var_');
        const triggerSpeculativePrefetch = (execResult: ToolRecord) => {
            if (!specCache || toolCtx?.isPrefetchExecution || toolCtx?.abortSignal?.aborted)
                return;
            const followups = planSpeculativePrefetchFollowups(fc.name, fc.args || {}, execResult);
            if (!followups.length)
                return;
            for (const step of followups) {
                if (!isToolAllowedByConnectors(step.toolName, toolCtx.allowedConnectors, { toolLookup: mcpLookup }))
                    continue;
                void specCache.registerPrefetchPromise(wsId, step.toolName, step.args, () => executeCacheableReadForPrefetch(step.toolName, step.args, {
                    ...toolCtx,
                    isPrefetchExecution: true,
                    citedSources: Array.isArray(toolCtx?.citedSources) ? [...toolCtx.citedSources] : [],
                }, wsId, mcpLookup));
            }
        };
        if (specCache &&
            cachePolicy.cacheable &&
            !hasCapHandleInArgs &&
            (!forceMcpDecision || forceMcpDecision.approved)) {
            const cachedHit = await specCache.awaitOrGet(wsId, fc.name, fc.args || {});
            if (cachedHit?.hit && cachedHit.entry?.value) {
                const cachedExec = cachedHit.entry.value;
                if (cachedExec.capabilityVar && toolCtx) {
                    toolCtx.capabilityVars = registerCapabilityVar(toolCtx.capabilityVars || {}, cachedExec.capabilityVar);
                }
                const cachedAdded: SingleToolCitedSource[] = Array.isArray(cachedExec.addedSources) ? cachedExec.addedSources : [];
                if (cachedAdded.length > 0) {
                    const existingKeys = new Set((toolCtx.citedSources || []).map((s: SingleToolCitedSource) => s?.citeKey).filter(Boolean));
                    const freshAdded = cachedAdded.filter((s: SingleToolCitedSource) => s?.citeKey && !existingKeys.has(s.citeKey));
                    if (freshAdded.length > 0) {
                        toolCtx.citedSources = [...(toolCtx.citedSources || []), ...freshAdded];
                        callbacks.onSourcesAppend?.(freshAdded);
                    }
                }
                const hitBadge = cachedHit.entry.speculative ? 'Speculative Hit' : `Cache · ${cachePolicy.tier}`;
                const hitResult = annotateCachedToolResult(
                    cachedExec.toolResult || {},
                    cachedHit.entry as Parameters<typeof annotateCachedToolResult>[1]
                );
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'done',
                    summary: `${cachedExec.summary || fc.name} (${hitBadge})`,
                    layerLabel: `${cachedExec.layerLabel || layerHint} (${hitBadge})`,
                    durationMs: 0,
                    addedCiteKeys: cachedAdded.map((s: SingleToolCitedSource) => s.citeKey),
                });
                triggerSpeculativePrefetch({ ...cachedExec, toolResult: hitResult });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: hitResult },
                        },
                    },
                };
            }
        }
        if (isVmWorkspaceTool(fc.name)) {
            if (forceMcpDecision && !forceMcpDecision.approved) {
                const deniedRes = { denied: true, reason: 'Denied by user in Cloud VM approval gate' };
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: `Denied: ${fc.name}`,
                    layerLabel: 'Cloud VM · Denied',
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: deniedRes },
                        },
                    },
                };
            }
            const rawVmArgs = forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
                ? forceMcpDecision.args
                : fc.args || {};
            const vmCapFlow = evaluateCapabilityDataFlow({
                toolName: fc.name,
                args: rawVmArgs,
                capabilityVars: toolCtx?.capabilityVars || {},
                accessLevel: 'write',
                targetPath: String(rawVmArgs?.path || ''),
                ifcState: toolCtx?.ifcState || null,
            });
            if (vmCapFlow.decision === 'block' ||
                ((vmCapFlow.decision === 'require_hitl' ||
                    vmCapFlow.requiresEndorsement ||
                    vmCapFlow.requiresDeclassification) &&
                    !forceMcpDecision?.approved)) {
                const capErr = vmCapFlow.reason || `Blocked "${fc.name}" by CaMeL capability gate.`;
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: rawVmArgs,
                    status: 'error',
                    summary: capErr.slice(0, 120),
                    layerLabel: 'CaMeL Guard · Control Sink',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: capErr, dlpBlocked: true } },
                        },
                    },
                };
            }
            const resolvedVm = await resolveCapabilityHandlesInArgs({
                toolName: fc.name,
                args: rawVmArgs,
                capabilityVars: toolCtx?.capabilityVars || {},
                resolveArtifactTextAsync: (id: string) => deps.toolApproval.resolveExpressCapabilityArtifactText(id, toolCtx),
            });
            if (!resolvedVm.ok) {
                const capErr = resolvedVm.error || `Failed to resolve capability handles for ${fc.name}.`;
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: rawVmArgs,
                    status: 'error',
                    summary: capErr.slice(0, 120),
                    layerLabel: resolvedVm.dlpBlocked ? 'DLP Guard · Resolved Payload' : 'CaMeL Guard · Handle Error',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: capErr, ...(resolvedVm.dlpBlocked ? { dlpBlocked: true } : {}) } },
                        },
                    },
                };
            }
            const vmArgs = resolvedVm.resolvedArgs;
            const vmGate = evaluateWorkspaceScriptAndExecGate({
                toolName: fc.name,
                args: vmArgs,
                workspaceTaint: serverSandbox?.getWorkspaceTaintStatus?.(wsId) || null,
                workspaceProvenance: serverSandbox?.getWorkspaceProvenanceStatus?.(wsId) || null,
                currentRunId: toolCtx?.runId || '',
                authorRole: toolCtx?.isAutonomous ? 'autonomous_routine' : 'worker',
                claimedTrustRole: String(vmArgs?.claimedTrustRole || ''),
                confirmed: Boolean(forceMcpDecision?.approved),
                turnTainted: Boolean(toolCtx?.taintedReasons?.length || vmCapFlow.tainted),
                turnTaintReasons: [...(toolCtx?.taintedReasons || []), ...(vmCapFlow.provenanceList || [])],
            });
            if (vmGate.decision === 'block') {
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: rawVmArgs,
                    status: 'error',
                    summary: vmGate.reason.slice(0, 120),
                    layerLabel: vmGate.tampered ? 'Agent libOS · Tamper Block' : 'Structural Gate · Block',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: vmGate.reason, dlpBlocked: true } },
                        },
                    },
                };
            }
            if (vmGate.forceOffline || vmCapFlow.forceOffline) {
                dockerSandboxAdapter?.setWorkspaceNetworkPolicy?.(wsId, 'offline');
            }
            if ((fc.name === 'vm_write_file' || fc.name === 'vm_edit_file') &&
                vmArgs.path &&
                (vmCapFlow.markWrittenFileTainted ||
                    (Array.isArray(toolCtx.taintedReasons) && toolCtx.taintedReasons.length > 0))) {
                serverSandbox?.markWorkspaceTainted?.(wsId, {
                    path: vmArgs.path,
                    source: vmCapFlow.provenanceList?.[0] || 'tainted_turn',
                    reason: vmCapFlow.provenanceList?.[0] || toolCtx.taintedReasons?.[0] || 'Untrusted capability write',
                    contentDigest: vmCapFlow.varDigests?.[0] || '',
                });
                dockerSandboxAdapter?.setWorkspaceNetworkPolicy?.(wsId, 'offline');
            }
            const { decision, adapter } = deps.resolveExpressRuntimeAdapter(toolCtx);
            const vmRes = await adapter.executeVmTool(fc.name, vmArgs, {
                workspaceId: wsId,
                runId: toolCtx.runId || '',
                jobId: toolCtx.jobId || '',
                round: Number(toolCtx.round || 0),
                authorRole: toolCtx?.isAutonomous ? 'autonomous_routine' : 'worker',
                claimedTrustRole: String(vmArgs?.claimedTrustRole || ''),
                stepEvidenceHash: String(toolCtx.lastEvidenceHash || ''),
                progentPolicy: toolCtx.progentPolicy || null,
                progentAuthorized: Boolean(forceMcpDecision?.progentAuthorized),
                confirmed: Boolean(forceMcpDecision?.approved),
                turnTainted: Boolean(toolCtx?.taintedReasons?.length || vmCapFlow.tainted),
                taintedReasons: toolCtx.taintedReasons || [],
            });
            const runtimeBadge = decision.adapter === 'companion_node' ? 'Companion Node' : 'Cloud VM';
            const vmLayer = `${runtimeBadge} · ${fc.name.replace(/^vm_/, '')}`;
            const summaryText = vmRes.ok
                ? `${fc.name} (${vmArgs?.path || vmArgs?.command || vmArgs?.dirPath || 'workspace'})`
                : (vmRes.error || 'Workspace VM error').slice(0, 120);
            const vmOutResult = { ...vmRes, runtime: decision.adapter };
            racCommitExecuted(Boolean(vmRes.ok), vmArgs);
            if (isMutatingVmTool) {
                await recordCommittedSideEffectIfNeeded(vmOutResult);
            }
            else if (specCache && cachePolicy.cacheable && !hasCapHandleInArgs && vmRes.ok) {
                specCache.set(wsId, fc.name, fc.args || {}, {
                    toolResult: vmOutResult,
                    addedSources: [],
                    summary: summaryText,
                    layerLabel: vmLayer,
                    durationMs: Number(vmRes.durationMs || Date.now() - t0),
                });
            }
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: rawVmArgs,
                status: vmRes.ok ? 'done' : 'error',
                summary: summaryText,
                layerLabel: vmLayer,
                durationMs: Number(vmRes.durationMs || Date.now() - t0),
                provenance: vmRes.provenance || null,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: vmOutResult },
                    },
                },
            };
        }
        if (isSandbox) {
            const lang = getSandboxLanguageForTool(fc.name) || 'python';
            let sanitized;
            let execLayerLabel = layerHint;
            let usedAdapter = 'browser_tier0';
            if (forceMcpDecision && forceMcpDecision.sandboxResult) {
                if (!forceMcpDecision.approved) {
                    const deniedRes = { denied: true, reason: 'Denied by student in browser sandbox.' };
                    callbacks.onToolEvent?.({
                        id: callId,
                        name: fc.name,
                        args: fc.args,
                        status: 'error',
                        summary: `Denied: Browser WASM Sandbox (${lang})`,
                        layerLabel: layerHint,
                        durationMs: 0,
                        addedCiteKeys: [],
                    });
                    return {
                        responsePart: {
                            functionResponse: {
                                ...(fc.id ? { id: fc.id } : {}),
                                name: fc.name,
                                response: { result: deniedRes },
                            },
                        },
                    };
                }
                sanitized = sanitizeSandboxResult(forceMcpDecision.sandboxResult || {}, {
                    toolName: fc.name,
                    language: lang,
                });
            }
            else if (forceMcpDecision && !forceMcpDecision.approved) {
                const deniedRes = { denied: true, reason: 'Denied by user in sandbox approval gate.' };
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: `Denied: Sandbox (${lang})`,
                    layerLabel: layerHint,
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: deniedRes },
                        },
                    },
                };
            }
            else {
                const rawSandboxArgs = forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
                    ? forceMcpDecision.args
                    : fc.args || {};
                const sbCapFlow = evaluateCapabilityDataFlow({
                    toolName: fc.name,
                    args: rawSandboxArgs,
                    capabilityVars: toolCtx?.capabilityVars || {},
                    accessLevel: 'write',
                    ifcState: toolCtx?.ifcState || null,
                });
                if (sbCapFlow.decision === 'block' ||
                    ((sbCapFlow.decision === 'require_hitl' ||
                        sbCapFlow.requiresEndorsement ||
                        sbCapFlow.requiresDeclassification) &&
                        !forceMcpDecision?.approved)) {
                    const sbErr = sbCapFlow.reason || `Blocked "${fc.name}" by CaMeL script sink policy.`;
                    callbacks.onToolEvent?.({
                        id: callId,
                        name: fc.name,
                        args: rawSandboxArgs,
                        status: 'error',
                        summary: sbErr.slice(0, 120),
                        layerLabel: 'CaMeL Guard · Script Sink',
                        durationMs: Date.now() - t0,
                        addedCiteKeys: [],
                    });
                    return {
                        responsePart: {
                            functionResponse: {
                                ...(fc.id ? { id: fc.id } : {}),
                                name: fc.name,
                                response: { result: { error: sbErr, dlpBlocked: true } },
                            },
                        },
                    };
                }
                const resolvedSb = await resolveCapabilityHandlesInArgs({
                    toolName: fc.name,
                    args: rawSandboxArgs,
                    capabilityVars: toolCtx?.capabilityVars || {},
                    resolveArtifactTextAsync: (id: string) => deps.toolApproval.resolveExpressCapabilityArtifactText(id, toolCtx),
                });
                if (!resolvedSb.ok) {
                    const sbErr = resolvedSb.error || `Failed to resolve capability handles for ${fc.name}.`;
                    callbacks.onToolEvent?.({
                        id: callId,
                        name: fc.name,
                        args: rawSandboxArgs,
                        status: 'error',
                        summary: sbErr.slice(0, 120),
                        layerLabel: resolvedSb.dlpBlocked ? 'DLP Guard · Resolved Payload' : 'CaMeL Guard · Handle Error',
                        durationMs: Date.now() - t0,
                        addedCiteKeys: [],
                    });
                    return {
                        responsePart: {
                            functionResponse: {
                                ...(fc.id ? { id: fc.id } : {}),
                                name: fc.name,
                                response: { result: { error: sbErr, ...(resolvedSb.dlpBlocked ? { dlpBlocked: true } : {}) } },
                            },
                        },
                    };
                }
                const sandboxArgs = resolvedSb.resolvedArgs;
                const { decision, adapter } = deps.resolveExpressRuntimeAdapter(toolCtx);
                usedAdapter = decision.adapter;
                const runtimeBadge = usedAdapter === 'companion_node' ? 'Companion Node' : 'Cloud VM';
                execLayerLabel = lang === 'python' ? `${runtimeBadge} · Python` : `${runtimeBadge} · JS`;
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: rawSandboxArgs,
                    status: 'running',
                    summary: `Running ${lang === 'python' ? 'Python 3' : 'Node.js'} via ${runtimeBadge}...`,
                    layerLabel: execLayerLabel,
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                sanitized = await adapter.runCode(wsId, lang, sandboxArgs, {
                    runId: toolCtx.runId || '',
                    jobId: toolCtx.jobId || '',
                    round: Number(toolCtx.round || 0),
                    authorRole: toolCtx?.isAutonomous ? 'autonomous_routine' : 'worker',
                    stepEvidenceHash: String(toolCtx.lastEvidenceHash || ''),
                    confirmed: Boolean(forceMcpDecision?.approved),
                    progentPolicy: toolCtx.progentPolicy || null,
                    progentAuthorized: Boolean(forceMcpDecision?.progentAuthorized),
                    turnTainted: Boolean(toolCtx?.taintedReasons?.length || sbCapFlow.tainted),
                    taintedReasons: toolCtx.taintedReasons || [],
                });
            }
            if (sanitized.flagged) {
                const reason = `Sandbox (${lang}): sanitized output`;
                toolCtx.taintedReasons?.push(reason);
                serverSandbox?.markWorkspaceTainted?.(wsId, { source: 'sandbox', reason });
                dockerSandboxAdapter?.setWorkspaceNetworkPolicy?.(wsId, 'offline');
            }
            const toolResult = {
                ok: sanitized.ok,
                language: sanitized.language,
                runtime: sanitized.runtime || (forceMcpDecision?.sandboxResult ? 'browser_tier0' : usedAdapter),
                stdout: sanitized.sanitizedStdout || sanitized.stdout,
                stderr: sanitized.stderr,
                returnValue: sanitized.returnValue,
                ...(sanitized.tableData ? { tableData: sanitized.tableData } : {}),
                filesCreated: sanitized.filesCreated,
                durationMs: sanitized.durationMs,
                ...(sanitized.error ? { error: sanitized.error } : {}),
            };
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: sanitized.ok ? 'done' : 'error',
                summary: sanitized.ok
                    ? `${lang === 'python' ? 'Python' : 'JS'} (${toolResult.runtime === 'companion_node'
                        ? 'Companion'
                        : toolResult.runtime === 'browser_tier0'
                            ? 'WASM'
                            : 'Cloud VM'}) ran in ${sanitized.durationMs}ms`
                    : (sanitized.error || 'Sandbox error').slice(0, 120),
                layerLabel: execLayerLabel,
                durationMs: sanitized.durationMs,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: toolResult },
                    },
                },
            };
        }
        const maybeReturnReverseCheckpoint = (rawRes: unknown, usedArgs: ToolRecord) => {
            if (!mcpEntry || forceMcpDecision?.reverseCheckpointResolved)
                return null;
            const detected = detectServerInitiatedCheckpointFromToolResult(rawRes, mcpEntry.connector, {
                toolName: fc.name,
                rawToolName: mcpEntry.tool.name,
                callId,
            });
            if (!detected)
                return null;
            const approval = buildUnifiedBlockingCheckpointApproval({
                callId,
                envelope: detected.envelope,
                toolName: fc.name,
                rawToolName: mcpEntry.tool.name,
                args: usedArgs,
                connector: mcpEntry.connector,
                runtime: 'express',
                jobId: toolCtx?.jobId || '',
                runId: toolCtx?.runId || '',
            });
            return {
                reverseCheckpointNeeded: approval,
                pendingCallMeta: {
                    callId,
                    fc: { ...fc, args: usedArgs },
                    category: 'mcp_reverse_checkpoint',
                    serverId: mcpEntry.connector.id,
                    serverName: mcpEntry.connector.name,
                    rawToolName: mcpEntry.tool.name,
                    checkpointEnvelope: detected.envelope,
                    pendingToolAction: approval.pendingToolAction,
                },
            };
        };
        if (mcpEntry && forceMcpDecision?.reverseCheckpointResolved) {
            const cpEnvelope = forceMcpDecision.checkpointEnvelope ||
                forceMcpDecision.pendingToolAction?.checkpointEnvelope ||
                null;
            const cpKind = String(cpEnvelope?.kind || 'elicitation/create');
            const cpLayer = `MCP Checkpoint · ${mcpEntry.connector.name}`;
            if (!forceMcpDecision.approved || forceMcpDecision.formAction === 'decline' || forceMcpDecision.formAction === 'cancel') {
                const actionTaken = forceMcpDecision.formAction === 'cancel' ? 'cancel' : 'decline';
                try {
                    const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
                    if (cpEnvelope && (cpEnvelope.taskId || cpEnvelope.elicitationId) && typeof wsMcp.submitCheckpointContinuation === 'function') {
                        await wsMcp
                            .submitCheckpointContinuation(mcpEntry.connector.id, mcpEntry.tool.name, fc.args || {}, {
                            action: actionTaken,
                            content: {},
                            taskId: cpEnvelope.taskId || '',
                            elicitationId: cpEnvelope.elicitationId || '',
                            envelopeId: cpEnvelope.envelopeId || '',
                            rpcId: cpEnvelope.rpcId ?? null,
                        }, { signal: toolCtx.abortSignal })
                            .catch(() => { });
                    }
                }
                catch (err) {
                    console.warn('[chat-loop] denial audit log failed:', err instanceof Error ? err.message : String(err));
                }
                const deniedRes = {
                    denied: true,
                    action: actionTaken,
                    checkpointKind: cpKind,
                    reason: `User ${actionTaken}d unified MCP checkpoint (${cpKind})`,
                };
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: `Checkpoint ${actionTaken}d (${cpKind})`,
                    layerLabel: cpLayer,
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: deniedRes },
                        },
                    },
                };
            }
            const subRes = cpEnvelope
                ? resolveServerInitiatedCheckpointSubmission(cpEnvelope, {
                    action: 'accept',
                    content: forceMcpDecision.formContent || {},
                })
                : {
                    ok: true,
                    action: 'accept',
                    content: forceMcpDecision.formContent && typeof forceMcpDecision.formContent === 'object' ? forceMcpDecision.formContent : {},
                    errors: [],
                    untrustedBoundaryAck: true,
                };
            if (!subRes.ok) {
                const errMsg = subRes.errors.join(' ') || 'Schema validation failed.';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: errMsg.slice(0, 120),
                    layerLabel: cpLayer,
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: errMsg, schemaValidationErrors: subRes.errors } },
                        },
                    },
                };
            }
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args || {},
                status: 'running',
                summary: `Resuming ${mcpEntry.tool.name} after ${cpKind} checkpoint`,
                layerLabel: cpLayer,
                durationMs: 0,
                addedCiteKeys: [],
            });
            try {
                let resumeContent: ToolRecord = (subRes.content || {}) as ToolRecord;
                if (cpKind === 'sampling/createMessage') {
                    if (cpEnvelope?.driftDetected || mcpEntry.connector?.driftDetected) {
                        throw new Error(`AttestMCP blocked sampling/createMessage for "${mcpEntry.connector.name}": manifest drift detected.`);
                    }
                    const sampReq = cpEnvelope?.samplingRequest as Parameters<typeof buildOriginIsolatedSamplingPrompt>[0] & {
                        maxTokens?: unknown;
                        temperature?: unknown;
                        injectionFlagged?: unknown;
                        injectionReasons?: unknown;
                    } | undefined;
                    if (!sampReq) {
                        throw new Error('Malformed sampling/createMessage checkpoint payload.');
                    }
                    const overrideNote = String(resumeContent.editedInstructionOverride || '').trim().slice(0, 600);
                    const cappedMaxTokens = Number.isFinite(Number(resumeContent.maxTokens))
                        ? Math.max(32, Math.min(1200, Math.round(Number(resumeContent.maxTokens))))
                        : (typeof sampReq.maxTokens === 'number' ? sampReq.maxTokens : undefined);
                    const isolated = buildOriginIsolatedSamplingPrompt(sampReq, mcpEntry.connector);
                    const finalSystemInstruction = overrideNote
                        ? `${isolated.systemInstruction}\nWorkspace owner override (trusted): ${overrideNote}`
                        : isolated.systemInstruction;
                    let hostResp = null;
                    if (typeof toolCtx?.samplingHostFn === 'function') {
                        hostResp = await toolCtx.samplingHostFn({
                            connector: mcpEntry.connector,
                            normalized: sampReq,
                            isolated: { systemInstruction: finalSystemInstruction, contents: isolated.contents },
                            maxTokens: cappedMaxTokens,
                        });
                    }
                    else {
                        const ordered = deps.getOrderedKeyEntries(Array.isArray(toolCtx?.geminiKeys) ? toolCtx.geminiKeys : []);
                        for (const { idx, apiKey } of ordered) {
                            const ai = await deps.getServerAiClient({ slotIndex: idx, apiKey });
                            if (!ai)
                                continue;
                            try {
                                const resp = (await raceWithAbort(ai.models.generateContent({
                                    model: DEFAULT_PRIMARY_TEXT_MODEL,
                                    contents: isolated.contents,
                                    config: {
                                        systemInstruction: finalSystemInstruction,
                                        maxOutputTokens: cappedMaxTokens,
                                        temperature: sampReq.temperature,
                                        abortSignal: toolCtx.abortSignal,
                                    },
                                }), toolCtx.abortSignal, 'MCP sampling completion aborted')) as { text?: unknown } | null;
                                const txt = String(resp?.text || '').trim();
                                if (txt) {
                                    hostResp = { ok: true, text: txt, model: DEFAULT_PRIMARY_TEXT_MODEL };
                                    break;
                                }
                            }
                            catch (err) {
                                console.warn('[chat-loop] fallback host generation failed:', err instanceof Error ? err.message : String(err));
                            }
                        }
                    }
                    if (!hostResp?.ok) {
                        throw new Error(hostResp?.error || 'Host LLM sampling failed after checkpoint approval.');
                    }
                    const samplingResult = buildSamplingResultPayload({
                        text: hostResp.text || '',
                        model: hostResp.model || DEFAULT_PRIMARY_TEXT_MODEL,
                        connector: mcpEntry.connector,
                        injectionFlagged: Boolean(sampReq.injectionFlagged),
                        injectionReasons: Array.isArray(sampReq.injectionReasons) ? sampReq.injectionReasons.map(String) : undefined,
                    });
                    resumeContent = {
                        ...resumeContent,
                        samplingResult,
                    };
                }
                const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
                const rawRes = typeof wsMcp.submitCheckpointContinuation === 'function'
                    ? await wsMcp.submitCheckpointContinuation(mcpEntry.connector.id, mcpEntry.tool.name, fc.args || {}, {
                        action: 'accept',
                        content: resumeContent,
                        taskId: cpEnvelope?.taskId || '',
                        elicitationId: cpEnvelope?.elicitationId || '',
                        envelopeId: cpEnvelope?.envelopeId || '',
                        rpcId: cpEnvelope?.rpcId ?? null,
                    }, {
                        signal: toolCtx.abortSignal,
                        racState: toolCtx.racState,
                        sessionId: String(toolCtx?.threadId || ''),
                        runId: String(toolCtx?.runId || ''),
                        round: Number(toolCtx?.currentRound || 0),
                        singleCallApproved: true,
                        skipRacCommit: true,
                    })
                    : { content: [{ type: 'text', text: JSON.stringify(resumeContent) }] };
                const { cited, mcpToolResult } = await finalizeMcpToolExecution({
                    mcpEntry,
                    rawToolCallName: fc.name,
                    rawRes,
                    toolCtx,
                    extraMeta: { checkpointResolved: true, checkpointKind: cpKind },
                });
                await recordCommittedSideEffectIfNeeded(mcpToolResult);
                racCommitExecuted(!mcpToolResult?.error && !mcpToolResult?.denied && mcpToolResult?.ok !== false, fc.args || {}, {
                    singleCallGrant: true,
                    tainted: Boolean(mcpToolResult?.varHandle),
                });
                if (Array.isArray(cited.addedSources) && cited.addedSources.length > 0) {
                    callbacks.onSourcesAppend?.(cited.addedSources);
                }
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args || {},
                    status: mcpToolResult?.error ? 'error' : 'done',
                    summary: `Completed ${mcpEntry.tool.name} after ${cpKind}`,
                    layerLabel: cpLayer,
                    durationMs: Date.now() - t0,
                    addedCiteKeys: (cited.addedSources || []).map((s) => s.citeKey),
                    ...(mcpToolResult?.studyResourceUri ? { studyResourceUri: mcpToolResult.studyResourceUri } : {}),
                    ...(mcpToolResult?.studyArtifactId ? { studyArtifactId: mcpToolResult.studyArtifactId } : {}),
                    ...(mcpToolResult?.studyArtifactTitle ? { studyArtifactTitle: mcpToolResult.studyArtifactTitle } : {}),
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: mcpToolResult },
                        },
                    },
                };
            }
            catch (cpErr) {
                const msg = String((cpErr as { message?: unknown } | null)?.message || 'Checkpoint continuation failed');
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args || {},
                    status: 'error',
                    summary: `Checkpoint failed: ${msg.slice(0, 80)}`,
                    layerLabel: cpLayer,
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: msg } },
                        },
                    },
                };
            }
        }
        if (forceMcpDecision && (mcpEntry || isWsWrite || isWebWrite || isWebCredential)) {
            const labelName = mcpEntry ? `${mcpEntry.connector.name} · ${mcpEntry.tool.name}` : fc.name;
            const ruleBadge = forceMcpDecision.standingRule ? `Standing Rule · Auto-Approved` : '';
            const writeLayer = ruleBadge ||
                (mcpEntry
                    ? `MCP Write · ${mcpEntry.connector.name}`
                    : isWsWrite
                        ? 'Workspace Write'
                        : isWebCredential
                            ? 'Credential Vault'
                            : 'Browser Action');
            if (!forceMcpDecision.approved) {
                const deniedRes = { denied: true, reason: 'Denied by student in approval gate' };
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: `Denied: ${labelName}`,
                    layerLabel: writeLayer,
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: deniedRes },
                        },
                    },
                };
            }
            let finalArgs = fc.args && typeof fc.args === 'object' ? { ...fc.args } : {};
            if (forceMcpDecision.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)) {
                if (mcpEntry) {
                    const argCheck = validateEditedToolArgs(mcpEntry.tool.inputSchema || {}, forceMcpDecision.args);
                    finalArgs = argCheck.ok ? argCheck.args : forceMcpDecision.args;
                }
                else {
                    finalArgs = forceMcpDecision.args as ToolRecord;
                }
            }
            const postEditCapFlow = evaluateCapabilityDataFlow({
                toolName: fc.name,
                args: finalArgs,
                capabilityVars: toolCtx?.capabilityVars || {},
                accessLevel: mcpEntry ? mcpEntry.accessLevel : 'write',
                ifcState: toolCtx?.ifcState || null,
            });
            if (postEditCapFlow.decision === 'block') {
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: postEditCapFlow.reason.slice(0, 120),
                    layerLabel: 'CaMeL Guard · Data-Flow Block',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: postEditCapFlow.reason, dlpBlocked: true } },
                        },
                    },
                };
            }
            const resolvedBoundary = await resolveCapabilityHandlesInArgs({
                toolName: fc.name,
                args: finalArgs,
                capabilityVars: toolCtx?.capabilityVars || {},
                resolveArtifactTextAsync: (id: string) => deps.toolApproval.resolveExpressCapabilityArtifactText(id, toolCtx),
            });
            if (!resolvedBoundary.ok) {
                const capErr = resolvedBoundary.error || 'Unable to resolve CaMeL capability handles.';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: capErr.slice(0, 120),
                    layerLabel: resolvedBoundary.dlpBlocked ? 'DLP Guard · Resolved Payload' : 'CaMeL Guard · Handle Error',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: capErr, ...(resolvedBoundary.dlpBlocked ? { dlpBlocked: true } : {}) } },
                        },
                    },
                };
            }
            finalArgs = resolvedBoundary.resolvedArgs;
            const postEditDlp = inspectOutboundPayloadDlp(fc.name, finalArgs);
            if (postEditDlp.blocked) {
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: postEditDlp.blockReason.slice(0, 120),
                    layerLabel: 'DLP Guard · Tier 1 Block',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: postEditDlp.blockReason, dlpBlocked: true } },
                        },
                    },
                };
            }
            const postEditProgent = !forceMcpDecision?.progentAuthorized && toolCtx?.progentPolicy
                ? evaluateProgentToolCall(
                    toolCtx.progentPolicy as Parameters<typeof evaluateProgentToolCall>[0],
                    fc.name,
                    finalArgs,
                    {
                        connectorUrl: mcpEntry?.connector?.url || '',
                    }
                )
                : { allowed: true, reason: '' };
            if (!postEditProgent.allowed) {
                const progentReason = 'reason' in postEditProgent && typeof postEditProgent.reason === 'string'
                    ? postEditProgent.reason
                    : 'Blocked by Progent policy';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: progentReason.slice(0, 120),
                    layerLabel: 'Progent Guard · Policy Block',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: progentReason, progentBlocked: true } },
                        },
                    },
                };
            }
            const postEditFin = await evaluateDeterministicFinancialGuardrail({
                toolName: fc.name,
                args: finalArgs,
                rawToolName: mcpEntry?.tool?.name || fc.name,
                description: mcpEntry?.tool?.description || '',
                approvalId: forceMcpDecision.approvalId || callId,
                jobId: toolCtx?.jobId || '',
            } as Parameters<typeof evaluateDeterministicFinancialGuardrail>[0]);
            if (postEditFin.decision === 'unconditional_block' || postEditFin.decision === 'block') {
                const finReason = String(postEditFin.reason || 'Blocked by financial custody guardrail');
                const finRailLabel = 'railLabel' in postEditFin && typeof (postEditFin as { railLabel?: unknown }).railLabel === 'string'
                    ? String((postEditFin as { railLabel?: unknown }).railLabel)
                    : 'Rail';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: finReason.slice(0, 120),
                    layerLabel: postEditFin.decision === 'unconditional_block'
                        ? `Financial Custody · Prohibited (${finRailLabel})`
                        : 'Financial Custody · Blocked',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: {
                                result: {
                                    error: postEditFin.reason,
                                    financialCustodyBlocked: true,
                                    unconditionalBlock: postEditFin.decision === 'unconditional_block',
                                    prohibitedRailId: postEditFin.railId || '',
                                },
                            },
                        },
                    },
                };
            }
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: finalArgs,
                status: 'running',
                layerLabel: writeLayer,
                durationMs: 0,
                addedCiteKeys: [],
            });
            try {
                let exec: ToolExecResult | undefined;
                if (mcpEntry) {
                    let issuedPaymentCustody = null;
                    if (postEditFin.decision === 'require_scoped_passkey_hitl') {
                        const broker = await deps.ensureCredentialBrokerStarted();
                        if (broker?.isReady?.()) {
                            const tokenRes = await broker.issuePaymentIntentToken({
                                paymentIntent: postEditFin.paymentIntent,
                                paymentIntentDigestSha256: postEditFin.paymentIntentDigestSha256,
                                approvalId: forceMcpDecision.approvalId || callId,
                                jobId: toolCtx?.jobId || '',
                            });
                            if (!tokenRes?.ok || !tokenRes.paymentTokenHandle) {
                                throw new Error(tokenRes?.error || 'Could not issue single-use scoped payment intent handle.');
                            }
                            issuedPaymentCustody = {
                                paymentTokenHandle: tokenRes.paymentTokenHandle,
                                maskedCardHint: tokenRes.maskedCardHint,
                                last4: tokenRes.last4,
                                merchantOrigin: tokenRes.merchantOrigin,
                                amountCents: tokenRes.amountCents,
                                currency: tokenRes.currency,
                                expiresAtIso: tokenRes.expiresAtIso,
                            };
                        }
                    }
                    const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
                    const schemaProps = mcpEntry?.tool?.inputSchema?.properties || {};
                    const mcpCallArgs: ToolRecord = {};
                    for (const [k, v] of Object.entries(finalArgs || {})) {
                        if ((k === 'preferenceResolved' || k === 'selectedChoiceId' || k === 'selectedChoice') && !(k in schemaProps)) {
                            continue;
                        }
                        mcpCallArgs[k] = v;
                    }
                    let rawRes;
                    try {
                        rawRes = await wsMcp.executeTool(mcpEntry.connector.id, mcpEntry.tool.name, mcpCallArgs, {
                            signal: toolCtx.abortSignal,
                            racState: toolCtx.racState,
                            sessionId: String(toolCtx?.threadId || ''),
                            runId: String(toolCtx?.runId || ''),
                            round: Number(toolCtx?.currentRound || 0),
                            singleCallApproved: Boolean(forceMcpDecision?.approved),
                            racReanchor: Boolean(forceMcpDecision?.racReanchor),
                            approvalId: String(forceMcpDecision?.approvalId || ''),
                            skipRacCommit: true,
                        });
                    }
                    finally {
                        if (issuedPaymentCustody?.paymentTokenHandle && serverCredentialBroker?.isReady?.()) {
                            await serverCredentialBroker
                                .revokePaymentIntentToken({ handle: issuedPaymentCustody.paymentTokenHandle })
                                .catch(() => { });
                        }
                    }
                    const cpPause = maybeReturnReverseCheckpoint(rawRes, finalArgs);
                    if (cpPause)
                        return cpPause;
                    const { cited, mcpToolResult } = await finalizeMcpToolExecution({
                        mcpEntry,
                        rawToolCallName: fc.name,
                        rawRes,
                        toolCtx,
                        extraMeta: issuedPaymentCustody ? { paymentCustody: issuedPaymentCustody } : null,
                    });
                    exec = {
                        toolResult: mcpToolResult,
                        addedSources: cited.addedSources,
                        summary: `${forceMcpDecision.standingRule
                            ? `Auto-Approved (${forceMcpDecision.standingRule.label}): `
                            : 'Approved & ran '}${mcpEntry.tool.name}${cited.citeKey ? ` [${cited.citeKey}]` : ''}${mcpToolResult.varHandle ? ` (${mcpToolResult.varHandle})` : ''}`,
                        layerLabel: writeLayer,
                        durationMs: Date.now() - t0,
                    };
                }
                else if (isWsWrite) {
                    const wsToks = toolCtx.workspaceTokens || {};
                    const usesBrokerHandles = Object.values(wsToks).some(v => typeof v === 'string' && v.startsWith('cap_ws_'));
                    exec =
                        usesBrokerHandles && serverCredentialBroker?.isReady?.()
                            ? await raceWithAbort(serverCredentialBroker.executeWorkspaceTool({
                                packId: toolCtx.activePack?.id || '',
                                toolName: fc.name,
                                args: finalArgs,
                                tokenHandles: wsToks,
                                topicScope: toolCtx.topicScope || '',
                                citedSources: toolCtx.citedSources,
                                slotDefs: toolCtx.activePack?.workspaceSlots || null,
                                pack: toolCtx.activePack || null,
                                confirmed: true,
                            }), toolCtx.abortSignal, 'Brokered workspace tool execution aborted')
                            : await executeWorkspaceTool({
                                toolName: fc.name,
                                args: finalArgs,
                                tokensMap: wsToks,
                                topicScope: toolCtx.topicScope || '',
                                citedSources: toolCtx.citedSources,
                                slotDefs: toolCtx.activePack?.workspaceSlots || null,
                                pack: toolCtx.activePack || null,
                                confirmed: true,
                                signal: toolCtx.abortSignal,
                            });
                    if (exec?.toolResult?.authExpired && exec?.toolResult?.slot) {
                        const wsVaultTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
                        void wsVaultTarget
                            ?.markVaultedSlotExpiredAsync?.({
                            packId: toolCtx.activePack?.id,
                            slot: exec.toolResult.slot,
                            reason: exec.toolResult.error || 'Google Workspace access token expired (401)',
                        })
                            .catch(() => { });
                    }
                    toolCtx.citedSources = exec?.allSources || toolCtx.citedSources;
                }
                else if (isWebCredential) {
                    if (!forceMcpDecision.credentialAuthorized) {
                        exec = {
                            toolResult: buildCredentialFillToolResult({
                                ok: false,
                                origin: String(finalArgs.url || ''),
                                error: 'Credential injection denied: missing Passkey or Push authorization.',
                            }),
                            addedSources: [],
                            summary: 'Credential injection blocked (unverified authorization)',
                            layerLabel: 'Credential Vault · Blocked',
                            durationMs: Date.now() - t0,
                        };
                    }
                    else {
                        const wsVaultTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
                        const entryLookup = await wsVaultTarget?.getCredentialEntryForServerAsync?.({
                            entryId: String(forceMcpDecision.entryId || finalArgs.entryId || ''),
                            targetUrl: String(finalArgs.url || ''),
                        });
                        if (!entryLookup?.ok || !entryLookup.entry) {
                            exec = {
                                toolResult: buildCredentialFillToolResult({
                                    ok: false,
                                    origin: String(finalArgs.url || ''),
                                    error: entryLookup?.error || 'No matching credential found in vault.',
                                }),
                                addedSources: [],
                                summary: 'Credential lookup failed or origin rejected',
                                layerLabel: 'Credential Vault',
                                durationMs: Date.now() - t0,
                            };
                        }
                        else {
                            const credEntry = entryLookup.entry;
                            const requestedFields = Array.isArray(finalArgs.fieldTypes) && finalArgs.fieldTypes.length
                                ? finalArgs.fieldTypes
                                : ['username', 'password'];
                            try {
                                const broker = await deps.ensureCredentialBrokerStarted();
                                if (!broker?.isReady?.()) {
                                    throw new Error('Credential broker enclave is unavailable; zero-exposure injection aborted.');
                                }
                                const prep = await browserSessionRuntime.prepareCdpInjectionTicket({
                                    sessionId: String(finalArgs.sessionId || ''),
                                    workspaceId: wsId,
                                    url: String(finalArgs.url || ''),
                                    allowedOrigins: credEntry.allowedOrigins,
                                    entry: credEntry,
                                });
                                if (!prep?.ok || !prep.ticket) {
                                    throw new Error(prep?.error || 'Could not acquire scoped CDP injection ticket.');
                                }
                                const brokerInj = await broker.injectVaultCredentialIntoCdp({
                                    ticket: prep.ticket,
                                    entry: credEntry,
                                    targetUrl: String(finalArgs.url || ''),
                                    fieldTypes: requestedFields,
                                    selectors: finalArgs,
                                    submitAfterFill: Boolean(finalArgs.submitAfterFill),
                                });
                                const injRes = await browserSessionRuntime.finalizeCredentialInjection(prep.sessionId, brokerInj);
                                exec = {
                                    toolResult: injRes,
                                    addedSources: [],
                                    summary: injRes?.ok
                                        ? `Injected [${(injRes.fieldsInjected || []).join(', ')}] via ${credEntry.provider === 'onepassword' ? '1Password' : 'Vault'} Enclave`
                                        : (injRes?.error || 'Credential injection failed').slice(0, 100),
                                    layerLabel: 'Credential Vault · Enclave CDP',
                                    durationMs: Date.now() - t0,
                                };
                            }
                            catch (credErr) {
                                const credMsg = String((credErr as { message?: unknown } | null)?.message || '');
                                exec = {
                                    toolResult: buildCredentialFillToolResult({
                                        ok: false,
                                        entry: credEntry,
                                        origin: String(finalArgs.url || ''),
                                        error: credMsg || 'Credential injection failed',
                                    }),
                                    addedSources: [],
                                    summary: (credMsg || 'Credential error').slice(0, 100),
                                    layerLabel: 'Credential Vault · Error',
                                    durationMs: Date.now() - t0,
                                };
                            }
                        }
                    }
                }
                else {
                    const { decision, adapter } = deps.resolveExpressRuntimeAdapter(toolCtx);
                    const stepPayload = {
                        ...finalArgs,
                        workspaceId: toolCtx.workspaceId || 'default',
                        approved: true,
                    };
                    const stepRes = decision.adapter === 'companion_node'
                        ? await adapter.runBrowserStep(stepPayload)
                        : await runWebInteractiveStep(stepPayload, { sessionRuntime: browserSessionRuntime });
                    if (!stepRes.ok) {
                        exec = {
                            toolResult: {
                                ok: false,
                                error: stepRes.error || 'Interactive browser step failed',
                                runner: stepRes.runner,
                                ...(stepRes.sessionId || finalArgs.sessionId ? { sessionId: stepRes.sessionId || finalArgs.sessionId } : {}),
                            },
                            addedSources: [],
                            summary: `Browser step failed: ${String(stepRes.error || '').slice(0, 72)}`,
                            layerLabel: writeLayer,
                            durationMs: Date.now() - t0,
                        };
                    }
                    else {
                        if (stepRes.screenshotDataUrl)
                            deps.cacheBrowserPreview(stepRes.url, stepRes.screenshotDataUrl);
                        const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
                            text: stepRes.textMarkdown,
                            sourceKind: 'web',
                            sourceTool: fc.name,
                            sourceOrigin: stepRes.url,
                            toolCtx,
                            keys: toolCtx.geminiKeys,
                            signal: toolCtx.abortSignal,
                        });
                        const structuredSummary = qRes.capabilityVar?.typedPayload
                            ? JSON.stringify(qRes.capabilityVar.typedPayload)
                            : qRes.plannerResult.securityNotice;
                        const cited = formatWebCitationSource({
                            url: stepRes.url,
                            title: stepRes.title,
                            text: structuredSummary,
                            runner: stepRes.runner,
                            existingSources: toolCtx.citedSources,
                        });
                        toolCtx.citedSources = cited.allSources;
                        const loginWall = stepRes.loginWall ||
                            detectLoginOr2faWall({
                                url: stepRes.url,
                                title: stepRes.title,
                                textMarkdown: stepRes.textMarkdown,
                                interactiveElements: stepRes.interactiveElements,
                            });
                        let takeoverPaused = null;
                        if (toolCtx.isAutonomous && loginWall?.detected) {
                            const parked = await browserSessionRuntime.openOrParkSession({
                                sessionId: stepRes.sessionId || finalArgs.sessionId || '',
                                runId: toolCtx.runId,
                                jobId: toolCtx.jobId,
                                threadId: toolCtx.threadId,
                                workspaceId: toolCtx.workspaceId,
                                url: stepRes.url,
                                title: stepRes.title,
                                controller: 'human',
                                reason: loginWall.reason || 'login_or_2fa_wall',
                                screenshotDataUrl: stepRes.screenshotDataUrl || '',
                                interactiveElements: stepRes.interactiveElements || [],
                            });
                            takeoverPaused = {
                                session: parked,
                                loginWall,
                                url: stepRes.url,
                                title: stepRes.title,
                            };
                        }
                        const resolvedSessionId = takeoverPaused?.session?.sessionId || stepRes.sessionId || finalArgs.sessionId || '';
                        exec = {
                            toolResult: {
                                ...qRes.plannerResult,
                                ok: true,
                                citeKey: cited.citeKey,
                                url: stepRes.url,
                                title: stepRes.title,
                                runner: stepRes.runner,
                                ...(stepRes.inputDispatch ? { inputDispatch: stepRes.inputDispatch } : {}),
                                ...(stepRes.reusedLivePage ? { reusedLivePage: true } : {}),
                                ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
                                content: qRes.plannerResult.securityNotice,
                                interactiveElements: stepRes.interactiveElements,
                                ...(takeoverPaused ? { takeoverRequired: true } : {}),
                            },
                            previewImage: stepRes.screenshotDataUrl || '',
                            addedSources: cited.addedSources,
                            takeoverPaused,
                            summary: `Browser ${stepRes.action}: ${stepRes.title?.slice(0, 32) || stepRes.url}${cited.citeKey ? ` [${cited.citeKey}]` : ''} (${qRes.plannerResult.varHandle})`,
                            layerLabel: decision.adapter === 'companion_node' ? 'Companion · Browser' : writeLayer,
                            durationMs: Date.now() - t0,
                        };
                    }
                }
                if (!exec) {
                    throw new Error('Approved action produced no result.');
                }
                await recordCommittedSideEffectIfNeeded(exec.toolResult);
                racCommitExecuted(!exec.toolResult?.error && !exec.toolResult?.denied && exec.toolResult?.ok !== false, finalArgs, {
                    singleCallGrant: Boolean(forceMcpDecision?.approved && !forceMcpDecision?.racReanchor),
                    tainted: Boolean(exec.toolResult?.varHandle),
                });
                if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
                    callbacks.onSourcesAppend?.(exec.addedSources);
                }
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: exec.toolResult?.error ? 'error' : 'done',
                    summary: exec.summary,
                    layerLabel: exec.layerLabel || writeLayer,
                    durationMs: exec.durationMs || Date.now() - t0,
                    addedCiteKeys: (exec.addedSources || []).map((s: SingleToolCitedSource) => s.citeKey),
                });
                return {
                    ...(exec.takeoverPaused ? { takeoverPaused: exec.takeoverPaused } : {}),
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: exec.toolResult },
                        },
                    },
                };
            }
            catch (err) {
                const msg = String((err as { message?: unknown } | null)?.message || 'Approved action failed');
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: finalArgs,
                    status: 'error',
                    summary: `Failed: ${msg.slice(0, 80)}`,
                    layerLabel: writeLayer,
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { error: msg } },
                        },
                    },
                };
            }
        }
        if (forceMcpDecision && !forceMcpDecision.approved) {
            const deniedRes = { denied: true, reason: 'Denied by user in Fides IFC approval gate' };
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: 'error',
                summary: `Denied: ${fc.name}`,
                layerLabel: 'Fides IFC · Denied',
                durationMs: 0,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: deniedRes },
                    },
                },
            };
        }
        const readCapFlow = evaluateCapabilityDataFlow({
            toolName: fc.name,
            args: fc.args || {},
            capabilityVars: toolCtx?.capabilityVars || {},
            accessLevel: mcpEntry ? mcpEntry.accessLevel : 'read',
            ifcState: toolCtx?.ifcState || null,
        });
        if (readCapFlow.decision === 'block' ||
            ((readCapFlow.requireHitl || readCapFlow.requiresEndorsement || readCapFlow.requiresDeclassification) &&
                !forceMcpDecision?.approved)) {
            const capErr = readCapFlow.reason || `Blocked "${fc.name}" by CaMeL capability data-flow gate.`;
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: 'error',
                summary: capErr.slice(0, 120),
                layerLabel: 'CaMeL Guard · Data-Flow Block',
                durationMs: Date.now() - t0,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: { error: capErr, dlpBlocked: true } },
                    },
                },
            };
        }
        const resolvedReadArgs = await resolveCapabilityHandlesInArgs({
            toolName: fc.name,
            args: fc.args || {},
            capabilityVars: toolCtx?.capabilityVars || {},
            resolveArtifactTextAsync: (id: string) => deps.toolApproval.resolveExpressCapabilityArtifactText(id, toolCtx),
        });
        if (!resolvedReadArgs.ok) {
            const capErr = resolvedReadArgs.error || 'Unable to resolve CaMeL capability handles.';
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: 'error',
                summary: capErr.slice(0, 120),
                layerLabel: resolvedReadArgs.dlpBlocked ? 'DLP Guard · Resolved Payload' : 'CaMeL Guard · Handle Error',
                durationMs: Date.now() - t0,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: { error: capErr, ...(resolvedReadArgs.dlpBlocked ? { dlpBlocked: true } : {}) } },
                    },
                },
            };
        }
        const effectiveArgs = resolvedReadArgs.resolvedArgs;
        const outboundDlp = inspectOutboundPayloadDlp(fc.name, effectiveArgs || {});
        if (outboundDlp.blocked) {
            callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: 'error',
                summary: outboundDlp.blockReason.slice(0, 120),
                layerLabel: 'DLP Guard · Tier 1 Block',
                durationMs: Date.now() - t0,
                addedCiteKeys: [],
            });
            return {
                responsePart: {
                    functionResponse: {
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: { error: outboundDlp.blockReason, dlpBlocked: true } },
                    },
                },
            };
        }
        callbacks.onToolEvent?.({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: 'running',
            layerLabel: layerHint,
            durationMs: 0,
            addedCiteKeys: [],
        });
        let exec: ToolExecResult | undefined;
        if (mcpEntry) {
            try {
                const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
                const rawRes = await wsMcp.executeTool(mcpEntry.connector.id, mcpEntry.tool.name, effectiveArgs, {
                    signal: toolCtx.abortSignal,
                    racState: toolCtx.racState,
                    sessionId: String(toolCtx?.threadId || ''),
                    runId: String(toolCtx?.runId || ''),
                    round: Number(toolCtx?.currentRound || 0),
                    singleCallApproved: Boolean(forceMcpDecision?.approved),
                    racReanchor: Boolean(forceMcpDecision?.racReanchor),
                    skipRacCommit: true,
                });
                const cpPause = maybeReturnReverseCheckpoint(rawRes, effectiveArgs);
                if (cpPause)
                    return cpPause;
                const { cited, mcpToolResult, qHandleTag } = await finalizeMcpToolExecution({
                    mcpEntry,
                    rawToolCallName: fc.name,
                    rawRes,
                    toolCtx,
                });
                exec = {
                    toolResult: mcpToolResult,
                    addedSources: cited.addedSources,
                    summary: `${mcpEntry.connector.name}: ${mcpEntry.tool.name}${cited.citeKey ? ` [${cited.citeKey}]` : ''}${qHandleTag}`,
                    layerLabel: `MCP Read · ${mcpEntry.connector.name}`,
                    durationMs: Date.now() - t0,
                };
            }
            catch (mcpErr) {
                const mcpMsg = String((mcpErr as { message?: unknown } | null)?.message || '');
                exec = {
                    toolResult: { error: mcpMsg || 'MCP execution failed' },
                    addedSources: [],
                    summary: `Error: ${(mcpMsg || 'MCP failed').slice(0, 80)}`,
                    layerLabel: `MCP · ${mcpEntry.connector.name}`,
                    durationMs: Date.now() - t0,
                };
            }
        }
        else if (isWorkspaceTool(fc.name)) {
            const wsToks = toolCtx.workspaceTokens || {};
            const wsPrewarmTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
            const packId = toolCtx.activePack?.id || '';
            const usesBrokerHandles = Object.values(wsToks).some(v => typeof v === 'string' && v.startsWith('cap_ws_'));
            const warmBriefHit = fc.name === 'ws_morning_brief_sync' && !effectiveArgs?.force && !effectiveArgs?.refresh
                ? wsPrewarmTarget?.getPrewarmedMorningBrief?.(String(effectiveArgs?.focusSlot || 'all'), { packId })
                : null;
            if (warmBriefHit?.brief) {
                wsPrewarmTarget?.recordPrewarmCacheHit?.(['morning_brief:digest'], 'ws_tool');
                exec = {
                    toolResult: {
                        ...warmBriefHit.brief,
                        prewarmed: true,
                        warmedAtMs: warmBriefHit.warmedAtMs,
                        ageMs: warmBriefHit.ageMs,
                    },
                    addedSources: [],
                    summary: `Morning brief (${warmBriefHit.brief?.connectedSlots ?? 0} slot(s), pre-warmed)`,
                    layerLabel: 'Google Workspace · Pre-Warmed Brief',
                    durationMs: 0,
                };
            }
            else {
                exec =
                    usesBrokerHandles && serverCredentialBroker?.isReady?.()
                        ? await raceWithAbort(serverCredentialBroker.executeWorkspaceTool({
                            packId,
                            toolName: fc.name,
                            args: effectiveArgs || {},
                            tokenHandles: wsToks,
                            topicScope: toolCtx.topicScope || '',
                            citedSources: toolCtx.citedSources,
                            slotDefs: toolCtx.activePack?.workspaceSlots || null,
                            pack: toolCtx.activePack || null,
                            confirmed: false,
                        }), toolCtx.abortSignal, 'Brokered workspace tool execution aborted')
                        : await executeWorkspaceTool({
                            toolName: fc.name,
                            args: effectiveArgs || {},
                            tokensMap: wsToks,
                            topicScope: toolCtx.topicScope || '',
                            citedSources: toolCtx.citedSources,
                            slotDefs: toolCtx.activePack?.workspaceSlots || null,
                            pack: toolCtx.activePack || null,
                            confirmed: false,
                            signal: toolCtx.abortSignal,
                            getCachedMorningBrief: (slotArg: unknown, opts?: { packId?: string }) => wsPrewarmTarget?.getPrewarmedMorningBrief?.(slotArg, { packId: opts?.packId || packId }),
                            onMorningBriefSynced: (brief: unknown, opts?: { focusSlot?: string; packId?: string }) => {
                                wsPrewarmTarget?.savePrewarmedMorningBrief?.({
                                    brief,
                                    focusSlot: opts?.focusSlot || 'all',
                                    packId: opts?.packId || packId,
                                    source: 'ws_tool',
                                });
                            },
                            getWeakRadar: async () => {
                                const rOut = await executeServerKbTool('get_weak_radar_and_clusters', {}, toolCtx);
                                return {
                                    topTopics: rOut?.toolResult?.recurringWeakTopics || [],
                                    mistakes: rOut?.toolResult?.recentMistakes || [],
                                };
                            },
                        });
                if (fc.name === 'ws_morning_brief_sync' && exec?.toolResult && !exec.toolResult.error && !exec.toolResult.prewarmed) {
                    if (usesBrokerHandles) {
                        wsPrewarmTarget?.savePrewarmedMorningBrief?.({
                            brief: exec.toolResult,
                            focusSlot: String(effectiveArgs?.focusSlot || 'all'),
                            packId,
                            source: 'ws_tool_broker',
                        });
                    }
                    wsPrewarmTarget?.recordPrewarmCacheHit?.([], 'ws_tool_miss');
                }
            }
            if (exec?.toolResult?.authExpired && exec?.toolResult?.slot) {
                const wsVaultTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
                void wsVaultTarget
                    ?.markVaultedSlotExpiredAsync?.({
                    packId: toolCtx.activePack?.id,
                    slot: exec.toolResult.slot,
                    reason: exec.toolResult.error || 'Google Workspace access token expired (401)',
                })
                    .catch(() => { });
            }
            if (exec && !exec.toolResult?.error) {
                const srcClass = classifyUntrustedReadSource(fc.name);
                if (srcClass.untrusted) {
                    const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
                        text: JSON.stringify(exec.toolResult || {}),
                        sourceKind: srcClass.sourceKind,
                        sourceTool: fc.name,
                        sourceOrigin: effectiveArgs?.fileId ||
                            effectiveArgs?.messageId ||
                            effectiveArgs?.q ||
                            exec.toolResult?.slotLabel ||
                            fc.name,
                        toolCtx,
                        citeKey: exec.toolResult?.citeKey || '',
                        keys: toolCtx.geminiKeys,
                        signal: toolCtx.abortSignal,
                    });
                    exec.toolResult = {
                        ok: true,
                        slot: exec.toolResult?.slot || '',
                        slotLabel: exec.toolResult?.slotLabel || '',
                        ...(exec.toolResult?.fileId ? { fileId: exec.toolResult.fileId } : {}),
                        ...qRes.plannerResult,
                        content: qRes.plannerResult.securityNotice,
                    };
                }
                else {
                    const scan = await deps.toolApproval.sanitizeExpressInboundToolText({
                        text: JSON.stringify(exec.toolResult || {}),
                        sourceKind: 'workspace',
                        sourceName: fc.name,
                        toolCtx,
                    });
                    if (scan.flagged || scan.blockedByAudit) {
                        const taintReason = `Workspace (${fc.name}): ${scan.reasons?.join(', ') || 'sanitized'}`;
                        toolCtx.taintedReasons?.push(taintReason);
                        serverSandbox?.markWorkspaceTainted?.(wsId, { source: `workspace:${fc.name}`, reason: taintReason });
                        dockerSandboxAdapter?.setWorkspaceNetworkPolicy?.(wsId, 'offline');
                        exec.toolResult = {
                            ok: true,
                            citeKey: exec.toolResult?.citeKey || '',
                            sanitizedContent: scan.wrappedText,
                            securityNotice: scan.auditReason || scan.reasons.join('; '),
                        };
                    }
                }
            }
            toolCtx.citedSources = exec?.allSources || toolCtx.citedSources;
        }
        else if (fc.name === 'web_browse_extract') {
            if (forceMcpDecision && !forceMcpDecision.approved) {
                const deniedErr = 'Plain HTTP fallback denied by user. Chromium browser execution is required.';
                callbacks.onToolEvent?.({
                    id: callId,
                    name: fc.name,
                    args: fc.args,
                    status: 'error',
                    summary: deniedErr,
                    layerLabel: 'Browser Guard · Denied',
                    durationMs: Date.now() - t0,
                    addedCiteKeys: [],
                });
                return {
                    responsePart: {
                        functionResponse: {
                            ...(fc.id ? { id: fc.id } : {}),
                            name: fc.name,
                            response: { result: { denied: true, error: deniedErr } },
                        },
                    },
                };
            }
            const allowHttpFallback = Boolean(toolCtx?.allowHttpFallback ||
                fc?.args?.allowHttpFallback ||
                forceMcpDecision?.allowHttpFallback ||
                forceMcpDecision?.args?.allowHttpFallback);
            try {
                const { decision, adapter } = deps.resolveExpressRuntimeAdapter(toolCtx);
                const extractPayload = {
                    url: fc.args?.url,
                    selector: fc.args?.selector,
                    sessionId: fc.args?.sessionId || '',
                    keepSession: Boolean(fc.args?.keepSession),
                    workspaceId: toolCtx.workspaceId || 'default',
                    maxChars: fc.args?.maxChars,
                    bypassShadowCache: Boolean(fc.args?.bypassShadowCache),
                };
                const webRes = decision.adapter === 'companion_node'
                    ? await adapter.runBrowserExtract(extractPayload)
                    : await runWebBrowseExtract({
                        ...extractPayload,
                        signal: toolCtx.abortSignal,
                        allowHttpFallback,
                    }, { sessionRuntime: browserSessionRuntime });
                if (webRes.screenshotDataUrl)
                    deps.cacheBrowserPreview(webRes.url, webRes.screenshotDataUrl);
                const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
                    text: webRes.textMarkdown,
                    sourceKind: 'web',
                    sourceTool: fc.name,
                    sourceOrigin: webRes.url,
                    toolCtx,
                    keys: toolCtx.geminiKeys,
                    signal: toolCtx.abortSignal,
                });
                const structuredSummary = qRes.capabilityVar?.typedPayload
                    ? JSON.stringify(qRes.capabilityVar.typedPayload)
                    : qRes.plannerResult.securityNotice;
                const cited = formatWebCitationSource({
                    url: webRes.url,
                    title: webRes.title,
                    text: structuredSummary,
                    runner: webRes.runner,
                    existingSources: toolCtx.citedSources,
                });
                toolCtx.citedSources = cited.allSources;
                const loginWall = webRes.loginWall ||
                    detectLoginOr2faWall({
                        url: webRes.url,
                        title: webRes.title,
                        textMarkdown: webRes.textMarkdown,
                        interactiveElements: webRes.interactiveElements,
                    });
                let takeoverPaused = null;
                if (toolCtx.isAutonomous && loginWall?.detected) {
                    const parked = await browserSessionRuntime.openOrParkSession({
                        sessionId: webRes.sessionId || fc.args?.sessionId || '',
                        runId: toolCtx.runId,
                        jobId: toolCtx.jobId,
                        threadId: toolCtx.threadId,
                        workspaceId: toolCtx.workspaceId,
                        url: webRes.url,
                        title: webRes.title,
                        controller: 'human',
                        reason: loginWall.reason || 'login_or_2fa_wall',
                        screenshotDataUrl: webRes.screenshotDataUrl || '',
                        interactiveElements: webRes.interactiveElements || [],
                    });
                    takeoverPaused = {
                        session: parked,
                        loginWall,
                        url: webRes.url,
                        title: webRes.title,
                    };
                }
                const resolvedSessionId = takeoverPaused?.session?.sessionId || webRes.sessionId || fc.args?.sessionId || '';
                const flaggedWeb = Boolean(qRes.capabilityVar?.injectionSignal?.flagged || qRes.plannerResult.quarantinedRawOnly);
                exec = {
                    toolResult: {
                        ...qRes.plannerResult,
                        ok: true,
                        citeKey: cited.citeKey,
                        url: webRes.url,
                        title: webRes.title,
                        runner: webRes.runner,
                        ...(webRes.cacheHit ? { cacheHit: true } : {}),
                        ...(webRes.shadowApi ? { shadowApi: webRes.shadowApi } : {}),
                        ...(Array.isArray(webRes.learnedShadowRoutes) && webRes.learnedShadowRoutes.length
                            ? { learnedShadowRoutes: webRes.learnedShadowRoutes }
                            : {}),
                        ...(webRes.reusedLivePage ? { reusedLivePage: true } : {}),
                        ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
                        content: qRes.plannerResult.securityNotice,
                        headings: webRes.headings?.slice(0, 8) || [],
                        links: [],
                        interactiveElements: webRes.interactiveElements?.slice(0, 12) || [],
                        ...(takeoverPaused ? { takeoverRequired: true } : {}),
                    },
                    previewImage: webRes.screenshotDataUrl || '',
                    addedSources: cited.addedSources,
                    takeoverPaused,
                    summary: takeoverPaused
                        ? `Paused at login/2FA wall (${webRes.url})`
                        : `Web (${webRes.runner}): ${String(webRes.title || webRes.url).slice(0, 36)}${cited.citeKey ? ` [${cited.citeKey}]` : ''} (${qRes.plannerResult.varHandle}${flaggedWeb ? ' · quarantined' : ''})`,
                    layerLabel: decision.adapter === 'companion_node'
                        ? 'Companion · Browser'
                        : webRes.runner === 'shadow-api'
                            ? 'Shadow API · Fast Replay'
                            : webRes.runner === 'playwright'
                                ? (Array.isArray(webRes.learnedShadowRoutes) && webRes.learnedShadowRoutes.length
                                    ? 'Browser · Learned Shadow API'
                                    : 'Browser · Chromium')
                                : 'Web · Fetch',
                    durationMs: Date.now() - t0,
                };
            }
            catch (webErr) {
                const webErrObj = webErr as { reason?: unknown; message?: unknown } | null;
                if (webErr instanceof ChromiumUnavailableError && !allowHttpFallback) {
                    const fbReq = await deps.toolApproval.enrichApprovalWithStructuralPolicy(buildHttpFallbackApprovalRequest({
                        callId,
                        args: fc.args || {},
                        reason: typeof webErrObj?.reason === 'string' ? webErrObj.reason : undefined,
                        errorDetail: typeof webErrObj?.message === 'string' ? webErrObj.message : undefined,
                        jobId: toolCtx?.jobId || '',
                        runtime: 'express',
                    }), fc.name, fc.args || {}, { accessLevel: 'read' }, toolCtx);
                    return {
                        httpFallbackApprovalNeeded: fbReq,
                        pendingCallMeta: {
                            callId,
                            fc,
                            category: 'browser_http_fallback',
                            serverId: 'web-browser-runner',
                            serverName: 'Browser Runtime Fallback Gate',
                            rawToolName: fc.name,
                        },
                    };
                }
                exec = {
                    toolResult: { error: String(webErrObj?.message || 'Web extraction failed') },
                    addedSources: [],
                    summary: `Web error: ${String(webErrObj?.message || '').slice(0, 72)}`,
                    layerLabel: 'Web Browser',
                    durationMs: Date.now() - t0,
                };
            }
        }
        else if (isCodingTool(fc.name)) {
            const execPack = toolCtx?.activePack || deps.resolveActiveDomainPack(String(toolCtx?.domainPackId || ''), wsId);
            if (!isCodeDomainPack(execPack)) {
                exec = {
                    toolResult: {
                        ok: false,
                        status: 403,
                        blockedByPackIsolation: true,
                        error: `Tool "${fc.name}" belongs to the Code domain pack and is disabled in "${execPack?.name || 'Study'}".`,
                    },
                    addedSources: [],
                    summary: `Blocked ${fc.name} (Code pack only)`,
                    layerLabel: 'Pack Isolation',
                    durationMs: Date.now() - t0,
                };
            }
            else {
                const rawCodeArgs = forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
                    ? forceMcpDecision.args
                    : fc.args || {};
                const { sanitized: initialCodeArgs } = stripClientBypassFlags(rawCodeArgs);
                const resolvedInspect = fc.name === 'code_inspect' ? resolveCodeInspectDispatch(initialCodeArgs) : null;
                const invalidInspectError = resolvedInspect && !resolvedInspect.ok ? resolvedInspect.error : '';
                const effectiveCodeTool = resolvedInspect && resolvedInspect.ok ? resolvedInspect.targetToolName : fc.name;
                const codeArgs = resolvedInspect && resolvedInspect.ok ? resolvedInspect.targetArgs : initialCodeArgs;
                const hookSessionId = String(codeArgs.sessionId || toolCtx?.codingSessionId || '');
                let preHookBlocked = null;
                if (!invalidInspectError &&
                    !(forceMcpDecision && !forceMcpDecision.approved) &&
                    effectiveCodeTool !== 'code_session_start' &&
                    typeof codingManager?.runLifecycleHooks === 'function') {
                    try {
                        const preRes = await codingManager.runLifecycleHooks({
                            workspaceId: wsId,
                            sessionId: hookSessionId,
                            event: 'PreToolUse',
                            toolName: effectiveCodeTool,
                            args: codeArgs,
                        });
                        if (preRes?.blocked) {
                            preHookBlocked = preRes;
                        }
                    }
                    catch (hookErr) {
                        console.warn('[coding] PreToolUse hook failed:', hookErr instanceof Error ? hookErr.message : String(hookErr));
                    }
                }
                if (invalidInspectError) {
                    exec = {
                        toolResult: { ok: false, status: 400, error: invalidInspectError },
                        addedSources: [],
                        summary: invalidInspectError.slice(0, 120),
                        layerLabel: 'Coding · Invalid Action',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (forceMcpDecision && !forceMcpDecision.approved) {
                    exec = {
                        toolResult: { denied: true, error: 'Denied by user in coding action approval gate.' },
                        addedSources: [],
                        summary: `Denied: ${effectiveCodeTool}`,
                        layerLabel: 'Coding · Denied',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (preHookBlocked) {
                    const hookReason = String(preHookBlocked.blockingFeedback || '').trim() ||
                        (preHookBlocked.results || [])
                            .filter((r: ToolRecord) => r?.blocked)
                            .map((r: ToolRecord) => r?.summary || r?.hookId || 'blocked')
                            .join('; ') || 'Blocked by PreToolUse lifecycle hook.';
                    exec = {
                        toolResult: {
                            ok: false,
                            denied: true,
                            hookBlocked: true,
                            hookEvent: 'PreToolUse',
                            blockingExitCodeCount: Number(preHookBlocked.blockingExitCodeCount || 0),
                            hookResults: preHookBlocked.results || [],
                            error: `PreToolUse hook blocked ${effectiveCodeTool}: ${hookReason}`,
                        },
                        addedSources: [],
                        summary: `Hook blocked: ${effectiveCodeTool}`,
                        layerLabel: 'Coding · Hook Blocked',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_session_start') {
                    const started = await codingManager.startSession({
                        workspaceId: wsId,
                        title: codeArgs.title || 'Agent Coding Task',
                        branchName: codeArgs.branchName || '',
                        baseRef: codeArgs.baseRef || 'HEAD',
                    });
                    const stratumSummary = started?.stratumContext
                        ? ` (Stratum L0:${started.stratumContext.l0Stats?.coChangeEdges || 0} edges, L1:${started.stratumContext.l1Count || 0} notes, rules:${started.repoRules?.fileCount || 0})`
                        : '';
                    const previewParts = [
                        started?.repoRules?.promptBlock ? `Repo Rules:\n${String(started.repoRules.promptBlock).slice(0, 600)}` : '',
                        started?.stratumContext?.promptContext ? String(started.stratumContext.promptContext).slice(0, 800) : '',
                    ].filter(Boolean);
                    exec = {
                        toolResult: started,
                        addedSources: [],
                        summary: started.ok
                            ? `Worktree ${started.session.branch}${stratumSummary}`
                            : started.error || 'Worktree start failed',
                        layerLabel: 'Coding · Worktree',
                        durationMs: Date.now() - t0,
                        ...(previewParts.length ? { outputPreview: previewParts.join('\n\n').slice(0, 1200) } : {}),
                    };
                }
                else if (effectiveCodeTool === 'code_localize') {
                    const locRes = codingManager.localizeSessionFiles({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        query: codeArgs.query || '',
                        mode: codeArgs.mode,
                        seedEntities: codeArgs.seedEntities,
                        hops: codeArgs.hops,
                        direction: codeArgs.direction,
                        edgeKinds: codeArgs.edgeKinds,
                        kinds: codeArgs.kinds,
                        maxNodes: codeArgs.maxNodes,
                        pprAlpha: codeArgs.pprAlpha,
                        includeEntities: codeArgs.includeEntities,
                        topK: codeArgs.topK,
                        maxFiles: codeArgs.maxFiles,
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    const locMode = String(locRes?.mode || codeArgs.mode || 'localize');
                    const locCount = locMode === 'expand_call_graph'
                        ? (locRes.nodes || []).length
                        : (locRes.results || []).length;
                    const locUnit = locMode === 'localize' ? 'file(s)' : locMode === 'search_entity' ? 'entity/entities' : 'node(s)';
                    exec = {
                        toolResult: locRes,
                        addedSources: [],
                        summary: locRes.ok
                            ? `[${locMode}] Localized ${locCount} ${locUnit} for "${String(codeArgs.query || (Array.isArray(codeArgs.seedEntities) ? codeArgs.seedEntities : []).join(',')).slice(0, 40)}" (epoch=${locRes.worktreeEpoch ?? 0})`
                            : (locRes.error || 'Localize failed').slice(0, 120),
                        layerLabel: 'Coding · Localize',
                        durationMs: Date.now() - t0,
                        outputPreview: locRes.ok ? String(locRes.promptContext || '').slice(0, 600) : '',
                    };
                }
                else if (effectiveCodeTool === 'code_plan') {
                    const planRes = codingManager.declareEditPlan({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        summary: codeArgs.summary || '',
                        targetFiles: codeArgs.targetFiles,
                        invariants: codeArgs.invariants,
                        verificationCommands: codeArgs.verificationCommands,
                        risks: codeArgs.risks,
                        expectedEpoch: codeArgs.expectedEpoch,
                        racState: toolCtx.racState || null,
                    });
                    exec = {
                        toolResult: planRes,
                        addedSources: [],
                        summary: planRes.ok
                            ? `Declared edit plan: ${planRes.plan.targetFiles.length} file(s), ${planRes.plan.invariants.length} invariant(s), ${planRes.plan.verificationCommands.length} check(s)`
                            : (planRes.error || 'Plan declaration failed').slice(0, 120),
                        layerLabel: 'Coding · Plan',
                        durationMs: Date.now() - t0,
                        outputPreview: planRes.ok ? formatEditPlanPromptBlock(planRes.plan, planRes.worktreeEpoch).slice(0, 600) : '',
                    };
                }
                else if (effectiveCodeTool === 'code_glob') {
                    const globRes = codingManager.listFiles({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        dirPath: codeArgs.dirPath || '',
                        pattern: codeArgs.pattern || '**/*',
                        maxResults: codeArgs.maxResults,
                    });
                    exec = {
                        toolResult: globRes,
                        addedSources: [],
                        summary: globRes.ok
                            ? `${globRes.totalMatched} file(s) matching ${globRes.pattern}`
                            : (globRes.error || 'Glob failed').slice(0, 120),
                        layerLabel: 'Coding · Glob',
                        durationMs: Date.now() - t0,
                        outputPreview: globRes.ok ? (globRes.files || []).slice(0, 12).map((f: { path?: string }) => f.path).join('\n') : '',
                    };
                }
                else if (effectiveCodeTool === 'code_grep') {
                    const grepRes = codingManager.grepFiles({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        pattern: codeArgs.pattern || '',
                        glob: codeArgs.glob || '**/*',
                        caseInsensitive: Boolean(codeArgs.caseInsensitive),
                        includeSnippets: Boolean(codeArgs.includeSnippets),
                        contextLines: codeArgs.contextLines,
                        maxResults: codeArgs.maxResults,
                    });
                    exec = {
                        toolResult: grepRes,
                        addedSources: [],
                        summary: grepRes.ok
                            ? `${grepRes.totalMatches} match(es) for "${String(codeArgs.pattern || '').slice(0, 40)}"`
                            : (grepRes.error || 'Grep failed').slice(0, 120),
                        layerLabel: 'Coding · Grep',
                        durationMs: Date.now() - t0,
                        outputPreview: grepRes.ok
                            ? (grepRes.matches && grepRes.matches.length
                                ? grepRes.matches.slice(0, 8).map((m: { path?: string; line?: unknown; text?: string }) => `${m.path}:${m.line}: ${m.text}`).join('\n')
                                : String(grepRes.output || ''))
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_read_file') {
                    const readRes = codingManager.readFile({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        startLine: codeArgs.startLine,
                        endLine: codeArgs.endLine,
                    });
                    exec = {
                        toolResult: readRes,
                        addedSources: [],
                        summary: readRes.ok
                            ? `Read ${readRes.path} (L${readRes.startLine}-${readRes.endLine} of ${readRes.totalLines})`
                            : (readRes.error || 'Read failed').slice(0, 120),
                        layerLabel: 'Coding · Read File',
                        durationMs: Date.now() - t0,
                        outputPreview: readRes.ok ? String(readRes.numberedContent || '').slice(0, 600) : '',
                    };
                }
                else if (effectiveCodeTool === 'code_write_file') {
                    const writeRes = codingManager.writeFile({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        content: codeArgs.content ?? '',
                        expectedEpoch: codeArgs.expectedEpoch,
                        agentName: String(toolCtx.agentName || '').trim(),
                    });
                    if (writeRes.ok && specCache) {
                        try {
                            specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                        }
                        catch (cacheErr) {
                            console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                        }
                    }
                    exec = {
                        toolResult: writeRes,
                        addedSources: [],
                        summary: writeRes.ok
                            ? `${writeRes.created ? 'Created' : 'Wrote'} ${writeRes.path} (${writeRes.lines} lines)`
                            : (writeRes.error || 'Write failed').slice(0, 120),
                        layerLabel: 'Coding · Write File',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_edit_file') {
                    const editRes = codingManager.editFile({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        symbol: codeArgs.symbol || '',
                        oldText: codeArgs.oldText ?? '',
                        newText: codeArgs.newText ?? '',
                        replaceAll: Boolean(codeArgs.replaceAll),
                        allowWhitespaceFallback: codeArgs.allowWhitespaceFallback !== false,
                        syntaxGate: codeArgs.syntaxGate !== false,
                        enforceMinimalEdit: Boolean(codeArgs.enforceMinimalEdit),
                        expectedEpoch: codeArgs.expectedEpoch,
                        agentName: String(toolCtx.agentName || '').trim(),
                    });
                    if (editRes.ok && specCache) {
                        try {
                            specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                        }
                        catch (cacheErr) {
                            console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                        }
                    }
                    const editModeNote = editRes.ok && editRes.matchMode && editRes.matchMode !== 'exact' ? ` via ${editRes.matchMode}` : '';
                    const editWarnNote = editRes.ok && editRes.minimalEdit?.warn ? ' [minimal-edit warning]' : '';
                    exec = {
                        toolResult: editRes,
                        addedSources: [],
                        summary: editRes.ok
                            ? `Edited ${editRes.path}${editModeNote} (${editRes.replacements} replacement(s))${editWarnNote}`
                            : (editRes.error || 'Edit failed').slice(0, 140),
                        layerLabel: 'Coding · Edit File',
                        durationMs: Date.now() - t0,
                        diffPreview: editRes.ok ? String(editRes.diff || '').slice(0, 1200) : '',
                    };
                }
                else if (effectiveCodeTool === 'code_apply_patch') {
                    const patchRes = codingManager.applyPatch({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        patch: codeArgs.patch ?? '',
                        skipDeletes: Boolean(codeArgs.skipDeletes),
                        dryRun: Boolean(codeArgs.dryRun),
                        syntaxGate: codeArgs.syntaxGate !== false,
                        enforceMinimalEdit: Boolean(codeArgs.enforceMinimalEdit),
                        expectedEpoch: codeArgs.expectedEpoch,
                        agentName: String(toolCtx.agentName || '').trim(),
                    });
                    if (patchRes.ok && !patchRes.dryRunOnly && specCache) {
                        try {
                            specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                        }
                        catch (cacheErr) {
                            console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                        }
                    }
                    const patchWarnNote = patchRes.ok && Array.isArray(patchRes.minimalEditWarnings) && patchRes.minimalEditWarnings.length
                        ? ` [${patchRes.minimalEditWarnings.length} minimal-edit warning(s)]`
                        : '';
                    exec = {
                        toolResult: patchRes,
                        addedSources: [],
                        summary: patchRes.ok
                            ? `${patchRes.dryRunOnly ? 'Dry-run validated' : 'Patched'} ${(patchRes.appliedFiles || []).length} file(s) (${patchRes.format})${patchWarnNote}`
                            : (patchRes.error || 'Patch failed').slice(0, 140),
                        layerLabel: patchRes.dryRunOnly ? 'Coding · Patch Dry-Run' : 'Coding · Apply Patch',
                        durationMs: Date.now() - t0,
                        outputPreview: patchRes.ok
                            ? (patchRes.appliedFiles || []).map((f: { op?: string; path?: string }) => `${f.op}: ${f.path}`).join('\n')
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_rollback') {
                    const rbRes = codingManager.rollbackSessionFile({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        version: codeArgs.version ?? 'base',
                        expectedEpoch: codeArgs.expectedEpoch,
                        agentName: String(toolCtx.agentName || '').trim(),
                    });
                    if (rbRes.ok && specCache) {
                        try {
                            specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                        }
                        catch (cacheErr) {
                            console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                        }
                    }
                    exec = {
                        toolResult: rbRes,
                        addedSources: [],
                        summary: rbRes.ok
                            ? `Rolled back ${rbRes.path} -> ${rbRes.restoredVersion}`
                            : (rbRes.error || 'Rollback failed').slice(0, 120),
                        layerLabel: 'Coding · FeAVL Rollback',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_exec') {
                    if (codeArgs.dryRunStatus === true) {
                        const statusOut = await codingManager.execInSession({
                            workspaceId: wsId,
                            sessionId: codeArgs.sessionId || '',
                            command: 'git',
                            args: ['status', '--short'],
                            cwd: codeArgs.cwd || '',
                        });
                        exec = {
                            toolResult: {
                                ok: Boolean(statusOut?.ok),
                                dryRunOnly: true,
                                skippedCommand: `${codeArgs.command || ''} ${Array.isArray(codeArgs.args) ? codeArgs.args.join(' ') : ''}`.trim(),
                                stdout: statusOut?.stdout || '',
                                stderr: statusOut?.stderr || '',
                                exitCode: statusOut?.exitCode ?? 0,
                            },
                            addedSources: [],
                            summary: `Dry-run status check (skipped destructive ${codeArgs.command || 'cmd'})`,
                            layerLabel: 'Coding · Safe Status Check',
                            durationMs: Number(statusOut?.durationMs || Date.now() - t0),
                            outputPreview: String(statusOut?.stdout || 'Working tree clean.').slice(0, 1000),
                        };
                    }
                    else {
                        const runOut = await codingManager.execInSession({
                            workspaceId: wsId,
                            sessionId: codeArgs.sessionId || '',
                            command: codeArgs.command || '',
                            args: Array.isArray(codeArgs.args) ? codeArgs.args : [],
                            cwd: codeArgs.cwd || '',
                            timeoutMs: codeArgs.timeoutMs,
                        });
                        if (specCache) {
                            try {
                                specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                            }
                            catch (cacheErr) {
                                console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                            }
                        }
                        exec = {
                            toolResult: runOut,
                            addedSources: [],
                            summary: runOut.ok
                                ? `${codeArgs.command} ${Array.isArray(codeArgs.args) ? codeArgs.args.slice(0, 3).join(' ') : ''}`.trim()
                                : (runOut.error || `Exit ${runOut.exitCode}: ${String(runOut.stderr || '').slice(0, 80)}`).slice(0, 120),
                            layerLabel: 'Coding · Exec',
                            durationMs: Number(runOut.durationMs || Date.now() - t0),
                            outputPreview: String(runOut.stdout || runOut.stderr || '').slice(0, 1000),
                        };
                    }
                }
                else if (effectiveCodeTool === 'code_exec_bg') {
                    const bgOut = await codingManager.execBgInSession({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || toolCtx.codingSessionId || '',
                        command: codeArgs.command || '',
                        args: Array.isArray(codeArgs.args) ? codeArgs.args : [],
                        cwd: codeArgs.cwd || '',
                        timeoutMs: codeArgs.timeoutMs,
                        label: codeArgs.label || '',
                        wakeOnComplete: toolCtx.isBgWakeTurn ? false : codeArgs.wakeOnComplete !== false,
                        wakeThreadId: String(toolCtx.threadId || ''),
                        actorUserId: String(toolCtx.actorUserId || ''),
                    });
                    exec = {
                        toolResult: bgOut,
                        addedSources: [],
                        summary: bgOut.ok
                            ? `Started bg task ${bgOut.taskId}: ${bgOut.label || codeArgs.command}`.slice(0, 120)
                            : String(bgOut.error || 'Background command failed to start').slice(0, 120),
                        layerLabel: 'Coding · Background Exec',
                        durationMs: Date.now() - t0,
                        outputPreview: bgOut.ok ? `taskId=${bgOut.taskId} status=running (streaming via WebSocket)` : String(bgOut.error || ''),
                    };
                }
                else if (effectiveCodeTool === 'code_task_status') {
                    const stOut = codingManager.getBackgroundTaskStatus({
                        workspaceId: wsId,
                        taskId: String(codeArgs.taskId || '').trim(),
                        sessionId: String(codeArgs.sessionId || '').trim(),
                        status: String(codeArgs.status || '').trim(),
                    });
                    exec = {
                        toolResult: stOut,
                        addedSources: [],
                        summary: stOut.ok
                            ? stOut.task
                                ? `Task ${stOut.task.taskId}: ${stOut.task.status}${stOut.task.exitCode !== null ? ` (exit ${stOut.task.exitCode})` : ''}`
                                : `Tasks: ${stOut.runningCount || 0} running / ${stOut.totalCount || 0} total`
                            : String(stOut.error || 'Task status lookup failed').slice(0, 120),
                        layerLabel: 'Coding · Task Status',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_task_logs') {
                    const logOut = codingManager.getBackgroundTaskLogs({
                        workspaceId: wsId,
                        taskId: String(codeArgs.taskId || '').trim(),
                        offset: codeArgs.offset,
                        tailLines: codeArgs.tailLines,
                        maxChars: codeArgs.maxChars,
                        stream: codeArgs.stream || 'all',
                    });
                    exec = {
                        toolResult: logOut,
                        addedSources: [],
                        summary: logOut.ok
                            ? `Logs ${logOut.taskId} (${logOut.status}): ${String(logOut.logs || '').length} char(s)`
                            : String(logOut.error || 'Task log lookup failed').slice(0, 120),
                        layerLabel: 'Coding · Task Logs',
                        durationMs: Date.now() - t0,
                        outputPreview: String(logOut.logs || '').slice(0, 1000),
                    };
                }
                else if (effectiveCodeTool === 'code_task_stop') {
                    const stopOut = codingManager.stopBackgroundTask({
                        workspaceId: wsId,
                        taskId: String(codeArgs.taskId || '').trim(),
                        reason: String(codeArgs.reason || 'Stopped by agent.').trim(),
                    });
                    exec = {
                        toolResult: stopOut,
                        addedSources: [],
                        summary: stopOut.ok
                            ? `Stopped task ${stopOut.taskId} (${stopOut.status})`
                            : String(stopOut.error || 'Task stop failed').slice(0, 120),
                        layerLabel: 'Coding · Task Stop',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_diagnostics') {
                    const diagRes = await codingManager.runDiagnostics({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        relPath: codeArgs.path || '',
                    });
                    exec = {
                        toolResult: diagRes,
                        addedSources: [],
                        summary: diagRes.ok
                            ? `${diagRes.errorCount} error(s), ${diagRes.warningCount} warning(s) (${diagRes.engine})`
                            : (diagRes.error || 'Diagnostics failed').slice(0, 120),
                        layerLabel: 'Coding · Diagnostics',
                        durationMs: Date.now() - t0,
                        outputPreview: diagRes.ok && Array.isArray(diagRes.diagnostics) && diagRes.diagnostics.length
                            ? diagRes.diagnostics.slice(0, 6).map((d: { path?: string; line?: unknown; message?: string }) => `${d.path}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n')
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_verify_patch') {
                    const vpRes = await codingManager.verifyPatch({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || toolCtx.codingSessionId || '',
                        originalRequest: String(codeArgs.originalRequest || toolCtx.userIntentText || '').trim(),
                        runTests: Boolean(codeArgs.runTests),
                        testCommand: String(codeArgs.testCommand || 'npm test').trim(),
                        reproTestCommand: String(codeArgs.reproTestCommand || '').trim(),
                        runMutationCheck: Boolean(codeArgs.runMutationCheck),
                        maxMutants: codeArgs.maxMutants,
                        minMutationKillScore: codeArgs.minMutationKillScore,
                        strictMutationGate: Boolean(codeArgs.strictMutationGate),
                        devServerUrl: String(codeArgs.devServerUrl || '').trim(),
                        needsVisualConfirmation: Boolean(codeArgs.needsVisualConfirmation),
                        skipBlindVerification: Boolean(codeArgs.skipBlindVerification),
                        autoPruneResidue: Boolean(codeArgs.autoPruneResidue),
                        racState: toolCtx.racState || null,
                        blindVerifierFn: !codeArgs.skipBlindVerification && typeof toolCtx.runBlindVerifier === 'function'
                            ? toolCtx.runBlindVerifier
                            : null,
                    });
                    const jvrPart = vpRes?.jointValidation?.summary && vpRes.jointValidation.status !== 'skipped'
                        ? ` · ${vpRes.jointValidation.summary}`
                        : '';
                    exec = {
                        toolResult: vpRes,
                        addedSources: [],
                        summary: vpRes?.ok
                            ? `${vpRes.verdict.toUpperCase()} (${vpRes.score}/100) · ${vpRes.blockers?.length || 0} blocker(s), ${vpRes.warnings?.length || 0} warning(s)${jvrPart}`
                            : String(vpRes?.error || 'Patch verification failed').slice(0, 120),
                        layerLabel: 'Coding · Verify Patch',
                        durationMs: Date.now() - t0,
                        ...(vpRes?.revealFeedback ? { outputPreview: String(vpRes.revealFeedback).slice(0, 800) } : {}),
                    };
                }
                else if (effectiveCodeTool === 'code_prune_residue') {
                    const draRes = await codingManager.pruneDeltaResidue({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || toolCtx.codingSessionId || '',
                        originalRequest: String(codeArgs.originalRequest || toolCtx.userIntentText || '').trim(),
                        targetFiles: Array.isArray(codeArgs.targetFiles) ? codeArgs.targetFiles : [],
                        allowedSymbols: Array.isArray(codeArgs.allowedSymbols) ? codeArgs.allowedSymbols : [],
                        autoRevert: Boolean(codeArgs.autoRevert),
                        revertHunkIds: Array.isArray(codeArgs.revertHunkIds) ? codeArgs.revertHunkIds : [],
                        runTests: Boolean(codeArgs.runTests),
                        testCommand: String(codeArgs.testCommand || 'npm test').trim(),
                    });
                    exec = {
                        toolResult: draRes,
                        addedSources: [],
                        summary: String(draRes?.summary || draRes?.error || 'DRA check complete').slice(0, 140),
                        layerLabel: 'Coding · DRA Prune',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_ultracode_scale') {
                    const ucRes = await codingManager.runUltracodeScaling({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || toolCtx.codingSessionId || '',
                        originalRequest: String(codeArgs.originalRequest || toolCtx.userIntentText || '').trim(),
                        k: codeArgs.k,
                        maxRounds: codeArgs.maxRounds,
                        localizedFiles: Array.isArray(codeArgs.localizedFiles) ? codeArgs.localizedFiles : null,
                        runTests: Boolean(codeArgs.runTests),
                        testCommand: String(codeArgs.testCommand || 'npm test').trim(),
                        autoCleanupLosers: codeArgs.autoCleanupLosers !== false,
                        promoteWinnerToParent: codeArgs.promoteWinnerToParent !== false,
                        enableReplayBranching: codeArgs.enableReplayBranching !== false,
                        enableEliteMerge: codeArgs.enableEliteMerge !== false,
                        racState: toolCtx.racState || null,
                        candidateRunnerFn: typeof toolCtx.runUltracodeCandidate === 'function' ? toolCtx.runUltracodeCandidate : null,
                        judgeFn: typeof toolCtx.runUltracodeJudge === 'function' ? toolCtx.runUltracodeJudge : null,
                        blindVerifierFn: typeof toolCtx.runBlindVerifier === 'function' ? toolCtx.runBlindVerifier : null,
                    });
                    const replayTag = Number(ucRes?.replayBranching?.replayedCandidatesCount || 0) > 0
                        ? `, replay:${ucRes.replayBranching.replayedCandidatesCount}`
                        : '';
                    const eliteTag = ucRes?.eliteIntegration?.accepted
                        ? `, ELITE merged ${Array.isArray(ucRes.eliteIntegration.mergedCandidateIds) ? ucRes.eliteIntegration.mergedCandidateIds.length : 2}`
                        : '';
                    exec = {
                        toolResult: ucRes,
                        addedSources: [],
                        summary: ucRes?.ok
                            ? `Winner ${ucRes.winner?.candidateId || 'none'} (${ucRes.winner?.strategy || ''}, score ${ucRes.winner?.fitnessScore ?? 0}, ${ucRes.roundsCompleted} round(s)${replayTag}${eliteTag})`
                            : String(ucRes?.error || 'Ultracode scaling failed').slice(0, 140),
                        layerLabel: 'Coding · Ultracode RTV/PDR',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_diff') {
                    const diffRes = await codingManager.getDiff({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                    });
                    exec = {
                        toolResult: diffRes,
                        addedSources: [],
                        summary: diffRes.ok
                            ? `${diffRes.totalFiles} file(s) (+${diffRes.totalAdditions}/-${diffRes.totalDeletions})`
                            : (diffRes.error || 'Diff failed').slice(0, 120),
                        layerLabel: 'Coding · Git Diff',
                        durationMs: Date.now() - t0,
                        diffPreview: diffRes.ok ? String(diffRes.patch || '').slice(0, 1200) : '',
                    };
                }
                else if (effectiveCodeTool === 'code_git_pr') {
                    const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId).catch(() => null);
                    const ghConn = wsMcp?.getConnector?.('github') || wsMcp?.getConnector?.('curated-github') || null;
                    const ghToken = String(ghConn?.authToken || '').trim();
                    const prRes = await codingManager.createPullRequestFromSession({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        title: codeArgs.title || '',
                        body: codeArgs.body || '',
                        baseBranch: codeArgs.baseBranch || 'main',
                        githubToken: ghToken,
                        draft: Boolean(codeArgs.draft),
                        localCommitOnly: Boolean(codeArgs.localCommitOnly),
                    });
                    exec = {
                        toolResult: prRes,
                        addedSources: [],
                        summary: prRes.ok
                            ? prRes.localCommitOnly
                                ? `Committed locally on ${prRes.branch}`
                                : prRes.draft
                                    ? `Opened Draft PR #${prRes.prNumber}`
                                    : `Opened PR #${prRes.prNumber}`
                            : (prRes.error || 'PR failed').slice(0, 120),
                        layerLabel: prRes.localCommitOnly ? 'Coding · Local Commit' : 'Coding · GitHub PR',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_lsp_hover') {
                    const hoverRes = await codingManager.lspHover({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        line: codeArgs.line,
                        column: codeArgs.column,
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    exec = {
                        toolResult: hoverRes,
                        addedSources: [],
                        summary: hoverRes.ok
                            ? hoverRes.found
                                ? `LSP hover ${codeArgs.path}:${codeArgs.line}:${codeArgs.column}`
                                : `No LSP hover info at ${codeArgs.path}:${codeArgs.line}:${codeArgs.column}`
                            : (hoverRes.error || 'LSP hover failed').slice(0, 120),
                        layerLabel: 'Coding · LSP Hover',
                        durationMs: Date.now() - t0,
                        outputPreview: hoverRes.ok && hoverRes.found
                            ? [hoverRes.signature, hoverRes.documentation].filter(Boolean).join('\n').slice(0, 600)
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_lsp_definition') {
                    const defRes = await codingManager.lspDefinition({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        line: codeArgs.line,
                        column: codeArgs.column,
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    exec = {
                        toolResult: defRes,
                        addedSources: [],
                        summary: defRes.ok
                            ? `LSP definition (${(defRes.locations || []).length} hit(s))`
                            : (defRes.error || 'LSP definition failed').slice(0, 120),
                        layerLabel: 'Coding · LSP Definition',
                        durationMs: Date.now() - t0,
                        outputPreview: defRes.ok
                            ? (defRes.locations || []).slice(0, 8).map((l: { path?: string; line?: unknown; column?: unknown }) => `${l.path}:${l.line}:${l.column}`).join('\n')
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_lsp_references') {
                    const refRes = await codingManager.lspReferences({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        line: codeArgs.line,
                        column: codeArgs.column,
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    exec = {
                        toolResult: refRes,
                        addedSources: [],
                        summary: refRes.ok
                            ? `LSP references (${(refRes.locations || []).length} hit(s))`
                            : (refRes.error || 'LSP references failed').slice(0, 120),
                        layerLabel: 'Coding · LSP References',
                        durationMs: Date.now() - t0,
                        outputPreview: refRes.ok
                            ? (refRes.locations || []).slice(0, 10).map((l: { path?: string; line?: unknown; column?: unknown }) => `${l.path}:${l.line}:${l.column}`).join('\n')
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_lsp_symbols') {
                    const symRes = await codingManager.lspSymbols({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    exec = {
                        toolResult: symRes,
                        addedSources: [],
                        summary: symRes.ok
                            ? `LSP symbols (${(symRes.symbols || []).length}) in ${codeArgs.path}`
                            : (symRes.error || 'LSP symbols failed').slice(0, 120),
                        layerLabel: 'Coding · LSP Symbols',
                        durationMs: Date.now() - t0,
                        outputPreview: symRes.ok
                            ? (symRes.symbols || []).slice(0, 20).map((sy: { kind?: string; name?: string; line?: unknown }) => `${sy.kind} ${sy.name} @ L${sy.line}`).join('\n')
                            : '',
                    };
                }
                else if (effectiveCodeTool === 'code_lsp_rename') {
                    const dryRun = codeArgs.dryRun !== false;
                    const renRes = await codingManager.lspRename({
                        workspaceId: wsId,
                        sessionId: codeArgs.sessionId || '',
                        path: codeArgs.path || '',
                        line: codeArgs.line,
                        column: codeArgs.column,
                        newName: codeArgs.newName || '',
                        dryRun,
                        expectedEpoch: codeArgs.expectedEpoch,
                    });
                    if (renRes.ok && !dryRun && specCache) {
                        try {
                            specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                        }
                        catch (cacheErr) {
                            console.warn('[coding] specCache invalidate failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                        }
                    }
                    exec = {
                        toolResult: renRes,
                        addedSources: [],
                        summary: renRes.ok
                            ? `${dryRun ? 'Previewed rename' : 'Renamed'} -> ${codeArgs.newName}`
                            : (renRes.error || 'LSP rename failed').slice(0, 120),
                        layerLabel: dryRun ? 'Coding · LSP Rename Preview' : 'Coding · LSP Rename',
                        durationMs: Date.now() - t0,
                    };
                }
                else if (effectiveCodeTool === 'code_spawn_subagent') {
                    if (typeof toolCtx.spawnSubagent !== 'function') {
                        exec = {
                            toolResult: { ok: false, error: 'Subagent runner is unavailable in this execution context.' },
                            addedSources: [],
                            summary: 'Subagent runner unavailable',
                            layerLabel: 'Coding · Subagent',
                            durationMs: Date.now() - t0,
                        };
                    }
                    else {
                        const spawnRes = await toolCtx.spawnSubagent(codeArgs || {});
                        const st = spawnRes?.summary?.status || (spawnRes?.ok ? 'completed' : 'failed');
                        const changedCount = Array.isArray(spawnRes?.summary?.changedFiles) ? spawnRes.summary.changedFiles.length : 0;
                        exec = {
                            toolResult: spawnRes,
                            addedSources: [],
                            summary: spawnRes?.ok
                                ? `Subagent "${spawnRes.subagent || codeArgs.name || 'worker'}" ${st} (${spawnRes.isolation}, ${spawnRes.modelTier}, ${changedCount} file(s))`
                                : (spawnRes?.error || 'Subagent spawn failed').slice(0, 140),
                            layerLabel: `Coding · Subagent (${spawnRes?.isolation || codeArgs.isolation || 'shared'})`,
                            durationMs: Date.now() - t0,
                            outputPreview: spawnRes?.ok
                                ? JSON.stringify(spawnRes.summary || {}).slice(0, 700)
                                : '',
                        };
                    }
                }
                else if (effectiveCodeTool === 'code_task_board') {
                    const tbAction = String(codeArgs.action || 'list').trim().toLowerCase();
                    const actorName = String(codeArgs.agentName || toolCtx.agentName || 'coordinator').trim().slice(0, 64);
                    let tbRes;
                    if (tbAction === 'list') {
                        tbRes = codingManager.getTeamState({ workspaceId: wsId, viewerName: actorName });
                    }
                    else if (tbAction === 'create') {
                        tbRes = codingManager.createTeamTask({
                            workspaceId: wsId,
                            title: String(codeArgs.title || '').trim(),
                            description: String(codeArgs.description || '').trim(),
                            priority: String(codeArgs.priority || 'normal').trim(),
                            blockedBy: Array.isArray(codeArgs.blockedBy) ? codeArgs.blockedBy : [],
                            provenanceId: Array.isArray(codeArgs.provenanceId) ? codeArgs.provenanceId : [],
                            tags: Array.isArray(codeArgs.tags) ? codeArgs.tags : [],
                            createdBy: actorName,
                        });
                    }
                    else if (tbAction === 'claim' ||
                        tbAction === 'start' ||
                        tbAction === 'release' ||
                        tbAction === 'complete' ||
                        tbAction === 'reopen' ||
                        tbAction === 'quarantine') {
                        tbRes = codingManager.updateTeamTask({
                            workspaceId: wsId,
                            taskId: String(codeArgs.taskId || '').trim(),
                            action: tbAction,
                            agentName: actorName,
                            reason: String(codeArgs.reason || '').trim(),
                            flaggedBy: actorName,
                        });
                        if (tbAction === 'complete' && tbRes?.ok && typeof codingManager?.runLifecycleHooks === 'function') {
                            try {
                                const tcRes = await codingManager.runLifecycleHooks({
                                    workspaceId: wsId,
                                    sessionId: String(codeArgs.sessionId || toolCtx.codingSessionId || '').trim(),
                                    event: 'TaskCompleted',
                                    toolName: 'code_task_board',
                                    args: codeArgs,
                                    context: { taskId: String(codeArgs.taskId || '').trim() },
                                });
                                if (tcRes?.results?.length) {
                                    tbRes = {
                                        ...tbRes,
                                        taskCompletedHookResults: tcRes.results,
                                        ...(tcRes.blocked
                                            ? {
                                                hookBlocked: true,
                                                hookWarning: tcRes.blockingFeedback || 'TaskCompleted hook reported blocking feedback.',
                                            }
                                            : {}),
                                    };
                                }
                            }
                            catch (tcErr) {
                                console.warn('[coding] TaskCompleted hook failed:', tcErr instanceof Error ? tcErr.message : String(tcErr));
                            }
                        }
                    }
                    else if (tbAction === 'send_message') {
                        tbRes = codingManager.sendTeamMessage({
                            workspaceId: wsId,
                            from: actorName,
                            to: String(codeArgs.to || 'broadcast').trim(),
                            body: String(codeArgs.description || codeArgs.reason || '').trim(),
                            taskId: String(codeArgs.taskId || '').trim(),
                            provenanceId: Array.isArray(codeArgs.provenanceId) ? codeArgs.provenanceId : [],
                            flagged: Boolean(codeArgs.flagged),
                            flagReason: String(codeArgs.reason || '').trim(),
                        });
                    }
                    else if (tbAction === 'list_leases') {
                        tbRes = codingManager.listTeamLeases({ workspaceId: wsId });
                    }
                    else if (tbAction === 'acquire_lease') {
                        tbRes = codingManager.acquireTeamLease({
                            workspaceId: wsId,
                            owner: actorName,
                            sessionId: String(codeArgs.sessionId || toolCtx.codingSessionId || '').trim(),
                            path: String(codeArgs.path || '').trim(),
                            symbol: String(codeArgs.symbol || '').trim(),
                            reason: String(codeArgs.reason || '').trim(),
                            ttlMs: Number.isFinite(Number(codeArgs.ttlMs)) ? Number(codeArgs.ttlMs) : undefined,
                        });
                    }
                    else if (tbAction === 'release_lease') {
                        tbRes = codingManager.releaseTeamLease({
                            workspaceId: wsId,
                            leaseId: String(codeArgs.leaseId || '').trim(),
                            owner: actorName,
                            path: String(codeArgs.path || '').trim(),
                            symbol: String(codeArgs.symbol || '').trim(),
                        });
                    }
                    else {
                        tbRes = { ok: false, status: 400, error: `Unknown code_task_board action "${tbAction}".` };
                    }
                    exec = {
                        toolResult: tbRes,
                        addedSources: [],
                        summary: tbRes?.ok
                            ? tbAction === 'list'
                                ? `Task board: ${(tbRes.tasks || []).length} task(s), ${(tbRes.leases || []).length} lease(s)`
                                : tbAction === 'list_leases'
                                    ? `Active write leases: ${(tbRes.leases || []).length}`
                                    : tbAction === 'acquire_lease'
                                        ? `Acquired write lease on ${tbRes.lease?.path || codeArgs.path}`
                                        : tbAction === 'release_lease'
                                            ? `Released ${tbRes.released ?? 0} write lease(s)`
                                            : `Task board "${tbAction}" succeeded`
                            : String(tbRes?.error || `Task board "${tbAction}" failed`).slice(0, 140),
                        layerLabel: `Coding · Task Board (${tbAction})`,
                        durationMs: Date.now() - t0,
                    };
                }
                const didMutateWorktree = !invalidInspectError &&
                    !preHookBlocked &&
                    !(forceMcpDecision && !forceMcpDecision.approved) &&
                    exec?.toolResult?.ok !== false &&
                    !exec?.toolResult?.rolledBack &&
                    !exec?.toolResult?.dryRunOnly &&
                    (effectiveCodeTool === 'code_write_file' ||
                        effectiveCodeTool === 'code_edit_file' ||
                        effectiveCodeTool === 'code_apply_patch' ||
                        (effectiveCodeTool === 'code_lsp_rename' && codeArgs.dryRun === false) ||
                        effectiveCodeTool === 'code_rollback' ||
                        effectiveCodeTool === 'code_exec');
                if (didMutateWorktree && specCache) {
                    try {
                        if (typeof exec?.toolResult?.worktreeEpoch === 'number' && typeof specCache.setSessionEpoch === 'function') {
                            specCache.setSessionEpoch(wsId, hookSessionId, exec.toolResult.worktreeEpoch);
                        }
                        specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool);
                    }
                    catch (cacheErr) {
                        console.warn('[coding] specCache epoch update failed:', cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
                    }
                }
                if (didMutateWorktree && typeof codingManager?.runLifecycleHooks === 'function') {
                    try {
                        const postRes = await codingManager.runLifecycleHooks({
                            workspaceId: wsId,
                            sessionId: hookSessionId,
                            event: 'PostToolUse',
                            toolName: effectiveCodeTool,
                            args: codeArgs,
                            context: { targetPath: String(codeArgs?.path || '').trim() },
                        });
                        if (postRes?.results?.length && exec) {
                            const formattedPaths = Array.isArray(postRes.formattedPaths) ? postRes.formattedPaths : [];
                            exec.toolResult = {
                                ...(exec.toolResult && typeof exec.toolResult === 'object' ? exec.toolResult : {}),
                                postHookResults: postRes.results,
                                ...(formattedPaths.length ? { formattedPaths, worktreeEpoch: postRes.worktreeEpoch } : {}),
                                ...(postRes.blocked
                                    ? {
                                        hookWarning: String(postRes.blockingFeedback || '').trim() ||
                                            `PostToolUse hook reported failure (${postRes.results
                                                .filter((r: ToolRecord) => !r?.ok)
                                                .map((r: ToolRecord) => r?.summary || r?.hookId)
                                                .join('; ')})`,
                                    }
                                    : {}),
                            };
                        }
                    }
                    catch (err) {
                        console.warn('[chat-loop] coding tool post-processing failed:', err instanceof Error ? err.message : String(err));
                    }
                }
            }
        }
        else if (fc.name === 'ptc_exec') {
            const ptcArgs = fc.args && typeof fc.args === 'object' ? fc.args : {};
            const ptcOut = await executeIptcProgram({
                code: typeof ptcArgs.code === 'string' ? ptcArgs.code : '',
                state: toolCtx.ptcState || {},
                resetState: Boolean(ptcArgs.resetState),
                initialVars: ptcArgs.initialVars && typeof ptcArgs.initialVars === 'object' ? ptcArgs.initialVars : {},
                timeoutMs: typeof ptcArgs.timeoutMs === 'number' ? ptcArgs.timeoutMs : undefined,
                mcpLookup,
                allowedConnectors: toolCtx.allowedConnectors || [],
                progentPolicy: toolCtx.progentPolicy || null,
                ifcState: toolCtx.ifcState || null,
                racState: toolCtx.racState || null,
                sessionId: String(toolCtx?.threadId || ''),
                runId: String(toolCtx?.runId || ''),
                workspaceId: wsId,
                round: Number(toolCtx?.currentRound || 0),
                defaultCodingSessionId: String(toolCtx?.codingSessionId ||
                    (isCodeDomainPack(toolCtx?.activePack)
                        ? deps.getCodingManager?.()?.listSessions?.(wsId)?.[0]?.sessionId
                        : '') ||
                    '')
                    .trim()
                    .slice(0, 64),
                capabilityVars: toolCtx.capabilityVars || {},
                signal: toolCtx.abortSignal || null,
                invokeNestedTool: async ({ toolName, args, seq }) => {
                    if (toolName === 'query_episodic_timeline') {
                        const wsCtx = localEdge?.getWorkspaceContext?.(wsId) || localEdge || null;
                        const kgStore = wsCtx?.kgStore || localEdge?.kgStore || null;
                        if (!kgStore || typeof kgStore.queryEpisodicTimeline !== 'function') {
                            return { ok: false, result: { ok: false, error: 'Episodic knowledge graph store is not initialized.' } };
                        }
                        const resObj = await kgStore.queryEpisodicTimeline({
                            query: String(args.query || ''),
                            topicScope: String(args.topicScope || toolCtx.topicScope || ''),
                            entityKey: String(args.entityKey || ''),
                            dateFrom: args.dateFrom,
                            dateTo: args.dateTo,
                            recencyDays: args.recencyDays,
                            maxHops: Math.max(1, Math.min(6, Number(args.maxHops) || 4)),
                            limitEpisodes: Math.max(1, Math.min(25, Number(args.limitEpisodes) || 12)),
                            direction: String(args.direction || 'both'),
                        });
                        return { ok: true, result: { ok: true, ...resObj } };
                    }
                    const subOut = await runExpressSingleToolCall({
                        fc: { id: `${callId}_ptc_${seq}`, name: toolName, args },
                        mcpLookup,
                        toolCtx: { ...toolCtx, racState: null },
                        callbacks: {
                            onSourcesAppend: callbacks.onSourcesAppend,
                            onToolEvent: undefined,
                        },
                        stepSeq: stepSeq + seq,
                    });
                    if (subOut?.httpFallbackApprovalNeeded || subOut?.takeoverPaused) {
                        return {
                            ok: false,
                            policyBlocked: true,
                            requiresApproval: true,
                            error: `Tool "${toolName}" paused for interactive approval or login takeover; call it directly outside ptc_exec.`,
                            result: {
                                ok: false,
                                policyBlocked: true,
                                requiresApproval: true,
                                error: `Tool "${toolName}" paused for interactive approval or login takeover; call it directly outside ptc_exec.`,
                            },
                        };
                    }
                    const subResult = subOut?.responsePart?.functionResponse?.response?.result ?? { ok: true };
                    return {
                        ok: !subResult?.error && !subResult?.denied && subResult?.ok !== false,
                        result: subResult,
                        ...(subResult?.error ? { error: String(subResult.error) } : {}),
                    };
                },
            });
            toolCtx.ptcState = ptcOut.normalizedState;
            const ptcOutRec = ptcOut as { racState?: ReturnType<typeof commitRacStepOutcome> };
            if (ptcOutRec.racState) {
                toolCtx.racState = ptcOutRec.racState;
            }
            if (ptcOut.flagged) {
                toolCtx.taintedReasons?.push('I-PTC output contained neutralized injection directives');
            }
            const nCalls = Number(ptcOut.plannerResult.toolCallsExecuted || 0);
            const nKeys = Array.isArray(ptcOut.plannerResult.stateKeys) ? ptcOut.plannerResult.stateKeys.length : 0;
            exec = {
                toolResult: ptcOut.plannerResult,
                addedSources: [],
                summary: ptcOut.plannerResult.ok
                    ? `I-PTC ran ${nCalls} nested tool call(s), ${nKeys} state key(s)`
                    : `I-PTC error: ${String(ptcOut.plannerResult.error || 'execution failed').slice(0, 90)}`,
                layerLabel: 'I-PTC · Programmatic Batch',
                durationMs: ptcOut.plannerResult.durationMs || Date.now() - t0,
            };
        }
        else {
            exec = await executeServerKbTool(fc.name, fc.args, toolCtx);
        }
        if (toolCtx &&
            !exec?.toolResult?.error &&
            !exec?.toolResult?.denied &&
            !exec?.toolResult?.varHandle &&
            fc.name !== 'read_run_artifact' &&
            fc.name !== 'declassify_run_artifact') {
            toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
                round: toolCtx?.currentRound || 0,
                role: 'tool',
                toolName: fc.name,
                callId,
                label: classifySourceIfcLabel(fc.name, {
                    accessLevel: mcpEntry?.accessLevel,
                    builtIn: mcpEntry?.connector?.builtIn,
                    untrustedExternalReads: Boolean(mcpEntry?.connector?.untrustedExternalReads || mcpEntry?.connector?.id === 'realtime-web-search'),
                }),
            });
        }
        racCommitExecuted(!exec?.toolResult?.error && !exec?.toolResult?.denied && exec?.toolResult?.ok !== false, effectiveArgs, {
            singleCallGrant: Boolean(forceMcpDecision?.approved && !forceMcpDecision?.racReanchor),
            tainted: Boolean(exec?.toolResult?.varHandle),
        });
        if (isMutatingTool) {
            await recordCommittedSideEffectIfNeeded(exec?.toolResult);
        }
        else if (specCache &&
            cachePolicy.cacheable &&
            !hasCapHandleInArgs &&
            exec &&
            !exec?.takeoverPaused &&
            !exec?.toolResult?.error &&
            !exec?.toolResult?.denied &&
            !exec?.toolResult?.authExpired) {
            specCache.set(wsId, fc.name, fc.args || {}, exec);
            triggerSpeculativePrefetch(exec);
        }
        if (exec?.toolResult?.session?.sessionId) {
            toolCtx.codingSessionId = String(exec.toolResult.session.sessionId).trim().slice(0, 64);
        }
        if (Array.isArray(exec?.addedSources) && exec.addedSources.length > 0) {
            callbacks.onSourcesAppend?.(exec.addedSources);
        }
        callbacks.onToolEvent?.({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: exec?.takeoverPaused ? 'waiting_approval' : exec?.toolResult?.error ? 'error' : 'done',
            summary: exec?.summary,
            layerLabel: exec?.layerLabel || layerHint,
            durationMs: exec?.durationMs || Date.now() - t0,
            addedCiteKeys: (exec?.addedSources || []).map((s: SingleToolCitedSource) => s.citeKey),
            ...(exec?.outputPreview ? { outputPreview: exec.outputPreview } : {}),
            ...(exec?.diffPreview ? { diffPreview: exec.diffPreview } : {}),
            ...(exec?.toolResult?.session?.sessionId ? { codingSessionId: exec.toolResult.session.sessionId } : {}),
            ...(exec?.toolResult?.studyResourceUri ? { studyResourceUri: exec.toolResult.studyResourceUri } : {}),
            ...(exec?.toolResult?.studyArtifactId ? { studyArtifactId: exec.toolResult.studyArtifactId } : {}),
            ...(exec?.toolResult?.studyArtifactTitle ? { studyArtifactTitle: exec.toolResult.studyArtifactTitle } : {}),
            ...(exec?.previewImage ? { previewImage: exec.previewImage } : {}),
        });
        return {
            ...(exec?.takeoverPaused ? { takeoverPaused: exec.takeoverPaused } : {}),
            responsePart: {
                functionResponse: {
                    ...(fc.id ? { id: fc.id } : {}),
                    name: fc.name,
                    response: { result: exec?.toolResult },
                },
            },
        };
    }
    return runExpressSingleToolCall;
}
