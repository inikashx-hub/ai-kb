/**
 * Test-Time Agentic Plan Caching (APC, arXiv:2506.14852)
 *
 * Extracts parameterized plan templates from completed successful runs,
 * matches incoming tasks via lightweight keyword/signature lookup, and uses
 * a fast, small model (gemini-3.5-flash-lite with LOW thinking) only to bind
 * new slot variables instead of re-running full Plan-Act reasoning from scratch.
 *
 * Zero Node-only dependencies: runs cleanly across Express server,
 * Cloudflare Durable Object workers, and unit tests.
 */
export declare const APC_SLOT_BINDER_MODEL = "gemini-3.5-flash-lite";
export declare const APC_SLOT_BINDER_FALLBACK_MODELS: string[];
export declare const APC_SLOT_BINDER_THINKING_LEVEL = "LOW";
export declare const APC_DEFAULT_MAX_TEMPLATES = 64;
export declare const APC_DEFAULT_TTL_MS: number;
export declare const APC_DEFAULT_MIN_MATCH_SCORE = 0.42;
export type PlanSlotValueType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
export interface PlanSlotSpec {
    name: string;
    type: PlanSlotValueType;
    description: string;
    required: boolean;
    exampleValue: any;
    defaultValue: any;
    hasDefault: boolean;
    sourceHint: string;
    argPaths: Array<{
        stepIndex: number;
        path: string;
    }>;
}
export interface PlanStepTemplate {
    stepIndex: number;
    toolName: string;
    argTemplate: Record<string, any>;
    connectorHint: string;
    requiredSlots: string[];
    dependsOnSteps: number[];
    isMutating: boolean;
}
export interface PlanTemplate {
    id: string;
    version: number;
    workspaceId: string;
    routineId: string;
    threadRole: string;
    domainPackId: string;
    topicScope: string;
    allowedConnectors: string[];
    taskSummary: string;
    keywords: string[];
    structuralSignature: string;
    toolSignature: string;
    steps: PlanStepTemplate[];
    slots: PlanSlotSpec[];
    modelUsed: string;
    avgBaselineLatencyMs: number;
    createdAtMs: number;
    updatedAtMs: number;
    lastUsedAtMs: number;
    hitCount: number;
    successCount: number;
    failureCount: number;
    consecutiveFailures: number;
    status: 'active' | 'invalidated';
    invalidationReason: string;
}
export declare function tokenizePlanTaskText(text?: string): string[];
export declare function inferToolConnectorScope(toolName?: string): string;
export declare function extractPlanTemplateFromRun({ taskQuery, workspaceId, routineId, threadRole, domainPackId, topicScope, allowedConnectors, contents, executedCalls, memoryTainted, taintedReasons, finalSuccess, modelUsed, latencyMs, minSteps, nowMs, }?: {
    taskQuery?: string;
    workspaceId?: string;
    routineId?: string;
    threadRole?: string;
    domainPackId?: string;
    topicScope?: string;
    allowedConnectors?: string[];
    contents?: any[];
    executedCalls?: any[];
    memoryTainted?: boolean;
    taintedReasons?: string[];
    finalSuccess?: boolean;
    modelUsed?: string;
    latencyMs?: number;
    minSteps?: number;
    nowMs?: number;
}): PlanTemplate | null;
export declare function matchCachedPlanTemplate({ templates, workspaceId, taskQuery, routineId, threadRole, domainPackId, topicScope, allowedConnectors, availableToolNames, minScore, ttlMs, nowMs, }?: {
    templates?: PlanTemplate[];
    workspaceId?: string;
    taskQuery?: string;
    routineId?: string;
    threadRole?: string;
    domainPackId?: string;
    topicScope?: string;
    allowedConnectors?: string[];
    availableToolNames?: string[] | Set<string> | null;
    minScore?: number;
    ttlMs?: number;
    nowMs?: number;
}): {
    matched: boolean;
    template: PlanTemplate | null;
    score: number;
    matchReasons: string[];
};
export declare function extractSlotsDeterministically(template: PlanTemplate, taskQuery?: string): {
    ok: boolean;
    bindings: Record<string, any>;
    reason: string;
};
export declare function buildPlanSlotBindingPayload({ template, taskQuery, topicScope, contextHint, }: {
    template: PlanTemplate;
    taskQuery: string;
    topicScope?: string;
    contextHint?: string;
}): {
    prompt: string;
    responseSchema: Record<string, any>;
};
export declare function parsePlanSlotBindingResult(rawParsed: any, template: PlanTemplate): {
    ok: boolean;
    bindings: Record<string, any>;
    reason: string;
};
export declare function resolvePlanStepArgs(step: PlanStepTemplate, bindings?: Record<string, any>, priorStepResults?: Map<number, any> | Record<number, any>): {
    ok: boolean;
    args: Record<string, any>;
    unresolvedRef?: string;
};
export declare function instantiatePlanSteps(template: PlanTemplate, bindings?: Record<string, any>, { callIdPrefix }?: {
    callIdPrefix?: string;
}): {
    ok: boolean;
    calls: Array<{
        id: string;
        name: string;
        args: Record<string, any>;
        stepIndex: number;
        hasStepRefs: boolean;
    }>;
    reason?: string;
};
export declare function bindPlanTemplateSlotsWithCascade({ template, taskQuery, topicScope, contextHint, keys, cooldownTracker, model, fallbackModels, thinkingLevel, workerOffset, callGeminiJson, fetcher, allowDeterministicFallback, signal, }: {
    template: PlanTemplate;
    taskQuery: string;
    topicScope?: string;
    contextHint?: string;
    keys?: string[];
    cooldownTracker?: any;
    model?: string;
    fallbackModels?: string[];
    thinkingLevel?: string;
    workerOffset?: number;
    callGeminiJson?: ((opts: {
        step: any;
        model: string;
        thinkingLevel: string;
        prompt: string;
        responseSchema: Record<string, any>;
        signal?: any;
    }) => Promise<any>) | null;
    fetcher?: any;
    allowDeterministicFallback?: boolean;
    signal?: any;
}): Promise<{
    ok: boolean;
    bindings: Record<string, any>;
    model: string;
    source: 'zero_llm_no_slots' | 'small_model_cascade' | 'deterministic_fallback' | 'failed';
    reason: string;
}>;
export declare function createAgenticPlanCache({ maxTemplates, ttlMs, minMatchScore, maxConsecutiveFailures, persistFn, nowFn, }?: {
    maxTemplates?: number;
    ttlMs?: number;
    minMatchScore?: number;
    maxConsecutiveFailures?: number;
    persistFn?: ((state: any) => void) | null;
    nowFn?: () => number;
}): {
    recordFromRun: (opts: Parameters<typeof extractPlanTemplateFromRun>[0]) => {
        created: boolean;
        updated: boolean;
        template: any;
    };
    lookup: (opts: Omit<NonNullable<Parameters<typeof matchCachedPlanTemplate>[0]>, 'templates'>) => {
        matched: boolean;
        score: number;
        matchReasons: string[];
        template: any;
    };
    recordSlotBindResult: ({ templateId, ok }: {
        templateId: string;
        ok: boolean;
    }) => void;
    recordExecutionOutcome: ({ templateId, ok, roundsSaved, latencySavedMs, tokensSaved, reason, }: {
        templateId: string;
        ok: boolean;
        roundsSaved?: number;
        latencySavedMs?: number;
        tokensSaved?: number;
        reason?: string;
    }) => void;
    invalidateTemplate: (templateId: string, reason?: string) => boolean;
    invalidateByTool: (toolName: string, reason?: string) => number;
    clear: () => void;
    listTemplates: ({ workspaceId, includeInvalidated }?: {
        workspaceId?: string;
        includeInvalidated?: boolean;
    }) => any[];
    getStats: () => {
        lookups: number;
        hits: number;
        misses: number;
        slotBindSuccesses: number;
        slotBindFailures: number;
        planExecSuccesses: number;
        planExecFallbacks: number;
        extractedTemplates: number;
        savedPlanningRounds: number;
        estimatedLatencySavedMs: number;
        estimatedTokensSaved: number;
        evictions: number;
        invalidations: number;
        templateCount: number;
        activeTemplateCount: number;
        hitRatePct: number;
        execSuccessRatePct: number;
    };
    getTelemetry: () => {
        lookups: number;
        hits: number;
        misses: number;
        slotBindSuccesses: number;
        slotBindFailures: number;
        planExecSuccesses: number;
        planExecFallbacks: number;
        extractedTemplates: number;
        savedPlanningRounds: number;
        estimatedLatencySavedMs: number;
        estimatedTokensSaved: number;
        evictions: number;
        invalidations: number;
        templateCount: number;
        activeTemplateCount: number;
        hitRatePct: number;
        execSuccessRatePct: number;
    };
    exportState: () => {
        version: number;
        stats: {
            lookups: number;
            hits: number;
            misses: number;
            slotBindSuccesses: number;
            slotBindFailures: number;
            planExecSuccesses: number;
            planExecFallbacks: number;
            extractedTemplates: number;
            savedPlanningRounds: number;
            estimatedLatencySavedMs: number;
            estimatedTokensSaved: number;
            evictions: number;
            invalidations: number;
        };
        templates: any[];
    };
    loadState: (state: any) => void;
};
//# sourceMappingURL=agentic-plan-cache.d.ts.map