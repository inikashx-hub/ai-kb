import {
  basenamePath,
  buildFileTree,
  buildJsRunnerSrcdoc,
  buildPreviewSrcdoc,
  computeUnifiedDiff,
  computeWorkspaceDiff,
  detectLanguage,
  escapeHtml,
  formatUnifiedPatch,
  grepFiles,
  highlightCodeHtml,
  isValidWorkspacePath,
  matchGlobPattern,
  normalizePath,
  parseTerminalCommand,
  runStaticDiagnostics,
} from "./workspace-core.mjs";
import {
  SLASH_COMMANDS,
  applyExactEdit,
  applyObservationMasking,
  applySymbolEdit,
  buildAgentSystemPrompt,
  buildFixModeContext,
  compactMessagesTypeAware,
  cyclePermissionMode,
  estimateTokens,
  extractMentionedPaths,
  formatEmptyToolOutput,
  formatFileWindow,
  formatTokenCount,
  formatToolCallLabel,
  getPermissionModeMeta,
  isMutatingTool,
  localizeRelevantFiles,
  matchAtFileMentions,
  matchSlashCommands,
  parseAgentToolCalls,
  parseBrowserRunCommand,
  renderMarkdownLite,
  summarizeSearchHits,
  validateProposedEditSyntax,
} from "./agent-core.mjs";
import {
  createWorkspaceFromTemplate,
  exportWorkspaceJson,
  importLocalFilesToMap,
  importPublicGithubRepo,
  loadBrowserWorkspace,
  loadIdePrefs,
  nodeCodingRequest,
  openDirectoryPickerFiles,
  probeNodeCodingBackend,
  saveBrowserWorkspace,
  saveIdePrefs,
  sendAgentTurn,
} from "./storage-adapter.mjs";
import {
  DEFAULT_API_BASE_URLS,
  PROVIDER_LABELS,
  maskConnectorSecret,
  validateRepoConnectorInput,
} from "../web/lib/coding-session-core.mjs";
import { CODE_PACK_MANIFEST } from "../web/lib/packs-core.mjs";

const $ = (id) => document.getElementById(id);

if (typeof document !== "undefined" && document.body) {
  document.body.dataset.packId = CODE_PACK_MANIFEST.id;
  document.body.dataset.packProfile = CODE_PACK_MANIFEST.profile;
  document.body.dataset.packNamespace = CODE_PACK_MANIFEST.memory.namespace;
}

const state = {
  packManifest: CODE_PACK_MANIFEST,
  prefs: loadIdePrefs(),
  mode: "browser", // "browser" | "node"
  layoutMode: "split", // "agent" | "split" | "editor"
  explorerOpen: true,
  permissionMode: "ask", // "plan" | "ask" | "auto"
  workspace: null,
  dirtyPaths: new Set(),
  collapsedDirs: new Set(),
  panelTab: "code", // "code" | "diff" | "preview" | "terminal" | "diagnostics"
  explorerTab: "files",
  transcript: [], // { kind: "user"|"assistant"|"tool"|"error"|"system", ... }
  agentMessages: [], // LLM conversation messages { role, content }
  agentBusy: false,
  agentAbort: null,
  attachedFiles: [],
  suggestMode: null, // null | { kind: "slash"|"file", items, start, end }
  suggestIdx: 0,
  importAbort: null,
  compareCheckpointId: "",
  nodeAvailable: false,
  nodeSessions: [],
  nodeSessionId: "",
  nodeFiles: {},
  nodeFileList: [],
  saveTimer: null,
  findMatches: [],
  findIndex: -1,
  termHistory: [],
  termHistoryIdx: -1,
  diagIssues: [],
  diffResult: { changedCount: 0, totalAdditions: 0, totalDeletions: 0, files: [] },
  lastTestRun: null,
  pendingFixContext: null,
};

function currentFiles() {
  return state.mode === "node" ? state.nodeFiles : state.workspace?.files || {};
}

function allFilePaths() {
  return (state.mode === "node" ? state.nodeFileList : Object.keys(state.workspace?.files || {})).sort((a, b) =>
    a.localeCompare(b)
  );
}

function setStatus(text) {
  const el = $("workspaceStatusText");
  if (el) el.textContent = text;
}

function setAgentMeta(text) {
  const el = $("agentTurnMeta");
  if (el) el.textContent = text;
}

function updateRepoHeaderMeta() {
  const count = allFilePaths().length;
  const label = state.workspace?.name || "Workspace";
  if ($("agentRepoTitle")) $("agentRepoTitle").textContent = label;
  if ($("repoMetaText")) $("repoMetaText").textContent = `${count} file${count === 1 ? "" : "s"}`;
  updateContextMeter();
  postParentStatus();
}

const IS_EMBEDDED = (() => {
  try {
    return new URLSearchParams(window.location.search).get("embed") === "1" && window.parent && window.parent !== window;
  } catch {
    return false;
  }
})();

function buildIdeContextSnapshot() {
  const files = currentFiles();
  const paths = allFilePaths();
  const activeFile = state.workspace?.activeFile || "";
  const activeLang = activeFile ? detectLanguage(activeFile) : "text";
  const activeContent = activeFile && activeFile in files ? String(files[activeFile] || "").slice(0, 12000) : "";
  const diff = state.diffResult || { changedCount: 0, totalAdditions: 0, totalDeletions: 0, files: [] };
  const errs = (state.diagIssues || []).filter((i) => i.severity === "error").length;
  return {
    repoName: state.workspace?.name || "Workspace",
    workspaceId: state.workspace?.id || "",
    fileCount: paths.length,
    samplePaths: paths.slice(0, 40),
    activeFile,
    activeLang,
    activeSnippet: activeContent,
    diffChangedCount: diff.changedCount || 0,
    diffAdditions: diff.totalAdditions || 0,
    diffDeletions: diff.totalDeletions || 0,
    diffPatch: diff.changedCount ? formatUnifiedPatch(diff).slice(0, 6000) : "",
    problemsCount: (state.diagIssues || []).length,
    errorsCount: errs,
  };
}

function postParentMessage(type, payload = {}) {
  if (!IS_EMBEDDED) return;
  try {
    window.parent.postMessage({ source: "aikb-code-ide", type, payload }, window.location.origin);
  } catch {}
}

let statusPostTimer = null;
function postParentStatus() {
  if (!IS_EMBEDDED || !state.workspace) return;
  clearTimeout(statusPostTimer);
  statusPostTimer = setTimeout(() => {
    postParentMessage("workspace-status", buildIdeContextSnapshot());
  }, 120);
}

function updateContextMeter() {
  const el = $("contextTokenMeter");
  if (!el) return;
  let chars = $("agentInput")?.value.length || 0;
  const masked = applyObservationMasking(state.agentMessages);
  for (const m of masked.messages) chars += String(m.content || "").length;
  const files = currentFiles();
  const seen = new Set();
  const active = state.workspace?.activeFile || "";
  if ($("includeActiveFileChk")?.checked && active && active in files) {
    seen.add(active);
    chars += Math.min(12000, String(files[active] || "").length);
  }
  for (const p of state.attachedFiles) {
    if (!seen.has(p) && p in files) {
      seen.add(p);
      chars += Math.min(16000, String(files[p] || "").length);
    }
  }
  const tok = estimateTokens("x".repeat(chars));
  el.textContent = `~${formatTokenCount(tok)} / 128k tok`;
  el.title =
    masked.maskedCount > 0
      ? `${masked.maskedCount} older tool output(s) masked (~${formatTokenCount(estimateTokens("x".repeat(masked.savedChars)))} tok saved)`
      : "";
}

function setLayoutMode(mode) {
  const valid = mode === "agent" || mode === "editor" ? mode : "split";
  state.layoutMode = valid;
  const shell = $("ideShell");
  if (shell) shell.dataset.layout = valid;
  document.querySelectorAll("[data-layout]").forEach((btn) => {
    const act = btn.dataset.layout === valid;
    btn.classList.toggle("active", act);
    btn.setAttribute("aria-pressed", String(act));
  });
  state.prefs = saveIdePrefs({ layoutMode: valid });
}

function toggleExplorer(force) {
  state.explorerOpen = typeof force === "boolean" ? force : !state.explorerOpen;
  $("ideShell")?.classList.toggle("explorer-collapsed", !state.explorerOpen);
  $("toggleExplorerBtn")?.setAttribute("aria-expanded", String(state.explorerOpen));
}

function setPermissionMode(mode) {
  const meta = getPermissionModeMeta(mode);
  state.permissionMode = meta.id;
  const btn = $("permissionModeBtn");
  const label = $("permissionModeLabel");
  if (btn) {
    btn.dataset.mode = meta.id;
    btn.title = `${meta.desc} (Shift+Tab)`;
  }
  if (label) label.textContent = meta.label;
  state.prefs = saveIdePrefs({ permissionMode: meta.id });
}

function setMobilePane(paneName) {
  const shell = $("ideShell");
  if (shell) shell.dataset.mobilePane = paneName;
  document.querySelectorAll(".mobile-tab").forEach((btn) => {
    const active = btn.dataset.mobilePane === paneName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  if (paneName === "editor") switchPanelTab("code");
  if (paneName === "output" && state.panelTab === "code") switchPanelTab("terminal");
}

function appendTerminal(text, tone = "") {
  const out = $("terminalOutput");
  if (!out) return;
  const line = document.createElement("div");
  if (tone) line.className = `term-line-${tone}`;
  line.textContent = String(text ?? "");
  out.appendChild(line);
  out.scrollTop = out.scrollHeight;
}

function openActionDialog({ title, hint = "", defaultValue = "", placeholder = "", confirmLabel = "Confirm", showInput = true, validate = null }) {
  const dlg = $("actionDialog");
  $("actionDialogTitle").textContent = title;
  $("actionDialogHint").textContent = hint;
  const input = $("actionDialogInput");
  const err = $("actionDialogError");
  err.classList.add("hidden");
  err.textContent = "";
  input.classList.toggle("hidden", !showInput);
  input.value = defaultValue;
  input.placeholder = placeholder;
  $("actionDialogConfirmBtn").textContent = confirmLabel;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      dlg.removeEventListener("close", onClose);
      form.removeEventListener("submit", onSubmit);
      cancelBtn.removeEventListener("click", onCancel);
      if (dlg.open) dlg.close();
      resolve(val);
    };
    const form = $("actionDialogForm");
    const cancelBtn = $("actionDialogCancelBtn");
    const onSubmit = (ev) => {
      ev.preventDefault();
      const raw = input.value.trim();
      if (showInput && validate) {
        const msg = validate(raw);
        if (msg) {
          err.textContent = msg;
          err.classList.remove("hidden");
          return;
        }
      }
      finish(showInput ? raw : true);
    };
    const onCancel = () => finish(null);
    const onClose = () => finish(null);
    form.addEventListener("submit", onSubmit);
    cancelBtn.addEventListener("click", onCancel);
    dlg.addEventListener("close", onClose);
    dlg.showModal();
    if (showInput) {
      input.focus();
      input.select();
    } else {
      $("actionDialogConfirmBtn").focus();
    }
  });
}

function scheduleWorkspaceSave() {
  if (state.mode !== "browser" || !state.workspace) return;
  setStatus("Saving...");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    await saveBrowserWorkspace(state.workspace);
    setStatus("Saved locally");
  }, 220);
}

async function flushWorkspaceSave() {
  clearTimeout(state.saveTimer);
  if (state.mode === "browser" && state.workspace) {
    await saveBrowserWorkspace(state.workspace);
    setStatus("Saved locally");
  }
}

function getCompareBaselineFiles() {
  if (!state.workspace) return {};
  if (state.compareCheckpointId) {
    const chk = (state.workspace.checkpoints || []).find((c) => c.id === state.compareCheckpointId);
    if (chk?.files) return chk.files;
  }
  return state.workspace.baselineFiles || {};
}

function refreshInsights() {
  const files = currentFiles();
  state.diagIssues = runStaticDiagnostics(files);
  state.diffResult =
    state.mode === "browser"
      ? computeWorkspaceDiff(getCompareBaselineFiles(), files)
      : state.diffResult;

  const diagEl = $("diagBadgeText");
  if (diagEl) {
    const errs = state.diagIssues.filter((i) => i.severity === "error").length;
    diagEl.textContent = errs > 0 ? `${errs}!` : String(state.diagIssues.length);
  }
  const diffEl = $("diffBadgeText");
  if (diffEl) diffEl.textContent = String(state.diffResult.changedCount);

  if (state.panelTab === "diff") renderDiffPanel();
  if (state.panelTab === "diagnostics") renderDiagnosticsPanel();
  updateRepoHeaderMeta();
}

function renderFileTree() {
  const treeEl = $("fileTree");
  if (!treeEl) return;
  const filter = $("fileFilterInput")?.value.trim() || "";
  const allPaths = allFilePaths();
  const visible = filter ? allPaths.filter((p) => matchGlobPattern(p, `*${filter}*`)) : allPaths;

  if (!visible.length) {
    treeEl.innerHTML = `<p class="cc-muted" style="padding:10px;">${filter ? "No files match filter." : "Workspace is empty."}</p>`;
    return;
  }

  const tree = buildFileTree(visible);
  const active = state.workspace?.activeFile || "";
  const frag = document.createDocumentFragment();

  const walk = (nodes, depth) => {
    for (const node of nodes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tree-row ${node.type === "dir" ? "dir" : ""} ${node.type === "file" && node.path === active ? "active" : ""}`;
      btn.style.paddingLeft = `${10 + depth * 13}px`;
      btn.setAttribute("role", "treeitem");
      btn.title = node.path;

      if (node.type === "dir") {
        const collapsed = state.collapsedDirs.has(node.path) && !filter;
        btn.setAttribute("aria-expanded", String(!collapsed));
        btn.textContent = `${collapsed ? "▸" : "▾"} ${node.name}`;
        btn.addEventListener("click", () => {
          if (state.collapsedDirs.has(node.path)) state.collapsedDirs.delete(node.path);
          else state.collapsedDirs.add(node.path);
          renderFileTree();
        });
        frag.appendChild(btn);
        if (!collapsed) walk(node.children, depth + 1);
      } else {
        const nameSpan = document.createElement("span");
        nameSpan.textContent = node.name;
        btn.appendChild(nameSpan);
        if (state.dirtyPaths.has(node.path)) {
          const mark = document.createElement("span");
          mark.className = "dirty-mark";
          mark.textContent = "•";
          btn.appendChild(mark);
        }
        btn.addEventListener("click", () => {
          void openFile(node.path);
          if (state.layoutMode === "agent") setLayoutMode("split");
          switchPanelTab("code");
          if (window.matchMedia("(max-width: 720px)").matches) setMobilePane("editor");
        });
        frag.appendChild(btn);
      }
    }
  };

  walk(tree, 0);
  treeEl.innerHTML = "";
  treeEl.appendChild(frag);
}

function renderTabs() {
  const bar = $("editorTabs");
  if (!bar || !state.workspace) return;
  bar.innerHTML = "";
  const tabs = state.workspace.openTabs || [];
  const active = state.workspace.activeFile;

  for (const p of tabs) {
    const tab = document.createElement("div");
    tab.className = `editor-tab ${p === active ? "active" : ""}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(p === active));

    const labelBtn = document.createElement("button");
    labelBtn.type = "button";
    labelBtn.style.cssText = "border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:0;";
    labelBtn.textContent = `${basenamePath(p)}${state.dirtyPaths.has(p) ? " *" : ""}`;
    labelBtn.title = p;
    labelBtn.addEventListener("click", () => void openFile(p));

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "tab-close";
    closeBtn.textContent = "×";
    closeBtn.setAttribute("aria-label", `Close ${p}`);
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeTab(p);
    });

    tab.appendChild(labelBtn);
    tab.appendChild(closeBtn);
    bar.appendChild(tab);
  }
}

function updateLineGutterAndHighlight() {
  const ta = $("codeTextarea");
  const gutter = $("lineGutter");
  const inner = $("codeHighlightInner");
  const active = state.workspace?.activeFile || "";
  const text = ta.value;
  const lineCount = text.split("\n").length;
  const nums = [];
  for (let i = 1; i <= lineCount; i++) nums.push(i);
  gutter.textContent = nums.join("\n");
  const lang = detectLanguage(active);
  inner.innerHTML = highlightCodeHtml(text, lang) + "\n";
  $("langStatus").textContent = lang;
  $("activeFileMeta").textContent = `${lineCount}L · ${text.length}B`;
  updateCursorStatus();
}

function updateCursorStatus() {
  const ta = $("codeTextarea");
  const pos = ta.selectionStart || 0;
  const before = ta.value.slice(0, pos);
  const lines = before.split("\n");
  $("cursorStatus").textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1}`;
}

function syncEditorScroll() {
  const ta = $("codeTextarea");
  $("codeHighlight").scrollTop = ta.scrollTop;
  $("codeHighlight").scrollLeft = ta.scrollLeft;
  $("lineGutter").scrollTop = ta.scrollTop;
}

function renderEditor() {
  const active = state.workspace?.activeFile || "";
  const empty = $("editorEmptyState");
  const surface = $("codeSurface");
  const files = currentFiles();
  const hasFile = Boolean(active && Object.prototype.hasOwnProperty.call(files, active));

  empty.classList.toggle("hidden", hasFile);
  surface.classList.toggle("hidden", !hasFile);
  $("activeFilePath").textContent = hasFile ? active : "No file open";
  $("renameFileBtn").disabled = !hasFile || state.mode === "node";
  $("deleteFileBtn").disabled = !hasFile || state.mode === "node";
  $("attachActiveBtn").disabled = !hasFile;
  if ($("sendToThreadBtn")) $("sendToThreadBtn").disabled = !hasFile;
  postParentStatus();

  if (hasFile) {
    const ta = $("codeTextarea");
    if (ta.value !== files[active]) {
      ta.value = files[active];
      ta.scrollTop = 0;
      ta.scrollLeft = 0;
    }
    updateLineGutterAndHighlight();
    syncEditorScroll();
  } else {
    $("activeFileMeta").textContent = "—";
  }

  renderTabs();
  renderFileTree();
  updateContextMeter();
}

async function openFile(rawPath, targetLine = 0) {
  const p = normalizePath(rawPath);
  if (!p) return;

  if (state.mode === "node" && state.nodeSessionId && !Object.prototype.hasOwnProperty.call(state.nodeFiles, p)) {
    try {
      const data = await nodeCodingRequest(
        state.prefs.nodeBackendUrl,
        state.prefs.edgeToken,
        `/api/coding/sessions/${encodeURIComponent(state.nodeSessionId)}/file?path=${encodeURIComponent(p)}`
      );
      state.nodeFiles[p] = String(data?.content ?? "");
    } catch (err) {
      appendTerminal(`Failed to open ${p}: ${err.message}`, "err");
      return;
    }
  }

  if (!Object.prototype.hasOwnProperty.call(currentFiles(), p)) return;
  if (!state.workspace.openTabs.includes(p)) {
    state.workspace.openTabs.push(p);
  }
  state.workspace.activeFile = p;
  renderEditor();
  scheduleWorkspaceSave();

  if (targetLine > 0) {
    switchPanelTab("code");
    const ta = $("codeTextarea");
    const lines = ta.value.split("\n");
    let offset = 0;
    for (let i = 0; i < Math.min(targetLine - 1, lines.length); i++) offset += lines[i].length + 1;
    ta.focus();
    ta.setSelectionRange(offset, offset + (lines[targetLine - 1]?.length || 0));
    ta.scrollTop = Math.max(0, (targetLine - 5) * 20);
    syncEditorScroll();
    updateCursorStatus();
  }
}

function closeTab(p) {
  const tabs = state.workspace.openTabs || [];
  const idx = tabs.indexOf(p);
  if (idx === -1) return;
  tabs.splice(idx, 1);
  if (state.workspace.activeFile === p) {
    state.workspace.activeFile = tabs[Math.max(0, idx - 1)] || "";
  }
  renderEditor();
  scheduleWorkspaceSave();
}

async function saveActiveFile() {
  const p = state.workspace?.activeFile;
  if (!p) return;
  const content = $("codeTextarea").value;
  if (state.mode === "node" && state.nodeSessionId) {
    try {
      setStatus("Writing to worktree...");
      await nodeCodingRequest(
        state.prefs.nodeBackendUrl,
        state.prefs.edgeToken,
        `/api/coding/sessions/${encodeURIComponent(state.nodeSessionId)}/write`,
        { method: "POST", body: JSON.stringify({ path: p, content }) }
      );
      state.nodeFiles[p] = content;
      state.dirtyPaths.delete(p);
      setStatus(`Saved ${p}`);
      await refreshNodeDiff();
    } catch (err) {
      setStatus("Save failed");
      appendTerminal(`Save failed: ${err.message}`, "err");
    }
  } else {
    state.workspace.files[p] = content;
    state.dirtyPaths.delete(p);
    await flushWorkspaceSave();
  }
  renderTabs();
  renderFileTree();
  refreshInsights();
  if (state.panelTab === "preview") renderPreviewPanel();
}

function switchPanelTab(tab) {
  state.panelTab = tab;
  document.querySelectorAll("[data-panel-tab]").forEach((btn) => {
    const act = btn.dataset.panelTab === tab;
    btn.classList.toggle("active", act);
    btn.setAttribute("aria-selected", String(act));
  });
  $("panelCode").classList.toggle("hidden", tab !== "code");
  $("panelDiff").classList.toggle("hidden", tab !== "diff");
  $("panelPreview").classList.toggle("hidden", tab !== "preview");
  $("panelTerminal").classList.toggle("hidden", tab !== "terminal");
  $("panelDiagnostics").classList.toggle("hidden", tab !== "diagnostics");

  if (tab === "preview") renderPreviewPanel();
  if (tab === "diff") {
    renderCheckpointSelect();
    renderDiffPanel();
  }
  if (tab === "diagnostics") renderDiagnosticsPanel();
}

function renderPreviewPanel() {
  const frame = $("previewFrame");
  const files = currentFiles();
  const active = state.workspace?.activeFile || "";
  const entry = active.endsWith(".html")
    ? active
    : "index.html" in files
      ? "index.html"
      : Object.keys(files).find((k) => k.endsWith(".html")) || "index.html";
  $("previewEntryLabel").textContent = entry;
  frame.srcdoc = buildPreviewSrcdoc(files, entry);
}

function renderCheckpointSelect() {
  const sel = $("checkpointSelect");
  if (!sel || !state.workspace) return;
  const list = state.workspace.checkpoints || [];
  sel.innerHTML = `<option value="">Baseline snapshot</option>`;
  for (let i = list.length - 1; i >= 0; i--) {
    const chk = list[i];
    const opt = document.createElement("option");
    opt.value = chk.id;
    opt.textContent = `${chk.message} (${new Date(chk.createdAt).toLocaleTimeString()})`;
    if (chk.id === state.compareCheckpointId) opt.selected = true;
    sel.appendChild(opt);
  }
  $("restoreCheckpointBtn").disabled = !state.compareCheckpointId || state.mode === "node";
}

function renderDiffPanel() {
  const box = $("diffOutput");
  const sum = $("diffSummaryText");
  if (!box) return;
  const diff = state.diffResult;
  if (!diff || !diff.files?.length) {
    sum.textContent = "Clean";
    box.innerHTML = `<p class="cc-muted">Working files match the selected snapshot. Edit a file or ask the agent to make changes.</p>`;
    return;
  }
  sum.textContent = `${diff.changedCount} file(s) · +${diff.totalAdditions} -${diff.totalDeletions}`;
  box.innerHTML = diff.files
    .map(
      (f) => `
      <div class="diff-file-head">
        <span>${escapeHtml(f.path)} · ${escapeHtml(f.status)}</span>
        <span class="tabular">+${f.additions} -${f.deletions}</span>
      </div>
      <table class="diff-table tabular">
        <tbody>
          ${f.lines
            .map((l) => {
              const cls = l.type === "add" ? "diff-add" : l.type === "del" ? "diff-del" : "diff-ctx";
              const sign = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
              return `<tr class="${cls}">
                <td class="diff-ln">${l.oldLine ?? ""}</td>
                <td class="diff-ln">${l.newLine ?? ""}</td>
                <td>${sign}${escapeHtml(l.text)}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`
    )
    .join("");
}

function renderDiagnosticsPanel() {
  const box = $("diagnosticsOutput");
  if (!box) return;
  if (!state.diagIssues.length) {
    box.innerHTML = `<p class="cc-muted">No syntax or hygiene issues detected across ${allFilePaths().length} file(s).</p>`;
    return;
  }
  box.innerHTML = "";
  for (const issue of state.diagIssues) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "diag-row";
    row.innerHTML = `
      <span class="diag-sev-${escapeHtml(issue.severity)}">${escapeHtml(issue.severity)}</span>
      <span>${escapeHtml(issue.path)}:${issue.line}</span>
      <span style="color:var(--muted);flex:1;">${escapeHtml(issue.message)}</span>
    `;
    row.addEventListener("click", () => {
      void openFile(issue.path, issue.line);
      if (state.layoutMode === "agent") setLayoutMode("split");
      if (window.matchMedia("(max-width: 720px)").matches) setMobilePane("editor");
    });
    box.appendChild(row);
  }
}

async function runSandbox(mode = "run", explicitTarget = "") {
  const files = currentFiles();
  const active = state.workspace?.activeFile || "";

  if (mode === "run" && !explicitTarget && active.endsWith(".html")) {
    switchPanelTab("preview");
    if (state.layoutMode === "agent") setLayoutMode("split");
    if (window.matchMedia("(max-width: 720px)").matches) setMobilePane("output");
    return { ok: true, output: `Opened preview for ${active}` };
  }

  switchPanelTab("terminal");
  if (state.layoutMode === "agent") setLayoutMode("split");
  if (window.matchMedia("(max-width: 720px)").matches) setMobilePane("output");

  if (state.mode === "node" && state.nodeSessionId) {
    const cmd = mode === "test" ? "npm test" : `node ${explicitTarget || active}`;
    return await runNodeCommand(cmd);
  }

  let entries = [];
  if (mode === "test") {
    entries = Object.keys(files).filter((p) => /\.test\.(?:m?js|ts)$/i.test(p)).sort();
    if (!entries.length) {
      appendTerminal("No *.test.js files found. Create a file like tests/app.test.js using test() and assert.", "warn");
      return { ok: false, output: "No *.test.js files found." };
    }
    appendTerminal(`$ test (${entries.join(", ")})`, "cmd");
  } else {
    const target = normalizePath(explicitTarget || active);
    if (!target || !(target in files)) {
      appendTerminal("No runnable JS file selected.", "warn");
      return { ok: false, output: "No runnable JS file selected." };
    }
    if (target.endsWith(".html")) {
      switchPanelTab("preview");
      return { ok: true, output: `Opened preview for ${target}` };
    }
    entries = [target];
    appendTerminal(`$ run ${target}`, "cmd");
  }

  return new Promise((resolve) => {
    const logs = [];
    const timer = setTimeout(() => {
      state.lastTestRun = null;
      resolve({ ok: false, output: logs.join("\n") || "Sandbox timed out." });
    }, 8000);
    state.lastTestRun = {
      log: (text) => logs.push(text),
      done: (summary) => {
        clearTimeout(timer);
        state.lastTestRun = null;
        resolve({ ...summary, output: logs.join("\n") });
      },
    };
    $("runnerSandboxFrame").srcdoc = buildJsRunnerSrcdoc(files, entries, mode);
  });
}

async function createCheckpoint(customMsg = "") {
  if (state.mode !== "browser" || !state.workspace) return null;
  let msg = customMsg;
  if (!msg) {
    msg = await openActionDialog({
      title: "Create Checkpoint",
      hint: "Snapshots all current workspace files so you can compare or restore later.",
      placeholder: "e.g. Before agent refactor",
      confirmLabel: "Save checkpoint",
      validate: (v) => (v ? "" : "Enter a short checkpoint message."),
    });
    if (!msg) return null;
  }
  await flushWorkspaceSave();
  const snap = {
    id: `chk-${Date.now()}`,
    message: msg.slice(0, 100),
    createdAt: new Date().toISOString(),
    files: { ...state.workspace.files },
  };
  state.workspace.checkpoints = [...(state.workspace.checkpoints || []).slice(-19), snap];
  state.workspace.baselineFiles = { ...state.workspace.files };
  state.compareCheckpointId = "";
  await flushWorkspaceSave();
  refreshInsights();
  renderCheckpointSelect();
  appendTerminal(`Saved checkpoint: ${snap.message}`, "ok");
  setStatus("Checkpoint saved");
  return snap;
}

async function restorePreviousCheckpoint() {
  if (state.mode !== "browser" || !state.workspace) return "Checkpoint undo is only available in Browser Workspace.";
  const list = state.workspace.checkpoints || [];
  if (!list.length) return "No checkpoints saved yet.";
  const target = list[list.length - 1];
  state.workspace.files = { ...target.files };
  state.workspace.baselineFiles = { ...target.files };
  state.dirtyPaths.clear();
  if (!(state.workspace.activeFile in state.workspace.files)) {
    state.workspace.activeFile = Object.keys(state.workspace.files)[0] || "";
    state.workspace.openTabs = state.workspace.activeFile ? [state.workspace.activeFile] : [];
  }
  await flushWorkspaceSave();
  renderEditor();
  renderCheckpointSelect();
  refreshInsights();
  return `Restored workspace to checkpoint "${target.message}" (${Object.keys(target.files).length} files).`;
}

async function runNodeCommand(rawCmd) {
  if (!state.nodeSessionId) {
    appendTerminal("No Node worktree session active.", "warn");
    return { ok: false, exitCode: 1, output: "No Node worktree session active.", error: "No Node worktree session active." };
  }
  appendTerminal(`$ ${rawCmd}`, "cmd");
  try {
    const res = await nodeCodingRequest(
      state.prefs.nodeBackendUrl,
      state.prefs.edgeToken,
      `/api/coding/sessions/${encodeURIComponent(state.nodeSessionId)}/exec`,
      { method: "POST", body: JSON.stringify({ command: rawCmd }) }
    );
    if (res.stdout) appendTerminal(res.stdout);
    if (res.stderr) appendTerminal(res.stderr, "err");
    const exitCode = Number(res.exitCode ?? 0);
    appendTerminal(`Exit code: ${exitCode}`, exitCode === 0 ? "ok" : "warn");
    await refreshNodeDiff();
    const combined = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
    return {
      ok: exitCode === 0,
      exitCode,
      stdout: res.stdout || "",
      stderr: res.stderr || "",
      output: combined || formatEmptyToolOutput(`run_command(${rawCmd})`, `Exit code: ${exitCode}.`),
    };
  } catch (err) {
    appendTerminal(`Command error: ${err.message}`, "err");
    return { ok: false, exitCode: 1, output: `Command error: ${err.message}`, error: err.message };
  }
}

async function executeTerminalCommand(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) return;
  state.termHistory.push(raw);
  state.termHistoryIdx = state.termHistory.length;

  if (state.mode === "node" && state.nodeSessionId) {
    await runNodeCommand(raw);
    return;
  }

  appendTerminal(`$ ${raw}`, "cmd");
  const tokens = parseTerminalCommand(raw);
  const cmd = (tokens[0] || "").toLowerCase();
  const args = tokens.slice(1);
  const files = state.workspace.files;

  if (cmd === "help") {
    appendTerminal(
      [
        "Commands: ls, cat <file>, touch <file>, rm <file>, mv <old> <new>,",
        "grep <pattern>, status, diff, commit <msg>, log, run [file], test, export, clear",
      ].join("\n"),
      "dim"
    );
    return;
  }
  if (cmd === "clear") {
    $("terminalOutput").innerHTML = "";
    return;
  }
  if (cmd === "ls") {
    const list = Object.keys(files).sort();
    appendTerminal(list.length ? list.join("\n") : "(empty)");
    return;
  }
  if (cmd === "cat") {
    const p = normalizePath(args[0]);
    if (!(p in files)) appendTerminal(`cat: ${args[0] || ""}: No such file`, "err");
    else appendTerminal(files[p]);
    return;
  }
  if (cmd === "touch") {
    const p = normalizePath(args[0]);
    if (!isValidWorkspacePath(p)) appendTerminal("touch: invalid path", "err");
    else {
      if (!(p in files)) files[p] = "";
      await flushWorkspaceSave();
      await openFile(p);
      refreshInsights();
      appendTerminal(`Created ${p}`, "ok");
    }
    return;
  }
  if (cmd === "rm") {
    const p = normalizePath(args[0]);
    if (!(p in files)) appendTerminal(`rm: ${args[0] || ""}: No such file`, "err");
    else {
      delete files[p];
      state.workspace.openTabs = state.workspace.openTabs.filter((t) => t !== p);
      if (state.workspace.activeFile === p) state.workspace.activeFile = state.workspace.openTabs[0] || "";
      await flushWorkspaceSave();
      renderEditor();
      refreshInsights();
      appendTerminal(`Deleted ${p}`, "ok");
    }
    return;
  }
  if (cmd === "mv") {
    const from = normalizePath(args[0]);
    const to = normalizePath(args[1]);
    if (!(from in files) || !isValidWorkspacePath(to)) {
      appendTerminal("Usage: mv <existing-path> <new-path>", "err");
    } else {
      files[to] = files[from];
      delete files[from];
      state.workspace.openTabs = state.workspace.openTabs.map((t) => (t === from ? to : t));
      if (state.workspace.activeFile === from) state.workspace.activeFile = to;
      await flushWorkspaceSave();
      renderEditor();
      refreshInsights();
      appendTerminal(`Moved ${from} -> ${to}`, "ok");
    }
    return;
  }
  if (cmd === "grep") {
    const hits = grepFiles(files, args.join(" "));
    if (!hits.length) appendTerminal("No matches.", "dim");
    else appendTerminal(hits.slice(0, 30).map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n"));
    return;
  }
  if (cmd === "status") {
    refreshInsights();
    appendTerminal(`${state.diffResult.changedCount} changed · +${state.diffResult.totalAdditions} -${state.diffResult.totalDeletions} · ${state.diagIssues.length} problem(s)`);
    return;
  }
  if (cmd === "diff") {
    refreshInsights();
    switchPanelTab("diff");
    appendTerminal(`${state.diffResult.changedCount} changed file(s). Opened Diff view.`, "dim");
    return;
  }
  if (cmd === "commit") {
    await createCheckpoint(args.join(" ").trim() || `Snapshot ${new Date().toLocaleTimeString()}`);
    return;
  }
  if (cmd === "log") {
    const list = (state.workspace.checkpoints || []).slice().reverse();
    appendTerminal(list.map((c) => `${c.id}  ${new Date(c.createdAt).toLocaleString()}  ${c.message}`).join("\n"));
    return;
  }
  if (cmd === "run") {
    await runSandbox("run", args[0] || "");
    return;
  }
  if (cmd === "test") {
    await runSandbox("test");
    return;
  }
  if (cmd === "export") {
    await exportWorkspaceJson(state.workspace);
    appendTerminal("Downloaded workspace JSON export.", "ok");
    return;
  }
  appendTerminal(`Unknown command '${cmd}'. Type 'help' for available commands.`, "warn");
}

function renderGrepResults(query) {
  const box = $("grepResults");
  const hits = grepFiles(currentFiles(), query);
  if (!query.trim()) {
    box.innerHTML = `<p class="cc-muted">Search across every imported file in this workspace.</p>`;
    return;
  }
  if (!hits.length) {
    box.innerHTML = `<p class="cc-muted">No matches found for "${escapeHtml(query)}".</p>`;
    return;
  }
  box.innerHTML = "";
  for (const h of hits) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "grep-hit";
    btn.innerHTML = `
      <div class="grep-hit-meta tabular">${escapeHtml(h.path)}:${h.line}</div>
      <div class="grep-hit-text">${escapeHtml(h.text)}</div>
    `;
    btn.addEventListener("click", () => {
      void openFile(h.path, h.line);
      if (state.layoutMode === "agent") setLayoutMode("split");
      if (window.matchMedia("(max-width: 720px)").matches) setMobilePane("editor");
    });
    box.appendChild(btn);
  }
}

/* ===========================
   Claude Code Agent Transcript & Loop
   =========================== */

function addTranscriptItem(item) {
  state.transcript.push(item);
  renderTranscript();
  return item;
}

function renderAttachedChips() {
  const row = $("attachedFilesRow");
  if (!row) return;
  if (!state.attachedFiles.length) {
    row.classList.add("hidden");
    row.innerHTML = "";
    updateContextMeter();
    return;
  }
  row.classList.remove("hidden");
  row.innerHTML = "";
  for (const p of state.attachedFiles) {
    const chip = document.createElement("span");
    chip.className = "cc-attach-chip";
    chip.innerHTML = `<span>@${escapeHtml(p)}</span>`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.setAttribute("aria-label", `Remove ${p}`);
    rm.addEventListener("click", () => {
      state.attachedFiles = state.attachedFiles.filter((x) => x !== p);
      renderAttachedChips();
    });
    chip.appendChild(rm);
    row.appendChild(chip);
  }
  updateContextMeter();
}

function attachFileToAgent(p) {
  const norm = normalizePath(p);
  if (!norm || !(norm in currentFiles())) return;
  if (!state.attachedFiles.includes(norm)) {
    state.attachedFiles.push(norm);
    renderAttachedChips();
  }
  $("agentInput")?.focus();
}

function renderTranscript() {
  const box = $("agentTranscript");
  if (!box) return;
  box.innerHTML = "";

  if (!state.transcript.length) {
    const welcome = document.createElement("div");
    welcome.className = "cc-welcome";
    const fileCount = allFilePaths().length;
    welcome.innerHTML = `
      <p class="cc-welcome-title">&gt;_ AI KB Code · ${escapeHtml(state.workspace?.name || "Workspace")}</p>
      <p class="cc-welcome-sub">${fileCount} file${fileCount === 1 ? "" : "s"} loaded in local browser workspace. Use <strong>/</strong> for instant commands, <strong>@</strong> to reference files, and <strong>Shift+Tab</strong> to cycle Plan / Ask / Auto permission modes.</p>
    `;
    const hints = document.createElement("div");
    hints.className = "cc-welcome-hints";
    const starters = [
      { label: "/import owner/repo", run: () => openImportRepoDialog() },
      { label: "/test", run: () => void submitAgentPrompt("/test") },
      { label: "/check", run: () => void submitAgentPrompt("/check") },
      { label: "/diff", run: () => void submitAgentPrompt("/diff") },
      { label: "Explain architecture", run: () => { $("agentInput").value = "Explain the structure and key entrypoints of this repository."; $("agentInput").focus(); updateContextMeter(); } },
    ];
    for (const s of starters) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cc-hint-btn";
      btn.textContent = s.label;
      btn.addEventListener("click", s.run);
      hints.appendChild(btn);
    }
    welcome.appendChild(hints);
    box.appendChild(welcome);
    return;
  }

  for (const item of state.transcript) {
    if (item.kind === "user") {
      const el = document.createElement("div");
      el.className = "cc-msg-user";
      el.innerHTML = `<span class="cc-caret">❯</span><div>${escapeHtml(item.text)}</div>`;
      box.appendChild(el);
      continue;
    }

    if (item.kind === "assistant" || item.kind === "system" || item.kind === "error") {
      const el = document.createElement("div");
      el.className = `cc-msg-assistant ${item.kind === "error" ? "cc-msg-error" : item.kind === "system" ? "cc-msg-system" : ""}`;
      el.innerHTML = renderMarkdownLite(item.text);
      box.appendChild(el);
      continue;
    }

    if (item.kind === "tool") {
      const card = document.createElement("div");
      card.className = `cc-tool-card ${item.status === "ok" ? "status-ok" : item.status === "err" ? "status-err" : ""}`;
      const head = document.createElement("div");
      head.className = "cc-tool-head";
      head.innerHTML = `
        <span class="cc-tool-title"><span class="cc-tool-dot">●</span><span>${escapeHtml(item.label)}</span></span>
        <span class="cc-tool-status">${escapeHtml(item.statusText || item.status || "")}</span>
      `;
      card.appendChild(head);

      if (item.diffLines && item.diffLines.length) {
        const diffEl = document.createElement("div");
        diffEl.className = "cc-inline-diff";
        diffEl.innerHTML = item.diffLines
          .slice(0, 120)
          .map((l) => {
            const sign = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
            return `<div class="cc-inline-diff-line ${l.type}">${sign}${escapeHtml(l.text)}</div>`;
          })
          .join("");
        card.appendChild(diffEl);
      } else if (item.output) {
        const body = document.createElement("div");
        body.className = "cc-tool-body";
        body.textContent = item.output;
        card.appendChild(body);
      }

      if (item.pendingApproval && item.onAccept && item.onReject) {
        const actions = document.createElement("div");
        actions.className = "cc-tool-actions";
        const acceptBtn = document.createElement("button");
        acceptBtn.type = "button";
        acceptBtn.className = "cc-btn cc-btn-accent";
        acceptBtn.textContent = "Accept Edit";
        acceptBtn.addEventListener("click", async () => {
          await item.onAccept();
          item.pendingApproval = false;
          item.status = "ok";
          item.statusText = "Applied";
          renderTranscript();
        });
        const rejectBtn = document.createElement("button");
        rejectBtn.type = "button";
        rejectBtn.className = "cc-btn cc-btn-ghost";
        rejectBtn.textContent = "Reject";
        rejectBtn.addEventListener("click", () => {
          item.onReject();
          item.pendingApproval = false;
          item.status = "err";
          item.statusText = "Rejected";
          renderTranscript();
        });
        actions.appendChild(acceptBtn);
        actions.appendChild(rejectBtn);
        card.appendChild(actions);
      }

      box.appendChild(card);
    }
  }

  box.scrollTop = box.scrollHeight;
}

async function applyWorkspaceMutation(path, nextContent, isDelete = false) {
  const norm = normalizePath(path);
  if (!isValidWorkspacePath(norm)) throw new Error(`Invalid path: ${path}`);
  if (state.mode === "node" && state.nodeSessionId) {
    if (isDelete) throw new Error("Delete is disabled in Node worktree quick edit; use Terminal.");
    await nodeCodingRequest(
      state.prefs.nodeBackendUrl,
      state.prefs.edgeToken,
      `/api/coding/sessions/${encodeURIComponent(state.nodeSessionId)}/write`,
      { method: "POST", body: JSON.stringify({ path: norm, content: nextContent }) }
    );
    state.nodeFiles[norm] = nextContent;
    await refreshNodeDiff();
    renderEditor();
    return;
  }

  if (isDelete) {
    delete state.workspace.files[norm];
    state.workspace.openTabs = state.workspace.openTabs.filter((t) => t !== norm);
    if (state.workspace.activeFile === norm) state.workspace.activeFile = state.workspace.openTabs[0] || "";
  } else {
    state.workspace.files[norm] = nextContent;
    if (!state.workspace.openTabs.includes(norm)) state.workspace.openTabs.push(norm);
    state.workspace.activeFile = norm;
  }
  state.dirtyPaths.delete(norm);
  await flushWorkspaceSave();
  renderEditor();
  refreshInsights();
}

async function executeAgentToolCall(call) {
  const tool = call.tool;
  const args = call.args || {};
  const label = formatToolCallLabel(call);
  const files = currentFiles();

  if (tool === "list_files") {
    const glob = String(args.glob || "*");
    const matches = allFilePaths().filter((p) => matchGlobPattern(p, glob));
    const out = matches.slice(0, 120).join("\n") + (matches.length > 120 ? `\n... (+${matches.length - 120} more)` : "");
    addTranscriptItem({ kind: "tool", label, status: "ok", statusText: `${matches.length} files`, output: out || "(none)" });
    if (!matches.length) {
      return formatEmptyToolOutput(`list_files(${glob})`, "No files matched that pattern.");
    }
    return `list_files(${glob}) -> ${matches.length} files:\n${matches.slice(0, 200).join("\n")}`;
  }

  if (tool === "read_file") {
    const p = normalizePath(args.path || "");
    if (!(p in files)) {
      addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Not found", output: `File not found: ${args.path || ""}` });
      return `read_file error: "${args.path || ""}" does not exist.`;
    }
    const win = formatFileWindow(String(files[p] ?? ""), {
      startLine: args.start_line ?? args.startLine,
      endLine: args.end_line ?? args.endLine,
    });
    const uiPreview = win.formatted.slice(0, 1600) + (win.formatted.length > 1600 ? "\n..." : "");
    addTranscriptItem({ kind: "tool", label, status: "ok", statusText: win.summary, output: uiPreview });
    return `read_file(${p}):\n${win.formatted}`;
  }

  if (tool === "search_files") {
    const q = String(args.query || "");
    const hits = grepFiles(files, q);
    const summarized = summarizeSearchHits(hits, { includeSnippets: Boolean(args.include_snippets ?? args.includeSnippets) });
    addTranscriptItem({ kind: "tool", label, status: "ok", statusText: summarized.summary, output: summarized.uiOutput });
    return `search_files("${q}"):\n${summarized.agentOutput}`;
  }

  if (tool === "run_diagnostics") {
    refreshInsights();
    const errs = state.diagIssues.filter((i) => i.severity === "error").length;
    const out = state.diagIssues.slice(0, 30).map((i) => `${i.severity.toUpperCase()} ${i.path}:${i.line} ${i.message}`).join("\n");
    addTranscriptItem({ kind: "tool", label, status: errs ? "err" : "ok", statusText: `${errs} err, ${state.diagIssues.length} total`, output: out || "Clean — zero issues." });
    return out || formatEmptyToolOutput("run_diagnostics", "Zero errors or warnings.");
  }

  if (tool === "run_tests") {
    const res = await runSandbox("test");
    const status = res?.ok ? "ok" : "err";
    const statusText = `${res?.passed ?? 0} passed, ${res?.failed ?? 0} failed`;
    const body = String(res?.output || "").trim();
    addTranscriptItem({ kind: "tool", label, status, statusText, output: body || "No output." });
    return `run_tests -> ${statusText}\n${body || formatEmptyToolOutput("run_tests")}`;
  }

  if (tool === "run_command") {
    const rawCmd = String(args.command || "").trim();
    if (!rawCmd) {
      addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Empty command", output: "Provide a command string." });
      return "run_command error: command cannot be empty.";
    }
    if (state.mode === "node" && state.nodeSessionId) {
      const res = await runNodeCommand(rawCmd);
      const out = String(res?.output || "").trim();
      addTranscriptItem({
        kind: "tool",
        label,
        status: res?.ok ? "ok" : "err",
        statusText: `exit ${res?.exitCode ?? 0}`,
        output: out.slice(0, 1600) || "No output.",
      });
      return out.slice(0, 8000) || formatEmptyToolOutput(`run_command(${rawCmd})`);
    }

    const parsed = parseBrowserRunCommand(rawCmd);
    if (parsed.action === "test") return executeAgentToolCall({ ...call, tool: "run_tests", args: {} });
    if (parsed.action === "diagnostics") return executeAgentToolCall({ ...call, tool: "run_diagnostics", args: {} });
    if (parsed.action === "list") return executeAgentToolCall({ ...call, tool: "list_files", args: { glob: parsed.glob } });
    if (parsed.action === "read") return executeAgentToolCall({ ...call, tool: "read_file", args: { path: parsed.path } });
    if (parsed.action === "search") return executeAgentToolCall({ ...call, tool: "search_files", args: { query: parsed.query } });
    if (parsed.action === "diff") {
      refreshInsights();
      const summary = state.diffResult.changedCount
        ? state.diffResult.files.map((f) => `${f.status[0].toUpperCase()} ${f.path} (+${f.additions} -${f.deletions})`).join("\n")
        : formatEmptyToolOutput("diff", "Working tree is clean.");
      addTranscriptItem({ kind: "tool", label, status: "ok", statusText: `${state.diffResult.changedCount} changed`, output: summary });
      return summary;
    }
    if (parsed.action === "run") {
      const res = await runSandbox("run", parsed.target);
      const body = String(res?.output || "").trim();
      addTranscriptItem({ kind: "tool", label, status: res?.ok ? "ok" : "err", statusText: res?.ok ? "OK" : "Failed", output: body || "No output." });
      return body || formatEmptyToolOutput(`run(${parsed.target || "active"})`);
    }
    addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Unsupported in browser", output: parsed.message });
    return `run_command error: ${parsed.message}`;
  }

  if (isMutatingTool(tool)) {
    if (state.permissionMode === "plan") {
      addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Blocked (Plan mode)", output: "Switch to Ask or Auto mode (Shift+Tab) to apply edits." });
      return `Tool ${tool} blocked because session is in READ-ONLY PLAN MODE.`;
    }

    const p = normalizePath(args.path || "");
    if (!isValidWorkspacePath(p)) {
      addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Invalid path", output: String(args.path || "") });
      return `Invalid file path: ${args.path || ""}`;
    }

    let before = p in files ? String(files[p] ?? "") : "";
    let after = "";
    let isDelete = false;

    let matchNote = "";
    if (tool === "edit_file") {
      if (!(p in files)) {
        addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Missing file", output: `${p} not found.` });
        return `edit_file error: "${p}" does not exist.`;
      }
      const patched = applyExactEdit(before, args.old_text, args.new_text);
      if (!patched.ok) {
        addTranscriptItem({ kind: "tool", label, status: "err", statusText: "No match", output: patched.error });
        return `edit_file error: ${patched.error}`;
      }
      if (patched.matchKind === "whitespace-normalized") {
        matchNote = " [matched via whitespace-normalized fallback]";
      }
      after = patched.content;
    } else if (tool === "edit_symbol") {
      if (!(p in files)) {
        addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Missing file", output: `${p} not found.` });
        return `edit_symbol error: "${p}" does not exist.`;
      }
      const patched = applySymbolEdit(before, args.symbol, args.content ?? args.new_text);
      if (!patched.ok) {
        addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Symbol miss", output: patched.error });
        return `edit_symbol error: ${patched.error}`;
      }
      matchNote = ` [replaced symbol lines ${patched.startLine}-${patched.endLine}]`;
      after = patched.content;
    } else if (tool === "write_file") {
      after = String(args.content ?? "");
    } else if (tool === "delete_file") {
      isDelete = true;
      after = "";
    }

    let syntaxNote = "";
    if (!isDelete) {
      const check = validateProposedEditSyntax(p, after, runStaticDiagnostics, p in files ? before : null);
      if (!check.ok) {
        addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Syntax blocked", output: check.feedback });
        return check.feedback;
      }
      if (check.feedback) syntaxNote = `\n${check.feedback}`;
    }

    const diff = computeUnifiedDiff(p, before, after);
    const diffStat = `+${diff.additions} -${diff.deletions}`;

    if (state.permissionMode === "auto") {
      await applyWorkspaceMutation(p, after, isDelete);
      addTranscriptItem({ kind: "tool", label, status: "ok", statusText: `Applied ${diffStat}`, diffLines: diff.lines });
      return `${tool}(${p}) auto-applied (${diffStat}).${matchNote}${syntaxNote}`;
    }

    // Ask mode: inline approval card with Accept / Reject
    return new Promise((resolve) => {
      addTranscriptItem({
        kind: "tool",
        label,
        status: "",
        statusText: `Review ${diffStat}`,
        diffLines: diff.lines,
        pendingApproval: true,
        onAccept: async () => {
          await applyWorkspaceMutation(p, after, isDelete);
          resolve(`User accepted ${tool}(${p}) (${diffStat}).${matchNote}${syntaxNote}`);
        },
        onReject: () => {
          resolve(`User rejected ${tool}(${p}).`);
        },
      });
    });
  }

  addTranscriptItem({ kind: "tool", label, status: "err", statusText: "Unknown tool", output: `Unsupported tool: ${tool}` });
  return `Unsupported tool: ${tool}`;
}

async function runLocalSlashCommand(raw) {
  const parts = raw.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = raw.trim().slice(cmd.length).trim();

  if (cmd === "/help") {
    const lines = SLASH_COMMANDS.map((c) => `- \`${c.cmd}${c.args ? " " + c.args : ""}\` — ${c.desc}`);
    lines.push("", "**Keyboard shortcuts:** `Shift+Tab` cycle Plan/Ask/Auto · `Ctrl+K` Command Palette · `Ctrl+S` Save file · `Esc` close popovers");
    addTranscriptItem({ kind: "system", text: lines.join("\n") });
    return true;
  }

  if (cmd === "/clear") {
    state.transcript = [];
    state.agentMessages = [];
    renderTranscript();
    updateContextMeter();
    return true;
  }

  if (cmd === "/compact") {
    refreshInsights();
    const res = compactMessagesTypeAware(state.agentMessages, {
      keepRecent: 4,
      stateSnapshot: {
        permissionMode: state.permissionMode,
        modifiedFiles: (state.diffResult?.files || []).map((f) => f.path),
        diagErrors: (state.diagIssues || []).filter((i) => i.severity === "error").length,
      },
    });
    state.agentMessages = res.messages;
    const msg = res.alreadyCompact
      ? `History already compact (${res.rulesPreserved} rule turn(s) pinned, ${res.priorSpansPreserved} prior span(s) preserved).`
      : `Compacted ${res.compactedCount} older turn${res.compactedCount === 1 ? "" : "s"} (kept ${res.rulesPreserved} rule${res.rulesPreserved === 1 ? "" : "s"} verbatim, ${res.stateFactsKept} state fact${res.stateFactsKept === 1 ? "" : "s"}, ${res.priorSpansPreserved} prior span${res.priorSpansPreserved === 1 ? "" : "s"}).`;
    addTranscriptItem({ kind: "system", text: msg });
    updateContextMeter();
    return true;
  }

  if (cmd === "/mode") {
    const next = rest.toLowerCase();
    if (next === "plan" || next === "ask" || next === "auto") {
      setPermissionMode(next);
      addTranscriptItem({ kind: "system", text: `Permission mode set to **${getPermissionModeMeta(next).label}**.` });
    } else {
      const cycled = cyclePermissionMode(state.permissionMode);
      setPermissionMode(cycled);
      addTranscriptItem({ kind: "system", text: `Permission mode cycled to **${getPermissionModeMeta(cycled).label}**.` });
    }
    return true;
  }

  if (cmd === "/plan") {
    setPermissionMode("plan");
    if (!rest) {
      addTranscriptItem({ kind: "system", text: "Switched to **Plan mode** (read-only analysis). Enter a task to draft an implementation plan." });
      return true;
    }
    return false; // Let agent continue with task in plan mode
  }

  if (cmd === "/fix") {
    if (!rest) {
      addTranscriptItem({ kind: "error", text: "Usage: `/fix <task>`" });
      return true;
    }
    const localized = localizeRelevantFiles(currentFiles(), rest, { maxFiles: 5 });
    addTranscriptItem({
      kind: "tool",
      label: `Localize("${rest.slice(0, 40)}")`,
      status: "ok",
      statusText: `${localized.results.length} file${localized.results.length === 1 ? "" : "s"} (${localized.graphStats.edgeCount} edges)`,
      output: localized.summary || "No strong lexical or import-graph matches found.",
    });
    state.pendingFixContext = { task: rest, localized };
    return false; // Continue into 3-phase localize -> repair -> validate turn
  }

  if (cmd === "/import") {
    const [repoSlug, branch, prefix] = parts.slice(1);
    openImportRepoDialog({ repoSlug: repoSlug || "", branch: branch || "", pathPrefix: prefix || "" });
    if (repoSlug) {
      addTranscriptItem({ kind: "system", text: `Opened Import Repo dialog for \`${repoSlug}\` (limit up to 5,000 text files).` });
    }
    return true;
  }

  if (cmd === "/files") {
    const glob = rest || "*";
    const list = allFilePaths().filter((p) => matchGlobPattern(p, glob));
    addTranscriptItem({
      kind: "tool",
      label: `List(${glob})`,
      status: "ok",
      statusText: `${list.length} files`,
      output: list.slice(0, 120).join("\n") + (list.length > 120 ? `\n... (+${list.length - 120} more)` : ""),
    });
    return true;
  }

  if (cmd === "/read") {
    const p = normalizePath(rest);
    const files = currentFiles();
    if (!p || !(p in files)) {
      addTranscriptItem({ kind: "error", text: `File not found: \`${rest || "(empty)"}\`` });
    } else {
      const body = String(files[p] ?? "");
      addTranscriptItem({
        kind: "tool",
        label: `Read(${p})`,
        status: "ok",
        statusText: `${body.split("\n").length} lines`,
        output: body.slice(0, 1600) + (body.length > 1600 ? "\n..." : ""),
      });
      await openFile(p);
    }
    return true;
  }

  if (cmd === "/grep") {
    if (!rest) {
      addTranscriptItem({ kind: "error", text: "Usage: `/grep <pattern>`" });
      return true;
    }
    const hits = grepFiles(currentFiles(), rest);
    addTranscriptItem({
      kind: "tool",
      label: `Search("${rest}")`,
      status: "ok",
      statusText: `${hits.length} hits`,
      output: hits.slice(0, 40).map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n") || "No matches.",
    });
    return true;
  }

  if (cmd === "/diff") {
    refreshInsights();
    switchPanelTab("diff");
    if (state.layoutMode === "agent") setLayoutMode("split");
    const d = state.diffResult;
    if (!d.changedCount) {
      addTranscriptItem({ kind: "tool", label: "Diff(workspace)", status: "ok", statusText: "Clean", output: "Working files match the baseline snapshot." });
    } else {
      addTranscriptItem({
        kind: "tool",
        label: "Diff(workspace)",
        status: "ok",
        statusText: `${d.changedCount} changed (+${d.totalAdditions} -${d.totalDeletions})`,
        output: d.files.map((f) => `${f.status.padEnd(8)} ${f.path} (+${f.additions} -${f.deletions})`).join("\n"),
      });
    }
    return true;
  }

  if (cmd === "/check") {
    refreshInsights();
    switchPanelTab("diagnostics");
    if (state.layoutMode === "agent") setLayoutMode("split");
    const errs = state.diagIssues.filter((i) => i.severity === "error").length;
    addTranscriptItem({
      kind: "tool",
      label: "Check(diagnostics)",
      status: errs ? "err" : "ok",
      statusText: `${errs} error${errs === 1 ? "" : "s"}, ${state.diagIssues.length} total`,
      output: state.diagIssues.slice(0, 40).map((i) => `${i.severity.toUpperCase()} ${i.path}:${i.line} ${i.message}`).join("\n") || "No syntax or hygiene issues found.",
    });
    return true;
  }

  if (cmd === "/test") {
    const res = await runSandbox("test");
    addTranscriptItem({
      kind: "tool",
      label: "Run(tests)",
      status: res?.ok ? "ok" : "err",
      statusText: `${res?.passed ?? 0} passed, ${res?.failed ?? 0} failed`,
      output: res?.output || "",
    });
    return true;
  }

  if (cmd === "/run") {
    const res = await runSandbox("run", rest);
    addTranscriptItem({
      kind: "tool",
      label: `Run(${rest || state.workspace?.activeFile || "active"})`,
      status: res?.ok === false ? "err" : "ok",
      statusText: res?.ms ? `${res.ms}ms` : "Done",
      output: res?.output || "",
    });
    return true;
  }

  if (cmd === "/commit") {
    const snap = await createCheckpoint(rest || `Snapshot ${new Date().toLocaleTimeString()}`);
    if (snap) {
      addTranscriptItem({ kind: "system", text: `Saved checkpoint **${snap.message}**.` });
    }
    return true;
  }

  if (cmd === "/undo") {
    const msg = await restorePreviousCheckpoint();
    addTranscriptItem({ kind: "system", text: msg });
    return true;
  }

  return false;
}

async function submitAgentPrompt(rawText) {
  const prompt = String(rawText || "").trim();
  if (!prompt || state.agentBusy) return;

  hideSuggest();
  $("agentInput").value = "";
  autoGrowComposer();
  addTranscriptItem({ kind: "user", text: prompt });

  // Handle native local slash commands first
  if (prompt.startsWith("/")) {
    const handled = await runLocalSlashCommand(prompt);
    if (handled) {
      updateContextMeter();
      return;
    }
  }

  const files = currentFiles();
  const paths = allFilePaths();
  const fixCtx = state.pendingFixContext;
  state.pendingFixContext = null;
  const effectivePrompt = fixCtx ? fixCtx.task : prompt;

  const mentions = [...new Set([...state.attachedFiles, ...extractMentionedPaths(effectivePrompt, paths)])];
  const includedPaths = new Set();
  const ctxParts = [];

  if (fixCtx) {
    ctxParts.push(buildFixModeContext(fixCtx));
  }

  if ($("includeActiveFileChk")?.checked && state.workspace?.activeFile && state.workspace.activeFile in files) {
    const p = state.workspace.activeFile;
    if (!mentions.includes(p)) {
      includedPaths.add(p);
      ctxParts.push(`Active file (${p}):\n\`\`\`${detectLanguage(p)}\n${String(files[p]).slice(0, 12000)}\n\`\`\``);
    }
  }
  for (const p of mentions) {
    if (p in files) {
      includedPaths.add(p);
      ctxParts.push(`Referenced file (@${p}):\n\`\`\`${detectLanguage(p)}\n${String(files[p]).slice(0, 16000)}\n\`\`\``);
    }
  }

  if (fixCtx && fixCtx.localized?.results?.length) {
    for (const item of fixCtx.localized.results.slice(0, 3)) {
      if (includedPaths.has(item.path) || !(item.path in files)) continue;
      includedPaths.add(item.path);
      ctxParts.push(`Localized file (${item.path}):\n\`\`\`${detectLanguage(item.path)}\n${String(files[item.path]).slice(0, 8000)}\n\`\`\``);
    }
  } else if (paths.length > 0 && mentions.length === 0) {
    const autoLoc = localizeRelevantFiles(files, effectivePrompt, { maxFiles: 4, minScore: 0.15 });
    if (autoLoc.summary) {
      ctxParts.push(`Repo map hint (graph-ranked):\n${autoLoc.summary}`);
    }
  }

  state.attachedFiles = [];
  renderAttachedChips();

  const userTurnContent = ctxParts.length ? `${ctxParts.join("\n\n")}\n\n${effectivePrompt}` : effectivePrompt;
  state.agentMessages.push({ role: "user", source: "user", content: userTurnContent });

  state.agentBusy = true;
  state.agentAbort = new AbortController();
  $("agentSendBtn").classList.add("hidden");
  $("agentStopBtn").classList.remove("hidden");
  setAgentMeta("Thinking...");
  updateContextMeter();

  try {
    const maxSteps = 10;
    for (let step = 0; step < maxSteps; step++) {
      if (state.agentAbort.signal.aborted) break;
      const diffSummary = state.diffResult.changedCount
        ? `${state.diffResult.changedCount} file(s) (+${state.diffResult.totalAdditions} -${state.diffResult.totalDeletions})`
        : "clean";
      const systemPrompt = buildAgentSystemPrompt({
        mode: state.permissionMode,
        repoName: state.workspace?.name || "workspace",
        fileCount: paths.length,
        activeFile: state.workspace?.activeFile || "",
        diffSummary,
      });

      const prepared = applyObservationMasking(state.agentMessages);
      const res = await sendAgentTurn({
        systemPrompt,
        messages: prepared.messages.map(({ role, content }) => ({ role, content })),
        edgeBaseUrl: state.prefs.edgeBaseUrl,
        edgeToken: state.prefs.edgeToken,
        nodeBackendUrl: state.mode === "node" ? state.prefs.nodeBackendUrl : "",
        signal: state.agentAbort.signal,
      });

      const { prose, calls } = parseAgentToolCalls(res.text);
      if (prose) {
        addTranscriptItem({ kind: "assistant", text: prose });
      }
      state.agentMessages.push({ role: "assistant", source: "assistant", content: res.text });

      if (!calls.length) break;

      const results = [];
      const labels = [];
      for (const call of calls) {
        if (state.agentAbort.signal.aborted) break;
        const callLabel = formatToolCallLabel(call);
        labels.push(callLabel);
        setAgentMeta(callLabel);
        const resultText = await executeAgentToolCall(call);
        results.push(resultText);
      }
      state.agentMessages.push({
        role: "user",
        source: "tool",
        kind: "tool_result",
        labels,
        content: `Tool results:\n${results.join("\n\n")}\n\nContinue briefly or finalize your answer.`,
      });
      setAgentMeta("Thinking...");
    }
    setAgentMeta("Ready");
  } catch (err) {
    const msg = err?.message || "Agent request failed.";
    addTranscriptItem({ kind: "error", text: msg });
    setAgentMeta("Ready");
  } finally {
    state.agentBusy = false;
    state.agentAbort = null;
    $("agentSendBtn").classList.remove("hidden");
    $("agentStopBtn").classList.add("hidden");
    updateContextMeter();
  }
}

/* ===========================
   Composer Autocomplete (/ & @)
   =========================== */

function hideSuggest() {
  state.suggestMode = null;
  state.suggestIdx = 0;
  $("composerSuggestPopover")?.classList.add("hidden");
}

function updateSuggestPopover() {
  const ta = $("agentInput");
  const pop = $("composerSuggestPopover");
  if (!ta || !pop) return;
  const val = ta.value;

  // 1) Slash command completion
  if (val.startsWith("/") && !val.includes(" ") && !val.includes("\n")) {
    const matches = matchSlashCommands(val);
    if (matches.length) {
      state.suggestMode = { kind: "slash", items: matches };
      state.suggestIdx = Math.min(state.suggestIdx, matches.length - 1);
      renderSuggestPopover();
      return;
    }
  }

  // 2) @file mention completion
  const mention = matchAtFileMentions(val, ta.selectionStart, allFilePaths());
  if (mention.active && mention.items.length) {
    state.suggestMode = { kind: "file", items: mention.items, start: mention.start, end: mention.end };
    state.suggestIdx = Math.min(state.suggestIdx, mention.items.length - 1);
    renderSuggestPopover();
    return;
  }

  hideSuggest();
}

function renderSuggestPopover() {
  const pop = $("composerSuggestPopover");
  if (!pop || !state.suggestMode) return;
  pop.classList.remove("hidden");
  pop.innerHTML = "";
  const { kind, items } = state.suggestMode;

  items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cc-suggest-item ${idx === state.suggestIdx ? "active" : ""}`;
    if (kind === "slash") {
      btn.innerHTML = `<span class="cc-suggest-cmd">${escapeHtml(item.cmd)}${item.args ? ` <span style="color:var(--muted)">${escapeHtml(item.args)}</span>` : ""}</span><span class="cc-suggest-desc">${escapeHtml(item.desc)}</span>`;
    } else {
      btn.innerHTML = `<span class="cc-suggest-cmd">@${escapeHtml(item)}</span><span class="cc-suggest-desc">Attach file</span>`;
    }
    btn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      applySuggestChoice(idx);
    });
    pop.appendChild(btn);
  });
}

function applySuggestChoice(idx) {
  if (!state.suggestMode) return;
  const ta = $("agentInput");
  const { kind, items, start, end } = state.suggestMode;
  const chosen = items[idx];
  if (!chosen) return;

  if (kind === "slash") {
    ta.value = `${chosen.cmd}${chosen.args ? " " : ""}`;
    ta.focus();
  } else {
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    ta.value = `${before}@${chosen} ${after}`;
    const caret = (before + `@${chosen} `).length;
    ta.focus();
    ta.setSelectionRange(caret, caret);
  }
  hideSuggest();
  autoGrowComposer();
  updateContextMeter();
}

function autoGrowComposer() {
  const ta = $("agentInput");
  if (!ta) return;
  ta.style.height = "auto";
  ta.style.height = `${Math.min(160, Math.max(22, ta.scrollHeight))}px`;
}

/* ===========================
   Full-Repo GitHub Import Dialog
   =========================== */

function openImportRepoDialog(prefill = {}) {
  $("impRepoSlug").value = prefill.repoSlug || "";
  $("impBranch").value = prefill.branch || "";
  $("impPathPrefix").value = prefill.pathPrefix || "";
  $("impToken").value = state.prefs.githubToken || "";
  $("impStatusText").textContent = "";
  $("impStatusText").className = "cc-import-status";
  $("impProgressWrap").classList.add("hidden");
  $("impProgressBar").style.width = "0%";
  $("impCancelBtn").classList.add("hidden");
  $("impSubmitBtn").disabled = false;
  $("importRepoDialog").showModal();
  $("impRepoSlug").focus();
}

async function handleImportRepoSubmit(ev) {
  ev.preventDefault();
  const slug = $("impRepoSlug").value.trim();
  const branch = $("impBranch").value.trim() || "auto";
  const pathPrefix = $("impPathPrefix").value.trim();
  const maxFiles = Number($("impMaxFiles").value);
  const token = $("impToken").value.trim();
  const includeLockfiles = Boolean($("impIncludeLockfiles").checked);

  if (token !== state.prefs.githubToken) {
    state.prefs = saveIdePrefs({ githubToken: token });
  }

  const status = $("impStatusText");
  const progWrap = $("impProgressWrap");
  const progBar = $("impProgressBar");
  const progText = $("impProgressText");
  const submitBtn = $("impSubmitBtn");
  const cancelBtn = $("impCancelBtn");

  state.importAbort = new AbortController();
  submitBtn.disabled = true;
  cancelBtn.classList.remove("hidden");
  progWrap.classList.remove("hidden");
  progBar.style.width = "4%";
  progText.textContent = "Fetching repository file tree...";
  status.className = "cc-import-status";
  status.textContent = "";

  try {
    const res = await importPublicGithubRepo(slug, branch, token, {
      maxFiles,
      pathPrefix,
      includeLockfiles,
      signal: state.importAbort.signal,
      onProgress: ({ done, total, totalAvailable, currentPath, failed }) => {
        const pct = total ? Math.max(4, Math.round((done / total) * 100)) : 4;
        progBar.style.width = `${pct}%`;
        progText.textContent = `Imported ${done} / ${total}${totalAvailable > total ? ` (of ${totalAvailable})` : ""} · ${currentPath || ""}${failed ? ` · ${failed} failed` : ""}`;
      },
    });

    const firstFile = Object.keys(res.files).find((p) => /README\.md$/i.test(p)) || Object.keys(res.files)[0];
    state.workspace.files = res.files;
    state.workspace.baselineFiles = { ...res.files };
    state.workspace.openTabs = firstFile ? [firstFile] : [];
    state.workspace.activeFile = firstFile || "";
    state.workspace.name = `${res.repoSlug}@${res.branch}`;
    state.dirtyPaths.clear();
    state.compareCheckpointId = "";
    state.workspace.checkpoints = [
      { id: `chk-${Date.now()}`, message: `Imported ${res.repoSlug}@${res.branch}`, createdAt: new Date().toISOString(), files: { ...res.files } },
    ];
    await flushWorkspaceSave();
    renderEditor();
    renderCheckpointSelect();
    refreshInsights();

    const notes = [];
    if (res.truncatedByLimit) notes.push(`limited to ${res.count} of ${res.totalAvailable} text files`);
    if (res.truncatedByGithub) notes.push("GitHub tree API truncated very large repo");
    if (res.skippedBinary) notes.push(`${res.skippedBinary} binary skipped`);
    if (res.skippedLarge) notes.push(`${res.skippedLarge} >512KB skipped`);
    if (res.failed) notes.push(`${res.failed} failed`);

    const summary = `Imported ${res.count} files from ${res.repoSlug}@${res.branch}${notes.length ? ` (${notes.join(", ")})` : ""}.`;
    status.className = "cc-import-status ok";
    status.textContent = summary;
    progBar.style.width = "100%";
    addTranscriptItem({ kind: "tool", label: `Import(${res.repoSlug}@${res.branch})`, status: "ok", statusText: `${res.count} files`, output: summary });
    appendTerminal(summary, "ok");
    setTimeout(() => {
      if ($("importRepoDialog").open) $("importRepoDialog").close();
    }, 650);
  } catch (err) {
    status.className = "cc-import-status err";
    status.textContent = err.message;
  } finally {
    state.importAbort = null;
    submitBtn.disabled = false;
    cancelBtn.classList.add("hidden");
  }
}

/* ===========================
   Connectors & Node Worktree
   =========================== */

function renderConnectorSlots() {
  const box = $("connectorSlotsList");
  if (!box || !state.workspace) return;
  const connectors = state.workspace.connectors || {};
  box.innerHTML = "";

  for (const slotId of ["architecture", "code", "ops"]) {
    const cur = connectors[slotId] || { slotId, provider: "github", repoSlug: "", targetBranch: "main", apiBaseUrl: DEFAULT_API_BASE_URLS.github, connected: false, maskedToken: "" };
    const card = document.createElement("form");
    card.className = "connector-slot-row";
    card.innerHTML = `
      <div class="connector-slot-head">
        <span>${escapeHtml(slotId.charAt(0).toUpperCase() + slotId.slice(1))} slot</span>
        <span class="cc-meta">${cur.connected ? `Linked (${escapeHtml(PROVIDER_LABELS[cur.provider] || cur.provider)})` : "Not linked"}</span>
      </div>
      <div class="cc-form-grid">
        <label class="cc-field">Provider
          <select name="provider" class="cc-select cc-select-full">
            ${Object.entries(PROVIDER_LABELS).map(([k, v]) => `<option value="${k}" ${cur.provider === k ? "selected" : ""}>${escapeHtml(v)}</option>`).join("")}
          </select>
        </label>
        <label class="cc-field">Repo (owner/repo)
          <input name="repoSlug" class="cc-input" value="${escapeHtml(cur.repoSlug || "")}" placeholder="owner/repo" />
        </label>
        <label class="cc-field">Branch / Key
          <input name="targetBranch" class="cc-input" value="${escapeHtml(cur.targetBranch || "main")}" placeholder="main" />
        </label>
        <label class="cc-field">Token (masked locally)
          <input name="token" type="password" class="cc-input" placeholder="${cur.maskedToken ? escapeHtml(cur.maskedToken) : "Optional token"}" autocomplete="off" />
        </label>
      </div>
      <div class="cc-dialog-actions-left">
        <button type="submit" class="cc-btn cc-btn-subtle">Save slot</button>
        <span class="cc-meta slot-msg"></span>
      </div>
    `;
    card.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(card);
      const check = validateRepoConnectorInput(slotId, {
        provider: fd.get("provider"),
        repoSlug: fd.get("repoSlug"),
        targetBranch: fd.get("targetBranch"),
        token: fd.get("token"),
      });
      const msgEl = card.querySelector(".slot-msg");
      if (!check.ok) {
        msgEl.textContent = check.errors[0];
        msgEl.className = "cc-meta slot-msg error-text";
        return;
      }
      const nextToken = check.normalized.token || "";
      state.workspace.connectors[slotId] = {
        ...check.normalized,
        connected: Boolean(check.normalized.repoSlug || check.normalized.projectKey || check.normalized.ciWorkflow || nextToken),
        hasToken: Boolean(nextToken || cur.hasToken),
        maskedToken: nextToken ? maskConnectorSecret(nextToken) : cur.maskedToken || "",
        token: undefined,
        updatedAt: new Date().toISOString(),
      };
      await flushWorkspaceSave();
      renderConnectorSlots();
    });
    box.appendChild(card);
  }
}

async function refreshNodeDiff() {
  if (!state.nodeSessionId) return;
  try {
    const data = await nodeCodingRequest(
      state.prefs.nodeBackendUrl,
      state.prefs.edgeToken,
      `/api/coding/sessions/${encodeURIComponent(state.nodeSessionId)}/diff`
    );
    const files = Array.isArray(data?.files) ? data.files : [];
    state.diffResult = {
      changedCount: files.length,
      totalAdditions: files.reduce((a, f) => a + (Number(f.additions) || 0), 0),
      totalDeletions: files.reduce((a, f) => a + (Number(f.deletions) || 0), 0),
      files: files.map((f) => ({ path: f.path, status: f.status || "modified", additions: Number(f.additions) || 0, deletions: Number(f.deletions) || 0, lines: [] })),
    };
    refreshInsights();
  } catch {}
}

async function loadNodeSession(sessionId) {
  state.nodeSessionId = sessionId;
  state.nodeFiles = {};
  state.prefs = saveIdePrefs({ activeNodeSessionId: sessionId });
  try {
    const data = await nodeCodingRequest(
      state.prefs.nodeBackendUrl,
      state.prefs.edgeToken,
      `/api/coding/sessions/${encodeURIComponent(sessionId)}/files`
    );
    state.nodeFileList = (data?.files || []).map((f) => (typeof f === "string" ? f : f.path)).filter(Boolean);
    state.workspace.openTabs = [];
    state.workspace.activeFile = "";
    if (state.nodeFileList.length) await openFile(state.nodeFileList[0]);
    else renderEditor();
    await refreshNodeDiff();
    setStatus(`Node worktree: ${sessionId.slice(0, 12)}`);
  } catch (err) {
    appendTerminal(`Worktree load error: ${err.message}`, "err");
  }
}

async function switchRuntimeMode(nextMode) {
  if (nextMode === "node") {
    const probe = await probeNodeCodingBackend(state.prefs.nodeBackendUrl, state.prefs.edgeToken);
    if (!probe.available) {
      $("runtimeModeSelect").value = "browser";
      appendTerminal("Node Worktree backend is not reachable at this origin. Configure it in Connectors or stay in Browser Workspace.", "warn");
      return;
    }
    state.mode = "node";
    $("templateSelect").classList.add("hidden");
    const sel = $("nodeSessionSelect");
    sel.classList.remove("hidden");
    sel.innerHTML = "";
    for (const s of probe.sessions) {
      const opt = document.createElement("option");
      opt.value = s.sessionId || s.id;
      opt.textContent = s.title || s.branch || s.sessionId;
      sel.appendChild(opt);
    }
    if (probe.sessions.length) {
      await loadNodeSession(probe.sessions[0].sessionId || probe.sessions[0].id);
    }
    return;
  }

  state.mode = "browser";
  $("templateSelect").classList.remove("hidden");
  $("nodeSessionSelect").classList.add("hidden");
  state.workspace = await loadBrowserWorkspace(state.prefs.activeWorkspaceId || "ws-cloudflare-worker");
  renderEditor();
  renderCheckpointSelect();
  refreshInsights();
  setStatus("Saved locally");
}

function openCommandPalette() {
  const dlg = $("paletteDialog");
  $("paletteInput").value = "";
  renderPaletteItems("");
  dlg.showModal();
  $("paletteInput").focus();
}

function renderPaletteItems(query = "") {
  const box = $("paletteList");
  const q = String(query || "").trim().toLowerCase();
  const commands = [
    { label: "Import GitHub Repository (up to 5,000 files)", meta: "Repo", run: () => openImportRepoDialog() },
    { label: "Run active file", meta: "Action", run: () => void runSandbox("run") },
    { label: "Run test suite", meta: "Action", run: () => void runSandbox("test") },
    { label: "Save active file", meta: "Ctrl+S", run: () => void saveActiveFile() },
    { label: "Create checkpoint snapshot", meta: "Git", run: () => void createCheckpoint() },
    { label: "Cycle permission mode (Plan / Ask / Auto)", meta: "Shift+Tab", run: () => setPermissionMode(cyclePermissionMode(state.permissionMode)) },
    { label: "Layout: Agent focus", meta: "View", run: () => setLayoutMode("agent") },
    { label: "Layout: Split view", meta: "View", run: () => setLayoutMode("split") },
    { label: "Layout: Editor focus", meta: "View", run: () => setLayoutMode("editor") },
    { label: "Open Live Preview", meta: "Panel", run: () => switchPanelTab("preview") },
    { label: "Open Diff view", meta: "Panel", run: () => switchPanelTab("diff") },
    { label: "Open Problems diagnostics", meta: "Panel", run: () => switchPanelTab("diagnostics") },
    { label: "Open Connectors & Settings", meta: "Edge", run: () => openConnectorsDialog() },
    { label: "Export workspace JSON", meta: "Backup", run: () => void exportWorkspaceJson(state.workspace) },
  ];
  const files = allFilePaths().map((p) => ({
    label: p,
    meta: "File",
    run: () => {
      void openFile(p);
      if (state.layoutMode === "agent") setLayoutMode("split");
      switchPanelTab("code");
    },
  }));
  const items = [...commands, ...files].filter((item) => !q || item.label.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q)).slice(0, 40);
  box.innerHTML = "";
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "palette-item";
    btn.innerHTML = `<span>${escapeHtml(item.label)}</span><span class="palette-item-meta">${escapeHtml(item.meta)}</span>`;
    btn.addEventListener("click", () => {
      $("paletteDialog").close();
      item.run();
    });
    box.appendChild(btn);
  }
}

function openConnectorsDialog() {
  $("cfgEdgeUrlInput").value = state.prefs.edgeBaseUrl || "";
  $("cfgEdgeTokenInput").value = state.prefs.edgeToken || "";
  $("cfgNodeUrlInput").value = state.prefs.nodeBackendUrl || "";
  $("cfgGithubTokenInput").value = state.prefs.githubToken || "";
  $("cfgStatusMsg").textContent = "";
  renderConnectorSlots();
  $("connectorsDialog").showModal();
}

function updateFindMatches() {
  const q = $("findInput").value;
  const text = $("codeTextarea").value;
  state.findMatches = [];
  state.findIndex = -1;
  if (!q) {
    $("findCount").textContent = "0/0";
    return;
  }
  const lowText = text.toLowerCase();
  const lowQ = q.toLowerCase();
  let idx = 0;
  while ((idx = lowText.indexOf(lowQ, idx)) !== -1) {
    state.findMatches.push([idx, idx + q.length]);
    idx += Math.max(1, q.length);
  }
  $("findCount").textContent = state.findMatches.length ? `1/${state.findMatches.length}` : "0/0";
  if (state.findMatches.length) {
    state.findIndex = 0;
    selectFindMatch();
  }
}

function selectFindMatch() {
  if (state.findIndex < 0 || !state.findMatches.length) return;
  const [start, end] = state.findMatches[state.findIndex];
  const ta = $("codeTextarea");
  ta.focus();
  ta.setSelectionRange(start, end);
  $("findCount").textContent = `${state.findIndex + 1}/${state.findMatches.length}`;
}

function bindEvents() {
  // Top bar
  $("openImportRepoBtn").addEventListener("click", () => openImportRepoDialog());
  $("sidebarImportRepoBtn").addEventListener("click", () => openImportRepoDialog());
  $("openPaletteBtn").addEventListener("click", openCommandPalette);
  $("openConnectorsBtn").addEventListener("click", openConnectorsDialog);
  $("runActiveBtn").addEventListener("click", () => void runSandbox("run"));

  // Workspace strip
  $("toggleExplorerBtn").addEventListener("click", () => toggleExplorer());
  document.querySelectorAll("[data-layout]").forEach((btn) => {
    btn.addEventListener("click", () => setLayoutMode(btn.dataset.layout));
  });
  $("runtimeModeSelect").addEventListener("change", (ev) => void switchRuntimeMode(ev.target.value));
  $("nodeSessionSelect").addEventListener("change", (ev) => void loadNodeSession(ev.target.value));
  $("templateSelect").addEventListener("change", async (ev) => {
    const tplId = ev.target.value;
    state.prefs = saveIdePrefs({ activeWorkspaceId: `ws-${tplId}` });
    state.workspace = await loadBrowserWorkspace(`ws-${tplId}`);
    state.dirtyPaths.clear();
    state.compareCheckpointId = "";
    state.transcript = [];
    state.agentMessages = [];
    renderEditor();
    renderCheckpointSelect();
    refreshInsights();
    renderTranscript();
    appendTerminal(`Switched to workspace: ${state.workspace.name}`, "dim");
    if (tplId === "web-app") switchPanelTab("preview");
  });
  $("runTestsBtn").addEventListener("click", () => void runSandbox("test"));
  $("checkpointBtn").addEventListener("click", () => void createCheckpoint());
  $("exportBtn").addEventListener("click", () => void exportWorkspaceJson(state.workspace));

  // Mobile switcher
  document.querySelectorAll(".mobile-tab").forEach((btn) => {
    btn.addEventListener("click", () => setMobilePane(btn.dataset.mobilePane));
  });

  // Explorer tabs
  document.querySelectorAll("[data-exp-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.expTab;
      state.explorerTab = tab;
      document.querySelectorAll("[data-exp-tab]").forEach((b) => {
        const act = b.dataset.expTab === tab;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", String(act));
      });
      $("explorerFilesPane").classList.toggle("hidden", tab !== "files");
      $("explorerSearchPane").classList.toggle("hidden", tab !== "search");
      if (tab === "search") $("grepInput").focus();
    });
  });
  $("fileFilterInput").addEventListener("input", renderFileTree);
  $("grepForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    renderGrepResults($("grepInput").value);
  });

  const handleNewFile = async () => {
    const name = await openActionDialog({
      title: "New File",
      hint: "Enter a relative path such as src/utils.js or tests/app.test.js",
      placeholder: "src/helper.js",
      confirmLabel: "Create file",
      validate: (v) => {
        const n = normalizePath(v);
        if (!isValidWorkspacePath(n)) return "Enter a valid relative file path.";
        if (n in state.workspace.files) return "A file with this path already exists.";
        return "";
      },
    });
    if (!name) return;
    const p = normalizePath(name);
    state.workspace.files[p] = "";
    await flushWorkspaceSave();
    await openFile(p);
    refreshInsights();
    switchPanelTab("code");
  };
  $("newFileBtn").addEventListener("click", () => void handleNewFile());
  $("emptyNewFileBtn").addEventListener("click", () => void handleNewFile());

  $("resetTemplateBtn").addEventListener("click", async () => {
    const ok = await openActionDialog({
      title: "Reset Template",
      hint: `Restore default files for "${state.workspace.name}"? Unexported changes in this workspace will be replaced.`,
      showInput: false,
      confirmLabel: "Reset files",
    });
    if (!ok) return;
    const fresh = createWorkspaceFromTemplate(state.workspace.templateId, state.workspace.name);
    fresh.id = state.workspace.id;
    state.workspace = fresh;
    state.dirtyPaths.clear();
    state.compareCheckpointId = "";
    await flushWorkspaceSave();
    renderEditor();
    renderCheckpointSelect();
    refreshInsights();
    renderTranscript();
  });

  $("importFilesBtn").addEventListener("click", () => $("hiddenFileInput").click());
  $("hiddenFileInput").addEventListener("change", async (ev) => {
    const imported = await importLocalFilesToMap(ev.target.files, { maxFiles: 2000 });
    const paths = Object.keys(imported);
    if (paths.length) {
      Object.assign(state.workspace.files, imported);
      await flushWorkspaceSave();
      await openFile(paths[0]);
      refreshInsights();
      addTranscriptItem({ kind: "tool", label: "Import(local-files)", status: "ok", statusText: `${paths.length} files`, output: `Added ${paths.length} file(s) to workspace.` });
    }
    ev.target.value = "";
  });

  $("openFolderBtn").addEventListener("click", async () => {
    try {
      const res = await openDirectoryPickerFiles({ maxFiles: 2000 });
      if (res.count) {
        state.workspace.files = res.files;
        state.workspace.baselineFiles = { ...res.files };
        const first = Object.keys(res.files)[0];
        state.workspace.openTabs = first ? [first] : [];
        state.workspace.activeFile = first || "";
        state.workspace.name = res.name || state.workspace.name;
        await flushWorkspaceSave();
        renderEditor();
        refreshInsights();
        addTranscriptItem({ kind: "tool", label: `OpenFolder(${res.name})`, status: "ok", statusText: `${res.count} files`, output: `Loaded ${res.count} text files from local folder.` });
      }
    } catch (err) {
      appendTerminal(err.message, "warn");
    }
  });

  // Agent composer & controls
  $("permissionModeBtn").addEventListener("click", () => setPermissionMode(cyclePermissionMode(state.permissionMode)));
  $("compactAgentBtn").addEventListener("click", () => void runLocalSlashCommand("/compact"));
  $("clearAgentBtn").addEventListener("click", () => void runLocalSlashCommand("/clear"));
  $("includeActiveFileChk").addEventListener("change", updateContextMeter);

  const agentInput = $("agentInput");
  agentInput.addEventListener("input", () => {
    autoGrowComposer();
    updateSuggestPopover();
    updateContextMeter();
  });
  agentInput.addEventListener("click", updateSuggestPopover);
  agentInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Tab" && ev.shiftKey) {
      ev.preventDefault();
      setPermissionMode(cyclePermissionMode(state.permissionMode));
      return;
    }
    if (state.suggestMode) {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        state.suggestIdx = (state.suggestIdx + 1) % state.suggestMode.items.length;
        renderSuggestPopover();
        return;
      }
      if (ev.key === "ArrowUp") {
        ev.preventDefault();
        state.suggestIdx = (state.suggestIdx - 1 + state.suggestMode.items.length) % state.suggestMode.items.length;
        renderSuggestPopover();
        return;
      }
      if (ev.key === "Tab" || (ev.key === "Enter" && !ev.shiftKey)) {
        const chosen = state.suggestMode.items[state.suggestIdx];
        const exactZeroArgSlash =
          ev.key === "Enter" &&
          state.suggestMode.kind === "slash" &&
          chosen &&
          agentInput.value.trim().toLowerCase() === chosen.cmd.toLowerCase();
        if (exactZeroArgSlash) {
          ev.preventDefault();
          hideSuggest();
          void submitAgentPrompt(agentInput.value);
          return;
        }
        ev.preventDefault();
        applySuggestChoice(state.suggestIdx);
        return;
      }
      if (ev.key === "Escape") {
        ev.preventDefault();
        hideSuggest();
        return;
      }
    }
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      void submitAgentPrompt(agentInput.value);
    }
  });

  $("agentForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    void submitAgentPrompt(agentInput.value);
  });
  $("agentStopBtn").addEventListener("click", () => {
    state.agentAbort?.abort();
  });

  // Inspector tabs
  document.querySelectorAll("[data-panel-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchPanelTab(btn.dataset.panelTab));
  });

  // Editor events
  const ta = $("codeTextarea");
  ta.addEventListener("input", () => {
    const p = state.workspace?.activeFile;
    if (p) {
      state.dirtyPaths.add(p);
      if (state.mode === "browser") {
        state.workspace.files[p] = ta.value;
        scheduleWorkspaceSave();
      }
      renderTabs();
      renderFileTree();
    }
    updateLineGutterAndHighlight();
    refreshInsights();
  });
  ta.addEventListener("scroll", syncEditorScroll);
  ta.addEventListener("click", updateCursorStatus);
  ta.addEventListener("keyup", updateCursorStatus);
  ta.addEventListener("keydown", (ev) => {
    if (ev.key === "Tab") {
      ev.preventDefault();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      ta.value = `${ta.value.slice(0, start)}  ${ta.value.slice(end)}`;
      ta.selectionStart = ta.selectionEnd = start + 2;
      ta.dispatchEvent(new Event("input"));
    }
  });

  $("attachActiveBtn").addEventListener("click", () => attachFileToAgent(state.workspace?.activeFile));
  $("sendToThreadBtn")?.addEventListener("click", () => {
    const snap = buildIdeContextSnapshot();
    if (!snap.activeFile) return;
    postParentMessage("send-to-thread", {
      title: `Active file: ${snap.activeFile}`,
      text: `Context from Code IDE (\`${snap.repoName}\`, \`${snap.activeFile}\`):\n\`\`\`${snap.activeLang}\n${snap.activeSnippet}\n\`\`\``,
    });
    setStatus(`Sent ${snap.activeFile} to thread`);
  });
  $("saveFileBtn").addEventListener("click", () => void saveActiveFile());
  $("findToggleBtn").addEventListener("click", () => {
    $("findBar").classList.toggle("hidden");
    if (!$("findBar").classList.contains("hidden")) $("findInput").focus();
  });
  $("findInput").addEventListener("input", updateFindMatches);
  $("findNextBtn").addEventListener("click", () => {
    if (!state.findMatches.length) return;
    state.findIndex = (state.findIndex + 1) % state.findMatches.length;
    selectFindMatch();
  });
  $("findPrevBtn").addEventListener("click", () => {
    if (!state.findMatches.length) return;
    state.findIndex = (state.findIndex - 1 + state.findMatches.length) % state.findMatches.length;
    selectFindMatch();
  });
  $("findCloseBtn").addEventListener("click", () => $("findBar").classList.add("hidden"));

  $("renameFileBtn").addEventListener("click", async () => {
    const oldP = state.workspace?.activeFile;
    if (!oldP || state.mode !== "browser") return;
    const next = await openActionDialog({
      title: "Rename File",
      defaultValue: oldP,
      confirmLabel: "Rename",
      validate: (v) => {
        const n = normalizePath(v);
        if (!isValidWorkspacePath(n)) return "Enter a valid relative path.";
        if (n !== oldP && n in state.workspace.files) return "Target path already exists.";
        return "";
      },
    });
    if (!next) return;
    const newP = normalizePath(next);
    if (newP === oldP) return;
    state.workspace.files[newP] = state.workspace.files[oldP];
    delete state.workspace.files[oldP];
    state.workspace.openTabs = state.workspace.openTabs.map((t) => (t === oldP ? newP : t));
    state.workspace.activeFile = newP;
    await flushWorkspaceSave();
    renderEditor();
    refreshInsights();
  });

  $("deleteFileBtn").addEventListener("click", async () => {
    const p = state.workspace?.activeFile;
    if (!p || state.mode !== "browser") return;
    const ok = await openActionDialog({
      title: "Delete File",
      hint: `Delete "${p}" from this workspace?`,
      showInput: false,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    await applyWorkspaceMutation(p, "", true);
  });

  // Diff & Preview
  $("checkpointSelect").addEventListener("change", (ev) => {
    state.compareCheckpointId = ev.target.value;
    $("restoreCheckpointBtn").disabled = !state.compareCheckpointId || state.mode === "node";
    refreshInsights();
  });
  $("restoreCheckpointBtn").addEventListener("click", async () => {
    const chk = (state.workspace.checkpoints || []).find((c) => c.id === state.compareCheckpointId);
    if (!chk) return;
    state.workspace.files = { ...chk.files };
    state.workspace.baselineFiles = { ...chk.files };
    state.dirtyPaths.clear();
    await flushWorkspaceSave();
    renderEditor();
    refreshInsights();
  });
  $("copyPatchBtn").addEventListener("click", async () => {
    const patch = formatUnifiedPatch(state.diffResult);
    if (patch && navigator.clipboard) {
      await navigator.clipboard.writeText(patch).catch(() => {});
      setStatus("Patch copied");
    }
  });
  $("refreshPreviewBtn").addEventListener("click", renderPreviewPanel);

  // Terminal
  $("terminalForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const inp = $("terminalInput");
    const cmd = inp.value;
    inp.value = "";
    await executeTerminalCommand(cmd);
  });
  $("terminalInput").addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowUp" && state.termHistory.length) {
      ev.preventDefault();
      state.termHistoryIdx = Math.max(0, state.termHistoryIdx - 1);
      ev.target.value = state.termHistory[state.termHistoryIdx] || "";
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      state.termHistoryIdx = Math.min(state.termHistory.length, state.termHistoryIdx + 1);
      ev.target.value = state.termHistory[state.termHistoryIdx] || "";
    }
  });

  // Import Repo Dialog
  $("closeImportRepoBtn").addEventListener("click", () => {
    state.importAbort?.abort();
    $("importRepoDialog").close();
  });
  $("impCancelBtn").addEventListener("click", () => state.importAbort?.abort());
  $("impFolderFallbackBtn").addEventListener("click", () => {
    $("importRepoDialog").close();
    $("openFolderBtn").click();
  });
  $("importRepoForm").addEventListener("submit", (ev) => void handleImportRepoSubmit(ev));

  // Connectors Dialog
  $("closeConnectorsBtn").addEventListener("click", () => $("connectorsDialog").close());
  $("openImportFromSettingsBtn").addEventListener("click", () => {
    $("connectorsDialog").close();
    openImportRepoDialog();
  });
  $("edgeConfigForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    state.prefs = saveIdePrefs({
      edgeBaseUrl: $("cfgEdgeUrlInput").value.trim(),
      edgeToken: $("cfgEdgeTokenInput").value.trim(),
      nodeBackendUrl: $("cfgNodeUrlInput").value.trim(),
      githubToken: $("cfgGithubTokenInput").value.trim(),
    });
    $("cfgStatusMsg").textContent = "Settings saved locally.";
  });

  // Command Palette
  $("paletteInput").addEventListener("input", (ev) => renderPaletteItems(ev.target.value));

  // Sandbox runner postMessage bridge
  window.addEventListener("message", (ev) => {
    const data = ev.data;
    if (!data || typeof data !== "object") return;
    if (data.source === "aikb-code-runner") {
      if (data.type === "log") {
        appendTerminal(data.payload.text, data.payload.level === "ok" ? "ok" : data.payload.level === "error" ? "err" : data.payload.level === "warn" ? "warn" : "");
        state.lastTestRun?.log(data.payload.text);
      } else if (data.type === "done") {
        const p = data.payload;
        const summary = p.passed || p.failed
          ? `Tests: ${p.passed} passed, ${p.failed} failed (${p.ms}ms)`
          : `Finished in ${p.ms}ms`;
        appendTerminal(summary, p.ok ? "ok" : "err");
        state.lastTestRun?.done(p);
      }
    } else if (data.source === "aikb-code-preview") {
      appendTerminal(`[preview:${data.level}] ${data.args.join(" ")}`, data.level === "error" ? "err" : data.level === "warn" ? "warn" : "dim");
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      void saveActiveFile();
    } else if ((ev.metaKey || ev.ctrlKey) && (ev.key.toLowerCase() === "k" || ev.key.toLowerCase() === "p")) {
      ev.preventDefault();
      openCommandPalette();
    } else if (ev.key === "Shift" && ev.repeat) {
      // noop
    } else if (ev.key === "Escape") {
      hideSuggest();
    }
  });
}

function bindParentBridge() {
  if (!IS_EMBEDDED) return;
  document.documentElement.dataset.embed = "true";
  window.addEventListener("message", async (ev) => {
    if (ev.origin !== window.location.origin) return;
    const data = ev.data;
    if (!data || data.source !== "aikb-parent-workspace") return;
    const p = data.payload || {};

    if (data.type === "request-context") {
      postParentMessage("workspace-status", buildIdeContextSnapshot());
      return;
    }
    if (data.type === "open-file" && p.path) {
      await openFile(p.path, Number(p.line) || 0);
      switchPanelTab("code");
      return;
    }
    if (data.type === "open-import-dialog") {
      openImportRepoDialog({ repoSlug: p.repoSlug || "", branch: p.branch || "", pathPrefix: p.pathPrefix || "" });
      return;
    }
    if (data.type === "run-tests") {
      const res = await runSandbox("test");
      postParentMessage("test-result", res || { ok: false, output: "Test run failed." });
      return;
    }
    if (data.type === "run-active") {
      await runSandbox("run");
      return;
    }
    if (data.type === "share-active-to-thread") {
      const snap = buildIdeContextSnapshot();
      postParentMessage(p.spawnWorker ? "spawn-worker" : "send-to-thread", {
        title: snap.activeFile ? `Review ${basenamePath(snap.activeFile)}` : `Review ${snap.repoName}`,
        text: snap.activeFile
          ? `Review \`${snap.activeFile}\` in \`${snap.repoName}\` (${snap.fileCount} files, ${snap.diffChangedCount} changed):\n\`\`\`${snap.activeLang}\n${snap.activeSnippet}\n\`\`\``
          : `Inspect repository \`${snap.repoName}\` (${snap.fileCount} files):\n${snap.samplePaths.join("\n")}`,
      });
      return;
    }
    if (data.type === "share-diff-to-thread") {
      const snap = buildIdeContextSnapshot();
      const body = snap.diffPatch
        ? `Review current working diff in \`${snap.repoName}\` (+${snap.diffAdditions} -${snap.diffDeletions}):\n\`\`\`diff\n${snap.diffPatch}\n\`\`\``
        : `Working diff in \`${snap.repoName}\` is clean (${snap.fileCount} files).`;
      postParentMessage(p.spawnWorker ? "spawn-worker" : "send-to-thread", {
        title: `Diff: ${snap.repoName}`,
        text: body,
      });
      return;
    }
    if (data.type === "apply-code-block" && p.content !== undefined) {
      const target = normalizePath(p.path || "") || state.workspace?.activeFile || "snippet.js";
      if (!isValidWorkspacePath(target)) return;
      try {
        await applyWorkspaceMutation(target, String(p.content), false);
        switchPanelTab("code");
        postParentMessage("applied-code", { ok: true, path: target });
        setStatus(`Applied to ${target}`);
      } catch (err) {
        postParentMessage("applied-code", { ok: false, path: target, error: err?.message || "Apply failed" });
      }
    }
  });
}

async function init() {
  bindEvents();
  bindParentBridge();
  setPermissionMode(state.prefs.permissionMode || "ask");
  // In embedded mode default to Editor view so Parent Parallel Threads act as the agent pane
  setLayoutMode(IS_EMBEDDED ? "editor" : state.prefs.layoutMode || "split");
  if (IS_EMBEDDED) setMobilePane("editor");

  const activeWsId = state.prefs.activeWorkspaceId || "ws-cloudflare-worker";
  const tplMatch = activeWsId.startsWith("ws-") ? activeWsId.slice(3) : "cloudflare-worker";
  if ($("templateSelect").querySelector(`option[value="${tplMatch}"]`)) {
    $("templateSelect").value = tplMatch;
  }

  state.workspace = await loadBrowserWorkspace(activeWsId);
  renderEditor();
  renderCheckpointSelect();
  refreshInsights();
  renderTranscript();
  appendTerminal("AI KB Code sandbox ready. Type 'help' for commands.", "dim");
  if (IS_EMBEDDED) {
    postParentMessage("ide-ready", buildIdeContextSnapshot());
  }
}

void init();
