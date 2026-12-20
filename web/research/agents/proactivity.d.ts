export declare const TIER1_TRIAGE_MODEL = "gemini-3.5-flash-lite";
export declare const TIER1_TRIAGE_THINKING_LEVEL = "LOW";
export declare const TIER1_TRIAGE_FALLBACK_MODELS: string[];
export declare const ZERO_LLM_WAKE_GATE_TIER = "zero_llm_wake_gate";
export declare const DEFAULT_PROACTIVITY_CALIBRATION: {
    posture: string;
    dndEnabled: boolean;
    trustScore: number;
    interruptionSensitivity: number;
    acceptedCount: number;
    deferredCount: number;
    dismissedCount: number;
    lastFeedbackAtMs: number;
};
export declare const DEFAULT_PROSPECTIVE_INTENTIONS: {
    id: string;
    title: string;
    triggerType: string;
    subject: string;
    topicPattern: string;
    threshold: number;
    cooldownHours: number;
    suggestedAction: string;
    actionPrompt: string;
    enabled: boolean;
}[];
export declare function getPackProspectiveIntentions(pack?: any): any[];
export declare function createDecisionHash(text?: string): string;
export declare function normalizeProactivityCalibration(raw?: any): {
    posture: string;
    dndEnabled: boolean;
    trustScore: number;
    interruptionSensitivity: number;
    acceptedCount: number;
    deferredCount: number;
    dismissedCount: number;
    consecutiveDismissals: number;
    lastFeedbackAtMs: number;
};
export declare function normalizeProspectiveIntention(raw?: any, opts?: any): {
    id: string;
    title: string;
    triggerType: string;
    subject: string;
    topicPattern: string;
    threshold: number;
    cooldownHours: number;
    suggestedAction: string;
    actionPrompt: string;
    targetRoutineId: string;
    enabled: boolean;
    createdAt: string;
};
export declare function normalizeAuditDecisionEntry(raw?: any): {
    id: string;
    candidateId: string;
    title: string;
    source: string;
    focusState: string;
    decision: string;
    netValue: number;
    expectedUtility: number;
    interruptionCost: number;
    optionValueOfWaiting: number;
    staleReason: string;
    rationale: string;
    contentHash: string;
    triageTier?: string | undefined;
    triageModel?: string | undefined;
    triageVerdict?: string | undefined;
    targetRole?: string | undefined;
    diffStatus?: string | undefined;
    gateReason?: string | undefined;
    wakeDecision?: string | undefined;
    createdAt: string;
    createdAtMs: number;
};
export declare function resolveCurrentFocusState({ activeMode, studioSubMode, calcPhase, quizActive, quizSummaryOpen, voiceActive, chatStreaming, dndEnabled, }?: any): string;
export declare function recordInterventionFeedback(cal?: any, outcome?: string, nowMs?: number): {
    posture: string;
    dndEnabled: boolean;
    trustScore: number;
    interruptionSensitivity: number;
    acceptedCount: number;
    deferredCount: number;
    dismissedCount: number;
    consecutiveDismissals: number;
    lastFeedbackAtMs: number;
};
export declare function evaluateProactiveIntervention({ candidate, focusState, calibration, recentDecisions, historySignals, nowMs, }?: any): {
    decision: string;
    netValue: number;
    expectedUtility: number;
    interruptionCost: number;
    optionValueOfWaiting: number;
    staleReason: string;
    rationale: string;
};
export declare function normalizeStudyTelemetrySnapshot(raw?: any, nowMs?: number): {
    mistakes: any;
    mocks: any;
    topTopics: any;
    calcHistory: any;
    dueCards: number;
    pendingReviews: number;
    prelimsDays: number;
    nextMilestoneDays: number;
    milestoneLabel: string;
    historySignals: {
        recentPracticedTopics: Record<string, number>;
    };
    focusStateHint: string;
    syncedAtMs: number;
};
export declare const normalizeDomainTelemetrySnapshot: typeof normalizeStudyTelemetrySnapshot;
export declare function mergeServerStudyState({ telemetry, trackerRadar, scheduleDigest, ingestedEvents, nowMs, }?: any): {
    mocks: any;
    calcHistory: any;
    dueCards: number;
    pendingReviews: number;
    prelimsDays: number;
    nextMilestoneDays: number;
    milestoneLabel: string;
    historySignals: {
        recentPracticedTopics: Record<string, number>;
    };
    focusStateHint: string;
    syncedAtMs: number;
    mistakes: any[];
    topTopics: any[];
    ingestedEvents: any;
    scheduleDigestEvents: any;
    mergedAtMs: any;
};
export declare const mergeServerDomainState: typeof mergeServerStudyState;
export declare function buildTier1EventTriagePayload(event?: any, intentions?: any[], _opts?: any): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            verdict: {
                type: string;
            };
            urgency: {
                type: string;
            };
            suggestedRole: {
                type: string;
            };
            expectedUtility: {
                type: string;
            };
            confidence: {
                type: string;
            };
            reason: {
                type: string;
            };
            entities: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        kind: {
                            type: string;
                        };
                        name: {
                            type: string;
                        };
                        relation: {
                            type: string;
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
export declare function parseTier1EventTriageResult(raw?: any): {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any;
} | null;
export declare function runTier1TriageWithCascade({ event, intentions, keys, cooldownTracker, callGeminiFn, fetchImpl, nowMs, }?: any): Promise<{
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any[];
    triageTier: string;
    triageModel: string;
} | {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any;
    triageTier: string;
    triageModel: string;
    keyIndex: number;
}>;
/**
 * Zero-LLM Wake Gating (arXiv:2605.30152):
 * Encode an incoming signal as a compact (actor, verb, object, timestamp) tuple
 * with deterministic keyword tokens and noise flags before any LLM triage.
 */
export declare function encodeEventSignalAtom(event?: any, { nowMs }?: any): {
    actor: string;
    verb: string;
    object: string;
    timestamp: number;
    sourceKind: string;
    tokens: string[];
    isNoiseLike: boolean;
};
export declare function buildZeroLlmGateVerdict(gateResult?: any, event?: any): {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any[];
    triageTier: string;
    triageModel: string;
    wakeGated: boolean;
    wakeDecision: string;
    gateReason: string;
    deliverableToOutbox: boolean;
    skipKgProjection: boolean;
    signalAtom: any;
    matchedAnchors: any;
};
/**
 * Zero-LLM Wake Gate (arXiv:2605.30152):
 * Runs a fast deterministic trigger + context-anchor graph pass on (actor, verb, object, timestamp)
 * atoms so noisy or unanchored Gmail/Calendar/webhook deltas never wake the Tier-1 LLM.
 */
export declare function evaluateZeroLlmWakeGate({ event, signalAtom, diffStatus, intentions, eventRoutines, telemetry, kgAnchors, recentDecisions, calibration, targetRoutineId, autoTriage, nowMs, }?: any): {
    wakeLlm: boolean;
    gateDecision: string;
    verdict: any;
    gateReason: any;
    deliverableToOutbox: any;
    skipKgProjection: any;
    triggerCleared: boolean;
    contextAnchorCleared: boolean;
    triggerReasons: string[];
    matchedAnchors: string[];
    matchedEventRoutines: string[];
    signalAtom: any;
    reason: any;
};
export declare function evaluateIngestedEventCandidate({ event, intentions, focusState, calibration, recentDecisions, tier1Verdict, nowMs, }?: any): {
    event: any;
    matchingIntention: {
        id: string;
        title: string;
        triggerType: string;
        subject: string;
        topicPattern: string;
        threshold: number;
        cooldownHours: number;
        suggestedAction: string;
        actionPrompt: string;
        targetRoutineId: string;
        enabled: boolean;
        createdAt: string;
    } | null;
    tier1Verdict: any;
    candidate: {
        id: string;
        title: string;
        topicKey: string;
        expectedUtility: number;
        confidence: number;
        cooldownHours: number;
        deliverableToOutbox: any;
        contentHash: string;
    };
    posdp: {
        decision: string;
        netValue: number;
        expectedUtility: number;
        interruptionCost: number;
        optionValueOfWaiting: number;
        staleReason: string;
        rationale: any;
    };
};
export declare function evaluateProspectiveIntentions({ intentions, studyState, focusState, calibration, recentDecisions, nowMs, }?: any): {
    evaluatedCount: number;
    matchedCount: number;
    results: any[];
    topIntervene: any;
};
export declare function runHistoricalReplayCheck(intention?: any, studyState?: any): {
    intentionId: string;
    totalHistoricalEvents: number;
    matchedEvents: number;
    wouldTriggerCount: number;
    wouldAbstainCount: number;
    estimatedPrecisionPct: number;
    sampleMatches: any[];
};
export declare function evaluateClarificationNeed({ ambiguityScore, reversibility, infoAsymmetry, expectedSteps, questionCost, }?: any): {
    action: string;
    reason: string;
    score: number;
    evpi: number;
    threshold: number;
};
export interface EvpiClarificationChoice {
    id: string;
    label: string;
    description: string;
    argsPatch: Record<string, any>;
    isDefault?: boolean;
}
export declare function assessQueryClarificationEvpi({ queryText, topicScope, domainPack, toolsEnabled, threadRole, isAutonomous, isBackground, clarificationResolved, priorTurnsCount, lastAssistantAskedQuestion, hasSleepDirectServe, knowledgeGraphContext, codingSessionActive, }?: any): {
    shouldAsk: boolean;
    action: 'ask_kb_wait' | 'act_autonomously';
    reason: string;
    evpi: number;
    ambiguityScore: number;
    infoAsymmetry: number;
    preferenceKind: string;
    question: string;
    detail: string;
    choiceOptions: EvpiClarificationChoice[];
};
export declare function applyEvpiChoiceToTurnParams({ choice, choiceId, pendingAction, promptText, topicScope, preferArtifact, }?: any): {
    applied: boolean;
    selectedOption: any;
    augmentedPrompt: string;
    topicScope: any;
    preferArtifact: any;
    depth: string;
};
/**
 * Derive an AeroSketch longitudinal observation vector from workspace study telemetry
 * and current quota summary.
 */
export declare function summarizeTelemetryForAeroSketch({ telemetry, quotaSummary, queryHardness, retrievalLatencyMs, tsMs, }?: any): {
    tsMs: number;
    mistakeRate: number;
    queryHardness: number;
    retrievalLatencyMs: number;
    budgetUtil: number;
    quotaPressure: number;
    selectivityInv: number;
    topic: string;
    source: string;
};
/**
 * Feedback-Driven Adaptive Timing with Lightweight State Bounds (arXiv:2511.18842):
 * Computes a bounded dwell delay (ms) before surfacing a boundary nudge using
 * recent acceptance/dismissal feedback, consecutive dismissals, and posture.
 */
export declare function computeAdaptiveNudgeDelayMs(calibration?: any, { minMs, baseMs, maxMs }?: any): number;
/**
 * Workflow-Boundary Gating (arXiv:2601.10253):
 * Suppresses mid-task interruptions and only emits boundary triggers when transitioning
 * out of an active focus state or landing on an explicit completion boundary.
 */
export declare function detectWorkflowBoundaryTransition({ prevFocusState, nextFocusState, eventKind, calibration, }?: any): {
    isBoundary: boolean;
    boundaryKind: string;
    suppressReason: string;
    dwellDelayMs: number;
};
/**
 * Build a normalized local studyState snapshot from client Studio/Quiz/Calc/SM-2 state
 * so workflow-boundary proactivity works offline without extra server round-trips.
 */
export declare function buildLocalStudyStateSnapshot({ quizItems, quizState, calcStore, dueCards, recentPracticedTopics, ingestedEvents, domainPack, nowMs, }?: any): {
    mistakes: any[];
    mocks: any[];
    calcHistory: any[];
    dueCards: number;
    pendingReviews: number;
    nextMilestoneDays: number;
    prelimsDays: number;
    milestoneLabel: string;
    historySignals: {
        recentPracticedTopics: any;
    };
    ingestedEvents: any[];
};
export interface MistakeViewpoint {
    key: string;
    mode: 'study' | 'coding';
    subject: string;
    topic: string;
    constraint: string;
    causalViewpoint: string;
    count: number;
    evidenceSamples: string[];
    keywords: string[];
    matchedIntentionId: string;
    matchedIntentionTitle: string;
}
export interface SocraticFrictionEvaluation {
    shouldInject: boolean;
    reason: string;
    mode: 'study' | 'coding' | 'none';
    triggerReason: string;
    topViewpoint: MistakeViewpoint | null;
    hypothesisCheckQuestion: string;
    promptDirective: string;
    firedIntentionIds: string[];
}
export declare function distillRecurringMistakeViewpoints({ mistakes, codingFailureSignals, intentions, kgEpisodes, kgEntities, recentMessages, domainPack, }?: any): MistakeViewpoint[];
export declare function evaluateSocraticProductiveFriction({ queryText, topicScope, intentions, studyState, codingSession, codingFailureSignals, domainPack, calibration, threadRole, isAutonomous, isBackground, priorTurnsCount, lastAssistantText, clarificationResolved, kgEpisodes, kgEntities, recentMessages, nowMs, }?: any): SocraticFrictionEvaluation;
export interface PrunedQueueEntry<T = any> {
    item: T;
    id: string;
    staleReason: 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved';
    matchedTopic: string;
}
export interface PruneProactiveQueuesResult<TOutbox = any, TFollowup = any, TNudge = any> {
    currentStateHash: string;
    activeOutboxItems: TOutbox[];
    staleOutboxItems: Array<PrunedQueueEntry<TOutbox>>;
    activeFollowups: TFollowup[];
    staleFollowups: Array<PrunedQueueEntry<TFollowup>>;
    activeNudge: TNudge | null;
    nudgeIsStale: boolean;
    nudgeStaleReason: '' | 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved';
    nudgeMatchedTopic: string;
    totalPruned: number;
}
export declare function computeProactiveQueueStateHash({ studyState, recentPracticedTopics, codingSession, resolvedTopics, dueCards, extraHash, }?: any): string;
export declare function pruneStaleProactiveQueueItems<TOutbox = any, TFollowup = any, TNudge = any>({ outboxItems, followups, activeNudge, recentPracticedTopics, currentStateHash, resolvedTopics, studyState, codingSession, practiceCooldownMs, nowMs, }?: any): PruneProactiveQueuesResult<TOutbox, TFollowup, TNudge>;
//# sourceMappingURL=proactivity.d.ts.map