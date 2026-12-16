export declare const MCP_ROUTING_MODES: {
    id: string;
    label: string;
    description: string;
}[];
export declare function normalizeEcosystemRoutingConfig(cfg?: any): {
    mode: string;
    topK: number;
    crossServerDedupe: boolean;
    semanticMode: string;
    useTransitionPriors: boolean;
    discoverMetaTool: boolean;
};
export declare function retrieveMcpToolsForIntent({ connectors, query, role, routingConfig, queryVector, toolVectors, transitionEdges, usedTools, excludeTools, includeDiscoveryMetaTool, }?: {
    connectors?: any[];
    query?: string;
    role?: string;
    routingConfig?: any;
    queryVector?: number[] | null;
    toolVectors?: any;
    transitionEdges?: any[];
    usedTools?: any[];
    excludeTools?: any[];
    includeDiscoveryMetaTool?: boolean;
}): {
    mode: string;
    role: string;
    scoringBackend: string;
    discoveryMetaToolActive: boolean;
    transitionPriorsApplied: boolean;
    routingConfig: {
        mode: string;
        topK: number;
        crossServerDedupe: boolean;
        semanticMode: string;
        useTransitionPriors: boolean;
        discoverMetaTool: boolean;
    };
    selectedTools: {
        qualifiedName: any;
        toolName: any;
        serverId: any;
        serverName: string;
        accessLevel: any;
        score: any;
        semanticScore: number;
        bm25Score: number;
        graphScore: number;
        scoringBackend: any;
        matchedTerms: any;
        tokensEstimate: number;
    }[];
    prunedTools: {
        qualifiedName: any;
        toolName: any;
        serverId: any;
        serverName: any;
        accessLevel: any;
        score: any;
        semanticScore: any;
        bm25Score: any;
        graphScore: any;
        matchedTerms: any;
        tokensEstimate: any;
    }[];
    matchedResources: any[];
    tokenBudget: {
        flatTokens: number;
        routedTokens: number;
        savedTokens: number;
        savedPct: number;
    };
};
export declare function analyzeMcpEcosystem({ connectors, routingConfig, query, role, queryVector, toolVectors, transitionEdges, usedTools, poolStatus, }?: {
    connectors?: any[];
    routingConfig?: any;
    query?: string;
    role?: string;
    queryVector?: number[] | null;
    toolVectors?: any;
    transitionEdges?: any[];
    usedTools?: any[];
    poolStatus?: any;
}): {
    topology: {
        totalConnectors: number;
        enabledConnectors: number;
        totalTools: any;
        totalResources: any;
        overlapPairsCount: number;
        crossServerCollisionCount: number;
        indexedVectorCount: number;
        transitionEdgeCount: number;
    };
    delegation: {
        sideThreadExternalTools: number;
        coordinatorTools: any;
        workerTools: any;
    };
    crossServerOverlaps: any[];
    transitionGraph: {
        role: string;
        prevTool: string;
        nextTool: string;
        transitionCount: number;
        successCount: number;
        successRate: number;
        lastUsedAtMs: number;
    }[];
    poolStatus?: any;
    routingPreview: {
        mode: string;
        role: string;
        scoringBackend: string;
        discoveryMetaToolActive: boolean;
        transitionPriorsApplied: boolean;
        routingConfig: {
            mode: string;
            topK: number;
            crossServerDedupe: boolean;
            semanticMode: string;
            useTransitionPriors: boolean;
            discoverMetaTool: boolean;
        };
        selectedTools: {
            qualifiedName: any;
            toolName: any;
            serverId: any;
            serverName: string;
            accessLevel: any;
            score: any;
            semanticScore: number;
            bm25Score: number;
            graphScore: number;
            scoringBackend: any;
            matchedTerms: any;
            tokensEstimate: number;
        }[];
        prunedTools: {
            qualifiedName: any;
            toolName: any;
            serverId: any;
            serverName: any;
            accessLevel: any;
            score: any;
            semanticScore: any;
            bm25Score: any;
            graphScore: any;
            matchedTerms: any;
            tokensEstimate: any;
        }[];
        matchedResources: any[];
        tokenBudget: {
            flatTokens: number;
            routedTokens: number;
            savedTokens: number;
            savedPct: number;
        };
    };
};
//# sourceMappingURL=mcp-routing.d.ts.map