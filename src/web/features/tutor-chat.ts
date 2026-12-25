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
import { escapeHtml } from "../../lib/studio-core.mjs";
import { isStudyArtifactUri } from "../../lib/mcp-protocol-core.mjs";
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
} from "../../lib/project-core.mjs";
import type { StagedChatAttachment } from "../core/types.js";
import {
  buildDeterministicCompactionSummary,
  buildTurnCheckpointRecord,
  computeContextBreakdown,
  computeRewindPreview,
  createClearUndoBuffer,
  evaluateGoalExitCondition,
  getPackFunctionScope,
  isCodeOnlySlashCommand,
  parseGoalCommandArg,
  parseLoopIntervalMs,
  restoreClearedThread,
  splitCodingShellCommand,
} from "../../lib/coding-session-core.mjs";
import { resolvePackManifestById } from "../../lib/packs-core.mjs";
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildLocalStudyStateSnapshot,
  normalizeAuditDecisionEntry,
  recordInterventionFeedback,
} from "../../lib/proactivity-core.mjs";
import { selectAmbientInnerThoughtCue } from "../../lib/sleep-time-compute-core.mjs";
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

export async function callBrowserGeminiGenerate(opts: {
  keys?: string[];
  requestedLevel?: string;
  contents: any[];
  systemInstruction?: string;
  primaryModel?: string;
}): Promise<{ text: string; model: string; thinkingLevel: string }> {
  const keys = Array.isArray(opts.keys) && opts.keys.length ? opts.keys : loadBrowserKeyPool();
  const entries = getOrderedBrowserKeyEntries(keys);
  const model = opts.primaryModel || "gemini-3.5-flash-lite";
  const level = opts.requestedLevel || "HIGH";
  if (!entries.length) {
    throw new Error("No browser Gemini API keys configured.");
  }
  let lastErr: any = null;
  for (const entry of entries) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(entry.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: opts.contents,
            ...(opts.systemInstruction
              ? { systemInstruction: { parts: [{ text: opts.systemInstruction }] } }
              : {}),
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p?.text || "")
          .join("") || "";
      return { text, model, thinkingLevel: level };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Browser Gemini request failed");
}

export async function streamBrowserGeminiChat(opts: {
  keys?: string[];
  contents: any[];
  systemInstruction?: string;
  requestedLevel?: string;
  primaryModel?: string;
  fallbackModels?: string[];
  onMeta?: (meta: { model?: string; thinkingLevel?: string }) => void;
  onChunk?: (text: string) => void;
}): Promise<{ text: string; model: string; thinkingLevel: string }> {
  const keys = Array.isArray(opts.keys) && opts.keys.length ? opts.keys : loadBrowserKeyPool();
  const res = await callBrowserGeminiGenerate({
    keys,
    contents: opts.contents,
    systemInstruction: opts.systemInstruction,
    requestedLevel: opts.requestedLevel,
    primaryModel: opts.primaryModel || opts.fallbackModels?.[0] || "gemini-3.5-flash-lite",
  });
  opts.onMeta?.({ model: res.model, thinkingLevel: res.thinkingLevel });
  if (res.text) opts.onChunk?.(res.text);
  return res;
}

export async function executeBrowserKbTool(
  toolName: string,
  args: any = {},
  options: any = {}
): Promise<{ toolResult: any; citedSources: any[] }> {
  try {
    let endpoint = "api/project/search";
    let body: any = args;
    if (toolName === "read_pack_section") {
      endpoint = "api/project/pack";
      body = { mode: "pack", ...args };
    } else if (toolName === "read_topic_mastery") {
      endpoint = "api/project/pack";
      body = { mode: "mastery", ...args };
    } else if (toolName === "grep_kb_corpus") {
      endpoint = "api/project/grep";
      body = { ...args };
    } else {
      body = {
        query: args?.query || "",
        topicKey: args?.topicKey || options?.topicScope || "",
        subject: args?.subject || "",
        intent: args?.intent || options?.defaultIntent || "tutor",
        outcomeFilter: args?.outcomeFilter || "",
        topK: args?.topK || 5,
        useVectors: Boolean(options?.useVectors),
        filterEnabled: options?.filterEnabled !== false,
      };
    }
    const resp = await fetch(resolveSiteUrl(endpoint), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      return {
        toolResult: data,
        citedSources: Array.isArray(data?.citedSources) ? data.citedSources : [],
      };
    }
  } catch {}
  return { toolResult: { results: [], ok: false }, citedSources: [] };
}

export function ingestModelOutputs(
  thread: any,
  modelNode: any,
  opts: { finalizeStatus?: boolean } = {}
): void {
  if (!thread || !modelNode) return;
  const parsedArts = parseArtifactsFromResponse(modelNode.text || "", makeThreadUid("art"));
  if (Array.isArray(parsedArts) && parsedArts.length) {
    const existing = loadCustomArtifacts();
    const byId = new Map<string, any>(existing.map((a: any) => [a.id, a]));
    const attachedIds: string[] = Array.isArray(modelNode.artifactIds) ? [...modelNode.artifactIds] : [];
    for (const art of parsedArts) {
      const entry = {
        ...art,
        threadId: thread.id,
        isCustom: true,
        updatedAt: new Date().toISOString(),
      };
      byId.set(entry.id, entry);
      if (!attachedIds.includes(entry.id)) attachedIds.push(entry.id);
    }
    saveCustomArtifacts(Array.from(byId.values()));
    modelNode.artifactIds = attachedIds;
    renderArtifactWorkspace(attachedIds[0]);
  }
  if (opts.finalizeStatus) {
    modelNode.isStreaming = false;
    thread.isStreaming = false;
    thread.updatedAt = new Date().toISOString();
    scheduleBoundaryProactiveCheck({
      kind: "chat_turn_complete",
      prevFocusState: "chat_streaming",
      focusOverrides: { chatStreaming: false },
    });
    scheduleSleepFollowupRefresh(8500);
  }
}

let sleepFollowupRefreshTimer: any = null;
let ambientInsightInputTimer: any = null;

export function loadDismissedSleepInferenceIds(): string[] {
  if (Array.isArray(appState.sleepInferenceDismissedIds) && appState.sleepInferenceDismissedIds.length) {
    return appState.sleepInferenceDismissedIds;
  }
  try {
    const parsed = JSON.parse(safeGet(SLEEP_INF_DISMISSED_KEY, "[]"));
    const clean = (Array.isArray(parsed) ? parsed : []).map((x: any) => String(x || "").trim()).filter(Boolean).slice(-60);
    appState.sleepInferenceDismissedIds = clean;
    return clean;
  } catch {
    return [];
  }
}

export function markSleepInferenceHandled(inferenceId: string): string[] {
  const cleanId = String(inferenceId || "").trim();
  const prev = loadDismissedSleepInferenceIds();
  if (!cleanId || prev.includes(cleanId)) return prev;
  const next = [...prev, cleanId].slice(-60);
  appState.sleepInferenceDismissedIds = next;
  safeSet(SLEEP_INF_DISMISSED_KEY, JSON.stringify(next));
  return next;
}

export function mergeSleepInferences(incoming: any[], opts: { replace?: boolean } = {}): void {
  const list = Array.isArray(incoming) ? incoming : [];
  const existing = opts.replace ? [] : Array.isArray(appState.sleepInferences) ? appState.sleepInferences : [];
  const byKey = new Map<string, any>();
  for (const inf of [...list, ...existing]) {
    if (!inf || typeof inf !== "object" || inf.tainted) continue;
    if (!String(inf.insight || "").trim() && !String(inf.title || "").trim()) continue;
    const key = String(inf.id || inf.stateHash || inf.title).trim();
    if (key && !byKey.has(key)) byKey.set(key, inf);
  }
  appState.sleepInferences = Array.from(byKey.values()).slice(0, 24);
}

export function mergeSleepFollowupDrafts(incoming: any[], opts: { replace?: boolean } = {}): void {
  const list = Array.isArray(incoming) ? incoming : [];
  const existing = opts.replace ? [] : Array.isArray(appState.sleepFollowupDrafts) ? appState.sleepFollowupDrafts : [];
  const byKey = new Map<string, any>();
  for (const d of [...list, ...existing]) {
    if (!d || typeof d !== "object" || !d.predictedQuestion || !d.draftAnswer) continue;
    const key = String(d.id || d.predictedQuestion).trim();
    if (key && !byKey.has(key)) byKey.set(key, d);
  }
  appState.sleepFollowupDrafts = Array.from(byKey.values()).slice(0, 24);
}

function handleAmbientInsightAction(outcome: "accepted" | "dismissed", cue: any): void {
  if (!cue || !cue.id) return;
  markSleepInferenceHandled(cue.id);
  const cal = loadLocalProactiveCalibration();
  const nextCal = recordInterventionFeedback(cal, outcome, Date.now());
  saveLocalProactiveCalibration(nextCal);

  const auditEntry = normalizeAuditDecisionEntry({
    candidateId: cue.id,
    title: cue.title || "Prepared Insight",
    source: "inner_thoughts_cue",
    focusState: getClientFocusState(),
    decision: outcome === "accepted" ? "INTERVENE_NOW" : "ABSTAIN",
    netValue: cue.posdpNetValue ?? 0,
    expectedUtility: cue.motivationScore ?? 0,
    interruptionCost: 0.18,
    optionValueOfWaiting: 0.05,
    staleReason: outcome === "accepted" ? "" : "user_dismissed",
    rationale: `User ${outcome} ambient prepared insight (motivation=${Number(cue.motivationScore || 0).toFixed(2)}).`,
    contentHash: cue.contentHash || "",
  });
  saveLocalProactiveAudit(auditEntry);
  void syncProactiveFeedbackToEdge(outcome, auditEntry);

  appState.activeAmbientInsightCue = null;
  renderAmbientInnerThoughtBar();

  if (outcome === "accepted" && cue.suggestedPrompt) {
    const { activeId } = getTutorThreadsState();
    const targetThreadId = String(cue.threadId || activeId || "").trim();
    if (appState.activeMode !== "home") switchMode("home");
    void executeThreadTurn(targetThreadId, { prompt: cue.suggestedPrompt });
  }
}

export function renderAmbientInnerThoughtBar(): void {
  const barEl = domEl("tutorAmbientInsightBar");
  if (!barEl) return;

  if (appState.activeMode !== "home" || appState.tutorVoiceActive) {
    appState.activeAmbientInsightCue = null;
    barEl.classList.add("hidden");
    barEl.setAttribute("data-inference-id", "");
    barEl.innerHTML = "";
    return;
  }

  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find((t: any) => t.id === activeId) || threads[0];
  const nodes = activeThread ? getActiveThreadNodes(activeThread) : [];
  const lastNode = nodes[nodes.length - 1];
  const lastUserNode = [...nodes].reverse().find((n: any) => n?.role === "user");

  if (
    activeThread?.isStreaming ||
    lastNode?.isStreaming ||
    activeThread?.clarification ||
    activeThread?.pendingApproval
  ) {
    appState.activeAmbientInsightCue = null;
    barEl.classList.add("hidden");
    barEl.setAttribute("data-inference-id", "");
    barEl.innerHTML = "";
    return;
  }

  const pack = getActiveDomainPack();
  const domainPackKeywords: string[] = [
    pack?.name,
    pack?.shortLabel,
    ...(Array.isArray(pack?.gmailAlertKeywords) ? pack.gmailAlertKeywords : []),
    ...(Array.isArray(pack?.workspaceSlots)
      ? pack.workspaceSlots.flatMap((s: any) => [
          s?.label,
          s?.subject,
          ...(Array.isArray(s?.keywords) ? s.keywords : []),
        ])
      : []),
  ]
    .map((x: any) => String(x || "").trim())
    .filter(Boolean);

  const scopeSel = domEl("tutorTopicScope") as HTMLSelectElement | null;
  const inputBox = domEl("tutorInputBox") as HTMLTextAreaElement | null;
  const topicScope = String(activeThread?.topicScope || activeThread?.subject || scopeSel?.value || "").trim();
  const shownTexts = nodes
    .filter((n: any) => n && n.role !== "user" && n.text)
    .map((n: any) => String(n.text));

  const evaluation = selectAmbientInnerThoughtCue({
    inferences: appState.sleepInferences || [],
    threadId: activeThread?.id || "",
    topicScope,
    composerText: String(inputBox?.value || ""),
    lastUserText: String(lastUserNode?.text || ""),
    lastAssistantText: String(lastNode?.text || ""),
    domainPackKeywords,
    dismissedIds: loadDismissedSleepInferenceIds(),
    shownTexts,
    focusState: getClientFocusState(),
    calibration: loadLocalProactiveCalibration(),
    recentDecisions: loadLocalProactiveAudit(),
    historySignals: { recentPracticedTopics: loadRecentPracticedTopicsMap() },
  });

  if (evaluation.action !== "SURFACE_CUE" || !evaluation.cue) {
    appState.activeAmbientInsightCue = null;
    barEl.classList.add("hidden");
    barEl.setAttribute("data-inference-id", "");
    barEl.innerHTML = "";
    return;
  }

  const cue = evaluation.cue;
  appState.activeAmbientInsightCue = cue;
  barEl.classList.remove("hidden");
  barEl.setAttribute("data-inference-id", String(cue.id || ""));
  barEl.innerHTML = `
    <div class="tutor-ambient-insight-main">
      <div class="tutor-ambient-head">
        <span class="meta-tag accent">Prepared insight</span>
        <strong class="tutor-ambient-title">${escapeHtml(cue.title)}</strong>
      </div>
      <span class="tutor-ambient-summary">${escapeHtml(cue.insight)}</span>
    </div>
    <div class="tutor-ambient-actions">
      <button type="button" class="tutor-ambient-act-btn" id="tutorAmbientApplyBtn">Explore</button>
      <button type="button" class="tutor-ambient-dismiss-btn" id="tutorAmbientDismissBtn" aria-label="Dismiss prepared insight">Dismiss</button>
    </div>
  `;

  domEl("tutorAmbientApplyBtn")?.addEventListener("click", () => handleAmbientInsightAction("accepted", cue));
  domEl("tutorAmbientDismissBtn")?.addEventListener("click", () => handleAmbientInsightAction("dismissed", cue));
}

export async function refreshSleepFollowupDrafts(opts: { force?: boolean } = {}): Promise<any[]> {
  if (typeof fetch !== "function") return appState.sleepFollowupDrafts || [];
  const canQuery =
    !appState.edgeAuthState?.checked ||
    Boolean(appState.edgeWorkspaceUnlocked) ||
    Boolean(appState.edgeAuthState?.needsBootstrap);
  if (!canQuery) return appState.sleepFollowupDrafts || [];
  const nowMs = Date.now();
  if (!opts.force && nowMs - Number(appState.sleepFollowupLastFetchedMs || 0) < 2500) {
    return appState.sleepFollowupDrafts || [];
  }
  appState.sleepFollowupLastFetchedMs = nowMs;
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    if (!endpoints?.sleepComputeUrl) return appState.sleepFollowupDrafts || [];
    const resp = await edgeRelayAwareFetch(endpoints.sleepComputeUrl, {
      headers: edgeAuthHeaders(),
    });
    if (!resp?.ok) return appState.sleepFollowupDrafts || [];
    const data = await resp.json().catch(() => ({}));
    let updated = false;
    if (Array.isArray(data?.followupDrafts)) {
      mergeSleepFollowupDrafts(data.followupDrafts, { replace: true });
      updated = true;
    }
    if (Array.isArray(data?.inferences)) {
      mergeSleepInferences(data.inferences, { replace: true });
      updated = true;
    }
    if (updated && appState.activeMode === "home") {
      renderTutorConversation();
      renderAmbientInnerThoughtBar();
    }
  } catch {}
  return appState.sleepFollowupDrafts || [];
}

export function scheduleSleepFollowupRefresh(delayMs = 8500): void {
  if (sleepFollowupRefreshTimer) clearTimeout(sleepFollowupRefreshTimer);
  sleepFollowupRefreshTimer = setTimeout(() => {
    sleepFollowupRefreshTimer = null;
    void refreshSleepFollowupDrafts({ force: true });
  }, Math.max(200, Number(delayMs) || 8500));
}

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
): Promise<{ paused: boolean }> {
  if (!resp.body) return { paused: false };
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let fullText = String(opts.initialText || modelNode.text || "");
  let paused = false;
  let lastRenderAt = 0;

  const scheduleRender = (force = false) => {
    const now = Date.now();
    if (!force && now - lastRenderAt < 45) return;
    lastRenderAt = now;
    if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;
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
          updateContextBudgetBadge(evt.contextBreakdown);
          if (appState.tutorContextOpen) {
            renderContextInspector({
              breakdown: evt.contextBreakdown,
              repoRules: sseIsCodePack ? appState.tutorRepoRules : null,
            });
          }
        }
        if (sseIsCodePack && evt.repoRules) {
          appState.tutorRepoRules = evt.repoRules;
          if (appState.tutorContextOpen) renderContextInspector({ breakdown: appState.tutorContextData, repoRules: evt.repoRules });
        }
        if (sseIsCodePack && typeof evt.planMode === "boolean" && evt.planMode !== Boolean(appState.tutorPlanMode)) {
          setPlanMode(evt.planMode);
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
          renderTutorAll();
        }
        if (Array.isArray(evt.followupDrafts) && evt.followupDrafts.length) {
          mergeSleepFollowupDrafts(evt.followupDrafts);
        }
        if (Array.isArray(evt.inferences) && evt.inferences.length) {
          mergeSleepInferences(evt.inferences);
        }
        if (evt.done && evt.paused) {
          paused = true;
        }
        if (evt.error) {
          fullText += `\n\nError: ${evt.error}`;
          modelNode.text = fullText;
        }
      } catch {}
    }
  }
  return { paused };
}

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

export function updateContextBudgetBadge(breakdown: any): void {
  const budgetEl = domEl("tutorContextBudgetMeta");
  const totalsEl = domEl("tutorContextTotalsLabel");
  if (!breakdown) return;
  const used = Number(breakdown.usedTokens ?? 0);
  const cap = Number(breakdown.maxTokens ?? 48000);
  const pct = Number(breakdown.utilizationPct ?? (cap > 0 ? Math.round((used / cap) * 100) : 0));
  const text = `${used.toLocaleString()} / ${cap.toLocaleString()} tok (${pct}%)`;
  if (budgetEl && cap > 0) {
    budgetEl.textContent = `${used.toLocaleString()} / ${cap.toLocaleString()} tok`;
    budgetEl.classList.toggle("warn", breakdown.status === "warn");
    budgetEl.classList.toggle("danger", breakdown.status === "danger");
  }
  if (totalsEl) totalsEl.textContent = text;
}

export function renderContextInspector(payload?: { breakdown?: any; repoRules?: any }): void {
  const popover = domEl("tutorContextPopover");
  const isCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  const breakdown = payload?.breakdown || appState.tutorContextData;
  const repoRules = isCodePack ? (payload?.repoRules || appState.tutorRepoRules) : null;
  if (breakdown) updateContextBudgetBadge(breakdown);
  if (!popover || !appState.tutorContextOpen) return;

  popover.querySelectorAll(".tutor-ctx-rules-wrap").forEach((el: Element) => {
    el.classList.toggle("hidden", !isCodePack);
  });

  const barEl = domEl("tutorContextBar");
  const gridEl = domEl("tutorContextGrid");
  const rulesCountEl = domEl("tutorRepoRulesCount");
  const rulesListEl = domEl("tutorRepoRulesList");

  const cats = Array.isArray(breakdown?.categories) ? breakdown.categories : [];
  if (barEl) {
    const segs = cats
      .filter((c: any) => Number(c?.tokens) > 0)
      .map((c: any) => {
        const widthPct = Math.max(1, Math.min(100, Number(c.pct) || 0));
        return `<span class="tutor-ctx-bar-seg" style="width:${widthPct}%;background:${escapeHtml(c.color || "#64748b")};" title="${escapeHtml(c.label)}: ${Number(c.tokens || 0).toLocaleString()} tok (${widthPct}%)"></span>`;
      })
      .join("");
    barEl.innerHTML = segs || `<span class="tutor-ctx-bar-seg" style="width:2%;background:#334155;" title="Empty context"></span>`;
  }
  if (gridEl) {
    gridEl.innerHTML = cats
      .map(
        (c: any) => `
          <div class="tutor-ctx-cell">
            <div class="tutor-ctx-cell-head">
              <span class="tutor-ctx-swatch" style="background:${escapeHtml(c.color || "#64748b")};"></span>
              <span>${escapeHtml(c.label || c.key)}</span>
            </div>
            <div class="tutor-ctx-val tabular">${Number(c.tokens || 0).toLocaleString()} tok · ${Number(c.pct || 0)}%</div>
            <div class="meta">${escapeHtml(c.detail || "")}</div>
          </div>
        `
      )
      .join("");
  }

  if (!isCodePack) {
    if (rulesCountEl) rulesCountEl.textContent = "0 loaded";
    if (rulesListEl) rulesListEl.innerHTML = "";
    return;
  }

  const ruleFiles = Array.isArray(repoRules?.files) ? repoRules.files : [];
  if (rulesCountEl) {
    const totalTok = Number(repoRules?.totalTokensEst || 0);
    rulesCountEl.textContent = ruleFiles.length
      ? `${ruleFiles.length} loaded · ~${totalTok.toLocaleString()} tok`
      : "0 loaded";
  }
  if (rulesListEl) {
    rulesListEl.innerHTML = ruleFiles.length
      ? ruleFiles
          .map((f: any) => {
            const scopeLabel = f.scope === "user" ? "User" : f.scope === "root" ? "Root" : "Subdir";
            const localBadge = f.isLocal ? " · local" : "";
            const preview = String(f.preview || f.content || "").slice(0, 320);
            return `
              <div class="tutor-ctx-rule-item">
                <div class="tutor-ctx-rule-head">
                  <span class="tutor-ctx-rule-path">${escapeHtml(f.path || f.name)}</span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(scopeLabel + localBadge)}</span>
                    <span class="meta tabular">~${Number(f.tokensEst || 0).toLocaleString()} tok</span>
                  </div>
                </div>
                ${
                  preview
                    ? `<details><summary class="meta">Preview${f.truncated ? " (truncated)" : ""}</summary><pre class="tutor-ctx-rule-preview">${escapeHtml(preview)}</pre></details>`
                    : ""
                }
              </div>
            `;
          })
          .join("")
      : `<div class="meta">No <code>CLAUDE.md</code>, <code>AGENTS.md</code>, or <code>REVIEW.md</code> files discovered in the active repository or worktree.</div>`;
  }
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

export function setContextPopoverOpen(open: boolean): void {
  appState.tutorContextOpen = Boolean(open);
  domEl("tutorContextPopover")?.classList.toggle("hidden", !appState.tutorContextOpen);
  domEl("tutorSlashContextBtn")?.setAttribute("aria-expanded", String(appState.tutorContextOpen));
  domEl("tutorContextBudgetMeta")?.setAttribute("aria-expanded", String(appState.tutorContextOpen));
  if (appState.tutorContextOpen) {
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) setSurfacePopoverOpen(false);
    void refreshContextInspector();
  }
  syncTutorSheetChrome(appState.tutorContextOpen ? "tutorContextPopover" : "");
}

export function setRewindPopoverOpen(open: boolean): void {
  appState.tutorRewindOpen = Boolean(open);
  domEl("tutorRewindPopover")?.classList.toggle("hidden", !appState.tutorRewindOpen);
  domEl("tutorSlashRewindBtn")?.setAttribute("aria-expanded", String(appState.tutorRewindOpen));
  if (appState.tutorRewindOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) setSurfacePopoverOpen(false);
    void refreshRewindCheckpoints();
  }
  syncTutorSheetChrome(appState.tutorRewindOpen ? "tutorRewindPopover" : "");
}

export function setCodeIntelTab(tab: "lsp" | "security" | "stack" | "ship" | "stratum"): void {
  appState.tutorCodeIntelTab = tab;
  const tabMap: Array<[string, string, "lsp" | "security" | "stack" | "ship" | "stratum"]> = [
    ["intelTabLsp", "intelPanelLsp", "lsp"],
    ["intelTabSecurity", "intelPanelSecurity", "security"],
    ["intelTabStack", "intelPanelStack", "stack"],
    ["intelTabShip", "intelPanelShip", "ship"],
    ["intelTabStratum", "intelPanelStratum", "stratum"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = key === tab;
    const btn = domEl(btnId);
    const panel = domEl(panelId);
    btn?.classList.toggle("active", active);
    btn?.setAttribute("aria-selected", String(active));
    panel?.classList.toggle("hidden", !active);
  }
  if (tab === "lsp") {
    const pInp = domEl("intelLspPathInput") as HTMLInputElement | null;
    if (pInp && !pInp.value.trim() && appState.codingSelectedFile) {
      pInp.value = String(appState.codingSelectedFile);
    }
    void refreshLspConfig();
  } else if (tab === "stack") {
    void refreshBranchStackView();
  } else if (tab === "stratum") {
    void refreshStratumMemoryView();
  }
}

export function setCodeIntelPopoverOpen(open: boolean, tab?: "lsp" | "security" | "stack" | "ship" | "stratum"): void {
  appState.tutorCodeIntelOpen = Boolean(open);
  domEl("tutorCodeIntelPopover")?.classList.toggle("hidden", !appState.tutorCodeIntelOpen);
  ["tutorSlashLspBtn", "tutorSlashGoalBtn", "tutorSlashSecurityBtn", "tutorSlashShipBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorCodeIntelOpen));
  });
  if (appState.tutorCodeIntelOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) setSurfacePopoverOpen(false);
    setCodeIntelTab(tab || (appState.tutorCodeIntelTab as any) || "lsp");
  }
  syncTutorSheetChrome(appState.tutorCodeIntelOpen ? "tutorCodeIntelPopover" : "");
}

// ============================================================================
// Category 3: Lifecycle Hooks, Skills & Plugins, Peer-to-Peer Agent Teams
// ============================================================================

export function setExtTab(tab: "hooks" | "skills" | "team"): void {
  appState.tutorExtTab = tab;
  const tabMap: Array<[string, string, "hooks" | "skills" | "team"]> = [
    ["extTabHooks", "extPanelHooks", "hooks"],
    ["extTabSkills", "extPanelSkills", "skills"],
    ["extTabTeam", "extPanelTeam", "team"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = key === tab;
    domEl(btnId)?.classList.toggle("active", active);
    domEl(btnId)?.setAttribute("aria-selected", String(active));
    domEl(panelId)?.classList.toggle("hidden", !active);
  }
  if (tab === "hooks") void refreshHooksView();
  else if (tab === "skills") void refreshSkillsAndPluginsView();
  else if (tab === "team") void refreshTeamStateView();
}

export function setExtPopoverOpen(open: boolean, tab?: "hooks" | "skills" | "team"): void {
  appState.tutorExtOpen = Boolean(open);
  domEl("tutorExtPopover")?.classList.toggle("hidden", !appState.tutorExtOpen);
  ["tutorSlashHooksBtn", "tutorSlashSkillsBtn", "tutorSlashTeamBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorExtOpen));
  });
  if (appState.tutorExtOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorSurfaceOpen) setSurfacePopoverOpen(false);
    setExtTab(tab || (appState.tutorExtTab as any) || "hooks");
  }
  syncTutorSheetChrome(appState.tutorExtOpen ? "tutorExtPopover" : "");
}

export async function refreshHooksView(): Promise<void> {
  const metaEl = domEl("extHooksMeta");
  const listEl = domEl("extHooksList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/hooks${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load hooks config.";
      return;
    }
    appState.tutorHooksState = data;
    const hooks = Array.isArray(data.hooks) ? data.hooks : [];
    const customCount = Array.isArray(data.customHooks) ? data.customHooks.length : 0;
    const rejCount = Array.isArray(data.rejected) ? data.rejected.length : 0;
    if (metaEl) {
      metaEl.textContent = `${hooks.length} active hook(s) · ${data.configExists ? `.hooks.json (${customCount} custom)` : "no .hooks.json"}${rejCount ? ` · ${rejCount} rejected` : ""} (${data.mode || "repo"})`;
    }
    if (listEl) {
      const rejHtml = (Array.isArray(data.rejected) ? data.rejected : [])
        .map((r: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong class="tutor-intel-row-path">${escapeHtml(r.id || "hook")}</strong><span class="meta-tag tutor-ext-badge-err">REJECTED</span></div><div class="meta">${escapeHtml(r.reason || "")}</div></div>`)
        .join("");
      const hookHtml = hooks
        .map((h: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>${escapeHtml(h.id)}</strong> <span class="meta">${escapeHtml(h.event)} · matcher: ${escapeHtml(h.matcher || "*")}</span></span>
              <div class="btns">
                <span class="meta-tag">${escapeHtml(h.type === "builtin" ? `builtin:${h.builtinId}` : h.command)}</span>
                <span class="meta-tag ${h.blocking ? "tutor-ext-badge-warn" : ""}">${h.blocking ? "blocking" : "advisory"}</span>
              </div>
            </div>
            ${h.description ? `<div class="meta">${escapeHtml(h.description)}</div>` : ""}
          </div>
        `)
        .join("");
      listEl.innerHTML = hookHtml + rejHtml;
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load lifecycle hooks.";
  }
}

export async function runHooksTestView(): Promise<void> {
  const outEl = domEl("extHooksRunOutput");
  const event = String((domEl("extHookEventSelect") as HTMLSelectElement | null)?.value || "PreToolUse");
  const toolName = String((domEl("extHookToolInput") as HTMLInputElement | null)?.value || "code_write_file").trim();
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (outEl) outEl.innerHTML = `<div class="meta">Running ${escapeHtml(event)} hooks...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/hooks/run"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ sessionId: sid, event, toolName, args: { path: "src/index.ts" } }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Hook execution failed.")}</div>`;
      return;
    }
    const results = Array.isArray(data.results) ? data.results : [];
    const header = `<div class="meta"><strong>${escapeHtml(data.event)}</strong>: ${data.passedCount}/${data.totalCount} passed${data.blocked ? ` · BLOCKED (${escapeHtml(data.blockerReason)})` : " · allowed"}</div>`;
    const rows = results
      .map((r: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span class="tutor-intel-row-path">${escapeHtml(r.hookId)}</span>
            <span class="meta-tag ${r.ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${r.ok ? "PASS" : r.blocked ? "BLOCKED" : "WARN"} · ${Number(r.durationMs || 0)}ms</span>
          </div>
          <div class="meta">${escapeHtml(r.summary || "")}</div>
          ${r.output ? `<pre class="tutor-intel-code">${escapeHtml(r.output)}</pre>` : ""}
        </div>
      `)
      .join("");
    if (outEl) outEl.innerHTML = header + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Hook request failed.</div>`;
  }
}

export async function refreshSkillsAndPluginsView(): Promise<void> {
  const metaEl = domEl("extSkillsMeta");
  const listEl = domEl("extSkillsList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Skill discovery unavailable.";
      return;
    }
    appState.tutorSkillsState = data;
    const skills = Array.isArray(data.skills) ? data.skills : [];
    const plugins = Array.isArray(data.plugins) ? data.plugins : [];
    if (metaEl) metaEl.textContent = `${skills.length} SKILL.md bundle(s) · ${plugins.length} plugin.json manifest(s) (${data.mode || "repo"})`;
    if (listEl) {
      if (!skills.length && !plugins.length) {
        listEl.innerHTML = `<div class="meta">No SKILL.md or plugin.json bundles found in .claude/skills/, skills/, or plugins/.</div>`;
        return;
      }
      const sHtml = skills
        .map((sk: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>${escapeHtml(sk.name)}</strong> <span class="meta">${escapeHtml(sk.sourcePath)}</span></span>
              <div class="btns">
                <span class="meta-tag">~${Number(sk.estimatedTokens || 0)} tok</span>
                <button type="button" class="batch-btn" data-skill-load-path="${escapeHtml(sk.sourcePath)}">Inspect</button>
              </div>
            </div>
            <div class="meta">${escapeHtml(sk.description || "No description in frontmatter.")}</div>
          </div>
        `)
        .join("");
      const pHtml = plugins
        .map((p: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>plugin: ${escapeHtml(p.name || p.sourcePath)}</strong> <span class="meta">v${escapeHtml(p.version || "0.0.0")}</span></span>
              <span class="meta-tag ${p.ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${p.ok ? "valid" : "invalid"}</span>
            </div>
            <div class="meta">${escapeHtml(p.description || p.error || "")}</div>
          </div>
        `)
        .join("");
      listEl.innerHTML = sHtml + pHtml;
      listEl.querySelectorAll("button[data-skill-load-path]").forEach((btn: any) => {
        btn.addEventListener("click", () => void loadAndInspectSkill(String(btn.dataset.skillLoadPath || "")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to scan skills and plugins.";
  }
}

async function loadAndInspectSkill(relPath: string): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  if (!outEl || !relPath) return;
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = new URLSearchParams({ path: relPath });
  if (sid) qs.set("sessionId", sid);
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills/load?${qs.toString()}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to load SKILL.md.")}</div>`;
      return;
    }
    outEl.innerHTML = `
      <div class="tutor-intel-row">
        <div class="tutor-intel-row-head">
          <strong>${escapeHtml(data.skill?.name || relPath)}</strong>
          <span class="meta-tag">${escapeHtml(relPath)}</span>
        </div>
        <pre class="tutor-intel-code">${escapeHtml(String(data.content || "").slice(0, 2400))}</pre>
      </div>
    `;
  } catch {
    outEl.innerHTML = `<div class="meta">Failed to read skill content.</div>`;
  }
}

export async function runSkillDoctorView(): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills/doctor${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "/skill-doctor failed.")}</div>`;
      return;
    }
    const issues = Array.isArray(data.issues) ? data.issues : [];
    const header = `<div class="meta"><strong>/skill-doctor</strong>: ${escapeHtml(data.summary || "")}</div>`;
    const rows = issues
      .map((i: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>${escapeHtml(i.skillName)}</strong><span class="meta-tag ${i.severity === "error" ? "tutor-ext-badge-err" : "tutor-ext-badge-warn"}">${escapeHtml(i.severity)} · ${escapeHtml(i.code)}</span></div><div class="meta">${escapeHtml(i.message)}</div></div>`)
      .join("");
    if (outEl) outEl.innerHTML = header + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">/skill-doctor request failed.</div>`;
  }
}

export async function runPluginEvalView(): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/plugins/eval"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ sessionId: sid }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "No plugin.json found to evaluate.")}</div>`;
      return;
    }
    const rows = (Array.isArray(data.results) ? data.results : [])
      .map((r: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><span class="tutor-intel-row-path">${escapeHtml(r.query)}</span><span class="meta-tag ${r.passed ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${r.passed ? "PASS" : "FAIL"}</span></div><div class="meta">${escapeHtml(r.reason || "")}</div></div>`)
      .join("");
    if (outEl) outEl.innerHTML = `<div class="meta"><strong>Plugin Eval</strong>: ${escapeHtml(data.summary || "")}</div>` + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Plugin eval request failed.</div>`;
  }
}

function showTeamLeaseNotice(msg = "", isError = false): void {
  const el = domEl("extTeamLeaseNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = msg;
  el.style.borderColor = isError ? "rgba(239, 68, 68, 0.55)" : "rgba(245, 158, 11, 0.45)";
  el.style.background = isError ? "rgba(239, 68, 68, 0.1)" : "rgba(245, 158, 11, 0.1)";
  el.classList.remove("hidden");
}

function getActiveCodingSessionId(): string {
  return String(appState.codingActiveSessionId || "").trim();
}

export async function refreshTeamStateView(keepNotice = false): Promise<void> {
  const metaEl = domEl("extTeamMeta");
  const tasksEl = domEl("extTeamTasksList");
  const msgsEl = domEl("extTeamMessagesList");
  const permsEl = domEl("extTeamPermsList");
  const subMetaEl = domEl("extTeamSubagentsMeta");
  const subListEl = domEl("extTeamSubagentsList");
  const leasesEl = domEl("extTeamLeasesList");
  const branchListEl = domEl("extTeamChildBranches");
  if (!keepNotice) showTeamLeaseNotice("");
  const activeSid = getActiveCodingSessionId();
  try {
    const subagentsUrl = activeSid
      ? resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(activeSid)}/subagents`)
      : resolveSiteUrl("api/coding/subagents");
    const [resp, subResp, sessResp] = await Promise.all([
      fetch(resolveSiteUrl("api/coding/team?viewer=coordinator"), { credentials: "same-origin", headers: edgeAuthHeaders() }),
      fetch(subagentsUrl, { credentials: "same-origin", headers: edgeAuthHeaders() }).catch(() => null),
      fetch(resolveSiteUrl("api/coding/sessions"), { credentials: "same-origin", headers: edgeAuthHeaders() }).catch(() => null),
    ]);
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Team state unavailable.";
      return;
    }
    appState.tutorTeamState = data;
    const sum = data.summary || {};
    const readiness = data.readiness || {};
    const leases = Array.isArray(data.leases) ? data.leases : [];
    const readyCount = Array.isArray(readiness.readyIds) ? readiness.readyIds.length : 0;
    const blockedCount = Array.isArray(readiness.blockedIds) ? readiness.blockedIds.length : 0;
    const quarCount = Array.isArray(readiness.quarantinedIds) ? readiness.quarantinedIds.length : 0;
    if (metaEl) {
      metaEl.textContent = `${readyCount} ready · ${blockedCount} blocked · ${quarCount} quarantined · ${Number(sum.doneTasks || 0)} done · ${leases.length} lease(s) · ${Number(sum.unreadMessages || 0)} unread`;
    }
    if (tasksEl) {
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      tasksEl.innerHTML = tasks.length
        ? tasks
            .map((t: any) => {
              const badgeCls = t.status === "done"
                ? "tutor-ext-badge-ok"
                : t.status === "quarantined" || t.quarantined
                  ? "tutor-ext-badge-err"
                  : t.status === "blocked"
                    ? "tutor-ext-badge-warn"
                    : "";
              return `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><strong>${escapeHtml(t.title)}</strong>${t.assignee ? ` <span class="meta">@${escapeHtml(t.assignee)}</span>` : ""}</span>
                  <div class="btns">
                    <span class="meta-tag ${badgeCls}">${escapeHtml(t.status)}</span>
                    ${t.status === "todo" ? `<button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="claim">Claim</button>` : ""}
                    ${t.status === "claimed" || t.status === "in_progress" ? `<button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="complete">Done</button><button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="release">Release</button>` : ""}
                  </div>
                </div>
              </div>
            `;
            })
            .join("")
        : `<div class="meta">No shared tasks yet. Add one above so workers can claim it peer-to-peer.</div>`;
      tasksEl.querySelectorAll("button[data-team-task-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void actOnTeamTask(String(btn.dataset.teamTaskId || ""), String(btn.dataset.teamTaskAct || "claim")));
      });
    }
    if (msgsEl) {
      const msgs = Array.isArray(data.messages) ? data.messages : [];
      msgsEl.innerHTML = msgs.length
        ? msgs
            .slice(-20)
            .map((m: any) => `<div class="tutor-intel-row"><div class="tutor-ext-msg-meta"><strong>${escapeHtml(m.from)}</strong> → ${escapeHtml(m.to)}${m.quarantined ? ` · <span class="meta-tag tutor-ext-badge-err">quarantined</span>` : ""}</div><div>${escapeHtml(m.body)}</div></div>`)
            .join("")
        : `<div class="meta">No teammate messages yet.</div>`;
    }
    if (subListEl) {
      const subData = subResp && subResp.ok ? await subResp.json().catch(() => null) : null;
      const subagents = Array.isArray(subData?.subagents) ? subData.subagents : [];
      if (subMetaEl) subMetaEl.textContent = `${subagents.length} discovered`;
      subListEl.innerHTML = subagents.length
        ? subagents
            .map((a: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><strong>${escapeHtml(a.name)}</strong> <span class="meta">${escapeHtml(a.sourcePath || "")}</span></span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(a.modelTier || "balanced")}</span>
                    <span class="meta-tag ${a.isolation === "worktree" ? "tutor-ext-badge-ok" : ""}">${escapeHtml(a.isolation || "shared")}</span>
                    <span class="meta-tag">${Number(a.maxRounds || 12)}r</span>
                  </div>
                </div>
                <div class="meta">${escapeHtml(a.description || "No description")}</div>
                ${Array.isArray(a.issues) && a.issues.length ? `<div class="meta">Warning: ${escapeHtml(a.issues.join("; "))}</div>` : ""}
              </div>
            `)
            .join("")
        : `<div class="meta">No subagent definitions found in <code>.agents/*.md</code> or <code>.claude/agents/*.md</code>.</div>`;
    }
    if (leasesEl) {
      leasesEl.innerHTML = leases.length
        ? leases
            .map((l: any) => {
              const target = l.symbol ? `${l.path}#${l.symbol}` : l.path;
              const exp = l.expiresAt ? new Date(l.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
              return `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span><span class="tutor-intel-row-path">${escapeHtml(target)}</span> <span class="meta">@${escapeHtml(l.owner || "unknown")}${l.branch ? ` · ${escapeHtml(l.branch)}` : ""}${exp ? ` · until ${escapeHtml(exp)}` : ""}</span></span>
                    <button type="button" class="batch-btn" data-lease-id="${escapeHtml(l.id)}" data-lease-owner="${escapeHtml(l.owner || "")}">Release</button>
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="meta">No active STORM write-time leases.</div>`;
      leasesEl.querySelectorAll("button[data-lease-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void releaseTeamLeaseFromUi(String(btn.dataset.leaseId || ""), String(btn.dataset.leaseOwner || "")));
      });
    }
    if (branchListEl && sessResp && sessResp.ok) {
      const sessData = await sessResp.json().catch(() => null);
      const sessions = Array.isArray(sessData?.sessions) ? sessData.sessions : [];
      branchListEl.innerHTML = sessions
        .filter((s: any) => s?.branch && s?.sessionId !== activeSid)
        .map((s: any) => `<option value="${escapeHtml(s.branch)}">${escapeHtml(s.title || s.branch)}</option>`)
        .join("");
    }
    if (permsEl) {
      const perms = Array.isArray(data.permissions) ? data.permissions : [];
      permsEl.innerHTML = perms.length
        ? perms
            .map((p: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-ext-perm-row">
                  <span><strong>${escapeHtml(p.agentName)}</strong> · <span class="tutor-intel-row-path">${escapeHtml(p.toolName)}</span> <span class="meta">${escapeHtml(p.summary)}</span></span>
                  <div class="btns">
                    ${p.status === "pending"
                      ? `<button type="button" class="batch-btn" data-perm-id="${escapeHtml(p.id)}" data-perm-dec="approved_once">Allow Once</button><button type="button" class="batch-btn" data-perm-id="${escapeHtml(p.id)}" data-perm-dec="denied">Deny</button>`
                      : `<span class="meta-tag ${p.status === "denied" ? "tutor-ext-badge-err" : "tutor-ext-badge-ok"}">${escapeHtml(p.status)}</span>`}
                  </div>
                </div>
              </div>
            `)
            .join("")
        : `<div class="meta">No forwarded subagent permission requests.</div>`;
      permsEl.querySelectorAll("button[data-perm-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void decideTeamPermission(String(btn.dataset.permId || ""), String(btn.dataset.permDec || "approved_once")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load team coordination board.";
  }
}

async function acquireTeamLeaseFromForm(): Promise<void> {
  const ownerInp = domEl("extTeamLeaseOwnerInput") as HTMLInputElement | null;
  const pathInp = domEl("extTeamLeasePathInput") as HTMLInputElement | null;
  const symInp = domEl("extTeamLeaseSymbolInput") as HTMLInputElement | null;
  const pathVal = String(pathInp?.value || "").trim();
  if (!pathVal) {
    showTeamLeaseNotice("Enter a relative file path to lock.", true);
    return;
  }
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/team/leases/acquire"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        owner: String(ownerInp?.value || "coordinator").trim(),
        sessionId: getActiveCodingSessionId(),
        path: pathVal,
        symbol: String(symInp?.value || "").trim(),
        reason: "Acquired via Agent Teams console",
      }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok || !out?.ok) {
      showTeamLeaseNotice(out?.error || `Lease request failed (HTTP ${resp.status}).`, true);
      await refreshTeamStateView(true);
      return;
    }
    if (pathInp) pathInp.value = "";
    if (symInp) symInp.value = "";
    showTeamLeaseNotice(`Locked ${out.lease?.path || pathVal}${out.lease?.symbol ? `#${out.lease.symbol}` : ""} for @${out.lease?.owner || "coordinator"}.`, false);
    await refreshTeamStateView(true);
  } catch {
    showTeamLeaseNotice("Lease request failed.", true);
  }
}

async function releaseTeamLeaseFromUi(leaseId: string, owner: string): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/team/leases/release"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ leaseId, owner }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok || !out?.ok) {
      showTeamLeaseNotice(out?.error || "Failed to release lease.", true);
    } else {
      showTeamLeaseNotice(`Released ${Number(out.released || 0)} lease(s).`, false);
    }
  } catch {
    showTeamLeaseNotice("Release lease request failed.", true);
  }
  await refreshTeamStateView(true);
}

async function runTeamMergeGate(dryRun: boolean): Promise<void> {
  const outEl = domEl("extTeamMergeOutput");
  const branchInp = domEl("extTeamMergeBranchInput") as HTMLInputElement | null;
  const verifyInp = domEl("extTeamMergeVerifyInput") as HTMLInputElement | null;
  const childBranch = String(branchInp?.value || "").trim();
  const activeSid = getActiveCodingSessionId();
  if (!activeSid) {
    if (outEl) outEl.innerHTML = `<div class="meta">Start or select a parent coding session before running the 3-layer merge gate.</div>`;
    return;
  }
  if (!childBranch) {
    if (outEl) outEl.innerHTML = `<div class="meta">Enter a child branch name (e.g. sub/worker-1) to check or merge.</div>`;
    return;
  }
  if (outEl) outEl.innerHTML = `<div class="meta">Running 3-layer pre-merge gate (${dryRun ? "dry run" : "merge"})...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(activeSid)}/merge-subagent`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        childBranch,
        dryRun,
        verifyCommand: String(verifyInp?.value || "").trim(),
      }),
    });
    const res = await resp.json().catch(() => null);
    if (!res || (!resp.ok && !res.layers)) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(res?.error || `Merge gate failed (HTTP ${resp.status}).`)}</div>`;
      return;
    }
    const layers = res.layers || {};
    const renderLayer = (label: string, layer: any) => {
      const ok = Boolean(layer?.ok);
      return `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>${escapeHtml(label)}</strong><span class="meta-tag ${ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${ok ? "PASS" : "FAIL"}</span></div><div class="meta">${escapeHtml(layer?.summary || "")}</div></div>`;
    };
    const sigIssues = Array.isArray(res.signatureIssues) ? res.signatureIssues : [];
    const issueHtml = sigIssues.length
      ? sigIssues.map((i: any) => `<div class="tutor-intel-row"><span class="meta-tag ${i.severity === "error" ? "tutor-ext-badge-err" : "tutor-ext-badge-warn"}">${escapeHtml(i.kind || "drift")}</span> <strong>${escapeHtml(i.path)}</strong> · <code>${escapeHtml(i.symbol)}</code> <span class="meta">${escapeHtml(i.detail || "")}</span></div>`).join("")
      : "";
    if (outEl) {
      outEl.innerHTML = `
        <div class="meta"><strong>${res.merged ? "Merged" : res.ok ? "Dry-Run Passed" : "Merge Blocked"}</strong>: ${escapeHtml(res.childBranch || childBranch)} → ${escapeHtml(res.parentBranch || "parent")}${res.error ? ` — ${escapeHtml(res.error)}` : ""}</div>
        <div class="tutor-ext-merge-grid">
          ${renderLayer("1. Textual Merge", layers.textualMerge)}
          ${renderLayer("2. Verification", layers.verification)}
          ${renderLayer("3. Symbol Signatures", layers.signatureCompatibility)}
        </div>
        ${issueHtml}
      `;
    }
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Merge gate request failed.</div>`;
  }
}

async function actOnTeamTask(taskId: string, action: string): Promise<void> {
  await fetch(resolveSiteUrl(`api/coding/team/tasks/${encodeURIComponent(taskId)}`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ action, agentName: "worker-1" }),
  }).catch(() => {});
  await refreshTeamStateView(true);
}

async function decideTeamPermission(requestId: string, decision: string): Promise<void> {
  await fetch(resolveSiteUrl(`api/coding/team/permissions/${encodeURIComponent(requestId)}`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ decision }),
  }).catch(() => {});
  await refreshTeamStateView(true);
}

// ============================================================================
// Category 4: Execution Security, OS Sandbox, Teleport / Resume & IDE Bridge
// ============================================================================

function formatModeBadgeLabel(mode: string): string {
  if (mode === "accept_edits") return "Accept Edits";
  if (mode === "auto_bypass") return "Auto / Bypass";
  return "Manual";
}

function syncPermissionModeBadges(mode: string): void {
  const label = formatModeBadgeLabel(mode);
  const b1 = domEl("surfaceActiveModeBadge");
  const b2 = domEl("codingTermModeBadge");
  if (b1) b1.textContent = label;
  if (b2) b2.textContent = label;
  [
    ["surfaceModeManualBtn", "manual"],
    ["surfaceModeAcceptBtn", "accept_edits"],
    ["surfaceModeAutoBtn", "auto_bypass"],
  ].forEach(([id, val]) => {
    const el = domEl(id);
    if (el) el.classList.toggle("active", mode === val);
  });
}

export function setSurfaceTab(tab: "sandbox" | "teleport" | "ide"): void {
  appState.tutorSurfaceTab = tab;
  const tabMap: Array<[string, string, "sandbox" | "teleport" | "ide"]> = [
    ["surfaceTabSandbox", "surfacePanelSandbox", "sandbox"],
    ["surfaceTabTeleport", "surfacePanelTeleport", "teleport"],
    ["surfaceTabIde", "surfacePanelIde", "ide"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = tab === key;
    const btn = domEl(btnId);
    if (btn) {
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    }
    domEl(panelId)?.classList.toggle("hidden", !active);
  }
  if (tab === "sandbox") void refreshSecurityPolicyView();
  else if (tab === "teleport") void refreshTeleportBundlesView();
  else if (tab === "ide") void refreshIdeConfigView((appState.tutorIdeSelected as "vscode" | "jetbrains") || "vscode");
}

export function setSurfacePopoverOpen(open: boolean, tab?: "sandbox" | "teleport" | "ide"): void {
  appState.tutorSurfaceOpen = Boolean(open);
  domEl("tutorSurfacePopover")?.classList.toggle("hidden", !appState.tutorSurfaceOpen);
  ["tutorSlashSandboxBtn", "tutorSlashTeleportBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorSurfaceOpen));
  });
  if (appState.tutorSurfaceOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    setSurfaceTab(tab || (appState.tutorSurfaceTab as any) || "sandbox");
  }
}

export async function refreshSecurityPolicyView(): Promise<void> {
  const metaEl = domEl("surfaceSandboxStatusMeta");
  const rulesEl = domEl("surfaceRulesList");
  const sbChk = domEl("surfaceSandboxEnabledChk") as HTMLInputElement | null;
  const netChk = domEl("surfaceNetIsolatedChk") as HTMLInputElement | null;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/policy"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load execution security policy.";
      return;
    }
    const pol = data.policy || {};
    const sb = data.sandbox || {};
    appState.tutorPermissionPolicy = pol;
    appState.tutorSandboxCaps = sb;
    syncPermissionModeBadges(String(pol.mode || "manual"));
    if (sbChk) sbChk.checked = Boolean(pol.sandboxEnabled !== false);
    if (netChk) netChk.checked = Boolean(pol.networkIsolated !== false);
    if (metaEl) {
      metaEl.textContent = `Backend: ${sb.label || sb.backend || "constrained_exec"} · ${sb.osIsolated ? "OS-isolated" : "Allowlist + cwd confined"}`;
    }
    if (rulesEl) {
      const renderGroup = (bucket: "allowRules" | "askRules" | "denyRules", badge: string, badgeCls: string) => {
        const list = Array.isArray(pol[bucket]) ? pol[bucket] : [];
        return list
          .map(
            (rule: string, idx: number) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><span class="meta-tag ${badgeCls}">${escapeHtml(badge)}</span> <code class="tutor-intel-row-path">${escapeHtml(rule)}</code></span>
                  <button type="button" class="batch-btn" data-del-rule-bucket="${escapeHtml(bucket)}" data-del-rule-idx="${idx}">Remove</button>
                </div>
              </div>
            `
          )
          .join("");
      };
      const html = [
        renderGroup("denyRules", "DENY", "tutor-ext-badge-err"),
        renderGroup("askRules", "ASK", "tutor-ext-badge-warn"),
        renderGroup("allowRules", "ALLOW", "tutor-ext-badge-ok"),
      ].join("");
      rulesEl.innerHTML = html || `<div class="meta">No custom pattern rules configured.</div>`;
      rulesEl.querySelectorAll("button[data-del-rule-bucket]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const bucket = String(btn.dataset.delRuleBucket || "") as "allowRules" | "askRules" | "denyRules";
          const idx = Number(btn.dataset.delRuleIdx);
          const cur = Array.isArray(pol[bucket]) ? [...pol[bucket]] : [];
          if (idx >= 0 && idx < cur.length) {
            cur.splice(idx, 1);
            void updateSecurityPolicy({ [bucket]: cur });
          }
        });
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Execution security policy endpoint unavailable.";
  }
}

export async function updateSecurityPolicy(patch: Record<string, any>): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/policy"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(patch),
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok) {
      appState.tutorPermissionPolicy = data.policy;
      appState.tutorSandboxCaps = data.sandbox;
      syncPermissionModeBadges(String(data.policy?.mode || "manual"));
      await refreshSecurityPolicyView();
    }
  } catch {}
}

export async function previewCommandPermission(commandLine: string): Promise<void> {
  const outEl = domEl("surfacePreviewOutput");
  const cmd = String(commandLine || "").trim();
  if (!cmd || !outEl) return;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/preview"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ commandLine: cmd }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Preview failed.")}</div>`;
      return;
    }
    const ev = data.evaluation || {};
    const dec = String(ev.decision || "ask").toUpperCase();
    const cls = dec === "DENY" ? "tutor-ext-badge-err" : dec === "ASK" ? "tutor-ext-badge-warn" : "tutor-ext-badge-ok";
    outEl.innerHTML = `
      <div class="tutor-intel-row">
        <div class="tutor-intel-row-head">
          <span><span class="meta-tag ${cls}">${escapeHtml(dec)}</span> <code>${escapeHtml(cmd)}</code></span>
          <span class="meta tabular">${escapeHtml(ev.matchedRule || "")}</span>
        </div>
        <div class="meta">${escapeHtml(ev.reason || "")}</div>
      </div>
    `;
  } catch {
    outEl.innerHTML = `<div class="meta">Failed to evaluate command.</div>`;
  }
}

export async function refreshTeleportBundlesView(): Promise<void> {
  const metaEl = domEl("surfaceTeleportMeta");
  const listEl = domEl("surfaceTeleportList");
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/teleport"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load teleport bundles.";
      return;
    }
    const bundles = Array.isArray(data.bundles) ? data.bundles : [];
    appState.tutorTeleportBundles = bundles;
    if (metaEl) metaEl.textContent = `${bundles.length} saved handoff bundle(s) · SHA/digest integrity checked.`;
    if (listEl) {
      listEl.innerHTML = bundles.length
        ? bundles
            .map(
              (b: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span><strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode || b.bundleId)}</strong> <span class="meta">${escapeHtml(b.sourceSurface || "web")} → ${escapeHtml(b.targetSurface || "cli")} · ${escapeHtml(b.branch || "main")} · ${escapeHtml(b.permissionMode || "manual")}</span></span>
                    <button type="button" class="batch-btn" data-resume-code="${escapeHtml(b.handoffCode || b.bundleId)}">Resume</button>
                  </div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No handoff bundles yet. Create one above to teleport this session to CLI, VS Code, JetBrains, or Desktop.</div>`;
      listEl.querySelectorAll("button[data-resume-code]").forEach((btn: any) => {
        btn.addEventListener("click", () => void resumeTeleportView(String(btn.dataset.resumeCode || "")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Teleport endpoint unavailable.";
  }
}

export async function refreshUnifiedTasksView(): Promise<any> {
  const metaEl = domEl("surfaceTeleportMeta");
  const listEl = domEl("surfaceTeleportList");
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/tasks/unified"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load unified tasks.";
      return null;
    }
    const counts = data.counts || {};
    if (metaEl) {
      metaEl.textContent = `${counts.runningTasks || 0} running / ${counts.totalTasks || 0} tasks · ${counts.pendingCredentialPrompts || 0} secure prompt(s) · ${counts.teleportBundles || 0} handoff bundle(s)`;
    }
    if (listEl) {
      const taskRows = (Array.isArray(data.tasks) ? data.tasks : []).map((t: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><strong class="tutor-intel-row-path">${escapeHtml(t.label || t.taskId)}</strong> <span class="meta">${escapeHtml(t.kind)} · ${escapeHtml(t.status)}</span></span>
            ${t.canStop ? `<button type="button" class="batch-btn" data-stop-task="${escapeHtml(t.taskId)}">Stop</button>` : ""}
          </div>
        </div>
      `);
      const promptRows = (Array.isArray(data.credentialPrompts) ? data.credentialPrompts : []).map((p: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><span class="meta-tag tutor-ext-badge-ok">AUTH</span> <strong class="tutor-intel-row-path">${escapeHtml(p.origin || p.sessionId)}</strong> <span class="meta">${escapeHtml(p.reason)} (out-of-band)</span></span>
            <button type="button" class="batch-btn" data-open-cred-session="${escapeHtml(p.sessionId)}">Enter Securely</button>
          </div>
        </div>
      `);
      const bundleRows = (Array.isArray(data.teleportBundles) ? data.teleportBundles : []).map((b: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode || b.bundleId)}</strong> <span class="meta">${escapeHtml(b.sourceSurface)} → ${escapeHtml(b.targetSurface)} · ${escapeHtml(b.branch || "main")}${b.expired ? " · expired" : ""}</span></span>
            ${!b.expired ? `<button type="button" class="batch-btn" data-resume-code="${escapeHtml(b.handoffCode || b.bundleId)}">Resume</button>` : ""}
          </div>
        </div>
      `);
      const allHtml = [...promptRows, ...taskRows, ...bundleRows].join("");
      listEl.innerHTML = allHtml || `<div class="meta">No active background tasks, credential prompts, or teleport bundles.</div>`;
      listEl.querySelectorAll("button[data-stop-task]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const tid = String(btn.dataset.stopTask || "");
          if (!tid) return;
          await fetch(resolveSiteUrl(`api/coding/tasks/${encodeURIComponent(tid)}/stop`), {
            method: "POST",
            credentials: "same-origin",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ reason: "Stopped from /tasks panel." }),
          }).catch(() => {});
          await refreshUnifiedTasksView();
        });
      });
      listEl.querySelectorAll("button[data-open-cred-session]").forEach((btn: any) => {
        btn.addEventListener("click", () => void openBrowserTakeoverModal(String(btn.dataset.openCredSession || "")));
      });
      listEl.querySelectorAll("button[data-resume-code]").forEach((btn: any) => {
        btn.addEventListener("click", () => void resumeTeleportView(String(btn.dataset.resumeCode || "")));
      });
    }
    return data;
  } catch {
    if (metaEl) metaEl.textContent = "Unified tasks endpoint unavailable.";
    return null;
  }
}

export async function createTeleportBundleView(targetSurface = "cli"): Promise<void> {
  const outEl = domEl("surfaceTeleportLatest");
  const { threads, activeId } = getTutorThreadsState();
  const active = threads.find((t: any) => t.id === activeId);
  const recentTurns = (Array.isArray(active?.nodes) ? active.nodes : [])
    .slice(-8)
    .map((n: any) => ({
      role: n?.role === "user" ? "user" : "assistant",
      text: String(n?.text || n?.content || "").slice(0, 1200),
      at: n?.createdAt || undefined,
    }));
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/teleport"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        sessionId: String(appState.codingActiveSessionId || "").trim(),
        sourceSurface: "web",
        targetSurface,
        threadId: activeId,
        threadTitle: String(active?.title || "Coordinator"),
        recentTurns,
      }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data.bundle) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to create teleport bundle.")}</div>`;
      return;
    }
    const b = data.bundle;
    const jsonText = JSON.stringify(b, null, 2);
    if (outEl) {
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><span class="meta-tag tutor-ext-badge-ok">READY</span> <strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode)}</strong></span>
            <div class="btns">
              <button type="button" class="batch-btn" id="surfaceCopyBundleBtn">Copy JSON</button>
              <button type="button" class="batch-btn" id="surfaceDlBundleBtn">Download</button>
            </div>
          </div>
          <div class="meta">Digest: ${escapeHtml(String(b.digest || "").slice(0, 16))}… · Mode: ${escapeHtml(b.permissionMode || "manual")} · Target: ${escapeHtml(b.targetSurface || targetSurface)}</div>
          <pre class="tutor-intel-code">${escapeHtml(data.cliResumeCommand || `node bin/aikb-cli.mjs resume ${b.handoffCode}`)}</pre>
        </div>
      `;
      outEl.querySelector("#surfaceCopyBundleBtn")?.addEventListener("click", (ev: any) => {
        void copyText(jsonText, ev.currentTarget);
      });
      outEl.querySelector("#surfaceDlBundleBtn")?.addEventListener("click", () => {
        const blob = new Blob([jsonText], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `teleport-${b.handoffCode}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }
    await refreshTeleportBundlesView();
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Failed to create teleport bundle.</div>`;
  }
}

export async function resumeTeleportView(inputText: string): Promise<void> {
  const statusEl = domEl("surfaceResumeStatus");
  const raw = String(inputText || "").trim();
  if (!raw) return;
  const payload = raw.startsWith("{") ? { bundleJson: raw } : { code: raw };
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/resume"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data.bundle) {
      if (statusEl) statusEl.innerHTML = `<div class="tutor-intel-row"><span class="meta-tag tutor-ext-badge-err">ERROR</span> ${escapeHtml(data?.error || "Resume failed.")}</div>`;
      return;
    }
    const b = data.bundle;
    if (b.permissionMode) syncPermissionModeBadges(String(b.permissionMode));
    if (b.sessionId && data.activeSessionExists) appState.codingActiveSessionId = String(b.sessionId);
    if (statusEl) {
      statusEl.innerHTML = `<div class="tutor-intel-row"><span class="meta-tag tutor-ext-badge-ok">RESUMED</span> <strong>${escapeHtml(b.handoffCode)}</strong> · branch <code>${escapeHtml(b.branch || "main")}</code> · mode <code>${escapeHtml(b.permissionMode || "manual")}</code> (${data.activeSessionExists ? "worktree attached" : "metadata restored"}).</div>`;
    }
  } catch {
    if (statusEl) statusEl.innerHTML = `<div class="meta">Resume request failed.</div>`;
  }
}

export async function refreshIdeConfigView(ide: "vscode" | "jetbrains"): Promise<void> {
  appState.tutorIdeSelected = ide;
  domEl("surfaceIdeVscodeBtn")?.classList.toggle("active", ide === "vscode");
  domEl("surfaceIdeJetbrainsBtn")?.classList.toggle("active", ide === "jetbrains");
  const titleEl = domEl("surfaceIdeTitle");
  const outEl = domEl("surfaceIdeManifestOutput");
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/ide-config?ide=${encodeURIComponent(ide)}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to load IDE config.")}</div>`;
      return;
    }
    appState.tutorIdeConfig = data;
    if (titleEl) titleEl.textContent = `${data.displayName || ide} Manifest`;
    if (outEl) {
      outEl.innerHTML = `<pre class="tutor-intel-code">${escapeHtml(data.manifestJson || "{}")}</pre>`;
    }
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">IDE config endpoint unavailable.</div>`;
  }
}

export async function refreshLspConfig(): Promise<void> {
  const metaEl = domEl("intelLspConfigMeta");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const url = sid
    ? `api/coding/sessions/${encodeURIComponent(sid)}/lsp/config`
    : "api/coding/lsp/config";
  try {
    const resp = await fetch(resolveSiteUrl(url), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok) {
      appState.tutorLspConfig = data;
      const customCount = Array.isArray(data.customServers) ? data.customServers.length : 0;
      const rejCount = Array.isArray(data.rejected) ? data.rejected.length : 0;
      if (metaEl) {
        metaEl.textContent = `Built-in TS/JS LSP ready · ${data.configExists ? `.lsp.json loaded (${customCount} custom)` : "no .lsp.json"}${rejCount ? ` · ${rejCount} rejected` : ""} (${data.mode || "repo"})`;
      }
      return;
    }
    if (metaEl) metaEl.textContent = data?.error || "LSP config unavailable.";
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load LSP config.";
  }
}

function getLspInputs(): { sessionId: string; path: string; line: number; column: number } {
  const pathInp = domEl("intelLspPathInput") as HTMLInputElement | null;
  const lineInp = domEl("intelLspLineInput") as HTMLInputElement | null;
  const colInp = domEl("intelLspColInput") as HTMLInputElement | null;
  return {
    sessionId: String(appState.codingActiveSessionId || "").trim(),
    path: String(pathInp?.value || "").trim(),
    line: Math.max(1, Number(lineInp?.value) || 1),
    column: Math.max(1, Number(colInp?.value) || 1),
  };
}

export async function runLspSymbols(): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const { sessionId, path: relPath } = getLspInputs();
  if (!outEl) return;
  if (!relPath) {
    outEl.innerHTML = `<div class="meta">Enter a TS/JS file path first.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="meta">Analyzing symbols in <code>${escapeHtml(relPath)}</code>...</div>`;
  const qs = new URLSearchParams({ path: relPath, ...(sessionId ? { sessionId } : {}) });
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/lsp/symbols?${qs.toString()}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Symbols lookup failed.")}</div>`;
      return;
    }
    const syms = Array.isArray(data.symbols) ? data.symbols : [];
    outEl.innerHTML = syms.length
      ? syms
          .map(
            (s: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span class="tutor-intel-row-path"><strong>${escapeHtml(s.name)}</strong>${s.containerName ? ` <span class="meta">in ${escapeHtml(s.containerName)}</span>` : ""}</span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(s.kind || "sym")}</span>
                    <button type="button" class="batch-btn" data-lsp-jump-line="${Number(s.line || 1)}" data-lsp-jump-col="${Number(s.column || 1)}">L${Number(s.line || 1)}:${Number(s.column || 1)}</button>
                  </div>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No symbols found in <code>${escapeHtml(relPath)}</code>.</div>`;
    outEl.querySelectorAll("button[data-lsp-jump-line]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const lineInp = domEl("intelLspLineInput") as HTMLInputElement | null;
        const colInp = domEl("intelLspColInput") as HTMLInputElement | null;
        if (lineInp) lineInp.value = String(btn.dataset.lspJumpLine || "1");
        if (colInp) colInp.value = String(btn.dataset.lspJumpCol || "1");
      });
    });
  } catch {
    outEl.innerHTML = `<div class="meta">Network error running LSP symbols lookup.</div>`;
  }
}

export async function runLspPointAction(action: "hover" | "definition" | "references"): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const payload = getLspInputs();
  if (!outEl) return;
  if (!payload.path) {
    outEl.innerHTML = `<div class="meta">Enter a TS/JS file path first.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="meta">Querying LSP ${escapeHtml(action)}...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/lsp/${action}`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || `LSP ${action} failed.`)}</div>`;
      return;
    }
    if (action === "hover") {
      if (!data.found) {
        outEl.innerHTML = `<div class="meta">No hover type info at ${escapeHtml(payload.path)}:${payload.line}:${payload.column}.</div>`;
        return;
      }
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span class="tutor-intel-row-path">${escapeHtml(data.path)}:${Number(data.line)}:${Number(data.column)}</span>
            <span class="meta-tag">${escapeHtml(data.kind || "type")}</span>
          </div>
          <pre class="tutor-intel-code">${escapeHtml(data.signature || "")}</pre>
          ${data.documentation ? `<div class="meta">${escapeHtml(data.documentation)}</div>` : ""}
        </div>
      `;
      return;
    }
    const locs = Array.isArray(data.locations) ? data.locations : [];
    outEl.innerHTML = locs.length
      ? locs
          .map(
            (l: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span class="tutor-intel-row-path">${escapeHtml(l.path)}:${Number(l.line)}:${Number(l.column)}</span>
                  <div class="btns">
                    ${l.isDefinition ? '<span class="meta-tag accent">def</span>' : ""}
                    ${l.kind ? `<span class="meta-tag">${escapeHtml(l.kind)}</span>` : ""}
                  </div>
                </div>
                ${l.preview ? `<pre class="tutor-intel-code">${escapeHtml(l.preview)}</pre>` : ""}
              </div>
            `
          )
          .join("")
      : `<div class="meta">No ${escapeHtml(action)} found at ${escapeHtml(payload.path)}:${payload.line}:${payload.column}.</div>`;
  } catch {
    outEl.innerHTML = `<div class="meta">Network error querying LSP ${escapeHtml(action)}.</div>`;
  }
}

export async function runLspRename(dryRun = true): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const applyBtn = domEl("intelLspRenameApplyBtn");
  const newName = String((domEl("intelLspRenameInput") as HTMLInputElement | null)?.value || "").trim();
  const payload = getLspInputs();
  if (!outEl) return;
  if (!payload.sessionId) {
    outEl.innerHTML = `<div class="meta">Cross-file rename requires an active coding worktree session (create one in <code>/code</code>).</div>`;
    applyBtn?.classList.add("hidden");
    return;
  }
  if (!payload.path || !newName) {
    outEl.innerHTML = `<div class="meta">Specify a file path, line/column on a symbol, and a new symbol name.</div>`;
    return;
  }
  try {
    const resp = await fetch(
      resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(payload.sessionId)}/lsp/rename`),
      {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path: payload.path, line: payload.line, column: payload.column, newName, dryRun }),
      }
    );
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      applyBtn?.classList.add("hidden");
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Symbol rename failed.")}</div>`;
      return;
    }
    if (dryRun) {
      applyBtn?.classList.remove("hidden");
      const files = Array.isArray(data.preview?.files) ? data.preview.files : [];
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <strong>Rename Preview: ${escapeHtml(data.preview?.summary || `${data.oldName} -> ${data.newName}`)}</strong>
          <div class="meta">Click <strong>Apply Rename</strong> to refactor atomically with FeAVL backup snapshots.</div>
        </div>
        ${files
          .map(
            (f: any) => `<div class="tutor-intel-row"><span class="tutor-intel-row-path">${escapeHtml(f.path)} · ${Number(f.count || 0)} edit(s) (lines ${(f.lines || []).join(", ")})</span></div>`
          )
          .join("")}
      `;
    } else {
      applyBtn?.classList.add("hidden");
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <strong>Renamed ${escapeHtml(data.oldName)} &rarr; ${escapeHtml(data.newName)}</strong>
          <div class="meta">Modified ${(data.modifiedFiles || []).length} file(s) with FeAVL pre_rename/post_rename snapshots.</div>
        </div>
      `;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-kb-coding-event", { detail: { name: "lsp_rename", status: "done" } }));
      }
    }
  } catch {
    outEl.innerHTML = `<div class="meta">Network error running symbol rename.</div>`;
  }
}

export async function runSecurityAuditView(scope: "diff" | "worktree" | "repo" = "repo"): Promise<void> {
  const sumEl = domEl("intelSecSummary");
  const statsEl = domEl("intelSecStats");
  const outEl = domEl("intelSecOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const effectiveScope = sid ? scope : "repo";
  if (sumEl) sumEl.textContent = `Scanning ${effectiveScope}...`;
  const url = sid
    ? `api/coding/sessions/${encodeURIComponent(sid)}/security-review`
    : "api/coding/security-review";
  try {
    const resp = await fetch(resolveSiteUrl(url), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ scope: effectiveScope }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Security audit failed.";
      return;
    }
    appState.tutorSecurityReport = data;
    if (sumEl) sumEl.textContent = String(data.summary || "Audit complete.");
    if (statsEl) {
      statsEl.classList.remove("hidden");
      const c = data.counts || { critical: 0, high: 0, medium: 0, low: 0 };
      statsEl.innerHTML = [
        `<span class="meta-tag ${data.passed ? "tutor-intel-step-pass" : "tutor-intel-sev-critical"}">Score ${Number(data.score ?? 100)}/100</span>`,
        `<span class="meta-tag tutor-intel-sev-critical">Critical: ${Number(c.critical || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-high">High: ${Number(c.high || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-medium">Medium: ${Number(c.medium || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-low">Low: ${Number(c.low || 0)}</span>`,
      ].join("");
    }
    if (outEl) {
      const list = Array.isArray(data.findings) ? data.findings : [];
      outEl.innerHTML = list.length
        ? list
            .map(
              (f: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path"><strong>${escapeHtml(f.title)}</strong> · ${escapeHtml(f.path)}:${Number(f.line)}</span>
                    <span class="meta-tag tutor-intel-sev-${escapeHtml(f.severity || "low")}">${escapeHtml(String(f.severity || "low").toUpperCase())}</span>
                  </div>
                  ${f.snippet ? `<pre class="tutor-intel-code">${escapeHtml(f.snippet)}</pre>` : ""}
                  <div class="meta">${escapeHtml(f.remediation || "")}</div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">Clean scan — 0 findings across ${Number(data.filesScanned || 0)} file(s).</div>`;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error running security audit.";
  }
}

export async function refreshBranchStackView(): Promise<void> {
  const sumEl = domEl("intelStackSummary");
  const layersEl = domEl("intelStackLayers");
  const commentsEl = domEl("intelReviewCommentsList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (!sid) {
    if (sumEl) sumEl.textContent = "No active coding worktree session — run /code to create one.";
    if (layersEl) layersEl.innerHTML = `<div class="meta">Stack review inspects branch commits, uncommitted diff layer, and inline file:line comments.</div>`;
    if (commentsEl) commentsEl.innerHTML = "";
    return;
  }
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/stack`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Failed to inspect stack.";
      return;
    }
    appState.tutorStackReport = data;
    const layers = Array.isArray(data.layers) ? data.layers : [];
    const comments = Array.isArray(data.reviewComments) ? data.reviewComments : [];
    if (sumEl) sumEl.textContent = `Branch ${data.branch || ""} · ${layers.length} layer(s) · ${comments.length} comment(s)`;
    if (layersEl) {
      layersEl.innerHTML = layers.length
        ? layers
            .map(
              (l: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path"><span class="meta-tag ${l.isWorkingTree ? "accent" : ""}">${escapeHtml(l.shortSha)}</span> ${escapeHtml(l.subject)}</span>
                    <span class="meta tabular">${Number(l.filesChanged || 0)}f · +${Number(l.insertions || 0)}/-${Number(l.deletions || 0)}</span>
                  </div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No stacked commits or uncommitted changes ahead of base ref.</div>`;
    }
    if (commentsEl) {
      commentsEl.innerHTML = comments.length
        ? comments
            .slice()
            .reverse()
            .map(
              (c: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path">${escapeHtml(c.path)}:${Number(c.line)}</span>
                    <span class="meta-tag">${escapeHtml(c.severity || "suggestion")}</span>
                  </div>
                  <div>${escapeHtml(c.body || "")}</div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No inline review comments yet.</div>`;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error refreshing branch stack.";
  }
}

export async function runShipChecklistView(): Promise<void> {
  const sumEl = domEl("intelShipSummary");
  const outEl = domEl("intelShipOutput");
  const prBtn = domEl("intelShipOpenPrBtn");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const runTests = Boolean((domEl("intelShipRunTestsCheck") as HTMLInputElement | null)?.checked);
  if (!sid) {
    if (sumEl) sumEl.textContent = "Create or select a coding worktree session (/code) to run /ship gates.";
    if (outEl) outEl.innerHTML = `<div class="meta">No active worktree session selected.</div>`;
    prBtn?.classList.add("hidden");
    return;
  }
  if (sumEl) sumEl.textContent = "Running /ship verification gates...";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/ship-check`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ runTests, testCommand: "npm test" }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "/ship checks failed.";
      return;
    }
    appState.tutorShipReport = data;
    const cl = data.checklist || { readyToShip: false, steps: [], summary: "" };
    if (sumEl) sumEl.textContent = String(cl.summary || "");
    prBtn?.classList.toggle("hidden", !cl.readyToShip);
    if (outEl) {
      const su = data.stratumUpdate;
      const stratumRow = su
        ? `
            <div class="tutor-intel-row">
              <div class="tutor-intel-row-head">
                <strong>Stratum Memory Sync</strong>
                <span class="meta-tag tutor-intel-step-${su.taintedBlocked ? "warn" : "pass"}">${su.taintedBlocked ? "GATED" : "SYNCED"}</span>
              </div>
              <div class="meta">L1 notes: +${Number(su.l1Added || 0)} added, ${Number(su.l1Updated || 0)} updated, ${Number(su.l1Reverified || 0)} re-verified, ${Number(su.l1Blocked || 0)} blocked by provenance gate · L2 ledger ${su.l2Recorded ? "recorded" : "skipped"}.</div>
            </div>
          `
        : "";
      outEl.innerHTML =
        (Array.isArray(cl.steps) ? cl.steps : [])
          .map(
            (st: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>${escapeHtml(st.label)}</strong>
                  <span class="meta-tag tutor-intel-step-${escapeHtml(st.status || "warn")}">${escapeHtml(String(st.status || "").toUpperCase())}</span>
                </div>
                <div class="meta">${escapeHtml(st.detail || "")}</div>
              </div>
            `
          )
          .join("") + stratumRow;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error running /ship checks.";
  }
}

export async function refreshStratumMemoryView(doRefreshIndex = false, keepNotice = false): Promise<void> {
  const sumEl = domEl("intelStratumSummary");
  const outEl = domEl("intelStratumOutput");
  const noticeEl = domEl("intelStratumNotice");
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (sumEl) sumEl.textContent = doRefreshIndex ? "Refreshing Stratum L0 index & staleness..." : "Loading Stratum memory...";
  try {
    if (doRefreshIndex) {
      await fetch(resolveSiteUrl("api/coding/stratum/refresh"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ sessionId: sid }),
      });
    }
    const qs = new URLSearchParams();
    if (sid) qs.set("sessionId", sid);
    qs.set("includeStale", "1");
    const resp = await fetch(resolveSiteUrl(`api/coding/stratum?${qs.toString()}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Unable to load Stratum memory.";
      return;
    }
    const l0 = data.l0 || {};
    const sym = l0.symbolSummary || {};
    const coEdges = Array.isArray(l0.coChangeEdges) ? l0.coChangeEdges : [];
    const l1Notes = Array.isArray(data.l1Notes) ? data.l1Notes : [];
    const l2Ledger = Array.isArray(data.l2Ledger) ? data.l2Ledger : [];
    const rejected = Array.isArray(data.rejectedPromotions) ? data.rejectedPromotions : [];
    const staleCount = Number(data.staleCount || 0);
    if (sumEl) {
      sumEl.textContent = `L0: ${Number(sym.files || 0)} files · ${coEdges.length} co-change edges | L1: ${l1Notes.length} notes (${staleCount} stale) | L2: ${l2Ledger.length} runs | Blocked: ${rejected.length}`;
    }
    if (noticeEl && !keepNotice) {
      noticeEl.textContent = "";
      noticeEl.classList.add("hidden");
    }
    if (!outEl) return;

    const l1Html = l1Notes.length
      ? l1Notes
          .slice(0, 12)
          .map(
            (n: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>[${escapeHtml(String(n.kind || "note"))}] ${escapeHtml(String(n.title || ""))}</strong>
                  <div class="btns">
                    <span class="meta-tag tutor-intel-step-${n.stale ? "warn" : "pass"}">${n.stale ? "STALE" : "VERIFIED"}</span>
                    <button type="button" class="batch-btn" data-stratum-del="${escapeHtml(String(n.id || ""))}" aria-label="Delete Stratum note ${escapeHtml(String(n.title || ""))}">Delete</button>
                  </div>
                </div>
                <div class="meta">${escapeHtml(String(n.content || ""))}${n.command ? ` · cmd: ${escapeHtml(String(n.command))}` : ""}${n.pinnedCommit ? ` · @${escapeHtml(String(n.pinnedCommit).slice(0, 7))}` : ""} · hits: ${Number(n.hitCount || 0)}</div>
                ${n.stale && n.staleReason ? `<div class="meta">${escapeHtml(String(n.staleReason))}</div>` : ""}
              </div>
            `
          )
          .join("")
      : `<div class="meta">No verified L1 notes yet. Save one above or pass /ship checks.</div>`;

    const edgeHtml = coEdges.length
      ? `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>L0 Top Co-Change Edges</strong><span class="meta tabular">${coEdges.length} edge(s)</span></div><div class="meta">${coEdges
          .slice(0, 6)
          .map((e: any) => `${escapeHtml(String(e.from))} ↔ ${escapeHtml(String(e.to))} (${Number(e.count || 1)}x)`)
          .join(" · ")}</div></div>`
      : "";

    const l2Html = l2Ledger.length
      ? l2Ledger
          .slice(-4)
          .reverse()
          .map(
            (r: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>L2 · ${escapeHtml(String(r.title || "Run"))}</strong>
                  <span class="meta-tag tutor-intel-step-${r.outcome === "shipped" ? "pass" : "warn"}">${escapeHtml(String(r.outcome || "partial").toUpperCase())}</span>
                </div>
                <div class="meta">${escapeHtml(String(r.summary || ""))}</div>
              </div>
            `
          )
          .join("")
      : "";

    const rejHtml = rejected.length
      ? `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>Provenance Gate Audit (Blocked)</strong><span class="meta-tag tutor-intel-step-warn">${rejected.length}</span></div><div class="meta">${rejected
          .slice(-3)
          .reverse()
          .map((r: any) => `${escapeHtml(String(r.rule || "RAC"))}: ${escapeHtml(String(r.title || ""))}`)
          .join(" · ")}</div></div>`
      : "";

    outEl.innerHTML = l1Html + edgeHtml + l2Html + rejHtml;
    outEl.querySelectorAll("button[data-stratum-del]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const noteId = String(btn.dataset.stratumDel || "").trim();
        if (!noteId) return;
        const delResp = await fetch(
          resolveSiteUrl(`api/coding/stratum/notes/${encodeURIComponent(noteId)}${sid ? `?sessionId=${encodeURIComponent(sid)}` : ""}`),
          {
            method: "DELETE",
            credentials: "same-origin",
            headers: edgeAuthHeaders(),
          }
        ).catch(() => null);
        if (delResp?.ok) {
          await refreshStratumMemoryView(false);
        }
      });
    });
  } catch {
    if (sumEl) sumEl.textContent = "Network error loading Stratum memory.";
  }
}

let goalLoopTimerHandle: any = null;

function renderGoalLoopUi(): void {
  const st = appState.tutorGoalLoopState;
  const metaEl = domEl("intelGoalStatusMeta");
  const startBtn = domEl("intelGoalStartBtn");
  const stopBtn = domEl("intelGoalStopBtn");
  const logEl = domEl("intelGoalLog");
  const banner = domEl("tutorGoalLoopBanner");
  const bannerText = domEl("tutorGoalLoopBannerText");
  const bannerStop = domEl("tutorGoalBannerStopBtn");

  if (!st) {
    if (metaEl) metaEl.textContent = "Idle";
    startBtn?.classList.remove("hidden");
    stopBtn?.classList.add("hidden");
    banner?.classList.add("hidden");
    return;
  }
  const running = Boolean(st.running);
  const label = `${st.statusText || (running ? "Running" : "Stopped")} · ${st.iteration}/${st.maxIterations} (${st.condition})`;
  if (metaEl) metaEl.textContent = label;
  startBtn?.classList.toggle("hidden", running);
  stopBtn?.classList.toggle("hidden", !running);
  banner?.classList.toggle("hidden", !running && !st.showBanner);
  if (bannerText) bannerText.textContent = label;
  bannerStop?.classList.toggle("hidden", !running);
  if (logEl) {
    const logs = Array.isArray(st.logs) ? st.logs : [];
    logEl.innerHTML = logs.length
      ? logs.slice(-8).map((l: string) => `<div class="meta tabular">${escapeHtml(l)}</div>`).join("")
      : `<div class="meta">Waiting for first iteration...</div>`;
  }
}

export function stopGoalLoop(reason = "Stopped by user.", hideBanner = false): void {
  if (goalLoopTimerHandle) {
    clearTimeout(goalLoopTimerHandle);
    goalLoopTimerHandle = null;
  }
  if (appState.tutorGoalLoopState) {
    appState.tutorGoalLoopState.running = false;
    if (hideBanner) appState.tutorGoalLoopState.showBanner = false;
    appState.tutorGoalLoopState.statusText = reason;
    appState.tutorGoalLoopState.logs = [
      ...(appState.tutorGoalLoopState.logs || []),
      `[${new Date().toLocaleTimeString()}] ${reason}`,
    ].slice(-20);
  }
  renderGoalLoopUi();
}

export async function startGoalLoop(opts: { condition?: string; maxIterations?: number; intervalMs?: number } = {}): Promise<void> {
  if (goalLoopTimerHandle) clearTimeout(goalLoopTimerHandle);
  const rawCond = String(
    opts.condition ?? (domEl("intelGoalConditionInput") as HTMLInputElement | null)?.value ?? "diagnostics"
  ).trim();
  const parsed = parseGoalCommandArg(rawCond);
  const maxIterations = Math.max(
    1,
    Math.min(20, Number(opts.maxIterations ?? (domEl("intelGoalMaxInput") as HTMLInputElement | null)?.value ?? parsed.maxIterations))
  );
  const rawInterval = String((domEl("intelGoalIntervalInput") as HTMLInputElement | null)?.value || "").trim();
  const intervalMs = opts.intervalMs || (rawInterval ? parseLoopIntervalMs(rawInterval) : parsed.intervalMs || 0);

  appState.tutorGoalLoopState = {
    running: true,
    showBanner: true,
    condition: parsed.condition,
    mode: parsed.mode,
    iteration: 0,
    maxIterations,
    intervalMs,
    statusText: "Starting",
    logs: [],
  };
  renderGoalLoopUi();

  const step = async () => {
    const st = appState.tutorGoalLoopState;
    if (!st || !st.running) return;
    st.iteration += 1;
    st.statusText = `Iterating (${st.mode})`;
    renderGoalLoopUi();

    const sid = String(appState.codingActiveSessionId || "").trim();
    const stamp = new Date().toLocaleTimeString();

    if (st.mode === "diagnostics" && sid) {
      try {
        const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/diagnostics`), {
          method: "POST",
          credentials: "same-origin",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({}),
        });
        const data = await resp.json().catch(() => null);
        const errs = Number(data?.errorCount ?? -1);
        const ev = evaluateGoalExitCondition({
          mode: "diagnostics",
          errorCount: errs,
          iteration: st.iteration,
          maxIterations: st.maxIterations,
        });
        st.logs.push(`[${stamp}] #${st.iteration}: diagnostics -> ${errs} error(s)`);
        if (ev.done) {
          stopGoalLoop(ev.green ? "Green ✓" : ev.reason);
          return;
        }
      } catch {
        st.logs.push(`[${stamp}] #${st.iteration}: diagnostics request failed`);
      }
    } else if (st.mode === "command" && sid) {
      try {
        const cmd = splitCodingShellCommand(st.condition);
        const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/exec`), {
          method: "POST",
          credentials: "same-origin",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ command: cmd.command, args: cmd.args }),
        });
        const data = await resp.json().catch(() => null);
        const code = Number(data?.exitCode ?? (data?.ok ? 0 : 1));
        const ev = evaluateGoalExitCondition({
          mode: "command",
          exitCode: code,
          iteration: st.iteration,
          maxIterations: st.maxIterations,
        });
        st.logs.push(`[${stamp}] #${st.iteration}: ${st.condition} -> exit ${code}`);
        if (ev.done) {
          stopGoalLoop(ev.green ? "Green ✓" : ev.reason);
          return;
        }
      } catch {
        st.logs.push(`[${stamp}] #${st.iteration}: command failed`);
      }
    } else if ((st.mode === "diagnostics" || st.mode === "command") && !sid) {
      st.logs.push(
        `[${stamp}] #${st.iteration}: No active coding worktree session — run /code first to loop ${st.mode} checks.`
      );
      stopGoalLoop("Needs /code session", false);
      return;
    } else {
      const { activeId } = getTutorThreadsState();
      st.logs.push(`[${stamp}] #${st.iteration}: dispatching prompt check (${st.condition.slice(0, 60)})`);
      renderGoalLoopUi();
      await executeThreadTurn(activeId, {
        prompt: `Goal loop iteration ${st.iteration}/${st.maxIterations}: verify and advance goal — ${st.condition}`,
      });
      if (st.iteration >= st.maxIterations) {
        stopGoalLoop(`Completed ${st.maxIterations} iteration(s).`);
        return;
      }
    }

    if (st.running) {
      const delay = st.intervalMs > 0 ? st.intervalMs : 12_000;
      st.statusText = `Waiting ${Math.round(delay / 1000)}s`;
      renderGoalLoopUi();
      goalLoopTimerHandle = setTimeout(() => void step(), delay);
    }
  };

  void step();
}

function setTutorAttachNotice(msg = "", tone: "ok" | "err" | "" = ""): void {
  const el = domEl("tutorAttachNotice");
  if (!el) return;
  const clean = String(msg || "").trim();
  el.textContent = clean;
  el.classList.toggle("hidden", !clean);
  el.classList.toggle("err", tone === "err");
}

export function renderTutorPendingAttachments(): void {
  const row = domEl("tutorAttachmentsRow");
  if (!row) return;
  const list: StagedChatAttachment[] = Array.isArray(appState.tutorPendingAttachments)
    ? appState.tutorPendingAttachments
    : [];
  if (!list.length) {
    row.replaceChildren();
    row.classList.add("hidden");
    return;
  }
  const chips = list.map((att, idx) => {
    const chip = document.createElement("div");
    chip.className = "tutor-attach-chip";
    chip.setAttribute("role", "listitem");

    const badge = document.createElement("span");
    badge.className = "meta-tag";
    badge.textContent = String(att.kind || "file").toUpperCase();

    const name = document.createElement("span");
    name.className = "tutor-attach-name";
    name.textContent = att.name;
    name.title = att.name;

    const size = document.createElement("span");
    size.className = "meta tabular";
    size.textContent = formatAttachmentSize(att.sizeBytes);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "tutor-attach-remove";
    rm.textContent = "×";
    rm.title = `Remove ${att.name}`;
    rm.setAttribute("aria-label", `Remove ${att.name}`);
    rm.addEventListener("click", () => {
      const cur = Array.isArray(appState.tutorPendingAttachments) ? appState.tutorPendingAttachments : [];
      appState.tutorPendingAttachments = cur.filter((_, i) => i !== idx);
      setTutorAttachNotice("");
      renderTutorPendingAttachments();
    });

    chip.append(badge, name, size, rm);
    return chip;
  });
  row.replaceChildren(...chips);
  row.classList.remove("hidden");
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export async function addFilesToChatComposer(files: FileList | File[] | null | undefined): Promise<void> {
  const incoming = files ? Array.from(files) : [];
  if (!incoming.length) return;
  const current: StagedChatAttachment[] = Array.isArray(appState.tutorPendingAttachments)
    ? [...appState.tutorPendingAttachments]
    : [];
  const errors: string[] = [];

  for (const file of incoming) {
    if (current.length >= MAX_CHAT_ATTACHMENTS) {
      errors.push(`Maximum ${MAX_CHAT_ATTACHMENTS} files per message.`);
      break;
    }
    const existingTotal = current.reduce((acc, item) => acc + (Number(item.sizeBytes) || 0), 0);
    if (existingTotal + (file.size || 0) > MAX_TOTAL_ATTACHMENTS_BYTES) {
      errors.push(`Total attachments exceed ${formatAttachmentSize(MAX_TOTAL_ATTACHMENTS_BYTES)}.`);
      break;
    }
    const verdict = classifyChatAttachmentFile({
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (!verdict.ok) {
      errors.push(verdict.error);
      continue;
    }
    try {
      const staged: StagedChatAttachment = {
        id: makeThreadUid("att"),
        name: file.name,
        mimeType: verdict.normalizedMime,
        sizeBytes: file.size || 0,
        kind: verdict.kind,
      };
      if (verdict.kind === "text") {
        staged.textContent = await file.text();
      } else {
        staged.base64Data = await readFileAsBase64(file);
      }
      current.push(staged);
    } catch (err: any) {
      errors.push(err?.message || `Failed to read "${file.name}".`);
    }
  }

  appState.tutorPendingAttachments = current;
  renderTutorPendingAttachments();
  if (errors.length) {
    setTutorAttachNotice(errors[0], "err");
  } else {
    setTutorAttachNotice("");
  }
}

export function createNewChatThread(opts: { temporary?: boolean; focusInput?: boolean } = {}): any {
  const threads = [...loadProjectThreads()];
  const isTemp = Boolean(opts.temporary);
  const id = makeThreadUid(isTemp ? "temp" : "chat");
  const savedCount = threads.filter((t: any) => !t?.temporary && t?.role !== "coordinator" && !t?.isCoordinator).length;
  const tempCount = threads.filter((t: any) => Boolean(t?.temporary)).length;
  const title = isTemp
    ? tempCount === 0
      ? "Temporary Chat"
      : `Temporary Chat ${tempCount + 1}`
    : `Chat ${savedCount + 1}`;
  const nowIso = new Date().toISOString();
  const nextThread = {
    id,
    title,
    role: "worker",
    isCoordinator: false,
    ...(isTemp ? { temporary: true } : {}),
    nodes: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  threads.push(nextThread);
  saveProjectThreads(threads, id);
  renderTutorAll();
  renderUndoClearBanner();
  if (opts.focusInput !== false) {
    (domEl("tutorInputBox") as HTMLTextAreaElement | null)?.focus();
  }
  return nextThread;
}

export function toggleTemporaryChatMode(forceState?: boolean): void {
  const { threads, activeId } = getTutorThreadsState();
  const active = threads.find((t: any) => t.id === activeId) || threads[0];
  const currentlyTemp = Boolean(active?.temporary);
  const wantTemp = typeof forceState === "boolean" ? forceState : !currentlyTemp;
  if (wantTemp) {
    if (active && !active.temporary) {
      appState.tutorLastSavedThreadId = active.id;
    }
    createNewChatThread({ temporary: true, focusInput: true });
    return;
  }
  const nextThreads = threads.filter((t: any) => !t?.temporary);
  const fallbackCoord = nextThreads.find((t: any) => t.role === "coordinator" || t.isCoordinator) || nextThreads[0];
  const restoreId =
    appState.tutorLastSavedThreadId && nextThreads.some((t: any) => t.id === appState.tutorLastSavedThreadId)
      ? appState.tutorLastSavedThreadId
      : fallbackCoord?.id || "";
  saveProjectThreads(nextThreads, restoreId);
  renderTutorAll();
  renderUndoClearBanner();
  (domEl("tutorInputBox") as HTMLTextAreaElement | null)?.focus();
}

export function deleteChatThreadById(targetId?: string): void {
  const { threads, activeId } = getTutorThreadsState();
  const tid = String(targetId || activeId || "").trim();
  const target = threads.find((t: any) => t.id === tid);
  if (!target) return;
  if (target.role === "coordinator" || target.isCoordinator) {
    if (target.id !== activeId) {
      saveProjectThreads(threads, target.id);
    }
    clearActiveThreadWithUndo();
    return;
  }
  const abortCtrl = tutorThreadAbortMap.get(target.id);
  if (abortCtrl) abortCtrl.abort();
  const res = deleteChatThreadFromList(threads, target.id, activeId);
  if (!res.deletedThread) return;
  if (!res.deletedThread.temporary) {
    appState.tutorDeletedThreadUndoBuffer = {
      thread: res.deletedThread,
      index: res.deletedIndex,
    };
    appState.tutorClearUndoBuffer = null;
  }
  saveProjectThreads(res.nextThreads, res.nextActiveId);
  renderTutorAll();
  renderUndoClearBanner();
}

export function renderUndoClearBanner(): void {
  const banner = domEl("tutorUndoClearBanner");
  const txt = domEl("tutorUndoClearText");
  const btn = domEl("tutorUndoClearBtn");
  const clearBuf = appState.tutorClearUndoBuffer;
  const delBuf = appState.tutorDeletedThreadUndoBuffer;
  if (!banner) return;
  const { activeId } = getTutorThreadsState();
  const clearVisible = Boolean(clearBuf && clearBuf.threadId === activeId);
  const delVisible = Boolean(!clearVisible && delBuf?.thread);
  const visible = clearVisible || delVisible;
  banner.classList.toggle("hidden", !visible);
  if (clearVisible && txt) {
    const count = Array.isArray(clearBuf.nodes) ? clearBuf.nodes.length : 0;
    txt.textContent = `Cleared ${count} message(s) from "${clearBuf.title || "Thread"}".`;
    if (btn) btn.textContent = "Undo Clear (/undo)";
  } else if (delVisible && txt) {
    txt.textContent = `Deleted "${delBuf.thread.title || "Chat"}".`;
    if (btn) btn.textContent = "Undo Delete";
  }
}

export function clearActiveThreadWithUndo(): void {
  const { threads, activeId } = getTutorThreadsState();
  const active = threads.find((t: any) => t.id === activeId);
  if (!active) return;
  const undoBuf = createClearUndoBuffer(active);
  if (!undoBuf) {
    setBannerNotice("tutorRewindStatusNotice", "Thread is already empty.", "ok");
    return;
  }
  appState.tutorClearUndoBuffer = undoBuf;
  appState.tutorDeletedThreadUndoBuffer = null;
  active.nodes = [];
  active.activeRootId = "";
  active.compactionSummary = "";
  delete active.ropeRootHash;
  delete active.ropeParentRootHash;
  delete active.ropeNodes;
  delete active.hashropeStats;
  active.updatedAt = new Date().toISOString();
  saveProjectThreads(threads, active.id);
  renderTutorAll();
  renderUndoClearBanner();
  if (appState.tutorContextOpen) void refreshContextInspector();
}

export function undoClearActiveThread(): boolean {
  const delBuf = appState.tutorDeletedThreadUndoBuffer;
  if (delBuf?.thread && !appState.tutorClearUndoBuffer) {
    const { threads } = getTutorThreadsState();
    const list = [...threads];
    const insertAt = Math.max(0, Math.min(list.length, Number(delBuf.index) || list.length));
    list.splice(insertAt, 0, delBuf.thread);
    appState.tutorDeletedThreadUndoBuffer = null;
    saveProjectThreads(list, delBuf.thread.id);
    renderTutorAll();
    renderUndoClearBanner();
    return true;
  }
  const buf = appState.tutorClearUndoBuffer;
  if (!buf) return false;
  const { threads } = getTutorThreadsState();
  const target = threads.find((t: any) => t.id === buf.threadId);
  if (!target) return false;
  const ok = restoreClearedThread(target, buf);
  if (!ok) return false;
  const firstNodeId = Array.isArray(target.nodes) && target.nodes[0]?.id ? String(target.nodes[0].id) : "";
  if (firstNodeId) target.activeRootId = firstNodeId;
  delete target.ropeRootHash;
  delete target.ropeParentRootHash;
  delete target.ropeNodes;
  delete target.hashropeStats;
  appState.tutorClearUndoBuffer = null;
  saveProjectThreads(threads, target.id);
  renderTutorAll();
  renderUndoClearBanner();
  if (appState.tutorContextOpen) void refreshContextInspector();
  return true;
}

export async function runManualCompaction(focus = ""): Promise<void> {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === activeId) || threads[0];
  if (!thread) return;
  const activeNodes = getActiveThreadNodes(thread);
  if (!activeNodes.length) {
    setBannerNotice("tutorCompactStatusNotice", "No messages to compact yet.", "err");
    return;
  }
  const cleanFocus = String(focus || "").trim();
  const keepRecent = activeNodes.length > 2 ? 2 : 0;
  const messages = activeNodes.map((n: any) => ({
    role: n.role === "user" ? "user" : "model",
    text: String(n.text || ""),
  }));

  setBannerNotice("tutorCompactStatusNotice", "Compacting conversation...", "ok");
  let summary = "";
  let mode = "deterministic";
  let savedTokens = 0;
  let savedPct = 0;

  try {
    const resp = await fetch(resolveSiteUrl("api/project/compact"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ messages, focus: cleanFocus, keepRecent }),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      if (data?.ok && data.summary) {
        summary = String(data.summary);
        mode = String(data.mode || "deterministic");
        savedTokens = Number(data.savedTokens || 0);
        savedPct = Number(data.savedPct || 0);
      }
    }
  } catch {}

  if (!summary) {
    const foldCount = Math.max(1, activeNodes.length - keepRecent);
    summary = buildDeterministicCompactionSummary(messages.slice(0, foldCount), cleanFocus);
    mode = "deterministic";
  }

  // Save pre-compaction thread snapshot into undo buffer so user can revert if needed.
  appState.tutorClearUndoBuffer = createClearUndoBuffer(thread);

  const keptTail = keepRecent > 0 ? activeNodes.slice(-keepRecent).map((n: any) => ({ ...n })) : [];
  if (keptTail.length > 0) {
    keptTail[0].parentId = "";
    for (let i = 1; i < keptTail.length; i++) {
      keptTail[i - 1].activeChildId = keptTail[i].id;
      keptTail[i].parentId = keptTail[i - 1].id;
    }
    keptTail[keptTail.length - 1].activeChildId = "";
  }
  thread.nodes = keptTail;
  thread.activeRootId = keptTail[0]?.id || "";
  thread.compactionSummary = summary;
  delete thread.ropeRootHash;
  delete thread.ropeParentRootHash;
  delete thread.ropeNodes;
  delete thread.hashropeStats;
  thread.updatedAt = new Date().toISOString();
  replaceThreadInCache(thread);
  renderTutorAll();
  renderUndoClearBanner();

  const detail = savedTokens > 0
    ? `Compacted (${mode}) · saved ~${savedTokens.toLocaleString()} tok (${savedPct}%).`
    : `Compacted (${mode}) · anchor saved for future turns.`;
  setBannerNotice("tutorCompactStatusNotice", detail, "ok");
  const focusInp = domEl("tutorCompactFocusInput") as HTMLInputElement | null;
  if (focusInp) focusInp.value = "";
  await refreshContextInspector();
}

export async function captureTurnCheckpoint(thread: any, label: string): Promise<any | null> {
  if (!thread) return null;
  const activeNodes = getActiveThreadNodes(thread);
  const existing = Array.isArray(thread.checkpoints) ? [...thread.checkpoints] : [];
  const turnIndex = existing.length + 1;
  const lastNodeId = activeNodes.length ? String(activeNodes[activeNodes.length - 1]?.id || "") : "";
  const checkpointId = makeThreadUid("cp");
  const cleanLabel = String(label || `Turn ${turnIndex}`).replace(/\s+/g, " ").trim().slice(0, 96);

  const cpIsCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  const activeCodingSid = cpIsCodePack ? (appState.codingActiveSessionId || "") : "";
  let record = buildTurnCheckpointRecord({
    checkpointId,
    sessionId: activeCodingSid || undefined,
    threadId: thread.id,
    turnIndex,
    nodeCount: activeNodes.length,
    lastNodeId,
    label: cleanLabel,
  });

  if (activeCodingSid) {
    try {
      const resp = await fetch(
        resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(activeCodingSid)}/checkpoints`),
        {
          method: "POST",
          credentials: "same-origin",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            threadId: thread.id,
            turnIndex,
            nodeCount: activeNodes.length,
            lastNodeId,
            label: cleanLabel,
          }),
        }
      );
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        const remote = data?.checkpoint || data;
        if (remote?.checkpointId) {
          record = buildTurnCheckpointRecord({
            ...record,
            checkpointId: remote.checkpointId,
            gitCommit: remote.gitCommit || "",
            gitBranch: remote.gitBranch || "",
            worktreeDirty: typeof remote.worktreeDirty === "boolean" ? remote.worktreeDirty : undefined,
            createdAt: remote.createdAt || record.createdAt,
          });
        }
      }
    } catch {}
  }

  thread.checkpoints = [...existing.filter((c: any) => c.checkpointId !== record.checkpointId), record].slice(-30);
  replaceThreadInCache(thread);
  return record;
}

export function renderRewindPopover(checkpoints?: any[]): void {
  const listEl = domEl("tutorRewindList");
  if (!listEl) return;
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === activeId) || threads[0];
  const merged = Array.isArray(checkpoints)
    ? checkpoints
    : Array.isArray(appState.tutorRewindCheckpoints) && appState.tutorRewindCheckpoints.length
      ? appState.tutorRewindCheckpoints
      : Array.isArray(thread?.checkpoints)
        ? thread.checkpoints
        : [];
  const items = [...merged].reverse();

  if (!items.length) {
    listEl.innerHTML = `<div class="meta">No checkpoints saved yet. Checkpoints are captured automatically before each turn, or click <strong>Save Checkpoint</strong>.</div>`;
    return;
  }

  listEl.innerHTML = items
    .map((cp: any) => {
      const sha = cp.gitCommit ? String(cp.gitCommit).slice(0, 7) : "";
      const when = cp.createdAt ? new Date(cp.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
      return `
        <div class="tutor-rewind-item" data-cp-id="${escapeHtml(cp.checkpointId)}">
          <div class="tutor-rewind-head">
            <div>
              <strong>#${Number(cp.turnIndex || 0)} · ${escapeHtml(cp.label || "Checkpoint")}</strong>
              <div class="meta tabular">${Number(cp.nodeCount || 0)} msg(s)${when ? ` · ${escapeHtml(when)}` : ""}${sha ? ` · git <code>${escapeHtml(sha)}</code>` : ""}${cp.worktreeDirty ? " · dirty" : ""}</div>
            </div>
            <button type="button" class="batch-btn" data-rewind-cp="${escapeHtml(cp.checkpointId)}">Rewind Here</button>
          </div>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll("button[data-rewind-cp]").forEach((btn: any) => {
    btn.addEventListener("click", () => void executeRewindCheckpoint(String(btn.dataset.rewindCp || "")));
  });
}

export async function refreshRewindCheckpoints(): Promise<void> {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === activeId) || threads[0];
  const localList: any[] = Array.isArray(thread?.checkpoints) ? [...thread.checkpoints] : [];
  const byId = new Map<string, any>();
  for (const c of localList) if (c?.checkpointId) byId.set(c.checkpointId, c);

  const cpIsCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  if (cpIsCodePack && appState.codingActiveSessionId) {
    try {
      const resp = await fetch(
        resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(appState.codingActiveSessionId)}/checkpoints`),
        { credentials: "same-origin", headers: edgeAuthHeaders() }
      );
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        const remoteList = Array.isArray(data?.checkpoints) ? data.checkpoints : [];
        for (const r of remoteList) {
          if (!r?.checkpointId) continue;
          const prev = byId.get(r.checkpointId) || {};
          byId.set(r.checkpointId, { ...prev, ...r });
        }
      }
    } catch {}
  }

  const merged = Array.from(byId.values()).sort((a, b) =>
    String(a.createdAt || "").localeCompare(String(b.createdAt || ""))
  );
  appState.tutorRewindCheckpoints = merged;
  renderRewindPopover(merged);
}

export async function executeRewindCheckpoint(checkpointId: string): Promise<void> {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === activeId) || threads[0];
  if (!thread) return;
  const list = Array.isArray(appState.tutorRewindCheckpoints) && appState.tutorRewindCheckpoints.length
    ? appState.tutorRewindCheckpoints
    : Array.isArray(thread.checkpoints)
      ? thread.checkpoints
      : [];

  let targetId = String(checkpointId || "").trim();
  if (!targetId || targetId === "last") {
    targetId = String(list[list.length - 1]?.checkpointId || "");
  }
  const activeNodes = getActiveThreadNodes(thread);
  const preview = computeRewindPreview(activeNodes, list, targetId);
  if (!preview.ok || !preview.target) {
    setBannerNotice("tutorRewindStatusNotice", preview.error || "Checkpoint not found.", "err");
    return;
  }

  let gitNote = "";
  const rwIsCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  if (rwIsCodePack && preview.target.gitCommit && appState.codingActiveSessionId) {
    try {
      const resp = await fetch(
        resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(appState.codingActiveSessionId)}/rewind`),
        {
          method: "POST",
          credentials: "same-origin",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ checkpointId: targetId }),
        }
      );
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        setBannerNotice("tutorRewindStatusNotice", data?.error || "Git worktree rewind failed.", "err");
        return;
      }
      gitNote = ` + worktree (${String(preview.target.gitCommit).slice(0, 7)})`;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-kb-coding-event", { detail: { name: "code_rewind", status: "done" } }));
      }
    } catch (err: any) {
      setBannerNotice("tutorRewindStatusNotice", `Rewind failed: ${err?.message || "network error"}`, "err");
      return;
    }
  }

  const keptNodes = preview.keptNodes.map((n: any) => ({ ...n }));
  if (keptNodes.length > 0) keptNodes[keptNodes.length - 1].activeChildId = "";
  thread.nodes = keptNodes;
  thread.activeRootId = keptNodes[0]?.id || "";
  delete thread.ropeRootHash;
  delete thread.ropeParentRootHash;
  delete thread.ropeNodes;
  delete thread.hashropeStats;
  thread.updatedAt = new Date().toISOString();
  replaceThreadInCache(thread);
  renderTutorAll();
  setBannerNotice(
    "tutorRewindStatusNotice",
    `Rewound to #${preview.target.turnIndex} (dropped ${preview.droppedCount} msg(s))${gitNote}.`,
    "ok"
  );
  if (appState.tutorContextOpen) void refreshContextInspector();
}

export function renderTutorAll(): void {
  renderTutorSidebar();
  renderTutorConversation();
  renderAmbientInnerThoughtBar();
  renderArtifactWorkspace();
  renderTutorBatchProgressBar();
  renderTutorAlertsUi();
  renderTutorHashropeMeta();
  renderTutorRoutingPopover();
  renderTutorSplitPane();
  renderHomePriorityDeck();
  renderUndoClearBanner();
}

export async function pollBackgroundJob(
  threadId: string,
  nodeId: string,
  jobId: string,
  _endpointBase = ""
): Promise<void> {
  if (!jobId) return;
  const base = resolveBackgroundJobEndpointBase(_endpointBase);
  const url = base ? `${base.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}` : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}`);
  try {
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (!resp.ok) return;
    const data = await resp.json().catch(() => ({}));
    const job = data?.job || data;
    const threads = loadProjectThreads();
    const th = threads.find((t: any) => t.id === threadId);
    if (!th) return;
    const node = (th.nodes || []).find((n: any) => n.id === nodeId) || th.nodes?.[th.nodes.length - 1];
    if (node && job?.text) node.text = job.text;
    const isWaiting =
      job?.status === "waiting_approval" ||
      job?.status === "paused_browser_takeover" ||
      job?.status === "paused_resumable";
    const isTerminal =
      job?.status === "done" ||
      job?.status === "completed" ||
      job?.status === "error" ||
      job?.status === "failed" ||
      job?.status === "cancelled";
    if (isWaiting || job?.pendingApproval || job?.pendingToolAction || job?.clarification) {
      applyToolApprovalToThread(th, node?.id || "", job?.pendingApproval || job?.pendingToolAction || job?.clarification, {
        clarification: job?.clarification,
        jobId: job?.id || jobId,
      });
      handleApprovalResolvedEvent({ threadId, jobId, pendingApproval: th.pendingApproval });
    } else if (job?.status === "running" || isTerminal) {
      th.pendingApproval = null;
      th.clarification = null;
      th.bgJobStatus = job.status;
    }
    if (isTerminal) {
      th.bgJobId = "";
      th.bgJobStatus = "";
      if (node) ingestModelOutputs(th, node, { finalizeStatus: true });
    }
    replaceThreadInCache(th);
    renderTutorAll();
  } catch {}
}

export async function cancelBackgroundJob(jobId: string, base = ""): Promise<void> {
  if (!jobId) return;
  const endpointBase = resolveBackgroundJobEndpointBase(base);
  const url = endpointBase
    ? `${endpointBase.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}/cancel`
    : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}/cancel`);
  await edgeRelayAwareFetch(url, { method: "POST", headers: edgeAuthHeaders() }).catch(() => {});
}

export async function resumePendingBackgroundJobs(opts: { forcePollNow?: boolean } = {}): Promise<void> {
  const threads = loadProjectThreads();
  for (const th of threads) {
    const activeNodes = Array.isArray(th.nodes) ? th.nodes : [];
    const bgNode = activeNodes.find((n: any) => n?.bgJobId) || activeNodes[activeNodes.length - 1];
    const jobId = String(th.bgJobId || th.pendingJobId || bgNode?.bgJobId || "").trim();
    const nodeId = String(bgNode?.id || th.pendingNodeId || "");
    if (jobId && opts.forcePollNow) {
      await pollBackgroundJob(th.id, nodeId, jobId, th.bgJobEndpoint || "");
    }
  }
}

export function maybeTriggerDeferredBatchSynthesis(_batchId?: string): void {
  // No-op unless an active synthesis batch finished all workers.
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
      const evpiModelNode = evpiPair.modelNode || evpiPair;
      evpiModelNode.toolEvents = [
        {
          id: evpiApprovalId,
          name: "evpi_clarification_gate",
          label: "EVPI · 1-Tap Clarification",
          status: "waiting_approval",
          detail: `EVPI ${Math.round((evpiGate.evpi || 0) * 100)}% (${evpiGate.preferenceKind})`,
        },
      ];
      applyToolApprovalToThread(thread, evpiModelNode.id, {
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
      ...(opts.allowSleepDirectServe ? { allowSleepDirectServe: true } : {}),
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      pinnedIds: Array.from(loadPinnedSourceIds()),
      codingSessionId: isCodePackReq ? (appState.codingActiveSessionId || "") : "",
      primaryModel: routeCfg.model || "gemini-4-hydrogen",
      thinkingLevel: routeCfg.thinkingLevel || (domEl("tutorDepthSelect") as HTMLSelectElement | null)?.value || "HIGH",
      domainPackId: pack?.id || "",
      ...(localStudyState.mistakes.length > 0 ? { studyState: localStudyState } : {}),
      messages: conversationMessages,
    };

    const resp = await fetch(resolveSiteUrl("api/project/chat"), {
      method: "POST",
      credentials: "same-origin",
      headers: searchProviderKeyHeaders(edgeAuthHeaders({ "Content-Type": "application/json" })),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    if (!resp.ok || !resp.body) {
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0) {
        const gen = await callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: conversationMessages.map((m: any) => ({
            role: m.role,
            parts: Array.isArray(m.parts) ? m.parts : [{ text: m.text }],
          })),
          systemInstruction: loadProjectInstructions(),
          primaryModel: "gemini-3.5-flash-lite",
        });
        modelNode.text = gen.text;
        modelNode.model = gen.model;
      } else {
        const errData = await resp.json().catch(() => ({}));
        modelNode.text = errData?.error || `Server AI unavailable (HTTP ${resp.status}). Add a Gemini API key in Keys tab or configure GEMINI_API_KEY.`;
      }
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }

    const { paused } = await consumeChatSseStream(resp, thread, modelNode, { initialText: "" });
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
      modelNode.text = modelNode.text || `Request failed: ${err?.message || "network error"}`;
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
      await executeThreadTurn(tid, { prompt: answer, clarificationResolved: true });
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
        pendingAction: { choiceOptions: desc.choiceOptions },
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
      await executeThreadTurn(th.id, {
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
      const { paused } = await consumeChatSseStream(resp, th, modelNode, { initialText: modelNode.text || "" });
      if (!paused) {
        ingestModelOutputs(th, modelNode, { finalizeStatus: true });
      } else {
        modelNode.isStreaming = false;
        th.isStreaming = false;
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
    void executeThreadTurn(activeId, { prompt });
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
    setPlanMode(false);
    void executeThreadTurn(targetThreadId, {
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
      const modelNode = pair.modelNode || pair;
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

    void executeThreadTurn(thread.id, {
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
      ? activeManifestForSlash.capabilities.showCodeSlashTools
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
      await executeThreadTurn(activeId, {
        displayUserText: raw,
        prompt: `Use the real-time web search MCP tool (mcp__realtime-web-search__web_search_realtime — set mode: "deep" when multiple items or comprehensive coverage are requested, and scope: "hybrid" for PYQ/exam current affairs) to search the live web and answer thoroughly with verified citations ([W#] / [S#]):\n\n${slash.arg}`,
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
      await executeThreadTurn(activeId, {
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
      await executeThreadTurn(activeId, {
        prompt: slash.arg
          ? `Run tests inside the coding worktree and fix any failures: ${slash.arg}`
          : `Run diagnostics (code_diagnostics) and test suite checks (code_exec) in the coding worktree and report results.`,
      });
      return;
    }
    if (slash?.cmd === "plan") {
      if (inputBox) inputBox.value = "";
      if (slash.arg) {
        setPlanMode(true);
        const { activeId } = getTutorThreadsState();
        await executeThreadTurn(activeId, { prompt: slash.arg });
      } else {
        setPlanMode(!appState.tutorPlanMode);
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
    await executeThreadTurn(activeId, { prompt: raw, attachments: pendingAtts });
  };

  if (sendBtn && !sendBtn.dataset.bound) {
    sendBtn.dataset.bound = "1";
    sendBtn.addEventListener("click", () => void submit());
  }
  if (stopBtn && !stopBtn.dataset.bound) {
    stopBtn.dataset.bound = "1";
    stopBtn.addEventListener("click", () => {
      const { activeId } = getTutorThreadsState();
      const ctrl = tutorThreadAbortMap.get(activeId);
      if (ctrl) ctrl.abort();
    });
  }
  if (inputBox && !inputBox.dataset.bound) {
    inputBox.dataset.bound = "1";
    inputBox.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Tab" && e.shiftKey) {
        if (!getPackFunctionScope(getActiveDomainPack()).isCodePack) return;
        e.preventDefault();
        setPlanMode(!appState.tutorPlanMode);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void submit();
      }
    });
    inputBox.addEventListener("input", () => {
      if (ambientInsightInputTimer) clearTimeout(ambientInsightInputTimer);
      ambientInsightInputTimer = setTimeout(() => {
        ambientInsightInputTimer = null;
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

  const closeActionsMenu = () => {
    appState.tutorActionsMoreOpen = false;
    domEl("tutorActionsMoreMenu")?.classList.add("hidden");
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
    void executeThreadTurn(coord.id, { prompt: summaryPrompt });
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
        void refreshContextInspector();
      }
    });
  }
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
      syncVoiceUi(true, "Listening · Mic live");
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
      voiceMuted ? "Microphone muted" : voiceStream ? "Listening · Mic live" : "Voice ready (mic muted)"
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
    setPlanMode(!appState.tutorPlanMode);
  });
  domEl("tutorPlanExitBtn")?.addEventListener("click", () => {
    setPlanMode(false);
  });
  domEl("tutorSlashContextBtn")?.addEventListener("click", () => {
    setContextPopoverOpen(!appState.tutorContextOpen);
  });
  domEl("tutorContextBudgetMeta")?.addEventListener("click", () => {
    setContextPopoverOpen(!appState.tutorContextOpen);
  });
  domEl("tutorContextRefreshBtn")?.addEventListener("click", () => {
    void refreshContextInspector();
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
}
