import { extractGraphUpdatesFromWorkspaceDoc, } from '../../data/knowledge-graph.js';
import { decryptSecretPayloadAsync, encryptSecretPayloadAsync, isEncryptedSecretEnvelope, } from '../../security/security-core.js';
import { buildScheduleDigest, executeMorningBriefSync, } from '../workspace-core.js';
import { createEmptyWorkspaceVault, markVaultSlotExpired, markVaultSlotExpiringNotified, normalizeWorkspaceVaultStore, refreshGoogleOAuthAccessToken, removeVaultSlotRecord, resolveActiveVaultTokensForPack, summarizeVaultSlotStatuses, upsertVaultSlotRecords, } from '../workspace-vault.js';
import { CREDENTIAL_VAULT_META_KEY, createEmptyCredentialVault, deleteCredentialEntryFromVault, isOriginAllowedForCredential, listRedactedCredentialEntries, normalizeCredentialVaultStore, upsertCredentialEntryInVault, } from '../../security/credential-vault.js';
import { logSwallowed } from '../../error-log.js';
export const WORKSPACE_TOKEN_VAULT_META_KEY = 'workspaceTokenVaultEnc';
export const DEFAULT_AUTO_DIGEST_STALE_MS = 15 * 60_000;
export function createEdgeVaultSlice(deps) {
    const { sql, fetchImpl, emitBroadcast, getSigningSecret, getSealKey, fallbackSealKeys, loadExtraVaultEncAsync = null, saveExtraVaultEncAsync = null, readScheduleDigestTimestampMs = null, saveScheduleDigestDoc = null, getWeakRadar = null, autoDigestStaleMs, readEnv, getMeta, setMeta, bumpRevision, invalidatePrewarmCaches, getActiveDomainPack, addNotification, savePrewarmedMorningBrief, kgStore, docHistory, scheduleBg, } = deps;
    let cachedWorkspaceVault = createEmptyWorkspaceVault();
    let workspaceVaultLoaded = false;
    let workspaceVaultDecryptFailed = false;
    let workspaceVaultLoadPromise = null;
    let workspaceVaultLoadGen = 0;
    let lastAutoDigestAttemptMs = 0;
    let autoDigestRefreshPromise = null;
    let workspaceVaultMutationChain = Promise.resolve();
    const withWorkspaceVaultLock = (fn) => {
        const run = workspaceVaultMutationChain.then(fn, fn);
        workspaceVaultMutationChain = run.catch(() => { });
        return run;
    };
    let credentialVaultMutationChain = Promise.resolve();
    const withCredentialVaultLock = (fn) => {
        const run = credentialVaultMutationChain.then(fn, fn);
        credentialVaultMutationChain = run.catch(() => { });
        return run;
    };
    const resolveVaultSealKey = async () => {
        if (typeof getSealKey === 'function') {
            return await Promise.resolve(getSealKey());
        }
        const envSecret = String(readEnv('MCP_ENCRYPTION_SECRET') ||
            readEnv('WORKSPACE_AUTH_SECRET') ||
            readEnv('SESSION_SIGNING_SECRET') ||
            '').trim();
        if (envSecret)
            return envSecret;
        const raw = await Promise.resolve(getSigningSecret());
        return typeof raw === 'string' ? raw : String(raw || '');
    };
    const loadWorkspaceVaultAsync = async (force = false) => {
        if (workspaceVaultLoaded && !force)
            return cachedWorkspaceVault;
        if (workspaceVaultLoadPromise && !force)
            return workspaceVaultLoadPromise;
        const myGen = ++workspaceVaultLoadGen;
        const myPromise = (async () => {
            let sealed = getMeta(WORKSPACE_TOKEN_VAULT_META_KEY, '');
            if (!sealed && typeof loadExtraVaultEncAsync === 'function') {
                const extra = await loadExtraVaultEncAsync().catch((err) => {
                    logSwallowed('edge-vaults:loadExtraVaultEnc', err);
                    return '';
                });
                if (extra && isEncryptedSecretEnvelope(extra)) {
                    sealed = extra;
                    if (myGen === workspaceVaultLoadGen) {
                        setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed);
                    }
                }
            }
            if (sealed && isEncryptedSecretEnvelope(sealed)) {
                const extraKeys = typeof fallbackSealKeys === 'function'
                    ? await Promise.resolve(fallbackSealKeys())
                    : Array.isArray(fallbackSealKeys)
                        ? fallbackSealKeys
                        : [];
                const candidates = Array.from(new Set([await resolveVaultSealKey(), ...extraKeys].map(k => String(k || '').trim()).filter(Boolean)));
                let decoded = null;
                let lastErr = null;
                for (const k of candidates) {
                    try {
                        decoded = await decryptSecretPayloadAsync(sealed, k);
                        if (decoded)
                            break;
                    }
                    catch (err) {
                        lastErr = err;
                    }
                }
                if (myGen !== workspaceVaultLoadGen) {
                    return cachedWorkspaceVault;
                }
                if (decoded) {
                    cachedWorkspaceVault = normalizeWorkspaceVaultStore(decoded);
                    workspaceVaultDecryptFailed = false;
                    workspaceVaultLoaded = true;
                }
                else {
                    logSwallowed('edge-vaults:loadWorkspaceVaultAsync:decryptFailed', lastErr ?? new Error('No seal key decrypted workspace vault'));
                    cachedWorkspaceVault = createEmptyWorkspaceVault();
                    workspaceVaultDecryptFailed = true;
                    workspaceVaultLoaded = false;
                }
            }
            else {
                if (myGen !== workspaceVaultLoadGen) {
                    return cachedWorkspaceVault;
                }
                cachedWorkspaceVault = createEmptyWorkspaceVault();
                workspaceVaultDecryptFailed = false;
                workspaceVaultLoaded = true;
            }
            return cachedWorkspaceVault;
        })().finally(() => {
            if (workspaceVaultLoadPromise === myPromise) {
                workspaceVaultLoadPromise = null;
            }
        });
        workspaceVaultLoadPromise = myPromise;
        return myPromise;
    };
    const saveWorkspaceVaultAsync = async (nextVault, nowIso = new Date().toISOString()) => {
        if (workspaceVaultDecryptFailed) {
            throw new Error('Workspace vault failed to decrypt with available seal keys; refusing to overwrite encrypted vault data.');
        }
        const normalized = normalizeWorkspaceVaultStore(nextVault);
        const sealed = await encryptSecretPayloadAsync(normalized, await resolveVaultSealKey());
        setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed, nowIso);
        cachedWorkspaceVault = normalized;
        workspaceVaultLoaded = true;
        if (typeof saveExtraVaultEncAsync === 'function') {
            const p = Promise.resolve(saveExtraVaultEncAsync(sealed, nowIso)).catch((err) => {
                logSwallowed('edge-vaults:saveExtraVaultEnc', err);
            });
            scheduleBg(p);
        }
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
    const upsertWorkspaceVaultTokensAsync = async (entries = [], { packId = '', slotDefs = null, nowMs = Date.now() } = {}) => withWorkspaceVaultLock(async () => {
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
            invalidatePrewarmCaches('vault_tokens_upserted', nowMs);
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
    });
    const markVaultedSlotsExpiredAsync = async (items, { packId = '', nowMs = Date.now() } = {}) => withWorkspaceVaultLock(async () => {
        const vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        let workingVault = vault;
        let anyChanged = false;
        const notifications = [];
        for (const item of items) {
            const res = markVaultSlotExpired(workingVault, {
                packId: pack.id,
                slot: item.slot,
                reason: item.reason || 'Google Workspace access token expired',
                nowMs,
            });
            if (res.changed) {
                workingVault = res.vault;
                anyChanged = true;
            }
            if (res.shouldNotify) {
                const slotCfg = (pack.workspaceSlots || []).find(s => s.id === String(item.slot || '').trim().toLowerCase());
                const slotLabel = slotCfg?.label || item.slot;
                const acctHint = res.record?.email ? ` (${res.record.email})` : '';
                notifications.push({
                    kind: 'workspace_auth_expired',
                    title: `Reconnect Google Workspace · ${slotLabel}`,
                    body: `${slotLabel}${acctHint} access token expired during background sync. Click Sign In → Reconnect to restore live Calendar/Gmail/Tasks access.`,
                    url: '/?mode=home&openWorkspaceAuth=1',
                });
            }
        }
        if (anyChanged) {
            const nowIso = new Date(nowMs).toISOString();
            await saveWorkspaceVaultAsync(workingVault, nowIso);
            invalidatePrewarmCaches('vault_slot_expired', nowMs);
            bumpRevision(nowIso);
            emitWorkspaceVaultBroadcast(pack.id);
        }
        for (const notif of notifications) {
            addNotification(notif);
        }
        return {
            ok: true,
            changed: anyChanged,
            notified: notifications.length > 0,
            statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
        };
    });
    const markVaultedSlotExpiredAsync = async ({ packId = '', slot = '', reason = 'Google Workspace access token expired', nowMs = Date.now(), } = {}) => markVaultedSlotsExpiredAsync([{ slot, reason }], { packId, nowMs });
    const deleteVaultedSlotTokenAsync = async ({ packId = '', slot = '', nowMs = Date.now() } = {}) => withWorkspaceVaultLock(async () => {
        const vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const rem = removeVaultSlotRecord(vault, { packId: pack.id, slot, nowMs });
        if (rem.removed) {
            const nowIso = new Date(nowMs).toISOString();
            await saveWorkspaceVaultAsync(rem.vault, nowIso);
            invalidatePrewarmCaches('vault_slot_deleted', nowMs);
            bumpRevision(nowIso);
        }
        const statuses = emitWorkspaceVaultBroadcast(pack.id);
        return { ok: true, removed: rem.removed, packId: pack.id, statuses };
    });
    const inflightTokenRefreshes = new Map();
    const resolveVaultedTokensAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now(), refreshGoogleTokenFn = null, } = {}) => {
        let vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const resolved = resolveActiveVaultTokensForPack(vault, {
            packId: pack.id,
            slotDefs: slotDefs || pack.workspaceSlots,
            nowMs,
        });
        let vaultDirty = false;
        const tokensOut = { ...resolved.tokens };
        const refreshedSlotIds = new Set();
        const googleClientId = String(readEnv('GOOGLE_CLIENT_ID') || '').trim();
        const googleClientSecret = String(readEnv('GOOGLE_CLIENT_SECRET') || '').trim();
        const doRefreshFn = typeof refreshGoogleTokenFn === 'function'
            ? refreshGoogleTokenFn
            : (googleClientId && googleClientSecret
                ? ({ refreshToken }) => refreshGoogleOAuthAccessToken({
                    refreshToken,
                    clientId: googleClientId,
                    clientSecret: googleClientSecret,
                    fetchImpl,
                    nowMs,
                })
                : null);
        const refreshOutcomes = [];
        if (doRefreshFn && Array.isArray(resolved.refreshCandidates) && resolved.refreshCandidates.length > 0) {
            const settled = await Promise.allSettled(resolved.refreshCandidates.map(async (cand) => {
                const flightKey = `${pack.id}:${cand.slot}`;
                let reqPromise = inflightTokenRefreshes.get(flightKey);
                if (!reqPromise) {
                    reqPromise = Promise.resolve(doRefreshFn({
                        packId: pack.id,
                        slot: cand.slot,
                        refreshToken: cand.refreshToken,
                        nowMs,
                    })).finally(() => {
                        inflightTokenRefreshes.delete(flightKey);
                    });
                    inflightTokenRefreshes.set(flightKey, reqPromise);
                }
                const refRes = await reqPromise.catch((err) => ({
                    ok: false,
                    revoked: false,
                    error: String(err?.message || 'Refresh failed'),
                }));
                return { cand, refRes };
            }));
            for (const s of settled) {
                if (s.status === 'fulfilled')
                    refreshOutcomes.push(s.value);
            }
        }
        const pendingNotifications = [];
        await withWorkspaceVaultLock(async () => {
            // Re-read the latest vault snapshot under lock so concurrent mutations are never clobbered.
            vault = await loadWorkspaceVaultAsync();
            for (const { cand, refRes } of refreshOutcomes) {
                if (refRes?.ok && refRes.accessToken) {
                    const up = upsertVaultSlotRecords(vault, [
                        {
                            packId: pack.id,
                            slot: cand.slot,
                            accessToken: refRes.accessToken,
                            refreshToken: refRes.refreshToken || cand.refreshToken,
                            expiresAtMs: refRes.expiresAtMs,
                            lastRefreshedAtMs: refRes.lastRefreshedAtMs || nowMs,
                            source: 'google_oauth_offline',
                            authMode: 'google_offline',
                        },
                    ], { packId: pack.id, slotDefs: slotDefs || pack.workspaceSlots, nowMs });
                    if (up.updatedSlots.length > 0) {
                        vault = up.vault;
                        vaultDirty = true;
                        tokensOut[cand.slot] = refRes.accessToken;
                        refreshedSlotIds.add(cand.slot);
                    }
                }
                else if (refRes?.revoked) {
                    const m = markVaultSlotExpired(vault, {
                        packId: pack.id,
                        slot: cand.slot,
                        reason: refRes.error || 'Google refresh token was revoked (invalid_grant)',
                        revoked: true,
                        nowMs,
                    });
                    if (m.changed) {
                        vault = m.vault;
                        vaultDirty = true;
                    }
                    delete tokensOut[cand.slot];
                    if (m.shouldNotify) {
                        const acctHint = cand.email ? ` (${cand.email})` : '';
                        pendingNotifications.push({
                            kind: 'workspace_auth_expired',
                            title: `Reconnect Google Workspace · ${cand.label || cand.slot}`,
                            body: `${cand.label || cand.slot}${acctHint} offline refresh grant was revoked or expired. Reconnect in Google Workspace Accounts.`,
                            url: '/?mode=home&openWorkspaceAuth=1',
                        });
                    }
                }
                else if (refRes?.error && vault.packs[pack.id]?.[cand.slot]) {
                    const nextErr = String(refRes.error).slice(0, 200);
                    if (vault.packs[pack.id][cand.slot].refreshError !== nextErr) {
                        vault = {
                            ...vault,
                            packs: {
                                ...vault.packs,
                                [pack.id]: {
                                    ...vault.packs[pack.id],
                                    [cand.slot]: {
                                        ...vault.packs[pack.id][cand.slot],
                                        refreshError: nextErr,
                                    },
                                },
                            },
                        };
                        vaultDirty = true;
                    }
                }
            }
            for (const exp of resolved.expiredSlots) {
                if (refreshedSlotIds.has(exp.slot))
                    continue;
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
                    pendingNotifications.push({
                        kind: 'workspace_auth_expired',
                        title: `Reconnect Google Workspace · ${exp.label || exp.slot}`,
                        body: `${exp.label || exp.slot}${acctHint} OAuth token expired. Reconnect in Google Workspace Accounts to resume unattended sync.`,
                        url: '/?mode=home&openWorkspaceAuth=1',
                    });
                }
            }
            for (const soon of resolved.expiringSoonSlots) {
                if (refreshedSlotIds.has(soon.slot))
                    continue;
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
                    pendingNotifications.push({
                        kind: 'workspace_token_expiring',
                        title: `Google Token Expiring Soon · ${soon.label || soon.slot}`,
                        body: `${soon.label || soon.slot} expires in ~${minsLeft}m. Reconnect soon to keep background routines uninterrupted.`,
                        url: '/?mode=home&openWorkspaceAuth=1',
                    });
                }
            }
            if (vaultDirty) {
                await saveWorkspaceVaultAsync(vault, new Date(nowMs).toISOString());
                emitWorkspaceVaultBroadcast(pack.id);
            }
        });
        for (const notif of pendingNotifications) {
            addNotification(notif);
        }
        return tokensOut;
    };
    let cachedCredentialVault = createEmptyCredentialVault();
    let credentialVaultLoaded = false;
    let credentialVaultDecryptFailed = false;
    let credentialVaultLoadPromise = null;
    let credentialVaultLoadGen = 0;
    const loadCredentialVaultAsync = async (force = false) => {
        if (credentialVaultLoaded && !force)
            return cachedCredentialVault;
        if (credentialVaultLoadPromise && !force)
            return credentialVaultLoadPromise;
        const myGen = ++credentialVaultLoadGen;
        const myPromise = (async () => {
            const sealed = getMeta(CREDENTIAL_VAULT_META_KEY, '');
            if (sealed && isEncryptedSecretEnvelope(sealed)) {
                const extraKeys = typeof fallbackSealKeys === 'function'
                    ? await Promise.resolve(fallbackSealKeys())
                    : Array.isArray(fallbackSealKeys)
                        ? fallbackSealKeys
                        : [];
                const candidates = Array.from(new Set([await resolveVaultSealKey(), ...extraKeys].map(k => String(k || '').trim()).filter(Boolean)));
                let decoded = null;
                let lastErr = null;
                for (const k of candidates) {
                    try {
                        decoded = await decryptSecretPayloadAsync(sealed, k);
                        if (decoded)
                            break;
                    }
                    catch (err) {
                        lastErr = err;
                    }
                }
                if (myGen !== credentialVaultLoadGen) {
                    return cachedCredentialVault;
                }
                if (decoded) {
                    cachedCredentialVault = normalizeCredentialVaultStore(decoded);
                    credentialVaultDecryptFailed = false;
                    credentialVaultLoaded = true;
                }
                else {
                    logSwallowed('edge-vaults:loadCredentialVaultAsync:decryptFailed', lastErr ?? new Error('No seal key decrypted credential vault'));
                    cachedCredentialVault = createEmptyCredentialVault();
                    credentialVaultDecryptFailed = true;
                    credentialVaultLoaded = false;
                }
            }
            else {
                if (myGen !== credentialVaultLoadGen) {
                    return cachedCredentialVault;
                }
                cachedCredentialVault = createEmptyCredentialVault();
                credentialVaultDecryptFailed = false;
                credentialVaultLoaded = true;
            }
            return cachedCredentialVault;
        })().finally(() => {
            if (credentialVaultLoadPromise === myPromise) {
                credentialVaultLoadPromise = null;
            }
        });
        credentialVaultLoadPromise = myPromise;
        return myPromise;
    };
    const saveCredentialVaultAsync = async (nextVault, nowIso = new Date().toISOString()) => {
        if (credentialVaultDecryptFailed) {
            throw new Error('Credential vault failed to decrypt with available seal keys; refusing to overwrite encrypted vault data.');
        }
        const normalized = normalizeCredentialVaultStore(nextVault);
        const sealed = await encryptSecretPayloadAsync(normalized, await resolveVaultSealKey());
        setMeta(CREDENTIAL_VAULT_META_KEY, sealed, nowIso);
        cachedCredentialVault = normalized;
        credentialVaultLoaded = true;
        bumpRevision(nowIso);
        return normalized;
    };
    const listCredentialEntriesSync = ({ targetUrl = '' } = {}) => {
        return listRedactedCredentialEntries(cachedCredentialVault, { targetUrl });
    };
    const listCredentialEntriesAsync = async ({ targetUrl = '' } = {}) => {
        const vault = await loadCredentialVaultAsync();
        return listRedactedCredentialEntries(vault, { targetUrl });
    };
    const upsertCredentialEntryAsync = async (input = {}, { nowMs = Date.now() } = {}) => withCredentialVaultLock(async () => {
        const vault = await loadCredentialVaultAsync();
        const res = upsertCredentialEntryInVault(vault, input, { nowMs });
        if (!res.ok) {
            return { ok: false, error: res.error };
        }
        await saveCredentialVaultAsync(res.vault, new Date(nowMs).toISOString());
        const entries = listRedactedCredentialEntries(res.vault);
        emitBroadcast({ type: 'credential_vault_updated', entries });
        return { ok: true, entry: res.redacted, entries };
    });
    const deleteCredentialEntryAsync = async (entryId = '', { nowMs = Date.now() } = {}) => withCredentialVaultLock(async () => {
        const vault = await loadCredentialVaultAsync();
        const res = deleteCredentialEntryFromVault(vault, entryId, { nowMs });
        if (res.removed) {
            await saveCredentialVaultAsync(res.vault, new Date(nowMs).toISOString());
        }
        const entries = listRedactedCredentialEntries(res.vault);
        if (res.removed) {
            emitBroadcast({ type: 'credential_vault_updated', entries });
        }
        return { ok: true, removed: res.removed, entries };
    });
    const getCredentialEntryForServerAsync = async ({ entryId = '', targetUrl = '' } = {}) => {
        const cleanId = String(entryId || '').trim();
        const cleanTargetUrl = String(targetUrl || '').trim();
        if (!cleanId && !cleanTargetUrl) {
            return { ok: false, error: 'Either entryId or targetUrl is required to retrieve a credential.' };
        }
        const vault = await loadCredentialVaultAsync();
        const list = Array.isArray(vault?.entries) ? vault.entries : [];
        const entry = cleanId
            ? list.find((e) => e.id === cleanId) || null
            : list.find((e) => isOriginAllowedForCredential(cleanTargetUrl, e.allowedOrigins)) || null;
        if (!entry) {
            return { ok: false, error: cleanId ? 'Credential entry not found.' : 'No credential entry matches the target origin.' };
        }
        if (cleanTargetUrl && !isOriginAllowedForCredential(cleanTargetUrl, entry.allowedOrigins)) {
            return { ok: false, error: `Origin mismatch: "${cleanTargetUrl}" is not inside credential "${entry.label}" allowedOrigins.` };
        }
        return { ok: true, entry };
    };
    const MAX_DIGEST_SLOTS = 16;
    const MAX_DIGEST_BYTES = 256 * 1024;
    const saveScheduleDigestPayload = (raw = {}, nowIso = new Date().toISOString()) => {
        const safeDigest = {
            version: Number(raw?.version || 1),
            updatedAt: nowIso,
            slots: raw?.slots && typeof raw.slots === 'object'
                ? Object.fromEntries(Object.entries(raw.slots).slice(0, MAX_DIGEST_SLOTS).map(([k, val]) => {
                    const v = val && typeof val === 'object' ? val : {};
                    return [
                        String(k).slice(0, 24),
                        { label: String(v.label || k).slice(0, 40), email: String(v.email || '').slice(0, 120), connected: Boolean(v.connected) },
                    ];
                }))
                : {},
            upcomingEvents: Array.isArray(raw?.upcomingEvents) ? raw.upcomingEvents.slice(0, 12) : [],
            dueTasks: Array.isArray(raw?.dueTasks) ? raw.dueTasks.slice(0, 12) : [],
            examAlerts: Array.isArray(raw?.examAlerts) ? raw.examAlerts.slice(0, 10) : [],
            weakTopics: Array.isArray(raw?.weakTopics) ? raw.weakTopics.slice(0, 8) : [],
        };
        let serialized = JSON.stringify(safeDigest);
        if (serialized.length > MAX_DIGEST_BYTES) {
            safeDigest.upcomingEvents = safeDigest.upcomingEvents.slice(0, 6);
            safeDigest.dueTasks = safeDigest.dueTasks.slice(0, 6);
            safeDigest.examAlerts = safeDigest.examAlerts.slice(0, 5);
            safeDigest.weakTopics = safeDigest.weakTopics.slice(0, 4);
            serialized = JSON.stringify(safeDigest);
            if (serialized.length > MAX_DIGEST_BYTES) {
                safeDigest.upcomingEvents = [];
                safeDigest.dueTasks = [];
                safeDigest.examAlerts = [];
                safeDigest.weakTopics = [];
                serialized = JSON.stringify(safeDigest);
            }
        }
        const useAsyncDocSave = typeof saveScheduleDigestDoc === 'function';
        if (useAsyncDocSave) {
            const p = Promise.resolve(saveScheduleDigestDoc(serialized, nowIso, safeDigest))
                .then(() => {
                emitBroadcast({ type: 'schedule_digest_updated', updatedAt: nowIso });
            })
                .catch((err) => {
                logSwallowed('edge-vaults:saveScheduleDigestDoc', err);
            });
            scheduleBg(p);
        }
        else {
            sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', 'workspace/schedule_digest.json', serialized, nowIso);
        }
        try {
            docHistory.commitDoc({
                keyPath: 'workspace/schedule_digest.json',
                content: serialized,
                source: 'schedule_digest',
                reason: 'Morning brief / workspace schedule digest sync',
                updatedAt: nowIso,
                updateWorkspaceDocs: false,
            });
        }
        catch (_err) {
            logSwallowed('edge-vaults:docHistory', _err);
        }
        try {
            const nowMs = Date.parse(nowIso) || Date.now();
            const diff = kgStore.computeAndRecordSourceDiff({
                sourceKind: 'workspace_doc',
                sourceKey: 'workspace/schedule_digest.json',
                stateObj: {
                    upcomingEvents: safeDigest.upcomingEvents,
                    dueTasks: safeDigest.dueTasks,
                    examAlerts: safeDigest.examAlerts,
                    weakTopics: safeDigest.weakTopics,
                },
                nowMs,
            });
            if (diff.changed) {
                const updates = extractGraphUpdatesFromWorkspaceDoc({
                    keyPath: 'workspace/schedule_digest.json',
                    digest: safeDigest,
                    nowMs,
                });
                kgStore.upsertGraphUpdates({ ...updates, nowMs });
            }
        }
        catch (_err) {
            logSwallowed('edge-vaults:kgDiff', _err);
        }
        if (!useAsyncDocSave) {
            emitBroadcast({ type: 'schedule_digest_updated', updatedAt: nowIso });
        }
        return safeDigest;
    };
    const refreshScheduleDigestFromVaultAsync = async ({ force = false, packId = '' } = {}) => {
        if (autoDigestRefreshPromise)
            return autoDigestRefreshPromise;
        autoDigestRefreshPromise = (async () => {
            const startMs = Date.now();
            if (!force && startMs - lastAutoDigestAttemptMs < 3 * 60_000) {
                return { ok: true, skipped: 'throttle' };
            }
            const pack = getActiveDomainPack(packId);
            const tokensMap = await resolveVaultedTokensAsync({
                packId: pack.id,
                slotDefs: pack.workspaceSlots,
                nowMs: startMs,
            });
            if (Object.keys(tokensMap).length === 0) {
                lastAutoDigestAttemptMs = Date.now();
                return { ok: true, skipped: 'no_tokens' };
            }
            if (!force) {
                let updatedMs = 0;
                if (typeof readScheduleDigestTimestampMs === 'function') {
                    updatedMs = Number(await Promise.resolve(readScheduleDigestTimestampMs())) || 0;
                }
                else {
                    const existingRow = sql.get('SELECT updated_at FROM workspace_docs WHERE key_path = ?', 'workspace/schedule_digest.json');
                    updatedMs = existingRow?.updated_at ? Date.parse(existingRow.updated_at) : 0;
                }
                if (Number.isFinite(updatedMs) && updatedMs > 0 && Date.now() - updatedMs < autoDigestStaleMs) {
                    return { ok: true, skipped: 'fresh' };
                }
            }
            lastAutoDigestAttemptMs = Date.now();
            let weakTopics = [];
            let recentMistakes = [];
            if (typeof getWeakRadar === 'function') {
                try {
                    const radar = await getWeakRadar();
                    weakTopics = radar?.topTopics || [];
                    recentMistakes = radar?.mistakes || [];
                }
                catch (_err) {
                    logSwallowed('edge-vaults:getWeakRadar', _err);
                }
            }
            const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs: Date.now() });
            const connectedSlotProfiles = Object.fromEntries(statuses.map(s => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }]));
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
            const completedAtMs = Date.now();
            if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0) {
                await markVaultedSlotsExpiredAsync(brief.authExpiredSlots.map((expSlot) => ({
                    slot: expSlot,
                    reason: brief?.slotSummaries?.[expSlot]?.error || 'Google Workspace access token expired (401)',
                })), { packId: pack.id, nowMs: completedAtMs });
            }
            const nowIso = new Date(completedAtMs).toISOString();
            const digest = buildScheduleDigest({
                slotStates: brief?.slotSummaries || connectedSlotProfiles,
                morningBrief: brief,
                slotDefs: pack.workspaceSlots,
                pack,
                nowIso,
            });
            const saved = saveScheduleDigestPayload(digest, nowIso);
            savePrewarmedMorningBrief({
                brief,
                focusSlot: 'all',
                packId: pack.id,
                warmedAtMs: completedAtMs,
                source: 'digest_sync',
            });
            return { ok: true, refreshed: true, updatedAt: saved.updatedAt, brief, digest: saved };
        })().finally(() => {
            autoDigestRefreshPromise = null;
        });
        return autoDigestRefreshPromise;
    };
    return {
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
    };
}
//# sourceMappingURL=edge-vaults.js.map