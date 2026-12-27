import { normalizeGatewayAuthPolicy } from "./mcp-identity-gateway.js";
import { classifyMcpToolAccess } from "./mcp-streamable-proxy.js";
export { classifyMcpToolAccess };
export interface McpToolLike {
    name?: string;
    description?: string;
    annotations?: {
        destructiveHint?: boolean;
        readOnlyHint?: boolean;
        [key: string]: unknown;
    };
    inputSchema?: Record<string, unknown>;
    [key: string]: unknown;
}
export interface McpResourceLike {
    uri?: string;
    name?: string;
    description?: string;
    mimeType?: string;
    [key: string]: unknown;
}
export interface McpDiscoveryCacheLike {
    toolsTtlMs?: number;
    resourcesTtlMs?: number;
    cachedAtMs?: number;
    toolsExpiresAtMs?: number;
    resourcesExpiresAtMs?: number;
    cacheHits?: number;
    pinnedTools?: Record<string, EtdiPinnedToolRecord>;
    etdiSummary?: Record<string, unknown>;
    [key: string]: unknown;
}
export interface McpConnectorLike {
    id?: string;
    name?: string;
    transport?: string;
    providerId?: string;
    authMethod?: string;
    executionMode?: string;
    activeBackend?: string;
    accountMeta?: {
        label?: string;
        workspace?: string;
        user?: string;
    } | null;
    endpoint?: string;
    command?: string;
    args?: unknown[];
    enabled?: boolean;
    builtIn?: boolean;
    untrustedExternalReads?: boolean;
    enabledRoles?: unknown[];
    writePolicy?: string;
    proxyExecutionTier?: unknown;
    hasAuth?: boolean;
    authToken?: string;
    authHeaderName?: string;
    headers?: Record<string, unknown>;
    status?: string;
    lastError?: string;
    lastSyncedAt?: string;
    attestedDigest?: string;
    driftDetected?: boolean;
    trustedTools?: unknown[];
    faultInjection?: {
        mode?: string;
        probability?: number;
        recoverOnRetry?: boolean;
        delayMs?: number;
    };
    interfaceDesign?: {
        interfaceProfile?: string;
        augmentDescriptions?: boolean;
        pinnedTools?: unknown[];
    };
    protocolProfile?: {
        extensions?: Record<string, unknown>;
        [key: string]: unknown;
    };
    gatewayAuthPolicy?: Record<string, unknown>;
    oauthMeta?: {
        tokenUrl?: string;
        issuer?: string;
        clientId?: string;
        oauthResource?: string;
        [key: string]: unknown;
    };
    discoveryCache?: McpDiscoveryCacheLike | null;
    telemetry?: unknown;
    designAudit?: Record<string, unknown> | null;
    hasWebhookSecret?: boolean;
    webhookSecret?: string;
    webhookSecretPreview?: string;
    twoWayChannel?: Record<string, unknown> & {
        origin?: string;
    };
    twoWayEvents?: unknown[];
    pendingElicitations?: unknown[];
    tools?: McpToolLike[];
    resources?: McpResourceLike[];
    prompts?: unknown[];
}
export interface McpCitationSource {
    citeKey?: string;
    id?: string;
    title?: string;
    category?: string;
    url?: string;
    relPath?: string;
    text?: string;
    [key: string]: unknown;
}
export interface McpToolMetadataReport {
    toolName: string;
    accessLevel: "read" | "write";
    safe: boolean;
    quarantined: boolean;
    severity: "none" | "medium" | "high";
    findings: Array<{
        code: string;
        severity: string;
        field: string;
        label: string;
    }>;
}
export interface McpAuditToolReport extends McpToolMetadataReport {
    etdiVersion: number;
    definitionSha256: string;
    pinnedDefinitionSha256: string;
    etdiDriftDetected: boolean;
    etdiOAuthMismatch: boolean;
    trustedOverride: boolean;
}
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
export declare function validateStdioCommand(command?: string, args?: unknown[]): {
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
export declare function convertJsonSchemaToGeminiParameters(schema?: Record<string, unknown> | null | undefined, depth?: number): Record<string, unknown>;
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
export declare function computeToolDefinitionSha256(tool?: McpToolLike): string;
export declare function computeEtdiOAuthBinding(connector?: McpConnectorLike, precomputedGw?: ReturnType<typeof normalizeGatewayAuthPolicy>): EtdiOAuthBinding;
export declare function pinDiscoveredToolsInCache(discoveryCache?: McpDiscoveryCacheLike | null, tools?: McpToolLike[], connector?: McpConnectorLike, { nowMs, forcePin, }?: {
    nowMs?: number;
    forcePin?: boolean;
}): {
    toolsTtlMs?: number;
    resourcesTtlMs?: number;
    cachedAtMs?: number;
    toolsExpiresAtMs?: number;
    resourcesExpiresAtMs?: number;
    cacheHits?: number;
    pinnedTools: Record<string, EtdiPinnedToolRecord>;
    etdiSummary: {
        totalPinned: number;
        driftCount: number;
        oauthMismatchCount: number;
        driftedTools: string[];
        oauthMismatchTools: string[];
        oauthBindingSha256: string;
        lastVerifiedAtMs: number;
    };
};
export declare function verifyToolAgainstEtdiPin(connector?: McpConnectorLike, toolName?: string): {
    ok: boolean;
    pinned: EtdiPinnedToolRecord | null;
    version: number;
    currentDefinitionSha256: string;
    currentOAuthBindingSha256: string;
    driftDetected: boolean;
    oauthMismatch: boolean;
    reason: string;
};
export declare function computeMcpManifestDigest(tools?: McpToolLike[], resources?: McpResourceLike[], opts?: {
    extensions?: {
        mcpAppsAdvertised?: boolean;
        [key: string]: unknown;
    };
}): string;
export declare function inspectMcpToolMetadata(tool?: McpToolLike, { connectorId, builtIn, reservedNames, peerToolNames, hasPeerCollision, }?: {
    connectorId?: string;
    builtIn?: boolean;
    reservedNames?: Set<string>;
    peerToolNames?: Set<string> | null;
    hasPeerCollision?: (lowerName: string) => boolean;
}): McpToolMetadataReport;
export declare function auditMcpConnectorSecurity(connector?: McpConnectorLike, allConnectors?: McpConnectorLike[], opts?: {
    gatewayAuthPolicy?: ReturnType<typeof normalizeGatewayAuthPolicy>;
}): {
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
    toolReports: McpAuditToolReport[];
    etdi: {
        totalPinned: number;
        driftedTools: string[];
        oauthMismatchTools: string[];
        oauthBindingSha256: string;
        pinnedTools: Record<string, EtdiPinnedToolRecord>;
    };
};
export declare function parseStreamableHttpMcpBody(contentType?: string, rawText?: string, targetId?: string | number | null): {
    ok: boolean;
    error: string;
    rpcError?: undefined;
    result?: undefined;
    message?: undefined;
} | {
    ok: boolean;
    error: string;
    rpcError: {};
    result?: undefined;
    message?: undefined;
} | {
    error?: undefined;
    rpcError?: undefined;
    ok: boolean;
    result: unknown;
    message: Record<string, unknown>;
};
export declare function formatMcpToolResultAsCitation(serverName: string, toolName: string, rawResult: unknown, existingSources?: McpCitationSource[], opts?: {
    title?: string;
    sourceId?: string;
    url?: string;
}): {
    textSummary: string;
    addedSources: any[];
    citeKey: any;
    allSources: any[];
};
export declare function buildMcpWriteApprovalRequest({ approvalId, callId, serverId, serverName, toolName, rawToolName, args, inputSchema, modelNodeId, jobId, runtime, }?: {
    approvalId?: string;
    callId?: string;
    serverId?: string;
    serverName?: string;
    toolName?: string;
    rawToolName?: string;
    args?: Record<string, unknown>;
    inputSchema?: Record<string, unknown> | null;
    modelNodeId?: string;
    jobId?: string;
    runtime?: string;
}): {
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
        args: Record<string, unknown>;
        inputSchema: Record<string, unknown>;
        summary: string;
        jobId: string;
        runtime: string;
    };
};
export declare function normalizeMcpConnectorPublic(raw?: McpConnectorLike | null | undefined, allConnectors?: McpConnectorLike[]): {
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
    args: string[];
    enabled: boolean;
    builtIn: boolean;
    untrustedExternalReads?: boolean | undefined;
    enabledRoles: string[];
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
    trustedTools: string[];
    faultInjection: {
        mode: string;
        probability: number;
        recoverOnRetry: boolean;
        delayMs: number;
    };
    interfaceDesign: {
        interfaceProfile: string;
        augmentDescriptions: boolean;
        pinnedTools: string[];
    };
    protocolProfile: {
        protocolVersion?: string;
        stateless?: boolean;
        handshakeMode?: string;
        negotiatedAt?: string;
        extensions: {
            asyncTasks: boolean;
            mcpAppsAdvertised: boolean;
            mcpAppsOptIn: boolean;
        };
    };
    gatewayAuthPolicy: import("./mcp-identity-gateway.js").GatewayAuthPolicy;
    discoveryCache?: {
        toolsTtlMs: number;
        resourcesTtlMs: number;
        cachedAtMs: number;
        toolsExpiresAtMs: number;
        resourcesExpiresAtMs: number;
        cacheHits: number;
        pinnedTools?: Record<string, EtdiPinnedToolRecord> | undefined;
        etdiSummary?: Record<string, unknown> | undefined;
    } | undefined;
    telemetry: object | null;
    designAudit: Record<string, unknown> | null;
    hasWebhookSecret: boolean;
    webhookSecretPreview: string;
    twoWayChannel?: import("./mcp-bidirectional-bridge.js").TwoWayChannelConfig | null | undefined;
    twoWayEvents?: unknown[] | undefined;
    pendingElicitations?: unknown[] | undefined;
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
        toolReports: McpAuditToolReport[];
        etdi: {
            totalPinned: number;
            driftedTools: string[];
            oauthMismatchTools: string[];
            oauthBindingSha256: string;
            pinnedTools: Record<string, EtdiPinnedToolRecord>;
        };
    };
    tools: {
        name: string;
        description: string;
        accessLevel: "read" | "write";
        annotations?: {
            [key: string]: unknown;
            destructiveHint?: boolean;
            readOnlyHint?: boolean;
        } | undefined;
        inputSchema: Record<string, unknown>;
    }[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
    prompts: import("./mcp-automcp.js").AutoMcpPromptDefinition[];
} | null;
//# sourceMappingURL=mcp-connector-core.d.ts.map