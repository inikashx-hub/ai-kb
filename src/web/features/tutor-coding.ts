import {
  DATA,
  appState,
  getActiveDomainPack,
  getTwinDrillEntry,
  markTwinDrillCleared,
  recordTwinDrillPending,
  safeGet,
  safeSet,
  PROJECT_CUSTOM_NOTES_KEY,
  todayIso,
} from "../core/state.js";
import { copyText, domEl, resolveSiteUrl, sanitizeSafeUrl, syncTutorSheetChrome } from "../core/helpers.js";
import { buildTwinDrillPrompt, escapeHtml, isTwinDrillSubject } from "../../research/studio/studio-core.js";
import { resolveAutonomousCodingProfile } from "../../research/studio/domain-packs.js";
import { getDomainPackChromeCopy, getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { buildConsoleDecisionsView, buildConsoleDraOverlay, buildConsoleStratumView, buildConsoleSubagentView, buildConsoleTaskDagView, computeConsoleActionState } from "../../research/workspace/coding-console.js";
import { parsePlanDraftFromResponse, parseUnifiedDiffFiles, splitCodingShellCommand } from "../../research/workspace/coding-session.js";
import {
  buildSandboxedArtifactSrcdoc,
  buildUnifiedLibraryCatalog,
  ensureThreadSchema,
  evaluateArtifactQuiz,
  filterUnifiedLibrary,
  formatAttachmentSize,
  getActiveThreadNodes,
  getArtifactDownloadInfo,
  normalizeArtifactQuizData,
  normalizeArtifactType,
  normalizeCustomLibraryNote,
  parseTrackTagFields,
  renderMarkdownSafe,
  resolveSplitPaneThread,
  sortNotificationsNewestFirst,
  summarizeBatchProgress,
  validateArtifactBridgeMessage,
} from "../../research/studio/project-core.js";
import { isStudyArtifactUri } from "../../research/mcp/mcp-protocol.js";
import { createStudyUiBridgeHost } from "./mcp-study-bridge.js";
import { selectFollowupChipsForTurn } from "../../research/agents/sleep-time-compute.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { switchMode } from "./navigation.js";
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
import { logSwallowed } from '../core/error-log.js';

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
  return Array.isArray(catalog) ? catalog : [];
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
const workspaceStudyBridgeHost = createStudyUiBridgeHost();
const workspaceStudySrcdocCache = new WeakMap<object, { srcdoc: string; bridgeNonce: string; uri: string }>();

export function unmountSandboxedSrcdocIframe(container: HTMLElement | null): void {
  if (!container) return;
  const prevCleanup = sandboxBridgeCleanupMap.get(container);
  if (prevCleanup) {
    try {
      prevCleanup();
    } catch (_err) { logSwallowed('tutor-coding:L138', _err); }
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

  container.replaceChildren();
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
  const rawQuizInput = quizInput ?? artifact?.quizData ?? artifact?.content ?? {};
  const normalized = normalizeArtifactQuizData(rawQuizInput, artifact?.title || "Study Drill Quiz");
  const quiz = normalized?.ok ? normalized.quiz : null;
  const questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
  if (!quiz || !questions.length) {
    const errMsg = !normalized?.ok && normalized?.error ? normalized.error : "No quiz questions found inside this artifact.";
    container.innerHTML = `<div class="meta">${escapeHtml(errMsg)}</div>`;
    return;
  }

  const answersMap: Record<string, number> = {};
  const confidenceMap: Record<string, string> = {};
  container.innerHTML = `
    <div class="artifact-quiz-runner">
      <div class="aq-topbar">
        <strong>${escapeHtml(quiz.title || artifact?.title || "Drill Quiz")}</strong>
        <span class="meta tabular" data-aq-score>${questions.length} question(s) · +${quiz.marksPerQuestion}/−${quiz.negativeMark}</span>
      </div>
      ${questions
        .map(
          (q: any, idx: number) => `
            <div class="aq-question-card card" data-aq-idx="${idx}">
              ${q.passage ? `<div class="aq-passage">${escapeHtml(String(q.passage))}</div>` : ""}
              <div class="aq-q-prompt">Q${idx + 1}. ${escapeHtml(q.prompt || q.question || "")}</div>
              <div class="btns" style="margin:6px 0;align-items:center;">
                <span class="meta">Conf:</span>
                ${(["High", "Med", "Low"] as const)
                  .map(
                    lvl =>
                      `<button type="button" class="meta-tag" data-aq-conf-q="${idx}" data-aq-conf="${lvl}" aria-pressed="false">${lvl}</button>`
                  )
                  .join("")}
              </div>
              <div class="aq-options">
                ${(Array.isArray(q.options) ? q.options : [])
                  .map(
                    (opt: any, oi: number) =>
                      `<button type="button" class="aq-opt-btn opt-btn" data-aq-q="${idx}" data-aq-opt="${oi}"><span class="aq-opt-key">(${String.fromCharCode(65 + oi)})</span><span>${escapeHtml(String(opt))}</span></button>`
                  )
                  .join("")}
              </div>
              <div class="aq-explanation hidden" data-aq-exp="${idx}"></div>
            </div>
          `
        )
        .join("")}
    </div>
  `;

  const scoreEl = container.querySelector("[data-aq-score]");
  const updateQuestionResult = (qi: number) => {
    const q = questions[qi];
    if (!q || !(q.id in answersMap)) return;
    const oi = answersMap[q.id];
    const evalRes = evaluateArtifactQuiz(quiz, answersMap, {}, confidenceMap);
    const qRes = evalRes.perQuestion.find((r: any) => r.id === q.id);
    const correctIdx = Number.isInteger(q.correctIndex) ? q.correctIndex : 0;

    const card = container.querySelector(`[data-aq-idx="${qi}"]`);
    const btns = card ? Array.from(card.querySelectorAll("button[data-aq-q]")) : [];
    btns.forEach((b: any, i: number) => {
      b.classList.remove("selected", "correct", "wrong");
      if (i === oi) b.classList.add(i === correctIdx ? "correct" : "wrong");
      else if (i === correctIdx) b.classList.add("correct");
    });

    if (scoreEl) {
      scoreEl.textContent = `${evalRes.correct}/${evalRes.attempted} correct (${evalRes.accuracyPct}%) · Score ${evalRes.rawScore}/${evalRes.maxScore}`;
    }

    const expEl = container.querySelector(`[data-aq-exp="${qi}"]`);
    if (expEl) {
      const pickedLetter = String.fromCharCode(65 + oi);
      const correctLetter = String.fromCharCode(65 + correctIdx);
      const nodes: Node[] = [];
      if (qRes && !qRes.isCorrect && qRes.conf === "High") {
        const hcDiv = document.createElement("div");
        const hcBadge = document.createElement("span");
        hcBadge.className = "meta-tag err";
        hcBadge.textContent = "⚡ High-Conf Miss";
        hcDiv.appendChild(hcBadge);
        nodes.push(hcDiv);
      }
      if (qRes && !qRes.isCorrect && qRes.misconception) {
        const trapDiv = document.createElement("div");
        const trapLabel = document.createElement("strong");
        trapLabel.textContent = `Trap (${pickedLetter}):`;
        trapDiv.append(trapLabel, ` ${qRes.misconception}`);
        nodes.push(trapDiv);
      }
      const bodyText = q.explanation || (oi === correctIdx ? "Correct!" : `Correct option: (${correctLetter}) ${q.options?.[correctIdx] || ""}`);
      const bodyDiv = document.createElement("div");
      bodyDiv.textContent = bodyText;
      nodes.push(bodyDiv);
      if (qRes && !qRes.isCorrect && qRes.trackTag) {
        const trackDiv = document.createElement("div");
        trackDiv.className = "md-track-line";
        trackDiv.style.marginTop = "6px";
        const codeEl = document.createElement("code");
        codeEl.textContent = qRes.trackTag;
        trackDiv.appendChild(codeEl);
        nodes.push(trackDiv);

        const qSubj = String(q.subject || quiz.subject || "Quant");
        const qTopic = String(q.topic || quiz.topic || "Practice");
        if (isTwinDrillSubject(qSubj)) {
          recordTwinDrillPending({ subject: qSubj, topic: qTopic, trackTag: qRes.trackTag });
          const entry = getTwinDrillEntry(qSubj, qTopic);
          const btnRow = document.createElement("div");
          btnRow.className = "btns";
          btnRow.style.marginTop = "8px";
          btnRow.style.alignItems = "center";

          const statusTag = document.createElement("span");
          statusTag.className = `meta-tag ${entry?.status === "cleared" ? "accent" : "warn"}`;
          statusTag.textContent = entry?.status === "cleared" ? "✓ Twin Cleared" : "Twin Needed";

          const twinBtn = document.createElement("button");
          twinBtn.type = "button";
          twinBtn.className = "primary-btn";
          twinBtn.textContent = "Twin Drill";
          twinBtn.addEventListener("click", () => {
            void getFeatureHooks().openProjectTutorWithSeed({
              prompt: buildTwinDrillPrompt({
                subject: qSubj,
                topic: qTopic,
                promptMarkdown: q.prompt,
                picked: pickedLetter,
                expected: correctLetter,
                misconception: qRes.misconception || "",
                trackTag: qRes.trackTag,
              }),
            });
          });

          btnRow.append(statusTag, twinBtn);
          if (entry?.status !== "cleared") {
            const clearBtn = document.createElement("button");
            clearBtn.type = "button";
            clearBtn.className = "batch-btn";
            clearBtn.textContent = "Mark Twin Solved";
            clearBtn.addEventListener("click", () => {
              markTwinDrillCleared({ subject: qSubj, topic: qTopic, trackTag: qRes.trackTag });
              statusTag.className = "meta-tag accent";
              statusTag.textContent = "✓ Twin Cleared";
              clearBtn.remove();
            });
            btnRow.appendChild(clearBtn);
          }
          nodes.push(btnRow);
        }
      }
      expEl.replaceChildren(...nodes);
      expEl.classList.remove("hidden");
    }
  };

  container.querySelectorAll("button[data-aq-conf-q]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const qi = Number(btn.dataset.aqConfQ);
      const lvl = String(btn.dataset.aqConf || "");
      const q = questions[qi];
      if (!q) return;
      if (confidenceMap[q.id] === lvl) delete confidenceMap[q.id];
      else confidenceMap[q.id] = lvl;
      const cur = confidenceMap[q.id] || "";
      const card = container.querySelector(`[data-aq-idx="${qi}"]`);
      card?.querySelectorAll("button[data-aq-conf-q]").forEach((b: any) => {
        const active = b.dataset.aqConf === cur;
        b.setAttribute("aria-pressed", String(active));
        b.classList.remove("err", "warn", "accent");
        if (active) b.classList.add(cur === "High" ? "err" : cur === "Med" ? "warn" : "accent");
      });
      if (q.id in answersMap) updateQuestionResult(qi);
    });
  });

  container.querySelectorAll("button[data-aq-q]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const qi = Number(btn.dataset.aqQ);
      const oi = Number(btn.dataset.aqOpt);
      const q = questions[qi];
      if (!q) return;
      answersMap[q.id] = oi;
      updateQuestionResult(qi);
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
  const isCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  if (!isCodePack && appState.tutorArtifactMode === "code") {
    appState.tutorArtifactMode = "preview";
  }
  const codingPaneEarly = domEl("codingWorkbenchPane");
  const artBarEarly = domEl("tutorArtifactBar");
  const modeEarly = appState.tutorArtifactMode || "preview";
  if (codingPaneEarly) codingPaneEarly.classList.toggle("hidden", modeEarly !== "code");
  if (artBarEarly) artBarEarly.classList.toggle("hidden", modeEarly === "code");
  if (bodyEl) bodyEl.classList.toggle("hidden", modeEarly === "code");
  domEl("tutorGrid")?.classList.toggle("ide-expanded", modeEarly === "code");
  ["Preview", "Source", "Runner", "Code"].forEach(label => {
    const b = domEl(`artMode${label}Btn`);
    if (b) b.classList.toggle("active", modeEarly === label.toLowerCase());
  });
  if (modeEarly === "code") {
    const activeEngine = String(appState.codingEngineMode || "ide");
    applyCodingEngineVisibility(activeEngine);
    if (activeEngine === "ide") {
      ensureEmbeddedCodeIdeMounted();
    } else if (!codingSessionsBootstrapped) {
      codingSessionsBootstrapped = true;
      void syncCodingWorkbench({ quiet: true });
    }
    return;
  }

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
  const hasStudyUri = isStudyArtifactUri(current.resourceUri);
  if (mode === "source") {
    workspaceStudyBridgeHost.unmount(bodyEl);
    unmountSandboxedSrcdocIframe(bodyEl);
    const cachedStudy = typeof current === "object" && current ? workspaceStudySrcdocCache.get(current) : undefined;
    const sourceText = String(current.content || cachedStudy?.srcdoc || current.resourceUri || "");
    bodyEl.innerHTML = `<pre class="artifact-source-pre"><code>${escapeHtml(sourceText)}</code></pre>`;
  } else if (mode === "runner") {
    workspaceStudyBridgeHost.unmount(bodyEl);
    unmountSandboxedSrcdocIframe(bodyEl);
    renderSandboxArtifactRunner(bodyEl, current);
  } else if (hasStudyUri) {
    unmountSandboxedSrcdocIframe(bodyEl);
    const studyUri = String(current.resourceUri);
    const studyTitle = String(current.title || studyUri);
    const cachedStudy = typeof current === "object" && current ? workspaceStudySrcdocCache.get(current) : undefined;
    if (cachedStudy?.srcdoc && cachedStudy.uri === studyUri) {
      workspaceStudyBridgeHost.mount(bodyEl, {
        title: studyTitle,
        resourceUri: studyUri,
        bridgeNonce: cachedStudy.bridgeNonce,
        srcdoc: cachedStudy.srcdoc,
        mcpBaseUrl: resolveSiteUrl("api/mcp"),
        getHeaders: (extra: Record<string, string> = {}) => edgeAuthHeaders(extra),
        fetchFn: (url: string, init?: RequestInit) => edgeRelayAwareFetch(url, init),
      });
    } else {
      workspaceStudyBridgeHost.unmount(bodyEl);
      const loadingEl = document.createElement("div");
      loadingEl.className = "meta";
      loadingEl.textContent = `Loading interactive visual widget (${studyUri})...`;
      bodyEl.replaceChildren(loadingEl);
      void edgeRelayAwareFetch(resolveSiteUrl("api/mcp/apps/render"), {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          serverId: "study-actions",
          uri: studyUri,
          skipRav: true,
        }),
      })
        .then(async (resp) => {
          const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
          if (appState.tutorActiveArtifactId !== current.id || (appState.tutorArtifactMode || "preview") !== "preview") {
            return;
          }
          if (resp.ok && typeof data?.srcdoc === "string" && data.srcdoc) {
            const bridgeNonce = String(data.bridgeNonce || "");
            if (typeof current === "object" && current) {
              workspaceStudySrcdocCache.set(current, {
                srcdoc: data.srcdoc,
                bridgeNonce,
                uri: studyUri,
              });
            }
            workspaceStudyBridgeHost.mount(bodyEl, {
              title: String(data.title || studyTitle),
              resourceUri: studyUri,
              bridgeNonce,
              srcdoc: data.srcdoc,
              mcpBaseUrl: resolveSiteUrl("api/mcp"),
              getHeaders: (extra: Record<string, string> = {}) => edgeAuthHeaders(extra),
              fetchFn: (url: string, init?: RequestInit) => edgeRelayAwareFetch(url, init),
            });
          } else {
            const errEl = document.createElement("div");
            errEl.className = "meta";
            errEl.textContent = String(data?.error || `Unable to render ${studyUri} (HTTP ${resp.status}).`);
            bodyEl.replaceChildren(errEl);
          }
        })
        .catch((err: unknown) => {
          if (appState.tutorActiveArtifactId !== current.id) return;
          const errEl = document.createElement("div");
          errEl.className = "meta";
          errEl.textContent = `Unable to load ${studyUri}: ${err instanceof Error ? err.message : "network error"}`;
          bodyEl.replaceChildren(errEl);
        });
    }
  } else if (aType === "quiz") {
    workspaceStudyBridgeHost.unmount(bodyEl);
    renderArtifactQuizRunner(bodyEl, current);
  } else if (aType === "html") {
    workspaceStudyBridgeHost.unmount(bodyEl);
    mountSandboxedSrcdocIframe(bodyEl, String(current.content || ""), {
      title: current.title || "Interactive Artifact",
      className: "artifact-iframe",
    });
  } else {
    workspaceStudyBridgeHost.unmount(bodyEl);
    unmountSandboxedSrcdocIframe(bodyEl);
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
  const deleteMenuBtn = domEl("tutorDeleteChatMenuBtn");
  const tempBtn = domEl("tutorTempChatBtn");
  const tempMenuBtn = domEl("tutorMenuTempChatBtn");
  const tempBanner = domEl("tutorTempChatBanner");

  if (countEl) countEl.textContent = String(threads.length);
  const activeThread = threads.find((t: any) => t.id === activeId) || threads[0];
  const activeNodes = activeThread ? getActiveThreadNodes(activeThread) : [];
  const isCoord = Boolean(activeThread && (activeThread.role === "coordinator" || activeThread.isCoordinator));
  const isWorker = Boolean(activeThread && !isCoord);
  const isTemp = Boolean(activeThread?.temporary);
  const canClearCoord = Boolean(isCoord && activeNodes.length > 0);
  if (backCoordBtn) backCoordBtn.classList.toggle("hidden", !isWorker);
  if (remWorkerBtn) {
    remWorkerBtn.classList.toggle("hidden", !isWorker && !canClearCoord);
    remWorkerBtn.textContent = isWorker ? "Delete Chat" : "Clear Chat";
    remWorkerBtn.title = isWorker
      ? "Delete this chat thread (Undo available)"
      : "Clear messages in this chat (Undo available)";
  }
  if (deleteMenuBtn) {
    const deleteMenuText = isWorker ? "Delete Chat" : "Clear Chat";
    const deleteMenuLabel = deleteMenuBtn.querySelector("span");
    if (deleteMenuLabel) deleteMenuLabel.textContent = deleteMenuText;
    else deleteMenuBtn.textContent = deleteMenuText;
  }
  if (tempBtn) {
    tempBtn.classList.toggle("active", isTemp);
    tempBtn.setAttribute("aria-pressed", isTemp ? "true" : "false");
    tempBtn.textContent = isTemp ? "Exit Temp Chat" : "Temporary Chat";
  }
  if (tempMenuBtn) {
    tempMenuBtn.setAttribute("aria-checked", isTemp ? "true" : "false");
  }
  if (tempBanner) {
    tempBanner.classList.toggle("hidden", !isTemp);
  }

  const filterMode = String(appState.tutorOverviewFilter || "all");
  const filtered = threads
    .filter((t: any) => {
      if (filterMode === "active") return !t.resolved;
      if (filterMode === "resolved") return Boolean(t.resolved);
      return true;
    })
    .sort((a: { pinned?: boolean }, b: { pinned?: boolean }) => Number(Boolean(b?.pinned)) - Number(Boolean(a?.pinned)));

  if (listEl) {
    const rows = filtered.map((t: any) => {
      const isRunning = runningIds.has(t.id);
      const nodes = getActiveThreadNodes(t);
      const isSel = t.id === activeId;
      const isThreadCoord = Boolean(t.role === "coordinator" || t.isCoordinator);
      const labelTitle = String(t.title || t.id);
      const statusPrefix = `${t.pinned ? "Pinned · " : ""}${t.temporary ? "Temporary · " : ""}`;
      const badge = isRunning
        ? `${statusPrefix}Running...`
        : t.resolved
          ? `${statusPrefix}Resolved`
          : `${statusPrefix}${nodes.length} turn(s)`;

      const row = document.createElement("div");
      row.className = "tutor-thread-row";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tutor-thread-btn ${isSel ? "active" : ""}`;
      btn.dataset.threadId = String(t.id || "");
      btn.addEventListener("click", () => {
        const tid = btn.dataset.threadId;
        if (!tid) return;
        saveProjectThreads(threads, tid);
        renderTutorSidebar();
        renderTutorConversation();
        renderTutorHashropeMeta();
      });

      const titleSpan = document.createElement("span");
      titleSpan.className = "tutor-thread-title";
      titleSpan.textContent = labelTitle;
      const metaSpan = document.createElement("span");
      metaSpan.className = "meta tabular";
      metaSpan.textContent = badge;
      btn.append(titleSpan, metaSpan);
      row.appendChild(btn);

      if (!isThreadCoord || nodes.length > 0) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "tutor-thread-del-btn";
        delBtn.dataset.deleteThreadId = String(t.id || "");
        delBtn.textContent = isThreadCoord ? "Clear" : "×";
        delBtn.title = isThreadCoord ? "Clear messages in this chat" : "Delete chat";
        delBtn.setAttribute(
          "aria-label",
          isThreadCoord ? `Clear messages in ${labelTitle}` : `Delete ${labelTitle}`
        );
        delBtn.addEventListener("click", (ev: Event) => {
          ev.stopPropagation();
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("ai-kb-delete-thread", { detail: { threadId: String(t.id || "") } })
            );
          }
        });
        row.appendChild(delBtn);
      }

      return row;
    });
    listEl.replaceChildren(...rows);
  }

  const mem = String(localStorage.getItem("ai_kb_project_memory_v1") || "");
  const memLines = mem.split("\n").filter((l: string) => l.trim().length > 0);
  if (memBadge) memBadge.textContent = `${memLines.length} note${memLines.length === 1 ? "" : "s"}`;
  if (memPreview) memPreview.textContent = memLines.length ? memLines.slice(0, 2).join(" · ") : "No shared cross-thread notes yet.";
  if (instPreview) {
    const activePack = getActiveDomainPack();
    const inst = String(localStorage.getItem("ai_kb_project_inst_v1") || "").trim();
    const instBadge = domEl("tutorInstBadge");
    if (instBadge) {
      instBadge.textContent =
        activePack?.id === "software-engineering"
          ? "Code Profile"
          : `${activePack?.shortLabel || "Mentor"} Profile`.slice(0, 20);
    }
    instPreview.textContent = inst
      ? `${inst.slice(0, 120)}...`
      : activePack?.id === "software-engineering"
        ? "Default Code Coordinator Profile active"
        : `Default ${activePack?.shortLabel || "SBI PO"} Mentor Profile active`;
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
    const fullTitle = isCoordActive
      ? pack?.persona?.coordinatorRoleLabel || "Project Coordinator"
      : active.title || "Worker Thread";
    const shortTitle = isCoordActive ? fullTitle.split(" · ")[0] || fullTitle : fullTitle;
    if (fullTitle === shortTitle) {
      titleEl.textContent = fullTitle;
    } else {
      const fullSpan = document.createElement("span");
      fullSpan.className = "tutor-title-full";
      fullSpan.textContent = fullTitle;
      const shortSpan = document.createElement("span");
      shortSpan.className = "tutor-title-short";
      shortSpan.textContent = shortTitle;
      titleEl.replaceChildren(fullSpan, shortSpan);
    }
    titleEl.title = fullTitle;
  }
  const runningIds = getRunningThreadIdSet(threads);
  const isRun = runningIds.has(active.id);
  if (statusEl) {
    const roleLabel = active.temporary ? "Temporary" : isCoordActive ? "Coordinator" : "Chat";
    statusEl.textContent = `${roleLabel} · ${isRun ? "Streaming" : "Idle"}`;
  }
  const pinBtn = domEl("tutorPinThreadBtn");
  if (pinBtn) {
    const pinned = Boolean(active.pinned);
    pinBtn.setAttribute("aria-checked", pinned ? "true" : "false");
    const pinLabel = pinBtn.querySelector("span");
    if (pinLabel) pinLabel.textContent = "Pin Thread";
    else pinBtn.textContent = "Pin Thread";
  }
  const resolveBtn = domEl("tutorResolveBtn");
  if (resolveBtn) {
    const resolveText = active.resolved ? "Reopen" : "Resolve";
    const resolveLabel = resolveBtn.querySelector("span");
    if (resolveLabel) resolveLabel.textContent = resolveText;
    else resolveBtn.textContent = resolveText;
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
        onResolveLocalPreference: async (desc, res) => {
          if (appState.approvalHandlers?.onResolveLocalPreference) {
            await appState.approvalHandlers.onResolveLocalPreference(desc, res);
          }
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
      waitBanner.replaceChildren();
      waitBanner.classList.add("hidden");
      waitBanner.classList.remove("waiting");
    }
  }

  const nodes = getActiveThreadNodes(active);
  if (!msgBox) return;
  if (!nodes.length) {
    const chromeCopy = getDomainPackChromeCopy(pack);
    const starterTitle = isCoordActive
      ? `${pack?.shortLabel || pack?.name || "Threadbook"} Coordinator`
      : active.title || chromeCopy.workerFallbackTitle;
    const starterButtons = Array.isArray(chromeCopy?.starterButtons) ? chromeCopy.starterButtons : [];
    const starterBtnsHtml = starterButtons
      .map(
        (b: { label: string; prompt: string }) =>
          `<button type="button" class="tutor-starter-btn" data-starter="${escapeHtml(b.prompt)}">${escapeHtml(b.label)}</button>`
      )
      .join("\n          ");
    msgBox.innerHTML = `
      <div class="tutor-empty">
        <div class="title">${escapeHtml(starterTitle)}</div>
        <div class="meta" style="margin-top:6px;">${escapeHtml(chromeCopy.emptySubtitle)}</div>
        <div class="tutor-starters" style="margin-top:12px;">
          ${starterBtnsHtml}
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

  const renderToolEventsTimelineHtml = (toolEvents: any[], isStreaming: boolean) => {
    const list = Array.isArray(toolEvents) ? toolEvents : [];
    if (!list.length) return "";
    const totalMs = list.reduce((acc, ev) => acc + (Number(ev?.durationMs) || 0), 0);
    const hasError = list.some(ev => ev?.status === "error");
    const openAttr = isStreaming || hasError ? "open" : "";
    const rowsHtml = list
      .map((ev: any) => {
        const status = String(ev?.status || "done");
        const name = String(ev?.name || "tool");
        const layer = String(ev?.layerLabel || name);
        const summary = String(ev?.summary || "");
        const ms = Number(ev?.durationMs);
        const previewRaw = String(ev?.diffPreview || ev?.outputPreview || "").trim();
        const previewHtml = previewRaw
          ? `<pre class="tutor-tool-preview">${escapeHtml(previewRaw)}</pre>`
          : "";
        return `
          <div class="tutor-tool-row">
            <div class="tutor-tool-row-head">
              <div class="tutor-tool-row-title">
                <span class="tutor-tool-dot ${escapeHtml(status)}"></span>
                <span class="meta-tag">${escapeHtml(layer)}</span>
                <span>${escapeHtml(summary || name)}</span>
              </div>
              <span class="meta tabular">${Number.isFinite(ms) ? `${ms} ms` : ""}</span>
            </div>
            ${previewHtml}
          </div>
        `;
      })
      .join("");
    return `
      <details class="tutor-tool-timeline" ${openAttr}>
        <summary class="tutor-tool-timeline-summary">
          <span>${isStreaming ? "Running agent tools" : "Tool execution trace"} (${list.length} step${list.length === 1 ? "" : "s"})</span>
          <span class="tabular">${totalMs} ms</span>
        </summary>
        <div class="tutor-tool-timeline-list">${rowsHtml}</div>
      </details>
    `;
  };

  const allArts = getAllWorkspaceArtifacts();
  const lastNode = nodes[nodes.length - 1];
  const canShowFollowupChips = Boolean(
    lastNode &&
      lastNode.role !== "user" &&
      !lastNode.isStreaming &&
      !active.isStreaming &&
      !active.clarification &&
      !active.pendingApproval &&
      String(lastNode.text || "").trim().length > 0
  );
  const askedQuestions = nodes
    .filter((x: any) => x?.role === "user")
    .map((x: any) => String(x?.text || "").trim())
    .filter(Boolean);
  const lastUserNode = [...nodes].reverse().find((x: any) => x?.role === "user");
  const activeTopicScope = String(
    active.topicScope || active.subject || (domEl("tutorTopicScope") as HTMLSelectElement | null)?.value || ""
  ).trim();
  const followupChips = canShowFollowupChips
    ? selectFollowupChipsForTurn({
        drafts: appState.sleepFollowupDrafts || [],
        threadId: active.id,
        topicScope: activeTopicScope,
        lastUserText: String(lastUserNode?.text || ""),
        lastAssistantText: String(lastNode?.text || ""),
        askedQuestions,
        consumedIds: appState.sleepFollowupConsumedIds || [],
        maxChips: 3,
      })
    : [];

  const planLookup = new Map<string, { title: string; body: string }>();
  msgBox.innerHTML = nodes
    .map((n: any) => {
      const isUser = n.role === "user";
      const toolTimelineHtml = isUser ? "" : renderToolEventsTimelineHtml(n.toolEvents || [], Boolean(n.isStreaming));
      const rawParsedPlan = isUser ? null : parsePlanDraftFromResponse(n.text || "");
      const parsedPlan = isUser
        ? { cleanText: n.text || "", plans: [] as Array<{ id: string; title: string; body: string }> }
        : {
            cleanText:
              typeof rawParsedPlan?.cleanText === "string"
                ? rawParsedPlan.cleanText
                : String(n.text || ""),
            plans: Array.isArray(rawParsedPlan?.plans) ? rawParsedPlan.plans : [],
          };
      const bodySourceText = isUser
        ? n.text || ""
        : parsedPlan.cleanText ||
          (parsedPlan.plans.length
            ? ""
            : n.isStreaming
              ? Array.isArray(n.toolEvents) && n.toolEvents.length
                ? "Synthesizing results..."
                : "Thinking..."
              : "");
      const nodeAtts = Array.isArray(n.attachments) ? n.attachments : [];
      const attachmentsHtml =
        isUser && nodeAtts.length
          ? `<div class="tutor-node-attachments">${nodeAtts
              .map(
                (att: any) =>
                  `<span class="tutor-node-att-badge"><span>${escapeHtml(String(att.kind || "file").toUpperCase())}</span><span>${escapeHtml(String(att.name || "file"))}</span><span class="tabular">${escapeHtml(formatAttachmentSize(Number(att.sizeBytes) || 0))}</span></span>`
              )
              .join("")}</div>`
          : "";
      const html = isUser
        ? `<div class="tutor-user-text">${escapeHtml(n.text || "")}</div>${attachmentsHtml}`
        : bodySourceText
          ? renderMarkdownSafe(bodySourceText, n.sources || appState.tutorActiveSources || [], allArts)
          : "";
      const planCardsHtml = !isUser && parsedPlan.plans.length
        ? parsedPlan.plans
            .map((p: any, idx: number) => {
              const key = `${String(n.id || "m")}:${String(p.id || idx)}`;
              planLookup.set(key, { title: String(p.title || "Proposed Plan"), body: String(p.body || "") });
              return `
                <div class="tutor-plan-card" data-plan-key="${escapeHtml(key)}">
                  <div class="tutor-plan-card-head">
                    <div>
                      <div class="tutor-plan-card-kicker">READ-ONLY PLAN DRAFT</div>
                      <strong>${escapeHtml(p.title || "Proposed Implementation Plan")}</strong>
                    </div>
                    <button type="button" class="primary-btn" data-approve-plan="${escapeHtml(key)}">Approve Plan &amp; Exit Plan Mode</button>
                  </div>
                  <div class="tutor-plan-card-body">${renderMarkdownSafe(p.body || "", n.sources || appState.tutorActiveSources || [], allArts)}</div>
                </div>
              `;
            })
            .join("")
        : "";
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
      const followupChipsHtml =
        !isUser && canShowFollowupChips && lastNode && n.id === lastNode.id && followupChips.length
          ? `
            <div class="tutor-followup-wrap" role="group" aria-label="Pre-computed follow-up questions">
              <span class="tutor-followup-label">Next</span>
              <div class="tutor-followup-chips">
                ${followupChips
                  .map(
                    (c: any) => `
                      <button
                        type="button"
                        class="tutor-followup-chip${c.instantReady ? " is-instant" : ""}"
                        data-sleep-followup-id="${escapeHtml(c.id)}"
                        data-sleep-followup-q="${escapeHtml(c.predictedQuestion)}"
                        title="${escapeHtml(c.instantReady ? "Pre-computed draft ready — instant answer" : "Ask follow-up with live tools")}"
                      >
                        ${c.instantReady ? '<span class="tutor-followup-bolt" aria-hidden="true">⚡</span>' : ""}
                        <span class="tutor-followup-q">${escapeHtml(c.predictedQuestion)}</span>
                      </button>
                    `
                  )
                  .join("")}
              </div>
            </div>
          `
          : "";
      return `
        <div class="tutor-msg ${isUser ? "user" : "model"}" data-node-id="${escapeHtml(n.id)}">
          <div class="tutor-msg-head">
            <span class="meta-tag ${isUser ? "" : "accent"}">${isUser ? "You" : isCoordActive ? "Coordinator" : "Worker"}</span>
            ${n.model ? `<span class="meta tabular">${escapeHtml(n.model)}</span>` : ""}
          </div>
          ${toolTimelineHtml}
          <div class="tutor-msg-body">${html}</div>
          ${planCardsHtml}
          ${artCards}
          ${followupChipsHtml}
        </div>
      `;
    })
    .join("");

  msgBox.querySelectorAll("button[data-open-art]").forEach((btn: any) => {
    btn.addEventListener("click", () => renderArtifactWorkspace(btn.dataset.openArt || ""));
  });
  msgBox.querySelectorAll("button[data-twin-track]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const rawTag = String(btn.dataset.twinTrack || "");
      const fields = parseTrackTagFields(rawTag);
      recordTwinDrillPending({ subject: fields.subject, topic: fields.topic, trackTag: rawTag });
      void getFeatureHooks().openProjectTutorWithSeed({
        prompt: buildTwinDrillPrompt({
          subject: fields.subject,
          topic: fields.topic,
          error: fields.error,
          action: fields.action,
          trackTag: rawTag,
        }),
      });
    });
  });
  msgBox.querySelectorAll("button[data-approve-plan]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const key = String(btn.dataset.approvePlan || "");
      const entry = planLookup.get(key);
      if (typeof window !== "undefined" && entry) {
        window.dispatchEvent(
          new CustomEvent("ai-kb-approve-plan", {
            detail: {
              threadId: active.id,
              planTitle: entry.title,
              planBody: entry.body,
            },
          })
        );
      }
    });
  });
  msgBox.querySelectorAll("button[data-sleep-followup-id]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("ai-kb-select-sleep-followup", {
            detail: {
              threadId: active.id,
              draftId: btn.dataset.sleepFollowupId || "",
              predictedQuestion: btn.dataset.sleepFollowupQ || "",
            },
          })
        );
      }
    });
  });
  // In Code pack, add one-click "Apply to IDE" bar under assistant code blocks
  if (getPackFunctionScope(pack).isCodePack) {
    msgBox.querySelectorAll(".tutor-msg.model .tutor-msg-body pre").forEach((preEl: any) => {
      if (preEl.nextElementSibling?.classList?.contains("tutor-code-apply-row")) return;
      const codeText = String(preEl.querySelector("code")?.textContent ?? preEl.textContent ?? "");
      if (!codeText.trim()) return;
      const firstLine = codeText.split("\n")[0]?.trim() || "";
      const pathMatch = /^(?:\/\/|#|<!--)\s*(?:file:\s*)?([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)/.exec(firstLine);
      const suggestedPath = pathMatch ? pathMatch[1] : "";
      const bar = document.createElement("div");
      bar.className = "tutor-code-apply-row";
      bar.innerHTML = `<span class="meta">${escapeHtml(suggestedPath || "Code snippet")}</span><button type="button" class="batch-btn">Apply to IDE</button>`;
      const btn = bar.querySelector("button") as HTMLButtonElement | null;
      btn?.addEventListener("click", () => {
        appState.tutorArtifactMode = "code";
        appState.codingEngineMode = "ide";
        renderArtifactWorkspace();
        ensureEmbeddedCodeIdeMounted();
        postToEmbeddedCodeIde("apply-code-block", {
          path: suggestedPath,
          content: codeText.replace(/\n$/, ""),
        });
        btn.textContent = "Sent to IDE";
        setTimeout(() => {
          btn.textContent = "Apply to IDE";
        }, 1600);
      });
      preEl.insertAdjacentElement("afterend", bar);
    });
  }
  msgBox.scrollTop = msgBox.scrollHeight;
}

export function renderTutorBatchProgressBar(): void {
  const bar = domEl("tutorBatchProgressBar");
  if (!bar) return;
  const { threads } = getTutorThreadsState();
  const prog = summarizeBatchProgress(threads, getRunningThreadIdSet(threads));
  const activeWorkers = prog?.running || 0;
  const completedWorkers = prog?.resolved || 0;
  if (!activeWorkers && !completedWorkers) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = `<span class="tutor-batch-summary tabular">Workers: ${activeWorkers} running · ${completedWorkers} done</span>`;
}

export function renderTutorSplitPane(): void {
  const pane = domEl("tutorSplitPane");
  const select = domEl("tutorSplitThreadSelect") as HTMLSelectElement | null;
  const body = domEl("tutorSplitMessages");
  if (!pane) return;
  pane.classList.toggle("hidden", !appState.tutorSplitOpen);
  domEl("tutorSplitToggleBtn")?.setAttribute("aria-expanded", String(Boolean(appState.tutorSplitOpen)));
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
  domEl("tutorLibraryBtn")?.setAttribute("aria-expanded", String(Boolean(appState.tutorLibraryOpen)));
  syncTutorSheetChrome(appState.tutorLibraryOpen ? "tutorLibraryHub" : "");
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
        void getFeatureHooks().openProjectTutorWithSeed(`Explain and quiz me on: ${btn.dataset.libAsk}`);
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
  if (btn) {
    btn.textContent = unread ? `Alerts (${unread})` : "Alerts";
    btn.setAttribute("aria-expanded", String(Boolean(appState.tutorNotifOpen)));
  }
  const menuNotifBtn = domEl("tutorMenuNotifBtn");
  if (menuNotifBtn) {
    const notifText = unread ? `Alerts (${unread})` : "Alerts";
    const notifLabel = menuNotifBtn.querySelector("span");
    if (notifLabel) notifLabel.textContent = notifText;
    else menuNotifBtn.textContent = notifText;
  }
  const alertDot = domEl("tutorActionsAlertDot");
  if (alertDot) {
    alertDot.classList.toggle("hidden", unread <= 0);
  }
  if (pop) pop.classList.toggle("hidden", !appState.tutorNotifOpen);
  syncTutorSheetChrome(appState.tutorNotifOpen ? "tutorNotifPopover" : "");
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
  domEl("tutorRemindBtn")?.setAttribute("aria-expanded", String(Boolean(appState.tutorRemindOpen)));
  syncTutorSheetChrome(appState.tutorRemindOpen ? "tutorRemindPopover" : "");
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
  syncTutorSheetChrome(appState.tutorShareOpen ? "tutorSharePopover" : "");
  domEl("tutorShareBtn")?.setAttribute("aria-expanded", String(Boolean(appState.tutorShareOpen)));
  const safeShareUrl = sanitizeSafeUrl(appState.edgeLastShare?.url);
  if (safeShareUrl && resEl && anchor) {
    resEl.classList.remove("hidden");
    anchor.href = safeShareUrl;
    anchor.textContent = safeShareUrl;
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
  } catch (_err) { logSwallowed('tutor-coding:L1330', _err); }
}

let codingSessionsBootstrapped = false;
let codingNoticeTimer: any = null;
let codingWsHadChunkInRun = false;

function getCodingSessionSid(session: any): string {
  return String(session?.sessionId || session?.id || "").trim();
}

function setCodingNotice(msg = "", tone: "info" | "ok" | "err" = "info"): void {
  appState.codingNoticeMsg = msg;
  appState.codingNoticeTone = tone;
  const el = domEl("codingNoticeBanner");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "coding-notice hidden";
    return;
  }
  el.textContent = msg;
  el.className = `coding-notice ${tone}`;
  if (codingNoticeTimer) clearTimeout(codingNoticeTimer);
  if (tone === "ok") {
    codingNoticeTimer = setTimeout(() => {
      if (appState.codingNoticeMsg === msg) setCodingNotice("");
    }, 4500);
  }
}

function renderCodingSessionSelect(): void {
  const select = domEl("codingSessionSelect") as HTMLSelectElement | null;
  const wsStatus = domEl("codingWsStatus");
  const branchLabel = domEl("codingPrBranchLabel");
  const sessions = Array.isArray(appState.codingSessions) ? appState.codingSessions : [];

  if (select) {
    if (!sessions.length) {
      select.innerHTML = `<option value="">No active worktrees</option>`;
      select.value = "";
    } else {
      select.innerHTML = sessions
        .map((s: any) => {
          const sid = getCodingSessionSid(s);
          const label = `${s.title || "Worktree"} (${s.branch || sid})`;
          return `<option value="${escapeHtml(sid)}">${escapeHtml(label)}</option>`;
        })
        .join("");
      if (appState.codingActiveSessionId && sessions.some(s => getCodingSessionSid(s) === appState.codingActiveSessionId)) {
        select.value = appState.codingActiveSessionId;
      }
    }
  }

  const active = sessions.find(s => getCodingSessionSid(s) === appState.codingActiveSessionId);
  if (wsStatus) {
    const wsOk = appState.codingWsConnectedId === appState.codingActiveSessionId && appState.codingWs?.readyState === WebSocket.OPEN;
    wsStatus.textContent = active
      ? `${active.branch || getCodingSessionSid(active)}${wsOk ? " · Live WS" : ""}`
      : "Worktree idle";
  }
  if (branchLabel) {
    branchLabel.textContent = active ? `${active.branch || ""} -> ${active.baseRef || "HEAD"}` : "";
  }
}

function appendCodingTerminalText(chunk = ""): void {
  const str = String(chunk || "");
  if (!str) return;
  const next = `${appState.codingTermLog || ""}${str}`;
  appState.codingTermLog = next.length > 60_000 ? next.slice(-60_000) : next;
  const out = domEl("codingTermOutput");
  if (out) {
    out.textContent = appState.codingTermLog;
    out.scrollTop = out.scrollHeight;
  }
}

function renderCodingDiffData(diffData: any): void {
  appState.codingDiffData = diffData;
  const summaryEl = domEl("codingDiffSummary");
  const bodyEl = domEl("codingDiffBody");
  if (!diffData || !diffData.ok) {
    if (summaryEl) summaryEl.textContent = "No worktree selected";
    if (bodyEl) bodyEl.innerHTML = `<div class="meta">Select or create a git worktree session to inspect modified files and diff hunks.</div>`;
    return;
  }
  const files = Array.isArray(diffData.files) ? diffData.files : [];
  if (summaryEl) {
    summaryEl.textContent = `${diffData.totalFiles || 0} file(s) · +${diffData.totalAdditions || 0} / -${diffData.totalDeletions || 0}`;
  }
  if (!bodyEl) return;
  const blocks = parseUnifiedDiffFiles(diffData.patch || "");
  if (!files.length && !blocks.length) {
    bodyEl.innerHTML = `<div class="meta">Working tree clean on branch ${escapeHtml(diffData.branch || "")}.</div>`;
    return;
  }
  if (!blocks.length) {
    bodyEl.innerHTML = files
      .map(
        (f: any) => `
        <div class="coding-diff-file">
          <div class="coding-diff-file-head">
            <span>${escapeHtml(f.path)}</span>
            <span class="tabular">+${Number(f.additions || 0)} / -${Number(f.deletions || 0)}</span>
          </div>
        </div>`
      )
      .join("");
    return;
  }
  const draOverlay = buildConsoleDraOverlay({ diffData, draReport: appState.codingConsoleDra });
  bodyEl.innerHTML = blocks
    .map((b: { filePath: string; lines: Array<{ kind?: string; text?: string }> }) => {
      const stat = files.find((f: any) => f.path === b.filePath);
      const statTxt = stat ? `+${Number(stat.additions || 0)} / -${Number(stat.deletions || 0)}` : "";
      const flaggedForFile = draOverlay.byFile[b.filePath] || [];
      const draBannerHtml = flaggedForFile.length
        ? `<div class="coding-diff-dra-banner">
            <span>DRA: ${flaggedForFile.length} flagged hunk(s) — ${escapeHtml(flaggedForFile.map((h: any) => h.flag).join(", "))}</span>
            ${flaggedForFile[0]?.hunkId ? `<button type="button" class="batch-btn" data-dra-revert-hunk="${escapeHtml(flaggedForFile[0].hunkId)}">Revert Flagged</button>` : ""}
          </div>`
        : "";
      const linesHtml = b.lines
        .map((ln: { kind?: string; text?: string }) => {
          const cls =
            ln.kind === "add"
              ? "coding-diff-line coding-diff-add"
              : ln.kind === "del"
                ? "coding-diff-line coding-diff-del"
                : ln.kind === "hunk"
                  ? "coding-diff-line coding-diff-hunk-hdr"
                  : "coding-diff-line";
          return `<span class="${cls}">${escapeHtml(ln.text)}</span>`;
        })
        .join("");
      return `
        <div class="coding-diff-file">
          <div class="coding-diff-file-head">
            <span>${escapeHtml(b.filePath)}</span>
            <span class="tabular">${escapeHtml(statTxt)}</span>
          </div>
          <pre class="coding-diff-hunk">${linesHtml}</pre>
          ${draBannerHtml}
        </div>
      `;
    })
    .join("");
  bodyEl.querySelectorAll("button[data-dra-revert-hunk]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const hunkId = String(btn.dataset.draRevertHunk || "");
      if (hunkId) void runCodingDraPrune({ revertHunkIds: [hunkId] });
    });
  });
}

function renderCodingDiagData(diagData: any): void {
  appState.codingDiagData = diagData;
  const sumEl = domEl("codingDiagSummary");
  const bodyEl = domEl("codingDiagBody");
  if (!diagData || !diagData.ok) {
    if (sumEl) sumEl.textContent = "TypeScript & syntax diagnostics ready";
    if (bodyEl) bodyEl.innerHTML = `<div class="meta">Run Checks inspects modified TypeScript, JS, Python, and JSON files inside the worktree.</div>`;
    return;
  }
  const errN = Number(diagData.errorCount || 0);
  const warnN = Number(diagData.warningCount || 0);
  if (sumEl) {
    sumEl.textContent = `${errN} error(s), ${warnN} warning(s) across ${diagData.checkedFiles || 0} file(s) (${diagData.engine || "check"})`;
  }
  if (!bodyEl) return;
  const items = Array.isArray(diagData.diagnostics) ? diagData.diagnostics : [];
  if (!items.length) {
    bodyEl.innerHTML = `<div class="coding-notice ok">All checked files passed with 0 errors (${escapeHtml(diagData.engine || "verified")}).</div>`;
    return;
  }
  bodyEl.innerHTML = items
    .map(
      (d: any) => `
      <div class="coding-diag-row ${d.severity === "warning" ? "warning" : "error"}">
        <div class="coding-diag-loc">${escapeHtml(d.path || "worktree")}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ""}` : ""} · ${escapeHtml(d.engine || d.severity || "error")}</div>
        <div>${escapeHtml(d.message || "")}</div>
      </div>`
    )
    .join("");
}

function renderCodingFilesAndViewer(): void {
  const listEl = domEl("codingFilesList");
  const pathEl = domEl("codingFilePathLabel");
  const preEl = domEl("codingFileContent");
  const rbSel = domEl("codingRollbackSelect") as HTMLSelectElement | null;
  const rbBtn = domEl("codingRollbackBtn");

  if (listEl) {
    if (!appState.codingActiveSessionId) {
      listEl.innerHTML = `<div class="meta">Create or select a coding worktree to browse files and search code.</div>`;
    } else if (appState.codingGrepResults) {
      const matches = Array.isArray(appState.codingGrepResults.matches) ? appState.codingGrepResults.matches : [];
      listEl.innerHTML = matches.length
        ? matches
            .map(
              (m: any) => `
            <button type="button" class="coding-file-item ${appState.codingSelectedFile === m.path ? "active" : ""}" data-coding-open-file="${escapeHtml(m.path)}">
              <span>${escapeHtml(m.path)}:${Number(m.line || 1)}</span>
              <span class="meta">${escapeHtml(String(m.text || "").trim().slice(0, 48))}</span>
            </button>`
            )
            .join("")
        : `<div class="meta">No grep matches for "${escapeHtml(appState.codingGrepResults.pattern || "")}".</div>`;
    } else {
      const files = Array.isArray(appState.codingFilesList) ? appState.codingFilesList : [];
      listEl.innerHTML = files.length
        ? files
            .map(
              (f: any) => `
            <button type="button" class="coding-file-item ${appState.codingSelectedFile === f.path ? "active" : ""}" data-coding-open-file="${escapeHtml(f.path)}">
              <span>${escapeHtml(f.path)}</span>
              <span class="meta tabular">${f.gitStatus ? escapeHtml(f.gitStatus) : `${Math.max(1, Math.round((Number(f.size) || 0) / 1024))} KB`}</span>
            </button>`
            )
            .join("")
        : `<div class="meta">No files matched glob filter.</div>`;
    }

    listEl.querySelectorAll("button[data-coding-open-file]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const relPath = btn.dataset.codingOpenFile || "";
        if (relPath) void openCodingFile(relPath);
      });
    });
  }

  if (pathEl) {
    pathEl.textContent = appState.codingSelectedFile || "No file selected";
  }
  if (preEl) {
    preEl.textContent =
      appState.codingSelectedFile && appState.codingFileContent
        ? appState.codingFileContent
        : "Click any file or grep match to inspect line-numbered source and FeAVL revision history.";
  }

  const versions = Array.isArray(appState.codingFileVersions) ? appState.codingFileVersions : [];
  if (rbSel && rbBtn) {
    const showRb = Boolean(appState.codingSelectedFile && versions.length > 1);
    rbSel.classList.toggle("hidden", !showRb);
    rbBtn.classList.toggle("hidden", !showRb);
    if (showRb) {
      rbSel.innerHTML = versions
        .map(
          (v: any, idx: number) =>
            `<option value="${escapeHtml(String(v.version ?? (idx === 0 ? "base" : idx)))}">v${escapeHtml(String(v.version ?? idx))} · ${escapeHtml(v.source || "snap")}</option>`
        )
        .join("");
    }
  }
}

export async function connectCodingSessionWs(sessionId = appState.codingActiveSessionId): Promise<void> {
  const sid = String(sessionId || "").trim();
  if (!sid || typeof WebSocket === "undefined") return;
  if (appState.codingWsConnectedId === sid && appState.codingWs && appState.codingWs.readyState <= WebSocket.OPEN) {
    return;
  }
  try {
    appState.codingWs?.close?.();
  } catch (_err) { logSwallowed('tutor-coding:L1598', _err); }
  appState.codingWs = null;
  appState.codingWsConnectedId = "";

  let ticket = "";
  if (appState.edgeWorkspaceUnlocked) {
    try {
      const tResp = await fetch(resolveSiteUrl("api/edge/ws-ticket"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ scope: "coding" }),
      });
      if (tResp.ok) {
        const td = await tResp.json().catch(() => ({}));
        ticket = String(td?.ticket || "");
      }
    } catch (_err) { logSwallowed('tutor-coding:L1615', _err); }
  }

  const proto = typeof window !== "undefined" && window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = typeof window !== "undefined" ? window.location.host : "localhost:3000";
  const url = `${proto}//${host}/api/coding/ws?sessionId=${encodeURIComponent(sid)}${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ""}`;

  try {
    const ws = new WebSocket(url);
    appState.codingWs = ws;
    appState.codingWsConnectedId = sid;
    ws.addEventListener("open", () => renderCodingSessionSelect());
    ws.addEventListener("close", () => {
      if (appState.codingWs === ws) {
        appState.codingWsConnectedId = "";
        renderCodingSessionSelect();
      }
    });
    ws.addEventListener("message", (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(String(ev.data || "{}"));
        if (msg.type === "terminal_chunk") {
          codingWsHadChunkInRun = true;
          appendCodingTerminalText(msg.text || "");
        } else if (msg.type === "terminal_done") {
          codingWsHadChunkInRun = true;
          appendCodingTerminalText(`\n[exit ${msg.exitCode ?? 0} in ${msg.durationMs ?? 0}ms]\n`);
          if (appState.codingActiveSubTab === "files") void loadCodingFiles({ quiet: true });
        } else if (msg.type === "terminal_error") {
          codingWsHadChunkInRun = true;
          appendCodingTerminalText(`\n[error] ${msg.error || "failed"}\n`);
        } else if (msg.type === "diff") {
          renderCodingDiffData(msg);
        } else if (msg.type === "diagnostics") {
          renderCodingDiagData(msg);
        } else if (msg.type === "file_changed") {
          void loadCodingFiles({ quiet: true });
          if (msg.path && appState.codingSelectedFile === msg.path) {
            void openCodingFile(msg.path);
          }
          if (appState.codingActiveSubTab === "diff") void refreshCodingDiff();
          if (appState.codingActiveSubTab === "console") void refreshCodingConsole({ quiet: true });
        } else if (msg.type === "dra_pruned") {
          void refreshCodingDiff();
          if (appState.codingActiveSubTab === "console") void refreshCodingConsole({ quiet: true });
        }
      } catch (_err) { logSwallowed('tutor-coding:L1661', _err); }
    });
  } catch (_err) { logSwallowed('tutor-coding:L1663', _err); }
}

export async function loadCodingFiles(opts: { pattern?: string; quiet?: boolean } = {}): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    appState.codingFilesList = [];
    renderCodingFilesAndViewer();
    return;
  }
  const pat = opts.pattern ?? (domEl("codingGlobInput") as HTMLInputElement | null)?.value?.trim() ?? "**/*";
  appState.codingFileQuery = pat;
  appState.codingGrepResults = null;
  appState.codingFilesLoading = true;
  try {
    const resp = await fetch(
      resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/files?pattern=${encodeURIComponent(pat || "**/*")}&maxResults=160`),
      { credentials: "same-origin", headers: edgeAuthHeaders() }
    );
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.ok) {
      appState.codingFilesList = Array.isArray(data.files) ? data.files : [];
      if (!appState.codingSelectedFile && appState.codingFilesList.length) {
        const preferred = appState.codingFilesList.find((f: any) => f.gitStatus) || appState.codingFilesList[0];
        if (preferred?.path) void openCodingFile(preferred.path);
      }
    } else if (!opts.quiet) {
      setCodingNotice(data?.error || "Failed to list worktree files.", "err");
    }
  } catch {
    if (!opts.quiet) setCodingNotice("Network error while loading files.", "err");
  } finally {
    appState.codingFilesLoading = false;
    renderCodingFilesAndViewer();
  }
}

export async function grepCodingFiles(patternInput?: string): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    setCodingNotice("Select or create a worktree session first.", "err");
    return;
  }
  const pattern = String(patternInput ?? (domEl("codingGlobInput") as HTMLInputElement | null)?.value ?? "").trim();
  if (!pattern) {
    await loadCodingFiles({ pattern: "**/*" });
    return;
  }
  appState.codingGrepQuery = pattern;
  try {
    const resp = await fetch(
      resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/grep?pattern=${encodeURIComponent(pattern)}&maxResults=80`),
      { credentials: "same-origin", headers: edgeAuthHeaders() }
    );
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.ok) {
      appState.codingGrepResults = data;
      renderCodingFilesAndViewer();
    } else {
      setCodingNotice(data?.error || "Grep search failed.", "err");
    }
  } catch {
    setCodingNotice("Failed to search worktree files.", "err");
  }
}

export async function openCodingFile(relPath: string): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid || !relPath) return;
  try {
    const resp = await fetch(
      resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/file?path=${encodeURIComponent(relPath)}&startLine=1&endLine=500`),
      { credentials: "same-origin", headers: edgeAuthHeaders() }
    );
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.ok) {
      appState.codingSelectedFile = data.path || relPath;
      appState.codingFileContent = data.numberedContent || data.content || "";
      appState.codingFileVersions = Array.isArray(data.versions) ? data.versions : [];
      renderCodingFilesAndViewer();
    } else {
      setCodingNotice(data?.error || `Failed to read ${relPath}`, "err");
    }
  } catch {
    setCodingNotice(`Failed to load ${relPath}`, "err");
  }
}

export async function refreshCodingDiff(): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    renderCodingDiffData(null);
    return;
  }
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/diff`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    renderCodingDiffData(data);
  } catch {
    setCodingNotice("Failed to refresh diff.", "err");
  }
}

export async function runCodingDiagnostics(): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    setCodingNotice("Select or create a worktree session first.", "err");
    return;
  }
  const sumEl = domEl("codingDiagSummary");
  if (sumEl) sumEl.textContent = "Running TypeScript & syntax checks...";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/diagnostics`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    renderCodingDiagData(data);
  } catch {
    setCodingNotice("Diagnostics check failed.", "err");
  }
}

function renderCodingExecApprovalBar(): void {
  const bar = domEl("codingExecApprovalBar");
  if (!bar) return;
  const pending = appState.codingPendingExec;
  if (!pending) {
    bar.replaceChildren();
    bar.className = "coding-notice hidden";
    return;
  }
  const cmdText = String(pending.commandLine || "");
  const suggestedRule = `Bash(${String(pending.command || cmdText.split(/\s+/)[0] || "")}:*)`;
  bar.className = "coding-notice info";
  bar.innerHTML = `
    <div class="coding-exec-approval-row">
      <span><strong>Approval required (${escapeHtml(pending.matchedRule || pending.mode || "manual")}):</strong> <code>${escapeHtml(cmdText)}</code></span>
      <div class="btns">
        <button type="button" class="primary-btn" id="codingExecApproveOnceBtn">Approve &amp; Run</button>
        <button type="button" class="batch-btn" id="codingExecAllowRuleBtn">Allow ${escapeHtml(suggestedRule)}</button>
        <button type="button" class="batch-btn" id="codingExecDismissBtn">Cancel</button>
      </div>
    </div>
  `;
  bar.querySelector("#codingExecApproveOnceBtn")?.addEventListener("click", () => {
    const cmd = String(pending.commandLine || "");
    const approvalToken = String(pending.approvalToken || "");
    appState.codingPendingExec = null;
    renderCodingExecApprovalBar();
    if (cmd) void execCodingCommand(cmd, { approvalToken });
  });
  bar.querySelector("#codingExecAllowRuleBtn")?.addEventListener("click", async () => {
    const cmd = String(pending.commandLine || "");
    const approvalToken = String(pending.approvalToken || "");
    const curPol = appState.tutorPermissionPolicy || { allowRules: [] };
    const nextAllow = Array.from(new Set([...(Array.isArray(curPol.allowRules) ? curPol.allowRules : []), suggestedRule]));
    await fetch(resolveSiteUrl("api/coding/security/policy"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ allowRules: nextAllow }),
    }).catch(() => {});
    appState.codingPendingExec = null;
    renderCodingExecApprovalBar();
    if (cmd) void execCodingCommand(cmd, { approvalToken });
  });
  bar.querySelector("#codingExecDismissBtn")?.addEventListener("click", () => {
    appState.codingPendingExec = null;
    renderCodingExecApprovalBar();
  });
}

export async function execCodingCommand(commandLine: string, opts: { approvalToken?: string } = {}): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    setCodingNotice("Select or create a worktree session first.", "err");
    return;
  }
  const parsed = splitCodingShellCommand(commandLine);
  if (!parsed.command) return;
  codingWsHadChunkInRun = false;
  appendCodingTerminalText(`\n$ ${commandLine.trim()}\n`);
  try {
    const payload: Record<string, any> = {
      command: parsed.command,
      args: parsed.args,
      commandLine: commandLine.trim(),
    };
    if (opts.approvalToken) {
      payload.approvalToken = opts.approvalToken;
    }
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/exec`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 409 && data?.requiresApproval) {
      appState.codingPendingExec = {
        commandLine: commandLine.trim(),
        command: parsed.command,
        matchedRule: data.matchedRule || "",
        mode: data.mode || "auto",
        approvalToken: data.approvalToken || "",
      };
      renderCodingExecApprovalBar();
      appendCodingTerminalText(`[awaiting approval: ${data.error || "Permission required"}]\n`);
      return;
    }
    appState.codingPendingExec = null;
    renderCodingExecApprovalBar();
    if (!codingWsHadChunkInRun) {
      if (data.stdout) appendCodingTerminalText(data.stdout);
      if (data.stderr) appendCodingTerminalText(data.stderr);
      if (!data.ok && data.error) appendCodingTerminalText(`${data.error}\n`);
      const sbTag = data.sandboxBackend ? ` · ${data.sandboxBackend}` : "";
      appendCodingTerminalText(`[exit ${data.exitCode ?? (data.ok ? 0 : 1)} in ${data.durationMs ?? 0}ms${sbTag}]\n`);
    }
    if (!resp.ok && data?.error) {
      setCodingNotice(data.error, "err");
    }
  } catch {
    setCodingNotice("Failed to execute worktree command.", "err");
  }
}

export function setCodingSubTab(tab: "files" | "console" | "diff" | "diagnostics" | "terminal"): void {
  appState.codingActiveSubTab = tab;
  domEl("codingFilesPanel")?.classList.toggle("hidden", tab !== "files");
  domEl("codingConsolePanel")?.classList.toggle("hidden", tab !== "console");
  domEl("codingDiffPanel")?.classList.toggle("hidden", tab !== "diff");
  domEl("codingDiagPanel")?.classList.toggle("hidden", tab !== "diagnostics");
  domEl("codingTermPanel")?.classList.toggle("hidden", tab !== "terminal");
  const mapping: Array<[string, "files" | "console" | "diff" | "diagnostics" | "terminal"]> = [
    ["codingSubTabFiles", "files"],
    ["codingSubTabConsole", "console"],
    ["codingSubTabDiff", "diff"],
    ["codingSubTabDiag", "diagnostics"],
    ["codingSubTabTerm", "terminal"],
  ];
  for (const [id, key] of mapping) {
    const b = domEl(id);
    if (b) {
      b.classList.toggle("active", key === tab);
      b.setAttribute("aria-selected", String(key === tab));
    }
  }
  if (tab === "console") {
    void refreshCodingConsole({ quiet: true });
  } else if (appState.codingActiveSessionId) {
    if (tab === "files") void loadCodingFiles({ quiet: true });
    else if (tab === "diff") void refreshCodingDiff();
  }
}

function renderCodingConsoleActionBar(): void {
  const sessions = Array.isArray(appState.codingSessions) ? appState.codingSessions : [];
  const activeSession = sessions.find((s: any) => getCodingSessionSid(s) === appState.codingActiveSessionId) || null;
  const subView = buildConsoleSubagentView({
    sessions,
    activeSessionId: appState.codingActiveSessionId || "",
    subagents: appState.codingConsoleSubagents,
    leases: appState.codingConsoleLeases,
  });
  const perms = Array.isArray(appState.codingConsoleTeam?.permissions) ? appState.codingConsoleTeam.permissions : [];
  const st = computeConsoleActionState({
    activeSession,
    pendingExec: appState.codingPendingExec,
    teamPermissions: perms,
    checkpoints: appState.codingConsoleCheckpoints,
    subagentWorktrees: subView.childWorktrees,
    diffData: appState.codingDiffData,
  });
  const approveBtn = domEl("codingActionApproveBtn") as HTMLButtonElement | null;
  const approveCount = domEl("codingActionApproveCount");
  const rewindBtn = domEl("codingActionRewindBtn") as HTMLButtonElement | null;
  const mergeBtn = domEl("codingActionMergeBtn") as HTMLButtonElement | null;
  const draftPrBtn = domEl("codingActionDraftPrBtn") as HTMLButtonElement | null;
  if (approveBtn) approveBtn.disabled = !st.canApprove;
  if (approveCount) approveCount.textContent = st.pendingApprovals ? `(${st.pendingApprovals})` : "";
  if (rewindBtn) rewindBtn.disabled = !st.canRewind;
  if (mergeBtn) mergeBtn.disabled = !st.canMerge;
  if (draftPrBtn) draftPrBtn.disabled = !st.canOpenDraftPr;
}

export function renderCodingConsole(): void {
  renderCodingConsoleActionBar();

  // 1. Live Task DAG
  const dagMeta = domEl("codingConsoleDagMeta");
  const dagEl = domEl("codingConsoleTaskDag");
  const dag = buildConsoleTaskDagView(appState.codingConsoleTeam);
  if (dagMeta) {
    dagMeta.textContent = `${dag.counts.total} task(s) · ${dag.counts.ready} ready · ${dag.counts.blocked} blocked${dag.counts.quarantined ? ` · ${dag.counts.quarantined} quarantined` : ""}`;
  }
  if (dagEl) {
    if (!dag.layers.length) {
      dagEl.innerHTML = `<div class="meta">No team tasks yet. Add a task above or let the coordinator split work into a DAG.</div>`;
    } else {
      dagEl.innerHTML = dag.layers
        .map((layer: { layer?: number; nodes: unknown[] }) => {
          const rows = layer.nodes
            .map((n: any) => {
              const rowCls = n.isQuarantined ? "is-danger" : n.status === "completed" ? "is-ok" : n.status === "blocked" ? "is-warn" : "";
              const badgeCls = n.isQuarantined ? "danger" : n.status === "completed" ? "ok" : n.status === "blocked" ? "warn" : "";
              const depTxt = n.unresolvedBlockers.length ? ` · waiting on ${n.unresolvedBlockers.join(", ")}` : "";
              const actions = n.status === "completed"
                ? ""
                : `<div class="btns">
                    ${n.isReady ? `<button type="button" class="batch-btn" data-dag-action="claim" data-dag-id="${escapeHtml(n.id)}">Claim</button>` : ""}
                    ${n.status !== "quarantined" ? `<button type="button" class="batch-btn" data-dag-action="complete" data-dag-id="${escapeHtml(n.id)}">Done</button>` : ""}
                  </div>`;
              return `
                <div class="coding-console-row ${rowCls}">
                  <div class="coding-console-row-main">
                    <div class="coding-console-row-title">
                      <span class="coding-console-status ${badgeCls}">${escapeHtml(n.status)}</span>
                      ${escapeHtml(n.title)}
                    </div>
                    <div class="meta tabular">${escapeHtml(n.id)}${n.owner ? ` · ${escapeHtml(n.owner)}` : ""}${escapeHtml(depTxt)}${n.quarantineReason ? ` · ${escapeHtml(n.quarantineReason)}` : ""}</div>
                  </div>
                  ${actions}
                </div>`;
            })
            .join("");
          return `<div class="coding-console-layer-hdr">Layer ${layer.layer}</div>${rows}`;
        })
        .join("");
      dagEl.querySelectorAll("button[data-dag-action]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const taskId = String(btn.dataset.dagId || "");
          const action = String(btn.dataset.dagAction || "claim");
          if (!taskId) return;
          const resp = await fetch(resolveSiteUrl(`api/coding/team/tasks/${encodeURIComponent(taskId)}`), {
            method: "POST",
            credentials: "same-origin",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ action }),
          }).catch(() => null);
          if (resp?.ok) {
            await refreshCodingConsole({ quiet: true });
          } else {
            const d = await resp?.json().catch(() => ({}));
            setCodingNotice(d?.error || "Task update failed.", "err");
          }
        });
      });
    }
  }

  // 2. Subagent Worktrees & Leases
  const subMeta = domEl("codingConsoleSubagentsMeta");
  const subEl = domEl("codingConsoleSubagents");
  const subView = buildConsoleSubagentView({
    sessions: Array.isArray(appState.codingSessions) ? appState.codingSessions : [],
    activeSessionId: appState.codingActiveSessionId || "",
    subagents: appState.codingConsoleSubagents,
    leases: appState.codingConsoleLeases,
  });
  if (subMeta) {
    subMeta.textContent = `${subView.worktrees.length} wt · ${subView.activeLeaseCount} lease(s) · ${subView.definitions.length} def(s)`;
  }
  if (subEl) {
    const wtHtml = subView.worktrees.length
      ? subView.worktrees
          .map((w: any) => {
            const leaseTxt = w.leases.length
              ? ` · leases: ${w.leases.map((l: any) => l.path || l.symbol || l.owner).slice(0, 3).join(", ")}`
              : "";
            return `
              <div class="coding-console-row ${w.isActive ? "is-ok" : ""}">
                <div class="coding-console-row-main">
                  <div class="coding-console-row-title">
                    <span class="coding-console-status ${w.isActive ? "ok" : ""}">${w.isActive ? "active" : "child"}</span>
                    ${escapeHtml(w.branch)}
                  </div>
                  <div class="meta tabular">${escapeHtml(w.title)} · epoch ${w.worktreeEpoch}${escapeHtml(leaseTxt)}</div>
                </div>
                ${w.canMerge ? `<button type="button" class="batch-btn" data-merge-child="${escapeHtml(w.sessionId)}" data-merge-branch="${escapeHtml(w.branch)}">Merge</button>` : ""}
              </div>`;
          })
          .join("")
      : `<div class="meta">No active worktrees yet.</div>`;
    const defHtml = subView.definitions.length
      ? `<div class="coding-console-layer-hdr">Configured Subagents</div>` +
        subView.definitions
          .map(
            (d: any) => `
            <div class="coding-console-row">
              <div class="coding-console-row-main">
                <div class="coding-console-row-title">${escapeHtml(d.name)} <span class="meta">${escapeHtml(d.model)} · ${escapeHtml(d.isolation)}</span></div>
                <div class="meta">${escapeHtml(d.description || d.source || "")}</div>
              </div>
            </div>`
          )
          .join("")
      : "";
    subEl.innerHTML = wtHtml + defHtml;
    subEl.querySelectorAll("button[data-merge-child]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        void mergeChildSubagent(String(btn.dataset.mergeChild || ""), String(btn.dataset.mergeBranch || ""));
      });
    });
  }

  // 3. Hook & Classifier Decisions
  const decMeta = domEl("codingConsoleDecisionsMeta");
  const decEl = domEl("codingConsoleDecisions");
  const dec = buildConsoleDecisionsView({
    hooksConfig: appState.codingConsoleHooks,
    securityPolicy: appState.codingConsolePolicy,
    pendingExec: appState.codingPendingExec,
    teamPermissions: appState.codingConsoleTeam?.permissions || [],
  });
  if (decMeta) {
    decMeta.textContent = `mode: ${dec.mode} · ${dec.pendingCount} pending · ${dec.blockedCount} blocked`;
  }
  if (decEl) {
    const previewHtml = appState.codingConsoleLastPreview
      ? `<div class="coding-console-row ${appState.codingConsoleLastPreview.blocked ? "is-danger" : "is-ok"}">
          <div class="coding-console-row-main">
            <div class="coding-console-row-title">Preview: ${escapeHtml(appState.codingConsoleLastPreview.decision)}</div>
            <div class="meta">${escapeHtml(appState.codingConsoleLastPreview.reason || "")}</div>
          </div>
        </div>`
      : "";
    const rowsHtml = dec.items.length
      ? dec.items
          .map((item: any) => {
            const cls = item.status === "blocked" ? "is-danger" : item.status === "pending" ? "is-warn" : item.status === "allowed" ? "is-ok" : "";
            const badgeCls = item.status === "blocked" ? "danger" : item.status === "pending" ? "warn" : item.status === "allowed" ? "ok" : "";
            const act = item.status === "pending" && item.kind === "team_permission" && item.requestId
              ? `<div class="btns">
                  <button type="button" class="batch-btn" data-perm-id="${escapeHtml(item.requestId)}" data-perm-dec="approved_once">Approve</button>
                  <button type="button" class="batch-btn" data-perm-id="${escapeHtml(item.requestId)}" data-perm-dec="denied">Deny</button>
                </div>`
              : item.status === "pending" && item.kind === "exec_approval"
                ? `<button type="button" class="batch-btn" data-approve-exec="1">Approve</button>`
                : "";
            return `
              <div class="coding-console-row ${cls}">
                <div class="coding-console-row-main">
                  <div class="coding-console-row-title">
                    <span class="coding-console-status ${badgeCls}">${escapeHtml(item.status)}</span>
                    ${escapeHtml(item.title)}
                  </div>
                  <div class="meta">${escapeHtml(item.detail)}${item.exitCode !== null ? ` (exit ${item.exitCode})` : ""}</div>
                </div>
                ${act}
              </div>`;
          })
          .join("")
      : `<div class="meta">No recent hook or classifier decisions.</div>`;
    decEl.innerHTML = previewHtml + rowsHtml;
    decEl.querySelectorAll("button[data-perm-id]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        void resolveTeamPermissionDecision(String(btn.dataset.permId || ""), String(btn.dataset.permDec || "approved_once"));
      });
    });
    decEl.querySelectorAll("button[data-approve-exec]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        void approveFirstPendingAction();
      });
    });
  }

  // 4. Diff & DRA Residue Flags
  const draEl = domEl("codingConsoleDra");
  const draOverlay = buildConsoleDraOverlay({
    diffData: appState.codingDiffData,
    draReport: appState.codingConsoleDra,
  });
  if (draEl) {
    const summaryRow = `<div class="meta tabular">${draOverlay.totalFiles} file(s) · +${draOverlay.totalAdditions}/-${draOverlay.totalDeletions} · ${draOverlay.flaggedCount}/${draOverlay.totalHunks} hunk(s) flagged</div>`;
    if (!draOverlay.flaggedHunks.length) {
      draEl.innerHTML = `${summaryRow}<div class="meta">${escapeHtml(draOverlay.summary || "No residue flags detected.")}</div>`;
    } else {
      draEl.innerHTML =
        summaryRow +
        draOverlay.flaggedHunks
          .map(
            (h: any) => `
            <div class="coding-console-row is-warn">
              <div class="coding-console-row-main">
                <div class="coding-console-row-title">
                  <span class="coding-console-status warn">${escapeHtml(h.flag)}</span>
                  ${escapeHtml(h.filePath || "diff")}
                </div>
                <div class="meta">${escapeHtml(h.reason || h.header || "")}</div>
              </div>
              ${h.revertable ? `<button type="button" class="batch-btn" data-console-dra-revert="${escapeHtml(h.hunkId)}">Revert</button>` : ""}
            </div>`
          )
          .join("");
      draEl.querySelectorAll("button[data-console-dra-revert]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const id = String(btn.dataset.consoleDraRevert || "");
          if (id) void runCodingDraPrune({ revertHunkIds: [id] });
        });
      });
    }
  }

  // 5. Stratum Memory Inspector
  const strMeta = domEl("codingConsoleStratumMeta");
  const strEl = domEl("codingConsoleStratum");
  const st = buildConsoleStratumView(appState.codingConsoleStratum);
  if (strMeta) {
    strMeta.textContent = st.ready
      ? `L0:${st.l0SymbolCount}s · L1:${st.l1Total}${st.l1StaleNotes.length ? ` (${st.l1StaleNotes.length} stale)` : ""} · L2:${st.l2Runs.length}`
      : "L0/L1/L2";
  }
  if (strEl) {
    if (!st.ready) {
      strEl.innerHTML = `<div class="meta">Select a worktree and click Sync to inspect Stratum memory.</div>`;
    } else {
      const l0Row = `<div class="meta tabular">L0: ${st.l0FileCount} file(s), ${st.l0SymbolCount} symbol(s), ${st.l0CoChangeEdges} co-change edge(s)${st.headCommit ? ` @ ${escapeHtml(st.headCommit)}` : ""}</div>`;
      const l1Rows = [...st.l1FreshNotes, ...st.l1StaleNotes]
        .slice(0, 12)
        .map(
          (n: any) => `
          <div class="coding-console-row ${n.stale ? "is-warn" : "is-ok"}">
            <div class="coding-console-row-main">
              <div class="coding-console-row-title">
                <span class="coding-console-status ${n.stale ? "warn" : "ok"}">${n.stale ? "stale" : "L1"}</span>
                ${escapeHtml(n.title || n.category || "Verified note")}
              </div>
              <div class="meta">${escapeHtml(String(n.content || n.command || "").slice(0, 140))}</div>
            </div>
            <button type="button" class="batch-btn" data-stratum-del="${escapeHtml(n.id)}">Del</button>
          </div>`
        )
        .join("");
      const l2Rows = st.l2Runs.length
        ? `<div class="coding-console-layer-hdr">L2 Recent Runs</div>` +
          st.l2Runs
            .slice(0, 4)
            .map(
              (r: any) => `<div class="coding-console-row"><div class="coding-console-row-main"><div class="coding-console-row-title">${escapeHtml(r.summary || r.status || "Run")}</div><div class="meta tabular">${escapeHtml(r.status || "")}</div></div></div>`
            )
            .join("")
        : "";
      const rejRows = st.rejectedPromotions.length
        ? `<div class="coding-console-layer-hdr">Taint-Blocked (${st.rejectedPromotions.length})</div>` +
          st.rejectedPromotions
            .slice(0, 3)
            .map((p: any) => `<div class="coding-console-row is-danger"><div class="coding-console-row-main"><div class="meta">${escapeHtml(p.reason || "Blocked by provenance gate")}</div></div></div>`)
            .join("")
        : "";
      strEl.innerHTML = l0Row + (l1Rows || `<div class="meta">No L1 verified notes yet.</div>`) + l2Rows + rejRows;
      strEl.querySelectorAll("button[data-stratum-del]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const noteId = String(btn.dataset.stratumDel || "");
          if (!noteId) return;
          const sid = appState.codingActiveSessionId || "";
          const resp = await fetch(
            resolveSiteUrl(`api/coding/stratum/notes/${encodeURIComponent(noteId)}${sid ? `?sessionId=${encodeURIComponent(sid)}` : ""}`),
            { method: "DELETE", credentials: "same-origin", headers: edgeAuthHeaders() }
          ).catch(() => null);
          if (resp?.ok) void refreshCodingConsole({ quiet: true });
        });
      });
    }
  }

  // 6. Checkpoints & Rewind
  const cpMeta = domEl("codingConsoleCheckpointsMeta");
  const cpEl = domEl("codingConsoleCheckpoints");
  const cps = Array.isArray(appState.codingConsoleCheckpoints) ? appState.codingConsoleCheckpoints : [];
  if (cpMeta) cpMeta.textContent = `${cps.length} saved`;
  if (cpEl) {
    if (!cps.length) {
      cpEl.innerHTML = `<div class="meta">No checkpoints captured yet for this worktree.</div>`;
    } else {
      cpEl.innerHTML = cps
        .slice(0, 10)
        .map(
          (cp: any) => `
          <div class="coding-console-row">
            <div class="coding-console-row-main">
              <div class="coding-console-row-title">${escapeHtml(cp.label || cp.checkpointId || "Checkpoint")}</div>
              <div class="meta tabular">${escapeHtml(String(cp.gitCommit || "").slice(0, 10))} · turn ${Number(cp.turnIndex || 0)}</div>
            </div>
            <button type="button" class="batch-btn" data-rewind-cp="${escapeHtml(cp.checkpointId || "")}">Rewind</button>
          </div>`
        )
        .join("");
      cpEl.querySelectorAll("button[data-rewind-cp]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const cpId = String(btn.dataset.rewindCp || "");
          if (cpId) void rewindCodingSessionToCheckpoint(cpId);
        });
      });
    }
  }
}

export async function refreshCodingConsole(opts: { quiet?: boolean } = {}): Promise<void> {
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qSid = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  const reqs: Array<Promise<any>> = [
    fetch(resolveSiteUrl("api/coding/team"), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
    fetch(resolveSiteUrl("api/coding/team/leases"), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
    fetch(resolveSiteUrl(`api/coding/hooks${qSid}`), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
    fetch(resolveSiteUrl("api/coding/security/policy"), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
    fetch(resolveSiteUrl(sid ? `api/coding/sessions/${encodeURIComponent(sid)}/subagents` : "api/coding/subagents"), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
    fetch(resolveSiteUrl(sid ? `api/coding/sessions/${encodeURIComponent(sid)}/stratum` : "api/coding/stratum"), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
  ];
  if (sid) {
    reqs.push(
      fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/diff`), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null),
      fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/checkpoints`), { credentials: "same-origin", headers: edgeAuthHeaders() }).then(r => r.json()).catch(() => null)
    );
  }
  try {
    const res = await Promise.all(reqs);
    if (res[0]?.ok) appState.codingConsoleTeam = res[0];
    if (res[1]?.ok) appState.codingConsoleLeases = Array.isArray(res[1].leases) ? res[1].leases : [];
    if (res[2]?.ok) appState.codingConsoleHooks = res[2];
    if (res[3]?.ok) appState.codingConsolePolicy = res[3];
    if (res[4]?.ok) appState.codingConsoleSubagents = res[4];
    if (res[5]?.ok) appState.codingConsoleStratum = res[5];
    if (sid && res[6]) appState.codingDiffData = res[6];
    if (sid && res[7]?.ok) appState.codingConsoleCheckpoints = Array.isArray(res[7].checkpoints) ? res[7].checkpoints : [];
    renderCodingConsole();
  } catch {
    if (!opts.quiet) setCodingNotice("Failed to refresh autonomous console.", "err");
  }
}

async function resolveTeamPermissionDecision(requestId: string, decision: string): Promise<void> {
  if (!requestId) return;
  const resp = await fetch(resolveSiteUrl(`api/coding/team/permissions/${encodeURIComponent(requestId)}`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ decision }),
  }).catch(() => null);
  const data = await resp?.json().catch(() => ({}));
  if (resp?.ok && data?.ok) {
    setCodingNotice(`Permission ${decision.replace("_", " ")}.`, "ok");
    await refreshCodingConsole({ quiet: true });
  } else {
    setCodingNotice(data?.error || "Failed to update permission decision.", "err");
  }
}

async function approveFirstPendingAction(): Promise<void> {
  if (appState.codingPendingExec?.commandLine) {
    const pending = appState.codingPendingExec;
    appState.codingPendingExec = null;
    renderCodingExecApprovalBar();
    await execCodingCommand(String(pending.commandLine), { approvalToken: String(pending.approvalToken || "") });
    renderCodingConsoleActionBar();
    return;
  }
  const perms = Array.isArray(appState.codingConsoleTeam?.permissions) ? appState.codingConsoleTeam.permissions : [];
  const nextPerm = perms.find((p: any) => String(p?.status || "").toLowerCase() === "pending");
  if (nextPerm?.requestId) {
    await resolveTeamPermissionDecision(String(nextPerm.requestId), "approved_once");
  }
}

async function rewindCodingSessionToCheckpoint(checkpointId = ""): Promise<void> {
  const sid = appState.codingActiveSessionId;
  const cps = Array.isArray(appState.codingConsoleCheckpoints) ? appState.codingConsoleCheckpoints : [];
  const targetId = checkpointId || String(cps[0]?.checkpointId || "");
  if (!sid || !targetId) {
    setCodingNotice("No checkpoint available to rewind.", "err");
    return;
  }
  const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/rewind`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ checkpointId: targetId }),
  }).catch(() => null);
  const data = await resp?.json().catch(() => ({}));
  if (resp?.ok && data?.ok) {
    setCodingNotice(`Rewound worktree to checkpoint ${targetId}.`, "ok");
    await refreshCodingDiff();
    await refreshCodingConsole({ quiet: true });
  } else {
    setCodingNotice(data?.error || "Rewind failed.", "err");
  }
}

async function mergeChildSubagent(childSessionId = "", childBranch = ""): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) return;
  const sessions = Array.isArray(appState.codingSessions) ? appState.codingSessions : [];
  const fallbackChild = sessions.find((s: any) => getCodingSessionSid(s) !== sid);
  const targetSid = childSessionId || (fallbackChild ? getCodingSessionSid(fallbackChild) : "");
  const targetBranch = childBranch || String(fallbackChild?.branch || "");
  if (!targetSid) {
    setCodingNotice("No child subagent worktree available to merge.", "err");
    return;
  }
  const dryResp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/merge-subagent`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ childSessionId: targetSid, childBranch: targetBranch, dryRun: true }),
  }).catch(() => null);
  const dryData = await dryResp?.json().catch(() => ({}));
  if (!dryResp?.ok || !dryData?.ok) {
    setCodingNotice(dryData?.error || "3-layer merge check failed.", "err");
    return;
  }
  const mergeResp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/merge-subagent`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ childSessionId: targetSid, childBranch: targetBranch, dryRun: false }),
  }).catch(() => null);
  const mergeData = await mergeResp?.json().catch(() => ({}));
  if (mergeResp?.ok && mergeData?.ok) {
    setCodingNotice(`Merged subagent ${targetBranch || targetSid} cleanly (3-layer check passed).`, "ok");
    await refreshCodingDiff();
    await refreshCodingConsole({ quiet: true });
  } else {
    setCodingNotice(mergeData?.error || "Subagent merge blocked by conflict gate.", "err");
  }
}

async function runCodingDraPrune(opts: { autoRevert?: boolean; revertHunkIds?: string[] } = {}): Promise<void> {
  const sid = appState.codingActiveSessionId;
  if (!sid) {
    setCodingNotice("Select a worktree session first.", "err");
    return;
  }
  const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/dra-prune`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      autoRevert: Boolean(opts.autoRevert),
      revertHunkIds: Array.isArray(opts.revertHunkIds) ? opts.revertHunkIds : [],
    }),
  }).catch(() => null);
  const data = await resp?.json().catch(() => ({}));
  if (data) {
    appState.codingConsoleDra = data;
    if (opts.autoRevert || opts.revertHunkIds?.length) {
      setCodingNotice(data.summary || (data.ok ? "Residue pruned." : "DRA prune aborted."), data.ok ? "ok" : "err");
      await refreshCodingDiff();
    } else {
      setCodingNotice(data.summary || "DRA analysis complete.", "ok");
    }
    renderCodingConsole();
    if (appState.codingDiffData) renderCodingDiffData(appState.codingDiffData);
  } else {
    setCodingNotice("DRA request failed.", "err");
  }
}

export async function createCodingSession(title = "Workspace Session"): Promise<any> {
  const resp = await fetch(resolveSiteUrl("api/coding/sessions"), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ title }),
  }).catch(() => null);
  const data = await resp?.json().catch(() => ({}));
  if (resp?.ok && data?.session) {
    const sid = getCodingSessionSid(data.session);
    appState.codingActiveSessionId = sid;
    appState.codingSelectedFile = "";
    appState.codingFileContent = "";
    appState.codingGrepResults = null;
    appState.codingSessions = [data.session, ...(appState.codingSessions || []).filter((s: any) => getCodingSessionSid(s) !== sid)];
    renderCodingSessionSelect();
    void connectCodingSessionWs(sid);
    await loadCodingFiles({ quiet: true });
    setCodingNotice(`Created worktree branch ${data.session.branch || sid}.`, "ok");
    return data.session;
  }
  setCodingNotice(data?.error || "Unable to create coding worktree session.", "err");
  return null;
}

export async function syncCodingWorkbench(opts: { ensureSession?: boolean; refreshDiff?: boolean; quiet?: boolean } = {}): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/sessions"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && Array.isArray(data?.sessions)) {
      appState.codingSessions = data.sessions;
      const hasCurrent = appState.codingActiveSessionId && data.sessions.some((s: any) => getCodingSessionSid(s) === appState.codingActiveSessionId);
      if (!hasCurrent) {
        appState.codingActiveSessionId = data.sessions[0] ? getCodingSessionSid(data.sessions[0]) : "";
      }
      if (!appState.codingActiveSessionId && opts.ensureSession) {
        await createCodingSession("Interactive Worktree");
        return;
      }
      renderCodingSessionSelect();
      if (appState.codingActiveSessionId) {
        void connectCodingSessionWs(appState.codingActiveSessionId);
        if (opts.refreshDiff || appState.codingActiveSubTab === "diff") {
          void refreshCodingDiff();
        } else {
          void loadCodingFiles({ quiet: true });
        }
      } else {
        renderCodingFilesAndViewer();
        renderCodingDiffData(null);
      }
    }
  } catch {
    if (!opts.quiet) setCodingNotice("Failed to fetch coding sessions.", "err");
  }
}

const AUTONOMOUS_MODE_STORAGE_KEY = "ai_kb_code_autonomous_mode_v1";

function formatAutonomousVerificationGates(ver: any = {}): string {
  const gates: string[] = [];
  if (ver.requireSyntaxCheck) gates.push("syntax");
  if (ver.requireTypecheck) gates.push("typecheck");
  if (ver.requireTests) gates.push("tests");
  if (ver.requireDiagnostics) gates.push("diagnostics");
  if (ver.requireSecurityAudit) gates.push("security");
  if (ver.requireCleanDiffReview) gates.push("diff review");
  return gates.length ? gates.join(", ") : "none";
}

export function getEffectiveAutonomousProfile(pack: any = getActiveDomainPack()): any | null {
  return resolveAutonomousCodingProfile(pack, appState.tutorAutonomousProfileOverride || null);
}

export function renderAutonomousModeUi(): void {
  const pack = getActiveDomainPack();
  const isCodePack = getPackFunctionScope(pack).isCodePack;
  const profile = isCodePack ? getEffectiveAutonomousProfile(pack) : null;
  const active = Boolean(isCodePack && profile && appState.tutorAutonomousMode);

  ["tutorAutonomousModeBtn", "codingAutoModeBtn"].forEach(id => {
    const btn = domEl(id);
    if (!btn) return;
    btn.classList.toggle("hidden", !isCodePack);
    btn.hidden = !isCodePack;
    btn.setAttribute("aria-pressed", String(active));
  });

  const banner = domEl("tutorAutonomousModeBanner");
  if (!banner) return;
  if (!active || !profile) {
    banner.classList.add("hidden");
    banner.replaceChildren();
    return;
  }

  const verSummary = formatAutonomousVerificationGates(profile.verificationRequirements);
  const toolCount = Array.isArray(profile.defaultToolAllowlist) ? profile.defaultToolAllowlist.length : 0;
  const workflows = Array.isArray(profile.starterWorkflows) ? profile.starterWorkflows : [];
  const wfButtonsHtml = workflows
    .map(
      (wf: any) =>
        `<button type="button" class="batch-btn tutor-auto-wf-btn" data-auto-wf-id="${escapeHtml(wf.id)}" title="${escapeHtml(wf.description || wf.label)}">${escapeHtml(wf.label)}</button>`
    )
    .join("");

  banner.classList.remove("hidden");
  banner.innerHTML = `
    <div class="tutor-auto-banner-head">
      <div class="tutor-auto-banner-meta">
        <strong>Autonomous Mode</strong>
        <span>mode: <code>${escapeHtml(profile.permissionMode)}</code></span>
        <span class="tabular">max rounds: <code>${Number(profile.maxRounds || 24)}</code></span>
        <span>verify: <code>${escapeHtml(verSummary)}</code></span>
        <span class="tabular">tools: <code>${toolCount}</code></span>
      </div>
      <button type="button" class="batch-btn" id="tutorAutoExitBtn">Disable Auto</button>
    </div>
    ${wfButtonsHtml ? `<div class="tutor-auto-workflows" role="group" aria-label="Starter autonomous workflows">${wfButtonsHtml}</div>` : ""}
  `;

  banner.querySelector("#tutorAutoExitBtn")?.addEventListener("click", () => {
    setAutonomousMode(false);
  });
  banner.querySelectorAll("button[data-auto-wf-id]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const wfId = String(btn.dataset.autoWfId || "");
      const wf = workflows.find((item: any) => item.id === wfId);
      const inp = domEl("tutorInputBox") as HTMLTextAreaElement | null;
      if (wf?.prompt && inp) {
        inp.value = wf.prompt;
        inp.focus();
      }
    });
  });
}

export function setAutonomousMode(enabled: boolean, opts: { persist?: boolean } = {}): void {
  const pack = getActiveDomainPack();
  const isCodePack = getPackFunctionScope(pack).isCodePack;
  const next = Boolean(isCodePack && enabled);
  appState.tutorAutonomousMode = next;

  // Autonomous Mode executes with auto permission & verification loops; exit read-only Plan Mode cleanly.
  if (next && appState.tutorPlanMode) {
    appState.tutorPlanMode = false;
    domEl("tutorPlanModeBanner")?.classList.add("hidden");
    domEl("tutorPlanModeBtn")?.setAttribute("aria-pressed", "false");
  }

  if (opts.persist !== false && isCodePack) {
    safeSet(AUTONOMOUS_MODE_STORAGE_KEY, next ? "1" : "0");
  }
  renderAutonomousModeUi();
}

export function initAutonomousModeBindings(): void {
  const pack = getActiveDomainPack();
  const isCodePack = getPackFunctionScope(pack).isCodePack;
  const profile = isCodePack ? getEffectiveAutonomousProfile(pack) : null;
  const savedRaw = safeGet(AUTONOMOUS_MODE_STORAGE_KEY, "");
  if (isCodePack && profile) {
    const initial = savedRaw === "1" ? true : savedRaw === "0" ? false : Boolean(profile.enabledByDefault);
    appState.tutorAutonomousMode = initial && !appState.tutorPlanMode;
  } else {
    appState.tutorAutonomousMode = false;
  }

  ["tutorAutonomousModeBtn", "codingAutoModeBtn"].forEach(id => {
    const btn = domEl(id);
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        setAutonomousMode(!appState.tutorAutonomousMode);
      });
    }
  });

  if (typeof window !== "undefined" && !(window as any).__aikbAutoPackBound) {
    (window as any).__aikbAutoPackBound = true;
    window.addEventListener("ai-kb-pack-changed", (ev: any) => {
      const activeIsCode = Boolean(ev?.detail?.isCodePack);
      if (activeIsCode) {
        const nextPack = getActiveDomainPack();
        const nextProf = getEffectiveAutonomousProfile(nextPack);
        const pref = safeGet(AUTONOMOUS_MODE_STORAGE_KEY, "");
        appState.tutorAutonomousMode =
          pref === "1" ? true : pref === "0" ? false : Boolean(nextProf?.enabledByDefault);
        if (appState.tutorAutonomousMode && appState.tutorPlanMode) {
          appState.tutorPlanMode = false;
          domEl("tutorPlanModeBanner")?.classList.add("hidden");
          domEl("tutorPlanModeBtn")?.setAttribute("aria-pressed", "false");
        }
      } else {
        appState.tutorAutonomousMode = false;
      }
      renderAutonomousModeUi();
    });
  }

  renderAutonomousModeUi();
}

export function initCodingWorkbenchBindings(): void {
  initAutonomousModeBindings();
  const mobileTabs = domEl("tutorMobileTabs");
  if (mobileTabs && !mobileTabs.dataset.bound) {
    mobileTabs.dataset.bound = "1";
    const switchMobilePane = (pane: string) => {
      const cleanPane = pane || "chat";
      appState.tutorMobilePane = cleanPane;
      domEl("tutorGrid")?.setAttribute("data-active-pane", cleanPane);
      mobileTabs.querySelectorAll("button[data-pane]").forEach((btn: any) => {
        const isActive = (btn.dataset.pane || "") === cleanPane;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      });
    };
    mobileTabs.querySelectorAll("button[data-pane]").forEach((btn: any) => {
      btn.addEventListener("click", () => switchMobilePane(btn.dataset.pane || "chat"));
    });
  }

  const subTabs = [
    ["codingSubTabFiles", "files"],
    ["codingSubTabConsole", "console"],
    ["codingSubTabDiff", "diff"],
    ["codingSubTabDiag", "diagnostics"],
    ["codingSubTabTerm", "terminal"],
  ] as const;
  for (const [id, tab] of subTabs) {
    const btn = domEl(id);
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => setCodingSubTab(tab));
    }
  }

  // One-click autonomous console action bar
  const actApprove = domEl("codingActionApproveBtn");
  if (actApprove && !actApprove.dataset.bound) {
    actApprove.dataset.bound = "1";
    actApprove.addEventListener("click", () => void approveFirstPendingAction());
  }
  const actRewind = domEl("codingActionRewindBtn");
  if (actRewind && !actRewind.dataset.bound) {
    actRewind.dataset.bound = "1";
    actRewind.addEventListener("click", () => void rewindCodingSessionToCheckpoint(""));
  }
  const actMerge = domEl("codingActionMergeBtn");
  if (actMerge && !actMerge.dataset.bound) {
    actMerge.dataset.bound = "1";
    actMerge.addEventListener("click", () => void mergeChildSubagent("", ""));
  }
  const actDraftPr = domEl("codingActionDraftPrBtn");
  if (actDraftPr && !actDraftPr.dataset.bound) {
    actDraftPr.dataset.bound = "1";
    actDraftPr.addEventListener("click", () => {
      appState.codingPrModalOpen = true;
      domEl("codingPrModal")?.classList.remove("hidden");
      const draftCb = domEl("codingPrDraftCheckbox") as HTMLInputElement | null;
      if (draftCb) draftCb.checked = true;
      renderCodingSessionSelect();
    });
  }
  const actRefresh = domEl("codingConsoleRefreshBtn");
  if (actRefresh && !actRefresh.dataset.bound) {
    actRefresh.dataset.bound = "1";
    actRefresh.addEventListener("click", () => void refreshCodingConsole());
  }

  // Console inline forms & DRA/Stratum buttons
  const dagAddForm = domEl("codingDagAddForm");
  if (dagAddForm && !dagAddForm.dataset.bound) {
    dagAddForm.dataset.bound = "1";
    dagAddForm.addEventListener("submit", async (e: Event) => {
      e.preventDefault();
      const inp = domEl("codingDagTitleInput") as HTMLInputElement | null;
      const title = String(inp?.value || "").trim();
      if (!title) return;
      const resp = await fetch(resolveSiteUrl("api/coding/team/tasks"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ title }),
      }).catch(() => null);
      if (resp?.ok) {
        if (inp) inp.value = "";
        await refreshCodingConsole({ quiet: true });
      } else {
        setCodingNotice("Failed to add DAG task.", "err");
      }
    });
  }

  const previewForm = domEl("codingPolicyPreviewForm");
  if (previewForm && !previewForm.dataset.bound) {
    previewForm.dataset.bound = "1";
    previewForm.addEventListener("submit", async (e: Event) => {
      e.preventDefault();
      const inp = domEl("codingPolicyPreviewInput") as HTMLInputElement | null;
      const commandLine = String(inp?.value || "").trim();
      if (!commandLine) return;
      const resp = await fetch(resolveSiteUrl("api/coding/security/preview"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ commandLine, toolName: "code_exec" }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      const verdict = data?.autoModeVerdict || data || {};
      appState.codingConsoleLastPreview = {
        decision: String(verdict.decision || data?.decision || "unknown"),
        blocked: verdict.decision === "deny" || data?.allowed === false,
        reason: String(verdict.reason || data?.reason || commandLine),
      };
      renderCodingConsole();
    });
  }

  const draAnalyzeBtn = domEl("codingDraAnalyzeBtn");
  if (draAnalyzeBtn && !draAnalyzeBtn.dataset.bound) {
    draAnalyzeBtn.dataset.bound = "1";
    draAnalyzeBtn.addEventListener("click", () => void runCodingDraPrune({ autoRevert: false }));
  }
  const draPruneBtn = domEl("codingDraPruneBtn");
  if (draPruneBtn && !draPruneBtn.dataset.bound) {
    draPruneBtn.dataset.bound = "1";
    draPruneBtn.addEventListener("click", () => void runCodingDraPrune({ autoRevert: true }));
  }

  const stratumSyncBtn = domEl("codingStratumRefreshBtn");
  if (stratumSyncBtn && !stratumSyncBtn.dataset.bound) {
    stratumSyncBtn.dataset.bound = "1";
    stratumSyncBtn.addEventListener("click", async () => {
      const sid = appState.codingActiveSessionId || "";
      const resp = await fetch(resolveSiteUrl("api/coding/stratum/refresh"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ sessionId: sid, buildSymbols: true }),
      }).catch(() => null);
      if (resp?.ok) {
        setCodingNotice("Stratum memory refreshed.", "ok");
        await refreshCodingConsole({ quiet: true });
      } else {
        setCodingNotice("Failed to refresh Stratum memory.", "err");
      }
    });
  }

  const stratumNoteForm = domEl("codingStratumNoteForm");
  if (stratumNoteForm && !stratumNoteForm.dataset.bound) {
    stratumNoteForm.dataset.bound = "1";
    stratumNoteForm.addEventListener("submit", async (e: Event) => {
      e.preventDefault();
      const inp = domEl("codingStratumNoteInput") as HTMLInputElement | null;
      const content = String(inp?.value || "").trim();
      if (!content) return;
      const resp = await fetch(resolveSiteUrl("api/coding/stratum/notes"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          sessionId: appState.codingActiveSessionId || "",
          note: { title: content.slice(0, 60), content, category: "gotcha" },
        }),
      }).catch(() => null);
      if (resp?.ok) {
        if (inp) inp.value = "";
        await refreshCodingConsole({ quiet: true });
      } else {
        const d = await resp?.json().catch(() => ({}));
        setCodingNotice(d?.error || "Failed to save Stratum note.", "err");
      }
    });
  }

  const sesSelect = domEl("codingSessionSelect") as HTMLSelectElement | null;
  if (sesSelect && !sesSelect.dataset.bound) {
    sesSelect.dataset.bound = "1";
    sesSelect.addEventListener("change", () => {
      appState.codingActiveSessionId = sesSelect.value;
      appState.codingSelectedFile = "";
      appState.codingFileContent = "";
      appState.codingGrepResults = null;
      renderCodingSessionSelect();
      if (appState.codingActiveSessionId) {
        void connectCodingSessionWs(appState.codingActiveSessionId);
        setCodingSubTab((appState.codingActiveSubTab as any) || "files");
      } else {
        renderCodingFilesAndViewer();
        renderCodingDiffData(null);
      }
    });
  }

  const newSesBtn = domEl("codingNewSessionBtn");
  if (newSesBtn && !newSesBtn.dataset.bound) {
    newSesBtn.dataset.bound = "1";
    newSesBtn.addEventListener("click", () => void createCodingSession("Workspace Session"));
  }

  const closeSesBtn = domEl("codingCloseSessionBtn");
  if (closeSesBtn && !closeSesBtn.dataset.bound) {
    closeSesBtn.dataset.bound = "1";
    closeSesBtn.addEventListener("click", async () => {
      const sid = appState.codingActiveSessionId;
      if (!sid) return;
      const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}`), {
        method: "DELETE",
        credentials: "same-origin",
        headers: edgeAuthHeaders(),
      }).catch(() => null);
      if (resp?.ok) {
        try { appState.codingWs?.close?.(); } catch (_err) { logSwallowed('tutor-coding:L2844', _err); }
        appState.codingWs = null;
        appState.codingWsConnectedId = "";
        appState.codingActiveSessionId = "";
        appState.codingSelectedFile = "";
        appState.codingFileContent = "";
        await syncCodingWorkbench({ quiet: true });
        setCodingNotice("Worktree session closed cleanly.", "ok");
      } else {
        setCodingNotice("Failed to close coding session.", "err");
      }
    });
  }

  const globInput = domEl("codingGlobInput") as HTMLInputElement | null;
  if (globInput && !globInput.dataset.bound) {
    globInput.dataset.bound = "1";
    globInput.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = globInput.value.trim();
        if (val.includes("*") || val.includes("/")) void loadCodingFiles({ pattern: val });
        else if (val) void grepCodingFiles(val);
        else void loadCodingFiles({ pattern: "**/*" });
      }
    });
  }
  const globBtn = domEl("codingFilesRefreshBtn");
  if (globBtn && !globBtn.dataset.bound) {
    globBtn.dataset.bound = "1";
    globBtn.addEventListener("click", () => void loadCodingFiles({ pattern: globInput?.value?.trim() || "**/*" }));
  }
  const grepBtn = domEl("codingGrepBtn");
  if (grepBtn && !grepBtn.dataset.bound) {
    grepBtn.dataset.bound = "1";
    grepBtn.addEventListener("click", () => void grepCodingFiles(globInput?.value?.trim() || ""));
  }

  const rbBtn = domEl("codingRollbackBtn");
  if (rbBtn && !rbBtn.dataset.bound) {
    rbBtn.dataset.bound = "1";
    rbBtn.addEventListener("click", async () => {
      const sid = appState.codingActiveSessionId;
      const relPath = appState.codingSelectedFile;
      const ver = (domEl("codingRollbackSelect") as HTMLSelectElement | null)?.value || "base";
      if (!sid || !relPath) return;
      const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/rollback`), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path: relPath, version: ver }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (resp?.ok && data?.ok) {
        setCodingNotice(`Rolled back ${relPath} to revision ${ver}.`, "ok");
        await openCodingFile(relPath);
        if (appState.codingActiveSubTab === "diff") await refreshCodingDiff();
      } else {
        setCodingNotice(data?.error || "Rollback failed.", "err");
      }
    });
  }

  const diffBtn = domEl("codingRefreshDiffBtn");
  if (diffBtn && !diffBtn.dataset.bound) {
    diffBtn.dataset.bound = "1";
    diffBtn.addEventListener("click", () => void refreshCodingDiff());
  }

  const diagBtn = domEl("codingRunDiagBtn");
  if (diagBtn && !diagBtn.dataset.bound) {
    diagBtn.dataset.bound = "1";
    diagBtn.addEventListener("click", () => void runCodingDiagnostics());
  }

  const termForm = domEl("codingTermForm");
  if (termForm && !termForm.dataset.bound) {
    termForm.dataset.bound = "1";
    termForm.addEventListener("submit", (e: Event) => {
      e.preventDefault();
      const inp = domEl("codingCmdInput") as HTMLInputElement | null;
      const cmdLine = String(inp?.value || "").trim();
      if (!cmdLine) return;
      if (inp) inp.value = "";
      void execCodingCommand(cmdLine);
    });
  }

  document.querySelectorAll("button[data-coding-cmd]").forEach((btn: any) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => {
      const cmd = btn.dataset.codingCmd || "";
      if (cmd) void execCodingCommand(cmd);
    });
  });

  const termClearBtn = domEl("codingTermClearBtn");
  if (termClearBtn && !termClearBtn.dataset.bound) {
    termClearBtn.dataset.bound = "1";
    termClearBtn.addEventListener("click", () => {
      appState.codingTermLog = "";
      const out = domEl("codingTermOutput");
      if (out) out.textContent = "Terminal cleared.";
    });
  }

  const prOpenBtn = domEl("codingOpenPrBtn");
  const prModal = domEl("codingPrModal") as HTMLFormElement | null;
  const prCancelBtn = domEl("codingPrCancelBtn");
  const prNotice = domEl("codingPrNotice");
  if (prOpenBtn && !prOpenBtn.dataset.bound) {
    prOpenBtn.dataset.bound = "1";
    prOpenBtn.addEventListener("click", () => {
      appState.codingPrModalOpen = !appState.codingPrModalOpen;
      prModal?.classList.toggle("hidden", !appState.codingPrModalOpen);
      renderCodingSessionSelect();
    });
  }
  if (prCancelBtn && !prCancelBtn.dataset.bound) {
    prCancelBtn.dataset.bound = "1";
    prCancelBtn.addEventListener("click", () => {
      appState.codingPrModalOpen = false;
      prModal?.classList.add("hidden");
    });
  }
  if (prModal && !prModal.dataset.bound) {
    prModal.dataset.bound = "1";
    prModal.addEventListener("submit", async (e: Event) => {
      e.preventDefault();
      const sid = appState.codingActiveSessionId;
      if (!sid) {
        if (prNotice) {
          prNotice.textContent = "Select or create a worktree session first.";
          prNotice.classList.remove("hidden");
        }
        return;
      }
      const title = String((domEl("codingPrTitleInput") as HTMLInputElement | null)?.value || "").trim() || "Threadbook Worktree Changes";
      const baseBranch = String((domEl("codingPrBaseInput") as HTMLInputElement | null)?.value || "main").trim() || "main";
      const body = String((domEl("codingPrBodyInput") as HTMLTextAreaElement | null)?.value || "").trim();
      const draft = Boolean((domEl("codingPrDraftCheckbox") as HTMLInputElement | null)?.checked ?? true);
      const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/pr`), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ confirmed: true, title, baseBranch, body, draft }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (prNotice) {
        prNotice.classList.remove("hidden");
        prNotice.textContent = data?.ok
          ? `${data.draft ? "Draft " : ""}PR #${data.prNumber} created: ${data.url}`
          : data?.error || "PR creation failed.";
      }
    });
  }

  if (typeof window !== "undefined" && !(window as any).__aikbCodingEvtBound) {
    (window as any).__aikbCodingEvtBound = true;
    window.addEventListener("ai-kb-coding-event", () => {
      if (appState.tutorArtifactMode === "code" && (appState.codingEngineMode || "ide") === "worktree") {
        void syncCodingWorkbench({ quiet: true });
      }
    });
  }

  // Merged Code IDE <-> Parallel Threads bridge bindings
  const ideEngBtn = domEl("codingEngineIdeBtn");
  const wtEngBtn = domEl("codingEngineWorktreeBtn");
  if (ideEngBtn && !ideEngBtn.dataset.bound) {
    ideEngBtn.dataset.bound = "1";
    ideEngBtn.addEventListener("click", () => setCodingEngineMode("ide"));
  }
  if (wtEngBtn && !wtEngBtn.dataset.bound) {
    wtEngBtn.dataset.bound = "1";
    wtEngBtn.addEventListener("click", () => setCodingEngineMode("worktree"));
  }
  const impBtn = domEl("codeIdeImportBtn");
  if (impBtn && !impBtn.dataset.bound) {
    impBtn.dataset.bound = "1";
    impBtn.addEventListener("click", () => {
      ensureEmbeddedCodeIdeMounted();
      postToEmbeddedCodeIde("open-import-dialog", {});
    });
  }
  const shareBtn = domEl("codeIdeShareFileBtn");
  if (shareBtn && !shareBtn.dataset.bound) {
    shareBtn.dataset.bound = "1";
    shareBtn.addEventListener("click", () => {
      ensureEmbeddedCodeIdeMounted();
      postToEmbeddedCodeIde("share-active-to-thread", { spawnWorker: false });
    });
  }
  const diffWorkerBtn = domEl("codeIdeSpawnDiffBtn");
  if (diffWorkerBtn && !diffWorkerBtn.dataset.bound) {
    diffWorkerBtn.dataset.bound = "1";
    diffWorkerBtn.addEventListener("click", () => {
      ensureEmbeddedCodeIdeMounted();
      postToEmbeddedCodeIde("share-diff-to-thread", { spawnWorker: true });
    });
  }
  const runTestsBtn = domEl("codeIdeRunTestsBtn");
  if (runTestsBtn && !runTestsBtn.dataset.bound) {
    runTestsBtn.dataset.bound = "1";
    runTestsBtn.addEventListener("click", () => {
      ensureEmbeddedCodeIdeMounted();
      postToEmbeddedCodeIde("run-tests", {});
    });
  }

  if (typeof window !== "undefined" && !(window as any).__aikbIdeBridgeBound) {
    (window as any).__aikbIdeBridgeBound = true;
    window.addEventListener("message", (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data;
      if (!data || data.source !== "aikb-code-ide") return;
      const p = data.payload || {};

      if (data.type === "ide-ready" || data.type === "workspace-status") {
        appState.embeddedIdeStatus = p;
        const stEl = domEl("codeIdeBridgeStatus");
        if (stEl) {
          const diffPart = p.diffChangedCount ? ` · Δ${p.diffChangedCount}` : "";
          const errPart = p.errorsCount ? ` · ${p.errorsCount} err` : "";
          stEl.textContent = `${p.repoName || "IDE"} · ${p.fileCount || 0}f${diffPart}${errPart}`;
          stEl.title = p.activeFile ? `Active file: ${p.activeFile}` : String(p.repoName || "");
        }
        return;
      }

      if (data.type === "send-to-thread" && p.text) {
        const inp = domEl("tutorInputBox") as HTMLTextAreaElement | null;
        if (inp) {
          inp.value = inp.value.trim() ? `${inp.value.trim()}\n\n${p.text}` : String(p.text);
          inp.focus();
        }
        const stEl = domEl("codeIdeBridgeStatus");
        if (stEl) stEl.textContent = "Attached to active thread";
        return;
      }

      if (data.type === "spawn-worker" && p.text) {
        window.dispatchEvent(
          new CustomEvent("ai-kb-spawn-ide-worker", {
            detail: { title: String(p.title || "IDE Worker"), prompt: String(p.text) },
          })
        );
        return;
      }

      if (data.type === "applied-code") {
        const stEl = domEl("codeIdeBridgeStatus");
        if (stEl) {
          stEl.textContent = p.ok ? `Applied to ${p.path}` : p.error || "Apply failed";
        }
        return;
      }

      if (data.type === "test-result") {
        const stEl = domEl("codeIdeBridgeStatus");
        if (stEl) {
          stEl.textContent = p.ok
            ? `Tests passed (${p.passed ?? 0})`
            : `Tests failed (${p.failed ?? 1})`;
        }
      }
    });
  }
}

export function applyCodingEngineVisibility(engine: string): void {
  const mode = engine === "worktree" ? "worktree" : "ide";
  appState.codingEngineMode = mode;
  domEl("codeIdeEmbedWrap")?.classList.toggle("hidden", mode !== "ide");
  domEl("codingWorktreeBody")?.classList.toggle("hidden", mode !== "worktree");
  domEl("codingEngineIdeBtn")?.classList.toggle("active", mode === "ide");
  domEl("codingEngineIdeBtn")?.setAttribute("aria-selected", String(mode === "ide"));
  domEl("codingEngineWorktreeBtn")?.classList.toggle("active", mode === "worktree");
  domEl("codingEngineWorktreeBtn")?.setAttribute("aria-selected", String(mode === "worktree"));
}

export function setCodingEngineMode(mode: "ide" | "worktree"): void {
  applyCodingEngineVisibility(mode);
  if (mode === "ide") {
    ensureEmbeddedCodeIdeMounted();
  } else if (!codingSessionsBootstrapped) {
    codingSessionsBootstrapped = true;
    void syncCodingWorkbench({ quiet: true });
  }
}

export function ensureEmbeddedCodeIdeMounted(): HTMLIFrameElement | null {
  const frame = domEl("embeddedCodeIdeFrame") as HTMLIFrameElement | null;
  if (!frame) return null;
  if (!frame.getAttribute("src")) {
    frame.setAttribute("src", "./code/?embed=1");
  }
  return frame;
}

export function postToEmbeddedCodeIde(type: string, payload: Record<string, any> = {}): void {
  const frame = domEl("embeddedCodeIdeFrame") as HTMLIFrameElement | null;
  if (!frame?.contentWindow) return;
  try {
    frame.contentWindow.postMessage(
      { source: "aikb-parent-workspace", type, payload },
      window.location.origin
    );
  } catch (_err) { logSwallowed('tutor-coding:L3153', _err); }
}

export function buildEmbeddedIdePromptContext(): string {
  const st = appState.embeddedIdeStatus;
  if (!st || !st.repoName) return "";
  const parts = [
    `[Connected Browser IDE Workspace: ${st.repoName} · ${st.fileCount || 0} files · ${st.diffChangedCount || 0} changed · ${st.problemsCount || 0} problem(s)]`,
  ];
  if (st.activeFile) {
    parts.push(`Active file (${st.activeFile}):\n\`\`\`${st.activeLang || "text"}\n${String(st.activeSnippet || "").slice(0, 6000)}\n\`\`\``);
  }
  if (st.diffPatch) {
    parts.push(`Working diff:\n\`\`\`diff\n${String(st.diffPatch).slice(0, 3000)}\n\`\`\``);
  }
  return parts.join("\n\n");
}
