import {
  DATA,
  appState,
  getActiveDomainPack,
  safeSet,
} from "../core/state.js";
import { copyText, domEl, resolveSiteUrl, sanitizeSafeUrl, setBannerNotice } from "../core/helpers.js";
import {
  MAKE_DELIVERABLE_CATEGORIES,
  MAKE_FORMAT_STARTERS,
  MAKE_REFINE_PRESETS,
  addDeliverableComment,
  buildCommentGroundedRefinePrompt,
  buildDocxBytes,
  buildMakeCreationPrompt,
  buildMakeDeliverablesCatalog,
  buildMakeRefinementPrompt,
  buildPptxBytes,
  buildPrintableDeliverableHtml,
  buildXlsxBytes,
  computeDeliverableLineDiff,
  deleteDeliverableComment,
  evaluateSheetFormulas,
  extractDeliverableBlocks,
  extractMarkdownTableToCsv,
  filterMakeDeliverables,
  normalizeMakeAttachment,
  parseDashboardData,
  parseSheetData,
  parseSlideDeck,
  sheetToCsv,
  toggleResolveDeliverableComment,
} from "../../research/studio/make-studio.js";
import {
  getArtifactDownloadInfo,
  makeThreadUid,
  parseArtifactsFromResponse,
  renderMarkdownSafe,
} from "../../research/studio/project-core.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import {
  getPackRoutineTemplates,
  normalizeRoutineRecord,
  parseNaturalLanguageSchedule,
} from "../../research/workspace/duet-core.js";
import { loadBrowserKeyPool } from "./keys.js";
import { switchMode } from "./navigation.js";
import { openBrowserTakeoverModal } from "./takeover-nodes.js";
import { callBrowserGeminiGenerate } from "./tutor-chat.js";
import { isSseContentType } from "./tutor-chat/sse-error.js";
import { mountSandboxedSrcdocIframe, renderArtifactQuizRunner, renderSandboxArtifactRunner } from "./tutor-coding.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getAllWorkspaceArtifacts,
  getArtifactState,
  getUnifiedEdgeEndpoints,
  loadCustomArtifacts,
  loadProjectThreads,
  saveCustomArtifacts,
  saveProjectThreads,
  setArtifactState,
} from "./tutor-storage.js";

let makeFilterCategory = "all";
let makeSearchQuery = "";
let makeAttachments: any[] = [];
let editingRoutineId = "";
let makeShareToken = "";
let makeAbortController: AbortController | null = null;

function setMakeNotice(msg: string, tone = "info"): void {
  setBannerNotice("makeGlobalNotice", msg, tone);
}

function getAllDeliverablesCatalog(): any {
  const rawCatalog = buildMakeDeliverablesCatalog({
    customArtifacts: getAllWorkspaceArtifacts(),
    outboxItems: appState.edgeOutboxItems || [],
  });
  return Array.isArray(rawCatalog) ? rawCatalog : rawCatalog?.items || [];
}

function getSelectedDeliverable(items: any[]): any | null {
  if (!items.length) return null;
  const found = items.find(it => it.id === appState.makeSelectedArtifactId);
  if (found) return found;
  appState.makeSelectedArtifactId = items[0].id;
  return items[0];
}

function downloadBinaryFile(filename: string, bytes: Uint8Array, mime: string): void {
  const blob = new Blob([bytes as any], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderDeliverableComments(item: any): void {
  const panel = domEl("makeCommentsPanel");
  const btn = domEl("makeViewerCommentsBtn");
  const anchorSel = domEl("makeCommentAnchorSelect") as HTMLSelectElement | null;
  const listEl = domEl("makeCommentsList");
  const refineBtn = domEl("makeCommentRefineBtn");
  if (!item) {
    btn?.classList.add("hidden");
    btn?.setAttribute("aria-expanded", "false");
    panel?.classList.add("hidden");
    return;
  }
  const st = getArtifactState(item.id) || {};
  const comments: any[] = Array.isArray(st.comments) ? st.comments : [];
  const openCount = comments.filter(c => !c.resolved).length;
  if (btn) {
    btn.classList.remove("hidden");
    btn.textContent = `Comments (${openCount}/${comments.length})`;
    btn.setAttribute("aria-expanded", String(Boolean(panel && !panel.classList.contains("hidden"))));
  }
  if (refineBtn) refineBtn.classList.toggle("hidden", openCount === 0);

  if (anchorSel) {
    const blocks = extractDeliverableBlocks(item);
    const opts = Array.isArray(blocks) && blocks.length ? blocks : [{ id: "all", label: "Entire Deliverable" }];
    anchorSel.innerHTML = opts
      .map((b: any) => `<option value="${escapeHtml(b.id || b.label)}">${escapeHtml(b.label || b.id)}</option>`)
      .join("");
  }

  if (listEl) {
    listEl.innerHTML = comments.length
      ? comments
          .map(
            (c: any) => `
              <div class="card" style="padding:8px 10px;">
                <div class="row">
                  <div>
                    <span class="meta-tag">${escapeHtml(c.anchorLabel || c.anchorId || "General")}</span>
                    <span class="${c.resolved ? "meta" : ""}" style="margin-left:6px;${c.resolved ? "text-decoration:line-through;" : ""}">${escapeHtml(c.text || "")}</span>
                  </div>
                  <div class="btns">
                    <button type="button" class="batch-btn" data-comment-resolve="${escapeHtml(c.id)}">${c.resolved ? "Reopen" : "Resolve"}</button>
                    <button type="button" class="rec-btn" data-comment-del="${escapeHtml(c.id)}">×</button>
                  </div>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No review comments yet.</div>`;

    listEl.querySelectorAll("button[data-comment-resolve]").forEach((b: any) => {
      b.addEventListener("click", () => {
        const next = toggleResolveDeliverableComment(comments, b.dataset.commentResolve);
        setArtifactState(item.id, { comments: next });
        renderDeliverableComments(item);
      });
    });
    listEl.querySelectorAll("button[data-comment-del]").forEach((b: any) => {
      b.addEventListener("click", () => {
        const next = deleteDeliverableComment(comments, b.dataset.commentDel);
        setArtifactState(item.id, { comments: next });
        renderDeliverableComments(item);
      });
    });
  }
}

function renderMakeViewer(items: any[]): void {
  const item = getSelectedDeliverable(items);
  const titleEl = domEl("makeViewerTitle");
  const metaEl = domEl("makeViewerMeta");
  const body = domEl("makeViewerBody");
  const refineBar = domEl("makeRefineBar");
  const docxBtn = domEl("makeViewerDocxBtn");
  const pptxBtn = domEl("makeViewerPptxBtn");
  const xlsxBtn = domEl("makeViewerXlsxBtn");
  const csvBtn = domEl("makeViewerCsvBtn");
  const removeBtn = domEl("makeViewerRemoveBtn");
  const compareWrap = domEl("makeViewerCompareWrap");
  const diffLabel = domEl("makeDiffSummaryLabel");

  if (!body) return;

  const modeBtns: Array<[string, string]> = [
    ["makeModePreviewBtn", "preview"],
    ["makeModeSourceBtn", "source"],
    ["makeModeDiffBtn", "diff"],
    ["makeModeRunnerBtn", "runner"],
  ];
  for (const [bid, m] of modeBtns) {
    const b = domEl(bid);
    if (b) {
      b.classList.toggle("active", appState.makeArtifactMode === m);
      b.setAttribute("aria-selected", String(appState.makeArtifactMode === m));
    }
  }

  if (!item) {
    if (titleEl) titleEl.textContent = "Select or create a deliverable";
    if (metaEl) metaEl.textContent = "";
    body.innerHTML = `<div class="meta">Choose a format starter above or select any item from the Deliverables Library.</div>`;
    refineBar?.classList.add("hidden");
    renderDeliverableComments(null);
    return;
  }

  if (titleEl) titleEl.textContent = item.title || item.id;
  if (metaEl) {
    metaEl.textContent = [
      String(item.type || "markdown").toUpperCase(),
      `v${item.version || 1}`,
      item.origin || "workspace",
      item.createdAt || "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  refineBar?.classList.remove("hidden");
  removeBtn?.classList.toggle("hidden", !item.isCustom);
  const t = String(item.type || "markdown").toLowerCase();
  docxBtn?.classList.toggle("hidden", t !== "markdown" && t !== "table");
  pptxBtn?.classList.toggle("hidden", t !== "slides");
  xlsxBtn?.classList.toggle("hidden", t !== "sheet" && t !== "table");
  csvBtn?.classList.toggle("hidden", t !== "sheet" && t !== "table");
  compareWrap?.classList.toggle("hidden", appState.makeArtifactMode !== "diff");

  if (appState.makeArtifactMode === "source") {
    body.innerHTML = `<pre class="artifact-source-pre"><code>${escapeHtml(item.content || "")}</code></pre>`;
  } else if (appState.makeArtifactMode === "diff") {
    const prev = items.find(x => x.id !== item.id && x.artifactKey === item.artifactKey);
    const diff = computeDeliverableLineDiff(prev?.content || "", item.content || "");
    if (diffLabel) diffLabel.textContent = prev ? `vs v${prev.version || 1}` : "Initial version";
    body.innerHTML = `<div class="make-diff-view">${(Array.isArray(diff) ? diff : [])
      .slice(0, 300)
      .map(
        (line: any) =>
          `<div class="make-diff-line ${escapeHtml(line.kind || "ctx")}">${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "} ${escapeHtml(line.text || "")}</div>`
      )
      .join("")}</div>`;
  } else if (appState.makeArtifactMode === "runner") {
    if (t === "quiz") {
      renderArtifactQuizRunner(body, item);
    } else {
      renderSandboxArtifactRunner(body, item);
    }
  } else {
    if (t === "html" || t === "svg") {
      mountSandboxedSrcdocIframe(body, String(item.content || ""), {
        title: item.title || "Make Studio Deliverable",
        className: "artifact-sandbox-frame",
      });
    } else if (t === "quiz") {
      renderArtifactQuizRunner(body, item);
    } else if (t === "slides") {
      const deck = parseSlideDeck(item.content || "", item.title);
      body.innerHTML = (deck.slides || [])
        .map(
          (sl: any, idx: number) => `
            <div class="card" style="margin-bottom:10px;">
              <div class="meta-tag accent">Slide ${idx + 1}</div>
              <div class="title" style="margin-top:6px;">${escapeHtml(sl.title || "")}</div>
              ${sl.subtitle ? `<div class="meta">${escapeHtml(sl.subtitle)}</div>` : ""}
              <ul style="margin:8px 0 0 18px;">${(sl.bullets || []).map((b: string) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
              ${sl.callout ? `<div class="coach-box" style="margin-top:8px;">${escapeHtml(sl.callout)}</div>` : ""}
            </div>
          `
        )
        .join("");
    } else if (t === "sheet") {
      const sheet = evaluateSheetFormulas(parseSheetData(item.content || "", item.title));
      const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
      body.innerHTML = `
        <div style="overflow-x:auto;">
          <table>
            ${rows
              .map(
                (r: any[], rIdx: number) =>
                  `<tr>${(r || [])
                    .map(cell => {
                      const val = typeof cell === "object" && cell !== null ? cell.display ?? cell.value ?? "" : cell ?? "";
                      return rIdx === 0 ? `<th>${escapeHtml(val)}</th>` : `<td>${escapeHtml(val)}</td>`;
                    })
                    .join("")}</tr>`
              )
              .join("")}
          </table>
        </div>
      `;
    } else if (t === "dashboard") {
      const dash = parseDashboardData(item.content || "", item.title);
      const kpis = Array.isArray(dash?.kpis) ? dash.kpis : [];
      body.innerHTML = `
        <div class="stats-grid" style="margin-bottom:12px;">
          ${kpis
            .map(
              (k: any) =>
                `<div class="stat-card"><div class="stat-label">${escapeHtml(k.label || "")}</div><div class="stat-num tabular">${escapeHtml(k.value ?? "")}</div></div>`
            )
            .join("")}
        </div>
        <pre class="artifact-source-pre">${escapeHtml(item.content || "")}</pre>
      `;
    } else {
      body.innerHTML = `<div class="tutor-msg-body">${renderMarkdownSafe(item.content || "", [], [])}</div>`;
    }
  }

  renderDeliverableComments(item);
}

function renderMakeCatalogAndViewer(): void {
  const catalog = getAllDeliverablesCatalog();
  const filtered = filterMakeDeliverables(catalog, {
    category: makeFilterCategory,
    query: makeSearchQuery,
  });
  const countEl = domEl("makeCatalogCountLabel");
  const listEl = domEl("makeDeliverablesList");
  if (countEl) countEl.textContent = `${filtered.length} item${filtered.length === 1 ? "" : "s"}`;

  if (listEl) {
    listEl.innerHTML = filtered.length
      ? filtered
          .map(
            (it: any) => `
              <button type="button" class="deck-item ${it.id === appState.makeSelectedArtifactId ? "active" : ""}" data-make-item="${escapeHtml(it.id)}" style="width:100%;text-align:left;">
                <div class="deck-item-title">${escapeHtml(it.title || it.id)}</div>
                <div class="meta">${escapeHtml(String(it.type || "markdown").toUpperCase())} · v${it.version || 1} · ${escapeHtml(it.sourceLabel || it.origin || "local")}</div>
              </button>
            `
          )
          .join("")
      : `<div class="meta">No deliverables match your filter yet. Create one above!</div>`;

    listEl.querySelectorAll("button[data-make-item]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.makeSelectedArtifactId = btn.dataset.makeItem || "";
        renderMakeCatalogAndViewer();
      });
    });
  }

  renderMakeViewer(filtered.length ? filtered : catalog);
}

async function runMakePrompt(promptObj: { prompt: string; title?: string; format?: string }): Promise<void> {
  const keys = loadBrowserKeyPool();
  const serverOk = Boolean(appState.serverProjectHealth?.serverAiAvailable);
  const stopBtn = domEl("makeCreateStopBtn");
  const submitBtn = domEl("makeCreateSubmitBtn") as HTMLButtonElement | null;
  const statusBar = domEl("makeRunStatusBar");
  setMakeNotice("");
  if (statusBar) {
    statusBar.classList.remove("hidden");
    statusBar.textContent = "Generating deliverable in Make Studio...";
  }
  stopBtn?.classList.remove("hidden");
  if (submitBtn) submitBtn.disabled = true;
  makeAbortController = new AbortController();

  try {
    let responseText = "";
    let usedServer = false;
    if (serverOk) {
      const enableTools = (domEl("makeCreateToolsCheck") as HTMLInputElement | null)?.checked !== false;
      const background = Boolean((domEl("makeCreateBgCheck") as HTMLInputElement | null)?.checked);
      const resp = await fetch(resolveSiteUrl("api/project/chat"), {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        signal: makeAbortController.signal,
        body: JSON.stringify({
          role: "coordinator",
          prompt: promptObj.prompt,
          topicScope: (domEl("makeCreateScopeSelect") as HTMLSelectElement | null)?.value || "",
          primaryModel: "gemini-helium",
          fallbackModels: [],
          pinPrimaryModel: true,
          allowFallback: false,
          enableTools,
          background,
          isBackground: background,
        }),
      });
      if (resp.ok && resp.body && isSseContentType(resp.headers.get("content-type"))) {
        usedServer = true;
        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const ln of lines) {
            if (!ln.startsWith("data:")) continue;
            try {
              const payload = JSON.parse(ln.slice(5).trim());
              if (payload?.chunk) responseText += payload.chunk;
            } catch {}
          }
        }
      }
    }
    if (!usedServer) {
      if (keys.length) {
        const res = await callBrowserGeminiGenerate({
          keys,
          primaryModel: "gemini-helium",
          contents: [{ role: "user", parts: [{ text: promptObj.prompt }] }],
        });
        responseText = res.text;
      } else {
        setMakeNotice("Add a Gemini API key in Keys tab or enable server AI to generate deliverables with AI.", "err");
        if (statusBar) statusBar.classList.add("hidden");
        return;
      }
    }

    const parsed = parseArtifactsFromResponse(responseText);
    const createdArts = Array.isArray(parsed) && parsed.length
      ? parsed
      : [
          {
            id: makeThreadUid("art"),
            title: promptObj.title || "Generated Deliverable",
            type: promptObj.format && promptObj.format !== "auto" ? promptObj.format : "markdown",
            content: responseText.trim() || "No content generated.",
            version: 1,
            createdAt: new Date().toISOString().slice(0, 10),
            isCustom: true,
          },
        ];

    const custom = loadCustomArtifacts();
    const withMeta = createdArts.map((a: any) => ({
      ...a,
      id: a.id || makeThreadUid("art"),
      createdAt: a.createdAt || new Date().toISOString().slice(0, 10),
      isCustom: true,
    }));
    saveCustomArtifacts([...withMeta, ...custom]);
    appState.makeSelectedArtifactId = withMeta[0].id;
    appState.makeArtifactMode = "preview";
    if (statusBar) statusBar.textContent = `Ready: ${withMeta[0].title}`;
    renderMakeCatalogAndViewer();
  } catch (err: any) {
    if (err?.name !== "AbortError") {
      setMakeNotice(err?.message || "Deliverable generation failed", "err");
    }
  } finally {
    stopBtn?.classList.add("hidden");
    if (submitBtn) submitBtn.disabled = false;
    makeAbortController = null;
  }
}

export function renderTasksRoutinesList(): void {
  const listEl = domEl("makeRoutinesList");
  const scopeSel = domEl("makeRoutineScopeSelect") as HTMLSelectElement | null;
  if (scopeSel && scopeSel.options.length <= 1) {
    for (const t of DATA.topics || []) {
      const opt = document.createElement("option");
      opt.value = t.topic_key || "";
      opt.textContent = t.title || t.topic_key || "";
      scopeSel.appendChild(opt);
    }
  }
  if (!listEl) return;
  const packRoutines = getPackRoutineTemplates(getActiveDomainPack());
  const routines = Array.isArray(appState.edgeRoutines) && appState.edgeRoutines.length ? appState.edgeRoutines : packRoutines;
  listEl.innerHTML = routines.length
    ? routines
        .map(
          (r: any) => `
            <div class="card">
              <div class="row">
                <div>
                  <strong>${escapeHtml(r.title || r.id)}</strong>
                  <div class="meta">${escapeHtml(r.scheduleKind || "daily")}: ${escapeHtml(r.scheduleValue || "")} · Role: ${escapeHtml(r.targetRole || "coordinator")}</div>
                </div>
                <div class="btns">
                  <button type="button" class="batch-btn" data-routine-run="${escapeHtml(r.id)}">Run Now</button>
                  <button type="button" class="batch-btn" data-routine-edit="${escapeHtml(r.id)}">Edit</button>
                </div>
              </div>
            </div>
          `
        )
        .join("")
    : `<div class="card"><div class="meta">No routines scheduled yet.</div></div>`;

  listEl.querySelectorAll("button[data-routine-edit]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const target = routines.find((x: any) => x.id === btn.dataset.routineEdit);
      if (!target) return;
      editingRoutineId = target.id;
      domEl("makeRoutineEditor")?.classList.remove("hidden");
      (domEl("makeRoutineTitleInput") as HTMLInputElement).value = target.title || "";
      (domEl("makeRoutineKindSelect") as HTMLSelectElement).value = target.scheduleKind || "daily";
      (domEl("makeRoutineValueInput") as HTMLInputElement).value = target.scheduleValue || "07:30";
      (domEl("makeRoutineRoleSelect") as HTMLSelectElement).value = target.targetRole || "coordinator";
      (domEl("makeRoutinePromptInput") as HTMLTextAreaElement).value = target.goalPrompt || "";
      const rawAllowed = Array.isArray(target.allowedConnectors) ? target.allowedConnectors.map((c: any) => String(c || "").toLowerCase()) : [];
      const editorEl = domEl("makeRoutineEditor");
      if (editorEl) editorEl.dataset.preserveDenyAll = rawAllowed.includes("__deny_all__") ? "1" : "";
      const allowed = new Set<string>(rawAllowed.filter((c: string) => c !== "__deny_all__"));
      document.querySelectorAll<HTMLInputElement>('input[name="makeRoutineConnector"]').forEach(chk => {
        chk.checked = allowed.has(String(chk.value || "").toLowerCase());
      });
    });
  });

  listEl.querySelectorAll("button[data-routine-run]").forEach((btn: any) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.routineRun;
      const target = routines.find((x: any) => x.id === id);
      if (!target) return;
      if (appState.edgeWorkspaceUnlocked) {
        const endpoints = getUnifiedEdgeEndpoints();
        await edgeRelayAwareFetch(endpoints.routineRunUrl(id), { method: "POST", headers: edgeAuthHeaders() }).catch(() => null);
      }
      const notice = domEl("tasksRoutineNotice");
      if (notice) {
        notice.textContent = `Queued "${target.title || id}"`;
        notice.classList.remove("hidden");
      }
    });
  });
}

export function initRoutineControls(): void {
  const newBtn = domEl("makeNewRoutineBtn");
  const cancelBtn = domEl("makeRoutineCancelBtn");
  const editor = domEl("makeRoutineEditor");
  if (newBtn && !newBtn.dataset.bound) {
    newBtn.dataset.bound = "1";
    newBtn.addEventListener("click", () => {
      editingRoutineId = "";
      if (editor) editor.dataset.preserveDenyAll = "";
      document.querySelectorAll<HTMLInputElement>('input[name="makeRoutineConnector"]').forEach(chk => {
        chk.checked = false;
      });
      editor?.classList.toggle("hidden");
    });
  }
  if (cancelBtn && !cancelBtn.dataset.bound) {
    cancelBtn.dataset.bound = "1";
    cancelBtn.addEventListener("click", () => {
      editingRoutineId = "";
      if (editor) editor.dataset.preserveDenyAll = "";
      editor?.classList.add("hidden");
    });
  }
  domEl("makeRoutineNlApplyBtn")?.addEventListener("click", () => {
    const raw = String((domEl("makeRoutineNlInput") as HTMLInputElement | null)?.value || "").trim();
    const parsed = parseNaturalLanguageSchedule(raw);
    const status = domEl("makeRoutineNlStatus");
    if (parsed?.ok) {
      (domEl("makeRoutineKindSelect") as HTMLSelectElement).value = parsed.scheduleKind || "daily";
      (domEl("makeRoutineValueInput") as HTMLInputElement).value = parsed.scheduleValue || "07:30";
      if (status) {
        status.textContent = `Parsed: ${parsed.scheduleKind} (${parsed.scheduleValue})`;
        status.classList.remove("hidden");
      }
    } else if (status) {
      status.textContent = parsed?.error || "Could not parse schedule phrase.";
      status.classList.remove("hidden");
    }
  });
  domEl("makeRoutineSaveBtn")?.addEventListener("click", async () => {
    const selectedConnectors = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="makeRoutineConnector"]:checked')
    ).map(chk => String(chk.value || "").trim()).filter(Boolean);
    const allowedConnectors =
      selectedConnectors.length === 0 && editor?.dataset.preserveDenyAll === "1"
        ? ["__deny_all__"]
        : selectedConnectors;
    const rec = normalizeRoutineRecord({
      id: editingRoutineId || makeThreadUid("routine"),
      title: (domEl("makeRoutineTitleInput") as HTMLInputElement | null)?.value || "Scheduled Routine",
      scheduleKind: (domEl("makeRoutineKindSelect") as HTMLSelectElement | null)?.value || "daily",
      scheduleValue: (domEl("makeRoutineValueInput") as HTMLInputElement | null)?.value || "07:30",
      targetRole: (domEl("makeRoutineRoleSelect") as HTMLSelectElement | null)?.value || "coordinator",
      notifyMode: (domEl("makeRoutineNotifySelect") as HTMLSelectElement | null)?.value || "always",
      topicScope: (domEl("makeRoutineScopeSelect") as HTMLSelectElement | null)?.value || "",
      goalPrompt: (domEl("makeRoutinePromptInput") as HTMLTextAreaElement | null)?.value || "",
      allowedConnectors,
    });
    const list = Array.isArray(appState.edgeRoutines) ? [...appState.edgeRoutines] : [];
    const idx = list.findIndex((x: any) => x.id === rec.id);
    if (idx >= 0) list[idx] = rec;
    else list.unshift(rec);
    appState.edgeRoutines = list;
    if (editor) editor.dataset.preserveDenyAll = "";
    editor?.classList.add("hidden");
    renderTasksRoutinesList();
    if (appState.edgeWorkspaceUnlocked) {
      const endpoints = getUnifiedEdgeEndpoints();
      await edgeRelayAwareFetch(endpoints.routinesUrl, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(rec),
      }).catch(() => null);
    }
  });
}

export function initAndRenderMake(): void {
  const startersEl = domEl("makeFormatStarters");
  if (startersEl && !startersEl.dataset.bound) {
    startersEl.dataset.bound = "1";
    startersEl.innerHTML = (MAKE_FORMAT_STARTERS || [])
      .map((s: any) => `<button type="button" class="batch-btn" data-make-starter="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>`)
      .join("");
    startersEl.querySelectorAll("button[data-make-starter]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const s = MAKE_FORMAT_STARTERS.find((x: any) => x.id === btn.dataset.makeStarter);
        if (!s) return;
        (domEl("makeCreateFormatSelect") as HTMLSelectElement).value = s.format || "auto";
        (domEl("makeCreateTitleInput") as HTMLInputElement).value = s.defaultTitle || "";
        (domEl("makeCreatePromptInput") as HTMLTextAreaElement).value = s.promptTemplate || "";
      });
    });
  }

  const refinePresetsEl = domEl("makeRefinePresets");
  if (refinePresetsEl && !refinePresetsEl.dataset.bound) {
    refinePresetsEl.dataset.bound = "1";
    refinePresetsEl.innerHTML = (MAKE_REFINE_PRESETS || [])
      .map((p: any) => `<button type="button" class="batch-btn" data-make-refine="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`)
      .join("");
    refinePresetsEl.querySelectorAll("button[data-make-refine]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const preset = MAKE_REFINE_PRESETS.find((x: any) => x.id === btn.dataset.makeRefine);
        const inp = domEl("makeRefineInput") as HTMLInputElement | null;
        if (preset && inp) inp.value = preset.instruction || "";
      });
    });
  }

  const scopeSel = domEl("makeCreateScopeSelect") as HTMLSelectElement | null;
  if (scopeSel && scopeSel.options.length <= 1) {
    for (const t of DATA.topics || []) {
      const opt = document.createElement("option");
      opt.value = t.topic_key || "";
      opt.textContent = t.title || t.topic_key || "";
      scopeSel.appendChild(opt);
    }
  }

  const filterTabs = domEl("makeFilterTabs");
  if (filterTabs && !filterTabs.dataset.bound) {
    filterTabs.dataset.bound = "1";
    filterTabs.querySelectorAll("button[data-make-filter]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        makeFilterCategory = btn.dataset.makeFilter || "all";
        filterTabs.querySelectorAll("button[data-make-filter]").forEach((x: any) => {
          x.classList.toggle("active", x === btn);
          x.setAttribute("aria-selected", String(x === btn));
        });
        renderMakeCatalogAndViewer();
      });
    });
  }

  const searchInp = domEl("makeSearchInput") as HTMLInputElement | null;
  if (searchInp && !searchInp.dataset.bound) {
    searchInp.dataset.bound = "1";
    searchInp.addEventListener("input", () => {
      makeSearchQuery = searchInp.value || "";
      renderMakeCatalogAndViewer();
    });
  }

  const viewWrap = domEl("view-make");
  if (viewWrap && !viewWrap.dataset.makeBound) {
    viewWrap.dataset.makeBound = "1";
    domEl("makeToggleComposerBtn")?.addEventListener("click", (e: any) => {
      const card = domEl("makeCreateCard");
      if (!card) return;
      const isHidden = card.classList.toggle("hidden");
      e.currentTarget?.setAttribute("aria-expanded", String(!isHidden));
      if (e.currentTarget) {
        e.currentTarget.textContent = isHidden ? "+ New Deliverable" : "Hide Composer";
      }
    });
    domEl("makeGoTasksRoutinesBtn")?.addEventListener("click", () => switchMode("tasks"));
    domEl("makeRefreshBtn")?.addEventListener("click", () => renderMakeCatalogAndViewer());

    const attachInput = domEl("makeAttachInput") as HTMLInputElement | null;
    domEl("makeAttachBtn")?.addEventListener("click", () => attachInput?.click());
    attachInput?.addEventListener("change", async () => {
      const files = Array.from(attachInput.files || []);
      for (const f of files) {
        const text = await f.text().catch(() => "");
        makeAttachments.push(normalizeMakeAttachment(f.name, text));
      }
      const row = domEl("makeAttachmentsRow");
      if (row) {
        row.innerHTML = makeAttachments
          .map(a => `<span class="meta-tag">${escapeHtml(a.name)}</span>`)
          .join("");
      }
    });

    domEl("makeCreateStopBtn")?.addEventListener("click", () => makeAbortController?.abort());
    domEl("makeCreateSubmitBtn")?.addEventListener("click", () => {
      const title = String((domEl("makeCreateTitleInput") as HTMLInputElement | null)?.value || "").trim();
      const format = String((domEl("makeCreateFormatSelect") as HTMLSelectElement | null)?.value || "auto");
      const prompt = String((domEl("makeCreatePromptInput") as HTMLTextAreaElement | null)?.value || "").trim();
      const topicScope = String((domEl("makeCreateScopeSelect") as HTMLSelectElement | null)?.value || "");
      const built = buildMakeCreationPrompt({ prompt, format, title, topicScope, attachments: makeAttachments });
      if (!built?.ok) {
        setMakeNotice(built?.error || "Describe what to create first.", "err");
        return;
      }
      void runMakePrompt({ prompt: built.userText || "", title, format });
    });

    domEl("makeModePreviewBtn")?.addEventListener("click", () => {
      appState.makeArtifactMode = "preview";
      renderMakeCatalogAndViewer();
    });
    domEl("makeModeSourceBtn")?.addEventListener("click", () => {
      appState.makeArtifactMode = "source";
      renderMakeCatalogAndViewer();
    });
    domEl("makeModeDiffBtn")?.addEventListener("click", () => {
      appState.makeArtifactMode = "diff";
      renderMakeCatalogAndViewer();
    });
    domEl("makeModeRunnerBtn")?.addEventListener("click", () => {
      appState.makeArtifactMode = "runner";
      renderMakeCatalogAndViewer();
    });

    domEl("makeViewerCommentsBtn")?.addEventListener("click", (e: any) => {
      const panel = domEl("makeCommentsPanel");
      if (!panel) return;
      const isHidden = panel.classList.toggle("hidden");
      e.currentTarget?.setAttribute("aria-expanded", String(!isHidden));
    });
    domEl("makeCommentAddBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      const inp = domEl("makeCommentInput") as HTMLInputElement | null;
      const sel = domEl("makeCommentAnchorSelect") as HTMLSelectElement | null;
      const text = String(inp?.value || "").trim();
      if (!item || !text) return;
      const prev = getArtifactState(item.id)?.comments || [];
      const next = addDeliverableComment(prev, {
        anchorId: sel?.value || "all",
        anchorLabel: sel?.selectedOptions?.[0]?.textContent || "General",
        text,
      });
      setArtifactState(item.id, { comments: next });
      if (inp) inp.value = "";
      renderDeliverableComments(item);
    });
    domEl("makeCommentRefineBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      const comments = getArtifactState(item.id)?.comments || [];
      const built = buildCommentGroundedRefinePrompt({ deliverable: item, comments });
      if (built?.userText) void runMakePrompt({ prompt: built.userText, title: item.title, format: item.type });
    });
    domEl("makeRefineSubmitBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      const instruction = String((domEl("makeRefineInput") as HTMLInputElement | null)?.value || "").trim();
      if (!item || !instruction) return;
      const built = buildMakeRefinementPrompt({ deliverable: item, instruction });
      if (built?.userText) void runMakePrompt({ prompt: built.userText, title: item.title, format: item.type });
    });

    domEl("makeViewerCopyBtn")?.addEventListener("click", (e: any) => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (item) void copyText(item.content || "", e.currentTarget);
    });
    domEl("makeViewerDownloadBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      const info = getArtifactDownloadInfo(item);
      downloadBinaryFile(
        info?.filename || `${item.title || "deliverable"}.txt`,
        new TextEncoder().encode(item.content || ""),
        info?.mime || "text/plain"
      );
    });
    domEl("makeViewerDocxBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      downloadBinaryFile(`${item.title || "brief"}.docx`, buildDocxBytes(item), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    });
    domEl("makeViewerPptxBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      downloadBinaryFile(`${item.title || "deck"}.pptx`, buildPptxBytes(item), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
    });
    domEl("makeViewerXlsxBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      downloadBinaryFile(`${item.title || "sheet"}.xlsx`, buildXlsxBytes(item), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    });
    domEl("makeViewerCsvBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      const csv = item.type === "sheet"
        ? sheetToCsv(evaluateSheetFormulas(parseSheetData(item.content || "", item.title)))
        : extractMarkdownTableToCsv(item.content || "");
      downloadBinaryFile(`${item.title || "table"}.csv`, new TextEncoder().encode(csv || ""), "text/csv");
    });
    domEl("makeViewerPrintBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      const html = buildPrintableDeliverableHtml(item);
      downloadBinaryFile(`${item.title || "deliverable"}-print.html`, new TextEncoder().encode(html), "text/html");
    });
    domEl("makeViewerShareBtn")?.addEventListener("click", async () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item) return;
      try {
        const endpoints = getUnifiedEdgeEndpoints();
        const resp = await edgeRelayAwareFetch(endpoints.sharesUrl, {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ title: item.title, content: item.content, type: item.type }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.url) {
          makeShareToken = data.token || "";
          const bar = domEl("makeShareResultBar");
          const link = domEl("makeShareResultLink") as HTMLAnchorElement | null;
          const safeUrl = sanitizeSafeUrl(data.url);
          if (bar && link && safeUrl) {
            bar.classList.remove("hidden");
            link.href = safeUrl;
            link.textContent = safeUrl;
          }
        }
      } catch {}
    });
    domEl("makeShareCopyBtn")?.addEventListener("click", (e: any) => {
      const url = (domEl("makeShareResultLink") as HTMLAnchorElement | null)?.href || "";
      if (url) void copyText(url, e.currentTarget);
    });
    domEl("makeShareRevokeBtn")?.addEventListener("click", async () => {
      if (!makeShareToken) return;
      const endpoints = getUnifiedEdgeEndpoints();
      await edgeRelayAwareFetch(endpoints.shareDeleteUrl(makeShareToken), { method: "DELETE", headers: edgeAuthHeaders() }).catch(() => null);
      makeShareToken = "";
      domEl("makeShareResultBar")?.classList.add("hidden");
    });
    domEl("makeViewerRemoveBtn")?.addEventListener("click", () => {
      const item = getSelectedDeliverable(getAllDeliverablesCatalog());
      if (!item?.isCustom) return;
      const remaining = loadCustomArtifacts().filter((a: any) => a.id !== item.id);
      saveCustomArtifacts(remaining);
      appState.makeSelectedArtifactId = "";
      renderMakeCatalogAndViewer();
    });
    domEl("makeVmTakeoverBtn")?.addEventListener("click", () => void openBrowserTakeoverModal());

    // Make deliverable voice controls
    let makeVoiceStream: MediaStream | null = null;
    let makeVoiceMuted = false;
    let makeVoiceActive = false;
    let makeVoiceRecognition: any = null;
    const voiceBtn = domEl("makeVoiceBtn");
    const voiceBar = domEl("makeVoiceBar");
    const voiceStateText = domEl("makeVoiceStateText");
    const voiceMuteBtn = domEl("makeVoiceMuteBtn");
    const voiceApplyBtn = domEl("makeVoiceApplyBtn");
    const voiceStopBtn = domEl("makeVoiceStopBtn");
    const voiceTranscriptEl = domEl("makeVoiceTranscript");

    const syncMakeVoiceUi = (statusText?: string) => {
      voiceBtn?.setAttribute("aria-pressed", String(makeVoiceActive));
      voiceBtn?.setAttribute("aria-expanded", String(makeVoiceActive));
      voiceBar?.classList.toggle("hidden", !makeVoiceActive);
      if (voiceMuteBtn) {
        voiceMuteBtn.setAttribute("aria-pressed", String(makeVoiceMuted));
        voiceMuteBtn.textContent = makeVoiceMuted ? "Unmute" : "Mute";
      }
      if (statusText && voiceStateText) voiceStateText.textContent = statusText;
      const hasTranscript = Boolean(String(appState.makeVoiceLastTranscript || "").trim());
      voiceApplyBtn?.classList.toggle("hidden", !hasTranscript);
    };

    const stopMakeVoice = () => {
      makeVoiceActive = false;
      makeVoiceMuted = false;
      try {
        makeVoiceRecognition?.stop?.();
      } catch (err) {
        void err;
      }
      makeVoiceRecognition = null;
      if (makeVoiceStream) {
        makeVoiceStream.getTracks().forEach(t => {
          try {
            t.stop();
          } catch (err) {
            void err;
          }
        });
        makeVoiceStream = null;
      }
      syncMakeVoiceUi("Voice studio idle");
    };

    voiceBtn?.addEventListener("click", async () => {
      if (makeVoiceActive) {
        stopMakeVoice();
        return;
      }
      makeVoiceActive = true;
      makeVoiceMuted = false;
      appState.makeVoiceLastTranscript = "";
      if (voiceTranscriptEl) {
        voiceTranscriptEl.textContent = "Speak your edits or questions about this deliverable...";
      }
      syncMakeVoiceUi("Requesting microphone...");
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          makeVoiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          syncMakeVoiceUi("Listening for deliverable edits...");
        } else {
          syncMakeVoiceUi("Microphone unavailable in this browser.");
        }
      } catch {
        syncMakeVoiceUi("Microphone blocked — grant access or type below.");
      }
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec && makeVoiceActive) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev: any) => {
            if (makeVoiceMuted) return;
            let text = "";
            for (let i = 0; i < ev.results.length; i++) {
              text += ev.results[i][0]?.transcript || "";
            }
            const clean = text.trim();
            if (clean) {
              appState.makeVoiceLastTranscript = clean;
              if (voiceTranscriptEl) voiceTranscriptEl.textContent = clean;
              voiceApplyBtn?.classList.remove("hidden");
            }
          };
          rec.onerror = (ev: any) => {
            if (ev?.error && ev.error !== "aborted") {
              syncMakeVoiceUi("Voice recognition paused — type edits below.");
            }
          };
          rec.start();
          makeVoiceRecognition = rec;
        } catch (err) {
          void err;
        }
      }
    });

    voiceMuteBtn?.addEventListener("click", () => {
      makeVoiceMuted = !makeVoiceMuted;
      if (makeVoiceStream) {
        makeVoiceStream.getAudioTracks().forEach(t => {
          t.enabled = !makeVoiceMuted;
        });
      }
      syncMakeVoiceUi(makeVoiceMuted ? "Microphone muted" : "Listening for deliverable edits...");
    });

    voiceApplyBtn?.addEventListener("click", () => {
      const inp = domEl("makeRefineInput") as HTMLInputElement | null;
      const text = String(appState.makeVoiceLastTranscript || "").trim();
      if (inp && text) {
        inp.value = text;
        inp.focus();
      }
      stopMakeVoice();
    });

    voiceStopBtn?.addEventListener("click", () => stopMakeVoice());
  }

  renderMakeCatalogAndViewer();
}

void safeSet;
void saveProjectThreads;
