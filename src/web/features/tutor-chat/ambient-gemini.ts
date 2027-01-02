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
import { buildBrowserGeminiUrl, isVertexExpressKey } from "../../../research/studio/browser-keys.js";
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

export async function callBrowserGeminiGenerate(opts: {
  keys?: string[];
  requestedLevel?: string;
  contents: any[];
  systemInstruction?: string;
  primaryModel?: string;
  responseSchema?: Record<string, any>;
  timeoutMs?: number;
}): Promise<{ text: string; model: string; thinkingLevel: string }> {
  const keys = Array.isArray(opts.keys) && opts.keys.length ? opts.keys : loadBrowserKeyPool();
  const entries = getOrderedBrowserKeyEntries(keys);
  const model = opts.primaryModel || "gemini-helium";
  const level = opts.requestedLevel || "HIGH";
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
  if (!entries.length) {
    throw new Error("No browser Gemini API keys configured.");
  }
  let lastErr: any = null;
  for (const entry of entries) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error(`Gemini timeout after ${timeoutMs}ms`)), timeoutMs);
    const invoke = async (useVertex: boolean) => {
      const url = buildBrowserGeminiUrl(model, "generateContent", entry.apiKey, { useVertex });
      return fetch(url, {
        method: "POST",
        signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: opts.contents,
          ...(opts.systemInstruction
            ? { systemInstruction: { parts: [{ text: opts.systemInstruction }] } }
            : {}),
          ...(opts.responseSchema
            ? {
                generationConfig: {
                  responseMimeType: "application/json",
                  responseSchema: opts.responseSchema,
                },
              }
            : {}),
        }),
      });
    };
    try {
      let resp = await invoke(false);
      if (!resp.ok && isVertexExpressKey(entry.apiKey) && [400, 401, 403, 404].includes(resp.status)) {
        resp = await invoke(true);
      }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p?.text || "")
          .join("") || "";
      return { text, model, thinkingLevel: level };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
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
    primaryModel: "gemini-helium",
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
    void tcBridge.executeThreadTurn(targetThreadId, { prompt: cue.suggestedPrompt });
  }
}

export function renderAmbientInnerThoughtBar(): void {
  const barEl = domEl("tutorAmbientInsightBar");
  if (!barEl) return;

  if (appState.activeMode !== "home" || appState.tutorVoiceActive) {
    appState.activeAmbientInsightCue = null;
    barEl.classList.add("hidden");
    barEl.setAttribute("data-inference-id", "");
    barEl.replaceChildren();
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
    barEl.replaceChildren();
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
    barEl.replaceChildren();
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

