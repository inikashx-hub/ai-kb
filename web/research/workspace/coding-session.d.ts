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
 * Pure optimistic concurrency guard for monotonic worktreeEpoch values.
 * When expectedEpoch is omitted/null/undefined, the guard is a no-op pass.
 * Non-numeric or mismatched values fail closed with a structured conflict payload.
 */
export declare function evaluateExpectedWorktreeEpoch(currentEpoch: number, expectedEpoch: unknown): {
    ok: true;
    currentEpoch: number;
    checked: boolean;
} | {
    ok: false;
    status: number;
    conflict: boolean;
    expectedEpoch: unknown;
    currentEpoch: number;
    error: string;
};
export type EditPlanFileAction = 'edit' | 'create' | 'delete' | 'inspect';
export interface EditPlanTargetFile {
    path: string;
    action: EditPlanFileAction;
    reason: string;
}
export interface CodingEditPlan {
    summary: string;
    targetFiles: EditPlanTargetFile[];
    invariants: string[];
    verificationCommands: string[];
    risks: string[];
    worktreeEpoch: number;
    declaredAt: string;
}
/**
 * Pure normalizer/validator for CuraLoc-style declared edit plans before modifying code.
 */
export declare function normalizeEditPlan(rawPlan?: {
    summary?: unknown;
    targetFiles?: unknown;
    invariants?: unknown;
    verificationCommands?: unknown;
    risks?: unknown;
}, opts?: {
    worktreeEpoch?: number;
    declaredAt?: string;
}): {
    ok: true;
    plan: CodingEditPlan;
} | {
    ok: false;
    status: number;
    error: string;
};
/**
 * Compact Markdown prompt summary for an active session edit plan.
 */
export declare function formatEditPlanPromptBlock(plan: CodingEditPlan | null | undefined, currentEpoch?: number): string;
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
export declare function isCodeOnlySlashCommand(cmd?: string): boolean;
export declare function isToolAllowedInPlanMode(name?: string, mcpAccessLevel?: string): boolean;
export declare function filterToolsForPlanMode<T extends {
    name?: string;
}>(declarations?: T[], mcpLookup?: Map<string, any> | Record<string, any> | null): T[];
export declare function filterToolsForAutonomousAllowlist<T extends {
    name?: string;
}>(declarations?: T[], allowlist?: readonly string[] | Set<string> | null): T[];
export declare function parsePlanDraftFromResponse(text?: string): {
    cleanText: string;
    plans: Array<{
        id: string;
        title: string;
        body: string;
    }>;
};
//# sourceMappingURL=coding-session.d.ts.map