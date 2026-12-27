/**
 * structural-policy.ts
 *
 * Pure cross-runtime structural safety enforcement (Node + Cloudflare Worker + Browser):
 *   1. Effect-typed tool capability manifest (`classifyToolCapabilities`)
 *   2. Canonical JSON serialization & SHA-256 argument binding (`computeArgDigestSha256Async`)
 *   3. Workspace file-level taint tracking & script/exec gate (`evaluateWorkspaceScriptAndExecGate`)
 *   4. Centralized approval requirement policy (`evaluateStructuralApprovalPolicy`)
 */
import { canonicalizeJson, sha256HexAsync } from './primitives.js';
export { canonicalizeJson, sha256HexAsync };
export declare const EFFECT_CLASSES: readonly string[];
/**
 * Canonical SHA-256 digest of a tool invocation's normalized name and arguments.
 */
export declare function computeArgDigestSha256Async(toolName?: string, args?: any): Promise<string>;
/**
 * Compute an approval-binding digest that covers job, approval, arguments, capability scope,
 * and current workspace taint digest.
 */
export declare function computeApprovalBindingDigestAsync({ jobId, approvalId, toolName, args, capabilityScope, workspaceTaintDigest, hardBlockCategory, tainted, varDigests, ifcLabel, ifcDecision, requiresEndorsement, requiresDeclassification, progentPolicyDigest, progentViolation, progentReauth, }?: {
    jobId?: string;
    approvalId?: string;
    toolName?: string;
    args?: any;
    capabilityScope?: string;
    workspaceTaintDigest?: string;
    hardBlockCategory?: string;
    tainted?: boolean;
    varDigests?: any[];
    ifcLabel?: any;
    ifcDecision?: string;
    requiresEndorsement?: boolean;
    requiresDeclassification?: boolean;
    progentPolicyDigest?: string;
    progentViolation?: string;
    progentReauth?: boolean;
    libosPolicy?: string;
}): Promise<string>;
/**
 * Deterministic effect-typed capability classification for every tool invocation.
 */
export declare function classifyToolCapabilities(toolName?: string, args?: any, meta?: any): {
    toolName: string;
    effectClasses: string[];
    capabilityScope: string;
    primaryRisk: string;
    hardBlocked: boolean;
    hardBlockCategory: string;
    hardBlockCategoryLabel: string;
    hardBlockReason: string;
    tainted: boolean;
    requiresPasskey: boolean;
    requiresStrictReview: boolean;
    networkPolicy: string;
    resolvedVarTags: any;
    varDigests: any;
    ifcLabel: import("./security-ifc.js").IfcLabel;
    ifcInputLabel: import("./security-ifc.js").IfcLabel;
    ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
};
export interface WorkspaceTaintEntry {
    path: string;
    source: string;
    reason: string;
    taintedAt: string;
    contentDigest: string;
}
export interface WorkspaceTaintMap {
    version: number;
    workspaceTainted: boolean;
    fileCount: number;
    files: Record<string, WorkspaceTaintEntry>;
    taintReasons: string[];
    updatedAt: string;
}
export declare function normalizeWorkspaceTaintMap(raw?: any): WorkspaceTaintMap;
export declare function markWorkspaceFileTainted(rawState?: any, filePath?: string, meta?: any): WorkspaceTaintMap;
export declare function getWorkspaceTaintDigest(rawState?: any): string;
export interface ScriptAstViolation {
    kind: string;
    symbol: string;
    label: string;
}
/**
 * Language-aware structural AST/token analyzer that catches dynamic reflection,
 * computed bracket lookups, importlib/getattr bypasses, and concatenated module names
 * that evade naive flat keyword regexes.
 */
export declare function inspectScriptAstSecurity(language?: string, rawCode?: string): {
    safe: boolean;
    violations: ScriptAstViolation[];
    hasDynamicReflection: boolean;
    hasStringConcatBypass: boolean;
    foldedCode?: undefined;
} | {
    safe: boolean;
    violations: ScriptAstViolation[];
    foldedCode: string;
    hasDynamicReflection: boolean;
    hasStringConcatBypass: boolean;
};
/**
 * Evaluates workspace script writes and command executions against multi-step
 * write-then-execute exfiltration chains, encoding obfuscation, and file taint.
 */
export declare function evaluateWorkspaceScriptAndExecGate({ toolName, args, workspaceTaint, turnTainted, turnTaintReasons, targetFileContent, workspaceProvenance, targetArtifactProvenance, targetContentsByPath, currentRunId, authorRole, claimedTrustRole, evidenceChainEntries, confirmed, }?: {
    toolName?: string;
    args?: any;
    workspaceTaint?: any;
    turnTainted?: boolean;
    turnTaintReasons?: any[];
    targetFileContent?: string;
    workspaceProvenance?: any;
    targetArtifactProvenance?: any;
    targetContentsByPath?: any;
    currentRunId?: string;
    authorRole?: string;
    claimedTrustRole?: string;
    evidenceChainEntries?: any;
    confirmed?: boolean;
}): {
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    findings: import("./security-guard.js").DlpFinding[];
    tampered?: undefined;
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    findings: {
        id: string;
        severity: 'critical';
        label: string;
        path: string;
        preview: string;
    }[];
    tampered?: undefined;
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    findings?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    astViolations: ScriptAstViolation[];
    tampered?: undefined;
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    taintedFileExecution?: undefined;
} | {
    findings?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tampered: boolean;
    privilegeEscalationDetected: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    libosAdmission: {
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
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
            expectedProvenanceHash: string;
            hasStoredProvenanceHash: boolean;
        };
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        decision: string;
        allowed: boolean;
        requireHitl: boolean;
        requiresPasskey: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        tampered: boolean;
        privilegeEscalationDetected: boolean;
        policy: string;
        reason: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        ifcFlow: {
            toolName: string;
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        requiresDeclassification?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
        } | undefined;
    };
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    findings?: undefined;
    tampered?: undefined;
    privilegeEscalationDetected?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    requiresEndorsement: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    libosAdmission: {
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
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
            expectedProvenanceHash: string;
            hasStoredProvenanceHash: boolean;
        };
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        decision: string;
        allowed: boolean;
        requireHitl: boolean;
        requiresPasskey: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        tampered: boolean;
        privilegeEscalationDetected: boolean;
        policy: string;
        reason: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        ifcFlow: {
            toolName: string;
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        requiresDeclassification?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
        } | undefined;
    };
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    findings?: undefined;
    tampered?: undefined;
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    taintedFileExecution: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    astViolations: ScriptAstViolation[];
};
/**
 * Computes structural approval policy & Passkey/digest binding requirements
 * for an action before pausing or creating an Action Card.
 */
export declare function evaluateStructuralApprovalPolicy({ toolName, args, meta, workspaceTaint, progentPolicy, }?: {
    toolName?: string;
    args?: any;
    meta?: any;
    workspaceTaint?: any;
    progentPolicy?: any;
}): Promise<{
    toolName: string;
    effectClasses: string[];
    capabilityScope: string;
    primaryRisk: string;
    hardBlocked: boolean;
    hardBlockCategory: string;
    hardBlockCategoryLabel: string;
    hardBlockReason: string;
    tainted: boolean;
    requiresStrictReview: boolean;
    networkPolicy: string;
    resolvedVarTags: any;
    varDigests: any;
    ifcLabel: import("./security-ifc.js").IfcLabel;
    ifcInputLabel: import("./security-ifc.js").IfcLabel;
    ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
    requiresDeclassification: boolean;
    endorsementReason: string;
    declassificationReason: string;
    ifcEndorsed: boolean;
    ifcDeclassified: boolean;
    matchedEndorsementId: string;
    matchedDeclassificationId: string;
    referencedArtifactIds: string[];
    requiresEndorsement: boolean;
    requiresPasskey: boolean;
    progentVerdict: import("./progent-policy.js").ProgentEvalResult | null;
    progentPolicyDigest: string;
    progentViolation: string;
    progentReauth: boolean;
    libosAdmission: {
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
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
            expectedProvenanceHash: string;
            hasStoredProvenanceHash: boolean;
        };
        requiresDeclassification?: undefined;
        authorRole?: undefined;
        ifcFlow?: undefined;
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        decision: string;
        allowed: boolean;
        requireHitl: boolean;
        requiresPasskey: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        tampered: boolean;
        privilegeEscalationDetected: boolean;
        policy: string;
        reason: string;
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        ifcFlow: {
            toolName: string;
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
    } | {
        chainCheck?: undefined;
        provenance?: undefined;
        requiresDeclassification?: undefined;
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
            ifcLabel: import("./security-ifc.js").IfcLabel;
            ifcInputLabel: import("./security-ifc.js").IfcLabel;
            ifcOutputLabel: import("./security-ifc.js").IfcLabel;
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
        } | undefined;
    } | null;
    argDigestSha256: string;
    workspaceTaintDigest: string;
    approvalBindingDigestSha256: string;
}>;
export interface MutatingToolPreviewReceipt {
    version: number;
    receiptId: string;
    jobId?: string;
    runId?: string;
    approvalId?: string;
    toolName: string;
    rawToolName: string;
    target: string;
    recipients: string[];
    diffSummary: string;
    previewArgs: Record<string, any>;
    effectClasses: string[];
    primaryRisk: string;
    argDigestSha256: string;
    approvalBindingDigestSha256: string;
    externalStateEpoch: string;
    commitDigestSha256: string;
    previewContentDigestSha256?: string;
    commitSignature?: string;
    verdicts: {
        camel: {
            hasHandles: boolean;
            tainted: boolean;
            handles: string[];
        };
        fides: {
            decision: string;
            requiresEndorsement: boolean;
            requiresDeclassification: boolean;
        };
        progent: {
            allowed: boolean;
            decision: string;
            violationKind: string;
            policyDigest: string;
        };
        financial: {
            decision: string;
            amountCents: number;
            currency: string;
            merchantOrigin: string;
        };
        dlp: {
            blocked: boolean;
            requiresConsent: boolean;
            tier: number;
        };
        libos: {
            allowed: boolean;
            policy: string;
            requiresEndorsement: boolean;
        };
        standing: {
            eligible: boolean;
        };
    };
    requiresPasskey: boolean;
    hardBlocked: boolean;
    createdAt: string;
}
export declare function buildMutatingToolPreviewReceipt({ receiptId, jobId, runId, approvalId, toolName, rawToolName, args, resolvedPreviewArgs, capabilityVars, policy, capabilityFlow, dlp, finGuard, libosAdmission, standingEligible, externalStateEpoch, hmacSecret, nowMs, }?: Record<string, any>): Promise<MutatingToolPreviewReceipt>;
export declare function verifyMutatingToolCommitReceipt({ receipt, jobId, runId, approvalId, toolName, args, submittedArgDigestSha256, submittedCommitDigest, externalStateEpoch, allowEditedArgs, hmacSecret, requireSignature, }?: {
    receipt?: MutatingToolPreviewReceipt | any;
    jobId?: string;
    runId?: string;
    approvalId?: string;
    toolName?: string;
    args?: any;
    submittedArgDigestSha256?: string;
    submittedCommitDigest?: string;
    externalStateEpoch?: string;
    allowEditedArgs?: boolean;
    hmacSecret?: string;
    requireSignature?: boolean;
}): Promise<{
    ok: boolean;
    status: number;
    code: string;
    reason: string;
    receiptId?: undefined;
    commitDigestSha256?: undefined;
    argDigestSha256?: undefined;
} | {
    status?: undefined;
    code?: undefined;
    reason?: undefined;
    ok: boolean;
    receiptId: string;
    commitDigestSha256: string;
    argDigestSha256: string;
}>;
//# sourceMappingURL=structural-policy.d.ts.map