/**
 * progent-policy.ts
 *
 * Progent Privilege-Confinement Policy DSL & Monotonic Semilattice Engine (arXiv:2504.11703):
 *   1. Scoped initial task-policy derivation from user intent & connector scope
 *   2. Fine-grained argument/domain/path/command/slot policy evaluation
 *   3. Monotonic narrowing meet operator (strictly rejects widening attempts)
 *   4. Passkey/HITL re-authorization widening with cryptographic audit grants
 */
export declare const PROGENT_INTRINSIC_TOOLS: readonly ["narrow_run_policy"];
export declare const PROGENT_NARROW_POLICY_DECLARATION: Readonly<{
    name: "narrow_run_policy";
    description: "Monotonically narrow (tighten) the active Progent security confinement policy for this run. Widening attempts are strictly rejected.";
    parameters: {
        type: string;
        properties: {
            reason: {
                type: string;
                description: string;
            };
            allowedTools: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedWritePathPrefixes: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedReadPathPrefixes: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedDomains: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedUrlPrefixes: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedCommands: {
                type: string;
                items: {
                    type: string;
                };
            };
            allowedWorkspaceSlots: {
                type: string;
                items: {
                    type: string;
                };
            };
            maxTimeoutMs: {
                type: string;
            };
            allowExternalNetwork: {
                type: string;
            };
            allowProcessExec: {
                type: string;
            };
            onViolation: {
                type: string;
                enum: string[];
            };
        };
        required: string[];
    };
}>;
export interface ProgentArgPredicates {
    forbiddenKeys?: string[];
    argPrefix?: Record<string, string>;
    argRegex?: Record<string, string>;
}
export interface ProgentToolRule {
    argPredicates?: ProgentArgPredicates;
}
export interface ProgentReauthGrant {
    grantId: string;
    approvalId: string;
    authorizedBy: string;
    toolName: string;
    violationKind: string;
    wideningApplied: string[];
    argDigestSha256: string;
    reason: string;
    grantedAt: string;
}
export interface ProgentPolicy {
    runId: string;
    revision: number;
    allowedTools: string[] | null;
    allowedWritePathPrefixes: string[] | null;
    allowedReadPathPrefixes: string[] | null;
    allowedDomains: string[] | null;
    allowedUrlPrefixes: string[] | null;
    allowedCommands: string[] | null;
    allowedWorkspaceSlots: string[] | null;
    maxTimeoutMs: number | null;
    allowExternalNetwork: boolean;
    allowProcessExec: boolean;
    onViolation: 'require_reauth' | 'deny';
    toolRules: Record<string, ProgentToolRule>;
    reauthorizationGrants: ProgentReauthGrant[];
    policyDigestSha256: string;
}
export interface ProgentEvalResult {
    ok?: boolean;
    allowed: boolean;
    decision: 'allow' | 'require_reauth' | 'deny';
    policyViolated: boolean;
    requiresReauth: boolean;
    violationKind: string;
    reason: string;
    nextPolicy?: ProgentPolicy;
    rejectedWidenings?: string[];
}
export interface ProgentNarrowResult {
    ok: boolean;
    widenedAttempted?: boolean;
    rejectedWidenings?: string[];
    policy: ProgentPolicy;
    error?: string;
}
export interface ProgentWidenResult {
    ok: boolean;
    policy?: ProgentPolicy;
    grant?: ProgentReauthGrant;
    wideningApplied?: string[];
    error?: string;
}
export declare function normalizeDomainToken(val: unknown): string;
export declare function isDomainCoveredByList(host: unknown, allowedDomains: unknown[]): boolean;
export declare function normalizeUrlPrefix(val: unknown): string;
export declare function isUrlPrefixCovered(url: unknown, allowedPrefixes: unknown[]): boolean;
export declare function normalizePathPrefix(val: unknown): string;
export declare function isPathCoveredByPrefix(targetPath: unknown, prefix: unknown): boolean;
export declare function isPathPrefixSubsumed(candidatePrefix: unknown, parentPrefixes: unknown[]): boolean;
export declare function extractScopedHintsFromPrompt(prompt?: string): {
    domains: string[];
    urlPrefixes: string[];
    writePathPrefixes: string[];
};
export declare function computeProgentPolicyDigestSync(policy: Partial<ProgentPolicy>): string;
export declare function computeProgentPolicyDigestAsync(policy: Partial<ProgentPolicy>): Promise<string>;
export declare function normalizeProgentPolicy(raw: Partial<ProgentPolicy> | Record<string, any> | null | undefined, runIdFallback?: string): ProgentPolicy;
export declare function deriveInitialProgentPolicy(opts?: {
    runId?: string;
    userIntentText?: string;
    initialPolicy?: Partial<ProgentPolicy> | Record<string, any> | null;
    allowedConnectors?: unknown[];
    enabledMcpConnectors?: Array<{
        url?: string;
        endpoint?: string;
    }>;
    onViolation?: string;
    allowedTools?: string[] | null;
    allowedDomains?: string[] | null;
    allowedUrlPrefixes?: string[] | null;
    allowedWritePathPrefixes?: string[] | null;
    allowedReadPathPrefixes?: string[] | null;
    allowedCommands?: string[] | null;
    allowedWorkspaceSlots?: string[] | null;
    allowExternalNetwork?: boolean;
    allowProcessExec?: boolean;
    maxTimeoutMs?: number | null;
}): ProgentPolicy;
export declare function narrowProgentPolicy(currentPolicy: Partial<ProgentPolicy> | null | undefined, delta?: Record<string, any>, opts?: {
    actor?: string;
    reason?: string;
    strictRejectWidening?: boolean;
}): ProgentNarrowResult;
export declare function widenProgentPolicyWithAuthorization(currentPolicy: Partial<ProgentPolicy> | null | undefined, opts?: {
    toolName?: string;
    args?: Record<string, any>;
    violationKind?: string;
    authorization?: {
        approvalId?: string;
        authorizedBy?: string;
        reason?: string;
    } | null;
    reason?: string;
    argDigestSha256?: string;
}): ProgentWidenResult;
export declare function evaluateProgentToolCall(rawPolicy: Partial<ProgentPolicy> | null | undefined, toolName?: string, args?: Record<string, any>, meta?: Record<string, any>): ProgentEvalResult;
/**
 * Deterministic Financial Rail & Scoped Payment Intent Policy Core.
 * Unconditionally blocks prohibited high-risk financial rails (wire/ACH/securities/crypto)
 * and binds commerce checkouts to deterministic spend caps & passkey HITL challenges.
 */
export interface ScopedPaymentIntent {
    intentId: string;
    merchantOrigin: string;
    amountCents: number;
    maxCapCents: number;
    currency: string;
    singleUse: boolean;
    expiresAtIso: string;
    description: string;
}
export interface NormalizePaymentIntentResult {
    ok: boolean;
    intent?: ScopedPaymentIntent;
    exceededCap?: boolean;
    error?: string;
}
export interface FinancialGuardrailEvaluation {
    decision: 'unconditional_block' | 'allow' | 'block' | 'require_scoped_passkey_hitl';
    blocked: boolean;
    hardBlocked?: boolean;
    requiresApproval?: boolean;
    requiresPasskey?: boolean;
    railId?: string;
    reason?: string;
    paymentIntent?: ScopedPaymentIntent;
    paymentIntentDigestSha256?: string;
}
export declare function normalizeScopedPaymentIntent(raw?: Record<string, any>, { allowedMerchants, maxCapCents }?: {
    allowedMerchants?: string[];
    maxCapCents?: number;
}): NormalizePaymentIntentResult;
export declare function evaluateDeterministicFinancialGuardrail({ toolName, args, workspacePolicy, approvalId, jobId, }?: {
    toolName?: string;
    args?: Record<string, any>;
    workspacePolicy?: Record<string, any>;
    approvalId?: string;
    jobId?: string;
}): Promise<FinancialGuardrailEvaluation>;
//# sourceMappingURL=progent-policy.d.ts.map