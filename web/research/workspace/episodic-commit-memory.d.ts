/**
 * Step 4: Subtask-level episodic memory (arXiv:2602.21611) and
 * MemCoder commit-distilled memory (arXiv:2603.13258).
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM dependencies and zero `any`.
 */
export declare const DEFAULT_MAX_SUBTASK_EPISODES = 120;
export declare const DEFAULT_MAX_COMMIT_MEMORIES = 100;
export type SubtaskType = 'plan' | 'localize' | 'edit' | 'verify' | 'ultracode' | 'rollback' | 'debug' | 'other';
export type SubtaskOutcome = 'success' | 'partial' | 'failure' | 'blocked';
export interface SubtaskEpisode {
    id: string;
    sessionId: string;
    subtaskType: SubtaskType;
    goal: string;
    targetFiles: string[];
    outcome: SubtaskOutcome;
    lesson: string;
    evidence: string;
    errorSignature?: string;
    worktreeEpoch: number;
    commitHash: string;
    hitCount: number;
    createdAt: string;
}
export interface ScoredSubtaskEpisode {
    episode: SubtaskEpisode;
    score: number;
    matchReasons: string[];
}
export type CommitMemoryKind = 'fix' | 'feat' | 'refactor' | 'perf' | 'security' | 'test' | 'revert' | 'chore';
export interface ParsedGitCommit {
    commitHash: string;
    authoredAt: string;
    subject: string;
    body: string;
    files: string[];
}
export interface CommitDistilledMemory {
    id: string;
    commitHash: string;
    shortHash: string;
    kind: CommitMemoryKind;
    title: string;
    lesson: string;
    files: string[];
    scopes: string[];
    breaking: boolean;
    reverted: boolean;
    pinnedCommit: string;
    authoredAt: string;
    confidence: number;
}
export interface ScoredCommitMemory {
    memory: CommitDistilledMemory;
    score: number;
    matchReasons: string[];
}
/**
 * Canonicalize an error string into a stable signature by removing volatile
 * timestamps, temp paths, hex addresses, and line/column numbers.
 */
export declare function normalizeErrorSignature(rawError: unknown): string;
export declare function createSubtaskEpisode(input?: {
    id?: string;
    sessionId?: string;
    subtaskType?: string;
    goal?: string;
    targetFiles?: readonly string[];
    outcome?: string;
    lesson?: string;
    evidence?: string;
    errorSignature?: string;
    worktreeEpoch?: number;
    commitHash?: string;
    hitCount?: number;
    createdAt?: string;
}): SubtaskEpisode | null;
/**
 * Append a subtask episode while deduplicating repeated identical outcomes
 * and enforcing the bounded ring cap.
 */
export declare function appendSubtaskEpisode(existing: readonly SubtaskEpisode[] | undefined, episode: SubtaskEpisode | null, opts?: {
    maxEpisodes?: number;
}): {
    episodes: SubtaskEpisode[];
    added: boolean;
    deduplicated: boolean;
};
/**
 * Rank subtask episodes relevant to the current query and active files.
 * Slightly boosts failure/blocked lessons so the agent avoids repeating dead ends.
 */
export declare function retrieveRelevantSubtaskEpisodes(episodes?: readonly SubtaskEpisode[], opts?: {
    query?: string;
    activeFiles?: readonly string[];
    subtaskType?: SubtaskType | string;
    maxItems?: number;
    nowMs?: number;
}): ScoredSubtaskEpisode[];
export declare function formatSubtaskEpisodesPromptBlock(episodes?: readonly SubtaskEpisode[], maxChars?: number): string;
/**
 * Parse delimited git log output produced by:
 *   git log -n N --format="__MEMCODER_COMMIT__%H%x1f%aI%x1f%s%x1f%b%n__MEMCODER_FILES__" --name-only
 * Also tolerates simple "__STRATUM_COMMIT__%H|%aI" output gracefully.
 */
export declare function parseGitCommitLogForDistillation(logRaw: string): ParsedGitCommit[];
export declare function classifyCommitKind(subject: string): {
    kind: CommitMemoryKind;
    breaking: boolean;
    reverted: boolean;
};
/**
 * Distill parsed git commits into structured, prompt-injection-safe MemCoder memories.
 * Filters trivial churn, flags reverts & breaking changes, and deduplicates by commitHash.
 */
export declare function distillCommitEntriesToMemory(commits?: readonly ParsedGitCommit[], existing?: readonly CommitDistilledMemory[], opts?: {
    maxEntries?: number;
    headCommit?: string;
}): {
    memories: CommitDistilledMemory[];
    addedCount: number;
    skippedNoise: number;
    blockedInjection: number;
};
/**
 * Retrieve commit-distilled memories relevant to the active files and query.
 */
export declare function retrieveRelevantCommitMemories(memories?: readonly CommitDistilledMemory[], opts?: {
    query?: string;
    activeFiles?: readonly string[];
    maxItems?: number;
}): ScoredCommitMemory[];
export declare function formatCommitMemoriesPromptBlock(memories?: readonly CommitDistilledMemory[], maxChars?: number): string;
/**
 * Convert high-confidence commit-distilled memories into Stratum L1 note candidates
 * so they pass through the standard RAC provenance gate before persistence.
 */
export declare function buildMemCoderL1NoteCandidates(memories?: readonly CommitDistilledMemory[], opts?: {
    minConfidence?: number;
    maxNotes?: number;
}): Array<{
    category: string;
    title: string;
    content: string;
    files: string[];
    pinnedCommit: string;
    source: string;
    verifiedBy: string;
}>;
//# sourceMappingURL=episodic-commit-memory.d.ts.map