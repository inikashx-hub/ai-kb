/**
 * CAV-SkipList Authenticated Versioned State Index.
 * Pure runtime-agnostic deterministic Merkle + SkipList state sync & tamper-evidence
 * using shared synchronous SHA-256 primitives from security/primitives.
 */
import { canonicalCavJson, sha256HexSync } from '../security/primitives.js';
export { canonicalCavJson, sha256HexSync };
function hashLeaf(namespace, key, payloadObj) {
    return sha256HexSync(`cav-leaf-v1:${namespace}:${key}:${canonicalCavJson(payloadObj)}`);
}
function computeNamespaceRoot(entries = []) {
    const active = entries
        .filter(e => !e.deleted)
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    if (!active.length)
        return sha256HexSync('cav-ns-empty');
    let level = active.map(e => e.entryHash);
    while (level.length > 1) {
        const next = [];
        for (let i = 0; i < level.length; i += 2) {
            const l = level[i];
            const r = i + 1 < level.length ? level[i + 1] : level[i];
            next.push(sha256HexSync(`cav-node:${l}:${r}`));
        }
        level = next;
    }
    return level[0];
}
function buildMerklePathForKey(entries = [], targetKey = '') {
    const active = entries
        .filter(e => !e.deleted)
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    let idx = active.findIndex(e => e.key === targetKey);
    if (idx < 0)
        return [];
    const siblings = [];
    let level = active.map(e => e.entryHash);
    while (level.length > 1) {
        const isRight = idx % 2 === 1;
        const sibIdx = isRight ? idx - 1 : (idx + 1 < level.length ? idx + 1 : idx);
        siblings.push({ position: isRight ? 'left' : 'right', hash: level[sibIdx] });
        const next = [];
        for (let i = 0; i < level.length; i += 2) {
            const l = level[i];
            const r = i + 1 < level.length ? level[i + 1] : level[i];
            next.push(sha256HexSync(`cav-node:${l}:${r}`));
        }
        level = next;
        idx = Math.floor(idx / 2);
    }
    return siblings;
}
function computeGlobalRootFromNamespaces(nsRoots = {}) {
    const keys = Object.keys(nsRoots).sort();
    if (!keys.length)
        return sha256HexSync('cav-global-empty');
    const pairs = keys.map(k => `${k}:${nsRoots[k]}`).join('|');
    return sha256HexSync(`cav-global-v1:${pairs}`);
}
export function diffCavMerkleSummaries(localSummary = {}, remoteSummary = {}) {
    const localNs = localSummary?.namespaceRoots || {};
    const remoteNs = remoteSummary?.namespaceRoots || {};
    const allNs = Array.from(new Set([...Object.keys(localNs), ...Object.keys(remoteNs)])).sort();
    const differingNamespaces = allNs.filter(ns => localNs[ns] !== remoteNs[ns]);
    const inSync = Boolean(localSummary?.rootHash && remoteSummary?.rootHash) &&
        localSummary.rootHash === remoteSummary.rootHash &&
        differingNamespaces.length === 0;
    return {
        inSync,
        localRoot: String(localSummary?.rootHash || ''),
        remoteRoot: String(remoteSummary?.rootHash || ''),
        differingNamespaces,
    };
}
export function verifyCavMembershipProof(proof = {}, expectedRootHash = '') {
    if (!proof || !proof.namespace || !proof.key || !proof.entryHash) {
        return { valid: false, reason: 'missing_proof_fields' };
    }
    if (proof.payload !== undefined) {
        const recomputedLeaf = hashLeaf(proof.namespace, proof.key, proof.payload);
        if (recomputedLeaf !== proof.entryHash) {
            return { valid: false, reason: 'leaf_hash_mismatch' };
        }
    }
    let cur = proof.entryHash;
    const siblings = Array.isArray(proof.siblings) ? proof.siblings : [];
    for (const sib of siblings) {
        if (!sib?.hash)
            continue;
        cur = sib.position === 'left'
            ? sha256HexSync(`cav-node:${sib.hash}:${cur}`)
            : sha256HexSync(`cav-node:${cur}:${sib.hash}`);
    }
    const nsMatch = !proof.namespaceRoot || cur === proof.namespaceRoot;
    if (!nsMatch) {
        return { valid: false, reason: 'namespace_root_mismatch', computedNamespaceRoot: cur };
    }
    if (proof.namespaceRoots && typeof proof.namespaceRoots === 'object') {
        const recomputedGlobal = computeGlobalRootFromNamespaces({
            ...proof.namespaceRoots,
            [proof.namespace]: cur,
        });
        const targetRoot = expectedRootHash || proof.rootHash || '';
        if (targetRoot && recomputedGlobal !== targetRoot) {
            return { valid: false, reason: 'global_root_mismatch', computedGlobal: recomputedGlobal };
        }
    }
    return {
        valid: true,
        namespace: proof.namespace,
        key: proof.key,
        rootHash: proof.rootHash || expectedRootHash || '',
    };
}
function normalizeLiveThreadForCav(t = {}) {
    return {
        id: String(t.id || ''),
        role: String(t.role || 'worker'),
        status: String(t.status || 'idle'),
        pinned: Boolean(t.pinned),
        title: String(t.title || ''),
        nodeCount: Array.isArray(t.nodes) ? t.nodes.length : Number(t.nodeCount || 0),
        updatedAt: String(t.updatedAt || ''),
    };
}
function normalizeLiveEpisodeTaintForCav(ep = {}) {
    return {
        episodeId: String(ep.episode_id || ep.episodeId || ep.id || ''),
        taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
        taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
        sourceKind: String(ep.source_kind || ep.sourceKind || ''),
        occurredAtMs: Number(ep.occurred_at_ms || ep.occurredAtMs || 0),
    };
}
export function createSqlCavSkipListStore({ sql }) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createSqlCavSkipListStore requires a valid sql adapter');
    }
    let schemaReady = false;
    let versionCounter = 0;
    const ensureSchema = () => {
        if (schemaReady)
            return;
        const ddl = `
      CREATE TABLE IF NOT EXISTS cav_merkle_entries (
        namespace TEXT NOT NULL,
        entry_key TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        entry_hash TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        updated_at_ms INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (namespace, entry_key)
      );
      CREATE INDEX IF NOT EXISTS idx_cav_ver ON cav_merkle_entries(version ASC);
    `;
        if (typeof sql.exec === 'function')
            sql.exec(ddl);
        else
            sql.run(ddl);
        const maxRow = sql.get('SELECT MAX(version) AS mv FROM cav_merkle_entries');
        versionCounter = Number(maxRow?.mv || 0);
        schemaReady = true;
    };
    const resetMemoryCache = () => {
        schemaReady = false;
        versionCounter = 0;
    };
    const loadAllEntries = () => {
        ensureSchema();
        return sql
            .all('SELECT * FROM cav_merkle_entries ORDER BY namespace ASC, entry_key ASC')
            .map((r) => {
            let payload = null;
            try {
                payload = JSON.parse(String(r.payload_json || 'null'));
            }
            catch { }
            return {
                namespace: String(r.namespace),
                key: String(r.entry_key),
                version: Number(r.version || 1),
                entryHash: String(r.entry_hash || ''),
                payload,
                updatedAtMs: Number(r.updated_at_ms || 0),
                deleted: Boolean(r.deleted),
            };
        });
    };
    const upsertEntry = (namespace, key, payloadObj, nowMs = Date.now()) => {
        ensureSchema();
        const ns = String(namespace || '').trim().toLowerCase();
        const k = String(key || '').trim();
        if (!ns || !k)
            return false;
        const nextHash = hashLeaf(ns, k, payloadObj);
        const existing = sql.get('SELECT entry_hash, deleted FROM cav_merkle_entries WHERE namespace = ? AND entry_key = ?', ns, k);
        if (existing && !existing.deleted && existing.entry_hash === nextHash) {
            return false;
        }
        versionCounter += 1;
        sql.run(`INSERT INTO cav_merkle_entries (
        namespace, entry_key, version, entry_hash, payload_json, updated_at_ms, deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(namespace, entry_key) DO UPDATE SET
        version=excluded.version,
        entry_hash=excluded.entry_hash,
        payload_json=excluded.payload_json,
        updated_at_ms=excluded.updated_at_ms,
        deleted=0`, ns, k, versionCounter, nextHash, canonicalCavJson(payloadObj), Math.trunc(Number(nowMs) || Date.now()));
        return true;
    };
    const removeEntry = (namespace, key, { nowIso = '' } = {}) => {
        ensureSchema();
        const ns = String(namespace || '').trim().toLowerCase();
        const k = String(key || '').trim();
        const existing = sql.get('SELECT deleted FROM cav_merkle_entries WHERE namespace = ? AND entry_key = ?', ns, k);
        if (!existing || existing.deleted)
            return false;
        versionCounter += 1;
        const nowMs = nowIso ? (Date.parse(nowIso) || Date.now()) : Date.now();
        sql.run('UPDATE cav_merkle_entries SET deleted = 1, version = ?, updated_at_ms = ? WHERE namespace = ? AND entry_key = ?', versionCounter, nowMs, ns, k);
        return true;
    };
    const getMerkleState = () => {
        const all = loadAllEntries().filter((e) => !e.deleted);
        const byNs = new Map();
        let maxVer = 0;
        let maxTs = 0;
        for (const e of all) {
            if (e.version > maxVer)
                maxVer = e.version;
            if (e.updatedAtMs > maxTs)
                maxTs = e.updatedAtMs;
            if (!byNs.has(e.namespace))
                byNs.set(e.namespace, []);
            byNs.get(e.namespace).push(e);
        }
        const namespaceRoots = {};
        for (const [ns, list] of byNs.entries()) {
            namespaceRoots[ns] = computeNamespaceRoot(list);
        }
        const rootHash = computeGlobalRootFromNamespaces(namespaceRoots);
        return {
            ok: true,
            rootHash,
            version: maxVer || versionCounter,
            entryCount: all.length,
            namespaceRoots,
            updatedAtMs: maxTs,
        };
    };
    const recordStandingRulesAndAudit = ({ rules = null, auditLog = null, nowMs = Date.now() } = {}) => {
        let changed = 0;
        if (Array.isArray(rules)) {
            for (const r of rules) {
                if (!r?.id)
                    continue;
                if (upsertEntry('standing_rules', String(r.id), r, nowMs))
                    changed += 1;
            }
        }
        if (Array.isArray(auditLog)) {
            for (const a of auditLog) {
                const key = String(a?.id || `${a?.ruleId || 'rule'}:${a?.tsMs || a?.createdAt || '0'}`);
                if (upsertEntry('standing_audit', key, a, nowMs))
                    changed += 1;
            }
        }
        return { changed };
    };
    const recordTaintStatus = ({ workspaceId = 'default', taintState = null, episodes = null, nowMs = Date.now(), } = {}) => {
        let changed = 0;
        if (taintState && typeof taintState === 'object') {
            const wsKey = `workspace:${String(workspaceId || 'default').trim() || 'default'}`;
            const normTaint = {
                workspaceTainted: Boolean(taintState.workspaceTainted),
                files: taintState.files || {},
                taintReasons: Array.isArray(taintState.taintReasons) ? taintState.taintReasons : [],
            };
            if (upsertEntry('taint_status', wsKey, normTaint, nowMs))
                changed += 1;
        }
        if (Array.isArray(episodes)) {
            for (const ep of episodes) {
                const norm = normalizeLiveEpisodeTaintForCav(ep);
                if (!norm.episodeId)
                    continue;
                if (upsertEntry('taint_status', `episode:${norm.episodeId}`, norm, nowMs))
                    changed += 1;
            }
        }
        return { changed };
    };
    const syncFromLiveState = ({ threads = null, kgEpisodes = null, standingRules = null, standingAudit = null, workspaceId = 'default', workspaceTaint = null, nowMs = Date.now(), } = {}) => {
        let changed = 0;
        if (Array.isArray(threads)) {
            for (const t of threads) {
                if (!t?.id)
                    continue;
                if (upsertEntry('threads', String(t.id), normalizeLiveThreadForCav(t), nowMs))
                    changed += 1;
            }
        }
        if (Array.isArray(kgEpisodes) || workspaceTaint) {
            const r = recordTaintStatus({ workspaceId, taintState: workspaceTaint, episodes: kgEpisodes, nowMs });
            changed += r.changed;
        }
        if (Array.isArray(standingRules) || Array.isArray(standingAudit)) {
            const r = recordStandingRulesAndAudit({ rules: standingRules, auditLog: standingAudit, nowMs });
            changed += r.changed;
        }
        return { ok: true, changed };
    };
    const getProof = (namespace, key) => {
        const state = getMerkleState();
        const ns = String(namespace || '').trim().toLowerCase();
        const k = String(key || '').trim();
        const all = loadAllEntries().filter((e) => e.namespace === ns && !e.deleted);
        const entry = all.find((e) => e.key === k);
        if (!entry) {
            return { ok: false, error: `Entry ${ns}:${k} not found`, rootHash: state.rootHash };
        }
        return {
            ok: true,
            namespace: ns,
            key: k,
            version: entry.version,
            entryHash: entry.entryHash,
            payload: entry.payload,
            siblings: buildMerklePathForKey(all, k),
            namespaceRoot: state.namespaceRoots[ns] || '',
            namespaceRoots: state.namespaceRoots,
            rootHash: state.rootHash,
        };
    };
    const getDeltaSince = (sinceVersion = 0, { namespaces = null, limit = 500, includeProofs = false } = {}) => {
        ensureSchema();
        const minVer = Math.max(0, Number(sinceVersion) || 0);
        const maxRows = Math.max(1, Math.min(2000, Number(limit) || 500));
        const nsSet = Array.isArray(namespaces) && namespaces.length ? new Set(namespaces) : null;
        const state = getMerkleState();
        const all = loadAllEntries();
        const byNsActive = new Map();
        if (includeProofs) {
            for (const e of all) {
                if (e.deleted)
                    continue;
                if (!byNsActive.has(e.namespace))
                    byNsActive.set(e.namespace, []);
                byNsActive.get(e.namespace).push(e);
            }
        }
        const filtered = all
            .filter((e) => e.version > minVer && (!nsSet || nsSet.has(e.namespace)))
            .sort((a, b) => a.version - b.version)
            .slice(0, maxRows)
            .map((e) => {
            const item = {
                namespace: e.namespace,
                key: e.key,
                version: e.version,
                entryHash: e.entryHash,
                payload: e.payload,
                updatedAtMs: e.updatedAtMs,
                deleted: e.deleted,
            };
            if (includeProofs && !e.deleted) {
                const nsList = byNsActive.get(e.namespace) || [];
                item.proof = {
                    namespace: e.namespace,
                    key: e.key,
                    entryHash: e.entryHash,
                    payload: e.payload,
                    siblings: buildMerklePathForKey(nsList, e.key),
                    namespaceRoot: state.namespaceRoots[e.namespace] || '',
                    namespaceRoots: state.namespaceRoots,
                    rootHash: state.rootHash,
                };
            }
            return item;
        });
        return {
            ok: true,
            sinceVersion: minVer,
            latestVersion: state.version,
            rootHash: state.rootHash,
            namespaceRoots: state.namespaceRoots,
            entries: filtered,
        };
    };
    const applyRemoteDelta = (entries = [], { verifyProofs = true, expectedRemoteRoot = '' } = {}) => {
        ensureSchema();
        let appliedCount = 0;
        const rejected = [];
        for (const e of Array.isArray(entries) ? entries : []) {
            if (!e || !e.namespace || !e.key) {
                rejected.push({ key: e?.key || '', reason: 'invalid_entry' });
                continue;
            }
            if (verifyProofs && e.proof && !e.deleted) {
                const ver = verifyCavMembershipProof(e.proof, expectedRemoteRoot || e.proof.rootHash || '');
                if (!ver.valid) {
                    rejected.push({ namespace: e.namespace, key: e.key, reason: ver.reason || 'proof_failed' });
                    continue;
                }
            }
            if (e.deleted) {
                removeEntry(e.namespace, e.key);
                appliedCount += 1;
            }
            else {
                upsertEntry(e.namespace, e.key, e.payload, e.updatedAtMs || Date.now());
                appliedCount += 1;
            }
        }
        const nextState = getMerkleState();
        return {
            ok: rejected.length === 0,
            appliedCount,
            rejected,
            ...nextState,
        };
    };
    const diffAgainstRemote = (remoteSummary = {}) => {
        const local = getMerkleState();
        return {
            ...diffCavMerkleSummaries(local, remoteSummary),
            localSummary: local,
        };
    };
    const verifyIntegrityAgainstLive = (liveInputs = {}) => {
        const state = getMerkleState();
        const stored = loadAllEntries().filter((e) => !e.deleted);
        const storedMap = new Map(stored.map((e) => [`${e.namespace}:${e.key}`, e]));
        const mismatches = [];
        const checkEntry = (ns, key, payload) => {
            const expectedHash = hashLeaf(ns, key, payload);
            const rec = storedMap.get(`${ns}:${key}`);
            if (!rec) {
                mismatches.push({ namespace: ns, key, reason: 'missing_in_cav', expectedHash, actualHash: '' });
            }
            else if (rec.entryHash !== expectedHash) {
                mismatches.push({ namespace: ns, key, reason: 'hash_mismatch', expectedHash: rec.entryHash, actualHash: expectedHash });
            }
        };
        if (Array.isArray(liveInputs.threads)) {
            for (const t of liveInputs.threads) {
                if (!t?.id)
                    continue;
                checkEntry('threads', String(t.id), normalizeLiveThreadForCav(t));
            }
        }
        if (Array.isArray(liveInputs.kgEpisodes)) {
            for (const ep of liveInputs.kgEpisodes) {
                const norm = normalizeLiveEpisodeTaintForCav(ep);
                if (!norm.episodeId)
                    continue;
                checkEntry('taint_status', `episode:${norm.episodeId}`, norm);
            }
        }
        if (liveInputs.workspaceTaint) {
            const wsId = String(liveInputs.workspaceId || 'default').trim() || 'default';
            checkEntry('taint_status', `workspace:${wsId}`, {
                workspaceTainted: Boolean(liveInputs.workspaceTaint.workspaceTainted),
                files: liveInputs.workspaceTaint.files || {},
                taintReasons: Array.isArray(liveInputs.workspaceTaint.taintReasons) ? liveInputs.workspaceTaint.taintReasons : [],
            });
        }
        if (Array.isArray(liveInputs.standingRules)) {
            for (const r of liveInputs.standingRules) {
                if (!r?.id)
                    continue;
                checkEntry('standing_rules', String(r.id), r);
            }
        }
        return {
            ok: true,
            valid: mismatches.length === 0,
            checkedCount: stored.length,
            mismatches,
            rootHash: state.rootHash,
        };
    };
    return {
        ensureSchema,
        resetMemoryCache,
        recordStandingRulesAndAudit,
        recordTaintStatus,
        syncFromLiveState,
        removeEntry,
        getMerkleState,
        getProof,
        getDeltaSince,
        applyRemoteDelta,
        diffAgainstRemote,
        verifyIntegrityAgainstLive,
    };
}
//# sourceMappingURL=cav-skiplist.js.map