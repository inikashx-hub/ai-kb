export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'SessionStart', 'Stop', 'PreCompact'];
export function normalizeHookEventName(event) {
    const clean = String(event || '').trim().toLowerCase();
    const hit = HOOK_EVENTS.find(e => e.toLowerCase() === clean);
    return hit || '';
}
const UNSAFE_HOOK_SHELL_CMDS = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'cmd', 'cmd.exe', 'powershell', 'pwsh', 'eval']);
export function parseHooksConfigJson(rawJson, sourcePath = '.hooks.json') {
    const raw = String(rawJson || '').trim();
    if (!raw)
        return { ok: true, sourcePath, hooks: [], rejected: [] };
    try {
        const parsed = JSON.parse(raw);
        let list = [];
        if (Array.isArray(parsed?.hooks)) {
            list = parsed.hooks;
        }
        else if (Array.isArray(parsed)) {
            list = parsed;
        }
        else if (parsed?.hooks && typeof parsed.hooks === 'object') {
            for (const [evKey, items] of Object.entries(parsed.hooks)) {
                if (Array.isArray(items)) {
                    for (const item of items) {
                        list.push({ ...(item || {}), event: item?.event || evKey });
                    }
                }
            }
        }
        const hooks = [];
        const rejected = [];
        for (const h of list) {
            const id = String(h?.id || `hook-${hooks.length + rejected.length + 1}`);
            const event = normalizeHookEventName(h?.event || '');
            if (!event) {
                rejected.push({ id, reason: `Unknown event "${h?.event || ''}"`, hook: h });
                continue;
            }
            const command = h?.command ? String(h.command).trim() : undefined;
            if (command) {
                const baseCmd = command.split(/[\\/]/).pop()?.toLowerCase() || '';
                if (UNSAFE_HOOK_SHELL_CMDS.has(baseCmd)) {
                    rejected.push({ id, command, reason: `Unsafe shell hook command "${command}" is not permitted.` });
                    continue;
                }
            }
            hooks.push({
                id,
                event,
                type: h?.type === 'builtin' || (!command && h?.builtinId) ? 'builtin' : command ? 'command' : 'builtin',
                builtinId: h?.builtinId ? String(h.builtinId) : undefined,
                command,
                args: Array.isArray(h?.args) ? h.args.map(String) : [],
                matcher: h?.matcher ? String(h.matcher) : '*',
                blocking: Boolean(h?.blocking),
                timeoutMs: Math.max(500, Math.min(30_000, Number(h?.timeoutMs) || 10_000)),
            });
        }
        return { ok: true, sourcePath, hooks, rejected };
    }
    catch (err) {
        return { ok: false, sourcePath, hooks: [], rejected: [{ id: 'parse-error', reason: String(err?.message || 'Invalid JSON') }] };
    }
}
export function getHooksForEvent(cfg, event, toolName = '') {
    const norm = normalizeHookEventName(event);
    const hooks = Array.isArray(cfg?.hooks) ? cfg.hooks : [];
    const tool = String(toolName || '').trim();
    return hooks.filter((h) => {
        if (normalizeHookEventName(h?.event || '') !== norm)
            return false;
        const matcher = String(h?.matcher || '*').trim();
        if (!matcher || matcher === '*')
            return true;
        return tool ? new RegExp(matcher.replace(/\*/g, '.*'), 'i').test(tool) : true;
    });
}
export function runBuiltinPreToolHook(builtinId, ctx = {}) {
    const id = String(builtinId || 'block-secrets').toLowerCase();
    if (id === 'block-secrets') {
        const serialized = JSON.stringify(ctx.args || {});
        const hasSecret = /(?:AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)/.test(serialized);
        return hasSecret
            ? { ok: false, blocked: true, summary: 'Blocked potential secret in tool arguments.' }
            : { ok: true, blocked: false, summary: 'No secrets detected in tool arguments.' };
    }
    return { ok: true, blocked: false, summary: `Hook ${id} passed.` };
}
export function evaluateHookRunOutcome(event, results = []) {
    const list = Array.isArray(results) ? results : [];
    const blocked = list.some(r => Boolean(r?.blocked));
    const passedCount = list.filter(r => Boolean(r?.ok)).length;
    return {
        event,
        blocked,
        passedCount,
        totalCount: list.length,
        summary: blocked ? `${event} blocked by hook.` : `${passedCount}/${list.length} hook(s) passed.`,
    };
}
export function parseSkillMarkdown(rawMd, relPath = '', scope = 'repo') {
    const text = String(rawMd || '');
    const fmMatch = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/);
    const meta = {};
    let body = text;
    if (fmMatch) {
        body = text.slice(fmMatch[0].length);
        for (const line of fmMatch[1].split(/\r?\n/)) {
            const idx = line.indexOf(':');
            if (idx > 0)
                meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
    }
    const name = meta.name || relPath.split('/').pop()?.replace(/\.md$/i, '') || 'skill';
    return {
        name,
        description: meta.description || '',
        path: relPath,
        scope,
        body: body.trim(),
        hasFrontmatter: Boolean(fmMatch),
    };
}
export function parsePluginManifestJson(rawJson, relPath = '') {
    try {
        const parsed = JSON.parse(String(rawJson || '{}'));
        return {
            ok: true,
            path: relPath,
            name: String(parsed?.name || 'plugin'),
            version: String(parsed?.version || '0.0.0'),
            description: String(parsed?.description || ''),
            skills: Array.isArray(parsed?.skills) ? parsed.skills : [],
            hooks: Array.isArray(parsed?.hooks) ? parsed.hooks : [],
        };
    }
    catch (err) {
        return { ok: false, path: relPath, error: String(err?.message || 'Invalid plugin manifest') };
    }
}
export function diagnoseSkillsHealth(skills = []) {
    const list = Array.isArray(skills) ? skills : [];
    const warnings = [];
    const seen = new Set();
    let healthyCount = 0;
    for (const s of list) {
        let ok = true;
        const name = String(s?.name || '').trim();
        if (!name) {
            warnings.push(`Skill at ${s?.path || 'unknown'} is missing a name.`);
            ok = false;
        }
        else if (seen.has(name)) {
            warnings.push(`Duplicate skill name: ${name}`);
            ok = false;
        }
        else {
            seen.add(name);
        }
        if (!s?.description) {
            warnings.push(`Skill "${name || s?.path}" is missing a description.`);
            ok = false;
        }
        if (ok)
            healthyCount += 1;
    }
    return {
        ok: warnings.length === 0,
        total: list.length,
        healthyCount,
        warnings,
        summary: warnings.length === 0 ? `${list.length} skill(s) healthy.` : `${warnings.length} warning(s) across ${list.length} skill(s).`,
    };
}
export function evaluatePluginBundle(plugin, skills = [], hooksValid = true) {
    const issues = [];
    if (!plugin || !plugin.ok)
        issues.push(plugin?.error || 'Invalid plugin manifest.');
    if (!hooksValid)
        issues.push('One or more hooks failed validation.');
    const score = Math.max(0, 100 - issues.length * 25);
    return {
        ok: issues.length === 0,
        score,
        pluginName: plugin?.name || 'unknown',
        skillCount: Array.isArray(skills) ? skills.length : 0,
        issues,
    };
}
export function createTeamTaskRecord(input) {
    const title = String(input.title || '').trim();
    if (!title) {
        return { ok: false, error: 'Task title is required.', task: null };
    }
    const blockedBy = Array.isArray(input.blockedBy) ? input.blockedBy.map(String).filter(Boolean) : [];
    const nowIso = new Date().toISOString();
    return {
        ok: true,
        error: '',
        task: {
            id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title,
            description: String(input.description || '').trim(),
            priority: String(input.priority || 'normal'),
            status: blockedBy.length > 0 ? 'blocked' : 'todo',
            assignee: '',
            blockedBy,
            tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
            createdBy: String(input.createdBy || 'coordinator'),
            createdAt: nowIso,
            updatedAt: nowIso,
        },
    };
}
export function canClaimTeamTask(task, allTasks = [], actor = '') {
    if (!task)
        return { ok: false, reason: 'Task not found.' };
    if (task.status === 'done')
        return { ok: false, reason: 'Task is already completed.' };
    if (task.assignee && actor && task.assignee !== actor) {
        return { ok: false, reason: `Already assigned to ${task.assignee}.` };
    }
    const blockedBy = Array.isArray(task.blockedBy) ? task.blockedBy : [];
    const unresolved = blockedBy.filter(id => {
        const dep = (Array.isArray(allTasks) ? allTasks : []).find(t => String(t?.id) === String(id));
        return dep && dep.status !== 'done';
    });
    if (unresolved.length > 0) {
        return { ok: false, reason: `Blocked by: ${unresolved.join(', ')}` };
    }
    return { ok: true, reason: '' };
}
export function createTeamMessageRecord(input) {
    const body = String(input.body || '').trim();
    if (!body) {
        return { ok: false, error: 'Message body is required.', message: null };
    }
    const from = String(input.from || 'coordinator').trim();
    return {
        ok: true,
        error: '',
        message: {
            id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            from,
            to: String(input.to || 'broadcast').trim(),
            body,
            taskId: input.taskId ? String(input.taskId) : '',
            replyToId: input.replyToId ? String(input.replyToId) : '',
            readBy: [from],
            createdAt: new Date().toISOString(),
        },
    };
}
export function createTeamPermissionRequest(input) {
    const agentName = String(input.agentName || '').trim();
    const toolName = String(input.toolName || '').trim();
    if (!agentName || !toolName) {
        return { ok: false, error: 'agentName and toolName are required.', request: null };
    }
    return {
        ok: true,
        error: '',
        request: {
            id: `perm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            agentName,
            toolName,
            summary: String(input.summary || '').trim(),
            risk: String(input.risk || 'medium'),
            status: 'pending',
            createdAt: new Date().toISOString(),
        },
    };
}
export function summarizeTeamState(board = {}) {
    const tasks = Array.isArray(board?.tasks) ? board.tasks : [];
    const messages = Array.isArray(board?.messages) ? board.messages : [];
    const permissions = Array.isArray(board?.permissions) ? board.permissions : [];
    const viewerName = String(board?.viewerName || '');
    const unreadMessages = viewerName
        ? messages.filter((m) => {
            const addressed = m?.to === 'broadcast' || m?.to === viewerName;
            const readBy = Array.isArray(m?.readBy) ? m.readBy : [];
            return addressed && !readBy.includes(viewerName);
        }).length
        : 0;
    return {
        viewerName,
        totalTasks: tasks.length,
        openTasks: tasks.filter((t) => t?.status === 'todo' || t?.status === 'open').length,
        inProgressTasks: tasks.filter((t) => t?.status === 'in_progress' || t?.status === 'claimed').length,
        doneTasks: tasks.filter((t) => t?.status === 'done').length,
        messageCount: messages.length,
        unreadMessages,
        pendingPermissions: permissions.filter((p) => p?.status === 'pending').length,
    };
}
//# sourceMappingURL=extensibility-teams.js.map