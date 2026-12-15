import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import express from "express";

import { RespParser, createDistributedCoordinator } from "../server-redis.mjs";
import {
  POSTGRES_TENANT_DDL,
  SYNC_TABLE_DEFS,
  createPostgresWorkspaceSync,
  createTenantDatabase,
} from "../server-postgres.mjs";
import { createTenantObjectStore } from "../server-object-store.mjs";
import {
  buildProviderOAuthStartAsync,
  consumeProviderOAuthStateAsync,
} from "../server-oauth-mcp.mjs";
import { createBackgroundJobStore } from "../server-jobs.mjs";
import { createAgentRunStore } from "../server-runs.mjs";
import { createMcpRegistry } from "../server-mcp.mjs";
import { createLocalEdgeRouter } from "../server-edge.mjs";

function encodeRespValue(val) {
  if (val === null || val === undefined) return Buffer.from("$-1\r\n");
  if (typeof val === "number") return Buffer.from(`:${val}\r\n`);
  if (val instanceof Error) return Buffer.from(`-${val.message}\r\n`);
  if (Array.isArray(val)) {
    return Buffer.concat([Buffer.from(`*${val.length}\r\n`), ...val.map(encodeRespValue)]);
  }
  const buf = Buffer.from(String(val), "utf8");
  return Buffer.concat([Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from("\r\n")]);
}

function startMockRespServer() {
  const kv = new Map();
  const hashes = new Map();
  const subscribers = new Map();

  const server = net.createServer(socket => {
    const parser = new RespParser();
    socket.on("data", chunk => {
      const frames = parser.push(chunk);
      for (const args of frames) {
        if (!Array.isArray(args) || args.length === 0) continue;
        const cmd = String(args[0]).toUpperCase();
        if (cmd === "PING") {
          socket.write("+PONG\r\n");
        } else if (cmd === "SET") {
          const [, key, val, ...opts] = args;
          const hasNx = opts.includes("NX");
          const pxIdx = opts.indexOf("PX");
          const pxMs = pxIdx >= 0 ? Number(opts[pxIdx + 1]) : 0;
          const existing = kv.get(key);
          if (hasNx && existing && (!existing.exp || existing.exp > Date.now())) {
            socket.write("$-1\r\n");
          } else {
            kv.set(key, { val, exp: pxMs > 0 ? Date.now() + pxMs : 0 });
            socket.write("+OK\r\n");
          }
        } else if (cmd === "GET") {
          const entry = kv.get(args[1]);
          if (!entry || (entry.exp && entry.exp <= Date.now())) {
            kv.delete(args[1]);
            socket.write("$-1\r\n");
          } else {
            socket.write(encodeRespValue(entry.val));
          }
        } else if (cmd === "DEL") {
          const existed = kv.delete(args[1]) ? 1 : 0;
          socket.write(`:${existed}\r\n`);
        } else if (cmd === "EVAL") {
          const script = String(args[1] || "");
          const key = args[3];
          const arg = args[4];
          const entry = kv.get(key);
          if (script.includes("redis.call('get', KEYS[1])") && script.includes("redis.call('del', KEYS[1])") && Number(args[2]) === 1 && arg === undefined) {
            if (!entry || (entry.exp && entry.exp <= Date.now())) {
              kv.delete(key);
              socket.write("$-1\r\n");
            } else {
              kv.delete(key);
              socket.write(encodeRespValue(entry.val));
            }
          } else if (script.includes("pexpire")) {
            if (entry && entry.val === arg) {
              entry.exp = Date.now() + Number(args[5] || 1000);
              socket.write(":1\r\n");
            } else {
              socket.write(":0\r\n");
            }
          } else {
            if (entry && entry.val === arg) {
              kv.delete(key);
              socket.write(":1\r\n");
            } else {
              socket.write(":0\r\n");
            }
          }
        } else if (cmd === "HSET") {
          let h = hashes.get(args[1]);
          if (!h) {
            h = new Map();
            hashes.set(args[1], h);
          }
          h.set(args[2], args[3]);
          socket.write(":1\r\n");
        } else if (cmd === "HGETALL") {
          const h = hashes.get(args[1]);
          const out = [];
          if (h) {
            for (const [k, v] of h.entries()) out.push(k, v);
          }
          socket.write(encodeRespValue(out));
        } else if (cmd === "HDEL") {
          const h = hashes.get(args[1]);
          socket.write(`:${h && h.delete(args[2]) ? 1 : 0}\r\n`);
        } else if (cmd === "INCR") {
          const cur = Number(kv.get(args[1])?.val || 0) + 1;
          kv.set(args[1], { val: String(cur), exp: kv.get(args[1])?.exp || 0 });
          socket.write(`:${cur}\r\n`);
        } else if (cmd === "PEXPIRE") {
          const entry = kv.get(args[1]);
          if (entry) entry.exp = Date.now() + Number(args[2]);
          socket.write(`:${entry ? 1 : 0}\r\n`);
        } else if (cmd === "SUBSCRIBE") {
          const ch = args[1];
          let set = subscribers.get(ch);
          if (!set) {
            set = new Set();
            subscribers.set(ch, set);
          }
          set.add(socket);
          socket.write(encodeRespValue(["subscribe", ch, set.size]));
        } else if (cmd === "UNSUBSCRIBE") {
          const ch = args[1];
          const set = subscribers.get(ch);
          if (set) set.delete(socket);
          socket.write(encodeRespValue(["unsubscribe", ch, set ? set.size : 0]));
        } else if (cmd === "PUBLISH") {
          const ch = args[1];
          const msg = args[2];
          const set = subscribers.get(ch);
          let count = 0;
          if (set) {
            for (const subSock of [...set]) {
              if (!subSock.destroyed) {
                subSock.write(encodeRespValue(["message", ch, msg]));
                count++;
              }
            }
          }
          socket.write(`:${count}\r\n`);
        } else {
          socket.write("+OK\r\n");
        }
      }
    });
  });

  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function createSharedMockPgPool() {
  const db = new DatabaseSync(":memory:");

  function normalizePgSqlAndParams(rawSql, rawParams = []) {
    let sql = String(rawSql || "")
      .replace(/::jsonb\b/gi, "")
      .replace(/::text\[\]/gi, "")
      .replace(/TIMESTAMPTZ/gi, "TEXT")
      .replace(/JSONB/gi, "TEXT")
      .replace(/BOOLEAN/gi, "INTEGER")
      .replace(/\bNOW\(\)/gi, "CURRENT_TIMESTAMP")
      .replace(/\bADD COLUMN IF NOT EXISTS\b/gi, "ADD COLUMN");

    const params = Array.isArray(rawParams)
      ? rawParams.map(v => {
          if (typeof v === "boolean") return v ? 1 : 0;
          if (Array.isArray(v)) return JSON.stringify(v);
          return v === undefined ? null : v;
        })
      : [];

    sql = sql.replace(
      /NOT\s*\(\s*([a-zA-Z0-9_."]+)\s*=\s*ANY\(\$(\d+)\)\s*\)/gi,
      (_m, col, idx) => `${col} NOT IN (SELECT value FROM json_each(?${idx}))`
    );

    // Replace $N outside single-quoted literals with ?N
    let out = "";
    let inSingle = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'" && sql[i - 1] !== "\\") {
        inSingle = !inSingle;
        out += ch;
        continue;
      }
      if (!inSingle && ch === "$" && /\d/.test(sql[i + 1] || "")) {
        let num = "";
        let j = i + 1;
        while (j < sql.length && /\d/.test(sql[j])) {
          num += sql[j];
          j++;
        }
        out += `?${num}`;
        i = j - 1;
        continue;
      }
      out += ch;
    }
    return { sql: out, params };
  }

  async function execQuery(sql, params = []) {
    const trimmed = String(sql || "").trim();
    if (!trimmed || /^(BEGIN|COMMIT|ROLLBACK)$/i.test(trimmed)) {
      return { rows: [], rowCount: 0 };
    }
    const { sql: normSql, params: normParams } = normalizePgSqlAndParams(trimmed, params);
    const statements = normSql
      .split(/;\s*(?=\n|$)/)
      .map(s => s.trim())
      .filter(Boolean);
    if (statements.length > 1 && normParams.length === 0) {
      for (const s of statements) {
        if (/^\s*ALTER TABLE\b/i.test(s)) {
          try {
            db.exec(s);
          } catch (err) {
            if (!/duplicate column name/i.test(String(err?.message || ""))) throw err;
          }
        } else {
          db.exec(s);
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*ALTER TABLE\b/i.test(normSql)) {
      try {
        db.exec(normSql);
      } catch (err) {
        if (!/duplicate column name/i.test(String(err?.message || ""))) throw err;
      }
      return { rows: [], rowCount: 0 };
    }
    const stmt = db.prepare(normSql);
    if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(normSql) || /\bRETURNING\b/i.test(normSql)) {
      const rows = stmt.all(...normParams);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...normParams);
    return { rows: [], rowCount: Number(info?.changes || 0) };
  }

  return {
    db,
    query: execQuery,
    connect: async () => ({
      query: execQuery,
      release: () => {},
    }),
    end: async () => {
      try { db.close(); } catch {}
    },
  };
}

function listenExpressApp(routerApp) {
  return new Promise(resolve => {
    const app = express();
    app.use(express.json({ limit: "8mb" }));
    app.use("/api/edge", routerApp);
    const srv = http.createServer(app);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      resolve({ srv, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("multi-replica Redis coordinator: isRemoteEnabled, atomic consumeKey, lock release/renew, and RPC bridge", async () => {
  const { server, port } = await startMockRespServer();
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "mr" });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "mr" });
  try {
    assert.equal(coordA.isRemoteEnabled(), true);
    assert.equal(coordB.isRemoteEnabled(), true);
    assert.equal(coordA.isClustered, true);
    assert.notEqual(coordA.replicaId, coordB.replicaId);

    // Atomic single-use consumeKey across replicas
    await coordA.setEx("ticket:t1", { userId: "u1", workspaceId: "ws_1" }, 30_000);
    const first = await coordB.consumeKey("ticket:t1");
    assert.equal(JSON.parse(first).userId, "u1");
    const replay = await coordA.consumeKey("ticket:t1");
    assert.equal(replay, null);

    // Distributed lock with release() and renew()
    const lockA = await coordA.acquireLock("scheduler", 5000, coordA.replicaId);
    assert.equal(lockA.acquired, true);
    assert.equal(await lockA.renew(8000), true);
    const lockB = await coordB.acquireLock("scheduler", 5000, coordB.replicaId);
    assert.equal(lockB.acquired, false);
    assert.equal(await lockA.release(), true);
    const lockB2 = await coordB.acquireLock("scheduler", 5000, coordB.replicaId);
    assert.equal(lockB2.acquired, true);
    await lockB2.release();

    // Cluster RPC from Replica A to Replica B
    await coordB.registerReplicaRpcHandler(async msg => ({
      handledBy: coordB.replicaId,
      echoed: msg.payload,
    }));
    await new Promise(r => setTimeout(r, 30));
    const rpcRes = await coordA.requestReplicaRpc(coordB.replicaId, { payload: "hello-b" }, 2000);
    assert.equal(rpcRes.handledBy, coordB.replicaId);
    assert.equal(rpcRes.echoed, "hello-b");
  } finally {
    await coordA.close();
    await coordB.close();
    await new Promise(r => server.close(r));
  }
});

test("multi-replica OAuth state: created on Replica A and consumed once on Replica B", async () => {
  const { server, port } = await startMockRespServer();
  const pgPool = createSharedMockPgPool();
  const tenantDb = createTenantDatabase({ pgPool });
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "oauth" });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "oauth" });

  try {
    await tenantDb.ensureSchema();
    const env = {
      GITHUB_CLIENT_ID: "gh_client",
      GITHUB_CLIENT_SECRET: "gh_secret",
      APP_URL: "http://localhost:3000",
    };
    const started = await buildProviderOAuthStartAsync("github", {
      workspaceId: "ws_team",
      env,
      coordinator: coordA,
      tenantDb,
    });
    assert.ok(started.state && started.nonce);

    // Replica B consumes OAuth callback state
    const consumed = await consumeProviderOAuthStateAsync(started.state, started.nonce, Date.now(), {
      coordinator: coordB,
      tenantDb,
    });
    assert.deepEqual(consumed, { providerId: "github", workspaceId: "ws_team" });

    // Replay rejected on Replica A
    const replay = await consumeProviderOAuthStateAsync(started.state, started.nonce, Date.now(), {
      coordinator: coordA,
      tenantDb,
    });
    assert.equal(replay, null);
  } finally {
    await coordA.close();
    await coordB.close();
    await pgPool.end();
    await new Promise(r => server.close(r));
  }
});

test("multi-replica Runs, Jobs & S3 Artifact offload: shared PG/ObjectStore state + cross-replica job cancel", async () => {
  const { server, port } = await startMockRespServer();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aikb-mr-runs-"));
  const objDir = path.join(tmpDir, "s3-shared");
  const pgPool = createSharedMockPgPool();
  const tenantDb = createTenantDatabase({ pgPool });
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "runs" });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "runs" });
  const objectStoreA = createTenantObjectStore({ dataDir: objDir, env: {} });
  const objectStoreB = createTenantObjectStore({ dataDir: objDir, env: {} });

  const jobStoreA = createBackgroundJobStore({ dbPath: ":memory:", pgPool, tenantDb, coordinator: coordA, maxJobs: 32, ttlMs: 600_000 });
  const jobStoreB = createBackgroundJobStore({ dbPath: ":memory:", pgPool, tenantDb, coordinator: coordB, maxJobs: 32, ttlMs: 600_000 });
  const runStoreA = createAgentRunStore({ dbPath: ":memory:", pgPool, tenantDb, objectStore: objectStoreA, coordinator: coordA });
  const runStoreB = createAgentRunStore({ dbPath: ":memory:", pgPool, tenantDb, objectStore: objectStoreB, coordinator: coordB });

  try {
    await tenantDb.ensureSchema();
    await jobStoreA.init();
    await jobStoreB.init();
    await runStoreA.init();
    await runStoreB.init();

    const ctrlA = new AbortController();
    const job = jobStoreA.createJob({ jobId: "job-mr-1", workspaceId: "ws_team", kind: "chat", abortController: ctrlA });
    jobStoreA.appendChunk(job.jobId, "partial output");
    await jobStoreA.flushPendingWrites();

    const run = await runStoreA.createRunAsync({
      runId: "run-mr-1",
      jobId: job.jobId,
      workspaceId: "ws_team",
      threadId: "th-1",
      status: "running",
    });
    assert.equal(run.runId, "run-mr-1");

    const largeText = "A".repeat(25_000);
    const savedArt = await runStoreA.saveArtifactAsync({
      runId: "run-mr-1",
      workspaceId: "ws_team",
      toolName: "vm_exec",
      mimeType: "text/plain",
      content: largeText,
    });
    assert.ok(savedArt.artifactId);
    await runStoreA.flushPendingWrites();

    // Replica B reads job, run, and S3-offloaded artifact
    const fetchedJobB = await jobStoreB.getJobAsync("job-mr-1");
    assert.equal(fetchedJobB.workspaceId, "ws_team");
    assert.equal(fetchedJobB.text, "partial output");

    const fetchedRunB = await runStoreB.getRunAsync("run-mr-1");
    assert.equal(fetchedRunB.status, "running");

    const artSliceB = await runStoreB.getArtifactAsync(savedArt.artifactId, { runId: "run-mr-1", offsetChars: 0, maxChars: 26_000 });
    assert.equal(artSliceB.ok, true);
    assert.equal(artSliceB.content, largeText);

    // Cancelling job from Replica B aborts Replica A's AbortController over Redis jobs:control
    await jobStoreB.cancelJobAsync("job-mr-1");
    await new Promise(r => setTimeout(r, 40));
    assert.equal(ctrlA.signal.aborted, true);
  } finally {
    jobStoreA.close();
    jobStoreB.close();
    runStoreA.close();
    runStoreB.close();
    await coordA.close();
    await coordB.close();
    await pgPool.end();
    await fs.rm(tmpDir, { recursive: true, force: true });
    await new Promise(r => server.close(r));
  }
});

test("multi-replica MCP Registry: PG-only persistence, zero disk files, and cross-replica pending approval", async () => {
  const { server, port } = await startMockRespServer();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aikb-mr-mcp-"));
  const pgPool = createSharedMockPgPool();
  const tenantDb = createTenantDatabase({ pgPool });
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "mcp" });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "mcp" });

  // Stub remote MCP HTTP server for discovery
  const mcpSrv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => {
      const rpc = JSON.parse(raw || "{}");
      res.setHeader("Content-Type", "application/json");
      if (rpc.method === "initialize") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2026-07-28", serverInfo: { name: "TestMCP" } } }));
      } else if (rpc.method === "tools/list") {
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            tools: [{ name: "create_issue", description: "Create issue", inputSchema: { type: "object", properties: { title: { type: "string" } } } }],
          },
        }));
      } else {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }));
      }
    });
  });
  await new Promise(r => mcpSrv.listen(0, "127.0.0.1", r));
  const mcpUrl = `http://127.0.0.1:${mcpSrv.address().port}/mcp`;

  const regA = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: "should-not-write/mcp-connectors.json",
    approvalDbPath: path.join(tmpDir, "should-not-write/mcp.sqlite"),
    encryptionSecret: "test-secret-key",
    allowLocalhost: true,
    pgPool,
    tenantDb,
    coordinator: coordA,
    workspaceId: "ws_team",
  });
  const regB = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: "should-not-write/mcp-connectors.json",
    approvalDbPath: path.join(tmpDir, "should-not-write/mcp.sqlite"),
    encryptionSecret: "test-secret-key",
    allowLocalhost: true,
    pgPool,
    tenantDb,
    coordinator: coordB,
    workspaceId: "ws_team",
  });

  try {
    await tenantDb.ensureSchema();
    await regA.hydrateFromDb();
    await regB.hydrateFromDb();

    const up = await regA.upsertConnector({
      id: "acme-mcp",
      name: "Acme MCP",
      endpoint: mcpUrl,
      headers: { Authorization: "Bearer super-secret-tok" },
      writePolicy: "ask",
    });
    assert.equal(up.connector.id, "acme-mcp");
    await regA.flushPendingWrites();

    // Verify NO local JSON/SQLite/seal files were created on disk in PG mode
    const entries = await fs.readdir(tmpDir);
    assert.deepEqual(entries, []);

    // Wait briefly for Redis mcp:sync or explicitly hydrate Replica B
    await new Promise(r => setTimeout(r, 40));
    await regB.hydrateFromDb();
    const listB = regB.listPublic();
    const connB = listB.find(c => c.id === "acme-mcp");
    assert.ok(connB);
    assert.equal(regB.getConnector("acme-mcp")?.headers?.Authorization, "Bearer super-secret-tok");

    // Pending tool approval saved on Replica A is atomically consumed on Replica B
    await regA.savePendingApprovalAsync("appr-1", { round: 2, tool: "create_issue", args: { title: "Fix bug" } });
    const paused = await regB.consumePendingApprovalAsync("appr-1");
    assert.equal(paused.round, 2);
    assert.equal(paused.tool, "create_issue");
    assert.equal(await regA.consumePendingApprovalAsync("appr-1"), null);
  } finally {
    regA.close();
    regB.close();
    await coordA.close();
    await coordB.close();
    await pgPool.end();
    await fs.rm(tmpDir, { recursive: true, force: true });
    await new Promise(r => mcpSrv.close(r));
    await new Promise(r => server.close(r));
  }
});

test("multi-replica Local Edge: PG workspace sync (no tenants/*.sqlite), cross-replica WS ticket, shares, and scheduler discovery", async () => {
  const { server, port } = await startMockRespServer();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aikb-mr-edge-"));
  const pgPool = createSharedMockPgPool();
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "edge" });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "edge" });

  let edgeA = null;
  let edgeB = null;
  let httpA = null;
  let httpB = null;

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);

    edgeA = createLocalEdgeRouter({
      rootDir: tmpDir,
      dbPath: path.join(tmpDir, "data", "edge-a.sqlite"),
      pgPool,
      coordinator: coordA,
      startScheduler: false,
    });
    edgeB = createLocalEdgeRouter({
      rootDir: tmpDir,
      dbPath: path.join(tmpDir, "data", "edge-b.sqlite"),
      pgPool,
      coordinator: coordB,
      startScheduler: false,
    });

    await edgeA.init();
    await edgeB.init();
    httpA = await listenExpressApp(edgeA.router);
    httpB = await listenExpressApp(edgeB.router);

    assert.equal(edgeA.isPg, true);
    assert.equal(edgeB.isPg, true);

    // Bootstrap owner auth on Replica A so we get a session cookie
    const bootRes = await fetch(`${httpA.baseUrl}/api/edge/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: httpA.baseUrl },
      body: JSON.stringify({
        email: "owner@example.com",
        passcode: "correct-horse-battery-staple",
        displayName: "Team Owner",
      }),
    });
    const bootJson = await bootRes.json();
    assert.equal(bootRes.status, 201);
    const setCookie = bootRes.headers.get("set-cookie") || "";
    const cookieMatch = setCookie.match(/ai_kb_session=[^;]+/);
    assert.ok(cookieMatch);
    const cookie = cookieMatch[0];

    // Create a second workspace on Replica A
    const wsCreateRes = await fetch(`${httpA.baseUrl}/api/edge/workspaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: httpA.baseUrl },
      body: JSON.stringify({ name: "Team One", kind: "team" }),
    });
    const wsCreateJson = await wsCreateRes.json();
    assert.equal(wsCreateRes.status, 201);
    const teamWsId = wsCreateJson.workspace?.workspaceId;
    assert.ok(teamWsId);

    // Sync a thread into teamWsId on Replica A
    const syncRes = await fetch(`${httpA.baseUrl}/api/edge/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: httpA.baseUrl,
        "x-workspace-id": teamWsId,
      },
      body: JSON.stringify({
        baseRevision: 0,
        threads: [{ id: "th_pg_1", title: "Distributed Sync Thread", role: "worker", status: "active" }],
      }),
    });
    const syncJson = await syncRes.json();
    assert.equal(syncJson.ok, true);

    // Assert NO tenants/<ws>.sqlite disk files exist!
    const tenantsDir = path.join(tmpDir, "data", "tenants");
    const hasTenantsDir = fsSync.existsSync(tenantsDir);
    if (hasTenantsDir) {
      const files = await fs.readdir(tenantsDir);
      assert.equal(files.filter(f => f.endsWith(".sqlite")).length, 0);
    }

    // Replica B reads teamWsId via HTTP and receives synced thread from PG
    const stateBRes = await fetch(`${httpB.baseUrl}/api/edge/state`, {
      headers: { Cookie: cookie, "x-workspace-id": teamWsId },
    });
    const stateBJson = await stateBRes.json();
    assert.equal(stateBRes.status, 200);
    assert.ok(stateBJson.threads.some(t => t.id === "th_pg_1" && t.title === "Distributed Sync Thread"));

    // Cross-replica WS ticket: issued on Replica A, consumed once on Replica B
    const ticketRes = await fetch(`${httpA.baseUrl}/api/edge/ws-ticket`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: httpA.baseUrl, "x-workspace-id": teamWsId },
      body: JSON.stringify({}),
    });
    const { ticket } = await ticketRes.json();
    assert.ok(ticket);
    const consumedCtx = await edgeB.consumeWsTicketWithContextAsync(ticket);
    assert.equal(consumedCtx?.workspaceId, teamWsId);
    assert.equal(await edgeA.consumeWsTicketWithContextAsync(ticket), null);

    // Cross-replica Share snapshot: created on Replica A, read on Replica B
    const shareRes = await fetch(`${httpA.baseUrl}/api/edge/shares`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: httpA.baseUrl, "x-workspace-id": teamWsId },
      body: JSON.stringify({ threadId: "th_pg_1", title: "Shared PG Thread", nodes: [{ id: "n1", role: "user", text: "Hello" }] }),
    });
    const shareJson = await shareRes.json();
    assert.equal(shareRes.status, 201);
    assert.ok(shareJson.token);
    const fetchedShare = await edgeB.getShareRecordAsync(shareJson.token);
    assert.equal(fetchedShare?.title, "Shared PG Thread");

    // Cross-replica Browser Session persistence
    await edgeA.upsertBrowserSessionAsync({
      sessionId: "bsess-1",
      workspaceId: teamWsId,
      status: "takeover_active",
      url: "https://example.com/login",
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    });
    const sessB = await edgeB.getBrowserSessionAsync("bsess-1");
    assert.equal(sessB?.url, "https://example.com/login");
    assert.equal(sessB?.workspaceId, teamWsId);

    // Scheduler cadence on a fresh replica discovers all PG workspaces
    const listedWs = await edgeB.pgSync.listAllWorkspaceIdsForScheduler();
    assert.ok(listedWs.includes(teamWsId));
  } finally {
    await edgeA?.close?.();
    await edgeB?.close?.();
    if (httpA) await new Promise(r => httpA.srv.close(r));
    if (httpB) await new Promise(r => httpB.srv.close(r));
    await coordA.close();
    await coordB.close();
    await pgPool.end();
    await fs.rm(tmpDir, { recursive: true, force: true });
    await new Promise(r => server.close(r));
  }
});

test("server.js startup wiring: awaits pgPool before store init & listen, deduplicates originReplicaId", async () => {
  const serverCode = await fs.readFile(path.join(process.cwd(), "server.js"), "utf8");
  assert.match(serverCode, /async function bootstrapDistributedServer\(\)/);
  assert.match(serverCode, /pgPool = await createPostgresPool\(process\.env\)/);
  assert.match(serverCode, /await serverJobStore\.init\(\)/);
  assert.match(serverCode, /await serverRunStore\.init\(\)/);
  assert.match(serverCode, /await localEdge\.init\(\)/);
  assert.match(serverCode, /bootstrapDistributedServer\(\)\s*\.then\(\(\) => \{\s*server\.listen/);
  assert.match(serverCode, /originReplicaId:\s*coordinator\.replicaId/);
  assert.match(serverCode, /evt\.originReplicaId\s*===\s*coordinator\.replicaId/);
});

test("server-postgres SYNC_TABLE_DEFS & flushTablesToPg: TiGER temporal intervals, versions, vectors, and composite-PK kg_tiger_edges sync", async () => {
  assert.deepEqual(SYNC_TABLE_DEFS.kg_tiger_edges.pk, ["source_id", "target_id"]);
  assert.equal(
    SYNC_TABLE_DEFS.kg_entities.cols.find(([c]) => c === "valid_to_ms")?.[1],
    "nullable_bigint"
  );
  assert.equal(
    SYNC_TABLE_DEFS.kg_edges.cols.find(([c]) => c === "valid_to_ms")?.[1],
    "nullable_bigint"
  );
  assert.ok(SYNC_TABLE_DEFS.kg_entity_versions);
  assert.ok(SYNC_TABLE_DEFS.kg_edge_versions);
  assert.ok(SYNC_TABLE_DEFS.kg_episodes.cols.some(([c]) => c === "vec_b1"));
  assert.ok(SYNC_TABLE_DEFS.kg_episodes.cols.some(([c]) => c === "vec_i8"));

  const pgPool = createSharedMockPgPool();
  const localDbA = new DatabaseSync(":memory:");
  const localDbB = new DatabaseSync(":memory:");
  const ddlSqlite = `
    CREATE TABLE kg_entities (
      entity_key TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      source_kind TEXT NOT NULL DEFAULT 'chat',
      salience REAL NOT NULL DEFAULT 0.65,
      mention_count INTEGER NOT NULL DEFAULT 1,
      meta_json TEXT NOT NULL DEFAULT '{}',
      last_seen_ms INTEGER NOT NULL DEFAULT 0,
      valid_from_ms INTEGER NOT NULL DEFAULT 0,
      valid_to_ms INTEGER DEFAULT NULL
    );
    CREATE TABLE kg_entity_versions (
      version_id TEXT PRIMARY KEY,
      entity_key TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      source_kind TEXT NOT NULL DEFAULT 'chat',
      salience REAL NOT NULL DEFAULT 0.65,
      mention_count INTEGER NOT NULL DEFAULT 1,
      meta_json TEXT NOT NULL DEFAULT '{}',
      valid_from_ms INTEGER NOT NULL DEFAULT 0,
      valid_to_ms INTEGER DEFAULT NULL
    );
    CREATE TABLE kg_tiger_edges (
      source_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      sim REAL NOT NULL DEFAULT 0,
      target_time_ms INTEGER NOT NULL DEFAULT 0,
      valid_from_ms INTEGER NOT NULL DEFAULT 0,
      valid_to_ms INTEGER DEFAULT NULL,
      is_temporal_bridge INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (source_id, target_id)
    );
  `;
  localDbA.exec(ddlSqlite);
  localDbB.exec(ddlSqlite);

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);
    const pgSync = createPostgresWorkspaceSync({ pgPool });

    localDbA.prepare(
      `INSERT INTO kg_entities (entity_key, entity_type, label, summary, source_kind, salience, mention_count, meta_json, last_seen_ms, valid_from_ms, valid_to_ms)
       VALUES (?, 'topic', ?, ?, 'tracker', 0.9, 2, '{}', 2000, 1000, NULL)`
    ).run("topic:ratio", "Ratio", "Active version");
    localDbA.prepare(
      `INSERT INTO kg_entity_versions (version_id, entity_key, entity_type, label, summary, source_kind, salience, mention_count, meta_json, valid_from_ms, valid_to_ms)
       VALUES (?, 'topic:ratio', 'topic', 'Ratio', 'Prior version', 'tracker', 0.7, 1, '{}', 500, 1000)`
    ).run("ver-1");
    // Same source_id with multiple target_ids tests composite PK flush
    localDbA.prepare(
      `INSERT INTO kg_tiger_edges (source_id, target_id, sim, target_time_ms, valid_from_ms, valid_to_ms, is_temporal_bridge)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run("ep-1", "ep-2", 0.91, 1500, 1000, null, 0);
    localDbA.prepare(
      `INSERT INTO kg_tiger_edges (source_id, target_id, sim, target_time_ms, valid_from_ms, valid_to_ms, is_temporal_bridge)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run("ep-1", "ep-3", 0.84, 2500, 1000, 3000, 1);

    const flushed = await pgSync.flushTablesToPg({
      workspaceId: "ws_tiger_sync",
      sqliteDb: localDbA,
      tableNames: ["kg_entities", "kg_entity_versions", "kg_tiger_edges"],
    });
    assert.equal(flushed.flushed, true);

    // Delete one edge locally and re-flush to verify composite PK stale-row pruning
    localDbA.prepare("DELETE FROM kg_tiger_edges WHERE source_id = ? AND target_id = ?").run("ep-1", "ep-3");
    await pgSync.flushTablesToPg({
      workspaceId: "ws_tiger_sync",
      sqliteDb: localDbA,
      tableNames: ["kg_tiger_edges"],
    });

    const hydrated = await pgSync.hydrateWorkspaceFromPg({
      workspaceId: "ws_tiger_sync",
      sqliteDb: localDbB,
      force: true,
    });
    assert.equal(hydrated.hydrated, true);

    const entB = localDbB.prepare("SELECT * FROM kg_entities WHERE entity_key = ?").get("topic:ratio");
    assert.equal(entB.valid_from_ms, 1000);
    assert.equal(entB.valid_to_ms, null);

    const verB = localDbB.prepare("SELECT * FROM kg_entity_versions WHERE version_id = ?").get("ver-1");
    assert.equal(verB.valid_from_ms, 500);
    assert.equal(verB.valid_to_ms, 1000);

    const edgesB = localDbB.prepare("SELECT * FROM kg_tiger_edges ORDER BY target_id ASC").all();
    assert.equal(edgesB.length, 1);
    assert.equal(edgesB[0].source_id, "ep-1");
    assert.equal(edgesB[0].target_id, "ep-2");
    assert.equal(edgesB[0].valid_to_ms, null);
  } finally {
    localDbA.close();
    localDbB.close();
    await pgPool.end();
  }
});

test("Postgres sync preserves FeAVL workspace_doc_revisions across composite (doc_key, version) rows and multi-replica hydration", async () => {
  const pgPool = createSharedMockPgPool();
  const localDbA = new DatabaseSync(":memory:");
  const localDbB = new DatabaseSync(":memory:");
  const revDdl = `
    CREATE TABLE workspace_doc_revisions (
      doc_key TEXT NOT NULL,
      version INTEGER NOT NULL,
      root_id TEXT NOT NULL DEFAULT '',
      hash61 TEXT NOT NULL DEFAULT '',
      content_bytes INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'doc_write',
      reason TEXT NOT NULL DEFAULT '',
      grammar_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (doc_key, version)
    );
  `;
  localDbA.exec(revDdl);
  localDbB.exec(revDdl);

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);
    assert.ok(SYNC_TABLE_DEFS.workspace_doc_revisions);
    const pgSync = createPostgresWorkspaceSync({ pgPool });

    localDbA.prepare(
      `INSERT INTO workspace_doc_revisions (doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run("core/Quant.md", 1, "L1", "0001", 20, "init", "v1", '{"format":"feavl-grammar-v1"}', "2026-12-15T01:00:00Z");
    localDbA.prepare(
      `INSERT INTO workspace_doc_revisions (doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run("core/Quant.md", 2, "N2", "0002", 28, "edit", "v2", '{"format":"feavl-grammar-v1"}', "2026-12-15T02:00:00Z");

    const flushed = await pgSync.flushTablesToPg({
      workspaceId: "ws_feavl_pg",
      sqliteDb: localDbA,
      tableNames: ["workspace_doc_revisions"],
    });
    assert.equal(flushed.flushed, true);

    const hydrated = await pgSync.hydrateWorkspaceFromPg({
      workspaceId: "ws_feavl_pg",
      sqliteDb: localDbB,
      force: true,
    });
    assert.equal(hydrated.hydrated, true);

    const rowsB = localDbB.prepare("SELECT * FROM workspace_doc_revisions ORDER BY version ASC").all();
    assert.equal(rowsB.length, 2);
    assert.equal(rowsB[0].doc_key, "core/Quant.md");
    assert.equal(rowsB[0].version, 1);
    assert.equal(rowsB[1].version, 2);
    assert.equal(rowsB[1].reason, "v2");
  } finally {
    localDbA.close();
    localDbB.close();
    await pgPool.end();
  }
});

test("Postgres sync preserves AeroSketch aerosketch_streams across multi-replica flush and hydration", async () => {
  const pgPool = createSharedMockPgPool();
  const localDbA = new DatabaseSync(":memory:");
  const localDbB = new DatabaseSync(":memory:");
  const aeroDdl = `
    CREATE TABLE aerosketch_streams (
      stream_key TEXT PRIMARY KEY,
      dim INTEGER NOT NULL DEFAULT 6,
      total_samples INTEGER NOT NULL DEFAULT 0,
      min_ts_ms INTEGER NOT NULL DEFAULT 0,
      max_ts_ms INTEGER NOT NULL DEFAULT 0,
      sketch_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT ''
    );
  `;
  localDbA.exec(aeroDdl);
  localDbB.exec(aeroDdl);

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);
    assert.ok(SYNC_TABLE_DEFS.aerosketch_streams);
    const pgSync = createPostgresWorkspaceSync({ pgPool });

    const { createSqlAeroSketchStore } = await import("../web/lib/aerosketch-core.mjs");
    const { wrapNodeSqlite } = await import("../web/lib/edge-storage-core.mjs");

    const storeA = createSqlAeroSketchStore({ sql: wrapNodeSqlite(localDbA) });
    storeA.recordBatch(
      [
        { tsMs: 1_760_000_000_000, mistakeRate: 0.1, queryHardness: 0.25, retrievalLatencyMs: 120 },
        { tsMs: 1_760_000_060_000, mistakeRate: 0.4, queryHardness: 0.85, retrievalLatencyMs: 390 },
      ],
      { streamKey: "pg-global", tsMs: 1_760_000_060_000 }
    );

    const flushed = await pgSync.flushTablesToPg({
      workspaceId: "ws_aero_pg",
      sqliteDb: localDbA,
      tableNames: ["aerosketch_streams"],
    });
    assert.equal(flushed.flushed, true);

    const hydrated = await pgSync.hydrateWorkspaceFromPg({
      workspaceId: "ws_aero_pg",
      sqliteDb: localDbB,
      force: true,
    });
    assert.equal(hydrated.hydrated, true);

    const storeB = createSqlAeroSketchStore({ sql: wrapNodeSqlite(localDbB) });
    const qB = storeB.query({ streamKey: "pg-global" });
    assert.equal(qB.summary.sampleCount, 2);
    assert.ok(qB.summary.means.retrievalLatencyMs > 200);
    assert.ok(qB.summary.pairs.queryHardness__retrievalLatencyMs.correlation > 0.9);
  } finally {
    localDbA.close();
    localDbB.close();
    await pgPool.end();
  }
});

test("Postgres sync preserves CAV-SkipList cav_merkle_nodes across multi-replica flush and hydration", async () => {
  const pgPool = createSharedMockPgPool();
  const localDbA = new DatabaseSync(":memory:");
  const localDbB = new DatabaseSync(":memory:");
  const cavDdl = `
    CREATE TABLE cav_merkle_nodes (
      composite_key TEXT PRIMARY KEY,
      namespace TEXT NOT NULL DEFAULT 'meta',
      item_key TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at_ms INTEGER NOT NULL DEFAULT 0,
      tombstone INTEGER NOT NULL DEFAULT 0,
      value_hash TEXT NOT NULL DEFAULT '',
      chain_hash TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      history_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT ''
    );
  `;
  localDbA.exec(cavDdl);
  localDbB.exec(cavDdl);

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);
    assert.ok(SYNC_TABLE_DEFS.cav_merkle_nodes);
    const pgSync = createPostgresWorkspaceSync({ pgPool });

    const { createSqlCavSkipListStore, verifyCavMembershipProof } = await import("../web/lib/cav-skiplist-core.mjs");
    const { wrapNodeSqlite } = await import("../web/lib/edge-storage-core.mjs");

    const storeA = createSqlCavSkipListStore({ sql: wrapNodeSqlite(localDbA) });
    storeA.upsertEntry("threads", "th-pg-1", { title: "Algebra", status: "done" }, { updatedAtMs: 1_760_000_000_000 });
    storeA.recordStandingRulesAndAudit({
      rules: [{ id: "sr-pg-1", label: "Allow KB", toolName: "search_kb_hybrid", action: "allow" }],
      auditLog: [{
        id: "aud-1",
        ruleId: "sr-pg-1",
        toolName: "search_kb_hybrid",
        decision: "auto_approved",
        createdAtMs: 1_760_000_000_100,
      }],
      nowMs: 1_760_000_000_200,
    });
    storeA.recordTaintStatus({
      workspaceId: "ws_cav_pg",
      taintState: { workspaceTainted: true, taintReasons: ["untrusted web"], files: {} },
      nowMs: 1_760_000_000_300,
    });

    const stateA = storeA.getMerkleState();
    const flushed = await pgSync.flushTablesToPg({
      workspaceId: "ws_cav_pg",
      sqliteDb: localDbA,
      tableNames: ["cav_merkle_nodes"],
    });
    assert.equal(flushed.flushed, true);

    const hydrated = await pgSync.hydrateWorkspaceFromPg({
      workspaceId: "ws_cav_pg",
      sqliteDb: localDbB,
      force: true,
    });
    assert.equal(hydrated.hydrated, true);

    const storeB = createSqlCavSkipListStore({ sql: wrapNodeSqlite(localDbB) });
    const stateB = storeB.getMerkleState();
    assert.equal(stateB.rootHash, stateA.rootHash);
    assert.equal(stateB.entryCount, stateA.entryCount);
    const proofB = storeB.getProof("taint_status", "workspace:ws_cav_pg");
    assert.equal(verifyCavMembershipProof(proofB, stateA.rootHash).valid, true);
  } finally {
    localDbA.close();
    localDbB.close();
    await pgPool.end();
  }
});

