export interface BipartitePassageEdge {
    id: string;
    w: number;
    doc_id?: string;
    kind?: string;
}
export interface BipartiteEntityEdge {
    entity: string;
    w: number;
    kind?: string;
}
export interface BipartiteChainEdge {
    to: string;
    w: number;
    rel?: string;
}
export interface BipartiteEntityPassageGraphStats {
    entity_count: number;
    passage_count: number;
    edge_count: number;
    chain_edge_count?: number;
}
export interface BipartiteEntityPassageGraph {
    version: number;
    entities: string[];
    passages: string[];
    entity_to_passages: Record<string, BipartitePassageEdge[]>;
    passage_to_entities: Record<string, BipartiteEntityEdge[]>;
    entity_chains?: Record<string, BipartiteChainEdge[]>;
    entity_idf?: Record<string, number>;
    stats?: BipartiteEntityPassageGraphStats;
}
export type HippoQueryMode = "exact_lookup" | "multi_hop";
export interface HippoSeedEntity {
    term: string;
    weight: number;
    source: "prompt_prf" | "explicit" | "query_token";
}
export interface HippoPprPassageScore {
    id: string;
    rawId: string;
    isTopic: boolean;
    isGeneral: boolean;
    pprScore: number;
    hopDepth: number;
    viaEntities: string[];
    viaChain: boolean;
    reason: string;
}
export interface HippoPprMeta {
    active: boolean;
    mode: HippoQueryMode;
    alpha: number;
    iterations: number;
    converged: boolean;
    l1Delta: number;
    seedEntities: string[];
    seedPassages: string[];
    multiHopCount: number;
    graphEntityCount: number;
    graphPassageCount: number;
    graphEdgeCount: number;
    topEntitiesByTarget: Record<string, string[]>;
}
export interface HippoPprResult {
    scoresByPassage: Record<string, HippoPprPassageScore>;
    rankedPassages: HippoPprPassageScore[];
    entityScores: Record<string, number>;
    meta: HippoPprMeta;
}
interface TopicLike {
    topic_key?: string;
    title?: string;
    subject?: string;
    keywords?: string[];
}
interface GeneralShardLike {
    shard_id?: string;
    shard_key?: string;
    title?: string;
    subjects?: string[];
    keywords?: string[];
}
interface LoadedItemLike {
    doc_id?: string;
    topic_key?: string;
    subject?: string;
    kind?: string;
    granularity?: string;
    shard_id?: string;
    delta_layer?: string;
    is_web_evidence?: boolean;
    base_topic_key?: string;
    base_match_score?: number;
    title?: string;
    summary?: string;
    sections?: string[];
    is_compendium?: boolean;
    is_kb_pattern?: boolean;
    concepts?: string[];
    subtypes?: string[];
    archetypes?: string[];
    hooks?: string[];
    keywords?: string[];
    prfFeatures?: {
        entities?: string[];
    } | null;
    related?: Array<{
        topic_key?: string;
        shard_id?: string;
        score?: number;
        title?: string;
    }>;
}
interface LoadedShardLike {
    shard_id?: string;
    shardId?: string;
    items?: LoadedItemLike[];
}
interface TopicGraphEdgeLike {
    topic_key?: string;
    shard_id?: string;
    score?: number;
}
interface EntityBridgeLike {
    shards?: string[];
    entries?: Record<string, unknown[]>;
}
/**
 * Curated SBI PO / RBI banking-domain associative entity chains (HippoRAG 2 synonymy/bridge prior):
 * RBI policies → impacted banking instruments → Basel/PSL regulatory rules → Mains descriptive angles.
 */
export declare const DEFAULT_BANKING_ASSOCIATIVE_CHAINS: Readonly<Record<string, ReadonlyArray<BipartiteChainEdge>>>;
export declare function normalizeHippoEntityTerm(raw: string): string;
export declare function canonicalizeTopicPassageId(rawId: string): string;
export declare function unpackPassageId(pid: string): {
    rawId: string;
    isTopic: boolean;
    isGeneral: boolean;
};
/**
 * Classify whether a query favors exact factual lookup (high restart alpha, conservative hops)
 * or associative multi-hop retrieval (lower restart alpha, entity-chain + 2-3 hop diffusion).
 */
export declare function classifyHippoQueryMode({ query, rawQ, intent, seedEntities, }?: {
    query?: string;
    rawQ?: string;
    intent?: string;
    seedEntities?: string[];
}): HippoQueryMode;
/**
 * Unify explicit seedEntities, PromptPRF entities extracted by server-web-search-mcp.mjs,
 * and salient query tokens into weighted personalization seeds.
 */
export declare function extractSeedEntitiesFromInputs({ seedEntities, promptPrfEntities, queryTokens, rawQ, maxSeeds, }?: {
    seedEntities?: string[];
    promptPrfEntities?: string[];
    queryTokens?: string[];
    rawQ?: string;
    maxSeeds?: number;
}): HippoSeedEntity[];
/**
 * Merge any pre-built bipartite entity–passage graph (from semantic.py / catalog.json)
 * with runtime signals from entityBridge, loadedShards items, topic keywords, and
 * curated banking associative chains so PPR works both offline and on live MCP shards.
 */
export declare function buildBipartiteEntityPassageGraph({ existingGraph, entityBridge, topicGraph, loadedShards, allTopics, generalShards, includeDefaultChains, maxEntitiesPerPassage, maxPassagesPerEntity, }?: {
    existingGraph?: Partial<BipartiteEntityPassageGraph> | null;
    entityBridge?: EntityBridgeLike | null;
    topicGraph?: Record<string, TopicGraphEdgeLike[]> | null;
    loadedShards?: LoadedShardLike[];
    allTopics?: TopicLike[];
    generalShards?: GeneralShardLike[];
    includeDefaultChains?: boolean;
    maxEntitiesPerPassage?: number;
    maxPassagesPerEntity?: number;
}): BipartiteEntityPassageGraph;
/**
 * Deterministic power-iteration Personalized PageRank (HippoRAG 2) over a bipartite
 * entity–passage graph (with optional entity→entity associative chain edges).
 *
 *   p^(t+1) = alpha * s + (1 - alpha) * P^T p^(t)
 *
 * Returns ranked passages with hopDepth, top contributing viaEntities, and probability mass.
 */
export declare function runHippoRagPpr({ graph, seedEntities, seedPassages, mode, alpha, maxIterations, tolerance, topK, chainTransitionShare, entityPassageWeight, }: {
    graph: BipartiteEntityPassageGraph;
    seedEntities?: Array<string | HippoSeedEntity>;
    seedPassages?: Array<string | {
        id: string;
        weight?: number;
    }>;
    mode?: HippoQueryMode;
    alpha?: number;
    maxIterations?: number;
    tolerance?: number;
    topK?: number;
    chainTransitionShare?: number;
    entityPassageWeight?: number;
}): HippoPprResult;
/**
 * Score an individual shard item against HippoRAG 2 PPR entity mass so Stage-2
 * admission and RRF fusion prioritize exact multi-hop target items inside large shards.
 */
export declare function scoreItemAgainstPprEntities(item: LoadedItemLike | null | undefined, entityScores: Record<string, number> | null | undefined, maxEntityScore?: number): {
    score: number;
    matchedEntities: string[];
};
export {};
//# sourceMappingURL=hipporag-ppr.d.ts.map