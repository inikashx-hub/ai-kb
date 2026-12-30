/**
 * Pure runtime-agnostic LSP config validation, offset/line-col helpers,
 * static security audit scanner, inline review comments, and ship checklist builder.
 */

export interface LspServerEntry {
  id: string;
  command: string;
  args: string[];
  extensions: string[];
  builtin?: boolean;
}

export interface ParsedLspConfig {
  ok: boolean;
  sourcePath: string;
  servers: LspServerEntry[];
  rejected: Array<{ id: string; reason: string }>;
  error?: string;
}

const SAFE_LSP_COMMANDS = new Set([
  'typescript-language-server',
  'tsserver',
  'pyright-langserver',
  'pylsp',
  'basedpyright-langserver',
  'gopls',
  'rust-analyzer',
  'clangd',
  'jdtls',
  'lua-language-server',
  'vscode-eslint-language-server',
  'vscode-json-language-server',
  'vscode-css-language-server',
  'vscode-html-language-server',
  'yaml-language-server',
  'bash-language-server',
  'taplo',
  'zls',
]);

const BUILTIN_TS_LSP: LspServerEntry = {
  id: 'builtin-typescript',
  command: 'builtin-typescript',
  args: [],
  extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'],
  builtin: true,
};

export function parseLspConfigJson(rawJson = '', sourcePath = '.lsp.json'): ParsedLspConfig {
  const servers: LspServerEntry[] = [BUILTIN_TS_LSP];
  const rejected: Array<{ id: string; reason: string }> = [];
  const raw = String(rawJson || '').trim();
  if (!raw) {
    return { ok: true, sourcePath, servers, rejected };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err || 'parse error');
    return {
      ok: false,
      sourcePath,
      servers,
      rejected,
      error: `Invalid JSON in ${sourcePath}: ${msg}`,
    };
  }

  const parsedObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
  const map = parsedObj?.servers && typeof parsedObj.servers === 'object' && !Array.isArray(parsedObj.servers)
    ? (parsedObj.servers as Record<string, unknown>)
    : parsedObj;
  if (!map || typeof map !== 'object' || Array.isArray(map)) {
    return { ok: false, sourcePath, servers, rejected, error: `${sourcePath} must be an object mapping server IDs to definitions.` };
  }

  for (const [id, rawEntry] of Object.entries(map)) {
    const cleanId = String(id || '').trim();
    if (!cleanId || !rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const cmd = String(entry.command || '').trim();
    const hasBadPath = cmd.includes('\0') || cmd.split(/[\\/]/).some(seg => seg === '..');
    const baseCmd = cmd.split(/[\\/]/).pop() || cmd;
    if (hasBadPath || !SAFE_LSP_COMMANDS.has(baseCmd)) {
      rejected.push({ id: cleanId, reason: `Command "${cmd}" is not in the allowlisted LSP server binaries.` });
      continue;
    }
    const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
    const extensions = Array.isArray(entry.extensions)
      ? entry.extensions.map((e: unknown) => String(e || '').trim().toLowerCase()).filter(Boolean)
      : [];
    servers.push({ id: cleanId, command: cmd, args, extensions });
  }

  return { ok: true, sourcePath, servers, rejected };
}

export function getLspServerForPath(config: Partial<ParsedLspConfig> | null, relPath = ''): LspServerEntry | null {
  const clean = String(relPath || '').trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  const ext = dotIdx >= 0 ? clean.slice(dotIdx) : '';
  if (!ext) return null;
  const list = Array.isArray(config?.servers) ? config.servers : [BUILTIN_TS_LSP];
  for (const srv of list) {
    if (Array.isArray(srv.extensions) && srv.extensions.includes(ext)) return srv;
  }
  return null;
}

export function lineColFromOffset(text = '', offset = 0): { line: number; column: number } {
  const src = String(text ?? '');
  const clamped = Math.max(0, Math.min(src.length, Math.round(Number(offset) || 0)));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (src[i] === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { line, column: col };
}

export function offsetFromLineCol(text = '', line = 1, column = 1): number {
  const src = String(text ?? '');
  const targetLine = Math.max(1, Math.round(Number(line) || 1));
  const targetCol = Math.max(1, Math.round(Number(column) || 1));
  let curLine = 1;
  let idx = 0;
  while (curLine < targetLine && idx < src.length) {
    if (src[idx] === '\n') curLine += 1;
    idx += 1;
  }
  let lineEnd = idx;
  while (lineEnd < src.length && src[lineEnd] !== '\n' && src[lineEnd] !== '\r') {
    lineEnd += 1;
  }
  return Math.min(lineEnd, idx + (targetCol - 1));
}

export function formatLspSymbolKind(rawKind: unknown = ''): string {
  const s = String(rawKind || '').trim().toLowerCase();
  if (!s) return 'symbol';
  const numMap: Record<string, string> = {
    '1': 'file',
    '2': 'module',
    '3': 'namespace',
    '5': 'class',
    '6': 'method',
    '7': 'property',
    '8': 'field',
    '9': 'constructor',
    '10': 'enum',
    '11': 'interface',
    '12': 'function',
    '13': 'variable',
    '14': 'constant',
  };
  if (numMap[s]) return numMap[s];
  if (s.includes('function')) return 'function';
  if (s.includes('method')) return 'method';
  if (s.includes('class')) return 'class';
  if (s.includes('interface')) return 'interface';
  if (s.includes('type')) return 'type';
  if (s.includes('enum')) return 'enum';
  if (s.includes('const')) return 'constant';
  if (s.includes('var') || s.includes('let')) return 'variable';
  return s;
}

export function computeRenamePreviewSummary(locations: Array<{ path?: string }> = [], oldName = 'symbol', newName = 'newSymbol') {
  const list = Array.isArray(locations) ? locations : [];
  const fileSet = new Set<string>();
  for (const l of list) {
    if (l?.path) fileSet.add(String(l.path));
  }
  return {
    oldName: String(oldName || 'symbol'),
    newName: String(newName || 'newSymbol'),
    locationCount: list.length,
    fileCount: fileSet.size,
    files: Array.from(fileSet),
    summary: `Rename "${oldName}" -> "${newName}" across ${fileSet.size} file(s) (${list.length} reference(s)).`,
  };
}

export interface SecurityFinding {
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: string;
  path: string;
  line: number;
  message: string;
  snippet: string;
}

const SECURITY_RULES: Array<{
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: string;
  pattern: RegExp;
  message: string;
}> = [
  {
    id: 'secret-openai-key',
    severity: 'critical',
    category: 'secret',
    pattern: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{18,}\b/,
    message: 'Possible hardcoded API secret key detected.',
  },
  {
    id: 'secret-google-key',
    severity: 'critical',
    category: 'secret',
    pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/,
    message: 'Possible hardcoded Google API key detected.',
  },
  {
    id: 'secret-github-token',
    severity: 'critical',
    category: 'secret',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    message: 'Possible hardcoded GitHub token detected.',
  },
  {
    id: 'secret-private-key',
    severity: 'critical',
    category: 'secret',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    message: 'Private key material detected in source file.',
  },
  {
    id: 'danger-eval',
    severity: 'high',
    category: 'injection',
    pattern: /\beval\s*\(/,
    message: 'Dynamic eval() execution introduces code injection risk.',
  },
  {
    id: 'danger-new-function',
    severity: 'high',
    category: 'injection',
    pattern: /\bnew\s+Function\s*\(/,
    message: 'new Function() dynamically compiles code from strings.',
  },
  {
    id: 'danger-innerhtml',
    severity: 'medium',
    category: 'xss',
    pattern: /\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=)/,
    message: 'Raw HTML injection sink detected; verify sanitization.',
  },
  {
    id: 'danger-child-exec',
    severity: 'high',
    category: 'command_injection',
    pattern: /\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/,
    message: 'Interpolated shell command string detected; use parameterized args.',
  },
  {
    id: 'danger-tls-disable',
    severity: 'medium',
    category: 'transport',
    pattern: /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|rejectUnauthorized\s*:\s*false/,
    message: 'TLS certificate verification disabled.',
  },
];

export function runStaticSecurityAudit(
  filesToScan: Array<{ path: string; content: string }> = [],
  { scope = 'worktree' }: { scope?: string } = {}
) {
  const findings: SecurityFinding[] = [];
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };

  const stripCommentsFromLine = (line: string, state: { inBlock: boolean }, filePath = ''): string => {
    const trimmed = line.trimStart();
    const isHashCommentFile =
      /\.(?:py|sh|bash|zsh|ya?ml|toml|rb|pl|r|ini|cfg|conf|env|mk|properties|txt)$/i.test(filePath) ||
      /(?:^|\/)(?:Makefile|Dockerfile)$/i.test(filePath);
    const isJsPrivateMember = /^#[A-Za-z_$][\w$]*\s*[=(:{]/.test(trimmed);
    const isJsLikeFile = /\.[cm]?[jt]sx?$/i.test(filePath);
    if (!state.inBlock && trimmed.startsWith('#') && !trimmed.startsWith('#!') && !isJsPrivateMember && (isHashCommentFile || !isJsLikeFile)) {
      return '';
    }
    let out = '';
    let inQuote: string | null = null;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      const next = line[j + 1];
      if (state.inBlock) {
        if (ch === '*' && next === '/') {
          state.inBlock = false;
          j += 1;
        }
        continue;
      }
      if (inQuote) {
        out += ch;
        if (ch === '\\' && j + 1 < line.length) {
          out += next;
          j += 1;
        } else if (ch === inQuote) {
          inQuote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inQuote = ch;
        out += ch;
      } else if (ch === '/' && next === '*') {
        state.inBlock = true;
        j += 1;
      } else if (ch === '/' && next === '/') {
        break;
      } else {
        out += ch;
      }
    }
    return out;
  };

  for (const file of Array.isArray(filesToScan) ? filesToScan : []) {
    const filePath = String(file?.path || '').trim();
    const lines = String(file?.content || '').split(/\r?\n/);
    const commentState = { inBlock: false };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const codeLine = stripCommentsFromLine(line, commentState, filePath);
      for (const rule of SECURITY_RULES) {
        const target = rule.category === 'secret' ? line : codeLine;
        if (!target) continue;
        if (rule.pattern.test(target)) {
          counts[rule.severity] += 1;
          findings.push({
            id: `${rule.id}:${filePath}:${i + 1}`,
            severity: rule.severity,
            category: rule.category,
            path: filePath,
            line: i + 1,
            message: rule.message,
            snippet: line.trim().slice(0, 120),
          });
        }
      }
    }
  }

  const passed = counts.critical === 0 && counts.high === 0;
  return {
    ok: true,
    scope,
    passed,
    counts,
    totalFindings: findings.length,
    findings: findings.slice(0, 200),
    summary: passed
      ? `Security audit passed (${findings.length} minor finding(s)).`
      : `Security audit flagged ${counts.critical} critical and ${counts.high} high finding(s).`,
  };
}

export function buildInlineReviewComment({
  path = '',
  line = 1,
  severity = 'suggestion',
  body = '',
  layerSha = '',
  author = 'reviewer',
}: {
  path?: string;
  line?: number;
  severity?: string;
  body?: string;
  layerSha?: string;
  author?: string;
} = {}) {
  const cleanPath = String(path || '').trim().replace(/\\/g, '/');
  const cleanBody = String(body || '').trim();
  if (!cleanPath || !cleanBody) {
    return { ok: false, error: 'Review comment requires both path and body.' };
  }
  if (
    cleanPath.includes('\0') ||
    cleanPath.startsWith('/') ||
    /^[A-Za-z]:/.test(cleanPath) ||
    cleanPath.split('/').some(seg => seg === '..')
  ) {
    return { ok: false, error: 'Review comment path must be a relative workspace path without traversal.' };
  }
  const allowedSev = new Set(['blocker', 'warning', 'suggestion', 'nit', 'info']);
  const normSev = allowedSev.has(String(severity || '').toLowerCase())
    ? String(severity).toLowerCase()
    : 'suggestion';
  return {
    ok: true,
    comment: {
      id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      path: cleanPath,
      line: Number.isFinite(Number(line)) ? Math.max(1, Math.round(Number(line))) : 1,
      severity: normSev,
      body: cleanBody.slice(0, 2000),
      layerSha: String(layerSha || '').trim(),
      author: String(author || 'reviewer').slice(0, 64),
      createdAt: new Date().toISOString(),
    },
  };
}

export interface ShipChecklistInput {
  diagnostics?: { errorCount?: number; warningCount?: number } | null;
  diagnosticsOk?: boolean;
  diagnosticsSummary?: string;
  security?: { passed?: boolean; counts?: { critical?: number; high?: number }; summary?: string } | null;
  securityPassed?: boolean;
  securitySummary?: string;
  stackLayers?: unknown[];
  dirtyFilesCount?: number;
  diffFiles?: number;
  diffSummary?: string;
  testRun?: { skipped?: boolean; ok?: boolean; passed?: boolean; summary?: string } | null;
  testsRun?: boolean;
  testsPassed?: boolean;
  testsSummary?: string;
  policyReport?: { ok?: boolean; passed?: boolean; summary?: string } | null;
  policiesPassed?: boolean;
  policySummary?: string;
  previewOk?: boolean;
  previewSkipped?: boolean;
  previewSummary?: string;
  unresolvedBlockers?: number;
  draFlaggedHunks?: number;
  draSummary?: string;
  blockOnDraResidue?: boolean;
  commitMessage?: string;
  prTitle?: string;
  prBody?: string;
}

export function buildShipChecklistSummary(input: ShipChecklistInput = {}) {
  const {
    diagnostics,
    security,
    stackLayers,
    dirtyFilesCount,
    testRun,
    policyReport,
    commitMessage = '',
    prTitle = '',
    prBody = '',
  } = input || {};

  const isValidNonNegCount = (v: unknown): boolean => {
    if (v === undefined || v === null) return true;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0;
  };
  const diagErrorsValid = !diagnostics || isValidNonNegCount(diagnostics.errorCount);
  const diagErrorsNum = diagnostics && diagErrorsValid ? Number(diagnostics.errorCount ?? 0) : NaN;
  const diagnosticsOk =
    input.diagnosticsOk !== undefined
      ? Boolean(input.diagnosticsOk)
      : diagnostics
        ? diagErrorsValid && diagErrorsNum === 0
        : true;
  const diagnosticsSummary =
    input.diagnosticsSummary ||
    (diagnostics
      ? diagErrorsValid
        ? `${diagErrorsNum} error(s), ${Number.isFinite(Number(diagnostics.warningCount ?? 0)) ? Number(diagnostics.warningCount ?? 0) : 0} warning(s)`
        : 'Invalid diagnostics errorCount'
      : '');

  const secCountsValid =
    !security || (isValidNonNegCount(security?.counts?.critical) && isValidNonNegCount(security?.counts?.high));
  const securityPassed =
    input.securityPassed !== undefined
      ? Boolean(input.securityPassed)
      : security
        ? Boolean(
            security.passed !== false &&
              secCountsValid &&
              Number(security?.counts?.critical ?? 0) === 0 &&
              Number(security?.counts?.high ?? 0) === 0
          )
        : true;
  const securitySummary = input.securitySummary || String(security?.summary || '');

  const testsRun = input.testsRun !== undefined ? Boolean(input.testsRun) : Boolean(testRun && !testRun.skipped);
  const testsPassed =
    input.testsPassed !== undefined
      ? Boolean(input.testsPassed)
      : testRun
        ? Boolean(testRun.ok !== false && testRun.passed !== false)
        : true;
  const testsSummary = input.testsSummary || String(testRun?.summary || '');

  const diffFiles =
    input.diffFiles !== undefined
      ? Number(input.diffFiles) || 0
      : Number(dirtyFilesCount ?? (Array.isArray(stackLayers) ? stackLayers.length : 0)) || 0;
  const diffSummary = input.diffSummary || '';

  const policiesPassed =
    input.policiesPassed !== undefined
      ? Boolean(input.policiesPassed)
      : policyReport
        ? Boolean(policyReport.ok !== false && policyReport.passed !== false)
        : true;
  const policySummary = input.policySummary || String(policyReport?.summary || '');

  const previewOk = input.previewOk !== undefined ? Boolean(input.previewOk) : true;
  const previewSkipped = input.previewSkipped !== undefined ? Boolean(input.previewSkipped) : true;
  const previewSummary = input.previewSummary || '';
  const blockersValid = isValidNonNegCount(input.unresolvedBlockers);
  const unresolvedBlockers = blockersValid ? Number(input.unresolvedBlockers ?? 0) : NaN;

  const steps = [
    {
      id: 'diff',
      label: 'Working tree diff',
      status: diffFiles >= 0 ? 'pass' : 'fail',
      summary: diffSummary || `${diffFiles} modified file(s)`,
    },
    {
      id: 'diagnostics',
      label: 'Diagnostics & syntax',
      status: diagnosticsOk ? 'pass' : 'fail',
      summary: diagnosticsSummary || (diagnosticsOk ? 'No errors' : 'Diagnostics reported errors'),
    },
    {
      id: 'security',
      label: 'Security audit',
      status: securityPassed ? 'pass' : 'fail',
      summary: securitySummary || (securityPassed ? 'No critical/high findings' : 'Security blocker found'),
    },
    {
      id: 'tests',
      label: 'Automated tests',
      status: !testsRun ? 'skipped' : testsPassed ? 'pass' : 'fail',
      summary: testsSummary || (!testsRun ? 'Skipped' : testsPassed ? 'All tests passed' : 'Tests failed'),
    },
    {
      id: 'policies',
      label: 'Repo policies',
      status: policiesPassed ? 'pass' : 'fail',
      summary: policySummary || (policiesPassed ? 'Policies satisfied' : 'Policy violation'),
    },
    {
      id: 'preview',
      label: 'Dev-server preview probe',
      status: previewSkipped ? 'skipped' : previewOk ? 'pass' : 'warn',
      summary: previewSummary || (previewSkipped ? 'Skipped (no UI probe)' : previewOk ? 'Healthy' : 'Needs visual check'),
    },
  ];

  if (input.draFlaggedHunks !== undefined || input.draSummary) {
    const draValid = isValidNonNegCount(input.draFlaggedHunks);
    const draFlagged = draValid ? Math.max(0, Number(input.draFlaggedHunks ?? 0)) : NaN;
    const blockOnDra = Boolean(input.blockOnDraResidue);
    steps.push({
      id: 'dra',
      label: 'Delta residue attribution',
      status: !draValid ? 'fail' : draFlagged === 0 ? 'pass' : blockOnDra ? 'fail' : 'warn',
      summary: String(
        input.draSummary ||
          (!draValid
            ? 'Invalid DRA flaggedHunks count'
            : draFlagged === 0
              ? '0 residue hunks'
              : `${draFlagged} residue hunk(s) flagged`)
      ),
    });
  }

  if (!blockersValid || unresolvedBlockers > 0) {
    steps.push({
      id: 'review',
      label: 'Inline review blockers',
      status: 'fail',
      summary: !blockersValid
        ? 'Invalid unresolvedBlockers count'
        : `${unresolvedBlockers} unresolved blocker comment(s)`,
    });
  }

  const readyToShip = steps.every(s => s.status !== 'fail');
  const checks = steps
    .filter(s => s.id !== 'policies' || Boolean(policyReport))
    .map(s => ({
      id: s.id === 'policies' ? 'repo_policy' : s.id,
      label: s.label,
      ok: s.status !== 'fail',
      status: s.status,
      summary: s.summary,
    }));
  return {
    ready: readyToShip,
    readyToShip,
    steps,
    checks,
    commitMessage: String(commitMessage || '').trim(),
    prTitle: String(prTitle || '').trim(),
    prBody: String(prBody || ''),
    summary: readyToShip
      ? 'Ship checklist passed.'
      : `Ship checklist blocked by: ${steps.filter(s => s.status === 'fail').map(s => s.id).join(', ')}.`,
  };
}
