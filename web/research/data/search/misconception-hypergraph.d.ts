export type ErrorCategory = 'Conceptual' | 'Calculation' | 'Reading' | 'Formula' | 'Time' | 'Trap' | 'Unknown' | string;
export type ConfidenceLevel = 'High' | 'Med' | 'Low' | 'Guess' | 'Unknown' | string;
export interface ConceptHyperedge {
    id: string;
    label: string;
    subject: string;
    unitKey: string;
    tokens: string[];
    mistakeCount: number;
}
export interface ErrorHyperedge {
    id: string;
    label: string;
    errorType: ErrorCategory;
    count: number;
    highConfCount: number;
    topAction: string;
}
export interface ErrorInstance {
    id: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorType: ErrorCategory;
    conf: ConfidenceLevel;
    action: string;
    platform: string;
    date: string;
    source: string;
    count: number;
    tokens: string[];
}
export interface WebTrapPattern {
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
    syllabusNodes: string[];
    linkedConcepts: string[];
    occurrences: number;
}
export interface DualHypergraphBridge {
    conceptHyperedgeId: string;
    errorHyperedgeId: string;
    weight: number;
}
export interface DualHypergraphIndex {
    version: number;
    updatedAt: string;
    conceptHyperedges: ConceptHyperedge[];
    errorHyperedges: ErrorHyperedge[];
    errorInstances: ErrorInstance[];
    webTraps: WebTrapPattern[];
    bridges: DualHypergraphBridge[];
    bridgeEdges: DualHypergraphBridge[];
    stats: {
        conceptHyperedgeCount: number;
        conceptCount: number;
        errorInstanceCount: number;
        errorCount: number;
        highConfCount: number;
        webTrapCount: number;
        bridgeEdgeCount: number;
        bridgeCount: number;
        totalMistakes: number;
    };
}
export interface MisconceptionInputRow {
    topic?: string;
    subject?: string;
    errorType?: string;
    error?: string;
    conf?: string;
    confidence?: string;
    action?: string;
    note?: string;
    trapSummary?: string;
    platform?: string;
    date?: string;
    source?: string;
    unitKey?: string;
    count?: number;
}
export interface UnitMisconceptionLookupResult {
    matches: Array<{
        concept: ConceptHyperedge;
        error: ErrorHyperedge;
        weight: number;
        score: number;
    }>;
    hasHighConfMistake: boolean;
    dominantErrorType: string | null;
    confusableNeighbor: string | null;
    exactTrap: string | null;
    actionDrill: string | null;
    diagnosticPrompt: string | null;
}
export declare function normalizeErrorCategory(raw: unknown): ErrorCategory;
export declare function normalizeConfidenceLevel(raw: unknown): ConfidenceLevel;
export declare function parseTrackTagEntries(rawText: string, opts?: {
    source?: string;
}): MisconceptionInputRow[];
export declare function extractWebTrapPatterns(text: string, meta?: {
    url?: string;
    title?: string;
    subject?: string;
    topic?: string;
    date?: string;
    syllabusNodes?: string[];
}): WebTrapPattern[];
export declare function buildDualHypergraphIndex(input?: {
    mistakes?: MisconceptionInputRow[];
    traps?: MisconceptionInputRow[];
    webTraps?: unknown[];
    tracks?: MisconceptionInputRow[];
    entries?: MisconceptionInputRow[];
    concepts?: unknown[];
}): DualHypergraphIndex;
export type DualHypergraphDeltaInput = MisconceptionInputRow[] | {
    mistakes?: MisconceptionInputRow[];
    traps?: MisconceptionInputRow[];
    tracks?: MisconceptionInputRow[];
    entries?: MisconceptionInputRow[];
    webTraps?: unknown[];
    concepts?: unknown[];
    nowMs?: number;
};
export declare function mergeDualHypergraphDelta(base: DualHypergraphIndex | null | undefined, delta?: DualHypergraphDeltaInput): DualHypergraphIndex;
export declare function lookupUnitMisconceptions(index: DualHypergraphIndex | null | undefined, query?: {
    subject?: string;
    topic?: string;
    title?: string;
    topicKey?: string;
    unitKey?: string;
    keywords?: string[];
    text?: string;
    limit?: number;
}): UnitMisconceptionLookupResult | null;
//# sourceMappingURL=misconception-hypergraph.d.ts.map