/**
 * DimSteer UX Adaptation — Diff-Backed Authoring Axis Sliders & PEEM Prompt Compiler.
 * Combines continuous authoring sliders (Conciseness, Citation Strictness, Trap Depth, Formality),
 * deterministic lexical Branch A vs. B diffing + per-axis output calibration, and one-click
 * PEEM-backed prompt compilation without needing open-weight activations.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
export type DimSteerAxisId = 'conciseness' | 'citationStrictness' | 'trapDepth' | 'formality';
export interface DimSteerAxisValues {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
}
export interface DimSteerAxisSpec {
    id: DimSteerAxisId;
    label: string;
    leftPole: string;
    centerLabel: string;
    rightPole: string;
    description: string;
}
export interface WordDiffSegment {
    kind: 'same' | 'del' | 'add';
    text: string;
}
export interface AxisComparisonMetric {
    id: DimSteerAxisId;
    label: string;
    aScore: number;
    bScore: number;
    delta: number;
    target: number;
}
export interface BranchDiffSummary {
    segments: WordDiffSegment[];
    identical: boolean;
    hasBoth: boolean;
    wordsA: number;
    wordsB: number;
    deltaWords: number;
    tokensA: number;
    tokensB: number;
    deltaTokens: number;
    groundedA: number;
    groundedB: number;
    deltaGroundedPct: number;
    peemA: number;
    peemB: number;
    deltaPeem: number;
    axisDiffs: AxisComparisonMetric[];
    changedTokens: number;
}
export interface CompiledDimSteerPromptResult {
    originalPrompt: string;
    compiledPrompt: string;
    changed: boolean;
    peemReport: PeemReport;
    targetedPeemAxes: string[];
    activeDirectives: string[];
    promptDiff: WordDiffSegment[];
}
export declare const DEFAULT_DIMSTEER_AXES: {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
};
export declare const DIMSTEER_AXIS_SPECS: {
    id: string;
    label: string;
    leftPole: string;
    centerLabel: string;
    rightPole: string;
    description: string;
}[];
export declare function normalizeDimSteerAxes(raw: any): {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
};
export declare function describeAxisState(axisId: any, value: any): string;
export declare function countActiveAxisSteers(axes: any): number;
/**
 * Deterministic axis measurement from text (no model activations required).
 */
export declare function measureOutputAxes(outputText: any, chunks: any, precomputedCiteReport: any): {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
};
/**
 * Computes compact token-level LCS diff between two texts, coalescing adjacent same/del/add spans.
 */
export declare function diffWords(leftText: any, rightText: any, maxTokens?: number): {
    kind: string;
    text: string;
}[];
export declare function diffPlaygroundBranches(params: any): {
    segments: {
        kind: string;
        text: string;
    }[];
    identical: boolean;
    hasBoth: boolean;
    wordsA: number;
    wordsB: number;
    deltaWords: number;
    tokensA: number;
    tokensB: number;
    deltaTokens: number;
    groundedA: number;
    groundedB: number;
    deltaGroundedPct: number;
    peemA: number;
    peemB: number;
    deltaPeem: number;
    axisDiffs: {
        id: string;
        label: string;
        aScore: any;
        bScore: any;
        delta: number;
        target: any;
    }[];
    changedTokens: number;
};
export declare function stripDimSteerBlock(prompt: any): string;
export declare function buildDimSteerDirectives(axes: any, report: any): string[];
export declare function buildDimSteerRewriteGuidance(axes: any): string;
/**
 * Deterministically compiles the active prompt + DimSteer slider targets + PEEM 9-axis rubric
 * into an updated structured prompt in one click, along with a word-level prompt diff.
 */
export declare function compileDimSteerPeemPrompt(params: any): {
    originalPrompt: string;
    compiledPrompt: string;
    changed: boolean;
    peemReport: {
        overallScore: number;
        promptMean: number;
        responseMean: number;
        axes: {
            axis: string;
            group: string;
            score: number;
            rationale: string;
        }[];
        weakestAxes: {
            axis: string;
            group: string;
            score: number;
            rationale: string;
        }[];
        mode: string;
    };
    targetedPeemAxes: string[];
    activeDirectives: string[];
    promptDiff: {
        kind: string;
        text: string;
    }[];
};
//# sourceMappingURL=playground-dimsteer.d.ts.map