import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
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
  computeNextRoutineRunMs,
  constantTimeEqual,
  formatSessionCookieHeader,
  hashPasscode,
  normalizeAllowedConnectors,
  normalizeRoutineEventSource,
  parseCookieHeader,
  randomTokenBase64Url,
  resolveRoutineTargetRole,
  shouldDeliverRoutineResult,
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
  createDecisionHash,
  evaluateIngestedEventCandidate,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  mergeServerStudyState,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  normalizeStudyTelemetrySnapshot,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
  runTier1TriageWithCascade,
} from './web/lib/proactivity-core.mjs';
import { isValidAgentRunId } from './server-runs.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import {
  DEFAULT_DOMAIN_PACK_ID,
} from './web/lib/domain-packs-core.mjs';
import {
  buildGmailMessageRequest,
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
  collectGeminiApiKeys,
  createCooldownTracker,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
} from './server-keys.mjs';

const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);

export function createLocalEdgeRouter({
  rootDir = process.cwd(),
  dbPath = '',
  serverJobStore = null,
  serverRunStore = null,
  serverSandbox = null,
  dockerSandboxAdapter = null,
  mcpRegistry = null,
  dispatchBackgroundTurn = null,
  getWeakRadar = null,
  hasGeminiKeys = () => false,
  getGeminiKeys = () => collectGeminiApiKeys(process.env),
  runTier1Triage = null,
  fetchImpl = globalThis.fetch,
  startScheduler = true,
  schedulerIntervalMs = 15_000,
  ingestPollIntervalMs = DEFAULT_INGEST_POLL_INTERVAL_MS,
  gmailPubSubTopic = process.env.GMAIL_PUBSUB_TOPIC || '',
  gmailPushVerificationToken = process.env.GMAIL_PUSH_VERIFICATION_TOKEN || '',
  watchPublicBaseUrl = process.env.WORKSPACE_WATCH_BASE_URL || '',
  quotaPolicy = null,
  onBroadcast = null,
} = {}) {
  const emitBroadcast = evt => {
    if (typeof onBroadcast === 'function' && evt && typeof evt === 'object') {
      try {
        onBroadcast(evt);
      } catch {}
    }
  };
  const realRoot = fs.realpathSync(rootDir);
  const resolvedDbPath = dbPath
    ? dbPath
    : path.resolve(realRoot, '.data', 'workspace-local.sqlite');

  if (resolvedDbPath !== ':memory:') {
    const dir = path.dirname(resolvedDbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(resolvedDbPath);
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

  const getSigningSecret = () => {
    const fromEnv = String(process.env.SESSION_SIGNING_SECRET || process.env.WORKSPACE_AUTH_SECRET || '').trim();
    if (fromEnv) return fromEnv;
    if (resolvedDbPath === ':memory:') return EPHEMERAL_SESSION_KEY;
    let persisted = getMeta('sessionSigningSecret', '');
    if (!persisted) {
      persisted = randomTokenBase64Url(32);
      setMeta('sessionSigningSecret', persisted);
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

  const sqlAdapter = wrapNodeSqlite(db);
  const studyChats = createStudyChatSqlStore({ sql: sqlAdapter, supportsFts5: true });
  studyChats.ensureSchema();
  try {
    const scStats = studyChats.getStats();
    if (scStats.totalChats === 0) {
      const existingThreads = db.prepare('SELECT data_json FROM threads ORDER BY updated_at DESC').all();
      const parsed = existingThreads.map(r => { try { return JSON.parse(r.data_json); } catch { return null; } }).filter(Boolean);
      if (parsed.length) studyChats.upsertThreads(parsed);
    }
  } catch {}

  const edgeCore = createEdgeStateCore({
    sql: sqlAdapter,
    getEnv: () => process.env,
    fetchImpl,
    quotaPolicy,
    emitBroadcast,
    makeUid: makeThreadUid,
    getSigningSecret,
    getSealKey: getWorkspaceVaultSealKey,
    getWeakRadar,
    hasGeminiKeys,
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
      dispatchBackgroundTurn({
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

  const sha256Hex = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');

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
      }
    } catch {}
    return norm;
  };

  const listRecentIngestedEvents = ({ limit = 30, maxAgeMs = 48 * 3_600_000 } = {}) => {
    const cutoffMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || 48 * 3_600_000);
    const rows = db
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

  const listWebhookSources = () =>
    db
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
    db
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
      const dRow = db.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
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

  // Standing rules, domain packs, push tokens, notifications, vault, outbox, followups,
  // routines, reminders, and local node methods are provided by edgeCore above.

  if (mcpRegistry && typeof mcpRegistry.setDuetHooks === 'function') {
    mcpRegistry.setDuetHooks({
      createReminder,
      upsertRoutine: upsertRoutineRecord,
      scheduleFollowup: addFollowup,
      addOutboxItem,
    });
  }

  const triggerRoutineById = async (routineId, triggerSource = 'manual', { overrideQuota = false } = {}) => {
    const r = db.prepare('SELECT * FROM routines WHERE id = ?').get(routineId);
    if (!r) return null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextRunMs = computeNextRoutineRunMs(r, nowMs);
    const quota = getQuotaSummary(nowMs);
    if (!overrideQuota && !quota.allowAutonomous) {
      db.prepare('UPDATE routines SET last_status = ?, next_run_ms = ?, updated_at = ? WHERE id = ?').run(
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

    if (typeof dispatchBackgroundTurn === 'function' && (hasGeminiKeys() || Number(getGeminiKeys()?.length || 0) > 0)) {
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
      const dispatched = dispatchBackgroundTurn({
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
        domainPackId: activePack.id,
        workspaceTokens: vaultedWorkspaceTokens,
        isAutonomous: true,
        onSettled: ({ fullText, toolCalls = [], meta = {}, error = '' }) => {
          settledSyncStatus = error ? 'error' : 'done';
          const settledAt = new Date().toISOString();
          const settledMs = Date.now();
          db.prepare('UPDATE routines SET last_status = ?, updated_at = ? WHERE id = ?').run(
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
        db.prepare("UPDATE routine_runs SET job_id = ? WHERE run_id = ? AND job_id = ''").run(jobId, routineRunId);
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
      db.prepare(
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
      db.prepare(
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
        body: String(summary || 'Background study signal requires attention.').slice(0, 200),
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

    const existing = db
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

    db.prepare(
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
    db.prepare(
      'DELETE FROM ingested_events WHERE id NOT IN (SELECT id FROM ingested_events ORDER BY ingested_at_ms DESC LIMIT 1500)'
    ).run();

    let tier1Verdict = null;
    try {
      if (typeof runTier1Triage === 'function') {
        tier1Verdict = await runTier1Triage({ event: norm, intentions, nowMs });
      } else {
        const keys = typeof getGeminiKeys === 'function' ? getGeminiKeys() : [];
        tier1Verdict = await runTier1TriageWithCascade({
          event: norm,
          intentions,
          keys: Array.isArray(keys) ? keys : [],
          cooldownTracker: edgeTriageCooldownTracker,
          fetchImpl,
          nowMs,
        });
      }
    } catch {
      tier1Verdict = null;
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
        const evRoutines = db.prepare("SELECT id, event_source_json FROM routines WHERE enabled = 1 AND schedule_kind = 'event'").all();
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

    db.prepare(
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

    return {
      ok: true,
      duplicate: false,
      event: norm,
      decision: evalRes.posdp.decision,
      tier1Verdict,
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
    const prev = db.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
    const nowIso = new Date().toISOString();
    db.prepare(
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
    const existing = db.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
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
    const existing = db.prepare('SELECT * FROM ingestion_cursors WHERE source_key = ?').get(sourceKey);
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

  const getFullState = () => {
    const threadRows = db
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

    const notifications = db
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

    const reminders = db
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
    };
  };

  const buildLocalGeminiUrl = (model, action, apiKey, { useVertex = false } = {}) => {
    const encodedKey = encodeURIComponent(String(apiKey || '').trim());
    if (useVertex || isVertexExpressKey(apiKey)) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:${action}?key=${encodedKey}`;
    }
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}?key=${encodedKey}`;
  };

  const invokeEdgeGeminiEmbed = async (text, { isQuery = false, title = 'none', signal = null } = {}) => {
    const keys = collectGeminiApiKeys(process.env);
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
    const keys = collectGeminiApiKeys(process.env);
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
    const keys = collectGeminiApiKeys(process.env);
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
    signal = null,
  } = {}) => {
    const cleanQuery = String(query || '').trim();
    const { chunks, chunkVecsMap } = studyChats.getCandidateChunksForSearch({
      query: cleanQuery,
      subject,
      folder,
      archivedFilter,
      pinnedOnly,
    });
    let queryVecs = null;
    if (cleanQuery.length >= 3 && chunkVecsMap.size > 0 && collectGeminiApiKeys(process.env).length > 0) {
      const clauses = decomposeQueryClauses(cleanQuery).slice(0, 6);
      const qRes = await Promise.all(clauses.map(c => invokeEdgeGeminiEmbed(c, { isQuery: true, signal }).catch(() => null)));
      const valid = qRes.filter(v => Array.isArray(v) && v.length === 256);
      if (valid.length) queryVecs = valid;
    }
    const filterCandidates = rerank && collectGeminiApiKeys(process.env).length > 0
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
      stats: studyChats.getStats(),
    };
  };

  const getAllowedOriginsForReq = req => {
    const host = String(req.get('x-forwarded-host') || req.get('host') || 'localhost:3000');
    const proto = req.secure || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const origins = [`${proto}://${host}`, 'http://localhost:3000', 'http://127.0.0.1:3000'];
    const originHdr = String(req.get('origin') || '').trim();
    if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+$/i.test(originHdr)) {
      origins.push(originHdr);
    }
    return origins;
  };

  const getRequestOriginInfo = req => {
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || 'localhost:3000');
    const hostname = rawHost.split(':')[0] || 'localhost';
    const isSecure = Boolean(req.secure || req.get('x-forwarded-proto') === 'https' || hostname === 'localhost' || hostname === '127.0.0.1');
    return { rawHost, hostname, isSecure };
  };

  const authenticateSessionOrBearer = async req => {
    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const xTok = req.get('x-workspace-token') || '';
    const provided = bearer || xTok;
    const envSecret = String(process.env.WORKSPACE_AUTH_SECRET || '').trim();

    if (provided) {
      if (!envSecret) return { ok: false, status: 503, error: 'WORKSPACE_AUTH_SECRET is not set on server.' };
      const match = await constantTimeEqual(provided, envSecret);
      return match ? { ok: true, mode: 'bearer' } : { ok: false, status: 401, error: 'Invalid workspace token.' };
    }

    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (!tok) return { ok: false, status: 401, error: 'Authentication required.' };
    const ver = await verifySignedSessionToken(tok, getSigningSecret());
    if (!ver.ok) return { ok: false, status: 401, error: 'Session expired or invalid.' };
    const row = db
      .prepare('SELECT id, method, expires_at_ms FROM sessions WHERE id = ? AND expires_at_ms >= ?')
      .get(ver.payload.sid, Date.now());
    if (!row) return { ok: false, status: 401, error: 'Session revoked or expired.' };

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
      if (!originCheck.ok) {
        return { ok: false, status: 403, error: `Cross-site origin rejected (${originCheck.reason}).` };
      }
    }
    return { ok: true, mode: 'cookie', sessionId: row.id, method: row.method };
  };

  const issueCookieResponse = async (res, req, method, label = '', status = 200, extraJson = {}) => {
    const nowMs = Date.now();
    const sid = randomTokenBase64Url(16);
    const expiresAtMs = nowMs + DEFAULT_SESSION_TTL_MS;
    db.prepare(
      'INSERT INTO sessions (id, method, label, expires_at_ms, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(sid, method, String(label || '').slice(0, 64), expiresAtMs, new Date(nowMs).toISOString());
    db.prepare('DELETE FROM sessions WHERE expires_at_ms < ?').run(nowMs);
    const token = await createSignedSessionToken(
      { sid, sub: 'workspace-owner', method, label },
      getSigningSecret(),
      DEFAULT_SESSION_TTL_MS,
      nowMs
    );
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader(token, { isSecure }));
    return res.status(status).json({
      ok: true,
      authenticated: true,
      method,
      expiresAtMs,
      ...extraJson,
    });
  };

  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: 'express',
      worker: 'ai-kb-local-edge',
      authRequired: true,
      vaultConfigured: false,
      geminiConfigured: hasGeminiKeys(),
    });
  });

  router.get('/auth/status', async (req, res) => {
    const hasEnvSecret = Boolean(String(process.env.WORKSPACE_AUTH_SECRET || '').trim());
    const passcodeHash = getMeta('passcodeHash', '');
    const passkeyCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get();
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    let authenticated = false;
    let method = '';
    let expiresAtMs = 0;
    if (tok) {
      const ver = await verifySignedSessionToken(tok, getSigningSecret());
      if (ver.ok) {
        const row = db
          .prepare('SELECT id, method, expires_at_ms FROM sessions WHERE id = ? AND expires_at_ms >= ?')
          .get(ver.payload.sid, Date.now());
        if (row) {
          authenticated = true;
          method = row.method;
          expiresAtMs = Number(row.expires_at_ms);
        }
      }
    }
    res.json({
      ok: true,
      runtime: 'express',
      authenticated,
      method,
      expiresAtMs,
      needsBootstrap: !hasEnvSecret && !passcodeHash,
      passkeyCount: Number(passkeyCountRow?.cnt || 0),
    });
  });

  router.post('/auth/bootstrap', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const hasEnvSecret = Boolean(String(process.env.WORKSPACE_AUTH_SECRET || '').trim());
    if (hasEnvSecret || getMeta('passcodeHash', '')) {
      return res.status(409).json({ error: 'Workspace passcode is already configured.' });
    }
    const passcode = String(req.body?.passcode || '');
    if (passcode.length < 6) {
      return res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
    }
    const hash = await hashPasscode(passcode);
    setMeta('passcodeHash', hash);
    return issueCookieResponse(res, req, 'passcode', req.body?.label || 'Initial Browser', 201);
  });

  router.post('/auth/login', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const passcode = String(req.body?.passcode || '');
    const envSecret = String(process.env.WORKSPACE_AUTH_SECRET || '').trim();
    const storedHash = getMeta('passcodeHash', '');
    if (!envSecret && !storedHash) {
      return res.status(400).json({ error: 'Claim your initial workspace passcode first.', needsBootstrap: true });
    }
    const valid = envSecret ? await constantTimeEqual(passcode, envSecret) : await verifyPasscodeHash(passcode, storedHash);
    if (!valid) return res.status(401).json({ error: 'Incorrect workspace passcode.' });
    return issueCookieResponse(res, req, 'passcode', req.body?.label || 'Browser Session', 200);
  });

  router.post('/auth/logout', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (tok) {
      const ver = await verifySignedSessionToken(tok, getSigningSecret());
      if (ver.ok) db.prepare('DELETE FROM sessions WHERE id = ?').run(ver.payload.sid);
    }
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader('', { clear: true, isSecure }));
    res.json({ ok: true, authenticated: false });
  });

  router.post('/auth/passkey/login-options', (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    db.prepare('DELETE FROM auth_challenges WHERE expires_at_ms < ?').run(nowMs);
    db.prepare("INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'login', ?, '{}')").run(
      challenge,
      nowMs + 180_000
    );
    const { hostname } = getRequestOriginInfo(req);
    const creds = db.prepare('SELECT credential_id, transports_json FROM passkeys').all();
    res.json({
      ok: true,
      challenge,
      rpId: hostname,
      allowCredentials: creds.map(c => {
        let transports = [];
        try { transports = JSON.parse(c.transports_json || '[]'); } catch {}
        return { id: c.credential_id, type: 'public-key', transports };
      }),
    });
  });

  router.post('/auth/passkey/login-verify', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body || {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    const chRow = db
      .prepare("SELECT challenge FROM auth_challenges WHERE challenge = ? AND kind = 'login' AND expires_at_ms >= ?")
      .get(challenge, Date.now());
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid passkey challenge.' });
    db.prepare('DELETE FROM auth_challenges WHERE challenge = ?').run(challenge);
    const pk = db.prepare('SELECT * FROM passkeys WHERE credential_id = ?').get(credentialId);
    if (!pk) return res.status(401).json({ error: 'Passkey credential not registered.' });
    const resp = body.response || {};
    const { hostname } = getRequestOriginInfo(req);
    const ver = await verifyPasskeyAssertionResponse({
      clientDataJSONB64U: resp.clientDataJSON,
      authenticatorDataB64U: resp.authenticatorData,
      signatureB64U: resp.signature,
      expectedChallenge: challenge,
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
      publicKeySpki: pk.public_key_spki,
      algorithm: Number(pk.algorithm || -7),
      previousSignCount: Number(pk.sign_count || 0),
    });
    if (!ver.ok) return res.status(401).json({ error: ver.error || 'Passkey verification failed.' });
    db.prepare('UPDATE passkeys SET sign_count = ? WHERE credential_id = ?').run(ver.signCount, credentialId);
    return issueCookieResponse(res, req, 'passkey', pk.label || 'Passkey', 200);
  });

  router.post('/webhooks/:routineId', async (req, res) => {
    const rtnId = String(req.params.routineId || '').trim();
    const row = db.prepare('SELECT webhook_secret FROM routines WHERE id = ?').get(rtnId);
    if (!row) return res.status(404).json({ error: 'Routine not found' });
    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
    if (!row.webhook_secret || !(await constantTimeEqual(provided, row.webhook_secret))) {
      return res.status(401).json({ error: 'Invalid webhook secret' });
    }
    const out = await triggerRoutineById(rtnId, 'webhook');
    if (out?.missingKey) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.', code: 'MISSING_API_KEY' });
    }
    return res.status(202).json({ ok: true, ...out });
  });

  // Public signed inbound webhook ingestion feeding proactivity-core.mjs
  router.post('/ingest/webhooks/:sourceId', async (req, res) => {
    const sourceId = String(req.params.sourceId || '').trim();
    const row = db.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(sourceId);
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
    const out = await ingestCanonicalEventAsync(event, {
      targetRoutineId: sourceObj.targetRoutineId,
      autoTriage: sourceObj.autoTriage,
    });

    if (!out.duplicate) {
      db.prepare('UPDATE webhook_sources SET last_event_at_ms = ?, event_count = event_count + 1, updated_at = ? WHERE id = ?')
        .run(nowMs, new Date(nowMs).toISOString(), sourceObj.id);
    }

    return res.status(out.duplicate ? 200 : 202).json({
      ok: true,
      duplicate: Boolean(out.duplicate),
      eventId: out.event.id,
      decision: out.decision,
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

    const pack = getActiveDomainPack();
    const statuses = await getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    const matchedSlot = decoded.emailAddress
      ? statuses.find(s => s.connected && String(s.email || '').toLowerCase() === decoded.emailAddress)?.slot || ''
      : '';

    const out = await runEventIngestionPassAsync({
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
    const row = db
      .prepare("SELECT slot_id, watch_token_hash FROM ingestion_cursors WHERE provider = 'calendar' AND watch_channel_id = ?")
      .get(channelId);
    if (!row || !row.watch_token_hash || !(await constantTimeEqual(sha256Hex(channelToken), row.watch_token_hash))) {
      return res.status(401).json({ error: 'Invalid Calendar watch channel token.' });
    }
    if (resourceState === 'sync') {
      return res.status(200).json({ ok: true, ack: 'sync', slot: row.slot_id });
    }
    const out = await runEventIngestionPassAsync({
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
    next();
  };

  router.get('/auth/passkeys', requireAuth, (_req, res) => {
    const rows = db.prepare('SELECT credential_id, label, algorithm, created_at FROM passkeys ORDER BY created_at DESC').all();
    res.json({
      ok: true,
      passkeys: rows.map(r => ({ id: r.credential_id, label: r.label, algorithm: Number(r.algorithm), createdAt: r.created_at })),
    });
  });

  router.post('/auth/passkey/register-options', requireAuth, (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const userHandle = randomTokenBase64Url(16);
    db.prepare('DELETE FROM auth_challenges WHERE expires_at_ms < ?').run(nowMs);
    db.prepare("INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'register', ?, ?)").run(
      challenge,
      nowMs + 180_000,
      JSON.stringify({ userHandle })
    );
    const { hostname } = getRequestOriginInfo(req);
    const existing = db.prepare('SELECT credential_id FROM passkeys').all();
    res.json({
      ok: true,
      challenge,
      rp: { id: hostname, name: 'AI KB — SBI PO 2027' },
      user: { id: userHandle, name: 'owner@ai-kb', displayName: 'Study Owner' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      excludeCredentials: existing.map(c => ({ id: c.credential_id, type: 'public-key' })),
    });
  });

  router.post('/auth/passkey/register-verify', requireAuth, async (req, res) => {
    const body = req.body || {};
    const challenge = String(body.challenge || '').trim();
    const chRow = db
      .prepare("SELECT meta_json FROM auth_challenges WHERE challenge = ? AND kind = 'register' AND expires_at_ms >= ?")
      .get(challenge, Date.now());
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid registration challenge.' });
    db.prepare('DELETE FROM auth_challenges WHERE challenge = ?').run(challenge);
    let userHandle = 'owner';
    try { userHandle = JSON.parse(chRow.meta_json || '{}').userHandle || 'owner'; } catch {}
    const resp = body.response || {};
    const { hostname } = getRequestOriginInfo(req);
    const ver = await verifyPasskeyRegistrationResponse({
      clientDataJSONB64U: resp.clientDataJSON,
      attestationObjectB64U: resp.attestationObject,
      expectedChallenge: challenge,
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
    });
    if (!ver.ok) return res.status(400).json({ error: ver.error || 'Passkey registration failed.' });
    const label = String(body.label || 'Passkey Device').trim().slice(0, 64) || 'Passkey Device';
    const nowIso = new Date().toISOString();
    db.prepare(
      'INSERT INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      ver.credentialId,
      userHandle,
      label,
      ver.publicKeySpki,
      ver.algorithm,
      ver.signCount,
      JSON.stringify(Array.isArray(resp.transports) ? resp.transports : []),
      nowIso
    );
    res.status(201).json({ ok: true, passkey: { id: ver.credentialId, label, createdAt: nowIso } });
  });

  router.delete('/auth/passkeys/:id', requireAuth, (req, res) => {
    db.prepare('DELETE FROM passkeys WHERE credential_id = ?').run(String(req.params.id || ''));
    res.json({ ok: true, deleted: true });
  });

  const consumeWsTicket = ticket => {
    const clean = String(ticket || '').trim();
    if (!clean) return false;
    const now = Date.now();
    db.prepare('DELETE FROM ws_tickets WHERE expires_at_ms < ?').run(now);
    const row = db
      .prepare('SELECT ticket FROM ws_tickets WHERE ticket = ? AND expires_at_ms >= ?')
      .get(clean, now);
    if (!row) return false;
    db.prepare('DELETE FROM ws_tickets WHERE ticket = ?').run(clean);
    return true;
  };

  const verifyUpgradeSessionCookie = async request => {
    const cookies = parseCookieHeader(request?.headers?.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (!tok) return false;
    const ver = await verifySignedSessionToken(tok, getSigningSecret());
    if (!ver.ok || !ver.payload?.sid) return false;
    const row = db
      .prepare('SELECT id FROM sessions WHERE id = ? AND expires_at_ms >= ?')
      .get(ver.payload.sid, Date.now());
    return Boolean(row);
  };

  const upsertBrowserSession = record => {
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
    try {
      const sessMs = Date.now();
      const diff = kgStore.computeAndRecordSourceDiff({
        sourceKind: 'browser_session',
        sourceKey: `browser:${norm.sessionId}`,
        stateObj: { url: norm.url, title: norm.title, controller: norm.controller, reason: norm.reason },
        nowMs: sessMs,
      });
      if (diff.changed && norm.url) {
        const kgUp = extractGraphUpdatesFromBrowserSession({ session: norm, nowMs: sessMs });
        kgStore.upsertGraphUpdates({ ...kgUp, nowMs: sessMs });
      }
    } catch {}
    return norm;
  };

  const getBrowserSession = sessionId => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return null;
    const row = db.prepare('SELECT * FROM browser_sessions WHERE session_id = ?').get(cleanId);
    if (!row) return null;
    if (Number(row.expires_at_ms || 0) < Date.now()) {
      db.prepare('DELETE FROM browser_sessions WHERE session_id = ?').run(cleanId);
      return null;
    }
    return normalizePersistentBrowserSessionRecord(row);
  };

  const listBrowserSessions = () => {
    const now = Date.now();
    db.prepare('DELETE FROM browser_sessions WHERE expires_at_ms < ?').run(now);
    const rows = db.prepare('SELECT * FROM browser_sessions ORDER BY updated_at DESC LIMIT 32').all();
    return rows.map(r => normalizePersistentBrowserSessionRecord(r)).filter(Boolean);
  };

  const deleteBrowserSession = sessionId => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return false;
    const res = db.prepare('DELETE FROM browser_sessions WHERE session_id = ?').run(cleanId);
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
    return expired.map(r => ({
      sessionId: String(r.session_id || ''),
      profileDir: String(r.profile_dir || ''),
    }));
  };

  router.post('/ws-ticket', requireAuth, (_req, res) => {
    const ticket = makeThreadUid('wst');
    const expiresAtMs = Date.now() + 60_000;
    db.prepare('INSERT INTO ws_tickets (ticket, expires_at_ms) VALUES (?, ?)').run(ticket, expiresAtMs);
    res.json({ ok: true, ticket, expiresAtMs });
  });

  router.get('/state', requireAuth, async (_req, res) => {
    await loadWorkspaceVaultAsync();
    res.json(getFullState());
  });

  router.post('/sync', requireAuth, (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Invalid JSON payload' });
    const curRev = getRevision();
    if (!body.force && body.baseRevision !== undefined && Number.isFinite(Number(body.baseRevision)) && Number(body.baseRevision) < curRev) {
      return res.status(409).json({ error: 'Workspace has newer cloud state', serverRevision: curRev, state: getFullState() });
    }
    const nowIso = new Date().toISOString();
    if (typeof body.instructions === 'string') setMeta('instructions', body.instructions.slice(0, 8000), nowIso);
    if (typeof body.projectMemory === 'string') setMeta('projectMemory', body.projectMemory.slice(0, 6000), nowIso);
    if (Array.isArray(body.memoryEntries)) setMeta('memoryEntriesJson', JSON.stringify(normalizeMemoryEntries(body.memoryEntries, 80)), nowIso);
    if (Array.isArray(body.pinnedIds)) setMeta('pinnedIds', JSON.stringify(body.pinnedIds.slice(0, 40)), nowIso);
    if (body.roleRouting && typeof body.roleRouting === 'object') setMeta('roleRouting', JSON.stringify(body.roleRouting), nowIso);
    if (typeof body.btwEphemeral === 'boolean') setMeta('btwEphemeral', body.btwEphemeral ? '1' : '0', nowIso);
    if (typeof body.activeThreadId === 'string') setMeta('activeThreadId', body.activeThreadId.slice(0, 80), nowIso);
    if (Array.isArray(body.customNotes)) setMeta('customNotes', JSON.stringify(body.customNotes.slice(0, 40)), nowIso);
    if (Array.isArray(body.standingRules)) saveStandingRules(body.standingRules, nowIso);
    if (Array.isArray(body.standingRuleAudit)) {
      setMeta('standingRuleAuditJson', JSON.stringify(normalizeStandingRuleAuditLog(body.standingRuleAudit)), nowIso);
    }
    if (typeof body.activeDomainPackId === 'string' && body.activeDomainPackId.trim()) {
      const packsNow = getDomainPacksState().packs;
      const cleanId = body.activeDomainPackId.trim().toLowerCase();
      if (packsNow.some(p => p.id === cleanId)) {
        setMeta('activeDomainPackId', cleanId, nowIso);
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
        db.prepare(
          'INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json'
        ).run(id, role, status, pinned, idx, updatedAt, JSON.stringify({ ...th, role }));
      }
      if (body.replaceThreads === true) {
        const keepSet = new Set(keepIds);
        for (const r of db.prepare('SELECT id FROM threads').all()) {
          if (!keepSet.has(r.id)) db.prepare('DELETE FROM threads WHERE id = ?').run(r.id);
        }
      }
      const archiveList = Array.isArray(body.studyChats) ? body.studyChats : [];
      try { studyChats.upsertThreads([...incoming, ...archiveList], { nowIso }); } catch {}
    } else if (Array.isArray(body.studyChats) && body.studyChats.length) {
      try { studyChats.upsertThreads(body.studyChats, { nowIso }); } catch {}
    }
    const revision = bumpRevision(nowIso);
    emitBroadcast({
      type: 'workspace_sync',
      revision,
      updatedAt: nowIso,
      clientId: String(body.clientId || ''),
    });
    res.json({ ok: true, revision, updatedAt: nowIso, studyChatStats: studyChats.getStats() });
  });

  router.post('/threads/:threadId/pin', requireAuth, (req, res) => {
    const threadId = String(req.params.threadId || '');
    const row = db.prepare('SELECT pinned, data_json FROM threads WHERE id = ?').get(threadId);
    if (!row) return res.status(404).json({ error: 'Thread not found' });
    const nextPinned = typeof req.body?.pinned === 'boolean' ? (req.body.pinned ? 1 : 0) : (row.pinned ? 0 : 1);
    const parsed = JSON.parse(row.data_json);
    parsed.pinned = Boolean(nextPinned);
    const nowIso = new Date().toISOString();
    db.prepare('UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?').run(
      nextPinned,
      nowIso,
      JSON.stringify(parsed),
      threadId
    );
    try { studyChats.organizeChat(threadId, { pinned: Boolean(nextPinned) }, { nowIso }); } catch {}
    const revision = bumpRevision(nowIso);
    emitBroadcast({ type: 'thread_pinned', threadId, pinned: Boolean(nextPinned), revision });
    res.json({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
  });

  router.get('/chats', requireAuth, (req, res) => {
    const listed = studyChats.listChats({
      subject: String(req.query.subject || ''),
      folder: String(req.query.folder || ''),
      archivedFilter: String(req.query.archived || 'all'),
      pinnedOnly: req.query.pinned === '1' || req.query.pinned === 'true',
      limit: Number(req.query.limit) || 60,
      offset: Number(req.query.offset) || 0,
    });
    res.json({ ok: true, ...listed, stats: studyChats.getStats() });
  });

  router.post('/chats/organize', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    if (!threadId) return res.status(400).json({ error: 'threadId is required' });
    const nowIso = new Date().toISOString();
    if (body.thread && typeof body.thread === 'object') {
      try { studyChats.upsertThreads([body.thread], { nowIso }); } catch {}
    }
    const updated = studyChats.organizeChat(threadId, body, { nowIso });
    if (!updated) return res.status(404).json({ error: 'Study chat not found' });
    const revision = bumpRevision(nowIso);
    emitBroadcast({ type: 'study_chat_organized', threadId: updated.threadId, org: updated.org, title: updated.title, revision });
    res.json({ ok: true, ...updated, revision, stats: studyChats.getStats() });
  });

  router.post('/chats/search', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await searchStudyChatsWithPipeline({
      query: body.query || '',
      subject: body.subject || '',
      folder: body.folder || '',
      archivedFilter: body.archivedFilter || body.archived || 'all',
      pinnedOnly: Boolean(body.pinnedOnly),
      topK: Number(body.topK) || 16,
      rerank: Boolean(body.rerank),
      signal: ac.signal,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/chats/embed', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const limit = Math.max(1, Math.min(24, Number(body.limit) || 12));
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await embedPendingStudyChatChunks({ limit, signal: ac.signal });
    res.json(out);
  });

  router.get('/chats/:threadId', requireAuth, (req, res) => {
    const chat = studyChats.getChatById(String(req.params.threadId || '').trim());
    if (!chat) return res.status(404).json({ error: 'Study chat not found' });
    res.json({ ok: true, chat });
  });

  router.delete('/chats/:threadId', requireAuth, (req, res) => {
    const tid = String(req.params.threadId || '').trim();
    const deleted = studyChats.deleteChat(tid);
    db.prepare('DELETE FROM threads WHERE id = ?').run(tid);
    const revision = bumpRevision();
    emitBroadcast({ type: 'study_chat_deleted', threadId: tid, revision });
    res.json({ ok: true, threadId: tid, deleted, revision, stats: studyChats.getStats() });
  });

  router.post('/notifications/read', requireAuth, (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length) {
      const stmt = db.prepare('UPDATE notifications SET read = 1 WHERE id = ?');
      for (const id of ids.slice(0, 50)) stmt.run(String(id));
    } else {
      db.prepare('UPDATE notifications SET read = 1').run();
    }
    res.json({ ok: true });
  });

  router.get('/reminders', requireAuth, (_req, res) => {
    res.json({ ok: true, reminders: listReminders() });
  });

  router.post('/reminders', requireAuth, (req, res) => {
    const reminder = createReminder(req.body || {});
    emitBroadcast({ type: 'reminder_scheduled', reminder });
    res.status(201).json({ ok: true, reminder });
  });

  router.delete('/reminders/:id', requireAuth, (req, res) => {
    const id = String(req.params.id || '');
    db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
    emitBroadcast({ type: 'reminder_deleted', reminderId: id });
    res.json({ ok: true, deleted: true });
  });

  router.get('/routines', requireAuth, (_req, res) => {
    res.json({ ok: true, routines: listRoutines(), templates: ROUTINE_TEMPLATES });
  });

  router.post('/routines', requireAuth, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.goalPrompt || '').trim()) {
      return res.status(400).json({ error: 'goalPrompt is required' });
    }
    const saved = upsertRoutineRecord(req.body);
    res.status(201).json({ ok: true, routine: saved });
  });

  router.put('/routines/:id', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const existing = listRoutines().find(r => r.id === id);
    if (!existing) return res.status(404).json({ error: 'Routine not found' });
    const saved = upsertRoutineRecord({ ...existing, ...(req.body || {}), id });
    res.json({ ok: true, routine: saved });
  });

  router.delete('/routines/:id', requireAuth, (req, res) => {
    db.prepare('DELETE FROM routines WHERE id = ?').run(String(req.params.id || ''));
    res.json({ ok: true, deleted: true });
  });

  router.post('/routines/:id/run', requireAuth, async (req, res) => {
    const out = await triggerRoutineById(String(req.params.id || ''), 'manual', {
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
    const id = String(req.params.id || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    const routine = listRoutines().find(r => r.id === id);
    if (!routine) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: id, runs: listRoutineRuns(id, limit) });
  });

  router.get('/routines/:id/runs/:runId', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const runId = String(req.params.runId || '').trim();
    const run = getRoutineRunEntry(id, runId);
    if (!run) return res.status(404).json({ error: 'Routine run not found' });
    return res.json({ ok: true, run });
  });

  router.get('/routines/:id/webhook-secret', requireAuth, (req, res) => {
    const out = revealRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret });
  });

  router.post('/routines/:id/webhook-secret/rotate', requireAuth, (req, res) => {
    const out = rotateRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret, updatedAt: out.updatedAt });
  });

  router.post('/shares', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    let threadObj = body.thread && typeof body.thread === 'object' ? body.thread : null;
    if (!threadObj && threadId) {
      const row = db.prepare('SELECT data_json FROM threads WHERE id = ?').get(threadId);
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
    const snap = createShareRecord({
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

  router.delete('/shares/:token', requireAuth, (req, res) => {
    const token = String(req.params.token || '').trim();
    const deleted = deleteShareRecord(token);
    return res.json({ ok: true, token, deleted });
  });

  router.get('/quota', requireAuth, (_req, res) => {
    res.json({ ok: true, quota: getQuotaSummary() });
  });

  router.get('/push/vapid-public-key', requireAuth, async (_req, res) => {
    const v = await getOrCreateVapidKeys();
    res.json({ ok: true, publicKey: v.publicKey });
  });

  router.post('/push/subscribe', requireAuth, (req, res) => {
    const sub = req.body?.subscription || req.body || {};
    const endpoint = String(sub.endpoint || '').trim();
    const p256dh = String(sub.keys?.p256dh || '').trim();
    const auth = String(sub.keys?.auth || '').trim();
    if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
      return res.status(400).json({ error: 'Valid HTTPS Web Push subscription is required.' });
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      'INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, updated_at=excluded.updated_at'
    ).run(endpoint, p256dh, auth, String(req.body?.label || 'Browser Device').slice(0, 64), nowIso, nowIso);
    res.json({ ok: true, subscribed: true });
  });

  router.post('/push/unsubscribe', requireAuth, (req, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    res.json({ ok: true, subscribed: false });
  });

  router.post('/push/test', requireAuth, async (_req, res) => {
    const result = await dispatchWebPush({
      title: 'AI KB Duet Push Test',
      body: 'Background alerts & approval notifications are active on this device.',
      kind: 'test',
      url: '/?mode=home',
    });
    res.json({ ok: true, ...result });
  });

  router.post('/workspace/schedule-digest', requireAuth, (req, res) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = saveScheduleDigestPayload(raw, new Date().toISOString());
    res.json({ ok: true, updatedAt: saved.updatedAt });
  });

  router.get('/workspace/schedule-digest', requireAuth, (_req, res) => {
    const row = db.prepare('SELECT content, updated_at FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
    if (!row) return res.json({ ok: true, digest: null });
    try {
      return res.json({ ok: true, digest: JSON.parse(row.content), updatedAt: row.updated_at });
    } catch {
      return res.json({ ok: true, digest: null });
    }
  });

  router.get('/workspace/tokens/status', requireAuth, async (req, res) => {
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const pack = getActiveDomainPack(reqPackId);
    await resolveVaultedTokensAsync({ packId: pack.id, slotDefs: pack.workspaceSlots }).catch(() => ({}));
    const slots = await getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    res.json({ ok: true, packId: pack.id, slots });
  });

  router.post('/workspace/tokens', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = sanitizeVaultPackId(req.get('x-domain-pack-id') || body.packId || body.domainPackId || getActiveDomainPack().id);
    const pack = getActiveDomainPack(reqPackId);
    const entries = Array.isArray(body.slots)
      ? body.slots
      : Array.isArray(body.entries)
        ? body.entries
        : [body];
    const out = await upsertWorkspaceVaultTokensAsync(entries, {
      packId: pack.id,
      slotDefs: pack.workspaceSlots,
    });
    if (!out.ok || !out.updatedSlots.length) {
      return res.status(400).json({ error: 'Valid Workspace slot and OAuth accessToken are required.', packId: pack.id });
    }
    if (body.syncDigest !== false) {
      void refreshScheduleDigestFromVaultAsync({ force: false, packId: pack.id }).catch(() => {});
    }
    return res.json({
      ok: true,
      packId: out.packId,
      updatedSlots: out.updatedSlots,
      slots: out.statuses,
    });
  });

  router.delete('/workspace/tokens/:slot', requireAuth, async (req, res) => {
    const slot = String(req.params.slot || '').trim();
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const out = await deleteVaultedSlotTokenAsync({ packId: reqPackId, slot });
    res.json({
      ok: true,
      removed: out.removed,
      packId: out.packId,
      slots: out.statuses,
    });
  });

  router.post('/workspace/sync-digest', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = String(req.get('x-domain-pack-id') || body.packId || body.domainPackId || '').trim();
    try {
      const out = await refreshScheduleDigestFromVaultAsync({ force: true, packId: reqPackId });
      return res.json({
        ...out,
        slots: await getWorkspaceVaultStatusesAsync({ packId: reqPackId }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace digest sync failed') });
    }
  });

  router.get('/credentials', requireAuth, async (req, res) => {
    const targetUrl = String(req.query.url || '').trim();
    const entries = await listCredentialEntriesAsync({ targetUrl });
    return res.json({
      ok: true,
      entries,
      onepassword: getOnePasswordStatus(process.env),
    });
  });

  router.post('/credentials', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await upsertCredentialEntryAsync(body);
    if (!out.ok) {
      return res.status(400).json({ error: out.error });
    }
    return res.status(body.id ? 200 : 201).json({
      ok: true,
      entry: out.entry,
      entries: out.entries,
    });
  });

  router.delete('/credentials/:id', requireAuth, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const out = await deleteCredentialEntryAsync(id);
    return res.json({
      ok: true,
      removed: out.removed,
      entries: out.entries,
    });
  });

  router.get('/credentials/onepassword/status', requireAuth, (_req, res) => {
    return res.json({ ok: true, ...getOnePasswordStatus(process.env) });
  });

  router.get('/credentials/onepassword/items', requireAuth, async (req, res) => {
    try {
      const vaultId = String(req.query.vaultId || '').trim();
      const out = await listOnePasswordItems({ env: process.env, vaultId, fetchImpl });
      return res.status(out.configured ? 200 : 503).json({ ok: out.configured, ...out });
    } catch (err) {
      return res.status(502).json({ ok: false, error: String(err?.message || 'Failed to query 1Password items.') });
    }
  });

  const issuePasskeyApprovalChallenge = (req, res, kind = 'credential_inject') => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const meta = {
      kind: kind === 'approval_action' ? 'approval_action' : 'credential_inject',
      jobId: String(body.jobId || '').trim().slice(0, 64),
      approvalId: String(body.approvalId || '').trim().slice(0, 80),
      toolName: String(body.toolName || '').trim().slice(0, 120),
      argDigestSha256: String(body.argDigestSha256 || '').trim().slice(0, 128),
      hardBlockCategory: String(body.hardBlockCategory || '').trim().slice(0, 48),
      tainted: Boolean(body.tainted),
    };
    db.prepare('DELETE FROM auth_challenges WHERE expires_at_ms < ?').run(nowMs);
    db.prepare('INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, ?, ?, ?)').run(
      challenge,
      meta.kind,
      nowMs + 180_000,
      JSON.stringify(meta)
    );
    const { hostname } = getRequestOriginInfo(req);
    const creds = db.prepare('SELECT credential_id, transports_json FROM passkeys').all();
    return res.json({
      ok: true,
      passkeyRequired: creds.length > 0,
      challenge,
      rpId: hostname,
      argDigestSha256: meta.argDigestSha256,
      allowCredentials: creds.map(c => {
        let transports = [];
        try { transports = JSON.parse(c.transports_json || '[]'); } catch {}
        return { id: c.credential_id, type: 'public-key', transports };
      }),
    });
  };

  router.post('/credentials/approval-challenge', requireAuth, (req, res) => {
    return issuePasskeyApprovalChallenge(req, res, 'credential_inject');
  });

  router.post('/approvals/challenge', requireAuth, (req, res) => {
    return issuePasskeyApprovalChallenge(req, res, 'approval_action');
  });

  const getPasskeyCount = () => {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get();
    return Number(row?.cnt || 0);
  };

  const verifyActionApprovalPasskey = async (req, assertion = null, expectedMeta = {}) => {
    const body = assertion && typeof assertion === 'object' ? assertion : {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    if (!credentialId || !challenge) {
      return { ok: false, status: 401, code: 'passkey_required', error: 'Passkey assertion and challenge are required.' };
    }
    const chRow = db
      .prepare("SELECT challenge, kind, meta_json FROM auth_challenges WHERE challenge = ? AND kind IN ('credential_inject', 'approval_action') AND expires_at_ms >= ?")
      .get(challenge, Date.now());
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

    db.prepare('DELETE FROM auth_challenges WHERE challenge = ?').run(challenge);
    const pk = db.prepare('SELECT * FROM passkeys WHERE credential_id = ?').get(credentialId);
    if (!pk) {
      return { ok: false, status: 401, code: 'passkey_not_found', error: 'Registered passkey credential not found.' };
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
      publicKeySpki: pk.public_key_spki,
      algorithm: Number(pk.algorithm || -7),
      previousSignCount: Number(pk.sign_count || 0),
    });
    if (!ver.ok) {
      return { ok: false, status: 401, code: 'passkey_invalid', error: ver.error || 'Passkey verification failed.' };
    }
    db.prepare('UPDATE passkeys SET sign_count = ? WHERE credential_id = ?').run(ver.signCount, credentialId);
    return { ok: true, credentialId, argDigestSha256: challengeDigest || expectedDigest };
  };

  const verifyCredentialApprovalPasskey = (req, assertion = null, expectedMeta = {}) =>
    verifyActionApprovalPasskey(req, assertion, expectedMeta);

  router.get('/jobs', requireAuth, (_req, res) => {
    const jobs = serverJobStore ? serverJobStore.listJobs([]) : [];
    res.json({ ok: true, jobs });
  });

  // -------------------------------------------------------------------------
  // Durable Agent Runs & Persistent Cloud VM Workspace Routes (Edge Parity)
  // -------------------------------------------------------------------------
  router.get('/runs', requireAuth, (req, res) => {
    if (!serverRunStore) return res.json({ ok: true, runs: [] });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const status = String(req.query.status || '').trim();
    res.json({ ok: true, runtime: 'express', runs: serverRunStore.listRuns({ limit, status }) });
  });

  router.get('/runs/:runId', requireAuth, (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    return res.json({ ok: true, ...run });
  });

  router.get('/runs/:runId/events', requireAuth, (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    const afterSeq = Math.max(0, Number(req.query.afterSeq ?? req.get('last-event-id')) || 0);
    const events = serverRunStore.getEventsAfter(runId, afterSeq);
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

  router.post('/runs/:runId/cancel', requireAuth, (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (run.jobId && serverJobStore) serverJobStore.cancelJob(run.jobId);
    const cancelled = serverRunStore.cancelRun(runId);
    return res.json({ ok: true, run: cancelled });
  });

  router.get('/workspace/files', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.json({ ok: true, files: [], workspaceId: 'default' });
    const workspaceId = normalizeWorkspaceId(req.query.workspaceId || 'default');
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
    const workspaceId = normalizeWorkspaceId(req.query.workspaceId || 'default');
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

  router.post('/workspace/write', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
    try {
      const out = await serverSandbox.writeFile(workspaceId, req.body?.path || '', req.body?.content ?? '');
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to write file' });
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace write failed') });
    }
  });

  router.post('/workspace/snapshot', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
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

  router.post('/workspace/hibernate', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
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
    const workspaceId = normalizeWorkspaceId(req.query.workspaceId || 'default');
    return res.json({
      ok: true,
      workspaceId,
      networkPolicy: serverSandbox.getWorkspaceNetworkPolicy?.(workspaceId) || 'offline',
      isolation: dockerSandboxAdapter?.getIsolationStatus?.() || serverSandbox.getIsolationCapabilities?.() || null,
    });
  });

  router.post('/workspace/network-policy', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
    const out = dockerSandboxAdapter?.setWorkspaceNetworkPolicy
      ? dockerSandboxAdapter.setWorkspaceNetworkPolicy(workspaceId, req.body?.networkPolicy || 'offline')
      : serverSandbox.setWorkspaceNetworkPolicy?.(workspaceId, req.body?.networkPolicy || 'offline') || { ok: false };
    return res.json(out);
  });

  router.get('/workspace/taint', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.query.workspaceId || 'default');
    return res.json(serverSandbox.getWorkspaceTaintStatus?.(workspaceId) || { ok: true, workspaceId, workspaceTainted: false, fileCount: 0, files: {} });
  });

  router.post('/workspace/taint/clear', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
    const targetPath = String(req.body?.path || '').trim();
    return res.json(serverSandbox.clearWorkspaceTaint?.(workspaceId, targetPath) || { ok: false });
  });

  // -------------------------------------------------------------------------
  // P2: Outbox & Deliverables Queue Routes
  // -------------------------------------------------------------------------
  router.get('/outbox', requireAuth, (req, res) => {
    const status = String(req.query.status || 'active');
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || DEFAULT_OUTBOX_LIMIT));
    const items = listOutboxItems({ status, limit });
    const summary = buildOutboxDigestSummary(items);
    res.json({ ok: true, items, summary });
  });

  router.post('/outbox', requireAuth, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.title || '').trim()) {
      return res.status(400).json({ error: 'title is required' });
    }
    const item = addOutboxItem(req.body);
    res.status(201).json({ ok: true, item });
  });

  router.post('/outbox/:id/read', requireAuth, (req, res) => {
    const result = markOutboxItemRead(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/:id/dismiss', requireAuth, (req, res) => {
    const result = dismissOutboxItem(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/clear', requireAuth, (_req, res) => {
    res.json(clearOutbox());
  });

  // -------------------------------------------------------------------------
  // P2: Event Inbox & Follow-Up Routes
  // -------------------------------------------------------------------------
  router.get('/followups', requireAuth, (req, res) => {
    const status = String(req.query.status || 'pending');
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    res.json({ ok: true, followups: listFollowups({ status, limit }) });
  });

  router.post('/followups', requireAuth, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.prompt || '').trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    const item = addFollowup(req.body);
    res.status(201).json({ ok: true, followup: item });
  });

  router.delete('/followups/:id', requireAuth, (req, res) => {
    res.json(cancelFollowup(String(req.params.id || '')));
  });

  // -------------------------------------------------------------------------
  // P2: Local Companion Node Lease Routes
  // -------------------------------------------------------------------------
  router.get('/node/status', requireAuth, (_req, res) => {
    res.json({ ok: true, ...getLocalNodeStatus() });
  });

  router.post('/node/pair', requireAuth, (req, res) => {
    res.status(201).json(pairLocalNode(req.body || {}));
  });

  router.post('/node/renew-lease', requireAuth, (req, res) => {
    const { nodeId, leaseMs } = req.body || {};
    res.json(renewLocalNodeLease(nodeId, leaseMs));
  });

  router.post('/node/revoke', requireAuth, (req, res) => {
    const { nodeId } = req.body || {};
    res.json(revokeLocalNode(nodeId));
  });

  router.post('/node/validate-command', requireAuth, (req, res) => {
    const cmd = String(req.body?.command || '');
    res.json(validateLocalNodeCommand(cmd));
  });

  // -------------------------------------------------------------------------
  // Proactive Policy, Prospective Memory & 3T Calibration Routes
  // -------------------------------------------------------------------------
  router.get('/proactive', requireAuth, (_req, res) => {
    const telemetry = getStudyTelemetrySnapshot();
    res.json({
      ok: true,
      calibration: getProactiveCalibration(),
      intentions: getProspectiveIntentions(),
      auditLog: getProactiveAuditLog(),
      telemetrySummary: {
        syncedAtMs: telemetry.syncedAtMs,
        dueCards: telemetry.dueCards,
        mistakesCount: telemetry.mistakes.length,
        mocksCount: telemetry.mocks.length,
        prelimsDays: telemetry.prelimsDays,
      },
      knowledgeGraphStats: kgStore.listGraphSnapshot({ limit: 1 }).stats,
      ingestion: {
        cursors: listIngestionCursors(),
        webhookSources: listWebhookSources(),
        recentEvents: listRecentIngestedEvents({ limit: 25 }),
      },
    });
  });

  router.get('/knowledge-graph', requireAuth, (req, res) => {
    const sourceKind = String(req.query.sourceKind || 'all').trim();
    const taintStatus = String(req.query.taintStatus || 'all').trim();
    const query = String(req.query.q || req.query.query || '').trim();
    const limit = Math.max(1, Math.min(120, Number(req.query.limit) || 50));
    const snap = kgStore.listGraphSnapshot({ sourceKind, taintStatus, query, limit });
    res.json({ ok: true, ...snap });
  });

  router.post('/knowledge-graph/resolve', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = body.action === 'discard' ? 'discard' : 'approve';
    const out = kgStore.resolveQuarantinedEpisode({
      episodeId: String(body.episodeId || ''),
      action,
    });
    if (!out.ok) return res.status(404).json(out);
    if (action === 'approve' && out.summary) {
      const nextMem = kgStore.projectMemorySummary({
        existingMemory: getMeta('projectMemory', ''),
      });
      const nowIso = new Date().toISOString();
      setMeta('projectMemory', nextMem, nowIso);
      bumpRevision(nowIso);
    }
    emitBroadcast({ type: 'proactive_updated' });
    return res.json({ ...out, stats: kgStore.listGraphSnapshot({ limit: 1 }).stats });
  });

  router.post('/knowledge-graph/consolidate', requireAuth, async (_req, res) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    try {
      const digestRow = db.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (digestRow?.content) {
        const upDoc = extractGraphUpdatesFromWorkspaceDoc({
          keyPath: 'workspace/schedule_digest.json',
          content: digestRow.content,
          nowMs,
        });
        kgStore.upsertGraphUpdates({ ...upDoc, nowMs });
      }
      const nextMemory = kgStore.projectMemorySummary({ existingMemory: getMeta('projectMemory', '') });
      setMeta('projectMemory', nextMemory, nowIso);
      kgStore.pruneOldRecords();
      bumpRevision(nowIso);
      emitBroadcast({ type: 'proactive_updated' });
      return res.json({
        ok: true,
        projectMemoryLength: nextMemory.length,
        ...kgStore.listGraphSnapshot({ limit: 25 }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Knowledge graph consolidation failed') });
    }
  });

  router.post('/proactive/telemetry', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const saved = saveStudyTelemetrySnapshot(body.studyState || body, nowMs);
    let evaluation = null;
    if (body.evaluateNow === true) {
      const evOut = await evaluateServerProactiveCuesAsync({
        focusState: String(body.focusState || saved.focusStateHint || 'idle'),
        recordDecision: body.recordDecision !== false,
      });
      evaluation = evOut.evaluation;
    }
    res.json({
      ok: true,
      syncedAtMs: saved.syncedAtMs,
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

  router.post('/proactive/intentions', requireAuth, (req, res) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const nowIso = new Date().toISOString();
    const item = normalizeProspectiveIntention(raw);
    const existing = getProspectiveIntentions().filter(x => x.id !== item.id);
    const intentions = saveProspectiveIntentions([item, ...existing], nowIso);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated' });
    res.status(201).json({ ok: true, intention: item, intentions });
  });

  router.delete('/proactive/intentions/:id', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const nowIso = new Date().toISOString();
    const intentions = saveProspectiveIntentions(getProspectiveIntentions().filter(x => x.id !== id), nowIso);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated' });
    res.json({ ok: true, deleted: true, intentions });
  });

  router.post('/proactive/feedback', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let nextCal = getProactiveCalibration();
    if (typeof body.dndEnabled === 'boolean') nextCal.dndEnabled = body.dndEnabled;
    if (body.posture) nextCal.posture = String(body.posture);
    if (body.outcome) {
      nextCal = recordInterventionFeedback(nextCal, body.outcome, nowMs);
    }
    const calibration = saveProactiveCalibration(nextCal, nowIso);
    if (body.auditEntry && typeof body.auditEntry === 'object') {
      appendProactiveAudit(body.auditEntry, nowIso);
    }
    bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated' });
    res.json({ ok: true, calibration, auditLog: getProactiveAuditLog() });
  });

  router.post('/proactive/replay', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const intention = body.intention || getProspectiveIntentions().find(x => x.id === body.intentionId);
    if (!intention) return res.status(404).json({ error: 'Intention not found' });
    const studyState = await buildServerStudyStateAsync({ overrideStudyState: body.studyState || null });
    const replay = runHistoricalReplayCheck(intention, studyState);
    res.json({ ok: true, replay });
  });

  router.post('/proactive/evaluate', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.studyState && typeof body.studyState === 'object' && Object.keys(body.studyState).length > 0) {
      saveStudyTelemetrySnapshot(body.studyState, Date.now());
    }
    const out = await evaluateServerProactiveCuesAsync({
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
  router.get('/ingest/status', requireAuth, (_req, res) => {
    const telemetry = getStudyTelemetrySnapshot();
    res.json({
      ok: true,
      cursors: listIngestionCursors(),
      webhookSources: listWebhookSources(),
      recentEvents: listRecentIngestedEvents({ limit: 25 }),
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

  router.post('/ingest/sync', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await runEventIngestionPassAsync({
      force: true,
      targetSlot: String(body.slot || '').trim().toLowerCase(),
      providers: Array.isArray(body.providers) ? body.providers : null,
      evaluateCues: body.evaluateCues !== false,
    });
    res.json({
      ...out,
      cursors: listIngestionCursors(),
      recentEvents: listRecentIngestedEvents({ limit: 25 }),
    });
  });

  router.get('/ingest/sources', requireAuth, (_req, res) => {
    res.json({ ok: true, sources: listWebhookSources() });
  });

  router.post('/ingest/sources', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!String(body.label || body.name || '').trim()) {
      return res.status(400).json({ error: 'Webhook source label is required.' });
    }
    const nowMs = Date.now();
    const norm = normalizeWebhookSourceRecord(body, { nowMs });
    const existing = db.prepare('SELECT id, secret_hash FROM webhook_sources WHERE id = ?').get(norm.id);
    const plainSecret = existing ? '' : `whsec_${randomTokenBase64Url(24)}`;
    const secretHash = existing ? existing.secret_hash : sha256Hex(plainSecret);
    db.prepare(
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
    const saved = listWebhookSources().find(s => s.id === norm.id);
    emitBroadcast({ type: 'ingestion_updated' });
    return res.status(existing ? 200 : 201).json({
      ok: true,
      source: saved,
      webhookPath: `/api/edge/ingest/webhooks/${encodeURIComponent(norm.id)}`,
      ...(plainSecret ? { webhookSecret: plainSecret } : {}),
    });
  });

  router.put('/ingest/sources/:id', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(id);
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
    db.prepare(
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
    const saved = listWebhookSources().find(s => s.id === id);
    emitBroadcast({ type: 'ingestion_updated' });
    return res.json({ ok: true, source: saved });
  });

  router.delete('/ingest/sources/:id', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    db.prepare('DELETE FROM webhook_sources WHERE id = ?').run(id);
    emitBroadcast({ type: 'ingestion_updated' });
    res.json({ ok: true, deleted: true, sources: listWebhookSources() });
  });

  router.get('/standing-rules', requireAuth, (_req, res) => {
    res.json({ ok: true, ...getStandingRulesSnapshot() });
  });

  router.post('/standing-rules', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = upsertStandingRule(body, body.meta || {});
    if (!out.ok) {
      return res.status(out.hardBlocked ? 403 : 400).json(out);
    }
    return res.status(201).json(out);
  });

  router.put('/standing-rules/:id', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = toggleStandingRule(req.params.id, body);
    if (!out.ok) {
      return res.status(out.status || 400).json(out);
    }
    return res.json(out);
  });

  router.delete('/standing-rules/:id', requireAuth, (req, res) => {
    const out = deleteStandingRule(req.params.id);
    if (!out.ok) {
      return res.status(out.status || 404).json(out);
    }
    return res.json(out);
  });

  router.post('/standing-rules/evaluate', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const evaluation = evaluateStandingRuleForTool({
      toolName: String(body.toolName || ''),
      args: body.args && typeof body.args === 'object' ? body.args : {},
      connectorId: String(body.connectorId || ''),
      workspaceSlot: String(body.workspaceSlot || ''),
      taintedReasons: Array.isArray(body.taintedReasons) ? body.taintedReasons : [],
      meta: body.meta && typeof body.meta === 'object' ? body.meta : {},
    });
    res.json({ ok: true, evaluation });
  });

  router.get('/domain-packs', requireAuth, (_req, res) => {
    res.json({ ok: true, ...getDomainPacksState() });
  });

  router.post('/domain-packs/active', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = setActiveDomainPackId(String(body.packId || body.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.put('/domain-packs/:id', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = upsertDomainPack(body, String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.delete('/domain-packs/:id', requireAuth, (req, res) => {
    const out = deleteOrResetDomainPack(String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 404).json(out);
    return res.json(out);
  });

  router.post('/domain-packs/import', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawText = typeof body.rawText === 'string'
      ? body.rawText
      : (typeof body.text === 'string'
        ? body.text
        : (typeof body.content === 'string' ? body.content : JSON.stringify(body.pack || body)));
    const out = importDomainPack(rawText, { activate: body.activate === true });
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  let schedulerTimer = null;
  let schedulerTickInFlight = false;
  let lastDueCheckMs = 0;
  let lastIngestTickMs = 0;
  let lastConsolidateMs = 0;
  const resolvedSchedulerMs = Number.isFinite(Number(schedulerIntervalMs))
    ? Math.max(5000, Math.min(300_000, Math.trunc(Number(schedulerIntervalMs))))
    : 15_000;
  const runSchedulerCadencePassAsync = async (now = Date.now()) => {
    if (schedulerTickInFlight) return;
    schedulerTickInFlight = true;
    try {
      const plan = planSchedulerTick({
        nowMs: now,
        lastDueCheckMs,
        lastIngestMs: lastIngestTickMs,
        lastConsolidateMs,
        dueCheckIntervalMs: resolvedSchedulerMs,
        ingestIntervalMs: Math.max(30_000, Number(ingestPollIntervalMs) || DEFAULT_INGEST_POLL_INTERVAL_MS),
        consolidateIntervalMs: 300_000,
      });
      if (plan.runDueTimers) {
        lastDueCheckMs = now;
        const dueReminders = db
          .prepare("SELECT id, thread_id, message FROM reminders WHERE status = 'pending' AND fire_at_ms <= ?")
          .all(now);
        for (const r of dueReminders) {
          db.prepare("UPDATE reminders SET status = 'fired' WHERE id = ?").run(r.id);
          addNotification({
            kind: 'reminder',
            threadId: r.thread_id,
            title: 'Thread Reminder',
            body: r.message || 'Scheduled study check-in.',
          });
          emitBroadcast({ type: 'reminder_deleted', reminderId: r.id });
        }
        const dueRoutines = db
          .prepare('SELECT id FROM routines WHERE enabled = 1 AND next_run_ms > 0 AND next_run_ms <= ?')
          .all(now);
        for (const rtn of dueRoutines) {
          void triggerRoutineById(rtn.id, 'scheduler').catch(() => {});
        }
        const dueFollowups = db
          .prepare("SELECT id FROM followups WHERE status = 'pending' AND due_at_ms <= ?")
          .all(now);
        for (const fu of dueFollowups) {
          void triggerFollowupById(fu.id).catch(() => {});
        }
      }
      if (plan.runEventIngestion) {
        lastIngestTickMs = now;
        await refreshScheduleDigestFromVaultAsync().catch(() => {});
        await runEventIngestionPassAsync().catch(() => {});
      }
      if (plan.runKgConsolidation) {
        lastConsolidateMs = now;
        try {
          const nextMem = kgStore.projectMemorySummary({ existingMemory: getMeta('projectMemory', '') });
          if (nextMem !== getMeta('projectMemory', '')) {
            setMeta('projectMemory', nextMem, new Date(now).toISOString());
          }
          kgStore.pruneOldRecords();
        } catch {}
      }
    } catch {} finally {
      schedulerTickInFlight = false;
    }
  };
  if (startScheduler) {
    schedulerTimer = setInterval(() => {
      void runSchedulerCadencePassAsync(Date.now()).catch(() => {});
    }, resolvedSchedulerMs);
    schedulerTimer.unref?.();
  }

  return {
    router,
    db,
    close: () => {
      if (schedulerTimer) clearInterval(schedulerTimer);
      try { db.close(); } catch {}
    },
    addNotification,
    triggerBrowserTakeoverAlert,
    dispatchWebPush,
    issuePushActionToken,
    verifyAndConsumePushActionToken,
    createReminder,
    upsertRoutineRecord,
    triggerRoutineById,
    createRoutineRunEntry,
    settleRoutineRunEntry,
    listRoutineRuns,
    getRoutineRunEntry,
    kgStore,
    listOutboxItems,
    addOutboxItem,
    markOutboxItemRead,
    dismissOutboxItem,
    clearOutbox,
    listFollowups,
    addFollowup,
    cancelFollowup,
    triggerFollowupById,
    getLocalNodeStatus,
    pairLocalNode,
    renewLocalNodeLease,
    revokeLocalNode,
    recordLocalNodeHeartbeat,
    getFullState,
    getQuotaSummary,
    recordQuotaUsage,
    consumeWsTicket,
    verifyUpgradeSessionCookie,
    upsertBrowserSession,
    getBrowserSession,
    listBrowserSessions,
    deleteBrowserSession,
    pruneExpiredBrowserSessions,
    emitBroadcast,
    listStandingRules,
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
    getWorkspaceVaultStatusesSync,
    getWorkspaceVaultStatusesAsync,
    resolveVaultedTokensAsync,
    upsertWorkspaceVaultTokensAsync,
    markVaultedSlotExpiredAsync,
    deleteVaultedSlotTokenAsync,
    loadCredentialVaultAsync,
    listCredentialEntriesSync,
    listCredentialEntriesAsync,
    upsertCredentialEntryAsync,
    deleteCredentialEntryAsync,
    getCredentialEntryForServerAsync,
    getPasskeyCount,
    verifyCredentialApprovalPasskey,
    verifyActionApprovalPasskey,
    refreshScheduleDigestFromVaultAsync,
    ingestCanonicalEventAsync,
    runEventIngestionPassAsync,
    evaluateServerProactiveCuesAsync,
    buildServerStudyStateAsync,
    runSchedulerCadencePassAsync,
    getShareRecord,
    studyChats,
    searchStudyChatsWithPipeline,
    embedPendingStudyChatChunks,
    getScheduleDigest: () => {
      const row = db.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      try { return row ? JSON.parse(row.content) : null; } catch { return null; }
    },
  };
}
