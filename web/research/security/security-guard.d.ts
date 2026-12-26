import { sha256HexSync } from "./primitives.js";
export interface InboundScanResult {
    text: string;
    wrappedText: string;
    flagged: boolean;
    risk: 'none' | 'medium' | 'high';
    score: number;
    reasons: string[];
    tagsNeutralized: number;
    hiddenCharsStripped: number;
}
export interface DlpFinding {
    tier: 'tier1' | 'tier2';
    id: string;
    label: string;
    path: string;
    preview: string;
}
export interface OutboundDlpResult {
    ok: boolean;
    blocked: boolean;
    requiresConsent: boolean;
    tier: 'clean' | 'tier1_block' | 'tier2_consent';
    riskLevel: 'normal' | 'high' | 'critical';
    findings: DlpFinding[];
    blockReason: string;
    warningSummary: string;
}
export interface SafeMcpDecision {
    decision: 'allow' | 'block' | 'require_hitl';
    requireHitl: boolean;
    riskLevel: 'normal' | 'high' | 'critical';
    policy: string;
    reason: string;
}
export interface KbPolicyContext {
    _normalizedKbPolicy?: boolean;
    enforced: boolean;
    allowQuarantined: boolean;
    allowRestricted: boolean;
    maxSensitivity: string;
    maxSensitivityRank: number;
    tenantId: string;
    allowedSubjects: Set<string> | null;
    deniedSubjects: Set<string> | null;
    allowedTopics: Set<string> | null;
    deniedTopics: Set<string> | null;
    allowedExams: Set<string> | null;
    sanitizeExcerpts: boolean;
    hasExplicitScopeRules: boolean;
}
export declare function scanAndSanitizeInboundContent(rawText?: string, { sourceKind, sourceName, maxChars }?: {
    sourceKind?: string;
    sourceName?: string;
    maxChars?: number;
}): InboundScanResult;
export declare function shouldRunOutOfBandAudit(scanResult: Partial<InboundScanResult> | null | undefined): boolean;
export declare function buildInboundInjectionAuditPayload(text?: string, scanResult?: Partial<InboundScanResult> | null): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            maliciousInjection: {
                type: string;
            };
            confidence: {
                type: string;
            };
            reason: {
                type: string;
            };
        };
        required: string[];
    };
};
export declare function parseInboundInjectionAuditResult(raw: any): {
    malicious: boolean;
    confidence: number;
    reason: string;
};
interface TextLeaf {
    path: string;
    text: string;
}
export declare function decodeObfuscatedPayloads(rawText?: string): string[];
export declare function scrubSecretsFromText(text?: string, knownSecrets?: string[]): string;
export declare function inspectOutboundPayloadDlp(toolName?: string, args?: Record<string, any>, precomputed?: {
    leaves: TextLeaf[];
    decodedByLeaf: string[][];
}): OutboundDlpResult;
export declare function inspectStreamingPayloadDlp({ method, url, headers, bodyText, allowedDomains, }?: {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[]>;
    bodyText?: string;
    allowedDomains?: string[];
}): {
    ok: boolean;
    blocked: boolean;
    reasonCode: string;
    tier: string;
    blockReason: string;
    findings: DlpFinding[];
};
export declare function isEncryptedSecretEnvelope(value?: string): boolean;
export declare function encryptSecretPayloadAsync(value: unknown, secret: string): Promise<string>;
export declare function decryptSecretPayloadAsync<T = any>(sealed: string, secret: string): Promise<T | null>;
export declare function isSafePreviewImageDataUrl(raw?: string): boolean;
export declare function assessMemoryPoisoningRisk(noteText?: string, { existingMemory, tainted }?: {
    existingMemory?: string;
    tainted?: boolean;
}): {
    safe: boolean;
    quarantine: boolean;
    severity: "high" | "medium" | "none";
    riskScore: number;
    reasons: string[];
};
export declare function inspectToolArgumentSecurity(toolName?: string, args?: Record<string, any>, precomputed?: {
    leaves: TextLeaf[];
    decodedByLeaf: string[][];
}): {
    safe: boolean;
    findings: {
        id: string;
        severity: 'critical';
        label: string;
        path: string;
        preview: string;
    }[];
};
export declare function evaluateIntentBoundToolAuth({ toolName, args, userIntentText, taintedReasons, accessLevel, connector, }?: {
    toolName?: string;
    args?: Record<string, any>;
    userIntentText?: string;
    taintedReasons?: string[];
    accessLevel?: string;
    connector?: any;
}): SafeMcpDecision;
export declare function evaluateSafeMcpLookahead({ toolName, args, isAutonomous, taintedReasons, accessLevel, userIntentText, connector, }?: {
    toolName?: string;
    args?: Record<string, any>;
    isAutonomous?: boolean;
    taintedReasons?: string[];
    accessLevel?: string;
    userIntentText?: string;
    connector?: any;
}): SafeMcpDecision;
export declare function normalizeKbPolicyContext(policy?: any): KbPolicyContext;
export declare function evaluateKbItemPolicy(target: any, policy?: any, { isShardMeta }?: {
    isShardMeta?: boolean;
}): {
    allowed: boolean;
    code: string;
    reason: string;
};
export declare function filterKbItemsByPolicy<T = any>(items?: T[], policy?: any, { isShardMeta }?: {
    isShardMeta?: boolean;
}): {
    allowedItems: T[];
    blockedCount: number;
    blockedByCode: Record<string, number>;
};
export declare function sanitizeKbExcerptForContext(rawText?: string, { sourceKind, sourceName, maxChars }?: {
    sourceKind?: string;
    sourceName?: string;
    maxChars?: number;
}): {
    text: string;
    rawCleanedText: string;
    flagged: boolean;
    risk: "high" | "medium" | "none";
    reasons: string[];
    tagsNeutralized: number;
    hiddenCharsStripped: number;
};
export { sha256HexSync };
export declare function sha256Hex(input?: string | Uint8Array): Promise<string>;
//# sourceMappingURL=security-guard.d.ts.map