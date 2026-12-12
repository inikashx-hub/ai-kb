/**
 * Browser-only client-side Firebase Google Workspace multi-account manager
 * for 5 SBI PO 2027 subject slots: reasoning, maths, english, ga, misc.
 *
 * Security invariant:
 * - OAuth access tokens stay strictly in an in-memory Map for the active tab.
 * - NEVER written to localStorage, sessionStorage, IndexedDB, SQLite, or logs.
 * - Only non-secret profile metadata (email, displayName, connectedAt) is persisted.
 */

import { WORKSPACE_OAUTH_SCOPES, WORKSPACE_SLOTS, normalizeWorkspaceSlotId } from './workspace-core.mjs';

const META_STORAGE_KEY = 'ai_kb_ws_slots_v1';
const TOKEN_REFRESH_SKEW_MS = 60_000;
const FIREBASE_SDK_VERSION = '11.6.0';

const activeTokens = new Map();
let cachedFirebaseConfig = null;
let firebaseModulesPromise = null;
let firebaseAppInstance = null;
const changeListeners = new Set();

function notifyListeners() {
  for (const fn of changeListeners) {
    try {
      fn(getWorkspaceSlotStatuses());
    } catch {}
  }
}

export function subscribeWorkspaceAuthChanges(listener) {
  if (typeof listener !== 'function') return () => {};
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function readSlotMetadataMap() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out = {};
    for (const def of WORKSPACE_SLOTS) {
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
  } catch {
    return {};
  }
}

function writeSlotMetadataMap(mapObj) {
  if (typeof localStorage === 'undefined') return;
  try {
    const safe = {};
    for (const def of WORKSPACE_SLOTS) {
      const entry = mapObj?.[def.id];
      if (!entry?.email) continue;
      safe[def.id] = {
        email: String(entry.email || '').slice(0, 160),
        displayName: String(entry.displayName || '').slice(0, 120),
        connectedAt: String(entry.connectedAt || '').slice(0, 48),
      };
    }
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(safe));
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

export function setInMemorySlotToken(slotId, { accessToken, expiresInSec = 3500, email = '', displayName = '' } = {}) {
  const slot = normalizeWorkspaceSlotId(slotId);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Access token cannot be empty.');
  const now = Date.now();
  const expiresAt = now + Math.max(120_000, Number(expiresInSec || 3500) * 1000);

  activeTokens.set(slot, {
    accessToken: token,
    expiresAt,
    email: String(email || '').slice(0, 160),
    displayName: String(displayName || '').slice(0, 120),
    connectedAt: new Date(now).toISOString(),
    scopes: [...WORKSPACE_OAUTH_SCOPES],
  });

  if (email) {
    const meta = readSlotMetadataMap();
    meta[slot] = {
      email: String(email).slice(0, 160),
      displayName: String(displayName || email).slice(0, 120),
      connectedAt: new Date(now).toISOString(),
    };
    writeSlotMetadataMap(meta);
  }
  notifyListeners();
}

export async function connectWorkspaceSlot(slotId, { loginHint = '' } = {}) {
  const slot = normalizeWorkspaceSlotId(slotId);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);

  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const meta = readSlotMetadataMap();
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
  });
  return getWorkspaceSlotStatuses().find(s => s.slot === slot);
}

export function disconnectWorkspaceSlot(slotId, { clearSavedEmail = false } = {}) {
  const slot = normalizeWorkspaceSlotId(slotId);
  if (!slot) return;
  activeTokens.delete(slot);
  if (clearSavedEmail) {
    const meta = readSlotMetadataMap();
    delete meta[slot];
    writeSlotMetadataMap(meta);
  }
  notifyListeners();
}

export function getActiveWorkspaceTokens(nowMs = Date.now()) {
  const out = {};
  for (const def of WORKSPACE_SLOTS) {
    const rec = activeTokens.get(def.id);
    if (!rec?.accessToken) continue;
    if (rec.expiresAt <= nowMs + TOKEN_REFRESH_SKEW_MS) {
      activeTokens.delete(def.id);
      continue;
    }
    out[def.id] = rec.accessToken;
  }
  return out;
}

export function buildWorkspaceTokenHeader(nowMs = Date.now()) {
  const tokens = getActiveWorkspaceTokens(nowMs);
  if (Object.keys(tokens).length === 0) return {};
  return {
    'X-Google-Workspace-Tokens': JSON.stringify(tokens),
  };
}

export function getWorkspaceSlotStatuses(nowMs = Date.now()) {
  const meta = readSlotMetadataMap();
  return WORKSPACE_SLOTS.map(def => {
    const rec = activeTokens.get(def.id);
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

export function getConnectedSlotProfileMap() {
  const out = {};
  for (const st of getWorkspaceSlotStatuses()) {
    out[st.slot] = {
      email: st.email,
      displayName: st.displayName,
      connected: st.connected,
      needsReconnect: st.needsReconnect,
    };
  }
  return out;
}
