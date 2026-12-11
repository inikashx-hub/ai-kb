import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker, {
  WorkspaceDO,
  collectGeminiKeys,
  resolveThinkingLevelForModel,
} from "../workers/worker-workspace/worker.mjs";
import workerB2 from "../workers/worker-b2/worker.mjs";

function createTestHarness({ geminiHandler, pagesHandler } = {}) {
  const db = new DatabaseSync(":memory:");
  const pendingWaitUntil = [];
  const wsEvents = [];
  const mockSockets = [
    {
      send(msg) {
        wsEvents.push(JSON.parse(msg));
      },
      deserializeAttachment() {
        return { clientId: "other-tab" };
      },
      close() {},
    },
  ];
  let nextAlarmMs = null;

  const kvStore = new Map();
  const mockKv = {
    async getWithMetadata(key) {
      const entry = kvStore.get(key);
      if (!entry) return { value: null, metadata: null };
      return { value: entry.value.slice(0), metadata: { ...entry.metadata } };
    },
    async put(key, value, opts = {}) {
      const buf = value instanceof ArrayBuffer
        ? value.slice(0)
        : new TextEncoder().encode(String(value)).buffer;
      kvStore.set(key, { value: buf, metadata: opts.metadata || {} });
    },
    async delete(key) {
      kvStore.delete(key);
    },
  };

  const b2Bucket = new Map();
  const b2Env = {
    B2_ENDPOINT: "s3.us-west-004.backblazeb2.com",
    B2_BUCKET: "ai-kb-vault-test",
    B2_KEY_ID: "b2-key",
    B2_APP_KEY: "b2-secret",
    VAULT_SECRET: "shared-vault-secret",
    KB_CACHE: mockKv,
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") {
        b2Bucket.set(url, {
          body: new Uint8Array(init.body),
          contentType: init.headers.get("content-type") || "application/json",
          etag: "\"b2-etag\"",
        });
        return new Response(null, { status: 200, headers: { ETag: "\"b2-etag\"" } });
      }
      if (init.method === "DELETE") {
        b2Bucket.delete(url);
        return new Response(null, { status: 204 });
      }
      if (init.method === "GET") {
        const hit = b2Bucket.get(url);
        if (!hit) return new Response("Not Found", { status: 404 });
        return new Response(hit.body, {
          status: 200,
          headers: {
            "Content-Type": hit.contentType,
            "Content-Length": String(hit.body.byteLength),
            "ETag": hit.etag,
          },
        });
      }
      return new Response("Method Not Allowed", { status: 405 });
    },
  };

  const doCtx = {
    storage: {
      sql: {
        exec(query, ...params) {
          if (params.length === 0 && !/^\s*SELECT\b/i.test(query)) {
            db.exec(query);
            return { toArray: () => [] };
          }
          const stmt = db.prepare(query);
          if (/^\s*SELECT\b/i.test(query)) {
            const rows = stmt.all(...params);
            return { toArray: () => rows };
          }
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm(ms) {
        nextAlarmMs = ms;
      },
    },
    waitUntil(p) {
      pendingWaitUntil.push(Promise.resolve(p));
    },
    blockConcurrencyWhile(fn) {
      return fn();
    },
    getWebSockets() {
      return mockSockets;
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: "ws-secret-9999",
    VAULT_SECRET: "shared-vault-secret",
    GEMINI_API_KEY: "AIzaTestKeyPrimary",
    GEMINI_API_KEY_1: "AQ.VertexExpressKey",
    PAGES_ORIGIN: "https://inikashx-hub.github.io/ai-kb",
    B2_VAULT: {
      fetch: (req) => workerB2.fetch(req, b2Env, { waitUntil: (p) => pendingWaitUntil.push(Promise.resolve(p)) }),
    },
    __FETCH_GEMINI: geminiHandler || (async () => makeSseResponse(["Default reply"])),
    __FETCH_PAGES: pagesHandler || (async () => new Response("Pages Mock", { status: 200 })),
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName(name) {
      return name;
    },
    get() {
      return {
        fetch: (req) => doInstance.fetch(req),
      };
    },
  };

  return {
    env,
    doInstance,
    b2Bucket,
    kvStore,
    wsEvents,
    getNextAlarmMs: () => nextAlarmMs,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

function makeSseResponse(textChunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of textChunks) {
        const payload = JSON.stringify({ candidates: [{ content: { parts: [{ text: chunk }] } }] });
        controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("Worker 1 helpers collect deduplicated Gemini keys and clamp thinking levels safely", () => {
  const keys = collectGeminiKeys({
    GEMINI_API_KEY: "k1, k2",
    GEMINI_API_KEYS: "k2\n'k3'",
    GEMINI_API_KEY_2: "k5",
    GEMINI_API_KEY_1: "k4",
  });
  assert.deepEqual(keys, ["k1", "k2", "k3", "k4", "k5"]);
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-4-hydrogen"), "LOW");
});

test("Worker 1: enforces Bearer auth (fail-closed 503/401), strict CORS, public health, and Pages passthrough", async () => {
  const { env } = createTestHarness({
    pagesHandler: async (url) => new Response(`Fetched:${url}`, { status: 200 }),
  });

  // 1. Public health
  const health = await worker.fetch(new Request("https://ai-kb.inikashx.workers.dev/api/edge/health"), env);
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.geminiConfigured, true);
  assert.equal(healthJson.vaultConfigured, true);

  // 2. Pages & Workers Static Assets passthrough
  const page = await worker.fetch(new Request("https://ai-kb.inikashx.workers.dev/"), env);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "Fetched:https://inikashx-hub.github.io/ai-kb/index.html");

  const assetsPage = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/web/app.js"),
    {
      ...env,
      ASSETS: {
        fetch: async (req) => new Response(`Asset:${new URL(req.url).pathname}`, { status: 200 }),
      },
    }
  );
  assert.equal(assetsPage.status, 200);
  assert.equal(await assetsPage.text(), "Asset:/web/app.js");

  // 3. Fail-closed 503 if WORKSPACE_AUTH_SECRET missing
  const r503 = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/state"),
    { ...env, WORKSPACE_AUTH_SECRET: "" }
  );
  assert.equal(r503.status, 503);

  // 4. Reject bad token + omit untrusted Origin CORS
  const r401 = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", {
      headers: {
        Origin: "https://attacker.invalid",
        Authorization: "Bearer wrong-token",
      },
    }),
    env
  );
  assert.equal(r401.status, 401);
  assert.equal(r401.headers.get("Access-Control-Allow-Origin"), null);

  // 5. Authorized request with allowed Origin reflects Origin cleanly
  const r200 = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", {
      headers: {
        Origin: "https://inikashx-hub.github.io",
        Authorization: "Bearer ws-secret-9999",
      },
    }),
    env
  );
  assert.equal(r200.status, 200);
  assert.equal(r200.headers.get("Access-Control-Allow-Origin"), "https://inikashx-hub.github.io");
});

test("Worker 1 DO: syncs workspace with optimistic revision conflicts, pins threads, offloads >10KB artifacts & notes to Worker 2 Vault", async () => {
  const { env, kvStore, wsEvents, flush } = createTestHarness();
  const authHdr = {
    Authorization: "Bearer ws-secret-9999",
    "Content-Type": "application/json",
  };

  const largeHtml = "<div>" + "A".repeat(11_000) + "</div>";
  const sync1 = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/sync", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({
        baseRevision: 0,
        clientId: "tab-1",
        instructions: "Teach SBI PO depth",
        projectMemory: "- Check denominators first",
        btwEphemeral: true,
        customNotes: [{ id: "n1", title: "Ratio Note", subject: "Quant", content: "Base first" }],
        threads: [
          { id: "thread-coordinator", title: "Coordinator", role: "coordinator", status: "idle", nodes: [] },
          { id: "w-1", title: "Adjectives", role: "worker", status: "idle", pinned: false, nodes: [] },
          { id: "w-2", title: "Syllogisms", role: "worker", status: "idle", pinned: false, nodes: [] },
        ],
        artifacts: [{ id: "art-big-1", title: "Interactive Table", type: "html", content: largeHtml }],
      }),
    }),
    env
  );
  assert.equal(sync1.status, 200);
  const s1Json = await sync1.json();
  assert.equal(s1Json.revision, 1);
  await flush();

  // Verify WebSocket broadcast and Vault offload (notes + >10KB artifact)
  assert.equal(wsEvents.some((e) => e.type === "workspace_sync" && e.revision === 1), true);
  assert.equal(kvStore.has("b2:workspace/notes.json"), true);
  assert.equal(kvStore.has("b2:workspace/artifacts/art-big-1.html"), true);

  // Stale baseRevision (0 < 1) triggers 409 conflict
  const stale = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/sync", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({ baseRevision: 0, instructions: "Overwrite attempt" }),
    }),
    env
  );
  assert.equal(stale.status, 409);
  const staleJson = await stale.json();
  assert.equal(staleJson.serverRevision, 1);

  // Pin w-2 and verify state lists pinned worker ahead of unpinned worker
  const pinResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/threads/w-2/pin", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({ pinned: true }),
    }),
    env
  );
  assert.equal(pinResp.status, 200);
  const stateResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", { headers: authHdr }),
    env
  );
  const state = await stateResp.json();
  assert.equal(state.threads[0].id, "w-2");
  assert.equal(state.threads[0].pinned, true);
  assert.equal(state.btwEphemeral, true);

  // Mint ephemeral single-use WS ticket
  const ticketResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/ws-ticket", {
      method: "POST",
      headers: authHdr,
    }),
    env
  );
  assert.equal(ticketResp.status, 200);
  const ticketJson = await ticketResp.json();
  assert.match(ticketJson.ticket, /^wst-/);
});

test("Worker 1 DO: background Gemini job falls back on primary error, updates SQLite thread, extracts <kb-memory> & [TRACK], and supports cancel", async () => {
  const seenUrls = [];
  const { env, kvStore, flush } = createTestHarness({
    geminiHandler: async (url) => {
      seenUrls.push(url);
      if (url.includes("gemini-4-hydrogen")) {
        return new Response("Overloaded", { status: 503 });
      }
      return makeSseResponse([
        "Latin -ior adjectives take 'to' [S1].\n",
        "<kb-memory>\n- Senior and preferable always take 'to'.\n</kb-memory>\n",
        "[TRACK | Subject: English | Topic: Adjectives | Platform: Tutor | Error: Conceptual | Action: Pair with 'to']",
      ]);
    },
  });

  const authHdr = {
    Authorization: "Bearer ws-secret-9999",
    "Content-Type": "application/json",
  };

  // Seed thread first
  await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/sync", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({
        threads: [
          {
            id: "w-adj",
            title: "Adjectives",
            role: "worker",
            status: "running",
            nodes: [
              { id: "u1", role: "user", text: "Explain senior than" },
              { id: "m1", role: "model", parentId: "u1", text: "Running...", isStreaming: true },
            ],
          },
        ],
      }),
    }),
    env
  );

  // Enqueue job
  const jobCreate = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/project/jobs", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({
        clientJobId: "job-adj-001",
        threadId: "w-adj",
        targetNodeId: "m1",
        kind: "chat",
        primaryModel: "gemini-4-hydrogen",
        fallbackModels: ["gemini-3.8-flash"],
        thinkingLevel: "XHIGH",
        messages: [{ role: "user", text: "Explain senior than" }],
      }),
    }),
    env
  );
  assert.equal(jobCreate.status, 202);
  await flush();

  // Check completed job status and fallback metadata
  const jobGet = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/project/jobs/job-adj-001", { headers: authHdr }),
    env
  );
  const jobJson = await jobGet.json();
  assert.equal(jobJson.status, "done");
  assert.equal(jobJson.modelUsed, "gemini-3.8-flash");
  assert.equal(jobJson.fallbackFrom, "gemini-4-hydrogen");
  assert.equal(jobJson.effectiveThinkingLevel, "HIGH");
  assert.match(jobJson.text, /Latin -ior adjectives/);
  assert.equal(seenUrls.some((u) => u.includes("gemini-3.8-flash")), true);

  // Thread moved to ready_review, shared memory updated, notifications populated, and [TRACK] written to Vault
  const stateResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", { headers: authHdr }),
    env
  );
  const state = await stateResp.json();
  assert.equal(state.threads[0].status, "ready_review");
  assert.match(state.projectMemory, /Senior and preferable always take 'to'/);
  assert.equal(state.notifications.length, 1);
  assert.equal(state.notifications[0].read, false);
  assert.equal(kvStore.has("b2:workspace/tracks.json"), true);

  // Mark notifications read
  await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/notifications/read", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({}),
    }),
    env
  );
  const stateAfterRead = await (
    await worker.fetch(new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", { headers: authHdr }), env)
  ).json();
  assert.equal(stateAfterRead.notifications[0].read, true);

  // Cancel job path
  let abortSeen = false;
  env.__FETCH_GEMINI = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        abortSeen = true;
        reject(new Error("Aborted"));
      });
    });

  const cCreate = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/project/jobs", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({
        clientJobId: "job-cancel-1",
        kind: "synthesize",
        promptText: "Synthesize study progress",
      }),
    }),
    env
  );
  assert.equal(cCreate.status, 202);
  const cResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/project/jobs/job-cancel-1/cancel", {
      method: "POST",
      headers: authHdr,
    }),
    env
  );
  const cJson = await cResp.json();
  assert.equal(cJson.status, "cancelled");
  assert.equal(abortSeen, true);
  await flush();
});

test("Worker 1 DO: alarm reminders, XSS-safe /s/<token> shares, and scheduled daily brief + B2 snapshot", async () => {
  const { env, doInstance, kvStore, getNextAlarmMs, flush } = createTestHarness({
    geminiHandler: async () => makeSseResponse(["## Daily Cron Brief\n1. Drill Latinate comparatives."]),
    pagesHandler: async () => new Response("# Hot Core\nKey facts here.", { status: 200 }),
  });

  const authHdr = {
    Authorization: "Bearer ws-secret-9999",
    "Content-Type": "application/json",
  };

  // 1. Schedule a reminder and trigger DO alarm when due
  const remResp = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/reminders", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({ threadId: "w-ratio", message: "Review Ratio traps", delayMs: 60_000 }),
    }),
    env
  );
  assert.equal(remResp.status, 201);
  const remJson = await remResp.json();
  assert.ok(getNextAlarmMs() > Date.now());

  // Move fire_at_ms into the past to simulate alarm trigger time
  doInstance.sql.exec("UPDATE reminders SET fire_at_ms = ? WHERE id = ?", Date.now() - 1000, remJson.reminder.id);
  await doInstance.alarm();

  const stateWithAlarm = await (
    await worker.fetch(new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", { headers: authHdr }), env)
  ).json();
  assert.equal(stateWithAlarm.reminders.length, 0);
  assert.equal(stateWithAlarm.notifications.some((n) => n.kind === "reminder" && n.body === "Review Ratio traps"), true);

  // 2. Create share link with untrusted XSS payload + HTML artifact, verify CSP & escaping on /s/<token>
  const shareCreate = await worker.fetch(
    new Request("https://ai-kb.inikashx.workers.dev/api/edge/shares", {
      method: "POST",
      headers: authHdr,
      body: JSON.stringify({
        thread: {
          id: "w-xss",
          title: "Trap <script>alert(1)</script>",
          role: "worker",
          nodes: [
            { role: "user", text: "<img src=x onerror=alert(2)>" },
            { role: "model", text: '<kb-artifact title="Chart" type="html"><p>Safe card</p></kb-artifact>' },
          ],
        },
      }),
    }),
    env
  );
  assert.equal(shareCreate.status, 201);
  const shareInfo = await shareCreate.json();
  await flush();

  const publicShareHtmlResp = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev${shareInfo.sharePath}`),
    env
  );
  assert.equal(publicShareHtmlResp.status, 200);
  assert.match(publicShareHtmlResp.headers.get("Content-Security-Policy") || "", /default-src 'none'/);
  const html = await publicShareHtmlResp.text();
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<iframe sandbox="" referrerpolicy="no-referrer" srcdoc=/);

  const publicShareJsonResp = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev${shareInfo.sharePath}?format=json`),
    env
  );
  assert.equal(publicShareJsonResp.status, 200);
  const snapJson = await publicShareJsonResp.json();
  assert.equal(snapJson.schema, "ai-kb-share-v1");

  // Delete share -> public route returns 404
  const delShare = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/shares/${shareInfo.token}`, {
      method: "DELETE",
      headers: authHdr,
    }),
    env
  );
  assert.equal(delShare.status, 200);
  const deletedView = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev${shareInfo.sharePath}`),
    env
  );
  assert.equal(deletedView.status, 404);

  // 3. Scheduled Cron daily brief
  const today = new Date().toISOString().slice(0, 10);
  await worker.scheduled({}, env, { waitUntil: (p) => doInstance.ctx.waitUntil(p) });
  await flush();

  const stateAfterCron = await (
    await worker.fetch(new Request("https://ai-kb.inikashx.workers.dev/api/edge/state", { headers: authHdr }), env)
  ).json();
  const cronThread = stateAfterCron.threads.find((t) => t.id === `cron-brief-${today}`);
  assert.ok(cronThread);
  assert.equal(cronThread.pinned, true);
  assert.equal(cronThread.status, "ready_review");
  assert.equal(kvStore.has(`b2:workspace/briefs/${today}.json`), true);
  assert.equal(kvStore.has(`b2:workspace/snapshots/${today}.json`), true);
});
