export type KtScaffoldTier = "Scaffold" | "Drill" | "Verify" | "Maintain" | string;
export type KtSearchMode = "fast" | "balanced" | "deep";
export type KtContentVolatility = "volatile" | "procedural" | "conceptual";
export interface KtPrerequisiteEdge {
    from: string;
    to: string;
    weight: number;
    reason: string;
}
export interface KtTopicRecord {
    topicKey: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorCount: number;
    highConfCount: number;
    ageDays: number;
    lastSeenDate: string;
    lastCorrectDate: string;
    rawPriority: number;
    scaffoldTier: KtScaffoldTier;
    confusablePair: string;
    actionDrill: string;
    dueForRevision: boolean;
    volatility: KtContentVolatility;
    aliases: string[];
    source: "radar_due" | "radar_top" | "radar_log" | "track_tag" | "manual";
}
export interface KtNodePriority {
    topicKey: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorCount: number;
    highConfCount: number;
    ageDays: number;
    dueForRevision: boolean;
    volatility: KtContentVolatility;
    rawMastery: number;
    stabilityDays: number;
    retention: number;
    directUrgency: number;
    prerequisitePenalty: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    continuityScore: number;
    recommendedMode: KtSearchMode;
    boostFactor: number;
    refreshPriority: number;
    nextReviewDays: number;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    confusablePair: string;
    actionDrill: string;
    aliases: string[];
    lastSeenDate: string;
}
export interface KnowledgeTracingSummary {
    topicCount: number;
    dueTodayCount: number;
    highConfTopicCount: number;
    deepModeTopicCount: number;
    prereqPenalizedCount: number;
    avgRetention: number;
    avgEffectiveMastery: number;
    topPriorityTopics: string[];
}
export interface KnowledgeTracingState {
    version: number;
    generatedDate: string;
    trackedMistakesCount: number;
    nowMs: number;
    topics: KtNodePriority[];
    byTopicKey: Record<string, KtNodePriority>;
    edges: KtPrerequisiteEdge[];
    dueTodayKeys: string[];
    highConfKeys: string[];
    summary: KnowledgeTracingSummary;
}
export interface KtMatchedTopicView {
    topicKey: string;
    subject: string;
    topic: string;
    matchKind: "direct" | "alias" | "prerequisite_downstream" | "prerequisite_upstream";
    matchScore: number;
    retention: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    prerequisitePenalty: number;
    highConfCount: number;
    dueForRevision: boolean;
    recommendedMode: KtSearchMode;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    confusablePair: string;
    actionDrill: string;
}
export interface KtQueryProfile {
    matched: boolean;
    query: string;
    matchedTopics: KtMatchedTopicView[];
    primaryTopic: KtMatchedTopicView | null;
    maxUrgency: number;
    minEffectiveMastery: number;
    minRetention: number;
    hasHighConfMistake: boolean;
    dueForRevision: boolean;
    prerequisitePenalty: number;
    continuityScore: number;
    recommendedMode: KtSearchMode;
    boostFactor: number;
    shouldForceResidualRound2: boolean;
    extraSubQueries: number;
    extraMaxHits: number;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    drillKeywords: string[];
    reason: string;
}
export interface KtRefreshQueueItem {
    topicKey: string;
    subject: string;
    topic: string;
    refreshPriority: number;
    recommendedQuery: string;
    recommendedMode: KtSearchMode;
    recencyDays: number;
    nextReviewDays: number;
    retention: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    hasHighConfMistake: boolean;
    isPrerequisite: boolean;
    dependentTopicsAffected: string[];
    triggeredByPrereqs: string[];
    confusablePair: string;
    actionDrill: string;
    volatility: KtContentVolatility;
    reasons: string[];
}
export interface KtHitBoostResult {
    factor: number;
    matchedTopicKey: string;
    matchedTopic: string;
    highConfBoost: boolean;
    prereqTriggered: boolean;
    drillMatch: boolean;
    reasons: string[];
}
export interface ParseWeakAreasRadarOptions {
    extraMarkdown?: string;
    nowMs?: number;
}
export interface BuildKnowledgeTracingInput {
    radarMarkdown?: string;
    mentorMarkdown?: string;
    records?: Array<Partial<KtTopicRecord> & {
        topic: string;
        subject?: string;
    }>;
    prerequisiteEdges?: KtPrerequisiteEdge[];
    includeDefaultPrereqs?: boolean;
    nowMs?: number;
}
/**
 * Parse `core/Weak Areas & Mistake Radar.md` (distill.py format) plus optional
 * `mentor-profile.md` `[TRACK | ...]` tags into normalized KT topic records.
 */
/**
 * Compute CPF (arXiv:2404.12127) + KARL (arXiv:2402.12291) personalized forgetting
 * and prerequisite propagation across the topic graph.
 */
/**
 * Evaluate how strongly a search query touches weak, decaying, high-confidence-error,
 * or prerequisite-penalized topics in the learner's Knowledge Tracing graph.
 */
/**
 * Compute bounded per-hit reranking boost factor for `rerankAndPruneWebHits`.
 * Untrusted SEO or injection-flagged hits are NEVER boosted.
 */
/**
 * Rank topics for proactive `web_watch_delta` refreshes using KARL retention decay,
 * `Conf: High` hypercorrection urgency, and CPF downstream prerequisite blast radius.
 */
export declare const DEFAULT_SBI_PREREQUISITE_EDGES: {
    from: string;
    to: string;
    weight: number;
    reason: string;
}[];
export declare function canonicalizeKtTopicKey(subject: any, topic: any): any;
/**
 * Parse `core/Weak Areas & Mistake Radar.md` (distill.py format) plus optional
 * `mentor-profile.md` `[TRACK | ...]` tags into normalized KT topic records.
 */
export declare function parseWeakAreasRadarMarkdown(markdown: any, options?: {}): {
    generatedDate: string;
    trackedMistakesCount: number;
    records: any[];
};
/**
 * Compute CPF (arXiv:2404.12127) + KARL (arXiv:2402.12291) personalized forgetting
 * and prerequisite propagation across the topic graph.
 */
export declare function buildKnowledgeTracingState(input?: {}): {
    version: number;
    generatedDate: string;
    trackedMistakesCount: number;
    nowMs: number;
    topics: any[];
    byTopicKey: {};
    edges: any[];
    dueTodayKeys: any[];
    highConfKeys: any[];
    summary: {
        topicCount: number;
        dueTodayCount: number;
        highConfTopicCount: number;
        deepModeTopicCount: number;
        prereqPenalizedCount: number;
        avgRetention: number;
        avgEffectiveMastery: number;
        topPriorityTopics: any[];
    };
};
/**
 * Evaluate how strongly a search query touches weak, decaying, high-confidence-error,
 * or prerequisite-penalized topics in the learner's Knowledge Tracing graph.
 */
export declare function evaluateQueryKnowledgeTracing(ktState: unknown, query: string): KtQueryProfile;
/**
 * Compute bounded per-hit reranking boost factor for `rerankAndPruneWebHits`.
 * Untrusted SEO or injection-flagged hits are NEVER boosted.
 */
export declare function scoreHitKnowledgeTracingBoost(hitText: any, ktStateOrProfile: any, options?: {}): {
    factor: number;
    matchedTopicKey: string;
    matchedTopic: string;
    highConfBoost: boolean;
    prereqTriggered: boolean;
    drillMatch: boolean;
    reasons: any[];
};
/**
 * Rank topics for proactive `web_watch_delta` refreshes using KARL retention decay,
 * `Conf: High` hypercorrection urgency, and CPF downstream prerequisite blast radius.
 */
export declare function rankProactiveWatchDeltaQueue(ktState: any, options?: {}): any;
//# sourceMappingURL=knowledge-tracing.d.ts.map