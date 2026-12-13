/**
 * Browser-only client-side Firebase Google Workspace multi-account manager
 * supporting dynamic 1–5 Domain Pack workspace slots.
 *
 * Security invariant:
 * - OAuth access tokens stay strictly in an in-memory Map for the active tab.
 * - NEVER written to localStorage, sessionStorage, IndexedDB, SQLite, or logs.
 * - Only non-secret profile metadata (email, displayName, connectedAt) is persisted.
 */

import {
  WORKSPACE_OAUTH_SCOPES,
  normalizeWorkspaceSlotId,
  resolveWorkspaceSlots,
} from './workspace-core.mjs';
import { DEFAULT_DOMAIN_PACK_ID } from './domain-packs-core.mjs';

const LEGACY_META_STORAGE_KEY = 'ai_kb_ws_slots_v1';
const META_STORAGE_KEY = 'ai_kb_ws_slots_v2';
const TOKEN_REFRESH_SKEW_MS = 60_000;
const FIREBASE_SDK_VERSION = '11.6.0';

const activeTokens = new Map();
let cachedFirebaseConfig = null;
let firebaseModulesPromise = null;
let firebaseAppInstance = null;
const changeListeners = new Set();

function resolvePackContext(opts = {}) {
  const pack = opts?.pack && typeof opts.pack === 'object' ? opts.pack : null;
  const packId = String(opts?.packId || pack?.id || DEFAULT_DOMAIN_PACK_ID).trim() || DEFAULT_DOMAIN_PACK_ID;
  const slots = resolveWorkspaceSlots(opts?.slotDefs || opts?.slots || pack);
  return { packId, slotDefs: slots, slots };
}

function tokenMapKey(packId, slotId) {
  return `${packId}:${slotId}`;
}

function notifyListeners(opts = {}) {
  for (const fn of changeListeners) {
    try {
      fn(getWorkspaceSlotStatuses(opts));
    } catch {}
  }
}

export function subscribeWorkspaceAuthChanges(listener) {
  if (typeof listener !== 'function') return () => {};
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function readAllPackMetadataMap() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const rawV2 = localStorage.getItem(META_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
    const rawV1 = localStorage.getItem(LEGACY_META_STORAGE_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (parsedV1 && typeof parsedV1 === 'object' && !Array.isArray(parsedV1)) {
        return { [DEFAULT_DOMAIN_PACK_ID]: parsedV1 };
      }
    }
    return {};
  } catch {
    return {};
  }
}

function readSlotMetadataMap(opts = {}) {
  const { packId, slots } = resolvePackContext(opts);
  const allPacks = readAllPackMetadataMap();
  const parsed = allPacks?.[packId];
  if (!parsed || typeof parsed !== 'object') return {};
  const out = {};
  for (const def of slots) {
    const entry = parsed[def.id];
    if (!entry || typeof entry !== 'object') continue;
    // Strict non-secret allowlist — never read/write accessToken
    out[def.id] = {
      email: String(entry.email || '').slice(0, 160),
      displayName: String(entry.displayName || '').slice(0, 120),
      connectedAt: String(entry.connectedAt || '').slice(0, 48),
    };
  }
  return out;
}

function writeSlotMetadataMap(mapObj, opts = {}) {
  if (typeof localStorage === 'undefined') return;
  const { packId, slots } = resolvePackContext(opts);
  try {
    const allPacks = readAllPackMetadataMap();
    const safe = {};
    for (const def of slots) {
      const entry = mapObj?.[def.id];
      if (!entry?.email) continue;
      safe[def.id] = {
        email: String(entry.email || '').slice(0, 160),
        displayName: String(entry.displayName || '').slice(0, 120),
        connectedAt: String(entry.connectedAt || '').slice(0, 48),
      };
    }
    allPacks[packId] = safe;
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(allPacks));
  } catch {}
}

export async function loadFirebaseWorkspaceConfig(forceReload = false) {
  if (cachedFirebaseConfig && !forceReload) return cachedFirebaseConfig;
  const resp = await fetch('api/project/firebase-config');
  if (!resp.ok) {
    throw new Error('Firebase Workspace configuration is unavailable on this server.');
  }
  const data = await resp.json();
  if (!data?.configured || !data?.config?.apiKey || !data?.config?.authDomain) {
    throw new Error(data?.error || 'Google Workspace OAuth config is not initialized yet.');
  }
  cachedFirebaseConfig = data.config;
  return cachedFirebaseConfig;
}

async function ensureFirebaseAuthSdk() {
  if (firebaseAppInstance) return firebaseAppInstance;
  const cfg = await loadFirebaseWorkspaceConfig();
  if (!firebaseModulesPromise) {
    firebaseModulesPromise = Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
    ]);
  }
  const [appMod, authMod] = await firebaseModulesPromise;
  const existing = appMod.getApps().find(a => a.name === 'ai-kb-workspace');
  const app = existing || appMod.initializeApp(cfg, 'ai-kb-workspace');
  const auth = authMod.getAuth(app);
  firebaseAppInstance = { app, auth, authMod };
  return firebaseAppInstance;
}

export function setInMemorySlotToken(slotId, { accessToken, expiresInSec = 3500, email = '', displayName = '', packId = '', slotDefs = null, pack = null } = {}) {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Access token cannot be empty.');
  const now = Date.now();
  const expiresAt = now + Math.max(120_000, Number(expiresInSec || 3500) * 1000);

  activeTokens.set(tokenMapKey(ctx.packId, slot), {
    accessToken: token,
    expiresAt,
    email: String(email || '').slice(0, 160),
    displayName: String(displayName || '').slice(0, 120),
    connectedAt: new Date(now).toISOString(),
    scopes: [...WORKSPACE_OAUTH_SCOPES],
  });

  if (email) {
    const meta = readSlotMetadataMap(ctx);
    meta[slot] = {
      email: String(email).slice(0, 160),
      displayName: String(displayName || email).slice(0, 120),
      connectedAt: new Date(now).toISOString(),
    };
    writeSlotMetadataMap(meta, ctx);
  }
  notifyListeners(ctx);
}

export async function connectWorkspaceSlot(slotId, { loginHint = '', packId = '', slotDefs = null, pack = null } = {}) {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);

  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const meta = readSlotMetadataMap(ctx);
  const hint = String(loginHint || meta?.[slot]?.email || '').trim();

  const provider = new authMod.GoogleAuthProvider();
  for (const scope of WORKSPACE_OAUTH_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'select_account',
    ...(hint ? { login_hint: hint } : {}),
  });

  const result = await authMod.signInWithPopup(auth, provider);
  const credential = authMod.GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || '';
  if (!accessToken) {
    throw new Error('Google sign-in completed, but no Workspace OAuth access token was returned. Re-try and allow requested permissions.');
  }

  const email = String(result?.user?.email || hint || '').trim();
  const displayName = String(result?.user?.displayName || email || '').trim();
  setInMemorySlotToken(slot, {
    accessToken,
    expiresInSec: 3500,
    email,
    displayName,
    packId: ctx.packId,
    slotDefs: ctx.slots,
  });
  return getWorkspaceSlotStatuses(ctx).find(s => s.slot === slot);
}

export function disconnectWorkspaceSlot(slotId, { clearSavedEmail = false, packId = '', slotDefs = null, pack = null } = {}) {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) return;
  activeTokens.delete(tokenMapKey(ctx.packId, slot));
  if (clearSavedEmail) {
    const meta = readSlotMetadataMap(ctx);
    delete meta[slot];
    writeSlotMetadataMap(meta, ctx);
  }
  notifyListeners(ctx);
}

export function getActiveWorkspaceTokens(nowMsOrOpts = Date.now(), maybeOpts = {}) {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const out = {};
  for (const def of ctx.slots) {
    const key = tokenMapKey(ctx.packId, def.id);
    const rec = activeTokens.get(key);
    if (!rec?.accessToken) continue;
    if (rec.expiresAt <= nowMs + TOKEN_REFRESH_SKEW_MS) {
      activeTokens.delete(key);
      continue;
    }
    out[def.id] = rec.accessToken;
  }
  return out;
}

export function buildWorkspaceTokenHeader(nowMsOrOpts = Date.now(), maybeOpts = {}) {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const tokens = getActiveWorkspaceTokens(nowMs, ctx);
  const headers = {
    'X-Domain-Pack-Id': ctx.packId,
  };
  if (Object.keys(tokens).length > 0) {
    headers['X-Google-Workspace-Tokens'] = JSON.stringify(tokens);
  }
  return headers;
}

export function getWorkspaceSlotStatuses(nowMsOrOpts = Date.now(), maybeOpts = {}) {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const meta = readSlotMetadataMap(ctx);
  return ctx.slots.map(def => {
    const rec = activeTokens.get(tokenMapKey(ctx.packId, def.id));
    const saved = meta[def.id] || null;
    const isActive = Boolean(rec?.accessToken && rec.expiresAt > nowMs + TOKEN_REFRESH_SKEW_MS);
    return {
      slot: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      accent: def.accent,
      description: def.description,
      email: rec?.email || saved?.email || '',
      displayName: rec?.displayName || saved?.displayName || '',
      connectedAt: rec?.connectedAt || saved?.connectedAt || '',
      connected: isActive,
      needsReconnect: Boolean(!isActive && saved?.email),
      expiresAt: isActive ? rec.expiresAt : 0,
    };
  });
}

export function getConnectedSlotProfileMap(opts = {}) {
  const out = {};
  for (const st of getWorkspaceSlotStatuses(opts)) {
    out[st.slot] = {
      email: st.email,
      displayName: st.displayName,
      connected: st.connected,
      needsReconnect: st.needsReconnect,
    };
  }
  return out;
}
