export declare function buildConciseSchemaConstraintHint(toolOrDecl?: any, { rawName, accessLevel, compact, }?: {
    rawName?: string;
    accessLevel?: string;
    compact?: boolean;
}): string;
export declare function prependConciseSchemaConstraintHint(declOrTool: any, { rawName, accessLevel, compact, maxDescriptionLen, }?: {
    rawName?: string;
    accessLevel?: string;
    compact?: boolean;
    maxDescriptionLen?: number;
}): any;
export declare function prependSchemaHintsToDeclarations(declarations?: any[], opts?: {
    compact?: boolean;
    maxDescriptionLen?: number;
}): any[];
export declare function computeMcpToolLexicalFloor(query?: string, candidate?: {
    rawName?: string;
    qualifiedName?: string;
    serverId?: string;
    connectorName?: string;
}, precomputedQuery?: {
    qTrim?: string;
    qSpaced?: string;
    qTokSet?: Set<string>;
    qTokenCount?: number;
}): {
    exactMatch: boolean;
    exactMatchTier: "exact_id" | "exact_phrase" | "all_name_tokens" | "lexical_floor" | "none";
    lexicalFloorApplied: boolean;
    lexicalFloorScore: number;
    matchedNameTokens: number;
};
export declare function tokenizeSemanticTerms(text?: string, { includeSynonyms, includeNgrams }?: {
    includeSynonyms?: boolean;
    includeNgrams?: boolean;
}): {
    baseTokens: string[];
    weightedTerms: Map<string, number>;
};
export declare function buildMcpToolCanonicalText({ connector, tool, augmentedDescription, accessLevel, }?: {
    connector?: any;
    tool?: any;
    augmentedDescription?: string;
    accessLevel?: string;
}): string;
export declare function computeCosineSimilarity(vecA: any, vecB: any): number;
export declare function scoreBm25Documents(query?: string, docs?: any[], { k1, b }?: {
    k1?: number;
    b?: number;
}): {
    rawScore: number;
    normScore: number;
    matchedTerms: string[];
}[];
/**
 * MCP-Zero + RAG-MCP Stage 1 Coarse Connector Filter:
 * Score compact website/connector summaries first and expand tool candidates only from
 * the top relevant target sites before loading 1–3 fine tool schemas on demand.
 */
export declare function selectCoarseMcpConnectorsDetailed(connectors?: any[], { query, role, maxConnectors, minConnectors, usedTools, connectorFilter, }?: {
    query?: string;
    role?: string;
    maxConnectors?: number;
    minConnectors?: number;
    usedTools?: any[];
    connectorFilter?: string;
}): {
    selected: any[];
    matchedSites: {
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
    skippedSites: {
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
};
export declare function selectCoarseMcpConnectors(connectors?: any[], { query, role, maxConnectors, usedTools, connectorFilter, }?: {
    query?: string;
    role?: string;
    maxConnectors?: number;
    usedTools?: any[];
    connectorFilter?: string;
}): any[];
export declare function scoreMcpCandidatesHybrid({ candidates, query, role, routingConfig, queryVector, toolVectors, transitionEdges, usedTools, missingParams, }?: {
    candidates?: any[];
    query?: string;
    role?: string;
    routingConfig?: any;
    queryVector?: number[] | null;
    toolVectors?: any;
    transitionEdges?: any[];
    usedTools?: any[];
    missingParams?: any[];
}): {
    items: any[];
    scoringBackend: string;
};
export declare function buildMcpGeminiToolDeclarations(connectors?: any[], role?: string, maxExternalTools?: number, opts?: any): {
    declarations: any[];
    toolLookup: Map<string, any>;
    routingTrace: {
        mode: string;
        role: string;
        scoringBackend: string;
        selectedCount: number;
        candidateCount: number;
        prunedCount: number;
        discoveryMetaToolIncluded: boolean;
        hierarchicalStage1Used: boolean;
        eligibleConnectorCount: number;
        scannedConnectorCount: number;
        selectedTools: any[];
        stage1MatchedSites?: undefined;
        stage1SkippedSites?: undefined;
    };
} | {
    declarations: any[];
    toolLookup: Map<string, any>;
    routingTrace: {
        mode: string;
        role: string;
        scoringBackend: string;
        candidateCount: number;
        selectedCount: number;
        prunedCount: number;
        discoveryMetaToolIncluded: boolean;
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
        }[] | {
            serverId: string;
            serverName: string;
            transport: string;
            origin: string;
            score: number;
            matchedTerms: never[];
            toolCount: any;
            resourceCount: any;
            skipped: boolean;
        }[];
        stage1SkippedSites: any[] | {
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
        selectedTools: any[];
    };
};
//# sourceMappingURL=mcp-discovery.d.ts.map