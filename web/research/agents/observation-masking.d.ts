/**
 * Pure runtime-agnostic observation masking for older verbose tool responses
 * inside multi-turn agent loops, preserving recent turns verbatim.
 */
export declare const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export declare const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
export interface ObservationMaskStats {
    maskedCount: number;
    keptCount: number;
    originalChars: number;
    maskedChars: number;
    savedChars: number;
}
export interface ObservationMaskAccumulator {
    totalMasked: number;
    totalSavedChars: number;
    roundsApplied: number;
}
export declare function createObservationMaskAccumulator(): ObservationMaskAccumulator;
export declare function recordObservationMaskStats(acc: ObservationMaskAccumulator | null | undefined, stats: Partial<ObservationMaskStats> | null | undefined): ObservationMaskAccumulator;
export declare function maskOldToolResponsesForPrompt(contents?: any[], { enabled, keepLastTurns, minChars, }?: {
    enabled?: boolean;
    keepLastTurns?: number;
    minChars?: number;
}): {
    contents: any[];
    stats: ObservationMaskStats;
};
//# sourceMappingURL=observation-masking.d.ts.map