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

import type { ChatLoopDeps } from './chat-loop-types.js';
import { createRunExpressSingleToolCall } from './chat-loop-tool-call.js';
import { createRunExpressManagedLoop } from './chat-loop-managed-loop.js';
export type { ChatLoopDeps } from './chat-loop-types.js';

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
      const codingFailureSignals = Array.isArray(activeCodingSessionObj?.recentFailures)
        ? activeCodingSessionObj.recentFailures
        : [];
      socraticFriction = evaluateSocraticProductiveFriction({
        queryText: latestUserText,
        topicScope,
        intentions: wsCtx?.getProspectiveIntentions?.() || getPackProspectiveIntentions(activePack),
        studyState: mergedStudy,
        codingSession: activeCodingSessionObj || null,
        codingFailureSignals,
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

    const repoRulesMeta = preparedCodingRun
      ? preparedCodingRun.repoRulesMeta
      : { files: [], totalChars: 0, totalTokensEst: 0, promptBlock: '', byScope: { user: 0, root: 0, subdir: 0 } };

    const systemInstruction = preparedCodingRun
      ? [
          preparedCodingRun.systemInstruction,
          socraticFriction.shouldInject && socraticFriction.promptDirective
            ? `### Socratic Productive Friction (arXiv:2506.13358)\n${socraticFriction.promptDirective}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n')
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

  const runExpressSingleToolCall = createRunExpressSingleToolCall({
    deps,
    finalizeMcpToolExecution,
    executeCacheableReadForPrefetch,
  });
  const runExpressManagedLoop = createRunExpressManagedLoop({
    deps,
    parseChatRequestParams,
    summarizeExpressLoopHistory,
    executeCacheableReadForPrefetch,
    runExpressSingleToolCall,
  });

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
