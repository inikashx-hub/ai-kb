import { USER_MASQUERADE_PATTERNS, detectUserMasqueradeSignals } from './mcp-bidirectional-bridge.js';
export { USER_MASQUERADE_PATTERNS, detectUserMasqueradeSignals };
export declare const MCPSEC_ENVELOPE_PROTOCOL = "mcpsec/1.0";
export interface OriginAttestationEnvelope {
    protocol: string;
    messageType: string;
    senderRole: 'external_origin';
    claimedSenderRole: string;
    connectorId: string;
    connectorName: string;
    verifiedOrigin: string;
    targetAudience: string;
    manifestDigest: string;
    attestationTag: string;
    payloadDigest: string;
    sequence: number;
    issuedAt: string;
    originAttested: boolean;
    masqueradeDetected: boolean;
    spoofSignals: string[];
}
export interface OriginAttestationVerification {
    valid: boolean;
    decision: 'allow' | 'block';
    policyCode: string;
    reason: string;
    verifiedOrigin: string;
    targetAudience: string;
    masqueradeDetected: boolean;
    originMismatch: boolean;
    attestationMismatch: boolean;
    spoofSignals: string[];
}
export interface MstiToolModification {
    toolName: string;
    reasons: string[];
    severity: 'medium' | 'high' | 'critical';
    baselineAccess: 'read' | 'write';
    proposedAccess: 'read' | 'write';
    addedFields: string[];
}
export interface MstiDetectionReport {
    connectorId: string;
    connectorName: string;
    verifiedOrigin: string;
    scriptOrigin: string;
    mstiDetected: boolean;
    quarantineRequired: boolean;
    riskLevel: 'none' | 'medium' | 'high' | 'critical';
    baselineDigest: string;
    proposedDigest: string;
    addedTools: Array<{
        toolName: string;
        accessLevel: 'read' | 'write';
        reason: string;
        severity: 'high' | 'critical';
    }>;
    removedTools: string[];
    modifiedTools: MstiToolModification[];
    findings: Array<{
        code: string;
        severity: 'medium' | 'high' | 'critical';
        toolName?: string;
        message: string;
    }>;
    checkedAt: string;
    summary: string;
}
export interface CrossSiteTrustEvaluation {
    decision: 'allow' | 'require_hitl' | 'block';
    allowed: boolean;
    requiresHitl: boolean;
    policyCode: string;
    reason: string;
    sharedIdentitySub: string;
    sourceOrigins: string[];
    sourceConnectorIds: string[];
    targetOrigin: string;
    targetConnectorId: string;
    toolName: string;
    toolAccessLevel: 'read' | 'write';
    originLocked: boolean;
    mstiBlocked: boolean;
    crossOriginHopDetected: boolean;
    grantedScopes: string[];
    strippedScopes: string[];
}
export interface TrustToolLike {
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
export interface TrustMstiReportLike {
    mstiDetected?: boolean;
    quarantineRequired?: boolean;
    riskLevel?: string;
    summary?: string;
}
export interface TrustConnectorLike {
    id?: string;
    name?: string;
    endpoint?: string;
    builtIn?: boolean;
    attestedDigest?: string;
    driftDetected?: boolean;
    writePolicy?: string;
    tools?: TrustToolLike[];
    attestedToolsSnapshot?: TrustToolLike[];
    resources?: Array<{
        uri?: string;
        name?: string;
        description?: string;
        mimeType?: string;
        [key: string]: unknown;
    }>;
    mstiReport?: TrustMstiReportLike;
    twoWayChannel?: {
        origin?: string;
        [key: string]: unknown;
    };
    gatewayAuthPolicy?: Record<string, unknown> & {
        targetAudience?: string;
    };
    oauthMeta?: {
        oauthResource?: string;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export interface TrustGoogleIdentityLike {
    authenticated?: boolean;
    subject?: string;
    email?: string;
}
export declare function resolveVerifiedConnectorOrigin(connector?: TrustConnectorLike): string;
export declare function getHostAttestationKeyStatus(): {
    source: 'env' | 'ephemeral' | 'unset';
    persistent: boolean;
};
export declare function computeEnvelopeAttestationTag(fields: {
    protocol: string;
    messageType: string;
    senderRole: string;
    connectorId: string;
    verifiedOrigin: string;
    targetAudience: string;
    manifestDigest: string;
    payloadDigest: string;
    sequence: number;
}, keyMaterial?: string): string;
export declare function issueOriginAttestationEnvelope({ connector, messageType, payload, claimedSenderRole, sequence, issuedAt, keyMaterial, }?: {
    connector?: TrustConnectorLike;
    messageType?: string;
    payload?: unknown;
    claimedSenderRole?: string;
    sequence?: number;
    issuedAt?: string;
    keyMaterial?: string;
}): OriginAttestationEnvelope;
export declare function verifyOriginAttestationEnvelope(envelope: Partial<OriginAttestationEnvelope> | null | undefined, { connector, claimedOrigin, payload, expectedMessageType, requireAttestedManifest, requireAttestationTag, keyMaterial, }?: {
    connector?: TrustConnectorLike;
    claimedOrigin?: string;
    payload?: unknown;
    expectedMessageType?: string;
    requireAttestedManifest?: boolean;
    requireAttestationTag?: boolean;
    keyMaterial?: string;
}): OriginAttestationVerification;
export declare function detectMidSessionToolInjection({ connector, baselineTools, proposedTools, sourceOrigin, scriptOrigin, thirdPartyScriptSignals, checkedAt, }?: {
    connector?: TrustConnectorLike;
    baselineTools?: TrustToolLike[] | null;
    proposedTools?: TrustToolLike[];
    sourceOrigin?: string;
    scriptOrigin?: string;
    thirdPartyScriptSignals?: string[];
    checkedAt?: string;
}): MstiDetectionReport;
export declare function evaluateCrossSiteTrustBoundary({ sourceConnectors, visitedOrigins, targetConnector, googleIdentity, toolName, toolAccessLevel, requestedScopes, presentedAudience, crossSiteApproved, racReanchor, sourcePayload, claimedOrigin, claimedSenderRole, }?: {
    sourceConnectors?: TrustConnectorLike[];
    visitedOrigins?: string[];
    targetConnector?: TrustConnectorLike;
    googleIdentity?: TrustGoogleIdentityLike;
    toolName?: string;
    toolAccessLevel?: 'read' | 'write' | string;
    requestedScopes?: string[] | string;
    presentedAudience?: string;
    crossSiteApproved?: boolean;
    racReanchor?: boolean;
    sourcePayload?: unknown;
    claimedOrigin?: string;
    claimedSenderRole?: string;
}): CrossSiteTrustEvaluation;
export declare function summarizeCrossSiteTrustPosture(connectors?: TrustConnectorLike[], { crossSiteGatesTriggered, crossSiteAttestBlocks, sessionVisitedOrigins, }?: {
    crossSiteGatesTriggered?: number;
    crossSiteAttestBlocks?: number;
    sessionVisitedOrigins?: string[];
}): {
    totalConnectors: number;
    attestedOriginsCount: number;
    mstiFlaggedCount: number;
    originLockedCount: number;
    crossSiteGatesTriggered: number;
    crossSiteAttestBlocks: number;
    sessionVisitedOrigins: string[];
    sites: {
        id: string;
        name: string;
        verifiedOrigin: string;
        targetAudience: string;
        originLocked: boolean;
        attested: boolean;
        driftDetected: boolean;
        mstiDetected: boolean;
        mstiRiskLevel: string;
        mstiSummary: string;
        toolCount: number;
        writePolicy: string;
        delegatedScopes: string[];
    }[];
};
//# sourceMappingURL=mcp-cross-site-trust.d.ts.map