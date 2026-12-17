/**
 * Bounded Self-Healing Micro-Loops & Schema-First Diagnostics
 * (Self-Healing Agentic Orchestrators, arXiv:2606.01416 & arXiv:2603.13404)
 *
 * Implements a deterministic, token-budgeted finite-state recovery loop
 * (`detect -> classify -> repair -> verify`) inside the tool execution harness:
 *  - Isolates security/policy blocks (CaMeL, Progent, RAC, DLP, HITL) as terminal `blocked`
 *  - Distinguishes auth errors, transient timeouts/429s (read-only retries), malformed args,
 *    and external SaaS / MCP / Shadow-API schema drift
 *  - Repairs malformed arguments deterministically against declared JSON Schema
 *    (JSON string parsing, snake_case<->camelCase aliasing, scalar/array coercion,
 *    case-insensitive enum canonicalization, default backfill, unknown key stripping)
 *  - Caps recovery per-call, per-run, and by token burn budget to eliminate runaway retries
 *  - Emits compact, token-bounded schema-first diagnostic envelopes on exhaustion
 */
export declare const SELF_HEALING_VERSION = "2606.01416-2603.13404-v1";
export declare const SELF_HEALING_STATES: readonly ['detect', 'classify', 'repair', 'verify', 'healed', 'exhausted', 'blocked'];
export type SelfHealingStateName = (typeof SELF_HEALING_STATES)[number];
export declare const FAILURE_CATEGORIES: readonly ['security_blocked', 'malformed_args', 'schema_drift', 'transient_timeout', 'rate_limit', 'auth_error', 'non_retryable'];
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];
export declare const DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL = 2;
export declare const DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN = 6;
export declare const DEFAULT_MAX_REPAIR_TOKEN_BUDGET = 1200;
export declare const DEFAULT_REPAIR_BACKOFF_MS: number[];
export declare const DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD = 3;
export interface SchemaValidationDetails {
    missingRequired: string[];
    typeMismatches: Array<{
        field: string;
        expected: string;
        actual: string;
    }>;
    unknownKeys: string[];
    aliasCandidates: Array<{
        from: string;
        to: string;
    }>;
    enumViolations: Array<{
        field: string;
        allowed: any[];
        actual: any;
    }>;
    stringifiedArgs: boolean;
}
export interface ToolFailureDiagnostic {
    toolName: string;
    category: FailureCategory;
    healable: boolean;
    terminalState: 'blocked' | 'exhausted' | 'repair';
    reason: string;
    httpStatus: number;
    accessLevel: 'read' | 'write';
    unknownKeys: string[];
    missingFields: string[];
    schemaIssues: SchemaValidationDetails;
    compactError: string;
}
export interface ToolArgRepairResult {
    toolName: string;
    repaired: boolean;
    argsChanged: boolean;
    args: Record<string, any>;
    changes: string[];
    missingRequired: string[];
    typeMismatches: Array<{
        field: string;
        expected: string;
        actual: string;
    }>;
    unknownKeys: string[];
    enumViolations: Array<{
        field: string;
        allowed: any[];
        actual: any;
    }>;
    valid: boolean;
}
export declare function estimateDiagnosticTokens(input: unknown): number;
export declare function isToolFailureResult(result: any, error?: any): boolean;
export declare function extractErrorTextFromResult(result: any, error?: any): string;
export declare function inspectArgsAgainstSchema(args: any, rawSchema: any): SchemaValidationDetails;
export declare function classifyToolFailureDiagnostic({ toolName, args, result, error, schema, accessLevel, httpStatus, }?: {
    toolName?: string;
    args?: any;
    result?: any;
    error?: any;
    schema?: any;
    accessLevel?: 'read' | 'write';
    httpStatus?: number;
}): ToolFailureDiagnostic;
/**
 * Deterministically repair tool arguments against a JSON Schema / Gemini function declaration.
 */
export declare function repairToolArgumentsFromSchema({ toolName, args, schema, diagnostic, allowStripUnknown, }?: {
    toolName?: string;
    args?: any;
    schema?: any;
    diagnostic?: Partial<ToolFailureDiagnostic> | null;
    allowStripUnknown?: boolean;
}): ToolArgRepairResult;
/**
 * Build a compact, token-bounded schema-first diagnostic envelope returned to the planner
 * or emitted in telemetry/traces without flooding prompt context.
 */
export declare function buildSchemaFirstDiagnosticEnvelope({ toolName, args, schema, diagnostic, repairResult, attempts, state, budgetRemainingTokens, connectorId, }: {
    toolName?: string;
    args?: any;
    schema?: any;
    diagnostic: ToolFailureDiagnostic;
    repairResult?: ToolArgRepairResult | null;
    attempts?: number;
    state?: SelfHealingStateName;
    budgetRemainingTokens?: number;
    connectorId?: string;
}): {
    version: string;
    state: "blocked" | "classify" | "detect" | "exhausted" | "healed" | "repair" | "verify";
    toolName: string;
    connectorId?: string;
    category: "auth_error" | "malformed_args" | "non_retryable" | "rate_limit" | "schema_drift" | "security_blocked" | "transient_timeout";
    attempts: number;
    budgetRemainingTokens: number;
    missingRequired: string[];
    invalidTypes: {
        field: string;
        expected: string;
        actual: string;
    }[];
    enumViolations: {
        field: string;
        allowed: any[];
        actual: any;
    }[];
    unknownKeys: string[];
    expectedProperties: {
        name: string;
        type: string;
        required: any;
        enum?: any;
    }[];
    providedKeys: string[];
    repairChanges: string[];
    compactError: string;
    nextActionHint: string;
};
export interface SelfHealingPersistedState {
    version: string;
    maxAttemptsPerCall: number;
    maxAttemptsPerRun: number;
    maxRepairTokenBudget: number;
    repairTokensBurned: number;
    runAttempts: number;
    attemptsByCallKey: Record<string, number>;
    driftByConnector: Record<string, number>;
    circuitBrokenConnectors: string[];
    recentEvents: any[];
    stats: {
        detectedCount: number;
        healedCount: number;
        argRepairsCount: number;
        schemaDriftRepairsCount: number;
        transientRetriesCount: number;
        exhaustedCount: number;
        securityBlockedCount: number;
        circuitBrokenCount: number;
        repairTokensBurned: number;
        replanningAvoidedCount: number;
    };
}
export declare function normalizeSelfHealingState(rawState?: any, { maxAttemptsPerCall, maxAttemptsPerRun, maxRepairTokenBudget, }?: {
    maxAttemptsPerCall?: number;
    maxAttemptsPerRun?: number;
    maxRepairTokenBudget?: number;
}): SelfHealingPersistedState;
export declare function createSelfHealingController({ maxAttemptsPerCall, maxAttemptsPerRun, maxRepairTokenBudget, backoffMs, connectorDriftCircuitThreshold, initialState, }?: {
    maxAttemptsPerCall?: number;
    maxAttemptsPerRun?: number;
    maxRepairTokenBudget?: number;
    backoffMs?: number[];
    connectorDriftCircuitThreshold?: number;
    initialState?: any;
}): {
    canAttemptHeal: ({ callKey, connectorId, category, estimatedTokens, }: {
        callKey: string;
        connectorId?: string;
        category: FailureCategory;
        estimatedTokens?: number;
    }) => {
        allowed: boolean;
        reason: string;
        state: SelfHealingStateName;
        attemptIndex: number;
        delayMs: number;
        budgetRemainingTokens: number;
    };
    recordDetected: ({ toolName, callKey, connectorId, category, round, compactError, }: {
        toolName: string;
        callKey: string;
        connectorId?: string;
        category: FailureCategory;
        round?: number;
        compactError?: string;
    }) => void;
    recordHealAttempt: ({ toolName, callKey, connectorId, category, round, repairChanges, tokensUsed, schemaRefreshed, verifiedOk, }: {
        toolName: string;
        callKey: string;
        connectorId?: string;
        category: FailureCategory;
        round?: number;
        repairChanges?: string[];
        tokensUsed?: number;
        schemaRefreshed?: boolean;
        verifiedOk?: boolean;
    }) => void;
    recordExhausted: ({ toolName, callKey, connectorId, category, round, reason, tokensUsed, }: {
        toolName: string;
        callKey: string;
        connectorId?: string;
        category: FailureCategory;
        round?: number;
        reason?: string;
        tokensUsed?: number;
    }) => void;
    exportState: () => SelfHealingPersistedState;
    getStats: () => {
        detectedCount: number;
        healedCount: number;
        argRepairsCount: number;
        schemaDriftRepairsCount: number;
        transientRetriesCount: number;
        exhaustedCount: number;
        securityBlockedCount: number;
        circuitBrokenCount: number;
        repairTokensBurned: number;
        replanningAvoidedCount: number;
        runAttempts: number;
        maxAttemptsPerCall: number;
        maxAttemptsPerRun: number;
        maxRepairTokenBudget: number;
        budgetRemainingTokens: number;
        circuitBrokenConnectors: string[];
    };
    getRecentEvents: () => any[];
};
//# sourceMappingURL=self-healing.d.ts.map