/**
 * Pure runtime-agnostic lifecycle hooks (.hooks.json), SKILL.md / plugin.json
 * discovery & health diagnostics, and provenance-quarantined Agent Teams state helpers.
 */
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
const SAFE_HOOK_COMMANDS = new Set([
    'node',
    'npm',
    'npx',
    'tsx',
    'tsc',
    'eslint',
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
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
        return { ok: false, sourcePath, hooks, rejected, error: `${sourcePath} must be an object.` };
    }
    for (const [rawEvent, list] of Object.entries(root)) {
        const ev = normalizeHookEventName(rawEvent);
        if (!Array.isArray(list))
            continue;
        for (const item of list) {
            if (!item || typeof item !== 'object')
                continue;
            const id = String(item.id || `${ev}-hook`).trim();
            const cmd = String(item.command || '').trim();
            const baseCmd = cmd.split(/[\\/]/).pop() || cmd;
            if (item.builtinId) {
                hooks.push({
                    id,
                    event: ev,
                    matcher: String(item.matcher || '*'),
                    type: 'builtin',
                    builtinId: String(item.builtinId),
                    blocking: item.blocking !== false,
                    enabled: item.enabled !== false,
                    timeoutMs: Math.max(500, Math.min(30_000, Number(item.timeoutMs) || 1000)),
                });
                continue;
            }
            if (!SAFE_HOOK_COMMANDS.has(baseCmd)) {
                rejected.push({ id, event: ev, reason: `Hook command "${cmd}" is not in the allowlisted safe binaries.` });
                continue;
            }
            hooks.push({
                id,
                event: ev,
                matcher: String(item.matcher || '*'),
                type: 'command',
                command: cmd,
                args: Array.isArray(item.args) ? item.args.map(String) : [],
                blocking: Boolean(item.blocking),
                enabled: item.enabled !== false,
                timeoutMs: Math.max(500, Math.min(30_000, Number(item.timeoutMs) || 10_000)),
            });
        }
    }
    return { ok: true, sourcePath, hooks, rejected };
}
function matchSimpleGlob(value = '', pattern = '*') {
    const pat = String(pattern || '*').trim();
    if (!pat || pat === '*')
        return true;
    const parts = pat.split('|').map(p => p.trim()).filter(Boolean);
    return parts.some(part => {
        const rx = new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
        return rx.test(String(value || ''));
    });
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
        const candidate = String(args?.path || args?.cwd || '').trim();
        if (candidate && (candidate.startsWith('/') || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(candidate))) {
            return {
                ok: false,
                blocked: true,
                hookId: 'builtin:block-traversal',
                summary: `Blocked non-relative path traversal argument "${candidate}" in ${toolName || 'tool'}.`,
            };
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
export function evaluateHookRunOutcome(event = 'PreToolUse', results = []) {
    const list = Array.isArray(results) ? results : [];
    const blocked = list.some(r => Boolean(r?.blocked || (r?.blocking && r?.ok === false)));
    const failedCount = list.filter(r => r?.ok === false).length;
    const passedCount = list.filter(r => r?.ok !== false).length;
    return {
        ok: true,
        event: normalizeHookEventName(event),
        blocked,
        passedCount,
        failedCount,
        totalCount: list.length,
        results: list,
    };
}
export function parseSkillMarkdown(raw = '', relPath = 'SKILL.md', scope = 'repo') {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    let name = relPath.split('/').slice(-2, -1)[0] || 'skill';
    let description = '';
    let tags = [];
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
            if (k === 'tags' && v)
                tags = v.split(/[,\s]+/).map(t => t.trim().toLowerCase()).filter(Boolean);
        }
    }
    return {
        name,
        description,
        tags,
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
    return {
        ok: true,
        path: relPath,
        name: String(parsed?.name || 'plugin').trim(),
        version: String(parsed?.version || '0.0.0').trim(),
        description: String(parsed?.description || '').trim(),
        skills: Array.isArray(parsed?.skills) ? parsed.skills.map(String) : [],
        hooksPath: typeof parsed?.hooks === 'string' ? parsed.hooks : '',
        evals: Array.isArray(parsed?.evals) ? parsed.evals : [],
    };
}
export function diagnoseSkillsHealth(skills = []) {
    const list = Array.isArray(skills) ? skills : [];
    const issues = [];
    let healthyCount = 0;
    for (const s of list) {
        if (!s?.name) {
            issues.push({ path: s?.path || '', name: '(unnamed)', issue: 'Missing skill name.' });
        }
        else if (!s?.description) {
            issues.push({ path: s?.path || '', name: s.name, issue: 'Missing skill description in frontmatter.' });
        }
        else {
            healthyCount += 1;
        }
    }
    return {
        ok: true,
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
    let passed = 0;
    const results = evals.map((ev) => {
        const query = String(ev?.query || '').toLowerCase();
        const qTokens = query.split(/\W+/).filter(t => t.length >= 2);
        const expectSkill = String(ev?.expectSkill || '').trim().toLowerCase();
        let best = null;
        let bestScore = -1;
        for (const sk of skillList) {
            const hay = `${sk.name || ''} ${sk.description || ''} ${(sk.tags || []).join(' ')}`.toLowerCase();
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
    if (!record || typeof record !== 'object')
        return record;
    record.provenanceId = normalizeProvenanceIds(record.provenanceId || [], parents);
    return record;
}
export function createTeamTaskRecord({ title = '', description = '', priority = 'normal', blockedBy = [], provenanceId = [], tags = [], createdBy = 'coordinator', } = {}) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
        return { ok: false, error: 'Task title is required.' };
    }
    const blockers = normalizeProvenanceIds(blockedBy);
    const nowIso = new Date().toISOString();
    const id = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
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
            provenanceId: normalizeProvenanceIds(provenanceId),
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
    const unresolved = blockers.filter((id) => {
        const parent = (Array.isArray(allTasks) ? allTasks : []).find((t) => t.id === id);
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
export function quarantineProvenanceSubgraph(board, originId = '', { reason = 'Flagged output', flaggedBy = 'airlock', nowIso = '' } = {}) {
    const rootId = String(originId || '').trim();
    if (!rootId)
        return { ok: false, reason: 'originId is required.', affectedTasks: [], affectedMessages: [] };
    const stamp = nowIso || new Date().toISOString();
    const tasks = Array.isArray(board?.tasks) ? board.tasks : [];
    const messages = Array.isArray(board?.messages) ? board.messages : [];
    const tainted = new Set([rootId]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const t of tasks) {
            if (tainted.has(t.id))
                continue;
            const refs = [...(t.provenanceId || []), ...(t.blockedBy || [])];
            if (refs.some((id) => tainted.has(id))) {
                tainted.add(t.id);
                changed = true;
            }
        }
        for (const m of messages) {
            if (tainted.has(m.id))
                continue;
            const refs = [...(m.provenanceId || []), m.taskId, m.replyToId].filter(Boolean);
            if (refs.some((id) => tainted.has(id))) {
                tainted.add(m.id);
                changed = true;
            }
        }
    }
    const affectedTasks = [];
    const affectedMessages = [];
    for (const t of tasks) {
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
    }
    for (const m of messages) {
        if (tainted.has(m.id)) {
            m.quarantined = true;
            m.taintOriginId = rootId;
            m.quarantineReason = reason;
            m.quarantinedBy = flaggedBy;
            m.quarantinedAt = stamp;
            affectedMessages.push(m.id);
        }
    }
    return { ok: true, originId: rootId, affectedTasks, affectedMessages, reason, flaggedBy };
}
export function summarizeTeamState({ tasks = [], messages = [], permissions = [], viewerName = 'coordinator', } = {}) {
    const viewer = String(viewerName || 'coordinator').trim();
    const taskList = Array.isArray(tasks) ? tasks : [];
    const msgList = Array.isArray(messages) ? messages : [];
    const permList = Array.isArray(permissions) ? permissions : [];
    const unreadMessages = msgList.filter(m => (m.to === viewer || m.to === 'broadcast') && !(Array.isArray(m.readBy) && m.readBy.includes(viewer))).length;
    return {
        totalTasks: taskList.length,
        todoTasks: taskList.filter(t => t.status === 'todo').length,
        inProgressTasks: taskList.filter(t => t.status === 'in_progress' || t.status === 'claimed').length,
        blockedTasks: taskList.filter(t => t.status === 'blocked').length,
        doneTasks: taskList.filter(t => t.status === 'done').length,
        quarantinedTasks: taskList.filter(t => t.quarantined || t.status === 'quarantined').length,
        totalMessages: msgList.length,
        unreadMessages,
        pendingPermissions: permList.filter(p => p.status === 'pending').length,
    };
}
//# sourceMappingURL=extensibility-teams.js.map