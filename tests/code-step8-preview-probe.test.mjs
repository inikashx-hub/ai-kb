import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PREVIEW_BRIDGE_SOURCE,
  buildPreviewSrcdoc,
  diffPreviewSnapshots,
  formatPreviewSnapshot,
  shouldAutoProbePreview,
} from '../code/workspace-core.mjs';
import {
  SUPPORTED_AGENT_TOOLS,
  executeAgentToolCall,
  formatToolCallLabel,
} from '../code/agent-core.mjs';

test('buildPreviewSrcdoc inlines local CSS/JS safely and injects nonce-scoped probe bridge', () => {
  const files = new Map([
    [
      'index.html',
      '<!doctype html><html><head><title>Demo</title><link rel="stylesheet" href="./styles.css" /></head><body><h1>Hi</h1><script src="./app.js"></script></body></html>',
    ],
    ['styles.css', 'h1 { color: red; } /* </style> */'],
    ['app.js', 'console.log("</script> safe");'],
  ]);

  const built = buildPreviewSrcdoc(files, { nonce: 'nonce-abc-123' });
  assert.equal(built.ok, true);
  assert.equal(built.hasHtml, true);
  assert.equal(built.entryPath, 'index.html');
  assert.equal(built.nonce, 'nonce-abc-123');
  assert.deepEqual(built.inlinedFiles, ['styles.css', 'app.js']);
  assert.match(built.srcdoc, new RegExp(PREVIEW_BRIDGE_SOURCE));
  assert.match(built.srcdoc, /nonce-abc-123/);
  assert.match(built.srcdoc, /<style data-inlined="styles\.css">/);
  assert.match(built.srcdoc, /<\\\/style>/i);
  assert.match(built.srcdoc, /<\\\/script>/i);

  // Fallback when workspace has no HTML file
  const noHtml = buildPreviewSrcdoc(new Map([['styles.css', 'body{}']]));
  assert.equal(noHtml.hasHtml, false);
  assert.match(noHtml.srcdoc, /data-preview-probe="true"/);
});

test('shouldAutoProbePreview matches web UI extensions only', () => {
  assert.equal(shouldAutoProbePreview('index.html'), true);
  assert.equal(shouldAutoProbePreview('styles.css'), true);
  assert.equal(shouldAutoProbePreview('src/app.js'), true);
  assert.equal(shouldAutoProbePreview('src/view.tsx'), true);
  assert.equal(shouldAutoProbePreview('README.md'), false);
  assert.equal(shouldAutoProbePreview('package.json'), false);
});

test('diffPreviewSnapshots and formatPreviewSnapshot report a11y changes, layout issues, and errors cleanly', () => {
  const prev = {
    title: 'Demo',
    nodeCount: 2,
    interactiveCount: 1,
    blankRender: false,
    nodes: [
      { role: 'heading', tag: 'h1', ariaLabel: '', testId: '', text: 'Route Preview', rect: { x: 10, y: 10, w: 180, h: 24 } },
      { role: 'button', tag: 'button', ariaLabel: '', testId: 'check-btn', text: 'Check', rect: { x: 10, y: 48, w: 90, h: 32 } },
    ],
    layoutIssues: { zeroSizeInteractive: [], overlappingInteractive: [] },
    consoleErrors: [],
    uncaughtErrors: [],
  };

  const next = {
    title: 'Demo',
    nodeCount: 2,
    interactiveCount: 1,
    blankRender: false,
    nodes: [
      { role: 'heading', tag: 'h1', ariaLabel: '', testId: '', text: 'Route Preview', rect: { x: 10, y: 10, w: 180, h: 24 } },
      { role: 'button', tag: 'button', ariaLabel: 'Broken action', testId: 'check-btn', text: 'Retry', rect: { x: 10, y: 48, w: 0, h: 0 } },
    ],
    layoutIssues: {
      zeroSizeInteractive: [{ role: 'button', label: 'Broken action', rect: { x: 10, y: 48, w: 0, h: 0 } }],
      overlappingInteractive: [{ a: 'Btn A', b: 'Btn B', overlapW: 12, overlapH: 10 }],
    },
    consoleErrors: ['Failed to fetch /health'],
    uncaughtErrors: ['TypeError: x is undefined'],
  };

  const diff = diffPreviewSnapshots(prev, next);
  assert.equal(diff.changed, true);
  assert.equal(diff.addedNodes.length, 1);
  assert.equal(diff.removedNodes.length, 1);
  assert.equal(diff.newConsoleErrors.length, 2);
  assert.equal(diff.layoutDelta.zeroSizeDelta, 1);
  assert.equal(diff.layoutDelta.overlapDelta, 1);

  const formatted = formatPreviewSnapshot(next, diff);
  assert.match(formatted, /\[PREVIEW ISSUES\]/);
  assert.match(formatted, /Zero-size interactive element/);
  assert.match(formatted, /Overlapping interactive element/);
  assert.match(formatted, /TypeError: x is undefined/);
  assert.match(formatted, /Failed to fetch \/health/);
  assert.match(formatted, /DOM diff vs previous:/);

  const sameDiff = diffPreviewSnapshots(prev, prev);
  assert.equal(sameDiff.changed, false);
  assert.match(sameDiff.summary, /no structural, layout, or error changes/i);
});

test('executeAgentToolCall exposes inspect_preview with live callback, diffing, and headless fallback', async () => {
  assert.equal(SUPPORTED_AGENT_TOOLS.includes('inspect_preview'), true);
  assert.equal(formatToolCallLabel('inspect_preview', { path: 'index.html' }), 'inspect_preview(index.html)');
  assert.equal(formatToolCallLabel('inspect_preview', {}), 'inspect_preview()');

  const files = new Map([
    ['index.html', '<!doctype html><html><head><title>App</title></head><body><h1>Home</h1><button data-testid="go">Go</button></body></html>'],
  ]);

  // Headless fallback
  const fallback = await executeAgentToolCall({ name: 'inspect_preview', args: {} }, { files });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.hasIssues, false);
  assert.equal(fallback.snapshot.staticFallback, true);
  assert.match(fallback.output, /\[PREVIEW OK\]/);
  assert.match(fallback.output, /\[button\] "Go" testid="go"/);

  // Live callback with previous snapshot diff
  const prevSnap = {
    title: 'App',
    nodeCount: 1,
    interactiveCount: 1,
    blankRender: false,
    nodes: [{ role: 'button', tag: 'button', ariaLabel: '', testId: 'go', text: 'Go', rect: { x: 0, y: 0, w: 60, h: 30 } }],
    layoutIssues: { zeroSizeInteractive: [], overlappingInteractive: [] },
    consoleErrors: [],
    uncaughtErrors: [],
  };
  const liveRes = await executeAgentToolCall(
    { name: 'inspect_preview', args: { path: 'index.html' } },
    {
      files,
      previousPreviewSnapshot: prevSnap,
      onInspectPreview: async ({ srcdoc, nonce }) => {
        assert.match(srcdoc, new RegExp(nonce));
        return {
          ...prevSnap,
          nodeCount: 2,
          nodes: [
            ...prevSnap.nodes,
            { role: 'heading', tag: 'h1', ariaLabel: '', testId: '', text: 'Home', rect: { x: 0, y: 0, w: 120, h: 24 } },
          ],
          consoleErrors: ['Boom'],
        };
      },
    }
  );
  assert.equal(liveRes.ok, false);
  assert.equal(liveRes.hasIssues, true);
  assert.equal(liveRes.diff.addedNodes.length, 1);
  assert.equal(liveRes.diff.newConsoleErrors.length, 1);
  assert.match(liveRes.output, /\[PREVIEW ISSUES\]/);
  assert.match(liveRes.output, /Boom/);
});
