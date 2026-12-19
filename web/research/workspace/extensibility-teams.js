import { detectHardBlockedCommand, SANDBOX_DENIED_CREDENTIAL_SUBPATHS } from './execution-security.js';
export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'SessionStart', 'Stop', 'PreCompact'];
export function normalizeHookEventName(event) {
    const clean = String(event || '').trim().toLowerCase();
    const hit = HOOK_EVENTS.find(e => e.toLowerCase() === clean);
    return hit || '';
}
const UNSAFE_HOOK_SHELL_CMDS = new Set([
    'bash', 'sh', 'zsh', 'fish', 'dash', 'cmd', 'cmd.exe', 'powershell', 'pwsh', 'eval',
    'env', 'printenv', 'curl', 'wget', 'nc', 'netcat', 'ncat', 'socat', 'scp', 'ssh', 'sudo', 'rm', 'chmod', 'chown',
]);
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
            const hookArgs = Array.isArray(h?.args) ? h.args.map(String) : [];
            if (command) {
                const baseCmd = command.split(/[\\/]/).pop()?.toLowerCase() || '';
                if (UNSAFE_HOOK_SHELL_CMDS.has(baseCmd)) {
                    rejected.push({ id, command, reason: `Unsafe shell hook command "${command}" is not permitted.` });
                    continue;
                }
                const hb = detectHardBlockedCommand([command, ...hookArgs].join(' '));
                if (hb.blocked) {
                    rejected.push({ id, command, reason: `Hard-blocked hook command: ${hb.reason}` });
                    continue;
                }
            }
            hooks.push({
                id,
                event,
                type: h?.type === 'builtin' || (!command && h?.builtinId) ? 'builtin' : command ? 'command' : 'builtin',
                builtinId: h?.builtinId ? String(h.builtinId) : undefined,
                command,
                args: hookArgs,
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
const PATH_ARG_KEYS = new Set(['path', 'filepath', 'relpath', 'targetpath', 'oldpath', 'newpath', 'cwd', 'dir', 'file', 'paths']);
function isUnsafeHookPath(rawPath) {
    const val = String(rawPath || '').trim();
    if (!val)
        return '';
    if (val.includes('\0'))
        return 'NUL byte in path is blocked.';
    const posix = val.replace(/\\/g, '/');
    if (posix.startsWith('/') || posix.startsWith('~') || /^[a-zA-Z]:\//.test(posix)) {
        return `Absolute or home-relative path "${val}" is blocked.`;
    }
    const segments = posix.split('/').filter(Boolean);
    if (segments.includes('..')) {
        return `Path traversal segment ".." in "${val}" is blocked.`;
    }
    const lower = posix.toLowerCase();
    if (lower === '.env' || lower.endsWith('/.env') || lower.includes('/.env.') || lower.startsWith('.env.')) {
        if (!lower.endsWith('.env.example')) {
            return `Protected environment file "${val}" is blocked.`;
        }
    }
    for (const cred of SANDBOX_DENIED_CREDENTIAL_SUBPATHS) {
        const c = cred.toLowerCase();
        if (lower === c || lower.startsWith(`${c}/`) || lower.includes(`/${c}/`) || lower.endsWith(`/${c}`)) {
            return `Protected credential path "${val}" is blocked.`;
        }
    }
    return '';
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
    if (id === 'block-traversal') {
        const args = ctx.args && typeof ctx.args === 'object' ? ctx.args : {};
        for (const [k, v] of Object.entries(args)) {
            if (!PATH_ARG_KEYS.has(k.toLowerCase()))
                continue;
            const values = Array.isArray(v) ? v.map(String) : [String(v ?? '')];
            for (const candidate of values) {
                const reason = isUnsafeHookPath(candidate);
                if (reason) {
                    return { ok: false, blocked: true, summary: `Blocked unsafe path: ${reason}` };
                }
            }
        }
        return { ok: true, blocked: false, summary: 'Path confinement check passed.' };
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
export function normalizeProvenanceIds(...sources) {
    const seen = new Set();
    const out = [];
    for (const src of sources) {
        const list = Array.isArray(src) ? src : src ? [src] : [];
        for (const raw of list) {
            const id = String(raw || '').trim().slice(0, 128);
            if (!id || seen.has(id))
                continue;
            seen.add(id);
            out.push(id);
            if (out.length >= 64)
                return out;
        }
    }
    return out;
}
export function appendProvenanceEdge(record, parentIds = []) {
    const existing = Array.isArray(record?.provenanceId) ? record.provenanceId : [];
    const merged = normalizeProvenanceIds(existing, parentIds);
    if (record && typeof record === 'object') {
        record.provenanceId = merged;
    }
    return merged;
}
/**
 * Airlock selective online containment (arXiv:2611.06727):
 * Given a flagged origin ID (task ID, message ID, or external hook artifact ID),
 * traverse append-only downstream provenance edges (provenanceId[], blockedBy[],
 * taskId, replyToId) and quarantine only tainted descendants without aborting
 * clean parallel tasks or messages.
 */
export function quarantineProvenanceSubgraph(board = {}, originId = '', opts = {}) {
    const cleanOrigin = String(originId || '').trim();
    const tasks = Array.isArray(board?.tasks) ? board.tasks : [];
    const messages = Array.isArray(board?.messages) ? board.messages : [];
    const reason = String(opts.reason || 'Flagged by security check').trim().slice(0, 280);
    const flaggedBy = String(opts.flaggedBy || 'airlock').trim().slice(0, 64);
    const nowIso = opts.nowIso || new Date().toISOString();
    if (!cleanOrigin) {
        return {
            ok: false,
            originId: '',
            reason: 'originId is required.',
            flaggedBy,
            quarantinedAt: nowIso,
            quarantinedTaskIds: [],
            quarantinedMessageIds: [],
            untouchedTaskIds: tasks.map(t => String(t?.id || '')).filter(Boolean),
            untouchedMessageIds: messages.map(m => String(m?.id || '')).filter(Boolean),
        };
    }
    // Build parent -> downstream node adjacency map
    const children = new Map();
    const addEdge = (parent, child) => {
        if (!parent || !child || parent === child)
            return;
        let set = children.get(parent);
        if (!set) {
            set = new Set();
            children.set(parent, set);
        }
        set.add(child);
    };
    const taskById = new Map();
    for (const t of tasks) {
        const id = String(t?.id || '').trim();
        if (!id)
            continue;
        taskById.set(id, t);
        const parents = normalizeProvenanceIds(t?.provenanceId, t?.blockedBy);
        for (const p of parents)
            addEdge(p, id);
    }
    const msgById = new Map();
    for (const m of messages) {
        const id = String(m?.id || '').trim();
        if (!id)
            continue;
        msgById.set(id, m);
        const parents = normalizeProvenanceIds(m?.provenanceId, m?.taskId, m?.replyToId);
        for (const p of parents)
            addEdge(p, id);
    }
    // BFS strictly downstream from cleanOrigin
    const tainted = new Set([cleanOrigin]);
    const queue = [cleanOrigin];
    while (queue.length > 0) {
        const cur = queue.shift();
        const nexts = children.get(cur);
        if (!nexts)
            continue;
        for (const nxt of nexts) {
            if (!tainted.has(nxt)) {
                tainted.add(nxt);
                queue.push(nxt);
            }
        }
    }
    const quarantinedTaskIds = [];
    const untouchedTaskIds = [];
    for (const t of tasks) {
        const id = String(t?.id || '').trim();
        if (!id)
            continue;
        if (tainted.has(id)) {
            if (!t.quarantined) {
                t.previousStatus = t.status || 'todo';
            }
            t.quarantined = true;
            t.status = 'quarantined';
            t.taintOriginId = t.taintOriginId || cleanOrigin;
            t.quarantineReason = t.quarantineReason || reason;
            t.quarantinedBy = t.quarantinedBy || flaggedBy;
            t.quarantinedAt = t.quarantinedAt || nowIso;
            t.updatedAt = nowIso;
            quarantinedTaskIds.push(id);
        }
        else if (!t.quarantined) {
            untouchedTaskIds.push(id);
        }
    }
    const quarantinedMessageIds = [];
    const untouchedMessageIds = [];
    for (const m of messages) {
        const id = String(m?.id || '').trim();
        if (!id)
            continue;
        if (tainted.has(id)) {
            m.quarantined = true;
            m.taintOriginId = m.taintOriginId || cleanOrigin;
            m.quarantineReason = m.quarantineReason || reason;
            m.quarantinedBy = m.quarantinedBy || flaggedBy;
            m.quarantinedAt = m.quarantinedAt || nowIso;
            quarantinedMessageIds.push(id);
        }
        else if (!m.quarantined) {
            untouchedMessageIds.push(id);
        }
    }
    return {
        ok: true,
        originId: cleanOrigin,
        reason,
        flaggedBy,
        quarantinedAt: nowIso,
        quarantinedTaskIds,
        quarantinedMessageIds,
        untouchedTaskIds,
        untouchedMessageIds,
    };
}
export function createTeamTaskRecord(input) {
    const title = String(input.title || '').trim();
    if (!title) {
        return { ok: false, error: 'Task title is required.', task: null };
    }
    const blockedBy = Array.isArray(input.blockedBy) ? input.blockedBy.map(String).filter(Boolean) : [];
    const provenanceId = normalizeProvenanceIds(input.provenanceId, blockedBy);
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
            provenanceId,
            quarantined: false,
            taintOriginId: '',
            quarantineReason: '',
            quarantinedBy: '',
            quarantinedAt: '',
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
    if (task.quarantined || task.status === 'quarantined') {
        return {
            ok: false,
            quarantined: true,
            reason: `Airlock quarantine: ${task.quarantineReason || 'task tainted by flagged upstream output'}.`,
        };
    }
    if (task.status === 'done')
        return { ok: false, reason: 'Task is already completed.' };
    if (task.assignee && actor && task.assignee !== actor) {
        return { ok: false, reason: `Already assigned to ${task.assignee}.` };
    }
    const list = Array.isArray(allTasks) ? allTasks : [];
    const blockedBy = Array.isArray(task.blockedBy) ? task.blockedBy : [];
    const quarantinedDeps = blockedBy.filter(id => {
        const dep = list.find(t => String(t?.id) === String(id));
        return dep && (dep.quarantined || dep.status === 'quarantined');
    });
    if (quarantinedDeps.length > 0) {
        return {
            ok: false,
            quarantined: true,
            reason: `Airlock quarantine: upstream dependency quarantined (${quarantinedDeps.join(', ')}).`,
        };
    }
    const unresolved = blockedBy.filter(id => {
        const dep = list.find(t => String(t?.id) === String(id));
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
    const taskId = input.taskId ? String(input.taskId) : '';
    const replyToId = input.replyToId ? String(input.replyToId) : '';
    const provenanceId = normalizeProvenanceIds(input.provenanceId, taskId, replyToId);
    return {
        ok: true,
        error: '',
        message: {
            id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            from,
            to: String(input.to || 'broadcast').trim(),
            body,
            taskId,
            replyToId,
            provenanceId,
            quarantined: false,
            taintOriginId: '',
            quarantineReason: '',
            quarantinedBy: '',
            quarantinedAt: '',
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
            if (m?.quarantined)
                return false;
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
        quarantinedTasks: tasks.filter((t) => Boolean(t?.quarantined) || t?.status === 'quarantined').length,
        messageCount: messages.length,
        quarantinedMessages: messages.filter((m) => Boolean(m?.quarantined)).length,
        unreadMessages,
        pendingPermissions: permissions.filter((p) => p?.status === 'pending').length,
    };
}
//# sourceMappingURL=extensibility-teams.js.map