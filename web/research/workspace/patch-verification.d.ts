/**
 * RETRACE + Parallel Aspect Verifiers for independent patch verification (pure logic).
 *
 * Step 1: Deterministic gates (syntax/tsc diagnostics, targeted tests, security audit,
 *         and boundary dev-server probe when UI files changed).
 * Step 2: Independent blind verification:
 *   (a) Backward reconstruction infers what the diff solves WITHOUT seeing the user prompt.
 *   (b) Reconciliation compares inferred intent against the actual user request.
 *   (c) Parallel Aspect Verifiers score correctness, edge cases, security, and backward compatibility.
 */
export declare const PATCH_VERIFICATION_ASPECTS: readonly ['correctness', 'edge_cases', 'security', 'backward_compatibility'];
export type PatchVerificationAspect = (typeof PATCH_VERIFICATION_ASPECTS)[number];
export declare function detectUiFilesChanged(paths?: readonly string[]): string[];
export declare function buildRetraceReconstructionPrompt(input: {
    diff?: string;
    changedFiles?: readonly string[];
}): string;
export declare function buildRetraceReconciliationPrompt(input: {
    originalRequest?: string;
    reconstructed?: {
        inferredIntent?: string;
        modifiedBehaviors?: readonly string[];
        assumptions?: readonly string[];
        confidence?: number;
    } | null;
    changedFiles?: readonly string[];
}): string;
export declare function buildAspectVerifierPrompt(input: {
    aspect: PatchVerificationAspect;
    diff?: string;
    changedFiles?: readonly string[];
    originalRequest?: string;
    deterministicSummary?: string;
}): string;
export interface RetraceReconstructionResult {
    ok: boolean;
    inferredIntent: string;
    modifiedBehaviors: string[];
    assumptions: string[];
    confidence: number;
    parseError?: string;
}
export declare function parseRetraceReconstruction(rawText: unknown): RetraceReconstructionResult;
export interface RetraceReconciliationResult {
    ok: boolean;
    aligned: boolean;
    score: number;
    matchSummary: string;
    gaps: string[];
    unintendedChanges: string[];
    verdict: 'pass' | 'warn' | 'fail';
    parseError?: string;
}
export declare function parseRetraceReconciliation(rawText: unknown): RetraceReconciliationResult;
export interface AspectVerifierResult {
    ok: boolean;
    aspect: PatchVerificationAspect;
    passed: boolean;
    score: number;
    findings: string[];
    recommendations: string[];
    parseError?: string;
}
export declare function parseAspectVerifierResult(rawText: unknown, aspect?: PatchVerificationAspect): AspectVerifierResult;
export interface PatchVerificationReportInput {
    changedFiles?: readonly string[];
    uiFilesChanged?: readonly string[];
    deterministic: {
        diagnostics?: {
            ok?: boolean;
            errorCount?: number;
            warningCount?: number;
            summary?: string;
        };
        tests?: {
            ok?: boolean;
            skipped?: boolean;
            exitCode?: number;
            command?: string;
        };
        security?: {
            ok?: boolean;
            passed?: boolean;
            findingCount?: number;
            summary?: string;
        };
        uiProbe?: {
            ok?: boolean;
            skipped?: boolean;
            needed?: boolean;
            url?: string;
            summary?: string;
        } | null;
    };
    reconstruction?: RetraceReconstructionResult | null;
    reconciliation?: RetraceReconciliationResult | null;
    aspects?: readonly AspectVerifierResult[];
    dra?: {
        flaggedHunks?: number;
        autoRevertCandidateIds?: readonly string[];
        churnRatio?: number;
        summary?: string;
    } | null;
    jointValidation?: {
        status: 'pass' | 'weak_tests' | 'not_reproduced' | 'patch_failed' | 'skipped';
        passed: boolean;
        jointValidationRate: number;
        baseRed: boolean | null;
        patchGreen: boolean | null;
        mutantsKilled: boolean | null;
        mutationKillScore: number | null;
        vacuousTestWarning: boolean;
        reproTestCommand: string;
        feedback: string[];
        summary: string;
    } | null;
    mutationCheck?: {
        ok: boolean;
        skipped: boolean;
        skippedReason?: string;
        totalGenerated: number;
        totalExecuted: number;
        killedCount: number;
        survivedCount: number;
        timeoutCount: number;
        errorCount: number;
        killScore: number;
        minKillScore: number;
        passed: boolean;
        vacuousTestWarning: boolean;
        summary: string;
        survivingMutants?: readonly unknown[];
        results?: readonly unknown[];
    } | null;
    strictMutationGate?: boolean;
    revealFeedback?: string;
    blindSkippedReason?: string;
    blindError?: string;
}
export declare function computePatchVerificationReport(input: PatchVerificationReportInput): {
    verified: boolean;
    verdict: "fail" | "pass" | "warn";
    score: number;
    changedFiles: string[];
    uiFilesChanged: string[];
    blockers: string[];
    warnings: string[];
    deterministic: {
        passed: boolean;
        diagnostics: {
            passed: boolean;
            errorCount: number;
            warningCount: number;
        };
        tests: {
            passed: boolean;
            skipped: boolean;
            exitCode: number;
            command: string;
        };
        security: {
            passed: boolean;
            findingCount: number;
            summary: string;
        };
        uiProbe: {
            required: boolean;
            passed: boolean;
            skipped: boolean;
            url?: string | undefined;
            summary?: string | undefined;
        };
    };
    blindVerifierFailed?: boolean | undefined;
    retrace: {
        status: string;
        error?: string | undefined;
        skippedReason?: string | undefined;
        reconstruction: RetraceReconstructionResult | null;
        reconciliation: RetraceReconciliationResult | null;
    };
    aspects: any[];
    dra: {
        flaggedHunks: number;
        autoRevertCandidateIds: any[];
        churnRatio: number;
        summary: string;
    } | null;
    jointValidation?: {
        status: 'pass' | 'weak_tests' | 'not_reproduced' | 'patch_failed' | 'skipped';
        passed: boolean;
        jointValidationRate: number;
        baseRed: boolean | null;
        patchGreen: boolean | null;
        mutantsKilled: boolean | null;
        mutationKillScore: number | null;
        vacuousTestWarning: boolean;
        reproTestCommand: string;
        feedback: string[];
        summary: string;
    } | undefined;
    mutationCheck?: {
        ok: boolean;
        skipped: boolean;
        skippedReason?: string;
        totalGenerated: number;
        totalExecuted: number;
        killedCount: number;
        survivedCount: number;
        timeoutCount: number;
        errorCount: number;
        killScore: number;
        minKillScore: number;
        passed: boolean;
        vacuousTestWarning: boolean;
        summary: string;
        survivingMutants?: readonly unknown[];
        results?: readonly unknown[];
    } | undefined;
    revealFeedback?: string | undefined;
    verifiedAt: string;
};
//# sourceMappingURL=patch-verification.d.ts.map