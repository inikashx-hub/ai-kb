/**
 * Pure runtime-agnostic provider detection, usage accumulation, and
 * partial-trajectory escalation routing (SWE-Router / ACRouter pattern).
 */
export type ModelProviderId = 'google' | 'anthropic' | 'openai' | 'external';
export interface EscalationTarget {
    provider: 'anthropic' | 'openai';
    model: string;
    tier: 'frontier' | 'balanced';
    baseUrl?: string;
}
export interface UsageTotals {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
}
export declare function detectProviderForModel(model?: string): ModelProviderId;
export declare function accumulateUsageMetadata(totals: UsageTotals, usageMetadata: Record<string, any> | null | undefined): UsageTotals;
export declare function getAvailableEscalationTargets(env?: Record<string, any>, _currentModel?: string): EscalationTarget[];
export interface FeedbackEntry {
    signature: string;
    bucket: string;
    provider: string;
    model: string;
    pass: boolean;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    rounds: number;
    escalated: boolean;
    reasons: string[];
    ts: string;
}
export declare function createAcRouterFeedbackLog(initialEntries?: FeedbackEntry[]): {
    record(entry: Omit<FeedbackEntry, 'ts'> & {
        ts?: string;
    }): FeedbackEntry;
    getEntries(): FeedbackEntry[];
    summarize(): {
        total: number;
        passed: number;
        passRate: number;
    };
    exportState(): FeedbackEntry[];
};
export declare function evaluatePartialTrajectoryEscalation({ round, minExplorationTurns, alreadyEscalated, traceSteps, taskQuery, domainPackId, availableTargets, excludedTargetKeys, }?: {
    round?: number;
    minExplorationTurns?: number;
    alreadyEscalated?: boolean;
    traceSteps?: any[];
    taskQuery?: string;
    domainPackId?: string;
    availableTargets?: EscalationTarget[];
    excludedTargetKeys?: Set<string> | string[];
}): {
    phase: string;
    shouldEscalate: boolean;
    target: any;
    reasons: any[];
    signals: {
        failureCount?: undefined;
        round?: undefined;
    };
    taskSignature: string;
    taskBucket: string;
    rankedTargets: any[];
} | {
    phase: string;
    shouldEscalate: boolean;
    target: EscalationTarget;
    reasons: string[];
    signals: {
        failureCount: number;
        round: number;
    };
    taskSignature: string;
    taskBucket: string;
    rankedTargets: EscalationTarget[];
};
//# sourceMappingURL=provider-escalation.d.ts.map