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
export declare const ZERO_WIDTH_OR_BIDI_META_RE: RegExp;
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
//# sourceMappingURL=mcp-connector-core.d.ts.map