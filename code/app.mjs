/**
 * code/app.mjs
 *
 * Standalone browser entry point for the /code sandboxed workbench surface.
 */

import { runStaticDiagnostics } from './workspace-core.mjs';
import { buildCodeGraph, localizeRelevantFiles } from './repo-graph.mjs';
import { compactContext } from './agent-core.mjs';
import { createCodeStorageAdapter } from './storage-adapter.mjs';

export function bootCodeWorkbench() {
  const storage = createCodeStorageAdapter();
  const statusEl = document.getElementById('status');
  const queryEl = document.getElementById('localizeQuery');
  const outEl = document.getElementById('output');
  const btnLocalize = document.getElementById('btnLocalize');
  const btnCheck = document.getElementById('btnCheck');

  const files = storage.get('files', {
    'src/main.js': 'export function greet(name) {\n  return `Hello, ${name}`;\n}\n',
  });

  if (statusEl) {
    statusEl.textContent = `Ready · ${Object.keys(files).length} file(s) indexed`;
  }

  btnLocalize?.addEventListener('click', () => {
    const q = queryEl?.value || '';
    const graph = buildCodeGraph(files);
    const res = localizeRelevantFiles(graph, q, { files, topK: 5 });
    if (outEl) outEl.textContent = res.promptContext || 'No matches.';
  });

  btnCheck?.addEventListener('click', () => {
    const lines = Object.entries(files).map(([path, content]) => {
      const diag = runStaticDiagnostics(content, path);
      return `${diag.ok ? 'OK' : 'ERR'} ${path}: ${diag.summary}`;
    });
    const compacted = compactContext(lines.map(text => ({ role: 'tool', content: text })), { maxTokens: 4000 });
    if (outEl) outEl.textContent = compacted.entries.map(e => e.content).join('\n');
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', bootCodeWorkbench);
}
