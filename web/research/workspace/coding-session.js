/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
export const CODING_TOOL_NAMES = new Set([
    'code_session_start',
    'code_exec',
    'code_diagnostics',
    'code_diff',
    'code_git_pr',
]);
// Creating & pushing a remote Pull Request requires explicit human HITL confirmation.
export const CODING_WRITE_TOOL_NAMES = new Set([
    'code_git_pr',
]);
export function isCodingTool(name = '') {
    return CODING_TOOL_NAMES.has(String(name || '').trim());
}
export function getCodingToolDeclarations() {
    return [
        {
            name: 'code_session_start',
            description: 'Provision an isolated git worktree coding session on a feature branch before running commands or inspecting diffs.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    title: { type: 'STRING', description: 'Short descriptive task title for the coding worktree.' },
                    branchName: { type: 'STRING', description: 'Optional git branch name (auto-generated if omitted).' },
                    baseRef: { type: 'STRING', description: 'Optional git base ref (defaults to HEAD).' },
                },
                required: [],
            },
        },
        {
            name: 'code_exec',
            description: 'Run an allowlisted command inside an active isolated git worktree coding session (e.g. git status, node, npm test, pytest).',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId returned by code_session_start.' },
                    command: { type: 'STRING', description: 'Command binary to execute (e.g. git, node, npm, pytest).' },
                    args: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Command arguments.' },
                    cwd: { type: 'STRING', description: 'Optional relative subdirectory inside the worktree.' },
                    timeoutMs: { type: 'INTEGER', description: 'Optional timeout in milliseconds.' },
                },
                required: ['sessionId', 'command'],
            },
        },
        {
            name: 'code_diagnostics',
            description: 'Run syntax/lint/type diagnostics inside the coding worktree and return structured errors and warnings.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Optional relative file or directory path to check.' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_diff',
            description: 'Inspect git diff summary and per-file patches inside the coding worktree.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_git_pr',
            description: 'Commit worktree changes, push the feature branch, and open a GitHub Pull Request (requires human confirmation).',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    title: { type: 'STRING', description: 'Pull Request title.' },
                    body: { type: 'STRING', description: 'Pull Request description in Markdown.' },
                    baseBranch: { type: 'STRING', description: 'Target base branch (defaults to main).' },
                },
                required: ['sessionId', 'title'],
            },
        },
    ];
}
//# sourceMappingURL=coding-session.js.map