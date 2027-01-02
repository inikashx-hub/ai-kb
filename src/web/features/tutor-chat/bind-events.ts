import {
  SLEEP_INF_DISMISSED_KEY,
  appState,
  DATA,
  DEFAULT_PROJECT_INST,
  HOME_BRIEF_EXPANDED_KEY,
  PROJECT_BG_MODE_KEY,
  PROJECT_BTW_MODE_KEY,
  PROJECT_VISUAL_ARTIFACTS_KEY,
  getActiveDomainPack,
  safeGet,
  safeSet,
  tutorThreadAbortMap,
} from "../../core/state.js";
import { copyText, domEl, formatComposerToolsSummary, resolveSiteUrl, setBannerNotice, syncTutorSheetChrome } from "../../core/helpers.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import { isStudyArtifactUri } from "../../../research/mcp/mcp-protocol.js";
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  ROLE_ROUTING_PRESETS,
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
} from "../../../research/studio/project-core.js";
import type { StagedChatAttachment } from "../../core/types.js";
import { getPackFunctionScope } from "../../../research/studio/domain-packs.js";
import { isCodeOnlySlashCommand, splitCodingShellCommand } from "../../../research/workspace/coding-session.js";
import { buildDeterministicCompactionSummary, buildTurnCheckpointRecord, computeContextBreakdown, computeRewindPreview, createClearUndoBuffer, evaluateGoalExitCondition, parseGoalCommandArg, parseLoopIntervalMs, restoreClearedThread } from "../../../research/workspace/repo-memory.js";
import { resolvePackManifestById } from "../../../research/studio/packs-core.js";
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildLocalStudyStateSnapshot,
  normalizeAuditDecisionEntry,
  recordInterventionFeedback,
} from "../../../research/agents/proactivity.js";
import { selectAmbientInnerThoughtCue } from "../../../research/agents/sleep-time-compute.js";
import { getOrderedBrowserKeyEntries, loadBrowserKeyPool, searchProviderKeyHeaders } from "../keys.js";
import { handleApprovalResolvedEvent, switchMode } from "../navigation.js";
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
  saveRoleRouting,
} from "../tutor-storage.js";
import { renderMorningBriefCard } from "../google-workspace.js";
import { openAuthWorkspaceModal, openBrowserTakeoverModal } from "../takeover-nodes.js";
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
} from "../tasks.js";
import type { NormalizedApprovalDescriptor } from "../tool-approval-ui.js";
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
} from "../tutor-coding.js";
import { tcBridge } from "./bridge.js";
import {
  ingestModelOutputs,
  mergeSleepFollowupDrafts,
  mergeSleepInferences,
  refreshSleepFollowupDrafts,
  renderAmbientInnerThoughtBar,
} from "./ambient-gemini.js";
import { consumeChatSseStream } from "./sse-stream.js";
import { formatStreamFailureMessage } from "./sse-error.js";
import {
  acquireTeamLeaseFromForm,
  refreshHooksView,
  refreshSkillsAndPluginsView,
  refreshTeamStateView,
  runHooksTestView,
  runPluginEvalView,
  runSkillDoctorView,
  runTeamMergeGate,
  setCodeIntelPopoverOpen,
  setCodeIntelTab,
  setContextPopoverOpen,
  setExtPopoverOpen,
  setExtTab,
  setRewindPopoverOpen,
} from "./context-ext.js";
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
} from "./surface-intel.js";
import {
  addFilesToChatComposer,
  cancelBackgroundJob,
  captureTurnCheckpoint,
  clearActiveThreadWithUndo,
  createNewChatThread,
  deleteChatThreadById,
  executeRewindCheckpoint,
  pollBackgroundJob,
  refreshRewindCheckpoints,
  renderTutorAll,
  renderTutorPendingAttachments,
  renderUndoClearBanner,
  resumePendingBackgroundJobs,
  runManualCompaction,
  setTutorAttachNotice,
  startGoalLoop,
  stopGoalLoop,
  toggleTemporaryChatMode,
  undoClearActiveThread,
} from "./goal-threads-rewind.js";

export function initTutorBindings(): void {
  if (typeof document === "undefined") return;
  initCodingWorkbenchBindings();

  appState.approvalHandlers = {
    onOpenTakeover: (sessionId: string) => openBrowserTakeoverModal(sessionId),
    onOpenAuthModal: () => openAuthWorkspaceModal(),
    onSubmitClarification: async (tid: string, answer: string) => {
      const th = loadProjectThreads().find((t: any) => t.id === tid);
      if (th) {
        th.clarification = null;
        th.status = "idle";
        replaceThreadInCache(th);
      }
      await tcBridge.executeThreadTurn(tid, { prompt: answer, clarificationResolved: true });
    },
    onResolveLocalPreference: async (
      desc: NormalizedApprovalDescriptor,
      res: { approved: boolean; selectedChoiceId?: string; choice?: any }
    ) => {
      const th = loadProjectThreads().find((t: any) => t.id === desc.threadId);
      if (!th) return;
      const pta: any = th.pendingApproval || th.clarification?.pendingToolAction || null;
      const originalPrompt = String(pta?.originalPrompt || "").trim();
      const origTopicScope = String(pta?.topicScope || th.topicScope || "");
      const origPreferArtifact = Boolean(pta?.preferArtifact);
      const origVisualArtifacts = Boolean(pta?.visualArtifacts);
      const placeholderModelId = String(th.clarification?.modelNodeId || "");

      th.pendingApproval = null;
      th.clarification = null;
      th.status = "idle";

      if (!res.approved) {
        const mNode =
          (Array.isArray(th.nodes) ? th.nodes.find((n: any) => n.id === placeholderModelId) : null) ||
          th.nodes?.[th.nodes.length - 1];
        if (mNode) {
          mNode.text = "Clarification dismissed — add a bit more detail or pick a specific focus anytime.";
          if (Array.isArray(mNode.toolEvents)) {
            mNode.toolEvents = mNode.toolEvents.map((te: any) =>
              te?.name === "evpi_clarification_gate" ? { ...te, status: "done" } : te
            );
          }
        }
        replaceThreadInCache(th);
        renderTutorAll();
        return;
      }

      const applied = applyEvpiChoiceToTurnParams({
        choice: res.choice,
        choiceId: res.selectedChoiceId,
        pendingAction: {
          choiceOptions: Array.isArray(desc.choiceOptions)
            ? desc.choiceOptions.map((c) => ({
                id: c.id,
                label: c.label,
                description: c.description,
                isDefault: Boolean(c.isDefault),
                argsPatch: c.argsPatch || {},
              }))
            : [],
        },
        promptText: originalPrompt,
        topicScope: origTopicScope,
        preferArtifact: origPreferArtifact,
      });

      if (placeholderModelId && Array.isArray(th.nodes)) {
        const mNode = th.nodes.find((n: any) => n.id === placeholderModelId);
        const uId = mNode?.parentId ? String(mNode.parentId) : "";
        const uNode = uId ? th.nodes.find((n: any) => n.id === uId) : null;
        const prevId = uNode?.parentId ? String(uNode.parentId) : "";
        th.nodes = th.nodes.filter((n: any) => n.id !== placeholderModelId && (!uId || n.id !== uId));
        if (prevId) {
          const prevNode = th.nodes.find((n: any) => n.id === prevId);
          if (prevNode && (!prevNode.activeChildId || prevNode.activeChildId === uId)) {
            prevNode.activeChildId = "";
          }
        } else if (uId && th.activeRootId === uId) {
          th.activeRootId = "";
        }
        delete th.ropeRootHash;
        delete th.ropeParentRootHash;
        delete th.ropeNodes;
        delete th.hashropeStats;
      }

      replaceThreadInCache(th);
      const choiceLabel = String(applied.selectedOption?.label || res.selectedChoiceId || "Selected").trim();
      await tcBridge.executeThreadTurn(th.id, {
        prompt: applied.augmentedPrompt,
        displayUserText: originalPrompt ? `${originalPrompt} · [${choiceLabel}]` : choiceLabel,
        clarificationResolved: true,
        topicScopeOverride: applied.topicScope,
        preferArtifactOverride: applied.preferArtifact,
        visualArtifactsOverride: origVisualArtifacts,
      });
    },
    onResumeJob: async (tid: string, jobId: string) => {
      if (!jobId) return;
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.jobResumeUrl(jobId), {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({}),
      }).catch(() => null);
      if (resp?.ok) {
        const th = loadProjectThreads().find((t: any) => t.id === tid);
        if (th) {
          th.clarification = null;
          th.pendingApproval = null;
          th.status = "running";
          th.bgJobStatus = "running";
          replaceThreadInCache(th);
        }
        renderTutorAll();
        await pollBackgroundJob(tid, "", jobId);
      }
    },
    onChatResumeStream: async (resp: Response, desc: NormalizedApprovalDescriptor) => {
      const threads = loadProjectThreads();
      const th = threads.find((t: any) => t.id === desc.threadId);
      if (!th) return;
      const activeNodes = getActiveThreadNodes(th);
      const modelNode = activeNodes[activeNodes.length - 1] || th.nodes?.[th.nodes?.length - 1];
      if (!modelNode) return;
      modelNode.isStreaming = true;
      th.isStreaming = true;
      try {
        const { paused, streamTruncated } = await consumeChatSseStream(resp, th, modelNode, { initialText: modelNode.text || "" });
        if (streamTruncated) {
          const toolEventCount = Array.isArray(modelNode.toolEvents) ? modelNode.toolEvents.length : 0;
          const hasPartialText = Boolean(String(modelNode.text || "").trim());
          const notice = formatStreamFailureMessage(null, { toolEventCount, hasPartialText, isTruncated: true });
          modelNode.text = hasPartialText ? `${modelNode.text}${notice}` : notice;
        }
        if (!paused) {
          ingestModelOutputs(th, modelNode, { finalizeStatus: true });
        } else {
          modelNode.isStreaming = false;
          th.isStreaming = false;
        }
      } catch (err: unknown) {
        const toolEventCount = Array.isArray(modelNode.toolEvents) ? modelNode.toolEvents.length : 0;
        const hasPartialText = Boolean(String(modelNode.text || "").trim());
        const notice = formatStreamFailureMessage(err, { toolEventCount, hasPartialText });
        modelNode.text = hasPartialText ? `${modelNode.text}${notice}` : notice;
        ingestModelOutputs(th, modelNode, { finalizeStatus: true });
      }
      replaceThreadInCache(th);
      renderTutorAll();
    },
  };

  window.addEventListener("ai-kb-approval-resolved", (e: any) => {
    const detail = e?.detail || {};
    const tid = detail?.desc?.threadId || detail?.threadId;
    const jid = detail?.desc?.jobId || detail?.jobId;
    renderHomePriorityDeck();
    if (tid && jid && detail?.status === "running") {
      setTimeout(() => void pollBackgroundJob(tid, "", jid), 900);
    }
  });

  window.addEventListener("ai-kb-run-proactive-prompt", (e: any) => {
    const prompt = String(e?.detail?.prompt || "").trim();
    if (!prompt) return;
    const { activeId } = getTutorThreadsState();
    if (appState.activeMode !== "home") {
      switchMode("home");
    }
    void tcBridge.executeThreadTurn(activeId, { prompt });
  });

  window.addEventListener("ai-kb-sleep-compute-updated", () => {
    void refreshSleepFollowupDrafts({ force: true });
  });

  window.addEventListener("ai-kb-approve-plan", (e: any) => {
    const detail = e?.detail || {};
    const { activeId } = getTutorThreadsState();
    const targetThreadId = String(detail.threadId || activeId || "");
    const title = String(detail.planTitle || "Approved Plan").trim();
    const body = String(detail.planBody || "").trim();
    tcBridge.setPlanMode(false);
    void tcBridge.executeThreadTurn(targetThreadId, {
      prompt: `Plan approved — exit Plan Mode and implement the following plan now:\n\n# ${title}\n${body}`,
      displayUserText: `Approved plan: ${title}`,
    });
  });

  window.addEventListener("ai-kb-spawn-ide-worker", (e: any) => {
    const detail = e?.detail || {};
    const title = String(detail.title || "IDE Worker").slice(0, 64);
    const prompt = String(detail.prompt || "").trim();
    if (!prompt) return;
    const threads = loadProjectThreads();
    const id = makeThreadUid("worker");
    threads.push({
      id,
      title,
      role: "worker",
      isCoordinator: false,
      nodes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    saveProjectThreads(threads, id);
    renderTutorAll();
    const inp = domEl("tutorInputBox") as HTMLTextAreaElement | null;
    if (inp) {
      inp.value = prompt;
      inp.focus();
    }
  });

  window.addEventListener("ai-kb-select-sleep-followup", (e: any) => {
    const detail = e?.detail || {};
    const draftId = String(detail.draftId || "").trim();
    const fallbackQuestion = String(detail.predictedQuestion || "").trim();
    const { threads, activeId } = getTutorThreadsState();
    const threadId = String(detail.threadId || activeId || "");
    let thread = threads.find((t: any) => t.id === threadId) || threads[0];
    if (!thread) return;

    const drafts = Array.isArray(appState.sleepFollowupDrafts) ? appState.sleepFollowupDrafts : [];
    const draft =
      drafts.find((d: any) => d?.id === draftId) ||
      drafts.find((d: any) => String(d?.predictedQuestion || "").trim() === fallbackQuestion) ||
      null;
    const questionText = String(draft?.predictedQuestion || fallbackQuestion || "").trim();
    if (!questionText) return;

    const markId = String(draft?.id || draftId || "").trim();
    if (markId && !appState.sleepFollowupConsumedIds.includes(markId)) {
      appState.sleepFollowupConsumedIds = [...appState.sleepFollowupConsumedIds, markId].slice(-40);
    }

    const canServeInstant = Boolean(
      draft && !draft.tainted && !draft.requiresLiveTools && String(draft.draftAnswer || "").trim()
    );
    if (canServeInstant) {
      const pair = appendTurnPairToThread(thread, {
        userText: questionText,
        modelText: String(draft.draftAnswer),
        isStreaming: false,
      });
      thread = pair.thread || thread;
      const modelNode = (pair.modelNode || pair) as Record<string, unknown>;
      const srcModel = String(draft.sourceModel || "").trim();
      modelNode.model =
        srcModel && srcModel !== "deterministic" ? `sleep-time-compute (${srcModel})` : "sleep-time-compute";
      modelNode.toolEvents = [
        {
          id: makeThreadUid("slp"),
          name: "sleep_time_compute",
          layerLabel: "Sleep-Time Compute · Instant Follow-Up",
          summary: `Served pre-computed follow-up (${Math.round((Number(draft.confidence) || 0.8) * 100)}% confidence)`,
          status: "done",
          durationMs: 1,
        },
      ];
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
      replaceThreadInCache(thread);
      renderTutorAll();

      const canPingSleepRun =
        !appState.edgeAuthState?.checked ||
        Boolean(appState.edgeWorkspaceUnlocked) ||
        Boolean(appState.edgeAuthState?.needsBootstrap);
      if (canPingSleepRun) {
        const endpoints = getUnifiedEdgeEndpoints();
        if (endpoints?.sleepComputeRunUrl) {
          const recentMsgs = getActiveThreadNodes(thread)
            .slice(-4)
            .map((n: any) => ({ role: n.role === "user" ? "user" : "model", text: String(n.text || "") }));
          void edgeRelayAwareFetch(endpoints.sleepComputeRunUrl, {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              triggerKind: "idle_gap",
              ignoreIdleGapCheck: true,
              threadId: thread.id,
              topicScope: String(thread.topicScope || ""),
              recentMessages: recentMsgs,
            }),
          })
            .then(async (r: any) => {
              if (!r?.ok) return;
              const d = await r.json().catch(() => ({}));
              let updated = false;
              if (Array.isArray(d?.followupDrafts)) {
                mergeSleepFollowupDrafts(d.followupDrafts, { replace: true });
                updated = true;
              }
              if (Array.isArray(d?.inferences)) {
                mergeSleepInferences(d.inferences, { replace: true });
                updated = true;
              }
              if (updated && appState.activeMode === "home") {
                renderTutorConversation();
                renderAmbientInnerThoughtBar();
              }
            })
            .catch(() => {});
        }
      }
      return;
    }

    void tcBridge.executeThreadTurn(thread.id, {
      prompt: questionText,
      allowSleepDirectServe: true,
    });
  });

  const sendBtn = domEl("tutorSendBtn");
  const stopBtn = domEl("tutorStopBtn");
  const inputBox = domEl("tutorInputBox") as HTMLTextAreaElement | null;

  const submit = async () => {
    const raw = String(inputBox?.value || "").trim();
    const pendingAtts: StagedChatAttachment[] = Array.isArray(appState.tutorPendingAttachments)
      ? [...appState.tutorPendingAttachments]
      : [];
    if (!raw && !pendingAtts.length) return;
    const slash = raw && !pendingAtts.length ? parseSlashCommand(raw) : null;
    if (slash?.cmd === "btw") {
      appState.tutorSideOpen = true;
      domEl("tutorSideDrawer")?.classList.remove("hidden");
      const sideInp = domEl("tutorSideInput") as HTMLInputElement | null;
      if (sideInp) {
        sideInp.value = slash.arg || "";
        sideInp.focus();
      }
      if (inputBox) inputBox.value = "";
      return;
    }
    if (slash?.cmd === "dispatch") {
      appState.tutorBatchOpen = true;
      domEl("tutorBatchPanel")?.classList.remove("hidden");
      const bInp = domEl("tutorBatchInput") as HTMLTextAreaElement | null;
      if (bInp && slash.arg) bInp.value = slash.arg;
      if (inputBox) inputBox.value = "";
      return;
    }
    const activePackForSlash = getActiveDomainPack();
    const activeManifestForSlash = resolvePackManifestById(activePackForSlash?.id);
    const allowCodeSlash = activeManifestForSlash
      ? activeManifestForSlash.capabilities.showCodingTools
      : getPackFunctionScope(activePackForSlash).showCodeSlashTools;
    if (slash?.cmd && isCodeOnlySlashCommand(slash.cmd) && !allowCodeSlash) {
      if (inputBox) inputBox.value = "";
      const dynSummary = domEl("tutorDynamicSummary");
      if (dynSummary) {
        dynSummary.textContent = `/${slash.cmd} is part of the Code pack — switch Domain Pack to Code to use it.`;
      }
      return;
    }
    if (slash?.cmd === "web") {
      if (!slash.arg) {
        if (inputBox) {
          inputBox.value = "/web ";
          inputBox.focus();
        }
        return;
      }
      if (inputBox) inputBox.value = "";
      if (pendingAtts.length) {
        appState.tutorPendingAttachments = [];
        setTutorAttachNotice("");
        renderTutorPendingAttachments();
      }
      const { activeId } = getTutorThreadsState();
      await tcBridge.executeThreadTurn(activeId, {
        displayUserText: raw,
        prompt: `Use the real-time web search MCP tool (mcp__realtime-web-search__web_search_realtime or mcp__edge-study-vault__web_search_realtime — set mode: "deep" when multiple items or comprehensive coverage are requested, and scope: "hybrid" for PYQ/exam current affairs) to search the live web and answer thoroughly with verified citations ([W#] / [S#]):\n\n${slash.arg}`,
        clarificationResolved: true,
        attachments: pendingAtts,
      });
      return;
    }
    if (slash?.cmd === "code") {
      appState.tutorArtifactMode = "code";
      renderArtifactWorkspace();
      void syncCodingWorkbench({ ensureSession: !slash.arg });
      if (inputBox) inputBox.value = "";
      if (!slash.arg) return;
      const { activeId } = getTutorThreadsState();
      await tcBridge.executeThreadTurn(activeId, {
        prompt: `Use the isolated git worktree coding tools (code_session_start, code_glob, code_grep, code_read_file, code_edit_file/code_write_file/code_apply_patch, code_diagnostics, code_exec, code_diff) to complete this engineering task and verify checks:\n\n${slash.arg}`,
      });
      return;
    }
    if (slash?.cmd === "diff") {
      appState.tutorArtifactMode = "code";
      renderArtifactWorkspace();
      setCodingSubTab("diff");
      void syncCodingWorkbench({ refreshDiff: true });
      if (inputBox) inputBox.value = "";
      if (!slash.arg) return;
    }
    if (slash?.cmd === "test") {
      appState.tutorArtifactMode = "code";
      renderArtifactWorkspace();
      setCodingSubTab("terminal");
      void syncCodingWorkbench();
      if (inputBox) inputBox.value = "";
      const { activeId } = getTutorThreadsState();
      await tcBridge.executeThreadTurn(activeId, {
        prompt: slash.arg
          ? `Run tests inside the coding worktree and fix any failures: ${slash.arg}`
          : `Run diagnostics (code_diagnostics) and test suite checks (code_exec) in the coding worktree and report results.`,
      });
      return;
    }
    if (slash?.cmd === "plan") {
      if (inputBox) inputBox.value = "";
      if (slash.arg) {
        tcBridge.setPlanMode(true);
        const { activeId } = getTutorThreadsState();
        await tcBridge.executeThreadTurn(activeId, { prompt: slash.arg });
      } else {
        tcBridge.setPlanMode(!appState.tutorPlanMode);
      }
      return;
    }
    if (slash?.cmd === "compact") {
      if (inputBox) inputBox.value = "";
      setContextPopoverOpen(true);
      await runManualCompaction(slash.arg || "");
      return;
    }
    if (slash?.cmd === "context" || slash?.cmd === "rules") {
      if (inputBox) inputBox.value = "";
      setContextPopoverOpen(true);
      return;
    }
    if (slash?.cmd === "rewind") {
      if (inputBox) inputBox.value = "";
      if (slash.arg) {
        setRewindPopoverOpen(true);
        await refreshRewindCheckpoints();
        await executeRewindCheckpoint(slash.arg);
      } else {
        setRewindPopoverOpen(true);
      }
      return;
    }
    if (slash?.cmd === "clear") {
      if (inputBox) inputBox.value = "";
      clearActiveThreadWithUndo();
      return;
    }
    if (slash?.cmd === "undo") {
      if (inputBox) inputBox.value = "";
      undoClearActiveThread();
      return;
    }
    if (slash?.cmd === "lsp") {
      if (inputBox) inputBox.value = "";
      setCodeIntelPopoverOpen(true, "lsp");
      if (slash.arg) {
        const pInp = domEl("intelLspPathInput") as HTMLInputElement | null;
        if (pInp) pInp.value = slash.arg;
        await runLspSymbols();
      }
      return;
    }
    if (slash?.cmd === "security-review") {
      if (inputBox) inputBox.value = "";
      setCodeIntelPopoverOpen(true, "security");
      await runSecurityAuditView(slash.arg.includes("--diff") ? "diff" : (appState.codingActiveSessionId ? "worktree" : "repo"));
      return;
    }
    if (slash?.cmd === "code-review") {
      if (inputBox) inputBox.value = "";
      setCodeIntelPopoverOpen(true, "stack");
      await refreshBranchStackView();
      return;
    }
    if (slash?.cmd === "ship") {
      if (inputBox) inputBox.value = "";
      setCodeIntelPopoverOpen(true, "ship");
      await runShipChecklistView();
      return;
    }
    if (slash?.cmd === "goal" || slash?.cmd === "loop") {
      if (inputBox) inputBox.value = "";
      setCodeIntelPopoverOpen(true, "ship");
      if (slash.arg === "stop") {
        stopGoalLoop("Stopped via command.");
      } else {
        const cInp = domEl("intelGoalConditionInput") as HTMLInputElement | null;
        if (cInp && slash.arg) cInp.value = slash.arg;
        await startGoalLoop({
          condition: slash.arg || "diagnostics",
          intervalMs: slash.cmd === "loop" ? 30_000 : 0,
        });
      }
      return;
    }
    if (slash?.cmd === "hooks") {
      if (inputBox) inputBox.value = "";
      setExtPopoverOpen(true, "hooks");
      return;
    }
    if (slash?.cmd === "skills" || slash?.cmd === "skill-doctor" || slash?.cmd === "plugin") {
      if (inputBox) inputBox.value = "";
      setExtPopoverOpen(true, "skills");
      if (slash.cmd === "skill-doctor") await runSkillDoctorView();
      else if (slash.cmd === "plugin" && slash.arg.includes("eval")) await runPluginEvalView();
      return;
    }
    if (slash?.cmd === "team" || slash?.cmd === "permissions") {
      if (inputBox) inputBox.value = "";
      setExtPopoverOpen(true, "team");
      return;
    }
    if (slash?.cmd === "sandbox" || slash?.cmd === "mode") {
      if (inputBox) inputBox.value = "";
      setSurfacePopoverOpen(true, "sandbox");
      if (slash.arg) await updateSecurityPolicy({ mode: slash.arg });
      return;
    }
    if (slash?.cmd === "teleport") {
      if (inputBox) inputBox.value = "";
      setSurfacePopoverOpen(true, "teleport");
      await createTeleportBundleView(slash.arg || "cli");
      return;
    }
    if (slash?.cmd === "resume") {
      if (inputBox) inputBox.value = "";
      setSurfacePopoverOpen(true, "teleport");
      if (slash.arg) await resumeTeleportView(slash.arg);
      else await refreshUnifiedTasksView();
      return;
    }
    if (slash?.cmd === "tasks") {
      if (inputBox) inputBox.value = "";
      setSurfacePopoverOpen(true, "teleport");
      await refreshUnifiedTasksView();
      return;
    }
    if (slash?.cmd === "cli" || slash?.cmd === "ide") {
      if (inputBox) inputBox.value = "";
      setSurfacePopoverOpen(true, "ide");
      await refreshIdeConfigView(slash.arg.toLowerCase().includes("jet") ? "jetbrains" : "vscode");
      return;
    }
    if (inputBox) inputBox.value = "";
    if (pendingAtts.length) {
      appState.tutorPendingAttachments = [];
      setTutorAttachNotice("");
      renderTutorPendingAttachments();
    }
    const { activeId } = getTutorThreadsState();
    await tcBridge.executeThreadTurn(activeId, { prompt: raw, attachments: pendingAtts });
  };

  if (sendBtn && !sendBtn.dataset.bound) {
    sendBtn.dataset.bound = "1";
    sendBtn.addEventListener("click", () => void submit());
  }
  if (stopBtn && !stopBtn.dataset.bound) {
    stopBtn.dataset.bound = "1";
    stopBtn.addEventListener("click", () => {
      const { threads, activeId } = getTutorThreadsState();
      const ctrl = tutorThreadAbortMap.get(activeId);
      if (ctrl) ctrl.abort();
      const activeTh = threads.find((t: any) => t.id === activeId);
      const jobId = String(activeTh?.bgJobId || "").trim();
      if (jobId) {
        void cancelBackgroundJob(jobId, activeTh?.bgJobEndpoint || "");
        if (activeTh) {
          activeTh.bgJobId = "";
          activeTh.bgJobStatus = "";
          activeTh.isStreaming = false;
          const activeNodes = getActiveThreadNodes(activeTh);
          const lastNode = activeNodes[activeNodes.length - 1];
          if (lastNode) {
            lastNode.isStreaming = false;
            lastNode.bgJobId = "";
            if (!String(lastNode.text || "").trim() || String(lastNode.text || "").startsWith("> ")) {
              lastNode.text = "Background task cancelled.";
            }
          }
          replaceThreadInCache(activeTh);
          renderTutorAll();
          const anyRun = getRunningThreadIdSet().size > 0;
          sendBtn?.classList.toggle("hidden", anyRun);
          stopBtn?.classList.toggle("hidden", !anyRun);
        }
      }
    });
  }
  if (inputBox && !inputBox.dataset.bound) {
    inputBox.dataset.bound = "1";
    inputBox.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Tab" && e.shiftKey) {
        if (!getPackFunctionScope(getActiveDomainPack()).isCodePack) return;
        e.preventDefault();
        tcBridge.setPlanMode(!appState.tutorPlanMode);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void submit();
      }
    });
    inputBox.addEventListener("input", () => {
      if (tcBridge.ambientInsightInputTimer) clearTimeout(tcBridge.ambientInsightInputTimer);
      tcBridge.ambientInsightInputTimer = setTimeout(() => {
        tcBridge.ambientInsightInputTimer = null;
        renderAmbientInnerThoughtBar();
      }, 220);
    });
    inputBox.addEventListener("paste", (e: ClipboardEvent) => {
      const pastedFiles = e.clipboardData?.files;
      if (pastedFiles && pastedFiles.length > 0) {
        void addFilesToChatComposer(pastedFiles);
      }
    });
  }

  const attachInput = domEl("tutorAttachInput") as HTMLInputElement | null;
  domEl("tutorAttachBtn")?.addEventListener("click", () => {
    attachInput?.click();
  });
  attachInput?.addEventListener("change", () => {
    if (attachInput.files && attachInput.files.length) {
      void addFilesToChatComposer(attachInput.files);
    }
    attachInput.value = "";
  });
  const composerEl = document.querySelector(".tutor-composer");
  composerEl?.addEventListener("dragover", (e: Event) => {
    e.preventDefault();
  });
  composerEl?.addEventListener("drop", (e: Event) => {
    const de = e as DragEvent;
    if (de.dataTransfer?.files && de.dataTransfer.files.length > 0) {
      e.preventDefault();
      void addFilesToChatComposer(de.dataTransfer.files);
    }
  });
  renderTutorPendingAttachments();

  domEl("tutorNewThreadBtn")?.addEventListener("click", () => {
    createNewChatThread({ temporary: false, focusInput: true });
  });
  domEl("tutorMenuNewChatBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    createNewChatThread({ temporary: false, focusInput: true });
  });
  domEl("tutorTempChatBtn")?.addEventListener("click", () => {
    toggleTemporaryChatMode();
  });
  domEl("tutorMenuTempChatBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    toggleTemporaryChatMode();
  });
  domEl("tutorTempExitBtn")?.addEventListener("click", () => {
    toggleTemporaryChatMode(false);
  });

  const closeAllTutorSheets = () => {
    appState.tutorRoutingOpen = false;
    domEl("tutorRoutingPopover")?.classList.add("hidden");
    domEl("tutorRoutingBtn")?.setAttribute("aria-expanded", "false");
    appState.tutorLibraryOpen = false;
    renderTutorLibraryHub();
    appState.tutorHashropeOpen = false;
    domEl("tutorHashropePopover")?.classList.add("hidden");
    domEl("tutorHashropeMetaBtn")?.setAttribute("aria-expanded", "false");
    appState.tutorNotifOpen = false;
    renderTutorAlertsUi();
    appState.tutorRemindOpen = false;
    renderTutorRemindPopover();
    appState.tutorShareOpen = false;
    renderTutorSharePopover();
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    syncTutorSheetChrome();
  };

  domEl("tutorSheetBackdrop")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    closeAllTutorSheets();
  });

  domEl("tutorRoutingBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = !appState.tutorRoutingOpen;
    domEl("tutorRoutingPopover")?.classList.toggle("hidden", !appState.tutorRoutingOpen);
    domEl("tutorRoutingBtn")?.setAttribute("aria-expanded", String(appState.tutorRoutingOpen));
    renderTutorRoutingPopover();
    syncTutorSheetChrome(appState.tutorRoutingOpen ? "tutorRoutingPopover" : "");
  });
  domEl("tutorRoutingCloseBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = false;
    domEl("tutorRoutingPopover")?.classList.add("hidden");
    domEl("tutorRoutingBtn")?.setAttribute("aria-expanded", "false");
    syncTutorSheetChrome();
  });

  const routingPopoverEl = domEl("tutorRoutingPopover");
  routingPopoverEl?.querySelectorAll("select[data-route-role][data-route-field]").forEach((selEl: Element) => {
    const sel = selEl as HTMLSelectElement;
    sel.addEventListener("change", () => {
      const role = String(sel.dataset.routeRole || "").trim();
      const field = String(sel.dataset.routeField || "").trim();
      if (!role || (field !== "model" && field !== "thinkingLevel")) return;
      const current = loadRoleRouting();
      const prevRoleCfg = current[role] && typeof current[role] === "object" ? current[role] : {};
      const nextRoleCfg: Record<string, string | boolean> = { ...prevRoleCfg, [field]: sel.value };
      if (role === "filter" && field === "model") {
        nextRoleCfg.enabled = sel.value !== "off";
      }
      saveRoleRouting({ ...current, [role]: nextRoleCfg });
      renderTutorRoutingPopover();
    });
  });
  routingPopoverEl?.querySelectorAll("button[data-routing-preset]").forEach((btnEl: Element) => {
    const btn = btnEl as HTMLButtonElement;
    btn.addEventListener("click", () => {
      const presetKey = String(btn.dataset.routingPreset || "") as keyof typeof ROLE_ROUTING_PRESETS;
      const preset = ROLE_ROUTING_PRESETS[presetKey];
      if (!preset?.routing) return;
      const current = loadRoleRouting();
      saveRoleRouting({ ...current, ...preset.routing });
      renderTutorRoutingPopover();
    });
  });

  domEl("tutorLibraryBtn")?.addEventListener("click", () => {
    appState.tutorLibraryOpen = !appState.tutorLibraryOpen;
    renderTutorLibraryHub();
  });
  domEl("tutorLibraryCloseBtn")?.addEventListener("click", () => {
    appState.tutorLibraryOpen = false;
    renderTutorLibraryHub();
  });

  domEl("tutorHashropeMetaBtn")?.addEventListener("click", () => {
    appState.tutorHashropeOpen = !appState.tutorHashropeOpen;
    domEl("tutorHashropePopover")?.classList.toggle("hidden", !appState.tutorHashropeOpen);
    domEl("tutorHashropeMetaBtn")?.setAttribute("aria-expanded", String(appState.tutorHashropeOpen));
    renderTutorHashropeMeta();
    syncTutorSheetChrome(appState.tutorHashropeOpen ? "tutorHashropePopover" : "");
  });
  domEl("tutorHashropeCloseBtn")?.addEventListener("click", () => {
    appState.tutorHashropeOpen = false;
    domEl("tutorHashropePopover")?.classList.add("hidden");
    domEl("tutorHashropeMetaBtn")?.setAttribute("aria-expanded", "false");
    syncTutorSheetChrome();
  });

  domEl("tutorNotifBtn")?.addEventListener("click", () => {
    appState.tutorNotifOpen = !appState.tutorNotifOpen;
    renderTutorAlertsUi();
  });
  domEl("tutorNotifCloseBtn")?.addEventListener("click", () => {
    appState.tutorNotifOpen = false;
    renderTutorAlertsUi();
  });

  domEl("tutorRemindCloseBtn")?.addEventListener("click", () => {
    appState.tutorRemindOpen = false;
    renderTutorRemindPopover();
  });
  domEl("tutorShareCloseBtn")?.addEventListener("click", () => {
    appState.tutorShareOpen = false;
    renderTutorSharePopover();
  });

  domEl("tutorSplitToggleBtn")?.addEventListener("click", () => {
    appState.tutorSplitOpen = !appState.tutorSplitOpen;
    renderTutorSplitPane();
  });
  domEl("tutorSplitCloseBtn")?.addEventListener("click", () => {
    appState.tutorSplitOpen = false;
    renderTutorSplitPane();
  });

  const syncActionsScrollCue = () => {
    const menu = domEl("tutorActionsMoreMenu");
    if (!menu || menu.classList.contains("hidden")) {
      menu?.classList.remove("has-more-below");
      return;
    }
    const moreBelow = menu.scrollHeight - menu.scrollTop - menu.clientHeight > 6;
    menu.classList.toggle("has-more-below", moreBelow);
  };

  domEl("tutorActionsMoreMenu")?.addEventListener("scroll", syncActionsScrollCue, { passive: true });
  window.addEventListener("resize", () => {
    if (appState.tutorActionsMoreOpen) syncActionsScrollCue();
  });

  const closeActionsMenu = () => {
    appState.tutorActionsMoreOpen = false;
    const menu = domEl("tutorActionsMoreMenu");
    menu?.classList.add("hidden");
    menu?.classList.remove("has-more-below");
    domEl("tutorActionsBackdrop")?.classList.add("hidden");
    domEl("tutorActionsMoreBtn")?.setAttribute("aria-expanded", "false");
  };

  domEl("tutorActionsMoreBtn")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    appState.tutorActionsMoreOpen = !appState.tutorActionsMoreOpen;
    const menu = domEl("tutorActionsMoreMenu");
    menu?.classList.toggle("hidden", !appState.tutorActionsMoreOpen);
    domEl("tutorActionsBackdrop")?.classList.toggle("hidden", !appState.tutorActionsMoreOpen);
    domEl("tutorActionsMoreBtn")?.setAttribute("aria-expanded", String(appState.tutorActionsMoreOpen));
    if (appState.tutorActionsMoreOpen && menu) {
      menu.scrollTop = 0;
      requestAnimationFrame(syncActionsScrollCue);
    } else {
      menu?.classList.remove("has-more-below");
    }
  });
  domEl("tutorActionsBackdrop")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    closeActionsMenu();
  });
  domEl("tutorActionsCloseBtn")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    closeActionsMenu();
    domEl("tutorActionsMoreBtn")?.focus();
  });
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (appState.tutorActionsMoreOpen) {
      closeActionsMenu();
      domEl("tutorActionsMoreBtn")?.focus();
      return;
    }
    if (syncTutorSheetChrome()) {
      closeAllTutorSheets();
    }
  });
  document.addEventListener("click", (e: any) => {
    const wrap = domEl("tutorActionsMoreWrap");
    if (appState.tutorActionsMoreOpen && wrap && !wrap.contains(e.target)) {
      closeActionsMenu();
    }
  });

  domEl("tutorMenuRoutingBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorRoutingOpen = true;
    domEl("tutorRoutingPopover")?.classList.remove("hidden");
    domEl("tutorRoutingBtn")?.setAttribute("aria-expanded", "true");
    renderTutorRoutingPopover();
    syncTutorSheetChrome("tutorRoutingPopover");
  });
  domEl("tutorMenuLibraryBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorLibraryOpen = true;
    renderTutorLibraryHub();
  });
  domEl("tutorMenuNotifBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorNotifOpen = true;
    renderTutorAlertsUi();
  });

  const tutorComposerEl = domEl("tutorComposer");
  const toolsToggleBtn = domEl("tutorComposerToolsBtn");
  const toolsSummaryEl = domEl("tutorComposerToolsSummary");
  const updateComposerToolsSummary = () => {
    if (!toolsSummaryEl) return;
    const scopeEl = domEl("tutorTopicScope") as HTMLSelectElement | null;
    const artEl = domEl("tutorArtifactModeCheck") as HTMLInputElement | null;
    const visEl = domEl("tutorVisualArtifactCheck") as HTMLInputElement | null;
    const toolEl = domEl("tutorToolsCheck") as HTMLInputElement | null;
    const bgEl = domEl("tutorBgModeCheck") as HTMLInputElement | null;
    const selectedLabel = scopeEl?.value
      ? (scopeEl.selectedOptions?.[0]?.textContent || scopeEl.value).trim()
      : "";
    toolsSummaryEl.textContent = formatComposerToolsSummary({
      topicScope: selectedLabel,
      artifactMode: Boolean(artEl?.checked),
      visualArtifacts: Boolean(visEl?.checked),
      toolSearch: Boolean(toolEl?.checked),
      background: Boolean(bgEl?.checked),
    });
  };
  toolsToggleBtn?.addEventListener("click", () => {
    if (!tutorComposerEl) return;
    const isOpen = tutorComposerEl.classList.toggle("tools-open");
    toolsToggleBtn.setAttribute("aria-expanded", String(isOpen));
    toolsToggleBtn.textContent = isOpen ? "− Hide Tools" : "+ Tools";
    updateComposerToolsSummary();
  });
  for (const id of [
    "tutorTopicScope",
    "tutorArtifactModeCheck",
    "tutorVisualArtifactCheck",
    "tutorToolsCheck",
    "tutorBgModeCheck",
  ]) {
    domEl(id)?.addEventListener("change", updateComposerToolsSummary);
  }
  updateComposerToolsSummary();

  domEl("tutorBriefBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.homeBriefExpanded = !appState.homeBriefExpanded;
    safeSet(HOME_BRIEF_EXPANDED_KEY, appState.homeBriefExpanded ? "1" : "0");
    renderMorningBriefCard("home");
    domEl("homeBriefStrip")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  domEl("tutorPinThreadBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId);
    if (!active) return;
    active.pinned = !active.pinned;
    saveProjectThreads(threads, active.id);
    renderTutorAll();
  });
  const populateOrgBox = (thread: any) => {
    if (!thread) return;
    const setVal = (id: string, val: string) => {
      const el = domEl(id) as HTMLInputElement | null;
      if (el) el.value = val;
    };
    setVal("tutorChatOrgThreadId", String(thread.id || ""));
    setVal("tutorChatOrgTitleInput", String(thread.title || ""));
    setVal("tutorChatOrgSubjectInput", String(thread.subject || ""));
    setVal("tutorChatOrgFolderInput", String(thread.folder || ""));
    setVal("tutorChatOrgTagsInput", Array.isArray(thread.tags) ? thread.tags.join(", ") : String(thread.tags || ""));
    setVal("tutorChatOrgNotesInput", String(thread.notes || thread.quickNote || ""));
    const pinChk = domEl("tutorChatOrgPinnedCheck") as HTMLInputElement | null;
    if (pinChk) pinChk.checked = Boolean(thread.pinned);
    const archChk = domEl("tutorChatOrgArchivedCheck") as HTMLInputElement | null;
    if (archChk) archChk.checked = Boolean(thread.archived);
  };
  domEl("tutorOrganizeThreadBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    const box = domEl("tutorChatOrganizeBox");
    if (!box) return;
    const willOpen = !appState.tutorLibraryOpen || box.classList.contains("hidden");
    appState.tutorChatOrgOpen = willOpen;
    if (willOpen) {
      appState.tutorLibraryOpen = true;
      renderTutorLibraryHub();
      const { threads, activeId } = getTutorThreadsState();
      populateOrgBox(threads.find((t: any) => t.id === activeId));
      box.classList.remove("hidden");
      box.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    } else {
      box.classList.add("hidden");
    }
    domEl("tutorOrganizeThreadBtn")?.setAttribute("aria-expanded", String(willOpen));
  });
  domEl("tutorChatOrgSaveBtn")?.addEventListener("click", () => {
    const { threads, activeId } = getTutorThreadsState();
    const targetId = String((domEl("tutorChatOrgThreadId") as HTMLInputElement | null)?.value || activeId || "");
    const target = threads.find((t: any) => t.id === targetId);
    if (!target) return;
    const getVal = (id: string) => String((domEl(id) as HTMLInputElement | null)?.value || "").trim();
    const titleVal = getVal("tutorChatOrgTitleInput");
    if (titleVal) target.title = titleVal;
    target.subject = getVal("tutorChatOrgSubjectInput");
    target.folder = getVal("tutorChatOrgFolderInput");
    const rawTags = getVal("tutorChatOrgTagsInput");
    target.tags = rawTags ? rawTags.split(",").map(s => s.trim()).filter(Boolean) : [];
    target.notes = getVal("tutorChatOrgNotesInput");
    target.pinned = Boolean((domEl("tutorChatOrgPinnedCheck") as HTMLInputElement | null)?.checked);
    target.archived = Boolean((domEl("tutorChatOrgArchivedCheck") as HTMLInputElement | null)?.checked);
    target.updatedAt = new Date().toISOString();
    saveProjectThreads(threads, target.id);
    const status = domEl("tutorChatOrgStatus");
    if (status) {
      status.textContent = "Saved.";
      status.classList.remove("hidden");
    }
    renderTutorAll();
  });
  domEl("tutorRemindBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorRemindOpen = !appState.tutorRemindOpen;
    renderTutorRemindPopover();
  });
  domEl("tutorShareBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorShareOpen = !appState.tutorShareOpen;
    renderTutorSharePopover();
  });
  domEl("tutorToggleSideBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    appState.tutorSideOpen = !appState.tutorSideOpen;
    domEl("tutorSideDrawer")?.classList.toggle("hidden", !appState.tutorSideOpen);
    domEl("tutorToggleSideBtn")?.setAttribute("aria-expanded", String(appState.tutorSideOpen));
  });
  domEl("tutorForkThreadBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId);
    if (!active) return;
    const forkId = makeThreadUid("fork");
    const clonedNodes = getActiveThreadNodes(active).map((n: any) => ({ ...n }));
    threads.push({
      ...active,
      id: forkId,
      role: "worker",
      isCoordinator: false,
      title: `${active.title || "Thread"} (Fork)`,
      nodes: clonedNodes,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    saveProjectThreads(threads, forkId);
    renderTutorAll();
  });
  domEl("tutorResolveBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId);
    if (!active || active.isCoordinator || active.role === "coordinator") return;
    active.resolved = !active.resolved;
    saveProjectThreads(threads, active.id);
    renderTutorAll();
  });
  const triggerSynthesize = () => {
    closeActionsMenu();
    const { threads } = getTutorThreadsState();
    const coord = threads.find((t: any) => t.role === "coordinator" || t.isCoordinator) || threads[0];
    if (!coord) return;
    saveProjectThreads(threads, coord.id);
    renderTutorAll();
    const workers = threads.filter((t: any) => t.id !== coord.id && getActiveThreadNodes(t).length > 0);
    const summaryPrompt = workers.length
      ? `Synthesize key takeaways and action drills from my ${workers.length} worker thread(s): ${workers.map((w: any) => w.title).join(", ")}.`
      : "Synthesize my active study notes and recent mistakes into a concise revision brief.";
    void tcBridge.executeThreadTurn(coord.id, { prompt: summaryPrompt });
  };
  domEl("tutorSynthesizeBtn")?.addEventListener("click", triggerSynthesize);
  domEl("tutorSlashSynthBtn")?.addEventListener("click", triggerSynthesize);
  domEl("tutorExportThreadBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId) || threads[0];
    if (!active) return;
    const md = [
      `# ${active.title || active.id}`,
      "",
      ...getActiveThreadNodes(active).map((n: any) => `### ${n.role === "user" ? "You" : "AI Tutor"}\n\n${n.text || ""}\n`),
    ].join("\n");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${String(active.title || "thread").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  });

  ["Preview", "Source", "Runner", "Code"].forEach(label => {
    domEl(`artMode${label}Btn`)?.addEventListener("click", () => {
      appState.tutorArtifactMode = label.toLowerCase();
      renderArtifactWorkspace();
    });
  });

  domEl("tutorBackToCoordBtn")?.addEventListener("click", () => {
    const threads = loadProjectThreads();
    const coord = threads.find((t: any) => t.role === "coordinator" || t.isCoordinator) || threads[0];
    if (coord) {
      saveProjectThreads(threads, coord.id);
      renderTutorAll();
    }
  });
  domEl("tutorRemoveWorkerBtn")?.addEventListener("click", () => {
    deleteChatThreadById();
  });
  domEl("tutorDeleteChatMenuBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    deleteChatThreadById();
  });
  if (typeof window !== "undefined") {
    window.addEventListener("ai-kb-delete-thread", (ev: Event) => {
      const ce = ev as CustomEvent<{ threadId?: string }>;
      if (ce?.detail?.threadId) {
        deleteChatThreadById(ce.detail.threadId);
      }
    });
  }

  domEl("tutorOverviewFilter")?.addEventListener("click", (e: any) => {
    const btn = e.target?.closest?.("button[data-filter]");
    if (!btn?.dataset?.filter) return;
    appState.tutorOverviewFilter = btn.dataset.filter;
    domEl("tutorOverviewFilter")?.querySelectorAll("button[data-filter]").forEach((b: any) => {
      const active = b.dataset.filter === appState.tutorOverviewFilter;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    renderTutorSidebar();
  });

  domEl("tutorSidebarOpenLibBtn")?.addEventListener("click", () => {
    appState.tutorLibraryOpen = true;
    renderTutorLibraryHub();
  });

  domEl("tutorToggleMemBtn")?.addEventListener("click", () => {
    const wrap = domEl("tutorMemEditorWrap");
    const ta = domEl("tutorMemTextarea") as HTMLTextAreaElement | null;
    if (!wrap) return;
    const willOpen = wrap.classList.contains("hidden");
    wrap.classList.toggle("hidden", !willOpen);
    domEl("tutorToggleMemBtn")?.setAttribute("aria-expanded", String(willOpen));
    if (willOpen && ta) ta.value = loadProjectMemory();
  });
  domEl("tutorSaveMemBtn")?.addEventListener("click", () => {
    const ta = domEl("tutorMemTextarea") as HTMLTextAreaElement | null;
    saveProjectMemory(ta?.value || "");
    domEl("tutorMemEditorWrap")?.classList.add("hidden");
    domEl("tutorToggleMemBtn")?.setAttribute("aria-expanded", "false");
    renderTutorSidebar();
  });
  domEl("tutorClearMemBtn")?.addEventListener("click", () => {
    const ta = domEl("tutorMemTextarea") as HTMLTextAreaElement | null;
    if (ta) ta.value = "";
    saveProjectMemory("");
    renderTutorSidebar();
  });

  domEl("tutorToggleInstBtn")?.addEventListener("click", () => {
    const wrap = domEl("tutorInstEditorWrap");
    const ta = domEl("tutorInstTextarea") as HTMLTextAreaElement | null;
    if (!wrap) return;
    const willOpen = wrap.classList.contains("hidden");
    wrap.classList.toggle("hidden", !willOpen);
    domEl("tutorToggleInstBtn")?.setAttribute("aria-expanded", String(willOpen));
    if (willOpen && ta) ta.value = loadProjectInstructions();
  });
  domEl("tutorSaveInstBtn")?.addEventListener("click", () => {
    const ta = domEl("tutorInstTextarea") as HTMLTextAreaElement | null;
    saveProjectInstructions(ta?.value || "");
    domEl("tutorInstEditorWrap")?.classList.add("hidden");
    domEl("tutorToggleInstBtn")?.setAttribute("aria-expanded", "false");
    renderTutorSidebar();
  });
  domEl("tutorResetInstBtn")?.addEventListener("click", () => {
    saveProjectInstructions("");
    const ta = domEl("tutorInstTextarea") as HTMLTextAreaElement | null;
    if (ta) ta.value = DEFAULT_PROJECT_INST;
    renderTutorSidebar();
  });

  domEl("tutorExportJsonBtn")?.addEventListener("click", () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      threads: loadProjectThreads(),
      memory: loadProjectMemory(),
      instructions: loadProjectInstructions(),
      artifacts: loadCustomArtifacts(),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ai-kb-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    setBannerNotice("tutorBackupNotice", "Workspace JSON exported.", "ok");
  });
  domEl("tutorImportJsonBtn")?.addEventListener("click", () => {
    (domEl("tutorImportJsonInput") as HTMLInputElement | null)?.click();
  });
  domEl("tutorImportJsonInput")?.addEventListener("change", async (e: any) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (Array.isArray(parsed?.threads)) saveProjectThreads(parsed.threads);
      if (typeof parsed?.memory === "string") saveProjectMemory(parsed.memory);
      if (typeof parsed?.instructions === "string") saveProjectInstructions(parsed.instructions);
      if (Array.isArray(parsed?.artifacts)) saveCustomArtifacts(parsed.artifacts);
      renderTutorAll();
      setBannerNotice("tutorBackupNotice", "Workspace JSON imported.", "ok");
    } catch {
      setBannerNotice("tutorBackupNotice", "Invalid workspace JSON file.", "err");
    }
  });

  domEl("tutorCloseBatchBtn")?.addEventListener("click", () => {
    appState.tutorBatchOpen = false;
    domEl("tutorBatchPanel")?.classList.add("hidden");
  });
  domEl("tutorSlashBtwBtn")?.addEventListener("click", () => {
    appState.tutorSideOpen = !appState.tutorSideOpen;
    domEl("tutorSideDrawer")?.classList.toggle("hidden", !appState.tutorSideOpen);
  });
  domEl("tutorCloseSideBtn")?.addEventListener("click", () => {
    appState.tutorSideOpen = false;
    domEl("tutorSideDrawer")?.classList.add("hidden");
    domEl("tutorToggleSideBtn")?.setAttribute("aria-expanded", "false");
  });
  const btwToggleWrap = domEl("tutorBtwModeToggle");
  if (btwToggleWrap && !btwToggleWrap.dataset.bound) {
    btwToggleWrap.dataset.bound = "1";
    const syncBtwModeUi = (ephemeral: boolean) => {
      appState.tutorBtwEphemeral = ephemeral;
      btwToggleWrap.querySelectorAll("button[data-btw-mode]").forEach((el: Element) => {
        const btn = el as HTMLButtonElement;
        const isActive = (btn.dataset.btwMode === "ephemeral") === ephemeral;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      });
      const hintEl = domEl("tutorBtwModeHint");
      if (hintEl) hintEl.textContent = ephemeral ? "Ephemeral · Cleared on reload" : "Saved on this thread";
    };
    syncBtwModeUi(Boolean(appState.tutorBtwEphemeral));
    btwToggleWrap.querySelectorAll("button[data-btw-mode]").forEach((el: Element) => {
      const btn = el as HTMLButtonElement;
      btn.addEventListener("click", () => {
        const ephemeral = btn.dataset.btwMode === "ephemeral";
        safeSet(PROJECT_BTW_MODE_KEY, ephemeral ? "1" : "0");
        syncBtwModeUi(ephemeral);
      });
    });
  }
  const deployToggleBtn = domEl("tutorDeployToggleBtn");
  const deployBody = domEl("tutorDeployBody");
  const deployTabs = domEl("tutorDeployTabs");
  const renderDeployTemplate = (platformId: string) => {
    const templates = (appState.deployTemplates || {}) as Record<
      string,
      { summary?: string; quickCommand?: string; content?: string }
    >;
    const tpl = templates[platformId] || templates.docker_compose;
    if (!tpl) return;
    appState.deployPlatformId = platformId;
    const sumEl = domEl("tutorDeployPlatformSummary");
    const cmdEl = domEl("tutorDeployQuickCmd");
    const codeEl = domEl("tutorDeployCodeBlock");
    if (sumEl) sumEl.textContent = tpl.summary || "";
    if (cmdEl) cmdEl.textContent = tpl.quickCommand || "";
    if (codeEl) codeEl.textContent = tpl.content || "";
    deployTabs?.querySelectorAll("button[data-deploy-platform]").forEach((el: Element) => {
      const btn = el as HTMLButtonElement;
      const isActive = btn.dataset.deployPlatform === platformId;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });
  };
  if (deployToggleBtn && deployBody && !deployToggleBtn.dataset.bound) {
    deployToggleBtn.dataset.bound = "1";
    const summaryEl = domEl("tutorDeploySummary");
    const tplCount = Object.keys((appState.deployTemplates || {}) as Record<string, unknown>).length;
    if (summaryEl && tplCount > 0) summaryEl.textContent = `${tplCount} deployment templates ready`;
    deployToggleBtn.addEventListener("click", () => {
      appState.deployOpen = !appState.deployOpen;
      deployBody.classList.toggle("hidden", !appState.deployOpen);
      deployToggleBtn.setAttribute("aria-expanded", String(appState.deployOpen));
      deployToggleBtn.textContent = appState.deployOpen ? "Hide Templates" : "Show Templates";
      if (appState.deployOpen) renderDeployTemplate(String(appState.deployPlatformId || "docker_compose"));
    });
  }
  if (deployTabs && !deployTabs.dataset.bound) {
    deployTabs.dataset.bound = "1";
    deployTabs.querySelectorAll("button[data-deploy-platform]").forEach((el: Element) => {
      const btn = el as HTMLButtonElement;
      btn.addEventListener("click", () => {
        renderDeployTemplate(String(btn.dataset.deployPlatform || "docker_compose"));
      });
    });
  }
  const bgCheck = domEl("tutorBgModeCheck") as HTMLInputElement | null;
  if (bgCheck && !bgCheck.dataset.bound) {
    bgCheck.dataset.bound = "1";
    bgCheck.checked = Boolean(appState.tutorBgMode);
    bgCheck.addEventListener("change", () => {
      appState.tutorBgMode = Boolean(bgCheck.checked);
      safeSet(PROJECT_BG_MODE_KEY, appState.tutorBgMode ? "1" : "0");
    });
  }
  const visualCheck = domEl("tutorVisualArtifactCheck") as HTMLInputElement | null;
  if (visualCheck && !visualCheck.dataset.bound) {
    visualCheck.dataset.bound = "1";
    visualCheck.checked = Boolean(appState.tutorVisualArtifacts);
    visualCheck.addEventListener("change", () => {
      appState.tutorVisualArtifacts = Boolean(visualCheck.checked);
      safeSet(PROJECT_VISUAL_ARTIFACTS_KEY, appState.tutorVisualArtifacts ? "1" : "0");
      if (appState.tutorContextOpen) {
        void tcBridge.refreshContextInspector();
      }
    });
  }
  updateComposerToolsSummary();
  let voiceStream: MediaStream | null = null;
  let voiceMuted = false;
  const syncVoiceUi = (active: boolean, statusText?: string) => {
    appState.tutorVoiceActive = active;
    domEl("tutorVoiceBtn")?.setAttribute("aria-pressed", String(active));
    domEl("tutorVoiceBar")?.classList.toggle("hidden", !active);
    const muteBtn = domEl("tutorVoiceMuteBtn");
    if (muteBtn) {
      muteBtn.setAttribute("aria-pressed", String(voiceMuted));
      muteBtn.textContent = voiceMuted ? "Unmute Mic" : "Mute Mic";
    }
    const stateEl = domEl("tutorVoiceStateText");
    if (stateEl && statusText) stateEl.textContent = statusText;
  };
  const stopVoiceSession = () => {
    voiceStream?.getTracks().forEach(t => t.stop());
    voiceStream = null;
    voiceMuted = false;
    syncVoiceUi(false, "Voice idle");
  };
  domEl("tutorVoiceBtn")?.addEventListener("click", async () => {
    if (appState.tutorVoiceActive) {
      stopVoiceSession();
      return;
    }
    voiceMuted = false;
    syncVoiceUi(true, "Requesting microphone...");
    if (!navigator.mediaDevices?.getUserMedia) {
      syncVoiceUi(true, "Voice ready (mic unavailable in this browser)");
      return;
    }
    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      syncVoiceUi(true, "Mic active (preview only — no live voice transport attached)");
    } catch {
      syncVoiceUi(true, "Microphone access blocked — text input active");
    }
  });
  domEl("tutorVoiceMuteBtn")?.addEventListener("click", () => {
    voiceMuted = !voiceMuted;
    voiceStream?.getAudioTracks().forEach(t => {
      t.enabled = !voiceMuted;
    });
    syncVoiceUi(
      Boolean(appState.tutorVoiceActive),
      voiceMuted
        ? "Microphone muted"
        : voiceStream
          ? "Mic active (preview only — no live voice transport attached)"
          : "Voice ready (mic muted)"
    );
  });
  domEl("tutorVoiceStopBtn")?.addEventListener("click", () => {
    stopVoiceSession();
  });
  domEl("tutorSlashDispatchBtn")?.addEventListener("click", () => {
    appState.tutorBatchOpen = !appState.tutorBatchOpen;
    domEl("tutorBatchPanel")?.classList.toggle("hidden", !appState.tutorBatchOpen);
  });
  domEl("tutorSlashWebBtn")?.addEventListener("click", () => {
    if (inputBox) {
      inputBox.value = inputBox.value.startsWith("/web ") ? inputBox.value : `/web ${inputBox.value}`.trimEnd() + " ";
      inputBox.focus();
    }
  });
  domEl("tutorSlashCodeBtn")?.addEventListener("click", () => {
    appState.tutorArtifactMode = "code";
    renderArtifactWorkspace();
    void syncCodingWorkbench();
    if (inputBox) {
      if (!inputBox.value.trim()) inputBox.value = "/code ";
      inputBox.focus();
    }
  });
  domEl("tutorPlanModeBtn")?.addEventListener("click", () => {
    tcBridge.setPlanMode(!appState.tutorPlanMode);
  });
  domEl("tutorPlanExitBtn")?.addEventListener("click", () => {
    tcBridge.setPlanMode(false);
  });
  domEl("tutorSlashContextBtn")?.addEventListener("click", () => {
    setContextPopoverOpen(!appState.tutorContextOpen);
  });
  domEl("tutorContextBudgetMeta")?.addEventListener("click", () => {
    setContextPopoverOpen(!appState.tutorContextOpen);
  });
  domEl("tutorContextRefreshBtn")?.addEventListener("click", () => {
    void tcBridge.refreshContextInspector();
  });
  domEl("tutorContextCloseBtn")?.addEventListener("click", () => {
    setContextPopoverOpen(false);
  });
  domEl("tutorSlashCompactBtn")?.addEventListener("click", () => {
    setContextPopoverOpen(true);
    const focusInp = domEl("tutorCompactFocusInput") as HTMLInputElement | null;
    if (focusInp) focusInp.focus();
  });
  domEl("tutorCompactRunBtn")?.addEventListener("click", () => {
    const focusInp = domEl("tutorCompactFocusInput") as HTMLInputElement | null;
    void runManualCompaction(focusInp?.value || "");
  });
  domEl("tutorCompactFocusInput")?.addEventListener("keydown", (e: any) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runManualCompaction(e.target?.value || "");
    }
  });
  domEl("tutorSlashRewindBtn")?.addEventListener("click", () => {
    setRewindPopoverOpen(!appState.tutorRewindOpen);
  });
  domEl("tutorRewindCloseBtn")?.addEventListener("click", () => {
    setRewindPopoverOpen(false);
  });
  domEl("tutorRewindCaptureBtn")?.addEventListener("click", async () => {
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId) || threads[0];
    if (!active) return;
    const cp = await captureTurnCheckpoint(active, "Manual checkpoint");
    if (cp) {
      await refreshRewindCheckpoints();
      setBannerNotice("tutorRewindStatusNotice", `Saved checkpoint #${cp.turnIndex}.`, "ok");
    }
  });
  domEl("tutorRewindClearBtn")?.addEventListener("click", () => {
    setRewindPopoverOpen(false);
    clearActiveThreadWithUndo();
  });
  domEl("tutorUndoClearBtn")?.addEventListener("click", () => {
    undoClearActiveThread();
  });
  domEl("tutorUndoClearDismissBtn")?.addEventListener("click", () => {
    appState.tutorClearUndoBuffer = null;
    appState.tutorDeletedThreadUndoBuffer = null;
    renderUndoClearBanner();
  });

  // Category 2: Code Intelligence, Security, Stack Review, Ship & Goal Loop bindings
  domEl("tutorCodeIntelCloseBtn")?.addEventListener("click", () => setCodeIntelPopoverOpen(false));
  domEl("tutorSlashLspBtn")?.addEventListener("click", () => {
    setCodeIntelPopoverOpen(!(appState.tutorCodeIntelOpen && appState.tutorCodeIntelTab === "lsp"), "lsp");
  });
  domEl("tutorSlashGoalBtn")?.addEventListener("click", () => {
    setCodeIntelPopoverOpen(!(appState.tutorCodeIntelOpen && appState.tutorCodeIntelTab === "ship"), "ship");
  });
  domEl("tutorSlashSecurityBtn")?.addEventListener("click", () => {
    const willOpen = !(appState.tutorCodeIntelOpen && appState.tutorCodeIntelTab === "security");
    setCodeIntelPopoverOpen(willOpen, "security");
  });
  domEl("tutorSlashShipBtn")?.addEventListener("click", () => {
    const willOpen = !(appState.tutorCodeIntelOpen && appState.tutorCodeIntelTab === "ship");
    setCodeIntelPopoverOpen(willOpen, "ship");
  });
  document.querySelectorAll("button[data-intel-tab]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const t = String(btn.dataset.intelTab || "lsp") as "lsp" | "security" | "stack" | "ship" | "stratum";
      setCodeIntelTab(t);
    });
  });
  domEl("intelStratumRefreshBtn")?.addEventListener("click", () => void refreshStratumMemoryView(true));
  domEl("intelStratumNoteForm")?.addEventListener("submit", async (e: Event) => {
    e.preventDefault();
    const kindSel = domEl("intelStratumKindSelect") as HTMLSelectElement | null;
    const titleInp = domEl("intelStratumTitleInput") as HTMLInputElement | null;
    const contentInp = domEl("intelStratumContentInput") as HTMLInputElement | null;
    const noticeEl = domEl("intelStratumNotice");
    const title = String(titleInp?.value || "").trim();
    const content = String(contentInp?.value || "").trim();
    if (!title || !content) return;
    const sid = String(appState.codingActiveSessionId || "").trim();
    const resp = await fetch(resolveSiteUrl("api/coding/stratum/notes"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        sessionId: sid,
        note: {
          kind: kindSel?.value || "root_cause",
          title,
          content,
        },
      }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => null);
    if (!resp || !resp.ok || !data?.ok) {
      if (noticeEl) {
        noticeEl.textContent = data?.error || "Note rejected by provenance gate.";
        noticeEl.classList.remove("hidden");
      }
      await refreshStratumMemoryView(false, true);
      return;
    }
    if (titleInp) titleInp.value = "";
    if (contentInp) contentInp.value = "";
    await refreshStratumMemoryView(false);
  });
  domEl("intelLspRefreshCfgBtn")?.addEventListener("click", () => void refreshLspConfig());
  domEl("intelLspSymbolsBtn")?.addEventListener("click", () => void runLspSymbols());
  domEl("intelLspHoverBtn")?.addEventListener("click", () => void runLspPointAction("hover"));
  domEl("intelLspDefBtn")?.addEventListener("click", () => void runLspPointAction("definition"));
  domEl("intelLspRefsBtn")?.addEventListener("click", () => void runLspPointAction("references"));
  domEl("intelLspRenamePreviewBtn")?.addEventListener("click", () => void runLspRename(true));
  domEl("intelLspRenameApplyBtn")?.addEventListener("click", () => void runLspRename(false));

  domEl("intelSecScanDiffBtn")?.addEventListener("click", () => void runSecurityAuditView("diff"));
  domEl("intelSecScanAllBtn")?.addEventListener("click", () => void runSecurityAuditView(appState.codingActiveSessionId ? "worktree" : "repo"));

  domEl("intelStackRefreshBtn")?.addEventListener("click", () => void refreshBranchStackView());
  domEl("intelReviewCommentForm")?.addEventListener("submit", async (e: Event) => {
    e.preventDefault();
    const sid = String(appState.codingActiveSessionId || "").trim();
    if (!sid) {
      const sEl = domEl("intelStackSummary");
      if (sEl) sEl.textContent = "Create or select a coding worktree session to post inline review comments.";
      return;
    }
    const pInp = domEl("intelCommentPathInput") as HTMLInputElement | null;
    const lInp = domEl("intelCommentLineInput") as HTMLInputElement | null;
    const sevSel = domEl("intelCommentSevSelect") as HTMLSelectElement | null;
    const bInp = domEl("intelCommentBodyInput") as HTMLInputElement | null;
    const body = String(bInp?.value || "").trim();
    if (!pInp?.value.trim() || !body) return;
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/review-comments`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        path: pInp.value.trim(),
        line: Number(lInp?.value) || 1,
        severity: sevSel?.value || "suggestion",
        body,
      }),
    }).catch(() => null);
    if (resp?.ok) {
      if (bInp) bInp.value = "";
      await refreshBranchStackView();
    }
  });

  domEl("intelShipRunBtn")?.addEventListener("click", () => void runShipChecklistView());
  domEl("intelShipOpenPrBtn")?.addEventListener("click", () => {
    setCodeIntelPopoverOpen(false);
    appState.tutorArtifactMode = "code";
    renderArtifactWorkspace();
    domEl("codingOpenPrBtn")?.click();
  });

  domEl("intelGoalStartBtn")?.addEventListener("click", () => void startGoalLoop());
  domEl("intelGoalStopBtn")?.addEventListener("click", () => stopGoalLoop("Stopped by user.", true));
  domEl("tutorGoalBannerStopBtn")?.addEventListener("click", () => stopGoalLoop("Stopped by user.", true));
  domEl("tutorGoalOpenBtn")?.addEventListener("click", () => setCodeIntelPopoverOpen(true, "ship"));

  // Category 3: Lifecycle Hooks, Skills & Plugins, Peer-to-Peer Agent Teams bindings
  domEl("tutorExtCloseBtn")?.addEventListener("click", () => setExtPopoverOpen(false));
  domEl("tutorSlashHooksBtn")?.addEventListener("click", () => {
    setExtPopoverOpen(!(appState.tutorExtOpen && appState.tutorExtTab === "hooks"), "hooks");
  });
  domEl("tutorSlashSkillsBtn")?.addEventListener("click", () => {
    setExtPopoverOpen(!(appState.tutorExtOpen && appState.tutorExtTab === "skills"), "skills");
  });
  domEl("tutorSlashTeamBtn")?.addEventListener("click", () => {
    setExtPopoverOpen(!(appState.tutorExtOpen && appState.tutorExtTab === "team"), "team");
  });
  document.querySelectorAll("button[data-ext-tab]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      setExtTab(String(btn.dataset.extTab || "hooks") as "hooks" | "skills" | "team");
    });
  });
  domEl("extHooksReloadBtn")?.addEventListener("click", () => void refreshHooksView());
  domEl("extHookRunBtn")?.addEventListener("click", () => void runHooksTestView());
  domEl("extSkillsRefreshBtn")?.addEventListener("click", () => void refreshSkillsAndPluginsView());
  domEl("extSkillDoctorBtn")?.addEventListener("click", () => void runSkillDoctorView());
  domEl("extPluginEvalBtn")?.addEventListener("click", () => void runPluginEvalView());
  domEl("extTeamRefreshBtn")?.addEventListener("click", () => void refreshTeamStateView());
  domEl("extTeamTaskForm")?.addEventListener("submit", async (ev: Event) => {
    ev.preventDefault();
    const tInp = domEl("extTeamTaskTitleInput") as HTMLInputElement | null;
    const pSel = domEl("extTeamTaskPrioSelect") as HTMLSelectElement | null;
    const title = String(tInp?.value || "").trim();
    if (!title) return;
    await fetch(resolveSiteUrl("api/coding/team/tasks"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title, priority: String(pSel?.value || "normal") }),
    }).catch(() => {});
    if (tInp) tInp.value = "";
    await refreshTeamStateView();
  });
  domEl("extTeamMsgForm")?.addEventListener("submit", async (ev: Event) => {
    ev.preventDefault();
    const fromInp = domEl("extTeamMsgFromInput") as HTMLInputElement | null;
    const toInp = domEl("extTeamMsgToInput") as HTMLInputElement | null;
    const bodyInp = domEl("extTeamMsgBodyInput") as HTMLInputElement | null;
    const body = String(bodyInp?.value || "").trim();
    if (!body) return;
    await fetch(resolveSiteUrl("api/coding/team/messages"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        from: String(fromInp?.value || "coordinator").trim(),
        to: String(toInp?.value || "broadcast").trim(),
        body,
      }),
    }).catch(() => {});
    if (bodyInp) bodyInp.value = "";
    await refreshTeamStateView();
  });
  domEl("extTeamMarkReadBtn")?.addEventListener("click", async () => {
    await fetch(resolveSiteUrl("api/coding/team/messages/read"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ viewerName: "coordinator" }),
    }).catch(() => {});
    await refreshTeamStateView();
  });
  domEl("extTeamDemoPermBtn")?.addEventListener("click", async () => {
    await fetch(resolveSiteUrl("api/coding/team/permissions"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        agentName: "worker-2",
        toolName: "code_exec",
        summary: "Run npm test inside isolated worktree",
        risk: "low",
      }),
    }).catch(() => {});
    await refreshTeamStateView(true);
  });
  domEl("extTeamLeaseForm")?.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    void acquireTeamLeaseFromForm();
  });
  domEl("extTeamMergeDryRunBtn")?.addEventListener("click", () => {
    void runTeamMergeGate(true);
  });
  domEl("extTeamMergeForm")?.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    void runTeamMergeGate(false);
  });

  // Category 4: Execution Security, OS Sandbox, Teleport / Resume & CLI/IDE Bridge bindings
  domEl("tutorSurfaceCloseBtn")?.addEventListener("click", () => setSurfacePopoverOpen(false));
  domEl("tutorSlashSandboxBtn")?.addEventListener("click", () => {
    setSurfacePopoverOpen(!(appState.tutorSurfaceOpen && appState.tutorSurfaceTab === "sandbox"), "sandbox");
  });
  domEl("tutorSlashTeleportBtn")?.addEventListener("click", () => {
    setSurfacePopoverOpen(!(appState.tutorSurfaceOpen && appState.tutorSurfaceTab === "teleport"), "teleport");
  });
  document.querySelectorAll("button[data-surface-tab]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const t = String(btn.dataset.surfaceTab || "sandbox") as "sandbox" | "teleport" | "ide";
      setSurfaceTab(t);
    });
  });
  domEl("surfacePolicyRefreshBtn")?.addEventListener("click", () => void refreshSecurityPolicyView());
  document.querySelectorAll("button[data-perm-mode]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      void updateSecurityPolicy({ mode: String(btn.dataset.permMode || "manual") });
    });
  });
  domEl("surfaceSandboxEnabledChk")?.addEventListener("change", (ev: any) => {
    void updateSecurityPolicy({ sandboxEnabled: Boolean(ev.currentTarget?.checked) });
  });
  domEl("surfaceNetIsolatedChk")?.addEventListener("change", (ev: any) => {
    void updateSecurityPolicy({ networkIsolated: Boolean(ev.currentTarget?.checked) });
  });
  domEl("surfacePreviewForm")?.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    const inp = domEl("surfacePreviewCmdInput") as HTMLInputElement | null;
    if (inp?.value.trim()) void previewCommandPermission(inp.value.trim());
  });
  domEl("surfaceRuleAddForm")?.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    const bucketSel = domEl("surfaceRuleBucketSelect") as HTMLSelectElement | null;
    const ruleInp = domEl("surfaceRuleInput") as HTMLInputElement | null;
    const rule = String(ruleInp?.value || "").trim();
    if (!rule) return;
    const bucket = (bucketSel?.value || "allowRules") as "allowRules" | "askRules" | "denyRules";
    const curPol = appState.tutorPermissionPolicy || {};
    const nextList = Array.from(new Set([...(Array.isArray(curPol[bucket]) ? curPol[bucket] : []), rule]));
    if (ruleInp) ruleInp.value = "";
    void updateSecurityPolicy({ [bucket]: nextList });
  });
  domEl("surfaceTeleportRefreshBtn")?.addEventListener("click", () => void refreshTeleportBundlesView());
  domEl("surfaceTeleportCreateBtn")?.addEventListener("click", () => {
    const tgt = (domEl("surfaceTeleportTargetSelect") as HTMLSelectElement | null)?.value || "cli";
    void createTeleportBundleView(tgt);
  });
  domEl("surfaceResumeForm")?.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    const inp = domEl("surfaceResumeInput") as HTMLInputElement | null;
    if (inp?.value.trim()) void resumeTeleportView(inp.value.trim());
  });
  document.querySelectorAll("button[data-ide-pick]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const ide = String(btn.dataset.idePick || "vscode") === "jetbrains" ? "jetbrains" : "vscode";
      void refreshIdeConfigView(ide);
    });
  });
  document.querySelectorAll("button[data-copy-cli]").forEach((btn: any) => {
    btn.addEventListener("click", (ev: any) => {
      void copyText(String(btn.dataset.copyCli || ""), ev.currentTarget);
    });
  });
  domEl("surfaceIdeCopyBtn")?.addEventListener("click", (ev: any) => {
    const json = String(appState.tutorIdeConfig?.manifestJson || "");
    if (json) void copyText(json, ev.currentTarget);
  });
  domEl("surfaceIdeDownloadBtn")?.addEventListener("click", () => {
    const cfg = appState.tutorIdeConfig;
    if (!cfg?.manifestJson) return;
    const blob = new Blob([cfg.manifestJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aikb-${cfg.ide || "vscode"}-manifest.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  domEl("tutorCopyPromptBtn")?.addEventListener("click", () => {
    const promptVal = String(inputBox?.value || "").trim() || "Summarize my weak study areas and give me 3 practice drills.";
    const grounded = [
      `Instructions:\n${loadProjectInstructions()}`,
      loadProjectMemory() ? `Memory:\n${loadProjectMemory()}` : "",
      `Question:\n${promptVal}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    void copyText(grounded, domEl("tutorCopyPromptBtn"));
  });

  const scopeSel = domEl("tutorTopicScope") as HTMLSelectElement | null;
  if (scopeSel && scopeSel.options.length <= 1) {
    const topics = Array.isArray(DATA?.topics) ? DATA.topics : [];
    for (const t of topics) {
      const key = t?.topic_key || t?.topicKey || t?.key;
      if (!key) continue;
      const opt = document.createElement("option");
      opt.value = String(key);
      opt.textContent = String(t.title || t.topic || key);
      scopeSel.appendChild(opt);
    }
  }
  if (scopeSel && !scopeSel.dataset.ambientBound) {
    scopeSel.dataset.ambientBound = "1";
    scopeSel.addEventListener("change", () => renderAmbientInnerThoughtBar());
  }

  renderTutorAll();
  void refreshSleepFollowupDrafts();
  void resumePendingBackgroundJobs({ forcePollNow: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void resumePendingBackgroundJobs({ forcePollNow: true });
    }
  });
  window.addEventListener("online", () => {
    void resumePendingBackgroundJobs({ forcePollNow: true });
  });
}
