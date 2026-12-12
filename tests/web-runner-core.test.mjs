import test from "node:test";
import assert from "node:assert/strict";
import {
  validatePublicWebUrl,
  extractReadableHtmlDocument,
  buildWebInteractiveApprovalRequest,
  nextWebCiteKey,
  formatWebCitationSource,
  classifyToolTraceKind,
  appendTraceStep,
} from "../web/lib/web-runner-core.mjs";

test("web-runner-core: strict SSRF validator blocks private/loopback/metadata/credential URLs", () => {
  const blocked = [
    "http://127.0.0.1:3000/secret",
    "http://localhost/admin",
    "http://169.254.169.254/latest/meta-data",
    "http://10.1.2.3/internal",
    "http://192.168.0.1/router",
    "http://172.16.5.4/svc",
    "http://metadata.google.internal/computeMetadata",
    "http://myhost.local/test",
    "file:///etc/passwd",
    "ftp://example.com/file",
    "https://user:pass@example.com/path",
  ];
  for (const u of blocked) {
    const res = validatePublicWebUrl(u);
    assert.equal(res.ok, false, `Expected blocked URL: ${u}`);
  }

  const good = validatePublicWebUrl("https://rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=1");
  assert.equal(good.ok, true);
  assert.equal(good.hostname, "rbi.org.in");

  const loopbackAllowed = validatePublicWebUrl("http://127.0.0.1:45123/page", { allowLoopbackForTest: true });
  assert.equal(loopbackAllowed.ok, true);
});

test("web-runner-core: extracts clean Markdown, links, and interactive controls from HTML", () => {
  const html = `
    <html>
      <head><title>RBI Circular Update</title><style>.x{color:red}</style></head>
      <body>
        <script>alert("xss")</script>
        <h1>Monetary Policy Committee</h1>
        <p>Repo rate remains unchanged at <strong>6.50%</strong>.</p>
        <a href="/press/mpc">Full Press Release</a>
        <form>
          <input name="search" type="text" placeholder="Search circular" />
          <button id="goBtn" type="submit">Go</button>
        </form>
      </body>
    </html>`;
  const out = extractReadableHtmlDocument(html, "https://rbi.org.in/news");
  assert.equal(out.title, "RBI Circular Update");
  assert.ok(!out.textMarkdown.includes("alert"));
  assert.match(out.textMarkdown, /# Monetary Policy Committee/);
  assert.match(out.textMarkdown, /Repo rate remains unchanged/);
  assert.ok(out.links.some(l => l.url === "https://rbi.org.in/press/mpc"));
  assert.ok(out.interactiveElements.some(el => el.tag === "input" && el.selector.includes("search")));
  assert.ok(out.interactiveElements.some(el => el.tag === "button" && el.selector === "#goBtn"));
});

test("web-runner-core: formats [W#] citations, approval payloads, and execution trace steps", () => {
  assert.equal(nextWebCiteKey([]), "W1");
  assert.equal(nextWebCiteKey([{ citeKey: "W1" }, { citeKey: "S1" }]), "W2");

  const cited = formatWebCitationSource({
    url: "https://ibps.in/notifications",
    title: "IBPS Calendar",
    text: "Dates released",
    runner: "http-fallback",
    existingSources: [{ citeKey: "S1" }],
  });
  assert.equal(cited.citeKey, "W1");
  assert.equal(cited.addedSources[0].category, "Web · Fetch");

  const appr = buildWebInteractiveApprovalRequest({
    callId: "c-web-1",
    args: { url: "https://example.com", action: "click", selector: "#next" },
    runtime: "express",
  });
  assert.equal(appr.kind, "mcp_write_approval");
  assert.equal(appr.pendingToolAction.category, "browser");

  assert.equal(classifyToolTraceKind("ws_gmail_search"), "workspace");
  assert.equal(classifyToolTraceKind("web_browse_extract"), "browser");
  assert.equal(classifyToolTraceKind("mcp__study__log"), "mcp");
  assert.equal(classifyToolTraceKind("search_kb_hybrid"), "kb");

  let trace = appendTraceStep([], { id: "t1", kind: "browser", toolName: "web_browse_extract", status: "running" });
  trace = appendTraceStep(trace, { id: "t1", kind: "browser", toolName: "web_browse_extract", status: "done", durationMs: 240, citeKeys: ["W1"] });
  assert.equal(trace.length, 1);
  assert.equal(trace[0].toolName, "web_browse_extract");
  assert.equal(trace[0].status, "done");
  assert.equal(trace[0].durationMs, 240);
});
