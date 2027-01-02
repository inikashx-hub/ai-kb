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
import { computeBackgroundPollDelayMs, formatBackgroundJobStatusText } from "./sse-error.js";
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
import { ingestModelOutputs, renderAmbientInnerThoughtBar } from "./ambient-gemini.js";
import { applyToolApprovalToThread } from "./sse-stream.js";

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
      await tcBridge.executeThreadTurn(activeId, {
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

export function setTutorAttachNotice(msg = "", tone: "ok" | "err" | "" = ""): void {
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
  if (appState.tutorContextOpen) void tcBridge.refreshContextInspector();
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
  if (appState.tutorContextOpen) void tcBridge.refreshContextInspector();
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
  await tcBridge.refreshContextInspector();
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
  if (appState.tutorContextOpen) void tcBridge.refreshContextInspector();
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

let bgPollTimerId: ReturnType<typeof setTimeout> | null = null;
let bgPollInFlight = false;

export function clearBackgroundJobPollTimer(): void {
  if (bgPollTimerId) {
    clearTimeout(bgPollTimerId);
    bgPollTimerId = null;
  }
}

export async function pollBackgroundJob(
  threadId: string,
  nodeId: string,
  jobId: string,
  _endpointBase = "",
  opts: { loop?: boolean } = {}
): Promise<void> {
  if (!jobId) return;
  if (opts.loop) clearBackgroundJobPollTimer();
  const base = resolveBackgroundJobEndpointBase(_endpointBase);
  const url = base ? `${base.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}` : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}`);
  try {
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (!resp.ok) {
      if (resp.status === 404) {
        const threads = loadProjectThreads();
        const th = threads.find((t: any) => t.id === threadId);
        if (th) {
          th.bgJobId = "";
          th.bgJobStatus = "";
          const node = (th.nodes || []).find((n: any) => n.id === nodeId) || th.nodes?.[th.nodes.length - 1];
          if (node) {
            node.isStreaming = false;
            node.bgJobId = "";
            if (!String(node.text || "").trim()) {
              node.text = "Background job expired or was not found on the server. Resend to start a new job.";
            }
          }
          th.isStreaming = false;
          replaceThreadInCache(th);
          renderTutorAll();
        }
        return;
      }
      if (opts.loop) {
        bgPollTimerId = setTimeout(() => {
          void pollBackgroundJob(threadId, nodeId, jobId, _endpointBase, { loop: true });
        }, 3000);
      }
      return;
    }
    const data = await resp.json().catch(() => ({}));
    const job = data?.job || data;
    const threads = loadProjectThreads();
    const th = threads.find((t: any) => t.id === threadId);
    if (!th) return;
    const node = (th.nodes || []).find((n: any) => n.id === nodeId) || th.nodes?.[th.nodes.length - 1];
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

    if (node) {
      node.bgJobId = isTerminal ? "" : String(job?.jobId || jobId);
      if (job?.modelUsed) node.model = job.modelUsed;
      if (Array.isArray(job?.toolCalls) && job.toolCalls.length > 0) {
        node.toolEvents = job.toolCalls;
      } else if (job?.status === "queued" && Number(job?.retryCount || 0) > 0) {
        node.toolEvents = [];
      }
      if (Array.isArray(job?.addedSources) && job.addedSources.length > 0) {
        node.sources = job.addedSources;
      }
      if (job?.text) {
        node.text = job.text;
      } else if (job?.status === "error" || job?.status === "failed") {
        node.text = `Error: ${job?.error || "Background job failed."}`;
      } else if (job?.status === "cancelled") {
        node.text = String(node.text || "").trim() && !String(node.text || "").startsWith("> ")
          ? node.text
          : "Background task cancelled.";
      } else if (!isTerminal) {
        const statusLine = formatBackgroundJobStatusText(job);
        if (statusLine) node.text = statusLine;
      }
      node.isError = job?.status === "error" || job?.status === "failed";
      node.isStreaming = !isTerminal && !isWaiting;
    }

    if (isWaiting || job?.pendingApproval || job?.pendingToolAction || job?.clarification) {
      applyToolApprovalToThread(th, node?.id || "", job?.pendingApproval || job?.pendingToolAction || job?.clarification, {
        clarification: job?.clarification,
        jobId: job?.id || job?.jobId || jobId,
      });
      handleApprovalResolvedEvent({ threadId, jobId, pendingApproval: th.pendingApproval });
      th.bgJobStatus = job.status;
      th.isStreaming = false;
    } else if (job?.status === "running" || job?.status === "queued" || isTerminal) {
      th.pendingApproval = null;
      th.clarification = null;
      th.bgJobStatus = job.status;
      th.isStreaming = !isTerminal;
    }
    if (isTerminal) {
      th.bgJobId = "";
      th.bgJobStatus = "";
      th.isStreaming = false;
      if (node) ingestModelOutputs(th, node, { finalizeStatus: true });
      const sendBtn = domEl("tutorSendBtn");
      const stopBtn = domEl("tutorStopBtn");
      const anyRun = getRunningThreadIdSet().size > 0;
      sendBtn?.classList.toggle("hidden", anyRun);
      stopBtn?.classList.toggle("hidden", !anyRun);
    }
    replaceThreadInCache(th);
    renderTutorAll();

    if (opts.loop && !isTerminal && !isWaiting) {
      const delayMs = computeBackgroundPollDelayMs(job);
      bgPollTimerId = setTimeout(() => {
        void pollBackgroundJob(threadId, nodeId, jobId, _endpointBase, { loop: true });
      }, delayMs);
    }
  } catch (err) {
    console.warn("[bg-job] poll failed:", err);
    if (opts.loop) {
      bgPollTimerId = setTimeout(() => {
        void pollBackgroundJob(threadId, nodeId, jobId, _endpointBase, { loop: true });
      }, 3500);
    }
  }
}

export async function cancelBackgroundJob(jobId: string, base = ""): Promise<void> {
  if (!jobId) return;
  clearBackgroundJobPollTimer();
  const endpointBase = resolveBackgroundJobEndpointBase(base);
  const url = endpointBase
    ? `${endpointBase.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}/cancel`
    : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}/cancel`);
  await edgeRelayAwareFetch(url, { method: "POST", headers: edgeAuthHeaders() }).catch(() => {});
}

export async function resumePendingBackgroundJobs(opts: { forcePollNow?: boolean } = {}): Promise<void> {
  if (bgPollInFlight) return;
  bgPollInFlight = true;
  try {
    const threads = loadProjectThreads();
    for (const th of threads) {
      const activeNodes = Array.isArray(th.nodes) ? th.nodes : [];
      const bgNode = [...activeNodes].reverse().find((n: any) => n?.bgJobId) || activeNodes[activeNodes.length - 1];
      const jobId = String(th.bgJobId || th.pendingJobId || bgNode?.bgJobId || "").trim();
      const nodeId = String(bgNode?.id || th.pendingNodeId || "");
      if (jobId && (opts.forcePollNow || th.bgJobStatus === "running" || th.bgJobStatus === "queued")) {
        await pollBackgroundJob(th.id, nodeId, jobId, th.bgJobEndpoint || "", { loop: true });
      }
    }
  } finally {
    bgPollInFlight = false;
  }
}

export function maybeTriggerDeferredBatchSynthesis(_batchId?: string): void {
  // No-op unless an active synthesis batch finished all workers.
}

