/**
 * server-postgres.mjs
 *
 * PostgreSQL multi-tenant relational persistence layer + local SQLite compatibility bridge.
 *
 * Supports:
 * - Structured Cloud SQL / PostgreSQL connection resolution (`DATABASE_URL` or `SQL_HOST` /
 *   `SQL_PORT` / `SQL_USER` / `SQL_PASSWORD` / `SQL_DB_NAME`)
 * - Complete multi-tenant PostgreSQL DDL (`POSTGRES_TENANT_DDL`) covering users, identities,
 *   sessions, workspaces, members, invites, workspace state, runs, jobs, MCP, and KG
 * - Async `createTenantDatabase()` facade working over either a real `pg` Pool or local
 *   `node:sqlite` (`DatabaseSync`) so single-node local dev works with zero external services
 */

export const POSTGRES_TENANT_DDL = `
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_identities (
  identity_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  secret_hash TEXT NOT NULL DEFAULT '',
  credential_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'personal',
  owner_user_id TEXT NOT NULL REFERENCES users(user_id),
  active_domain_pack_id TEXT NOT NULL DEFAULT 'sbi-po-2027',
  byok_key_enc TEXT NOT NULL DEFAULT '',
  quota_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  preferred_key_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  invited_by TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);

CREATE TABLE IF NOT EXISTS workspace_invites (
  invite_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  invited_by TEXT NOT NULL REFERENCES users(user_id),
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at_ms BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON workspace_invites(workspace_id, status);

CREATE TABLE IF NOT EXISTS user_sessions (
  sid TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  active_workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id),
  method TEXT NOT NULL,
  created_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT NOT NULL DEFAULT '',
  last_seen_at_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked);

CREATE TABLE IF NOT EXISTS workspace_meta (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE IF NOT EXISTS threads (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, thread_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_threads_ws_updated ON threads(workspace_id, deleted, updated_at DESC);

CREATE TABLE IF NOT EXISTS study_chats (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'coordinator',
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_message_preview TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 0,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, chat_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_study_chats_ws ON study_chats(workspace_id, deleted, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS artifacts (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  thread_id TEXT NOT NULL DEFAULT '',
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TEXT NOT NULL,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS routines (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  cron_expr TEXT NOT NULL DEFAULT '',
  interval_ms BIGINT NOT NULL DEFAULT 0,
  next_run_ms BIGINT NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS routine_runs (
  run_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  routine_id TEXT NOT NULL,
  routine_name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'cron',
  target_role TEXT NOT NULL DEFAULT 'worker',
  status TEXT NOT NULL DEFAULT 'running',
  started_at TEXT NOT NULL,
  started_at_ms BIGINT NOT NULL,
  finished_at TEXT NOT NULL DEFAULT '',
  finished_at_ms BIGINT NOT NULL DEFAULT 0,
  duration_ms BIGINT NOT NULL DEFAULT 0,
  model_used TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  output_text TEXT NOT NULL DEFAULT '',
  tool_calls_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  findings_hash TEXT NOT NULL DEFAULT '',
  delivery_status TEXT NOT NULL DEFAULT 'delivered',
  error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS agent_runs (
  run_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  actor_user_id TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'sync',
  role TEXT NOT NULL DEFAULT 'worker',
  status TEXT NOT NULL DEFAULT 'queued',
  prompt TEXT NOT NULL DEFAULT '',
  model_used TEXT NOT NULL DEFAULT '',
  last_seq INTEGER NOT NULL DEFAULT 0,
  final_text TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_agent_runs_ws ON agent_runs(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_run_steps (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_run_steps_run ON agent_run_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  actor_user_id TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_jobs_ws ON background_jobs(workspace_id, updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS mcp_connectors (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  transport TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  secrets_enc TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS kg_entities (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  type TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL DEFAULT '',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  mention_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id)
);

CREATE TABLE IF NOT EXISTS kg_edges (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  edge_id TEXT NOT NULL,
  source_entity_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  target_entity_id TEXT NOT NULL,
  weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  evidence TEXT NOT NULL DEFAULT '',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, edge_id)
);

CREATE TABLE IF NOT EXISTS kg_episodes (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  episode_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'chat',
  thread_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  entity_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, episode_id)
);
`;

export function resolvePostgresConfig(env = process.env) {
  const databaseUrl = String(env.DATABASE_URL || "").trim();
  const host = String(env.SQL_HOST || env.PGHOST || "").trim();
  const port = Number.parseInt(String(env.SQL_PORT || env.PGPORT || "5432"), 10) || 5432;
  const user = String(env.SQL_USER || env.PGUSER || "").trim();
  const password = String(env.SQL_PASSWORD || env.PGPASSWORD || "").trim();
  const database = String(env.SQL_DB_NAME || env.PGDATABASE || "ai_kb").trim();
  const sslEnabled =
    String(env.PGSSLMODE || "").trim().toLowerCase() === "require" ||
    String(env.PGSSL || "").trim() === "1";

  if (databaseUrl) {
    return {
      configured: true,
      connectionString: databaseUrl,
      ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    };
  }
  if (host && user) {
    return {
      configured: true,
      host,
      port,
      user,
      password,
      database,
      ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    };
  }
  return { configured: false };
}

/**
 * Convert `?` placeholders to PostgreSQL `$1, $2, ...` while ignoring string literals.
 */
export function convertQuestionPlaceholdersToDollar(sqlText = "") {
  let idx = 0;
  let out = "";
  let inSingle = false;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    if (ch === "'") {
      if (inSingle && sqlText[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (!inSingle && ch === "?") {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export async function createPostgresPool(env = process.env, { pgModule = null } = {}) {
  const cfg = resolvePostgresConfig(env);
  if (!cfg.configured) return null;
  let mod = pgModule;
  if (!mod) {
    try {
      mod = await import("pg");
    } catch {
      return null;
    }
  }
  const PoolCtor = mod.Pool || mod.default?.Pool;
  if (typeof PoolCtor !== "function") return null;
  const { configured: _ignore, ...poolConfig } = cfg;
  return new PoolCtor({
    max: Math.max(2, Number(env.PG_POOL_MAX || 12)),
    idleTimeoutMillis: 30_000,
    ...poolConfig,
  });
}

export function createTenantDatabase({ sqliteDb = null, pgPool = null } = {}) {
  if (pgPool && typeof pgPool.query === "function") {
    return {
      mode: "postgres",
      isDistributed: true,
      async ensureSchema() {
        await pgPool.query(POSTGRES_TENANT_DDL);
      },
      async query(sqlText, params = []) {
        const pgSql = convertQuestionPlaceholdersToDollar(sqlText);
        const res = await pgPool.query(pgSql, params);
        return res.rows || [];
      },
      async queryOne(sqlText, params = []) {
        const rows = await this.query(sqlText, params);
        return rows[0] || null;
      },
      async exec(sqlText, params = []) {
        const pgSql = convertQuestionPlaceholdersToDollar(sqlText);
        const res = await pgPool.query(pgSql, params);
        return { changes: Number(res.rowCount || 0) };
      },
      async transaction(fn) {
        if (typeof pgPool.connect === "function") {
          const client = await pgPool.connect();
          try {
            await client.query("BEGIN");
            const txDb = {
              query: async (q, p = []) => (await client.query(convertQuestionPlaceholdersToDollar(q), p)).rows || [],
              queryOne: async (q, p = []) => (await client.query(convertQuestionPlaceholdersToDollar(q), p)).rows?.[0] || null,
              exec: async (q, p = []) => {
                const r = await client.query(convertQuestionPlaceholdersToDollar(q), p);
                return { changes: Number(r.rowCount || 0) };
              },
            };
            const out = await fn(txDb);
            await client.query("COMMIT");
            return out;
          } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
          } finally {
            client.release();
          }
        }
        return fn(this);
      },
      async close() {
        if (typeof pgPool.end === "function") {
          await pgPool.end();
        }
      },
    };
  }

  if (!sqliteDb) {
    throw new Error("createTenantDatabase requires either pgPool or sqliteDb");
  }

  return {
    mode: "sqlite",
    isDistributed: false,
    async ensureSchema() {
      // Schema is managed by server-edge.mjs SQLite bootstrap
    },
    async query(sqlText, params = []) {
      return sqliteDb.prepare(sqlText).all(...params);
    },
    async queryOne(sqlText, params = []) {
      return sqliteDb.prepare(sqlText).get(...params) || null;
    },
    async exec(sqlText, params = []) {
      const info = sqliteDb.prepare(sqlText).run(...params);
      return { changes: Number(info?.changes ?? 0) };
    },
    async transaction(fn) {
      sqliteDb.exec("BEGIN");
      try {
        const out = await fn(this);
        sqliteDb.exec("COMMIT");
        return out;
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
    },
    async close() {
      // Managed by server-edge lifecycle
    },
  };
}
