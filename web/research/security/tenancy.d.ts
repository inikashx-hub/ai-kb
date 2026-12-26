/**
 * Pure runtime-agnostic Multi-Tenant RBAC, Tenant ID Sanitization, Quota & Seal Key Derivation.
 * Zero Node/DOM globals — shared across Browser UI, Workers, and Express backend.
 */
export declare const DEFAULT_OWNER_USER_ID = "owner";
export declare const DEFAULT_PERSONAL_WORKSPACE_ID = "default";
export type WorkspaceRole = 'viewer' | 'member' | 'admin' | 'owner';
export interface TenantQuotaSummary {
    max5hTotal?: number;
    used5hTotal?: number;
    max24hTotal?: number;
    used24hTotal?: number;
}
export declare const DEFAULT_MAX_CONCURRENT_RUNS = 8;
export declare const DEFAULT_BYOK_MAX_CONCURRENT_RUNS = 32;
export interface TenantQuotaPolicy {
    maxConcurrentRuns?: number;
    maxByokConcurrentRuns?: number;
    max5hTotal?: number;
    max24hTotal?: number;
}
export interface TenantQuotaInput {
    usageSummary?: TenantQuotaSummary | null;
    quotaPolicy?: TenantQuotaPolicy | null;
    hasByok?: boolean;
    activeRunsCount?: number;
}
export interface TenantQuotaEvaluation {
    allowed: boolean;
    reason: 'byok_bypass' | 'concurrent_runs_limit' | 'quota_5h_exhausted' | 'quota_24h_exhausted' | 'within_quota';
    message: string;
}
export declare function hasMinimumRole(role?: string, minRole?: string): boolean;
export declare function sanitizeTenantId(raw?: string, fallback?: string): string;
export declare function evaluateTenantQuota({ usageSummary, quotaPolicy, hasByok, activeRunsCount, }?: TenantQuotaInput): TenantQuotaEvaluation;
export declare function deriveWorkspaceSealKeyHex(masterSecret?: string, workspaceId?: string): string;
export declare function resolveCloudflareWorkspaceId(req?: any): string;
//# sourceMappingURL=tenancy.d.ts.map