/**
 * Pure runtime-agnostic Versioned Epoch Map & Shard Delta Registry.
 * Zero Node/DOM globals — safe in browsers, Workers, and Node.js.
 * Note: retains `PermArtTree` and `createPermArtShardRegistry` names for
 * backward compatibility with study-chats and Worker callers.
 */

export interface PermArtOp<T = unknown> {
  op: 'set' | 'delete';
  key: string;
  value: T | undefined;
}

export interface PermArtMutation<T = unknown> {
  op?: string;
  deleted?: boolean;
  key?: string;
  value?: T;
}

export interface PermArtEpoch<T = unknown> {
  epoch: number;
  atMs: number;
  ops: Map<string, PermArtOp<T>>;
  count: number;
}

export interface PermArtSnapshot<T = unknown> {
  version: number;
  epoch: number;
  root: number;
  get: (key: string) => T | undefined;
  has: (key: string) => boolean;
  entries: () => IterableIterator<[string, T]>;
  values: () => IterableIterator<T>;
  keys: () => IterableIterator<string>;
  readonly size: number;
  release: () => void;
}

export interface PermArtShardDoc {
  doc_id?: unknown;
  url?: unknown;
  id?: unknown;
  vec?: unknown;
  embedding?: unknown;
  _mvccEpoch?: number;
  [key: string]: unknown;
}

export interface PermArtShardState {
  epoch: number;
  deletedKeys: string[];
  upserts: Record<string, { item: PermArtShardDoc; epoch: number }>;
}

export interface PermArtShardDelta {
  idxPath?: unknown;
  shardId?: unknown;
  id?: unknown;
  path?: unknown;
  upserts?: PermArtShardDoc[];
  deletes?: Array<string | PermArtShardDoc>;
  updatedAtMs?: unknown;
  reason?: unknown;
}

export interface PermArtBaseShard {
  items?: PermArtShardDoc[];
  _mvcc?: boolean;
  _mvccEpoch?: number;
  _liveVecsByDocKey?: Map<string, Float32Array>;
  [key: string]: unknown;
}

function applyOpsToMap<T>(target: Map<string, T>, ops: Map<string, PermArtOp<T>>): void {
  for (const [k, rec] of ops.entries()) {
    if (rec.op === 'delete') target.delete(k);
    else target.set(k, rec.value as T);
  }
}

const cleanShardKey = (raw: unknown): string => String(raw || '').trim().replace(/^\/+/, '');
const docKeyOf = (it: PermArtShardDoc | null | undefined): string => String(it?.doc_id || it?.url || it?.id || '').trim();

export class PermArtTree<T = unknown> {
  deltaCap: number;
  maxHistoryEpochs: number;
  epoch: number;
  baseMap: Map<string, T>;
  baseEpoch: number;
  epochs: PermArtEpoch<T>[];
  activeReaders: Map<number, number>;

  constructor({ deltaCap = 8, maxHistoryEpochs = 64 }: { deltaCap?: number; maxHistoryEpochs?: number } = {}) {
    this.deltaCap = Math.max(2, Math.min(256, Number(deltaCap) || 8));
    this.maxHistoryEpochs = Math.max(4, Math.min(512, Number(maxHistoryEpochs) || 64));
    this.epoch = 0;
    this.baseMap = new Map();
    this.baseEpoch = 0;
    this.epochs = [];
    this.activeReaders = new Map();
  }

  applyBatch(mutations: PermArtMutation<T>[] = [], { nowMs = Date.now() }: { nowMs?: number } = {}) {
    const list = Array.isArray(mutations) ? mutations : [];
    if (!list.length) return { epoch: this.epoch, applied: 0 };
    this.epoch += 1;
    const ops = new Map<string, PermArtOp<T>>();
    for (const mut of list) {
      if (!mut || !mut.key) continue;
      const key = String(mut.key);
      if (mut.op === 'delete' || mut.deleted) {
        ops.set(key, { op: 'delete', key, value: undefined });
      } else {
        ops.set(key, { op: 'set', key, value: mut.value });
      }
    }
    this.epochs.push({ epoch: this.epoch, atMs: Number(nowMs) || Date.now(), ops, count: list.length });
    if (this.epochs.length > this.deltaCap) {
      this.consolidate({ pruneOldEpochs: true });
    }
    return { epoch: this.epoch, applied: ops.size };
  }

  _materializeMapAtEpoch(targetEpoch = this.epoch): Map<string, T> {
    const materialized = new Map(this.baseMap);
    for (const ep of this.epochs) {
      if (ep.epoch <= targetEpoch) applyOpsToMap(materialized, ep.ops);
    }
    return materialized;
  }

  beginSnapshot(requestedEpoch: number | null = null): PermArtSnapshot<T> {
    const snapEpoch =
      requestedEpoch !== null && requestedEpoch !== undefined && Number.isFinite(Number(requestedEpoch))
        ? Math.max(0, Math.min(this.epoch, Math.floor(Number(requestedEpoch))))
        : this.epoch;
    if (snapEpoch < this.baseEpoch) {
      throw new Error(`PermArtTree snapshot epoch ${snapEpoch} was evicted (min available epoch: ${this.baseEpoch})`);
    }
    this.activeReaders.set(snapEpoch, (this.activeReaders.get(snapEpoch) || 0) + 1);
    const materialized = this._materializeMapAtEpoch(snapEpoch);

    let released = false;
    return {
      version: snapEpoch,
      epoch: snapEpoch,
      root: snapEpoch,
      get: (key: string) => materialized.get(String(key)),
      has: (key: string) => materialized.has(String(key)),
      entries: () => materialized.entries(),
      values: () => materialized.values(),
      keys: () => materialized.keys(),
      get size() {
        return materialized.size;
      },
      release: () => {
        if (released) return;
        released = true;
        const c = this.activeReaders.get(snapEpoch) || 0;
        if (c <= 1) this.activeReaders.delete(snapEpoch);
        else this.activeReaders.set(snapEpoch, c - 1);
      },
    };
  }

  rangeScan({
    snapshot = null,
    version = null,
    prefix = '',
    limit = 200,
  }: {
    snapshot?: PermArtSnapshot<T> | null;
    version?: number | null;
    prefix?: string;
    limit?: number;
  } = {}) {
    const cap = Math.max(1, Math.min(50_000, Number(limit) || 200));
    const pref = String(prefix || '');
    const ownedSnap = !snapshot || typeof snapshot.entries !== 'function';
    const snap = ownedSnap ? this.beginSnapshot(version) : snapshot;
    try {
      const entries: Array<{ key: string; value: T }> = [];
      for (const [key, value] of snap.entries()) {
        if (pref && !String(key).startsWith(pref)) continue;
        entries.push({ key, value });
      }
      entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      return entries.slice(0, cap);
    } finally {
      if (ownedSnap) snap.release();
    }
  }

  consolidate({ pruneOldEpochs = true } = {}) {
    if (!this.epochs.length) {
      return { consolidated: 0, epoch: this.epoch, baseSize: this.baseMap.size, bufferedDeltas: 0 };
    }
    let minPinnedEpoch = this.epoch;
    for (const [ep, count] of this.activeReaders.entries()) {
      if (count > 0 && ep < minPinnedEpoch) minPinnedEpoch = ep;
    }

    let consolidated = 0;
    const remaining: PermArtEpoch<T>[] = [];
    for (const ep of this.epochs) {
      const canFold =
        ep.epoch <= minPinnedEpoch &&
        (pruneOldEpochs || this.epochs.length - consolidated > this.maxHistoryEpochs);
      if (canFold) {
        applyOpsToMap(this.baseMap, ep.ops);
        this.baseEpoch = Math.max(this.baseEpoch, ep.epoch);
        consolidated += 1;
      } else {
        remaining.push(ep);
      }
    }
    this.epochs = remaining;
    return {
      consolidated,
      epoch: this.epoch,
      baseSize: this.baseMap.size,
      bufferedDeltas: this.epochs.length,
    };
  }

  getStats() {
    return {
      epoch: this.epoch,
      baseSize: this.baseMap.size,
      bufferedDeltas: this.epochs.length,
      activeReaders: this.activeReaders.size,
      deltaCap: this.deltaCap,
    };
  }
}

export interface PermArtDeltaLogEntry {
  epoch: number;
  idxPath: string;
  shardId: string;
  op: 'delete' | 'delta';
  upserts: number;
  deletes: number;
  reason: string;
  updatedAt: string;
  updatedAtMs: number;
}

export function createPermArtShardRegistry({ maxRecentDeltas = 64 }: { maxRecentDeltas?: number } = {}) {
  const shards = new PermArtTree<PermArtShardState>({ deltaCap: 16, maxHistoryEpochs: 128 });
  const recentDeltas: PermArtDeltaLogEntry[] = [];
  const cap = Math.max(8, Math.min(256, Number(maxRecentDeltas) || 64));

  return {
    applyShardDelta(delta: PermArtShardDelta = {}) {
      const shardKey = cleanShardKey(delta?.idxPath || delta?.shardId || delta?.id || delta?.path || 'default') || 'default';
      const upserts = Array.isArray(delta?.upserts) ? delta.upserts : [];
      const deletes = Array.isArray(delta?.deletes) ? delta.deletes : [];
      const rawNowMs = Number(delta?.updatedAtMs);
      const nowMs = Number.isFinite(rawNowMs) && rawNowMs > 0 ? Math.trunc(rawNowMs) : Date.now();

      const curSnap = shards.beginSnapshot();
      const prevState = curSnap.get(shardKey) || { epoch: 0, deletedKeys: [], upserts: {} };
      curSnap.release();

      const deletedSet = new Set<string>(prevState.deletedKeys);
      const upsertsMap: PermArtShardState['upserts'] = Object.create(null);
      if (prevState.upserts && typeof prevState.upserts === 'object') {
        for (const k of Object.keys(prevState.upserts)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          if (Object.prototype.hasOwnProperty.call(prevState.upserts, k)) {
            upsertsMap[k] = prevState.upserts[k];
          }
        }
      }
      const nextEpoch = shards.epoch + 1;

      for (const rawDel of deletes) {
        const dk = typeof rawDel === 'string' ? rawDel.trim() : docKeyOf(rawDel);
        if (!dk || dk === '__proto__' || dk === 'constructor' || dk === 'prototype') continue;
        deletedSet.add(dk);
        delete upsertsMap[dk];
      }
      for (const rawUp of upserts) {
        if (!rawUp || typeof rawUp !== 'object') continue;
        const uk = docKeyOf(rawUp);
        if (!uk || uk === '__proto__' || uk === 'constructor' || uk === 'prototype') continue;
        deletedSet.delete(uk);
        upsertsMap[uk] = { item: { ...rawUp, _mvccEpoch: nextEpoch }, epoch: nextEpoch };
      }

      const batchRes = shards.applyBatch(
        [{ op: 'set', key: shardKey, value: { epoch: nextEpoch, deletedKeys: Array.from(deletedSet), upserts: upsertsMap } }],
        { nowMs }
      );
      const entry: PermArtDeltaLogEntry = {
        epoch: batchRes.epoch,
        idxPath: shardKey,
        shardId: shardKey,
        op: deletes.length && !upserts.length ? 'delete' : 'delta',
        upserts: upserts.length,
        deletes: deletes.length,
        reason: String(delta?.reason || '').slice(0, 120),
        updatedAt: new Date(nowMs).toISOString(),
        updatedAtMs: nowMs,
      };
      recentDeltas.unshift(entry);
      if (recentDeltas.length > cap) recentDeltas.length = cap;
      return { ok: true, epoch: batchRes.epoch, delta: entry };
    },

    beginSnapshot(requestedEpoch: number | null = null) {
      return shards.beginSnapshot(requestedEpoch);
    },

    materializeShardSnapshot(
      shardPath = '',
      baseShard: PermArtBaseShard | null = null,
      snapshot: Partial<PermArtSnapshot<PermArtShardState>> | null = null
    ) {
      const cleanPath = cleanShardKey(shardPath);
      let deltaState: PermArtShardState | undefined;
      if (snapshot && typeof snapshot.get === 'function') {
        deltaState = snapshot.get(cleanPath);
      } else {
        const tmpSnap = shards.beginSnapshot(snapshot?.version ?? snapshot?.epoch ?? null);
        deltaState = tmpSnap.get(cleanPath);
        tmpSnap.release();
      }
      if (!deltaState) return baseShard;

      const baseItems = Array.isArray(baseShard?.items) ? baseShard.items : [];
      const deletedSet = new Set<string>(deltaState.deletedKeys);
      const replacedKeys = new Set(Object.keys(deltaState.upserts));
      const mergedItems: PermArtShardDoc[] = [];
      const liveVecsByDocKey = new Map<string, Float32Array>();

      for (const it of baseItems) {
        const dk = docKeyOf(it);
        const urlKey = String(it?.url || '').trim();
        if (deletedSet.has(dk) || (urlKey && deletedSet.has(urlKey))) continue;
        if (replacedKeys.has(dk) || (urlKey && replacedKeys.has(urlKey))) continue;
        mergedItems.push(it);
      }
      for (const [k, rec] of Object.entries(deltaState.upserts)) {
        if (!rec?.item) continue;
        mergedItems.push(rec.item);
        const vecRaw = rec.item.vec || rec.item.embedding || null;
        if (vecRaw && (Array.isArray(vecRaw) || ArrayBuffer.isView(vecRaw))) {
          const f32 = vecRaw instanceof Float32Array ? vecRaw : new Float32Array(vecRaw as ArrayLike<number>);
          liveVecsByDocKey.set(k, f32);
          if (rec.item.url) liveVecsByDocKey.set(String(rec.item.url).trim(), f32);
        }
      }

      const out: PermArtBaseShard = baseShard && typeof baseShard === 'object'
        ? { ...baseShard, items: mergedItems }
        : { items: mergedItems };
      out._mvcc = true;
      out._mvccEpoch = snapshot?.version ?? deltaState.epoch ?? shards.epoch;
      if (liveVecsByDocKey.size > 0) out._liveVecsByDocKey = liveVecsByDocKey;
      return out;
    },

    consolidate(opts: { pruneOldEpochs?: boolean } = {}) {
      return { ok: true, ...shards.consolidate({ pruneOldEpochs: opts?.pruneOldEpochs !== false }) };
    },

    getRecentDeltas(limit = 12) {
      const lim = Math.max(1, Math.min(cap, Number(limit) || 12));
      return recentDeltas.slice(0, lim);
    },

    getStats() {
      return { ...shards.getStats(), recentDeltaCount: recentDeltas.length };
    },
  };
}
