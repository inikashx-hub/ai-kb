/**
 * Delta Residue Attribution (DRA) & Safe Hunk Pruning (pure logic, zero Node/DOM globals).
 *
 * Groups unified git diff hunks by file and function scope, flags:
 *   - debug_code: leftover console.log/debug/trace, debugger, print/pdb/TODO(debug)
 *   - speculative_fallback: silent empty catch, broad fallback chains, "just in case" guards
 *   - unrelated_refactor: out-of-scope edits, formatting-only or comment-only churn
 *
 * Also supports exact fail-closed hunk reversion inside file contents so unneeded
 * residue hunks can be cleanly reverted (in descending line order) before re-testing.
 */
export type DraCategory = 'core' | 'debug_code' | 'speculative_fallback' | 'unrelated_refactor';
export type DraSeverity = 'none' | 'low' | 'medium' | 'high';
export interface ParsedDiffHunk {
    hunkId: string;
    filePath: string;
    fileHeader: string;
    functionScope: string;
    headerLine: string;
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    rawLines: string[];
    addedLines: string[];
    removedLines: string[];
    contextLines: string[];
    rawHunk: string;
    isNewFile: boolean;
    isDeletedFile: boolean;
}
export interface ClassifiedDiffHunk extends ParsedDiffHunk {
    category: DraCategory;
    flagged: boolean;
    severity: DraSeverity;
    confidence: number;
    reasons: string[];
    autoRevertRecommended: boolean;
}
export interface DraFunctionGroup {
    functionScope: string;
    hunkCount: number;
    flaggedCount: number;
    autoRevertCount: number;
    additions: number;
    deletions: number;
    categories: Record<DraCategory, number>;
    hunkIds: string[];
}
export interface DraFileGroup {
    filePath: string;
    hunkCount: number;
    flaggedCount: number;
    autoRevertCount: number;
    additions: number;
    deletions: number;
    functions: DraFunctionGroup[];
}
export interface DraReport {
    ok: boolean;
    totalHunks: number;
    coreHunks: number;
    flaggedHunks: number;
    autoRevertCandidateIds: string[];
    byCategory: Record<DraCategory, number>;
    totalAdditions: number;
    totalDeletions: number;
    flaggedAdditions: number;
    flaggedDeletions: number;
    churnRatio: number;
    groups: DraFileGroup[];
    hunks: ClassifiedDiffHunk[];
    summary: string;
}
export interface AnalyzeDraOptions {
    originalRequest?: string;
    targetFiles?: readonly string[];
    allowedSymbols?: readonly string[];
}
/**
 * Parse a unified git diff string into structured hunks with stable hunkIds.
 */
export declare function parseDiffHunksForDra(diffText: string): ParsedDiffHunk[];
/**
 * Classify a single diff hunk for Delta Residue Attribution.
 */
export declare function classifyHunkResidue(hunk: ParsedDiffHunk, opts?: AnalyzeDraOptions): ClassifiedDiffHunk;
/**
 * Group classified hunks by file path and function scope.
 */
export declare function groupHunksByFileAndFunction(hunks: readonly ClassifiedDiffHunk[]): DraFileGroup[];
/**
 * Full Delta Residue Attribution (DRA) report for a unified git diff.
 */
export declare function analyzeDeltaResidue(diffText: string, opts?: AnalyzeDraOptions): DraReport;
/**
 * Pure, fail-closed reverse application of selected unified diff hunks against current file content.
 * Hunks are applied in descending newStart order so earlier line numbers never shift.
 */
export declare function revertHunksFromFileContent(content: string, hunks: readonly ParsedDiffHunk[]): {
    ok: true;
    content: string;
    revertedHunkIds: string[];
} | {
    ok: false;
    error: string;
    failedHunkId: string;
};
//# sourceMappingURL=delta-residue.d.ts.map