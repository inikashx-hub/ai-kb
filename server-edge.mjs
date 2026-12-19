import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PREWARM_POLICY,
  DEFAULT_QUOTA_POLICY,
  SESSION_COOKIE_NAME,
  DEFAULT_SESSION_TTL_MS,
  ROUTINE_TEMPLATES,
  DEFAULT_OUTBOX_LIMIT,
  buildOutboxDigestSummary,
  DEFAULT_FOLLOWUP_DELAY_MIN,
  MAX_FOLLOWUP_DELAY_MIN,
  isFollowupDue,
  LOCAL_NODE_DEFAULT_LEASE_MS,
  LOCAL_NODE_ALLOWED_PLATFORMS,
  LOCAL_NODE_COMMAND_ALLOWLIST,
  validateLocalNodeCommand,
  computeIdlePrewarmBudget,
  computeNextRoutineRunMs,
  constantTimeEqual,
  extractPrewarmCandidates,
  formatSessionCookieHeader,
  hashPasscode,
  mergePrewarmCacheEntries,
  CODE_PACK_ROUTINE_TEMPLATES,
  buildCodeRoutineWorktreePrompt,
  getPackRoutineTemplates,
  isCodePackRoutine,
  matchesCodeRoutineTrigger,
  normalizeAllowedConnectors,
  normalizeRoutineEventSource,
  parseCodeRoutineWebhookEvent,
  parseCookieHeader,
  planIdlePrewarmBatch,
  randomTokenBase64Url,
  resolveRoutineTargetRole,
  shouldDeliverRoutineResult,
  shouldTriggerRegressionRecurrence,
  verifyCookieRequestOrigin,
  verifyPasscodeHash,
  verifyPasskeyAssertionResponse,
  verifyPasskeyRegistrationResponse,
  verifySignedSessionToken,
  createSignedSessionToken,
} from './web/lib/duet-core.mjs';
import { makeThreadUid, normalizeMemoryEntries, parseArtifactsFromResponse } from './web/lib/project-core.mjs';
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  TIER1_TRIAGE_MODEL,
  ZERO_LLM_WAKE_GATE_TIER,
  buildZeroLlmGateVerdict,
  computeProactiveQueueStateHash,
  createDecisionHash,
  encodeEventSignalAtom,
  evaluateIngestedEventCandidate,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  evaluateZeroLlmWakeGate,
  mergeServerStudyState,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  normalizeStudyTelemetrySnapshot,
  pruneStaleProactiveQueueItems,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
  runTier1TriageWithCascade,
  summarizeTelemetryForAeroSketch,
} from './web/lib/proactivity-core.mjs';
import { buildObservationFromQuotaToday } from './web/lib/aerosketch-core.mjs';
import {
  diffCavMerkleSummaries,
  verifyCavMembershipProof,
} from './web/lib/cav-skiplist-core.mjs';
import { evaluateQbatSketchWindowCorrelation } from './web/lib/qbat-core.mjs';
import { isValidAgentRunId } from './server-runs.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import {
  DEFAULT_DOMAIN_PACK_ID,
} from './web/lib/domain-packs-core.mjs';
import {
  buildGmailMessageRequest,
  executeMorningBriefSync,
  googleFetchJsonOrText,
  normalizeGmailMessageSummary,
} from './web/lib/workspace-core.mjs';
import {
  DEFAULT_CALENDAR_WATCH_TTL_SEC,
  DEFAULT_INGEST_POLL_INTERVAL_MS,
  WATCH_RENEWAL_BUFFER_MS,
  buildCalendarSyncRequest,
  buildCalendarWatchRequest,
  buildGmailHistoryListRequest,
  buildGmailProfileRequest,
  buildGmailWatchRequest,
  decodePubSubPushMessage,
  evaluateGmailAlertEvent,
  extractGmailAddedMessageIds,
  normalizeCalendarSyncDelta,
  normalizeIngestedEvent,
  normalizeWebhookPayloadToEvent,
  normalizeWebhookSourceRecord,
} from './web/lib/event-ingestion-core.mjs';
import {
  isWorkspaceAuthFailure,
  sanitizeVaultPackId,
} from './web/lib/workspace-vault-core.mjs';
import {
  BROWSER_PROFILE_PRUNE_AGE_MS,
  normalizePersistentBrowserSessionRecord,
} from './web/lib/browser-stream-core.mjs';
import {
  computeNextWorkflowDeadlineMs,
  createEdgeStateCore,
  planSchedulerTick,
  wrapNodeSqlite,
} from './web/lib/edge-storage-core.mjs';
import {
  extractGraphUpdatesFromBrowserSession,
  extractGraphUpdatesFromChatTurn,
  extractGraphUpdatesFromIngestedEvent,
  extractGraphUpdatesFromTrackerState,
  extractGraphUpdatesFromWorkspaceDoc,
} from './web/lib/knowledge-graph-core.mjs';
import {
  getOnePasswordStatus,
  listOnePasswordItems,
} from './server-onepassword.mjs';
import { normalizeStandingRuleAuditLog } from './web/lib/standing-rules-core.mjs';
import {
  FINAL_FILTER_LEVEL,
  FINAL_FILTER_MODEL,
  decomposeQueryClauses,
} from './web/lib/search-core.mjs';
import {
  createStudyChatSqlStore,
  searchStudyChatsHybrid,
} from './web/lib/study-chats-core.mjs';
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  executeServerKbTool,
  getServerKbMvccStats,
} from './server-kb-tools.mjs';
import {
  collectGeminiApiKeys,
  computeQuotaPressureSnapshot,
  createCooldownTracker,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
} from './server-keys.mjs';
import { createTenantAuthService, loadDefaultFirebaseProjectId } from './server-auth.mjs';
import {
  convertQuestionPlaceholdersToDollar,
  createPostgresWorkspaceSync,
  createTenantDatabase,
  extractMutatedTableNames,
} from './server-postgres.mjs';
import { createDistributedCoordinator } from './server-redis.mjs';
import {
  DEFAULT_OWNER_USER_ID,
  DEFAULT_PERSONAL_WORKSPACE_ID,
  hasMinimumRole,
  sanitizeTenantId,
} from './web/lib/tenancy-core.mjs';

const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);

export function createLocalEdgeRouter({
  rootDir = process.cwd(),
  dbPath = '',
  serverJobStore = null,
  serverRunStore = null,
  serverSandbox = null,
  dockerSandboxAdapter = null,
  mcpRegistry = null,
  getMcpRegistryForWorkspace = null,
  getPilotRouterForWorkspace = null,
  getCscrRouterForWorkspace = null,
  dispatchBackgroundTurn = null,
  getWeakRadar = null,
  searchKb = null,
  getQuotaToday = null,
  hasGeminiKeys = () => false,
  getGeminiKeys = () => collectGeminiApiKeys(process.env),
  runTier1Triage = null,
  fetchImpl = globalThis.fetch,
  startScheduler = true,
  schedulerIntervalMs = 15_000,
  ingestPollIntervalMs = DEFAULT_INGEST_POLL_INTERVAL_MS,
  prewarmIntervalMs = DEFAULT_PREWARM_POLICY.prewarmIntervalMs,
  gmailPubSubTopic = process.env.GMAIL_PUBSUB_TOPIC || '',
  gmailPushVerificationToken = process.env.GMAIL_PUSH_VERIFICATION_TOKEN || '',
  watchPublicBaseUrl = process.env.WORKSPACE_WATCH_BASE_URL || '',
  quotaPolicy = null,
  onBroadcast = null,
  onWebhookBurst = null,
  onIdleSleepCompute = null,
  coordinator = null,
  pgPool = null,
  tenantDb: providedTenantDb = null,
  tenantObjectStore = null,
  verifyFirebaseTokenFn = null,
  workflowDispatchUrl = process.env.WORKFLOW_DISPATCH_URL || process.env.CLOUD_TASKS_QUEUE_URL || '',
} = {}) {
  const emitBroadcast = evt => {
    if (typeof onBroadcast === 'function' && evt && typeof evt === 'object') {
      try {
        onBroadcast(evt);
      } catch {}
    }
  };
  let wakeWorkflowSchedulerFn = () => {};
  const validateWorkflowDispatchUrl = rawUrl => {
    const clean = String(rawUrl || '').trim();
    if (!clean) return { ok: false, reason: 'empty' };
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== 'https:') return { ok: false, reason: 'https_required' };
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (!host || !host.includes('.')) return { ok: false, reason: 'invalid_host' };
      if (
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        host === '0.0.0.0' ||
        host === '::1' ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        /^(fc|fd|fe80):/i.test(host)
      ) {
        return { ok: false, reason: 'private_or_loopback_blocked' };
      }
      return { ok: true, url: parsed.toString() };
    } catch {
      return { ok: false, reason: 'malformed_url' };
    }
  };
  const sha256Hex = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');
  const realRoot = fs.realpathSync(rootDir);
  const activeCoordinator = coordinator || createDistributedCoordinator({ redisUrl: '' });
  const ownsCoordinator = !coordinator;
  const resolvedPgPool = pgPool || (providedTenantDb?.mode === 'postgres' ? providedTenantDb.pgPool : null);
  const pgSync = createPostgresWorkspaceSync({ pgPool: resolvedPgPool, coordinator: activeCoordinator });
  const isPg = pgSync.enabled;
  const resolvedDbPath = isPg
    ? ':memory:'
    : (dbPath ? dbPath : path.resolve(realRoot, '.data', 'workspace-local.sqlite'));

  if (resolvedDbPath !== ':memory:') {
    const dir = path.dirname(resolvedDbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(resolvedDbPath);
  const tenantDb = providedTenantDb || createTenantDatabase({ sqliteDb: db, pgPool: resolvedPgPool });
  db.exec(`
    PRAGMA journal_mode = WAL;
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
    CREATE TABLE IF NOT EXISTS passkeys (
      credential_id TEXT PRIMARY KEY,
      user_handle TEXT NOT NULL,
      label TEXT NOT NULL,
      public_key_spki TEXT NOT NULL,
      algorithm INTEGER NOT NULL DEFAULT -7,
      sign_count INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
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
      event_source_json TEXT NOT NULL DEFAULT '{}',
      webhook_secret TEXT NOT NULL DEFAULT '',
      last_run_at TEXT NOT NULL DEFAULT '',
      next_run_ms INTEGER NOT NULL DEFAULT 0,
      last_job_id TEXT NOT NULL DEFAULT '',
      last_status TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shares (
      token TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'worker',
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_docs (
      key_path TEXT PRIMARY KEY,
      content TEXT NOT NULL,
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
    CREATE TABLE IF NOT EXISTS ws_tickets (
      ticket TEXT PRIMARY KEY,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS consumed_push_tokens (
      jti TEXT PRIMARY KEY,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS domain_packs (
      id TEXT PRIMARY KEY,
      is_builtin_override INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL,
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
    CREATE TABLE IF NOT EXISTS webhook_sources (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT 'General',
      topic_tags_json TEXT NOT NULL DEFAULT '[]',
      default_priority TEXT NOT NULL DEFAULT 'normal',
      target_routine_id TEXT NOT NULL DEFAULT '',
      auto_triage INTEGER NOT NULL DEFAULT 0,
      secret_hash TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_event_at_ms INTEGER NOT NULL DEFAULT 0,
      event_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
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
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL
    );
  `);

  for (const colDef of [
    "triage_tier TEXT NOT NULL DEFAULT ''",
    "triage_model TEXT NOT NULL DEFAULT ''",
    "triage_verdict TEXT NOT NULL DEFAULT ''",
    "triage_reason TEXT NOT NULL DEFAULT ''",
    "target_role TEXT NOT NULL DEFAULT ''",
    "diff_status TEXT NOT NULL DEFAULT ''",
  ]) {
    try { db.exec(`ALTER TABLE ingested_events ADD COLUMN ${colDef}`); } catch {}
  }

  for (const colDef of [
    "user_id TEXT NOT NULL DEFAULT ''",
    "workspace_id TEXT NOT NULL DEFAULT 'default'",
    "role TEXT NOT NULL DEFAULT 'owner'",
  ]) {
    try { db.exec(`ALTER TABLE ws_tickets ADD COLUMN ${colDef}`); } catch {}
  }

  let cachedMentorProfile = null;
  const readDiskMentorProfile = () => {
    if (cachedMentorProfile !== null) return cachedMentorProfile;
    try {
      const p = path.resolve(realRoot, 'mentor-profile.md');
      cachedMentorProfile = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim() : '';
    } catch {
      cachedMentorProfile = '';
    }
    return cachedMentorProfile;
  };

  const getMetaRaw = (key, fallback = '') => {
    const row = db.prepare('SELECT value FROM workspace_meta WHERE key = ?').get(key);
    return row ? String(row.value) : fallback;
  };
  const setMetaRaw = (key, value, nowIso = new Date().toISOString()) => {
    db.prepare(
      'INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at'
    ).run(key, String(value ?? ''), nowIso);
  };

  let pgSessionSigningSecret = '';
  const getSigningSecret = () => {
    const fromEnv = String(process.env.SESSION_SIGNING_SECRET || process.env.WORKSPACE_AUTH_SECRET || '').trim();
    if (fromEnv) return fromEnv;
    if (isPg && pgSessionSigningSecret) return pgSessionSigningSecret;
    if (resolvedDbPath === ':memory:') return EPHEMERAL_SESSION_KEY;
    let persisted = getMetaRaw('sessionSigningSecret', '');
    if (!persisted) {
      persisted = randomTokenBase64Url(32);
      setMetaRaw('sessionSigningSecret', persisted);
    }
    return persisted;
  };

  const getWorkspaceVaultSealKey = () => {
    const envSecret = String(
      process.env.MCP_ENCRYPTION_SECRET ||
      process.env.WORKSPACE_AUTH_SECRET ||
      process.env.SESSION_SIGNING_SECRET ||
      ''
    ).trim();
    if (envSecret) return envSecret;
    const raw = getSigningSecret();
    return Buffer.isBuffer(raw) ? raw.toString('base64') : String(raw);
  };

  if (resolvedPgPool && !providedTenantDb) {
    void tenantDb.ensureSchema().catch(() => {});
  }
  const authService = createTenantAuthService({
    sqliteDb: db,
    tenantDb,
    getSigningSecret,
    getMasterSealKey: getWorkspaceVaultSealKey,
    firebaseProjectId: loadDefaultFirebaseProjectId(realRoot),
    fetchImpl,
    verifyFirebaseTokenFn,
  });

  const initTenantSqliteTables = targetDb => {
    targetDb.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS workspace_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, role TEXT NOT NULL, status TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, data_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, message TEXT NOT NULL, fire_at_ms INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, kind TEXT NOT NULL, thread_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS routines (id TEXT PRIMARY KEY, title TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, schedule_kind TEXT NOT NULL DEFAULT 'daily', schedule_value TEXT NOT NULL DEFAULT '08:00', timezone_offset_min INTEGER NOT NULL DEFAULT 330, goal_prompt TEXT NOT NULL, topic_scope TEXT NOT NULL DEFAULT '', target_role TEXT NOT NULL DEFAULT 'coordinator', allowed_connectors_json TEXT NOT NULL DEFAULT '[]', notify_mode TEXT NOT NULL DEFAULT 'always', event_source_json TEXT NOT NULL DEFAULT '{}', webhook_secret TEXT NOT NULL DEFAULT '', last_run_at TEXT NOT NULL DEFAULT '', next_run_ms INTEGER NOT NULL DEFAULT 0, last_job_id TEXT NOT NULL DEFAULT '', last_status TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS shares (token TEXT PRIMARY KEY, title TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'worker', data_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace_docs (key_path TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace_doc_revisions (doc_key TEXT NOT NULL, version INTEGER NOT NULL, root_id TEXT NOT NULL DEFAULT '', hash61 TEXT NOT NULL DEFAULT '', content_bytes INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'doc_write', reason TEXT NOT NULL DEFAULT '', grammar_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (doc_key, version));
      CREATE INDEX IF NOT EXISTS idx_ws_doc_rev_key ON workspace_doc_revisions(doc_key, version DESC);
      CREATE TABLE IF NOT EXISTS aerosketch_streams (stream_key TEXT PRIMARY KEY, dim INTEGER NOT NULL DEFAULT 6, total_samples INTEGER NOT NULL DEFAULT 0, min_ts_ms INTEGER NOT NULL DEFAULT 0, max_ts_ms INTEGER NOT NULL DEFAULT 0, sketch_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS cav_merkle_nodes (composite_key TEXT PRIMARY KEY, namespace TEXT NOT NULL DEFAULT 'meta', item_key TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, updated_at_ms INTEGER NOT NULL DEFAULT 0, tombstone INTEGER NOT NULL DEFAULT 0, value_hash TEXT NOT NULL DEFAULT '', chain_hash TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL DEFAULT '{}', history_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL DEFAULT '');
      CREATE INDEX IF NOT EXISTS idx_cav_merkle_ns_ver ON cav_merkle_nodes(namespace, version DESC);
      CREATE TABLE IF NOT EXISTS outbox_items (id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'study', title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '', job_id TEXT NOT NULL DEFAULT '', routine_id TEXT NOT NULL DEFAULT '', content_preview TEXT NOT NULL DEFAULT '', artifacts_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'unread', priority TEXT NOT NULL DEFAULT 'normal', created_at TEXT NOT NULL, read_at TEXT);
      CREATE TABLE IF NOT EXISTS followups (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, target_role TEXT NOT NULL DEFAULT 'coordinator', due_at_ms INTEGER NOT NULL, prompt TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS local_nodes (node_id TEXT PRIMARY KEY, node_name TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'darwin', status TEXT NOT NULL DEFAULT 'active', capabilities_json TEXT NOT NULL DEFAULT '["fs_read","terminal_exec"]', lease_expires_at_ms INTEGER NOT NULL, paired_at TEXT NOT NULL, last_heartbeat_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS consumed_push_tokens (jti TEXT PRIMARY KEY, expires_at_ms INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS domain_packs (id TEXT PRIMARY KEY, is_builtin_override INTEGER NOT NULL DEFAULT 0, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ingestion_cursors (source_key TEXT PRIMARY KEY, provider TEXT NOT NULL, slot_id TEXT NOT NULL DEFAULT '', cursor_value TEXT NOT NULL DEFAULT '', watch_channel_id TEXT NOT NULL DEFAULT '', watch_resource_id TEXT NOT NULL DEFAULT '', watch_token_hash TEXT NOT NULL DEFAULT '', watch_expires_at_ms INTEGER NOT NULL DEFAULT 0, last_polled_at_ms INTEGER NOT NULL DEFAULT 0, last_event_at_ms INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'idle', updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS webhook_sources (id TEXT PRIMARY KEY, label TEXT NOT NULL, subject TEXT NOT NULL DEFAULT 'General', topic_tags_json TEXT NOT NULL DEFAULT '[]', default_priority TEXT NOT NULL DEFAULT 'normal', target_routine_id TEXT NOT NULL DEFAULT '', auto_triage INTEGER NOT NULL DEFAULT 0, secret_hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, last_event_at_ms INTEGER NOT NULL DEFAULT 0, event_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ingested_events (id TEXT PRIMARY KEY, dedup_hash TEXT NOT NULL UNIQUE, source_kind TEXT NOT NULL, source_id TEXT NOT NULL DEFAULT '', slot_id TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'normal', expected_utility REAL NOT NULL DEFAULT 0.72, payload_json TEXT NOT NULL DEFAULT '{}', decision TEXT NOT NULL DEFAULT '', outbox_id TEXT NOT NULL DEFAULT '', routine_job_id TEXT NOT NULL DEFAULT '', triage_tier TEXT NOT NULL DEFAULT '', triage_model TEXT NOT NULL DEFAULT '', triage_verdict TEXT NOT NULL DEFAULT '', triage_reason TEXT NOT NULL DEFAULT '', target_role TEXT NOT NULL DEFAULT '', diff_status TEXT NOT NULL DEFAULT '', occurred_at TEXT NOT NULL, ingested_at_ms INTEGER NOT NULL, processed_at_ms INTEGER NOT NULL DEFAULT 0);
    `);
  };

  const contextsByWorkspace = new Map();

  const createWorkspaceContext = (workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) => {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    let rawWsDb = db;
    if (cleanWs !== DEFAULT_PERSONAL_WORKSPACE_ID) {
      if (isPg || resolvedDbPath === ':memory:') {
        rawWsDb = new DatabaseSync(':memory:');
      } else {
        const tenantSqlitePath = path.join(path.dirname(resolvedDbPath), 'tenants', `${cleanWs}.sqlite`);
        const tDir = path.dirname(tenantSqlitePath);
        if (!fs.existsSync(tDir)) fs.mkdirSync(tDir, { recursive: true });
        rawWsDb = new DatabaseSync(tenantSqlitePath);
      }
      initTenantSqliteTables(rawWsDb);
    }

    const dirtyTables = new Set();
    let trackMutations = false;
    let localPgRevision = 0;
    let hydratedOnce = false;
    let remoteStale = isPg;
    let flushPromise = Promise.resolve({ flushed: false, revision: 0 });
    let hydratePromise = null;
    let microFlushScheduled = false;

    const flushPgSync = async () => {
      if (!isPg) return { flushed: false, revision: localPgRevision };
      if (dirtyTables.size === 0) {
        return flushPromise;
      }
      const tables = Array.from(dirtyTables);
      dirtyTables.clear();
      const next = flushPromise.then(async () => {
        const out = await pgSync.flushTablesToPg({
          workspaceId: cleanWs,
          sqliteDb: rawWsDb,
          tableNames: tables,
        });
        if (out?.revision) localPgRevision = Math.max(localPgRevision, out.revision);
        hydratedOnce = true;
        return out;
      });
      flushPromise = next.catch(() => ({ flushed: false, revision: localPgRevision }));
      return next;
    };

    const noteMutatedSql = sqlText => {
      if (!isPg || !trackMutations) return;
      const mutated = extractMutatedTableNames(sqlText);
      if (mutated.length === 0) return;
      for (const t of mutated) dirtyTables.add(t);
      if (!microFlushScheduled) {
        microFlushScheduled = true;
        queueMicrotask(() => {
          microFlushScheduled = false;
          if (dirtyTables.size > 0) void flushPgSync().catch(() => {});
        });
      }
    };

    const wsDb = !isPg
      ? rawWsDb
      : {
          prepare(sqlText) {
            const stmt = rawWsDb.prepare(sqlText);
            return {
              get: (...params) => stmt.get(...params),
              all: (...params) => stmt.all(...params),
              run: (...params) => {
                const res = stmt.run(...params);
                noteMutatedSql(sqlText);
                return res;
              },
            };
          },
          exec(sqlText) {
            const res = rawWsDb.exec(sqlText);
            noteMutatedSql(sqlText);
            return res;
          },
          close() {
            return rawWsDb.close();
          },
        };

    const sqlAdapter = wrapNodeSqlite(wsDb);
    const studyChats = createStudyChatSqlStore({ sql: sqlAdapter, supportsFts5: true });
    studyChats.ensureSchema();
    try {
      const scStats = studyChats.getStats();
      if (scStats.totalChats === 0) {
        const existingThreads = rawWsDb.prepare('SELECT data_json FROM threads ORDER BY updated_at DESC').all();
        const parsed = existingThreads.map(r => { try { return JSON.parse(r.data_json); } catch { return null; } }).filter(Boolean);
        if (parsed.length) studyChats.upsertThreads(parsed);
      }
    } catch {}

    const edgeCore = createEdgeStateCore({
      sql: sqlAdapter,
      getEnv: () => process.env,
      fetchImpl,
      quotaPolicy,
      emitBroadcast: evt => emitBroadcast({ ...(evt || {}), workspaceId: cleanWs }),
      makeUid: makeThreadUid,
      getSigningSecret,
      getSealKey: () => authService.resolveWorkspaceSealSecret(cleanWs),
      fallbackSealKeys: cleanWs === DEFAULT_PERSONAL_WORKSPACE_ID ? [getWorkspaceVaultSealKey] : [],
      getWeakRadar,
      hasGeminiKeys,
      onScheduleMutated: meta => {
        wakeWorkflowSchedulerFn(`mutation:${meta?.kind || 'schedule'}`, {
          workspaceId: cleanWs,
          targetAtMs: Number(meta?.fireAtMs || meta?.nextRunMs || meta?.dueAtMs || 0),
          propagateCluster: true,
        });
      },
      onDomainPacksMerged: (merged, { sbiOverridden }) => {
        if (!sbiOverridden) {
          const diskMentor = readDiskMentorProfile();
          if (diskMentor) {
            merged.packs = merged.packs.map(p =>
              p.id === DEFAULT_DOMAIN_PACK_ID
                ? {
                    ...p,
                    persona: {
                      ...p.persona,
                      coordinatorPrompt: diskMentor,
                    },
                  }
                : p
            );
            if (merged.activePack.id === DEFAULT_DOMAIN_PACK_ID) {
              merged.activePack = merged.packs.find(p => p.id === DEFAULT_DOMAIN_PACK_ID) || merged.activePack;
            }
          }
        }
        return merged;
      },
      dispatchFollowupTurn: async ({ followup, threadId, role, activePack, workspaceTokens, onSettled }) => {
        if (typeof dispatchBackgroundTurn !== 'function') return null;
        return await dispatchBackgroundTurn({
          workspaceId: cleanWs,
          threadId,
          role,
          threadRole: role,
          topicScope: `${activePack.name || 'Workspace'} Proactive Follow-Up`,
          prompt: `[Scheduled Follow-Up: ${followup.reason || 'Proactive check-in'}]\n\n${followup.prompt}`,
          goalPrompt: `[Scheduled Follow-Up: ${followup.reason || 'Proactive check-in'}]\n\n${followup.prompt}`,
          domainPackId: activePack.id,
          workspaceTokens,
          isAutonomous: true,
          onSettled,
        });
        return {};
      },
    });

  const {
    getMeta,
    setMeta,
    getRevision,
    bumpRevision,
    getQuotaLog,
    getQuotaSummary,
    recordQuotaUsage,
    getMemoryEntries,
    saveMemoryEntries,
    listStandingRules,
    saveStandingRules,
    getStandingRuleAuditLog,
    getStandingRulesSnapshot,
    upsertStandingRule,
    toggleStandingRule,
    deleteStandingRule,
    recordStandingRuleDecision,
    evaluateStandingRuleForTool,
    getDomainPacksState,
    getActiveDomainPack,
    setActiveDomainPackId,
    upsertDomainPack,
    deleteOrResetDomainPack,
    importDomainPack,
    issuePushActionToken,
    verifyAndConsumePushActionToken,
    getOrCreateVapidKeys,
    dispatchWebPush,
    addNotification,
    triggerBrowserTakeoverAlert,
    loadWorkspaceVaultAsync,
    saveWorkspaceVaultAsync,
    getWorkspaceVaultStatusesSync,
    getWorkspaceVaultStatusesAsync,
    emitWorkspaceVaultBroadcast,
    upsertWorkspaceVaultTokensAsync,
    markVaultedSlotExpiredAsync,
    deleteVaultedSlotTokenAsync,
    resolveVaultedTokensAsync,
    loadCredentialVaultAsync,
    listCredentialEntriesSync,
    listCredentialEntriesAsync,
    upsertCredentialEntryAsync,
    deleteCredentialEntryAsync,
    getCredentialEntryForServerAsync,
    saveScheduleDigestPayload,
    refreshScheduleDigestFromVaultAsync,
    listOutboxItems,
    addOutboxItem,
    markOutboxItemRead,
    dismissOutboxItem,
    clearOutbox,
    listRoutines,
    upsertRoutineRecord,
    revealRoutineWebhookSecret,
    rotateRoutineWebhookSecret,
    ensureRoutineRunsTable,
    createRoutineRunEntry,
    settleRoutineRunEntry,
    listRoutineRuns,
    getRoutineRunEntry,
    kgStore,
    docHistory,
    aeroSketch,
    cavIndex,
    createShareRecord,
    getShareRecord,
    deleteShareRecord,
    createReminder,
    listReminders,
    listFollowups,
    addFollowup,
    cancelFollowup,
    triggerFollowupById,
    getLocalNodeStatus,
    pairLocalNode,
    renewLocalNodeLease,
    revokeLocalNode,
    recordLocalNodeHeartbeat,
    buildRoutineScheduleEnrichment,
  } = edgeCore;

  ensureRoutineRunsTable();
  kgStore.ensureSchema();
  cavIndex.ensureSchema();
  trackMutations = true;

  const collectLiveThreadsForCav = () =>
    wsDb
      .prepare('SELECT id, role, status, pinned, updated_at, data_json FROM threads ORDER BY pinned DESC, sort_order ASC, updated_at DESC')
      .all()
      .map(r => {
        let parsed = {};
        try { parsed = JSON.parse(r.data_json || '{}'); } catch {}
        return {
          ...parsed,
          id: r.id,
          role: r.role,
          status: r.status,
          pinned: Boolean(r.pinned),
          updatedAt: r.updated_at,
        };
      });

  const collectLiveEpisodesForCav = (limit = 500) =>
    wsDb
      .prepare('SELECT episode_id, content_hash, source_kind, title, summary, taint_status, tainted_reason, occurred_at_ms FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?')
      .all(limit);

  const collectLiveCavInputs = () => ({
    threads: collectLiveThreadsForCav(),
    kgEpisodes: collectLiveEpisodesForCav(500),
    standingRules: edgeCore.listStandingRules(),
    standingAudit: edgeCore.getStandingRuleAuditLog(),
    workspaceId: cleanWs,
    workspaceTaint: serverSandbox?.getWorkspaceTaintStatus?.(cleanWs) || null,
  });

  const ensureHydrated = async (force = false) => {
    if (!isPg) return { hydrated: false, revision: 0 };
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      await flushPgSync();
      if (!force && !remoteStale && hydratedOnce) {
        const remoteRev = await pgSync.getRevision(cleanWs).catch(() => 0);
        if (remoteRev <= localPgRevision) {
          return { hydrated: false, revision: remoteRev };
        }
      }
      const out = await pgSync.hydrateWorkspaceFromPg({
        workspaceId: cleanWs,
        sqliteDb: rawWsDb,
        currentRevision: localPgRevision,
        force: Boolean(force || remoteStale),
      });
      remoteStale = false;
      hydratedOnce = true;
      if (out?.revision) localPgRevision = Math.max(localPgRevision, out.revision);
      if (out?.hydrated) {
        docHistory.resetMemoryCache();
        aeroSketch.resetMemoryCache();
        cavIndex.resetMemoryCache();
        await loadWorkspaceVaultAsync().catch(() => {});
        await loadCredentialVaultAsync().catch(() => {});
      }
      return out;
    })().finally(() => {
      hydratePromise = null;
    });
    return hydratePromise;
  };

  let savedTriageCooldown = null;
  try { savedTriageCooldown = JSON.parse(getMeta('tier1CooldownJson', 'null')); } catch {}
  const edgeTriageCooldownTracker = createCooldownTracker({
    initialState: savedTriageCooldown,
    persistFn: state => {
      try { setMeta('tier1CooldownJson', JSON.stringify(state)); } catch {}
    },
  });

  void loadWorkspaceVaultAsync().catch(() => {});
  void loadCredentialVaultAsync().catch(() => {});

  const getProactiveCalibration = () => {
    try {
      const raw = getMeta('proactiveCalibrationJson', '');
      return raw ? normalizeProactivityCalibration(JSON.parse(raw)) : { ...DEFAULT_PROACTIVITY_CALIBRATION };
    } catch {
      return { ...DEFAULT_PROACTIVITY_CALIBRATION };
    }
  };

  const saveProactiveCalibration = (rawCal, nowIso = new Date().toISOString()) => {
    const norm = normalizeProactivityCalibration(rawCal);
    setMeta('proactiveCalibrationJson', JSON.stringify(norm), nowIso);
    return norm;
  };

  const getProspectiveIntentions = () => {
    try {
      const raw = getMeta('proactiveIntentionsJson', '');
      if (!raw) return DEFAULT_PROSPECTIVE_INTENTIONS.map(i => normalizeProspectiveIntention(i));
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map(i => normalizeProspectiveIntention(i)).slice(0, 30)
        : DEFAULT_PROSPECTIVE_INTENTIONS.map(i => normalizeProspectiveIntention(i));
    } catch {
      return DEFAULT_PROSPECTIVE_INTENTIONS.map(i => normalizeProspectiveIntention(i));
    }
  };

  const saveProspectiveIntentions = (list = [], nowIso = new Date().toISOString()) => {
    const norm = (Array.isArray(list) ? list : []).map(i => normalizeProspectiveIntention(i)).slice(0, 30);
    setMeta('proactiveIntentionsJson', JSON.stringify(norm), nowIso);
    return norm;
  };

  const getProactiveAuditLog = () => {
    try {
      const parsed = JSON.parse(getMeta('proactiveAuditLogJson', '[]'));
      return Array.isArray(parsed) ? parsed.map(e => normalizeAuditDecisionEntry(e)).slice(0, 40) : [];
    } catch {
      return [];
    }
  };

  const appendProactiveAudit = (entry, nowIso = new Date().toISOString()) => {
    const norm = normalizeAuditDecisionEntry(entry);
    const next = [norm, ...getProactiveAuditLog()].slice(0, 40);
    setMeta('proactiveAuditLogJson', JSON.stringify(next), nowIso);
    return { entry: norm, auditLog: next };
  };

  const getStudyTelemetrySnapshot = () => {
    try {
      const raw = getMeta('studyTelemetryJson', '');
      return raw ? normalizeStudyTelemetrySnapshot(JSON.parse(raw)) : normalizeStudyTelemetrySnapshot({});
    } catch {
      return normalizeStudyTelemetrySnapshot({});
    }
  };

  const saveStudyTelemetrySnapshot = (rawTel = {}, nowMs = Date.now()) => {
    const norm = normalizeStudyTelemetrySnapshot(rawTel, nowMs);
    setMeta('studyTelemetryJson', JSON.stringify(norm), new Date(nowMs).toISOString());
    try {
      const diff = kgStore.computeAndRecordSourceDiff({
        sourceKind: 'tracker',
        sourceKey: 'tracker:telemetry',
        stateObj: {
          dueCards: norm.dueCards,
          mistakes: (norm.mistakes || []).slice(0, 15),
          mocks: (norm.mocks || []).slice(0, 10),
          prelimsDays: norm.prelimsDays,
        },
        nowMs,
      });
      if (diff.changed) {
        const graphUp = extractGraphUpdatesFromTrackerState({
          mistakes: norm.mistakes,
          mocks: norm.mocks,
          topTopics: norm.topTopics,
          nowMs,
        });
        kgStore.upsertGraphUpdates({ ...graphUp, nowMs });
        cavIndex.syncFromLiveState({
          kgEpisodes: collectLiveEpisodesForCav(200),
          workspaceId: cleanWs,
          workspaceTaint: serverSandbox?.getWorkspaceTaintStatus?.(cleanWs) || null,
          nowMs,
        });
      }
      aeroSketch.record(
        summarizeTelemetryForAeroSketch({
          telemetry: norm,
          quotaSummary: getQuotaSummary(nowMs),
          tsMs: nowMs,
        }),
        { streamKey: 'global', tsMs: nowMs }
      );
    } catch {}
    return norm;
  };

    const listRecentIngestedEvents = ({ limit = 30, maxAgeMs = 48 * 3_600_000 } = {}) => {
      const cutoffMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || 48 * 3_600_000);
      const rows = wsDb
        .prepare('SELECT * FROM ingested_events WHERE ingested_at_ms >= ? ORDER BY ingested_at_ms DESC LIMIT ?')
        .all(cutoffMs, Math.max(1, Math.min(100, Number(limit) || 30)));
      return rows.map(r => {
        let payloadMeta = {};
        try { payloadMeta = JSON.parse(r.payload_json || '{}'); } catch {}
        return {
          id: r.id,
          dedupHash: r.dedup_hash,
          sourceKind: r.source_kind,
          sourceId: r.source_id,
          slotId: r.slot_id,
          subject: r.subject,
          title: r.title,
          summary: r.summary,
          urgency: r.urgency,
          expectedUtility: Number(r.expected_utility ?? 0.72),
          payloadMeta,
          decision: r.decision,
          outboxId: r.outbox_id,
          routineJobId: r.routine_job_id,
          triageTier: r.triage_tier || '',
          triageModel: r.triage_model || '',
          triageVerdict: r.triage_verdict || '',
          triageReason: r.triage_reason || '',
          targetRole: r.target_role || '',
          diffStatus: r.diff_status || '',
          occurredAt: r.occurred_at,
          ingestedAtMs: Number(r.ingested_at_ms) || 0,
          processedAtMs: Number(r.processed_at_ms) || 0,
        };
      });
    };

    const getWakeGateStats = () => {
      const row =
        wsDb
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN triage_tier = ? THEN 1 ELSE 0 END) AS skipped_llm,
              SUM(CASE WHEN triage_tier = 'tier1_flash_lite' THEN 1 ELSE 0 END) AS woken_llm
             FROM ingested_events`
          )
          .get(ZERO_LLM_WAKE_GATE_TIER) || {};
      const totalProcessed = Number(row.total || 0);
      const llmSkipped = Number(row.skipped_llm || 0);
      const llmWoken = Number(row.woken_llm || 0);
      return {
        totalProcessed,
        llmSkipped,
        llmWoken,
        avoidanceRatePct: totalProcessed > 0 ? Math.round((llmSkipped / totalProcessed) * 100) : 0,
      };
    };

    const listWebhookSources = () =>
      wsDb
        .prepare('SELECT id, label, subject, topic_tags_json, default_priority, target_routine_id, auto_triage, enabled, last_event_at_ms, event_count, created_at, updated_at FROM webhook_sources ORDER BY created_at DESC')
      .all()
      .map(r => {
        let topicTags = [];
        try { topicTags = JSON.parse(r.topic_tags_json || '[]'); } catch {}
        return normalizeWebhookSourceRecord({
          id: r.id,
          label: r.label,
          subject: r.subject,
          topicTags,
          defaultPriority: r.default_priority,
          targetRoutineId: r.target_routine_id,
          autoTriage: Boolean(r.auto_triage),
          enabled: Boolean(r.enabled),
          hasSecret: true,
          lastEventAtMs: Number(r.last_event_at_ms) || 0,
          eventCount: Number(r.event_count) || 0,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        });
      });

  const listIngestionCursors = () =>
    wsDb
      .prepare('SELECT source_key, provider, slot_id, cursor_value, watch_channel_id, watch_expires_at_ms, last_polled_at_ms, last_event_at_ms, last_error, status, updated_at FROM ingestion_cursors ORDER BY provider ASC, slot_id ASC')
      .all()
      .map(r => ({
        sourceKey: r.source_key,
        provider: r.provider,
        slotId: r.slot_id,
        hasCursor: Boolean(r.cursor_value),
        watchActive: Boolean(r.watch_channel_id && Number(r.watch_expires_at_ms) > Date.now()),
        watchExpiresAtMs: Number(r.watch_expires_at_ms) || 0,
        lastPolledAtMs: Number(r.last_polled_at_ms) || 0,
        lastEventAtMs: Number(r.last_event_at_ms) || 0,
        lastError: r.last_error || '',
        status: r.status || 'idle',
        updatedAt: r.updated_at || '',
      }));

  const buildServerStudyStateAsync = async ({ overrideStudyState = null, nowMs = Date.now() } = {}) => {
    const telemetry = getStudyTelemetrySnapshot();
    let trackerRadar = { topTopics: [], mistakes: [] };
    if (typeof getWeakRadar === 'function') {
      try {
        trackerRadar = (await getWeakRadar()) || { topTopics: [], mistakes: [] };
      } catch {}
    }
    let scheduleDigest = null;
    try {
      const dRow = wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (dRow?.content) scheduleDigest = JSON.parse(dRow.content);
    } catch {}
    const ingestedEvents = listRecentIngestedEvents({ limit: 40, maxAgeMs: 48 * 3_600_000 });
    const baseState = mergeServerStudyState({
      telemetry,
      trackerRadar,
      scheduleDigest,
      ingestedEvents,
      nowMs,
    });
    if (overrideStudyState && typeof overrideStudyState === 'object' && Object.keys(overrideStudyState).length > 0) {
      const mergedOverride = mergeServerStudyState({
        telemetry: overrideStudyState,
        trackerRadar,
        scheduleDigest,
        ingestedEvents,
        nowMs,
      });
      return { ...baseState, ...mergedOverride, ingestedEvents };
    }
    return baseState;
  };

  const resolvedMcpRegistry =
    typeof getMcpRegistryForWorkspace === 'function'
      ? getMcpRegistryForWorkspace(cleanWs)
      : (cleanWs === DEFAULT_PERSONAL_WORKSPACE_ID ? mcpRegistry : null);
  if (resolvedMcpRegistry && typeof resolvedMcpRegistry.setDuetHooks === 'function') {
    resolvedMcpRegistry.setDuetHooks({
      createReminder,
      upsertRoutine: upsertRoutineRecord,
      scheduleFollowup: addFollowup,
      addOutboxItem,
    });
  }

  const triggerRoutineById = async (routineId, triggerSource = 'manual', { overrideQuota = false, codeEvent = null } = {}) => {
    const r = wsDb.prepare('SELECT * FROM routines WHERE id = ?').get(routineId);
    if (!r) return null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextRunMs = computeNextRoutineRunMs(r, nowMs);
    const quota = getQuotaSummary(nowMs);
    if (!overrideQuota && !quota.allowAutonomous) {
      wsDb.prepare('UPDATE routines SET last_status = ?, next_run_ms = ?, updated_at = ? WHERE id = ?').run(
        'quota_paused',
        nextRunMs,
        nowIso,
        r.id
      );
      addNotification({
        kind: 'quota_warning',
        threadId: `routine-${r.id}`,
        title: `Quota Paused · ${r.title}`,
        body: `Autonomous quota limit reached (${quota.used5hAutonomous}/${quota.max5hAutonomous} in 5h). Interactive chat stays available.`,
      });
      return { quotaExceeded: true, quota, routineId: r.id, nextRunMs, triggerSource };
    }
    const threadId = `routine-${r.id}`;
    let allowedConnectors = [];
    try {
      allowedConnectors = normalizeAllowedConnectors(JSON.parse(r.allowed_connectors_json || '[]'));
    } catch {}
    let parsedEventSource = {};
    try { parsedEventSource = normalizeRoutineEventSource(JSON.parse(r.event_source_json || '{}')); } catch {}
    const routineIsCodePack = isCodePackRoutine({
      allowedConnectors,
      eventSource: parsedEventSource,
    });

    const role = resolveRoutineTargetRole(r.target_role, { defaultRole: 'worker' });
    const routineRunId = makeThreadUid('rrun');
    const userMsgId = makeThreadUid('u');
    const modelMsgId = makeThreadUid('m');

    const activePack = getActiveDomainPack();
    const vaultedWorkspaceTokens = await resolveVaultedTokensAsync({
      packId: activePack.id,
      slotDefs: activePack.workspaceSlots,
      nowMs,
    }).catch(() => ({}));

    if (Object.keys(vaultedWorkspaceTokens).length > 0) {
      await refreshScheduleDigestFromVaultAsync({ packId: activePack.id }).catch(() => {});
    }

    let kgContextBlock = '';
    try {
      const kgCtx = kgStore.queryRelevantGraphContext({
        query: r.goal_prompt || r.title,
        topicScope: r.topic_scope || '',
        limitEntities: 8,
        limitEpisodes: 6,
      });
      if (kgCtx?.contextText) {
        kgContextBlock = `\n\n### Unified Cross-Session Knowledge Graph\n${kgCtx.contextText}`;
      }
    } catch {}

    let enrichedGoalPrompt = String(r.goal_prompt || '') + buildRoutineScheduleEnrichment() + kgContextBlock;
    try {
      const prewarmSel = edgeCore.selectPrewarmedEvidence({
        queryText: r.goal_prompt || r.title,
        topicScope: r.topic_scope || '',
        nowMs,
      });
      edgeCore.recordPrewarmCacheHit(prewarmSel.matchedKeys, 'routine', nowMs);
      if (prewarmSel?.summaryText) {
        enrichedGoalPrompt += `\n\n### Pre-Warmed & Verified Evidence (ProAct)\n${prewarmSel.summaryText}`;
      }
    } catch {}

    if (routineIsCodePack) {
      const codePrompt = buildCodeRoutineWorktreePrompt(
        { title: r.title, goalPrompt: enrichedGoalPrompt },
        codeEvent || null,
        {
          baseRef: codeEvent?.commitSha || codeEvent?.branch || parsedEventSource?.baseBranch || 'HEAD',
          draftPr: parsedEventSource?.draftPr !== false,
        }
      );
      enrichedGoalPrompt = codePrompt;
    }

    const wsByokKey = await authService.getWorkspaceByokKey(cleanWs).catch(() => '');
    const poolKeys = Array.isArray(getGeminiKeys?.()) ? getGeminiKeys() : [];
    const effectiveHasKeys = Boolean(wsByokKey || hasGeminiKeys() || poolKeys.length > 0);

    if (typeof dispatchBackgroundTurn === 'function' && effectiveHasKeys) {
      createRoutineRunEntry({
        runId: routineRunId,
        routineId: r.id,
        threadId,
        targetRole: role,
        triggerSource,
        status: 'running',
        startedAtMs: nowMs,
        summary: `Running ${r.title} (${role})...`,
      }, nowMs);

      let settledSyncStatus = '';
      const dispatched = await dispatchBackgroundTurn({
        workspaceId: cleanWs,
        threadId,
        role,
        threadRole: role,
        topicScope: r.topic_scope || '',
        prompt: enrichedGoalPrompt,
        goalPrompt: enrichedGoalPrompt,
        routineId: r.id,
        routineRunId,
        notifyMode: r.notify_mode || 'always',
        allowedConnectors,
        domainPackId: routineIsCodePack ? 'software-engineering' : activePack.id,
        workspaceTokens: vaultedWorkspaceTokens,
        isAutonomous: true,
        isCodeRoutine: routineIsCodePack,
        routineTitle: r.title,
        routineGoalPrompt: String(r.goal_prompt || ''),
        codeEvent: codeEvent || null,
        codeLoopConfig: routineIsCodePack ? {
          autoCreateWorktree: parsedEventSource?.autoCreateWorktree !== false,
          draftPr: parsedEventSource?.draftPr !== false,
          requireVerification: parsedEventSource?.requireVerification !== false,
          baseBranch: parsedEventSource?.baseBranch || '',
          maxLoopDays: Number(parsedEventSource?.maxLoopDays || 30),
          maxIterations: Number(parsedEventSource?.maxIterations || 8),
        } : null,
        onSettled: ({ fullText, toolCalls = [], meta = {}, error = '' }) => {
          settledSyncStatus = error ? 'error' : 'done';
          const settledAt = new Date().toISOString();
          const settledMs = Date.now();
          wsDb.prepare('UPDATE routines SET last_status = ?, updated_at = ? WHERE id = ?').run(
            settledSyncStatus,
            settledAt,
            r.id
          );
          if (!error) {
            const cal = getProactiveCalibration();
            const audit = getProactiveAuditLog();
            const recentHashes = audit.slice(0, 10).map(a => a.contentHash).filter(Boolean);
            const findingHash = fullText ? createDecisionHash(fullText) : '';
            const focusState = cal.dndEnabled ? 'dnd' : 'idle';
            const deliver = shouldDeliverRoutineResult(r.notify_mode, fullText, toolCalls, {
              focusState,
              recentHashes,
              findingHash,
            });
            const posdp = deliver
              ? evaluateProactiveIntervention({
                  candidate: {
                    id: `rtn:${r.id}`,
                    title: r.title,
                    topicKey: r.topic_scope || r.id,
                    expectedUtility: toolCalls.length > 0 ? 0.82 : 0.72,
                    confidence: 0.9,
                    cooldownHours: 4,
                    deliverableToOutbox: true,
                    contentHash: findingHash,
                  },
                  focusState,
                  calibration: cal,
                  recentDecisions: audit,
                  nowMs: settledMs,
                })
              : {
                  decision: 'ABSTAIN',
                  netValue: -0.1,
                  expectedUtility: 0.2,
                  interruptionCost: 0,
                  optionValueOfWaiting: 0,
                  staleReason: /^abstain/i.test(String(fullText || '').trim()) ? 'strategic_inaction' : 'empty_or_duplicate',
                  rationale: 'Routine abstained from interrupting user (no new actionable findings).',
                };

            settleRoutineRunEntry(routineRunId, {
              status: deliver ? 'completed' : 'abstained',
              finishedAtMs: settledMs,
              modelUsed: String(meta?.model || ''),
              summary: fullText ? fullText.slice(0, 240).replace(/\s+/g, ' ') : posdp.rationale,
              outputText: String(fullText || ''),
              toolCalls,
              findingsHash: findingHash,
              deliveryStatus: deliver ? (posdp.decision === 'INTERVENE_NOW' ? 'delivered' : 'outbox_only') : 'abstained',
            }, settledMs);

            if (fullText) {
              try {
                const kgUp = extractGraphUpdatesFromChatTurn({
                  thread: { id: threadId, title: `Routine · ${r.title}`, topicScope: r.topic_scope || '' },
                  userText: r.goal_prompt,
                  assistantText: fullText,
                  nowMs: settledMs,
                });
                kgStore.upsertGraphUpdates({ ...kgUp, nowMs: settledMs });
              } catch {}
            }

            if (deliver && fullText) {
              const parsedOut = parseArtifactsFromResponse(fullText, `rtn-${r.id}-${settledMs}`);
              const extractedArtifacts = Array.isArray(parsedOut?.artifacts) ? parsedOut.artifacts : [];
              const cleanBody = String(parsedOut?.cleanText || fullText).trim();
              const cleanSummary = cleanBody.slice(0, 320).replace(/\s+/g, ' ') || 'Autonomous run finished.';
              addOutboxItem({
                kind: 'routine',
                title: `Routine: ${r.title}`,
                summary: cleanSummary,
                threadId,
                routineId: r.id,
                contentPreview: cleanBody.slice(0, 2400),
                artifacts: extractedArtifacts,
                status: 'unread',
                priority: 'normal',
              });
            }
            if (deliver && posdp.decision === 'INTERVENE_NOW') {
              addNotification({
                kind: 'routine',
                threadId,
                title: `Routine Ready · ${r.title}`,
                body: fullText.slice(0, 140).replace(/\s+/g, ' ') || 'Autonomous study run finished.',
              });
            }
            appendProactiveAudit({
              candidateId: `rtn:${r.id}`,
              title: `Routine: ${r.title}`,
              source: 'routine',
              focusState,
              decision: posdp.decision,
              netValue: posdp.netValue,
              expectedUtility: posdp.expectedUtility,
              interruptionCost: posdp.interruptionCost,
              optionValueOfWaiting: posdp.optionValueOfWaiting,
              staleReason: posdp.staleReason,
              rationale: posdp.rationale,
              contentHash: findingHash,
              targetRole: role,
              createdAt: settledAt,
              createdAtMs: settledMs,
            }, settledAt);
            emitBroadcast({ type: 'routine_run_settled', routineId: r.id, runId: routineRunId });
            emitBroadcast({ type: 'proactive_updated' });
          } else if (error) {
            settleRoutineRunEntry(routineRunId, {
              status: 'failed',
              finishedAtMs: settledMs,
              modelUsed: String(meta?.model || ''),
              summary: error.slice(0, 200),
              outputText: String(fullText || ''),
              toolCalls,
              deliveryStatus: 'failed',
              error: error.slice(0, 400),
            }, settledMs);
            addNotification({
              kind: 'worker_error',
              threadId,
              title: `Routine Failed · ${r.title}`,
              body: error.slice(0, 140),
            });
            emitBroadcast({ type: 'routine_run_settled', routineId: r.id, runId: routineRunId });
          }
        },
      });
      const jobId = dispatched?.jobId || makeThreadUid('job');
      if (settledSyncStatus) {
        wsDb.prepare("UPDATE routine_runs SET job_id = ? WHERE run_id = ? AND job_id = ''").run(jobId, routineRunId);
      } else {
        createRoutineRunEntry({
          runId: routineRunId,
          routineId: r.id,
          threadId,
          targetRole: role,
          jobId,
          triggerSource,
          status: 'running',
          startedAtMs: nowMs,
        }, nowMs);
      }
      wsDb.prepare(
        'UPDATE routines SET last_run_at = ?, next_run_ms = ?, last_job_id = ?, last_status = ?, updated_at = ? WHERE id = ?'
      ).run(nowIso, nextRunMs, jobId, settledSyncStatus || 'running', nowIso, r.id);

      const priorRunsCount = listRoutineRuns(r.id, 100).length;
      const threadStatus = settledSyncStatus === 'error' ? 'error' : settledSyncStatus === 'done' ? 'done' : 'running';
      const threadObj = {
        id: threadId,
        title: `Routine · ${r.title}`,
        role,
        targetRole: role,
        routineId: r.id,
        latestRunId: routineRunId,
        runCount: priorRunsCount,
        status: threadStatus,
        pinned: true,
        parentId: 'thread-coordinator',
        topicScope: r.topic_scope || '',
        bgJobId: jobId,
        bgJobStatus: threadStatus,
        unread: true,
        updatedAt: nowIso.slice(0, 10),
        activeRootId: userMsgId,
        nodes: [
          { id: userMsgId, parentId: null, role: 'user', text: r.goal_prompt, activeChildId: modelMsgId },
          { id: modelMsgId, parentId: userMsgId, role: 'model', text: '', isStreaming: !settledSyncStatus, bgJobId: jobId, activeChildId: '' },
        ],
        sideMessages: [],
      };
      wsDb.prepare(
        'INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, 1, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, updated_at=excluded.updated_at, data_json=excluded.data_json'
      ).run(threadId, role, 'running', nowIso, JSON.stringify(threadObj));
      try { studyChats.upsertThreads([threadObj], { nowIso }); } catch {}
      bumpRevision(nowIso);
      return { jobId, runId: routineRunId, threadId, targetRole: role, routineId: r.id, nextRunMs, triggerSource, allowedConnectors };
    }

    return { missingKey: true, routineId: r.id };
  };

  // -------------------------------------------------------------------------
  // Server-Side Event Ingestion Engine (Gmail, Calendar, Webhooks -> POSDP)
  // -------------------------------------------------------------------------
  let eventIngestionInFlight = null;
  let lastPeriodicCueEvalMs = 0;

  const deliverProactiveDecisionOutcome = async ({
    decision = 'ABSTAIN',
    title = 'Proactive Cue',
    summary = '',
    contentPreview = '',
    kind = 'followup',
    priority = 'normal',
    targetRoutineId = '',
    autoTriage = false,
    threadId = '',
  } = {}) => {
    let outboxItem = null;
    let routineRun = null;

    if (decision === 'INTERVENE_NOW' || decision === 'QUEUE_OUTBOX_SILENT') {
      outboxItem = addOutboxItem({
        kind,
        title: String(title || 'Proactive Cue').slice(0, 140),
        summary: String(summary || 'Background event detected.').slice(0, 260),
        threadId: String(threadId || '').slice(0, 80),
        contentPreview: String(contentPreview || summary || '').slice(0, 420),
        status: 'unread',
        priority: decision === 'INTERVENE_NOW' && (priority === 'urgent' || priority === 'high') ? priority : 'normal',
      });
    }

    if (decision === 'INTERVENE_NOW') {
      addNotification({
        kind: 'proactive_event',
        threadId: String(threadId || '').slice(0, 80),
        title: String(title || 'Proactive Alert').slice(0, 140),
        body: String(summary || 'Background workspace signal requires attention.').slice(0, 200),
        url: '/?mode=tasks',
      });
    }

    if (
      autoTriage &&
      targetRoutineId &&
      (decision === 'INTERVENE_NOW' || decision === 'QUEUE_OUTBOX_SILENT')
    ) {
      try {
        routineRun = await triggerRoutineById(targetRoutineId, 'event_ingest');
      } catch {}
    }

    return { outboxItem, routineRun };
  };

  const ingestCanonicalEventAsync = async (
    rawEvent = {},
    { targetRoutineId = '', autoTriage = false, focusState = '' } = {}
  ) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const norm = normalizeIngestedEvent(rawEvent, { nowMs });

    const existing = wsDb
      .prepare('SELECT id, decision FROM ingested_events WHERE dedup_hash = ?')
      .get(norm.dedupHash);
    if (existing) {
      return { ok: true, duplicate: true, event: norm, decision: existing.decision };
    }

    const calibration = getProactiveCalibration();
    const intentions = getProspectiveIntentions();
    const recentDecisions = getProactiveAuditLog();
    const telemetry = getStudyTelemetrySnapshot();
    const effectiveFocus = calibration.dndEnabled ? 'dnd' : String(focusState || telemetry.focusStateHint || 'idle');

    const sourceDiff = kgStore.computeAndRecordSourceDiff({
      sourceKind: norm.sourceKind,
      sourceKey: `ingest:${norm.sourceKind}:${norm.sourceId || norm.slotId || norm.dedupHash}`,
      stateObj: {
        title: norm.title,
        summary: norm.summary,
        urgency: norm.urgency,
        subject: norm.subject,
        dedupHash: norm.dedupHash,
      },
      nowMs,
    });
    const diffStatus = sourceDiff.isNew ? 'new' : (sourceDiff.changed ? 'changed' : 'unchanged');

    wsDb.prepare(
      `INSERT INTO ingested_events (
        id, dedup_hash, source_kind, source_id, slot_id, subject, title, summary,
        urgency, expected_utility, payload_json, decision, outbox_id, routine_job_id,
        triage_tier, triage_model, triage_verdict, triage_reason, target_role, diff_status,
        occurred_at, ingested_at_ms, processed_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '', '', '', '', '', ?, ?, ?, 0)`
    ).run(
      norm.id,
      norm.dedupHash,
      norm.sourceKind,
      norm.sourceId,
      norm.slotId,
      norm.subject,
      norm.title,
      norm.summary,
      norm.urgency,
      norm.expectedUtility,
      JSON.stringify(norm.payloadMeta || {}),
      diffStatus,
      norm.occurredAt,
      norm.ingestedAtMs
    );
    wsDb.prepare(
      'DELETE FROM ingested_events WHERE id NOT IN (SELECT id FROM ingested_events ORDER BY ingested_at_ms DESC LIMIT 1500)'
    ).run();

    let evRoutines = [];
    try {
      evRoutines = wsDb.prepare("SELECT id, event_source_json FROM routines WHERE enabled = 1 AND schedule_kind = 'event'").all();
    } catch {}

    let kgAnchors = null;
    try {
      kgAnchors = kgStore.queryRelevantGraphContext({
        query: `${norm.subject || ''} ${norm.title || ''} ${(norm.topicTags || []).join(' ')}`.trim(),
        topicScope: norm.subject || '',
        limitEntities: 10,
        limitEpisodes: 4,
      });
    } catch {}

    const signalAtom = encodeEventSignalAtom(norm, { nowMs });
    const wakeGate = evaluateZeroLlmWakeGate({
      event: norm,
      signalAtom,
      diffStatus,
      intentions,
      eventRoutines: evRoutines,
      telemetry,
      kgAnchors,
      recentDecisions,
      calibration,
      targetRoutineId,
      autoTriage,
      nowMs,
    });

    let tier1Verdict = null;
    if (wakeGate.wakeLlm) {
      try {
        if (typeof runTier1Triage === 'function') {
          tier1Verdict = await runTier1Triage({ event: norm, intentions, wakeGate, nowMs, workspaceId: cleanWs });
        } else {
          const byokKey = await authService.getWorkspaceByokKey(cleanWs).catch(() => '');
          const baseKeys = typeof getGeminiKeys === 'function' ? getGeminiKeys() : [];
          const keys = [...(byokKey ? [byokKey] : []), ...(Array.isArray(baseKeys) ? baseKeys : [])];
          tier1Verdict = await runTier1TriageWithCascade({
            event: norm,
            intentions,
            keys,
            cooldownTracker: edgeTriageCooldownTracker,
            fetchImpl,
            nowMs,
          });
        }
      } catch {
        tier1Verdict = null;
      }
    } else {
      tier1Verdict = buildZeroLlmGateVerdict(wakeGate, norm);
    }

    const evalRes = evaluateIngestedEventCandidate({
      event: norm,
      intentions,
      focusState: effectiveFocus,
      calibration,
      recentDecisions,
      tier1Verdict,
      nowMs,
    });

    const resolvedRoutineId = String(targetRoutineId || evalRes.matchingIntention?.targetRoutineId || '').trim();
    const shouldAutoTriage = Boolean(autoTriage || evalRes.matchingIntention?.targetRoutineId || tier1Verdict?.verdict === 'ESCALATE');
    const resolvedTargetRole = resolveRoutineTargetRole(tier1Verdict?.suggestedRole || 'coordinator', { defaultRole: 'coordinator' });

    const delivered = await deliverProactiveDecisionOutcome({
      decision: evalRes.posdp.decision,
      title: `${norm.sourceKind === 'gmail_alert' ? 'Gmail' : norm.sourceKind === 'calendar_change' ? 'Calendar' : 'Webhook'}: ${norm.title}`,
      summary: norm.summary || evalRes.posdp.rationale,
      contentPreview: evalRes.matchingIntention?.actionPrompt || norm.summary || norm.title,
      kind: 'followup',
      priority: norm.urgency,
      targetRoutineId: resolvedRoutineId,
      autoTriage: Boolean(autoTriage || evalRes.matchingIntention?.targetRoutineId),
    });

    // Also evaluate explicit event-driven Make/Tasks routines bound to Gmail, Calendar, or Webhook rules
    try {
      if (evalRes.posdp.decision !== 'ABSTAIN') {
        const srcKind = String(norm.sourceKind || '').toLowerCase();
        for (const er of evRoutines) {
          if (resolvedRoutineId && er.id === resolvedRoutineId && shouldAutoTriage) continue;
          let parsedEvSrc = {};
          try { parsedEvSrc = JSON.parse(er.event_source_json || '{}'); } catch {}
          const src = normalizeRoutineEventSource(parsedEvSrc);
          const providerOk =
            src.provider === 'all' ||
            (src.provider === 'gmail' && srcKind === 'gmail_alert') ||
            (src.provider === 'calendar' && srcKind === 'calendar_change') ||
            (src.provider === 'webhook' && (srcKind === 'webhook' || srcKind === 'webhook_event'));
          if (!providerOk) continue;
          if (src.slot && String(norm.slotId || '').toLowerCase() !== src.slot) continue;
          if (src.sourceId && String(norm.sourceId || '') !== src.sourceId) continue;
          if (src.query) {
            const hay = `${norm.title || ''} ${norm.summary || ''} ${norm.subject || ''}`.toLowerCase();
            if (!hay.includes(src.query.toLowerCase())) continue;
          }
          const runOut = await triggerRoutineById(er.id, 'event_trigger').catch(() => null);
          if (!delivered.routineRun && runOut) delivered.routineRun = runOut;
        }
      }
    } catch {}

    if (!tier1Verdict?.skipKgProjection) {
      try {
        const kgUp = extractGraphUpdatesFromIngestedEvent({
          event: norm,
          tier1Entities: tier1Verdict?.entities || [],
          nowMs,
        });
        const kgRes = kgStore.upsertGraphUpdates({ ...kgUp, nowMs });
        if (kgRes.quarantinedAdded > 0) {
          addNotification({
            kind: 'memory_quarantine',
            title: `Knowledge Graph Quarantine · ${kgRes.quarantinedAdded} episode`,
            body: `External ${norm.sourceKind} episode quarantined pending review before permanent memory projection.`,
          });
        }
      } catch {}
    }

    wsDb.prepare(
      `UPDATE ingested_events SET
        decision = ?, outbox_id = ?, routine_job_id = ?,
        triage_tier = ?, triage_model = ?, triage_verdict = ?, triage_reason = ?, target_role = ?,
        processed_at_ms = ?
       WHERE id = ?`
    ).run(
      evalRes.posdp.decision,
      String(delivered.outboxItem?.id || ''),
      String(delivered.routineRun?.jobId || ''),
      String(tier1Verdict?.triageTier || ''),
      String(tier1Verdict?.triageModel || ''),
      String(tier1Verdict?.verdict || ''),
      String(tier1Verdict?.reason || '').slice(0, 220),
      String(delivered.routineRun?.targetRole || resolvedTargetRole),
      nowMs,
      norm.id
    );

    appendProactiveAudit(
      {
        candidateId: evalRes.candidate.id,
        title: norm.title,
        source: norm.sourceKind,
        focusState: effectiveFocus,
        decision: evalRes.posdp.decision,
        netValue: evalRes.posdp.netValue,
        expectedUtility: evalRes.posdp.expectedUtility,
        interruptionCost: evalRes.posdp.interruptionCost,
        optionValueOfWaiting: evalRes.posdp.optionValueOfWaiting,
        staleReason: evalRes.posdp.staleReason,
        rationale: evalRes.posdp.rationale,
        contentHash: evalRes.candidate.contentHash,
        triageTier: tier1Verdict?.triageTier || '',
        triageModel: tier1Verdict?.triageModel || '',
        triageVerdict: tier1Verdict?.verdict || '',
        targetRole: delivered.routineRun?.targetRole || resolvedTargetRole,
        diffStatus,
        gateReason: wakeGate.gateReason,
        wakeDecision: wakeGate.gateDecision,
        createdAt: nowIso,
        createdAtMs: nowMs,
      },
      nowIso
    );

    bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated' });
    emitBroadcast({
      type: 'ingestion_updated',
      eventId: norm.id,
      sourceKind: norm.sourceKind,
      decision: evalRes.posdp.decision,
    });
    if (
      typeof onWebhookBurst === 'function' &&
      (norm.sourceKind === 'webhook' ||
        norm.sourceKind === 'webhook_event' ||
        norm.sourceKind === 'gmail_alert' ||
        norm.sourceKind === 'calendar_change' ||
        diffStatus !== 'unchanged')
    ) {
      try {
        void Promise.resolve(
          onWebhookBurst({
            workspaceId: cleanWs,
            event: norm,
            diffStatus,
            tier1Verdict,
            evalRes,
          })
        ).catch(() => {});
      } catch {}
    }

    return {
      ok: true,
      duplicate: false,
      event: norm,
      decision: evalRes.posdp.decision,
      tier1Verdict,
      wakeGate: {
        wakeLlm: wakeGate.wakeLlm,
        gateDecision: wakeGate.gateDecision,
        gateReason: wakeGate.gateReason,
        signalAtom: wakeGate.signalAtom,
        matchedAnchors: wakeGate.matchedAnchors,
      },
      diffStatus,
      posdp: evalRes.posdp,
      outboxItem: delivered.outboxItem,
      routineRun: delivered.routineRun,
    };
  };

  const evaluateServerProactiveCuesAsync = async ({
    overrideStudyState = null,
    focusState = '',
    recordDecision = true,
  } = {}) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const calibration = getProactiveCalibration();
    const intentions = getProspectiveIntentions();
    const recentDecisions = getProactiveAuditLog();
    const studyState = await buildServerStudyStateAsync({ overrideStudyState, nowMs });
    const effectiveFocus = calibration.dndEnabled ? 'dnd' : String(focusState || studyState.focusStateHint || 'idle');

    const evaluation = evaluateProspectiveIntentions({
      intentions,
      studyState,
      focusState: effectiveFocus,
      calibration,
      recentDecisions,
      nowMs,
    });

    let auditLog = recentDecisions;
    const lead = evaluation.results[0] || null;
    if (lead && recordDecision) {
      const recorded = appendProactiveAudit(
        {
          candidateId: lead.intention.id,
          title: lead.intention.title,
          source: lead.intention.triggerType,
          focusState: effectiveFocus,
          decision: lead.posdp.decision,
          netValue: lead.posdp.netValue,
          expectedUtility: lead.posdp.expectedUtility,
          interruptionCost: lead.posdp.interruptionCost,
          optionValueOfWaiting: lead.posdp.optionValueOfWaiting,
          staleReason: lead.posdp.staleReason,
          rationale: lead.posdp.rationale,
          contentHash: lead.candidate.contentHash,
          createdAt: nowIso,
          createdAtMs: nowMs,
        },
        nowIso
      );
      auditLog = recorded.auditLog;
      await deliverProactiveDecisionOutcome({
        decision: lead.posdp.decision,
        title: `Proactive Cue: ${lead.intention.title}`,
        summary: lead.cueMatch.evidenceSummary,
        contentPreview: lead.intention.actionPrompt,
        kind: 'followup',
        priority: lead.posdp.decision === 'INTERVENE_NOW' ? 'high' : 'normal',
        targetRoutineId: lead.intention.targetRoutineId || '',
        autoTriage: Boolean(lead.intention.targetRoutineId),
      });
      emitBroadcast({ type: 'proactive_updated' });
    }

    return { evaluation, calibration, auditLog, studyState };
  };

  const pruneProactiveQueues = ({
    studyState = null,
    recentPracticedTopics = null,
    currentStateHash = '',
    resolvedTopics = null,
    nowMs = Date.now(),
  } = {}) => {
    const telemetry = studyState || getStudyTelemetrySnapshot();
    const practiced = recentPracticedTopics || telemetry?.historySignals?.recentPracticedTopics || {};
    const outboxItems = listOutboxItems({ status: 'active', limit: 60 });
    const followups = listFollowups({ status: 'pending', limit: 60 });
    const effectiveHash =
      String(currentStateHash || '').trim() ||
      computeProactiveQueueStateHash({
        studyState: telemetry,
        recentPracticedTopics: practiced,
        resolvedTopics,
      });
    const result = pruneStaleProactiveQueueItems({
      outboxItems,
      followups,
      recentPracticedTopics: practiced,
      currentStateHash: effectiveHash,
      resolvedTopics,
      studyState: telemetry,
      nowMs,
    });
    const nowIso = new Date(nowMs).toISOString();
    for (const entry of result.staleOutboxItems) {
      if (entry.id) dismissOutboxItem(entry.id);
      appendProactiveAudit(
        {
          candidateId: entry.id,
          title: entry.item?.title || 'Outbox Deliverable',
          source: 'replannable_outbox',
          decision: 'ABSTAIN',
          staleReason: entry.staleReason,
          rationale: `Auto-dismissed outbox item (${entry.staleReason}${entry.matchedTopic ? `: ${entry.matchedTopic}` : ''}).`,
          createdAt: nowIso,
          createdAtMs: nowMs,
        },
        nowIso
      );
    }
    for (const entry of result.staleFollowups) {
      if (entry.id) cancelFollowup(entry.id);
      appendProactiveAudit(
        {
          candidateId: entry.id,
          title: entry.item?.reason || 'Scheduled Follow-Up',
          source: 'replannable_followup',
          decision: 'ABSTAIN',
          staleReason: entry.staleReason,
          rationale: `Auto-cancelled follow-up (${entry.staleReason}${entry.matchedTopic ? `: ${entry.matchedTopic}` : ''}).`,
          createdAt: nowIso,
          createdAtMs: nowMs,
        },
        nowIso
      );
    }
    return result;
  };

  const upsertIngestionCursor = ({
    sourceKey,
    provider,
    slotId = '',
    cursorValue = null,
    watchChannelId = null,
    watchResourceId = null,
    watchTokenHash = null,
    watchExpiresAtMs = null,
    lastPolledAtMs = null,
    lastEventAtMs = null,
    lastError = '',
    status = 'active',
  }) => {
    const prev = wsDb.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
    const nowIso = new Date().toISOString();
    wsDb.prepare(
      `INSERT INTO ingestion_cursors (
        source_key, provider, slot_id, cursor_value, watch_channel_id, watch_resource_id,
        watch_token_hash, watch_expires_at_ms, last_polled_at_ms, last_event_at_ms,
        last_error, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_key) DO UPDATE SET
        cursor_value=excluded.cursor_value,
        watch_channel_id=excluded.watch_channel_id,
        watch_resource_id=excluded.watch_resource_id,
        watch_token_hash=excluded.watch_token_hash,
        watch_expires_at_ms=excluded.watch_expires_at_ms,
        last_polled_at_ms=excluded.last_polled_at_ms,
        last_event_at_ms=excluded.last_event_at_ms,
        last_error=excluded.last_error,
        status=excluded.status,
        updated_at=excluded.updated_at`
    ).run(
      sourceKey,
      provider,
      slotId,
      cursorValue !== null ? String(cursorValue) : String(prev?.cursor_value || ''),
      watchChannelId !== null ? String(watchChannelId) : String(prev?.watch_channel_id || ''),
      watchResourceId !== null ? String(watchResourceId) : String(prev?.watch_resource_id || ''),
      watchTokenHash !== null ? String(watchTokenHash) : String(prev?.watch_token_hash || ''),
      watchExpiresAtMs !== null ? Number(watchExpiresAtMs) : Number(prev?.watch_expires_at_ms || 0),
      lastPolledAtMs !== null ? Number(lastPolledAtMs) : Number(prev?.last_polled_at_ms || 0),
      lastEventAtMs !== null ? Number(lastEventAtMs) : Number(prev?.last_event_at_ms || 0),
      String(lastError || '').slice(0, 220),
      String(status || 'active').slice(0, 32),
      nowIso
    );
  };

  const pollGmailSlotAsync = async (slotId, token, pack, { force = false } = {}) => {
    const nowMs = Date.now();
    const sourceKey = `gmail:${slotId}`;
    const existing = wsDb.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
    const intervalMs = Math.max(5_000, Number(ingestPollIntervalMs) || DEFAULT_INGEST_POLL_INTERVAL_MS);
    if (!force && existing?.last_polled_at_ms && nowMs - Number(existing.last_polled_at_ms) < intervalMs) {
      return { ok: true, slotId, provider: 'gmail', skipped: 'throttle', ingestedCount: 0 };
    }

    let cursor = String(existing?.cursor_value || '').trim();
    let ingestedCount = 0;

    try {
      if (!cursor) {
        const prof = await googleFetchJsonOrText({
          ...buildGmailProfileRequest(),
          token,
          fetchFn: fetchImpl,
        });
        cursor = String(prof?.historyId || '').trim();
        upsertIngestionCursor({
          sourceKey,
          provider: 'gmail',
          slotId,
          cursorValue: cursor,
          lastPolledAtMs: nowMs,
          status: 'active',
        });
      } else {
        let historyJson;
        try {
          historyJson = await googleFetchJsonOrText({
            ...buildGmailHistoryListRequest({ startHistoryId: cursor }),
            token,
            fetchFn: fetchImpl,
          });
        } catch (err) {
          if (err?.httpStatus === 404 || err?.httpStatus === 410) {
            const prof = await googleFetchJsonOrText({
              ...buildGmailProfileRequest(),
              token,
              fetchFn: fetchImpl,
            });
            cursor = String(prof?.historyId || '').trim();
            upsertIngestionCursor({
              sourceKey,
              provider: 'gmail',
              slotId,
              cursorValue: cursor,
              lastPolledAtMs: nowMs,
              status: 'reseeded',
            });
            return { ok: true, slotId, provider: 'gmail', reseeded: true, ingestedCount: 0 };
          }
          throw err;
        }

        const extracted = extractGmailAddedMessageIds(historyJson);
        const nextHistoryId = extracted.historyId || cursor;
        for (const msgId of extracted.messageIds.slice(0, 10)) {
          try {
            const rawMsg = await googleFetchJsonOrText({
              ...buildGmailMessageRequest(msgId),
              token,
              fetchFn: fetchImpl,
            });
            const labels = Array.isArray(rawMsg?.labelIds) ? rawMsg.labelIds : [];
            if (labels.includes('SENT') && !labels.includes('INBOX')) continue;
            const normMsg = normalizeGmailMessageSummary(rawMsg, slotId, {
              slotDefs: pack.workspaceSlots,
              alertKeywords: Array.isArray(pack.gmailAlertKeywords) ? pack.gmailAlertKeywords : null,
            });
            const evt = evaluateGmailAlertEvent(normMsg, { slot: slotId, pack });
            const ing = await ingestCanonicalEventAsync(evt);
            if (!ing.duplicate) ingestedCount += 1;
          } catch {}
        }
        upsertIngestionCursor({
          sourceKey,
          provider: 'gmail',
          slotId,
          cursorValue: nextHistoryId,
          lastPolledAtMs: nowMs,
          lastEventAtMs: ingestedCount > 0 ? nowMs : null,
          status: 'active',
        });
      }

      if (
        gmailPubSubTopic &&
        (!existing?.watch_expires_at_ms || nowMs > Number(existing.watch_expires_at_ms) - WATCH_RENEWAL_BUFFER_MS)
      ) {
        try {
          const watchRes = await googleFetchJsonOrText({
            ...buildGmailWatchRequest({ topicName: gmailPubSubTopic }),
            token,
            fetchFn: fetchImpl,
          });
          upsertIngestionCursor({
            sourceKey,
            provider: 'gmail',
            slotId,
            watchChannelId: 'pubsub',
            watchExpiresAtMs: Number(watchRes?.expiration) || nowMs + 6 * 86_400_000,
          });
        } catch {}
      }

      return { ok: true, slotId, provider: 'gmail', ingestedCount };
    } catch (err) {
      if (isWorkspaceAuthFailure(err)) {
        await markVaultedSlotExpiredAsync({ packId: pack.id, slot: slotId, reason: err.message, nowMs });
      }
      upsertIngestionCursor({
        sourceKey,
        provider: 'gmail',
        slotId,
        lastPolledAtMs: nowMs,
        lastError: err?.message || 'Gmail ingestion poll failed',
        status: isWorkspaceAuthFailure(err) ? 'auth_expired' : 'error',
      });
      return { ok: false, slotId, provider: 'gmail', error: err?.message || 'Gmail poll failed', ingestedCount: 0 };
    }
  };

  const pollCalendarSlotAsync = async (slotId, token, pack, { force = false } = {}) => {
    const nowMs = Date.now();
    const sourceKey = `calendar:${slotId}`;
    const existing = wsDb.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
    const intervalMs = Math.max(5_000, Number(ingestPollIntervalMs) || DEFAULT_INGEST_POLL_INTERVAL_MS);
    if (!force && existing?.last_polled_at_ms && nowMs - Number(existing.last_polled_at_ms) < intervalMs) {
      return { ok: true, slotId, provider: 'calendar', skipped: 'throttle', ingestedCount: 0 };
    }

    let syncToken = String(existing?.cursor_value || '').trim();
    let ingestedCount = 0;

    try {
      const isBootstrap = !syncToken;
      let pageToken = '';
      let nextSyncToken = syncToken;
      const collectedEvents = [];

      for (let page = 0; page < 3; page += 1) {
        let calJson;
        try {
          calJson = await googleFetchJsonOrText({
            ...buildCalendarSyncRequest({ syncToken: isBootstrap ? '' : syncToken, pageToken }),
            token,
            fetchFn: fetchImpl,
          });
        } catch (err) {
          if (!isBootstrap && (err?.httpStatus === 410 || err?.httpStatus === 404)) {
            syncToken = '';
            const freshJson = await googleFetchJsonOrText({
              ...buildCalendarSyncRequest({ syncToken: '' }),
              token,
              fetchFn: fetchImpl,
            });
            const reseed = normalizeCalendarSyncDelta(freshJson, {
              slot: slotId,
              slotDefs: pack.workspaceSlots,
              nowMs,
              emitEvents: false,
            });
            upsertIngestionCursor({
              sourceKey,
              provider: 'calendar',
              slotId,
              cursorValue: reseed.nextSyncToken,
              lastPolledAtMs: nowMs,
              status: 'reseeded',
            });
            return { ok: true, slotId, provider: 'calendar', reseeded: true, ingestedCount: 0 };
          }
          throw err;
        }

        const delta = normalizeCalendarSyncDelta(calJson, {
          slot: slotId,
          slotDefs: pack.workspaceSlots,
          nowMs,
          emitEvents: !isBootstrap,
        });
        collectedEvents.push(...delta.events);
        if (delta.nextSyncToken) nextSyncToken = delta.nextSyncToken;
        pageToken = delta.nextPageToken;
        if (!pageToken) break;
      }

      for (const evt of collectedEvents.slice(0, 12)) {
        const ing = await ingestCanonicalEventAsync(evt);
        if (!ing.duplicate) ingestedCount += 1;
      }

      upsertIngestionCursor({
        sourceKey,
        provider: 'calendar',
        slotId,
        cursorValue: nextSyncToken,
        lastPolledAtMs: nowMs,
        lastEventAtMs: ingestedCount > 0 ? nowMs : null,
        status: 'active',
      });

      const cleanBase = String(watchPublicBaseUrl || '').trim().replace(/\/+$/, '');
      if (
        /^https:\/\//i.test(cleanBase) &&
        (!existing?.watch_expires_at_ms || nowMs > Number(existing.watch_expires_at_ms) - WATCH_RENEWAL_BUFFER_MS)
      ) {
        try {
          const channelId = `cal-${slotId}-${randomTokenBase64Url(8)}`;
          const channelToken = randomTokenBase64Url(20);
          const watchRes = await googleFetchJsonOrText({
            ...buildCalendarWatchRequest({
              channelId,
              address: `${cleanBase}/api/edge/ingest/push/calendar`,
              token: channelToken,
              ttlSec: DEFAULT_CALENDAR_WATCH_TTL_SEC,
            }),
            token,
            fetchFn: fetchImpl,
          });
          upsertIngestionCursor({
            sourceKey,
            provider: 'calendar',
            slotId,
            watchChannelId: String(watchRes?.id || channelId),
            watchResourceId: String(watchRes?.resourceId || ''),
            watchTokenHash: sha256Hex(channelToken),
            watchExpiresAtMs: Number(watchRes?.expiration) || nowMs + DEFAULT_CALENDAR_WATCH_TTL_SEC * 1000,
          });
        } catch {}
      }

      return { ok: true, slotId, provider: 'calendar', ingestedCount };
    } catch (err) {
      if (isWorkspaceAuthFailure(err)) {
        await markVaultedSlotExpiredAsync({ packId: pack.id, slot: slotId, reason: err.message, nowMs });
      }
      upsertIngestionCursor({
        sourceKey,
        provider: 'calendar',
        slotId,
        lastPolledAtMs: nowMs,
        lastError: err?.message || 'Calendar ingestion poll failed',
        status: isWorkspaceAuthFailure(err) ? 'auth_expired' : 'error',
      });
      return { ok: false, slotId, provider: 'calendar', error: err?.message || 'Calendar poll failed', ingestedCount: 0 };
    }
  };

  const runEventIngestionPassAsync = async ({ force = false, targetSlot = '', providers = null, evaluateCues = false } = {}) => {
    if (eventIngestionInFlight && !force) return eventIngestionInFlight;
    const job = (async () => {
      const nowMs = Date.now();
      const pack = getActiveDomainPack();
      const tokensMap = await resolveVaultedTokensAsync({
        packId: pack.id,
        slotDefs: pack.workspaceSlots,
        nowMs,
      });
      const providerSet = Array.isArray(providers) && providers.length ? new Set(providers) : null;
      const syncResults = [];
      let ingestedCount = 0;

      for (const [slotId, token] of Object.entries(tokensMap)) {
        if (targetSlot && slotId !== targetSlot) continue;
        if (!providerSet || providerSet.has('gmail')) {
          const gRes = await pollGmailSlotAsync(slotId, token, pack, { force });
          syncResults.push(gRes);
          ingestedCount += Number(gRes.ingestedCount || 0);
        }
        if (!providerSet || providerSet.has('calendar')) {
          const cRes = await pollCalendarSlotAsync(slotId, token, pack, { force });
          syncResults.push(cRes);
          ingestedCount += Number(cRes.ingestedCount || 0);
        }
      }

      let evaluation = null;
      if (evaluateCues || nowMs - lastPeriodicCueEvalMs >= 5 * 60_000) {
        lastPeriodicCueEvalMs = nowMs;
        const evOut = await evaluateServerProactiveCuesAsync({ recordDecision: true }).catch(() => null);
        evaluation = evOut?.evaluation || null;
      }

      if (ingestedCount > 0) {
        emitBroadcast({ type: 'ingestion_updated', ingestedCount });
      }
      return { ok: true, syncResults, ingestedCount, evaluation };
    })().finally(() => {
      eventIngestionInFlight = null;
    });
    if (!force) eventIngestionInFlight = job;
    return job;
  };

  let idlePrewarmInFlight = null;
  const runIdlePrewarmPassAsync = async ({
    force = false,
    reason = 'scheduler',
    nowMs = Date.now(),
    policy = null,
  } = {}) => {
    if (idlePrewarmInFlight && !force) return idlePrewarmInFlight;
    const job = (async () => {
      const quotaSummary = edgeCore.getQuotaSummary(nowMs);
      const quotaToday = typeof getQuotaToday === 'function' ? getQuotaToday() : null;
      const calibration = getProactiveCalibration();
      const focusState = calibration.dndEnabled ? 'dnd' : 'idle';
      const lastUserActivityMs = edgeCore.getLastUserActivityMs();
      const budget = computeIdlePrewarmBudget({
        quotaSummary,
        quotaToday,
        lastUserActivityMs,
        focusState,
        nowMs,
        force,
        policy,
      });

      const curState = edgeCore.getPrewarmState(nowMs);
      if (!budget.allowed) {
        const statsPatch = {
          lastRunAtMs: nowMs,
          lastDecision: 'skipped',
          lastReason: budget.reason,
          budgetTier: budget.tier,
          budgetSkipped: Number(curState.stats.budgetSkipped || 0) + 1,
        };
        const saved = edgeCore.savePrewarmState({ statsPatch }, nowMs);
        return {
          ok: true,
          skipped: budget.reason,
          budget,
          acquired: [],
          stats: saved.stats,
        };
      }

      const activePack = edgeCore.getActiveDomainPack();
      const vaultedTokens = await edgeCore
        .resolveVaultedTokensAsync({
          packId: activePack.id,
          slotDefs: activePack.workspaceSlots,
          nowMs,
        })
        .catch(() => ({}));
      const hasVaultTokens = Object.keys(vaultedTokens || {}).length > 0;

      let weakRadar = { topTopics: [], mistakes: [] };
      if (typeof getWeakRadar === 'function') {
        try {
          weakRadar = (await getWeakRadar()) || { topTopics: [], mistakes: [] };
        } catch {}
      }

      let scheduleDigest = null;
      try {
        const dRow = wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
        if (dRow?.content) scheduleDigest = JSON.parse(dRow.content);
      } catch {}

      const routines = edgeCore.listRoutines();
      const followups = edgeCore.listFollowups({ status: 'pending', limit: 25 });
      const reminders = edgeCore.listReminders(25).filter(r => r.status === 'pending');
      const telemetry = getStudyTelemetrySnapshot();
      const intentions = getProspectiveIntentions();
      const recentIngestedEvents = listRecentIngestedEvents({ limit: 15, maxAgeMs: 24 * 3_600_000 });

      const candidates = extractPrewarmCandidates({
        scheduleDigest,
        routines,
        followups,
        reminders,
        telemetry,
        weakRadar,
        intentions,
        recentIngestedEvents,
        hasVaultTokens,
        nowMs,
        policy,
      });

      const briefRec = edgeCore.getPrewarmBriefRecord();
      const plan = planIdlePrewarmBatch({
        candidates,
        budget,
        existingEvidenceByKey: curState.entriesByKey,
        briefCache: briefRec,
        nowMs,
        policy,
      });

      const acquired = [];
      const newEntries = [];

      for (const item of plan.selected) {
        if (item.action === 'morning_brief') {
          try {
            if (hasVaultTokens && budget.allowRemoteFetch) {
              const refRes = await refreshScheduleDigestFromVaultAsync({ force: true, packId: activePack.id });
              if (refRes?.brief) {
                acquired.push({
                  candidateKey: item.candidateKey,
                  kind: item.kind,
                  action: item.action,
                  remoteFetched: true,
                  netValue: item.netValue,
                });
              }
            } else {
              const localBrief = await executeMorningBriefSync({
                tokensMap: {},
                focusSlot: 'all',
                weakTopics: weakRadar?.topTopics || weakRadar?.recurringWeakTopics || [],
                recentMistakes: weakRadar?.mistakes || weakRadar?.recentMistakes || [],
                slotDefs: activePack.workspaceSlots,
                pack: activePack,
                fetchFn: fetchImpl,
              });
              edgeCore.savePrewarmedMorningBrief({
                brief: localBrief,
                focusSlot: 'all',
                packId: activePack.id,
                warmedAtMs: nowMs,
                source: 'idle_prewarm_local',
              });
              acquired.push({
                candidateKey: item.candidateKey,
                kind: item.kind,
                action: item.action,
                remoteFetched: false,
                netValue: item.netValue,
              });
            }
          } catch {}
          continue;
        }

        // action === 'topic_evidence': verify supporting evidence locally without LLM cost
        const snippets = [];
        const sources = [];
        try {
          const kgCtx = kgStore.queryRelevantGraphContext({
            query: item.queryText || item.title,
            topicScope: item.topicKey || '',
            limitEntities: 5,
            limitEpisodes: 3,
          });
          if (kgCtx?.contextText) {
            snippets.push(String(kgCtx.contextText).replace(/\s+/g, ' ').trim().slice(0, 320));
            sources.push('knowledge_graph');
          }
        } catch {}

        try {
          const kbOut =
            typeof searchKb === 'function'
              ? await searchKb({ query: item.queryText || item.topicKey || item.title, subject: item.topicKey || '', topK: 3 })
              : await executeServerKbTool(
                  'search_kb_hybrid',
                  { query: item.queryText || item.topicKey || item.title, topK: 3 },
                  { rootDir: realRoot, citedSources: [] }
                );
          const kbHits = kbOut?.toolResult?.results || kbOut?.toolResult?.hits || kbOut?.results || [];
          if (Array.isArray(kbHits) && kbHits.length > 0) {
            for (const h of kbHits.slice(0, 2)) {
              const title = String(h?.title || h?.relPath || h?.id || 'KB Note').trim();
              const text = String(h?.snippet || h?.excerpt || h?.text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
              if (text || title) snippets.push(`${title}${text ? `: ${text}` : ''}`);
              if (h?.relPath || title) sources.push(String(h?.relPath || title));
            }
          }
        } catch {}

        try {
          const sc = studyChats.getCandidateChunksForSearch({
            query: item.queryText || item.topicKey || item.title,
            ftsLimit: 2,
            fallbackLimit: 0,
          });
          const scChunks = Array.isArray(sc?.chunks) ? sc.chunks.slice(0, 2) : [];
          for (const ch of scChunks) {
            const snippet = String(ch?.text || ch?.content || '').replace(/\s+/g, ' ').trim().slice(0, 200);
            if (snippet) {
              snippets.push(`Prior session: ${snippet}`);
              sources.push(`study_chat:${ch?.threadId || ch?.id || 'chunk'}`);
            }
          }
        } catch {}

        if (snippets.length > 0 || item.topicKey || item.title) {
          const summary = snippets.length > 0
            ? `${item.title} (${snippets.length} verified signals)`
            : `${item.title} (queued candidate ready)`;
          const entry = {
            candidateKey: item.candidateKey,
            kind: item.kind,
            title: item.title,
            topicKey: item.topicKey,
            queryText: item.queryText,
            summary,
            snippets: snippets.slice(0, 4),
            sources: Array.from(new Set(sources)).slice(0, 5),
            verified: true,
            verifiedAtMs: nowMs,
            warmedAtMs: nowMs,
            valueScore: item.valueScore,
            netValue: item.netValue,
            digest: sha256Hex(`${item.candidateKey}|${summary}|${snippets.join('|')}`).slice(0, 24),
          };
          newEntries.push(entry);
          acquired.push({
            candidateKey: item.candidateKey,
            kind: item.kind,
            action: item.action,
            netValue: item.netValue,
            snippetCount: entry.snippets.length,
          });
        }
      }

      const mergedEntries = mergePrewarmCacheEntries(curState.entries, newEntries, nowMs);
      const statsPatch = {
        lastRunAtMs: nowMs,
        lastDecision: acquired.length > 0 ? 'acquired' : plan.reason,
        lastReason: String(reason || plan.reason).slice(0, 48),
        budgetTier: budget.tier,
        warmedCount: Number(curState.stats.warmedCount || 0) + acquired.length,
        lastAcquiredKeys: acquired.map(a => a.candidateKey),
      };
      const saved = edgeCore.savePrewarmState({ entries: mergedEntries, statsPatch }, nowMs);
      if (acquired.length > 0) {
        emitBroadcast({
          type: 'proactive_prewarm_updated',
          workspaceId: cleanWs,
          acquiredCount: acquired.length,
          reason,
        });
      }
      return {
        ok: true,
        budget,
        candidateCount: candidates.length,
        selectedCount: plan.selected.length,
        skippedFreshCount: plan.skippedFresh.length,
        skippedOverBudgetCount: plan.skippedOverBudget.length,
        acquired,
        stats: saved.stats,
      };
    })().finally(() => {
      idlePrewarmInFlight = null;
    });
    if (!force) idlePrewarmInFlight = job;
    return job;
  };

  const getPrewarmStatus = (nowMs = Date.now()) => {
    const st = edgeCore.getPrewarmState(nowMs);
    const briefRec = edgeCore.getPrewarmBriefRecord();
    const quota = edgeCore.getQuotaSummary(nowMs);
    const budget = computeIdlePrewarmBudget({
      quotaSummary: quota,
      quotaToday: typeof getQuotaToday === 'function' ? getQuotaToday() : null,
      lastUserActivityMs: edgeCore.getLastUserActivityMs(),
      focusState: getProactiveCalibration().dndEnabled ? 'dnd' : 'idle',
      nowMs,
    });
    return {
      budget,
      stats: st.stats,
      cachedEvidenceCount: st.entries.length,
      cachedKeys: st.entries.map(e => e.candidateKey),
      briefCached: Boolean(briefRec?.brief && Number(briefRec?.warmedAtMs)),
      briefWarmedAtMs: Number(briefRec?.warmedAtMs || 0),
      briefAgeMs: briefRec?.warmedAtMs ? Math.max(0, nowMs - Number(briefRec.warmedAtMs)) : null,
    };
  };

  const getFullState = () => {
    const threadRows = wsDb
      .prepare('SELECT id, pinned, data_json FROM threads ORDER BY pinned DESC, sort_order ASC, updated_at DESC')
      .all();
    const threads = [];
    for (const row of threadRows) {
      try {
        const parsed = JSON.parse(row.data_json);
        parsed.pinned = Boolean(row.pinned);
        threads.push(parsed);
      } catch {}
    }

    const notifications = wsDb
      .prepare('SELECT id, kind, thread_id, title, body, created_at, read FROM notifications ORDER BY created_at DESC LIMIT 30')
      .all()
      .map(r => ({
        id: r.id,
        kind: r.kind,
        threadId: r.thread_id,
        title: r.title,
        body: r.body,
        createdAt: r.created_at,
        read: Boolean(r.read),
      }));

    const reminders = wsDb
      .prepare("SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders WHERE status = 'pending' ORDER BY fire_at_ms ASC LIMIT 30")
      .all()
      .map(r => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms),
        status: r.status,
        createdAt: r.created_at,
      }));

    let pinnedIds = [];
    let roleRouting = null;
    let customNotes = [];
    try { pinnedIds = JSON.parse(getMeta('pinnedIds', '[]')); } catch {}
    try { const rr = getMeta('roleRouting', ''); roleRouting = rr ? JSON.parse(rr) : null; } catch {}
    try { customNotes = JSON.parse(getMeta('customNotes', '[]')); } catch {}
    const memoryEntries = getMemoryEntries();

    return {
      ok: true,
      workspaceId: cleanWs,
      runtime: 'express',
      revision: getRevision(),
      updatedAt: getMeta('updatedAt', ''),
      instructions: getMeta('instructions', ''),
      projectMemory: getMeta('projectMemory', ''),
      memoryEntries,
      pinnedIds: Array.isArray(pinnedIds) ? pinnedIds : [],
      roleRouting,
      btwEphemeral: getMeta('btwEphemeral', '0') === '1',
      activeThreadId: getMeta('activeThreadId', 'thread-coordinator'),
      customNotes: Array.isArray(customNotes) ? customNotes : [],
      threads,
      notifications,
      reminders,
      routines: listRoutines(),
      outbox: listOutboxItems({ status: 'active', limit: 30 }),
      followups: listFollowups({ status: 'pending', limit: 30 }),
      companionNode: getLocalNodeStatus(),
      quota: getQuotaSummary(),
      proactivity: {
        calibration: getProactiveCalibration(),
        intentions: getProspectiveIntentions(),
        auditLog: getProactiveAuditLog(),
        telemetrySyncedAtMs: getStudyTelemetrySnapshot().syncedAtMs,
        recentIngestedCount: listRecentIngestedEvents({ limit: 25 }).length,
        knowledgeGraphStats: kgStore.listGraphSnapshot({ limit: 1 }).stats,
      },
      ingestion: {
        cursors: listIngestionCursors(),
        webhookSources: listWebhookSources(),
        recentEvents: listRecentIngestedEvents({ limit: 15 }),
      },
      standingRules: getStandingRulesSnapshot(),
      domainPacks: getDomainPacksState(),
      workspaceVault: getWorkspaceVaultStatusesSync(),
      vaultConnected: false,
      studyChatStats: studyChats.getStats(),
      cavMerkle: (() => {
        try {
          return cavIndex.getMerkleState();
        } catch {
          return null;
        }
      })(),
    };
  };

  const buildLocalGeminiUrl = (model, action, apiKey, { useVertex = false } = {}) => {
    const encodedKey = encodeURIComponent(String(apiKey || '').trim());
    if (useVertex || isVertexExpressKey(apiKey)) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:${action}?key=${encodedKey}`;
    }
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}?key=${encodedKey}`;
  };

  const getEffectiveWorkspaceGeminiKeys = async () => {
    const byokKey = await authService.getWorkspaceByokKey(cleanWs).catch(() => '');
    const pool = collectGeminiApiKeys(process.env);
    return Array.from(new Set([...(byokKey ? [byokKey] : []), ...pool]));
  };

  const invokeEdgeGeminiEmbed = async (text, { isQuery = false, title = 'none', signal = null } = {}) => {
    const keys = await getEffectiveWorkspaceGeminiKeys();
    const bodyText = String(text || '').trim();
    if (!keys.length || !bodyText) return null;
    const promptText = isQuery
      ? `task: search result | query: ${bodyText}`
      : `task: search result | title: ${String(title || 'none').slice(0, 120)} | text: ${bodyText.slice(0, 5600)}`;
    for (const apiKey of keys.slice(0, 3)) {
      const attempt = async useVertex => {
        const resp = await fetchImpl(buildLocalGeminiUrl('gemini-embedding-2', 'embedContent', apiKey, { useVertex }), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            content: { parts: [{ text: promptText }] },
            outputDimensionality: 256,
          }),
        });
        if (!resp?.ok) {
          const err = new Error(`Embed HTTP ${resp?.status || 500}`);
          err.status = resp?.status;
          throw err;
        }
        const data = await resp.json().catch(() => null);
        return Array.isArray(data?.embedding?.values) ? data.embedding.values : [];
      };
      try {
        let vec = [];
        try {
          vec = await attempt(false);
        } catch (err) {
          if (signal?.aborted) throw err;
          if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(err?.status))) {
            vec = await attempt(true);
          } else {
            throw err;
          }
        }
        if (vec.length === 256) return vec;
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err;
      }
    }
    return null;
  };

  const callEdgeGeminiJson = async ({ prompt, responseSchema, model = FINAL_FILTER_MODEL, thinkingLevel = FINAL_FILTER_LEVEL, signal = null }) => {
    const keys = await getEffectiveWorkspaceGeminiKeys();
    if (!keys.length) return null;
    for (const apiKey of keys.slice(0, 3)) {
      const effLevel = resolveThinkingLevelForModel(thinkingLevel, model);
      const genConfig = {
        thinkingConfig: { thinkingLevel: effLevel },
        responseMimeType: 'application/json',
      };
      if (responseSchema) genConfig.responseSchema = responseSchema;
      const bodyObj = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: genConfig,
      };
      const attempt = useVertex =>
        fetchImpl(buildLocalGeminiUrl(model, 'generateContent', apiKey, { useVertex }), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify(bodyObj),
        });
      try {
        let resp = await attempt(false);
        if (!resp?.ok && isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(resp?.status))) {
          resp = await attempt(true);
        }
        if (!resp?.ok) continue;
        const data = await resp.json().catch(() => null);
        const rawText = (data?.candidates?.[0]?.content?.parts || [])
          .filter(p => !p?.thought && typeof p?.text === 'string')
          .map(p => p.text)
          .join('')
          .trim();
        if (!rawText) continue;
        return { parsed: JSON.parse(rawText), model, thinkingLevel: effLevel };
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err;
      }
    }
    return null;
  };

  const embedPendingStudyChatChunks = async ({ limit = 12, signal = null } = {}) => {
    const keys = await getEffectiveWorkspaceGeminiKeys();
    const statsBefore = studyChats.getStats();
    if (!keys.length) {
      return { ok: true, embedded: 0, remaining: Math.max(0, statsBefore.totalChunks - statsBefore.embeddedChunks), skipped: 'no_gemini_key', stats: statsBefore };
    }
    const pending = studyChats.getUnembeddedChunks(limit);
    let embedded = 0;
    for (const ch of pending) {
      if (signal?.aborted) break;
      const docText = `${ch.subject ? `[${ch.subject}${ch.folder ? ` / ${ch.folder}` : ''}] ` : ''}${ch.title}\n${ch.body_text}`;
      const vec = await invokeEdgeGeminiEmbed(docText, { isQuery: false, title: ch.title, signal }).catch(() => null);
      if (vec && vec.length === 256) {
        studyChats.saveChunkVector(ch.chunk_id, vec);
        embedded += 1;
      }
    }
    const statsAfter = studyChats.getStats();
    return {
      ok: true,
      embedded,
      remaining: Math.max(0, statsAfter.totalChunks - statsAfter.embeddedChunks),
      stats: statsAfter,
    };
  };

  const searchStudyChatsWithPipeline = async ({
    query = '',
    subject = '',
    folder = '',
    archivedFilter = 'all',
    pinnedOnly = false,
    topK = 16,
    rerank = false,
    snapshotVersion = null,
    signal = null,
  } = {}) => {
    const cleanQuery = String(query || '').trim();
    const mvccSnap = studyChats.beginSearchSnapshot(snapshotVersion);
    try {
      const { chunks, chunkVecsMap } = studyChats.getCandidateChunksForSearch({
        query: cleanQuery,
        subject,
        folder,
        archivedFilter,
        pinnedOnly,
        ftsLimit: 1000,
        fallbackLimit: 1000,
        snapshot: mvccSnap,
      });
      const keys = await getEffectiveWorkspaceGeminiKeys();
      let queryVecs = null;
      if (cleanQuery.length >= 3 && chunkVecsMap.size > 0 && keys.length > 0) {
        const clauses = decomposeQueryClauses(cleanQuery).slice(0, 6);
        const qRes = await Promise.all(clauses.map(c => invokeEdgeGeminiEmbed(c, { isQuery: true, signal }).catch(() => null)));
        const valid = qRes.filter(v => Array.isArray(v) && v.length === 256);
        if (valid.length) queryVecs = valid;
      }
      const filterCandidates = rerank && keys.length > 0
        ? async ({ dual, signal: sig }) => {
            const [fwdRes, revRes] = await Promise.allSettled([
              callEdgeGeminiJson({ prompt: dual.forward.prompt, responseSchema: dual.forward.responseSchema, signal: sig }),
              callEdgeGeminiJson({ prompt: dual.reverse.prompt, responseSchema: dual.reverse.responseSchema, signal: sig }),
            ]);
            const forward = fwdRes.status === 'fulfilled' ? fwdRes.value?.parsed : null;
            const reverse = revRes.status === 'fulfilled' ? revRes.value?.parsed : null;
            if (!forward && !reverse) return null;
            const used = fwdRes.status === 'fulfilled' && fwdRes.value ? fwdRes.value : revRes.value;
            return {
              forward,
              reverse,
              model: used?.model || FINAL_FILTER_MODEL,
              thinkingLevel: used?.thinkingLevel || FINAL_FILTER_LEVEL,
            };
          }
        : null;

      const result = await searchStudyChatsHybrid({
        query: cleanQuery,
        chunks,
        chunkVecsMap,
        queryVecs,
        subject,
        folder,
        archivedFilter,
        pinnedOnly,
        topK,
        filterCandidates,
        filterEnabled: Boolean(rerank),
        signal,
      });
      return {
        ...result,
        mvcc: {
          snapshotEpoch: mvccSnap.version,
          ...studyChats.getMvccStats(),
        },
        stats: studyChats.getStats(),
      };
    } finally {
      mvccSnap.release();
    }
  };

    return {
      workspaceId: cleanWs,
      wsDb,
      rawWsDb,
      edgeCore,
      studyChats,
      ...edgeCore,
      collectLiveCavInputs,
      collectLiveThreadsForCav,
      collectLiveEpisodesForCav,
      flushPgSync,
      ensureHydrated,
      hasDirtyTables: () => dirtyTables.size > 0,
      markRemoteStale: (remoteRevision = 0) => {
        if (!remoteRevision || remoteRevision > localPgRevision) {
          remoteStale = true;
        }
      },
      getProactiveCalibration,
      saveProactiveCalibration,
      getProspectiveIntentions,
      saveProspectiveIntentions,
      getProactiveAuditLog,
      appendProactiveAudit,
      getStudyTelemetrySnapshot,
      getDomainTelemetrySnapshot: getStudyTelemetrySnapshot,
      saveStudyTelemetrySnapshot,
      saveDomainTelemetrySnapshot: saveStudyTelemetrySnapshot,
      listRecentIngestedEvents,
      getWakeGateStats,
      listWebhookSources,
      listIngestionCursors,
      buildServerStudyStateAsync,
      buildServerDomainStateAsync: buildServerStudyStateAsync,
      triggerRoutineById,
      triggerRegressionRecurrence: async (input = {}) => {
        const nowMs = Number(input.nowMs) || Date.now();
        const event = parseCodeRoutineWebhookEvent({
          rawEventType: 'regression_recurrence',
          body: {
            ...input,
            eventType: 'regression_recurrence',
            signature: input.signature || input.errorSignature || '',
          },
          nowMs,
        });
        if (!event.errorSignature) {
          return { ok: false, triggered: [], reason: 'empty_signature' };
        }
        const metaKey = 'code_regression_history';
        let history = [];
        try {
          const row = wsDb.prepare('SELECT value FROM workspace_meta WHERE key = ?').get(metaKey);
          if (row?.value) {
            const parsed = JSON.parse(row.value);
            if (Array.isArray(parsed)) history = parsed;
          }
        } catch {}
        history.push({ signature: event.errorSignature, tsMs: nowMs, triggered: false });
        const cutoff = nowMs - 30 * 24 * 60 * 60_000;
        history = history.filter(h => h && Number(h.tsMs || 0) >= cutoff).slice(-200);

        const routines = listRoutines().filter(r => r.enabled && isCodePackRoutine(r));
        const triggered = [];
        const skipped = [];
        let anyTriggered = false;
        for (const r of routines) {
          if (r.eventSource?.provider !== 'regression') continue;
          const minRecurrences = Math.max(1, Number(input.minRecurrences ?? r.eventSource?.minRecurrences) || 2);
          const cooldownMs = Math.max(0, Number(input.cooldownMs ?? ((r.eventSource?.cooldownMinutes ?? 120) * 60_000)));
          const windowMs = Math.max(60_000, Number(input.windowMs) || 24 * 60 * 60_000);
          const gate = shouldTriggerRegressionRecurrence(history, event.errorSignature, {
            minRecurrences,
            windowMs,
            cooldownMs,
            nowMs,
          });
          const evWithCount = { ...event, recurrenceCount: Math.max(event.recurrenceCount, gate.count) };
          if (!gate.shouldTrigger || !matchesCodeRoutineTrigger(r, evWithCount)) {
            skipped.push({ routineId: r.id, reason: gate.shouldTrigger ? 'filter_mismatch' : gate.reason, count: gate.count });
            continue;
          }
          const runOut = await triggerRoutineById(r.id, 'regression_recurrence', { codeEvent: evWithCount });
          anyTriggered = true;
          triggered.push({ routineId: r.id, count: gate.count, run: runOut });
        }
        if (anyTriggered && history.length > 0) {
          history[history.length - 1].triggered = true;
        }
        wsDb.prepare(
          'INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at'
        ).run(metaKey, JSON.stringify(history), new Date(nowMs).toISOString());
        return { ok: true, signature: event.errorSignature, triggered, skipped };
      },
      ingestCanonicalEventAsync,
      evaluateServerProactiveCuesAsync,
      pruneProactiveQueues,
      upsertIngestionCursor,
      pollGmailSlotAsync,
      pollCalendarSlotAsync,
      runEventIngestionPassAsync,
      runIdlePrewarmPassAsync,
      getPrewarmStatus,
      getFullState,
      embedPendingStudyChatChunks,
      searchStudyChatsWithPipeline,
      getScheduleDigest: () => {
        const row = wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
        try { return row ? JSON.parse(row.content) : null; } catch { return null; }
      },
      seedCoreDocsToFeavl: () => {
        const coreDir = path.join(realRoot, 'core');
        if (!fs.existsSync(coreDir)) {
          return { ok: true, seeded: [], stats: docHistory.getStats() };
        }
        const candidatePaths = [];
        const walkCore = (dirAbs, relPrefix) => {
          for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
            if (entry.name.startsWith('.')) continue;
            const childAbs = path.join(dirAbs, entry.name);
            const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
              if (childRel === 'core/topic-mastery' || relPrefix === 'core/topic-mastery') {
                walkCore(childAbs, childRel);
              }
            } else if (entry.isFile() && /\.(md|json)$/i.test(entry.name)) {
              candidatePaths.push({ abs: childAbs, keyPath: childRel });
            }
          }
        };
        walkCore(coreDir, 'core');
        const seeded = [];
        for (const item of candidatePaths) {
          try {
            const content = fs.readFileSync(item.abs, 'utf8');
            const committed = docHistory.commitDoc({
              keyPath: item.keyPath,
              content,
              source: 'core_md_seed',
              reason: 'Sync core KB file to FeAVL history',
              updateWorkspaceDocs: false,
            });
            seeded.push({
              keyPath: item.keyPath,
              version: committed.version,
              deduplicated: Boolean(committed.deduplicated),
              hash61: committed.hash61,
            });
          } catch {}
        }
        return { ok: true, seeded, stats: docHistory.getStats() };
      },
    };
  };

  const getWorkspaceContext = (workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) => {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    if (contextsByWorkspace.has(cleanWs)) return contextsByWorkspace.get(cleanWs);
    const ctx = createWorkspaceContext(cleanWs);
    contextsByWorkspace.set(cleanWs, ctx);
    return ctx;
  };

  const getWorkspaceContextAsync = async (workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) => {
    const ctx = getWorkspaceContext(workspaceId);
    if (isPg) {
      await ctx.ensureHydrated().catch(() => {});
    }
    return ctx;
  };

  let unsubscribeWsSync = null;
  let unsubscribeWorkflowWake = null;
  if (typeof activeCoordinator?.subscribe === 'function') {
    if (isPg) {
      unsubscribeWsSync = activeCoordinator.subscribe('ws:sync', evt => {
        if (!evt?.workspaceId) return;
        if (evt.originReplicaId && evt.originReplicaId === activeCoordinator.replicaId) return;
        const cleanWs = sanitizeTenantId(evt.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
        const ctx = contextsByWorkspace.get(cleanWs);
        if (ctx) ctx.markRemoteStale(Number(evt.revision || 0));
      });
    }
    unsubscribeWorkflowWake = activeCoordinator.subscribe('edge:workflow:wake', evt => {
      if (!evt || (evt.originReplicaId && evt.originReplicaId === activeCoordinator.replicaId)) return;
      wakeWorkflowSchedulerFn(`cluster:${evt.reason || 'remote_wake'}`, { propagateCluster: false });
    });
  }

  // Seed already-existing tenant SQLite files on boot if any (single-node SQLite mode only)
  if (!isPg && resolvedDbPath !== ':memory:') {
    try {
      const tenantDir = path.join(path.dirname(resolvedDbPath), 'tenants');
      if (fs.existsSync(tenantDir)) {
        for (const f of fs.readdirSync(tenantDir)) {
          if (f.endsWith('.sqlite')) {
            const wsId = sanitizeTenantId(f.slice(0, -7), '');
            if (wsId && wsId !== DEFAULT_PERSONAL_WORKSPACE_ID) {
              getWorkspaceContext(wsId);
            }
          }
        }
      }
    } catch {}
  }

  const defaultCtx = getWorkspaceContext(DEFAULT_PERSONAL_WORKSPACE_ID);

  const reqGetHeader = (req, name) => {
    if (!req) return '';
    if (typeof req.get === 'function') return req.get(name) || '';
    if (req.headers && typeof req.headers === 'object') {
      const lower = String(name || '').toLowerCase();
      return req.headers[lower] || req.headers[name] || '';
    }
    return '';
  };

  const getAllowedOriginsForReq = req => {
    const host = String(reqGetHeader(req, 'x-forwarded-host') || reqGetHeader(req, 'host') || 'localhost:3000');
    const proto = req?.secure || reqGetHeader(req, 'x-forwarded-proto') === 'https' ? 'https' : 'http';
    const origins = [`${proto}://${host}`, 'http://localhost:3000', 'http://127.0.0.1:3000'];
    const originHdr = String(reqGetHeader(req, 'origin') || '').trim();
    if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+$/i.test(originHdr)) {
      origins.push(originHdr);
    }
    return origins;
  };

  const getRequestOriginInfo = req => {
    const rawHost = String(reqGetHeader(req, 'x-forwarded-host') || reqGetHeader(req, 'host') || 'localhost:3000');
    const hostname = rawHost.split(':')[0] || 'localhost';
    const isSecure = Boolean(req?.secure || reqGetHeader(req, 'x-forwarded-proto') === 'https' || hostname === 'localhost' || hostname === '127.0.0.1');
    return { rawHost, hostname, isSecure };
  };

  const resolveExplicitRequestedWorkspace = req => {
    const hdr = String(reqGetHeader(req, 'x-workspace-id') || '').trim();
    if (hdr) return hdr;
    const p = String(req?.path || '');
    if (p.startsWith('/workspaces/switch') || p === '/workspaces' || p.startsWith('/workspaces/invites/accept') || p.startsWith('/auth/')) {
      return '';
    }
    const q = String(req?.query?.workspaceId || '').trim();
    if (q) return q;
    const b = req?.body && typeof req.body === 'object' ? String(req.body.workspaceId || '').trim() : '';
    if (b) return b;
    return '';
  };

  const authenticateSessionOrBearer = async req => {
    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const xTok = req.get('x-workspace-token') || '';
    const provided = bearer || xTok;
    const envSecret = String(process.env.WORKSPACE_AUTH_SECRET || '').trim();
    const explicitWs = resolveExplicitRequestedWorkspace(req);

    if (provided) {
      if (!envSecret) return { ok: false, status: 503, error: 'WORKSPACE_AUTH_SECRET is not set on server.' };
      const match = await constantTimeEqual(provided, envSecret);
      if (!match) return { ok: false, status: 401, error: 'Invalid workspace token.' };
      const targetWs = sanitizeTenantId(explicitWs || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
      const user = await authService.getUserById(DEFAULT_OWNER_USER_ID);
      const workspaces = await authService.listWorkspacesForUser(DEFAULT_OWNER_USER_ID);
      const activeWorkspace = (await authService.getWorkspaceRecord(targetWs)) || workspaces[0] || null;
      return {
        ok: true,
        mode: 'bearer',
        sessionId: '',
        method: 'bearer',
        userId: DEFAULT_OWNER_USER_ID,
        user,
        workspaceId: targetWs,
        role: 'owner',
        activeWorkspace: activeWorkspace ? { ...activeWorkspace, role: 'owner' } : null,
        workspaces,
      };
    }

    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    const sessionRes = await authService.resolveCookieSession(tok, explicitWs);
    if (!sessionRes.ok) return sessionRes;

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
      if (!originCheck.ok) {
        return { ok: false, status: 403, error: `Cross-site origin rejected (${originCheck.reason}).` };
      }
    }
    return sessionRes;
  };

  const sendSessionCookieResponse = (res, req, session, status = 200, extraJson = {}) => {
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader(session.token, { isSecure }));
    return res.status(status).json({
      ok: true,
      authenticated: true,
      method: session.method,
      expiresAtMs: session.expiresAtMs,
      user: session.user,
      userId: session.user?.userId || '',
      activeWorkspace: session.activeWorkspace,
      workspaceId: session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      role: session.activeWorkspace?.role || 'owner',
      workspaces: session.workspaces || [],
      ...extraJson,
    });
  };

  const saveAuthChallengeAsync = async ({ challenge, kind, expiresAtMs, meta = {} }) => {
    const cleanChallenge = String(challenge || '').trim();
    const cleanKind = String(kind || 'login').trim();
    const exp = Number(expiresAtMs) || (Date.now() + 180_000);
    const metaJson = JSON.stringify(meta || {});
    const ttlSec = Math.max(10, Math.ceil((exp - Date.now()) / 1000));
    if (activeCoordinator?.isRemoteEnabled?.() && typeof activeCoordinator.setEx === 'function') {
      await activeCoordinator
        .setEx(`auth_challenge:${cleanChallenge}`, JSON.stringify({ challenge: cleanChallenge, kind: cleanKind, expiresAtMs: exp, metaJson }), ttlSec)
        .catch(() => {});
    }
    if (isPg) {
      await tenantDb.exec('DELETE FROM auth_challenges WHERE expires_at_ms < ?', [Date.now()]);
      await tenantDb.exec(
        `INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (challenge) DO UPDATE SET
           kind = excluded.kind,
           expires_at_ms = excluded.expires_at_ms,
           meta_json = excluded.meta_json`,
        [cleanChallenge, cleanKind, exp, metaJson]
      );
      return;
    }
    db.prepare('DELETE FROM auth_challenges WHERE expires_at_ms < ?').run(Date.now());
    db.prepare('INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, ?, ?, ?)').run(
      cleanChallenge,
      cleanKind,
      exp,
      metaJson
    );
  };

  const consumeAuthChallengeAsync = async (challenge, allowedKinds = []) => {
    const cleanChallenge = String(challenge || '').trim();
    if (!cleanChallenge) return null;
    const kinds = (Array.isArray(allowedKinds) ? allowedKinds : [allowedKinds]).filter(Boolean);
    const now = Date.now();
    if (isPg) {
      await tenantDb.exec('DELETE FROM auth_challenges WHERE expires_at_ms < ?', [now]);
      const kindSql = kinds.length > 0 ? `AND kind IN (${kinds.map(() => '?').join(', ')})` : '';
      const row = await tenantDb.queryOne(
        `DELETE FROM auth_challenges WHERE challenge = ? ${kindSql} AND expires_at_ms >= ? RETURNING challenge, kind, meta_json`,
        [cleanChallenge, ...kinds, now]
      );
      if (row) {
        if (activeCoordinator?.isRemoteEnabled?.()) {
          void activeCoordinator.del?.(`auth_challenge:${cleanChallenge}`).catch(() => {});
        }
        return row;
      }
      return null;
    }
    if (activeCoordinator?.isRemoteEnabled?.() && typeof activeCoordinator.consumeKey === 'function') {
      const cached = await activeCoordinator.consumeKey(`auth_challenge:${cleanChallenge}`).catch(() => null);
      if (cached) {
        try {
          const parsed = JSON.parse(String(cached));
          if (parsed && Number(parsed.expiresAtMs || 0) >= now && (!kinds.length || kinds.includes(parsed.kind))) {
            return { challenge: cleanChallenge, kind: parsed.kind, meta_json: parsed.metaJson || '{}' };
          }
        } catch {}
      }
    }
    const kindSql = kinds.length > 0 ? `AND kind IN (${kinds.map(() => '?').join(', ')})` : '';
    const row = db
      .prepare(`SELECT challenge, kind, meta_json FROM auth_challenges WHERE challenge = ? ${kindSql} AND expires_at_ms >= ?`)
      .get(cleanChallenge, ...kinds, now);
    if (!row) return null;
    db.prepare('DELETE FROM auth_challenges WHERE challenge = ?').run(cleanChallenge);
    return row;
  };

  const router = express.Router();

  router.use((req, res, next) => {
    if (isPg && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const origJson = res.json.bind(res);
      res.json = body => {
        const ctx = req.wsCtx;
        if (ctx && ctx.hasDirtyTables?.()) {
          void ctx.flushPgSync().then(() => origJson(body), () => origJson(body));
          return res;
        }
        return origJson(body);
      };
    }
    next();
  });

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: 'express',
      worker: 'ai-kb-local-edge',
      authRequired: true,
      multiTenant: true,
      postgresEnabled: Boolean(resolvedPgPool),
      redisEnabled: Boolean(activeCoordinator?.isRemoteEnabled?.()),
      redisClusterMode: activeCoordinator?.mode || 'memory',
      objectStoreMode: tenantObjectStore?.mode || 'local_fs',
      replicaId: activeCoordinator?.replicaId || '',
      firebaseEnabled: Boolean(authService.firebaseProjectId),
      vaultConfigured: false,
      geminiConfigured: hasGeminiKeys(),
    });
  });

  router.get('/auth/status', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    const requestedWs = String(req.get('x-workspace-id') || '').trim();
    let sess = tok ? await authService.resolveCookieSession(tok, requestedWs) : { ok: false };
    if (!sess.ok && tok && requestedWs) {
      sess = await authService.resolveCookieSession(tok, '');
    }
    const needsBootstrap = await authService.needsInitialBootstrap();
    const passkeyCount = await authService.countAllPasskeys();
    res.json({
      ok: true,
      runtime: 'express',
      multiTenant: true,
      authenticated: Boolean(sess.ok),
      method: sess.ok ? sess.method : '',
      expiresAtMs: sess.ok ? sess.expiresAtMs : 0,
      needsBootstrap,
      passkeyCount,
      firebaseEnabled: Boolean(authService.firebaseProjectId),
      firebaseProjectId: authService.firebaseProjectId || '',
      user: sess.ok ? sess.user : null,
      userId: sess.ok ? sess.userId : '',
      workspaceId: sess.ok ? sess.workspaceId : '',
      role: sess.ok ? sess.role : '',
      activeWorkspace: sess.ok ? sess.activeWorkspace : null,
      workspaces: sess.ok ? sess.workspaces : [],
    });
  });

  router.post('/auth/bootstrap', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.bootstrapInitialOwner({
      passcode: req.body?.passcode,
      email: req.body?.email,
      displayName: req.body?.displayName,
      label: req.body?.label || 'Initial Browser',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    return sendSessionCookieResponse(res, req, out.session, out.status || 201);
  });

  router.post('/auth/login', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.authenticateWithPasscode({
      passcode: req.body?.passcode,
      email: req.body?.email,
      label: req.body?.label || 'Browser Session',
    });
    if (!out.ok) {
      return res.status(out.status || 401).json({
        error: out.error,
        ...(out.needsBootstrap ? { needsBootstrap: true } : {}),
      });
    }
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  });

  router.post('/auth/firebase', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.authenticateWithFirebase({
      idToken: req.body?.idToken || '',
      displayName: req.body?.displayName || '',
      label: req.body?.label || 'Firebase Auth',
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  });

  router.post('/auth/logout', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (tok) await authService.revokeSession(tok);
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader('', { clear: true, isSecure }));
    res.json({ ok: true, authenticated: false });
  });

  router.post('/auth/passkey/login-options', async (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    await saveAuthChallengeAsync({
      challenge,
      kind: 'login',
      expiresAtMs: nowMs + 180_000,
      meta: {},
    });
    const { hostname } = getRequestOriginInfo(req);
    const allowCredentials = await authService.getPasskeyLoginAllowList(req.body?.email || '');
    res.json({
      ok: true,
      challenge,
      rpId: hostname,
      allowCredentials,
    });
  });

  router.post('/auth/passkey/login-verify', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body || {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['login']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid passkey challenge.' });
    const { hostname } = getRequestOriginInfo(req);
    const out = await authService.verifyAndLoginPasskey({
      credentialId,
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, 200);
  });

  const verifyGitHubHmacSha256 = async (rawBodyStr, sigHeader, secret) => {
    const provided = String(sigHeader || '').trim();
    const sec = String(secret || '').trim();
    if (!provided || !sec || !/^sha256=[0-9a-f]{64}$/i.test(provided)) return false;
    const expected = `sha256=${crypto.createHmac('sha256', sec).update(String(rawBodyStr || ''), 'utf8').digest('hex')}`;
    return Boolean(await constantTimeEqual(provided.toLowerCase(), expected.toLowerCase()));
  };

  router.post('/webhooks/github', async (req, res) => {
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const sigHeader = req.get('x-hub-signature-256') || '';
    if (!sigHeader) {
      return res.status(401).json({ error: 'Missing X-Hub-Signature-256 header' });
    }
    const rawBodyStr = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    const envSecret = String(process.env.GITHUB_WEBHOOK_SECRET || '').trim();
    const envMatched = envSecret ? await verifyGitHubHmacSha256(rawBodyStr, sigHeader, envSecret) : false;

    const rows = ctx.wsDb
      .prepare('SELECT id, title, enabled, schedule_kind, allowed_connectors_json, event_source_json, webhook_secret FROM routines WHERE enabled = 1')
      .all();
    const authenticatedRows = [];
    for (const row of rows) {
      if (envMatched || (row.webhook_secret && (await verifyGitHubHmacSha256(rawBodyStr, sigHeader, row.webhook_secret)))) {
        authenticatedRows.push(row);
      }
    }
    if (authenticatedRows.length === 0) {
      return res.status(401).json({ error: 'Invalid GitHub webhook signature' });
    }

    const event = parseCodeRoutineWebhookEvent({
      headers: req.headers,
      body: req.body && typeof req.body === 'object' ? req.body : {},
    });
    const triggered = [];
    const skipped = [];
    for (const row of authenticatedRows) {
      let connectors = [];
      let evSrc = {};
      try { connectors = JSON.parse(row.allowed_connectors_json || '[]'); } catch {}
      try { evSrc = JSON.parse(row.event_source_json || '{}'); } catch {}
      const routineObj = { id: row.id, enabled: Boolean(row.enabled), allowedConnectors: connectors, eventSource: evSrc };
      if (!isCodePackRoutine(routineObj)) continue;
      if (!matchesCodeRoutineTrigger(routineObj, event)) {
        skipped.push({ routineId: row.id, reason: 'event_filter_mismatch' });
        continue;
      }
      const out = await ctx.triggerRoutineById(row.id, 'github_webhook', { codeEvent: event });
      triggered.push({ routineId: row.id, out });
    }
    if (triggered.length === 0) {
      return res.status(200).json({ ok: true, matched: 0, skipped: true, eventType: event.eventType, details: skipped });
    }
    return res.status(202).json({ ok: true, matched: triggered.length, eventType: event.eventType, triggered, skipped });
  });

  router.post('/webhooks/:routineId', async (req, res) => {
    const rtnId = String(req.params.routineId || '').trim();
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb
      .prepare('SELECT id, enabled, allowed_connectors_json, event_source_json, webhook_secret FROM routines WHERE id = ?')
      .get(rtnId);
    if (!row) return res.status(404).json({ error: 'Routine not found' });
    const sigHeader = req.get('x-hub-signature-256') || '';
    if (sigHeader) {
      const rawBodyStr = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
      if (!row.webhook_secret || !(await verifyGitHubHmacSha256(rawBodyStr, sigHeader, row.webhook_secret))) {
        return res.status(401).json({ error: 'Invalid GitHub webhook signature' });
      }
    } else {
      const authHdr = req.get('authorization') || '';
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
      const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
      if (!row.webhook_secret || !(await constantTimeEqual(provided, row.webhook_secret))) {
        return res.status(401).json({ error: 'Invalid webhook secret' });
      }
    }
    let connectors = [];
    let evSrc = {};
    try { connectors = JSON.parse(row.allowed_connectors_json || '[]'); } catch {}
    try { evSrc = JSON.parse(row.event_source_json || '{}'); } catch {}
    const routineObj = { id: row.id, enabled: Boolean(row.enabled), allowedConnectors: connectors, eventSource: evSrc };
    const hasGithubHeaders = Boolean(req.get('x-github-event') || sigHeader);
    let codeEvent = null;
    if (isCodePackRoutine(routineObj) && (hasGithubHeaders || ['github', 'ci', 'regression'].includes(String(evSrc?.provider || '').toLowerCase()))) {
      codeEvent = parseCodeRoutineWebhookEvent({
        headers: req.headers,
        body: req.body && typeof req.body === 'object' ? req.body : {},
      });
      if (hasGithubHeaders && !matchesCodeRoutineTrigger(routineObj, codeEvent)) {
        return res.status(200).json({ ok: true, skipped: true, reason: 'event_filter_mismatch', eventType: codeEvent.eventType });
      }
    }
    const triggerSrc = hasGithubHeaders ? 'github_webhook' : 'webhook';
    const out = await ctx.triggerRoutineById(rtnId, triggerSrc, codeEvent ? { codeEvent } : {});
    if (out?.missingKey) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.', code: 'MISSING_API_KEY' });
    }
    return res.status(202).json({ ok: true, ...out });
  });

  // Public signed inbound webhook ingestion feeding proactivity-core.mjs
  router.post('/ingest/webhooks/:sourceId', async (req, res) => {
    const sourceId = String(req.params.sourceId || '').trim();
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(sourceId);
    if (!row) return res.status(404).json({ error: 'Webhook source not found' });
    if (!row.enabled) return res.status(409).json({ error: 'Webhook source is paused' });

    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
    if (!provided || !row.secret_hash || !(await constantTimeEqual(sha256Hex(provided), row.secret_hash))) {
      return res.status(401).json({ error: 'Invalid webhook secret' });
    }

    let topicTags = [];
    try { topicTags = JSON.parse(row.topic_tags_json || '[]'); } catch {}
    const sourceObj = normalizeWebhookSourceRecord({
      id: row.id,
      label: row.label,
      subject: row.subject,
      topicTags,
      defaultPriority: row.default_priority,
      targetRoutineId: row.target_routine_id,
      autoTriage: Boolean(row.auto_triage),
      enabled: Boolean(row.enabled),
    });

    const nowMs = Date.now();
    const event = normalizeWebhookPayloadToEvent({
      source: sourceObj,
      body: req.body && typeof req.body === 'object' ? req.body : {},
      nowMs,
    });
    const out = await ctx.ingestCanonicalEventAsync(event, {
      targetRoutineId: sourceObj.targetRoutineId,
      autoTriage: sourceObj.autoTriage,
    });

    if (!out.duplicate) {
      ctx.wsDb.prepare('UPDATE webhook_sources SET last_event_at_ms = ?, event_count = event_count + 1, updated_at = ? WHERE id = ?')
        .run(nowMs, new Date(nowMs).toISOString(), sourceObj.id);
    }

    return res.status(out.duplicate ? 200 : 202).json({
      ok: true,
      duplicate: Boolean(out.duplicate),
      eventId: out.event.id,
      decision: out.decision,
      triageTier: out.tier1Verdict?.triageTier || '',
      wakeGated: Boolean(out.tier1Verdict?.wakeGated),
      gateReason: out.wakeGate?.gateReason || '',
      outboxId: out.outboxItem?.id || '',
      routineJobId: out.routineRun?.jobId || '',
    });
  });

  // Optional Gmail Pub/Sub Push Callback (triggers immediate incremental history poll)
  router.post('/ingest/push/gmail', async (req, res) => {
    const expectedToken = String(gmailPushVerificationToken || process.env.WORKSPACE_AUTH_SECRET || '').trim();
    if (!expectedToken) {
      return res.status(503).json({ error: 'Push verification token not configured on server.' });
    }
    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
    if (!provided || !(await constantTimeEqual(provided, expectedToken))) {
      return res.status(401).json({ error: 'Invalid Gmail push verification token.' });
    }

    const decoded = decodePubSubPushMessage(req.body || {});
    if (!decoded.ok) return res.status(400).json({ error: decoded.error });

    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const pack = ctx.getActiveDomainPack();
    const statuses = await ctx.getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    const matchedSlot = decoded.emailAddress
      ? statuses.find(s => s.connected && String(s.email || '').toLowerCase() === decoded.emailAddress)?.slot || ''
      : '';

    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: matchedSlot,
      providers: ['gmail'],
      evaluateCues: false,
    });
    return res.status(202).json({ ok: true, slot: matchedSlot || 'all', ...out });
  });

  // Optional Google Calendar Watch Push Callback (triggers immediate syncToken poll)
  router.post('/ingest/push/calendar', async (req, res) => {
    const channelId = String(req.get('x-goog-channel-id') || '').trim();
    const channelToken = String(req.get('x-goog-channel-token') || '').trim();
    const resourceState = String(req.get('x-goog-resource-state') || '').trim().toLowerCase();
    if (!channelId || !channelToken) {
      return res.status(401).json({ error: 'Missing Calendar watch channel headers.' });
    }
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb
      .prepare("SELECT slot_id, watch_token_hash FROM ingestion_cursors WHERE provider = 'calendar' AND watch_channel_id = ?")
      .get(channelId);
    if (!row || !row.watch_token_hash || !(await constantTimeEqual(sha256Hex(channelToken), row.watch_token_hash))) {
      return res.status(401).json({ error: 'Invalid Calendar watch channel token.' });
    }
    if (resourceState === 'sync') {
      return res.status(200).json({ ok: true, ack: 'sync', slot: row.slot_id });
    }
    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: row.slot_id,
      providers: ['calendar'],
      evaluateCues: false,
    });
    return res.status(202).json({ ok: true, slot: row.slot_id, ...out });
  });

  // Protected routes middleware
  const requireAuth = async (req, res, next) => {
    const auth = await authenticateSessionOrBearer(req);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.error });
    req.edgeAuth = auth;
    req.wsCtx = await getWorkspaceContextAsync(auth.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    next();
  };

  const requireRole = minRole => (req, res, next) => {
    const role = req.edgeAuth?.role || '';
    if (!hasMinimumRole(role, minRole)) {
      return res.status(403).json({
        error: `Requires "${minRole}" workspace role or higher (current: "${role || 'none'}").`,
        requiredRole: minRole,
        role,
      });
    }
    next();
  };

  router.post('/auth/passcode', requireAuth, async (req, res) => {
    const out = await authService.setUserPasscode({
      userId: req.edgeAuth.userId,
      passcode: req.body?.passcode || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json({ ok: true });
  });

  router.get('/auth/passkeys', requireAuth, async (req, res) => {
    const passkeys = await authService.listPasskeysForUser(req.edgeAuth.userId);
    res.json({ ok: true, passkeys });
  });

  router.post('/auth/passkey/register-options', requireAuth, async (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const userHandle = randomTokenBase64Url(16);
    await saveAuthChallengeAsync({
      challenge,
      kind: 'register',
      expiresAtMs: nowMs + 180_000,
      meta: { userHandle, userId: req.edgeAuth.userId },
    });
    const { hostname } = getRequestOriginInfo(req);
    const existing = await authService.listPasskeysForUser(req.edgeAuth.userId);
    const u = req.edgeAuth.user || {};
    res.json({
      ok: true,
      challenge,
      rp: { id: hostname, name: 'AI KB — Multi-Tenant Workspace' },
      user: {
        id: userHandle,
        name: u.email || `${req.edgeAuth.userId}@ai-kb`,
        displayName: u.displayName || 'Workspace Member',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      excludeCredentials: existing.map(c => ({ id: c.id, type: 'public-key' })),
    });
  });

  router.post('/auth/passkey/register-verify', requireAuth, async (req, res) => {
    const body = req.body || {};
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['register']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid registration challenge.' });
    let userHandle = 'owner';
    try { userHandle = JSON.parse(chRow.meta_json || '{}').userHandle || 'owner'; } catch {}
    const { hostname } = getRequestOriginInfo(req);
    const out = await authService.registerPasskeyForUser({
      userId: req.edgeAuth.userId,
      userHandle,
      label: body.label || 'Passkey Device',
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.status(201).json({ ok: true, passkey: out.passkey });
  });

  router.delete('/auth/passkeys/:id', requireAuth, async (req, res) => {
    const out = await authService.deletePasskeyForUser(req.edgeAuth.userId, String(req.params.id || ''));
    res.json(out);
  });

  // -------------------------------------------------------------------------
  // Multi-Tenant Workspaces, Team Invites, RBAC, Quotas & Encrypted BYOK
  // -------------------------------------------------------------------------
  router.get('/workspaces', requireAuth, async (req, res) => {
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({
      ok: true,
      user: req.edgeAuth.user,
      activeWorkspace: req.edgeAuth.activeWorkspace,
      role: req.edgeAuth.role,
      workspaces,
    });
  });

  router.post('/workspaces', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.createWorkspace({
      userId: req.edgeAuth.userId,
      name: body.name || '',
      kind: body.kind || 'team',
      activeDomainPackId: body.activeDomainPackId || defaultCtx.getActiveDomainPack().id,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    await getWorkspaceContextAsync(out.workspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.status(201).json({ ok: true, workspace: out.workspace, workspaces });
  });

  const handleWorkspaceSwitch = async (req, res) => {
    const targetWs = String(req.params.id || req.body?.workspaceId || '').trim();
    const out = await authService.switchActiveWorkspace({
      sessionId: req.edgeAuth.sessionId,
      userId: req.edgeAuth.userId,
      workspaceId: targetWs,
    });
    if (!out.ok) return res.status(out.status || 403).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.activeWorkspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({ ok: true, activeWorkspace: out.activeWorkspace, role: out.role, workspaces });
  };

  router.post('/workspaces/switch', requireAuth, handleWorkspaceSwitch);
  router.post('/workspaces/:id/switch', requireAuth, handleWorkspaceSwitch);

  router.get('/workspaces/:id/members', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    if (!wsId) return res.status(400).json({ error: 'Invalid workspaceId' });
    const myRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!myRole) return res.status(403).json({ error: 'Access denied to workspace.' });
    const members = await authService.listMembers(wsId);
    const invites = hasMinimumRole(myRole, 'admin') ? await authService.listInvites(wsId) : [];
    res.json({ ok: true, workspaceId: wsId, myRole, members, invites });
  });

  router.post('/workspaces/:id/invites', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    if (!wsId) return res.status(400).json({ error: 'Invalid workspaceId' });
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to invite members.' });
    }
    const out = await authService.createInvite({
      workspaceId: wsId,
      actorUserId: req.edgeAuth.userId,
      actorRole,
      email: req.body?.email || '',
      role: req.body?.role || 'member',
      ttlDays: req.body?.ttlDays || 7,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.status(201).json(out);
  });

  router.delete('/workspaces/:id/invites/:inviteId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required.' });
    }
    const out = await authService.revokeInvite({ workspaceId: wsId, inviteId: req.params.inviteId });
    res.json(out);
  });

  router.post('/workspaces/invites/accept', requireAuth, async (req, res) => {
    const out = await authService.acceptInvite({
      userId: req.edgeAuth.userId,
      userEmail: req.edgeAuth.user?.email || '',
      token: req.body?.token || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    await getWorkspaceContextAsync(out.workspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({ ok: true, workspace: out.workspace, role: out.role, workspaces });
  });

  router.patch('/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to change member roles.' });
    }
    const out = await authService.updateMemberRole({
      workspaceId: wsId,
      actorRole,
      targetUserId: req.params.userId,
      nextRole: req.body?.role || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json(out);
  });

  router.delete('/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole) return res.status(403).json({ error: 'Access denied.' });
    const out = await authService.removeMember({
      workspaceId: wsId,
      actorUserId: req.edgeAuth.userId,
      actorRole,
      targetUserId: req.params.userId,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json(out);
  });

  router.get('/workspaces/:id/quota-byok', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const role = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!role) return res.status(403).json({ error: 'Access denied.' });
    const ws = await authService.getWorkspaceRecord(wsId);
    if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
    const ctx = await getWorkspaceContextAsync(wsId);
    const activeRunsCount = (serverRunStore?.countActiveRunningRunsAsync
      ? await serverRunStore.countActiveRunningRunsAsync({ workspaceId: wsId })
      : serverRunStore?.countActiveRunningRuns?.({ workspaceId: wsId })) || 0;
    res.json({
      ok: true,
      workspaceId: wsId,
      role,
      hasByok: ws.hasByok,
      quotaPolicy: ws.quotaPolicy,
      quota: ctx.getQuotaSummary(),
      activeRunsCount,
    });
  });

  router.put('/workspaces/:id/byok', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to configure BYOK keys.' });
    }
    const out = await authService.setWorkspaceByokKey({
      workspaceId: wsId,
      apiKey: req.body?.apiKey || '',
    });
    res.json(out);
  });

  router.put('/workspaces/:id/quota-policy', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to update quota policy.' });
    }
    const out = await authService.updateWorkspaceQuotaPolicy({
      workspaceId: wsId,
      quotaPolicy: req.body?.quotaPolicy || req.body || {},
    });
    res.json(out);
  });

  const consumeWsTicketWithContext = ticket => {
    const clean = String(ticket || '').trim();
    if (!clean) return null;
    const now = Date.now();
    db.prepare('DELETE FROM ws_tickets WHERE expires_at_ms < ?').run(now);
    const row = db
      .prepare('SELECT ticket, user_id, workspace_id, role FROM ws_tickets WHERE ticket = ? AND expires_at_ms >= ?')
      .get(clean, now);
    if (!row) return null;
    db.prepare('DELETE FROM ws_tickets WHERE ticket = ?').run(clean);
    return {
      ok: true,
      userId: sanitizeTenantId(row.user_id || DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID),
      workspaceId: sanitizeTenantId(row.workspace_id || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
      role: row.role || 'owner',
    };
  };

  const consumeWsTicketWithContextAsync = async ticket => {
    const clean = String(ticket || '').trim();
    if (!clean) return null;
    const now = Date.now();
    if (activeCoordinator?.isRemoteEnabled?.() && typeof activeCoordinator.consumeKey === 'function') {
      const cached = await activeCoordinator.consumeKey(`ws_ticket:${clean}`).catch(() => null);
      if (cached) {
        try {
          const parsed = JSON.parse(String(cached));
          if (parsed && Number(parsed.expiresAtMs || 0) >= now) {
            if (isPg) {
              void tenantDb.exec('DELETE FROM ws_tickets WHERE ticket = ?', [clean]).catch(() => {});
            } else {
              try { db.prepare('DELETE FROM ws_tickets WHERE ticket = ?').run(clean); } catch {}
            }
            return {
              ok: true,
              userId: sanitizeTenantId(parsed.userId || DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID),
              workspaceId: sanitizeTenantId(parsed.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
              role: parsed.role || 'owner',
            };
          }
        } catch {}
      }
    }
    if (isPg) {
      await tenantDb.exec('DELETE FROM ws_tickets WHERE expires_at_ms < ?', [now]);
      const row = await tenantDb.queryOne(
        'DELETE FROM ws_tickets WHERE ticket = ? AND expires_at_ms >= ? RETURNING ticket, user_id, workspace_id, role',
        [clean, now]
      );
      if (!row) return null;
      return {
        ok: true,
        userId: sanitizeTenantId(row.user_id || DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID),
        workspaceId: sanitizeTenantId(row.workspace_id || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
        role: row.role || 'owner',
      };
    }
    return consumeWsTicketWithContext(clean);
  };

  const consumeWsTicket = ticket => Boolean(consumeWsTicketWithContext(ticket));

  const resolveUpgradeAuthContext = async request => {
    const cookies = parseCookieHeader(request?.headers?.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (!tok) return null;
    let requestedWs = '';
    try {
      const u = new URL(request?.url || '/', 'http://localhost');
      requestedWs = String(u.searchParams.get('workspaceId') || '').trim();
    } catch {}
    const res = await authService.resolveCookieSession(tok, requestedWs);
    return res.ok ? res : null;
  };

  const verifyUpgradeSessionCookie = async request => Boolean(await resolveUpgradeAuthContext(request));

  const persistBrowserSessionToPgAsync = async norm => {
    if (!isPg || !norm) return;
    await tenantDb.exec(
      `INSERT INTO browser_sessions (
        session_id, workspace_id, run_id, job_id, thread_id,
        profile_dir, handoff_downloads_dir, url, title,
        controller, privacy_mode, reason, runner,
        interactive_elements_json, created_at, updated_at, expires_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        workspace_id=excluded.workspace_id,
        run_id=excluded.run_id,
        job_id=excluded.job_id,
        thread_id=excluded.thread_id,
        profile_dir=excluded.profile_dir,
        handoff_downloads_dir=excluded.handoff_downloads_dir,
        url=excluded.url,
        title=excluded.title,
        controller=excluded.controller,
        privacy_mode=excluded.privacy_mode,
        reason=excluded.reason,
        runner=excluded.runner,
        interactive_elements_json=excluded.interactive_elements_json,
        updated_at=excluded.updated_at,
        expires_at_ms=excluded.expires_at_ms`,
      [
        norm.sessionId,
        norm.workspaceId,
        norm.runId,
        norm.jobId,
        norm.threadId,
        norm.profileDir,
        norm.handoffDownloadsDir,
        norm.url,
        norm.title,
        norm.controller,
        norm.privacyMode ? 1 : 0,
        norm.reason,
        norm.runner,
        JSON.stringify(Array.isArray(norm.interactiveElements) ? norm.interactiveElements.slice(0, 48) : []),
        norm.createdAt,
        norm.updatedAt,
        norm.expiresAtMs,
      ]
    );
  };

  const upsertBrowserSession = (record, { skipPgWrite = false } = {}) => {
    const norm = normalizePersistentBrowserSessionRecord(record);
    if (!norm) return null;
    db.prepare(`
      INSERT INTO browser_sessions (
        session_id, workspace_id, run_id, job_id, thread_id,
        profile_dir, handoff_downloads_dir, url, title,
        controller, privacy_mode, reason, runner,
        interactive_elements_json, created_at, updated_at, expires_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        workspace_id=excluded.workspace_id,
        run_id=excluded.run_id,
        job_id=excluded.job_id,
        thread_id=excluded.thread_id,
        profile_dir=excluded.profile_dir,
        handoff_downloads_dir=excluded.handoff_downloads_dir,
        url=excluded.url,
        title=excluded.title,
        controller=excluded.controller,
        privacy_mode=excluded.privacy_mode,
        reason=excluded.reason,
        runner=excluded.runner,
        interactive_elements_json=excluded.interactive_elements_json,
        updated_at=excluded.updated_at,
        expires_at_ms=excluded.expires_at_ms
    `).run(
      norm.sessionId,
      norm.workspaceId,
      norm.runId,
      norm.jobId,
      norm.threadId,
      norm.profileDir,
      norm.handoffDownloadsDir,
      norm.url,
      norm.title,
      norm.controller,
      norm.privacyMode ? 1 : 0,
      norm.reason,
      norm.runner,
      JSON.stringify(Array.isArray(norm.interactiveElements) ? norm.interactiveElements.slice(0, 48) : []),
      norm.createdAt,
      norm.updatedAt,
      norm.expiresAtMs
    );
    if (isPg && !skipPgWrite) {
      void persistBrowserSessionToPgAsync(norm).catch(() => {});
    }
    try {
      const ctx = getWorkspaceContext(norm.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
      const sessMs = Date.now();
      const diff = ctx.kgStore.computeAndRecordSourceDiff({
        sourceKind: 'browser_session',
        sourceKey: `browser:${norm.sessionId}`,
        stateObj: { url: norm.url, title: norm.title, controller: norm.controller, reason: norm.reason },
        nowMs: sessMs,
      });
      if (diff.changed && norm.url) {
        const kgUp = extractGraphUpdatesFromBrowserSession({ session: norm, nowMs: sessMs });
        ctx.kgStore.upsertGraphUpdates({ ...kgUp, nowMs: sessMs });
      }
    } catch {}
    return norm;
  };

  const upsertBrowserSessionAsync = async record => {
    const norm = upsertBrowserSession(record, { skipPgWrite: true });
    if (norm && isPg) {
      await persistBrowserSessionToPgAsync(norm);
    }
    return norm;
  };

  const getBrowserSession = (sessionId, workspaceId = '') => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return null;
    const row = workspaceId
      ? db.prepare('SELECT * FROM browser_sessions WHERE session_id = ? AND workspace_id = ?').get(cleanId, sanitizeTenantId(workspaceId))
      : db.prepare('SELECT * FROM browser_sessions WHERE session_id = ?').get(cleanId);
    if (!row) return null;
    if (Number(row.expires_at_ms || 0) < Date.now()) {
      db.prepare('DELETE FROM browser_sessions WHERE session_id = ?').run(cleanId);
      if (isPg) void tenantDb.exec('DELETE FROM browser_sessions WHERE session_id = ?', [cleanId]).catch(() => {});
      return null;
    }
    return normalizePersistentBrowserSessionRecord(row);
  };

  const getBrowserSessionAsync = async (sessionId, workspaceId = '') => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return null;
    if (!isPg) return getBrowserSession(cleanId, workspaceId);
    const row = workspaceId
      ? await tenantDb.queryOne('SELECT * FROM browser_sessions WHERE session_id = ? AND workspace_id = ?', [
          cleanId,
          sanitizeTenantId(workspaceId),
        ])
      : await tenantDb.queryOne('SELECT * FROM browser_sessions WHERE session_id = ?', [cleanId]);
    if (!row) return null;
    if (Number(row.expires_at_ms || 0) < Date.now()) {
      await tenantDb.exec('DELETE FROM browser_sessions WHERE session_id = ?', [cleanId]);
      db.prepare('DELETE FROM browser_sessions WHERE session_id = ?').run(cleanId);
      return null;
    }
    return upsertBrowserSession(row, { skipPgWrite: true });
  };

  const listBrowserSessions = (workspaceId = '') => {
    const now = Date.now();
    db.prepare('DELETE FROM browser_sessions WHERE expires_at_ms < ?').run(now);
    const rows = workspaceId
      ? db.prepare('SELECT * FROM browser_sessions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 32').all(sanitizeTenantId(workspaceId))
      : db.prepare('SELECT * FROM browser_sessions ORDER BY updated_at DESC LIMIT 32').all();
    return rows.map(r => normalizePersistentBrowserSessionRecord(r)).filter(Boolean);
  };

  const listBrowserSessionsAsync = async (workspaceId = '') => {
    if (!isPg) return listBrowserSessions(workspaceId);
    const now = Date.now();
    await tenantDb.exec('DELETE FROM browser_sessions WHERE expires_at_ms < ?', [now]);
    const rows = workspaceId
      ? await tenantDb.query('SELECT * FROM browser_sessions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 32', [
          sanitizeTenantId(workspaceId),
        ])
      : await tenantDb.query('SELECT * FROM browser_sessions ORDER BY updated_at DESC LIMIT 32');
    return rows.map(r => upsertBrowserSession(r, { skipPgWrite: true })).filter(Boolean);
  };

  const deleteBrowserSession = (sessionId, workspaceId = '') => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return false;
    const res = workspaceId
      ? db.prepare('DELETE FROM browser_sessions WHERE session_id = ? AND workspace_id = ?').run(cleanId, sanitizeTenantId(workspaceId))
      : db.prepare('DELETE FROM browser_sessions WHERE session_id = ?').run(cleanId);
    if (isPg) {
      if (workspaceId) {
        void tenantDb.exec('DELETE FROM browser_sessions WHERE session_id = ? AND workspace_id = ?', [
          cleanId,
          sanitizeTenantId(workspaceId),
        ]).catch(() => {});
      } else {
        void tenantDb.exec('DELETE FROM browser_sessions WHERE session_id = ?', [cleanId]).catch(() => {});
      }
    }
    return Number(res?.changes || 0) > 0;
  };

  const pruneExpiredBrowserSessions = (nowMs = Date.now()) => {
    const cutoff = Number(nowMs) || Date.now();
    const expired = db
      .prepare('SELECT session_id, profile_dir FROM browser_sessions WHERE expires_at_ms < ?')
      .all(cutoff);
    if (expired.length > 0) {
      db.prepare('DELETE FROM browser_sessions WHERE expires_at_ms < ?').run(cutoff);
    }
    if (isPg) {
      void tenantDb.exec('DELETE FROM browser_sessions WHERE expires_at_ms < ?', [cutoff]).catch(() => {});
    }
    return expired.map(r => ({
      sessionId: String(r.session_id || ''),
      profileDir: String(r.profile_dir || ''),
    }));
  };

  router.post('/ws-ticket', requireAuth, requireRole('member'), async (req, res) => {
    const ticket = makeThreadUid('wst');
    const expiresAtMs = Date.now() + 60_000;
    const userId = req.edgeAuth.userId || DEFAULT_OWNER_USER_ID;
    const workspaceId = req.edgeAuth.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID;
    const role = req.edgeAuth.role || 'owner';
    if (activeCoordinator?.isRemoteEnabled?.() && typeof activeCoordinator.setEx === 'function') {
      await activeCoordinator
        .setEx(`ws_ticket:${ticket}`, JSON.stringify({ userId, workspaceId, role, expiresAtMs }), 60)
        .catch(() => {});
    }
    if (isPg) {
      await tenantDb.exec('DELETE FROM ws_tickets WHERE expires_at_ms < ?', [Date.now()]);
      await tenantDb.exec(
        'INSERT INTO ws_tickets (ticket, expires_at_ms, user_id, workspace_id, role) VALUES (?, ?, ?, ?, ?)',
        [ticket, expiresAtMs, userId, workspaceId, role]
      );
    } else {
      db.prepare('INSERT INTO ws_tickets (ticket, expires_at_ms, user_id, workspace_id, role) VALUES (?, ?, ?, ?, ?)').run(
        ticket,
        expiresAtMs,
        userId,
        workspaceId,
        role
      );
    }
    res.json({ ok: true, ticket, expiresAtMs, workspaceId });
  });

  router.get('/state', requireAuth, async (req, res) => {
    const ctx = req.wsCtx;
    await ctx.loadWorkspaceVaultAsync();
    res.json({
      ...ctx.getFullState(),
      activeUser: req.edgeAuth.user || null,
      role: req.edgeAuth.role || 'owner',
      workspaces: req.edgeAuth.workspaces || [],
      activeWorkspace: req.edgeAuth.activeWorkspace || null,
    });
  });

  router.post('/sync', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Invalid JSON payload' });
    const curRev = ctx.getRevision();
    if (!body.force && body.baseRevision !== undefined && Number.isFinite(Number(body.baseRevision)) && Number(body.baseRevision) < curRev) {
      return res.status(409).json({ error: 'Workspace has newer cloud state', serverRevision: curRev, state: ctx.getFullState() });
    }
    const nowIso = new Date().toISOString();
    if (typeof body.instructions === 'string') ctx.setMeta('instructions', body.instructions.slice(0, 8000), nowIso);
    if (typeof body.projectMemory === 'string') ctx.setMeta('projectMemory', body.projectMemory.slice(0, 6000), nowIso);
    if (Array.isArray(body.memoryEntries)) ctx.setMeta('memoryEntriesJson', JSON.stringify(normalizeMemoryEntries(body.memoryEntries, 80)), nowIso);
    if (Array.isArray(body.pinnedIds)) ctx.setMeta('pinnedIds', JSON.stringify(body.pinnedIds.slice(0, 40)), nowIso);
    if (body.roleRouting && typeof body.roleRouting === 'object') ctx.setMeta('roleRouting', JSON.stringify(body.roleRouting), nowIso);
    if (typeof body.btwEphemeral === 'boolean') ctx.setMeta('btwEphemeral', body.btwEphemeral ? '1' : '0', nowIso);
    if (typeof body.activeThreadId === 'string') ctx.setMeta('activeThreadId', body.activeThreadId.slice(0, 80), nowIso);
    if (Array.isArray(body.customNotes)) ctx.setMeta('customNotes', JSON.stringify(body.customNotes.slice(0, 40)), nowIso);
    if (Array.isArray(body.standingRules)) ctx.saveStandingRules(body.standingRules, nowIso);
    if (Array.isArray(body.standingRuleAudit)) {
      ctx.setMeta('standingRuleAuditJson', JSON.stringify(normalizeStandingRuleAuditLog(body.standingRuleAudit)), nowIso);
    }
    if (typeof body.activeDomainPackId === 'string' && body.activeDomainPackId.trim()) {
      const packsNow = ctx.getDomainPacksState().packs;
      const cleanId = body.activeDomainPackId.trim().toLowerCase();
      if (packsNow.some(p => p.id === cleanId)) {
        ctx.setMeta('activeDomainPackId', cleanId, nowIso);
      }
    }

    if (Array.isArray(body.threads)) {
      const incoming = body.threads.slice(0, 24);
      const keepIds = [];
      for (let idx = 0; idx < incoming.length; idx++) {
        const th = incoming[idx];
        if (!th || !th.id) continue;
        const id = String(th.id).slice(0, 80);
        keepIds.push(id);
        const role = resolveRoutineTargetRole(th.role, { defaultRole: 'worker', allowSide: true });
        const status = String(th.status || 'idle').slice(0, 24);
        const pinned = th.pinned ? 1 : 0;
        const updatedAt = String(th.updatedAt || nowIso).slice(0, 40);
        ctx.wsDb.prepare(
          'INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json'
        ).run(id, role, status, pinned, idx, updatedAt, JSON.stringify({ ...th, role }));
      }
      if (body.replaceThreads === true) {
        const keepSet = new Set(keepIds);
        for (const r of ctx.wsDb.prepare('SELECT id FROM threads').all()) {
          if (!keepSet.has(r.id)) {
            ctx.wsDb.prepare('DELETE FROM threads WHERE id = ?').run(r.id);
            try { ctx.cavIndex.removeEntry('threads', r.id, { nowIso }); } catch {}
          }
        }
      }
      const archiveList = Array.isArray(body.studyChats) ? body.studyChats : [];
      try { ctx.studyChats.upsertThreads([...incoming, ...archiveList], { nowIso }); } catch {}
      try {
        ctx.cavIndex.syncFromLiveState({
          threads: ctx.collectLiveThreadsForCav(),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch {}
    } else if (Array.isArray(body.studyChats) && body.studyChats.length) {
      try { ctx.studyChats.upsertThreads(body.studyChats, { nowIso }); } catch {}
    }
    const revision = ctx.bumpRevision(nowIso);
    emitBroadcast({
      type: 'workspace_sync',
      workspaceId: ctx.workspaceId,
      revision,
      updatedAt: nowIso,
      clientId: String(body.clientId || ''),
    });
    res.json({
      ok: true,
      workspaceId: ctx.workspaceId,
      revision,
      updatedAt: nowIso,
      studyChatStats: ctx.studyChats.getStats(),
      cavRoot: ctx.cavIndex.getMerkleState(),
    });
  });

  router.post('/threads/:threadId/pin', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const threadId = String(req.params.threadId || '');
    const row = ctx.wsDb.prepare('SELECT pinned, data_json FROM threads WHERE id = ?').get(threadId);
    if (!row) return res.status(404).json({ error: 'Thread not found' });
    const nextPinned = typeof req.body?.pinned === 'boolean' ? (req.body.pinned ? 1 : 0) : (row.pinned ? 0 : 1);
    const parsed = JSON.parse(row.data_json);
    parsed.pinned = Boolean(nextPinned);
    const nowIso = new Date().toISOString();
    ctx.wsDb.prepare('UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?').run(
      nextPinned,
      nowIso,
      JSON.stringify(parsed),
      threadId
    );
    try { ctx.studyChats.organizeChat(threadId, { pinned: Boolean(nextPinned) }, { nowIso }); } catch {}
    try {
      ctx.cavIndex.syncFromLiveState({
        threads: ctx.collectLiveThreadsForCav().filter(t => t.id === threadId),
        nowMs: Date.parse(nowIso) || Date.now(),
      });
    } catch {}
    const revision = ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'thread_pinned', workspaceId: ctx.workspaceId, threadId, pinned: Boolean(nextPinned), revision });
    res.json({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
  });

  router.get('/chats', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const listed = ctx.studyChats.listChats({
      subject: String(req.query.subject || ''),
      folder: String(req.query.folder || ''),
      archivedFilter: String(req.query.archived || 'all'),
      pinnedOnly: req.query.pinned === '1' || req.query.pinned === 'true',
      limit: Number(req.query.limit) || 60,
      offset: Number(req.query.offset) || 0,
    });
    res.json({ ok: true, ...listed, stats: ctx.studyChats.getStats() });
  });

  router.post('/chats/organize', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    if (!threadId) return res.status(400).json({ error: 'threadId is required' });
    const nowIso = new Date().toISOString();
    if (body.thread && typeof body.thread === 'object') {
      try { ctx.studyChats.upsertThreads([body.thread], { nowIso }); } catch {}
    }
    const updated = ctx.studyChats.organizeChat(threadId, body, { nowIso });
    if (!updated) return res.status(404).json({ error: 'Study chat not found' });
    const revision = ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'study_chat_organized', workspaceId: ctx.workspaceId, threadId: updated.threadId, org: updated.org, title: updated.title, revision });
    res.json({ ok: true, ...updated, revision, stats: ctx.studyChats.getStats() });
  });

  router.post('/chats/search', requireAuth, async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await ctx.searchStudyChatsWithPipeline({
      query: body.query || '',
      subject: body.subject || '',
      folder: body.folder || '',
      archivedFilter: body.archivedFilter || body.archived || 'all',
      pinnedOnly: Boolean(body.pinnedOnly),
      topK: Number(body.topK) || 16,
      rerank: Boolean(body.rerank),
      snapshotVersion: body.snapshotVersion !== undefined ? body.snapshotVersion : null,
      signal: ac.signal,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/chats/embed', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const limit = Math.max(1, Math.min(24, Number(body.limit) || 12));
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await ctx.embedPendingStudyChatChunks({ limit, signal: ac.signal });
    res.json(out);
  });

  router.get('/index/mvcc', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const sinceEpoch = Number(req.query?.sinceEpoch) || 0;
    res.json({
      ok: true,
      workspaceId: ctx.workspaceId,
      kb: getServerKbMvccStats(rootDir),
      studyChats: ctx.studyChats.getMvccStats(),
      studyChatStats: ctx.studyChats.getStats(),
      recentStudyChatDeltas: sinceEpoch > 0 ? ctx.studyChats.getDeltaLogSince(sinceEpoch, 24) : [],
    });
  });

  router.post('/index/mvcc/consolidate', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const pruneOldEpochs = body.pruneOldEpochs !== false;
    const kbRes = consolidateServerKbDeltas(rootDir, { pruneOldEpochs });
    const chatRes = ctx.studyChats.consolidateMvcc({ pruneOldEpochs });
    res.json({
      ok: true,
      workspaceId: ctx.workspaceId,
      consolidated: { kb: kbRes, studyChats: chatRes },
      kb: getServerKbMvccStats(rootDir),
      studyChats: ctx.studyChats.getMvccStats(),
      studyChatStats: ctx.studyChats.getStats(),
    });
  });

  router.post('/index/mvcc/delta', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const idxPath = String(body.idxPath || '').trim().replace(/^\/+/, '');
    if (!idxPath || !idxPath.startsWith('_ai_bundles/idx/')) {
      return res.status(400).json({ error: 'idxPath starting with _ai_bundles/idx/ is required' });
    }
    const upserts = Array.isArray(body.upserts) ? body.upserts : [];
    const deletes = Array.isArray(body.deletes) ? body.deletes : [];
    if (!upserts.length && !deletes.length) {
      return res.status(400).json({ error: 'upserts or deletes must be non-empty' });
    }
    const applied = applyServerKbShardDelta(rootDir, {
      idxPath,
      upserts,
      deletes,
      reason: String(body.reason || 'edge_delta').slice(0, 64),
    });
    res.json({ ok: true, applied, kb: getServerKbMvccStats(rootDir) });
  });

  router.get('/docs/history', requireAuth, (req, res) => {
    const keyPath = String(req.query.keyPath || req.query.docKey || '').trim();
    const out = req.wsCtx.docHistory.listHistory(keyPath);
    res.json({ workspaceId: req.wsCtx.workspaceId, ...out });
  });

  router.post('/docs/commit', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const keyPath = String(body.keyPath || body.docKey || '').trim().replace(/^\/+/, '');
    if (!keyPath || keyPath.includes('..') || keyPath.length > 220) {
      return res.status(400).json({ error: 'Valid keyPath is required' });
    }
    const content = String(body.content ?? '');
    const out = req.wsCtx.docHistory.commitDoc({
      keyPath,
      content,
      source: String(body.source || 'api_doc_commit').slice(0, 64),
      reason: String(body.reason || '').slice(0, 180),
      updateWorkspaceDocs: body.updateWorkspaceDocs !== false,
    });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ok: true, workspaceId: req.wsCtx.workspaceId, revision, ...out });
  });

  router.get('/docs/diff', requireAuth, (req, res) => {
    const keyPath = String(req.query.keyPath || req.query.docKey || '').trim();
    const fromVersion = req.query.from ?? req.query.fromVersion ?? 'base';
    const toVersion = req.query.to ?? req.query.toVersion ?? 'latest';
    const out = req.wsCtx.docHistory.diffVersions(keyPath, fromVersion, toVersion);
    if (!out.ok) return res.status(404).json(out);
    res.json({ workspaceId: req.wsCtx.workspaceId, ...out });
  });

  router.post('/docs/seed-core', requireAuth, requireRole('member'), (req, res) => {
    const out = req.wsCtx.seedCoreDocsToFeavl();
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.get('/analytics/sketch', requireAuth, (req, res) => {
    const streamKey = String(req.query.streamKey || 'global').trim().slice(0, 120) || 'global';
    const parseOptNum = v => (v !== undefined && v !== null && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const fromMs = parseOptNum(req.query.fromMs);
    const toMs = parseOptNum(req.query.toMs);
    const windowMs = parseOptNum(req.query.windowMs);
    const comparePrevMs = parseOptNum(req.query.comparePrevMs);
    const queryOut = req.wsCtx.aeroSketch.query({ streamKey, fromMs, toMs, windowMs, comparePrevMs });
    const qbatCorrelation = evaluateQbatSketchWindowCorrelation(queryOut.summary);
    const streams = req.wsCtx.aeroSketch.listStreams();
    res.json({
      ok: true,
      workspaceId: req.wsCtx.workspaceId,
      ...queryOut,
      qbatCorrelation,
      streams,
    });
  });

  router.post('/analytics/sketch/record', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    const streamKey = String(body.streamKey || 'global').trim().slice(0, 120) || 'global';
    if (Array.isArray(body.observations)) {
      const out = req.wsCtx.aeroSketch.recordBatch(body.observations.slice(0, 500), { streamKey });
      const revision = req.wsCtx.bumpRevision();
      return res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
    }
    const rawObs = body.quotaToday
      ? buildObservationFromQuotaToday(body.quotaToday)
      : (body.observation && typeof body.observation === 'object' ? body.observation : body);
    const out = req.wsCtx.aeroSketch.record(rawObs, { streamKey });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.post('/analytics/sketch/merge', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    if (!body.snapshot || typeof body.snapshot !== 'object') {
      return res.status(400).json({ error: 'snapshot object is required' });
    }
    const streamKey = String(body.streamKey || body.snapshot.streamKey || 'global').trim().slice(0, 120) || 'global';
    const out = req.wsCtx.aeroSketch.mergeSnapshot(body.snapshot, { streamKey });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.post('/analytics/sketch/ingest-tracker', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    const streamKey = String(body.streamKey || 'global').trim().slice(0, 120) || 'global';
    const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
    if (!fs.existsSync(trackerQuotaPath)) {
      return res.status(404).json({ error: 'tracker/quota_today.json not found' });
    }
    let parsedQuota = null;
    try {
      parsedQuota = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid tracker/quota_today.json format' });
    }
    const obs = buildObservationFromQuotaToday(parsedQuota);
    const out = req.wsCtx.aeroSketch.record(obs, { streamKey, tsMs: obs.tsMs });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  // -------------------------------------------------------------------------
  // CAV-SkipList Authenticated Versioned Sync & Tamper-Evidence Routes
  // -------------------------------------------------------------------------
  router.get('/sync/merkle', requireAuth, (req, res) => {
    const state = req.wsCtx.cavIndex.getMerkleState();
    res.json({ ...state, workspaceId: req.wsCtx.workspaceId });
  });

  router.post('/sync/reconcile', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const inputs = ctx.collectLiveCavInputs();
    const out = ctx.cavIndex.syncFromLiveState(inputs);
    if (out.changed > 0) {
      ctx.bumpRevision();
    }
    res.json({ ...out, workspaceId: ctx.workspaceId, ...ctx.cavIndex.getMerkleState() });
  });

  router.get('/sync/delta', requireAuth, (req, res) => {
    const sinceVersion = Math.max(0, Number(req.query.sinceVersion ?? req.query.since ?? 0) || 0);
    const rawNs = String(req.query.namespaces || '').trim();
    const namespaces = rawNs
      ? rawNs.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      : null;
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 500));
    const includeProofs = req.query.includeProofs === '1' || req.query.includeProofs === 'true';
    const delta = req.wsCtx.cavIndex.getDeltaSince(sinceVersion, { namespaces, limit, includeProofs });
    res.json({ ...delta, workspaceId: req.wsCtx.workspaceId });
  });

  router.post('/sync/delta', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const current = ctx.cavIndex.getMerkleState();
    if (body.baseRootHash && body.baseRootHash !== current.rootHash && !body.force) {
      const diff = body.remoteSummary
        ? diffCavMerkleSummaries(current, body.remoteSummary)
        : diffCavMerkleSummaries(current, { rootHash: body.baseRootHash });
      return res.status(409).json({
        ok: false,
        conflict: true,
        error: 'CAV root hash mismatch with baseRootHash; resolve or pass force=true.',
        workspaceId: ctx.workspaceId,
        currentRoot: current.rootHash,
        baseRootHash: body.baseRootHash,
        diff,
      });
    }
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const out = ctx.cavIndex.applyRemoteDelta(entries, {
      verifyProofs: body.verifyProofs !== false,
      expectedRemoteRoot: String(body.expectedRemoteRoot || ''),
    });
    if (Array.isArray(out.rejected) && out.rejected.length > 0 && out.appliedCount === 0 && body.verifyProofs !== false) {
      return res.status(400).json({ ...out, ok: false, workspaceId: ctx.workspaceId });
    }
    const revision = out.appliedCount > 0 ? ctx.bumpRevision() : ctx.getRevision();
    res.json({ ...out, ok: out.rejected.length === 0, workspaceId: ctx.workspaceId, revision });
  });

  router.get('/sync/proof', requireAuth, (req, res) => {
    const namespace = String(req.query.namespace || 'threads').trim();
    const key = String(req.query.key || '').trim();
    if (!key) return res.status(400).json({ error: 'key query parameter is required' });
    const proof = req.wsCtx.cavIndex.getProof(namespace, key);
    const verification = verifyCavMembershipProof(proof, proof.rootHash);
    res.json({ ok: true, workspaceId: req.wsCtx.workspaceId, proof, verification });
  });

  router.post('/sync/verify', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.proof && typeof body.proof === 'object') {
      const proofCheck = verifyCavMembershipProof(body.proof, body.expectedRootHash || body.proof.rootHash || '');
      return res.json({ ok: true, mode: 'proof', workspaceId: ctx.workspaceId, ...proofCheck });
    }
    if (body.remoteSummary && typeof body.remoteSummary === 'object') {
      const diff = ctx.cavIndex.diffAgainstRemote(body.remoteSummary);
      return res.json({ ok: true, mode: 'replica_diff', workspaceId: ctx.workspaceId, ...diff });
    }
    const report = ctx.cavIndex.verifyIntegrityAgainstLive(ctx.collectLiveCavInputs());
    return res.json({ ...report, mode: 'live_tamper_check', workspaceId: ctx.workspaceId });
  });

  router.get('/chats/:threadId', requireAuth, (req, res) => {
    const chat = req.wsCtx.studyChats.getChatById(String(req.params.threadId || '').trim());
    if (!chat) return res.status(404).json({ error: 'Study chat not found' });
    res.json({ ok: true, chat });
  });

  router.delete('/chats/:threadId', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const tid = String(req.params.threadId || '').trim();
    const deleted = ctx.studyChats.deleteChat(tid);
    ctx.wsDb.prepare('DELETE FROM threads WHERE id = ?').run(tid);
    try { ctx.cavIndex.removeEntry('threads', tid); } catch {}
    const revision = ctx.bumpRevision();
    emitBroadcast({ type: 'study_chat_deleted', workspaceId: ctx.workspaceId, threadId: tid, revision });
    res.json({ ok: true, threadId: tid, deleted, revision, stats: ctx.studyChats.getStats() });
  });

  router.post('/notifications/read', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length) {
      const stmt = ctx.wsDb.prepare('UPDATE notifications SET read = 1 WHERE id = ?');
      for (const id of ids.slice(0, 50)) stmt.run(String(id));
    } else {
      ctx.wsDb.prepare('UPDATE notifications SET read = 1').run();
    }
    res.json({ ok: true });
  });

  router.get('/reminders', requireAuth, (req, res) => {
    res.json({ ok: true, reminders: req.wsCtx.listReminders() });
  });

  router.post('/reminders', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const reminder = ctx.createReminder(req.body || {});
    emitBroadcast({ type: 'reminder_scheduled', workspaceId: ctx.workspaceId, reminder });
    res.status(201).json({ ok: true, reminder });
  });

  router.delete('/reminders/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '');
    ctx.wsDb.prepare('DELETE FROM reminders WHERE id = ?').run(id);
    emitBroadcast({ type: 'reminder_deleted', workspaceId: ctx.workspaceId, reminderId: id });
    res.json({ ok: true, deleted: true });
  });

  router.get('/routines', requireAuth, (req, res) => {
    const pack = req.wsCtx.getActiveDomainPack();
    const templates = getPackRoutineTemplates(pack);
    res.json({ ok: true, routines: req.wsCtx.listRoutines(), templates, codeTemplates: CODE_PACK_ROUTINE_TEMPLATES });
  });

  router.post('/routines/regression-event', requireAuth, requireRole('member'), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await req.wsCtx.triggerRegressionRecurrence(body);
    if (!out?.ok) return res.status(400).json({ ok: false, error: out?.reason || 'Invalid regression event' });
    return res.status(out.triggered?.length ? 202 : 200).json(out);
  });

  router.post('/routines', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.goalPrompt || '').trim()) {
      return res.status(400).json({ error: 'goalPrompt is required' });
    }
    const saved = req.wsCtx.upsertRoutineRecord(req.body);
    res.status(201).json({ ok: true, routine: saved });
  });

  router.put('/routines/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const existing = ctx.listRoutines().find(r => r.id === id);
    if (!existing) return res.status(404).json({ error: 'Routine not found' });
    const saved = ctx.upsertRoutineRecord({ ...existing, ...(req.body || {}), id });
    res.json({ ok: true, routine: saved });
  });

  router.delete('/routines/:id', requireAuth, requireRole('member'), (req, res) => {
    req.wsCtx.wsDb.prepare('DELETE FROM routines WHERE id = ?').run(String(req.params.id || ''));
    res.json({ ok: true, deleted: true });
  });

  router.post('/routines/:id/run', requireAuth, requireRole('member'), async (req, res) => {
    const out = await req.wsCtx.triggerRoutineById(String(req.params.id || ''), 'manual', {
      overrideQuota: req.body?.overrideQuota === true,
    });
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    if (out.quotaExceeded) {
      return res.status(429).json({
        error: `Autonomous quota limit reached (${out.quota.used5hAutonomous}/${out.quota.max5hAutonomous} in 5h). Interactive chat remains active.`,
        quotaExceeded: true,
        quota: out.quota,
      });
    }
    if (out.missingKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
        code: 'MISSING_API_KEY',
      });
    }
    res.status(202).json({ ok: true, ...out });
  });

  router.get('/routines/:id/runs', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    const routine = ctx.listRoutines().find(r => r.id === id);
    if (!routine) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: id, runs: ctx.listRoutineRuns(id, limit) });
  });

  router.get('/routines/:id/runs/:runId', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const runId = String(req.params.runId || '').trim();
    const run = req.wsCtx.getRoutineRunEntry(id, runId);
    if (!run) return res.status(404).json({ error: 'Routine run not found' });
    return res.json({ ok: true, run });
  });

  router.get('/routines/:id/webhook-secret', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.revealRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret });
  });

  router.post('/routines/:id/webhook-secret/rotate', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.rotateRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret, updatedAt: out.updatedAt });
  });

  router.post('/shares', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    let threadObj = body.thread && typeof body.thread === 'object' ? body.thread : null;
    if (!threadObj && threadId) {
      const row = ctx.wsDb.prepare('SELECT data_json FROM threads WHERE id = ?').get(threadId);
      if (row) {
        try { threadObj = JSON.parse(row.data_json); } catch {}
      }
    }
    const rawNodes = Array.isArray(body.nodes)
      ? body.nodes
      : Array.isArray(threadObj?.nodes)
        ? threadObj.nodes
        : [];
    const sanitizedNodes = rawNodes.slice(-40).map(n => ({
      role: n?.role === 'user' ? 'user' : 'model',
      text: String(n?.text || ''),
    }));
    const rawArtifacts = Array.isArray(body.artifacts)
      ? body.artifacts.slice(0, 10).map(a => ({
          id: String(a?.id || makeThreadUid('art')).slice(0, 64),
          title: String(a?.title || 'Deliverable Artifact').slice(0, 140),
          type: String(a?.type || 'markdown').slice(0, 32),
          content: String(a?.content || '').slice(0, 120_000),
          version: Number(a?.version || 1) || 1,
        }))
      : sanitizedNodes.flatMap((n, idx) =>
          n.role === 'model' ? parseArtifactsFromResponse(n.text, `sh-${idx}`).artifacts : []
        );
    if (!threadObj && !sanitizedNodes.length && !rawArtifacts.length) {
      return res.status(404).json({ error: 'Thread or deliverable not found to share' });
    }
    const shareTitle = String(body.title || threadObj?.title || rawArtifacts[0]?.title || 'Shared Deliverable').trim().slice(0, 140);
    const snap = ctx.createShareRecord({
      title: shareTitle,
      role: body.role || threadObj?.role || 'worker',
      updatedAt: threadObj?.updatedAt || new Date().toISOString().slice(0, 10),
      nodes: sanitizedNodes,
      artifacts: rawArtifacts,
    });
    const { origin } = getRequestOriginInfo(req);
    const sharePath = `/s/${snap.token}`;
    return res.status(201).json({
      ok: true,
      token: snap.token,
      sharePath,
      shareUrl: `${origin}${sharePath}`,
      share: snap,
    });
  });

  router.delete('/shares/:token', requireAuth, requireRole('member'), (req, res) => {
    const token = String(req.params.token || '').trim();
    const deleted = req.wsCtx.deleteShareRecord(token);
    return res.json({ ok: true, token, deleted });
  });

  router.get('/quota', requireAuth, (req, res) => {
    const quota = req.wsCtx.getQuotaSummary();
    let quotaToday = null;
    try {
      const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
      if (fs.existsSync(trackerQuotaPath)) {
        quotaToday = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
      }
    } catch {}
    const quotaPressure = computeQuotaPressureSnapshot({ quotaSummary: quota, quotaToday });
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      quota,
      quotaToday,
      quotaPressure,
      pilotRouting: pilotRouter?.getTelemetry?.() || null,
      cscrRouting: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.get('/routing/pilot', requireAuth, (req, res) => {
    const quota = req.wsCtx.getQuotaSummary();
    let quotaToday = null;
    try {
      const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
      if (fs.existsSync(trackerQuotaPath)) {
        quotaToday = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
      }
    } catch {}
    const quotaPressure = computeQuotaPressureSnapshot({ quotaSummary: quota, quotaToday });
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      quotaPressure,
      telemetry: pilotRouter?.getTelemetry?.() || null,
      cscrTelemetry: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.post('/routing/pilot/reset', requireAuth, requireRole('member'), (req, res) => {
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    pilotRouter?.reset?.();
    cscrRouter?.reset?.();
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      telemetry: pilotRouter?.getTelemetry?.() || null,
      cscrTelemetry: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.get('/push/vapid-public-key', requireAuth, async (req, res) => {
    const v = await req.wsCtx.getOrCreateVapidKeys();
    res.json({ ok: true, publicKey: v.publicKey });
  });

  router.post('/push/subscribe', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const sub = req.body?.subscription || req.body || {};
    const endpoint = String(sub.endpoint || '').trim();
    const p256dh = String(sub.keys?.p256dh || '').trim();
    const auth = String(sub.keys?.auth || '').trim();
    if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
      return res.status(400).json({ error: 'Valid HTTPS Web Push subscription is required.' });
    }
    const nowIso = new Date().toISOString();
    ctx.wsDb.prepare(
      'INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, updated_at=excluded.updated_at'
    ).run(endpoint, p256dh, auth, String(req.body?.label || 'Browser Device').slice(0, 64), nowIso, nowIso);
    res.json({ ok: true, subscribed: true });
  });

  router.post('/push/unsubscribe', requireAuth, requireRole('member'), (req, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) req.wsCtx.wsDb.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    res.json({ ok: true, subscribed: false });
  });

  router.post('/push/test', requireAuth, requireRole('member'), async (req, res) => {
    const result = await req.wsCtx.dispatchWebPush({
      title: 'AI KB Duet Push Test',
      body: 'Background alerts & approval notifications are active on this device.',
      kind: 'test',
      url: '/?mode=home',
    });
    res.json({ ok: true, ...result });
  });

  router.post('/workspace/schedule-digest', requireAuth, requireRole('admin'), (req, res) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = req.wsCtx.saveScheduleDigestPayload(raw, new Date().toISOString());
    res.json({ ok: true, updatedAt: saved.updatedAt });
  });

  router.get('/workspace/schedule-digest', requireAuth, (req, res) => {
    const row = req.wsCtx.wsDb.prepare('SELECT content, updated_at FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
    if (!row) return res.json({ ok: true, digest: null });
    try {
      return res.json({ ok: true, digest: JSON.parse(row.content), updatedAt: row.updated_at });
    } catch {
      return res.json({ ok: true, digest: null });
    }
  });

  router.get('/workspace/tokens/status', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const pack = ctx.getActiveDomainPack(reqPackId);
    await ctx.resolveVaultedTokensAsync({ packId: pack.id, slotDefs: pack.workspaceSlots }).catch(() => ({}));
    const slots = await ctx.getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    res.json({ ok: true, packId: pack.id, slots });
  });

  router.post('/workspace/tokens', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = sanitizeVaultPackId(req.get('x-domain-pack-id') || body.packId || body.domainPackId || ctx.getActiveDomainPack().id);
    const pack = ctx.getActiveDomainPack(reqPackId);
    const entries = Array.isArray(body.slots)
      ? body.slots
      : Array.isArray(body.entries)
        ? body.entries
        : [body];
    const out = await ctx.upsertWorkspaceVaultTokensAsync(entries, {
      packId: pack.id,
      slotDefs: pack.workspaceSlots,
    });
    if (!out.ok || !out.updatedSlots.length) {
      return res.status(400).json({ error: 'Valid Workspace slot and OAuth accessToken are required.', packId: pack.id });
    }
    if (body.syncDigest !== false) {
      void ctx.refreshScheduleDigestFromVaultAsync({ force: false, packId: pack.id }).catch(() => {});
    }
    return res.json({
      ok: true,
      packId: out.packId,
      updatedSlots: out.updatedSlots,
      slots: out.statuses,
    });
  });

  router.delete('/workspace/tokens/:slot', requireAuth, requireRole('admin'), async (req, res) => {
    const slot = String(req.params.slot || '').trim();
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const out = await req.wsCtx.deleteVaultedSlotTokenAsync({ packId: reqPackId, slot });
    res.json({
      ok: true,
      removed: out.removed,
      packId: out.packId,
      slots: out.statuses,
    });
  });

  router.post('/workspace/sync-digest', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = String(req.get('x-domain-pack-id') || body.packId || body.domainPackId || '').trim();
    try {
      const out = await ctx.refreshScheduleDigestFromVaultAsync({ force: true, packId: reqPackId });
      return res.json({
        ...out,
        slots: await ctx.getWorkspaceVaultStatusesAsync({ packId: reqPackId }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace digest sync failed') });
    }
  });

  router.get('/credentials', requireAuth, requireRole('admin'), async (req, res) => {
    const targetUrl = String(req.query.url || '').trim();
    const entries = await req.wsCtx.listCredentialEntriesAsync({ targetUrl });
    return res.json({
      ok: true,
      entries,
      onepassword: getOnePasswordStatus(process.env),
    });
  });

  router.post('/credentials', requireAuth, requireRole('admin'), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await req.wsCtx.upsertCredentialEntryAsync(body);
    if (!out.ok) {
      return res.status(400).json({ error: out.error });
    }
    return res.status(body.id ? 200 : 201).json({
      ok: true,
      entry: out.entry,
      entries: out.entries,
    });
  });

  router.delete('/credentials/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const id = String(req.params.id || '').trim();
    const out = await req.wsCtx.deleteCredentialEntryAsync(id);
    return res.json({
      ok: true,
      removed: out.removed,
      entries: out.entries,
    });
  });

  router.get('/credentials/onepassword/status', requireAuth, requireRole('admin'), (_req, res) => {
    return res.json({ ok: true, ...getOnePasswordStatus(process.env) });
  });

  router.get('/credentials/onepassword/items', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const vaultId = String(req.query.vaultId || '').trim();
      const out = await listOnePasswordItems({ env: process.env, vaultId, fetchImpl });
      return res.status(out.configured ? 200 : 503).json({ ok: out.configured, ...out });
    } catch (err) {
      return res.status(502).json({ ok: false, error: String(err?.message || 'Failed to query 1Password items.') });
    }
  });

  const issuePasskeyApprovalChallenge = async (req, res, kind = 'credential_inject') => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const meta = {
      kind: kind === 'approval_action' ? 'approval_action' : 'credential_inject',
      userId: req.edgeAuth?.userId || DEFAULT_OWNER_USER_ID,
      jobId: String(body.jobId || '').trim().slice(0, 64),
      approvalId: String(body.approvalId || '').trim().slice(0, 80),
      toolName: String(body.toolName || '').trim().slice(0, 120),
      argDigestSha256: String(body.argDigestSha256 || '').trim().slice(0, 128),
      hardBlockCategory: String(body.hardBlockCategory || '').trim().slice(0, 48),
      tainted: Boolean(body.tainted),
    };
    await saveAuthChallengeAsync({
      challenge,
      kind: meta.kind,
      expiresAtMs: nowMs + 180_000,
      meta,
    });
    const { hostname } = getRequestOriginInfo(req);
    const userPasskeys = req.edgeAuth?.userId
      ? await authService.listPasskeysForUser(req.edgeAuth.userId)
      : [];
    const allowIds = userPasskeys.length
      ? await authService.getPasskeyLoginAllowList(req.edgeAuth?.user?.email || '')
      : [];
    const legacyCreds = !allowIds.length && (!req.edgeAuth?.userId || req.edgeAuth?.userId === DEFAULT_OWNER_USER_ID)
      ? db.prepare('SELECT credential_id, transports_json FROM passkeys').all().map(c => {
          let transports = [];
          try { transports = JSON.parse(c.transports_json || '[]'); } catch {}
          return { id: c.credential_id, type: 'public-key', transports };
        })
      : allowIds;
    return res.json({
      ok: true,
      passkeyRequired: true,
      enrollmentRequired: legacyCreds.length === 0,
      passkeyCount: legacyCreds.length,
      challenge,
      rpId: hostname,
      argDigestSha256: meta.argDigestSha256,
      allowCredentials: legacyCreds,
    });
  };

  router.post('/credentials/approval-challenge', requireAuth, (req, res) => {
    return issuePasskeyApprovalChallenge(req, res, 'credential_inject');
  });

  router.post('/approvals/challenge', requireAuth, requireRole('member'), (req, res) => {
    return issuePasskeyApprovalChallenge(req, res, 'approval_action');
  });

  const getPasskeyCount = (userId = '') => {
    if (userId) {
      const row = db
        .prepare("SELECT COUNT(*) AS cnt FROM user_identities WHERE user_id = ? AND provider = 'passkey'")
        .get(userId);
      if (Number(row?.cnt || 0) > 0) return Number(row.cnt);
    }
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get();
    const idRow = db.prepare("SELECT COUNT(*) AS cnt FROM user_identities WHERE provider = 'passkey'").get();
    return Math.max(Number(row?.cnt || 0), Number(idRow?.cnt || 0));
  };

  const getPasskeyCountAsync = async (userId = '') => {
    if (!isPg) return getPasskeyCount(userId);
    if (userId) {
      const row = await tenantDb.queryOne(
        "SELECT COUNT(*) AS cnt FROM user_identities WHERE user_id = ? AND provider = 'passkey'",
        [userId]
      );
      if (Number(row?.cnt || 0) > 0) return Number(row.cnt);
    }
    const idRow = await tenantDb.queryOne("SELECT COUNT(*) AS cnt FROM user_identities WHERE provider = 'passkey'");
    return Number(idRow?.cnt || 0);
  };

  const verifyActionApprovalPasskey = async (req, assertion = null, expectedMeta = {}) => {
    const body = assertion && typeof assertion === 'object' ? assertion : {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    if (!credentialId || !challenge) {
      return { ok: false, status: 401, code: 'passkey_required', error: 'Passkey assertion and challenge are required.' };
    }
    const chRow = await consumeAuthChallengeAsync(challenge, ['credential_inject', 'approval_action']);
    if (!chRow) {
      return { ok: false, status: 401, code: 'challenge_invalid', error: 'Expired or invalid authorization challenge.' };
    }
    let chMeta = {};
    try { chMeta = JSON.parse(String(chRow.meta_json || '{}')); } catch {}

    const expectedDigest = String(expectedMeta?.expectedArgDigestSha256 || '').trim();
    const challengeDigest = String(chMeta?.argDigestSha256 || '').trim();
    if (expectedDigest && challengeDigest && expectedDigest !== challengeDigest) {
      return {
        ok: false,
        status: 409,
        code: 'arg_digest_mismatch',
        error: 'Passkey challenge argument digest does not match submitted action arguments.',
      };
    }
    const expectedAppId = String(expectedMeta?.expectedApprovalId || '').trim();
    if (expectedAppId && chMeta?.approvalId && chMeta.approvalId !== expectedAppId) {
      return {
        ok: false,
        status: 409,
        code: 'approval_id_mismatch',
        error: 'Passkey challenge approval ID mismatch.',
      };
    }
    const expectedJobId = String(expectedMeta?.expectedJobId || '').trim();
    if (expectedJobId && chMeta?.jobId && chMeta.jobId !== expectedJobId) {
      return {
        ok: false,
        status: 409,
        code: 'job_id_mismatch',
        error: 'Passkey challenge job ID mismatch.',
      };
    }

    let publicKeySpki = '';
    let algorithm = -7;
    let previousSignCount = 0;
    let identId = '';

    const identRow = isPg
      ? await tenantDb.queryOne(
          "SELECT identity_id, user_id, credential_json FROM user_identities WHERE provider = 'passkey' AND subject = ?",
          [credentialId]
        )
      : db
          .prepare("SELECT identity_id, user_id, credential_json FROM user_identities WHERE provider = 'passkey' AND subject = ?")
          .get(credentialId);
    if (identRow) {
      let cred = {};
      try {
        cred =
          typeof identRow.credential_json === 'object' && identRow.credential_json !== null
            ? identRow.credential_json
            : JSON.parse(identRow.credential_json || '{}');
      } catch {}
      publicKeySpki = cred.publicKeySpki || '';
      algorithm = Number(cred.algorithm || -7);
      previousSignCount = Number(cred.signCount || 0);
      identId = identRow.identity_id;
    } else {
      const pk = db.prepare('SELECT * FROM passkeys WHERE credential_id = ?').get(credentialId);
      if (!pk) {
        return { ok: false, status: 401, code: 'passkey_not_found', error: 'Registered passkey credential not found.' };
      }
      publicKeySpki = pk.public_key_spki;
      algorithm = Number(pk.algorithm || -7);
      previousSignCount = Number(pk.sign_count || 0);
    }

    const resp = body.response || {};
    const { hostname } = getRequestOriginInfo(req);
    const ver = await verifyPasskeyAssertionResponse({
      clientDataJSONB64U: resp.clientDataJSON,
      authenticatorDataB64U: resp.authenticatorData,
      signatureB64U: resp.signature,
      expectedChallenge: challenge,
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
      publicKeySpki,
      algorithm,
      previousSignCount,
    });
    if (!ver.ok) {
      return { ok: false, status: 401, code: 'passkey_invalid', error: ver.error || 'Passkey verification failed.' };
    }
    if (identId && identRow) {
      let cred = {};
      try {
        cred =
          typeof identRow.credential_json === 'object' && identRow.credential_json !== null
            ? identRow.credential_json
            : JSON.parse(identRow.credential_json || '{}');
      } catch {}
      cred.signCount = ver.signCount;
      if (isPg) {
        await tenantDb.exec('UPDATE user_identities SET credential_json = ? WHERE identity_id = ?', [
          JSON.stringify(cred),
          identId,
        ]);
      } else {
        db.prepare('UPDATE user_identities SET credential_json = ? WHERE identity_id = ?').run(JSON.stringify(cred), identId);
      }
    }
    if (!isPg) {
      db.prepare('UPDATE passkeys SET sign_count = ? WHERE credential_id = ?').run(ver.signCount, credentialId);
    }
    return { ok: true, credentialId, argDigestSha256: challengeDigest || expectedDigest };
  };

  const verifyCredentialApprovalPasskey = (req, assertion = null, expectedMeta = {}) =>
    verifyActionApprovalPasskey(req, assertion, expectedMeta);

  router.get('/jobs', requireAuth, async (req, res) => {
    const jobs = serverJobStore
      ? (serverJobStore.listJobsAsync
          ? await serverJobStore.listJobsAsync([], { workspaceId: req.edgeAuth.workspaceId })
          : serverJobStore.listJobs([], { workspaceId: req.edgeAuth.workspaceId }))
      : [];
    res.json({ ok: true, workspaceId: req.edgeAuth.workspaceId, jobs });
  });

  // -------------------------------------------------------------------------
  // Durable Agent Runs & Persistent Cloud VM Workspace Routes (Edge Parity)
  // -------------------------------------------------------------------------
  router.get('/runs', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.json({ ok: true, workspaceId: req.edgeAuth.workspaceId, runs: [] });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const status = String(req.query.status || '').trim();
    const runs = serverRunStore.listRunsAsync
      ? await serverRunStore.listRunsAsync({ limit, status, workspaceId: req.edgeAuth.workspaceId })
      : serverRunStore.listRuns({ limit, status, workspaceId: req.edgeAuth.workspaceId });
    res.json({
      ok: true,
      runtime: 'express',
      workspaceId: req.edgeAuth.workspaceId,
      runs,
    });
  });

  router.get('/runs/:runId', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    return res.json({ ok: true, ...run });
  });

  router.get('/runs/:runId/events', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    const afterSeq = Math.max(0, Number(req.query.afterSeq ?? req.get('last-event-id')) || 0);
    const events = serverRunStore.getEventsAfterAsync
      ? await serverRunStore.getEventsAfterAsync(runId, afterSeq)
      : serverRunStore.getEventsAfter(runId, afterSeq);
    if (String(req.query.format || '') === 'json') {
      return res.json({ ok: true, run, events, steps: events.map(e => e.step) });
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    const sendEvt = (eventName, payload, id) => {
      try {
        if (id !== undefined) res.write(`id: ${id}\n`);
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };
    sendEvt('run_state', { type: 'run_state', seq: run.currentStep, run });
    for (const evt of events) {
      sendEvt(evt.type, evt, evt.seq);
    }
    if (['completed', 'failed', 'cancelled', 'budget_exceeded'].includes(run.status)) {
      sendEvt('run_settled', { type: 'run_settled', seq: run.currentStep, status: run.status, run });
      res.end();
      return;
    }
    let closed = false;
    const unsub = serverRunStore.subscribe(runId, evt => {
      if (closed) return;
      sendEvt(evt.type, evt, evt.seq);
      if (evt.type === 'run_settled') {
        closed = true;
        unsub();
        res.end();
      }
    });
    req.on('close', () => {
      closed = true;
      unsub();
    });
  });

  router.post('/runs/:runId/cancel', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    if (run.jobId && serverJobStore) {
      if (serverJobStore.cancelJobAsync) await serverJobStore.cancelJobAsync(run.jobId);
      else serverJobStore.cancelJob(run.jobId);
    }
    const cancelled = serverRunStore.cancelRunAsync
      ? await serverRunStore.cancelRunAsync(runId)
      : serverRunStore.cancelRun(runId);
    return res.json({ ok: true, run: cancelled });
  });

  router.get('/workspace/files', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.json({ ok: true, files: [], workspaceId: req.edgeAuth.workspaceId });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const dirPath = String(req.query.path || '.');
    try {
      await serverSandbox.ensureWorkspace(workspaceId);
      const out = await serverSandbox.listFiles(workspaceId, dirPath);
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to list files' });
      return res.json({
        ...out,
        lease: serverSandbox.getLeaseStatus(workspaceId),
        networkPolicy: serverSandbox.getWorkspaceNetworkPolicy?.(workspaceId) || 'offline',
        isolation: dockerSandboxAdapter?.getIsolationStatus?.() || serverSandbox.getIsolationCapabilities?.() || null,
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace list failed') });
    }
  });

  router.get('/workspace/file', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.status(404).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const filePath = String(req.query.path || '').trim();
    if (!filePath) return res.status(400).json({ error: 'path is required' });
    try {
      const out = await serverSandbox.readFile(workspaceId, filePath, Number(req.query.maxChars) || 32_000);
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to read file' });
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace read failed') });
    }
  });

  router.post('/workspace/write', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = await serverSandbox.writeFile(workspaceId, req.body?.path || '', req.body?.content ?? '');
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to write file' });
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace write failed') });
    }
  });

  router.post('/workspace/snapshot', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = await serverSandbox.snapshot(workspaceId);
      if (req.body?.includeArchiveB64) {
        const bytes = serverSandbox.getSnapshotArchiveBytes?.(workspaceId);
        if (bytes) out.archiveB64 = bytes.toString('base64');
      }
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace snapshot failed') });
    }
  });

  router.post('/workspace/hibernate', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = dockerSandboxAdapter?.hibernate
        ? await dockerSandboxAdapter.hibernate(workspaceId)
        : await serverSandbox.hibernate(workspaceId);
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace hibernate failed') });
    }
  });

  router.get('/workspace/network-policy', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    return res.json({
      ok: true,
      workspaceId,
      networkPolicy: serverSandbox.getWorkspaceNetworkPolicy?.(workspaceId) || 'offline',
      isolation: dockerSandboxAdapter?.getIsolationStatus?.() || serverSandbox.getIsolationCapabilities?.() || null,
    });
  });

  router.post('/workspace/network-policy', requireAuth, requireRole('admin'), (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const out = dockerSandboxAdapter?.setWorkspaceNetworkPolicy
      ? dockerSandboxAdapter.setWorkspaceNetworkPolicy(workspaceId, req.body?.networkPolicy || 'offline')
      : serverSandbox.setWorkspaceNetworkPolicy?.(workspaceId, req.body?.networkPolicy || 'offline') || { ok: false };
    return res.json(out);
  });

  router.get('/workspace/taint', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    return res.json(serverSandbox.getWorkspaceTaintStatus?.(workspaceId) || { ok: true, workspaceId, workspaceTainted: false, fileCount: 0, files: {} });
  });

  router.post('/workspace/taint/clear', requireAuth, requireRole('admin'), (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const targetPath = String(req.body?.path || '').trim();
    const out = serverSandbox.clearWorkspaceTaint?.(workspaceId, targetPath) || { ok: false };
    try {
      if (out?.ok) {
        req.wsCtx.cavIndex.recordTaintStatus({
          workspaceId,
          taintState: out,
          episodes: req.wsCtx.collectLiveEpisodesForCav(200),
        });
      }
    } catch {}
    return res.json(out);
  });

  // -------------------------------------------------------------------------
  // P2: Outbox & Deliverables Queue Routes
  // -------------------------------------------------------------------------
  router.get('/outbox', requireAuth, (req, res) => {
    const status = String(req.query.status || 'active');
    if (status === 'active' || status === 'unread') {
      try { req.wsCtx.pruneProactiveQueues?.(); } catch {}
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || DEFAULT_OUTBOX_LIMIT));
    const items = req.wsCtx.listOutboxItems({ status, limit });
    const summary = buildOutboxDigestSummary(items);
    res.json({ ok: true, items, summary });
  });

  router.post('/outbox', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.title || '').trim()) {
      return res.status(400).json({ error: 'title is required' });
    }
    const item = req.wsCtx.addOutboxItem(req.body);
    res.status(201).json({ ok: true, item });
  });

  router.post('/outbox/:id/read', requireAuth, requireRole('member'), (req, res) => {
    const result = req.wsCtx.markOutboxItemRead(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/:id/dismiss', requireAuth, requireRole('member'), (req, res) => {
    const result = req.wsCtx.dismissOutboxItem(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/clear', requireAuth, requireRole('member'), (req, res) => {
    res.json(req.wsCtx.clearOutbox());
  });

  // -------------------------------------------------------------------------
  // P2: Event Inbox & Follow-Up Routes
  // -------------------------------------------------------------------------
  router.get('/followups', requireAuth, (req, res) => {
    const status = String(req.query.status || 'pending');
    if (status === 'pending') {
      try { req.wsCtx.pruneProactiveQueues?.(); } catch {}
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    res.json({ ok: true, followups: req.wsCtx.listFollowups({ status, limit }) });
  });

  router.post('/followups', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.prompt || '').trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    const item = req.wsCtx.addFollowup(req.body);
    res.status(201).json({ ok: true, followup: item });
  });

  router.delete('/followups/:id', requireAuth, requireRole('member'), (req, res) => {
    res.json(req.wsCtx.cancelFollowup(String(req.params.id || '')));
  });

  // -------------------------------------------------------------------------
  // P2: Local Companion Node Lease Routes
  // -------------------------------------------------------------------------
  router.get('/node/status', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getLocalNodeStatus() });
  });

  router.post('/node/pair', requireAuth, requireRole('admin'), (req, res) => {
    res.status(201).json(req.wsCtx.pairLocalNode(req.body || {}));
  });

  router.post('/node/renew-lease', requireAuth, requireRole('admin'), (req, res) => {
    const { nodeId, leaseMs } = req.body || {};
    res.json(req.wsCtx.renewLocalNodeLease(nodeId, leaseMs));
  });

  router.post('/node/revoke', requireAuth, requireRole('admin'), (req, res) => {
    const { nodeId } = req.body || {};
    res.json(req.wsCtx.revokeLocalNode(nodeId));
  });

  router.post('/node/validate-command', requireAuth, (req, res) => {
    const cmd = String(req.body?.command || '');
    res.json(validateLocalNodeCommand(cmd));
  });

  // -------------------------------------------------------------------------
  // Proactive Policy, Prospective Memory & 3T Calibration Routes
  // -------------------------------------------------------------------------
  router.get('/proactive', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const telemetry = ctx.getStudyTelemetrySnapshot();
    const domainTelemetry = {
      syncedAtMs: telemetry.syncedAtMs,
      pendingReviews: telemetry.pendingReviews ?? telemetry.dueCards,
      signalsCount: Array.isArray(telemetry.signals) ? telemetry.signals.length : telemetry.mistakes.length,
      benchmarksCount: Array.isArray(telemetry.benchmarks) ? telemetry.benchmarks.length : telemetry.mocks.length,
      nextMilestoneDays: telemetry.nextMilestoneDays ?? telemetry.prelimsDays,
      milestoneLabel: telemetry.milestoneLabel || 'Milestone',
    };
    res.json({
      ok: true,
      calibration: ctx.getProactiveCalibration(),
      intentions: ctx.getProspectiveIntentions(),
      auditLog: ctx.getProactiveAuditLog(),
      domainTelemetry,
      telemetrySummary: {
        syncedAtMs: telemetry.syncedAtMs,
        dueCards: telemetry.dueCards,
        mistakesCount: telemetry.mistakes.length,
        mocksCount: telemetry.mocks.length,
        prelimsDays: telemetry.prelimsDays,
      },
      knowledgeGraphStats: ctx.kgStore.listGraphSnapshot({ limit: 1 }).stats,
      prewarm: ctx.getPrewarmStatus(),
      ingestion: {
        cursors: ctx.listIngestionCursors(),
        webhookSources: ctx.listWebhookSources(),
        recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
        wakeGateStats: ctx.getWakeGateStats(),
      },
    });
  });

  router.post('/proactive/prewarm', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await ctx.runIdlePrewarmPassAsync({
      force: body.force === true,
      reason: String(body.reason || 'api_prewarm').slice(0, 48),
      nowMs: Number.isFinite(Number(body.nowMs)) ? Number(body.nowMs) : Date.now(),
    });
    res.json({
      ...out,
      prewarm: ctx.getPrewarmStatus(),
    });
  });

  router.get('/knowledge-graph', requireAuth, (req, res) => {
    const sourceKind = String(req.query.sourceKind || 'all').trim();
    const taintStatus = String(req.query.taintStatus || 'all').trim();
    const query = String(req.query.q || req.query.query || '').trim();
    const limit = Math.max(1, Math.min(120, Number(req.query.limit) || 50));
    const startMs = Number(req.query.startMs) || 0;
    const endMs = Number(req.query.endMs) || 0;
    const asOfMs = Number(req.query.asOfMs) || 0;
    const recencyDays = Number(req.query.recencyDays) || 0;
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const snap = req.wsCtx.kgStore.listGraphSnapshot({
      sourceKind,
      taintStatus,
      query,
      limit,
      startMs,
      endMs,
      asOfMs,
      recencyDays,
      dateFrom,
      dateTo,
    });
    res.json({ ok: true, ...snap });
  });

  router.post('/knowledge-graph/query', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.kgStore.queryRelevantGraphContext({
      query: String(body.query || body.q || ''),
      topicScope: String(body.topicScope || ''),
      sourceKind: String(body.sourceKind || 'all'),
      limitEntities: Math.max(1, Math.min(50, Number(body.limitEntities) || 10)),
      limitEpisodes: Math.max(1, Math.min(50, Number(body.limitEpisodes) || 10)),
      startMs: body.startMs,
      endMs: body.endMs,
      asOfMs: body.asOfMs,
      dateFrom: body.dateFrom,
      dateTo: body.dateTo,
      recencyDays: body.recencyDays,
      timeRange: body.timeRange,
      useGraphIndex: body.useGraphIndex,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/knowledge-graph/compare', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.kgStore.compareGraphTimeWindows({
      baselineWindow: body.baselineWindow || {},
      targetWindow: body.targetWindow || {},
      query: String(body.query || ''),
      topicScope: String(body.topicScope || ''),
      sourceKind: String(body.sourceKind || 'all'),
      entityTypes: Array.isArray(body.entityTypes) ? body.entityTypes : null,
      limit: Math.max(1, Math.min(30, Number(body.limit) || 10)),
    });
    res.json({ ok: true, ...out });
  });

  router.post('/knowledge-graph/timeline', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const out = await req.wsCtx.kgStore.queryEpisodicTimeline({
        query: String(body.query || ''),
        topicScope: String(body.topicScope || ''),
        entityKey: String(body.entityKey || ''),
        sourceKind: String(body.sourceKind || 'all'),
        startMs: body.startMs,
        endMs: body.endMs,
        asOfMs: body.asOfMs,
        dateFrom: body.dateFrom,
        dateTo: body.dateTo,
        recencyDays: body.recencyDays,
        timeRange: body.timeRange,
        maxHops: Math.max(1, Math.min(6, Number(body.maxHops) || 4)),
        limitEpisodes: Math.max(1, Math.min(25, Number(body.limitEpisodes) || 12)),
        direction: String(body.direction || 'both'),
        includeQuarantined: Boolean(body.includeQuarantined),
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Episodic timeline query failed') });
    }
  });

  router.get('/knowledge-graph/facts', requireAuth, (req, res) => {
    const episodeId = String(req.query.episodeId || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    const includeQuarantined = String(req.query.includeQuarantined || '') === '1';
    const out = req.wsCtx.kgStore.getEpisodeFactsAndLinks({ episodeId, includeQuarantined, limit });
    if (!out.ok) return res.status(out.quarantined ? 403 : 404).json(out);
    return res.json(out);
  });

  router.get('/knowledge-graph/history', requireAuth, (req, res) => {
    const entityKey = String(req.query.entityKey || '').trim();
    const edgeId = String(req.query.edgeId || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const hist = req.wsCtx.kgStore.getEntityHistory({ entityKey, edgeId, limit });
    res.json({ ok: true, ...hist });
  });

  router.post('/knowledge-graph/resolve', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = body.action === 'discard' ? 'discard' : 'approve';
    const out = ctx.kgStore.resolveQuarantinedEpisode({
      episodeId: String(body.episodeId || ''),
      action,
      endorsedBy: req.tenantUser?.userId || 'workspace_member',
      endorsementId: String(body.endorsementId || ''),
    });
    if (!out.ok) return res.status(out.tampered ? 409 : 404).json(out);
    if (action === 'approve' && out.summary) {
      const nextMem = ctx.kgStore.projectMemorySummary({
        existingMemory: ctx.getMeta('projectMemory', ''),
      });
      const nowIso = new Date().toISOString();
      ctx.setMeta('projectMemory', nextMem, nowIso);
      ctx.bumpRevision(nowIso);
    }
    try {
      ctx.cavIndex.syncFromLiveState({
        kgEpisodes: ctx.collectLiveEpisodesForCav(200),
        workspaceId: ctx.workspaceId,
        workspaceTaint: serverSandbox?.getWorkspaceTaintStatus?.(ctx.workspaceId) || null,
      });
    } catch {}
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    return res.json({ ...out, stats: ctx.kgStore.listGraphSnapshot({ limit: 1 }).stats });
  });

  router.post('/knowledge-graph/consolidate', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Number(body.nowMs) > 0 ? Number(body.nowMs) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    try {
      const digestRow = ctx.wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (digestRow?.content) {
        const upDoc = extractGraphUpdatesFromWorkspaceDoc({
          keyPath: 'workspace/schedule_digest.json',
          content: digestRow.content,
          nowMs,
        });
        ctx.kgStore.upsertGraphUpdates({ ...upDoc, nowMs });
      }
      const sleepRes = ctx.runMemorySleepConsolidation
        ? ctx.runMemorySleepConsolidation({
            nowMs,
            ...(Number(body.maxActiveEpisodes) > 0 ? { maxActiveEpisodes: Number(body.maxActiveEpisodes) } : {}),
            ...(body.minUtility !== undefined ? { minUtility: Number(body.minUtility) } : {}),
            ...(body.minNoveltyThreshold !== undefined ? { minNoveltyThreshold: Number(body.minNoveltyThreshold) } : {}),
          })
        : (() => {
            const nextMemory = ctx.kgStore.projectMemorySummary({ existingMemory: ctx.getMeta('projectMemory', '') });
            ctx.setMeta('projectMemory', nextMemory, nowIso);
            ctx.kgStore.pruneOldRecords();
            return {
              ok: true,
              projectMemoryLength: nextMemory.length,
              forgottenEpisodesCount: 0,
              prunedMemoryEntriesCount: 0,
              lightMem: null,
            };
          })();
      const rememIndexed = ctx.kgStore.indexEpisodicGistsAndFacts({ nowMs });
      ctx.bumpRevision(nowIso);
      emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
      return res.json({
        ok: true,
        projectMemoryLength: Number(sleepRes.projectMemoryLength || 0),
        sleepMaintenance: sleepRes,
        rememIndexed,
        ...ctx.kgStore.listGraphSnapshot({ limit: 25 }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Knowledge graph consolidation failed') });
    }
  });

  router.post('/proactive/telemetry', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const saved = ctx.saveStudyTelemetrySnapshot(body.domainState || body.studyState || body, nowMs);
    const queuePruneResult = ctx.pruneProactiveQueues?.({
      studyState: saved,
      nowMs,
    }) || { totalPruned: 0, currentStateHash: '' };
    let evaluation = null;
    if (body.evaluateNow === true) {
      const evOut = await ctx.evaluateServerProactiveCuesAsync({
        focusState: String(body.focusState || saved.focusStateHint || 'idle'),
        recordDecision: body.recordDecision !== false,
      });
      evaluation = evOut.evaluation;
    }
    res.json({
      ok: true,
      syncedAtMs: saved.syncedAtMs,
      prunedQueues: {
        totalPruned: queuePruneResult.totalPruned || 0,
        currentStateHash: queuePruneResult.currentStateHash || '',
      },
      domainTelemetry: {
        syncedAtMs: saved.syncedAtMs,
        pendingReviews: saved.pendingReviews ?? saved.dueCards,
        signalsCount: Array.isArray(saved.signals) ? saved.signals.length : saved.mistakes.length,
        benchmarksCount: Array.isArray(saved.benchmarks) ? saved.benchmarks.length : saved.mocks.length,
        nextMilestoneDays: saved.nextMilestoneDays ?? saved.prelimsDays,
        milestoneLabel: saved.milestoneLabel || 'Milestone',
      },
      telemetrySummary: {
        syncedAtMs: saved.syncedAtMs,
        dueCards: saved.dueCards,
        mistakesCount: saved.mistakes.length,
        mocksCount: saved.mocks.length,
        prelimsDays: saved.prelimsDays,
      },
      ...(evaluation ? { evaluation } : {}),
    });
  });

  router.post('/proactive/intentions', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const nowIso = new Date().toISOString();
    const item = normalizeProspectiveIntention(raw);
    const existing = ctx.getProspectiveIntentions().filter(x => x.id !== item.id);
    const intentions = ctx.saveProspectiveIntentions([item, ...existing], nowIso);
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.status(201).json({ ok: true, intention: item, intentions });
  });

  router.delete('/proactive/intentions/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const nowIso = new Date().toISOString();
    const intentions = ctx.saveProspectiveIntentions(ctx.getProspectiveIntentions().filter(x => x.id !== id), nowIso);
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, deleted: true, intentions });
  });

  router.post('/proactive/feedback', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let nextCal = ctx.getProactiveCalibration();
    if (typeof body.dndEnabled === 'boolean') nextCal.dndEnabled = body.dndEnabled;
    if (body.posture) nextCal.posture = String(body.posture);
    if (body.outcome) {
      nextCal = recordInterventionFeedback(nextCal, body.outcome, nowMs);
    }
    const calibration = ctx.saveProactiveCalibration(nextCal, nowIso);
    if (body.auditEntry && typeof body.auditEntry === 'object') {
      ctx.appendProactiveAudit(body.auditEntry, nowIso);
    }
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, calibration, auditLog: ctx.getProactiveAuditLog() });
  });

  router.post('/proactive/replay', requireAuth, async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const intention = body.intention || ctx.getProspectiveIntentions().find(x => x.id === body.intentionId);
    if (!intention) return res.status(404).json({ error: 'Intention not found' });
    const studyState = await ctx.buildServerStudyStateAsync({ overrideStudyState: body.studyState || null });
    const replay = runHistoricalReplayCheck(intention, studyState);
    res.json({ ok: true, replay });
  });

  router.post('/proactive/evaluate', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.studyState && typeof body.studyState === 'object' && Object.keys(body.studyState).length > 0) {
      ctx.saveStudyTelemetrySnapshot(body.studyState, Date.now());
    }
    const out = await ctx.evaluateServerProactiveCuesAsync({
      overrideStudyState: body.useServerState === true ? null : body.studyState || null,
      focusState: String(body.focusState || ''),
      recordDecision: body.recordDecision !== false,
    });
    res.json({
      ok: true,
      evaluation: out.evaluation,
      calibration: out.calibration,
      auditLog: out.auditLog,
      usedServerStudyState: !(body.studyState && Object.keys(body.studyState).length > 0),
    });
  });

  // -------------------------------------------------------------------------
  // Event Ingestion Status, Manual Sync & Custom Webhook Sources CRUD
  // -------------------------------------------------------------------------
  router.get('/ingest/status', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const telemetry = ctx.getStudyTelemetrySnapshot();
    res.json({
      ok: true,
      cursors: ctx.listIngestionCursors(),
      webhookSources: ctx.listWebhookSources(),
      recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
      wakeGateStats: ctx.getWakeGateStats(),
      domainTelemetry: {
        syncedAtMs: telemetry.syncedAtMs,
        pendingReviews: telemetry.pendingReviews ?? telemetry.dueCards,
        signalsCount: Array.isArray(telemetry.signals) ? telemetry.signals.length : telemetry.mistakes.length,
        benchmarksCount: Array.isArray(telemetry.benchmarks) ? telemetry.benchmarks.length : telemetry.mocks.length,
      },
      telemetrySummary: {
        syncedAtMs: telemetry.syncedAtMs,
        dueCards: telemetry.dueCards,
        mistakesCount: telemetry.mistakes.length,
        mocksCount: telemetry.mocks.length,
      },
      pushConfigured: {
        gmailPubSub: Boolean(gmailPubSubTopic),
        calendarWatch: /^https:\/\//i.test(String(watchPublicBaseUrl || '').trim()),
      },
    });
  });

  router.post('/ingest/sync', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: String(body.slot || '').trim().toLowerCase(),
      providers: Array.isArray(body.providers) ? body.providers : null,
      evaluateCues: body.evaluateCues !== false,
    });
    res.json({
      ...out,
      cursors: ctx.listIngestionCursors(),
      recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
    });
  });

  router.get('/ingest/sources', requireAuth, (req, res) => {
    res.json({ ok: true, sources: req.wsCtx.listWebhookSources() });
  });

  router.post('/ingest/sources', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!String(body.label || body.name || '').trim()) {
      return res.status(400).json({ error: 'Webhook source label is required.' });
    }
    const nowMs = Date.now();
    const norm = normalizeWebhookSourceRecord(body, { nowMs });
    const existing = ctx.wsDb.prepare('SELECT id, secret_hash FROM webhook_sources WHERE id = ?').get(norm.id);
    const plainSecret = existing ? '' : `whsec_${randomTokenBase64Url(24)}`;
    const secretHash = existing ? existing.secret_hash : sha256Hex(plainSecret);
    ctx.wsDb.prepare(
      `INSERT INTO webhook_sources (
        id, label, subject, topic_tags_json, default_priority, target_routine_id,
        auto_triage, secret_hash, enabled, last_event_at_ms, event_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label=excluded.label,
        subject=excluded.subject,
        topic_tags_json=excluded.topic_tags_json,
        default_priority=excluded.default_priority,
        target_routine_id=excluded.target_routine_id,
        auto_triage=excluded.auto_triage,
        enabled=excluded.enabled,
        updated_at=excluded.updated_at`
    ).run(
      norm.id,
      norm.label,
      norm.subject,
      JSON.stringify(norm.topicTags),
      norm.defaultPriority,
      norm.targetRoutineId,
      norm.autoTriage ? 1 : 0,
      secretHash,
      norm.enabled ? 1 : 0,
      norm.lastEventAtMs,
      norm.eventCount,
      norm.createdAt,
      norm.updatedAt
    );
    const saved = ctx.listWebhookSources().find(s => s.id === norm.id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    return res.status(existing ? 200 : 201).json({
      ok: true,
      source: saved,
      webhookPath: `/api/edge/ingest/webhooks/${encodeURIComponent(norm.id)}?workspaceId=${encodeURIComponent(ctx.workspaceId)}`,
      ...(plainSecret ? { webhookSecret: plainSecret } : {}),
    });
  });

  router.put('/ingest/sources/:id', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const existing = ctx.wsDb.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Webhook source not found' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let existingTags = [];
    try { existingTags = JSON.parse(existing.topic_tags_json || '[]'); } catch {}
    const norm = normalizeWebhookSourceRecord(
      {
        id,
        label: body.label ?? existing.label,
        subject: body.subject ?? existing.subject,
        topicTags: body.topicTags ?? existingTags,
        defaultPriority: body.defaultPriority ?? existing.default_priority,
        targetRoutineId: body.targetRoutineId ?? existing.target_routine_id,
        autoTriage: body.autoTriage ?? Boolean(existing.auto_triage),
        enabled: body.enabled ?? Boolean(existing.enabled),
        createdAt: existing.created_at,
      },
      { nowMs: Date.now() }
    );
    ctx.wsDb.prepare(
      'UPDATE webhook_sources SET label=?, subject=?, topic_tags_json=?, default_priority=?, target_routine_id=?, auto_triage=?, enabled=?, updated_at=? WHERE id=?'
    ).run(
      norm.label,
      norm.subject,
      JSON.stringify(norm.topicTags),
      norm.defaultPriority,
      norm.targetRoutineId,
      norm.autoTriage ? 1 : 0,
      norm.enabled ? 1 : 0,
      norm.updatedAt,
      id
    );
    const saved = ctx.listWebhookSources().find(s => s.id === id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    return res.json({ ok: true, source: saved });
  });

  router.delete('/ingest/sources/:id', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    ctx.wsDb.prepare('DELETE FROM webhook_sources WHERE id = ?').run(id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, deleted: true, sources: ctx.listWebhookSources() });
  });

  router.get('/standing-rules', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getStandingRulesSnapshot() });
  });

  router.post('/standing-rules', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.upsertStandingRule(body, body.meta || {});
    if (!out.ok) {
      return res.status(out.hardBlocked ? 403 : 400).json(out);
    }
    return res.status(201).json(out);
  });

  router.put('/standing-rules/:id', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.toggleStandingRule(req.params.id, body);
    if (!out.ok) {
      return res.status(out.status || 400).json(out);
    }
    return res.json(out);
  });

  router.delete('/standing-rules/:id', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.deleteStandingRule(req.params.id);
    if (!out.ok) {
      return res.status(out.status || 404).json(out);
    }
    return res.json(out);
  });

  router.post('/standing-rules/evaluate', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const evaluation = req.wsCtx.evaluateStandingRuleForTool({
      toolName: String(body.toolName || ''),
      args: body.args && typeof body.args === 'object' ? body.args : {},
      connectorId: String(body.connectorId || ''),
      workspaceSlot: String(body.workspaceSlot || ''),
      taintedReasons: Array.isArray(body.taintedReasons) ? body.taintedReasons : [],
      meta: body.meta && typeof body.meta === 'object' ? body.meta : {},
    });
    res.json({ ok: true, evaluation });
  });

  router.get('/domain-packs', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getDomainPacksState() });
  });

  router.post('/domain-packs/active', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.setActiveDomainPackId(String(body.packId || body.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.put('/domain-packs/:id', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.upsertDomainPack(body, String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.delete('/domain-packs/:id', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.deleteOrResetDomainPack(String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 404).json(out);
    return res.json(out);
  });

  router.post('/domain-packs/import', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawText = typeof body.rawText === 'string'
      ? body.rawText
      : (typeof body.text === 'string'
        ? body.text
        : (typeof body.content === 'string' ? body.content : JSON.stringify(body.pack || body)));
    const out = req.wsCtx.importDomainPack(rawText, { activate: body.activate === true });
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  let schedulerTimer = null;
  let schedulerTickInFlight = false;
  let lastDueCheckMs = 0;
  let lastIngestTickMs = 0;
  let lastConsolidateMs = 0;
  let lastPrewarmMs = 0;
  let lastTickAtMs = 0;
  let lastWakeReason = 'boot';
  let nextWakeAtMs = 0;
  let nextWakeDelayMs = 0;
  let nextWakeReason = 'idle';
  let wakeCount = 0;
  const resolvedSchedulerMs = Number.isFinite(Number(schedulerIntervalMs))
    ? Math.max(5000, Math.min(300_000, Math.trunc(Number(schedulerIntervalMs))))
    : 15_000;
  const resolvedIngestMs = Math.max(30_000, Number(ingestPollIntervalMs) || DEFAULT_INGEST_POLL_INTERVAL_MS);
  const resolvedPrewarmMs = Math.max(30_000, Number(prewarmIntervalMs) || DEFAULT_PREWARM_POLICY.prewarmIntervalMs);

  const inspectPendingWorkflowDeadlines = () => {
    let minReminderMs = 0;
    let minRoutineMs = 0;
    let minFollowupMs = 0;
    const consider = (current, val) => {
      const n = Number(val || 0);
      if (!Number.isFinite(n) || n <= 0) return current;
      return current === 0 ? n : Math.min(current, n);
    };
    for (const ctx of contextsByWorkspace.values()) {
      try {
        const remRow = ctx.wsDb
          .prepare("SELECT MIN(fire_at_ms) AS m FROM reminders WHERE status = 'pending' AND fire_at_ms > 0")
          .get();
        minReminderMs = consider(minReminderMs, remRow?.m);
        const rtnRow = ctx.wsDb
          .prepare('SELECT MIN(next_run_ms) AS m FROM routines WHERE enabled = 1 AND next_run_ms > 0')
          .get();
        minRoutineMs = consider(minRoutineMs, rtnRow?.m);
        const fuRow = ctx.wsDb
          .prepare("SELECT MIN(due_at_ms) AS m FROM followups WHERE status = 'pending' AND due_at_ms > 0")
          .get();
        minFollowupMs = consider(minFollowupMs, fuRow?.m);
      } catch {}
    }
    return { minReminderMs, minRoutineMs, minFollowupMs };
  };

  const dispatchExternalWorkflowTrigger = async (reason = 'wake', meta = {}) => {
    const valid = validateWorkflowDispatchUrl(workflowDispatchUrl);
    if (!valid.ok) return { dispatched: false, reason: valid.reason };
    try {
      const res = await fetchImpl(valid.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'edge_workflow_wake',
          reason: String(reason || 'wake').slice(0, 64),
          workspaceId: String(meta?.workspaceId || ''),
          targetAtMs: Number(meta?.targetAtMs || 0),
          sentAtMs: Date.now(),
        }),
      });
      return { dispatched: res.ok, status: res.status };
    } catch (err) {
      return { dispatched: false, error: String(err?.message || 'dispatch_failed') };
    }
  };

  const scheduleNextWorkflowWake = (nowMs = Date.now(), { forceImmediate = false } = {}) => {
    if (!startScheduler) return null;
    if (schedulerTimer) {
      clearTimeout(schedulerTimer);
      schedulerTimer = null;
    }
    const deadlines = inspectPendingWorkflowDeadlines();
    const nextPlan = computeNextWorkflowDeadlineMs({
      nowMs,
      ...deadlines,
      lastIngestMs: lastIngestTickMs,
      ingestIntervalMs: resolvedIngestMs,
      lastConsolidateMs,
      consolidateIntervalMs: 300_000,
      maxSleepMs: Math.max(resolvedSchedulerMs, 60_000),
      minSleepMs: forceImmediate ? 10 : 50,
    });
    const delayMs = forceImmediate ? 10 : nextPlan.delayMs;
    nextWakeReason = forceImmediate ? 'immediate' : nextPlan.reason;
    nextWakeDelayMs = delayMs;
    nextWakeAtMs = nowMs + delayMs;
    schedulerTimer = setTimeout(() => {
      schedulerTimer = null;
      void runSchedulerCadencePassAsync(Date.now(), { reason: `deadline:${nextWakeReason}` }).catch(() => {});
    }, delayMs);
    schedulerTimer.unref?.();
    return { nextWakeAtMs, nextWakeDelayMs, nextWakeReason, deadlines };
  };

  const getWorkflowSchedulerStatus = () => ({
    mode: 'event_driven',
    schedulerEnabled: Boolean(startScheduler),
    nextWakeAtMs,
    nextWakeDelayMs,
    nextWakeReason,
    lastTickAtMs,
    lastWakeReason,
    wakeCount,
    pendingDeadlines: inspectPendingWorkflowDeadlines(),
    externalDispatcher: {
      configured: Boolean(String(workflowDispatchUrl || '').trim()),
      valid: validateWorkflowDispatchUrl(workflowDispatchUrl).ok,
    },
  });

  const runSchedulerCadencePassAsync = async (now = Date.now(), { reason = 'manual', forceDueTimers = false } = {}) => {
    if (schedulerTickInFlight) return { skipped: true, reason: 'in_flight' };
    schedulerTickInFlight = true;
    lastTickAtMs = now;
    lastWakeReason = String(reason || 'tick');
    let lock = null;
    try {
      lock = await activeCoordinator.acquireLock('edge:scheduler:leader', Math.max(10_000, resolvedSchedulerMs - 500));
      if (!lock?.acquired) return { skipped: true, reason: 'lock_not_acquired' };
      const deadlines = inspectPendingWorkflowDeadlines();
      const hasImmediateDue =
        forceDueTimers ||
        reason.startsWith('deadline:reminder') ||
        reason.startsWith('deadline:routine') ||
        reason.startsWith('deadline:followup') ||
        reason.startsWith('mutation:') ||
        (deadlines.minReminderMs > 0 && deadlines.minReminderMs <= now) ||
        (deadlines.minRoutineMs > 0 && deadlines.minRoutineMs <= now) ||
        (deadlines.minFollowupMs > 0 && deadlines.minFollowupMs <= now);
      const loadedContexts = Array.from(contextsByWorkspace.values());
      const latestActivityMs = loadedContexts.reduce((mx, c) => Math.max(mx, Number(c.getLastUserActivityMs?.() || 0)), 0);
      const activeJobsTotal = loadedContexts.reduce((acc, c) => {
        try {
          const row = c.wsDb.prepare("SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'running'").get();
          return acc + Number(row?.cnt || 0);
        } catch {
          return acc;
        }
      }, 0);
      const plan = planSchedulerTick({
        nowMs: now,
        lastDueCheckMs,
        lastIngestMs: lastIngestTickMs,
        lastConsolidateMs,
        lastPrewarmMs,
        lastUserActivityMs: latestActivityMs,
        activeRunsCount: activeJobsTotal,
        dueCheckIntervalMs: resolvedSchedulerMs,
        ingestIntervalMs: resolvedIngestMs,
        consolidateIntervalMs: 300_000,
        prewarmIntervalMs: resolvedPrewarmMs,
      });
      if (pgSync.enabled) {
        const remoteWsIds = await pgSync.listAllWorkspaceIdsForScheduler(now).catch(() => []);
        for (const wsId of remoteWsIds) {
          const cleanWs = sanitizeTenantId(wsId, '');
          if (cleanWs) {
            await getWorkspaceContextAsync(cleanWs).catch(() => {});
          }
        }
      }
      const activeContexts = Array.from(contextsByWorkspace.values());
      if (pgSync.enabled) {
        for (const ctx of activeContexts) {
          await ctx.ensureHydrated().catch(() => {});
        }
      }
      if (plan.runDueTimers || hasImmediateDue) {
        lastDueCheckMs = now;
        for (const ctx of activeContexts) {
          const dueReminders = ctx.wsDb
            .prepare("SELECT id, thread_id, message FROM reminders WHERE status = 'pending' AND fire_at_ms <= ?")
            .all(now);
          for (const r of dueReminders) {
            ctx.wsDb.prepare("UPDATE reminders SET status = 'fired' WHERE id = ?").run(r.id);
            ctx.addNotification({
              kind: 'reminder',
              threadId: r.thread_id,
              title: 'Workspace Reminder',
              body: r.message || 'Scheduled workspace reminder.',
            });
            emitBroadcast({ type: 'reminder_deleted', workspaceId: ctx.workspaceId, reminderId: r.id });
          }
          const dueRoutines = ctx.wsDb
            .prepare('SELECT id FROM routines WHERE enabled = 1 AND next_run_ms > 0 AND next_run_ms <= ?')
            .all(now);
          for (const rtn of dueRoutines) {
            void ctx.triggerRoutineById(rtn.id, 'scheduler').catch(() => {});
          }
          const dueFollowups = ctx.wsDb
            .prepare("SELECT id FROM followups WHERE status = 'pending' AND due_at_ms <= ?")
            .all(now);
          for (const fu of dueFollowups) {
            void ctx.triggerFollowupById(fu.id).catch(() => {});
          }
        }
      }
      if (plan.runEventIngestion) {
        lastIngestTickMs = now;
        for (const ctx of activeContexts) {
          await ctx.refreshScheduleDigestFromVaultAsync().catch(() => {});
          await ctx.runEventIngestionPassAsync().catch(() => {});
        }
      }
      if (plan.runIdlePrewarm) {
        lastPrewarmMs = now;
        for (const ctx of activeContexts) {
          await ctx.runIdlePrewarmPassAsync({ reason: 'scheduler_idle', nowMs: now }).catch(() => {});
          if (typeof onIdleSleepCompute === 'function') {
            await Promise.resolve(
              onIdleSleepCompute({ workspaceId: ctx.workspaceId, reason: 'scheduler_idle', nowMs: now })
            ).catch(() => {});
          }
        }
      }
      if (plan.runKgConsolidation) {
        lastConsolidateMs = now;
        for (const ctx of activeContexts) {
          try {
            if (typeof ctx.runMemorySleepConsolidation === 'function') {
              ctx.runMemorySleepConsolidation({ nowMs: now });
            } else {
              const nextMem = ctx.kgStore.projectMemorySummary({ existingMemory: ctx.getMeta('projectMemory', '') });
              if (nextMem !== ctx.getMeta('projectMemory', '')) {
                ctx.setMeta('projectMemory', nextMem, new Date(now).toISOString());
              }
              ctx.kgStore.pruneOldRecords();
            }
          } catch {}
        }
      }
      if (pgSync.enabled) {
        for (const ctx of activeContexts) {
          await ctx.flushPgSync().catch(() => {});
        }
      }
      return {
        ok: true,
        now,
        ranDueTimers: plan.runDueTimers || hasImmediateDue,
        ranIdlePrewarm: Boolean(plan.runIdlePrewarm),
      };
    } catch {
      return { ok: false };
    } finally {
      try { await lock?.release?.(); } catch {}
      schedulerTickInFlight = false;
      scheduleNextWorkflowWake(Date.now());
    }
  };

  wakeWorkflowSchedulerFn = (reason = 'wake', meta = {}) => {
    wakeCount += 1;
    lastWakeReason = String(reason || 'wake');
    if (meta?.propagateCluster !== false && activeCoordinator?.isClustered && typeof activeCoordinator.publish === 'function') {
      void activeCoordinator.publish('edge:workflow:wake', {
        reason: lastWakeReason,
        workspaceId: meta?.workspaceId || '',
        originReplicaId: activeCoordinator.replicaId,
        atMs: Date.now(),
      }).catch(() => {});
    }
    if (validateWorkflowDispatchUrl(workflowDispatchUrl).ok && meta?.targetAtMs) {
      void dispatchExternalWorkflowTrigger(lastWakeReason, meta).catch(() => {});
    }
    return scheduleNextWorkflowWake(Date.now(), { forceImmediate: Boolean(meta?.forceImmediate) });
  };

  router.get('/workflows/status', requireAuth, (req, res) => {
    res.json({ ok: true, workspaceId: req.wsCtx?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, ...getWorkflowSchedulerStatus() });
  });

  router.post('/workflows/wake', requireAuth, requireRole('member'), async (req, res) => {
    const reason = String(req.body?.reason || 'api_wake').slice(0, 64);
    const out = await runSchedulerCadencePassAsync(Date.now(), { reason, forceDueTimers: true });
    res.json({ ok: true, pass: out, ...getWorkflowSchedulerStatus() });
  });

  if (startScheduler) {
    scheduleNextWorkflowWake(Date.now());
  }

  const flushPendingWrites = async () => {
    if (!isPg) return;
    for (const ctx of contextsByWorkspace.values()) {
      await ctx.flushPgSync().catch(() => {});
    }
  };

  const init = async () => {
    if (isPg) {
      await tenantDb.ensureSchema();
      await authService.ensureTenantSchema();
      if (!String(process.env.SESSION_SIGNING_SECRET || process.env.WORKSPACE_AUTH_SECRET || '').trim()) {
        try {
          const kv = await tenantDb.queryOne('SELECT value_json FROM runtime_kv_state WHERE kv_key = ?', [
            'edge:session_signing_secret',
          ]);
          if (kv?.value_json) {
            pgSessionSigningSecret = String(JSON.parse(kv.value_json) || '');
          }
          if (!pgSessionSigningSecret) {
            pgSessionSigningSecret = randomTokenBase64Url(32);
            await tenantDb.exec(
              `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
               VALUES (?, ?, ?)
               ON CONFLICT (kv_key) DO NOTHING`,
              ['edge:session_signing_secret', JSON.stringify(pgSessionSigningSecret), Date.now()]
            );
            const verifyRow = await tenantDb.queryOne('SELECT value_json FROM runtime_kv_state WHERE kv_key = ?', [
              'edge:session_signing_secret',
            ]);
            if (verifyRow?.value_json) {
              pgSessionSigningSecret = String(JSON.parse(verifyRow.value_json) || pgSessionSigningSecret);
            }
          }
        } catch {}
      }
      const remoteWsIds = await pgSync.listAllWorkspaceIdsForScheduler(Date.now()).catch(() => []);
      const allWsIds = Array.from(new Set([DEFAULT_PERSONAL_WORKSPACE_ID, ...remoteWsIds]));
      for (const wsId of allWsIds) {
        const cleanWs = sanitizeTenantId(wsId, DEFAULT_PERSONAL_WORKSPACE_ID);
        await getWorkspaceContextAsync(cleanWs).catch(() => {});
      }
      try {
        const bRows = await tenantDb.query(
          'SELECT * FROM browser_sessions WHERE expires_at_ms >= ? ORDER BY updated_at DESC LIMIT 64',
          [Date.now()]
        );
        for (const r of bRows) {
          upsertBrowserSession(r, { skipPgWrite: true });
        }
      } catch {}
    } else {
      await authService.ensureTenantSchema().catch(() => {});
    }
    return { ok: true, mode: isPg ? 'postgres' : 'sqlite', postgresEnabled: isPg };
  };

  const getShareRecord = token => {
    const first = defaultCtx.getShareRecord(token);
    if (first) return first;
    for (const ctx of contextsByWorkspace.values()) {
      if (ctx === defaultCtx) continue;
      const found = ctx.getShareRecord(token);
      if (found) return found;
    }
    return null;
  };

  const getShareRecordAsync = async token => {
    const clean = String(token || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) return null;
    if (!isPg) return getShareRecord(clean);
    await flushPendingWrites();
    const row = await tenantDb.queryOne(
      'SELECT data_json FROM shares WHERE token = ? LIMIT 1',
      [clean]
    );
    if (!row?.data_json) return getShareRecord(clean);
    try {
      return JSON.parse(String(row.data_json));
    } catch {
      return null;
    }
  };

  return {
    router,
    db,
    isPg,
    pgSync,
    authService,
    coordinator: activeCoordinator,
    tenantDb,
    init,
    flushPendingWrites,
    getWorkspaceContext,
    getWorkspaceContextAsync,
    authenticateSessionOrBearer,
    requireAuth,
    resolveUpgradeAuthContext,
    consumeWsTicketWithContext,
    consumeWsTicketWithContextAsync,
    close: () => {
      if (schedulerTimer) {
        clearTimeout(schedulerTimer);
        schedulerTimer = null;
      }
      try { unsubscribeWsSync?.(); } catch {}
      try { unsubscribeWorkflowWake?.(); } catch {}
      for (const ctx of contextsByWorkspace.values()) {
        const targetDb = ctx.rawWsDb || ctx.wsDb;
        if (targetDb && targetDb !== db) {
          try { targetDb.close(); } catch {}
        }
      }
      contextsByWorkspace.clear();
      try { db.close(); } catch {}
      if (ownsCoordinator) {
        try { void activeCoordinator.close?.(); } catch {}
      }
    },
    addNotification: (...args) => defaultCtx.addNotification(...args),
    triggerBrowserTakeoverAlert: (...args) => defaultCtx.triggerBrowserTakeoverAlert(...args),
    dispatchWebPush: (...args) => defaultCtx.dispatchWebPush(...args),
    issuePushActionToken: (...args) => defaultCtx.issuePushActionToken(...args),
    verifyAndConsumePushActionToken: (...args) => defaultCtx.verifyAndConsumePushActionToken(...args),
    createReminder: (...args) => defaultCtx.createReminder(...args),
    upsertRoutineRecord: (...args) => defaultCtx.upsertRoutineRecord(...args),
    triggerRoutineById: (...args) => defaultCtx.triggerRoutineById(...args),
    triggerRegressionRecurrence: (...args) => defaultCtx.triggerRegressionRecurrence(...args),
    createRoutineRunEntry: (...args) => defaultCtx.createRoutineRunEntry(...args),
    settleRoutineRunEntry: (...args) => defaultCtx.settleRoutineRunEntry(...args),
    listRoutineRuns: (...args) => defaultCtx.listRoutineRuns(...args),
    getRoutineRunEntry: (...args) => defaultCtx.getRoutineRunEntry(...args),
    kgStore: defaultCtx.kgStore,
    listOutboxItems: (...args) => defaultCtx.listOutboxItems(...args),
    addOutboxItem: (...args) => defaultCtx.addOutboxItem(...args),
    markOutboxItemRead: (...args) => defaultCtx.markOutboxItemRead(...args),
    dismissOutboxItem: (...args) => defaultCtx.dismissOutboxItem(...args),
    clearOutbox: (...args) => defaultCtx.clearOutbox(...args),
    listFollowups: (...args) => defaultCtx.listFollowups(...args),
    addFollowup: (...args) => defaultCtx.addFollowup(...args),
    cancelFollowup: (...args) => defaultCtx.cancelFollowup(...args),
    triggerFollowupById: (...args) => defaultCtx.triggerFollowupById(...args),
    getLocalNodeStatus: (...args) => defaultCtx.getLocalNodeStatus(...args),
    pairLocalNode: (...args) => defaultCtx.pairLocalNode(...args),
    renewLocalNodeLease: (...args) => defaultCtx.renewLocalNodeLease(...args),
    revokeLocalNode: (...args) => defaultCtx.revokeLocalNode(...args),
    recordLocalNodeHeartbeat: (...args) => defaultCtx.recordLocalNodeHeartbeat(...args),
    getFullState: (...args) => defaultCtx.getFullState(...args),
    getQuotaSummary: (...args) => defaultCtx.getQuotaSummary(...args),
    recordQuotaUsage: (...args) => defaultCtx.recordQuotaUsage(...args),
    consumeWsTicket,
    verifyUpgradeSessionCookie,
    upsertBrowserSession,
    upsertBrowserSessionAsync,
    getBrowserSession,
    getBrowserSessionAsync,
    listBrowserSessions,
    listBrowserSessionsAsync,
    deleteBrowserSession,
    pruneExpiredBrowserSessions,
    emitBroadcast,
    listStandingRules: (...args) => defaultCtx.listStandingRules(...args),
    getStandingRuleAuditLog: (...args) => defaultCtx.getStandingRuleAuditLog(...args),
    getStandingRulesSnapshot: (...args) => defaultCtx.getStandingRulesSnapshot(...args),
    upsertStandingRule: (...args) => defaultCtx.upsertStandingRule(...args),
    toggleStandingRule: (...args) => defaultCtx.toggleStandingRule(...args),
    deleteStandingRule: (...args) => defaultCtx.deleteStandingRule(...args),
    recordStandingRuleDecision: (...args) => defaultCtx.recordStandingRuleDecision(...args),
    evaluateStandingRuleForTool: (...args) => defaultCtx.evaluateStandingRuleForTool(...args),
    getDomainPacksState: (...args) => defaultCtx.getDomainPacksState(...args),
    getActiveDomainPack: (...args) => defaultCtx.getActiveDomainPack(...args),
    setActiveDomainPackId: (...args) => defaultCtx.setActiveDomainPackId(...args),
    upsertDomainPack: (...args) => defaultCtx.upsertDomainPack(...args),
    deleteOrResetDomainPack: (...args) => defaultCtx.deleteOrResetDomainPack(...args),
    importDomainPack: (...args) => defaultCtx.importDomainPack(...args),
    getWorkspaceVaultStatusesSync: (...args) => defaultCtx.getWorkspaceVaultStatusesSync(...args),
    getWorkspaceVaultStatusesAsync: (...args) => defaultCtx.getWorkspaceVaultStatusesAsync(...args),
    resolveVaultedTokensAsync: (...args) => defaultCtx.resolveVaultedTokensAsync(...args),
    upsertWorkspaceVaultTokensAsync: (...args) => defaultCtx.upsertWorkspaceVaultTokensAsync(...args),
    markVaultedSlotExpiredAsync: (...args) => defaultCtx.markVaultedSlotExpiredAsync(...args),
    deleteVaultedSlotTokenAsync: (...args) => defaultCtx.deleteVaultedSlotTokenAsync(...args),
    loadCredentialVaultAsync: (...args) => defaultCtx.loadCredentialVaultAsync(...args),
    listCredentialEntriesSync: (...args) => defaultCtx.listCredentialEntriesSync(...args),
    listCredentialEntriesAsync: (...args) => defaultCtx.listCredentialEntriesAsync(...args),
    upsertCredentialEntryAsync: (...args) => defaultCtx.upsertCredentialEntryAsync(...args),
    deleteCredentialEntryAsync: (...args) => defaultCtx.deleteCredentialEntryAsync(...args),
    getCredentialEntryForServerAsync: (...args) => defaultCtx.getCredentialEntryForServerAsync(...args),
    getPasskeyCount,
    getPasskeyCountAsync,
    verifyCredentialApprovalPasskey,
    verifyActionApprovalPasskey,
    refreshScheduleDigestFromVaultAsync: (...args) => defaultCtx.refreshScheduleDigestFromVaultAsync(...args),
    ingestCanonicalEventAsync: (...args) => defaultCtx.ingestCanonicalEventAsync(...args),
    runEventIngestionPassAsync: (...args) => defaultCtx.runEventIngestionPassAsync(...args),
    runIdlePrewarmPassAsync: (...args) => defaultCtx.runIdlePrewarmPassAsync(...args),
    getPrewarmStatus: (...args) => defaultCtx.getPrewarmStatus(...args),
    getPrewarmedMorningBrief: (...args) => defaultCtx.getPrewarmedMorningBrief(...args),
    savePrewarmedMorningBrief: (...args) => defaultCtx.savePrewarmedMorningBrief(...args),
    recordUserActivity: (...args) => defaultCtx.recordUserActivity(...args),
    selectPrewarmedEvidence: (...args) => defaultCtx.selectPrewarmedEvidence(...args),
    recordPrewarmCacheHit: (...args) => defaultCtx.recordPrewarmCacheHit(...args),
    evaluateServerProactiveCuesAsync: (...args) => defaultCtx.evaluateServerProactiveCuesAsync(...args),
    buildServerStudyStateAsync: (...args) => defaultCtx.buildServerStudyStateAsync(...args),
    buildServerDomainStateAsync: (...args) => defaultCtx.buildServerStudyStateAsync(...args),
    runSchedulerCadencePassAsync,
    wakeWorkflowScheduler: (...args) => wakeWorkflowSchedulerFn(...args),
    getWorkflowSchedulerStatus,
    validateWorkflowDispatchUrl,
    getShareRecord,
    getShareRecordAsync,
    studyChats: defaultCtx.studyChats,
    searchStudyChatsWithPipeline: (...args) => defaultCtx.searchStudyChatsWithPipeline(...args),
    embedPendingStudyChatChunks: (...args) => defaultCtx.embedPendingStudyChatChunks(...args),
    getScheduleDigest: () => defaultCtx.getScheduleDigest(),
  };
}
