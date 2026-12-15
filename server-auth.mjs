/**
 * server-auth.mjs
 *
 * Multi-tenant Identity, Authentication (Firebase Auth + Per-User WebAuthn Passkeys
 * + Per-User Passcodes), Session Management, Workspaces, Team Invites, RBAC,
 * Tenant Quotas, and Encrypted Workspace BYOK Key Vault.
 *
 * Works identically over PostgreSQL (`server-postgres.mjs`) or local SQLite.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_SESSION_TTL_MS,
  SESSION_COOKIE_NAME,
  constantTimeEqual,
  createSignedSessionToken,
  hashPasscode,
  randomTokenBase64Url,
  verifyPasscodeHash,
  verifyPasskeyAssertionResponse,
  verifyPasskeyRegistrationResponse,
  verifySignedSessionToken,
} from "./web/lib/duet-core.mjs";
import {
  decryptSecretPayloadAsync,
  encryptSecretPayloadAsync,
  isEncryptedSecretEnvelope,
} from "./web/lib/security-core.mjs";
import {
  DEFAULT_OWNER_USER_ID,
  DEFAULT_PERSONAL_WORKSPACE_ID,
  canAssignRole,
  deriveWorkspaceSealKeyHex,
  hasMinimumRole,
  normalizeTenantQuotaPolicy,
  normalizeUserRecord,
  normalizeWorkspaceInviteRecord,
  normalizeWorkspaceKind,
  normalizeWorkspaceMemberRecord,
  normalizeWorkspaceRecord,
  normalizeWorkspaceRole,
  sanitizeTenantId,
  sanitizeUserId,
  slugifyWorkspaceName,
} from "./web/lib/tenancy-core.mjs";

const GOOGLE_SECURETOKEN_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedCerts = {
  certs: null,
  expiresAtMs: 0,
};

function decodeBase64UrlJson(b64u = "") {
  const norm = String(b64u).replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 ? "=".repeat(4 - (norm.length % 4)) : "";
  return JSON.parse(Buffer.from(norm + pad, "base64").toString("utf8"));
}

function decodeBase64UrlBuf(b64u = "") {
  const norm = String(b64u).replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 ? "=".repeat(4 - (norm.length % 4)) : "";
  return Buffer.from(norm + pad, "base64");
}

export function loadDefaultFirebaseProjectId(rootDir = process.cwd()) {
  const envId = String(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim();
  if (envId) return envId;
  try {
    const cfgPath = path.resolve(rootDir, "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (parsed?.projectId) return String(parsed.projectId).trim();
    }
  } catch {}
  return "";
}

async function fetchGoogleSecureTokenCerts(fetchImpl = globalThis.fetch, { forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedCerts.certs && cachedCerts.expiresAtMs > now) {
    return cachedCerts.certs;
  }
  const resp = await fetchImpl(GOOGLE_SECURETOKEN_CERTS_URL, { method: "GET" });
  if (!resp || !resp.ok) {
    throw new Error(`Failed to load Firebase public certificates (${resp?.status || "network"})`);
  }
  const certs = await resp.json();
  const cc = String(resp.headers?.get?.("cache-control") || "");
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3_600_000;
  cachedCerts = { certs, expiresAtMs: now + ttlMs };
  return certs;
}

/**
 * Cryptographically verify a Firebase Auth ID Token (RS256 JWT) using Google x509 certs.
 */
export async function verifyFirebaseIdToken(
  idToken = "",
  {
    projectId = loadDefaultFirebaseProjectId(),
    fetchImpl = globalThis.fetch,
    certsMap = null,
    nowSec = Math.floor(Date.now() / 1000),
  } = {}
) {
  const token = String(idToken || "").trim();
  if (!token) return { ok: false, error: "Firebase ID token is required." };
  if (!projectId) return { ok: false, error: "Firebase projectId is not configured on server." };

  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, error: "Malformed Firebase ID token." };

  let header, payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    return { ok: false, error: "Invalid Firebase ID token encoding." };
  }

  if (header?.alg !== "RS256" || !header?.kid) {
    return { ok: false, error: "Unsupported Firebase token signing algorithm." };
  }

  let certs = certsMap;
  if (!certs) {
    try {
      certs = await fetchGoogleSecureTokenCerts(fetchImpl);
      if (!certs[header.kid]) {
        certs = await fetchGoogleSecureTokenCerts(fetchImpl, { forceRefresh: true });
      }
    } catch (err) {
      return { ok: false, error: String(err?.message || "Unable to fetch Firebase public certificates.") };
    }
  }

  const certPem = certs?.[header.kid];
  if (!certPem) {
    return { ok: false, error: "Firebase signing key ID not found." };
  }

  const signingInput = `${parts[0]}.${parts[1]}`;
  const sigBuf = decodeBase64UrlBuf(parts[2]);
  const verified = crypto.createVerify("RSA-SHA256").update(signingInput).verify(certPem, sigBuf);
  if (!verified) {
    return { ok: false, error: "Invalid Firebase token signature." };
  }

  const expectedIss = `https://securetoken.google.com/${projectId}`;
  if (payload?.aud !== projectId) {
    return { ok: false, error: "Firebase token audience mismatch." };
  }
  if (payload?.iss !== expectedIss) {
    return { ok: false, error: "Firebase token issuer mismatch." };
  }
  if (!payload?.sub || typeof payload.sub !== "string" || payload.sub.length > 128) {
    return { ok: false, error: "Invalid Firebase token subject." };
  }
  if (!Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= nowSec) {
    return { ok: false, error: "Firebase ID token has expired." };
  }
  if (!Number.isFinite(Number(payload.iat)) || Number(payload.iat) > nowSec + 300) {
    return { ok: false, error: "Firebase ID token issued-at time is invalid." };
  }
  if (payload.auth_time !== undefined && Number(payload.auth_time) > nowSec + 300) {
    return { ok: false, error: "Firebase auth_time is in the future." };
  }

  return {
    ok: true,
    uid: payload.sub,
    email: String(payload.email || "").trim().toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    name: String(payload.name || "").trim(),
    picture: String(payload.picture || "").trim(),
    claims: payload,
  };
}

export function createTenantAuthService({
  sqliteDb = null,
  tenantDb = null,
  getSigningSecret = () => "",
  getMasterSealKey = () => "",
  firebaseProjectId = loadDefaultFirebaseProjectId(),
  fetchImpl = globalThis.fetch,
  verifyFirebaseTokenFn = null,
} = {}) {
  const sha256Hex = raw => crypto.createHash("sha256").update(String(raw || "")).digest("hex");

  // Synchronous local SQLite helpers when running without async PG pool,
  // or async facade via `tenantDb` for unified PostgreSQL/SQLite portability.
  const ensureSqliteMultiTenantSchema = () => {
    if (!sqliteDb) return;
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        email TEXT UNIQUE,
        display_name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_identities (
        identity_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        secret_hash TEXT NOT NULL DEFAULT '',
        credential_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE(provider, subject)
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        workspace_id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'personal',
        owner_user_id TEXT NOT NULL,
        active_domain_pack_id TEXT NOT NULL DEFAULT 'sbi-po-2027',
        byok_key_enc TEXT NOT NULL DEFAULT '',
        quota_policy_json TEXT NOT NULL DEFAULT '{}',
        preferred_key_index INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspace_members (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        invited_by TEXT NOT NULL DEFAULT '',
        joined_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS workspace_invites (
        invite_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        invited_by TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_sessions (
        sid TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        active_workspace_id TEXT NOT NULL,
        method TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        user_agent TEXT NOT NULL DEFAULT '',
        last_seen_at_ms INTEGER NOT NULL
      );
    `);

    const nowIso = new Date().toISOString();
    // Ensure default owner user + default personal workspace exist for seamless migration
    const ownerRow = sqliteDb.prepare("SELECT user_id FROM users WHERE user_id = ?").get(DEFAULT_OWNER_USER_ID);
    if (!ownerRow) {
      sqliteDb
        .prepare(
          "INSERT INTO users (user_id, email, display_name, avatar_url, status, created_at, updated_at) VALUES (?, NULL, ?, '', 'active', ?, ?)"
        )
        .run(DEFAULT_OWNER_USER_ID, "Workspace Owner", nowIso, nowIso);
    }
    const wsRow = sqliteDb.prepare("SELECT workspace_id FROM workspaces WHERE workspace_id = ?").get(DEFAULT_PERSONAL_WORKSPACE_ID);
    if (!wsRow) {
      let packId = "sbi-po-2027";
      try {
        const metaPack = sqliteDb.prepare("SELECT value FROM workspace_meta WHERE key = 'activeDomainPackId'").get();
        if (metaPack?.value) packId = String(metaPack.value);
      } catch {}
      sqliteDb
        .prepare(
          "INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, byok_key_enc, quota_policy_json, preferred_key_index, created_at, updated_at) VALUES (?, ?, ?, 'personal', ?, ?, '', '{}', 0, ?, ?)"
        )
        .run(
          DEFAULT_PERSONAL_WORKSPACE_ID,
          "personal",
          "Personal Workspace",
          DEFAULT_OWNER_USER_ID,
          packId,
          nowIso,
          nowIso
        );
    }
    sqliteDb
      .prepare(
        "INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at) VALUES (?, ?, 'owner', '', ?)"
      )
      .run(DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_OWNER_USER_ID, nowIso);

    // Migrate legacy single-owner passcodeHash and passkeys into multi-tenant user_identities
    try {
      const legacyPassHash = sqliteDb.prepare("SELECT value FROM workspace_meta WHERE key = 'passcodeHash'").get();
      if (legacyPassHash?.value) {
        sqliteDb
          .prepare(
            "INSERT OR IGNORE INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at) VALUES (?, ?, 'passcode', ?, ?, '{}', ?)"
          )
          .run("id_owner_passcode", DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID, String(legacyPassHash.value), nowIso);
      }
    } catch {}
    try {
      const legacyPasskeys = sqliteDb.prepare("SELECT * FROM passkeys").all();
      for (const pk of legacyPasskeys) {
        sqliteDb
          .prepare(
            "INSERT OR IGNORE INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at) VALUES (?, ?, 'passkey', ?, '', ?, ?)"
          )
          .run(
            `id_pk_${pk.credential_id.slice(0, 32)}`,
            DEFAULT_OWNER_USER_ID,
            pk.credential_id,
            JSON.stringify({
              credentialId: pk.credential_id,
              userHandle: pk.user_handle,
              label: pk.label,
              publicKeySpki: pk.public_key_spki,
              algorithm: Number(pk.algorithm || -7),
              signCount: Number(pk.sign_count || 0),
              transports: JSON.parse(pk.transports_json || "[]"),
            }),
            pk.created_at || nowIso
          );
      }
    } catch {}
  };

  if (sqliteDb) ensureSqliteMultiTenantSchema();

  const ensureTenantSchema = async () => {
    if (!tenantDb || tenantDb.mode !== "postgres") return;
    await tenantDb.ensureSchema();
    const nowIso = new Date().toISOString();
    await tenantDb.exec(
      `INSERT INTO users (user_id, email, display_name, avatar_url, status, created_at, updated_at)
       VALUES (?, NULL, ?, '', 'active', ?, ?)
       ON CONFLICT (user_id) DO NOTHING`,
      [DEFAULT_OWNER_USER_ID, "Workspace Owner", nowIso, nowIso]
    );
    let packId = "sbi-po-2027";
    try {
      if (sqliteDb) {
        const metaPack = sqliteDb.prepare("SELECT value FROM workspace_meta WHERE key = 'activeDomainPackId'").get();
        if (metaPack?.value) packId = String(metaPack.value);
      }
    } catch {}
    await tenantDb.exec(
      `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, byok_key_enc, quota_policy_json, preferred_key_index, created_at, updated_at)
       VALUES (?, ?, ?, 'personal', ?, ?, '', '{}', 0, ?, ?)
       ON CONFLICT (workspace_id) DO NOTHING`,
      [DEFAULT_PERSONAL_WORKSPACE_ID, "personal", "Personal Workspace", DEFAULT_OWNER_USER_ID, packId, nowIso, nowIso]
    );
    await tenantDb.exec(
      `INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at)
       VALUES (?, ?, 'owner', '', ?)
       ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_OWNER_USER_ID, nowIso]
    );
  };

  const parseCredJson = raw => {
    if (raw && typeof raw === "object") return raw;
    try { return JSON.parse(String(raw || "{}")); } catch { return {}; }
  };

  const dbGet = async (sql, params = []) => {
    if (tenantDb) return tenantDb.queryOne(sql, params);
    return sqliteDb.prepare(sql).get(...params) || null;
  };
  const dbAll = async (sql, params = []) => {
    if (tenantDb) return tenantDb.query(sql, params);
    return sqliteDb.prepare(sql).all(...params);
  };
  const dbRun = async (sql, params = []) => {
    if (tenantDb) return tenantDb.exec(sql, params);
    const info = sqliteDb.prepare(sql).run(...params);
    return { changes: Number(info?.changes ?? 0) };
  };

  const getUserById = async userId => {
    const clean = sanitizeUserId(userId, "");
    if (!clean) return null;
    const row = await dbGet("SELECT * FROM users WHERE user_id = ?", [clean]);
    return row ? normalizeUserRecord(row) : null;
  };

  const getUserByEmail = async email => {
    const clean = String(email || "").trim().toLowerCase();
    if (!clean) return null;
    const row = await dbGet("SELECT * FROM users WHERE LOWER(email) = ?", [clean]);
    return row ? normalizeUserRecord(row) : null;
  };

  const listWorkspacesForUser = async userId => {
    const clean = sanitizeUserId(userId, "");
    if (!clean) return [];
    const rows = await dbAll(
      `SELECT w.*, m.role
       FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.workspace_id
       WHERE m.user_id = ?
       ORDER BY CASE WHEN w.workspace_id = 'default' THEN 0 WHEN w.kind = 'personal' THEN 1 ELSE 2 END, w.created_at ASC`,
      [clean]
    );
    return rows.map(r => normalizeWorkspaceRecord(r));
  };

  const getWorkspaceRecord = async workspaceId => {
    const clean = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const row = await dbGet("SELECT * FROM workspaces WHERE workspace_id = ?", [clean]);
    return row ? normalizeWorkspaceRecord(row) : null;
  };

  const getMemberRole = async (workspaceId, userId) => {
    const row = await dbGet(
      "SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
      [sanitizeTenantId(workspaceId), sanitizeUserId(userId)]
    );
    return row ? normalizeWorkspaceRole(row.role, "viewer") : "";
  };

  const ensurePersonalWorkspaceForUser = async (user, { preferDefaultIfUnclaimed = false } = {}) => {
    const nowIso = new Date().toISOString();
    const existing = await listWorkspacesForUser(user.userId);
    if (existing.length > 0) return existing[0];

    if (preferDefaultIfUnclaimed) {
      const defWs = await getWorkspaceRecord(DEFAULT_PERSONAL_WORKSPACE_ID);
      const hasPasscodeOwner = await dbGet(
        "SELECT identity_id FROM user_identities WHERE user_id = ? AND provider = 'passcode'",
        [DEFAULT_OWNER_USER_ID]
      );
      if (defWs && !hasPasscodeOwner && !String(process.env.WORKSPACE_AUTH_SECRET || "").trim()) {
        await dbRun(
          "INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at) VALUES (?, ?, 'owner', '', ?) ON CONFLICT(workspace_id, user_id) DO NOTHING",
          [DEFAULT_PERSONAL_WORKSPACE_ID, user.userId, nowIso]
        );
        return getWorkspaceRecord(DEFAULT_PERSONAL_WORKSPACE_ID);
      }
    }

    const wsId = sanitizeTenantId(`ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`);
    const baseName = user.displayName ? `${user.displayName.split(" ")[0]}'s Workspace` : "Personal Workspace";
    const slug = `${slugifyWorkspaceName(baseName, "personal")}-${wsId.slice(-6)}`;
    await dbRun(
      `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, byok_key_enc, quota_policy_json, preferred_key_index, created_at, updated_at)
       VALUES (?, ?, ?, 'personal', ?, 'sbi-po-2027', '', '{}', 0, ?, ?)`,
      [wsId, slug, baseName, user.userId, nowIso, nowIso]
    );
    await dbRun(
      "INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at) VALUES (?, ?, 'owner', '', ?)",
      [wsId, user.userId, nowIso]
    );
    return getWorkspaceRecord(wsId);
  };

  const issueUserSession = async ({
    userId,
    activeWorkspaceId,
    method = "passcode",
    label = "",
    userAgent = "",
  }) => {
    const nowMs = Date.now();
    const sid = randomTokenBase64Url(18);
    const expiresAtMs = nowMs + DEFAULT_SESSION_TTL_MS;
    const cleanUserId = sanitizeUserId(userId, DEFAULT_OWNER_USER_ID);
    const cleanWsId = sanitizeTenantId(activeWorkspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const cleanMethod = String(method || "passcode").slice(0, 32);
    const cleanLabel = String(label || "").slice(0, 64);

    await dbRun(
      `INSERT INTO user_sessions (sid, user_id, active_workspace_id, method, label, created_at_ms, expires_at_ms, revoked, user_agent, last_seen_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [sid, cleanUserId, cleanWsId, cleanMethod, cleanLabel, nowMs, expiresAtMs, String(userAgent || "").slice(0, 200), nowMs]
    );
    await dbRun("DELETE FROM user_sessions WHERE expires_at_ms < ?", [nowMs]);

    // Mirror into legacy `sessions` table for backward compatibility with existing helpers/tests
    if (sqliteDb && cleanUserId === DEFAULT_OWNER_USER_ID) {
      try {
        sqliteDb
          .prepare("INSERT OR REPLACE INTO sessions (id, method, label, expires_at_ms, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(sid, cleanMethod, cleanLabel, expiresAtMs, new Date(nowMs).toISOString());
      } catch {}
    }

    const token = await createSignedSessionToken(
      {
        sid,
        sub: cleanUserId,
        userId: cleanUserId,
        activeWorkspaceId: cleanWsId,
        method: cleanMethod,
        label: cleanLabel,
      },
      await Promise.resolve(getSigningSecret()),
      DEFAULT_SESSION_TTL_MS,
      nowMs
    );

    const user = await getUserById(cleanUserId);
    const workspaces = await listWorkspacesForUser(cleanUserId);
    const activeWorkspace = workspaces.find(w => w.workspaceId === cleanWsId) || workspaces[0] || null;

    return {
      sid,
      token,
      method: cleanMethod,
      expiresAtMs,
      user,
      activeWorkspace,
      workspaces,
    };
  };

  const resolveCookieSession = async (cookieToken = "", requestedWorkspaceId = "") => {
    const tok = String(cookieToken || "").trim();
    if (!tok) return { ok: false, status: 401, error: "Authentication required." };
    const secret = await Promise.resolve(getSigningSecret());
    const ver = await verifySignedSessionToken(tok, secret);
    if (!ver.ok || !ver.payload?.sid) {
      return { ok: false, status: 401, error: "Session expired or invalid." };
    }

    const nowMs = Date.now();
    let sess = await dbGet(
      "SELECT * FROM user_sessions WHERE sid = ? AND revoked = 0 AND expires_at_ms >= ?",
      [ver.payload.sid, nowMs]
    );

    // Fallback check against legacy `sessions` table (e.g. sessions created prior to migration)
    if (!sess && sqliteDb) {
      const legacy = sqliteDb
        .prepare("SELECT id, method, label, expires_at_ms FROM sessions WHERE id = ? AND expires_at_ms >= ?")
        .get(ver.payload.sid, nowMs);
      if (legacy) {
        sess = {
          sid: legacy.id,
          user_id: DEFAULT_OWNER_USER_ID,
          active_workspace_id: DEFAULT_PERSONAL_WORKSPACE_ID,
          method: legacy.method,
          label: legacy.label,
          expires_at_ms: legacy.expires_at_ms,
        };
      }
    }

    if (!sess) {
      return { ok: false, status: 401, error: "Session revoked or expired." };
    }

    const user = await getUserById(sess.user_id);
    if (!user || user.status === "disabled") {
      return { ok: false, status: 403, error: "User account is disabled." };
    }

    const targetWsId = requestedWorkspaceId
      ? sanitizeTenantId(requestedWorkspaceId)
      : sanitizeTenantId(sess.active_workspace_id, DEFAULT_PERSONAL_WORKSPACE_ID);

    const role = await getMemberRole(targetWsId, user.userId);
    if (!role) {
      return { ok: false, status: 403, error: `Access denied for workspace "${targetWsId}".` };
    }

    const workspaces = await listWorkspacesForUser(user.userId);
    const activeWorkspace = workspaces.find(w => w.workspaceId === targetWsId) || {
      ...(await getWorkspaceRecord(targetWsId)),
      role,
    };

    return {
      ok: true,
      mode: "cookie",
      sessionId: sess.sid,
      method: sess.method,
      expiresAtMs: Number(sess.expires_at_ms),
      user,
      userId: user.userId,
      workspaceId: targetWsId,
      role,
      activeWorkspace,
      workspaces,
    };
  };

  const revokeSession = async (cookieToken = "") => {
    const tok = String(cookieToken || "").trim();
    if (!tok) return;
    const ver = await verifySignedSessionToken(tok, await Promise.resolve(getSigningSecret()));
    if (ver.ok && ver.payload?.sid) {
      await dbRun("UPDATE user_sessions SET revoked = 1 WHERE sid = ?", [ver.payload.sid]);
      if (sqliteDb) {
        try { sqliteDb.prepare("DELETE FROM sessions WHERE id = ?").run(ver.payload.sid); } catch {}
      }
    }
  };

  const needsInitialBootstrap = async () => {
    const hasEnvSecret = Boolean(String(process.env.WORKSPACE_AUTH_SECRET || "").trim());
    if (hasEnvSecret) return false;
    const anyCred = await dbGet(
      "SELECT identity_id FROM user_identities WHERE provider IN ('passcode', 'firebase', 'passkey') LIMIT 1"
    );
    return !anyCred;
  };

  const bootstrapInitialOwner = async ({ passcode = "", email = "", displayName = "", label = "Initial Browser" } = {}) => {
    if (!(await needsInitialBootstrap())) {
      return { ok: false, status: 409, error: "Workspace is already initialized." };
    }
    const cleanPass = String(passcode || "");
    if (cleanPass.length < 6) {
      return { ok: false, status: 400, error: "Passcode must be at least 6 characters." };
    }
    const cleanEmail = String(email || "").trim().toLowerCase() || null;
    const cleanName = String(displayName || "").trim() || (cleanEmail ? cleanEmail.split("@")[0] : "Workspace Owner");
    const nowIso = new Date().toISOString();
    const passHash = await hashPasscode(cleanPass);

    await dbRun(
      "UPDATE users SET email = COALESCE(?, email), display_name = ?, updated_at = ? WHERE user_id = ?",
      [cleanEmail, cleanName, nowIso, DEFAULT_OWNER_USER_ID]
    );
    await dbRun(
      `INSERT INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at)
       VALUES (?, ?, 'passcode', ?, ?, '{}', ?)
       ON CONFLICT(provider, subject) DO UPDATE SET secret_hash=excluded.secret_hash`,
      [`id_pass_${DEFAULT_OWNER_USER_ID}`, DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID, passHash, nowIso]
    );
    if (sqliteDb) {
      try {
        sqliteDb
          .prepare("INSERT OR REPLACE INTO workspace_meta (key, value, updated_at) VALUES ('passcodeHash', ?, ?)")
          .run(passHash, nowIso);
      } catch {}
    }

    const session = await issueUserSession({
      userId: DEFAULT_OWNER_USER_ID,
      activeWorkspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
      method: "passcode",
      label,
    });
    return { ok: true, status: 201, session };
  };

  const authenticateWithPasscode = async ({ passcode = "", email = "", label = "Browser Session" } = {}) => {
    const cleanPass = String(passcode || "");
    const cleanEmail = String(email || "").trim().toLowerCase();
    const envSecret = String(process.env.WORKSPACE_AUTH_SECRET || "").trim();

    if (cleanEmail) {
      const user = await getUserByEmail(cleanEmail);
      if (!user) {
        return { ok: false, status: 401, error: "Invalid email or passcode." };
      }
      const ident = await dbGet(
        "SELECT secret_hash FROM user_identities WHERE user_id = ? AND provider = 'passcode'",
        [user.userId]
      );
      let valid = false;
      if (ident?.secret_hash) {
        valid = await verifyPasscodeHash(cleanPass, ident.secret_hash);
      } else if (user.userId === DEFAULT_OWNER_USER_ID && envSecret) {
        valid = await constantTimeEqual(cleanPass, envSecret);
      }
      if (!valid) return { ok: false, status: 401, error: "Invalid email or passcode." };

      const wsList = await listWorkspacesForUser(user.userId);
      const targetWs = wsList[0] || (await ensurePersonalWorkspaceForUser(user));
      const session = await issueUserSession({
        userId: user.userId,
        activeWorkspaceId: targetWs.workspaceId,
        method: "passcode",
        label,
      });
      return { ok: true, status: 200, session };
    }

    // Legacy passcode login without email -> checks owner/default passcode or WORKSPACE_AUTH_SECRET
    const ownerIdent = await dbGet(
      "SELECT secret_hash FROM user_identities WHERE user_id = ? AND provider = 'passcode'",
      [DEFAULT_OWNER_USER_ID]
    );
    let legacyHash = ownerIdent?.secret_hash || "";
    if (!legacyHash && sqliteDb) {
      try {
        legacyHash = sqliteDb.prepare("SELECT value FROM workspace_meta WHERE key = 'passcodeHash'").get()?.value || "";
      } catch {}
    }

    if (!envSecret && !legacyHash) {
      return { ok: false, status: 400, needsBootstrap: true, error: "Claim your initial workspace passcode first." };
    }
    const valid = envSecret ? await constantTimeEqual(cleanPass, envSecret) : await verifyPasscodeHash(cleanPass, legacyHash);
    if (!valid) return { ok: false, status: 401, error: "Incorrect workspace passcode." };

    const session = await issueUserSession({
      userId: DEFAULT_OWNER_USER_ID,
      activeWorkspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
      method: "passcode",
      label,
    });
    return { ok: true, status: 200, session };
  };

  const setUserPasscode = async ({ userId, passcode = "" }) => {
    const cleanPass = String(passcode || "");
    if (cleanPass.length < 6) return { ok: false, status: 400, error: "Passcode must be at least 6 characters." };
    const cleanUserId = sanitizeUserId(userId, "");
    if (!cleanUserId) return { ok: false, status: 400, error: "Invalid userId." };
    const passHash = await hashPasscode(cleanPass);
    const nowIso = new Date().toISOString();
    await dbRun(
      `INSERT INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at)
       VALUES (?, ?, 'passcode', ?, ?, '{}', ?)
       ON CONFLICT(provider, subject) DO UPDATE SET secret_hash=excluded.secret_hash`,
      [`id_pass_${cleanUserId}`, cleanUserId, cleanUserId, passHash, nowIso]
    );
    return { ok: true };
  };

  const authenticateWithFirebase = async ({ idToken = "", displayName = "", label = "Firebase Auth" } = {}) => {
    const verifier = typeof verifyFirebaseTokenFn === "function" ? verifyFirebaseTokenFn : verifyFirebaseIdToken;
    const ver = await verifier(idToken, { projectId: firebaseProjectId, fetchImpl });
    if (!ver.ok) {
      return { ok: false, status: 401, error: ver.error || "Firebase verification failed." };
    }

    const nowIso = new Date().toISOString();
    const uid = String(ver.uid).trim();
    const email = String(ver.email || "").trim().toLowerCase() || null;
    const name = String(ver.name || displayName || (email ? email.split("@")[0] : "Member")).trim().slice(0, 120);
    const avatarUrl = String(ver.picture || "").trim().slice(0, 500);

    let ident = await dbGet(
      "SELECT user_id FROM user_identities WHERE provider = 'firebase' AND subject = ?",
      [uid]
    );
    let user = ident ? await getUserById(ident.user_id) : null;

    if (!user && email) {
      user = await getUserByEmail(email);
    }

    if (!user) {
      const hasAnyFirebaseOrPasscode = await dbGet(
        "SELECT identity_id FROM user_identities WHERE provider IN ('firebase', 'passcode') LIMIT 1"
      );
      if (!hasAnyFirebaseOrPasscode && !String(process.env.WORKSPACE_AUTH_SECRET || "").trim()) {
        // First user claiming an uninitialized server binds to the default owner account
        user = await getUserById(DEFAULT_OWNER_USER_ID);
        await dbRun(
          "UPDATE users SET email = COALESCE(?, email), display_name = ?, avatar_url = ?, updated_at = ? WHERE user_id = ?",
          [email, name, avatarUrl, nowIso, DEFAULT_OWNER_USER_ID]
        );
        user = await getUserById(DEFAULT_OWNER_USER_ID);
      } else {
        const newUserId = sanitizeUserId(`usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`);
        await dbRun(
          "INSERT INTO users (user_id, email, display_name, avatar_url, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
          [newUserId, email, name, avatarUrl, nowIso, nowIso]
        );
        user = await getUserById(newUserId);
      }
    } else {
      await dbRun(
        "UPDATE users SET email = COALESCE(email, ?), display_name = CASE WHEN display_name = '' OR display_name = 'Workspace Owner' THEN ? ELSE display_name END, avatar_url = CASE WHEN ? != '' THEN ? ELSE avatar_url END, updated_at = ? WHERE user_id = ?",
        [email, name, avatarUrl, avatarUrl, nowIso, user.userId]
      );
      user = await getUserById(user.userId);
    }

    await dbRun(
      `INSERT INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at)
       VALUES (?, ?, 'firebase', ?, '', ?, ?)
       ON CONFLICT(provider, subject) DO UPDATE SET user_id=excluded.user_id, credential_json=excluded.credential_json`,
      [
        `id_fb_${sha256Hex(uid).slice(0, 24)}`,
        user.userId,
        uid,
        JSON.stringify({ email, emailVerified: Boolean(ver.emailVerified) }),
        nowIso,
      ]
    );

    const primaryWs = await ensurePersonalWorkspaceForUser(user, { preferDefaultIfUnclaimed: true });

    // Auto-accept pending email-verified workspace invites matching this email
    if (email && ver.emailVerified) {
      const pendingInvites = await dbAll(
        "SELECT * FROM workspace_invites WHERE LOWER(email) = ? AND status = 'pending' AND expires_at_ms >= ?",
        [email, Date.now()]
      );
      for (const inv of pendingInvites) {
        await dbRun(
          "INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace_id, user_id) DO NOTHING",
          [inv.workspace_id, user.userId, normalizeWorkspaceRole(inv.role, "member"), inv.invited_by || "", nowIso]
        );
        await dbRun("UPDATE workspace_invites SET status = 'accepted' WHERE invite_id = ?", [inv.invite_id]);
      }
    }

    const session = await issueUserSession({
      userId: user.userId,
      activeWorkspaceId: primaryWs.workspaceId,
      method: "firebase",
      label,
    });
    return { ok: true, status: 200, session };
  };

  // ---------------------------------------------------------------------------
  // Per-User WebAuthn Passkeys
  // ---------------------------------------------------------------------------
  const listPasskeysForUser = async userId => {
    const cleanUserId = sanitizeUserId(userId, "");
    const rows = cleanUserId
      ? await dbAll(
          "SELECT subject, credential_json, created_at FROM user_identities WHERE user_id = ? AND provider = 'passkey' ORDER BY created_at DESC",
          [cleanUserId]
        )
      : await dbAll(
          "SELECT subject, credential_json, created_at FROM user_identities WHERE provider = 'passkey' ORDER BY created_at DESC"
        );
    return rows.map(r => {
      const cred = parseCredJson(r.credential_json);
      return {
        id: r.subject,
        label: cred.label || "Passkey Device",
        algorithm: Number(cred.algorithm || -7),
        createdAt: r.created_at,
      };
    });
  };

  const countAllPasskeys = async () => {
    const row = await dbGet("SELECT COUNT(*) AS cnt FROM user_identities WHERE provider = 'passkey'");
    return Number(row?.cnt || 0);
  };

  const getPasskeyLoginAllowList = async (email = "") => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    let rows;
    if (cleanEmail) {
      const u = await getUserByEmail(cleanEmail);
      rows = u
        ? await dbAll(
            "SELECT subject, credential_json FROM user_identities WHERE user_id = ? AND provider = 'passkey'",
            [u.userId]
          )
        : [];
    } else {
      rows = await dbAll("SELECT subject, credential_json FROM user_identities WHERE provider = 'passkey'");
    }
    return rows.map(r => {
      const cred = parseCredJson(r.credential_json);
      return {
        id: r.subject,
        type: "public-key",
        transports: Array.isArray(cred.transports) ? cred.transports : [],
      };
    });
  };

  const verifyAndLoginPasskey = async ({
    credentialId,
    challenge,
    response,
    expectedOrigins,
    expectedRpIds,
  }) => {
    const row = await dbGet(
      "SELECT * FROM user_identities WHERE provider = 'passkey' AND subject = ?",
      [credentialId]
    );
    if (!row) {
      return { ok: false, status: 401, error: "Passkey credential not registered." };
    }
    const cred = parseCredJson(row.credential_json);

    const ver = await verifyPasskeyAssertionResponse({
      clientDataJSONB64U: response?.clientDataJSON,
      authenticatorDataB64U: response?.authenticatorData,
      signatureB64U: response?.signature,
      expectedChallenge: challenge,
      expectedOrigins,
      expectedRpIds,
      publicKeySpki: cred.publicKeySpki,
      algorithm: Number(cred.algorithm || -7),
      previousSignCount: Number(cred.signCount || 0),
    });
    if (!ver.ok) {
      return { ok: false, status: 401, error: ver.error || "Passkey verification failed." };
    }

    cred.signCount = ver.signCount;
    await dbRun(
      "UPDATE user_identities SET credential_json = ? WHERE identity_id = ?",
      [JSON.stringify(cred), row.identity_id]
    );
    if (sqliteDb) {
      try {
        sqliteDb.prepare("UPDATE passkeys SET sign_count = ? WHERE credential_id = ?").run(ver.signCount, credentialId);
      } catch {}
    }

    const user = await getUserById(row.user_id);
    if (!user || user.status === "disabled") {
      return { ok: false, status: 403, error: "User account is disabled." };
    }
    const primaryWs = await ensurePersonalWorkspaceForUser(user);
    const session = await issueUserSession({
      userId: user.userId,
      activeWorkspaceId: primaryWs.workspaceId,
      method: "passkey",
      label: cred.label || "Passkey",
    });
    return { ok: true, status: 200, session };
  };

  const registerPasskeyForUser = async ({
    userId,
    userHandle,
    label = "Passkey Device",
    challenge,
    response,
    expectedOrigins,
    expectedRpIds,
  }) => {
    const cleanUserId = sanitizeUserId(userId, DEFAULT_OWNER_USER_ID);
    const ver = await verifyPasskeyRegistrationResponse({
      clientDataJSONB64U: response?.clientDataJSON,
      attestationObjectB64U: response?.attestationObject,
      expectedChallenge: challenge,
      expectedOrigins,
      expectedRpIds,
    });
    if (!ver.ok) {
      return { ok: false, status: 400, error: ver.error || "Passkey registration failed." };
    }
    const nowIso = new Date().toISOString();
    const cleanLabel = String(label || "Passkey Device").trim().slice(0, 64) || "Passkey Device";
    const transports = Array.isArray(response?.transports) ? response.transports : [];
    const credObj = {
      credentialId: ver.credentialId,
      userHandle,
      label: cleanLabel,
      publicKeySpki: ver.publicKeySpki,
      algorithm: ver.algorithm,
      signCount: ver.signCount,
      transports,
    };
    await dbRun(
      `INSERT INTO user_identities (identity_id, user_id, provider, subject, secret_hash, credential_json, created_at)
       VALUES (?, ?, 'passkey', ?, '', ?, ?)`,
      [`id_pk_${sha256Hex(ver.credentialId).slice(0, 24)}`, cleanUserId, ver.credentialId, JSON.stringify(credObj), nowIso]
    );
    if (sqliteDb && cleanUserId === DEFAULT_OWNER_USER_ID) {
      try {
        sqliteDb
          .prepare(
            "INSERT OR IGNORE INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .run(ver.credentialId, userHandle, cleanLabel, ver.publicKeySpki, ver.algorithm, ver.signCount, JSON.stringify(transports), nowIso);
      } catch {}
    }
    return {
      ok: true,
      passkey: {
        id: ver.credentialId,
        label: cleanLabel,
        algorithm: ver.algorithm,
        createdAt: nowIso,
      },
    };
  };

  const deletePasskeyForUser = async (userId, credentialId) => {
    const cleanUserId = sanitizeUserId(userId, "");
    const cleanCredId = String(credentialId || "").trim();
    const res = await dbRun(
      "DELETE FROM user_identities WHERE user_id = ? AND provider = 'passkey' AND subject = ?",
      [cleanUserId, cleanCredId]
    );
    if (sqliteDb && res.changes > 0) {
      try { sqliteDb.prepare("DELETE FROM passkeys WHERE credential_id = ?").run(cleanCredId); } catch {}
    }
    return { ok: true, deleted: res.changes > 0 };
  };

  // ---------------------------------------------------------------------------
  // Workspaces, Team Members & RBAC Invites
  // ---------------------------------------------------------------------------
  const createWorkspace = async ({ userId, name = "", kind = "team", activeDomainPackId = "sbi-po-2027" }) => {
    const cleanName = String(name || "").trim().slice(0, 80);
    if (!cleanName) return { ok: false, status: 400, error: "Workspace name is required." };
    const cleanUserId = sanitizeUserId(userId, "");
    if (!cleanUserId) return { ok: false, status: 400, error: "Invalid userId." };
    const wsKind = normalizeWorkspaceKind(kind, "team");
    const wsId = sanitizeTenantId(`ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`);
    const slug = `${slugifyWorkspaceName(cleanName, "team")}-${wsId.slice(-6)}`;
    const nowIso = new Date().toISOString();

    await dbRun(
      `INSERT INTO workspaces (workspace_id, slug, name, kind, owner_user_id, active_domain_pack_id, byok_key_enc, quota_policy_json, preferred_key_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '', '{}', 0, ?, ?)`,
      [wsId, slug, cleanName, wsKind, cleanUserId, String(activeDomainPackId || "sbi-po-2027").trim(), nowIso, nowIso]
    );
    await dbRun(
      "INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at) VALUES (?, ?, 'owner', '', ?)",
      [wsId, cleanUserId, nowIso]
    );
    const workspace = await getWorkspaceRecord(wsId);
    return {
      ok: true,
      workspace: { ...workspace, role: "owner" },
    };
  };

  const switchActiveWorkspace = async ({ sessionId, userId, workspaceId }) => {
    const targetWs = sanitizeTenantId(workspaceId, "");
    if (!targetWs) return { ok: false, status: 400, error: "workspaceId is required." };
    const role = await getMemberRole(targetWs, userId);
    if (!role) return { ok: false, status: 403, error: "You are not a member of that workspace." };
    if (sessionId) {
      await dbRun(
        "UPDATE user_sessions SET active_workspace_id = ?, last_seen_at_ms = ? WHERE sid = ? AND user_id = ?",
        [targetWs, Date.now(), sessionId, userId]
      );
    }
    const ws = await getWorkspaceRecord(targetWs);
    return { ok: true, activeWorkspace: { ...ws, role }, role };
  };

  const listMembers = async workspaceId => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const rows = await dbAll(
      `SELECT m.workspace_id, m.user_id, m.role, m.invited_by, m.joined_at, u.email, u.display_name, u.avatar_url
       FROM workspace_members m
       JOIN users u ON u.user_id = m.user_id
       WHERE m.workspace_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, m.joined_at ASC`,
      [cleanWs]
    );
    return rows.map(r => normalizeWorkspaceMemberRecord(r));
  };

  const listInvites = async workspaceId => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const nowMs = Date.now();
    const rows = await dbAll(
      "SELECT invite_id, workspace_id, email, role, invited_by, status, expires_at_ms, created_at FROM workspace_invites WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 40",
      [cleanWs]
    );
    return rows.map(r => normalizeWorkspaceInviteRecord(r, nowMs));
  };

  const createInvite = async ({ workspaceId, actorUserId, actorRole, email = "", role = "member", ttlDays = 7 }) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { ok: false, status: 400, error: "Valid invite email is required." };
    }
    const targetRole = normalizeWorkspaceRole(role, "member");
    if (!canAssignRole(actorRole, targetRole) || targetRole === "owner") {
      return { ok: false, status: 403, error: `Role "${actorRole}" cannot invite a member as "${targetRole}".` };
    }
    const ws = await getWorkspaceRecord(cleanWs);
    if (!ws) return { ok: false, status: 404, error: "Workspace not found." };

    const plainToken = `wsinv_${randomTokenBase64Url(24)}`;
    const tokenHash = sha256Hex(plainToken);
    const inviteId = `inv_${randomTokenBase64Url(10)}`;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + Math.max(1, Math.min(30, Number(ttlDays) || 7)) * 86_400_000;

    await dbRun(
      `INSERT INTO workspace_invites (invite_id, workspace_id, email, role, invited_by, token_hash, status, expires_at_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [inviteId, cleanWs, cleanEmail, targetRole, sanitizeUserId(actorUserId), tokenHash, expiresAtMs, nowIso]
    );

    const invite = normalizeWorkspaceInviteRecord(
      { invite_id: inviteId, workspace_id: cleanWs, email: cleanEmail, role: targetRole, invited_by: actorUserId, status: "pending", expires_at_ms: expiresAtMs, created_at: nowIso },
      nowMs
    );
    return { ok: true, invite, inviteToken: plainToken };
  };

  const revokeInvite = async ({ workspaceId, inviteId }) => {
    const res = await dbRun(
      "UPDATE workspace_invites SET status = 'revoked' WHERE workspace_id = ? AND invite_id = ? AND status = 'pending'",
      [sanitizeTenantId(workspaceId), String(inviteId || "").trim()]
    );
    return { ok: res.changes > 0, revoked: res.changes > 0 };
  };

  const acceptInvite = async ({ userId, userEmail = "", token = "" }) => {
    const cleanTok = String(token || "").trim();
    if (!cleanTok) return { ok: false, status: 400, error: "Invite token is required." };
    const tokenHash = sha256Hex(cleanTok);
    const nowMs = Date.now();
    const inv = await dbGet(
      "SELECT * FROM workspace_invites WHERE token_hash = ? AND status = 'pending'",
      [tokenHash]
    );
    if (!inv) return { ok: false, status: 404, error: "Invite not found or already used." };
    if (Number(inv.expires_at_ms) < nowMs) {
      await dbRun("UPDATE workspace_invites SET status = 'expired' WHERE invite_id = ?", [inv.invite_id]);
      return { ok: false, status: 410, error: "Invite has expired." };
    }
    if (userEmail && inv.email && String(userEmail).toLowerCase() !== String(inv.email).toLowerCase()) {
      return { ok: false, status: 403, error: `Invite is restricted to ${inv.email}.` };
    }
    const nowIso = new Date(nowMs).toISOString();
    const role = normalizeWorkspaceRole(inv.role, "member");
    await dbRun(
      `INSERT INTO workspace_members (workspace_id, user_id, role, invited_by, joined_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, user_id) DO UPDATE SET role=excluded.role`,
      [inv.workspace_id, sanitizeUserId(userId), role, inv.invited_by || "", nowIso]
    );
    await dbRun("UPDATE workspace_invites SET status = 'accepted' WHERE invite_id = ?", [inv.invite_id]);
    const workspace = await getWorkspaceRecord(inv.workspace_id);
    return { ok: true, workspace: { ...workspace, role }, role };
  };

  const updateMemberRole = async ({ workspaceId, actorRole, targetUserId, nextRole }) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const targetId = sanitizeUserId(targetUserId);
    const desiredRole = normalizeWorkspaceRole(nextRole, "");
    if (!desiredRole) return { ok: false, status: 400, error: "Invalid role." };
    if (!canAssignRole(actorRole, desiredRole)) {
      return { ok: false, status: 403, error: `Role "${actorRole}" cannot assign "${desiredRole}".` };
    }
    const currentRole = await getMemberRole(cleanWs, targetId);
    if (!currentRole) return { ok: false, status: 404, error: "Member not found." };
    if (currentRole === "owner" && actorRole !== "owner") {
      return { ok: false, status: 403, error: "Only a workspace owner can change an owner's role." };
    }
    if (currentRole === "owner" && desiredRole !== "owner") {
      const owners = await dbAll(
        "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND role = 'owner'",
        [cleanWs]
      );
      if (owners.length <= 1) {
        return { ok: false, status: 409, error: "Workspace must retain at least one owner." };
      }
    }
    await dbRun(
      "UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?",
      [desiredRole, cleanWs, targetId]
    );
    return { ok: true, members: await listMembers(cleanWs) };
  };

  const removeMember = async ({ workspaceId, actorUserId, actorRole, targetUserId }) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const targetId = sanitizeUserId(targetUserId);
    const targetRole = await getMemberRole(cleanWs, targetId);
    if (!targetRole) return { ok: false, status: 404, error: "Member not found." };
    if (targetId !== actorUserId && !hasMinimumRole(actorRole, "admin")) {
      return { ok: false, status: 403, error: "Admin or owner role required to remove members." };
    }
    if (targetRole === "owner") {
      const owners = await dbAll(
        "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND role = 'owner'",
        [cleanWs]
      );
      if (owners.length <= 1) {
        return { ok: false, status: 409, error: "Cannot remove the last workspace owner." };
      }
      if (actorRole !== "owner" && targetId !== actorUserId) {
        return { ok: false, status: 403, error: "Only an owner can remove another owner." };
      }
    }
    await dbRun(
      "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
      [cleanWs, targetId]
    );
    return { ok: true, members: await listMembers(cleanWs) };
  };

  // ---------------------------------------------------------------------------
  // Per-Workspace Encrypted BYOK Gemini Keys & Quota Policies
  // ---------------------------------------------------------------------------
  const resolveWorkspaceSealSecret = async workspaceId => {
    const master = String(
      (typeof getMasterSealKey === "function" ? await Promise.resolve(getMasterSealKey()) : getMasterSealKey) ||
      (typeof getSigningSecret === "function" ? await Promise.resolve(getSigningSecret()) : "")
    ).trim();
    const safeMaster = Buffer.isBuffer(master) ? master.toString("base64") : String(master || "ephemeral-dev-key");
    return deriveWorkspaceSealKeyHex(safeMaster, workspaceId);
  };

  const setWorkspaceByokKey = async ({ workspaceId, apiKey = "" }) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const cleanKey = String(apiKey || "").trim();
    const nowIso = new Date().toISOString();
    if (!cleanKey) {
      await dbRun("UPDATE workspaces SET byok_key_enc = '', updated_at = ? WHERE workspace_id = ?", [nowIso, cleanWs]);
      return { ok: true, hasByok: false };
    }
    const sealHex = await resolveWorkspaceSealSecret(cleanWs);
    const sealed = await encryptSecretPayloadAsync({ apiKey: cleanKey }, sealHex);
    await dbRun("UPDATE workspaces SET byok_key_enc = ?, updated_at = ? WHERE workspace_id = ?", [sealed, nowIso, cleanWs]);
    return { ok: true, hasByok: true };
  };

  const getWorkspaceByokKey = async workspaceId => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const row = await dbGet("SELECT byok_key_enc FROM workspaces WHERE workspace_id = ?", [cleanWs]);
    const raw = String(row?.byok_key_enc || "").trim();
    if (!raw || !isEncryptedSecretEnvelope(raw)) return "";
    try {
      const sealHex = await resolveWorkspaceSealSecret(cleanWs);
      const dec = await decryptSecretPayloadAsync(raw, sealHex);
      return String(dec?.apiKey || "").trim();
    } catch {
      return "";
    }
  };

  const updateWorkspaceQuotaPolicy = async ({ workspaceId, quotaPolicy = {} }) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const policy = normalizeTenantQuotaPolicy(quotaPolicy);
    const nowIso = new Date().toISOString();
    await dbRun(
      "UPDATE workspaces SET quota_policy_json = ?, updated_at = ? WHERE workspace_id = ?",
      [JSON.stringify(policy), nowIso, cleanWs]
    );
    return { ok: true, quotaPolicy: policy };
  };

  const updateWorkspacePreferredKeyIndex = async (workspaceId, preferredKeyIndex = 0) => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const idx = Math.max(0, Number.parseInt(String(preferredKeyIndex || 0), 10) || 0);
    await dbRun(
      "UPDATE workspaces SET preferred_key_index = ?, updated_at = ? WHERE workspace_id = ?",
      [idx, new Date().toISOString(), cleanWs]
    );
    return idx;
  };

  const getWorkspacePreferredKeyIndex = async workspaceId => {
    const cleanWs = sanitizeTenantId(workspaceId);
    const row = await dbGet("SELECT preferred_key_index FROM workspaces WHERE workspace_id = ?", [cleanWs]);
    return Math.max(0, Number(row?.preferred_key_index || 0) || 0);
  };

  return {
    firebaseProjectId,
    ensureTenantSchema,
    needsInitialBootstrap,
    bootstrapInitialOwner,
    authenticateWithPasscode,
    authenticateWithFirebase,
    setUserPasscode,
    issueUserSession,
    resolveCookieSession,
    revokeSession,
    getUserById,
    getUserByEmail,
    getWorkspaceRecord,
    listWorkspacesForUser,
    getMemberRole,
    createWorkspace,
    switchActiveWorkspace,
    listMembers,
    listInvites,
    createInvite,
    revokeInvite,
    acceptInvite,
    updateMemberRole,
    removeMember,
    listPasskeysForUser,
    countAllPasskeys,
    getPasskeyLoginAllowList,
    verifyAndLoginPasskey,
    registerPasskeyForUser,
    deletePasskeyForUser,
    setWorkspaceByokKey,
    getWorkspaceByokKey,
    updateWorkspaceQuotaPolicy,
    updateWorkspacePreferredKeyIndex,
    getWorkspacePreferredKeyIndex,
    resolveWorkspaceSealSecret,
  };
}
