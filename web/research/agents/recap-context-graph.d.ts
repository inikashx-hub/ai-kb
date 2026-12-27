/**
 * ReCAP: Persistent Context Graphs for Efficient Memory Compaction in LLM Agents
 * (arXiv:2609.40118)
 */
export declare const RECAP_GRAPH_VERSION = 1;
export declare const DEFAULT_RECAP_MAX_NODES = 240;
export declare const DEFAULT_RECAP_MAX_EDGES = 960;
export declare const RECAP_EDGE_TYPES: Readonly<{
    readonly CALL_RESPONSE: 'call_response';
    readonly ERROR_REPAIR: 'error_repair';
    readonly ARTIFACT_REF: 'artifact_ref';
    readonly FILE_RESOURCE: 'file_resource';
    readonly GOAL_ANCHOR: 'goal_anchor';
    readonly STEP_CORRESPONDENCE: 'step_correspondence';
}>;
export declare const RECAP_NODE_KINDS: Readonly<{
    readonly GOAL: 'goal';
    readonly USER_FOLLOWUP: 'user_followup';
    readonly REASONING: 'reasoning';
    readonly TOOL_CALL: 'tool_call';
    readonly TOOL_RESPONSE: 'tool_response';
    readonly ERROR_RESPONSE: 'error_response';
    readonly REPAIR_CALL: 'repair_call';
    readonly REPAIR_RESPONSE: 'repair_response';
    readonly ARTIFACT_OFFLOAD: 'artifact_offload';
    readonly SUMMARY_ANCHOR: 'summary_anchor';
}>;
export declare function computeTurnDigest61(turn?: any): string;
export interface RecapGraphNode {
    nodeId: string;
    turnIdx: number;
    turnHash: string;
    role: string;
    kind: string;
    byteLength: number;
    tokenEst: number;
    stepSeq: number;
    round: number;
    evidenceHash: string;
    toolNames: string[];
    callIds: string[];
    artifactIds: string[];
    filePaths: string[];
    hasCall: boolean;
    hasResponse: boolean;
    hasError: boolean;
    isRepair: boolean;
    errorSignature: string;
    hasOffload: boolean;
    isFocusKnowledge: boolean;
    pinned: boolean;
    compressionPartition?: string;
    isTrustedPolicy?: boolean;
    isUntrustedExternal?: boolean;
    keywords: string[];
    summarySnippet: string;
    importanceScore?: number;
}
export interface RecapGraphEdge {
    from: number;
    to: number;
    type: string;
    weight: number;
    reason?: string;
}
export interface RecapErrorChain {
    chainId: string;
    failedCallIdx: number | null;
    errorIdx: number;
    repairCallIdx: number | null;
    repairResponseIdx: number | null;
    toolName: string;
    filePath: string;
    errorSignature: string;
    resolved: boolean;
    nodeIndices: number[];
}
export interface RecapContextGraph {
    version: number;
    runId: string;
    ropeRootHash: string;
    updatedAt: string;
    nodes: RecapGraphNode[];
    edges: RecapGraphEdge[];
    errorChains: RecapErrorChain[];
    stats: {
        nodeCount: number;
        edgeCount: number;
        errorChainCount: number;
        unresolvedErrorCount: number;
        resolvedErrorCount: number;
        pinnedCount: number;
        totalTokensEst: number;
        totalBytes: number;
    };
}
/**
 * Inspect a single conversation turn and extract structured signals for the
 * ReCAP persistent context graph.
 */
export declare function extractTurnSignals(turn?: any, turnIdx?: number, { stepMatch }?: {
    stepMatch?: any;
}): RecapGraphNode;
/**
 * Build or incrementally update a persistent ReCAPContextGraph over `contents`
 * and optional `runSteps` / `ropeRootHash`. Zero LLM calls.
 */
export declare function buildOrUpdateContextGraph(contents?: any[], { existingGraph, runId, ropeRootHash, runSteps, maxNodes, maxEdges, }?: {
    existingGraph?: any;
    runId?: string;
    ropeRootHash?: string;
    runSteps?: any[];
    maxNodes?: number;
    maxEdges?: number;
}): RecapContextGraph;
export declare function normalizeContextGraph(raw?: any, runId?: string): RecapContextGraph;
export declare function extractFailureRecoveryChains(graph?: any): RecapErrorChain[];
export declare function scoreNodeTaskRelevance(node?: any, queryTokens?: string[] | string): number;
/**
 * Deterministically build a compact ReCAP `<session-summary>` block capturing:
 * - Preserved failure-recovery chains
 * - Offloaded artifact IDs
 * - File modifications & dropped middle turns
 */
export declare function buildRecapGraphSummary({ graph, contents, droppedIndices, preservedChainIds, previousSummary, }?: {
    graph?: any;
    contents?: any[];
    droppedIndices?: number[];
    preservedChainIds?: string[];
    previousSummary?: string;
}): string;
/**
 * Deterministically select turns from `contents` via ReCAP dependency-graph
 * traversal + importance + task relevance.
 */
export declare function selectContextFromGraph({ graph, contents, maxTokens, byteThreshold, keepRecentTurns, taskQuery, preserveErrorChains, preserveArtifacts, includeSummaryAnchor, previousSummary, untrustedShareRatio, }?: any): {
    graph: RecapContextGraph;
    contents: never[];
    selectedIndices: never[];
    droppedIndices: never[];
    preservedErrorChainIds: never[];
    anchorSummary: string;
    compactionSummary: string;
    compacted: boolean;
    stats: {
        totalNodes: number;
        keptNodes: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: number;
        usedBytes: number;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
        };
        assembledTurns?: undefined;
    };
} | {
    graph: RecapContextGraph;
    contents: any[];
    selectedIndices: number[];
    droppedIndices: never[];
    preservedErrorChainIds: string[];
    anchorSummary: string;
    compactionSummary: string;
    compacted: boolean;
    stats: {
        totalNodes: number;
        keptNodes: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: number;
        usedBytes: number;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            untrustedBytesBudget: number;
            untrustedBytesUsed: number;
        };
        assembledTurns?: undefined;
    };
} | {
    graph: RecapContextGraph;
    contents: any[];
    selectedIndices: number[];
    droppedIndices: number[];
    preservedErrorChainIds: string[];
    anchorSummary: string;
    compactionSummary: string;
    compacted: boolean;
    stats: {
        totalNodes: number;
        keptNodes: number;
        assembledTurns: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: any;
        usedBytes: any;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            untrustedBytesBudget: number;
            untrustedBytesUsed: number;
        };
    };
};
//# sourceMappingURL=recap-context-graph.d.ts.map