/**
 * Browser-only client-side Firebase Google Workspace multi-account manager
 * supporting dynamic 1–5 Domain Pack workspace slots.
 *
 * Security invariant:
 * - Fresh OAuth access tokens stay strictly in an in-memory Map in the tab,
 *   and may be synced once to the authenticated server's encrypted Cloud Vault.
 * - NEVER written to localStorage, sessionStorage, IndexedDB, or logs.
 * - Only non-secret profile metadata (email, displayName, connectedAt) is persisted locally.
 */

import {
  WORKSPACE_OAUTH_SCOPES,
  normalizeWorkspaceSlotId,
  resolveWorkspaceSlots,
} from './workspace-core.js';
import {
  WORKSPACE_TOKEN_EXPIRING_SOON_MS,
  WORKSPACE_TOKEN_REFRESH_SKEW_MS,
  sanitizeVaultPackId,
} from './workspace-vault.js';
import { DEFAULT_DOMAIN_PACK_ID } from '../studio/domain-packs.js';

const LEGACY_META_STORAGE_KEY = 'ai_kb_ws_slots_v1';
const META_STORAGE_KEY = 'ai_kb_ws_slots_v2';
const TOKEN_REFRESH_SKEW_MS = WORKSPACE_TOKEN_REFRESH_SKEW_MS;
const FIREBASE_SDK_VERSION = '11.6.0';

export interface WorkspacePackContext {
  packId: string;
  slotDefs: any[];
  slots: any[];
}

export interface WorkspaceSlotMetadata {
  email: string;
  displayName: string;
  connectedAt: string;
}

export interface WorkspaceSlotStatus {
  slot: string;
  label: string;
  shortLabel: string;
  accent: string;
  description: string;
  email: string;
  displayName: string;
  connectedAt: string;
  connected: boolean;
  localActive: boolean;
  vaultBacked: boolean;
  expiringSoon: boolean;
  needsReconnect: boolean;
  expiredReason: string;
  expiresAt: number;
  expiresAtMs: number;
  ttlRemainingMs: number;
  authMode: 'google_offline' | 'firebase_popup';
  hasRefreshToken: boolean;
  autoRefreshEligible: boolean;
  lastRefreshedAtMs: number;
  refreshError: string;
  source: 'memory+vault' | 'memory' | 'vault' | 'saved_profile' | 'none';
}

const activeTokens = new Map<string, any>();
// Sanitized status summaries fetched from /api/edge/workspace/tokens/status or /state (zero secrets)
const serverVaultByPack = new Map<string, any[]>();
let cachedFirebaseConfig: any = null;
let firebaseModulesPromise: Promise<any[]> | null = null;
let firebaseAppInstance: any = null;
const changeListeners = new Set<(statuses: WorkspaceSlotStatus[]) => void>();
let cachedMetaRawV2: string | null = null;
let cachedMetaRawV1: string | null = null;
let cachedAllPackMeta: Record<string, unknown> | null = null;
let storageListenerAttached = false;

function invalidateMetadataCache(): void {
  cachedMetaRawV2 = null;
  cachedMetaRawV1 = null;
  cachedAllPackMeta = null;
}

function ensureStorageListener(): void {
  if (storageListenerAttached) return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (ev: StorageEvent) => {
    if (ev.key === null || ev.key === META_STORAGE_KEY || ev.key === LEGACY_META_STORAGE_KEY) {
      invalidateMetadataCache();
      notifyListeners();
    }
  });
}

function resolvePackContext(opts: any = {}): WorkspacePackContext {
  const pack = opts?.pack && typeof opts.pack === 'object' ? opts.pack : null;
  const packId = sanitizeVaultPackId(opts?.packId || pack?.id || DEFAULT_DOMAIN_PACK_ID);
  const slots = resolveWorkspaceSlots(opts?.slotDefs || opts?.slots || pack);
  return { packId, slotDefs: slots, slots };
}

function tokenMapKey(packId: string, slotId: string): string {
  return `${packId}:${slotId}`;
}

function notifyListeners(opts: any = {}): void {
  if (changeListeners.size === 0) return;
  const statuses = getWorkspaceSlotStatuses(opts);
  for (const fn of changeListeners) {
    try {
      fn(statuses);
    } catch (err) {
      console.warn('[workspace-auth] listener failed:', err);
    }
  }
}

export function subscribeWorkspaceAuthChanges(listener: (statuses: WorkspaceSlotStatus[]) => void): () => void {
  if (typeof listener !== 'function') return () => {};
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function readAllPackMetadataMap(): Record<string, unknown> {
  if (typeof localStorage === 'undefined') return {};
  ensureStorageListener();
  try {
    const rawV2 = localStorage.getItem(META_STORAGE_KEY);
    const rawV1 = rawV2 ? null : localStorage.getItem(LEGACY_META_STORAGE_KEY);
    if (cachedAllPackMeta && cachedMetaRawV2 === rawV2 && cachedMetaRawV1 === rawV1) {
      return cachedAllPackMeta;
    }
    let next: Record<string, unknown> = {};
    if (rawV2) {
      const parsed: unknown = JSON.parse(rawV2);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        next = parsed as Record<string, unknown>;
      }
    } else if (rawV1) {
      const parsedV1: unknown = JSON.parse(rawV1);
      if (parsedV1 && typeof parsedV1 === 'object' && !Array.isArray(parsedV1)) {
        next = { [DEFAULT_DOMAIN_PACK_ID]: parsedV1 };
      }
    }
    cachedMetaRawV2 = rawV2;
    cachedMetaRawV1 = rawV1;
    cachedAllPackMeta = next;
    return next;
  } catch (err) {
    console.warn('[workspace-auth] failed to parse slot metadata:', err);
    invalidateMetadataCache();
    return {};
  }
}

function readSlotMetadataMap(opts: any = {}): Record<string, WorkspaceSlotMetadata> {
  const { packId, slots } = resolvePackContext(opts);
  const allPacks = readAllPackMetadataMap();
  const parsed = allPacks?.[packId] as Record<string, Record<string, unknown>> | undefined;
  if (!parsed || typeof parsed !== 'object') return {};
  const out: Record<string, WorkspaceSlotMetadata> = {};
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

function writeSlotMetadataMap(mapObj: Record<string, WorkspaceSlotMetadata>, opts: any = {}): void {
  if (typeof localStorage === 'undefined') return;
  const { packId, slots } = resolvePackContext(opts);
  try {
    const allPacks = { ...readAllPackMetadataMap() };
    const safe: Record<string, WorkspaceSlotMetadata> = {};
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
    const serialized = JSON.stringify(allPacks);
    localStorage.setItem(META_STORAGE_KEY, serialized);
    cachedMetaRawV2 = serialized;
    cachedMetaRawV1 = null;
    cachedAllPackMeta = allPacks;
  } catch (err) {
    console.warn('[workspace-auth] failed to persist slot metadata:', err);
    invalidateMetadataCache();
  }
}

export function setServerWorkspaceVaultStatuses(packIdOrOpts: any = '', statuses: any[] = []): void {
  const opts = typeof packIdOrOpts === 'object' && packIdOrOpts !== null && !Array.isArray(packIdOrOpts)
    ? packIdOrOpts
    : { packId: String(packIdOrOpts || DEFAULT_DOMAIN_PACK_ID) };
  const ctx = resolvePackContext(opts);
  const incoming = Array.isArray(statuses) ? statuses : [];
  const sanitized = incoming
    .filter((s: any) => s && typeof s === 'object' && s.slot)
    .map((s: any) => ({
      slot: String(s.slot).trim().toLowerCase(),
      email: String(s.email || '').slice(0, 160),
      displayName: String(s.displayName || '').slice(0, 120),
      connectedAt: String(s.connectedAt || '').slice(0, 48),
      connected: Boolean(s.connected),
      vaultBacked: Boolean(s.vaultBacked || s.connected),
      expiringSoon: Boolean(s.expiringSoon),
      needsReconnect: Boolean(s.needsReconnect),
      expiresAtMs: Number(s.expiresAtMs || 0) || 0,
      ttlRemainingMs: Number(s.ttlRemainingMs || 0) || 0,
      expiredReason: String(s.expiredReason || '').slice(0, 200),
      authMode: s.authMode === 'google_offline' ? 'google_offline' : 'firebase_popup',
      hasRefreshToken: Boolean(s.hasRefreshToken),
      autoRefreshEligible: Boolean(s.autoRefreshEligible ?? s.hasRefreshToken),
      lastRefreshedAtMs: Number(s.lastRefreshedAtMs || 0) || 0,
      refreshError: String(s.refreshError || '').slice(0, 200),
    }));
  serverVaultByPack.set(ctx.packId, sanitized);

  // Sync strictly non-secret email/displayName hints into localStorage metadata so reconnect UX works offline/across devices
  const existingMeta = readSlotMetadataMap(ctx);
  let metaDirty = false;
  for (const s of sanitized) {
    if (s.email && (!existingMeta[s.slot] || existingMeta[s.slot].email !== s.email)) {
      existingMeta[s.slot] = {
        email: s.email,
        displayName: s.displayName || s.email,
        connectedAt: s.connectedAt || new Date().toISOString(),
      };
      metaDirty = true;
    }
  }
  if (metaDirty) writeSlotMetadataMap(existingMeta, ctx);
  notifyListeners(ctx);
}

export function clearServerWorkspaceVaultStatuses(opts: any = {}): void {
  serverVaultByPack.clear();
  notifyListeners(opts);
}

export function markLocalSlotExpired(
  slotId: string,
  { reason = 'Google Workspace OAuth token expired', packId = '', slotDefs = null, pack = null }: any = {}
): void {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) return;
  activeTokens.delete(tokenMapKey(ctx.packId, slot));
  const curList = serverVaultByPack.get(ctx.packId) || [];
  if (curList.length > 0) {
    const nextList = curList.map((entry: any) =>
      entry.slot === slot
        ? {
            ...entry,
            connected: false,
            vaultBacked: false,
            expiringSoon: false,
            needsReconnect: true,
            expiresAtMs: 0,
            ttlRemainingMs: 0,
            expiredReason: String(reason || '').slice(0, 200),
          }
        : entry
    );
    serverVaultByPack.set(ctx.packId, nextList);
  }
  notifyListeners(ctx);
}

export function exportActiveTokensForSync({ packId = '', slotDefs = null, pack = null, nowMs = Date.now() }: any = {}): any[] {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const entries: any[] = [];
  for (const def of ctx.slots) {
    const rec = activeTokens.get(tokenMapKey(ctx.packId, def.id));
    if (!rec?.accessToken) continue;
    if (!Number.isFinite(rec.expiresAt) || rec.expiresAt <= nowMs + TOKEN_REFRESH_SKEW_MS) continue;
    entries.push({
      packId: ctx.packId,
      slot: def.id,
      accessToken: rec.accessToken,
      expiresAtMs: rec.expiresAt,
      email: rec.email || '',
      displayName: rec.displayName || '',
      connectedAt: rec.connectedAt || '',
    });
  }
  return entries;
}

export async function loadFirebaseWorkspaceConfig(forceReload = false): Promise<any> {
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

async function ensureFirebaseAuthSdk(): Promise<any> {
  if (firebaseAppInstance) return firebaseAppInstance;
  const cfg = await loadFirebaseWorkspaceConfig();
  if (!firebaseModulesPromise) {
    firebaseModulesPromise = Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
    ]).catch((err) => {
      firebaseModulesPromise = null;
      throw err;
    });
  }
  const [appMod, authMod] = await firebaseModulesPromise;
  const existing = appMod.getApps().find((a: any) => a.name === 'ai-kb-workspace');
  const app = existing || appMod.initializeApp(cfg, 'ai-kb-workspace');
  const auth = authMod.getAuth(app);
  firebaseAppInstance = { app, auth, authMod };
  return firebaseAppInstance;
}

export function setInMemorySlotToken(
  slotId: string,
  { accessToken, expiresInSec = 3500, email = '', displayName = '', packId = '', slotDefs = null, pack = null }: any = {}
): void {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Access token cannot be empty.');
  const now = Date.now();
  const rawTtlSec = Number(expiresInSec);
  const validTtlSec = Number.isFinite(rawTtlSec) && rawTtlSec > 0 ? rawTtlSec : 3500;
  const expiresAt = now + Math.max(120_000, validTtlSec * 1000);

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

export async function connectWorkspaceSlot(
  slotId: string,
  { loginHint = '', packId = '', slotDefs = null, pack = null }: any = {}
): Promise<any> {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) throw new Error(`Unknown Google Workspace slot: ${slotId}`);

  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const meta = readSlotMetadataMap(ctx);
  const srvEntry = (serverVaultByPack.get(ctx.packId) || []).find((s: any) => s.slot === slot);
  const hint = String(loginHint || meta?.[slot]?.email || srvEntry?.email || '').trim();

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
  const status = getWorkspaceSlotStatuses(ctx).find(s => s.slot === slot);
  return {
    ...status,
    expiresInSec: 3500,
    expiresAtMs: status?.expiresAt || (Date.now() + 3500_000),
    packId: ctx.packId,
  };
}

export function disconnectWorkspaceSlot(
  slotId: string,
  { clearSavedEmail = false, packId = '', slotDefs = null, pack = null }: any = {}
): void {
  const ctx = resolvePackContext({ packId, slotDefs, pack });
  const slot = normalizeWorkspaceSlotId(slotId, ctx.slots);
  if (!slot) return;
  activeTokens.delete(tokenMapKey(ctx.packId, slot));
  const curList = serverVaultByPack.get(ctx.packId) || [];
  if (curList.length > 0) {
    serverVaultByPack.set(
      ctx.packId,
      curList.map((entry: any) =>
        entry.slot === slot
          ? {
              ...entry,
              email: clearSavedEmail ? '' : entry.email,
              displayName: clearSavedEmail ? '' : entry.displayName,
              connected: false,
              vaultBacked: false,
              expiringSoon: false,
              needsReconnect: false,
              expiresAtMs: 0,
              ttlRemainingMs: 0,
              expiredReason: '',
              authMode: 'firebase_popup',
              hasRefreshToken: false,
              autoRefreshEligible: false,
              lastRefreshedAtMs: 0,
              refreshError: '',
            }
          : entry
      )
    );
  }
  if (clearSavedEmail) {
    const meta = readSlotMetadataMap(ctx);
    delete meta[slot];
    writeSlotMetadataMap(meta, ctx);
  }
  notifyListeners(ctx);
}

export function getActiveWorkspaceTokens(nowMsOrOpts: number | any = Date.now(), maybeOpts: any = {}): Record<string, string> {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const out: Record<string, string> = {};
  for (const def of ctx.slots) {
    const key = tokenMapKey(ctx.packId, def.id);
    const rec = activeTokens.get(key);
    if (!rec?.accessToken) continue;
    if (!Number.isFinite(rec.expiresAt) || rec.expiresAt <= nowMs + TOKEN_REFRESH_SKEW_MS) {
      activeTokens.delete(key);
      continue;
    }
    out[def.id] = rec.accessToken;
  }
  return out;
}

export function buildWorkspaceTokenHeader(nowMsOrOpts: number | any = Date.now(), maybeOpts: any = {}): Record<string, string> {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const tokens = getActiveWorkspaceTokens(nowMs, ctx);
  const headers: Record<string, string> = {
    'X-Domain-Pack-Id': ctx.packId,
  };
  if (Object.keys(tokens).length > 0) {
    headers['X-Google-Workspace-Tokens'] = JSON.stringify(tokens);
  }
  return headers;
}

export function getWorkspaceSlotStatuses(nowMsOrOpts: number | any = Date.now(), maybeOpts: any = {}): WorkspaceSlotStatus[] {
  const nowMs = typeof nowMsOrOpts === 'number' ? nowMsOrOpts : Date.now();
  const opts = typeof nowMsOrOpts === 'object' && nowMsOrOpts !== null ? nowMsOrOpts : maybeOpts;
  const ctx = resolvePackContext(opts);
  const meta = readSlotMetadataMap(ctx);
  const srvRows = serverVaultByPack.get(ctx.packId) || [];
  const srvMap = new Map(srvRows.map((r: any) => [r.slot, r]));

  return ctx.slots.map((def: any): WorkspaceSlotStatus => {
    const rec = activeTokens.get(tokenMapKey(ctx.packId, def.id));
    const saved = meta[def.id] || null;
    const srv = srvMap.get(def.id) || null;
    const localActive = Boolean(rec?.accessToken && rec.expiresAt > nowMs + TOKEN_REFRESH_SKEW_MS);
    const srvExpiresMs = Number(srv?.expiresAtMs || 0);
    const srvValid = Boolean(srv && srv.connected && (!srvExpiresMs || srvExpiresMs > nowMs + TOKEN_REFRESH_SKEW_MS));
    const isConnected = localActive || srvValid;
    const expiresAt = localActive ? rec.expiresAt : srvValid ? srvExpiresMs : 0;
    const ttlRemainingMs = isConnected && expiresAt > 0 ? Math.max(0, expiresAt - nowMs) : 0;
    const expiringSoon = Boolean(isConnected && expiresAt > 0 && ttlRemainingMs <= WORKSPACE_TOKEN_EXPIRING_SOON_MS);
    const email = rec?.email || srv?.email || saved?.email || '';
    const displayName = rec?.displayName || srv?.displayName || saved?.displayName || '';
    const connectedAt = rec?.connectedAt || srv?.connectedAt || saved?.connectedAt || '';
    const needsReconnect = Boolean(!isConnected && (srv?.needsReconnect || saved?.email || email));

    return {
      slot: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      accent: def.accent,
      description: def.description,
      email,
      displayName,
      connectedAt,
      connected: isConnected,
      localActive,
      vaultBacked: Boolean(srvValid),
      expiringSoon,
      needsReconnect,
      expiredReason: !isConnected ? String(srv?.expiredReason || '') : '',
      expiresAt,
      expiresAtMs: expiresAt,
      ttlRemainingMs,
      authMode: srv?.authMode === 'google_offline' ? 'google_offline' : 'firebase_popup',
      hasRefreshToken: Boolean(srv?.hasRefreshToken),
      autoRefreshEligible: Boolean(srv?.autoRefreshEligible ?? srv?.hasRefreshToken),
      lastRefreshedAtMs: Number(srv?.lastRefreshedAtMs || 0) || 0,
      refreshError: String(srv?.refreshError || ''),
      source: localActive && srvValid ? 'memory+vault' : localActive ? 'memory' : srvValid ? 'vault' : email ? 'saved_profile' : 'none',
    };
  });
}

export function hasAnyWorkspaceConnection(opts: any = {}): boolean {
  return getWorkspaceSlotStatuses(opts).some(s => s.connected);
}

export function getConnectedSlotProfileMap(opts: any = {}): Record<string, any> {
  const out: Record<string, any> = {};
  for (const st of getWorkspaceSlotStatuses(opts)) {
    out[st.slot] = {
      email: st.email,
      displayName: st.displayName,
      connected: st.connected,
      vaultBacked: st.vaultBacked,
      needsReconnect: st.needsReconnect,
      expiringSoon: st.expiringSoon,
    };
  }
  return out;
}

export async function signInFirebaseAppGoogle(): Promise<{ idToken: string; uid: string; email: string; displayName: string }> {
  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await authMod.signInWithPopup(auth, provider);
  const user = result?.user;
  if (!user) throw new Error('Firebase Google sign-in did not return a user.');
  const idToken = await user.getIdToken(true);
  return {
    idToken,
    uid: String(user.uid || ''),
    email: String(user.email || '').trim().toLowerCase(),
    displayName: String(user.displayName || user.email || '').trim(),
  };
}

export async function signInFirebaseAppEmail(email: string, password: string): Promise<{ idToken: string; uid: string; email: string; displayName: string }> {
  const cleanEmail = String(email || '').trim();
  const cleanPass = String(password || '');
  if (!cleanEmail || !cleanPass) {
    throw new Error('Email and password are required.');
  }
  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const result = await authMod.signInWithEmailAndPassword(auth, cleanEmail, cleanPass);
  const user = result?.user;
  if (!user) throw new Error('Firebase email sign-in did not return a user.');
  const idToken = await user.getIdToken(true);
  return {
    idToken,
    uid: String(user.uid || ''),
    email: String(user.email || cleanEmail).trim().toLowerCase(),
    displayName: String(user.displayName || cleanEmail.split('@')[0] || '').trim(),
  };
}

export async function signUpFirebaseAppEmail(
  email: string,
  password: string,
  displayName = ''
): Promise<{ idToken: string; uid: string; email: string; displayName: string }> {
  const cleanEmail = String(email || '').trim();
  const cleanPass = String(password || '');
  const cleanName = String(displayName || '').trim();
  if (!cleanEmail || cleanPass.length < 6) {
    throw new Error('Valid email and password (6+ characters) are required.');
  }
  const { auth, authMod } = await ensureFirebaseAuthSdk();
  const result = await authMod.createUserWithEmailAndPassword(auth, cleanEmail, cleanPass);
  const user = result?.user;
  if (!user) throw new Error('Firebase account creation did not return a user.');
  if (cleanName && typeof authMod.updateProfile === 'function') {
    try {
      await authMod.updateProfile(user, { displayName: cleanName });
    } catch (err) {
      console.warn('[workspace-auth] failed to update profile displayName:', err);
    }
  }
  const idToken = await user.getIdToken(true);
  return {
    idToken,
    uid: String(user.uid || ''),
    email: String(user.email || cleanEmail).trim().toLowerCase(),
    displayName: String(cleanName || user.displayName || cleanEmail.split('@')[0] || '').trim(),
  };
}
