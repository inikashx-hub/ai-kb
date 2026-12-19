export declare function parseLspConfigJson(rawJson: string, sourcePath?: string): {
    ok: boolean;
    sourcePath: string;
    servers: any[];
    rejected: any[];
    errors: string[];
};
export declare function getLspServerForPath(cfg: any, relPath: string): any;
export declare function formatLspSymbolKind(kind: number | string): string;
export declare function lineColFromOffset(text: string, offset: number): {
    line: number;
    col: number;
};
export declare function offsetFromLineCol(text: string, line: number, col?: number): number;
export declare function computeRenamePreviewSummary(locations?: any[], oldName?: string, newName?: string): {
    oldName: string;
    newName: string;
    totalEdits: number;
    fileCount: number;
    files: string[];
    summary: string;
};
export declare function parseLoopIntervalMs(raw: string): number;
export declare function parseGoalCommandArg(rawArg: string): {
    mode: "command" | "diagnostics" | "prompt";
    condition: string;
    maxIterations: number;
    intervalMs: number;
};
export declare function evaluateGoalExitCondition(input: {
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
export declare function runStaticSecurityAudit(files?: Array<{
    path: string;
    content: string;
}>, opts?: {
    scope?: string;
}): {
    ok: boolean;
    scope: string;
    passed: boolean;
    findings: any[];
    counts: {
        critical: number;
        high: number;
        medium: number;
        low: number;
    };
    highCount: number;
    mediumCount: number;
    lowCount: number;
    summary: string;
};
export declare function buildInlineReviewComment(input: {
    path?: string;
    line?: number;
    severity?: string;
    body?: string;
    layerSha?: string;
    author?: string;
}): {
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
    error: string;
};
export declare function buildShipChecklistSummary(input?: any): {
    ready: boolean;
    readyToShip: boolean;
    checks: {
        id: string;
        label: string;
        ok: boolean;
        status: 'pass' | 'fail';
        detail: string;
    }[];
    steps: {
        id: string;
        label: string;
        ok: boolean;
        status: 'pass' | 'fail';
        detail: string;
    }[];
    passedCount: number;
    totalCount: number;
    summary: string;
};
//# sourceMappingURL=code-intelligence.d.ts.map