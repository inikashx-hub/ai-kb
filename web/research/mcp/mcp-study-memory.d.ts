/**
 * Step 9: Adaptive Memory, Semantic Interference & Just-in-Time Recall
 *
 * Implements:
 * - LECTOR (arXiv:2508.03275): semantic similarity + co-mistake interference
 *   scoring between concepts so spaced repetition shortens intervals and flags
 *   confusable pairs instead of treating every item independently (SM-2/FSRS).
 * - TutorLLM (arXiv:2502.15709): structured learner interaction tracking
 *   (conceptId, correct, hintTier, responseTimeMs, confusedWith).
 * - Irec (arXiv:2506.20156): just-in-time Socratic insight recall callouts
 *   surfaced inside new/rendered artifacts from prior mistake history.
 * - Side-by-Side Contrast Artifact specification comparing missed concept A vs
 *   its highest-interference confusable sibling B.
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 */
export declare const STUDY_MEMORY_EMBEDDING_DIMS = 64;
export declare const STUDY_MEMORY_MAX_EVENTS = 240;
export declare const STUDY_MEMORY_INTERFERENCE_THRESHOLD = 0.28;
export interface StudyMemoryEvent {
    id: string;
    artifactId: string;
    artifactUri?: string;
    conceptId: string;
    conceptLabel: string;
    topic: string;
    subject?: string;
    correct: boolean;
    hintTier: number;
    responseTimeMs: number;
    confusedWith?: string;
    confusedWithLabel?: string;
    misconceptionTag?: string;
    note?: string;
    ts: string;
}
export interface StudyMemoryEventInput {
    artifactId?: string;
    artifactUri?: string;
    conceptId: string;
    conceptLabel?: string;
    topic?: string;
    subject?: string;
    correct: boolean;
    hintTier?: number;
    responseTimeMs?: number;
    confusedWith?: string;
    confusedWithLabel?: string;
    misconceptionTag?: string;
    note?: string;
    ts?: string;
}
export interface StudyMemoryConceptCandidate {
    id: string;
    label: string;
    summary: string;
    formula?: string;
    role?: string;
    artifactId: string;
    artifactUri?: string;
    topic: string;
    subject?: string;
}
export interface StudyConceptMemoryState {
    conceptKey: string;
    conceptId: string;
    label: string;
    topic: string;
    subject: string;
    artifactId: string;
    attempts: number;
    correctCount: number;
    wrongCount: number;
    accuracyPct: number;
    avgHintTier: number;
    avgResponseTimeMs: number;
    stabilityDays: number;
    retention: number;
    baseIntervalDays: number;
    interferencePenalty: number;
    effectiveIntervalDays: number;
    reviewPriority: number;
    dueNow: boolean;
    lastMisconceptionTag: string;
    topConfusedWith: string;
    lastSeenAt: string;
    lastOutcome: 'correct' | 'wrong' | 'unseen';
}
export interface StudyConfusionPair {
    pairKey: string;
    conceptAId: string;
    conceptALabel: string;
    artifactAId: string;
    conceptBId: string;
    conceptBLabel: string;
    artifactBId: string;
    semanticSimilarity: number;
    coMistakeCount: number;
    coMistakeRate: number;
    explicitConfusions: number;
    interferenceScore: number;
    sharedTokens: string[];
    recommendedAction: 'auto_contrast' | 'review_pair' | 'monitor';
    contrastArtifactId: string;
    contrastUri: string;
    lastTriggeredAt: string;
}
export interface StudyJitCallout {
    id: string;
    conceptId: string;
    conceptLabel: string;
    relatedConceptId?: string;
    relatedConceptLabel?: string;
    severity: 'high' | 'medium' | 'info';
    source: 'direct_mistake' | 'semantic_sibling' | 'confusion_pair';
    headline: string;
    socraticPrompt: string;
    misconceptionTag: string;
    hintTierSeen: number;
    wrongCount: number;
    similarityScore: number;
    ts: string;
}
export interface StudyContrastColumn {
    conceptId: string;
    label: string;
    role: string;
    coreRule: string;
    formula: string;
    typicalTrap: string;
    whenToApply: string;
    workedCue: string;
    artifactId: string;
}
export interface StudyContrastComparisonRow {
    dimension: string;
    conceptAValue: string;
    conceptBValue: string;
    discriminator: string;
}
export interface StudyContrastSpec {
    id: string;
    sourceArtifactId: string;
    conceptA: StudyContrastColumn;
    conceptB: StudyContrastColumn;
    sharedSurface: string;
    keyDiscriminator: string;
    interferenceScore: number;
    semanticSimilarity: number;
    coMistakeCount: number;
    coMistakeRate: number;
    comparisonRows: StudyContrastComparisonRow[];
    socraticCheck: string;
    createdAt: string;
}
export interface StudyMemorySummary {
    totalEvents: number;
    correctEvents: number;
    wrongEvents: number;
    monitoredConcepts: number;
    confusablePairsCount: number;
    highInterferenceCount: number;
    dueNowCount: number;
    avgRetentionPct: number;
}
export interface StudyMemorySnapshot {
    summary: StudyMemorySummary;
    concepts: StudyConceptMemoryState[];
    confusionPairs: StudyConfusionPair[];
    recentEvents: StudyMemoryEvent[];
    dueQueue: StudyConceptMemoryState[];
}
export interface StudyMemoryPolicy {
    semanticWeight: number;
    coMistakeWeight: number;
    explicitConfusionBoost: number;
    maxIntervalDays: number;
    minIntervalDays: number;
    interferenceThreshold: number;
}
export declare const DEFAULT_STUDY_MEMORY_POLICY: StudyMemoryPolicy;
export declare function sanitizeMemorySlug(raw: unknown, maxLen?: number): string;
/**
 * Compute a deterministic fixed-dimension normalized lexical + char-trigram
 * embedding vector for a concept (zero external model or network needed).
 */
export declare function computeConceptEmbedding(text: string, dims?: number): number[];
export declare function cosineSimilarityVectors(a: readonly number[], b: readonly number[]): number;
export declare function conceptToEmbeddingText(c: {
    label?: string;
    summary?: string;
    formula?: string;
    role?: string;
    topic?: string;
}): string;
export declare function findSharedConceptTokens(a: {
    label?: string;
    summary?: string;
    formula?: string;
    topic?: string;
}, b: {
    label?: string;
    summary?: string;
    formula?: string;
    topic?: string;
}): string[];
export declare function computeConceptSemanticSimilarity(a: {
    id?: string;
    label?: string;
    summary?: string;
    formula?: string;
    role?: string;
    topic?: string;
}, b: {
    id?: string;
    label?: string;
    summary?: string;
    formula?: string;
    role?: string;
    topic?: string;
}): {
    similarity: number;
    sharedTokens: string[];
};
export declare function canonicalPairKey(idA: string, idB: string): string;
export declare function buildContrastArtifactId(conceptAId: string, conceptBId: string): string;
export declare function normalizeMemoryEvent(input: StudyMemoryEventInput): StudyMemoryEvent;
/**
 * Compute LECTOR similarity-aware memory states and semantic interference pair
 * scores from persisted learner events and known concept catalog.
 */
export declare function buildAdaptiveMemorySnapshot(input: {
    events: readonly StudyMemoryEvent[];
    concepts?: readonly StudyMemoryConceptCandidate[];
    nowMs?: number;
    policy?: Partial<StudyMemoryPolicy>;
}): StudyMemorySnapshot;
/**
 * Find the highest-interference confusable sibling concept B for a missed concept A.
 */
export declare function selectConfusableSibling(conceptAId: string, catalog: readonly StudyMemoryConceptCandidate[], snapshot: StudyMemorySnapshot, preferredSiblingId?: string): {
    conceptA: StudyMemoryConceptCandidate;
    conceptB: StudyMemoryConceptCandidate;
    pair: StudyConfusionPair | null;
} | null;
export declare function buildContrastSpec(input: {
    sourceArtifactId: string;
    conceptA: StudyMemoryConceptCandidate;
    conceptB: StudyMemoryConceptCandidate;
    pair?: StudyConfusionPair | null;
    nowIso?: string;
}): StudyContrastSpec;
/**
 * Irec pattern (arXiv:2506.20156): surface past mistake insights as concise,
 * non-spoiling just-in-time Socratic callouts inside any study artifact.
 */
export declare function buildJitRecallCallouts(input: {
    targetConcepts: readonly StudyMemoryConceptCandidate[];
    events: readonly StudyMemoryEvent[];
    snapshot: StudyMemorySnapshot;
    maxCallouts?: number;
}): StudyJitCallout[];
//# sourceMappingURL=mcp-study-memory.d.ts.map