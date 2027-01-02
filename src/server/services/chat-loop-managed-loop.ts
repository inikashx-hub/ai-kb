import type { ToolDeclarationLike } from '../../research/agents/gemini-usage.js';
import { ThinkingLevel, } from '@google/genai';
import { DEFAULT_PRIMARY_TEXT_MODEL, isKeyAuthOrDisabledError, isVertexExpressKey, resolveThinkingLevelForModel, shouldRotateGeminiKey, unwrapGeminiError, } from '../../../server-keys.mjs';
import { isValidAgentRunId, } from '../../../server-runs.mjs';
import { extractGeminiFunctionCalls, getKbToolDeclarations, makeThreadUid, } from '../../../web/lib/project-core.mjs';
import { buildMcpGeminiToolDeclarations, MCP_DISCOVER_TOOL_NAME, prependSchemaHintsToDeclarations, } from '../../../web/lib/mcp-core.mjs';
import { filterStudyArtifactToolsFromBundle, isStudyArtifactWidgetToolName, } from '../../../web/lib/mcp-protocol-core.mjs';
import { SCS_READ_TOOL_DECLARATION, } from '../../../web/lib/mcp-shared-context-core.mjs';
import { filterToolDeclarationsByScope, isToolAllowedByConnectors, } from '../../../web/lib/duet-core.mjs';
import { REMEM_TIMELINE_TOOL_DECLARATION, } from '../../../web/lib/knowledge-graph-core.mjs';
import { getWorkspaceToolDeclarations, isWorkspaceWriteTool, } from '../../../web/lib/workspace-core.mjs';
import { getWebRunnerToolDeclarations, isWebCredentialTool, isWebInteractiveTool, } from '../../../web/lib/web-runner-core.mjs';
import { getSandboxToolDeclarations, } from '../../../web/lib/sandbox-core.mjs';
import { CODING_WRITE_TOOL_NAMES, createLegoRlTrajectoryBuilder, filterToolsForAutonomousAllowlist, filterToolsForPlanMode, getCodingToolDeclarations, isCodingHitlWriteCall, isCodeDomainPack, normalizeSubagentSummary, resolveCodeInspectDispatch, resolveSubagentModelTier, resolveSubagentToolAllowlist, } from '../../../web/lib/coding-session-core.mjs';
import { getStudyRuntimeFeatureDefaults, } from '../../../web/lib/domain-packs-core.mjs';
import { DEFAULT_RUN_SLICE_ROUNDS, RUN_EVENT_TYPES, clampMaxRunSteps, } from '../../../web/lib/run-state-core.mjs';
import { DECLASSIFY_RUN_ARTIFACT_DECLARATION, READ_RUN_ARTIFACT_DECLARATION, RESTORE_TOOL_OUTPUT_DECLARATION, buildLoopCheckpoint, createRepeatCallDetector, createSharedRunStepBudget, hydrateCheckpointLoopContents, normalizeDtocState, resolveDtocRestoration, } from '../../../web/lib/agent-loop-core.mjs';
import { createSpeculativeToolCache, mergeWorkspaceStateEpoch, runManagedToolLoop, } from '../../../web/lib/managed-agent-harness.mjs';
import { normalizeSelfHealingState, } from '../../../web/lib/self-healing-core.mjs';
import { normalizeContextPilotIndex, } from '../../../web/lib/contextpilot-core.mjs';
import { sanitizeCheckpointTokens, } from '../../../web/lib/agent-runtime-core.mjs';
import { PROGENT_NARROW_POLICY_DECLARATION, deriveInitialProgentPolicy, narrowProgentPolicy, normalizeProgentPolicy, } from '../../../web/lib/progent-policy-core.mjs';
import { commitRacStepOutcome, normalizeRacState, reanchorRacLineage, recordDdgObservation, } from '../../../web/lib/rac-lineage-core.mjs';
import { addIfcDeclassificationToState, addIfcEndorsementToState, buildIfcDeclassificationRecord, normalizeRunIfcState, recordRunIfcEvent, redactTextForSafeDeclassification, } from '../../../web/lib/fides-ifc-core.mjs';
import { guardQuarantinedArtifactRead, normalizeCapabilityVarMap, } from '../../../web/lib/capability-isolation-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID, sanitizeTenantId, } from '../../../web/lib/tenancy-core.mjs';
import { ROOT_REAL, } from '../config/env.js';
import { PTC_EXEC_DECLARATION, normalizePtcState, } from '../../../web/lib/iptc-core.mjs';
import { bindPlanTemplateSlotsWithCascade, } from '../../../web/lib/agentic-plan-cache-core.mjs';
import { applyEvpiChoiceToTurnParams, assessQueryClarificationEvpi, } from '../../../web/lib/proactivity-core.mjs';
import { THINKING_LEVEL_MAP, isRetryableTransientError, iterateStreamWithAbort, raceWithAbort, resolveBackgroundTimeoutConfig, runBackgroundGeminiInteraction, sleepWithAbort, } from './ai-runtime.js';
import { extractSubagentJsonSummary, } from './chat-loop-helpers.js';
import { runCodingAgentLoop, } from './coding-agent-loop.js';
import { compactGeminiContentsAppendOnly, } from './append-only-compaction.js';
import { createCodingTurnRouter, evaluateFinalDiffCriticGate, extractLastRoundToolActivity, type CodingModelTierConfig, } from './coding-model-router.js';
import { createSpawnSubagent } from './chat-loop-subagent.js';
import { createExecuteCallBatch } from './chat-loop-execute-batch.js';
import { createRunLeanCodingLoopAdapter } from './chat-loop-lean-adapter.js';
import type { ChatLoopDeps } from './chat-loop-types.js';

type LooseRecord = Record<string, unknown>;
type AsyncLooseFn = (...args: never[]) => unknown;

interface GeminiClientLike {
    models: {
        generateContent: (params: LooseRecord) => Promise<LooseRecord>;
        generateContentStream: (params: LooseRecord) => Promise<AsyncIterable<LooseRecord>>;
    };
    interactions?: {
        create?: (params: LooseRecord) => Promise<LooseRecord>;
        get?: (id: string) => Promise<LooseRecord>;
        cancel?: (id: string) => Promise<LooseRecord>;
    };
}

interface LoopStepArg {
    idx?: number;
    apiKey?: string;
    model?: string;
    provider?: string;
    baseUrl?: string;
    isFallbackModel?: boolean;
}

interface GenerateRoundArg {
    step: LoopStepArg;
    hasMoreModels: boolean;
    primaryTimeoutCount: number;
    effectiveLevel: string;
    contents: LooseRecord[];
    systemInstruction: string;
    toolDeclarations: ToolDeclarationLike[];
}

interface StreamFinalArg {
    step: LoopStepArg;
    hasMoreModels: boolean;
    primaryTimeoutCount: number;
    effectiveLevel: string;
    contents: LooseRecord[];
    systemInstruction: string;
    onChunk?: (text: string) => void;
}

interface SleepComputeMatchLike {
    hit?: boolean;
    draftHit?: boolean;
    canDirectServe?: boolean;
    bestFollowupDraft?: { text?: string; [key: string]: unknown } | null;
    relevantInferences?: unknown[];
}

interface ManagedLoopSrc extends LooseRecord {
    model?: string;
    requestedPrimaryModel?: string;
    requestedLevel?: string;
    thinkingLevel?: string;
    threadRole?: string;
    systemInstruction?: string;
    workspaceId?: string;
    maxTotalRunSteps?: number;
    allowedConnectors?: string[];
    enabledMcpConnectors?: Array<{ url?: string; endpoint?: string; [key: string]: unknown }>;
    progentOnViolation?: string;
    topicScope?: string;
    codingSessionId?: string;
    isAutonomous?: boolean;
    isBackground?: boolean;
    pinPrimaryModel?: boolean;
    allowFallback?: boolean;
    resumeInteractionId?: string;
    interactionId?: string;
    routineId?: string;
    domainPackId?: string;
    visualArtifacts?: boolean;
    toolsEnabled?: boolean;
    planMode?: boolean;
    enableIptc?: boolean;
    enableSharedContextStore?: boolean;
    enableCheckpointElision?: boolean;
    enableSelfHealing?: boolean;
    enableObservationMasking?: boolean;
    enableSpeculativeCache?: boolean;
    enableTurnRouting?: boolean;
    autonomousToolAllowlist?: string[];
    fastModel?: string;
    frontierModel?: string;
    sleepComputeMatch?: SleepComputeMatchLike | null;
    qbatInfo?: { features?: unknown } | null;
}

interface ManagedLoopToolCtx extends LooseRecord {
    allowedConnectors: string[];
    ephemeralArtifacts: Map<string, string>;
    ifcState?: { ambientLabel?: { confidentiality?: string; integrity?: string } } & LooseRecord;
    racState?: ReturnType<typeof normalizeRacState> | null;
    qbatInfo?: { features?: unknown } | null;
    codingTurnRouter?: {
        config?: CodingModelTierConfig;
        getSummary?: () => { escalations?: number; [key: string]: unknown } | object;
    } | null;
    dispatchClientTool?: ((approval: unknown, timeoutMs?: number) => Promise<{ approved?: boolean; sandboxResult?: unknown; error?: string } | null>) | null;
}

interface PausedResultLike {
    paused: boolean;
    pausedForApproval?: boolean;
    pausedForTakeover?: boolean;
    approval?: unknown;
}

interface ManagedLoopCallbacks {
    onChunk?: (text: string) => void;
    onThought?: (text: string) => void;
    onToolEvent?: (evt: LooseRecord) => void;
    onToolApproval?: (payload: LooseRecord) => Promise<unknown> | unknown;
    onBrowserTakeoverPaused?: (payload: LooseRecord) => Promise<unknown> | unknown;
    onMeta?: (meta: LooseRecord) => void;
    onSources?: (sources: unknown[]) => void;
    onStatus?: (status: unknown) => void;
    onModelRouted?: (info: LooseRecord) => void;
    onModelFallback?: (info: LooseRecord) => void;
    onContextCompacted?: (info: LooseRecord) => void;
    onRoundCheckpoint?: (info: LooseRecord) => void;
    onPlan?: (info: unknown) => void;
    onProgress?: (info: unknown) => void;
    onSubagent?: (info: unknown) => void;
    onArtifact?: (art: unknown) => void;
    onCheckpoint?: (info: unknown) => void;
    onFocus?: (info: unknown) => void;
    onVerification?: (info: unknown) => void;
    onError?: (err: unknown) => void;
    onDone?: (info: unknown) => void;
    onSleepHit?: (info: unknown) => void;
    onPlanCacheHit?: (info: unknown) => void;
    onEvpiClarify?: (info: unknown) => void;
    onLoopRecovery?: (info: unknown) => void;
    onCodingTurnRouted?: (info: unknown) => void;
    onCodingVerification?: (info: unknown) => void;
    onCodingCritic?: (info: unknown) => void;
    onEarlyStop?: (info: unknown) => void;
    onSharedBudget?: (info: unknown) => void;
}

interface ManagedLoopFactoryParams {
    deps: ChatLoopDeps;
    parseChatRequestParams: AsyncLooseFn;
    summarizeExpressLoopHistory: (params?: { prompt?: string; models?: string[]; keys?: string[]; isAborted?: () => boolean; onError?: (err: unknown, ctx: { model: string; slotIndex: number }) => void }) => Promise<unknown>;
    executeCacheableReadForPrefetch: (toolName: string, args: unknown, prefetchCtx: unknown, wsId: string, mcpLookup?: Map<string, unknown> | null) => Promise<unknown>;
    runExpressSingleToolCall(params: {
        fc: { id?: string; name: string; args?: LooseRecord };
        mcpLookup: Map<string, LooseRecord>;
        toolCtx: LooseRecord;
        callbacks: LooseRecord;
        forceMcpDecision?: LooseRecord | null;
        stepSeq?: number;
        [key: string]: unknown;
    }): Promise<LooseRecord>;
}

export interface ManagedLoopRunParams {
    keys: string[];
    params?: LooseRecord | null;
    pausedState?: LooseRecord | null;
    decision?: LooseRecord | null;
    workspaceTokens?: LooseRecord;
    callbacks?: ManagedLoopCallbacks;
    isAborted?: () => boolean;
    registerController?: (ctrl: AbortController | null) => void;
}

interface SharedBudgetLike {
    limit: number;
    consume: (n: number) => { allowed: boolean; [key: string]: unknown };
    canConsume: (n?: number) => boolean;
    remaining: () => number;
    snapshot: () => LooseRecord;
}

export function createRunExpressManagedLoop({ deps, parseChatRequestParams: _parseChatRequestParams, summarizeExpressLoopHistory, executeCacheableReadForPrefetch: _executeCacheableReadForPrefetch, runExpressSingleToolCall, }: ManagedLoopFactoryParams) {
    async function runExpressManagedLoop({ keys, params = null, pausedState = null, decision = null, workspaceTokens = {}, callbacks = {}, isAborted = () => false, registerController = (_ctrl: AbortController | null) => { }, }: ManagedLoopRunParams) {
        const localEdge = deps.getLocalEdge();
        const serverRunStore = deps.getServerRunStore();
        const serverEgressProxy = deps.getServerEgressProxy();
        const serverSandbox = deps.getServerSandbox?.() || null;
        const serverCredentialBroker = deps.getCredentialBroker();
        const connectedBrowserClientWs = deps.getConnectedBrowserClientWs();
        const isResume = Boolean(pausedState);
        const src: ManagedLoopSrc = (pausedState || params || {}) as ManagedLoopSrc;
        const requestedPrimaryModel: string = DEFAULT_PRIMARY_TEXT_MODEL;
        const primaryModel: string = DEFAULT_PRIMARY_TEXT_MODEL;
        const requestedLevel: string = String(src.requestedLevel || src.thinkingLevel || 'HIGH');
        const threadRole: string = String(src.threadRole || 'worker');
        const roleFallbackModels: string[] = [];
        const hydratedInitial = src.ropeRootHash && !Array.isArray(src.contents) ? hydrateCheckpointLoopContents(src) : null;
        const initialContents = hydratedInitial && hydratedInitial.messages.length
            ? hydratedInitial.messages
            : Array.isArray(src.loopContents)
                ? src.loopContents
                : Array.isArray(src.contents)
                    ? src.contents
                    : [];
        const systemInstruction = src.systemInstruction || '';
        const initialCompactionSummary = String(src.compactionSummary || '');
        const workerOffset = Number.isInteger(src.workerOffset) ? src.workerOffset : 0;
        const maxRounds = clampMaxRunSteps(src.maxRounds ?? 12);
        const startRound = Number(src.startRound ?? src.round ?? 0);
        const initialSources = Array.isArray(src.citedSources)
            ? src.citedSources
            : Array.isArray(src.initialSources)
                ? src.initialSources
                : [];
        const turnTaintedReasons = Array.isArray(src.taintedReasons)
            ? [...src.taintedReasons]
            : Array.isArray(src.initialTaintedReasons)
                ? [...src.initialTaintedReasons]
                : [];
        const wsId = sanitizeTenantId(src.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
        const wsCtx = (await localEdge?.getWorkspaceContextAsync?.(wsId)) || localEdge?.getWorkspaceContext?.(wsId) || null;
        const wsMcpRegistry = await deps.getMcpRegistryForWorkspaceAsync(wsId);
        const wsCooldownTracker = deps.getCooldownTrackerForWorkspace(wsId);
        const isBackgroundQualityMode = Boolean(src.isBackground && src.pinPrimaryModel !== false);
        const bgTimeouts = resolveBackgroundTimeoutConfig();
        const effectiveFallbackModels: string[] = [];
        const resumeInteractionId = String(src.resumeInteractionId || src.interactionId || '').trim().slice(0, 200);
        const useAdaptiveBanditRouting = false;
        const wsPilotRouter = null;
        const wsCscrRouter = null;
        const wsThunkPool = deps.getThunkPoolForWorkspace(wsId);
        const wsPlanCache = deps.getPlanCacheForWorkspace?.(wsId) || null;
        const chargeCompactionQuotaOnce = ({ creditKey, model }: { creditKey: string; model?: string }) => {
            try {
                (wsCtx?.recordQuotaUsage || localEdge?.recordQuotaUsage)?.({
                    kind: src.isAutonomous ? 'autonomous' : 'interactive',
                    model: model || requestedPrimaryModel,
                    routineId: src.routineId || '',
                    role: threadRole,
                    creditKey,
                });
            }
            catch (err) {
                console.warn('[chat-loop] model credit telemetry failed:', err instanceof Error ? err.message : String(err));
            }
        };
        try {
            (wsCtx?.recordQuotaUsage || localEdge?.recordQuotaUsage)?.({
                kind: src.isAutonomous ? 'autonomous' : 'interactive',
                model: requestedPrimaryModel,
                routineId: src.routineId || '',
                role: threadRole,
            });
        }
        catch (err) {
            console.warn('[chat-loop] run telemetry record failed:', err instanceof Error ? err.message : String(err));
        }
        const lastUserMsg = Array.isArray(initialContents)
            ? [...initialContents].reverse().find((c) => c?.role === 'user')
            : null;
        const userIntentText = Array.isArray(lastUserMsg?.parts)
            ? lastUserMsg.parts.map((p: LooseRecord) => (typeof p?.text === 'string' ? p.text : '')).join(' ').slice(0, 1000)
            : '';
        const routingCfg = wsMcpRegistry.getRoutingConfig();
        const routingCtx = threadRole === 'side'
            ? { queryVector: null, toolVectors: null, transitionEdges: [] }
            : await wsMcpRegistry.getRoutingContextAsync({ query: userIntentText, role: threadRole }).catch(() => ({
                queryVector: null,
                toolVectors: null,
                transitionEdges: [],
            }));
        const rawMcpBundle = buildMcpGeminiToolDeclarations(src.enabledMcpConnectors || wsMcpRegistry.listEnabledForRole(threadRole), threadRole, undefined, {
            routingConfig: routingCfg,
            userIntentText,
            queryVector: routingCtx.queryVector,
            toolVectors: routingCtx.toolVectors,
            transitionEdges: routingCtx.transitionEdges,
            includeDiscoveryMetaTool: routingCfg.discoverMetaTool !== false,
        });
        const activePack = src.activePack || wsCtx?.getActiveDomainPack?.(String(src.domainPackId || '')) || deps.resolveActiveDomainPack(String(src.domainPackId || ''));
        const isCodePackForRun = isCodeDomainPack(activePack);
        const rawBudget = src.sharedStepBudget as Partial<SharedBudgetLike> | undefined;
        const sharedStepBudget: SharedBudgetLike = rawBudget &&
            typeof rawBudget.consume === 'function' &&
            typeof rawBudget.snapshot === 'function'
            ? (rawBudget as SharedBudgetLike)
            : createSharedRunStepBudget(src.maxTotalRunSteps ??
                (isCodePackForRun
                    ? Math.min(256, maxRounds + Math.max(12, Math.min(32, maxRounds)))
                    : Math.min(256, maxRounds + 4)));
        const rawScopedTools = filterToolDeclarationsByScope({
            allowedConnectors: src.allowedConnectors || [],
            isCodePack: isCodePackForRun,
            kbDeclarations: getKbToolDeclarations(),
            workspaceDeclarations: getWorkspaceToolDeclarations({ slotDefs: activePack.workspaceSlots }),
            webDeclarations: getWebRunnerToolDeclarations(),
            sandboxDeclarations: getSandboxToolDeclarations({ includeVmTools: true }),
            codingDeclarations: isCodePackForRun ? getCodingToolDeclarations() : [],
            mcpBundle: rawMcpBundle,
        });
        const visualArtifactsEnabled = Boolean(src.visualArtifacts);
        const filteredMcpBundle = filterStudyArtifactToolsFromBundle(rawScopedTools.mcpBundle, visualArtifactsEnabled);
        const scopedTools = visualArtifactsEnabled
            ? rawScopedTools
            : {
                ...rawScopedTools,
                mcpBundle: filteredMcpBundle,
                allDeclarations: rawScopedTools.allDeclarations.filter((d: LooseRecord) => !isStudyArtifactWidgetToolName(String(d?.name || ''), rawScopedTools.mcpBundle?.toolLookup?.get(String(d?.name || '')) || null)),
            };
        const mcpBundle = scopedTools.mcpBundle;
        const usedMcpTools: string[] = [];
        let lastUsedMcpTool = '';
        const toolsEnabled = src.toolsEnabled !== false;
        const planModeActive = isCodePackForRun && Boolean(src.planMode);
        const runtimeDefaultsForRun = getStudyRuntimeFeatureDefaults(activePack);
        const enableIptcForRun = src.enableIptc ?? runtimeDefaultsForRun.enableIptc;
        const enableScsForRun = src.enableSharedContextStore ?? runtimeDefaultsForRun.enableSharedContextStore;
        const enableCheckpointElisionForRun = src.enableCheckpointElision ?? runtimeDefaultsForRun.enableCheckpointElision;
        const rawToolDecls = toolsEnabled
            ? prependSchemaHintsToDeclarations([
                ...scopedTools.allDeclarations,
                READ_RUN_ARTIFACT_DECLARATION,
                RESTORE_TOOL_OUTPUT_DECLARATION,
                ...(enableScsForRun ? [SCS_READ_TOOL_DECLARATION] : []),
                DECLASSIFY_RUN_ARTIFACT_DECLARATION,
                PROGENT_NARROW_POLICY_DECLARATION,
                REMEM_TIMELINE_TOOL_DECLARATION,
                ...(enableIptcForRun ? [PTC_EXEC_DECLARATION] : []),
            ])
            : [];
        const toolDecls = planModeActive
            ? filterToolsForPlanMode(rawToolDecls, mcpBundle.toolLookup)
            : isCodePackForRun && Array.isArray(src.autonomousToolAllowlist) && src.autonomousToolAllowlist.length > 0
                ? filterToolsForAutonomousAllowlist(rawToolDecls, src.autonomousToolAllowlist)
                : rawToolDecls;
        let hydratedIfcState = normalizeRunIfcState(src.ifcState || hydratedInitial?.ifcState || null);
        if (isResume && decision?.approved) {
            if (decision.ifcEndorsement && typeof decision.ifcEndorsement === 'object') {
                hydratedIfcState = addIfcEndorsementToState(hydratedIfcState, decision.ifcEndorsement as Record<string, unknown>);
            }
            if (decision.ifcDeclassification && typeof decision.ifcDeclassification === 'object') {
                hydratedIfcState = addIfcDeclassificationToState(hydratedIfcState, decision.ifcDeclassification as Record<string, unknown>);
            }
        }
        const resolvedRunId = String(src.runId || '');
        const activeProgentPolicy = normalizeProgentPolicy(isResume && decision?.approved && decision?.progentPolicy
            ? decision.progentPolicy
            : src.progentPolicy ||
                hydratedInitial?.progentPolicy ||
                deriveInitialProgentPolicy({
                    runId: resolvedRunId,
                    userIntentText,
                    allowedConnectors: src.allowedConnectors || [],
                    enabledMcpConnectors: src.enabledMcpConnectors || [],
                    onViolation: src.progentOnViolation || '',
                }), resolvedRunId);
        if (resolvedRunId && serverEgressProxy?.openRunEgressScope) {
            serverEgressProxy.openRunEgressScope(resolvedRunId, { progentPolicy: activeProgentPolicy });
        }
        let hydratedRacState = normalizeRacState(src.racState || hydratedInitial?.racState || null, {
            runId: resolvedRunId,
            sessionId: String(src.threadId || ''),
            workspaceId: wsId,
            isAutonomous: Boolean(src.isAutonomous),
        });
        if (isResume && decision?.approved && decision?.racReanchor) {
            hydratedRacState = reanchorRacLineage(hydratedRacState, {
                approvalId: String(decision?.approvalId || ''),
                authorizedBy: 'interactive_hitl',
                reason: 'User HITL root re-anchor',
                round: startRound,
            });
        }
        if (userIntentText && !(hydratedRacState.decisionGraph?.nodes || []).some((n: { kind?: string }) => n.kind === 'user_intent')) {
            hydratedRacState = recordDdgObservation(hydratedRacState, {
                kind: 'user_intent',
                toolName: 'user_prompt',
                connectorId: 'user_root',
                text: userIntentText,
                poisoned: false,
                round: startRound,
            }).state;
        }
        let activeAbortCtrl: AbortController | null = null;
        const toolCtx: ManagedLoopToolCtx = {
            rootDir: ROOT_REAL,
            activePack,
            topicScope: String(src.topicScope || ''),
            defaultIntent: threadRole === 'coordinator' ? 'synth_verify' : 'tutor',
            userIntentText,
            filterEnabled: src.filterEnabled !== false,
            workspaceTokens: Object.keys(workspaceTokens || {}).length ? workspaceTokens : src.workspaceTokens || {},
            workspaceId: wsId,
            wsMcpRegistry,
            threadRole,
            actorUserId: String(src.actorUserId || ''),
            sandboxMode: src.sandboxMode || 'cloud_vm',
            sandboxAutoRun: Boolean(src.sandboxAutoRun),
            sandboxHasOpenTab: Boolean(src.sandboxHasOpenTab),
            preferredRuntime: src.preferredRuntime || '',
            isAutonomous: Boolean(src.isAutonomous),
            isBackground: Boolean(src.isBackground),
            sharedStepBudget,
            jobId: String(src.jobId || ''),
            runId: resolvedRunId,
            threadId: String(src.threadId || ''),
            codingSessionId: String(src.codingSessionId || '').trim().slice(0, 64),
            planMode: planModeActive,
            dispatchClientTool: connectedBrowserClientWs.size > 0
                ? (approval: unknown, timeoutMs?: number) => deps.dispatchBrowserClientToolOverWs(approval, timeoutMs, wsId)
                : null,
            allowedConnectors: scopedTools.scope,
            taintedReasons: turnTaintedReasons,
            capabilityVars: normalizeCapabilityVarMap(src.capabilityVars || {}),
            ptcState: normalizePtcState(src.ptcState || hydratedInitial?.ptcState || {}).state,
            dtocState: normalizeDtocState(src.dtocState || hydratedInitial?.dtocState || null),
            ifcState: hydratedIfcState,
            progentPolicy: activeProgentPolicy,
            racState: hydratedRacState,
            ephemeralArtifacts: new Map<string, string>(),
            speculativeCache: src.enableSpeculativeCache === true
                ? (deps.getSpeculativeCacheForWorkspace?.(wsId) as ReturnType<typeof createSpeculativeToolCache> | null | undefined) || createSpeculativeToolCache({ maxEntries: 160 })
                : null,
            geminiKeys: keys,
            currentRound: startRound,
            get abortSignal() {
                return activeAbortCtrl?.signal;
            },
            citedSources: initialSources.map((s) => ({ ...s })),
            embedClauses: (clauses: string[]) => deps.embedClausesServer(clauses, {
                keys,
                workspaceId: wsId,
                abortSignal: activeAbortCtrl?.signal || null,
            }),
            filterCandidates: (payload: LooseRecord) => deps.filterCandidatesServer({
                ...payload,
                keys,
                workspaceId: wsId,
                isAborted: () => Boolean(isAborted() || activeAbortCtrl?.signal?.aborted),
            }),
        };
        let lastMeta: LooseRecord & { model: string; fallbackFrom: string; thinkingLevel: string; requestedThinkingLevel: string } = {
            model: primaryModel,
            fallbackFrom: primaryModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
            thinkingLevel: resolveThinkingLevelForModel(requestedLevel, primaryModel),
            requestedThinkingLevel: String(requestedLevel),
        };
        let latestCompactionSummary = initialCompactionSummary;
        let latestCompactionState: LooseRecord | null = (src.compactionState || hydratedInitial?.compactionState || null) as LooseRecord | null;
        let latestCacheMetrics: LooseRecord | null = null;
        let latestRecapGraph: unknown = src.recapGraph || hydratedInitial?.recapGraph || null;
        let latestFocusState: unknown = src.focusState || hydratedInitial?.focusState || null;
        let latestDtocState: unknown = toolCtx.dtocState;
        let latestContextIndex = normalizeContextPilotIndex(src.contextIndex || hydratedInitial?.contextIndex || null);
        let latestSelfHealingState: ReturnType<typeof normalizeSelfHealingState> | null = src.selfHealingState || hydratedInitial?.selfHealingState
            ? normalizeSelfHealingState(src.selfHealingState || hydratedInitial?.selfHealingState)
            : null;
        const compactionMode = String(src.compactionMode || (isCodePackForRun ? 'append_only_watermark' : 'recap_hybrid'));
        let pausedResult: PausedResultLike | null = null;
        const invokeWithClientFallback = async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, canRetry, fn }: {
            step: LoopStepArg;
            hasMoreModels: boolean;
            primaryTimeoutCount: number;
            effectiveLevel: string;
            canRetry?: () => boolean;
            fn: (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => Promise<unknown>;
        }) => {
            const effectiveThinkingLevel = (THINKING_LEVEL_MAP as Record<string, ThinkingLevel>)[effectiveLevel] || ThinkingLevel.HIGH;
            let firstChunkTimeoutMs: number;
            if (isBackgroundQualityMode) {
                firstChunkTimeoutMs = bgTimeouts.firstChunkMs;
            }
            else if (!hasMoreModels) {
                firstChunkTimeoutMs = effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : 38000;
            }
            else if (!step.isFallbackModel) {
                const basePrimaryMs = effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : effectiveLevel === 'LOW' ? 24000 : 35000;
                firstChunkTimeoutMs = primaryTimeoutCount > 0 ? Math.min(basePrimaryMs, 20000) : basePrimaryMs;
            }
            else {
                firstChunkTimeoutMs = effectiveLevel === 'HIGH' ? 35000 : effectiveLevel === 'LOW' ? 18000 : 25000;
            }
            const idleChunkTimeoutMs = isBackgroundQualityMode ? bgTimeouts.idleChunkMs : 20000;
            const maxPrimaryRetries = isBackgroundQualityMode && !step.isFallbackModel ? bgTimeouts.maxPrimaryRetries : 0;
            const primaryAi = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
            if (!primaryAi) {
                throw new Error('Failed to construct Gemini client');
            }
            for (let retryIdx = 0; retryIdx <= maxPrimaryRetries; retryIdx++) {
                const ctrl = new AbortController();
                activeAbortCtrl = ctrl;
                registerController(ctrl);
                let timedOut = false;
                let attemptTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
                    timedOut = true;
                    ctrl.abort(new Error(`Gemini request timed out after ${Math.round(firstChunkTimeoutMs / 1000)}s`));
                }, firstChunkTimeoutMs);
                const clearAttemptTimer = () => {
                    if (attemptTimer) {
                        clearTimeout(attemptTimer);
                        attemptTimer = null;
                    }
                };
                const bumpTimer = () => {
                    clearAttemptTimer();
                    attemptTimer = setTimeout(() => {
                        timedOut = true;
                        ctrl.abort(new Error(`Gemini stream stalled after ${Math.round(idleChunkTimeoutMs / 1000)}s`));
                    }, idleChunkTimeoutMs);
                };
                try {
                    try {
                        return await raceWithAbort(fn(primaryAi, effectiveThinkingLevel, ctrl.signal, bumpTimer), ctrl.signal, `Gemini (${step.model}) aborted or timed out`);
                    }
                    catch (primaryErr) {
                        const { code: primaryCode } = unwrapGeminiError(primaryErr);
                        const canFallbackVertex = !isAborted() &&
                            !timedOut &&
                            isVertexExpressKey(String(step.apiKey || '')) &&
                            [400, 401, 403, 404].includes(primaryCode);
                        if (!canFallbackVertex)
                            throw primaryErr;
                        const vertexAi = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
                        if (!vertexAi)
                            throw primaryErr;
                        try {
                            return await raceWithAbort(fn(vertexAi, effectiveThinkingLevel, ctrl.signal, bumpTimer), ctrl.signal, `Gemini (${step.model}) Vertex aborted or timed out`);
                        }
                        catch (vertexErr) {
                            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
                        }
                    }
                }
                catch (err) {
                    clearAttemptTimer();
                    const finalErr = timedOut
                        ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), {
                            name: 'TimeoutError',
                            status: 504,
                        })
                        : err;
                    const retryAllowed = retryIdx < maxPrimaryRetries &&
                        !isAborted() &&
                        (typeof canRetry === 'function' ? canRetry() : true) &&
                        isRetryableTransientError(finalErr);
                    if (!retryAllowed) {
                        throw finalErr;
                    }
                    const backoffMs = Math.min(15_000, 2000 * Math.pow(2, retryIdx));
                    await sleepWithAbort(backoffMs, isAborted);
                }
                finally {
                    clearAttemptTimer();
                    activeAbortCtrl = null;
                    registerController(null);
                }
            }
            throw new Error(`Gemini (${step.model}) exhausted background retry attempts.`);
        };
        const inferLegoTier = (mName: unknown) => {
            const low = String(mName || '').toLowerCase();
            if (low.includes('helium') || low.includes('hydrogen') || low.includes('pro') || low.includes('opus'))
                return 'frontier';
            if (low.includes('lite') || low.includes('mini') || low.includes('haiku'))
                return 'flash_lite';
            return 'flash';
        };
        const legoTrajectory = createLegoRlTrajectoryBuilder({
            runId: resolvedRunId,
            sessionId: String(toolCtx.codingSessionId || ''),
            workspaceId: wsId,
            domainPackId: activePack?.id || 'general',
            harnessVersion: 'code-pack-2026.12',
            source: 'live_loop',
            promptText: userIntentText,
            primaryModel,
        });
        let latestLegoRouting: { model: string; tier: string; stepRole: string; decisionReason: string; hardnessScore: number | null } = {
            model: primaryModel,
            tier: inferLegoTier(primaryModel),
            stepRole: 'general_reasoning',
            decisionReason: 'primary',
            hardnessScore: null,
        };
        const deriveLegoTestOutcome = (tName: string, tArgs: LooseRecord | null | undefined, tRes: LooseRecord | null | undefined) => {
            if (!tRes || typeof tRes !== 'object')
                return null;
            if (tName === 'code_verify_patch') {
                const det = (tRes?.deterministic && typeof tRes.deterministic === 'object' ? tRes.deterministic : {}) as {
                    diagnostics?: { passed?: unknown; ok?: unknown };
                    security?: { passed?: unknown };
                    tests?: { passed?: unknown; ok?: unknown };
                };
                const dra = (tRes?.dra && typeof tRes.dra === 'object' ? tRes.dra : {}) as { flaggedCount?: unknown };
                const diagPassed = det.diagnostics?.passed ?? det.diagnostics?.ok ?? null;
                const secPassed = det.security?.passed ?? null;
                const testsPassed = det.tests?.passed ?? det.tests?.ok;
                const passed = typeof tRes?.passed === 'boolean'
                    ? tRes.passed
                    : Boolean(tRes?.ok && diagPassed !== false && secPassed !== false && testsPassed !== false);
                return {
                    status: passed ? 'passed' : 'failed',
                    command: 'code_verify_patch',
                    exitCode: passed ? 0 : 1,
                    diagnosticsPassed: typeof diagPassed === 'boolean' ? diagPassed : null,
                    securityPassed: typeof secPassed === 'boolean' ? secPassed : null,
                    draFlaggedHunks: typeof dra.flaggedCount === 'number' ? dra.flaggedCount : null,
                };
            }
            if (tName === 'code_ship_check') {
                const checks = (tRes?.checks && typeof tRes.checks === 'object' ? tRes.checks : {}) as {
                    diagnostics?: { passed?: unknown };
                    security?: { passed?: unknown };
                };
                const diagPassed = checks.diagnostics?.passed ?? null;
                const secPassed = checks.security?.passed ?? null;
                const passed = Boolean(tRes?.ok && tRes?.shipReady !== false);
                return {
                    status: passed ? 'passed' : 'failed',
                    command: 'code_ship_check',
                    exitCode: passed ? 0 : 1,
                    diagnosticsPassed: typeof diagPassed === 'boolean' ? diagPassed : null,
                    securityPassed: typeof secPassed === 'boolean' ? secPassed : null,
                };
            }
            if (tName === 'code_diagnostics') {
                const passed = Boolean(tRes?.ok && Number(tRes?.errorCount || 0) === 0);
                return {
                    status: passed ? 'passed' : 'failed',
                    command: 'code_diagnostics',
                    exitCode: passed ? 0 : 1,
                    diagnosticsPassed: passed,
                };
            }
            if (tName === 'code_exec') {
                const cmdJoined = [tArgs?.command, ...(Array.isArray(tArgs?.args) ? tArgs.args : [])]
                    .filter(Boolean)
                    .join(' ');
                if (/\b(?:test|vitest|jest|pytest|tsc|lint|eslint|cargo\s+test|go\s+test|node\s+--test)\b/i.test(cmdJoined)) {
                    const passed = Boolean(tRes?.ok && (tRes?.exitCode === undefined || tRes?.exitCode === 0));
                    return {
                        status: passed ? 'passed' : 'failed',
                        command: cmdJoined.slice(0, 160),
                        exitCode: typeof tRes?.exitCode === 'number' ? tRes.exitCode : passed ? 0 : 1,
                    };
                }
            }
            if (tName === 'code_ultracode_solve') {
                const passed = Boolean(tRes?.ok);
                return {
                    status: passed ? 'passed' : 'failed',
                    command: 'code_ultracode_solve',
                    exitCode: passed ? 0 : 1,
                };
            }
            return null;
        };
        const codingMgrForSubagents = isCodePackForRun ? deps.getCodingManager?.() : null;
        const createWorkspaceStateEpochResolver = (getSessionId: () => string, { includeSandbox = true }: { includeSandbox?: boolean } = {}) => {
            const canReadSandbox = includeSandbox && typeof serverSandbox?.getWorkspaceStateEpoch === 'function';
            const canReadWorktree = typeof codingMgrForSubagents?.getWorktreeEpoch === 'function';
            if (!canReadSandbox && !canReadWorktree)
                return null;
            return ({ refresh }: { refresh?: boolean } = {}) => {
                const baseState = canReadSandbox
                    ? serverSandbox.getWorkspaceStateEpoch(wsId, { refresh: refresh !== false })
                    : null;
                const sid = String(getSessionId() || '').trim();
                let wtState = null;
                if (canReadWorktree && sid) {
                    try {
                        wtState = codingMgrForSubagents.getWorktreeEpoch(wsId, sid);
                    }
                    catch {
                        wtState = null;
                    }
                }
                return mergeWorkspaceStateEpoch(baseState, wtState);
            };
        };
        if (isCodePackForRun && codingMgrForSubagents) {
            toolCtx.subagentDepth = Number(src.subagentDepth || 0);
            toolCtx.agentName = String(src.agentName || '').trim().slice(0, 64);
            toolCtx.userIntentText = userIntentText;
            toolCtx.runBlindVerifier = async ({ prompt }: { prompt?: string } = {}) => {
                if (!prompt)
                    return '';
                let lastErr: unknown = null;
                const out = (await summarizeExpressLoopHistory({
                    prompt,
                    models: [DEFAULT_PRIMARY_TEXT_MODEL],
                    keys,
                    isAborted,
                    onError: (err) => { lastErr = err; },
                })) as string | { text?: unknown; summary?: unknown } | null;
                if (!out) {
                    const detail = lastErr instanceof Error ? lastErr.message : lastErr ? String(lastErr) : 'no response from verifier model';
                    throw new Error(`Blind verifier model failed: ${detail}`);
                }
                return typeof out === 'string' ? out : String(out?.text || out?.summary || '');
            };
            toolCtx.runUltracodeJudge = async ({ prompt }: { prompt?: string } = {}) => {
                if (!prompt)
                    return '';
                const out = (await summarizeExpressLoopHistory({ prompt, models: [DEFAULT_PRIMARY_TEXT_MODEL], keys, isAborted })) as string | { text?: unknown; summary?: unknown } | null;
                return typeof out === 'string' ? out : String(out?.text || out?.summary || '');
            };
            toolCtx.runUltracodeCandidate = async ({ spec, candidateSession, baseCommit, pdrPrompt }: {
                spec?: LooseRecord & { candidateId?: unknown; focusFiles?: unknown; strategyLabel?: unknown; strategy?: unknown; approachHint?: unknown };
                candidateSession?: LooseRecord & { sessionId?: unknown; branch?: unknown };
                baseCommit?: unknown;
                pdrPrompt?: string;
            }) => {
                const candSid = String(candidateSession?.sessionId || '').trim();
                if (!candSid)
                    return { ok: false, error: 'Missing candidate sessionId.' };
                if (!sharedStepBudget.canConsume(1)) {
                    return { ok: false, error: 'Shared run step ceiling reached; cannot launch ultracode candidate.' };
                }
                const candAllowedSet = new Set([
                    'code_glob',
                    'code_grep',
                    'code_read_file',
                    'code_write_file',
                    'code_edit_file',
                    'code_apply_patch',
                    'code_exec',
                    'code_diff',
                    'code_inspect',
                    'code_localize',
                    'code_plan',
                    'code_diagnostics',
                    'code_rollback',
                    'code_lsp_hover',
                    'code_lsp_definition',
                    'code_lsp_references',
                    'code_lsp_symbols',
                    'code_lsp_rename',
                ]);
                const candToolDecls = toolDecls.filter((d: LooseRecord) => candAllowedSet.has(String(d?.name || '')));
                const candToolCtx: LooseRecord = {
                    ...toolCtx,
                    codingSessionId: candSid,
                    agentName: `ultracode:${String(spec?.candidateId || 'cand')}`,
                    subagentDepth: Number(toolCtx.subagentDepth || 0) + 1,
                    planMode: false,
                    citedSources: [],
                    ephemeralArtifacts: new Map(),
                    spawnSubagent: undefined,
                    runUltracodeCandidate: undefined,
                };
                const focusList = Array.isArray(spec?.focusFiles) && spec.focusFiles.length
                    ? `Prioritize localized files (in order): ${spec.focusFiles.join(', ')}.`
                    : '';
                const candSysInst = [
                    `You are ultracode parallel candidate "${spec?.candidateId || 'c1'}" using strategy "${spec?.strategyLabel || spec?.strategy || 'minimal_root_cause'}".`,
                    `Work strictly inside isolated worktree sessionId="${candSid}" (branch="${candidateSession?.branch || ''}", baseCommit="${baseCommit || ''}"). Always pass sessionId="${candSid}" to code_* tools.`,
                    `Approach hint: ${String(spec?.approachHint || 'Implement a minimal, clean fix and verify with diagnostics/tests.')}`,
                    focusList,
                    pdrPrompt ? `Refinement guidance:\n${pdrPrompt}` : '',
                    'Keep edits strictly scoped, avoid leftover debug statements or unrelated refactors, and run diagnostics/tests before finishing.',
                ]
                    .filter(Boolean)
                    .join('\n\n');
                const taskPrompt = [
                    String(userIntentText || 'Fix the reported issue in the active coding worktree.'),
                    pdrPrompt || '',
                ]
                    .filter(Boolean)
                    .join('\n\n');
                let candFinalText = '';
                await runManagedToolLoop({
                    keys,
                    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
                    fallbackModels: [],
                    requestedLevel,
                    workerOffset,
                    cooldownTracker: wsCooldownTracker,
                    contents: [{ role: 'user', parts: [{ text: taskPrompt }] }],
                    systemInstruction: candSysInst,
                    compactionSummary: '',
                    compactionMode,
                    recapGraph: null,
                    focusState: null,
                    dtocState: null,
                    contextIndex: null,
                    enableFocusTools: false,
                    taskQuery: taskPrompt,
                    routingMode: 'deterministic',
                    latencyMode: (isBackgroundQualityMode ? 'background_quality' : 'default') as 'background_quality' | 'default',
                    pinPrimaryModel: true,
                    banditRouter: null,
                    cscrRouter: null,
                    enableStepRoleRouting: false,
                    threadRole: 'side',
                    quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                    quotaToday: deps.readQuotaTodaySnapshot(),
                    toolDeclarations: candToolDecls,
                    resolveToolDeclarations: () => [...candToolDecls],
                    round: 0,
                    maxRounds: Math.min(10, Math.max(1, sharedStepBudget.remaining())),
                    sharedStepBudget,
                    runId: toolCtx.runId,
                    workspaceId: wsId,
                    thunkPool: wsThunkPool,
                    resolveWorkspaceStateEpoch: createWorkspaceStateEpochResolver(() => String(candSid || ''), {
                        includeSandbox: false,
                    }),
                    onQuotaCharge: chargeCompactionQuotaOnce,
                    summarizeHistory: ({ prompt }: { prompt?: string; models?: string[] }) => summarizeExpressLoopHistory({ prompt, models: [DEFAULT_PRIMARY_TEXT_MODEL], keys, isAborted }),
                    isAborted,
                    sleepFn: sleepWithAbort,
                    generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls }: GenerateRoundArg) => invokeWithClientFallback({
                        step,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                            const response = await client.models.generateContent({
                                model: step.model,
                                contents: activeContents,
                                config: {
                                    systemInstruction: sysInst,
                                    thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                    ...(decls.length ? { tools: [{ functionDeclarations: decls }] } : {}),
                                    abortSignal: sig,
                                },
                            });
                            bumpTimer();
                            const extracted = extractGeminiFunctionCalls(response);
                            const text = extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
                            return {
                                functionCalls: extracted.functionCalls,
                                text,
                                content: extracted.content,
                                usageMetadata: response?.usageMetadata || null,
                            };
                        },
                    }),
                    streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst }: StreamFinalArg) => invokeWithClientFallback({
                        step,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                            const finalStream = await client.models.generateContentStream({
                                model: step.model,
                                contents: activeContents,
                                config: {
                                    systemInstruction: sysInst,
                                    thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                    abortSignal: sig,
                                },
                            });
                            let full = '';
                            for await (const chunk of iterateStreamWithAbort(finalStream, sig)) {
                                if (isAborted())
                                    break;
                                bumpTimer();
                                const text = chunk?.text;
                                if (text)
                                    full += text;
                            }
                            candFinalText = full;
                            return full;
                        },
                    }),
                    executeCallBatch: async ({ calls, round: curRound }: { calls: Array<LooseRecord & { fc?: LooseRecord; id?: string; name?: string }>; round: number }) => {
                        candToolCtx.currentRound = curRound;
                        const responseParts = [];
                        for (let i = 0; i < calls.length; i++) {
                            if (isAborted())
                                break;
                            const rawEntry = calls[i];
                            const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
                            if (!candAllowedSet.has(String(fc?.name || ''))) {
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc?.id ? { id: fc.id } : {}),
                                        name: fc?.name || 'unknown',
                                        response: { result: { ok: false, error: `Tool "${fc?.name}" is not allowed in ultracode candidate runner.` } },
                                    },
                                });
                                continue;
                            }
                            const singleOut = await runExpressSingleToolCall({
                                fc: { ...fc, name: String(fc?.name || '') },
                                mcpLookup: mcpBundle.toolLookup,
                                toolCtx: candToolCtx,
                                callbacks: {
                                    onToolEvent: (ev: LooseRecord) => callbacks.onToolEvent?.({
                                        ...ev,
                                        layerLabel: `Ultracode(${spec?.candidateId || 'cand'}) · ${ev.layerLabel || ev.name}`,
                                    }),
                                },
                                stepSeq: Math.max(0, Number(curRound || 0) * 1000 + i),
                            });
                            if (singleOut?.responsePart) {
                                responseParts.push(singleOut.responsePart);
                            }
                            else {
                                responseParts.push({
                                    functionResponse: {
                                        ...(fc?.id ? { id: fc.id } : {}),
                                        name: fc?.name || 'unknown',
                                        response: {
                                            result: {
                                                ok: false,
                                                blocked: true,
                                                error: `Tool "${fc?.name}" requires interactive confirmation and cannot run inside an ultracode candidate.`,
                                            },
                                        },
                                    },
                                });
                            }
                        }
                        return { paused: false, responseParts };
                    },
                });
                return { ok: true, summary: candFinalText.slice(0, 600) };
            };
        toolCtx.spawnSubagent = createSpawnSubagent({
            deps,
            summarizeExpressLoopHistory,
            runExpressSingleToolCall,
            keys,
            callbacks,
            isAborted,
            localEdge,
            primaryModel,
            requestedLevel: String(requestedLevel),
            threadRole: String(threadRole),
            roleFallbackModels,
            systemInstruction: String(systemInstruction),
            workerOffset: Number(workerOffset),
            maxRounds,
            wsId,
            wsCtx,
            wsCooldownTracker,
            wsPilotRouter,
            wsCscrRouter,
            wsThunkPool,
            chargeCompactionQuotaOnce,
            sharedStepBudget,
            mcpBundle,
            toolDecls,
            toolCtx,
            compactionMode,
            invokeWithClientFallback,
            codingMgrForSubagents,
            createWorkspaceStateEpochResolver,
        });
        }
        if (!isResume &&
            !src.isAutonomous &&
            !src.pendingCall &&
            src.sleepComputeMatch?.canDirectServe &&
            src.allowSleepDirectServe &&
            src.sleepComputeMatch?.bestFollowupDraft?.draftAnswer) {
            const draft = src.sleepComputeMatch.bestFollowupDraft;
            const directMeta = {
                model: 'sleep-time-compute',
                thinkingLevel: 'MINIMAL',
                sleepComputeHit: true,
                sleepComputeDirectServe: true,
                sleepComputeSourceModel: String(draft.sourceModel || ''),
                draftId: String(draft.id || ''),
                draftMatchScore: Number(draft.matchScore || 0),
                memoryTainted: false,
            };
            callbacks.onMeta?.(directMeta);
            callbacks.onToolEvent?.({
                id: makeThreadUid('slp'),
                name: 'sleep_time_compute',
                args: { draftId: draft.id, predictedQuestion: draft.predictedQuestion },
                status: 'done',
                summary: `Served pre-computed follow-up draft (${Math.round(Number(draft.matchScore || 0) * 100)}% match, source: ${draft.sourceModel || 'gemini-3.5-flash-lite'})`,
                layerLabel: 'Sleep-Time Compute · O(1) Direct Serve',
                durationMs: 1,
                addedCiteKeys: [],
            });
            callbacks.onChunk?.(String(draft.draftAnswer || ''));
            return {
                completed: true,
                pausedForApproval: false,
                pausedForTakeover: false,
                approval: null,
                lastErr: null,
                compactionSummary: latestCompactionSummary,
                focusState: latestFocusState,
                dtocState: latestDtocState,
                contextIndex: latestContextIndex,
                meta: directMeta,
            };
        }
        if (isResume && pausedState?.evpiClarificationPause) {
            if (decision?.approved === false) {
                callbacks.onToolEvent?.({
                    id: makeThreadUid('evpi'),
                    name: 'evpi_clarification_gate',
                    args: {},
                    status: 'done',
                    summary: 'Clarification dismissed by user',
                    layerLabel: 'EVPI · Clarification Dismissed',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
                callbacks.onChunk?.('Clarification dismissed — reply with a bit more detail or pick a focus anytime.');
                return {
                    completed: true,
                    pausedForApproval: false,
                    pausedForTakeover: false,
                    approval: null,
                    lastErr: null,
                    compactionSummary: latestCompactionSummary,
                    focusState: latestFocusState,
                    dtocState: latestDtocState,
                    contextIndex: latestContextIndex,
                    meta: lastMeta,
                };
            }
            const evpiApplied = applyEvpiChoiceToTurnParams({
                choice: decision?.selectedChoice || null,
                choiceId: (decision?.selectedChoice as { id?: string } | undefined)?.id || '',
                pendingAction: pausedState?.pendingToolAction || null,
                promptText: userIntentText,
                topicScope: String(toolCtx.topicScope || src.topicScope || ''),
                preferArtifact: Boolean(src.preferArtifact),
            });
            if (evpiApplied.topicScope)
                toolCtx.topicScope = evpiApplied.topicScope;
            if (evpiApplied.applied && Array.isArray(initialContents) && initialContents.length > 0) {
                const lastUserIdx = [...initialContents].reverse().findIndex((c) => c?.role === 'user');
                if (lastUserIdx >= 0) {
                    const idx = initialContents.length - 1 - lastUserIdx;
                    const prevParts = Array.isArray(initialContents[idx]?.parts) ? [...initialContents[idx].parts] : [];
                    initialContents[idx] = {
                        ...initialContents[idx],
                        parts: prevParts.length ? [{ text: evpiApplied.augmentedPrompt }] : [{ text: evpiApplied.augmentedPrompt }],
                    };
                }
                callbacks.onToolEvent?.({
                    id: makeThreadUid('evpi'),
                    name: 'evpi_clarification_gate',
                    args: { choiceId: evpiApplied.selectedOption?.id || '' },
                    status: 'done',
                    summary: `Focus locked: ${evpiApplied.selectedOption?.label || 'Selected preference'}`,
                    layerLabel: 'EVPI · Focus Applied',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
            }
        }
        if (!isResume &&
            !src.isAutonomous &&
            !src.isBackground &&
            !src.pendingCall &&
            !src.clarificationResolved &&
            threadRole !== 'side' &&
            toolsEnabled) {
            const priorMsgs = Array.isArray(initialContents) ? initialContents.slice(0, -1) : [];
            const prevAssistant = [...priorMsgs].reverse().find((m) => m?.role === 'model');
            const prevAssistantText = Array.isArray(prevAssistant?.parts)
                ? prevAssistant.parts.map((p: LooseRecord) => (typeof p?.text === 'string' ? p.text : '')).join(' ').trim()
                : '';
            const evpiGate = assessQueryClarificationEvpi({
                queryText: userIntentText,
                topicScope: String(toolCtx.topicScope || src.topicScope || ''),
                domainPack: activePack,
                toolsEnabled,
                threadRole,
                isAutonomous: Boolean(src.isAutonomous),
                isBackground: Boolean(src.isBackground),
                clarificationResolved: Boolean(src.clarificationResolved),
                priorTurnsCount: priorMsgs.length,
                lastAssistantAskedQuestion: /\?\s*$/.test(prevAssistantText),
                hasSleepDirectServe: Boolean(src.sleepComputeMatch?.canDirectServe && src.allowSleepDirectServe),
                knowledgeGraphContext: String(src.knowledgeGraphContext || ''),
                codingSessionActive: Boolean(src.codingSessionActive),
            });
            if (evpiGate.shouldAsk && typeof callbacks.onToolApproval === 'function') {
                const approvalId = makeThreadUid('appr');
                const evpiApproval = {
                    kind: 'preference_choice',
                    category: 'evpi_clarification',
                    question: evpiGate.question,
                    detail: evpiGate.detail,
                    options: evpiGate.choiceOptions.map((o: { label: string }) => o.label),
                    choiceOptions: evpiGate.choiceOptions,
                    requiresInput: false,
                    pendingToolAction: {
                        approvalId,
                        callId: approvalId,
                        kind: 'preference_choice',
                        category: 'evpi_clarification',
                        preferenceKind: evpiGate.preferenceKind,
                        effectClasses: ['read_only'],
                        choiceQuestion: evpiGate.question,
                        choiceOptions: evpiGate.choiceOptions,
                        summary: evpiGate.detail,
                        requiresInput: false,
                        evpiScore: evpiGate.evpi,
                        ambiguityScore: evpiGate.ambiguityScore,
                        infoAsymmetry: evpiGate.infoAsymmetry,
                    },
                };
                callbacks.onToolEvent?.({
                    id: approvalId,
                    name: 'evpi_clarification_gate',
                    args: { evpi: evpiGate.evpi, ambiguityScore: evpiGate.ambiguityScore },
                    status: 'waiting_approval',
                    summary: evpiGate.question.slice(0, 140),
                    layerLabel: 'EVPI · 1-Tap Clarification',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
                await callbacks.onToolApproval({
                    approval: evpiApproval,
                    loopState: {
                        evpiClarificationPause: true,
                        clarificationResolved: true,
                        model: lastMeta.model,
                        thinkingLevel: lastMeta.thinkingLevel,
                        requestedLevel,
                        requestedPrimaryModel,
                        fallbackModels: roleFallbackModels,
                        threadRole,
                        topicScope: toolCtx.topicScope || src.topicScope || '',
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
                        loopContents: initialContents,
                        compactionSummary: latestCompactionSummary,
                        recapGraph: latestRecapGraph,
                        focusState: latestFocusState,
                        dtocState: latestDtocState,
                        contextIndex: latestContextIndex,
                        workspaceTokens: sanitizeCheckpointTokens(toolCtx.workspaceTokens),
                        pendingToolAction: evpiApproval.pendingToolAction,
                        pendingCall: null,
                        remainingCalls: [],
                        completedResponseParts: [],
                        citedSources: toolCtx.citedSources,
                        capabilityVars: toolCtx.capabilityVars,
                        ptcState: toolCtx.ptcState,
                        ifcState: toolCtx.ifcState,
                        progentPolicy: toolCtx.progentPolicy,
                        racState: toolCtx.racState,
                        round: startRound,
                        maxRounds,
                    },
                });
                return {
                    completed: true,
                    pausedForApproval: true,
                    pausedForTakeover: false,
                    approval: evpiApproval,
                    lastErr: null,
                    compactionSummary: latestCompactionSummary,
                    focusState: latestFocusState,
                    dtocState: latestDtocState,
                    contextIndex: latestContextIndex,
                    meta: lastMeta,
                };
            }
        }
        if (
            src.isBackground &&
            ((isResume && Boolean(resumeInteractionId)) || (!toolsEnabled && !src.pendingCall))
        ) {
            const orderedKeys = deps.getOrderedKeyEntries(keys);
            const effectiveLevelKey = resolveThinkingLevelForModel(requestedLevel, primaryModel);
            let lastErr: unknown = null;
            let usedInteractionId = resumeInteractionId;
            let usedClient = false;
            for (const { idx, apiKey } of orderedKeys) {
                if (isAborted()) {
                    return {
                        completed: false,
                        cancelled: true,
                        pausedForApproval: false,
                        pausedForTakeover: false,
                        approval: null,
                        lastErr: new Error('Background interaction cancelled by user.'),
                        compactionSummary: latestCompactionSummary,
                        contextIndex: latestContextIndex,
                        meta: {
                            model: primaryModel,
                            fallbackFrom: '',
                            thinkingLevel: effectiveLevelKey,
                            requestedThinkingLevel: requestedLevel,
                            ...(usedInteractionId ? { interactionId: usedInteractionId } : {}),
                        },
                    };
                }
                const interClient = (await deps.getServerAiClient({ slotIndex: idx, apiKey })) as GeminiClientLike | null;
                if (!interClient?.interactions || typeof interClient.interactions.create !== 'function' || typeof interClient.interactions.get !== 'function') {
                    continue;
                }
                usedClient = true;
                callbacks.onMeta?.({
                    model: primaryModel,
                    fallbackFrom: '',
                    thinkingLevel: effectiveLevelKey,
                    requestedThinkingLevel: requestedLevel,
                    ...(usedInteractionId ? { interactionId: usedInteractionId } : {}),
                });
                const maxAttempts = usedInteractionId ? 1 : bgTimeouts.maxPrimaryRetries + 1;
                for (let attempt = 0; attempt < maxAttempts; attempt++) {
                    if (isAborted()) {
                        return {
                            completed: false,
                            cancelled: true,
                            pausedForApproval: false,
                            pausedForTakeover: false,
                            approval: null,
                            lastErr: new Error('Background interaction cancelled by user.'),
                            compactionSummary: latestCompactionSummary,
                            contextIndex: latestContextIndex,
                            meta: {
                                model: primaryModel,
                                fallbackFrom: '',
                                thinkingLevel: effectiveLevelKey,
                                requestedThinkingLevel: requestedLevel,
                                ...(usedInteractionId ? { interactionId: usedInteractionId } : {}),
                            },
                        };
                    }
                    let persistedId = usedInteractionId;
                    try {
                        const interRes = await runBackgroundGeminiInteraction({
                            client: interClient,
                            model: primaryModel,
                            input: initialContents,
                            systemInstruction,
                            thinkingLevel: effectiveLevelKey,
                            resumeInteractionId: usedInteractionId,
                            isAborted,
                            maxWaitMs: bgTimeouts.interactionMaxWaitMs,
                            onInteractionId: async (id, status) => {
                                persistedId = id;
                                usedInteractionId = id;
                                lastMeta = { ...lastMeta, model: primaryModel, fallbackFrom: '', thinkingLevel: effectiveLevelKey, interactionId: id };
                                callbacks.onMeta?.({
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                    interactionId: id,
                                });
                                callbacks.onRoundCheckpoint?.({
                                    round: 0,
                                    maxRounds: 1,
                                    model: primaryModel,
                                    thinkingLevel: effectiveLevelKey,
                                    interactionId: id,
                                    interactionStatus: status,
                                    mode: 'interactions_background',
                                    kind: 'chat',
                                    threadId: String(toolCtx.threadId || ''),
                                    checkpointedAt: new Date().toISOString(),
                                });
                            },
                            onChunk: callbacks.onChunk,
                        });
                        if (interRes.completed) {
                            wsCooldownTracker.clearKeyDisabled(idx);
                            wsCooldownTracker.setPreferredKeyIndex(idx);
                            return {
                                completed: true,
                                cancelled: false,
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr: null,
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                    interactionId: interRes.interactionId,
                                    ...(interRes.usage ? { usage: interRes.usage } : {}),
                                    memoryTainted: turnTaintedReasons.length > 0,
                                    taintReason: Array.from(new Set(turnTaintedReasons)).join('; ').slice(0, 180),
                                },
                            };
                        }
                        if (interRes.cancelled) {
                            return {
                                completed: false,
                                cancelled: true,
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr: interRes.error || new Error('Background interaction cancelled by user.'),
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                    interactionId: interRes.interactionId,
                                },
                            };
                        }
                        lastErr = interRes.error || new Error(`Gemini background interaction failed for ${primaryModel}`);
                        if (persistedId) {
                            return {
                                completed: false,
                                cancelled: false,
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr,
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                    interactionId: persistedId,
                                },
                            };
                        }
                        if (isKeyAuthOrDisabledError(lastErr)) {
                            wsCooldownTracker.markKeyDisabled(idx);
                            break;
                        }
                        if (!isRetryableTransientError(lastErr) && !shouldRotateGeminiKey(lastErr)) {
                            return {
                                completed: false,
                                cancelled: false,
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr,
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                },
                            };
                        }
                        if (attempt + 1 >= maxAttempts) {
                            if (shouldRotateGeminiKey(lastErr)) {
                                wsCooldownTracker.markPairCooldown(primaryModel, idx);
                            }
                            break;
                        }
                        const backoffMs = Math.min(15_000, 2000 * Math.pow(2, attempt));
                        await sleepWithAbort(backoffMs, isAborted);
                    }
                    catch (err) {
                        lastErr = err;
                        if (persistedId) {
                            return {
                                completed: false,
                                cancelled: isAborted(),
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr,
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                    interactionId: persistedId,
                                },
                            };
                        }
                        if (isKeyAuthOrDisabledError(err)) {
                            wsCooldownTracker.markKeyDisabled(idx);
                            break;
                        }
                        if (!isRetryableTransientError(err) && !shouldRotateGeminiKey(err)) {
                            return {
                                completed: false,
                                cancelled: isAborted(),
                                pausedForApproval: false,
                                pausedForTakeover: false,
                                approval: null,
                                lastErr,
                                compactionSummary: latestCompactionSummary,
                                contextIndex: latestContextIndex,
                                meta: {
                                    model: primaryModel,
                                    fallbackFrom: '',
                                    thinkingLevel: effectiveLevelKey,
                                    requestedThinkingLevel: requestedLevel,
                                },
                            };
                        }
                        if (attempt + 1 >= maxAttempts) {
                            if (shouldRotateGeminiKey(err)) {
                                wsCooldownTracker.markPairCooldown(primaryModel, idx);
                            }
                            break;
                        }
                        const backoffMs = Math.min(15_000, 2000 * Math.pow(2, attempt));
                        await sleepWithAbort(backoffMs, isAborted);
                    }
                }
            }
            if (usedClient && lastErr) {
                return {
                    completed: false,
                    cancelled: isAborted(),
                    pausedForApproval: false,
                    pausedForTakeover: false,
                    approval: null,
                    lastErr,
                    compactionSummary: latestCompactionSummary,
                    contextIndex: latestContextIndex,
                    meta: {
                        model: primaryModel,
                        fallbackFrom: '',
                        thinkingLevel: effectiveLevelKey,
                        requestedThinkingLevel: requestedLevel,
                        ...(usedInteractionId ? { interactionId: usedInteractionId } : {}),
                    },
                };
            }
        }
        if (!toolsEnabled && !src.pendingCall) {
            const loopRes = await runManagedToolLoop({
                keys,
                primaryModel,
                fallbackModels: [],
                requestedLevel,
                workerOffset,
                cooldownTracker: wsCooldownTracker,
                contents: initialContents,
                systemInstruction,
                compactionSummary: initialCompactionSummary,
                compactionMode,
                recapGraph: latestRecapGraph,
                focusState: latestFocusState,
                dtocState: latestDtocState,
                contextIndex: latestContextIndex,
                enableFocusTools: false,
                taskQuery: userIntentText,
                routingMode: 'deterministic',
                latencyMode: (isBackgroundQualityMode ? 'background_quality' : 'default') as 'background_quality' | 'default',
                pinPrimaryModel: true,
                banditRouter: null,
                cscrRouter: null,
                enableStepRoleRouting: false,
                threadRole,
                quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                quotaToday: deps.readQuotaTodaySnapshot(),
                qbatFeatures: src.qbatFeatures || toolCtx?.qbatInfo?.features || null,
                resolveRoutingContext: () => ({
                    qbatFeatures: toolCtx?.qbatInfo?.features || src.qbatFeatures || null,
                    quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                    quotaToday: deps.readQuotaTodaySnapshot(),
                }),
                toolDeclarations: [],
                round: startRound,
                maxRounds: 1,
                sharedStepBudget,
                runId: toolCtx.runId,
                workspaceId: wsId,
                thunkPool: wsThunkPool,
                onQuotaCharge: chargeCompactionQuotaOnce,
                saveArtifact: toolCtx.runId ? (art: LooseRecord) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
                summarizeHistory: ({ prompt }: { prompt?: string; models?: string[] }) => summarizeExpressLoopHistory({ prompt, models: [DEFAULT_PRIMARY_TEXT_MODEL], keys, isAborted }),
                isAborted,
                sleepFn: sleepWithAbort,
                generateRound: async () => ({ functionCalls: [], text: '' }),
                streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, onChunk }: StreamFinalArg) => {
                    let emittedAnyChunk = false;
                    return invokeWithClientFallback({
                        step,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        canRetry: () => !emittedAnyChunk,
                        fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                            const stream = await client.models.generateContentStream({
                                model: step.model,
                                contents: activeContents,
                                config: {
                                    systemInstruction: sysInst,
                                    thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                    abortSignal: sig,
                                },
                            });
                            let full = '';
                            for await (const chunk of iterateStreamWithAbort(stream, sig)) {
                                if (isAborted())
                                    break;
                                bumpTimer();
                                const text = typeof chunk?.text === 'string' ? chunk.text : '';
                                if (text) {
                                    emittedAnyChunk = true;
                                    full += text;
                                    onChunk?.(text);
                                }
                            }
                            return full;
                        },
                    });
                },
                executeCallBatch: async () => ({ paused: false, responseParts: [] }),
                onMeta: (m: LooseRecord & { model?: string; fallbackFrom?: string; thinkingLevel?: string; requestedThinkingLevel?: string }) => {
                    lastMeta = { ...lastMeta, ...m };
                    callbacks.onMeta?.(m);
                },
                onChunk: callbacks.onChunk,
                onModelFallback: (info: LooseRecord) => {
                    callbacks.onModelFallback?.(info);
                    if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                        serverRunStore.appendStep(String(toolCtx.runId), {
                            round: Number(info.round || 0),
                            kind: 'model_fallback',
                            toolName: String(info.toModel || ''),
                            status: 'done',
                            summary: `Fallback ${info.fromModel} -> ${info.toModel}: ${info.reason || 'transient error'}`,
                            eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                        });
                    }
                },
                onContextCompacted: (info: LooseRecord) => {
                    latestCompactionSummary = String(info.compactionSummary || '');
                    if (info.recapGraph)
                        latestRecapGraph = info.recapGraph;
                    callbacks.onContextCompacted?.(info);
                },
            });
            return {
                completed: loopRes.completed,
                cancelled: isAborted(),
                pausedForApproval: false,
                pausedForTakeover: false,
                approval: null,
                lastErr: loopRes.lastErr,
                compactionSummary: latestCompactionSummary,
                contextIndex: loopRes.contextIndex || latestContextIndex,
                contextPilotStats: loopRes.contextPilotStats || latestContextIndex?.stats || null,
                meta: {
                    ...(loopRes.meta || lastMeta),
                    ...(src.quotaThrottledReason ? { quotaThrottledReason: src.quotaThrottledReason } : {}),
                    ...(src.sleepComputeMatch?.hit
                        ? {
                            sleepComputeHit: true,
                            sleepComputeDraftHit: Boolean(src.sleepComputeMatch.draftHit),
                            sleepComputeInferenceCount: Array.isArray(src.sleepComputeMatch.relevantInferences)
                                ? src.sleepComputeMatch.relevantInferences.length
                                : 0,
                        }
                        : {}),
                    memoryTainted: turnTaintedReasons.length > 0,
                    taintReason: Array.from(new Set(turnTaintedReasons)).join('; ').slice(0, 180),
                },
            };
        }
        const scsManifest = enableScsForRun ? wsMcpRegistry?.getSharedContextSummary?.()?.manifest || '' : '';
        const loopSystemInstruction = scsManifest ? `${systemInstruction}\n\n${scsManifest}` : systemInstruction;
        const loopVars = {
            get lastUsedMcpTool() { return lastUsedMcpTool; },
            set lastUsedMcpTool(v) { lastUsedMcpTool = v; },
            get activeAbortCtrl() { return activeAbortCtrl; },
            set activeAbortCtrl(v) { activeAbortCtrl = v; },
            get lastMeta() { return lastMeta; },
            set lastMeta(v) { lastMeta = v; },
            get latestCompactionSummary() { return latestCompactionSummary; },
            set latestCompactionSummary(v) { latestCompactionSummary = v; },
            get latestCompactionState() { return latestCompactionState; },
            set latestCompactionState(v) { latestCompactionState = v; },
            get latestCacheMetrics() { return latestCacheMetrics; },
            set latestCacheMetrics(v) { latestCacheMetrics = v; },
            get latestRecapGraph() { return latestRecapGraph; },
            set latestRecapGraph(v) { latestRecapGraph = v; },
            get latestFocusState() { return latestFocusState; },
            set latestFocusState(v) { latestFocusState = v; },
            get latestDtocState() { return latestDtocState; },
            set latestDtocState(v) { latestDtocState = v; },
            get latestContextIndex() { return latestContextIndex; },
            set latestContextIndex(v) { latestContextIndex = v; },
            get latestSelfHealingState() { return latestSelfHealingState; },
            set latestSelfHealingState(v) { latestSelfHealingState = v; },
            get latestLegoRouting() { return latestLegoRouting; },
            set latestLegoRouting(v) { latestLegoRouting = v; },
            get pausedResult() { return pausedResult; },
            set pausedResult(v) { pausedResult = v; },
        };
        const baseLoopParams = {
            keys,
            primaryModel,
            fallbackModels: effectiveFallbackModels,
            requestedLevel,
            workerOffset,
            cooldownTracker: wsCooldownTracker,
            contents: initialContents,
            systemInstruction: loopSystemInstruction,
            compactionSummary: initialCompactionSummary,
            compactionMode,
            compactionState: latestCompactionState,
            appendOnlyCompactFn: compactionMode.trim().toLowerCase() === 'append_only_watermark'
                ? compactGeminiContentsAppendOnly
                : null,
            recapGraph: latestRecapGraph,
            focusState: latestFocusState,
            dtocState: latestDtocState,
            contextIndex: latestContextIndex,
            taskQuery: userIntentText,
            routingMode: 'deterministic' as const,
            latencyMode: (isBackgroundQualityMode ? 'background_quality' : 'default') as 'background_quality' | 'default',
            pinPrimaryModel: true,
            banditRouter: null,
            cscrRouter: null,
            enableStepRoleRouting: false,
            threadRole,
            quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
            quotaToday: deps.readQuotaTodaySnapshot(),
            qbatFeatures: src.qbatFeatures || toolCtx?.qbatInfo?.features || null,
            resolveRoutingContext: () => ({
                qbatFeatures: toolCtx?.qbatInfo?.features || src.qbatFeatures || null,
                quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                quotaToday: deps.readQuotaTodaySnapshot(),
            }),
            toolDeclarations: toolDecls,
            resolveToolDeclarations: () => [...toolDecls],
            round: startRound,
            maxRounds,
            sharedStepBudget,
            recentCallSignatures: src.recentCallSignatures || [],
            loopGuardState: src.loopGuardState || null,
            runId: toolCtx.runId,
            workspaceId: wsId,
            thunkPool: wsThunkPool,
            onQuotaCharge: chargeCompactionQuotaOnce,
            pendingCall: src.pendingCall || null,
            remainingCalls: src.remainingCalls || [],
            completedResponseParts: src.completedResponseParts || [],
            forceDecision: isResume ? decision : null,
            enableFocusTools: src.enableFocusTools ?? getStudyRuntimeFeatureDefaults(activePack).enableFocusTools,
            enableSpeculativeCache: src.enableSpeculativeCache ?? getStudyRuntimeFeatureDefaults(activePack).enableSpeculativeToolCache,
            speculativeCache: (src.enableSpeculativeCache ?? getStudyRuntimeFeatureDefaults(activePack).enableSpeculativeToolCache)
                ? (toolCtx.speculativeCache as ReturnType<typeof createSpeculativeToolCache> | null)
                : null,
            manageSpeculativeCacheInBatch: false,
            planCache: (src.enablePlanCache ?? getStudyRuntimeFeatureDefaults(activePack).enablePlanCache)
                ? wsPlanCache
                : null,
            enablePlanCache: src.enablePlanCache ?? getStudyRuntimeFeatureDefaults(activePack).enablePlanCache,
            enableCheckpointElision: enableCheckpointElisionForRun,
            routineId: src.routineId || '',
            domainPackId: activePack?.id || '',
            topicScope: src.topicScope || '',
            allowedConnectors: scopedTools.scope,
            memoryTainted: turnTaintedReasons.length > 0,
            enableSelfHealing: src.enableSelfHealing !== false,
            selfHealingState: latestSelfHealingState,
            enableObservationMasking: src.enableObservationMasking !== false,
            observationKeepLastTurns: src.observationKeepLastTurns ?? 3,
            observationMaskMinChars: src.observationMaskMinChars ?? 480,
            currentWorktreeEpoch: Number.isFinite(Number(src.worktreeEpoch)) ? Number(src.worktreeEpoch) : null,
            escalationAdapter: null,
            codingTurnRouter: !isBackgroundQualityMode && isCodeDomainPack(activePack) && src.enableTurnRouting !== false
                ? (() => {
                    const router = createCodingTurnRouter({
                        primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
                        fastModel: DEFAULT_PRIMARY_TEXT_MODEL,
                        frontierModel: DEFAULT_PRIMARY_TEXT_MODEL,
                        taskText: userIntentText,
                        planMode: Boolean(planModeActive),
                        allowCrossProviderToolTurns: false,
                    });
                    toolCtx.codingTurnRouter = router;
                    return {
                        routeTurn: ({ round, activeContents }: { round: number; activeContents: LooseRecord[] }) => {
                            const activity = extractLastRoundToolActivity(Array.isArray(activeContents) ? activeContents : []);
                            return router.routeTurn({
                                round,
                                lastToolCalls: activity.lastToolCalls,
                                lastToolResults: activity.lastToolResults,
                            });
                        },
                        getSummary: () => router.getSummary(),
                    };
                })()
                : null,
            onCodingTurnRouted: (info: LooseRecord) => {
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info?.round || 0),
                        kind: 'model_route',
                        toolName: `${info?.tier || 'fast'}:${info?.toModel || ''}`,
                        status: 'done',
                        summary: `Routed ${info?.fromModel} -> ${info?.toModel} [${info?.tier}] (${info?.reason || 'turn_signal'})`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            onModelEscalated: (info: LooseRecord) => {
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info?.round || 0),
                        kind: 'model_escalation',
                        toolName: `${info?.provider || 'external'}:${info?.toModel || ''}`,
                        status: 'done',
                        summary: `Escalated ${info?.fromModel} -> ${info?.provider}:${info?.toModel} (${(Array.isArray(info?.reasons) ? info.reasons : []).join(', ') || 'trajectory_signal'})`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            resolveToolAccessLevel: (toolName: string) => {
                const entry = mcpBundle.toolLookup.get(toolName);
                if (entry)
                    return entry.accessLevel === 'write' ? 'write' : 'read';
                if (isWorkspaceWriteTool(toolName) ||
                    isWebInteractiveTool(toolName) ||
                    isWebCredentialTool(toolName) ||
                    CODING_WRITE_TOOL_NAMES.has(toolName) ||
                    toolName === 'vm_write_file' ||
                    toolName === 'vm_edit_file' ||
                    toolName === 'vm_exec') {
                    return 'write';
                }
                return 'read';
            },
            refreshDriftedToolSchema: async ({ toolName }: { toolName?: string } = {}) => {
                if (!toolName)
                    return null;
                const entry = mcpBundle.toolLookup.get(toolName);
                if (!entry?.connector?.id || entry.connector.builtIn)
                    return null;
                try {
                    const refreshedConn = await wsMcpRegistry.refreshConnector(entry.connector.id);
                    if (refreshedConn && Array.isArray(refreshedConn.tools)) {
                        const updatedBundle = buildMcpGeminiToolDeclarations([refreshedConn], threadRole, undefined, {
                            routingConfig: routingCfg,
                            userIntentText,
                            includeDiscoveryMetaTool: false,
                        });
                        const refreshedEntry = updatedBundle?.toolLookup?.get(toolName);
                        const refreshedDecl = (updatedBundle?.declarations || []).find((d: LooseRecord) => d?.name === toolName);
                        if (refreshedEntry)
                            mcpBundle.toolLookup.set(toolName, refreshedEntry);
                        if (refreshedDecl) {
                            const idx = toolDecls.findIndex((d: LooseRecord) => d?.name === toolName);
                            if (idx >= 0)
                                toolDecls[idx] = refreshedDecl;
                            else
                                toolDecls.push(refreshedDecl);
                            return { schema: refreshedDecl.parameters || refreshedDecl, refreshed: true };
                        }
                    }
                }
                catch (err) {
                    console.warn('[chat-loop] tool schema refresh failed:', err instanceof Error ? err.message : String(err));
                }
                return null;
            },
            onSelfHealingEvent: (evt: LooseRecord | null | undefined) => {
                if (!evt)
                    return;
                const st = String(evt.state || '');
                if (st === 'healed' || st === 'exhausted' || st === 'blocked') {
                    const summaryMsg = st === 'healed'
                        ? `Self-healed ${evt.toolName} (${evt.category}) in ${evt.attempts || 1} attempt(s): ${(Array.isArray(evt.repairChanges) ? evt.repairChanges : []).slice(0, 3).join(', ')}`
                        : st === 'blocked'
                            ? `Self-healing halted ${evt.toolName}: ${evt.reason || 'security_blocked'}`
                            : `Self-healing exhausted ${evt.toolName} (${evt.category}): ${evt.reason || 'budget_cap'}`;
                    callbacks.onToolEvent?.({
                        id: makeThreadUid('heal'),
                        name: String(evt.toolName || 'self_healing'),
                        args: {},
                        status: st === 'healed' ? 'done' : 'error',
                        summary: summaryMsg.slice(0, 140),
                        layerLabel: `Self-Healing · ${st === 'healed' ? 'Healed' : st === 'blocked' ? 'Policy Stop' : 'Diagnostics'}`,
                        durationMs: 0,
                        addedCiteKeys: [],
                    });
                    if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                        serverRunStore.appendStep(String(toolCtx.runId), {
                            round: Number(evt.round || 0),
                            kind: 'self_healing',
                            toolName: String(evt.toolName || ''),
                            status: st === 'healed' ? 'done' : st === 'blocked' ? 'blocked' : 'error',
                            summary: summaryMsg.slice(0, 200),
                        });
                    }
                }
            },
            bindPlanSlots: ({ template, taskQuery: tq, topicScope: ts, keys: kList, cooldownTracker: tr, workerOffset: wOff }: Parameters<typeof bindPlanTemplateSlotsWithCascade>[0]) => bindPlanTemplateSlotsWithCascade({
                template,
                taskQuery: tq,
                topicScope: ts,
                keys: kList,
                model: DEFAULT_PRIMARY_TEXT_MODEL,
                fallbackModels: [],
                cooldownTracker: tr,
                workerOffset: wOff,
                callGeminiJson: async ({ step, model, thinkingLevel, prompt, responseSchema }: { step: LoopStepArg; model: string; thinkingLevel: string; prompt: string; responseSchema: unknown }) => invokeWithClientFallback({
                    step,
                    hasMoreModels: false,
                    primaryTimeoutCount: 0,
                    effectiveLevel: thinkingLevel,
                    fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                        const resp = await client.models.generateContent({
                            model,
                            contents: [{ role: 'user', parts: [{ text: prompt }] }],
                            config: {
                                thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                responseMimeType: 'application/json',
                                responseSchema,
                                abortSignal: sig,
                            },
                        });
                        bumpTimer();
                        const rawText = String(resp?.text || '').trim();
                        return rawText ? JSON.parse(rawText) : null;
                    },
                }),
            }),
            onPlanCacheHit: (hitInfo: LooseRecord) => {
                callbacks.onToolEvent?.({
                    id: makeThreadUid('apc'),
                    name: 'agentic_plan_cache',
                    args: { templateId: hitInfo?.templateId || '', stepCount: hitInfo?.stepCount || 0 },
                    status: 'done',
                    summary: `APC cache hit (${hitInfo?.stepCount || 0} steps bound via ${hitInfo?.binderModel || DEFAULT_PRIMARY_TEXT_MODEL})`,
                    layerLabel: 'APC · Test-Time Plan Cache',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: 0,
                        kind: 'apc_plan_hit',
                        toolName: String(hitInfo?.templateId || 'apc'),
                        status: 'done',
                        summary: `APC cache hit: ${hitInfo?.stepCount || 0} steps bound by ${hitInfo?.binderModel || DEFAULT_PRIMARY_TEXT_MODEL} (saved ${hitInfo?.roundsSaved || 1} Plan-Act rounds)`,
                    });
                }
            },
            onPlanTemplateExtracted: (extInfo: LooseRecord & { template?: { id?: unknown; steps?: unknown[]; slots?: unknown[] } }) => {
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && extInfo?.template) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: 0,
                        kind: 'apc_template_extracted',
                        toolName: String(extInfo.template.id || 'apc'),
                        status: 'done',
                        summary: `${extInfo.created ? 'Extracted' : 'Updated'} APC template (${extInfo.template.steps?.length || 0} steps, ${extInfo.template.slots?.length || 0} slots)`,
                    });
                }
            },
            resolveWorkspaceStateEpoch: createWorkspaceStateEpochResolver(() => String(toolCtx.codingSessionId || '')),
            onWorkspaceDeltaSync: serverSandbox?.snapshot
                ? async ({ round }: { round?: number } = {}) => serverSandbox.snapshot(wsId, { reason: 'crab_overlapped_turn_sync', round })
                : null,
            saveArtifact: toolCtx.runId ? (art: LooseRecord) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
            beforeCompact: toolCtx.codingSessionId && typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
                ? async ({ stage, round, turnCount }: { stage?: unknown; round?: unknown; turnCount?: unknown }) => {
                    try {
                        const pcRes = await codingMgrForSubagents.runLifecycleHooks({
                            workspaceId: wsId,
                            sessionId: String(toolCtx.codingSessionId || ''),
                            event: 'PreCompact',
                            toolName: 'context_compact',
                            args: { stage, round, turnCount },
                            context: { stage },
                        });
                        if (pcRes?.blocked) {
                            return { blocked: true, reason: pcRes.blockingFeedback || 'Blocked by PreCompact hook.' };
                        }
                    }
                    catch (err) {
                        console.warn('[chat-loop] PreCompact hook failed:', err instanceof Error ? err.message : String(err));
                    }
                    return { blocked: false };
                }
                : null,
            summarizeHistory: ({ prompt }: { prompt?: string; models?: string[] }) => summarizeExpressLoopHistory({ prompt, models: [DEFAULT_PRIMARY_TEXT_MODEL], keys, isAborted }),
            isAborted,
            sleepFn: sleepWithAbort,
            generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls }: GenerateRoundArg) => {
                return invokeWithClientFallback({
                    step,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                        const response = await client.models.generateContent({
                            model: step.model,
                            contents: activeContents,
                            config: {
                                systemInstruction: sysInst,
                                thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                ...(decls.length ? { tools: [{ functionDeclarations: decls }] } : {}),
                                abortSignal: sig,
                            },
                        });
                        bumpTimer();
                        const extracted = extractGeminiFunctionCalls(response);
                        const text = extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
                        return {
                            functionCalls: extracted.functionCalls,
                            text,
                            content: extracted.content,
                            usageMetadata: response?.usageMetadata || null,
                        };
                    },
                });
            },
            streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, onChunk }: StreamFinalArg) => {
                return invokeWithClientFallback({
                    step,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    fn: async (client: GeminiClientLike, thinkingLevelEnum: unknown, sig: AbortSignal, bumpTimer: () => void) => {
                        const finalStream = await client.models.generateContentStream({
                            model: step.model,
                            contents: activeContents,
                            config: {
                                systemInstruction: sysInst,
                                thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                abortSignal: sig,
                            },
                        });
                        let full = '';
                        for await (const chunk of iterateStreamWithAbort(finalStream, sig)) {
                            if (isAborted())
                                break;
                            bumpTimer();
                            const text = typeof chunk?.text === 'string' ? chunk.text : '';
                            if (text) {
                                full += text;
                                onChunk?.(text);
                            }
                        }
                        return full;
                    },
                });
            },
            executeCallBatch: createExecuteCallBatch({
                deps,
                runExpressSingleToolCall,
                decision,
                workspaceTokens,
                callbacks,
                isAborted,
                registerController,
                localEdge,
                serverRunStore,
                serverEgressProxy,
                serverCredentialBroker,
                src,
                requestedPrimaryModel: String(requestedPrimaryModel),
                requestedLevel: String(requestedLevel),
                threadRole: String(threadRole),
                roleFallbackModels,
                systemInstruction: String(systemInstruction),
                workerOffset: Number(workerOffset),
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
                legoTrajectory: {
                    recordToolStep: (step: LooseRecord) => legoTrajectory.recordToolStep(step as Parameters<typeof legoTrajectory.recordToolStep>[0]),
                },
                deriveLegoTestOutcome,
                loopVars,
            }),
            onMeta: (m: LooseRecord & { model?: string; fallbackFrom?: string; thinkingLevel?: string; requestedThinkingLevel?: string }) => {
                lastMeta = { ...lastMeta, ...m };
                const mModel = String(m?.model || latestLegoRouting.model || primaryModel);
                latestLegoRouting = {
                    model: mModel,
                    tier: inferLegoTier(mModel),
                    stepRole: String(m?.stepRole || latestLegoRouting.stepRole || 'general_reasoning'),
                    decisionReason: String(m?.routingDecisionReason || m?.decisionReason || latestLegoRouting.decisionReason || 'default'),
                    hardnessScore: typeof m?.hardnessScore === 'number' ? m.hardnessScore : latestLegoRouting.hardnessScore,
                };
                callbacks.onMeta?.(m);
            },
            onModelRouted: (info: LooseRecord & { decision?: { decisionReason?: unknown; hardnessScore?: unknown; switchedFromPrimary?: unknown }; cscrDecision?: { decisionReason?: unknown } }) => {
                if (info?.toModel) {
                    const routedModel = String(info.toModel);
                    latestLegoRouting = {
                        model: routedModel,
                        tier: inferLegoTier(routedModel),
                        stepRole: String(info?.stepRole || latestLegoRouting.stepRole || 'general_reasoning'),
                        decisionReason: String(info?.decision?.decisionReason || info?.cscrDecision?.decisionReason || 'router_r1_cscr'),
                        hardnessScore: typeof info?.decision?.hardnessScore === 'number' ? info.decision.hardnessScore : latestLegoRouting.hardnessScore,
                    };
                }
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined) && (info?.decision?.switchedFromPrimary || info?.fromModel !== info?.toModel)) {
                    const roleTag = info?.stepRole ? ` [${info.stepRole}]` : '';
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info.round || 0),
                        kind: 'model_routed',
                        toolName: String(info.toModel || ''),
                        status: 'done',
                        summary: `Routed ${info.fromModel} -> ${info.toModel}${roleTag} (${info?.decision?.decisionReason || 'router_r1_cscr'})`,
                    });
                }
            },
            onChunk: callbacks.onChunk,
            onModelFallback: (info: LooseRecord) => {
                callbacks.onModelFallback?.(info);
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info.round || 0),
                        kind: 'model_fallback',
                        toolName: String(info.toModel || ''),
                        status: 'done',
                        summary: `Fallback ${info.fromModel} -> ${info.toModel}: ${info.reason || 'transient error'}`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            onFocusConsolidated: (info: LooseRecord & { knowledgeBlock?: { phaseLabel?: unknown } }) => {
                if (info?.focusState)
                    latestFocusState = info.focusState;
                callbacks.onToolEvent?.({
                    id: makeThreadUid('focus'),
                    name: info?.toolName || 'checkpoint_focus',
                    args: { phaseLabel: info?.knowledgeBlock?.phaseLabel || '' },
                    status: 'done',
                    summary: `Focus "${info?.knowledgeBlock?.phaseLabel || 'phase'}" consolidated (pruned ${Number(info?.prunedTurns || 0)} turns, saved ${Number(info?.savedBytes || 0)}B)`,
                    layerLabel: 'Focus · Active Context Memory',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info?.round || 0),
                        kind: 'focus_consolidate',
                        toolName: String(info?.toolName || 'checkpoint_focus'),
                        status: 'done',
                        summary: `Focus "${info?.knowledgeBlock?.phaseLabel || 'phase'}" pruned ${Number(info?.prunedTurns || 0)} turns`,
                    });
                    serverRunStore.updateRunState?.(String(toolCtx.runId), 'running', {
                        focusState: latestFocusState,
                    });
                }
            },
            onContextCompacted: (info: LooseRecord) => {
                latestCompactionSummary = String(info.compactionSummary || '');
                if (info.compactionState && typeof info.compactionState === 'object') {
                    latestCompactionState = info.compactionState as LooseRecord;
                }
                if (info.cacheMetrics && typeof info.cacheMetrics === 'object') {
                    latestCacheMetrics = info.cacheMetrics as LooseRecord;
                }
                if (info.recapGraph)
                    latestRecapGraph = info.recapGraph;
                if (info.focusState)
                    latestFocusState = info.focusState;
                if (info.dtocState) {
                    latestDtocState = normalizeDtocState(info.dtocState);
                    toolCtx.dtocState = latestDtocState;
                }
                if (info.contextIndex)
                    latestContextIndex = normalizeContextPilotIndex(info.contextIndex);
                legoTrajectory.recordCompaction(info);
                callbacks.onContextCompacted?.(info);
                if (isValidAgentRunId(typeof toolCtx.runId === 'string' ? toolCtx.runId : undefined)) {
                    const recapTag = info.stage === 'focus_phase'
                        ? 'Focus active phase pruning'
                        : info.llmFallbackToRecap
                            ? 'ReCAP graph fallback after LLM timeout'
                            : info.llmCompactionSkipped
                                ? 'ReCAP graph zero-LLM'
                                : info.recapUsed
                                    ? 'ReCAP + summary'
                                    : info.compactorModel || 'fallback';
                    const msg = info.compacted
                        ? `Compacted ${info.foldedTurnCount} turns (${recapTag})`
                        : `Offloaded ${info.offloadedCount} large tool outputs (${info.savedBytes}B saved)`;
                    serverRunStore.appendStep(String(toolCtx.runId), {
                        round: Number(info.round || 0),
                        kind: 'compaction',
                        toolName: info.compacted ? info.compactorModel || 'recap-context-graph' : 'offload',
                        status: 'done',
                        summary: msg,
                        eventType: RUN_EVENT_TYPES.CONTEXT_COMPACTED,
                    });
                    if (info.dtocState) {
                        serverRunStore.updateRunState?.(String(toolCtx.runId), 'running', {
                            dtocState: latestDtocState,
                        });
                    }
                }
            },
            onRoundCheckpoint: (info: LooseRecord) => {
                const meta = (info.meta as typeof lastMeta | undefined) || lastMeta;
                latestCompactionSummary = String(info.compactionSummary || latestCompactionSummary);
                if (info.compactionState && typeof info.compactionState === 'object') {
                    latestCompactionState = info.compactionState as LooseRecord;
                }
                if (info.cacheMetrics && typeof info.cacheMetrics === 'object') {
                    latestCacheMetrics = info.cacheMetrics as LooseRecord;
                }
                if (info.recapGraph)
                    latestRecapGraph = info.recapGraph;
                if (info.focusState)
                    latestFocusState = info.focusState;
                if (info.dtocState) {
                    latestDtocState = normalizeDtocState(info.dtocState);
                    toolCtx.dtocState = latestDtocState;
                }
                if (info.contextIndex)
                    latestContextIndex = normalizeContextPilotIndex(info.contextIndex);
                if (info.selfHealingState)
                    latestSelfHealingState = normalizeSelfHealingState(info.selfHealingState);
                const cp = buildLoopCheckpoint({
                    jobId: toolCtx.jobId,
                    runId: toolCtx.runId,
                    kind: 'chat',
                    threadId: toolCtx.threadId,
                    model: meta.model,
                    requestedPrimaryModel,
                    thinkingLevel: meta.thinkingLevel,
                    requestedLevel,
                    workerOffset,
                    threadRole,
                    topicScope: src.topicScope || '',
                    filterEnabled: src.filterEnabled !== false,
                    allowedConnectors: scopedTools.scope,
                    systemInstruction,
                    loopContents: info.activeContents,
                    ropeStore: info.ropeStore || null,
                    ropeRootHash: info.ropeRootHash || '',
                    hashropeStats: info.hashropeStats || null,
                    transientStats: info.transientStats || null,
                    recapGraph: latestRecapGraph,
                    focusState: latestFocusState,
                    dtocState: latestDtocState,
                    contextIndex: latestContextIndex,
                    selfHealingState: latestSelfHealingState,
                    traceSteps: Array.isArray(info.traceSteps) ? info.traceSteps : [],
                    compactionSummary: latestCompactionSummary,
                    compactionState: latestCompactionState,
                    citedSources: toolCtx.citedSources,
                    taintedReasons: turnTaintedReasons,
                    capabilityVars: toolCtx.capabilityVars,
                    ptcState: toolCtx.ptcState,
                    ifcState: toolCtx.ifcState,
                    progentPolicy: toolCtx.progentPolicy,
                    racState: toolCtx.racState,
                    recentCallSignatures: info.recentCallSignatures,
                    loopGuardState: info.loopGuardState || null,
                    workspaceId: toolCtx.workspaceId,
                    domainPackId: activePack.id,
                    sandboxMode: toolCtx.sandboxMode,
                    isAutonomous: toolCtx.isAutonomous,
                    isBackground: toolCtx.isBackground,
                    round: info.round,
                    maxRounds,
                    sliceRounds: src.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS,
                    checkpointElision: info.checkpointElision || null,
                    fallbackModels: roleFallbackModels,
                });
                callbacks.onRoundCheckpoint?.({
                    ...cp,
                    toolCount: Number(info.toolCount || 0),
                    ...(info.checkpointElision ? { checkpointElision: info.checkpointElision } : {}),
                });
            },
            onLoopGuardStop: ({ verdict, loopMsg }: { verdict: { toolName: string; promptMessage: string }; loopMsg: string }) => {
                callbacks.onToolEvent?.({
                    id: makeThreadUid('loop'),
                    name: verdict.toolName,
                    args: {},
                    status: 'error',
                    summary: verdict.promptMessage.slice(0, 140),
                    layerLabel: 'Loop Guard',
                    durationMs: 0,
                    addedCiteKeys: [],
                });
                callbacks.onChunk?.(loopMsg);
            },
        };
        const useLeanCodingLoop = isCodePackForRun &&
            !isResume &&
            !src.pendingCall &&
            String(src.codingLoopMode || '').trim().toLowerCase() === 'lean';
        const runLeanCodingLoopAdapter = createRunLeanCodingLoopAdapter({
            deps,
            keys,
            callbacks,
            isAborted,
            src,
            requestedPrimaryModel: String(requestedPrimaryModel),
            primaryModel,
            requestedLevel: String(requestedLevel),
            roleFallbackModels,
            initialContents,
            systemInstruction: String(systemInstruction),
            workerOffset: Number(workerOffset),
            maxRounds,
            wsCooldownTracker,
            userIntentText,
            sharedStepBudget,
            toolsEnabled,
            planModeActive,
            toolDecls,
            toolCtx,
            loopSystemInstruction: String(loopSystemInstruction),
            baseLoopParams,
            loopVars,
        });
        const loopRes = useLeanCodingLoop
            ? await runLeanCodingLoopAdapter()
            : await runManagedToolLoop(baseLoopParams);
        let stopHookOutcome = null;
        let activeLoopRes = loopRes;
        const MAX_STOP_HOOK_RETRIES = 2;
        let stopHookRetries = 0;
        while (!activeLoopRes.pausedForApproval &&
            !activeLoopRes.pausedForTakeover &&
            !loopVars.pausedResult?.paused &&
            toolCtx.codingSessionId &&
            typeof codingMgrForSubagents?.runLifecycleHooks === 'function') {
            try {
                stopHookOutcome = await codingMgrForSubagents.runLifecycleHooks({
                    workspaceId: wsId,
                    sessionId: String(toolCtx.codingSessionId || ''),
                    event: 'Stop',
                    toolName: 'agent_turn_stop',
                    args: { completed: Boolean(activeLoopRes.completed), attempt: stopHookRetries + 1 },
                    context: { stage: 'stop' },
                });
            }
            catch {
                break;
            }
            if (!stopHookOutcome?.blocked || !stopHookOutcome.blockingFeedback)
                break;
            if (isAborted() || stopHookRetries >= MAX_STOP_HOOK_RETRIES || !sharedStepBudget.canConsume(1)) {
                callbacks.onChunk?.(`\n\n> **Stop hook blocked completion:** ${stopHookOutcome.blockingFeedback}\n`);
                break;
            }
            stopHookRetries += 1;
            callbacks.onChunk?.(`\n\n> **Stop hook blocked completion (retry ${stopHookRetries}/${MAX_STOP_HOOK_RETRIES}):** ${stopHookOutcome.blockingFeedback}\n\n`);
            const retryStartRound = Math.max(0, Number(activeLoopRes.round ?? startRound) + 1);
            const retryMaxRounds = clampMaxRunSteps(Math.min(maxRounds + 4, retryStartRound + Math.min(4, Math.max(1, sharedStepBudget.remaining()))));
            activeLoopRes = await runManagedToolLoop({
                ...baseLoopParams,
                contents: [
                    ...initialContents,
                    {
                        role: 'user',
                        parts: [
                            {
                                text: `[Stop hook blocked completion (exit 2), retry ${stopHookRetries}/${MAX_STOP_HOOK_RETRIES}]: ${stopHookOutcome.blockingFeedback}\nAddress this blocking feedback completely before finishing.`,
                            },
                        ],
                    },
                ],
                compactionSummary: activeLoopRes.compactionSummary || latestCompactionSummary,
                compactionState: activeLoopRes.compactionState || latestCompactionState,
                focusState: activeLoopRes.focusState || latestFocusState,
                dtocState: activeLoopRes.dtocState || latestDtocState,
                contextIndex: activeLoopRes.contextIndex || latestContextIndex,
                selfHealingState: activeLoopRes.selfHealingState || latestSelfHealingState,
                round: retryStartRound,
                maxRounds: retryMaxRounds,
                pendingCall: null,
                remainingCalls: [],
                completedResponseParts: [],
                forceDecision: null,
                enablePlanCache: false,
            });
        }
        if (resolvedRunId && !activeLoopRes.pausedForApproval && !activeLoopRes.pausedForTakeover && !loopVars.pausedResult?.paused) {
            serverEgressProxy?.closeRunEgressScope?.(resolvedRunId);
        }
        const resolvedMeta = activeLoopRes.meta || lastMeta;
        let legoTrajectorySummary = null;
        let finalDiffOut = null;
        let criticReview = null;
        const codingRoutingSummary = toolCtx.codingTurnRouter?.getSummary?.() || null;
        if ((isCodePackForRun || toolCtx.codingSessionId) &&
            !activeLoopRes.pausedForApproval &&
            !activeLoopRes.pausedForTakeover &&
            !loopVars.pausedResult?.paused) {
            try {
                const trajCodingMgr = codingMgrForSubagents || deps.getCodingManager?.();
                if (toolCtx.codingSessionId && typeof trajCodingMgr?.getDiff === 'function') {
                    finalDiffOut = await trajCodingMgr.getDiff({
                        workspaceId: wsId,
                        sessionId: String(toolCtx.codingSessionId),
                    });
                    if (finalDiffOut?.ok) {
                        legoTrajectory.setFinalDiff({
                            patch: finalDiffOut.patch || '',
                            totalFiles: Array.isArray(finalDiffOut.files) ? finalDiffOut.files.length : 0,
                            additions: Number(finalDiffOut.stats?.additions || 0),
                            deletions: Number(finalDiffOut.stats?.deletions || 0),
                        });
                    }
                }
                const escCount = Number((codingRoutingSummary as { escalations?: unknown } | null)?.escalations || 0);
                if (src.enableDiffCritic !== false &&
                    toolCtx.codingTurnRouter?.config &&
                    finalDiffOut?.ok &&
                    activeLoopRes.completed) {
                    const filesChanged = Array.isArray(finalDiffOut.files)
                        ? finalDiffOut.files.map((f: string | { path?: unknown }) => String(typeof f === 'string' ? f : f?.path || '')).filter(Boolean)
                        : [];
                    const gate = evaluateFinalDiffCriticGate({
                        patch: String(finalDiffOut.patch || ''),
                        filesChanged,
                        additions: Number(finalDiffOut.stats?.additions || 0),
                        deletions: Number(finalDiffOut.stats?.deletions || 0),
                        hadFailures: Boolean(stopHookRetries > 0 || escCount > 0),
                    }, toolCtx.codingTurnRouter.config, String((resolvedMeta as LooseRecord | undefined)?.model || primaryModel));
                    criticReview = {
                        ran: false,
                        skippedReason: gate.reason,
                        verdict: 'APPROVE',
                        summary: `Critic skipped (${gate.reason}).`,
                        findings: [],
                        riskScore: gate.riskScore,
                        riskReasons: gate.riskReasons,
                    };
                }
                const finalizedTraj = legoTrajectory.finalize({
                    completed: Boolean(activeLoopRes.completed),
                    primaryModel: String((resolvedMeta as LooseRecord | undefined)?.model || primaryModel),
                });
                if (typeof trajCodingMgr?.recordLegoRlTrajectory === 'function') {
                    trajCodingMgr.recordLegoRlTrajectory(finalizedTraj, {
                        workspaceId: wsId,
                        sessionId: String(toolCtx.codingSessionId || ''),
                    });
                }
                legoTrajectorySummary = {
                    trajectoryId: finalizedTraj.trajectoryId,
                    reward: finalizedTraj.reward,
                    resolved: finalizedTraj.resolved,
                    stepCount: finalizedTraj.steps.length,
                    promptHash: finalizedTraj.promptHash,
                };
            }
            catch (err) {
                console.warn('[chat-loop] trajectory finalization failed:', err instanceof Error ? err.message : String(err));
            }
        }
        const activeLoopRec = activeLoopRes as LooseRecord;
        const loopResRec = loopRes as LooseRecord;
        const dtocObj = (activeLoopRes.dtocState || latestDtocState) as LooseRecord | null | undefined;
        return {
            completed: activeLoopRes.completed,
            pausedForApproval: Boolean(activeLoopRes.pausedForApproval || loopVars.pausedResult?.pausedForApproval),
            pausedForTakeover: Boolean(activeLoopRes.pausedForTakeover || loopVars.pausedResult?.pausedForTakeover),
            approval: activeLoopRes.approval || loopVars.pausedResult?.approval || null,
            lastErr: activeLoopRes.lastErr,
            compactionSummary: activeLoopRes.compactionSummary || latestCompactionSummary,
            compactionState: activeLoopRes.compactionState || latestCompactionState,
            ...(activeLoopRes.cacheMetrics || latestCacheMetrics
                ? { cacheMetrics: activeLoopRes.cacheMetrics || latestCacheMetrics }
                : {}),
            focusState: activeLoopRes.focusState || latestFocusState,
            dtocState: activeLoopRes.dtocState || latestDtocState,
            dtocStats: dtocObj?.stats || null,
            contextIndex: activeLoopRes.contextIndex || latestContextIndex,
            contextPilotStats: activeLoopRec.contextPilotStats || latestContextIndex?.stats || null,
            checkpointElisionStats: activeLoopRec.checkpointElisionStats || null,
            apcStats: activeLoopRec.apcStats || null,
            apcResult: activeLoopRec.apcResult || null,
            racState: toolCtx.racState || null,
            racStats: toolCtx.racState?.stats || null,
            selfHealingState: activeLoopRes.selfHealingState || latestSelfHealingState || null,
            selfHealingStats: activeLoopRec.selfHealingStats || latestSelfHealingState?.stats || null,
            scsStats: wsMcpRegistry?.getSharedContextSummary?.()?.stats || null,
            sharedBudgetStats: activeLoopRes.sharedBudgetStats || sharedStepBudget.snapshot(),
            ...(activeLoopRes.earlyStopReason ? { earlyStopReason: activeLoopRes.earlyStopReason } : {}),
            ...(activeLoopRec.loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
            ...(activeLoopRes.lastPassingVerification ? { lastPassingVerification: activeLoopRes.lastPassingVerification } : {}),
            ...(activeLoopRec.groundedProgress ? { groundedProgress: activeLoopRec.groundedProgress } : {}),
            meta: {
                ...resolvedMeta,
                ...(codingRoutingSummary ? { codingRoutingSummary } : {}),
                ...(criticReview ? { criticReview } : {}),
                ...(legoTrajectorySummary
                    ? {
                        legoTrajectoryId: legoTrajectorySummary.trajectoryId,
                        legoTrajectorySummary,
                    }
                    : {}),
                ...(src.quotaThrottledReason ? { quotaThrottledReason: src.quotaThrottledReason } : {}),
                ...(stopHookOutcome?.results?.length
                    ? {
                        stopHookBlocked: Boolean(stopHookOutcome.blocked),
                        ...(stopHookOutcome.blockingFeedback ? { stopHookFeedback: stopHookOutcome.blockingFeedback } : {}),
                    }
                    : {}),
                memoryTainted: turnTaintedReasons.length > 0,
                taintReason: Array.from(new Set(turnTaintedReasons)).join('; ').slice(0, 180),
                ...(toolCtx.progentPolicy ? { progentPolicy: toolCtx.progentPolicy } : {}),
                ...(toolCtx.racState ? { racState: toolCtx.racState } : {}),
                ...(loopResRec.checkpointElisionStats ? { checkpointElisionStats: loopResRec.checkpointElisionStats } : {}),
                ...(loopResRec.selfHealingStats ? { selfHealingStats: loopResRec.selfHealingStats } : {}),
                ...(loopResRec.apcResult ? { apcResult: loopResRec.apcResult } : {}),
                ...(activeLoopRes.earlyStopReason ? { earlyStopReason: activeLoopRes.earlyStopReason } : {}),
                ...(activeLoopRec.loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
                ...(activeLoopRes.lastPassingVerification ? { lastPassingVerification: activeLoopRes.lastPassingVerification } : {}),
                ...(activeLoopRec.groundedProgress ? { groundedProgress: activeLoopRec.groundedProgress } : {}),
                ...(wsMcpRegistry?.getSharedContextSummary ? { scsStats: wsMcpRegistry.getSharedContextSummary().stats } : {}),
                ...(src.sleepComputeMatch?.hit
                    ? {
                        sleepComputeHit: true,
                        sleepComputeDraftHit: Boolean(src.sleepComputeMatch.draftHit),
                        sleepComputeInferenceCount: Array.isArray(src.sleepComputeMatch.relevantInferences)
                            ? src.sleepComputeMatch.relevantInferences.length
                            : 0,
                    }
                    : {}),
            },
        };
    }
    return runExpressManagedLoop;
}

