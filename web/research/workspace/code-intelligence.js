const UNSAFE_SHELL_CMDS = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'cmd', 'cmd.exe', 'powershell', 'pwsh', 'eval']);
export function parseLspConfigJson(rawJson, sourcePath = '.lsp.json') {
    const raw = String(rawJson || '').trim();
    if (!raw) {
        return { ok: true, sourcePath, servers: [], rejected: [], errors: [] };
    }
    try {
        const parsed = JSON.parse(raw);
        const entries = Array.isArray(parsed?.servers)
            ? parsed.servers
            : parsed && typeof parsed === 'object'
                ? Object.entries(parsed).map(([id, cfg]) => ({ id, ...(cfg || {}) }))
                : [];
        const servers = [];
        const rejected = [];
        for (const s of entries) {
            if (!s || typeof s !== 'object' || (!s.command && !s.language))
                continue;
            const id = String(s.id || s.language || 'lsp');
            const command = String(s.command || '').trim();
            const baseCmd = command.split(/[\\/]/).pop()?.toLowerCase() || '';
            if (UNSAFE_SHELL_CMDS.has(baseCmd)) {
                rejected.push({ id, command, reason: `Unsafe shell command "${command}" is not permitted for LSP servers.` });
                continue;
            }
            servers.push({
                id,
                language: String(s.language || s.id || ''),
                command,
                args: Array.isArray(s.args) ? s.args.map(String) : [],
                extensions: Array.isArray(s.extensions) ? s.extensions.map((e) => String(e).toLowerCase()) : [],
            });
        }
        return { ok: true, sourcePath, servers, rejected, errors: [] };
    }
    catch (err) {
        return { ok: false, sourcePath, servers: [], rejected: [], errors: [String(err?.message || 'Invalid JSON')] };
    }
}
export function getLspServerForPath(cfg, relPath) {
    const servers = Array.isArray(cfg?.servers) ? cfg.servers : [];
    const lower = String(relPath || '').toLowerCase();
    const dot = lower.lastIndexOf('.');
    const ext = dot >= 0 ? lower.slice(dot) : '';
    return (servers.find((s) => Array.isArray(s?.extensions) && s.extensions.includes(ext)) ||
        null);
}
const LSP_SYMBOL_KINDS = {
    1: 'file', 2: 'module', 3: 'namespace', 4: 'package', 5: 'class', 6: 'method',
    7: 'property', 8: 'field', 9: 'constructor', 10: 'enum', 11: 'interface',
    12: 'function', 13: 'variable', 14: 'constant', 15: 'string', 16: 'number',
    17: 'boolean', 18: 'array', 19: 'object', 20: 'key', 21: 'null', 22: 'enumMember',
    23: 'struct', 24: 'event', 25: 'operator', 26: 'typeParameter',
};
export function formatLspSymbolKind(kind) {
    if (typeof kind === 'string')
        return kind;
    return LSP_SYMBOL_KINDS[Number(kind)] || 'symbol';
}
export function lineColFromOffset(text, offset) {
    const src = String(text || '');
    const clamped = Math.max(0, Math.min(src.length, Number(offset) || 0));
    const slice = src.slice(0, clamped);
    const lines = slice.split('\n');
    return { line: lines.length, col: lines[lines.length - 1].length + 1 };
}
export function offsetFromLineCol(text, line, col = 1) {
    const src = String(text || '');
    const targetLine = Math.max(1, Number(line) || 1);
    const targetCol = Math.max(1, Number(col) || 1);
    const lines = src.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(targetLine - 1, lines.length); i++) {
        offset += lines[i].length + 1;
    }
    const lineLen = lines[targetLine - 1]?.length || 0;
    return Math.min(src.length, offset + Math.min(targetCol - 1, lineLen));
}
export function computeRenamePreviewSummary(locations = [], oldName = 'symbol', newName = 'newSymbol') {
    const list = Array.isArray(locations) ? locations : [];
    const files = new Set(list.map(l => String(l?.path || l?.file || '')).filter(Boolean));
    return {
        oldName,
        newName,
        totalEdits: list.length,
        fileCount: files.size,
        files: Array.from(files),
        summary: `Rename "${oldName}" -> "${newName}": ${list.length} occurrence(s) across ${files.size} file(s).`,
    };
}
export function parseLoopIntervalMs(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s)
        return 0;
    const m = s.match(/^(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|m|min|mins|h|hr|hrs)?$/);
    if (!m)
        return 0;
    const n = Number(m[1]);
    const unit = m[2] || 's';
    if (!Number.isFinite(n) || n <= 0)
        return 0;
    if (unit === 'ms')
        return Math.round(n);
    if (unit.startsWith('h'))
        return Math.round(n * 3_600_000);
    if (unit.startsWith('m'))
        return Math.round(n * 60_000);
    return Math.round(n * 1000);
}
export function parseGoalCommandArg(rawArg) {
    const raw = String(rawArg || '').trim() || 'diagnostics';
    let mode = 'diagnostics';
    let condition = raw;
    let maxIterations = 5;
    let intervalMs = 0;
    const maxMatch = condition.match(/--max(?:=|\s+)(\d+)/i);
    if (maxMatch) {
        maxIterations = Math.max(1, Math.min(20, Number(maxMatch[1])));
        condition = condition.replace(maxMatch[0], '').trim();
    }
    const everyMatch = condition.match(/--every(?:=|\s+)(\S+)/i);
    if (everyMatch) {
        intervalMs = parseLoopIntervalMs(everyMatch[1]);
        condition = condition.replace(everyMatch[0], '').trim();
    }
    if (/^(?:diag|diagnostics|tsc|types)$/i.test(condition)) {
        mode = 'diagnostics';
        condition = 'diagnostics';
    }
    else if (/^(?:cmd:|npm |node |npx |pnpm |yarn |python |pytest |go |cargo )/.test(condition)) {
        mode = 'command';
        condition = condition.replace(/^cmd:\s*/i, '');
    }
    else {
        mode = 'prompt';
    }
    return { mode, condition, maxIterations, intervalMs };
}
export function evaluateGoalExitCondition(input) {
    const iter = Number(input.iteration || 0);
    const maxIter = Math.max(1, Number(input.maxIterations || 5));
    if (input.mode === 'diagnostics' && Number(input.errorCount) === 0) {
        return { done: true, green: true, reason: 'Zero diagnostics errors.' };
    }
    if (input.mode === 'command' && Number(input.exitCode) === 0) {
        return { done: true, green: true, reason: 'Command exited with code 0.' };
    }
    if (iter >= maxIter) {
        return { done: true, green: false, reason: `Reached max iterations (${maxIter}).` };
    }
    return { done: false, green: false, reason: '' };
}
const SECURITY_PATTERNS = [
    { id: 'secret-key', severity: 'critical', regex: /(?:AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})/, message: 'Possible hardcoded API key or token.' },
    { id: 'eval-usage', severity: 'high', regex: /\beval\s*\(/, message: 'Dynamic eval() call detected.' },
    { id: 'inner-html', severity: 'medium', regex: /\.innerHTML\s*=/, message: 'Direct innerHTML assignment; verify escaping.' },
];
export function runStaticSecurityAudit(files = [], opts = {}) {
    const findings = [];
    for (const f of Array.isArray(files) ? files : []) {
        const content = String(f?.content || '');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            for (const pat of SECURITY_PATTERNS) {
                if (pat.regex.test(lines[i])) {
                    findings.push({
                        ruleId: pat.id,
                        severity: pat.severity,
                        path: String(f.path || ''),
                        line: i + 1,
                        message: pat.message,
                    });
                }
            }
        }
    }
    const counts = {
        critical: findings.filter(x => x.severity === 'critical').length,
        high: findings.filter(x => x.severity === 'high').length,
        medium: findings.filter(x => x.severity === 'medium').length,
        low: findings.filter(x => x.severity === 'low').length,
    };
    const passed = counts.critical === 0 && counts.high === 0;
    return {
        ok: true,
        scope: String(opts.scope || 'repo'),
        passed,
        findings,
        counts,
        highCount: counts.high,
        mediumCount: counts.medium,
        lowCount: counts.low,
        summary: passed
            ? `Security audit passed (${findings.length} advisory item(s)).`
            : `Security audit flagged ${counts.critical} critical, ${counts.high} high-severity issue(s).`,
    };
}
export function buildInlineReviewComment(input) {
    const pathStr = String(input.path || '').trim();
    const bodyStr = String(input.body || '').trim();
    if (!pathStr || !bodyStr) {
        return { ok: false, error: 'Review comment requires both path and body.', comment: null };
    }
    const comment = {
        id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        path: pathStr,
        line: Math.max(1, Number(input.line || 1)),
        severity: String(input.severity || 'info'),
        body: bodyStr,
        layerSha: String(input.layerSha || ''),
        author: String(input.author || 'reviewer'),
        createdAt: new Date().toISOString(),
    };
    return { ok: true, comment, error: '' };
}
export function buildShipChecklistSummary(input = {}) {
    const errCount = Number(input.errorCount ?? input.diagnostics?.errorCount ?? 0);
    const diagOk = errCount === 0 && input.diagnostics?.ok !== false;
    const secOk = input.securityPassed !== false && input.security?.passed !== false && input.securityAudit?.passed !== false;
    const checks = [
        {
            id: 'diagnostics',
            label: 'Diagnostics clean',
            ok: diagOk,
            status: diagOk ? 'pass' : 'fail',
            detail: `${errCount} error(s)`,
        },
        {
            id: 'security',
            label: 'Security audit passed',
            ok: secOk,
            status: secOk ? 'pass' : 'fail',
            detail: input.security?.summary || input.securityAudit?.summary || (secOk ? 'No blocking issues' : 'Security issues found'),
        },
        {
            id: 'diff',
            label: 'Changes staged/present',
            ok: Number(input.modifiedCount ?? 0) >= 0,
            status: 'pass',
            detail: `${Number(input.modifiedCount ?? 0)} modified file(s)`,
        },
    ];
    if (input.policyReport && typeof input.policyReport === 'object') {
        const pOk = Boolean(input.policyReport.ok);
        checks.push({
            id: 'repo_policy',
            label: 'Repo policies compliant',
            ok: pOk,
            status: pOk ? 'pass' : 'fail',
            detail: String(input.policyReport.summary || (pOk ? 'Policies passed' : 'Policy violations found')),
        });
    }
    const ready = checks.every(c => c.ok);
    return {
        ready,
        readyToShip: ready,
        checks,
        steps: checks,
        passedCount: checks.filter(c => c.ok).length,
        totalCount: checks.length,
        summary: ready ? 'Ready to ship.' : 'Resolve failing checks before shipping.',
    };
}
//# sourceMappingURL=code-intelligence.js.map