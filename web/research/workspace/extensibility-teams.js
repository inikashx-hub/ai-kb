/**
 * Pure runtime-agnostic lifecycle hooks (.hooks.json), SKILL.md / plugin.json
 * discovery & health diagnostics, and provenance-quarantined Agent Teams state helpers.
 */
import { detectHardBlockedCommand } from './execution-security.js';
const HOOK_CREDENTIAL_FILE_RE = /(?:^|[\\/])(?:\.env(?:\.(?!example$|sample$|template$|dist$)[a-z0-9._-]+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_rsa|id_ed25519|credentials\.json|service-account[^/]*\.json|[^/]*\.(?:pem|p12|pfx|key))$/i;
const HOOK_CREDENTIAL_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.kube|\.config[\\/](?:gcloud|gh))(?:[\\/]|$)/i;
export const VALID_HOOK_EVENTS = new Set([
    'SessionStart',
    'PreToolUse',
    'PostToolUse',
    'PreCompact',
    'SubagentStart',
    'SubagentStop',
    'Stop',
    'TaskCompleted',
]);
export const HOOK_BLOCKING_EXIT_CODE = 2;
export const HOOK_EVENT_DESCRIPTIONS = {
    SessionStart: 'Runs when a coding session starts or resumes.',
    PreToolUse: 'Runs before mutating or guarded tool calls (exit 2 blocks execution).',
    PostToolUse: 'Runs after mutating tool calls for auto-format, lint, or diagnostics (exit 2 reports blocking feedback).',
    PreCompact: 'Runs before context compaction (exit 2 skips compaction to preserve full working state).',
    SubagentStart: 'Runs before spawning an isolated subagent (exit 2 blocks launch).',
    SubagentStop: 'Runs when a subagent completes (exit 2 flags verification rejection).',
    Stop: 'Runs when the autonomous turn is finishing (exit 2 reports blocking feedback before stopping).',
    TaskCompleted: 'Runs when a team task transitions to done (exit 2 records blocking quality feedback).',
};
const SAFE_HOOK_COMMANDS = new Set([
    'node',
    'npm',
    'npx',
    'tsx',
    'tsc',
    'eslint',
    'prettier',
    'biome',
    'gofmt',
    'rustfmt',
    'black',
    'shfmt',
    'vitest',
    'jest',
    'pytest',
    'python',
    'python3',
    'ruff',
    'git',
    'cargo',
    'go',
    'echo',
]);
const AUTO_FORMAT_OR_LINT_COMMANDS = new Set([
    'prettier',
    'biome',
    'eslint',
    'gofmt',
    'rustfmt',
    'black',
    'shfmt',
    'ruff',
    'tsc',
]);
const SECRET_PATTERNS = [
    /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{18,}\b/,
    /\bAIza[0-9A-Za-z_-]{30,}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];
export function normalizeHookEventName(rawEvent = '') {
    const s = String(rawEvent || '').trim();
    if (VALID_HOOK_EVENTS.has(s))
        return s;
    const low = s.toLowerCase();
    for (const ev of VALID_HOOK_EVENTS) {
        if (ev.toLowerCase() === low)
            return ev;
    }
    return s || 'PreToolUse';
}
export function parseHooksConfigJson(rawJson = '', sourcePath = '.hooks.json') {
    const hooks = [];
    const rejected = [];
    const text = String(rawJson || '').trim();
    if (!text) {
        return { ok: true, sourcePath, hooks, rejected };
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch (err) {
        return { ok: false, sourcePath, hooks, rejected, error: String(err?.message || 'Invalid hooks JSON') };
    }
    const root = parsed?.hooks && typeof parsed.hooks === 'object' ? parsed.hooks : parsed;
    if (!root || typeof root !== 'object') {
        return { ok: false, sourcePath, hooks, rejected, error: `${sourcePath} must be an object or contain a hooks array.` };
    }
    const UNSAFE_HOOK_ARG_RE = /[;&|`$<>]|\$\(/;
    const pushHookEntry = (ev, item) => {
        if (!item || typeof item !== 'object')
            return;
        const id = String(item.id || `${ev}-hook`).trim();
        const cmd = String(item.command || '').trim();
        const builtinId = String(item.builtinId || item.builtin || '').trim();
        if (builtinId) {
            hooks.push({
                id,
                event: ev,
                matcher: String(item.matcher || '*'),
                type: 'builtin',
                builtinId,
                blocking: item.blocking !== false,
                enabled: item.enabled !== false,
                timeoutMs: Math.max(500, Math.min(30_000, Math.trunc(Number.isFinite(Number(item.timeoutMs)) && Number(item.timeoutMs) > 0 ? Number(item.timeoutMs) : 1000))),
            });
            return;
        }
        if (!cmd || /[\\/]/.test(cmd) || !SAFE_HOOK_COMMANDS.has(cmd)) {
            rejected.push({ id, event: ev, reason: `Hook command "${cmd}" is not permitted (not in the allowlisted safe binaries).` });
            return;
        }
        const baseCmd = cmd;
        const args = Array.isArray(item.args) ? item.args.map(String) : [];
        const joined = [cmd, ...args].join(' ');
        const hardBlock = detectHardBlockedCommand(joined);
        if (hardBlock.blocked) {
            rejected.push({ id, event: ev, reason: `Hard-blocked command pattern in hook "${id}": ${hardBlock.reason}` });
            return;
        }
        if (args.some((a) => UNSAFE_HOOK_ARG_RE.test(a))) {
            rejected.push({ id, event: ev, reason: `Hook "${id}" contains disallowed shell metacharacters in args.` });
            return;
        }
        const rawCategory = String(item.category || '').trim().toLowerCase();
        const autoFormat = Boolean(item.autoFormat ||
            rawCategory === 'format' ||
            rawCategory === 'auto-format' ||
            AUTO_FORMAT_OR_LINT_COMMANDS.has(baseCmd));
        hooks.push({
            id,
            event: ev,
            matcher: String(item.matcher || '*'),
            type: 'command',
            command: cmd,
            args,
            blocking: Boolean(item.blocking),
            autoFormat,
            category: rawCategory || (autoFormat ? 'format' : 'lifecycle'),
            enabled: item.enabled !== false,
            timeoutMs: Math.max(500, Math.min(30_000, Math.trunc(Number.isFinite(Number(item.timeoutMs)) && Number(item.timeoutMs) > 0 ? Number(item.timeoutMs) : 10_000))),
            ...(item.description ? { description: String(item.description).slice(0, 240) } : {}),
        });
    };
    if (Array.isArray(root)) {
        for (const item of root) {
            if (!item || typeof item !== 'object')
                continue;
            const ev = normalizeHookEventName(item.event || 'PreToolUse');
            if (!VALID_HOOK_EVENTS.has(ev)) {
                rejected.push({
                    id: String(item.id || `${ev}-event`),
                    event: String(item.event || ev),
                    reason: `Unknown hook event "${String(item.event || ev)}".`,
                });
                continue;
            }
            pushHookEntry(ev, item);
        }
    }
    else {
        for (const [rawEvent, list] of Object.entries(root)) {
            const ev = normalizeHookEventName(rawEvent);
            if (!VALID_HOOK_EVENTS.has(ev)) {
                rejected.push({ id: `${rawEvent}-event`, event: String(rawEvent), reason: `Unknown hook event "${rawEvent}".` });
                continue;
            }
            if (!Array.isArray(list))
                continue;
            for (const item of list)
                pushHookEntry(ev, item);
        }
    }
    return { ok: true, sourcePath, hooks, rejected };
}
function matchGlobSegment(target, pat) {
    let ti = 0;
    let pi = 0;
    let starIdx = -1;
    let matchIdx = 0;
    while (ti < target.length) {
        if (pi < pat.length && (pat[pi] === '?' || pat[pi] === target[ti])) {
            ti += 1;
            pi += 1;
        }
        else if (pi < pat.length && pat[pi] === '*') {
            starIdx = pi;
            matchIdx = ti;
            pi += 1;
        }
        else if (starIdx !== -1) {
            pi = starIdx + 1;
            matchIdx += 1;
            ti = matchIdx;
        }
        else {
            return false;
        }
    }
    while (pi < pat.length && pat[pi] === '*')
        pi += 1;
    return pi === pat.length;
}
function matchSimpleGlob(value = '', pattern = '*') {
    const pat = String(pattern || '*').trim().toLowerCase();
    if (!pat || pat === '*')
        return true;
    const target = String(value || '').toLowerCase();
    const parts = pat.split('|');
    for (const rawPart of parts) {
        const part = rawPart.trim().replace(/\*+/g, '*');
        if (!part)
            continue;
        if (part === '*' || matchGlobSegment(target, part))
            return true;
    }
    return false;
}
export function matchHookToolPattern(pattern = '*', toolName = '') {
    return matchSimpleGlob(toolName, pattern);
}
export function getHooksForEvent(config = {}, event = 'PreToolUse', toolName = '') {
    const ev = normalizeHookEventName(event);
    let list = [];
    if (Array.isArray(config?.hooks)) {
        list = config.hooks.filter((h) => h && h.enabled !== false && normalizeHookEventName(h.event) === ev);
    }
    else if (Array.isArray(config?.hooks?.[ev])) {
        list = config.hooks[ev].filter((h) => h && h.enabled !== false);
    }
    return list.filter((h) => matchSimpleGlob(toolName, h?.matcher || '*'));
}
export function runBuiltinPreToolHook(builtinId = 'block-secrets', { toolName = '', args = {} } = {}) {
    if (builtinId === 'block-traversal') {
        const argObj = (args && typeof args === 'object' ? args : {});
        const pathKeys = [
            'path', 'paths', 'file', 'files', 'cwd', 'filePath', 'targetPath', 'target',
            'dirPath', 'source', 'dest', 'destination', 'outputPath', 'oldPath', 'newPath',
            'from', 'to',
        ];
        const isUnsafeCandidate = (rawVal) => {
            const candidate = rawVal.trim();
            return (Boolean(candidate) &&
                (candidate.includes('\0') ||
                    candidate.startsWith('/') ||
                    candidate.startsWith('\\') ||
                    /^~(?:[\\/]|$)/.test(candidate) ||
                    /^[A-Za-z]:/.test(candidate) ||
                    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(candidate) ||
                    HOOK_CREDENTIAL_DIR_RE.test(candidate) ||
                    HOOK_CREDENTIAL_FILE_RE.test(candidate)));
        };
        for (const key of pathKeys) {
            const rawVal = argObj[key];
            const candidates = typeof rawVal === 'string'
                ? [rawVal]
                : Array.isArray(rawVal)
                    ? rawVal.filter((v) => typeof v === 'string')
                    : [];
            for (const item of candidates) {
                if (isUnsafeCandidate(item)) {
                    return {
                        ok: false,
                        blocked: true,
                        hookId: 'builtin:block-traversal',
                        summary: `Blocked disallowed path traversal or credential argument "${item.trim().replace(/\0/g, '\\0')}" (${key}) in ${toolName || 'tool'}.`,
                    };
                }
            }
        }
        return {
            ok: true,
            blocked: false,
            hookId: 'builtin:block-traversal',
            summary: 'Path confinement check passed.',
        };
    }
    if (builtinId === 'block-secrets' || !builtinId) {
        let serialized = '';
        try {
            serialized = JSON.stringify(args || {});
        }
        catch {
            serialized = String(args || '');
        }
        for (const pat of SECRET_PATTERNS) {
            if (pat.test(serialized)) {
                return {
                    ok: false,
                    blocked: true,
                    hookId: 'builtin:block-secrets',
                    summary: `Blocked potential secret material in ${toolName || 'tool'} arguments.`,
                };
            }
        }
        return {
            ok: true,
            blocked: false,
            hookId: 'builtin:block-secrets',
            summary: 'No secrets detected.',
        };
    }
    return { ok: true, blocked: false, hookId: `builtin:${builtinId}`, summary: 'No-op builtin hook.' };
}
export function isBlockingHookExitCode(exitCode) {
    return Number(exitCode) === HOOK_BLOCKING_EXIT_CODE;
}
export function isAutoFormatOrLintHook(hook) {
    if (!hook || typeof hook !== 'object')
        return false;
    if (hook.autoFormat === true)
        return true;
    const cat = String(hook.category || '').trim().toLowerCase();
    if (cat === 'format' || cat === 'auto-format' || cat === 'lint')
        return true;
    const cmd = String(hook.command || '').trim();
    const baseCmd = cmd.split(/[\\/]/).pop() || cmd;
    if (AUTO_FORMAT_OR_LINT_COMMANDS.has(baseCmd))
        return true;
    const idLow = String(hook.id || '').toLowerCase();
    return /\b(format|prettier|biome|eslint|lint|gofmt|rustfmt)\b/.test(idLow);
}
export function evaluateHookRunOutcome(event = 'PreToolUse', results = []) {
    const list = Array.isArray(results) ? results : [];
    const blockingResults = list.filter(r => Boolean(r?.blocked || isBlockingHookExitCode(r?.exitCode) || (r?.blocking && r?.ok === false)));
    const blocked = blockingResults.length > 0;
    const blockingExitCodeCount = list.filter(r => isBlockingHookExitCode(r?.exitCode)).length;
    const blockingReasons = blockingResults
        .map(r => {
        const tag = isBlockingHookExitCode(r?.exitCode) ? `${r?.hookId || 'hook'} (exit 2)` : String(r?.hookId || 'hook');
        const detail = String(r?.output || r?.summary || 'Blocked by lifecycle hook').replace(/\s+/g, ' ').trim().slice(0, 220);
        return `${tag}: ${detail}`;
    })
        .filter(Boolean);
    const formattedPaths = Array.from(new Set(list.flatMap(r => (Array.isArray(r?.formattedPaths) ? r.formattedPaths.map(String).filter(Boolean) : []))));
    const failedCount = list.filter(r => r?.ok === false).length;
    const passedCount = list.filter(r => r?.ok !== false).length;
    return {
        ok: true,
        event: normalizeHookEventName(event),
        blocked,
        blockingExitCodeCount,
        blockingReasons,
        formattedPaths,
        passedCount,
        failedCount,
        totalCount: list.length,
        results: list,
    };
}
export function summarizeBlockingHookFeedback(outcome) {
    if (!outcome?.blocked)
        return '';
    const reasons = Array.isArray(outcome.blockingReasons) ? outcome.blockingReasons.filter(Boolean) : [];
    if (reasons.length)
        return reasons.join('; ').slice(0, 480);
    const ev = normalizeHookEventName(outcome.event || 'PreToolUse');
    return `Blocked by ${ev} lifecycle hook.`;
}
export function parseSkillMarkdown(raw = '', relPath = 'SKILL.md', scope = 'repo') {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    let name = String(relPath || 'SKILL.md').replace(/\\/g, '/').split('/').slice(-2, -1)[0] || 'skill';
    let description = '';
    let tags = [];
    let server = '';
    let body = text;
    const fm = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (fm) {
        const front = fm[1];
        body = fm[2] || '';
        for (const line of front.split('\n')) {
            const m = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
            if (!m)
                continue;
            const k = m[1].toLowerCase();
            const v = m[2].trim();
            if (k === 'name' && v)
                name = v;
            if (k === 'description' && v)
                description = v;
            if ((k === 'server' || k === 'namespace') && v)
                server = v;
            if (k === 'tags' && v)
                tags = v.split(/[,\s]+/).map(t => t.trim().toLowerCase()).filter(Boolean);
        }
    }
    const headings = body
        .split('\n')
        .map(line => line.match(/^#{1,6}\s+(.+)$/)?.[1]?.trim() || '')
        .filter(Boolean);
    return {
        name,
        description,
        tags,
        ...(server ? { server } : {}),
        headings,
        path: relPath,
        scope,
        content: text,
        body: body.trim(),
        hasFrontmatter: Boolean(fm),
        valid: Boolean(name && description),
    };
}
export function parsePluginManifestJson(raw = '', relPath = 'plugin.json') {
    let parsed = null;
    try {
        parsed = JSON.parse(String(raw || ''));
    }
    catch (err) {
        return { ok: false, path: relPath, name: relPath, error: String(err?.message || 'Invalid plugin.json') };
    }
    const skills = [];
    const rejected = [];
    for (const rawSkill of Array.isArray(parsed?.skills) ? parsed.skills.map(String) : []) {
        const clean = rawSkill.trim().replace(/\\/g, '/');
        if (!clean ||
            clean.includes('\0') ||
            clean.startsWith('/') ||
            /^[A-Za-z]:\//.test(clean) ||
            clean.split('/').includes('..')) {
            rejected.push({ path: clean, reason: 'Skill path escapes plugin directory.' });
        }
        else {
            skills.push(clean);
        }
    }
    return {
        ok: true,
        path: relPath,
        name: String(parsed?.name || 'plugin').trim(),
        version: String(parsed?.version || '0.0.0').trim(),
        description: String(parsed?.description || '').trim(),
        skills,
        rejected,
        hooksPath: typeof parsed?.hooks === 'string' ? parsed.hooks : '',
        evals: Array.isArray(parsed?.evals) ? parsed.evals : [],
    };
}
export function diagnoseSkillsHealth(skills = []) {
    const list = Array.isArray(skills) ? skills : [];
    const issues = [];
    let healthyCount = 0;
    for (const s of list) {
        const skIssues = [];
        if (!s?.name) {
            skIssues.push({ path: s?.path || '', name: '(unnamed)', code: 'missing-name', issue: 'Missing skill name.' });
        }
        if (s?.hasFrontmatter === false) {
            skIssues.push({ path: s?.path || '', name: s?.name || '(unnamed)', code: 'missing-frontmatter', issue: 'Missing YAML frontmatter block.' });
        }
        const desc = String(s?.description || '').trim();
        if (!desc || desc.length < 15) {
            skIssues.push({ path: s?.path || '', name: s?.name || '(unnamed)', code: 'weak-description', issue: 'Missing or overly short skill description.' });
        }
        if (skIssues.length > 0) {
            issues.push(...skIssues);
        }
        else {
            healthyCount += 1;
        }
    }
    return {
        ok: true,
        total: list.length,
        totalCount: list.length,
        healthyCount,
        issueCount: issues.length,
        issues,
    };
}
export function evaluatePluginBundle(plugin, skills = [], hooksValid = true) {
    const evals = Array.isArray(plugin?.evals) ? plugin.evals : [];
    const skillList = Array.isArray(skills) ? skills : [];
    if (!plugin || plugin.ok === false) {
        return { ok: false, score: 0, passed: 0, total: 0, hooksValid, results: [], error: plugin?.error || 'Invalid plugin manifest.' };
    }
    const indexedSkills = skillList.map(sk => ({
        sk,
        hay: `${sk.name || ''} ${sk.description || ''} ${(sk.tags || []).join(' ')}`.toLowerCase(),
    }));
    let passed = 0;
    const results = evals.map((ev) => {
        const query = String(ev?.query || '').toLowerCase();
        const qTokens = query.split(/\W+/).filter(t => t.length >= 2);
        const expectSkill = String(ev?.expectSkill || '').trim().toLowerCase();
        let best = null;
        let bestScore = -1;
        for (const { sk, hay } of indexedSkills) {
            let sc = 0;
            for (const t of qTokens) {
                if (hay.includes(t))
                    sc += 1;
            }
            if (sc > bestScore) {
                bestScore = sc;
                best = sk;
            }
        }
        const matched = Boolean(best && bestScore > 0 && (!expectSkill || String(best.name || '').toLowerCase() === expectSkill));
        if (matched)
            passed += 1;
        return { id: ev?.id || query, query, expected: expectSkill, got: best?.name || '', matched };
    });
    const total = evals.length;
    const baseScore = total === 0 ? (hooksValid ? 100 : 50) : Math.round((passed / total) * 100);
    return {
        ok: true,
        plugin: plugin.name,
        hooksValid,
        passed,
        total,
        score: hooksValid ? baseScore : Math.min(baseScore, 50),
        results,
    };
}
export function normalizeProvenanceIds(...inputs) {
    const out = new Set();
    for (const inp of inputs) {
        if (!inp)
            continue;
        if (Array.isArray(inp)) {
            for (const item of inp) {
                const clean = String(item || '').trim();
                if (clean)
                    out.add(clean);
            }
        }
        else if (typeof inp === 'string') {
            const clean = inp.trim();
            if (clean)
                out.add(clean);
        }
    }
    return Array.from(out).slice(0, 64);
}
export function appendProvenanceEdge(record, parents = []) {
    const parentArr = Array.isArray(parents) ? parents : (parents ? [parents] : []);
    if (Array.isArray(record)) {
        return normalizeProvenanceIds(record, parentArr);
    }
    if (!record || typeof record !== 'object')
        return record;
    const rec = record;
    rec.provenanceId = normalizeProvenanceIds(rec.provenanceId || [], parentArr);
    return rec;
}
export function createTeamTaskRecord({ id: explicitId = '', title = '', description = '', priority = 'normal', blockedBy = [], provenanceId = [], tags = [], createdBy = 'coordinator', } = {}) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
        return { ok: false, error: 'Task title is required.' };
    }
    const blockers = normalizeProvenanceIds(blockedBy);
    const nowIso = new Date().toISOString();
    const safeExplicitId = String(explicitId || '').trim().slice(0, 80);
    const id = safeExplicitId || `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    return {
        ok: true,
        task: {
            id,
            title: cleanTitle.slice(0, 140),
            description: String(description || '').trim().slice(0, 2000),
            priority: ['low', 'normal', 'high', 'critical'].includes(String(priority).toLowerCase())
                ? String(priority).toLowerCase()
                : 'normal',
            status: blockers.length > 0 ? 'blocked' : 'todo',
            assignee: '',
            blockedBy: blockers,
            provenanceId: normalizeProvenanceIds(provenanceId, blockers),
            tags: normalizeProvenanceIds(tags),
            createdBy: String(createdBy || 'coordinator').slice(0, 64),
            quarantined: false,
            createdAt: nowIso,
            updatedAt: nowIso,
        },
    };
}
export function canClaimTeamTask(task, allTasks = [], _actor = '') {
    if (!task)
        return { ok: false, reason: 'Task not found.' };
    if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, quarantined: true, reason: task.quarantineReason || 'Task is quarantined by airlock.' };
    }
    const blockers = Array.isArray(task.blockedBy) ? task.blockedBy : [];
    const taskById = new Map();
    if (blockers.length > 0 && Array.isArray(allTasks)) {
        for (const t of allTasks) {
            if (t && t.id)
                taskById.set(String(t.id), t);
        }
    }
    const unresolved = blockers.filter((id) => {
        const parent = taskById.get(String(id));
        return parent && parent.status !== 'done';
    });
    if (unresolved.length > 0) {
        return { ok: false, reason: `Task is blocked by unfinished dependency: ${unresolved.join(', ')}` };
    }
    return { ok: true };
}
export function createTeamMessageRecord({ from = 'coordinator', to = 'broadcast', body = '', taskId = '', replyToId = '', provenanceId = [], } = {}) {
    const cleanBody = String(body || '').trim();
    if (!cleanBody) {
        return { ok: false, error: 'Message body is required.' };
    }
    return {
        ok: true,
        message: {
            id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            from: String(from || 'coordinator').slice(0, 64),
            to: String(to || 'broadcast').slice(0, 64),
            body: cleanBody.slice(0, 4000),
            taskId: String(taskId || '').trim(),
            replyToId: String(replyToId || '').trim(),
            provenanceId: normalizeProvenanceIds(provenanceId),
            readBy: [String(from || 'coordinator').slice(0, 64)],
            quarantined: false,
            createdAt: new Date().toISOString(),
        },
    };
}
export function createTeamPermissionRequest({ agentName = 'worker-1', toolName = '', summary = '', risk = 'medium', } = {}) {
    const cleanTool = String(toolName || '').trim();
    if (!cleanTool) {
        return { ok: false, error: 'toolName is required for permission request.' };
    }
    return {
        ok: true,
        request: {
            id: `perm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            agentName: String(agentName || 'worker-1').slice(0, 64),
            toolName: cleanTool.slice(0, 80),
            summary: String(summary || cleanTool).slice(0, 400),
            risk: ['low', 'medium', 'high', 'critical'].includes(String(risk).toLowerCase()) ? String(risk).toLowerCase() : 'medium',
            status: 'pending',
            createdAt: new Date().toISOString(),
        },
    };
}
/**
 * Traverses reverse provenance/dependency edges starting from `originId` and
 * intentionally mutates matching entries in `board.tasks` and `board.messages`
 * **in place** (required by `lib/coding-team-board.mjs`).
 */
export function quarantineProvenanceSubgraph(board, originId = '', { reason = 'Flagged output', flaggedBy = 'airlock', nowIso = '' } = {}) {
    const rootId = String(originId || '').trim();
    if (!rootId) {
        return {
            ok: false,
            reason: 'originId is required.',
            affectedTasks: [],
            affectedMessages: [],
            quarantinedTaskIds: [],
            quarantinedMessageIds: [],
            untouchedTaskIds: [],
            untouchedMessageIds: [],
        };
    }
    const stamp = nowIso || new Date().toISOString();
    const tasks = Array.isArray(board?.tasks) ? board.tasks : [];
    const messages = Array.isArray(board?.messages) ? board.messages : [];
    const reverseAdj = new Map();
    const addReverseEdge = (parentId, childId) => {
        if (!parentId || !childId)
            return;
        let list = reverseAdj.get(parentId);
        if (!list) {
            list = [];
            reverseAdj.set(parentId, list);
        }
        list.push(childId);
    };
    for (const t of tasks) {
        if (!t?.id)
            continue;
        for (const ref of t.provenanceId || [])
            addReverseEdge(String(ref), t.id);
        for (const ref of t.blockedBy || [])
            addReverseEdge(String(ref), t.id);
    }
    for (const m of messages) {
        if (!m?.id)
            continue;
        for (const ref of m.provenanceId || [])
            addReverseEdge(String(ref), m.id);
        if (m.taskId)
            addReverseEdge(String(m.taskId), m.id);
        if (m.replyToId)
            addReverseEdge(String(m.replyToId), m.id);
    }
    const tainted = new Set([rootId]);
    const queue = [rootId];
    let qHead = 0;
    while (qHead < queue.length) {
        const cur = queue[qHead++];
        const dependents = reverseAdj.get(cur);
        if (!dependents)
            continue;
        for (const nextId of dependents) {
            if (!tainted.has(nextId)) {
                tainted.add(nextId);
                queue.push(nextId);
            }
        }
    }
    const affectedTasks = [];
    const affectedMessages = [];
    const untouchedTaskIds = [];
    const untouchedMessageIds = [];
    for (const t of tasks) {
        if (!t?.id)
            continue;
        if (tainted.has(t.id)) {
            if (!t.quarantined)
                t.previousStatus = t.status;
            t.quarantined = true;
            t.status = 'quarantined';
            t.taintOriginId = rootId;
            t.quarantineReason = reason;
            t.quarantinedBy = flaggedBy;
            t.quarantinedAt = stamp;
            affectedTasks.push(t.id);
        }
        else {
            untouchedTaskIds.push(t.id);
        }
    }
    for (const m of messages) {
        if (!m?.id)
            continue;
        if (tainted.has(m.id)) {
            m.quarantined = true;
            m.taintOriginId = rootId;
            m.quarantineReason = reason;
            m.quarantinedBy = flaggedBy;
            m.quarantinedAt = stamp;
            affectedMessages.push(m.id);
        }
        else {
            untouchedMessageIds.push(m.id);
        }
    }
    return {
        ok: true,
        originId: rootId,
        affectedTasks,
        affectedMessages,
        quarantinedTaskIds: affectedTasks,
        quarantinedMessageIds: affectedMessages,
        untouchedTaskIds,
        untouchedMessageIds,
        reason,
        flaggedBy,
    };
}
export function summarizeTeamState({ tasks = [], messages = [], permissions = [], viewerName = 'coordinator', } = {}) {
    const viewer = String(viewerName || 'coordinator').trim();
    const taskList = Array.isArray(tasks) ? tasks : [];
    const msgList = Array.isArray(messages) ? messages : [];
    const permList = Array.isArray(permissions) ? permissions : [];
    const quarantinedMessages = msgList.filter(m => Boolean(m?.quarantined)).length;
    const unreadMessages = msgList.filter(m => !m?.quarantined && (m.to === viewer || m.to === 'broadcast') && !(Array.isArray(m.readBy) && m.readBy.includes(viewer))).length;
    const doneTasks = taskList.filter(t => t.status === 'done').length;
    const quarantinedTasks = taskList.filter(t => t.quarantined || t.status === 'quarantined').length;
    return {
        totalTasks: taskList.length,
        openTasks: taskList.filter(t => t.status !== 'done' && !t.quarantined && t.status !== 'quarantined').length,
        todoTasks: taskList.filter(t => t.status === 'todo').length,
        inProgressTasks: taskList.filter(t => t.status === 'in_progress' || t.status === 'claimed').length,
        blockedTasks: taskList.filter(t => t.status === 'blocked').length,
        doneTasks,
        quarantinedTasks,
        quarantinedMessages,
        totalMessages: msgList.length,
        unreadMessages,
        pendingPermissions: permList.filter(p => p.status === 'pending').length,
    };
}
// ============================================================================
// Direct Git Plugin Install (`owner/repo[@ref]`) & `server:skill` Routing
// ============================================================================
const GIT_OWNER_REPO_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const SERVER_SKILL_ID_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
/**
 * Strictly validates a GitHub plugin shorthand (`owner/repo` or `owner/repo@ref`).
 * Rejects option flags (`-...`), traversal segments (`..`), shell metacharacters,
 * non-GitHub URLs, and private/loopback hosts.
 */
export function parseGitPluginSpec(rawSpec = '', rawRefOverride = '') {
    const trimmed = String(rawSpec || '').trim();
    if (!trimmed) {
        return { ok: false, error: 'Plugin spec is required (expected owner/repo or owner/repo@ref).' };
    }
    if (trimmed.startsWith('-')) {
        return { ok: false, error: 'Plugin spec must not start with a flag prefix.' };
    }
    if (/[\s\x00-\x1f;&|`$<>\\]/.test(trimmed)) {
        return { ok: false, error: 'Plugin spec contains disallowed characters.' };
    }
    if (/^(?:[a-z]+:\/\/|git@)/i.test(trimmed)) {
        return { ok: false, error: 'Only direct GitHub owner/repo[@ref] specs are allowed (no arbitrary URLs).' };
    }
    let repoPart = trimmed;
    let ref = String(rawRefOverride || '').trim();
    const atIdx = trimmed.indexOf('@');
    if (atIdx !== -1) {
        if (trimmed.indexOf('@', atIdx + 1) !== -1) {
            return { ok: false, error: 'Plugin spec may contain at most one @ref suffix.' };
        }
        repoPart = trimmed.slice(0, atIdx).trim();
        const inlineRef = trimmed.slice(atIdx + 1).trim();
        if (!inlineRef) {
            return { ok: false, error: 'Missing git ref after @ in plugin spec.' };
        }
        ref = inlineRef;
    }
    const slashParts = repoPart.split('/');
    if (slashParts.length !== 2) {
        return { ok: false, error: 'Plugin spec must be in owner/repo or owner/repo@ref format.' };
    }
    const owner = slashParts[0].trim();
    const repo = slashParts[1].trim().replace(/\.git$/i, '');
    if (!owner || !repo || owner.includes('..') || repo.includes('..')) {
        return { ok: false, error: 'Invalid owner or repository name in plugin spec.' };
    }
    if (!GIT_OWNER_REPO_SEGMENT_RE.test(owner) || !GIT_OWNER_REPO_SEGMENT_RE.test(repo)) {
        return { ok: false, error: 'Owner and repo names may only contain letters, numbers, dots, underscores, and hyphens.' };
    }
    if (ref) {
        if (ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/') || ref.includes('..') || ref.includes('//') || /[\s\x00-\x1f;&|`$<>\\]/.test(ref) || !GIT_REF_RE.test(ref)) {
            return { ok: false, error: 'Invalid git ref in plugin spec.' };
        }
    }
    const cloneUrl = `https://github.com/${owner}/${repo}.git`;
    const pluginDirName = `${owner}__${repo}`.toLowerCase();
    const spec = ref ? `${owner}/${repo}@${ref}` : `${owner}/${repo}`;
    return { ok: true, owner, repo, ref, cloneUrl, pluginDirName, spec };
}
/**
 * Parses a bundled MCP/plugin command in the form `server:skill [args]` or `/server:skill [args]`.
 */
export function parseServerSkillCommand(rawCmd = '') {
    let trimmed = String(rawCmd || '').trim();
    if (!trimmed) {
        return { ok: false, error: 'Command is required (expected server:skill [args]).' };
    }
    if (trimmed.startsWith('/'))
        trimmed = trimmed.slice(1).trim();
    const firstSpace = trimmed.search(/\s/);
    const token = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
    const args = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();
    const colonIdx = token.indexOf(':');
    if (colonIdx <= 0 || colonIdx === token.length - 1 || token.indexOf(':', colonIdx + 1) !== -1) {
        return { ok: false, error: `Invalid server:skill command "${token}". Expected server:skill format.` };
    }
    const server = token.slice(0, colonIdx).trim().toLowerCase();
    const skillName = token.slice(colonIdx + 1).trim().toLowerCase();
    if (!SERVER_SKILL_ID_RE.test(server) || !SERVER_SKILL_ID_RE.test(skillName)) {
        return { ok: false, error: `Invalid identifier in command "${token}".` };
    }
    return {
        ok: true,
        server,
        skillName,
        args,
        command: `${server}:${skillName}`,
    };
}
function normalizeNsToken(value = '') {
    return String(value || '').trim().toLowerCase().replace(/\.git$/i, '');
}
/**
 * Deterministically resolves a parsed `server:skill` command to a discovered SKILL.md
 * belonging to the matching plugin or MCP server namespace.
 */
export function resolveServerSkillMatch(parsedCmd, skills = [], plugins = [], mcpServers = []) {
    const parsed = typeof parsedCmd === 'string' ? parseServerSkillCommand(parsedCmd) : parsedCmd;
    if (!parsed || parsed.ok === false) {
        return { ok: false, status: 400, error: parsed?.error || 'Invalid server:skill command.' };
    }
    const targetServer = normalizeNsToken(parsed.server);
    const targetSkill = normalizeNsToken(parsed.skillName);
    const skillList = Array.isArray(skills) ? skills : [];
    const pluginList = Array.isArray(plugins) ? plugins : [];
    const mcpList = Array.isArray(mcpServers) ? mcpServers : [];
    const pluginMatchesServer = (plugin) => {
        const pName = normalizeNsToken(plugin?.name);
        const pPath = String(plugin?.sourcePath || plugin?.path || '').replace(/\\/g, '/').toLowerCase();
        const pDir = pPath ? pPath.split('/').slice(0, -1).pop() || '' : '';
        const shortRepo = pDir.includes('__') ? pDir.split('__').slice(1).join('__') : pDir;
        return pName === targetServer || pDir === targetServer || shortRepo === targetServer;
    };
    const matchedPlugin = pluginList.find(pluginMatchesServer) || null;
    const matchedPluginDir = matchedPlugin
        ? String(matchedPlugin.sourcePath || matchedPlugin.path || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/').toLowerCase()
        : '';
    const matchedMcpServer = mcpList.find(s => {
        const id = normalizeNsToken(s?.id || s?.name || s?.serverName || s?.slug);
        return id && id === targetServer;
    }) || null;
    const skillBelongsToServer = (sk) => {
        const skServer = normalizeNsToken(sk?.server || sk?.namespace || '');
        if (skServer && skServer === targetServer)
            return true;
        const skPath = String(sk?.path || '').replace(/\\/g, '/').toLowerCase();
        if (matchedPluginDir && skPath.startsWith(`${matchedPluginDir}/`))
            return true;
        const parts = skPath.split('/');
        // Match .claude/plugins/<owner__repo>/... or plugins/<server>/...
        for (let i = 0; i < parts.length - 1; i++) {
            if (parts[i] === 'plugins' || parts[i] === '.plugins') {
                const dir = normalizeNsToken(parts[i + 1]);
                const shortRepo = dir.includes('__') ? dir.split('__').slice(1).join('__') : dir;
                if (dir === targetServer || shortRepo === targetServer)
                    return true;
            }
        }
        if (matchedPlugin && Array.isArray(matchedPlugin.skills)) {
            const normalizedSkills = matchedPlugin.skills.map((s) => String(s || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase());
            if (normalizedSkills.some((s) => skPath === s || skPath.endsWith(`/${s}`)))
                return true;
        }
        return false;
    };
    const skillNameMatches = (sk) => {
        const skName = normalizeNsToken(sk?.name);
        if (skName === targetSkill)
            return true;
        const skPath = String(sk?.path || '').replace(/\\/g, '/').toLowerCase();
        const parentDir = skPath.split('/').slice(-2, -1)[0] || '';
        return parentDir === targetSkill;
    };
    const serverScopedSkills = skillList.filter(skillBelongsToServer);
    const exactMatch = serverScopedSkills.find(skillNameMatches) || null;
    if (exactMatch) {
        return {
            ok: true,
            server: parsed.server,
            skillName: parsed.skillName,
            command: parsed.command,
            args: parsed.args,
            skill: exactMatch,
            plugin: matchedPlugin,
            mcpServer: matchedMcpServer,
        };
    }
    // Helpful error message listing available skills under that server namespace if any exist
    if (serverScopedSkills.length > 0) {
        const available = serverScopedSkills.map(s => `${parsed.server}:${s?.name || 'skill'}`).slice(0, 8);
        return {
            ok: false,
            status: 404,
            error: `Skill "${parsed.skillName}" not found in "${parsed.server}". Available: ${available.join(', ')}`,
        };
    }
    return {
        ok: false,
        status: 404,
        error: `No bundled skill found matching "${parsed.command}".`,
    };
}
//# sourceMappingURL=extensibility-teams.js.map