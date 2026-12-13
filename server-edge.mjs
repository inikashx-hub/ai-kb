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
  normalizeOutboxItem,
  filterActiveOutboxItems,
  buildOutboxDigestSummary,
  DEFAULT_FOLLOWUP_DELAY_MIN,
  MAX_FOLLOWUP_DELAY_MIN,
  normalizeFollowupItem,
  isFollowupDue,
  LOCAL_NODE_DEFAULT_LEASE_MS,
  LOCAL_NODE_ALLOWED_PLATFORMS,
  LOCAL_NODE_COMMAND_ALLOWLIST,
  createLocalNodeLease,
  evaluateLocalNodeLease,
  validateLocalNodeCommand,
  buildVapidAuthHeader,
  computeNextRoutineRunMs,
  constantTimeEqual,
  createSignedSessionToken,
  encryptWebPushPayload,
  formatSessionCookieHeader,
  generateVapidKeyPair,
  hashPasscode,
  normalizeAllowedConnectors,
  normalizeRoutineRecord,
  parseCookieHeader,
  randomTokenBase64Url,
  recordQuotaEventToLog,
  shouldDeliverRoutineResult,
  summarizeQuotaUsage,
  verifyCookieRequestOrigin,
  verifyPasscodeHash,
  verifyPasskeyAssertionResponse,
  verifyPasskeyRegistrationResponse,
  verifySignedSessionToken,
} from './web/lib/duet-core.mjs';
import { makeThreadUid, normalizeMemoryEntries } from './web/lib/project-core.mjs';
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  createDecisionHash,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
} from './web/lib/proactivity-core.mjs';

import {
  HARD_BLOCK_CATEGORIES,
  appendStandingRuleAuditEntry,
  evaluateStandingRules,
  normalizeStandingRule,
  normalizeStandingRuleAuditLog,
  summarizeStandingRulesMetrics,
  validateStandingRuleCandidate,
} from './web/lib/standing-rules-core.mjs';

import { isValidAgentRunId } from './server-runs.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import {
  DEFAULT_DOMAIN_PACK_ID,
  getBuiltInDomainPack,
  isBuiltInDomainPackId,
  mergeDomainPacksRegistry,
  parseDomainPackImport,
  validateDomainPackCandidate,
} from './web/lib/domain-packs-core.mjs';
import {
  decryptSecretPayloadAsync,
  encryptSecretPayloadAsync,
} from './web/lib/security-core.mjs';
import {
  buildScheduleDigest,
  executeMorningBriefSync,
} from './web/lib/workspace-core.mjs';
import {
  createEmptyWorkspaceVault,
  isWorkspaceAuthFailure,
  markVaultSlotExpired,
  markVaultSlotExpiringNotified,
  normalizeWorkspaceVaultStore,
  removeVaultSlotRecord,
  resolveActiveVaultTokensForPack,
  sanitizeVaultPackId,
  summarizeVaultSlotStatuses,
  upsertVaultSlotRecords,
} from './web/lib/workspace-vault-core.mjs';

const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);

export function createLocalEdgeRouter({
  rootDir = process.cwd(),
  dbPath = '',
  serverJobStore = null,
  serverRunStore = null,
  serverSandbox = null,
  mcpRegistry = null,
  dispatchBackgroundTurn = null,
  getWeakRadar = null,
  hasGeminiKeys = () => false,
  fetchImpl = globalThis.fetch,
  startScheduler = true,
  schedulerIntervalMs = 20_000,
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
    CREATE TABLE IF NOT EXISTS domain_packs (
      id TEXT PRIMARY KEY,
      is_builtin_override INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const getMeta = (key, fallback = '') => {
    const row = db.prepare('SELECT value FROM workspace_meta WHERE key = ?').get(key);
    return row ? String(row.value) : fallback;
  };

  const setMeta = (key, value, nowIso = new Date().toISOString()) => {
    db.prepare(
      'INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at'
    ).run(key, String(value ?? ''), nowIso);
  };

  const getRevision = () => Number(getMeta('revision', '0')) || 0;
  const bumpRevision = (nowIso = new Date().toISOString()) => {
    const next = getRevision() + 1;
    setMeta('revision', String(next), nowIso);
    setMeta('updatedAt', nowIso, nowIso);
    return next;
  };

  const resolvedQuotaPolicy = {
    ...DEFAULT_QUOTA_POLICY,
    ...(quotaPolicy && typeof quotaPolicy === 'object' ? quotaPolicy : {}),
  };

  const getQuotaLog = () => {
    try {
      const parsed = JSON.parse(getMeta('quotaLogJson', '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const getQuotaSummary = (nowMs = Date.now()) => summarizeQuotaUsage(getQuotaLog(), resolvedQuotaPolicy, nowMs);

  const recordQuotaUsage = (evt = {}, nowMs = Date.now()) => {
    const nextLog = recordQuotaEventToLog(getQuotaLog(), evt, nowMs);
    setMeta('quotaLogJson', JSON.stringify(nextLog), new Date(nowMs).toISOString());
    return summarizeQuotaUsage(nextLog, resolvedQuotaPolicy, nowMs);
  };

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

  const listStandingRules = () => {
    try {
      const parsed = JSON.parse(getMeta('standingRulesJson', '[]'));
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map(r => normalizeStandingRule(r))
        .filter(r => validateStandingRuleCandidate(r).ok)
        .slice(0, 80);
    } catch {
      return [];
    }
  };

  const saveStandingRules = (rules = [], nowIso = new Date().toISOString()) => {
    const clean = (Array.isArray(rules) ? rules : [])
      .map(r => normalizeStandingRule(r))
      .filter(r => validateStandingRuleCandidate(r).ok)
      .slice(0, 80);
    setMeta('standingRulesJson', JSON.stringify(clean), nowIso);
    return clean;
  };

  const getStandingRuleAuditLog = () => {
    try {
      const parsed = JSON.parse(getMeta('standingRuleAuditJson', '[]'));
      return normalizeStandingRuleAuditLog(parsed);
    } catch {
      return [];
    }
  };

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

  const getDomainPacksState = () => {
    const rows = db.prepare('SELECT id, is_builtin_override, data_json, updated_at FROM domain_packs ORDER BY updated_at ASC').all();
    const stored = [];
    let sbiOverridden = false;
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.data_json);
        if (parsed && typeof parsed === 'object') {
          if (r.id === DEFAULT_DOMAIN_PACK_ID) sbiOverridden = true;
          stored.push({ ...parsed, id: r.id, updatedAt: r.updated_at });
        }
      } catch {}
    }
    const activePackId = getMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID) || DEFAULT_DOMAIN_PACK_ID;
    const merged = mergeDomainPacksRegistry(stored, activePackId);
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
  };

  const getActiveDomainPack = (requestedId = '') => {
    const state = getDomainPacksState();
    const target = String(requestedId || '').trim().toLowerCase();
    if (target) {
      return state.packs.find(p => p.id === target) || state.activePack;
    }
    return state.activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  };

  const setActiveDomainPackId = (packId = '') => {
    const state = getDomainPacksState();
    const target = String(packId || '').trim().toLowerCase();
    const found = state.packs.find(p => p.id === target);
    if (!found) {
      return { ok: false, status: 404, error: `Domain Pack "${packId}" not found.` };
    }
    const nowIso = new Date().toISOString();
    setMeta('activeDomainPackId', found.id, nowIso);
    bumpRevision(nowIso);
    const nextState = getDomainPacksState();
    emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
    return { ok: true, ...nextState };
  };

  const upsertDomainPack = (rawPack = {}, targetId = '') => {
    const src = rawPack && typeof rawPack === 'object' ? { ...rawPack } : {};
    if (targetId && !src.id) src.id = targetId;
    const checked = validateDomainPackCandidate(src);
    if (!checked.ok) {
      return { ok: false, status: 400, errors: checked.errors, error: checked.errors.join(' ') };
    }
    const pack = checked.pack;
    const nowIso = new Date().toISOString();
    const isBuiltIn = isBuiltInDomainPackId(pack.id);
    const toStore = {
      ...pack,
      isBuiltIn,
      hasOverride: isBuiltIn,
      updatedAt: nowIso,
    };
    db.prepare(
      'INSERT INTO domain_packs (id, is_builtin_override, data_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET is_builtin_override=excluded.is_builtin_override, data_json=excluded.data_json, updated_at=excluded.updated_at'
    ).run(pack.id, isBuiltIn ? 1 : 0, JSON.stringify(toStore), nowIso);
    if (src.activate === true) {
      setMeta('activeDomainPackId', pack.id, nowIso);
    }
    bumpRevision(nowIso);
    const nextState = getDomainPacksState();
    emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
    return {
      ok: true,
      pack: nextState.packs.find(p => p.id === pack.id) || toStore,
      ...nextState,
    };
  };

  const deleteOrResetDomainPack = (packId = '') => {
    const cleanId = String(packId || '').trim().toLowerCase();
    if (!cleanId) {
      return { ok: false, status: 400, error: 'Pack ID is required.' };
    }
    const isBuiltIn = isBuiltInDomainPackId(cleanId);
    const info = db.prepare('DELETE FROM domain_packs WHERE id = ?').run(cleanId);
    if (!isBuiltIn && info.changes === 0) {
      return { ok: false, status: 404, error: `Domain Pack "${cleanId}" not found.` };
    }
    const nowIso = new Date().toISOString();
    if (!isBuiltIn && getMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID) === cleanId) {
      setMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID, nowIso);
    }
    bumpRevision(nowIso);
    const nextState = getDomainPacksState();
    emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
    return {
      ok: true,
      action: isBuiltIn ? 'reset_builtin' : 'deleted_custom',
      ...nextState,
    };
  };

  const importDomainPack = (rawText = '', { activate = false } = {}) => {
    const parsed = parseDomainPackImport(rawText);
    if (!parsed.ok) {
      return { ok: false, status: 400, errors: parsed.errors, error: parsed.errors.join(' ') };
    }
    return upsertDomainPack({ ...parsed.pack, activate });
  };

  const getStandingRulesSnapshot = (nowMs = Date.now()) => {
    const rules = listStandingRules();
    const auditLog = getStandingRuleAuditLog();
    return {
      rules,
      auditLog,
      metrics: summarizeStandingRulesMetrics(rules, auditLog, nowMs),
      hardBlockCategories: HARD_BLOCK_CATEGORIES,
    };
  };

  const upsertStandingRule = (input = {}, meta = {}) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const checked = validateStandingRuleCandidate(input, meta);
    if (!checked.ok) {
      return {
        ok: false,
        hardBlocked: Boolean(checked.hardBlocked),
        category: checked.category || '',
        error: checked.error || 'Invalid Standing Rule.',
      };
    }
    const existing = listStandingRules();
    const idx = existing.findIndex(r => r.id === checked.rule.id);
    let next;
    if (idx >= 0) {
      next = [...existing];
      next[idx] = {
        ...existing[idx],
        ...checked.rule,
        hitCount: existing[idx].hitCount || 0,
        lastMatchedAt: existing[idx].lastMatchedAt || '',
        createdAt: existing[idx].createdAt || checked.rule.createdAt,
        updatedAt: nowIso,
      };
    } else {
      next = [checked.rule, ...existing].slice(0, 80);
    }
    const saved = saveStandingRules(next, nowIso);
    const rule = saved.find(r => r.id === checked.rule.id) || checked.rule;
    bumpRevision(nowIso);
    emitBroadcast({ type: 'standing_rules_updated' });
    return {
      ok: true,
      rule,
      ...getStandingRulesSnapshot(nowMs),
    };
  };

  const toggleStandingRule = (ruleId = '', patch = {}) => {
    const cleanId = String(ruleId || '').trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const existing = listStandingRules();
    const idx = existing.findIndex(r => r.id === cleanId);
    if (idx < 0) return { ok: false, status: 404, error: 'Standing rule not found.' };
    const cur = existing[idx];
    const updatedCandidate = {
      ...cur,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(typeof patch.label === 'string' && patch.label.trim() ? { label: patch.label.trim().slice(0, 140) } : {}),
      ...(typeof patch.ttlMode === 'string' ? { ttlMode: patch.ttlMode } : {}),
      updatedAt: nowIso,
    };
    const checked = validateStandingRuleCandidate(updatedCandidate);
    if (!checked.ok) {
      return { ok: false, status: checked.hardBlocked ? 403 : 400, error: checked.error };
    }
    const next = [...existing];
    next[idx] = {
      ...cur,
      ...checked.rule,
      hitCount: cur.hitCount || 0,
      lastMatchedAt: cur.lastMatchedAt || '',
      createdAt: cur.createdAt,
      updatedAt: nowIso,
    };
    saveStandingRules(next, nowIso);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'standing_rules_updated' });
    return {
      ok: true,
      rule: next[idx],
      ...getStandingRulesSnapshot(nowMs),
    };
  };

  const deleteStandingRule = (ruleId = '') => {
    const cleanId = String(ruleId || '').trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const existing = listStandingRules();
    const next = existing.filter(r => r.id !== cleanId);
    if (next.length === existing.length) {
      return { ok: false, status: 404, error: 'Standing rule not found.' };
    }
    saveStandingRules(next, nowIso);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'standing_rules_updated' });
    return {
      ok: true,
      deleted: true,
      ...getStandingRulesSnapshot(nowMs),
    };
  };

  const recordStandingRuleDecision = (entry = {}, nowMs = Date.now()) => {
    const nowIso = new Date(nowMs).toISOString();
    if (entry.decision === 'auto_approved' && entry.ruleId) {
      const rules = listStandingRules();
      const idx = rules.findIndex(r => r.id === entry.ruleId);
      if (idx >= 0) {
        const nextRules = [...rules];
        nextRules[idx] = {
          ...rules[idx],
          hitCount: (Number(rules[idx].hitCount) || 0) + 1,
          lastMatchedAt: nowIso,
          updatedAt: nowIso,
        };
        saveStandingRules(nextRules, nowIso);
      }
    }
    const nextAudit = appendStandingRuleAuditEntry(getStandingRuleAuditLog(), entry, nowMs);
    setMeta('standingRuleAuditJson', JSON.stringify(nextAudit), nowIso);
    emitBroadcast({ type: 'standing_rules_updated' });
    return nextAudit;
  };

  const evaluateStandingRuleForTool = ({
    toolName = '',
    args = {},
    connectorId = '',
    workspaceSlot = '',
    taintedReasons = [],
    meta = {},
    nowMs = Date.now(),
  } = {}) => {
    return evaluateStandingRules({
      toolName,
      args,
      connectorId,
      workspaceSlot,
      taintedReasons,
      rules: listStandingRules(),
      meta,
      nowMs,
    });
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

  const getOrCreateVapidKeys = async () => {
    const pubEnv = String(process.env.VAPID_PUBLIC_KEY || '').trim();
    const privEnv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
    const subject = String(process.env.VAPID_SUBJECT || 'mailto:study@localhost').trim();
    if (pubEnv && privEnv) return { publicKey: pubEnv, privateKey: privEnv, subject };
    let pub = getMeta('vapidPublicKey', '');
    let priv = getMeta('vapidPrivateKey', '');
    if (!pub || !priv) {
      const kp = await generateVapidKeyPair();
      pub = kp.publicKey;
      priv = kp.privateKey;
      setMeta('vapidPublicKey', pub);
      setMeta('vapidPrivateKey', priv);
    }
    return { publicKey: pub, privateKey: priv, subject };
  };

  const dispatchWebPush = async payloadObj => {
    const subs = db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions LIMIT 25').all();
    if (!subs.length) return { sent: 0, removed: 0 };
    const vapid = await getOrCreateVapidKeys();
    let sent = 0;
    let removed = 0;
    for (const sub of subs) {
      try {
        const authHdr = await buildVapidAuthHeader({
          endpoint: sub.endpoint,
          subject: vapid.subject,
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        });
        const bodyBytes = await encryptWebPushPayload(sub, payloadObj);
        const resp = await fetchImpl(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: authHdr,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '3600',
          },
          body: bodyBytes,
        });
        if (resp.status === 404 || resp.status === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(sub.endpoint);
          removed += 1;
        } else if (resp.ok) {
          sent += 1;
        }
      } catch {}
    }
    return { sent, removed };
  };

  const addNotification = ({ kind = 'info', threadId = '', title = '', body = '', url = '', extraPush = null }) => {
    const id = makeThreadUid('notif');
    const createdAt = new Date().toISOString();
    db.prepare(
      'INSERT INTO notifications (id, kind, thread_id, title, body, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)'
    ).run(id, String(kind).slice(0, 40), String(threadId).slice(0, 80), String(title).slice(0, 140), String(body).slice(0, 400), createdAt);
    db.prepare(
      'DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 50)'
    ).run();
    const notif = { id, kind, threadId, title, body, createdAt, read: false };
    emitBroadcast({ type: 'notification', notification: notif });
    if (['worker_ready', 'worker_waiting', 'cron_brief', 'routine', 'reminder', 'browser_takeover', 'workspace_auth_expired', 'workspace_token_expiring'].includes(kind)) {
      const targetUrl =
        url ||
        (kind === 'worker_waiting'
          ? '/?mode=tasks'
          : (kind === 'workspace_auth_expired' || kind === 'workspace_token_expiring')
            ? '/?mode=tutor&openWorkspaceAuth=1'
            : threadId
              ? `/?thread=${encodeURIComponent(threadId)}`
              : '/?mode=tasks');
      void dispatchWebPush({
        title: notif.title,
        body: notif.body,
        kind: notif.kind,
        threadId: notif.threadId,
        url: targetUrl,
        ...(extraPush && typeof extraPush === 'object' ? extraPush : {}),
      }).catch(() => {});
    }
    return notif;
  };

  const triggerBrowserTakeoverAlert = async ({
    sessionId = '',
    runId = '',
    jobId = '',
    threadId = '',
    title = 'Take Control Required',
    reason = 'login_or_2fa_required',
    summary = 'An unattended browser run paused at a login or 2FA challenge.',
    url = '',
  } = {}) => {
    const cleanSession = String(sessionId || '').trim().slice(0, 80);
    const cleanRun = String(runId || '').trim().slice(0, 80);
    const deepLink = `/?takeoverSession=${encodeURIComponent(cleanSession)}&runId=${encodeURIComponent(cleanRun)}`;
    const safeSummary = String(summary || '').replace(/password\s*[:=]\s*\S+/gi, 'password=[REDACTED]').slice(0, 260);
    const outboxItem = addOutboxItem({
      kind: 'browser_takeover',
      title: String(title || 'Take Control Required').slice(0, 140),
      summary: safeSummary,
      threadId: String(threadId || '').slice(0, 80),
      jobId: String(jobId || '').slice(0, 80),
      sessionId: cleanSession,
      runId: cleanRun,
      url: String(url || '').slice(0, 320),
      contentPreview: `Takeover session parked (${reason}). Open ${deepLink} to sign in with Privacy Mode active.`,
      artifacts: [
        {
          id: cleanSession || cleanRun,
          title: 'Privacy Mode Takeover Session',
          type: 'browser_takeover',
          kind: 'browser_takeover',
          sessionId: cleanSession,
          runId: cleanRun,
          url: String(url || '').slice(0, 500),
          reason: String(reason || 'login_or_2fa_required').slice(0, 80),
          deepLink,
        },
      ],
      status: 'unread',
      priority: 'urgent',
    });
    const notif = addNotification({
      kind: 'browser_takeover',
      threadId: String(threadId || '').slice(0, 80),
      title: String(title || 'Take Control Required').slice(0, 140),
      body: safeSummary,
      url: deepLink,
      extraPush: {
        sessionId: cleanSession,
        runId: cleanRun,
        deepLink,
      },
    });
    emitBroadcast({
      type: 'browser_takeover_paused',
      sessionId: cleanSession,
      runId: cleanRun,
      jobId: String(jobId || ''),
      threadId: String(threadId || ''),
      reason,
      url: deepLink,
      outboxItem,
    });
    return { ok: true, deepLink, outboxItem, notification: notif };
  };

  // -------------------------------------------------------------------------
  // Encrypted Google Workspace OAuth Token Vault (AES-256-GCM at rest)
  // -------------------------------------------------------------------------
  const WORKSPACE_TOKEN_VAULT_META_KEY = 'workspaceTokenVaultEnc';
  const AUTO_DIGEST_STALE_MS = 15 * 60_000;
  let cachedWorkspaceVault = createEmptyWorkspaceVault();
  let workspaceVaultLoaded = false;
  let workspaceVaultLoadPromise = null;
  let lastAutoDigestAttemptMs = 0;
  let autoDigestRefreshPromise = null;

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

  const loadWorkspaceVaultAsync = async (force = false) => {
    if (workspaceVaultLoaded && !force) return cachedWorkspaceVault;
    if (workspaceVaultLoadPromise && !force) return workspaceVaultLoadPromise;
    workspaceVaultLoadPromise = (async () => {
      const sealed = getMeta(WORKSPACE_TOKEN_VAULT_META_KEY, '');
      if (sealed && sealed.startsWith('enc:v1:')) {
        try {
          const dec = await decryptSecretPayloadAsync(sealed, getWorkspaceVaultSealKey());
          cachedWorkspaceVault = normalizeWorkspaceVaultStore(dec);
        } catch {
          cachedWorkspaceVault = createEmptyWorkspaceVault();
        }
      } else {
        cachedWorkspaceVault = createEmptyWorkspaceVault();
      }
      workspaceVaultLoaded = true;
      return cachedWorkspaceVault;
    })().finally(() => {
      workspaceVaultLoadPromise = null;
    });
    return workspaceVaultLoadPromise;
  };

  const saveWorkspaceVaultAsync = async (nextVault, nowIso = new Date().toISOString()) => {
    const normalized = normalizeWorkspaceVaultStore(nextVault);
    cachedWorkspaceVault = normalized;
    workspaceVaultLoaded = true;
    const sealed = await encryptSecretPayloadAsync(normalized, getWorkspaceVaultSealKey());
    setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed, nowIso);
    return normalized;
  };

  const getWorkspaceVaultStatusesSync = ({ packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
    const pack = getActiveDomainPack(packId);
    return summarizeVaultSlotStatuses(cachedWorkspaceVault, {
      packId: pack.id,
      slotDefs: slotDefs || pack.workspaceSlots,
      nowMs,
    });
  };

  const getWorkspaceVaultStatusesAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
    await loadWorkspaceVaultAsync();
    return getWorkspaceVaultStatusesSync({ packId, slotDefs, nowMs });
  };

  const emitWorkspaceVaultBroadcast = (packId = '') => {
    const pack = getActiveDomainPack(packId);
    const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    emitBroadcast({
      type: 'workspace_vault_updated',
      packId: pack.id,
      statuses,
    });
    return statuses;
  };

  const upsertWorkspaceVaultTokensAsync = async (entries = [], { packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
    const vault = await loadWorkspaceVaultAsync();
    const pack = getActiveDomainPack(packId);
    const up = upsertVaultSlotRecords(vault, entries, {
      packId: pack.id,
      slotDefs: slotDefs || pack.workspaceSlots,
      nowMs,
    });
    if (up.updatedSlots.length > 0) {
      const nowIso = new Date(nowMs).toISOString();
      await saveWorkspaceVaultAsync(up.vault, nowIso);
      bumpRevision(nowIso);
      const statuses = emitWorkspaceVaultBroadcast(pack.id);
      return { ok: true, updatedSlots: up.updatedSlots, packId: pack.id, statuses };
    }
    return {
      ok: false,
      updatedSlots: [],
      packId: pack.id,
      statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
    };
  };

  const markVaultedSlotExpiredAsync = async ({
    packId = '',
    slot = '',
    reason = 'Google Workspace access token expired',
    nowMs = Date.now(),
  } = {}) => {
    const vault = await loadWorkspaceVaultAsync();
    const pack = getActiveDomainPack(packId);
    const res = markVaultSlotExpired(vault, {
      packId: pack.id,
      slot,
      reason,
      nowMs,
    });
    if (res.changed) {
      const nowIso = new Date(nowMs).toISOString();
      await saveWorkspaceVaultAsync(res.vault, nowIso);
      bumpRevision(nowIso);
      emitWorkspaceVaultBroadcast(pack.id);
    }
    if (res.shouldNotify) {
      const slotCfg = (pack.workspaceSlots || []).find(s => s.id === String(slot || '').trim().toLowerCase());
      const slotLabel = slotCfg?.label || slot;
      const acctHint = res.record?.email ? ` (${res.record.email})` : '';
      addNotification({
        kind: 'workspace_auth_expired',
        title: `Reconnect Google Workspace · ${slotLabel}`,
        body: `${slotLabel}${acctHint} access token expired during background sync. Click Sign In → Reconnect to restore live Calendar/Gmail/Tasks access.`,
        url: '/?mode=tutor&openWorkspaceAuth=1',
      });
    }
    return {
      ok: true,
      changed: res.changed,
      notified: res.shouldNotify,
      statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
    };
  };

  const deleteVaultedSlotTokenAsync = async ({ packId = '', slot = '', nowMs = Date.now() } = {}) => {
    const vault = await loadWorkspaceVaultAsync();
    const pack = getActiveDomainPack(packId);
    const rem = removeVaultSlotRecord(vault, { packId: pack.id, slot, nowMs });
    if (rem.removed) {
      const nowIso = new Date(nowMs).toISOString();
      await saveWorkspaceVaultAsync(rem.vault, nowIso);
      bumpRevision(nowIso);
    }
    const statuses = emitWorkspaceVaultBroadcast(pack.id);
    return { ok: true, removed: rem.removed, packId: pack.id, statuses };
  };

  const resolveVaultedTokensAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
    let vault = await loadWorkspaceVaultAsync();
    const pack = getActiveDomainPack(packId);
    const resolved = resolveActiveVaultTokensForPack(vault, {
      packId: pack.id,
      slotDefs: slotDefs || pack.workspaceSlots,
      nowMs,
    });
    let vaultDirty = false;
    for (const exp of resolved.expiredSlots) {
      const m = markVaultSlotExpired(vault, {
        packId: pack.id,
        slot: exp.slot,
        reason: 'Google OAuth 1h token expired',
        nowMs,
      });
      if (m.changed) {
        vault = m.vault;
        vaultDirty = true;
      }
      if (m.shouldNotify) {
        const acctHint = exp.email ? ` (${exp.email})` : '';
        addNotification({
          kind: 'workspace_auth_expired',
          title: `Reconnect Google Workspace · ${exp.label || exp.slot}`,
          body: `${exp.label || exp.slot}${acctHint} OAuth token expired. Reconnect in Google Workspace Accounts to resume unattended sync.`,
          url: '/?mode=tutor&openWorkspaceAuth=1',
        });
      }
    }
    for (const soon of resolved.expiringSoonSlots) {
      const sRes = markVaultSlotExpiringNotified(vault, {
        packId: pack.id,
        slot: soon.slot,
        nowMs,
      });
      if (sRes.changed) {
        vault = sRes.vault;
        vaultDirty = true;
      }
      if (sRes.shouldNotify) {
        const minsLeft = Math.max(1, Math.ceil((Number(soon.ttlRemainingMs) || 0) / 60_000));
        addNotification({
          kind: 'workspace_token_expiring',
          title: `Google Token Expiring Soon · ${soon.label || soon.slot}`,
          body: `${soon.label || soon.slot} expires in ~${minsLeft}m. Reconnect soon to keep background routines uninterrupted.`,
          url: '/?mode=tutor&openWorkspaceAuth=1',
        });
      }
    }
    if (vaultDirty) {
      await saveWorkspaceVaultAsync(vault, new Date(nowMs).toISOString());
      emitWorkspaceVaultBroadcast(pack.id);
    }
    return resolved.tokens;
  };

  const saveScheduleDigestPayload = (raw = {}, nowIso = new Date().toISOString()) => {
    const safeDigest = {
      version: Number(raw.version || 1),
      updatedAt: nowIso,
      slots: raw.slots && typeof raw.slots === 'object'
        ? Object.fromEntries(
            Object.entries(raw.slots).map(([k, v]) => [
              String(k).slice(0, 24),
              { label: String(v?.label || k).slice(0, 40), email: String(v?.email || '').slice(0, 120), connected: Boolean(v?.connected) },
            ])
          )
        : {},
      upcomingEvents: Array.isArray(raw.upcomingEvents) ? raw.upcomingEvents.slice(0, 12) : [],
      dueTasks: Array.isArray(raw.dueTasks) ? raw.dueTasks.slice(0, 12) : [],
      examAlerts: Array.isArray(raw.examAlerts) ? raw.examAlerts.slice(0, 10) : [],
      weakTopics: Array.isArray(raw.weakTopics) ? raw.weakTopics.slice(0, 8) : [],
    };
    const payload = JSON.stringify(safeDigest);
    db.prepare(
      'INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at'
    ).run('workspace/schedule_digest.json', payload, nowIso);
    emitBroadcast({ type: 'schedule_digest_updated', updatedAt: nowIso });
    return safeDigest;
  };

  const refreshScheduleDigestFromVaultAsync = async ({ force = false, packId = '' } = {}) => {
    if (autoDigestRefreshPromise) return autoDigestRefreshPromise;
    autoDigestRefreshPromise = (async () => {
      const nowMs = Date.now();
      if (!force && nowMs - lastAutoDigestAttemptMs < 3 * 60_000) {
        return { ok: true, skipped: 'throttle' };
      }
      const pack = getActiveDomainPack(packId);
      const tokensMap = await resolveVaultedTokensAsync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs });
      if (Object.keys(tokensMap).length === 0) {
        return { ok: true, skipped: 'no_tokens' };
      }
      if (!force) {
        const existingRow = db.prepare('SELECT updated_at FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
        const updatedMs = existingRow?.updated_at ? Date.parse(existingRow.updated_at) : 0;
        if (Number.isFinite(updatedMs) && updatedMs > 0 && nowMs - updatedMs < AUTO_DIGEST_STALE_MS) {
          return { ok: true, skipped: 'fresh' };
        }
      }
      lastAutoDigestAttemptMs = nowMs;
      let weakTopics = [];
      let recentMistakes = [];
      if (typeof getWeakRadar === 'function') {
        try {
          const radar = await getWeakRadar();
          weakTopics = radar?.topTopics || [];
          recentMistakes = radar?.mistakes || [];
        } catch {}
      }
      const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs });
      const connectedSlotProfiles = Object.fromEntries(
        statuses.map(s => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }])
      );
      const brief = await executeMorningBriefSync({
        tokensMap,
        focusSlot: 'all',
        weakTopics,
        recentMistakes,
        connectedSlotProfiles,
        slotDefs: pack.workspaceSlots,
        pack,
        fetchFn: fetchImpl,
      });
      if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0) {
        for (const expSlot of brief.authExpiredSlots) {
          await markVaultedSlotExpiredAsync({
            packId: pack.id,
            slot: expSlot,
            reason: brief?.slotSummaries?.[expSlot]?.error || 'Google Workspace access token expired (401)',
            nowMs,
          });
        }
      }
      const digest = buildScheduleDigest({
        slotStates: brief?.slotSummaries || connectedSlotProfiles,
        morningBrief: brief,
        slotDefs: pack.workspaceSlots,
        pack,
        nowIso: new Date(nowMs).toISOString(),
      });
      const saved = saveScheduleDigestPayload(digest, new Date(nowMs).toISOString());
      return { ok: true, refreshed: true, updatedAt: saved.updatedAt, brief, digest: saved };
    })().finally(() => {
      autoDigestRefreshPromise = null;
    });
    return autoDigestRefreshPromise;
  };

  void loadWorkspaceVaultAsync().catch(() => {});

  const listRoutines = () =>
    db
      .prepare('SELECT * FROM routines ORDER BY updated_at DESC')
      .all()
      .map(r => {
        let allowedConnectors = [];
        try { allowedConnectors = JSON.parse(r.allowed_connectors_json || '[]'); } catch {}
        return {
          id: r.id,
          title: r.title,
          enabled: Boolean(r.enabled),
          scheduleKind: r.schedule_kind,
          scheduleValue: r.schedule_value,
          timezoneOffsetMin: Number(r.timezone_offset_min ?? 330),
          goalPrompt: r.goal_prompt,
          topicScope: r.topic_scope,
          targetRole: r.target_role,
          allowedConnectors,
          notifyMode: r.notify_mode,
          hasWebhookSecret: Boolean(r.webhook_secret),
          lastRunAt: r.last_run_at,
          nextRunMs: Number(r.next_run_ms || 0),
          lastJobId: r.last_job_id,
          lastStatus: r.last_status,
          updatedAt: r.updated_at,
        };
      });

  const upsertRoutineRecord = input => {
    const nowMs = Date.now();
    const norm = normalizeRoutineRecord(input, nowMs);
    if (!norm.webhookSecret) {
      const existing = db.prepare('SELECT webhook_secret FROM routines WHERE id = ?').get(norm.id);
      norm.webhookSecret = existing?.webhook_secret || randomTokenBase64Url(16);
    }
    db.prepare(
      `INSERT INTO routines (id, title, enabled, schedule_kind, schedule_value, timezone_offset_min, goal_prompt, topic_scope, target_role, allowed_connectors_json, notify_mode, webhook_secret, last_run_at, next_run_ms, last_job_id, last_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, enabled=excluded.enabled, schedule_kind=excluded.schedule_kind, schedule_value=excluded.schedule_value, timezone_offset_min=excluded.timezone_offset_min, goal_prompt=excluded.goal_prompt, topic_scope=excluded.topic_scope, target_role=excluded.target_role, allowed_connectors_json=excluded.allowed_connectors_json, notify_mode=excluded.notify_mode, webhook_secret=excluded.webhook_secret, next_run_ms=excluded.next_run_ms, updated_at=excluded.updated_at`
    ).run(
      norm.id,
      norm.title,
      norm.enabled ? 1 : 0,
      norm.scheduleKind,
      norm.scheduleValue,
      norm.timezoneOffsetMin,
      norm.goalPrompt,
      norm.topicScope,
      norm.targetRole,
      JSON.stringify(norm.allowedConnectors),
      norm.notifyMode,
      norm.webhookSecret,
      norm.lastRunAt,
      norm.nextRunMs,
      norm.lastJobId,
      norm.lastStatus,
      norm.updatedAt
    );
    const saved = listRoutines().find(r => r.id === norm.id);
    return { ...saved, webhookSecret: norm.webhookSecret };
  };

  const createReminder = ({ threadId = 'thread-coordinator', message = 'Study check-in', delayMs = 3_600_000, fireAtMs = 0 }) => {
    const id = makeThreadUid('rem');
    const createdAt = new Date().toISOString();
    const targetMs =
      Number.isFinite(Number(fireAtMs)) && Number(fireAtMs) > Date.now()
        ? Number(fireAtMs)
        : Date.now() + Math.max(5_000, Math.min(30 * 86_400_000, Number(delayMs) || 3_600_000));
    db.prepare(
      "INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
    ).run(id, String(threadId).slice(0, 80), String(message).trim().slice(0, 240), targetMs, createdAt);
    return { id, threadId, message, fireAtMs: targetMs, status: 'pending', createdAt };
  };

  const listReminders = (limit = 50) => {
    return db
      .prepare('SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders ORDER BY fire_at_ms ASC LIMIT ?')
      .all(limit)
      .map(r => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms) || 0,
        status: r.status,
        createdAt: r.created_at,
      }));
  };

  const listOutboxItems = ({ status = 'active', limit = DEFAULT_OUTBOX_LIMIT } = {}) => {
    let rows;
    if (status === 'unread' || status === 'read' || status === 'dismissed') {
      rows = db.prepare('SELECT * FROM outbox_items WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit);
    } else if (status === 'all') {
      rows = db.prepare('SELECT * FROM outbox_items ORDER BY created_at DESC LIMIT ?').all(limit);
    } else {
      // 'active' means not dismissed
      rows = db.prepare("SELECT * FROM outbox_items WHERE status != 'dismissed' ORDER BY created_at DESC LIMIT ?").all(limit);
    }
    return rows.map(r => {
      let artifacts = [];
      try { artifacts = JSON.parse(r.artifacts_json || '[]'); } catch {}
      return {
        id: r.id,
        kind: r.kind,
        title: r.title,
        summary: r.summary,
        threadId: r.thread_id,
        jobId: r.job_id,
        routineId: r.routine_id,
        contentPreview: r.content_preview,
        artifacts,
        status: r.status,
        priority: r.priority,
        createdAt: r.created_at,
        readAt: r.read_at,
      };
    });
  };

  const addOutboxItem = (rawItem = {}) => {
    const nowIso = new Date().toISOString();
    const norm = normalizeOutboxItem(rawItem, nowIso);
    db.prepare(`
      INSERT INTO outbox_items (id, kind, title, summary, thread_id, job_id, routine_id, content_preview, artifacts_json, status, priority, created_at, read_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary=excluded.summary, content_preview=excluded.content_preview, artifacts_json=excluded.artifacts_json, status=excluded.status, priority=excluded.priority
    `).run(
      norm.id,
      norm.kind,
      norm.title,
      norm.summary,
      norm.threadId,
      norm.jobId,
      norm.routineId,
      norm.contentPreview,
      JSON.stringify(norm.artifacts || []),
      norm.status,
      norm.priority,
      norm.createdAt,
      norm.readAt
    );
    db.prepare('DELETE FROM outbox_items WHERE id NOT IN (SELECT id FROM outbox_items ORDER BY created_at DESC LIMIT 100)').run();
    bumpRevision(nowIso);
    emitBroadcast({ type: 'outbox_updated', item: norm });
    return norm;
  };

  const markOutboxItemRead = (id) => {
    const nowIso = new Date().toISOString();
    db.prepare("UPDATE outbox_items SET status = 'read', read_at = ? WHERE id = ?").run(nowIso, id);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'outbox_updated', id, status: 'read' });
    return { ok: true, id, status: 'read', readAt: nowIso };
  };

  const dismissOutboxItem = (id) => {
    const nowIso = new Date().toISOString();
    db.prepare("UPDATE outbox_items SET status = 'dismissed' WHERE id = ?").run(id);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'outbox_updated', id, status: 'dismissed' });
    return { ok: true, id, status: 'dismissed' };
  };

  const clearOutbox = () => {
    const nowIso = new Date().toISOString();
    db.prepare("UPDATE outbox_items SET status = 'dismissed' WHERE status != 'dismissed'").run();
    bumpRevision(nowIso);
    emitBroadcast({ type: 'outbox_updated', cleared: true });
    return { ok: true, cleared: true };
  };

  const listFollowups = ({ status = 'pending', limit = 50 } = {}) => {
    let rows;
    if (status && status !== 'all') {
      rows = db.prepare('SELECT * FROM followups WHERE status = ? ORDER BY due_at_ms ASC LIMIT ?').all(status, limit);
    } else {
      rows = db.prepare('SELECT * FROM followups ORDER BY due_at_ms ASC LIMIT ?').all(limit);
    }
    return rows.map(r => ({
      id: r.id,
      threadId: r.thread_id,
      targetRole: r.target_role,
      dueAtMs: Number(r.due_at_ms),
      prompt: r.prompt,
      reason: r.reason,
      status: r.status,
      createdAt: r.created_at,
    }));
  };

  const addFollowup = (raw = {}) => {
    const nowMs = Date.now();
    const norm = normalizeFollowupItem(raw, nowMs);
    db.prepare(`
      INSERT INTO followups (id, thread_id, target_role, due_at_ms, prompt, reason, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET due_at_ms=excluded.due_at_ms, prompt=excluded.prompt, reason=excluded.reason, status=excluded.status
    `).run(
      norm.id,
      norm.threadId,
      norm.targetRole,
      norm.dueAtMs,
      norm.prompt,
      norm.reason,
      norm.status,
      norm.createdAt
    );
    bumpRevision(new Date(nowMs).toISOString());
    emitBroadcast({ type: 'followup_updated', followup: norm });
    return norm;
  };

  const cancelFollowup = (id) => {
    db.prepare("UPDATE followups SET status = 'cancelled' WHERE id = ?").run(id);
    bumpRevision();
    emitBroadcast({ type: 'followup_updated', id, status: 'cancelled' });
    return { ok: true, id, status: 'cancelled' };
  };

  const triggerFollowupById = async (followupId) => {
    const fu = db.prepare('SELECT * FROM followups WHERE id = ?').get(followupId);
    if (!fu) return null;
    const nowMs = Date.now();
    db.prepare("UPDATE followups SET status = 'running' WHERE id = ?").run(fu.id);
    emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'running' });

    if (typeof dispatchBackgroundTurn === 'function' && hasGeminiKeys()) {
      const threadId = fu.thread_id || 'thread-coordinator';
      const role = fu.target_role === 'coordinator' ? 'coordinator' : 'worker';
      const activePack = getActiveDomainPack();
      const workspaceTokens = await resolveVaultedTokensAsync({
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
        nowMs,
      }).catch(() => ({}));
      dispatchBackgroundTurn({
        threadId,
        threadRole: role,
        topicScope: `${activePack.name || 'Workspace'} Proactive Follow-Up`,
        goalPrompt: `[Scheduled Follow-Up: ${fu.reason || 'Proactive check-in'}]\n\n${fu.prompt}`,
        domainPackId: activePack.id,
        workspaceTokens,
        isAutonomous: true,
        onSettled: ({ fullText = '', error = '' }) => {
          const settledStatus = error ? 'failed' : 'completed';
          db.prepare("UPDATE followups SET status = ? WHERE id = ?").run(settledStatus, fu.id);
          emitBroadcast({ type: 'followup_updated', id: fu.id, status: settledStatus });
          if (!error && fullText.trim()) {
            addOutboxItem({
              kind: 'followup',
              title: `Follow-Up: ${fu.reason || 'Check-In'}`,
              summary: fullText.slice(0, 240).replace(/\s+/g, ' ') || 'Follow-up deliverable complete.',
              threadId,
              contentPreview: fullText.slice(0, 360),
              status: 'unread',
              priority: 'normal',
            });
            addNotification({
              kind: 'routine',
              threadId,
              title: `Follow-Up Delivered · ${fu.reason || 'Study Check-In'}`,
              body: fullText.slice(0, 140).replace(/\s+/g, ' ') || 'Proactive follow-up delivered to outbox.',
            });
          }
        },
      });
      return { ok: true, followupId: fu.id, status: 'running' };
    }
    db.prepare("UPDATE followups SET status = 'completed' WHERE id = ?").run(fu.id);
    emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'completed' });
    return { ok: true, followupId: fu.id, status: 'completed' };
  };

  const getLocalNodeStatus = (nowMs = Date.now()) => {
    const row = db.prepare('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1').get();
    if (!row) {
      return {
        node: null,
        lease: evaluateLocalNodeLease(null, nowMs),
      };
    }
    let capabilities = [];
    try { capabilities = JSON.parse(row.capabilities_json || '[]'); } catch {}
    const node = {
      nodeId: row.node_id,
      nodeName: row.node_name,
      platform: row.platform,
      status: row.status,
      capabilities,
      leaseExpiresAtMs: Number(row.lease_expires_at_ms),
      pairedAt: row.paired_at,
      lastHeartbeatAt: row.last_heartbeat_at,
    };
    const lease = evaluateLocalNodeLease(node, nowMs);
    if (!lease.valid && node.status === 'active' && lease.status === 'lease_expired') {
      db.prepare("UPDATE local_nodes SET status = 'lease_expired' WHERE node_id = ?").run(node.nodeId);
      node.status = 'lease_expired';
    }
    return { node, lease };
  };

  const pairLocalNode = (data = {}, nowMs = Date.now()) => {
    const leaseData = createLocalNodeLease({ ...data, nowMs });
    db.prepare(`
      INSERT INTO local_nodes (node_id, node_name, platform, status, capabilities_json, lease_expires_at_ms, paired_at, last_heartbeat_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(node_id) DO UPDATE SET
        node_name=excluded.node_name,
        platform=excluded.platform,
        status='active',
        capabilities_json=excluded.capabilities_json,
        lease_expires_at_ms=excluded.lease_expires_at_ms,
        last_heartbeat_at=excluded.last_heartbeat_at
    `).run(
      leaseData.nodeId,
      leaseData.nodeName,
      leaseData.platform,
      'active',
      JSON.stringify(leaseData.capabilities),
      leaseData.leaseExpiresAtMs,
      leaseData.pairedAt,
      leaseData.lastHeartbeatAt
    );
    bumpRevision(new Date(nowMs).toISOString());
    emitBroadcast({ type: 'node_updated' });
    return { ok: true, node: leaseData, lease: evaluateLocalNodeLease(leaseData, nowMs) };
  };

  const renewLocalNodeLease = (nodeId = '', leaseMs = LOCAL_NODE_DEFAULT_LEASE_MS, nowMs = Date.now()) => {
    const row = nodeId
      ? db.prepare('SELECT * FROM local_nodes WHERE node_id = ?').get(nodeId)
      : db.prepare('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1').get();
    if (!row) {
      return { ok: false, error: 'No companion node found to renew.' };
    }
    if (row.status === 'revoked') {
      return { ok: false, error: 'Cannot renew a revoked companion node lease. Re-pairing required.' };
    }
    const newExpiresAtMs = nowMs + Math.max(60_000, Number(leaseMs) || LOCAL_NODE_DEFAULT_LEASE_MS);
    const nowIso = new Date(nowMs).toISOString();
    db.prepare(
      "UPDATE local_nodes SET lease_expires_at_ms = ?, status = 'active', last_heartbeat_at = ? WHERE node_id = ?"
    ).run(newExpiresAtMs, nowIso, row.node_id);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'node_updated' });
    return { ok: true, ...getLocalNodeStatus(nowMs) };
  };

  const revokeLocalNode = (nodeId = '', nowMs = Date.now()) => {
    const row = nodeId
      ? db.prepare('SELECT * FROM local_nodes WHERE node_id = ?').get(nodeId)
      : db.prepare('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1').get();
    if (!row) {
      return { ok: false, error: 'No companion node found to revoke.' };
    }
    const nowIso = new Date(nowMs).toISOString();
    db.prepare(
      "UPDATE local_nodes SET status = 'revoked', last_heartbeat_at = ? WHERE node_id = ?"
    ).run(nowIso, row.node_id);
    bumpRevision(nowIso);
    emitBroadcast({ type: 'node_updated' });
    return { ok: true, nodeId: row.node_id, status: 'revoked' };
  };

  const recordLocalNodeHeartbeat = (nodeId = '', nowMs = Date.now()) => {
    const row = nodeId
      ? db.prepare('SELECT node_id FROM local_nodes WHERE node_id = ?').get(nodeId)
      : db.prepare('SELECT node_id FROM local_nodes ORDER BY paired_at DESC LIMIT 1').get();
    if (!row) return false;
    const nowIso = new Date(nowMs).toISOString();
    db.prepare('UPDATE local_nodes SET last_heartbeat_at = ? WHERE node_id = ?').run(nowIso, row.node_id);
    return true;
  };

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

    const role = r.target_role === 'coordinator' ? 'coordinator' : 'worker';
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

    let enrichedGoalPrompt = String(r.goal_prompt || '');
    try {
      const dRow = db.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (dRow?.content) {
        const parsedDigest = JSON.parse(dRow.content);
        const evLines = (parsedDigest?.upcomingEvents || []).slice(0, 6).map(e => `- [${e.slot}] ${e.summary} (${e.start || ''})`);
        const taskLines = (parsedDigest?.dueTasks || []).slice(0, 6).map(t => `- [${t.slot}] ${t.title}`);
        const alertLines = (parsedDigest?.examAlerts || []).slice(0, 5).map(a => `- [${a.slot}] ${a.subject}`);
        if (evLines.length || taskLines.length || alertLines.length) {
          enrichedGoalPrompt += `\n\n### Synced Google Workspace Schedule Digest (${parsedDigest.updatedAt || 'recent'})\n` +
            (evLines.length ? `Calendar:\n${evLines.join('\n')}\n` : '') +
            (taskLines.length ? `Due Tasks:\n${taskLines.join('\n')}\n` : '') +
            (alertLines.length ? `Exam Alerts:\n${alertLines.join('\n')}\n` : '');
        }
      }
    } catch {}

    if (typeof dispatchBackgroundTurn === 'function' && hasGeminiKeys()) {
      const dispatched = dispatchBackgroundTurn({
        threadId,
        threadRole: role,
        topicScope: r.topic_scope || '',
        goalPrompt: enrichedGoalPrompt,
        routineId: r.id,
        notifyMode: r.notify_mode || 'always',
        allowedConnectors,
        domainPackId: activePack.id,
        workspaceTokens: vaultedWorkspaceTokens,
        isAutonomous: true,
        onSettled: ({ fullText, toolCalls = [], error = '' }) => {
          const settledAt = new Date().toISOString();
          const settledMs = Date.now();
          db.prepare('UPDATE routines SET last_status = ?, updated_at = ? WHERE id = ?').run(
            error ? 'error' : 'done',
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

            if (deliver && fullText) {
              addOutboxItem({
                kind: 'routine',
                title: `Routine: ${r.title}`,
                summary: fullText.slice(0, 240).replace(/\s+/g, ' ') || 'Autonomous study run finished.',
                threadId,
                routineId: r.id,
                contentPreview: fullText.slice(0, 360),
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
              createdAt: settledAt,
              createdAtMs: settledMs,
            }, settledAt);
            emitBroadcast({ type: 'proactive_updated' });
          } else if (error) {
            addNotification({
              kind: 'worker_error',
              threadId,
              title: `Routine Failed · ${r.title}`,
              body: error.slice(0, 140),
            });
          }
        },
      });
      const jobId = dispatched?.jobId || makeThreadUid('job');
      db.prepare(
        'UPDATE routines SET last_run_at = ?, next_run_ms = ?, last_job_id = ?, last_status = ?, updated_at = ? WHERE id = ?'
      ).run(nowIso, nextRunMs, jobId, 'running', nowIso, r.id);

      const threadObj = {
        id: threadId,
        title: `Routine · ${r.title}`,
        role,
        status: 'running',
        pinned: true,
        parentId: 'thread-coordinator',
        topicScope: r.topic_scope || '',
        bgJobId: jobId,
        bgJobStatus: 'running',
        unread: true,
        updatedAt: nowIso.slice(0, 10),
        activeRootId: userMsgId,
        nodes: [
          { id: userMsgId, parentId: null, role: 'user', text: r.goal_prompt, activeChildId: modelMsgId },
          { id: modelMsgId, parentId: userMsgId, role: 'model', text: '', isStreaming: true, bgJobId: jobId, activeChildId: '' },
        ],
        sideMessages: [],
      };
      db.prepare(
        'INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, 1, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at, data_json=excluded.data_json'
      ).run(threadId, role, 'running', nowIso, JSON.stringify(threadObj));
      bumpRevision(nowIso);
      return { jobId, threadId, routineId: r.id, nextRunMs, triggerSource, allowedConnectors };
    }

    return { missingKey: true, routineId: r.id };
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
    let memoryEntries = [];
    try { pinnedIds = JSON.parse(getMeta('pinnedIds', '[]')); } catch {}
    try { const rr = getMeta('roleRouting', ''); roleRouting = rr ? JSON.parse(rr) : null; } catch {}
    try { customNotes = JSON.parse(getMeta('customNotes', '[]')); } catch {}
    try { memoryEntries = normalizeMemoryEntries(JSON.parse(getMeta('memoryEntriesJson', '[]')), 80); } catch {}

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
      },
      standingRules: getStandingRulesSnapshot(),
      domainPacks: getDomainPacksState(),
      workspaceVault: getWorkspaceVaultStatusesSync(),
      vaultConnected: false,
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
        const role = th.role === 'coordinator' ? 'coordinator' : 'worker';
        const status = String(th.status || 'idle').slice(0, 24);
        const pinned = th.pinned ? 1 : 0;
        const updatedAt = String(th.updatedAt || nowIso).slice(0, 40);
        db.prepare(
          'INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json'
        ).run(id, role, status, pinned, idx, updatedAt, JSON.stringify(th));
      }
      if (body.replaceThreads === true) {
        const keepSet = new Set(keepIds);
        for (const r of db.prepare('SELECT id FROM threads').all()) {
          if (!keepSet.has(r.id)) db.prepare('DELETE FROM threads WHERE id = ?').run(r.id);
        }
      }
    }
    const revision = bumpRevision(nowIso);
    emitBroadcast({
      type: 'workspace_sync',
      revision,
      updatedAt: nowIso,
      clientId: String(body.clientId || ''),
    });
    res.json({ ok: true, revision, updatedAt: nowIso });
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
    const revision = bumpRevision(nowIso);
    emitBroadcast({ type: 'thread_pinned', threadId, pinned: Boolean(nextPinned), revision });
    res.json({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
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
      url: '/?mode=tasks',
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
      return res.json({ ...out, lease: serverSandbox.getLeaseStatus(workspaceId) });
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
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace snapshot failed') });
    }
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
    res.json({
      ok: true,
      calibration: getProactiveCalibration(),
      intentions: getProspectiveIntentions(),
      auditLog: getProactiveAuditLog(),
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

  router.post('/proactive/replay', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const intention = body.intention || getProspectiveIntentions().find(x => x.id === body.intentionId);
    if (!intention) return res.status(404).json({ error: 'Intention not found' });
    const replay = runHistoricalReplayCheck(intention, body.studyState || {});
    res.json({ ok: true, replay });
  });

  router.post('/proactive/evaluate', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const calibration = getProactiveCalibration();
    const intentions = getProspectiveIntentions();
    const recentDecisions = getProactiveAuditLog();
    const evaluation = evaluateProspectiveIntentions({
      intentions,
      studyState: body.studyState || {},
      focusState: String(body.focusState || 'idle'),
      calibration,
      recentDecisions,
      nowMs,
    });

    let auditLog = recentDecisions;
    const lead = evaluation.results[0];
    if (lead && body.recordDecision !== false) {
      const recorded = appendProactiveAudit({
        candidateId: lead.intention.id,
        title: lead.intention.title,
        source: lead.intention.triggerType,
        focusState: calibration.dndEnabled ? 'dnd' : String(body.focusState || 'idle'),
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
      }, nowIso);
      auditLog = recorded.auditLog;
      if (lead.posdp.decision === 'QUEUE_OUTBOX_SILENT') {
        addOutboxItem({
          kind: 'followup',
          title: `Proactive Cue: ${lead.intention.title}`,
          summary: lead.cueMatch.evidenceSummary,
          contentPreview: lead.intention.actionPrompt,
          status: 'unread',
          priority: 'normal',
        });
      }
      emitBroadcast({ type: 'proactive_updated' });
    }
    res.json({ ok: true, evaluation, calibration, auditLog });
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
  const resolvedSchedulerMs = Number.isFinite(Number(schedulerIntervalMs))
    ? Math.max(5000, Math.min(300_000, Math.trunc(Number(schedulerIntervalMs))))
    : 20_000;
  if (startScheduler) {
    schedulerTimer = setInterval(() => {
      try {
        const now = Date.now();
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
        void refreshScheduleDigestFromVaultAsync().catch(() => {});
      } catch {}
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
    createReminder,
    upsertRoutineRecord,
    triggerRoutineById,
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
    refreshScheduleDigestFromVaultAsync,
    getScheduleDigest: () => {
      const row = db.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      try { return row ? JSON.parse(row.content) : null; } catch { return null; }
    },
  };
}
