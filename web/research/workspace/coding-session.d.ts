/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
/**
 * Core 10 coding tool primitives exposed to the model by default (P1(1)).
 * Follows the Claude Code / Codex pattern: minimal top-level schema surface
 * while folding LSP, localization, planning, verification, diagnostics, DRA,
 * ultracode, background tasks, subagents, rollback, and PR behind `code_inspect`.
 */
export declare const CORE_CODING_TOOL_NAMES: ReadonlySet<string>;
/**
 * Extended / specialized coding tools folded behind `code_inspect` on the default
 * surface. Still recognized by `isCodingTool()` and dispatched directly for
 * backward compatibility, internal subagents, PTC bindings, and explicit full-surface mode.
 */
export declare const EXTENDED_CODING_TOOL_NAMES: ReadonlySet<string>;
export declare const CODING_TOOL_NAMES: Set<string>;
export declare const CODING_READ_TOOL_NAMES: Set<string>;
export declare const CODING_WRITE_TOOL_NAMES: Set<string>;
export declare const CODE_INSPECT_ACTION_TO_TOOL: Readonly<Record<string, string>>;
export declare const CODE_INSPECT_ACTIONS: readonly string[];
export declare const CODE_INSPECT_READ_ACTIONS: ReadonlySet<string>;
export declare const CODE_INSPECT_HITL_ACTIONS: ReadonlySet<string>;
export type CodingToolSurface = 'core' | 'full';
export interface CodingToolDeclaration {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: Record<string, unknown>;
        required: string[];
    };
}
export declare function isCodingTool(name?: string): boolean;
export declare function isCoreCodingTool(name?: string): boolean;
export declare function isCodingReadTool(name?: string): boolean;
export interface CodeInspectDispatchResolution {
    ok: true;
    action: string;
    targetToolName: string;
    targetArgs: Record<string, unknown>;
    isReadOnly: boolean;
    requiresHitl: boolean;
}
export interface CodeInspectDispatchError {
    ok: false;
    status: number;
    error: string;
}
/**
 * Resolve a `code_inspect` meta-tool call to its underlying canonical `code_*`
 * tool name and merged arguments. Supports both nested `params: { ... }` and
 * flat arguments alongside `action` and `sessionId`.
 */
export declare function resolveCodeInspectDispatch(rawArgs?: Record<string, unknown> | null | undefined): CodeInspectDispatchResolution | CodeInspectDispatchError;
/**
 * Resolve whether a tool call (including `code_inspect`) requires HITL write confirmation.
 */
export declare function isCodingHitlWriteCall(toolName?: string, args?: Record<string, unknown> | null | undefined): boolean;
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
export declare function getFullCodingToolDeclarations(): CodingToolDeclaration[];
/**
 * Returns coding tool declarations for the LLM.
 * Defaults to the lean 10-tool core surface (`core`) to maximize tool-selection
 * accuracy and cut per-turn schema tokens; pass `{ surface: 'full' }` only when
 * explicit legacy individual schemas are required.
 */
export declare function getCodingToolDeclarations(opts?: {
    surface?: CodingToolSurface;
}): CodingToolDeclaration[];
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
export declare function isToolAllowedInPlanMode(name?: string, mcpAccessLevel?: string, args?: Record<string, unknown> | null): boolean;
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