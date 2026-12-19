/**
 * Pure runtime-agnostic Extensibility, Lifecycle Hooks (.hooks.json),
 * Modular Skills & Plugins (SKILL.md, plugin.json, /skill-doctor, plugin eval),
 * and Peer-to-Peer Agent Teams (shared task board, direct messaging,
 * background permission forwarding). Zero Node/DOM globals.
 */
export type HookEventName = 'PreToolUse' | 'PostToolUse' | 'WorktreeCreate' | 'Stop';
export declare const HOOK_EVENT_NAMES: HookEventName[];
export declare const BUILTIN_HOOK_IDS: readonly ['block-secrets', 'block-traversal', 'diagnostics', 'security-audit', 'format-check'];
export type BuiltinHookId = (typeof BUILTIN_HOOK_IDS)[number];
export interface LifecycleHookDef {
    id: string;
    event: HookEventName;
    matcher: string;
    type: 'builtin' | 'command';
    builtinId?: BuiltinHookId;
    command?: string;
    args?: string[];
    timeoutMs: number;
    blocking: boolean;
    enabled: boolean;
    description?: string;
}
export interface ParsedHooksConfig {
    ok: boolean;
    sourcePath: string;
    hooks: LifecycleHookDef[];
    rejected: Array<{
        id: string;
        event: string;
        reason: string;
    }>;
    error?: string;
}
export interface HookExecutionResult {
    hookId: string;
    event: HookEventName;
    type: 'builtin' | 'command';
    ok: boolean;
    blocked: boolean;
    exitCode: number;
    durationMs: number;
    summary: string;
    output?: string;
}
export declare function normalizeHookEventName(raw?: string): HookEventName | null;
export declare function parseHooksConfigJson(rawJson?: string, sourcePath?: string): ParsedHooksConfig;
export declare function matchHookToolPattern(matcher?: string, toolName?: string): boolean;
export declare function getHooksForEvent(config: ParsedHooksConfig | null | undefined, event: HookEventName, toolName?: string): LifecycleHookDef[];
export declare function runBuiltinPreToolHook(builtinId: BuiltinHookId, input?: {
    toolName?: string;
    args?: Record<string, any>;
}): {
    ok: boolean;
    blocked: boolean;
    summary: string;
};
export declare function evaluateHookRunOutcome(event: HookEventName, results?: HookExecutionResult[]): {
    blocked: boolean;
    blockerReason: string;
    warnings: string[];
    passedCount: number;
    totalCount: number;
};
export interface ParsedSkillBundle {
    id: string;
    name: string;
    description: string;
    sourcePath: string;
    scope: 'repo' | 'plugin';
    tags: string[];
    headings: string[];
    lineCount: number;
    charCount: number;
    estimatedTokens: number;
    bodyPreview: string;
    hasFrontmatter: boolean;
    warnings: string[];
}
export interface PluginEvalCase {
    id: string;
    query: string;
    expectSkill: string;
    minScore?: number;
}
export interface ParsedPluginManifest {
    ok: boolean;
    sourcePath: string;
    name: string;
    version: string;
    description: string;
    skills: string[];
    hooksPath?: string;
    mcpRefs: string[];
    evals: PluginEvalCase[];
    rejected: string[];
    error?: string;
}
export interface SkillDoctorIssue {
    skillId: string;
    skillName: string;
    severity: 'error' | 'warn';
    code: string;
    message: string;
}
export interface SkillDoctorReport {
    ok: boolean;
    total: number;
    healthyCount: number;
    score: number;
    issues: SkillDoctorIssue[];
    summary: string;
}
export interface PluginEvalResultItem {
    id: string;
    query: string;
    expectSkill: string;
    matchedSkill: string;
    passed: boolean;
    score: number;
    reason: string;
}
export interface PluginEvalReport {
    ok: boolean;
    pluginName: string;
    total: number;
    passed: number;
    score: number;
    results: PluginEvalResultItem[];
    summary: string;
}
export declare function parseSkillMarkdown(rawMd?: string, sourcePath?: string, scope?: 'repo' | 'plugin'): ParsedSkillBundle;
export declare function parsePluginManifestJson(rawJson?: string, sourcePath?: string): ParsedPluginManifest;
export declare function diagnoseSkillsHealth(skills?: ParsedSkillBundle[]): SkillDoctorReport;
export declare function evaluatePluginBundle(plugin: ParsedPluginManifest, availableSkills?: ParsedSkillBundle[], hooksValid?: boolean): PluginEvalReport;
export type TeamTaskStatus = 'todo' | 'claimed' | 'in_progress' | 'blocked' | 'done';
export interface TeamTask {
    id: string;
    title: string;
    description: string;
    status: TeamTaskStatus;
    priority: 'high' | 'normal' | 'low';
    assignee: string;
    blockedBy: string[];
    tags: string[];
    createdBy: string;
    createdAt: string;
    updatedAt: string;
}
export interface TeamMessage {
    id: string;
    from: string;
    to: string;
    body: string;
    taskId?: string;
    replyToId?: string;
    readBy: string[];
    createdAt: string;
}
export interface TeamPermissionRequest {
    id: string;
    agentName: string;
    toolName: string;
    summary: string;
    risk: 'low' | 'medium' | 'high';
    status: 'pending' | 'approved_once' | 'approved_always' | 'denied';
    decidedBy?: string;
    decidedAt?: string;
    createdAt: string;
}
export declare function createTeamTaskRecord(input: {
    id?: string;
    title: string;
    description?: string;
    priority?: string;
    blockedBy?: string[];
    tags?: string[];
    createdBy?: string;
    nowIso?: string;
}): {
    ok: true;
    task: TeamTask;
} | {
    ok: false;
    error: string;
};
export declare function canClaimTeamTask(task: TeamTask, allTasks?: TeamTask[], agentName?: string): {
    ok: boolean;
    reason: string;
};
export declare function createTeamMessageRecord(input: {
    id?: string;
    from: string;
    to?: string;
    body: string;
    taskId?: string;
    replyToId?: string;
    nowIso?: string;
}): {
    ok: true;
    message: TeamMessage;
} | {
    ok: false;
    error: string;
};
export declare function createTeamPermissionRequest(input: {
    id?: string;
    agentName: string;
    toolName: string;
    summary: string;
    risk?: string;
    nowIso?: string;
}): {
    ok: true;
    request: TeamPermissionRequest;
} | {
    ok: false;
    error: string;
};
export declare function summarizeTeamState(input: {
    tasks?: TeamTask[];
    messages?: TeamMessage[];
    permissions?: TeamPermissionRequest[];
    viewerName?: string;
}): {
    totalTasks: number;
    openTasks: number;
    claimedTasks: number;
    doneTasks: number;
    totalMessages: number;
    unreadMessages: number;
    pendingPermissions: number;
};
//# sourceMappingURL=extensibility-teams.d.ts.map