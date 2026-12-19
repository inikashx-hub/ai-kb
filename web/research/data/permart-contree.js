/**
 * Pure runtime-agnostic PermArt / ConTree MVCC Epoch Tree & Delta Registry.
 * Zero Node/DOM globals — safe in browsers, Workers, and Node.js.
 */
export class PermArtTree {
    deltaCap;
    maxHistoryEpochs;
    epoch;
    baseMap;
    epochs;
    activeReaders;
    constructor({ deltaCap = 8, maxHistoryEpochs = 64 } = {}) {
        this.deltaCap = Math.max(2, Math.min(256, Number(deltaCap) || 8));
        this.maxHistoryEpochs = Math.max(4, Math.min(512, Number(maxHistoryEpochs) || 64));
        this.epoch = 0;
        this.baseMap = new Map();
        this.epochs = [];
        this.activeReaders = new Map();
    }
    applyBatch(mutations = [], { nowMs = Date.now() } = {}) {
        const list = Array.isArray(mutations) ? mutations : [];
        if (!list.length)
            return { epoch: this.epoch, applied: 0 };
        this.epoch += 1;
        const entry = {
            epoch: this.epoch,
            atMs: Number(nowMs) || Date.now(),
            ops: new Map(),
            count: list.length,
        };
        for (const mut of list) {
            if (!mut || !mut.key)
                continue;
            const key = String(mut.key);
            if (mut.op === 'delete' || mut.deleted) {
                entry.ops.set(key, { op: 'delete', key, value: undefined });
            }
            else {
                entry.ops.set(key, { op: 'set', key, value: mut.value });
            }
        }
        this.epochs.push(entry);
        if (this.epochs.length > this.deltaCap) {
            this.consolidate({ pruneOldEpochs: true });
        }
        return { epoch: this.epoch, applied: entry.ops.size };
    }
    _materializeMapAtEpoch(targetEpoch = this.epoch) {
        const materialized = new Map(this.baseMap);
        for (const ep of this.epochs) {
            if (ep.epoch <= targetEpoch) {
                for (const [k, rec] of ep.ops.entries()) {
                    if (rec.op === 'delete')
                        materialized.delete(k);
                    else
                        materialized.set(k, rec.value);
                }
            }
        }
        return materialized;
    }
    beginSnapshot(requestedEpoch = null) {
        const snapEpoch = requestedEpoch !== null && requestedEpoch !== undefined && Number.isFinite(Number(requestedEpoch))
            ? Math.max(0, Math.min(this.epoch, Math.floor(Number(requestedEpoch))))
            : this.epoch;
        this.activeReaders.set(snapEpoch, (this.activeReaders.get(snapEpoch) || 0) + 1);
        const materialized = this._materializeMapAtEpoch(snapEpoch);
        let released = false;
        return {
            version: snapEpoch,
            epoch: snapEpoch,
            root: snapEpoch,
            get: (key) => materialized.get(String(key)),
            has: (key) => materialized.has(String(key)),
            entries: () => materialized.entries(),
            values: () => materialized.values(),
            keys: () => materialized.keys(),
            get size() {
                return materialized.size;
            },
            release: () => {
                if (released)
                    return;
                released = true;
                const c = this.activeReaders.get(snapEpoch) || 0;
                if (c <= 1)
                    this.activeReaders.delete(snapEpoch);
                else
                    this.activeReaders.set(snapEpoch, c - 1);
            },
        };
    }
    rangeScan({ snapshot = null, version = null, prefix = '', limit = 200, } = {}) {
        const cap = Math.max(1, Math.min(50_000, Number(limit) || 200));
        const pref = String(prefix || '');
        const snap = snapshot && typeof snapshot.entries === 'function'
            ? snapshot
            : this.beginSnapshot(version);
        const shouldRelease = !snapshot || typeof snapshot.entries !== 'function';
        try {
            const entries = [];
            for (const [key, value] of snap.entries()) {
                if (pref && !String(key).startsWith(pref))
                    continue;
                entries.push({ key, value });
            }
            entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
            return entries.slice(0, cap);
        }
        finally {
            if (shouldRelease)
                snap.release?.();
        }
    }
    consolidate({ pruneOldEpochs = true } = {}) {
        if (!this.epochs.length) {
            return { consolidated: 0, epoch: this.epoch, baseSize: this.baseMap.size, bufferedDeltas: 0 };
        }
        let minPinnedEpoch = this.epoch;
        for (const [ep, count] of this.activeReaders.entries()) {
            if (count > 0 && ep < minPinnedEpoch)
                minPinnedEpoch = ep;
        }
        let consolidated = 0;
        const remaining = [];
        for (const ep of this.epochs) {
            if (pruneOldEpochs && (ep.epoch <= minPinnedEpoch || this.epochs.length - consolidated > this.maxHistoryEpochs)) {
                for (const [k, rec] of ep.ops.entries()) {
                    if (rec.op === 'delete')
                        this.baseMap.delete(k);
                    else
                        this.baseMap.set(k, rec.value);
                }
                consolidated += 1;
            }
            else {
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
export function createPermArtShardRegistry({ maxRecentDeltas = 64 } = {}) {
    const shards = new PermArtTree({ deltaCap: 16, maxHistoryEpochs: 128 });
    const recentDeltas = [];
    const cap = Math.max(8, Math.min(256, Number(maxRecentDeltas) || 64));
    const docKeyOf = (it) => String(it?.doc_id || it?.url || it?.id || '').trim();
    return {
        applyShardDelta(delta = {}) {
            const shardKey = String(delta?.idxPath || delta?.shardId || delta?.id || delta?.path || 'default')
                .trim()
                .replace(/^\/+/, '');
            const upserts = Array.isArray(delta?.upserts) ? delta.upserts : [];
            const deletes = Array.isArray(delta?.deletes) ? delta.deletes : [];
            const nowMs = Number(delta?.updatedAtMs || Date.now()) || Date.now();
            const curSnap = shards.beginSnapshot();
            const prevState = curSnap.get(shardKey) || { deletedKeys: [], upserts: {} };
            curSnap.release();
            const deletedSet = new Set(Array.isArray(prevState.deletedKeys) ? prevState.deletedKeys : []);
            const upsertsMap = { ...(prevState.upserts || {}) };
            const nextEpoch = shards.epoch + 1;
            for (const rawDel of deletes) {
                const dk = String(typeof rawDel === 'string' ? rawDel : docKeyOf(rawDel)).trim();
                if (!dk)
                    continue;
                deletedSet.add(dk);
                delete upsertsMap[dk];
            }
            for (const rawUp of upserts) {
                if (!rawUp || typeof rawUp !== 'object')
                    continue;
                const uk = docKeyOf(rawUp);
                if (!uk)
                    continue;
                deletedSet.delete(uk);
                upsertsMap[uk] = {
                    item: { ...rawUp, _mvccEpoch: nextEpoch },
                    epoch: nextEpoch,
                };
            }
            const batchRes = shards.applyBatch([
                {
                    op: 'set',
                    key: shardKey,
                    value: {
                        epoch: nextEpoch,
                        deletedKeys: Array.from(deletedSet),
                        upserts: upsertsMap,
                    },
                },
            ], { nowMs });
            const entry = {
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
            if (recentDeltas.length > cap)
                recentDeltas.length = cap;
            return { ok: true, epoch: batchRes.epoch, delta: entry };
        },
        beginSnapshot(requestedEpoch = null) {
            return shards.beginSnapshot(requestedEpoch);
        },
        materializeShardSnapshot(shardPath = '', baseShard = null, snapshot = null) {
            const cleanPath = String(shardPath || '').trim().replace(/^\/+/, '');
            let deltaState = null;
            if (snapshot && typeof snapshot.get === 'function') {
                deltaState = snapshot.get(cleanPath);
            }
            else {
                const tmpSnap = shards.beginSnapshot(snapshot?.version ?? snapshot?.epoch ?? null);
                deltaState = tmpSnap.get(cleanPath);
                tmpSnap.release();
            }
            if (!deltaState)
                return baseShard;
            const baseItems = Array.isArray(baseShard?.items) ? baseShard.items : [];
            const deletedSet = new Set(Array.isArray(deltaState.deletedKeys) ? deltaState.deletedKeys : []);
            const upsertsObj = deltaState.upserts || {};
            const replacedKeys = new Set(Object.keys(upsertsObj));
            const mergedItems = [];
            const liveVecsByDocKey = new Map();
            for (const it of baseItems) {
                const dk = docKeyOf(it);
                const urlKey = String(it?.url || '').trim();
                if (deletedSet.has(dk) || (urlKey && deletedSet.has(urlKey)))
                    continue;
                if (replacedKeys.has(dk) || (urlKey && replacedKeys.has(urlKey)))
                    continue;
                mergedItems.push(it);
            }
            for (const [k, rec] of Object.entries(upsertsObj)) {
                if (!rec || !rec.item)
                    continue;
                mergedItems.push(rec.item);
                const vecRaw = rec.item.vec || rec.item.embedding || null;
                if (vecRaw && (Array.isArray(vecRaw) || ArrayBuffer.isView(vecRaw))) {
                    const f32 = vecRaw instanceof Float32Array ? vecRaw : new Float32Array(vecRaw);
                    liveVecsByDocKey.set(k, f32);
                    if (rec.item.url)
                        liveVecsByDocKey.set(String(rec.item.url).trim(), f32);
                }
            }
            const out = baseShard && typeof baseShard === 'object'
                ? { ...baseShard, items: mergedItems }
                : { items: mergedItems };
            out._mvcc = true;
            out._mvccEpoch = snapshot?.version ?? deltaState.epoch ?? shards.epoch;
            if (liveVecsByDocKey.size > 0) {
                out._liveVecsByDocKey = liveVecsByDocKey;
            }
            return out;
        },
        consolidate(opts = {}) {
            const res = shards.consolidate({ pruneOldEpochs: opts?.pruneOldEpochs !== false });
            return { ok: true, ...res };
        },
        getRecentDeltas(limit = 12) {
            const lim = Math.max(1, Math.min(cap, Number(limit) || 12));
            return recentDeltas.slice(0, lim);
        },
        getStats() {
            return {
                ...shards.getStats(),
                recentDeltaCount: recentDeltas.length,
            };
        },
    };
}
//# sourceMappingURL=permart-contree.js.map