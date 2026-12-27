/**
 * High-Effort Test-Time Scaling ("ultracode" mode) — pure logic, zero Node/DOM globals.
 *
 * Implements:
 *   1. Diverse candidate spec generation (K = 2..5 parallel worktrees from one base commit).
 *   2. Trajectory compression into compact structured summaries.
 *   3. Recursive Tournament Voting (RTV) pairwise bracket selection (with deterministic fallback).
 *   4. Parallel-Distill-Refine (PDR) failure distillation for follow-up refinement rounds.
 *   5. SWE-Replay (arXiv:2601.22129) intermediate DeltaBox checkpoint selection & branching.
 *   6. ELITE (arXiv:2611.21056) Explore-then-Integrate compatible patch-hunk merging.
 */
export declare const DEFAULT_ULTRACODE_K = 3;
export declare const MIN_ULTRACODE_K = 2;
export declare const MAX_ULTRACODE_K = 5;
export interface UltracodeStrategyProfile {
    id: string;
    label: string;
    approachHint: string;
}
export declare const ULTRACODE_STRATEGY_PROFILES: readonly UltracodeStrategyProfile[];
export interface ReplayCheckpointSeed {
    checkpointId: string;
    treeOid: string;
    sourceCandidateId: string;
    sourceRound: number;
    fitnessScore: number;
    label: string;
    changedFiles: string[];
}
export interface CandidatePatchHunk {
    filePath: string;
    candidateId: string;
    strategy: string;
    hunkIndex: number;
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    header: string;
    lines: string[];
    rawHunk: string;
}
export interface CandidatePatchSet {
    candidateId: string;
    strategy: string;
    deterministicPassed: boolean;
    fitnessScore: number;
    patchText: string;
    changedFiles: readonly string[];
}
export interface PatchHunkConflict {
    filePath: string;
    baseCandidateId: string;
    otherCandidateId: string;
    baseRange: string;
    otherRange: string;
    reason: string;
}
export interface EliteIntegrationPlan {
    shouldAttemptMerge: boolean;
    baseCandidateId: string;
    mergedCandidateIds: string[];
    integratedFiles: string[];
    integratedHunksByFile: Record<string, CandidatePatchHunk[]>;
    skippedCandidates: Array<{
        candidateId: string;
        reason: string;
    }>;
    conflicts: PatchHunkConflict[];
    summary: string;
}
export interface UltracodeCandidateSpec {
    candidateId: string;
    index: number;
    round: number;
    strategy: string;
    strategyLabel: string;
    approachHint: string;
    focusFiles: string[];
    branchSuffix: string;
    distilledFailures: string[];
    parentCheckpointId?: string;
    parentTreeOid?: string;
    replaySourceCandidateId?: string;
}
export interface CompressedCandidateTrajectory {
    candidateId: string;
    sessionId: string;
    branch: string;
    round: number;
    strategy: string;
    strategyLabel: string;
    deterministicPassed: boolean;
    diagnosticsErrorCount: number;
    diagnosticsWarningCount: number;
    testsPassed: boolean;
    testsSkipped: boolean;
    securityPassed: boolean;
    securityFindingCount: number;
    draFlaggedCount: number;
    draChurnRatio: number;
    diffLines: number;
    additions: number;
    deletions: number;
    changedFiles: string[];
    errorSummary: string;
    failureModes: string[];
    fitnessScore: number;
    digest: string;
    checkpointId?: string;
    treeOid?: string;
}
export interface RtvMatchRecord {
    bracketRound: number;
    candidateAId: string;
    candidateBId: string;
    winnerId: string;
    method: 'llm_judge' | 'deterministic';
    confidence: number;
    rationale: string;
    keyDifference: string;
}
export interface RtvStanding {
    candidateId: string;
    strategy: string;
    branch: string;
    wins: number;
    fitnessScore: number;
    deterministicPassed: boolean;
}
export interface RtvResult {
    winner: CompressedCandidateTrajectory | null;
    bracketRounds: RtvMatchRecord[][];
    standings: RtvStanding[];
    totalMatches: number;
}
export declare function clampUltracodeK(rawK: unknown): number;
/**
 * Generate K (2..5) diverse candidate specs from a common base commit.
 * Rotates localized files and attaches distinct strategy hints (plus distilled PDR failures on round 2+).
 */
export declare function buildUltracodeCandidateSpecs(input: {
    k?: number;
    originalRequest?: string;
    localizedFiles?: readonly string[];
    failureNotes?: readonly string[];
    round?: number;
    replayCheckpoints?: readonly ReplayCheckpointSeed[];
}): UltracodeCandidateSpec[];
/**
 * Compress a candidate's deterministic verification and diff footprint into a compact structured summary.
 */
export declare function compressCandidateTrajectory(input: {
    candidateId: string;
    sessionId?: string;
    branch?: string;
    round?: number;
    strategy?: string;
    strategyLabel?: string;
    changedFiles?: readonly string[];
    additions?: number;
    deletions?: number;
    diagnostics?: {
        ok?: boolean;
        errorCount?: number;
        warningCount?: number;
        error?: string;
    };
    tests?: {
        ok?: boolean;
        skipped?: boolean;
        exitCode?: number;
        summary?: string;
    };
    security?: {
        ok?: boolean;
        passed?: boolean;
        findingCount?: number;
        summary?: string;
    };
    dra?: {
        flaggedHunks?: number;
        churnRatio?: number;
        summary?: string;
    };
    runnerError?: string;
    checkpointId?: string;
    treeOid?: string;
}): CompressedCandidateTrajectory;
/**
 * Deterministic pairwise winner comparator used as tie-breaker and offline RTV judge fallback.
 */
export declare function selectDeterministicPairWinner(a: CompressedCandidateTrajectory, b: CompressedCandidateTrajectory): {
    winner: CompressedCandidateTrajectory;
    rationale: string;
    keyDifference: string;
};
export declare function buildRtvPairPrompt(input: {
    task: string;
    candidateA: CompressedCandidateTrajectory;
    candidateB: CompressedCandidateTrajectory;
    bracketRound: number;
}): string;
export declare function parseRtvVote(rawText: unknown, candidateAId: string, candidateBId: string): {
    ok: true;
    winnerId: string;
    confidence: number;
    rationale: string;
    keyDifference: string;
} | {
    ok: false;
    error: string;
};
/**
 * Run Recursive Tournament Voting (RTV) across compressed candidate trajectories.
 */
export declare function runRecursiveTournamentVoting(input: {
    candidates: readonly CompressedCandidateTrajectory[];
    task?: string;
    judgeFn?: ((args: {
        bracketRound: number;
        prompt: string;
        candidateA: CompressedCandidateTrajectory;
        candidateB: CompressedCandidateTrajectory;
    }) => Promise<string>) | null;
}): Promise<RtvResult>;
/**
 * Extract unique surviving failure modes across candidates for a PDR follow-up round.
 */
export declare function distillFailureModesForPdr(candidates: readonly CompressedCandidateTrajectory[], maxNotes?: number): string[];
export declare function shouldTriggerPdrRound(candidates: readonly CompressedCandidateTrajectory[], maxRounds: number, currentRound: number): boolean;
export declare function buildPdrRefinementPrompt(input: {
    originalRequest: string;
    distilledFailures: readonly string[];
    winningStrategy?: string;
    round: number;
}): string;
export declare function isReplayTreeOid(rawOid: unknown): boolean;
/**
 * Select the strongest intermediate candidate DeltaBox checkpoints to seed Round 2+ branching.
 * Prefers candidates with non-empty edits, valid git tree OIDs, fewer diagnostics/security blockers,
 * and higher fitness score. Deduplicates identical tree OIDs.
 */
export declare function selectReplayCheckpoints(candidates: readonly CompressedCandidateTrajectory[], checkpointLookup?: Readonly<Record<string, {
    id?: string;
    checkpointId?: string;
    treeOid?: string;
    label?: string;
}>> | null, opts?: {
    maxSeeds?: number;
    minDiffLines?: number;
    minFitnessScore?: number;
}): ReplayCheckpointSeed[];
/**
 * Parse a unified git diff string into per-file CandidatePatchHunk records.
 */
export declare function parseUnifiedDiffHunksByFile(patchText: string, meta?: {
    candidateId?: string;
    strategy?: string;
}): Record<string, CandidatePatchHunk[]>;
/**
 * Determine whether two unified-diff hunks conflict or are exact duplicates.
 */
export declare function detectPatchHunkConflict(hunkA: CandidatePatchHunk, hunkB: CandidatePatchHunk, opts?: {
    proximityBuffer?: number;
}): {
    conflict: boolean;
    duplicate: boolean;
    reason: string;
};
/**
 * Plan an ELITE Explore-then-Integrate merge across multiple parallel candidate patches.
 * Starts from the strongest base candidate (usually the RTV winner) and folds in non-overlapping,
 * compatible file or line-range hunks from other candidates. Conflicting files are skipped cleanly
 * with structured diagnostics.
 */
export declare function planElitePatchIntegration(candidates: readonly CandidatePatchSet[], opts?: {
    baseCandidateId?: string;
    allowPartialMerge?: boolean;
    proximityBuffer?: number;
    maxMergedCandidates?: number;
    minFitnessScore?: number;
}): EliteIntegrationPlan;
/**
 * Deterministically apply non-overlapping unified-diff hunks to base file text.
 * Fails closed if any expected context/removed line does not match the base text.
 */
export declare function applyDisjointHunksToBaseText(baseText: string, hunks: readonly CandidatePatchHunk[]): {
    ok: boolean;
    content: string;
    appliedCount: number;
    error: string;
};
//# sourceMappingURL=ultracode-scaling.d.ts.map