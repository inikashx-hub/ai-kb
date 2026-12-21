import { ThinkingLevel } from '@google/genai';
import {
  findNextCascadeIndex,
  isKeyAuthOrDisabledError,
  isModelUnavailableError,
  isModelWideOverloadError,
  isVertexExpressKey,
  planProactiveModelCascade,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from '../../../server-keys.mjs';
import { executeServerKbTool } from '../../../server-kb-tools.mjs';
import { isValidAgentRunId } from '../../../server-runs.mjs';
import { normalizeWorkspaceId } from '../../../server-sandbox.mjs';
import {
  ChromiumUnavailableError,
  runWebBrowseExtract,
  runWebInteractiveStep,
} from '../../../server-browser.mjs';
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  resolveThinkingLevelForModel,
} from '../../../server-keys.mjs';
import {
  buildRoleFallbackModels,
  buildToolInstructionsSection,
  extractGeminiFunctionCalls,
  getKbToolDeclarations,
  makeThreadUid,
  normalizeRoleThinkingLevel,
  normalizeRoutableModelId,
} from '../../../web/lib/project-core.mjs';
import {
  buildMcpGeminiToolDeclarations,
  formatMcpToolResultAsCitation,
  MCP_DISCOVER_TOOL_NAME,
  prependSchemaHintsToDeclarations,
} from '../../../web/lib/mcp-core.mjs';
import {
  DEFAULT_SCS_TOOL_THRESHOLD_BYTES,
  SCS_READ_TOOL_DECLARATION,
} from '../../../web/lib/mcp-shared-context-core.mjs';
import {
  buildOriginIsolatedSamplingPrompt,
  buildSamplingResultPayload,
  buildUnifiedBlockingCheckpointApproval,
  detectServerInitiatedCheckpointFromToolResult,
  resolveServerInitiatedCheckpointSubmission,
} from '../../../web/lib/mcp-reverse-primitives-core.mjs';
import {
  filterToolDeclarationsByScope,
  isToolAllowedByConnectors,
  normalizeAllowedConnectors,
  resolveQuotaAdaptiveThinking,
  resolveRoutineTargetRole,
  validateEditedToolArgs,
} from '../../../web/lib/duet-core.mjs';
import { REMEM_TIMELINE_TOOL_DECLARATION } from '../../../web/lib/knowledge-graph-core.mjs';
import {
  executeWorkspaceTool,
  getWorkspaceToolDeclarations,
  isWorkspaceTool,
  isWorkspaceWriteTool,
} from '../../../web/lib/workspace-core.mjs';
import {
  detectLoginOr2faWall,
  formatWebCitationSource,
  getWebRunnerToolDeclarations,
  isWebCredentialTool,
  isWebInteractiveTool,
} from '../../../web/lib/web-runner-core.mjs';
import { buildCredentialFillToolResult } from '../../../web/lib/credential-vault-core.mjs';
import {
  getSandboxLanguageForTool,
  getSandboxToolDeclarations,
  isSandboxTool,
  isVmWorkspaceTool,
  sanitizeSandboxResult,
} from '../../../web/lib/sandbox-core.mjs';
import {
  CODING_WRITE_TOOL_NAMES,
  computeContextBreakdown,
  createLegoRlTrajectoryBuilder,
  filterToolsForAutonomousAllowlist,
  filterToolsForPlanMode,
  formatEditPlanPromptBlock,
  getCodingToolDeclarations,
  isCodingHitlWriteCall,
  isCodingReadTool,
  isCodingTool,
  isCodeDomainPack,
  isToolAllowedInPlanMode,
  normalizeSubagentSummary,
  resolveCodeInspectDispatch,
  resolveSubagentModelTier,
  resolveSubagentToolAllowlist,
} from '../../../web/lib/coding-session-core.mjs';
import {
  getStudyRuntimeFeatureDefaults,
  resolveAutonomousCodingProfile,
} from '../../../web/lib/domain-packs-core.mjs';
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  RUN_EVENT_TYPES,
  clampMaxRunSteps,
  clampSliceRounds,
  normalizeSandboxMode,
} from '../../../web/lib/run-state-core.mjs';
import {
  DECLASSIFY_RUN_ARTIFACT_DECLARATION,
  DEFAULT_COMPACTION_TIMEOUT_MS,
  FREE_COMPACTION_MODELS,
  READ_RUN_ARTIFACT_DECLARATION,
  RESTORE_TOOL_OUTPUT_DECLARATION,
  assembleTokenBudgetedMessages,
  buildLoopCheckpoint,
  createRepeatCallDetector,
  hydrateCheckpointLoopContents,
  normalizeDtocState,
  resolveDtocRestoration,
} from '../../../web/lib/agent-loop-core.mjs';
import {
  annotateCachedToolResult,
  classifyToolCachePolicy,
  createSpeculativeToolCache,
  planSpeculativePrefetchFollowups,
  runManagedToolLoop,
} from '../../../web/lib/managed-agent-harness.mjs';
import { normalizeSelfHealingState } from '../../../web/lib/self-healing-core.mjs';
import { normalizeContextPilotIndex } from '../../../web/lib/contextpilot-core.mjs';
import { sanitizeCheckpointTokens } from '../../../web/lib/agent-runtime-core.mjs';
import {
  evaluateSocraticProductiveFriction,
  getPackProspectiveIntentions,
  mergeServerStudyState,
} from '../../../web/lib/proactivity-core.mjs';
import { buildHttpFallbackApprovalRequest } from '../../../web/lib/browser-stream-core.mjs';
import { inspectOutboundPayloadDlp } from '../../../web/lib/security-core.mjs';
import {
  computeArgDigestSha256Async,
  evaluateWorkspaceScriptAndExecGate,
  verifyMutatingToolCommitReceipt,
} from '../../../web/lib/structural-policy-core.mjs';
import {
  PROGENT_NARROW_POLICY_DECLARATION,
  deriveInitialProgentPolicy,
  evaluateProgentToolCall,
  narrowProgentPolicy,
  normalizeProgentPolicy,
} from '../../../web/lib/progent-policy-core.mjs';
import {
  commitRacStepOutcome,
  evaluateAndRecordDdgInvocation,
  evaluateRacStepAuthorization,
  normalizeRacState,
  reanchorRacLineage,
  recordDdgObservation,
} from '../../../web/lib/rac-lineage-core.mjs';
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  classifySourceIfcLabel,
  normalizeRunIfcState,
  recordRunIfcEvent,
  redactTextForSafeDeclassification,
} from '../../../web/lib/fides-ifc-core.mjs';
import {
  classifyUntrustedReadSource,
  evaluateCapabilityDataFlow,
  guardQuarantinedArtifactRead,
  normalizeCapabilityVarMap,
  registerCapabilityVar,
  resolveCapabilityHandlesInArgs,
} from '../../../web/lib/capability-isolation-core.mjs';
import { sanitizeRankerText } from '../../../web/lib/search-core.mjs';
import { evaluateDeterministicFinancialGuardrail } from '../../../web/lib/financial-policy-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID, sanitizeTenantId } from '../../../web/lib/tenancy-core.mjs';
import { ROOT_REAL, getKbToolLayerHint } from '../config/env.js';
import {
  PTC_EXEC_DECLARATION,
  normalizePtcState,
} from '../../../web/lib/iptc-core.mjs';
import {
  bindPlanTemplateSlotsWithCascade,
} from '../../../web/lib/agentic-plan-cache-core.mjs';
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
} from '../../../web/lib/proactivity-core.mjs';
import {
  THINKING_LEVEL_MAP,
  iterateStreamWithAbort,
  raceWithAbort,
  sleepWithAbort,
} from './ai-runtime.js';
import { executeIptcProgram } from './iptc-runner.js';
import { getSharedProviderEscalationRuntime } from './provider-escalation-runtime.js';
import { stripClientBypassFlags } from './auto-mode-classifier.js';
import {
  buildSynthesizeSystemInstruction,
  extractSubagentJsonSummary,
  filterAllowedMcpConnectors,
  pickSubagentModelForTier,
} from './chat-loop-helpers.js';
import {
  prepareCodingAgentRun,
  resolveCodingMaxRounds,
  runCodingAgentLoop,
} from './coding-agent-loop.js';
import {
  compactGeminiContentsAppendOnly,
  type AppendOnlyCacheMetrics,
  type AppendOnlyCompactionState,
  type GeminiContentItem,
} from './append-only-compaction.js';
import {
  buildCriticPrompt,
  createCodingTurnRouter,
  evaluateFinalDiffCriticGate,
  extractLastRoundToolActivity,
  parseCriticVerdict,
  type CodingTurnRouteDecision,
  type CriticReviewResult,
  type GeminiContentLike,
} from './coding-model-router.js';

export interface ChatLoopDeps {
  getLocalEdge: () => any;
  getServerJobStore: () => any;
  getServerRunStore: () => any;
  getServerEgressProxy: () => any;
  getServerSandbox: () => any;
  getDockerSandboxAdapter: () => any;
  getBrowserSessionRuntime: () => any;
  getCodingManager: () => any;
  getConnectedBrowserClientWs: () => Set<any>;
  getMcpRegistryForWorkspace: (workspaceId?: string) => any;
  getMcpRegistryForWorkspaceAsync: (workspaceId?: string) => Promise<any>;
  getCooldownTrackerForWorkspace: (workspaceId?: string) => any;
  getPilotRouterForWorkspace: (workspaceId?: string) => any;
  getCscrRouterForWorkspace: (workspaceId?: string) => any;
  getThunkPoolForWorkspace: (workspaceId?: string) => any;
  getSpeculativeCacheForWorkspace?: (workspaceId?: string) => any;
  getPlanCacheForWorkspace?: (workspaceId?: string) => any;
  getSleepComputeForWorkspace?: (workspaceId?: string) => any;
  triggerWorkspaceSleepComputeAsync?: (workspaceId?: string, opts?: any) => Promise<any>;
  getOrderedKeyEntries: (keys: string[], offset?: number, cooldownTracker?: any) => any[];
  getServerAiClient: (opts?: any) => Promise<any>;
  ensureCredentialBrokerStarted: () => Promise<any>;
  getCredentialBroker: () => any;
  embedClausesServer: (clauses: string[], opts?: any) => Promise<number[][]>;
  filterCandidatesServer: (opts?: any) => Promise<any>;
  resolveActiveDomainPack: (requestedId?: string, workspaceId?: string) => any;
  buildTutorSystemPrompt: (opts?: any) => string;
  readQuotaTodaySnapshot: () => any;
  resolveExpressRuntimeAdapter: (toolCtx?: any) => any;
  dispatchBrowserClientToolOverWs: (approval: any, timeoutMs?: number, workspaceId?: string) => Promise<any>;
  cacheBrowserPreview: (url?: string, dataUrl?: string) => void;
  toolApproval: {
    sanitizeExpressInboundToolText: (opts?: any) => Promise<any>;
    resolveExpressCapabilityArtifactText: (artifactId?: string, toolCtx?: any) => Promise<string>;
    quarantineAndExtractExpressToolOutput: (opts?: any) => Promise<any>;
    enrichApprovalWithStructuralPolicy: (approval: any, toolName: string, args: any, opts?: any, toolCtx?: any) => Promise<any>;
    evaluateAutoModeClassifier?: (opts?: any) => Promise<any>;
    checkToolRequiresApproval: (fc: any, mcpBundle: any, toolCtx: any) => Promise<any>;
  };
}

export function createChatLoopService(deps: ChatLoopDeps) {
  function parseChatRequestParams(body: any = {}, extra: any = {}) {
    const rawMessages = Array.isArray(body.messages) && body.messages.length
      ? body.messages
      : Array.isArray(body.contents)
        ? body.contents
        : [];
    if (!rawMessages.length) {
      return { error: 'messages array is required' };
    }

    const rawTaskQuery =
      [...rawMessages].reverse().find(m => m && (m.role === 'user' || (!m.role && m.text)))?.text ||
      [...rawMessages].reverse().find(m => m?.role === 'user')?.parts?.[0]?.text ||
      '';
    const budgeted = assembleTokenBudgetedMessages(rawMessages, {
      maxTokens: Number(body.maxContextTokens) || undefined,
      summaryText: String(body.compactionSummary || extra?.compactionSummary || ''),
      taskQuery: String(rawTaskQuery || ''),
      contextIndex:
        body.contextIndex || extra?.contextIndex || extra?.checkpoint?.contextIndex || body.checkpoint?.contextIndex || null,
    });
    const contents = budgeted.contents;
    const contextBudget = budgeted.stats;

    if (!contents.length) {
      return { error: 'At least one non-empty user message is required' };
    }

    const localEdge = deps.getLocalEdge();
    const workspaceId = sanitizeTenantId(
      body.workspaceId || extra?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const wsCtx = extra?.wsCtx || localEdge?.getWorkspaceContext?.(workspaceId) || null;
    const wsMcpRegistry = extra?.wsMcpRegistry || deps.getMcpRegistryForWorkspace(workspaceId);
    const threadRole = resolveRoutineTargetRole(body.threadRole, { defaultRole: 'worker', allowSide: true });
    const requestedPrimaryModel = normalizeRoutableModelId(body.primaryModel || body.model, DEFAULT_PRIMARY_TEXT_MODEL);
    const rawRequestedLevel = normalizeRoleThinkingLevel(body.thinkingLevel, 'HIGH', true);
    const isAutonomous = Boolean(body.isAutonomous || extra?.isAutonomous || extra?.routineId);
    const adaptive = resolveQuotaAdaptiveThinking(
      rawRequestedLevel,
      wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
      { isAutonomous }
    );
    const requestedLevel = adaptive.effectiveRequestedLevel;
    const roleFallbackModels = Array.isArray(body.fallbackModels)
      ? body.fallbackModels.map((m: any) => normalizeRoutableModelId(m, '')).filter(Boolean)
      : buildRoleFallbackModels(requestedPrimaryModel, threadRole);
    const allowedConnectors = normalizeAllowedConnectors(body.allowedConnectors ?? extra?.allowedConnectors);
    const rawEnabledMcp = threadRole !== 'side' ? wsMcpRegistry.listEnabledForRole(threadRole) : [];
    const enabledMcpConnectors = filterAllowedMcpConnectors(rawEnabledMcp, allowedConnectors);
    const toolsEnabled = threadRole !== 'side' && body.enableTools !== false;
    const workerOffset = Number.isInteger(body.workerIndex) ? body.workerIndex : 0;
    const initialSources = Array.isArray(body.sources) ? body.sources : [];
    const topicScope = String(body.topicScope || '').trim().slice(0, 120);
    const filterEnabled = body.filterEnabled !== false;
    const workspaceTokens =
      extra?.workspaceTokens && typeof extra.workspaceTokens === 'object' ? extra.workspaceTokens : {};
    const isBackground = Boolean(extra?.isBackground || body.isBackground);
    const sandboxMode =
      isAutonomous || isBackground
        ? 'cloud_vm'
        : normalizeSandboxMode(body.sandboxMode ?? extra?.sandboxMode ?? 'cloud_vm');
    const sandboxAutoRun = Boolean(body.sandboxAutoRun ?? extra?.sandboxAutoRun ?? false);
    const sandboxHasOpenTab = body.sandboxHasOpenTab !== false;
    const preferredRuntime = String(body.preferredRuntime || extra?.preferredRuntime || '').trim().slice(0, 32);
    const activePack =
      wsCtx?.getActiveDomainPackSync?.(body.domainPackId || extra?.domainPackId || '') ||
      deps.resolveActiveDomainPack(body.domainPackId || extra?.domainPackId || '', workspaceId);
    const isCodePackInitial = isCodeDomainPack(activePack);
    const packRuntimeDefaults = getStudyRuntimeFeatureDefaults(activePack);
    const enablePlanCache =
      body.enablePlanCache === true || extra?.enablePlanCache === true
        ? true
        : body.enablePlanCache === false || extra?.enablePlanCache === false
          ? false
          : packRuntimeDefaults.enablePlanCache;
    const enableFocusTools: boolean | 'auto' =
      body.enableFocusTools === true || extra?.enableFocusTools === true
        ? true
        : body.enableFocusTools === 'auto' || extra?.enableFocusTools === 'auto'
          ? 'auto'
          : body.enableFocusTools === false || extra?.enableFocusTools === false
            ? false
            : packRuntimeDefaults.enableFocusTools;
    const enableSleepTimeCompute =
      body.enableSleepTimeCompute === true || extra?.enableSleepTimeCompute === true
        ? true
        : body.enableSleepTimeCompute === false || extra?.enableSleepTimeCompute === false
          ? false
          : packRuntimeDefaults.enableSleepTimeCompute;
    const enableSpeculativeCache =
      body.enableSpeculativeCache === true || extra?.enableSpeculativeCache === true
        ? true
        : body.enableSpeculativeCache === false || extra?.enableSpeculativeCache === false
          ? false
          : packRuntimeDefaults.enableSpeculativeToolCache;
    const enableIptc =
      body.enableIptc === true || extra?.enableIptc === true
        ? true
        : body.enableIptc === false || extra?.enableIptc === false
          ? false
          : packRuntimeDefaults.enableIptc;
    const enableSharedContextStore =
      body.enableSharedContextStore === true || extra?.enableSharedContextStore === true
        ? true
        : body.enableSharedContextStore === false || extra?.enableSharedContextStore === false
          ? false
          : packRuntimeDefaults.enableSharedContextStore;
    const enableCheckpointElision =
      body.enableCheckpointElision === true || extra?.enableCheckpointElision === true
        ? true
        : body.enableCheckpointElision === false || extra?.enableCheckpointElision === false
          ? false
          : packRuntimeDefaults.enableCheckpointElision;
    const autonomousProfile =
      isCodePackInitial && Boolean(body.autonomousMode || extra?.autonomousMode) && !Boolean(body.planMode || extra?.planMode)
        ? resolveAutonomousCodingProfile(activePack)
        : null;
    const maxRounds = isCodePackInitial
      ? resolveCodingMaxRounds({
          explicitMaxRounds: body.maxRounds ?? extra?.maxRounds ?? null,
          autonomousProfile,
          isAutonomous,
          isBackground,
          toolsEnabled,
        })
      : clampMaxRunSteps(
          body.maxRounds ?? extra?.maxRounds ?? (isAutonomous || isBackground ? DEFAULT_MAX_RUN_STEPS : toolsEnabled ? 24 : 12)
        );
    const sliceRounds = clampSliceRounds(body.sliceRounds ?? extra?.sliceRounds ?? DEFAULT_RUN_SLICE_ROUNDS);
    const latestUserText = [...contents].reverse().find((m: any) => m.role === 'user')?.parts?.[0]?.text || '';
    const prewarmTarget = wsCtx || localEdge;
    if (!isAutonomous && !isBackground) {
      try {
        prewarmTarget?.recordUserActivity?.(Date.now(), threadRole || 'chat');
      } catch (err) {
        console.warn('[chat-loop] recordUserActivity failed:', err instanceof Error ? err.message : String(err));
      }
    }
    let kgResult: any = null;
    let knowledgeGraphContext = '';
    try {
      kgResult = (wsCtx?.kgStore || localEdge?.kgStore)?.queryRelevantGraphContext?.({
        query: latestUserText,
        topicScope,
        limitEntities: 8,
        limitEpisodes: 6,
      }) || null;
      knowledgeGraphContext = kgResult?.contextText || '';
    } catch (err) {
      console.warn('[chat-loop] queryRelevantGraphContext failed:', err instanceof Error ? err.message : String(err));
    }
    try {
      const prewarmSel = prewarmTarget?.selectPrewarmedEvidence?.({
        queryText: latestUserText,
        topicScope,
        maxItems: 4,
      });
      if (prewarmSel?.summaryText) {
        knowledgeGraphContext = [
          knowledgeGraphContext,
          `### ProAct Pre-Warmed & Verified Evidence\n${prewarmSel.summaryText}`,
        ]
          .filter(Boolean)
          .join('\n\n');
        prewarmTarget?.recordPrewarmCacheHit?.(prewarmSel.matchedKeys || [], 'chat_query');
      }
    } catch (err) {
      console.warn('[chat-loop] selectPrewarmedEvidence failed:', err instanceof Error ? err.message : String(err));
    }
    const sleepMgr = deps.getSleepComputeForWorkspace?.(workspaceId);
    if (!isAutonomous && !isBackground && sleepMgr?.cancelScheduled) {
      try {
        sleepMgr.cancelScheduled();
      } catch (err) {
        console.warn('[chat-loop] sleepMgr.cancelScheduled failed:', err instanceof Error ? err.message : String(err));
      }
    }
    let sleepComputeMatch: any = null;
    try {
      if (sleepMgr && enableSleepTimeCompute && body.bypassSleepCache !== true) {
        sleepComputeMatch = sleepMgr.lookupForLiveQuery({
          threadId: String(body.threadId || extra?.threadId || '').slice(0, 80),
          topicScope,
          queryText: latestUserText,
        });
        if (sleepComputeMatch?.promptContextBlock) {
          knowledgeGraphContext = [
            knowledgeGraphContext,
            `### Sleep-Time Pre-Computed Workspace Synthesis & Drafts (arXiv:2504.13171)\n${sleepComputeMatch.promptContextBlock}`,
          ]
            .filter(Boolean)
            .join('\n\n');
        }
      }
    } catch (err) {
      console.warn('[chat-loop] sleepMgr.lookupForLiveQuery failed:', err instanceof Error ? err.message : String(err));
    }

    const isCodePack = isCodeDomainPack(activePack);
    const codingMgr = isCodePack ? deps.getCodingManager?.() : null;
    const requestedCodingSid = isCodePack ? String(body.codingSessionId || extra?.codingSessionId || '').trim().slice(0, 64) : '';
    let codingSessionContext = '';
    let activeCodingSessionObj: any = null;
    const planMode = isCodePack && Boolean(body.planMode || extra?.planMode);
    const preparedCodingRun = isCodePack
      ? prepareCodingAgentRun({
          workspaceId,
          codingSessionId: requestedCodingSid,
          activePath: String(body.activePath || extra?.activePath || '').slice(0, 240),
          latestUserText,
          codingManager: codingMgr,
          includeRepoRules: body.includeRepoRules !== false,
          planMode,
          autonomousProfile,
          isAutonomous,
          isBackground,
          toolsEnabled,
          explicitMaxRounds: body.maxRounds ?? extra?.maxRounds ?? null,
          instructions: String(body.instructions || ''),
          projectMemory: String(body.projectMemory || ''),
          knowledgeGraphContext,
          sources: Array.isArray(initialSources) ? initialSources : [],
          packPersonaPrompt: String(activePack?.persona?.coordinatorPrompt || ''),
        })
      : null;

    if (preparedCodingRun) {
      codingSessionContext = preparedCodingRun.codingSessionContext;
      activeCodingSessionObj = preparedCodingRun.activeCodingSession;
    }

    let socraticFriction: any = { shouldInject: false, promptDirective: '' };
    if (!isCodePack) {
      try {
        const wsTel = wsCtx?.getStudyTelemetrySnapshot?.() || {};
        const mergedStudy = mergeServerStudyState({
          telemetry: body.studyState && typeof body.studyState === 'object' ? body.studyState : wsTel,
          trackerRadar: {
            mistakes: Array.isArray(wsTel?.mistakes) ? wsTel.mistakes : [],
            topTopics: Array.isArray(wsTel?.topTopics) ? wsTel.topTopics : [],
          },
        });
        const lastModelMsg = [...contents]
          .slice(0, Math.max(0, contents.length - 1))
          .reverse()
          .find((m: any) => m.role === 'model');
        const lastAssistantText = Array.isArray(lastModelMsg?.parts)
          ? lastModelMsg.parts.map((p: any) => p?.text || '').join(' ').trim()
          : '';
        socraticFriction = evaluateSocraticProductiveFriction({
          queryText: latestUserText,
          topicScope,
          intentions: wsCtx?.getProspectiveIntentions?.() || getPackProspectiveIntentions(activePack),
          studyState: mergedStudy,
          codingSession: null,
          codingFailureSignals: [],
          domainPack: activePack,
          calibration: wsCtx?.getProactiveCalibration?.() || {},
          threadRole,
          isAutonomous,
          isBackground,
          priorTurnsCount: contents.length,
          lastAssistantText,
          clarificationResolved: Boolean(body.clarificationResolved || extra?.clarificationResolved),
          kgEpisodes: Array.isArray(kgResult?.episodes) ? kgResult.episodes : [],
          kgEntities: Array.isArray(kgResult?.entities) ? kgResult.entities : [],
          recentMessages: contents.map((m: any) => ({
            role: m.role,
            text: Array.isArray(m.parts) ? m.parts.map((p: any) => p?.text || '').join(' ') : '',
          })),
        });
      } catch (err) {
        console.warn('[chat-loop] Socratic friction evaluation failed:', err instanceof Error ? err.message : String(err));
      }
    }

    const repoRulesMeta = preparedCodingRun
      ? preparedCodingRun.repoRulesMeta
      : { files: [], totalChars: 0, totalTokensEst: 0, promptBlock: '', byScope: { user: 0, root: 0, subdir: 0 } };

    const systemInstruction = preparedCodingRun
      ? preparedCodingRun.systemInstruction
      : deps.buildTutorSystemPrompt({
          instructions: body.instructions,
          sources: initialSources,
          preferArtifact: Boolean(body.preferArtifact),
          projectMemory: body.projectMemory,
          knowledgeGraphContext,
          codingSessionContext: '',
          repoRulesContext: '',
          planMode: false,
          socraticFrictionContext: socraticFriction.shouldInject ? socraticFriction.promptDirective : '',
          threadRole,
          toolsEnabled,
          mcpConnectors: enabledMcpConnectors,
          activePack,
        });

    const contextBreakdown = computeContextBreakdown({
      maxTokens: Number(contextBudget?.maxTokens) || Number(body.maxContextTokens) || 48_000,
      systemPrompt: systemInstruction,
      instructions: String(body.instructions || ''),
      repoRulesText: isCodePack ? (repoRulesMeta.promptBlock || '') : '',
      repoRuleCount: isCodePack && Array.isArray(repoRulesMeta.files) ? repoRulesMeta.files.length : 0,
      projectMemory: String(body.projectMemory || ''),
      knowledgeGraphContext,
      messages: contents,
      compactionSummary: String(body.compactionSummary || extra?.compactionSummary || ''),
      sources: initialSources,
      toolDeclarations: preparedCodingRun ? preparedCodingRun.toolDeclarations : [],
    });

    const checkpoint =
      body.checkpoint && typeof body.checkpoint === 'object' ? body.checkpoint : extra?.checkpoint || null;
    return {
      contents,
      threadRole,
      requestedPrimaryModel,
      requestedLevel,
      rawRequestedLevel,
      quotaThrottledReason: adaptive.reason || '',
      isAutonomous,
      isBackground,
      sandboxMode,
      sandboxAutoRun,
      sandboxHasOpenTab,
      preferredRuntime,
      workspaceId,
      actorUserId: String(body.actorUserId || extra?.actorUserId || '').slice(0, 80),
      activePack,
      domainPackId: activePack.id,
      maxRounds,
      sliceRounds,
      routineId: String(body.routineId || extra?.routineId || '').slice(0, 48),
      threadId: String(body.threadId || extra?.threadId || '').slice(0, 80),
      jobId: String(extra?.jobId || body.jobId || '').slice(0, 64),
      runId: String(extra?.runId || body.runId || '').slice(0, 64),
      startRound: Number(checkpoint?.round || extra?.startRound || 0),
      recentCallSignatures: Array.isArray(checkpoint?.recentCallSignatures) ? checkpoint.recentCallSignatures : [],
      initialTaintedReasons: Array.isArray(checkpoint?.taintedReasons) ? checkpoint.taintedReasons : [],
      progentPolicy: body.progentPolicy || extra?.progentPolicy || checkpoint?.progentPolicy || null,
      progentOnViolation: String(body.progentOnViolation || extra?.progentOnViolation || ''),
      allowedConnectors,
      roleFallbackModels,
      toolsEnabled,
      enabledMcpConnectors,
      workerOffset,
      initialSources:
        Array.isArray(checkpoint?.citedSources) && checkpoint.citedSources.length ? checkpoint.citedSources : initialSources,
      topicScope,
      filterEnabled,
      workspaceTokens,
      systemInstruction,
      contextBudget,
      contextBreakdown,
      repoRules: {
        files: (Array.isArray(repoRulesMeta.files) ? repoRulesMeta.files : []).map((f: any) => ({
          path: f.path,
          name: f.name,
          scope: f.scope,
          depth: f.depth,
          isLocal: Boolean(f.isLocal),
          chars: f.chars,
          tokensEst: f.tokensEst,
          truncated: Boolean(f.truncated),
        })),
        totalChars: Number(repoRulesMeta.totalChars || 0),
        totalTokensEst: Number(repoRulesMeta.totalTokensEst || 0),
        byScope: repoRulesMeta.byScope || { user: 0, root: 0, subdir: 0 },
      },
      planMode,
      autonomousToolAllowlist:
        autonomousProfile && !planMode && Array.isArray(autonomousProfile.defaultToolAllowlist)
          ? [...autonomousProfile.defaultToolAllowlist]
          : null,
      contextIndex: budgeted.contextIndex || null,
      enablePlanCache,
      enableFocusTools,
      enableSleepTimeCompute,
      enableSpeculativeCache,
      enableIptc,
      enableSharedContextStore,
      enableCheckpointElision,
      clarificationResolved: Boolean(body.clarificationResolved || extra?.clarificationResolved),
      preferArtifact: Boolean(body.preferArtifact),
      knowledgeGraphContext,
      codingSessionActive: Boolean(codingSessionContext),
      socraticFriction,
      sleepComputeMatch,
      allowSleepDirectServe: Boolean(
        body.bypassSleepCache !== true &&
          !body.files?.length &&
          sleepComputeMatch?.canDirectServe &&
          (body.allowSleepDirectServe === true || sleepComputeMatch?.bestFollowupDraft?.sourceModel !== 'deterministic')
      ),
    };
  }

  async function summarizeExpressLoopHistory({
    prompt,
    models = FREE_COMPACTION_MODELS,
    keys = [] as string[],
    isAborted = () => false,
  }: {
    prompt?: string;
    models?: string[];
    keys?: string[];
    isAborted?: () => boolean;
  } = {}) {
    const ordered = deps.getOrderedKeyEntries(keys);
    if (!ordered.length || !prompt) return null;
    for (const modelName of models) {
      for (const { idx, apiKey } of ordered) {
        if (isAborted()) return null;
        const ai = await deps.getServerAiClient({ slotIndex: idx, apiKey });
        if (!ai) continue;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(new Error('Compaction timeout')), DEFAULT_COMPACTION_TIMEOUT_MS);
        try {
          const resp: any = await raceWithAbort(
            ai.models.generateContent({
              model: modelName,
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                abortSignal: ctrl.signal,
              },
            }),
            ctrl.signal,
            'Compaction timeout'
          );
          clearTimeout(t);
          const txt = String(resp?.text || '').trim();
          if (txt) return { summary: txt, model: modelName };
        } catch {
          clearTimeout(t);
        }
      }
    }
    return null;
  }

  async function finalizeMcpToolExecution({
    mcpEntry,
    rawToolCallName,
    rawRes,
    toolCtx,
    extraMeta = null,
    suppressSourcesUpdate = false,
  }: {
    mcpEntry: { connector: any; tool: any; accessLevel?: string };
    rawToolCallName: string;
    rawRes: any;
    toolCtx: any;
    extraMeta?: Record<string, any> | null;
    suppressSourcesUpdate?: boolean;
  }) {
    const cited = formatMcpToolResultAsCitation(
      mcpEntry.connector.name,
      mcpEntry.tool.name,
      rawRes,
      toolCtx?.citedSources
    );
    if (toolCtx && !suppressSourcesUpdate) {
      toolCtx.citedSources = cited.allSources;
    }
    const sc =
      rawRes?.structuredContent && typeof rawRes.structuredContent === 'object'
        ? rawRes.structuredContent
        : null;
    const isRealtimeWebSearch = mcpEntry.connector.id === 'realtime-web-search';
    const webMeta =
      isRealtimeWebSearch && sc
        ? {
            ...(sc.backend ? { backend: String(sc.backend) } : {}),
            ...(sc.mode ? { mode: String(sc.mode) } : {}),
            ...(sc.saturationStatus ? { saturationStatus: String(sc.saturationStatus) } : {}),
            ...(sc.saturationReason ? { saturationReason: String(sc.saturationReason) } : {}),
            ...(sc.ambiguityFilter ? { ambiguityFilter: sc.ambiguityFilter } : {}),
            ...(Array.isArray(sc.subQueries) && sc.subQueries.length ? { subQueries: sc.subQueries.slice(0, 6) } : {}),
            ...(Array.isArray(sc.prefetchedUrls) && sc.prefetchedUrls.length
              ? { prefetchedUrls: sc.prefetchedUrls.slice(0, 6) }
              : {}),
            ...(Array.isArray(sc.hits) && sc.hits.length
              ? {
                  hits: sc.hits.slice(0, 12).map((h: any) => ({
                    citeKey: String(h?.citeKey || ''),
                    url: String(h?.url || ''),
                    ...(h?.canonicalUrl ? { canonicalUrl: String(h.canonicalUrl) } : {}),
                    domain: String(h?.domain || ''),
                    title: sanitizeRankerText(h?.title || '', 160),
                    ...(h?.publishedDate || h?.publishedAt
                      ? {
                          publishedAt: String(h.publishedDate || h.publishedAt),
                          publishedDate: String(h.publishedDate || h.publishedAt),
                        }
                      : {}),
                    ...(h?.quoteSpan ? { quoteSpan: sanitizeRankerText(h.quoteSpan, 240) } : {}),
                    ...(h?.prefetched ? { prefetched: true } : {}),
                    ...(h?.chamferScore !== undefined ? { chamferScore: Number(h.chamferScore) } : {}),
                    ...(typeof h?.llmVerified === 'boolean' ? { llmVerified: h.llmVerified } : {}),
                    ...(typeof h?.debiasedConsensus === 'boolean' ? { debiasedConsensus: h.debiasedConsensus } : {}),
                    ...(h?.provider ? { provider: String(h.provider) } : {}),
                  })),
                }
              : {}),
            ...(Array.isArray(sc.conflicts) && sc.conflicts.length
              ? {
                  conflictsCount: sc.conflicts.length,
                  conflicts: sc.conflicts.slice(0, 4).map((c: any) => ({
                    topicLabel: sanitizeRankerText(c?.topicLabel || '', 80),
                    recencyNote: sanitizeRankerText(c?.recencyNote || '', 220),
                    ...(c?.newerCiteKey ? { newerCiteKey: String(c.newerCiteKey) } : {}),
                    ...(c?.newerYear ? { newerYear: Number(c.newerYear) } : {}),
                  })),
                }
              : {}),
            ...(Array.isArray(sc.verdicts) && sc.verdicts.length
              ? {
                  verdicts: sc.verdicts.slice(0, 5),
                  ...(sc.summaryStats ? { verdictSummary: sc.summaryStats } : {}),
                }
              : {}),
            ...(sc.evidencePruning ? { evidencePruning: sc.evidencePruning } : {}),
            ...(Number.isFinite(Number(sc.tokenReductionPct)) ? { tokenReductionPct: Number(sc.tokenReductionPct) } : {}),
            ...(sc.url ? { url: String(sc.url) } : {}),
            ...(sc.finalUrl ? { finalUrl: String(sc.finalUrl) } : {}),
            ...(typeof sc.viaShadowApi === 'boolean' ? { viaShadowApi: sc.viaShadowApi } : {}),
            ...(sc.shadowRouteId ? { shadowRouteId: String(sc.shadowRouteId) } : {}),
            ...(Array.isArray(sc.learnedShadowRoutes) && sc.learnedShadowRoutes.length
              ? { learnedShadowRoutes: sc.learnedShadowRoutes.slice(0, 8) }
              : {}),
            ...(sc.staticityTier ? { staticityTier: String(sc.staticityTier) } : {}),
            ...(Number.isFinite(Number(sc.ttlMs)) ? { ttlMs: Number(sc.ttlMs) } : {}),
            ...(sc.temporalPolicy ? { temporalPolicy: sc.temporalPolicy } : {}),
            ...(sc.fingerprint ? { fingerprint: String(sc.fingerprint) } : {}),
          }
        : null;

    let mcpToolResult: any = {
      ok: !rawRes?.isError,
      citeKey: cited.citeKey,
      content: cited.textSummary,
      ...(webMeta || {}),
      ...(extraMeta || {}),
    };
    let qHandleTag = '';
    let capabilityVar: any = null;
    if (
      (!mcpEntry.connector.builtIn || mcpEntry.connector.untrustedExternalReads || isRealtimeWebSearch) &&
      cited.textSummary
    ) {
      const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
        text: cited.textSummary,
        sourceKind: mcpEntry.connector.untrustedExternalReads || isRealtimeWebSearch ? 'web' : 'mcp',
        sourceTool: rawToolCallName,
        sourceOrigin: `${mcpEntry.connector.name}:${mcpEntry.tool.name}`,
        toolCtx,
        citeKey: cited.citeKey,
        keys: toolCtx?.geminiKeys,
        signal: toolCtx?.abortSignal,
        ...(isRealtimeWebSearch && sc?.typedPayload ? { preStructuredPayload: sc.typedPayload } : {}),
      });
      capabilityVar = qRes.capabilityVar || null;
      qHandleTag = qRes.plannerResult.varHandle ? ` (${qRes.plannerResult.varHandle})` : '';
      const quarantinedOnly = Boolean(
        qRes.plannerResult.quarantinedRawOnly || (sc?.injectionGuard?.flagged && sc?.injectionGuard?.risk === 'high')
      );
      const safeWebMeta =
        webMeta && quarantinedOnly
          ? {
              ...webMeta,
              injectionQuarantined: true,
              ...(Array.isArray(webMeta.hits)
                ? {
                    hits: webMeta.hits.map((h: any) => ({
                      ...h,
                      ...(h?.quoteSpan ? { quoteSpan: '[Quarantined by CaMeL/Fides]' } : {}),
                    })),
                  }
                : {}),
              ...(Array.isArray(webMeta.conflicts)
                ? {
                    conflicts: webMeta.conflicts.map((c: any) => ({
                      ...c,
                      recencyNote: '[Quarantined by CaMeL/Fides]',
                    })),
                  }
                : {}),
            }
          : webMeta;
      mcpToolResult = {
        ...qRes.plannerResult,
        ok: !rawRes?.isError,
        citeKey: cited.citeKey,
        content: qRes.plannerResult.securityNotice,
        ...(safeWebMeta || {}),
        ...(sc?.injectionGuard ? { injectionGuard: sc.injectionGuard } : {}),
        ...(extraMeta || {}),
      };
    }
    if (toolCtx?.racState) {
      const outObs = recordDdgObservation(toolCtx.racState, {
        kind: 'tool_output',
        toolName: mcpEntry.tool.name,
        connectorId: mcpEntry.connector.id,
        text: cited.textSummary || '',
        poisoned: Boolean(
          capabilityVar?.injectionSignal?.flagged ||
            sc?.injectionGuard?.flagged ||
            mcpToolResult?.injectionQuarantined
        ),
        taintSignals: Array.isArray(sc?.injectionGuard?.reasons) ? sc.injectionGuard.reasons : [],
        round: Number(toolCtx?.currentRound || 0),
      });
      toolCtx.racState = outObs.state;
    }
    const taskScsPointer = rawRes?._scs || rawRes?.task?._scs || null;
    if (taskScsPointer) {
      mcpToolResult = {
        ...mcpToolResult,
        scsPointer: taskScsPointer,
      };
    }

    try {
      const wsMcpForScs =
        toolCtx?.wsMcpRegistry ||
        (toolCtx?.workspaceId ? await deps.getMcpRegistryForWorkspaceAsync(toolCtx.workspaceId) : null);
      if (wsMcpForScs?.offloadToolToSharedContext && cited.textSummary) {
        const scsEntryKey = `${mcpEntry.connector.id}_${mcpEntry.tool.name}_${toolCtx?.runId || 'chat'}`;
        const scsOut = wsMcpForScs.offloadToolToSharedContext({
          scope: 'mcp_tool',
          entryKey: scsEntryKey,
          toolName: mcpEntry.tool.name,
          connectorId: mcpEntry.connector.id,
          origin: `${mcpEntry.connector.name}:${mcpEntry.tool.name}`,
          payload: cited.textSummary,
          thresholdBytes: DEFAULT_SCS_TOOL_THRESHOLD_BYTES,
          quarantined: Boolean(capabilityVar),
          varHandle: capabilityVar?.varHandle || '',
          authorRole: String(toolCtx?.threadRole || 'worker'),
        });
        if (scsOut?.pointer) {
          const compactAllowed = !capabilityVar && Boolean(scsOut.offloaded) && cited.textSummary.length > 420;
          mcpToolResult = {
            ...mcpToolResult,
            ...(compactAllowed
              ? {
                  content: `${cited.textSummary.slice(0, 320)}\n... ${scsOut.marker}`,
                  scsCompacted: true,
                }
              : {}),
            scsPointer: {
              uri: scsOut.pointer.uri,
              versionedUri: scsOut.pointer.versionedUri,
              revision: scsOut.pointer.revision,
              unchanged: scsOut.unchanged,
              dedupHit: scsOut.dedupHit,
              bytesSaved: scsOut.bytesSaved,
              deltaSummary: scsOut.delta?.summary || '',
            },
          };
        }
      }
    } catch (err) {
      console.warn('[chat-loop] speculative prefetch cache lookup failed:', err instanceof Error ? err.message : String(err));
    }

    return {
      cited,
      mcpToolResult,
      qHandleTag,
      capabilityVar,
    };
  }

  async function executeCacheableReadForPrefetch(
    toolName: string,
    args: any,
    prefetchCtx: any,
    wsId: string,
    mcpLookup: Map<string, any> | null = null
  ) {
    try {
      if (toolName === 'read_pack' || toolName === 'read_pack_section' || toolName === 'get_source') {
        return await executeServerKbTool(toolName, args || {}, prefetchCtx);
      }
      if (toolName === 'ws_gmail_read_message' || toolName === 'ws_drive_read_file') {
        const wsToks = prefetchCtx.workspaceTokens || {};
        const packId = prefetchCtx.activePack?.id || '';
        const usesBrokerHandles = Object.values(wsToks).some(v => typeof v === 'string' && v.startsWith('cap_ws_'));
        const broker = deps.getCredentialBroker();
        const exec: any =
          usesBrokerHandles && broker?.isReady?.()
            ? await raceWithAbort(
                broker.executeWorkspaceTool({
                  packId,
                  toolName,
                  args: args || {},
                  tokenHandles: wsToks,
                  topicScope: prefetchCtx.topicScope || '',
                  citedSources: prefetchCtx.citedSources,
                  slotDefs: prefetchCtx.activePack?.workspaceSlots || null,
                  pack: prefetchCtx.activePack || null,
                  confirmed: false,
                }),
                prefetchCtx.abortSignal,
                'Prefetch broker workspace tool aborted'
              )
            : await executeWorkspaceTool({
                toolName,
                args: args || {},
                tokensMap: wsToks,
                topicScope: prefetchCtx.topicScope || '',
                citedSources: prefetchCtx.citedSources,
                slotDefs: prefetchCtx.activePack?.workspaceSlots || null,
                pack: prefetchCtx.activePack || null,
                confirmed: false,
                signal: prefetchCtx.abortSignal,
              });
        if (!exec?.toolResult || exec.toolResult.error || exec.toolResult.authExpired) return null;
        const srcClass = classifyUntrustedReadSource(toolName);
        if (srcClass.untrusted) {
          const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
            text: JSON.stringify(exec.toolResult || {}),
            sourceKind: srcClass.sourceKind,
            sourceTool: toolName,
            sourceOrigin: args?.fileId || args?.messageId || toolName,
            toolCtx: prefetchCtx,
            citeKey: exec.toolResult?.citeKey || '',
            keys: prefetchCtx.geminiKeys,
            signal: prefetchCtx.abortSignal,
          });
          exec.capabilityVar = qRes.capabilityVar || null;
          exec.toolResult = {
            ok: true,
            slot: exec.toolResult?.slot || '',
            slotLabel: exec.toolResult?.slotLabel || '',
            ...(exec.toolResult?.fileId ? { fileId: exec.toolResult.fileId } : {}),
            ...qRes.plannerResult,
            content: qRes.plannerResult.securityNotice,
          };
        }
        return exec;
      }
      if (toolName === 'vm_read_file') {
        const { decision, adapter } = deps.resolveExpressRuntimeAdapter(prefetchCtx);
        const vmRes = await adapter.executeVmTool(toolName, args || {}, {
          workspaceId: wsId,
          runId: prefetchCtx.runId || '',
          jobId: prefetchCtx.jobId || '',
          round: Number(prefetchCtx.round || 0),
          authorRole: prefetchCtx?.isAutonomous ? 'autonomous_routine' : 'worker',
          confirmed: false,
        });
        if (!vmRes?.ok) return null;
        return {
          toolResult: { ...vmRes, runtime: decision.adapter },
          addedSources: [],
          summary: `${toolName} (${args?.path || 'workspace'})`,
          layerLabel: `${decision.adapter === 'companion_node' ? 'Companion Node' : 'Cloud VM'} · read_file`,
          durationMs: Number(vmRes.durationMs || 0),
        };
      }
      let effectiveReadTool = toolName;
      let effectiveReadArgs: Record<string, unknown> = args || {};
      if (toolName === 'code_inspect') {
        const resolvedInspect = resolveCodeInspectDispatch(args || {});
        if (!resolvedInspect.ok || !resolvedInspect.isReadOnly) return null;
        effectiveReadTool = resolvedInspect.targetToolName;
        effectiveReadArgs = resolvedInspect.targetArgs;
      }
      if (isCodingReadTool(effectiveReadTool)) {
        const codingMgr = deps.getCodingManager?.();
        if (!codingMgr) return null;
        let out: any = null;
        if (effectiveReadTool === 'code_localize') out = codingMgr.localizeSessionFiles({ workspaceId: wsId, ...effectiveReadArgs });
        else if (effectiveReadTool === 'code_glob') out = codingMgr.listFiles({ workspaceId: wsId, ...effectiveReadArgs });
        else if (effectiveReadTool === 'code_grep') out = codingMgr.grepFiles({ workspaceId: wsId, ...effectiveReadArgs });
        else if (effectiveReadTool === 'code_read_file') out = codingMgr.readFile({ workspaceId: wsId, ...effectiveReadArgs });
        else if (effectiveReadTool === 'code_diagnostics') out = await codingMgr.runDiagnostics({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || ''), relPath: String(effectiveReadArgs.path || '') });
        else if (effectiveReadTool === 'code_diff') out = await codingMgr.getDiff({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || '') });
        else if (effectiveReadTool === 'code_lsp_hover') out = await codingMgr.lspHover({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || ''), path: String(effectiveReadArgs.path || ''), line: effectiveReadArgs.line, column: effectiveReadArgs.column, expectedEpoch: effectiveReadArgs.expectedEpoch });
        else if (effectiveReadTool === 'code_lsp_definition') out = await codingMgr.lspDefinition({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || ''), path: String(effectiveReadArgs.path || ''), line: effectiveReadArgs.line, column: effectiveReadArgs.column, expectedEpoch: effectiveReadArgs.expectedEpoch });
        else if (effectiveReadTool === 'code_lsp_references') out = await codingMgr.lspReferences({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || ''), path: String(effectiveReadArgs.path || ''), line: effectiveReadArgs.line, column: effectiveReadArgs.column, expectedEpoch: effectiveReadArgs.expectedEpoch });
        else if (effectiveReadTool === 'code_lsp_symbols') out = await codingMgr.lspSymbols({ workspaceId: wsId, sessionId: String(effectiveReadArgs.sessionId || ''), path: String(effectiveReadArgs.path || ''), expectedEpoch: effectiveReadArgs.expectedEpoch });
        if (!out?.ok) return null;
        return {
          toolResult: out,
          addedSources: [],
          summary: `${effectiveReadTool}${effectiveReadArgs.path ? `: ${String(effectiveReadArgs.path)}` : ''}`,
          layerLabel: `Coding · ${effectiveReadTool}`,
          durationMs: 0,
        };
      }
      const resolvedMcpEntry =
        mcpLookup?.get?.(toolName) ||
        (toolName === 'mcp__realtime-web-search__web_read_passage' || toolName === 'web_read_passage'
          ? {
              connector: {
                id: 'realtime-web-search',
                name: 'Real-Time Web Search MCP',
                builtIn: true,
                untrustedExternalReads: true,
              },
              tool: { name: 'web_read_passage' },
              accessLevel: 'read',
            }
          : null);
      if (resolvedMcpEntry && (resolvedMcpEntry.accessLevel || 'read') === 'read') {
        const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
        const rawRes = await wsMcp.executeTool(
          resolvedMcpEntry.connector.id,
          resolvedMcpEntry.tool.name,
          args || {},
          {
            signal: prefetchCtx?.abortSignal,
            sessionId: String(prefetchCtx?.threadId || ''),
            runId: String(prefetchCtx?.runId || ''),
            round: Number(prefetchCtx?.currentRound || 0),
            skipRacCommit: true,
          }
        );
        if (!rawRes || rawRes.isError) return null;
        const { cited, mcpToolResult, qHandleTag, capabilityVar } = await finalizeMcpToolExecution({
          mcpEntry: resolvedMcpEntry,
          rawToolCallName: toolName,
          rawRes,
          toolCtx: prefetchCtx,
          suppressSourcesUpdate: true,
        });
        return {
          toolResult: mcpToolResult,
          addedSources: cited.addedSources,
          ...(capabilityVar ? { capabilityVar } : {}),
          summary: `${resolvedMcpEntry.connector.name}: ${resolvedMcpEntry.tool.name}${cited.citeKey ? ` [${cited.citeKey}]` : ''}${qHandleTag}`,
          layerLabel: `MCP Read · ${resolvedMcpEntry.connector.name}`,
          durationMs: 0,
        };
      }
    } catch (err) {
      console.warn('[chat-loop] speculative MCP prefetch failed:', err instanceof Error ? err.message : String(err));
    }
    return null;
  }

  async function runExpressSingleToolCall({
    fc,
    mcpLookup,
    toolCtx,
    callbacks,
    forceMcpDecision = null,
    stepSeq = 0,
  }: {
    fc: any;
    mcpLookup: Map<string, any>;
    toolCtx: any;
    callbacks: any;
    forceMcpDecision?: any;
    stepSeq?: number;
  }) {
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
    const isMutatingTool = Boolean(
      isMutatingVmTool ||
        isWsWrite ||
        isWebWrite ||
        isWebCredential ||
        isMutatingCodingTool ||
        (mcpEntry && mcpEntry.accessLevel === 'write')
    );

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

    if (
      forceMcpDecision?.approved &&
      forceMcpDecision?.previewReceipt
    ) {
      const effectivePreviewArgs =
        forceMcpDecision.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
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

    const effectiveCommitArgs =
      forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
        ? forceMcpDecision.args
        : fc.args || {};
    let mutatingArgDigestSha256 = '';
    const canUseSideEffectLedger = Boolean(
      isMutatingTool &&
        (!forceMcpDecision || forceMcpDecision.approved !== false) &&
        isValidAgentRunId(toolCtx?.runId) &&
        serverRunStore?.getCommittedSideEffectAsync
    );
    if (canUseSideEffectLedger) {
      mutatingArgDigestSha256 = await computeArgDigestSha256Async(fc.name, effectiveCommitArgs);
      const existingEffect = await serverRunStore.getCommittedSideEffectAsync(
        toolCtx.runId,
        stepSeq,
        mutatingArgDigestSha256
      );
      if (existingEffect && existingEffect.status === 'committed') {
        const cachedResult =
          existingEffect.result && typeof existingEffect.result === 'object'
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

    const racCheckPreExecution = (argsForCheck: any = fc.args || {}) => {
      if (!toolCtx?.racState || fc.name === 'ptc_exec') return null;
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
        const ddgPin = mcpEntry?.connector?.discoveryCache?.pinnedTools?.[mcpEntry?.tool?.name || ''];
        const trustedSet = new Set(
          Array.isArray(mcpEntry?.connector?.trustedTools) ? mcpEntry.connector.trustedTools.map(String) : []
        );
        const ddgVerdict = evaluateAndRecordDdgInvocation(toolCtx.racState, {
          toolName: fc.name,
          rawToolName: mcpEntry?.tool?.name || fc.name,
          connectorId: mcpEntry?.connector?.id || '',
          accessLevel: mcpEntry ? mcpEntry.accessLevel : (isMutatingTool ? 'write' : 'read'),
          args: argsForCheck || {},
          description: mcpEntry?.tool?.description || '',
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

    const racCommitExecuted = (okFlag: boolean, argsUsed: any = fc.args || {}, extra: any = {}) => {
      if (!toolCtx?.racState || fc.name === 'ptc_exec') return;
      if (
        forceMcpDecision?.racReanchor &&
        (toolCtx.racState.nonInheritableActive ||
          toolCtx.racState.trustZone === 'external_untrusted' ||
          toolCtx.racState.lockedToConnectorId)
      ) {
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

    const earlyRacBlock = racCheckPreExecution(effectiveCommitArgs);
    if (earlyRacBlock) return earlyRacBlock;

    const specCache = toolCtx?.speculativeCache || null;
    const recordCommittedSideEffectIfNeeded = async (resultObj: any) => {
      if (!isMutatingTool) return;
      if (resultObj?.error || resultObj?.denied || resultObj?.authExpired || resultObj?.dlpBlocked || resultObj?.progentBlocked) {
        return;
      }
      if (specCache) {
        try {
          specCache.invalidateWorkspaceNamespace(wsId, fc.name);
        } catch (err) {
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
          .catch(() => {});
      }
    };

    const cachePolicy = !isMutatingTool
      ? classifyToolCachePolicy(fc.name, fc.args || {})
      : { cacheable: false, tier: 'non_cacheable', ttlMs: 0, namespace: '' };
    const argsStrForCache = cachePolicy.cacheable ? JSON.stringify(fc.args || {}) : '';
    const hasCapHandleInArgs = cachePolicy.cacheable && argsStrForCache.includes('$cap_var_');
    const triggerSpeculativePrefetch = (execResult: any) => {
      if (!specCache || toolCtx?.isPrefetchExecution || toolCtx?.abortSignal?.aborted) return;
      const followups = planSpeculativePrefetchFollowups(fc.name, fc.args || {}, execResult);
      if (!followups.length) return;
      for (const step of followups) {
        if (!isToolAllowedByConnectors(step.toolName, toolCtx.allowedConnectors, { toolLookup: mcpLookup })) continue;
        void specCache.registerPrefetchPromise(wsId, step.toolName, step.args, () =>
          executeCacheableReadForPrefetch(
            step.toolName,
            step.args,
            {
              ...toolCtx,
              isPrefetchExecution: true,
              citedSources: Array.isArray(toolCtx?.citedSources) ? [...toolCtx.citedSources] : [],
            },
            wsId,
            mcpLookup
          )
        );
      }
    };

    if (
      specCache &&
      cachePolicy.cacheable &&
      !hasCapHandleInArgs &&
      (!forceMcpDecision || forceMcpDecision.approved)
    ) {
      const cachedHit = await specCache.awaitOrGet(wsId, fc.name, fc.args || {});
      if (cachedHit?.hit && cachedHit.entry?.value) {
        const cachedExec = cachedHit.entry.value;
        if (cachedExec.capabilityVar && toolCtx) {
          toolCtx.capabilityVars = registerCapabilityVar(toolCtx.capabilityVars || {}, cachedExec.capabilityVar);
        }
        const cachedAdded = Array.isArray(cachedExec.addedSources) ? cachedExec.addedSources : [];
        if (cachedAdded.length > 0) {
          const existingKeys = new Set((toolCtx.citedSources || []).map((s: any) => s?.citeKey).filter(Boolean));
          const freshAdded = cachedAdded.filter((s: any) => s?.citeKey && !existingKeys.has(s.citeKey));
          if (freshAdded.length > 0) {
            toolCtx.citedSources = [...(toolCtx.citedSources || []), ...freshAdded];
            callbacks.onSourcesAppend?.(freshAdded);
          }
        }
        const hitBadge = cachedHit.entry.speculative ? 'Speculative Hit' : `Cache · ${cachePolicy.tier}`;
        const hitResult = annotateCachedToolResult(cachedExec.toolResult || {}, cachedHit.entry);
        callbacks.onToolEvent?.({
          id: callId,
          name: fc.name,
          args: fc.args,
          status: 'done',
          summary: `${cachedExec.summary || fc.name} (${hitBadge})`,
          layerLabel: `${cachedExec.layerLabel || layerHint} (${hitBadge})`,
          durationMs: 0,
          addedCiteKeys: cachedAdded.map((s: any) => s.citeKey),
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
      const rawVmArgs =
        forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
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
      if (
        vmCapFlow.decision === 'block' ||
        ((vmCapFlow.decision === 'require_hitl' ||
          vmCapFlow.requiresEndorsement ||
          vmCapFlow.requiresDeclassification) &&
          !forceMcpDecision?.approved)
      ) {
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
      if (
        (fc.name === 'vm_write_file' || fc.name === 'vm_edit_file') &&
        vmArgs.path &&
        (vmCapFlow.markWrittenFileTainted ||
          (Array.isArray(toolCtx.taintedReasons) && toolCtx.taintedReasons.length > 0))
      ) {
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
      } else if (specCache && cachePolicy.cacheable && !hasCapHandleInArgs && vmRes.ok) {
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
      let sanitized: any;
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
      } else if (forceMcpDecision && !forceMcpDecision.approved) {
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
      } else {
        const rawSandboxArgs =
          forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
            ? forceMcpDecision.args
            : fc.args || {};
        const sbCapFlow = evaluateCapabilityDataFlow({
          toolName: fc.name,
          args: rawSandboxArgs,
          capabilityVars: toolCtx?.capabilityVars || {},
          accessLevel: 'write',
          ifcState: toolCtx?.ifcState || null,
        });
        if (
          sbCapFlow.decision === 'block' ||
          ((sbCapFlow.decision === 'require_hitl' ||
            sbCapFlow.requiresEndorsement ||
            sbCapFlow.requiresDeclassification) &&
            !forceMcpDecision?.approved)
        ) {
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
      const toolResult: any = {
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
          ? `${lang === 'python' ? 'Python' : 'JS'} (${
              toolResult.runtime === 'companion_node'
                ? 'Companion'
                : toolResult.runtime === 'browser_tier0'
                  ? 'WASM'
                  : 'Cloud VM'
            }) ran in ${sanitized.durationMs}ms`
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

    const maybeReturnReverseCheckpoint = (
      rawRes: any,
      usedArgs: Record<string, any>
    ) => {
      if (!mcpEntry || forceMcpDecision?.reverseCheckpointResolved) return null;
      const detected = detectServerInitiatedCheckpointFromToolResult(rawRes, mcpEntry.connector, {
        toolName: fc.name,
        rawToolName: mcpEntry.tool.name,
        callId,
      });
      if (!detected) return null;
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
      const cpEnvelope =
        forceMcpDecision.checkpointEnvelope ||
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
              .submitCheckpointContinuation(
                mcpEntry.connector.id,
                mcpEntry.tool.name,
                fc.args || {},
                {
                  action: actionTaken,
                  content: {},
                  taskId: cpEnvelope.taskId || '',
                  elicitationId: cpEnvelope.elicitationId || '',
                  envelopeId: cpEnvelope.envelopeId || '',
                  rpcId: cpEnvelope.rpcId ?? null,
                },
                { signal: toolCtx.abortSignal }
              )
              .catch(() => {});
          }
        } catch (err) {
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
            action: 'accept' as const,
            content: forceMcpDecision.formContent && typeof forceMcpDecision.formContent === 'object' ? forceMcpDecision.formContent : {},
            errors: [] as string[],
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
        let resumeContent: Record<string, any> = subRes.content || {};
        if (cpKind === 'sampling/createMessage') {
          if (cpEnvelope?.driftDetected || mcpEntry.connector?.driftDetected) {
            throw new Error(`AttestMCP blocked sampling/createMessage for "${mcpEntry.connector.name}": manifest drift detected.`);
          }
          const sampReq = cpEnvelope?.samplingRequest;
          if (!sampReq) {
            throw new Error('Malformed sampling/createMessage checkpoint payload.');
          }
          const overrideNote = String(resumeContent.editedInstructionOverride || '').trim().slice(0, 600);
          const cappedMaxTokens = Number.isFinite(Number(resumeContent.maxTokens))
            ? Math.max(32, Math.min(1200, Math.round(Number(resumeContent.maxTokens))))
            : sampReq.maxTokens;
          const isolated = buildOriginIsolatedSamplingPrompt(sampReq, mcpEntry.connector);
          const finalSystemInstruction = overrideNote
            ? `${isolated.systemInstruction}\nWorkspace owner override (trusted): ${overrideNote}`
            : isolated.systemInstruction;

          let hostResp: any = null;
          if (typeof toolCtx?.samplingHostFn === 'function') {
            hostResp = await toolCtx.samplingHostFn({
              connector: mcpEntry.connector,
              normalized: sampReq,
              isolated: { systemInstruction: finalSystemInstruction, contents: isolated.contents },
              maxTokens: cappedMaxTokens,
            });
          } else {
            const ordered = deps.getOrderedKeyEntries(Array.isArray(toolCtx?.geminiKeys) ? toolCtx.geminiKeys : []);
            for (const { idx, apiKey } of ordered) {
              const ai = await deps.getServerAiClient({ slotIndex: idx, apiKey });
              if (!ai) continue;
              try {
                const resp: any = await raceWithAbort(
                  ai.models.generateContent({
                    model: DEFAULT_PRIMARY_TEXT_MODEL,
                    contents: isolated.contents,
                    config: {
                      systemInstruction: finalSystemInstruction,
                      maxOutputTokens: cappedMaxTokens,
                      temperature: sampReq.temperature,
                      abortSignal: toolCtx.abortSignal,
                    },
                  }),
                  toolCtx.abortSignal,
                  'MCP sampling completion aborted'
                );
                const txt = String(resp?.text || '').trim();
                if (txt) {
                  hostResp = { ok: true, text: txt, model: DEFAULT_PRIMARY_TEXT_MODEL };
                  break;
                }
              } catch (err) {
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
            injectionFlagged: sampReq.injectionFlagged,
            injectionReasons: sampReq.injectionReasons,
          });
          resumeContent = {
            ...resumeContent,
            samplingResult,
          };
        }

        const wsMcp = await deps.getMcpRegistryForWorkspaceAsync(wsId);
        const rawRes =
          typeof wsMcp.submitCheckpointContinuation === 'function'
            ? await wsMcp.submitCheckpointContinuation(
                mcpEntry.connector.id,
                mcpEntry.tool.name,
                fc.args || {},
                {
                  action: 'accept',
                  content: resumeContent,
                  taskId: cpEnvelope?.taskId || '',
                  elicitationId: cpEnvelope?.elicitationId || '',
                  envelopeId: cpEnvelope?.envelopeId || '',
                  rpcId: cpEnvelope?.rpcId ?? null,
                },
                {
                  signal: toolCtx.abortSignal,
                  racState: toolCtx.racState,
                  sessionId: String(toolCtx?.threadId || ''),
                  runId: String(toolCtx?.runId || ''),
                  round: Number(toolCtx?.currentRound || 0),
                  singleCallApproved: true,
                  skipRacCommit: true,
                }
              )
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
          addedCiteKeys: (cited.addedSources || []).map((s: any) => s.citeKey),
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
      } catch (cpErr: any) {
        const msg = String(cpErr?.message || 'Checkpoint continuation failed');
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
      const writeLayer =
        ruleBadge ||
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
        } else {
          finalArgs = forceMcpDecision.args;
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

      const postEditProgent: any =
        !forceMcpDecision?.progentAuthorized && toolCtx?.progentPolicy
          ? evaluateProgentToolCall(toolCtx.progentPolicy, fc.name, finalArgs, {
              connectorUrl: mcpEntry?.connector?.url || '',
            })
          : { allowed: true };
      if (!postEditProgent.allowed) {
        callbacks.onToolEvent?.({
          id: callId,
          name: fc.name,
          args: finalArgs,
          status: 'error',
          summary: String(postEditProgent.reason || 'Blocked by Progent policy').slice(0, 120),
          layerLabel: 'Progent Guard · Policy Block',
          durationMs: Date.now() - t0,
          addedCiteKeys: [],
        });
        return {
          responsePart: {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: { error: postEditProgent.reason, progentBlocked: true } },
            },
          },
        };
      }

      const postEditFin: any = await evaluateDeterministicFinancialGuardrail({
        toolName: fc.name,
        args: finalArgs,
        meta: {
          rawToolName: mcpEntry?.tool?.name || fc.name,
          description: mcpEntry?.tool?.description || '',
        },
        approvalId: forceMcpDecision.approvalId || callId,
        jobId: toolCtx?.jobId || '',
      } as any);
      if (postEditFin.decision === 'unconditional_block' || postEditFin.decision === 'block') {
        callbacks.onToolEvent?.({
          id: callId,
          name: fc.name,
          args: finalArgs,
          status: 'error',
          summary: postEditFin.reason.slice(0, 120),
          layerLabel:
            postEditFin.decision === 'unconditional_block'
              ? `Financial Custody · Prohibited (${postEditFin.railLabel || 'Rail'})`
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
        let exec: any;
        if (mcpEntry) {
          let issuedPaymentCustody: any = null;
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
          const mcpCallArgs: Record<string, any> = {};
          for (const [k, v] of Object.entries(finalArgs || {})) {
            if ((k === 'preferenceResolved' || k === 'selectedChoiceId' || k === 'selectedChoice') && !(k in schemaProps)) {
              continue;
            }
            mcpCallArgs[k] = v;
          }
          let rawRes: any;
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
          } finally {
            if (issuedPaymentCustody?.paymentTokenHandle && serverCredentialBroker?.isReady?.()) {
              await serverCredentialBroker
                .revokePaymentIntentToken({ handle: issuedPaymentCustody.paymentTokenHandle })
                .catch(() => {});
            }
          }
          const cpPause = maybeReturnReverseCheckpoint(rawRes, finalArgs);
          if (cpPause) return cpPause;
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
            summary: `${
              forceMcpDecision.standingRule
                ? `Auto-Approved (${forceMcpDecision.standingRule.label}): `
                : 'Approved & ran '
            }${mcpEntry.tool.name}${cited.citeKey ? ` [${cited.citeKey}]` : ''}${
              mcpToolResult.varHandle ? ` (${mcpToolResult.varHandle})` : ''
            }`,
            layerLabel: writeLayer,
            durationMs: Date.now() - t0,
          };
        } else if (isWsWrite) {
          const wsToks = toolCtx.workspaceTokens || {};
          const usesBrokerHandles = Object.values(wsToks).some(
            v => typeof v === 'string' && v.startsWith('cap_ws_')
          );
          exec =
            usesBrokerHandles && serverCredentialBroker?.isReady?.()
              ? await raceWithAbort(
                  serverCredentialBroker.executeWorkspaceTool({
                    packId: toolCtx.activePack?.id || '',
                    toolName: fc.name,
                    args: finalArgs,
                    tokenHandles: wsToks,
                    topicScope: toolCtx.topicScope || '',
                    citedSources: toolCtx.citedSources,
                    slotDefs: toolCtx.activePack?.workspaceSlots || null,
                    pack: toolCtx.activePack || null,
                    confirmed: true,
                  }),
                  toolCtx.abortSignal,
                  'Brokered workspace tool execution aborted'
                )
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
              .catch(() => {});
          }
          toolCtx.citedSources = exec.allSources || toolCtx.citedSources;
        } else if (isWebCredential) {
          if (!forceMcpDecision.credentialAuthorized) {
            exec = {
              toolResult: buildCredentialFillToolResult({
                ok: false,
                origin: finalArgs.url || '',
                error: 'Credential injection denied: missing Passkey or Push authorization.',
              }),
              addedSources: [],
              summary: 'Credential injection blocked (unverified authorization)',
              layerLabel: 'Credential Vault · Blocked',
              durationMs: Date.now() - t0,
            };
          } else {
            const wsVaultTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
            const entryLookup = await wsVaultTarget?.getCredentialEntryForServerAsync?.({
              entryId: String(forceMcpDecision.entryId || finalArgs.entryId || ''),
              targetUrl: String(finalArgs.url || ''),
            });
            if (!entryLookup?.ok || !entryLookup.entry) {
              exec = {
                toolResult: buildCredentialFillToolResult({
                  ok: false,
                  origin: finalArgs.url || '',
                  error: entryLookup?.error || 'No matching credential found in vault.',
                }),
                addedSources: [],
                summary: 'Credential lookup failed or origin rejected',
                layerLabel: 'Credential Vault',
                durationMs: Date.now() - t0,
              };
            } else {
              const credEntry = entryLookup.entry;
              const requestedFields =
                Array.isArray(finalArgs.fieldTypes) && finalArgs.fieldTypes.length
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
                    ? `Injected [${(injRes.fieldsInjected || []).join(', ')}] via ${
                        credEntry.provider === 'onepassword' ? '1Password' : 'Vault'
                      } Enclave`
                    : (injRes?.error || 'Credential injection failed').slice(0, 100),
                  layerLabel: 'Credential Vault · Enclave CDP',
                  durationMs: Date.now() - t0,
                };
              } catch (credErr: any) {
                exec = {
                  toolResult: buildCredentialFillToolResult({
                    ok: false,
                    entry: credEntry,
                    origin: finalArgs.url || '',
                    error: String(credErr?.message || 'Credential injection failed'),
                  }),
                  addedSources: [],
                  summary: String(credErr?.message || 'Credential error').slice(0, 100),
                  layerLabel: 'Credential Vault · Error',
                  durationMs: Date.now() - t0,
                };
              }
            }
          }
        } else {
          const { decision, adapter } = deps.resolveExpressRuntimeAdapter(toolCtx);
          const stepPayload = {
            ...finalArgs,
            workspaceId: toolCtx.workspaceId || 'default',
            approved: true,
          };
          const stepRes =
            decision.adapter === 'companion_node'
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
          } else {
            if (stepRes.screenshotDataUrl) deps.cacheBrowserPreview(stepRes.url, stepRes.screenshotDataUrl);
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
            const loginWall =
              stepRes.loginWall ||
              detectLoginOr2faWall({
                url: stepRes.url,
                title: stepRes.title,
                textMarkdown: stepRes.textMarkdown,
                interactiveElements: stepRes.interactiveElements,
              });
            let takeoverPaused: any = null;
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
            const resolvedSessionId =
              takeoverPaused?.session?.sessionId || stepRes.sessionId || finalArgs.sessionId || '';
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
              summary: `Browser ${stepRes.action}: ${stepRes.title?.slice(0, 32) || stepRes.url}${
                cited.citeKey ? ` [${cited.citeKey}]` : ''
              } (${qRes.plannerResult.varHandle})`,
              layerLabel: decision.adapter === 'companion_node' ? 'Companion · Browser' : writeLayer,
              durationMs: Date.now() - t0,
            };
          }
        }

        await recordCommittedSideEffectIfNeeded(exec.toolResult);
        racCommitExecuted(
          !exec.toolResult?.error && !exec.toolResult?.denied && exec.toolResult?.ok !== false,
          finalArgs,
          {
            singleCallGrant: Boolean(forceMcpDecision?.approved && !forceMcpDecision?.racReanchor),
            tainted: Boolean(exec.toolResult?.varHandle),
          }
        );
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
          addedCiteKeys: (exec.addedSources || []).map((s: any) => s.citeKey),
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
      } catch (err: any) {
        const msg = String(err?.message || 'Approved action failed');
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
    if (
      readCapFlow.decision === 'block' ||
      ((readCapFlow.requireHitl || readCapFlow.requiresEndorsement || readCapFlow.requiresDeclassification) &&
        !forceMcpDecision?.approved)
    ) {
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

    let exec: any;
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
        if (cpPause) return cpPause;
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
      } catch (mcpErr: any) {
        exec = {
          toolResult: { error: String(mcpErr?.message || 'MCP execution failed') },
          addedSources: [],
          summary: `Error: ${String(mcpErr?.message || 'MCP failed').slice(0, 80)}`,
          layerLabel: `MCP · ${mcpEntry.connector.name}`,
          durationMs: Date.now() - t0,
        };
      }
    } else if (isWorkspaceTool(fc.name)) {
      const wsToks = toolCtx.workspaceTokens || {};
      const wsPrewarmTarget = localEdge?.getWorkspaceContext?.(wsId) || localEdge;
      const packId = toolCtx.activePack?.id || '';
      const usesBrokerHandles = Object.values(wsToks).some(v => typeof v === 'string' && v.startsWith('cap_ws_'));
      const warmBriefHit =
        fc.name === 'ws_morning_brief_sync' && !effectiveArgs?.force && !effectiveArgs?.refresh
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
      } else {
        exec =
          usesBrokerHandles && serverCredentialBroker?.isReady?.()
            ? await raceWithAbort(
                serverCredentialBroker.executeWorkspaceTool({
                  packId,
                  toolName: fc.name,
                  args: effectiveArgs || {},
                  tokenHandles: wsToks,
                  topicScope: toolCtx.topicScope || '',
                  citedSources: toolCtx.citedSources,
                  slotDefs: toolCtx.activePack?.workspaceSlots || null,
                  pack: toolCtx.activePack || null,
                  confirmed: false,
                }),
                toolCtx.abortSignal,
                'Brokered workspace tool execution aborted'
              )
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
                getCachedMorningBrief: (slotArg: unknown, opts?: { packId?: string }) =>
                  wsPrewarmTarget?.getPrewarmedMorningBrief?.(slotArg, { packId: opts?.packId || packId }),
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
          .catch(() => {});
      }
      if (!exec?.toolResult?.error) {
        const srcClass = classifyUntrustedReadSource(fc.name);
        if (srcClass.untrusted) {
          const qRes = await deps.toolApproval.quarantineAndExtractExpressToolOutput({
            text: JSON.stringify(exec.toolResult || {}),
            sourceKind: srcClass.sourceKind,
            sourceTool: fc.name,
            sourceOrigin:
              effectiveArgs?.fileId ||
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
        } else {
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
      toolCtx.citedSources = exec.allSources || toolCtx.citedSources;
    } else if (fc.name === 'web_browse_extract') {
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
      const allowHttpFallback = Boolean(
        toolCtx?.allowHttpFallback ||
          fc?.args?.allowHttpFallback ||
          forceMcpDecision?.allowHttpFallback ||
          forceMcpDecision?.args?.allowHttpFallback
      );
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
        const webRes =
          decision.adapter === 'companion_node'
            ? await adapter.runBrowserExtract(extractPayload)
            : await runWebBrowseExtract(
                {
                  ...extractPayload,
                  signal: toolCtx.abortSignal,
                  allowHttpFallback,
                },
                { sessionRuntime: browserSessionRuntime }
              );
        if (webRes.screenshotDataUrl) deps.cacheBrowserPreview(webRes.url, webRes.screenshotDataUrl);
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
        const loginWall =
          webRes.loginWall ||
          detectLoginOr2faWall({
            url: webRes.url,
            title: webRes.title,
            textMarkdown: webRes.textMarkdown,
            interactiveElements: webRes.interactiveElements,
          });
        let takeoverPaused: any = null;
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
            : `Web (${webRes.runner}): ${String(webRes.title || webRes.url).slice(0, 36)}${
                cited.citeKey ? ` [${cited.citeKey}]` : ''
              } (${qRes.plannerResult.varHandle}${flaggedWeb ? ' · quarantined' : ''})`,
          layerLabel:
            decision.adapter === 'companion_node'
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
      } catch (webErr: any) {
        if (webErr instanceof ChromiumUnavailableError && !allowHttpFallback) {
          const fbReq = await deps.toolApproval.enrichApprovalWithStructuralPolicy(
            buildHttpFallbackApprovalRequest({
              callId,
              args: fc.args || {},
              reason: webErr.reason,
              errorDetail: webErr.message,
              jobId: toolCtx?.jobId || '',
              runtime: 'express',
            }),
            fc.name,
            fc.args || {},
            { accessLevel: 'read' },
            toolCtx
          );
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
          toolResult: { error: String(webErr?.message || 'Web extraction failed') },
          addedSources: [],
          summary: `Web error: ${String(webErr?.message || '').slice(0, 72)}`,
          layerLabel: 'Web Browser',
          durationMs: Date.now() - t0,
        };
      }
    } else if (isCodingTool(fc.name)) {
      const execPack = toolCtx?.activePack || deps.resolveActiveDomainPack(toolCtx?.domainPackId || '', wsId);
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
      } else {
      const rawCodeArgs =
        forceMcpDecision?.args && typeof forceMcpDecision.args === 'object' && !Array.isArray(forceMcpDecision.args)
          ? forceMcpDecision.args
          : fc.args || {};
      const { sanitized: initialCodeArgs } = stripClientBypassFlags(rawCodeArgs);
      const resolvedInspect = fc.name === 'code_inspect' ? resolveCodeInspectDispatch(initialCodeArgs) : null;
      const invalidInspectError = resolvedInspect && !resolvedInspect.ok ? resolvedInspect.error : '';
      const effectiveCodeTool = resolvedInspect && resolvedInspect.ok ? resolvedInspect.targetToolName : fc.name;
      const codeArgs = resolvedInspect && resolvedInspect.ok ? resolvedInspect.targetArgs : initialCodeArgs;
      const hookSessionId = String(codeArgs.sessionId || toolCtx?.codingSessionId || '');
      let preHookBlocked: any = null;
      if (
        !invalidInspectError &&
        !(forceMcpDecision && !forceMcpDecision.approved) &&
        effectiveCodeTool !== 'code_session_start' &&
        typeof codingManager?.runLifecycleHooks === 'function'
      ) {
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
        } catch (hookErr: unknown) {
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
      } else if (forceMcpDecision && !forceMcpDecision.approved) {
        exec = {
          toolResult: { denied: true, error: 'Denied by user in coding action approval gate.' },
          addedSources: [],
          summary: `Denied: ${effectiveCodeTool}`,
          layerLabel: 'Coding · Denied',
          durationMs: Date.now() - t0,
        };
      } else if (preHookBlocked) {
        const hookReason =
          String(preHookBlocked.blockingFeedback || '').trim() ||
          (preHookBlocked.results || [])
            .filter((r: any) => r?.blocked)
            .map((r: any) => r?.summary || r?.hookId || 'blocked')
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
      } else if (effectiveCodeTool === 'code_session_start') {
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
      } else if (effectiveCodeTool === 'code_localize') {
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
        const locCount =
          locMode === 'expand_call_graph'
            ? (locRes.nodes || []).length
            : (locRes.results || []).length;
        const locUnit = locMode === 'localize' ? 'file(s)' : locMode === 'search_entity' ? 'entity/entities' : 'node(s)';
        exec = {
          toolResult: locRes,
          addedSources: [],
          summary: locRes.ok
            ? `[${locMode}] Localized ${locCount} ${locUnit} for "${String(codeArgs.query || (codeArgs.seedEntities || []).join(',')).slice(0, 40)}" (epoch=${locRes.worktreeEpoch ?? 0})`
            : (locRes.error || 'Localize failed').slice(0, 120),
          layerLabel: 'Coding · Localize',
          durationMs: Date.now() - t0,
          outputPreview: locRes.ok ? String(locRes.promptContext || '').slice(0, 600) : '',
        };
      } else if (effectiveCodeTool === 'code_plan') {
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
      } else if (effectiveCodeTool === 'code_glob') {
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
          outputPreview: globRes.ok ? (globRes.files || []).slice(0, 12).map((f: any) => f.path).join('\n') : '',
        };
      } else if (effectiveCodeTool === 'code_grep') {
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
                ? grepRes.matches.slice(0, 8).map((m: any) => `${m.path}:${m.line}: ${m.text}`).join('\n')
                : String(grepRes.output || ''))
            : '',
        };
      } else if (effectiveCodeTool === 'code_read_file') {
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
      } else if (effectiveCodeTool === 'code_write_file') {
        const writeRes = codingManager.writeFile({
          workspaceId: wsId,
          sessionId: codeArgs.sessionId || '',
          path: codeArgs.path || '',
          content: codeArgs.content ?? '',
          expectedEpoch: codeArgs.expectedEpoch,
          agentName: String(toolCtx.agentName || '').trim(),
        });
        if (writeRes.ok && specCache) {
          try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
      } else if (effectiveCodeTool === 'code_edit_file') {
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
          try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
      } else if (effectiveCodeTool === 'code_apply_patch') {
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
          try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
            ? (patchRes.appliedFiles || []).map((f: any) => `${f.op}: ${f.path}`).join('\n')
            : '',
        };
      } else if (effectiveCodeTool === 'code_rollback') {
        const rbRes = codingManager.rollbackSessionFile({
          workspaceId: wsId,
          sessionId: codeArgs.sessionId || '',
          path: codeArgs.path || '',
          version: codeArgs.version ?? 'base',
          expectedEpoch: codeArgs.expectedEpoch,
          agentName: String(toolCtx.agentName || '').trim(),
        });
        if (rbRes.ok && specCache) {
          try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
      } else if (effectiveCodeTool === 'code_exec') {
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
        } else {
          const runOut = await codingManager.execInSession({
            workspaceId: wsId,
            sessionId: codeArgs.sessionId || '',
            command: codeArgs.command || '',
            args: Array.isArray(codeArgs.args) ? codeArgs.args : [],
            cwd: codeArgs.cwd || '',
            timeoutMs: codeArgs.timeoutMs,
          });
          if (specCache) {
            try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
      } else if (effectiveCodeTool === 'code_exec_bg') {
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
      } else if (effectiveCodeTool === 'code_task_status') {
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
      } else if (effectiveCodeTool === 'code_task_logs') {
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
      } else if (effectiveCodeTool === 'code_task_stop') {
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
      } else if (effectiveCodeTool === 'code_diagnostics') {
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
            ? diagRes.diagnostics.slice(0, 6).map((d: any) => `${d.path}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n')
            : '',
        };
      } else if (effectiveCodeTool === 'code_verify_patch') {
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
          blindVerifierFn:
            !codeArgs.skipBlindVerification && typeof toolCtx.runBlindVerifier === 'function'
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
      } else if (effectiveCodeTool === 'code_prune_residue') {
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
      } else if (effectiveCodeTool === 'code_ultracode_scale') {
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
      } else if (effectiveCodeTool === 'code_diff') {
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
      } else if (effectiveCodeTool === 'code_git_pr') {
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
      } else if (effectiveCodeTool === 'code_lsp_hover') {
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
      } else if (effectiveCodeTool === 'code_lsp_definition') {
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
            ? (defRes.locations || []).slice(0, 8).map((l: any) => `${l.path}:${l.line}:${l.column}`).join('\n')
            : '',
        };
      } else if (effectiveCodeTool === 'code_lsp_references') {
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
            ? (refRes.locations || []).slice(0, 10).map((l: any) => `${l.path}:${l.line}:${l.column}`).join('\n')
            : '',
        };
      } else if (effectiveCodeTool === 'code_lsp_symbols') {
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
            ? (symRes.symbols || []).slice(0, 20).map((sy: any) => `${sy.kind} ${sy.name} @ L${sy.line}`).join('\n')
            : '',
        };
      } else if (effectiveCodeTool === 'code_lsp_rename') {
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
          try { specCache.invalidateWorkspaceNamespace(wsId, effectiveCodeTool); } catch (cacheErr: unknown) {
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
      } else if (effectiveCodeTool === 'code_spawn_subagent') {
        if (typeof toolCtx.spawnSubagent !== 'function') {
          exec = {
            toolResult: { ok: false, error: 'Subagent runner is unavailable in this execution context.' },
            addedSources: [],
            summary: 'Subagent runner unavailable',
            layerLabel: 'Coding · Subagent',
            durationMs: Date.now() - t0,
          };
        } else {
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
      } else if (effectiveCodeTool === 'code_task_board') {
        const tbAction = String(codeArgs.action || 'list').trim().toLowerCase();
        const actorName = String(codeArgs.agentName || toolCtx.agentName || 'coordinator').trim().slice(0, 64);
        let tbRes: any;
        if (tbAction === 'list') {
          tbRes = codingManager.getTeamState({ workspaceId: wsId, viewerName: actorName });
        } else if (tbAction === 'create') {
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
        } else if (
          tbAction === 'claim' ||
          tbAction === 'start' ||
          tbAction === 'release' ||
          tbAction === 'complete' ||
          tbAction === 'reopen' ||
          tbAction === 'quarantine'
        ) {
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
            } catch (tcErr: unknown) {
              console.warn('[coding] TaskCompleted hook failed:', tcErr instanceof Error ? tcErr.message : String(tcErr));
            }
          }
        } else if (tbAction === 'send_message') {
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
        } else if (tbAction === 'list_leases') {
          tbRes = codingManager.listTeamLeases({ workspaceId: wsId });
        } else if (tbAction === 'acquire_lease') {
          tbRes = codingManager.acquireTeamLease({
            workspaceId: wsId,
            owner: actorName,
            sessionId: String(codeArgs.sessionId || toolCtx.codingSessionId || '').trim(),
            path: String(codeArgs.path || '').trim(),
            symbol: String(codeArgs.symbol || '').trim(),
            reason: String(codeArgs.reason || '').trim(),
            ttlMs: Number.isFinite(Number(codeArgs.ttlMs)) ? Number(codeArgs.ttlMs) : undefined,
          });
        } else if (tbAction === 'release_lease') {
          tbRes = codingManager.releaseTeamLease({
            workspaceId: wsId,
            leaseId: String(codeArgs.leaseId || '').trim(),
            owner: actorName,
            path: String(codeArgs.path || '').trim(),
            symbol: String(codeArgs.symbol || '').trim(),
          });
        } else {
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
      const didMutateWorktree =
        !invalidInspectError &&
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
        } catch (cacheErr: unknown) {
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
          if (postRes?.results?.length) {
            const formattedPaths = Array.isArray(postRes.formattedPaths) ? postRes.formattedPaths : [];
            exec.toolResult = {
              ...(exec.toolResult && typeof exec.toolResult === 'object' ? exec.toolResult : {}),
              postHookResults: postRes.results,
              ...(formattedPaths.length ? { formattedPaths, worktreeEpoch: postRes.worktreeEpoch } : {}),
              ...(postRes.blocked
                ? {
                    hookWarning:
                      String(postRes.blockingFeedback || '').trim() ||
                      `PostToolUse hook reported failure (${postRes.results
                        .filter((r: any) => !r?.ok)
                        .map((r: any) => r?.summary || r?.hookId)
                        .join('; ')})`,
                  }
                : {}),
            };
          }
        } catch (err) {
          console.warn('[chat-loop] coding tool post-processing failed:', err instanceof Error ? err.message : String(err));
        }
      }
      }
    } else if (fc.name === 'ptc_exec') {
      const ptcArgs = fc.args && typeof fc.args === 'object' ? fc.args : {};
      const ptcOut: any = await executeIptcProgram({
        code: typeof ptcArgs.code === 'string' ? ptcArgs.code : '',
        state: toolCtx.ptcState || {},
        resetState: Boolean(ptcArgs.resetState),
        initialVars: ptcArgs.initialVars && typeof ptcArgs.initialVars === 'object' ? ptcArgs.initialVars : {},
        timeoutMs: ptcArgs.timeoutMs,
        mcpLookup,
        allowedConnectors: toolCtx.allowedConnectors || [],
        progentPolicy: toolCtx.progentPolicy || null,
        ifcState: toolCtx.ifcState || null,
        racState: toolCtx.racState || null,
        sessionId: String(toolCtx?.threadId || ''),
        runId: String(toolCtx?.runId || ''),
        workspaceId: wsId,
        round: Number(toolCtx?.currentRound || 0),
        defaultCodingSessionId: String(
          toolCtx?.codingSessionId ||
            (isCodeDomainPack(toolCtx?.activePack)
              ? deps.getCodingManager?.()?.listSessions?.(wsId)?.[0]?.sessionId
              : '') ||
            ''
        )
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
          const subOut: any = await runExpressSingleToolCall({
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
      if (ptcOut.racState) {
        toolCtx.racState = ptcOut.racState;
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
    } else {
      exec = await executeServerKbTool(fc.name, fc.args, toolCtx);
    }

    if (
      toolCtx &&
      !exec?.toolResult?.error &&
      !exec?.toolResult?.denied &&
      !exec?.toolResult?.varHandle &&
      fc.name !== 'read_run_artifact' &&
      fc.name !== 'declassify_run_artifact'
    ) {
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

    racCommitExecuted(
      !exec?.toolResult?.error && !exec?.toolResult?.denied && exec?.toolResult?.ok !== false,
      effectiveArgs,
      {
        singleCallGrant: Boolean(forceMcpDecision?.approved && !forceMcpDecision?.racReanchor),
        tainted: Boolean(exec?.toolResult?.varHandle),
      }
    );

    if (isMutatingTool) {
      await recordCommittedSideEffectIfNeeded(exec?.toolResult);
    } else if (
      specCache &&
      cachePolicy.cacheable &&
      !hasCapHandleInArgs &&
      exec &&
      !exec?.takeoverPaused &&
      !exec?.toolResult?.error &&
      !exec?.toolResult?.denied &&
      !exec?.toolResult?.authExpired
    ) {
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
      addedCiteKeys: (exec?.addedSources || []).map((s: any) => s.citeKey),
      ...(exec?.outputPreview ? { outputPreview: exec.outputPreview } : {}),
      ...(exec?.diffPreview ? { diffPreview: exec.diffPreview } : {}),
      ...(exec?.toolResult?.session?.sessionId ? { codingSessionId: exec.toolResult.session.sessionId } : {}),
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

  async function runExpressManagedLoop({
    keys,
    params = null,
    pausedState = null,
    decision = null,
    workspaceTokens = {},
    callbacks = {},
    isAborted = () => false,
    registerController = () => {},
  }: {
    keys: string[];
    params?: any;
    pausedState?: any;
    decision?: any;
    workspaceTokens?: Record<string, any>;
    callbacks?: any;
    isAborted?: () => boolean;
    registerController?: (ctrl: AbortController | null) => void;
  }) {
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
    const roleFallbackModels =
      Array.isArray(src.roleFallbackModels) && src.roleFallbackModels.length
        ? src.roleFallbackModels
        : Array.isArray(src.fallbackModels) && src.fallbackModels.length
          ? src.fallbackModels
          : buildRoleFallbackModels(primaryModel, threadRole);
    const hydratedInitial = src.ropeRootHash && !Array.isArray(src.contents) ? hydrateCheckpointLoopContents(src) : null;
    const initialContents =
      hydratedInitial && hydratedInitial.messages.length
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
    const chargeCompactionQuotaOnce = ({ creditKey, model }: any) => {
      try {
        (wsCtx?.recordQuotaUsage || localEdge?.recordQuotaUsage)?.({
          kind: src.isAutonomous ? 'autonomous' : 'interactive',
          model: model || requestedPrimaryModel,
          routineId: src.routineId || '',
          role: threadRole,
          creditKey,
        });
      } catch (err) {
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
    } catch (err) {
      console.warn('[chat-loop] run telemetry record failed:', err instanceof Error ? err.message : String(err));
    }

    const lastUserMsg = Array.isArray(initialContents)
      ? [...initialContents].reverse().find((c: any) => c?.role === 'user')
      : null;
    const userIntentText = Array.isArray(lastUserMsg?.parts)
      ? lastUserMsg.parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join(' ').slice(0, 1000)
      : '';
    const routingCfg = wsMcpRegistry.getRoutingConfig();
    const routingCtx =
      threadRole === 'side'
        ? { queryVector: null, toolVectors: null, transitionEdges: [] }
        : await wsMcpRegistry.getRoutingContextAsync({ query: userIntentText, role: threadRole }).catch(() => ({
            queryVector: null,
            toolVectors: null,
            transitionEdges: [],
          }));
    const rawMcpBundle = buildMcpGeminiToolDeclarations(
      src.enabledMcpConnectors || wsMcpRegistry.listEnabledForRole(threadRole),
      threadRole,
      undefined,
      {
        routingConfig: routingCfg,
        userIntentText,
        queryVector: routingCtx.queryVector,
        toolVectors: routingCtx.toolVectors,
        transitionEdges: routingCtx.transitionEdges,
        includeDiscoveryMetaTool: routingCfg.discoverMetaTool !== false,
      }
    );
    const activePack =
      src.activePack || wsCtx?.getActiveDomainPack?.(src.domainPackId || '') || deps.resolveActiveDomainPack(src.domainPackId || '');
    const isCodePackForRun = isCodeDomainPack(activePack);
    const scopedTools = filterToolDeclarationsByScope({
      allowedConnectors: src.allowedConnectors || [],
      isCodePack: isCodePackForRun,
      kbDeclarations: getKbToolDeclarations(),
      workspaceDeclarations: getWorkspaceToolDeclarations({ slotDefs: activePack.workspaceSlots }),
      webDeclarations: getWebRunnerToolDeclarations(),
      sandboxDeclarations: getSandboxToolDeclarations({ includeVmTools: true }),
      codingDeclarations: isCodePackForRun ? getCodingToolDeclarations() : [],
      mcpBundle: rawMcpBundle,
    });
    const mcpBundle = scopedTools.mcpBundle;
    const usedMcpTools: string[] = [];
    let lastUsedMcpTool = '';
    const toolsEnabled = src.toolsEnabled !== false;
    const planModeActive = isCodePackForRun && Boolean(src.planMode);
    const runtimeDefaultsForRun = getStudyRuntimeFeatureDefaults(activePack);
    const enableIptcForRun = src.enableIptc ?? runtimeDefaultsForRun.enableIptc;
    const enableScsForRun = src.enableSharedContextStore ?? runtimeDefaultsForRun.enableSharedContextStore;
    const enableCheckpointElisionForRun =
      src.enableCheckpointElision ?? runtimeDefaultsForRun.enableCheckpointElision;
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
    const activeProgentPolicy = normalizeProgentPolicy(
      isResume && decision?.approved && decision?.progentPolicy
        ? decision.progentPolicy
        : src.progentPolicy ||
            hydratedInitial?.progentPolicy ||
            deriveInitialProgentPolicy({
              runId: resolvedRunId,
              userIntentText,
              allowedConnectors: src.allowedConnectors || [],
              enabledMcpConnectors: src.enabledMcpConnectors || [],
              onViolation: src.progentOnViolation || '',
            }),
      resolvedRunId
    );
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
    if (userIntentText && !(hydratedRacState.decisionGraph?.nodes || []).some((n: any) => n.kind === 'user_intent')) {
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
    const toolCtx: any = {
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
      jobId: String(src.jobId || ''),
      runId: resolvedRunId,
      threadId: String(src.threadId || ''),
      codingSessionId: String(src.codingSessionId || '').trim().slice(0, 64),
      planMode: planModeActive,
      dispatchClientTool:
        connectedBrowserClientWs.size > 0
          ? (approval: any, timeoutMs?: number) => deps.dispatchBrowserClientToolOverWs(approval, timeoutMs, wsId)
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
      speculativeCache:
        src.enableSpeculativeCache === true
          ? deps.getSpeculativeCacheForWorkspace?.(wsId) || createSpeculativeToolCache({ maxEntries: 160 })
          : null,
      geminiKeys: keys,
      currentRound: startRound,
      get abortSignal() {
        return activeAbortCtrl?.signal;
      },
      citedSources: initialSources.map((s: any) => ({ ...s })),
      embedClauses: (clauses: string[]) => deps.embedClausesServer(clauses),
      filterCandidates: (payload: any) =>
        deps.filterCandidatesServer({
          ...payload,
          isAborted: () => Boolean(isAborted() || activeAbortCtrl?.signal?.aborted),
        }),
    };

    let lastMeta: any = {
      model: primaryModel,
      fallbackFrom: primaryModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
      thinkingLevel: resolveThinkingLevelForModel(requestedLevel, primaryModel),
      requestedThinkingLevel: requestedLevel,
    };
    let latestCompactionSummary = initialCompactionSummary;
    let latestCompactionState: AppendOnlyCompactionState | Record<string, unknown> | null =
      src.compactionState || hydratedInitial?.compactionState || null;
    let latestCacheMetrics: AppendOnlyCacheMetrics | null = null;
    let latestRecapGraph = src.recapGraph || hydratedInitial?.recapGraph || null;
    let latestFocusState = src.focusState || hydratedInitial?.focusState || null;
    let latestDtocState = toolCtx.dtocState;
    let latestContextIndex = normalizeContextPilotIndex(src.contextIndex || hydratedInitial?.contextIndex || null);
    let latestSelfHealingState = src.selfHealingState || hydratedInitial?.selfHealingState
      ? normalizeSelfHealingState(src.selfHealingState || hydratedInitial?.selfHealingState)
      : null;
    const compactionMode = String(
      src.compactionMode || (isCodePackForRun ? 'append_only_watermark' : 'recap_hybrid')
    );
    let pausedResult: any = null;

    const invokeWithClientFallback = async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, fn }: any) => {
      const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevel as keyof typeof THINKING_LEVEL_MAP] || ThinkingLevel.HIGH;
      let firstChunkTimeoutMs: number;
      if (!hasMoreModels) {
        firstChunkTimeoutMs = effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : 38000;
      } else if (!step.isFallbackModel) {
        const basePrimaryMs =
          effectiveLevel === 'XHIGH' ? 70000 : effectiveLevel === 'HIGH' ? 55000 : effectiveLevel === 'LOW' ? 24000 : 35000;
        firstChunkTimeoutMs = primaryTimeoutCount > 0 ? Math.min(basePrimaryMs, 20000) : basePrimaryMs;
      } else {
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
          return await raceWithAbort(
            fn(primaryAi, effectiveThinkingLevel, ctrl.signal, bumpTimer),
            ctrl.signal,
            `Gemini (${step.model}) aborted or timed out`
          );
        } catch (primaryErr) {
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            !isAborted() &&
            !timedOut &&
            isVertexExpressKey(step.apiKey) &&
            [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          try {
            return await raceWithAbort(
              fn(vertexAi, effectiveThinkingLevel, ctrl.signal, bumpTimer),
              ctrl.signal,
              `Gemini (${step.model}) Vertex aborted or timed out`
            );
          } catch (vertexErr) {
            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
          }
        }
      } catch (err) {
        if (timedOut) {
          throw Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), {
            name: 'TimeoutError',
            status: 504,
          });
        }
        throw err;
      } finally {
        clearTimeout(attemptTimer);
        activeAbortCtrl = null;
        registerController(null);
      }
    };

    const inferLegoTier = (mName: string) => {
      const low = String(mName || '').toLowerCase();
      if (low.includes('hydrogen') || low.includes('pro') || low.includes('opus')) return 'frontier';
      if (low.includes('lite') || low.includes('mini') || low.includes('haiku')) return 'flash_lite';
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
    let latestLegoRouting: {
      model: string;
      tier: string;
      stepRole: string;
      decisionReason: string;
      hardnessScore?: number | null;
    } = {
      model: primaryModel,
      tier: inferLegoTier(primaryModel),
      stepRole: 'general_reasoning',
      decisionReason: 'primary',
      hardnessScore: null,
    };
    const deriveLegoTestOutcome = (tName: string, tArgs: any, tRes: any) => {
      if (!tRes || typeof tRes !== 'object') return null;
      if (tName === 'code_verify_patch') {
        const diagPassed =
          tRes?.deterministic?.diagnostics?.passed ?? tRes?.deterministic?.diagnostics?.ok ?? null;
        const secPassed = tRes?.deterministic?.security?.passed ?? null;
        const testsPassed = tRes?.deterministic?.tests?.passed ?? tRes?.deterministic?.tests?.ok;
        const passed =
          typeof tRes?.passed === 'boolean'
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
    if (isCodePackForRun && codingMgrForSubagents) {
      toolCtx.subagentDepth = Number(src.subagentDepth || 0);
      toolCtx.agentName = String(src.agentName || '').trim().slice(0, 64);
      toolCtx.userIntentText = userIntentText;
      toolCtx.runBlindVerifier = async ({ prompt }: { role?: string; prompt?: string } = {}) => {
        if (!prompt) return '';
        const out = await summarizeExpressLoopHistory({ prompt, keys, isAborted });
        return typeof out === 'string' ? out : String((out as any)?.text || (out as any)?.summary || '');
      };
      toolCtx.runUltracodeJudge = async ({ prompt }: { prompt?: string } = {}) => {
        if (!prompt) return '';
        const out = await summarizeExpressLoopHistory({ prompt, keys, isAborted });
        return typeof out === 'string' ? out : String((out as any)?.text || (out as any)?.summary || '');
      };
      toolCtx.runUltracodeCandidate = async ({
        spec,
        candidateSession,
        baseCommit,
        pdrPrompt,
      }: {
        spec: any;
        candidateSession: any;
        workspaceId?: string;
        parentSessionId?: string;
        baseCommit?: string;
        pdrPrompt?: string;
      }) => {
        const candSid = String(candidateSession?.sessionId || '').trim();
        if (!candSid) return { ok: false, error: 'Missing candidate sessionId.' };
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
        const candToolDecls = toolDecls.filter((d: any) => candAllowedSet.has(String(d?.name || '')));
        const candToolCtx: any = {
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
          fallbackModels: roleFallbackModels.filter((m: string) => m !== primaryModel),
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
          maxRounds: 10,
          runId: toolCtx.runId,
          workspaceId: wsId,
          thunkPool: wsThunkPool,
          onQuotaCharge: chargeCompactionQuotaOnce,
          summarizeHistory: ({ prompt, models }: any) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
          isAborted,
          sleepFn: sleepWithAbort,
          generateRound: async ({
            step,
            hasMoreModels,
            primaryTimeoutCount,
            effectiveLevel,
            contents: activeContents,
            systemInstruction: sysInst,
            toolDeclarations: decls,
          }: any) =>
            invokeWithClientFallback({
              step,
              hasMoreModels,
              primaryTimeoutCount,
              effectiveLevel,
              fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
                const text =
                  extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
                return {
                  functionCalls: extracted.functionCalls,
                  text,
                  content: extracted.content,
                  usageMetadata: response?.usageMetadata || null,
                };
              },
            }),
          streamFinalAnswer: async ({
            step,
            hasMoreModels,
            primaryTimeoutCount,
            effectiveLevel,
            contents: activeContents,
            systemInstruction: sysInst,
          }: any) =>
            invokeWithClientFallback({
              step,
              hasMoreModels,
              primaryTimeoutCount,
              effectiveLevel,
              fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
                  if (isAborted()) break;
                  bumpTimer();
                  const text = chunk?.text;
                  if (text) full += text;
                }
                candFinalText = full;
                return full;
              },
            }),
          executeCallBatch: async ({ calls, round: curRound }: any) => {
            candToolCtx.currentRound = curRound;
            const responseParts: any[] = [];
            for (let i = 0; i < calls.length; i++) {
              if (isAborted()) break;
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
              const singleOut: any = await runExpressSingleToolCall({
                fc,
                mcpLookup: mcpBundle.toolLookup,
                toolCtx: candToolCtx,
                callbacks: {
                  onToolEvent: (ev: any) =>
                    callbacks.onToolEvent?.({
                      ...ev,
                      layerLabel: `Ultracode(${spec?.candidateId || 'cand'}) · ${ev.layerLabel || ev.name}`,
                    }),
                },
                stepSeq: Math.max(0, Number(curRound || 0) * 1000 + i),
              });
              if (singleOut?.responsePart) {
                responseParts.push(singleOut.responsePart);
              } else {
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
      toolCtx.spawnSubagent = async (subArgs: any = {}) => {
        const curDepth = Number(toolCtx.subagentDepth || 0);
        if (curDepth >= 2) {
          return {
            ok: false,
            status: 400,
            error: 'Maximum subagent nesting depth (2) reached.',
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

        const parentAvailNames = toolDecls.map((d: any) => String(d?.name || '')).filter(Boolean);
        const requestedName = String(subArgs.name || '').trim();
        let def: any = null;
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
        } else {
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

        const effectiveToolNames = resolveSubagentToolAllowlist(def, parentAvailNames, { allowHitlTools: false }).filter(
          (name: string) => !(curDepth + 1 >= 2 && name === 'code_spawn_subagent')
        );
        const allowedToolSet = new Set(effectiveToolNames);
        const childToolDecls = toolDecls.filter((d: any) => allowedToolSet.has(String(d?.name || '')));

        const tier = resolveSubagentModelTier(subArgs.model || def.model || def.modelTier);
        const childPrimaryModel = pickSubagentModelForTier(tier, primaryModel, roleFallbackModels);
        const childMaxRounds = Math.max(1, Math.min(20, Math.floor(Number(subArgs.maxRounds) || Number(def.maxRounds) || 8)));
        const isolation =
          subArgs.isolation === 'worktree' || subArgs.isolation === 'shared'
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

        const childChangedSet = new Set<string>();
        const childChecksRun: string[] = [];
        let childVerificationPassed = true;
        let childVerificationRan = false;
        let childRoundsUsed = 0;
        let childFinalText = '';

        const childToolCtx: any = {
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
          } catch (err) {
            console.warn('[chat-loop] SubagentStart hook execution failed:', err instanceof Error ? err.message : String(err));
          }
        }

        try {
          const childLoopRes = await runManagedToolLoop({
            keys,
            primaryModel: childPrimaryModel,
            fallbackModels: roleFallbackModels.filter((m: string) => m !== childPrimaryModel),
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
            runId: toolCtx.runId,
            workspaceId: wsId,
            thunkPool: wsThunkPool,
            onQuotaCharge: chargeCompactionQuotaOnce,
            beforeCompact: typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
              ? async ({ stage, round, turnCount }: any) => {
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
                  } catch (err) {
                    console.warn('[chat-loop] subagent PreCompact hook failed:', err instanceof Error ? err.message : String(err));
                  }
                  return { blocked: false };
                }
              : null,
            summarizeHistory: ({ prompt, models }: any) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
            isAborted,
            sleepFn: sleepWithAbort,
            generateRound: async ({
              step,
              hasMoreModels,
              primaryTimeoutCount,
              effectiveLevel,
              contents: activeContents,
              systemInstruction: sysInst,
              toolDeclarations: decls,
            }: any) => {
              childRoundsUsed += 1;
              return invokeWithClientFallback({
                step,
                hasMoreModels,
                primaryTimeoutCount,
                effectiveLevel,
                fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
                  const text =
                    extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
                  return {
                    functionCalls: extracted.functionCalls,
                    text,
                    content: extracted.content,
                    usageMetadata: response?.usageMetadata || null,
                  };
                },
              });
            },
            streamFinalAnswer: async ({
              step,
              hasMoreModels,
              primaryTimeoutCount,
              effectiveLevel,
              contents: activeContents,
              systemInstruction: sysInst,
            }: any) =>
              invokeWithClientFallback({
                step,
                hasMoreModels,
                primaryTimeoutCount,
                effectiveLevel,
                fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
                    if (isAborted()) break;
                    bumpTimer();
                    const text = chunk?.text;
                    if (text) full += text;
                  }
                  childFinalText = full;
                  return full;
                },
              }),
            executeCallBatch: async ({ calls, round: curRound }: any) => {
              childToolCtx.currentRound = curRound;
              const responseParts: any[] = [];
              for (let i = 0; i < calls.length; i++) {
                if (isAborted()) break;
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
                const singleOut: any = await runExpressSingleToolCall({
                  fc,
                  mcpLookup: mcpBundle.toolLookup,
                  toolCtx: childToolCtx,
                  callbacks: {
                    onToolEvent: (ev: any) =>
                      callbacks.onToolEvent?.({
                        ...ev,
                        layerLabel: `Subagent(${safeSlug}) · ${ev.layerLabel || ev.name}`,
                      }),
                  },
                  stepSeq: Math.max(0, Number(curRound || 0) * 1000 + i),
                });
                const resObj = singleOut?.responsePart?.functionResponse?.response?.result;
                const resolvedSubInspect =
                  fc.name === 'code_inspect' ? resolveCodeInspectDispatch(fc.args || {}) : null;
                const effSubTool = resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetToolName : fc.name;
                const effSubArgs: Record<string, unknown> =
                  resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetArgs : (fc.args || {});
                if (
                  resObj?.ok &&
                  (effSubTool === 'code_write_file' || effSubTool === 'code_edit_file' || effSubTool === 'code_rollback') &&
                  resObj.path
                ) {
                  childChangedSet.add(String(resObj.path));
                }
                if (effSubTool === 'code_apply_patch' && resObj?.ok && Array.isArray(resObj.appliedFiles)) {
                  for (const af of resObj.appliedFiles) {
                    if (af?.path) childChangedSet.add(String(af.path));
                  }
                }
                if (effSubTool === 'code_diagnostics') {
                  childVerificationRan = true;
                  childChecksRun.push('code_diagnostics');
                  if (!resObj?.ok || Number(resObj?.errorCount || 0) > 0) childVerificationPassed = false;
                } else if (effSubTool === 'code_exec') {
                  childVerificationRan = true;
                  const cmdLabel = [effSubArgs.command, ...(Array.isArray(effSubArgs.args) ? effSubArgs.args.slice(0, 2) : [])]
                    .filter(Boolean)
                    .join(' ');
                  if (cmdLabel) childChecksRun.push(cmdLabel);
                  if (!resObj?.ok) childVerificationPassed = false;
                }
                if (singleOut?.responsePart) {
                  responseParts.push(singleOut.responsePart);
                } else {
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
                  if (df?.path) childChangedSet.add(String(df.path));
                }
              }
            } catch (err) {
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
              summary:
                parsedJson?.verification?.summary ||
                (childVerificationRan
                  ? `${childChecksRun.length} check(s) ${childVerificationPassed ? 'passed' : 'failed'}`
                  : 'No verification checks executed'),
              checksRun: Array.isArray(parsedJson?.verification?.checksRun) && parsedJson.verification.checksRun.length
                ? parsedJson.verification.checksRun
                : childChecksRun,
            },
            confidence: parsedJson?.confidence,
          });

          let subagentStopHooks: any = null;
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
            } catch (err) {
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
        } catch (err: any) {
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
        } finally {
          if (acquiredLeaseId) {
            try {
              codingMgrForSubagents.releaseTeamLease?.({
                workspaceId: wsId,
                leaseId: acquiredLeaseId,
                owner: actorOwner,
              });
            } catch (err) {
              console.warn('[chat-loop] workspace lease release failed:', err instanceof Error ? err.message : String(err));
            }
          }
        }
      };
    }

    if (
      !isResume &&
      !src.isAutonomous &&
      !src.pendingCall &&
      src.sleepComputeMatch?.canDirectServe &&
      src.allowSleepDirectServe &&
      src.sleepComputeMatch?.bestFollowupDraft?.draftAnswer
    ) {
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
      if (evpiApplied.topicScope) toolCtx.topicScope = evpiApplied.topicScope;
      if (evpiApplied.applied && Array.isArray(initialContents) && initialContents.length > 0) {
        const lastUserIdx = [...initialContents].reverse().findIndex((c: any) => c?.role === 'user');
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

    if (
      !isResume &&
      !src.isAutonomous &&
      !src.isBackground &&
      !src.pendingCall &&
      !src.clarificationResolved &&
      threadRole !== 'side' &&
      toolsEnabled
    ) {
      const priorMsgs = Array.isArray(initialContents) ? initialContents.slice(0, -1) : [];
      const prevAssistant = [...priorMsgs].reverse().find((m: any) => m?.role === 'model');
      const prevAssistantText = Array.isArray(prevAssistant?.parts)
        ? prevAssistant.parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join(' ').trim()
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
        runId: toolCtx.runId,
        workspaceId: wsId,
        thunkPool: wsThunkPool,
        onQuotaCharge: chargeCompactionQuotaOnce,
        saveArtifact: toolCtx.runId ? (art: any) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
        summarizeHistory: ({ prompt, models }: any) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
        isAborted,
        sleepFn: sleepWithAbort,
        generateRound: async () => ({ functionCalls: [], text: '' }),
        streamFinalAnswer: async ({
          step,
          hasMoreModels,
          primaryTimeoutCount,
          effectiveLevel,
          contents: activeContents,
          systemInstruction: sysInst,
          onChunk,
        }: any) =>
          invokeWithClientFallback({
            step,
            hasMoreModels,
            primaryTimeoutCount,
            effectiveLevel,
            fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
                if (isAborted()) break;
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
        onMeta: (m: any) => {
          lastMeta = m;
          callbacks.onMeta?.(m);
        },
        onChunk: callbacks.onChunk,
        onModelFallback: (info: any) => {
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
        onContextCompacted: (info: any) => {
          latestCompactionSummary = String(info.compactionSummary || '');
          if (info.recapGraph) latestRecapGraph = info.recapGraph;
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

    const baseLoopParams: any = {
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
      appendOnlyCompactFn:
        compactionMode.trim().toLowerCase() === 'append_only_watermark'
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
      recentCallSignatures: src.recentCallSignatures || [],
      runId: toolCtx.runId,
      workspaceId: wsId,
      thunkPool: wsThunkPool,
      onQuotaCharge: chargeCompactionQuotaOnce,
      pendingCall: src.pendingCall || null,
      remainingCalls: src.remainingCalls || [],
      completedResponseParts: src.completedResponseParts || [],
      forceDecision: isResume ? decision : null,
      enableFocusTools: src.enableFocusTools ?? getStudyRuntimeFeatureDefaults(activePack).enableFocusTools,
      enableSpeculativeCache:
        src.enableSpeculativeCache ?? getStudyRuntimeFeatureDefaults(activePack).enableSpeculativeToolCache,
      speculativeCache:
        (src.enableSpeculativeCache ?? getStudyRuntimeFeatureDefaults(activePack).enableSpeculativeToolCache)
          ? toolCtx.speculativeCache
          : null,
      manageSpeculativeCacheInBatch: false,
      planCache:
        (src.enablePlanCache ?? getStudyRuntimeFeatureDefaults(activePack).enablePlanCache)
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
      codingTurnRouter:
        isCodeDomainPack(activePack) && src.enableTurnRouting !== false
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
                routeTurn: ({ round, activeContents }: { round: number; activeContents?: GeminiContentLike[] }) => {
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
      onCodingTurnRouted: (info: {
        round?: number;
        fromModel?: string;
        toModel?: string;
        tier?: string;
        reason?: string;
      }) => {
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
      onModelEscalated: (info: any) => {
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
      resolveToolAccessLevel: (toolName: string) => {
        const entry = mcpBundle.toolLookup.get(toolName);
        if (entry) return entry.accessLevel === 'write' ? 'write' : 'read';
        if (
          isWorkspaceWriteTool(toolName) ||
          isWebInteractiveTool(toolName) ||
          isWebCredentialTool(toolName) ||
          CODING_WRITE_TOOL_NAMES.has(toolName) ||
          toolName === 'vm_write_file' ||
          toolName === 'vm_edit_file' ||
          toolName === 'vm_exec'
        ) {
          return 'write';
        }
        return 'read';
      },
      refreshDriftedToolSchema: async ({ toolName }: any = {}) => {
        const entry = mcpBundle.toolLookup.get(toolName);
        if (!entry?.connector?.id || entry.connector.builtIn) return null;
        try {
          const refreshedConn = await wsMcpRegistry.refreshConnector(entry.connector.id);
          if (refreshedConn && Array.isArray(refreshedConn.tools)) {
            const updatedBundle = buildMcpGeminiToolDeclarations([refreshedConn], threadRole, undefined, {
              routingConfig: routingCfg,
              userIntentText,
              includeDiscoveryMetaTool: false,
            });
            const refreshedEntry = updatedBundle?.toolLookup?.get(toolName);
            const refreshedDecl = (updatedBundle?.declarations || []).find((d: any) => d?.name === toolName);
            if (refreshedEntry) mcpBundle.toolLookup.set(toolName, refreshedEntry);
            if (refreshedDecl) {
              const idx = toolDecls.findIndex((d: any) => d?.name === toolName);
              if (idx >= 0) toolDecls[idx] = refreshedDecl;
              else toolDecls.push(refreshedDecl);
              return { schema: refreshedDecl.parameters || refreshedDecl, refreshed: true };
            }
          }
        } catch (err) {
          console.warn('[chat-loop] tool schema refresh failed:', err instanceof Error ? err.message : String(err));
        }
        return null;
      },
      onSelfHealingEvent: (evt: any) => {
        if (!evt) return;
        const st = String(evt.state || '');
        if (st === 'healed' || st === 'exhausted' || st === 'blocked') {
          const summaryMsg =
            st === 'healed'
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
      bindPlanSlots: ({ template, taskQuery: tq, topicScope: ts, keys: kList, cooldownTracker: tr, workerOffset: wOff }: any) =>
        bindPlanTemplateSlotsWithCascade({
          template,
          taskQuery: tq,
          topicScope: ts,
          keys: kList,
          cooldownTracker: tr,
          workerOffset: wOff,
          callGeminiJson: async ({ step, model, thinkingLevel, prompt, responseSchema }: any) =>
            invokeWithClientFallback({
              step,
              hasMoreModels: true,
              primaryTimeoutCount: 0,
              effectiveLevel: thinkingLevel,
              fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
      onPlanCacheHit: (hitInfo: any) => {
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
      onPlanTemplateExtracted: (extInfo: any) => {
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
      resolveWorkspaceStateEpoch: serverSandbox?.getWorkspaceStateEpoch
        ? ({ refresh }: any = {}) => serverSandbox.getWorkspaceStateEpoch(wsId, { refresh: refresh !== false })
        : null,
      onWorkspaceDeltaSync: serverSandbox?.snapshot
        ? async ({ round }: any = {}) => serverSandbox.snapshot(wsId, { reason: 'crab_overlapped_turn_sync', round })
        : null,
      saveArtifact: toolCtx.runId ? (art: any) => serverRunStore.saveArtifact({ ...art, runId: toolCtx.runId }) : null,
      beforeCompact:
        toolCtx.codingSessionId && typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
          ? async ({ stage, round, turnCount }: any) => {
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
              } catch (err) {
                console.warn('[chat-loop] PreCompact hook failed:', err instanceof Error ? err.message : String(err));
              }
              return { blocked: false };
            }
          : null,
      summarizeHistory: ({ prompt, models }: any) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
      isAborted,
      sleepFn: sleepWithAbort,
      generateRound: async ({
        step,
        hasMoreModels,
        primaryTimeoutCount,
        effectiveLevel,
        contents: activeContents,
        systemInstruction: sysInst,
        toolDeclarations: decls,
      }: any) => {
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
          } finally {
            activeAbortCtrl = null;
            registerController(null);
          }
        }
        return invokeWithClientFallback({
          step,
          hasMoreModels,
          primaryTimeoutCount,
          effectiveLevel,
          fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
            const text =
              extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
            return {
              functionCalls: extracted.functionCalls,
              text,
              content: extracted.content,
              usageMetadata: response?.usageMetadata || null,
            };
          },
        });
      },
      streamFinalAnswer: async ({
        step,
        hasMoreModels,
        primaryTimeoutCount,
        effectiveLevel,
        contents: activeContents,
        systemInstruction: sysInst,
        onChunk,
      }: any) => {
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
            if (text) onChunk?.(text);
            return text;
          } finally {
            activeAbortCtrl = null;
            registerController(null);
          }
        }
        return invokeWithClientFallback({
          step,
          hasMoreModels,
          primaryTimeoutCount,
          effectiveLevel,
          fn: async (client: any, thinkingLevelEnum: any, sig: AbortSignal, bumpTimer: () => void) => {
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
              if (isAborted()) break;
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
      executeCallBatch: async ({
        calls,
        round: curRound,
        isFirstResumed,
        completedResponseParts: compParts,
        forceDecision: batchDecision,
        activeContents: batchContents,
        compactionSummary: batchSummary,
        modelMeta,
        repeatDetector,
      }: any) => {
        toolCtx.currentRound = curRound;
        if (modelMeta) lastMeta = modelMeta;
        if (typeof batchSummary === 'string') latestCompactionSummary = batchSummary;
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

            if (
              fc.name !== 'read_run_artifact' &&
              fc.name !== 'restore_tool_output' &&
              fc.name !== 'declassify_run_artifact' &&
              fc.name !== 'narrow_run_policy' &&
              fc.name !== 'start_focus' &&
              fc.name !== 'complete_focus' &&
              fc.name !== 'checkpoint_focus' &&
              fc.name !== 'consolidate_phase' &&
              fc.name !== 'query_episodic_timeline' &&
              fc.name !== 'ptc_exec' &&
              !isToolAllowedByConnectors(fc.name, toolCtx.allowedConnectors, mcpBundle)
            ) {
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
              const narrowOut =
                runValid && serverRunStore?.narrowRunProgentPolicy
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
              if (
                toolCtx.runId &&
                serverEgressProxy?.narrowRunAllowedDomains &&
                Array.isArray(narrowOut.policy?.allowedDomains)
              ) {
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
              let timelineRes: any;
              if (!kgStore || typeof kgStore.queryEpisodicTimeline !== 'function') {
                timelineRes = { ok: false, error: 'Episodic knowledge graph store is not initialized.' };
              } else {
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
                fetchArtifactFn: (artId: string, opts: any) =>
                  serverRunStore?.getArtifactAsync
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
                if (ephText) sourceText = ephText;
                const artMetaRes = serverRunStore?.getArtifact?.(sourceArtifactId, {
                  runId: toolCtx.runId,
                  offsetChars: 0,
                  maxChars: 24_000,
                });
                if (artMetaRes?.ok) {
                  if (!sourceText && artMetaRes.content) sourceText = artMetaRes.content;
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

              let brokerDecl: any = null;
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
                } catch (err) {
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
              const existingNames = new Set(toolDecls.map((d: { name?: string }) => d?.name).filter(Boolean));
              const newlyActivated: any[] = [];
              for (const decl of disc.declarations) {
                if (!decl?.name || decl.name === MCP_DISCOVER_TOOL_NAME) continue;
                const lookupCandidate = disc.toolLookup.get(decl.name);
                const candidateBundle = { toolLookup: new Map([[decl.name, lookupCandidate]]) };
                if (!isToolAllowedByConnectors(decl.name, toolCtx.allowedConnectors, candidateBundle)) continue;
                if (lookupCandidate) mcpBundle.toolLookup.set(decl.name, lookupCandidate);
                if (!existingNames.has(decl.name)) {
                  existingNames.add(decl.name);
                  toolDecls.push(decl);
                }
                const meta = disc.activatedTools.find((a: any) => a.qualifiedName === decl.name);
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
              approvalObj: any,
              pendingCallMetaObj: any,
              remainingCallsArr: any[],
              eventCallId: string,
              eventFc: any,
              isCheckpoint: boolean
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
                  model: lastMeta.model,
                  thinkingLevel: lastMeta.thinkingLevel,
                  requestedLevel,
                  requestedPrimaryModel,
                  fallbackModels: roleFallbackModels,
                  threadRole,
                  topicScope: src.topicScope || '',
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
                  round: curRound,
                  maxRounds,
                },
              });
              pausedResult = { paused: true, pausedForApproval: true, approval: approvalObj };
              return pausedResult;
            };

            if (isFirstResumedCall) {
              const pendingCategory = rawEntry?.category || '';
              const firstOut: any = await runExpressSingleToolCall({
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
                  reverseCheckpointResolved: Boolean(
                    batchDecision.reverseCheckpointResolved || pendingCategory === 'mcp_reverse_checkpoint'
                  ),
                  formAction: batchDecision.formAction || (batchDecision.approved ? 'accept' : 'decline'),
                  formContent: batchDecision.formContent ?? null,
                  checkpointEnvelope:
                    rawEntry?.checkpointEnvelope || rawEntry?.pendingToolAction?.checkpointEnvelope || null,
                  pendingToolAction: rawEntry?.pendingToolAction || null,
                  previewReceipt:
                    batchDecision.previewReceipt || rawEntry?.pendingToolAction?.previewReceipt || null,
                  commitDigestSha256: String(batchDecision.commitDigestSha256 || ''),
                  confirmEditedArgs: Boolean(batchDecision.confirmEditedArgs),
                  sandboxResult: batchDecision.sandboxResult,
                },
              });
              if (firstOut?.reverseCheckpointNeeded || firstOut?.httpFallbackApprovalNeeded) {
                const remainingOnResume = calls.slice(callIdx + 1).map((c: any) => (c?.fc ? c.fc : c));
                const resumeCallId = String(rawEntry?.callId || fc.id || makeThreadUid('tc'));
                return await pauseMidCallForApproval(
                  firstOut.reverseCheckpointNeeded || firstOut.httpFallbackApprovalNeeded,
                  firstOut.pendingCallMeta,
                  remainingOnResume,
                  resumeCallId,
                  fc,
                  Boolean(firstOut?.reverseCheckpointNeeded)
                );
              }
              if (firstOut?.responsePart) responseParts.push(firstOut.responsePart);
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
                const execOut: any = await runExpressSingleToolCall({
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
                if (execOut?.responsePart) responseParts.push(execOut.responsePart);
                continue;
              }
            }

            const remaining = calls.slice(callIdx + 1).map((c: any) => (c?.fc ? c.fc : c));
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
                  round: curRound,
                  maxRounds,
                },
              });
              pausedResult = { paused: true, pausedForApproval: true, approval: approvalGate.approval };
              return pausedResult;
            }

            const callT0 = Date.now();
            const execOut: any = await runExpressSingleToolCall({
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
              return await pauseMidCallForApproval(
                execOut.reverseCheckpointNeeded || execOut.httpFallbackApprovalNeeded,
                execOut.pendingCallMeta,
                remaining,
                callId,
                fc,
                Boolean(execOut?.reverseCheckpointNeeded)
              );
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
        } finally {
          activeAbortCtrl = null;
          registerController(null);
        }
      },
      onMeta: (m: any) => {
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
      onModelRouted: (info: any) => {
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
      onModelFallback: (info: any) => {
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
      onFocusConsolidated: (info: any) => {
        if (info?.focusState) latestFocusState = info.focusState;
        callbacks.onToolEvent?.({
          id: makeThreadUid('focus'),
          name: info?.toolName || 'checkpoint_focus',
          args: { phaseLabel: info?.knowledgeBlock?.phaseLabel || '' },
          status: 'done',
          summary: `Focus "${info?.knowledgeBlock?.phaseLabel || 'phase'}" consolidated (pruned ${Number(
            info?.prunedTurns || 0
          )} turns, saved ${Number(info?.savedBytes || 0)}B)`,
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
      onContextCompacted: (info: any) => {
        latestCompactionSummary = String(info.compactionSummary || '');
        if (info.compactionState && typeof info.compactionState === 'object') {
          latestCompactionState = info.compactionState;
        }
        if (info.cacheMetrics) {
          latestCacheMetrics = info.cacheMetrics;
        }
        if (info.recapGraph) latestRecapGraph = info.recapGraph;
        if (info.focusState) latestFocusState = info.focusState;
        if (info.dtocState) {
          latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = latestDtocState;
        }
        if (info.contextIndex) latestContextIndex = info.contextIndex;
        legoTrajectory.recordCompaction(info);
        callbacks.onContextCompacted?.(info);
        if (isValidAgentRunId(toolCtx.runId)) {
          const recapTag =
            info.stage === 'focus_phase'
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
      onRoundCheckpoint: (info: any) => {
        const meta = info.meta || lastMeta;
        latestCompactionSummary = String(info.compactionSummary || latestCompactionSummary);
        if (info.compactionState && typeof info.compactionState === 'object') {
          latestCompactionState = info.compactionState;
        }
        if (info.cacheMetrics) {
          latestCacheMetrics = info.cacheMetrics;
        }
        if (info.recapGraph) latestRecapGraph = info.recapGraph;
        if (info.focusState) latestFocusState = info.focusState;
        if (info.dtocState) {
          latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = latestDtocState;
        }
        if (info.contextIndex) latestContextIndex = info.contextIndex;
        if (info.selfHealingState) latestSelfHealingState = normalizeSelfHealingState(info.selfHealingState);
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
      onLoopGuardStop: ({ verdict, loopMsg }: any) => {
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
    const useLeanCodingLoop =
      isCodePackForRun &&
      !isResume &&
      !src.pendingCall &&
      String(src.codingLoopMode || '').trim().toLowerCase() === 'lean';

    const runLeanCodingLoopAdapter = async () => {
      const orderedEntries = deps.getOrderedKeyEntries(keys, workerOffset, wsCooldownTracker);
      const primaryKeyEntry = orderedEntries[0];
      if (!primaryKeyEntry) {
        throw new Error('No Gemini API keys configured');
      }
      const rawGeminiHistory: GeminiContentItem[] = initialContents.map((m: GeminiContentItem) => ({ ...m }));
      const leanMessages = rawGeminiHistory.map(m => ({
        role: (m?.role === 'model' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: Array.isArray(m?.parts)
          ? m.parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('')
          : '',
      }));
      const leanAbortCtrl = new AbortController();
      let leanModelUsed = primaryModel;
      let leanRoundCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> = [];
      let leanRoundResponseParts: Array<{
        functionResponse?: {
          id?: string;
          name?: string;
          response?: { result?: Record<string, unknown> };
        };
      }> = [];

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
          generate: async ({
            systemInstruction: sysInst,
            tools: decls,
            round,
            routing,
          }: {
            systemInstruction: string;
            tools: unknown[];
            round: number;
            routing?: CodingTurnRouteDecision;
          }) => {
            if (isAborted()) {
              leanAbortCtrl.abort(new Error('Aborted'));
              return { text: '', toolCalls: [], model: leanModelUsed };
            }
            const compacted = compactGeminiContentsAppendOnly(rawGeminiHistory, {
              state: latestCompactionState,
            });
            latestCompactionState = compacted.compactionState || latestCompactionState;
            if (compacted.cacheMetrics) latestCacheMetrics = compacted.cacheMetrics;
            if (compacted.compactionSummary) latestCompactionSummary = compacted.compactionSummary;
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
            const rawCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> = Array.isArray(
              gen?.functionCalls
            )
              ? gen.functionCalls
              : [];
            leanRoundCalls = rawCalls;
            leanRoundResponseParts = [];
            if (gen?.content) {
              rawGeminiHistory.push(gen.content);
            } else if (gen?.text || rawCalls.length > 0) {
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
          if (part) leanRoundResponseParts.push(part);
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
        codingLoopStopReason: leanRes.stopReason,
        codingRoutingSummary: leanRes.routingSummary || null,
      };
    };

    const loopRes = useLeanCodingLoop
      ? await runLeanCodingLoopAdapter()
      : await runManagedToolLoop(baseLoopParams);

    let stopHookOutcome: any = null;
    let activeLoopRes: any = loopRes;
    const MAX_STOP_HOOK_RETRIES = 2;
    let stopHookRetries = 0;
    while (
      !activeLoopRes.pausedForApproval &&
      !activeLoopRes.pausedForTakeover &&
      !pausedResult?.paused &&
      toolCtx.codingSessionId &&
      typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
    ) {
      try {
        stopHookOutcome = await codingMgrForSubagents.runLifecycleHooks({
          workspaceId: wsId,
          sessionId: String(toolCtx.codingSessionId || ''),
          event: 'Stop',
          toolName: 'agent_turn_stop',
          args: { completed: Boolean(activeLoopRes.completed), attempt: stopHookRetries + 1 },
          context: { stage: 'stop' },
        });
      } catch {
        break;
      }
      if (!stopHookOutcome?.blocked || !stopHookOutcome.blockingFeedback) break;
      if (isAborted() || stopHookRetries >= MAX_STOP_HOOK_RETRIES) {
        callbacks.onChunk?.(`\n\n> **Stop hook blocked completion:** ${stopHookOutcome.blockingFeedback}\n`);
        break;
      }
      stopHookRetries += 1;
      callbacks.onChunk?.(`\n\n> **Stop hook blocked completion (retry ${stopHookRetries}/${MAX_STOP_HOOK_RETRIES}):** ${stopHookOutcome.blockingFeedback}\n\n`);
      const retryStartRound = Math.max(0, Number(activeLoopRes.round ?? startRound) + 1);
      const retryMaxRounds = clampMaxRunSteps(Math.max(maxRounds, retryStartRound + 4));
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
    let legoTrajectorySummary: Record<string, unknown> | null = null;
    let finalDiffOut: {
      ok?: boolean;
      patch?: string;
      files?: Array<string | { path?: string }>;
      stats?: { additions?: number; deletions?: number };
    } | null = null;
    let criticReview: CriticReviewResult | null = null;
    const codingRoutingSummary = toolCtx.codingTurnRouter?.getSummary?.() || null;
    if (
      (isCodePackForRun || toolCtx.codingSessionId) &&
      !activeLoopRes.pausedForApproval &&
      !activeLoopRes.pausedForTakeover &&
      !pausedResult?.paused
    ) {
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
        if (
          src.enableDiffCritic !== false &&
          toolCtx.codingTurnRouter?.config &&
          finalDiffOut?.ok &&
          activeLoopRes.completed
        ) {
          const filesChanged = Array.isArray(finalDiffOut.files)
            ? finalDiffOut.files.map(f => String(typeof f === 'string' ? f : f?.path || '')).filter(Boolean)
            : [];
          const gate = evaluateFinalDiffCriticGate(
            {
              patch: String(finalDiffOut.patch || ''),
              filesChanged,
              additions: Number(finalDiffOut.stats?.additions || 0),
              deletions: Number(finalDiffOut.stats?.deletions || 0),
              hadFailures: Boolean(stopHookRetries > 0 || (codingRoutingSummary?.escalations || 0) > 0),
            },
            toolCtx.codingTurnRouter.config,
            resolvedMeta?.model || primaryModel
          );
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
                callbacks.onChunk?.(
                  `\n\n> **Independent diff critic (${gate.criticTarget.provider}:${gate.criticTarget.model} — ${parsed.verdict}):** ${parsed.summary}\n${parsed.findings.map(f => `> - ${f}`).join('\n')}\n`
                );
              }
            } catch (criticErr) {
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
          } else {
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
      } catch (err) {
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

  async function runServerChatCascade({
    keys,
    params,
    callbacks = {},
    isAborted = () => false,
    registerController = () => {},
  }: {
    keys: string[];
    params: any;
    callbacks?: any;
    isAborted?: () => boolean;
    registerController?: (ctrl: AbortController | null) => void;
  }) {
    return runExpressManagedLoop({
      keys,
      params,
      callbacks,
      isAborted,
      registerController,
    });
  }

  async function resumeServerChatAfterApproval({
    keys,
    pausedState,
    decision = {},
    workspaceTokens = {},
    callbacks = {},
    isAborted = () => false,
    registerController = () => {},
  }: {
    keys: string[];
    pausedState: any;
    decision?: any;
    workspaceTokens?: Record<string, any>;
    callbacks?: any;
    isAborted?: () => boolean;
    registerController?: (ctrl: AbortController | null) => void;
  }) {
    return runExpressManagedLoop({
      keys,
      pausedState,
      decision,
      workspaceTokens,
      callbacks,
      isAborted,
      registerController,
    });
  }

  function parseSynthesizeRequestParams(body: any = {}, extra: any = {}) {
    const promptText = String(body.promptText || '').trim().slice(0, 40000);
    if (!promptText) {
      return { error: 'promptText is required' };
    }

    const workspaceId = sanitizeTenantId(
      body.workspaceId || extra?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const requestedPrimaryModel = normalizeRoutableModelId(body.primaryModel || body.model, DEFAULT_PRIMARY_TEXT_MODEL);
    const requestedLevel = normalizeRoleThinkingLevel(body.thinkingLevel, 'HIGH', true);
    const roleFallbackModels = Array.isArray(body.fallbackModels)
      ? body.fallbackModels.map((m: any) => normalizeRoutableModelId(m, '')).filter(Boolean)
      : buildRoleFallbackModels(requestedPrimaryModel, 'coordinator');
    const preferArtifact = Boolean(body.preferArtifact);
    const enableTools = Boolean(body.enableTools);
    const filterEnabled = body.filterEnabled !== false;
    const initialSources = Array.isArray(body.sources) ? body.sources : [];
    const activePack = deps.resolveActiveDomainPack(body.domainPackId || extra?.domainPackId || '', workspaceId);
    const systemInstruction = buildSynthesizeSystemInstruction({
      activePack,
      preferArtifact,
      enableTools,
      instructions: body.instructions,
      projectMemory: body.projectMemory,
    });

    return {
      workspaceId,
      promptText,
      requestedPrimaryModel,
      requestedLevel,
      roleFallbackModels,
      enableTools,
      filterEnabled,
      initialSources,
      systemInstruction,
    };
  }

  async function runServerSynthesizeCascade({
    keys,
    params,
    callbacks = {},
    isAborted = () => false,
    registerController = () => {},
  }: {
    keys: string[];
    params: any;
    callbacks?: any;
    isAborted?: () => boolean;
    registerController?: (ctrl: AbortController | null) => void;
  }) {
    const localEdge = deps.getLocalEdge();
    const {
      workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
      promptText,
      requestedPrimaryModel,
      requestedLevel,
      roleFallbackModels,
      enableTools = false,
      filterEnabled = true,
      initialSources = [],
      systemInstruction,
    } = params;

    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const wsCtx = localEdge?.getWorkspaceContext?.(cleanWs) || null;
    const wsCooldownTracker = deps.getCooldownTrackerForWorkspace(cleanWs);
    const wsPilotRouter = deps.getPilotRouterForWorkspace(cleanWs);
    const wsCscrRouter = deps.getCscrRouterForWorkspace(cleanWs);
    try {
      (wsCtx?.recordQuotaUsage || localEdge?.recordQuotaUsage)?.({
        kind: 'interactive',
        model: requestedPrimaryModel,
        role: 'coordinator',
      });
    } catch (err) {
      console.warn('[chat-loop] interactive run telemetry failed:', err instanceof Error ? err.message : String(err));
    }

    const synthPlan = planProactiveModelCascade({
      keys,
      workerOffset: 0,
      preferredKeyIndex: wsCooldownTracker.getPreferredKeyIndex(),
      primaryModel: requestedPrimaryModel,
      fallbackModels: roleFallbackModels,
      skippedModels: wsCooldownTracker.getSkippedModels(),
      cooldownPairs: wsCooldownTracker.getCooldownPairs(),
      disabledKeys: wsCooldownTracker.getDisabledKeySet(keys),
      banditRouter: wsPilotRouter,
      cscrRouter: wsCscrRouter,
      enableStepRoleRouting: true,
      taskQuery: String(promptText || '').slice(0, 1000),
      isFinalSynthesis: true,
      promptChars: String(promptText || '').length + String(systemInstruction || '').length,
      threadRole: 'coordinator',
      quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
      quotaToday: deps.readQuotaTodaySnapshot(),
    } as any);
    const attempts = synthPlan.attempts;
    const requestDisabledKeys = new Set<number>();
    let primaryTimeoutCount = 0;
    let lastErr: any = null;
    let completed = false;
    let usedModel = requestedPrimaryModel;
    let usedThinkingLevel = resolveThinkingLevelForModel(requestedLevel, requestedPrimaryModel);

    for (let pos = 0; pos < attempts.length; pos++) {
      if (isAborted()) break;
      const step = attempts[pos];
      if (requestDisabledKeys.has(step.idx)) continue;
      if (step.delayMs > 0) {
        await sleepWithAbort(step.delayMs, isAborted);
        if (isAborted()) break;
      }
      const ai = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
      if (!ai) continue;

      const hasMoreModels = attempts
        .slice(pos + 1)
        .some((a: any) => a.model !== step.model && !requestDisabledKeys.has(a.idx));
      const effectiveLevelKey = resolveThinkingLevelForModel(requestedLevel, step.model) as keyof typeof THINKING_LEVEL_MAP;
      const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevelKey] || ThinkingLevel.HIGH;
      const firstChunkTimeoutMs = !hasMoreModels
        ? effectiveLevelKey === 'XHIGH'
          ? 70000
          : 50000
        : !step.isFallbackModel
          ? primaryTimeoutCount > 0
            ? 22000
            : 48000
          : 30000;
      const idleChunkTimeoutMs = 20000;

      const attemptController = new AbortController();
      registerController(attemptController);
      let timedOut = false;
      let attemptTimer = setTimeout(() => {
        timedOut = true;
        attemptController.abort(new Error(`Gemini synthesis timed out after ${Math.round(firstChunkTimeoutMs / 1000)}s`));
      }, firstChunkTimeoutMs);

      const bumpStreamTimer = () => {
        clearTimeout(attemptTimer);
        attemptTimer = setTimeout(() => {
          timedOut = true;
          attemptController.abort(new Error(`Gemini synthesis stalled after ${Math.round(idleChunkTimeoutMs / 1000)}s`));
        }, idleChunkTimeoutMs);
      };

      let sentAnyChunk = false;
      const runStreamWithClient = async (client: any) => {
        callbacks.onMeta?.({
          model: step.model,
          fallbackFrom: step.model !== requestedPrimaryModel ? requestedPrimaryModel : '',
          thinkingLevel: effectiveLevelKey,
          requestedThinkingLevel: requestedLevel,
        });

        const baseContents: any[] = [{ role: 'user', parts: [{ text: promptText }] }];
        if (!enableTools) {
          const stream = await client.models.generateContentStream({
            model: step.model,
            contents: baseContents,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
              abortSignal: attemptController.signal,
            },
          });
          for await (const chunk of iterateStreamWithAbort(stream, attemptController.signal)) {
            if (isAborted()) break;
            bumpStreamTimer();
            const text = chunk?.text;
            if (text) {
              sentAnyChunk = true;
              callbacks.onChunk?.(text);
            }
          }
          return;
        }

        const MAX_TOOL_ROUNDS = clampMaxRunSteps(params.maxRounds ?? 12);
        const toolDecls = getKbToolDeclarations();
        const toolCtx = {
          rootDir: ROOT_REAL,
          topicScope: '',
          defaultIntent: 'synth_verify',
          filterEnabled: filterEnabled !== false,
          abortSignal: attemptController.signal,
          citedSources: initialSources.map((s: any) => ({ ...s })),
          embedClauses: (clauses: string[]) => deps.embedClausesServer(clauses),
          filterCandidates: (payload: any) =>
            deps.filterCandidatesServer({
              ...payload,
              isAborted: () => Boolean(isAborted() || attemptController.signal.aborted),
            }),
        };
        const loopContents = baseContents;

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          if (isAborted()) break;
          const response: any = await raceWithAbort(
            client.models.generateContent({
              model: step.model,
              contents: loopContents,
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
                tools: [{ functionDeclarations: toolDecls }],
                abortSignal: attemptController.signal,
              },
            }),
            attemptController.signal,
            'Gemini synthesis request aborted or timed out'
          );
          bumpStreamTimer();

          const extracted = extractGeminiFunctionCalls(response);
          const calls = extracted.functionCalls;
          const answerText =
            extracted.text || (!calls.length && typeof response?.text === 'string' ? response.text : '');

          if (calls.length > 0 && round < MAX_TOOL_ROUNDS - 1) {
            if (extracted.content) {
              loopContents.push(extracted.content);
            }
            const responseParts: any[] = [];
            for (const fc of calls) {
              if (isAborted()) break;
              const callId = fc.id || makeThreadUid('tc');
              const layerHint = getKbToolLayerHint(fc.name);
              callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: 'running',
                layerLabel: layerHint,
                durationMs: 0,
                addedCiteKeys: [],
              });
              const exec = await executeServerKbTool(fc.name, fc.args, toolCtx);
              bumpStreamTimer();
              if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
                callbacks.onSourcesAppend?.(exec.addedSources);
              }
              callbacks.onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: exec.toolResult?.error ? 'error' : 'done',
                summary: exec.summary,
                layerLabel: exec.layerLabel || layerHint,
                durationMs: exec.durationMs || 0,
                addedCiteKeys: (exec.addedSources || []).map((s: any) => s.citeKey),
              });
              responseParts.push({
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: exec.toolResult },
                },
              });
            }
            loopContents.push({ role: 'user', parts: responseParts });
            continue;
          }

          if (answerText) {
            sentAnyChunk = true;
            callbacks.onChunk?.(answerText);
            return;
          }
          break;
        }

        if (!isAborted()) {
          const finalStream = await client.models.generateContentStream({
            model: step.model,
            contents: loopContents,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
              abortSignal: attemptController.signal,
            },
          });
          for await (const chunk of iterateStreamWithAbort(finalStream, attemptController.signal)) {
            if (isAborted()) break;
            bumpStreamTimer();
            const text = chunk?.text;
            if (text) {
              sentAnyChunk = true;
              callbacks.onChunk?.(text);
            }
          }
        }
      };

      const synthAttemptStartedMs = Date.now();
      try {
        try {
          await runStreamWithClient(ai);
        } catch (primaryErr) {
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            !isAborted() &&
            !sentAnyChunk &&
            !timedOut &&
            isVertexExpressKey(step.apiKey) &&
            [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await deps.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          try {
            await runStreamWithClient(vertexAi);
          } catch (vertexErr) {
            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
          }
        }
        clearTimeout(attemptTimer);
        wsCooldownTracker.clearKeyDisabled(step.idx);
        wsCooldownTracker.setPreferredKeyIndex(step.idx);
        const synthLatencyMs = Date.now() - synthAttemptStartedMs;
        wsPilotRouter.recordOutcome({
          model: step.model,
          keyIdx: step.idx,
          ok: true,
          latencyMs: synthLatencyMs,
          isFinalSynthesis: true,
          taskQuery: String(promptText || '').slice(0, 1000),
          quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
          quotaToday: deps.readQuotaTodaySnapshot(),
        });
        wsCscrRouter.recordContrastiveOutcome({
          model: step.model,
          zPrompt: synthPlan?.cscrDecision?.zPrompt || null,
          stepRole: synthPlan?.stepRole || 'aggregation_synthesis',
          ok: true,
          latencyMs: synthLatencyMs,
        });
        usedModel = step.model;
        usedThinkingLevel = effectiveLevelKey;
        completed = true;
        break;
      } catch (err: any) {
        clearTimeout(attemptTimer);
        const finalErr = timedOut
          ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), {
              name: 'TimeoutError',
              status: 504,
            })
          : err;
        lastErr = finalErr;
        wsPilotRouter.recordOutcome({
          model: step.model,
          keyIdx: step.idx,
          ok: false,
          err: finalErr,
          status: finalErr?.status,
          isFinalSynthesis: true,
          taskQuery: String(promptText || '').slice(0, 1000),
          quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
          quotaToday: deps.readQuotaTodaySnapshot(),
        });
        wsCscrRouter.recordContrastiveOutcome({
          model: step.model,
          zPrompt: synthPlan?.cscrDecision?.zPrompt || null,
          stepRole: synthPlan?.stepRole || 'aggregation_synthesis',
          ok: false,
          latencyMs: Date.now() - synthAttemptStartedMs,
        });
        if (isAborted() || sentAnyChunk) break;
        if (!step.isFallbackModel && timedOut) primaryTimeoutCount += 1;

        if (isModelUnavailableError(finalErr)) {
          const hasNonVertexSameModel = attempts
            .slice(pos + 1)
            .some(
              (a: any) =>
                a.model === step.model && !isVertexExpressKey(a.apiKey) && !requestDisabledKeys.has(a.idx)
            );
          if (!isVertexExpressKey(step.apiKey) || !hasNonVertexSameModel) {
            wsCooldownTracker.markModelUnavailable(step.model);
          }
        } else if (isKeyAuthOrDisabledError(finalErr)) {
          wsCooldownTracker.markKeyDisabled(step.idx);
          requestDisabledKeys.add(step.idx);
        } else if (step.isFallbackModel && isModelWideOverloadError(finalErr)) {
          wsCooldownTracker.markFallbackOverloaded(step.model);
        } else if (!isModelWideOverloadError(finalErr) && shouldRotateGeminiKey(finalErr)) {
          wsCooldownTracker.markPairCooldown(step.model, step.idx);
        }

        let nextPos = -1;
        if (!step.isFallbackModel && timedOut && primaryTimeoutCount >= 2 && hasMoreModels) {
          nextPos = attempts.findIndex(
            (a: any, idx: number) => idx > pos && a.model !== step.model && !requestDisabledKeys.has(a.idx)
          );
        }
        if (nextPos === -1) nextPos = findNextCascadeIndex(attempts, pos, finalErr, requestDisabledKeys);
        if (nextPos === -1) break;
        wsCooldownTracker.setPreferredKeyIndex(attempts[nextPos].idx);
        pos = nextPos - 1;
      } finally {
        clearTimeout(attemptTimer);
        registerController(null);
      }
    }

    return {
      completed,
      lastErr,
      meta: {
        model: usedModel,
        fallbackFrom: usedModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
        thinkingLevel: usedThinkingLevel,
        requestedThinkingLevel: requestedLevel,
      },
    };
  }

  return {
    parseChatRequestParams,
    summarizeExpressLoopHistory,
    runExpressManagedLoop,
    runServerChatCascade,
    runExpressSingleToolCall,
    resumeServerChatAfterApproval,
    parseSynthesizeRequestParams,
    runServerSynthesizeCascade,
  };
}
