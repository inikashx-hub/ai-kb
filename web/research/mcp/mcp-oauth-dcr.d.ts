/**
 * Remote MCP OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 DCR Helpers
 * & Marketplace Catalog. Pure runtime-agnostic ESM (browser + Worker + Node).
 */
export declare const MCP_MARKETPLACE_CATEGORIES: {
    id: string;
    label: string;
}[];
export declare const MCP_MARKETPLACE_CATALOG: {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    supportsDcr: boolean;
}[];
export declare function filterMcpMarketplace(catalog?: {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    supportsDcr: boolean;
}[], { query, category }?: {
    query?: string;
    category?: string;
}): {
    providerId: string;
    connectorId: string;
    name: string;
    tagline: string;
    category: string;
    curated: boolean;
    endpoint: string;
    oauthMode: string;
    supportsDcr: boolean;
}[];
export declare function validateRemoteOAuthUrl(rawUrl?: string, { allowLocalhost }?: {
    allowLocalhost?: boolean;
}): {
    url?: undefined;
    ok: boolean;
    error: string;
    origin?: undefined;
    hostname?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    url: string;
    origin: string;
    hostname: string;
};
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
    client_uri: string;
    redirect_uris: string[];
    grant_types: string[];
    response_types: string[];
    token_endpoint_auth_method: string;
    scope: string;
};
//# sourceMappingURL=mcp-oauth-dcr.d.ts.map