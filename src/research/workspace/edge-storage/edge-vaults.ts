import {
  extractGraphUpdatesFromWorkspaceDoc,
} from '../../data/knowledge-graph.js';
import {
  decryptSecretPayloadAsync,
  encryptSecretPayloadAsync,
  isEncryptedSecretEnvelope,
} from '../../security/security-core.js';
import {
  buildScheduleDigest,
  executeMorningBriefSync,
} from '../workspace-core.js';
import {
  createEmptyWorkspaceVault,
  markVaultSlotExpired,
  markVaultSlotExpiringNotified,
  normalizeWorkspaceVaultStore,
  refreshGoogleOAuthAccessToken,
  removeVaultSlotRecord,
  resolveActiveVaultTokensForPack,
  summarizeVaultSlotStatuses,
  upsertVaultSlotRecords,
} from '../workspace-vault.js';
import {
  CREDENTIAL_VAULT_META_KEY,
  createEmptyCredentialVault,
  deleteCredentialEntryFromVault,
  isOriginAllowedForCredential,
  listRedactedCredentialEntries,
  normalizeCredentialVaultStore,
  upsertCredentialEntryInVault,
} from '../../security/credential-vault.js';
import type { createKnowledgeGraphStore } from '../../data/knowledge-graph.js';
import type { createSqlFeavlDocRevisionStore } from '../../data/hashrope.js';
import type { SqlAdapter } from './sql-adapters.js';
import { logSwallowed } from '../../error-log.js';

export const WORKSPACE_TOKEN_VAULT_META_KEY = 'workspaceTokenVaultEnc';
export const DEFAULT_AUTO_DIGEST_STALE_MS = 15 * 60_000;


export interface EdgeVaultSliceDeps {
  sql: SqlAdapter;
  fetchImpl: typeof fetch;
  emitBroadcast: (event: Record<string, unknown>) => void;
  getSigningSecret: () => string | Promise<string>;
  getSealKey: (() => string | Promise<string>) | null;
  fallbackSealKeys: string[] | (() => string[] | Promise<string[]>);
  loadExtraVaultEncAsync?: (() => Promise<string>) | null;
  saveExtraVaultEncAsync?: ((sealed: string, nowIso: string) => Promise<void>) | null;
  readScheduleDigestTimestampMs?: (() => number | Promise<number>) | null;
  saveScheduleDigestDoc?: ((serialized: string, nowIso: string, digest: unknown) => Promise<void>) | null;
  getWeakRadar?: (() => Promise<{ topTopics?: unknown[]; mistakes?: unknown[]; [key: string]: unknown } | null>) | null;
  autoDigestStaleMs: number;
  readEnv: (key: string) => string;
  getMeta: (key: string, fallback?: string) => string;
  setMeta: (key: string, value: string, nowIso?: string) => void;
  bumpRevision: (nowIso?: string) => number;
  invalidatePrewarmCaches: (reason?: string, nowMs?: number) => void;
  getActiveDomainPack: (requestedId?: string) => {
    id: string;
    workspaceSlots?: Array<{ id: string; label?: string; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  addNotification: (opts?: Record<string, unknown>) => unknown;
  savePrewarmedMorningBrief: (opts?: Record<string, unknown>) => unknown;
  kgStore: ReturnType<typeof createKnowledgeGraphStore>;
  docHistory: ReturnType<typeof createSqlFeavlDocRevisionStore>;
  scheduleBg: (promise: Promise<unknown>) => void;
}

export function createEdgeVaultSlice(deps: EdgeVaultSliceDeps) {
  const {
    sql,
    fetchImpl,
    emitBroadcast,
    getSigningSecret,
    getSealKey,
    fallbackSealKeys,
    loadExtraVaultEncAsync = null,
    saveExtraVaultEncAsync = null,
    readScheduleDigestTimestampMs = null,
    saveScheduleDigestDoc = null,
    getWeakRadar = null,
    autoDigestStaleMs,
    readEnv,
    getMeta,
    setMeta,
    bumpRevision,
    invalidatePrewarmCaches,
    getActiveDomainPack,
    addNotification,
    savePrewarmedMorningBrief,
    kgStore,
    docHistory,
    scheduleBg,
  } = deps;

  let cachedWorkspaceVault = createEmptyWorkspaceVault();
  let workspaceVaultLoaded = false;
  let workspaceVaultDecryptFailed = false;
  let workspaceVaultLoadPromise: Promise<ReturnType<typeof createEmptyWorkspaceVault>> | null = null;
  let lastAutoDigestAttemptMs = 0;
  let autoDigestRefreshPromise: Promise<{ ok?: boolean; refreshed?: boolean; [key: string]: unknown } | null> | null = null;

  const resolveVaultSealKey = async () => {
    if (typeof getSealKey === 'function') {
      return await Promise.resolve(getSealKey());
    }
    const envSecret = String(
      readEnv('MCP_ENCRYPTION_SECRET') ||
      readEnv('WORKSPACE_AUTH_SECRET') ||
      readEnv('SESSION_SIGNING_SECRET') ||
      ''
    ).trim();
    if (envSecret) return envSecret;
    const raw = await Promise.resolve(getSigningSecret());
    return typeof raw === 'string' ? raw : String(raw || '');
  };

  const loadWorkspaceVaultAsync = async (force = false) => {
    if (workspaceVaultLoaded && !force) return cachedWorkspaceVault;
    if (workspaceVaultLoadPromise && !force) return workspaceVaultLoadPromise;
    workspaceVaultLoadPromise = (async () => {
      let sealed = getMeta(WORKSPACE_TOKEN_VAULT_META_KEY, '');
      if (!sealed && typeof loadExtraVaultEncAsync === 'function') {
        const extra = await loadExtraVaultEncAsync().catch((err: unknown) => {
          logSwallowed('edge-vaults:loadExtraVaultEnc', err);
          return '';
        });
        if (extra && isEncryptedSecretEnvelope(extra)) {
          sealed = extra;
          setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed);
        }
      }
      if (sealed && isEncryptedSecretEnvelope(sealed)) {
        const extraKeys = typeof fallbackSealKeys === 'function'
          ? await Promise.resolve(fallbackSealKeys())
          : Array.isArray(fallbackSealKeys)
            ? fallbackSealKeys
            : [];
        const candidates = Array.from(new Set(
          [await resolveVaultSealKey(), ...extraKeys].map(k => String(k || '').trim()).filter(Boolean)
        ));
        let decoded: any = null;
        let lastErr: unknown = null;
        for (const k of candidates) {
          try {
            decoded = await decryptSecretPayloadAsync(sealed, k);
            if (decoded) break;
          } catch (err) {
            lastErr = err;
          }
        }
        if (decoded) {
          cachedWorkspaceVault = normalizeWorkspaceVaultStore(decoded);
          workspaceVaultDecryptFailed = false;
          workspaceVaultLoaded = true;
        } else {
          logSwallowed('edge-vaults:loadWorkspaceVaultAsync:decryptFailed', lastErr ?? new Error('No seal key decrypted workspace vault'));
          cachedWorkspaceVault = createEmptyWorkspaceVault();
          workspaceVaultDecryptFailed = true;
          workspaceVaultLoaded = false;
        }
      } else {
        cachedWorkspaceVault = createEmptyWorkspaceVault();
        workspaceVaultDecryptFailed = false;
        workspaceVaultLoaded = true;
      }
      return cachedWorkspaceVault;
    })().finally(() => {
      workspaceVaultLoadPromise = null;
    });
    return workspaceVaultLoadPromise;
  };

  const saveWorkspaceVaultAsync = async (nextVault: any, nowIso = new Date().toISOString()) => {
    if (workspaceVaultDecryptFailed) {
      throw new Error('Workspace vault failed to decrypt with available seal keys; refusing to overwrite encrypted vault data.');
    }
    const normalized = normalizeWorkspaceVaultStore(nextVault);
    const sealed = await encryptSecretPayloadAsync(normalized, await resolveVaultSealKey());
    setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed, nowIso);
    cachedWorkspaceVault = normalized;
    workspaceVaultLoaded = true;
    if (typeof saveExtraVaultEncAsync === 'function') {
      const p = Promise.resolve(saveExtraVaultEncAsync(sealed, nowIso)).catch((err: unknown) => {
        logSwallowed('edge-vaults:saveExtraVaultEnc', err);
      });
      scheduleBg(p);
    }
    return normalized;
  };

  const getWorkspaceVaultStatusesSync = ({ packId = '', slotDefs = null, nowMs = Date.now() }: any = {}) => {
    const pack = getActiveDomainPack(packId);
    return summarizeVaultSlotStatuses(cachedWorkspaceVault, {
      packId: pack.id,
      slotDefs: slotDefs || pack.workspaceSlots,
      nowMs,
    });
  };

  const getWorkspaceVaultStatusesAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now() }: any = {}) => {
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

  const upsertWorkspaceVaultTokensAsync = async (entries: any = [], { packId = '', slotDefs = null, nowMs = Date.now() }: any = {}) => {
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
  };

  const markVaultedSlotExpiredAsync = async ({
    packId = '',
    slot = '',
    reason = 'Google Workspace access token expired',
    nowMs = Date.now(),
  }: any = {}) => {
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
      invalidatePrewarmCaches('vault_slot_expired', nowMs);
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
        url: '/?mode=home&openWorkspaceAuth=1',
      });
    }
    return {
      ok: true,
      changed: res.changed,
      notified: res.shouldNotify,
      statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
    };
  };

  const deleteVaultedSlotTokenAsync = async ({ packId = '', slot = '', nowMs = Date.now() }: any = {}) => {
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
  };

  const inflightTokenRefreshes = new Map<string, Promise<any>>();

  const resolveVaultedTokensAsync = async ({
    packId = '',
    slotDefs = null,
    nowMs = Date.now(),
    refreshGoogleTokenFn = null,
  }: any = {}) => {
    let vault = await loadWorkspaceVaultAsync();
    const pack = getActiveDomainPack(packId);
    const resolved = resolveActiveVaultTokensForPack(vault, {
      packId: pack.id,
      slotDefs: slotDefs || pack.workspaceSlots,
      nowMs,
    });
    let vaultDirty = false;
    const tokensOut = { ...resolved.tokens };
    const refreshedSlotIds = new Set<string>();

    const googleClientId = String(readEnv('GOOGLE_CLIENT_ID') || '').trim();
    const googleClientSecret = String(readEnv('GOOGLE_CLIENT_SECRET') || '').trim();
    const doRefreshFn =
      typeof refreshGoogleTokenFn === 'function'
        ? refreshGoogleTokenFn
        : (googleClientId && googleClientSecret
            ? ({ refreshToken }: { refreshToken: string }) =>
                refreshGoogleOAuthAccessToken({
                  refreshToken,
                  clientId: googleClientId,
                  clientSecret: googleClientSecret,
                  fetchImpl,
                  nowMs,
                })
            : null);

    if (doRefreshFn && Array.isArray(resolved.refreshCandidates) && resolved.refreshCandidates.length > 0) {
      for (const cand of resolved.refreshCandidates) {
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
        const refRes = await reqPromise.catch((err: any) => ({ ok: false, revoked: false, error: String(err?.message || 'Refresh failed') }));
        if (refRes?.ok && refRes.accessToken) {
          const up = upsertVaultSlotRecords(
            vault,
            [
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
            ],
            { packId: pack.id, slotDefs: slotDefs || pack.workspaceSlots, nowMs }
          );
          if (up.updatedSlots.length > 0) {
            vault = up.vault;
            vaultDirty = true;
            tokensOut[cand.slot] = refRes.accessToken;
            refreshedSlotIds.add(cand.slot);
          }
        } else if (refRes?.revoked) {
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
            addNotification({
              kind: 'workspace_auth_expired',
              title: `Reconnect Google Workspace · ${cand.label || cand.slot}`,
              body: `${cand.label || cand.slot}${acctHint} offline refresh grant was revoked or expired. Reconnect in Google Workspace Accounts.`,
              url: '/?mode=home&openWorkspaceAuth=1',
            });
          }
        } else if (refRes?.error && vault.packs[pack.id]?.[cand.slot]) {
          vault = {
            ...vault,
            packs: {
              ...vault.packs,
              [pack.id]: {
                ...vault.packs[pack.id],
                [cand.slot]: {
                  ...vault.packs[pack.id][cand.slot],
                  refreshError: String(refRes.error).slice(0, 200),
                },
              },
            },
          };
          vaultDirty = true;
        }
      }
    }

    for (const exp of resolved.expiredSlots) {
      if (refreshedSlotIds.has(exp.slot)) continue;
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
          url: '/?mode=home&openWorkspaceAuth=1',
        });
      }
    }
    for (const soon of resolved.expiringSoonSlots) {
      if (refreshedSlotIds.has(soon.slot)) continue;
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
          url: '/?mode=home&openWorkspaceAuth=1',
        });
      }
    }
    if (vaultDirty) {
      await saveWorkspaceVaultAsync(vault, new Date(nowMs).toISOString());
      emitWorkspaceVaultBroadcast(pack.id);
    }
    return tokensOut;
  };

  let cachedCredentialVault = createEmptyCredentialVault();
  let credentialVaultLoaded = false;
  let credentialVaultDecryptFailed = false;
  let credentialVaultLoadPromise: Promise<any> | null = null;

  const loadCredentialVaultAsync = async (force = false) => {
    if (credentialVaultLoaded && !force) return cachedCredentialVault;
    if (credentialVaultLoadPromise && !force) return credentialVaultLoadPromise;
    credentialVaultLoadPromise = (async () => {
      const sealed = getMeta(CREDENTIAL_VAULT_META_KEY, '');
      if (sealed && isEncryptedSecretEnvelope(sealed)) {
        const extraKeys = typeof fallbackSealKeys === 'function'
          ? await Promise.resolve(fallbackSealKeys())
          : Array.isArray(fallbackSealKeys)
            ? fallbackSealKeys
            : [];
        const candidates = Array.from(new Set(
          [await resolveVaultSealKey(), ...extraKeys].map(k => String(k || '').trim()).filter(Boolean)
        ));
        let decoded: any = null;
        let lastErr: unknown = null;
        for (const k of candidates) {
          try {
            decoded = await decryptSecretPayloadAsync(sealed, k);
            if (decoded) break;
          } catch (err) {
            lastErr = err;
          }
        }
        if (decoded) {
          cachedCredentialVault = normalizeCredentialVaultStore(decoded);
          credentialVaultDecryptFailed = false;
          credentialVaultLoaded = true;
        } else {
          logSwallowed('edge-vaults:loadCredentialVaultAsync:decryptFailed', lastErr ?? new Error('No seal key decrypted credential vault'));
          cachedCredentialVault = createEmptyCredentialVault();
          credentialVaultDecryptFailed = true;
          credentialVaultLoaded = false;
        }
      } else {
        cachedCredentialVault = createEmptyCredentialVault();
        credentialVaultDecryptFailed = false;
        credentialVaultLoaded = true;
      }
      return cachedCredentialVault;
    })().finally(() => {
      credentialVaultLoadPromise = null;
    });
    return credentialVaultLoadPromise;
  };

  const saveCredentialVaultAsync = async (nextVault: any, nowIso = new Date().toISOString()) => {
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

  const upsertCredentialEntryAsync = async (input: any = {}, { nowMs = Date.now() } = {}) => {
    const vault = await loadCredentialVaultAsync();
    const res = upsertCredentialEntryInVault(vault, input, { nowMs });
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    await saveCredentialVaultAsync(res.vault, new Date(nowMs).toISOString());
    const entries = listRedactedCredentialEntries(res.vault);
    emitBroadcast({ type: 'credential_vault_updated', entries });
    return { ok: true, entry: res.redacted, entries };
  };

  const deleteCredentialEntryAsync = async (entryId = '', { nowMs = Date.now() } = {}) => {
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
  };

  const getCredentialEntryForServerAsync = async ({ entryId = '', targetUrl = '' } = {}) => {
    const vault = await loadCredentialVaultAsync();
    const list = Array.isArray(vault?.entries) ? vault.entries : [];
    const cleanId = String(entryId || '').trim();
    const candidates = cleanId
      ? list.filter((e: { id?: string; allowedOrigins?: string[] }) => e.id === cleanId)
      : list.filter((e: { id?: string; allowedOrigins?: string[] }) => !targetUrl || isOriginAllowedForCredential(targetUrl, e.allowedOrigins));
    const entry = candidates[0] || null;
    if (!entry) {
      return { ok: false, error: cleanId ? 'Credential entry not found.' : 'No credential entry matches the target origin.' };
    }
    if (targetUrl && !isOriginAllowedForCredential(targetUrl, entry.allowedOrigins)) {
      return { ok: false, error: `Origin mismatch: "${targetUrl}" is not inside credential "${entry.label}" allowedOrigins.` };
    }
    return { ok: true, entry };
  };

  const saveScheduleDigestPayload = (raw: any = {}, nowIso = new Date().toISOString()) => {
    const safeDigest = {
      version: Number(raw?.version || 1),
      updatedAt: nowIso,
      slots: raw?.slots && typeof raw.slots === 'object'
        ? Object.fromEntries(
            Object.entries<any>(raw.slots).map(([k, v]) => [
              String(k).slice(0, 24),
              { label: String(v?.label || k).slice(0, 40), email: String(v?.email || '').slice(0, 120), connected: Boolean(v?.connected) },
            ])
          )
        : {},
      upcomingEvents: Array.isArray(raw?.upcomingEvents) ? raw.upcomingEvents.slice(0, 12) : [],
      dueTasks: Array.isArray(raw?.dueTasks) ? raw.dueTasks.slice(0, 12) : [],
      examAlerts: Array.isArray(raw?.examAlerts) ? raw.examAlerts.slice(0, 10) : [],
      weakTopics: Array.isArray(raw?.weakTopics) ? raw.weakTopics.slice(0, 8) : [],
    };
    const serialized = JSON.stringify(safeDigest);
    if (typeof saveScheduleDigestDoc === 'function') {
      scheduleBg(saveScheduleDigestDoc(serialized, nowIso, safeDigest));
    } else {
      sql.run(
        'INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at',
        'workspace/schedule_digest.json',
        serialized,
        nowIso
      );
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
    } catch (_err) { logSwallowed('edge-vaults:docHistory', _err); }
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
    } catch (_err) { logSwallowed('edge-vaults:kgDiff', _err); }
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
      const tokensMap = await resolveVaultedTokensAsync({
        packId: pack.id,
        slotDefs: pack.workspaceSlots,
        nowMs,
      });
      if (Object.keys(tokensMap).length === 0) {
        return { ok: true, skipped: 'no_tokens' };
      }
      if (!force) {
        let updatedMs = 0;
        if (typeof readScheduleDigestTimestampMs === 'function') {
          updatedMs = Number(await Promise.resolve(readScheduleDigestTimestampMs())) || 0;
        } else {
          const existingRow = sql.get('SELECT updated_at FROM workspace_docs WHERE key_path = ?', 'workspace/schedule_digest.json');
          updatedMs = existingRow?.updated_at ? Date.parse(existingRow.updated_at) : 0;
        }
        if (Number.isFinite(updatedMs) && updatedMs > 0 && nowMs - updatedMs < autoDigestStaleMs) {
          return { ok: true, skipped: 'fresh' };
        }
      }
      lastAutoDigestAttemptMs = nowMs;
      let weakTopics: any[] = [];
      let recentMistakes: any[] = [];
      if (typeof getWeakRadar === 'function') {
        try {
          const radar = await getWeakRadar();
          weakTopics = radar?.topTopics || [];
          recentMistakes = radar?.mistakes || [];
        } catch (_err) { logSwallowed('edge-vaults:getWeakRadar', _err); }
      }
      const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs });
      const connectedSlotProfiles = Object.fromEntries(
        statuses.map(s => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }])
      );
      const brief: any = await executeMorningBriefSync({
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
      const nowIso = new Date(nowMs).toISOString();
      const digest = buildScheduleDigest({
        slotStates: brief?.slotSummaries || connectedSlotProfiles,
        morningBrief: brief,
        slotDefs: pack.workspaceSlots,
        pack,
        nowIso,
      });
      const saved = await saveScheduleDigestPayload(digest, nowIso);
      savePrewarmedMorningBrief({
        brief,
        focusSlot: 'all',
        packId: pack.id,
        warmedAtMs: nowMs,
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
