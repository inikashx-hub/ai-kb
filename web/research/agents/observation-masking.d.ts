export declare const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export declare const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
export interface ObservationMaskStats {
    maskedCount: number;
    totalToolResponses: number;
    charsBefore: number;
    charsAfter: number;
    charsSaved: number;
    staleEpochMaskedCount: number;
    supersededPathMaskedCount: number;
}
export declare function createObservationMaskAccumulator(): ObservationMaskStats;
export declare function recordObservationMaskStats(acc: ObservationMaskStats, stats?: Partial<ObservationMaskStats>): ObservationMaskStats;
/**
 * Scan tool response turns to find the highest observed worktreeEpoch.
 */
export declare function extractLatestWorktreeEpoch(contents?: readonly unknown[]): number | null;
/**
 * Scan write/mutation tool responses to extract the latest mutated worktreeEpoch per relative file path.
 */
export declare function extractFileEpochs(contents?: readonly unknown[]): Record<string, number>;
/**
 * Mask older OR epoch-superseded tool observations before sending context to the model.
 * - Preserves `code_plan` and recent non-stale observations.
 * - Immediately masks stale-epoch inspection/read outputs (`observedEpoch < targetEpoch`)
 *   using per-file `fileEpochs` when supplied (leaving untouched files intact) or global `latestEpoch`.
 * - Also masks earlier reads of files that were subsequently re-read or mutated.
 * - Avoids double-masking already-masked payloads.
 */
export declare function maskOldToolResponsesForPrompt(contents?: any[], opts?: {
    enabled?: boolean;
    keepLastTurns?: number;
    minChars?: number;
    currentWorktreeEpoch?: number | null;
    fileEpochs?: Readonly<Record<string, number>> | null;
    maskStaleEpoch?: boolean;
    maskSupersededPaths?: boolean;
}): {
    contents: any[];
    stats: ObservationMaskStats;
};
//# sourceMappingURL=observation-masking.d.ts.map