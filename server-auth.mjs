import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SESSION_TTL_MS,
  createSignedSessionToken,
  hashPasscode,
  randomTokenBase64Url,
  verifyPasscodeHash,
  verifyPasskeyAssertionResponse,
  verifyPasskeyRegistrationResponse,
  verifySignedSessionToken,
} from './web/lib/duet-core.mjs';
import {
  DEFAULT_OWNER_USER_ID,
  DEFAULT_PERSONAL_WORKSPACE_ID,
  deriveWorkspaceSealKeyHex,
  hasMinimumRole,
  sanitizeTenantId,
} from './web/lib/tenancy-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

const GOOGLE_CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedGoogleCerts = { certs: null, expiresAtMs: 0 };

export function loadDefaultFirebaseProjectId(rootDir = process.cwd()) {
  try {
    const p = path.join(rootDir, 'firebase-applet-config.json');
    if (!fs.existsSync(p)) return '';
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return String(parsed?.projectId || '').trim();
  } catch (_err) { logSwallowed('server-auth:L31', _err); return ''; }
}

async function verifyFirebaseIdTokenDefault(idToken, { projectId = '', fetchImpl = globalThis.fetch } = {}) {
  const tok = String(idToken || '').trim();
  const parts = tok.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [hdrB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token header.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Number(payload.exp || 0) <= nowSec - 30) {
    throw new Error('Firebase ID token has expired.');
  }
  if (projectId && payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (projectId && payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub) {
    throw new Error('Firebase token missing subject.');
  }

  let certs = cachedGoogleCerts.certs;
  if (!certs || Date.now() >= cachedGoogleCerts.expiresAtMs || !certs[header.kid]) {
    const res = await fetchImpl(GOOGLE_CERT_URL);
    if (!res.ok) throw new Error(`Unable to fetch Google public certificates (${res.status}).`);
    certs = await res.json();
    const cc = String(res.headers.get('cache-control') || '');
    const m = /max-age=(\d+)/i.exec(cc);
    const maxAgeMs = m ? Number(m[1]) * 1000 : 3600_000;
    cachedGoogleCerts = { certs, expiresAtMs: Date.now() + Math.max(60_000, maxAgeMs) };
  }
  const pem = certs?.[header.kid];
  if (!pem) {
    throw new Error('Firebase token signing key not found.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${hdrB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(pem, sigBuf)) {
    throw new Error('Invalid Firebase token signature.');
  }
  return {
    uid: String(payload.sub || payload.user_id || ''),
    email: String(payload.email || '').trim().toLowerCase(),
    name: String(payload.name || '').trim(),
  };
}

export function createTenantAuthService({
  sqliteDb = null,
  tenantDb = null,
  getSigningSecret = () => '',
  getMasterSealKey = () => '',
  firebaseProjectId = '',
  fetchImpl = globalThis.fetch,
  verifyFirebaseTokenFn = null,
} = {}) {
  const isPg = Boolean(tenantDb && tenantDb.mode === 'postgres');
  const cleanFbProjectId = String(firebaseProjectId || process.env.FIREBASE_PROJECT_ID || '').trim();

  const qAll = async (sqlText, params = []) => {
    if (tenantDb) return tenantDb.query(sqlText, params);
    if (!sqliteDb) return [];
    return sqliteDb.prepare(sqlText).all(...params);
  };

  const qOne = async (sqlText, params = []) => {
    if (tenantDb) return tenantDb.queryOne(sqlText, params);
    if (!sqliteDb) return null;
    return sqliteDb.prepare(sqlText).get(...params) || null;
  };

  const qExec = async (sqlText, params = []) => {
    if (tenantDb) return tenantDb.exec(sqlText, params);
    if (!sqliteDb) return { changes: 0 };
    if (!params || params.length === 0) {
      sqliteDb.exec(sqlText);
      return { changes: 0 };
    }
    const res = sqliteDb.prepare(sqlText).run(...params);
    return { changes: Number(res?.changes || 0) };
  };

  let schemaReady = false;
  const ensureTenantSchema = async () => {
    if (schemaReady) return;
    if (isPg) {
      await tenantDb.ensureSchema();
    } else if (sqliteDb) {
      sqliteDb.exec(`
        CREATE TABLE IF NOT EXISTS users (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL DEFAULT '',
          display_name TEXT NOT NULL DEFAULT '',
          password_hash TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'owner',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_identities (
          identity_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          provider TEXT NOT NULL,
          subject TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          credential_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          UNIQUE (provider, subject)
        );
        CREATE TABLE IF NOT EXISTS workspaces (
          workspace_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'personal',
          owner_user_id TEXT NOT NULL,
          active_domain_pack_id TEXT NOT NULL DEFAULT 'sbi-po',
          seal_secret TEXT NOT NULL DEFAULT '',
          encrypted_byok_key TEXT NOT NULL DEFAULT '',
          quota_policy_json TEXT NOT NULL DEFAULT '{}',
          sync_revision INTEGER NOT NULL DEFAULT 0,
          updated_at_ms INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workspace_members (
          workspace_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'member',
          joined_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, user_id)
        );
        CREATE TABLE IF NOT EXISTS workspace_invites (
          invite_id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'member',
          token_hash TEXT NOT NULL UNIQUE,
          created_by TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          expires_at_ms INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workspace_sessions (
          session_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          active_workspace_id TEXT NOT NULL DEFAULT 'default',
          method TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT '',
          expires_at_ms INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      const tableCols = table => {
        try {
          return new Set(sqliteDb.prepare(`PRAGMA table_info(${table})`).all().map(r => String(r.name || '')));
        } catch {
          return new Set();
        }
      };
      const ensureSqliteCol = (table, col, colDef) => {
        const cols = tableCols(table);
        if (cols.size > 0 && !cols.has(col)) {
          sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colDef}`);
        }
      };
      ensureSqliteCol('users', 'email', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('users', 'display_name', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('users', 'password_hash', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('users', 'role', "TEXT NOT NULL DEFAULT 'owner'");
      ensureSqliteCol('users', 'created_at', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('users', 'updated_at', "TEXT NOT NULL DEFAULT ''");

      ensureSqliteCol('user_identities', 'email', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('user_identities', 'credential_json', "TEXT NOT NULL DEFAULT '{}'");

      ensureSqliteCol('workspaces', 'kind', "TEXT NOT NULL DEFAULT 'personal'");
      ensureSqliteCol('workspaces', 'owner_user_id', "TEXT NOT NULL DEFAULT 'owner'");
      ensureSqliteCol('workspaces', 'active_domain_pack_id', "TEXT NOT NULL DEFAULT 'sbi-po'");
      ensureSqliteCol('workspaces', 'seal_secret', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspaces', 'encrypted_byok_key', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspaces', 'quota_policy_json', "TEXT NOT NULL DEFAULT '{}'");
      ensureSqliteCol('workspaces', 'sync_revision', 'INTEGER NOT NULL DEFAULT 0');
      ensureSqliteCol('workspaces', 'updated_at_ms', 'INTEGER NOT NULL DEFAULT 0');
      ensureSqliteCol('workspaces', 'created_at', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspaces', 'updated_at', "TEXT NOT NULL DEFAULT ''");

      ensureSqliteCol('workspace_members', 'role', "TEXT NOT NULL DEFAULT 'member'");
      ensureSqliteCol('workspace_members', 'joined_at', "TEXT NOT NULL DEFAULT ''");

      ensureSqliteCol('workspace_invites', 'email', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspace_invites', 'role', "TEXT NOT NULL DEFAULT 'member'");
      ensureSqliteCol('workspace_invites', 'created_by', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspace_invites', 'status', "TEXT NOT NULL DEFAULT 'pending'");
      ensureSqliteCol('workspace_invites', 'expires_at_ms', 'INTEGER NOT NULL DEFAULT 0');
      ensureSqliteCol('workspace_invites', 'created_at', "TEXT NOT NULL DEFAULT ''");

      ensureSqliteCol('workspace_sessions', 'active_workspace_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureSqliteCol('workspace_sessions', 'method', "TEXT NOT NULL DEFAULT 'passcode'");
      ensureSqliteCol('workspace_sessions', 'label', "TEXT NOT NULL DEFAULT ''");
      ensureSqliteCol('workspace_sessions', 'expires_at_ms', 'INTEGER NOT NULL DEFAULT 0');
      ensureSqliteCol('workspace_sessions', 'created_at', "TEXT NOT NULL DEFAULT ''");

      try {
        const uiCols = tableCols('user_identities');
        if (uiCols.has('secret_hash')) {
          const legacyPasscodes = sqliteDb
            .prepare("SELECT user_id, secret_hash FROM user_identities WHERE provider = 'passcode' AND COALESCE(secret_hash, '') <> ''")
            .all();
          for (const lp of legacyPasscodes) {
            sqliteDb
              .prepare("UPDATE users SET password_hash = ? WHERE user_id = ? AND COALESCE(password_hash, '') = ''")
              .run(lp.secret_hash, lp.user_id);
          }
        }
        const wsCols = tableCols('workspaces');
        if (wsCols.has('byok_key_enc')) {
          sqliteDb.exec(
            "UPDATE workspaces SET encrypted_byok_key = byok_key_enc WHERE COALESCE(encrypted_byok_key, '') = '' AND COALESCE(byok_key_enc, '') <> ''"
          );
        }
        const invCols = tableCols('workspace_invites');
        if (invCols.has('invited_by')) {
          sqliteDb.exec(
            "UPDATE workspace_invites SET created_by = invited_by WHERE COALESCE(created_by, '') = '' AND COALESCE(invited_by, '') <> ''"
          );
        }
      } catch (_err) { logSwallowed('server-auth:L267', _err); }
    }
    schemaReady = true;

    // Seed default owner & personal workspace shell if missing
    const nowIso = new Date().toISOString();
    const owner = await qOne('SELECT user_id FROM users WHERE user_id = ?', [DEFAULT_OWNER_USER_ID]);
    if (!owner) {
      await qExec(
        `INSERT INTO users (user_id, email, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING`,
        [DEFAULT_OWNER_USER_ID, '', 'Workspace Owner', '', 'owner', nowIso, nowIso]
      );
    }
    const defWs = await qOne('SELECT workspace_id FROM workspaces WHERE workspace_id = ?', [DEFAULT_PERSONAL_WORKSPACE_ID]);
    if (!defWs) {
      const hasSlugCol = !isPg && sqliteDb && sqliteDb.prepare('PRAGMA table_info(workspaces)').all().some(r => r.name === 'slug');
      if (hasSlugCol) {
        await qExec(
          `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, seal_secret, encrypted_byok_key, quota_policy_json, sync_revision, updated_at_ms, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id) DO NOTHING`,
          [DEFAULT_PERSONAL_WORKSPACE_ID, 'personal', 'Personal Workspace', 'personal', DEFAULT_OWNER_USER_ID, 'sbi-po', '', '', '{}', 0, Date.now(), nowIso, nowIso]
        );
      } else {
        await qExec(
          `INSERT INTO workspaces (workspace_id, name, kind, owner_user_id, active_domain_pack_id, seal_secret, encrypted_byok_key, quota_policy_json, sync_revision, updated_at_ms, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id) DO NOTHING`,
          [DEFAULT_PERSONAL_WORKSPACE_ID, 'Personal Workspace', 'personal', DEFAULT_OWNER_USER_ID, 'sbi-po', '', '', '{}', 0, Date.now(), nowIso, nowIso]
        );
      }
    }
    await qExec(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
       VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_OWNER_USER_ID, 'owner', nowIso]
    );
  };

  const resolveWorkspaceSealSecret = (workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) => {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const master = getMasterSealKey();
    return deriveWorkspaceSealKeyHex(master, cleanWs);
  };

  const getMasterEncryptionKeyBuf = workspaceId => {
    const secret = resolveWorkspaceSealSecret(workspaceId);
    return crypto.createHash('sha256').update(String(secret || '')).digest();
  };

  const encryptByok = (plainKey, workspaceId) => {
    const raw = String(plainKey || '').trim();
    if (!raw) return '';
    const key = getMasterEncryptionKeyBuf(workspaceId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
  };

  const decryptByok = (encoded, workspaceId) => {
    const str = String(encoded || '').trim();
    if (!str) return '';
    const parts = str.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return '';
    try {
      const key = getMasterEncryptionKeyBuf(workspaceId);
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ct = Buffer.from(parts[3], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    } catch (_err) { logSwallowed('server-auth:L340', _err); return ''; }
  };

  const formatUser = row => {
    if (!row) return null;
    return {
      userId: row.user_id,
      email: row.email || '',
      displayName: row.display_name || 'Workspace Member',
      role: row.role || 'member',
      createdAt: row.created_at || '',
    };
  };

  const formatWorkspace = (row, role = '') => {
    if (!row) return null;
    let quotaPolicy = {};
    try { quotaPolicy = JSON.parse(row.quota_policy_json || '{}'); } catch (_err) { logSwallowed('server-auth:L359', _err); }
    return {
      workspaceId: row.workspace_id,
      name: row.name || row.workspace_id,
      kind: row.kind || 'personal',
      ownerUserId: row.owner_user_id || DEFAULT_OWNER_USER_ID,
      activeDomainPackId: row.active_domain_pack_id || 'sbi-po',
      hasByok: Boolean(row.encrypted_byok_key),
      quotaPolicy,
      createdAt: row.created_at || '',
      ...(role ? { role } : {}),
    };
  };

  const needsInitialBootstrap = async () => {
    await ensureTenantSchema();
    const row = await qOne(
      "SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(password_hash, '') <> ''"
    );
    if (Number(row?.cnt || 0) > 0) return false;
    const idRow = await qOne('SELECT COUNT(*) AS cnt FROM user_identities');
    if (Number(idRow?.cnt || 0) > 0) return false;
    if (!isPg && sqliteDb) {
      try {
        const pk = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get();
        if (Number(pk?.cnt || 0) > 0) return false;
      } catch (_err) { logSwallowed('server-auth:L385', _err); }
    }
    return true;
  };

  const countAllPasskeys = async () => {
    await ensureTenantSchema();
    const idRow = await qOne("SELECT COUNT(*) AS cnt FROM user_identities WHERE provider = 'passkey'");
    let legacyCount = 0;
    if (!isPg && sqliteDb) {
      try {
        const pk = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get();
        legacyCount = Number(pk?.cnt || 0);
      } catch (_err) { logSwallowed('server-auth:L398', _err); }
    }
    return Math.max(Number(idRow?.cnt || 0), legacyCount);
  };

  const getUserById = async userId => {
    await ensureTenantSchema();
    const row = await qOne('SELECT * FROM users WHERE user_id = ?', [String(userId || '').trim()]);
    return formatUser(row);
  };

  const getWorkspaceRecord = async workspaceId => {
    await ensureTenantSchema();
    const cleanWs = sanitizeTenantId(workspaceId, '');
    if (!cleanWs) return null;
    const row = await qOne('SELECT * FROM workspaces WHERE workspace_id = ?', [cleanWs]);
    return formatWorkspace(row);
  };

  const getMemberRole = async (workspaceId, userId) => {
    await ensureTenantSchema();
    const cleanWs = sanitizeTenantId(workspaceId, '');
    const cleanUid = String(userId || '').trim();
    if (!cleanWs || !cleanUid) return '';
    const row = await qOne(
      'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
      [cleanWs, cleanUid]
    );
    return row ? String(row.role || '') : '';
  };

  const listWorkspacesForUser = async userId => {
    await ensureTenantSchema();
    const cleanUid = String(userId || '').trim();
    if (!cleanUid) return [];
    const rows = await qAll(
      `SELECT w.*, wm.role AS member_role
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.workspace_id
       WHERE wm.user_id = ?
       ORDER BY CASE WHEN w.workspace_id = 'default' THEN 0 ELSE 1 END, w.created_at ASC`,
      [cleanUid]
    );
    return rows.map(r => formatWorkspace(r, r.member_role));
  };

  const issueUserSession = async ({ user, method = 'passcode', label = 'Browser Session', activeWorkspaceId = '' } = {}) => {
    const workspaces = await listWorkspacesForUser(user.userId);
    const chosenWs =
      workspaces.find(w => w.workspaceId === activeWorkspaceId) ||
      workspaces[0] ||
      (await getWorkspaceRecord(DEFAULT_PERSONAL_WORKSPACE_ID));

    const sid = `sess-${randomTokenBase64Url(18)}`;
    const nowMs = Date.now();
    const expiresAtMs = nowMs + DEFAULT_SESSION_TTL_MS;
    const createdAt = new Date(nowMs).toISOString();
    const wsId = chosenWs?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID;

    await qExec(
      `INSERT INTO workspace_sessions (session_id, user_id, active_workspace_id, method, label, expires_at_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [sid, user.userId, wsId, String(method || 'passcode').slice(0, 32), String(label || '').slice(0, 80), expiresAtMs, createdAt]
    );
    if (!isPg && sqliteDb) {
      try {
        sqliteDb.prepare(
          'INSERT OR REPLACE INTO sessions (id, method, label, expires_at_ms, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(sid, String(method || 'passcode').slice(0, 32), String(label || '').slice(0, 80), expiresAtMs, createdAt);
      } catch (_err) { logSwallowed('server-auth:L467', _err); }
    }

    const token = await createSignedSessionToken(
      { sid, sub: user.userId, uid: user.userId, method, label },
      getSigningSecret(),
      DEFAULT_SESSION_TTL_MS,
      nowMs
    );
    return {
      token,
      sessionId: sid,
      method,
      expiresAtMs,
      user,
      activeWorkspace: chosenWs ? { ...chosenWs, role: chosenWs.role || 'owner' } : null,
      workspaces,
    };
  };

  const bootstrapInitialOwner = async ({ passcode = '', email = '', displayName = '', label = 'Initial Browser' } = {}) => {
    await ensureTenantSchema();
    const needs = await needsInitialBootstrap();
    if (!needs) {
      return { ok: false, status: 409, error: 'Workspace owner is already configured. Please sign in.' };
    }
    const cleanPass = String(passcode || '');
    if (cleanPass.length < 6) {
      return { ok: false, status: 400, error: 'Passcode must be at least 6 characters.' };
    }
    const passHash = await hashPasscode(cleanPass);
    const nowIso = new Date().toISOString();
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 160);
    const cleanName = String(displayName || (cleanEmail ? cleanEmail.split('@')[0] : 'Workspace Owner')).trim().slice(0, 120);

    const claimResult = await qExec(
      `INSERT INTO users (user_id, email, display_name, password_hash, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         email = CASE WHEN excluded.email <> '' THEN excluded.email ELSE users.email END,
         display_name = excluded.display_name,
         password_hash = excluded.password_hash,
         updated_at = excluded.updated_at
       WHERE COALESCE(users.password_hash, '') = ''
         AND NOT EXISTS (SELECT 1 FROM user_identities)`,
      [DEFAULT_OWNER_USER_ID, cleanEmail, cleanName, passHash, 'owner', nowIso, nowIso]
    );
    if (!claimResult || Number(claimResult.changes || 0) === 0) {
      return { ok: false, status: 409, error: 'Workspace owner is already configured. Please sign in.' };
    }

    const user = await getUserById(DEFAULT_OWNER_USER_ID);
    const session = await issueUserSession({
      user,
      method: 'passcode',
      label,
      activeWorkspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
    });
    return { ok: true, status: 201, session };
  };

  const bootstrapInitialOwnerWithPasskey = async ({
    userHandle = 'owner',
    email = '',
    displayName = '',
    label = 'This Device Fingerprint',
    challenge = '',
    response = {},
    expectedOrigins = [],
    expectedRpIds = [],
    attachment = 'platform',
    requireUserVerification = true,
  } = {}) => {
    await ensureTenantSchema();
    const needs = await needsInitialBootstrap();
    if (!needs) {
      return { ok: false, status: 409, error: 'Workspace owner is already configured. Please sign in.' };
    }
    const ver = await verifyPasskeyRegistrationResponse({
      clientDataJSONB64U: response?.clientDataJSON,
      attestationObjectB64U: response?.attestationObject,
      expectedChallenge: challenge,
      expectedOrigins,
      expectedRpIds,
      requireUserVerification: Boolean(requireUserVerification),
    });
    if (!ver.ok) {
      return { ok: false, status: 400, error: ver.error || 'Fingerprint registration verification failed.' };
    }

    const nowIso = new Date().toISOString();
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 160);
    const cleanName = String(displayName || (cleanEmail ? cleanEmail.split('@')[0] : 'Workspace Owner')).trim().slice(0, 120);
    const cleanAttachment = attachment === 'any' ? 'any' : 'platform';
    const transports = Array.isArray(response?.transports) ? response.transports : [];
    const cleanLabel = String(label || (cleanAttachment === 'platform' ? 'This Device Fingerprint' : 'Security Passkey')).slice(0, 64);
    const credPayload = {
      publicKeySpki: ver.publicKeySpki,
      algorithm: ver.algorithm || -7,
      signCount: Number(ver.signCount || 0),
      transports,
      userHandle,
      attachment: cleanAttachment,
      userVerified: Boolean(ver.userVerified),
      requireUserVerification: Boolean(requireUserVerification),
      label: cleanLabel,
    };
    const identityId = `pk_${randomTokenBase64Url(10)}`;
    const credJson = JSON.stringify(credPayload);

    if (!isPg && sqliteDb) {
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        const hasPass = sqliteDb.prepare("SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(password_hash, '') <> ''").get();
        const hasIdents = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM user_identities').get();
        let hasLegacyPk = 0;
        try {
          hasLegacyPk = Number(sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM passkeys').get()?.cnt || 0);
        } catch (_err) { logSwallowed('server-auth:bootstrapPasskeyLegacyCount', _err); }
        if (Number(hasPass?.cnt || 0) > 0 || Number(hasIdents?.cnt || 0) > 0 || hasLegacyPk > 0) {
          sqliteDb.exec('ROLLBACK');
          return { ok: false, status: 409, error: 'Workspace owner is already configured. Please sign in.' };
        }
        sqliteDb
          .prepare(
            `UPDATE users SET
               email = CASE WHEN ? <> '' THEN ? ELSE email END,
               display_name = CASE WHEN ? <> '' THEN ? ELSE display_name END,
               updated_at = ?
             WHERE user_id = ?`
          )
          .run(cleanEmail, cleanEmail, cleanName, cleanName, nowIso, DEFAULT_OWNER_USER_ID);
        sqliteDb
          .prepare(
            `INSERT INTO user_identities (identity_id, user_id, provider, subject, email, credential_json, created_at)
             VALUES (?, ?, 'passkey', ?, '', ?, ?)`
          )
          .run(identityId, DEFAULT_OWNER_USER_ID, ver.credentialId, credJson, nowIso);
        try {
          sqliteDb
            .prepare(
              `INSERT OR REPLACE INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              ver.credentialId,
              userHandle,
              cleanLabel,
              ver.publicKeySpki,
              ver.algorithm || -7,
              Number(ver.signCount || 0),
              JSON.stringify(transports),
              nowIso
            );
        } catch (_err) { logSwallowed('server-auth:bootstrapPasskeyLegacyInsert', _err); }
        sqliteDb.exec('COMMIT');
      } catch (err) {
        try { sqliteDb.exec('ROLLBACK'); } catch (_rbErr) { logSwallowed('server-auth:bootstrapPasskeyRollback', _rbErr); }
        throw err;
      }
    } else {
      const insRes = await qExec(
        `INSERT INTO user_identities (identity_id, user_id, provider, subject, email, credential_json, created_at)
         SELECT ?, ?, 'passkey', ?, '', ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE COALESCE(password_hash, '') <> '')
           AND NOT EXISTS (SELECT 1 FROM user_identities)`,
        [identityId, DEFAULT_OWNER_USER_ID, ver.credentialId, credJson, nowIso]
      );
      if (!insRes || Number(insRes.changes || 0) === 0) {
        return { ok: false, status: 409, error: 'Workspace owner is already configured. Please sign in.' };
      }
      await qExec(
        `UPDATE users SET
           email = CASE WHEN ? <> '' THEN ? ELSE email END,
           display_name = CASE WHEN ? <> '' THEN ? ELSE display_name END,
           updated_at = ?
         WHERE user_id = ?`,
        [cleanEmail, cleanEmail, cleanName, cleanName, nowIso, DEFAULT_OWNER_USER_ID]
      );
    }

    const user = await getUserById(DEFAULT_OWNER_USER_ID);
    const session = await issueUserSession({
      user,
      method: 'passkey',
      label: cleanLabel,
      activeWorkspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
    });
    return {
      ok: true,
      status: 201,
      session,
      passkey: {
        id: ver.credentialId,
        label: cleanLabel,
        attachment: cleanAttachment,
        userVerified: Boolean(ver.userVerified),
        transports,
        createdAt: nowIso,
      },
    };
  };

  const authenticateWithPasscode = async ({ passcode = '', email = '', label = 'Browser Session' } = {}) => {
    await ensureTenantSchema();
    const needs = await needsInitialBootstrap();
    if (needs) {
      return { ok: false, status: 409, needsBootstrap: true, error: 'Owner passcode has not been initialized yet.' };
    }
    const cleanPass = String(passcode || '');
    const cleanEmail = String(email || '').trim().toLowerCase();
    let userRow = cleanEmail
      ? await qOne('SELECT * FROM users WHERE LOWER(email) = ?', [cleanEmail])
      : await qOne('SELECT * FROM users WHERE user_id = ?', [DEFAULT_OWNER_USER_ID]);
    if (!cleanEmail && (!userRow || !userRow.password_hash)) {
      userRow = await qOne("SELECT * FROM users WHERE COALESCE(password_hash, '') <> '' ORDER BY created_at ASC LIMIT 1");
    }
    if (!userRow || !userRow.password_hash) {
      return { ok: false, status: 401, error: 'Invalid passcode or account credentials.' };
    }
    const valid = await verifyPasscodeHash(cleanPass, userRow.password_hash);
    if (!valid) {
      return { ok: false, status: 401, error: 'Invalid passcode.' };
    }
    const user = formatUser(userRow);
    const session = await issueUserSession({ user, method: 'passcode', label });
    return { ok: true, status: 200, session };
  };

  const authenticateWithFirebase = async ({ idToken = '', displayName = '', label = 'Firebase Auth' } = {}) => {
    await ensureTenantSchema();
    const cleanTok = String(idToken || '').trim();
    if (!cleanTok) return { ok: false, status: 400, error: 'Firebase idToken is required.' };
    if (!cleanFbProjectId && typeof verifyFirebaseTokenFn !== 'function') {
      return { ok: false, status: 503, error: 'Firebase authentication is not configured on this server.' };
    }
    let claims;
    try {
      claims = typeof verifyFirebaseTokenFn === 'function'
        ? await verifyFirebaseTokenFn(cleanTok)
        : await verifyFirebaseIdTokenDefault(cleanTok, { projectId: cleanFbProjectId, fetchImpl });
    } catch (err) {
      return { ok: false, status: 401, error: String(err?.message || 'Invalid Firebase token.') };
    }
    const uid = String(claims?.uid || '').trim();
    const email = String(claims?.email || '').trim().toLowerCase();
    const name = String(displayName || claims?.name || (email ? email.split('@')[0] : 'Workspace User')).trim().slice(0, 120);
    if (!uid) return { ok: false, status: 401, error: 'Firebase token missing uid.' };

    const nowIso = new Date().toISOString();
    let ident = await qOne(
      "SELECT user_id FROM user_identities WHERE provider = 'firebase' AND subject = ?",
      [uid]
    );
    let userId = ident?.user_id || '';
    if (!userId) {
      const anyIdent = await qOne('SELECT COUNT(*) AS cnt FROM user_identities');
      const ownerRow = await qOne('SELECT * FROM users WHERE user_id = ?', [DEFAULT_OWNER_USER_ID]);
      if (Number(anyIdent?.cnt || 0) === 0 && ownerRow && !ownerRow.password_hash) {
        userId = DEFAULT_OWNER_USER_ID;
      } else if (email) {
        const byEmail = await qOne('SELECT user_id FROM users WHERE LOWER(email) = ?', [email]);
        if (byEmail) userId = byEmail.user_id;
      }
      if (!userId) {
        userId = `usr_${sanitizeTenantId(uid, randomTokenBase64Url(8))}`;
        await qExec(
          `INSERT INTO users (user_id, email, display_name, password_hash, role, created_at, updated_at)
           VALUES (?, ?, ?, '', 'member', ?, ?) ON CONFLICT (user_id) DO NOTHING`,
          [userId, email, name, nowIso, nowIso]
        );
        const personalWsId = sanitizeTenantId(`ws_${userId}`, `ws_${randomTokenBase64Url(6)}`);
        await qExec(
          `INSERT INTO workspaces (workspace_id, name, kind, owner_user_id, active_domain_pack_id, seal_secret, encrypted_byok_key, quota_policy_json, sync_revision, updated_at_ms, created_at, updated_at)
           VALUES (?, ?, 'personal', ?, 'sbi-po', '', '', '{}', 0, ?, ?, ?) ON CONFLICT (workspace_id) DO NOTHING`,
          [personalWsId, `${name}'s Workspace`, userId, Date.now(), nowIso, nowIso]
        );
        await qExec(
          `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
           VALUES (?, ?, 'owner', ?) ON CONFLICT (workspace_id, user_id) DO NOTHING`,
          [personalWsId, userId, nowIso]
        );
      } else {
        await qExec(
          'UPDATE users SET email = CASE WHEN email = ? THEN ? ELSE email END, display_name = ?, updated_at = ? WHERE user_id = ?',
          ['', email, name, nowIso, userId]
        );
      }
      await qExec(
        `INSERT INTO user_identities (identity_id, user_id, provider, subject, email, credential_json, created_at)
         VALUES (?, ?, 'firebase', ?, ?, '{}', ?) ON CONFLICT (provider, subject) DO NOTHING`,
        [`ident_${randomTokenBase64Url(10)}`, userId, uid, email, nowIso]
      );
    }

    const user = await getUserById(userId);
    const session = await issueUserSession({ user, method: 'firebase', label });
    return { ok: true, status: 200, session };
  };

  const resolveCookieSession = async (token, requestedWorkspaceId = '') => {
    await ensureTenantSchema();
    const tok = String(token || '').trim();
    if (!tok) return { ok: false, status: 401, error: 'Authentication required.' };
    const ver = await verifySignedSessionToken(tok, getSigningSecret());
    const payload = ver?.ok ? ver.payload : null;
    if (!payload || !payload.sid) {
      return { ok: false, status: 401, error: 'Invalid or expired session token.' };
    }
    const now = Date.now();
    let sessRow = await qOne(
      'SELECT * FROM workspace_sessions WHERE session_id = ? AND expires_at_ms >= ?',
      [payload.sid, now]
    );
    if (!sessRow && !isPg && sqliteDb) {
      const legacy = sqliteDb.prepare('SELECT * FROM sessions WHERE id = ? AND expires_at_ms >= ?').get(payload.sid, now);
      if (legacy) {
        sessRow = {
          session_id: legacy.id,
          user_id: payload.uid || payload.sub || DEFAULT_OWNER_USER_ID,
          active_workspace_id: DEFAULT_PERSONAL_WORKSPACE_ID,
          method: legacy.method || 'passcode',
          label: legacy.label || '',
          expires_at_ms: legacy.expires_at_ms,
        };
      }
    }
    if (!sessRow) {
      return { ok: false, status: 401, error: 'Session revoked or expired.' };
    }
    const userId = String(sessRow.user_id || DEFAULT_OWNER_USER_ID);
    const user = await getUserById(userId);
    if (!user) return { ok: false, status: 401, error: 'User account not found.' };

    const workspaces = await listWorkspacesForUser(userId);
    const targetWs = sanitizeTenantId(
      requestedWorkspaceId || sessRow.active_workspace_id || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const matchedWs = workspaces.find(w => w.workspaceId === targetWs);
    if (!matchedWs) {
      return { ok: false, status: 403, error: `Access denied to workspace "${targetWs}".` };
    }
    return {
      ok: true,
      mode: 'session',
      sessionId: sessRow.session_id,
      method: sessRow.method || 'passcode',
      expiresAtMs: Number(sessRow.expires_at_ms) || 0,
      user,
      userId,
      workspaceId: matchedWs.workspaceId,
      role: matchedWs.role || 'member',
      activeWorkspace: matchedWs,
      workspaces,
    };
  };

  const revokeSession = async token => {
    await ensureTenantSchema();
    const ver = await verifySignedSessionToken(String(token || '').trim(), getSigningSecret());
    const payload = ver?.ok ? ver.payload : null;
    if (!payload?.sid) return { ok: true, revoked: false };
    await qExec('DELETE FROM workspace_sessions WHERE session_id = ?', [payload.sid]);
    if (!isPg && sqliteDb) {
      try { sqliteDb.prepare('DELETE FROM sessions WHERE id = ?').run(payload.sid); } catch (_err) { logSwallowed('server-auth:L685', _err); }
    }
    return { ok: true, revoked: true };
  };

  const setUserPasscode = async ({ userId = DEFAULT_OWNER_USER_ID, passcode = '' } = {}) => {
    await ensureTenantSchema();
    const cleanPass = String(passcode || '');
    if (cleanPass.length < 6) {
      return { ok: false, status: 400, error: 'Passcode must be at least 6 characters.' };
    }
    const passHash = await hashPasscode(cleanPass);
    await qExec(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?',
      [passHash, new Date().toISOString(), String(userId || DEFAULT_OWNER_USER_ID)]
    );
    return { ok: true };
  };

  const listPasskeysForUser = async userId => {
    await ensureTenantSchema();
    const cleanUid = String(userId || DEFAULT_OWNER_USER_ID);
    const rows = await qAll(
      "SELECT identity_id, subject, credential_json, created_at FROM user_identities WHERE user_id = ? AND provider = 'passkey'",
      [cleanUid]
    );
    const out = rows.map(r => {
      let cred = {};
      try { cred = typeof r.credential_json === 'object' ? r.credential_json : JSON.parse(r.credential_json || '{}'); } catch (_err) { logSwallowed('server-auth:L713', _err); }
      const transports = Array.isArray(cred.transports) ? cred.transports : [];
      const attachment = cred.attachment || (transports.includes('internal') ? 'platform' : 'any');
      return {
        id: r.subject,
        identityId: r.identity_id,
        label: cred.label || 'Passkey Device',
        transports,
        attachment,
        userVerified: Boolean(cred.userVerified || cred.requireUserVerification),
        requireUserVerification: Boolean(cred.requireUserVerification || attachment === 'platform'),
        createdAt: r.created_at,
      };
    });
    if (!isPg && sqliteDb && out.length === 0 && cleanUid === DEFAULT_OWNER_USER_ID) {
      try {
        const legacy = sqliteDb.prepare('SELECT * FROM passkeys').all();
        for (const l of legacy) {
          let transports = [];
          try { transports = JSON.parse(l.transports_json || '[]'); } catch (_err) { logSwallowed('server-auth:L727', _err); }
          out.push({
            id: l.credential_id,
            label: l.label || 'Passkey Device',
            transports,
            attachment: transports.includes('internal') ? 'platform' : 'any',
            userVerified: false,
            requireUserVerification: false,
            createdAt: l.created_at,
          });
        }
      } catch (_err) { logSwallowed('server-auth:L735', _err); }
    }
    return out;
  };

  const getPasskeyLoginAllowList = async (email = '') => {
    await ensureTenantSchema();
    const cleanEmail = String(email || '').trim().toLowerCase();
    let rows;
    if (cleanEmail) {
      rows = await qAll(
        `SELECT ui.subject, ui.credential_json
         FROM user_identities ui
         JOIN users u ON u.user_id = ui.user_id
         WHERE ui.provider = 'passkey' AND LOWER(u.email) = ?`,
        [cleanEmail]
      );
    } else {
      rows = await qAll("SELECT subject, credential_json FROM user_identities WHERE provider = 'passkey'");
    }
    return rows.map(r => {
      let cred = {};
      try { cred = typeof r.credential_json === 'object' ? r.credential_json : JSON.parse(r.credential_json || '{}'); } catch (_err) { logSwallowed('server-auth:L757', _err); }
      const transports = Array.isArray(cred.transports) ? cred.transports.filter(Boolean) : [];
      return {
        id: r.subject,
        type: 'public-key',
        ...(transports.length > 0 ? { transports } : {}),
      };
    });
  };

  const registerPasskeyForUser = async ({
    userId = DEFAULT_OWNER_USER_ID,
    userHandle = 'owner',
    label = 'Passkey Device',
    challenge = '',
    response = {},
    expectedOrigins = [],
    expectedRpIds = [],
    attachment = 'any',
    requireUserVerification = false,
  } = {}) => {
    await ensureTenantSchema();
    const ver = await verifyPasskeyRegistrationResponse({
      clientDataJSONB64U: response?.clientDataJSON,
      attestationObjectB64U: response?.attestationObject,
      expectedChallenge: challenge,
      expectedOrigins,
      expectedRpIds,
      requireUserVerification: Boolean(requireUserVerification),
    });
    if (!ver.ok) {
      return { ok: false, status: 400, error: ver.error || 'Passkey registration verification failed.' };
    }
    const nowIso = new Date().toISOString();
    const transports = Array.isArray(response?.transports) ? response.transports : [];
    const cleanAttachment = attachment === 'platform' || transports.includes('internal') ? 'platform' : 'any';
    const credPayload = {
      publicKeySpki: ver.publicKeySpki,
      algorithm: ver.algorithm || -7,
      signCount: Number(ver.signCount || 0),
      transports,
      userHandle,
      attachment: cleanAttachment,
      userVerified: Boolean(ver.userVerified),
      requireUserVerification: Boolean(requireUserVerification),
      label: String(label || (cleanAttachment === 'platform' ? 'This Device Fingerprint' : 'Passkey Device')).slice(0, 64),
    };
    await qExec(
      `INSERT INTO user_identities (identity_id, user_id, provider, subject, email, credential_json, created_at)
       VALUES (?, ?, 'passkey', ?, '', ?, ?)
       ON CONFLICT (provider, subject) DO UPDATE SET credential_json = excluded.credential_json`,
      [`pk_${randomTokenBase64Url(10)}`, userId, ver.credentialId, JSON.stringify(credPayload), nowIso]
    );
    if (!isPg && sqliteDb) {
      try {
        sqliteDb.prepare(
          `INSERT OR REPLACE INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          ver.credentialId,
          userHandle,
          credPayload.label,
          ver.publicKeySpki,
          ver.algorithm || -7,
          Number(ver.signCount || 0),
          JSON.stringify(transports),
          nowIso
        );
      } catch (_err) { logSwallowed('server-auth:L818', _err); }
    }
    return {
      ok: true,
      passkey: {
        id: ver.credentialId,
        label: credPayload.label,
        transports,
        attachment: cleanAttachment,
        userVerified: Boolean(ver.userVerified),
        requireUserVerification: Boolean(requireUserVerification),
        createdAt: nowIso,
      },
    };
  };

  const deletePasskeyForUser = async (userId, credentialId) => {
    await ensureTenantSchema();
    const cleanId = String(credentialId || '').trim();
    const res = await qExec(
      "DELETE FROM user_identities WHERE user_id = ? AND provider = 'passkey' AND subject = ?",
      [String(userId || DEFAULT_OWNER_USER_ID), cleanId]
    );
    if (!isPg && sqliteDb) {
      try { sqliteDb.prepare('DELETE FROM passkeys WHERE credential_id = ?').run(cleanId); } catch (_err) { logSwallowed('server-auth:L839', _err); }
    }
    return { ok: true, deleted: Number(res?.changes || 0) > 0 };
  };

  const verifyAndLoginPasskey = async ({
    credentialId = '',
    challenge = '',
    response = {},
    expectedOrigins = [],
    expectedRpIds = [],
    requireUserVerification = false,
  } = {}) => {
    await ensureTenantSchema();
    const cleanCred = String(credentialId || '').trim();
    if (!cleanCred) return { ok: false, status: 400, error: 'Credential ID is required.' };
    const ident = await qOne(
      "SELECT identity_id, user_id, credential_json FROM user_identities WHERE provider = 'passkey' AND subject = ?",
      [cleanCred]
    );
    let legacyPk = null;
    if (!ident && !isPg && sqliteDb) {
      try {
        legacyPk = sqliteDb.prepare('SELECT * FROM passkeys WHERE credential_id = ?').get(cleanCred) || null;
      } catch (_err) { logSwallowed('server-auth:verifyLoginLegacyLookup', _err); }
    }
    if (!ident && !legacyPk) return { ok: false, status: 401, error: 'Passkey credential not recognized.' };

    let cred = {};
    if (ident) {
      try { cred = typeof ident.credential_json === 'object' ? ident.credential_json : JSON.parse(ident.credential_json || '{}'); } catch (_err) { logSwallowed('server-auth:L860', _err); }
    } else if (legacyPk) {
      let legacyTransports = [];
      try { legacyTransports = JSON.parse(legacyPk.transports_json || '[]'); } catch (_err) { logSwallowed('server-auth:verifyLoginLegacyTransports', _err); }
      cred = {
        publicKeySpki: legacyPk.public_key_spki,
        algorithm: Number(legacyPk.algorithm || -7),
        signCount: Number(legacyPk.sign_count || 0),
        transports: legacyTransports,
        label: legacyPk.label || 'Passkey',
      };
    }
    const mustVerifyUser = Boolean(
      requireUserVerification || cred.requireUserVerification || cred.attachment === 'platform'
    );
    const ver = await verifyPasskeyAssertionResponse({
      clientDataJSONB64U: response?.clientDataJSON,
      authenticatorDataB64U: response?.authenticatorData,
      signatureB64U: response?.signature,
      expectedChallenge: challenge,
      expectedOrigins,
      expectedRpIds,
      publicKeySpki: cred.publicKeySpki || '',
      algorithm: Number(cred.algorithm || -7),
      previousSignCount: Number(cred.signCount || 0),
      requireUserVerification: mustVerifyUser,
    });
    if (!ver.ok) return { ok: false, status: 401, error: ver.error || 'Passkey assertion invalid.' };

    cred.signCount = ver.signCount;
    cred.userVerified = Boolean(ver.userVerified);
    if (ident) {
      await qExec('UPDATE user_identities SET credential_json = ? WHERE identity_id = ?', [JSON.stringify(cred), ident.identity_id]);
    }
    if (!isPg && sqliteDb) {
      try { sqliteDb.prepare('UPDATE passkeys SET sign_count = ? WHERE credential_id = ?').run(ver.signCount, cleanCred); } catch (_err) { logSwallowed('server-auth:updateLegacySignCount', _err); }
    }
    const targetUserId = ident ? ident.user_id : DEFAULT_OWNER_USER_ID;
    const user = await getUserById(targetUserId);
    if (!user) return { ok: false, status: 401, error: 'User not found.' };
    const session = await issueUserSession({ user, method: 'passkey', label: cred.label || 'Passkey' });
    return { ok: true, session };
  };

  const createWorkspace = async ({ userId, name = '', kind = 'team', activeDomainPackId = 'sbi-po' } = {}) => {
    await ensureTenantSchema();
    const cleanName = String(name || '').trim().slice(0, 80);
    if (!cleanName) return { ok: false, status: 400, error: 'Workspace name is required.' };
    const baseSlug = sanitizeTenantId(cleanName, 'ws');
    const wsId = `${baseSlug.slice(0, 32)}_${randomTokenBase64Url(4).replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
    const nowIso = new Date().toISOString();
    const hasSlugCol = !isPg && sqliteDb && sqliteDb.prepare('PRAGMA table_info(workspaces)').all().some(r => r.name === 'slug');
    if (hasSlugCol) {
      await qExec(
        `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, seal_secret, encrypted_byok_key, quota_policy_json, sync_revision, updated_at_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '', '', '{}', 0, ?, ?, ?)`,
        [wsId, wsId, cleanName, kind === 'personal' ? 'personal' : 'team', String(userId), String(activeDomainPackId || 'sbi-po'), Date.now(), nowIso, nowIso]
      );
    } else {
      await qExec(
        `INSERT INTO workspaces (workspace_id, name, kind, owner_user_id, active_domain_pack_id, seal_secret, encrypted_byok_key, quota_policy_json, sync_revision, updated_at_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', '', '{}', 0, ?, ?, ?)`,
        [wsId, cleanName, kind === 'personal' ? 'personal' : 'team', String(userId), String(activeDomainPackId || 'sbi-po'), Date.now(), nowIso, nowIso]
      );
    }
    await qExec(
      'INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
      [wsId, String(userId), 'owner', nowIso]
    );
    const workspace = await getWorkspaceRecord(wsId);
    return { ok: true, workspace: { ...workspace, role: 'owner' } };
  };

  const switchActiveWorkspace = async ({ sessionId, userId, workspaceId } = {}) => {
    await ensureTenantSchema();
    const cleanWs = sanitizeTenantId(workspaceId, '');
    if (!cleanWs) return { ok: false, status: 400, error: 'Valid workspaceId is required.' };
    const role = await getMemberRole(cleanWs, userId);
    if (!role) return { ok: false, status: 403, error: 'You are not a member of that workspace.' };
    if (sessionId) {
      await qExec('UPDATE workspace_sessions SET active_workspace_id = ? WHERE session_id = ? AND user_id = ?', [cleanWs, sessionId, userId]);
    }
    const ws = await getWorkspaceRecord(cleanWs);
    return { ok: true, activeWorkspace: { ...ws, role }, role };
  };

  const listMembers = async workspaceId => {
    await ensureTenantSchema();
    const rows = await qAll(
      `SELECT u.user_id, u.email, u.display_name, wm.role, wm.joined_at
       FROM workspace_members wm
       JOIN users u ON u.user_id = wm.user_id
       WHERE wm.workspace_id = ?
       ORDER BY wm.joined_at ASC`,
      [sanitizeTenantId(workspaceId)]
    );
    return rows.map(r => ({
      userId: r.user_id,
      email: r.email || '',
      displayName: r.display_name || r.user_id,
      role: r.role,
      joinedAt: r.joined_at,
    }));
  };

  const listInvites = async workspaceId => {
    await ensureTenantSchema();
    const nowMs = Date.now();
    const rows = await qAll(
      "SELECT invite_id, workspace_id, email, role, status, expires_at_ms, created_at FROM workspace_invites WHERE workspace_id = ? AND status = 'pending' AND expires_at_ms >= ? ORDER BY created_at DESC",
      [sanitizeTenantId(workspaceId), nowMs]
    );
    return rows.map(r => ({
      inviteId: r.invite_id,
      workspaceId: r.workspace_id,
      email: r.email || '',
      role: r.role,
      status: r.status,
      expiresAtMs: Number(r.expires_at_ms) || 0,
      createdAt: r.created_at,
    }));
  };

  const createInvite = async ({ workspaceId, actorUserId, actorRole = 'admin', email = '', role = 'member', ttlDays = 7 } = {}) => {
    await ensureTenantSchema();
    if (!hasMinimumRole(actorRole, 'admin')) {
      return { ok: false, status: 403, error: 'Admin role required.' };
    }
    const targetRole = ['viewer', 'member', 'admin'].includes(String(role).toLowerCase())
      ? String(role).toLowerCase()
      : 'member';
    const rawToken = `inv_${randomTokenBase64Url(24)}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const inviteId = `invi_${randomTokenBase64Url(10)}`;
    const nowMs = Date.now();
    const expiresAtMs = nowMs + Math.max(1, Math.min(30, Number(ttlDays) || 7)) * 86_400_000;
    const nowIso = new Date(nowMs).toISOString();

    const hasInvitedByCol = !isPg && sqliteDb && sqliteDb.prepare('PRAGMA table_info(workspace_invites)').all().some(r => r.name === 'invited_by');
    if (hasInvitedByCol) {
      await qExec(
        `INSERT INTO workspace_invites (invite_id, workspace_id, email, role, invited_by, token_hash, created_by, status, expires_at_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [inviteId, sanitizeTenantId(workspaceId), String(email || '').trim().toLowerCase(), targetRole, String(actorUserId), tokenHash, String(actorUserId), expiresAtMs, nowIso]
      );
    } else {
      await qExec(
        `INSERT INTO workspace_invites (invite_id, workspace_id, email, role, token_hash, created_by, status, expires_at_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [inviteId, sanitizeTenantId(workspaceId), String(email || '').trim().toLowerCase(), targetRole, tokenHash, String(actorUserId), expiresAtMs, nowIso]
      );
    }
    return {
      ok: true,
      invite: { inviteId, workspaceId: sanitizeTenantId(workspaceId), email: String(email || '').trim().toLowerCase(), role: targetRole, expiresAtMs, createdAt: nowIso },
      token: rawToken,
    };
  };

  const revokeInvite = async ({ workspaceId, inviteId } = {}) => {
    await ensureTenantSchema();
    const res = await qExec(
      "UPDATE workspace_invites SET status = 'revoked' WHERE workspace_id = ? AND invite_id = ?",
      [sanitizeTenantId(workspaceId), String(inviteId || '')]
    );
    return { ok: true, revoked: Number(res?.changes || 0) > 0 };
  };

  const acceptInvite = async ({ userId, userEmail = '', token = '' } = {}) => {
    await ensureTenantSchema();
    const rawTok = String(token || '').trim();
    if (!rawTok) return { ok: false, status: 400, error: 'Invite token is required.' };
    const tokenHash = crypto.createHash('sha256').update(rawTok).digest('hex');
    const inv = await qOne(
      "SELECT * FROM workspace_invites WHERE token_hash = ? AND status = 'pending' AND expires_at_ms >= ?",
      [tokenHash, Date.now()]
    );
    if (!inv) return { ok: false, status: 404, error: 'Invite token invalid or expired.' };
    if (inv.email && userEmail && inv.email.toLowerCase() !== String(userEmail).toLowerCase()) {
      return { ok: false, status: 403, error: 'Invite email does not match your signed-in account.' };
    }
    const nowIso = new Date().toISOString();
    await qExec(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
       VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = excluded.role`,
      [inv.workspace_id, String(userId), inv.role || 'member', nowIso]
    );
    await qExec("UPDATE workspace_invites SET status = 'accepted' WHERE invite_id = ?", [inv.invite_id]);
    const workspace = await getWorkspaceRecord(inv.workspace_id);
    return { ok: true, workspace: { ...workspace, role: inv.role || 'member' }, role: inv.role || 'member' };
  };

  const updateMemberRole = async ({ workspaceId, actorRole = 'admin', targetUserId = '', nextRole = 'member' } = {}) => {
    await ensureTenantSchema();
    const wsId = sanitizeTenantId(workspaceId);
    const targetUid = String(targetUserId || '').trim();
    const cleanRole = String(nextRole || '').trim().toLowerCase();
    if (!['viewer', 'member', 'admin'].includes(cleanRole)) {
      return { ok: false, status: 400, error: 'Invalid role. Use viewer, member, or admin.' };
    }
    const existingRole = await getMemberRole(wsId, targetUid);
    if (!existingRole) return { ok: false, status: 404, error: 'Member not found.' };
    if (existingRole === 'owner' && actorRole !== 'owner') {
      return { ok: false, status: 403, error: 'Cannot modify workspace owner role.' };
    }
    await qExec('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?', [cleanRole, wsId, targetUid]);
    return { ok: true, workspaceId: wsId, userId: targetUid, role: cleanRole };
  };

  const removeMember = async ({ workspaceId, actorUserId = '', actorRole = 'admin', targetUserId = '' } = {}) => {
    await ensureTenantSchema();
    const wsId = sanitizeTenantId(workspaceId);
    const targetUid = String(targetUserId || '').trim();
    const targetRole = await getMemberRole(wsId, targetUid);
    if (!targetRole) return { ok: false, status: 404, error: 'Member not found.' };
    if (targetRole === 'owner') return { ok: false, status: 403, error: 'Workspace owner cannot be removed.' };
    if (targetUid !== actorUserId && !hasMinimumRole(actorRole, 'admin')) {
      return { ok: false, status: 403, error: 'Admin role required to remove other members.' };
    }
    await qExec('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [wsId, targetUid]);
    return { ok: true, removed: true };
  };

  const setWorkspaceByokKey = async ({ workspaceId, apiKey = '' } = {}) => {
    await ensureTenantSchema();
    const wsId = sanitizeTenantId(workspaceId);
    const cleanKey = String(apiKey || '').trim();
    const encrypted = cleanKey ? encryptByok(cleanKey, wsId) : '';
    await qExec(
      'UPDATE workspaces SET encrypted_byok_key = ?, updated_at_ms = ?, updated_at = ? WHERE workspace_id = ?',
      [encrypted, Date.now(), new Date().toISOString(), wsId]
    );
    return { ok: true, workspaceId: wsId, hasByok: Boolean(encrypted) };
  };

  const getWorkspaceByokKey = async workspaceId => {
    await ensureTenantSchema();
    const wsId = sanitizeTenantId(workspaceId);
    const row = await qOne('SELECT encrypted_byok_key FROM workspaces WHERE workspace_id = ?', [wsId]);
    if (!row?.encrypted_byok_key) return '';
    return decryptByok(row.encrypted_byok_key, wsId);
  };

  const updateWorkspaceQuotaPolicy = async ({ workspaceId, quotaPolicy = {} } = {}) => {
    await ensureTenantSchema();
    const wsId = sanitizeTenantId(workspaceId);
    const clean = {
      ...(Number.isFinite(Number(quotaPolicy.max5hTotal)) ? { max5hTotal: Number(quotaPolicy.max5hTotal) } : {}),
      ...(Number.isFinite(Number(quotaPolicy.max24hTotal)) ? { max24hTotal: Number(quotaPolicy.max24hTotal) } : {}),
      ...(Number.isFinite(Number(quotaPolicy.max5hAutonomous)) ? { max5hAutonomous: Number(quotaPolicy.max5hAutonomous) } : {}),
      ...(Number.isFinite(Number(quotaPolicy.maxConcurrentRuns)) ? { maxConcurrentRuns: Number(quotaPolicy.maxConcurrentRuns) } : {}),
    };
    await qExec(
      'UPDATE workspaces SET quota_policy_json = ?, updated_at_ms = ?, updated_at = ? WHERE workspace_id = ?',
      [JSON.stringify(clean), Date.now(), new Date().toISOString(), wsId]
    );
    return { ok: true, workspaceId: wsId, quotaPolicy: clean };
  };

  return {
    firebaseProjectId: cleanFbProjectId,
    ensureTenantSchema,
    resolveWorkspaceSealSecret,
    needsInitialBootstrap,
    countAllPasskeys,
    bootstrapInitialOwner,
    bootstrapInitialOwnerWithPasskey,
    authenticateWithPasscode,
    authenticateWithFirebase,
    resolveCookieSession,
    revokeSession,
    setUserPasscode,
    getPasskeyLoginAllowList,
    listPasskeysForUser,
    registerPasskeyForUser,
    deletePasskeyForUser,
    verifyAndLoginPasskey,
    getUserById,
    listWorkspacesForUser,
    getWorkspaceRecord,
    createWorkspace,
    switchActiveWorkspace,
    getMemberRole,
    listMembers,
    listInvites,
    createInvite,
    revokeInvite,
    acceptInvite,
    updateMemberRole,
    removeMember,
    setWorkspaceByokKey,
    getWorkspaceByokKey,
    updateWorkspaceQuotaPolicy,
  };
}
