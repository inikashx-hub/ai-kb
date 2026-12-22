export type ErrorCategory = 'concept_gap' | 'silly_mistake' | 'formula_slip' | 'time_pressure' | 'misread_stem' | 'trap_option' | 'unknown';
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'guess' | 'unknown';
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
    bridges: DualHypergraphBridge[];
    bridgeEdges: DualHypergraphBridge[];
    stats: {
        conceptCount: number;
        errorCount: number;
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
    date?: string;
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
    confusableNeighbor: string | null;
    exactTrap: string | null;
}
export declare function normalizeErrorCategory(raw: unknown): ErrorCategory;
export declare function normalizeConfidenceLevel(raw: unknown): ConfidenceLevel;
export declare function buildDualHypergraphIndex(input?: {
    mistakes?: MisconceptionInputRow[];
    traps?: MisconceptionInputRow[];
    tracks?: MisconceptionInputRow[];
    entries?: MisconceptionInputRow[];
}): DualHypergraphIndex;
export declare function mergeDualHypergraphDelta(base: DualHypergraphIndex | null | undefined, deltaRows?: MisconceptionInputRow[]): DualHypergraphIndex;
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
export declare function extractWebTrapPatterns(text: string): MisconceptionInputRow[];
export declare function parseTrackTagEntries(rawText: string, opts?: {
    source?: string;
}): MisconceptionInputRow[];
//# sourceMappingURL=misconception-hypergraph.d.ts.map