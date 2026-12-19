import { type CodingToolDeclaration } from './coding-session.js';
export declare const REPO_RULE_FILENAMES: string[];
export declare function isRepoRuleFilename(name: string): boolean;
export declare function estimateTextTokens(text: string): number;
export interface RepoRuleEntry {
    path: string;
    name?: string;
    scope?: 'user' | 'root' | 'subdir';
    depth?: number;
    isLocal?: boolean;
    content: string;
}
export declare function layerRepoRuleFiles(entries?: RepoRuleEntry[], opts?: {
    maxTotalChars?: number;
}): {
    files: any[];
    totalChars: number;
    totalTokensEst: number;
    byScope: {
        user: number;
        root: number;
        subdir: number;
    };
    promptBlock: string;
};
export declare function isToolAllowedInPlanMode(toolName: string, mcpAccessLevel?: string): boolean;
export declare function filterToolsForPlanMode(tools?: CodingToolDeclaration[]): CodingToolDeclaration[];
export interface ParsedPlanDraft {
    id: string;
    title: string;
    body: string;
    steps: string[];
}
export interface ParsedPlanDraftResponse {
    cleanText: string;
    plans: ParsedPlanDraft[];
}
export declare function parsePlanDraftFromResponse(text: string): ParsedPlanDraftResponse;
export declare function computeContextBreakdown(input?: {
    maxTokens?: number;
    systemPrompt?: string;
    instructions?: string;
    repoRulesText?: string;
    repoRuleCount?: number;
    projectMemory?: string;
    messages?: any[];
    compactionSummary?: string;
    sources?: any[];
    toolDeclarations?: any[];
}): {
    maxTokens: number;
    usedTokens: any;
    remainingTokens: number;
    utilizationPct: number;
    repoRuleCount: number;
    buckets: {
        system: number;
        instructions: number;
        repoRules: number;
        memory: number;
        compactionSummary: number;
        messages: any;
        sources: any;
        tools: any;
    };
};
export declare function buildFocusedCompactionPrompt(messages?: any[], focus?: string): string;
export declare function buildDeterministicCompactionSummary(messages?: any[], focus?: string): string;
export declare function buildTurnCheckpointRecord(input: {
    checkpointId?: string;
    sessionId?: string;
    threadId?: string;
    turnIndex?: number;
    nodeCount?: number;
    lastNodeId?: string;
    label?: string;
    gitCommit?: string;
    gitBranch?: string;
    worktreeDirty?: boolean;
}): {
    checkpointId: string;
    sessionId: string;
    threadId: string;
    turnIndex: number;
    nodeCount: number;
    lastNodeId: string;
    label: string;
    gitCommit: string;
    gitBranch: string;
    worktreeDirty: boolean;
    createdAt: string;
};
export declare function computeRewindPreview(nodes?: any[], checkpoints?: any[], targetId?: string): {
    ok: boolean;
    error: string;
    target: any;
    keepCount: number;
    dropCount: number;
};
export declare function createClearUndoBuffer(thread: any): {
    threadId: string;
    nodes: any;
    activeRootId: any;
    compactionSummary: any;
    createdAt: number;
};
export declare function restoreClearedThread(thread: any, buf: any): boolean;
export type FileNamingConvention = '' | 'kebab-case' | 'camelCase' | 'snake_case';
export interface CompiledRepoPolicy {
    sourceFiles: string[];
    forbiddenPaths: string[];
    requireTestsWhenChanging: string[];
    requiredTestFiles: string[];
    requireConventionalCommit: boolean;
    requiredPrSections: string[];
    requireAiDisclosure: boolean;
    requireLintCheck: boolean;
    requiredChecks: string[];
    forbidConsoleLog: boolean;
    forbidTodo: boolean;
    fileNaming: FileNamingConvention;
    ruleCount: number;
}
export interface PolicyCheckResult {
    id: string;
    label: string;
    ok: boolean;
    status: 'pass' | 'fail';
    detail: string;
}
export interface PolicyViolation {
    ruleId: string;
    severity: 'error' | 'warning';
    message: string;
    targets: string[];
    fixHint: string;
    diffHint: string;
}
export interface RepoPolicyEvaluationReport {
    ok: boolean;
    passedCount: number;
    failedCount: number;
    totalCount: number;
    checks: PolicyCheckResult[];
    violations: PolicyViolation[];
    actionableDiff: string;
    summary: string;
}
/**
 * Compiles structured directives, fenced ```aikb-policy JSON blocks, and common
 * natural-language governance rules from AGENTS.md / CLAUDE.md / REVIEW.md into
 * a deterministic machine-checkable policy object (SWE-CC, arXiv:2610.06193).
 */
export declare function compileRepoPolicies(ruleFiles?: Array<{
    path?: string;
    content?: string;
}>, opts?: {
    prTemplateContent?: string;
}): CompiledRepoPolicy;
/**
 * Deterministic pre-PR policy evaluator returning pass/fail checks plus an
 * actionable remediation diff so the agent can self-fix violations before
 * opening a Pull Request.
 */
export declare function evaluateRepoPolicies(policy?: Partial<CompiledRepoPolicy>, context?: {
    changedFiles?: string[];
    diffText?: string;
    commitMessage?: string;
    prTitle?: string;
    prBody?: string;
    diagnostics?: {
        ok?: boolean;
        errorCount?: number;
    };
    testRun?: {
        ok?: boolean;
        skipped?: boolean;
    };
    lintPassed?: boolean;
}): RepoPolicyEvaluationReport;
//# sourceMappingURL=repo-memory.d.ts.map