/**
 * ConTree + PermART MVCC Indexing Engine (Section B.2)
 *
 * Combines:
 * 1. ConTree (Hou et al., SIGMOD 2026) — Copy-on-write path-copied Adaptive Radix Tree
 *    (Node4 / Node16 / Node48 / Node256 + path compression) supporting lock-free
 *    immutable snapshots and atomic multi-key batch commits.
 * 2. PermART (Khalaji et al., SIGMOD 2026) — In-node MVCC delta logging on ART nodes
 *    for fast non-blocking incremental writes, bounded delta consolidation, and
 *    linearizable atomic point/range queries across concurrent mutations.
 * 3. PermArtShardRegistry — Overlays live incremental item/vector deltas onto immutable
 *    KB shards & live workspace/study-chat corpora without rebuilding static .bin slabs.
 *
 * Pure ESM: zero DOM, Node-only, or Cloudflare-only globals.
 */

export const PERM_ART_DEFAULT_DELTA_CAP = 8;
export const PERM_ART_MAX_HISTORY_EPOCHS = 64;

export const PERM_ART_NODE_TYPES = Object.freeze({
  LEAF: "LEAF",
  NODE4: "NODE4",
  NODE16: "NODE16",
  NODE48: "NODE48",
  NODE256: "NODE256",
});

const textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;

export function encodeArtKey(key) {
  if (key instanceof Uint8Array) return key;
  const s = String(key ?? "");
  if (textEncoder) return textEncoder.encode(s);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function decodeArtKey(bytes) {
  if (!(bytes instanceof Uint8Array)) return String(bytes ?? "");
  if (textDecoder) return textDecoder.decode(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export function compareArtBytes(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

export function bytesStartsWith(bytes, prefix) {
  if (!prefix || prefix.length === 0) return true;
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function longestCommonPrefix(a, aOff, b, bOff) {
  const maxLen = Math.min(a.length - aOff, b.length - bOff);
  let i = 0;
  while (i < maxLen && a[aOff + i] === b[bOff + i]) i++;
  return a.slice(aOff, aOff + i);
}

function makeDeltaEntry({ seq = 0, epoch = 1, op = "upsert", key = "", keyBytes = null, value = undefined, meta = null }) {
  const kb = keyBytes instanceof Uint8Array ? keyBytes : encodeArtKey(key);
  return {
    seq,
    epoch,
    op: op === "delete" ? "delete" : "upsert",
    key: String(key || decodeArtKey(kb)),
    keyBytes: kb,
    value: op === "delete" ? undefined : value,
    meta: meta && typeof meta === "object" ? { ...meta } : null,
  };
}

function classifyInternalNodeType(childCount) {
  if (childCount <= 4) return PERM_ART_NODE_TYPES.NODE4;
  if (childCount <= 16) return PERM_ART_NODE_TYPES.NODE16;
  if (childCount <= 48) return PERM_ART_NODE_TYPES.NODE48;
  return PERM_ART_NODE_TYPES.NODE256;
}

function makeLeafNode({ keyBytes, key, versions = [], deltas = [] }) {
  return {
    kind: PERM_ART_NODE_TYPES.LEAF,
    keyBytes,
    key,
    // Sorted ascending by epoch; holds materialized version states so historic snapshots remain repeatable
    versions: versions.slice(),
    // Unconsolidated PermART in-node delta tail (chronological)
    deltas: deltas.slice(),
  };
}

function makeInternalNode({ prefix = new Uint8Array(0), entries = [], hasEndValue = false, endVersions = [], deltas = [] }) {
  // entries: sorted array of [byte, childNode] (represented uniformly cleanly across Node4/16/48/256)
  const sorted = entries.slice().sort((a, b) => a[0] - b[0]);
  return {
    kind: classifyInternalNodeType(sorted.length),
    prefix,
    entries: sorted,
    hasEndValue: Boolean(hasEndValue),
    endVersions: endVersions.slice(),
    deltas: deltas.slice(),
  };
}

function resolveVersionedValue(versions = [], deltas = [], targetKeyBytes = null, readVersion = Infinity) {
  let latestEpoch = -1;
  let found = false;
  let result = undefined;
  let resultMeta = null;

  for (let i = versions.length - 1; i >= 0; i--) {
    const v = versions[i];
    if (v.epoch <= readVersion) {
      latestEpoch = v.epoch;
      found = !v.deleted;
      result = v.deleted ? undefined : v.value;
      resultMeta = v.meta || null;
      break;
    }
  }

  for (let i = 0; i < deltas.length; i++) {
    const d = deltas[i];
    if (d.epoch > readVersion) continue;
    if (targetKeyBytes && compareArtBytes(d.keyBytes, targetKeyBytes) !== 0) continue;
    if (d.epoch >= latestEpoch) {
      latestEpoch = d.epoch;
      if (d.op === "delete") {
        found = false;
        result = undefined;
        resultMeta = d.meta || null;
      } else {
        found = true;
        result = d.value;
        resultMeta = d.meta || null;
      }
    }
  }

  return { found, value: result, epoch: latestEpoch, meta: resultMeta };
}

function compactVersionsArray(versions = [], pendingDeltas = [], minActiveEpoch = Infinity) {
  const merged = versions.slice();
  for (const d of pendingDeltas) {
    const nextEntry = {
      epoch: d.epoch,
      deleted: d.op === "delete",
      value: d.op === "delete" ? undefined : d.value,
      meta: d.meta || null,
    };
    const last = merged[merged.length - 1];
    if (last && last.epoch === nextEntry.epoch) {
      merged[merged.length - 1] = nextEntry;
    } else {
      merged.push(nextEntry);
    }
  }
  merged.sort((a, b) => a.epoch - b.epoch);
  if (merged.length <= 1) return merged;
  const keepEpoch = Number.isFinite(minActiveEpoch) ? minActiveEpoch : Infinity;
  // Keep every version >= minActiveEpoch PLUS the single highest version <= minActiveEpoch
  let anchorIdx = -1;
  for (let i = 0; i < merged.length; i++) {
    if (merged[i].epoch <= keepEpoch) anchorIdx = i;
    else break;
  }
  const startIdx = Math.max(0, anchorIdx);
  const pruned = merged.slice(startIdx);
  // If pruned ended up starting on a deleted tombstone older than all active readers and nothing follows, keep at least 1
  return pruned.length ? pruned : merged.slice(-1);
}

function pushDeltaWithConsolidation(versions, deltas, deltaEntry, { deltaCap, minActiveEpoch, metrics }) {
  const nextDeltas = deltas.concat(deltaEntry);
  if (nextDeltas.length < deltaCap) {
    return { versions: versions.slice(), deltas: nextDeltas };
  }
  if (metrics) metrics.consolidations += 1;
  const compacted = compactVersionsArray(versions, nextDeltas, minActiveEpoch);
  return { versions: compacted, deltas: [] };
}

function insertPathCopied(node, depth, keyBytes, deltaEntry, opts) {
  const { deltaCap, minActiveEpoch, metrics } = opts;
  if (metrics) metrics.pathCopies += 1;

  if (!node) {
    return makeLeafNode({
      keyBytes,
      key: deltaEntry.key,
      versions: [],
      deltas: [deltaEntry],
    });
  }

  if (node.kind === PERM_ART_NODE_TYPES.LEAF) {
    if (compareArtBytes(node.keyBytes, keyBytes) === 0) {
      const next = pushDeltaWithConsolidation(node.versions, node.deltas, deltaEntry, opts);
      return makeLeafNode({
        keyBytes: node.keyBytes,
        key: node.key,
        versions: next.versions,
        deltas: next.deltas,
      });
    }

    // Split leaf into a path-compressed internal ART node
    const lcp = longestCommonPrefix(node.keyBytes, depth, keyBytes, depth);
    const splitDepth = depth + lcp.length;

    const existingExhausted = splitDepth >= node.keyBytes.length;
    const incomingExhausted = splitDepth >= keyBytes.length;

    const existingCompacted = compactVersionsArray(node.versions, node.deltas, minActiveEpoch);

    const newLeaf = makeLeafNode({
      keyBytes,
      key: deltaEntry.key,
      versions: [],
      deltas: [deltaEntry],
    });

    if (existingExhausted) {
      const byte = keyBytes[splitDepth];
      return makeInternalNode({
        prefix: lcp,
        entries: [[byte, newLeaf]],
        hasEndValue: true,
        endVersions: existingCompacted,
      });
    }

    if (incomingExhausted) {
      const byte = node.keyBytes[splitDepth];
      const existingLeaf = makeLeafNode({
        keyBytes: node.keyBytes,
        key: node.key,
        versions: existingCompacted,
        deltas: [],
      });
      return makeInternalNode({
        prefix: lcp,
        entries: [[byte, existingLeaf]],
        hasEndValue: true,
        endVersions: compactVersionsArray([], [deltaEntry], minActiveEpoch),
      });
    }

    const b1 = node.keyBytes[splitDepth];
    const b2 = keyBytes[splitDepth];
    const existingLeaf = makeLeafNode({
      keyBytes: node.keyBytes,
      key: node.key,
      versions: existingCompacted,
      deltas: [],
    });
    return makeInternalNode({
      prefix: lcp,
      entries: [
        [b1, existingLeaf],
        [b2, newLeaf],
      ],
    });
  }

  // Internal ART node (Node4 / Node16 / Node48 / Node256)
  const prefix = node.prefix;
  let matchLen = 0;
  while (
    matchLen < prefix.length &&
    depth + matchLen < keyBytes.length &&
    prefix[matchLen] === keyBytes[depth + matchLen]
  ) {
    matchLen++;
  }

  if (matchLen < prefix.length) {
    // Prefix mismatch — split the internal node's compressed path (ConTree path-copying)
    const commonPrefix = prefix.slice(0, matchLen);
    const remainderByte = prefix[matchLen];
    const remainderSuffix = prefix.slice(matchLen + 1);

    const demotedExisting = makeInternalNode({
      prefix: remainderSuffix,
      entries: node.entries,
      hasEndValue: node.hasEndValue,
      endVersions: node.endVersions,
      deltas: node.deltas,
    });

    const splitAt = depth + matchLen;
    if (splitAt >= keyBytes.length) {
      return makeInternalNode({
        prefix: commonPrefix,
        entries: [[remainderByte, demotedExisting]],
        hasEndValue: true,
        endVersions: compactVersionsArray([], [deltaEntry], minActiveEpoch),
      });
    }

    const newByte = keyBytes[splitAt];
    const newLeaf = makeLeafNode({
      keyBytes,
      key: deltaEntry.key,
      versions: [],
      deltas: [deltaEntry],
    });

    return makeInternalNode({
      prefix: commonPrefix,
      entries: [
        [remainderByte, demotedExisting],
        [newByte, newLeaf],
      ],
    });
  }

  const nextDepth = depth + prefix.length;
  if (nextDepth === keyBytes.length) {
    const nextEnd = pushDeltaWithConsolidation(node.endVersions, node.deltas, deltaEntry, opts);
    return makeInternalNode({
      prefix: node.prefix,
      entries: node.entries,
      hasEndValue: true,
      endVersions: nextEnd.versions,
      deltas: nextEnd.deltas,
    });
  }

  const nextByte = keyBytes[nextDepth];
  let foundIdx = -1;
  for (let i = 0; i < node.entries.length; i++) {
    if (node.entries[i][0] === nextByte) {
      foundIdx = i;
      break;
    }
  }

  const nextEntries = node.entries.slice();
  if (foundIdx >= 0) {
    const updatedChild = insertPathCopied(nextEntries[foundIdx][1], nextDepth + 1, keyBytes, deltaEntry, opts);
    nextEntries[foundIdx] = [nextByte, updatedChild];
  } else {
    const newChild = makeLeafNode({
      keyBytes,
      key: deltaEntry.key,
      versions: [],
      deltas: [deltaEntry],
    });
    nextEntries.push([nextByte, newChild]);
  }

  return makeInternalNode({
    prefix: node.prefix,
    entries: nextEntries,
    hasEndValue: node.hasEndValue,
    endVersions: node.endVersions,
    deltas: node.deltas,
  });
}

function getFromNode(node, depth, keyBytes, readVersion) {
  let cur = node;
  let d = depth;
  while (cur) {
    if (cur.kind === PERM_ART_NODE_TYPES.LEAF) {
      if (compareArtBytes(cur.keyBytes, keyBytes) !== 0) {
        return { found: false, value: undefined, epoch: -1, meta: null };
      }
      return resolveVersionedValue(cur.versions, cur.deltas, keyBytes, readVersion);
    }

    const prefix = cur.prefix;
    if (keyBytes.length - d < prefix.length) {
      return { found: false, value: undefined, epoch: -1, meta: null };
    }
    for (let i = 0; i < prefix.length; i++) {
      if (keyBytes[d + i] !== prefix[i]) {
        return { found: false, value: undefined, epoch: -1, meta: null };
      }
    }
    d += prefix.length;
    if (d === keyBytes.length) {
      if (!cur.hasEndValue) return { found: false, value: undefined, epoch: -1, meta: null };
      return resolveVersionedValue(cur.endVersions, cur.deltas, keyBytes, readVersion);
    }

    const byte = keyBytes[d];
    let matchedChild = null;
    // Binary search on sorted entries (O(log k) <= 8 comparisons even on Node256)
    let lo = 0;
    let hi = cur.entries.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const eb = cur.entries[mid][0];
      if (eb === byte) {
        matchedChild = cur.entries[mid][1];
        break;
      }
      if (eb < byte) lo = mid + 1;
      else hi = mid - 1;
    }
    if (!matchedChild) return { found: false, value: undefined, epoch: -1, meta: null };
    cur = matchedChild;
    d += 1;
  }
  return { found: false, value: undefined, epoch: -1, meta: null };
}

function collectRangeFromNode(node, pathPrefix, startBytes, endBytes, inclusiveEnd, prefixBytes, readVersion, limit, out) {
  if (!node || out.length >= limit) return;

  if (node.kind === PERM_ART_NODE_TYPES.LEAF) {
    const kb = node.keyBytes;
    if (prefixBytes && !bytesStartsWith(kb, prefixBytes)) return;
    if (startBytes && compareArtBytes(kb, startBytes) < 0) return;
    if (endBytes) {
      const cmp = compareArtBytes(kb, endBytes);
      if (inclusiveEnd ? cmp > 0 : cmp >= 0) return;
    }
    const res = resolveVersionedValue(node.versions, node.deltas, kb, readVersion);
    if (res.found) {
      out.push({
        key: node.key,
        value: res.value,
        epoch: res.epoch,
        meta: res.meta,
      });
    }
    return;
  }

  // Construct minimal & maximal possible byte keys beneath this subtree for O(log N) subtree pruning
  const nodePrefix = new Uint8Array(pathPrefix.length + node.prefix.length);
  nodePrefix.set(pathPrefix, 0);
  nodePrefix.set(node.prefix, pathPrefix.length);

  if (prefixBytes) {
    const minLen = Math.min(nodePrefix.length, prefixBytes.length);
    for (let i = 0; i < minLen; i++) {
      if (nodePrefix[i] !== prefixBytes[i]) return;
    }
  }
  if (endBytes) {
    const minLen = Math.min(nodePrefix.length, endBytes.length);
    for (let i = 0; i < minLen; i++) {
      if (nodePrefix[i] > endBytes[i]) return;
      if (nodePrefix[i] < endBytes[i]) break;
    }
  }

  if (node.hasEndValue) {
    const inPrefix = !prefixBytes || bytesStartsWith(nodePrefix, prefixBytes);
    const inStart = !startBytes || compareArtBytes(nodePrefix, startBytes) >= 0;
    const endCmp = endBytes ? compareArtBytes(nodePrefix, endBytes) : -1;
    const inEnd = !endBytes || (inclusiveEnd ? endCmp <= 0 : endCmp < 0);
    if (inPrefix && inStart && inEnd) {
      const res = resolveVersionedValue(node.endVersions, node.deltas, nodePrefix, readVersion);
      if (res.found) {
        out.push({
          key: decodeArtKey(nodePrefix),
          value: res.value,
          epoch: res.epoch,
          meta: res.meta,
        });
      }
    }
  }

  for (let i = 0; i < node.entries.length && out.length < limit; i++) {
    const [b, child] = node.entries[i];
    const childPath = new Uint8Array(nodePrefix.length + 1);
    childPath.set(nodePrefix, 0);
    childPath[nodePrefix.length] = b;

    if (prefixBytes && childPath.length <= prefixBytes.length) {
      let mismatch = false;
      for (let j = 0; j < childPath.length; j++) {
        if (childPath[j] !== prefixBytes[j]) {
          mismatch = true;
          break;
        }
      }
      if (mismatch) continue;
    }
    if (startBytes && childPath.length <= startBytes.length) {
      let lt = false;
      let gt = false;
      for (let j = 0; j < childPath.length; j++) {
        if (childPath[j] < startBytes[j]) {
          lt = true;
          break;
        }
        if (childPath[j] > startBytes[j]) {
          gt = true;
          break;
        }
      }
      if (lt) continue;
    }
    if (endBytes) {
      const cmp = compareArtBytes(childPath, endBytes.slice(0, childPath.length));
      if (cmp > 0) break;
    }

    collectRangeFromNode(child, childPath, startBytes, endBytes, inclusiveEnd, prefixBytes, readVersion, limit, out);
  }
}

function consolidateSubtree(node, minActiveEpoch, metrics) {
  if (!node) return null;
  if (node.kind === PERM_ART_NODE_TYPES.LEAF) {
    if (node.deltas.length === 0) return node;
    const nextVersions = compactVersionsArray(node.versions, node.deltas, minActiveEpoch);
    if (metrics) metrics.consolidations += 1;
    return makeLeafNode({
      keyBytes: node.keyBytes,
      key: node.key,
      versions: nextVersions,
      deltas: [],
    });
  }

  let changed = node.deltas.length > 0;
  const nextEndVersions = node.hasEndValue
    ? compactVersionsArray(node.endVersions, node.deltas, minActiveEpoch)
    : [];
  if (node.deltas.length > 0 && metrics) metrics.consolidations += 1;

  const nextEntries = node.entries.map(([b, child]) => {
    const nc = consolidateSubtree(child, minActiveEpoch, metrics);
    if (nc !== child) changed = true;
    return [b, nc];
  });

  if (!changed) return node;
  return makeInternalNode({
    prefix: node.prefix,
    entries: nextEntries,
    hasEndValue: node.hasEndValue,
    endVersions: nextEndVersions,
    deltas: [],
  });
}

function inspectTreeStats(node, readVersion) {
  const counts = {
    nodes: 0,
    leaf: 0,
    node4: 0,
    node16: 0,
    node48: 0,
    node256: 0,
    keysVisible: 0,
    bufferedDeltas: 0,
    retainedVersions: 0,
  };
  const visit = (n) => {
    if (!n) return;
    counts.nodes += 1;
    counts.bufferedDeltas += Array.isArray(n.deltas) ? n.deltas.length : 0;
    if (n.kind === PERM_ART_NODE_TYPES.LEAF) {
      counts.leaf += 1;
      counts.retainedVersions += n.versions.length;
      if (resolveVersionedValue(n.versions, n.deltas, n.keyBytes, readVersion).found) {
        counts.keysVisible += 1;
      }
      return;
    }
    if (n.kind === PERM_ART_NODE_TYPES.NODE4) counts.node4 += 1;
    else if (n.kind === PERM_ART_NODE_TYPES.NODE16) counts.node16 += 1;
    else if (n.kind === PERM_ART_NODE_TYPES.NODE48) counts.node48 += 1;
    else if (n.kind === PERM_ART_NODE_TYPES.NODE256) counts.node256 += 1;
    if (n.hasEndValue) {
      counts.retainedVersions += n.endVersions.length;
      if (resolveVersionedValue(n.endVersions, n.deltas, null, readVersion).found) {
        counts.keysVisible += 1;
      }
    }
    for (const [, child] of n.entries) visit(child);
  };
  visit(node);
  return counts;
}

export class PermArtTree {
  constructor({ deltaCap = PERM_ART_DEFAULT_DELTA_CAP, maxHistoryEpochs = PERM_ART_MAX_HISTORY_EPOCHS } = {}) {
    this.deltaCap = Math.max(2, Math.min(64, Number(deltaCap) || PERM_ART_DEFAULT_DELTA_CAP));
    this.maxHistoryEpochs = Math.max(8, Math.min(512, Number(maxHistoryEpochs) || PERM_ART_MAX_HISTORY_EPOCHS));
    this.epoch = 0;
    this.seq = 0;
    this.rootsByEpoch = new Map([[0, null]]);
    this.activeSnapshots = new Map(); // epoch -> refCount
    this.metrics = {
      pathCopies: 0,
      consolidations: 0,
      batchesCommitted: 0,
      reclaimedEpochs: 0,
    };
  }

  get currentRoot() {
    return this.rootsByEpoch.get(this.epoch) ?? null;
  }

  getMinActiveEpoch() {
    let min = Infinity;
    for (const [ep, count] of this.activeSnapshots.entries()) {
      if (count > 0 && ep < min) min = ep;
    }
    return min;
  }

  beginSnapshot(requestedVersion = null) {
    let version = requestedVersion === null || requestedVersion === undefined
      ? this.epoch
      : Math.max(0, Math.min(this.epoch, Math.floor(Number(requestedVersion) || 0)));
    if (!this.rootsByEpoch.has(version)) {
      // Find closest <= version still retained
      let best = 0;
      for (const ep of this.rootsByEpoch.keys()) {
        if (ep <= version && ep > best) best = ep;
      }
      version = best;
    }
    const root = this.rootsByEpoch.get(version) ?? null;
    this.activeSnapshots.set(version, (this.activeSnapshots.get(version) || 0) + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const cur = (this.activeSnapshots.get(version) || 0) - 1;
      if (cur <= 0) this.activeSnapshots.delete(version);
      else this.activeSnapshots.set(version, cur);
    };
    return { version, root, release };
  }

  _resolveReadState({ snapshot = null, version = null } = {}) {
    if (snapshot && typeof snapshot === "object" && "root" in snapshot && "version" in snapshot) {
      return { root: snapshot.root, readVersion: Number(snapshot.version) };
    }
    const v = version === null || version === undefined
      ? this.epoch
      : Math.max(0, Math.floor(Number(version) || 0));
    if (this.rootsByEpoch.has(v)) {
      return { root: this.rootsByEpoch.get(v), readVersion: v };
    }
    let bestEpoch = 0;
    for (const ep of this.rootsByEpoch.keys()) {
      if (ep <= v && ep > bestEpoch) bestEpoch = ep;
    }
    return { root: this.rootsByEpoch.get(bestEpoch) ?? null, readVersion: v };
  }

  applyBatch(mutations = []) {
    const list = Array.isArray(mutations) ? mutations : [];
    if (!list.length) return { epoch: this.epoch, applied: 0 };

    const nextEpoch = this.epoch + 1;
    let nextRoot = this.currentRoot;
    const minActiveEpoch = this.getMinActiveEpoch();
    let applied = 0;

    for (const raw of list) {
      if (!raw || raw.key === undefined || raw.key === null) continue;
      const key = String(raw.key);
      if (!key) continue;
      this.seq += 1;
      const keyBytes = encodeArtKey(key);
      const op = raw.op === "delete" ? "delete" : "upsert";
      const delta = makeDeltaEntry({
        seq: this.seq,
        epoch: nextEpoch,
        op,
        key,
        keyBytes,
        value: raw.value,
        meta: raw.meta,
      });
      nextRoot = insertPathCopied(nextRoot, 0, keyBytes, delta, {
        deltaCap: this.deltaCap,
        minActiveEpoch,
        metrics: this.metrics,
      });
      applied += 1;
    }

    if (applied === 0) return { epoch: this.epoch, applied: 0 };

    this.epoch = nextEpoch;
    this.rootsByEpoch.set(nextEpoch, nextRoot);
    this.metrics.batchesCommitted += 1;
    this._pruneOldRoots();
    return { epoch: nextEpoch, applied };
  }

  set(key, value, meta = null) {
    return this.applyBatch([{ op: "upsert", key, value, meta }]);
  }

  delete(key, meta = null) {
    return this.applyBatch([{ op: "delete", key, meta }]);
  }

  get(key, opts = {}) {
    const { root, readVersion } = this._resolveReadState(opts);
    if (!root) return undefined;
    const keyBytes = encodeArtKey(String(key ?? ""));
    const res = getFromNode(root, 0, keyBytes, readVersion);
    return res.found ? res.value : undefined;
  }

  getEntry(key, opts = {}) {
    const { root, readVersion } = this._resolveReadState(opts);
    if (!root) return null;
    const keyBytes = encodeArtKey(String(key ?? ""));
    const res = getFromNode(root, 0, keyBytes, readVersion);
    if (!res.found) return null;
    return { key: String(key), value: res.value, epoch: res.epoch, meta: res.meta };
  }

  has(key, opts = {}) {
    return this.getEntry(key, opts) !== null;
  }

  rangeScan({
    startKey = "",
    endKey = "",
    prefix = "",
    inclusiveEnd = false,
    limit = 500,
    snapshot = null,
    version = null,
  } = {}) {
    const { root, readVersion } = this._resolveReadState({ snapshot, version });
    if (!root) return [];
    const startBytes = startKey ? encodeArtKey(startKey) : null;
    const endBytes = endKey ? encodeArtKey(endKey) : null;
    const prefixBytes = prefix ? encodeArtKey(prefix) : null;
    const maxItems = Math.max(1, Math.min(50_000, Number(limit) || 500));
    const out = [];
    collectRangeFromNode(
      root,
      new Uint8Array(0),
      startBytes,
      endBytes,
      Boolean(inclusiveEnd),
      prefixBytes,
      readVersion,
      maxItems,
      out
    );
    return out;
  }

  consolidate({ pruneOldEpochs = true } = {}) {
    const cur = this.currentRoot;
    const minActive = this.getMinActiveEpoch();
    const consolidatedRoot = consolidateSubtree(cur, minActive, this.metrics);
    this.rootsByEpoch.set(this.epoch, consolidatedRoot);
    let reclaimed = 0;
    if (pruneOldEpochs) {
      reclaimed = this._pruneOldRoots(true);
    }
    return {
      epoch: this.epoch,
      reclaimedEpochs: reclaimed,
      prunedEpochs: reclaimed,
      ...this.getStats(),
    };
  }

  _pruneOldRoots(aggressive = false) {
    const activeFloor = this.getMinActiveEpoch();
    const keepBudget = aggressive ? 2 : this.maxHistoryEpochs;
    const epochs = Array.from(this.rootsByEpoch.keys()).sort((a, b) => a - b);
    let reclaimed = 0;
    while (epochs.length > keepBudget) {
      const oldest = epochs[0];
      if (oldest >= this.epoch || oldest >= activeFloor) break;
      this.rootsByEpoch.delete(oldest);
      epochs.shift();
      reclaimed += 1;
      this.metrics.reclaimedEpochs += 1;
    }
    return reclaimed;
  }

  getStats({ snapshot = null, version = null } = {}) {
    const { root, readVersion } = this._resolveReadState({ snapshot, version });
    const treeCounts = inspectTreeStats(root, readVersion);
    return {
      epoch: this.epoch,
      readVersion,
      seq: this.seq,
      retainedEpochs: this.rootsByEpoch.size,
      activeSnapshots: Array.from(this.activeSnapshots.values()).reduce((s, v) => s + v, 0),
      deltaCap: this.deltaCap,
      keyCount: treeCounts.keysVisible,
      nodeCount: treeCounts.nodes,
      internalNodes: treeCounts.node4 + treeCounts.node16 + treeCounts.node48 + treeCounts.node256,
      bufferedDeltas: treeCounts.bufferedDeltas,
      retainedVersions: treeCounts.retainedVersions,
      nodeTypes: {
        leaf: treeCounts.leaf,
        node4: treeCounts.node4,
        node16: treeCounts.node16,
        node48: treeCounts.node48,
        node256: treeCounts.node256,
      },
      pathCopies: this.metrics.pathCopies,
      consolidations: this.metrics.consolidations,
      batchesCommitted: this.metrics.batchesCommitted,
      reclaimedEpochs: this.metrics.reclaimedEpochs,
    };
  }
}

const REGISTRY_NS_SEP = "\u0000";

function normalizeShardKey(idxPath = "") {
  return String(idxPath || "").trim().replace(/^\/+/, "") || "live://overlay";
}

function makeRegistryCompositeKey(namespace, itemKey) {
  return `${normalizeShardKey(namespace)}${REGISTRY_NS_SEP}${String(itemKey || "")}`;
}

function extractItemStableKey(item = {}) {
  if (!item || typeof item !== "object") return "";
  return String(item.doc_id || item.chunkId || item.id || item.url || item.key_path || "").trim();
}

/**
 * Overlay delta registry bridging static immutable KB shards (.bin/.json)
 * and continuous live mutations (incremental doc inserts, updates, deletes, vectors)
 * via ConTree + PermART MVCC snapshots.
 */
export function createPermArtShardRegistry({
  deltaCap = PERM_ART_DEFAULT_DELTA_CAP,
  maxHistoryEpochs = PERM_ART_MAX_HISTORY_EPOCHS,
  maxRecentLog = 80,
} = {}) {
  const tree = new PermArtTree({ deltaCap, maxHistoryEpochs });
  const recentDeltaLog = [];
  const shardMetaByPath = new Map();

  const applyShardDelta = ({
    idxPath = "live://overlay",
    upserts = [],
    deletes = [],
    reason = "incremental_update",
    nowMs = Date.now(),
  } = {}) => {
    const cleanNs = normalizeShardKey(idxPath);
    const mutations = [];
    let upsertCount = 0;
    let deleteCount = 0;

    for (const raw of Array.isArray(upserts) ? upserts : []) {
      const item = raw?.item && typeof raw.item === "object" ? raw.item : raw;
      const itemKey = String(raw?.key || extractItemStableKey(item)).trim();
      if (!itemKey || !item || typeof item !== "object") continue;
      const vec = raw?.vec || item?._liveVec || null;
      const payload = {
        op: "upsert",
        itemKey,
        item: { ...item },
        vec: vec ? Array.from(vec) : null,
        updatedAtMs: Number(raw?.updatedAtMs || nowMs) || nowMs,
      };
      mutations.push({
        op: "upsert",
        key: makeRegistryCompositeKey(cleanNs, itemKey),
        value: payload,
        meta: { ns: cleanNs, itemKey, updatedAtMs: payload.updatedAtMs },
      });
      upsertCount += 1;
    }

    for (const rawDel of Array.isArray(deletes) ? deletes : []) {
      const itemKey = typeof rawDel === "string"
        ? rawDel.trim()
        : String(rawDel?.key || extractItemStableKey(rawDel) || "").trim();
      if (!itemKey) continue;
      mutations.push({
        op: "delete",
        key: makeRegistryCompositeKey(cleanNs, itemKey),
        meta: { ns: cleanNs, itemKey, updatedAtMs: nowMs },
      });
      deleteCount += 1;
    }

    if (!mutations.length) {
      return { ok: true, epoch: tree.epoch, idxPath: cleanNs, appliedUpserts: 0, appliedDeletes: 0 };
    }

    const res = tree.applyBatch(mutations);
    // Keep per-namespace last-touch version & active tombstone tracker (per epoch) for O(1) fast path
    if (!shardMetaByPath.has(cleanNs)) {
      shardMetaByPath.set(cleanNs, { firstEpoch: res.epoch, lastEpoch: res.epoch, touchedKeys: new Set() });
    }
    const nsInfo = shardMetaByPath.get(cleanNs);
    nsInfo.lastEpoch = res.epoch;
    for (const m of mutations) nsInfo.touchedKeys.add(m.key);

    recentDeltaLog.unshift({
      epoch: res.epoch,
      idxPath: cleanNs,
      appliedUpserts: upsertCount,
      appliedDeletes: deleteCount,
      reason: String(reason || "incremental_update").slice(0, 80),
      tsMs: nowMs,
    });
    if (recentDeltaLog.length > maxRecentLog) recentDeltaLog.length = maxRecentLog;

    return {
      ok: true,
      epoch: res.epoch,
      idxPath: cleanNs,
      appliedUpserts: upsertCount,
      appliedDeletes: deleteCount,
    };
  };

  const beginSnapshot = (requestedVersion = null) => tree.beginSnapshot(requestedVersion);

  const hasNamespaceActivityAt = (idxPath, readVersion) => {
    const cleanNs = normalizeShardKey(idxPath);
    const meta = shardMetaByPath.get(cleanNs);
    if (!meta) return false;
    return meta.firstEpoch <= readVersion;
  };

  const materializeShardSnapshot = (idxPath, baseShard, snapshot = null) => {
    const snap = snapshot && "root" in snapshot ? snapshot : beginSnapshot();
    const shouldRelease = !(snapshot && "root" in snapshot);
    try {
      const cleanNs = normalizeShardKey(idxPath);
      if (!hasNamespaceActivityAt(cleanNs, snap.version)) {
        return baseShard;
      }

      const meta = shardMetaByPath.get(cleanNs);
      const nsPrefix = `${cleanNs}${REGISTRY_NS_SEP}`;
      const visibleEntries = tree.rangeScan({ prefix: nsPrefix, snapshot: snap, limit: 20_000 });
      const visibleByKey = new Map();
      for (const e of visibleEntries) {
        const ik = e.value?.itemKey || e.key.slice(nsPrefix.length);
        visibleByKey.set(ik, e.value);
      }

      const tombstones = new Set();
      for (const fullKey of meta?.touchedKeys || []) {
        const ik = fullKey.slice(nsPrefix.length);
        if (!visibleByKey.has(ik)) {
          // Verify whether fullKey was deleted vs never created yet at snap.version
          const entry = tree.getEntry(fullKey, { snapshot: snap });
          if (!entry) {
            // Check if a tombstone exists <= snap.version via any delta / version history
            // If it's in touchedKeys and has a tombstone at or before snap.version, suppress base item
            const futureEntry = tree.getEntry(fullKey);
            if (!futureEntry) tombstones.add(ik);
            else {
              // Key has versions; only mark deleted if a delete delta occurred <= snap.version
              // Check by comparing whether first upsert happened after snap.version or deleted by snap.version:
              // Resolve exact version timeline cleanly via internal node lookup
              const res = getFromNode(snap.root, 0, encodeArtKey(fullKey), snap.version);
              if (res.epoch >= 0 && !res.found) tombstones.add(ik);
            }
          }
        }
      }

      if (visibleByKey.size === 0 && tombstones.size === 0) {
        return baseShard;
      }

      const baseItems = Array.isArray(baseShard?.items) ? baseShard.items : [];
      const mergedItems = [];
      const appliedKeys = new Set();
      const liveVecsByDocKey = new Map();
      let replacedCount = 0;
      let deletedCount = 0;
      let appendedCount = 0;

      for (const baseItem of baseItems) {
        const ik = extractItemStableKey(baseItem);
        const altUrl = baseItem?.url ? String(baseItem.url).trim() : "";
        if ((ik && tombstones.has(ik)) || (altUrl && tombstones.has(altUrl))) {
          deletedCount += 1;
          continue;
        }
        const override = (ik && visibleByKey.get(ik)) || (altUrl && visibleByKey.get(altUrl)) || null;
        if (override && override.item) {
          const matchedKey = visibleByKey.has(ik) ? ik : altUrl;
          appliedKeys.add(matchedKey);
          const mergedItem = {
            ...baseItem,
            ...override.item,
            _mvccEpoch: snap.version,
          };
          mergedItems.push(mergedItem);
          if (Array.isArray(override.vec) && override.vec.length) {
            liveVecsByDocKey.set(matchedKey, new Float32Array(override.vec));
          }
          replacedCount += 1;
        } else {
          mergedItems.push(baseItem);
        }
      }

      for (const [ik, payload] of visibleByKey.entries()) {
        if (appliedKeys.has(ik) || !payload?.item) continue;
        const newItem = {
          ...payload.item,
          _mvccEpoch: snap.version,
        };
        mergedItems.push(newItem);
        if (Array.isArray(payload.vec) && payload.vec.length) {
          liveVecsByDocKey.set(ik, new Float32Array(payload.vec));
        }
        appendedCount += 1;
      }

      return {
        ...(baseShard && typeof baseShard === "object" ? baseShard : { idx_path: cleanNs }),
        _flix: null,
        items: mergedItems,
        _mvcc: {
          version: snap.version,
          epoch: snap.version,
          replacedCount,
          deletedCount,
          appendedCount,
        },
        _liveVecsByDocKey: liveVecsByDocKey.size > 0 ? liveVecsByDocKey : null,
      };
    } finally {
      if (shouldRelease) snap.release();
    }
  };

  const getOverlayItems = (idxPath = "live://overlay", snapshot = null, limit = 1000) => {
    const cleanNs = normalizeShardKey(idxPath);
    const nsPrefix = `${cleanNs}${REGISTRY_NS_SEP}`;
    const entries = tree.rangeScan({ prefix: nsPrefix, snapshot, limit });
    return entries
      .map((e) => (e.value?.item ? { ...e.value.item, _mvccEpoch: e.epoch, _liveVec: e.value.vec || null } : null))
      .filter(Boolean);
  };

  const consolidate = (opts = {}) => tree.consolidate(opts);

  const getStats = (opts = {}) => ({
    ...tree.getStats(opts),
    trackedNamespaces: shardMetaByPath.size,
    recentDeltasCount: recentDeltaLog.length,
  });

  const getRecentDeltas = (limit = 20) => recentDeltaLog.slice(0, Math.max(1, Math.min(80, Number(limit) || 20)));

  return {
    tree,
    applyShardDelta,
    beginSnapshot,
    materializeShardSnapshot,
    getOverlayItems,
    consolidate,
    getStats,
    getRecentDeltas,
  };
}
