export type HippoQueryMode = 'exact_lookup' | 'multi_hop';
export interface BipartiteEntityPassageGraph {
    entity_to_passages: Record<string, string[]>;
    passage_to_entities: Record<string, string[]>;
    entity_to_entities: Record<string, string[]>;
}
export interface HippoSeedEntity {
    term: string;
    weight: number;
    source?: string;
}
export interface HippoPprPassageScore {
    id: string;
    rawId: string;
    score: number;
    pprScore: number;
    normScore: number;
    isTopic: boolean;
    isGeneral: boolean;
    hopDepth: number;
    viaEntities: string[];
    matchedEntities: string[];
}
export interface HippoPprMeta {
    active: boolean;
    mode: HippoQueryMode;
    alpha: number;
    iterations: number;
    converged?: boolean;
    l1Delta?: number;
    iterationsRun?: number;
    seedEntities?: string[];
    seedPassages?: string[];
    multiHopCount?: number;
    seedEntityCount?: number;
    seedPassageCount?: number;
    graphEntityCount: number;
    graphPassageCount: number;
    graphEdgeCount?: number;
    topEntitiesByTarget?: Record<string, string[]>;
    topPassages?: number;
}
export interface HippoPprResult {
    meta: HippoPprMeta;
    entityScores: Record<string, number>;
    passageScores: Record<string, number>;
    rankedPassages: HippoPprPassageScore[];
}
export declare function extractSeedEntitiesFromInputs(opts: {
    seedEntities?: unknown[];
    promptPrfEntities?: unknown[];
    queryTokens?: string[];
    rawQ?: string;
}): HippoSeedEntity[];
export declare function classifyHippoQueryMode(opts: {
    query?: string;
    rawQ?: string;
    intent?: string;
    seedEntities?: string[];
}): HippoQueryMode;
export declare function buildBipartiteEntityPassageGraph(opts: {
    existingGraph?: Partial<BipartiteEntityPassageGraph> | null;
    entityBridge?: Record<string, unknown> | null;
    topicGraph?: Record<string, unknown> | null;
    loadedShards?: unknown[];
    allTopics?: unknown[];
    generalShards?: unknown[];
    includeDefaultChains?: boolean;
}): BipartiteEntityPassageGraph;
export declare function runHippoRagPpr(opts: {
    graph: BipartiteEntityPassageGraph;
    seedEntities?: HippoSeedEntity[];
    seedPassages?: string[];
    mode?: HippoQueryMode;
    alpha?: number;
    maxIterations?: number;
    topK?: number;
    chainTransitionShare?: number;
}): HippoPprResult;
export declare function scoreItemAgainstPprEntities(item: unknown, entityScores: Record<string, number>, maxEntityScore: number): {
    score: number;
    matchedEntities: string[];
};
//# sourceMappingURL=hipporag-ppr.d.ts.map