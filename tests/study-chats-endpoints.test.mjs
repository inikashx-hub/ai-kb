import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import worker, { WorkspaceDO } from "../workers/worker-workspace/worker.mjs";
import { createLocalEdgeRouter } from "../server-edge.mjs";

function makeEmbeddingVec(seed) {
  const arr = new Array(256).fill(0);
  arr[((seed % 256) + 256) % 256] = 0.8;
  arr[(((seed * 7) % 256) + 256) % 256] = 0.6;
  return arr;
}

function createWorkerHarness() {
  const db = new DatabaseSync(":memory:");
  const pendingWaitUntil = [];
  const wsEvents = [];
  const geminiCalls = [];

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
            return { toArray: () => stmt.all(...params) };
          }
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm() {},
    },
    waitUntil(p) {
      pendingWaitUntil.push(Promise.resolve(p));
    },
    blockConcurrencyWhile(fn) {
      return fn();
    },
    getWebSockets() {
      return [
        {
          send(msg) { wsEvents.push(JSON.parse(msg)); },
          deserializeAttachment() { return { clientId: "tab-1" }; },
          close() {},
        },
      ];
    },
  };

  const geminiHandler = async (url, init) => {
    const body = JSON.parse(String(init?.body || "{}"));
    geminiCalls.push({ url: String(url), body });

    if (String(url).includes("batchEmbedContents")) {
      const reqs = body.requests || [];
      return new Response(
        JSON.stringify({
          embeddings: reqs.map(r => {
            const txt = String(r?.content?.parts?.[0]?.text || "");
            const seed = /mixture|ratio|milk/i.test(txt) ? 17 : 91;
            return { values: makeEmbeddingVec(seed) };
          }),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).includes(":embedContent")) {
      const txt = String(body?.content?.parts?.[0]?.text || "");
      const seed = /mixture|ratio|milk/i.test(txt) ? 17 : 91;
      return new Response(
        JSON.stringify({ embedding: { values: makeEmbeddingVec(seed) } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    // Dual-order Flash-Lite rerank response
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    decisions: [
                      { id: "w_arch_ratio#chunk-0", verdict: "relevant", confidence: 0.96, reason: "Milk/water ratio formula" },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const env = {
    WORKSPACE_AUTH_SECRET: "cf-study-secret-123",
    GEMINI_API_KEY: "AIzaTestKeyForStudyChats",
    __FETCH_GEMINI: geminiHandler,
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName: name => name,
    get: () => ({ fetch: req => doInstance.fetch(req) }),
  };

  const authHeaders = {
    Authorization: "Bearer cf-study-secret-123",
    "Content-Type": "application/json",
  };

  return {
    env,
    doInstance,
    wsEvents,
    geminiCalls,
    authHeaders,
    async call(path, init = {}) {
      return worker.fetch(
        new Request(`https://ai-kb.example.workers.dev${path}`, {
          ...init,
          headers: { ...authHeaders, ...(init.headers || {}) },
        }),
        env
      );
    },
    close() {
      db.close();
    },
  };
}

test("Cloudflare WorkspaceDO: sync preserves historical study chats, organize, vector embed, hybrid search & MCP tool", async () => {
  const h = createWorkerHarness();
  try {
    // 1. Initial sync pushes an older Quant ratio chat + a GA chat
    const s1 = await h.call("/api/edge/sync", {
      method: "POST",
      body: JSON.stringify({
        replaceThreads: true,
        threads: [
          {
            id: "w_arch_ratio",
            title: "Milk Water Replacement Drill",
            role: "worker",
            status: "idle",
            updatedAt: "2026-12-10",
            nodes: [
              { id: "n1", role: "user", text: "How many iterations until milk drops below half?" },
              { id: "n2", role: "model", text: "Apply final fraction (1 - R/T)^k and watch initial vs removed base." },
            ],
          },
          {
            id: "w_ga_mpc",
            title: "MPC Stance & CRR Cut",
            role: "worker",
            status: "idle",
            updatedAt: "2026-12-11",
            nodes: [
              { id: "n1", role: "user", text: "Why cut CRR while keeping repo unchanged?" },
              { id: "n2", role: "model", text: "Injects durable primary liquidity into banking channels." },
            ],
          },
        ],
      }),
    });
    assert.equal(s1.status, 200);

    // 2. Organize w_arch_ratio as archived Quant/Mixtures with notes & tags
    const orgRes = await h.call("/api/edge/chats/organize", {
      method: "POST",
      body: JSON.stringify({
        threadId: "w_arch_ratio",
        title: "Milk-Water Iterative Replacement",
        subject: "Quant",
        folder: "Mixtures & Ratios",
        tags: ["replacement", "sbi-mains"],
        notes: "Always divide R by total vessel volume T",
        archived: true,
        pinned: true,
      }),
    });
    assert.equal(orgRes.status, 200);
    const orgJson = await orgRes.json();
    assert.equal(orgJson.org.folder, "Mixtures & Ratios");
    assert.equal(orgJson.org.archived, true);
    assert.ok(h.wsEvents.some(e => e.type === "study_chat_organized" && e.threadId === "w_arch_ratio"));

    // 3. Subsequent sync with replaceThreads: true drops w_arch_ratio from active sidebar `threads`,
    //    yet study_chats MUST preserve it durably!
    const s2 = await h.call("/api/edge/sync", {
      method: "POST",
      body: JSON.stringify({
        replaceThreads: true,
        threads: [
          {
            id: "w_ga_mpc",
            title: "MPC Stance & CRR Cut",
            role: "worker",
            status: "idle",
            updatedAt: "2026-12-11",
            nodes: [
              { id: "n1", role: "user", text: "Why cut CRR while keeping repo unchanged?" },
              { id: "n2", role: "model", text: "Injects durable primary liquidity into banking channels." },
            ],
          },
        ],
      }),
    });
    assert.equal(s2.status, 200);

    // Verify archived chat still exists in /api/edge/chats and /api/edge/chats/:id
    const listArch = await h.call("/api/edge/chats?archived=archived");
    assert.equal(listArch.status, 200);
    const listJson = await listArch.json();
    assert.equal(listJson.chats.length, 1);
    assert.equal(listJson.chats[0].threadId, "w_arch_ratio");

    const fullChat = await h.call("/api/edge/chats/w_arch_ratio");
    assert.equal(fullChat.status, 200);
    const fullJson = await fullChat.json();
    assert.equal(fullJson.chat.org.notes, "Always divide R by total vessel volume T");

    // 4. Generate 256-dim vector embeddings for study chat chunks
    const embedRes = await h.call("/api/edge/chats/embed", {
      method: "POST",
      body: JSON.stringify({ limit: 8 }),
    });
    assert.equal(embedRes.status, 200);
    const embedJson = await embedRes.json();
    assert.equal(embedJson.ok, true);
    assert.equal(embedJson.embedded, 2);
    assert.equal(embedJson.stats.embeddedChunks, 2);

    // 5. Hybrid MUVERA + BM25F search finds the archived Quant chat!
    const searchRes = await h.call("/api/edge/chats/search", {
      method: "POST",
      body: JSON.stringify({
        query: "mixture vessel milk replacement",
        subject: "Quant",
        archivedFilter: "archived",
        rerank: true,
      }),
    });
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.equal(searchJson.hasVecs, true);
    assert.equal(searchJson.hits[0].threadId, "w_arch_ratio");
    assert.match(searchJson.hits[0].matchedSnippet, /fraction|iteration|milk/i);

    // 6. MCP tool `search_workspace_threads` also searches archived study chats & respects folder scope
    const mcpOut = await h.doInstance.executeWorkerMcpTool(
      { transport: "builtin" },
      "search_workspace_threads",
      {
        query: "milk replacement",
        folder: "Mixtures & Ratios",
        includeArchived: true,
      }
    );
    assert.ok(!mcpOut.isError);
    assert.match(mcpOut.content[0].text, /Milk-Water Iterative Replacement/);
    assert.match(mcpOut.content[0].text, /\[Archived\]/);

    // 7. Delete study chat cleanly
    const delRes = await h.call("/api/edge/chats/w_arch_ratio", { method: "DELETE" });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.deleted, true);
    const afterDel = await h.call("/api/edge/chats/w_arch_ratio");
    assert.equal(afterDel.status, 404);
  } finally {
    h.close();
  }
});

test("server-edge: full parity /chats organize, archive preservation across sync, search, embed & delete", async () => {
  const edge = createLocalEdgeRouter({
    dbPath: ":memory:",
    startScheduler: false,
  });
  const app = express();
  app.use(express.json());
  app.use("/api/edge", edge.router);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const baseUrl = `${origin}/api/edge`;

  try {
    const boot = await fetch(`${baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ passcode: "local-study-pass" }),
    });
    assert.equal(boot.status, 201);
    const cookie = (boot.headers.get("set-cookie") || "").split(";")[0];
    const hdrs = { "Content-Type": "application/json", Cookie: cookie, Origin: origin };

    // Sync initial study chat
    const syncRes = await fetch(`${baseUrl}/sync`, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({
        replaceThreads: true,
        threads: [
          {
            id: "loc_rc_1",
            title: "Inference RC Passage Strategy",
            role: "worker",
            status: "idle",
            updatedAt: "2026-12-13",
            nodes: [
              { id: "u1", role: "user", text: "How to eliminate extreme choices in inference RC questions?" },
              { id: "a1", role: "model", text: "Reject out-of-scope superlatives and verify premise-conclusion scope." },
            ],
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // Organize and archive via /chats/organize
    const orgRes = await fetch(`${baseUrl}/chats/organize`, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({
        threadId: "loc_rc_1",
        subject: "English",
        folder: "Reading Comprehension",
        tags: ["inference", "elimination"],
        archived: true,
        notes: "Check premise scope before picking extreme option",
      }),
    });
    assert.equal(orgRes.status, 200);
    const orgJson = await orgRes.json();
    assert.equal(orgJson.org.subject, "English");
    assert.equal(orgJson.org.folder, "Reading Comprehension");

    // Search returns organized archived study chat
    const searchRes = await fetch(`${baseUrl}/chats/search`, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({
        query: "superlatives inference",
        subject: "English",
        archivedFilter: "archived",
      }),
    });
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.equal(searchJson.hits.length, 1);
    assert.equal(searchJson.hits[0].threadId, "loc_rc_1");

    // GET /chats/:threadId and DELETE /chats/:threadId
    const itemRes = await fetch(`${baseUrl}/chats/loc_rc_1`, { headers: { Cookie: cookie } });
    assert.equal(itemRes.status, 200);
    const itemJson = await itemRes.json();
    assert.equal(itemJson.chat.org.notes, "Check premise scope before picking extreme option");

    const delRes = await fetch(`${baseUrl}/chats/loc_rc_1`, { method: "DELETE", headers: hdrs });
    assert.equal(delRes.status, 200);
    const missRes = await fetch(`${baseUrl}/chats/loc_rc_1`, { headers: { Cookie: cookie } });
    assert.equal(missRes.status, 404);
  } finally {
    edge.close();
    await new Promise(resolve => server.close(resolve));
  }
});
