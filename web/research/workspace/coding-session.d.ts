/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
export declare const CODING_TOOL_NAMES: Set<string>;
export declare const CODING_READ_TOOL_NAMES: Set<string>;
export declare const CODING_WRITE_TOOL_NAMES: Set<string>;
export interface CodingToolDeclaration {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: Record<string, any>;
        required: string[];
    };
}
export declare function isCodingTool(name?: string): boolean;
export declare function isCodingReadTool(name?: string): boolean;
/**
 * Pure glob matcher supporting `*`, `**`, `?`, and brace `{a,b}` patterns over forward-slash relative paths.
 */
export declare function matchCodingGlob(relPath?: string, pattern?: string): boolean;
export interface ParsedPatchHunk {
    oldStart?: number;
    oldLines: string[];
    newLines: string[];
    contextHeader?: string;
}
export interface ParsedFilePatch {
    op: 'update' | 'add' | 'delete';
    path: string;
    moveTo?: string;
    content?: string;
    hunks: ParsedPatchHunk[];
}
export interface ParsedPatchResult {
    ok: boolean;
    format: 'codex' | 'unified' | 'unknown';
    files: ParsedFilePatch[];
    error?: string;
}
/**
 * Parse either Codex `*** Begin Patch` envelopes or standard unified diffs (`--- a/... +++ b/...`).
 */
export declare function parseCodexOrUnifiedPatch(patchText?: string): ParsedPatchResult;
/**
 * Pure line-array patch applicator for hunks (exact sequence search with optional line-offset hint).
 */
export declare function applyHunksToText(originalText?: string, hunks?: ParsedPatchHunk[]): {
    ok: true;
    text: string;
} | {
    ok: false;
    error: string;
};
export declare function getCodingToolDeclarations(): CodingToolDeclaration[];
export declare function splitCodingShellCommand(rawCommandLine?: string): {
    command: string;
    args: string[];
};
export interface UnifiedDiffLine {
    kind: 'add' | 'del' | 'hunk' | 'ctx';
    text: string;
}
export interface UnifiedDiffFileBlock {
    filePath: string;
    header: string;
    lines: UnifiedDiffLine[];
}
export declare function parseUnifiedDiffFiles(patchText?: string): UnifiedDiffFileBlock[];
//# sourceMappingURL=coding-session.d.ts.map