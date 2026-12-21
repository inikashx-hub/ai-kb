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
//# sourceMappingURL=proactivity-friction-queues.d.ts.map