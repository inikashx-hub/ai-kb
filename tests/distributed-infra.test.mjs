import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createDistributedCoordinator } from "../server-redis.mjs";
import {
  POSTGRES_TENANT_DDL,
  convertQuestionPlaceholdersToDollar,
  extractMutatedTableNames,
  createTenantDatabase,
} from "../server-postgres.mjs";
import { createTenantObjectStore } from "../server-object-store.mjs";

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
        // '*' Array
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

test("distributed-infra: memory coordinator locks, setEx/get/consumeKey, pub/sub, and local replica RPC", async () => {
  const coord = createDistributedCoordinator({ redisUrl: "" });
  assert.equal(coord.mode, "memory");
  assert.equal(coord.isDistributed, false);
  assert.equal(coord.isRemoteEnabled(), false);

  const l1 = await coord.acquireLock("sched", 5000);
  assert.equal(l1.acquired, true);
  const l2 = await coord.acquireLock("sched", 5000);
  assert.equal(l2.acquired, false);
  await l1.release();
  const l3 = await coord.acquireLock("sched", 5000);
  assert.equal(l3.acquired, true);
  await l3.release();

  await coord.setEx("rate:ws_1", { count: 1 }, 60);
  assert.deepEqual(JSON.parse(await coord.get("rate:ws_1")), { count: 1 });
  assert.deepEqual(JSON.parse(await coord.consumeKey("rate:ws_1")), { count: 1 });
  assert.equal(await coord.get("rate:ws_1"), null);

  const events = [];
  const unsub = coord.subscribe("rpc:echo", msg => events.push(msg));
  await coord.publish("rpc:echo", { hello: "world" });
  assert.deepEqual(events, [{ hello: "world" }]);
  unsub();

  coord.registerReplicaRpcHandler(async msg => ({ ok: true, echoed: msg.hello }));
  const rpcReply = await coord.requestReplicaRpc(coord.replicaId, { hello: "world" });
  assert.deepEqual(rpcReply, { ok: true, echoed: "world" });

  await coord.close();
});

test("distributed-infra: real TCP RESP Redis coordinator handles setEx/consumeKey, NX locks, and pub/sub", async () => {
  const { server, port } = await startMockRespServer();
  const coord = createDistributedCoordinator({ redisUrl: `redis://127.0.0.1:${port}` });
  try {
    assert.equal(coord.mode, "redis");
    assert.equal(coord.isDistributed, true);
    assert.equal(coord.isRemoteEnabled(), true);

    await coord.setEx("k1", { a: 1 }, 60);
    assert.deepEqual(JSON.parse(await coord.get("k1")), { a: 1 });
    assert.deepEqual(JSON.parse(await coord.consumeKey("k1")), { a: 1 });
    assert.equal(await coord.get("k1"), null);

    const lockA = await coord.acquireLock("leader", 5000);
    const lockB = await coord.acquireLock("leader", 5000);
    assert.equal(lockA.acquired, true);
    assert.equal(lockB.acquired, false);
    await lockA.release();
    const lockB2 = await coord.acquireLock("leader", 5000);
    assert.equal(lockB2.acquired, true);
    await lockB2.release();

    const received = [];
    const unsub = coord.subscribe("ws:team_alpha:events", msg => {
      received.push(msg);
    });
    await new Promise(r => setTimeout(r, 40));
    const delivered = await coord.publish("ws:team_alpha:events", { type: "run_step", seq: 4 });
    assert.equal(delivered, 1);
    await new Promise(r => setTimeout(r, 40));
    assert.equal(received.length, 1);
    assert.equal(received[0].type, "run_step");
    assert.equal(received[0].seq, 4);
    unsub();
  } finally {
    await coord.close();
    await new Promise(r => server.close(r));
  }
});

test("distributed-infra: PostgreSQL DDL, SQL placeholder conversion, mutated table parsing, and dual Postgres/SQLite facade", async () => {
  assert.ok(POSTGRES_TENANT_DDL.includes("CREATE TABLE IF NOT EXISTS workspaces"));
  assert.ok(POSTGRES_TENANT_DDL.includes("CREATE TABLE IF NOT EXISTS workspace_members"));
  assert.ok(POSTGRES_TENANT_DDL.includes("workspace_id TEXT NOT NULL"));

  const pgSql = convertQuestionPlaceholdersToDollar(
    "SELECT * FROM threads WHERE workspace_id = ? AND role = '?' AND deleted = ?"
  );
  assert.equal(pgSql, "SELECT * FROM threads WHERE workspace_id = $1 AND role = '?' AND deleted = $2");
  assert.deepEqual(
    extractMutatedTableNames("INSERT INTO notes VALUES ('a'); UPDATE folders SET x = 1;"),
    ["notes", "folders"]
  );

  const recordedQueries = [];
  const fakePool = {
    async query(sql, params) {
      recordedQueries.push({ sql, params });
      return { rows: [{ ok: 1 }], rowCount: 1 };
    },
  };
  const pgDb = createTenantDatabase({ pgPool: fakePool });
  assert.equal(pgDb.mode, "postgres");
  await pgDb.ensureSchema();
  const row = await pgDb.queryOne("SELECT * FROM users WHERE user_id = ?", ["u1"]);
  assert.equal(row.ok, 1);
  const selectQuery = recordedQueries.find(q => q.sql.startsWith("SELECT * FROM users"));
  assert.ok(selectQuery);
  assert.equal(selectQuery.sql, "SELECT * FROM users WHERE user_id = $1");
  assert.deepEqual(selectQuery.params, ["u1"]);

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT)");
  const sqDb = createTenantDatabase({ sqliteDb: sqlite });
  assert.equal(sqDb.mode, "sqlite");
  await sqDb.exec("INSERT INTO items (id, val) VALUES (?, ?)", ["a", "1"]);
  const got = await sqDb.queryOne("SELECT val FROM items WHERE id = ?", ["a"]);
  assert.equal(got.val, "1");
  sqlite.close();
});

test("distributed-infra: tenant object store enforces tenants/<workspaceId>/... prefix across local and S3 modes", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aikb-obj-"));
  try {
    const localStore = createTenantObjectStore({ env: {}, dataDir: tmpDir });
    assert.equal(localStore.mode, "local_disk");
    const putLocal = await localStore.putObject(
      "team-alpha",
      "artifacts",
      "brief.json",
      JSON.stringify({ title: "Alpha" }),
      "application/json"
    );
    assert.equal(putLocal.key, "tenants/team-alpha/artifacts/brief.json");
    const fetched = await localStore.getObject("team-alpha", "artifacts", "brief.json");
    assert.deepEqual(JSON.parse(fetched.bytes.toString("utf8")), { title: "Alpha" });
    const crossTenant = await localStore.getObject("team-beta", "artifacts", "brief.json");
    assert.equal(crossTenant, null);

    const reqs = [];
    const s3Store = createTenantObjectStore({
      env: {
        S3_ENDPOINT: "https://s3.us-east-005.backblazeb2.com",
        S3_BUCKET: "aikb-tenants",
        S3_ACCESS_KEY_ID: "key123",
        S3_SECRET_ACCESS_KEY: "secret123",
        S3_REGION: "us-east-005",
      },
      fetchImpl: async (url, init) => {
        reqs.push({ url, method: init.method, auth: init.headers.Authorization });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { ETag: '"abc"' } });
      },
    });
    assert.equal(s3Store.mode, "s3");
    const putRes = await s3Store.putObject("ws_99", "vm-snapshots", "snap1.tar.gz.enc", Buffer.from("sealed"));
    assert.equal(putRes.key, "tenants/ws_99/vm-snapshots/snap1.tar.gz.enc");
    assert.ok(reqs[0].url.endsWith("/aikb-tenants/tenants/ws_99/vm-snapshots/snap1.tar.gz.enc"));
    assert.ok(reqs[0].auth.startsWith("AWS4-HMAC-SHA256 Credential=key123/"));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
