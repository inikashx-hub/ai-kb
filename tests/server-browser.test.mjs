import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChromiumUnavailableError,
  clearShadowApiRoutes,
  createBrowserSessionRuntime,
  detectBrowserCapability,
  disposeAllWarmBrowsers,
  fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiWithRedirectGuard,
  getBrowserPoolStatus,
  getShadowRouteGraphStatus,
  listShadowApiRoutes,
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

test("server-browser Section 3: warm Chromium pool reuses browser contexts, preserves multi-step sessionId DOM/cookies, and dispatches native CDP inputs", async t => {
  const cap = detectBrowserCapability();
  if (cap.browserRunner !== "playwright" || !cap.executablePath) {
    t.skip("Headless Chromium binary unavailable in test environment");
    return;
  }

  t.after(async () => {
    await disposeAllWarmBrowsers();
  });

  const tmpProfiles = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-warm-sess-"));
  const rt = createBrowserSessionRuntime({
    profilesRoot: tmpProfiles,
    allowLoopbackForTest: true,
    idleTtlMs: 60_000,
  });
  t.after(async () => {
    await rt.dispose();
    fs.rmSync(tmpProfiles, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const srv = http.createServer((req, res) => {
    if (req.url === "/spa") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html>
          <head><title>Native CDP SPA</title></head>
          <body style="min-height: 2200px; padding: 24px;">
            <h1>SPA Step Test</h1>
            <input id="nameInput" type="text" placeholder="Candidate Name" style="width:220px;height:32px;" />
            <button id="applyBtn" type="button" style="width:120px;height:36px;">Apply</button>
            <div id="eventLog">idle</div>
            <div id="keyLog">nokey</div>
            <div id="scrollPos">0</div>
            <script>
              document.cookie = "session_step=seed";
              let count = 0;
              const btn = document.getElementById("applyBtn");
              const inp = document.getElementById("nameInput");
              const log = document.getElementById("eventLog");
              const klog = document.getElementById("keyLog");
              let sawPointer = false;
              let sawMouse = false;
              btn.addEventListener("pointerdown", () => { sawPointer = true; });
              btn.addEventListener("mousedown", () => { sawMouse = true; });
              btn.addEventListener("click", () => {
                count += 1;
                log.textContent = "clicked:" + count + ":ptr=" + sawPointer + ":mouse=" + sawMouse + ":val=" + inp.value + ":ck=" + document.cookie;
              });
              btn.addEventListener("dblclick", () => {
                log.textContent += ":dbl";
              });
              inp.addEventListener("keydown", e => {
                if (e.key === "Enter") klog.textContent = "enter-pressed:" + inp.value;
              });
              window.addEventListener("scroll", () => {
                document.getElementById("scrollPos").textContent = String(Math.round(window.scrollY));
              });
            </script>
          </body>
        </html>`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><head><title>Warm Pool Page</title></head><body><p>Hello Warm Chromium</p></body></html>");
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  // 1. Warm pool reuses browser across separate stateless browse calls via Target.createBrowserContext
  await disposeAllWarmBrowsers();
  const extract1 = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/warm`, includeScreenshot: false },
    { allowLoopbackForTest: true }
  );
  assert.equal(extract1.ok, true);
  assert.equal(extract1.runner, "playwright");

  const extract2 = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/warm`, includeScreenshot: false },
    { allowLoopbackForTest: true }
  );
  assert.equal(extract2.ok, true);
  assert.equal(extract2.reusedBrowser, true);
  const poolStats = getBrowserPoolStatus();
  assert.ok(poolStats.warmCount >= 1);
  assert.ok(poolStats.totalReuses >= 1);

  // 2. Multi-step sessionId continuity + Native CDP fill/click/dblclick/press/scroll
  const sessStart = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/spa`, keepSession: true },
    { allowLoopbackForTest: true, sessionRuntime: rt }
  );
  assert.equal(sessStart.ok, true);
  assert.ok(sessStart.sessionId);
  assert.ok(sessStart.interactiveElements.some(el => el.bounds && el.bounds.width > 0));

  const fillRes = await runWebInteractiveStep(
    {
      url: `http://127.0.0.1:${port}/spa`,
      sessionId: sessStart.sessionId,
      action: "fill",
      selector: "#nameInput",
      value: "Aarav",
      approved: true,
    },
    { allowLoopbackForTest: true, sessionRuntime: rt }
  );
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.inputDispatch, "native_cdp");
  assert.equal(fillRes.reusedLivePage, true);
  assert.equal(fillRes.sessionId, sessStart.sessionId);

  const pressRes = await runWebInteractiveStep(
    {
      url: `http://127.0.0.1:${port}/spa`,
      sessionId: sessStart.sessionId,
      action: "press",
      selector: "#nameInput",
      key: "Enter",
      approved: true,
    },
    { allowLoopbackForTest: true, sessionRuntime: rt }
  );
  assert.equal(pressRes.ok, true);
  assert.match(pressRes.textMarkdown, /enter-pressed:Aarav/);

  const clickRes = await runWebInteractiveStep(
    {
      url: `http://127.0.0.1:${port}/spa`,
      sessionId: sessStart.sessionId,
      action: "click",
      selector: "#applyBtn",
      approved: true,
    },
    { allowLoopbackForTest: true, sessionRuntime: rt }
  );
  assert.equal(clickRes.ok, true);
  assert.equal(clickRes.inputDispatch, "native_cdp");
  assert.match(clickRes.textMarkdown, /clicked:1:ptr=true:mouse=true:val=Aarav:ck=session_step=seed/);

  const scrollRes = await runWebInteractiveStep(
    {
      url: `http://127.0.0.1:${port}/spa`,
      sessionId: sessStart.sessionId,
      action: "scroll",
      deltaY: 420,
      approved: true,
    },
    { allowLoopbackForTest: true, sessionRuntime: rt }
  );
  assert.equal(scrollRes.ok, true);
  assert.equal(scrollRes.inputDispatch, "native_cdp");
  assert.doesNotMatch(scrollRes.textMarkdown, /^0$/m);
});

test("server-browser: Unbrowse Shadow API enforces SSRF guards, replays cached routes, and falls back on drift", async t => {
  let apiMode = "ok";
  let htmlHits = 0;
  let apiHits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === "/api/ssrf-hop") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
      res.end();
      return;
    }
    if (req.url === "/api/v1/portal-feed") {
      apiHits += 1;
      if (apiMode === "drift-500") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "backend drifted" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ notices: [{ id: 10, title: "IBPS PO Mains Scorecard Live" }] }));
      return;
    }
    htmlHits += 1;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><title>Portal Feed</title></head><body>
        <h1>Portal Feed</h1>
        <div id="feed">Loading...</div>
        <script>
          fetch('/api/v1/portal-feed', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
            .then(r => r.json())
            .then(d => { document.getElementById('feed').textContent = d.notices[0].title; });
        </script>
      </body></html>`);
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  const wsId = `ws-shadow-${Date.now()}`;
  t.after(() => {
    clearShadowApiRoutes(wsId);
  });

  // 1. Direct shadow replay helper blocks SSRF redirects
  await assert.rejects(
    () =>
      fetchShadowApiWithRedirectGuard(
        { endpointUrl: `http://127.0.0.1:${port}/api/ssrf-hop`, method: "GET", safeHeaders: {} },
        { allowLoopbackForTest: true }
      ),
    /Blocked link-local|metadata/i
  );

  const cap = detectBrowserCapability();
  if (cap.browserRunner !== "playwright" || !cap.executablePath) return;
  t.after(() => disposeAllWarmBrowsers());

  // 2. Pass 1 (Discovery): Playwright navigates and passively learns /api/v1/portal-feed
  const firstRes = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/portal`, workspaceId: wsId, allowHttpFallback: true },
    { allowLoopbackForTest: true }
  );
  assert.equal(firstRes.ok, true);
  assert.equal(firstRes.runner, "playwright");
  assert.ok(Array.isArray(firstRes.learnedShadowRoutes) && firstRes.learnedShadowRoutes.length >= 1);
  assert.equal(listShadowApiRoutes(wsId).length >= 1, true);
  assert.equal(getShadowRouteGraphStatus(wsId).active >= 1, true);
  const htmlHitsAfterFirst = htmlHits;

  // 3. Pass 2 (Path 1 Fast Replay): Replays shadow API directly without requesting HTML page
  const secondRes = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/portal`, workspaceId: wsId, allowHttpFallback: true },
    { allowLoopbackForTest: true }
  );
  assert.equal(secondRes.ok, true);
  assert.equal(secondRes.runner, "shadow-api");
  assert.equal(secondRes.cacheHit, true);
  assert.match(secondRes.textMarkdown, /IBPS PO Mains Scorecard Live/);
  assert.equal(htmlHits, htmlHitsAfterFirst);
  assert.ok(apiHits >= 2);

  // 4. Pass 3 (Path 3 Drift Circuit-Breaker): When API drifts (500), auto-marks drifted & falls back to Chromium
  apiMode = "drift-500";
  const thirdRes = await runWebBrowseExtract(
    { url: `http://127.0.0.1:${port}/portal`, workspaceId: wsId, allowHttpFallback: true },
    { allowLoopbackForTest: true }
  );
  assert.equal(thirdRes.ok, true);
  assert.equal(thirdRes.runner, "playwright");
  assert.ok(htmlHits > htmlHitsAfterFirst);
  assert.equal(getShadowRouteGraphStatus(wsId).drifted >= 1, true);
});

