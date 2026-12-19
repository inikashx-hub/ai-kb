export const SANDBOX_DENIED_CREDENTIAL_SUBPATHS = [
    '.ssh',
    '.aws',
    '.gnupg',
    '.config/gcloud',
    '.config/gh',
    '.kube',
    '.netrc',
    '.npmrc',
    '.pypirc',
];
export const DEFAULT_PERMISSION_POLICY = {
    mode: 'ask',
    sandboxEnabled: true,
    networkIsolated: true,
    allowCompoundShellInSandbox: false,
    allowLocalPorts: [],
    allowRules: ['git status', 'git diff', 'git log', 'git rev-parse', 'git branch'],
    denyRules: ['.env', '.env.local', '**/.ssh/**', '**/.aws/**'],
    askRules: ['git push', 'rm -rf', 'sudo'],
};
export function normalizePermissionMode(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean === 'allow' || clean === 'auto' || clean === 'bypass')
        return 'allow';
    if (clean === 'auto_edit' || clean === 'accept_edits' || clean === 'acceptedits')
        return 'auto_edit';
    if (clean === 'plan' || clean === 'readonly')
        return 'plan';
    if (clean === 'deny' || clean === 'block')
        return 'deny';
    return 'ask';
}
export function normalizePermissionPolicy(raw = {}) {
    const base = DEFAULT_PERMISSION_POLICY;
    return {
        mode: normalizePermissionMode(raw?.mode ?? base.mode),
        sandboxEnabled: raw?.sandboxEnabled !== undefined ? Boolean(raw.sandboxEnabled) : base.sandboxEnabled,
        networkIsolated: raw?.networkIsolated !== undefined ? Boolean(raw.networkIsolated) : base.networkIsolated,
        allowCompoundShellInSandbox: Boolean(raw?.allowCompoundShellInSandbox ?? base.allowCompoundShellInSandbox),
        allowLocalPorts: Array.isArray(raw?.allowLocalPorts)
            ? raw.allowLocalPorts.map(Number).filter((p) => Number.isFinite(p) && p > 0 && p < 65536)
            : [...base.allowLocalPorts],
        allowRules: Array.isArray(raw?.allowRules) ? raw.allowRules.map(String).filter(Boolean) : [...base.allowRules],
        denyRules: Array.isArray(raw?.denyRules) ? raw.denyRules.map(String).filter(Boolean) : [...base.denyRules],
        askRules: Array.isArray(raw?.askRules) ? raw.askRules.map(String).filter(Boolean) : [...base.askRules],
    };
}
const HARD_BLOCK_PATTERNS = [
    { pattern: /\brm\s+-[a-z]*r[a-z]*f\s+\/(?:\s|$|\*)/i, reason: 'Destructive root filesystem delete is blocked.' },
    { pattern: /\brm\s+-[a-z]*r[a-z]*f\s+(?:~|\$HOME|\$\{HOME\})(?:\/|\s|$|\*)/i, reason: 'Destructive home directory delete is blocked.' },
    { pattern: /\bchmod\s+(?:-[a-z]+\s+)?777\s+\/(?:\s|$|\*)/i, reason: 'Recursive world-writable root chmod is blocked.' },
    { pattern: /\bsudo\b/i, reason: 'Privilege escalation via sudo is blocked.' },
    { pattern: /\bmkfs(?:\.[a-z0-9]+)?\b/i, reason: 'Filesystem formatting is blocked.' },
    { pattern: /\bdd\s+if=.*of=\/dev\//i, reason: 'Raw block device write is blocked.' },
    { pattern: /:\(\)\s*\{\s*:\|:&\s*\};:/, reason: 'Fork bomb pattern is blocked.' },
    { pattern: /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sh|bash|zsh|dash)\b/i, reason: 'Piping remote scripts directly into a shell is blocked.' },
    { pattern: /\b(?:env|printenv)\b[^|\n]*\|\s*(?:curl|wget|nc|netcat|ncat|socat)\b/i, reason: 'Piping environment variables to a network command is blocked.' },
    { pattern: /\b(?:cat|head|tail|less|more|cp|mv|scp|tar|curl|wget|base64|xxd)\b[^\n]*(?:~\/|\$HOME\/|\$\{HOME\}\/|\/home\/[^/\s]+\/|\/root\/)(?:\.ssh|\.aws|\.gnupg|\.config\/gcloud|\.config\/gh|\.kube|\.netrc|\.npmrc|\.pypirc)\b/i, reason: 'Direct access to user credential paths is blocked.' },
];
export function detectHardBlockedCommand(commandLine) {
    const cmd = String(commandLine || '');
    for (const rule of HARD_BLOCK_PATTERNS) {
        if (rule.pattern.test(cmd)) {
            return { blocked: true, reason: rule.reason };
        }
    }
    return { blocked: false, reason: '' };
}
function matchesPolicyRule(subject, rule) {
    const sub = String(subject || '').toLowerCase();
    const pat = String(rule || '').trim().toLowerCase();
    if (!pat)
        return false;
    if (pat.includes('*')) {
        const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*');
        return new RegExp(escaped).test(sub);
    }
    return sub.includes(pat);
}
export function evaluateExecutionPermission(policyInput, req = {}) {
    const policy = normalizePermissionPolicy(policyInput);
    const subject = String(req.subject || req.commandLine || '');
    const toolName = String(req.toolName || '');
    if (req.commandLine) {
        const hb = detectHardBlockedCommand(req.commandLine);
        if (hb.blocked) {
            return {
                decision: 'deny',
                matchedRule: 'HARD_BLOCK',
                hardBlocked: true,
                mode: policy.mode,
                reason: hb.reason,
            };
        }
    }
    for (const rule of policy.denyRules) {
        if (matchesPolicyRule(subject, rule) || matchesPolicyRule(toolName, rule)) {
            return {
                decision: 'deny',
                matchedRule: rule,
                hardBlocked: false,
                mode: policy.mode,
                reason: `Blocked by deny rule "${rule}".`,
            };
        }
    }
    if (policy.mode === 'deny') {
        return {
            decision: 'deny',
            matchedRule: 'MODE_DENY',
            hardBlocked: false,
            mode: policy.mode,
            reason: 'Execution denied by active workspace policy.',
        };
    }
    if (req.isRead) {
        return {
            decision: 'allow',
            matchedRule: 'READ_ALLOWED',
            hardBlocked: false,
            mode: policy.mode,
            reason: '',
        };
    }
    if (policy.mode === 'plan') {
        return {
            decision: 'deny',
            matchedRule: 'MODE_PLAN',
            hardBlocked: false,
            mode: policy.mode,
            reason: 'Write/exec actions are disabled in Plan mode.',
        };
    }
    for (const rule of policy.askRules) {
        if (matchesPolicyRule(subject, rule)) {
            return {
                decision: 'ask',
                matchedRule: rule,
                hardBlocked: false,
                mode: policy.mode,
                reason: `Requires approval due to rule "${rule}".`,
            };
        }
    }
    if (policy.mode === 'allow' || (policy.mode === 'auto_edit' && toolName !== 'code_exec')) {
        return {
            decision: 'allow',
            matchedRule: `MODE_${policy.mode.toUpperCase()}`,
            hardBlocked: false,
            mode: policy.mode,
            reason: '',
        };
    }
    for (const rule of policy.allowRules) {
        if (matchesPolicyRule(subject, rule) || matchesPolicyRule(toolName, rule)) {
            return {
                decision: 'allow',
                matchedRule: rule,
                hardBlocked: false,
                mode: policy.mode,
                reason: '',
            };
        }
    }
    return {
        decision: 'ask',
        matchedRule: 'DEFAULT_ASK',
        hardBlocked: false,
        mode: policy.mode,
        reason: `Approval required to run ${toolName || 'command'}.`,
    };
}
export function sanitizeSandboxEnv(env = {}) {
    const safeKeys = new Set([
        'PATH', 'HOME', 'USER', 'SHELL', 'TERM', 'LANG', 'LC_ALL', 'TMPDIR', 'TZ',
        'NODE_ENV', 'CI', 'COLOR', 'NO_COLOR',
    ]);
    const out = {};
    for (const [k, v] of Object.entries(env || {})) {
        if (typeof v !== 'string')
            continue;
        if (safeKeys.has(k) || k.startsWith('LC_')) {
            out[k] = v;
        }
    }
    return out;
}
export function buildSandboxedSpawnSpec(input) {
    const args = Array.isArray(input.args) ? input.args.map(String) : [];
    if (input.backend === 'bwrap') {
        const bwrapArgs = [
            '--ro-bind', '/usr', '/usr',
            '--ro-bind', '/bin', '/bin',
            '--ro-bind', '/lib', '/lib',
            '--proc', '/proc',
            '--dev', '/dev',
            '--tmpfs', '/tmp',
            '--bind', input.worktreeDir, input.worktreeDir,
            '--chdir', input.execCwd || input.worktreeDir,
        ];
        if (input.networkIsolated)
            bwrapArgs.push('--unshare-net');
        bwrapArgs.push('--', input.command, ...args);
        return { spawnCommand: 'bwrap', spawnArgs: bwrapArgs, isolated: true };
    }
    return { spawnCommand: input.command, spawnArgs: args, isolated: false };
}
export function normalizePortableSurface(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (['web', 'desktop', 'cli', 'ide', 'mobile', 'sandbox'].includes(clean))
        return clean;
    return 'web';
}
export function buildTeleportSessionBundle(input = {}) {
    return {
        version: 1,
        exportedAt: new Date().toISOString(),
        sourceSurface: normalizePortableSurface(input.sourceSurface),
        sessionId: String(input.sessionId || ''),
        threadId: String(input.threadId || ''),
        branch: String(input.branch || 'main'),
        summary: String(input.summary || ''),
        files: Array.isArray(input.files) ? input.files : [],
        metadata: input.metadata && typeof input.metadata === 'object' ? input.metadata : {},
    };
}
export function validateTeleportSessionBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') {
        return { ok: false, error: 'Bundle must be a JSON object.' };
    }
    if (Number(bundle.version) !== 1) {
        return { ok: false, error: 'Unsupported teleport bundle version.' };
    }
    return { ok: true, bundle, error: '' };
}
export function buildIdeIntegrationConfig(ide, origin = '') {
    const cleanIde = String(ide || 'vscode').trim().toLowerCase();
    const baseUrl = String(origin || '').replace(/\/+$/, '');
    return {
        ide: cleanIde,
        serverUrl: baseUrl,
        mcpEndpoint: baseUrl ? `${baseUrl}/api/mcp` : '/api/mcp',
        configFile: cleanIde === 'cursor' ? '.cursor/mcp.json' : '.vscode/mcp.json',
        snippet: JSON.stringify({
            mcpServers: {
                'ai-kb': {
                    url: baseUrl ? `${baseUrl}/api/mcp` : '/api/mcp',
                },
            },
        }, null, 2),
    };
}
//# sourceMappingURL=execution-security.js.map