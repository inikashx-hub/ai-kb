export interface GatewayConnectorLike {
    id?: string;
    name?: string;
    transport?: string;
    endpoint?: string;
    builtIn?: boolean;
    authMethod?: string;
    hasAuth?: boolean;
    authToken?: string;
    headers?: Record<string, unknown>;
    writePolicy?: string;
    oauthMeta?: {
        tokenUrl?: string;
        oauthResource?: string;
        [key: string]: unknown;
    };
    gatewayAuthPolicy?: Partial<Record<keyof GatewayAuthPolicy, unknown>>;
}
export declare const GATEWAY_PERSONAS: readonly ['interactive_user', 'autonomous_agent'];
export type GatewayPersona = (typeof GATEWAY_PERSONAS)[number];
export declare const GATEWAY_CREDENTIAL_MODES: readonly ['google_sso_rfc8693', 'oauth21_pkce', 'byot', 'gyot', 'service_account', 'none'];
export type GatewayCredentialMode = (typeof GATEWAY_CREDENTIAL_MODES)[number];
export declare const GATEWAY_TOKEN_EXCHANGE_MODES: readonly ['auto', 'gateway_assertion', 'live_rfc8693'];
export type GatewayTokenExchangeMode = (typeof GATEWAY_TOKEN_EXCHANGE_MODES)[number];
export declare const RFC8693_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:token-exchange";
export declare const RFC8693_TOKEN_TYPE_ID = "urn:ietf:params:oauth:token-type:id_token";
export declare const RFC8693_TOKEN_TYPE_ACCESS = "urn:ietf:params:oauth:token-type:access_token";
export declare const RFC8693_TOKEN_TYPE_JWT = "urn:ietf:params:oauth:token-type:jwt";
export interface GatewayAuthPolicy {
    credentialMode: GatewayCredentialMode;
    allowInteractiveUser: boolean;
    allowAutonomousAgent: boolean;
    targetAudience: string;
    delegatedScopes: string[];
    rfc8693TokenEndpoint: string;
    tokenExchangeMode: GatewayTokenExchangeMode;
    maxTokenTtlSec: number;
}
export interface GoogleGatewayIdentity {
    authenticated: boolean;
    email?: string;
    subject?: string;
    displayName?: string;
    provider?: string;
    googleOfflineConfigured?: boolean;
    hasSubjectToken?: boolean;
}
export interface GatewayDelegationEvaluation {
    decision: 'allow' | 'require_hitl' | 'block';
    allowed: boolean;
    riskLevel: 'normal' | 'medium' | 'high' | 'critical';
    policyCode: string;
    reason: string;
    persona: GatewayPersona;
    credentialMode: GatewayCredentialMode;
    targetAudience: string;
    requestedScopes: string[];
    grantedScopes: string[];
    strippedScopes: string[];
    unauthenticatedRisk: boolean;
    policy: GatewayAuthPolicy;
}
export declare function normalizeGatewayPersona(raw: unknown): GatewayPersona;
export declare function normalizeGatewayCredentialMode(raw: unknown, connector?: GatewayConnectorLike): GatewayCredentialMode;
export declare function deriveConnectorTargetAudience(connector?: GatewayConnectorLike, override?: string): string;
export declare function parseGatewayScopes(raw: unknown): string[];
export declare function validateRfc8693EndpointUrl(rawUrl: string, allowLocalhost?: boolean): string;
export declare function normalizeGatewayAuthPolicy(rawPolicy?: Partial<Record<keyof GatewayAuthPolicy, unknown>> | null | undefined, connector?: GatewayConnectorLike): GatewayAuthPolicy;
export declare function buildRfc8693TokenExchangeParams({ subjectToken, subjectTokenType, audience, resource, scope, actorToken, actorTokenType, requestedTokenType, }?: {
    subjectToken?: string;
    subjectTokenType?: string;
    audience?: string;
    resource?: string;
    scope?: string | string[];
    actorToken?: string;
    actorTokenType?: string;
    requestedTokenType?: string;
}): Record<string, string>;
export declare function attenuateScopesForPersona(delegatedScopes?: string[], requestedScopes?: string[], opts?: {
    persona?: GatewayPersona;
    writePolicy?: string;
    toolAccessLevel?: string;
}): {
    grantedScopes: string[];
    strippedScopes: string[];
};
export declare function buildGatewayAssertionClaims({ subject, email, issuer, audience, persona, scopes, connectorId, ttlSec, jti, nowMs, }: {
    subject?: string;
    email?: string;
    issuer?: string;
    audience: string;
    persona?: GatewayPersona;
    scopes?: string[];
    connectorId?: string;
    ttlSec?: number;
    jti?: string;
    nowMs?: number;
}): {
    iss: string;
    sub: string;
    email?: string | undefined;
    aud: string;
    scope: string;
    act: {
        sub: string;
        persona: "autonomous_agent" | "interactive_user";
        connectorId?: string | undefined;
    };
    iat: number;
    exp: number;
    jti: string;
};
export declare function evaluateGatewayDelegationPolicy({ connector, googleIdentity, persona: rawPersona, requestedScopes, targetAudienceOverride, toolAccessLevel, strictRequireAuth, }?: {
    connector?: GatewayConnectorLike;
    googleIdentity?: GoogleGatewayIdentity | null;
    persona?: GatewayPersona | string;
    requestedScopes?: string[] | string;
    targetAudienceOverride?: string;
    toolAccessLevel?: string;
    strictRequireAuth?: boolean;
}): GatewayDelegationEvaluation;
export declare function summarizeGatewayAuthPosture(connectors?: GatewayConnectorLike[], googleIdentity?: GoogleGatewayIdentity | null): {
    totalConnectors: number;
    googleSsoCount: number;
    oauth21Count: number;
    byotCount: number;
    gyotCount: number;
    serviceAccountCount: number;
    unauthenticatedCount: number;
    interactiveReadyCount: number;
    autonomousReadyCount: number;
    governedPct: number;
    googleIdentity: {
        authenticated: boolean;
        email: string;
        subject: string;
        displayName: string;
        provider: string;
        googleOfflineConfigured: boolean;
    };
    perConnector: {
        id: string;
        name: string;
        transport: string;
        endpoint: string;
        credentialMode: "byot" | "google_sso_rfc8693" | "gyot" | "none" | "oauth21_pkce" | "service_account";
        allowInteractiveUser: boolean;
        allowAutonomousAgent: boolean;
        targetAudience: string;
        delegatedScopes: string[];
        rfc8693TokenEndpoint: string;
        unauthenticatedRisk: boolean;
    }[];
};
//# sourceMappingURL=mcp-identity-gateway.d.ts.map