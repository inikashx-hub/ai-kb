/**
 * Offline Attribution-Based Prompt Template Pruning (ProCut, arXiv:2508.02053)
 *
 * Designed exclusively for **offline pre-deployment optimization**:
 *  - Decomposes static system prompts, domain packs, and MCP connector templates
 *    into atomic blocks with token costs and structural anchors.
 *  - Computes block-level attribution via Leave-One-Out / Monte-Carlo Shapley ablation
 *    (with deterministic offline trace-utilization & redundancy scoring fallback).
 *  - Never prunes or mutates security/policy/approval invariants (CaMeL, Fides IFC,
 *    Progent, RAC, DLP, <standing-rules>, HITL gates).
 *  - Distills verbose moderate-utility blocks and drops zero/low-utility & redundant
 *    blocks to cut static prompt overhead by up to 78% BEFORE deployment, adding
 *    zero runtime code or latency to live request serving paths.
 */
export declare const PRO_CUT_VERSION = "2508.02053-v1";
export declare const DEFAULT_MIN_UTILITY_THRESHOLD = 0.14;
export declare const DEFAULT_REDUNDANCY_THRESHOLD = 0.62;
export declare const DEFAULT_TARGET_REDUCTION_RATIO = 0.68;
export declare const MAX_TARGET_REDUCTION_RATIO = 0.85;
export type ProCutSourceKind = 'system_prompt' | 'domain_pack' | 'connector_template';
export type ProCutBlockAction = 'keep' | 'compress' | 'prune';
export interface ProCutTemplateBlock {
    id: string;
    sourceKind: ProCutSourceKind;
    targetId: string;
    sectionKey: string;
    heading: string;
    text: string;
    charCount: number;
    estimatedTokens: number;
    hardProtected: boolean;
    protectedReason: string;
    anchorTokens: string[];
    roleScopes: string[];
    keywords: string[];
}
export interface ProCutEvalCase {
    id: string;
    targetRole?: string;
    domainPackId?: string;
    connectorIds?: string[];
    taskQuery?: string;
    usedTools?: string[];
    requiredProtocols?: string[];
    expectedBehaviors?: string[];
    baselineScore?: number;
    weight?: number;
}
export interface ProCutAttributedBlock extends ProCutTemplateBlock {
    marginalUtility: number;
    utilizationRate: number;
    redundancyScore: number;
    redundancyPeerId: string;
    valueDensity: number;
    action: ProCutBlockAction;
    outputText: string;
    outputChars: number;
    outputTokens: number;
    savedTokens: number;
    rationale: string;
}
export interface ProCutTargetReport {
    sourceKind: ProCutSourceKind;
    targetId: string;
    baselineChars: number;
    prunedChars: number;
    baselineTokens: number;
    prunedTokens: number;
    reductionRatio: number;
    tokenSavingsRatio: number;
    keptCount: number;
    compressedCount: number;
    prunedCount: number;
    protectedCount: number;
    safetyInvariantsPreserved: boolean;
    blocks: ProCutAttributedBlock[];
}
export declare function estimatePromptTokens(input: unknown): number;
export declare function extractAnchorTokens(text?: string): string[];
export declare function classifyBlockInvariant(text?: string, heading?: string, pinPatterns?: Array<string | RegExp>): {
    hardProtected: boolean;
    protectedReason: string;
};
/**
 * Deterministically distill verbose instruction prose down to dense canonical directives
 * while preserving key tool identifiers and anchor markers.
 */
export declare function distillVerboseInstructionBlock(text?: string, anchorTokens?: string[], { maxTargetChars }?: {
    maxTargetChars?: number;
}): string;
/**
 * Decompose a static system prompt markdown string into atomic prunable blocks.
 */
export declare function decomposeStaticPromptBlocks(promptText?: string, { targetId, pinPatterns, }?: {
    targetId?: string;
    pinPatterns?: Array<string | RegExp>;
}): ProCutTemplateBlock[];
/**
 * Decompose a Domain Pack object into atomic instruction blocks for offline ProCut pruning.
 */
export declare function decomposeDomainPackBlocks(pack: any, { pinPatterns }?: {
    pinPatterns?: Array<string | RegExp>;
}): ProCutTemplateBlock[];
/**
 * Decompose an MCP Connector Template into atomic description & policy blocks.
 */
export declare function decomposeConnectorTemplateBlocks(connector: any, { pinPatterns }?: {
    pinPatterns?: Array<string | RegExp>;
}): ProCutTemplateBlock[];
/**
 * Compute Leave-One-Out / Monte-Carlo Shapley attribution & redundancy scores
 * across a list of prompt/pack/connector template blocks.
 */
export declare function computeOfflineBlockAttribution({ blocks, evalCases, evaluateAblationFn, monteCarloSamples, seed, }: {
    blocks: ProCutTemplateBlock[];
    evalCases?: ProCutEvalCase[];
    evaluateAblationFn?: ((args: {
        keptBlockIds: Set<string>;
        ablatedBlockId?: string;
        evalCase: ProCutEvalCase;
    }) => number) | null;
    monteCarloSamples?: number;
    seed?: number;
}): Map<string, {
    marginalUtility: number;
    utilizationRate: number;
    redundancyScore: number;
    redundancyPeerId: string;
    valueDensity: number;
}>;
/**
 * Select keep / compress / prune actions across blocks using ProCut attribution density,
 * redundancy thresholds, and target token/char reduction budget.
 */
export declare function prunePromptBlocksWithProCut({ blocks, attribution, minUtilityThreshold, redundancyThreshold, targetReductionRatio, maxBudgetTokens, allowDistillModerateBlocks, }: {
    blocks: ProCutTemplateBlock[];
    attribution: Map<string, {
        marginalUtility: number;
        utilizationRate: number;
        redundancyScore: number;
        redundancyPeerId: string;
        valueDensity: number;
    }>;
    minUtilityThreshold?: number;
    redundancyThreshold?: number;
    targetReductionRatio?: number;
    maxBudgetTokens?: number;
    allowDistillModerateBlocks?: boolean;
}): {
    blocks: ProCutAttributedBlock[];
    baselineTokens: number;
    prunedTokens: number;
    baselineChars: number;
    prunedChars: number;
    reductionRatio: number;
    safetyInvariantsPreserved: boolean;
};
export declare function pruneStaticSystemPrompt({ promptText, targetId, evalCases, evaluateAblationFn, monteCarloSamples, minUtilityThreshold, redundancyThreshold, targetReductionRatio, maxBudgetTokens, pinPatterns, }: {
    promptText: string;
    targetId?: string;
    evalCases?: ProCutEvalCase[];
    evaluateAblationFn?: any;
    monteCarloSamples?: number;
    minUtilityThreshold?: number;
    redundancyThreshold?: number;
    targetReductionRatio?: number;
    maxBudgetTokens?: number;
    pinPatterns?: Array<string | RegExp>;
}): {
    prunedPrompt: string;
    report: ProCutTargetReport;
};
export declare function pruneDomainPackTemplate({ pack, evalCases, evaluateAblationFn, minUtilityThreshold, redundancyThreshold, targetReductionRatio, pinPatterns, }: {
    pack: any;
    evalCases?: ProCutEvalCase[];
    evaluateAblationFn?: any;
    minUtilityThreshold?: number;
    redundancyThreshold?: number;
    targetReductionRatio?: number;
    pinPatterns?: Array<string | RegExp>;
}): {
    prunedPack: any;
    report: ProCutTargetReport;
};
export declare function pruneConnectorTemplate({ connector, evalCases, evaluateAblationFn, minUtilityThreshold, redundancyThreshold, targetReductionRatio, pinPatterns, }: {
    connector: any;
    evalCases?: ProCutEvalCase[];
    evaluateAblationFn?: any;
    minUtilityThreshold?: number;
    redundancyThreshold?: number;
    targetReductionRatio?: number;
    pinPatterns?: Array<string | RegExp>;
}): {
    prunedConnector: any;
    report: ProCutTargetReport;
};
export declare function runProCutOfflineSuite({ staticPrompts, domainPacks, connectors, evalCases, evaluateAblationFn, minUtilityThreshold, redundancyThreshold, targetReductionRatio, pinPatterns, }?: {
    staticPrompts?: Array<{
        targetId: string;
        promptText: string;
    }>;
    domainPacks?: any[];
    connectors?: any[];
    evalCases?: ProCutEvalCase[];
    evaluateAblationFn?: any;
    minUtilityThreshold?: number;
    redundancyThreshold?: number;
    targetReductionRatio?: number;
    pinPatterns?: Array<string | RegExp>;
}): {
    version: string;
    generatedAt: string;
    config: {
        minUtilityThreshold: number;
        redundancyThreshold: number;
        targetReductionRatio: number;
    };
    summary: {
        targetCount: number;
        baselineChars: number;
        prunedChars: number;
        baselineTokens: number;
        prunedTokens: number;
        reductionRatio: number;
        tokenSavingsRatio: number;
        savedChars: number;
        savedTokens: number;
        safetyInvariantsPreserved: boolean;
        keptBlocks: number;
        compressedBlocks: number;
        prunedBlocks: number;
        protectedBlocks: number;
    };
    reports: {
        sourceKind: ProCutSourceKind;
        targetId: string;
        baselineChars: number;
        prunedChars: number;
        baselineTokens: number;
        prunedTokens: number;
        reductionRatio: number;
        tokenSavingsRatio: number;
        keptCount: number;
        compressedCount: number;
        prunedCount: number;
        protectedCount: number;
        safetyInvariantsPreserved: boolean;
        topPrunedSamples: {
            id: string;
            savedTokens: number;
            rationale: string;
        }[];
    }[];
    artifacts: {
        staticPrompts: Record<string, string>;
        domainPacks: any[];
        connectors: any[];
    };
};
export declare function verifyProCutManifestIntegrity(manifest: any): {
    ok: boolean;
    errors: string[];
};
//# sourceMappingURL=procut-pruning.d.ts.map