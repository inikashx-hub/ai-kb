/**
 * High-Effort Test-Time Scaling ("ultracode" mode) — pure logic, zero Node/DOM globals.
 *
 * Implements:
 *   1. Diverse candidate spec generation (K = 2..5 parallel worktrees from one base commit).
 *   2. Trajectory compression into compact structured summaries.
 *   3. Recursive Tournament Voting (RTV) pairwise bracket selection (with deterministic fallback).
 *   4. Parallel-Distill-Refine (PDR) failure distillation for follow-up refinement rounds.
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
//# sourceMappingURL=ultracode-scaling.d.ts.map