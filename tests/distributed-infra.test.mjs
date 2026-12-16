import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import {
  RespParser,
  encodeRespCommand,
  createMemoryCoordinator,
  createRedisCoordinator,
  createDistributedCoordinator,
} from "../server-redis.mjs";
import {
  POSTGRES_TENANT_DDL,
  resolvePostgresConfig,
  convertQuestionPlaceholdersToDollar,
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
          const key = args[3];
          const arg = args[4];
          const entry = kv.get(key);
          if (String(args[1]).includes("pexpire")) {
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
            for (const [k, v] of h.entries()) {
              out.push(k, v);
            }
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

test("distributed-infra: memory coordinator locks, hashes, counters, pub/sub, and requestReply", async () => {
  const coord = createDistributedCoordinator({ redisUrl: "" });
  assert.equal(coord.mode, "memory");
  assert.equal(coord.isDistributed, false);

  const l1 = await coord.acquireLock("sched", 5000, "node-a");
  assert.equal(l1.acquired, true);
  const l2 = await coord.acquireLock("sched", 5000, "node-b");
  assert.equal(l2.acquired, false);
  await coord.releaseLock("sched", "node-a");
  const l3 = await coord.acquireLock("sched", 5000, "node-b");
  assert.equal(l3.acquired, true);

  await coord.setHashField("cooldowns", "k1:modelA", JSON.stringify({ until: 12345 }));
  const hash = await coord.getHash("cooldowns");
  assert.ok(hash["k1:modelA"].includes("12345"));
  assert.equal(await coord.incrWindow("rate:ws_1", 10_000), 1);
  assert.equal(await coord.incrWindow("rate:ws_1", 10_000), 2);

  await coord.subscribe("rpc:echo", async msg => {
    await coord.publish(msg.replyTo, { ok: true, echoed: msg.hello });
  });
  const reply = await coord.requestReply("rpc:echo", { hello: "world" }, 2000);
  assert.equal(reply.ok, true);
  assert.equal(reply.echoed, "world");
  await coord.close();
});

test("distributed-infra: real TCP RESP Redis coordinator handles commands, Lua locks, hashes, and pub/sub", async () => {
  const { server, port } = await startMockRespServer();
  const coord = createRedisCoordinator({ redisUrl: `redis://127.0.0.1:${port}`, namespace: "testns" });
  try {
    assert.equal(coord.mode, "redis");
    assert.equal(coord.isDistributed, true);
    assert.equal(await coord.ping(), "PONG");

    await coord.setEx("k1", { a: 1 }, 5000);
    assert.deepEqual(JSON.parse(await coord.get("k1")), { a: 1 });

    const lockA = await coord.acquireLock("leader", 5000, "replica-a");
    const lockB = await coord.acquireLock("leader", 5000, "replica-b");
    assert.equal(lockA.acquired, true);
    assert.equal(lockB.acquired, false);
    assert.equal(await coord.releaseLock("leader", "replica-b"), false);
    assert.equal(await coord.releaseLock("leader", "replica-a"), true);

    await coord.setHashField("cd", "idx0", "999");
    assert.equal((await coord.getHash("cd")).idx0, "999");
    await coord.delHashField("cd", "idx0");
    assert.deepEqual(await coord.getHash("cd"), {});

    const received = [];
    const unsub = await coord.subscribe("ws:team_alpha:events", msg => {
      received.push(msg);
    });
    const delivered = await coord.publish("ws:team_alpha:events", { type: "run_step", seq: 4 });
    assert.equal(delivered, 1);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(received.length, 1);
    assert.equal(received[0].type, "run_step");
    assert.equal(received[0].seq, 4);
    await unsub();
  } finally {
    await coord.close();
    await new Promise(r => server.close(r));
  }
});

test("distributed-infra: PostgreSQL DDL, SQL placeholder conversion, and dual Postgres/SQLite facade", async () => {
  assert.ok(POSTGRES_TENANT_DDL.includes("CREATE TABLE IF NOT EXISTS workspaces"));
  assert.ok(POSTGRES_TENANT_DDL.includes("CREATE TABLE IF NOT EXISTS workspace_members"));
  assert.ok(POSTGRES_TENANT_DDL.includes("workspace_id TEXT NOT NULL"));

  const pgSql = convertQuestionPlaceholdersToDollar(
    "SELECT * FROM threads WHERE workspace_id = ? AND role = '?' AND deleted = ?"
  );
  assert.equal(pgSql, "SELECT * FROM threads WHERE workspace_id = $1 AND role = '?' AND deleted = $2");

  const cfg = resolvePostgresConfig({
    SQL_HOST: "10.0.0.5",
    SQL_PORT: "5432",
    SQL_USER: "postgres",
    SQL_PASSWORD: "pw",
    SQL_DB_NAME: "aikb",
    PGSSLMODE: "require",
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.host, "10.0.0.5");
  assert.equal(cfg.ssl.rejectUnauthorized, false);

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
  assert.equal(recordedQueries[1].sql, "SELECT * FROM users WHERE user_id = $1");
  assert.deepEqual(recordedQueries[1].params, ["u1"]);

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT)");
  const sqDb = createTenantDatabase({ sqliteDb: sqlite });
  assert.equal(sqDb.mode, "sqlite");
  await sqDb.transaction(async tx => {
    await tx.exec("INSERT INTO items (id, val) VALUES (?, ?)", ["a", "1"]);
  });
  const got = await sqDb.queryOne("SELECT val FROM items WHERE id = ?", ["a"]);
  assert.equal(got.val, "1");
  sqlite.close();
});

test("distributed-infra: tenant object store enforces tenants/<workspaceId>/... prefix across local and S3 modes", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aikb-obj-"));
  try {
    const localStore = createTenantObjectStore({ env: {}, dataDir: tmpDir });
    assert.equal(localStore.mode, "local_disk");
    await localStore.putJson("team-alpha", "artifacts", "brief.json", { title: "Alpha" });
    const fetched = await localStore.getJson("team-alpha", "artifacts", "brief.json");
    assert.deepEqual(fetched, { title: "Alpha" });
    const crossTenant = await localStore.getJson("team-beta", "artifacts", "brief.json");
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
