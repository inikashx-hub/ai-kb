import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TAKEOVER_VIEWPORT_WIDTH,
  TAKEOVER_VIEWPORT_HEIGHT,
  normalizeCanvasPointerCoordinates,
  isSensitiveBrowserField,
  sanitizeTakeoverControlMessage,
  buildHttpFallbackApprovalRequest,
  normalizePersistentBrowserSessionRecord,
} from '../web/lib/browser-stream-core.mjs';

test('normalizeCanvasPointerCoordinates maps CSS client coordinates to viewport pixels cleanly', () => {
  const pt = normalizeCanvasPointerCoordinates({
    clientX: 420,
    clientY: 310,
    rectLeft: 100,
    rectTop: 50,
    rectWidth: 640,
    rectHeight: 380,
    viewportWidth: TAKEOVER_VIEWPORT_WIDTH,
    viewportHeight: TAKEOVER_VIEWPORT_HEIGHT,
  });
  assert.equal(pt.x, 640);
  assert.equal(pt.y, 520);

  const clampedHigh = normalizeCanvasPointerCoordinates({
    clientX: 2000,
    clientY: 2000,
    rectLeft: 0,
    rectTop: 0,
    rectWidth: 640,
    rectHeight: 380,
  });
  assert.equal(clampedHigh.x, TAKEOVER_VIEWPORT_WIDTH - 1);
  assert.equal(clampedHigh.y, TAKEOVER_VIEWPORT_HEIGHT - 1);

  const clampedLow = normalizeCanvasPointerCoordinates({
    clientX: -50,
    clientY: -10,
    rectLeft: 0,
    rectTop: 0,
    rectWidth: 640,
    rectHeight: 380,
  });
  assert.equal(clampedLow.x, 0);
  assert.equal(clampedLow.y, 0);
});

test('isSensitiveBrowserField detects password, OTP, card CVV, and ignores normal inputs', () => {
  assert.equal(isSensitiveBrowserField({ type: 'password', name: 'pwd' }), true);
  assert.equal(isSensitiveBrowserField({ type: 'text', autocomplete: 'one-time-code' }), true);
  assert.equal(isSensitiveBrowserField({ type: 'text', name: 'cc_cvv', autocomplete: 'cc-csc' }), true);
  assert.equal(isSensitiveBrowserField({ type: 'text', placeholder: 'Enter verification code' }), true);
  assert.equal(isSensitiveBrowserField({ type: 'search', name: 'q', placeholder: 'Search docs' }), false);
  assert.equal(isSensitiveBrowserField(null), false);
});

test('sanitizeTakeoverControlMessage validates pointer, keyboard, masked input, nav, and privacy frames', () => {
  const mouse = sanitizeTakeoverControlMessage({
    type: 'mouse',
    subtype: 'mousePressed',
    x: 215,
    y: 120,
    button: 'left',
    clickCount: 1,
  });
  assert.equal(mouse.ok, true);
  assert.equal(mouse.type, 'mouse');
  assert.equal(mouse.button, 'left');
  assert.equal(mouse.clickCount, 1);

  const move = sanitizeTakeoverControlMessage({ type: 'mouse', subtype: 'mouseMoved', x: 9999, y: 10, button: 'left' });
  assert.equal(move.ok, true);
  assert.equal(move.x, TAKEOVER_VIEWPORT_WIDTH - 1);
  assert.equal(move.button, 'none');

  const key = sanitizeTakeoverControlMessage({ type: 'key', subtype: 'keyDown', key: 'Enter', code: 'Enter', keyCode: 13 });
  assert.equal(key.ok, true);
  assert.equal(key.windowsVirtualKeyCode, 13);

  const masked = sanitizeTakeoverControlMessage({ type: 'masked_input', text: 'hunter2', pressEnter: true });
  assert.equal(masked.ok, true);
  assert.equal(masked.pressEnter, true);

  const emptyMasked = sanitizeTakeoverControlMessage({ type: 'masked_input', text: '' });
  assert.equal(emptyMasked.ok, false);

  const badNav = sanitizeTakeoverControlMessage({ type: 'nav', action: 'eval_js' });
  assert.equal(badNav.ok, false);

  const goodNav = sanitizeTakeoverControlMessage({ type: 'nav', action: 'reload' });
  assert.equal(goodNav.ok, true);
  assert.equal(goodNav.action, 'reload');

  const priv = sanitizeTakeoverControlMessage({ type: 'privacy', privacyMode: false });
  assert.equal(priv.ok, true);
  assert.equal(priv.privacyMode, false);
});

test('buildHttpFallbackApprovalRequest builds explicit HITL approval payload with allowHttpFallback=true', () => {
  const req = buildHttpFallbackApprovalRequest({
    approvalId: 'appr-1',
    callId: 'call-1',
    args: { url: 'https://example.com/portal', maxChars: 8000 },
    reason: 'chrome_binary_not_found',
    errorDetail: 'Chromium binary not installed',
    runtime: 'express',
  });
  assert.equal(req.kind, 'mcp_write_approval');
  assert.equal(req.approvalCategory, 'browser_http_fallback');
  assert.equal(req.pendingToolAction.category, 'browser_http_fallback');
  assert.equal(req.pendingToolAction.toolName, 'web_browse_extract');
  assert.equal(req.pendingToolAction.args.allowHttpFallback, true);
  assert.equal(req.pendingToolAction.args.url, 'https://example.com/portal');
});

test('normalizePersistentBrowserSessionRecord normalizes SQLite snake_case and camelCase rows', () => {
  const norm = normalizePersistentBrowserSessionRecord({
    session_id: 'bsess-test-1',
    workspace_id: 'work',
    run_id: 'run-9',
    url: 'https://portal.example/login',
    title: 'Portal Login',
    controller: 'human',
    privacy_mode: 1,
    runner: 'playwright',
    interactive_elements_json: JSON.stringify([{ somId: 1, role: 'textbox', selector: '#user' }]),
    expires_at_ms: 9999999999999,
  });
  assert.equal(norm.sessionId, 'bsess-test-1');
  assert.equal(norm.workspaceId, 'work');
  assert.equal(norm.controller, 'human');
  assert.equal(norm.privacyMode, true);
  assert.equal(norm.interactiveElements.length, 1);
  assert.equal(norm.interactiveElements[0].somId, 1);
  assert.equal(normalizePersistentBrowserSessionRecord({}), null);

  const noisyElements = [null, 'bad', 42, ['nested'], ...Array.from({ length: 220 }, (_, i) => ({ somId: i }))];
  const capped = normalizePersistentBrowserSessionRecord({
    sessionId: 'bsess-cap',
    interactiveElements: noisyElements,
  });
  assert.equal(capped.interactiveElements.length, 200);
  assert.equal(capped.interactiveElements[0].somId, 0);
  assert.equal(capped.interactiveElements[199].somId, 199);

  const safePt = normalizeCanvasPointerCoordinates({
    clientX: 640,
    clientY: 380,
    rectWidth: Number.POSITIVE_INFINITY,
    rectHeight: Number.POSITIVE_INFINITY,
    viewportWidth: Number.POSITIVE_INFINITY,
    viewportHeight: Number.POSITIVE_INFINITY,
  });
  assert.equal(safePt.x, 640);
  assert.equal(safePt.y, 380);
});
