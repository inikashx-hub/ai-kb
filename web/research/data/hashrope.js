/**
 * Pure runtime-agnostic Content-Addressed 61-bit Mersenne HashRope Store.
 * Zero Node/DOM globals — runs identically on Browser, Cloudflare Workers, and Node.js.
 */
export const MOD61 = (1n << 61n) - 1n;
export const BASE61 = 1315423911n;
export function addMod61(a, b) {
    const sum = BigInt(a) + BigInt(b);
    const res = (sum & MOD61) + (sum >> 61n);
    return res >= MOD61 ? res - MOD61 : res;
}
export function mulMod61(a, b) {
    const prod = BigInt(a) * BigInt(b);
    const res = (prod & MOD61) + (prod >> 61n);
    return res >= MOD61 ? res - MOD61 : res;
}
const powCache = new Map([[0, 1n], [1, BASE61]]);
export function powBase61(exp = 0) {
    const n = Math.max(0, Math.floor(Number(exp) || 0));
    if (powCache.has(n))
        return powCache.get(n);
    let result = 1n;
    let base = BASE61;
    let e = n;
    while (e > 0) {
        if (e & 1)
            result = mulMod61(result, base);
        e >>= 1;
        if (e > 0)
            base = mulMod61(base, base);
    }
    if (powCache.size < 2048)
        powCache.set(n, result);
    return result;
}
export function formatHash61Hex(h) {
    const bi = typeof h === 'bigint' ? (h & MOD61) : BigInt(h || 0) & MOD61;
    return bi.toString(16).padStart(16, '0');
}
export function canonicalStringify(value) {
    if (value === null || value === undefined)
        return 'null';
    const t = typeof value;
    if (t === 'number')
        return Number.isFinite(value) ? String(value) : 'null';
    if (t === 'boolean' || t === 'string')
        return JSON.stringify(value);
    if (t === 'bigint')
        return JSON.stringify(value.toString());
    if (Array.isArray(value)) {
        return `[${value.map(v => canonicalStringify(v)).join(',')}]`;
    }
    if (t === 'object') {
        const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
        return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
    }
    return 'null';
}
export function hashString61(str = '') {
    const s = String(str ?? '');
    let h = 0n;
    for (let i = 0; i < s.length; i += 1) {
        h = addMod61(mulMod61(h, BASE61), BigInt(s.charCodeAt(i) + 1));
    }
    return h === 0n && s.length > 0 ? 1n : h;
}
export function formatBytesCompact(bytes = 0) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024)
        return `${Math.round(n)} B`;
    if (n < 1024 * 1024)
        return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024)
        return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
export function createRopeStore(initialNodes = null) {
    const nodes = new Map();
    const normalizeNode = (n) => {
        if (!n || typeof n !== 'object')
            return null;
        if (n.hashBig === undefined && n.hash) {
            return { ...n, hashBig: BigInt('0x' + String(n.hash)) };
        }
        return n;
    };
    if (initialNodes) {
        if (Array.isArray(initialNodes)) {
            for (const n of initialNodes) {
                if (n && n.hash) {
                    const norm = normalizeNode(n);
                    if (norm)
                        nodes.set(String(n.hash), norm);
                }
            }
        }
        else if (typeof initialNodes === 'object') {
            const iter = initialNodes instanceof Map ? initialNodes.entries() : Object.entries(initialNodes);
            for (const [k, v] of iter) {
                if (k && v) {
                    const norm = normalizeNode(v);
                    if (norm)
                        nodes.set(String(k), norm);
                }
            }
        }
    }
    return {
        get: (h) => nodes.get(String(h || '')),
        set: (h, node) => {
            if (h && node) {
                const norm = normalizeNode(node);
                if (norm)
                    nodes.set(String(h), norm);
            }
            return nodes;
        },
        has: (h) => nodes.has(String(h || '')),
        delete: (h) => nodes.delete(String(h || '')),
        clear: () => nodes.clear(),
        get size() {
            return nodes.size;
        },
        entries: () => nodes.entries(),
        keys: () => nodes.keys(),
        values: () => nodes.values(),
    };
}
function makeLeafNode(store, item) {
    const itemJson = canonicalStringify(item);
    const byteLength = itemJson.length;
    const tokenEst = Math.max(1, Math.ceil(byteLength / 4));
    const rawHash = hashString61(`L:${itemJson}`);
    const hex = formatHash61Hex(rawHash);
    const existing = store.get(hex);
    if (existing)
        return existing;
    const node = {
        kind: 'leaf',
        hash: hex,
        hashBig: rawHash,
        prefixHash: hex,
        subtreeHash: hex,
        leftHash: '',
        rightHash: '',
        byteLength,
        tokenEst,
        leafCount: 1,
        height: 1,
        item,
    };
    store.set(hex, node);
    return node;
}
function makeBranchNode(store, leftNode, rightNode) {
    const combinedMod = addMod61(mulMod61(leftNode.hashBig, powBase61(rightNode.leafCount)), rightNode.hashBig);
    const taggedMod = addMod61(mulMod61(combinedMod, 31n), BigInt(leftNode.leafCount + rightNode.leafCount));
    const hex = formatHash61Hex(taggedMod);
    const existing = store.get(hex);
    if (existing)
        return existing;
    const node = {
        kind: 'branch',
        hash: hex,
        hashBig: taggedMod,
        prefixHash: hex,
        subtreeHash: hex,
        leftHash: leftNode.hash,
        rightHash: rightNode.hash,
        byteLength: leftNode.byteLength + rightNode.byteLength,
        tokenEst: leftNode.tokenEst + rightNode.tokenEst,
        leafCount: leftNode.leafCount + rightNode.leafCount,
        height: Math.max(leftNode.height, rightNode.height) + 1,
    };
    store.set(hex, node);
    return node;
}
function buildBalancedRange(store, nodesList, start, end) {
    const len = end - start;
    if (len <= 0)
        return null;
    if (len === 1)
        return nodesList[start];
    const mid = start + Math.floor(len / 2);
    const left = buildBalancedRange(store, nodesList, start, mid);
    const right = buildBalancedRange(store, nodesList, mid, end);
    return makeBranchNode(store, left, right);
}
export function fromArrayToRope(store, items = []) {
    const list = Array.isArray(items) ? items : Array.from(items || []);
    if (!list.length)
        return '';
    const leaves = list.map(item => makeLeafNode(store, item));
    const root = buildBalancedRange(store, leaves, 0, leaves.length);
    return root ? root.hash : '';
}
function balanceConcat(store, leftNode, rightNode) {
    if (!leftNode)
        return rightNode;
    if (!rightNode)
        return leftNode;
    if (leftNode.height > rightNode.height + 2 && leftNode.kind === 'branch') {
        const ll = store.get(leftNode.leftHash);
        const lr = store.get(leftNode.rightHash);
        if (ll && lr) {
            const mergedRight = balanceConcat(store, lr, rightNode);
            return balanceConcat(store, ll, mergedRight);
        }
    }
    if (rightNode.height > leftNode.height + 2 && rightNode.kind === 'branch') {
        const rl = store.get(rightNode.leftHash);
        const rr = store.get(rightNode.rightHash);
        if (rl && rr) {
            const mergedLeft = balanceConcat(store, leftNode, rl);
            return balanceConcat(store, mergedLeft, rr);
        }
    }
    return makeBranchNode(store, leftNode, rightNode);
}
export function concatRopes(store, leftHash = '', rightHash = '') {
    if (!leftHash)
        return String(rightHash || '');
    if (!rightHash)
        return String(leftHash || '');
    const leftNode = store.get(leftHash);
    const rightNode = store.get(rightHash);
    if (!leftNode)
        return String(rightHash || '');
    if (!rightNode)
        return String(leftHash || '');
    return balanceConcat(store, leftNode, rightNode).hash;
}
export function appendRopeItem(store, rootHash = '', item) {
    const leaf = makeLeafNode(store, item);
    if (!rootHash)
        return leaf.hash;
    return concatRopes(store, rootHash, leaf.hash);
}
export function ropeToArray(store, rootHash = '') {
    if (!rootHash)
        return [];
    const root = store.get(rootHash);
    if (!root)
        return [];
    const out = [];
    const stack = [root];
    while (stack.length) {
        const cur = stack.pop();
        if (!cur)
            continue;
        if (cur.kind === 'leaf') {
            out.push(cur.item);
        }
        else {
            const right = store.get(cur.rightHash);
            const left = store.get(cur.leftHash);
            if (right)
                stack.push(right);
            if (left)
                stack.push(left);
        }
    }
    return out;
}
function makeSplitPair(leftHash = '', rightHash = '') {
    const pair = [String(leftHash || ''), String(rightHash || '')];
    pair.leftHash = pair[0];
    pair.rightHash = pair[1];
    return pair;
}
export function splitRope(store, rootHash = '', index = 0) {
    if (!rootHash)
        return makeSplitPair('', '');
    const root = store.get(rootHash);
    if (!root)
        return makeSplitPair('', '');
    const idx = Math.max(0, Math.floor(Number(index) || 0));
    if (idx <= 0)
        return makeSplitPair('', root.hash);
    if (idx >= root.leafCount)
        return makeSplitPair(root.hash, '');
    if (root.kind === 'leaf')
        return makeSplitPair('', root.hash);
    const left = store.get(root.leftHash);
    const right = store.get(root.rightHash);
    if (!left || !right)
        return makeSplitPair('', root.hash);
    if (idx === left.leafCount)
        return makeSplitPair(left.hash, right.hash);
    if (idx < left.leafCount) {
        const [ll, lr] = splitRope(store, left.hash, idx);
        return makeSplitPair(ll, concatRopes(store, lr, right.hash));
    }
    const [rl, rr] = splitRope(store, right.hash, idx - left.leafCount);
    return makeSplitPair(concatRopes(store, left.hash, rl), rr);
}
export function sliceRope(store, rootHash = '', start = 0, end = Infinity) {
    if (!rootHash)
        return '';
    const root = store.get(rootHash);
    if (!root)
        return '';
    const len = root.leafCount;
    const s = Math.max(0, start < 0 ? len + start : Math.floor(Number(start) || 0));
    const e = end === Infinity ? len : Math.min(len, end < 0 ? len + end : Math.floor(Number(end) || len));
    if (s >= e)
        return '';
    if (s === 0 && e >= len)
        return root.hash;
    const [, right] = splitRope(store, root.hash, s);
    const [mid] = splitRope(store, right, e - s);
    return mid;
}
export function commonPrefixLength(storeA, rootHashA = '', storeB, rootHashB = '') {
    if (!rootHashA || !rootHashB)
        return 0;
    const arrA = ropeToArray(storeA, rootHashA);
    const arrB = ropeToArray(storeB || storeA, rootHashB);
    const minLen = Math.min(arrA.length, arrB.length);
    let i = 0;
    while (i < minLen) {
        if (canonicalStringify(arrA[i]) !== canonicalStringify(arrB[i]))
            break;
        i += 1;
    }
    return i;
}
export function collectReachableHashes(store, rootHash = '') {
    const seen = new Set();
    if (!rootHash)
        return seen;
    const stack = [String(rootHash)];
    while (stack.length) {
        const h = stack.pop();
        if (!h || seen.has(h))
            continue;
        const node = store.get(h);
        if (!node)
            continue;
        seen.add(h);
        if (node.kind === 'branch') {
            if (node.leftHash)
                stack.push(node.leftHash);
            if (node.rightHash)
                stack.push(node.rightHash);
        }
    }
    return seen;
}
export function exportRopeDelta(store, rootHash = '', knownHashesOrOpts = null) {
    const isOptsObj = knownHashesOrOpts &&
        typeof knownHashesOrOpts === 'object' &&
        !(knownHashesOrOpts instanceof Set) &&
        !Array.isArray(knownHashesOrOpts);
    const rawKnown = isOptsObj ? knownHashesOrOpts.knownHashes : knownHashesOrOpts;
    const includeLeafPayloads = isOptsObj ? knownHashesOrOpts.includeLeafPayloads !== false : true;
    const known = rawKnown instanceof Set ? rawKnown : new Set(Array.isArray(rawKnown) ? rawKnown : []);
    const reachable = collectReachableHashes(store, rootHash);
    const nodes = [];
    for (const h of reachable) {
        if (known.has(h))
            continue;
        const node = store.get(h);
        if (!node)
            continue;
        nodes.push({
            kind: node.kind,
            hash: node.hash,
            prefixHash: node.prefixHash,
            subtreeHash: node.subtreeHash,
            leftHash: node.leftHash || '',
            rightHash: node.rightHash || '',
            byteLength: node.byteLength,
            tokenEst: node.tokenEst,
            leafCount: node.leafCount,
            height: node.height,
            ...(node.kind === 'leaf' && includeLeafPayloads ? { item: node.item } : {}),
        });
    }
    return { rootHash: String(rootHash || ''), nodes };
}
export function hydrateRopeFromSnapshot(arg1 = {}, arg2 = null) {
    const isLegacyTwoArg = arg2 !== null && arg2 !== undefined;
    const opts = isLegacyTwoArg
        ? {
            store: arg1,
            rootHash: arg2?.rootHash || '',
            ropeNodes: arg2?.nodes || arg2?.ropeNodes || null,
            fallbackArray: arg2?.fallbackArray || [],
        }
        : (arg1 && typeof arg1 === 'object' ? arg1 : {});
    const targetStore = opts.store || createRopeStore();
    const rawNodes = opts.ropeNodes;
    const nodesList = Array.isArray(rawNodes)
        ? rawNodes
        : rawNodes && typeof rawNodes === 'object'
            ? Object.values(rawNodes)
            : [];
    for (const raw of nodesList) {
        if (!raw || !raw.hash)
            continue;
        targetStore.set(raw.hash, {
            ...raw,
            hashBig: raw.hashBig !== undefined ? BigInt(raw.hashBig) : BigInt('0x' + String(raw.hash)),
        });
    }
    let effectiveRoot = String(opts.rootHash || '');
    let items = effectiveRoot && targetStore.get(effectiveRoot) ? ropeToArray(targetStore, effectiveRoot) : [];
    let source = items.length > 0 ? 'hashrope' : 'empty';
    if (items.length === 0 && Array.isArray(opts.fallbackArray) && opts.fallbackArray.length > 0) {
        items = opts.fallbackArray.slice();
        effectiveRoot = fromArrayToRope(targetStore, items);
        source = 'fallback';
    }
    if (isLegacyTwoArg) {
        return effectiveRoot;
    }
    return {
        items,
        rootHash: effectiveRoot,
        store: targetStore,
        source,
        stats: computeRopeStats(targetStore, effectiveRoot, { mode: 'dual_write' }),
    };
}
export function computeRopeStats(store, rootHash = '', { parentRootHash = '', parentStore = null, mode = 'dual_write', } = {}) {
    const root = rootHash ? store.get(rootHash) : null;
    if (!root) {
        return {
            prefixHash: '',
            subtreeHash: '',
            parentPrefixHash: parentRootHash ? String(parentRootHash) : '',
            totalTurns: 0,
            byteLength: 0,
            tokenEst: 0,
            height: 0,
            uniqueNodes: 0,
            uniqueLeaves: 0,
            totalLogicalNodes: 0,
            sharedNodes: 0,
            sharedPrefixTurns: 0,
            dedupedBytes: 0,
            mode,
        };
    }
    const reachable = collectReachableHashes(store, rootHash);
    let uniqueLeaves = 0;
    let uniqueBytes = 0;
    for (const h of reachable) {
        const n = store.get(h);
        if (n?.kind === 'leaf') {
            uniqueLeaves += 1;
            uniqueBytes += n.byteLength || 0;
        }
    }
    const effectiveParentStore = parentStore || store;
    const parentReachable = parentRootHash ? collectReachableHashes(effectiveParentStore, parentRootHash) : new Set();
    let sharedNodes = 0;
    if (parentReachable.size > 0) {
        for (const h of reachable) {
            if (parentReachable.has(h))
                sharedNodes += 1;
        }
    }
    const sharedPrefixTurns = parentRootHash ? commonPrefixLength(effectiveParentStore, parentRootHash, store, rootHash) : 0;
    const dedupedBytes = Math.max(0, (root.byteLength || 0) - uniqueBytes);
    return {
        prefixHash: root.prefixHash || root.hash,
        subtreeHash: root.subtreeHash || root.hash,
        parentPrefixHash: parentRootHash ? String(parentRootHash) : '',
        totalTurns: root.leafCount || 0,
        byteLength: root.byteLength || 0,
        tokenEst: root.tokenEst || 0,
        height: root.height || 0,
        uniqueNodes: reachable.size,
        uniqueLeaves,
        totalLogicalNodes: Math.max(reachable.size, (root.leafCount || 0) * 2 - 1),
        sharedNodes,
        sharedPrefixTurns,
        dedupedBytes,
        mode,
    };
}
//# sourceMappingURL=hashrope.js.map