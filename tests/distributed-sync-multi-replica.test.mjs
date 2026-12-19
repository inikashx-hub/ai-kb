import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import express from "express";

import { createDistributedCoordinator } from "../server-redis.mjs";
import { POSTGRES_TENANT_DDL, createTenantDatabase } from "../server-postgres.mjs";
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

function createRespFrameParser() {
  let buf = Buffer.alloc(0);
  const push = chunk => {
    buf = Buffer.concat([buf, chunk]);
    const frames = [];
    while (buf.length > 0) {
      if (buf[0] === 42) {
        const firstCrlf = buf.indexOf("\r\n");
        if (firstCrlf < 0) break;
        const count = parseInt(buf.slice(1, firstCrlf).toString("utf8"), 10);
        let pos = firstCrlf + 2;
        const args = [];
        let incomplete = false;
        for (let i = 0; i < count; i++) {
          if (pos >= buf.length) { incomplete = true; break; }
          if (buf[pos] !== 36) { incomplete = true; break; }
          const lenEnd = buf.indexOf("\r\n", pos);
          if (lenEnd < 0) { incomplete = true; break; }
          const byteLen = parseInt(buf.slice(pos + 1, lenEnd).toString("utf8"), 10);
          const dataStart = lenEnd + 2;
          if (dataStart + byteLen + 2 > buf.length) { incomplete = true; break; }
          args.push(buf.slice(dataStart, dataStart + byteLen).toString("utf8"));
          pos = dataStart + byteLen + 2;
        }
        if (incomplete) break;
        frames.push(args);
        buf = buf.slice(pos);
      } else {
        const crlf = buf.indexOf("\r\n");
        if (crlf < 0) break;
        const line = buf.slice(0, crlf).toString("utf8").trim();
        buf = buf.slice(crlf + 2);
        if (line) frames.push(line.split(/\s+/));
      }
    }
    return frames;
  };
  return { push };
}

function startMockRespServer() {
  const kv = new Map();
  const subscribers = new Map();

  const execCmd = (socket, args, inMulti = false) => {
    const cmd = String(args[0] || "").toUpperCase();
    if (cmd === "HELLO") return Buffer.from("-ERR unknown command 'HELLO'\r\n");
    if (cmd === "INFO") return encodeRespValue("");
    if (cmd === "PING") return Buffer.from("+PONG\r\n");
    if (cmd === "CLIENT" || cmd === "SELECT") return Buffer.from("+OK\r\n");
    if (cmd === "QUIT") return Buffer.from("+OK\r\n");
    if (cmd === "SET") {
      const [, key, val, ...opts] = args;
      const upperOpts = opts.map(o => String(o).toUpperCase());
      const hasNx = upperOpts.includes("NX");
      const pxIdx = upperOpts.indexOf("PX");
      const exIdx = upperOpts.indexOf("EX");
      const ttlMs = pxIdx >= 0 ? Number(opts[pxIdx + 1]) : exIdx >= 0 ? Number(opts[exIdx + 1]) * 1000 : 0;
      const existing = kv.get(key);
      if (hasNx && existing && (!existing.exp || existing.exp > Date.now())) {
        return Buffer.from("$-1\r\n");
      }
      kv.set(key, { val, exp: ttlMs > 0 ? Date.now() + ttlMs : 0 });
      return Buffer.from("+OK\r\n");
    }
    if (cmd === "GET") {
      const entry = kv.get(args[1]);
      if (!entry || (entry.exp && entry.exp <= Date.now())) {
        kv.delete(args[1]);
        return Buffer.from("$-1\r\n");
      }
      return encodeRespValue(entry.val);
    }
    if (cmd === "GETDEL") {
      const entry = kv.get(args[1]);
      kv.delete(args[1]);
      if (!entry || (entry.exp && entry.exp <= Date.now())) {
        return Buffer.from("$-1\r\n");
      }
      return encodeRespValue(entry.val);
    }
    if (cmd === "DEL") {
      const existed = kv.delete(args[1]) ? 1 : 0;
      return Buffer.from(`:${existed}\r\n`);
    }
    if (cmd === "SUBSCRIBE" && !inMulti) {
      const chunks = [];
      for (const ch of args.slice(1)) {
        let set = subscribers.get(ch);
        if (!set) {
          set = new Set();
          subscribers.set(ch, set);
        }
        set.add(socket);
        chunks.push(encodeRespValue(["subscribe", ch, set.size]));
      }
      return Buffer.concat(chunks);
    }
    if (cmd === "UNSUBSCRIBE" && !inMulti) {
      const chunks = [];
      for (const ch of args.slice(1)) {
        const set = subscribers.get(ch);
        if (set) set.delete(socket);
        chunks.push(encodeRespValue(["unsubscribe", ch, set ? set.size : 0]));
      }
      return Buffer.concat(chunks);
    }
    if (cmd === "PUBLISH") {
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
      return Buffer.from(`:${count}\r\n`);
    }
    return Buffer.from("+OK\r\n");
  };

  const server = net.createServer(socket => {
    const parser = createRespFrameParser();
    let multiQueue = null;
    socket.on("data", chunk => {
      const frames = parser.push(chunk);
      for (const args of frames) {
        if (!Array.isArray(args) || args.length === 0) continue;
        const cmd = String(args[0]).toUpperCase();
        if (cmd === "MULTI") {
          multiQueue = [];
          socket.write("+OK\r\n");
          continue;
        }
        if (cmd === "EXEC") {
          const q = multiQueue || [];
          multiQueue = null;
          const results = q.map(qArgs => execCmd(socket, qArgs, true));
          socket.write(Buffer.concat([Buffer.from(`*${results.length}\r\n`), ...results]));
          continue;
        }
        if (multiQueue) {
          multiQueue.push(args);
          socket.write("+QUEUED\r\n");
          continue;
        }
        socket.write(execCmd(socket, args, false));
        if (cmd === "QUIT") socket.end();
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

test("multi-replica Redis coordinator: isRemoteEnabled, atomic consumeKey, lock release, and RPC bridge", async () => {
  const { server, port } = await startMockRespServer();
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  try {
    assert.equal(coordA.isRemoteEnabled(), true);
    assert.equal(coordB.isRemoteEnabled(), true);
    assert.equal(coordA.isClustered, true);
    assert.notEqual(coordA.replicaId, coordB.replicaId);

    // Wait briefly for initial Redis subscriptions (RPC channels) to be active
    await new Promise(r => setTimeout(r, 40));

    // Atomic single-use consumeKey across replicas
    await coordA.setEx("ticket:t1", { userId: "u1", workspaceId: "ws_1" }, 30_000);
    const first = await coordB.consumeKey("ticket:t1");
    assert.equal(JSON.parse(first).userId, "u1");
    const replay = await coordA.consumeKey("ticket:t1");
    assert.equal(replay, null);

    // Distributed lock with mutual exclusion and release()
    const lockA = await coordA.acquireLock("scheduler", 5000);
    assert.equal(lockA.acquired, true);
    const lockB = await coordB.acquireLock("scheduler", 5000);
    assert.equal(lockB.acquired, false);
    await lockA.release();
    const lockB2 = await coordB.acquireLock("scheduler", 5000);
    assert.equal(lockB2.acquired, true);
    await lockB2.release();

    // Cluster RPC from Replica A to Replica B
    coordB.registerReplicaRpcHandler(async msg => ({
      handledBy: coordB.replicaId,
      echoed: msg.payload,
    }));
    await new Promise(r => setTimeout(r, 40));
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
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });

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
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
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
    await new Promise(r => setTimeout(r, 150));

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
    for (let i = 0; i < 20 && !ctrlA.signal.aborted; i += 1) {
      await new Promise(r => setTimeout(r, 25));
    }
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
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });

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
  const coordA = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  const coordB = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });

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
    assert.equal(bootJson.ok, true);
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

test("server startup wiring: awaits pgPool before store init & listen, deduplicates originReplicaId", async () => {
  const indexCode = await fs.readFile(path.join(process.cwd(), "src", "server", "index.ts"), "utf8");
  const runtimeCode = await fs.readFile(path.join(process.cwd(), "src", "server", "services", "workspace-runtime.ts"), "utf8");

  assert.match(runtimeCode, /async function bootstrapDistributedServer\(\)/);
  assert.match(runtimeCode, /pgPool = await createPostgresPool\(process\.env\)/);
  assert.match(runtimeCode, /await serverJobStore\.init\(\)/);
  assert.match(runtimeCode, /await serverRunStore\.init\(\)/);
  assert.match(runtimeCode, /await localEdge\.init\(\)/);
  assert.match(indexCode, /\.bootstrapDistributedServer\(\)[\s\S]*?\.then\(\(\) => \{\s*server\.listen/);
  assert.match(runtimeCode, /originReplicaId:\s*coordinator\.replicaId/);
  assert.match(runtimeCode, /evt\.originReplicaId\s*&&\s*evt\.originReplicaId\s*===\s*coordinator\.replicaId/);
});
