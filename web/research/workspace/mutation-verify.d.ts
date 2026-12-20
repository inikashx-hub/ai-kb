/**
 * Pure runtime-agnostic Red->Green Reproduction & Coverage-Sliced Mutation Verification.
 *
 * Implements ideas from:
 *   - SWEPatchTest (arXiv:2610.18004): Joint Validation Rate (JVR) — a test must
 *     fail on the buggy base commit (baseRed), pass on the patched tree (patchGreen),
 *     and kill plausible wrong variants (mutantsKilled).
 *   - SWE-ABS (arXiv:2603.00520) & Probe to Generate (arXiv:2604.01518):
 *     Targeted mutation testing scoped strictly to changed hunks to expose weak/vacuous tests.
 *   - ReVeal (arXiv:2506.11442): Feeding surviving mutants back as structured guidance
 *     to co-evolve stronger tests and fixes over iterative turns.
 *
 * Zero Node.js or DOM dependencies — safe in browser, worker, and Node.
 */
export type MutationOperator = 'cond_negate' | 'logical_flip' | 'bool_flip' | 'boundary_shift' | 'arith_swap' | 'guard_invert';
export interface HunkMutant {
    id: string;
    path: string;
    line: number;
    operator: MutationOperator;
    originalLine: string;
    mutatedLine: string;
    description: string;
}
export type MutantOutcomeStatus = 'killed' | 'survived' | 'timeout' | 'error';
export interface MutantExecutionResult {
    mutantId: string;
    path: string;
    line: number;
    operator: MutationOperator;
    status: MutantOutcomeStatus;
    exitCode: number;
    durationMs: number;
    description: string;
    originalLine: string;
    mutatedLine: string;
}
export interface MutationKillReport {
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
    survivingMutants: MutantExecutionResult[];
    results: MutantExecutionResult[];
    summary: string;
}
export type JointValidationStatus = 'pass' | 'weak_tests' | 'not_reproduced' | 'patch_failed' | 'skipped';
export interface JointValidationInput {
    reproTestCommand?: string;
    baseRedRan?: boolean;
    baseExitCode?: number;
    patchGreenRan?: boolean;
    patchExitCode?: number;
    mutationReport?: MutationKillReport | null;
}
export interface JointValidationReport {
    status: JointValidationStatus;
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
}
export declare const DEFAULT_MAX_MUTANTS = 6;
export declare const DEFAULT_MIN_MUTATION_KILL_SCORE = 0.7;
/**
 * Parses a unified diff and returns a map of relative file path -> 1-indexed
 * added/modified line numbers (excluding test files and non-code assets).
 */
export declare function parseChangedAddedLinesFromDiff(diffText?: string, opts?: {
    includeTests?: boolean;
}): Record<string, number[]>;
/**
 * Generates bounded, syntax-safe hunk mutants restricted strictly to changed lines
 * in non-test source files (coverage-sliced mutation testing).
 */
export declare function generateHunkMutants(fileContents: Readonly<Record<string, string>> | ReadonlyMap<string, string>, changedLinesByFile: Readonly<Record<string, readonly number[]>>, opts?: {
    maxMutants?: number;
    maxPerFile?: number;
}): HunkMutant[];
/**
 * Applies a single HunkMutant to its source file text.
 * Returns null if the target line no longer matches (fail-safe).
 */
export declare function applyHunkMutantToText(sourceText: string, mutant: HunkMutant): string | null;
/**
 * Aggregates mutant execution results into a MutationKillReport with vacuous-test detection.
 */
export declare function computeMutationKillReport(results: readonly MutantExecutionResult[], opts?: {
    totalGenerated?: number;
    minKillScore?: number;
    skipped?: boolean;
    skippedReason?: string;
    testsPassed?: boolean;
}): MutationKillReport;
/**
 * Evaluates Joint Validation Rate (JVR, SWEPatchTest arXiv:2610.18004):
 *   1. baseRed: reproduction test must fail on the buggy pre-patch commit.
 *   2. patchGreen: reproduction test must pass on the patched worktree.
 *   3. mutantsKilled: mutation suite meets kill threshold on changed hunks.
 */
export declare function evaluateJointValidation(input?: JointValidationInput): JointValidationReport;
/**
 * Formats a concise ReVeal-style (arXiv:2506.11442) refinement prompt block
 * guiding the coding agent to harden its tests against surviving hunk mutants.
 */
export declare function buildRevealTestRefinementPrompt(jvr: JointValidationReport, mutationReport?: MutationKillReport | null): string;
//# sourceMappingURL=mutation-verify.d.ts.map