/**
 * ProCut: Offline Shapley/LOO Prompt & Schema Attribution Pruning (arXiv:2508.02053)
 *
 * Performs offline leave-one-out (LOO) and Monte-Carlo Shapley attribution over
 * static system prompts, domain packs, and connector templates, pruning verbose
 * redundant filler while locking all safety invariants (`<standing-rules>`,
 * CaMeL `$cap_var_*`, Fides IFC `declassify_run_artifact`, HITL notes, and
 * tool schema enums/required fields).
 */
export declare const PRO_CUT_VERSION = 1;
export interface ProCutBlock {
    id: string;
    targetId: string;
    kind: 'policy' | 'heading' | 'instruction' | 'persona' | 'routine' | 'connector_meta' | 'tool_desc' | 'param_desc' | 'resource_desc';
    text: string;
    tokens: number;
    hardProtected: boolean;
    fieldPath?: string;
}
export interface ProCutAttribution {
    blockId: string;
    marginalUtility: number;
    redundancyScore: number;
    shapleyValue: number;
}
export declare function estimatePromptTokens(text?: string): number;
export declare function decomposeStaticPromptBlocks(promptText?: string, { targetId }?: {
    targetId?: string;
}): ProCutBlock[];
export declare function decomposeDomainPackBlocks(pack?: any): ProCutBlock[];
export declare function decomposeConnectorTemplateBlocks(connector?: any): ProCutBlock[];
export declare function computeOfflineBlockAttribution({ blocks, evalCases, evaluateAblationFn, monteCarloSamples, seed, }?: {
    blocks?: ProCutBlock[];
    evalCases?: any[];
    evaluateAblationFn?: ((args: {
        keptBlockIds: Set<string>;
        evalCases: any[];
    }) => number) | null;
    monteCarloSamples?: number;
    seed?: number;
}): Map<string, ProCutAttribution>;
export declare function pruneStaticSystemPrompt({ promptText, targetId, evalCases, evaluateAblationFn, targetReductionRatio, monteCarloSamples, seed, }?: {
    promptText?: string;
    targetId?: string;
    evalCases?: any[];
    evaluateAblationFn?: ((args: {
        keptBlockIds: Set<string>;
        evalCases: any[];
    }) => number) | null;
    targetReductionRatio?: number;
    monteCarloSamples?: number;
    seed?: number;
}): {
    prunedPrompt: string;
    report: {
        targetId: string;
        originalTokens: number;
        prunedTokens: number;
        tokenSavingsRatio: number;
        safetyInvariantsPreserved: boolean;
        keptBlockCount: number;
        prunedBlockCount: number;
    };
};
export declare function runProCutOfflineSuite({ staticPrompts, domainPacks, connectors, evalCases, targetReductionRatio, monteCarloSamples, seed, }?: {
    staticPrompts?: Array<{
        targetId?: string;
        promptText: string;
    }>;
    domainPacks?: any[];
    connectors?: any[];
    evalCases?: any[];
    targetReductionRatio?: number;
    monteCarloSamples?: number;
    seed?: number;
}): {
    version: number;
    summary: {
        originalTokens: number;
        prunedTokens: number;
        tokenSavingsRatio: number;
        safetyInvariantsPreserved: boolean;
    };
    artifacts: {
        staticPrompts: {
            targetId: string;
            promptText: string;
            report: {
                targetId: string;
                originalTokens: number;
                prunedTokens: number;
                tokenSavingsRatio: number;
                safetyInvariantsPreserved: boolean;
                keptBlockCount: number;
                prunedBlockCount: number;
            };
        }[];
        domainPacks: any[];
        connectors: any[];
    };
    manifestDigestSha256: string;
};
export declare function verifyProCutManifestIntegrity(suite: any): {
    ok: boolean;
    reason: string;
    manifestDigestSha256?: undefined;
} | {
    reason?: undefined;
    ok: boolean;
    manifestDigestSha256: string;
};
//# sourceMappingURL=procut-pruning.d.ts.map