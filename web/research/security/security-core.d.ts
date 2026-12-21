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
export declare function decodeObfuscatedPayloads(rawText?: string): string[];
export declare function scrubSecretsFromText(text?: string, knownSecrets?: string[]): string;
export declare function inspectOutboundPayloadDlp(toolName?: string, args?: Record<string, any>): OutboundDlpResult;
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
export declare function inspectToolArgumentSecurity(toolName?: string, args?: Record<string, any>): {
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
/**
 * Dynamic Information-Flow Control (IFC) implementing the Fides model (arXiv:2505.23643):
 *   1. Product lattice of (confidentiality, integrity) labels with join (LUB) and meet (GLB)
 *   2. Source & sink IFC policies for tools, messages, capability variables, and run_artifacts
 *   3. Explicit Endorsement and Declassification primitives
 *   4. Per-run IFC state tracking across messages, artifacts, and checkpoints
 */
export declare const IFC_CONFIDENTIALITY_LEVELS: readonly ["public", "internal", "external_connector", "private_workspace", "secret"];
export declare const IFC_INTEGRITY_LEVELS: readonly ["untrusted_raw", "quarantined_structured", "workspace_tainted", "trusted_internal", "endorsed_verified"];
export type IfcConfidentialityLevel = (typeof IFC_CONFIDENTIALITY_LEVELS)[number];
export type IfcIntegrityLevel = (typeof IFC_INTEGRITY_LEVELS)[number];
export interface IfcLabel {
    confidentiality: IfcConfidentialityLevel;
    integrity: IfcIntegrityLevel;
    declassifiedFrom?: IfcConfidentialityLevel;
    endorsedFrom?: IfcIntegrityLevel;
    provenance?: string;
}
export declare function normalizeConfidentiality(raw: unknown, fallback?: IfcConfidentialityLevel): IfcConfidentialityLevel;
export declare function normalizeIntegrity(raw: unknown, fallback?: IfcIntegrityLevel): IfcIntegrityLevel;
export declare function confidentialityRank(level: unknown): number;
export declare function integrityRank(level: unknown): number;
export declare function normalizeIfcLabel(raw?: any, fallback?: {
    confidentiality?: string;
    integrity?: string;
}): IfcLabel;
export declare function joinConfidentiality(a: unknown, b: unknown): IfcConfidentialityLevel;
export declare function meetIntegrity(a: unknown, b: unknown): IfcIntegrityLevel;
export declare function joinIfcLabels(labels?: Array<Partial<IfcLabel> | null | undefined>, fallback?: {
    confidentiality?: string;
    integrity?: string;
}): IfcLabel;
export declare function confidentialityLeq(sourceConf: unknown, maxConf: unknown): boolean;
export declare function integrityGeq(sourceInt: unknown, requiredInt: unknown): boolean;
export declare function flowsTo(sourceLabel?: any, sinkPolicy?: any): {
    ok: boolean;
    confidentialityOk: boolean;
    integrityOk: boolean;
    violationKind: string;
    sourceLabel: IfcLabel;
    sinkPolicy: {
        maxConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        requiredIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    };
    reason: string;
};
export declare function classifySourceIfcLabel(toolName?: string, meta?: Record<string, any>): IfcLabel;
export declare function classifySinkIfcPolicy(toolName?: string, effectClasses?: string[], meta?: Record<string, any>): {
    toolName: string;
    requiredIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    maxConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
    enforcesIntegrity: boolean;
    enforcesConfidentiality: boolean;
    isProcessExec: boolean;
    isExternalMutation: boolean;
    isNetEgress: boolean;
};
export declare function redactTextForSafeDeclassification(text?: string, { knownSecrets, redactPii, maxSummaryChars }?: {
    knownSecrets?: string[];
    redactPii?: boolean;
    maxSummaryChars?: number;
}): {
    ok: boolean;
    safeSummary: string;
    redactionsCount: number;
    redactedCategories: string[];
    hasResidualTier1Secret: boolean;
    dlpReason: string;
};
export declare function normalizeIfcEndorsementRecord(rec?: any): {
    kind: 'endorsement';
    endorsementId: string;
    targetKind: string;
    toolName: string;
    argDigestSha256: string;
    artifactId: string;
    varId: string;
    sourceDigestSha256: string;
    fromIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    toIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    authorizedBy: string;
    approvalId: string;
    jobId: string;
    runId: string;
    reason: string;
    issuedAt: string;
    expiresAtMs: number;
    brokerSignature: string;
} | null;
export declare function normalizeIfcDeclassificationRecord(rec?: any): {
    kind: 'declassification';
    declassificationId: string;
    sourceArtifactId: string;
    derivedArtifactId: string;
    sourceDigestSha256: string;
    summaryDigestSha256: string;
    fromConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
    toConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
    preservedIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    toolName: string;
    argDigestSha256: string;
    scope: string;
    authorizedBy: string;
    approvalId: string;
    jobId: string;
    runId: string;
    reason: string;
    redactionsCount: number;
    issuedAt: string;
    expiresAtMs: number;
    brokerSignature: string;
} | null;
export declare function buildIfcEndorsementRecord(opts?: Record<string, any>): {
    kind: 'endorsement';
    endorsementId: string;
    targetKind: string;
    toolName: string;
    argDigestSha256: string;
    artifactId: string;
    varId: string;
    sourceDigestSha256: string;
    fromIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    toIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    authorizedBy: string;
    approvalId: string;
    jobId: string;
    runId: string;
    reason: string;
    issuedAt: string;
    expiresAtMs: number;
    brokerSignature: string;
} | null;
export declare function buildIfcDeclassificationRecord(opts?: Record<string, any>): {
    kind: 'declassification';
    declassificationId: string;
    sourceArtifactId: string;
    derivedArtifactId: string;
    sourceDigestSha256: string;
    summaryDigestSha256: string;
    fromConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
    toConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
    preservedIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
    toolName: string;
    argDigestSha256: string;
    scope: string;
    authorizedBy: string;
    approvalId: string;
    jobId: string;
    runId: string;
    reason: string;
    redactionsCount: number;
    issuedAt: string;
    expiresAtMs: number;
    brokerSignature: string;
} | null;
export declare function computeIfcAttestationHmacAsync(secret?: string, payload?: Record<string, any>): Promise<string>;
export declare function verifyIfcAttestationHmacAsync(secret?: string, payload?: Record<string, any>, signatureHex?: string): Promise<boolean>;
export declare function doesEndorsementMatchFlow(endorsement: any, target?: Record<string, any>): boolean;
export declare function doesDeclassificationMatchFlow(declassification: any, target?: Record<string, any>): boolean;
export declare function normalizeRunIfcState(raw?: any): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: any;
    artifactLabels: Record<string, IfcLabel>;
    endorsements: any;
    declassifications: any;
};
export declare function recordRunIfcEvent(rawState?: any, evt?: Record<string, any>): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: any;
    artifactLabels: Record<string, IfcLabel>;
    endorsements: any;
    declassifications: any;
};
export declare function addIfcEndorsementToState(rawState?: any, endorsement?: Record<string, any>): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: any;
    artifactLabels: Record<string, IfcLabel>;
    endorsements: any;
    declassifications: any;
};
export declare function addIfcDeclassificationToState(rawState?: any, declassification?: Record<string, any>): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: any;
    artifactLabels: Record<string, IfcLabel>;
    endorsements: any;
    declassifications: any;
};
export declare function extractArtifactIdsFromArgs(args?: any, depth?: number): string[];
export declare function evaluateIfcToolFlow({ toolName, args, effectClasses, meta, resolvedVarTags, ifcState, }?: {
    toolName?: string;
    args?: Record<string, any>;
    effectClasses?: string[];
    meta?: Record<string, any>;
    resolvedVarTags?: any[];
    ifcState?: any;
}): {
    toolName: string;
    ifcLabel: IfcLabel;
    ifcInputLabel: IfcLabel;
    ifcOutputLabel: IfcLabel;
    ifcSinkPolicy: {
        toolName: string;
        requiredIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        maxConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        enforcesIntegrity: boolean;
        enforcesConfidentiality: boolean;
        isProcessExec: boolean;
        isExternalMutation: boolean;
        isNetEgress: boolean;
    };
    ifcDecision: string;
    requiresEndorsement: boolean;
    requiresDeclassification: boolean;
    endorsementReason: string;
    declassificationReason: string;
    ifcEndorsed: boolean;
    ifcDeclassified: boolean;
    matchedEndorsementId: any;
    matchedDeclassificationId: any;
    referencedArtifactIds: string[];
    canonicalFlowDigestSeed: string;
};
export declare function computeIfcLabelDigestSha256Async(label?: any): Promise<string>;
/**
 * Cross-runtime Agent libOS (arXiv:2606.03895) three-plane runtime substrate:
 *   Plane 1: Operation Admission
 *   Plane 2: Information Flow & Provenance Binding
 *   Plane 3: Durable Evidence Plane
 */
export { sha256HexSync };
export declare const LIBOS_SUBSTRATE_VERSION = 1;
export declare const LIBOS_GENESIS_EVIDENCE_HASH: string;
export declare const LIBOS_TRUST_ROLES: readonly ["external_untrusted", "self_authored", "autonomous_routine", "worker", "user_endorsed", "coordinator", "system"];
export type LibOsTrustRole = (typeof LIBOS_TRUST_ROLES)[number];
export declare const LIBOS_PRIVILEGED_REPLAY_ROLES: Set<string>;
export declare function sha256Hex(input?: string | Uint8Array): Promise<string>;
export declare function normalizeTrustRole(role?: string, fallback?: LibOsTrustRole): LibOsTrustRole;
export declare function trustRoleRank(role?: string): number;
export declare function compareTrustRoles(a?: string, b?: string): number;
export declare function minTrustRole(a?: string, b?: string): LibOsTrustRole;
export declare function isPrivilegedTrustRole(role?: string): boolean;
export declare function classifyWorkspaceArtifactKind(relPath?: string): 'workspace_file' | 'workspace_skill' | 'workspace_script';
export declare function isSelfAuthoredExecutionTarget(relPath?: string): boolean;
export declare function computeEvidenceHashSync(entryPayload?: Record<string, any>): string;
export declare function normalizeEvidenceEntry(raw?: any, prevEvidenceHashFallback?: string): {
    version: number;
    runId: string;
    seq: number;
    round: number;
    plane: string;
    eventKind: string;
    toolName: string;
    status: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    artifactKind: string;
    artifactKey: string;
    contentDigestSha256: string;
    provenanceHash: string;
    admissionDecision: string;
    ifcLabelDigest: string;
    progentPolicyDigest: string;
    summaryDigestSha256: string;
    prevEvidenceHash: string;
    evidenceHash: string;
    expectedEvidenceHash: string;
    createdAt: string;
};
export declare function createEvidenceEntrySync(raw?: Record<string, any>, prevEvidenceHash?: string | undefined): {
    version: number;
    runId: string;
    seq: number;
    round: number;
    plane: string;
    eventKind: string;
    toolName: string;
    status: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    artifactKind: string;
    artifactKey: string;
    contentDigestSha256: string;
    provenanceHash: string;
    admissionDecision: string;
    ifcLabelDigest: string;
    progentPolicyDigest: string;
    summaryDigestSha256: string;
    prevEvidenceHash: string;
    expectedEvidenceHash: string;
    createdAt: string;
    evidenceHash: string;
};
export declare function verifyEvidenceChainSync(entries?: any[]): {
    ok: boolean;
    valid: boolean;
    entryCount: number;
    headEvidenceHash: string;
    brokenAtSeq: number | null;
    reason: string;
    tamperedEntries: Array<{
        seq: number;
        reason: string;
    }>;
};
export declare function resolveTrustCeilingForAuthor({ authorRole, selfAuthored, tainted, endorsed, }?: {
    authorRole?: string;
    selfAuthored?: boolean;
    tainted?: boolean;
    endorsed?: boolean;
}): LibOsTrustRole;
export declare function createArtifactProvenanceRecord({ artifactKind, artifactKey, content, contentDigestSha256, runId, jobId, stepSeq, round, toolName, authorRole, claimedTrustRole, selfAuthored, tainted, taintReason, ifcLabel, inputVarDigests, parentEvidenceHash, stepEvidenceHash, endorsed, endorsementId, endorsedBy, endorsedAt, createdAt, }?: Record<string, any>): {
    version: number;
    artifactKind: string;
    artifactKey: string;
    runId: string;
    jobId: string;
    stepSeq: number;
    round: number;
    toolName: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    selfAuthored: boolean;
    tainted: boolean;
    taintReason: string;
    ifcLabel: IfcLabel;
    inputVarDigests: string[];
    contentDigestSha256: string;
    parentEvidenceHash: string;
    stepEvidenceHash: string;
    endorsed: boolean;
    endorsementId: string;
    endorsedBy: string;
    endorsedAt: string;
    createdAt: string;
    provenanceHash: string;
    escalationAttempted: boolean;
    rejectedClaimedTrustRole: string;
};
export declare function normalizeArtifactProvenanceRecord(raw?: any): {
    version: number;
    artifactKind: string;
    artifactKey: string;
    runId: string;
    jobId: string;
    stepSeq: number;
    round: number;
    toolName: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    selfAuthored: boolean;
    tainted: boolean;
    taintReason: string;
    ifcLabel: IfcLabel;
    inputVarDigests: any;
    contentDigestSha256: string;
    parentEvidenceHash: string;
    stepEvidenceHash: string;
    endorsed: boolean;
    endorsementId: string;
    endorsedBy: string;
    endorsedAt: string;
    createdAt: string;
    provenanceHash: string;
    expectedProvenanceHash: string;
    hasStoredProvenanceHash: boolean;
} | null;
export declare function verifyArtifactProvenanceSync(rawRecord?: any, { actualContent, actualDigestSha256, expectedStepEvidenceHash, claimedTrustRole, }?: {
    actualContent?: unknown;
    actualDigestSha256?: string;
    expectedStepEvidenceHash?: string;
    claimedTrustRole?: string;
}): {
    ok: boolean;
    valid: boolean;
    tampered: boolean;
    missing: boolean;
    privilegeEscalationDetected: boolean;
    reason: string;
    effectiveTrustRole?: undefined;
    trustCeiling?: undefined;
    record?: undefined;
} | {
    ok: boolean;
    valid: boolean;
    tampered: boolean;
    missing: boolean;
    privilegeEscalationDetected: boolean;
    reason: string;
    record: {
        version: number;
        artifactKind: string;
        artifactKey: string;
        runId: string;
        jobId: string;
        stepSeq: number;
        round: number;
        toolName: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        selfAuthored: boolean;
        tainted: boolean;
        taintReason: string;
        ifcLabel: IfcLabel;
        inputVarDigests: any;
        contentDigestSha256: string;
        parentEvidenceHash: string;
        stepEvidenceHash: string;
        endorsed: boolean;
        endorsementId: string;
        endorsedBy: string;
        endorsedAt: string;
        createdAt: string;
        provenanceHash: string;
        expectedProvenanceHash: string;
        hasStoredProvenanceHash: boolean;
    };
    effectiveTrustRole?: undefined;
    trustCeiling?: undefined;
} | {
    ok: boolean;
    valid: boolean;
    tampered: boolean;
    missing: boolean;
    privilegeEscalationDetected: boolean;
    reason: string;
    effectiveTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustCeiling: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    record: {
        version: number;
        artifactKind: string;
        artifactKey: string;
        runId: string;
        jobId: string;
        stepSeq: number;
        round: number;
        toolName: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        selfAuthored: boolean;
        tainted: boolean;
        taintReason: string;
        ifcLabel: IfcLabel;
        inputVarDigests: any;
        contentDigestSha256: string;
        parentEvidenceHash: string;
        stepEvidenceHash: string;
        endorsed: boolean;
        endorsementId: string;
        endorsedBy: string;
        endorsedAt: string;
        createdAt: string;
        provenanceHash: string;
        expectedProvenanceHash: string;
        hasStoredProvenanceHash: boolean;
    };
};
export declare function endorseLibOsArtifact(rawRecord?: any, { endorsementId, endorsedBy, nowIso, actualContent, }?: {
    endorsementId?: string;
    endorsedBy?: string;
    nowIso?: string;
    actualContent?: unknown;
}): {
    ok: boolean;
    error: string;
    tampered?: undefined;
    provenance?: undefined;
} | {
    ok: boolean;
    tampered: boolean;
    error: string;
    provenance?: undefined;
} | {
    tampered?: undefined;
    error?: undefined;
    ok: boolean;
    provenance: {
        version: number;
        artifactKind: string;
        artifactKey: string;
        runId: string;
        jobId: string;
        stepSeq: number;
        round: number;
        toolName: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        selfAuthored: boolean;
        tainted: boolean;
        taintReason: string;
        ifcLabel: IfcLabel;
        inputVarDigests: string[];
        contentDigestSha256: string;
        parentEvidenceHash: string;
        stepEvidenceHash: string;
        endorsed: boolean;
        endorsementId: string;
        endorsedBy: string;
        endorsedAt: string;
        createdAt: string;
        provenanceHash: string;
        escalationAttempted: boolean;
        rejectedClaimedTrustRole: string;
    };
};
export declare function normalizeWorkspaceProvenanceManifest(raw?: any): {
    version: number;
    artifacts: Record<string, any>;
    updatedAt: string;
};
export declare function upsertWorkspaceArtifactProvenance(manifest?: any, recordInput?: Record<string, any>): {
    manifest: {
        version: number;
        artifacts: Record<string, any>;
        updatedAt: string;
    };
    record: {
        version: number;
        artifactKind: string;
        artifactKey: string;
        runId: string;
        jobId: string;
        stepSeq: number;
        round: number;
        toolName: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        selfAuthored: boolean;
        tainted: boolean;
        taintReason: string;
        ifcLabel: IfcLabel;
        inputVarDigests: string[];
        contentDigestSha256: string;
        parentEvidenceHash: string;
        stepEvidenceHash: string;
        endorsed: boolean;
        endorsementId: string;
        endorsedBy: string;
        endorsedAt: string;
        createdAt: string;
        provenanceHash: string;
        escalationAttempted: boolean;
        rejectedClaimedTrustRole: string;
    };
};
export declare function bindMemoryProvenanceSync({ memoryKind, memoryKey, summary, runId, jobId, stepSeq, round, toolName, authorRole, claimedTrustRole, selfAuthored, tainted, taintReason, parentEvidenceHash, stepEvidenceHash, endorsed, endorsementId, endorsedBy, endorsedAt, createdAt, }?: Record<string, any>): {
    version: number;
    artifactKind: string;
    artifactKey: string;
    runId: string;
    jobId: string;
    stepSeq: number;
    round: number;
    toolName: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    selfAuthored: boolean;
    tainted: boolean;
    taintReason: string;
    ifcLabel: IfcLabel;
    inputVarDigests: string[];
    contentDigestSha256: string;
    parentEvidenceHash: string;
    stepEvidenceHash: string;
    endorsed: boolean;
    endorsementId: string;
    endorsedBy: string;
    endorsedAt: string;
    createdAt: string;
    provenanceHash: string;
    escalationAttempted: boolean;
    rejectedClaimedTrustRole: string;
};
export declare function evaluateLibOsOperationAdmission({ toolName, args, currentRunId, authorRole, claimedTrustRole, workspaceProvenance, targetArtifactProvenance, targetContentsByPath, evidenceChainEntries, confirmed, ifcState, effectClasses, meta, }?: Record<string, any>): {
    decision: string;
    allowed: boolean;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tampered: boolean;
    privilegeEscalationDetected: boolean;
    policy: string;
    reason: string;
    chainCheck: {
        ok: boolean;
        valid: boolean;
        entryCount: number;
        headEvidenceHash: string;
        brokenAtSeq: number | null;
        reason: string;
        tamperedEntries: Array<{
            seq: number;
            reason: string;
        }>;
    };
    provenance?: undefined;
} | {
    chainCheck?: undefined;
    decision: string;
    allowed: boolean;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tampered: boolean;
    privilegeEscalationDetected: boolean;
    policy: string;
    reason: string;
    provenance?: undefined;
} | {
    chainCheck?: undefined;
    decision: string;
    allowed: boolean;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tampered: boolean;
    privilegeEscalationDetected: boolean;
    policy: string;
    reason: string;
    provenance: {
        version: number;
        artifactKind: string;
        artifactKey: string;
        runId: string;
        jobId: string;
        stepSeq: number;
        round: number;
        toolName: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        selfAuthored: boolean;
        tainted: boolean;
        taintReason: string;
        ifcLabel: IfcLabel;
        inputVarDigests: any;
        contentDigestSha256: string;
        parentEvidenceHash: string;
        stepEvidenceHash: string;
        endorsed: boolean;
        endorsementId: string;
        endorsedBy: string;
        endorsedAt: string;
        createdAt: string;
        provenanceHash: string;
        expectedProvenanceHash: string;
        hasStoredProvenanceHash: boolean;
    };
} | {
    chainCheck?: undefined;
    provenance?: undefined;
    decision: string;
    allowed: boolean;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tampered: boolean;
    privilegeEscalationDetected: boolean;
    policy: string;
    reason: string;
    authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
    ifcFlow?: {
        toolName: string;
        ifcLabel: IfcLabel;
        ifcInputLabel: IfcLabel;
        ifcOutputLabel: IfcLabel;
        ifcSinkPolicy: {
            toolName: string;
            requiredIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            maxConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            enforcesIntegrity: boolean;
            enforcesConfidentiality: boolean;
            isProcessExec: boolean;
            isExternalMutation: boolean;
            isNetEgress: boolean;
        };
        ifcDecision: string;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        endorsementReason: string;
        declassificationReason: string;
        ifcEndorsed: boolean;
        ifcDeclassified: boolean;
        matchedEndorsementId: any;
        matchedDeclassificationId: any;
        referencedArtifactIds: string[];
        canonicalFlowDigestSeed: string;
    } | undefined;
};
//# sourceMappingURL=security-core.d.ts.map