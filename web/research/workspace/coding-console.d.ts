/**
 * Pure runtime-agnostic view-model builders for the Unified Autonomous Coding Console.
 * Zero Node/DOM globals — safe to share across browser UI and node:test unit tests.
 */
export interface ConsoleTaskDagNode {
    id: string;
    title: string;
    status: string;
    priority: string;
    owner: string;
    layer: number;
    blockedBy: string[];
    unresolvedBlockers: string[];
    isReady: boolean;
    isQuarantined: boolean;
    quarantineReason: string;
    tags: string[];
}
export interface ConsoleTaskDagView {
    nodes: ConsoleTaskDagNode[];
    layers: Array<{
        layer: number;
        nodes: ConsoleTaskDagNode[];
    }>;
    counts: {
        total: number;
        ready: number;
        blocked: number;
        inProgress: number;
        completed: number;
        quarantined: number;
    };
}
export declare function buildConsoleTaskDagView(teamState?: any): ConsoleTaskDagView;
export interface ConsoleSubagentWorktree {
    sessionId: string;
    title: string;
    branch: string;
    baseRef: string;
    worktreeEpoch: number;
    isActive: boolean;
    isChild: boolean;
    parentSessionId: string;
    leases: Array<{
        id: string;
        owner: string;
        path: string;
        symbol: string;
    }>;
    canMerge: boolean;
}
export interface ConsoleSubagentView {
    worktrees: ConsoleSubagentWorktree[];
    childWorktrees: ConsoleSubagentWorktree[];
    definitions: Array<{
        name: string;
        description: string;
        model: string;
        isolation: string;
        source: string;
    }>;
    activeLeaseCount: number;
}
export declare function buildConsoleSubagentView({ sessions, activeSessionId, subagents, leases, }?: {
    sessions?: any[];
    activeSessionId?: string;
    subagents?: any;
    leases?: any[];
}): ConsoleSubagentView;
export interface ConsoleDecisionItem {
    id: string;
    kind: 'hook' | 'classifier' | 'exec_approval' | 'team_permission';
    status: 'allowed' | 'blocked' | 'pending' | 'info';
    title: string;
    detail: string;
    event: string;
    exitCode: number | null;
    at: string;
    requestId: string;
}
export declare function buildConsoleDecisionsView({ hooksConfig, securityPolicy, pendingExec, teamPermissions, }?: {
    hooksConfig?: any;
    securityPolicy?: any;
    pendingExec?: any;
    teamPermissions?: any[];
}): {
    mode: string;
    allowRuleCount: any;
    denyRuleCount: any;
    hookCount: any;
    pendingCount: number;
    blockedCount: number;
    allowedCount: number;
    items: ConsoleDecisionItem[];
};
export declare function buildConsoleDraOverlay({ diffData, draReport, }?: {
    diffData?: any;
    draReport?: any;
}): {
    totalFiles: number;
    totalAdditions: number;
    totalDeletions: number;
    totalHunks: number;
    flaggedCount: number;
    churnRatio: number;
    summary: string;
    flaggedHunks: {
        hunkId: string;
        filePath: string;
        header: string;
        flag: string;
        reason: string;
        severity: string;
        revertable: boolean;
    }[];
    byFile: Record<string, {
        hunkId: string;
        filePath: string;
        header: string;
        flag: string;
        reason: string;
        severity: string;
        revertable: boolean;
    }[]>;
};
export declare function buildConsoleStratumView(stratumData?: any): {
    ready: boolean;
    repoKey: string;
    headCommit: string;
    l0FileCount: number;
    l0SymbolCount: number;
    l0CoChangeEdges: number;
    l1FreshNotes: any[];
    l1StaleNotes: any[];
    l1Total: number;
    l2Runs: any[];
    rejectedPromotions: any[];
};
export declare function computeConsoleActionState({ activeSession, pendingExec, teamPermissions, checkpoints, subagentWorktrees, diffData, }?: {
    activeSession?: any;
    pendingExec?: any;
    teamPermissions?: any[];
    checkpoints?: any[];
    subagentWorktrees?: any[];
    diffData?: any;
}): {
    canApprove: boolean;
    pendingApprovals: number;
    canRewind: boolean;
    checkpointCount: number;
    canMerge: boolean;
    mergeCandidateCount: number;
    canOpenDraftPr: boolean;
    hasChanges: boolean;
};
//# sourceMappingURL=coding-console.d.ts.map