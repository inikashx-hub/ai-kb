import { type CurriculumGateSummary, type KbCatalogPrfAnchorResult, type LocalKbSearchHit, type SearchHit, type SemanticCiteClass, type TemporalWebSearchPolicy, type WebAmbiguityFilterSummary, type WebClaimVerdict, type WebClaimVerdictStatus, type WebEvidenceSpan, type WebInjectionGuardSummary, type WebLiragEvidenceTuple, type WebPromptPrfContextSummary, type WebPromptPrfFeatures, type WebResidualSearchSummary, type WebSearchMode, type WebSearchProvider, type WebSearchScope, type WebSpanEntailmentStatus, type WebStaticityTier, type WebVerifySummaryStats } from "./web-search-normalize.js";
import { type EvidencePruningStats } from "./web-search-evidence.js";
import type { ColPaliPagePatch, ExtractedTable, LayoutGraphSummary } from "./web-search-layout.js";
import { type BiTemporalSupersessionEdge } from "./web-search-ingest.js";
export declare function detectWebSourceContradictions(hits?: SearchHit[], prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
    publishedAt?: string;
}> | Record<string, any>, query?: string): any[];
export declare function normalizeSemanticCiteVerdict(raw?: string): {
    verdict: WebClaimVerdictStatus;
    semanticCiteClass: SemanticCiteClass;
};
export declare const WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA: {
    type: string;
    properties: {
        verdicts: {
            type: string;
            items: {
                type: string;
                properties: {
                    claim: {
                        type: string;
                    };
                    verdict: {
                        type: string;
                        enum: string[];
                    };
                    confidence: {
                        type: string;
                    };
                    rationale: {
                        type: string;
                    };
                    evidenceQuote: {
                        type: string;
                    };
                    sourceIndices: {
                        type: string;
                        items: {
                            type: string;
                        };
                    };
                };
                required: string[];
            };
        };
    };
    required: string[];
};
export declare function buildWebClaimVerificationPrompt({ claims, evidenceEntries, todayIso, }: {
    claims: string[];
    evidenceEntries: Array<{
        citeKey?: string;
        url?: string;
        title?: string;
        publishedDate?: string;
        passageText?: string;
    }>;
    todayIso?: string;
}): string;
export declare function selectRelevantCachedPassagesForClaims(claims?: string[], cachedEntries?: Array<{
    url?: string;
    finalUrl?: string;
    title?: string;
    fullMarkdown?: string;
    publishedDate?: string;
}>, { maxPassages }?: {
    maxPassages?: number;
}): any[];
/**
 * Step 6 — Verbatim Span-Entailment Evaluator (Beyond Hallucinated References / HalluCitation).
 * Verifies claim entailment directly against the exact cited `quoteSpan` rather than whole-page topic overlap.
 */
export declare function evaluateSpanEntailment({ claim, quoteSpan, title, url, }: {
    claim: string;
    quoteSpan: string;
    title?: string;
    url?: string;
}): {
    status: WebSpanEntailmentStatus;
    score: number;
    spanMatchedCount: number;
    claimTokenCount: number;
    predicateMatchedCount: number;
    predicateTokenCount: number;
    scalarMatchedCount: number;
    scalarCount: number;
    scalarConflict: boolean;
    topicOnlyMismatch: boolean;
    reason: string;
};
export declare function auditClaimsAgainstEvidence({ claims, hits, passageMap, conflicts, llmVerdicts, }: {
    claims: string[];
    hits?: SearchHit[];
    passageMap?: Map<string, {
        title?: string;
        passageText?: string;
        publishedAt?: string;
        publishedDate?: string;
    }> | Record<string, any>;
    conflicts?: any[];
    llmVerdicts?: any[];
}): {
    verdicts: WebClaimVerdict[];
    summaryStats: WebVerifySummaryStats;
};
export declare function formatRealtimeSearchMcpResult({ query, mode, scope, scopeReason, recencyDays, domains, backend, answerSummary, hits, localHits, warnings, subQueries, prefetchedUrls, conflicts, saturationStatus, saturationReason, ambiguityFilter, residualSearch, promptPrfContext, kbPrfContext, prfByUrl, temporalPolicy, evidencePruning, curriculumGate, knowledgeTracing, allowLoopbackForTest, blockedUrlsCount, }: {
    query: string;
    mode: WebSearchMode;
    scope?: WebSearchScope;
    scopeReason?: string;
    recencyDays?: number;
    domains?: string[];
    backend: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    localHits?: LocalKbSearchHit[];
    warnings?: string[];
    subQueries?: string[];
    prefetchedUrls?: string[];
    conflicts?: any[];
    saturationStatus?: "sufficient" | "refine_needed";
    saturationReason?: string;
    ambiguityFilter?: WebAmbiguityFilterSummary;
    residualSearch?: WebResidualSearchSummary;
    promptPrfContext?: WebPromptPrfContextSummary | null;
    kbPrfContext?: KbCatalogPrfAnchorResult | null;
    prfByUrl?: Map<string, WebPromptPrfFeatures> | Record<string, WebPromptPrfFeatures>;
    temporalPolicy?: TemporalWebSearchPolicy;
    evidencePruning?: EvidencePruningStats;
    curriculumGate?: CurriculumGateSummary | null;
    knowledgeTracing?: {
        matched: boolean;
        primaryTopic?: string;
        recommendedMode?: WebSearchMode;
        boostedHitsCount?: number;
        maxBoostFactor?: number;
        hasHighConfMistake?: boolean;
        prerequisitePenalty?: number;
        triggeredByPrereqs?: string[];
        reason?: string;
        qbatEscalated?: boolean;
    } | null;
    allowLoopbackForTest?: boolean;
    blockedUrlsCount?: number;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        query: string;
        mode: WebSearchMode;
        scope: WebSearchScope;
        scopeReason?: string | undefined;
        recencyDays: number;
        domains: string[];
        backend: WebSearchProvider;
        answerSummary: string;
        hits: SearchHit[];
        localHits?: LocalKbSearchHit[] | undefined;
        unifiedHits?: import("./web-search-normalize.js").UnifiedSearchHit[] | undefined;
        evidenceChains: WebLiragEvidenceTuple[];
        warnings: string[];
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: import("./web-search-normalize.js").WebFidesTypedPayload;
        kbPrfContext?: KbCatalogPrfAnchorResult | undefined;
        promptPrfContext?: WebPromptPrfContextSummary | undefined;
        subQueries?: string[] | undefined;
        prefetchedUrls?: string[] | undefined;
        conflicts?: any[] | undefined;
        saturationStatus?: "refine_needed" | "sufficient" | undefined;
        saturationReason?: string | undefined;
        ambiguityFilter?: WebAmbiguityFilterSummary | undefined;
        residualSearch?: WebResidualSearchSummary | undefined;
        temporalPolicy?: TemporalWebSearchPolicy | undefined;
        evidencePruning?: EvidencePruningStats | undefined;
        curriculumGate?: CurriculumGateSummary | undefined;
        knowledgeTracing?: {
            matched: boolean;
            primaryTopic?: string;
            recommendedMode?: WebSearchMode;
            boostedHitsCount?: number;
            maxBoostFactor?: number;
            hasHighConfMistake?: boolean;
            prerequisitePenalty?: number;
            triggeredByPrereqs?: string[];
            reason?: string;
            qbatEscalated?: boolean;
        } | undefined;
    };
};
export declare function formatPassageMcpResult({ url, finalUrl, title, focusQuery, maxChars, passageText, fullLength, mode, viaShadowApi, shadowRouteId, learnedShadowRoutes, staticityTier, ttlMs, chunksEvaluated, tokenReductionPct, sentencesKept, dedupedSpans, rawInjectionScan, usedLateInteraction, publishedDate, prfFeatures, tables, layoutGraphSummary, colpaliPatches, allowLoopbackForTest, }: {
    url: string;
    finalUrl?: string;
    title?: string;
    focusQuery?: string;
    maxChars?: number;
    passageText?: string;
    fullLength?: number;
    mode?: string;
    viaShadowApi?: boolean;
    shadowRouteId?: string;
    learnedShadowRoutes?: Array<{
        routeId?: string;
        endpointUrl?: string;
        method?: string;
        schemaKeys?: string[];
    }>;
    staticityTier?: WebStaticityTier;
    ttlMs?: number;
    chunksEvaluated?: number;
    tokenReductionPct?: number;
    sentencesKept?: number;
    dedupedSpans?: number;
    rawInjectionScan?: {
        flagged: boolean;
        risk: "none" | "medium" | "high";
        reasons: string[];
        neutralizedCount: number;
    };
    usedLateInteraction?: boolean;
    publishedDate?: string;
    prfFeatures?: WebPromptPrfFeatures | null;
    tables?: ExtractedTable[];
    layoutGraphSummary?: LayoutGraphSummary;
    colpaliPatches?: ColPaliPagePatch[];
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        citeKey: string;
        url: string;
        finalUrl: string;
        canonicalUrl: string;
        publishedDate?: string | undefined;
        title: string;
        focusQuery: string;
        maxChars: number;
        mode: string;
        viaShadowApi: boolean;
        staticityTier: WebStaticityTier;
        ttlMs: number;
        chunksEvaluated?: number | undefined;
        tokenReductionPct?: number | undefined;
        sentencesKept?: number | undefined;
        dedupedSpans?: number | undefined;
        usedLateInteraction?: true | undefined;
        shadowRouteId?: string | undefined;
        learnedShadowRoutes?: {
            routeId?: string;
            endpointUrl?: string;
            method?: string;
            schemaKeys?: string[];
        }[] | undefined;
        learnedShadowRoutesCount?: number | undefined;
        tables?: {
            tableId: string;
            headers: string[];
            rowCount: number;
            colCount: number;
            pageStart: number | undefined;
            pageEnd: number | undefined;
            caption?: string | undefined;
            sectionHeading?: string | undefined;
            consolidatedFromPages?: number[] | undefined;
            cellProvenanceCount: number;
        }[] | undefined;
        layoutGraphSummary?: LayoutGraphSummary | undefined;
        colpaliPatches?: ColPaliPagePatch[] | undefined;
        fullLength: number;
        excerptLength: number;
        fingerprint: string;
        contentFingerprint: string;
        quoteSpan: string;
        quoteOffset: number;
        quoteLength: number;
        quoteFingerprint: string;
        prfFeatures?: WebPromptPrfFeatures | undefined;
        passageText: string;
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: import("./web-search-normalize.js").WebFidesTypedPayload;
    };
};
export declare function formatVerifyClaimsMcpResult({ verdicts, hits, backend, referenceReadErrors, conflicts, summaryStats, usedCachedChunksCount, kbPromotion, allowLoopbackForTest, }: {
    verdicts: Array<{
        claim: string;
        verdict: WebClaimVerdictStatus;
        semanticCiteClass?: SemanticCiteClass;
        confidence: number;
        rationale: string;
        citeKeys: string[];
        evidenceSpans?: WebEvidenceSpan[];
        spanEntailmentStatus?: WebSpanEntailmentStatus;
        phantomCitationBlocked?: boolean;
    }>;
    hits: SearchHit[];
    backend: WebSearchProvider | "cached_chunks";
    referenceReadErrors?: Array<{
        url: string;
        reason: string;
    }>;
    conflicts?: Array<{
        topicLabel?: string;
        recencyNote?: string;
        newerYear?: number | string;
        newerCiteKey?: string;
        [key: string]: unknown;
    }>;
    summaryStats?: WebVerifySummaryStats;
    usedCachedChunksCount?: number;
    kbPromotion?: {
        ok?: boolean;
        promotedCount?: number;
        rejectedCount?: number;
        skippedCount?: number;
        epoch?: number;
        withMuveraFdeCount?: number;
        withLshCount?: number;
        consolidated?: boolean;
        slabVersion?: number;
        pendingDeltaCount?: number;
    } | null;
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        backend: "cached_chunks" | WebSearchProvider;
        verdicts: WebClaimVerdict[];
        summaryStats: WebVerifySummaryStats;
        hits: SearchHit[];
        referenceReadErrors: {
            url: string;
            reason: string;
        }[];
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: import("./web-search-normalize.js").WebFidesTypedPayload;
        conflicts?: {
            topicLabel?: string;
            recencyNote?: string;
            newerYear?: number | string;
            newerCiteKey?: string;
        }[] | undefined;
        usedCachedChunksCount?: number | undefined;
        kbPromotion?: {
            ok?: boolean;
            promotedCount?: number;
            rejectedCount?: number;
            skippedCount?: number;
            epoch?: number;
            withMuveraFdeCount?: number;
            withLshCount?: number;
            consolidated?: boolean;
            slabVersion?: number;
            pendingDeltaCount?: number;
        } | undefined;
    };
};
export declare function formatWatchDeltaMcpResult({ target, sinceIso, recencyDays, isUrl, backend, summary, fingerprint, hits, warnings, conflicts, supersessions, cacheInvalidation, refreshQueue, allowLoopbackForTest, }: {
    target: string;
    sinceIso?: string;
    recencyDays?: number;
    isUrl?: boolean;
    backend: WebSearchProvider;
    summary: string;
    fingerprint?: string;
    hits?: SearchHit[];
    warnings?: string[];
    conflicts?: Array<{
        topicLabel?: string;
        recencyNote?: string;
        newerYear?: number | string;
        newerCiteKey?: string;
        supersessionEdge?: Partial<BiTemporalSupersessionEdge>;
        [key: string]: unknown;
    }>;
    supersessions?: {
        edges?: BiTemporalSupersessionEdge[];
        epoch?: number;
        invalidatedCount?: number;
        upsertedCount?: number;
        totalFacts?: number;
        currentFacts?: number;
        supersededFacts?: number;
        [key: string]: unknown;
    } | null;
    cacheInvalidation?: {
        searchEntriesInvalidated?: number;
        passageEntriesInvalidated?: number;
    } | null;
    refreshQueue?: Array<{
        topicKey: string;
        topic: string;
        refreshPriority: number;
        recommendedQuery: string;
        recommendedMode: WebSearchMode;
        recencyDays: number;
        hasHighConfMistake: boolean;
        reasons: string[];
    }>;
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        target: string;
        sinceIso: string;
        recencyDays: number;
        isUrl: boolean;
        backend: WebSearchProvider;
        fingerprint: string;
        summary: string;
        hits: SearchHit[];
        warnings: string[];
        conflicts?: {
            [key: string]: unknown;
            topicLabel?: string;
            recencyNote?: string;
            newerYear?: number | string;
            newerCiteKey?: string;
            supersessionEdge?: Partial<BiTemporalSupersessionEdge>;
        }[] | undefined;
        supersessions?: {
            [key: string]: unknown;
            edges?: BiTemporalSupersessionEdge[];
            epoch?: number;
            invalidatedCount?: number;
            upsertedCount?: number;
            totalFacts?: number;
            currentFacts?: number;
            supersededFacts?: number;
        } | undefined;
        cacheInvalidation?: {
            searchEntriesInvalidated?: number;
            passageEntriesInvalidated?: number;
        } | undefined;
        refreshQueue?: {
            topicKey: string;
            topic: string;
            refreshPriority: number;
            recommendedQuery: string;
            recommendedMode: WebSearchMode;
            recencyDays: number;
            hasHighConfMistake: boolean;
            reasons: string[];
        }[] | undefined;
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: import("./web-search-normalize.js").WebFidesTypedPayload;
    };
};
//# sourceMappingURL=web-search-verify.d.ts.map