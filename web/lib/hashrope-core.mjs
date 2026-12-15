/**
 * Hashrope Persistent Context & Branching Engine
 *
 * Weight-balanced persistent binary rope with exact 61-bit Mersenne-prime
 * polynomial subtree hashing (`p = 2^61 - 1`) for:
 * - O(log n) persistent append, concat, split, and slice without deep cloning
 * - O(log n) compositional subtree & prefix hash verification
 * - O(log n) common-prefix detection across branched threads & checkpoints
 * - Content-addressed structural deduplication via `RopeStore`
 */

export const HASHROPE_MERSENNE_PRIME = (1n << 61n) - 1n;
export const HASHROPE_BASE = 1315423911n;
export const HASHROPE_WEIGHT_RATIO = 3;
export const HASHROPE_BALANCE_GAMMA = 2;

const BASE_POW_CACHE = new Map([[0, 1n], [1, HASHROPE_BASE]]);
let MAX_POW_CACHED = 1;

export function addMod61(a, b) {
  const s = a + b;
  return s >= HASHROPE_MERSENNE_PRIME ? s - HASHROPE_MERSENNE_PRIME : s;
}

export function subMod61(a, b) {
  return a >= b ? a - b : HASHROPE_MERSENNE_PRIME - (b - a);
}

export function mulMod61(a, b) {
  return (a * b) % HASHROPE_MERSENNE_PRIME;
}

export function powBase61(exp) {
  const n = Math.max(0, Math.floor(Number(exp) || 0));
  const cached = BASE_POW_CACHE.get(n);
  if (cached !== undefined) return cached;
  if (n <= MAX_POW_CACHED + 64) {
    let cur = BASE_POW_CACHE.get(MAX_POW_CACHED);
    for (let i = MAX_POW_CACHED + 1; i <= n; i++) {
      cur = mulMod61(cur, HASHROPE_BASE);
      BASE_POW_CACHE.set(i, cur);
    }
    MAX_POW_CACHED = n;
    return cur;
  }
  let result = 1n;
  let base = HASHROPE_BASE;
  let e = n;
  while (e > 0) {
    if (e & 1) result = mulMod61(result, base);
    base = mulMod61(base, base);
    e >>= 1;
  }
  if (BASE_POW_CACHE.size < 4096) {
    BASE_POW_CACHE.set(n, result);
  }
  return result;
}

export function hashString61(input = '') {
  const str = String(input ?? '');
  let h = 1n;
  for (let i = 0; i < str.length; i++) {
    const code = BigInt(str.charCodeAt(i) + 1);
    h = addMod61(mulMod61(h, HASHROPE_BASE), code);
  }
  const lenMix = BigInt((str.length >>> 0) + 1);
  h = addMod61(mulMod61(h, HASHROPE_BASE), lenMix);
  return h === 0n ? 1n : h;
}

export function hashString32(input = '') {
  const str = String(input ?? '');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function formatHash61Hex(h) {
  const v = typeof h === 'bigint' ? h : BigInt(h || 0);
  const clamped = ((v % HASHROPE_MERSENNE_PRIME) + HASHROPE_MERSENNE_PRIME) % HASHROPE_MERSENNE_PRIME;
  return clamped.toString(16).padStart(16, '0');
}

export function parseHash61Hex(hex) {
  if (typeof hex === 'bigint') return hex;
  const clean = String(hex || '').replace(/^0x/i, '').trim();
  if (!clean) return 0n;
  try {
    return BigInt(`0x${clean}`);
  } catch {
    return 0n;
  }
}

export function canonicalStringify(value, { maxStringLen = 200_000, maxDepth = 12 } = {}, depth = 0) {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (t === 'bigint') return JSON.stringify(value.toString());
  if (t === 'string') {
    const clipped = value.length > maxStringLen ? value.slice(0, maxStringLen) : value;
    return JSON.stringify(clipped);
  }
  if (depth >= maxDepth) {
    return JSON.stringify(String(value).slice(0, 512));
  }
  if (Array.isArray(value)) {
    const items = value.map(item => canonicalStringify(item, { maxStringLen, maxDepth }, depth + 1));
    return `[${items.join(',')}]`;
  }
  if (t === 'object') {
    const keys = Object.keys(value)
      .filter(k => value[k] !== undefined)
      .sort();
    const entries = [];
    for (const k of keys) {
      entries.push(`${JSON.stringify(k)}:${canonicalStringify(value[k], { maxStringLen, maxDepth }, depth + 1)}`);
    }
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(String(value).slice(0, 512));
}

function normalizePartsForHash(parts = []) {
  if (!Array.isArray(parts)) return [];
  return parts.map(p => {
    if (!p || typeof p !== 'object') return {};
    const out = {};
    if (typeof p.text === 'string') out.text = p.text;
    if (p.functionCall) out.functionCall = p.functionCall;
    if (p.functionResponse) out.functionResponse = p.functionResponse;
    if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
    if (p.thought !== undefined) out.thought = p.thought;
    if (p.inlineData) out.inlineData = p.inlineData;
    return out;
  });
}

/**
 * Produce a canonical structural object for hashing conversation turns or study-chat
 * nodes. Ephemeral per-fork link IDs (`id`, `parentId`, `activeChildId`, `isStreaming`)
 * are stripped so identical prefix content across branches/forks shares the same hash.
 */
export function canonicalizeTurnForHash(item = {}) {
  if (!item || typeof item !== 'object') return { text: String(item ?? '') };
  if (Array.isArray(item.parts)) {
    return {
      role: String(item.role || 'user'),
      parts: normalizePartsForHash(item.parts),
    };
  }
  const out = {
    role: String(item.role || 'user'),
    text: String(item.text || ''),
  };
  if (item.isError) out.isError = true;
  if (item.fallbackPrompt) out.fallbackPrompt = String(item.fallbackPrompt);
  if (Array.isArray(item.sources) && item.sources.length) {
    out.sources = item.sources.map(s => (s && typeof s === 'object' ? s : { value: String(s || '') }));
  }
  if (Array.isArray(item.toolCalls) && item.toolCalls.length) {
    out.toolCalls = item.toolCalls.map(t => (t && typeof t === 'object' ? t : { value: String(t || '') }));
  }
  return out;
}

export function estimatePayloadBytes(item = {}) {
  try {
    return JSON.stringify(canonicalizeTurnForHash(item)).length;
  } catch {
    return String(item ?? '').length || 64;
  }
}

export function estimatePayloadTokens(item = {}) {
  if (!item || typeof item !== 'object') {
    const s = String(item ?? '');
    return s ? Math.max(1, Math.ceil(s.length / 3.8)) : 0;
  }
  if (Array.isArray(item.parts)) {
    let tokens = 12;
    for (const part of item.parts) {
      if (!part || typeof part !== 'object') continue;
      if (typeof part.text === 'string') {
        tokens += part.text ? Math.max(1, Math.ceil(part.text.length / 3.8)) : 0;
      } else {
        tokens += Math.max(12, Math.ceil(estimatePayloadBytes(part) / 3.8));
      }
    }
    return tokens;
  }
  const textLen = String(item.text || '').length;
  const extraBytes = (Array.isArray(item.sources) ? estimatePayloadBytes(item.sources) : 0)
    + (Array.isArray(item.toolCalls) ? estimatePayloadBytes(item.toolCalls) : 0);
  return 10 + Math.ceil((textLen + extraBytes) / 3.8);
}

function clonePayloadShallow(item) {
  if (!item || typeof item !== 'object') return item;
  if (Array.isArray(item.parts)) {
    return {
      role: String(item.role || 'user'),
      parts: item.parts.map(p => (p && typeof p === 'object' ? { ...p } : {})),
    };
  }
  return {
    ...item,
    ...(Array.isArray(item.sources) ? { sources: item.sources.map(s => (s && typeof s === 'object' ? { ...s } : s)) } : {}),
    ...(Array.isArray(item.toolCalls) ? { toolCalls: item.toolCalls.map(t => (t && typeof t === 'object' ? { ...t } : t)) } : {}),
  };
}

/**
 * Content-addressed node store for persistent Hashrope nodes.
 * Tracks structural deduplication hits and deduplicated bytes across appends & forks.
 */
export function createRopeStore(initialNodes = null) {
  const nodes = new Map();
  let dedupHits = 0;
  let dedupedBytes = 0;

  const store = {
    nodes,
    get(hash) {
      return hash ? nodes.get(String(hash)) || null : null;
    },
    has(hash) {
      return Boolean(hash && nodes.has(String(hash)));
    },
    set(node, { trackDedup = true } = {}) {
      if (!node || !node.hash) return null;
      const existing = nodes.get(node.hash);
      if (existing) {
        if (trackDedup) {
          dedupHits += 1;
          dedupedBytes += Math.max(0, Number(node.byteLength || 0));
        }
        if (!existing.payload && node.payload) {
          const upgraded = { ...existing, payload: node.payload };
          nodes.set(node.hash, upgraded);
          return upgraded;
        }
        return existing;
      }
      nodes.set(node.hash, node);
      return node;
    },
    recordDedup(bytes = 0) {
      dedupHits += 1;
      dedupedBytes += Math.max(0, Number(bytes) || 0);
    },
    getMetrics() {
      return {
        nodeCount: nodes.size,
        dedupHits,
        dedupedBytes,
      };
    },
    size() {
      return nodes.size;
    },
    prune(keepRoots = []) {
      const roots = Array.isArray(keepRoots) ? keepRoots.filter(Boolean) : [];
      const reachable = new Set();
      for (const r of roots) {
        for (const h of collectReachableHashes(store, r)) {
          reachable.add(h);
        }
      }
      let removed = 0;
      for (const key of Array.from(nodes.keys())) {
        if (!reachable.has(key)) {
          nodes.delete(key);
          removed += 1;
        }
      }
      return { kept: reachable.size, removed };
    },
  };

  if (initialNodes) {
    const entries = initialNodes instanceof Map
      ? Array.from(initialNodes.values())
      : Array.isArray(initialNodes)
      ? initialNodes
      : typeof initialNodes === 'object'
      ? Object.values(initialNodes)
      : [];
    // Insert leaves first, then branches by height so lookups work consistently
    const sorted = entries
      .filter(n => n && typeof n === 'object' && n.hash)
      .sort((a, b) => Number(a.height || 1) - Number(b.height || 1));
    for (const node of sorted) {
      store.set(node, { trackDedup: false });
    }
  }

  return store;
}

function getSubtreeHashBig(node) {
  if (!node) return 0n;
  if (typeof node.subtreeHashBig === 'bigint') return node.subtreeHashBig;
  const parsed = parseHash61Hex(node.subtreeHash);
  node.subtreeHashBig = parsed;
  return parsed;
}

export function makeLeaf(store, item, { refId = '', storePayload = true } = {}) {
  const canonical = canonicalizeTurnForHash(item);
  const canonicalText = canonicalStringify(canonical);
  const h61 = hashString61(canonicalText);
  const h32 = hashString32(canonicalText);
  const subtreeHash = formatHash61Hex(h61);
  const byteLength = Math.max(2, estimatePayloadBytes(item));
  const tokenEst = Math.max(1, estimatePayloadTokens(item));
  const hash = `hl_${subtreeHash}_${h32}_${byteLength}`;

  const existing = store.get(hash);
  if (existing) {
    store.recordDedup(byteLength);
    if (storePayload && !existing.payload && item) {
      return store.set({ ...existing, payload: clonePayloadShallow(item) }, { trackDedup: false });
    }
    return existing.hash;
  }

  const node = {
    kind: 'leaf',
    hash,
    subtreeHash,
    canonicalSig: h32,
    turnCount: 1,
    height: 1,
    byteLength,
    tokenEst,
    ...(refId ? { refId: String(refId) } : {}),
    ...(storePayload ? { payload: clonePayloadShallow(item) } : {}),
  };
  Object.defineProperty(node, 'subtreeHashBig', {
    value: h61,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  store.set(node, { trackDedup: false });
  return node.hash;
}

function makeBranch(store, leftHash, rightHash) {
  if (!leftHash) return rightHash || '';
  if (!rightHash) return leftHash || '';
  const left = store.get(leftHash);
  const right = store.get(rightHash);
  if (!left) return rightHash;
  if (!right) return leftHash;

  const hLeft = getSubtreeHashBig(left);
  const hRight = getSubtreeHashBig(right);
  const combinedBig = addMod61(mulMod61(hLeft, powBase61(right.turnCount)), hRight);
  const subtreeHash = formatHash61Hex(combinedBig);
  const turnCount = left.turnCount + right.turnCount;
  const byteLength = left.byteLength + right.byteLength;
  const tokenEst = left.tokenEst + right.tokenEst;
  const height = 1 + Math.max(left.height || 1, right.height || 1);
  const hash = `hb_${subtreeHash}_${turnCount}_${byteLength}_${hashString32(`${left.hash}|${right.hash}`)}`;

  const existing = store.get(hash);
  if (existing) {
    store.recordDedup(0);
    return existing.hash;
  }

  const branch = {
    kind: 'branch',
    hash,
    leftHash: left.hash,
    rightHash: right.hash,
    subtreeHash,
    turnCount,
    height,
    byteLength,
    tokenEst,
  };
  Object.defineProperty(branch, 'subtreeHashBig', {
    value: combinedBig,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  store.set(branch, { trackDedup: false });
  return branch.hash;
}

function isHeavy(aCount, bCount) {
  return aCount > bCount * HASHROPE_WEIGHT_RATIO;
}

function balanceNode(store, leftHash, rightHash) {
  const left = store.get(leftHash);
  const right = store.get(rightHash);
  if (!left) return rightHash || '';
  if (!right) return leftHash || '';

  if (isHeavy(left.turnCount, right.turnCount) && left.kind === 'branch') {
    const ll = store.get(left.leftHash);
    const lr = store.get(left.rightHash);
    if (ll && lr) {
      if (lr.turnCount < HASHROPE_BALANCE_GAMMA * ll.turnCount) {
        // Single right rotation
        const newRight = makeBranch(store, lr.hash, right.hash);
        return makeBranch(store, ll.hash, newRight);
      }
      // Double rotation (rotate left child left, then right)
      if (lr.kind === 'branch') {
        const lrl = store.get(lr.leftHash);
        const lrr = store.get(lr.rightHash);
        if (lrl && lrr) {
          const newLeft = makeBranch(store, ll.hash, lrl.hash);
          const newRight = makeBranch(store, lrr.hash, right.hash);
          return makeBranch(store, newLeft, newRight);
        }
      }
    }
  } else if (isHeavy(right.turnCount, left.turnCount) && right.kind === 'branch') {
    const rl = store.get(right.leftHash);
    const rr = store.get(right.rightHash);
    if (rl && rr) {
      if (rl.turnCount < HASHROPE_BALANCE_GAMMA * rr.turnCount) {
        // Single left rotation
        const newLeft = makeBranch(store, left.hash, rl.hash);
        return makeBranch(store, newLeft, rr.hash);
      }
      // Double rotation (rotate right child right, then left)
      if (rl.kind === 'branch') {
        const rll = store.get(rl.leftHash);
        const rlr = store.get(rl.rightHash);
        if (rll && rlr) {
          const newLeft = makeBranch(store, left.hash, rll.hash);
          const newRight = makeBranch(store, rlr.hash, rr.hash);
          return makeBranch(store, newLeft, newRight);
        }
      }
    }
  }

  return makeBranch(store, left.hash, right.hash);
}

/**
 * Persistent weight-balanced join in O(log n) worst-case time.
 */
export function joinRopes(store, leftHash, rightHash) {
  if (!leftHash) return rightHash || '';
  if (!rightHash) return leftHash || '';
  const left = store.get(leftHash);
  const right = store.get(rightHash);
  if (!left) return rightHash;
  if (!right) return leftHash;

  if (isHeavy(left.turnCount, right.turnCount) && left.kind === 'branch') {
    const newRight = joinRopes(store, left.rightHash, right.hash);
    return balanceNode(store, left.leftHash, newRight);
  }
  if (isHeavy(right.turnCount, left.turnCount) && right.kind === 'branch') {
    const newLeft = joinRopes(store, left.hash, right.leftHash);
    return balanceNode(store, newLeft, right.rightHash);
  }
  return balanceNode(store, left.hash, right.hash);
}

export function concatRopes(store, hashA, hashB) {
  return joinRopes(store, hashA, hashB);
}

export function splitRope(store, rootHash, index) {
  if (!rootHash) return { leftHash: '', rightHash: '' };
  const node = store.get(rootHash);
  if (!node) return { leftHash: '', rightHash: '' };

  const idx = Math.floor(Number(index) || 0);
  if (idx <= 0) return { leftHash: '', rightHash: node.hash };
  if (idx >= node.turnCount) return { leftHash: node.hash, rightHash: '' };

  if (node.kind === 'leaf') {
    return idx <= 0 ? { leftHash: '', rightHash: node.hash } : { leftHash: node.hash, rightHash: '' };
  }

  const left = store.get(node.leftHash);
  const leftCount = left ? left.turnCount : 0;
  if (idx < leftCount) {
    const res = splitRope(store, node.leftHash, idx);
    return {
      leftHash: res.leftHash,
      rightHash: joinRopes(store, res.rightHash, node.rightHash),
    };
  }
  if (idx === leftCount) {
    return {
      leftHash: node.leftHash,
      rightHash: node.rightHash,
    };
  }
  const res = splitRope(store, node.rightHash, idx - leftCount);
  return {
    leftHash: joinRopes(store, node.leftHash, res.leftHash),
    rightHash: res.rightHash,
  };
}

export function sliceRope(store, rootHash, start = 0, end = Infinity) {
  if (!rootHash) return '';
  const node = store.get(rootHash);
  if (!node) return '';
  const s = Math.max(0, Math.floor(Number(start) || 0));
  const e = end === Infinity ? node.turnCount : Math.min(node.turnCount, Math.floor(Number(end) || 0));
  if (s >= e || s >= node.turnCount || e <= 0) return '';
  if (s === 0 && e === node.turnCount) return node.hash;
  if (s === 0) {
    return splitRope(store, node.hash, e).leftHash;
  }
  if (e === node.turnCount) {
    return splitRope(store, node.hash, s).rightHash;
  }
  const { rightHash } = splitRope(store, node.hash, s);
  return splitRope(store, rightHash, e - s).leftHash;
}

export function appendRopeItem(store, rootHash, item, opts = {}) {
  const leafHash = makeLeaf(store, item, opts);
  return joinRopes(store, rootHash || '', leafHash);
}

export function prependRopeItem(store, rootHash, item, opts = {}) {
  const leafHash = makeLeaf(store, item, opts);
  return joinRopes(store, leafHash, rootHash || '');
}

export function fromArrayToRope(store, items = [], opts = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return '';
  const refIds = Array.isArray(opts.refIds) ? opts.refIds : null;

  const buildRange = (lo, hi) => {
    if (lo >= hi) return '';
    if (hi - lo === 1) {
      const refId = refIds ? String(refIds[lo] || '') : String(list[lo]?.id || '');
      return makeLeaf(store, list[lo], {
        refId,
        storePayload: opts.storePayload !== false,
      });
    }
    const mid = (lo + hi) >> 1;
    const leftHash = buildRange(lo, mid);
    const rightHash = buildRange(mid, hi);
    return makeBranch(store, leftHash, rightHash);
  };

  return buildRange(0, list.length);
}

export function getRopeItemAt(store, rootHash, index) {
  let curHash = rootHash;
  let idx = Math.floor(Number(index) || 0);
  if (!curHash || idx < 0) return null;
  while (curHash) {
    const node = store.get(curHash);
    if (!node || idx >= node.turnCount) return null;
    if (node.kind === 'leaf') {
      return node.payload ? clonePayloadShallow(node.payload) : null;
    }
    const left = store.get(node.leftHash);
    const leftCount = left ? left.turnCount : 0;
    if (idx < leftCount) {
      curHash = node.leftHash;
    } else {
      idx -= leftCount;
      curHash = node.rightHash;
    }
  }
  return null;
}

export function* iterateRope(store, rootHash) {
  if (!rootHash) return;
  const stack = [rootHash];
  while (stack.length > 0) {
    const h = stack.pop();
    const node = store.get(h);
    if (!node) continue;
    if (node.kind === 'leaf') {
      yield node.payload ? clonePayloadShallow(node.payload) : { role: 'user', parts: [] };
    } else {
      if (node.rightHash) stack.push(node.rightHash);
      if (node.leftHash) stack.push(node.leftHash);
    }
  }
}

export function ropeToArray(store, rootHash) {
  const out = [];
  for (const item of iterateRope(store, rootHash)) {
    out.push(item);
  }
  return out;
}

/**
 * Compute exact 61-bit Mersenne polynomial hash of the prefix [0, count) in O(log n)
 * without allocating any new rope nodes.
 */
export function prefixHash61(store, rootHash, count) {
  if (!rootHash) return 0n;
  const root = store.get(rootHash);
  if (!root) return 0n;
  const k = Math.max(0, Math.min(root.turnCount, Math.floor(Number(count) || 0)));
  if (k === 0) return 0n;
  if (k === root.turnCount) return getSubtreeHashBig(root);

  const recur = (nodeHash, take) => {
    if (!nodeHash || take <= 0) return 0n;
    const node = store.get(nodeHash);
    if (!node) return 0n;
    if (take >= node.turnCount) return getSubtreeHashBig(node);
    if (node.kind === 'leaf') return getSubtreeHashBig(node);
    const left = store.get(node.leftHash);
    const leftCount = left ? left.turnCount : 0;
    if (take <= leftCount) {
      return recur(node.leftHash, take);
    }
    const rightTake = take - leftCount;
    const hLeft = left ? getSubtreeHashBig(left) : 0n;
    const hRight = recur(node.rightHash, rightTake);
    return addMod61(mulMod61(hLeft, powBase61(rightTake)), hRight);
  };

  return recur(rootHash, k);
}

/**
 * Compute exact 61-bit Mersenne polynomial hash of slice [start, end) in O(log n).
 */
export function sliceHash61(store, rootHash, start = 0, end = Infinity) {
  if (!rootHash) return 0n;
  const root = store.get(rootHash);
  if (!root) return 0n;
  const s = Math.max(0, Math.floor(Number(start) || 0));
  const e = end === Infinity ? root.turnCount : Math.min(root.turnCount, Math.floor(Number(end) || 0));
  if (s >= e) return 0n;
  if (s === 0) return prefixHash61(store, rootHash, e);
  const pEnd = prefixHash61(store, rootHash, e);
  const pStart = prefixHash61(store, rootHash, s);
  return subMod61(pEnd, mulMod61(pStart, powBase61(e - s)));
}

export function ropesEqual(storeA, rootA, storeB, rootB) {
  if (!rootA && !rootB) return true;
  if (!rootA || !rootB) return false;
  if (rootA === rootB) return true;
  const nodeA = storeA.get(rootA);
  const nodeB = storeB.get(rootB);
  if (!nodeA || !nodeB) return false;
  return nodeA.turnCount === nodeB.turnCount && nodeA.subtreeHash === nodeB.subtreeHash;
}

/**
 * Find the longest shared prefix length between two Hashropes.
 * Uses structural subtree-hash short-circuiting (O(log n) on forks) and falls back
 * to O(log^2 n) binary search via `prefixHash61` when tree topologies differ.
 */
export function commonPrefixLength(storeA, rootA, storeB, rootB) {
  if (!rootA || !rootB) return 0;
  const nodeA = storeA.get(rootA);
  const nodeB = storeB.get(rootB);
  if (!nodeA || !nodeB) return 0;
  if (nodeA.turnCount === nodeB.turnCount && nodeA.subtreeHash === nodeB.subtreeHash) {
    return nodeA.turnCount;
  }

  // Structural lockstep descent when left subtrees match exactly
  if (nodeA.kind === 'branch' && nodeB.kind === 'branch') {
    const leftA = storeA.get(nodeA.leftHash);
    const leftB = storeB.get(nodeB.leftHash);
    if (leftA && leftB && leftA.turnCount === leftB.turnCount && leftA.subtreeHash === leftB.subtreeHash) {
      return leftA.turnCount + commonPrefixLength(storeA, nodeA.rightHash, storeB, nodeB.rightHash);
    }
  }

  // General O(log^2 n) binary search for arbitrary tree shapes
  let lo = 0;
  let hi = Math.min(nodeA.turnCount, nodeB.turnCount);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (prefixHash61(storeA, rootA, mid) === prefixHash61(storeB, rootB, mid)) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function collectReachableHashes(store, rootHash) {
  const seen = new Set();
  if (!rootHash) return seen;
  const stack = [rootHash];
  while (stack.length > 0) {
    const h = stack.pop();
    if (!h || seen.has(h)) continue;
    const node = store.get(h);
    if (!node) continue;
    seen.add(h);
    if (node.kind === 'branch') {
      if (node.leftHash) stack.push(node.leftHash);
      if (node.rightHash) stack.push(node.rightHash);
    }
  }
  return seen;
}

/**
 * Export minimal content-addressed delta of reachable nodes not yet present in `knownHashes`.
 */
export function exportRopeDelta(
  store,
  rootHash,
  { knownHashes = null, includeLeafPayloads = true } = {}
) {
  if (!rootHash) return { rootHash: '', nodes: {} };
  const known = knownHashes instanceof Set
    ? knownHashes
    : Array.isArray(knownHashes)
    ? new Set(knownHashes)
    : null;
  const reachable = collectReachableHashes(store, rootHash);
  const deltaNodes = {};
  for (const h of reachable) {
    if (known && known.has(h)) continue;
    const node = store.get(h);
    if (!node) continue;
    if (node.kind === 'leaf') {
      deltaNodes[h] = {
        kind: 'leaf',
        hash: node.hash,
        subtreeHash: node.subtreeHash,
        canonicalSig: node.canonicalSig,
        turnCount: 1,
        height: 1,
        byteLength: node.byteLength,
        tokenEst: node.tokenEst,
        ...(node.refId ? { refId: node.refId } : {}),
        ...(includeLeafPayloads && node.payload ? { payload: clonePayloadShallow(node.payload) } : {}),
      };
    } else {
      deltaNodes[h] = {
        kind: 'branch',
        hash: node.hash,
        leftHash: node.leftHash,
        rightHash: node.rightHash,
        subtreeHash: node.subtreeHash,
        turnCount: node.turnCount,
        height: node.height,
        byteLength: node.byteLength,
        tokenEst: node.tokenEst,
      };
    }
  }
  return {
    rootHash: String(rootHash),
    nodes: deltaNodes,
  };
}

function isReachableComplete(store, rootHash, payloadResolver = null) {
  if (!rootHash) return false;
  const seen = new Set();
  const stack = [rootHash];
  while (stack.length > 0) {
    const h = stack.pop();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    const node = store.get(h);
    if (!node) return false;
    if (node.kind === 'leaf') {
      if (!node.payload && typeof payloadResolver === 'function') {
        const resolved = payloadResolver(node);
        if (resolved) {
          store.set({ ...node, payload: clonePayloadShallow(resolved) }, { trackDedup: false });
          continue;
        }
      }
      if (!node.payload) return false;
    } else {
      if (!node.leftHash || !node.rightHash) return false;
      stack.push(node.leftHash, node.rightHash);
    }
  }
  return true;
}

/**
 * Dual-write hydration: prefer `ropeRootHash` + `ropeNodes`, falling back transparently
 * to the legacy flat JSON array (`fallbackArray`) if rope nodes are incomplete or absent.
 */
export function hydrateRopeFromSnapshot({
  store = null,
  rootHash = '',
  ropeNodes = null,
  fallbackArray = [],
  payloadResolver = null,
} = {}) {
  const activeStore = store || createRopeStore();
  if (ropeNodes) {
    const entries = ropeNodes instanceof Map
      ? Array.from(ropeNodes.values())
      : Array.isArray(ropeNodes)
      ? ropeNodes
      : typeof ropeNodes === 'object'
      ? Object.values(ropeNodes)
      : [];
    const sorted = entries
      .filter(n => n && typeof n === 'object' && n.hash)
      .sort((a, b) => Number(a.height || 1) - Number(b.height || 1));
    for (const n of sorted) {
      activeStore.set(n, { trackDedup: false });
    }
  }

  const cleanRoot = String(rootHash || '');
  if (cleanRoot && isReachableComplete(activeStore, cleanRoot, payloadResolver)) {
    const items = ropeToArray(activeStore, cleanRoot);
    return {
      store: activeStore,
      rootHash: cleanRoot,
      items,
      source: 'hashrope',
      stats: computeRopeStats(activeStore, cleanRoot, { mode: 'dual_write' }),
    };
  }

  const safeFallback = Array.isArray(fallbackArray) ? fallbackArray : [];
  if (safeFallback.length > 0) {
    const rebuiltRoot = fromArrayToRope(activeStore, safeFallback);
    return {
      store: activeStore,
      rootHash: rebuiltRoot,
      items: safeFallback.map(clonePayloadShallow),
      source: 'json_fallback',
      stats: computeRopeStats(activeStore, rebuiltRoot, { mode: 'json_fallback' }),
    };
  }

  return {
    store: activeStore,
    rootHash: '',
    items: [],
    source: 'empty',
    stats: computeRopeStats(activeStore, '', { mode: cleanRoot ? 'json_fallback' : 'empty' }),
  };
}

/**
 * Compute structural metrics, subtree hash prefix, and deduplication savings for UI & telemetry.
 */
export function computeRopeStats(
  store,
  rootHash,
  { parentRootHash = '', parentStore = null, mode = 'dual_write' } = {}
) {
  const root = rootHash && store ? store.get(rootHash) : null;
  if (!root) {
    return {
      prefixHash: '00000000',
      subtreeHash: '0000000000000000',
      totalTurns: 0,
      byteLength: 0,
      tokenEst: 0,
      height: 0,
      uniqueNodes: 0,
      totalLogicalNodes: 0,
      sharedNodes: 0,
      sharedPrefixTurns: 0,
      dedupedBytes: 0,
      parentPrefixHash: '',
      mode: mode || 'empty',
    };
  }

  const reachable = collectReachableHashes(store, rootHash);
  const storeMetrics = store.getMetrics();
  let reachableLeafBytes = 0;
  let reachableUniqueLeaves = 0;
  for (const h of reachable) {
    const n = store.get(h);
    if (n && n.kind === 'leaf') {
      reachableUniqueLeaves += 1;
      reachableLeafBytes += Number(n.byteLength || 0);
    }
  }

  const pStore = parentStore || store;
  let sharedPrefixTurns = 0;
  let sharedNodes = 0;
  let parentDedupBytes = 0;
  let parentPrefixHash = '';
  if (parentRootHash && pStore.get(parentRootHash)) {
    const parentNode = pStore.get(parentRootHash);
    parentPrefixHash = String(parentNode.subtreeHash || '').slice(0, 8);
    sharedPrefixTurns = commonPrefixLength(store, rootHash, pStore, parentRootHash);
    const parentReachable = collectReachableHashes(pStore, parentRootHash);
    for (const h of reachable) {
      if (parentReachable.has(h)) {
        sharedNodes += 1;
        const n = store.get(h);
        if (n && n.kind === 'leaf') parentDedupBytes += Number(n.byteLength || 0);
      }
    }
  }

  const intraTreeDedupBytes = Math.max(0, Number(root.byteLength || 0) - reachableLeafBytes);
  const totalDedupedBytes = Math.max(
    intraTreeDedupBytes + parentDedupBytes,
    Number(storeMetrics.dedupedBytes || 0)
  );
  const totalLogicalNodes = Math.max(1, root.turnCount * 2 - 1);

  return {
    prefixHash: String(root.subtreeHash || '').slice(0, 8),
    subtreeHash: String(root.subtreeHash || ''),
    totalTurns: Number(root.turnCount || 0),
    byteLength: Number(root.byteLength || 0),
    tokenEst: Number(root.tokenEst || 0),
    height: Number(root.height || 1),
    uniqueNodes: reachable.size,
    uniqueLeaves: reachableUniqueLeaves,
    totalLogicalNodes,
    sharedNodes,
    sharedPrefixTurns,
    dedupedBytes: totalDedupedBytes,
    parentPrefixHash,
    mode: mode || 'dual_write',
  };
}

export function formatBytesCompact(bytes = 0) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}
