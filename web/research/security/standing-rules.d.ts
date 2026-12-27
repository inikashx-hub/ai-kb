/**
 * Pure runtime-agnostic Standing Rules engine:
 * - Non-overridable Hard-Blocked categories (financial, destructive, credential, external_send)
 * - Deterministic scoped auto-approve predicate matching
 * - Fail-closed taint suspension when turns ingest untrusted external data
 * - One-click HITL approval promotion drafts & bounded audit log helpers
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */
export type HardBlockCategoryId = 'financial' | 'destructive' | 'credential' | 'external_send';
export interface HardBlockCategoryInfo {
    id: HardBlockCategoryId;
    label: string;
    description: string;
}
export declare const HARD_BLOCK_CATEGORIES: HardBlockCategoryInfo[];
export declare const STANDING_RULE_TTL_OPTIONS: {
    id: string;
    label: string;
    ms: number;
}[];
export declare const STANDING_RULE_PRESETS: ({
    id: string;
    label: string;
    category: string;
    toolName: string;
    workspaceSlot: string;
    predicates: {
        argPrefix: {
            folder: string;
            title?: undefined;
        };
        language?: undefined;
        maxTimeoutMs?: undefined;
    };
} | {
    id: string;
    label: string;
    category: string;
    toolName: string;
    workspaceSlot: string;
    predicates: {
        argPrefix: {
            folder?: undefined;
            title: string;
        };
        language?: undefined;
        maxTimeoutMs?: undefined;
    };
} | {
    workspaceSlot?: undefined;
    id: string;
    label: string;
    category: string;
    toolName: string;
    predicates: {
        argPrefix?: undefined;
        language: string;
        maxTimeoutMs: number;
    };
})[];
export declare function getPackStandingRulePresets(pack?: any): any[];
export declare function getHardBlockCategoryInfo(categoryId?: string): HardBlockCategoryInfo | null;
export interface HardBlockClassification {
    hardBlocked: boolean;
    category: HardBlockCategoryId | '';
    categoryLabel: string;
    reason: string;
}
/**
 * Strictly non-overridable classifier for Financial, Destructive, Credential,
 * and External Send categories. Evaluates tool name, raw MCP name/description,
 * and structured argument keys/values.
 */
export declare function classifyHardBlockedAction(toolName?: string, args?: any, meta?: any): HardBlockClassification;
export interface StandingPredicates {
    urlOrigin?: string;
    allowedDomains?: string[];
    pathPrefix?: string;
    actionAllowlist?: string[];
    argEquals?: Record<string, string>;
    argPrefix?: Record<string, string>;
    language?: string;
    maxTimeoutMs?: number;
}
export declare function normalizeStandingPredicates(raw?: any): StandingPredicates;
export declare function formatStandingRuleScopeSummary(rule?: any): string;
export declare function computeStandingRuleExpiryMs(ttlMode?: string, nowMs?: number): number;
export interface StandingRule {
    id: string;
    label: string;
    enabled: boolean;
    source: string;
    category: string;
    toolName: string;
    rawToolName: string;
    connectorId: string;
    workspaceSlot: string;
    predicates: StandingPredicates;
    ttlMode: string;
    expiresAtMs: number;
    hitCount: number;
    lastMatchedAt: string;
    createdAt: string;
    updatedAt: string;
}
export declare function normalizeStandingRule(input?: any, nowMs?: number): StandingRule;
/**
 * Validate a candidate Standing Rule before saving.
 * Rejects wildcard tools, missing narrowing predicates, and all hard-blocked categories.
 */
export declare function validateStandingRuleCandidate(input?: any, meta?: any): {
    ok: boolean;
    hardBlocked: boolean;
    error: string;
    category?: undefined;
    rule?: undefined;
} | {
    ok: boolean;
    hardBlocked: boolean;
    category: "" | HardBlockCategoryId;
    error: string;
    rule?: undefined;
} | {
    category?: undefined;
    error?: undefined;
    ok: boolean;
    hardBlocked: boolean;
    rule: StandingRule;
};
/**
 * Derive a narrow, safe Standing Rule draft directly from a pending HITL approval card.
 */
export declare function buildRuleDraftFromPendingAction(pendingAction?: any, { ttlMode, nowMs }?: {
    ttlMode?: string;
    nowMs?: number;
}): {
    eligible: boolean;
    hardBlocked: boolean;
    reason: string;
    categoryLabel?: undefined;
    category?: undefined;
    ruleDraft?: undefined;
    scopeSummary?: undefined;
} | {
    eligible: boolean;
    hardBlocked: boolean;
    category: string;
    categoryLabel: string;
    reason: string;
    ruleDraft?: undefined;
    scopeSummary?: undefined;
} | {
    categoryLabel?: undefined;
    eligible: boolean;
    hardBlocked: boolean;
    category: string;
    reason: string | undefined;
    ruleDraft?: undefined;
    scopeSummary?: undefined;
} | {
    categoryLabel?: undefined;
    category?: undefined;
    reason?: undefined;
    eligible: boolean;
    hardBlocked: boolean;
    ruleDraft: StandingRule;
    scopeSummary: string;
};
export declare function doesStandingRuleMatch(rule: any, { toolName, args, connectorId, workspaceSlot, nowMs, }?: {
    toolName?: string;
    args?: any;
    connectorId?: string;
    workspaceSlot?: string;
    nowMs?: number;
}): boolean;
/**
 * Evaluate Standing Rules for a tool call that requires write/execution authorization.
 * Precedence:
 *   1. Hard-block classifier (financial, destructive, credential, external_send) -> NEVER auto-approves
 *   2. Turn taint suspension (taintedReasons.length > 0) -> suspends all Standing Rules for this turn
 *   3. Exact scoped Standing Rule predicate match -> auto-approves with audit metadata
 *   4. Otherwise -> falls back to HITL (promotionEligible: true)
 */
export declare function evaluateStandingRules({ toolName, args, connectorId, workspaceSlot, taintedReasons, rules, meta, nowMs, }?: {
    toolName?: string;
    args?: any;
    connectorId?: string;
    workspaceSlot?: string;
    taintedReasons?: any[];
    rules?: any[];
    meta?: any;
    nowMs?: number;
}): {
    decision: string;
    matched: boolean;
    hardBlocked: boolean;
    hardBlockCategory: string;
    hardBlockCategoryLabel: string;
    taintedSuspended: boolean;
    suspendedRule: {
        id: any;
        label: any;
    } | null;
    matchedRule: null;
    promotionEligible: boolean;
    policy: string;
    reason: string;
} | {
    decision: string;
    matched: boolean;
    hardBlocked: boolean;
    hardBlockCategory: string;
    hardBlockCategoryLabel: string;
    taintedSuspended: boolean;
    suspendedRule: null;
    matchedRule: any;
    promotionEligible: boolean;
    policy: string;
    reason: string;
};
export interface StandingRuleAuditEntry {
    id: string;
    timestamp: string;
    decision: string;
    ruleId: string;
    ruleLabel: string;
    toolName: string;
    summary: string;
    threadId: string;
    runtime: string;
    prevHash?: string;
    entryHash?: string;
}
export declare function normalizeStandingRuleAuditLog(rawLog?: any[]): StandingRuleAuditEntry[];
export declare function appendStandingRuleAuditEntry(rawLog?: any[], entry?: any, nowMs?: number): StandingRuleAuditEntry[];
export declare function summarizeStandingRulesMetrics(rules?: any[], auditLog?: any[], nowMs?: number): {
    totalCount: number;
    activeCount: number;
    pausedCount: number;
    autoApprovedToday: number;
    taintSuspendedCount: number;
    hardBlockedCategoriesCount: number;
};
//# sourceMappingURL=standing-rules.d.ts.map