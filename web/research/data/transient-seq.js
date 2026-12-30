/**
 * Pure runtime-agnostic Transient/Persistent Sequence & Snapshot Iteration primitives.
 * Supports O(1) batched mutation via TransientSequence and freeze/thaw copy-on-write snapshots.
 */
const PERSISTENT_TAG = Symbol.for('aikb.persistentSequence');
const TRANSIENT_TAG = Symbol.for('aikb.transientSequence');
export function isPersistentSequence(val) {
    return Boolean(val && typeof val === 'object' && val[PERSISTENT_TAG] === true);
}
export function isTransientSequence(val) {
    return Boolean(val && typeof val === 'object' && val[TRANSIENT_TAG] === true);
}
export function createSnapshotIterator(items = [], { snapshotSeq = 0, reverse = false } = {}) {
    const arr = Array.isArray(items) ? items.slice() : Array.from(items || []);
    if (reverse)
        arr.reverse();
    const frozen = Object.freeze(arr);
    let idx = 0;
    return {
        snapshotSeq: Number.isFinite(Number(snapshotSeq)) ? Math.trunc(Number(snapshotSeq)) : 0,
        get length() {
            return frozen.length;
        },
        toArray() {
            return frozen.slice();
        },
        next() {
            if (idx < frozen.length) {
                return { value: frozen[idx++], done: false };
            }
            return { value: undefined, done: true };
        },
        reset() {
            idx = 0;
        },
        [Symbol.iterator]() {
            let i = 0;
            return {
                next() {
                    if (i < frozen.length) {
                        return { value: frozen[i++], done: false };
                    }
                    return { value: undefined, done: true };
                },
            };
        },
    };
}
export function snapshotThreadNodes(threadOrNodes = {}) {
    if (Array.isArray(threadOrNodes)) {
        return {
            activeRootId: '',
            nodesSeq: createPersistentSequence(threadOrNodes.map(n => (n && typeof n === 'object' ? { ...n } : n))),
            sideSeq: createPersistentSequence([]),
        };
    }
    const th = threadOrNodes && typeof threadOrNodes === 'object' ? threadOrNodes : {};
    const rawNodes = Array.isArray(th.nodes)
        ? th.nodes
        : isPersistentSequence(th.nodes) || isTransientSequence(th.nodes)
            ? th.nodes.toArray()
            : [];
    const rawSide = Array.isArray(th.sideMessages)
        ? th.sideMessages
        : Array.isArray(th.sideNodes)
            ? th.sideNodes
            : Array.isArray(th.side)
                ? th.side
                : [];
    return {
        activeRootId: String(th.activeRootId || ''),
        nodesSeq: createPersistentSequence(rawNodes.map((n) => (n && typeof n === 'object' ? { ...n } : n))),
        sideSeq: createPersistentSequence(rawSide.map((s) => (s && typeof s === 'object' ? { ...s } : s))),
    };
}
function cloneSnapshotItem(item, seen = new WeakMap()) {
    if (item === null || typeof item !== 'object')
        return item;
    if (seen.has(item))
        return seen.get(item);
    if (Array.isArray(item)) {
        const out = [];
        seen.set(item, out);
        for (let i = 0; i < item.length; i += 1)
            out[i] = cloneSnapshotItem(item[i], seen);
        return out;
    }
    const proto = Object.getPrototypeOf(item);
    if (proto === Object.prototype || proto === null) {
        const src = item;
        const out = proto === null ? Object.create(null) : {};
        seen.set(item, out);
        for (const k of Object.keys(src))
            out[k] = cloneSnapshotItem(src[k], seen);
        return out;
    }
    return item;
}
export function createPersistentSequence(initialItems = []) {
    const rawBase = isPersistentSequence(initialItems)
        ? initialItems.toArray()
        : isTransientSequence(initialItems)
            ? initialItems.toArray()
            : Array.isArray(initialItems)
                ? initialItems.slice()
                : Array.from(initialItems || []);
    const base = rawBase.map(item => cloneSnapshotItem(item));
    const frozen = Object.freeze(base);
    const seq = {
        [PERSISTENT_TAG]: true,
        get length() {
            return frozen.length;
        },
        isEmpty() {
            return frozen.length === 0;
        },
        get(idx) {
            return frozen[idx];
        },
        at(idx) {
            return frozen.at(idx);
        },
        slice(start, end) {
            return createPersistentSequence(frozen.slice(start, end));
        },
        push(...items) {
            return createPersistentSequence([...frozen, ...items]);
        },
        append(item) {
            return createPersistentSequence([...frozen, item]);
        },
        concat(other) {
            const otherArr = isPersistentSequence(other) || isTransientSequence(other)
                ? other.toArray()
                : Array.isArray(other)
                    ? other
                    : Array.from(other || []);
            return createPersistentSequence([...frozen, ...otherArr]);
        },
        map(fn, thisArg) {
            return createPersistentSequence(frozen.map(fn, thisArg));
        },
        filter(fn, thisArg) {
            return createPersistentSequence(frozen.filter(fn, thisArg));
        },
        thaw() {
            return createTransientSequence(frozen);
        },
        snapshot() {
            return seq;
        },
        freeze() {
            return seq;
        },
        checkpoint() {
            return seq;
        },
        toArray() {
            return frozen.slice();
        },
        iterator() {
            return createSnapshotIterator(frozen);
        },
        getStats() {
            return {
                length: frozen.length,
                mutable: false,
                kind: 'persistent',
            };
        },
        [Symbol.iterator]() {
            return frozen[Symbol.iterator]();
        },
    };
    return seq;
}
export function createTransientSequence(initialItems = []) {
    const buf = isPersistentSequence(initialItems) || isTransientSequence(initialItems)
        ? initialItems.toArray()
        : Array.isArray(initialItems)
            ? initialItems.slice()
            : Array.from(initialItems || []);
    let snapshotCount = 0;
    let mutationsCount = 0;
    const tSeq = {
        [TRANSIENT_TAG]: true,
        get length() {
            return buf.length;
        },
        isEmpty() {
            return buf.length === 0;
        },
        get(idx) {
            return buf[idx];
        },
        at(idx) {
            return buf.at(idx);
        },
        set(idx, val) {
            if (!Number.isInteger(idx) || idx < 0 || idx > Math.max(buf.length + 1024, 10_000)) {
                throw new RangeError(`Invalid sequence index: ${String(idx)}`);
            }
            buf[idx] = val;
            mutationsCount += 1;
            return tSeq;
        },
        push(...items) {
            buf.push(...items);
            mutationsCount += items.length;
            return buf.length;
        },
        append(item) {
            buf.push(item);
            mutationsCount += 1;
            return tSeq;
        },
        upsert(predicateOrId, updaterOrValue) {
            const idx = typeof predicateOrId === 'function'
                ? buf.findIndex(predicateOrId)
                : buf.findIndex((item) => item && item.id === predicateOrId);
            const nextVal = typeof updaterOrValue === 'function'
                ? updaterOrValue(idx >= 0 ? buf[idx] : null)
                : updaterOrValue;
            if (idx >= 0) {
                buf[idx] = nextVal;
            }
            else {
                buf.push(nextVal);
            }
            mutationsCount += 1;
            return tSeq;
        },
        trimTail(maxLen = 40) {
            const cap = Math.max(0, Math.floor(Number(maxLen) || 0));
            if (buf.length > cap) {
                buf.splice(0, buf.length - cap);
                mutationsCount += 1;
            }
            return tSeq;
        },
        pop() {
            mutationsCount += 1;
            return buf.pop();
        },
        splice(start, deleteCount, ...items) {
            mutationsCount += 1;
            if (arguments.length < 2 || (deleteCount === undefined && items.length === 0)) {
                return buf.splice(start);
            }
            return buf.splice(start, deleteCount, ...items);
        },
        slice(start, end) {
            return buf.slice(start, end);
        },
        map(fn, thisArg) {
            return buf.map(fn, thisArg);
        },
        filter(fn, thisArg) {
            return buf.filter(fn, thisArg);
        },
        snapshot() {
            snapshotCount += 1;
            return createPersistentSequence(buf);
        },
        freeze() {
            return tSeq.snapshot();
        },
        checkpoint() {
            return tSeq.snapshot();
        },
        thaw() {
            return createTransientSequence(buf);
        },
        toArray() {
            return buf.slice();
        },
        iterator() {
            return createSnapshotIterator(buf);
        },
        getStats() {
            return {
                length: buf.length,
                mutable: true,
                kind: 'transient',
                mutations: mutationsCount,
                snapshots: snapshotCount,
            };
        },
        [Symbol.iterator]() {
            return buf[Symbol.iterator]();
        },
    };
    return tSeq;
}
export function concatSequences(seqA, seqB) {
    const arrA = isPersistentSequence(seqA) || isTransientSequence(seqA) ? seqA.toArray() : Array.from(seqA || []);
    const arrB = isPersistentSequence(seqB) || isTransientSequence(seqB) ? seqB.toArray() : Array.from(seqB || []);
    return createPersistentSequence([...arrA, ...arrB]);
}
export function splitSequence(seq, index = 0) {
    const arr = isPersistentSequence(seq) || isTransientSequence(seq) ? seq.toArray() : Array.from(seq || []);
    const idx = Math.max(0, Math.min(arr.length, Math.floor(Number(index) || 0)));
    const left = createPersistentSequence(arr.slice(0, idx));
    const right = createPersistentSequence(arr.slice(idx));
    const pair = [left, right];
    pair.left = left;
    pair.right = right;
    return pair;
}
export function createSnapshotMap(initialEntries = null) {
    const map = new Map(initialEntries || []);
    map.snapshotEntries = () => createSnapshotIterator(Array.from(map.entries()));
    map.snapshotKeys = () => createSnapshotIterator(Array.from(map.keys()));
    map.snapshotValues = () => createSnapshotIterator(Array.from(map.values()));
    return map;
}
//# sourceMappingURL=transient-seq.js.map