/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
/**
 * Core 10 coding tool primitives exposed to the model by default (P1(1)).
 * Follows the Claude Code / Codex pattern: minimal top-level schema surface
 * while folding LSP, localization, planning, verification, diagnostics, DRA,
 * ultracode, background tasks, subagents, rollback, and PR behind `code_inspect`.
 */
export const CORE_CODING_TOOL_NAMES = new Set([
    'code_session_start',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_exec',
    'code_diff',
    'code_inspect',
]);
/**
 * Extended / specialized coding tools folded behind `code_inspect` on the default
 * surface. Still recognized by `isCodingTool()` and dispatched directly for
 * backward compatibility, internal subagents, PTC bindings, and explicit full-surface mode.
 */
export const EXTENDED_CODING_TOOL_NAMES = new Set([
    'code_localize',
    'code_plan',
    'code_exec_bg',
    'code_task_status',
    'code_task_logs',
    'code_task_stop',
    'code_diagnostics',
    'code_verify_patch',
    'code_prune_residue',
    'code_ultracode_scale',
    'code_rollback',
    'code_git_pr',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
    'code_lsp_rename',
    'code_spawn_subagent',
    'code_task_board',
]);
export const CODING_TOOL_NAMES = new Set([
    ...CORE_CODING_TOOL_NAMES,
    ...EXTENDED_CODING_TOOL_NAMES,
]);
export const CODING_READ_TOOL_NAMES = new Set([
    'code_localize',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_diagnostics',
    'code_verify_patch',
    'code_diff',
    'code_task_status',
    'code_task_logs',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
]);
// Creating & pushing a remote Pull Request requires explicit human HITL confirmation.
export const CODING_WRITE_TOOL_NAMES = new Set([
    'code_git_pr',
]);
export const CODE_INSPECT_ACTION_TO_TOOL = Object.freeze({
    diagnostics: 'code_diagnostics',
    localize: 'code_localize',
    plan: 'code_plan',
    verify_patch: 'code_verify_patch',
    prune_residue: 'code_prune_residue',
    ultracode_scale: 'code_ultracode_scale',
    rollback: 'code_rollback',
    git_pr: 'code_git_pr',
    exec_bg: 'code_exec_bg',
    task_status: 'code_task_status',
    task_logs: 'code_task_logs',
    task_stop: 'code_task_stop',
    lsp_hover: 'code_lsp_hover',
    lsp_definition: 'code_lsp_definition',
    lsp_references: 'code_lsp_references',
    lsp_symbols: 'code_lsp_symbols',
    lsp_rename: 'code_lsp_rename',
    spawn_subagent: 'code_spawn_subagent',
    task_board: 'code_task_board',
});
export const CODE_INSPECT_ACTIONS = Object.freeze(Object.keys(CODE_INSPECT_ACTION_TO_TOOL));
export const CODE_INSPECT_READ_ACTIONS = new Set([
    'diagnostics',
    'localize',
    'verify_patch',
    'task_status',
    'task_logs',
    'lsp_hover',
    'lsp_definition',
    'lsp_references',
    'lsp_symbols',
]);
export const CODE_INSPECT_HITL_ACTIONS = new Set([
    'git_pr',
]);
export function isCodingTool(name = '') {
    return CODING_TOOL_NAMES.has(String(name || '').trim());
}
export function isCoreCodingTool(name = '') {
    return CORE_CODING_TOOL_NAMES.has(String(name || '').trim());
}
export function isCodingReadTool(name = '') {
    return CODING_READ_TOOL_NAMES.has(String(name || '').trim());
}
/**
 * Resolve a `code_inspect` meta-tool call to its underlying canonical `code_*`
 * tool name and merged arguments. Supports both nested `params: { ... }` and
 * flat arguments alongside `action` and `sessionId`.
 */
export function resolveCodeInspectDispatch(rawArgs = {}) {
    const safeArgs = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    const action = String(safeArgs.action || '').trim().toLowerCase();
    if (!action) {
        return {
            ok: false,
            status: 400,
            error: `code_inspect requires an "action" field. Supported actions: ${CODE_INSPECT_ACTIONS.join(', ')}.`,
        };
    }
    const targetToolName = CODE_INSPECT_ACTION_TO_TOOL[action];
    if (!targetToolName) {
        return {
            ok: false,
            status: 400,
            error: `Unknown code_inspect action "${action}". Supported actions: ${CODE_INSPECT_ACTIONS.join(', ')}.`,
        };
    }
    const { action: _action, params: rawParams, ...restArgs } = safeArgs;
    const nestedParams = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
        ? rawParams
        : {};
    const targetArgs = { ...restArgs, ...nestedParams };
    if (typeof safeArgs.sessionId === 'string' && safeArgs.sessionId) {
        if (typeof nestedParams.sessionId === 'string' &&
            nestedParams.sessionId &&
            nestedParams.sessionId !== safeArgs.sessionId) {
            return {
                ok: false,
                status: 400,
                error: `Conflicting sessionId values in code_inspect ("${safeArgs.sessionId}" vs nested params "${nestedParams.sessionId}").`,
            };
        }
        targetArgs.sessionId = safeArgs.sessionId;
    }
    let isReadOnly = CODE_INSPECT_READ_ACTIONS.has(action);
    if (action === 'lsp_rename') {
        isReadOnly = targetArgs.dryRun !== false;
    }
    else if (action === 'task_board') {
        const subAction = String(targetArgs.action || 'list').trim().toLowerCase();
        isReadOnly = subAction === 'list' || subAction === 'list_leases';
    }
    else if (action === 'prune_residue') {
        isReadOnly = targetArgs.autoRevert !== true;
    }
    const requiresHitl = CODE_INSPECT_HITL_ACTIONS.has(action);
    return { ok: true, action, targetToolName, targetArgs, isReadOnly, requiresHitl };
}
/**
 * Resolve whether a tool call (including `code_inspect`) requires HITL write confirmation.
 */
export function isCodingHitlWriteCall(toolName = '', args = {}) {
    const clean = String(toolName || '').trim();
    if (CODING_WRITE_TOOL_NAMES.has(clean))
        return true;
    if (clean === 'code_inspect') {
        const resolved = resolveCodeInspectDispatch(args);
        return resolved.ok && resolved.requiresHitl;
    }
    return false;
}
/**
 * Pure optimistic concurrency guard for monotonic worktreeEpoch values.
 * When expectedEpoch is omitted/null/undefined, the guard is a no-op pass.
 * Non-numeric or mismatched values fail closed with a structured conflict payload.
 */
export function evaluateExpectedWorktreeEpoch(currentEpoch, expectedEpoch) {
    const rawCur = Number(currentEpoch);
    const cur = Number.isFinite(rawCur) ? Math.max(0, Math.floor(rawCur)) : 0;
    if (expectedEpoch === undefined || expectedEpoch === null || expectedEpoch === '') {
        return { ok: true, currentEpoch: cur, checked: false };
    }
    const expNum = Number(expectedEpoch);
    if (!Number.isFinite(expNum) || !Number.isInteger(expNum) || expNum < 0) {
        return {
            ok: false,
            status: 400,
            conflict: false,
            expectedEpoch,
            currentEpoch: cur,
            error: `Invalid expectedEpoch "${String(expectedEpoch)}"; must be a non-negative integer.`,
        };
    }
    if (expNum !== cur) {
        return {
            ok: false,
            status: 409,
            conflict: true,
            expectedEpoch: expNum,
            currentEpoch: cur,
            error: `Worktree epoch conflict: expected epoch ${expNum}, but current epoch is ${cur}. Re-read the target file(s) before retrying.`,
        };
    }
    return { ok: true, currentEpoch: cur, checked: true };
}
const VALID_PLAN_FILE_ACTIONS = new Set(['edit', 'create', 'delete', 'inspect']);
function sanitizeRelativePlanPath(rawPath) {
    const cleaned = String(rawPath ?? '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^(?:\.\/)+/, '')
        .replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('\0'))
        return '';
    if (/^[a-zA-Z]:\//.test(cleaned))
        return '';
    const segments = cleaned.split('/');
    if (segments.some(seg => seg === '..' || seg === ''))
        return '';
    return cleaned.slice(0, 260);
}
function sanitizePlanStringList(rawList, maxItems, maxLen) {
    const list = Array.isArray(rawList) ? rawList : [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const s = String(item ?? '').trim().slice(0, maxLen);
        if (!s || seen.has(s))
            continue;
        seen.add(s);
        out.push(s);
        if (out.length >= maxItems)
            break;
    }
    return out;
}
/**
 * Pure normalizer/validator for CuraLoc-style declared edit plans before modifying code.
 */
export function normalizeEditPlan(rawPlan = {}, opts = {}) {
    const summary = String(rawPlan?.summary ?? '').trim().slice(0, 500);
    if (!summary) {
        return { ok: false, status: 400, error: 'code_plan requires a non-empty summary.' };
    }
    const rawTargets = Array.isArray(rawPlan?.targetFiles) ? rawPlan.targetFiles : [];
    const targetFiles = [];
    const seenPaths = new Set();
    for (const entry of rawTargets) {
        const obj = typeof entry === 'object' && entry !== null ? entry : null;
        const rawPath = typeof entry === 'string' ? entry : obj?.path;
        const relPath = sanitizeRelativePlanPath(rawPath);
        if (!relPath || seenPaths.has(relPath))
            continue;
        seenPaths.add(relPath);
        const rawAction = obj ? String(obj.action || 'edit').trim().toLowerCase() : 'edit';
        const action = VALID_PLAN_FILE_ACTIONS.has(rawAction)
            ? rawAction
            : 'edit';
        const reason = obj ? String(obj.reason || '').trim().slice(0, 200) : '';
        targetFiles.push({ path: relPath, action, reason });
        if (targetFiles.length >= 40)
            break;
    }
    if (!targetFiles.length) {
        return { ok: false, status: 400, error: 'code_plan requires at least one valid relative targetFiles entry.' };
    }
    const invariants = sanitizePlanStringList(rawPlan?.invariants, 25, 240);
    const verificationCommands = sanitizePlanStringList(rawPlan?.verificationCommands, 15, 240);
    const risks = sanitizePlanStringList(rawPlan?.risks, 15, 240);
    const rawEpoch = Number(opts.worktreeEpoch);
    const worktreeEpoch = Number.isFinite(rawEpoch) ? Math.max(0, Math.floor(rawEpoch)) : 0;
    const declaredAt = String(opts.declaredAt || new Date().toISOString());
    return {
        ok: true,
        plan: {
            summary,
            targetFiles,
            invariants,
            verificationCommands,
            risks,
            worktreeEpoch,
            declaredAt,
        },
    };
}
/**
 * Compact Markdown prompt summary for an active session edit plan.
 */
export function formatEditPlanPromptBlock(plan, currentEpoch) {
    if (!plan || !plan.summary)
        return '';
    const stale = typeof currentEpoch === 'number' &&
        Number.isFinite(currentEpoch) &&
        Math.max(0, Math.floor(currentEpoch)) !== (Number.isFinite(Number(plan.worktreeEpoch)) ? Math.max(0, Math.floor(Number(plan.worktreeEpoch))) : 0);
    const lines = [
        `Active Declared Edit Plan (epoch=${plan.worktreeEpoch}${stale ? `, STALE vs current epoch=${currentEpoch}` : ''}): ${plan.summary}`,
    ];
    if (Array.isArray(plan.targetFiles) && plan.targetFiles.length) {
        lines.push(`Target files: ${plan.targetFiles
            .slice(0, 12)
            .map(f => `${f.action}:${f.path}${f.reason ? ` (${f.reason})` : ''}`)
            .join(', ')}${plan.targetFiles.length > 12 ? ` (+${plan.targetFiles.length - 12} more)` : ''}`);
    }
    if (Array.isArray(plan.invariants) && plan.invariants.length) {
        lines.push(`Invariants: ${plan.invariants.slice(0, 8).join('; ')}`);
    }
    if (Array.isArray(plan.verificationCommands) && plan.verificationCommands.length) {
        lines.push(`Verification: ${plan.verificationCommands.slice(0, 6).join(' && ')}`);
    }
    return lines.join('\n');
}
/**
 * Pure glob matcher supporting `*`, `**`, `?`, and brace `{a,b}` patterns over forward-slash relative paths.
 */
export function matchCodingGlob(relPath = '', pattern = '') {
    const cleanPath = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const rawPattern = String(pattern || '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\*{3,}/g, '**');
    if (!rawPattern || rawPattern === '*' || rawPattern === '**' || rawPattern === '**/*')
        return true;
    if (!cleanPath)
        return false;
    const MAX_BRACE_VARIANTS = 64;
    const MAX_BRACE_DEPTH = 4;
    const expandBraces = (pat) => {
        const out = [];
        const expand = (cur, depth) => {
            const m = cur.match(/\{([^{}]+)\}/);
            if (!m) {
                if (out.length >= MAX_BRACE_VARIANTS)
                    return false;
                out.push(cur);
                return true;
            }
            if (depth >= MAX_BRACE_DEPTH)
                return false;
            const parts = m[1].split(',').map(s => s.trim()).filter(Boolean);
            if (!parts.length) {
                return expand(cur.slice(0, m.index) + cur.slice(m.index + m[0].length), depth + 1);
            }
            if (out.length + parts.length > MAX_BRACE_VARIANTS && parts.length > MAX_BRACE_VARIANTS) {
                return false;
            }
            for (const p of parts) {
                if (out.length >= MAX_BRACE_VARIANTS)
                    return false;
                if (!expand(cur.slice(0, m.index) + p + cur.slice(m.index + m[0].length), depth + 1)) {
                    return false;
                }
            }
            return true;
        };
        return expand(pat, 0) ? out : null;
    };
    const toRegex = (pat) => {
        let rx = '^';
        let i = 0;
        while (i < pat.length) {
            const ch = pat[i];
            if (ch === '*') {
                if (pat[i + 1] === '*') {
                    if (pat[i + 2] === '/') {
                        rx += '(?:.*/)?';
                        i += 3;
                    }
                    else {
                        rx += '.*';
                        i += 2;
                    }
                }
                else {
                    rx += '[^/]*';
                    i += 1;
                }
            }
            else if (ch === '?') {
                rx += '[^/]';
                i += 1;
            }
            else if ('.+^${}()|[]\\'.includes(ch)) {
                rx += `\\${ch}`;
                i += 1;
            }
            else {
                rx += ch;
                i += 1;
            }
        }
        rx += '$';
        return new RegExp(rx, 'i');
    };
    const variants = expandBraces(rawPattern);
    if (!variants)
        return false;
    for (const v of variants) {
        const rx = toRegex(v);
        if (rx.test(cleanPath))
            return true;
        // Also match basename when pattern contains no slash (e.g. "*.ts")
        if (!v.includes('/')) {
            const base = cleanPath.split('/').pop() || cleanPath;
            if (rx.test(base))
                return true;
        }
    }
    return false;
}
function stripDiffPrefix(p = '') {
    const cleaned = String(p || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^[ab]\//, '')
        .replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('\0'))
        return '';
    if (/^[a-zA-Z]:\//.test(cleaned))
        return '';
    if (cleaned.split('/').some(seg => seg === '..'))
        return '';
    return cleaned;
}
/**
 * Parse either Codex `*** Begin Patch` envelopes or standard unified diffs (`--- a/... +++ b/...`).
 */
export function parseCodexOrUnifiedPatch(patchText = '') {
    const raw = String(patchText || '').replace(/\r\n/g, '\n');
    if (!raw.trim()) {
        return { ok: false, format: 'unknown', files: [], error: 'Patch text is empty.' };
    }
    const lines = raw.split('\n');
    const firstNonEmpty = lines.find(l => l.trim().length > 0) || '';
    const hasCodexMarkers = firstNonEmpty.startsWith('*** Begin Patch') ||
        firstNonEmpty.startsWith('*** Update File:') ||
        firstNonEmpty.startsWith('*** Add File:') ||
        firstNonEmpty.startsWith('*** Delete File:');
    if (hasCodexMarkers) {
        const files = [];
        let current = null;
        let currentHunk = null;
        let addBuffer = [];
        const flushHunk = () => {
            if (current && currentHunk && (currentHunk.oldLines.length || currentHunk.newLines.length)) {
                current.hunks.push(currentHunk);
            }
            currentHunk = null;
        };
        const flushFile = () => {
            flushHunk();
            if (current) {
                if (current.op === 'add') {
                    current.content = addBuffer.join('\n') + (addBuffer.length ? '\n' : '');
                }
                files.push(current);
            }
            current = null;
            addBuffer = [];
        };
        for (const line of lines) {
            if (line.startsWith('*** Begin Patch'))
                continue;
            if (line.startsWith('*** End Patch')) {
                flushFile();
                break;
            }
            if (line.startsWith('*** Update File:')) {
                flushFile();
                current = { op: 'update', path: stripDiffPrefix(line.slice('*** Update File:'.length)), hunks: [] };
                continue;
            }
            if (line.startsWith('*** Add File:')) {
                flushFile();
                current = { op: 'add', path: stripDiffPrefix(line.slice('*** Add File:'.length)), hunks: [] };
                continue;
            }
            if (line.startsWith('*** Delete File:')) {
                flushFile();
                current = { op: 'delete', path: stripDiffPrefix(line.slice('*** Delete File:'.length)), hunks: [] };
                continue;
            }
            if (line.startsWith('*** Move to:') && current) {
                current.moveTo = stripDiffPrefix(line.slice('*** Move to:'.length));
                continue;
            }
            if (!current)
                continue;
            if (current.op === 'add') {
                if (line.startsWith('+'))
                    addBuffer.push(line.slice(1));
                else if (line !== '')
                    addBuffer.push(line);
                continue;
            }
            if (current.op === 'update') {
                if (line.startsWith('@@')) {
                    flushHunk();
                    currentHunk = { oldLines: [], newLines: [], contextHeader: line.slice(2).trim() };
                    continue;
                }
                if (line === '*** End of File' || line.startsWith('\\ No newline'))
                    continue;
                if (!currentHunk) {
                    currentHunk = { oldLines: [], newLines: [] };
                }
                if (line.startsWith(' ')) {
                    const text = line.slice(1);
                    currentHunk.oldLines.push(text);
                    currentHunk.newLines.push(text);
                }
                else if (line.startsWith('-')) {
                    currentHunk.oldLines.push(line.slice(1));
                }
                else if (line.startsWith('+')) {
                    currentHunk.newLines.push(line.slice(1));
                }
                else if (line === '' && (currentHunk.oldLines.length || currentHunk.newLines.length)) {
                    currentHunk.oldLines.push('');
                    currentHunk.newLines.push('');
                }
            }
        }
        flushFile();
        if (!files.length) {
            return { ok: false, format: 'codex', files: [], error: 'No file operations parsed from Codex patch.' };
        }
        if (files.some(f => !f.path || (f.moveTo !== undefined && !f.moveTo))) {
            return { ok: false, format: 'codex', files: [], error: 'Patch contains an invalid or unsafe file path.' };
        }
        return { ok: true, format: 'codex', files };
    }
    // Standard unified diff parser (`--- a/...`, `+++ b/...`, `@@ -l,s +l,s @@`)
    const files = [];
    let pendingOldPath = '';
    let current = null;
    let currentHunk = null;
    const flushHunk = () => {
        if (current && currentHunk) {
            current.hunks.push(currentHunk);
        }
        currentHunk = null;
    };
    const flushFile = () => {
        flushHunk();
        if (current)
            files.push(current);
        current = null;
    };
    for (const line of lines) {
        if (line.startsWith('diff --git ')) {
            flushFile();
            pendingOldPath = '';
            continue;
        }
        if (line.startsWith('--- ')) {
            flushFile();
            pendingOldPath = line.slice(4).trim();
            continue;
        }
        if (line.startsWith('+++ ')) {
            const newRaw = line.slice(4).trim();
            if (newRaw === '/dev/null') {
                current = { op: 'delete', path: stripDiffPrefix(pendingOldPath), hunks: [] };
            }
            else if (pendingOldPath === '/dev/null') {
                current = { op: 'add', path: stripDiffPrefix(newRaw), hunks: [] };
            }
            else {
                current = { op: 'update', path: stripDiffPrefix(newRaw || pendingOldPath), hunks: [] };
            }
            continue;
        }
        if (line.startsWith('@@ ') && current) {
            flushHunk();
            const m = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/);
            currentHunk = {
                oldStart: m ? Number.parseInt(m[1], 10) : undefined,
                oldLines: [],
                newLines: [],
                contextHeader: m ? m[3].trim() : '',
            };
            continue;
        }
        if (!current || !currentHunk)
            continue;
        if (line.startsWith('\\ No newline'))
            continue;
        if (line.startsWith(' ')) {
            const t = line.slice(1);
            currentHunk.oldLines.push(t);
            currentHunk.newLines.push(t);
        }
        else if (line.startsWith('-')) {
            currentHunk.oldLines.push(line.slice(1));
        }
        else if (line.startsWith('+')) {
            currentHunk.newLines.push(line.slice(1));
        }
    }
    flushFile();
    for (const f of files) {
        if (f.op === 'add') {
            f.content = f.hunks.flatMap(h => h.newLines).join('\n') + (f.hunks.length ? '\n' : '');
        }
    }
    if (!files.length) {
        return { ok: false, format: 'unknown', files: [], error: 'No valid file diff blocks found in patch.' };
    }
    if (files.some(f => !f.path)) {
        return { ok: false, format: 'unified', files: [], error: 'Patch contains an invalid or unsafe file path.' };
    }
    return { ok: true, format: 'unified', files };
}
/**
 * Pure line-array patch applicator for hunks (exact sequence search with optional line-offset hint).
 */
export function applyHunksToText(originalText = '', hunks = []) {
    const normalized = String(originalText || '').replace(/\r\n/g, '\n');
    const hadTrailingNewline = normalized.endsWith('\n');
    let lines = normalized === '' ? [] : normalized.split('\n');
    if (hadTrailingNewline && lines[lines.length - 1] === '')
        lines.pop();
    let searchCursor = 0;
    for (let hi = 0; hi < hunks.length; hi++) {
        const hunk = hunks[hi];
        const target = hunk.oldLines;
        if (!target.length) {
            const insertAt = typeof hunk.oldStart === 'number' && Number.isFinite(hunk.oldStart)
                ? Math.min(lines.length, Math.max(0, hunk.oldStart - 1))
                : lines.length;
            lines.splice(insertAt, 0, ...hunk.newLines);
            searchCursor = insertAt + hunk.newLines.length;
            continue;
        }
        const matchesAt = (idx) => {
            if (idx < 0 || idx + target.length > lines.length)
                return false;
            for (let j = 0; j < target.length; j++) {
                if (lines[idx + j] !== target[j])
                    return false;
            }
            return true;
        };
        let foundIdx = -1;
        if (typeof hunk.oldStart === 'number' && hunk.oldStart > 0) {
            const hintIdx = Math.max(0, hunk.oldStart - 1);
            if (matchesAt(hintIdx))
                foundIdx = hintIdx;
        }
        if (foundIdx === -1) {
            for (let i = searchCursor; i <= lines.length - target.length; i++) {
                if (matchesAt(i)) {
                    foundIdx = i;
                    break;
                }
            }
        }
        if (foundIdx === -1 && searchCursor > 0 && !(typeof hunk.oldStart === 'number' && hunk.oldStart > 0)) {
            for (let i = 0; i < searchCursor && i <= lines.length - target.length; i++) {
                if (matchesAt(i)) {
                    foundIdx = i;
                    break;
                }
            }
        }
        if (foundIdx === -1) {
            const preview = target.slice(0, 3).join(' | ').slice(0, 120);
            return { ok: false, error: `Hunk #${hi + 1} failed to match context near: "${preview}"` };
        }
        lines.splice(foundIdx, target.length, ...hunk.newLines);
        searchCursor = foundIdx + hunk.newLines.length;
    }
    const out = lines.join('\n') + (lines.length && hadTrailingNewline ? '\n' : '');
    return { ok: true, text: out };
}
function getCodeInspectDeclaration() {
    return {
        name: 'code_inspect',
        description: 'On-demand coding inspection & lifecycle multiplexer (keeps specialized schemas out of every turn). Actions: diagnostics (path?), localize (query, mode?, topK?), lsp_symbols (path), lsp_hover|lsp_definition|lsp_references (path, line, column), lsp_rename (path, line, column, newName, dryRun?), plan (summary, targetFiles, invariants?, verificationCommands?), verify_patch (originalRequest?, runTests?, testCommand?, reproTestCommand?, runMutationCheck?), prune_residue (autoRevert?, runTests?), ultracode_scale (k?, maxRounds?, runTests?), rollback (path, version?), exec_bg (command, args?, cwd?, label?), task_status (taskId?), task_logs (taskId, offset?, tailLines?), task_stop (taskId), spawn_subagent (task, name?, isolation?, model?), task_board (action, ...), git_pr (title, body?, baseBranch?, draft?, localCommitOnly? — requires human confirmation). Pass action-specific fields in params.',
        parameters: {
            type: 'OBJECT',
            properties: {
                sessionId: { type: 'STRING', description: 'Active coding sessionId (optional for task_status/task_logs/task_stop/task_board).' },
                action: {
                    type: 'STRING',
                    description: `Specialized coding action: ${CODE_INSPECT_ACTIONS.join(', ')}.`,
                },
                params: {
                    type: 'OBJECT',
                    description: 'Action-specific arguments (e.g. { path, line, column } for LSP, { query, topK } for localize, { command, args } for exec_bg, { runTests, testCommand } for verify_patch, { title, body, draft } for git_pr).',
                },
            },
            required: ['action'],
        },
    };
}
export function getFullCodingToolDeclarations() {
    return [
        getCodeInspectDeclaration(),
        {
            name: 'code_session_start',
            description: 'Provision an isolated git worktree coding session on a feature branch before inspecting files, editing code, or running tests.',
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
            name: 'code_localize',
            description: 'Heterogeneous repo localization (LocAgent/CoSIL/FeatLens): BM25 + Personalized PageRank (PPR) + RRF over file/class/function/method graphs with import, contains, calls, extends, implements, references, and co_change edges. Supports mode="localize" (default), "search_entity", and "expand_call_graph".',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    query: { type: 'STRING', description: 'Bug description, feature goal, or symbol/file query to localize.' },
                    mode: { type: 'STRING', description: 'Localization mode: "localize" (default BM25+PPR+RRF), "search_entity" (exact/lexical entity lookup), or "expand_call_graph" (k-hop neighborhood traversal).' },
                    seedEntities: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Seed entity IDs, symbol names, or relative file paths for mode="expand_call_graph".' },
                    hops: { type: 'INTEGER', description: 'Traversal depth for mode="expand_call_graph" (1-4, default 2).' },
                    direction: { type: 'STRING', description: 'Edge direction for mode="expand_call_graph": "outgoing", "incoming", or "both" (default).' },
                    edgeKinds: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional edge filter: calls, extends, implements, references, import, contains, co_change.' },
                    kinds: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional entity kind filter for mode="search_entity": file, class, interface, type, enum, function, method, variable.' },
                    maxNodes: { type: 'INTEGER', description: 'Maximum expanded nodes for mode="expand_call_graph" (2-80, default 24).' },
                    pprAlpha: { type: 'NUMBER', description: 'Optional Personalized PageRank restart factor (0.05-0.85, default 0.25).' },
                    includeEntities: { type: 'BOOLEAN', description: 'Include top entity line spans in mode="localize" (default true).' },
                    topK: { type: 'INTEGER', description: 'Maximum ranked files/entities to return (1-20 for localize, 1-40 for search_entity).' },
                    maxFiles: { type: 'INTEGER', description: 'Maximum trackable files indexed in the repo graph (default 250).' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch for optimistic concurrency control.' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_plan',
            description: 'Declare a structured edit plan (target files, invariants, verification commands, optional risks) attached to the coding session before modifying code.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    summary: { type: 'STRING', description: 'Concise summary of the intended change.' },
                    targetFiles: {
                        type: 'ARRAY',
                        items: {
                            type: 'OBJECT',
                            properties: {
                                path: { type: 'STRING', description: 'Relative file path inside the worktree.' },
                                action: { type: 'STRING', description: 'Planned action: "edit", "create", "delete", or "inspect".' },
                                reason: { type: 'STRING', description: 'Short rationale for touching this file.' },
                            },
                            required: ['path'],
                        },
                        description: 'Ordered list of files to inspect or change.',
                    },
                    invariants: {
                        type: 'ARRAY',
                        items: { type: 'STRING' },
                        description: 'Contracts, edge cases, or behaviors that must remain preserved.',
                    },
                    verificationCommands: {
                        type: 'ARRAY',
                        items: { type: 'STRING' },
                        description: 'Commands or checks to run after editing (e.g. unit tests, typecheck).',
                    },
                    risks: {
                        type: 'ARRAY',
                        items: { type: 'STRING' },
                        description: 'Optional risks or rollback considerations.',
                    },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch for optimistic concurrency control.' },
                },
                required: ['sessionId', 'summary', 'targetFiles'],
            },
        },
        {
            name: 'code_spawn_subagent',
            description: 'Spawn an isolated file-configured subagent (.agents/*.md or .claude/agents/*.md) with its own clean context window, scoped tool allowlist, model tier (fast/balanced/frontier), and optional isolated git worktree. Returns only a compact structured summary (status, findings, changedFiles, branch, verification, confidence).',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active parent coding sessionId.' },
                    name: { type: 'STRING', description: 'Subagent definition name discovered in .agents/ or .claude/agents/ (optional for ad-hoc exploration).' },
                    task: { type: 'STRING', description: 'Focused task prompt for the isolated subagent.' },
                    isolation: { type: 'STRING', description: 'Optional override: "worktree" (isolated child branch/worktree) or "shared".' },
                    model: { type: 'STRING', description: 'Optional model tier override: "fast", "balanced", or "frontier".' },
                    maxRounds: { type: 'INTEGER', description: 'Optional round cap (1-20).' },
                    acquireLeasePath: { type: 'STRING', description: 'Optional relative path to lock with a STORM advisory write lease before running.' },
                    acquireLeaseSymbol: { type: 'STRING', description: 'Optional exported symbol name for the advisory write lease.' },
                },
                required: ['sessionId', 'task'],
            },
        },
        {
            name: 'code_task_board',
            description: 'Coordinate parallel subagents via the persistent Team Task Board DAG, Airlock provenance quarantine, direct mailbox, and STORM advisory write-time leases.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    action: {
                        type: 'STRING',
                        description: 'One of: "list", "create", "claim", "start", "release", "complete", "reopen", "quarantine", "send_message", "list_leases", "acquire_lease", "release_lease".',
                    },
                    taskId: { type: 'STRING', description: 'Task ID for claim/start/release/complete/reopen/quarantine actions.' },
                    title: { type: 'STRING', description: 'Task title (required for create).' },
                    description: { type: 'STRING', description: 'Task details or message body.' },
                    priority: { type: 'STRING', description: 'Task priority: "low", "normal", or "high".' },
                    blockedBy: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Upstream task IDs that must complete first (cycle-checked).' },
                    provenanceId: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional upstream provenance IDs for Airlock taint tracking.' },
                    tags: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional task tags.' },
                    agentName: { type: 'STRING', description: 'Actor/worker identifier (default "coordinator").' },
                    to: { type: 'STRING', description: 'Recipient agent for send_message (default "broadcast").' },
                    reason: { type: 'STRING', description: 'Reason for quarantine or lease.' },
                    path: { type: 'STRING', description: 'Relative file path for acquire_lease/release_lease.' },
                    symbol: { type: 'STRING', description: 'Optional exported symbol for acquire_lease/release_lease.' },
                    leaseId: { type: 'STRING', description: 'Optional lease ID for release_lease.' },
                    ttlMs: { type: 'INTEGER', description: 'Optional lease TTL in milliseconds (default 600000).' },
                    flagged: { type: 'BOOLEAN', description: 'When true on send_message, quarantines output in Airlock.' },
                },
                required: ['action'],
            },
        },
        {
            name: 'code_glob',
            description: 'Find files matching a glob pattern (e.g. "**/*.ts", "src/**/*.mjs") inside the active coding worktree.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    pattern: { type: 'STRING', description: 'Glob pattern (defaults to "**/*").' },
                    dirPath: { type: 'STRING', description: 'Optional relative subdirectory inside worktree.' },
                    maxResults: { type: 'INTEGER', description: 'Maximum file results to return (default 120).' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_grep',
            description: 'Search source code inside the coding worktree. Defaults to compact file-path list + hit counts; set includeSnippets=true to expand matching lines.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    pattern: { type: 'STRING', description: 'Regex or literal search pattern.' },
                    glob: { type: 'STRING', description: 'Optional file glob filter (e.g. "*.ts").' },
                    caseInsensitive: { type: 'BOOLEAN', description: 'Perform case-insensitive search (default false).' },
                    includeSnippets: { type: 'BOOLEAN', description: 'Expand matching line snippets (default false).' },
                    contextLines: { type: 'INTEGER', description: 'Context lines before/after each match (0-3).' },
                    maxResults: { type: 'INTEGER', description: 'Maximum matches to return (default 60).' },
                },
                required: ['sessionId', 'pattern'],
            },
        },
        {
            name: 'code_read_file',
            description: 'Read a line-numbered file slice inside the coding worktree before editing.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative file path inside the worktree.' },
                    startLine: { type: 'INTEGER', description: '1-based start line (default 1).' },
                    endLine: { type: 'INTEGER', description: '1-based inclusive end line (optional).' },
                },
                required: ['sessionId', 'path'],
            },
        },
        {
            name: 'code_write_file',
            description: 'Create or completely overwrite a file inside the isolated coding worktree (automatically snapshotted for rollback).',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative file path inside the worktree.' },
                    content: { type: 'STRING', description: 'Full UTF-8 file content to write.' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch from last read for optimistic concurrency control.' },
                },
                required: ['sessionId', 'path', 'content'],
            },
        },
        {
            name: 'code_edit_file',
            description: 'Surgically replace an exact (or whitespace-drifted unique) substring or a JS/TS symbol block inside the coding worktree with pre-commit syntax gating and minimal-edit checks.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative file path inside the worktree.' },
                    symbol: { type: 'STRING', description: 'Optional JS/TS symbol target (e.g. "replace function routeRequest") instead of oldText.' },
                    oldText: { type: 'STRING', description: 'Exact existing text to replace (omit when using symbol).' },
                    newText: { type: 'STRING', description: 'Replacement text.' },
                    replaceAll: { type: 'BOOLEAN', description: 'Replace all occurrences instead of requiring unique match (default false).' },
                    allowWhitespaceFallback: { type: 'BOOLEAN', description: 'Allow unique whitespace-normalized line-block fallback if exact match misses (default true).' },
                    syntaxGate: { type: 'BOOLEAN', description: 'Run fast static syntax check before writing to disk (default true).' },
                    enforceMinimalEdit: { type: 'BOOLEAN', description: 'Reject edits exceeding minimal-edit churn threshold on files >=20 lines (default false).' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch from last read for optimistic concurrency control.' },
                },
                required: ['sessionId', 'path', 'newText'],
            },
        },
        {
            name: 'code_apply_patch',
            description: 'Atomically apply a multi-file Codex patch (`*** Begin Patch`) or unified diff (`--- a/... +++ b/...`) inside the coding worktree with pre-commit syntax gating and minimal-edit telemetry.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    patch: { type: 'STRING', description: 'Patch text in Codex *** Begin Patch format or standard unified diff format.' },
                    skipDeletes: { type: 'BOOLEAN', description: 'Skip file deletion ops (default false).' },
                    dryRun: { type: 'BOOLEAN', description: 'Validate patch atomically without writing files (default false).' },
                    syntaxGate: { type: 'BOOLEAN', description: 'Run fast static syntax check on all staged files before committing (default true).' },
                    enforceMinimalEdit: { type: 'BOOLEAN', description: 'Reject updates exceeding minimal-edit churn threshold (default false).' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch from last read for optimistic concurrency control.' },
                },
                required: ['sessionId', 'patch'],
            },
        },
        {
            name: 'code_exec',
            description: 'Run an allowlisted command inside an active isolated git worktree coding session (e.g. git, node, npm, npx, tsx, tsc, pytest).',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId returned by code_session_start.' },
                    command: { type: 'STRING', description: 'Command binary to execute (e.g. git, node, npm, npx, tsc, pytest).' },
                    args: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Command arguments.' },
                    cwd: { type: 'STRING', description: 'Optional relative subdirectory inside the worktree.' },
                    timeoutMs: { type: 'INTEGER', description: 'Optional timeout in milliseconds.' },
                },
                required: ['sessionId', 'command'],
            },
        },
        {
            name: 'code_exec_bg',
            description: 'Start a non-blocking background command inside an active isolated git worktree coding session (e.g. long builds, full test suites, or dev checks). Returns immediately with a taskId backed by server-jobs and WebSocket log streaming, and auto-wakes the coordinator on completion.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId returned by code_session_start.' },
                    command: { type: 'STRING', description: 'Allowlisted command binary to execute (e.g. git, node, npm, npx, tsc, pytest).' },
                    args: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Command arguments.' },
                    cwd: { type: 'STRING', description: 'Optional relative subdirectory inside the worktree.' },
                    timeoutMs: { type: 'INTEGER', description: 'Optional timeout in milliseconds (1000-1800000, default 120000).' },
                    label: { type: 'STRING', description: 'Short human-readable label for the background task.' },
                    wakeOnComplete: { type: 'BOOLEAN', description: 'Whether to auto-wake the coordinator when the task finishes (default true).' },
                },
                required: ['sessionId', 'command'],
            },
        },
        {
            name: 'code_task_status',
            description: 'Check the status of a specific background task (by taskId) or list background tasks for the workspace/session.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    taskId: { type: 'STRING', description: 'Optional specific background taskId to inspect.' },
                    sessionId: { type: 'STRING', description: 'Optional coding sessionId filter when listing tasks.' },
                    status: { type: 'STRING', description: 'Optional status filter: "running", "done", "error", or "cancelled".' },
                },
                required: [],
            },
        },
        {
            name: 'code_task_logs',
            description: 'Fetch scrubbed stdout/stderr log output from a background task, supporting incremental offset polling or tailing.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    taskId: { type: 'STRING', description: 'Background taskId returned by code_exec_bg.' },
                    offset: { type: 'INTEGER', description: 'Optional character offset for incremental log reads.' },
                    tailLines: { type: 'INTEGER', description: 'Optional number of trailing lines to return.' },
                    maxChars: { type: 'INTEGER', description: 'Optional max characters returned (default 8000).' },
                    stream: { type: 'STRING', description: 'Optional stream filter: "all", "stdout", or "stderr" (default "all").' },
                },
                required: ['taskId'],
            },
        },
        {
            name: 'code_task_stop',
            description: 'Stop/cancel a running background task belonging to the current workspace and terminate its child process.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    taskId: { type: 'STRING', description: 'Running background taskId to cancel.' },
                    reason: { type: 'STRING', description: 'Optional cancellation reason.' },
                },
                required: ['taskId'],
            },
        },
        {
            name: 'code_diagnostics',
            description: 'Run TypeScript (`tsc --noEmit`), JS (`node --check`), Python (`py_compile`), and JSON diagnostics inside the coding worktree.',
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
            name: 'code_verify_patch',
            description: 'Run independent patch verification (RETRACE + Aspect Verifiers + SWEPatchTest/SWE-ABS): deterministic syntax/tsc diagnostics, targeted tests, optional Red->Green reproduction check (reproTestCommand), coverage-sliced hunk mutation testing (runMutationCheck), security audit, UI boundary probe, blind backward intent reconstruction, and parallel Aspect Verifiers.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    originalRequest: { type: 'STRING', description: 'The actual user request to reconcile against the blind reconstructed intent.' },
                    runTests: { type: 'BOOLEAN', description: 'Whether to run targeted unit/integration tests.' },
                    testCommand: { type: 'STRING', description: 'Optional allowlisted test command (defaults to "npm test").' },
                    reproTestCommand: { type: 'STRING', description: 'Optional reproduction test command executed red on base commit and green on patched worktree (SWEPatchTest JVR).' },
                    runMutationCheck: { type: 'BOOLEAN', description: 'Generate and run coverage-sliced mutants on changed hunks to expose weak/vacuous tests (SWE-ABS).' },
                    maxMutants: { type: 'INTEGER', description: 'Maximum hunk mutants to execute (1-20, default 6).' },
                    minMutationKillScore: { type: 'NUMBER', description: 'Minimum mutation kill ratio required to pass (0-1, default 0.7).' },
                    strictMutationGate: { type: 'BOOLEAN', description: 'Treat low mutation kill score as a hard blocker instead of a warning.' },
                    devServerUrl: { type: 'STRING', description: 'Optional localhost dev server URL for UI boundary probing.' },
                    needsVisualConfirmation: { type: 'BOOLEAN', description: 'Request visual screenshot confirmation during UI boundary probe.' },
                    skipBlindVerification: { type: 'BOOLEAN', description: 'Run only deterministic gates without blind LLM RETRACE checks.' },
                    autoPruneResidue: { type: 'BOOLEAN', description: 'Run DRA auto-revert of debug/formatting residue before verification.' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_prune_residue',
            description: 'Run Delta Residue Attribution (DRA) on the worktree diff: group hunks by file/function, flag leftover debug code, speculative fallbacks, and unrelated refactors, and optionally auto-revert selected hunks (creating a DeltaBox checkpoint first) and re-run tests.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    originalRequest: { type: 'STRING', description: 'Optional user request text for scope/keyword attribution.' },
                    targetFiles: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional list of intended target file paths.' },
                    allowedSymbols: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional list of intended function/symbol scopes.' },
                    autoRevert: { type: 'BOOLEAN', description: 'When true, revert recommended residue hunks (or revertHunkIds if provided).' },
                    revertHunkIds: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional explicit hunkId list to revert safely.' },
                    runTests: { type: 'BOOLEAN', description: 'Re-run targeted tests after reverting residue hunks.' },
                    testCommand: { type: 'STRING', description: 'Optional allowlisted test command (defaults to "npm test").' },
                },
                required: ['sessionId'],
            },
        },
        {
            name: 'code_ultracode_scale',
            description: 'Run High-Effort Test-Time Scaling (ultracode mode): spawn K (2-5) parallel candidate git worktrees from the same commit with diverse localization/approach hints, run deterministic verification + DRA on each, compress trajectories, select the winner via Recursive Tournament Voting (RTV), optionally branch Round 2+ candidates from intermediate DeltaBox checkpoints (SWE-Replay), merge compatible non-overlapping hunks across candidates (ELITE Explore-then-Integrate), and optionally run a Parallel-Distill-Refine (PDR) follow-up round.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active parent coding sessionId.' },
                    originalRequest: { type: 'STRING', description: 'Task or bug description to solve across candidate worktrees.' },
                    k: { type: 'INTEGER', description: 'Number of parallel candidate worktrees (2-5, defaults to 3).' },
                    maxRounds: { type: 'INTEGER', description: 'Max PDR rounds (1-3, defaults to 2).' },
                    localizedFiles: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional ranked localized files rotated across candidates.' },
                    runTests: { type: 'BOOLEAN', description: 'Whether to run tests in each candidate worktree.' },
                    testCommand: { type: 'STRING', description: 'Optional allowlisted test command (defaults to "npm test").' },
                    autoCleanupLosers: { type: 'BOOLEAN', description: 'Clean up losing candidate worktrees after RTV selection (defaults to true).' },
                    promoteWinnerToParent: { type: 'BOOLEAN', description: 'Merge the RTV winning candidate branch into the parent session worktree when verified.' },
                    enableReplayBranching: { type: 'BOOLEAN', description: 'Enable SWE-Replay intermediate DeltaBox checkpoint branching for Round 2+ candidates (defaults to true).' },
                    enableEliteMerge: { type: 'BOOLEAN', description: 'Enable ELITE Explore-then-Integrate merging of compatible non-overlapping candidate hunks (defaults to true).' },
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
            name: 'code_rollback',
            description: 'Roll back a file in the coding worktree to its base snapshot or a specific FeAVL revision number.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative file path to restore.' },
                    version: { type: 'STRING', description: 'Revision identifier (e.g. "base" or numeric version). Defaults to "base".' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional monotonic worktreeEpoch from last read for optimistic concurrency control.' },
                },
                required: ['sessionId', 'path'],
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
        {
            name: 'code_lsp_hover',
            description: 'Inspect TypeScript LSP type signature and documentation at a 1-based line/column inside the coding worktree.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative JS/TS file path inside the worktree.' },
                    line: { type: 'INTEGER', description: '1-based line number.' },
                    column: { type: 'INTEGER', description: '1-based column number.' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional worktreeEpoch guard to fail closed on stale reads.' },
                },
                required: ['sessionId', 'path', 'line', 'column'],
            },
        },
        {
            name: 'code_lsp_definition',
            description: 'Jump to the TypeScript LSP symbol definition location inside the coding worktree.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative JS/TS file path inside the worktree.' },
                    line: { type: 'INTEGER', description: '1-based line number.' },
                    column: { type: 'INTEGER', description: '1-based column number.' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional worktreeEpoch guard to fail closed on stale reads.' },
                },
                required: ['sessionId', 'path', 'line', 'column'],
            },
        },
        {
            name: 'code_lsp_references',
            description: 'Find all TypeScript LSP references to a symbol inside the coding worktree.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative JS/TS file path inside the worktree.' },
                    line: { type: 'INTEGER', description: '1-based line number.' },
                    column: { type: 'INTEGER', description: '1-based column number.' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional worktreeEpoch guard to fail closed on stale reads.' },
                },
                required: ['sessionId', 'path', 'line', 'column'],
            },
        },
        {
            name: 'code_lsp_symbols',
            description: 'List structured document symbols (functions, classes, variables, methods) via TypeScript LSP.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative JS/TS file path inside the worktree.' },
                    expectedEpoch: { type: 'INTEGER', description: 'Optional worktreeEpoch guard to fail closed on stale reads.' },
                },
                required: ['sessionId', 'path'],
            },
        },
        {
            name: 'code_lsp_rename',
            description: 'Preview or atomically rename a symbol across TypeScript/JavaScript files via LSP.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    sessionId: { type: 'STRING', description: 'Active coding sessionId.' },
                    path: { type: 'STRING', description: 'Relative JS/TS file path inside the worktree.' },
                    line: { type: 'INTEGER', description: '1-based line number.' },
                    column: { type: 'INTEGER', description: '1-based column number.' },
                    newName: { type: 'STRING', description: 'New valid identifier name.' },
                    dryRun: { type: 'BOOLEAN', description: 'Preview affected files/locations without writing (default true).' },
                },
                required: ['sessionId', 'path', 'line', 'column', 'newName'],
            },
        },
    ];
}
/**
 * Returns coding tool declarations for the LLM.
 * Defaults to the lean 10-tool core surface (`core`) to maximize tool-selection
 * accuracy and cut per-turn schema tokens; pass `{ surface: 'full' }` only when
 * explicit legacy individual schemas are required.
 */
export function getCodingToolDeclarations(opts = {}) {
    const all = getFullCodingToolDeclarations();
    if (opts?.surface === 'full')
        return all;
    return all.filter(decl => CORE_CODING_TOOL_NAMES.has(decl.name));
}
export function splitCodingShellCommand(rawCommandLine = '') {
    const input = String(rawCommandLine || '').trim();
    if (!input)
        return { command: '', args: [] };
    const tokens = [];
    let current = '';
    let quote = '';
    let escaping = false;
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (escaping) {
            current += ch;
            escaping = false;
            continue;
        }
        if (ch === '\\' && quote !== "'") {
            escaping = true;
            continue;
        }
        if (quote) {
            if (ch === quote) {
                quote = '';
            }
            else {
                current += ch;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (/\s/.test(ch)) {
            if (current) {
                tokens.push(current);
                current = '';
            }
            continue;
        }
        current += ch;
    }
    if (escaping)
        current += '\\';
    if (current)
        tokens.push(current);
    return {
        command: tokens[0] || '',
        args: tokens.slice(1),
    };
}
export function parseUnifiedDiffFiles(patchText = '') {
    const raw = String(patchText || '').replace(/\r\n/g, '\n');
    if (!raw.trim())
        return [];
    const blocks = [];
    let cur = null;
    for (const line of raw.split('\n')) {
        if (line.startsWith('diff --git ')) {
            if (cur)
                blocks.push(cur);
            const m = line.match(/^diff --git\s+a\/(.+?)\s+b\/(.+)$/);
            const filePath = m ? m[2] : line.slice('diff --git '.length).trim();
            cur = { filePath, header: line, lines: [] };
            continue;
        }
        if (!cur && (line.startsWith('--- ') || line.startsWith('@@ '))) {
            cur = { filePath: 'patch', header: 'patch', lines: [] };
        }
        if (!cur)
            continue;
        if (line.startsWith('+++ b/') && cur.filePath === 'patch') {
            cur.filePath = line.slice(6).trim();
        }
        if (line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file') || line.startsWith('--- ') || line.startsWith('+++ ')) {
            continue;
        }
        if (line.startsWith('@@')) {
            cur.lines.push({ kind: 'hunk', text: line });
        }
        else if (line.startsWith('+')) {
            cur.lines.push({ kind: 'add', text: line });
        }
        else if (line.startsWith('-')) {
            cur.lines.push({ kind: 'del', text: line });
        }
        else if (line !== '') {
            cur.lines.push({ kind: 'ctx', text: line });
        }
    }
    if (cur)
        blocks.push(cur);
    return blocks;
}
const CODE_ONLY_SLASH_COMMANDS = new Set([
    'code',
    'diff',
    'test',
    'review',
    'ship',
    'security',
    'stack',
    'pr',
    'branch',
    'lsp',
    'goal',
    'hooks',
    'skills',
    'skill-doctor',
    'team',
    'plan',
    'diagnostics',
    'rollback',
    'rewind',
    'patch',
    'verify',
    'dra',
    'ultracode',
    'sandbox',
]);
export function isCodeOnlySlashCommand(cmd = '') {
    return CODE_ONLY_SLASH_COMMANDS.has(String(cmd || '').trim().replace(/^\/+/, '').toLowerCase());
}
export function isToolAllowedInPlanMode(name = '', mcpAccessLevel, args) {
    const clean = String(name || '').trim();
    if (!clean)
        return false;
    if (clean === 'code_inspect') {
        if (!args || typeof args !== 'object' || !args.action) {
            return true;
        }
        const resolved = resolveCodeInspectDispatch(args);
        if (!resolved.ok)
            return false;
        if ((resolved.targetToolName === 'code_lsp_rename' ||
            resolved.targetToolName === 'code_prune_residue' ||
            resolved.targetToolName === 'code_task_board') &&
            resolved.isReadOnly) {
            return true;
        }
        return isToolAllowedInPlanMode(resolved.targetToolName, undefined, resolved.targetArgs);
    }
    if (CODING_READ_TOOL_NAMES.has(clean) || clean === 'code_plan')
        return true;
    if (isCodingTool(clean))
        return false;
    if (mcpAccessLevel) {
        return String(mcpAccessLevel).toLowerCase() === 'read' || String(mcpAccessLevel).toLowerCase() === 'readonly';
    }
    return !/(?:_write_|_edit_|_delete_|_send_|_create_|_update_|_post_|_patch_|_exec$|_apply_patch$|_rollback$|_rename$|_git_pr$)/i.test(clean);
}
export function filterToolsForPlanMode(declarations = [], mcpLookup) {
    const list = Array.isArray(declarations) ? declarations : [];
    return list.filter(decl => {
        const name = String(decl?.name || '').trim();
        if (!name)
            return false;
        const entry = mcpLookup instanceof Map
            ? mcpLookup.get(name)
            : mcpLookup && typeof mcpLookup === 'object'
                ? mcpLookup[name]
                : null;
        return isToolAllowedInPlanMode(name, entry?.accessLevel);
    });
}
export function filterToolsForAutonomousAllowlist(declarations = [], allowlist) {
    const list = Array.isArray(declarations) ? declarations : [];
    if (!allowlist)
        return list;
    const normalized = allowlist instanceof Set
        ? new Set(Array.from(allowlist).map(n => String(n || '').trim()).filter(Boolean))
        : new Set((Array.isArray(allowlist) ? allowlist : [])
            .map(n => String(n || '').trim())
            .filter(Boolean));
    if (normalized.size === 0)
        return list;
    const hasAnyFoldedAllowlisted = Array.from(normalized).some(n => EXTENDED_CODING_TOOL_NAMES.has(n));
    return list.filter(decl => {
        const name = String(decl?.name || '').trim();
        if (!name)
            return false;
        // Enforce the coding allowlist strictly on code_* tools while keeping non-code tools (e.g. ptc_exec, KB, MCP).
        if (!isCodingTool(name))
            return true;
        if (name === 'code_inspect' && hasAnyFoldedAllowlisted)
            return true;
        return normalized.has(name);
    });
}
export function parsePlanDraftFromResponse(text = '') {
    const raw = String(text || '');
    if (!raw.trim())
        return { cleanText: '', plans: [] };
    const plans = [];
    let idx = 0;
    const cleanText = raw
        .replace(/<(?:kb-)?plan(?:\s+title="([^"]*)")?>([\s\S]*?)<\/(?:kb-)?plan>/gi, (_full, title, body) => {
        const id = `plan-${idx++}`;
        plans.push({
            id,
            title: String(title || 'Proposed Implementation Plan').trim(),
            body: String(body || '').trim(),
        });
        return '';
    })
        .trim();
    return { cleanText, plans };
}
//# sourceMappingURL=coding-session.js.map