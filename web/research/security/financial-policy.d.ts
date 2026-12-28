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
//# sourceMappingURL=financial-policy.d.ts.map