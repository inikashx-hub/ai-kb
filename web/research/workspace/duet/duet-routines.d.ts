/**
 * Autonomous routine scheduling, cron/natural-language parsing, connector scoping,
 * HITL editable tool field helpers, and rolling quota enforcement.
 */
export declare const ROUTINE_TEMPLATES: {
    id: string;
    title: string;
    description: string;
    scheduleKind: string;
    scheduleValue: string;
    targetRole: string;
    notifyMode: string;
    topicScope: string;
    allowedConnectors: string[];
    goalPrompt: string;
}[];
export declare const MAX_ROUTINE_INTERVAL_MINUTES = 43200;
export declare const MAX_CODE_LOOP_DAYS = 30;
export declare const CODE_PACK_ROUTINE_TEMPLATES: ({
    id: string;
    title: string;
    description: string;
    scheduleKind: string;
    scheduleValue: string;
    targetRole: string;
    notifyMode: string;
    topicScope: string;
    allowedConnectors: string[];
    eventSource: {
        provider: string;
        eventTypes: string[];
        draftPr: boolean;
        autoCreateWorktree: boolean;
        requireVerification: boolean;
        maxLoopDays: number;
        maxIterations: number;
        minRecurrences?: undefined;
        cooldownMinutes?: undefined;
    };
    goalPrompt: string;
} | {
    id: string;
    title: string;
    description: string;
    scheduleKind: string;
    scheduleValue: string;
    targetRole: string;
    notifyMode: string;
    topicScope: string;
    allowedConnectors: string[];
    eventSource: {
        provider: string;
        eventTypes: string[];
        minRecurrences: number;
        cooldownMinutes: number;
        draftPr: boolean;
        autoCreateWorktree: boolean;
        requireVerification: boolean;
        maxLoopDays: number;
        maxIterations: number;
    };
    goalPrompt: string;
})[];
export declare function parseClockTimeString(raw?: string): {
    hour: number;
    minute: number;
    formatted: string;
} | null;
export declare function parseWeeklyScheduleValue(val?: string): {
    days: Set<number>;
    dayTokens: string[];
    hour: number;
    minute: number;
    formatted: string;
};
export declare function parseMonthlyScheduleValue(val?: string): {
    dayOfMonth: number;
    hour: number;
    minute: number;
    formatted: string;
};
export declare function parseCronExpression(expr?: string): {
    minute: {
        any: boolean;
        set: Set<number>;
    };
    hour: {
        any: boolean;
        set: Set<number>;
    };
    dom: {
        any: boolean;
        set: Set<number>;
    };
    month: {
        any: boolean;
        set: Set<number>;
    };
    dow: {
        any: boolean;
        set: Set<number>;
    };
    normalized: string;
} | null;
export declare function parseNaturalLanguageSchedule(inputText?: string): {
    ok: boolean;
    error: string;
    scheduleKind?: undefined;
    scheduleValue?: undefined;
    summary?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    scheduleKind: string;
    scheduleValue: string;
    summary: string;
};
export declare function normalizeRoutineEventSource(raw?: any): any;
export declare function getPackRoutineRoles(pack?: any): Array<{
    id: string;
    label: string;
}>;
export declare function getPackRoutineTemplates(pack?: any): any[];
export declare function computeNextRoutineRunMs(routine: any, nowMs?: number): number;
export declare const SPECIALIST_THREAD_ROLES: string[];
export declare function resolveRoutineTargetRole(rawRole?: string, { defaultRole, allowSide }?: {
    defaultRole?: string;
    allowSide?: boolean;
}): string;
export declare function normalizeRoutineRunRecord(raw?: any, nowMs?: number): {
    runId: string;
    routineId: string;
    threadId: string;
    targetRole: string;
    jobId: string;
    triggerSource: string;
    status: string;
    startedAt: string;
    startedAtMs: number;
    finishedAt: string;
    finishedAtMs: number;
    durationMs: number;
    modelUsed: string;
    summary: string;
    outputText: string;
    toolCalls: any[];
    findingsHash: string;
    deliveryStatus: string;
    error: string;
};
export declare function normalizeRoutineRecord(input: any, nowMs?: number, opts?: any): any;
export declare function shouldDeliverRoutineResult(notifyMode: string, text: string, toolCalls?: any[], opts?: any): boolean;
export declare function validateEditedToolArgs(schema: any, rawArgsOrJson: any): {
    ok: true;
    args: Record<string, any>;
} | {
    ok: false;
    error: string;
};
export declare function buildEditableToolFields(schema: any, currentArgs?: Record<string, any>): {
    name: string;
    type: string;
    description: string;
    required: boolean;
    enumValues: any;
    value: any;
}[];
export declare function summarizeTaskCounts(jobs?: any[], reminders?: any[], routines?: any[]): {
    needsApproval: number;
    running: number;
    scheduled: number;
    completed: number;
};
export declare const DEFAULT_CONNECTOR_SCOPES: {
    id: string;
    label: string;
    description: string;
}[];
export declare function normalizeAllowedConnectors(raw: unknown): string[];
type McpBundleLike = {
    toolLookup?: {
        get?: (name: string) => {
            connector?: {
                id?: string;
            };
            connectorRow?: {
                id?: string;
            };
        } | undefined;
    };
} | null;
export declare function isToolAllowedByConnectors(toolName?: string, allowedConnectors?: unknown, mcpBundle?: McpBundleLike, options?: {
    allowEmptyAsUnrestricted?: boolean;
}): boolean;
export declare function filterToolDeclarationsByScope({ allowedConnectors, isCodePack, allowEmptyAsUnrestricted, kbDeclarations, workspaceDeclarations, webDeclarations, sandboxDeclarations, codingDeclarations, mcpBundle, }?: {
    allowedConnectors?: any;
    isCodePack?: boolean;
    allowEmptyAsUnrestricted?: boolean;
    kbDeclarations?: any[];
    workspaceDeclarations?: any[];
    webDeclarations?: any[];
    sandboxDeclarations?: any[];
    codingDeclarations?: any[];
    mcpBundle?: any;
}): {
    scope: string[];
    unrestricted: boolean;
    kbDeclarations: any[];
    workspaceDeclarations: any[];
    webDeclarations: any[];
    sandboxDeclarations: any[];
    codingDeclarations: any[];
    mcpBundle: any;
    allDeclarations: any[];
};
export declare const DEFAULT_QUOTA_POLICY: {
    window5hMs: number;
    window24hMs: number;
    max5hTotal: number;
    max24hTotal: number;
    max5hAutonomous: number;
    max24hAutonomous: number;
    softWarnRatio: number;
    throttleRatio: number;
};
export interface QuotaLogEvent {
    ts: number;
    kind: 'autonomous' | 'interactive';
    model: string;
    routineId: string;
    role: string;
    creditKey?: string;
}
export declare function normalizeQuotaLog(rawEvents?: any[], nowMs?: number, window24hMs?: number): QuotaLogEvent[];
export declare function recordQuotaEventToLog(rawEvents?: any[], evt?: any, nowMs?: number): QuotaLogEvent[];
export declare function summarizeQuotaUsage(rawEvents?: any[], policyInput?: any, nowMs?: number): {
    used5hTotal: number;
    used5hAutonomous: number;
    used5hInteractive: number;
    used24hTotal: number;
    used24hAutonomous: number;
    used24hInteractive: number;
    max5hTotal: any;
    max24hTotal: any;
    max5hAutonomous: any;
    max24hAutonomous: any;
    pct5hTotal: number;
    pct5hAutonomous: number;
    pct24hTotal: number;
    pct24hAutonomous: number;
    peakRatio: number;
    allowAutonomous: boolean;
    tier: string;
    nextReset5hMs: any;
    updatedAt: string;
};
export declare function resolveQuotaAdaptiveThinking(requestedLevel?: string, quotaSummary?: any, { isAutonomous }?: {
    isAutonomous?: boolean;
}): {
    effectiveRequestedLevel: string;
    throttled: boolean;
    reason: string;
};
export declare const DEFAULT_PREWARM_POLICY: {
    idleGapMs: number;
    prewarmIntervalMs: number;
    briefCacheTtlMs: number;
    evidenceTtlMs: number;
    upcomingWindowMs: number;
    maxAcquisitionsNominal: number;
    nominalMaxAcquire: number;
    maxAcquisitionsConserving: number;
    maxAcquisitionsThrottled: number;
    maxCacheEntries: number;
};
export interface PrewarmCandidate {
    candidateKey: string;
    kind: 'morning_brief' | 'calendar_block' | 'routine' | 'followup' | 'reminder' | 'weak_topic' | 'alert';
    action: 'morning_brief' | 'topic_evidence';
    title: string;
    topicKey: string;
    queryText: string;
    dueAtMs: number;
    urgency: 'urgent' | 'high' | 'normal' | 'low';
    recurrenceCount: number;
    cost: number;
    requiresRemoteFetch: boolean;
    source: string;
}
export interface PrewarmEvidenceEntry {
    candidateKey: string;
    kind: string;
    title: string;
    topicKey: string;
    queryText: string;
    summary: string;
    snippets: string[];
    sources: string[];
    verified: boolean;
    verifiedAtMs: number;
    warmedAtMs: number;
    valueScore: number;
    netValue: number;
    digest: string;
    hitCount?: number;
    lastHitAtMs?: number;
}
export declare function tokenizePrewarmText(text?: string): string[];
export declare function computeIdlePrewarmBudget({ quotaSummary, quotaPressure, quotaToday, lastUserActivityMs, focusState, nowMs, force, policy, }?: {
    quotaSummary?: any;
    quotaPressure?: any;
    quotaToday?: any;
    lastUserActivityMs?: number;
    focusState?: string;
    nowMs?: number;
    force?: boolean;
    policy?: Partial<typeof DEFAULT_PREWARM_POLICY> | null;
}): {
    allowed: boolean;
    reason: string;
    maxAcquisitions: number;
    maxAcquireCount: number;
    allowRemoteFetch: boolean;
    allowKbVerify: boolean;
    idleMs: number;
    idleGapMs: number;
    focusState: string;
    tier: "conserving" | "exhausted" | "nominal" | "throttled";
};
export declare function extractPrewarmCandidates({ scheduleDigest, routines, followups, reminders, telemetry, weakRadar, intentions, recentIngestedEvents, hasVaultTokens, nowMs, policy, }?: {
    scheduleDigest?: any;
    routines?: any[];
    followups?: any[];
    reminders?: any[];
    telemetry?: any;
    weakRadar?: any;
    intentions?: any[];
    recentIngestedEvents?: any[];
    hasVaultTokens?: boolean;
    nowMs?: number;
    policy?: Partial<typeof DEFAULT_PREWARM_POLICY> | null;
}): PrewarmCandidate[];
export declare function scorePrewarmCandidate(candidate: PrewarmCandidate, { nowMs, existingEvidenceByKey, briefCache, policy, }?: {
    nowMs?: number;
    existingEvidenceByKey?: Record<string, Partial<PrewarmEvidenceEntry>>;
    briefCache?: {
        warmedAtMs?: number;
        verified?: boolean;
    } | null;
    policy?: Partial<typeof DEFAULT_PREWARM_POLICY> | null;
}): {
    candidateKey: string;
    kind: 'morning_brief' | 'calendar_block' | 'routine' | 'followup' | 'reminder' | 'weak_topic' | 'alert';
    action: 'morning_brief' | 'topic_evidence';
    title: string;
    topicKey: string;
    queryText: string;
    dueAtMs: number;
    urgency: 'urgent' | 'high' | 'normal' | 'low';
    recurrenceCount: number;
    cost: number;
    requiresRemoteFetch: boolean;
    source: string;
    alreadyFresh: boolean;
    ageMs: number | null;
    stalenessBonus: number;
    valueScore: number;
    netValue: number;
};
export declare function planIdlePrewarmBatch({ candidates, budget, existingEvidenceByKey, briefCache, nowMs, policy, }?: {
    candidates?: PrewarmCandidate[];
    budget?: any;
    existingEvidenceByKey?: Record<string, Partial<PrewarmEvidenceEntry>>;
    briefCache?: {
        warmedAtMs?: number;
        verified?: boolean;
    } | null;
    nowMs?: number;
    policy?: Partial<typeof DEFAULT_PREWARM_POLICY> | null;
}): {
    selected: {
        candidateKey: string;
        kind: 'morning_brief' | 'calendar_block' | 'routine' | 'followup' | 'reminder' | 'weak_topic' | 'alert';
        action: 'morning_brief' | 'topic_evidence';
        title: string;
        topicKey: string;
        queryText: string;
        dueAtMs: number;
        urgency: 'urgent' | 'high' | 'normal' | 'low';
        recurrenceCount: number;
        cost: number;
        requiresRemoteFetch: boolean;
        source: string;
        alreadyFresh: boolean;
        ageMs: number | null;
        stalenessBonus: number;
        valueScore: number;
        netValue: number;
    }[];
    skippedFresh: {
        candidateKey: string;
        kind: 'morning_brief' | 'calendar_block' | 'routine' | 'followup' | 'reminder' | 'weak_topic' | 'alert';
        action: 'morning_brief' | 'topic_evidence';
        title: string;
        topicKey: string;
        queryText: string;
        dueAtMs: number;
        urgency: 'urgent' | 'high' | 'normal' | 'low';
        recurrenceCount: number;
        cost: number;
        requiresRemoteFetch: boolean;
        source: string;
        alreadyFresh: boolean;
        ageMs: number | null;
        stalenessBonus: number;
        valueScore: number;
        netValue: number;
    }[];
    skippedOverBudget: {
        candidateKey: string;
        kind: 'morning_brief' | 'calendar_block' | 'routine' | 'followup' | 'reminder' | 'weak_topic' | 'alert';
        action: 'morning_brief' | 'topic_evidence';
        title: string;
        topicKey: string;
        queryText: string;
        dueAtMs: number;
        urgency: 'urgent' | 'high' | 'normal' | 'low';
        recurrenceCount: number;
        cost: number;
        requiresRemoteFetch: boolean;
        source: string;
        alreadyFresh: boolean;
        ageMs: number | null;
        stalenessBonus: number;
        valueScore: number;
        netValue: number;
    }[];
    reason: string;
};
export declare function normalizePrewarmCacheEntries(rawEntries?: any[], nowMs?: number, maxEntries?: number, evidenceTtlMs?: number): PrewarmEvidenceEntry[];
export declare function mergePrewarmCacheEntries(existing?: any[], updates?: any[], nowMs?: number, maxEntries?: number, evidenceTtlMs?: number): PrewarmEvidenceEntry[];
export declare function selectPrewarmedEvidenceForQuery({ queryText, topicScope, cacheEntries, entries, briefCache, nowMs, maxItems, evidenceTtlMs, briefCacheTtlMs, }?: {
    queryText?: string;
    topicScope?: string;
    cacheEntries?: any[];
    entries?: any[];
    briefCache?: any;
    nowMs?: number;
    maxItems?: number;
    evidenceTtlMs?: number;
    briefCacheTtlMs?: number;
}): {
    matched: PrewarmEvidenceEntry[];
    matchedKeys: string[];
    briefMatch: boolean;
    briefAgeMs: number | null;
    summaryText: string;
};
export interface CodeRoutineWebhookEvent {
    provider: 'github' | 'ci' | 'regression' | 'webhook';
    eventType: string;
    action: string;
    conclusion: string;
    isFailure: boolean;
    repo: string;
    branch: string;
    baseBranch: string;
    commitSha: string;
    prNumber: number | null;
    workflowName: string;
    errorSignature: string;
    failureSummary: string;
    failureLog: string;
    htmlUrl: string;
    recurrenceCount: number;
    occurredAt: string;
}
export declare function isCodePackRoutine(routine: any): boolean;
export declare function parseCodeRoutineWebhookEvent({ headers, body, rawEventType, nowMs, }?: {
    headers?: Record<string, any>;
    body?: any;
    rawEventType?: string;
    nowMs?: number;
}): CodeRoutineWebhookEvent;
export declare function matchesCodeRoutineTrigger(routine: any, event: Partial<CodeRoutineWebhookEvent>): boolean;
export declare function shouldTriggerRegressionRecurrence(history: Array<{
    signature: string;
    tsMs: number;
    triggered?: boolean;
}>, signature: string, { minRecurrences, windowMs, cooldownMs, nowMs, }?: {
    minRecurrences?: number;
    windowMs?: number;
    cooldownMs?: number;
    nowMs?: number;
}): {
    shouldTrigger: boolean;
    count: number;
    reason: string;
    lastTriggeredMs: number;
};
export declare function buildCodeRoutineWorktreePrompt(routine: any, event?: Partial<CodeRoutineWebhookEvent> | null, { sessionId, branch, baseRef, worktreeEpoch, draftPr, }?: {
    sessionId?: string;
    branch?: string;
    baseRef?: string;
    worktreeEpoch?: number;
    draftPr?: boolean;
}): string;
export {};
//# sourceMappingURL=duet-routines.d.ts.map