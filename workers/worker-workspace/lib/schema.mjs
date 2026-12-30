import { EDGE_BUILTIN_RESOURCES, EDGE_BUILTIN_TOOLS } from "./mcp-helpers.mjs";

export function ensureWorkspaceSchema(EDGE_BUILTIN_MCP_ID) {
  if (this.schemaReady) return;
  this.sql.exec(`
    CREATE TABLE IF NOT EXISTS workspace_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      job_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      text TEXT NOT NULL,
      model_used TEXT NOT NULL,
      effective_thinking_level TEXT NOT NULL,
      fallback_from TEXT NOT NULL,
      requested_thinking_level TEXT NOT NULL,
      tool_calls_json TEXT NOT NULL,
      added_sources_json TEXT NOT NULL,
      error TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      message TEXT NOT NULL,
      fire_at_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ws_tickets (
      ticket TEXT PRIMARY KEY,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS consumed_push_tokens (
      jti TEXT PRIMARY KEY,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_connectors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      transport TEXT NOT NULL,
      endpoint TEXT NOT NULL DEFAULT '',
      headers_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      enabled_roles_json TEXT NOT NULL DEFAULT '["coordinator","worker"]',
      write_policy TEXT NOT NULL DEFAULT 'ask',
      status TEXT NOT NULL DEFAULT 'connected',
      last_error TEXT NOT NULL DEFAULT '',
      last_synced_at TEXT NOT NULL DEFAULT '',
      tools_json TEXT NOT NULL DEFAULT '[]',
      resources_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_tool_vectors (
      tool_key TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      manifest_digest TEXT NOT NULL,
      model_id TEXT NOT NULL DEFAULT 'gemini-embedding-2',
      dims INTEGER NOT NULL DEFAULT 256,
      vector_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_tool_transitions (
      role TEXT NOT NULL,
      prev_tool TEXT NOT NULL,
      next_tool TEXT NOT NULL,
      transition_count INTEGER NOT NULL DEFAULT 1,
      success_count INTEGER NOT NULL DEFAULT 1,
      last_used_at_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (role, prev_tool, next_tool)
    );
    CREATE TABLE IF NOT EXISTS passkeys (
      credential_id TEXT PRIMARY KEY,
      user_handle TEXT NOT NULL,
      label TEXT NOT NULL,
      public_key_spki TEXT NOT NULL,
      algorithm INTEGER NOT NULL DEFAULT -7,
      sign_count INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      attachment TEXT NOT NULL DEFAULT 'any',
      user_verified INTEGER NOT NULL DEFAULT 0,
      require_user_verification INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      expires_at_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_challenges (
      challenge TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      schedule_kind TEXT NOT NULL DEFAULT 'daily',
      schedule_value TEXT NOT NULL DEFAULT '08:00',
      timezone_offset_min INTEGER NOT NULL DEFAULT 330,
      goal_prompt TEXT NOT NULL,
      topic_scope TEXT NOT NULL DEFAULT '',
      target_role TEXT NOT NULL DEFAULT 'coordinator',
      allowed_connectors_json TEXT NOT NULL DEFAULT '[]',
      notify_mode TEXT NOT NULL DEFAULT 'always',
      webhook_secret TEXT NOT NULL DEFAULT '',
      last_run_at TEXT NOT NULL DEFAULT '',
      next_run_ms INTEGER NOT NULL DEFAULT 0,
      last_job_id TEXT NOT NULL DEFAULT '',
      last_status TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbox_items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'study',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      routine_id TEXT NOT NULL DEFAULT '',
      content_preview TEXT NOT NULL DEFAULT '',
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'unread',
      priority TEXT NOT NULL DEFAULT 'normal',
      created_at TEXT NOT NULL,
      read_at TEXT
    );
    CREATE TABLE IF NOT EXISTS followups (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      target_role TEXT NOT NULL DEFAULT 'coordinator',
      due_at_ms INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_nodes (
      node_id TEXT PRIMARY KEY,
      node_name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'darwin',
      status TEXT NOT NULL DEFAULT 'active',
      capabilities_json TEXT NOT NULL DEFAULT '["fs_read","terminal_exec"]',
      lease_expires_at_ms INTEGER NOT NULL,
      paired_at TEXT NOT NULL,
      last_heartbeat_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_files (
      path TEXT PRIMARY KEY,
      content TEXT NOT NULL DEFAULT '',
      bytes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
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
    CREATE TABLE IF NOT EXISTS aerosketch_streams (
      stream_key TEXT PRIMARY KEY,
      dim INTEGER NOT NULL DEFAULT 6,
      total_samples INTEGER NOT NULL DEFAULT 0,
      min_ts_ms INTEGER NOT NULL DEFAULT 0,
      max_ts_ms INTEGER NOT NULL DEFAULT 0,
      sketch_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS cav_merkle_nodes (
      composite_key TEXT PRIMARY KEY,
      namespace TEXT NOT NULL DEFAULT 'meta',
      item_key TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at_ms INTEGER NOT NULL DEFAULT 0,
      tombstone INTEGER NOT NULL DEFAULT 0,
      value_hash TEXT NOT NULL DEFAULT '',
      chain_hash TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      history_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_cav_merkle_ns_ver ON cav_merkle_nodes(namespace, version DESC);
    CREATE TABLE IF NOT EXISTS workspace_blobs (
      path TEXT PRIMARY KEY,
      data_b64 TEXT NOT NULL DEFAULT '',
      bytes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_runs (
      run_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT 'default',
      kind TEXT NOT NULL DEFAULT 'chat',
      status TEXT NOT NULL DEFAULT 'running',
      sandbox_mode TEXT NOT NULL DEFAULT 'cloud_vm',
      model_used TEXT NOT NULL DEFAULT '',
      current_step INTEGER NOT NULL DEFAULT 0,
      max_steps INTEGER NOT NULL DEFAULT 16,
      slice_rounds INTEGER NOT NULL DEFAULT 3,
      current_round INTEGER NOT NULL DEFAULT 0,
      paused_slice_json TEXT NOT NULL DEFAULT '',
      progent_policy_json TEXT NOT NULL DEFAULT '',
      recap_graph_json TEXT NOT NULL DEFAULT '',
      focus_state_json TEXT NOT NULL DEFAULT '',
      dtoc_state_json TEXT NOT NULL DEFAULT '',
      context_pilot_json TEXT NOT NULL DEFAULT '',
      rac_state_json TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS agent_run_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      round INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'tool',
      tool_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'done',
      summary TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      evidence_hash TEXT NOT NULL DEFAULT '',
      prev_evidence_hash TEXT NOT NULL DEFAULT '',
      libos_meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_takeover_sessions (
      session_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT 'default',
      url TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      controller TEXT NOT NULL DEFAULT 'human',
      privacy_mode INTEGER NOT NULL DEFAULT 1,
      reason TEXT NOT NULL DEFAULT 'login_or_2fa_wall',
      screenshot_data_url TEXT NOT NULL DEFAULT '',
      interactive_elements_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS domain_packs (
      id TEXT PRIMARY KEY,
      is_builtin_override INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS run_artifacts (
      artifact_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      tool_name TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      bytes INTEGER NOT NULL DEFAULT 0,
      summary_preview TEXT NOT NULL DEFAULT '',
      confidentiality TEXT NOT NULL DEFAULT 'internal',
      integrity TEXT NOT NULL DEFAULT 'trusted_internal',
      ifc_meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS runtime_kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS routine_runs (
      run_id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      target_role TEXT NOT NULL DEFAULT 'worker',
      job_id TEXT NOT NULL DEFAULT '',
      trigger_source TEXT NOT NULL DEFAULT 'schedule',
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      started_at_ms INTEGER NOT NULL DEFAULT 0,
      finished_at TEXT NOT NULL DEFAULT '',
      finished_at_ms INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      model_used TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      output_text TEXT NOT NULL DEFAULT '',
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      findings_hash TEXT NOT NULL DEFAULT '',
      delivery_status TEXT NOT NULL DEFAULT 'pending',
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ingested_events (
      id TEXT PRIMARY KEY,
      dedup_hash TEXT NOT NULL UNIQUE,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL DEFAULT '',
      slot_id TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      urgency TEXT NOT NULL DEFAULT 'normal',
      expected_utility REAL NOT NULL DEFAULT 0.72,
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
      occurred_at TEXT NOT NULL,
      ingested_at_ms INTEGER NOT NULL,
      processed_at_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS webhook_sources (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT 'General',
      topic_tags_json TEXT NOT NULL DEFAULT '[]',
      default_priority TEXT NOT NULL DEFAULT 'normal',
      target_routine_id TEXT NOT NULL DEFAULT '',
      auto_triage INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      secret_hash TEXT NOT NULL,
      last_event_at_ms INTEGER NOT NULL DEFAULT 0,
      event_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ingestion_cursors (
      source_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      slot_id TEXT NOT NULL DEFAULT '',
      cursor_value TEXT NOT NULL DEFAULT '',
      watch_channel_id TEXT NOT NULL DEFAULT '',
      watch_resource_id TEXT NOT NULL DEFAULT '',
      watch_token_hash TEXT NOT NULL DEFAULT '',
      watch_expires_at_ms INTEGER NOT NULL DEFAULT 0,
      last_polled_at_ms INTEGER NOT NULL DEFAULT 0,
      last_event_at_ms INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'idle',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_taint (
      workspace_id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_provenance (
      path TEXT PRIMARY KEY,
      run_id TEXT NOT NULL DEFAULT '',
      step_seq INTEGER NOT NULL DEFAULT 0,
      artifact_kind TEXT NOT NULL DEFAULT 'workspace_file',
      author_role TEXT NOT NULL DEFAULT 'worker',
      trust_role TEXT NOT NULL DEFAULT 'self_authored',
      max_trust_role TEXT NOT NULL DEFAULT 'self_authored',
      self_authored INTEGER NOT NULL DEFAULT 1,
      tainted INTEGER NOT NULL DEFAULT 0,
      content_digest_sha256 TEXT NOT NULL DEFAULT '',
      evidence_hash TEXT NOT NULL DEFAULT '',
      provenance_hash TEXT NOT NULL DEFAULT '',
      endorsed INTEGER NOT NULL DEFAULT 0,
      endorsed_by TEXT NOT NULL DEFAULT '',
      endorsed_at TEXT NOT NULL DEFAULT '',
      record_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_worker_agent_run_steps ON agent_run_steps(run_id, seq);
    CREATE INDEX IF NOT EXISTS idx_worker_agent_run_events ON agent_run_events(run_id, seq);
    CREATE INDEX IF NOT EXISTS idx_worker_run_artifacts ON run_artifacts(run_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_worker_routine_runs ON routine_runs(routine_id, started_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_worker_ingested_events_time ON ingested_events(ingested_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_worker_mcp_vectors_server ON mcp_tool_vectors(server_id);
    CREATE INDEX IF NOT EXISTS idx_worker_mcp_transitions_role ON mcp_tool_transitions(role, transition_count DESC);
  `);
  const safeAddColumn = (table, colsSet, colName, colDef) => {
    if (colsSet.has(colName)) return;
    try {
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${colDef}`);
    } catch (err) {
      if (!/duplicate column/i.test(String(err?.message || ''))) throw err;
    }
  };

  const jobCols = new Set(this.sql.exec("PRAGMA table_info(jobs)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["pending_tool_json", "TEXT NOT NULL DEFAULT ''"],
    ["paused_state_json", "TEXT NOT NULL DEFAULT ''"],
    ["checkpoint_json", "TEXT NOT NULL DEFAULT ''"],
    ["routine_id", "TEXT NOT NULL DEFAULT ''"],
    ["trigger_source", "TEXT NOT NULL DEFAULT 'manual'"],
    ["final_args_json", "TEXT NOT NULL DEFAULT ''"],
    ["trace_steps_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["memory_tainted", "INTEGER NOT NULL DEFAULT 0"],
    ["taint_reason", "TEXT NOT NULL DEFAULT ''"],
  ]) {
    safeAddColumn("jobs", jobCols, colName, colDef);
  }

  const passkeyCols = new Set(this.sql.exec("PRAGMA table_info(passkeys)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["attachment", "TEXT NOT NULL DEFAULT 'any'"],
    ["user_verified", "INTEGER NOT NULL DEFAULT 0"],
    ["require_user_verification", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    safeAddColumn("passkeys", passkeyCols, colName, colDef);
  }

  const routineCols = new Set(this.sql.exec("PRAGMA table_info(routines)").toArray().map((c) => c.name));
  safeAddColumn("routines", routineCols, "event_source_json", "TEXT NOT NULL DEFAULT '{}'");

  const mcpCols = new Set(this.sql.exec("PRAGMA table_info(mcp_connectors)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["protocol_profile_json", "TEXT NOT NULL DEFAULT '{}'"],
    ["attested_digest", "TEXT NOT NULL DEFAULT ''"],
    ["drift_detected", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    safeAddColumn("mcp_connectors", mcpCols, colName, colDef);
  }

  const runCols = new Set(this.sql.exec("PRAGMA table_info(agent_runs)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["queue_seq", "INTEGER NOT NULL DEFAULT 0"],
    ["heartbeat_ms", "INTEGER NOT NULL DEFAULT 0"],
    ["partial_text", "TEXT NOT NULL DEFAULT ''"],
    ["fallback_from", "TEXT NOT NULL DEFAULT ''"],
    ["requested_thinking_level", "TEXT NOT NULL DEFAULT 'HIGH'"],
    ["effective_thinking_level", "TEXT NOT NULL DEFAULT 'HIGH'"],
    ["tool_calls_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["added_sources_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["pending_tool_json", "TEXT NOT NULL DEFAULT ''"],
    ["compaction_summary", "TEXT NOT NULL DEFAULT ''"],
    ["checkpoint_json", "TEXT NOT NULL DEFAULT ''"],
    ["queued_payload_json", "TEXT NOT NULL DEFAULT ''"],
    ["progent_policy_json", "TEXT NOT NULL DEFAULT ''"],
    ["recap_graph_json", "TEXT NOT NULL DEFAULT ''"],
    ["focus_state_json", "TEXT NOT NULL DEFAULT ''"],
    ["dtoc_state_json", "TEXT NOT NULL DEFAULT ''"],
    ["context_pilot_json", "TEXT NOT NULL DEFAULT ''"],
    ["rac_state_json", "TEXT NOT NULL DEFAULT ''"],
    ["tainted_reasons_json", "TEXT NOT NULL DEFAULT '[]'"],
  ]) {
    safeAddColumn("agent_runs", runCols, colName, colDef);
  }

  const ingestCols = new Set(this.sql.exec("PRAGMA table_info(ingested_events)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["triage_tier", "TEXT NOT NULL DEFAULT ''"],
    ["triage_model", "TEXT NOT NULL DEFAULT ''"],
    ["triage_verdict", "TEXT NOT NULL DEFAULT ''"],
    ["triage_reason", "TEXT NOT NULL DEFAULT ''"],
    ["target_role", "TEXT NOT NULL DEFAULT ''"],
    ["diff_status", "TEXT NOT NULL DEFAULT ''"],
  ]) {
    safeAddColumn("ingested_events", ingestCols, colName, colDef);
  }

  const artCols = new Set(this.sql.exec("PRAGMA table_info(run_artifacts)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["confidentiality", "TEXT NOT NULL DEFAULT 'internal'"],
    ["integrity", "TEXT NOT NULL DEFAULT 'trusted_internal'"],
    ["ifc_meta_json", "TEXT NOT NULL DEFAULT '{}'"],
  ]) {
    safeAddColumn("run_artifacts", artCols, colName, colDef);
  }

  const stepCols = new Set(this.sql.exec("PRAGMA table_info(agent_run_steps)").toArray().map((c) => c.name));
  for (const [colName, colDef] of [
    ["evidence_hash", "TEXT NOT NULL DEFAULT ''"],
    ["prev_evidence_hash", "TEXT NOT NULL DEFAULT ''"],
    ["libos_meta_json", "TEXT NOT NULL DEFAULT '{}'"],
  ]) {
    safeAddColumn("agent_run_steps", stepCols, colName, colDef);
  }

  try {
    const qRow = this.sql.exec("SELECT COALESCE(MAX(queue_seq), 0) AS max_q FROM agent_runs").toArray();
    this.queueSeqCounter = Number(qRow?.[0]?.max_q || 0);
  } catch {}

  try {
    const savedCooldowns = this.getRuntimeKv("gemini_cooldowns", null);
    if (savedCooldowns) {
      this.cooldownTracker.loadState(savedCooldowns);
    }
    const savedTriageCooldowns = this.getRuntimeKv("tier1_triage_cooldowns", null);
    if (savedTriageCooldowns) {
      this.triageCooldownTracker.loadState(savedTriageCooldowns);
    }
    const savedPilotRouter = this.getRuntimeKv("pilot_bandit_router", null);
    if (savedPilotRouter) {
      this.pilotRouter.loadState(savedPilotRouter);
    }
    const savedCscrRouter = this.getRuntimeKv("cscr_router", null);
    if (savedCscrRouter) {
      this.cscrRouter.loadState(savedCscrRouter);
    }
    const savedPlanCache = this.getRuntimeKv("agentic_plan_cache", null);
    if (savedPlanCache) {
      this.planCache.loadState(savedPlanCache);
    }
    const savedSleepCompute = this.getRuntimeKv("sleep_time_compute", null);
    if (savedSleepCompute) {
      this.sleepCompute.loadState(savedSleepCompute);
    }
  } catch {}

  this.kgStore.ensureSchema();

  // Seed or refresh built-in Edge Workspace Vault MCP tools
  const builtinRows = this.sql.exec("SELECT id FROM mcp_connectors WHERE id = ?", EDGE_BUILTIN_MCP_ID).toArray();
  const nowIso = new Date().toISOString();
  if (!builtinRows.length) {
    this.sql.exec(
      `INSERT INTO mcp_connectors (id, name, transport, endpoint, headers_json, enabled, enabled_roles_json, write_policy, status, last_error, last_synced_at, tools_json, resources_json, updated_at)
       VALUES (?, ?, 'builtin', '', '{}', 1, '["coordinator","worker"]', 'ask', 'connected', '', ?, ?, ?, ?)`,
      EDGE_BUILTIN_MCP_ID,
      "Edge Workspace Vault MCP",
      nowIso,
      JSON.stringify(EDGE_BUILTIN_TOOLS),
      JSON.stringify(EDGE_BUILTIN_RESOURCES),
      nowIso
    );
  } else {
    this.sql.exec(
      "UPDATE mcp_connectors SET tools_json = ?, resources_json = ? WHERE id = ?",
      JSON.stringify(EDGE_BUILTIN_TOOLS),
      JSON.stringify(EDGE_BUILTIN_RESOURCES),
      EDGE_BUILTIN_MCP_ID
    );
  }
  this.studyChats.ensureSchema();
  try {
    const scStats = this.studyChats.getStats();
    if (scStats.totalChats === 0) {
      const existingThreads = this.sql.exec("SELECT data_json FROM threads ORDER BY updated_at DESC").toArray();
      const parsed = existingThreads
        .map((r) => {
          try { return JSON.parse(r.data_json); } catch { return null; }
        })
        .filter(Boolean);
      if (parsed.length) this.studyChats.upsertThreads(parsed, { nowIso });
    }
  } catch {}
  this.schemaReady = true;
}
