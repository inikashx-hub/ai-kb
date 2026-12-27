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
export interface IfcSinkPolicyInput {
    maxConfidentiality?: unknown;
    requiredIntegrity?: unknown;
}
export interface IfcFlowTargetInput {
    nowMs?: number;
    requiredIntegrity?: unknown;
    maxConfidentiality?: unknown;
    approvalId?: string;
    argDigestSha256?: string;
    toolName?: string;
    artifactIds?: string[];
    varIds?: string[];
    varDigests?: string[];
    hasExplicitConfidentialArg?: boolean;
    runId?: string;
    jobId?: string;
    requireBrokerSignature?: boolean;
}
export interface IfcResolvedVarTag {
    varId?: string;
    contentDigestSha256?: string;
    confidentiality?: unknown;
    integrity?: unknown;
}
export interface IfcToolFlowMeta {
    sourceIfcLabel?: unknown;
    integrity?: unknown;
    structured?: boolean;
    untrusted?: boolean;
    builtIn?: boolean;
    transport?: string;
    untrustedExternalReads?: boolean;
    targetConfidentiality?: unknown;
    taintedFile?: boolean;
    maxConfidentialityOverride?: unknown;
    requiredIntegrityOverride?: unknown;
    ifcState?: unknown;
    artifactLabels?: Record<string, unknown>;
    ifcSourceLabels?: unknown[];
    ifcInputLabel?: unknown;
    tainted?: boolean;
    workspaceTainted?: boolean;
    taintedFileExecution?: boolean;
    taintedReasons?: unknown[];
    ifcContextLabel?: unknown;
    ifcEndorsements?: unknown[];
    ifcDeclassifications?: unknown[];
    approvalId?: string;
    argDigestSha256?: string;
    [key: string]: unknown;
}
export declare function normalizeIfcLabel(raw?: unknown, fallback?: {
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
export declare function flowsTo(sourceLabel?: unknown, sinkPolicy?: IfcSinkPolicyInput): {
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
export declare function classifySourceIfcLabel(toolName?: string, meta?: IfcToolFlowMeta): IfcLabel;
export declare function classifySinkIfcPolicy(toolName?: string, effectClasses?: string[], meta?: IfcToolFlowMeta): {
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
export declare function normalizeIfcEndorsementRecord(raw?: unknown): {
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
export declare function normalizeIfcDeclassificationRecord(raw?: unknown): {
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
export declare function buildIfcEndorsementRecord(opts?: Record<string, unknown>): {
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
export declare function buildIfcDeclassificationRecord(opts?: Record<string, unknown>): {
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
export declare function computeIfcAttestationHmacAsync(secret?: string, payload?: Record<string, unknown>): Promise<string>;
export declare function verifyIfcAttestationHmacAsync(secret?: string, payload?: Record<string, unknown>, signatureHex?: string): Promise<boolean>;
export declare function doesEndorsementMatchFlow(endorsement: unknown, target?: IfcFlowTargetInput): boolean;
export declare function doesDeclassificationMatchFlow(declassification: unknown, target?: IfcFlowTargetInput): boolean;
export declare function normalizeRunIfcState(raw?: unknown): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: {
        round: number;
        role: string;
        toolName: string;
        callId: string;
        artifactId: string;
        varId: string;
        confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        createdAt: string;
    }[];
    artifactLabels: Record<string, IfcLabel>;
    endorsements: {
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
    }[];
    declassifications: {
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
    }[];
};
export interface RunIfcEventInput {
    label?: unknown;
    toolName?: string;
    meta?: IfcToolFlowMeta;
    artifactId?: string;
    round?: number;
    role?: string;
    callId?: string;
    varId?: string;
    [key: string]: unknown;
}
export declare function recordRunIfcEvent(rawState?: unknown, evt?: RunIfcEventInput): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: {
        round: number;
        role: string;
        toolName: string;
        callId: string;
        artifactId: string;
        varId: string;
        confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        createdAt: string;
    }[];
    artifactLabels: Record<string, IfcLabel>;
    endorsements: {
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
    }[];
    declassifications: {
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
    }[];
};
export declare function addIfcEndorsementToState(rawState?: unknown, endorsement?: Record<string, unknown>): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: {
        round: number;
        role: string;
        toolName: string;
        callId: string;
        artifactId: string;
        varId: string;
        confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        createdAt: string;
    }[];
    artifactLabels: Record<string, IfcLabel>;
    endorsements: {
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
    }[];
    declassifications: {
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
    }[];
};
export declare function addIfcDeclassificationToState(rawState?: unknown, declassification?: Record<string, unknown>): {
    version: number;
    ambientLabel: IfcLabel;
    messageLabels: {
        round: number;
        role: string;
        toolName: string;
        callId: string;
        artifactId: string;
        varId: string;
        confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        createdAt: string;
    }[];
    artifactLabels: Record<string, IfcLabel>;
    endorsements: {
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
    }[];
    declassifications: {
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
    }[];
};
export declare function extractArtifactIdsFromArgs(args?: unknown, depth?: number, seen?: WeakSet<object>, budget?: {
    steps: number;
}): string[];
export declare function evaluateIfcToolFlow({ toolName, args, effectClasses, meta, resolvedVarTags, ifcState, }?: {
    toolName?: string;
    args?: Record<string, unknown>;
    effectClasses?: string[];
    meta?: IfcToolFlowMeta;
    resolvedVarTags?: IfcResolvedVarTag[];
    ifcState?: unknown;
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
    matchedEndorsementId: string;
    matchedDeclassificationId: string;
    referencedArtifactIds: string[];
    canonicalFlowDigestSeed: string;
};
export declare function computeIfcLabelDigestSha256Async(label?: unknown): Promise<string>;
//# sourceMappingURL=security-ifc.d.ts.map