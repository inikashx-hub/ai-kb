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
export declare function buildTopicRegex(intention: any): RegExp | null;
export declare function evaluateCueMatch(intention: any, studyState?: any, nowMs?: number): {
    matched: boolean;
    count: any;
    expectedUtility: number;
    evidenceSummary: string;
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
//# sourceMappingURL=proactivity-signals.d.ts.map