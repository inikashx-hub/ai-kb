/**
 * Pure runtime-agnostic heterogeneous repository localization engine.
 *
 * Implements ideas from:
 *   - LocAgent (arXiv:2503.09089): heterogeneous entity/edge graph navigation
 *     (file, class, interface, type, enum, function, method, variable;
 *      import, contains, calls, extends, implements, references, co_change).
 *   - CoSIL (arXiv:2503.22424): two-phase iterative localization
 *     (module/entity search -> k-hop call-graph expansion with budget pruning).
 *   - FeatLens (arXiv:2609.26480) & SpIDER (arXiv:2512.16956): BM25 lexical
 *     seeding + Personalized PageRank (PPR) multi-hop expansion + RRF fusion.
 *
 * Zero Node.js or DOM dependencies — safe in browser, worker, and Node.
 */
export type RepoEntityKind = 'file' | 'class' | 'interface' | 'type' | 'enum' | 'function' | 'method' | 'variable' | 'symbol';
export type RepoEdgeKind = 'import' | 'contains' | 'calls' | 'extends' | 'implements' | 'references' | 'co_change';
export interface RepoSymbolMeta {
    name: string;
    kind: string;
    line: number;
    endLine?: number;
    exported?: boolean;
}
export interface RepoEntityNode {
    id: string;
    name: string;
    kind: RepoEntityKind;
    path: string;
    line: number;
    endLine?: number;
    exported?: boolean;
    parentId?: string;
}
export interface RepoEntityEdge {
    from: string;
    to: string;
    kind: RepoEdgeKind;
    weight?: number;
    symbol?: string;
}
export interface RepoFileNode {
    path: string;
    symbols: string[];
    symbolMeta?: RepoSymbolMeta[];
    parser?: string;
    imports: string[];
    importedBy: string[];
    inDegree: number;
    outDegree: number;
    lines: number;
}
export interface RepoCoChangeEdge {
    a?: string;
    b?: string;
    from?: string;
    to?: string;
    weight?: number;
    count?: number;
}
export interface RepoLocalizationGraph {
    worktreeEpoch?: number;
    nodes: RepoFileNode[];
    edges: Array<{
        from: string;
        to: string;
        kind: string;
        symbol?: string;
        weight?: number;
    }>;
    entities?: RepoEntityNode[];
    entityEdges?: RepoEntityEdge[];
    stats?: {
        files: number;
        symbols: number;
        edges: number;
        astFiles?: number;
        lexerFiles?: number;
        regexFiles?: number;
        entities?: number;
        entityEdges?: number;
        callEdges?: number;
        inheritEdges?: number;
        referenceEdges?: number;
        containsEdges?: number;
    };
}
export interface EdgeWeightMap {
    import: number;
    contains: number;
    calls: number;
    extends: number;
    implements: number;
    references: number;
    co_change: number;
}
export declare const DEFAULT_EDGE_WEIGHTS: Readonly<EdgeWeightMap>;
export declare const ALL_REPO_EDGE_KINDS: readonly RepoEdgeKind[];
/**
 * Splits text and code identifiers into normalized lexical tokens.
 * Handles camelCase, PascalCase, snake_case, kebab-case, dot.paths, and slashes.
 */
export declare function splitCodeTokens(input?: string, opts?: {
    keepStopWords?: boolean;
}): string[];
export interface Bm25Options {
    k1?: number;
    b?: number;
    pathBoost?: number;
    symbolBoost?: number;
    bodyBoost?: number;
    files?: ReadonlyMap<string, string> | Record<string, string> | null;
}
/**
 * Computes field-weighted BM25 lexical scores across file paths, extracted symbols,
 * and optional file contents.
 */
export declare function computeBm25Scores(nodes: readonly RepoFileNode[], queryTokens: readonly string[], opts?: Bm25Options): Map<string, {
    score: number;
    matchedSymbols: string[];
}>;
export interface PprOptions {
    alpha?: number;
    iterations?: number;
    tolerance?: number;
}
/**
 * Runs Personalized PageRank (PPR) via deterministic power iteration.
 * Returns normalized probability mass per node ID summing to ~1 (when seeds exist).
 */
export declare function runPersonalizedPageRank(nodeIds: readonly string[], neighbors: ReadonlyMap<string, ReadonlyMap<string, {
    weight: number;
}>>, seeds: ReadonlyMap<string, number>, opts?: PprOptions): Map<string, number>;
/**
 * Reciprocal Rank Fusion (RRF) across one or more weighted ranked ID lists.
 */
export declare function fuseRankingsRrf(rankings: ReadonlyArray<{
    ids: readonly string[];
    weight?: number;
}>, k?: number): Map<string, number>;
export interface SearchEntityOptions {
    topK?: number;
    kinds?: readonly string[];
    expectedEpoch?: number;
}
export interface EntitySearchResult {
    id: string;
    name: string;
    kind: RepoEntityKind;
    path: string;
    line: number;
    endLine?: number;
    exported?: boolean;
    score: number;
    incomingEdges: number;
    outgoingEdges: number;
}
/**
 * Phase 1 (LocAgent / CoSIL): search heterogeneous entities (files, classes,
 * interfaces, functions, methods, types) by lexical + exact-name relevance.
 */
export declare function searchRepoEntities(graph: RepoLocalizationGraph, query?: string, opts?: SearchEntityOptions): {
    ok: boolean;
    stale?: boolean;
    epochMismatch?: boolean;
    expectedEpoch?: number;
    worktreeEpoch?: number;
    query: string;
    results: EntitySearchResult[];
    promptContext: string;
    error?: string;
};
export interface ExpandNeighborhoodOptions {
    hops?: number;
    direction?: 'outgoing' | 'incoming' | 'both';
    edgeKinds?: readonly string[];
    maxNodes?: number;
    coChangeEdges?: readonly RepoCoChangeEdge[];
    expectedEpoch?: number;
}
export interface ExpandedNeighborNode {
    id: string;
    name: string;
    kind: RepoEntityKind;
    path: string;
    line: number;
    endLine?: number;
    depth: number;
    score: number;
}
export interface ExpandedNeighborEdge {
    from: string;
    to: string;
    kind: RepoEdgeKind;
    symbol?: string;
}
/**
 * Phase 2 (LocAgent / CoSIL): k-hop typed call/inheritance/reference graph expansion
 * with direction filtering and node-budget pruning.
 */
export declare function expandCallGraphNeighborhood(graph: RepoLocalizationGraph, seedInputs?: readonly string[], opts?: ExpandNeighborhoodOptions): {
    ok: boolean;
    stale?: boolean;
    epochMismatch?: boolean;
    expectedEpoch?: number;
    worktreeEpoch?: number;
    seeds: string[];
    hops: number;
    direction: 'outgoing' | 'incoming' | 'both';
    nodes: ExpandedNeighborNode[];
    edges: ExpandedNeighborEdge[];
    truncated: boolean;
    promptContext: string;
    error?: string;
};
export interface LocalizePprOptions {
    topK?: number;
    expectedEpoch?: number;
    files?: ReadonlyMap<string, string> | Record<string, string> | null;
    coChangeEdges?: readonly RepoCoChangeEdge[];
    pprAlpha?: number;
    pprIterations?: number;
    edgeWeights?: Partial<EdgeWeightMap>;
    includeEntities?: boolean;
    maxEntities?: number;
}
export interface LocalizedFileResult {
    path: string;
    score: number;
    bm25Score: number;
    pprScore: number;
    rrfScore: number;
    symbols: string[];
    matchedSymbols: string[];
    callNeighbors: string[];
    viaEdges: string[];
    imports: string[];
    importedBy: string[];
    lines: number;
}
export interface LocalizePprResponse {
    ok: boolean;
    stale?: boolean;
    epochMismatch?: boolean;
    expectedEpoch?: number;
    worktreeEpoch?: number;
    query: string;
    topK: number;
    algorithm: 'bm25_ppr_rrf';
    results: LocalizedFileResult[];
    entityResults: EntitySearchResult[];
    coChangeSuggestions: string[];
    promptContext: string;
    error?: string;
}
/**
 * Full hybrid localization: BM25 lexical seeding -> Personalized PageRank
 * over the heterogeneous call/inheritance/reference/import/co-change graph
 * -> Reciprocal Rank Fusion (RRF) with entity line-span explanations.
 */
export declare function localizeWithPpr(graph: RepoLocalizationGraph, query?: string, opts?: LocalizePprOptions): LocalizePprResponse;
//# sourceMappingURL=repo-localization.d.ts.map