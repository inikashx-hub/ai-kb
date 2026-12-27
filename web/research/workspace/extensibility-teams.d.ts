/**
 * Pure runtime-agnostic lifecycle hooks (.hooks.json), SKILL.md / plugin.json
 * discovery & health diagnostics, and provenance-quarantined Agent Teams state helpers.
 */
export declare const VALID_HOOK_EVENTS: Set<string>;
export declare const HOOK_BLOCKING_EXIT_CODE = 2;
export declare const HOOK_EVENT_DESCRIPTIONS: Record<string, string>;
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
export declare function matchHookToolPattern(pattern?: string, toolName?: string): boolean;
export declare function getHooksForEvent(config?: any, event?: string, toolName?: string): any[];
export declare function runBuiltinPreToolHook(builtinId?: string, { toolName, args }?: {
    args?: {} | undefined;
    toolName?: string | undefined;
}): {
    ok: boolean;
    blocked: boolean;
    hookId: string;
    summary: string;
};
export declare function isBlockingHookExitCode(exitCode: unknown): boolean;
export declare function isAutoFormatOrLintHook(hook: any): boolean;
export declare function evaluateHookRunOutcome(event?: string, results?: any[]): {
    ok: boolean;
    event: string;
    blocked: boolean;
    blockingExitCodeCount: number;
    blockingReasons: string[];
    formattedPaths: any[];
    passedCount: number;
    failedCount: number;
    totalCount: number;
    results: any[];
};
export declare function summarizeBlockingHookFeedback(outcome: any): string;
export declare function parseSkillMarkdown(raw?: string, relPath?: string, scope?: string): {
    name: string;
    description: string;
    tags: string[];
    server?: string | undefined;
    headings: string[];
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
    rejected?: undefined;
    hooksPath?: undefined;
    evals?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    path: string;
    name: string;
    version: string;
    description: string;
    skills: string[];
    rejected: {
        path: string;
        reason: string;
    }[];
    hooksPath: any;
    evals: any;
};
export declare function diagnoseSkillsHealth(skills?: any[]): {
    ok: boolean;
    total: number;
    totalCount: number;
    healthyCount: number;
    issueCount: number;
    issues: {
        path: string;
        name: string;
        code: string;
        issue: string;
    }[];
};
export declare function evaluatePluginBundle(plugin: any, skills?: any[], hooksValid?: boolean): {
    ok: boolean;
    score: number;
    passed: number;
    total: number;
    hooksValid: boolean;
    results: never[];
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
export declare function appendProvenanceEdge(record: unknown, parents?: string | string[]): unknown;
export declare function createTeamTaskRecord({ id: explicitId, title, description, priority, blockedBy, provenanceId, tags, createdBy, }?: Record<string, any>): {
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
/**
 * Traverses reverse provenance/dependency edges starting from `originId` and
 * intentionally mutates matching entries in `board.tasks` and `board.messages`
 * **in place** (required by `lib/coding-team-board.mjs`).
 */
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
    affectedTasks: never[];
    affectedMessages: never[];
    quarantinedTaskIds: never[];
    quarantinedMessageIds: never[];
    untouchedTaskIds: never[];
    untouchedMessageIds: never[];
    originId?: undefined;
    flaggedBy?: undefined;
} | {
    ok: boolean;
    originId: string;
    affectedTasks: string[];
    affectedMessages: string[];
    quarantinedTaskIds: string[];
    quarantinedMessageIds: string[];
    untouchedTaskIds: string[];
    untouchedMessageIds: string[];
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
    openTasks: number;
    todoTasks: number;
    inProgressTasks: number;
    blockedTasks: number;
    doneTasks: number;
    quarantinedTasks: number;
    quarantinedMessages: number;
    totalMessages: number;
    unreadMessages: number;
    pendingPermissions: number;
};
export interface ParsedGitPluginSpec {
    ok: true;
    owner: string;
    repo: string;
    ref: string;
    cloneUrl: string;
    pluginDirName: string;
    spec: string;
}
export interface InvalidGitPluginSpec {
    ok: false;
    error: string;
}
/**
 * Strictly validates a GitHub plugin shorthand (`owner/repo` or `owner/repo@ref`).
 * Rejects option flags (`-...`), traversal segments (`..`), shell metacharacters,
 * non-GitHub URLs, and private/loopback hosts.
 */
export declare function parseGitPluginSpec(rawSpec?: string, rawRefOverride?: string): ParsedGitPluginSpec | InvalidGitPluginSpec;
export interface ParsedServerSkillCommand {
    ok: true;
    server: string;
    skillName: string;
    args: string;
    command: string;
}
export interface InvalidServerSkillCommand {
    ok: false;
    error: string;
}
/**
 * Parses a bundled MCP/plugin command in the form `server:skill [args]` or `/server:skill [args]`.
 */
export declare function parseServerSkillCommand(rawCmd?: string): ParsedServerSkillCommand | InvalidServerSkillCommand;
/**
 * Deterministically resolves a parsed `server:skill` command to a discovered SKILL.md
 * belonging to the matching plugin or MCP server namespace.
 */
export declare function resolveServerSkillMatch(parsedCmd: ParsedServerSkillCommand | string, skills?: any[], plugins?: any[], mcpServers?: any[]): {
    ok: boolean;
    status: number;
    error: string;
    server?: undefined;
    skillName?: undefined;
    command?: undefined;
    args?: undefined;
    skill?: undefined;
    plugin?: undefined;
    mcpServer?: undefined;
} | {
    status?: undefined;
    error?: undefined;
    ok: boolean;
    server: string;
    skillName: string;
    command: string;
    args: string;
    skill: any;
    plugin: any;
    mcpServer: any;
};
//# sourceMappingURL=extensibility-teams.d.ts.map