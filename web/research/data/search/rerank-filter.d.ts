export declare const DENSE_DBSF_MIN_STD = 0.04;
export declare const LEX_DBSF_MIN_REL_STD = 0.06;
export interface NormalizeDbsfOptions {
    /** Minimum std floor to prevent ultra-tight dense clusters from inflating noise to [0, 1]. */
    minStd?: number;
    /** Upper fraction reserved for values exceeding μ + 3σ so heavy-tailed top hits stay separated. */
    tailReserve?: number;
}
/**
 * Distribution-Based Score Fusion (DBSF) normalization over active positive scores.
 * Maps [max(0, μ - 3σ), μ + 3σ] into [0, 1] (or [0, 1 - tailReserve] with the upper tail
 * smoothly mapped to (1 - tailReserve, 1] when max > μ + 3σ so top hits never flatten into ties).
 * Falls back to ratio-to-max when fewer than 4 positive scores exist or σ ≈ 0.
 * Non-positive entries (<= 0) remain strictly 0 so absent channels never gain artificial weight.
 */
export declare function normalizeDbsf(scores: ArrayLike<number>, opts?: NormalizeDbsfOptions): number[];
export type RetrievalChannel = "lex" | "vec";
export type ChannelQualityReason = "empty" | "ok" | "too_few" | "low_peak" | "flat_spread";
export interface ChannelQualityResult {
    channel: RetrievalChannel;
    healthy: boolean;
    degraded: boolean;
    reason: ChannelQualityReason;
    count: number;
    coverageRatio: number;
    peak: number;
    secondPeak: number;
    peakMargin: number;
    median: number;
    std: number;
    relativeGap: number;
}
/**
 * Non-parametric Empirical CDF (ECDF) score normalization (arXiv:2610.30612).
 * Maps active positive scores (> 0) to average-tie percentile ranks in (0, 1]
 * without Gaussian assumptions; non-positive scores remain strictly 0.
 */
export declare function normalizeEmpiricalCdf(scores: ArrayLike<number>): number[];
export declare function assessChannelQuality(scores: ArrayLike<number>, channel: RetrievalChannel, opts?: {
    minPositive?: number;
}): ChannelQualityResult;
export declare function rrfFuseCandidates(candidates: any[], useVectors?: boolean, opts?: Record<string, any>): any[];
export type SufficiencyReason = "empty_candidates" | "strong_evidence" | "weak_top_match" | "flat_ranking_spread" | "missing_clause_coverage" | "insufficient_score";
export type SufficiencyAction = "answer" | "escalate_web_or_abstain";
export interface RetrievalSufficiencyResult {
    sufficient: boolean;
    recommendWebEscalation: boolean;
    action: SufficiencyAction;
    guidance: string;
    score: number;
    threshold: number;
    reason: SufficiencyReason;
    signals: {
        top1Strength: number;
        spreadScore: number;
        clauseCoverage: number;
        channelHealth: number;
    };
}
/**
 * Split-conformal calibration over negative (insufficient) retrieval scores.
 * Returns the threshold upper-bounding false-sufficient rate by `alpha`.
 */
export declare function calibrateSufficiencyThreshold(negativeScores: number[], alpha?: number): number;
/**
 * Zero-LLM retrieval sufficiency gate inspired by Sufficient Context (arXiv:2411.06037)
 * and TARG (arXiv:2511.09803), scoring signals already computed by the pipeline.
 */
export declare function evaluateRetrievalSufficiency(input?: {
    candidates?: any[];
    useVectors?: boolean;
    degradedChannel?: RetrievalChannel | null;
    minClauseSim?: number | null;
    isMultiClause?: boolean;
    threshold?: number;
}): RetrievalSufficiencyResult;
export declare function selectCandidatesForFinalFilter(candidates?: any[], opts?: Record<string, any>): {
    required: boolean;
    reason: string;
    borderline: any[];
};
export declare const DUAL_END_MAX_POOL_SIZE = 6;
export type FilterSelectionMode = "dual_end" | "listwise";
export declare function shouldRunDualOrderFilter(candidates?: any[], opts?: Record<string, any>): {
    runFilter: boolean;
    dualOrder: boolean;
    thinkingLevel: string;
    selectionMode: FilterSelectionMode;
    reason: string;
};
export declare function sanitizeRankerText(rawText: any, maxLen?: number): string;
export declare function computeDeterministicShuffleOrder(length: number, seedStr?: string): number[];
/**
 * Returns deterministic, collision-free candidate IDs for a filter pool.
 * Preserves legacy `doc_id#part_idx` whenever unique in the pool, and appends
 * a compact URL slug / chapter suffix only when multiple entries share the same base ID
 * (e.g. multi-chapter compendiums whose `part_idx` resets per chapter under one `doc_id`).
 */
export declare function computeFilterCandidateIds(candidates?: any[]): string[];
export declare function buildFinalFilterPayload(query: string, borderline?: any[], opts?: Record<string, any>): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            best_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            worst_drop_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            reason: {
                type: string;
            };
            keep_ids?: undefined;
            drop_ids?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            best_ids?: undefined;
            worst_drop_ids?: undefined;
            keep_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            drop_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            reason: {
                type: string;
            };
        };
        required: string[];
    };
    candidateIds: string[];
    presentedIds: string[];
    presentationOrder: number[];
    selectionMode: FilterSelectionMode;
};
export declare function buildDualOrderFilterPayloads(query: string, borderline?: any[], opts?: Record<string, any>): {
    forward: {
        prompt: string;
        responseSchema: {
            type: string;
            properties: {
                best_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                worst_drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
                keep_ids?: undefined;
                drop_ids?: undefined;
            };
            required: string[];
        } | {
            type: string;
            properties: {
                best_ids?: undefined;
                worst_drop_ids?: undefined;
                keep_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
            };
            required: string[];
        };
        candidateIds: string[];
        presentedIds: string[];
        presentationOrder: number[];
        selectionMode: FilterSelectionMode;
    };
    reverse: {
        prompt: string;
        responseSchema: {
            type: string;
            properties: {
                best_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                worst_drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
                keep_ids?: undefined;
                drop_ids?: undefined;
            };
            required: string[];
        } | {
            type: string;
            properties: {
                best_ids?: undefined;
                worst_drop_ids?: undefined;
                keep_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
            };
            required: string[];
        };
        candidateIds: string[];
        presentedIds: string[];
        presentationOrder: number[];
        selectionMode: FilterSelectionMode;
    };
    dualEnd: {
        prompt: string;
        responseSchema: {
            type: string;
            properties: {
                best_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                worst_drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
                keep_ids?: undefined;
                drop_ids?: undefined;
            };
            required: string[];
        } | {
            type: string;
            properties: {
                best_ids?: undefined;
                worst_drop_ids?: undefined;
                keep_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
            };
            required: string[];
        };
        candidateIds: string[];
        presentedIds: string[];
        presentationOrder: number[];
        selectionMode: FilterSelectionMode;
    } | null;
    candidateIds: string[];
    forwardOrder: number[];
    reverseOrder: number[];
};
export declare function fuseDualOrderFilterVerdicts(candidates?: any[], forwardVerdict?: any, reverseVerdict?: any, opts?: Record<string, any>): any[];
export declare function applyFinalFilterVerdicts(candidates?: any[], parsedVerdict?: any): any[];
export declare const SEARCH_DECISIONS_MODEL = "gemini-decision-2";
/**
 * Build a batched zero-output-token Gemini Decision 2 request that evaluates each
 * borderline search/RAG candidate independently (eliminating listwise order bias).
 */
export declare function buildSearchRelevanceDecisionsPayload(query: string, borderline?: any[], opts?: Record<string, any>): {
    model: string;
    input: {
        type: string;
        text: string;
    }[];
    questions: Record<string, any>;
    candidateIds: string[];
    items: {
        keySuffix: string;
        candidateId: string;
        title: string;
        subject: string;
        snippet: string;
    }[];
};
/**
 * Fuse independent Gemini Decision 2 per-candidate relevance verdicts with existing RRF ordering.
 */
export declare function fuseSearchRelevanceDecisionsVerdicts(candidates?: any[], borderline?: any[], result?: any, opts?: Record<string, any>): {
    candidates: any[];
    used: boolean;
    kept: number;
    dropped: number;
    model?: undefined;
} | {
    candidates: any[];
    used: boolean;
    kept: number;
    dropped: number;
    model: string;
};
export declare function getBaseDocumentKey(item?: any): string;
export declare function getCandidateChapterKey(it?: any): string;
export declare function extractCandidateLexicalTokenSet(candidate: any): Set<string>;
export declare function computeTokenJaccard(a: Set<string>, b: Set<string>): number;
export interface AdaptiveCutoffOptions {
    minK?: number;
    maxK?: number;
    /** Minimum relative drop (s[i] - s[i+1]) / s[0] to trigger a sharp gap cutoff. */
    minRelativeDrop?: number;
    /** Minimum fraction of top score below which trailing items are treated as noise tail. */
    noiseFloorRatio?: number;
    /** Minimum normalized convex chord distance (0..1) for elbow/knee cutoff. */
    minElbowDistance?: number;
}
export interface AdaptiveCutoffResult {
    k: number;
    reason: "full_pool" | "noise_floor" | "gap_drop" | "elbow_knee";
    dropRatio: number;
    elbowDistance: number;
}
/**
 * Query-adaptive top-k cutoff via noise-floor, steep gap-drop, and convex elbow/knee detection
 * (CAR arXiv:2511.14769 / TAA-k arXiv:2606.11907). Pure O(N), zero extra LLM calls.
 */
export declare function selectAdaptiveCutoff(sortedScores?: number[], opts?: AdaptiveCutoffOptions): AdaptiveCutoffResult;
export declare function selectDiverseCandidates(candidates?: any[], opts?: Record<string, any>): any[];
export declare function summarizeDiversityMetrics(items?: any[]): {
    total: number;
    uniqueBuckets: number;
    diversityRatio: number;
    docTypes: Record<string, number>;
    granularities: Record<string, number>;
    outcomes: Record<string, number>;
};
//# sourceMappingURL=rerank-filter.d.ts.map