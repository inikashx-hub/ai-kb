/**
 * coma-budget.ts
 *
 * CompressionAttack / COMA (arXiv:2510.22963):
 * Isolated Compression Budgets Against Adversarial Information Loss
 *
 * Structural invariant:
 *   Never compress or budget trusted system prompts, standing rules, or security policies
 *   in the same token/character budget as untrusted external web, email, Drive, webhook,
 *   or third-party MCP outputs.
 *
 *   - `trusted_policy`: non-compressible floor (100% reserved before any compression/trimming)
 *   - `trusted_workspace`: isolated compressible pool for local workspace/reasoning history
 *   - `untrusted_external`: strictly bounded isolated pool capped by `untrustedShareRatio`
 *
 * Anti-spoofing precedence:
 *   Untrusted external provenance is checked BEFORE trusted-policy tag detection so an
 *   attacker embedding `<standing-rules>`, `<system-policy>`, `<progent-policy>`, or
 *   `<focus-knowledge>` inside external web/email/MCP payloads cannot elevate those turns
 *   into the non-compressible trusted partition.
 */
export declare const COMA_VERSION = 1;
export declare const COMPRESSION_PARTITIONS: Readonly<{
    readonly TRUSTED_POLICY: 'trusted_policy';
    readonly TRUSTED_WORKSPACE: 'trusted_workspace';
    readonly UNTRUSTED_EXTERNAL: 'untrusted_external';
}>;
export type CompressionPartition = typeof COMPRESSION_PARTITIONS.TRUSTED_POLICY | typeof COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE | typeof COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL;
export declare const DEFAULT_UNTRUSTED_BUDGET_SHARE = 0.25;
export declare const DEFAULT_TRUSTED_SYSTEM_RESERVE_CHARS = 24000;
export declare const DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS = 12000;
export declare function isUntrustedExternalToolName(toolName?: string, meta?: any): boolean;
/**
 * Strip/escape structural policy or prompt-control XML markers inside untrusted text
 * so adversarial perturbations cannot close or spoof `<session-summary>`, `<standing-rules>`,
 * `<focus-knowledge>`, `<system>`, etc.
 */
export declare function sanitizeUntrustedCompressionSnippet(text?: string, maxLen?: number): string;
export interface TurnCompressionClassification {
    partition: CompressionPartition;
    nonCompressible: boolean;
    isUntrustedExternal: boolean;
    isTrustedPolicy: boolean;
    spoofAttemptDetected: boolean;
    reasons: string[];
}
/**
 * Deterministically classify a conversation turn into its COMA compression partition.
 * Precedence is fail-closed:
 *   1. Untrusted external origin/provenance -> `untrusted_external` (NEVER elevated by text tags)
 *   2. System role, root goal (turnIdx 0), explicit trustedPolicy metadata, or genuine policy anchors -> `trusted_policy`
 *   3. Everything else -> `trusted_workspace`
 */
export declare function classifyTurnCompressionPartition(turn?: any, turnIdx?: number, opts?: {
    trustedPolicyIndices?: Set<number> | number[];
    untrustedTurnIndices?: Set<number> | number[];
}): TurnCompressionClassification;
export declare function partitionTurnsForCompression(turns?: any[], opts?: {
    trustedPolicyIndices?: Set<number> | number[];
    untrustedTurnIndices?: Set<number> | number[];
}): {
    classifications: TurnCompressionClassification[];
    trustedPolicyIndices: number[];
    trustedWorkspaceIndices: number[];
    untrustedExternalIndices: number[];
    stats: {
        totalTurns: number;
        trustedPolicyCount: number;
        trustedWorkspaceCount: number;
        untrustedExternalCount: number;
        spoofAttemptsDetected: number;
        isolated: boolean;
    };
};
export interface IsolatedCompressionBudgets {
    totalMaxTokens: number;
    totalMaxBytes: number;
    trustedPolicyTokens: number;
    trustedPolicyBytes: number;
    remainingTokens: number;
    remainingBytes: number;
    trustedWorkspaceMaxTokens: number;
    trustedWorkspaceMaxBytes: number;
    untrustedMaxTokens: number;
    untrustedMaxBytes: number;
    untrustedShareRatio: number;
    policyFloorProtected: boolean;
}
/**
 * Compute structurally isolated COMA budgets:
 *   1. Reserve 100% of `trusted_policy` floor first (`trustedPolicyTokens` / `trustedPolicyBytes`).
 *   2. Bound `untrusted_external` to at most `untrustedShareRatio` of the remaining budget so
 *      adversarial untrusted expansion can never squeeze `trusted_policy` or evict `trusted_workspace`.
 */
export declare function computeIsolatedCompressionBudgets({ totalMaxTokens, totalMaxBytes, trustedPolicyTokens, trustedPolicyBytes, untrustedShareRatio, }?: {
    totalMaxTokens?: number;
    totalMaxBytes?: number;
    trustedPolicyTokens?: number;
    trustedPolicyBytes?: number;
    untrustedShareRatio?: number;
}): IsolatedCompressionBudgets;
/**
 * Partition `middleTurns` into independent COMA character budgets for rolling summarization
 * (LLM or deterministic fallback):
 *   - Any `trusted_policy` turns in `middleTurns` are NEVER fed to the lossy compressor and are
 *     returned in `preservedTrustedPolicyTurns` so callers retain them verbatim.
 *   - `trusted_workspace` turns fill up to `maxTrustedWorkspaceChars` cleanly.
 *   - `untrusted_external` turns are sanitized and bounded independently by `maxUntrustedChars`,
 *     so bloated/adversarial external payloads cannot displace trusted turns from the summary window.
 */
export declare function buildIsolatedRollingSummaryInputs({ previousSummary, middleTurns, maxPreviousSummaryChars, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    maxPreviousSummaryChars?: number;
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): {
    previousSummary: string;
    preservedTrustedPolicyTurns: any[];
    trustedWorkspaceLines: string[];
    untrustedExternalLines: string[];
    trustedText: string;
    untrustedText: string;
    partitionStats: {
        totalTurns: number;
        trustedPolicyCount: number;
        trustedWorkspaceCount: number;
        untrustedExternalCount: number;
        spoofAttemptsDetected: number;
        isolated: boolean;
    };
    comaStats: {
        isolated: boolean;
        preservedTrustedPolicyCount: number;
        trustedWorkspaceTurnCount: number;
        trustedWorkspaceIncludedCount: number;
        trustedWorkspaceChars: number;
        trustedWorkspaceMaxChars: number;
        untrustedExternalTurnCount: number;
        untrustedExternalIncludedCount: number;
        untrustedExternalChars: number;
        untrustedExternalMaxChars: number;
        spoofAttemptsNeutralized: number;
    };
};
/**
 * Bound a compiled system instruction to `maxChars` without ever allowing dynamic/untrusted
 * tail sections to squeeze or truncate the trusted policy / instruction prefix.
 */
export declare function boundSystemInstructionPreservingTrustedPolicy({ systemInstruction, staticPrefix, dynamicTail, maxChars, }?: {
    systemInstruction?: string;
    staticPrefix?: string;
    dynamicTail?: string;
    maxChars?: number;
}): {
    systemInstruction: string;
    truncatedDynamicChars: number;
    policyPreserved: boolean;
};
/**
 * Partition system prompt character budgets across:
 *   1. `trustedPolicyText` (100% floor, non-compressible)
 *   2. `trustedWorkspaceText` (remaining budget after policy & untrusted cap)
 *   3. `untrustedDynamicText` (independently capped by `untrustedDynamicMaxChars`)
 */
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
        maxTotalChars: number;
        trustedPolicyChars: number;
        trustedWorkspaceChars: number;
        untrustedDynamicChars: number;
        untrustedAllowance: number;
        workspaceAllowance: number;
        policyFloorProtected: boolean;
        truncatedUntrustedChars: number;
        truncatedWorkspaceChars: number;
    };
};
/**
 * COMA structural isolation for CaMeL quarantined extractor requests:
 *   - `systemInstruction` holds the trusted extractor policy (NEVER truncated or shared with payload)
 *   - `untrustedContent` holds `<untrusted_payload>` in its own isolated character budget
 *   - `prompt` preserves single-string backwards compatibility without ever truncating `trustedHeader`
 */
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
        trustedInstructionChars: number;
        untrustedMaxChars: number;
        untrustedActualChars: number;
        untrustedTruncatedChars: number;
    };
};
//# sourceMappingURL=coma-budget.d.ts.map