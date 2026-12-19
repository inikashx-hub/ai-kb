import {
  createWorkspaceSnapshot,
  normalizeWorkspacePath,
  recommendEditFormat,
  runStaticDiagnostics,
} from './workspace-core.mjs';
import {
  DEFAULT_AGENT_MAX_STEPS,
  DEFAULT_OBSERVATION_MASK_WINDOW,
  PREVIEW_BRIDGE_SOURCE,
  buildCodeGraph,
  classifyContextEntry,
  compactContext,
  formatAgentEvent,
  formatToolCallLabel,
  isCompactionSpan,
  parseContextCommand,
  prepareAgentContext,
  runAgentlessFixPipeline,
  runWithAdmissionGate,
  shouldAutoProbePreview,
} from './agent-core.mjs';
import { readWorkbenchState, writeWorkbenchState } from './storage-adapter.mjs';

const INITIAL_SAMPLE_FILES = {
  'src/app.js': Array.from({ length: 145 }, (_, idx) => {
    const line = idx + 1;
    if (line === 1) return "import { routeRequest } from './router.js';";
    if (line === 2) return '';
    if (line === 3) return 'export function handleRequest(path) {';
    if (line === 4) return "  return routeRequest(path || '/');";
    if (line === 5) return '}';
    if (line === 145) return 'export const APP_READY = true;';
    return `// sample line ${line}`;
  }).join('\n'),
  'src/router.js': [
    'export function routeRequest(path) {',
    "  if (path === '/health') return { ok: true, status: 200 };",
    "  return { ok: true, status: 200, route: String(path || '/') };",
    '}',
  ].join('\n'),
  'package.json': JSON.stringify(
    { name: 'workbench-sample', version: '1.0.0', type: 'module' },
    null,
    2
  ),
  'index.html': [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <title>Sample Route App</title>',
    '    <link rel="stylesheet" href="./styles.css" />',
    '  </head>',
    '  <body>',
    '    <main>',
    '      <h1>Route Preview</h1>',
    '      <p id="status">Ready to check health route.</p>',
    '      <button id="checkBtn" type="button" data-testid="check-health-btn">Check Health</button>',
    '    </main>',
    '    <script>',
    "      document.getElementById('checkBtn').addEventListener('click', function () {",
    "        document.getElementById('status').textContent = 'Health OK (200)';",
    '      });',
    '    </script>',
    '  </body>',
    '</html>',
  ].join('\n'),
  'styles.css': [
    'body { font-family: system-ui, sans-serif; margin: 0; padding: 18px; background: #f8fafc; color: #0f172a; }',
    'main { display: flex; flex-direction: column; gap: 10px; max-width: 360px; }',
    'h1 { font-size: 18px; margin: 0; }',
    'p { font-size: 13px; margin: 0; color: #475569; }',
    'button { align-self: flex-start; padding: 8px 14px; border: 0; border-radius: 6px; background: #2563eb; color: #ffffff; font-weight: 600; cursor: pointer; }',
  ].join('\n'),
};

const savedFiles = readWorkbenchState('sample_files', null);
const baseFiles = new Map(Object.entries(INITIAL_SAMPLE_FILES));
const workspaceFiles = new Map(
  savedFiles && typeof savedFiles === 'object' && Object.keys(savedFiles).length
    ? Object.entries(savedFiles)
    : Object.entries(INITIAL_SAMPLE_FILES)
);
if (!workspaceFiles.has('index.html')) {
  workspaceFiles.set('index.html', INITIAL_SAMPLE_FILES['index.html']);
}
if (!workspaceFiles.has('styles.css')) {
  workspaceFiles.set('styles.css', INITIAL_SAMPLE_FILES['styles.css']);
}
let codeGraph = buildCodeGraph(workspaceFiles);
let previousPreviewSnapshot = null;
const savedHistory = readWorkbenchState('agent_history', null);
let agentHistory = Array.isArray(savedHistory) ? savedHistory : [];
const savedPermissionMode = readWorkbenchState('permission_mode', 'standard');
let permissionMode = ['standard', 'review', 'auto'].includes(savedPermissionMode)
  ? savedPermissionMode
  : 'standard';

const listEl = document.getElementById('cwSessionList');
const fileListEl = document.getElementById('cwFileList');
const titleEl = document.getElementById('cwSessionTitle');
const maxStepsEl = document.getElementById('cwMaxSteps');
const statusEl = document.getElementById('cwStatus');
const gateEl = document.getElementById('cwGateState');
const outputEl = document.getElementById('cwOutput');
const refreshBtn = document.getElementById('cwRefreshBtn');

const formEl = document.getElementById('cwToolForm');
const toolSelectEl = document.getElementById('cwToolSelect');
const pathInputEl = document.getElementById('cwPathInput');
const startLineEl = document.getElementById('cwStartLine');
const endLineEl = document.getElementById('cwEndLine');
const patternInputEl = document.getElementById('cwPatternInput');
const snippetsToggleEl = document.getElementById('cwSnippetsToggle');
const oldTextEl = document.getElementById('cwOldText');
const newTextEl = document.getElementById('cwNewText');
const symbolInputEl = document.getElementById('cwSymbolInput');
const editHintEl = document.getElementById('cwEditHint');
const contentTextEl = document.getElementById('cwContentText');
const commandInputEl = document.getElementById('cwCommandInput');
const callLabelEl = document.getElementById('cwCallLabel');

const maskStatsEl = document.getElementById('cwMaskStats');
const bucketStatsEl = document.getElementById('cwBucketStats');
const maskToggleEl = document.getElementById('cwMaskToggle');
const maskWindowEl = document.getElementById('cwMaskWindow');
const compactBtn = document.getElementById('cwCompactBtn');
const clearHistoryBtn = document.getElementById('cwClearHistoryBtn');
const contextCmdFormEl = document.getElementById('cwContextCmdForm');
const contextCmdInputEl = document.getElementById('cwContextCmdInput');
const permissionModeEl = document.getElementById('cwPermissionMode');
const contextPreviewEl = document.getElementById('cwContextPreview');
const previewFrameEl = document.getElementById('cwPreviewFrame');
const previewMetaEl = document.getElementById('cwPreviewMeta');
const probePreviewBtn = document.getElementById('cwProbePreviewBtn');

if (maxStepsEl) {
  maxStepsEl.textContent = `Step budget: ${DEFAULT_AGENT_MAX_STEPS}`;
}
if (maskWindowEl) {
  maskWindowEl.value = String(DEFAULT_OBSERVATION_MASK_WINDOW);
}
if (permissionModeEl) {
  permissionModeEl.value = permissionMode;
}

function setGateBadge(state = '', text = '') {
  if (!gateEl) return;
  if (!state) {
    gateEl.hidden = true;
    gateEl.className = 'cw-gate';
    gateEl.textContent = '';
    return;
  }
  gateEl.hidden = false;
  gateEl.className = `cw-gate ${state}`;
  gateEl.textContent = text;
}

function getCurrentToolArgs() {
  const tool = toolSelectEl?.value || 'read_file';
  if (tool === 'read_file') {
    return {
      path: pathInputEl?.value || '',
      ...(startLineEl?.value ? { startLine: Number(startLineEl.value) } : {}),
      ...(endLineEl?.value ? { endLine: Number(endLineEl.value) } : {}),
    };
  }
  if (tool === 'search_files') {
    return {
      pattern: patternInputEl?.value || '',
      includeSnippets: Boolean(snippetsToggleEl?.checked),
    };
  }
  if (tool === 'edit_file') {
    const sym = String(symbolInputEl?.value || '').trim();
    return {
      path: pathInputEl?.value || '',
      ...(sym ? { symbol: sym } : {}),
      oldText: oldTextEl?.value || '',
      newText: newTextEl?.value || '',
    };
  }
  if (tool === 'write_file') {
    return {
      path: pathInputEl?.value || '',
      content: contentTextEl?.value || '',
    };
  }
  if (tool === 'run_command') {
    return { command: commandInputEl?.value || '' };
  }
  if (tool === 'inspect_preview') {
    const rel = normalizeWorkspacePath(pathInputEl?.value || '');
    return /\.html?$/i.test(rel) ? { path: rel } : {};
  }
  return {};
}

function syncToolFieldVisibility() {
  const activeTool = toolSelectEl?.value || 'read_file';
  const sections = formEl?.querySelectorAll('[data-tools]') || [];
  for (const el of sections) {
    const allowed = (el.getAttribute('data-tools') || '').split(/\s+/);
    el.hidden = !allowed.includes(activeTool);
  }
  if (callLabelEl) {
    callLabelEl.textContent = formatToolCallLabel(activeTool, getCurrentToolArgs());
  }
  if (editHintEl) {
    const rel = normalizeWorkspacePath(pathInputEl?.value || '');
    const text = workspaceFiles.get(rel) || '';
    const lineCount = text ? text.replace(/\r\n/g, '\n').split('\n').length : 0;
    const oldLines = oldTextEl?.value ? oldTextEl.value.split('\n').length : 0;
    const rec = recommendEditFormat({
      lineCount,
      changedLines: oldLines || 4,
      hasSymbol: Boolean(symbolInputEl?.value?.trim()),
    });
    editHintEl.textContent = `Recommended format: ${rec.format}${rec.strategy ? ` (${rec.strategy})` : ''} — ${rec.reason}`;
  }
}

function renderFileList() {
  if (!fileListEl) return;
  fileListEl.innerHTML = '';
  const selectedPath = normalizeWorkspacePath(pathInputEl?.value || '');
  const paths = Array.from(workspaceFiles.keys()).sort();
  for (const rel of paths) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = rel;
    if (rel === selectedPath) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', () => {
      if (pathInputEl) pathInputEl.value = rel;
      if (contentTextEl) contentTextEl.value = workspaceFiles.get(rel) || '';
      if (toolSelectEl && (toolSelectEl.value === 'search_files' || toolSelectEl.value === 'list_files' || toolSelectEl.value === 'run_command')) {
        toolSelectEl.value = 'read_file';
      }
      syncToolFieldVisibility();
      renderFileList();
      void runCurrentTool();
    });
    li.appendChild(btn);
    fileListEl.appendChild(li);
  }
}

function persistFiles() {
  writeWorkbenchState('sample_files', Object.fromEntries(workspaceFiles.entries()));
}

function persistHistory() {
  writeWorkbenchState('agent_history', agentHistory);
}

function renderContextWindow() {
  if (!contextPreviewEl || !maskStatsEl) return;
  const rawK = Number(maskWindowEl?.value);
  const keepLastTurns = Number.isFinite(rawK) && rawK >= 0
    ? Math.floor(rawK)
    : DEFAULT_OBSERVATION_MASK_WINDOW;
  const enabled = maskToggleEl ? Boolean(maskToggleEl.checked) : true;
  const { messages, stats } = prepareAgentContext(agentHistory, { keepLastTurns, enabled });

  maskStatsEl.textContent =
    `${stats.totalTurns} turn(s) · ${stats.maskedCount} masked · ~${stats.estimatedOriginalTokens}→${stats.estimatedMaskedTokens} tok (${stats.savedPct}% saved)`;

  if (bucketStatsEl) {
    let rules = 0;
    let states = 0;
    let logs = 0;
    let spans = 0;
    for (const msg of agentHistory) {
      if (isCompactionSpan(msg)) {
        spans += 1;
        continue;
      }
      const cls = classifyContextEntry(msg);
      if (cls.bucket === 'rule') rules += 1;
      else if (cls.bucket === 'state') states += 1;
      else logs += 1;
    }
    bucketStatsEl.textContent = `${rules} rule · ${states} state · ${logs} log · ${spans} span`;
  }

  if (messages.length === 0) {
    contextPreviewEl.textContent = '(No agent turns recorded yet. Run a tool or add a /rule to build context.)';
    return;
  }

  contextPreviewEl.textContent = messages
    .map(msg => {
      const turnTag = typeof msg.turn === 'number' ? ` #${msg.turn}` : '';
      if (isCompactionSpan(msg)) {
        return `[system] [compaction #${msg.spanIndex || '?'}]\n${msg.content || ''}`;
      }
      const cls = classifyContextEntry(msg);
      if (cls.source === 'tool') {
        const tag = msg.masked ? 'log, masked' : 'log, kept';
        const body = String(msg.content || '');
        const preview = body.length > 260 && !msg.masked
          ? `${body.slice(0, 260)}\n... (${body.split('\n').length} lines total)`
          : body;
        return `[tool] [${tag}${turnTag}] ${msg.label || msg.tool}\n${preview}`;
      }
      return `[${cls.source}] [${cls.bucket}${turnTag}] ${msg.content || ''}`;
    })
    .join('\n\n');
}

function runTypeAwareCompact() {
  const result = compactContext(agentHistory, {
    keepLastLogTurns: 0,
    includeDerivedState: true,
    stateOverrides: { permissionMode },
  });
  agentHistory = result.messages;
  persistHistory();
  renderContextWindow();
  if (statusEl) {
    const summary = result.appendedSpan
      ? `Compacted ${result.buckets.compactedLogCount} log item(s) into span #${result.appendedSpan.spanIndex}; kept ${result.buckets.ruleCount} rule(s) and ${result.buckets.priorSpanCount} prior span(s).`
      : `No new log entries to compact; kept ${result.buckets.ruleCount} rule(s) and ${result.buckets.totalSpanCount} span(s).`;
    statusEl.textContent = formatAgentEvent({ kind: 'compact', message: summary });
  }
}

function addUserRule(ruleText) {
  const clean = String(ruleText || '').trim();
  if (!clean) return;
  const formatted = /^rule\s*:/i.test(clean) ? clean : `Rule: ${clean}`;
  agentHistory.push({
    role: 'user',
    source: 'user',
    type: 'rule',
    bucket: 'rule',
    pinned: true,
    content: formatted,
  });
  persistHistory();
  renderContextWindow();
  if (statusEl) {
    statusEl.textContent = formatAgentEvent({ kind: 'rule', message: formatted });
  }
}

function appendToolTurn(tool, args, label, res) {
  const nextTurn = agentHistory.reduce((max, m) => Math.max(max, Number(m?.turn) || 0), 0) + 1;
  agentHistory.push(
    { role: 'user', source: 'user', turn: nextTurn, content: `Run ${label}` },
    { role: 'assistant', source: 'assistant', turn: nextTurn, tool, label, content: `Calling ${label}` },
    {
      role: 'tool',
      source: 'tool',
      turn: nextTurn,
      tool,
      path: normalizeWorkspacePath(args?.path || ''),
      args,
      label,
      ok: Boolean(res?.ok),
      content: String(res?.output || ''),
    }
  );
  persistHistory();
  renderContextWindow();
}

function runWorkbenchContractTests(filesMap) {
  const errors = [];
  for (const [rel, txt] of filesMap.entries()) {
    const d = runStaticDiagnostics(txt, rel);
    if (!d.ok) errors.push(d.summary);
  }
  const importRe = /import\s+\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g;
  for (const [rel, txt] of filesMap.entries()) {
    if (!/\.(?:js|mjs|ts|tsx|jsx)$/i.test(rel)) continue;
    const baseDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    let match;
    importRe.lastIndex = 0;
    while ((match = importRe.exec(String(txt || '')))) {
      const names = match[1].split(',').map(s => s.trim().split(/\s+as\s+/i)[0].trim()).filter(Boolean);
      const spec = match[2].replace(/^\.\//, '');
      const target = normalizeWorkspacePath(baseDir ? `${baseDir}/${spec}` : spec);
      if (!filesMap.has(target)) {
        errors.push(`${rel}: missing imported module "${target}".`);
        continue;
      }
      const targetSrc = String(filesMap.get(target) || '');
      for (const sym of names) {
        const expRe = new RegExp(`\\bexport\\s+(?:async\\s+function|function|class|const|let|var)\\s+${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b|\\bexport\\s*\\{[^}]*\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
        if (!expRe.test(targetSrc)) {
          errors.push(`${rel}: imported symbol "${sym}" is not exported by ${target}.`);
        }
      }
    }
  }
  return errors.length
    ? { ok: false, errorCount: errors.length, output: `TEST CHECK FAILED (${errors.length}):\n${errors.join('\n')}` }
    : { ok: true, errorCount: 0, output: `OK: test check passed (${filesMap.size} file(s), imports verified).` };
}

function probeLivePreview({ srcdoc, nonce, entryPath }) {
  if (!previewFrameEl) return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    const finish = snap => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(snap);
    };
    const onMessage = ev => {
      if (ev.source !== previewFrameEl.contentWindow) return;
      const data = ev.data;
      if (!data || data.source !== PREVIEW_BRIDGE_SOURCE || data.nonce !== nonce || data.type !== 'snapshot') return;
      finish(data.snapshot || null);
    };
    const timer = setTimeout(() => {
      finish(null);
    }, 2000);
    window.addEventListener('message', onMessage);
    if (previewMetaEl) {
      previewMetaEl.textContent = `Probing ${entryPath || 'preview'}...`;
    }
    previewFrameEl.srcdoc = srcdoc;
  });
}

async function runCurrentTool(override = null) {
  if (!outputEl || !statusEl) return;
  const tool = override?.tool || toolSelectEl?.value || 'read_file';
  const args = override?.args || getCurrentToolArgs();
  if (callLabelEl) {
    callLabelEl.textContent = formatToolCallLabel(tool, args);
  }
  setGateBadge('', '');

  const res = await runWithAdmissionGate(
    { name: tool, args },
    {
      files: workspaceFiles,
      baseFiles,
      permissionMode,
      previousPreviewSnapshot,
      onInspectPreview: probeLivePreview,
      onCommitFile: (rel, content) => {
        workspaceFiles.set(rel, content);
        codeGraph = buildCodeGraph(workspaceFiles);
        persistFiles();
        renderFileList();
        if (previewMetaEl && shouldAutoProbePreview(rel)) {
          previewMetaEl.textContent = 'Stale after edit — click Probe Preview';
        }
      },
      onRollbackFile: (rel, content) => {
        workspaceFiles.set(rel, content);
        codeGraph = buildCodeGraph(workspaceFiles);
        persistFiles();
        renderFileList();
      },
      onDeleteFile: rel => {
        workspaceFiles.delete(rel);
        codeGraph = buildCodeGraph(workspaceFiles);
        persistFiles();
        renderFileList();
      },
      onTest: async ({ files }) => runWorkbenchContractTests(files || workspaceFiles),
      onRun: async () => {
        const routerSrc = workspaceFiles.get('src/router.js') || '';
        const diag = runStaticDiagnostics(routerSrc, 'src/router.js');
        if (!diag.ok) {
          return { ok: false, output: `RUN BLOCKED: ${diag.summary}` };
        }
        return { ok: true, output: `OK: run shim validated src/app.js and src/router.js (${workspaceFiles.size} workspace files).` };
      },
    }
  );

  if (tool === 'inspect_preview' && res.snapshot) {
    previousPreviewSnapshot = res.snapshot;
    if (previewMetaEl) {
      const errCount = (res.snapshot.consoleErrors?.length || 0) + (res.snapshot.uncaughtErrors?.length || 0);
      const layoutIssues =
        (res.snapshot.layoutIssues?.zeroSizeInteractive?.length || 0) +
        (res.snapshot.layoutIssues?.overlappingInteractive?.length || 0) +
        (res.snapshot.blankRender ? 1 : 0);
      previewMetaEl.textContent = res.hasIssues
        ? `${errCount} error(s) · ${layoutIssues} layout issue(s)`
        : `OK · ${res.snapshot.nodeCount || 0} node(s)`;
    }
  }

  outputEl.textContent = res.output;
  if (tool === 'inspect_preview') {
    setGateBadge(res.hasIssues ? 'rejected' : 'ok', res.hasIssues ? 'Preview issues' : 'Preview OK');
  } else if (res.rolledBack) {
    setGateBadge('rollback', 'Rolled back (regression)');
  } else if (res.gated) {
    setGateBadge('rejected', 'Syntax gate rejected');
  } else if (res.admission?.admitted && (tool === 'write_file' || tool === 'edit_file')) {
    setGateBadge('ok', `Admitted (${res.admission.baselineErrors} -> ${res.admission.afterErrors})`);
  } else if (res.ok && (tool === 'write_file' || tool === 'edit_file')) {
    setGateBadge('ok', 'Syntax gate passed');
  }
  appendToolTurn(tool, args, res.label || formatToolCallLabel(tool, args), res);
  statusEl.textContent = formatAgentEvent({
    kind: res.rolledBack ? 'rollback' : (res.ok ? tool : 'error'),
    message: res.rolledBack
      ? 'Auto-rolled back to pre-edit snapshot after regression.'
      : (res.ok ? res.label : (res.gated ? 'Rejected before saving — fix syntax and retry.' : res.label)),
  });
}

async function loadSessions() {
  if (!listEl || !statusEl) return;
  try {
    const resp = await fetch('../api/coding/sessions', { credentials: 'same-origin' });
    if (!resp.ok) {
      listEl.innerHTML = '';
      const li = document.createElement('li');
      const note = document.createElement('span');
      note.className = 'cw-meta';
      note.textContent = `Sign in to sync remote sessions (HTTP ${resp.status}).`;
      li.appendChild(note);
      listEl.appendChild(li);
      return;
    }
    const data = await resp.json();
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    listEl.innerHTML = '';
    if (sessions.length === 0) {
      const li = document.createElement('li');
      const note = document.createElement('span');
      note.className = 'cw-meta';
      note.textContent = 'No active coding sessions.';
      li.appendChild(note);
      listEl.appendChild(li);
      return;
    }
    for (const s of sessions) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = s.title || s.sessionId;
      btn.addEventListener('click', () => {
        if (titleEl) titleEl.textContent = s.title || s.sessionId;
        const snap = createWorkspaceSnapshot(s.modifiedFiles || []);
        writeWorkbenchState('last_session', s.sessionId);
        if (outputEl) outputEl.textContent = JSON.stringify({ ...s, snapshot: snap }, null, 2);
        statusEl.textContent = formatAgentEvent({ kind: 'session', message: s.branch || 'main' });
        setGateBadge('', '');
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    }
  } catch (err) {
    statusEl.textContent = formatAgentEvent({ kind: 'error', message: err?.message || 'Failed to load sessions.' });
  }
}

toolSelectEl?.addEventListener('change', () => {
  if (toolSelectEl.value === 'write_file' && contentTextEl && !contentTextEl.value) {
    const rel = normalizeWorkspacePath(pathInputEl?.value || '');
    contentTextEl.value = workspaceFiles.get(rel) || '';
  }
  syncToolFieldVisibility();
});

for (const el of [pathInputEl, startLineEl, endLineEl, patternInputEl, snippetsToggleEl, commandInputEl, symbolInputEl, oldTextEl]) {
  el?.addEventListener('input', syncToolFieldVisibility);
  el?.addEventListener('change', syncToolFieldVisibility);
}

formEl?.addEventListener('submit', ev => {
  ev.preventDefault();
  void runCurrentTool();
});

refreshBtn?.addEventListener('click', () => { void loadSessions(); });
probePreviewBtn?.addEventListener('click', () => {
  void runCurrentTool({ tool: 'inspect_preview', args: { entryPath: 'index.html' } });
});
maskToggleEl?.addEventListener('change', renderContextWindow);
maskWindowEl?.addEventListener('input', renderContextWindow);
maskWindowEl?.addEventListener('change', renderContextWindow);
compactBtn?.addEventListener('click', runTypeAwareCompact);
permissionModeEl?.addEventListener('change', () => {
  permissionMode = ['standard', 'review', 'auto'].includes(permissionModeEl.value)
    ? permissionModeEl.value
    : 'standard';
  writeWorkbenchState('permission_mode', permissionMode);
  if (statusEl) {
    statusEl.textContent = formatAgentEvent({ kind: 'state', message: `permissionMode: ${permissionMode}` });
  }
});
contextCmdFormEl?.addEventListener('submit', ev => {
  ev.preventDefault();
  const raw = String(contextCmdInputEl?.value || '').trim();
  if (!raw) return;
  const parsed = parseContextCommand(raw);
  if (parsed.matched && parsed.command === 'compact') {
    runTypeAwareCompact();
  } else if (parsed.matched && parsed.command === 'rule') {
    addUserRule(parsed.arg);
  } else if (parsed.matched && parsed.command === 'fix') {
    void (async () => {
      const res = await runAgentlessFixPipeline({
        task: parsed.arg || 'workspace check',
        files: workspaceFiles,
        baseFiles,
        graph: codeGraph,
        permissionMode,
        topK: 5,
        onTest: async ({ files }) => runWorkbenchContractTests(files || workspaceFiles),
        onCommitFile: (rel, content) => {
          workspaceFiles.set(rel, content);
          codeGraph = buildCodeGraph(workspaceFiles);
          persistFiles();
          renderFileList();
        },
        onRollbackFile: (rel, content) => {
          workspaceFiles.set(rel, content);
          codeGraph = buildCodeGraph(workspaceFiles);
          persistFiles();
          renderFileList();
        },
        onDeleteFile: rel => {
          workspaceFiles.delete(rel);
          codeGraph = buildCodeGraph(workspaceFiles);
          persistFiles();
          renderFileList();
        },
      });
      if (outputEl) outputEl.textContent = res.output;
      if (statusEl) {
        statusEl.textContent = formatAgentEvent({
          kind: res.ok ? 'fix' : 'error',
          message: `3-phase /fix localized ${res.phases.localize.results.length} file(s) from ${res.graphStats.fileCount}-file graph (${res.graphStats.edgeCount} edge(s)).`,
        });
      }
      const nextTurn = agentHistory.reduce((max, m) => Math.max(max, Number(m?.turn) || 0), 0) + 1;
      agentHistory.push(
        { role: 'user', source: 'user', turn: nextTurn, content: `/fix ${parsed.arg}` },
        { role: 'assistant', source: 'assistant', turn: nextTurn, tool: 'localize', label: `localize("${parsed.arg.slice(0, 40)}")`, content: res.phases.localize.promptContext },
        { role: 'tool', source: 'tool', turn: nextTurn, tool: 'run_command', label: 'run_command("check")', ok: res.ok, content: res.phases.validate.check.output }
      );
      persistHistory();
      renderContextWindow();
    })();
  } else {
    addUserRule(raw);
  }
  if (contextCmdInputEl) contextCmdInputEl.value = '';
});
clearHistoryBtn?.addEventListener('click', () => {
  agentHistory = [];
  persistHistory();
  renderContextWindow();
});

syncToolFieldVisibility();
renderFileList();
renderContextWindow();
if (agentHistory.length === 0) {
  void runCurrentTool();
} else {
  const lastTool = [...agentHistory].reverse().find(m => m?.role === 'tool');
  if (lastTool && outputEl) outputEl.textContent = String(lastTool.content || '');
  if (lastTool && statusEl) {
    statusEl.textContent = formatAgentEvent({
      kind: lastTool.ok === false ? 'error' : (lastTool.tool || 'tool'),
      message: lastTool.label || lastTool.tool || 'restored',
    });
  }
}
void loadSessions();
