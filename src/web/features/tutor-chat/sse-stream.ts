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
} from "../../core/state.js";
import { copyText, domEl, formatComposerToolsSummary, resolveSiteUrl, setBannerNotice, syncTutorSheetChrome } from "../../core/helpers.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import { isStudyArtifactUri } from "../../../research/mcp/mcp-protocol.js";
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
import { mergeSleepFollowupDrafts, mergeSleepInferences } from "./ambient-gemini.js";
import { extractSseDataLines } from "./sse-error.js";

export function applyToolApprovalToThread(
  thread: any,
  modelNodeId: string,
  incoming: any,
  opts: { clarification?: any; jobId?: string } = {}
): void {
  if (!thread || !incoming) return;
  const pta = incoming?.pendingToolAction || incoming;
  const isCheckpoint = Boolean(
    opts.clarification?.kind === "mcp_reverse_checkpoint" ||
      pta?.kind === "mcp_reverse_checkpoint" ||
      incoming?.kind === "mcp_reverse_checkpoint"
  );
  const isPref = Boolean(
    !isCheckpoint &&
      (opts.clarification?.kind === "preference_choice" ||
        pta?.kind === "preference_choice" ||
        incoming?.kind === "preference_choice" ||
        (Array.isArray(pta?.choiceOptions) && pta.choiceOptions.length >= 2))
  );
  const clar = opts.clarification || incoming?.clarification || {
    kind: isCheckpoint
      ? "mcp_reverse_checkpoint"
      : isPref
        ? "preference_choice"
        : incoming?.kind === "client_tool_request"
          ? "client_tool_request"
          : "mcp_write_approval",
    ...(pta?.checkpointKind || incoming?.checkpointKind
      ? { checkpointKind: String(pta?.checkpointKind || incoming?.checkpointKind) }
      : {}),
    ...(pta?.category || incoming?.category
      ? { category: String(pta?.category || incoming?.category) }
      : {}),
    ...(pta?.localEvpiClarification || incoming?.localEvpiClarification
      ? { localEvpiClarification: true }
      : {}),
    ...(pta?.preferenceKind || incoming?.preferenceKind
      ? { preferenceKind: String(pta?.preferenceKind || incoming?.preferenceKind) }
      : {}),
    ...(pta?.requestedSchema || incoming?.requestedSchema
      ? { requestedSchema: pta?.requestedSchema || incoming?.requestedSchema }
      : {}),
    ...(Array.isArray(pta?.requestedFields) ? { requestedFields: pta.requestedFields } : {}),
    question: pta?.question || incoming?.question || `Approve action "${pta?.toolName || "tool"}"?`,
    detail: pta?.detail || incoming?.detail || pta?.summary || "",
    options: isCheckpoint
      ? ["Submit & Resume", "Decline"]
      : isPref
        ? (pta?.choiceOptions || []).map((o: any) => String(o?.label || o?.id || "").trim()).filter(Boolean).slice(0, 6)
        : [],
    ...(Array.isArray(pta?.choiceOptions) ? { choiceOptions: pta.choiceOptions } : {}),
    modelNodeId: String(modelNodeId || ""),
    pendingToolAction: pta,
  };
  thread.pendingApproval = pta;
  thread.clarification = clar;
  thread.status = "waiting";
  if (opts.jobId || pta?.jobId) {
    thread.bgJobId = String(opts.jobId || pta.jobId || "");
    thread.bgJobStatus = "waiting_approval";
  }
}

export async function consumeChatSseStream(
  resp: Response,
  thread: any,
  modelNode: any,
  opts: { initialText?: string } = {}
): Promise<{ paused: boolean; completed: boolean; receivedError: boolean; streamTruncated: boolean }> {
  if (!resp.body) {
    return { paused: false, completed: false, receivedError: false, streamTruncated: true };
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let fullText = String(opts.initialText || modelNode.text || "");
  let paused = false;
  let completed = false;
  let receivedError = false;
  let lastRenderAt = 0;

  const scheduleRender = (force = false) => {
    const now = Date.now();
    if (!force && now - lastRenderAt < 45) return;
    lastRenderAt = now;
    if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
  };

  const processDataLine = (jsonStr: string) => {
    try {
      const evt = JSON.parse(jsonStr);
        if (evt.meta?.model) modelNode.model = evt.meta.model;
        if (evt.contextBudget) {
          appState.tutorLastServerContextBudget = evt.contextBudget;
          const budgetEl = domEl("tutorContextBudgetMeta");
          const used = Number(evt.contextBudget.usedTokens ?? evt.contextBudget.totalTokens ?? 0);
          const cap = Number(evt.contextBudget.maxTokens ?? evt.contextBudget.budgetTokens ?? 48000);
          if (budgetEl && cap > 0) {
            budgetEl.textContent = `${used.toLocaleString()} / ${cap.toLocaleString()} tok`;
          }
        }
        const sseIsCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
        if (evt.contextBreakdown) {
          appState.tutorContextData = evt.contextBreakdown;
          tcBridge.updateContextBudgetBadge(evt.contextBreakdown);
          if (appState.tutorContextOpen) {
            tcBridge.renderContextInspector({
              breakdown: evt.contextBreakdown,
              repoRules: sseIsCodePack ? appState.tutorRepoRules : null,
            });
          }
        }
        if (sseIsCodePack && evt.repoRules) {
          appState.tutorRepoRules = evt.repoRules;
          if (appState.tutorContextOpen) tcBridge.renderContextInspector({ breakdown: appState.tutorContextData, repoRules: evt.repoRules });
        }
        if (sseIsCodePack && typeof evt.planMode === "boolean" && evt.planMode !== Boolean(appState.tutorPlanMode)) {
          tcBridge.setPlanMode(evt.planMode);
        }
        if (Array.isArray(evt.sourcesAppend) && evt.sourcesAppend.length) {
          const curNodeSources = Array.isArray(modelNode.sources) ? [...modelNode.sources] : [];
          const seen = new Set(curNodeSources.map((s: any) => s?.citeKey || s?.id).filter(Boolean));
          const curGlobal = Array.isArray(appState.tutorActiveSources) ? [...appState.tutorActiveSources] : [];
          const seenGlobal = new Set(curGlobal.map((s: any) => s?.citeKey || s?.id).filter(Boolean));
          for (const src of evt.sourcesAppend) {
            const k = src?.citeKey || src?.id;
            if (k && !seen.has(k)) {
              seen.add(k);
              curNodeSources.push(src);
            }
            if (k && !seenGlobal.has(k)) {
              seenGlobal.add(k);
              curGlobal.push(src);
            }
          }
          modelNode.sources = curNodeSources;
          appState.tutorActiveSources = curGlobal;
        }
        if (evt.toolEvent) {
          const list = Array.isArray(modelNode.toolEvents) ? [...modelNode.toolEvents] : [];
          const te = evt.toolEvent;
          const idx = te.id ? list.findIndex((x: any) => x.id === te.id) : -1;
          if (idx >= 0) list[idx] = { ...list[idx], ...te };
          else list.push(te);
          modelNode.toolEvents = list;
          if (sseIsCodePack && te.codingSessionId) {
            appState.codingActiveSessionId = String(te.codingSessionId);
          }
          if (sseIsCodePack && typeof window !== "undefined" && String(te.name || "").startsWith("code_")) {
            window.dispatchEvent(new CustomEvent("ai-kb-coding-event", { detail: te }));
            if (
              te.name === "code_diagnostics" &&
              te.status === "done" &&
              !te.isError &&
              Number(te.errorCount ?? te.diagnosticCount ?? 0) === 0
            ) {
              const cleanTarget = String(te.path || te.target || "coding").trim();
              if (cleanTarget) markTopicPracticedNow(cleanTarget);
            }
          }
          if (te.status === "done" && isStudyArtifactUri(te.studyResourceUri)) {
            const studyUri = String(te.studyResourceUri);
            const rawArtId = String(te.studyArtifactId || studyUri.replace(/^ui:\/\/study\//i, "") || makeThreadUid("study"));
            const artId = `study_${rawArtId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
            const existingArts = loadCustomArtifacts();
            const existingIdx = existingArts.findIndex((a: { id?: string; resourceUri?: string }) => a?.id === artId || a?.resourceUri === studyUri);
            const entry = {
              ...(existingIdx >= 0 ? existingArts[existingIdx] : {}),
              id: artId,
              title: String(te.studyArtifactTitle || "Interactive Study Artifact"),
              type: "html",
              resourceUri: studyUri,
              studyArtifactId: rawArtId,
              content: "",
              version: existingIdx >= 0 ? Number(existingArts[existingIdx]?.version || 1) + 1 : 1,
              threadId: thread.id,
              isCustom: true,
              updatedAt: new Date().toISOString(),
            };
            const nextArts = existingIdx >= 0
              ? existingArts.map((a: unknown, i: number) => (i === existingIdx ? entry : a))
              : [...existingArts, entry];
            saveCustomArtifacts(nextArts);
            const attachedIds: string[] = Array.isArray(modelNode.artifactIds) ? [...modelNode.artifactIds] : [];
            if (!attachedIds.includes(entry.id)) {
              attachedIds.push(entry.id);
              modelNode.artifactIds = attachedIds;
            }
            appState.tutorArtifactMode = "preview";
            renderArtifactWorkspace(entry.id);
          }
          scheduleRender(true);
        }
        if (evt.chunk) {
          fullText += String(evt.chunk);
          modelNode.text = fullText;
          scheduleRender();
        }
        const incomingApproval = evt.toolApproval || evt.client_tool_request;
        if (incomingApproval) {
          applyToolApprovalToThread(thread, modelNode.id, incomingApproval);
          paused = true;
          replaceThreadInCache(thread);
          tcBridge.renderTutorAll();
        }
        if (Array.isArray(evt.followupDrafts) && evt.followupDrafts.length) {
          mergeSleepFollowupDrafts(evt.followupDrafts);
        }
        if (Array.isArray(evt.inferences) && evt.inferences.length) {
          mergeSleepInferences(evt.inferences);
        }
        if (evt.done) {
          completed = true;
          if (evt.paused) paused = true;
        }
        if (evt.error) {
          receivedError = true;
          fullText += fullText ? `\n\nError: ${evt.error}` : `Error: ${evt.error}`;
          modelNode.text = fullText;
        }
    } catch (parseErr) {
      console.warn("[sse-stream] Skipping malformed SSE frame:", parseErr instanceof Error ? parseErr.message : String(parseErr));
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buf += decoder.decode();
        const flushed = extractSseDataLines(buf, true);
        buf = flushed.remainder;
        for (const jsonStr of flushed.dataLines) {
          processDataLine(jsonStr);
        }
        break;
      }
      buf += decoder.decode(value, { stream: true });
      const drained = extractSseDataLines(buf, false);
      buf = drained.remainder;
      for (const jsonStr of drained.dataLines) {
        processDataLine(jsonStr);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch (releaseErr) {
      console.warn("[sse-stream] reader.releaseLock failed:", releaseErr instanceof Error ? releaseErr.message : String(releaseErr));
    }
  }

  const streamTruncated = !completed && !receivedError && !paused;
  return { paused, completed, receivedError, streamTruncated };
}

