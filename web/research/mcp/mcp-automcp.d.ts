export interface AutoMcpPromptArgument {
    name: string;
    description: string;
    required: boolean;
}
export interface AutoMcpPromptDefinition {
    name: string;
    title?: string;
    description: string;
    arguments: AutoMcpPromptArgument[];
    template?: string;
    source?: "custom" | "automcp_express" | "automcp_openapi" | "automcp_builtin";
    toolHints?: string[];
}
export interface AutoMcpRestBinding {
    toolName: string;
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    pathTemplate: string;
    pathParams: string[];
    queryParams: string[];
    bodyParams: string[];
    prunedFields: string[];
    repairedCount: number;
    source: "express" | "openapi";
}
export interface ExpressAutoMcpRouteDescriptor {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    path: string;
    toolName?: string;
    title?: string;
    description: string;
    tags?: string[];
    inputSchema?: Record<string, any>;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
}
export interface SchemaPruneRepairResult {
    schema: Record<string, any>;
    prunedFields: string[];
    repairedFields: string[];
    repairedCount: number;
}
export declare const INTERNAL_PRUNE_FIELD_PATTERNS: RegExp[];
export declare const DEFAULT_EXCLUDED_EXPRESS_PREFIXES: string[];
export declare const EXPRESS_AUTOMCP_ROUTE_DESCRIPTORS: ExpressAutoMcpRouteDescriptor[];
export declare function extractPathParamsFromTemplate(pathTemplate?: string): string[];
export declare function pruneAndRepairJsonSchema(rawSchema?: any, { pathParams, pruneInternalFields, strictAdditionalProperties, depth, }?: {
    pathParams?: string[];
    pruneInternalFields?: boolean;
    strictAdditionalProperties?: boolean;
    depth?: number;
}): SchemaPruneRepairResult;
export declare function sanitizeAutoMcpToolName(method?: string, pathTemplate?: string, explicitName?: string): string;
export declare function normalizeExpressRoutePath(rawPath?: string): string;
export declare function introspectExpressAppRoutes(app: any, { excludePrefixes, descriptors, }?: {
    excludePrefixes?: string[];
    descriptors?: ExpressAutoMcpRouteDescriptor[];
}): ExpressAutoMcpRouteDescriptor[];
export declare function deriveMcpToolsFromExpressRoutes(routes?: ExpressAutoMcpRouteDescriptor[], { maxTools, strictAdditionalProperties, }?: {
    maxTools?: number;
    strictAdditionalProperties?: boolean;
}): {
    tools: any[];
    routeBindings: AutoMcpRestBinding[];
    stats: {
        routeCount: number;
        toolCount: number;
        prunedFieldCount: number;
        repairedSchemaCount: number;
        readToolCount: number;
        writeToolCount: number;
    };
};
export declare function deriveMcpToolsFromOpenApiSpec(rawSpec: any, { maxTools, strictAdditionalProperties, }?: {
    maxTools?: number;
    strictAdditionalProperties?: boolean;
}): {
    ok: boolean;
    error?: string;
    title: string;
    version: string;
    description: string;
    baseUrl: string;
    tools: any[];
    routeBindings: AutoMcpRestBinding[];
    prompts: AutoMcpPromptDefinition[];
    stats: {
        operationCount: number;
        toolCount: number;
        prunedFieldCount: number;
        repairedSchemaCount: number;
        promptCount: number;
    };
};
export declare function normalizeMcpPromptDefinitions(rawPrompts?: any[]): AutoMcpPromptDefinition[];
export declare function deriveDefaultMcpPrompts({ serverId, serverName, serverDescription, tools, resources, customPrompts, source, }?: {
    serverId?: string;
    serverName?: string;
    serverDescription?: string;
    tools?: any[];
    resources?: any[];
    customPrompts?: any[];
    source?: AutoMcpPromptDefinition["source"];
}): AutoMcpPromptDefinition[];
export declare function resolveMcpPromptGet({ name, arguments: rawArgs, prompts, serverName, }?: {
    name?: string;
    arguments?: Record<string, any>;
    prompts?: AutoMcpPromptDefinition[];
    serverName?: string;
}): {
    ok: boolean;
    errorCode?: number;
    error?: string;
    result?: {
        description: string;
        messages: Array<{
            role: "user";
            content: {
                type: "text";
                text: string;
            };
        }>;
        _meta?: Record<string, any>;
    };
};
export declare function buildExpressOpenApiSpec(derivedTools?: any[], { title, version, serverUrl, description, }?: {
    title?: string;
    version?: string;
    serverUrl?: string;
    description?: string;
}): Record<string, any>;
//# sourceMappingURL=mcp-automcp.d.ts.map