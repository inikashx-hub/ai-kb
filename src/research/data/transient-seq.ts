/**
 * Pure runtime-agnostic Transient/Persistent Sequence & Snapshot Iteration primitives.
 * Supports O(1) batched mutation via TransientSequence and freeze/thaw copy-on-write snapshots.
 */

const PERSISTENT_TAG = Symbol.for('aikb.persistentSequence');
const TRANSIENT_TAG = Symbol.for('aikb.transientSequence');

export function isPersistentSequence(val: any): boolean {
  return Boolean(val && typeof val === 'object' && val[PERSISTENT_TAG] === true);
}

export function isTransientSequence(val: any): boolean {
  return Boolean(val && typeof val === 'object' && val[TRANSIENT_TAG] === true);
}

export function createSnapshotIterator<T = any>(
  items: Iterable<T> = [],
  { snapshotSeq = 0, reverse = false }: { snapshotSeq?: number; reverse?: boolean } = {}
) {
  const arr = Array.isArray(items) ? items.slice() : Array.from(items || []);
  if (reverse) arr.reverse();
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
    next(): IteratorResult<T> {
      if (idx < frozen.length) {
        return { value: frozen[idx++], done: false };
      }
      return { value: undefined as any, done: true };
    },
    reset() {
      idx = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      let i = 0;
      return {
        next(): IteratorResult<T> {
          if (i < frozen.length) {
            return { value: frozen[i++], done: false };
          }
          return { value: undefined as any, done: true };
        },
      };
    },
  };
}

export function snapshotThreadNodes(threadOrNodes: any = {}) {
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
    nodesSeq: createPersistentSequence(rawNodes.map((n: any) => (n && typeof n === 'object' ? { ...n } : n))),
    sideSeq: createPersistentSequence(rawSide.map((s: any) => (s && typeof s === 'object' ? { ...s } : s))),
  };
}

function cloneSnapshotItem<T>(item: T, seen = new WeakMap<object, unknown>()): T {
  if (item === null || typeof item !== 'object') return item;
  if (seen.has(item as object)) return seen.get(item as object) as T;
  if (Array.isArray(item)) {
    const out: unknown[] = [];
    seen.set(item as object, out);
    for (let i = 0; i < item.length; i += 1) out[i] = cloneSnapshotItem(item[i], seen);
    return out as unknown as T;
  }
  const proto = Object.getPrototypeOf(item);
  if (proto === Object.prototype || proto === null) {
    const src = item as Record<string, unknown>;
    const out: Record<string, unknown> = proto === null ? Object.create(null) : {};
    seen.set(item as object, out);
    for (const k of Object.keys(src)) out[k] = cloneSnapshotItem(src[k], seen);
    return out as T;
  }
  return item;
}

export function createPersistentSequence<T = any>(initialItems: any = []): any {
  const rawBase: T[] = isPersistentSequence(initialItems)
    ? initialItems.toArray()
    : isTransientSequence(initialItems)
      ? initialItems.toArray()
      : Array.isArray(initialItems)
        ? initialItems.slice()
        : Array.from(initialItems || []);

  const base: T[] = rawBase.map(item => cloneSnapshotItem(item));
  const frozen = Object.freeze(base);
  const seq: any = {
    [PERSISTENT_TAG]: true,
    get length() {
      return frozen.length;
    },
    isEmpty() {
      return frozen.length === 0;
    },
    get(idx: number) {
      return frozen[idx];
    },
    at(idx: number) {
      return frozen.at(idx);
    },
    slice(start?: number, end?: number) {
      return createPersistentSequence(frozen.slice(start, end));
    },
    push(...items: T[]) {
      return createPersistentSequence([...frozen, ...items]);
    },
    append(item: T) {
      return createPersistentSequence([...frozen, item]);
    },
    concat(other: any) {
      const otherArr = isPersistentSequence(other) || isTransientSequence(other)
        ? other.toArray()
        : Array.isArray(other)
          ? other
          : Array.from(other || []);
      return createPersistentSequence([...frozen, ...otherArr]);
    },
    map(fn: (v: T, i: number, a: readonly T[]) => any, thisArg?: any) {
      return createPersistentSequence(frozen.map(fn, thisArg));
    },
    filter(fn: (v: T, i: number, a: readonly T[]) => boolean, thisArg?: any) {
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

export function createTransientSequence<T = any>(initialItems: any = []): any {
  const buf: T[] = isPersistentSequence(initialItems) || isTransientSequence(initialItems)
    ? initialItems.toArray()
    : Array.isArray(initialItems)
      ? initialItems.slice()
      : Array.from(initialItems || []);

  let snapshotCount = 0;
  let mutationsCount = 0;

  const tSeq: any = {
    [TRANSIENT_TAG]: true,
    get length() {
      return buf.length;
    },
    isEmpty() {
      return buf.length === 0;
    },
    get(idx: number) {
      return buf[idx];
    },
    at(idx: number) {
      return buf.at(idx);
    },
    set(idx: number, val: T) {
      if (!Number.isInteger(idx) || idx < 0 || idx > Math.max(buf.length + 1024, 10_000)) {
        throw new RangeError(`Invalid sequence index: ${String(idx)}`);
      }
      buf[idx] = val;
      mutationsCount += 1;
      return tSeq;
    },
    push(...items: T[]) {
      buf.push(...items);
      mutationsCount += items.length;
      return buf.length;
    },
    append(item: T) {
      buf.push(item);
      mutationsCount += 1;
      return tSeq;
    },
    upsert(predicateOrId: any, updaterOrValue: any) {
      const idx =
        typeof predicateOrId === 'function'
          ? buf.findIndex(predicateOrId)
          : buf.findIndex((item: any) => item && item.id === predicateOrId);
      const nextVal =
        typeof updaterOrValue === 'function'
          ? updaterOrValue(idx >= 0 ? buf[idx] : null)
          : updaterOrValue;
      if (idx >= 0) {
        buf[idx] = nextVal;
      } else {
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
    splice(start: number, deleteCount?: number, ...items: T[]) {
      mutationsCount += 1;
      if (arguments.length < 2 || (deleteCount === undefined && items.length === 0)) {
        return buf.splice(start);
      }
      return buf.splice(start, deleteCount as number, ...items);
    },
    slice(start?: number, end?: number) {
      return buf.slice(start, end);
    },
    map(fn: (v: T, i: number, a: T[]) => any, thisArg?: any) {
      return buf.map(fn, thisArg);
    },
    filter(fn: (v: T, i: number, a: T[]) => boolean, thisArg?: any) {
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

export function concatSequences(seqA: any, seqB: any) {
  const arrA = isPersistentSequence(seqA) || isTransientSequence(seqA) ? seqA.toArray() : Array.from(seqA || []);
  const arrB = isPersistentSequence(seqB) || isTransientSequence(seqB) ? seqB.toArray() : Array.from(seqB || []);
  return createPersistentSequence([...arrA, ...arrB]);
}

export function splitSequence(seq: any, index = 0) {
  const arr = isPersistentSequence(seq) || isTransientSequence(seq) ? seq.toArray() : Array.from(seq || []);
  const idx = Math.max(0, Math.min(arr.length, Math.floor(Number(index) || 0)));
  const left = createPersistentSequence(arr.slice(0, idx));
  const right = createPersistentSequence(arr.slice(idx));
  const pair: any = [left, right];
  pair.left = left;
  pair.right = right;
  return pair;
}

export function createSnapshotMap<K = any, V = any>(initialEntries: Iterable<readonly [K, V]> | null = null) {
  const map: any = new Map<K, V>(initialEntries || []);
  map.snapshotEntries = () => createSnapshotIterator(Array.from(map.entries()));
  map.snapshotKeys = () => createSnapshotIterator(Array.from(map.keys()));
  map.snapshotValues = () => createSnapshotIterator(Array.from(map.values()));
  return map;
}
