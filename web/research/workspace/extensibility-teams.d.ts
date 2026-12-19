/**
 * Pure runtime-agnostic lifecycle hooks (.hooks.json), SKILL.md / plugin.json
 * discovery & health diagnostics, and provenance-quarantined Agent Teams state helpers.
 */
export declare const VALID_HOOK_EVENTS: Set<string>;
export declare function normalizeHookEventName(rawEvent?: string): string;
export declare function parseHooksConfigJson(rawJson?: string, sourcePath?: string): {
    ok: boolean;
    sourcePath: string;
    hooks: any[];
    rejected: {
        id: string;
        event: string;
        reason: string;
    }[];
    error?: undefined;
} | {
    ok: boolean;
    sourcePath: string;
    hooks: any[];
    rejected: {
        id: string;
        event: string;
        reason: string;
    }[];
    error: string;
};
export declare function getHooksForEvent(config?: any, event?: string, toolName?: string): any[];
export declare function runBuiltinPreToolHook(builtinId?: string, { toolName, args }?: {
    args?: {};
    toolName?: string;
}): {
    ok: boolean;
    blocked: boolean;
    hookId: string;
    summary: string;
};
export declare function evaluateHookRunOutcome(event?: string, results?: any[]): {
    ok: boolean;
    event: string;
    blocked: boolean;
    passedCount: number;
    failedCount: number;
    totalCount: number;
    results: any[];
};
export declare function parseSkillMarkdown(raw?: string, relPath?: string, scope?: string): {
    name: string;
    description: string;
    tags: string[];
    path: string;
    scope: string;
    content: string;
    body: string;
    hasFrontmatter: boolean;
    valid: boolean;
};
export declare function parsePluginManifestJson(raw?: string, relPath?: string): {
    ok: boolean;
    path: string;
    name: string;
    error: string;
    version?: undefined;
    description?: undefined;
    skills?: undefined;
    hooksPath?: undefined;
    evals?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    path: string;
    name: string;
    version: string;
    description: string;
    skills: any;
    hooksPath: any;
    evals: any;
};
export declare function diagnoseSkillsHealth(skills?: any[]): {
    ok: boolean;
    totalCount: number;
    healthyCount: number;
    issueCount: number;
    issues: {
        path: string;
        name: string;
        issue: string;
    }[];
};
export declare function evaluatePluginBundle(plugin: any, skills?: any[], hooksValid?: boolean): {
    ok: boolean;
    score: number;
    passed: number;
    total: number;
    hooksValid: boolean;
    results: any[];
    error: any;
    plugin?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    plugin: any;
    hooksValid: boolean;
    passed: number;
    total: any;
    score: number;
    results: any;
};
export declare function normalizeProvenanceIds(...inputs: any[]): string[];
export declare function appendProvenanceEdge(record: any, parents?: string[]): any;
export declare function createTeamTaskRecord({ title, description, priority, blockedBy, provenanceId, tags, createdBy, }?: Record<string, any>): {
    ok: boolean;
    error: string;
    task?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    task: {
        id: string;
        title: string;
        description: string;
        priority: string;
        status: string;
        assignee: string;
        blockedBy: string[];
        provenanceId: string[];
        tags: string[];
        createdBy: string;
        quarantined: boolean;
        createdAt: string;
        updatedAt: string;
    };
};
export declare function canClaimTeamTask(task: any, allTasks?: any[], _actor?: string): {
    ok: boolean;
    reason: string;
    quarantined?: undefined;
} | {
    ok: boolean;
    quarantined: boolean;
    reason: any;
} | {
    quarantined?: undefined;
    reason?: undefined;
    ok: boolean;
};
export declare function createTeamMessageRecord({ from, to, body, taskId, replyToId, provenanceId, }?: Record<string, any>): {
    ok: boolean;
    error: string;
    message?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    message: {
        id: string;
        from: string;
        to: string;
        body: string;
        taskId: string;
        replyToId: string;
        provenanceId: string[];
        readBy: string[];
        quarantined: boolean;
        createdAt: string;
    };
};
export declare function createTeamPermissionRequest({ agentName, toolName, summary, risk, }?: Record<string, any>): {
    ok: boolean;
    error: string;
    request?: undefined;
} | {
    error?: undefined;
    ok: boolean;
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
export declare function quarantineProvenanceSubgraph(board: {
    tasks?: any[];
    messages?: any[];
}, originId?: string, { reason, flaggedBy, nowIso }?: {
    reason?: string;
    flaggedBy?: string;
    nowIso?: string;
}): {
    ok: boolean;
    reason: string;
    affectedTasks: any[];
    affectedMessages: any[];
    originId?: undefined;
    flaggedBy?: undefined;
} | {
    ok: boolean;
    originId: string;
    affectedTasks: string[];
    affectedMessages: string[];
    reason: string;
    flaggedBy: string;
};
export declare function summarizeTeamState({ tasks, messages, permissions, viewerName, }?: {
    tasks?: any[];
    messages?: any[];
    permissions?: any[];
    viewerName?: string;
}): {
    totalTasks: number;
    todoTasks: number;
    inProgressTasks: number;
    blockedTasks: number;
    doneTasks: number;
    quarantinedTasks: number;
    totalMessages: number;
    unreadMessages: number;
    pendingPermissions: number;
};
//# sourceMappingURL=extensibility-teams.d.ts.map