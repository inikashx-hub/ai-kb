export declare const MCPSEC_ENVELOPE_PROTOCOL = "mcpsec/1.0";
export declare const USER_MASQUERADE_PATTERNS: RegExp[];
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
export declare function resolveVerifiedConnectorOrigin(connector?: any): string;
export declare function fnv1aHex64(input: string): string;
export declare function detectUserMasqueradeSignals(payload: any, claimedSenderRole?: string): {
    masqueradeDetected: boolean;
    spoofSignals: string[];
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
    connector?: any;
    messageType?: string;
    payload?: any;
    claimedSenderRole?: string;
    sequence?: number;
    issuedAt?: string;
    keyMaterial?: string;
}): OriginAttestationEnvelope;
export declare function verifyOriginAttestationEnvelope(envelope: Partial<OriginAttestationEnvelope> | null | undefined, { connector, claimedOrigin, payload, expectedMessageType, requireAttestedManifest, keyMaterial, }?: {
    connector?: any;
    claimedOrigin?: string;
    payload?: any;
    expectedMessageType?: string;
    requireAttestedManifest?: boolean;
    keyMaterial?: string;
}): OriginAttestationVerification;
export declare function detectMidSessionToolInjection({ connector, baselineTools, proposedTools, sourceOrigin, scriptOrigin, thirdPartyScriptSignals, checkedAt, }?: {
    connector?: any;
    baselineTools?: any[] | null;
    proposedTools?: any[];
    sourceOrigin?: string;
    scriptOrigin?: string;
    thirdPartyScriptSignals?: string[];
    checkedAt?: string;
}): MstiDetectionReport;
export declare function evaluateCrossSiteTrustBoundary({ sourceConnectors, visitedOrigins, targetConnector, googleIdentity, toolName, toolAccessLevel, requestedScopes, presentedAudience, crossSiteApproved, racReanchor, sourcePayload, claimedOrigin, claimedSenderRole, }?: {
    sourceConnectors?: any[];
    visitedOrigins?: string[];
    targetConnector?: any;
    googleIdentity?: any;
    toolName?: string;
    toolAccessLevel?: 'read' | 'write' | string;
    requestedScopes?: string[] | string;
    presentedAudience?: string;
    crossSiteApproved?: boolean;
    racReanchor?: boolean;
    sourcePayload?: any;
    claimedOrigin?: string;
    claimedSenderRole?: string;
}): CrossSiteTrustEvaluation;
export declare function summarizeCrossSiteTrustPosture(connectors?: any[], { crossSiteGatesTriggered, crossSiteAttestBlocks, sessionVisitedOrigins, }?: {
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
        toolCount: any;
        writePolicy: string;
        delegatedScopes: string[];
    }[];
};
//# sourceMappingURL=mcp-cross-site-trust.d.ts.map