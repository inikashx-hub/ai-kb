/**
 * Pure runtime-agnostic Google Workspace OAuth token vault helpers.
 */
import { mergeWorkspaceTokenMaps, sanitizeAccessToken } from './workspace-core.js';
export { sanitizeAccessToken, mergeWorkspaceTokenMaps };
export declare const WORKSPACE_TOKEN_DEFAULT_TTL_SEC = 3500;
export declare const WORKSPACE_TOKEN_REFRESH_SKEW_MS = 60000;
export declare const WORKSPACE_TOKEN_AUTO_REFRESH_WINDOW_MS: number;
export declare const WORKSPACE_TOKEN_EXPIRING_SOON_MS: number;
export declare const WORKSPACE_EXPIRED_NOTIFY_COOLDOWN_MS: number;
export declare const WORKSPACE_EXPIRING_NOTIFY_COOLDOWN_MS: number;
export interface WorkspaceVaultTokenEntry {
    packId: string;
    slot: string;
    accessToken: string;
    refreshToken: string;
    authMode: 'google_offline' | 'firebase_popup';
    expiresAtMs: number;
    lastRefreshedAtMs: number;
    refreshError: string;
    email: string;
    displayName: string;
    scopes: string[];
    connectedAt: string;
    updatedAt: string;
    status: 'connected' | 'expired' | 'revoked';
    expiredAtMs: number;
    expiredReason: string;
    lastExpiredNotifiedMs: number;
    lastExpiringNotifiedMs: number;
    source: string;
}
export interface WorkspaceVaultStore {
    version: number;
    updatedAt: string;
    packs: Record<string, Record<string, WorkspaceVaultTokenEntry>>;
}
export declare function sanitizeVaultPackId(rawPackId?: string): string;
export declare function sanitizeRefreshToken(rawToken?: string): string;
export declare function createEmptyWorkspaceVault(nowMs?: number): WorkspaceVaultStore;
export declare function normalizeWorkspaceTokenEntry(input?: any, { packId, slotDefs, nowMs, allowMissingTokenIfExpired }?: {
    packId?: string;
    slotDefs?: any;
    nowMs?: number;
    allowMissingTokenIfExpired?: boolean;
}): WorkspaceVaultTokenEntry | null;
export declare function normalizeWorkspaceVaultStore(rawVault?: any, { nowMs }?: {
    nowMs?: number | undefined;
}): WorkspaceVaultStore;
export declare function upsertVaultSlotRecords(rawVault?: any, entries?: any, { packId, slotDefs, nowMs }?: {
    packId?: string;
    slotDefs?: any;
    nowMs?: number;
}): {
    vault: WorkspaceVaultStore;
    updatedSlots: string[];
};
export declare function markVaultSlotExpired(rawVault?: any, { packId, slot, reason, revoked, nowMs, cooldownMs, }?: any): {
    vault: WorkspaceVaultStore;
    changed: boolean;
    shouldNotify: boolean;
    record?: undefined;
} | {
    vault: WorkspaceVaultStore;
    changed: any;
    shouldNotify: boolean;
    record: WorkspaceVaultTokenEntry;
};
export declare function markVaultSlotExpiringNotified(rawVault?: any, { packId, slot, nowMs, cooldownMs, }?: any): {
    vault: WorkspaceVaultStore;
    changed: boolean;
    shouldNotify: boolean;
    record?: undefined;
} | {
    vault: WorkspaceVaultStore;
    changed: boolean;
    shouldNotify: boolean;
    record: WorkspaceVaultTokenEntry;
};
export declare function removeVaultSlotRecord(rawVault?: any, { packId, slot, nowMs }?: any): {
    vault: WorkspaceVaultStore;
    removed: boolean;
};
export declare function needsVaultTokenRefresh(rec?: any, { nowMs, refreshWindowMs }?: any): boolean;
export declare function refreshGoogleOAuthAccessToken({ refreshToken, clientId, clientSecret, fetchImpl, nowMs, timeoutMs, signal, }?: {
    refreshToken?: string;
    clientId?: string;
    clientSecret?: string;
    fetchImpl?: typeof globalThis.fetch;
    nowMs?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
}): Promise<{
    ok: boolean;
    revoked: boolean;
    error: string;
    accessToken?: undefined;
    refreshToken?: undefined;
    expiresAtMs?: undefined;
    lastRefreshedAtMs?: undefined;
    scope?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    revoked: boolean;
    accessToken: string;
    refreshToken: string;
    expiresAtMs: number;
    lastRefreshedAtMs: number;
    scope: string;
}>;
export declare function evaluateVaultSlotLifecycle(rec?: any, { nowMs, skewMs, expiringSoonMs, }?: any): {
    active: boolean;
    expiringSoon: boolean;
    needsReconnect: boolean;
    canAutoRefresh: boolean;
    status: string;
    expiresAtMs: number;
    ttlRemainingMs: number;
};
export declare function resolveActiveVaultTokensForPack(rawVault?: any, { packId, slotDefs, nowMs, skewMs, }?: any): {
    tokens: Record<string, string>;
    expiredSlots: any[];
    expiringSoonSlots: any[];
    refreshCandidates: any[];
};
export declare function summarizeVaultSlotStatuses(rawVault?: any, { packId, slotDefs, nowMs, skewMs, }?: any): {
    slot: string;
    packId: string;
    label: string;
    shortLabel: string;
    accent: string;
    description: string;
    email: string;
    displayName: string;
    connectedAt: string;
    updatedAt: string;
    connected: boolean;
    vaultBacked: boolean;
    expiringSoon: boolean;
    needsReconnect: boolean;
    status: string;
    authMode: string;
    hasRefreshToken: boolean;
    autoRefreshEligible: boolean;
    lastRefreshedAtMs: number;
    refreshError: string;
    expiredReason: string;
    expiresAtMs: number;
    ttlRemainingMs: number;
    scopes: string[];
    source: string;
}[];
export declare function formatWorkspaceTtlShort(ttlRemainingMs?: number): string;
export declare function isWorkspaceAuthFailure(status?: number, message?: string): boolean;
//# sourceMappingURL=workspace-vault.d.ts.map