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
export interface ConsoleRawTask {
    id?: string | number;
    taskId?: string | number;
    title?: string;
    status?: string;
    priority?: string;
    assignedTo?: string;
    owner?: string;
    claimedBy?: string;
    blockedBy?: unknown[];
    quarantined?: boolean;
    quarantineReason?: string;
    flagReason?: string;
    tags?: unknown[];
}
export interface ConsoleTeamStateInput {
    tasks?: ConsoleRawTask[];
}
export declare function buildConsoleTaskDagView(teamState?: ConsoleTeamStateInput | null): ConsoleTaskDagView;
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
export interface ConsoleRawSession {
    sessionId?: string;
    id?: string;
    parentSessionId?: string;
    meta?: {
        parentSessionId?: string;
    };
    branch?: string;
    title?: string;
    baseRef?: string;
    worktreeEpoch?: number;
}
export interface ConsoleRawLease {
    leaseId?: string;
    id?: string;
    sessionId?: string;
    branch?: string;
    owner?: string;
    path?: string;
    symbol?: string;
}
export interface ConsoleRawSubagentDef {
    name?: string;
    id?: string;
    description?: string;
    model?: string;
    modelTier?: string;
    isolation?: string;
    sourcePath?: string;
    source?: string;
}
export type ConsoleSubagentsInput = ConsoleRawSubagentDef[] | {
    subagents?: ConsoleRawSubagentDef[];
    definitions?: ConsoleRawSubagentDef[];
} | null;
export declare function buildConsoleSubagentView({ sessions, activeSessionId, subagents, leases, }?: {
    sessions?: ConsoleRawSession[];
    activeSessionId?: string;
    subagents?: ConsoleSubagentsInput;
    leases?: ConsoleRawLease[];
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
export interface ConsoleHookRun {
    id?: string | number;
    blocked?: boolean;
    exitCode?: number | string;
    ok?: boolean;
    event?: string;
    toolName?: string;
    summary?: string;
    message?: string;
    stderr?: string;
    at?: string;
    finishedAt?: string;
}
export interface ConsoleHooksConfigInput {
    hooks?: unknown[];
    recentRuns?: ConsoleHookRun[];
}
export interface ConsoleSecurityPolicyInput {
    mode?: string;
    allowRules?: unknown[];
    denyRules?: unknown[];
    policy?: {
        mode?: string;
        allowRules?: unknown[];
        denyRules?: unknown[];
    };
}
export interface ConsolePendingExecInput {
    commandLine?: string;
    command?: string;
    matchedRule?: string;
    mode?: string;
}
export interface ConsoleTeamPermissionInput {
    requestId?: string | number;
    id?: string | number;
    status?: string;
    agentName?: string;
    toolName?: string;
    summary?: string;
    risk?: string;
    createdAt?: string;
    decidedAt?: string;
}
export declare function buildConsoleDecisionsView({ hooksConfig, securityPolicy, pendingExec, teamPermissions, }?: {
    hooksConfig?: ConsoleHooksConfigInput | null;
    securityPolicy?: ConsoleSecurityPolicyInput | null;
    pendingExec?: ConsolePendingExecInput | null;
    teamPermissions?: ConsoleTeamPermissionInput[];
}): {
    mode: string;
    allowRuleCount: number;
    denyRuleCount: number;
    hookCount: number;
    pendingCount: number;
    blockedCount: number;
    allowedCount: number;
    totalItemCount: number;
    items: ConsoleDecisionItem[];
};
export interface ConsoleDiffDataInput {
    totalFiles?: number;
    totalAdditions?: number;
    totalDeletions?: number;
}
export interface ConsoleDraHunk {
    hunkId?: string;
    id?: string;
    filePath?: string;
    path?: string;
    header?: string;
    functionName?: string;
    flag?: string;
    classification?: string;
    category?: string;
    reason?: string;
    summary?: string;
    severity?: string;
    flagged?: boolean;
    autoRevertible?: boolean;
}
export interface ConsoleDraAnalysis {
    hunks?: ConsoleDraHunk[];
    totalHunks?: number;
    flaggedHunks?: number;
    churnRatio?: number;
    summary?: string;
}
export interface ConsoleDraReportInput extends ConsoleDraAnalysis {
    before?: ConsoleDraAnalysis;
    after?: ConsoleDraAnalysis;
}
export declare function buildConsoleDraOverlay({ diffData, draReport, }?: {
    diffData?: ConsoleDiffDataInput | null;
    draReport?: ConsoleDraReportInput | null;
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
export interface ConsoleStratumNote {
    stale?: boolean;
    [key: string]: unknown;
}
export interface ConsoleStratumInput {
    ok?: boolean;
    repoKey?: string;
    l0?: {
        headCommit?: string;
        fileCount?: number;
        symbolCount?: number;
        coChangeEdgeCount?: number;
        files?: unknown[];
        symbols?: unknown[];
        coChangeEdges?: unknown[];
    };
    l1Notes?: ConsoleStratumNote[];
    l2Ledger?: Array<Record<string, unknown>>;
    rejectedPromotions?: Array<Record<string, unknown>>;
}
export declare function buildConsoleStratumView(stratumData?: ConsoleStratumInput | null): {
    ready: boolean;
    repoKey: string;
    headCommit: string;
    l0FileCount: number;
    l0SymbolCount: number;
    l0CoChangeEdges: number;
    l1FreshNotes: ConsoleStratumNote[];
    l1StaleNotes: ConsoleStratumNote[];
    l1Total: number;
    l2Runs: Array<Record<string, unknown>>;
    rejectedPromotions: Array<Record<string, unknown>>;
};
export declare function computeConsoleActionState({ activeSession, pendingExec, teamPermissions, checkpoints, subagentWorktrees, diffData, }?: {
    activeSession?: ConsoleRawSession | null;
    pendingExec?: ConsolePendingExecInput | null;
    teamPermissions?: ConsoleTeamPermissionInput[];
    checkpoints?: unknown[];
    subagentWorktrees?: unknown[];
    diffData?: ConsoleDiffDataInput | null;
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