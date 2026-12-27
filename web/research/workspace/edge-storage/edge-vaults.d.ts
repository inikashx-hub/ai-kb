import type { createKnowledgeGraphStore } from '../../data/knowledge-graph.js';
import type { createSqlFeavlDocRevisionStore } from '../../data/hashrope.js';
import type { SqlAdapter } from './sql-adapters.js';
export declare const WORKSPACE_TOKEN_VAULT_META_KEY = "workspaceTokenVaultEnc";
export declare const DEFAULT_AUTO_DIGEST_STALE_MS: number;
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
    getWeakRadar?: (() => Promise<{
        topTopics?: unknown[];
        mistakes?: unknown[];
        [key: string]: unknown;
    } | null>) | null;
    autoDigestStaleMs: number;
    readEnv: (key: string) => string;
    getMeta: (key: string, fallback?: string) => string;
    setMeta: (key: string, value: string, nowIso?: string) => void;
    bumpRevision: (nowIso?: string) => number;
    invalidatePrewarmCaches: (reason?: string, nowMs?: number) => void;
    getActiveDomainPack: (requestedId?: string) => {
        id: string;
        workspaceSlots?: Array<{
            id: string;
            label?: string;
            [key: string]: unknown;
        }>;
        [key: string]: unknown;
    };
    addNotification: (opts?: Record<string, unknown>) => unknown;
    savePrewarmedMorningBrief: (opts?: Record<string, unknown>) => unknown;
    kgStore: ReturnType<typeof createKnowledgeGraphStore>;
    docHistory: ReturnType<typeof createSqlFeavlDocRevisionStore>;
    scheduleBg: (promise: Promise<unknown>) => void;
}
export declare function createEdgeVaultSlice(deps: EdgeVaultSliceDeps): {
    loadWorkspaceVaultAsync: (force?: boolean) => Promise<import("../workspace-vault.js").WorkspaceVaultStore>;
    saveWorkspaceVaultAsync: (nextVault: any, nowIso?: string) => Promise<import("../workspace-vault.js").WorkspaceVaultStore>;
    getWorkspaceVaultStatusesSync: ({ packId, slotDefs, nowMs }?: any) => {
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
    getWorkspaceVaultStatusesAsync: ({ packId, slotDefs, nowMs }?: any) => Promise<{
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
    }[]>;
    emitWorkspaceVaultBroadcast: (packId?: string) => {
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
    upsertWorkspaceVaultTokensAsync: (entries?: any, { packId, slotDefs, nowMs }?: any) => Promise<{
        ok: boolean;
        updatedSlots: string[];
        packId: string;
        statuses: {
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
    }>;
    markVaultedSlotExpiredAsync: ({ packId, slot, reason, nowMs, }?: any) => Promise<{
        ok: boolean;
        changed: boolean;
        notified: boolean;
        statuses: {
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
    }>;
    deleteVaultedSlotTokenAsync: ({ packId, slot, nowMs }?: any) => Promise<{
        ok: boolean;
        removed: boolean;
        packId: string;
        statuses: {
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
    }>;
    resolveVaultedTokensAsync: ({ packId, slotDefs, nowMs, refreshGoogleTokenFn, }?: any) => Promise<{
        [x: string]: string;
    }>;
    loadCredentialVaultAsync: (force?: boolean) => Promise<any>;
    listCredentialEntriesSync: ({ targetUrl }?: {
        targetUrl?: string | undefined;
    }) => import("../../security/credential-vault.js").RedactedCredentialEntry[];
    listCredentialEntriesAsync: ({ targetUrl }?: {
        targetUrl?: string | undefined;
    }) => Promise<import("../../security/credential-vault.js").RedactedCredentialEntry[]>;
    upsertCredentialEntryAsync: (input?: any, { nowMs }?: {
        nowMs?: number | undefined;
    }) => Promise<{
        ok: boolean;
        error: string | undefined;
        entry?: undefined;
        entries?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        entry: import("../../security/credential-vault.js").RedactedCredentialEntry | null | undefined;
        entries: import("../../security/credential-vault.js").RedactedCredentialEntry[];
    }>;
    deleteCredentialEntryAsync: (entryId?: string, { nowMs }?: {
        nowMs?: number | undefined;
    }) => Promise<{
        ok: boolean;
        removed: boolean;
        entries: import("../../security/credential-vault.js").RedactedCredentialEntry[];
    }>;
    getCredentialEntryForServerAsync: ({ entryId, targetUrl }?: {
        entryId?: string | undefined;
        targetUrl?: string | undefined;
    }) => Promise<{
        ok: boolean;
        error: string;
        entry?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        entry: any;
    }>;
    saveScheduleDigestPayload: (raw?: any, nowIso?: string) => {
        version: number;
        updatedAt: string;
        slots: {
            [k: string]: {
                label: string;
                email: string;
                connected: boolean;
            };
        };
        upcomingEvents: any;
        dueTasks: any;
        examAlerts: any;
        weakTopics: any;
    };
    refreshScheduleDigestFromVaultAsync: ({ force, packId }?: {
        force?: boolean | undefined;
        packId?: string | undefined;
    }) => Promise<{
        [key: string]: unknown;
        ok?: boolean;
        refreshed?: boolean;
    } | null>;
};
//# sourceMappingURL=edge-vaults.d.ts.map