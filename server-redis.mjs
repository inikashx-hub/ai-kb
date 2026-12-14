/**
 * server-redis.mjs
 *
 * Zero-dependency RESP2/RESP3 Redis TCP/TLS client and distributed coordination layer,
 * with a drop-in in-memory coordinator for single-node local development.
 *
 * Supports:
 * - Key/Value with TTL (GET / SET PX / DEL)
 * - Hashes (HSET / HGET / HGETALL / HDEL) for shared key & model cooldowns
 * - Atomic distributed locks (SET NX PX + Lua EVAL release/renew)
 * - Sliding/fixed-window counters (INCR + PEXPIRE)
 * - Pub/Sub fan-out (PUBLISH / SUBSCRIBE / UNSUBSCRIBE) on dedicated socket
 * - Cross-replica Request/Reply RPC over Pub/Sub
 */

import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// RESP2/RESP3 incremental frame parser & encoder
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

    // Fallback: inline protocol line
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

class RedisSocketConnection {
  constructor(opts, { isSubscriber = false, onMessage = null } = {}) {
    this.opts = opts;
    this.isSubscriber = isSubscriber;
    this.onMessage = onMessage;
    this.socket = null;
    this.parser = new RespParser();
    this.pending = [];
    this.connecting = null;
    this.closed = false;
    this.subscribedChannels = new Set();
  }

  async ensureConnected() {
    if (this.closed) throw new Error("Redis connection closed");
    if (this.socket && !this.socket.destroyed && !this.connecting) return;
    if (this.connecting) return this.connecting;

    this.connecting = new Promise((resolve, reject) => {
      const onError = err => {
        this.connecting = null;
        reject(err);
      };
      const connectOpts = {
        host: this.opts.host,
        port: this.opts.port,
        ...(this.opts.tls ? { rejectUnauthorized: this.opts.rejectUnauthorized !== false } : {}),
      };
      const sock = this.opts.tls ? tls.connect(connectOpts) : net.connect(connectOpts);
      sock.setNoDelay(true);
      sock.setKeepAlive(true, 15_000);
      this.socket = sock;
      this.parser = new RespParser();

      const eventName = this.opts.tls ? "secureConnect" : "connect";
      sock.once(eventName, async () => {
        sock.removeListener("error", onError);
        try {
          if (this.opts.password) {
            const authArgs = this.opts.username
              ? ["AUTH", this.opts.username, this.opts.password]
              : ["AUTH", this.opts.password];
            await this.#sendRaw(authArgs);
          }
          if (this.opts.db > 0 && !this.isSubscriber) {
            await this.#sendRaw(["SELECT", String(this.opts.db)]);
          }
          if (this.isSubscriber && this.subscribedChannels.size > 0) {
            for (const ch of this.subscribedChannels) {
              this.socket.write(encodeRespCommand(["SUBSCRIBE", ch]));
            }
          }
          this.connecting = null;
          resolve();
        } catch (err) {
          this.connecting = null;
          try { sock.destroy(); } catch {}
          reject(err);
        }
      });

      sock.on("error", onError);
      sock.on("data", chunk => this.#handleData(chunk));
      sock.on("close", () => {
        this.connecting = null;
        while (this.pending.length > 0) {
          const item = this.pending.shift();
          item.reject(new Error("Redis socket closed"));
        }
      });
    });

    return this.connecting;
  }

  #handleData(chunk) {
    const frames = this.parser.push(chunk);
    for (const frame of frames) {
      if (this.isSubscriber && Array.isArray(frame) && frame[0] === "message" && frame.length >= 3) {
        if (typeof this.onMessage === "function") {
          try {
            this.onMessage(String(frame[1]), String(frame[2]));
          } catch {}
        }
        continue;
      }
      if (this.isSubscriber && Array.isArray(frame) && (frame[0] === "subscribe" || frame[0] === "unsubscribe")) {
        if (this.pending.length > 0) {
          const item = this.pending.shift();
          item.resolve(frame);
        }
        continue;
      }
      const item = this.pending.shift();
      if (!item) continue;
      if (frame instanceof Error) {
        item.reject(frame);
      } else {
        item.resolve(frame);
      }
    }
  }

  #sendRaw(args = []) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new Error("Redis socket is not connected"));
        return;
      }
      this.pending.push({ resolve, reject });
      this.socket.write(encodeRespCommand(args));
    });
  }

  async command(...args) {
    await this.ensureConnected();
    return this.#sendRaw(args);
  }

  async subscribeChannel(channel) {
    this.subscribedChannels.add(channel);
    await this.ensureConnected();
    return this.#sendRaw(["SUBSCRIBE", channel]);
  }

  async unsubscribeChannel(channel) {
    this.subscribedChannels.delete(channel);
    if (!this.socket || this.socket.destroyed) return;
    return this.#sendRaw(["UNSUBSCRIBE", channel]);
  }

  close() {
    this.closed = true;
    try {
      this.socket?.destroy();
    } catch {}
    this.socket = null;
  }
}

// ---------------------------------------------------------------------------
// In-Memory Distributed Coordinator (single-node / dev / fallback)
// ---------------------------------------------------------------------------
export function createMemoryCoordinator({ namespace = "aikb" } = {}) {
  const kv = new Map();
  const hashes = new Map();
  const locks = new Map();
  const channels = new Map();
  const counters = new Map();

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
      return { acquired: true, token };
    }
    return { acquired: false, token: "" };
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

  const close = async () => {
    channels.clear();
  };

  return {
    mode: "memory",
    isDistributed: false,
    publish,
    subscribe,
    acquireLock,
    renewLock,
    releaseLock,
    get,
    setEx,
    del,
    getHash,
    setHashField,
    delHashField,
    incrWindow,
    requestReply,
    ping: async () => "PONG",
    close,
  };
}

// ---------------------------------------------------------------------------
// Real Redis Coordinator (RESP2/RESP3 TCP/TLS)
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

export function createRedisCoordinator({
  redisUrl = "",
  namespace = "aikb",
  rejectUnauthorized = true,
} = {}) {
  const parsed = parseRedisUrl(redisUrl);
  if (!parsed) throw new Error("Invalid REDIS_URL");
  parsed.rejectUnauthorized = rejectUnauthorized;

  const prefixKey = key => `${namespace}:${key}`;
  const handlersByChannel = new Map();
  const cmdConn = new RedisSocketConnection(parsed, { isSubscriber: false });
  const subConn = new RedisSocketConnection(parsed, {
    isSubscriber: true,
    onMessage: (fullChannel, rawMsg) => {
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
    },
  });

  const publish = async (channel, payload) => {
    const msg = typeof payload === "string" ? payload : JSON.stringify(payload);
    return Number(await cmdConn.command("PUBLISH", prefixKey(channel), msg)) || 0;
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
      await subConn.subscribeChannel(fullCh);
    }
    return async () => {
      const cur = handlersByChannel.get(fullCh);
      if (!cur) return;
      cur.delete(handler);
      if (cur.size === 0) {
        handlersByChannel.delete(fullCh);
        await subConn.unsubscribeChannel(fullCh).catch(() => {});
      }
    };
  };

  const acquireLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const token = String(ownerToken || crypto.randomUUID());
    const ms = Math.max(1_000, Number(ttlMs) || 30_000);
    const res = await cmdConn.command("SET", prefixKey(`lock:${key}`), token, "NX", "PX", String(ms));
    return { acquired: res === "OK", token: res === "OK" ? token : "" };
  };

  const renewLock = async (key, ttlMs = 30_000, ownerToken = "") => {
    const ms = Math.max(1_000, Number(ttlMs) || 30_000);
    const res = await cmdConn.command("EVAL", LUA_RENEW_LOCK, "1", prefixKey(`lock:${key}`), String(ownerToken), String(ms));
    return Number(res) === 1;
  };

  const releaseLock = async (key, ownerToken = "") => {
    const res = await cmdConn.command("EVAL", LUA_RELEASE_LOCK, "1", prefixKey(`lock:${key}`), String(ownerToken));
    return Number(res) === 1;
  };

  const get = async key => {
    const val = await cmdConn.command("GET", prefixKey(`kv:${key}`));
    return val === null || val === undefined ? null : String(val);
  };

  const setEx = async (key, value, ttlMs = 60_000) => {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    if (ttlMs > 0) {
      await cmdConn.command("SET", prefixKey(`kv:${key}`), str, "PX", String(Math.max(1_000, Math.trunc(ttlMs))));
    } else {
      await cmdConn.command("SET", prefixKey(`kv:${key}`), str);
    }
    return true;
  };

  const del = async key => {
    await cmdConn.command("DEL", prefixKey(`kv:${key}`));
    return true;
  };

  const getHash = async key => {
    const arr = await cmdConn.command("HGETALL", prefixKey(`hash:${key}`));
    const out = {};
    if (Array.isArray(arr)) {
      for (let i = 0; i + 1 < arr.length; i += 2) {
        out[String(arr[i])] = String(arr[i + 1]);
      }
    }
    return out;
  };

  const setHashField = async (key, field, value) => {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    await cmdConn.command("HSET", prefixKey(`hash:${key}`), String(field), str);
    return true;
  };

  const delHashField = async (key, field) => {
    const res = await cmdConn.command("HDEL", prefixKey(`hash:${key}`), String(field));
    return Number(res) || 0;
  };

  const incrWindow = async (key, ttlMs = 60_000) => {
    const fullKey = prefixKey(`cnt:${key}`);
    const count = Number(await cmdConn.command("INCR", fullKey)) || 1;
    if (count === 1 && ttlMs > 0) {
      await cmdConn.command("PEXPIRE", fullKey, String(Math.max(1_000, Math.trunc(ttlMs))));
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

  const ping = async () => String(await cmdConn.command("PING"));

  const close = async () => {
    handlersByChannel.clear();
    cmdConn.close();
    subConn.close();
  };

  return {
    mode: "redis",
    isDistributed: true,
    publish,
    subscribe,
    acquireLock,
    renewLock,
    releaseLock,
    get,
    setEx,
    del,
    getHash,
    setHashField,
    delHashField,
    incrWindow,
    requestReply,
    ping,
    close,
  };
}

export function createDistributedCoordinator({
  redisUrl = process.env.REDIS_URL || "",
  namespace = process.env.REDIS_NAMESPACE || "aikb",
  rejectUnauthorized = process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== "0",
} = {}) {
  const cleanUrl = String(redisUrl || "").trim();
  if (!cleanUrl) {
    return createMemoryCoordinator({ namespace });
  }
  return createRedisCoordinator({ redisUrl: cleanUrl, namespace, rejectUnauthorized });
}
