/**
 * Idle-Window Pre-Computation (Sleep-time Compute, arXiv:2504.13171)
 *
 * Uses idle gaps between user messages and incoming webhook/event bursts to:
 * 1. Consolidate multi-source workspace state (threads, schedule, webhook bursts, KG, tasks)
 * 2. Derive high-signal cross-source inferences ahead of test time
 * 3. Pre-draft answers to likely user follow-ups via fast cascaded Flash models
 * 4. Serve fresh, untainted, state-verified pre-computations in O(1) on live queries
 *    to reduce TTFT and amortize reasoning tokens across turns.
 */
export declare const SLEEP_COMPUTE_MODEL = "gemini-3.5-flash-lite";
export declare const SLEEP_COMPUTE_FALLBACK_MODELS: string[];
export declare const SLEEP_COMPUTE_THINKING_LEVEL = "LOW";
export declare const DEFAULT_SLEEP_COMPUTE_POLICY: {
    idleGapMs: number;
    minIntervalBetweenRunsMs: number;
    debounceAfterChatMs: number;
    debounceAfterBurstMs: number;
    draftTtlMs: number;
    inferenceTtlMs: number;
    consolidatedTtlMs: number;
    maxInferences: number;
    maxDrafts: number;
    minLiveMatchScore: number;
    directServeMinScore: number;
    directServeMinConfidence: number;
};
export interface SleepTimeInference {
    id: string;
    workspaceId: string;
    kind: 'inference' | 'state_synthesis' | 'webhook_digest';
    threadId: string;
    topicScope: string;
    title: string;
    insight: string;
    keywords: string[];
    supportingSignals: string[];
    confidence: number;
    tainted: boolean;
    sourceEventIds: string[];
    stateHash: string;
    sourceModel: string;
    createdAtMs: number;
    expiresAtMs: number;
}
export interface PrecomputedFollowupDraft {
    id: string;
    workspaceId: string;
    threadId: string;
    topicScope: string;
    predictedQuestion: string;
    keywords: string[];
    draftAnswer: string;
    keyFacts: string[];
    confidence: number;
    requiresLiveTools: boolean;
    canDirectServe: boolean;
    tainted: boolean;
    stateHash: string;
    sourceModel: string;
    hitCount: number;
    lastHitAtMs: number;
    createdAtMs: number;
    expiresAtMs: number;
}
export interface ConsolidatedStateSnapshot {
    workspaceId: string;
    summary: string;
    openActionItems: string[];
    recentBurstDigest: string;
    stateHash: string;
    sourceModel: string;
    tainted: boolean;
    consolidatedAtMs: number;
    expiresAtMs: number;
}
export interface SleepTimeComputeStats {
    runs: number;
    idleRuns: number;
    webhookBurstRuns: number;
    manualRuns: number;
    skippedRuns: number;
    unchangedSkips: number;
    inferencesGenerated: number;
    draftsGenerated: number;
    liveLookups: number;
    liveHits: number;
    liveDraftHits: number;
    liveMisses: number;
    tokensAmortizedEstimate: number;
    lastRunAtMs: number;
    lastReason: string;
    lastTriggerKind: string;
    lastModelUsed: string;
}
export interface SleepTimeComputeState {
    version: number;
    workspaceId: string;
    consolidatedState: ConsolidatedStateSnapshot | null;
    inferences: SleepTimeInference[];
    followupDrafts: PrecomputedFollowupDraft[];
    stats: SleepTimeComputeStats;
}
export declare function sanitizeSleepText(raw?: string, maxLen?: number): string;
export declare function containsPromptInjectionRisk(text?: string): boolean;
export declare function tokenizeSleepText(raw?: string, maxTokens?: number): string[];
export declare function evaluateSleepComputeWindow({ lastUserActivityMs, lastSleepComputeMs, pendingWebhookEventsCount, quotaSummary, quotaToday, focusState, activeRunsCount, triggerKind, force, policy, nowMs, }?: {
    lastUserActivityMs?: number;
    lastSleepComputeMs?: number;
    pendingWebhookEventsCount?: number;
    quotaSummary?: any;
    quotaToday?: any;
    focusState?: string;
    activeRunsCount?: number;
    triggerKind?: 'idle_gap' | 'webhook_burst' | 'manual' | 'scheduler';
    force?: boolean;
    policy?: Partial<typeof DEFAULT_SLEEP_COMPUTE_POLICY> | null;
    nowMs?: number;
}): {
    allowed: boolean;
    reason: string;
    triggerKind: string;
    tier: "conserving" | "exhausted" | "nominal" | "throttled";
    idleMs: number;
    maxInferences: number;
    maxDrafts: number;
    allowLlm: boolean;
    thinkingLevel: string;
};
export declare function collectSleepComputeContext({ workspaceId, threadId, topicScope, recentMessages, ingestedEvents, scheduleDigest, kgContext, weakRadar, routines, pendingFollowups, reminders, projectMemory, nowMs, }?: {
    workspaceId?: string;
    threadId?: string;
    topicScope?: string;
    recentMessages?: any[];
    ingestedEvents?: any[];
    scheduleDigest?: any;
    kgContext?: string;
    weakRadar?: any;
    routines?: any[];
    pendingFollowups?: any[];
    reminders?: any[];
    projectMemory?: string;
    nowMs?: number;
}): {
    workspaceId: string;
    threadId: string;
    topicScope: string;
    turns: {
        role: string;
        text: string;
    }[];
    events: {
        id: string;
        sourceKind: string;
        subject: string;
        urgency: string;
        title: string;
        summary: string;
        tainted: boolean;
        ingestedAtMs: number;
    }[];
    upcomingEvents: any;
    dueTasks: any;
    alerts: any;
    activeRoutines: {
        id: string;
        title: string;
        topicScope: string;
        lastStatus: string;
    }[];
    followupsList: string[];
    remindersList: string[];
    weakTopics: any;
    recentMistakes: any;
    kgContext: string;
    projectMemory: string;
    hasTaintedInputs: boolean;
    stateHash: string;
    capturedAtMs: number;
};
export declare function buildSleepComputePromptPayload(context: ReturnType<typeof collectSleepComputeContext>, opts?: {
    maxInferences?: number;
    maxDrafts?: number;
    thinkingLevel?: string;
}): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            consolidatedSummary: {
                type: string;
            };
            recentBurstDigest: {
                type: string;
            };
            openActionItems: {
                type: string;
                items: {
                    type: string;
                };
            };
            inferences: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        kind: {
                            type: string;
                        };
                        title: {
                            type: string;
                        };
                        insight: {
                            type: string;
                        };
                        topicScope: {
                            type: string;
                        };
                        confidence: {
                            type: string;
                        };
                        supportingSignals: {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                    };
                    required: string[];
                };
            };
            followupDrafts: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        predictedQuestion: {
                            type: string;
                        };
                        draftAnswer: {
                            type: string;
                        };
                        topicScope: {
                            type: string;
                        };
                        confidence: {
                            type: string;
                        };
                        requiresLiveTools: {
                            type: string;
                        };
                        keyFacts: {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                    };
                    required: string[];
                };
            };
        };
        required: string[];
    };
    model: string;
    thinkingLevel: string;
};
export declare function parseSleepComputeResult(raw: any): {
    consolidatedSummary: string;
    recentBurstDigest: string;
    openActionItems: any;
    inferences: any;
    followupDrafts: any;
} | null;
export declare function buildDeterministicSleepSynthesis(context: ReturnType<typeof collectSleepComputeContext>, opts?: {
    maxInferences?: number;
    maxDrafts?: number;
}): {
    consolidatedSummary: string;
    recentBurstDigest: string;
    openActionItems: string[];
    inferences: any[];
    followupDrafts: any[];
};
export declare function runSleepComputePassWithCascade({ context, keys, cooldownTracker, workerOffset, callGeminiJson, fetcher, signal, allowLlm, thinkingLevel, maxInferences, maxDrafts, nowMs, }: {
    context: ReturnType<typeof collectSleepComputeContext>;
    keys?: string[];
    cooldownTracker?: any;
    workerOffset?: number;
    callGeminiJson?: ((args: {
        model: string;
        apiKey: string;
        prompt: string;
        responseSchema: any;
        thinkingLevel: string;
        signal?: AbortSignal | null;
    }) => Promise<any>) | null;
    fetcher?: typeof fetch | null;
    signal?: AbortSignal | null;
    allowLlm?: boolean;
    thinkingLevel?: string;
    maxInferences?: number;
    maxDrafts?: number;
    nowMs?: number;
}): Promise<{
    consolidatedSummary: string;
    recentBurstDigest: string;
    openActionItems: any;
    inferences: any;
    followupDrafts: any;
    ok: boolean;
    source: string;
    model: string;
    nowMs: number;
}>;
export declare function selectSleepPrecomputationForQuery({ state, workspaceId, threadId, topicScope, queryText, minMatchScore, nowMs, }: {
    state: SleepTimeComputeState;
    workspaceId?: string;
    threadId?: string;
    topicScope?: string;
    queryText?: string;
    minMatchScore?: number;
    nowMs?: number;
}): {
    hit: boolean;
    draftHit: boolean;
    canDirectServe: boolean;
    bestFollowupDraft: {
        id: string;
        workspaceId: string;
        threadId: string;
        topicScope: string;
        predictedQuestion: string;
        keywords: string[];
        draftAnswer: string;
        keyFacts: string[];
        confidence: number;
        requiresLiveTools: boolean;
        canDirectServe: boolean;
        tainted: boolean;
        stateHash: string;
        sourceModel: string;
        hitCount: number;
        lastHitAtMs: number;
        createdAtMs: number;
        expiresAtMs: number;
        matchScore: number;
    } | null;
    matchedDrafts: {
        id: string;
        workspaceId: string;
        threadId: string;
        topicScope: string;
        predictedQuestion: string;
        keywords: string[];
        draftAnswer: string;
        keyFacts: string[];
        confidence: number;
        requiresLiveTools: boolean;
        canDirectServe: boolean;
        tainted: boolean;
        stateHash: string;
        sourceModel: string;
        hitCount: number;
        lastHitAtMs: number;
        createdAtMs: number;
        expiresAtMs: number;
        matchScore: number;
    }[];
    relevantInferences: SleepTimeInference[];
    consolidatedSummary: string;
    matchedIds: string[];
    promptContextBlock: string;
};
export interface FollowupChipCandidate {
    id: string;
    workspaceId: string;
    threadId: string;
    topicScope: string;
    predictedQuestion: string;
    draftAnswer: string;
    keyFacts: string[];
    confidence: number;
    requiresLiveTools: boolean;
    canDirectServe: boolean;
    tainted: boolean;
    sourceModel: string;
    instantReady: boolean;
    relevanceScore: number;
}
export declare function selectFollowupChipsForTurn({ drafts, workspaceId, threadId, topicScope, lastUserText, lastAssistantText, askedQuestions, consumedIds, maxChips, nowMs, }?: {
    drafts?: any[];
    workspaceId?: string;
    threadId?: string;
    topicScope?: string;
    lastUserText?: string;
    lastAssistantText?: string;
    askedQuestions?: string[];
    consumedIds?: string[];
    maxChips?: number;
    nowMs?: number;
}): FollowupChipCandidate[];
export interface AmbientInnerThoughtCue {
    id: string;
    workspaceId: string;
    threadId: string;
    topicScope: string;
    kind: 'inference' | 'state_synthesis' | 'webhook_digest';
    title: string;
    insight: string;
    motivationScore: number;
    relevanceScore: number;
    posdpDecision: 'INTERVENE_NOW' | 'QUEUE_OUTBOX_SILENT' | 'ABSTAIN' | 'DEFER_WAIT';
    posdpNetValue: number;
    confidence: number;
    tainted: boolean;
    contentHash: string;
    suggestedPrompt: string;
    matchedTerms: string[];
}
export interface AmbientInnerThoughtEvaluation {
    action: 'SURFACE_CUE' | 'SILENCE';
    cue: AmbientInnerThoughtCue | null;
    abstainReason: string;
    evaluatedCount: number;
    topMotivationScore: number;
    posdp: any;
}
export declare function selectAmbientInnerThoughtCue({ inferences, workspaceId, threadId, topicScope, composerText, lastUserText, lastAssistantText, domainPackKeywords, dismissedIds, shownTexts, focusState, calibration, recentDecisions, historySignals, minMotivationScore, nowMs, }?: {
    inferences?: any[];
    workspaceId?: string;
    threadId?: string;
    topicScope?: string;
    composerText?: string;
    lastUserText?: string;
    lastAssistantText?: string;
    domainPackKeywords?: string[];
    dismissedIds?: string[];
    shownTexts?: string[];
    focusState?: string;
    calibration?: any;
    recentDecisions?: any[];
    historySignals?: any;
    minMotivationScore?: number;
    nowMs?: number;
}): AmbientInnerThoughtEvaluation;
export declare function createSleepTimeComputeManager({ workspaceId, policy, persistFn, nowFn, }?: {
    workspaceId?: string;
    policy?: Partial<typeof DEFAULT_SLEEP_COMPUTE_POLICY> | null;
    persistFn?: ((state: SleepTimeComputeState) => void | Promise<void>) | null;
    nowFn?: () => number;
}): {
    recordWebhookBurstEvent: () => number;
    scheduleDebouncedPass: ({ delayMs, triggerKind, runner, }: {
        delayMs?: number;
        triggerKind?: 'idle_gap' | 'webhook_burst';
        runner: () => Promise<any>;
    }) => {
        scheduled: boolean;
        triggerKind: "idle_gap" | "webhook_burst";
        delayMs: number;
    };
    cancelScheduled: () => void;
    runPass: ({ contextInput, lastUserActivityMs, quotaSummary, quotaToday, focusState, activeRunsCount, triggerKind, force, keys, cooldownTracker, workerOffset, callGeminiJson, fetcher, signal, }?: {
        contextInput?: Parameters<typeof collectSleepComputeContext>[0];
        lastUserActivityMs?: number;
        quotaSummary?: any;
        quotaToday?: any;
        focusState?: string;
        activeRunsCount?: number;
        triggerKind?: 'idle_gap' | 'webhook_burst' | 'manual' | 'scheduler';
        force?: boolean;
        keys?: string[];
        cooldownTracker?: any;
        workerOffset?: number;
        callGeminiJson?: any;
        fetcher?: any;
        signal?: AbortSignal | null;
    }) => Promise<any>;
    lookupForLiveQuery: ({ threadId, topicScope, queryText, recordTelemetry, }?: {
        threadId?: string;
        topicScope?: string;
        queryText?: string;
        recordTelemetry?: boolean;
    }) => {
        hit: boolean;
        draftHit: boolean;
        canDirectServe: boolean;
        bestFollowupDraft: {
            id: string;
            workspaceId: string;
            threadId: string;
            topicScope: string;
            predictedQuestion: string;
            keywords: string[];
            draftAnswer: string;
            keyFacts: string[];
            confidence: number;
            requiresLiveTools: boolean;
            canDirectServe: boolean;
            tainted: boolean;
            stateHash: string;
            sourceModel: string;
            hitCount: number;
            lastHitAtMs: number;
            createdAtMs: number;
            expiresAtMs: number;
            matchScore: number;
        } | null;
        matchedDrafts: {
            id: string;
            workspaceId: string;
            threadId: string;
            topicScope: string;
            predictedQuestion: string;
            keywords: string[];
            draftAnswer: string;
            keyFacts: string[];
            confidence: number;
            requiresLiveTools: boolean;
            canDirectServe: boolean;
            tainted: boolean;
            stateHash: string;
            sourceModel: string;
            hitCount: number;
            lastHitAtMs: number;
            createdAtMs: number;
            expiresAtMs: number;
            matchScore: number;
        }[];
        relevantInferences: SleepTimeInference[];
        consolidatedSummary: string;
        matchedIds: string[];
        promptContextBlock: string;
    };
    invalidateOnMutation: ({ threadId, topicScope }?: {
        threadId?: string;
        topicScope?: string;
    }) => {
        clearedAll: boolean;
    };
    clear: () => void;
    loadState: (raw: any) => boolean;
    exportState: () => SleepTimeComputeState;
    getPendingBurstCount: () => number;
    getStats: () => {
        runs: number;
        idleRuns: number;
        webhookBurstRuns: number;
        manualRuns: number;
        skippedRuns: number;
        unchangedSkips: number;
        inferencesGenerated: number;
        draftsGenerated: number;
        liveLookups: number;
        liveHits: number;
        liveDraftHits: number;
        liveMisses: number;
        tokensAmortizedEstimate: number;
        lastRunAtMs: number;
        lastReason: string;
        lastTriggerKind: string;
        lastModelUsed: string;
        pendingBurstCount: number;
        activeInferences: number;
        activeDrafts: number;
    };
    getSnapshot: () => SleepTimeComputeState;
};
//# sourceMappingURL=sleep-time-compute.d.ts.map