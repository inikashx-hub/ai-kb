/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
export const CODING_TOOL_NAMES = new Set([
    'code_session_start',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_exec',
    'code_diagnostics',
    'code_diff',
    'code_rollback',
    'code_git_pr',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
    'code_lsp_rename',
]);
export const CODING_READ_TOOL_NAMES = new Set([
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_diagnostics',
    'code_diff',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
]);
// Creating & pushing a remote Pull Request requires explicit human HITL confirmation.
export const CODING_WRITE_TOOL_NAMES = new Set([
    'code_git_pr',
]);
export function isCodingTool(name = '') {
    return CODING_TOOL_NAMES.has(String(name || '').trim());
}
export function isCodingReadTool(name = '') {
    return CODING_READ_TOOL_NAMES.has(String(name || '').trim());
}
/**
 * Pure glob matcher supporting `*`, `**`, `?`, and brace `{a,b}` patterns over forward-slash relative paths.
 */
export function matchCodingGlob(relPath = '', pattern = '') {
    const cleanPath = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const rawPattern = String(pattern || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rawPattern || rawPattern === '*' || rawPattern === '**' || rawPattern === '**/*')
        return true;
    if (!cleanPath)
        return false;
    const expandBraces = (pat) => {
        const m = pat.match(/\{([^{}]+)\}/);
        if (!m)
            return [pat];
        const parts = m[1].split(',').map(s => s.trim()).filter(Boolean);
        const out = [];
        for (const p of parts) {
            out.push(...expandBraces(pat.slice(0, m.index) + p + pat.slice(m.index + m[0].length)));
        }
        return out;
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
    for (const v of variants) {
        if (toRegex(v).test(cleanPath))
            return true;
        // Also match basename when pattern contains no slash (e.g. "*.ts")
        if (!v.includes('/')) {
            const base = cleanPath.split('/').pop() || cleanPath;
            if (toRegex(v).test(base))
                return true;
        }
    }
    return false;
}
function stripDiffPrefix(p = '') {
    return String(p || '')
        .trim()
        .replace(/^[ab]\//, '')
        .replace(/^\/+/, '');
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
    const hasCodexMarkers = lines.some(l => l.startsWith('*** Begin Patch') || l.startsWith('*** Update File:') || l.startsWith('*** Add File:') || l.startsWith('*** Delete File:'));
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
            const insertAt = Math.min(lines.length, hunk.oldStart ? Math.max(0, hunk.oldStart - 1) : lines.length);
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
        if (foundIdx === -1 && searchCursor > 0) {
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
    const out = lines.join('\n') + (lines.length && (hadTrailingNewline || normalized === '') ? '\n' : '');
    return { ok: true, text: out };
}
export function getCodingToolDeclarations() {
    return [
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
//# sourceMappingURL=coding-session.js.map