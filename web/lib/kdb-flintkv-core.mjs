/**
 * kdb-flintkv-core.mjs
 *
 * KDB (Kobus et al., SPAA 2026) & FlintKV (Egorov et al., 2026 — arXiv:2607.02401)
 * Pure-ESM crash-consistent storage & snapshot-iterator primitives:
 *   - Re-entrant atomic SQLite batch transactions (`executeSqlBatchTx`)
 *   - Re-entrant WAL/snapshot-consistent SQLite reads (`executeSqlReadSnapshot`)
 *   - Durable MVCC key-value batch store (`createFlintKvStore`) with atomic
 *     multi-key batches, monotonic commit sequences, and snapshot-consistent
 *     iterators isolated from concurrent writes.
 *
 * Zero Node-only, DOM, or Cloudflare-only runtime APIs.
 */

const txDepthBySql = new WeakMap();
const readDepthBySql = new WeakMap();
let savepointSeq = 0;

function isTxDisallowedError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('not authorized') ||
    msg.includes('cannot start a transaction') ||
    msg.includes('transaction within a transaction') ||
    msg.includes('authorizer')
  );
}

/**
 * Execute `fn()` inside an atomic SQLite transaction (re-entrant via SAVEPOINT).
 * Delegates to `sql.transaction(fn)` when provided by the host adapter (e.g. DO
 * `ctx.storage.transactionSync` or `wrapNodeSqlite.transaction`).
 *
 * @template T
 * @param {{ exec?: Function, transaction?: Function }} sql
 * @param {() => T} fn
 * @returns {T}
 */
export function executeSqlBatchTx(sql, fn) {
  if (typeof fn !== 'function') {
    throw new Error('executeSqlBatchTx requires a callback function');
  }
  if (!sql) return fn();

  if (typeof sql.transaction === 'function') {
    return sql.transaction(fn);
  }
  if (typeof sql.exec !== 'function') {
    return fn();
  }

  const writeDepth = txDepthBySql.get(sql) || 0;
  const readDepth = readDepthBySql.get(sql) || 0;
  const depth = writeDepth + readDepth;
  if (depth === 0) {
    let started = false;
    try {
      try {
        sql.exec('BEGIN IMMEDIATE');
      } catch (err) {
        if (isTxDisallowedError(err)) {
          // Host (e.g., Cloudflare DO bare SqlStorage) manages transactions implicitly.
          return fn();
        }
        sql.exec('BEGIN');
      }
      started = true;
    } catch (beginErr) {
      if (isTxDisallowedError(beginErr)) {
        return fn();
      }
      throw beginErr;
    }

    txDepthBySql.set(sql, 1);
    try {
      const result = fn();
      if (started) {
        sql.exec('COMMIT');
      }
      return result;
    } catch (err) {
      if (started) {
        try {
          sql.exec('ROLLBACK');
        } catch {}
      }
      throw err;
    } finally {
      txDepthBySql.delete(sql);
    }
  }

  const spName = `kdb_sp_${++savepointSeq}`;
  let spCreated = false;
  try {
    sql.exec(`SAVEPOINT ${spName}`);
    spCreated = true;
  } catch (err) {
    if (isTxDisallowedError(err)) {
      return fn();
    }
    throw err;
  }

  txDepthBySql.set(sql, writeDepth + 1);
  try {
    const result = fn();
    if (spCreated) {
      sql.exec(`RELEASE SAVEPOINT ${spName}`);
    }
    return result;
  } catch (err) {
    if (spCreated) {
      try {
        sql.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      } catch {}
      try {
        sql.exec(`RELEASE SAVEPOINT ${spName}`);
      } catch {}
    }
    throw err;
  } finally {
    if (writeDepth === 0) {
      txDepthBySql.delete(sql);
    } else {
      txDepthBySql.set(sql, writeDepth);
    }
  }
}

/**
 * Execute `fn()` against a consistent multi-query SQLite read snapshot.
 * If already inside an active transaction, runs directly on the same snapshot.
 *
 * @template T
 * @param {{ exec?: Function, readSnapshot?: Function }} sql
 * @param {() => T} fn
 * @returns {T}
 */
export function executeSqlReadSnapshot(sql, fn) {
  if (typeof fn !== 'function') {
    throw new Error('executeSqlReadSnapshot requires a callback function');
  }
  if (!sql) return fn();

  if (typeof sql.readSnapshot === 'function') {
    return sql.readSnapshot(fn);
  }
  if (typeof sql.exec !== 'function') {
    return fn();
  }

  const writeDepth = txDepthBySql.get(sql) || 0;
  const readDepth = readDepthBySql.get(sql) || 0;
  if (writeDepth > 0 || readDepth > 0) {
    return fn();
  }

  let started = false;
  try {
    sql.exec('BEGIN');
    started = true;
  } catch (err) {
    if (isTxDisallowedError(err)) {
      return fn();
    }
    throw err;
  }

  readDepthBySql.set(sql, 1);
  try {
    const result = fn();
    if (started) {
      try {
        sql.exec('COMMIT');
      } catch {}
    }
    return result;
  } catch (err) {
    if (started) {
      try {
        sql.exec('ROLLBACK');
      } catch {}
    }
    throw err;
  } finally {
    readDepthBySql.delete(sql);
  }
}

/**
 * Create a FlintKV / LibFPP snapshot-consistent iterator over materialized entries.
 *
 * @param {Array<{ key: string, value: any, commitSeq: number, updatedAtMs: number }>} entries
 * @param {{ snapshotSeq?: number, reverse?: boolean }} [opts]
 */
export function createSnapshotIterator(entries = [], { snapshotSeq = 0, reverse = false } = {}) {
  const ordered = reverse ? entries.slice().reverse() : entries.slice();
  let cursor = 0;

  return {
    snapshotSeq: Number(snapshotSeq || 0),
    totalCount: ordered.length,
    next() {
      if (cursor >= ordered.length) {
        return { value: undefined, done: true };
      }
      const value = ordered[cursor++];
      return { value, done: false };
    },
    hasNext() {
      return cursor < ordered.length;
    },
    toArray() {
      return ordered.slice(cursor);
    },
    [Symbol.iterator]() {
      return this;
    },
  };
}

function safeParseKvJson(raw) {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function cloneEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  return {
    key: entry.key,
    value: entry.value,
    commitSeq: entry.commitSeq,
    updatedAtMs: entry.updatedAtMs,
  };
}

/**
 * Instantiate a KDB / FlintKV persistent KV store on top of SQLite (Express or DO).
 * Provides:
 *   - `applyBatch(ops)`: atomic multi-key batch commit with full rollback on error
 *     and optional preconditions (`ifNotExists`, `ifExists`, `expectedSeq`).
 *   - `createSnapshot(atSeq?)`: linearizable point-in-time snapshot pinned to `commitSeq`.
 *   - `iterateSnapshot(opts)` / `scanSnapshot(opts)`: snapshot-consistent range/prefix
 *     iterators unaffected by concurrent mutations during traversal.
 */
export function createFlintKvStore({
  sql,
  namespace = 'default',
  maxVersionsPerKey = 32,
  nowFn = () => Date.now(),
} = {}) {
  if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
    throw new Error('createFlintKvStore requires a valid sql adapter');
  }

  const ns = String(namespace || 'default').slice(0, 64) || 'default';
  const maxVers = Math.max(1, Math.min(256, Number(maxVersionsPerKey) || 32));
  let schemaReady = false;

  const ensureSchema = () => {
    if (schemaReady) return;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS kdb_tx_meta (
        namespace TEXT PRIMARY KEY,
        commit_seq INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kdb_kv_entries (
        namespace TEXT NOT NULL,
        kv_key TEXT NOT NULL,
        value_json TEXT,
        deleted INTEGER NOT NULL DEFAULT 0,
        commit_seq INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (namespace, kv_key)
      );
      CREATE TABLE IF NOT EXISTS kdb_kv_versions (
        namespace TEXT NOT NULL,
        kv_key TEXT NOT NULL,
        commit_seq INTEGER NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        value_json TEXT,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (namespace, kv_key, commit_seq)
      );
      CREATE INDEX IF NOT EXISTS idx_kdb_kv_entries_ns_del_key ON kdb_kv_entries(namespace, deleted, kv_key);
      CREATE INDEX IF NOT EXISTS idx_kdb_kv_ver_ns_key_seq ON kdb_kv_versions(namespace, kv_key, commit_seq DESC);
    `);
    sql.run(
      'INSERT OR IGNORE INTO kdb_tx_meta (namespace, commit_seq, updated_at_ms) VALUES (?, 0, ?)',
      ns,
      Number(nowFn()) || Date.now()
    );
    schemaReady = true;
  };

  const getCommitSeq = () => {
    ensureSchema();
    const row = sql.get('SELECT commit_seq FROM kdb_tx_meta WHERE namespace = ?', ns);
    return Number(row?.commit_seq || 0);
  };

  const get = (key, { atSeq = null } = {}) => {
    ensureSchema();
    const k = String(key ?? '');
    if (!k) return null;
    if (atSeq !== null && atSeq !== undefined && Number.isFinite(Number(atSeq))) {
      const targetSeq = Math.max(0, Math.floor(Number(atSeq)));
      const row = sql.get(
        `SELECT kv_key, value_json, deleted, commit_seq, updated_at_ms
         FROM kdb_kv_versions
         WHERE namespace = ? AND kv_key = ? AND commit_seq <= ?
         ORDER BY commit_seq DESC
         LIMIT 1`,
        ns,
        k,
        targetSeq
      );
      if (!row || Number(row.deleted) === 1) return null;
      return {
        key: row.kv_key,
        value: safeParseKvJson(row.value_json),
        commitSeq: Number(row.commit_seq),
        updatedAtMs: Number(row.updated_at_ms),
      };
    }

    const row = sql.get(
      `SELECT kv_key, value_json, deleted, commit_seq, updated_at_ms
       FROM kdb_kv_entries
       WHERE namespace = ? AND kv_key = ?`,
      ns,
      k
    );
    if (!row || Number(row.deleted) === 1) return null;
    return {
      key: row.kv_key,
      value: safeParseKvJson(row.value_json),
      commitSeq: Number(row.commit_seq),
      updatedAtMs: Number(row.updated_at_ms),
    };
  };

  /**
   * Apply a multi-key batch atomically inside a single SQLite transaction.
   * Supported operations:
   *   { type: 'put' | 'set', key, value, ifNotExists?, ifExists?, expectedSeq? }
   *   { type: 'delete' | 'del', key, ifExists?, expectedSeq? }
   */
  const applyBatch = (ops = [], { tsMs = nowFn(), beforeCommitHook = null } = {}) => {
    ensureSchema();
    const list = Array.isArray(ops) ? ops : [];
    const now = Number(tsMs) || Date.now();
    if (list.length === 0) {
      return { ok: true, commitSeq: getCommitSeq(), applied: 0, tsMs: now };
    }

    return executeSqlBatchTx(sql, () => {
      const meta = sql.get('SELECT commit_seq FROM kdb_tx_meta WHERE namespace = ?', ns);
      const nextSeq = Number(meta?.commit_seq || 0) + 1;
      sql.run(
        'UPDATE kdb_tx_meta SET commit_seq = ?, updated_at_ms = ? WHERE namespace = ?',
        nextSeq,
        now,
        ns
      );

      let applied = 0;
      for (let i = 0; i < list.length; i++) {
        const op = list[i];
        if (!op || typeof op !== 'object') {
          throw new Error(`Invalid batch operation at index ${i}`);
        }
        const kind = String(op.type || op.op || 'put').toLowerCase();
        const k = String(op.key ?? '');
        if (!k || k.length > 512) {
          throw new Error(`Invalid key at batch index ${i}`);
        }

        const cur = sql.get(
          'SELECT deleted, commit_seq FROM kdb_kv_entries WHERE namespace = ? AND kv_key = ?',
          ns,
          k
        );
        const currentlyLive = Boolean(cur && Number(cur.deleted) === 0);
        const currentSeq = cur ? Number(cur.commit_seq) : 0;

        if (op.ifNotExists && currentlyLive) {
          throw new Error(`Precondition failed (ifNotExists) for key "${k}"`);
        }
        if (op.ifExists && !currentlyLive) {
          throw new Error(`Precondition failed (ifExists) for key "${k}"`);
        }
        if (op.expectedSeq !== undefined && op.expectedSeq !== null && Number(op.expectedSeq) !== currentSeq) {
          throw new Error(`CAS mismatch for key "${k}": expected seq ${op.expectedSeq}, got ${currentSeq}`);
        }

        if (kind === 'put' || kind === 'set') {
          const valJson = JSON.stringify(op.value === undefined ? null : op.value);
          sql.run(
            `INSERT INTO kdb_kv_entries (namespace, kv_key, value_json, deleted, commit_seq, updated_at_ms)
             VALUES (?, ?, ?, 0, ?, ?)
             ON CONFLICT(namespace, kv_key) DO UPDATE SET
               value_json = excluded.value_json,
               deleted = 0,
               commit_seq = excluded.commit_seq,
               updated_at_ms = excluded.updated_at_ms`,
            ns,
            k,
            valJson,
            nextSeq,
            now
          );
          sql.run(
            `INSERT INTO kdb_kv_versions (namespace, kv_key, commit_seq, deleted, value_json, updated_at_ms)
             VALUES (?, ?, ?, 0, ?, ?)`,
            ns,
            k,
            nextSeq,
            valJson,
            now
          );
        } else if (kind === 'delete' || kind === 'del') {
          sql.run(
            `INSERT INTO kdb_kv_entries (namespace, kv_key, value_json, deleted, commit_seq, updated_at_ms)
             VALUES (?, ?, NULL, 1, ?, ?)
             ON CONFLICT(namespace, kv_key) DO UPDATE SET
               value_json = NULL,
               deleted = 1,
               commit_seq = excluded.commit_seq,
               updated_at_ms = excluded.updated_at_ms`,
            ns,
            k,
            nextSeq,
            now
          );
          sql.run(
            `INSERT INTO kdb_kv_versions (namespace, kv_key, commit_seq, deleted, value_json, updated_at_ms)
             VALUES (?, ?, ?, 1, NULL, ?)`,
            ns,
            k,
            nextSeq,
            now
          );
        } else {
          throw new Error(`Unsupported batch operation type "${kind}" at index ${i}`);
        }

        sql.run(
          `DELETE FROM kdb_kv_versions
           WHERE namespace = ? AND kv_key = ? AND commit_seq NOT IN (
             SELECT commit_seq FROM kdb_kv_versions
             WHERE namespace = ? AND kv_key = ?
             ORDER BY commit_seq DESC
             LIMIT ?
           )`,
          ns,
          k,
          ns,
          k,
          maxVers
        );

        applied += 1;
      }

      if (typeof beforeCommitHook === 'function') {
        beforeCommitHook({ commitSeq: nextSeq, applied });
      }

      return { ok: true, commitSeq: nextSeq, applied, tsMs: now };
    });
  };

  const put = (key, value, opts = {}) =>
    applyBatch([{ type: 'put', key, value, ...opts }], opts);

  const del = (key, opts = {}) =>
    applyBatch([{ type: 'delete', key, ...opts }], opts);

  /**
   * Capture a consistent point-in-time snapshot of the store at `atSeq` (or latest).
   * Subsequent writes cannot alter data seen through this snapshot or its iterators.
   */
  const createSnapshot = (atSeq = null) => {
    ensureSchema();
    return executeSqlReadSnapshot(sql, () => {
      const headSeq = getCommitSeq();
      const targetSeq =
        atSeq !== null && atSeq !== undefined && Number.isFinite(Number(atSeq))
          ? Math.max(0, Math.min(headSeq, Math.floor(Number(atSeq))))
          : headSeq;

      let rows;
      if (targetSeq === headSeq) {
        rows = sql.all(
          `SELECT kv_key, value_json, commit_seq, updated_at_ms
           FROM kdb_kv_entries
           WHERE namespace = ? AND deleted = 0
           ORDER BY kv_key ASC`,
          ns
        );
      } else {
        const allVers = sql.all(
          `SELECT kv_key, value_json, deleted, commit_seq, updated_at_ms
           FROM kdb_kv_versions
           WHERE namespace = ? AND commit_seq <= ?
           ORDER BY kv_key ASC, commit_seq DESC`,
          ns,
          targetSeq
        );
        rows = [];
        let lastKey = null;
        for (const r of allVers) {
          if (r.kv_key === lastKey) continue;
          lastKey = r.kv_key;
          if (Number(r.deleted) === 0) {
            rows.push(r);
          }
        }
      }

      const frozen = Object.freeze(
        rows.map(r =>
          Object.freeze({
            key: r.kv_key,
            value: safeParseKvJson(r.value_json),
            commitSeq: Number(r.commit_seq),
            updatedAtMs: Number(r.updated_at_ms),
          })
        )
      );
      const mapView = new Map(frozen.map(e => [e.key, e]));

      const filterEntries = ({ prefix = '', startKey = '', endKey = '', limit = Infinity } = {}) => {
        const cleanPrefix = String(prefix || '');
        const cleanStart = String(startKey || '');
        const cleanEnd = String(endKey || '');
        const maxOut = Number.isFinite(Number(limit)) ? Math.max(0, Number(limit)) : Infinity;
        const out = [];
        for (const entry of frozen) {
          if (cleanPrefix && !entry.key.startsWith(cleanPrefix)) continue;
          if (cleanStart && entry.key < cleanStart) continue;
          if (cleanEnd && entry.key > cleanEnd) continue;
          out.push(cloneEntry(entry));
          if (out.length >= maxOut) break;
        }
        return out;
      };

      const iterate = ({ prefix = '', startKey = '', endKey = '', limit = Infinity, reverse = false } = {}) => {
        const base = filterEntries({ prefix, startKey, endKey, limit: reverse ? Infinity : limit });
        const ordered = reverse && Number.isFinite(Number(limit))
          ? base.slice(-Math.max(0, Number(limit)))
          : base;
        return createSnapshotIterator(ordered, { snapshotSeq: targetSeq, reverse });
      };

      return {
        snapshotSeq: targetSeq,
        createdAtMs: Number(nowFn()) || Date.now(),
        size: frozen.length,
        has(key) {
          return mapView.has(String(key ?? ''));
        },
        get(key) {
          const hit = mapView.get(String(key ?? ''));
          return hit ? cloneEntry(hit) : null;
        },
        keys() {
          return frozen.map(e => e.key);
        },
        values() {
          return frozen.map(e => e.value);
        },
        entries() {
          return frozen.map(cloneEntry);
        },
        scan(opts = {}) {
          return iterate(opts).toArray();
        },
        iterate,
        [Symbol.iterator]() {
          return iterate();
        },
      };
    });
  };

  const iterateSnapshot = ({ atSeq = null, prefix = '', startKey = '', endKey = '', limit = Infinity, reverse = false } = {}) =>
    createSnapshot(atSeq).iterate({ prefix, startKey, endKey, limit, reverse });

  const scanSnapshot = (opts = {}) => iterateSnapshot(opts).toArray();

  const getStats = () => {
    ensureSchema();
    const seq = getCommitSeq();
    const liveKeys = Number(
      sql.get('SELECT COUNT(*) AS c FROM kdb_kv_entries WHERE namespace = ? AND deleted = 0', ns)?.c || 0
    );
    const versionRows = Number(
      sql.get('SELECT COUNT(*) AS c FROM kdb_kv_versions WHERE namespace = ?', ns)?.c || 0
    );
    return { namespace: ns, commitSeq: seq, liveKeys, versionRows };
  };

  return {
    namespace: ns,
    ensureSchema,
    getCommitSeq,
    get,
    put,
    del,
    delete: del,
    applyBatch,
    createSnapshot,
    iterateSnapshot,
    scanSnapshot,
    getStats,
  };
}

/**
 * Pure-ESM outbox record normalizer for SQLite <-> PostgreSQL crash-recovery outbox.
 */
export function normalizeOutboxOpRecord({
  opType = '',
  entityKey = '',
  sqlText = '',
  params = [],
  objectPut = null,
  createdAtMs = 0,
} = {}) {
  return {
    opType: String(opType || 'sql').slice(0, 64),
    entityKey: String(entityKey || '__global__').slice(0, 128),
    payloadJson: JSON.stringify({
      sql: String(sqlText || ''),
      params: Array.isArray(params) ? params : [],
      ...(objectPut && typeof objectPut === 'object' ? { objectPut } : {}),
    }),
    createdAtMs: Number(createdAtMs) || 0,
  };
}
