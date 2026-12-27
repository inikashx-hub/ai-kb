// Tool-call batch executor extracted from chat-loop-managed-loop.ts.
import { isValidAgentRunId } from '../../../server-runs.mjs';
import { makeThreadUid } from '../../../web/lib/project-core.mjs';
import { MCP_DISCOVER_TOOL_NAME } from '../../../web/lib/mcp-core.mjs';
import { isStudyArtifactWidgetToolName } from '../../../web/lib/mcp-protocol-core.mjs';
import { isToolAllowedByConnectors } from '../../../web/lib/duet-core.mjs';
import { isCodingHitlWriteCall } from '../../../web/lib/coding-session-core.mjs';
import { DEFAULT_RUN_SLICE_ROUNDS } from '../../../web/lib/run-state-core.mjs';
import { buildLoopCheckpoint, normalizeDtocState, resolveDtocRestoration } from '../../../web/lib/agent-loop-core.mjs';
import { sanitizeCheckpointTokens } from '../../../web/lib/agent-runtime-core.mjs';
import { narrowProgentPolicy } from '../../../web/lib/progent-policy-core.mjs';
import { commitRacStepOutcome } from '../../../web/lib/rac-lineage-core.mjs';
import {
  addIfcDeclassificationToState,
  buildIfcDeclassificationRecord,
  recordRunIfcEvent,
  redactTextForSafeDeclassification,
} from '../../../web/lib/fides-ifc-core.mjs';
import { guardQuarantinedArtifactRead } from '../../../web/lib/capability-isolation-core.mjs';

type LooseRecord = Record<string, unknown>;

interface BatchFunctionCall {
  id?: string;
  name: string;
  args?: LooseRecord;
}

interface BatchCallEntry extends BatchFunctionCall {
  fc?: BatchFunctionCall;
  category?: string;
  callId?: string;
  checkpointEnvelope?: unknown;
  pendingToolAction?: (LooseRecord & { checkpointEnvelope?: unknown; previewReceipt?: unknown }) | null;
}

interface BatchRepeatDetector {
  getHistory: () => unknown;
  exportState?: () => unknown;
}

interface BatchSingleToolCallResult {
  reverseCheckpointNeeded?: LooseRecord & { question?: unknown; pendingToolAction?: LooseRecord & { callId?: string } };
  httpFallbackApprovalNeeded?: LooseRecord & { question?: unknown; pendingToolAction?: LooseRecord & { callId?: string } };
  pendingCallMeta?: unknown;
  responsePart?: {
    functionResponse?: {
      id?: string;
      name?: string;
      response?: { result?: LooseRecord };
    };
  };
  takeoverPaused?: LooseRecord;
}

interface BatchApprovalGate {
  callId?: string;
  blockedByDlp?: boolean;
  racBlocked?: boolean;
  racViolationKind?: Parameters<typeof commitRacStepOutcome>[1]['violationKind'];
  racRuleId?: string;
  autoModeBlocked?: boolean;
  autoModeVerdict?: LooseRecord | null;
  strippedBypassFlags?: string[];
  dlp?: { blockReason?: string };
  eventSummary?: string;
  layerLabel?: string;
  inlineClientDispatch?: boolean;
  requiresApproval?: boolean;
  autoApprovedByRule?: unknown;
  pendingCallMeta?: unknown;
  approval?: (LooseRecord & { pendingToolAction?: unknown }) | null;
}

interface BatchLoopVars {
  lastMeta: { model?: string; thinkingLevel?: string; [key: string]: unknown };
  lastUsedMcpTool: string;
  activeAbortCtrl: AbortController | null;
  latestCompactionSummary: string;
  latestRecapGraph: unknown;
  latestFocusState: unknown;
  latestDtocState: unknown;
  latestContextIndex: unknown;
  latestSelfHealingState: unknown;
  latestLegoRouting: LooseRecord;
  pausedResult: { paused: boolean; pausedForApproval?: boolean; pausedForTakeover?: boolean; approval?: unknown } | null;
}

interface ExecuteCallBatchParams {
  deps: {
    toolApproval: {
      resolveExpressCapabilityArtifactText: (artifactId: string, toolCtx: LooseRecord) => Promise<string | null | undefined>;
      checkToolRequiresApproval: (fc: BatchFunctionCall, mcpBundle: LooseRecord, toolCtx: LooseRecord) => Promise<BatchApprovalGate>;
    };
  };
  runExpressSingleToolCall: (params: {
    fc: BatchFunctionCall;
    mcpLookup: Map<string, LooseRecord>;
    toolCtx: LooseRecord;
    callbacks: LooseRecord;
    forceMcpDecision?: LooseRecord | null;
    stepSeq?: number;
    [key: string]: unknown;
  }) => Promise<BatchSingleToolCallResult>;
  decision?: unknown;
  workspaceTokens?: unknown;
  callbacks: {
    onToolEvent?: (evt: LooseRecord) => void;
    onToolApproval?: (payload: LooseRecord) => Promise<unknown> | unknown;
    onBrowserTakeoverPaused?: (payload: LooseRecord) => Promise<unknown> | unknown;
  };
  isAborted: () => boolean;
  registerController: (ctrl: AbortController | null) => void;
  localEdge?: { kgStore?: { queryEpisodicTimeline?: (params: LooseRecord) => Promise<LooseRecord> } | null } | null;
  serverRunStore?: {
    narrowRunProgentPolicy?: (runId: string, deltaArgs: LooseRecord, opts: LooseRecord) => LooseRecord & { ok?: boolean; error?: string; widenedAttempted?: boolean; rejectedWidenings?: unknown[]; policy?: LooseRecord & { revision?: number; policyDigestSha256?: string; allowedDomains?: string[] } };
    appendStep: (runId: string, step: LooseRecord) => unknown;
    getArtifact: (artifactId: unknown, opts: LooseRecord) => LooseRecord & { ok?: boolean; artifactId?: string; returnedChars?: number; totalBytes?: number; error?: string; content?: string; confidentiality?: string; integrity?: string };
    getArtifactAsync?: (artifactId: unknown, opts: LooseRecord) => Promise<LooseRecord>;
    updateRunState?: (runId: string, state: string, patch: LooseRecord) => unknown;
    saveArtifact?: (artifact: LooseRecord) => unknown;
  } | null;
  serverEgressProxy?: { narrowRunAllowedDomains?: (runId: string, domains: string[]) => unknown } | null;
  serverCredentialBroker?: {
    isReady?: () => boolean;
    declassifyIfcSummary?: (params: LooseRecord) => Promise<(LooseRecord & { ok?: boolean; error?: string; dlpReason?: string; redactedCategories?: string[]; redactionsCount?: number; safeSummary?: string; declassification?: LooseRecord }) | null>;
  } | null;
  src: LooseRecord & { loopGuardState?: { lowGainState?: unknown; loopRecoveryAttempted?: unknown } };
  requestedPrimaryModel: string;
  requestedLevel: string;
  threadRole: string;
  roleFallbackModels: string[];
  systemInstruction: string;
  workerOffset: number;
  maxRounds: number;
  turnTaintedReasons: string[];
  wsId: string;
  wsCtx?: { kgStore?: { queryEpisodicTimeline?: (params: LooseRecord) => Promise<LooseRecord> } | null } | null;
  wsMcpRegistry: {
    readSharedContext?: (uri: string, opts: LooseRecord) => LooseRecord & { ok?: boolean; versionedUri?: string; mode?: string; returnedChars?: number; error?: string; blocked?: boolean };
    discoverToolsForRun: (params: LooseRecord) => Promise<{
      scoringBackend?: string;
      declarations: Array<BatchFunctionCall & LooseRecord>;
      toolLookup: Map<string, LooseRecord & { connector?: { id?: string }; accessLevel?: string }>;
      activatedTools: Array<{ qualifiedName?: string; rawName?: string; serverId?: string; accessLevel?: string; score?: number }>;
      matchedResources: unknown[];
    }>;
    recordToolTransition: (params: LooseRecord) => unknown;
  };
  userIntentText: string;
  activePack: { id: string };
  visualArtifactsEnabled: boolean;
  scopedTools: { scope: unknown };
  mcpBundle: { toolLookup: Map<string, LooseRecord & { tool?: { name?: string }; connector?: { id?: string; builtIn?: boolean; transport?: string }; accessLevel?: string }> };
  usedMcpTools: string[];
  toolDecls: Array<LooseRecord & { name?: string }>;
  toolCtx: LooseRecord & {
    allowedConnectors: string[];
    ephemeralArtifacts?: Map<string, string>;
    ifcState?: { ambientLabel?: { confidentiality?: string; integrity?: string } } & LooseRecord;
    dispatchClientTool?: ((approval: unknown) => Promise<{ approved?: boolean; sandboxResult?: unknown; error?: string } | null>) | null;
  };
  legoTrajectory: { recordToolStep: (step: LooseRecord) => unknown };
  deriveLegoTestOutcome: (name: string, args: LooseRecord | null | undefined, res: LooseRecord | null | undefined) => unknown;
  loopVars: BatchLoopVars;
}

interface ExecuteCallBatchRunArgs {
  calls: BatchCallEntry[];
  round: number;
  isFirstResumed?: boolean;
  completedResponseParts?: LooseRecord[];
  forceDecision?: (LooseRecord & { approved?: boolean; approvalId?: string; progentAuthorized?: boolean; credentialAuthorized?: boolean; entryId?: string; args?: unknown; choiceApplied?: boolean; selectedChoice?: unknown; reverseCheckpointResolved?: boolean; formAction?: string; formContent?: unknown; previewReceipt?: unknown; commitDigestSha256?: string; confirmEditedArgs?: boolean; sandboxResult?: unknown }) | null;
  activeContents: LooseRecord[];
  compactionSummary?: string;
  modelMeta?: { model?: string; thinkingLevel?: string; [key: string]: unknown } | null;
  repeatDetector: BatchRepeatDetector;
}

export function createExecuteCallBatch({
  deps,
  runExpressSingleToolCall,
  decision: _decision,
  workspaceTokens: _workspaceTokens,
  callbacks,
  isAborted,
  registerController,
  localEdge,
  serverRunStore,
  serverEgressProxy,
  serverCredentialBroker,
  src,
  requestedPrimaryModel,
  requestedLevel,
  threadRole,
  roleFallbackModels,
  systemInstruction,
  workerOffset,
  maxRounds,
  turnTaintedReasons,
  wsId,
  wsCtx,
  wsMcpRegistry,
  userIntentText,
  activePack,
  visualArtifactsEnabled,
  scopedTools,
  mcpBundle,
  usedMcpTools,
  toolDecls,
  toolCtx,
  legoTrajectory,
  deriveLegoTestOutcome,
  loopVars,
}: ExecuteCallBatchParams) {
  return async ({ calls, round: curRound, isFirstResumed, completedResponseParts: compParts, forceDecision: batchDecision, activeContents: batchContents, compactionSummary: batchSummary, modelMeta, repeatDetector }: ExecuteCallBatchRunArgs) => {
                toolCtx.currentRound = curRound;
                if (modelMeta)
                    loopVars.lastMeta = modelMeta;
                if (typeof batchSummary === 'string')
                    loopVars.latestCompactionSummary = batchSummary;
                const responseParts = Array.isArray(compParts) ? [...compParts] : [];
                const baseStepOffset = Array.isArray(compParts) ? compParts.length : 0;
                const pauseCtrl = new AbortController();
                loopVars.activeAbortCtrl = pauseCtrl;
                registerController(pauseCtrl);
                try {
                    for (let callIdx = 0; callIdx < calls.length; callIdx++) {
                        if (isAborted()) {
                            return { paused: false, responseParts };
                        }
                        const rawEntry = calls[callIdx];
                        const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
                        const callStepSeq = Math.max(0, Number(curRound || 0) * 1000 + baseStepOffset + callIdx);
                        const isFirstResumedCall = Boolean(isFirstResumed && callIdx === 0 && batchDecision);
                        if (fc.name !== 'read_run_artifact' &&
                            fc.name !== 'restore_tool_output' &&
                            fc.name !== 'declassify_run_artifact' &&
                            fc.name !== 'narrow_run_policy' &&
                            fc.name !== 'start_focus' &&
                            fc.name !== 'complete_focus' &&
                            fc.name !== 'checkpoint_focus' &&
                            fc.name !== 'consolidate_phase' &&
                            fc.name !== 'query_episodic_timeline' &&
                            fc.name !== 'ptc_exec' &&
                            !isToolAllowedByConnectors(fc.name, toolCtx.allowedConnectors, mcpBundle)) {
                            const cid = fc.id || makeThreadUid('tc');
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args,
                                status: 'error',
                                summary: `Blocked by routine connector scope (${toolCtx.allowedConnectors.join(', ')})`,
                                layerLabel: 'Scope Guard',
                                durationMs: 0,
                                addedCiteKeys: [],
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: { result: { error: `Tool "${fc.name}" is outside this routine's allowedConnectors scope.` } },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'narrow_run_policy') {
                            const cid = fc.id || makeThreadUid('tc');
                            const deltaArgs = fc.args && typeof fc.args === 'object' ? fc.args : {};
                            const reasonText = String(deltaArgs.reason || 'Agent-requested Progent monotonic narrowing').slice(0, 220);
                            const runIdStr = typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined;
                            const runValid = isValidAgentRunId(runIdStr);
                            const narrowOut = runValid && serverRunStore?.narrowRunProgentPolicy
                                ? serverRunStore.narrowRunProgentPolicy(String(runIdStr), deltaArgs, {
                                    actor: 'agent',
                                    reason: reasonText,
                                    round: curRound,
                                })
                                : narrowProgentPolicy(
                                    toolCtx.progentPolicy && typeof toolCtx.progentPolicy === 'object'
                                        ? (toolCtx.progentPolicy as Parameters<typeof narrowProgentPolicy>[0])
                                        : null,
                                    deltaArgs,
                                    {
                                        actor: 'agent',
                                        reason: reasonText,
                                        strictRejectWidening: true,
                                    }
                                );
                            if (!narrowOut?.ok) {
                                callbacks.onToolEvent?.({
                                    id: cid,
                                    name: fc.name,
                                    args: deltaArgs,
                                    status: 'error',
                                    summary: String(narrowOut?.error || 'Widening rejected').slice(0, 140),
                                    layerLabel: 'Progent Guard · Widening Rejected',
                                    durationMs: 1,
                                    addedCiteKeys: [],
                                });
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc.id ? { id: fc.id } : {}),
                                        name: fc.name,
                                        response: {
                                            result: {
                                                ok: false,
                                                widenedAttempted: Boolean(narrowOut?.widenedAttempted),
                                                rejectedWidenings: narrowOut?.rejectedWidenings || [],
                                                error: narrowOut?.error || 'Progent rejected policy widening attempt.',
                                            },
                                        },
                                    },
                                });
                                continue;
                            }
                            const narrowedPolicy = narrowOut.policy;
                            if (!narrowedPolicy) {
                                continue;
                            }
                            toolCtx.progentPolicy = narrowedPolicy;
                            if (toolCtx.runId &&
                                serverEgressProxy?.narrowRunAllowedDomains &&
                                Array.isArray(narrowedPolicy.allowedDomains)) {
                                serverEgressProxy.narrowRunAllowedDomains(String(toolCtx.runId), narrowedPolicy.allowedDomains);
                            }
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: deltaArgs,
                                status: 'done',
                                summary: `Narrowed Progent policy (rev ${narrowedPolicy.revision}): ${reasonText.slice(0, 90)}`,
                                layerLabel: 'Progent Guard · Narrowed',
                                durationMs: 1,
                                addedCiteKeys: [],
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: {
                                        result: {
                                            ok: true,
                                            revision: narrowedPolicy.revision,
                                            policyDigestSha256: narrowedPolicy.policyDigestSha256,
                                            policy: narrowedPolicy,
                                        },
                                    },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'query_episodic_timeline') {
                            const cid = fc.id || makeThreadUid('tc');
                            const t0 = Date.now();
                            const args = fc.args && typeof fc.args === 'object' ? fc.args : {};
                            const kgStore = wsCtx?.kgStore || localEdge?.kgStore || null;
                            let timelineRes: LooseRecord & { ok: boolean; error?: string; timeline?: unknown[]; hopsExecuted?: number; trajectory?: { status?: string } };
                            if (!kgStore || typeof kgStore.queryEpisodicTimeline !== 'function') {
                                timelineRes = { ok: false, error: 'Episodic knowledge graph store is not initialized.' };
                            }
                            else {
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
                                timelineRes = { ok: true, ...resObj };
                            }
                            const epCount = timelineRes?.timeline?.length || 0;
                            const hops = timelineRes?.hopsExecuted || 0;
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args,
                                status: timelineRes.ok ? 'done' : 'error',
                                summary: timelineRes.ok
                                    ? `REMem ${hops}-hop traversal: ${epCount} event(s), status=${timelineRes.trajectory?.status || 'observed'}`
                                    : String(timelineRes.error || 'Timeline query failed'),
                                layerLabel: 'REMem · Episodic Timeline',
                                durationMs: Date.now() - t0,
                                addedCiteKeys: [],
                            });
                            if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && serverRunStore) {
                                serverRunStore.appendStep(String(toolCtx.runId), {
                                    round: curRound,
                                    kind: 'kg_timeline',
                                    toolName: fc.name,
                                    status: timelineRes.ok ? 'done' : 'error',
                                    summary: timelineRes.ok
                                        ? `REMem ${hops}-hop traversal (${epCount} events)`
                                        : String(timelineRes.error || 'Timeline query failed'),
                                });
                            }
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: { result: timelineRes },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'read_run_artifact') {
                            const cid = fc.id || makeThreadUid('tc');
                            const capGuard = guardQuarantinedArtifactRead({
                                artifactId: typeof fc.args?.artifactId === 'string' ? fc.args.artifactId : undefined,
                                capabilityVars: toolCtx.capabilityVars,
                            });
                            if (capGuard.blocked) {
                                callbacks.onToolEvent?.({
                                    id: cid,
                                    name: fc.name,
                                    args: fc.args || {},
                                    status: 'error',
                                    summary: `Blocked quarantined read (${capGuard.varId || fc.args?.artifactId || 'capart'})`,
                                    layerLabel: 'CaMeL Guard · Quarantined Artifact',
                                    durationMs: 0,
                                    addedCiteKeys: [],
                                });
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc.id ? { id: fc.id } : {}),
                                        name: fc.name,
                                        response: { result: capGuard.result },
                                    },
                                });
                                continue;
                            }
                            const artRes = serverRunStore
                                ? serverRunStore.getArtifact(fc.args?.artifactId, {
                                    runId: toolCtx.runId,
                                    offsetChars: fc.args?.offsetChars,
                                    maxChars: fc.args?.maxChars,
                                })
                                : { ok: false, error: 'Run store unavailable.' };
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: artRes.ok ? 'done' : 'error',
                                summary: artRes.ok
                                    ? `Read artifact ${artRes.artifactId} (${artRes.returnedChars}/${artRes.totalBytes} chars)`
                                    : String(artRes.error || 'Artifact not found'),
                                layerLabel: 'Context · Run Artifact',
                                durationMs: 1,
                                addedCiteKeys: [],
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: { result: artRes },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'restore_tool_output') {
                            const cid = fc.id || makeThreadUid('dtoc');
                            const t0 = Date.now();
                            const res = await resolveDtocRestoration({
                                dtocState: loopVars.latestDtocState,
                                args: fc.args || {},
                                fetchArtifactFn: (artId: string, opts?: LooseRecord) => serverRunStore?.getArtifactAsync
                                    ? serverRunStore.getArtifactAsync(artId, opts || {})
                                    : serverRunStore?.getArtifact?.(artId, opts || {}),
                                capabilityVars: toolCtx.capabilityVars,
                                runId: typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined,
                                currentRound: curRound,
                            });
                            loopVars.latestDtocState = normalizeDtocState(res.dtocState || loopVars.latestDtocState);
                            toolCtx.dtocState = loopVars.latestDtocState;
                            const { dtocState: _omitDtocState, ...pubRes } = res;
                            const pubRec = pubRes as LooseRecord;
                            const pubIfcLabel = typeof pubRec.ifcLabel === 'string' ? pubRec.ifcLabel : '';
                            if (pubRes.ok && toolCtx.ifcState && pubIfcLabel) {
                                toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
                                    round: curRound,
                                    role: 'tool',
                                    toolName: fc.name,
                                    callId: cid,
                                    label: pubIfcLabel,
                                });
                            }
                            const pubBlocked = Boolean(pubRec.blocked);
                            const summaryText = pubRes.ok
                                ? `Restored ${String(pubRec.placeholderId || pubRec.artifactId || '')} (${String(pubRec.mode || '')}, ${String(pubRec.returnedChars ?? 0)} chars)`
                                : String(pubRec.error || 'DTOC restoration blocked');
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: pubRes.ok ? 'done' : 'error',
                                summary: summaryText,
                                layerLabel: pubBlocked ? 'CaMeL Guard · Quarantined Artifact' : 'DTOC · Restore Placeholder',
                                durationMs: Date.now() - t0,
                                addedCiteKeys: [],
                            });
                            if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && serverRunStore) {
                                serverRunStore.appendStep?.(String(toolCtx.runId), {
                                    round: curRound,
                                    kind: 'dtoc_restore',
                                    toolName: fc.name,
                                    status: pubRes.ok ? 'done' : (pubBlocked ? 'blocked' : 'error'),
                                    summary: summaryText.slice(0, 200),
                                });
                                serverRunStore.updateRunState?.(String(toolCtx.runId), 'running', {
                                    dtocState: loopVars.latestDtocState,
                                });
                            }
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: { result: pubRes },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'scs_read') {
                            const cid = fc.id || makeThreadUid('scs');
                            const t0 = Date.now();
                            const scsUriArg = String(fc.args?.uri || '').trim();
                            const readRes = wsMcpRegistry?.readSharedContext
                                ? wsMcpRegistry.readSharedContext(scsUriArg, {
                                    ...(fc.args && typeof fc.args === 'object' ? fc.args : {}),
                                    allowQuarantined: false,
                                })
                                : { ok: false, error: 'Shared Context Store unavailable.' };
                            const summaryText = readRes.ok
                                ? `Read ${readRes.versionedUri || scsUriArg} (${readRes.mode || 'window'}, ${readRes.returnedChars || 0} chars)`
                                : String(readRes.error || 'SCS read failed');
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: readRes.ok ? 'done' : 'error',
                                summary: summaryText,
                                layerLabel: readRes.blocked ? 'CaMeL Guard · Quarantined SCS Pointer' : 'SCS · Shared Context Pointer',
                                durationMs: Date.now() - t0,
                                addedCiteKeys: [],
                            });
                            if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && serverRunStore) {
                                serverRunStore.appendStep?.(String(toolCtx.runId), {
                                    round: curRound,
                                    kind: 'scs_read',
                                    toolName: fc.name,
                                    status: readRes.ok ? 'done' : (readRes.blocked ? 'blocked' : 'error'),
                                    summary: summaryText.slice(0, 200),
                                });
                            }
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: { result: readRes },
                                },
                            });
                            continue;
                        }
                        if (fc.name === 'declassify_run_artifact') {
                            const cid = fc.id || makeThreadUid('tc');
                            const sourceArtifactId = String(fc.args?.artifactId || '').trim();
                            const requestedSummary = String(fc.args?.summary || '').trim();
                            const targetConf = String(fc.args?.targetConfidentiality || 'external_connector').trim();
                            const reasonText = String(fc.args?.reason || 'Redacted safe summary declassification').trim().slice(0, 220);
                            let sourceText = '';
                            let sourceConf = toolCtx.ifcState?.ambientLabel?.confidentiality || 'private_workspace';
                            let sourceInteg = toolCtx.ifcState?.ambientLabel?.integrity || 'trusted_internal';
                            if (sourceArtifactId) {
                                const ephText = await deps.toolApproval.resolveExpressCapabilityArtifactText(sourceArtifactId, toolCtx);
                                if (ephText)
                                    sourceText = ephText;
                                const artMetaRes = serverRunStore?.getArtifact?.(sourceArtifactId, {
                                    runId: toolCtx.runId,
                                    offsetChars: 0,
                                    maxChars: 24_000,
                                });
                                if (artMetaRes?.ok) {
                                    if (!sourceText && artMetaRes.content)
                                        sourceText = artMetaRes.content;
                                    sourceConf = artMetaRes.confidentiality || sourceConf;
                                    sourceInteg = artMetaRes.integrity || sourceInteg;
                                }
                            }
                            const textToRedact = requestedSummary || sourceText;
                            if (!textToRedact) {
                                const errRes = { ok: false, error: 'Provide summary text or a valid artifactId to declassify.' };
                                callbacks.onToolEvent?.({
                                    id: cid,
                                    name: fc.name,
                                    args: fc.args || {},
                                    status: 'error',
                                    summary: errRes.error,
                                    layerLabel: 'Fides IFC · Declassify',
                                    durationMs: 1,
                                    addedCiteKeys: [],
                                });
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc.id ? { id: fc.id } : {}),
                                        name: fc.name,
                                        response: { result: errRes },
                                    },
                                });
                                continue;
                            }
                            let brokerDecl = null;
                            if (serverCredentialBroker?.isReady?.() && typeof serverCredentialBroker.declassifyIfcSummary === 'function') {
                                brokerDecl = await serverCredentialBroker
                                    .declassifyIfcSummary({
                                    text: textToRedact,
                                    sourceArtifactId,
                                    fromConfidentiality: sourceConf,
                                    toConfidentiality: targetConf,
                                    preservedIntegrity: sourceInteg,
                                    reason: reasonText,
                                    scope: 'safe_summary_context',
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                })
                                    .catch(() => null);
                            }
                            const localDecl = brokerDecl || redactTextForSafeDeclassification(textToRedact, { redactPii: true });
                            const localDeclRec = localDecl as LooseRecord;
                            if (!localDecl.ok) {
                                const blockErr = {
                                    ok: false,
                                    blocked: true,
                                    error: String(localDeclRec.error || localDecl.dlpReason || 'Declassification blocked due to residual sensitive credentials.'),
                                    redactedCategories: localDecl.redactedCategories || [],
                                };
                                callbacks.onToolEvent?.({
                                    id: cid,
                                    name: fc.name,
                                    args: fc.args || {},
                                    status: 'error',
                                    summary: blockErr.error.slice(0, 120),
                                    layerLabel: 'Fides IFC · Declassify Blocked',
                                    durationMs: 1,
                                    addedCiteKeys: [],
                                });
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc.id ? { id: fc.id } : {}),
                                        name: fc.name,
                                        response: { result: blockErr },
                                    },
                                });
                                continue;
                            }
                            const derivedId = `artdecl_${makeThreadUid('d').replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 64);
                            const declRecRaw = brokerDecl?.declassification
                                ? { ...brokerDecl.declassification, derivedArtifactId: derivedId, scope: 'safe_summary_context' }
                                : buildIfcDeclassificationRecord({
                                    sourceArtifactId,
                                    derivedArtifactId: derivedId,
                                    fromConfidentiality: sourceConf,
                                    toConfidentiality: targetConf,
                                    preservedIntegrity: sourceInteg,
                                    scope: 'safe_summary_context',
                                    authorizedBy: 'dlp_redactor',
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                    reason: reasonText,
                                    redactionsCount: localDecl.redactionsCount || 0,
                                });
                            const declRec: LooseRecord = declRecRaw && typeof declRecRaw === 'object' ? (declRecRaw as LooseRecord) : {};
                            const declToConf = String(declRec.toConfidentiality || targetConf);
                            const declPreservedInteg = String(declRec.preservedIntegrity || sourceInteg);
                            const declId = typeof declRec.declassificationId === 'string' ? declRec.declassificationId : '';
                            if (toolCtx.ephemeralArtifacts instanceof Map) {
                                toolCtx.ephemeralArtifacts.set(derivedId, String(localDecl.safeSummary || ''));
                            }
                            if (typeof serverRunStore?.saveArtifact === 'function') {
                                try {
                                    serverRunStore.saveArtifact({
                                        artifactId: derivedId,
                                        runId: toolCtx.runId || toolCtx.jobId || 'express-ephemeral',
                                        workspaceId: wsId,
                                        toolName: 'declassify_run_artifact',
                                        round: curRound,
                                        content: localDecl.safeSummary,
                                        confidentiality: declToConf,
                                        integrity: declPreservedInteg,
                                        ifcMeta: {
                                            declassificationId: declId,
                                            sourceArtifactId,
                                            declassifiedFrom: sourceConf,
                                            redactionsCount: localDecl.redactionsCount || 0,
                                            redactedCategories: localDecl.redactedCategories || [],
                                        },
                                    });
                                }
                                catch (err) {
                                    console.warn('[chat-loop] local declassification trace write failed:', err instanceof Error ? err.message : String(err));
                                }
                            }
                            toolCtx.ifcState = addIfcDeclassificationToState(toolCtx.ifcState, declRecRaw ? declRec : undefined);
                            if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && serverRunStore) {
                                serverRunStore.appendStep(String(toolCtx.runId), {
                                    round: curRound,
                                    kind: 'ifc_declassify',
                                    toolName: fc.name,
                                    status: 'done',
                                    summary: `Declassified ${derivedId} -> ${declToConf} (${localDecl.redactionsCount || 0} redaction(s))`,
                                });
                            }
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: 'done',
                                summary: `Declassified ${derivedId} (${localDecl.redactionsCount || 0} redacted) -> ${declToConf}`,
                                layerLabel: 'Fides IFC · Declassified',
                                durationMs: 2,
                                addedCiteKeys: [],
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: {
                                        result: {
                                            ok: true,
                                            derivedArtifactId: derivedId,
                                            declassificationId: declId,
                                            confidentiality: declToConf,
                                            integrity: declPreservedInteg,
                                            redactionsCount: localDecl.redactionsCount || 0,
                                            redactedCategories: localDecl.redactedCategories || [],
                                            safeSummary: localDecl.safeSummary,
                                        },
                                    },
                                },
                            });
                            continue;
                        }
                        if (fc.name === MCP_DISCOVER_TOOL_NAME) {
                            const cid = fc.id || makeThreadUid('tc');
                            const dt0 = Date.now();
                            if (threadRole === 'side' || !isToolAllowedByConnectors(MCP_DISCOVER_TOOL_NAME, toolCtx.allowedConnectors, mcpBundle)) {
                                callbacks.onToolEvent?.({
                                    id: cid,
                                    name: fc.name,
                                    args: fc.args || {},
                                    status: 'error',
                                    summary: 'Blocked by thread/connector scope',
                                    layerLabel: 'MCP · Semantic Discovery',
                                    durationMs: 0,
                                    addedCiteKeys: [],
                                });
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc.id ? { id: fc.id } : {}),
                                        name: fc.name,
                                        response: { result: { ok: false, error: 'MCP tool discovery is disabled for this thread scope.' } },
                                    },
                                });
                                continue;
                            }
                            const excludeTools = Array.from(mcpBundle.toolLookup.keys());
                            const disc = await wsMcpRegistry.discoverToolsForRun({
                                query: String(fc.args?.query || userIntentText),
                                connectorId: String(fc.args?.connectorId || ''),
                                role: threadRole,
                                excludeTools,
                                usedTools: usedMcpTools,
                                limit: fc.args?.limit,
                            });
                            const existingNames = new Set(toolDecls.map((d) => d?.name).filter(Boolean));
                            const newlyActivated = [];
                            for (const decl of disc.declarations) {
                                if (!decl?.name || decl.name === MCP_DISCOVER_TOOL_NAME)
                                    continue;
                                const lookupCandidate = disc.toolLookup.get(decl.name);
                                if (!visualArtifactsEnabled && isStudyArtifactWidgetToolName(decl.name, lookupCandidate))
                                    continue;
                                const candidateBundle = { toolLookup: new Map([[decl.name, lookupCandidate]]) };
                                if (!isToolAllowedByConnectors(decl.name, toolCtx.allowedConnectors, candidateBundle))
                                    continue;
                                if (lookupCandidate)
                                    mcpBundle.toolLookup.set(decl.name, lookupCandidate);
                                if (!existingNames.has(decl.name)) {
                                    existingNames.add(decl.name);
                                    toolDecls.push(decl);
                                }
                                const meta = disc.activatedTools.find((a) => a.qualifiedName === decl.name);
                                newlyActivated.push({
                                    qualifiedName: decl.name,
                                    toolName: meta?.rawName || decl.name,
                                    serverId: meta?.serverId || lookupCandidate?.connector?.id || '',
                                    accessLevel: meta?.accessLevel || lookupCandidate?.accessLevel || 'read',
                                    score: meta?.score || 0,
                                });
                            }
                            const discSummary = newlyActivated.length
                                ? `Activated ${newlyActivated.length} tool(s): ${newlyActivated.map(a => a.toolName).join(', ')}`
                                : 'No additional unactivated MCP tools matched this query.';
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: 'done',
                                summary: discSummary.slice(0, 140),
                                layerLabel: `MCP · ${disc.scoringBackend === 'hybrid_embeddings' ? 'Hybrid Discovery' : 'BM25 Discovery'}`,
                                durationMs: Date.now() - dt0,
                                addedCiteKeys: [],
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: {
                                        result: {
                                            ok: true,
                                            scoringBackend: disc.scoringBackend,
                                            activatedCount: newlyActivated.length,
                                            activatedTools: newlyActivated,
                                            matchedResources: disc.matchedResources.slice(0, 5),
                                        },
                                    },
                                },
                            });
                            continue;
                        }
                        const pauseMidCallForApproval = async (
                            approvalObj: LooseRecord & { question?: unknown; pendingToolAction?: LooseRecord & { callId?: string } },
                            pendingCallMetaObj: unknown,
                            remainingCallsArr: BatchFunctionCall[],
                            eventCallId: string,
                            eventFc: BatchFunctionCall,
                            isCheckpoint: boolean,
                        ) => {
                            const evtMsg = isCheckpoint
                                ? String(approvalObj?.question || 'Server input checkpoint required')
                                : `Chromium unavailable · Approve HTTP fallback for ${String(eventFc?.args?.url || '').slice(0, 64)}`;
                            callbacks.onToolEvent?.({
                                id: approvalObj?.pendingToolAction?.callId || eventCallId,
                                name: eventFc?.name,
                                args: eventFc?.args,
                                status: 'waiting_approval',
                                summary: evtMsg.slice(0, 140),
                                layerLabel: isCheckpoint ? 'MCP Checkpoint · Input Required' : 'Browser Guard · HTTP Fallback Gate',
                                durationMs: 0,
                                addedCiteKeys: [],
                            });
                            await callbacks.onToolApproval?.({
                                approval: approvalObj,
                                loopState: {
                                    model: loopVars.lastMeta.model,
                                    thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                    requestedLevel,
                                    requestedPrimaryModel,
                                    fallbackModels: roleFallbackModels,
                                    threadRole,
                                    topicScope: src.topicScope || '',
                                    preferArtifact: Boolean(src.preferArtifact),
                                    visualArtifacts: visualArtifactsEnabled,
                                    filterEnabled: src.filterEnabled !== false,
                                    allowedConnectors: scopedTools.scope,
                                    taintedReasons: turnTaintedReasons,
                                    workspaceId: toolCtx.workspaceId,
                                    domainPackId: activePack.id,
                                    sandboxMode: toolCtx.sandboxMode,
                                    sandboxAutoRun: toolCtx.sandboxAutoRun,
                                    sandboxHasOpenTab: toolCtx.sandboxHasOpenTab,
                                    preferredRuntime: toolCtx.preferredRuntime,
                                    isAutonomous: toolCtx.isAutonomous,
                                    isBackground: toolCtx.isBackground,
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                    threadId: toolCtx.threadId,
                                    systemInstruction,
                                    loopContents: batchContents,
                                    compactionSummary: loopVars.latestCompactionSummary,
                                    recapGraph: loopVars.latestRecapGraph,
                                    focusState: loopVars.latestFocusState,
                                    dtocState: loopVars.latestDtocState,
                                    contextIndex: loopVars.latestContextIndex,
                                    ...(loopVars.latestSelfHealingState ? { selfHealingState: loopVars.latestSelfHealingState } : {}),
                                    workspaceTokens: sanitizeCheckpointTokens(toolCtx.workspaceTokens),
                                    pendingToolAction: approvalObj?.pendingToolAction || null,
                                    pendingCall: pendingCallMetaObj,
                                    remainingCalls: remainingCallsArr,
                                    completedResponseParts: responseParts,
                                    citedSources: toolCtx.citedSources,
                                    capabilityVars: toolCtx.capabilityVars,
                                    ptcState: toolCtx.ptcState,
                                    ifcState: toolCtx.ifcState,
                                    progentPolicy: toolCtx.progentPolicy,
                                    racState: toolCtx.racState,
                                    recentCallSignatures: repeatDetector.getHistory(),
                                    loopGuardState: {
                                        repeatState: repeatDetector.exportState?.() || null,
                                        lowGainState: src.loopGuardState?.lowGainState || null,
                                        loopRecoveryAttempted: Boolean(src.loopGuardState?.loopRecoveryAttempted),
                                    },
                                    round: curRound,
                                    maxRounds,
                                },
                            });
                            loopVars.pausedResult = { paused: true, pausedForApproval: true, approval: approvalObj };
                            return loopVars.pausedResult;
                        };
                        if (isFirstResumedCall && batchDecision) {
                            const pendingCategory = rawEntry?.category || '';
                            const firstOut = await runExpressSingleToolCall({
                                fc,
                                mcpLookup: mcpBundle.toolLookup,
                                toolCtx,
                                callbacks,
                                stepSeq: callStepSeq,
                                forceMcpDecision: {
                                    approved: Boolean(batchDecision.approved),
                                    approvalId: String(batchDecision.approvalId || ''),
                                    allowHttpFallback: Boolean(batchDecision.approved && pendingCategory === 'browser_http_fallback'),
                                    progentAuthorized: Boolean(batchDecision.approved && batchDecision.progentAuthorized),
                                    credentialAuthorized: Boolean(batchDecision.credentialAuthorized),
                                    entryId: String(batchDecision.entryId || ''),
                                    args: batchDecision.args,
                                    choiceApplied: Boolean(batchDecision.choiceApplied),
                                    selectedChoice: batchDecision.selectedChoice || null,
                                    reverseCheckpointResolved: Boolean(batchDecision.reverseCheckpointResolved || pendingCategory === 'mcp_reverse_checkpoint'),
                                    formAction: batchDecision.formAction || (batchDecision.approved ? 'accept' : 'decline'),
                                    formContent: batchDecision.formContent ?? null,
                                    checkpointEnvelope: rawEntry?.checkpointEnvelope || rawEntry?.pendingToolAction?.checkpointEnvelope || null,
                                    pendingToolAction: rawEntry?.pendingToolAction || null,
                                    previewReceipt: batchDecision.previewReceipt || rawEntry?.pendingToolAction?.previewReceipt || null,
                                    commitDigestSha256: String(batchDecision.commitDigestSha256 || ''),
                                    confirmEditedArgs: Boolean(batchDecision.confirmEditedArgs),
                                    sandboxResult: batchDecision.sandboxResult,
                                },
                            });
                            const midApproval = firstOut?.reverseCheckpointNeeded || firstOut?.httpFallbackApprovalNeeded;
                            if (midApproval) {
                                const remainingOnResume = calls.slice(callIdx + 1).map((c) => (c?.fc ? c.fc : c));
                                const resumeCallId = String(rawEntry?.callId || fc.id || makeThreadUid('tc'));
                                return await pauseMidCallForApproval(midApproval, firstOut.pendingCallMeta, remainingOnResume, resumeCallId, fc, Boolean(firstOut?.reverseCheckpointNeeded));
                            }
                            if (firstOut?.responsePart)
                                responseParts.push(firstOut.responsePart);
                            if (firstOut?.takeoverPaused) {
                                const takeoverCp = buildLoopCheckpoint({
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                    kind: 'chat',
                                    threadId: toolCtx.threadId,
                                    model: loopVars.lastMeta.model,
                                    requestedPrimaryModel,
                                    thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                    requestedLevel,
                                    workerOffset,
                                    threadRole,
                                    topicScope: src.topicScope || '',
                                    preferArtifact: Boolean(src.preferArtifact),
                                    visualArtifacts: visualArtifactsEnabled,
                                    filterEnabled: src.filterEnabled !== false,
                                    allowedConnectors: scopedTools.scope,
                                    systemInstruction,
                                    loopContents: [...batchContents, { role: 'user', parts: responseParts }],
                                    compactionSummary: loopVars.latestCompactionSummary,
                                    recapGraph: loopVars.latestRecapGraph,
                                    focusState: loopVars.latestFocusState,
                                    dtocState: loopVars.latestDtocState,
                                    contextIndex: loopVars.latestContextIndex,
                                    ...(loopVars.latestSelfHealingState ? { selfHealingState: loopVars.latestSelfHealingState } : {}),
                                    citedSources: toolCtx.citedSources,
                                    taintedReasons: turnTaintedReasons,
                                    capabilityVars: toolCtx.capabilityVars,
                                    ptcState: toolCtx.ptcState,
                                    ifcState: toolCtx.ifcState,
                                    progentPolicy: toolCtx.progentPolicy,
                                    racState: toolCtx.racState,
                                    recentCallSignatures: repeatDetector.getHistory(),
                                    loopGuardState: {
                                        repeatState: repeatDetector.exportState?.() || null,
                                        lowGainState: src.loopGuardState?.lowGainState || null,
                                        loopRecoveryAttempted: Boolean(src.loopGuardState?.loopRecoveryAttempted),
                                    },
                                    workspaceId: toolCtx.workspaceId,
                                    domainPackId: activePack.id,
                                    sandboxMode: toolCtx.sandboxMode,
                                    isAutonomous: toolCtx.isAutonomous,
                                    isBackground: toolCtx.isBackground,
                                    round: curRound + 1,
                                    maxRounds,
                                    sliceRounds: src.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS,
                                    fallbackModels: roleFallbackModels,
                                });
                                await callbacks.onBrowserTakeoverPaused?.({
                                    ...firstOut.takeoverPaused,
                                    checkpoint: takeoverCp,
                                    model: loopVars.lastMeta.model,
                                    thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                    round: curRound + 1,
                                });
                                loopVars.pausedResult = { paused: true, pausedForTakeover: true };
                                return loopVars.pausedResult;
                            }
                            continue;
                        }
                        const approvalGate = await deps.toolApproval.checkToolRequiresApproval(fc, mcpBundle, toolCtx);
                        const callId = approvalGate.callId || fc.id || makeThreadUid('tc');
                        if (approvalGate.blockedByDlp) {
                            if (approvalGate.racBlocked && toolCtx?.racState) {
                                const blockedEntry = mcpBundle.toolLookup.get(fc.name);
                                toolCtx.racState = commitRacStepOutcome(
                                    toolCtx.racState as Parameters<typeof commitRacStepOutcome>[0],
                                    {
                                    toolName: fc.name,
                                    rawToolName: blockedEntry?.tool?.name || fc.name,
                                    args: fc.args || {},
                                    connectorId: blockedEntry?.connector?.id || '',
                                    accessLevel: blockedEntry ? blockedEntry.accessLevel : 'read',
                                    builtIn: Boolean(blockedEntry?.connector?.builtIn || blockedEntry?.connector?.transport === 'builtin'),
                                    transport: blockedEntry?.connector?.transport || '',
                                    round: curRound,
                                    ok: false,
                                    blocked: true,
                                    violationKind: approvalGate.racViolationKind || 'authorization_drift_step_up',
                                    reason: approvalGate.dlp?.blockReason || approvalGate.eventSummary || 'Blocked by RAC lineage',
                                });
                            }
                            callbacks.onToolEvent?.({
                                id: callId,
                                name: fc.name,
                                args: fc.args,
                                status: 'error',
                                summary: approvalGate.eventSummary,
                                layerLabel: approvalGate.layerLabel,
                                durationMs: 0,
                                addedCiteKeys: [],
                            });
                            const dlpReason = approvalGate.dlp?.blockReason || approvalGate.eventSummary || 'Blocked by security guard.';
                            const blockedResPayload = approvalGate.racBlocked
                                ? {
                                    error: dlpReason,
                                    racBlocked: true,
                                    racViolationKind: approvalGate.racViolationKind || '',
                                    racRuleId: approvalGate.racRuleId || '',
                                }
                                : approvalGate.autoModeBlocked
                                    ? {
                                        error: dlpReason,
                                        autoModeBlocked: true,
                                        autoModeVerdict: approvalGate.autoModeVerdict || null,
                                    }
                                    : { error: dlpReason, dlpBlocked: true };
                            legoTrajectory.recordToolStep({
                                round: curRound,
                                stepSeq: callStepSeq,
                                toolName: fc.name,
                                callId,
                                accessLevel: mcpBundle.toolLookup.get(fc.name)?.accessLevel || (isCodingHitlWriteCall(fc.name, fc.args) ? 'write' : 'read'),
                                args: fc.args,
                                toolResult: blockedResPayload,
                                classifierVerdict: approvalGate.autoModeVerdict
                                    ? { ...approvalGate.autoModeVerdict, strippedBypassFlags: approvalGate.strippedBypassFlags || [] }
                                    : {
                                        decision: 'deny',
                                        category: approvalGate.racBlocked ? 'rac_lineage' : 'dlp',
                                        ruleId: approvalGate.racRuleId || 'dlp_guard',
                                        risk: 'high',
                                        source: 'tool_approval',
                                        strippedBypassFlags: approvalGate.strippedBypassFlags || [],
                                    },
                                routing: { ...loopVars.latestLegoRouting, latencyMs: 0, ok: false },
                            });
                            responseParts.push({
                                functionResponse: {
                                    ...(fc.id ? { id: fc.id } : {}),
                                    name: fc.name,
                                    response: {
                                        result: blockedResPayload,
                                    },
                                },
                            });
                            continue;
                        }
                        if (approvalGate.inlineClientDispatch && typeof toolCtx.dispatchClientTool === 'function') {
                            const inlineT0 = Date.now();
                            callbacks.onToolEvent?.({
                                id: callId,
                                name: fc.name,
                                args: fc.args,
                                status: 'running',
                                summary: approvalGate.eventSummary,
                                layerLabel: approvalGate.layerLabel,
                                durationMs: 0,
                                addedCiteKeys: [],
                            });
                            const wsRes = await toolCtx.dispatchClientTool(approvalGate.approval);
                            if (wsRes && (wsRes.sandboxResult || wsRes.approved !== undefined)) {
                                const execOut = await runExpressSingleToolCall({
                                    fc,
                                    mcpLookup: mcpBundle.toolLookup,
                                    toolCtx,
                                    callbacks,
                                    stepSeq: callStepSeq,
                                    forceMcpDecision: {
                                        approved: wsRes.approved !== false,
                                        sandboxResult: wsRes.sandboxResult || { ok: false, error: wsRes.error || 'WASM error' },
                                    },
                                });
                                const inlineResObj = execOut?.responsePart?.functionResponse?.response?.result;
                                legoTrajectory.recordToolStep({
                                    round: curRound,
                                    stepSeq: callStepSeq,
                                    toolName: fc.name,
                                    callId,
                                    accessLevel: mcpBundle.toolLookup.get(fc.name)?.accessLevel || (isCodingHitlWriteCall(fc.name, fc.args) ? 'write' : 'read'),
                                    args: fc.args,
                                    worktreeEpoch: typeof inlineResObj?.worktreeEpoch === 'number' ? inlineResObj.worktreeEpoch : null,
                                    toolResult: inlineResObj,
                                    classifierVerdict: approvalGate.autoModeVerdict
                                        ? { ...approvalGate.autoModeVerdict, strippedBypassFlags: approvalGate.strippedBypassFlags || [] }
                                        : approvalGate.strippedBypassFlags?.length
                                            ? { decision: 'allow', source: 'auto_mode', strippedBypassFlags: approvalGate.strippedBypassFlags }
                                            : null,
                                    testOutcome: deriveLegoTestOutcome(fc.name, fc.args, inlineResObj),
                                    routing: {
                                        ...loopVars.latestLegoRouting,
                                        latencyMs: Math.max(0, Date.now() - inlineT0),
                                        ok: inlineResObj?.ok !== false,
                                    },
                                });
                                if (execOut?.responsePart)
                                    responseParts.push(execOut.responsePart);
                                continue;
                            }
                        }
                        const remaining = calls.slice(callIdx + 1).map((c) => (c?.fc ? c.fc : c));
                        if (approvalGate.requiresApproval) {
                            callbacks.onToolEvent?.({
                                id: callId,
                                name: fc.name,
                                args: fc.args,
                                status: 'waiting_approval',
                                summary: approvalGate.eventSummary,
                                layerLabel: approvalGate.layerLabel,
                                durationMs: 0,
                                addedCiteKeys: [],
                            });
                            await callbacks.onToolApproval?.({
                                approval: approvalGate.approval,
                                loopState: {
                                    model: loopVars.lastMeta.model,
                                    thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                    requestedLevel,
                                    requestedPrimaryModel,
                                    fallbackModels: roleFallbackModels,
                                    threadRole,
                                    topicScope: src.topicScope || '',
                                    preferArtifact: Boolean(src.preferArtifact),
                                    visualArtifacts: visualArtifactsEnabled,
                                    filterEnabled: src.filterEnabled !== false,
                                    allowedConnectors: scopedTools.scope,
                                    taintedReasons: turnTaintedReasons,
                                    workspaceId: toolCtx.workspaceId,
                                    domainPackId: activePack.id,
                                    sandboxMode: toolCtx.sandboxMode,
                                    sandboxAutoRun: toolCtx.sandboxAutoRun,
                                    sandboxHasOpenTab: toolCtx.sandboxHasOpenTab,
                                    preferredRuntime: toolCtx.preferredRuntime,
                                    isAutonomous: toolCtx.isAutonomous,
                                    isBackground: toolCtx.isBackground,
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                    threadId: toolCtx.threadId,
                                    systemInstruction,
                                    loopContents: batchContents,
                                    compactionSummary: loopVars.latestCompactionSummary,
                                    recapGraph: loopVars.latestRecapGraph,
                                    focusState: loopVars.latestFocusState,
                                    dtocState: loopVars.latestDtocState,
                                    contextIndex: loopVars.latestContextIndex,
                                    ...(loopVars.latestSelfHealingState ? { selfHealingState: loopVars.latestSelfHealingState } : {}),
                                    workspaceTokens: sanitizeCheckpointTokens(toolCtx.workspaceTokens),
                                    pendingToolAction: approvalGate.approval?.pendingToolAction || null,
                                    pendingCall: approvalGate.pendingCallMeta,
                                    remainingCalls: remaining,
                                    completedResponseParts: responseParts,
                                    citedSources: toolCtx.citedSources,
                                    capabilityVars: toolCtx.capabilityVars,
                                    ptcState: toolCtx.ptcState,
                                    ifcState: toolCtx.ifcState,
                                    progentPolicy: toolCtx.progentPolicy,
                                    racState: toolCtx.racState,
                                    recentCallSignatures: repeatDetector.getHistory(),
                                    loopGuardState: {
                                        repeatState: repeatDetector.exportState?.() || null,
                                        lowGainState: src.loopGuardState?.lowGainState || null,
                                        loopRecoveryAttempted: Boolean(src.loopGuardState?.loopRecoveryAttempted),
                                    },
                                    round: curRound,
                                    maxRounds,
                                },
                            });
                            loopVars.pausedResult = { paused: true, pausedForApproval: true, approval: approvalGate.approval };
                            return loopVars.pausedResult;
                        }
                        const callT0 = Date.now();
                        const execOut = await runExpressSingleToolCall({
                            fc,
                            mcpLookup: mcpBundle.toolLookup,
                            toolCtx,
                            callbacks,
                            stepSeq: callStepSeq,
                            forceMcpDecision: approvalGate.autoApprovedByRule
                                ? { approved: true, standingRule: approvalGate.autoApprovedByRule }
                                : null,
                        });
                        const execMidApproval = execOut?.reverseCheckpointNeeded || execOut?.httpFallbackApprovalNeeded;
                        if (execMidApproval) {
                            return await pauseMidCallForApproval(execMidApproval, execOut.pendingCallMeta, remaining, callId, fc, Boolean(execOut?.reverseCheckpointNeeded));
                        }
                        const stepResObj = execOut?.responsePart?.functionResponse?.response?.result;
                        legoTrajectory.recordToolStep({
                            round: curRound,
                            stepSeq: callStepSeq,
                            toolName: fc.name,
                            callId,
                            accessLevel: mcpBundle.toolLookup.get(fc.name)?.accessLevel || (isCodingHitlWriteCall(fc.name, fc.args) ? 'write' : 'read'),
                            args: fc.args,
                            worktreeEpoch: typeof stepResObj?.worktreeEpoch === 'number' ? stepResObj.worktreeEpoch : null,
                            toolResult: stepResObj,
                            classifierVerdict: approvalGate.autoModeVerdict
                                ? { ...approvalGate.autoModeVerdict, strippedBypassFlags: approvalGate.strippedBypassFlags || [] }
                                : approvalGate.strippedBypassFlags?.length
                                    ? { decision: 'allow', source: 'auto_mode', strippedBypassFlags: approvalGate.strippedBypassFlags }
                                    : null,
                            testOutcome: deriveLegoTestOutcome(fc.name, fc.args, stepResObj),
                            routing: {
                                ...loopVars.latestLegoRouting,
                                latencyMs: Math.max(0, Date.now() - callT0),
                                ok: stepResObj?.ok !== false,
                            },
                        });
                        if (execOut?.responsePart) {
                            responseParts.push(execOut.responsePart);
                            if (String(fc.name || '').startsWith('mcp__')) {
                                const callOk = !execOut.responsePart?.functionResponse?.response?.result?.error;
                                usedMcpTools.push(fc.name);
                                if (loopVars.lastUsedMcpTool && loopVars.lastUsedMcpTool !== fc.name) {
                                    wsMcpRegistry.recordToolTransition({
                                        role: threadRole,
                                        prevTool: loopVars.lastUsedMcpTool,
                                        nextTool: fc.name,
                                        ok: callOk,
                                    });
                                }
                                loopVars.lastUsedMcpTool = fc.name;
                            }
                        }
                        if (execOut?.takeoverPaused) {
                            const takeoverCp = buildLoopCheckpoint({
                                jobId: toolCtx.jobId,
                                runId: toolCtx.runId,
                                kind: 'chat',
                                threadId: toolCtx.threadId,
                                model: loopVars.lastMeta.model,
                                requestedPrimaryModel,
                                thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                requestedLevel,
                                workerOffset,
                                threadRole,
                                topicScope: src.topicScope || '',
                                preferArtifact: Boolean(src.preferArtifact),
                                visualArtifacts: visualArtifactsEnabled,
                                filterEnabled: src.filterEnabled !== false,
                                allowedConnectors: scopedTools.scope,
                                systemInstruction,
                                loopContents: [...batchContents, { role: 'user', parts: responseParts }],
                                compactionSummary: loopVars.latestCompactionSummary,
                                recapGraph: loopVars.latestRecapGraph,
                                focusState: loopVars.latestFocusState,
                                dtocState: loopVars.latestDtocState,
                                contextIndex: loopVars.latestContextIndex,
                                ...(loopVars.latestSelfHealingState ? { selfHealingState: loopVars.latestSelfHealingState } : {}),
                                citedSources: toolCtx.citedSources,
                                taintedReasons: turnTaintedReasons,
                                capabilityVars: toolCtx.capabilityVars,
                                ptcState: toolCtx.ptcState,
                                ifcState: toolCtx.ifcState,
                                progentPolicy: toolCtx.progentPolicy,
                                racState: toolCtx.racState,
                                recentCallSignatures: repeatDetector.getHistory(),
                                loopGuardState: {
                                    repeatState: repeatDetector.exportState?.() || null,
                                    lowGainState: src.loopGuardState?.lowGainState || null,
                                    loopRecoveryAttempted: Boolean(src.loopGuardState?.loopRecoveryAttempted),
                                },
                                workspaceId: toolCtx.workspaceId,
                                domainPackId: activePack.id,
                                sandboxMode: toolCtx.sandboxMode,
                                isAutonomous: toolCtx.isAutonomous,
                                isBackground: toolCtx.isBackground,
                                round: curRound + 1,
                                maxRounds,
                                sliceRounds: src.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS,
                                fallbackModels: roleFallbackModels,
                            });
                            callbacks.onBrowserTakeoverPaused?.({
                                ...execOut.takeoverPaused,
                                checkpoint: takeoverCp,
                                model: loopVars.lastMeta.model,
                                thinkingLevel: loopVars.lastMeta.thinkingLevel,
                                round: curRound + 1,
                            });
                            loopVars.pausedResult = { paused: true, pausedForTakeover: true };
                            return loopVars.pausedResult;
                        }
                    }
                    return { paused: false, responseParts, dtocState: loopVars.latestDtocState };
                }
                finally {
                    loopVars.activeAbortCtrl = null;
                    registerController(null);
                }
            };
}
