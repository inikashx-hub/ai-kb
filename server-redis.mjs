import crypto from 'node:crypto';
import IORedis from 'ioredis';

const RedisCtor = IORedis?.Redis || IORedis?.default || IORedis;

export function createDistributedCoordinator({ redisUrl = '' } = {}) {
  const cleanRedisUrl = String(redisUrl || '').trim();
  const isRemote = Boolean(cleanRedisUrl);
  const replicaId = `aikb-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

  const memKv = new Map(); // key -> { value, expiresAtMs }
  const memLocks = new Map(); // key -> { owner, expiresAtMs }
  const subscribers = new Map(); // channel -> Set<fn>
  const pendingRpcs = new Map(); // rpcId -> { resolve, reject, timer }
  let rpcHandler = null;

  let cmdClient = null;
  let pubClient = null;
  let subClient = null;
  const subscribedRedisChannels = new Set();

  const dispatchLocalSubscribers = (channel, payload) => {
    const set = subscribers.get(channel);
    if (!set || set.size === 0) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {}
    }
  };

  if (isRemote && typeof RedisCtor === 'function') {
    const opts = { maxRetriesPerRequest: 3, enableReadyCheck: false, lazyConnect: false };
    cmdClient = new RedisCtor(cleanRedisUrl, opts);
    pubClient = new RedisCtor(cleanRedisUrl, opts);
    subClient = new RedisCtor(cleanRedisUrl, opts);

    for (const c of [cmdClient, pubClient, subClient]) {
      c.on('error', err => {
        console.warn(`[redis] Client error (${replicaId}):`, err?.message || err);
      });
    }

    subClient.on('message', (channel, rawMsg) => {
      let parsed = rawMsg;
      try { parsed = JSON.parse(rawMsg); } catch {}
      if (channel === `aikb:rpc:${replicaId}` && parsed && typeof parsed === 'object') {
        void (async () => {
          let result = null;
          let error = '';
          try {
            if (typeof rpcHandler === 'function') {
              result = await rpcHandler(parsed.msg);
            } else {
              error = 'No replica RPC handler registered.';
            }
          } catch (err) {
            error = String(err?.message || 'Replica RPC handler failed');
          }
          if (parsed.replyChannel && parsed.rpcId) {
            void pubClient
              .publish(
                parsed.replyChannel,
                JSON.stringify({ rpcId: parsed.rpcId, result, error })
              )
              .catch(() => {});
          }
        })();
        return;
      }
      if (channel === `aikb:rpc_reply:${replicaId}` && parsed && typeof parsed === 'object') {
        const entry = pendingRpcs.get(parsed.rpcId);
        if (entry) {
          clearTimeout(entry.timer);
          pendingRpcs.delete(parsed.rpcId);
          if (parsed.error) entry.reject(new Error(parsed.error));
          else entry.resolve(parsed.result);
        }
        return;
      }
      dispatchLocalSubscribers(channel, parsed);
    });

    void subClient.subscribe(`aikb:rpc:${replicaId}`, `aikb:rpc_reply:${replicaId}`).catch(() => {});
  }

  const normalizeTtlSeconds = ttlSecOrMs => {
    const n = Number(ttlSecOrMs) || 300;
    // Callers mix seconds (e.g. 60, 3600) and milliseconds (e.g. 600_000 for 10 min)
    if (n > 86_400) return Math.max(1, Math.ceil(n / 1000));
    return Math.max(1, Math.ceil(n));
  };

  const setEx = async (key, value, ttlSecOrMs = 300) => {
    const k = String(key || '').trim();
    if (!k) return false;
    const ttlSec = normalizeTtlSeconds(ttlSecOrMs);
    const valStr = typeof value === 'string' ? value : JSON.stringify(value ?? '');
    if (cmdClient) {
      await cmdClient.set(k, valStr, 'EX', ttlSec);
      return true;
    }
    memKv.set(k, { value: valStr, expiresAtMs: Date.now() + ttlSec * 1000 });
    return true;
  };

  const get = async key => {
    const k = String(key || '').trim();
    if (!k) return null;
    if (cmdClient) {
      return await cmdClient.get(k);
    }
    const entry = memKv.get(k);
    if (!entry) return null;
    if (entry.expiresAtMs < Date.now()) {
      memKv.delete(k);
      return null;
    }
    return entry.value;
  };

  const del = async key => {
    const k = String(key || '').trim();
    if (!k) return 0;
    if (cmdClient) {
      return Number(await cmdClient.del(k));
    }
    return memKv.delete(k) ? 1 : 0;
  };

  const consumeKey = async key => {
    const k = String(key || '').trim();
    if (!k) return null;
    if (cmdClient) {
      if (typeof cmdClient.getdel === 'function') {
        return await cmdClient.getdel(k);
      }
      const res = await cmdClient.multi().get(k).del(k).exec();
      return res?.[0]?.[1] ?? null;
    }
    const entry = memKv.get(k);
    if (!entry) return null;
    memKv.delete(k);
    if (entry.expiresAtMs < Date.now()) return null;
    return entry.value;
  };

  const publish = async (channel, payload) => {
    const ch = String(channel || '').trim();
    if (!ch) return 0;
    if (pubClient) {
      const encoded = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
      return await pubClient.publish(ch, encoded);
    }
    dispatchLocalSubscribers(ch, payload);
    return subscribers.get(ch)?.size || 0;
  };

  const subscribe = (channel, handler) => {
    const ch = String(channel || '').trim();
    if (!ch || typeof handler !== 'function') return () => {};
    let set = subscribers.get(ch);
    if (!set) {
      set = new Set();
      subscribers.set(ch, set);
    }
    set.add(handler);
    if (subClient && !subscribedRedisChannels.has(ch)) {
      subscribedRedisChannels.add(ch);
      void subClient.subscribe(ch).catch(() => {});
    }
    return () => {
      const cur = subscribers.get(ch);
      if (cur) {
        cur.delete(handler);
        if (cur.size === 0) {
          subscribers.delete(ch);
          if (subClient && subscribedRedisChannels.has(ch)) {
            subscribedRedisChannels.delete(ch);
            void subClient.unsubscribe(ch).catch(() => {});
          }
        }
      }
    };
  };

  const acquireLock = async (lockKey, ttlMs = 15_000) => {
    const k = `lock:${String(lockKey || '').trim()}`;
    const token = `${replicaId}:${crypto.randomBytes(6).toString('hex')}`;
    const ttl = Math.max(500, Number(ttlMs) || 15_000);
    if (cmdClient) {
      const ok = await cmdClient.set(k, token, 'PX', ttl, 'NX');
      if (ok !== 'OK') return { acquired: false, release: async () => {} };
      return {
        acquired: true,
        release: async () => {
          try {
            const cur = await cmdClient.get(k);
            if (cur === token) await cmdClient.del(k);
          } catch {}
        },
      };
    }
    const now = Date.now();
    const existing = memLocks.get(k);
    if (existing && existing.expiresAtMs > now) {
      return { acquired: false, release: async () => {} };
    }
    memLocks.set(k, { owner: token, expiresAtMs: now + ttl });
    return {
      acquired: true,
      release: async () => {
        const cur = memLocks.get(k);
        if (cur && cur.owner === token) memLocks.delete(k);
      },
    };
  };

  const registerReplicaRpcHandler = fn => {
    rpcHandler = typeof fn === 'function' ? fn : null;
  };

  const requestReplicaRpc = async (targetReplicaId, msg, timeoutMs = 15_000) => {
    const target = String(targetReplicaId || '').trim();
    if (!target) throw new Error('targetReplicaId is required');
    if (target === replicaId) {
      if (typeof rpcHandler !== 'function') throw new Error('No local replica RPC handler registered.');
      return await rpcHandler(msg);
    }
    if (!pubClient || !subClient) {
      throw new Error(`Cannot forward RPC to replica "${target}": Redis coordinator is not clustered.`);
    }
    const rpcId = `rpc-${crypto.randomBytes(8).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpcs.delete(rpcId);
        reject(new Error(`Replica RPC to "${target}" timed out after ${timeoutMs}ms`));
      }, Math.max(1000, Number(timeoutMs) || 15_000));
      pendingRpcs.set(rpcId, { resolve, reject, timer });
      void pubClient
        .publish(
          `aikb:rpc:${target}`,
          JSON.stringify({
            rpcId,
            replyChannel: `aikb:rpc_reply:${replicaId}`,
            msg,
          })
        )
        .catch(err => {
          clearTimeout(timer);
          pendingRpcs.delete(rpcId);
          reject(err);
        });
    });
  };

  const close = async () => {
    for (const entry of pendingRpcs.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Coordinator closed'));
    }
    pendingRpcs.clear();
    subscribers.clear();
    memKv.clear();
    memLocks.clear();
    for (const c of [subClient, pubClient, cmdClient]) {
      if (c && typeof c.quit === 'function') {
        try { await c.quit(); } catch {}
      }
    }
  };

  return {
    replicaId,
    isRemoteEnabled: () => isRemote,
    isDistributed: isRemote,
    isClustered: isRemote,
    clusterMode: isRemote ? 'redis' : 'single',
    mode: isRemote ? 'redis' : 'memory',
    setEx,
    get,
    del,
    consumeKey,
    publish,
    subscribe,
    acquireLock,
    registerReplicaRpcHandler,
    requestReplicaRpc,
    close,
  };
}
