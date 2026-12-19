import {
  createWorkspaceSnapshot,
  normalizeWorkspacePath,
  runStaticDiagnostics,
} from './workspace-core.mjs';
import {
  DEFAULT_AGENT_MAX_STEPS,
  executeAgentToolCall,
  formatAgentEvent,
  formatToolCallLabel,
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
};

const savedFiles = readWorkbenchState('sample_files', null);
const baseFiles = new Map(Object.entries(INITIAL_SAMPLE_FILES));
const workspaceFiles = new Map(
  savedFiles && typeof savedFiles === 'object' && Object.keys(savedFiles).length
    ? Object.entries(savedFiles)
    : Object.entries(INITIAL_SAMPLE_FILES)
);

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
const contentTextEl = document.getElementById('cwContentText');
const commandInputEl = document.getElementById('cwCommandInput');
const callLabelEl = document.getElementById('cwCallLabel');

if (maxStepsEl) {
  maxStepsEl.textContent = `Step budget: ${DEFAULT_AGENT_MAX_STEPS}`;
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
    return {
      path: pathInputEl?.value || '',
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

async function runCurrentTool() {
  if (!outputEl || !statusEl) return;
  const tool = toolSelectEl?.value || 'read_file';
  const args = getCurrentToolArgs();
  if (callLabelEl) {
    callLabelEl.textContent = formatToolCallLabel(tool, args);
  }
  setGateBadge('', '');

  const res = await executeAgentToolCall(
    { name: tool, args },
    {
      files: workspaceFiles,
      baseFiles,
      onCommitFile: (rel, content) => {
        workspaceFiles.set(rel, content);
        persistFiles();
        renderFileList();
      },
      onTest: async () => {
        const failed = [];
        for (const [rel, txt] of workspaceFiles.entries()) {
          const d = runStaticDiagnostics(txt, rel);
          if (!d.ok) failed.push(d.summary);
        }
        return failed.length
          ? { ok: false, output: `TEST CHECK FAILED:\n${failed.join('\n')}` }
          : { ok: true, output: `OK: test check passed (${workspaceFiles.size} file(s) clean).` };
      },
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

  outputEl.textContent = res.output;
  if (res.gated) {
    setGateBadge('rejected', 'Syntax gate rejected');
  } else if (res.ok && (tool === 'write_file' || tool === 'edit_file')) {
    setGateBadge('ok', 'Syntax gate passed');
  }
  statusEl.textContent = formatAgentEvent({
    kind: res.ok ? tool : 'error',
    message: res.ok ? res.label : (res.gated ? 'Rejected before saving — fix syntax and retry.' : res.label),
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

for (const el of [pathInputEl, startLineEl, endLineEl, patternInputEl, snippetsToggleEl, commandInputEl]) {
  el?.addEventListener('input', syncToolFieldVisibility);
  el?.addEventListener('change', syncToolFieldVisibility);
}

formEl?.addEventListener('submit', ev => {
  ev.preventDefault();
  void runCurrentTool();
});

refreshBtn?.addEventListener('click', () => { void loadSessions(); });

syncToolFieldVisibility();
renderFileList();
void runCurrentTool();
void loadSessions();
