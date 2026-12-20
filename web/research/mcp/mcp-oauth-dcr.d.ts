/**
 * Remote MCP OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 DCR / CIMD Helpers
 * & Plug-and-Play Marketplace + Official MCP Registry (server.json) Normalizers.
 * Pure runtime-agnostic ESM (browser + Worker + Node).
 */
export declare const MCP_REGISTRY_DEFAULT_URL = "https://registry.modelcontextprotocol.io/v0/servers";
export declare const MCP_ARXIV_SCALE_REFERENCES: {
    id: string;
    short: string;
    role: string;
}[];
export declare const MCP_MARKETPLACE_CATEGORIES: {
    id: string;
    label: string;
}[];
export declare const MCP_MARKETPLACE_CATALOG: ({
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
    transport?: undefined;
    command?: undefined;
    args?: undefined;
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    transport: string;
    endpoint: string;
    command: string;
    args: string[];
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
})[];
export declare function normalizeMarketplaceCategory(rawCategory?: string): string;
export declare function inferMcpacificCategory(text?: string): string;
export declare function filterMcpMarketplace(catalog?: ({
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
    transport?: undefined;
    command?: undefined;
    args?: undefined;
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    transport: string;
    endpoint: string;
    command: string;
    args: string[];
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
})[], { query, category }?: {
    query?: string;
    category?: string;
}): ({
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
    transport?: undefined;
    command?: undefined;
    args?: undefined;
} | {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    transport: string;
    endpoint: string;
    command: string;
    args: string[];
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
})[];
export declare function validateRemoteOAuthUrl(rawUrl?: string, { allowLocalhost }?: {
    allowLocalhost?: boolean;
}): {
    ok: boolean;
    error: string;
    url?: undefined;
    origin?: undefined;
    hostname?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    url: string;
    origin: string;
    hostname: string;
};
/**
 * Normalize an Official MCP Registry `server.json` record (v0 / v0.1 format: `{ server, _meta }` or direct object)
 * into a 1-click plug-and-play marketplace entry with SSRF-validated endpoints and command extraction.
 */
export declare function parseMcpRegistryServerEntry(rawEntry?: any, { allowLocalhost }?: {
    allowLocalhost?: boolean;
}): {
    providerId: string;
    connectorId: string;
    registryName: string;
    name: string;
    tagline: string;
    description: string;
    version: string;
    category: string;
    curated: boolean;
    source: string;
    isOfficial: boolean;
    transport: "stdio" | "streamable_http";
    endpoint: string;
    command: string;
    args: string[];
    oauthMode: string;
    oauth21Ready: boolean;
    supportsDcr: boolean;
    websiteUrl: string;
} | null;
export declare function normalizeMcpRegistrySearchResponse(payload?: any, { query, category, allowLocalhost }?: {
    query?: string;
    category?: string;
    allowLocalhost?: boolean;
}): {
    items: ({
        providerId: string;
        connectorId: string;
        name: string;
        tagline: string;
        category: string;
        curated: boolean;
        endpoint: string;
        oauthMode: string;
        oauth21Ready: boolean;
        supportsDcr: boolean;
        transport?: undefined;
        command?: undefined;
        args?: undefined;
    } | {
        providerId: string;
        connectorId: string;
        name: string;
        tagline: string;
        category: string;
        curated: boolean;
        transport: string;
        endpoint: string;
        command: string;
        args: string[];
        oauthMode: string;
        oauth21Ready: boolean;
        supportsDcr: boolean;
    })[];
    nextCursor: string;
};
export declare function mergeMcpMarketplaceWithRegistry({ catalog, registryItems, connectors, query, category, }?: {
    catalog?: any[];
    registryItems?: any[];
    connectors?: any[];
    query?: string;
    category?: string;
}): any[];
export declare function generatePkcePairAsync(): Promise<{
    codeVerifier: string;
    codeChallenge: string;
    codeChallengeMethod: string;
}>;
export declare function parseWwwAuthenticateResourceMetadata(headerValue?: string): {
    scheme: string;
    resourceMetadataUrl: string;
    scope: string;
    error: string;
};
export declare function buildProtectedResourceWellKnownUrls(resourceUrl?: string): string[];
export declare function normalizeProtectedResourceMetadata(raw?: any, fallbackResourceUrl?: string): {
    resource: string;
    resourceName: string;
    authorizationServers: any;
    scopesSupported: any;
    bearerMethodsSupported: any;
};
export declare function buildAuthServerWellKnownUrls(issuerUrl?: string): string[];
export declare function normalizeAuthorizationServerMetadata(raw?: any, issuerFallback?: string): {
    issuer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint: string;
    scopesSupported: any;
    tokenEndpointAuthMethodsSupported: any;
    codeChallengeMethodsSupported: any;
    supportsPkceS256: any;
    clientIdMetadataDocumentSupported: boolean;
};
export declare function buildDynamicClientRegistrationRequest({ redirectUri, clientName, clientUri, scopes, tokenEndpointAuthMethod, }?: {
    redirectUri?: string;
    clientName?: string;
    clientUri?: string;
    scopes?: string[] | string;
    tokenEndpointAuthMethod?: string;
}): Record<string, any>;
export declare function validateDynamicClientRegistrationResponse(json?: any): {
    ok: boolean;
    error: string;
    clientId?: undefined;
    clientSecret?: undefined;
    tokenEndpointAuthMethod?: undefined;
    clientSecretExpiresAt?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    clientId: string;
    clientSecret: string;
    tokenEndpointAuthMethod: string;
    clientSecretExpiresAt: number;
};
export declare function buildOAuth21AuthorizeUrl({ authorizationEndpoint, clientId, redirectUri, state, codeChallenge, codeChallengeMethod, resource, scopes, }?: {
    authorizationEndpoint?: string;
    clientId?: string;
    redirectUri?: string;
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    resource?: string;
    scopes?: string[] | string;
}): string;
export declare function buildClientMetadataDocument({ appUrl, redirectUri, clientName, scopes, }?: {
    appUrl?: string;
    redirectUri?: string;
    clientName?: string;
    scopes?: string[] | string;
}): {
    client_id: string;
    client_name: string;
    client_uri: string | undefined;
    redirect_uris: string[];
    grant_types: string[];
    response_types: string[];
    token_endpoint_auth_method: string;
    scope: string;
};
//# sourceMappingURL=mcp-oauth-dcr.d.ts.map