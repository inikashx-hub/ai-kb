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
//# sourceMappingURL=fides-ifc.d.ts.map