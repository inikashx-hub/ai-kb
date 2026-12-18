import {
  SLEEP_INF_DISMISSED_KEY,
  appState,
  DATA,
  DEFAULT_PROJECT_INST,
  HOME_BRIEF_EXPANDED_KEY,
  getActiveDomainPack,
  safeGet,
  safeSet,
  tutorThreadAbortMap,
} from "../core/state.js";
import { copyText, domEl, resolveSiteUrl, setBannerNotice } from "../core/helpers.js";
import { escapeHtml } from "../../lib/studio-core.mjs";
import {
  appendTurnPairToThread,
  buildConversationMessagesFromNodes,
  getActiveThreadNodes,
  makeThreadUid,
  parseArtifactsFromResponse,
  parseSlashCommand,
} from "../../lib/project-core.mjs";
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildLocalStudyStateSnapshot,
  normalizeAuditDecisionEntry,
  recordInterventionFeedback,
} from "../../lib/proactivity-core.mjs";
import { selectAmbientInnerThoughtCue } from "../../lib/sleep-time-compute-core.mjs";
import { getOrderedBrowserKeyEntries, loadBrowserKeyPool } from "./keys.js";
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
          if (te.codingSessionId) {
            appState.codingActiveSessionId = String(te.codingSessionId);
          }
          if (typeof window !== "undefined" && String(te.name || "").startsWith("code_")) {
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
    if (isWaiting || job?.pendingApproval || job?.pendingToolAction || job?.clarification) {
      applyToolApprovalToThread(th, node?.id || "", job?.pendingApproval || job?.pendingToolAction || job?.clarification, {
        clarification: job?.clarification,
        jobId: job?.id || jobId,
      });
      handleApprovalResolvedEvent({ threadId, jobId, pendingApproval: th.pendingApproval });
    } else if (job?.status === "running" || job?.status === "completed" || job?.status === "failed" || job?.status === "cancelled") {
      th.pendingApproval = null;
      th.clarification = null;
      th.bgJobStatus = job.status;
    }
    if (job?.status === "completed" || job?.status === "failed" || job?.status === "cancelled") {
      th.bgJobId = "";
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
    if (th.pendingJobId && opts.forcePollNow) {
      await pollBackgroundJob(th.id, th.pendingNodeId || "", th.pendingJobId, th.bgJobEndpoint || "");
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
    enableToolsOverride?: boolean;
    backgroundOverride?: boolean;
    allowSleepDirectServe?: boolean;
    role?: string;
  } = {}
): Promise<void> {
  const { threads } = getTutorThreadsState();
  let thread = threads.find((t: any) => t.id === threadId) || threads[0];
  if (!thread) return;
  const userText = String(opts.userText || opts.prompt || "").trim();
  if (!userText) return;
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
  const enableTools = Boolean(
    opts.enableToolsOverride ?? ((domEl("tutorToolsCheck") as HTMLInputElement | null)?.checked !== false)
  );

  const priorNodes = getActiveThreadNodes(thread);
  const lastModelNode = [...priorNodes].reverse().find((n: any) => n.role !== "user");
  const lastModelText = String(lastModelNode?.text || "").trim();
  const lastAssistantAskedQuestion = /\?\s*$/.test(lastModelText) || Boolean(thread.clarification);

  if (!opts.clarificationResolved && !opts.backgroundOverride && enableTools && role !== "side") {
    const evpiGate = assessQueryClarificationEvpi({
      queryText: userText,
      topicScope,
      domainPack: pack,
      toolsEnabled: enableTools,
      threadRole: role,
      clarificationResolved: false,
      priorTurnsCount: priorNodes.length,
      lastAssistantAskedQuestion,
      codingSessionActive: Boolean(appState.codingActiveSessionId),
    });
    if (evpiGate.shouldAsk && Array.isArray(evpiGate.choiceOptions) && evpiGate.choiceOptions.length >= 2) {
      const evpiApprovalId = makeThreadUid("evpi_local");
      const evpiPair = appendTurnPairToThread(thread, {
        userText: opts.displayUserText || userText,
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
      });
      evpiModelNode.isStreaming = false;
      thread.isStreaming = false;
      thread.updatedAt = new Date().toISOString();
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }
  }

  const conversationMessages = buildConversationMessagesFromNodes(priorNodes, userText);

  const pair = appendTurnPairToThread(thread, {
    userText: opts.displayUserText || userText,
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
    const body = {
      threadId: thread.id,
      threadTitle: thread.title,
      role,
      mode: opts.mode || "append",
      topicScope,
      preferArtifact,
      enableTools,
      clarificationResolved: Boolean(opts.clarificationResolved),
      background: Boolean(opts.backgroundOverride),
      ...(opts.allowSleepDirectServe ? { allowSleepDirectServe: true } : {}),
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      pinnedIds: Array.from(loadPinnedSourceIds()),
      codingSessionId: appState.codingActiveSessionId || "",
      primaryModel: routeCfg.model || "gemini-4-hydrogen",
      thinkingLevel: routeCfg.thinkingLevel || (domEl("tutorDepthSelect") as HTMLSelectElement | null)?.value || "HIGH",
      domainPackId: pack?.id || "",
      ...(localStudyState.mistakes.length > 0 ? { studyState: localStudyState } : {}),
      messages: conversationMessages,
    };

    const resp = await fetch(resolveSiteUrl("api/project/chat"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    if (!resp.ok || !resp.body) {
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0) {
        const gen = await callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: conversationMessages.map(m => ({ role: m.role, parts: [{ text: m.text }] })),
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
    if (!raw) return;
    const slash = parseSlashCommand(raw);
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
    if (inputBox) inputBox.value = "";
    const { activeId } = getTutorThreadsState();
    await executeThreadTurn(activeId, { prompt: raw });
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
  }

  domEl("tutorNewThreadBtn")?.addEventListener("click", () => {
    const threads = loadProjectThreads();
    const id = makeThreadUid("worker");
    threads.push({
      id,
      title: `Worker ${threads.length}`,
      role: "worker",
      isCoordinator: false,
      nodes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    saveProjectThreads(threads, id);
    renderTutorAll();
  });

  domEl("tutorRoutingBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = !appState.tutorRoutingOpen;
    domEl("tutorRoutingPopover")?.classList.toggle("hidden", !appState.tutorRoutingOpen);
    renderTutorRoutingPopover();
  });
  domEl("tutorRoutingCloseBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = false;
    domEl("tutorRoutingPopover")?.classList.add("hidden");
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
    renderTutorHashropeMeta();
  });
  domEl("tutorHashropeCloseBtn")?.addEventListener("click", () => {
    appState.tutorHashropeOpen = false;
    domEl("tutorHashropePopover")?.classList.add("hidden");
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
    domEl("tutorActionsMoreBtn")?.setAttribute("aria-expanded", "false");
  };

  domEl("tutorActionsMoreBtn")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    appState.tutorActionsMoreOpen = !appState.tutorActionsMoreOpen;
    domEl("tutorActionsMoreMenu")?.classList.toggle("hidden", !appState.tutorActionsMoreOpen);
    domEl("tutorActionsMoreBtn")?.setAttribute("aria-expanded", String(appState.tutorActionsMoreOpen));
  });
  document.addEventListener("click", (e: any) => {
    const wrap = domEl("tutorActionsMoreWrap");
    if (appState.tutorActionsMoreOpen && wrap && !wrap.contains(e.target)) {
      closeActionsMenu();
    }
  });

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
  domEl("tutorOrganizeThreadBtn")?.addEventListener("click", () => {
    closeActionsMenu();
    domEl("tutorChatOrganizeBox")?.classList.toggle("hidden");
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
    const { threads, activeId } = getTutorThreadsState();
    const active = threads.find((t: any) => t.id === activeId);
    if (!active || active.isCoordinator || active.role === "coordinator") return;
    const next = threads.filter((t: any) => t.id !== active.id);
    const coord = next.find((t: any) => t.role === "coordinator" || t.isCoordinator) || next[0];
    saveProjectThreads(next, coord?.id || "");
    renderTutorAll();
  });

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
    if (willOpen && ta) ta.value = loadProjectInstructions();
  });
  domEl("tutorSaveInstBtn")?.addEventListener("click", () => {
    const ta = domEl("tutorInstTextarea") as HTMLTextAreaElement | null;
    saveProjectInstructions(ta?.value || "");
    domEl("tutorInstEditorWrap")?.classList.add("hidden");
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
