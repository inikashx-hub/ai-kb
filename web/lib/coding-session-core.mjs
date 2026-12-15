/**
 * web/lib/coding-session-core.mjs
 *
 * Pure helpers & tool declarations for isolated Git-worktree coding sessions,
 * expanded developer command validation, unified LSP/static diagnostics,
 * git diff summarization, and PR workflow safety.
 */

export const VM_DEV_EXEC_ALLOWED_COMMANDS = new Set([
  'git',
  'npm',
  'pnpm',
  'bun',
  'npx',
  'uv',
  'pytest',
  'tsc',
  'eslint',
  'rg',
  'cargo',
  'go',
  'make',
  'gh',
  'node',
  'python3',
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'pwd',
  'echo',
  'stat',
  'find',
]);

export const DEV_EXEC_BLOCKED_PATTERNS = [
  /[;&|`$<>]/,
  /\$\(/,
  /\bext::/i,
  /core\.sshCommand/i,
  /core\.fsmonitor/i,
  /upload-pack/i,
  /receive-pack/i,
  /--upload-pack/i,
  /\brm\s+-rf\b/i,
];

export const CODING_TOOL_NAMES = new Set([
  'code_session_start',
  'code_exec',
  'code_diagnostics',
  'code_diff',
  'code_git_pr',
]);

export const CODING_WRITE_TOOL_NAMES = new Set([
  'code_git_pr',
]);

export function isCodingTool(name = '') {
  return CODING_TOOL_NAMES.has(String(name || '').trim());
}

export function sanitizeWorktreeSlug(raw = '') {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'task';
}

export function sanitizeWorktreeBranchName(raw = '') {
  const base = String(raw || '').trim().replace(/^refs\/heads\//i, '');
  const stripped = base
    .replace(/[^a-zA-Z0-9/_-]+/g, '-')
    .replace(/\/{2,}/g, '/')
    .replace(/\.\.+/g, '-')
    .replace(/^[-/]+|[-/.]+$/g, '')
    .slice(0, 64);
  if (!stripped) return 'agent/session';
  return stripped.startsWith('agent/') ? stripped : `agent/${stripped}`;
}

export function normalizeCodingRelPath(rawPath = '', { allowEmpty = false } = {}) {
  const raw = String(rawPath ?? '').trim();
  if (!raw) return allowEmpty ? '' : null;
  if (raw.length > 240 || raw.includes('\\') || /[\x00-\x1f\x7f]/.test(raw)) return null;
  if (raw.startsWith('/')) return null;
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) return allowEmpty ? '' : null;
  for (const part of parts) {
    if (part === '.' || part === '..') return null;
    if (part === '.git' || part === '.aikb-worktrees') return null;
    if (!/^[a-zA-Z0-9._@-]{1,100}$/.test(part)) return null;
  }
  return parts.join('/');
}

export function validateCodingCommand(rawCommand = '', rawArgs = [], { cwd = '' } = {}) {
  const command = String(rawCommand || '').trim();
  if (!VM_DEV_EXEC_ALLOWED_COMMANDS.has(command)) {
    return {
      ok: false,
      error: `Command "${command || '(empty)'}" is not in VM_DEV_EXEC_ALLOWED_COMMANDS.`,
    };
  }
  const argList = Array.isArray(rawArgs) ? rawArgs.slice(0, 40) : [];
  const cleanArgs = [];
  for (const rawArg of argList) {
    const s = String(rawArg ?? '');
    if (s.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)) {
      return { ok: false, error: 'Invalid control character or oversized argument in coding command.' };
    }
    if ((s.includes('..') && (s.includes('/') || s.includes('\\'))) || /^\/(etc|proc|sys|dev|var|usr|root|home)\b/i.test(s)) {
      return { ok: false, error: `Path outside worktree rejected: "${s.slice(0, 60)}"` };
    }
    for (const pat of DEV_EXEC_BLOCKED_PATTERNS) {
      if (pat.test(s)) {
        return { ok: false, error: `Blocked unsafe flag or shell operator in argument: "${s.slice(0, 60)}"` };
      }
    }
    cleanArgs.push(s);
  }

  // Block dangerous git remote/push/config escapes via code_exec (PRs must go through HITL-gated code_git_pr)
  if (command === 'git') {
    const sub = String(cleanArgs[0] || '').trim().toLowerCase();
    if (sub === 'push' || sub === 'credential' || sub === 'remote') {
      const joined = cleanArgs.join(' ').toLowerCase();
      if (sub === 'push' || /\badd\b|\bset-url\b/.test(joined)) {
        return {
          ok: false,
          error: 'Direct `git push` or remote URL mutation inside `code_exec` is disabled. Use HITL-gated `code_git_pr` instead.',
        };
      }
    }
    if (cleanArgs.some(a => /https?:\/\/[^@\s]+@/.test(a))) {
      return { ok: false, error: 'Embedded credentials inside git URLs are forbidden.' };
    }
  }

  // Block package registry publishing / credential login inside code_exec
  if (command === 'npm' || command === 'pnpm' || command === 'bun') {
    const sub = String(cleanArgs[0] || '').trim().toLowerCase();
    if (['publish', 'unpublish', 'adduser', 'login', 'logout', 'token', 'owner', 'access'].includes(sub)) {
      return {
        ok: false,
        error: `\`${command} ${sub}\` is disabled inside isolated coding sessions.`,
      };
    }
  }
  if (command === 'gh') {
    const joined = cleanArgs.map(a => a.toLowerCase()).join(' ');
    if (/^(auth|secret|variable)\b|\brepo\s+(delete|archive|rename)\b|\bpr\s+(merge|create)\b/.test(joined)) {
      return {
        ok: false,
        error: 'Use HITL-gated `code_git_pr` for Pull Requests; destructive or auth-mutating `gh` commands are blocked.',
      };
    }
  }
  if (command === 'node') {
    if (cleanArgs.some(a => /^(-e|-p|--eval|--eval=.*|--print|--print=.*)$/i.test(a))) {
      return {
        ok: false,
        error: 'Inline `node -e` / `--eval` execution is disabled in `code_exec`; run a script file or test runner inside the worktree.',
      };
    }
  }
  if (command === 'python3') {
    if (cleanArgs.some(a => /^(-c|--command)$/i.test(a) || /^-c.+/.test(a))) {
      return {
        ok: false,
        error: 'Inline `python3 -c` execution is disabled in `code_exec`; run a script file or `pytest` inside the worktree.',
      };
    }
  }

  const cleanCwd = normalizeCodingRelPath(cwd || '', { allowEmpty: true });
  if (cleanCwd === null) {
    return { ok: false, error: 'Invalid worktree relative cwd.' };
  }

  return {
    ok: true,
    command,
    args: cleanArgs,
    cwd: cleanCwd,
  };
}

export function buildLspJsonRpcFrame(payload) {
  const json = JSON.stringify(payload);
  const bytes = Buffer.byteLength(json, 'utf8');
  return Buffer.from(`Content-Length: ${bytes}\r\n\r\n${json}`, 'utf8');
}

export function createLspStreamParser(onMessage) {
  let buf = Buffer.alloc(0);
  return {
    push(chunk) {
      const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk || ''), 'utf8');
      if (!next.length) return;
      buf = buf.length ? Buffer.concat([buf, next]) : next;

      while (true) {
        const headerEnd = buf.indexOf('\r\n\r\n');
        if (headerEnd < 0) break;
        const headerText = buf.subarray(0, headerEnd).toString('ascii');
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buf = buf.subarray(headerEnd + 4);
          continue;
        }
        const contentLength = Number(match[1]);
        const bodyStart = headerEnd + 4;
        if (!Number.isFinite(contentLength) || contentLength < 0 || contentLength > 16 * 1024 * 1024) {
          buf = Buffer.alloc(0);
          break;
        }
        if (buf.length < bodyStart + contentLength) {
          break;
        }
        const bodySlice = buf.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
        buf = buf.subarray(bodyStart + contentLength);
        try {
          const parsed = JSON.parse(bodySlice);
          onMessage?.(parsed);
        } catch {}
      }
    },
    reset() {
      buf = Buffer.alloc(0);
    },
  };
}

const LSP_SEVERITY_LABELS = {
  1: 'error',
  2: 'warning',
  3: 'info',
  4: 'hint',
};

export function normalizeLspDiagnostics(uriOrPath = '', rawDiagnostics = [], fallbackSource = 'lsp') {
  const arr = Array.isArray(rawDiagnostics) ? rawDiagnostics : [];
  const cleanFile = String(uriOrPath || '')
    .replace(/^file:\/\//i, '')
    .replace(/\\/g, '/');
  return arr.slice(0, 200).map(d => {
    const start = d?.range?.start || {};
    const end = d?.range?.end || start;
    const sevNum = Number(d?.severity || 1);
    return {
      file: cleanFile,
      severity: LSP_SEVERITY_LABELS[sevNum] || 'error',
      line: Math.max(1, Number(start.line ?? 0) + 1),
      column: Math.max(1, Number(start.character ?? 0) + 1),
      endLine: Math.max(1, Number(end.line ?? start.line ?? 0) + 1),
      endColumn: Math.max(1, Number(end.character ?? start.character ?? 0) + 1),
      code: d?.code !== undefined && d?.code !== null ? String(d.code) : '',
      source: String(d?.source || fallbackSource || 'lsp').slice(0, 48),
      message: String(d?.message || '').trim().slice(0, 600),
    };
  });
}

export function parseFallbackCheckDiagnostics(relPath = '', stderrText = '', runtimeName = 'node --check') {
  const raw = String(stderrText || '').trim();
  if (!raw) return [];
  const cleanFile = String(relPath || '').replace(/\\/g, '/');

  if (runtimeName.includes('node')) {
    const lineMatch = raw.match(/:(\d+)\r?\n/);
    const msgLines = raw.split(/\r?\n/).filter(Boolean);
    const errLine = msgLines.find(l => /(?:SyntaxError|ReferenceError|TypeError|Error):/i.test(l)) || msgLines[msgLines.length - 1] || 'Syntax check failed';
    return [{
      file: cleanFile,
      severity: 'error',
      line: lineMatch ? Math.max(1, Number(lineMatch[1])) : 1,
      column: 1,
      endLine: lineMatch ? Math.max(1, Number(lineMatch[1])) : 1,
      endColumn: 1,
      code: 'syntax',
      source: 'node --check',
      message: errLine.slice(0, 500),
    }];
  }

  if (runtimeName.includes('python')) {
    const lineMatch = raw.match(/line\s+(\d+)/i);
    const msgLines = raw.split(/\r?\n/).filter(Boolean);
    const errLine = msgLines[msgLines.length - 1] || 'Python syntax check failed';
    return [{
      file: cleanFile,
      severity: 'error',
      line: lineMatch ? Math.max(1, Number(lineMatch[1])) : 1,
      column: 1,
      endLine: lineMatch ? Math.max(1, Number(lineMatch[1])) : 1,
      endColumn: 1,
      code: 'py_compile',
      source: 'python3 -m py_compile',
      message: errLine.slice(0, 500),
    }];
  }

  return [{
    file: cleanFile,
    severity: 'error',
    line: 1,
    column: 1,
    endLine: 1,
    endColumn: 1,
    code: 'check',
    source: runtimeName,
    message: raw.slice(0, 500),
  }];
}

export function parseGitDiffSummary(diffText = '', statusText = '') {
  const statusLines = String(statusText || '')
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .filter(Boolean);
  const statusMap = new Map();
  for (const line of statusLines) {
    const st = line.slice(0, 2).trim() || 'M';
    const file = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
    if (file) statusMap.set(file, st);
  }

  const files = [];
  const rawDiff = String(diffText || '');
  const sections = rawDiff.split(/^diff --git /m).filter(Boolean);

  for (const sec of sections) {
    const lines = sec.split(/\r?\n/);
    const header = lines[0] || '';
    const match = header.match(/^a\/(.+?)\s+b\/(.+)$/);
    const filePath = (match ? match[2] : header.trim()).slice(0, 240);
    let additions = 0;
    let deletions = 0;
    const hunks = [];
    let currentHunk = null;

    for (const l of lines.slice(1)) {
      if (l.startsWith('@@')) {
        currentHunk = { header: l, lines: [] };
        hunks.push(currentHunk);
        continue;
      }
      if (l.startsWith('+') && !l.startsWith('+++')) {
        additions += 1;
        if (currentHunk && currentHunk.lines.length < 180) currentHunk.lines.push(l);
      } else if (l.startsWith('-') && !l.startsWith('---')) {
        deletions += 1;
        if (currentHunk && currentHunk.lines.length < 180) currentHunk.lines.push(l);
      } else if (currentHunk && currentHunk.lines.length < 180 && (l.startsWith(' ') || l === '\\ No newline at end of file')) {
        currentHunk.lines.push(l);
      }
    }

    const status = statusMap.get(filePath) || 'M';
    statusMap.delete(filePath);
    files.push({
      path: filePath,
      status,
      additions,
      deletions,
      hunks: hunks.slice(0, 20),
    });
  }

  for (const [untrackedPath, st] of statusMap.entries()) {
    files.push({
      path: untrackedPath,
      status: st,
      additions: 0,
      deletions: 0,
      hunks: [],
    });
  }

  const totalAdditions = files.reduce((acc, f) => acc + Number(f.additions || 0), 0);
  const totalDeletions = files.reduce((acc, f) => acc + Number(f.deletions || 0), 0);
  return {
    files,
    totalFiles: files.length,
    totalAdditions,
    totalDeletions,
    rawDiff: rawDiff.slice(0, 120_000),
  };
}

export function parseGithubRepoSlug(remoteUrl = '') {
  const raw = String(remoteUrl || '').trim();
  if (!raw) return null;
  const scpMatch = raw.match(/^(?:[a-zA-Z0-9._-]+@)?github\.com:([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+?)(?:\.git)?\/?$/i);
  if (scpMatch) {
    return { owner: scpMatch[1], repo: scpMatch[2] };
  }
  try {
    const u = new URL(raw);
    if (!/^github\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length < 2) return null;
    return {
      owner: parts[0],
      repo: parts[1].replace(/\.git$/i, ''),
    };
  } catch {
    return null;
  }
}

const CODING_TOOL_DEFS = [
  {
    name: 'code_session_start',
    description:
      'Start or resume an isolated git worktree coding session in the workspace repository so edits, tests, and builds do not disturb the main branch.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Short label for this coding session (e.g. "fix-oauth-pkce").',
        },
        branchName: {
          type: 'STRING',
          description: 'Optional target branch name (prefixed with agent/).',
        },
        baseRef: {
          type: 'STRING',
          description: 'Optional git base branch or commit ref (defaults to current HEAD).',
        },
      },
    },
  },
  {
    name: 'code_exec',
    description:
      'Execute an allowlisted developer toolchain command (git, npm, pnpm, bun, npx, uv, pytest, tsc, eslint, rg, cargo, go, make, gh, node, python3) inside an isolated git worktree without a shell.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sessionId: {
          type: 'STRING',
          description: 'Active coding worktree session ID.',
        },
        command: {
          type: 'STRING',
          description: 'Allowlisted binary name (e.g. "git", "npm", "node", "python3", "pytest").',
        },
        args: {
          type: 'ARRAY',
          description: 'Argument array passed safely with shell: false.',
        },
        cwd: {
          type: 'STRING',
          description: 'Optional relative subdirectory inside the worktree.',
        },
        timeoutMs: {
          type: 'INTEGER',
          description: 'Timeout in milliseconds (1000-60000, default 20000).',
        },
      },
      required: ['sessionId', 'command'],
    },
  },
  {
    name: 'code_diagnostics',
    description:
      'Run LSP JSON-RPC or native compiler/syntax diagnostics (`tsc`, `typescript-language-server`, `pyright`, `node --check`, `python3 -m py_compile`) inside a worktree session.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sessionId: {
          type: 'STRING',
          description: 'Active coding worktree session ID.',
        },
        path: {
          type: 'STRING',
          description: 'Relative file path inside the worktree to diagnose (optional; scans changed files if omitted).',
        },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'code_diff',
    description:
      'Inspect structured git status, file addition/deletion counts, and unified diff hunks inside the isolated coding worktree.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sessionId: {
          type: 'STRING',
          description: 'Active coding worktree session ID.',
        },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'code_git_pr',
    description:
      'Commit worktree changes, push the branch, and open a GitHub Pull Request. Always requires explicit human approval before executing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sessionId: {
          type: 'STRING',
          description: 'Active coding worktree session ID.',
        },
        title: {
          type: 'STRING',
          description: 'Pull Request title.',
        },
        body: {
          type: 'STRING',
          description: 'Pull Request description markdown.',
        },
        baseBranch: {
          type: 'STRING',
          description: 'Target base branch (e.g. "main").',
        },
      },
      required: ['sessionId', 'title'],
    },
  },
];

export function getCodingToolDeclarations() {
  return CODING_TOOL_DEFS.map(d => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
  }));
}
