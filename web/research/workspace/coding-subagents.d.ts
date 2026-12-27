export interface SubagentDefinition {
    name: string;
    description: string;
    tools: string[];
    disallowedTools: string[];
    model: string;
    isolation: 'worktree' | 'none';
    maxRounds: number;
    instructions: string;
    path: string;
    scope: string;
    issues: string[];
}
export interface LeaseRecord {
    id: string;
    owner: string;
    sessionId: string;
    branch: string;
    path: string;
    symbol: string;
    reason: string;
    createdAt: string;
    expiresAt: string;
}
export declare function parseSubagentFrontmatter(markdown?: string, relPath?: string, scope?: string): SubagentDefinition;
export declare function resolveSubagentToolAllowlist(def?: Partial<SubagentDefinition>, availableTools?: string[], opts?: {
    allowHitlTools?: boolean;
    allowWhenNoAvailableTools?: boolean;
}): string[];
export declare function pruneExpiredLeases(leases?: LeaseRecord[], nowMs?: number): LeaseRecord[];
export declare function createLeaseRecord(input: {
    owner?: string;
    sessionId?: string;
    branch?: string;
    path?: string;
    symbol?: string;
    reason?: string;
    ttlMs?: number;
}): {
    ok: boolean;
    lease?: LeaseRecord;
    error?: string;
};
export declare function evaluateWriteLeaseConflict(leases?: LeaseRecord[], req?: {
    owner?: string;
    path?: string;
    symbol?: string;
}): {
    allowed: boolean;
    conflict?: LeaseRecord;
    reason: string;
};
export declare function computeTaskBoardReadiness(tasks?: any[]): {
    readyIds: string[];
    blockedIds: string[];
    quarantinedIds: string[];
    doneCount: number;
    totalCount: number;
};
export declare function detectTaskBoardDagCycle(existingTasks?: any[], newTaskId?: string, newBlockedBy?: string[]): boolean;
export declare function extractExportedSignatures(source?: string): Map<string, string>;
export declare function checkSymbolSignatureCompatibility(filePath?: string, baseText?: string, parentText?: string, childText?: string): Array<{
    file: string;
    symbol: string;
    severity: 'error' | 'warning';
    message: string;
}>;
export type SubagentModelTier = 'fast' | 'balanced' | 'frontier';
export declare function resolveSubagentModelTier(raw: unknown): SubagentModelTier;
export declare function normalizeSubagentSummary(input?: any): {
    status: string;
    findings: any;
    changedFiles: unknown[];
    branch: string;
    verification: {
        passed: boolean;
        summary: string;
        checksRun: any;
    };
    confidence: number;
};
//# sourceMappingURL=coding-subagents.d.ts.map