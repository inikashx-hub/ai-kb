export declare const MCP_ROUTING_MODES: {
    id: string;
    label: string;
    description: string;
}[];
export interface EcosystemToolLike {
    name?: string;
    description?: string;
    access?: string;
    readOnlyHint?: boolean;
    annotations?: Record<string, unknown>;
    inputSchema?: {
        properties?: Record<string, unknown>;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export interface EcosystemResourceLike {
    uri?: string;
    name?: string;
    description?: string;
    mimeType?: string;
}
export interface EcosystemConnectorLike {
    id?: string;
    name?: string;
    enabled?: boolean;
    enabledRoles?: string[];
    builtIn?: boolean;
    transport?: string;
    endpoint?: string;
    status?: string;
    driftDetected?: boolean;
    attestedDigest?: string;
    lastSyncedAt?: string;
    scaleMcpAutoSynced?: boolean;
    twoWayChannel?: {
        manifestSource?: string;
        origin?: string;
        [key: string]: unknown;
    };
    tools?: EcosystemToolLike[];
    resources?: EcosystemResourceLike[];
    [key: string]: unknown;
}
export interface EcosystemRoutingConfigInput {
    mode?: string;
    semanticMode?: string;
    topK?: number | string;
    coarseSiteLimit?: number | string;
    crossServerDedupe?: boolean;
    useTransitionPriors?: boolean;
    discoverMetaTool?: boolean;
    coarseToFineSites?: boolean;
    autoSyncOnConnect?: boolean;
    lazySchemas?: boolean;
}
export interface EcosystemTransitionEdgeLike {
    role?: string;
    prevTool?: string;
    prev_tool?: string;
    nextTool?: string;
    next_tool?: string;
    transitionCount?: number;
    transition_count?: number;
    count?: number;
    successCount?: number;
    success_count?: number;
    lastUsedAtMs?: number;
    last_used_at_ms?: number;
}
export interface EcosystemSyncMetaLike {
    lastFullSyncAt?: string;
    syncRunCount?: number;
    indexVersion?: number;
    lastSyncSummary?: string;
}
type ToolVectorStore = Map<string, number[]> | Record<string, number[]> | null;
interface EcosystemResourceItem {
    uri: string;
    name: string;
    description: string;
    mimeType: string;
    serverId: string;
    serverName: string;
}
interface MatchedEcosystemResource extends EcosystemResourceItem {
    score: number;
    matchedTerms: string[];
}
interface CrossServerOverlapItem {
    left: string;
    right: string;
    exactCollision: boolean;
    similarityPct: number;
    crossServer: boolean;
    basis: string;
}
export declare function normalizeEcosystemRoutingConfig(cfg?: EcosystemRoutingConfigInput): {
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
    configWarnings?: string[] | undefined;
};
export declare function retrieveMcpToolsForIntent({ connectors, query, role, routingConfig, queryVector, toolVectors, transitionEdges, usedTools, excludeTools, missingParams, includeDiscoveryMetaTool, lazySchemas, }?: {
    connectors?: EcosystemConnectorLike[];
    query?: string;
    role?: string;
    routingConfig?: EcosystemRoutingConfigInput;
    queryVector?: number[] | null;
    toolVectors?: ToolVectorStore;
    transitionEdges?: EcosystemTransitionEdgeLike[];
    usedTools?: unknown[];
    excludeTools?: string[];
    missingParams?: string[];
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
        matchedTerms: string[];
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
        configWarnings?: string[] | undefined;
    };
    selectedTools: {
        qualifiedName: string;
        rawName: string;
        toolName: string;
        serverId: string;
        serverName: string;
        accessLevel: any;
        score: number;
        semanticScore: number;
        bm25Score: number;
        graphScore: number;
        prereqScore: number;
        exactMatch: boolean;
        exactMatchTier: string;
        lexicalFloorApplied: boolean;
        lexicalFloorScore: number;
        lazySchemaStub: boolean;
        scoringBackend: string;
        matchedTerms: string[];
        tokensEstimate: number;
    }[];
    prunedTools: {
        qualifiedName: string;
        rawName: string;
        toolName: string;
        serverId: string;
        serverName: string;
        accessLevel: string;
        score: number;
        semanticScore: number;
        bm25Score: number;
        graphScore: number;
        exactMatch: boolean;
        exactMatchTier: string;
        lexicalFloorApplied: boolean;
        lexicalFloorScore: number;
        matchedTerms: string[];
        tokensEstimate: number;
    }[];
    matchedResources: MatchedEcosystemResource[];
    tokenBudget: {
        flatTokens: number;
        routedTokens: number;
        savedTokens: number;
        savedPct: number;
    };
};
export declare function diffScaleMcpConnectorManifest(previousTools?: EcosystemToolLike[], nextTools?: EcosystemToolLike[]): {
    addedTools: string[];
    removedTools: string[];
    changedTools: string[];
    hasChanges: boolean;
};
export declare function buildScaleMcpSyncLedger({ connectors, syncMeta, }?: {
    connectors?: EcosystemConnectorLike[];
    syncMeta?: EcosystemSyncMetaLike;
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
        toolCount: number;
        resourceCount: number;
        manifestDigest: string;
        manifestDigestFull: string;
        lastSyncedAt: string;
        autoSynced: boolean;
    }[];
};
export declare function analyzeMcpEcosystem({ connectors, routingConfig, query, role, queryVector, toolVectors, transitionEdges, usedTools, poolStatus, scaleMcpSync, }?: {
    connectors?: EcosystemConnectorLike[];
    routingConfig?: EcosystemRoutingConfigInput;
    query?: string;
    role?: string;
    queryVector?: number[] | null;
    toolVectors?: ToolVectorStore;
    transitionEdges?: EcosystemTransitionEdgeLike[];
    usedTools?: unknown[];
    poolStatus?: unknown;
    scaleMcpSync?: unknown;
}): {
    topology: {
        totalConnectors: number;
        enabledConnectors: number;
        totalTools: number;
        totalResources: number;
        overlapPairsCount: number;
        overlapDetectionMode: "exact_bucketed" | "full";
        crossServerCollisionCount: number;
        indexedVectorCount: number;
        transitionEdgeCount: number;
        totalTransitionEdgeCount: number;
    };
    delegation: {
        sideThreadExternalTools: number;
        coordinatorTools: number;
        workerTools: number;
    };
    crossServerOverlaps: CrossServerOverlapItem[];
    transitionGraph: {
        role: string;
        prevTool: string;
        nextTool: string;
        transitionCount: number;
        successCount: number;
        successRate: number;
        lastUsedAtMs: number;
    }[];
    scaleMcpSync: {};
    poolStatus?: {} | undefined;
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
            matchedTerms: string[];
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
            configWarnings?: string[] | undefined;
        };
        selectedTools: {
            qualifiedName: string;
            rawName: string;
            toolName: string;
            serverId: string;
            serverName: string;
            accessLevel: any;
            score: number;
            semanticScore: number;
            bm25Score: number;
            graphScore: number;
            prereqScore: number;
            exactMatch: boolean;
            exactMatchTier: string;
            lexicalFloorApplied: boolean;
            lexicalFloorScore: number;
            lazySchemaStub: boolean;
            scoringBackend: string;
            matchedTerms: string[];
            tokensEstimate: number;
        }[];
        prunedTools: {
            qualifiedName: string;
            rawName: string;
            toolName: string;
            serverId: string;
            serverName: string;
            accessLevel: string;
            score: number;
            semanticScore: number;
            bm25Score: number;
            graphScore: number;
            exactMatch: boolean;
            exactMatchTier: string;
            lexicalFloorApplied: boolean;
            lexicalFloorScore: number;
            matchedTerms: string[];
            tokensEstimate: number;
        }[];
        matchedResources: MatchedEcosystemResource[];
        tokenBudget: {
            flatTokens: number;
            routedTokens: number;
            savedTokens: number;
            savedPct: number;
        };
    };
};
export {};
//# sourceMappingURL=mcp-ecosystem-routing.d.ts.map