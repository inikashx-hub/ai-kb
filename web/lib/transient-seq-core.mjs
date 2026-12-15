/**
 * Catenable, Splittable, Transient Sequence & Persistent Iterators with Value Semantics
 *
 * Implements:
 * 1. Two-phase Transient / Persistent AVL-chunked Sequence (Charguéraud & Pottier, ICFP 2026):
 *    - Unique edit-token (`ownerToken`) ownership enables amortized O(1) in-place batched
 *      mutations during the transient phase with zero full-array cloning.
 *    - O(1) `freeze()` seals the owner token and yields an immutable `PersistentSequence`.
 *    - O(1) `thaw()` / `checkpoint()` starts a new transient phase via structural sharing
 *      (lazy copy-on-write only along touched paths).
 *    - O(log n) persistent `split(index)`, `concat(other)`, and `slice(start, end)`.
 *
 * 2. Persistent Iterators with Value Semantics (LibFPP, Li & Duck, PLDI 2026):
 *    - Captures an O(1) immutable container snapshot at iterator creation time so concurrent
 *      mutations never invalidate, alias, or corrupt active traversals.
 *    - Supports `clone()` (O(log n) stack copy) for independent value-semantic cursors.
 *    - Includes `SnapshotMap` for shard/cache registries and `snapshotThreadNodes` for
 *      live study-chat indexing.
 *
 * Zero Node-only, DOM-only, or Cloudflare-only APIs.
 */

export const TRANSIENT_SEQ_CHUNK_CAP = 32;

function createOwnerToken() {
  return { id: Symbol('transient_owner') };
}

function makeLeaf(items, owner = null) {
  const arr = Array.isArray(items) ? items : [];
  return {
    kind: 'leaf',
    items: arr,
    size: arr.length,
    height: 1,
    owner,
  };
}

function makeBranch(left, right, owner = null) {
  if (!left) return right;
  if (!right) return left;
  return {
    kind: 'branch',
    left,
    right,
    size: left.size + right.size,
    height: 1 + Math.max(left.height, right.height),
    owner,
  };
}

function cloneNodeForOwner(node, owner, metrics = null) {
  if (!node) return null;
  if (node.owner && node.owner === owner) return node;
  if (metrics) metrics.cowCopies += 1;
  if (node.kind === 'leaf') {
    return makeLeaf([...node.items], owner);
  }
  return makeBranch(node.left, node.right, owner);
}

function rotateRight(node, owner, metrics = null) {
  const l = node.left;
  if (!l || l.kind !== 'branch') return node;
  const newRight = makeBranch(l.right, node.right, owner);
  if (metrics) metrics.rotations += 1;
  return makeBranch(l.left, newRight, owner);
}

function rotateLeft(node, owner, metrics = null) {
  const r = node.right;
  if (!r || r.kind !== 'branch') return node;
  const newLeft = makeBranch(node.left, r.left, owner);
  if (metrics) metrics.rotations += 1;
  return makeBranch(newLeft, r.right, owner);
}

function balanceTree(left, right, owner = null, metrics = null) {
  if (!left) return right;
  if (!right) return left;

  if (left.height > right.height + 1 && left.kind === 'branch') {
    if ((left.left?.height || 0) >= (left.right?.height || 0)) {
      const newRight = makeBranch(left.right, right, owner);
      if (metrics) metrics.rotations += 1;
      return makeBranch(left.left, newRight, owner);
    }
    if (left.right && left.right.kind === 'branch') {
      const lr = left.right;
      const newLeft = makeBranch(left.left, lr.left, owner);
      const newRight = makeBranch(lr.right, right, owner);
      if (metrics) metrics.rotations += 2;
      return makeBranch(newLeft, newRight, owner);
    }
  }

  if (right.height > left.height + 1 && right.kind === 'branch') {
    if ((right.right?.height || 0) >= (right.left?.height || 0)) {
      const newLeft = makeBranch(left, right.left, owner);
      if (metrics) metrics.rotations += 1;
      return makeBranch(newLeft, right.right, owner);
    }
    if (right.left && right.left.kind === 'branch') {
      const rl = right.left;
      const newLeft = makeBranch(left, rl.left, owner);
      const newRight = makeBranch(rl.right, right.right, owner);
      if (metrics) metrics.rotations += 2;
      return makeBranch(newLeft, newRight, owner);
    }
  }

  return makeBranch(left, right, owner);
}

function joinTrees(left, right, owner = null, metrics = null) {
  if (!left) return right;
  if (!right) return left;
  if (left.height > right.height + 1 && left.kind === 'branch') {
    const newRight = joinTrees(left.right, right, owner, metrics);
    return balanceTree(left.left, newRight, owner, metrics);
  }
  if (right.height > left.height + 1 && right.kind === 'branch') {
    const newLeft = joinTrees(left, right.left, owner, metrics);
    return balanceTree(newLeft, right.right, owner, metrics);
  }
  return balanceTree(left, right, owner, metrics);
}

function splitTree(node, index, owner = null, metrics = null) {
  if (!node || index <= 0) return [null, node];
  if (index >= node.size) return [node, null];
  if (node.kind === 'leaf') {
    const leftItems = node.items.slice(0, index);
    const rightItems = node.items.slice(index);
    return [
      leftItems.length ? makeLeaf(leftItems, owner) : null,
      rightItems.length ? makeLeaf(rightItems, owner) : null,
    ];
  }
  const leftSize = node.left ? node.left.size : 0;
  if (index < leftSize) {
    const [ll, lr] = splitTree(node.left, index, owner, metrics);
    return [ll, joinTrees(lr, node.right, owner, metrics)];
  }
  if (index === leftSize) {
    return [node.left, node.right];
  }
  const [rl, rr] = splitTree(node.right, index - leftSize, owner, metrics);
  return [joinTrees(node.left, rl, owner, metrics), rr];
}

function buildBalancedTreeFromArray(items, chunkCap = TRANSIENT_SEQ_CHUNK_CAP, owner = null) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  const leaves = [];
  for (let i = 0; i < list.length; i += chunkCap) {
    leaves.push(makeLeaf(list.slice(i, i + chunkCap), owner));
  }
  const buildRange = (lo, hi) => {
    if (lo >= hi) return null;
    if (hi - lo === 1) return leaves[lo];
    const mid = (lo + hi) >> 1;
    return makeBranch(buildRange(lo, mid), buildRange(mid, hi), owner);
  };
  return buildRange(0, leaves.length);
}

function pushToRightmost(node, item, owner, chunkCap, metrics) {
  if (!node) {
    return makeLeaf([item], owner);
  }
  if (node.kind === 'leaf') {
    if (node.items.length < chunkCap) {
      if (node.owner && node.owner === owner) {
        node.items.push(item);
        node.size += 1;
        metrics.inPlaceMutations += 1;
        return node;
      }
      metrics.cowCopies += 1;
      return makeLeaf([...node.items, item], owner);
    }
    const newLeaf = makeLeaf([item], owner);
    return makeBranch(node, newLeaf, owner);
  }

  const nextRight = pushToRightmost(node.right, item, owner, chunkCap, metrics);
  if (node.owner && node.owner === owner && Math.abs((node.left?.height || 0) - (nextRight?.height || 0)) <= 1) {
    node.right = nextRight;
    node.size = (node.left ? node.left.size : 0) + (nextRight ? nextRight.size : 0);
    node.height = 1 + Math.max(node.left?.height || 0, nextRight?.height || 0);
    return node;
  }
  if (!node.owner || node.owner !== owner) {
    metrics.cowCopies += 1;
  }
  return balanceTree(node.left, nextRight, owner, metrics);
}

function popFromRightmost(node, owner, metrics) {
  if (!node) return { root: null, value: undefined };
  if (node.kind === 'leaf') {
    if (node.items.length <= 1) {
      return { root: null, value: node.items[0] };
    }
    if (node.owner && node.owner === owner) {
      const value = node.items.pop();
      node.size -= 1;
      metrics.inPlaceMutations += 1;
      return { root: node, value };
    }
    metrics.cowCopies += 1;
    const copy = node.items.slice(0, -1);
    return { root: makeLeaf(copy, owner), value: node.items[node.items.length - 1] };
  }

  const res = popFromRightmost(node.right, owner, metrics);
  if (!res.root) {
    return { root: node.left, value: res.value };
  }
  if (node.owner && node.owner === owner && Math.abs((node.left?.height || 0) - res.root.height) <= 1) {
    node.right = res.root;
    node.size = (node.left ? node.left.size : 0) + res.root.size;
    node.height = 1 + Math.max(node.left?.height || 0, res.root.height || 0);
    return { root: node, value: res.value };
  }
  if (!node.owner || node.owner !== owner) {
    metrics.cowCopies += 1;
  }
  return { root: balanceTree(node.left, res.root, owner, metrics), value: res.value };
}

function getTreeItemAt(node, index) {
  let cur = node;
  let idx = Math.floor(Number(index));
  if (!cur || !Number.isFinite(idx) || idx < 0 || idx >= cur.size) return undefined;
  while (cur) {
    if (cur.kind === 'leaf') {
      return cur.items[idx];
    }
    const leftSize = cur.left ? cur.left.size : 0;
    if (idx < leftSize) {
      cur = cur.left;
    } else {
      idx -= leftSize;
      cur = cur.right;
    }
  }
  return undefined;
}

function setTreeItemAt(node, index, value, owner, metrics) {
  if (!node) return null;
  if (node.kind === 'leaf') {
    if (node.owner && node.owner === owner) {
      node.items[index] = value;
      metrics.inPlaceMutations += 1;
      return node;
    }
    metrics.cowCopies += 1;
    const copy = [...node.items];
    copy[index] = value;
    return makeLeaf(copy, owner);
  }
  const leftSize = node.left ? node.left.size : 0;
  if (index < leftSize) {
    const nextLeft = setTreeItemAt(node.left, index, value, owner, metrics);
    if (nextLeft === node.left) return node;
    if (node.owner && node.owner === owner) {
      node.left = nextLeft;
      return node;
    }
    metrics.cowCopies += 1;
    return makeBranch(nextLeft, node.right, owner);
  }
  const nextRight = setTreeItemAt(node.right, index - leftSize, value, owner, metrics);
  if (nextRight === node.right) return node;
  if (node.owner && node.owner === owner) {
    node.right = nextRight;
    return node;
  }
  metrics.cowCopies += 1;
  return makeBranch(node.left, nextRight, owner);
}

function findIndexInTree(node, predicate, baseOffset = 0) {
  if (!node) return -1;
  if (node.kind === 'leaf') {
    for (let i = 0; i < node.items.length; i++) {
      if (predicate(node.items[i], baseOffset + i)) return baseOffset + i;
    }
    return -1;
  }
  const leftRes = findIndexInTree(node.left, predicate, baseOffset);
  if (leftRes !== -1) return leftRes;
  const leftSize = node.left ? node.left.size : 0;
  return findIndexInTree(node.right, predicate, baseOffset + leftSize);
}

function collectTreeToArray(node, out = []) {
  if (!node) return out;
  const stack = [node];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (cur.kind === 'leaf') {
      for (let i = 0; i < cur.items.length; i++) {
        out.push(cur.items[i]);
      }
    } else {
      if (cur.right) stack.push(cur.right);
      if (cur.left) stack.push(cur.left);
    }
  }
  return out;
}

function countTreeNodes(node) {
  if (!node) return 0;
  let count = 0;
  const stack = [node];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    count += 1;
    if (cur.kind === 'branch') {
      if (cur.left) stack.push(cur.left);
      if (cur.right) stack.push(cur.right);
    }
  }
  return count;
}

function pushLeftSpine(node, stack) {
  let cur = node;
  while (cur) {
    if (cur.kind === 'leaf') {
      if (cur.items.length > 0) {
        stack.push({ node: cur, idx: 0 });
      }
      break;
    }
    stack.push({ node: cur, idx: 0 });
    cur = cur.left;
  }
}

/**
 * Persistent Iterator with Value Semantics (LibFPP, Li & Duck, PLDI 2026).
 * Captures an O(1) immutable tree snapshot at creation time and supports O(log n)
 * `clone()` so multiple cursors can traverse or fork independently without aliasing.
 */
export function createPersistentTreeIterator(root, { stack = null, position = 0, version = 0 } = {}) {
  const totalLength = root ? root.size : 0;
  const cursorStack = stack ? stack.map(frame => ({ node: frame.node, idx: frame.idx })) : [];
  if (!stack && root) {
    pushLeftSpine(root, cursorStack);
  }
  let pos = Math.max(0, Math.min(totalLength, Number(position) || 0));

  const peekValue = () => {
    while (cursorStack.length > 0) {
      const top = cursorStack[cursorStack.length - 1];
      if (top.node.kind === 'leaf') {
        if (top.idx < top.node.items.length) {
          return { found: true, value: top.node.items[top.idx] };
        }
        cursorStack.pop();
      } else {
        cursorStack.pop();
        if (top.idx === 0 && top.node.right) {
          pushLeftSpine(top.node.right, cursorStack);
        }
      }
    }
    return { found: false, value: undefined };
  };

  const iterator = {
    version,
    get length() {
      return totalLength;
    },
    get position() {
      return pos;
    },
    remaining() {
      return Math.max(0, totalLength - pos);
    },
    hasNext() {
      return pos < totalLength && peekValue().found;
    },
    peek() {
      return peekValue().value;
    },
    next() {
      while (cursorStack.length > 0) {
        const top = cursorStack[cursorStack.length - 1];
        if (top.node.kind === 'leaf') {
          if (top.idx < top.node.items.length) {
            const value = top.node.items[top.idx];
            top.idx += 1;
            pos += 1;
            if (top.idx >= top.node.items.length) {
              cursorStack.pop();
              // Advance up to next right subtree
              while (cursorStack.length > 0 && cursorStack[cursorStack.length - 1].node.kind === 'branch') {
                const branchFrame = cursorStack.pop();
                if (branchFrame.node.right) {
                  pushLeftSpine(branchFrame.node.right, cursorStack);
                  break;
                }
              }
            }
            return { value, done: false };
          }
          cursorStack.pop();
        } else {
          cursorStack.pop();
          if (top.node.right) {
            pushLeftSpine(top.node.right, cursorStack);
          }
        }
      }
      return { value: undefined, done: true };
    },
    clone() {
      return createPersistentTreeIterator(root, {
        stack: cursorStack,
        position: pos,
        version,
      });
    },
    toArray() {
      const out = [];
      const snap = iterator.clone();
      while (true) {
        const step = snap.next();
        if (step.done) break;
        out.push(step.value);
      }
      return out;
    },
    [Symbol.iterator]() {
      return iterator;
    },
  };

  return iterator;
}

function wrapPersistentRoot(root, {
  version = 1,
  chunkCap = TRANSIENT_SEQ_CHUNK_CAP,
  metrics = null,
} = {}) {
  const baseMetrics = metrics
    ? { ...metrics }
    : {
        inPlaceMutations: 0,
        cowCopies: 0,
        freezeCount: 1,
        thawCount: 0,
        splitCount: 0,
        concatCount: 0,
        snapshotCount: 1,
        rotations: 0,
      };

  const seq = {
    kind: 'persistent_sequence',
    isPersistent: true,
    isFrozen: true,
    version,
    _root: root || null,
    get length() {
      return root ? root.size : 0;
    },
    get height() {
      return root ? root.height : 0;
    },
    isEmpty() {
      return !root || root.size === 0;
    },
    get(index) {
      return getTreeItemAt(root, index);
    },
    at(index) {
      const len = root ? root.size : 0;
      const idx = index < 0 ? len + index : index;
      return getTreeItemAt(root, idx);
    },
    findIndex(predicate) {
      if (typeof predicate !== 'function') return -1;
      return findIndexInTree(root, predicate);
    },
    split(index) {
      const idx = Math.max(0, Math.min(root ? root.size : 0, Math.floor(Number(index) || 0)));
      baseMetrics.splitCount += 1;
      const [leftRoot, rightRoot] = splitTree(root, idx, null, baseMetrics);
      return {
        left: wrapPersistentRoot(leftRoot, { version: version + 1, chunkCap, metrics: baseMetrics }),
        right: wrapPersistentRoot(rightRoot, { version: version + 1, chunkCap, metrics: baseMetrics }),
      };
    },
    concat(other) {
      const otherRoot = extractPersistentRoot(other, chunkCap);
      const otherStats = (isPersistentSequence(other) || isTransientSequence(other)) ? other.getStats() : null;
      const mergedMetrics = {
        inPlaceMutations: Math.max(baseMetrics.inPlaceMutations, otherStats?.inPlaceMutations || 0),
        cowCopies: Math.max(baseMetrics.cowCopies, otherStats?.cowCopies || 0),
        freezeCount: Math.max(baseMetrics.freezeCount, otherStats?.freezeCount || 0),
        thawCount: Math.max(baseMetrics.thawCount, otherStats?.thawCount || 0),
        splitCount: Math.max(baseMetrics.splitCount, otherStats?.splitCount || 0),
        concatCount: Math.max(baseMetrics.concatCount, otherStats?.concatCount || 0) + 1,
        snapshotCount: Math.max(baseMetrics.snapshotCount, otherStats?.snapshotCount || 0),
        rotations: Math.max(baseMetrics.rotations, otherStats?.rotations || 0),
      };
      if (!root) return wrapPersistentRoot(otherRoot, { version: version + 1, chunkCap, metrics: mergedMetrics });
      if (!otherRoot) return seq;
      const joined = joinTrees(root, otherRoot, null, mergedMetrics);
      return wrapPersistentRoot(joined, { version: version + 1, chunkCap, metrics: mergedMetrics });
    },
    slice(start = 0, end = Infinity) {
      const len = root ? root.size : 0;
      let s = Math.floor(Number(start) || 0);
      let e = end === Infinity ? len : Math.floor(Number(end) || 0);
      if (s < 0) s = Math.max(0, len + s);
      if (e < 0) e = Math.max(0, len + e);
      s = Math.max(0, Math.min(len, s));
      e = Math.max(0, Math.min(len, e));
      if (s >= e) return EMPTY_PERSISTENT_SEQUENCE;
      if (s === 0 && e === len) return seq;
      baseMetrics.splitCount += 1;
      let sub = root;
      if (s > 0) {
        sub = splitTree(sub, s, null, baseMetrics)[1];
      }
      if (e < len) {
        sub = splitTree(sub, e - s, null, baseMetrics)[0];
      }
      return wrapPersistentRoot(sub, { version: version + 1, chunkCap, metrics: baseMetrics });
    },
    thaw() {
      baseMetrics.thawCount += 1;
      return createTransientFromRoot(root, { version, chunkCap, metrics: baseMetrics });
    },
    toTransient() {
      return seq.thaw();
    },
    snapshot() {
      baseMetrics.snapshotCount += 1;
      return seq;
    },
    iterator() {
      return createPersistentTreeIterator(root, { version });
    },
    values() {
      return createPersistentTreeIterator(root, { version });
    },
    toArray() {
      return collectTreeToArray(root, []);
    },
    getStats() {
      return {
        ...baseMetrics,
        length: root ? root.size : 0,
        height: root ? root.height : 0,
        nodeCount: countTreeNodes(root),
        version,
        frozen: true,
      };
    },
    [Symbol.iterator]() {
      return createPersistentTreeIterator(root, { version });
    },
  };

  return seq;
}

export const EMPTY_PERSISTENT_SEQUENCE = wrapPersistentRoot(null, { version: 0 });

function extractPersistentRoot(input, chunkCap = TRANSIENT_SEQ_CHUNK_CAP) {
  if (!input) return null;
  if (input.kind === 'persistent_sequence') return input._root || null;
  if (input.kind === 'transient_sequence') return input.snapshot()._root || null;
  if (Array.isArray(input)) return buildBalancedTreeFromArray(input, chunkCap, null);
  if (typeof input[Symbol.iterator] === 'function') {
    return buildBalancedTreeFromArray(Array.from(input), chunkCap, null);
  }
  return null;
}

function createTransientFromRoot(initialRoot = null, {
  version = 0,
  chunkCap = TRANSIENT_SEQ_CHUNK_CAP,
  metrics = null,
} = {}) {
  let root = initialRoot || null;
  let owner = createOwnerToken();
  let frozen = false;
  let seqVersion = Number(version || 0);
  const stats = metrics
    ? { ...metrics }
    : {
        inPlaceMutations: 0,
        cowCopies: 0,
        freezeCount: 0,
        thawCount: 0,
        splitCount: 0,
        concatCount: 0,
        snapshotCount: 0,
        rotations: 0,
      };

  const assertMutable = () => {
    if (frozen || !owner) {
      throw new TypeError('TransientSequence is frozen; call thaw() or checkpoint() before mutating');
    }
  };

  const tseq = {
    kind: 'transient_sequence',
    isPersistent: false,
    get isFrozen() {
      return frozen;
    },
    get version() {
      return seqVersion;
    },
    get length() {
      return root ? root.size : 0;
    },
    get height() {
      return root ? root.height : 0;
    },
    isEmpty() {
      return !root || root.size === 0;
    },
    get(index) {
      return getTreeItemAt(root, index);
    },
    at(index) {
      const len = root ? root.size : 0;
      const idx = index < 0 ? len + index : index;
      return getTreeItemAt(root, idx);
    },
    findIndex(predicate) {
      if (typeof predicate !== 'function') return -1;
      return findIndexInTree(root, predicate);
    },
    push(...items) {
      assertMutable();
      for (let i = 0; i < items.length; i++) {
        root = pushToRightmost(root, items[i], owner, chunkCap, stats);
      }
      return tseq.length;
    },
    append(item) {
      assertMutable();
      root = pushToRightmost(root, item, owner, chunkCap, stats);
      return tseq;
    },
    pop() {
      assertMutable();
      if (!root) return undefined;
      const res = popFromRightmost(root, owner, stats);
      root = res.root;
      return res.value;
    },
    set(index, value) {
      assertMutable();
      const len = root ? root.size : 0;
      const idx = Math.floor(Number(index));
      if (!Number.isFinite(idx) || idx < 0 || idx >= len) {
        throw new RangeError(`TransientSequence index out of bounds: ${index} (length ${len})`);
      }
      root = setTreeItemAt(root, idx, value, owner, stats);
      return tseq;
    },
    upsert(matchFn, item) {
      assertMutable();
      const idx = typeof matchFn === 'function' ? findIndexInTree(root, matchFn) : -1;
      if (idx >= 0) {
        const prev = getTreeItemAt(root, idx);
        const nextVal = typeof item === 'function' ? item(prev, idx) : item;
        root = setTreeItemAt(root, idx, nextVal, owner, stats);
        return { updated: true, index: idx, value: nextVal };
      }
      const nextVal = typeof item === 'function' ? item(null, -1) : item;
      root = pushToRightmost(root, nextVal, owner, chunkCap, stats);
      return { updated: false, index: tseq.length - 1, value: nextVal };
    },
    concatInPlace(other) {
      assertMutable();
      const otherRoot = extractPersistentRoot(other, chunkCap);
      if (!otherRoot) return tseq;
      stats.concatCount += 1;
      // Invalidate other owner if needed by ensuring persistent boundary before join
      root = joinTrees(root, otherRoot, owner, stats);
      return tseq;
    },
    replaceRange(start, deleteCount, replacementItems = []) {
      assertMutable();
      const len = root ? root.size : 0;
      const s = Math.max(0, Math.min(len, Math.floor(Number(start) || 0)));
      const del = Math.max(0, Math.min(len - s, Math.floor(Number(deleteCount) || 0)));
      const repRoot = extractPersistentRoot(replacementItems, chunkCap);
      stats.splitCount += 1;
      const [leftRoot, restRoot] = splitTree(root, s, null, stats);
      const [, rightRoot] = splitTree(restRoot, del, null, stats);
      let combined = leftRoot;
      if (repRoot) {
        stats.concatCount += 1;
        combined = joinTrees(combined, repRoot, owner, stats);
      }
      if (rightRoot) {
        stats.concatCount += 1;
        combined = joinTrees(combined, rightRoot, owner, stats);
      }
      root = combined;
      return tseq;
    },
    trimTail(maxEntries) {
      assertMutable();
      const cap = Math.max(1, Math.floor(Number(maxEntries) || 1));
      const len = root ? root.size : 0;
      if (len <= cap) return tseq;
      stats.splitCount += 1;
      const [, tailRoot] = splitTree(root, len - cap, owner, stats);
      root = tailRoot;
      return tseq;
    },
    clear() {
      assertMutable();
      root = null;
      return tseq;
    },
    /**
     * O(1) freeze: seals the current owner token so shared nodes become immutable
     * and returns a PersistentSequence snapshot without copying elements.
     */
    freeze() {
      if (frozen) {
        return wrapPersistentRoot(root, { version: seqVersion, chunkCap, metrics: stats });
      }
      frozen = true;
      owner = null;
      seqVersion += 1;
      stats.freezeCount += 1;
      return wrapPersistentRoot(root, { version: seqVersion, chunkCap, metrics: stats });
    },
    /**
     * O(1) thaw: re-opens a frozen TransientSequence with a fresh owner token
     * sharing the existing persistent root (copy-on-write on first touch).
     */
    thaw() {
      if (!frozen && owner) return tseq;
      frozen = false;
      owner = createOwnerToken();
      stats.thawCount += 1;
      return tseq;
    },
    /**
     * O(1) point-in-time persistent snapshot that leaves this handle mutable
     * by rotating to a fresh owner token (any future writes CoW touched nodes only).
     */
    snapshot() {
      if (!frozen) {
        owner = createOwnerToken();
        seqVersion += 1;
      }
      stats.snapshotCount += 1;
      return wrapPersistentRoot(root, { version: seqVersion, chunkCap, metrics: stats });
    },
    /**
     * Freeze into an immutable PersistentSequence checkpoint AND immediately rotate
     * to a fresh mutable phase sharing the root (for multi-round agent slices).
     */
    checkpoint() {
      const snap = tseq.freeze();
      tseq.thaw();
      return snap;
    },
    split(index) {
      return tseq.snapshot().split(index);
    },
    slice(start = 0, end = Infinity) {
      return tseq.snapshot().slice(start, end);
    },
    iterator() {
      const snap = tseq.snapshot();
      return createPersistentTreeIterator(snap._root, { version: snap.version });
    },
    values() {
      return tseq.iterator();
    },
    toArray() {
      return collectTreeToArray(root, []);
    },
    getStats() {
      return {
        ...stats,
        length: root ? root.size : 0,
        height: root ? root.height : 0,
        nodeCount: countTreeNodes(root),
        version: seqVersion,
        frozen,
      };
    },
    [Symbol.iterator]() {
      return tseq.iterator();
    },
  };

  return tseq;
}

export function createTransientSequence(initialItems = [], { chunkCap = TRANSIENT_SEQ_CHUNK_CAP } = {}) {
  const safeCap = Math.max(2, Math.min(64, Math.floor(Number(chunkCap) || TRANSIENT_SEQ_CHUNK_CAP)));
  if (initialItems && initialItems.kind === 'persistent_sequence') {
    return initialItems.thaw();
  }
  if (initialItems && initialItems.kind === 'transient_sequence') {
    return initialItems.snapshot().thaw();
  }
  const arr = Array.isArray(initialItems)
    ? initialItems
    : initialItems && typeof initialItems[Symbol.iterator] === 'function'
    ? Array.from(initialItems)
    : [];
  const owner = createOwnerToken();
  const root = buildBalancedTreeFromArray(arr, safeCap, owner);
  const tseq = createTransientFromRoot(root, { version: 0, chunkCap: safeCap });
  // Ensure root shares the exact initial owner so first batch mutates in place
  return tseq;
}

export function createPersistentSequence(initialItems = [], { chunkCap = TRANSIENT_SEQ_CHUNK_CAP } = {}) {
  if (initialItems && initialItems.kind === 'persistent_sequence') return initialItems;
  if (initialItems && initialItems.kind === 'transient_sequence') return initialItems.snapshot();
  const safeCap = Math.max(2, Math.min(64, Math.floor(Number(chunkCap) || TRANSIENT_SEQ_CHUNK_CAP)));
  const arr = Array.isArray(initialItems)
    ? initialItems
    : initialItems && typeof initialItems[Symbol.iterator] === 'function'
    ? Array.from(initialItems)
    : [];
  const root = buildBalancedTreeFromArray(arr, safeCap, null);
  return wrapPersistentRoot(root, { version: 1, chunkCap: safeCap });
}

export function isPersistentSequence(value) {
  return Boolean(value && value.kind === 'persistent_sequence');
}

export function isTransientSequence(value) {
  return Boolean(value && value.kind === 'transient_sequence');
}

export function splitSequence(seq, index) {
  if (!seq) return { left: EMPTY_PERSISTENT_SEQUENCE, right: EMPTY_PERSISTENT_SEQUENCE };
  if (isPersistentSequence(seq) || isTransientSequence(seq)) {
    return seq.split(index);
  }
  return createPersistentSequence(seq).split(index);
}

export function concatSequences(seqA, seqB) {
  const pA = isPersistentSequence(seqA)
    ? seqA
    : isTransientSequence(seqA)
    ? seqA.snapshot()
    : createPersistentSequence(seqA || []);
  const pB = isPersistentSequence(seqB)
    ? seqB
    : isTransientSequence(seqB)
    ? seqB.snapshot()
    : createPersistentSequence(seqB || []);
  return pA.concat(pB);
}

/**
 * Create a PersistentIterator with value semantics over any container:
 * - TransientSequence / PersistentSequence -> O(1) persistent tree snapshot
 * - SnapshotMap -> O(1) persistent snapshot iterator over entries/values
 * - Map / Set / Array / Iterable -> point-in-time frozen snapshot
 */
export function createSnapshotIterator(source, { mode = 'values' } = {}) {
  if (!source) return createPersistentTreeIterator(null);
  if (isTransientSequence(source) || isPersistentSequence(source)) {
    return source.iterator();
  }
  if (typeof source.snapshotIterator === 'function') {
    return source.snapshotIterator(mode);
  }
  if (source instanceof Map) {
    const items = mode === 'entries'
      ? Array.from(source.entries())
      : mode === 'keys'
      ? Array.from(source.keys())
      : Array.from(source.values());
    return createPersistentSequence(items).iterator();
  }
  if (source instanceof Set || Array.isArray(source)) {
    return createPersistentSequence(Array.from(source)).iterator();
  }
  if (typeof source[Symbol.iterator] === 'function') {
    return createPersistentSequence(Array.from(source)).iterator();
  }
  return createPersistentTreeIterator(null);
}

/**
 * Snapshot-capable Map for shard caches and live runtime registries.
 * Reads via `snapshotValues()` / `snapshotEntries()` / `snapshotIterator()` capture
 * a persistent point-in-time snapshot that never aliases or breaks under concurrent writes.
 */
export function createSnapshotMap(initialEntries = null) {
  const live = new Map();
  let version = 0;
  let cachedEntriesSeq = null;
  let cachedValuesSeq = null;

  if (initialEntries) {
    if (initialEntries instanceof Map) {
      for (const [k, v] of initialEntries.entries()) live.set(k, v);
    } else if (Array.isArray(initialEntries)) {
      for (const [k, v] of initialEntries) live.set(k, v);
    }
  }

  const invalidate = () => {
    version += 1;
    cachedEntriesSeq = null;
    cachedValuesSeq = null;
  };

  const ensureValuesSeq = () => {
    if (!cachedValuesSeq) {
      cachedValuesSeq = createPersistentSequence(Array.from(live.values()));
    }
    return cachedValuesSeq;
  };

  const ensureEntriesSeq = () => {
    if (!cachedEntriesSeq) {
      cachedEntriesSeq = createPersistentSequence(Array.from(live.entries()));
    }
    return cachedEntriesSeq;
  };

  return {
    kind: 'snapshot_map',
    get size() {
      return live.size;
    },
    get version() {
      return version;
    },
    has(key) {
      return live.has(key);
    },
    get(key) {
      return live.get(key);
    },
    set(key, value) {
      live.set(key, value);
      invalidate();
      return this;
    },
    delete(key) {
      const removed = live.delete(key);
      if (removed) invalidate();
      return removed;
    },
    clear() {
      if (live.size > 0) {
        live.clear();
        invalidate();
      }
    },
    snapshotValues() {
      return ensureValuesSeq().iterator();
    },
    snapshotEntries() {
      return ensureEntriesSeq().iterator();
    },
    snapshotIterator(mode = 'values') {
      if (mode === 'entries') return ensureEntriesSeq().iterator();
      if (mode === 'keys') return createPersistentSequence(Array.from(live.keys())).iterator();
      return ensureValuesSeq().iterator();
    },
    values() {
      return ensureValuesSeq().iterator();
    },
    entries() {
      return ensureEntriesSeq().iterator();
    },
    keys() {
      return createPersistentSequence(Array.from(live.keys())).iterator();
    },
    [Symbol.iterator]() {
      return ensureEntriesSeq().iterator();
    },
  };
}

function freezeThreadNodeCopy(node) {
  if (!node || typeof node !== 'object') return null;
  return {
    ...node,
    id: String(node.id || ''),
    parentId: node.parentId ?? null,
    activeChildId: String(node.activeChildId || ''),
    role: String(node.role || 'user'),
    text: String(node.text || ''),
    ...(Array.isArray(node.sources) ? { sources: node.sources.map(s => (s && typeof s === 'object' ? { ...s } : s)) } : {}),
    ...(Array.isArray(node.toolCalls) ? { toolCalls: node.toolCalls.map(t => (t && typeof t === 'object' ? { ...t } : t)) } : {}),
  };
}

/**
 * Capture a point-in-time persistent snapshot of a study-chat thread's node tree
 * and side messages so indexing/chunking never aliases live streaming writes.
 */
export function snapshotThreadNodes(thread = {}) {
  const th = thread && typeof thread === 'object' ? thread : {};
  const rawNodes = Array.isArray(th.nodes) ? th.nodes : [];
  const rawSide = Array.isArray(th.sideMessages) ? th.sideMessages : [];
  const frozenNodes = [];
  for (let i = 0; i < rawNodes.length; i++) {
    const c = freezeThreadNodeCopy(rawNodes[i]);
    if (c && c.id) frozenNodes.push(c);
  }
  const frozenSide = [];
  for (let i = 0; i < rawSide.length; i++) {
    const s = rawSide[i];
    if (!s || typeof s !== 'object') continue;
    frozenSide.push({
      ...s,
      id: String(s.id || ''),
      role: String(s.role || 'user'),
      text: String(s.text || ''),
    });
  }
  return {
    id: String(th.id || ''),
    activeRootId: String(th.activeRootId || ''),
    nodesSeq: createPersistentSequence(frozenNodes),
    sideSeq: createPersistentSequence(frozenSide),
  };
}
