export type EscalationProvider = 'gemini' | 'anthropic' | 'openai';
export interface EscalationTarget {
    provider: EscalationProvider;
    model: string;
    baseUrl?: string;
    tier?: 'standard' | 'frontier';
}
export declare function detectProviderForModel(model?: string): EscalationProvider;
export declare function getAvailableEscalationTargets(env?: Record<string, any>): EscalationTarget[];
export declare function accumulateUsageMetadata(acc: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
}, usage?: any): {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
};
export declare function createAcRouterFeedbackLog(maxEntries?: number): {
    record(entry: any): any;
    list(): any[];
    getStats(): {
        total: number;
        passed: number;
        passRate: number;
    };
};
export declare function evaluatePartialTrajectoryEscalation(input?: {
    round?: number;
    minExplorationTurns?: number;
    currentModel?: string;
    alreadyEscalated?: boolean;
    traceSteps?: any[];
    taskQuery?: string;
    domainPackId?: string;
    availableTargets?: EscalationTarget[];
    excludedTargetKeys?: Set<string>;
}): {
    phase: string;
    shouldEscalate: boolean;
    target: null;
    reasons: never[];
    taskSignature: string;
    taskBucket: string;
    rankedTargets?: undefined;
    signals?: undefined;
} | {
    phase: string;
    shouldEscalate: boolean;
    target: EscalationTarget;
    rankedTargets: EscalationTarget[];
    reasons: string[];
    signals: {
        recentErrors: number;
        round: number;
    };
    taskSignature: string;
    taskBucket: string;
} | {
    rankedTargets?: undefined;
    phase: string;
    shouldEscalate: boolean;
    target: null;
    reasons: never[];
    signals: {
        recentErrors: number;
        round: number;
    };
    taskSignature: string;
    taskBucket: string;
};
//# sourceMappingURL=provider-escalation.d.ts.map