/**
 * server-redis.mjs
 *
 * Redis distributed coordination layer backed by `ioredis` (with connection pooling,
 * exponential backoff + jitter, Sentinel & Cluster support, automatic pub/sub
 * resubscription, and atomic Lua operations), plus RESP2/RESP3 helpers and a
 * drop-in in-memory coordinator for single-node local development.
 */

import crypto from "node:crypto";
import Redis, { Cluster } from "ioredis";

// ---------------------------------------------------------------------------
// RESP2/RESP3 incremental frame parser & encoder (retained for wire/test tooling)
// ---------------------------------------------------------------------------
export function encodeRespCommand(args = []) {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const buf = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg ?? ""), "utf8");
    parts.push(`$${buf.length}\r\n`);
    parts.push(buf);
    parts.push("\r\n");
  }
  return Buffer.concat(parts.map(p => (Buffer.isBuffer(p) ? p : Buffer.from(p, "utf8"))));
}

export class RespParser {
  constructor() {
    this.buf = Buffer.alloc(0);
  }

  push(chunk) {
    if (!chunk || chunk.length === 0) return [];
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const frames = [];
    while (this.buf.length > 0) {
      const res = this.#parseAt(0);
      if (!res) break;
      frames.push(res.value);
      this.buf = this.buf.subarray(res.nextOffset);
    }
    return frames;
  }

  #readLine(offset) {
    const idx = this.buf.indexOf("\r\n", offset);
    if (idx < 0) return null;
    return {
      line: this.buf.subarray(offset, idx).toString("utf8"),
      nextOffset: idx + 2,
    };
  }

  #parseAt(offset) {
    if (offset >= this.buf.length) return null;
    const prefix = String.fromCharCode(this.buf[offset]);

    if (prefix === "+" || prefix === "-" || prefix === ":") {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      if (prefix === "+") return { value: lineRes.line, nextOffset: lineRes.nextOffset };
      if (prefix === ":") return { value: Number(lineRes.line), nextOffset: lineRes.nextOffset };
      const err = new Error(lineRes.line);
      err.isRedisError = true;
      return { value: err, nextOffset: lineRes.nextOffset };
    }

    if (prefix === "$") {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const len = Number.parseInt(lineRes.line, 10);
      if (len < 0) return { value: null, nextOffset: lineRes.nextOffset };
      const end = lineRes.nextOffset + len;
      if (this.buf.length < end + 2) return null;
      const str = this.buf.subarray(lineRes.nextOffset, end).toString("utf8");
      return { value: str, nextOffset: end + 2 };
    }

    if (prefix === "*" || prefix === ">") {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const count = Number.parseInt(lineRes.line, 10);
      if (count < 0) return { value: null, nextOffset: lineRes.nextOffset };
      const arr = [];
      let cursor = lineRes.nextOffset;
      for (let i = 0; i < count; i++) {
        const item = this.#parseAt(cursor);
        if (!item) return null;
        arr.push(item.value);
        cursor = item.nextOffset;
      }
      return { value: arr, nextOffset: cursor };
    }

    if (prefix === "_") {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      return { value: null, nextOffset: lineRes.nextOffset };
    }

    const lineRes = this.#readLine(offset);
    if (!lineRes) return null;
    return { value: lineRes.line, nextOffset: lineRes.nextOffset };
  }
}

export function parseRedisUrl(rawUrl = "") {
  const clean = String(rawUrl || "").trim();
  if (!clean) return null;
  const u = new URL(clean);
  const useTls = u.protocol === "rediss:";
  const host = u.hostname || "127.0.0.1";
  const port = Number(u.port || (useTls ? 6380 : 6379));
  const password = u.password ? decodeURIComponent(u.password) : "";
  const username = u.username ? decodeURIComponent(u.username) : "";
  const dbPath = (u.pathname || "").replace(/^\/+/, "");
  const db = dbPath ? Math.max(0, Number.parseInt(dbPath, 10) || 0) : 0;
  return { host, port, tls: useTls, password, username, db };
}

export function computeRedisReconnectDelayMs(times = 0, { baseMs = 50, maxMs = 10_000, randomFn = Math.random } = {}) {
  const attempt = Math.max(0, Math.min(12, Number(times) || 0));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.floor(Math.min(1_000, exp * 0.25) * Math.max(0, Math.min(1, Number(randomFn()) || 0)));
  return Math.min(maxMs, Math.round(exp + jitter));
}

function parseEndpointList(raw = "", defaultPort = 6379) {
  const items = Array.isArray(raw)
    ? raw
    : String(raw || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
  const nodes = [];
  for (const item of items) {
    if (item && typeof item === "object" && item.host) {
      nodes.push({
        host: String(item.host).trim(),
        port: Number(item.port || defaultPort) || defaultPort,
      });
      continue;
    }
    const str = String(item || "").trim();
    if (!str) continue;
    if (/^rediss?:\/\//i.test(str)) {
      const parsed = parseRedisUrl(str);
      if (parsed) nodes.push({ host: parsed.host, port: parsed.port });
      continue;
    }
    const idx = str.lastIndexOf(":");
    if (idx > 0) {
      const host = str.slice(0, idx).replace(/^\[|\]$/g, "");
      const port = Number.parseInt(str.slice(idx + 1), 10) || defaultPort;
      nodes.push({ host, port });
    } else {
      nodes.push({ host: str, port: defaultPort });
    }
  }
  return nodes;
}

export function resolveRedisTopology({
  redisUrl = "",
  clusterNodes = "",
  sentinels = "",
  sentinelName = "",
  rejectUnauthorized = true,
} = {}) {
  const env = process.env;
  const rawCluster = clusterNodes || env.REDIS_CLUSTER_NODES || "";
  const parsedClusterNodes = parseEndpointList(rawCluster, 6379);
  const cleanUrl = String(redisUrl || "").trim();

  if (parsedClusterNodes.length > 0) {
    const authParsed = cleanUrl ? parseRedisUrl(cleanUrl) : null;
    return {
      clusterMode: "cluster",
      nodes: parsedClusterNodes,
      parsedUrl: authParsed,
      rejectUnauthorized,
    };
  }

  // Also support comma-separated URLs in REDIS_URL as cluster startup list
  if (cleanUrl.includes(",")) {
    const multi = parseEndpointList(cleanUrl, 6379);
    if (multi.length > 1) {
      const firstUrl = cleanUrl.split(",")[0].trim();
      const authParsed = /^rediss?:\/\//i.test(firstUrl) ? parseRedisUrl(firstUrl) : null;
      return {
        clusterMode: "cluster",
        nodes: multi,
        parsedUrl: authParsed,
        rejectUnauthorized,
      };
    }
  }

  const rawSentinels = sentinels || env.REDIS_SENTINELS || "";
  const parsedSentinels = parseEndpointList(rawSentinels, 26379);
  if (parsedSentinels.length > 0) {
    const authParsed = cleanUrl ? parseRedisUrl(cleanUrl) : null;
    return {
      clusterMode: "sentinel",
      sentinels: parsedSentinels,
      sentinelName: String(sentinelName || env.REDIS_SENTINEL_NAME || "mymaster").trim() || "mymaster",
      parsedUrl: authParsed,
      rejectUnauthorized,
    };
  }

  const parsed = parseRedisUrl(cleanUrl);
  if (!parsed) return null;
  return {
    clusterMode: "standalone",
    redisUrl: cleanUrl,
    parsedUrl: parsed,
    rejectUnauthorized,
  };
}

function makeDefaultReplicaId() {
  const host = String(process.env.AIKB_REPLICA_ID || process.env.HOSTNAME || "node")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 24) || "node";
  return `${host}-${crypto.randomUUID().slice(0, 8)}`;
}

// ---------------------------------------------------------------------------
// In-Memory Distributed Coordinator (single-node / dev / fallback)
// ---------------------------------------------------------------------------
export function createMemoryCoordinator({
  namespace = "aikb",
  replicaId = "",
} = {}) {
  const kv = new Map();
  const hashes = new Map();
  const locks = new Map();
  const channels = new Map();
  const counters = new Map();
  const resolvedReplicaId = String(replicaId || makeDefaultReplicaId()).slice(0, 64);

  const prefixKey = key => `${namespace}:${key}`;

  const pruneKv = fullKey => {
    const entry = kv.get(fullKey);
    if (!entry) return null;
    if (entry.expiresAtMs && entry.expiresAtMs <= Date.now()) {
      kv.delete(fullKey);
      return null;
    }
    return entry;
  };

  const publish = async (channel, payload) => {
    const fullCh = prefixKey(channel);
    const msg = typeof payload === "string" ? payload : JSON.stringify(payload);
    const subs = channels.get(fullCh);
    if (!subs || subs.size === 0) return 0;
    let delivered = 0;
    for (const fn of [...subs]) {
      try {
        let parsed = msg;
        if (typeof msg === "string" && (msg.startsWith("{") || msg.startsWith("["))) {
          try { parsed = JSON.parse(msg); } catch {}
        }
        queueMicrotask(() => {
          try { fn(parsed, channel); } catch {}
        });
        delivered += 1;
      } catch {}
    }
    return delivered;
  };

  const subscribe = async (channel, handler) => {
    if (typeof handler !== "function") return () => {};
    const fullCh = prefixKey(channel);
    let subs = channels.get(fullCh);
    if (!subs) {
      subs = new Set();
      channels.set(fullCh, subs);
    }
    subs.add(handler);
    return async () => {
      subs.delete(handler);
      if (subs.size === 0) channels.delete(fullCh);
    };
  };

  const renewLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const fullKey = prefixKey(`lock:${key}`);
    const cur = locks.get(fullKey);
    if (!cur || cur.token !== ownerToken) return false;
    cur.expiresAtMs = Date.now() + Math.max(1_000, Number(ttlMs) || 30_000);
    return true;
  };

  const releaseLock = async (key, ownerToken = "") => {
    const fullKey = prefixKey(`lock:${key}`);
    const cur = locks.get(fullKey);
    if (!cur || (ownerToken && cur.token !== ownerToken)) return false;
    locks.delete(fullKey);
    return true;
  };

  const acquireLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const fullKey = prefixKey(`lock:${key}`);
    const now = Date.now();
    const cur = locks.get(fullKey);
    const token = String(ownerToken || crypto.randomUUID());
    if (!cur || cur.expiresAtMs <= now || cur.token === token) {
      locks.set(fullKey, {
        token,
        expiresAtMs: now + Math.max(1_000, Number(ttlMs) || 30_000),
      });
      return {
        acquired: true,
        token,
        release: () => releaseLock(key, token),
        renew: nextTtlMs => renewLock(key, nextTtlMs ?? ttlMs, token),
      };
    }
    return {
      acquired: false,
      token: "",
      release: async () => false,
      renew: async () => false,
    };
  };

  const get = async key => {
    const entry = pruneKv(prefixKey(`kv:${key}`));
    return entry ? entry.value : null;
  };

  const setEx = async (key, value, ttlMs = 60_000) => {
    const fullKey = prefixKey(`kv:${key}`);
    const str = typeof value === "string" ? value : JSON.stringify(value);
    kv.set(fullKey, {
      value: str,
      expiresAtMs: ttlMs > 0 ? Date.now() + ttlMs : 0,
    });
    return true;
  };

  const del = async key => {
    kv.delete(prefixKey(`kv:${key}`));
    return true;
  };

  const consumeKey = async key => {
    const fullKey = prefixKey(`kv:${key}`);
    const entry = pruneKv(fullKey);
    if (!entry) return null;
    kv.delete(fullKey);
    return entry.value;
  };

  const getHash = async key => {
    const map = hashes.get(prefixKey(`hash:${key}`));
    if (!map) return {};
    return Object.fromEntries(map.entries());
  };

  const setHashField = async (key, field, value) => {
    const fullKey = prefixKey(`hash:${key}`);
    let map = hashes.get(fullKey);
    if (!map) {
      map = new Map();
      hashes.set(fullKey, map);
    }
    map.set(String(field), typeof value === "string" ? value : JSON.stringify(value));
    return true;
  };

  const delHashField = async (key, field) => {
    const map = hashes.get(prefixKey(`hash:${key}`));
    if (!map) return 0;
    return map.delete(String(field)) ? 1 : 0;
  };

  const incrWindow = async (key, ttlMs = 60_000) => {
    const fullKey = prefixKey(`cnt:${key}`);
    const now = Date.now();
    let cur = counters.get(fullKey);
    if (!cur || cur.expiresAtMs <= now) {
      cur = { count: 0, expiresAtMs: now + Math.max(1_000, Number(ttlMs) || 60_000) };
    }
    cur.count += 1;
    counters.set(fullKey, cur);
    return cur.count;
  };

  const requestReply = async (channel, payload, timeoutMs = 15_000) => {
    const replyChannel = `reply:${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      let unsub = null;
      const timer = setTimeout(() => {
        if (unsub) unsub().catch(() => {});
        reject(new Error(`Coordinator RPC timeout (${channel})`));
      }, Math.max(250, timeoutMs));

      subscribe(replyChannel, msg => {
        clearTimeout(timer);
        if (unsub) unsub().catch(() => {});
        resolve(msg);
      })
        .then(fn => {
          unsub = fn;
          return publish(channel, {
            ...(payload && typeof payload === "object" ? payload : { payload }),
            replyTo: replyChannel,
          });
        })
        .catch(err => {
          clearTimeout(timer);
          reject(err);
        });
    });
  };

  const registerReplicaRpcHandler = async handler => {
    if (typeof handler !== "function") return () => {};
    return subscribe(`replica:rpc:${resolvedReplicaId}`, async msg => {
      const replyTo = msg?.replyTo;
      try {
        const res = await handler(msg);
        if (replyTo) {
          await publish(replyTo, res ?? { ok: true });
        }
      } catch (err) {
        if (replyTo) {
          await publish(replyTo, { ok: false, error: String(err?.message || "RPC handler error") }).catch(() => {});
        }
      }
    });
  };

  const requestReplicaRpc = async (targetReplicaId, payload, timeoutMs = 15_000) => {
    const cleanTarget = String(targetReplicaId || "").trim();
    if (!cleanTarget) throw new Error("targetReplicaId is required");
    return requestReply(`replica:rpc:${cleanTarget}`, payload, timeoutMs);
  };

  const close = async () => {
    channels.clear();
  };

  return {
    mode: "memory",
    clusterMode: "memory",
    replicaId: resolvedReplicaId,
    poolSize: 1,
    isDistributed: false,
    isClustered: false,
    isRemoteEnabled: () => false,
    publish,
    subscribe,
    acquireLock,
    renewLock,
    releaseLock,
    get,
    setEx,
    del,
    consumeKey,
    getHash,
    setHashField,
    delHashField,
    incrWindow,
    requestReply,
    registerReplicaRpcHandler,
    requestReplicaRpc,
    ping: async () => "PONG",
    close,
  };
}

// ---------------------------------------------------------------------------
// Real Redis Coordinator (ioredis standalone / Sentinel / Cluster + pool)
// ---------------------------------------------------------------------------
const LUA_RELEASE_LOCK = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const LUA_RENEW_LOCK = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const LUA_CONSUME_KEY = `
local val = redis.call("get", KEYS[1])
if val ~= false and val ~= nil then
  redis.call("del", KEYS[1])
end
return val
`;

function createIoRedisClient(topology, { isSubscriber = false, ioRedisClass = Redis, ioClusterClass = Cluster } = {}) {
  const parsed = topology.parsedUrl || {};
  const commonOpts = {
    protocol: 2,
    enableReadyCheck: false,
    disableClientInfo: true,
    maintNotifications: "disabled",
    maxRetriesPerRequest: isSubscriber ? null : 3,
    enableOfflineQueue: true,
    connectTimeout: 10_000,
    keepAlive: 15_000,
    retryStrategy: times => computeRedisReconnectDelayMs(times),
    ...(parsed.username ? { username: parsed.username } : {}),
    ...(parsed.password ? { password: parsed.password } : {}),
    ...(parsed.db && !isSubscriber && topology.clusterMode !== "cluster" ? { db: parsed.db } : {}),
    ...(parsed.tls ? { tls: { rejectUnauthorized: topology.rejectUnauthorized !== false } } : {}),
  };

  let client;
  if (topology.clusterMode === "cluster") {
    client = new ioClusterClass(topology.nodes, {
      redisOptions: commonOpts,
      enableReadyCheck: false,
      clusterRetryStrategy: times => computeRedisReconnectDelayMs(times),
    });
  } else if (topology.clusterMode === "sentinel") {
    client = new ioRedisClass({
      sentinels: topology.sentinels,
      name: topology.sentinelName,
      sentinelRetryStrategy: times => computeRedisReconnectDelayMs(times),
      ...commonOpts,
    });
  } else {
    client = new ioRedisClass({
      host: parsed.host,
      port: parsed.port,
      ...commonOpts,
    });
  }

  client.on("error", () => {});
  return client;
}

export function createRedisCoordinator({
  redisUrl = "",
  namespace = "aikb",
  replicaId = "",
  poolSize = Number(process.env.REDIS_POOL_SIZE || 2) || 2,
  clusterNodes = "",
  sentinels = "",
  sentinelName = "",
  rejectUnauthorized = true,
  ioRedisClass = Redis,
  ioClusterClass = Cluster,
} = {}) {
  const topology = resolveRedisTopology({
    redisUrl,
    clusterNodes,
    sentinels,
    sentinelName,
    rejectUnauthorized,
  });
  if (!topology) throw new Error("Invalid REDIS_URL");

  const resolvedReplicaId = String(replicaId || makeDefaultReplicaId()).slice(0, 64);
  const resolvedPoolSize = Math.max(1, Math.min(16, Number(poolSize) || 2));
  const prefixKey = key => `${namespace}:${key}`;
  const handlersByChannel = new Map();

  const cmdPool = Array.from({ length: resolvedPoolSize }, () =>
    createIoRedisClient(topology, { isSubscriber: false, ioRedisClass, ioClusterClass })
  );
  let cmdCursor = 0;
  const nextCmd = () => {
    const client = cmdPool[cmdCursor % cmdPool.length];
    cmdCursor = (cmdCursor + 1) % cmdPool.length;
    return client;
  };

  const subClient = createIoRedisClient(topology, {
    isSubscriber: true,
    ioRedisClass,
    ioClusterClass,
  });

  const dispatchMessage = (fullChannel, rawMsg) => {
    const fns = handlersByChannel.get(fullChannel);
    if (!fns || fns.size === 0) return;
    let parsedMsg = rawMsg;
    if (typeof rawMsg === "string" && (rawMsg.startsWith("{") || rawMsg.startsWith("["))) {
      try { parsedMsg = JSON.parse(rawMsg); } catch {}
    }
    const shortCh = fullChannel.startsWith(`${namespace}:`)
      ? fullChannel.slice(namespace.length + 1)
      : fullChannel;
    for (const fn of [...fns]) {
      try { fn(parsedMsg, shortCh); } catch {}
    }
  };

  subClient.on("message", (channel, message) => {
    dispatchMessage(String(channel), String(message));
  });

  let subReadyOnce = false;
  subClient.on("ready", () => {
    if (!subReadyOnce) {
      subReadyOnce = true;
      return;
    }
    const activeChannels = Array.from(handlersByChannel.keys());
    if (activeChannels.length > 0) {
      subClient.subscribe(...activeChannels).catch(() => {});
    }
  });

  const publish = async (channel, payload) => {
    const msg = typeof payload === "string" ? payload : JSON.stringify(payload);
    return Number(await nextCmd().publish(prefixKey(channel), msg)) || 0;
  };

  const subscribe = async (channel, handler) => {
    if (typeof handler !== "function") return () => {};
    const fullCh = prefixKey(channel);
    let set = handlersByChannel.get(fullCh);
    const needSubscribe = !set || set.size === 0;
    if (!set) {
      set = new Set();
      handlersByChannel.set(fullCh, set);
    }
    set.add(handler);
    if (needSubscribe) {
      await subClient.subscribe(fullCh);
    }
    return async () => {
      const cur = handlersByChannel.get(fullCh);
      if (!cur) return;
      cur.delete(handler);
      if (cur.size === 0) {
        handlersByChannel.delete(fullCh);
        await subClient.unsubscribe(fullCh).catch(() => {});
      }
    };
  };

  const renewLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const ms = Math.max(1_000, Number(ttlMs) || 30_000);
    const res = await nextCmd().eval(LUA_RENEW_LOCK, 1, prefixKey(`lock:${key}`), String(ownerToken), String(ms));
    return Number(res) === 1;
  };

  const releaseLock = async (key, ownerToken = "") => {
    const res = await nextCmd().eval(LUA_RELEASE_LOCK, 1, prefixKey(`lock:${key}`), String(ownerToken));
    return Number(res) === 1;
  };

  const acquireLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const token = String(ownerToken || crypto.randomUUID());
    const ms = Math.max(1_000, Number(ttlMs) || 30_000);
    const res = await nextCmd().set(prefixKey(`lock:${key}`), token, "PX", ms, "NX");
    const acquired = res === "OK";
    return {
      acquired,
      token: acquired ? token : "",
      release: acquired ? () => releaseLock(key, token) : async () => false,
      renew: acquired ? nextTtlMs => renewLock(key, nextTtlMs ?? ms, token) : async () => false,
    };
  };

  const get = async key => {
    const val = await nextCmd().get(prefixKey(`kv:${key}`));
    return val === null || val === undefined ? null : String(val);
  };

  const setEx = async (key, value, ttlMs = 60_000) => {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    const fullKey = prefixKey(`kv:${key}`);
    if (ttlMs > 0) {
      await nextCmd().set(fullKey, str, "PX", Math.max(1_000, Math.trunc(ttlMs)));
    } else {
      await nextCmd().set(fullKey, str);
    }
    return true;
  };

  const del = async key => {
    await nextCmd().del(prefixKey(`kv:${key}`));
    return true;
  };

  const consumeKey = async key => {
    const fullKey = prefixKey(`kv:${key}`);
    const client = nextCmd();
    try {
      const val = await client.eval(LUA_CONSUME_KEY, 1, fullKey);
      // Naive mock RESP servers that hardcode EVAL for lock release return numeric 0;
      // real Redis returns either string or null from LUA_CONSUME_KEY.
      if (typeof val === "number") {
        const cur = await client.get(fullKey);
        if (cur === null || cur === undefined) return null;
        await client.del(fullKey);
        return String(cur);
      }
      return val === null || val === undefined ? null : String(val);
    } catch {
      const cur = await client.get(fullKey);
      if (cur === null || cur === undefined) return null;
      await client.del(fullKey);
      return String(cur);
    }
  };

  const getHash = async key => {
    const res = await nextCmd().hgetall(prefixKey(`hash:${key}`));
    const out = {};
    if (Array.isArray(res)) {
      for (let i = 0; i + 1 < res.length; i += 2) {
        out[String(res[i])] = String(res[i + 1]);
      }
      return out;
    }
    if (res && typeof res === "object") {
      for (const [k, v] of Object.entries(res)) {
        out[String(k)] = String(v);
      }
    }
    return out;
  };

  const setHashField = async (key, field, value) => {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    await nextCmd().hset(prefixKey(`hash:${key}`), String(field), str);
    return true;
  };

  const delHashField = async (key, field) => {
    const res = await nextCmd().hdel(prefixKey(`hash:${key}`), String(field));
    return Number(res) || 0;
  };

  const incrWindow = async (key, ttlMs = 60_000) => {
    const fullKey = prefixKey(`cnt:${key}`);
    const client = nextCmd();
    const count = Number(await client.incr(fullKey)) || 1;
    if (count === 1 && ttlMs > 0) {
      await client.pexpire(fullKey, Math.max(1_000, Math.trunc(ttlMs)));
    }
    return count;
  };

  const requestReply = async (channel, payload, timeoutMs = 15_000) => {
    const replyChannel = `reply:${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      let unsub = null;
      const timer = setTimeout(() => {
        if (unsub) unsub().catch(() => {});
        reject(new Error(`Coordinator RPC timeout (${channel})`));
      }, Math.max(250, timeoutMs));

      subscribe(replyChannel, msg => {
        clearTimeout(timer);
        if (unsub) unsub().catch(() => {});
        resolve(msg);
      })
        .then(fn => {
          unsub = fn;
          return publish(channel, {
            ...(payload && typeof payload === "object" ? payload : { payload }),
            replyTo: replyChannel,
          });
        })
        .catch(err => {
          clearTimeout(timer);
          reject(err);
        });
    });
  };

  const registerReplicaRpcHandler = async handler => {
    if (typeof handler !== "function") return () => {};
    return subscribe(`replica:rpc:${resolvedReplicaId}`, async msg => {
      const replyTo = msg?.replyTo;
      try {
        const res = await handler(msg);
        if (replyTo) {
          await publish(replyTo, res ?? { ok: true });
        }
      } catch (err) {
        if (replyTo) {
          await publish(replyTo, { ok: false, error: String(err?.message || "RPC handler error") }).catch(() => {});
        }
      }
    });
  };

  const requestReplicaRpc = async (targetReplicaId, payload, timeoutMs = 15_000) => {
    const cleanTarget = String(targetReplicaId || "").trim();
    if (!cleanTarget) throw new Error("targetReplicaId is required");
    return requestReply(`replica:rpc:${cleanTarget}`, payload, timeoutMs);
  };

  const ping = async () => String(await nextCmd().ping());

  const close = async () => {
    handlersByChannel.clear();
    const allClients = [...cmdPool, subClient];
    await Promise.allSettled(
      allClients.map(async c => {
        try {
          await Promise.race([
            c.quit().catch(() => {}),
            new Promise(r => setTimeout(r, 200)),
          ]);
        } catch {}
        try {
          c.disconnect();
        } catch {}
      })
    );
  };

  return {
    mode: "redis",
    clusterMode: topology.clusterMode,
    replicaId: resolvedReplicaId,
    poolSize: resolvedPoolSize,
    isDistributed: true,
    isClustered: true,
    isRemoteEnabled: () => true,
    publish,
    subscribe,
    acquireLock,
    renewLock,
    releaseLock,
    get,
    setEx,
    del,
    consumeKey,
    getHash,
    setHashField,
    delHashField,
    incrWindow,
    requestReply,
    registerReplicaRpcHandler,
    requestReplicaRpc,
    ping,
    close,
  };
}

export function createDistributedCoordinator({
  redisUrl = process.env.REDIS_URL || "",
  namespace = process.env.REDIS_NAMESPACE || "aikb",
  replicaId = process.env.AIKB_REPLICA_ID || "",
  poolSize = Number(process.env.REDIS_POOL_SIZE || 2) || 2,
  clusterNodes = process.env.REDIS_CLUSTER_NODES || "",
  sentinels = process.env.REDIS_SENTINELS || "",
  sentinelName = process.env.REDIS_SENTINEL_NAME || "",
  rejectUnauthorized = process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== "0",
} = {}) {
  const cleanUrl = String(redisUrl || "").trim();
  const hasCluster = Boolean(String(clusterNodes || "").trim());
  const hasSentinels = Boolean(String(sentinels || "").trim());
  if (!cleanUrl && !hasCluster && !hasSentinels) {
    return createMemoryCoordinator({ namespace, replicaId });
  }
  return createRedisCoordinator({
    redisUrl: cleanUrl,
    namespace,
    replicaId,
    poolSize,
    clusterNodes,
    sentinels,
    sentinelName,
    rejectUnauthorized,
  });
}
