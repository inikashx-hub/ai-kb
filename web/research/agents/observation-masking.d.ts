/**
 * Non-destructive Observation Masking for Gemini-format tool loops
 * ("The Complexity Trap: Simple Context Management Beats Summarization", arXiv:2508.21433).
 *
 * Replaces verbose, older `functionResponse.response.result` payloads with compact
 * structured reference stubs on the *prompt copy* sent to the model, leaving the
 * persisted `contents` sequence, HashRope history, and checkpoints untouched.
 */
export declare const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export declare const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
export interface ObservationMaskStats {
    enabled: boolean;
    keepLastTurns: number;
    minChars: number;
    totalTurns: number;
    totalToolTurns: number;
    maskedCount: number;
    keptCount: number;
    skippedShortCount: number;
    skippedErrorCount: number;
    originalChars: number;
    maskedChars: number;
    savedChars: number;
    savedPct: number;
}
export interface ObservationMaskOptions {
    enabled?: boolean;
    keepLastTurns?: number;
    minChars?: number;
    forceMask?: boolean;
}
export interface ObservationMaskResult {
    contents: any[];
    stats: ObservationMaskStats;
}
export interface AccumulatedObservationMaskStats {
    roundsEvaluated: number;
    roundsMasked: number;
    totalObservationsMasked: number;
    totalSavedChars: number;
    peakSavedPct: number;
    lastSavedPct: number;
}
/**
 * Masks older verbose `functionResponse` payloads in a Gemini `contents` array
 * while leaving recent turns, errors, compact outputs, and non-tool turns intact.
 */
export declare function maskOldToolResponsesForPrompt(contents?: any[], options?: ObservationMaskOptions): ObservationMaskResult;
export declare function createObservationMaskAccumulator(): AccumulatedObservationMaskStats;
export declare function recordObservationMaskStats(acc: AccumulatedObservationMaskStats, stats: ObservationMaskStats): AccumulatedObservationMaskStats;
//# sourceMappingURL=observation-masking.d.ts.map