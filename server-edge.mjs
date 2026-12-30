import { registerEdgeDomainRoutes } from "./lib/edge-domain-routes.mjs";
import { registerEdgeAuthRoutes } from './lib/edge-auth-routes.mjs';
import { registerEdgeWebhookRoutes } from './lib/edge-webhooks-routes.mjs';
import { registerEdgeWorkspaceRoutes } from './lib/edge-workspace-routes.mjs';
import { registerEdgeAnalyticsRoutes } from './lib/edge-analytics-routes.mjs';
import { registerEdgeRoutinesRoutes } from './lib/edge-routines-routes.mjs';
import {
  ROUTINE_MISSING_KEY_RETRY_MS,
  computeRoutineFailureSchedule,
  shouldSkipOverlappingRoutineRun,
} from './web/lib/routine-resilience.mjs';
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
  runTier1TriageWithDecisions,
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
  SEARCH_DECISIONS_MODEL,
  buildSearchRelevanceDecisionsPayload,
  decomposeQueryClauses,
  fuseSearchRelevanceDecisionsVerdicts,
  shouldRunDualOrderFilter,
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
import { logSwallowed, logSchemaMigrationError } from './lib/error-log.mjs';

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
      } catch (_err) { logSwallowed('server-edge:L226', _err); }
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
    try { db.exec(`ALTER TABLE ingested_events ADD COLUMN ${colDef}`); } catch (_err) { logSchemaMigrationError('server-edge:L541', _err); }
  }

  for (const colDef of [
    "user_id TEXT NOT NULL DEFAULT ''",
    "workspace_id TEXT NOT NULL DEFAULT 'default'",
    "role TEXT NOT NULL DEFAULT 'owner'",
  ]) {
    try { db.exec(`ALTER TABLE ws_tickets ADD COLUMN ${colDef}`); } catch (_err) { logSchemaMigrationError('server-edge:L549', _err); }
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
        const parsed = existingThreads.map(r => { try { return JSON.parse(r.data_json); } catch (_err) { logSwallowed('server-edge:L733', _err); return null; } }).filter(Boolean);
        if (parsed.length) studyChats.upsertThreads(parsed);
      }
    } catch (_err) { logSwallowed('server-edge:L736', _err); }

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
        try { parsed = JSON.parse(r.data_json || '{}'); } catch (_err) { logSwallowed('server-edge:L892', _err); }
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
  try { savedTriageCooldown = JSON.parse(getMeta('tier1CooldownJson', 'null')); } catch (_err) { logSwallowed('server-edge:L952', _err); }
  const edgeTriageCooldownTracker = createCooldownTracker({
    initialState: savedTriageCooldown,
    persistFn: state => {
      try { setMeta('tier1CooldownJson', JSON.stringify(state)); } catch (_err) { logSwallowed('server-edge:L956', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L1001', _err); return []; }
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
    } catch (_err) { logSwallowed('server-edge:L1060', _err); }
    return norm;
  };

    const listRecentIngestedEvents = ({ limit = 30, maxAgeMs = 48 * 3_600_000 } = {}) => {
      const cutoffMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || 48 * 3_600_000);
      const rows = wsDb
        .prepare('SELECT * FROM ingested_events WHERE ingested_at_ms >= ? ORDER BY ingested_at_ms DESC LIMIT ?')
        .all(cutoffMs, Math.max(1, Math.min(100, Number(limit) || 30)));
      return rows.map(r => {
        let payloadMeta = {};
        try { payloadMeta = JSON.parse(r.payload_json || '{}'); } catch (_err) { logSwallowed('server-edge:L1071', _err); }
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
        try { topicTags = JSON.parse(r.topic_tags_json || '[]'); } catch (_err) { logSwallowed('server-edge:L1128', _err); }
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
      } catch (_err) { logSwallowed('server-edge:L1170', _err); }
    }
    let scheduleDigest = null;
    try {
      const dRow = wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (dRow?.content) scheduleDigest = JSON.parse(dRow.content);
    } catch (_err) { logSwallowed('server-edge:L1176', _err); }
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
    const recentRunsForGuard = listRoutineRuns(r.id, 6);
    const overlap = shouldSkipOverlappingRoutineRun({
      routine: r,
      recentRuns: recentRunsForGuard,
      triggerSource,
      nowMs,
    });
    if (overlap.skip) {
      const deferredMs = Math.max(overlap.nextRetryMs, nowMs + 60_000);
      wsDb.prepare('UPDATE routines SET next_run_ms = ?, updated_at = ? WHERE id = ?').run(deferredMs, nowIso, r.id);
      return { skipped: true, reason: overlap.reason, activeRunId: overlap.activeRunId, routineId: r.id, nextRunMs: deferredMs, triggerSource };
    }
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
    } catch (_err) { logSwallowed('server-edge:L1249', _err); }
    let parsedEventSource = {};
    try { parsedEventSource = normalizeRoutineEventSource(JSON.parse(r.event_source_json || '{}')); } catch (_err) { logSwallowed('server-edge:L1251', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L1284', _err); }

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
    } catch (_err) { logSwallowed('server-edge:L1297', _err); }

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
      let settledBackoffNextRunMs = 0;
      let dispatched = null;
      try {
        dispatched = await dispatchBackgroundTurn({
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
              } catch (_err) { logSwallowed('server-edge:L1425', _err); }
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
            const failurePlan = computeRoutineFailureSchedule({
              runs: listRoutineRuns(r.id, 12),
              normalNextRunMs: nextRunMs,
              nowMs: settledMs,
            });
            settledSyncStatus = failurePlan.lastStatus;
            settledBackoffNextRunMs = failurePlan.nextRunMs;
            wsDb.prepare('UPDATE routines SET last_status = ?, next_run_ms = ?, updated_at = ? WHERE id = ?').run(
              failurePlan.lastStatus,
              failurePlan.nextRunMs,
              settledAt,
              r.id
            );
            addNotification({
              kind: 'worker_error',
              threadId,
              title: failurePlan.paused ? `Routine Paused After Failures · ${r.title}` : `Routine Failed · ${r.title}`,
              body: `${error.slice(0, 120)} (retry in ${Math.round(failurePlan.backoffMs / 60_000)}m)`,
            });
            emitBroadcast({ type: 'routine_run_settled', routineId: r.id, runId: routineRunId });
          }
        },
      });
      } catch (err) {
        const failMs = Date.now();
        const failIso = new Date(failMs).toISOString();
        const errMsg = String(err?.message || 'Routine dispatch failed').slice(0, 400);
        settleRoutineRunEntry(routineRunId, {
          status: 'failed',
          finishedAtMs: failMs,
          summary: errMsg.slice(0, 200),
          deliveryStatus: 'failed',
          error: errMsg,
        }, failMs);
        const failurePlan = computeRoutineFailureSchedule({
          runs: listRoutineRuns(r.id, 12),
          normalNextRunMs: nextRunMs,
          nowMs: failMs,
        });
        wsDb.prepare('UPDATE routines SET last_run_at = ?, next_run_ms = ?, last_status = ?, updated_at = ? WHERE id = ?').run(
          nowIso,
          failurePlan.nextRunMs,
          failurePlan.lastStatus,
          failIso,
          r.id
        );
        addNotification({
          kind: 'worker_error',
          threadId,
          title: failurePlan.paused ? `Routine Paused After Failures · ${r.title}` : `Routine Failed · ${r.title}`,
          body: `${errMsg.slice(0, 120)} (retry in ${Math.round(failurePlan.backoffMs / 60_000)}m)`,
        });
        emitBroadcast({ type: 'routine_run_settled', routineId: r.id, runId: routineRunId });
        return {
          ok: false,
          error: errMsg,
          runId: routineRunId,
          routineId: r.id,
          nextRunMs: failurePlan.nextRunMs,
          lastStatus: failurePlan.lastStatus,
          consecutiveFailures: failurePlan.consecutiveFailures,
          triggerSource,
        };
      }
      const jobId = dispatched?.jobId || makeThreadUid('job');
      const finalNextRunMs = settledBackoffNextRunMs > 0 ? settledBackoffNextRunMs : nextRunMs;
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
      ).run(nowIso, finalNextRunMs, jobId, settledSyncStatus || 'running', nowIso, r.id);

      const priorRunsCount = listRoutineRuns(r.id, 100).length;
      const isErrStatus = settledSyncStatus === 'error' || settledSyncStatus === 'error_paused';
      const threadStatus = isErrStatus ? 'error' : settledSyncStatus === 'done' ? 'done' : 'running';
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
      ).run(threadId, role, threadStatus, nowIso, JSON.stringify(threadObj));
      try { studyChats.upsertThreads([threadObj], { nowIso }); } catch (_err) { logSwallowed('server-edge:L1596', _err); }
      bumpRevision(nowIso);
      return { jobId, runId: routineRunId, threadId, targetRole: role, routineId: r.id, nextRunMs: finalNextRunMs, triggerSource, allowedConnectors };
    }

    const deferredMissingKeyMs = Math.max(nextRunMs, nowMs + ROUTINE_MISSING_KEY_RETRY_MS);
    wsDb.prepare('UPDATE routines SET last_status = ?, next_run_ms = ?, updated_at = ? WHERE id = ?').run(
      'missing_key',
      deferredMissingKeyMs,
      nowIso,
      r.id
    );
    return { missingKey: true, routineId: r.id, nextRunMs: deferredMissingKeyMs };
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
      } catch (_err) { logSwallowed('server-edge:L1660', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L1731', _err); }

    let kgAnchors = null;
    try {
      kgAnchors = kgStore.queryRelevantGraphContext({
        query: `${norm.subject || ''} ${norm.title || ''} ${(norm.topicTags || []).join(' ')}`.trim(),
        topicScope: norm.subject || '',
        limitEntities: 10,
        limitEpisodes: 4,
      });
    } catch (_err) { logSwallowed('server-edge:L1741', _err); }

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
          tier1Verdict = await runTier1TriageWithDecisions({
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
          try { parsedEvSrc = JSON.parse(er.event_source_json || '{}'); } catch (_err) { logSwallowed('server-edge:L1816', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L1834', _err); }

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
      } catch (_err) { logSwallowed('server-edge:L1851', _err); }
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
      } catch (_err) { logSwallowed('server-edge:L1926', _err); }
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
          } catch (_err) { logSwallowed('server-edge:L2198', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L2228', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L2355', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L2478', _err); }
      }

      let scheduleDigest = null;
      try {
        const dRow = wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
        if (dRow?.content) scheduleDigest = JSON.parse(dRow.content);
      } catch (_err) { logSwallowed('server-edge:L2485', _err); }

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
          } catch (_err) { logSwallowed('server-edge:L2560', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L2578', _err); }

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
        } catch (_err) { logSwallowed('server-edge:L2598', _err); }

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
        } catch (_err) { logSwallowed('server-edge:L2614', _err); }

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
      } catch (_err) { logSwallowed('server-edge:L2714', _err); }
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
    try { pinnedIds = JSON.parse(getMeta('pinnedIds', '[]')); } catch (_err) { logSwallowed('server-edge:L2745', _err); }
    try { const rr = getMeta('roleRouting', ''); roleRouting = rr ? JSON.parse(rr) : null; } catch (_err) { logSwallowed('server-edge:L2746', _err); }
    try { customNotes = JSON.parse(getMeta('customNotes', '[]')); } catch (_err) { logSwallowed('server-edge:L2747', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L2793', _err); return null; }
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

  const callEdgeDecisions = async ({ payload, signal = null, timeoutMs = 12_000 }) => {
    const keys = await getEffectiveWorkspaceGeminiKeys();
    if (!keys.length) return null;
    const wireBody = {
      model: String(payload?.model || SEARCH_DECISIONS_MODEL).replace(/^models\//, ''),
      input: payload?.input,
      questions: payload?.questions,
    };
    const boundedMs = Math.max(500, Math.min(25_000, Number(timeoutMs) || 12_000));
    let lastError = null;
    for (const apiKey of keys.slice(0, 3)) {
      const ac = new AbortController();
      const onOuterAbort = () => ac.abort();
      if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onOuterAbort, { once: true });
      }
      const timer = setTimeout(() => ac.abort(new Error(`Decisions API timed out after ${boundedMs}ms`)), boundedMs);
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/decisions?key=${encodeURIComponent(apiKey)}`;
        const resp = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
          signal: ac.signal,
          body: JSON.stringify(wireBody),
        });
        const data = await resp.json().catch(() => null);
        if (!resp?.ok) {
          lastError = new Error(`Decisions HTTP ${resp?.status || 500}: ${data?.error?.message || resp?.statusText || 'unknown'}`);
          logSwallowed('server-edge:callEdgeDecisions', lastError);
          continue;
        }
        if (!data || typeof data !== 'object' || !data.answers || typeof data.answers !== 'object') {
          lastError = new Error(`Decisions response missing answers${data?.prompt_feedback ? ` (prompt_feedback: ${JSON.stringify(data.prompt_feedback)})` : ''}`);
          logSwallowed('server-edge:callEdgeDecisions', lastError);
          continue;
        }
        return data;
      } catch (err) {
        if (signal?.aborted) throw err;
        lastError = err;
        logSwallowed('server-edge:callEdgeDecisions', err);
      } finally {
        clearTimeout(timer);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onOuterAbort);
        }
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
        ? async ({ candidates: allCandidates, decision, signal: sig }) => {
            const borderline = Array.isArray(decision?.borderline) ? decision.borderline : [];
            const filterPlan = shouldRunDualOrderFilter(borderline);
            if (!filterPlan.runFilter) return null;
            const decPayload = buildSearchRelevanceDecisionsPayload(cleanQuery, borderline, { intent: 'tutor' });
            const decRes = await callEdgeDecisions({ payload: decPayload, signal: sig, timeoutMs: 12_000 });
            if (!decRes) return null;
            const fused = fuseSearchRelevanceDecisionsVerdicts(allCandidates, borderline, decRes);
            if (!fused.used) return null;
            return {
              candidates: fused.candidates,
              used: fused.used,
              reason: 'decision2_independent',
              model: SEARCH_DECISIONS_MODEL,
              thinkingLevel: 'NONE',
              kept: fused.kept,
              dropped: fused.dropped,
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
        } catch (_err) { logSwallowed('server-edge:L3087', _err); }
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
        try { return row ? JSON.parse(row.content) : null; } catch (_err) { logSwallowed('server-edge:L3138', _err); return null; }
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
          } catch (_err) { logSwallowed('server-edge:L3178', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L3233', _err); }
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

  const aisPreviewRe = /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.(?:[a-z0-9-]+\.)?run\.app$/i;

  const extractValidatedPreviewOrigin = req => {
    const originHdr = String(reqGetHeader(req, 'origin') || '').trim();
    if (originHdr && originHdr !== 'null') {
      return aisPreviewRe.test(originHdr) ? originHdr : '';
    }
    const refererHdr = String(reqGetHeader(req, 'referer') || '').trim();
    if (!refererHdr) return '';
    try {
      const refOrigin = new URL(refererHdr).origin;
      return aisPreviewRe.test(refOrigin) ? refOrigin : '';
    } catch (_err) {
      logSwallowed('server-edge:extractValidatedPreviewOrigin', _err);
      return '';
    }
  };

  const getAllowedOriginsForReq = req => {
    const host = String(reqGetHeader(req, 'x-forwarded-host') || reqGetHeader(req, 'host') || 'localhost:3000').split(',')[0].trim();
    const rawProto = String(reqGetHeader(req, 'x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    const proto = req?.secure || rawProto === 'https' ? 'https' : 'http';
    const origins = [`${proto}://${host}`, 'http://localhost:3000', 'http://127.0.0.1:3000'];
    const previewOrigin = extractValidatedPreviewOrigin(req);
    if (previewOrigin && !origins.includes(previewOrigin)) {
      origins.push(previewOrigin);
    }
    return origins;
  };

  const getRequestOriginInfo = req => {
    let rawHost = String(reqGetHeader(req, 'x-forwarded-host') || reqGetHeader(req, 'host') || 'localhost:3000').split(',')[0].trim();
    const rawProto = String(reqGetHeader(req, 'x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    let hostname = rawHost.split(':')[0] || 'localhost';
    let originHostname = '';
    const previewOrigin = extractValidatedPreviewOrigin(req);
    if (previewOrigin) {
      try {
        originHostname = new URL(previewOrigin).hostname;
      } catch (_err) {
        logSwallowed('server-edge:getRequestOriginInfo', _err);
      }
    }
    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
    if (isLoopback && originHostname) {
      hostname = originHostname;
      rawHost = originHostname;
    }
    const isSecure = Boolean(
      req?.secure || rawProto === 'https' || originHostname || hostname === 'localhost' || hostname === '127.0.0.1'
    );
    return { rawHost, hostname, originHostname, isSecure };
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
        } catch (_err) { logSwallowed('server-edge:L3405', _err); }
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


  registerEdgeWebhookRoutes({
    getWorkspaceContextAsync,
    gmailPushVerificationToken,
    router,
    sha256Hex,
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

  registerEdgeAuthRoutes({
    activeCoordinator,
    authService,
    consumeAuthChallengeAsync,
    getAllowedOriginsForReq,
    getRequestOriginInfo,
    getWorkspaceContextAsync,
    hasGeminiKeys,
    requireAuth,
    resolvedPgPool,
    router,
    saveAuthChallengeAsync,
    sendSessionCookieResponse,
    tenantObjectStore,
  });

  // -------------------------------------------------------------------------
  // Multi-Tenant Workspaces, Team Invites, RBAC, Quotas & Encrypted BYOK
  // -------------------------------------------------------------------------
  registerEdgeWorkspaceRoutes({
    authService,
    defaultCtx,
    getWorkspaceContextAsync,
    quotaPolicy,
    requireAuth,
    router,
    serverRunStore,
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
              try { db.prepare('DELETE FROM ws_tickets WHERE ticket = ?').run(clean); } catch (_err) { logSwallowed('server-edge:L3523', _err); }
            }
            return {
              ok: true,
              userId: sanitizeTenantId(parsed.userId || DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID),
              workspaceId: sanitizeTenantId(parsed.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
              role: parsed.role || 'owner',
            };
          }
        } catch (_err) { logSwallowed('server-edge:L3532', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L3562', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L3677', _err); }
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
            try { ctx.cavIndex.removeEntry('threads', r.id, { nowIso }); } catch (_err) { logSwallowed('server-edge:L3871', _err); }
          }
        }
      }
      const archiveList = Array.isArray(body.studyChats) ? body.studyChats : [];
      try { ctx.studyChats.upsertThreads([...incoming, ...archiveList], { nowIso }); } catch (_err) { logSwallowed('server-edge:L3876', _err); }
      try {
        ctx.cavIndex.syncFromLiveState({
          threads: ctx.collectLiveThreadsForCav(),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch (_err) { logSwallowed('server-edge:L3882', _err); }
    } else if (Array.isArray(body.studyChats) && body.studyChats.length) {
      try { ctx.studyChats.upsertThreads(body.studyChats, { nowIso }); } catch (_err) { logSwallowed('server-edge:L3884', _err); }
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
    try { ctx.studyChats.organizeChat(threadId, { pinned: Boolean(nextPinned) }, { nowIso }); } catch (_err) { logSwallowed('server-edge:L3919', _err); }
    try {
      ctx.cavIndex.syncFromLiveState({
        threads: ctx.collectLiveThreadsForCav().filter(t => t.id === threadId),
        nowMs: Date.parse(nowIso) || Date.now(),
      });
    } catch (_err) { logSwallowed('server-edge:L3925', _err); }
    const revision = ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'thread_pinned', workspaceId: ctx.workspaceId, threadId, pinned: Boolean(nextPinned), revision });
    res.json({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
  });

  registerEdgeAnalyticsRoutes({
    emitBroadcast,
    realRoot,
    requireAuth,
    requireRole,
    rootDir,
    router,
  });

  registerEdgeRoutinesRoutes({
    emitBroadcast,
    fetchImpl,
    getCscrRouterForWorkspace,
    getPilotRouterForWorkspace,
    getRequestOriginInfo,
    realRoot,
    requireAuth,
    requireRole,
    router,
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
          try { transports = JSON.parse(c.transports_json || '[]'); } catch (_err) { logSwallowed('server-edge:L3982', _err); }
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
    try { chMeta = JSON.parse(String(chRow.meta_json || '{}')); } catch (_err) { logSwallowed('server-edge:L4043', _err); }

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
    let requireUvForApproval = false;
    if (identRow) {
      let cred = {};
      try {
        cred =
          typeof identRow.credential_json === 'object' && identRow.credential_json !== null
            ? identRow.credential_json
            : JSON.parse(identRow.credential_json || '{}');
      } catch (_err) { logSwallowed('server-edge:L4094', _err); }
      publicKeySpki = cred.publicKeySpki || '';
      algorithm = Number(cred.algorithm || -7);
      previousSignCount = Number(cred.signCount || 0);
      requireUvForApproval = Boolean(cred.requireUserVerification || cred.attachment === 'platform');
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
    const { hostname, originHostname } = getRequestOriginInfo(req);
    const ver = await verifyPasskeyAssertionResponse({
      clientDataJSONB64U: resp.clientDataJSON,
      authenticatorDataB64U: resp.authenticatorData,
      signatureB64U: resp.signature,
      expectedChallenge: challenge,
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: Array.from(new Set([hostname, originHostname, 'localhost', '127.0.0.1'].filter(Boolean))),
      publicKeySpki,
      algorithm,
      previousSignCount,
      requireUserVerification: requireUvForApproval,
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
      } catch (_err) { logSwallowed('server-edge:L4132', _err); }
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
  registerEdgeDomainRoutes({
    emitBroadcast,
    sha256Hex,
    router,
    requireAuth,
    requireRole,
    serverRunStore,
    serverJobStore,
    serverSandbox,
    dockerSandboxAdapter,
    gmailPubSubTopic,
    watchPublicBaseUrl,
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
  let lastSchedulerError = '';
  let lastSchedulerErrorAtMs = 0;
  let consecutiveSchedulerErrors = 0;
  let skippedOverlapCount = 0;
  let routineFailureCount = 0;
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
      } catch (_err) { logSwallowed('server-edge:L4223', _err); }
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
      minSleepMs: forceImmediate ? 10 : 1_000,
    });
    const delayMs = forceImmediate ? 10 : nextPlan.delayMs;
    nextWakeReason = forceImmediate ? 'immediate' : nextPlan.reason;
    nextWakeDelayMs = delayMs;
    nextWakeAtMs = nowMs + delayMs;
    schedulerTimer = setTimeout(() => {
      schedulerTimer = null;
      void runSchedulerCadencePassAsync(Date.now(), { reason: `deadline:${nextWakeReason}` }).catch(err => {
        lastSchedulerError = String(err?.message || 'scheduler timer failed').slice(0, 240);
        lastSchedulerErrorAtMs = Date.now();
        consecutiveSchedulerErrors += 1;
      });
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
    lastSchedulerError,
    lastSchedulerErrorAtMs,
    consecutiveSchedulerErrors,
    skippedOverlapCount,
    routineFailureCount,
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
            void ctx.triggerRoutineById(rtn.id, 'scheduler')
              .then(res => {
                if (res?.skipped) skippedOverlapCount += 1;
                if (res?.ok === false) routineFailureCount += 1;
              })
              .catch(err => {
                routineFailureCount += 1;
                lastSchedulerError = String(err?.message || `routine ${rtn.id} failed`).slice(0, 240);
                lastSchedulerErrorAtMs = Date.now();
              });
          }
          const dueFollowups = ctx.wsDb
            .prepare("SELECT id FROM followups WHERE status = 'pending' AND due_at_ms <= ?")
            .all(now);
          for (const fu of dueFollowups) {
            void ctx.triggerFollowupById(fu.id).catch(err => {
              lastSchedulerError = String(err?.message || `followup ${fu.id} failed`).slice(0, 240);
              lastSchedulerErrorAtMs = Date.now();
            });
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
          } catch (_err) { logSwallowed('server-edge:L4433', _err); }
        }
      }
      if (pgSync.enabled) {
        for (const ctx of activeContexts) {
          await ctx.flushPgSync().catch(() => {});
        }
      }
      consecutiveSchedulerErrors = 0;
      return {
        ok: true,
        now,
        ranDueTimers: plan.runDueTimers || hasImmediateDue,
        ranIdlePrewarm: Boolean(plan.runIdlePrewarm),
      };
    } catch (err) {
      consecutiveSchedulerErrors += 1;
      lastSchedulerError = String(err?.message || 'scheduler tick failed').slice(0, 240);
      lastSchedulerErrorAtMs = Date.now();
      return { ok: false, error: lastSchedulerError };
    } finally {
      try { await lock?.release?.(); } catch (_err) { logSwallowed('server-edge:L4454', _err); }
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
        } catch (_err) { logSwallowed('server-edge:L4525', _err); }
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
      } catch (_err) { logSwallowed('server-edge:L4541', _err); }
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
    } catch (_err) { logSwallowed('server-edge:L4571', _err); return null; }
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
      try { unsubscribeWsSync?.(); } catch (_err) { logSwallowed('server-edge:L4598', _err); }
      try { unsubscribeWorkflowWake?.(); } catch (_err) { logSwallowed('server-edge:L4599', _err); }
      for (const ctx of contextsByWorkspace.values()) {
        const targetDb = ctx.rawWsDb || ctx.wsDb;
        if (targetDb && targetDb !== db) {
          try { targetDb.close(); } catch (_err) { logSwallowed('server-edge:L4603', _err); }
        }
      }
      contextsByWorkspace.clear();
      try { db.close(); } catch (_err) { logSwallowed('server-edge:L4607', _err); }
      if (ownsCoordinator) {
        try { void activeCoordinator.close?.(); } catch (_err) { logSwallowed('server-edge:L4609', _err); }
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
