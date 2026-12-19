/**
 * Pure runtime-agnostic Code Intelligence, LSP Config Validation,
 * Static Security Audit, Stacked PR Review, Ship Checklist, and
 * Autonomous Goal/Loop helpers. Zero Node/DOM globals.
 */
export interface LspServerConfig {
    id: string;
    command: string;
    args: string[];
    extensions: string[];
    languages: string[];
    initializationOptions?: Record<string, any>;
}
export interface ParsedLspConfig {
    ok: boolean;
    sourcePath: string;
    servers: LspServerConfig[];
    rejected: Array<{
        id: string;
        reason: string;
    }>;
    error?: string;
}
/**
 * Parse and strictly validate a `.lsp.json` configuration without allowing arbitrary paths or shell flags.
 */
export declare function parseLspConfigJson(rawJson?: string, sourcePath?: string): ParsedLspConfig;
export declare function getLspServerForPath(config: ParsedLspConfig | null | undefined, relPath?: string): LspServerConfig | null;
export declare function offsetFromLineCol(text?: string, line?: number, column?: number): number;
export declare function lineColFromOffset(text?: string, offset?: number): {
    line: number;
    column: number;
};
export declare function formatLspSymbolKind(kind?: string): string;
export declare function computeRenamePreviewSummary(locations?: Array<{
    path: string;
    line: number;
    column: number;
    preview?: string;
}>, oldName?: string, newName?: string): {
    fileCount: number;
    occurrenceCount: number;
    files: Array<{
        path: string;
        count: number;
        lines: number[];
    }>;
    summary: string;
};
export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low';
export interface SecurityFinding {
    id: string;
    ruleId: string;
    severity: SecuritySeverity;
    title: string;
    path: string;
    line: number;
    snippet: string;
    remediation: string;
}
export interface SecurityAuditReport {
    ok: boolean;
    scope: 'diff' | 'worktree' | 'repo';
    filesScanned: number;
    findings: SecurityFinding[];
    counts: {
        critical: number;
        high: number;
        medium: number;
        low: number;
    };
    score: number;
    passed: boolean;
    summary: string;
}
export declare function runStaticSecurityAudit(files?: Array<{
    path: string;
    content: string;
    onlyLines?: number[];
}>, opts?: {
    scope?: 'diff' | 'worktree' | 'repo';
    maxFindings?: number;
}): SecurityAuditReport;
export interface StackLayer {
    index: number;
    sha: string;
    shortSha: string;
    subject: string;
    author: string;
    date: string;
    filesChanged: number;
    insertions: number;
    deletions: number;
    isWorkingTree?: boolean;
}
export interface InlineReviewComment {
    id: string;
    path: string;
    line: number;
    severity: 'blocker' | 'suggestion' | 'nit' | 'praise';
    body: string;
    layerSha?: string;
    author: string;
    createdAt: string;
}
/**
 * Parse git log formatted with ASCII unit/record separators (`\x1f` / `\x1e`).
 */
export declare function parseStackedCommitLog(rawLog?: string): StackLayer[];
export declare function buildInlineReviewComment(input: {
    id?: string;
    path: string;
    line: number;
    severity?: string;
    body: string;
    layerSha?: string;
    author?: string;
    createdAt?: string;
}): {
    ok: true;
    comment: InlineReviewComment;
} | {
    ok: false;
    error: string;
};
export declare function parseLoopIntervalMs(spec?: string): number;
export declare function parseGoalCommandArg(rawArg?: string): {
    condition: string;
    mode: 'diagnostics' | 'command' | 'prompt';
    maxIterations: number;
    intervalMs: number;
};
export declare function evaluateGoalExitCondition(opts: {
    mode: 'diagnostics' | 'command' | 'prompt';
    exitCode?: number;
    errorCount?: number;
    iteration: number;
    maxIterations: number;
}): {
    done: boolean;
    green: boolean;
    reason: string;
};
export interface ShipCheckStep {
    id: 'diagnostics' | 'security' | 'stack' | 'tests';
    label: string;
    status: 'pass' | 'warn' | 'fail' | 'skipped';
    detail: string;
}
export interface ShipChecklistSummary {
    readyToShip: boolean;
    steps: ShipCheckStep[];
    summary: string;
    blockers: string[];
}
export declare function buildShipChecklistSummary(input: {
    diagnostics?: {
        ok?: boolean;
        errorCount?: number;
        warningCount?: number;
    } | null;
    security?: SecurityAuditReport | null;
    stackLayers?: StackLayer[] | null;
    dirtyFilesCount?: number;
    testRun?: {
        ok?: boolean;
        exitCode?: number;
        command?: string;
        skipped?: boolean;
    } | null;
}): ShipChecklistSummary;
//# sourceMappingURL=code-intelligence.d.ts.map