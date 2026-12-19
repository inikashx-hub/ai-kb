import crypto from 'node:crypto';
import { Pool } from 'pg';

const SAFE_IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function convertQuestionPlaceholdersToDollar(sqlText = '') {
  const src = String(sqlText || '');
  let out = '';
  let idx = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && src[i + 1] === "'") {
        out += src[i + 1];
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (inDoubleQuote) {
      out += ch;
      if (ch === '"' && src[i + 1] === '"') {
        out += src[i + 1];
        i += 1;
      } else if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      idx += 1;
      out += `$${idx}`;
      continue;
    }
    out += ch;
  }
  return out;
}

export function extractMutatedTableNames(sqlText = '') {
  const src = String(sqlText || '').trim();
  if (!src) return [];
  const names = new Set();
  const patterns = [
    /\bINSERT(?:\s+OR\s+[A-Z]+)?\s+INTO\s+["'`]?([a-zA-Z_][a-zA-Z0-9_]*)["'`]?/gi,
    /\bREPLACE\s+INTO\s+["'`]?([a-zA-Z_][a-zA-Z0-9_]*)["'`]?/gi,
    /\bUPDATE(?:\s+OR\s+[A-Z]+)?\s+["'`]?([a-zA-Z_][a-zA-Z0-9_]*)["'`]?/gi,
    /\bDELETE\s+FROM\s+["'`]?([a-zA-Z_][a-zA-Z0-9_]*)["'`]?/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(src)) !== null) {
      const tbl = String(m[1] || '').trim().toLowerCase();
      if (tbl && SAFE_IDENTIFIER_RE.test(tbl)) {
        names.add(tbl);
      }
    }
  }
  return Array.from(names);
}

export async function createPostgresPool(env = process.env) {
  const connStr = String(
    env?.DATABASE_URL ||
    env?.POSTGRES_URL ||
    env?.AIKB_POSTGRES_URL ||
    env?.PG_CONNECTION_STRING ||
    ''
  ).trim();
  if (!connStr) return null;

  const sslMode = String(env?.PGSSLMODE || '').trim().toLowerCase();
  const useSsl = sslMode === 'require' || /sslmode=require/i.test(connStr)
    ? { rejectUnauthorized: sslMode === 'verify-full' }
    : undefined;

  const pool = new Pool({
    connectionString: connStr,
    max: Math.max(2, Math.min(32, Number(env?.AIKB_PG_POOL_MAX || 12) || 12)),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ...(useSsl ? { ssl: useSsl } : {}),
  });

  try {
    await pool.query('SELECT 1');
    return pool;
  } catch (err) {
    console.warn(`[postgres] Unable to connect to configured Postgres URL (${err?.message || 'error'}); falling back to SQLite.`);
    try { await pool.end(); } catch {}
    return null;
  }
}

const PG_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS runtime_kv_state (
    kv_key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at_ms BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_dcr_clients (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at_ms BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ws_tickets (
    ticket TEXT PRIMARY KEY,
    expires_at_ms BIGINT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    workspace_id TEXT NOT NULL DEFAULT 'default',
    role TEXT NOT NULL DEFAULT 'owner'
  )`,
  `CREATE TABLE IF NOT EXISTS auth_challenges (
    challenge TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}'
  )`,
  `CREATE TABLE IF NOT EXISTS shares (
    token TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    title TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'worker',
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS browser_sessions (
    session_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    run_id TEXT NOT NULL DEFAULT '',
    job_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL DEFAULT '',
    profile_dir TEXT NOT NULL DEFAULT '',
    handoff_downloads_dir TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    controller TEXT NOT NULL DEFAULT 'human',
    privacy_mode INTEGER NOT NULL DEFAULT 1,
    reason TEXT NOT NULL DEFAULT '',
    runner TEXT NOT NULL DEFAULT 'playwright',
    interactive_elements_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'owner',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_identities (
    identity_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    credential_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE (provider, subject)
  )`,
  `CREATE TABLE IF NOT EXISTS workspaces (
    workspace_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'personal',
    owner_user_id TEXT NOT NULL,
    active_domain_pack_id TEXT NOT NULL DEFAULT 'sbi-po',
    seal_secret TEXT NOT NULL DEFAULT '',
    encrypted_byok_key TEXT NOT NULL DEFAULT '',
    quota_policy_json TEXT NOT NULL DEFAULT '{}',
    sync_revision BIGINT NOT NULL DEFAULT 0,
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS workspace_invites (
    invite_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'member',
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    expires_at_ms BIGINT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workspace_sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    active_workspace_id TEXT NOT NULL DEFAULT 'default',
    method TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    expires_at_ms BIGINT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS background_jobs (
    job_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    text TEXT NOT NULL,
    model_used TEXT NOT NULL,
    effective_thinking_level TEXT NOT NULL,
    fallback_from TEXT NOT NULL,
    requested_thinking_level TEXT NOT NULL,
    tool_calls_json TEXT NOT NULL,
    trace_steps_json TEXT NOT NULL,
    added_sources_json TEXT NOT NULL,
    pending_tool_json TEXT NOT NULL DEFAULT '',
    paused_state_json TEXT NOT NULL DEFAULT '',
    checkpoint_json TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    actor_user_id TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS agent_runs (
    run_id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL DEFAULT '',
    workspace_id TEXT NOT NULL DEFAULT 'default',
    actor_user_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'chat',
    status TEXT NOT NULL DEFAULT 'queued',
    sandbox_mode TEXT NOT NULL DEFAULT 'cloud_vm',
    model_used TEXT NOT NULL DEFAULT '',
    fallback_from TEXT NOT NULL DEFAULT '',
    current_step INTEGER NOT NULL DEFAULT 0,
    max_steps INTEGER NOT NULL DEFAULT 16,
    slice_rounds INTEGER NOT NULL DEFAULT 3,
    current_round INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL DEFAULT '',
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    added_sources_json TEXT NOT NULL DEFAULT '[]',
    pending_tool_json TEXT NOT NULL DEFAULT '',
    compaction_summary TEXT NOT NULL DEFAULT '',
    checkpoint_json TEXT NOT NULL DEFAULT '',
    queued_payload_json TEXT NOT NULL DEFAULT '',
    progent_policy_json TEXT NOT NULL DEFAULT '',
    recap_graph_json TEXT NOT NULL DEFAULT '',
    focus_state_json TEXT NOT NULL DEFAULT '',
    dtoc_state_json TEXT NOT NULL DEFAULT '',
    context_pilot_json TEXT NOT NULL DEFAULT '',
    external_read_epoch TEXT NOT NULL DEFAULT '',
    queue_seq BIGINT NOT NULL DEFAULT 0,
    heartbeat_ms BIGINT NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_at_ms BIGINT NOT NULL
  )`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS progent_policy_json TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS recap_graph_json TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS focus_state_json TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS dtoc_state_json TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS context_pilot_json TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS external_read_epoch TEXT NOT NULL DEFAULT ''`,
  `CREATE TABLE IF NOT EXISTS agent_side_effect_ledger (
    run_id TEXT NOT NULL,
    step_seq INTEGER NOT NULL,
    arg_digest_sha256 TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    tool_name TEXT NOT NULL DEFAULT '',
    call_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'committed',
    external_epoch TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}',
    result_digest_sha256 TEXT NOT NULL DEFAULT '',
    committed_at_ms BIGINT NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (run_id, step_seq, arg_digest_sha256)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pg_side_effect_ws ON agent_side_effect_ledger (workspace_id, committed_at_ms DESC)`,
  `CREATE TABLE IF NOT EXISTS agent_run_steps (
    id BIGSERIAL PRIMARY KEY,
    run_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    seq INTEGER NOT NULL,
    round INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL,
    tool_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'done',
    summary TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    checkpoint_json TEXT NOT NULL DEFAULT '',
    evidence_hash TEXT NOT NULL DEFAULT '',
    prev_evidence_hash TEXT NOT NULL DEFAULT '',
    libos_meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default'`,
  `ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS evidence_hash TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS prev_evidence_hash TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS libos_meta_json TEXT NOT NULL DEFAULT '{}'`,
  `CREATE INDEX IF NOT EXISTS idx_pg_agent_run_steps_run_seq ON agent_run_steps (run_id, seq)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_agent_run_steps_run_seq_uniq ON agent_run_steps (run_id, seq)`,
  `CREATE TABLE IF NOT EXISTS agent_artifact_provenance (
    workspace_id TEXT NOT NULL DEFAULT 'default',
    artifact_key TEXT NOT NULL,
    run_id TEXT NOT NULL DEFAULT '',
    step_seq INTEGER NOT NULL DEFAULT 0,
    artifact_kind TEXT NOT NULL DEFAULT 'workspace_file',
    author_role TEXT NOT NULL DEFAULT 'worker',
    trust_role TEXT NOT NULL DEFAULT 'self_authored_untrusted',
    max_trust_role TEXT NOT NULL DEFAULT 'self_authored_untrusted',
    self_authored INTEGER NOT NULL DEFAULT 1,
    tainted INTEGER NOT NULL DEFAULT 0,
    content_digest_sha256 TEXT NOT NULL DEFAULT '',
    evidence_hash TEXT NOT NULL DEFAULT '',
    provenance_hash TEXT NOT NULL DEFAULT '',
    endorsed INTEGER NOT NULL DEFAULT 0,
    endorsed_by TEXT NOT NULL DEFAULT '',
    endorsed_at TEXT NOT NULL DEFAULT '',
    record_json TEXT NOT NULL DEFAULT '{}',
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, artifact_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pg_agent_art_prov_run ON agent_artifact_provenance (run_id, updated_at_ms DESC)`,
  `CREATE TABLE IF NOT EXISTS agent_run_events (
    id BIGSERIAL PRIMARY KEY,
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_agent_run_events_run_seq ON agent_run_events (run_id, seq)`,
  `CREATE TABLE IF NOT EXISTS run_artifacts (
    artifact_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    tool_name TEXT NOT NULL DEFAULT '',
    round INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    object_key TEXT NOT NULL DEFAULT '',
    byte_length INTEGER NOT NULL DEFAULT 0,
    confidentiality TEXT NOT NULL DEFAULT 'internal',
    integrity TEXT NOT NULL DEFAULT 'trusted_internal',
    ifc_meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at_ms BIGINT NOT NULL
  )`,
  `ALTER TABLE run_artifacts ADD COLUMN IF NOT EXISTS confidentiality TEXT NOT NULL DEFAULT 'internal'`,
  `ALTER TABLE run_artifacts ADD COLUMN IF NOT EXISTS integrity TEXT NOT NULL DEFAULT 'trusted_internal'`,
  `ALTER TABLE run_artifacts ADD COLUMN IF NOT EXISTS ifc_meta_json TEXT NOT NULL DEFAULT '{}'`,
  `CREATE INDEX IF NOT EXISTS idx_pg_run_artifacts_run ON run_artifacts (run_id)`,
  `CREATE TABLE IF NOT EXISTS mcp_registry_state (
    workspace_id TEXT PRIMARY KEY,
    routing_config_json TEXT NOT NULL DEFAULT '{}',
    builtin_overrides_json TEXT NOT NULL DEFAULT '{}',
    eval_history_json TEXT NOT NULL DEFAULT '[]',
    updated_at_ms BIGINT NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_connectors (
    workspace_id TEXT NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    transport TEXT NOT NULL DEFAULT 'streamable_http',
    enabled INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL DEFAULT '{}',
    secrets_enc TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_telemetry (
    workspace_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    entries_json TEXT NOT NULL DEFAULT '[]',
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, server_id)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_tool_vectors (
    workspace_id TEXT NOT NULL,
    tool_key TEXT NOT NULL,
    server_id TEXT NOT NULL DEFAULT '',
    manifest_digest TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL DEFAULT 'gemini-embedding-2',
    dims INTEGER NOT NULL DEFAULT 0,
    vector_json TEXT NOT NULL DEFAULT '[]',
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, tool_key)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_tool_transitions (
    workspace_id TEXT NOT NULL,
    role TEXT NOT NULL,
    prev_tool TEXT NOT NULL,
    next_tool TEXT NOT NULL,
    transition_count INTEGER NOT NULL DEFAULT 0,
    success_count INTEGER NOT NULL DEFAULT 0,
    last_used_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, role, prev_tool, next_tool)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_pending_approvals (
    workspace_id TEXT NOT NULL,
    approval_id TEXT NOT NULL,
    state_json TEXT NOT NULL DEFAULT '{}',
    created_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, approval_id)
  )`,
  `CREATE TABLE IF NOT EXISTS workspace_pg_sync_tables (
    workspace_id TEXT NOT NULL,
    table_name TEXT NOT NULL,
    rows_json TEXT NOT NULL DEFAULT '[]',
    revision BIGINT NOT NULL DEFAULT 0,
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, table_name)
  )`,
];

export const POSTGRES_TENANT_DDL = PG_SCHEMA_STATEMENTS.join(';\n');

export function createTenantDatabase({ sqliteDb = null, pgPool = null } = {}) {
  const isPg = Boolean(pgPool && typeof pgPool.query === 'function');
  let schemaEnsured = false;

  const query = async (sqlText, params = []) => {
    if (isPg) {
      const converted = convertQuestionPlaceholdersToDollar(sqlText);
      const res = await pgPool.query(converted, params);
      return res.rows || [];
    }
    if (!sqliteDb) return [];
    const stmt = sqliteDb.prepare(sqlText);
    return stmt.all(...params);
  };

  const queryOne = async (sqlText, params = []) => {
    const rows = await query(sqlText, params);
    return rows[0] || null;
  };

  const exec = async (sqlText, params = []) => {
    if (isPg) {
      const converted = convertQuestionPlaceholdersToDollar(sqlText);
      const res = await pgPool.query(converted, params);
      return { changes: Number(res.rowCount || 0) };
    }
    if (!sqliteDb) return { changes: 0 };
    if (!params || params.length === 0) {
      sqliteDb.exec(sqlText);
      return { changes: 0 };
    }
    const res = sqliteDb.prepare(sqlText).run(...params);
    return { changes: Number(res?.changes || 0) };
  };

  const ensureSchema = async () => {
    if (!isPg || schemaEnsured) return { ok: true, mode: isPg ? 'postgres' : 'sqlite' };
    for (const stmt of PG_SCHEMA_STATEMENTS) {
      await pgPool.query(stmt);
    }
    schemaEnsured = true;
    return { ok: true, mode: 'postgres' };
  };

  return {
    mode: isPg ? 'postgres' : 'sqlite',
    pgPool: isPg ? pgPool : null,
    sqliteDb,
    ensureSchema,
    query,
    queryOne,
    exec,
  };
}

export function createPostgresWorkspaceSync({ pgPool = null, coordinator = null } = {}) {
  const enabled = Boolean(pgPool && typeof pgPool.query === 'function');

  const getRevision = async (workspaceId = 'default') => {
    if (!enabled) return 0;
    const row = await pgPool.query(
      'SELECT COALESCE(MAX(revision), 0) AS rev FROM workspace_pg_sync_tables WHERE workspace_id = $1',
      [String(workspaceId || 'default')]
    );
    return Number(row?.rows?.[0]?.rev || 0);
  };

  const listAllWorkspaceIdsForScheduler = async () => {
    if (!enabled) return ['default'];
    const res = await pgPool.query(
      `SELECT workspace_id FROM workspaces
       UNION
       SELECT DISTINCT workspace_id FROM workspace_pg_sync_tables`
    );
    const ids = (res?.rows || []).map(r => String(r.workspace_id || '').trim()).filter(Boolean);
    if (!ids.includes('default')) ids.unshift('default');
    return ids;
  };

  const readSqliteTableRows = (sqliteDb, tableName) => {
    if (!sqliteDb || !SAFE_IDENTIFIER_RE.test(tableName)) return null;
    try {
      const exists = sqliteDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(tableName);
      if (!exists) return null;
      return sqliteDb.prepare(`SELECT * FROM "${tableName}"`).all();
    } catch {
      return null;
    }
  };

  const flushTablesToPg = async ({ workspaceId = 'default', sqliteDb = null, tableNames = [] } = {}) => {
    if (!enabled || !sqliteDb) return { flushed: false, revision: 0 };
    const cleanWs = String(workspaceId || 'default').trim() || 'default';
    const tables = Array.from(
      new Set((Array.isArray(tableNames) ? tableNames : []).map(t => String(t || '').trim().toLowerCase()).filter(t => SAFE_IDENTIFIER_RE.test(t)))
    );
    if (tables.length === 0) return { flushed: false, revision: 0 };

    const nowMs = Date.now();
    const curRev = await getRevision(cleanWs);
    const nextRev = curRev + 1;

    for (const tbl of tables) {
      const rows = readSqliteTableRows(sqliteDb, tbl);
      if (rows === null) continue;
      await pgPool.query(
        `INSERT INTO workspace_pg_sync_tables (workspace_id, table_name, rows_json, revision, updated_at_ms)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, table_name) DO UPDATE SET
           rows_json = excluded.rows_json,
           revision = excluded.revision,
           updated_at_ms = excluded.updated_at_ms`,
        [cleanWs, tbl, JSON.stringify(rows), nextRev, nowMs]
      );
      if (tbl === 'shares') {
        for (const r of rows) {
          if (!r?.token) continue;
          await pgPool.query(
            `INSERT INTO shares (token, workspace_id, title, role, data_json, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (token) DO UPDATE SET
               workspace_id = excluded.workspace_id,
               title = excluded.title,
               role = excluded.role,
               data_json = excluded.data_json`,
            [String(r.token), cleanWs, String(r.title || ''), String(r.role || 'worker'), String(r.data_json || '{}'), String(r.created_at || new Date(nowMs).toISOString())]
          ).catch(() => {});
        }
      }
    }

    if (coordinator?.isClustered && typeof coordinator.publish === 'function') {
      void coordinator.publish('edge:ws:sync', {
        workspaceId: cleanWs,
        revision: nextRev,
        originReplicaId: coordinator.replicaId || '',
        atMs: nowMs,
      }).catch(() => {});
    }

    return { flushed: true, revision: nextRev };
  };

  const hydrateWorkspaceFromPg = async ({
    workspaceId = 'default',
    sqliteDb = null,
    currentRevision = 0,
    force = false,
  } = {}) => {
    if (!enabled || !sqliteDb) return { hydrated: false, revision: currentRevision };
    const cleanWs = String(workspaceId || 'default').trim() || 'default';
    const remoteRev = await getRevision(cleanWs);
    if (!force && remoteRev <= currentRevision) {
      return { hydrated: false, revision: remoteRev };
    }
    const res = await pgPool.query(
      'SELECT table_name, rows_json, revision FROM workspace_pg_sync_tables WHERE workspace_id = $1 ORDER BY table_name ASC',
      [cleanWs]
    );
    const tableRows = res?.rows || [];
    if (!tableRows.length) {
      return { hydrated: false, revision: remoteRev };
    }

    sqliteDb.exec('BEGIN IMMEDIATE');
    try {
      for (const entry of tableRows) {
        const tbl = String(entry.table_name || '').trim().toLowerCase();
        if (!SAFE_IDENTIFIER_RE.test(tbl)) continue;
        const tblExists = sqliteDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl);
        if (!tblExists) continue;
        const colInfo = sqliteDb.prepare(`PRAGMA table_info("${tbl}")`).all();
        const validCols = new Set(colInfo.map(c => c.name));
        let parsedRows = [];
        try { parsedRows = JSON.parse(String(entry.rows_json || '[]')); } catch {}
        if (!Array.isArray(parsedRows)) continue;

        sqliteDb.exec(`DELETE FROM "${tbl}"`);
        for (const row of parsedRows) {
          if (!row || typeof row !== 'object') continue;
          const cols = Object.keys(row).filter(k => validCols.has(k));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const quotedCols = cols.map(c => `"${c}"`).join(', ');
          const values = cols.map(c => row[c] === undefined ? null : row[c]);
          sqliteDb.prepare(`INSERT OR REPLACE INTO "${tbl}" (${quotedCols}) VALUES (${placeholders})`).run(...values);
        }
      }
      sqliteDb.exec('COMMIT');
    } catch (err) {
      try { sqliteDb.exec('ROLLBACK'); } catch {}
      throw err;
    }

    return { hydrated: true, revision: remoteRev };
  };

  return {
    enabled,
    getRevision,
    listAllWorkspaceIdsForScheduler,
    flushTablesToPg,
    hydrateWorkspaceFromPg,
  };
}
