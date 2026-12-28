export declare const MCP_INTERFACE_PROFILES: {
    id: string;
    label: string;
    description: string;
}[];
export declare function normalizeInterfaceDesignConfig(cfg?: any): {
    interfaceProfile: string;
    augmentDescriptions: boolean;
    pinnedTools: any;
};
export declare function selectMcpGraniteToolSubset(tools?: any[], { targetCount, pinnedTools }?: {
    targetCount?: number;
    pinnedTools?: any[];
}): string[];
export declare function auditMcpToolDesignSmells(tool?: any, allTools?: any[]): {
    toolName: string;
    smells: {
        code: string;
        message: string;
    }[];
    smellCount: number;
    paramCount: number;
    documentedParamCount: number;
    geminiSchemaOk: boolean;
    schemaRichnessPct: number;
    descriptionScorePct: number;
};
export declare function augmentMcpToolDefinition(tool?: any, _opts?: any): any;
export declare function analyzeMcpInterfaceDesign(conn?: any, allConnectors?: any[]): {
    serverId: string;
    serverName: string;
    interfaceDesign: {
        interfaceProfile: string;
        augmentDescriptions: boolean;
        pinnedTools: any;
    };
    granularity: {
        toolCount: any;
        activeToolCount: number;
        readToolCount: number;
        writeToolCount: number;
        tierId: string;
        tierLabel: string;
        recommendation: string;
    };
    tokenBudget: {
        rawTokens: number;
        effectiveTokens: number;
        savedTokens: number;
        savedPct: number;
    };
    schemaRichnessPct: number;
    postSchemaRichnessPct: number;
    totalSmells: number;
    effectiveSmells: number;
    overlapPairs: {
        toolName: string;
        otherConnectorId: string;
        otherConnectorName: string;
        otherToolName: string;
    }[];
    protocolCapabilities: {
        protocolVersion: string;
        stateless: boolean;
        roundTripsPerCall: number;
        supportsAsyncTasks: boolean;
        supportsResources: boolean;
        transport: string;
        resourceCount: any;
        annotationCoveragePct: number;
        readToolCount: number;
        writeToolCount: number;
    };
    toolDesigns: any;
};
//# sourceMappingURL=mcp-design.d.ts.map