import crypto from 'node:crypto';
import {
  buildProviderAuthorizeUrl,
  getCuratedDirectorySpec,
  getCuratedProviderEnvStatus,
} from './web/lib/mcp-directory-core.mjs';
import { verifyCookieRequestOrigin } from './web/lib/duet-core.mjs';
import { WORKSPACE_OAUTH_SCOPES } from './web/lib/workspace-core.mjs';

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_OAUTH_STATES = 1000;
const NOTION_API_VERSION = '2022-06-28';

const globalStore = globalThis;
const pendingOAuthStates = (globalStore.__aiKbMcpOAuthStates ??= new Map());
let oauthCoordinator = null;
let oauthTenantDb = null;

export function configureOAuthStateStore({ coordinator = null, tenantDb = null } = {}) {
  oauthCoordinator = coordinator || null;
  oauthTenantDb = tenantDb || null;
}

export function configureOAuthStateCoordinator(coordinator = null) {
  oauthCoordinator = coordinator || null;
}

function sha256Hex(value = '') {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function getOAuthAppUrl(env = process.env) {
  const raw = String(env?.APP_URL || '').trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  const port = Number(env?.PORT) || 3000;
  return `http://localhost:${port}`;
}

export function getOAuthRedirectUri(env = process.env, callbackPath = '/auth/callback') {
  return `${getOAuthAppUrl(env)}${callbackPath}`;
}

export function buildOAuthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/auth/callback',
    maxAge: OAUTH_STATE_TTL_MS,
  };
}

export function isAllowedOAuthMutationOrigin(req, env = process.env) {
  const appUrl = getOAuthAppUrl(env);
  let expectedOrigin = '';
  try {
    expectedOrigin = new URL(appUrl).origin;
  } catch {}
  const host = String(req.get?.('x-forwarded-host') || req.get?.('host') || 'localhost:3000');
  const proto = req.secure || req.get?.('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const allowed = [
    ...(expectedOrigin ? [expectedOrigin] : []),
    `${proto}://${host}`,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const originHdr = String(req.get?.('origin') || req.headers?.origin || '').trim();
  if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+$/i.test(originHdr)) {
    allowed.push(originHdr);
  }
  return verifyCookieRequestOrigin(req.headers || {}, allowed);
}

function pruneLocalOAuthStates(nowMs = Date.now()) {
  for (const [key, entry] of pendingOAuthStates.entries()) {
    if (!entry || entry.expiresAt <= nowMs) {
      pendingOAuthStates.delete(key);
    }
  }
  while (pendingOAuthStates.size >= MAX_PENDING_OAUTH_STATES) {
    const oldestKey = pendingOAuthStates.keys().next().value;
    if (!oldestKey) break;
    pendingOAuthStates.delete(oldestKey);
  }
}

export function createOAuthStateEntry(meta = {}, nowMs = Date.now()) {
  pruneLocalOAuthStates(nowMs);
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const record = {
    ...meta,
    nonceHash: sha256Hex(nonce),
    expiresAt: nowMs + OAUTH_STATE_TTL_MS,
  };
  pendingOAuthStates.set(state, record);
  return { state, nonce };
}

export async function createOAuthStateEntryAsync(
  meta = {},
  nowMs = Date.now(),
  { coordinator = oauthCoordinator, tenantDb = oauthTenantDb } = {}
) {
  const { state, nonce } = createOAuthStateEntry(meta, nowMs);
  const record = pendingOAuthStates.get(state);
  const useRedis = Boolean(coordinator && (coordinator.isRemoteEnabled?.() || coordinator.isDistributed) && typeof coordinator.setEx === 'function');
  const usePg = Boolean(tenantDb && tenantDb.mode === 'postgres');
  let persistedRemotely = false;
  if (useRedis) {
    try {
      await coordinator.setEx(`oauth_state:${state}`, JSON.stringify(record), OAUTH_STATE_TTL_MS);
      persistedRemotely = true;
    } catch {}
  }
  if (usePg) {
    try {
      await tenantDb.exec('DELETE FROM oauth_states WHERE expires_at_ms < ?', [nowMs]);
      await tenantDb.exec(
        `INSERT INTO oauth_states (state, nonce_hash, kind, provider_id, slot, pack_id, workspace_id, meta_json, expires_at_ms, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (state) DO UPDATE SET nonce_hash = excluded.nonce_hash, expires_at_ms = excluded.expires_at_ms`,
        [
          state,
          record.nonceHash,
          String(meta.kind || 'curated_mcp'),
          String(meta.providerId || ''),
          String(meta.slot || ''),
          String(meta.packId || ''),
          String(meta.workspaceId || 'default'),
          JSON.stringify(record),
          record.expiresAt,
          nowMs,
        ]
      );
      persistedRemotely = true;
    } catch {}
  }
  if (persistedRemotely) {
    pendingOAuthStates.delete(state);
  }
  return { state, nonce };
}

export function createProviderOAuthState(providerId = '', nowMs = Date.now(), { workspaceId = 'default' } = {}) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) throw new Error(`Unknown OAuth provider "${providerId}".`);
  const { state, nonce } = createOAuthStateEntry(
    { kind: 'curated_mcp', providerId: spec.providerId, workspaceId: String(workspaceId || 'default').trim() || 'default' },
    nowMs
  );
  return { state, nonce, providerId: spec.providerId };
}

export async function createProviderOAuthStateAsync(
  providerId = '',
  nowMs = Date.now(),
  { workspaceId = 'default', coordinator = oauthCoordinator, tenantDb = oauthTenantDb } = {}
) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) throw new Error(`Unknown OAuth provider "${providerId}".`);
  const { state, nonce } = await createOAuthStateEntryAsync(
    { kind: 'curated_mcp', providerId: spec.providerId, workspaceId: String(workspaceId || 'default').trim() || 'default' },
    nowMs,
    { coordinator, tenantDb }
  );
  return { state, nonce, providerId: spec.providerId };
}

function verifyConsumedOAuthEntry(entry, cleanNonce, nowMs) {
  if (!entry || Number(entry.expiresAt) <= nowMs) return null;
  const expectedBuf = Buffer.from(String(entry.nonceHash || ''), 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cleanNonce), 'utf8');
  if (!expectedBuf.length || expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;
  return { ...entry };
}

export function consumeOAuthState(incomingState = '', cookieNonce = '', nowMs = Date.now()) {
  const cleanState = String(incomingState || '').trim();
  const cleanNonce = String(cookieNonce || '').trim();
  if (!cleanState || !cleanNonce) return null;

  const entry = pendingOAuthStates.get(cleanState);
  if (!entry) return null;
  pendingOAuthStates.delete(cleanState);
  return verifyConsumedOAuthEntry(entry, cleanNonce, nowMs);
}

export async function consumeOAuthStateAsync(
  incomingState = '',
  cookieNonce = '',
  nowMs = Date.now(),
  { coordinator = oauthCoordinator, tenantDb = oauthTenantDb } = {}
) {
  const cleanState = String(incomingState || '').trim();
  const cleanNonce = String(cookieNonce || '').trim();
  if (!cleanState || !cleanNonce) return null;

  const useRedis = Boolean(coordinator && (coordinator.isRemoteEnabled?.() || coordinator.isDistributed));
  const usePg = Boolean(tenantDb && tenantDb.mode === 'postgres');

  let entry = null;
  if (useRedis) {
    try {
      const raw = typeof coordinator.consumeKey === 'function'
        ? await coordinator.consumeKey(`oauth_state:${cleanState}`)
        : await coordinator.get(`oauth_state:${cleanState}`).then(async v => {
            if (v !== null) await coordinator.del(`oauth_state:${cleanState}`);
            return v;
          });
      if (raw) {
        entry = JSON.parse(raw);
      }
    } catch {}
    if (entry && usePg) {
      try {
        await tenantDb.exec('DELETE FROM oauth_states WHERE state = ?', [cleanState]);
      } catch {}
    }
  }

  if (!entry && usePg) {
    try {
      const rows = await tenantDb.query(
        'DELETE FROM oauth_states WHERE state = ? RETURNING meta_json, expires_at_ms',
        [cleanState]
      );
      const row = rows?.[0];
      if (row) {
        try {
          entry = JSON.parse(String(row.meta_json || '{}'));
        } catch {
          entry = null;
        }
      }
    } catch {}
  }

  if (!entry && !useRedis && !usePg) {
    entry = pendingOAuthStates.get(cleanState) || null;
  }
  pendingOAuthStates.delete(cleanState);
  return verifyConsumedOAuthEntry(entry, cleanNonce, nowMs);
}

export function consumeProviderOAuthState(incomingState = '', cookieNonce = '', nowMs = Date.now()) {
  const entry = consumeOAuthState(incomingState, cookieNonce, nowMs);
  if (!entry || entry.kind === 'workspace_google') return null;
  return { providerId: entry.providerId };
}

export async function consumeProviderOAuthStateAsync(
  incomingState = '',
  cookieNonce = '',
  nowMs = Date.now(),
  opts = {}
) {
  const entry = await consumeOAuthStateAsync(incomingState, cookieNonce, nowMs, opts);
  if (!entry || entry.kind === 'workspace_google') return null;
  return { providerId: entry.providerId, workspaceId: entry.workspaceId || 'default' };
}

export function getGoogleWorkspaceOAuthStatus(env = process.env) {
  const clientId = String(env?.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || '').trim();
  const configured = Boolean(clientId && clientSecret);
  const redirectUri = getOAuthRedirectUri(env, '/auth/callback');
  return {
    configured,
    googleOfflineConfigured: configured,
    mode: configured ? 'google_offline' : 'firebase_popup',
    callbackUrl: redirectUri,
    redirectUri,
    appUrl: getOAuthAppUrl(env),
  };
}

function buildGoogleWorkspaceOAuthPayload({
  cleanSlot,
  packId = '',
  loginHint = '',
  clientId,
  redirectUri,
  state,
  nonce,
}) {
  const scopes = ['openid', 'email', 'profile', ...WORKSPACE_OAUTH_SCOPES];
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    scope: scopes.join(' '),
    state,
  });
  const hint = String(loginHint || '').trim();
  if (hint) params.set('login_hint', hint);

  return {
    slot: cleanSlot,
    packId: String(packId || '').trim(),
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    nonce,
    redirectUri,
  };
}

export function buildGoogleWorkspaceOAuthStart({
  slot = '',
  packId = '',
  loginHint = '',
  workspaceId = 'default',
  env = process.env,
  nowMs = Date.now(),
} = {}) {
  const cleanSlot = String(slot || '').trim().toLowerCase();
  if (!cleanSlot) throw new Error('Workspace slot ID is required.');
  const clientId = String(env?.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google offline OAuth is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing).');
  }

  const { state, nonce } = createOAuthStateEntry(
    {
      kind: 'workspace_google',
      slot: cleanSlot,
      packId: String(packId || '').trim(),
      workspaceId: String(workspaceId || 'default').trim() || 'default',
    },
    nowMs
  );
  const redirectUri = getOAuthRedirectUri(env, '/auth/callback');
  return buildGoogleWorkspaceOAuthPayload({
    cleanSlot,
    packId,
    loginHint,
    clientId,
    redirectUri,
    state,
    nonce,
  });
}

export async function buildGoogleWorkspaceOAuthStartAsync({
  slot = '',
  packId = '',
  loginHint = '',
  workspaceId = 'default',
  env = process.env,
  nowMs = Date.now(),
  coordinator = oauthCoordinator,
  tenantDb = oauthTenantDb,
} = {}) {
  const cleanSlot = String(slot || '').trim().toLowerCase();
  if (!cleanSlot) throw new Error('Workspace slot ID is required.');
  const clientId = String(env?.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google offline OAuth is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing).');
  }

  const { state, nonce } = await createOAuthStateEntryAsync(
    {
      kind: 'workspace_google',
      slot: cleanSlot,
      packId: String(packId || '').trim(),
      workspaceId: String(workspaceId || 'default').trim() || 'default',
    },
    nowMs,
    { coordinator, tenantDb }
  );
  const redirectUri = getOAuthRedirectUri(env, '/auth/callback');
  return buildGoogleWorkspaceOAuthPayload({
    cleanSlot,
    packId,
    loginHint,
    clientId,
    redirectUri,
    state,
    nonce,
  });
}

export async function exchangeGoogleWorkspaceOAuthCode({
  code = '',
  redirectUri = '',
  env = process.env,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  const clientId = String(env?.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth client credentials are not configured.');
  }
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw new Error('Missing Google OAuth authorization code.');

  const resp = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      code: cleanCode,
      redirect_uri: redirectUri,
    }).toString(),
  });

  const rawText = await resp.text().catch(() => '');
  let data = {};
  try {
    data = JSON.parse(rawText || '{}');
  } catch {
    throw new Error(`Google token endpoint returned invalid JSON (HTTP ${resp.status}).`);
  }
  if (!resp.ok || data.error) {
    throw new Error(String(data.error_description || data.error || `Google OAuth exchange failed (HTTP ${resp.status})`));
  }
  const accessToken = String(data.access_token || '').trim();
  if (!accessToken) {
    throw new Error('Google OAuth did not return an access_token.');
  }
  const expiresInSec = Math.max(120, Number(data.expires_in || 3500) || 3500);
  const expiresAtMs = Math.trunc(nowMs + expiresInSec * 1000);
  const refreshToken = String(data.refresh_token || '').trim();

  let email = '';
  let displayName = '';
  try {
    const uResp = await fetchImpl('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (uResp.ok) {
      const uJson = await uResp.json().catch(() => null);
      if (uJson?.email) email = String(uJson.email).trim();
      if (uJson?.name) displayName = String(uJson.name).trim();
    }
  } catch {}

  return {
    accessToken,
    refreshToken,
    expiresAtMs,
    expiresInSec,
    scope: String(data.scope || '').trim(),
    email,
    displayName: displayName || email,
  };
}

export function buildProviderOAuthStart(providerId = '', { workspaceId = 'default', env = process.env, nowMs = Date.now() } = {}) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) {
    throw new Error(`Unknown curated OAuth provider "${providerId}".`);
  }
  const envStatus = getCuratedProviderEnvStatus(spec.providerId, env);
  if (!envStatus.oauthConfigured) {
    throw new Error(`${spec.name} OAuth is not configured (${spec.clientIdEnv} / ${spec.clientSecretEnv} missing). Use Token mode or add them in Settings > Secrets.`);
  }
  const clientId = String(env[spec.clientIdEnv] || '').trim();
  const { state, nonce } = createProviderOAuthState(spec.providerId, nowMs, { workspaceId });
  const redirectUri = getOAuthRedirectUri(env, '/auth/callback');
  const url = buildProviderAuthorizeUrl(spec, { clientId, redirectUri, state });
  return {
    providerId: spec.providerId,
    providerName: spec.name,
    url,
    state,
    nonce,
    redirectUri,
  };
}

export async function buildProviderOAuthStartAsync(
  providerId = '',
  { workspaceId = 'default', env = process.env, nowMs = Date.now(), coordinator = oauthCoordinator, tenantDb = oauthTenantDb } = {}
) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) {
    throw new Error(`Unknown curated OAuth provider "${providerId}".`);
  }
  const envStatus = getCuratedProviderEnvStatus(spec.providerId, env);
  if (!envStatus.oauthConfigured) {
    throw new Error(`${spec.name} OAuth is not configured (${spec.clientIdEnv} / ${spec.clientSecretEnv} missing). Use Token mode or add them in Settings > Secrets.`);
  }
  const clientId = String(env[spec.clientIdEnv] || '').trim();
  const { state, nonce } = await createProviderOAuthStateAsync(spec.providerId, nowMs, {
    workspaceId,
    coordinator,
    tenantDb,
  });
  const redirectUri = getOAuthRedirectUri(env, '/auth/callback');
  const url = buildProviderAuthorizeUrl(spec, { clientId, redirectUri, state });
  return {
    providerId: spec.providerId,
    providerName: spec.name,
    url,
    state,
    nonce,
    redirectUri,
  };
}

export function renderOAuthCallbackHtml(
  success,
  {
    kind = 'curated_mcp',
    providerId = '',
    providerName = '',
    slot = '',
    packId = '',
    email = '',
    hasRefreshToken = false,
    error = '',
  } = {}
) {
  const isWs = kind === 'workspace_google';
  const payload = isWs
    ? (success
        ? { type: 'WORKSPACE_OAUTH_SUCCESS', slot, packId, email, hasRefreshToken: Boolean(hasRefreshToken) }
        : { type: 'WORKSPACE_OAUTH_ERROR', slot, packId, error: String(error || 'Authentication failed') })
    : (success
        ? { type: 'OAUTH_AUTH_SUCCESS', providerId, providerName }
        : { type: 'OAUTH_AUTH_ERROR', providerId, error: String(error || 'Authentication failed') });
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = success
    ? isWs
      ? `Google Workspace (${slot}${email ? ` · ${email}` : ''}) connected. This window will close automatically.`
      : `${providerName || 'Connector'} connected. This window will close automatically.`
    : `Authentication failed: ${String(error || 'Please close this window and try again.')}`;
  const safeStatus = titleText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0b111e;color:#edf2ff;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${safeStatus}</p>
  </body>
</html>`;
}

export async function exchangeProviderOAuthCode(
  providerId,
  { code = '', redirectUri = '', env = process.env, fetchImpl = fetch } = {}
) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) throw new Error(`Unknown curated OAuth provider "${providerId}".`);
  const envStatus = getCuratedProviderEnvStatus(spec.providerId, env);
  if (!envStatus.oauthConfigured) {
    throw new Error(`${spec.name} OAuth client credentials are not configured.`);
  }
  const clientId = String(env[spec.clientIdEnv] || '').trim();
  const clientSecret = String(env[spec.clientSecretEnv] || '').trim();
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw new Error('Missing OAuth authorization code.');

  let resp;
  if (spec.tokenAuthMethod === 'basic') {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
    resp = await fetchImpl(spec.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Basic ${basic}`,
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: cleanCode,
        redirect_uri: redirectUri,
      }),
    });
  } else {
    resp = await fetchImpl(spec.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code: cleanCode,
        redirect_uri: redirectUri,
      }),
    });
  }

  const rawText = await resp.text().catch(() => '');
  let data = {};
  try {
    data = JSON.parse(rawText || '{}');
  } catch {
    throw new Error(`${spec.name} token endpoint returned invalid JSON (HTTP ${resp.status}).`);
  }

  if (!resp.ok || data.error || (spec.providerId === 'slack' && data.ok === false)) {
    throw new Error(
      String(data.error_description || data.error || data.message || `${spec.name} OAuth token exchange failed (HTTP ${resp.status})`)
    );
  }

  let accessToken = String(data.access_token || '').trim();
  if (!accessToken && spec.providerId === 'slack' && data.authed_user?.access_token) {
    accessToken = String(data.authed_user.access_token).trim();
  }
  if (!accessToken) {
    throw new Error(`${spec.name} did not return an access_token.`);
  }

  const expiresInSec = Number(data.expires_in || 0);
  const expiresAtMs = Number.isFinite(expiresInSec) && expiresInSec > 0
    ? Date.now() + expiresInSec * 1000
    : 0;

  let accountMeta = null;
  if (spec.providerId === 'slack') {
    const teamName = data.team?.name || '';
    const userId = data.authed_user?.id || '';
    accountMeta = {
      label: teamName || (userId ? `Slack (${userId})` : 'Slack Workspace'),
      workspace: teamName,
      user: userId,
    };
  } else if (spec.providerId === 'notion') {
    const ws = data.workspace_name || '';
    const ownerName = data.owner?.user?.name || '';
    accountMeta = {
      label: ws ? (ownerName ? `${ws} (${ownerName})` : ws) : 'Notion Workspace',
      workspace: ws,
      user: ownerName,
    };
  }

  return {
    providerId: spec.providerId,
    accessToken,
    refreshToken: String(data.refresh_token || '').trim(),
    tokenType: String(data.token_type || 'Bearer').trim(),
    scope: String(data.scope || '').trim(),
    expiresAtMs,
    accountMeta,
  };
}

export async function probeProviderAccountMeta(
  providerId,
  authToken,
  { fetchImpl = fetch, timeoutMs = 8000 } = {}
) {
  const spec = getCuratedDirectorySpec(providerId);
  if (!spec) throw new Error(`Unknown provider "${providerId}".`);
  const token = String(authToken || '').trim();
  if (!token) throw new Error('Auth token is required.');

  const signal = AbortSignal.timeout(timeoutMs);

  if (spec.providerId === 'slack') {
    const resp = await fetchImpl('https://slack.com/api/auth.test', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: '{}',
      signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 || resp.status === 403 || (data && data.ok === false && /invalid_auth|not_authed|token_revoked|account_inactive/i.test(String(data.error || '')))) {
      throw new Error(`Slack authentication failed (${data.error || `HTTP ${resp.status}`}).`);
    }
    if (!resp.ok || data.ok === false) {
      throw new Error(`Slack verification error: ${data.error || `HTTP ${resp.status}`}`);
    }
    const label = data.team ? `${data.team}${data.user ? ` (@${data.user})` : ''}` : (data.user || 'Slack Workspace');
    return { label, workspace: String(data.team || ''), user: String(data.user || '') };
  }

  if (spec.providerId === 'notion') {
    const resp = await fetchImpl('https://api.notion.com/v1/users/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_API_VERSION,
        Accept: 'application/json',
      },
      signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(`Notion authentication failed (${data.message || `HTTP ${resp.status}`}).`);
    }
    if (!resp.ok) {
      throw new Error(`Notion verification error: ${data.message || `HTTP ${resp.status}`}`);
    }
    const wsName = data.bot?.workspace_name || '';
    const userName = data.name || '';
    const label = wsName ? (userName ? `${wsName} (${userName})` : wsName) : (userName || 'Notion Workspace');
    return { label, workspace: String(wsName), user: String(userName) };
  }

  if (spec.providerId === 'github') {
    const resp = await fetchImpl('https://api.github.com/user', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ai-kb-mcp',
      },
      signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(`GitHub authentication failed (${data.message || `HTTP ${resp.status}`}).`);
    }
    if (!resp.ok) {
      throw new Error(`GitHub verification error: ${data.message || `HTTP ${resp.status}`}`);
    }
    return {
      label: data.login ? `@${data.login}` : (data.name || 'GitHub'),
      workspace: String(data.login || ''),
      user: String(data.name || data.login || ''),
    };
  }

  if (spec.providerId === 'linear') {
    const resp = await fetchImpl('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        Authorization: token.startsWith('lin_api_') ? token : `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: 'query { viewer { id name email } organization { id name urlKey } }',
      }),
      signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(`Linear authentication failed (HTTP ${resp.status}).`);
    }
    if (!resp.ok || Array.isArray(data.errors)) {
      const msg = data.errors?.[0]?.message || `HTTP ${resp.status}`;
      if (/auth|token|unauthorized/i.test(msg)) {
        throw new Error(`Linear authentication failed: ${msg}`);
      }
      throw new Error(`Linear verification error: ${msg}`);
    }
    const orgName = data.data?.organization?.name || '';
    const viewerName = data.data?.viewer?.name || data.data?.viewer?.email || '';
    return {
      label: orgName ? `${orgName}${viewerName ? ` (${viewerName})` : ''}` : (viewerName || 'Linear Workspace'),
      workspace: String(orgName),
      user: String(viewerName),
    };
  }

  return { label: spec.name, workspace: '', user: '' };
}

function mcpText(objOrText, isError = false) {
  const text = typeof objOrText === 'string' ? objOrText : JSON.stringify(objOrText, null, 2);
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: text.slice(0, 12000) }],
  };
}

async function slackApiCall(endpoint, token, { method = 'GET', params = null, body = null, fetchImpl = fetch } = {}) {
  const url = new URL(`https://slack.com/api/${endpoint}`);
  if (method === 'GET' && params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v) !== '') url.searchParams.set(k, String(v));
    }
  }
  const resp = await fetchImpl(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) {
    throw new Error(`Slack API error (${endpoint}): ${data.error || `HTTP ${resp.status}`}`);
  }
  return data;
}

async function notionApiCall(pathRel, token, { method = 'GET', body = null, fetchImpl = fetch } = {}) {
  const resp = await fetchImpl(`https://api.notion.com/v1${pathRel}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_API_VERSION,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Notion API error (${pathRel}): ${data.message || `HTTP ${resp.status}`}`);
  }
  return data;
}

function extractNotionTitle(item = {}) {
  if (Array.isArray(item.title)) {
    return item.title.map(t => t?.plain_text || '').join('').trim() || 'Untitled';
  }
  const props = item.properties && typeof item.properties === 'object' ? item.properties : {};
  for (const val of Object.values(props)) {
    if (val?.type === 'title' && Array.isArray(val.title)) {
      const txt = val.title.map(t => t?.plain_text || '').join('').trim();
      if (txt) return txt;
    }
  }
  return 'Untitled';
}

function extractNotionBlockText(block = {}) {
  const t = block?.type;
  const node = t ? block[t] : null;
  if (node && Array.isArray(node.rich_text)) {
    return node.rich_text.map(r => r?.plain_text || '').join('');
  }
  return '';
}

async function githubApiCall(pathRel, token, { method = 'GET', body = null, fetchImpl = fetch } = {}) {
  const resp = await fetchImpl(`https://api.github.com${pathRel}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ai-kb-mcp',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`GitHub API error (${pathRel}): ${data.message || `HTTP ${resp.status}`}`);
  }
  return data;
}

async function linearGraphql(query, variables, token, { fetchImpl = fetch } = {}) {
  const authHeader = String(token || '').startsWith('lin_api_') ? token : `Bearer ${token}`;
  const resp = await fetchImpl('https://api.linear.app/graphql', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: variables || {} }),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || Array.isArray(data.errors)) {
    const msg = data.errors?.[0]?.message || `HTTP ${resp.status}`;
    throw new Error(`Linear API error: ${msg}`);
  }
  return data.data || {};
}

export async function executeCuratedProviderApiTool(
  providerId,
  toolName,
  args = {},
  authToken = '',
  { fetchImpl = fetch } = {}
) {
  const token = String(authToken || '').trim();
  if (!token) {
    return mcpText(`Missing credentials for ${providerId}. Connect via OAuth or Token first.`, true);
  }
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};

  if (providerId === 'slack') {
    if (toolName === 'slack_list_channels') {
      const limit = Math.max(1, Math.min(100, Number(safeArgs.limit) || 30));
      const types = String(safeArgs.types || 'public_channel,private_channel');
      const data = await slackApiCall('conversations.list', token, {
        params: { types, limit, exclude_archived: true },
        fetchImpl,
      });
      const channels = (data.channels || []).map(c => ({
        id: c.id,
        name: c.name,
        isPrivate: Boolean(c.is_private),
        members: c.num_members || 0,
        topic: c.topic?.value || '',
      }));
      return mcpText({ count: channels.length, channels });
    }
    if (toolName === 'slack_read_channel_history') {
      const channel = String(safeArgs.channel || '').trim();
      if (!channel) return mcpText('channel is required.', true);
      const limit = Math.max(1, Math.min(50, Number(safeArgs.limit) || 20));
      const data = await slackApiCall('conversations.history', token, {
        params: { channel, limit },
        fetchImpl,
      });
      const messages = (data.messages || []).map(m => ({
        ts: m.ts,
        user: m.user || m.bot_id || 'unknown',
        text: String(m.text || '').slice(0, 600),
        thread_ts: m.thread_ts || '',
      }));
      return mcpText({ channel, count: messages.length, messages });
    }
    if (toolName === 'slack_search_messages') {
      const query = String(safeArgs.query || '').trim();
      if (!query) return mcpText('query is required.', true);
      const count = Math.max(1, Math.min(30, Number(safeArgs.count) || 15));
      const data = await slackApiCall('search.messages', token, {
        params: { query, count },
        fetchImpl,
      });
      const matches = (data.messages?.matches || []).map(m => ({
        channel: m.channel?.name || m.channel?.id || '',
        ts: m.ts,
        user: m.username || m.user || '',
        text: String(m.text || '').slice(0, 500),
        permalink: m.permalink || '',
      }));
      return mcpText({ query, total: data.messages?.total || matches.length, matches });
    }
    if (toolName === 'slack_get_user_info') {
      const user = String(safeArgs.user || '').trim();
      if (!user) return mcpText('user ID is required.', true);
      const data = await slackApiCall('users.info', token, { params: { user }, fetchImpl });
      const u = data.user || {};
      return mcpText({
        id: u.id,
        name: u.name,
        realName: u.real_name || u.profile?.real_name || '',
        title: u.profile?.title || '',
        tz: u.tz || '',
      });
    }
    if (toolName === 'slack_post_message') {
      const channel = String(safeArgs.channel || '').trim();
      const text = String(safeArgs.text || '').trim();
      if (!channel || !text) return mcpText('channel and text are required.', true);
      const body = { channel, text };
      if (safeArgs.thread_ts) body.thread_ts = String(safeArgs.thread_ts);
      const data = await slackApiCall('chat.postMessage', token, { method: 'POST', body, fetchImpl });
      return mcpText({ ok: true, channel: data.channel, ts: data.ts, message: data.message?.text || text });
    }
  }

  if (providerId === 'notion') {
    if (toolName === 'notion_search') {
      const body = { page_size: Math.max(1, Math.min(30, Number(safeArgs.page_size) || 15)) };
      if (safeArgs.query) body.query = String(safeArgs.query);
      if (safeArgs.filter_type === 'page' || safeArgs.filter_type === 'database') {
        body.filter = { property: 'object', value: safeArgs.filter_type };
      }
      const data = await notionApiCall('/search', token, { method: 'POST', body, fetchImpl });
      const results = (data.results || []).map(r => ({
        id: r.id,
        object: r.object,
        title: extractNotionTitle(r),
        url: r.url || '',
        lastEdited: r.last_edited_time || '',
      }));
      return mcpText({ count: results.length, results });
    }
    if (toolName === 'notion_read_page') {
      const pageId = String(safeArgs.page_id || '').trim();
      if (!pageId) return mcpText('page_id is required.', true);
      const [page, children] = await Promise.all([
        notionApiCall(`/pages/${encodeURIComponent(pageId)}`, token, { fetchImpl }),
        notionApiCall(`/blocks/${encodeURIComponent(pageId)}/children?page_size=50`, token, { fetchImpl }),
      ]);
      const lines = (children.results || []).map(extractNotionBlockText).filter(Boolean);
      return mcpText({
        id: page.id,
        title: extractNotionTitle(page),
        url: page.url || '',
        lastEdited: page.last_edited_time || '',
        content: lines.join('\n'),
      });
    }
    if (toolName === 'notion_query_database') {
      const dbId = String(safeArgs.database_id || '').trim();
      if (!dbId) return mcpText('database_id is required.', true);
      const pageSize = Math.max(1, Math.min(50, Number(safeArgs.page_size) || 20));
      const data = await notionApiCall(`/databases/${encodeURIComponent(dbId)}/query`, token, {
        method: 'POST',
        body: { page_size: pageSize },
        fetchImpl,
      });
      const rows = (data.results || []).map(r => ({
        id: r.id,
        title: extractNotionTitle(r),
        url: r.url || '',
        lastEdited: r.last_edited_time || '',
      }));
      return mcpText({ database_id: dbId, count: rows.length, rows });
    }
    if (toolName === 'notion_create_page') {
      const title = String(safeArgs.title || '').trim();
      if (!title) return mcpText('title is required.', true);
      const dbId = String(safeArgs.database_id || '').trim();
      const parentPageId = String(safeArgs.parent_page_id || '').trim();
      if (!dbId && !parentPageId) return mcpText('Either database_id or parent_page_id is required.', true);
      const parent = dbId ? { database_id: dbId } : { page_id: parentPageId };
      const body = {
        parent,
        properties: {
          title: { title: [{ text: { content: title } }] },
        },
        ...(safeArgs.content
          ? {
              children: String(safeArgs.content)
                .split(/\n{2,}/)
                .slice(0, 15)
                .map(p => ({
                  object: 'block',
                  type: 'paragraph',
                  paragraph: { rich_text: [{ type: 'text', text: { content: p.slice(0, 1900) } }] },
                })),
            }
          : {}),
      };
      const created = await notionApiCall('/pages', token, { method: 'POST', body, fetchImpl });
      return mcpText({ ok: true, id: created.id, url: created.url || '', title });
    }
    if (toolName === 'notion_append_blocks') {
      const pageId = String(safeArgs.page_id || '').trim();
      const text = String(safeArgs.text || '').trim();
      if (!pageId || !text) return mcpText('page_id and text are required.', true);
      const children = text
        .split(/\n{2,}/)
        .slice(0, 15)
        .map(p => ({
          object: 'block',
          type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: p.slice(0, 1900) } }] },
        }));
      const data = await notionApiCall(`/blocks/${encodeURIComponent(pageId)}/children`, token, {
        method: 'PATCH',
        body: { children },
        fetchImpl,
      });
      return mcpText({ ok: true, page_id: pageId, appendedBlocks: (data.results || []).length });
    }
  }

  if (providerId === 'github') {
    if (toolName === 'github_search_repos_and_issues') {
      const query = String(safeArgs.query || '').trim();
      if (!query) return mcpText('query is required.', true);
      const kind = safeArgs.kind === 'repositories' ? 'repositories' : 'issues';
      const perPage = Math.max(1, Math.min(30, Number(safeArgs.per_page) || 15));
      const data = await githubApiCall(
        `/search/${kind}?q=${encodeURIComponent(query)}&per_page=${perPage}`,
        token,
        { fetchImpl }
      );
      const items = (data.items || []).map(it =>
        kind === 'repositories'
          ? { fullName: it.full_name, stars: it.stargazers_count, description: it.description || '', url: it.html_url }
          : { number: it.number, title: it.title, state: it.state, repo: it.repository_url?.split('/').slice(-2).join('/'), url: it.html_url }
      );
      return mcpText({ totalCount: data.total_count || items.length, kind, items });
    }
    if (toolName === 'github_list_repo_issues') {
      const repo = String(safeArgs.repo || '').trim();
      if (!/^[^/]+\/[^/]+$/.test(repo)) return mcpText('repo must be in owner/name format.', true);
      const state = ['open', 'closed', 'all'].includes(safeArgs.state) ? safeArgs.state : 'open';
      const perPage = Math.max(1, Math.min(30, Number(safeArgs.per_page) || 20));
      const data = await githubApiCall(`/repos/${repo}/issues?state=${state}&per_page=${perPage}`, token, { fetchImpl });
      const items = (Array.isArray(data) ? data : []).map(it => ({
        number: it.number,
        title: it.title,
        state: it.state,
        isPullRequest: Boolean(it.pull_request),
        author: it.user?.login || '',
        url: it.html_url,
      }));
      return mcpText({ repo, state, count: items.length, items });
    }
    if (toolName === 'github_read_issue_or_pr') {
      const repo = String(safeArgs.repo || '').trim();
      const num = Number(safeArgs.issue_number);
      if (!/^[^/]+\/[^/]+$/.test(repo) || !Number.isFinite(num)) {
        return mcpText('Valid repo (owner/name) and issue_number are required.', true);
      }
      const [issue, comments] = await Promise.all([
        githubApiCall(`/repos/${repo}/issues/${num}`, token, { fetchImpl }),
        githubApiCall(`/repos/${repo}/issues/${num}/comments?per_page=15`, token, { fetchImpl }),
      ]);
      return mcpText({
        number: issue.number,
        title: issue.title,
        state: issue.state,
        author: issue.user?.login || '',
        body: String(issue.body || '').slice(0, 4000),
        url: issue.html_url,
        comments: (Array.isArray(comments) ? comments : []).map(c => ({
          author: c.user?.login || '',
          createdAt: c.created_at,
          body: String(c.body || '').slice(0, 800),
        })),
      });
    }
    if (toolName === 'github_read_file') {
      const repo = String(safeArgs.repo || '').trim();
      const filePath = String(safeArgs.path || '').trim().replace(/^\/+/, '');
      if (!/^[^/]+\/[^/]+$/.test(repo) || !filePath) {
        return mcpText('Valid repo (owner/name) and path are required.', true);
      }
      const refQ = safeArgs.ref ? `?ref=${encodeURIComponent(String(safeArgs.ref))}` : '';
      const data = await githubApiCall(`/repos/${repo}/contents/${filePath}${refQ}`, token, { fetchImpl });
      if (Array.isArray(data)) {
        return mcpText({ path: filePath, entries: data.map(e => ({ name: e.name, type: e.type, path: e.path })) });
      }
      const decoded = data.encoding === 'base64' && data.content
        ? Buffer.from(String(data.content).replace(/\n/g, ''), 'base64').toString('utf8')
        : String(data.content || '');
      return mcpText({ path: data.path, sha: data.sha, size: data.size, content: decoded.slice(0, 10000) });
    }
    if (toolName === 'github_create_issue') {
      const repo = String(safeArgs.repo || '').trim();
      const title = String(safeArgs.title || '').trim();
      if (!/^[^/]+\/[^/]+$/.test(repo) || !title) {
        return mcpText('Valid repo (owner/name) and title are required.', true);
      }
      const created = await githubApiCall(`/repos/${repo}/issues`, token, {
        method: 'POST',
        body: { title, body: String(safeArgs.body || '') },
        fetchImpl,
      });
      return mcpText({ ok: true, number: created.number, title: created.title, url: created.html_url });
    }
    if (toolName === 'github_add_issue_comment') {
      const repo = String(safeArgs.repo || '').trim();
      const num = Number(safeArgs.issue_number);
      const body = String(safeArgs.body || '').trim();
      if (!/^[^/]+\/[^/]+$/.test(repo) || !Number.isFinite(num) || !body) {
        return mcpText('Valid repo, issue_number, and body are required.', true);
      }
      const created = await githubApiCall(`/repos/${repo}/issues/${num}/comments`, token, {
        method: 'POST',
        body: { body },
        fetchImpl,
      });
      return mcpText({ ok: true, id: created.id, url: created.html_url });
    }
  }

  if (providerId === 'linear') {
    if (toolName === 'linear_list_teams') {
      const first = Math.max(1, Math.min(50, Number(safeArgs.first) || 25));
      const data = await linearGraphql(
        `query ($first: Int) { teams(first: $first) { nodes { id key name states { nodes { id name type } } } } }`,
        { first },
        token,
        { fetchImpl }
      );
      return mcpText({ teams: data.teams?.nodes || [] });
    }
    if (toolName === 'linear_search_issues') {
      const queryText = String(safeArgs.query || '').trim();
      if (!queryText) return mcpText('query is required.', true);
      const first = Math.max(1, Math.min(30, Number(safeArgs.first) || 15));
      const data = await linearGraphql(
        `query ($term: String!, $first: Int) { searchIssues(term: $term, first: $first) { nodes { id identifier title priority state { id name } team { id key } url } } }`,
        { term: queryText, first },
        token,
        { fetchImpl }
      );
      return mcpText({ query: queryText, issues: data.searchIssues?.nodes || [] });
    }
    if (toolName === 'linear_read_issue') {
      const issueId = String(safeArgs.issue_id || '').trim();
      if (!issueId) return mcpText('issue_id is required.', true);
      const data = await linearGraphql(
        `query ($id: String!) { issue(id: $id) { id identifier title description priority url state { id name } assignee { name email } team { id key name } comments(first: 15) { nodes { body createdAt user { name } } } } }`,
        { id: issueId },
        token,
        { fetchImpl }
      );
      return mcpText({ issue: data.issue || null });
    }
    if (toolName === 'linear_create_issue') {
      const teamId = String(safeArgs.team_id || '').trim();
      const title = String(safeArgs.title || '').trim();
      if (!teamId || !title) return mcpText('team_id and title are required.', true);
      const input = {
        teamId,
        title,
        ...(safeArgs.description ? { description: String(safeArgs.description) } : {}),
        ...(Number.isFinite(Number(safeArgs.priority)) ? { priority: Number(safeArgs.priority) } : {}),
      };
      const data = await linearGraphql(
        `mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }`,
        { input },
        token,
        { fetchImpl }
      );
      return mcpText(data.issueCreate || {});
    }
    if (toolName === 'linear_update_issue_state') {
      const issueId = String(safeArgs.issue_id || '').trim();
      const stateId = String(safeArgs.state_id || '').trim();
      if (!issueId || !stateId) return mcpText('issue_id and state_id are required.', true);
      const data = await linearGraphql(
        `mutation ($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier title state { id name } } } }`,
        { id: issueId, input: { stateId } },
        token,
        { fetchImpl }
      );
      return mcpText(data.issueUpdate || {});
    }
    if (toolName === 'linear_add_issue_comment') {
      const issueId = String(safeArgs.issue_id || '').trim();
      const body = String(safeArgs.body || '').trim();
      if (!issueId || !body) return mcpText('issue_id and body are required.', true);
      const data = await linearGraphql(
        `mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id body url } } }`,
        { input: { issueId, body } },
        token,
        { fetchImpl }
      );
      return mcpText(data.commentCreate || {});
    }
  }

  return mcpText(`Unknown ${providerId} tool "${toolName}".`, true);
}

export async function readCuratedProviderResource(
  providerId,
  uri,
  authToken = '',
  { fetchImpl = fetch } = {}
) {
  if (!authToken) {
    return {
      contents: [{ uri, mimeType: 'text/markdown', text: `${providerId} is not connected.` }],
    };
  }
  if (providerId === 'slack' && uri === 'slack://channels') {
    const res = await executeCuratedProviderApiTool('slack', 'slack_list_channels', { limit: 25 }, authToken, { fetchImpl });
    return { contents: [{ uri, mimeType: 'text/markdown', text: res.content?.[0]?.text || '' }] };
  }
  if (providerId === 'notion' && uri === 'notion://recent-pages') {
    const res = await executeCuratedProviderApiTool('notion', 'notion_search', { page_size: 15 }, authToken, { fetchImpl });
    return { contents: [{ uri, mimeType: 'text/markdown', text: res.content?.[0]?.text || '' }] };
  }
  if (providerId === 'github' && uri === 'github://viewer') {
    const meta = await probeProviderAccountMeta('github', authToken, { fetchImpl });
    const repos = await githubApiCall('/user/repos?sort=updated&per_page=10', authToken, { fetchImpl });
    const lines = [`# GitHub: ${meta.label}`, '', ...(Array.isArray(repos) ? repos : []).map(r => `- **${r.full_name}** — ${r.description || 'No description'}`)];
    return { contents: [{ uri, mimeType: 'text/markdown', text: lines.join('\n') }] };
  }
  if (providerId === 'linear' && uri === 'linear://teams') {
    const res = await executeCuratedProviderApiTool('linear', 'linear_list_teams', { first: 20 }, authToken, { fetchImpl });
    return { contents: [{ uri, mimeType: 'text/markdown', text: res.content?.[0]?.text || '' }] };
  }
  return { contents: [] };
}
