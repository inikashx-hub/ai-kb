import { type KnowledgeTracingState, type KtQueryProfile } from "../data/search/knowledge-tracing.js";
import { type SearchHit, type TemporalWebSearchPolicy, type WebAuthorityTier } from "./web-search-normalize.js";
import type { ColPaliPagePatch } from "./web-search-layout.js";
export interface WebMarkdownChunk {
    chunkId: string;
    idx: number;
    heading: string;
    title: string;
    url: string;
    text: string;
    rawChars: number;
    isTable?: boolean;
    tableId?: string;
    tableHeaders?: string[];
    pageRange?: string;
    isChartRegion?: boolean;
    chartId?: string;
}
export interface EvidencePruningStats {
    chunksEvaluated: number;
    rawChars: number;
    prunedChars: number;
    tokenReductionPct: number;
    lateInteractionUsed: boolean;
    sentencesEvaluated?: number;
    sentencesKept?: number;
    dedupedSpans?: number;
    prefixCacheOrder?: boolean;
}
export declare function normalizeUnitVec(vec: unknown): number[];
export declare function isBoilerplateWebBlock(blockText?: string): boolean;
export declare function chunkWebMarkdownBlocks(mdText?: string, { title, url, maxBlocks, targetChunkChars, }?: {
    title?: string;
    url?: string;
    maxBlocks?: number;
    targetChunkChars?: number;
}): WebMarkdownChunk[];
/**
 * EXIT (arXiv:2412.12559) + Provence (arXiv:2501.16214) + RAGBoost (arXiv:2511.07117)
 * Context-aware sentence-level extractive pruning with adaptive thresholding,
 * immediate dependency-anchor retention, and fingerprint deduplication.
 */
export declare function pruneChunkContextAwareSentences(chunkText?: string, { heading, origTokens, synTokens, rawQLow, budget, seenSentenceFingerprints, }?: {
    heading?: string;
    origTokens?: string[];
    synTokens?: string[];
    rawQLow?: string;
    budget?: number;
    seenSentenceFingerprints?: Set<string>;
}): {
    prunedBlock: string;
    sentencesEvaluated: number;
    sentencesKept: number;
    dedupedSpans: number;
};
export declare function prunePassageWithHybridEvidence({ fullMarkdown, url, title, focusQuery, maxChars, queryVecs, clauseWeights, chunkVecsById, colpaliPatches, patchVecsById, nowMs, publishedAt, recencyHalfLifeDays, recencyBoost, }?: {
    fullMarkdown?: string;
    url?: string;
    title?: string;
    focusQuery?: string;
    maxChars?: number;
    queryVecs?: number[][];
    clauseWeights?: number[];
    chunkVecsById?: Map<string, number[]> | Record<string, number[]>;
    colpaliPatches?: ColPaliPagePatch[];
    patchVecsById?: Map<string, number[]> | Record<string, number[]>;
    nowMs?: number;
    publishedAt?: string;
    recencyHalfLifeDays?: number;
    recencyBoost?: number;
}): {
    prunedText: string;
    selectedChunks: WebMarkdownChunk[];
    chunksEvaluated: number;
    rawChars: number;
    prunedChars: number;
    tokenReductionPct: number;
    usedLateInteraction: boolean;
    bestBm25: number;
    bestChamfer: number;
    chunkDocVecs: number[][];
    sentencesEvaluated: number;
    sentencesKept: number;
    dedupedSpans: number;
    prefixCacheOrder: boolean;
};
/**
 * AuthGR-inspired (ACL 2026 Industry) heuristic source-authority & anti-SEO-spam scorer.
 */
export declare function computeWebSourceAuthoritySignal({ url, domain, rawTitle, rawSnippet, rawPassage, focusedPassage, }?: {
    url?: string;
    domain?: string;
    rawTitle?: string;
    rawSnippet?: string;
    rawPassage?: string;
    focusedPassage?: string;
}): {
    authorityScore: number;
    tier: WebAuthorityTier;
    bmBoost: number;
    riskBump: number;
    reasons: string[];
};
export declare function computeWebCandidateRiskSignals({ url, domain, rawTitle, rawSnippet, safeTitle, safeSnippet, rawPassage, focusedPassage, bmScore, query, }?: {
    url?: string;
    domain?: string;
    rawTitle?: string;
    rawSnippet?: string;
    safeTitle?: string;
    safeSnippet?: string;
    rawPassage?: string;
    focusedPassage?: string;
    bmScore?: number;
    query?: string;
}): {
    injectionFlagged: boolean;
    seoSpamFlagged: boolean;
    thinContentFlagged: boolean;
    authorityScore: number;
    authorityTier: WebAuthorityTier;
    authorityBoost: number;
    riskBump: number;
    reasons: string[];
};
export declare function rerankAndPruneWebHits({ query, hits, prefetchedPassagesByUrl, temporalPolicy, queryVecs, clauseWeights, docVecsByUrl, chunkVecsByUrl, exam, exams, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, knowledgeTracing, maxHits, nowMs, }?: {
    query?: string;
    hits?: SearchHit[];
    prefetchedPassagesByUrl?: Map<string, {
        title?: string;
        passageText?: string;
        publishedAt?: string;
    }> | Record<string, any>;
    temporalPolicy?: TemporalWebSearchPolicy | null;
    queryVecs?: number[][];
    clauseWeights?: number[];
    docVecsByUrl?: Map<string, number[][]> | Record<string, number[][]>;
    chunkVecsByUrl?: Map<string, Record<string, number[]> | Map<string, number[]>> | Record<string, any>;
    exam?: string;
    exams?: string[];
    stage?: string;
    stages?: string[];
    stageMask?: number;
    syllabusNode?: string;
    syllabusNodes?: string[];
    syllabusMask?: number;
    curriculumStrict?: boolean;
    knowledgeTracing?: KnowledgeTracingState | KtQueryProfile | null;
    maxHits?: number;
    nowMs?: number;
}): {
    hits: SearchHit[];
    candidates: any[];
    temporalPolicy: TemporalWebSearchPolicy;
    evidencePruning: EvidencePruningStats;
    curriculumPrunedCount?: number;
    knowledgeTracing?: {
        matched: boolean;
        primaryTopic: string;
        recommendedMode: "fast" | "balanced" | "deep";
        boostedHitsCount: number;
        maxBoostFactor: number;
        hasHighConfMistake: boolean;
        prerequisitePenalty: number;
        triggeredByPrereqs: string[];
        reason: string;
    };
};
export declare function buildWebFilterCandidatePool(rerankedCandidates?: any[], maxPool?: number, opts?: {
    adaptiveK?: boolean;
    minPool?: number;
    minRelativeDrop?: number;
    noiseFloorRatio?: number;
    minElbowDistance?: number;
}): any[];
export declare function applyWebAmbiguityFilterResults({ rerankedCandidates, rerankedHits, parsedVerdict, query, maxPool, maxHits, adaptiveK, minPool, }: {
    rerankedCandidates: any[];
    rerankedHits: SearchHit[];
    parsedVerdict: any;
    query?: string;
    maxPool?: number;
    maxHits?: number;
    adaptiveK?: boolean;
    minPool?: number;
}): {
    hits: SearchHit[];
    candidates: any[];
    poolSize: number;
    keptCount: number;
    droppedCount: number;
    droppedUrls: string[];
    debiasedConsensus: boolean;
    reason: string;
};
export declare function assessWebSearchSaturation(rerankedCandidates?: any[], { query, filterApplied, droppedCount, }?: {
    query?: string;
    filterApplied?: boolean;
    droppedCount?: number;
}): {
    saturationStatus: "sufficient" | "refine_needed";
    reason: string;
    filterDecision: {
        required: boolean;
        dualOrder: boolean;
        thinkingLevel: string;
        selectionMode?: "dual_end" | "listwise";
        reason: string;
    };
    borderlineIds: string[];
    earlyTermination: {
        shouldTerminate: boolean;
        reason: string;
        headroom: number;
        saturationRatio: number;
        upperRatio: number;
    };
    missingClauses: string[];
    missingEntities: string[];
    clauseCoverage: number;
};
//# sourceMappingURL=web-search-evidence.d.ts.map