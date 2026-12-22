export type ErrorCategory = "Conceptual" | "Calculation" | "Time-Trap" | "Reading" | "Guessing" | "Unknown";
export type ConfidenceLevel = "High" | "Med" | "Low" | "";
export type TrackSourceKind = "track_tag" | "mentor_profile" | "radar" | "web_trap" | "session_log";
export interface ConceptHyperedge {
    id: string;
    label: string;
    subject: string;
    concepts: string[];
    normalizedTerms: string[];
    contrastPair?: [string, string];
    source: "canonical" | "kb" | "web";
}
export interface ErrorInstanceNode {
    id: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorType: ErrorCategory;
    conf: ConfidenceLevel;
    action: string;
    platform: string;
    date: string;
    source: TrackSourceKind;
    count: number;
    linkedConcepts: string[];
    trapSummary: string;
}
export interface TrapPattern {
    id: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorType: ErrorCategory;
    trapText: string;
    pairSource: string;
    pairTarget: string;
    sourceUrl: string;
    sourceTitle: string;
    date: string;
    linkedConcepts: string[];
    occurrences: number;
}
export interface ErrorHyperedge {
    id: string;
    label: string;
    subject: string;
    normalizedTopic: string;
    errorType: ErrorCategory;
    errorInstanceIds: string[];
    trapIds: string[];
    conceptHyperedgeIds: string[];
    highConfCount: number;
    totalCount: number;
    weight: number;
    latestDate: string;
    topAction: string;
    topTrap: string;
}
export interface DualHypergraphBridgeEdge {
    id: string;
    conceptHyperedgeId: string;
    errorHyperedgeId: string;
    weight: number;
    highConfBoost: boolean;
    reason: string;
}
export interface DualHypergraphStats {
    conceptHyperedgeCount: number;
    errorInstanceCount: number;
    highConfCount: number;
    webTrapCount: number;
    errorHyperedgeCount: number;
    bridgeEdgeCount: number;
    updatedAt: string;
}
export interface DualHypergraphIndex {
    version: number;
    conceptHyperedges: ConceptHyperedge[];
    errorInstances: ErrorInstanceNode[];
    webTraps: TrapPattern[];
    errorHyperedges: ErrorHyperedge[];
    bridgeEdges: DualHypergraphBridgeEdge[];
    stats: DualHypergraphStats;
}
export interface ConceptInputGroup {
    id?: string;
    label?: string;
    subject?: string;
    concepts: string[];
    contrastPair?: [string, string];
    source?: "canonical" | "kb" | "web";
}
export interface BuildDualHypergraphInput {
    tracks?: Array<Partial<ErrorInstanceNode> & {
        topic?: string;
        subject?: string;
    }>;
    webTraps?: TrapPattern[];
    concepts?: ConceptInputGroup[];
    existingIndex?: DualHypergraphIndex | null;
    includeCanonicalConcepts?: boolean;
    nowMs?: number;
}
export interface LookupUnitMisconceptionsInput {
    title?: string;
    topicKey?: string;
    subject?: string;
    keywords?: string[];
    concepts?: string[];
    limit?: number;
    nowMs?: number;
}
export interface MatchedErrorView {
    id: string;
    topic: string;
    subject: string;
    errorType: ErrorCategory;
    conf: ConfidenceLevel;
    action: string;
    date: string;
    count: number;
    score: number;
}
export interface MatchedTrapView {
    id: string;
    trapText: string;
    errorType: ErrorCategory;
    pairTarget: string;
    sourceUrl: string;
    sourceTitle: string;
    score: number;
}
export interface UnitMisconceptionOverlay {
    conceptHyperedgeIds: string[];
    confusableNeighbor: string;
    hasHighConfMistake: boolean;
    dominantErrorType: ErrorCategory;
    exactTrap: string;
    actionDrill: string;
    diagnosticPrompt: string;
    matchedErrors: MatchedErrorView[];
    matchedTraps: MatchedTrapView[];
    score: number;
}
export declare const CANONICAL_ERROR_CATEGORIES: readonly ErrorCategory[];
export declare const DEFAULT_BANKING_CONCEPT_HYPEREDGES: readonly ConceptHyperedge[];
export declare function normalizeConceptId(raw: string): string;
export declare function normalizeErrorCategory(raw: string): ErrorCategory;
export declare function normalizeConfidenceLevel(raw: string): ConfidenceLevel;
export declare function createEmptyDualHypergraphIndex(nowMs?: number): DualHypergraphIndex;
export declare function parseTrackTagEntries(markdownText: string, meta?: {
    source?: TrackSourceKind;
    date?: string;
    defaultSubject?: string;
}): ErrorInstanceNode[];
export declare function extractWebTrapPatterns(text: string, meta?: {
    url?: string;
    title?: string;
    subject?: string;
    topic?: string;
    syllabusNodes?: string[];
    date?: string;
    maxPatterns?: number;
}): TrapPattern[];
export declare function buildDualHypergraphIndex(input?: BuildDualHypergraphInput): DualHypergraphIndex;
export declare function mergeDualHypergraphDelta(existingIndex: DualHypergraphIndex | null | undefined, delta?: Omit<BuildDualHypergraphInput, "existingIndex">): DualHypergraphIndex;
export declare function lookupUnitMisconceptions(dualIndex: DualHypergraphIndex | null | undefined, input?: LookupUnitMisconceptionsInput): UnitMisconceptionOverlay | null;
//# sourceMappingURL=misconception-hypergraph.d.ts.map