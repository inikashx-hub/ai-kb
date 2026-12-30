/**
 * Pure runtime-agnostic repo rules discovery, policy compilation/evaluation,
 * and turn checkpoint record helpers for Git worktree coding sessions.
 */
export interface RepoRuleEntry {
    path: string;
    scope?: 'root' | 'subdir' | 'local' | string;
    content: string;
    dir?: string;
}
export interface LayeredRepoRules {
    files: Array<RepoRuleEntry & {
        scope: string;
        priority: number;
    }>;
    combinedPrompt: string;
    totalChars: number;
}
export interface CompiledRepoPolicies {
    prRequiredSections: string[];
    requiredPrSections: string[];
    deniedPaths: string[];
    forbiddenPaths: string[];
    requireTestsWhenChanging: string[];
    requiredTestFiles: string[];
    requiredChecks: string[];
    fileNaming: '' | 'kebab-case' | 'camelCase' | 'snake_case';
    forbidConsoleLog: boolean;
    forbidTodo: boolean;
    requireLintCheck: boolean;
    requireConventionalCommit: boolean;
    requireAiDisclosure: boolean;
    ruleCount: number;
    notes: string[];
}
export interface RepoPolicyEvaluationResult {
    ok: boolean;
    passed: boolean;
    passedCount: number;
    failedCount: number;
    totalCount: number;
    summary: string;
    actionableDiff: string;
    violations: Array<{
        rule: string;
        severity: 'error' | 'warning';
        message: string;
    }>;
    warnings: string[];
}
export interface TurnCheckpointRecord {
    checkpointId: string;
    sessionId: string;
    threadId: string;
    turnIndex: number;
    nodeCount: number;
    lastNodeId: string;
    label: string;
    gitCommit: string;
    gitTree: string;
    createdAt: string;
    modifiedFiles: string[];
}
export declare function isRepoRuleFilename(filename?: string): boolean;
export declare function discoverSubdirChainForPath(relPath?: string): string[];
export declare function layerRepoRuleFiles(entries?: RepoRuleEntry[], { activePath, maxChars }?: {
    activePath?: string;
    maxChars?: number;
}): LayeredRepoRules;
export declare function compileRepoPolicies(files?: RepoRuleEntry[], { prTemplateContent }?: {
    prTemplateContent?: string;
}): CompiledRepoPolicies;
export declare function evaluateRepoPolicies(policies?: Partial<CompiledRepoPolicies>, { changedFiles, diffText, commitMessage, prTitle, prBody, checksPassed, diagnostics, testRun, lintPassed, }?: {
    changedFiles?: string[];
    diffText?: string;
    commitMessage?: string;
    prTitle?: string;
    prBody?: string;
    checksPassed?: string[];
    diagnostics?: {
        ok?: boolean;
        errorCount?: number;
    };
    testRun?: {
        ok?: boolean;
        skipped?: boolean;
    };
    lintPassed?: boolean;
}): RepoPolicyEvaluationResult;
export declare function buildTurnCheckpointRecord({ checkpointId, sessionId, threadId, turnIndex, nodeCount, lastNodeId, label, gitCommit, gitTree, modifiedFiles, createdAt, }?: Partial<TurnCheckpointRecord>): TurnCheckpointRecord;
export declare function estimateTextTokens(text?: string): number;
export declare function computeContextBreakdown({ maxTokens, systemPrompt, instructions, repoRulesText, repoRuleCount, projectMemory, knowledgeGraphContext, messages, compactionSummary, sources, toolDeclarations, }?: {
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
}): {
    maxTokens: number;
    usedTokens: number;
    remainingTokens: number;
    utilizationPct: number;
    status: string;
    categories: {
        key: string;
        label: string;
        tokens: any;
        pct: number;
        color: string;
        detail: string;
    }[];
};
export declare function buildFocusedCompactionPrompt(messages?: any[], focus?: string): string;
export declare function buildDeterministicCompactionSummary(messages?: any[], focus?: string): string;
export declare function computeRewindPreview(activeNodes?: any[], checkpoints?: any[], targetId?: string): {
    ok: boolean;
    error: string;
    target: any;
    keptNodes: any[];
    droppedCount: number;
};
export declare function createClearUndoBuffer(thread: any): {
    threadId: string;
    title: string;
    nodes: any;
    activeRootId: string;
    compactionSummary: string;
    savedAt: string;
} | null;
export declare function restoreClearedThread(target: any, buffer: any): boolean;
export declare function parseLoopIntervalMs(raw?: string): number;
export declare function parseGoalCommandArg(raw?: string): {
    mode: 'diagnostics';
    condition: string;
    maxIterations: number;
    intervalMs: number;
} | {
    mode: 'command';
    condition: string;
    maxIterations: number;
    intervalMs: number;
} | {
    mode: 'prompt';
    condition: string;
    maxIterations: number;
    intervalMs: number;
};
export declare function evaluateGoalExitCondition({ mode, errorCount, exitCode, iteration, maxIterations, }?: {
    mode?: string;
    errorCount?: number;
    exitCode?: number;
    iteration?: number;
    maxIterations?: number;
}): {
    done: boolean;
    green: boolean;
    reason: string;
};
export declare function buildPlanModePromptDirective(opts?: {
    codingSessionActive?: boolean;
}): string;
//# sourceMappingURL=repo-memory.d.ts.map