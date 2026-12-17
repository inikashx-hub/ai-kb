/**
 * COMA: Context-Isolated Compression & Budget Partitioning (arXiv:2510.22963)
 *
 * Enforces structural separation between:
 *   1. `trusted_policy`      (non-compressible: root goal, standing rules, policy anchors)
 *   2. `trusted_workspace`   (internal reasoning, workspace/KB tools, user messages)
 *   3. `untrusted_external`  (web, email, drive, MCP, capability-quarantined reads)
 *
 * Guarantees anti-spoofing precedence (untrusted external outputs can NEVER
 * self-promote to `trusted_policy` via spoofed XML tags) and protects 100% of
 * the policy floor before sizing untrusted & workspace compression pools.
 */
export declare const COMA_VERSION = 1;
export declare const DEFAULT_UNTRUSTED_SHARE_RATIO = 0.25;
export declare const DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS = 4000;
export declare const COMPRESSION_PARTITIONS: Readonly<{
    readonly TRUSTED_POLICY: 'trusted_policy';
    readonly TRUSTED_WORKSPACE: 'trusted_workspace';
    readonly UNTRUSTED_EXTERNAL: 'untrusted_external';
}>;
export type CompressionPartition = (typeof COMPRESSION_PARTITIONS)[keyof typeof COMPRESSION_PARTITIONS];
export declare function sanitizeUntrustedCompressionSnippet(text?: string, maxLen?: number): string;
export declare function classifyTurnCompressionPartition(turn: any, turnIdx?: number): {
    partition: "untrusted_external";
    isTrustedPolicy: boolean;
    isUntrustedExternal: boolean;
    nonCompressible: boolean;
    spoofAttemptDetected: boolean;
    reason: string;
} | {
    partition: "trusted_policy";
    isTrustedPolicy: boolean;
    isUntrustedExternal: boolean;
    nonCompressible: boolean;
    spoofAttemptDetected: boolean;
    reason: string;
} | {
    partition: "trusted_workspace";
    isTrustedPolicy: boolean;
    isUntrustedExternal: boolean;
    nonCompressible: boolean;
    spoofAttemptDetected: boolean;
    reason: string;
};
export declare function partitionTurnsForCompression(turns?: any[]): {
    classifications: ({
        partition: "untrusted_external";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    } | {
        partition: "trusted_policy";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    } | {
        partition: "trusted_workspace";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    })[];
    trustedPolicyIndices: number[];
    trustedWorkspaceIndices: number[];
    untrustedExternalIndices: number[];
    stats: {
        totalTurns: number;
        trustedPolicyCount: number;
        trustedWorkspaceCount: number;
        untrustedExternalCount: number;
        spoofAttemptsDetected: number;
    };
};
export declare function computeIsolatedCompressionBudgets({ totalMaxTokens, totalMaxBytes, trustedPolicyTokens, trustedPolicyBytes, untrustedShareRatio, }?: {
    totalMaxTokens?: number;
    totalMaxBytes?: number;
    trustedPolicyTokens?: number;
    trustedPolicyBytes?: number;
    untrustedShareRatio?: number;
}): {
    isolated: boolean;
    policyFloorProtected: boolean;
    totalMaxTokens: number;
    totalMaxBytes: number;
    trustedPolicyTokens: number;
    trustedPolicyBytes: number;
    remainingTokens: number;
    remainingBytes: number;
    untrustedShareRatio: number;
    untrustedMaxTokens: number;
    trustedWorkspaceMaxTokens: number;
    untrustedMaxBytes: number;
    trustedWorkspaceMaxBytes: number;
};
export declare function buildIsolatedRollingSummaryInputs({ previousSummary, middleTurns, maxPreviousSummaryChars, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    maxPreviousSummaryChars?: number;
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): {
    previousSummary: string;
    trustedWorkspaceLines: string[];
    untrustedExternalLines: string[];
    trustedText: string;
    untrustedText: string;
    skippedTrustedPolicyCount: number;
    spoofAttemptsFiltered: number;
};
export declare function partitionSystemPromptBudgets({ trustedPolicyText, trustedWorkspaceText, untrustedDynamicText, maxTotalChars, untrustedDynamicMaxChars, }?: {
    trustedPolicyText?: string;
    trustedWorkspaceText?: string;
    untrustedDynamicText?: string;
    maxTotalChars?: number;
    untrustedDynamicMaxChars?: number;
}): {
    trustedPolicyText: string;
    trustedWorkspaceText: string;
    untrustedDynamicText: string;
    budgets: {
        policyFloorProtected: boolean;
        maxTotalChars: number;
        trustedPolicyChars: number;
        trustedWorkspaceChars: number;
        untrustedDynamicChars: number;
        untrustedDynamicMaxChars: number;
    };
};
export declare function boundSystemInstructionPreservingTrustedPolicy({ systemInstruction, staticPrefix, dynamicTail, maxChars, }?: {
    systemInstruction?: string;
    staticPrefix?: string;
    dynamicTail?: string;
    maxChars?: number;
}): {
    systemInstruction: string;
    truncatedDynamicChars: number;
    policyFloorProtected: boolean;
};
export declare function enforceComaBudgetOnQuarantineRequest({ trustedHeader, untrustedPayload, sourceOrigin, maxInputChars, }?: {
    trustedHeader?: string;
    untrustedPayload?: string;
    sourceOrigin?: string;
    maxInputChars?: number;
}): {
    systemInstruction: string;
    untrustedContent: string;
    prompt: string;
    comaBudget: {
        isolated: boolean;
        policyFloorProtected: boolean;
        trustedHeaderChars: number;
        untrustedMaxChars: number;
        untrustedActualChars: number;
        untrustedTruncatedChars: number;
    };
};
//# sourceMappingURL=coma-budget.d.ts.map