import test from "node:test";
import assert from "node:assert/strict";
import worker, { normalizeAndValidateKey } from "../workers/worker-b2/worker.mjs";

function createMockKv() {
  const store = new Map();
  return {
    store,
    async getWithMetadata(key) {
      const item = store.get(key);
      if (!item) return { value: null, metadata: null };
      return { value: item.value.slice(0), metadata: { ...item.metadata } };
    },
    async put(key, value, opts = {}) {
      const buf = value instanceof ArrayBuffer
        ? value.slice(0)
        : new TextEncoder().encode(String(value)).buffer;
      store.set(key, {
        value: buf,
        metadata: opts.metadata || {},
        expirationTtl: opts.expirationTtl || 0,
      });
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function createBaseEnv(overrides = {}) {
  return {
    B2_ENDPOINT: "s3.us-west-004.backblazeb2.com",
    B2_BUCKET: "ai-kb-private",
    B2_KEY_ID: "key-id-test",
    B2_APP_KEY: "app-key-test",
    VAULT_SECRET: "vault-secret-123456",
    KB_CACHE: createMockKv(),
    ...overrides,
  };
}

test("Worker 2: normalizeAndValidateKey enforces strict traversal and scope allowlist", () => {
  assert.equal(normalizeAndValidateKey("/").status, "root");
  assert.equal(normalizeAndValidateKey("/%E0%A4%A").status, "bad");
  assert.equal(normalizeAndValidateKey("/core/../secrets.json").status, "bad");
  assert.equal(normalizeAndValidateKey("/core/%2e%2e/secrets.json").status, "bad");
  assert.equal(normalizeAndValidateKey("/core/foo\\bar.md").status, "bad");
  assert.equal(normalizeAndValidateKey("/core/bad\x01.md").status, "bad");

  assert.equal(normalizeAndValidateKey("/.env").status, "forbidden");
  assert.equal(normalizeAndValidateKey("/_ai_bundles/audio/malware.exe").status, "forbidden");
  assert.equal(normalizeAndValidateKey("/workspace/unknown.md").status, "forbidden");
  assert.equal(normalizeAndValidateKey("/shares/short.json").status, "forbidden");

  const pub = normalizeAndValidateKey("/core/Daily%20Practice%20Brief.md");
  assert.equal(pub.status, "ok");
  assert.equal(pub.scope, "public_bundle");
  assert.equal(pub.writable, false);
  assert.equal(pub.key, "core/Daily Practice Brief.md");

  const share = normalizeAndValidateKey("/shares/sh_abc1234567.json");
  assert.equal(share.status, "ok");
  assert.equal(share.scope, "share");
  assert.equal(share.writable, true);

  const priv = normalizeAndValidateKey("/workspace/artifacts/study-1.html");
  assert.equal(priv.status, "ok");
  assert.equal(priv.scope, "private_workspace");
  assert.equal(priv.writable, true);

  const notes = normalizeAndValidateKey("/workspace/notes.json");
  assert.equal(notes.status, "ok");
  assert.equal(notes.scope, "private_workspace");
  assert.equal(notes.writable, true);

  const sched = normalizeAndValidateKey("/workspace/schedule_digest.json");
  assert.equal(sched.status, "ok");
  assert.equal(sched.scope, "private_workspace");
  assert.equal(sched.writable, true);

  const vmSnap = normalizeAndValidateKey("/workspace/vm-snapshots/ws-main.tar.zst.enc");
  assert.equal(vmSnap.status, "ok");
  assert.equal(vmSnap.scope, "private_workspace");
  assert.equal(vmSnap.writable, true);

  const browserProf = normalizeAndValidateKey("/workspace/browser-profiles/default-sso.tar.gz.enc");
  assert.equal(browserProf.status, "ok");
  assert.equal(browserProf.scope, "private_workspace");
  assert.equal(browserProf.writable, true);

  const tokenVault = normalizeAndValidateKey("/workspace/token_vault.enc.json");
  assert.equal(tokenVault.status, "ok");
  assert.equal(tokenVault.scope, "private_workspace");
  assert.equal(tokenVault.workspaceId, "default");
  assert.equal(tokenVault.writable, true);

  const tenantTokenVault = normalizeAndValidateKey("/tenants/team-a/token_vault.enc.json");
  assert.equal(tenantTokenVault.status, "ok");
  assert.equal(tenantTokenVault.scope, "private_workspace");
  assert.equal(tenantTokenVault.workspaceId, "team-a");
  assert.equal(tenantTokenVault.writable, true);

  assert.equal(normalizeAndValidateKey("/workspace/vm-snapshots/ws-main.exe").status, "forbidden");
  assert.equal(normalizeAndValidateKey("/workspace/browser-profiles/default.sqlite").status, "forbidden");
});

test("Worker 2: blocks bucket listing queries, unsupported methods, and returns health JSON on root", async () => {
  const env = createBaseEnv();

  const rootResp = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/"), env);
  assert.equal(rootResp.status, 200);
  const rootJson = await rootResp.json();
  assert.equal(rootJson.ok, true);
  assert.equal(rootJson.service, "ai-kb-b2");
  assert.equal(rootJson.kvEnabled, true);

  const listResp = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/core/x.md?list-type=2"), env);
  assert.equal(listResp.status, 403);

  const prefixResp = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/core/x.md?prefix=core/"), env);
  assert.equal(prefixResp.status, 403);

  const postResp = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/core/x.md", { method: "POST" }), env);
  assert.equal(postResp.status, 405);
});

test("Worker 2: public GET caches in KV (MISS -> HIT), supports Range 206, 416, and 304 If-None-Match", async () => {
  const b2Objects = new Map([
    [
      "https://s3.us-west-004.backblazeb2.com/ai-kb-private/_ai_bundles/audio/daily.mp3",
      {
        body: new TextEncoder().encode("0123456789ABCDEF"),
        contentType: "audio/mpeg",
        etag: "\"etag-mp3-1\"",
      },
    ],
  ]);
  let b2FetchCount = 0;
  const ctxPromises = [];
  const ctx = { waitUntil: (p) => ctxPromises.push(Promise.resolve(p)) };
  const env = createBaseEnv({
    __FETCH_B2: async (url) => {
      b2FetchCount++;
      const obj = b2Objects.get(url);
      if (!obj) return new Response("Not Found", { status: 404 });
      return new Response(obj.body, {
        status: 200,
        headers: {
          "Content-Type": obj.contentType,
          "Content-Length": String(obj.body.byteLength),
          "ETag": obj.etag,
        },
      });
    },
  });

  // 1. First request -> MISS, populates KV
  const r1 = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/_ai_bundles/audio/daily.mp3"), env, ctx);
  await Promise.all(ctxPromises);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("X-KB-Cache"), "MISS");
  assert.equal(r1.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(r1.headers.get("Cache-Control"), "public, max-age=604800, immutable");
  assert.equal(await r1.text(), "0123456789ABCDEF");
  assert.equal(b2FetchCount, 1);

  // 2. Second request with Range -> HIT from KV without B2 fetch
  const r2 = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/audio/daily.mp3", {
      headers: { Range: "bytes=2-5" },
    }),
    env,
    ctx
  );
  assert.equal(r2.status, 206);
  assert.equal(r2.headers.get("X-KB-Cache"), "HIT");
  assert.equal(r2.headers.get("Content-Range"), "bytes 2-5/16");
  assert.equal(await r2.text(), "2345");
  assert.equal(b2FetchCount, 1);

  // 3. Invalid Range -> 416
  const r416 = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/audio/daily.mp3", {
      headers: { Range: "bytes=99-120" },
    }),
    env,
    ctx
  );
  assert.equal(r416.status, 416);

  // 4. Conditional GET with matching ETag -> 304
  const r304 = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/audio/daily.mp3", {
      headers: { "If-None-Match": "\"etag-mp3-1\"" },
    }),
    env,
    ctx
  );
  assert.equal(r304.status, 304);

  // 5. Split vec slab JSON and .bin allowlist + HTTP 206 Range read
  assert.equal(normalizeAndValidateKey("/_ai_bundles/vecs/general/compendiums.json").status, "ok");
  assert.equal(normalizeAndValidateKey("/_ai_bundles/vecs/general/compendiums.bin").status, "ok");
  assert.equal(normalizeAndValidateKey("/_ai_bundles/vecs/general/compendiums.exe").status, "forbidden");

  const slabBytes = new Uint8Array(520);
  slabBytes[0] = 0x3f;
  slabBytes[260] = 0x42;
  slabBytes[265] = 0x7a;
  b2Objects.set("https://s3.us-west-004.backblazeb2.com/ai-kb-private/_ai_bundles/vecs/general/test.bin", {
    body: slabBytes,
    contentType: "application/octet-stream",
    etag: "\"etag-bin-1\"",
  });
  const binRangeResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/vecs/general/test.bin", {
      headers: { Range: "bytes=260-519" },
    }),
    env,
    ctx
  );
  await Promise.all(ctxPromises);
  assert.equal(binRangeResp.status, 206);
  assert.equal(binRangeResp.headers.get("Content-Range"), "bytes 260-519/520");
  const sliceArr = new Uint8Array(await binRangeResp.arrayBuffer());
  assert.equal(sliceArr.byteLength, 260);
  assert.equal(sliceArr[0], 0x42);
  assert.equal(sliceArr[5], 0x7a);
});

test("Worker 2: private workspace & writes fail closed on auth, enforce strict CORS, sign SigV4 PUT/DELETE, and invalidate KV", async () => {
  const b2Storage = new Map();
  let lastPutRequest = null;

  const envNoSecret = createBaseEnv({ VAULT_SECRET: "" });
  const unconfiguredResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json"),
    envNoSecret
  );
  assert.equal(unconfiguredResp.status, 503);

  const env = createBaseEnv({
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") {
        lastPutRequest = { url, headers: Object.fromEntries(init.headers.entries()), body: init.body };
        b2Storage.set(url, {
          body: new Uint8Array(init.body),
          contentType: init.headers.get("content-type") || "application/json",
          etag: "\"b2-etag-put\"",
        });
        return new Response(null, { status: 200, headers: { ETag: "\"b2-etag-put\"" } });
      }
      if (init.method === "DELETE") {
        b2Storage.delete(url);
        return new Response(null, { status: 204 });
      }
      if (init.method === "GET") {
        const entry = b2Storage.get(url);
        if (!entry) return new Response("Not Found", { status: 404 });
        return new Response(entry.body, {
          status: 200,
          headers: {
            "Content-Type": entry.contentType,
            "Content-Length": String(entry.body.byteLength),
            "ETag": entry.etag,
          },
        });
      }
      return new Response("Method Not Allowed", { status: 405 });
    },
  });

  // Unauthenticated private read -> 401 + no wildcard CORS
  const badRead = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json", {
      headers: { Origin: "https://evil.example" },
    }),
    env
  );
  assert.equal(badRead.status, 401);
  assert.equal(badRead.headers.get("Access-Control-Allow-Origin"), null);

  // Authenticated write to read-only public bundle -> 403
  const readOnlyPut = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/core/Daily%20Practice%20Brief.md", {
      method: "PUT",
      headers: { "X-Vault-Token": "vault-secret-123456" },
      body: "blocked",
    }),
    env
  );
  assert.equal(readOnlyPut.status, 403);

  // Authorized PUT to private workspace/notes.json with allowed Origin
  const payload = JSON.stringify({ notes: [{ id: "n1", title: "Ratio", content: "Denominator first" }] });
  const putResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json", {
      method: "PUT",
      headers: {
        "Origin": "https://ai-kb.inikashx.workers.dev",
        "X-Vault-Token": "vault-secret-123456",
        "Content-Type": "application/json; charset=utf-8",
      },
      body: payload,
    }),
    env
  );
  assert.equal(putResp.status, 200);
  assert.equal(putResp.headers.get("Access-Control-Allow-Origin"), "https://ai-kb.inikashx.workers.dev");
  const putJson = await putResp.json();
  assert.equal(putJson.ok, true);
  assert.equal(putJson.kvCached, true);

  // Verify SigV4 sorted SignedHeaders & non-empty payload sha256
  assert.ok(lastPutRequest);
  assert.match(lastPutRequest.headers.authorization, /SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date/);
  assert.notEqual(
    lastPutRequest.headers["x-amz-content-sha256"],
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  );

  // Authorized read hits write-through KV immediately without calling B2 again
  let getCalledAfterPut = false;
  const origFetchB2 = env.__FETCH_B2;
  env.__FETCH_B2 = async (url, init) => {
    if (init.method === "GET") getCalledAfterPut = true;
    return origFetchB2(url, init);
  };
  const hitResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json", {
      headers: { Authorization: "Bearer vault-secret-123456" },
    }),
    env
  );
  assert.equal(hitResp.status, 200);
  assert.equal(hitResp.headers.get("X-KB-Cache"), "HIT");
  assert.equal(getCalledAfterPut, false);
  const readData = await hitResp.json();
  assert.equal(readData.notes[0].title, "Ratio");

  // Authorized DELETE removes object from both B2 and KV
  const delResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json", {
      method: "DELETE",
      headers: { "X-Vault-Token": "vault-secret-123456" },
    }),
    env
  );
  assert.equal(delResp.status, 200);
  assert.equal(env.KB_CACHE.store.has("b2:workspace/notes.json"), false);

  const afterDel = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/notes.json", {
      headers: { "X-Vault-Token": "vault-secret-123456" },
    }),
    env
  );
  assert.equal(afterDel.status, 404);
});

test("Worker 2 P1: skips KV on HEAD and vm-snapshots, forwards Range directly on cache miss, and handles BYPASS 304", async () => {
  let kvGets = 0;
  let kvPuts = 0;
  const b2Calls = [];
  const baseKv = createMockKv();
  const env = createBaseEnv({
    KB_CACHE: {
      store: baseKv.store,
      async getWithMetadata(k) {
        kvGets++;
        return baseKv.getWithMetadata(k);
      },
      async put(k, v, o) {
        kvPuts++;
        return baseKv.put(k, v, o);
      },
      async delete(k) {
        return baseKv.delete(k);
      },
    },
    __FETCH_B2: async (url, init) => {
      b2Calls.push({ url, method: init.method, range: init.headers.get("range") });
      if (init.method === "PUT") {
        return new Response(null, { status: 200, headers: { ETag: "\"snap-1\"" } });
      }
      if (init.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "Content-Length": "1024", ETag: "\"head-1\"", "Content-Type": "audio/mpeg" },
        });
      }
      if (init.headers.get("range")) {
        return new Response(new Uint8Array([0xaa, 0xbb]), {
          status: 206,
          headers: { "Content-Range": "bytes 10-11/100", ETag: "\"rng-1\"" },
        });
      }
      return new Response(new Uint8Array(21 * 1024 * 1024), {
        status: 200,
        headers: { "Content-Length": String(21 * 1024 * 1024), ETag: "\"big-1\"", "Content-Type": "application/octet-stream" },
      });
    },
  });

  // 1. vm-snapshot PUT must skip KV write
  const snapPut = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/workspace/vm-snapshots/default.tar.gz.enc", {
      method: "PUT",
      headers: { "X-Vault-Token": "vault-secret-123456" },
      body: new Uint8Array([1, 2, 3, 4]),
    }),
    env
  );
  assert.equal(snapPut.status, 200);
  assert.equal((await snapPut.json()).kvCached, false);
  assert.equal(kvPuts, 0);

  // 2. HEAD must not call KV getWithMetadata
  const headResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/audio/head-test.mp3", { method: "HEAD" }),
    env
  );
  assert.equal(headResp.status, 200);
  assert.equal(kvGets, 0);

  // 3. Uncached Range GET must send Range directly to B2 in a single fetch
  const rangeResp = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/vecs/general/uncached.bin", {
      headers: { Range: "bytes=10-11" },
    }),
    env
  );
  assert.equal(rangeResp.status, 206);
  assert.equal(rangeResp.headers.get("X-KB-Cache"), "BYPASS");
  assert.equal(b2Calls.at(-1)?.range, "bytes=10-11");

  // 4. BYPASS If-None-Match returns 304
  const notMod = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/vecs/general/huge.bin", {
      headers: { "If-None-Match": "\"big-1\"" },
    }),
    env
  );
  assert.equal(notMod.status, 304);
});

test("worker-b2 P2: flags placeholder B2_BUCKET with 503 and caches/invalidates public responses in caches.default", async () => {
  // 1. Placeholder B2_BUCKET returns b2Configured: false on / and 503 on object GET
  let placeholderB2Calls = 0;
  const placeholderEnv = createBaseEnv({
    B2_BUCKET: "your-private-b2-bucket",
    __FETCH_B2: async () => {
      placeholderB2Calls += 1;
      return new Response("should not run", { status: 200 });
    },
  });
  const rootJson = await (await worker.fetch(new Request("https://ai-kb-b2.workers.dev/"), placeholderEnv)).json();
  assert.equal(rootJson.b2Configured, false);
  const blocked = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/core/test.md"), placeholderEnv);
  assert.equal(blocked.status, 503);
  assert.equal(placeholderB2Calls, 0);

  // 2. caches.default edge cache serves public GET with EDGE-HIT and 0 KV/B2 reads, supports 304, invalidates on PUT/DELETE, skips private
  const edgeStore = new Map();
  const mockEdgeCache = {
    async match(req) {
      const hit = edgeStore.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, resp) {
      edgeStore.set(req.url, resp.clone());
    },
    async delete(req) {
      return edgeStore.delete(req.url);
    },
  };
  let b2Gets = 0;
  let kvGets = 0;
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(Promise.resolve(p)) };
  const flush = async () => {
    await Promise.all(pending.splice(0));
  };
  const baseKv = createMockKv();
  const env = createBaseEnv({
    __CACHE: mockEdgeCache,
    KB_CACHE: {
      store: baseKv.store,
      async getWithMetadata(k) {
        kvGets += 1;
        return baseKv.getWithMetadata(k);
      },
      async put(k, v, o) {
        return baseKv.put(k, v, o);
      },
      async delete(k) {
        return baseKv.delete(k);
      },
    },
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") return new Response(null, { status: 200, headers: { ETag: "\"sh-2\"" } });
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      b2Gets += 1;
      if (url.includes("workspace/")) {
        return new Response("{\"private\":true}", {
          status: 200,
          headers: { "Content-Type": "application/json", "Content-Length": "16", ETag: "\"priv-1\"" },
        });
      }
      return new Response("hello edge", {
        status: 200,
        headers: { "Content-Type": "text/markdown", "Content-Length": "10", ETag: "\"edge-1\"" },
      });
    },
  });

  const first = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/_ai_bundles/cold/p2.md"), env, ctx);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("X-KB-Cache"), "MISS");
  await flush();
  assert.equal(b2Gets, 1);
  assert.equal(kvGets, 1);

  const second = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/_ai_bundles/cold/p2.md"), env, ctx);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("X-KB-Cache"), "EDGE-HIT");
  assert.equal(await second.text(), "hello edge");
  assert.equal(b2Gets, 1);
  assert.equal(kvGets, 1);

  const notMod = await worker.fetch(
    new Request("https://ai-kb-b2.workers.dev/_ai_bundles/cold/p2.md", {
      headers: { "If-None-Match": "\"edge-1\"" },
    }),
    env,
    ctx
  );
  assert.equal(notMod.status, 304);

  // Share key populated on GET then invalidated on PUT
  const shareUrl = "https://ai-kb-b2.workers.dev/shares/p2share1.json";
  await worker.fetch(new Request(shareUrl), env, ctx);
  await flush();
  assert.equal(edgeStore.has(shareUrl), true);
  await worker.fetch(
    new Request(shareUrl, {
      method: "PUT",
      headers: { "X-Vault-Token": "vault-secret-123456" },
      body: JSON.stringify({ updated: true }),
    }),
    env,
    ctx
  );
  assert.equal(edgeStore.has(shareUrl), false);

  // Private workspace reads must never enter edge cache
  const privUrl = "https://ai-kb-b2.workers.dev/workspace/notes.json";
  const privResp = await worker.fetch(
    new Request(privUrl, { headers: { "X-Vault-Token": "vault-secret-123456" } }),
    env,
    ctx
  );
  assert.equal(privResp.status, 200);
  await flush();
  assert.equal(edgeStore.has(privUrl), false);
});

test("worker-b2 gives public vector slabs longer SWR Cache-Control and 24h KV TTL", async () => {
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(Promise.resolve(p)) };
  const putTtls = [];
  const baseKv = createMockKv();
  const env = createBaseEnv({
    KB_CACHE: {
      store: baseKv.store,
      async getWithMetadata(k) {
        return baseKv.getWithMetadata(k);
      },
      async put(k, v, o) {
        putTtls.push({ k, expirationTtl: o?.expirationTtl });
        return baseKv.put(k, v, o);
      },
      async delete(k) {
        return baseKv.delete(k);
      },
    },
    __FETCH_B2: async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "application/octet-stream", "Content-Length": "4", ETag: "\"vec-1\"" },
      }),
  });

  const resp = await worker.fetch(new Request("https://ai-kb-b2.workers.dev/_ai_bundles/vecs/shard0.bin"), env, ctx);
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get("Cache-Control"), "public, max-age=86400, stale-while-revalidate=604800");
  await Promise.all(pending);
  assert.equal(putTtls[0]?.expirationTtl, 86400);
});

test("worker-b2 skips KV writes for mutable private state keys (token_vault, schedule_digest, tracks)", async () => {
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(Promise.resolve(p)) };
  const kvPuts = [];
  const b2Store = new Map();
  const baseKv = createMockKv();
  const env = createBaseEnv({
    KB_CACHE: {
      store: baseKv.store,
      async getWithMetadata(k) {
        return baseKv.getWithMetadata(k);
      },
      async put(k, v, o) {
        kvPuts.push(k);
        return baseKv.put(k, v, o);
      },
      async delete(k) {
        return baseKv.delete(k);
      },
    },
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") {
        b2Store.set(url, init.body);
        return new Response(null, { status: 200, headers: { ETag: "\"mut-1\"" } });
      }
      if (init.method === "GET") {
        const body = b2Store.get(url);
        if (!body) return new Response("Not Found", { status: 404 });
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "application/json", "Content-Length": String(body.byteLength ?? String(body).length), ETag: "\"mut-1\"" },
        });
      }
      return new Response("Method Not Allowed", { status: 405 });
    },
  });

  const keys = [
    "/workspace/token_vault.enc.json",
    "/workspace/schedule_digest.json",
    "/workspace/tracks.json",
    "/tenants/team-a/tracks.json",
  ];
  for (const keyPath of keys) {
    const putResp = await worker.fetch(
      new Request(`https://ai-kb-b2.workers.dev${keyPath}`, {
        method: "PUT",
        headers: { "X-Vault-Token": "vault-secret-123456", "Content-Type": "application/json" },
        body: JSON.stringify({ updated: keyPath }),
      }),
      env,
      ctx
    );
    assert.equal(putResp.status, 200, `PUT failed for ${keyPath}`);
    const putJson = await putResp.json();
    assert.equal(putJson.kvCached, false, `Expected kvCached: false for ${keyPath}`);

    const getResp = await worker.fetch(
      new Request(`https://ai-kb-b2.workers.dev${keyPath}`, {
        headers: { "X-Vault-Token": "vault-secret-123456" },
      }),
      env,
      ctx
    );
    assert.equal(getResp.status, 200, `GET failed for ${keyPath}`);
  }
  await Promise.all(pending);
  assert.equal(kvPuts.length, 0, `Expected 0 KV puts for mutable private keys, got: ${kvPuts.join(", ")}`);
});

