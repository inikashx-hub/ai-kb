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
function mod61(v) {
    let x = v % MOD61;
    if (x < 0n)
        x += MOD61;
    return x;
}
const powCache = new Map([[0, 1n], [1, BASE61]]);
export function powBase61(exp = 0) {
    const n = Math.max(0, Math.floor(Number(exp) || 0));
    if (powCache.has(n))
        return powCache.get(n);
    let result = 1n;
    let base = BASE61;
    let e = BigInt(n);
    while (e > 0n) {
        if ((e & 1n) === 1n)
            result = mulMod61(result, base);
        e >>= 1n;
        if (e > 0n)
            base = mulMod61(base, base);
    }
    if (powCache.size < 2048)
        powCache.set(n, result);
    return result;
}
export function formatHash61Hex(h) {
    let bi = 0n;
    if (typeof h === 'bigint') {
        bi = h;
    }
    else if (typeof h === 'number') {
        bi = Number.isFinite(h) ? BigInt(Math.trunc(h)) : 0n;
    }
    else if (typeof h === 'string') {
        const s = h.trim();
        if (!s) {
            bi = 0n;
        }
        else if (/^0x[0-9a-f]+$/i.test(s)) {
            bi = BigInt(s);
        }
        else if (/^[0-9a-f]{16}$/i.test(s) || (/^[0-9a-f]+$/i.test(s) && /[a-f]/i.test(s))) {
            bi = BigInt(`0x${s}`);
        }
        else if (/^-?[0-9]+$/.test(s)) {
            bi = BigInt(s);
        }
    }
    return mod61(bi).toString(16).padStart(16, '0');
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
function parseSafeHashBig(rawHash, rawHashBig) {
    if (rawHashBig !== undefined && rawHashBig !== null && rawHashBig !== '') {
        try {
            return typeof rawHashBig === 'bigint' ? rawHashBig : BigInt(String(rawHashBig));
        }
        catch {
            return null;
        }
    }
    const s = String(rawHash ?? '').trim().replace(/^0x/i, '');
    if (!s || !/^[0-9a-f]+$/i.test(s))
        return null;
    return BigInt(`0x${s}`);
}
export function createRopeStore(initialNodes = null) {
    const nodes = new Map();
    const normalizeNode = (n) => {
        if (!n || typeof n !== 'object')
            return null;
        if (n.hashBig === undefined && n.hash) {
            const parsed = parseSafeHashBig(n.hash);
            if (parsed === null)
                return null;
            return { ...n, hashBig: parsed };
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
function redactOversizedBinaryForHash(value) {
    if (value === null || value === undefined || typeof value !== 'object')
        return value;
    if (Array.isArray(value))
        return value.map(redactOversizedBinaryForHash);
    if (typeof value.mimeType === 'string' && typeof value.data === 'string' && value.data.length > 1024) {
        return {
            mimeType: value.mimeType,
            dataLength: value.data.length,
            dataSample: `${value.data.slice(0, 128)}:${value.data.slice(-128)}`,
        };
    }
    const out = {};
    for (const k of Object.keys(value)) {
        out[k] = redactOversizedBinaryForHash(value[k]);
    }
    return out;
}
function makeLeafNode(store, item) {
    const itemJson = canonicalStringify(redactOversizedBinaryForHash(item));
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
export function sliceRope(store, rootHash = '', start = 0, end) {
    if (!rootHash)
        return '';
    const root = store.get(rootHash);
    if (!root)
        return '';
    const len = root.leafCount;
    const startNum = Number(start);
    const rawStart = Number.isFinite(startNum) ? Math.trunc(startNum) : 0;
    const s = Math.max(0, rawStart < 0 ? len + rawStart : rawStart);
    let e;
    if (end === undefined || end === null || end === Infinity) {
        e = len;
    }
    else {
        const endNum = Number(end);
        const rawEnd = Number.isFinite(endNum) ? Math.trunc(endNum) : len;
        e = Math.max(0, Math.min(len, rawEnd < 0 ? len + rawEnd : rawEnd));
    }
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
    let invalidNodeCount = 0;
    for (const raw of nodesList) {
        if (!raw || !raw.hash)
            continue;
        const hashBig = parseSafeHashBig(raw.hash, raw.hashBig);
        if (hashBig === null) {
            invalidNodeCount += 1;
            continue;
        }
        targetStore.set(raw.hash, {
            ...raw,
            hashBig,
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
        ...(invalidNodeCount > 0 ? { invalidNodeCount } : {}),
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
// ============================================================================
// FEAVL document revision store (consolidated in hashrope.ts)
// ============================================================================
/**
 * FeAVL (Versioned Content-Addressed Document Revision Store) backed by HashRope.
 * Pure runtime-agnostic implementations for both in-memory sandbox histories
 * (`createFeavlDocHistoryStore`) and SQLite/DO persisted histories
 * (`createSqlFeavlDocRevisionStore`).
 */
function splitLines(text = '') {
    const s = String(text ?? '');
    if (!s)
        return [];
    const lines = s.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}
function computeLineDiff(oldText = '', newText = '', fromLabel = '1', toLabel = '2') {
    const a = splitLines(oldText);
    const b = splitLines(newText);
    const n = a.length;
    const m = b.length;
    // Guard huge files from quadratic DP blowup
    if (n * m > 400_000) {
        let additions = 0;
        let deletions = 0;
        const diffLines = [`--- v${fromLabel}`, `+++ v${toLabel}`];
        const maxLen = Math.max(n, m);
        for (let i = 0; i < maxLen; i += 1) {
            if (i < n && i < m && a[i] === b[i]) {
                diffLines.push(` ${a[i]}`);
            }
            else {
                if (i < n) {
                    deletions += 1;
                    diffLines.push(`-${a[i]}`);
                }
                if (i < m) {
                    additions += 1;
                    diffLines.push(`+${b[i]}`);
                }
            }
        }
        return { additions, deletions, rawDiff: diffLines.join('\n') };
    }
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            if (a[i] === b[j])
                dp[i][j] = dp[i + 1][j + 1] + 1;
            else
                dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
    }
    const diffLines = [`--- v${fromLabel}`, `+++ v${toLabel}`];
    let i = 0;
    let j = 0;
    let additions = 0;
    let deletions = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            diffLines.push(` ${a[i]}`);
            i += 1;
            j += 1;
        }
        else if (dp[i + 1][j] >= dp[i][j + 1]) {
            diffLines.push(`-${a[i]}`);
            deletions += 1;
            i += 1;
        }
        else {
            diffLines.push(`+${b[j]}`);
            additions += 1;
            j += 1;
        }
    }
    while (i < n) {
        diffLines.push(`-${a[i]}`);
        deletions += 1;
        i += 1;
    }
    while (j < m) {
        diffLines.push(`+${b[j]}`);
        additions += 1;
        j += 1;
    }
    return {
        additions,
        deletions,
        rawDiff: diffLines.join('\n'),
    };
}
function resolveVersionIndex(versions, ref) {
    if (!versions.length)
        return -1;
    const s = String(ref ?? '').trim().toLowerCase();
    if (!s || s === 'latest' || s === 'head')
        return versions.length - 1;
    if (s === 'base' || s === 'first' || s === 'root')
        return 0;
    if (s === 'prev' || s === 'previous')
        return Math.max(0, versions.length - 2);
    if (/^v?\d+$/.test(s)) {
        const num = Number.parseInt(s.replace(/^v/, ''), 10);
        const byVer = versions.findIndex(v => Number(v.version) === num);
        if (byVer >= 0)
            return byVer;
        if (num >= 0 && num < versions.length)
            return num;
    }
    return versions.findIndex(v => v.rootId === ref || v.hash61 === ref);
}
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8ByteLength = (text) => (textEncoder ? textEncoder.encode(String(text ?? '')).byteLength : String(text ?? '').length);
export function createFeavlDocHistoryStore({ maxVersionsPerDoc = 40 } = {}) {
    const maxKeep = Math.max(2, Math.min(200, Number(maxVersionsPerDoc) || 40));
    const ropeStore = createRopeStore();
    const docs = new Map();
    const hasDoc = (keyPath) => {
        const key = String(keyPath || '').trim();
        const rec = docs.get(key);
        return Boolean(rec && rec.versions.length > 0);
    };
    const commitVersion = (keyPath, content = '', { source = 'write', reason = '', updatedAt = new Date().toISOString(), } = {}) => {
        const key = String(keyPath || '').trim();
        if (!key)
            throw new Error('keyPath is required');
        const text = String(content ?? '');
        const lines = splitLines(text);
        const rootHash = fromArrayToRope(ropeStore, lines);
        const rootId = rootHash || '0000000000000000';
        const hash61 = rootId;
        let doc = docs.get(key);
        if (!doc) {
            doc = { nextVer: 1, versions: [] };
            docs.set(key, doc);
        }
        const latest = doc.versions[doc.versions.length - 1];
        if (latest && latest.hash61 === hash61 && latest.content === text) {
            return {
                ok: true,
                docKey: key,
                keyPath: key,
                version: latest.version,
                rootId: latest.rootId,
                hash61: latest.hash61,
                deduplicated: true,
                updatedAt: latest.updatedAt,
            };
        }
        const version = doc.nextVer;
        doc.nextVer += 1;
        const contentBytes = utf8ByteLength(text);
        const entry = {
            version,
            rootId,
            hash61,
            content: text,
            lineCount: lines.length,
            byteLength: contentBytes,
            contentBytes,
            source: String(source || 'write').slice(0, 64),
            reason: String(reason || '').slice(0, 200),
            updatedAt: String(updatedAt || new Date().toISOString()),
        };
        doc.versions.push(entry);
        if (doc.versions.length > maxKeep) {
            doc.versions.splice(0, doc.versions.length - maxKeep);
        }
        return {
            ok: true,
            docKey: key,
            keyPath: key,
            version: entry.version,
            rootId: entry.rootId,
            hash61: entry.hash61,
            contentBytes: entry.contentBytes,
            deduplicated: false,
            updatedAt: entry.updatedAt,
        };
    };
    const listVersions = (keyPath = '') => {
        const doc = docs.get(String(keyPath || '').trim());
        if (!doc)
            return [];
        return doc.versions.map(v => ({
            version: v.version,
            rootId: v.rootId,
            hash61: v.hash61,
            lineCount: v.lineCount,
            byteLength: v.byteLength,
            contentBytes: v.contentBytes,
            source: v.source,
            reason: v.reason,
            updatedAt: v.updatedAt,
        }));
    };
    const listDocKeys = () => Array.from(docs.keys());
    const getVersionContent = (keyPath = '', ver = 'latest') => {
        const doc = docs.get(String(keyPath || '').trim());
        if (!doc || !doc.versions.length)
            return null;
        const idx = resolveVersionIndex(doc.versions, ver);
        if (idx < 0)
            return null;
        return doc.versions[idx].content;
    };
    const diffVersions = (keyPath = '', fromVer = 'base', toVer = 'latest') => {
        const key = String(keyPath || '').trim();
        const doc = docs.get(key);
        if (!doc || !doc.versions.length) {
            return { ok: false, error: `No version history found for "${key}"` };
        }
        const fromIdx = resolveVersionIndex(doc.versions, fromVer);
        const toIdx = resolveVersionIndex(doc.versions, toVer);
        if (fromIdx < 0 || toIdx < 0) {
            return { ok: false, error: `Requested version not found for "${key}"` };
        }
        const a = doc.versions[fromIdx];
        const b = doc.versions[toIdx];
        const diff = computeLineDiff(a.content, b.content, a.version, b.version);
        return {
            ok: true,
            keyPath: key,
            fromVersion: a.version,
            toVersion: b.version,
            fromHash61: a.hash61,
            toHash61: b.hash61,
            ...diff,
        };
    };
    const getStats = (keyPath = '') => {
        const key = String(keyPath || '').trim();
        if (key) {
            const doc = docs.get(key);
            return {
                docCount: doc ? 1 : 0,
                totalVersions: doc ? doc.versions.length : 0,
                latestVersion: doc?.versions[doc.versions.length - 1]?.version || 0,
                ropeNodes: ropeStore.size,
            };
        }
        let totalVersions = 0;
        for (const d of docs.values())
            totalVersions += d.versions.length;
        return {
            docCount: docs.size,
            totalVersions,
            ropeNodes: ropeStore.size,
        };
    };
    return {
        hasDoc,
        commitVersion,
        listVersions,
        listDocKeys,
        getVersionContent,
        diffVersions,
        getStats,
        getRopeArray: (rootId) => ropeToArray(ropeStore, rootId),
    };
}
function parseGrammarPayload(raw) {
    if (!raw || typeof raw !== 'string')
        return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    }
    catch {
        return {};
    }
}
export function createSqlFeavlDocRevisionStore({ sql, maxVersionsPerDoc = 40 }) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createSqlFeavlDocRevisionStore requires a valid sql adapter');
    }
    let schemaReady = false;
    const ropeStore = createRopeStore();
    const maxKeep = Math.max(2, Math.min(200, Number(maxVersionsPerDoc) || 40));
    const ensureSchema = () => {
        if (schemaReady)
            return;
        const ddl = `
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
    `;
        if (typeof sql.exec === 'function') {
            sql.exec(ddl);
        }
        else {
            sql.run(ddl);
        }
        schemaReady = true;
    };
    const resetMemoryCache = () => {
        schemaReady = false;
    };
    const commitDoc = ({ keyPath = '', docKey = '', content = '', source = 'api_doc_commit', reason = '', updatedAt = new Date().toISOString(), updateWorkspaceDocs = false, } = {}) => {
        ensureSchema();
        const key = String(keyPath || docKey || '').trim().replace(/^\/+/, '');
        if (!key)
            throw new Error('keyPath is required');
        const text = String(content ?? '');
        const lines = splitLines(text);
        const rootHash = fromArrayToRope(ropeStore, lines);
        const hash61 = rootHash || '0000000000000000';
        const contentBytes = utf8ByteLength(text);
        const latest = sql.get('SELECT version, root_id, hash61, content_bytes, grammar_json, updated_at FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version DESC LIMIT 1', key);
        const latestGrammar = parseGrammarPayload(latest?.grammar_json);
        const latestContent = typeof latestGrammar.content === 'string' ? latestGrammar.content : null;
        if (latest && latest.hash61 === hash61 && (latestContent === text || (latestContent === null && Number(latest.content_bytes || 0) === contentBytes))) {
            if (updateWorkspaceDocs) {
                try {
                    sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', key, text, String(updatedAt));
                }
                catch (err) {
                    console.warn('[feavl] workspace_docs mirror sync failed:', err instanceof Error ? err.message : String(err));
                }
            }
            return {
                ok: true,
                docKey: key,
                keyPath: key,
                version: Number(latest.version),
                rootId: String(latest.root_id || hash61),
                hash61: String(latest.hash61),
                deduplicated: true,
                contentBytes,
                updatedAt: String(latest.updated_at || updatedAt),
            };
        }
        const nextVer = (Number(latest?.version || 0)) + 1;
        const nowIso = String(updatedAt || new Date().toISOString());
        const grammarJson = JSON.stringify({
            lineCount: lines.length,
            rootId: hash61,
            content: text,
        });
        sql.run(`INSERT INTO workspace_doc_revisions (
        doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, key, nextVer, hash61, hash61, contentBytes, String(source || 'write').slice(0, 64), String(reason || '').slice(0, 200), grammarJson, nowIso);
        if (nextVer > maxKeep) {
            sql.run('DELETE FROM workspace_doc_revisions WHERE doc_key = ? AND version <= ?', key, nextVer - maxKeep);
        }
        if (updateWorkspaceDocs) {
            try {
                sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', key, text, nowIso);
            }
            catch (err) {
                console.warn('[feavl] workspace_docs mirror sync failed:', err instanceof Error ? err.message : String(err));
            }
        }
        return {
            ok: true,
            docKey: key,
            keyPath: key,
            version: nextVer,
            rootId: hash61,
            hash61,
            contentBytes,
            deduplicated: false,
            updatedAt: nowIso,
        };
    };
    const listVersions = (keyPath = '') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        if (!key)
            return [];
        return sql
            .all('SELECT version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version ASC', key)
            .map((r) => {
            const g = parseGrammarPayload(r.grammar_json);
            return {
                version: Number(r.version),
                rootId: String(r.root_id || r.hash61),
                hash61: String(r.hash61),
                source: String(r.source || ''),
                reason: String(r.reason || ''),
                lineCount: Number(g.lineCount || 0),
                byteLength: Number(r.content_bytes || 0),
                contentBytes: Number(r.content_bytes || 0),
                updatedAt: String(r.updated_at || ''),
            };
        });
    };
    const getStats = () => {
        ensureSchema();
        const docRow = sql.get('SELECT COUNT(DISTINCT doc_key) AS docs, COUNT(*) AS vers FROM workspace_doc_revisions');
        return {
            docCount: Number(docRow?.docs || 0),
            totalVersions: Number(docRow?.vers || 0),
        };
    };
    const listHistory = (keyPath = '') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        if (key) {
            return {
                ok: true,
                keyPath: key,
                versions: listVersions(key),
                stats: getStats(),
            };
        }
        const docKeys = sql
            .all('SELECT doc_key, MAX(version) AS latest_version, MAX(updated_at) AS updated_at FROM workspace_doc_revisions GROUP BY doc_key ORDER BY updated_at DESC LIMIT 100')
            .map((r) => ({
            keyPath: r.doc_key,
            docKey: r.doc_key,
            latestVersion: Number(r.latest_version || 0),
            updatedAt: String(r.updated_at || ''),
        }));
        return {
            ok: true,
            docs: docKeys,
            stats: getStats(),
        };
    };
    const diffVersions = (keyPath = '', fromVer = 'base', toVer = 'latest') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        const rows = sql.all('SELECT version, root_id, hash61, grammar_json FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version ASC', key);
        if (!rows.length) {
            return { ok: false, error: `No FeAVL revision history found for "${key}"` };
        }
        const mapped = rows.map((r) => {
            const g = parseGrammarPayload(r.grammar_json);
            return {
                version: Number(r.version),
                hash61: String(r.hash61),
                rootId: String(r.root_id || r.hash61),
                content: String(g.content || ''),
            };
        });
        const fromIdx = resolveVersionIndex(mapped, fromVer);
        const toIdx = resolveVersionIndex(mapped, toVer);
        if (fromIdx < 0 || toIdx < 0) {
            return { ok: false, error: `Requested FeAVL versions not found for "${key}"` };
        }
        const a = mapped[fromIdx];
        const b = mapped[toIdx];
        const diff = computeLineDiff(a.content, b.content, a.version, b.version);
        return {
            ok: true,
            keyPath: key,
            fromVersion: a.version,
            toVersion: b.version,
            fromHash61: a.hash61,
            toHash61: b.hash61,
            ...diff,
        };
    };
    return {
        ensureSchema,
        resetMemoryCache,
        commitDoc,
        listVersions,
        listHistory,
        diffVersions,
        getStats,
    };
}
//# sourceMappingURL=hashrope.js.map