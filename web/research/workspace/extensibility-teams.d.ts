export declare const HOOK_EVENTS: readonly ['PreToolUse', 'PostToolUse', 'SessionStart', 'Stop', 'PreCompact'];
export declare function normalizeHookEventName(event: string): string;
export declare function parseHooksConfigJson(rawJson: string, sourcePath?: string): {
    ok: boolean;
    sourcePath: string;
    hooks: any[];
    rejected: any[];
};
export declare function getHooksForEvent(cfg: any, event: string, toolName?: string): any;
export declare function runBuiltinPreToolHook(builtinId: string, ctx?: {
    toolName?: string;
    args?: any;
}): {
    ok: boolean;
    blocked: boolean;
    summary: string;
};
export declare function evaluateHookRunOutcome(event: string, results?: any[]): {
    event: string;
    blocked: boolean;
    passedCount: number;
    totalCount: number;
    summary: string;
};
export declare function parseSkillMarkdown(rawMd: string, relPath?: string, scope?: string): {
    name: string;
    description: string;
    path: string;
    scope: string;
    body: string;
    hasFrontmatter: boolean;
};
export declare function parsePluginManifestJson(rawJson: string, relPath?: string): {
    ok: boolean;
    path: string;
    name: string;
    version: string;
    description: string;
    skills: any;
    hooks: any;
    error?: undefined;
} | {
    name?: undefined;
    version?: undefined;
    description?: undefined;
    skills?: undefined;
    hooks?: undefined;
    ok: boolean;
    path: string;
    error: string;
};
export declare function diagnoseSkillsHealth(skills?: any[]): {
    ok: boolean;
    total: number;
    healthyCount: number;
    warnings: string[];
    summary: string;
};
export declare function evaluatePluginBundle(plugin: any, skills?: any[], hooksValid?: boolean): {
    ok: boolean;
    score: number;
    pluginName: any;
    skillCount: number;
    issues: string[];
};
export declare function normalizeProvenanceIds(...sources: Array<string | string[] | undefined | null>): string[];
export declare function appendProvenanceEdge(record: any, parentIds?: string | string[]): string[];
export interface QuarantineSubgraphReport {
    ok: boolean;
    originId: string;
    reason: string;
    flaggedBy: string;
    quarantinedAt: string;
    quarantinedTaskIds: string[];
    quarantinedMessageIds: string[];
    untouchedTaskIds: string[];
    untouchedMessageIds: string[];
}
/**
 * Airlock selective online containment (arXiv:2611.06727):
 * Given a flagged origin ID (task ID, message ID, or external hook artifact ID),
 * traverse append-only downstream provenance edges (provenanceId[], blockedBy[],
 * taskId, replyToId) and quarantine only tainted descendants without aborting
 * clean parallel tasks or messages.
 */
export declare function quarantineProvenanceSubgraph(board?: {
    tasks?: any[];
    messages?: any[];
}, originId?: string, opts?: {
    reason?: string;
    flaggedBy?: string;
    nowIso?: string;
}): QuarantineSubgraphReport;
export declare function createTeamTaskRecord(input: {
    title?: string;
    description?: string;
    priority?: string;
    blockedBy?: string[];
    provenanceId?: string[];
    tags?: string[];
    createdBy?: string;
}): {
    ok: boolean;
    error: string;
    task: {
        id: string;
        title: string;
        description: string;
        priority: string;
        status: string;
        assignee: string;
        blockedBy: string[];
        provenanceId: string[];
        quarantined: boolean;
        taintOriginId: string;
        quarantineReason: string;
        quarantinedBy: string;
        quarantinedAt: string;
        tags: string[];
        createdBy: string;
        createdAt: string;
        updatedAt: string;
    };
};
export declare function canClaimTeamTask(task: any, allTasks?: any[], actor?: string): {
    ok: boolean;
    reason: string;
    quarantined?: undefined;
} | {
    ok: boolean;
    quarantined: boolean;
    reason: string;
};
export declare function createTeamMessageRecord(input: {
    from?: string;
    to?: string;
    body?: string;
    taskId?: string;
    replyToId?: string;
    provenanceId?: string[];
}): {
    ok: boolean;
    error: string;
    message: {
        id: string;
        from: string;
        to: string;
        body: string;
        taskId: string;
        replyToId: string;
        provenanceId: string[];
        quarantined: boolean;
        taintOriginId: string;
        quarantineReason: string;
        quarantinedBy: string;
        quarantinedAt: string;
        readBy: string[];
        createdAt: string;
    };
};
export declare function createTeamPermissionRequest(input: {
    agentName?: string;
    toolName?: string;
    summary?: string;
    risk?: string;
}): {
    ok: boolean;
    error: string;
    request: {
        id: string;
        agentName: string;
        toolName: string;
        summary: string;
        risk: string;
        status: string;
        createdAt: string;
    };
};
export declare function summarizeTeamState(board?: any): {
    viewerName: string;
    totalTasks: any;
    openTasks: any;
    inProgressTasks: any;
    doneTasks: any;
    quarantinedTasks: any;
    messageCount: any;
    quarantinedMessages: any;
    unreadMessages: any;
    pendingPermissions: any;
};
//# sourceMappingURL=extensibility-teams.d.ts.map