/**
 * Self-Healing Tool Micro-Loops (arXiv:2606.01416 & arXiv:2603.13404)
 *
 * Provides bounded, deterministic in-loop failure classification, schema-driven
 * argument repair, connector schema-drift circuit breaking, and compact
 * schema-first diagnostic envelopes while strictly honoring security boundaries
 * (Progent, RAC, DLP, CaMeL, auth errors, and write-tool non-idempotency).
 */
export declare const SELF_HEALING_VERSION = 1;
export declare const DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD = 3;
export declare const DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL = 2;
export declare const DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN = 6;
export declare const DEFAULT_MAX_REPAIR_TOKEN_BUDGET = 1200;
export declare const DEFAULT_REPAIR_BACKOFF_MS = 200;
export type SelfHealingCategory = 'security_blocked' | 'auth_error' | 'schema_drift' | 'transient_timeout' | 'rate_limit' | 'malformed_args' | 'execution_error';
export type SelfHealingTerminalState = 'blocked' | 'exhausted' | 'healed' | 'repair';
export interface SelfHealingPersistedState {
    version: number;
    attemptsByCall: Record<string, number>;
    totalAttempts: number;
    repairTokensUsed: number;
    driftCountsByConnector: Record<string, number>;
    circuitBrokenConnectors: string[];
    stats: {
        detectedCount: number;
        healedCount: number;
        argRepairsCount: number;
        schemaDriftRepairsCount: number;
        transientRetriesCount: number;
        exhaustedCount: number;
        securityBlockedCount: number;
        replanningAvoidedCount: number;
        circuitBrokenCount: number;
        repairTokensUsed: number;
        budgetRemainingTokens: number;
    };
}
export interface JsonSchemaProperty {
    type?: string;
    items?: JsonSchemaProperty;
    enum?: unknown[];
    default?: unknown;
    description?: string;
    properties?: Record<string, JsonSchemaProperty>;
    required?: string[];
    additionalProperties?: boolean;
    [key: string]: unknown;
}
export interface JsonSchemaLike extends JsonSchemaProperty {
    parameters?: JsonSchemaProperty;
}
export interface ToolFailureDiagnostic {
    category: SelfHealingCategory;
    healable: boolean;
    terminalState: SelfHealingTerminalState;
    reason: string;
    compactError: string;
    httpStatus: number;
    accessLevel: 'read' | 'write';
}
export interface ToolRepairResult {
    valid: boolean;
    repaired: boolean;
    argsChanged: boolean;
    args: Record<string, unknown>;
    changes: string[];
    missingRequired: string[];
    invalidFields: string[];
}
export declare function isToolFailureResult(resultObj: unknown): boolean;
export declare function classifyToolFailureDiagnostic({ toolName, args, result, schema: _schema, accessLevel, }?: {
    toolName?: string;
    args?: unknown;
    result?: unknown;
    schema?: JsonSchemaLike | null;
    accessLevel?: 'read' | 'write' | string;
}): ToolFailureDiagnostic;
export declare function repairToolArgumentsFromSchema({ toolName: _toolName, args, schema, diagnostic: _diagnostic, allowStripUnknown, }?: {
    toolName?: string;
    args?: unknown;
    schema?: JsonSchemaLike | null;
    diagnostic?: Partial<ToolFailureDiagnostic> | null;
    allowStripUnknown?: boolean;
}): ToolRepairResult;
export declare function estimateDiagnosticTokens({ toolName, args, err, schema, }?: {
    toolName?: string;
    args?: unknown;
    err?: string;
    schema?: JsonSchemaLike | null;
}): number;
export declare function buildSchemaFirstDiagnosticEnvelope({ toolName, args, schema, diagnostic, repairResult, attempts, state, budgetRemainingTokens, connectorId, }?: {
    toolName?: string;
    args?: unknown;
    schema?: JsonSchemaLike | null;
    diagnostic?: Partial<ToolFailureDiagnostic> | null;
    repairResult?: Partial<ToolRepairResult> | null;
    attempts?: number;
    state?: SelfHealingTerminalState | string;
    budgetRemainingTokens?: number;
    connectorId?: string;
}): {
    version: number;
    toolName: string;
    connectorId: string;
    state: string;
    category: string;
    reason: string;
    compactError: string;
    attempts: number;
    budgetRemainingTokens: number;
    missingRequired: string[];
    expectedProperties: {
        name: string;
        type: string;
        required: boolean;
        enum?: unknown[] | undefined;
        truncatedEnumCount?: number | undefined;
        description?: string | undefined;
    }[];
    truncatedPropertyCount: number;
    nextActionHint: string;
};
export declare function normalizeSelfHealingState(raw?: unknown): SelfHealingPersistedState;
export declare function createSelfHealingController({ maxAttemptsPerCall, maxAttemptsPerRun, maxRepairTokenBudget, backoffMs, connectorDriftCircuitThreshold, initialState, }?: {
    maxAttemptsPerCall?: number;
    maxAttemptsPerRun?: number;
    maxRepairTokenBudget?: number;
    backoffMs?: number;
    connectorDriftCircuitThreshold?: number;
    initialState?: Partial<SelfHealingPersistedState> | Record<string, unknown> | null;
}): {
    canAttemptHeal({ callKey, connectorId, category, estimatedTokens, }?: {
        callKey?: string;
        connectorId?: string;
        category?: string;
        estimatedTokens?: number;
    }): {
        allowed: boolean;
        state: SelfHealingTerminalState;
        reason: string;
        delayMs: number;
        attemptIndex: number;
        budgetRemainingTokens: number;
    };
    recordDetected(_info?: {
        toolName?: string;
        callKey?: string;
        connectorId?: string;
        category?: string;
        round?: number;
        compactError?: string;
    }): void;
    recordHealAttempt({ callKey, connectorId, category, tokensUsed, verifiedOk, }?: {
        toolName?: string;
        callKey?: string;
        connectorId?: string;
        category?: string;
        round?: number;
        repairChanges?: string[];
        tokensUsed?: number;
        schemaRefreshed?: boolean;
        verifiedOk?: boolean;
    }): void;
    recordExhausted({ callKey, connectorId, category, }?: {
        toolName?: string;
        callKey?: string;
        connectorId?: string;
        category?: string;
        round?: number;
        reason?: string;
    }): void;
    getStats(): {
        detectedCount: number;
        healedCount: number;
        argRepairsCount: number;
        schemaDriftRepairsCount: number;
        transientRetriesCount: number;
        exhaustedCount: number;
        securityBlockedCount: number;
        replanningAvoidedCount: number;
        circuitBrokenCount: number;
        repairTokensUsed: number;
        budgetRemainingTokens: number;
    };
    exportState(): SelfHealingPersistedState;
};
//# sourceMappingURL=self-healing.d.ts.map