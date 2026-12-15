/**
 * FeAVL: Fully Persistent Dynamic LCE via AVL Trees & AVL Grammars (Section B.3)
 *
 * Implements Kaneda et al. (SPIRE 2026) — "FeAVL: Fully Persistent Dynamic LCE via
 * AVL Trees & AVL Grammars":
 * - Height-balanced persistent AVL trees (`|h(L) - h(R)| <= 1`) with path copying
 * - Structural AVL-grammar non-terminal & leaf interning (reused across versions)
 * - 61-bit Mersenne prime (`2^61 - 1`) associative rolling polynomial hashes
 * - O(log n) split / concat / insert / delete / replace / slice-hash
 * - O(1) equality checks & O(log(LCE) * log n) dynamic Longest Common Extension (LCE)
 * - Fast in-memory unified diffs via LCP/LCS windowing (zero `git diff` subprocesses)
 * - Grammar-compressed multi-version document history store (`createFeavlDocHistoryStore`)
 *
 * Pure ESM: zero DOM, Node-only, or Cloudflare-only globals.
 */

export const FEAVL_MERSENNE_PRIME = (1n << 61n) - 1n;
export const FEAVL_HASH_BASE = 1315423911n;
export const FEAVL_LEAF_MAX_LEN = 64;

const BASE_POW_CACHE = new Map([[0, 1n], [1, FEAVL_HASH_BASE]]);

export function mod61(x) {
  let v = typeof x === 'bigint' ? x : BigInt(x);
  if (v < 0n) {
    v = ((v % FEAVL_MERSENNE_PRIME) + FEAVL_MERSENNE_PRIME) % FEAVL_MERSENNE_PRIME;
    return v;
  }
  while (v >= FEAVL_MERSENNE_PRIME) {
    v = (v & FEAVL_MERSENNE_PRIME) + (v >> 61n);
  }
  return v === FEAVL_MERSENNE_PRIME ? 0n : v;
}

export function addMod61(a, b) {
  const s = a + b;
  return s >= FEAVL_MERSENNE_PRIME ? s - FEAVL_MERSENNE_PRIME : s;
}

export function mulMod61(a, b) {
  return mod61(a * b);
}

export function powBase61(exp) {
  const n = Math.max(0, Math.trunc(Number(exp) || 0));
  const cached = BASE_POW_CACHE.get(n);
  if (cached !== undefined) return cached;

  let res = 1n;
  let base = FEAVL_HASH_BASE;
  let e = n;
  while (e > 0) {
    if (e & 1) res = mulMod61(res, base);
    e >>= 1;
    if (e > 0) base = mulMod61(base, base);
  }
  if (BASE_POW_CACHE.size < 4096) {
    BASE_POW_CACHE.set(n, res);
  }
  return res;
}

export function hashString61(text = '') {
  const s = String(text ?? '');
  let h = 0n;
  for (let i = 0; i < s.length; i++) {
    const code = BigInt(s.charCodeAt(i) + 1);
    h = addMod61(mulMod61(h, FEAVL_HASH_BASE), code);
  }
  return h;
}

export function formatHash61Hex(h) {
  return mod61(h).toString(16).padStart(16, '0');
}

export function createFeavlStore() {
  const nodes = new Map();
  const leafByText = new Map();
  const pairIntern = new Map();
  let nextSymSeq = 1;
  let leafInternHits = 0;
  let pairInternHits = 0;

  return {
    nodes,
    leafByText,
    pairIntern,
    allocId(prefix = 'g') {
      const id = `${prefix}${nextSymSeq}`;
      nextSymSeq += 1;
      return id;
    },
    recordLeafHit() {
      leafInternHits += 1;
    },
    recordPairHit() {
      pairInternHits += 1;
    },
    getInternMetrics() {
      return {
        nodeCount: nodes.size,
        leafCount: leafByText.size,
        nonTerminalCount: pairIntern.size,
        leafInternHits,
        pairInternHits,
        nextSymSeq,
      };
    },
  };
}

export function getFeavlNode(store, rootId) {
  if (!store || !rootId) return null;
  return store.nodes.get(rootId) || null;
}

export function getLength(store, rootId) {
  const n = getFeavlNode(store, rootId);
  return n ? n.length : 0;
}

export function getHeight(store, rootId) {
  const n = getFeavlNode(store, rootId);
  return n ? n.height : 0;
}

export function getSubtreeHash61(store, rootId) {
  const n = getFeavlNode(store, rootId);
  return n ? n.hash61 : 0n;
}

export function getSubtreeHashHex(store, rootId) {
  const n = getFeavlNode(store, rootId);
  return n ? n.hashHex : '0000000000000000';
}

function makeSmallLeaf(store, text) {
  if (!text) return '';
  const existing = store.leafByText.get(text);
  if (existing) {
    store.recordLeafHit();
    return existing;
  }
  const hash61 = hashString61(text);
  const id = store.allocId('L');
  const node = {
    id,
    kind: 'leaf',
    text,
    length: text.length,
    height: 1,
    hash61,
    hashHex: formatHash61Hex(hash61),
  };
  store.nodes.set(id, node);
  store.leafByText.set(text, id);
  return id;
}

function makeInternalNode(store, leftId, rightId) {
  if (!leftId) return rightId || '';
  if (!rightId) return leftId || '';
  const pairKey = `${leftId}|${rightId}`;
  const existing = store.pairIntern.get(pairKey);
  if (existing) {
    store.recordPairHit();
    return existing;
  }
  const left = store.nodes.get(leftId);
  const right = store.nodes.get(rightId);
  if (!left) return rightId;
  if (!right) return leftId;

  const hash61 = addMod61(mulMod61(left.hash61, powBase61(right.length)), right.hash61);
  const height = Math.max(left.height, right.height) + 1;
  const length = left.length + right.length;
  const id = store.allocId('N');
  const node = {
    id,
    kind: 'node',
    leftId,
    rightId,
    length,
    height,
    hash61,
    hashHex: formatHash61Hex(hash61),
  };
  store.nodes.set(id, node);
  store.pairIntern.set(pairKey, id);
  return id;
}

function rotateLeft(store, leftId, rightId) {
  const r = store.nodes.get(rightId);
  if (!r || r.kind !== 'node') return makeInternalNode(store, leftId, rightId);
  const newLeft = makeInternalNode(store, leftId, r.leftId);
  return makeInternalNode(store, newLeft, r.rightId);
}

function rotateRight(store, leftId, rightId) {
  const l = store.nodes.get(leftId);
  if (!l || l.kind !== 'node') return makeInternalNode(store, leftId, rightId);
  const newRight = makeInternalNode(store, l.rightId, rightId);
  return makeInternalNode(store, l.leftId, newRight);
}

/**
 * Rebalance two subtrees whose heights differ by at most 2.
 */
function balancePair(store, leftId, rightId) {
  if (!leftId) return rightId || '';
  if (!rightId) return leftId || '';
  const l = store.nodes.get(leftId);
  const r = store.nodes.get(rightId);
  if (!l) return rightId;
  if (!r) return leftId;

  if (l.height > r.height + 1 && l.kind === 'node') {
    const ll = store.nodes.get(l.leftId);
    const lr = store.nodes.get(l.rightId);
    if (ll && lr && lr.height > ll.height && lr.kind === 'node') {
      const rotatedL = rotateLeft(store, l.leftId, l.rightId);
      return rotateRight(store, rotatedL, rightId);
    }
    return rotateRight(store, leftId, rightId);
  }

  if (r.height > l.height + 1 && r.kind === 'node') {
    const rl = store.nodes.get(r.leftId);
    const rr = store.nodes.get(r.rightId);
    if (rl && rr && rl.height > rr.height && rl.kind === 'node') {
      const rotatedR = rotateRight(store, r.leftId, r.rightId);
      return rotateLeft(store, leftId, rotatedR);
    }
    return rotateLeft(store, leftId, rightId);
  }

  return makeInternalNode(store, leftId, rightId);
}

/**
 * Persistent AVL join preserving |h(L) - h(R)| <= 1 in O(|h(L) - h(R)| + 1).
 */
export function joinAvl(store, leftId, rightId) {
  if (!leftId) return rightId || '';
  if (!rightId) return leftId || '';
  const l = store.nodes.get(leftId);
  const r = store.nodes.get(rightId);
  if (!l) return rightId;
  if (!r) return leftId;

  if (Math.abs(l.height - r.height) <= 1) {
    return makeInternalNode(store, leftId, rightId);
  }
  if (l.height > r.height + 1 && l.kind === 'node') {
    const joinedRight = joinAvl(store, l.rightId, rightId);
    return balancePair(store, l.leftId, joinedRight);
  }
  if (r.height > l.height + 1 && r.kind === 'node') {
    const joinedLeft = joinAvl(store, leftId, r.leftId);
    return balancePair(store, joinedLeft, r.rightId);
  }
  return balancePair(store, leftId, rightId);
}

export function concatAvl(store, leftId, rightId) {
  return joinAvl(store, leftId, rightId);
}

/**
 * Build a balanced FeAVL grammar root from a string in O(n) time, interning leaves & pairs.
 */
export function fromText(store, text = '') {
  const s = String(text ?? '');
  if (!s) return '';
  if (s.length <= FEAVL_LEAF_MAX_LEN) {
    return makeSmallLeaf(store, s);
  }

  const chunkIds = [];
  for (let i = 0; i < s.length; i += FEAVL_LEAF_MAX_LEN) {
    chunkIds.push(makeSmallLeaf(store, s.slice(i, i + FEAVL_LEAF_MAX_LEN)));
  }

  function buildRange(lo, hi) {
    if (lo >= hi) return '';
    if (lo + 1 === hi) return chunkIds[lo];
    const mid = (lo + hi) >> 1;
    const leftId = buildRange(lo, mid);
    const rightId = buildRange(mid, hi);
    return joinAvl(store, leftId, rightId);
  }

  return buildRange(0, chunkIds.length);
}

/**
 * Persistent AVL split at character index in O(log n) time.
 */
export function splitAvl(store, rootId, index) {
  if (!rootId) return { leftId: '', rightId: '' };
  const node = store.nodes.get(rootId);
  if (!node) return { leftId: '', rightId: '' };

  const idx = Math.max(0, Math.min(node.length, Math.trunc(Number(index) || 0)));
  if (idx === 0) return { leftId: '', rightId: rootId };
  if (idx === node.length) return { leftId: rootId, rightId: '' };

  if (node.kind === 'leaf') {
    return {
      leftId: makeSmallLeaf(store, node.text.slice(0, idx)),
      rightId: makeSmallLeaf(store, node.text.slice(idx)),
    };
  }

  const left = store.nodes.get(node.leftId);
  const leftLen = left ? left.length : 0;
  if (idx === leftLen) {
    return { leftId: node.leftId, rightId: node.rightId };
  }
  if (idx < leftLen) {
    const sub = splitAvl(store, node.leftId, idx);
    return {
      leftId: sub.leftId,
      rightId: joinAvl(store, sub.rightId, node.rightId),
    };
  }
  const sub = splitAvl(store, node.rightId, idx - leftLen);
  return {
    leftId: joinAvl(store, node.leftId, sub.leftId),
    rightId: sub.rightId,
  };
}

export function insertAt(store, rootId, index, text = '') {
  const s = String(text ?? '');
  if (!s) return rootId || '';
  const insId = fromText(store, s);
  if (!rootId) return insId;
  const { leftId, rightId } = splitAvl(store, rootId, index);
  return joinAvl(store, joinAvl(store, leftId, insId), rightId);
}

export function deleteRange(store, rootId, start, end) {
  if (!rootId) return '';
  const total = getLength(store, rootId);
  const lo = Math.max(0, Math.min(total, Math.trunc(Number(start) || 0)));
  const hi = Math.max(lo, Math.min(total, Math.trunc(Number(end) || 0)));
  if (lo >= hi) return rootId;
  const { leftId, rightId: midRight } = splitAvl(store, rootId, lo);
  const { rightId } = splitAvl(store, midRight, hi - lo);
  return joinAvl(store, leftId, rightId);
}

export function replaceRange(store, rootId, start, end, replacementText = '') {
  const total = getLength(store, rootId);
  const lo = Math.max(0, Math.min(total, Math.trunc(Number(start) || 0)));
  const hi = Math.max(lo, Math.min(total, Math.trunc(Number(end) || 0)));
  const rep = String(replacementText ?? '');
  if (lo === 0 && hi === total) {
    return fromText(store, rep);
  }
  const { leftId, rightId: tailWithMid } = splitAvl(store, rootId, lo);
  const { rightId } = splitAvl(store, tailWithMid, hi - lo);
  if (!rep) return joinAvl(store, leftId, rightId);
  const repId = fromText(store, rep);
  return joinAvl(store, joinAvl(store, leftId, repId), rightId);
}

export function charAt(store, rootId, index) {
  let curId = rootId;
  let pos = Math.trunc(Number(index) || 0);
  if (!curId || pos < 0) return '';
  while (curId) {
    const node = store.nodes.get(curId);
    if (!node || pos >= node.length) return '';
    if (node.kind === 'leaf') {
      return node.text.charAt(pos);
    }
    const left = store.nodes.get(node.leftId);
    const leftLen = left ? left.length : 0;
    if (pos < leftLen) {
      curId = node.leftId;
    } else {
      pos -= leftLen;
      curId = node.rightId;
    }
  }
  return '';
}

export function substring(store, rootId, start = 0, end = Infinity) {
  if (!rootId) return '';
  const root = store.nodes.get(rootId);
  if (!root) return '';
  const lo = Math.max(0, Math.trunc(Number(start) || 0));
  const hi = Number.isFinite(end) ? Math.min(root.length, Math.trunc(Number(end))) : root.length;
  if (lo >= hi) return '';

  const chunks = [];
  function visit(nodeId, curStart, curEnd) {
    if (!nodeId || curStart >= curEnd) return;
    const node = store.nodes.get(nodeId);
    if (!node) return;
    if (node.kind === 'leaf') {
      chunks.push(curStart === 0 && curEnd === node.length ? node.text : node.text.slice(curStart, curEnd));
      return;
    }
    const left = store.nodes.get(node.leftId);
    const leftLen = left ? left.length : 0;
    if (curStart < leftLen) {
      visit(node.leftId, curStart, Math.min(leftLen, curEnd));
    }
    if (curEnd > leftLen) {
      visit(node.rightId, Math.max(0, curStart - leftLen), curEnd - leftLen);
    }
  }
  visit(rootId, lo, hi);
  return chunks.join('');
}

export function toText(store, rootId) {
  return substring(store, rootId, 0, Infinity);
}

/**
 * Compute 61-bit Mersenne polynomial hash of `root[start..end)` in O(log n) time.
 */
export function feavlSliceHash61(store, rootId, start = 0, end = Infinity) {
  if (!rootId) return 0n;
  const root = store.nodes.get(rootId);
  if (!root) return 0n;
  const lo = Math.max(0, Math.trunc(Number(start) || 0));
  const hi = Number.isFinite(end) ? Math.min(root.length, Math.trunc(Number(end))) : root.length;
  if (lo >= hi) return 0n;

  function sliceHashRec(nodeId, s, e) {
    const node = store.nodes.get(nodeId);
    if (!node || s >= e) return 0n;
    if (s === 0 && e === node.length) {
      return node.hash61;
    }
    if (node.kind === 'leaf') {
      return hashString61(node.text.slice(s, e));
    }
    const left = store.nodes.get(node.leftId);
    const leftLen = left ? left.length : 0;
    if (e <= leftLen) {
      return sliceHashRec(node.leftId, s, e);
    }
    if (s >= leftLen) {
      return sliceHashRec(node.rightId, s - leftLen, e - leftLen);
    }
    const hL = sliceHashRec(node.leftId, s, leftLen);
    const hR = sliceHashRec(node.rightId, 0, e - leftLen);
    return addMod61(mulMod61(hL, powBase61(e - leftLen)), hR);
  }

  return sliceHashRec(rootId, lo, hi);
}

/**
 * O(1) equality check across two persistent FeAVL roots (via grammar ID or 61-bit Mersenne hash).
 */
export function feavlEquals(storeA, rootA, storeBOrRootB, maybeRootB, maybeOpts = {}) {
  const sB = typeof storeBOrRootB === 'string' || !storeBOrRootB ? storeA : storeBOrRootB;
  const rB = typeof storeBOrRootB === 'string' || !storeBOrRootB ? storeBOrRootB : maybeRootB;
  const opts = (typeof storeBOrRootB === 'string' || !storeBOrRootB ? maybeRootB : maybeOpts) || {};
  const verifyExact = Boolean(opts?.verifyExact);
  if (!rootA && !rB) return true;
  if (!rootA || !rB) return false;
  if (storeA === sB && rootA === rB) return true;
  const nA = getFeavlNode(storeA, rootA);
  const nB = getFeavlNode(sB, rB);
  if (!nA || !nB) return false;
  if (nA.length !== nB.length || nA.hash61 !== nB.hash61) return false;
  if (!verifyExact) return true;
  if (storeA === sB) {
    return feavlLcp(storeA, rootA, rB) === nA.length;
  }
  return toText(storeA, rootA) === toText(sB, rB);
}

/**
 * Dynamic Longest Common Extension (LCE):
 * Returns the maximum L such that A[posA .. posA+L) === B[posB .. posB+L)
 * in O(log(LCE) * log n) using exponential galloping + binary search over feavlSliceHash61.
 */
export function feavlLce(storeA, rootA, posA, storeBOrRootB, rootBOrPosB, maybePosB) {
  let sA = storeA;
  let rA = rootA;
  let pA = Math.max(0, Math.trunc(Number(posA) || 0));
  let sB;
  let rB;
  let pB;

  if (typeof storeBOrRootB === 'string') {
    // 5-arg convenience: (store, rootA, posA, rootB, posB)
    sB = storeA;
    rB = storeBOrRootB;
    pB = Math.max(0, Math.trunc(Number(rootBOrPosB) || 0));
  } else {
    // 6-arg form: (storeA, rootA, posA, storeB, rootB, posB)
    sB = storeBOrRootB;
    rB = rootBOrPosB;
    pB = Math.max(0, Math.trunc(Number(maybePosB) || 0));
  }

  const lenA = getLength(sA, rA);
  const lenB = getLength(sB, rB);
  const maxL = Math.min(Math.max(0, lenA - pA), Math.max(0, lenB - pB));
  if (maxL <= 0) return 0;

  if (sA === sB && rA === rB && pA === pB) return maxL;

  if (charAt(sA, rA, pA) !== charAt(sB, rB, pB)) return 0;

  let lo = 1;
  let step = 1;
  while (step < maxL) {
    const probe = Math.min(maxL, step * 2);
    const hA = feavlSliceHash61(sA, rA, pA, pA + probe);
    const hB = feavlSliceHash61(sB, rB, pB, pB + probe);
    if (hA === hB) {
      lo = probe;
      if (probe === maxL) return maxL;
      step = probe;
    } else {
      break;
    }
  }

  let hi = Math.min(maxL, step * 2);
  while (lo < hi) {
    const mid = lo + ((hi - lo + 1) >> 1);
    const hA = feavlSliceHash61(sA, rA, pA, pA + mid);
    const hB = feavlSliceHash61(sB, rB, pB, pB + mid);
    if (hA === hB) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Longest Common Prefix length using aligned subtree fast-skipping + feavlLce.
 */
export function feavlLcp(storeA, rootA, storeBOrRootB, maybeRootB) {
  const sB = typeof storeBOrRootB === 'string' ? storeA : storeBOrRootB;
  const rB = typeof storeBOrRootB === 'string' ? storeBOrRootB : maybeRootB;
  if (!rootA || !rB) return 0;
  if (storeA === sB && rootA === rB) return getLength(storeA, rootA);

  let prefix = 0;
  if (storeA === sB) {
    // Fast-skip identical shared left subtrees along the spine before LCE
    let idA = rootA;
    let idB = rB;
    while (idA && idB) {
      if (idA === idB) {
        return prefix + getLength(storeA, idA);
      }
      const nA = storeA.nodes.get(idA);
      const nB = storeA.nodes.get(idB);
      if (!nA || !nB) break;
      if (nA.kind === 'node' && nB.kind === 'node' && nA.leftId === nB.leftId) {
        prefix += getLength(storeA, nA.leftId);
        idA = nA.rightId;
        idB = nB.rightId;
      } else {
        break;
      }
    }
  }

  return prefix + feavlLce(storeA, rootA, prefix, sB, rB, prefix);
}

/**
 * Longest Common Suffix length (bounded so it does not overlap `minSuffixLimit`).
 */
export function feavlLcs(storeA, rootA, storeBOrRootB, maybeRootB, { excludePrefix = 0 } = {}) {
  const sB = typeof storeBOrRootB === 'string' ? storeA : storeBOrRootB;
  const rB = typeof storeBOrRootB === 'string' ? storeBOrRootB : maybeRootB;
  const lenA = getLength(storeA, rootA);
  const lenB = getLength(sB, rB);
  const maxL = Math.max(0, Math.min(lenA, lenB) - Math.max(0, Number(excludePrefix) || 0));
  if (maxL <= 0) return 0;

  if (storeA === sB && rootA === rB) return maxL;

  let suffix = 0;
  if (storeA === sB) {
    let idA = rootA;
    let idB = rB;
    while (idA && idB && suffix < maxL) {
      if (idA === idB) {
        return Math.min(maxL, suffix + getLength(storeA, idA));
      }
      const nA = storeA.nodes.get(idA);
      const nB = storeA.nodes.get(idB);
      if (!nA || !nB) break;
      if (nA.kind === 'node' && nB.kind === 'node' && nA.rightId === nB.rightId) {
        const skip = getLength(storeA, nA.rightId);
        if (suffix + skip >= maxL) return maxL;
        suffix += skip;
        idA = nA.leftId;
        idB = nB.leftId;
      } else {
        break;
      }
    }
  }

  const remainingMax = maxL - suffix;
  if (remainingMax <= 0) return maxL;
  if (charAt(storeA, rootA, lenA - suffix - 1) !== charAt(sB, rB, lenB - suffix - 1)) {
    return suffix;
  }

  let lo = 1;
  let step = 1;
  while (step < remainingMax) {
    const probe = Math.min(remainingMax, step * 2);
    const hA = feavlSliceHash61(storeA, rootA, lenA - suffix - probe, lenA - suffix);
    const hB = feavlSliceHash61(sB, rB, lenB - suffix - probe, lenB - suffix);
    if (hA === hB) {
      lo = probe;
      if (probe === remainingMax) return suffix + remainingMax;
      step = probe;
    } else {
      break;
    }
  }

  let hi = Math.min(remainingMax, step * 2);
  while (lo < hi) {
    const mid = lo + ((hi - lo + 1) >> 1);
    const hA = feavlSliceHash61(storeA, rootA, lenA - suffix - mid, lenA - suffix);
    const hB = feavlSliceHash61(sB, rB, lenB - suffix - mid, lenB - suffix);
    if (hA === hB) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return suffix + lo;
}

/**
 * Patch an existing persistent FeAVL version into `newText` while sharing all
 * unchanged prefix & suffix AVL subtrees across versions.
 */
export function applyMinimalPatch(store, oldRootId, newText = '') {
  const next = String(newText ?? '');
  if (!oldRootId) {
    const rootId = fromText(store, next);
    return {
      rootId,
      changed: next.length > 0,
      lcpChars: 0,
      lcsChars: 0,
    };
  }
  const oldText = toText(store, oldRootId);
  if (oldText === next) {
    return {
      rootId: oldRootId,
      changed: false,
      lcpChars: oldText.length,
      lcsChars: 0,
    };
  }

  const maxPre = Math.min(oldText.length, next.length);
  let lcp = 0;
  while (lcp < maxPre && oldText.charCodeAt(lcp) === next.charCodeAt(lcp)) {
    lcp += 1;
  }
  const maxSuf = Math.min(oldText.length - lcp, next.length - lcp);
  let lcs = 0;
  while (
    lcs < maxSuf &&
    oldText.charCodeAt(oldText.length - 1 - lcs) === next.charCodeAt(next.length - 1 - lcs)
  ) {
    lcs += 1;
  }

  const rootId = replaceRange(
    store,
    oldRootId,
    lcp,
    oldText.length - lcs,
    next.slice(lcp, next.length - lcs)
  );

  return {
    rootId,
    changed: true,
    lcpChars: lcp,
    lcsChars: lcs,
  };
}

function countNewlinesBefore(store, rootId, index) {
  if (!rootId || index <= 0) return 0;
  const text = substring(store, rootId, 0, index);
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

function computeLineOpsMyersOrDp(oldLines, newLines) {
  const n = oldLines.length;
  const m = newLines.length;
  if (n * m > 200_000) {
    // Bounded fallback for massive changed spans
    return [
      ...oldLines.map(line => ({ type: '-', line })),
      ...newLines.map(line => ({ type: '+', line })),
    ];
  }

  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: ' ', line: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', line: oldLines[i] });
      i += 1;
    } else {
      ops.push({ type: '+', line: newLines[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ type: '-', line: oldLines[i++] });
  while (j < m) ops.push({ type: '+', line: newLines[j++] });
  return ops;
}

/**
 * Compute unified diff hunks between two persistent FeAVL versions using sublinear
 * LCP/LCS prefix/suffix trimming so unchanged regions are never re-diffed.
 */
export function computeFeavlLineDiff(store, rootA, rootB, { filePath = 'document', contextLines = 3 } = {}) {
  const lenA = getLength(store, rootA);
  const lenB = getLength(store, rootB);

  if (feavlEquals(store, rootA, store, rootB)) {
    return {
      path: filePath,
      equal: true,
      additions: 0,
      deletions: 0,
      lcpChars: lenA,
      lcsChars: 0,
      hunks: [],
      rawDiff: '',
    };
  }

  const lcp = feavlLcp(store, rootA, rootB);
  const lcs = feavlLcs(store, rootA, rootB, { excludePrefix: lcp });

  // Snap boundaries to whole lines around [lcp, len - lcs)
  const prefixText = substring(store, rootA, 0, lcp);
  const lineStartOffset = (() => {
    const nl = prefixText.lastIndexOf('\n');
    return nl >= 0 ? nl + 1 : 0;
  })();

  let baseStartLine = 1;
  for (let i = 0; i < lineStartOffset; i++) {
    if (prefixText.charCodeAt(i) === 10) baseStartLine += 1;
  }

  // Expand forward from suffix boundary to end of the containing line
  const sufStartA = lenA - lcs;
  const sufStartB = lenB - lcs;
  const tailSliceA = substring(store, rootA, sufStartA, Math.min(lenA, sufStartA + 4096));
  const nlInTail = tailSliceA.indexOf('\n');
  const endExtend = nlInTail >= 0 ? nlInTail : lcs;

  const endA = Math.min(lenA, sufStartA + endExtend);
  const endB = Math.min(lenB, sufStartB + endExtend);

  // Include up to `contextLines` preceding lines for clean unified diff headers
  const beforeLinesAll = prefixText.slice(0, lineStartOffset).split('\n');
  if (beforeLinesAll.length && beforeLinesAll[beforeLinesAll.length - 1] === '') {
    beforeLinesAll.pop();
  }
  const leadCtx = beforeLinesAll.slice(-Math.max(0, Number(contextLines) || 3));
  const hunkStartLine = Math.max(1, baseStartLine - leadCtx.length);

  const midA = substring(store, rootA, lineStartOffset, endA);
  const midB = substring(store, rootB, lineStartOffset, endB);
  const splitLines = txt => {
    if (!txt) return [];
    const arr = txt.split('\n');
    if (arr.length > 1 && arr[arr.length - 1] === '') arr.pop();
    return arr;
  };

  const ops = computeLineOpsMyersOrDp(splitLines(midA), splitLines(midB));
  let additions = 0;
  let deletions = 0;
  const bodyLines = [];
  for (const ctxLine of leadCtx) {
    bodyLines.push(` ${ctxLine}`);
  }
  for (const op of ops) {
    if (op.type === '+') additions += 1;
    else if (op.type === '-') deletions += 1;
    bodyLines.push(`${op.type}${op.line}`);
  }

  // Trailing context lines from suffix if available
  const afterRaw = substring(store, rootA, endA, Math.min(lenA, endA + 512));
  const afterLines = afterRaw.startsWith('\n') ? afterRaw.slice(1).split('\n') : afterRaw.split('\n');
  const trailCtx = afterLines.filter(Boolean).slice(0, Math.max(0, Number(contextLines) || 3));
  for (const tl of trailCtx) {
    bodyLines.push(` ${tl}`);
  }

  const oldCount = leadCtx.length + ops.filter(o => o.type !== '+').length + trailCtx.length;
  const newCount = leadCtx.length + ops.filter(o => o.type !== '-').length + trailCtx.length;
  const header = `@@ -${hunkStartLine},${oldCount} +${hunkStartLine},${newCount} @@`;
  const hunks = additions || deletions ? [{ header, lines: bodyLines.slice(0, 180) }] : [];
  const rawDiff = hunks.length
    ? [`--- a/${filePath}`, `+++ b/${filePath}`, header, ...hunks[0].lines].join('\n')
    : '';

  return {
    path: filePath,
    equal: additions === 0 && deletions === 0,
    additions,
    deletions,
    lcpChars: lcp,
    lcsChars: lcs,
    baseStartLine: hunkStartLine,
    changedStartLineCount: countNewlinesBefore(store, rootA, lineStartOffset) + 1,
    hunks,
    rawDiff,
  };
}

/**
 * Serialize only grammar nodes reachable from `rootIds` into a compact grammar table.
 */
export function exportFeavlGrammarSnapshot(store, rootIds = []) {
  const list = Array.isArray(rootIds) ? rootIds.filter(Boolean) : [rootIds].filter(Boolean);
  const visited = new Set();
  const leaves = [];
  const rules = [];

  function visit(id) {
    if (!id || visited.has(id)) return;
    visited.add(id);
    const node = store.nodes.get(id);
    if (!node) return;
    if (node.kind === 'leaf') {
      leaves.push([node.id, node.text]);
    } else {
      visit(node.leftId);
      visit(node.rightId);
      rules.push([node.id, node.leftId, node.rightId]);
    }
  }

  for (const rid of list) visit(rid);
  return {
    format: 'feavl-grammar-v1',
    roots: list,
    leaves,
    rules,
  };
}

/**
 * Hydrate a compact grammar snapshot back into a persistent FeavlStore.
 */
export function hydrateFeavlGrammarSnapshot(snapshot, targetStore = null) {
  const store = targetStore || createFeavlStore();
  if (!snapshot || typeof snapshot !== 'object') {
    return { store, roots: [] };
  }
  const idMap = new Map();
  for (const entry of Array.isArray(snapshot.leaves) ? snapshot.leaves : []) {
    const [oldId, text] = Array.isArray(entry) ? entry : [entry?.id, entry?.text];
    if (!oldId || typeof text !== 'string') continue;
    const newId = fromText(store, text);
    idMap.set(String(oldId), newId);
  }
  for (const entry of Array.isArray(snapshot.rules) ? snapshot.rules : []) {
    const [oldId, oldL, oldR] = Array.isArray(entry) ? entry : [entry?.id, entry?.leftId, entry?.rightId];
    const newL = idMap.get(String(oldL)) || '';
    const newR = idMap.get(String(oldR)) || '';
    if (newL || newR) {
      const joined = joinAvl(store, newL, newR);
      idMap.set(String(oldId), joined);
    }
  }
  const roots = (Array.isArray(snapshot.roots) ? snapshot.roots : []).map(r => idMap.get(String(r)) || '');
  return { store, roots, idMap };
}

/**
 * Grammar-compressed multi-version document history manager.
 * Powers in-memory coding worktree edit histories and `workspace_docs` / `core/*.md`
 * revisions with O(1) duplicate suppression, fast LCE/diff, and bounded retention.
 */
export function createFeavlDocHistoryStore({ maxVersionsPerDoc = 40 } = {}) {
  const capVersions = Math.max(4, Math.min(200, Number(maxVersionsPerDoc) || 40));
  const store = createFeavlStore();
  const docs = new Map(); // docKey -> { docKey, versions: [...] }

  function ensureDoc(docKey) {
    const cleanKey = String(docKey || '').trim();
    if (!cleanKey) throw new Error('docKey is required');
    let rec = docs.get(cleanKey);
    if (!rec) {
      rec = {
        docKey: cleanKey,
        nextVersion: 1,
        dedupedCommits: 0,
        versions: [],
      };
      docs.set(cleanKey, rec);
    }
    return rec;
  }

  function commitVersion(docKey, content = '', meta = {}) {
    const rec = ensureDoc(docKey);
    const text = String(content ?? '');
    const latest = rec.versions[rec.versions.length - 1] || null;
    if (latest) {
      const candidateHashHex = formatHash61Hex(hashString61(text));
      if (latest.length === text.length && latest.hashHex === candidateHashHex) {
        if (toText(store, latest.rootId) === text) {
          rec.dedupedCommits += 1;
          return {
            ok: true,
            docKey: rec.docKey,
            version: latest.version,
            rootId: latest.rootId,
            hash61: latest.hashHex,
            length: latest.length,
            height: latest.height,
            deduplicated: true,
            changed: false,
            lcpChars: latest.length,
            lcsChars: 0,
            updatedAt: latest.updatedAt,
          };
        }
      }
    }

    const patched = applyMinimalPatch(store, latest ? latest.rootId : '', text);
    const node = getFeavlNode(store, patched.rootId);
    const version = rec.nextVersion++;
    const updatedAt = String(meta?.updatedAt || new Date().toISOString());
    const entry = {
      version,
      rootId: patched.rootId,
      hashHex: node ? node.hashHex : '0000000000000000',
      length: node ? node.length : 0,
      height: node ? node.height : 0,
      source: String(meta?.source || 'edit').slice(0, 64),
      reason: String(meta?.reason || '').slice(0, 180),
      updatedAt,
      lcpChars: patched.lcpChars,
      lcsChars: patched.lcsChars,
    };
    rec.versions.push(entry);
    if (rec.versions.length > capVersions) {
      rec.versions.splice(0, rec.versions.length - capVersions);
    }
    return {
      ok: true,
      docKey: rec.docKey,
      version: entry.version,
      rootId: entry.rootId,
      hash61: entry.hashHex,
      length: entry.length,
      height: entry.height,
      deduplicated: false,
      changed: true,
      lcpChars: entry.lcpChars,
      lcsChars: entry.lcsChars,
      updatedAt: entry.updatedAt,
    };
  }

  function resolveVersionEntry(rec, versionOrRoot) {
    if (!rec || !rec.versions.length) return null;
    if (versionOrRoot === undefined || versionOrRoot === null || versionOrRoot === '' || versionOrRoot === 'latest') {
      return rec.versions[rec.versions.length - 1];
    }
    if (versionOrRoot === 'base' || versionOrRoot === 'first') {
      return rec.versions[0];
    }
    const asNum = Number(versionOrRoot);
    if (Number.isFinite(asNum)) {
      return rec.versions.find(v => v.version === asNum) || null;
    }
    return rec.versions.find(v => v.rootId === String(versionOrRoot)) || null;
  }

  function getVersionText(docKey, versionOrRoot = 'latest') {
    const rec = docs.get(String(docKey || '').trim());
    const entry = resolveVersionEntry(rec, versionOrRoot);
    if (!entry) return null;
    return {
      ...entry,
      docKey: rec.docKey,
      content: toText(store, entry.rootId),
    };
  }

  function listVersions(docKey) {
    const rec = docs.get(String(docKey || '').trim());
    if (!rec) return [];
    return rec.versions.map(v => ({
      version: v.version,
      rootId: v.rootId,
      hash61: v.hashHex,
      length: v.length,
      height: v.height,
      source: v.source,
      reason: v.reason,
      updatedAt: v.updatedAt,
      lcpChars: v.lcpChars,
      lcsChars: v.lcsChars,
    }));
  }

  function equalsVersions(docKey, verA, verB) {
    const rec = docs.get(String(docKey || '').trim());
    const a = resolveVersionEntry(rec, verA);
    const b = resolveVersionEntry(rec, verB);
    if (!a || !b) return false;
    return feavlEquals(store, a.rootId, store, b.rootId);
  }

  function lceBetweenVersions(docKey, verA, posA, verB, posB) {
    const rec = docs.get(String(docKey || '').trim());
    const a = resolveVersionEntry(rec, verA);
    const b = resolveVersionEntry(rec, verB);
    if (!a || !b) return 0;
    return feavlLce(store, a.rootId, posA, b.rootId, posB);
  }

  function diffVersions(docKey, fromVersion = 'base', toVersion = 'latest', opts = {}) {
    const rec = docs.get(String(docKey || '').trim());
    if (!rec || !rec.versions.length) {
      return { ok: false, error: `No FeAVL revision history for "${docKey}".` };
    }
    const a = resolveVersionEntry(rec, fromVersion);
    const b = resolveVersionEntry(rec, toVersion);
    if (!a || !b) {
      return { ok: false, error: `Requested version(s) not found for "${docKey}".` };
    }
    const diff = computeFeavlLineDiff(store, a.rootId, b.rootId, {
      filePath: rec.docKey,
      contextLines: opts.contextLines ?? 3,
    });
    return {
      ok: true,
      docKey: rec.docKey,
      fromVersion: a.version,
      toVersion: b.version,
      fromHash61: a.hashHex,
      toHash61: b.hashHex,
      ...diff,
    };
  }

  function exportDocGrammar(docKey) {
    const rec = docs.get(String(docKey || '').trim());
    if (!rec) return null;
    const snap = exportFeavlGrammarSnapshot(
      store,
      rec.versions.map(v => v.rootId)
    );
    return {
      docKey: rec.docKey,
      versions: listVersions(rec.docKey),
      snapshot: snap,
    };
  }

  function getStats(docKey = '') {
    const cleanKey = String(docKey || '').trim();
    const targetRecs = cleanKey ? (docs.has(cleanKey) ? [docs.get(cleanKey)] : []) : Array.from(docs.values());
    let totalVersions = 0;
    let logicalBytes = 0;
    let dedupedCommits = 0;
    const rootIds = [];
    for (const r of targetRecs) {
      totalVersions += r.versions.length;
      dedupedCommits += r.dedupedCommits;
      for (const v of r.versions) {
        logicalBytes += v.length;
        if (v.rootId) rootIds.push(v.rootId);
      }
    }
    const snap = exportFeavlGrammarSnapshot(store, rootIds);
    const compressedBytes = JSON.stringify(snap).length;
    const compressionRatio = compressedBytes > 0 ? Number((logicalBytes / compressedBytes).toFixed(2)) : 1;
    return {
      engine: 'feavl-avl-grammar-v1',
      trackedDocs: targetRecs.length,
      totalVersions,
      dedupedCommits,
      logicalBytes,
      compressedBytes,
      compressionRatio,
      uniqueLeaves: snap.leaves.length,
      uniqueRules: snap.rules.length,
      internMetrics: store.getInternMetrics(),
    };
  }

  function hydrateDocGrammar(payload) {
    if (!payload || typeof payload !== 'object' || !payload.docKey) return false;
    const cleanKey = String(payload.docKey).trim();
    if (!cleanKey) return false;
    const { idMap } = hydrateFeavlGrammarSnapshot(payload.snapshot, store);
    const rec = ensureDoc(cleanKey);
    const rawVersions = Array.isArray(payload.versions) ? payload.versions : [];
    const hydrated = [];
    let maxVer = 0;
    for (const v of rawVersions) {
      const verNum = Number(v?.version || 0);
      const mappedRoot = idMap.get(String(v?.rootId || '')) || '';
      if (!verNum || (!mappedRoot && Number(v?.length || 0) > 0)) continue;
      if (verNum > maxVer) maxVer = verNum;
      const node = mappedRoot ? getFeavlNode(store, mappedRoot) : null;
      hydrated.push({
        version: verNum,
        rootId: mappedRoot,
        hashHex: String(v?.hash61 || (node ? node.hashHex : '0000000000000000')),
        length: node ? node.length : Number(v?.length || 0),
        height: node ? node.height : Number(v?.height || 0),
        source: String(v?.source || 'hydrated').slice(0, 64),
        reason: String(v?.reason || '').slice(0, 180),
        updatedAt: String(v?.updatedAt || ''),
        lcpChars: Number(v?.lcpChars || 0),
        lcsChars: Number(v?.lcsChars || 0),
      });
    }
    hydrated.sort((a, b) => a.version - b.version);
    rec.versions = hydrated.slice(-capVersions);
    rec.nextVersion = Math.max(rec.nextVersion, maxVer + 1);
    return true;
  }

  return {
    store,
    commitVersion,
    getVersionText,
    listVersions,
    equalsVersions,
    lceBetweenVersions,
    diffVersions,
    exportDocGrammar,
    hydrateDocGrammar,
    getStats,
    hasDoc(docKey) {
      return docs.has(String(docKey || '').trim());
    },
    listDocKeys() {
      return Array.from(docs.keys());
    },
    clearDocs() {
      docs.clear();
    },
  };
}

/**
 * SQL-backed FeAVL persistent document revision store (works with both
 * Express `wrapNodeSqlite` and Cloudflare Durable Object `wrapDoSqlite`).
 */
export function createSqlFeavlDocRevisionStore({ sql, maxVersionsPerDoc = 32 } = {}) {
  const capVersions = Math.max(4, Math.min(128, Number(maxVersionsPerDoc) || 32));
  const mem = createFeavlDocHistoryStore({ maxVersionsPerDoc: capVersions });
  let tableReady = false;

  function ensureTable() {
    if (tableReady) return;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS workspace_doc_revisions (
        doc_key TEXT NOT NULL,
        version INTEGER NOT NULL,
        root_id TEXT NOT NULL DEFAULT '',
        hash61 TEXT NOT NULL DEFAULT '',
        content_bytes INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'doc_write',
        reason TEXT NOT NULL DEFAULT '',
        grammar_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (doc_key, version)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_doc_rev_key ON workspace_doc_revisions(doc_key, version DESC);
    `);
    tableReady = true;
  }

  function ensureDocHydrated(docKey) {
    const cleanKey = String(docKey || '').trim();
    if (!cleanKey) return false;
    if (mem.hasDoc(cleanKey)) return true;
    ensureTable();
    const rows = sql.all(
      'SELECT doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version DESC LIMIT 1',
      cleanKey
    );
    if (rows.length && rows[0]?.grammar_json) {
      try {
        const parsed = JSON.parse(String(rows[0].grammar_json));
        if (parsed && parsed.docKey && parsed.snapshot) {
          return mem.hydrateDocGrammar(parsed);
        }
      } catch {}
    }
    try {
      const docRow = sql.get('SELECT content, updated_at FROM workspace_docs WHERE key_path = ?', cleanKey);
      if (docRow && typeof docRow.content === 'string') {
        commitDoc({
          keyPath: cleanKey,
          content: docRow.content,
          source: 'workspace_docs_seed',
          reason: 'Initial snapshot from workspace_docs',
          updatedAt: String(docRow.updated_at || new Date().toISOString()),
          updateWorkspaceDocs: false,
        });
        return true;
      }
    } catch {}
    return false;
  }

  function commitDoc({
    keyPath = '',
    content = '',
    source = 'doc_write',
    reason = '',
    updatedAt = new Date().toISOString(),
    updateWorkspaceDocs = true,
  } = {}) {
    const cleanKey = String(keyPath || '').trim();
    if (!cleanKey) return { ok: false, error: 'keyPath is required' };
    ensureTable();
    ensureDocHydrated(cleanKey);

    const text = String(content ?? '');
    const rev = mem.commitVersion(cleanKey, text, { source, reason, updatedAt });

    if (updateWorkspaceDocs) {
      try {
        sql.run(
          'INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at',
          cleanKey,
          text,
          rev.updatedAt
        );
      } catch {}
    }

    if (!rev.deduplicated) {
      const exported = mem.exportDocGrammar(cleanKey);
      const grammarJson = JSON.stringify(exported || {});
      sql.run(
        'INSERT INTO workspace_doc_revisions (doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(doc_key, version) DO UPDATE SET root_id=excluded.root_id, hash61=excluded.hash61, content_bytes=excluded.content_bytes, source=excluded.source, reason=excluded.reason, grammar_json=excluded.grammar_json, updated_at=excluded.updated_at',
        cleanKey,
        rev.version,
        rev.rootId,
        rev.hash61,
        rev.length,
        String(source || 'doc_write').slice(0, 64),
        String(reason || '').slice(0, 180),
        grammarJson,
        rev.updatedAt
      );
      const minKeepVersion = rev.version - capVersions + 1;
      if (minKeepVersion > 1) {
        sql.run('DELETE FROM workspace_doc_revisions WHERE doc_key = ? AND version < ?', cleanKey, minKeepVersion);
      }
    }

    return {
      ...rev,
      stats: mem.getStats(cleanKey),
    };
  }

  function listHistory(keyPath = '') {
    ensureTable();
    const cleanKey = String(keyPath || '').trim();
    if (cleanKey) {
      ensureDocHydrated(cleanKey);
      return {
        ok: true,
        docKey: cleanKey,
        versions: mem.listVersions(cleanKey),
        stats: mem.getStats(cleanKey),
      };
    }
    const distinctRows = sql.all('SELECT DISTINCT doc_key FROM workspace_doc_revisions ORDER BY doc_key ASC');
    for (const r of distinctRows) {
      if (r?.doc_key) ensureDocHydrated(String(r.doc_key));
    }
    const docsList = mem.listDocKeys().map(dk => {
      const versions = mem.listVersions(dk);
      const latest = versions[versions.length - 1] || null;
      return {
        docKey: dk,
        versionCount: versions.length,
        latestVersion: latest?.version || 0,
        hash61: latest?.hash61 || '',
        length: latest?.length || 0,
        updatedAt: latest?.updatedAt || '',
      };
    });
    return {
      ok: true,
      docs: docsList,
      stats: mem.getStats(),
    };
  }

  function diffVersions(keyPath = '', fromVersion = 'base', toVersion = 'latest', opts = {}) {
    ensureTable();
    const cleanKey = String(keyPath || '').trim();
    if (!cleanKey) return { ok: false, error: 'keyPath is required' };
    ensureDocHydrated(cleanKey);
    return mem.diffVersions(cleanKey, fromVersion, toVersion, opts);
  }

  function getDocAtVersion(keyPath = '', version = 'latest') {
    ensureTable();
    const cleanKey = String(keyPath || '').trim();
    if (!cleanKey) return null;
    ensureDocHydrated(cleanKey);
    return mem.getVersionText(cleanKey, version);
  }

  function resetMemoryCache() {
    tableReady = false;
    mem.clearDocs();
  }

  return {
    mem,
    ensureTable,
    commitDoc,
    listHistory,
    diffVersions,
    getDocAtVersion,
    resetMemoryCache,
    getStats(keyPath = '') {
      ensureTable();
      if (keyPath) ensureDocHydrated(keyPath);
      else {
        const distinctRows = sql.all('SELECT DISTINCT doc_key FROM workspace_doc_revisions ORDER BY doc_key ASC');
        for (const r of distinctRows) {
          if (r?.doc_key) ensureDocHydrated(String(r.doc_key));
        }
      }
      return mem.getStats(keyPath);
    },
  };
}

