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
    ifcLabel: import("./fides-ifc.js").IfcLabel;
    ifcInputLabel: import("./fides-ifc.js").IfcLabel;
    ifcOutputLabel: import("./fides-ifc.js").IfcLabel;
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
    tampered?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    findings: import("./security-core.js").DlpFinding[];
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    tampered?: undefined;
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
    privilegeEscalationDetected?: undefined;
    requiresEndorsement?: undefined;
    libosAdmission?: undefined;
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    tampered?: undefined;
    findings?: undefined;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    tainted: boolean;
    forceOffline: boolean;
    policy: string;
    reason: string;
    astViolations: ScriptAstViolation[];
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
    } | {
        provenance?: undefined;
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
            ifcLabel: import("./fides-ifc.js").IfcLabel;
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
        provenance?: undefined;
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
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        ifcFlow?: {
            toolName: string;
            ifcLabel: import("./fides-ifc.js").IfcLabel;
            ifcInputLabel: import("./fides-ifc.js").IfcLabel;
            ifcOutputLabel: import("./fides-ifc.js").IfcLabel;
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
    };
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    tampered?: undefined;
    findings?: undefined;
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
    } | {
        provenance?: undefined;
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
            ifcLabel: import("./fides-ifc.js").IfcLabel;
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
        provenance?: undefined;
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
        authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        ifcFlow?: {
            toolName: string;
            ifcLabel: import("./fides-ifc.js").IfcLabel;
            ifcInputLabel: import("./fides-ifc.js").IfcLabel;
            ifcOutputLabel: import("./fides-ifc.js").IfcLabel;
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
    };
    taintedFileExecution?: undefined;
    astViolations?: undefined;
} | {
    tampered?: undefined;
    findings?: undefined;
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
    ifcLabel: import("./fides-ifc.js").IfcLabel;
    ifcInputLabel: import("./fides-ifc.js").IfcLabel;
    ifcOutputLabel: import("./fides-ifc.js").IfcLabel;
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
    matchedEndorsementId: any;
    matchedDeclassificationId: any;
    referencedArtifactIds: string[];
    requiresEndorsement: boolean;
    requiresPasskey: boolean;
    progentVerdict: import("./progent-policy.js").ProgentEvalResult;
    progentPolicyDigest: string;
    progentViolation: string;
    progentReauth: boolean;
    libosAdmission: {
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
    } | {
        provenance?: undefined;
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
            ifcLabel: import("./fides-ifc.js").IfcLabel;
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
    argDigestSha256: string;
    workspaceTaintDigest: string;
    approvalBindingDigestSha256: string;
}>;
//# sourceMappingURL=structural-policy.d.ts.map