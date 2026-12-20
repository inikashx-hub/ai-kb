export * from "./mcp-automcp.js";
export declare const MCP_MAX_TOOLS_PER_TURN = 16;
export declare const MCP_DISCOVER_TOOL_NAME = "discover_mcp_tools";
export declare const DISCOVER_MCP_TOOLS_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            connectorId: {
                type: string;
                description: string;
            };
            limit: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const RESERVED_WORKSPACE_TOOL_NAMES: Set<string>;
export declare function sanitizeMcpServerId(rawId?: string, fallbackTitle?: string): string;
export declare function buildMcpToolQualifiedName(serverId: string, toolName: string): string;
export declare function parseMcpToolQualifiedName(qualifiedName?: string): {
    isMcp: boolean;
    serverId: string;
    toolName: string;
};
export declare function classifyMcpToolAccess(tool?: any): "read" | "write";
export declare function validateMcpEndpointUrl(rawUrl?: string, { allowLocalhost }?: {
    allowLocalhost?: boolean;
}): {
    ok: boolean;
    error: string;
    url?: undefined;
    origin?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    url: string;
    origin: string;
};
export declare function validateStdioCommand(command?: string, args?: any[]): {
    ok: boolean;
    error: string;
    command?: undefined;
    args?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    command: string;
    args: string[];
};
export declare function convertJsonSchemaToGeminiParameters(schema?: any, depth?: number): any;
export interface EtdiOAuthBinding {
    credentialMode: string;
    issuer: string;
    tokenUrl: string;
    targetAudience: string;
    clientId: string;
    scopes: string[];
    bindingSha256: string;
}
export interface EtdiPinnedToolRecord {
    toolName: string;
    version: number;
    definitionSha256: string;
    oauthBinding: EtdiOAuthBinding;
    pinnedAtMs: number;
    lastVerifiedAtMs: number;
    driftDetected: boolean;
    oauthMismatch: boolean;
    squattingRisk: boolean;
    reason: string;
}
export declare function computeToolDefinitionSha256(tool?: any): string;
export declare function computeEtdiOAuthBinding(connector?: any): EtdiOAuthBinding;
export declare function pinDiscoveredToolsInCache(discoveryCache?: any, tools?: any[], connector?: any, { nowMs, forcePin, }?: {
    nowMs?: number;
    forcePin?: boolean;
}): any;
export declare function verifyToolAgainstEtdiPin(connector?: any, toolName?: string): {
    ok: boolean;
    pinned: EtdiPinnedToolRecord | null;
    version: number;
    currentDefinitionSha256: string;
    currentOAuthBindingSha256: string;
    driftDetected: boolean;
    oauthMismatch: boolean;
    reason: string;
};
export declare function computeMcpManifestDigest(tools?: any[], resources?: any[], opts?: any): string;
export declare function inspectMcpToolMetadata(tool?: any, { connectorId, builtIn, reservedNames, peerToolNames, }?: {
    connectorId?: string;
    builtIn?: boolean;
    reservedNames?: Set<string>;
    peerToolNames?: Set<string>;
}): {
    toolName: string;
    accessLevel: "read" | "write";
    safe: boolean;
    quarantined: boolean;
    severity: string;
    findings: {
        code: string;
        severity: string;
        field: string;
        label: string;
    }[];
};
export declare function auditMcpConnectorSecurity(connector?: any, allConnectors?: any[]): {
    status: string;
    manifestDigest: string;
    attestedDigest: string;
    attested: boolean;
    driftDetected: boolean;
    unauthenticatedRemote: boolean;
    writeToolCount: number;
    readToolCount: number;
    quarantinedTools: string[];
    findings: {
        code: string;
        severity: string;
        toolName: string;
        label: string;
    }[];
    toolReports: any[];
    etdi: {
        totalPinned: number;
        driftedTools: string[];
        oauthMismatchTools: string[];
        oauthBindingSha256: string;
        pinnedTools: any;
    };
};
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
export declare function parseStreamableHttpMcpBody(contentType?: string, rawText?: string, targetId?: any): {
    ok: boolean;
    error: string;
    rpcError?: undefined;
    result?: undefined;
    message?: undefined;
} | {
    ok: boolean;
    error: any;
    rpcError: any;
    result?: undefined;
    message?: undefined;
} | {
    error?: undefined;
    rpcError?: undefined;
    ok: boolean;
    result: any;
    message: any;
};
export declare function formatMcpToolResultAsCitation(serverName: string, toolName: string, rawResult: any, existingSources?: any[], opts?: any): {
    textSummary: string;
    addedSources: any[];
    citeKey: any;
    allSources: any[];
};
export declare function buildMcpWriteApprovalRequest({ approvalId, callId, serverId, serverName, toolName, rawToolName, args, inputSchema, modelNodeId, jobId, runtime, }?: any): {
    kind: string;
    question: string;
    detail: string;
    options: string[];
    modelNodeId: string;
    resolvedAnswer: string;
    pendingToolAction: {
        approvalId: string;
        callId: string;
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: any;
        inputSchema: any;
        summary: string;
        jobId: string;
        runtime: string;
    };
};
export declare function normalizeMcpConnectorPublic(raw?: any, allConnectors?: any[]): {
    id: string;
    name: string;
    transport: string;
    providerId: string;
    authMethod: string;
    executionMode: string;
    activeBackend: string;
    accountMeta: {
        label: string;
        workspace: string;
        user: string;
    } | null;
    endpoint: string;
    command: string;
    args: any;
    enabled: boolean;
    builtIn: boolean;
    untrustedExternalReads?: boolean | undefined;
    enabledRoles: any;
    writePolicy: string;
    proxyExecutionTier: "confirm" | "direct" | "sandbox";
    hasAuth: boolean;
    authHeaderName: string;
    status: string;
    lastError: string;
    lastSyncedAt: string;
    manifestDigest: string;
    attestedDigest: string;
    driftDetected: boolean;
    trustedTools: any;
    faultInjection: {
        mode: string;
        probability: number;
        recoverOnRetry: boolean;
        delayMs: number;
    };
    interfaceDesign: {
        interfaceProfile: string;
        augmentDescriptions: boolean;
        pinnedTools: any;
    };
    protocolProfile: any;
    gatewayAuthPolicy: import("./mcp-identity-gateway.js").GatewayAuthPolicy;
    discoveryCache?: {
        toolsTtlMs: number;
        resourcesTtlMs: number;
        cachedAtMs: number;
        toolsExpiresAtMs: number;
        resourcesExpiresAtMs: number;
        cacheHits: number;
        pinnedTools?: any;
        etdiSummary?: any;
    } | undefined;
    telemetry: any;
    designAudit: any;
    hasWebhookSecret: boolean;
    webhookSecretPreview: string;
    twoWayChannel?: import("./mcp-bidirectional-bridge.js").TwoWayChannelConfig | null | undefined;
    twoWayEvents?: any;
    pendingElicitations?: any;
    securityAudit: {
        status: string;
        manifestDigest: string;
        attestedDigest: string;
        attested: boolean;
        driftDetected: boolean;
        unauthenticatedRemote: boolean;
        writeToolCount: number;
        readToolCount: number;
        quarantinedTools: string[];
        findings: {
            code: string;
            severity: string;
            toolName: string;
            label: string;
        }[];
        toolReports: any[];
        etdi: {
            totalPinned: number;
            driftedTools: string[];
            oauthMismatchTools: string[];
            oauthBindingSha256: string;
            pinnedTools: any;
        };
    };
    tools: any;
    resources: any;
    prompts: import("./mcp-automcp.js").AutoMcpPromptDefinition[];
} | null;
//# sourceMappingURL=mcp-core.d.ts.map