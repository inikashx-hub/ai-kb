import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  detectBrowserCapability,
  fetchPublicHtmlWithRedirectGuard,
  runWebBrowseExtract,
  runWebInteractiveStep,
  runWebVisualPreview,
} from "../server-browser.mjs";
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

test("server-browser P1: isSafePreviewImageDataUrl rejects SVG/scripts/oversized URLs and accepts bounded JPEG data URLs", () => {
  assert.equal(isSafePreviewImageDataUrl("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD="), true);
  assert.equal(isSafePreviewImageDataUrl("data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+"), false);
  assert.equal(isSafePreviewImageDataUrl("https://evil.example/a.png"), false);
  assert.equal(isSafePreviewImageDataUrl("data:image/jpeg;base64," + "A".repeat(500000)), false);
});

