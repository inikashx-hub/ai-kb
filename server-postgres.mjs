/**
 * server-postgres.mjs
 *
 * PostgreSQL + SQLite dual database facade, full multi-tenant DDL,
 * and revision-tracked workspace synchronization across replicas.
 *
 * - If `DATABASE_URL`, `POSTGRES_URL`, or `SQL_HOST`/`PGHOST` is configured, connects via `pg.Pool`.
 * - Otherwise gracefully operates on the local SQLite database without changing API semantics.
 * - Converts SQLite `?` positional placeholders to Postgres `$1, $2, ...` automatically.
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
  UNIQUE (provider, subject)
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
  label TEXT NOT NULL DEFAULT '',
  created_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT NOT NULL DEFAULT '',
  last_seen_at_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked);

CREATE TABLE IF NOT EXISTS workspace_revisions (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspace_meta (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE IF NOT EXISTS threads (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'worker',
  status TEXT NOT NULL DEFAULT 'idle',
  pinned INTEGER NOT NULL DEFAULT 0,
  sort_order BIGINT NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_threads_ws_updated ON threads(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS reminders (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  fire_at_ms BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_reminders_due ON reminders(status, fire_at_ms);

CREATE TABLE IF NOT EXISTS notifications (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'info',
  thread_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS routines (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  schedule_kind TEXT NOT NULL DEFAULT 'daily',
  schedule_value TEXT NOT NULL DEFAULT '08:00',
  timezone_offset_min INTEGER NOT NULL DEFAULT 330,
  goal_prompt TEXT NOT NULL DEFAULT '',
  topic_scope TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT 'coordinator',
  allowed_connectors_json TEXT NOT NULL DEFAULT '[]',
  notify_mode TEXT NOT NULL DEFAULT 'always',
  event_source_json TEXT NOT NULL DEFAULT '{}',
  webhook_secret TEXT NOT NULL DEFAULT '',
  last_run_at TEXT NOT NULL DEFAULT '',
  next_run_ms BIGINT NOT NULL DEFAULT 0,
  last_job_id TEXT NOT NULL DEFAULT '',
  last_status TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_routines_due ON routines(enabled, next_run_ms);

CREATE TABLE IF NOT EXISTS routine_runs (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  routine_id TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT 'worker',
  job_id TEXT NOT NULL DEFAULT '',
  trigger_source TEXT NOT NULL DEFAULT 'schedule',
  status TEXT NOT NULL DEFAULT 'running',
  started_at TEXT NOT NULL DEFAULT '',
  started_at_ms BIGINT NOT NULL DEFAULT 0,
  finished_at TEXT NOT NULL DEFAULT '',
  finished_at_ms BIGINT NOT NULL DEFAULT 0,
  duration_ms BIGINT NOT NULL DEFAULT 0,
  model_used TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  output_text TEXT NOT NULL DEFAULT '',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  findings_hash TEXT NOT NULL DEFAULT '',
  delivery_status TEXT NOT NULL DEFAULT 'pending',
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, run_id)
);

CREATE TABLE IF NOT EXISTS shares (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'worker',
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, token)
);
CREATE INDEX IF NOT EXISTS idx_pg_shares_token ON shares(token);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL DEFAULT '',
  auth TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, endpoint)
);

CREATE TABLE IF NOT EXISTS workspace_docs (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  key_path TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, key_path)
);

CREATE TABLE IF NOT EXISTS workspace_doc_revisions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  doc_key TEXT NOT NULL,
  version INTEGER NOT NULL,
  root_id TEXT NOT NULL DEFAULT '',
  hash61 TEXT NOT NULL DEFAULT '',
  content_bytes INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'doc_write',
  reason TEXT NOT NULL DEFAULT '',
  grammar_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, doc_key, version)
);
CREATE INDEX IF NOT EXISTS idx_pg_ws_doc_rev_key ON workspace_doc_revisions(workspace_id, doc_key, version DESC);

CREATE TABLE IF NOT EXISTS aerosketch_streams (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  stream_key TEXT NOT NULL,
  dim INTEGER NOT NULL DEFAULT 6,
  total_samples INTEGER NOT NULL DEFAULT 0,
  min_ts_ms BIGINT NOT NULL DEFAULT 0,
  max_ts_ms BIGINT NOT NULL DEFAULT 0,
  sketch_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, stream_key)
);

CREATE TABLE IF NOT EXISTS cav_merkle_nodes (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  composite_key TEXT NOT NULL,
  namespace TEXT NOT NULL DEFAULT 'meta',
  item_key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at_ms BIGINT NOT NULL DEFAULT 0,
  tombstone INTEGER NOT NULL DEFAULT 0,
  value_hash TEXT NOT NULL DEFAULT '',
  chain_hash TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  history_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, composite_key)
);
CREATE INDEX IF NOT EXISTS idx_pg_cav_merkle_ns_ver ON cav_merkle_nodes(workspace_id, namespace, version DESC);

CREATE TABLE IF NOT EXISTS outbox_items (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'study',
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  job_id TEXT NOT NULL DEFAULT '',
  routine_id TEXT NOT NULL DEFAULT '',
  content_preview TEXT NOT NULL DEFAULT '',
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'unread',
  priority TEXT NOT NULL DEFAULT 'normal',
  created_at TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS followups (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT 'coordinator',
  due_at_ms BIGINT NOT NULL DEFAULT 0,
  prompt TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_followups_due ON followups(status, due_at_ms);

CREATE TABLE IF NOT EXISTS local_nodes (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  node_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'darwin',
  status TEXT NOT NULL DEFAULT 'active',
  capabilities_json TEXT NOT NULL DEFAULT '["fs_read","terminal_exec"]',
  lease_expires_at_ms BIGINT NOT NULL DEFAULT 0,
  paired_at TEXT NOT NULL DEFAULT '',
  last_heartbeat_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, node_id)
);

CREATE TABLE IF NOT EXISTS consumed_push_tokens (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  jti TEXT NOT NULL,
  expires_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, jti)
);

CREATE TABLE IF NOT EXISTS domain_packs (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  is_builtin_override INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS ingestion_cursors (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  slot_id TEXT NOT NULL DEFAULT '',
  cursor_value TEXT NOT NULL DEFAULT '',
  watch_channel_id TEXT NOT NULL DEFAULT '',
  watch_resource_id TEXT NOT NULL DEFAULT '',
  watch_token_hash TEXT NOT NULL DEFAULT '',
  watch_expires_at_ms BIGINT NOT NULL DEFAULT 0,
  last_polled_at_ms BIGINT NOT NULL DEFAULT 0,
  last_event_at_ms BIGINT NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idle',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, source_key)
);

CREATE TABLE IF NOT EXISTS webhook_sources (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT 'General',
  topic_tags_json TEXT NOT NULL DEFAULT '[]',
  default_priority TEXT NOT NULL DEFAULT 'normal',
  target_routine_id TEXT NOT NULL DEFAULT '',
  auto_triage INTEGER NOT NULL DEFAULT 0,
  secret_hash TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_event_at_ms BIGINT NOT NULL DEFAULT 0,
  event_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS ingested_events (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  dedup_hash TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  slot_id TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  urgency TEXT NOT NULL DEFAULT 'normal',
  expected_utility DOUBLE PRECISION NOT NULL DEFAULT 0.72,
  payload_json TEXT NOT NULL DEFAULT '{}',
  decision TEXT NOT NULL DEFAULT '',
  outbox_id TEXT NOT NULL DEFAULT '',
  routine_job_id TEXT NOT NULL DEFAULT '',
  triage_tier TEXT NOT NULL DEFAULT '',
  triage_model TEXT NOT NULL DEFAULT '',
  triage_verdict TEXT NOT NULL DEFAULT '',
  triage_reason TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT '',
  diff_status TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL DEFAULT '',
  ingested_at_ms BIGINT NOT NULL DEFAULT 0,
  processed_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, dedup_hash)
);

CREATE TABLE IF NOT EXISTS passkeys (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  algorithm INTEGER NOT NULL DEFAULT -7,
  public_key_spki TEXT NOT NULL DEFAULT '',
  transports_json TEXT NOT NULL DEFAULT '[]',
  sign_count BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, credential_id)
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  challenge TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'login',
  expires_at_ms BIGINT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS ws_tickets (
  ticket TEXT PRIMARY KEY,
  expires_at_ms BIGINT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL DEFAULT 'owner'
);

CREATE TABLE IF NOT EXISTS browser_sessions (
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
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  expires_at_ms BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pg_browser_sessions_ws ON browser_sessions(workspace_id, expires_at_ms);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  nonce_hash TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'curated_mcp',
  provider_id TEXT NOT NULL DEFAULT '',
  slot TEXT NOT NULL DEFAULT '',
  pack_id TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT 'default',
  meta_json TEXT NOT NULL DEFAULT '{}',
  expires_at_ms BIGINT NOT NULL,
  created_at_ms BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS oauth_dcr_clients (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  issuer TEXT NOT NULL,
  resource TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL,
  client_secret_enc TEXT NOT NULL DEFAULT '',
  token_auth_method TEXT NOT NULL DEFAULT 'none',
  registration_json TEXT NOT NULL DEFAULT '{}',
  expires_at_ms BIGINT NOT NULL DEFAULT 0,
  updated_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, issuer, resource)
);

CREATE TABLE IF NOT EXISTS study_chats (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'worker',
  status TEXT NOT NULL DEFAULT 'idle',
  subject TEXT NOT NULL DEFAULT '',
  folder TEXT NOT NULL DEFAULT 'General',
  tags_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  turn_count INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (workspace_id, thread_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_study_chats_ws ON study_chats(workspace_id, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS study_chat_chunks (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  chunk_id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  chunk_idx INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  folder TEXT NOT NULL DEFAULT 'General',
  tags_text TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL DEFAULT '[]',
  hooks_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  vec_f32 BYTEA,
  vec_b1 TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, chunk_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_study_chat_chunks_thread ON study_chat_chunks(workspace_id, thread_id, chunk_idx);

CREATE TABLE IF NOT EXISTS artifacts (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  thread_id TEXT NOT NULL DEFAULT '',
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TEXT NOT NULL DEFAULT '',
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS source_state_snapshots (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'workspace_doc',
  content_digest TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL DEFAULT '{}',
  last_seen_ms BIGINT NOT NULL DEFAULT 0,
  last_diff_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, source_key)
);

CREATE TABLE IF NOT EXISTS kg_entities (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  entity_key TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT 'chat',
  salience DOUBLE PRECISION NOT NULL DEFAULT 0.65,
  mention_count INTEGER NOT NULL DEFAULT 1,
  meta_json TEXT NOT NULL DEFAULT '{}',
  last_seen_ms BIGINT NOT NULL DEFAULT 0,
  valid_from_ms BIGINT NOT NULL DEFAULT 0,
  valid_to_ms BIGINT DEFAULT NULL,
  PRIMARY KEY (workspace_id, entity_key)
);

CREATE TABLE IF NOT EXISTS kg_entity_versions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT 'chat',
  salience DOUBLE PRECISION NOT NULL DEFAULT 0.65,
  mention_count INTEGER NOT NULL DEFAULT 1,
  meta_json TEXT NOT NULL DEFAULT '{}',
  valid_from_ms BIGINT NOT NULL DEFAULT 0,
  valid_to_ms BIGINT DEFAULT NULL,
  PRIMARY KEY (workspace_id, version_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_kg_ent_ver ON kg_entity_versions(workspace_id, entity_key, valid_from_ms, valid_to_ms);

CREATE TABLE IF NOT EXISTS kg_edges (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  edge_id TEXT NOT NULL,
  from_key TEXT NOT NULL DEFAULT '',
  to_key TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT '',
  weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  source_kind TEXT NOT NULL DEFAULT 'chat',
  last_seen_ms BIGINT NOT NULL DEFAULT 0,
  valid_from_ms BIGINT NOT NULL DEFAULT 0,
  valid_to_ms BIGINT DEFAULT NULL,
  PRIMARY KEY (workspace_id, edge_id)
);

CREATE TABLE IF NOT EXISTS kg_edge_versions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL,
  edge_id TEXT NOT NULL,
  from_key TEXT NOT NULL DEFAULT '',
  to_key TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT '',
  weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  source_kind TEXT NOT NULL DEFAULT 'chat',
  valid_from_ms BIGINT NOT NULL DEFAULT 0,
  valid_to_ms BIGINT DEFAULT NULL,
  PRIMARY KEY (workspace_id, version_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_kg_edge_ver ON kg_edge_versions(workspace_id, edge_id, valid_from_ms, valid_to_ms);

CREATE TABLE IF NOT EXISTS kg_episodes (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  episode_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'chat',
  source_ref TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  entity_keys_json TEXT NOT NULL DEFAULT '[]',
  salience DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  taint_status TEXT NOT NULL DEFAULT 'approved',
  tainted_reason TEXT NOT NULL DEFAULT '',
  occurred_at_ms BIGINT NOT NULL DEFAULT 0,
  vec_b1 TEXT NOT NULL DEFAULT '',
  vec_i8 TEXT NOT NULL DEFAULT '',
  vec_scale DOUBLE PRECISION NOT NULL DEFAULT 0,
  vec_kind TEXT NOT NULL DEFAULT 'local',
  vec_dim INTEGER NOT NULL DEFAULT 256,
  PRIMARY KEY (workspace_id, episode_id),
  UNIQUE (workspace_id, content_hash)
);

CREATE TABLE IF NOT EXISTS kg_tiger_edges (
  workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  sim DOUBLE PRECISION NOT NULL DEFAULT 0,
  target_time_ms BIGINT NOT NULL DEFAULT 0,
  valid_from_ms BIGINT NOT NULL DEFAULT 0,
  valid_to_ms BIGINT DEFAULT NULL,
  is_temporal_bridge INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, source_id, target_id)
);
CREATE INDEX IF NOT EXISTS idx_pg_kg_tiger_src ON kg_tiger_edges(workspace_id, source_id);

CREATE TABLE IF NOT EXISTS agent_runs (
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
  slice_rounds INTEGER NOT NULL DEFAULT 6,
  current_round INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL DEFAULT '',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  added_sources_json TEXT NOT NULL DEFAULT '[]',
  pending_tool_json TEXT NOT NULL DEFAULT '',
  compaction_summary TEXT NOT NULL DEFAULT '',
  checkpoint_json TEXT NOT NULL DEFAULT '',
  queued_payload_json TEXT NOT NULL DEFAULT '',
  queue_seq BIGINT NOT NULL DEFAULT 0,
  heartbeat_ms BIGINT NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  updated_at_ms BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pg_agent_runs_ws ON agent_runs(workspace_id, updated_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_pg_agent_runs_queue ON agent_runs(status, queue_seq ASC);

CREATE TABLE IF NOT EXISTS agent_run_steps (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  seq INTEGER NOT NULL,
  round INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  tool_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done',
  summary TEXT NOT NULL DEFAULT '',
  duration_ms BIGINT NOT NULL DEFAULT 0,
  checkpoint_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pg_run_steps_run ON agent_run_steps(run_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_run_steps_run_seq_uniq ON agent_run_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS agent_run_events (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pg_run_events_run ON agent_run_events(run_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_run_events_run_seq_uniq ON agent_run_events(run_id, seq);

CREATE TABLE IF NOT EXISTS run_artifacts (
  artifact_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  tool_name TEXT NOT NULL DEFAULT '',
  round INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  object_key TEXT NOT NULL DEFAULT '',
  byte_length BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  updated_at_ms BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pg_run_artifacts_run ON run_artifacts(run_id);

CREATE TABLE IF NOT EXISTS runtime_kv_state (
  kv_key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL DEFAULT '{}',
  updated_at_ms BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS background_jobs (
  job_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'chat',
  status TEXT NOT NULL DEFAULT 'queued',
  text TEXT NOT NULL DEFAULT '',
  model_used TEXT NOT NULL DEFAULT '',
  effective_thinking_level TEXT NOT NULL DEFAULT 'HIGH',
  fallback_from TEXT NOT NULL DEFAULT '',
  requested_thinking_level TEXT NOT NULL DEFAULT 'HIGH',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  trace_steps_json TEXT NOT NULL DEFAULT '[]',
  added_sources_json TEXT NOT NULL DEFAULT '[]',
  pending_tool_json TEXT NOT NULL DEFAULT '',
  paused_state_json TEXT NOT NULL DEFAULT '',
  checkpoint_json TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  updated_at_ms BIGINT NOT NULL DEFAULT 0,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  actor_user_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pg_jobs_ws ON background_jobs(workspace_id, updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS mcp_connectors (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  transport TEXT NOT NULL DEFAULT 'streamable_http',
  enabled INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL DEFAULT '{}',
  secrets_enc TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS mcp_registry_state (
  workspace_id TEXT PRIMARY KEY,
  routing_config_json TEXT NOT NULL DEFAULT '{}',
  builtin_overrides_json TEXT NOT NULL DEFAULT '{}',
  eval_history_json TEXT NOT NULL DEFAULT '[]',
  updated_at_ms BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mcp_pending_approvals (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  approval_id TEXT NOT NULL,
  state_json TEXT NOT NULL DEFAULT '{}',
  created_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, approval_id)
);

CREATE TABLE IF NOT EXISTS mcp_telemetry (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  server_id TEXT NOT NULL,
  entries_json TEXT NOT NULL DEFAULT '[]',
  updated_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, server_id)
);

CREATE TABLE IF NOT EXISTS mcp_tool_vectors (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  tool_key TEXT NOT NULL,
  server_id TEXT NOT NULL DEFAULT '',
  manifest_digest TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  dims INTEGER NOT NULL DEFAULT 0,
  vector_json TEXT NOT NULL DEFAULT '[]',
  updated_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, tool_key)
);

CREATE TABLE IF NOT EXISTS mcp_tool_transitions (
  workspace_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL,
  prev_tool TEXT NOT NULL,
  next_tool TEXT NOT NULL,
  transition_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  last_used_at_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, role, prev_tool, next_tool)
);

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS job_id TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS sandbox_mode TEXT NOT NULL DEFAULT 'cloud_vm';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS fallback_from TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS current_step INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS max_steps INTEGER NOT NULL DEFAULT 16;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS slice_rounds INTEGER NOT NULL DEFAULT 6;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS current_round INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS text TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS tool_calls_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS added_sources_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS pending_tool_json TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS compaction_summary TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS queued_payload_json TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS queue_seq BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS heartbeat_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS updated_at_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS round INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS tool_name TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done';
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS duration_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_run_steps ADD COLUMN IF NOT EXISTS checkpoint_json TEXT NOT NULL DEFAULT '';
ALTER TABLE run_artifacts ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE run_artifacts ADD COLUMN IF NOT EXISTS object_key TEXT NOT NULL DEFAULT '';
ALTER TABLE kg_entities ADD COLUMN IF NOT EXISTS valid_from_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE kg_entities ADD COLUMN IF NOT EXISTS valid_to_ms BIGINT DEFAULT NULL;
ALTER TABLE kg_edges ADD COLUMN IF NOT EXISTS valid_from_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE kg_edges ADD COLUMN IF NOT EXISTS valid_to_ms BIGINT DEFAULT NULL;
ALTER TABLE kg_episodes ADD COLUMN IF NOT EXISTS vec_b1 TEXT NOT NULL DEFAULT '';
ALTER TABLE kg_episodes ADD COLUMN IF NOT EXISTS vec_i8 TEXT NOT NULL DEFAULT '';
ALTER TABLE kg_episodes ADD COLUMN IF NOT EXISTS vec_scale DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE kg_episodes ADD COLUMN IF NOT EXISTS vec_kind TEXT NOT NULL DEFAULT 'local';
ALTER TABLE kg_episodes ADD COLUMN IF NOT EXISTS vec_dim INTEGER NOT NULL DEFAULT 256;
`;

export function resolvePostgresConfig(env = process.env) {
  const databaseUrl = String(env.DATABASE_URL || env.POSTGRES_URL || "").trim();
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
      pgPool,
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
    pgPool: null,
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

// ---------------------------------------------------------------------------
// Per-Workspace SQLite <-> PostgreSQL Revision-Tracked Sync
// ---------------------------------------------------------------------------
export const SYNC_TABLE_DEFS = {
  workspace_meta: {
    pk: "key",
    cols: [
      ["key", "text"],
      ["value", "text"],
      ["updated_at", "text"],
    ],
  },
  threads: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["role", "text"],
      ["status", "text"],
      ["pinned", "int"],
      ["sort_order", "bigint"],
      ["updated_at", "text"],
      ["data_json", "text"],
    ],
  },
  reminders: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["thread_id", "text"],
      ["message", "text"],
      ["fire_at_ms", "bigint"],
      ["status", "text"],
      ["created_at", "text"],
    ],
  },
  notifications: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["kind", "text"],
      ["thread_id", "text"],
      ["title", "text"],
      ["body", "text"],
      ["created_at", "text"],
      ["read", "int"],
    ],
  },
  routines: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["title", "text"],
      ["enabled", "int"],
      ["schedule_kind", "text"],
      ["schedule_value", "text"],
      ["timezone_offset_min", "int"],
      ["goal_prompt", "text"],
      ["topic_scope", "text"],
      ["target_role", "text"],
      ["allowed_connectors_json", "text"],
      ["notify_mode", "text"],
      ["event_source_json", "text"],
      ["webhook_secret", "text"],
      ["last_run_at", "text"],
      ["next_run_ms", "bigint"],
      ["last_job_id", "text"],
      ["last_status", "text"],
      ["updated_at", "text"],
    ],
  },
  routine_runs: {
    pk: "run_id",
    cols: [
      ["run_id", "text"],
      ["routine_id", "text"],
      ["thread_id", "text"],
      ["target_role", "text"],
      ["job_id", "text"],
      ["trigger_source", "text"],
      ["status", "text"],
      ["started_at", "text"],
      ["started_at_ms", "bigint"],
      ["finished_at", "text"],
      ["finished_at_ms", "bigint"],
      ["duration_ms", "bigint"],
      ["model_used", "text"],
      ["summary", "text"],
      ["output_text", "text"],
      ["tool_calls_json", "text"],
      ["findings_hash", "text"],
      ["delivery_status", "text"],
      ["error", "text"],
    ],
  },
  shares: {
    pk: "token",
    cols: [
      ["token", "text"],
      ["title", "text"],
      ["role", "text"],
      ["data_json", "text"],
      ["created_at", "text"],
    ],
  },
  push_subscriptions: {
    pk: "endpoint",
    cols: [
      ["endpoint", "text"],
      ["p256dh", "text"],
      ["auth", "text"],
      ["label", "text"],
      ["created_at", "text"],
      ["updated_at", "text"],
    ],
  },
  workspace_docs: {
    pk: "key_path",
    cols: [
      ["key_path", "text"],
      ["content", "text"],
      ["updated_at", "text"],
    ],
  },
  workspace_doc_revisions: {
    pk: ["doc_key", "version"],
    cols: [
      ["doc_key", "text"],
      ["version", "int"],
      ["root_id", "text"],
      ["hash61", "text"],
      ["content_bytes", "int"],
      ["source", "text"],
      ["reason", "text"],
      ["grammar_json", "text"],
      ["updated_at", "text"],
    ],
  },
  aerosketch_streams: {
    pk: "stream_key",
    cols: [
      ["stream_key", "text"],
      ["dim", "int"],
      ["total_samples", "int"],
      ["min_ts_ms", "bigint"],
      ["max_ts_ms", "bigint"],
      ["sketch_json", "text"],
      ["updated_at", "text"],
    ],
  },
  cav_merkle_nodes: {
    pk: "composite_key",
    cols: [
      ["composite_key", "text"],
      ["namespace", "text"],
      ["item_key", "text"],
      ["version", "int"],
      ["updated_at_ms", "bigint"],
      ["tombstone", "int"],
      ["value_hash", "text"],
      ["chain_hash", "text"],
      ["payload_json", "text"],
      ["history_json", "text"],
      ["updated_at", "text"],
    ],
  },
  outbox_items: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["kind", "text"],
      ["title", "text"],
      ["summary", "text"],
      ["thread_id", "text"],
      ["job_id", "text"],
      ["routine_id", "text"],
      ["content_preview", "text"],
      ["artifacts_json", "text"],
      ["status", "text"],
      ["priority", "text"],
      ["created_at", "text"],
      ["read_at", "nullable_text"],
    ],
  },
  followups: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["thread_id", "text"],
      ["target_role", "text"],
      ["due_at_ms", "bigint"],
      ["prompt", "text"],
      ["reason", "text"],
      ["status", "text"],
      ["created_at", "text"],
    ],
  },
  local_nodes: {
    pk: "node_id",
    cols: [
      ["node_id", "text"],
      ["node_name", "text"],
      ["platform", "text"],
      ["status", "text"],
      ["capabilities_json", "text"],
      ["lease_expires_at_ms", "bigint"],
      ["paired_at", "text"],
      ["last_heartbeat_at", "text"],
    ],
  },
  consumed_push_tokens: {
    pk: "jti",
    cols: [
      ["jti", "text"],
      ["expires_at_ms", "bigint"],
    ],
  },
  domain_packs: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["is_builtin_override", "int"],
      ["data_json", "text"],
      ["updated_at", "text"],
    ],
  },
  ingestion_cursors: {
    pk: "source_key",
    cols: [
      ["source_key", "text"],
      ["provider", "text"],
      ["slot_id", "text"],
      ["cursor_value", "text"],
      ["watch_channel_id", "text"],
      ["watch_resource_id", "text"],
      ["watch_token_hash", "text"],
      ["watch_expires_at_ms", "bigint"],
      ["last_polled_at_ms", "bigint"],
      ["last_event_at_ms", "bigint"],
      ["last_error", "text"],
      ["status", "text"],
      ["updated_at", "text"],
    ],
  },
  webhook_sources: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["label", "text"],
      ["subject", "text"],
      ["topic_tags_json", "text"],
      ["default_priority", "text"],
      ["target_routine_id", "text"],
      ["auto_triage", "int"],
      ["secret_hash", "text"],
      ["enabled", "int"],
      ["last_event_at_ms", "bigint"],
      ["event_count", "int"],
      ["created_at", "text"],
      ["updated_at", "text"],
    ],
  },
  ingested_events: {
    pk: "id",
    cols: [
      ["id", "text"],
      ["dedup_hash", "text"],
      ["source_kind", "text"],
      ["source_id", "text"],
      ["slot_id", "text"],
      ["subject", "text"],
      ["title", "text"],
      ["summary", "text"],
      ["urgency", "text"],
      ["expected_utility", "real"],
      ["payload_json", "text"],
      ["decision", "text"],
      ["outbox_id", "text"],
      ["routine_job_id", "text"],
      ["triage_tier", "text"],
      ["triage_model", "text"],
      ["triage_verdict", "text"],
      ["triage_reason", "text"],
      ["target_role", "text"],
      ["diff_status", "text"],
      ["occurred_at", "text"],
      ["ingested_at_ms", "bigint"],
      ["processed_at_ms", "bigint"],
    ],
  },
  passkeys: {
    pk: "credential_id",
    cols: [
      ["credential_id", "text"],
      ["label", "text"],
      ["algorithm", "int"],
      ["public_key_spki", "text"],
      ["transports_json", "text"],
      ["sign_count", "bigint"],
      ["created_at", "text"],
    ],
  },
  study_chats: {
    pk: "thread_id",
    cols: [
      ["thread_id", "text"],
      ["title", "text"],
      ["role", "text"],
      ["status", "text"],
      ["subject", "text"],
      ["folder", "text"],
      ["tags_json", "text"],
      ["pinned", "int"],
      ["archived", "int"],
      ["notes", "text"],
      ["turn_count", "int"],
      ["content_hash", "text"],
      ["updated_at", "text"],
      ["data_json", "text"],
    ],
  },
  study_chat_chunks: {
    pk: "chunk_id",
    cols: [
      ["chunk_id", "text"],
      ["thread_id", "text"],
      ["chunk_idx", "int"],
      ["title", "text"],
      ["subject", "text"],
      ["folder", "text"],
      ["tags_text", "text"],
      ["questions_json", "text"],
      ["hooks_json", "text"],
      ["summary", "text"],
      ["body_text", "text"],
      ["vec_f32", "blob"],
      ["vec_b1", "text"],
      ["updated_at", "text"],
    ],
  },
  source_state_snapshots: {
    pk: "source_key",
    cols: [
      ["source_key", "text"],
      ["source_kind", "text"],
      ["content_digest", "text"],
      ["state_json", "text"],
      ["last_seen_ms", "bigint"],
      ["last_diff_ms", "bigint"],
    ],
  },
  kg_entities: {
    pk: "entity_key",
    cols: [
      ["entity_key", "text"],
      ["entity_type", "text"],
      ["label", "text"],
      ["summary", "text"],
      ["source_kind", "text"],
      ["salience", "real"],
      ["mention_count", "int"],
      ["meta_json", "text"],
      ["last_seen_ms", "bigint"],
      ["valid_from_ms", "bigint"],
      ["valid_to_ms", "nullable_bigint"],
    ],
  },
  kg_entity_versions: {
    pk: "version_id",
    cols: [
      ["version_id", "text"],
      ["entity_key", "text"],
      ["entity_type", "text"],
      ["label", "text"],
      ["summary", "text"],
      ["source_kind", "text"],
      ["salience", "real"],
      ["mention_count", "int"],
      ["meta_json", "text"],
      ["valid_from_ms", "bigint"],
      ["valid_to_ms", "nullable_bigint"],
    ],
  },
  kg_edges: {
    pk: "edge_id",
    cols: [
      ["edge_id", "text"],
      ["from_key", "text"],
      ["to_key", "text"],
      ["relation", "text"],
      ["weight", "real"],
      ["source_kind", "text"],
      ["last_seen_ms", "bigint"],
      ["valid_from_ms", "bigint"],
      ["valid_to_ms", "nullable_bigint"],
    ],
  },
  kg_edge_versions: {
    pk: "version_id",
    cols: [
      ["version_id", "text"],
      ["edge_id", "text"],
      ["from_key", "text"],
      ["to_key", "text"],
      ["relation", "text"],
      ["weight", "real"],
      ["source_kind", "text"],
      ["valid_from_ms", "bigint"],
      ["valid_to_ms", "nullable_bigint"],
    ],
  },
  kg_episodes: {
    pk: "episode_id",
    cols: [
      ["episode_id", "text"],
      ["content_hash", "text"],
      ["source_kind", "text"],
      ["source_ref", "text"],
      ["title", "text"],
      ["summary", "text"],
      ["entity_keys_json", "text"],
      ["salience", "real"],
      ["taint_status", "text"],
      ["tainted_reason", "text"],
      ["occurred_at_ms", "bigint"],
      ["vec_b1", "text"],
      ["vec_i8", "text"],
      ["vec_scale", "real"],
      ["vec_kind", "text"],
      ["vec_dim", "int"],
    ],
  },
  kg_tiger_edges: {
    pk: ["source_id", "target_id"],
    cols: [
      ["source_id", "text"],
      ["target_id", "text"],
      ["sim", "real"],
      ["target_time_ms", "bigint"],
      ["valid_from_ms", "bigint"],
      ["valid_to_ms", "nullable_bigint"],
      ["is_temporal_bridge", "int"],
    ],
  },
};

export const SYNC_TABLE_NAMES = Object.keys(SYNC_TABLE_DEFS);

function coerceForPg(val, kind) {
  if (kind === "blob") {
    if (val === null || val === undefined) return null;
    if (Buffer.isBuffer(val)) return val;
    if (val instanceof Uint8Array) return Buffer.from(val);
    return Buffer.from(String(val));
  }
  if (kind === "nullable_text") {
    return val === null || val === undefined ? null : String(val);
  }
  if (kind === "nullable_bigint") {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  if (kind === "int" || kind === "bigint") {
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }
  if (kind === "real") {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  return val === null || val === undefined ? "" : String(val);
}

function coerceForSqlite(val, kind) {
  if (kind === "blob") {
    if (val === null || val === undefined) return null;
    if (val instanceof Uint8Array || Buffer.isBuffer(val)) return val;
    return Buffer.from(String(val));
  }
  if (kind === "nullable_text") {
    return val === null || val === undefined ? null : String(val);
  }
  if (kind === "nullable_bigint") {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  if (kind === "int" || kind === "bigint") {
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }
  if (kind === "real") {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  return val === null || val === undefined ? "" : String(val);
}

export function extractMutatedTableNames(sqlText = "") {
  const s = String(sqlText || "").trim();
  const out = new Set();
  const patterns = [
    /\bINSERT\s+(?:OR\s+\w+\s+)?INTO\s+([a-zA-Z0-9_]+)/gi,
    /\bREPLACE\s+INTO\s+([a-zA-Z0-9_]+)/gi,
    /\bUPDATE\s+(?:OR\s+\w+\s+)?([a-zA-Z0-9_]+)\s+SET\b/gi,
    /\bDELETE\s+FROM\s+([a-zA-Z0-9_]+)/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(s)) !== null) {
      const tbl = String(m[1] || "").toLowerCase();
      if (SYNC_TABLE_DEFS[tbl]) out.add(tbl);
    }
  }
  return Array.from(out);
}

export function createPostgresWorkspaceSync({ pgPool = null, coordinator = null } = {}) {
  const enabled = Boolean(pgPool && typeof pgPool.query === "function");
  const locksByWs = new Map();

  const withWorkspaceQueue = (wsId, fn) => {
    const prev = locksByWs.get(wsId) || Promise.resolve();
    const next = prev.then(fn, fn);
    locksByWs.set(wsId, next.catch(() => {}));
    return next;
  };

  const ensureWorkspaceRow = async (queryable, workspaceId) => {
    const cleanWs = String(workspaceId || "default").trim() || "default";
    await queryable.query(
      `INSERT INTO users (user_id, email, display_name, status)
       VALUES ('usr_owner', NULL, 'Workspace Owner', 'active')
       ON CONFLICT (user_id) DO NOTHING`
    );
    await queryable.query(
      `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id)
       VALUES ($1, $2, $3, $4, 'usr_owner', 'sbi-po-2027')
       ON CONFLICT (workspace_id) DO NOTHING`,
      [
        cleanWs,
        cleanWs === "default" ? "personal-default" : `ws-${cleanWs}`,
        cleanWs === "default" ? "Personal Workspace" : `Workspace ${cleanWs}`,
        cleanWs === "default" ? "personal" : "team",
      ]
    );
    await queryable.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       VALUES ($1, 'usr_owner', 'owner')
       ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [cleanWs]
    );
  };

  const getRevision = async workspaceId => {
    if (!enabled) return 0;
    const res = await pgPool.query(
      "SELECT revision FROM workspace_revisions WHERE workspace_id = $1",
      [String(workspaceId || "default")]
    );
    return Number(res.rows?.[0]?.revision || 0);
  };

  const bumpRevision = async (queryable, workspaceId) => {
    const res = await queryable.query(
      `INSERT INTO workspace_revisions (workspace_id, revision, updated_at)
       VALUES ($1, 1, NOW())
       ON CONFLICT (workspace_id) DO UPDATE SET revision = workspace_revisions.revision + 1, updated_at = NOW()
       RETURNING revision`,
      [String(workspaceId || "default")]
    );
    return Number(res.rows?.[0]?.revision || 1);
  };

  const rebuildLocalFts5 = sqliteDb => {
    try {
      const hasFts = sqliteDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'study_chat_fts'")
        .get();
      if (!hasFts) return;
      sqliteDb.exec("DELETE FROM study_chat_fts");
      sqliteDb.exec(`
        INSERT INTO study_chat_fts (chunk_id, thread_id, subject, folder, tags, title, questions, body_text)
        SELECT chunk_id, thread_id, subject, folder, tags_text, title, questions_json, body_text
        FROM study_chat_chunks
      `);
    } catch {}
  };

  const hydrateWorkspaceFromPg = async ({ workspaceId = "default", sqliteDb, currentRevision = 0, force = false } = {}) => {
    if (!enabled || !sqliteDb) return { hydrated: false, revision: currentRevision };
    const cleanWs = String(workspaceId || "default").trim() || "default";
    return withWorkspaceQueue(cleanWs, async () => {
      const remoteRev = await getRevision(cleanWs);
      if (!force && remoteRev > 0 && remoteRev <= currentRevision) {
        return { hydrated: false, revision: remoteRev };
      }

      // If remote has never had data yet (rev 0), check if PG has any seed rows anyway
      const fetchedByTable = {};
      for (const tbl of SYNC_TABLE_NAMES) {
        const def = SYNC_TABLE_DEFS[tbl];
        const colNames = def.cols.map(([c]) => c).join(", ");
        try {
          const res = await pgPool.query(
            `SELECT ${colNames} FROM ${tbl} WHERE workspace_id = $1`,
            [cleanWs]
          );
          fetchedByTable[tbl] = res.rows || [];
        } catch {
          fetchedByTable[tbl] = null;
        }
      }

      const anyRemoteRows = Object.values(fetchedByTable).some(rows => Array.isArray(rows) && rows.length > 0);
      if (remoteRev === 0 && !anyRemoteRows && !force) {
        return { hydrated: false, revision: 0 };
      }

      sqliteDb.exec("BEGIN");
      try {
        for (const tbl of SYNC_TABLE_NAMES) {
          const rows = fetchedByTable[tbl];
          if (!Array.isArray(rows)) continue;
          const exists = sqliteDb
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(tbl);
          if (!exists) continue;
          sqliteDb.exec(`DELETE FROM ${tbl}`);
          if (rows.length === 0) continue;
          const def = SYNC_TABLE_DEFS[tbl];
          const colList = def.cols.map(([c]) => c).join(", ");
          const placeholders = def.cols.map(() => "?").join(", ");
          const stmt = sqliteDb.prepare(`INSERT INTO ${tbl} (${colList}) VALUES (${placeholders})`);
          for (const row of rows) {
            const vals = def.cols.map(([c, kind]) => coerceForSqlite(row[c], kind));
            stmt.run(...vals);
          }
        }
        rebuildLocalFts5(sqliteDb);
        sqliteDb.exec("COMMIT");
      } catch (err) {
        try { sqliteDb.exec("ROLLBACK"); } catch {}
        throw err;
      }

      return { hydrated: true, revision: Math.max(remoteRev, currentRevision) };
    });
  };

  const flushTablesToPg = async ({ workspaceId = "default", sqliteDb, tableNames = [] } = {}) => {
    if (!enabled || !sqliteDb) return { flushed: false, revision: 0 };
    const cleanWs = String(workspaceId || "default").trim() || "default";
    const uniqueTables = Array.from(new Set(tableNames)).filter(t => Boolean(SYNC_TABLE_DEFS[t]));
    if (uniqueTables.length === 0) return { flushed: false, revision: 0 };

    return withWorkspaceQueue(cleanWs, async () => {
      const runFlushTx = async queryable => {
        await ensureWorkspaceRow(queryable, cleanWs);
        for (const tbl of uniqueTables) {
          const exists = sqliteDb
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(tbl);
          if (!exists) continue;
          const def = SYNC_TABLE_DEFS[tbl];
          const pkCols = Array.isArray(def.pk) ? def.pk : [def.pk];
          const pkSet = new Set(pkCols);
          const colNames = def.cols.map(([c]) => c);
          const localRows = sqliteDb.prepare(`SELECT ${colNames.join(", ")} FROM ${tbl}`).all();

          if (localRows.length === 0 || pkCols.length > 1) {
            await queryable.query(`DELETE FROM ${tbl} WHERE workspace_id = $1`, [cleanWs]);
          } else {
            const pkCol = pkCols[0];
            const pks = localRows.map(r => String(r[pkCol]));
            if (pks.length <= 2000) {
              const notInPlaceholders = pks.map((_, idx) => `$${idx + 2}`).join(", ");
              await queryable.query(
                `DELETE FROM ${tbl} WHERE workspace_id = $1 AND ${pkCol} NOT IN (${notInPlaceholders})`,
                [cleanWs, ...pks]
              );
            } else {
              await queryable.query(
                `DELETE FROM ${tbl} WHERE workspace_id = $1 AND NOT (${pkCol} = ANY($2::text[]))`,
                [cleanWs, pks]
              );
            }
          }

          if (localRows.length > 0) {
            const allCols = ["workspace_id", ...colNames];
            const placeholders = allCols.map((_, idx) => `$${idx + 1}`).join(", ");
            const updateCols = colNames
              .filter(c => !pkSet.has(c))
              .map(c => `${c} = EXCLUDED.${c}`)
              .join(", ");
            const conflictCols = ["workspace_id", ...pkCols].join(", ");
            const sql = `
              INSERT INTO ${tbl} (${allCols.join(", ")})
              VALUES (${placeholders})
              ON CONFLICT (${conflictCols})
              ${updateCols ? `DO UPDATE SET ${updateCols}` : "DO NOTHING"}
            `;
            for (const row of localRows) {
              const vals = [cleanWs, ...def.cols.map(([c, kind]) => coerceForPg(row[c], kind))];
              await queryable.query(sql, vals);
            }
          }
        }
        return bumpRevision(queryable, cleanWs);
      };

      let nextRevision = 0;
      if (typeof pgPool.connect === "function") {
        const client = await pgPool.connect();
        try {
          await client.query("BEGIN");
          nextRevision = await runFlushTx(client);
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      } else {
        nextRevision = await runFlushTx(pgPool);
      }

      if (coordinator?.isRemoteEnabled?.() && typeof coordinator.publish === "function") {
        void coordinator.publish("ws:sync", {
          workspaceId: cleanWs,
          revision: nextRevision,
          tables: uniqueTables,
          originReplicaId: coordinator.replicaId || "",
        }).catch(() => {});
      }

      return { flushed: true, revision: nextRevision };
    });
  };

  const listAllWorkspaceIdsForScheduler = async (nowMs = Date.now()) => {
    if (!enabled) return [];
    try {
      const res = await pgPool.query(
        `SELECT DISTINCT workspace_id FROM (
          SELECT workspace_id FROM routines WHERE enabled = 1
          UNION
          SELECT workspace_id FROM reminders WHERE status = 'pending' AND fire_at_ms <= $1
          UNION
          SELECT workspace_id FROM followups WHERE status = 'pending' AND due_at_ms <= $1
          UNION
          SELECT workspace_id FROM ingestion_cursors WHERE status != 'disabled'
          UNION
          SELECT workspace_id FROM workspace_revisions
        ) active_ws`,
        [Math.trunc(nowMs)]
      );
      return (res.rows || [])
        .map(r => String(r.workspace_id || "").trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  };

  return {
    enabled,
    getRevision,
    ensureWorkspaceRow: workspaceId => ensureWorkspaceRow(pgPool, workspaceId),
    hydrateWorkspaceFromPg,
    flushTablesToPg,
    listAllWorkspaceIdsForScheduler,
  };
}
