import {
  SLEEP_INF_DISMISSED_KEY,
  appState,
  DATA,
  DEFAULT_PROJECT_INST,
  HOME_BRIEF_EXPANDED_KEY,
  PROJECT_BG_MODE_KEY,
  PROJECT_VISUAL_ARTIFACTS_KEY,
  getActiveDomainPack,
  safeGet,
  safeSet,
  tutorThreadAbortMap,
} from "../core/state.js";
import { copyText, domEl, formatComposerToolsSummary, resolveSiteUrl, setBannerNotice, syncTutorSheetChrome } from "../core/helpers.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import { isStudyArtifactUri } from "../../research/mcp/mcp-protocol.js";
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  appendTurnPairToThread,
  buildChatTurnAttachmentEnvelope,
  buildConversationMessagesFromNodes,
  classifyChatAttachmentFile,
  deleteChatThreadFromList,
  formatAttachmentSize,
  getActiveThreadNodes,
  makeThreadUid,
  parseArtifactsFromResponse,
  parseSlashCommand,
} from "../../research/studio/project-core.js";
import type { StagedChatAttachment } from "../core/types.js";
import { getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { isCodeOnlySlashCommand, splitCodingShellCommand } from "../../research/workspace/coding-session.js";
import { buildDeterministicCompactionSummary, buildTurnCheckpointRecord, computeContextBreakdown, computeRewindPreview, createClearUndoBuffer, evaluateGoalExitCondition, parseGoalCommandArg, parseLoopIntervalMs, restoreClearedThread } from "../../research/workspace/repo-memory.js";
import { resolvePackManifestById } from "../../research/studio/packs-core.js";
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildLocalStudyStateSnapshot,
  normalizeAuditDecisionEntry,
  recordInterventionFeedback,
} from "../../research/agents/proactivity.js";
import { selectAmbientInnerThoughtCue } from "../../research/agents/sleep-time-compute.js";
import { getOrderedBrowserKeyEntries, loadBrowserKeyPool, searchProviderKeyHeaders } from "./keys.js";
import { handleApprovalResolvedEvent, switchMode } from "./navigation.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getAllWorkspaceArtifacts,
  getRunningThreadIdSet,
  getUnifiedEdgeEndpoints,
  loadCustomArtifacts,
  loadPinnedSourceIds,
  loadProjectInstructions,
  loadProjectMemory,
  loadProjectThreads,
  loadRoleRouting,
  replaceThreadInCache,
  renderTutorHashropeMeta,
  renderTutorRoutingPopover,
  resolveBackgroundJobEndpointBase,
  saveCustomArtifacts,
  saveProjectInstructions,
  saveProjectMemory,
  saveProjectThreads,
} from "./tutor-storage.js";
import { renderMorningBriefCard } from "./google-workspace.js";
import { openAuthWorkspaceModal, openBrowserTakeoverModal } from "./takeover-nodes.js";
import {
  getClientFocusState,
  loadLocalProactiveAudit,
  loadLocalProactiveCalibration,
  loadRecentPracticedTopicsMap,
  markTopicPracticedNow,
  renderHomePriorityDeck,
  saveLocalProactiveAudit,
  saveLocalProactiveCalibration,
  scheduleBoundaryProactiveCheck,
  syncProactiveFeedbackToEdge,
} from "./tasks.js";
import type { NormalizedApprovalDescriptor } from "./tool-approval-ui.js";
import {
  buildEmbeddedIdePromptContext,
  getEffectiveAutonomousProfile,
  getTutorThreadsState,
  initCodingWorkbenchBindings,
  renderArtifactWorkspace,
  renderTutorAlertsUi,
  renderTutorBatchProgressBar,
  renderTutorConversation,
  renderTutorLibraryHub,
  renderTutorRemindPopover,
  renderTutorSharePopover,
  renderTutorSidebar,
  renderTutorSplitPane,
  setAutonomousMode,
  setCodingSubTab,
  syncCodingWorkbench,
} from "./tutor-coding.js";
import { tcBridge } from "./tutor-chat/bridge.js";
import {
  callBrowserGeminiGenerate,
  ingestModelOutputs,
  loadDismissedSleepInferenceIds,
  markSleepInferenceHandled,
  mergeSleepFollowupDrafts,
  mergeSleepInferences,
  refreshSleepFollowupDrafts,
  renderAmbientInnerThoughtBar,
  scheduleSleepFollowupRefresh,
  streamBrowserGeminiChat,
  executeBrowserKbTool,
} from "./tutor-chat/ambient-gemini.js";
import { applyToolApprovalToThread, consumeChatSseStream } from "./tutor-chat/sse-stream.js";
import {
  formatBackgroundJobStatusText,
  formatStreamFailureMessage,
  isSseContentType,
  shouldFallbackToBrowserKeys,
} from "./tutor-chat/sse-error.js";
import {
  refreshHooksView,
  refreshSkillsAndPluginsView,
  refreshTeamStateView,
  renderContextInspector,
  runHooksTestView,
  runPluginEvalView,
  runSkillDoctorView,
  setCodeIntelPopoverOpen,
  setCodeIntelTab,
  setContextPopoverOpen,
  setExtPopoverOpen,
  setExtTab,
  setRewindPopoverOpen,
  updateContextBudgetBadge,
} from "./tutor-chat/context-ext.js";
import {
  createTeleportBundleView,
  previewCommandPermission,
  refreshBranchStackView,
  refreshIdeConfigView,
  refreshLspConfig,
  refreshSecurityPolicyView,
  refreshStratumMemoryView,
  refreshTeleportBundlesView,
  refreshUnifiedTasksView,
  resumeTeleportView,
  runLspPointAction,
  runLspRename,
  runLspSymbols,
  runSecurityAuditView,
  runShipChecklistView,
  setSurfacePopoverOpen,
  setSurfaceTab,
  updateSecurityPolicy,
} from "./tutor-chat/surface-intel.js";
import {
  addFilesToChatComposer,
  cancelBackgroundJob,
  captureTurnCheckpoint,
  clearActiveThreadWithUndo,
  createNewChatThread,
  deleteChatThreadById,
  executeRewindCheckpoint,
  maybeTriggerDeferredBatchSynthesis,
  pollBackgroundJob,
  refreshRewindCheckpoints,
  renderRewindPopover,
  renderTutorAll,
  renderTutorPendingAttachments,
  renderUndoClearBanner,
  resumePendingBackgroundJobs,
  runManualCompaction,
  startGoalLoop,
  stopGoalLoop,
  toggleTemporaryChatMode,
  undoClearActiveThread,
} from "./tutor-chat/goal-threads-rewind.js";
import { initTutorBindings } from "./tutor-chat/bind-events.js";

export function setPlanMode(enabled: boolean): void {
  const isCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  appState.tutorPlanMode = isCodePack && Boolean(enabled);
  if (appState.tutorPlanMode && appState.tutorAutonomousMode) {
    setAutonomousMode(false);
  }
  const btn = domEl("tutorPlanModeBtn");
  const banner = domEl("tutorPlanModeBanner");
  if (btn) btn.setAttribute("aria-pressed", String(appState.tutorPlanMode));
  if (banner) banner.classList.toggle("hidden", !appState.tutorPlanMode);
}


export async function refreshContextInspector(): Promise<void> {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === activeId) || threads[0];
  const nodes = thread ? getActiveThreadNodes(thread) : [];
  const messages = nodes.map((n: any) => ({ role: n.role === "user" ? "user" : "model", text: String(n.text || "") }));
  const pack = getActiveDomainPack();
  const isCodePack = getPackFunctionScope(pack).isCodePack;
  const activeRepoRules = isCodePack ? appState.tutorRepoRules : null;

  const localBreakdown = computeContextBreakdown({
    instructions: loadProjectInstructions(),
    projectMemory: loadProjectMemory(),
    messages,
    compactionSummary: String(thread?.compactionSummary || ""),
    sources: Array.isArray(appState.tutorActiveSources) ? appState.tutorActiveSources : [],
    repoRulesText: isCodePack && Array.isArray(activeRepoRules?.files)
      ? activeRepoRules.files.map((f: any) => f.preview || f.content || "").join("\n")
      : "",
    repoRuleCount: isCodePack && Array.isArray(activeRepoRules?.files) ? activeRepoRules.files.length : 0,
  });
  appState.tutorContextData = localBreakdown;
  renderContextInspector({ breakdown: localBreakdown, repoRules: activeRepoRules });

  try {
    const resp = await fetch(resolveSiteUrl("api/project/context"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        domainPackId: pack?.id || "",
        messages,
        sources: Array.isArray(appState.tutorActiveSources) ? appState.tutorActiveSources : [],
        instructions: loadProjectInstructions(),
        projectMemory: loadProjectMemory(),
        compactionSummary: String(thread?.compactionSummary || ""),
        codingSessionId: isCodePack ? (appState.codingActiveSessionId || "") : "",
        planMode: isCodePack && Boolean(appState.tutorPlanMode),
        visualArtifacts: Boolean((domEl("tutorVisualArtifactCheck") as HTMLInputElement | null)?.checked ?? appState.tutorVisualArtifacts),
        enableTools: (domEl("tutorToolsCheck") as HTMLInputElement | null)?.checked !== false,
      }),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      if (data?.ok) {
        appState.tutorContextData = data.breakdown || localBreakdown;
        if (isCodePack && data.repoRules) appState.tutorRepoRules = data.repoRules;
        else if (!isCodePack) appState.tutorRepoRules = null;
        renderContextInspector({
          breakdown: appState.tutorContextData,
          repoRules: isCodePack ? appState.tutorRepoRules : null,
        });
        return;
      }
    }
  } catch {}

  if (!isCodePack) return;

  try {
    const qs = appState.codingActiveSessionId
      ? `?sessionId=${encodeURIComponent(appState.codingActiveSessionId)}`
      : "";
    const rulesResp = await fetch(resolveSiteUrl(`api/coding/rules${qs}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    if (rulesResp.ok) {
      const rulesData = await rulesResp.json().catch(() => null);
      if (rulesData?.ok) {
        appState.tutorRepoRules = rulesData;
        renderContextInspector({ breakdown: appState.tutorContextData, repoRules: rulesData });
      }
    }
  } catch {}
}


export async function executeThreadTurn(
  threadId: string,
  opts: {
    prompt?: string;
    userText?: string;
    displayUserText?: string;
    clarificationResolved?: boolean;
    mode?: string;
    topicScope?: string;
    topicScopeOverride?: string;
    titleOverride?: string;
    preferArtifact?: boolean;
    preferArtifactOverride?: boolean;
    visualArtifacts?: boolean;
    visualArtifactsOverride?: boolean;
    enableToolsOverride?: boolean;
    backgroundOverride?: boolean;
    allowSleepDirectServe?: boolean;
    role?: string;
    attachments?: StagedChatAttachment[];
  } = {}
): Promise<void> {
  const { threads } = getTutorThreadsState();
  let thread = threads.find((t: any) => t.id === threadId) || threads[0];
  if (!thread) return;
  const rawUserText = String(opts.userText || opts.prompt || "").trim();
  const stagedAttachments = Array.isArray(opts.attachments) ? opts.attachments : [];
  if (!rawUserText && !stagedAttachments.length) return;
  const attEnv = buildChatTurnAttachmentEnvelope({
    userText: rawUserText,
    attachments: stagedAttachments,
  });
  const userText = attEnv.effectiveText || rawUserText;
  const displayUserText = String(opts.displayUserText || attEnv.displayText || rawUserText).trim();
  if (opts.titleOverride) thread.title = String(opts.titleOverride);

  const pack = getActiveDomainPack();
  const role = opts.role || thread.role || (thread.role === "coordinator" || thread.isCoordinator ? "coordinator" : "worker");
  const topicScope = String(
    opts.topicScopeOverride ??
      opts.topicScope ??
      thread.topicScope ??
      (domEl("tutorTopicScope") as HTMLSelectElement | null)?.value ??
      ""
  );
  const preferArtifact = Boolean(
    opts.preferArtifactOverride ?? opts.preferArtifact ?? (domEl("tutorArtifactModeCheck") as HTMLInputElement | null)?.checked
  );
  const visualArtifacts = Boolean(
    opts.visualArtifactsOverride ??
      opts.visualArtifacts ??
      ((domEl("tutorVisualArtifactCheck") as HTMLInputElement | null)?.checked ?? appState.tutorVisualArtifacts)
  );
  const enableTools = Boolean(
    opts.enableToolsOverride ?? ((domEl("tutorToolsCheck") as HTMLInputElement | null)?.checked !== false)
  );
  const bgChecked = Boolean(
    opts.backgroundOverride ??
      ((domEl("tutorBgModeCheck") as HTMLInputElement | null)?.checked ?? appState.tutorBgMode)
  );

  const priorNodes = getActiveThreadNodes(thread);
  const lastModelNode = [...priorNodes].reverse().find((n: any) => n.role !== "user");
  const lastModelText = String(lastModelNode?.text || "").trim();
  const lastAssistantAskedQuestion = /\?\s*$/.test(lastModelText) || Boolean(thread.clarification);

  if (!opts.clarificationResolved && !bgChecked && enableTools && role !== "side" && !attEnv.inlineParts.length) {
    const evpiGate = assessQueryClarificationEvpi({
      queryText: userText,
      topicScope,
      domainPack: pack,
      toolsEnabled: enableTools,
      threadRole: role,
      clarificationResolved: false,
      priorTurnsCount: priorNodes.length,
      lastAssistantAskedQuestion,
      codingSessionActive: getPackFunctionScope(pack).isCodePack && Boolean(appState.codingActiveSessionId),
    });
    if (evpiGate.shouldAsk && Array.isArray(evpiGate.choiceOptions) && evpiGate.choiceOptions.length >= 2) {
      const evpiApprovalId = makeThreadUid("evpi_local");
      const evpiPair = appendTurnPairToThread(thread, {
        userText: displayUserText,
        attachments: attEnv.attachmentMeta,
        modelText: "Quick check before running multi-step KB search — pick a focus above in 1 tap.",
        isStreaming: false,
      });
      thread = evpiPair.thread || thread;
      const evpiModelNode = (evpiPair.modelNode || evpiPair) as Record<string, unknown>;
      evpiModelNode.toolEvents = [
        {
          id: evpiApprovalId,
          name: "evpi_clarification_gate",
          label: "EVPI · 1-Tap Clarification",
          status: "waiting_approval",
          detail: `EVPI ${Math.round((evpiGate.evpi || 0) * 100)}% (${evpiGate.preferenceKind})`,
        },
      ];
      applyToolApprovalToThread(thread, String(evpiModelNode.id || ""), {
        approvalId: evpiApprovalId,
        kind: "preference_choice",
        category: "evpi_clarification",
        preferenceKind: evpiGate.preferenceKind,
        localEvpiClarification: true,
        question: evpiGate.question,
        detail: evpiGate.detail,
        choiceOptions: evpiGate.choiceOptions,
        originalPrompt: userText,
        topicScope,
        preferArtifact,
        visualArtifacts,
      });
      evpiModelNode.isStreaming = false;
      thread.isStreaming = false;
      thread.updatedAt = new Date().toISOString();
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }
  }

  const ideContextBlock = getPackFunctionScope(pack).isCodePack ? buildEmbeddedIdePromptContext() : "";
  const effectivePromptText = ideContextBlock ? `${ideContextBlock}\n\n${userText}` : userText;
  const baseConversationMessages = buildConversationMessagesFromNodes(priorNodes, effectivePromptText);
  const conversationMessages: any[] = baseConversationMessages.map((m: { role: string; text: string }, idx: number) => {
    if (attEnv.inlineParts.length && idx === baseConversationMessages.length - 1 && m.role === "user") {
      return {
        role: "user",
        parts: [{ text: effectivePromptText }, ...attEnv.inlineParts],
      };
    }
    return m;
  });

  await captureTurnCheckpoint(thread, displayUserText);

  const pair = appendTurnPairToThread(thread, {
    userText: displayUserText,
    attachments: attEnv.attachmentMeta,
    modelText: "",
    isStreaming: true,
  });
  thread = pair.thread || thread;
  const modelNode = pair.modelNode || pair;
  thread.isStreaming = true;
  replaceThreadInCache(thread);
  renderTutorSidebar();
  if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();

  const sendBtn = domEl("tutorSendBtn");
  const stopBtn = domEl("tutorStopBtn");
  sendBtn?.classList.add("hidden");
  stopBtn?.classList.remove("hidden");

  const ctrl = new AbortController();
  tutorThreadAbortMap.set(thread.id, ctrl);
  scheduleBoundaryProactiveCheck({ focusOverrides: { chatStreaming: true } });

  try {
    const routing = loadRoleRouting();
    const routeCfg = routing?.[role] || routing?.coordinator || {};
    const localStudyState = buildLocalStudyStateSnapshot({
      quizItems: appState.parsedBrief?.items || [],
      quizState: appState.quizState || {},
      calcStore: appState.calcStore || {},
      recentPracticedTopics: loadRecentPracticedTopicsMap(),
      domainPack: pack,
    });
    const isCodePackReq = getPackFunctionScope(pack).isCodePack;
    const autonomousProfile = isCodePackReq && appState.tutorAutonomousMode
      ? getEffectiveAutonomousProfile(pack)
      : null;
    const body = {
      threadId: thread.id,
      threadTitle: thread.title,
      role,
      ...(thread.temporary ? { temporary: true } : {}),
      mode: opts.mode || "append",
      topicScope,
      preferArtifact,
      visualArtifacts,
      enableTools,
      planMode: isCodePackReq && Boolean(appState.tutorPlanMode),
      autonomousMode: Boolean(autonomousProfile && !appState.tutorPlanMode),
      ...(autonomousProfile && !appState.tutorPlanMode ? { maxRounds: autonomousProfile.maxRounds } : {}),
      compactionSummary: String(thread.compactionSummary || ""),
      clarificationResolved: Boolean(opts.clarificationResolved),
      background: bgChecked,
      isBackground: bgChecked,
      ...(opts.allowSleepDirectServe ? { allowSleepDirectServe: true } : {}),
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      pinnedIds: Array.from(loadPinnedSourceIds()),
      codingSessionId: isCodePackReq ? (appState.codingActiveSessionId || "") : "",
      primaryModel: "gemini-helium",
      fallbackModels: [],
      pinPrimaryModel: true,
      allowFallback: false,
      thinkingLevel: routeCfg.thinkingLevel || (domEl("tutorDepthSelect") as HTMLSelectElement | null)?.value || "HIGH",
      domainPackId: pack?.id || "",
      ...(localStudyState.mistakes.length > 0 ? { studyState: localStudyState } : {}),
      messages: conversationMessages,
    };

    if (bgChecked) {
      const jobResp = await fetch(resolveSiteUrl("api/project/jobs"), {
        method: "POST",
        credentials: "same-origin",
        headers: searchProviderKeyHeaders(edgeAuthHeaders({ "Content-Type": "application/json" })),
        body: JSON.stringify({ ...body, kind: "chat" }),
        signal: ctrl.signal,
      });
      const jobCt = jobResp.headers.get("content-type");
      const jobData = await jobResp.json().catch(() => ({}));
      if (jobResp.ok && jobData?.jobId) {
        const jobId = String(jobData.jobId);
        const jobStatus = String(jobData.status || "queued");
        thread.bgJobId = jobId;
        thread.bgJobStatus = jobStatus;
        thread.bgJobEndpoint = "express";
        thread.isStreaming = true;
        (modelNode as Record<string, unknown>).bgJobId = jobId;
        modelNode.isStreaming = true;
        modelNode.isError = false;
        modelNode.text = formatBackgroundJobStatusText({ status: jobStatus });
        replaceThreadInCache(thread);
        renderTutorAll();
        void pollBackgroundJob(thread.id, modelNode.id, jobId, "", { loop: true });
        return;
      }
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0 && shouldFallbackToBrowserKeys(jobResp.status, jobCt, jobData)) {
        const gen = await callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: conversationMessages.map((m: any) => ({
            role: m.role,
            parts: Array.isArray(m.parts) ? m.parts : [{ text: m.text }],
          })),
          systemInstruction: loadProjectInstructions(),
          primaryModel: "gemini-helium",
        });
        modelNode.text = `> Server has no GEMINI_API_KEY configured — answered directly in the browser using your Keys tab key.\n\n${gen.text}`;
        modelNode.isError = false;
        (modelNode as Record<string, unknown>).model = gen.model;
        ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
        replaceThreadInCache(thread);
        renderTutorAll();
        return;
      }
      modelNode.text =
        jobData?.error ||
        `Failed to start background job (HTTP ${jobResp.status}). Add a Gemini API key in the Keys tab or configure GEMINI_API_KEY on the server.`;
      modelNode.isError = true;
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }

    const resp = await fetch(resolveSiteUrl("api/project/chat"), {
      method: "POST",
      credentials: "same-origin",
      headers: searchProviderKeyHeaders(edgeAuthHeaders({ "Content-Type": "application/json" })),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    const respCt = resp.headers.get("content-type");
    if (!resp.ok || !resp.body || !isSseContentType(respCt)) {
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0) {
        const gen = await callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: conversationMessages.map((m: any) => ({
            role: m.role,
            parts: Array.isArray(m.parts) ? m.parts : [{ text: m.text }],
          })),
          systemInstruction: loadProjectInstructions(),
          primaryModel: "gemini-helium",
        });
        modelNode.text = gen.text;
        modelNode.isError = false;
        (modelNode as Record<string, unknown>).model = gen.model;
      } else {
        const errData = String(respCt || "").toLowerCase().includes("application/json")
          ? await resp.json().catch(() => ({}))
          : {};
        modelNode.text = errData?.error || `Server AI unavailable (HTTP ${resp.status}). Add a Gemini API key in Keys tab or configure GEMINI_API_KEY.`;
        modelNode.isError = true;
      }
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }

    const { paused, streamTruncated } = await consumeChatSseStream(resp, thread, modelNode, { initialText: "" });
    if (streamTruncated) {
      const toolEvents = (modelNode as Record<string, unknown>).toolEvents;
      const toolEventCount = Array.isArray(toolEvents) ? toolEvents.length : 0;
      const hasPartialText = Boolean(String(modelNode.text || "").trim());
      const notice = formatStreamFailureMessage(null, {
        toolEventCount,
        hasPartialText,
        isTruncated: true,
      });
      modelNode.text = hasPartialText ? `${modelNode.text}${notice}` : notice;
    }
    if (!paused) {
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
    } else {
      modelNode.isStreaming = false;
      thread.isStreaming = false;
      thread.updatedAt = new Date().toISOString();
    }
    replaceThreadInCache(thread);
    renderTutorAll();
  } catch (err: any) {
    if (err?.name !== "AbortError") {
      const toolEvents = (modelNode as Record<string, unknown>).toolEvents;
      const toolEventCount = Array.isArray(toolEvents) ? toolEvents.length : 0;
      const hasPartialText = Boolean(String(modelNode.text || "").trim());
      const notice = formatStreamFailureMessage(err, { toolEventCount, hasPartialText });
      modelNode.text = hasPartialText ? `${modelNode.text}${notice}` : notice;
    }
    ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
    replaceThreadInCache(thread);
    renderTutorAll();
  } finally {
    tutorThreadAbortMap.delete(thread.id);
    const anyRun = getRunningThreadIdSet().size > 0;
    sendBtn?.classList.toggle("hidden", anyRun);
    stopBtn?.classList.toggle("hidden", !anyRun);
  }
}


// Wire late-bound callbacks once at module load.
tcBridge.executeThreadTurn = executeThreadTurn;
tcBridge.refreshContextInspector = refreshContextInspector;
tcBridge.setPlanMode = setPlanMode;
tcBridge.renderTutorAll = renderTutorAll;
tcBridge.refreshRewindCheckpoints = refreshRewindCheckpoints;
tcBridge.refreshLspConfig = refreshLspConfig;
tcBridge.refreshBranchStackView = refreshBranchStackView;
tcBridge.refreshStratumMemoryView = refreshStratumMemoryView;
tcBridge.setSurfacePopoverOpen = setSurfacePopoverOpen;
tcBridge.setContextPopoverOpen = setContextPopoverOpen;
tcBridge.setRewindPopoverOpen = setRewindPopoverOpen;
tcBridge.setCodeIntelPopoverOpen = setCodeIntelPopoverOpen;
tcBridge.setExtPopoverOpen = setExtPopoverOpen;
tcBridge.updateContextBudgetBadge = updateContextBudgetBadge;
tcBridge.renderContextInspector = renderContextInspector;

export {
  callBrowserGeminiGenerate,
  streamBrowserGeminiChat,
  executeBrowserKbTool,
  ingestModelOutputs,
  loadDismissedSleepInferenceIds,
  markSleepInferenceHandled,
  mergeSleepInferences,
  mergeSleepFollowupDrafts,
  renderAmbientInnerThoughtBar,
  refreshSleepFollowupDrafts,
  scheduleSleepFollowupRefresh,
  applyToolApprovalToThread,
  consumeChatSseStream,
  updateContextBudgetBadge,
  renderContextInspector,
  setContextPopoverOpen,
  setRewindPopoverOpen,
  setCodeIntelTab,
  setCodeIntelPopoverOpen,
  setExtTab,
  setExtPopoverOpen,
  refreshHooksView,
  runHooksTestView,
  refreshSkillsAndPluginsView,
  runSkillDoctorView,
  runPluginEvalView,
  refreshTeamStateView,
  setSurfaceTab,
  setSurfacePopoverOpen,
  refreshSecurityPolicyView,
  updateSecurityPolicy,
  previewCommandPermission,
  refreshTeleportBundlesView,
  refreshUnifiedTasksView,
  createTeleportBundleView,
  resumeTeleportView,
  refreshIdeConfigView,
  refreshLspConfig,
  runLspSymbols,
  runLspPointAction,
  runLspRename,
  runSecurityAuditView,
  refreshBranchStackView,
  runShipChecklistView,
  refreshStratumMemoryView,
  stopGoalLoop,
  startGoalLoop,
  renderTutorPendingAttachments,
  addFilesToChatComposer,
  createNewChatThread,
  toggleTemporaryChatMode,
  deleteChatThreadById,
  renderUndoClearBanner,
  clearActiveThreadWithUndo,
  undoClearActiveThread,
  runManualCompaction,
  captureTurnCheckpoint,
  renderRewindPopover,
  refreshRewindCheckpoints,
  executeRewindCheckpoint,
  renderTutorAll,
  pollBackgroundJob,
  cancelBackgroundJob,
  resumePendingBackgroundJobs,
  maybeTriggerDeferredBatchSynthesis,
  initTutorBindings,
};
