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
export declare function subscribeWorkspaceAuthChanges(listener: (statuses: WorkspaceSlotStatus[]) => void): () => void;
export declare function setServerWorkspaceVaultStatuses(packIdOrOpts?: any, statuses?: any[]): void;
export declare function clearServerWorkspaceVaultStatuses(opts?: any): void;
export declare function markLocalSlotExpired(slotId: string, { reason, packId, slotDefs, pack }?: any): void;
export declare function exportActiveTokensForSync({ packId, slotDefs, pack, nowMs }?: any): any[];
export declare function loadFirebaseWorkspaceConfig(forceReload?: boolean): Promise<any>;
export declare function setInMemorySlotToken(slotId: string, { accessToken, expiresInSec, email, displayName, packId, slotDefs, pack }?: any): void;
export declare function connectWorkspaceSlot(slotId: string, { loginHint, packId, slotDefs, pack }?: any): Promise<any>;
export declare function disconnectWorkspaceSlot(slotId: string, { clearSavedEmail, packId, slotDefs, pack }?: any): void;
export declare function getActiveWorkspaceTokens(nowMsOrOpts?: number | any, maybeOpts?: any): Record<string, string>;
export declare function buildWorkspaceTokenHeader(nowMsOrOpts?: number | any, maybeOpts?: any): Record<string, string>;
export declare function getWorkspaceSlotStatuses(nowMsOrOpts?: number | any, maybeOpts?: any): WorkspaceSlotStatus[];
export declare function hasAnyWorkspaceConnection(opts?: any): boolean;
export declare function getConnectedSlotProfileMap(opts?: any): Record<string, any>;
export declare function signInFirebaseAppGoogle(): Promise<{
    idToken: string;
    uid: string;
    email: string;
    displayName: string;
}>;
export declare function signInFirebaseAppEmail(email: string, password: string): Promise<{
    idToken: string;
    uid: string;
    email: string;
    displayName: string;
}>;
export declare function signUpFirebaseAppEmail(email: string, password: string, displayName?: string): Promise<{
    idToken: string;
    uid: string;
    email: string;
    displayName: string;
}>;
//# sourceMappingURL=firebase-workspace-auth.d.ts.map