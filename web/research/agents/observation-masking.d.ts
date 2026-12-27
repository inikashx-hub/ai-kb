export declare const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export declare const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
export interface ObservationMaskStats {
    maskedCount: number;
    totalToolResponses: number;
    charsBefore: number;
    charsAfter: number;
    charsSaved: number;
    savedChars: number;
    savedPct: number;
    skippedErrorCount: number;
    skippedShortCount: number;
    staleEpochMaskedCount: number;
    supersededPathMaskedCount: number;
    roundsEvaluated: number;
    roundsMasked: number;
    totalObservationsMasked: number;
    totalSavedChars: number;
    peakSavedPct: number;
}
export declare function createObservationMaskAccumulator(): ObservationMaskStats;
export declare function recordObservationMaskStats(acc: ObservationMaskStats, stats?: Partial<ObservationMaskStats>): ObservationMaskStats;
export declare function extractLatestWorktreeEpoch(contents?: readonly unknown[]): number | null;
export declare function extractFileEpochs(contents?: readonly unknown[]): Record<string, number>;
interface ContentPartLike {
    functionResponse?: {
        id?: string;
        name?: string;
        response?: unknown;
    };
    [key: string]: unknown;
}
interface ContentTurnLike {
    role?: string;
    parts?: ContentPartLike[];
    [key: string]: unknown;
}
export declare function maskOldToolResponsesForPrompt(contents?: ContentTurnLike[], opts?: {
    enabled?: boolean;
    keepLastTurns?: number;
    minChars?: number;
    currentWorktreeEpoch?: number | null;
    fileEpochs?: Readonly<Record<string, number>> | null;
    maskStaleEpoch?: boolean;
    maskSupersededPaths?: boolean;
}): {
    contents: ContentTurnLike[];
    stats: ObservationMaskStats;
};
export {};
//# sourceMappingURL=observation-masking.d.ts.map