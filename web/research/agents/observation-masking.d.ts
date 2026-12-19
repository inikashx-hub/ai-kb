export declare const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export declare const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
export interface ObservationMaskStats {
    maskedCount: number;
    totalToolResponses: number;
    charsBefore: number;
    charsAfter: number;
    charsSaved: number;
}
export declare function createObservationMaskAccumulator(): ObservationMaskStats;
export declare function recordObservationMaskStats(acc: ObservationMaskStats, stats?: Partial<ObservationMaskStats>): ObservationMaskStats;
export declare function maskOldToolResponsesForPrompt(contents?: any[], opts?: {
    enabled?: boolean;
    keepLastTurns?: number;
    minChars?: number;
}): {
    contents: any[];
    stats: ObservationMaskStats;
};
//# sourceMappingURL=observation-masking.d.ts.map