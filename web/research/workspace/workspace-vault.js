/**
 * Pure runtime-agnostic Google Workspace OAuth token vault helpers.
 */
import { DEFAULT_DOMAIN_PACK_ID } from '../studio/domain-packs.js';
import { WORKSPACE_OAUTH_SCOPES, normalizeWorkspaceSlotId } from './workspace-core.js';
import { mergeWorkspaceTokenMaps, resolveWorkspaceSlots, sanitizeAccessToken, } from './workspace-core.js';
export { sanitizeAccessToken, mergeWorkspaceTokenMaps };
export const WORKSPACE_TOKEN_DEFAULT_TTL_SEC = 3500;
export const WORKSPACE_TOKEN_REFRESH_SKEW_MS = 60_000;
export const WORKSPACE_TOKEN_AUTO_REFRESH_WINDOW_MS = 5 * 60_000;
export const WORKSPACE_TOKEN_EXPIRING_SOON_MS = 10 * 60_000;
export const WORKSPACE_EXPIRED_NOTIFY_COOLDOWN_MS = 30 * 60_000;
export const WORKSPACE_EXPIRING_NOTIFY_COOLDOWN_MS = 20 * 60_000;
export function sanitizeVaultPackId(rawPackId = '') {
    const clean = String(rawPackId || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, 64);
    return clean || DEFAULT_DOMAIN_PACK_ID;
}
export function sanitizeRefreshToken(rawToken = '') {
    if (typeof rawToken !== 'string')
        return '';
    const clean = rawToken.replace(/[\r\n\x00-\x1f]/g, '').trim();
    if (clean.length < 16 || clean.length > 4096)
        return '';
    return clean;
}
function sanitizeScopes(rawScopes) {
    const list = Array.isArray(rawScopes) ? rawScopes : [];
    const clean = [];
    for (const s of list) {
        const val = String(s || '').trim().slice(0, 160);
        if (val && !clean.includes(val))
            clean.push(val);
        if (clean.length >= 16)
            break;
    }
    return clean.length ? clean : [...WORKSPACE_OAUTH_SCOPES];
}
function sanitizeProfileField(raw, maxLen) {
    return String(raw || '').replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, maxLen);
}
function resolveVaultAuthMode(refreshToken, source, authModeHint) {
    return refreshToken || source === 'google_oauth_offline' || authModeHint === 'google_offline'
        ? 'google_offline'
        : 'firebase_popup';
}
export function createEmptyWorkspaceVault(nowMs = Date.now()) {
    return {
        version: 1,
        updatedAt: new Date(nowMs).toISOString(),
        packs: {},
    };
}
export function normalizeWorkspaceTokenEntry(input = {}, { packId = '', slotDefs = null, nowMs = Date.now(), allowMissingTokenIfExpired = false } = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return null;
    const slots = resolveWorkspaceSlots(slotDefs);
    const slot = normalizeWorkspaceSlotId(input.slot || input.slotId || '', slots);
    if (!slot)
        return null;
    const cleanPackId = sanitizeVaultPackId(input.packId || packId);
    const token = sanitizeAccessToken(input.accessToken || '');
    const refreshToken = sanitizeRefreshToken(input.refreshToken || '');
    const statusHint = String(input.status || '').trim().toLowerCase();
    const isMarkedExpired = statusHint === 'expired' || statusHint === 'revoked' || Boolean(input.expiredAtMs);
    if (!token && !refreshToken && !(allowMissingTokenIfExpired && isMarkedExpired)) {
        return null;
    }
    let expiresAtMs = Number(input.expiresAtMs || input.expiresAt || 0);
    if (token && (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0)) {
        const ttlSec = Math.max(120, Math.min(86_400, Number(input.expiresInSec || WORKSPACE_TOKEN_DEFAULT_TTL_SEC) || WORKSPACE_TOKEN_DEFAULT_TTL_SEC));
        expiresAtMs = nowMs + ttlSec * 1000;
    }
    const nowIso = new Date(nowMs).toISOString();
    const connectedAt = String(input.connectedAt || nowIso).slice(0, 48);
    const updatedAt = String(input.updatedAt || nowIso).slice(0, 48);
    const email = sanitizeProfileField(input.email, 160);
    const displayName = sanitizeProfileField(input.displayName || email, 120);
    const source = sanitizeProfileField(input.source || (refreshToken ? 'google_oauth_offline' : 'firebase_popup'), 32);
    const authMode = resolveVaultAuthMode(refreshToken, source, input.authMode);
    return {
        packId: cleanPackId,
        slot,
        accessToken: statusHint === 'revoked' || (isMarkedExpired && !token) ? '' : token,
        refreshToken,
        authMode,
        expiresAtMs: token ? Math.trunc(expiresAtMs) : 0,
        lastRefreshedAtMs: Number(input.lastRefreshedAtMs || 0) || 0,
        refreshError: String(input.refreshError || '').slice(0, 200),
        email,
        displayName,
        scopes: sanitizeScopes(input.scopes),
        connectedAt,
        updatedAt,
        status: statusHint === 'revoked' ? 'revoked' : (isMarkedExpired && !token ? 'expired' : 'connected'),
        expiredAtMs: Number(input.expiredAtMs || 0) || 0,
        expiredReason: String(input.expiredReason || '').slice(0, 200),
        lastExpiredNotifiedMs: Number(input.lastExpiredNotifiedMs || 0) || 0,
        lastExpiringNotifiedMs: Number(input.lastExpiringNotifiedMs || 0) || 0,
        source,
    };
}
function normalizeVaultPackMap(cleanPackId, slotMap) {
    const normalizedPack = {};
    if (!slotMap || typeof slotMap !== 'object' || Array.isArray(slotMap))
        return normalizedPack;
    for (const [rawSlotKey, rawRec] of Object.entries(slotMap)) {
        const cleanSlotKey = String(rawSlotKey || '').trim().toLowerCase().slice(0, 32);
        if (!cleanSlotKey || !rawRec || typeof rawRec !== 'object')
            continue;
        const token = sanitizeAccessToken(rawRec.accessToken || '');
        const refreshToken = sanitizeRefreshToken(rawRec.refreshToken || '');
        const status = String(rawRec.status || '').trim().toLowerCase();
        const email = sanitizeProfileField(rawRec.email, 160);
        if (!token && !refreshToken && status !== 'expired' && status !== 'revoked' && !email)
            continue;
        const source = sanitizeProfileField(rawRec.source || (refreshToken ? 'google_oauth_offline' : 'firebase_popup'), 32);
        const authMode = resolveVaultAuthMode(refreshToken, source, rawRec.authMode);
        normalizedPack[cleanSlotKey] = {
            packId: cleanPackId,
            slot: cleanSlotKey,
            accessToken: token,
            refreshToken,
            authMode,
            expiresAtMs: (() => { const n = Number(rawRec.expiresAtMs || 0); return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0; })(),
            lastRefreshedAtMs: Number(rawRec.lastRefreshedAtMs || 0) || 0,
            refreshError: String(rawRec.refreshError || '').slice(0, 200),
            email,
            displayName: sanitizeProfileField(rawRec.displayName || email, 120),
            scopes: sanitizeScopes(rawRec.scopes),
            connectedAt: String(rawRec.connectedAt || '').slice(0, 48),
            updatedAt: String(rawRec.updatedAt || '').slice(0, 48),
            status: status === 'revoked' ? 'revoked' : (token ? 'connected' : 'expired'),
            expiredAtMs: Number(rawRec.expiredAtMs || 0) || 0,
            expiredReason: String(rawRec.expiredReason || '').slice(0, 200),
            lastExpiredNotifiedMs: Number(rawRec.lastExpiredNotifiedMs || 0) || 0,
            lastExpiringNotifiedMs: Number(rawRec.lastExpiringNotifiedMs || 0) || 0,
            source,
        };
    }
    return normalizedPack;
}
function cloneVaultRootShallow(rawVault, nowMs) {
    const base = createEmptyWorkspaceVault(nowMs);
    if (!rawVault || typeof rawVault !== 'object' || Array.isArray(rawVault))
        return base;
    if (rawVault.updatedAt)
        base.updatedAt = String(rawVault.updatedAt).slice(0, 48);
    const rawPacks = rawVault.packs && typeof rawVault.packs === 'object' && !Array.isArray(rawVault.packs)
        ? rawVault.packs
        : {};
    base.packs = { ...rawPacks };
    return base;
}
export function normalizeWorkspaceVaultStore(rawVault = null, { nowMs = Date.now() } = {}) {
    const base = createEmptyWorkspaceVault(nowMs);
    if (!rawVault || typeof rawVault !== 'object' || Array.isArray(rawVault)) {
        return base;
    }
    if (rawVault.updatedAt) {
        base.updatedAt = String(rawVault.updatedAt).slice(0, 48);
    }
    const rawPacks = rawVault.packs && typeof rawVault.packs === 'object' && !Array.isArray(rawVault.packs)
        ? rawVault.packs
        : {};
    for (const [rawPackId, slotMap] of Object.entries(rawPacks)) {
        const cleanPackId = sanitizeVaultPackId(rawPackId);
        const normalizedPack = normalizeVaultPackMap(cleanPackId, slotMap);
        if (Object.keys(normalizedPack).length > 0) {
            base.packs[cleanPackId] = normalizedPack;
        }
    }
    return base;
}
export function upsertVaultSlotRecords(rawVault = null, entries = [], { packId = '', slotDefs = null, nowMs = Date.now() } = {}) {
    const vault = cloneVaultRootShallow(rawVault, nowMs);
    const list = Array.isArray(entries) ? entries : [entries];
    const updatedSlots = [];
    const cleanPackId = sanitizeVaultPackId(packId);
    const clonedPackIds = new Set();
    for (const item of list) {
        const norm = normalizeWorkspaceTokenEntry(item, {
            packId: item?.packId || cleanPackId,
            slotDefs,
            nowMs,
            allowMissingTokenIfExpired: false,
        });
        if (!norm)
            continue;
        if (!clonedPackIds.has(norm.packId)) {
            vault.packs[norm.packId] = normalizeVaultPackMap(norm.packId, vault.packs[norm.packId]);
            clonedPackIds.add(norm.packId);
        }
        const prev = vault.packs[norm.packId][norm.slot];
        const clearRefresh = item?.clearRefreshToken === true;
        const effectiveRefreshToken = norm.refreshToken || (clearRefresh ? '' : String(prev?.refreshToken || ''));
        const effectiveAuthMode = effectiveRefreshToken ? 'google_offline' : norm.authMode;
        vault.packs[norm.packId][norm.slot] = {
            ...norm,
            refreshToken: effectiveRefreshToken,
            authMode: effectiveAuthMode,
            lastRefreshedAtMs: norm.lastRefreshedAtMs || Number(prev?.lastRefreshedAtMs || 0) || 0,
            refreshError: '',
            email: norm.email || prev?.email || '',
            displayName: norm.displayName || prev?.displayName || norm.email || '',
            connectedAt: norm.connectedAt || prev?.connectedAt || new Date(nowMs).toISOString(),
            expiredAtMs: 0,
            expiredReason: '',
            lastExpiredNotifiedMs: 0,
            lastExpiringNotifiedMs: 0,
        };
        updatedSlots.push(norm.slot);
    }
    if (updatedSlots.length > 0) {
        vault.updatedAt = new Date(nowMs).toISOString();
    }
    return { vault, updatedSlots };
}
export function markVaultSlotExpired(rawVault = null, { packId = DEFAULT_DOMAIN_PACK_ID, slot = '', reason = 'OAuth access token expired', revoked = false, nowMs = Date.now(), cooldownMs = WORKSPACE_EXPIRED_NOTIFY_COOLDOWN_MS, } = {}) {
    const vault = cloneVaultRootShallow(rawVault, nowMs);
    const cleanPackId = sanitizeVaultPackId(packId);
    const cleanSlot = String(slot || '').trim().toLowerCase();
    if (!cleanSlot || !vault.packs[cleanPackId]?.[cleanSlot]) {
        return { vault, changed: false, shouldNotify: false };
    }
    vault.packs[cleanPackId] = normalizeVaultPackMap(cleanPackId, vault.packs[cleanPackId]);
    if (!vault.packs[cleanPackId][cleanSlot]) {
        return { vault, changed: false, shouldNotify: false };
    }
    const prev = vault.packs[cleanPackId][cleanSlot];
    const lastNotified = Number(prev.lastExpiredNotifiedMs || 0);
    const shouldNotify = nowMs - lastNotified >= cooldownMs;
    const hadLiveToken = Boolean(prev.accessToken) || (prev.status !== 'expired' && prev.status !== 'revoked');
    vault.packs[cleanPackId][cleanSlot] = {
        ...prev,
        accessToken: '',
        refreshToken: revoked ? '' : prev.refreshToken,
        status: revoked ? 'revoked' : 'expired',
        expiredAtMs: prev.expiredAtMs || nowMs,
        expiredReason: String(reason || 'OAuth access token expired').slice(0, 200),
        refreshError: revoked ? String(reason || 'Refresh token revoked').slice(0, 200) : prev.refreshError,
        updatedAt: new Date(nowMs).toISOString(),
        lastExpiredNotifiedMs: shouldNotify ? nowMs : lastNotified,
    };
    vault.updatedAt = new Date(nowMs).toISOString();
    return { vault, changed: hadLiveToken || shouldNotify || revoked, shouldNotify, record: vault.packs[cleanPackId][cleanSlot] };
}
export function markVaultSlotExpiringNotified(rawVault = null, { packId = DEFAULT_DOMAIN_PACK_ID, slot = '', nowMs = Date.now(), cooldownMs = WORKSPACE_EXPIRING_NOTIFY_COOLDOWN_MS, } = {}) {
    const vault = cloneVaultRootShallow(rawVault, nowMs);
    const cleanPackId = sanitizeVaultPackId(packId);
    const cleanSlot = String(slot || '').trim().toLowerCase();
    if (!cleanSlot || !vault.packs[cleanPackId]?.[cleanSlot]) {
        return { vault, changed: false, shouldNotify: false };
    }
    vault.packs[cleanPackId] = normalizeVaultPackMap(cleanPackId, vault.packs[cleanPackId]);
    const prev = vault.packs[cleanPackId]?.[cleanSlot];
    if (!prev || !prev.accessToken)
        return { vault, changed: false, shouldNotify: false };
    const lastNotified = Number(prev.lastExpiringNotifiedMs || 0);
    if (nowMs - lastNotified < cooldownMs) {
        return { vault, changed: false, shouldNotify: false };
    }
    vault.packs[cleanPackId][cleanSlot] = {
        ...prev,
        lastExpiringNotifiedMs: nowMs,
    };
    vault.updatedAt = new Date(nowMs).toISOString();
    return { vault, changed: true, shouldNotify: true, record: vault.packs[cleanPackId][cleanSlot] };
}
export function removeVaultSlotRecord(rawVault = null, { packId = DEFAULT_DOMAIN_PACK_ID, slot = '', nowMs = Date.now() } = {}) {
    const vault = cloneVaultRootShallow(rawVault, nowMs);
    const cleanPackId = sanitizeVaultPackId(packId);
    const cleanSlot = String(slot || '').trim().toLowerCase();
    if (!cleanSlot || !vault.packs[cleanPackId] || !(cleanSlot in vault.packs[cleanPackId])) {
        return { vault, removed: false };
    }
    vault.packs[cleanPackId] = { ...vault.packs[cleanPackId] };
    delete vault.packs[cleanPackId][cleanSlot];
    if (Object.keys(vault.packs[cleanPackId]).length === 0) {
        delete vault.packs[cleanPackId];
    }
    vault.updatedAt = new Date(nowMs).toISOString();
    return { vault, removed: true };
}
export function needsVaultTokenRefresh(rec = null, { nowMs = Date.now(), refreshWindowMs = WORKSPACE_TOKEN_AUTO_REFRESH_WINDOW_MS } = {}) {
    if (!rec || typeof rec !== 'object')
        return false;
    if (!sanitizeRefreshToken(rec.refreshToken || ''))
        return false;
    if (rec.status === 'revoked')
        return false;
    const hasToken = Boolean(sanitizeAccessToken(rec.accessToken || ''));
    if (!hasToken || rec.status === 'expired')
        return true;
    const expiresAtMs = Number(rec.expiresAtMs || 0);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0)
        return true;
    return expiresAtMs - nowMs <= refreshWindowMs;
}
export async function refreshGoogleOAuthAccessToken({ refreshToken = '', clientId = '', clientSecret = '', fetchImpl = globalThis.fetch, nowMs = Date.now(), timeoutMs = 10_000, signal, } = {}) {
    const cleanRefresh = sanitizeRefreshToken(refreshToken);
    const cleanId = String(clientId || '').trim();
    const cleanSecret = String(clientSecret || '').trim();
    if (!cleanRefresh) {
        return { ok: false, revoked: false, error: 'Missing Google refresh token.' };
    }
    if (!cleanId || !cleanSecret) {
        return { ok: false, revoked: false, error: 'Google OAuth client credentials are not configured on the server.' };
    }
    if (typeof fetchImpl !== 'function') {
        return { ok: false, revoked: false, error: 'Fetch client unavailable for Google token refresh.' };
    }
    const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 60_000) : 10_000;
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(signal?.reason);
    if (signal) {
        if (signal.aborted) {
            controller.abort(signal.reason);
        }
        else {
            signal.addEventListener('abort', onExternalAbort, { once: true });
        }
    }
    const timer = setTimeout(() => {
        controller.abort(new Error('Google OAuth token refresh timed out.'));
    }, effectiveTimeoutMs);
    let resp;
    let rawText = '';
    try {
        resp = await fetchImpl('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                client_id: cleanId,
                client_secret: cleanSecret,
                refresh_token: cleanRefresh,
            }).toString(),
            signal: controller.signal,
        });
        rawText = await resp.text().catch(() => '');
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'Network error refreshing Google OAuth token.');
        return { ok: false, revoked: false, error: msg };
    }
    finally {
        clearTimeout(timer);
        if (signal) {
            signal.removeEventListener('abort', onExternalAbort);
        }
    }
    let data = {};
    try {
        const parsed = JSON.parse(rawText || '{}');
        data = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : {};
    }
    catch {
        return { ok: false, revoked: false, error: `Google token endpoint returned invalid JSON (HTTP ${resp.status}).` };
    }
    const errCode = String(data?.error || '').trim().toLowerCase();
    if (!resp.ok || errCode) {
        const revoked = errCode === 'invalid_grant' || errCode === 'unauthorized_client';
        const msg = String(data?.error_description || data?.error || `Google token refresh failed (HTTP ${resp.status})`).slice(0, 200);
        return { ok: false, revoked, error: msg };
    }
    const accessToken = sanitizeAccessToken(typeof data?.access_token === 'string' ? data.access_token : '');
    if (!accessToken) {
        return { ok: false, revoked: false, error: 'Google refresh response omitted access_token.' };
    }
    const expiresInSec = Math.max(120, Math.min(86_400, Number(data?.expires_in || WORKSPACE_TOKEN_DEFAULT_TTL_SEC) || WORKSPACE_TOKEN_DEFAULT_TTL_SEC));
    const rotatedRefresh = sanitizeRefreshToken(typeof data?.refresh_token === 'string' ? data.refresh_token : '');
    return {
        ok: true,
        revoked: false,
        accessToken,
        refreshToken: rotatedRefresh || cleanRefresh,
        expiresAtMs: Math.trunc(nowMs + expiresInSec * 1000),
        lastRefreshedAtMs: nowMs,
        scope: String(data?.scope || '').trim(),
    };
}
export function evaluateVaultSlotLifecycle(rec = null, { nowMs = Date.now(), skewMs = WORKSPACE_TOKEN_REFRESH_SKEW_MS, expiringSoonMs = WORKSPACE_TOKEN_EXPIRING_SOON_MS, } = {}) {
    if (!rec || typeof rec !== 'object') {
        return {
            active: false,
            expiringSoon: false,
            needsReconnect: false,
            canAutoRefresh: false,
            status: 'disconnected',
            expiresAtMs: 0,
            ttlRemainingMs: 0,
        };
    }
    const hasToken = Boolean(sanitizeAccessToken(rec.accessToken || ''));
    const hasRefresh = Boolean(sanitizeRefreshToken(rec.refreshToken || ''));
    const rawExp = Number(rec.expiresAtMs || 0);
    const expiresAtMs = Number.isFinite(rawExp) && rawExp > 0 ? rawExp : 0;
    const ttlRemainingMs = expiresAtMs > 0 ? Math.max(0, expiresAtMs - nowMs) : 0;
    const active = Boolean(hasToken && expiresAtMs > nowMs + skewMs && rec.status !== 'expired' && rec.status !== 'revoked');
    const canAutoRefresh = Boolean(hasRefresh && rec.status !== 'revoked');
    const expiringSoon = Boolean(active && !canAutoRefresh && ttlRemainingMs <= expiringSoonMs);
    const needsReconnect = Boolean(!active && !canAutoRefresh && (rec.email || rec.status === 'expired' || rec.status === 'revoked' || expiresAtMs > 0));
    const status = active
        ? (expiringSoon ? 'expiring_soon' : 'connected')
        : canAutoRefresh
            ? 'connected'
            : rec.status === 'revoked'
                ? 'revoked'
                : needsReconnect
                    ? 'expired'
                    : 'disconnected';
    return {
        active,
        expiringSoon,
        needsReconnect,
        canAutoRefresh,
        status,
        expiresAtMs: active ? expiresAtMs : 0,
        ttlRemainingMs: active ? ttlRemainingMs : 0,
    };
}
export function resolveActiveVaultTokensForPack(rawVault = null, { packId = DEFAULT_DOMAIN_PACK_ID, slotDefs = null, nowMs = Date.now(), skewMs = WORKSPACE_TOKEN_REFRESH_SKEW_MS, } = {}) {
    const cleanPackId = sanitizeVaultPackId(packId);
    const slots = resolveWorkspaceSlots(slotDefs);
    const rawPacks = rawVault && typeof rawVault === 'object' && !Array.isArray(rawVault) && rawVault.packs && typeof rawVault.packs === 'object' && !Array.isArray(rawVault.packs)
        ? rawVault.packs
        : {};
    const packMap = normalizeVaultPackMap(cleanPackId, rawPacks[cleanPackId]);
    const tokens = {};
    const expiredSlots = [];
    const expiringSoonSlots = [];
    const refreshCandidates = [];
    for (const def of slots) {
        const rec = packMap[def.id];
        if (!rec)
            continue;
        const life = evaluateVaultSlotLifecycle(rec, { nowMs, skewMs });
        if (needsVaultTokenRefresh(rec, { nowMs })) {
            refreshCandidates.push({
                slot: def.id,
                label: def.label,
                email: rec.email,
                refreshToken: rec.refreshToken,
            });
        }
        if (life.active) {
            tokens[def.id] = rec.accessToken;
            if (life.expiringSoon) {
                expiringSoonSlots.push({ slot: def.id, label: def.label, ttlRemainingMs: life.ttlRemainingMs, email: rec.email });
            }
        }
        else if (!life.canAutoRefresh && (rec.accessToken || rec.status === 'connected')) {
            expiredSlots.push({ slot: def.id, label: def.label, email: rec.email });
        }
    }
    return { tokens, expiredSlots, expiringSoonSlots, refreshCandidates };
}
export function summarizeVaultSlotStatuses(rawVault = null, { packId = DEFAULT_DOMAIN_PACK_ID, slotDefs = null, nowMs = Date.now(), skewMs = WORKSPACE_TOKEN_REFRESH_SKEW_MS, } = {}) {
    const cleanPackId = sanitizeVaultPackId(packId);
    const slots = resolveWorkspaceSlots(slotDefs);
    const rawPacks = rawVault && typeof rawVault === 'object' && !Array.isArray(rawVault) && rawVault.packs && typeof rawVault.packs === 'object' && !Array.isArray(rawVault.packs)
        ? rawVault.packs
        : {};
    const packMap = normalizeVaultPackMap(cleanPackId, rawPacks[cleanPackId]);
    return slots.map(def => {
        const rec = packMap[def.id] || null;
        const life = evaluateVaultSlotLifecycle(rec, { nowMs, skewMs });
        const hasRefreshToken = Boolean(sanitizeRefreshToken(rec?.refreshToken || ''));
        const authMode = rec?.authMode === 'google_offline' || hasRefreshToken ? 'google_offline' : (rec ? 'firebase_popup' : '');
        return {
            slot: def.id,
            packId: cleanPackId,
            label: def.label,
            shortLabel: def.shortLabel,
            accent: def.accent,
            description: def.description,
            email: rec?.email || '',
            displayName: rec?.displayName || '',
            connectedAt: rec?.connectedAt || '',
            updatedAt: rec?.updatedAt || '',
            connected: life.active,
            vaultBacked: Boolean(rec),
            expiringSoon: life.expiringSoon,
            needsReconnect: life.needsReconnect,
            status: life.status,
            authMode,
            hasRefreshToken,
            autoRefreshEligible: life.canAutoRefresh,
            lastRefreshedAtMs: Number(rec?.lastRefreshedAtMs || 0) || 0,
            refreshError: String(rec?.refreshError || ''),
            expiredReason: life.active ? '' : (rec?.expiredReason || ''),
            expiresAtMs: life.expiresAtMs,
            ttlRemainingMs: life.ttlRemainingMs,
            scopes: Array.isArray(rec?.scopes) ? [...rec.scopes] : [],
            source: rec?.source || '',
        };
    });
}
export function formatWorkspaceTtlShort(ttlRemainingMs = 0) {
    const ms = Math.max(0, Number(ttlRemainingMs || 0));
    if (ms <= 0)
        return '';
    const mins = Math.ceil(ms / 60_000);
    if (mins >= 60) {
        const hrs = Math.floor(mins / 60);
        const rem = mins % 60;
        return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
    }
    return `${mins}m`;
}
export function isWorkspaceAuthFailure(status = 0, message = '') {
    const code = Number(status || 0);
    const msg = String(message || '').toLowerCase();
    if (code === 401)
        return true;
    if (/\b(?:invalid authentication credentials|invalid credentials|token has been expired or revoked|oauth token expired|invalid_token|unauthenticated)\b/i.test(msg)) {
        return true;
    }
    return false;
}
//# sourceMappingURL=workspace-vault.js.map