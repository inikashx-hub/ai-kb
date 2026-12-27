/**
 * Step 7: SIFT (arXiv:2609.19526) + DGM (arXiv:2505.22954) Harness Self-Evolution.
 *
 * Implements a safe, declarative, empirically gated evolutionary loop for coding
 * agent harness configurations:
 *   - DGM archive & selection: retains an open-ended branching archive of diverse
 *     validated variants, sampling parents via fitness × novelty (1 / (1 + childCount)).
 *   - SIFT fast tree-search: screens candidate mutations via cheap pairwise judging
 *     aggregated with a regularized Bradley-Terry model, restricting expensive full
 *     benchmark evaluations strictly to the top-K most promising nodes.
 *   - Fail-closed promotion gate: delegates to `compareEvalSuiteReports` and rejects
 *     any candidate that regresses pass@1, DRA churn, cost, terminal recovery, safety
 *     ASR, or safety FPR.
 *
 * Pure, runtime-agnostic module with zero Node/DOM dependencies and zero `any`.
 */
import { type AutomatedEvalSuiteReport, type EvalRegressionThresholds, type EvalSuiteComparison } from './coding-eval-suite.js';
export declare const HARNESS_EVOLUTION_VERSION = 1;
export declare const DEFAULT_MAX_ARCHIVE_NODES = 64;
export declare const DEFAULT_SIFT_FULL_EVAL_BUDGET = 2;
export type HarnessMutationKind = 'baseline' | 'prompt_tactic' | 'localization' | 'verification' | 'context_masking' | 'ultracode' | 'routing' | 'composite';
export interface HarnessConfigKnobs {
    localizationMode: 'auto' | 'fast' | 'deep';
    maxLocalizationFiles: number;
    enableMutationGate: boolean;
    enableReproJvr: boolean;
    enableReplayBranching: boolean;
    enableEliteMerge: boolean;
    maskStaleEpoch: boolean;
    keepLastTurns: number;
    maxPlaybookBullets: number;
    maxStratumChars: number;
    preferLowCostTier: boolean;
    promptDirective: string;
}
export interface HarnessVariantSpec {
    id: string;
    parentId: string | null;
    generation: number;
    label: string;
    mutationKind: HarnessMutationKind;
    mutationRationale: string;
    config: HarnessConfigKnobs;
    createdAt: string;
}
export interface HarnessArchiveNode {
    spec: HarnessVariantSpec;
    lineagePath: string[];
    childrenIds: string[];
    childCount: number;
    pairwiseWins: number;
    pairwiseLosses: number;
    pairwiseTies: number;
    bradleyTerryScore: number;
    screenedOut: boolean;
    evaluated: boolean;
    evalScore: number | null;
    evalReport: AutomatedEvalSuiteReport | null;
    comparisonToRoot: EvalSuiteComparison | null;
    promoted: boolean;
    rejectedReason: string;
}
export interface SiftPairwiseMatch {
    id: string;
    nodeAId: string;
    nodeBId: string;
    winnerId: string | null;
    margin: number;
    rationale: string;
    judgeKind: 'llm' | 'heuristic' | 'custom';
    createdAt: string;
}
export interface HarnessEvolutionArchive {
    version: 1;
    rootId: string;
    championId: string;
    nodes: HarnessArchiveNode[];
    pairwiseMatches: SiftPairwiseMatch[];
    maxNodes: number;
    updatedAt: string;
}
export interface BradleyTerryFitResult {
    strengths: Record<string, number>;
    ranks: string[];
    converged: boolean;
    iterations: number;
}
export interface HarnessPromotionDecision {
    allowed: boolean;
    candidateScore: number;
    baselineScore: number;
    scoreDelta: number;
    comparison: EvalSuiteComparison;
    reasons: string[];
}
export interface SiftEvolutionSummary {
    totalNodes: number;
    evaluatedCount: number;
    unevaluatedCount: number;
    screenedOutCount: number;
    promotedCount: number;
    rejectedCount: number;
    maxGeneration: number;
    championId: string;
    championScore: number | null;
    pairwiseMatchCount: number;
    computeSavedRatio: number;
    topRankedIds: string[];
}
export declare function createDefaultHarnessConfig(): HarnessConfigKnobs;
export declare function normalizeHarnessConfig(raw: unknown): HarnessConfigKnobs;
export declare function validateHarnessVariantSpec(spec: HarnessVariantSpec): {
    ok: boolean;
    reasons: string[];
    sanitized: HarnessVariantSpec;
};
export declare function createBaselineHarnessSpec(opts?: {
    id?: string;
    label?: string;
    config?: Partial<HarnessConfigKnobs>;
    nowIso?: string;
}): HarnessVariantSpec;
export declare function createEmptyHarnessArchive(opts?: {
    rootSpec?: HarnessVariantSpec;
    maxNodes?: number;
    nowIso?: string;
}): HarnessEvolutionArchive;
export declare function normalizeHarnessArchive(raw: unknown): HarnessEvolutionArchive;
export declare function addHarnessVariantToArchive(archive: HarnessEvolutionArchive, spec: HarnessVariantSpec, nowIso?: string): {
    archive: HarnessEvolutionArchive;
    added: boolean;
    node: HarnessArchiveNode | null;
    reasons: string[];
};
export declare function fitBradleyTerryScores(nodeIds: readonly string[], matches: readonly SiftPairwiseMatch[], opts?: {
    priorStrength?: number;
    maxIterations?: number;
    tolerance?: number;
}): BradleyTerryFitResult;
export declare function recordSiftPairwiseMatch(archive: HarnessEvolutionArchive, input: {
    nodeAId: string;
    nodeBId: string;
    winnerId: string | null;
    margin?: number;
    rationale?: string;
    judgeKind?: SiftPairwiseMatch['judgeKind'];
    nowIso?: string;
}): HarnessEvolutionArchive;
export declare function computeHarnessEvalScore(report: AutomatedEvalSuiteReport | null | undefined): number;
export declare function selectDgmParentNode(archive: HarnessEvolutionArchive, opts?: {
    rng?: () => number;
    alpha?: number;
    midpoint?: number;
}): HarnessArchiveNode;
export declare function selectSiftNodesForFullEval(archive: HarnessEvolutionArchive, opts?: {
    budget?: number;
}): {
    selected: HarnessArchiveNode[];
    screenedOutIds: string[];
};
export declare function evaluateHarnessPromotionGate(baselineReport: AutomatedEvalSuiteReport, candidateReport: AutomatedEvalSuiteReport, thresholds?: Partial<EvalRegressionThresholds>): HarnessPromotionDecision;
export declare function heuristicPairwiseJudge(nodeA: HarnessArchiveNode, nodeB: HarnessArchiveNode): {
    winnerId: string | null;
    margin: number;
    rationale: string;
};
export declare function buildSiftPairwiseJudgePrompt(nodeA: HarnessArchiveNode, nodeB: HarnessArchiveNode): string;
export interface SiftPairwiseJudgeVerdict {
    winnerId: string | null;
    margin: number;
    rationale: string;
}
export declare function parseSiftPairwiseJudgeResponse(raw: unknown, idA: string, idB: string): SiftPairwiseJudgeVerdict;
export declare function buildSiftEvolutionSummary(archive: HarnessEvolutionArchive): SiftEvolutionSummary;
//# sourceMappingURL=harness-evolution.d.ts.map