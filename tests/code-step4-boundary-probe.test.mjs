import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  decideVisualScreenshotEscalation,
  evaluatePreviewProbeBoundary,
  extractDeterministicDomProbeFromHtml,
  validateLocalDevServerUrl,
} from '../code/workspace-core.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';

test('validateLocalDevServerUrl allows loopback dev servers only and blocks SSRF targets', () => {
  assert.equal(validateLocalDevServerUrl('http://localhost:3000').ok, true);
  assert.equal(validateLocalDevServerUrl('http://127.0.0.1:5173/app#hash').url, 'http://127.0.0.1:5173/app');
  assert.equal(validateLocalDevServerUrl('http://[::1]:4173/').ok, true);

  assert.equal(validateLocalDevServerUrl('https://example.com').ok, false);
  assert.equal(validateLocalDevServerUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateLocalDevServerUrl('http://10.0.0.5:3000').ok, false);
  assert.equal(validateLocalDevServerUrl('file:///etc/passwd').ok, false);
  assert.equal(validateLocalDevServerUrl('http://user:pass@localhost:3000').ok, false);
});

test('CommitJIT evaluatePreviewProbeBoundary skips ordinary turns and non-UI commits', () => {
  const turn = evaluatePreviewProbeBoundary({ boundary: 'turn', changedFiles: ['src/App.tsx'] });
  assert.equal(turn.shouldProbe, false);
  assert.equal(turn.reason, 'non_boundary_turn');
  assert.equal(turn.hasUiChanges, true);

  const nonUiCommit = evaluatePreviewProbeBoundary({ boundary: 'ship', changedFiles: ['README.md', 'package.json'] });
  assert.equal(nonUiCommit.shouldProbe, false);
  assert.equal(nonUiCommit.reason, 'no_ui_files_changed');

  const uiCommit = evaluatePreviewProbeBoundary({ boundary: 'commit', changedFiles: ['src/view.tsx', 'README.md'] });
  assert.equal(uiCommit.shouldProbe, true);
  assert.equal(uiCommit.reason, 'commit_boundary_ui_changed');
  assert.deepEqual(uiCommit.uiFiles, ['src/view.tsx']);

  const forced = evaluatePreviewProbeBoundary({ boundary: 'turn', changedFiles: ['README.md'], force: true });
  assert.equal(forced.shouldProbe, true);
  assert.equal(forced.reason, 'forced_probe');
});

test('extractDeterministicDomProbeFromHtml and decideVisualScreenshotEscalation classify DOM state, overlays, and escalation', () => {
  const cleanHtml = '<!doctype html><html><head><title>App</title></head><body><h1>Dashboard</h1><button data-testid="save">Save</button></body></html>';
  const clean = extractDeterministicDomProbeFromHtml(cleanHtml, { httpStatus: 200, url: 'http://127.0.0.1:3000/' });
  assert.equal(clean.ok, true);
  assert.equal(clean.title, 'App');
  assert.equal(clean.nodeCount, 2);
  assert.equal(clean.blankRender, false);
  assert.match(clean.summary, /\[DEV-PROBE OK\]/);

  const overlayHtml = '<html><body><vite-error-overlay></vite-error-overlay></body></html>';
  const broken = extractDeterministicDomProbeFromHtml(overlayHtml, { httpStatus: 200, url: 'http://127.0.0.1:3000/' });
  assert.equal(broken.ok, false);
  assert.ok(broken.detectedOverlays.includes('vite-error-overlay'));
  assert.match(broken.summary, /\[DEV-PROBE ISSUES\]/);

  const blank = extractDeterministicDomProbeFromHtml('<html><head><title>Empty</title></head><body></body></html>', { httpStatus: 200 });
  assert.equal(blank.ok, false);
  assert.equal(blank.blankRender, true);

  const boundaryUi = evaluatePreviewProbeBoundary({ boundary: 'ship', changedFiles: ['index.html'] });
  assert.equal(decideVisualScreenshotEscalation({ boundaryResult: boundaryUi, deterministicProbe: clean }).escalate, false);
  assert.equal(decideVisualScreenshotEscalation({ boundaryResult: boundaryUi, deterministicProbe: clean, needsVisualConfirmation: true }).escalate, true);
  assert.equal(decideVisualScreenshotEscalation({ boundaryResult: boundaryUi, deterministicProbe: broken }).escalate, true);

  const boundaryNonUi = evaluatePreviewProbeBoundary({ boundary: 'ship', changedFiles: ['README.md'], force: true });
  assert.equal(decideVisualScreenshotEscalation({ boundaryResult: boundaryNonUi, deterministicProbe: broken }).escalate, false);
});

test('codingManager.probeDevServerBoundary probes loopback dev server at boundaries and escalates to screenshot only when needed', async () => {
  let mode = 'clean';
  const server = http.createServer((_req, res) => {
    if (mode === 'clean') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><head><title>Live</title></head><body><h1>Ready</h1><button>Go</button></body></html>');
    } else if (mode === 'overlay') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body><div id="vite-error-overlay">SyntaxError: unexpected token</div></body></html>');
    } else {
      res.writeHead(500, { 'content-type': 'text/html' });
      res.end('<html><body>Internal Server Error</body></html>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/`;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step4-probe-'));
  const manager = createCodingSessionManager({
    defaultBaseDir: path.join(tmpRoot, 'ws'),
    dataDir: path.join(tmpRoot, 'data'),
  });
  try {
    const { session } = await manager.startSession({ workspaceId: 'ws_p4', title: 'Step 4 probe test' });
    manager.writeFile({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      path: 'index.html',
      content: '<!doctype html><html><body><h1>Hello</h1></body></html>\n',
    });

    let screenshotCalls = 0;
    const visualPreviewFn = async ({ url }) => {
      screenshotCalls += 1;
      return {
        ok: true,
        runner: 'playwright',
        url,
        screenshotDataUrl: 'data:image/jpeg;base64,/9j/stub',
        interactiveElements: [{ role: 'button', name: 'Go' }],
      };
    };

    // 1. Ordinary turn: skipped completely (no HTTP probe, no screenshot)
    const turnSkip = await manager.probeDevServerBoundary({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: baseUrl,
      boundary: 'turn',
      visualPreviewFn,
    });
    assert.equal(turnSkip.ok, true);
    assert.equal(turnSkip.skipped, true);
    assert.equal(turnSkip.screenshotEscalated, false);
    assert.equal(screenshotCalls, 0);

    // 2. Non-loopback URL blocked 400
    const ssrf = await manager.probeDevServerBoundary({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: 'http://169.254.169.254/latest/meta-data/',
      boundary: 'ship',
      visualPreviewFn,
    });
    assert.equal(ssrf.ok, false);
    assert.equal(ssrf.status, 400);
    assert.equal(screenshotCalls, 0);

    // 3. Clean UI commit boundary: deterministic HTTP/a11y passes -> NO Playwright screenshot
    const cleanProbe = await manager.probeDevServerBoundary({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: baseUrl,
      boundary: 'ship',
      visualPreviewFn,
    });
    assert.equal(cleanProbe.ok, true);
    assert.equal(cleanProbe.skipped, false);
    assert.equal(cleanProbe.deterministic.httpStatus, 200);
    assert.equal(cleanProbe.deterministic.nodeCount, 2);
    assert.equal(cleanProbe.screenshotEscalated, false);
    assert.equal(screenshotCalls, 0);

    // 4. Clean UI commit boundary with explicit visual confirmation request -> escalates to screenshot
    const visReq = await manager.probeDevServerBoundary({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: baseUrl,
      boundary: 'ship',
      needsVisualConfirmation: true,
      visualPreviewFn,
    });
    assert.equal(visReq.ok, true);
    assert.equal(visReq.screenshotEscalated, true);
    assert.equal(visReq.escalation.reason, 'visual_confirmation_requested');
    assert.equal(visReq.visualPreview.hasScreenshot, true);
    assert.equal(screenshotCalls, 1);

    // 5. Dev-server overlay failure -> deterministic check fails -> escalates to Playwright screenshot
    mode = 'overlay';
    const failProbe = await manager.probeDevServerBoundary({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: baseUrl,
      boundary: 'commit',
      visualPreviewFn,
    });
    assert.equal(failProbe.ok, false);
    assert.equal(failProbe.screenshotEscalated, true);
    assert.equal(failProbe.escalation.reason, 'deterministic_probe_failed');
    assert.equal(screenshotCalls, 2);

    // 6. runShipChecks integrates devServerUrl boundary probe automatically
    mode = 'clean';
    const ship = await manager.runShipChecks({
      workspaceId: 'ws_p4',
      sessionId: session.sessionId,
      devServerUrl: baseUrl,
    });
    assert.equal(ship.ok, true);
    assert.equal(ship.previewProbe?.ok, true);
    assert.equal(ship.previewProbe?.screenshotEscalated, false);
    assert.equal(screenshotCalls, 2);
  } finally {
    try { manager.dispose(); } catch {}
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
