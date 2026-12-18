import {
  DATA,
  appState,
  getActiveDomainPack,
  safeSet,
  PROJECT_CUSTOM_NOTES_KEY,
  todayIso,
} from "../core/state.js";
import { copyText, domEl, resolveSiteUrl } from "../core/helpers.js";
import { escapeHtml } from "../../lib/studio-core.mjs";
import {
  buildSandboxedArtifactSrcdoc,
  buildUnifiedLibraryCatalog,
  ensureThreadSchema,
  filterUnifiedLibrary,
  getActiveThreadNodes,
  getArtifactDownloadInfo,
  normalizeArtifactQuizData,
  normalizeArtifactType,
  normalizeCustomLibraryNote,
  renderMarkdownSafe,
  resolveSplitPaneThread,
  sortNotificationsNewestFirst,
  summarizeBatchProgress,
  validateArtifactBridgeMessage,
} from "../../lib/project-core.mjs";
import { switchMode } from "./navigation.js";
import { openProjectTutorWithSeed } from "./search.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getAllWorkspaceArtifacts,
  getRunningThreadIdSet,
  getUnifiedEdgeEndpoints,
  loadCustomLibraryNotes,
  loadPinnedSourceIds,
  loadProjectThreads,
  renderTutorHashropeMeta,
  replaceThreadInCache,
  savePinnedSourceIds,
  saveProjectThreads,
} from "./tutor-storage.js";
import { bindApprovalContainerEvents, buildToolApprovalCardHtml } from "./tool-approval-ui.js";

export function stopArtifactQuizTimer(): void {
  if (appState.artifactQuizTimerHandle) {
    clearInterval(appState.artifactQuizTimerHandle);
    appState.artifactQuizTimerHandle = null;
  }
}

export function getTutorThreadsState(): { threads: any[]; activeId: string } {
  const threads = loadProjectThreads();
  const activeId =
    appState.activeThreadId && threads.some((t: any) => t.id === appState.activeThreadId)
      ? appState.activeThreadId
      : threads[0]?.id || "thread-coordinator";
  appState.activeThreadId = activeId;
  return { threads, activeId };
}

export function getSourceSignalBadgeTone(signal: string): string {
  const s = String(signal || "").toLowerCase();
  if (s.includes("bottleneck") || s.includes("weak") || s.includes("trap")) return "warn";
  if (s.includes("crushed") || s.includes("verified") || s.includes("strong")) return "ok";
  if (s.includes("speed") || s.includes("l1") || s.includes("mastery")) return "accent";
  return "";
}

export function getFullLibraryCatalog(): any[] {
  const catalog = buildUnifiedLibraryCatalog({
    builtInPinned: appState.SEED_ARTIFACTS || [],
    topics: DATA.topics || [],
    packs: DATA.packs || [],
    semanticClusters: DATA.semantic_clusters || [],
    sidxShards: DATA.sidx_shards || [],
    audioTracks: DATA.audio_tracks || [],
    artifacts: getAllWorkspaceArtifacts(),
    mcpResources: appState.mcpResources || [],
    customNotes: loadCustomLibraryNotes(),
    b2BaseUrl: DATA.b2_base_url || "",
  });
  return Array.isArray(catalog) ? catalog : catalog?.items || [];
}

export async function toggleKbResultPinInProject(
  hit: any,
  opts: { btnEl?: HTMLElement | null; preloadedText?: string; pinLabel?: string } = {}
): Promise<void> {
  const targetId = String(hit?.id || hit?.topicKey || hit?.url || hit?.title || "").trim();
  if (!targetId) return;
  const pins = loadPinnedSourceIds();
  const wasPinned = pins.has(targetId);
  if (wasPinned) pins.delete(targetId);
  else pins.add(targetId);
  savePinnedSourceIds(pins);
  if (opts.btnEl) {
    opts.btnEl.textContent = wasPinned ? opts.pinLabel || "Pin to Project" : "Pinned ✓";
    opts.btnEl.classList.toggle("copied", !wasPinned);
  }
  renderTutorSidebar();
}

const sandboxBridgeCleanupMap = new WeakMap<HTMLElement, () => void>();

export function unmountSandboxedSrcdocIframe(container: HTMLElement | null): void {
  if (!container) return;
  const prevCleanup = sandboxBridgeCleanupMap.get(container);
  if (prevCleanup) {
    try {
      prevCleanup();
    } catch {}
    sandboxBridgeCleanupMap.delete(container);
  }
}

export function mountSandboxedSrcdocIframe(
  container: HTMLElement | null,
  htmlOrSrcdoc: string,
  opts: {
    title?: string;
    className?: string;
    bridgeNonce?: string;
    isPrebuiltSrcdoc?: boolean;
    initialState?: any;
    onBridgeAction?: (action: string, payload: any) => void;
  } = {}
): { iframe: HTMLIFrameElement; bridgeNonce: string } | null {
  if (!container) return null;
  unmountSandboxedSrcdocIframe(container);

  const bridgeNonce =
    String(opts.bridgeNonce || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) ||
    `aikb_${Math.random().toString(36).slice(2, 12)}_${Date.now().toString(36)}`;
  const srcdoc = opts.isPrebuiltSrcdoc
    ? String(htmlOrSrcdoc || "")
    : buildSandboxedArtifactSrcdoc(String(htmlOrSrcdoc || ""), {
        title: opts.title || "Sandboxed View",
        bridgeNonce,
        initialState: opts.initialState || null,
      });

  const iframe = document.createElement("iframe");
  iframe.className = opts.className || "artifact-iframe";
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.title = String(opts.title || "Sandboxed View");
  iframe.srcdoc = srcdoc;

  container.innerHTML = "";
  container.appendChild(iframe);

  const onMessage = (ev: MessageEvent) => {
    if (!iframe.contentWindow || ev.source !== iframe.contentWindow) return;
    const checked = validateArtifactBridgeMessage(ev.data, bridgeNonce);
    if (!checked?.ok) return;
    if (checked.action === "resize" && checked.payload?.height) {
      const h = Math.max(260, Math.min(920, Number(checked.payload.height) + 12));
      iframe.style.height = `${h}px`;
    }
    opts.onBridgeAction?.(String(checked.action || ""), checked.payload || {});
  };

  window.addEventListener("message", onMessage);
  sandboxBridgeCleanupMap.set(container, () => {
    window.removeEventListener("message", onMessage);
  });

  appState.activeArtifactBridgeNonce = bridgeNonce;
  appState.activeArtifactIframe = iframe;
  return { iframe, bridgeNonce };
}

export function renderSandboxArtifactRunner(container: HTMLElement | null, artifact: any, opts: any = {}): void {
  if (!container) return;
  const code = String(artifact?.content || opts?.code || "");
  const lang = String(artifact?.language || normalizeArtifactType(artifact?.type, code) || "javascript");
  container.innerHTML = `
    <div class="sandbox-runner-toolbar">
      <span class="meta-tag accent">${escapeHtml(lang.toUpperCase())}</span>
      <span class="meta">${escapeHtml(artifact?.title || "Sandbox Script")}</span>
      <button type="button" class="batch-btn" id="sandboxCopyBtn" style="margin-left:auto;">Copy Code</button>
    </div>
    <pre class="artifact-source-pre"><code>${escapeHtml(code)}</code></pre>
  `;
  container.querySelector("#sandboxCopyBtn")?.addEventListener("click", (e: any) => void copyText(code, e.currentTarget));
}

export function renderArtifactQuizRunner(container: HTMLElement | null, artifact: any, quizInput?: any): void {
  stopArtifactQuizTimer();
  if (!container) return;
  const quiz = normalizeArtifactQuizData(quizInput || artifact?.content || {}, artifact?.title || "Study Drill Quiz");
  const questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
  if (!questions.length) {
    container.innerHTML = `<div class="meta">No quiz questions found inside this artifact.</div>`;
    return;
  }
  container.innerHTML = `
    <div class="artifact-quiz-runner">
      <div class="aq-topbar">
        <strong>${escapeHtml(quiz.title || artifact?.title || "Drill Quiz")}</strong>
        <span class="meta tabular">${questions.length} question(s)</span>
      </div>
      ${questions
        .map(
          (q: any, idx: number) => `
            <div class="aq-question-card card" data-aq-idx="${idx}">
              <div class="title" style="font-size:0.9rem;">Q${idx + 1}. ${escapeHtml(q.prompt || q.question || "")}</div>
              <div class="opts" style="margin-top:8px;">
                ${(Array.isArray(q.options) ? q.options : [])
                  .map(
                    (opt: any, oi: number) =>
                      `<button type="button" class="aq-opt-btn opt-btn" data-aq-q="${idx}" data-aq-opt="${oi}">${escapeHtml(String(opt))}</button>`
                  )
                  .join("")}
              </div>
              <div class="meta hidden" data-aq-exp="${idx}" style="margin-top:8px;"></div>
            </div>
          `
        )
        .join("")}
    </div>
  `;
  container.querySelectorAll("button[data-aq-q]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const qi = Number(btn.dataset.aqQ);
      const oi = Number(btn.dataset.aqOpt);
      const q = questions[qi];
      if (!q) return;
      const card = container.querySelector(`[data-aq-idx="${qi}"]`);
      const btns = card ? Array.from(card.querySelectorAll("button[data-aq-q]")) : [];
      const correctIdx = Number.isInteger(q.correctIndex) ? q.correctIndex : 0;
      btns.forEach((b: any, i: number) => {
        b.classList.remove("selected", "right", "wrong");
        if (i === oi) b.classList.add(i === correctIdx ? "right" : "wrong");
        else if (i === correctIdx) b.classList.add("right");
      });
      const expEl = container.querySelector(`[data-aq-exp="${qi}"]`);
      if (expEl) {
        expEl.textContent = q.explanation || (oi === correctIdx ? "Correct!" : `Correct option: ${q.options?.[correctIdx] || ""}`);
        expEl.classList.remove("hidden");
      }
    });
  });
}

export function renderArtifactWorkspace(preferredId?: string): void {
  const select = domEl("artifactSelect") as HTMLSelectElement | null;
  const titleEl = domEl("artifactTitleDisplay");
  const metaEl = domEl("artifactMetaDisplay");
  const bodyEl = domEl("artifactViewerBody");
  const removeBtn = domEl("artifactRemoveBtn");
  const copyBtn = domEl("artifactCopyBtn");
  const dlBtn = domEl("artifactDownloadBtn");
  const all = getAllWorkspaceArtifacts();

  if (preferredId) appState.tutorActiveArtifactId = preferredId;
  if (!all.length) {
    if (titleEl) titleEl.textContent = "No artifact selected";
    if (metaEl) metaEl.textContent = "";
    if (bodyEl) bodyEl.innerHTML = `<div class="meta">Artifacts created by Coordinator or Workers appear here.</div>`;
    return;
  }

  const current = all.find((a: any) => a.id === appState.tutorActiveArtifactId) || all[0];
  appState.tutorActiveArtifactId = current.id;

  if (select) {
    select.innerHTML = all
      .map((a: any) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title || a.id)}</option>`)
      .join("");
    select.value = current.id;
    if (!select.dataset.bound) {
      select.dataset.bound = "1";
      select.addEventListener("change", () => renderArtifactWorkspace(select.value));
    }
  }

  if (titleEl) titleEl.textContent = current.title || current.id;
  if (metaEl) {
    const kind = normalizeArtifactType(current.type, current.content || "");
    metaEl.textContent = `${kind.toUpperCase()} · v${current.version || 1}${current.isCustom ? " · Generated" : " · Core"}`;
  }
  if (removeBtn) removeBtn.classList.toggle("hidden", !current.isCustom);

  const mode = appState.tutorArtifactMode || "preview";
  ["Preview", "Source", "Runner", "Code"].forEach(label => {
    const b = domEl(`artMode${label}Btn`);
    if (b) b.classList.toggle("active", mode === label.toLowerCase());
  });

  if (copyBtn && !copyBtn.dataset.bound) {
    copyBtn.dataset.bound = "1";
    copyBtn.addEventListener("click", () => {
      const cur = getAllWorkspaceArtifacts().find((a: any) => a.id === appState.tutorActiveArtifactId);
      if (cur) void copyText(String(cur.content || ""), copyBtn);
    });
  }
  if (dlBtn && !dlBtn.dataset.bound) {
    dlBtn.dataset.bound = "1";
    dlBtn.addEventListener("click", () => {
      const cur = getAllWorkspaceArtifacts().find((a: any) => a.id === appState.tutorActiveArtifactId);
      if (!cur) return;
      const info = getArtifactDownloadInfo(cur);
      const blob = new Blob([info.content || cur.content || ""], { type: info.mime || "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = info.filename || `${cur.id || "artifact"}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  if (!bodyEl) return;
  const codingPane = domEl("codingWorkbenchPane");
  if (codingPane) codingPane.classList.toggle("hidden", mode !== "code");
  bodyEl.classList.toggle("hidden", mode === "code");
  if (mode === "code") return;

  const aType = normalizeArtifactType(current.type, current.content || "");
  if (mode === "source") {
    bodyEl.innerHTML = `<pre class="artifact-source-pre"><code>${escapeHtml(String(current.content || ""))}</code></pre>`;
  } else if (mode === "runner") {
    renderSandboxArtifactRunner(bodyEl, current);
  } else if (aType === "quiz") {
    renderArtifactQuizRunner(bodyEl, current);
  } else if (aType === "html") {
    mountSandboxedSrcdocIframe(bodyEl, String(current.content || ""), {
      title: current.title || "Interactive Artifact",
      className: "artifact-iframe",
    });
  } else {
    bodyEl.innerHTML = renderMarkdownSafe(
      String(current.content || ""),
      appState.tutorActiveSources || [],
      all
    );
  }
}

export function renderTutorSidebar(): void {
  const { threads, activeId } = getTutorThreadsState();
  const runningIds = getRunningThreadIdSet(threads);
  const countEl = domEl("tutorThreadCount");
  const listEl = domEl("tutorThreadList");
  const memBadge = domEl("tutorMemBadge");
  const memPreview = domEl("tutorMemPreview");
  const instPreview = domEl("tutorInstPreview");
  const budgetTag = domEl("tutorBudgetTag");
  const pinList = domEl("tutorPinList");
  const backCoordBtn = domEl("tutorBackToCoordBtn");
  const remWorkerBtn = domEl("tutorRemoveWorkerBtn");

  if (countEl) countEl.textContent = String(threads.length);
  const activeThread = threads.find((t: any) => t.id === activeId) || threads[0];
  const isCoord = Boolean(activeThread && (activeThread.role === "coordinator" || activeThread.isCoordinator));
  const isWorker = Boolean(activeThread && !isCoord);
  if (backCoordBtn) backCoordBtn.classList.toggle("hidden", !isWorker);
  if (remWorkerBtn) remWorkerBtn.classList.toggle("hidden", !isWorker);

  const filterMode = String(appState.tutorOverviewFilter || "all");
  const filtered = threads.filter((t: any) => {
    if (filterMode === "active") return !t.resolved;
    if (filterMode === "resolved") return Boolean(t.resolved);
    return true;
  });

  if (listEl) {
    listEl.innerHTML = filtered
      .map((t: any) => {
        const isRunning = runningIds.has(t.id);
        const nodes = getActiveThreadNodes(t);
        const isSel = t.id === activeId;
        const badge = isRunning ? "Running..." : t.resolved ? "Resolved" : `${nodes.length} turn(s)`;
        return `
          <button type="button" class="tutor-thread-btn ${isSel ? "active" : ""}" data-thread-id="${escapeHtml(t.id)}">
            <span class="tutor-thread-title">${escapeHtml(t.title || t.id)}</span>
            <span class="meta tabular">${escapeHtml(badge)}</span>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll("button[data-thread-id]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.threadId;
        if (!tid) return;
        saveProjectThreads(threads, tid);
        renderTutorSidebar();
        renderTutorConversation();
        renderTutorHashropeMeta();
      });
    });
  }

  const mem = String(localStorage.getItem("ai_kb_project_memory_v1") || "");
  const memLines = mem.split("\n").filter((l: string) => l.trim().length > 0);
  if (memBadge) memBadge.textContent = `${memLines.length} note${memLines.length === 1 ? "" : "s"}`;
  if (memPreview) memPreview.textContent = memLines.length ? memLines.slice(0, 2).join(" · ") : "No shared cross-thread notes yet.";
  if (instPreview) {
    const inst = String(localStorage.getItem("ai_kb_project_inst_v1") || "").trim();
    instPreview.textContent = inst ? `${inst.slice(0, 120)}...` : "Default SBI PO Mentor Profile active";
  }
  const pins = loadPinnedSourceIds();
  if (budgetTag) budgetTag.textContent = `${pins.size} pinned`;
  if (pinList) {
    pinList.innerHTML = pins.size
      ? Array.from(pins)
          .slice(0, 8)
          .map(id => `<span class="meta-tag accent">${escapeHtml(id)}</span>`)
          .join("")
      : `<span class="meta">Auto-retrieving 5-layer KB context per turn</span>`;
  }
}

export function renderTutorConversation(): void {
  const { threads, activeId } = getTutorThreadsState();
  const active = ensureThreadSchema(threads.find((t: any) => t.id === activeId) || threads[0]);
  const titleEl = domEl("tutorActiveThreadTitle");
  const statusEl = domEl("tutorThreadRoleStatus");
  const msgBox = domEl("tutorMessages");
  const pack = getActiveDomainPack();

  const isCoordActive = Boolean(active.role === "coordinator" || active.isCoordinator);
  if (titleEl) {
    titleEl.textContent = isCoordActive
      ? pack?.persona?.coordinatorRoleLabel || "Project Coordinator"
      : active.title || "Worker Thread";
  }
  const runningIds = getRunningThreadIdSet(threads);
  const isRun = runningIds.has(active.id);
  if (statusEl) {
    statusEl.textContent = `${isCoordActive ? "Coordinator" : "Worker"} · ${isRun ? "Streaming" : "Idle"}`;
  }
  const pinBtn = domEl("tutorPinThreadBtn");
  if (pinBtn) {
    const pinned = Boolean(active.pinned);
    pinBtn.setAttribute("aria-pressed", pinned ? "true" : "false");
    pinBtn.textContent = pinned ? "Unpin Thread" : "Pin Thread";
  }
  const resolveBtn = domEl("tutorResolveBtn");
  if (resolveBtn) {
    resolveBtn.textContent = active.resolved ? "Reopen" : "Resolve";
  }

  const waitBanner = domEl("tutorWaitSteerBanner");
  if (waitBanner) {
    const approvalHtml = buildToolApprovalCardHtml(active, {
      focusedApprovalId: String(appState.focusedApprovalId || ""),
    });
    if (approvalHtml) {
      waitBanner.innerHTML = approvalHtml;
      waitBanner.classList.remove("hidden");
      waitBanner.classList.add("waiting");
      bindApprovalContainerEvents(waitBanner, {
        getThread: tid => loadProjectThreads().find((t: any) => t.id === tid) || active,
        onRender: () => {
          renderTutorSidebar();
          renderTutorConversation();
        },
        onResolved: info => {
          const targetId = info?.desc?.threadId || active.id;
          const all = loadProjectThreads();
          const target = all.find((t: any) => t.id === targetId);
          if (target) {
            target.pendingApproval = null;
            target.clarification = null;
            target.status = target.bgJobId ? "running" : "idle";
            replaceThreadInCache(target);
          }
          appState.focusedApprovalId = "";
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("ai-kb-approval-resolved", { detail: info }));
          }
          renderTutorSidebar();
          renderTutorConversation();
        },
        onOpenTakeover: sessionId => {
          void appState.approvalHandlers?.onOpenTakeover?.(sessionId);
        },
        onOpenAuthModal: () => {
          void appState.approvalHandlers?.onOpenAuthModal?.();
        },
        onSubmitClarification: (tid, answer) => {
          void appState.approvalHandlers?.onSubmitClarification?.(tid, answer);
        },
        onResumeJob: (tid, jid) => {
          void appState.approvalHandlers?.onResumeJob?.(tid, jid);
        },
        onChatResumeStream: async (resp, desc) => {
          if (appState.approvalHandlers?.onChatResumeStream) {
            await appState.approvalHandlers.onChatResumeStream(resp, desc);
          }
        },
      });
    } else {
      waitBanner.innerHTML = "";
      waitBanner.classList.add("hidden");
      waitBanner.classList.remove("waiting");
    }
  }

  const nodes = getActiveThreadNodes(active);
  if (!msgBox) return;
  if (!nodes.length) {
    const starterTitle = isCoordActive
      ? `${pack?.shortLabel || pack?.name || "AI KB"} Coordinator`
      : active.title || "Focused Study Worker";
    msgBox.innerHTML = `
      <div class="tutor-empty">
        <div class="title">${escapeHtml(starterTitle)}</div>
        <div class="meta" style="margin-top:6px;">Grounded in your 5-Layer MUVERA KB, Mastery Docs, and Semantic Clusters. Pick a quick starter or type below:</div>
        <div class="tutor-starters" style="margin-top:12px;">
          <button type="button" class="tutor-starter-btn" data-starter="Build a fast trap checklist and 3 exam drills from my weakest Quant &amp; Reasoning topics.">Weak Topics Drill</button>
          <button type="button" class="tutor-starter-btn" data-starter="/dispatch Create parallel Quant Ratio drills || Reasoning Syllogism traps || Banking GA digest">Dispatch Parallel Workers</button>
          <button type="button" class="tutor-starter-btn" data-starter="Review recent mistakes and create an interactive HTML summary card.">Mistake Radar Summary</button>
        </div>
      </div>
    `;
    msgBox.querySelectorAll("button[data-starter]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const inp = domEl("tutorInputBox") as HTMLTextAreaElement | null;
        if (inp) {
          inp.value = btn.dataset.starter || "";
          inp.focus();
        }
      });
    });
    return;
  }

  const allArts = getAllWorkspaceArtifacts();
  msgBox.innerHTML = nodes
    .map((n: any) => {
      const isUser = n.role === "user";
      const html = isUser
        ? `<div class="tutor-user-text">${escapeHtml(n.text || "")}</div>`
        : renderMarkdownSafe(n.text || (n.isStreaming ? "Thinking..." : ""), n.sources || appState.tutorActiveSources || [], allArts);
      const artIds = Array.isArray(n.artifactIds) ? n.artifactIds : [];
      const artCards = artIds
        .map((id: string) => {
          const art = allArts.find((a: any) => a.id === id);
          if (!art) return "";
          return `
            <div class="artifact-inline-card">
              <div>
                <div class="artifact-inline-kicker">ARTIFACT</div>
                <div class="artifact-inline-title">${escapeHtml(art.title || art.id)}</div>
              </div>
              <button type="button" class="artifact-inline-cta batch-btn" data-open-art="${escapeHtml(art.id)}">Open</button>
            </div>
          `;
        })
        .join("");
      return `
        <div class="tutor-msg ${isUser ? "user" : "model"}" data-node-id="${escapeHtml(n.id)}">
          <div class="tutor-msg-head">
            <span class="meta-tag ${isUser ? "" : "accent"}">${isUser ? "You" : isCoordActive ? "Coordinator" : "Worker"}</span>
            ${n.model ? `<span class="meta tabular">${escapeHtml(n.model)}</span>` : ""}
          </div>
          <div class="tutor-msg-body">${html}</div>
          ${artCards}
        </div>
      `;
    })
    .join("");

  msgBox.querySelectorAll("button[data-open-art]").forEach((btn: any) => {
    btn.addEventListener("click", () => renderArtifactWorkspace(btn.dataset.openArt || ""));
  });
  msgBox.scrollTop = msgBox.scrollHeight;
}

export function renderTutorBatchProgressBar(): void {
  const bar = domEl("tutorBatchProgressBar");
  if (!bar) return;
  const { threads } = getTutorThreadsState();
  const prog = summarizeBatchProgress(threads, getRunningThreadIdSet(threads));
  const activeWorkers = prog?.activeWorkers || 0;
  if (!activeWorkers && !prog?.completedWorkers) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = `<span class="tutor-batch-summary tabular">Workers: ${activeWorkers} running · ${prog?.completedWorkers || 0} done</span>`;
}

export function renderTutorSplitPane(): void {
  const pane = domEl("tutorSplitPane");
  const select = domEl("tutorSplitThreadSelect") as HTMLSelectElement | null;
  const body = domEl("tutorSplitMessages");
  if (!pane) return;
  pane.classList.toggle("hidden", !appState.tutorSplitOpen);
  if (!appState.tutorSplitOpen) return;
  const { threads, activeId } = getTutorThreadsState();
  const splitTarget = resolveSplitPaneThread(threads, activeId, appState.tutorSplitThreadId);
  if (select) {
    select.innerHTML = threads.map((t: any) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title || t.id)}</option>`).join("");
    if (splitTarget?.id) select.value = splitTarget.id;
  }
  if (body && splitTarget) {
    const nodes = getActiveThreadNodes(splitTarget);
    body.innerHTML = nodes
      .map((n: any) => `<div class="tutor-msg ${n.role === "user" ? "user" : "model"}"><div class="tutor-msg-body">${escapeHtml(n.text || "")}</div></div>`)
      .join("");
  }
}

export function renderTutorLibraryHub(): void {
  const hub = domEl("tutorLibraryHub");
  if (!hub) return;
  hub.classList.toggle("hidden", !appState.tutorLibraryOpen);
  if (!appState.tutorLibraryOpen) return;
  const items = filterUnifiedLibrary(getFullLibraryCatalog(), {
    filterGroup: appState.tutorLibFilter || "all",
    origin: appState.tutorLibOrigin || "all",
    query: appState.tutorLibQuery || "",
  });
  const stats = domEl("tutorLibStats");
  const grid = domEl("tutorLibGrid");
  if (stats) stats.textContent = `${items.length} item(s) across KB, B2, Clusters, Artifacts & Custom Notes`;
  if (grid) {
    grid.innerHTML = items.length
      ? items
          .slice(0, 36)
          .map(
            (item: any) => `
              <div class="tutor-lib-card">
                <div class="tutor-lib-card-title">${escapeHtml(item.title || item.id)}</div>
                <div class="meta">${escapeHtml(item.originLabel || item.origin || "local")} · ${escapeHtml(item.group || "item")}</div>
                <div class="btns" style="margin-top:8px;">
                  <button type="button" class="batch-btn" data-lib-ask="${escapeHtml(item.title || item.id)}">Ask in Tutor</button>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No library items match your filter.</div>`;
    grid.querySelectorAll("button[data-lib-ask]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.tutorLibraryOpen = false;
        hub.classList.add("hidden");
        void openProjectTutorWithSeed(`Explain and quiz me on: ${btn.dataset.libAsk}`);
      });
    });
  }
  const addNoteBtn = domEl("tutorLibSaveNoteBtn");
  if (addNoteBtn && !addNoteBtn.dataset.bound) {
    addNoteBtn.dataset.bound = "1";
    addNoteBtn.addEventListener("click", () => {
      const title = String((domEl("tutorLibNoteTitleInput") as HTMLInputElement | null)?.value || "").trim();
      const body = String((domEl("tutorLibNoteBodyInput") as HTMLTextAreaElement | null)?.value || "").trim();
      if (!title || !body) return;
      const cur = loadCustomLibraryNotes();
      const note = normalizeCustomLibraryNote({ id: `note-${Date.now()}`, title, content: body, createdAt: todayIso() });
      if (note) {
        cur.unshift(note);
        safeSet(PROJECT_CUSTOM_NOTES_KEY, JSON.stringify(cur.slice(0, 60)));
        appState.tutorLibNoteEditorOpen = false;
        domEl("tutorLibNoteEditor")?.classList.add("hidden");
        renderTutorLibraryHub();
      }
    });
  }
}

export function renderTutorAlertsUi(): void {
  const pop = domEl("tutorNotifPopover");
  const sum = domEl("tutorNotifSummary");
  const list = domEl("tutorNotifList");
  const notifs = sortNotificationsNewestFirst(appState.edgeNotifications || []);
  const unread = notifs.filter((n: any) => !n.read).length;
  const btn = domEl("tutorNotifBtn");
  if (btn) btn.textContent = unread ? `Alerts (${unread})` : "Alerts";
  if (pop) pop.classList.toggle("hidden", !appState.tutorNotifOpen);
  if (sum) sum.textContent = notifs.length ? `${notifs.length} alert(s), ${unread} unread` : "No notifications yet.";
  if (list) {
    list.innerHTML = notifs.length
      ? notifs.slice(0, 15).map((n: any) => `<div class="card"><strong>${escapeHtml(n.title || "Alert")}</strong><div class="meta">${escapeHtml(n.body || "")}</div></div>`).join("")
      : `<div class="meta">All caught up.</div>`;
  }
}

export function renderTutorRemindPopover(): void {
  const pop = domEl("tutorRemindPopover");
  const list = domEl("tutorRemindList");
  if (pop) pop.classList.toggle("hidden", !appState.tutorRemindOpen);
  if (list) {
    const items = Array.isArray(appState.edgeReminders) ? appState.edgeReminders : [];
    list.innerHTML = items.length
      ? items.map((r: any) => `<div class="card"><strong>${escapeHtml(r.message || "Reminder")}</strong><div class="meta">${escapeHtml(r.dueAt || "")}</div></div>`).join("")
      : `<div class="meta">No reminders yet.</div>`;
  }
}

export function renderTutorSharePopover(): void {
  const pop = domEl("tutorSharePopover");
  const resEl = domEl("tutorShareResult");
  const anchor = domEl("tutorShareLinkAnchor") as HTMLAnchorElement | null;
  if (pop) pop.classList.toggle("hidden", !appState.tutorShareOpen);
  if (appState.edgeLastShare?.url && resEl && anchor) {
    resEl.classList.remove("hidden");
    anchor.href = appState.edgeLastShare.url;
    anchor.textContent = appState.edgeLastShare.url;
  }
}

export async function refreshCloudStudyChatsList(_opts: { quiet?: boolean } = {}): Promise<void> {
  if (!appState.edgeWorkspaceUnlocked) return;
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/chats`, { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      if (Array.isArray(data?.chats)) appState.tutorCloudStudyChatsCache = data.chats;
    }
  } catch {}
}

export function initCodingWorkbenchBindings(): void {
  const subTabs = [
    ["codingSubTabDiff", "diff"],
    ["codingSubTabDiag", "diagnostics"],
    ["codingSubTabTerm", "terminal"],
  ] as const;
  for (const [id, tab] of subTabs) {
    const btn = domEl(id);
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        appState.codingActiveSubTab = tab;
        domEl("codingDiffPanel")?.classList.toggle("hidden", tab !== "diff");
        domEl("codingDiagPanel")?.classList.toggle("hidden", tab !== "diagnostics");
        domEl("codingTermPanel")?.classList.toggle("hidden", tab !== "terminal");
        subTabs.forEach(([bid, btab]) => {
          const b = domEl(bid);
          if (b) {
            b.classList.toggle("active", btab === tab);
            b.setAttribute("aria-selected", String(btab === tab));
          }
        });
      });
    }
  }
  const newSesBtn = domEl("codingNewSessionBtn");
  if (newSesBtn && !newSesBtn.dataset.bound) {
    newSesBtn.dataset.bound = "1";
    newSesBtn.addEventListener("click", async () => {
      const resp = await fetch(resolveSiteUrl("api/coding/sessions"), {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ title: "Workspace Session" }),
      }).catch(() => null);
      if (resp?.ok) {
        const data = await resp.json().catch(() => ({}));
        if (data?.session) {
          appState.codingActiveSessionId = data.session.id;
          const wsStatus = domEl("codingWsStatus");
          if (wsStatus) wsStatus.textContent = `Active worktree: ${data.session.id}`;
        }
      }
    });
  }
}
