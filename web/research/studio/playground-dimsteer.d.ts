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
import type { CiteGuardReport, EvidenceChunk, PeemReport } from './playground-core.js';
export declare const DEFAULT_DIMSTEER_AXES: DimSteerAxisValues;
export declare const DIMSTEER_AXIS_SPECS: DimSteerAxisSpec[];
export declare function normalizeDimSteerAxes(raw: Partial<DimSteerAxisValues> | Record<string, unknown> | null | undefined): DimSteerAxisValues;
export declare function describeAxisState(axisId: DimSteerAxisId, value: number): string;
export declare function countActiveAxisSteers(axes: Partial<DimSteerAxisValues> | Record<string, unknown> | null | undefined): number;
/**
 * Deterministic axis measurement from text (no model activations required).
 */
export declare function measureOutputAxes(outputText: string, chunks: EvidenceChunk[], precomputedCiteReport?: CiteGuardReport): DimSteerAxisValues;
/**
 * Computes compact token-level LCS diff between two texts, coalescing adjacent same/del/add spans.
 */
export declare function diffWords(leftText: string, rightText: string, maxTokens?: number): WordDiffSegment[];
export declare function diffPlaygroundBranches(params: {
    prompt: string;
    branchAText: string;
    branchBText: string;
    chunks: EvidenceChunk[];
    systemInstruction?: string;
    axes?: Partial<DimSteerAxisValues>;
}): BranchDiffSummary;
export declare function stripDimSteerBlock(prompt: string): string;
export declare function buildDimSteerDirectives(axes: Partial<DimSteerAxisValues> | undefined, report?: PeemReport): string[];
export declare function buildDimSteerRewriteGuidance(axes: Partial<DimSteerAxisValues> | undefined): string;
/**
 * Deterministically compiles the active prompt + DimSteer slider targets + PEEM 9-axis rubric
 * into an updated structured prompt in one click, along with a word-level prompt diff.
 */
export declare function compileDimSteerPeemPrompt(params: {
    prompt: string;
    responseText: string;
    evidence: EvidenceChunk[];
    systemInstruction?: string;
    axes?: Partial<DimSteerAxisValues>;
}): CompiledDimSteerPromptResult;
//# sourceMappingURL=playground-dimsteer.d.ts.map