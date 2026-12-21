/**
 * Pure runtime-agnostic LSP config validation, offset/line-col helpers,
 * static security audit scanner, inline review comments, and ship checklist builder.
 */
export interface LspServerEntry {
    id: string;
    command: string;
    args: string[];
    extensions: string[];
    builtin?: boolean;
}
export interface ParsedLspConfig {
    ok: boolean;
    sourcePath: string;
    servers: LspServerEntry[];
    rejected: Array<{
        id: string;
        reason: string;
    }>;
    error?: string;
}
export declare function parseLspConfigJson(rawJson?: string, sourcePath?: string): ParsedLspConfig;
export declare function getLspServerForPath(config: Partial<ParsedLspConfig> | null, relPath?: string): LspServerEntry | null;
export declare function lineColFromOffset(text?: string, offset?: number): {
    line: number;
    column: number;
};
export declare function offsetFromLineCol(text?: string, line?: number, column?: number): number;
export declare function formatLspSymbolKind(rawKind?: unknown): string;
export declare function computeRenamePreviewSummary(locations?: Array<{
    path?: string;
}>, oldName?: string, newName?: string): {
    oldName: string;
    newName: string;
    locationCount: number;
    fileCount: number;
    files: string[];
    summary: string;
};
export interface SecurityFinding {
    id: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    category: string;
    path: string;
    line: number;
    message: string;
    snippet: string;
}
export declare function runStaticSecurityAudit(filesToScan?: Array<{
    path: string;
    content: string;
}>, { scope }?: {
    scope?: string;
}): {
    ok: boolean;
    scope: string;
    passed: boolean;
    counts: {
        critical: number;
        high: number;
        medium: number;
        low: number;
    };
    totalFindings: number;
    findings: SecurityFinding[];
    summary: string;
};
export declare function buildInlineReviewComment({ path, line, severity, body, layerSha, author, }?: {
    path?: string;
    line?: number;
    severity?: string;
    body?: string;
    layerSha?: string;
    author?: string;
}): {
    ok: boolean;
    error: string;
    comment?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    comment: {
        id: string;
        path: string;
        line: number;
        severity: string;
        body: string;
        layerSha: string;
        author: string;
        createdAt: string;
    };
};
export interface ShipChecklistInput {
    diagnostics?: {
        errorCount?: number;
        warningCount?: number;
    } | null;
    diagnosticsOk?: boolean;
    diagnosticsSummary?: string;
    security?: {
        passed?: boolean;
        counts?: {
            critical?: number;
            high?: number;
        };
        summary?: string;
    } | null;
    securityPassed?: boolean;
    securitySummary?: string;
    stackLayers?: unknown[];
    dirtyFilesCount?: number;
    diffFiles?: number;
    diffSummary?: string;
    testRun?: {
        skipped?: boolean;
        ok?: boolean;
        passed?: boolean;
        summary?: string;
    } | null;
    testsRun?: boolean;
    testsPassed?: boolean;
    testsSummary?: string;
    policyReport?: {
        ok?: boolean;
        passed?: boolean;
        summary?: string;
    } | null;
    policiesPassed?: boolean;
    policySummary?: string;
    previewOk?: boolean;
    previewSkipped?: boolean;
    previewSummary?: string;
    unresolvedBlockers?: number;
    draFlaggedHunks?: number;
    draSummary?: string;
    blockOnDraResidue?: boolean;
    commitMessage?: string;
    prTitle?: string;
    prBody?: string;
}
export declare function buildShipChecklistSummary(input?: ShipChecklistInput): {
    ready: boolean;
    readyToShip: boolean;
    steps: {
        id: string;
        label: string;
        status: string;
        summary: string;
    }[];
    checks: {
        id: string;
        label: string;
        ok: boolean;
        status: string;
        summary: string;
    }[];
    commitMessage: string;
    prTitle: string;
    prBody: string;
    summary: string;
};
//# sourceMappingURL=code-intelligence.d.ts.map