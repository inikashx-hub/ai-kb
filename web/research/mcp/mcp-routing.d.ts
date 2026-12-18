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
    coarseToFineSites: boolean;
    coarseSiteLimit: number;
    autoSyncOnConnect: boolean;
    lazySchemas: boolean;
};
export declare function retrieveMcpToolsForIntent({ connectors, query, role, routingConfig, queryVector, toolVectors, transitionEdges, usedTools, excludeTools, missingParams, includeDiscoveryMetaTool, lazySchemas, }?: {
    connectors?: any[];
    query?: string;
    role?: string;
    routingConfig?: any;
    queryVector?: number[] | null;
    toolVectors?: any;
    transitionEdges?: any[];
    usedTools?: any[];
    excludeTools?: any[];
    missingParams?: any[];
    includeDiscoveryMetaTool?: boolean;
    lazySchemas?: boolean;
}): {
    mode: string;
    role: string;
    scoringBackend: string;
    discoveryMetaToolActive: boolean;
    transitionPriorsApplied: boolean;
    hierarchicalStage1Used: boolean;
    eligibleConnectorCount: number;
    scannedConnectorCount: number;
    stage1MatchedSites: {
        serverId: string;
        serverName: string;
        transport: string;
        origin: string;
        score: number;
        matchedTerms: any[];
        toolCount: any;
        resourceCount: any;
        skipped: boolean;
    }[];
    stage1SkippedSites: any[];
    stage1SavingsPct: number;
    routingConfig: {
        mode: string;
        topK: number;
        crossServerDedupe: boolean;
        semanticMode: string;
        useTransitionPriors: boolean;
        discoverMetaTool: boolean;
        coarseToFineSites: boolean;
        coarseSiteLimit: number;
        autoSyncOnConnect: boolean;
        lazySchemas: boolean;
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
        prereqScore: number;
        lazySchemaStub: boolean;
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
export declare function diffScaleMcpConnectorManifest(previousTools?: any[], nextTools?: any[]): {
    addedTools: string[];
    removedTools: string[];
    changedTools: string[];
    hasChanges: boolean;
};
export declare function buildScaleMcpSyncLedger({ connectors, syncMeta, }?: {
    connectors?: any[];
    syncMeta?: any;
}): {
    totalCount: number;
    syncedCount: number;
    driftCount: number;
    staleCount: number;
    errorCount: number;
    lastFullSyncAt: string;
    syncRunCount: number;
    indexVersion: number;
    lastSyncSummary: string;
    entries: {
        serverId: string;
        serverName: string;
        transport: string;
        origin: string;
        syncSource: string;
        syncStatus: string;
        toolCount: any;
        resourceCount: any;
        manifestDigest: string;
        lastSyncedAt: string;
        autoSynced: boolean;
    }[];
};
export declare function analyzeMcpEcosystem({ connectors, routingConfig, query, role, queryVector, toolVectors, transitionEdges, usedTools, poolStatus, scaleMcpSync, }?: {
    connectors?: any[];
    routingConfig?: any;
    query?: string;
    role?: string;
    queryVector?: number[] | null;
    toolVectors?: any;
    transitionEdges?: any[];
    usedTools?: any[];
    poolStatus?: any;
    scaleMcpSync?: any;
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
    scaleMcpSync: any;
    poolStatus?: any;
    routingPreview: {
        mode: string;
        role: string;
        scoringBackend: string;
        discoveryMetaToolActive: boolean;
        transitionPriorsApplied: boolean;
        hierarchicalStage1Used: boolean;
        eligibleConnectorCount: number;
        scannedConnectorCount: number;
        stage1MatchedSites: {
            serverId: string;
            serverName: string;
            transport: string;
            origin: string;
            score: number;
            matchedTerms: any[];
            toolCount: any;
            resourceCount: any;
            skipped: boolean;
        }[];
        stage1SkippedSites: any[];
        stage1SavingsPct: number;
        routingConfig: {
            mode: string;
            topK: number;
            crossServerDedupe: boolean;
            semanticMode: string;
            useTransitionPriors: boolean;
            discoverMetaTool: boolean;
            coarseToFineSites: boolean;
            coarseSiteLimit: number;
            autoSyncOnConnect: boolean;
            lazySchemas: boolean;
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
            prereqScore: number;
            lazySchemaStub: boolean;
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