// @ts-nocheck
// Restored from compiled artifact: dist/server/services/chat-loop-managed-loop.js
import { ThinkingLevel, } from '@google/genai';
import { DEFAULT_PRIMARY_TEXT_MODEL, isKeyAuthOrDisabledError, isVertexExpressKey, resolveThinkingLevelForModel, unwrapGeminiError, } from '../../../server-keys.mjs';
import { isValidAgentRunId, } from '../../../server-runs.mjs';
import { buildRoleFallbackModels, extractGeminiFunctionCalls, getKbToolDeclarations, makeThreadUid, } from '../../../web/lib/project-core.mjs';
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
import { THINKING_LEVEL_MAP, iterateStreamWithAbort, raceWithAbort, sleepWithAbort, } from './ai-runtime.js';
import { getSharedProviderEscalationRuntime, } from './provider-escalation-runtime.js';
import { extractSubagentJsonSummary, pickSubagentModelForTier, } from './chat-loop-helpers.js';
import { runCodingAgentLoop, } from './coding-agent-loop.js';
import { compactGeminiContentsAppendOnly, } from './append-only-compaction.js';
import { buildCriticPrompt, createCodingTurnRouter, evaluateFinalDiffCriticGate, extractLastRoundToolActivity, parseCriticVerdict, } from './coding-model-router.js';
export function createRunExpressManagedLoop({ deps, parseChatRequestParams, summarizeExpressLoopHistory, executeCacheableReadForPrefetch, runExpressSingleToolCall, }) {
    async function runExpressManagedLoop({ keys, params = null, pausedState = null, decision = null, workspaceTokens = {}, callbacks = {}, isAborted = () => false, registerController = (_ctrl: AbortController | null) => { }, }) {
        const localEdge = deps.getLocalEdge();
        const serverRunStore = deps.getServerRunStore();
        const serverEgressProxy = deps.getServerEgressProxy();
        const serverSandbox = deps.getServerSandbox?.() || null;
        const serverCredentialBroker = deps.getCredentialBroker();
        const connectedBrowserClientWs = deps.getConnectedBrowserClientWs();
        const isResume = Boolean(pausedState);
        const src = pausedState || params || {};
        const requestedPrimaryModel = src.requestedPrimaryModel || src.model || DEFAULT_PRIMARY_TEXT_MODEL;
        const primaryModel = isResume ? src.model || requestedPrimaryModel : requestedPrimaryModel;
        const requestedLevel = src.requestedLevel || src.thinkingLevel || 'HIGH';
        const threadRole = src.threadRole || 'worker';
        const roleFallbackModels = Array.isArray(src.roleFallbackModels) && src.roleFallbackModels.length
            ? src.roleFallbackModels
            : Array.isArray(src.fallbackModels) && src.fallbackModels.length
                ? src.fallbackModels
                : buildRoleFallbackModels(primaryModel, threadRole);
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
        const wsPilotRouter = deps.getPilotRouterForWorkspace(wsId);
        const wsCscrRouter = deps.getCscrRouterForWorkspace(wsId);
        const wsThunkPool = deps.getThunkPoolForWorkspace(wsId);
        const wsPlanCache = deps.getPlanCacheForWorkspace?.(wsId) || null;
        const chargeCompactionQuotaOnce = ({ creditKey, model }) => {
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
            ? lastUserMsg.parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join(' ').slice(0, 1000)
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
        const activePack = src.activePack || wsCtx?.getActiveDomainPack?.(src.domainPackId || '') || deps.resolveActiveDomainPack(src.domainPackId || '');
        const isCodePackForRun = isCodeDomainPack(activePack);
        const sharedStepBudget = src.sharedStepBudget &&
            typeof src.sharedStepBudget.consume === 'function' &&
            typeof src.sharedStepBudget.snapshot === 'function'
            ? src.sharedStepBudget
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
                allDeclarations: rawScopedTools.allDeclarations.filter((d) => !isStudyArtifactWidgetToolName(String(d?.name || ''), rawScopedTools.mcpBundle?.toolLookup?.get(String(d?.name || '')) || null)),
            };
        const mcpBundle = scopedTools.mcpBundle;
        const usedMcpTools = [];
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
            if (decision.ifcEndorsement) {
                hydratedIfcState = addIfcEndorsementToState(hydratedIfcState, decision.ifcEndorsement);
            }
            if (decision.ifcDeclassification) {
                hydratedIfcState = addIfcDeclassificationToState(hydratedIfcState, decision.ifcDeclassification);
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
        if (userIntentText && !(hydratedRacState.decisionGraph?.nodes || []).some((n) => n.kind === 'user_intent')) {
            hydratedRacState = recordDdgObservation(hydratedRacState, {
                kind: 'user_intent',
                toolName: 'user_prompt',
                connectorId: 'user_root',
                text: userIntentText,
                poisoned: false,
                round: startRound,
            }).state;
        }
        let activeAbortCtrl = null;
        const toolCtx = {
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
                ? (approval, timeoutMs) => deps.dispatchBrowserClientToolOverWs(approval, timeoutMs, wsId)
                : null,
            allowedConnectors: scopedTools.scope,
            taintedReasons: turnTaintedReasons,
            capabilityVars: normalizeCapabilityVarMap(src.capabilityVars || {}),
            ptcState: normalizePtcState(src.ptcState || hydratedInitial?.ptcState || {}).state,
            dtocState: normalizeDtocState(src.dtocState || hydratedInitial?.dtocState || null),
            ifcState: hydratedIfcState,
            progentPolicy: activeProgentPolicy,
            racState: hydratedRacState,
            ephemeralArtifacts: new Map(),
            speculativeCache: src.enableSpeculativeCache === true
                ? deps.getSpeculativeCacheForWorkspace?.(wsId) || createSpeculativeToolCache({ maxEntries: 160 })
                : null,
            geminiKeys: keys,
            currentRound: startRound,
            get abortSignal() {
                return activeAbortCtrl?.signal;
            },
            citedSources: initialSources.map((s) => ({ ...s })),
            embedClauses: (clauses) => deps.embedClausesServer(clauses),
            filterCandidates: (payload) => deps.filterCandidatesServer({
                ...payload,
                isAborted: () => Boolean(isAborted() || activeAbortCtrl?.signal?.aborted),
            }),
        };
        let lastMeta = {
            model: primaryModel,
            fallbackFrom: primaryModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
            thinkingLevel: resolveThinkingLevelForModel(requestedLevel, primaryModel),
            requestedThinkingLevel: requestedLevel,
        };
        let latestCompactionSummary = initialCompactionSummary;
        let latestCompactionState = src.compactionState || hydratedInitial?.compactionState || null;
        let latestCacheMetrics = null;
        let latestRecapGraph = src.recapGraph || hydratedInitial?.recapGraph || null;
        let latestFocusState = src.focusState || hydratedInitial?.focusState || null;
        let latestDtocState = toolCtx.dtocState;
        let latestContextIndex = normalizeContextPilotIndex(src.contextIndex || hydratedInitial?.contextIndex || null);
        let latestSelfHealingState = src.selfHealingState || hydratedInitial?.selfHealingState
            ? normalizeSelfHealingState(src.selfHealingState || hydratedInitial?.selfHealingState)
            : null;
        const compactionMode = String(src.compactionMode || (isCodePackForRun ? 'append_only_watermark' : 'recap_hybrid'));
        let pausedResult = null;
        const invokeWithClientFallback = async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, fn }) => {
            const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevel] || ThinkingLevel.HIGH;
            let firstChunkTimeoutMs;
            if (!hasMoreModels) {
                firstChunkTimeoutMs = effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : 38000;
            }
            else if (!step.isFallbackModel) {
                const basePrimaryMs = effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : effectiveLevel === 'LOW' ? 24000 : 35000;
                firstChunkTimeoutMs = primaryTimeoutCount > 0 ? Math.min(basePrimaryMs, 20000) : basePrimaryMs;
            }
            else {
                firstChunkTimeoutMs = effectiveLevel === 'HIGH' ? 35000 : effectiveLevel === 'LOW' ? 18000 : 25000;
            }
            const idleChunkTimeoutMs = 20000;
            const ctrl = new AbortController();
            activeAbortCtrl = ctrl;
            registerController(ctrl);
            let timedOut = false;
            let attemptTimer = setTimeout(() => {
                timedOut = true;
                ctrl.abort(new Error(`Gemini request timed out after ${Math.round(firstChunkTimeoutMs / 1000)}s`));
            }, firstChunkTimeoutMs);
            const bumpTimer = () => {
                clearTimeout(attemptTimer);
                attemptTimer = setTimeout(() => {
                    timedOut = true;
                    ctrl.abort(new Error(`Gemini stream stalled after ${Math.round(idleChunkTimeoutMs / 1000)}s`));
                }, idleChunkTimeoutMs);
            };
            const primaryAi = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
            if (!primaryAi) {
                clearTimeout(attemptTimer);
                throw new Error('Failed to construct Gemini client');
            }
            try {
                try {
                    return await raceWithAbort(fn(primaryAi, effectiveThinkingLevel, ctrl.signal, bumpTimer), ctrl.signal, `Gemini (${step.model}) aborted or timed out`);
                }
                catch (primaryErr) {
                    const { code: primaryCode } = unwrapGeminiError(primaryErr);
                    const canFallbackVertex = !isAborted() &&
                        !timedOut &&
                        isVertexExpressKey(step.apiKey) &&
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
                if (timedOut) {
                    throw Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), {
                        name: 'TimeoutError',
                        status: 504,
                    });
                }
                throw err;
            }
            finally {
                clearTimeout(attemptTimer);
                activeAbortCtrl = null;
                registerController(null);
            }
        };
        const inferLegoTier = (mName) => {
            const low = String(mName || '').toLowerCase();
            if (low.includes('hydrogen') || low.includes('pro') || low.includes('opus'))
                return 'frontier';
            if (low.includes('lite') || low.includes('mini') || low.includes('haiku'))
                return 'flash_lite';
            return 'flash';
        };
        const legoTrajectory = createLegoRlTrajectoryBuilder({
            runId: resolvedRunId,
            sessionId: toolCtx.codingSessionId || '',
            workspaceId: wsId,
            domainPackId: activePack?.id || 'general',
            harnessVersion: 'code-pack-2026.12',
            source: 'live_loop',
            promptText: userIntentText,
            primaryModel,
        });
        let latestLegoRouting = {
            model: primaryModel,
            tier: inferLegoTier(primaryModel),
            stepRole: 'general_reasoning',
            decisionReason: 'primary',
            hardnessScore: null,
        };
        const deriveLegoTestOutcome = (tName, tArgs, tRes) => {
            if (!tRes || typeof tRes !== 'object')
                return null;
            if (tName === 'code_verify_patch') {
                const diagPassed = tRes?.deterministic?.diagnostics?.passed ?? tRes?.deterministic?.diagnostics?.ok ?? null;
                const secPassed = tRes?.deterministic?.security?.passed ?? null;
                const testsPassed = tRes?.deterministic?.tests?.passed ?? tRes?.deterministic?.tests?.ok;
                const passed = typeof tRes?.passed === 'boolean'
                    ? tRes.passed
                    : Boolean(tRes?.ok && diagPassed !== false && secPassed !== false && testsPassed !== false);
                return {
                    status: passed ? 'passed' : 'failed',
                    command: 'code_verify_patch',
                    exitCode: passed ? 0 : 1,
                    diagnosticsPassed: typeof diagPassed === 'boolean' ? diagPassed : null,
                    securityPassed: typeof secPassed === 'boolean' ? secPassed : null,
                    draFlaggedHunks: typeof tRes?.dra?.flaggedCount === 'number' ? tRes.dra.flaggedCount : null,
                };
            }
            if (tName === 'code_ship_check') {
                const diagPassed = tRes?.checks?.diagnostics?.passed ?? null;
                const secPassed = tRes?.checks?.security?.passed ?? null;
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
        const createWorkspaceStateEpochResolver = (getSessionId, { includeSandbox = true } = {}) => {
            const canReadSandbox = includeSandbox && typeof serverSandbox?.getWorkspaceStateEpoch === 'function';
            const canReadWorktree = typeof codingMgrForSubagents?.getWorktreeEpoch === 'function';
            if (!canReadSandbox && !canReadWorktree)
                return null;
            return ({ refresh } = {}) => {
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
            toolCtx.runBlindVerifier = async ({ prompt } = {}) => {
                if (!prompt)
                    return '';
                const out = await summarizeExpressLoopHistory({ prompt, keys, isAborted });
                return typeof out === 'string' ? out : String(out?.text || out?.summary || '');
            };
            toolCtx.runUltracodeJudge = async ({ prompt } = {}) => {
                if (!prompt)
                    return '';
                const out = await summarizeExpressLoopHistory({ prompt, keys, isAborted });
                return typeof out === 'string' ? out : String(out?.text || out?.summary || '');
            };
            toolCtx.runUltracodeCandidate = async ({ spec, candidateSession, baseCommit, pdrPrompt, }) => {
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
                const candToolDecls = toolDecls.filter((d) => candAllowedSet.has(String(d?.name || '')));
                const candToolCtx = {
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
                    primaryModel,
                    fallbackModels: roleFallbackModels.filter((m) => m !== primaryModel),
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
                    banditRouter: wsPilotRouter,
                    cscrRouter: wsCscrRouter,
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
                    summarizeHistory: ({ prompt, models }) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
                    isAborted,
                    sleepFn: sleepWithAbort,
                    generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls, }) => invokeWithClientFallback({
                        step,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                    streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, }) => invokeWithClientFallback({
                        step,
                        hasMoreModels,
                        primaryTimeoutCount,
                        effectiveLevel,
                        fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                    executeCallBatch: async ({ calls, round: curRound }) => {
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
                                fc,
                                mcpLookup: mcpBundle.toolLookup,
                                toolCtx: candToolCtx,
                                callbacks: {
                                    onToolEvent: (ev) => callbacks.onToolEvent?.({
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
            toolCtx.spawnSubagent = async (subArgs = {}) => {
                const curDepth = Number(toolCtx.subagentDepth || 0);
                if (curDepth >= 2) {
                    return {
                        ok: false,
                        status: 400,
                        error: 'Maximum subagent nesting depth (2) reached.',
                    };
                }
                if (!sharedStepBudget.canConsume(1)) {
                    return {
                        ok: false,
                        status: 429,
                        error: 'Shared run step ceiling reached; cannot spawn subagent.',
                    };
                }
                const parentSessionId = String(subArgs.sessionId || toolCtx.codingSessionId || '').trim().slice(0, 64);
                const taskPrompt = String(subArgs.task || '').trim().slice(0, 16_000);
                if (!parentSessionId || !taskPrompt) {
                    return {
                        ok: false,
                        status: 400,
                        error: 'code_spawn_subagent requires both sessionId and task.',
                    };
                }
                const parentSum = codingMgrForSubagents.getSessionSummary?.(wsId, parentSessionId);
                if (!parentSum?.ok || !parentSum.session) {
                    return {
                        ok: false,
                        status: 404,
                        error: `Parent coding session "${parentSessionId}" not found.`,
                    };
                }
                const parentAvailNames = toolDecls.map((d) => String(d?.name || '')).filter(Boolean);
                const requestedName = String(subArgs.name || '').trim();
                let def = null;
                if (requestedName) {
                    const resolvedDef = codingMgrForSubagents.resolveSubagentDefinition?.({
                        workspaceId: wsId,
                        sessionId: parentSessionId,
                        name: requestedName,
                        availableTools: parentAvailNames,
                    });
                    if (!resolvedDef?.ok || !resolvedDef.subagent) {
                        return {
                            ok: false,
                            status: resolvedDef?.status || 404,
                            error: resolvedDef?.error || `Subagent definition "${requestedName}" not found.`,
                        };
                    }
                    def = resolvedDef.subagent;
                }
                else {
                    def = {
                        name: 'ad-hoc',
                        description: 'Focused ad-hoc coding subagent',
                        tools: [
                            'code_glob',
                            'code_grep',
                            'code_read_file',
                            'code_diff',
                            'code_inspect',
                            'code_localize',
                            'code_lsp_symbols',
                            'code_lsp_hover',
                            'code_lsp_definition',
                            'code_lsp_references',
                            'code_diagnostics',
                        ],
                        disallowedTools: ['code_git_pr'],
                        model: '',
                        modelTier: 'balanced',
                        isolation: 'shared',
                        maxRounds: 8,
                        instructions: 'Inspect thoroughly and return concise verified findings without unrelated edits.',
                    };
                }
                const effectiveToolNames = resolveSubagentToolAllowlist(def, parentAvailNames, { allowHitlTools: false }).filter((name) => !(curDepth + 1 >= 2 && name === 'code_spawn_subagent'));
                const allowedToolSet = new Set(effectiveToolNames);
                const childToolDecls = toolDecls.filter((d) => allowedToolSet.has(String(d?.name || '')));
                const tier = resolveSubagentModelTier(subArgs.model || def.model || def.modelTier);
                const childPrimaryModel = pickSubagentModelForTier(tier, primaryModel, roleFallbackModels);
                const childMaxRounds = Math.max(1, Math.min(20, Math.min(sharedStepBudget.remaining(), Math.floor(Number(subArgs.maxRounds) || Number(def.maxRounds) || 8))));
                const isolation = subArgs.isolation === 'worktree' || subArgs.isolation === 'shared'
                    ? subArgs.isolation
                    : def.isolation === 'worktree'
                        ? 'worktree'
                        : 'shared';
                const safeSlug = String(def.name || 'worker').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 32) || 'worker';
                const actorOwner = `subagent:${safeSlug}:${makeThreadUid('sa').slice(-6)}`;
                let childSessionId = parentSessionId;
                let childBranch = String(parentSum.session.branch || '');
                if (isolation === 'worktree') {
                    const branchSlug = `${safeSlug}-${Date.now().toString(36).slice(-5)}`;
                    const childStart = await codingMgrForSubagents.startSession?.({
                        workspaceId: wsId,
                        title: `Subagent [${safeSlug}]: ${taskPrompt.slice(0, 60)}`,
                        branchName: `sub/${branchSlug}`,
                        baseRef: parentSum.session.branch || 'HEAD',
                    });
                    if (!childStart?.ok || !childStart.session) {
                        return {
                            ok: false,
                            status: childStart?.status || 500,
                            error: childStart?.error || 'Failed to provision isolated child git worktree.',
                        };
                    }
                    childSessionId = childStart.session.sessionId;
                    childBranch = String(childStart.session.branch || '');
                }
                let acquiredLeaseId = '';
                if (subArgs.acquireLeasePath) {
                    const acq = codingMgrForSubagents.acquireTeamLease?.({
                        workspaceId: wsId,
                        owner: actorOwner,
                        sessionId: childSessionId,
                        branch: childBranch,
                        path: String(subArgs.acquireLeasePath),
                        symbol: String(subArgs.acquireLeaseSymbol || ''),
                        reason: `Subagent ${safeSlug}: ${taskPrompt.slice(0, 80)}`,
                    });
                    if (!acq?.ok) {
                        return {
                            ok: false,
                            status: acq?.status || 409,
                            leaseConflict: Boolean(acq?.leaseConflict),
                            error: acq?.error || 'Failed to acquire STORM write lease.',
                        };
                    }
                    acquiredLeaseId = String(acq.lease?.id || '');
                }
                const childChangedSet = new Set();
                const childChecksRun = [];
                let childVerificationPassed = true;
                let childVerificationRan = false;
                let childRoundsUsed = 0;
                let childFinalText = '';
                const childToolCtx = {
                    ...toolCtx,
                    codingSessionId: childSessionId,
                    agentName: actorOwner,
                    subagentDepth: curDepth + 1,
                    planMode: Boolean(toolCtx.planMode),
                    citedSources: [],
                    ephemeralArtifacts: new Map(),
                    spawnSubagent: curDepth + 1 < 2 ? toolCtx.spawnSubagent : undefined,
                };
                const childSystemInstruction = [
                    `You are isolated coding subagent "${def.name}" (actor="${actorOwner}", isolation="${isolation}", modelTier="${tier}").`,
                    `Active coding sessionId="${childSessionId}", branch="${childBranch}". Always pass this sessionId to code_* tools.`,
                    def.instructions ? `Role instructions:\n${def.instructions}` : '',
                    `Allowed tools: ${effectiveToolNames.join(', ') || '(none)'}.`,
                    'Work inside your isolated context window. When finished, respond ONLY with a JSON object matching:',
                    '{"status":"completed|failed|blocked","findings":["..."],"changedFiles":["..."],"verification":{"passed":true,"summary":"...","checksRun":["..."]},"confidence":0.85}',
                ]
                    .filter(Boolean)
                    .join('\n\n');
                if (typeof codingMgrForSubagents?.runLifecycleHooks === 'function') {
                    try {
                        const subStartRes = await codingMgrForSubagents.runLifecycleHooks({
                            workspaceId: wsId,
                            sessionId: childSessionId,
                            event: 'SubagentStart',
                            toolName: 'code_spawn_subagent',
                            args: { name: def.name, isolation, modelTier: tier, task: taskPrompt.slice(0, 200) },
                            context: { subagentName: def.name, stage: 'start' },
                        });
                        if (subStartRes?.blocked) {
                            return {
                                ok: false,
                                blocked: true,
                                hookEvent: 'SubagentStart',
                                subagent: def.name,
                                agentName: actorOwner,
                                childSessionId,
                                error: `SubagentStart hook blocked "${def.name}": ${subStartRes.blockingFeedback || 'Blocked by lifecycle hook.'}`,
                            };
                        }
                    }
                    catch (err) {
                        console.warn('[chat-loop] SubagentStart hook execution failed:', err instanceof Error ? err.message : String(err));
                    }
                }
                try {
                    const childLoopRes = await runManagedToolLoop({
                        keys,
                        primaryModel: childPrimaryModel,
                        fallbackModels: roleFallbackModels.filter((m) => m !== childPrimaryModel),
                        requestedLevel: tier === 'fast' ? 'LOW' : requestedLevel,
                        workerOffset,
                        cooldownTracker: wsCooldownTracker,
                        contents: [{ role: 'user', parts: [{ text: taskPrompt }] }],
                        systemInstruction: childSystemInstruction,
                        compactionSummary: '',
                        compactionMode,
                        recapGraph: null,
                        focusState: null,
                        dtocState: null,
                        contextIndex: null,
                        enableFocusTools: false,
                        taskQuery: taskPrompt,
                        banditRouter: wsPilotRouter,
                        cscrRouter: wsCscrRouter,
                        enableStepRoleRouting: false,
                        threadRole: 'side',
                        quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                        quotaToday: deps.readQuotaTodaySnapshot(),
                        toolDeclarations: childToolDecls,
                        resolveToolDeclarations: () => [...childToolDecls],
                        round: 0,
                        maxRounds: childMaxRounds,
                        sharedStepBudget,
                        runId: toolCtx.runId,
                        workspaceId: wsId,
                        thunkPool: wsThunkPool,
                        resolveWorkspaceStateEpoch: createWorkspaceStateEpochResolver(() => String(childSessionId || '')),
                        onQuotaCharge: chargeCompactionQuotaOnce,
                        beforeCompact: typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
                            ? async ({ stage, round, turnCount }) => {
                                try {
                                    const pcRes = await codingMgrForSubagents.runLifecycleHooks({
                                        workspaceId: wsId,
                                        sessionId: childSessionId,
                                        event: 'PreCompact',
                                        toolName: 'context_compact',
                                        args: { stage, round, turnCount },
                                        context: { subagentName: def.name, stage },
                                    });
                                    if (pcRes?.blocked) {
                                        return { blocked: true, reason: pcRes.blockingFeedback || 'Blocked by PreCompact hook.' };
                                    }
                                }
                                catch (err) {
                                    console.warn('[chat-loop] subagent PreCompact hook failed:', err instanceof Error ? err.message : String(err));
                                }
                                return { blocked: false };
                            }
                            : null,
                        summarizeHistory: ({ prompt, models }) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
                        isAborted,
                        sleepFn: sleepWithAbort,
                        generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls, }) => {
                            childRoundsUsed += 1;
                            return invokeWithClientFallback({
                                step,
                                hasMoreModels,
                                primaryTimeoutCount,
                                effectiveLevel,
                                fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                        streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, }) => invokeWithClientFallback({
                            step,
                            hasMoreModels,
                            primaryTimeoutCount,
                            effectiveLevel,
                            fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                                childFinalText = full;
                                return full;
                            },
                        }),
                        executeCallBatch: async ({ calls, round: curRound }) => {
                            childToolCtx.currentRound = curRound;
                            const responseParts = [];
                            for (let i = 0; i < calls.length; i++) {
                                if (isAborted())
                                    break;
                                const rawEntry = calls[i];
                                const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
                                if (!allowedToolSet.has(String(fc?.name || ''))) {
                                    responseParts.push({
                                        functionResponse: {
                                            ...(fc?.id ? { id: fc.id } : {}),
                                            name: fc?.name || 'unknown',
                                            response: { result: { ok: false, error: `Tool "${fc?.name}" is not in subagent "${def.name}" allowlist.` } },
                                        },
                                    });
                                    continue;
                                }
                                const singleOut = await runExpressSingleToolCall({
                                    fc,
                                    mcpLookup: mcpBundle.toolLookup,
                                    toolCtx: childToolCtx,
                                    callbacks: {
                                        onToolEvent: (ev) => callbacks.onToolEvent?.({
                                            ...ev,
                                            layerLabel: `Subagent(${safeSlug}) · ${ev.layerLabel || ev.name}`,
                                        }),
                                    },
                                    stepSeq: Math.max(0, Number(curRound || 0) * 1000 + i),
                                });
                                const resObj = singleOut?.responsePart?.functionResponse?.response?.result;
                                const resolvedSubInspect = fc.name === 'code_inspect' ? resolveCodeInspectDispatch(fc.args || {}) : null;
                                const effSubTool = resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetToolName : fc.name;
                                const effSubArgs = resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetArgs : (fc.args || {});
                                if (resObj?.ok &&
                                    (effSubTool === 'code_write_file' || effSubTool === 'code_edit_file' || effSubTool === 'code_rollback') &&
                                    resObj.path) {
                                    childChangedSet.add(String(resObj.path));
                                }
                                if (effSubTool === 'code_apply_patch' && resObj?.ok && Array.isArray(resObj.appliedFiles)) {
                                    for (const af of resObj.appliedFiles) {
                                        if (af?.path)
                                            childChangedSet.add(String(af.path));
                                    }
                                }
                                if (effSubTool === 'code_diagnostics') {
                                    childVerificationRan = true;
                                    childChecksRun.push('code_diagnostics');
                                    if (!resObj?.ok || Number(resObj?.errorCount || 0) > 0)
                                        childVerificationPassed = false;
                                }
                                else if (effSubTool === 'code_exec') {
                                    childVerificationRan = true;
                                    const cmdLabel = [effSubArgs.command, ...(Array.isArray(effSubArgs.args) ? effSubArgs.args.slice(0, 2) : [])]
                                        .filter(Boolean)
                                        .join(' ');
                                    if (cmdLabel)
                                        childChecksRun.push(cmdLabel);
                                    if (!resObj?.ok)
                                        childVerificationPassed = false;
                                }
                                if (singleOut?.responsePart) {
                                    responseParts.push(singleOut.responsePart);
                                }
                                else {
                                    childVerificationPassed = false;
                                    responseParts.push({
                                        functionResponse: {
                                            ...(fc?.id ? { id: fc.id } : {}),
                                            name: fc?.name || 'unknown',
                                            response: {
                                                result: {
                                                    ok: false,
                                                    blocked: true,
                                                    requiresApproval: Boolean(singleOut?.approval || singleOut?.takeover),
                                                    error: `Tool "${fc?.name}" requires interactive human confirmation and cannot execute autonomously inside a subagent.`,
                                                },
                                            },
                                        },
                                    });
                                }
                            }
                            return { paused: false, responseParts };
                        },
                    });
                    if (isolation === 'worktree') {
                        try {
                            const diffOut = await codingMgrForSubagents.getDiff?.({ workspaceId: wsId, sessionId: childSessionId });
                            if (diffOut?.ok && Array.isArray(diffOut.files)) {
                                for (const df of diffOut.files) {
                                    if (df?.path)
                                        childChangedSet.add(String(df.path));
                                }
                            }
                        }
                        catch (err) {
                            console.warn('[chat-loop] subagent diff collection failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                    const parsedJson = extractSubagentJsonSummary(childFinalText);
                    const fallbackFindings = childFinalText
                        ? childFinalText
                            .split('\n')
                            .map(line => line.trim())
                            .filter(Boolean)
                            .slice(0, 8)
                        : [];
                    const normalizedSummary = normalizeSubagentSummary({
                        status: parsedJson?.status || (childLoopRes?.completed ? 'completed' : 'failed'),
                        findings: Array.isArray(parsedJson?.findings) && parsedJson.findings.length ? parsedJson.findings : fallbackFindings,
                        changedFiles: [
                            ...(Array.isArray(parsedJson?.changedFiles) ? parsedJson.changedFiles : []),
                            ...Array.from(childChangedSet),
                        ],
                        branch: childBranch,
                        verification: {
                            passed: parsedJson?.verification?.passed ?? (childVerificationRan ? childVerificationPassed : Boolean(childLoopRes?.completed)),
                            summary: parsedJson?.verification?.summary ||
                                (childVerificationRan
                                    ? `${childChecksRun.length} check(s) ${childVerificationPassed ? 'passed' : 'failed'}`
                                    : 'No verification checks executed'),
                            checksRun: Array.isArray(parsedJson?.verification?.checksRun) && parsedJson.verification.checksRun.length
                                ? parsedJson.verification.checksRun
                                : childChecksRun,
                        },
                        confidence: parsedJson?.confidence,
                    });
                    let subagentStopHooks = null;
                    if (typeof codingMgrForSubagents?.runLifecycleHooks === 'function') {
                        try {
                            subagentStopHooks = await codingMgrForSubagents.runLifecycleHooks({
                                workspaceId: wsId,
                                sessionId: childSessionId,
                                event: 'SubagentStop',
                                toolName: 'code_spawn_subagent',
                                args: { name: def.name, status: normalizedSummary.status, changedFiles: normalizedSummary.changedFiles },
                                context: { subagentName: def.name, stage: 'stop' },
                            });
                        }
                        catch (err) {
                            console.warn('[chat-loop] SubagentStop hook failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                    return {
                        ok: !subagentStopHooks?.blocked,
                        subagent: def.name,
                        agentName: actorOwner,
                        childSessionId,
                        branch: childBranch,
                        isolation,
                        modelTier: tier,
                        model: childPrimaryModel,
                        roundsUsed: childRoundsUsed,
                        allowedTools: effectiveToolNames,
                        summary: normalizedSummary,
                        ...(subagentStopHooks?.blocked
                            ? {
                                stopBlocked: true,
                                hookEvent: 'SubagentStop',
                                hookWarning: subagentStopHooks.blockingFeedback || 'Blocked by SubagentStop lifecycle hook.',
                            }
                            : {}),
                        ...(subagentStopHooks?.results?.length ? { subagentStopHookResults: subagentStopHooks.results } : {}),
                    };
                }
                catch (err) {
                    return {
                        ok: false,
                        subagent: def.name,
                        agentName: actorOwner,
                        childSessionId,
                        branch: childBranch,
                        isolation,
                        modelTier: tier,
                        model: childPrimaryModel,
                        roundsUsed: childRoundsUsed,
                        error: String(err?.message || err || 'Subagent execution failed').slice(0, 300),
                        summary: normalizeSubagentSummary({
                            status: 'failed',
                            findings: [String(err?.message || err || 'Subagent execution failed').slice(0, 300)],
                            changedFiles: Array.from(childChangedSet),
                            branch: childBranch,
                            verification: { passed: false, summary: 'Subagent aborted on error', checksRun: childChecksRun },
                            confidence: 0.1,
                        }),
                    };
                }
                finally {
                    if (acquiredLeaseId) {
                        try {
                            codingMgrForSubagents.releaseTeamLease?.({
                                workspaceId: wsId,
                                leaseId: acquiredLeaseId,
                                owner: actorOwner,
                            });
                        }
                        catch (err) {
                            console.warn('[chat-loop] workspace lease release failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                }
            };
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
            callbacks.onChunk?.(draft.draftAnswer);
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
                choiceId: decision?.selectedChoice?.id || '',
                pendingAction: pausedState?.pendingToolAction || null,
                promptText: userIntentText,
                topicScope: toolCtx.topicScope || src.topicScope || '',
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
                ? prevAssistant.parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join(' ').trim()
                : '';
            const evpiGate = assessQueryClarificationEvpi({
                queryText: userIntentText,
                topicScope: toolCtx.topicScope || src.topicScope || '',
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
                    options: evpiGate.choiceOptions.map((o) => o.label),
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
        if (!toolsEnabled && !src.pendingCall) {
            const loopRes = await runManagedToolLoop({
                keys,
                primaryModel,
                fallbackModels: roleFallbackModels,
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
                banditRouter: wsPilotRouter,
                cscrRouter: wsCscrRouter,
                enableStepRoleRouting: true,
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
                saveArtifact: toolCtx.runId ? (art) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
                summarizeHistory: ({ prompt, models }) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
                isAborted,
                sleepFn: sleepWithAbort,
                generateRound: async () => ({ functionCalls: [], text: '' }),
                streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, onChunk, }) => invokeWithClientFallback({
                    step,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                            const text = chunk?.text;
                            if (text) {
                                full += text;
                                onChunk?.(text);
                            }
                        }
                        return full;
                    },
                }),
                executeCallBatch: async () => ({ paused: false, responseParts: [] }),
                onMeta: (m) => {
                    lastMeta = m;
                    callbacks.onMeta?.(m);
                },
                onChunk: callbacks.onChunk,
                onModelFallback: (info) => {
                    callbacks.onModelFallback?.(info);
                    if (isValidAgentRunId(toolCtx.runId)) {
                        serverRunStore.appendStep(toolCtx.runId, {
                            round: Number(info.round || 0),
                            kind: 'model_fallback',
                            toolName: String(info.toModel || ''),
                            status: 'done',
                            summary: `Fallback ${info.fromModel} -> ${info.toModel}: ${info.reason || 'transient error'}`,
                            eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                        });
                    }
                },
                onContextCompacted: (info) => {
                    latestCompactionSummary = String(info.compactionSummary || '');
                    if (info.recapGraph)
                        latestRecapGraph = info.recapGraph;
                    callbacks.onContextCompacted?.(info);
                },
            });
            return {
                completed: loopRes.completed,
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
        const baseLoopParams = {
            keys,
            primaryModel,
            fallbackModels: roleFallbackModels,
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
            banditRouter: wsPilotRouter,
            cscrRouter: wsCscrRouter,
            enableStepRoleRouting: true,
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
                ? toolCtx.speculativeCache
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
            escalationAdapter: isCodeDomainPack(activePack)
                ? getSharedProviderEscalationRuntime().createLoopAdapter({
                    explorationModel: primaryModel,
                    minExplorationTurns: Number(src.minExplorationTurns) || 2,
                    domainPackId: activePack?.id || 'coding',
                    taskQuery: userIntentText,
                })
                : null,
            codingTurnRouter: isCodeDomainPack(activePack) && src.enableTurnRouting !== false
                ? (() => {
                    const router = createCodingTurnRouter({
                        primaryModel,
                        fastModel: typeof src.fastModel === 'string' ? src.fastModel : undefined,
                        frontierModel: typeof src.frontierModel === 'string' ? src.frontierModel : undefined,
                        taskText: userIntentText,
                        planMode: Boolean(planModeActive),
                        allowCrossProviderToolTurns: false,
                    });
                    toolCtx.codingTurnRouter = router;
                    return {
                        routeTurn: ({ round, activeContents }) => {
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
            onCodingTurnRouted: (info) => {
                if (isValidAgentRunId(toolCtx.runId)) {
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info?.round || 0),
                        kind: 'model_route',
                        toolName: `${info?.tier || 'fast'}:${info?.toModel || ''}`,
                        status: 'done',
                        summary: `Routed ${info?.fromModel} -> ${info?.toModel} [${info?.tier}] (${info?.reason || 'turn_signal'})`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            onModelEscalated: (info) => {
                if (isValidAgentRunId(toolCtx.runId)) {
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info?.round || 0),
                        kind: 'model_escalation',
                        toolName: `${info?.provider || 'external'}:${info?.toModel || ''}`,
                        status: 'done',
                        summary: `Escalated ${info?.fromModel} -> ${info?.provider}:${info?.toModel} (${(info?.reasons || []).join(', ') || 'trajectory_signal'})`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            resolveToolAccessLevel: (toolName) => {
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
            refreshDriftedToolSchema: async ({ toolName } = {}) => {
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
                        const refreshedDecl = (updatedBundle?.declarations || []).find((d) => d?.name === toolName);
                        if (refreshedEntry)
                            mcpBundle.toolLookup.set(toolName, refreshedEntry);
                        if (refreshedDecl) {
                            const idx = toolDecls.findIndex((d) => d?.name === toolName);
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
            onSelfHealingEvent: (evt) => {
                if (!evt)
                    return;
                const st = String(evt.state || '');
                if (st === 'healed' || st === 'exhausted' || st === 'blocked') {
                    const summaryMsg = st === 'healed'
                        ? `Self-healed ${evt.toolName} (${evt.category}) in ${evt.attempts || 1} attempt(s): ${(evt.repairChanges || []).slice(0, 3).join(', ')}`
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
                    if (isValidAgentRunId(toolCtx.runId)) {
                        serverRunStore.appendStep(toolCtx.runId, {
                            round: Number(evt.round || 0),
                            kind: 'self_healing',
                            toolName: String(evt.toolName || ''),
                            status: st === 'healed' ? 'done' : st === 'blocked' ? 'blocked' : 'error',
                            summary: summaryMsg.slice(0, 200),
                        });
                    }
                }
            },
            bindPlanSlots: ({ template, taskQuery: tq, topicScope: ts, keys: kList, cooldownTracker: tr, workerOffset: wOff }) => bindPlanTemplateSlotsWithCascade({
                template,
                taskQuery: tq,
                topicScope: ts,
                keys: kList,
                cooldownTracker: tr,
                workerOffset: wOff,
                callGeminiJson: async ({ step, model, thinkingLevel, prompt, responseSchema }) => invokeWithClientFallback({
                    step,
                    hasMoreModels: true,
                    primaryTimeoutCount: 0,
                    effectiveLevel: thinkingLevel,
                    fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
            onPlanCacheHit: (hitInfo) => {
                callbacks.onToolEvent?.({
                    id: makeThreadUid('apc'),
                    name: 'agentic_plan_cache',
                    args: { templateId: hitInfo?.templateId || '', stepCount: hitInfo?.stepCount || 0 },
                    status: 'done',
                    summary: `APC cache hit (${hitInfo?.stepCount || 0} steps bound via ${hitInfo?.binderModel || 'gemini-3.5-flash-lite'})`,
                    layerLabel: 'APC · Test-Time Plan Cache',
                    durationMs: 1,
                    addedCiteKeys: [],
                });
                if (isValidAgentRunId(toolCtx.runId)) {
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: 0,
                        kind: 'apc_plan_hit',
                        toolName: String(hitInfo?.templateId || 'apc'),
                        status: 'done',
                        summary: `APC cache hit: ${hitInfo?.stepCount || 0} steps bound by ${hitInfo?.binderModel || 'gemini-3.5-flash-lite'} (saved ${hitInfo?.roundsSaved || 1} Plan-Act rounds)`,
                    });
                }
            },
            onPlanTemplateExtracted: (extInfo) => {
                if (isValidAgentRunId(toolCtx.runId) && extInfo?.template) {
                    serverRunStore.appendStep(toolCtx.runId, {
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
                ? async ({ round } = {}) => serverSandbox.snapshot(wsId, { reason: 'crab_overlapped_turn_sync', round })
                : null,
            saveArtifact: toolCtx.runId ? (art) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
            beforeCompact: toolCtx.codingSessionId && typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
                ? async ({ stage, round, turnCount }) => {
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
            summarizeHistory: ({ prompt, models }) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
            isAborted,
            sleepFn: sleepWithAbort,
            generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls, }) => {
                if (step?.provider === 'anthropic' || step?.provider === 'openai') {
                    const escRuntime = getSharedProviderEscalationRuntime();
                    const ctrl = new AbortController();
                    activeAbortCtrl = ctrl;
                    registerController(ctrl);
                    try {
                        const out = await escRuntime.invokeProvider({
                            provider: step.provider,
                            model: step.model,
                            baseUrl: step.baseUrl,
                            contents: activeContents,
                            systemInstruction: sysInst,
                            toolDeclarations: decls,
                            signal: ctrl.signal,
                        });
                        return {
                            functionCalls: out.functionCalls || [],
                            text: out.text || '',
                            content: out.content,
                            usageMetadata: out.usageMetadata || null,
                        };
                    }
                    finally {
                        activeAbortCtrl = null;
                        registerController(null);
                    }
                }
                return invokeWithClientFallback({
                    step,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
            streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, onChunk, }) => {
                if (step?.provider === 'anthropic' || step?.provider === 'openai') {
                    const escRuntime = getSharedProviderEscalationRuntime();
                    const ctrl = new AbortController();
                    activeAbortCtrl = ctrl;
                    registerController(ctrl);
                    try {
                        const out = await escRuntime.invokeProvider({
                            provider: step.provider,
                            model: step.model,
                            baseUrl: step.baseUrl,
                            contents: activeContents,
                            systemInstruction: sysInst,
                            toolDeclarations: [],
                            signal: ctrl.signal,
                        });
                        const text = String(out?.text || '');
                        if (text)
                            onChunk?.(text);
                        return text;
                    }
                    finally {
                        activeAbortCtrl = null;
                        registerController(null);
                    }
                }
                return invokeWithClientFallback({
                    step,
                    hasMoreModels,
                    primaryTimeoutCount,
                    effectiveLevel,
                    fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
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
                            if (text) {
                                full += text;
                                onChunk?.(text);
                            }
                        }
                        return full;
                    },
                });
            },
            executeCallBatch: async ({ calls, round: curRound, isFirstResumed, completedResponseParts: compParts, forceDecision: batchDecision, activeContents: batchContents, compactionSummary: batchSummary, modelMeta, repeatDetector, }) => {
                toolCtx.currentRound = curRound;
                if (modelMeta)
                    lastMeta = modelMeta;
                if (typeof batchSummary === 'string')
                    latestCompactionSummary = batchSummary;
                const responseParts = Array.isArray(compParts) ? [...compParts] : [];
                const baseStepOffset = Array.isArray(compParts) ? compParts.length : 0;
                const pauseCtrl = new AbortController();
                activeAbortCtrl = pauseCtrl;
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
                            const runValid = isValidAgentRunId(toolCtx.runId);
                            const narrowOut = runValid && serverRunStore?.narrowRunProgentPolicy
                                ? serverRunStore.narrowRunProgentPolicy(toolCtx.runId, deltaArgs, {
                                    actor: 'agent',
                                    reason: reasonText,
                                    round: curRound,
                                })
                                : narrowProgentPolicy(toolCtx.progentPolicy, deltaArgs, {
                                    actor: 'agent',
                                    reason: reasonText,
                                    strictRejectWidening: true,
                                });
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
                            toolCtx.progentPolicy = narrowOut.policy;
                            if (toolCtx.runId &&
                                serverEgressProxy?.narrowRunAllowedDomains &&
                                Array.isArray(narrowOut.policy?.allowedDomains)) {
                                serverEgressProxy.narrowRunAllowedDomains(toolCtx.runId, narrowOut.policy.allowedDomains);
                            }
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: deltaArgs,
                                status: 'done',
                                summary: `Narrowed Progent policy (rev ${narrowOut.policy.revision}): ${reasonText.slice(0, 90)}`,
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
                                            revision: narrowOut.policy.revision,
                                            policyDigestSha256: narrowOut.policy.policyDigestSha256,
                                            policy: narrowOut.policy,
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
                            let timelineRes;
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
                            if (isValidAgentRunId(toolCtx.runId)) {
                                serverRunStore.appendStep(toolCtx.runId, {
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
                                artifactId: fc.args?.artifactId,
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
                            const artRes = serverRunStore.getArtifact(fc.args?.artifactId, {
                                runId: toolCtx.runId,
                                offsetChars: fc.args?.offsetChars,
                                maxChars: fc.args?.maxChars,
                            });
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
                                dtocState: latestDtocState,
                                args: fc.args || {},
                                fetchArtifactFn: (artId, opts) => serverRunStore?.getArtifactAsync
                                    ? serverRunStore.getArtifactAsync(artId, opts)
                                    : serverRunStore?.getArtifact?.(artId, opts),
                                capabilityVars: toolCtx.capabilityVars,
                                runId: toolCtx.runId,
                                currentRound: curRound,
                            });
                            latestDtocState = normalizeDtocState(res.dtocState || latestDtocState);
                            toolCtx.dtocState = latestDtocState;
                            const { dtocState: _omitDtocState, ...pubRes } = res;
                            if (pubRes.ok && toolCtx.ifcState && pubRes.ifcLabel) {
                                toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
                                    round: curRound,
                                    role: 'tool',
                                    toolName: fc.name,
                                    callId: cid,
                                    label: pubRes.ifcLabel,
                                });
                            }
                            const summaryText = pubRes.ok
                                ? `Restored ${pubRes.placeholderId || pubRes.artifactId} (${pubRes.mode}, ${pubRes.returnedChars} chars)`
                                : String(pubRes.error || 'DTOC restoration blocked');
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: pubRes.ok ? 'done' : 'error',
                                summary: summaryText,
                                layerLabel: pubRes.blocked ? 'CaMeL Guard · Quarantined Artifact' : 'DTOC · Restore Placeholder',
                                durationMs: Date.now() - t0,
                                addedCiteKeys: [],
                            });
                            if (isValidAgentRunId(toolCtx.runId)) {
                                serverRunStore.appendStep?.(toolCtx.runId, {
                                    round: curRound,
                                    kind: 'dtoc_restore',
                                    toolName: fc.name,
                                    status: pubRes.ok ? 'done' : (pubRes.blocked ? 'blocked' : 'error'),
                                    summary: summaryText.slice(0, 200),
                                });
                                serverRunStore.updateRunState?.(toolCtx.runId, 'running', {
                                    dtocState: latestDtocState,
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
                            if (isValidAgentRunId(toolCtx.runId)) {
                                serverRunStore.appendStep?.(toolCtx.runId, {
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
                            if (!localDecl.ok) {
                                const blockErr = {
                                    ok: false,
                                    blocked: true,
                                    error: localDecl.error || localDecl.dlpReason || 'Declassification blocked due to residual sensitive credentials.',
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
                            const declRec = brokerDecl?.declassification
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
                            if (toolCtx.ephemeralArtifacts instanceof Map) {
                                toolCtx.ephemeralArtifacts.set(derivedId, localDecl.safeSummary);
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
                                        confidentiality: declRec.toConfidentiality,
                                        integrity: declRec.preservedIntegrity,
                                        ifcMeta: {
                                            declassificationId: declRec.declassificationId,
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
                            toolCtx.ifcState = addIfcDeclassificationToState(toolCtx.ifcState, declRec);
                            if (isValidAgentRunId(toolCtx.runId)) {
                                serverRunStore.appendStep(toolCtx.runId, {
                                    round: curRound,
                                    kind: 'ifc_declassify',
                                    toolName: fc.name,
                                    status: 'done',
                                    summary: `Declassified ${derivedId} -> ${declRec.toConfidentiality} (${localDecl.redactionsCount || 0} redaction(s))`,
                                });
                            }
                            callbacks.onToolEvent?.({
                                id: cid,
                                name: fc.name,
                                args: fc.args || {},
                                status: 'done',
                                summary: `Declassified ${derivedId} (${localDecl.redactionsCount || 0} redacted) -> ${declRec.toConfidentiality}`,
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
                                            declassificationId: declRec.declassificationId,
                                            confidentiality: declRec.toConfidentiality,
                                            integrity: declRec.preservedIntegrity,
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
                        const pauseMidCallForApproval = async (approvalObj, pendingCallMetaObj, remainingCallsArr, eventCallId, eventFc, isCheckpoint) => {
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
                                    model: lastMeta.model,
                                    thinkingLevel: lastMeta.thinkingLevel,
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
                                    compactionSummary: latestCompactionSummary,
                                    recapGraph: latestRecapGraph,
                                    focusState: latestFocusState,
                                    dtocState: latestDtocState,
                                    contextIndex: latestContextIndex,
                                    ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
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
                            pausedResult = { paused: true, pausedForApproval: true, approval: approvalObj };
                            return pausedResult;
                        };
                        if (isFirstResumedCall) {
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
                            if (firstOut?.reverseCheckpointNeeded || firstOut?.httpFallbackApprovalNeeded) {
                                const remainingOnResume = calls.slice(callIdx + 1).map((c) => (c?.fc ? c.fc : c));
                                const resumeCallId = String(rawEntry?.callId || fc.id || makeThreadUid('tc'));
                                return await pauseMidCallForApproval(firstOut.reverseCheckpointNeeded || firstOut.httpFallbackApprovalNeeded, firstOut.pendingCallMeta, remainingOnResume, resumeCallId, fc, Boolean(firstOut?.reverseCheckpointNeeded));
                            }
                            if (firstOut?.responsePart)
                                responseParts.push(firstOut.responsePart);
                            if (firstOut?.takeoverPaused) {
                                const takeoverCp = buildLoopCheckpoint({
                                    jobId: toolCtx.jobId,
                                    runId: toolCtx.runId,
                                    kind: 'chat',
                                    threadId: toolCtx.threadId,
                                    model: lastMeta.model,
                                    requestedPrimaryModel,
                                    thinkingLevel: lastMeta.thinkingLevel,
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
                                    compactionSummary: latestCompactionSummary,
                                    recapGraph: latestRecapGraph,
                                    focusState: latestFocusState,
                                    dtocState: latestDtocState,
                                    contextIndex: latestContextIndex,
                                    ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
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
                                    model: lastMeta.model,
                                    thinkingLevel: lastMeta.thinkingLevel,
                                    round: curRound + 1,
                                });
                                pausedResult = { paused: true, pausedForTakeover: true };
                                return pausedResult;
                            }
                            continue;
                        }
                        const approvalGate = await deps.toolApproval.checkToolRequiresApproval(fc, mcpBundle, toolCtx);
                        const callId = approvalGate.callId || fc.id || makeThreadUid('tc');
                        if (approvalGate.blockedByDlp) {
                            if (approvalGate.racBlocked && toolCtx?.racState) {
                                const blockedEntry = mcpBundle.toolLookup.get(fc.name);
                                toolCtx.racState = commitRacStepOutcome(toolCtx.racState, {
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
                            const blockedResPayload = approvalGate.racBlocked
                                ? {
                                    error: approvalGate.dlp.blockReason,
                                    racBlocked: true,
                                    racViolationKind: approvalGate.racViolationKind || '',
                                    racRuleId: approvalGate.racRuleId || '',
                                }
                                : approvalGate.autoModeBlocked
                                    ? {
                                        error: approvalGate.dlp.blockReason,
                                        autoModeBlocked: true,
                                        autoModeVerdict: approvalGate.autoModeVerdict || null,
                                    }
                                    : { error: approvalGate.dlp.blockReason, dlpBlocked: true };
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
                                routing: { ...latestLegoRouting, latencyMs: 0, ok: false },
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
                                        ...latestLegoRouting,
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
                                    model: lastMeta.model,
                                    thinkingLevel: lastMeta.thinkingLevel,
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
                                    compactionSummary: latestCompactionSummary,
                                    recapGraph: latestRecapGraph,
                                    focusState: latestFocusState,
                                    dtocState: latestDtocState,
                                    contextIndex: latestContextIndex,
                                    ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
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
                            pausedResult = { paused: true, pausedForApproval: true, approval: approvalGate.approval };
                            return pausedResult;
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
                        if (execOut?.reverseCheckpointNeeded || execOut?.httpFallbackApprovalNeeded) {
                            return await pauseMidCallForApproval(execOut.reverseCheckpointNeeded || execOut.httpFallbackApprovalNeeded, execOut.pendingCallMeta, remaining, callId, fc, Boolean(execOut?.reverseCheckpointNeeded));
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
                                ...latestLegoRouting,
                                latencyMs: Math.max(0, Date.now() - callT0),
                                ok: stepResObj?.ok !== false,
                            },
                        });
                        if (execOut?.responsePart) {
                            responseParts.push(execOut.responsePart);
                            if (String(fc.name || '').startsWith('mcp__')) {
                                const callOk = !execOut.responsePart?.functionResponse?.response?.result?.error;
                                usedMcpTools.push(fc.name);
                                if (lastUsedMcpTool && lastUsedMcpTool !== fc.name) {
                                    wsMcpRegistry.recordToolTransition({
                                        role: threadRole,
                                        prevTool: lastUsedMcpTool,
                                        nextTool: fc.name,
                                        ok: callOk,
                                    });
                                }
                                lastUsedMcpTool = fc.name;
                            }
                        }
                        if (execOut?.takeoverPaused) {
                            const takeoverCp = buildLoopCheckpoint({
                                jobId: toolCtx.jobId,
                                runId: toolCtx.runId,
                                kind: 'chat',
                                threadId: toolCtx.threadId,
                                model: lastMeta.model,
                                requestedPrimaryModel,
                                thinkingLevel: lastMeta.thinkingLevel,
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
                                compactionSummary: latestCompactionSummary,
                                recapGraph: latestRecapGraph,
                                focusState: latestFocusState,
                                dtocState: latestDtocState,
                                contextIndex: latestContextIndex,
                                ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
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
                                model: lastMeta.model,
                                thinkingLevel: lastMeta.thinkingLevel,
                                round: curRound + 1,
                            });
                            pausedResult = { paused: true, pausedForTakeover: true };
                            return pausedResult;
                        }
                    }
                    return { paused: false, responseParts, dtocState: latestDtocState };
                }
                finally {
                    activeAbortCtrl = null;
                    registerController(null);
                }
            },
            onMeta: (m) => {
                lastMeta = m;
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
            onModelRouted: (info) => {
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
                if (isValidAgentRunId(toolCtx.runId) && (info?.decision?.switchedFromPrimary || info?.fromModel !== info?.toModel)) {
                    const roleTag = info?.stepRole ? ` [${info.stepRole}]` : '';
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info.round || 0),
                        kind: 'model_routed',
                        toolName: String(info.toModel || ''),
                        status: 'done',
                        summary: `Routed ${info.fromModel} -> ${info.toModel}${roleTag} (${info?.decision?.decisionReason || 'router_r1_cscr'})`,
                    });
                }
            },
            onChunk: callbacks.onChunk,
            onModelFallback: (info) => {
                callbacks.onModelFallback?.(info);
                if (isValidAgentRunId(toolCtx.runId)) {
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info.round || 0),
                        kind: 'model_fallback',
                        toolName: String(info.toModel || ''),
                        status: 'done',
                        summary: `Fallback ${info.fromModel} -> ${info.toModel}: ${info.reason || 'transient error'}`,
                        eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
                    });
                }
            },
            onFocusConsolidated: (info) => {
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
                if (isValidAgentRunId(toolCtx.runId)) {
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info?.round || 0),
                        kind: 'focus_consolidate',
                        toolName: String(info?.toolName || 'checkpoint_focus'),
                        status: 'done',
                        summary: `Focus "${info?.knowledgeBlock?.phaseLabel || 'phase'}" pruned ${Number(info?.prunedTurns || 0)} turns`,
                    });
                    serverRunStore.updateRunState?.(toolCtx.runId, 'running', {
                        focusState: latestFocusState,
                    });
                }
            },
            onContextCompacted: (info) => {
                latestCompactionSummary = String(info.compactionSummary || '');
                if (info.compactionState && typeof info.compactionState === 'object') {
                    latestCompactionState = info.compactionState;
                }
                if (info.cacheMetrics) {
                    latestCacheMetrics = info.cacheMetrics;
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
                    latestContextIndex = info.contextIndex;
                legoTrajectory.recordCompaction(info);
                callbacks.onContextCompacted?.(info);
                if (isValidAgentRunId(toolCtx.runId)) {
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
                    serverRunStore.appendStep(toolCtx.runId, {
                        round: Number(info.round || 0),
                        kind: 'compaction',
                        toolName: info.compacted ? info.compactorModel || 'recap-context-graph' : 'offload',
                        status: 'done',
                        summary: msg,
                        eventType: RUN_EVENT_TYPES.CONTEXT_COMPACTED,
                    });
                    if (info.dtocState) {
                        serverRunStore.updateRunState?.(toolCtx.runId, 'running', {
                            dtocState: latestDtocState,
                        });
                    }
                }
            },
            onRoundCheckpoint: (info) => {
                const meta = info.meta || lastMeta;
                latestCompactionSummary = String(info.compactionSummary || latestCompactionSummary);
                if (info.compactionState && typeof info.compactionState === 'object') {
                    latestCompactionState = info.compactionState;
                }
                if (info.cacheMetrics) {
                    latestCacheMetrics = info.cacheMetrics;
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
                    latestContextIndex = info.contextIndex;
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
            onLoopGuardStop: ({ verdict, loopMsg }) => {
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
        const runLeanCodingLoopAdapter = async () => {
            const orderedEntries = deps.getOrderedKeyEntries(keys, workerOffset, wsCooldownTracker);
            const primaryKeyEntry = orderedEntries[0];
            if (!primaryKeyEntry) {
                throw new Error('No Gemini API keys configured');
            }
            const rawGeminiHistory = initialContents.map((m) => ({ ...m }));
            const leanMessages = rawGeminiHistory.map(m => ({
                role: (m?.role === 'model' ? 'assistant' : 'user'),
                content: Array.isArray(m?.parts)
                    ? m.parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('')
                    : '',
            }));
            const leanAbortCtrl = new AbortController();
            let leanModelUsed = primaryModel;
            let leanSharedBudgetExhausted = false;
            let leanRoundCalls = [];
            let leanRoundResponseParts = [];
            const leanRes = await runCodingAgentLoop({
                systemInstruction: loopSystemInstruction,
                initialMessages: leanMessages,
                tools: toolDecls,
                explicitMaxRounds: maxRounds,
                isAutonomous: Boolean(src.isAutonomous),
                isBackground: Boolean(src.isBackground),
                toolsEnabled: toolDecls.length > 0,
                planMode: Boolean(planModeActive),
                taskText: userIntentText,
                signal: leanAbortCtrl.signal,
                routing: {
                    enabled: src.enableTurnRouting !== false,
                    primaryModel,
                    ...(typeof src.fastModel === 'string' ? { fastModel: src.fastModel } : {}),
                    ...(typeof src.frontierModel === 'string' ? { frontierModel: src.frontierModel } : {}),
                    allowCrossProviderToolTurns: false,
                },
                provider: {
                    generate: async ({ systemInstruction: sysInst, tools: decls, round, routing, }) => {
                        if (isAborted()) {
                            leanAbortCtrl.abort(new Error('Aborted'));
                            return { text: '', toolCalls: [], model: leanModelUsed };
                        }
                        if (!sharedStepBudget.consume(1).allowed) {
                            leanSharedBudgetExhausted = true;
                            const note = `\n\nReached the shared run step ceiling (${sharedStepBudget.limit} steps). Stopping exploration with progress collected so far.`;
                            callbacks.onChunk?.(note);
                            return { text: note, toolCalls: [], model: leanModelUsed };
                        }
                        const compacted = compactGeminiContentsAppendOnly(rawGeminiHistory, {
                            state: latestCompactionState,
                        });
                        latestCompactionState = compacted.compactionState || latestCompactionState;
                        if (compacted.cacheMetrics)
                            latestCacheMetrics = compacted.cacheMetrics;
                        if (compacted.compactionSummary)
                            latestCompactionSummary = compacted.compactionSummary;
                        const targetModel = routing?.model || primaryModel;
                        leanModelUsed = targetModel;
                        const step = {
                            idx: primaryKeyEntry.idx,
                            apiKey: primaryKeyEntry.apiKey,
                            model: targetModel,
                            provider: routing?.provider || 'gemini',
                            isFallbackModel: targetModel !== primaryModel,
                        };
                        const gen = await baseLoopParams.generateRound({
                            step,
                            hasMoreModels: roleFallbackModels.length > 0,
                            primaryTimeoutCount: 0,
                            effectiveLevel: resolveThinkingLevelForModel(requestedLevel, targetModel),
                            contents: compacted.contents,
                            systemInstruction: sysInst,
                            toolDeclarations: decls,
                        });
                        const rawCalls = Array.isArray(gen?.functionCalls)
                            ? gen.functionCalls
                            : [];
                        leanRoundCalls = rawCalls;
                        leanRoundResponseParts = [];
                        if (gen?.content) {
                            rawGeminiHistory.push(gen.content);
                        }
                        else if (gen?.text || rawCalls.length > 0) {
                            rawGeminiHistory.push({
                                role: 'model',
                                parts: [
                                    ...(gen?.text ? [{ text: String(gen.text) }] : []),
                                    ...rawCalls.map(fc => ({
                                        functionCall: {
                                            ...(fc.id ? { id: fc.id } : {}),
                                            name: fc.name,
                                            args: fc.args || {},
                                        },
                                    })),
                                ],
                            });
                        }
                        if (rawCalls.length === 0 && gen?.text) {
                            callbacks.onChunk?.(String(gen.text));
                        }
                        if (routing) {
                            baseLoopParams.onCodingTurnRouted?.({
                                round,
                                fromModel: lastMeta.model,
                                toModel: targetModel,
                                tier: routing.tier,
                                reason: routing.reason,
                            });
                        }
                        lastMeta = {
                            ...lastMeta,
                            model: targetModel,
                            fallbackFrom: targetModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
                            thinkingLevel: resolveThinkingLevelForModel(requestedLevel, targetModel),
                        };
                        callbacks.onMeta?.(lastMeta);
                        return {
                            text: String(gen?.text || ''),
                            toolCalls: rawCalls.map(fc => ({
                                id: String(fc.id || makeThreadUid('tc')),
                                name: String(fc.name || ''),
                                args: fc.args && typeof fc.args === 'object' ? fc.args : {},
                            })),
                            model: targetModel,
                            usage: gen?.usageMetadata
                                ? {
                                    promptTokens: Number(gen.usageMetadata.promptTokenCount || 0),
                                    completionTokens: Number(gen.usageMetadata.candidatesTokenCount || 0),
                                    totalTokens: Number(gen.usageMetadata.totalTokenCount || 0),
                                }
                                : undefined,
                        };
                    },
                },
                executeTool: async (call, ctx) => {
                    const fc = leanRoundCalls.find(c => (c.id && c.id === call.id) || c.name === call.name) || {
                        id: call.id,
                        name: call.name,
                        args: call.args || {},
                    };
                    const batchRes = await baseLoopParams.executeCallBatch({
                        calls: [fc],
                        round: ctx.round,
                        isFirstResumed: false,
                        completedResponseParts: [],
                        forceDecision: null,
                        activeContents: rawGeminiHistory,
                        compactionSummary: latestCompactionSummary,
                        focusState: latestFocusState,
                        dtocState: latestDtocState,
                        modelMeta: lastMeta,
                        repeatDetector: createRepeatCallDetector(),
                        speculativeCache: toolCtx.speculativeCache,
                    });
                    if (batchRes?.paused) {
                        pausedResult = {
                            paused: true,
                            pausedForApproval: Boolean(batchRes.pausedForApproval),
                            pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                            approval: batchRes.approval || null,
                        };
                        leanAbortCtrl.abort(new Error('paused_for_approval'));
                        return {
                            callId: call.id,
                            name: call.name,
                            ok: false,
                            output: '',
                            error: 'Paused for user approval.',
                        };
                    }
                    const part = Array.isArray(batchRes?.responseParts) ? batchRes.responseParts[0] : null;
                    if (part)
                        leanRoundResponseParts.push(part);
                    const payload = part?.functionResponse?.response?.result ?? part?.functionResponse?.response ?? null;
                    const ok = Boolean(payload && payload.ok !== false && !payload.error && !payload.denied);
                    const serialized = JSON.stringify(payload ?? {});
                    return {
                        callId: call.id,
                        name: call.name,
                        ok,
                        output: serialized,
                        ...(ok ? {} : { error: String(payload?.error || serialized) }),
                    };
                },
                onStep: () => {
                    if (leanRoundResponseParts.length > 0) {
                        rawGeminiHistory.push({ role: 'user', parts: [...leanRoundResponseParts] });
                        leanRoundResponseParts = [];
                    }
                },
            });
            if (leanRes.routingSummary) {
                lastMeta = { ...lastMeta, codingRoutingSummary: leanRes.routingSummary };
            }
            return {
                completed: leanRes.stopReason === 'completed',
                pausedForApproval: Boolean(pausedResult?.pausedForApproval),
                pausedForTakeover: Boolean(pausedResult?.pausedForTakeover),
                approval: pausedResult?.approval || null,
                round: leanRes.rounds,
                lastErr: null,
                meta: lastMeta,
                compactionSummary: latestCompactionSummary,
                compactionState: latestCompactionState,
                ...(latestCacheMetrics ? { cacheMetrics: latestCacheMetrics } : {}),
                focusState: latestFocusState,
                dtocState: latestDtocState,
                contextIndex: latestContextIndex,
                selfHealingState: latestSelfHealingState,
                sharedBudgetStats: sharedStepBudget.snapshot(),
                ...(leanSharedBudgetExhausted ? { earlyStopReason: 'shared_budget_exhausted' } : {}),
                ...(leanRes.lastPassingVerification ? { lastPassingVerification: leanRes.lastPassingVerification } : {}),
                codingLoopStopReason: leanSharedBudgetExhausted ? 'shared_budget_exhausted' : leanRes.stopReason,
                codingRoutingSummary: leanRes.routingSummary || null,
            };
        };
        const loopRes = useLeanCodingLoop
            ? await runLeanCodingLoopAdapter()
            : await runManagedToolLoop(baseLoopParams);
        let stopHookOutcome = null;
        let activeLoopRes = loopRes;
        const MAX_STOP_HOOK_RETRIES = 2;
        let stopHookRetries = 0;
        while (!activeLoopRes.pausedForApproval &&
            !activeLoopRes.pausedForTakeover &&
            !pausedResult?.paused &&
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
        if (resolvedRunId && !activeLoopRes.pausedForApproval && !activeLoopRes.pausedForTakeover && !pausedResult?.paused) {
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
            !pausedResult?.paused) {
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
                if (src.enableDiffCritic !== false &&
                    toolCtx.codingTurnRouter?.config &&
                    finalDiffOut?.ok &&
                    activeLoopRes.completed) {
                    const filesChanged = Array.isArray(finalDiffOut.files)
                        ? finalDiffOut.files.map(f => String(typeof f === 'string' ? f : f?.path || '')).filter(Boolean)
                        : [];
                    const gate = evaluateFinalDiffCriticGate({
                        patch: String(finalDiffOut.patch || ''),
                        filesChanged,
                        additions: Number(finalDiffOut.stats?.additions || 0),
                        deletions: Number(finalDiffOut.stats?.deletions || 0),
                        hadFailures: Boolean(stopHookRetries > 0 || (codingRoutingSummary?.escalations || 0) > 0),
                    }, toolCtx.codingTurnRouter.config, resolvedMeta?.model || primaryModel);
                    if (gate.shouldRun && gate.criticTarget && (gate.criticTarget.provider === 'anthropic' || gate.criticTarget.provider === 'openai')) {
                        try {
                            const criticPrompt = buildCriticPrompt({
                                taskText: userIntentText,
                                filesChanged,
                                patch: String(finalDiffOut.patch || ''),
                                riskReasons: gate.riskReasons,
                                hadFailures: Boolean(stopHookRetries > 0 || (codingRoutingSummary?.escalations || 0) > 0),
                            });
                            const escRuntime = getSharedProviderEscalationRuntime();
                            const out = await escRuntime.invokeProvider({
                                provider: gate.criticTarget.provider,
                                model: gate.criticTarget.model,
                                baseUrl: gate.criticTarget.baseUrl,
                                contents: [{ role: 'user', parts: [{ text: criticPrompt }] }],
                                toolDeclarations: [],
                            });
                            const parsed = parseCriticVerdict(out?.text || '');
                            criticReview = {
                                ran: true,
                                provider: gate.criticTarget.provider,
                                model: gate.criticTarget.model,
                                verdict: parsed.verdict,
                                summary: parsed.summary,
                                findings: parsed.findings,
                                riskScore: gate.riskScore,
                                riskReasons: gate.riskReasons,
                            };
                            if (parsed.verdict !== 'APPROVE' && parsed.findings.length > 0) {
                                callbacks.onChunk?.(`\n\n> **Independent diff critic (${gate.criticTarget.provider}:${gate.criticTarget.model} — ${parsed.verdict}):** ${parsed.summary}\n${parsed.findings.map(f => `> - ${f}`).join('\n')}\n`);
                            }
                        }
                        catch (criticErr) {
                            console.warn('[chat-loop] independent diff critic failed:', criticErr instanceof Error ? criticErr.message : String(criticErr));
                            criticReview = {
                                ran: false,
                                skippedReason: `critic_error:${criticErr instanceof Error ? criticErr.message : String(criticErr)}`,
                                verdict: 'APPROVE',
                                summary: 'Independent critic pass unavailable.',
                                findings: [],
                                riskScore: gate.riskScore,
                                riskReasons: gate.riskReasons,
                            };
                        }
                    }
                    else {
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
                }
                const finalizedTraj = legoTrajectory.finalize({
                    completed: Boolean(activeLoopRes.completed),
                    primaryModel: resolvedMeta?.model || primaryModel,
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
        return {
            completed: activeLoopRes.completed,
            pausedForApproval: Boolean(activeLoopRes.pausedForApproval || pausedResult?.pausedForApproval),
            pausedForTakeover: Boolean(activeLoopRes.pausedForTakeover || pausedResult?.pausedForTakeover),
            approval: activeLoopRes.approval || pausedResult?.approval || null,
            lastErr: activeLoopRes.lastErr,
            compactionSummary: activeLoopRes.compactionSummary || latestCompactionSummary,
            compactionState: activeLoopRes.compactionState || latestCompactionState,
            ...(activeLoopRes.cacheMetrics || latestCacheMetrics
                ? { cacheMetrics: activeLoopRes.cacheMetrics || latestCacheMetrics }
                : {}),
            focusState: activeLoopRes.focusState || latestFocusState,
            dtocState: activeLoopRes.dtocState || latestDtocState,
            dtocStats: (activeLoopRes.dtocState || latestDtocState)?.stats || null,
            contextIndex: activeLoopRes.contextIndex || latestContextIndex,
            contextPilotStats: activeLoopRes.contextPilotStats || latestContextIndex?.stats || null,
            checkpointElisionStats: activeLoopRes.checkpointElisionStats || null,
            apcStats: activeLoopRes.apcStats || null,
            apcResult: activeLoopRes.apcResult || null,
            racState: toolCtx.racState || null,
            racStats: toolCtx.racState?.stats || null,
            selfHealingState: activeLoopRes.selfHealingState || latestSelfHealingState || null,
            selfHealingStats: activeLoopRes.selfHealingStats || latestSelfHealingState?.stats || null,
            scsStats: wsMcpRegistry?.getSharedContextSummary?.()?.stats || null,
            sharedBudgetStats: activeLoopRes.sharedBudgetStats || sharedStepBudget.snapshot(),
            ...(activeLoopRes.earlyStopReason ? { earlyStopReason: activeLoopRes.earlyStopReason } : {}),
            ...(activeLoopRes.loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
            ...(activeLoopRes.lastPassingVerification ? { lastPassingVerification: activeLoopRes.lastPassingVerification } : {}),
            ...(activeLoopRes.groundedProgress ? { groundedProgress: activeLoopRes.groundedProgress } : {}),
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
                ...(loopRes.checkpointElisionStats ? { checkpointElisionStats: loopRes.checkpointElisionStats } : {}),
                ...(loopRes.selfHealingStats ? { selfHealingStats: loopRes.selfHealingStats } : {}),
                ...(loopRes.apcResult ? { apcResult: loopRes.apcResult } : {}),
                ...(activeLoopRes.earlyStopReason ? { earlyStopReason: activeLoopRes.earlyStopReason } : {}),
                ...(activeLoopRes.loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
                ...(activeLoopRes.lastPassingVerification ? { lastPassingVerification: activeLoopRes.lastPassingVerification } : {}),
                ...(activeLoopRes.groundedProgress ? { groundedProgress: activeLoopRes.groundedProgress } : {}),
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
