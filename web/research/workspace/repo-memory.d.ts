/**
 * Pure runtime-agnostic Repo Memory, Rules Layering, Plan Mode Read-Only Gate,
 * Context Breakdown Inspector, Focused Compaction & Unified Turn Rewind helpers.
 * Zero Node/DOM globals.
 */
export declare const REPO_RULE_BASE_FILENAMES: readonly ['CLAUDE.md', 'AGENTS.md', 'REVIEW.md'];
export declare const REPO_RULE_LOCAL_FILENAMES: readonly ['CLAUDE.local.md', 'AGENTS.local.md', 'REVIEW.local.md'];
export declare const REPO_RULE_ALL_FILENAMES: Set<string>;
export type RepoRuleScope = 'user' | 'root' | 'subdir';
export interface RawRepoRuleFile {
    path: string;
    name?: string;
    scope: RepoRuleScope;
    content: string;
    modifiedAt?: string;
}
export interface LayeredRepoRuleFile {
    path: string;
    dirPath: string;
    name: string;
    scope: RepoRuleScope;
    depth: number;
    isLocal: boolean;
    priority: number;
    content: string;
    chars: number;
    tokensEst: number;
    truncated: boolean;
    modifiedAt?: string;
}
export interface LayeredRepoRulesResult {
    files: LayeredRepoRuleFile[];
    totalChars: number;
    totalTokensEst: number;
    droppedCount: number;
    promptBlock: string;
    byScope: {
        user: number;
        root: number;
        subdir: number;
    };
}
export declare function isRepoRuleFilename(fileNameOrPath?: string): boolean;
/**
 * Compute directory chain from repo root down to a target relative file path.
 * E.g. "src/server/routes/chat.ts" -> ["", "src", "src/server", "src/server/routes"].
 */
export declare function discoverSubdirChainForPath(relPath?: string): string[];
/**
 * Layer user, repo-root, and subdirectory CLAUDE.md / AGENTS.md / REVIEW.md files
 * in deterministic precedence order with per-file and total character budgets.
 */
export declare function layerRepoRuleFiles(entries?: RawRepoRuleFile[], opts?: {
    activePath?: string;
    maxFileChars?: number;
    maxTotalChars?: number;
    maxFiles?: number;
}): LayeredRepoRulesResult;
export declare function formatRepoRulesPrompt(files?: LayeredRepoRuleFile[]): string;
export declare const PLAN_MODE_BLOCKED_CODING_TOOLS: Set<string>;
export declare const PLAN_MODE_BLOCKED_TOOLS: Set<string>;
/**
 * Determine whether a tool call is allowed under Plan Mode's strict read-only gate.
 */
export declare function isToolAllowedInPlanMode(toolName?: string, mcpAccessLevel?: string): boolean;
/**
 * Strip mutating tool declarations when Plan Mode is enabled.
 */
export declare function filterToolsForPlanMode(declarations?: any[], mcpAccessLookup?: Map<string, any> | null): any[];
export declare function buildPlanModePromptDirective(opts?: {
    codingSessionActive?: boolean;
}): string;
export interface ParsedPlanBlock {
    title: string;
    body: string;
    id: string;
}
export declare function parsePlanDraftFromResponse(rawMarkdown?: string): {
    cleanText: string;
    plans: ParsedPlanBlock[];
};
export declare function estimateTextTokens(text?: string): number;
export interface ContextBreakdownCategory {
    key: 'system_prompt' | 'repo_rules' | 'project_memory' | 'history' | 'sources' | 'tool_schemas' | 'other';
    label: string;
    tokens: number;
    chars: number;
    pct: number;
    color: string;
    detail: string;
}
export interface ContextBreakdownReport {
    usedTokens: number;
    maxTokens: number;
    freeTokens: number;
    utilizationPct: number;
    status: 'ok' | 'warn' | 'danger';
    messageCount: number;
    hasCompactionSummary: boolean;
    compactionSummaryTokens: number;
    repoRuleCount: number;
    categories: ContextBreakdownCategory[];
    topHeavyTurns: Array<{
        index: number;
        role: string;
        tokens: number;
        preview: string;
    }>;
}
export declare function computeContextBreakdown(opts?: {
    maxTokens?: number;
    systemPrompt?: string;
    instructions?: string;
    repoRulesText?: string;
    repoRuleCount?: number;
    projectMemory?: string;
    knowledgeGraphContext?: string;
    messages?: any[];
    compactionSummary?: string;
    sources?: any[];
    toolDeclarations?: any[];
    attachmentsText?: string;
}): ContextBreakdownReport;
export declare function buildFocusedCompactionPrompt(messages?: any[], focus?: string): string;
export declare function buildDeterministicCompactionSummary(messages?: any[], focus?: string): string;
export interface TurnCheckpointRecord {
    checkpointId: string;
    sessionId?: string;
    threadId?: string;
    turnIndex: number;
    nodeCount: number;
    lastNodeId: string;
    label: string;
    gitCommit?: string;
    gitBranch?: string;
    worktreeDirty?: boolean;
    createdAt: string;
}
export declare function buildTurnCheckpointRecord(input: Partial<TurnCheckpointRecord> & {
    checkpointId: string;
    turnIndex: number;
    nodeCount: number;
    lastNodeId?: string;
    label?: string;
}): TurnCheckpointRecord;
export declare function computeRewindPreview(nodes?: any[], checkpoints?: TurnCheckpointRecord[], targetCheckpointId?: string): {
    ok: boolean;
    target: TurnCheckpointRecord | null;
    keptNodes: any[];
    droppedCount: number;
    error?: string;
};
export interface ClearUndoBuffer {
    threadId: string;
    title: string;
    nodes: any[];
    compactionSummary: string;
    checkpoints: TurnCheckpointRecord[];
    clearedAt: string;
}
export declare function createClearUndoBuffer(thread: any): ClearUndoBuffer | null;
export declare function restoreClearedThread(thread: any, undoBuffer: ClearUndoBuffer | null): boolean;
//# sourceMappingURL=repo-memory.d.ts.map