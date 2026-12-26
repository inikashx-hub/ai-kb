/**
 * Pure, runtime-agnostic Zero-Exposure Credential Vault, RFC 6238 TOTP generator,
 * strict origin matcher, and 1Password Connect REST helpers shared across Browser UI,
 * Express (Node.js), and Cloudflare Worker.
 */
export declare const CREDENTIAL_VAULT_META_KEY = "credentialVaultEnc";
export declare const CREDENTIAL_PROVIDERS: Set<string>;
export declare const CREDENTIAL_FIELD_TYPES: Set<string>;
export interface CredentialEntry {
    id: string;
    label: string;
    provider: 'builtin' | 'onepassword';
    allowedOrigins: string[];
    usernameHint: string;
    username: string;
    password: string;
    totpSecret: string;
    opVaultId: string;
    opItemId: string;
    opReference: string;
    createdAt: string;
    updatedAt: string;
}
export interface RedactedCredentialEntry {
    id: string;
    label: string;
    provider: 'builtin' | 'onepassword';
    allowedOrigins: string[];
    usernameHint: string;
    hasUsername: boolean;
    hasPassword: boolean;
    hasTotp: boolean;
    opVaultId: string;
    opItemId: string;
    opReference: string;
    createdAt: string;
    updatedAt: string;
}
export interface CredentialVaultStore {
    version: number;
    updatedAt: string;
    entries: CredentialEntry[];
}
export interface TotpCodeResult {
    code: string;
    validForSec: number;
    periodSec: number;
}
export interface ParsedOpReference {
    valid: boolean;
    vault: string;
    item: string;
    section: string;
    field: string;
}
export declare function extractOriginSafe(rawUrl?: string): string;
export declare function normalizeAllowedOrigins(input?: string | string[]): string[];
export declare function isOriginAllowedForCredential(targetUrl?: string, allowedOrigins?: string | string[]): boolean;
export declare function maskUsernameHint(rawUsername?: string): string;
export declare function decodeBase32Secret(rawSeed?: string): Uint8Array | null;
export declare function isValidBase32TotpSeed(rawSeed?: string): boolean;
export declare function generateTotpCode(base32Secret?: string, { nowMs, periodSec, digits }?: {
    nowMs?: number;
    periodSec?: number;
    digits?: number;
}): Promise<TotpCodeResult>;
export declare function parseOpReference(raw?: string): ParsedOpReference;
export declare function createEmptyCredentialVault(nowMs?: number): CredentialVaultStore;
export declare function normalizeCredentialEntryInput(input?: Record<string, any>, { existing, nowMs }?: {
    existing?: Partial<CredentialEntry> | null;
    nowMs?: number;
}): {
    ok: boolean;
    error?: string;
    entry?: CredentialEntry;
};
export declare function normalizeCredentialVaultStore(rawVault?: any, { nowMs }?: {
    nowMs?: number;
}): CredentialVaultStore;
export declare function redactCredentialEntryForClient(entry?: any): RedactedCredentialEntry | null;
export declare function listRedactedCredentialEntries(rawVault?: any, { targetUrl }?: {
    targetUrl?: string;
}): RedactedCredentialEntry[];
export declare function upsertCredentialEntryInVault(rawVault?: any, input?: Record<string, any>, { nowMs }?: {
    nowMs?: number;
}): {
    ok: boolean;
    error: string | undefined;
    vault: CredentialVaultStore;
    entry?: undefined;
    redacted?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    entry: CredentialEntry;
    redacted: RedactedCredentialEntry | null;
    vault: CredentialVaultStore;
};
export declare function deleteCredentialEntryFromVault(rawVault?: any, entryId?: string, { nowMs }?: {
    nowMs?: number;
}): {
    ok: boolean;
    removed: boolean;
    vault: CredentialVaultStore;
};
export declare function buildCredentialFillToolResult({ ok, entry, origin, fieldsInjected, totpGenerated, error, }?: {
    ok?: boolean;
    entry?: Partial<CredentialEntry> | null;
    origin?: string;
    fieldsInjected?: string[];
    totpGenerated?: boolean;
    error?: string;
}): {
    ok: boolean;
    injected: boolean;
    privacyMode: boolean;
    origin: string;
    error: string;
    zeroExposure?: undefined;
    entryId?: undefined;
    label?: undefined;
    provider?: undefined;
    fieldsInjected?: undefined;
    totpGenerated?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    injected: boolean;
    privacyMode: boolean;
    zeroExposure: boolean;
    entryId: string;
    label: string;
    provider: string;
    origin: string;
    fieldsInjected: string[];
    totpGenerated: boolean;
};
export declare function parseOnePasswordConnectConfig(env?: Record<string, any>): {
    serviceAccountConfigured: boolean;
    connectConfigured: boolean;
    connectHost: string;
    connectToken: string;
};
export declare function listConnectVaults({ host, token, fetchImpl, }?: {
    host?: string;
    token?: string;
    fetchImpl?: typeof fetch;
}): Promise<{
    id: string;
    name: string;
}[]>;
export declare function listConnectItems({ host, token, vaultId, maxItems, fetchImpl, }?: {
    host?: string;
    token?: string;
    vaultId?: string;
    maxItems?: number;
    fetchImpl?: typeof fetch;
}): Promise<{
    id: string;
    title: string;
    category: string;
    vaultId: string;
    vaultName: string;
    allowedOrigins: string[];
}[]>;
export declare function extractCredentialsFromConnectItem(item?: Record<string, any>): {
    username: string;
    password: string;
    totpSecret: string;
    totpCode: string;
};
export declare function resolveConnectItemCredentials({ host, token, vaultId, itemId, reference, fetchImpl, }?: {
    host?: string;
    token?: string;
    vaultId?: string;
    itemId?: string;
    reference?: string;
    fetchImpl?: typeof fetch;
}): Promise<{
    username: string;
    password: string;
    totpSecret: string;
    totpCode: string;
}>;
//# sourceMappingURL=credential-vault.d.ts.map