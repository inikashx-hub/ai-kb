/**
 * Authenticated Versioned Merkle State Index.
 * Pure runtime-agnostic deterministic binary Merkle state sync & tamper-evidence
 * using shared synchronous SHA-256 primitives from security/primitives.
 * Note: retains `createSqlCavSkipListStore` and `cav_merkle_entries` for backward
 * compatibility with existing Worker/DO contracts.
 */

import { canonicalCavJson, sha256HexSync } from '../security/primitives.js';

export { canonicalCavJson, sha256HexSync };

export interface CavSqlRow {
  [key: string]: unknown;
}

export interface CavSqlAdapter {
  exec?: (sql: string) => unknown;
  all: (sql: string, ...params: unknown[]) => CavSqlRow[];
  get: (sql: string, ...params: unknown[]) => CavSqlRow | undefined | null;
  run: (sql: string, ...params: unknown[]) => unknown;
}

export interface CavEntry {
  namespace: string;
  key: string;
  version: number;
  entryHash: string;
  payload: unknown;
  updatedAtMs: number;
  deleted: boolean;
}

export interface CavMerkleSibling {
  position: 'left' | 'right';
  hash: string;
}

export interface CavMerkleSummary {
  rootHash?: string;
  namespaceRoots?: Record<string, string>;
}

export interface CavMerkleProof {
  namespace?: string;
  key?: string;
  entryHash?: string;
  payload?: unknown;
  siblings?: CavMerkleSibling[];
  namespaceRoot?: string;
  namespaceRoots?: Record<string, string>;
  rootHash?: string;
}

export interface CavDeltaEntry {
  namespace: string;
  key: string;
  version?: number;
  entryHash?: string;
  payload?: unknown;
  updatedAtMs?: number;
  deleted?: boolean;
  proof?: CavMerkleProof;
}

export interface CavThreadInput {
  id?: unknown;
  role?: unknown;
  status?: unknown;
  pinned?: unknown;
  title?: unknown;
  nodes?: unknown[];
  nodeCount?: unknown;
  updatedAt?: unknown;
}

export interface CavEpisodeInput {
  episode_id?: unknown;
  episodeId?: unknown;
  id?: unknown;
  taint_status?: unknown;
  taintStatus?: unknown;
  tainted_reason?: unknown;
  taintedReason?: unknown;
  source_kind?: unknown;
  sourceKind?: unknown;
  occurred_at_ms?: unknown;
  occurredAtMs?: unknown;
}

export interface CavWorkspaceTaintInput {
  workspaceTainted?: unknown;
  files?: Record<string, unknown>;
  taintReasons?: unknown[];
}

export interface CavRuleInput {
  id?: unknown;
}

export interface CavAuditInput {
  id?: unknown;
  ruleId?: unknown;
  tsMs?: unknown;
  createdAt?: unknown;
}

export interface CavSyncInputs {
  threads?: CavThreadInput[] | null;
  kgEpisodes?: CavEpisodeInput[] | null;
  standingRules?: CavRuleInput[] | null;
  standingAudit?: CavAuditInput[] | null;
  workspaceId?: string;
  workspaceTaint?: CavWorkspaceTaintInput | null;
  nowMs?: number;
}

export interface CavIntegrityMismatch {
  namespace: string;
  key: string;
  reason: 'missing_in_cav' | 'hash_mismatch';
  expectedHash: string;
  actualHash: string;
}

function hashLeaf(namespace: string, key: string, payloadObj: unknown): string {
  return sha256HexSync(`cav-leaf-v1:${namespace}:${key}:${canonicalCavJson(payloadObj)}`);
}

function foldMerkleLevel(level: string[]): string[] {
  const next: string[] = [];
  for (let i = 0; i < level.length; i += 2) {
    const left = level[i];
    const right = i + 1 < level.length ? level[i + 1] : left;
    next.push(sha256HexSync(`cav-node:${left}:${right}`));
  }
  return next;
}

function sortActiveEntries(entries: CavEntry[]): CavEntry[] {
  return entries
    .filter(e => !e.deleted)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function groupActiveByNamespace(entries: CavEntry[]): Map<string, CavEntry[]> {
  const byNs = new Map<string, CavEntry[]>();
  for (const e of entries) {
    if (e.deleted) continue;
    const list = byNs.get(e.namespace);
    if (list) list.push(e);
    else byNs.set(e.namespace, [e]);
  }
  return byNs;
}

function computeNamespaceRoot(entries: CavEntry[] = []): string {
  const active = sortActiveEntries(entries);
  if (!active.length) return sha256HexSync('cav-ns-empty');
  let level = active.map(e => e.entryHash);
  while (level.length > 1) level = foldMerkleLevel(level);
  return level[0];
}

function buildMerklePathForKey(entries: CavEntry[] = [], targetKey = ''): CavMerkleSibling[] {
  const active = sortActiveEntries(entries);
  let idx = active.findIndex(e => e.key === targetKey);
  if (idx < 0) return [];
  const siblings: CavMerkleSibling[] = [];
  let level = active.map(e => e.entryHash);
  while (level.length > 1) {
    const isRight = idx % 2 === 1;
    const sibIdx = isRight ? idx - 1 : (idx + 1 < level.length ? idx + 1 : idx);
    siblings.push({ position: isRight ? 'left' : 'right', hash: level[sibIdx] });
    level = foldMerkleLevel(level);
    idx = Math.floor(idx / 2);
  }
  return siblings;
}

function computeGlobalRootFromNamespaces(nsRoots: Record<string, string> = {}): string {
  const keys = Object.keys(nsRoots).sort();
  if (!keys.length) return sha256HexSync('cav-global-empty');
  return sha256HexSync(`cav-global-v1:${keys.map(k => `${k}:${nsRoots[k]}`).join('|')}`);
}

export function diffCavMerkleSummaries(localSummary: CavMerkleSummary = {}, remoteSummary: CavMerkleSummary = {}) {
  const localNs = localSummary?.namespaceRoots || {};
  const remoteNs = remoteSummary?.namespaceRoots || {};
  const allNs = Array.from(new Set([...Object.keys(localNs), ...Object.keys(remoteNs)])).sort();
  const differingNamespaces = allNs.filter(ns => localNs[ns] !== remoteNs[ns]);
  const inSync =
    Boolean(localSummary?.rootHash && remoteSummary?.rootHash) &&
    localSummary.rootHash === remoteSummary.rootHash &&
    differingNamespaces.length === 0;
  return {
    inSync,
    localRoot: String(localSummary?.rootHash || ''),
    remoteRoot: String(remoteSummary?.rootHash || ''),
    differingNamespaces,
  };
}

export function verifyCavMembershipProof(proof: CavMerkleProof = {}, expectedRootHash = '') {
  if (!proof || !proof.namespace || !proof.key || !proof.entryHash) {
    return { valid: false, reason: 'missing_proof_fields' };
  }
  if (proof.payload !== undefined) {
    if (hashLeaf(proof.namespace, proof.key, proof.payload) !== proof.entryHash) {
      return { valid: false, reason: 'leaf_hash_mismatch' };
    }
  }
  let cur = proof.entryHash;
  for (const sib of Array.isArray(proof.siblings) ? proof.siblings : []) {
    if (!sib || typeof sib.hash !== 'string' || !sib.hash.trim()) {
      return { valid: false, reason: 'invalid_sibling_hash' };
    }
    cur = sib.position === 'left'
      ? sha256HexSync(`cav-node:${sib.hash}:${cur}`)
      : sha256HexSync(`cav-node:${cur}:${sib.hash}`);
  }
  const targetRoot = expectedRootHash || proof.rootHash || '';
  const hasNsRoots = Boolean(proof.namespaceRoots && typeof proof.namespaceRoots === 'object' && !Array.isArray(proof.namespaceRoots));
  if (!proof.namespaceRoot && !hasNsRoots) {
    return { valid: false, reason: 'missing_namespace_roots' };
  }
  if (proof.namespaceRoot && cur !== proof.namespaceRoot) {
    return { valid: false, reason: 'namespace_root_mismatch', computedNamespaceRoot: cur };
  }
  if (targetRoot && !hasNsRoots) {
    return { valid: false, reason: 'missing_namespace_roots' };
  }
  if (hasNsRoots) {
    const safeNsRoots: Record<string, string> = Object.create(null);
    for (const k of Object.keys(proof.namespaceRoots as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (Object.prototype.hasOwnProperty.call(proof.namespaceRoots, k)) {
        safeNsRoots[k] = String((proof.namespaceRoots as Record<string, unknown>)[k] ?? '');
      }
    }
    if (proof.namespace === '__proto__' || proof.namespace === 'constructor' || proof.namespace === 'prototype') {
      return { valid: false, reason: 'invalid_namespace' };
    }
    safeNsRoots[proof.namespace] = cur;
    const recomputedGlobal = computeGlobalRootFromNamespaces(safeNsRoots);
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

function normalizeLiveThread(t: CavThreadInput = {}) {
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

function normalizeLiveEpisodeTaint(ep: CavEpisodeInput = {}) {
  return {
    episodeId: String(ep.episode_id || ep.episodeId || ep.id || ''),
    taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
    taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
    sourceKind: String(ep.source_kind || ep.sourceKind || ''),
    occurredAtMs: Number(ep.occurred_at_ms || ep.occurredAtMs || 0),
  };
}

function normalizeWorkspaceTaint(taintState: CavWorkspaceTaintInput = {}) {
  return {
    workspaceTainted: Boolean(taintState.workspaceTainted),
    files: taintState.files || {},
    taintReasons: Array.isArray(taintState.taintReasons) ? taintState.taintReasons : [],
  };
}

function buildMerkleStateFromEntries(entries: CavEntry[], versionFallback: number) {
  const byNs = groupActiveByNamespace(entries);
  const namespaceRoots: Record<string, string> = {};
  for (const [ns, list] of byNs.entries()) {
    namespaceRoots[ns] = computeNamespaceRoot(list);
  }
  let maxVer = 0;
  let maxTs = 0;
  let activeCount = 0;
  for (const e of entries) {
    if (e.deleted) continue;
    activeCount += 1;
    if (e.version > maxVer) maxVer = e.version;
    if (e.updatedAtMs > maxTs) maxTs = e.updatedAtMs;
  }
  return {
    ok: true,
    rootHash: computeGlobalRootFromNamespaces(namespaceRoots),
    version: maxVer || versionFallback,
    entryCount: activeCount,
    namespaceRoots,
    updatedAtMs: maxTs,
    byNs,
  };
}

export function createSqlCavSkipListStore({ sql }: { sql: CavSqlAdapter }) {
  if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
    throw new Error('createSqlCavSkipListStore requires a valid sql adapter');
  }

  let schemaReady = false;
  let versionCounter = 0;

  const ensureSchema = () => {
    if (schemaReady) return;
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
    if (typeof sql.exec === 'function') sql.exec(ddl);
    else sql.run(ddl);
    const maxRow = sql.get('SELECT MAX(version) AS mv FROM cav_merkle_entries');
    versionCounter = Number(maxRow?.mv || 0);
    schemaReady = true;
  };

  const resetMemoryCache = () => {
    schemaReady = false;
    versionCounter = 0;
  };

  const loadAllEntries = (): CavEntry[] => {
    ensureSchema();
    return sql
      .all('SELECT * FROM cav_merkle_entries ORDER BY namespace ASC, entry_key ASC')
      .map(r => {
        let payload: unknown = null;
        try {
          payload = JSON.parse(String(r.payload_json || 'null'));
        } catch (err) {
          console.warn(
            `[cav-skiplist] Corrupt payload_json for ${String(r.namespace)}:${String(r.entry_key)}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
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

  const upsertEntry = (namespace: string, key: string, payloadObj: unknown, nowMs = Date.now()): boolean => {
    ensureSchema();
    const ns = String(namespace || '').trim().toLowerCase();
    const k = String(key || '').trim();
    if (!ns || !k) return false;
    const nextHash = hashLeaf(ns, k, payloadObj);
    const existing = sql.get(
      'SELECT entry_hash, deleted FROM cav_merkle_entries WHERE namespace = ? AND entry_key = ?',
      ns,
      k
    );
    if (existing && !existing.deleted && existing.entry_hash === nextHash) return false;
    versionCounter += 1;
    sql.run(
      `INSERT INTO cav_merkle_entries (
        namespace, entry_key, version, entry_hash, payload_json, updated_at_ms, deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(namespace, entry_key) DO UPDATE SET
        version=excluded.version,
        entry_hash=excluded.entry_hash,
        payload_json=excluded.payload_json,
        updated_at_ms=excluded.updated_at_ms,
        deleted=0`,
      ns,
      k,
      versionCounter,
      nextHash,
      canonicalCavJson(payloadObj),
      Math.trunc(Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Number(nowMs) : Date.now())
    );
    return true;
  };

  const removeEntry = (namespace: string, key: string, { nowIso = '' } = {}): boolean => {
    ensureSchema();
    const ns = String(namespace || '').trim().toLowerCase();
    const k = String(key || '').trim();
    const existing = sql.get(
      'SELECT deleted FROM cav_merkle_entries WHERE namespace = ? AND entry_key = ?',
      ns,
      k
    );
    if (!existing || existing.deleted) return false;
    versionCounter += 1;
    const nowMs = nowIso ? (Date.parse(nowIso) || Date.now()) : Date.now();
    sql.run(
      'UPDATE cav_merkle_entries SET deleted = 1, version = ?, updated_at_ms = ? WHERE namespace = ? AND entry_key = ?',
      versionCounter,
      nowMs,
      ns,
      k
    );
    return true;
  };

  const getMerkleState = () => {
    const { byNs: _byNs, ...state } = buildMerkleStateFromEntries(loadAllEntries(), versionCounter);
    return state;
  };

  const recordStandingRulesAndAudit = ({
    rules = null,
    auditLog = null,
    nowMs = Date.now(),
  }: { rules?: CavRuleInput[] | null; auditLog?: CavAuditInput[] | null; nowMs?: number } = {}) => {
    let changed = 0;
    if (Array.isArray(rules)) {
      for (const r of rules) {
        if (r?.id && upsertEntry('standing_rules', String(r.id), r, nowMs)) changed += 1;
      }
    }
    if (Array.isArray(auditLog)) {
      for (const a of auditLog) {
        const key = String(a?.id || `${String(a?.ruleId || 'rule')}:${String(a?.tsMs || a?.createdAt || '0')}`);
        if (upsertEntry('standing_audit', key, a, nowMs)) changed += 1;
      }
    }
    return { changed };
  };

  const recordTaintStatus = ({
    workspaceId = 'default',
    taintState = null,
    episodes = null,
    nowMs = Date.now(),
  }: {
    workspaceId?: string;
    taintState?: CavWorkspaceTaintInput | null;
    episodes?: CavEpisodeInput[] | null;
    nowMs?: number;
  } = {}) => {
    let changed = 0;
    if (taintState && typeof taintState === 'object') {
      const wsKey = `workspace:${String(workspaceId || 'default').trim() || 'default'}`;
      if (upsertEntry('taint_status', wsKey, normalizeWorkspaceTaint(taintState), nowMs)) changed += 1;
    }
    if (Array.isArray(episodes)) {
      for (const ep of episodes) {
        const norm = normalizeLiveEpisodeTaint(ep);
        if (norm.episodeId && upsertEntry('taint_status', `episode:${norm.episodeId}`, norm, nowMs)) changed += 1;
      }
    }
    return { changed };
  };

  const syncFromLiveState = ({
    threads = null,
    kgEpisodes = null,
    standingRules = null,
    standingAudit = null,
    workspaceId = 'default',
    workspaceTaint = null,
    nowMs = Date.now(),
  }: CavSyncInputs = {}) => {
    let changed = 0;
    if (Array.isArray(threads)) {
      for (const t of threads) {
        if (t?.id && upsertEntry('threads', String(t.id), normalizeLiveThread(t), nowMs)) changed += 1;
      }
    }
    if (Array.isArray(kgEpisodes) || workspaceTaint) {
      changed += recordTaintStatus({ workspaceId, taintState: workspaceTaint, episodes: kgEpisodes, nowMs }).changed;
    }
    if (Array.isArray(standingRules) || Array.isArray(standingAudit)) {
      changed += recordStandingRulesAndAudit({ rules: standingRules, auditLog: standingAudit, nowMs }).changed;
    }
    return { ok: true, changed };
  };

  const getProof = (namespace: string, key: string) => {
    const state = buildMerkleStateFromEntries(loadAllEntries(), versionCounter);
    const ns = String(namespace || '').trim().toLowerCase();
    const k = String(key || '').trim();
    const nsList = state.byNs.get(ns) || [];
    const entry = nsList.find(e => e.key === k);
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
      siblings: buildMerklePathForKey(nsList, k),
      namespaceRoot: state.namespaceRoots[ns] || '',
      namespaceRoots: state.namespaceRoots,
      rootHash: state.rootHash,
    };
  };

  const getDeltaSince = (
    sinceVersion = 0,
    { namespaces = null, limit = 500, includeProofs = false }: {
      namespaces?: string[] | null;
      limit?: number;
      includeProofs?: boolean;
    } = {}
  ) => {
    const all = loadAllEntries();
    const state = buildMerkleStateFromEntries(all, versionCounter);
    const minVer = Math.max(0, Number(sinceVersion) || 0);
    const maxRows = Math.max(1, Math.min(2000, Number(limit) || 500));
    const nsSet = Array.isArray(namespaces) && namespaces.length ? new Set(namespaces) : null;

    const entries: CavDeltaEntry[] = all
      .filter(e => e.version > minVer && (!nsSet || nsSet.has(e.namespace)))
      .sort((a, b) => a.version - b.version)
      .slice(0, maxRows)
      .map(e => {
        const item: CavDeltaEntry = {
          namespace: e.namespace,
          key: e.key,
          version: e.version,
          entryHash: e.entryHash,
          payload: e.payload,
          updatedAtMs: e.updatedAtMs,
          deleted: e.deleted,
        };
        if (includeProofs && !e.deleted) {
          item.proof = {
            namespace: e.namespace,
            key: e.key,
            entryHash: e.entryHash,
            payload: e.payload,
            siblings: buildMerklePathForKey(state.byNs.get(e.namespace) || [], e.key),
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
      entries,
    };
  };

  const applyRemoteDelta = (
    entries: CavDeltaEntry[] = [],
    { verifyProofs = true, expectedRemoteRoot = '' }: { verifyProofs?: boolean; expectedRemoteRoot?: string } = {}
  ) => {
    ensureSchema();
    let appliedCount = 0;
    const rejected: Array<{ namespace?: string; key: string; reason: string }> = [];
    for (const e of Array.isArray(entries) ? entries : []) {
      if (!e || !e.namespace || !e.key) {
        rejected.push({ key: e?.key || '', reason: 'invalid_entry' });
        continue;
      }
      if (verifyProofs) {
        if (!e.proof) {
          rejected.push({ namespace: e.namespace, key: e.key, reason: 'missing_proof' });
          continue;
        }
        const proofToVerify: CavMerkleProof = e.deleted
          ? e.proof
          : { ...e.proof, namespace: e.namespace, key: e.key, payload: e.payload };
        const ver = verifyCavMembershipProof(proofToVerify, expectedRemoteRoot || e.proof.rootHash || '');
        if (!ver.valid) {
          rejected.push({ namespace: e.namespace, key: e.key, reason: ver.reason || 'proof_failed' });
          continue;
        }
      }
      if (e.deleted) removeEntry(e.namespace, e.key);
      else upsertEntry(e.namespace, e.key, e.payload, Number.isFinite(Number(e.updatedAtMs)) ? Number(e.updatedAtMs) : Date.now());
      appliedCount += 1;
    }
    const nextState = getMerkleState();
    return {
      ...nextState,
      ok: rejected.length === 0,
      appliedCount,
      rejected,
    };
  };

  const diffAgainstRemote = (remoteSummary: CavMerkleSummary = {}) => {
    const local = getMerkleState();
    return {
      ...diffCavMerkleSummaries(local, remoteSummary),
      localSummary: local,
    };
  };

  const verifyIntegrityAgainstLive = (liveInputs: CavSyncInputs = {}) => {
    const all = loadAllEntries();
    const state = buildMerkleStateFromEntries(all, versionCounter);
    const stored = all.filter(e => !e.deleted);
    const storedMap = new Map(stored.map(e => [`${e.namespace}:${e.key}`, e]));
    const mismatches: CavIntegrityMismatch[] = [];

    const checkEntry = (ns: string, key: string, payload: unknown) => {
      const expectedHash = hashLeaf(ns, key, payload);
      const rec = storedMap.get(`${ns}:${key}`);
      if (!rec) {
        mismatches.push({ namespace: ns, key, reason: 'missing_in_cav', expectedHash, actualHash: '' });
      } else if (rec.entryHash !== expectedHash) {
        mismatches.push({ namespace: ns, key, reason: 'hash_mismatch', expectedHash: rec.entryHash, actualHash: expectedHash });
      }
    };

    for (const t of liveInputs.threads || []) {
      if (t?.id) checkEntry('threads', String(t.id), normalizeLiveThread(t));
    }
    for (const ep of liveInputs.kgEpisodes || []) {
      const norm = normalizeLiveEpisodeTaint(ep);
      if (norm.episodeId) checkEntry('taint_status', `episode:${norm.episodeId}`, norm);
    }
    if (liveInputs.workspaceTaint) {
      const wsId = String(liveInputs.workspaceId || 'default').trim() || 'default';
      checkEntry('taint_status', `workspace:${wsId}`, normalizeWorkspaceTaint(liveInputs.workspaceTaint));
    }
    for (const r of liveInputs.standingRules || []) {
      if (r?.id) checkEntry('standing_rules', String(r.id), r);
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
