import { type BankingSyllabusMeta, type BankingSyllabusStage, type BankingSyllabusSubject, type SearchHit, type SemanticCiteClass, type UnifiedSearchHit, type WebAuthorityTier, type WebClaimVerdict, type WebClaimVerdictStatus, type WebSearchProvider } from "./web-search-normalize.js";
export declare const LIVE_BANKING_WEB_SHARD_ID = "live-banking-web";
export declare const LIVE_BANKING_WEB_SHARD_KEY = "__general__::live-banking-web";
export declare const LIVE_BANKING_WEB_SHARD_PATH = "_ai_bundles/idx/sbi-po/live-banking-web.json";
export declare const LIVE_BANKING_WEB_SHARD_TITLE = "Live SBI PO Banking & Regulatory Web Index";
export interface BankingIndexShardItem {
    url: string;
    doc_id: string;
    session: string;
    kind: "web_circular" | "web_authority";
    doc_type: "l1_circular" | "l2_digest";
    granularity: "L1" | "L2";
    exam: "sbi-po";
    exam_mask?: number;
    subject: BankingSyllabusSubject;
    source_subject: BankingSyllabusSubject;
    stage: BankingSyllabusStage;
    stages: BankingSyllabusStage[];
    stage_mask: number;
    syllabus_nodes: string[];
    syllabus_mask: number;
    topic_key: string;
    title: string;
    is_kb_pattern: boolean;
    part_idx: number;
    total_parts: number;
    turn_range: string;
    date: string;
    effective_date?: string;
    circular_id?: string;
    provider: WebSearchProvider;
    domain: string;
    authority_tier: WebAuthorityTier;
    authority_score: number;
    fingerprint: string;
    kb: number;
    concepts: string[];
    subtypes: string[];
    hooks: string[];
    shifts: string[];
    outcome: string;
    archetypes: string[];
    questions: string[];
    numbers: string[];
    keywords: string[];
    body_tf: string;
    tok_len: number;
    sections: string[];
    summary: string;
    related: string[];
    syllabus_meta: BankingSyllabusMeta;
    delta_layer?: "web_verified_delta" | "authority_prefetched";
    base_concept_key?: string;
    base_topic_key?: string;
    base_title?: string;
    base_match_score?: number;
    verification_status?: WebClaimVerdictStatus;
    semantic_cite_class?: SemanticCiteClass;
    verification_confidence?: number;
    verified_claims?: string[];
    verified_at?: string;
    evidence_quote_span?: string;
    evidence_fingerprint?: string;
    source_backend?: string;
    vec?: number[];
    vec_dim?: number;
    muvera_fde?: {
        sf: string;
        k: number;
        dim: number;
    };
    lsh_signature?: string;
    lsh_buckets?: number[];
    valid_from?: string;
    valid_to?: string | null;
    ingested_at?: string;
    supersedes_id?: string;
    superseded_by_id?: string;
    fact_key?: string;
    fact_value?: string;
    fact_unit?: string;
    is_current?: boolean;
    temporal_status?: "current" | "superseded" | "historical";
    prfFeatures?: {
        entities: string[];
    };
}
export interface BankingIndexStateEntry {
    docId: string;
    fingerprint: string;
    date: string;
    effectiveDate?: string;
    subject: BankingSyllabusSubject;
    stage?: BankingSyllabusStage;
    stageMask?: number;
    syllabusNodes?: string[];
    syllabusMask?: number;
    keywords: string[];
    authorityTier: WebAuthorityTier;
    verified?: boolean;
    hasEmbedding?: boolean;
    hasMuveraFde?: boolean;
    hasLsh?: boolean;
}
export interface BankingIndexExistingState {
    entriesByDocId?: Record<string, BankingIndexStateEntry>;
}
export interface BankingIndexIngestOptions {
    query?: string;
    nowIso?: string;
    reason?: string;
    requireOfficialFeedOrPrimary?: boolean;
    allowStandardWithSyllabusMeta?: boolean;
    fullTextByUrl?: Record<string, string>;
    maxTerms?: number;
}
export interface BankingIndexRejectedEntry {
    url: string;
    title: string;
    reason: string;
}
export interface BankingIndexSkippedEntry {
    docId: string;
    url: string;
    reason: "unchanged_fingerprint" | "older_revision" | "duplicate_in_batch";
}
export interface BankingIndexGeneralShardDescriptor {
    shard_key: string;
    shard_id: string;
    title: string;
    exams: string[];
    exam_mask: number;
    subjects: string[];
    stages: string[];
    stage_mask: number;
    syllabus_nodes: string[];
    syllabus_mask: number;
    min_date?: string;
    max_date?: string;
    idx_path: string;
    vecs_path: null;
    units_count: number;
    keywords: string[];
    delta_layer?: "web_verified_delta";
    verified_units_count?: number;
    embedded_units_count?: number;
    muvera_fde_count?: number;
    lsh_bucket_count?: number;
    slab_version?: number;
    consolidated_at?: string;
}
export interface BankingIndexIngestPlan {
    idxPath: string;
    shardId: string;
    upserts: BankingIndexShardItem[];
    skipped: BankingIndexSkippedEntry[];
    rejected: BankingIndexRejectedEntry[];
    nextEntriesByDocId: Record<string, BankingIndexStateEntry>;
    shardDescriptor: BankingIndexGeneralShardDescriptor;
    reason: string;
}
export type IngestibleWebHit = Partial<SearchHit> & Partial<Pick<UnifiedSearchHit, "sourceKind">> & {
    url?: string;
    title?: string;
    snippet?: string;
    promptPrfEntities?: string[];
    prfFeatures?: {
        entities?: string[];
    };
};
export declare function extractBankingNumbers(text?: string, limit?: number): string[];
export declare function computeCompactBodyTf(text?: string, maxTerms?: number): {
    bodyTf: string;
    tokLen: number;
    keywords: string[];
    numbers: string[];
};
export declare function resolveHitSyllabusMeta(hit: IngestibleWebHit, query?: string): BankingSyllabusMeta | undefined;
export declare function inferBankingAuthorityTier(hit: IngestibleWebHit, syllabusMeta?: BankingSyllabusMeta): WebAuthorityTier;
export declare function buildBankingIndexDocKey(hit: IngestibleWebHit, syllabusMeta?: BankingSyllabusMeta): string;
export declare function checkBankingIndexEligibility(hit: IngestibleWebHit, options?: BankingIndexIngestOptions): {
    eligible: true;
    syllabusMeta: BankingSyllabusMeta;
    authorityTier: WebAuthorityTier;
} | {
    eligible: false;
    reason: string;
};
export declare function buildBankingIndexShardItem(hit: IngestibleWebHit, syllabusMeta: BankingSyllabusMeta, authorityTier: WebAuthorityTier, options?: BankingIndexIngestOptions): BankingIndexShardItem;
export declare function buildLiveBankingGeneralShardDescriptor(entriesByDocId?: Record<string, BankingIndexStateEntry>): BankingIndexGeneralShardDescriptor;
export declare function planBankingIndexDelta(hits?: IngestibleWebHit[], existingState?: BankingIndexExistingState, options?: BankingIndexIngestOptions): BankingIndexIngestPlan;
export interface MuveraProjectionTableLike {
    dim: number;
    reps: number;
    ksim: number;
    proj: number;
    nBuckets: number;
    fdeDim: number;
    hMats: Float32Array[][];
    sVecs: Float32Array[];
    pMaps: Uint8Array[];
    meanVec?: Float32Array | null;
}
export interface CatalogTopicLite {
    topic_key?: string;
    title?: string;
    exam?: string;
    subject?: string;
    stage?: string;
    stages?: string[];
    syllabus_nodes?: string[];
    keywords?: string[];
    concepts?: string[];
}
export interface WebPromotionPolicy {
    minAuthorityScore: number;
    minConfidence: number;
    allowedVerdicts: WebClaimVerdictStatus[];
    requireSemanticCiteVerdict: boolean;
    allowOfficialAuthorityPrefetch: boolean;
    consolidateDeltaThreshold: number;
    consolidateDocThreshold: number;
    maxPromotedPerCall: number;
    muveraSparseTopK: number;
}
export declare const DEFAULT_PROMOTION_POLICY: WebPromotionPolicy;
export interface HyperplaneLshSignature {
    signature: string;
    buckets: number[];
    reps: number;
    ksim: number;
}
export interface MuveraDeltaProjection {
    unitVec: number[];
    vecDim: number;
    muveraFde: {
        sf: string;
        k: number;
        dim: number;
    } | null;
    lsh: HyperplaneLshSignature;
}
export interface BaseSyllabusConceptLink {
    baseConceptKey: string;
    baseTopicKey: string;
    baseTitle: string;
    matchScore: number;
    matchedTerms: string[];
}
export interface VerifiedPromotionRejectedEntry {
    url: string;
    title: string;
    reason: string;
    verdict?: string;
    authorityScore?: number;
}
export interface VerifiedPromotionSummary {
    ok: boolean;
    idxPath: string;
    shardId: string;
    epoch: number;
    promotedCount: number;
    skippedCount: number;
    rejectedCount: number;
    rejectionReasons: Record<string, number>;
    withEmbeddingsCount: number;
    withMuveraFdeCount: number;
    withLshCount: number;
    baseConceptsLinked: string[];
    pendingDeltaCount: number;
    consolidated: boolean;
    consolidationReason?: string;
    slabVersion?: number;
}
export interface VerifiedWebPromotionPlan {
    idxPath: string;
    shardId: string;
    upserts: BankingIndexShardItem[];
    skipped: BankingIndexSkippedEntry[];
    rejected: VerifiedPromotionRejectedEntry[];
    nextEntriesByDocId: Record<string, BankingIndexStateEntry>;
    shardDescriptor: BankingIndexGeneralShardDescriptor;
    residualLinks: Array<{
        docId: string;
        baseTopicKey: string;
        baseConceptKey: string;
        matchScore: number;
        lshSignature: string;
    }>;
    withEmbeddingsCount: number;
    withMuveraFdeCount: number;
    withLshCount: number;
    reason: string;
}
export interface ConsolidatedDeltaSlabSummary {
    slabVersion: number;
    consolidatedAt: string;
    docCount: number;
    verifiedDocCount: number;
    mrlDim: number;
    embeddedCount: number;
    muveraFdeCount: number;
    lshBucketCount: number;
    lshBuckets: Record<string, string[]>;
    residualTree: Record<string, {
        baseConceptKey: string;
        docIds: string[];
        updatedAt: string;
    }>;
    pcaSummary: {
        hasCentroid: boolean;
        dim: number;
        sampleCount: number;
        meanNorm: number;
        residualVariance: number;
        centroidPreview: number[];
    };
    shardDescriptor: BankingIndexGeneralShardDescriptor;
}
export interface PlanVerifiedPromotionInput {
    verdicts?: Array<Partial<WebClaimVerdict> & {
        url?: string;
    }>;
    hits?: IngestibleWebHit[];
    fullTextByUrl?: Record<string, string>;
    vecsByUrl?: Record<string, ArrayLike<number> | null | undefined>;
    fdeTables?: MuveraProjectionTableLike | null;
    catalogTopics?: CatalogTopicLite[];
    existingEntriesByDocId?: Record<string, BankingIndexStateEntry>;
    conflictedUrls?: string[];
    query?: string;
    backend?: string;
    reason?: string;
    nowIso?: string;
    nowMs?: number;
    promptPrfEntities?: string[];
    policy?: Partial<WebPromotionPolicy>;
}
/**
 * EraRAG (arXiv:2506.20963) hyperplane-LSH signature built directly over
 * the shared MUVERA projection tables' random hyperplanes (`hMats`).
 */
export declare function computeHyperplaneLshSignature(vec: ArrayLike<number> | null | undefined, tables: MuveraProjectionTableLike | null | undefined): HyperplaneLshSignature | null;
/**
 * Reuses existing MUVERA projection tables to produce:
 * - normalized MRL-256 unit vector (for Stage-2 Chamfer / `_liveVecsByDocKey`)
 * - succinct Elias-Fano sparse MUVERA FDE (`sf`)
 * - EraRAG hyperplane-LSH signature + per-rep bucket codes
 */
export declare function projectVecToMuveraDelta(rawVec: ArrayLike<number> | null | undefined, tables: MuveraProjectionTableLike | null | undefined, sparseTopK?: number): MuveraDeltaProjection | null;
/**
 * DeltaMem (arXiv:2606.03083) residual concept anchor: links a verified web delta
 * to the closest existing base syllabus concept/topic inside the KB catalog.
 */
export declare function findBaseSyllabusConceptForHit(hit: IngestibleWebHit, syllabusMeta: BankingSyllabusMeta, catalogTopics?: CatalogTopicLite[]): BaseSyllabusConceptLink;
export declare function resolveHitAuthGrScore(hit: IngestibleWebHit, authorityTier: WebAuthorityTier): number;
export declare function shouldConsolidateWebDeltas({ pendingDeltaCount, indexedCount, policy, }: {
    pendingDeltaCount?: number;
    indexedCount?: number;
    policy?: Partial<WebPromotionPolicy>;
}): {
    shouldConsolidate: boolean;
    reason: string;
};
/**
 * Evaluates verified web claims/hits against SemanticCite verdict + AuthGR
 * authority score thresholds, then attaches DeltaMem base-concept links,
 * EraRAG hyperplane-LSH signatures, and MUVERA sparse FDEs for PermArt MVCC write-back.
 */
export declare function planVerifiedWebPassagePromotion(input?: PlanVerifiedPromotionInput): VerifiedWebPromotionPlan;
/**
 * Periodically compacts PermArt MVCC delta items into a consolidated
 * EraRAG hyperplane-LSH + DeltaMem residual-tree + PCA-centered MRL-256 slab.
 */
export declare function buildConsolidatedDeltaSlab({ items, existingEntriesByDocId, prevSlabVersion, nowMs, }: {
    items: BankingIndexShardItem[];
    existingEntriesByDocId?: Record<string, BankingIndexStateEntry>;
    prevSlabVersion?: number;
    nowMs?: number;
}): ConsolidatedDeltaSlabSummary;
export type BiTemporalQueryIntent = "current" | "historical_comparison" | "as_of";
export interface BiTemporalFactRecord {
    factId: string;
    factKey: string;
    label: string;
    valueText: string;
    numericValue?: number;
    unit: string;
    valid_from: string;
    valid_to: string | null;
    ingested_at: string;
    supersedes_id?: string;
    superseded_by_id?: string;
    is_current: boolean;
    temporal_status: "current" | "superseded" | "historical";
    url: string;
    canonicalUrl?: string;
    title?: string;
    circularId?: string;
    domain?: string;
    subject?: BankingSyllabusSubject;
    stage?: BankingSyllabusStage;
    snippet?: string;
    fingerprint?: string;
}
export interface BiTemporalSupersessionEdge {
    edgeId: string;
    factKey: string;
    label: string;
    supersedes_id: string;
    new_fact_id: string;
    old_value: string;
    new_value: string;
    unit: string;
    numeric_delta?: number;
    valid_from: string;
    valid_to: string;
    ingested_at: string;
    older_url?: string;
    newer_url?: string;
    older_date?: string;
    newer_date?: string;
    circular_id?: string;
    reason: string;
    isTemporalSupersession: boolean;
}
export interface BiTemporalConflictInput {
    topicLabel?: string;
    unit?: string;
    newerUrl?: string;
    olderUrl?: string;
    newerYear?: number | string;
    olderYear?: number | string;
    claims?: Array<{
        valueText?: string;
        normVal?: number;
        url?: string;
        canonicalUrl?: string;
        title?: string;
        publishedDate?: string;
        year?: number | string;
        snippet?: string;
        isNewer?: boolean;
    }>;
    supersessionEdge?: Partial<BiTemporalSupersessionEdge>;
}
export interface BiTemporalSupersessionPlan {
    upsertedFacts: BiTemporalFactRecord[];
    invalidatedFacts: BiTemporalFactRecord[];
    edges: BiTemporalSupersessionEdge[];
    nextFactsById: Record<string, BiTemporalFactRecord>;
    invalidatedUrls: string[];
    invalidatedFactKeys: string[];
    invalidatedTopicTerms: string[];
    reason: string;
}
export interface BiTemporalQueryFilterResult {
    intent: BiTemporalQueryIntent;
    asOfDate: string | null;
    facts: BiTemporalFactRecord[];
    totalMatched: number;
    currentCount: number;
    supersededCount: number;
    comparisonPairs: Array<{
        factKey: string;
        label: string;
        from: BiTemporalFactRecord;
        to: BiTemporalFactRecord;
        numericDelta?: number;
    }>;
}
export declare function normalizeFactKey(label: string, unit?: string): string;
export declare function normalizeTemporalDateIso(raw: string | number | undefined | null, fallbackIso?: string): string;
export declare function detectHistoricalComparisonIntent(query: string): {
    intent: BiTemporalQueryIntent;
    asOfDate: string | null;
    includeSuperseded: boolean;
    reason: string;
};
export declare function extractBiTemporalFactsFromText({ text, url, title, publishedDate, effectiveDate, ingestedAt, circularId, subject, stage, }: {
    text: string;
    url?: string;
    title?: string;
    publishedDate?: string;
    effectiveDate?: string;
    ingestedAt?: string;
    circularId?: string;
    subject?: BankingSyllabusSubject;
    stage?: BankingSyllabusStage;
}): BiTemporalFactRecord[];
/**
 * Plans non-destructive bi-temporal supersession:
 * - Never deletes old claims.
 * - Marks superseded claims with valid_to, superseded_by_id, is_current: false.
 * - Links newer claims via supersedes_id with valid_from and ingested_at.
 */
export declare function buildBiTemporalSupersessionPlan({ facts, existingFactsById, conflictEdges, nowMs, nowIso, reason, }: {
    facts?: BiTemporalFactRecord[];
    existingFactsById?: Record<string, BiTemporalFactRecord>;
    conflictEdges?: BiTemporalConflictInput[];
    nowMs?: number;
    nowIso?: string;
    reason?: string;
}): BiTemporalSupersessionPlan;
export declare function buildBiTemporalSupersessionShardItems({ plan, nowIso, }: {
    plan: BiTemporalSupersessionPlan;
    nowIso?: string;
}): BankingIndexShardItem[];
export declare function filterBiTemporalFactsForQuery({ facts, query, asOfDate, includeSuperseded, }: {
    facts?: BiTemporalFactRecord[];
    query?: string;
    asOfDate?: string;
    includeSuperseded?: boolean;
}): BiTemporalQueryFilterResult;
//# sourceMappingURL=web-search-ingest.d.ts.map