import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChromiumUnavailableError,
  createBrowserSessionRuntime,
  detectBrowserCapability,
  fetchPublicHtmlWithRedirectGuard,
  pruneStaleBrowserProfiles,
  runWebBrowseExtract,
  runWebInteractiveStep,
  runWebVisualPreview,
} from "../server-browser.mjs";
import { createLocalEdgeRouter } from "../server-edge.mjs";
import { isSafePreviewImageDataUrl } from "../web/lib/security-core.mjs";

test("server-browser: detects headless browser capability cleanly", () => {
  const cap = detectBrowserCapability();
  assert.ok(cap.browserRunner === "playwright" || cap.browserRunner === "http-fallback");
  assert.equal(typeof cap.browserRunner, "string");
});

test("server-browser: blocks SSRF redirects and enforces HITL approval on interactive steps", async t => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><head><title>SBI Mock Portal</title></head><body><h1>Notice Board</h1><p>Quant Mock 4 Live</p><button id='startBtn'>Start Test</button></body></html>");
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  // Reject loopback when allowLoopbackForTest is false
  await assert.rejects(
    () => runWebBrowseExtract({ url: `http://127.0.0.1:${port}/` }),
    /private|loopback/i
  );

  // Reject redirect to metadata IP even when test fixture allows loopback
  await assert.rejects(
    () =>
      fetchPublicHtmlWithRedirectGuard(`http://127.0.0.1:${port}/redirect-metadata`, {
        allowLoopbackForTest: true,
      }),
    /Blocked link-local|metadata/i
  );

  // Extract readable HTML from fixture
  const okRes = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/`, maxChars: 12000 },
    { allowLoopbackForTest: true }
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.title, "SBI Mock Portal");
  assert.match(okRes.textMarkdown, /Quant Mock 4 Live/);
  assert.ok(okRes.interactiveElements.some(el => el.selector === "#startBtn"));

  // Interactive step must reject without explicit approval
  await assert.rejects(
    () =>
      runWebInteractiveStep(
        {
          url: `http://127.0.0.1:${port}/`,
          action: "click",
          selector: "#startBtn",
          approved: false,
        },
        { allowLoopbackForTest: true }
      ),
    /approval/i
  );

  // Form submit must require submitConfirm === true even if approved === true
  await assert.rejects(
    () =>
      runWebInteractiveStep(
        {
          url: `http://127.0.0.1:${port}/`,
          action: "submit",
          selector: "#form1",
          approved: true,
          submitConfirm: false,
        },
        { allowLoopbackForTest: true }
      ),
    /submitConfirm/i
  );

  // P1 visual preview enforces SSRF and returns safe extraction metadata against allowed test fixture
  await assert.rejects(
    () => runWebVisualPreview({ url: `http://127.0.0.1:${port}/` }),
    /private|loopback/i
  );
  const previewRes = await runWebVisualPreview(
    { url: `http://127.0.0.1:${port}/`, maxChars: 2000 },
    { allowLoopbackForTest: true }
  );
  assert.equal(previewRes.ok, true);
  assert.equal(previewRes.title, "SBI Mock Portal");
  if (previewRes.screenshotDataUrl) {
    assert.equal(isSafePreviewImageDataUrl(previewRes.screenshotDataUrl), true);
  }
});

test("server-browser: rejects silent HTTP fallback unless allowHttpFallback is explicitly approved", async t => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><head><title>Fallback Check</title></head><body><p>Static HTML Body</p></body></html>");
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  const prevMode = process.env.AI_KB_BROWSER_MODE;
  process.env.AI_KB_BROWSER_MODE = "http-fallback";
  t.after(() => {
    if (prevMode === undefined) delete process.env.AI_KB_BROWSER_MODE;
    else process.env.AI_KB_BROWSER_MODE = prevMode;
  });

  await assert.rejects(
    () => runWebBrowseExtract({ url: `http://127.0.0.1:${port}/` }, { allowLoopbackForTest: true }),
    err => err instanceof ChromiumUnavailableError && err.status === 503 && err.canHttpFallback === true
  );

  const previewErr = await runWebVisualPreview({ url: `http://127.0.0.1:${port}/` }, { allowLoopbackForTest: true });
  assert.equal(previewErr.ok, false);
  assert.equal(previewErr.chromiumUnavailable, true);
  assert.equal(previewErr.httpFallbackAvailable, true);

  const approvedRes = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/`, allowHttpFallback: true },
    { allowLoopbackForTest: true }
  );
  assert.equal(approvedRes.ok, true);
  assert.equal(approvedRes.runner, "http-fallback");
  assert.match(approvedRes.textMarkdown, /Static HTML Body/);
});

test("server-browser: BrowserSessionRuntime persists/rehydrates via SQLite, dispatches privacy controls, and prunes stale profiles", async () => {
  const tmpProfiles = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-bsess-prof-"));
  const edge = createLocalEdgeRouter({ dbPath: ":memory:" });
  try {
    const rt1 = createBrowserSessionRuntime({
      profilesRoot: tmpProfiles,
      sessionStore: edge,
      idleTtlMs: 30_000,
    });
    const parked = await rt1.openOrParkSession({
      sessionId: "bsess-persist-1",
      runId: "run-77",
      workspaceId: "study",
      url: "https://example.org/signin",
      title: "Example Sign In",
      controller: "human",
      reason: "login_required",
    });
    assert.equal(parked.sessionId, "bsess-persist-1");
    assert.equal(parked.privacyMode, true);

    const privToggle = await rt1.dispatchLiveInput("bsess-persist-1", { type: "privacy", privacyMode: false });
    assert.equal(privToggle.ok, true);
    assert.equal(privToggle.privacyMode, false);

    const pingRes = await rt1.dispatchLiveInput("bsess-persist-1", { type: "ping" });
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.type, "pong");

    await rt1.dispose();

    // Second runtime attaches the same SQLite store and rehydrates the session
    const rt2 = createBrowserSessionRuntime({
      profilesRoot: tmpProfiles,
      sessionStore: edge,
    });
    const rehydrated = rt2.getSessionPublicState("bsess-persist-1");
    assert.ok(rehydrated);
    assert.equal(rehydrated.runId, "run-77");
    assert.equal(rehydrated.url, "https://example.org/signin");

    // Stale unreferenced profile cleanup
    const oldDir = path.join(tmpProfiles, "bsess-stale-old");
    const keepDir = path.join(tmpProfiles, "bsess-keep-dir");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(keepDir, { recursive: true });
    const oldTime = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldDir, oldTime, oldTime);
    const pruned = pruneStaleBrowserProfiles(tmpProfiles, 2 * 24 * 60 * 60 * 1000, new Set([keepDir]));
    assert.ok(pruned.includes(oldDir));
    assert.equal(fs.existsSync(oldDir), false);
    assert.equal(fs.existsSync(keepDir), true);

    await rt2.dispose();
  } finally {
    fs.rmSync(tmpProfiles, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("server-browser P1: isSafePreviewImageDataUrl rejects SVG/scripts/oversized URLs and accepts bounded JPEG data URLs", () => {
  assert.equal(isSafePreviewImageDataUrl("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD="), true);
  assert.equal(isSafePreviewImageDataUrl("data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+"), false);
  assert.equal(isSafePreviewImageDataUrl("https://evil.example/a.png"), false);
  assert.equal(isSafePreviewImageDataUrl("data:image/jpeg;base64," + "A".repeat(500000)), false);
});
