import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { createRealtimeWebSearchExecutor } from "../server-web-search-mcp.mjs";

function buildFlatePdfBytes(pageStreams = []) {
  const parts = ["%PDF-1.4\n"];
  const chunks = [Buffer.from(parts[0], "latin1")];
  pageStreams.forEach((streamText, idx) => {
    const compressed = zlib.deflateSync(Buffer.from(streamText, "latin1"));
    const header = Buffer.from(
      `${idx + 1} 0 obj << /Length ${compressed.length} /Filter /FlateDecode >> stream\n`,
      "latin1"
    );
    const footer = Buffer.from("\nendstream endobj\n", "latin1");
    chunks.push(header, compressed, footer);
  });
  chunks.push(Buffer.from("%%EOF\n", "latin1"));
  return Buffer.concat(chunks);
}

test("server-web-search-mcp SBI PO Step 3: FlateDecode PDF circular cross-page table & DI chart extraction via loopback HTTP", async () => {
  const page1 = [
    "BT",
    "/F1 12 Tf",
    "1 0 0 1 72 750 Tm (RBI Master Circular Monetary Rates) Tj",
    "1 0 0 1 72 710 Tm (Instrument) Tj 1 0 0 1 250 710 Tm (Rate Pct) Tj 1 0 0 1 390 710 Tm (Status) Tj",
    "1 0 0 1 72 690 Tm (Policy Repo Rate) Tj 1 0 0 1 250 690 Tm (6.25%) Tj 1 0 0 1 390 690 Tm (Cut 25 bps) Tj",
    "1 0 0 1 72 670 Tm (SDF Rate) Tj 1 0 0 1 250 670 Tm (6.00%) Tj 1 0 0 1 390 670 Tm (Active) Tj",
    "ET",
  ].join("\n");
  const page2 = [
    "BT",
    "/F1 12 Tf",
    "1 0 0 1 72 710 Tm (Instrument) Tj 1 0 0 1 250 710 Tm (Rate Pct) Tj 1 0 0 1 390 710 Tm (Status) Tj",
    "1 0 0 1 72 690 Tm (MSF Rate) Tj 1 0 0 1 250 690 Tm (6.50%) Tj 1 0 0 1 390 690 Tm (LAF Upper) Tj",
    "1 0 0 1 72 630 Tm (DI Bar Graph: FY26 PSB Loan Disbursement Trend 14.8%) Tj",
    "ET",
  ].join("\n");
  const pdfBuf = buildFlatePdfBytes([page1, page2]);

  const htmlPage = `
    <!doctype html>
    <html>
      <head><title>SBI PO Mains PSL Caps & DI Set</title></head>
      <body>
        <main>
          <h1>Priority Sector Lending Revised Caps</h1>
          <table>
            <thead>
              <tr><th rowspan="2">Sector</th><th colspan="2">MSME Target Limits</th></tr>
              <tr><th>FY25 Cap</th><th>FY26 Cap</th></tr>
            </thead>
            <tbody>
              <tr><td>Micro Enterprises</td><td>7.5%</td><td>7.5%</td></tr>
              <tr><td>Weaker Sections</td><td>12.0%</td><td>12.0%</td></tr>
            </tbody>
          </table>
          <figure>
            <img alt="Pie Chart showing Sectoral PSL Share FY26 40% ANBC" src="/chart.png" />
            <figcaption>DI Chart: Sectoral ANBC Allocation FY26</figcaption>
          </figure>
        </main>
      </body>
    </html>`;

  const server = http.createServer((req, res) => {
    if (req.url === "/rbi-rates.pdf") {
      res.writeHead(200, { "Content-Type": "application/pdf" });
      res.end(pdfBuf);
      return;
    }
    if (req.url === "/psl-caps.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlPage);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const exec = createRealtimeWebSearchExecutor({
      allowLoopbackForTest: true,
      enableBrowserFallback: false,
      enableKbHybrid: false,
      enableAutoIndexBanking: false,
    });

    // Verify status resource advertises Step 3 capabilities
    const statusRes = exec.readResource("websearch://status");
    const statusJson = JSON.parse(statusRes.contents[0].text);
    assert.equal(statusJson.pipelineCapabilities.ladRagLayoutGraph, true);
    assert.equal(statusJson.pipelineCapabilities.lingDtCrossPageTables, true);
    assert.equal(statusJson.pipelineCapabilities.pdfCircularTableExtraction, true);
    assert.equal(statusJson.pipelineCapabilities.colPaliPagePatchIndex, true);

    // 1. Read FlateDecode PDF circular via real loopback HTTP fetch
    const pdfRes = await exec.executeTool("web_read_passage", {
      url: `${baseUrl}/rbi-rates.pdf`,
      focusQuery: "Policy Repo Rate MSF Rate",
      maxChars: 4000,
    });
    assert.equal(pdfRes.isError, undefined);
    assert.equal(pdfRes.structuredContent.mode, "http_pdf");
    assert.equal(pdfRes.structuredContent.tables?.length, 1);
    assert.deepEqual(pdfRes.structuredContent.tables?.[0].consolidatedFromPages, [1, 2]);
    assert.equal(pdfRes.structuredContent.tables?.[0].rowCount, 3);
    assert.match(pdfRes.content[0].text, /Policy Repo Rate \| 6\.25%/);
    assert.match(pdfRes.content[0].text, /MSF Rate \| 6\.50%/);
    assert.ok(
      pdfRes.structuredContent.colpaliPatches?.some(p => p.regionKind === "chart"),
      "PDF DI bar graph line should produce a ColPali chart patch"
    );

    // Second read hits cache and preserves layout/table metadata
    const pdfCached = await exec.executeTool("web_read_passage", {
      url: `${baseUrl}/rbi-rates.pdf`,
      focusQuery: "SDF Rate",
      maxChars: 4000,
    });
    assert.equal(pdfCached.structuredContent.mode, "http_pdf_cache");
    assert.equal(pdfCached.structuredContent.tables?.length, 1);

    // 2. Read HTML page with colspan/rowspan nested headers & DI chart figure
    const htmlRes = await exec.executeTool("web_read_passage", {
      url: `${baseUrl}/psl-caps.html`,
      focusQuery: "Micro Enterprises FY26 Cap",
      maxChars: 4000,
    });
    assert.equal(htmlRes.structuredContent.mode, "http_html");
    assert.equal(htmlRes.structuredContent.tables?.length, 1);
    assert.deepEqual(htmlRes.structuredContent.tables?.[0].headers, [
      "Sector",
      "MSME Target Limits / FY25 Cap",
      "MSME Target Limits / FY26 Cap",
    ]);
    assert.match(htmlRes.content[0].text, /Micro Enterprises \| 7\.5% \| 7\.5%/);
    assert.ok(htmlRes.structuredContent.colpaliPatches?.some(p => p.regionKind === "chart"));
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test("server-web-search-mcp SBI PO Step 4: executeVerifyClaims wires SemanticCite verdicts + batchEmbedTexts into applyKbShardDeltaImpl and auto-consolidates", async () => {
  const circularHtml = `
    <!doctype html>
    <html>
      <head><title>RBI/2026-27/205 Monetary Policy Repo Rate Circular</title></head>
      <body>
        <main>
          <h1>RBI/2026-27/205 Monetary Policy Update</h1>
          <p>The Reserve Bank of India Monetary Policy Committee kept the Policy Repo Rate unchanged at 6.00 percent effective 10 August 2026. Standing Deposit Facility (SDF) rate stands at 5.75 percent and MSF rate stands at 6.25 percent.</p>
        </main>
      </body>
    </html>`;

  const server = http.createServer((req, res) => {
    if (req.url === "/rbi-205.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(circularHtml);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const deltas = [];
  const consolidations = [];
  let embedCalls = 0;

  try {
    const exec = createRealtimeWebSearchExecutor({
      allowLoopbackForTest: true,
      enableBrowserFallback: false,
      enableKbHybrid: false,
      enableAutoIndexBanking: true,
      enableAutoConsolidate: true,
      promotionPolicy: {
        consolidateDeltaThreshold: 1,
        minAuthorityScore: 0.5,
      },
      embedTextsImpl: async texts => {
        embedCalls += 1;
        return texts.map((_, i) =>
          Array.from({ length: 256 }, (__, d) => Math.cos((d + i + 1) * 0.17))
        );
      },
      applyKbShardDeltaImpl: async delta => {
        deltas.push(delta);
        return { ok: true, epoch: deltas.length };
      },
      consolidateKbDeltasImpl: async opts => {
        consolidations.push(opts);
        return { ok: true };
      },
    });

    const statusJson = JSON.parse(exec.readResource("websearch://status").contents[0].text);
    assert.equal(statusJson.pipelineCapabilities.verifiedWebPromotionDeltaMem, true);
    assert.equal(statusJson.pipelineCapabilities.eraRagHyperplaneLshDelta, true);
    assert.equal(statusJson.pipelineCapabilities.autoConsolidateDeltaShards, true);
    assert.equal(statusJson.pipelineCapabilities.muveraFdeDeltaProjection, true);

    const verifyRes = await exec.executeTool("web_verify_claims", {
      claims: ["The Reserve Bank of India kept the Policy Repo Rate unchanged at 6.00 percent"],
      referenceUrls: [`${baseUrl}/rbi-205.html`],
    });
    assert.equal(verifyRes.isError, undefined);
    assert.ok(embedCalls >= 1, "batchEmbedTexts must be reused during promotion");
    assert.equal(deltas.length, 1, "Verified claim must write through to applyKbShardDeltaImpl");
    assert.equal(deltas[0].upserts.length, 1);
    const item = deltas[0].upserts[0];
    assert.equal(item.delta_layer, "web_verified_delta");
    assert.equal(item.verification_status, "supported");
    assert.equal(item.vec_dim, 256);
    assert.ok(item.muvera_fde?.sf);
    assert.match(item.lsh_signature, /^lsh:/);
    assert.ok(item.base_topic_key);
    assert.equal(consolidations.length, 1, "Delta threshold=1 must trigger consolidateKbDeltasImpl");
    assert.equal(verifyRes.structuredContent.kbPromotion?.promotedCount, 1);
    assert.equal(verifyRes.structuredContent.kbPromotion?.consolidated, true);
    assert.match(verifyRes.content[0].text, /MVCC promoted: 1 \(FDE:1\) \[consolidated v1\]/);

    // Regression: calling verify on a rejected coaching/contradicted hit must NOT invoke embedTextsImpl
    const prevEmbedCalls = embedCalls;
    const rejRes = await exec.executeTool("web_verify_claims", {
      claims: ["The Reserve Bank of India kept the Policy Repo Rate at 9.99 percent"],
      referenceUrls: [`${baseUrl}/rbi-205.html`],
    });
    assert.equal(rejRes.isError, undefined);
    assert.equal(embedCalls, prevEmbedCalls, "Rejected/contradicted hits must not waste batchEmbedTexts calls");
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test("server-web-search-mcp SBI PO Step 4 regression: blockedByRegressionGate preserves pendingDeltaCount and slabVersion", async () => {
  const circularHtml = `<!doctype html><html><head><title>RBI/2026-27/310 CRR Update</title></head><body><main><h1>RBI/2026-27/310 CRR Circular</h1><p>The Reserve Bank of India revised the Cash Reserve Ratio (CRR) to 4.00 percent effective 12 September 2026.</p></main></body></html>`;
  const server = http.createServer((req, res) => {
    if (req.url === "/rbi-310.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(circularHtml);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const exec = createRealtimeWebSearchExecutor({
      allowLoopbackForTest: true,
      enableBrowserFallback: false,
      enableKbHybrid: false,
      enableAutoIndexBanking: true,
      enableAutoConsolidate: true,
      promotionPolicy: { consolidateDeltaThreshold: 1, minAuthorityScore: 0.5 },
      applyKbShardDeltaImpl: async () => ({ ok: true, epoch: 1 }),
      consolidateKbDeltasImpl: async () => ({
        ok: false,
        blockedByRegressionGate: true,
        evalMode: "live_pipeline",
        gateFailures: ["Direct slab defect: low_trust_seo_in_slab:bad-1"],
        directDefects: ["low_trust_seo_in_slab:bad-1"],
        summaryLine: "CERB+PrismRAG Gate BLOCK | pass=90%",
      }),
    });
    const res = await exec.executeTool("web_verify_claims", {
      claims: ["The Reserve Bank of India revised the Cash Reserve Ratio (CRR) to 4.00 percent"],
      referenceUrls: [`${baseUrl}/rbi-310.html`],
    });
    assert.equal(res.isError, undefined);
    assert.equal(res.structuredContent.kbPromotion?.promotedCount, 1);
    assert.equal(res.structuredContent.kbPromotion?.consolidated, false);
    assert.equal(res.structuredContent.kbPromotion?.blockedByRegressionGate, true);
    assert.equal(res.structuredContent.kbPromotion?.consolidationReason, "blocked_by_regression_gate");
    assert.equal(res.structuredContent.kbPromotion?.evalMode, "live_pipeline");
    assert.deepEqual(res.structuredContent.kbPromotion?.gateFailures, ["Direct slab defect: low_trust_seo_in_slab:bad-1"]);
    assert.deepEqual(res.structuredContent.kbPromotion?.directDefects, ["low_trust_seo_in_slab:bad-1"]);
    assert.equal(res.structuredContent.kbPromotion?.summaryLine, "CERB+PrismRAG Gate BLOCK | pass=90%");
    assert.equal(res.structuredContent.kbPromotion?.pendingDeltaCount, 1);
    assert.equal(res.structuredContent.kbPromotion?.slabVersion, undefined);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test("web-search-mcp Step 5: executeWatchDelta writes bi-temporal supersession edges and invalidates stale caches", async () => {
  let version = 1;
  const server = http.createServer((req, res) => {
    if (req.url === "/rbi-rate.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (version === 1) {
        res.end(`<!doctype html><html><head><title>RBI Repo Rate 2025</title>
          <meta property="article:published_time" content="2025-02-07T00:00:00Z" /></head>
          <body><main><h1>RBI Monetary Policy Statement</h1>
          <p>Effective 2025-02-07, the RBI kept the Repo Rate at 6.50% and CRR at 4.50%.</p>
          </main></body></html>`);
      } else {
        res.end(`<!doctype html><html><head><title>RBI Repo Rate 2026</title>
          <meta property="article:published_time" content="2026-04-09T00:00:00Z" /></head>
          <body><main><h1>RBI Monetary Policy Statement</h1>
          <p>Effective 2026-04-09, the RBI revised the Repo Rate to 6.00% and CRR to 4.00%.</p>
          </main></body></html>`);
      }
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const targetUrl = `${baseUrl}/rbi-rate.html`;

  const mvccDeltas = [];
  try {
    const exec = createRealtimeWebSearchExecutor({
      allowLoopbackForTest: true,
      enableBrowserFallback: false,
      enableKbHybrid: false,
      enableAutoIndexBanking: true,
      enableCache: true,
      applyKbShardDeltaImpl: async delta => {
        mvccDeltas.push(delta);
        return { ok: true, epoch: mvccDeltas.length };
      },
    });

    // Verify status resource advertises Step 5 capabilities
    const statusObj = JSON.parse(exec.readResource("websearch://status").contents[0].text);
    assert.equal(statusObj.pipelineCapabilities.biTemporalFactVersioning, true);
    assert.equal(statusObj.pipelineCapabilities.deterministicStaleFactSupersession, true);
    assert.equal(statusObj.pipelineCapabilities.watchDeltaCacheInvalidation, true);

    // Prime passageCache with 2025 snapshot (Repo Rate 6.50%)
    const r1 = await exec.executeTool("web_read_passage", { url: targetUrl, maxChars: 2000 });
    assert.equal(r1.isError, undefined);
    assert.match(r1.structuredContent.passageText, /6\.50%/);

    // First watch delta ingests baseline 2025 facts (no supersession yet)
    const w1 = await exec.executeTool("web_watch_delta", { target: targetUrl, recencyDays: 30 });
    assert.equal(w1.isError, undefined);
    assert.equal(w1.structuredContent.supersessions?.edges?.length || 0, 0);

    // Update upstream page to 2026 rates (Repo Rate 6.00%, CRR 4.00%)
    version = 2;
    const w2 = await exec.executeTool("web_watch_delta", { target: targetUrl, recencyDays: 30 });
    assert.equal(w2.isError, undefined);
    const edges = w2.structuredContent.supersessions?.edges || [];
    assert.ok(edges.length >= 2, `Expected >=2 supersession edges (Repo Rate, CRR), got ${edges.length}`);

    const repoEdge = edges.find(e => e.factKey === "repo_rate:pct");
    assert.ok(repoEdge);
    assert.equal(repoEdge.old_value, "6.50%");
    assert.equal(repoEdge.new_value, "6.00%");
    assert.equal(repoEdge.valid_from, "2026-04-09");
    assert.ok(repoEdge.supersedes_id);

    // Ensure MVCC delta writes were non-destructive (zero deletes)
    for (const d of mvccDeltas) {
      assert.equal(Array.isArray(d.deletes) ? d.deletes.length : 0, 0, "Supersession must never delete old facts");
    }
    const allUpserts = mvccDeltas.flatMap(d => d.upserts || []);
    assert.ok(allUpserts.some(u => u.is_current === false && u.valid_to === "2026-04-09"));
    assert.ok(allUpserts.some(u => u.is_current === true && u.supersedes_id === repoEdge.supersedes_id));

    // Cache invalidation evicted stale cached entries & updated status stats
    assert.ok(w2.structuredContent.cacheInvalidation.passageEntriesInvalidated >= 1);
    assert.match(w2.content[0].text, /Bi-Temporal Fact Supersessions/);
    const afterStatus = JSON.parse(exec.readResource("websearch://status").contents[0].text);
    assert.ok(afterStatus.cacheStats.passages.invalidations >= 1);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test("web-search-mcp Step 5 regression: executeWatchDelta diffs directly against passageCache, invalidates by body text, and preserves fresh snapshot", async () => {
  let version = 1;
  let hitsToMain = 0;
  const server = http.createServer((req, res) => {
    if (req.url === "/rbi-direct-diff.html") {
      hitsToMain += 1;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (version === 1) {
        res.end(`<!doctype html><html><head><title>RBI Policy Feb 2025</title>
          <meta property="article:published_time" content="2025-02-07T00:00:00Z" /></head>
          <body><main><h1>Monetary Policy</h1>
          <p>Effective 2025-02-07, the RBI kept the Repo Rate at 6.50% and CRR at 4.50%.</p>
          </main></body></html>`);
      } else {
        res.end(`<!doctype html><html><head><title>RBI Policy Apr 2026</title>
          <meta property="article:published_time" content="2026-04-09T00:00:00Z" /></head>
          <body><main><h1>Monetary Policy</h1>
          <p>Effective 2026-04-09, the RBI revised the Repo Rate to 6.00% and CRR to 4.00%.</p>
          </main></body></html>`);
      }
      return;
    }
    if (req.url === "/generic-bulletin.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Weekly Banking Digest</title></head>
        <body><main><p>Summary notes: Policy Repo Rate stands at 6.50% and CRR stands at 4.50%.</p>
        </main></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const mainUrl = `${baseUrl}/rbi-direct-diff.html`;
  const digestUrl = `${baseUrl}/generic-bulletin.html`;

  try {
    const exec = createRealtimeWebSearchExecutor({
      allowLoopbackForTest: true,
      enableBrowserFallback: false,
      enableKbHybrid: false,
      enableAutoIndexBanking: true,
      enableCache: true,
      applyKbShardDeltaImpl: async () => ({ ok: true, epoch: 1 }),
    });

    // 1. Prime passageCache via web_read_passage ONLY (no prior web_watch_delta call)
    const rMain1 = await exec.executeTool("web_read_passage", { url: mainUrl, maxChars: 2000 });
    assert.equal(rMain1.isError, undefined);
    assert.equal(rMain1.structuredContent.publishedDate, "2025-02-07");
    assert.match(rMain1.structuredContent.passageText, /6\.50%/);

    // Prime a second page with a generic title ("Weekly Banking Digest") whose body mentions Repo Rate
    const rDigest = await exec.executeTool("web_read_passage", { url: digestUrl, maxChars: 2000 });
    assert.equal(rDigest.isError, undefined);

    // 2. Upstream updates directly to 2026 rates BEFORE any web_watch_delta was run
    version = 2;
    const w1 = await exec.executeTool("web_watch_delta", { target: mainUrl, recencyDays: 30 });
    assert.equal(w1.isError, undefined);
    const edges = w1.structuredContent.supersessions?.edges || [];
    assert.ok(edges.length >= 2, `Expected >=2 supersession edges from passageCache diff alone, got ${edges.length}`);
    const repoEdge = edges.find(e => e.factKey === "repo_rate:pct");
    assert.ok(repoEdge);
    assert.equal(repoEdge.old_value, "6.50%");
    assert.equal(repoEdge.new_value, "6.00%");
    assert.equal(repoEdge.older_date, "2025-02-07");
    assert.equal(repoEdge.valid_from, "2026-04-09");

    // 3. Both the stale mainUrl v1 AND the generic-title digestUrl (matched by fullMarkdown body text) are invalidated
    assert.ok(
      w1.structuredContent.cacheInvalidation.passageEntriesInvalidated >= 2,
      `Expected both stale mainUrl and body-matched digestUrl invalidated, got ${w1.structuredContent.cacheInvalidation.passageEntriesInvalidated}`
    );

    // 4. Subsequent web_read_passage on mainUrl serves the FRESH v2 snapshot from passageCache (no extra HTTP hit)
    const hitsBeforeCacheRead = hitsToMain;
    const rMain2 = await exec.executeTool("web_read_passage", { url: mainUrl, maxChars: 2000 });
    assert.equal(rMain2.isError, undefined);
    assert.equal(hitsToMain, hitsBeforeCacheRead, "Fresh v2 snapshot must remain cached in passageCache after watch_delta");
    assert.equal(rMain2.structuredContent.mode, "http_html_cache");
    assert.equal(rMain2.structuredContent.publishedDate, "2026-04-09");
    assert.match(rMain2.structuredContent.passageText, /6\.00%/);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

