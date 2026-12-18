/**
 * Pure runtime-agnostic Code Intelligence, LSP Config Validation,
 * Static Security Audit, Stacked PR Review, Ship Checklist, and
 * Autonomous Goal/Loop helpers. Zero Node/DOM globals.
 */

export interface LspServerConfig {
  id: string;
  command: string;
  args: string[];
  extensions: string[];
  languages: string[];
  initializationOptions?: Record<string, any>;
}

export interface ParsedLspConfig {
  ok: boolean;
  sourcePath: string;
  servers: LspServerConfig[];
  rejected: Array<{ id: string; reason: string }>;
  error?: string;
}

const SAFE_BIN_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_EXT_RE = /^\.[a-zA-Z0-9]+$/;

function sanitizeRelPosixPath(p = ''): string {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

function isUnsafePath(p = ''): boolean {
  const clean = sanitizeRelPosixPath(p);
  if (!clean || clean.includes('\0')) return true;
  return clean.split('/').some(seg => seg === '..' || seg === '.git');
}

/**
 * Parse and strictly validate a `.lsp.json` configuration without allowing arbitrary paths or shell flags.
 */
export function parseLspConfigJson(rawJson = '', sourcePath = '.lsp.json'): ParsedLspConfig {
  const raw = String(rawJson || '').trim();
  if (!raw) {
    return { ok: true, sourcePath, servers: [], rejected: [] };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (err: any) {
    return {
      ok: false,
      sourcePath,
      servers: [],
      rejected: [],
      error: `Invalid JSON in ${sourcePath}: ${err?.message || 'parse error'}`,
    };
  }

  const rootObj =
    parsed && typeof parsed === 'object' && parsed.servers && typeof parsed.servers === 'object'
      ? parsed.servers
      : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
  if (!rootObj) {
    return {
      ok: false,
      sourcePath,
      servers: [],
      rejected: [],
      error: `${sourcePath} must be a JSON object mapping server IDs to configurations.`,
    };
  }

  const servers: LspServerConfig[] = [];
  const rejected: Array<{ id: string; reason: string }> = [];

  for (const [idRaw, val] of Object.entries(rootObj)) {
    const id = String(idRaw || '').trim().slice(0, 64);
    if (!id || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const cfg: any = val;
    const cmd = String(cfg.command || '').trim();
    if (!cmd || !SAFE_BIN_RE.test(cmd) || cmd === 'sh' || cmd === 'bash' || cmd === 'cmd' || cmd === 'powershell') {
      rejected.push({ id, reason: `Disallowed or unsafe LSP command "${cmd || '(empty)'}"` });
      continue;
    }
    const argsRaw = Array.isArray(cfg.args) ? cfg.args : [];
    const args = argsRaw
      .slice(0, 16)
      .map((a: any) => String(a ?? '').trim())
      .filter((a: string) => a.length > 0 && a.length <= 200 && !a.includes('\0'));

    let extensions: string[] = [];
    if (Array.isArray(cfg.extensions)) {
      extensions = cfg.extensions
        .map((e: any) => String(e || '').trim().toLowerCase())
        .map((e: string) => (e.startsWith('.') ? e : `.${e}`))
        .filter((e: string) => SAFE_EXT_RE.test(e));
    } else if (cfg.extensionToLanguage && typeof cfg.extensionToLanguage === 'object') {
      extensions = Object.keys(cfg.extensionToLanguage)
        .map(e => String(e || '').trim().toLowerCase())
        .map(e => (e.startsWith('.') ? e : `.${e}`))
        .filter(e => SAFE_EXT_RE.test(e));
    }

    const languages = Array.isArray(cfg.languages)
      ? cfg.languages.map((l: any) => String(l || '').trim().toLowerCase()).filter(Boolean).slice(0, 12)
      : cfg.extensionToLanguage && typeof cfg.extensionToLanguage === 'object'
        ? Array.from(
            new Set(
              Object.values(cfg.extensionToLanguage)
                .map((l: any) => String(l || '').trim().toLowerCase())
                .filter(Boolean)
            )
          ).slice(0, 12)
        : [];

    servers.push({
      id,
      command: cmd,
      args,
      extensions: Array.from(new Set(extensions)).slice(0, 20),
      languages,
      ...(cfg.initializationOptions && typeof cfg.initializationOptions === 'object'
        ? { initializationOptions: cfg.initializationOptions }
        : {}),
    });
  }

  return { ok: true, sourcePath, servers, rejected };
}

export function getLspServerForPath(config: ParsedLspConfig | null | undefined, relPath = ''): LspServerConfig | null {
  if (!config || !Array.isArray(config.servers)) return null;
  const clean = sanitizeRelPosixPath(relPath).toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx < 0) return null;
  const ext = clean.slice(dotIdx);
  return config.servers.find(s => s.extensions.includes(ext)) || null;
}

export function offsetFromLineCol(text = '', line = 1, column = 1): number {
  const src = String(text || '');
  const targetLine = Math.max(1, Math.floor(Number(line) || 1));
  const targetCol = Math.max(1, Math.floor(Number(column) || 1));
  if (targetLine === 1) return Math.min(src.length, targetCol - 1);
  let curLine = 1;
  let i = 0;
  while (i < src.length && curLine < targetLine) {
    if (src.charCodeAt(i) === 10) curLine += 1;
    i += 1;
  }
  return Math.min(src.length, i + (targetCol - 1));
}

export function lineColFromOffset(text = '', offset = 0): { line: number; column: number } {
  const src = String(text || '');
  const clamped = Math.max(0, Math.min(src.length, Math.floor(Number(offset) || 0)));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < clamped; i++) {
    if (src.charCodeAt(i) === 10) {
      line += 1;
      lastNl = i;
    }
  }
  return { line, column: clamped - lastNl };
}

export function formatLspSymbolKind(kind = ''): string {
  const k = String(kind || '').toLowerCase();
  if (k.includes('class')) return 'class';
  if (k.includes('interface')) return 'interface';
  if (k.includes('function') || k === 'method') return 'fn';
  if (k.includes('type')) return 'type';
  if (k.includes('enum')) return 'enum';
  if (k.includes('const') || k.includes('var') || k.includes('let')) return 'var';
  if (k.includes('property') || k.includes('getter') || k.includes('setter')) return 'prop';
  return k || 'sym';
}

export function computeRenamePreviewSummary(
  locations: Array<{ path: string; line: number; column: number; preview?: string }> = [],
  oldName = '',
  newName = ''
): {
  fileCount: number;
  occurrenceCount: number;
  files: Array<{ path: string; count: number; lines: number[] }>;
  summary: string;
} {
  const map = new Map<string, number[]>();
  for (const loc of Array.isArray(locations) ? locations : []) {
    const p = sanitizeRelPosixPath(loc?.path);
    if (!p) continue;
    const arr = map.get(p) || [];
    arr.push(Math.max(1, Number(loc.line) || 1));
    map.set(p, arr);
  }
  const files = Array.from(map.entries()).map(([p, lines]) => ({
    path: p,
    count: lines.length,
    lines: Array.from(new Set(lines)).sort((a, b) => a - b),
  }));
  const occurrenceCount = files.reduce((s, f) => s + f.count, 0);
  const label = oldName && newName ? `"${oldName}" -> "${newName}"` : 'symbol rename';
  return {
    fileCount: files.length,
    occurrenceCount,
    files,
    summary: `${label}: ${occurrenceCount} occurrence(s) across ${files.length} file(s)`,
  };
}

// ============================================================================
// Static Security Audit (/security-review)
// ============================================================================

export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low';

export interface SecurityFinding {
  id: string;
  ruleId: string;
  severity: SecuritySeverity;
  title: string;
  path: string;
  line: number;
  snippet: string;
  remediation: string;
}

export interface SecurityAuditReport {
  ok: boolean;
  scope: 'diff' | 'worktree' | 'repo';
  filesScanned: number;
  findings: SecurityFinding[];
  counts: { critical: number; high: number; medium: number; low: number };
  score: number;
  passed: boolean;
  summary: string;
}

interface SecurityRuleDef {
  ruleId: string;
  severity: SecuritySeverity;
  title: string;
  pattern: RegExp;
  remediation: string;
  codeOnly?: boolean;
  skipLineIf?: RegExp;
}

const SECURITY_RULES: SecurityRuleDef[] = [
  {
    ruleId: 'hardcoded-private-key',
    severity: 'critical',
    title: 'Hardcoded private key material',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    remediation: 'Remove private key from source control, rotate immediately, and load via secret manager / env var.',
  },
  {
    ruleId: 'hardcoded-api-key',
    severity: 'critical',
    title: 'Potential hardcoded API key or token',
    pattern: /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-(?:proj-)?[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b/,
    remediation: 'Move credential to server-side environment variables or secret vault and rotate the exposed key.',
    skipLineIf: /example|placeholder|your[_-]?key|xxx/i,
  },
  {
    ruleId: 'command-injection-shell-true',
    severity: 'high',
    title: 'Subprocess invoked with shell: true',
    pattern: /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\([^)]*shell\s*:\s*true/,
    remediation: 'Set shell: false and pass arguments as an array of validated strings.',
    codeOnly: true,
    skipLineIf: /\/\//,
  },
  {
    ruleId: 'dynamic-code-eval',
    severity: 'high',
    title: 'Dynamic code execution via eval() or new Function()',
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    remediation: 'Replace dynamic evaluation with safe parsing, explicit lookup maps, or sandboxed execution.',
    codeOnly: true,
    skipLineIf: /regexp|pattern|ruleId/i,
  },
  {
    ruleId: 'unsafe-html-injection',
    severity: 'high',
    title: 'Potentially unescaped HTML injection',
    pattern: /(?:dangerouslySetInnerHTML|document\.write\s*\()/,
    remediation: 'Use safe DOM textContent bindings or sanitize HTML strictly before rendering.',
    codeOnly: true,
  },
  {
    ruleId: 'sql-string-interpolation',
    severity: 'high',
    title: 'Possible SQL injection via template interpolation',
    pattern: /`[^`]*(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}/i,
    remediation: 'Use parameterized SQL placeholders ($1, ?) instead of string interpolation.',
    codeOnly: true,
  },
  {
    ruleId: 'tls-verify-disabled',
    severity: 'medium',
    title: 'TLS certificate verification disabled',
    pattern: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    remediation: 'Keep TLS verification enabled in production; pin custom CA bundles instead of disabling checks.',
    codeOnly: true,
  },
  {
    ruleId: 'proto-pollution-access',
    severity: 'medium',
    title: 'Direct __proto__ property access',
    pattern: /\.__proto__\b|\[['"]__proto__['"]\]/,
    remediation: 'Use Object.create(null) or Map for untrusted dictionary keys and reject __proto__/constructor keys.',
    codeOnly: true,
  },
  {
    ruleId: 'wildcard-cors-credentials',
    severity: 'medium',
    title: 'Overly permissive wildcard CORS header',
    pattern: /Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*['"]/i,
    remediation: 'Restrict CORS origin allowlist to explicit trusted origins, especially on authenticated routes.',
    codeOnly: true,
  },
  {
    ruleId: 'raw-exec-call',
    severity: 'low',
    title: 'Review child_process exec/execSync usage',
    pattern: /\bexecSync\s*\(|\bchild_process\.exec\s*\(/,
    remediation: 'Prefer execFile/spawn with an explicit argv array and shell: false.',
    codeOnly: true,
  },
];

const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|php|sh)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.test\.[a-z]+$|\.spec\.[a-z]+$/i;

export function runStaticSecurityAudit(
  files: Array<{ path: string; content: string; onlyLines?: number[] }> = [],
  opts: { scope?: 'diff' | 'worktree' | 'repo'; maxFindings?: number } = {}
): SecurityAuditReport {
  const scope = opts.scope || 'worktree';
  const maxFindings = Math.max(10, Math.min(200, Number(opts.maxFindings) || 80));
  const findings: SecurityFinding[] = [];
  let seq = 0;
  let scanned = 0;

  for (const file of Array.isArray(files) ? files : []) {
    const relPath = sanitizeRelPosixPath(file?.path);
    if (!relPath || isUnsafePath(relPath)) continue;
    const content = String(file?.content || '');
    if (!content) continue;
    scanned += 1;
    const isCode = CODE_EXT_RE.test(relPath);
    const isTest = TEST_FILE_RE.test(relPath);
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const lineFilter = Array.isArray(file.onlyLines) && file.onlyLines.length > 0 ? new Set(file.onlyLines) : null;

    for (let i = 0; i < lines.length; i++) {
      if (findings.length >= maxFindings) break;
      const lineNum = i + 1;
      if (lineFilter && !lineFilter.has(lineNum)) continue;
      const lineText = lines[i];
      if (!lineText || lineText.length > 4000) continue;
      const trimmed = lineText.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#')) continue;

      for (const rule of SECURITY_RULES) {
        if (findings.length >= maxFindings) break;
        if (rule.codeOnly && !isCode) continue;
        // Skip intentionally synthetic security rule fixtures inside test files for low/medium noise
        if (isTest && (rule.severity === 'low' || rule.ruleId === 'dynamic-code-eval')) continue;
        if (rule.skipLineIf && rule.skipLineIf.test(lineText)) continue;
        if (rule.pattern.test(lineText)) {
          seq += 1;
          findings.push({
            id: `sec-${seq}`,
            ruleId: rule.ruleId,
            severity: rule.severity,
            title: rule.title,
            path: relPath,
            line: lineNum,
            snippet: trimmed.slice(0, 180),
            remediation: rule.remediation,
          });
        }
      }
    }
  }

  const sevRank: Record<SecuritySeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);

  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity] += 1;

  const penalty = counts.critical * 30 + counts.high * 15 + counts.medium * 6 + counts.low * 2;
  const score = Math.max(0, 100 - penalty);
  const passed = counts.critical === 0 && counts.high === 0;
  const summary = findings.length === 0
    ? `Clean scan across ${scanned} file(s) — 0 security findings (score ${score}/100).`
    : `${findings.length} finding(s) across ${scanned} file(s): ${counts.critical} critical, ${counts.high} high, ${counts.medium} medium, ${counts.low} low (score ${score}/100).`;

  return {
    ok: true,
    scope,
    filesScanned: scanned,
    findings,
    counts,
    score,
    passed,
    summary,
  };
}

// ============================================================================
// Stacked Branch Review & Inline Comments (/code-review --stack)
// ============================================================================

export interface StackLayer {
  index: number;
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  date: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  isWorkingTree?: boolean;
}

export interface InlineReviewComment {
  id: string;
  path: string;
  line: number;
  severity: 'blocker' | 'suggestion' | 'nit' | 'praise';
  body: string;
  layerSha?: string;
  author: string;
  createdAt: string;
}

/**
 * Parse git log formatted with ASCII unit/record separators (`\x1f` / `\x1e`).
 */
export function parseStackedCommitLog(rawLog = ''): StackLayer[] {
  const raw = String(rawLog || '').trim();
  if (!raw) return [];
  const records = raw.split('\x1e').map(r => r.trim()).filter(Boolean);
  const layers: StackLayer[] = [];
  records.forEach((rec, idx) => {
    const parts = rec.split('\x1f');
    const sha = String(parts[0] || '').trim();
    if (!sha) return;
    layers.push({
      index: idx + 1,
      sha,
      shortSha: sha.slice(0, 7),
      subject: String(parts[1] || '(no commit message)').trim().slice(0, 160),
      author: String(parts[2] || '').trim().slice(0, 80),
      date: String(parts[3] || '').trim().slice(0, 48),
      filesChanged: Math.max(0, Number(parts[4]) || 0),
      insertions: Math.max(0, Number(parts[5]) || 0),
      deletions: Math.max(0, Number(parts[6]) || 0),
    });
  });
  return layers;
}

export function buildInlineReviewComment(input: {
  id?: string;
  path: string;
  line: number;
  severity?: string;
  body: string;
  layerSha?: string;
  author?: string;
  createdAt?: string;
}): { ok: true; comment: InlineReviewComment } | { ok: false; error: string } {
  const relPath = sanitizeRelPosixPath(input?.path);
  if (!relPath || isUnsafePath(relPath)) {
    return { ok: false, error: 'Valid relative file path is required for inline review comment.' };
  }
  const line = Math.max(1, Math.floor(Number(input?.line) || 0));
  if (!line) {
    return { ok: false, error: 'Line number must be >= 1.' };
  }
  const body = String(input?.body || '').trim().slice(0, 1200);
  if (!body) {
    return { ok: false, error: 'Review comment text is required.' };
  }
  const sevRaw = String(input?.severity || 'suggestion').trim().toLowerCase();
  const severity: InlineReviewComment['severity'] =
    sevRaw === 'blocker' || sevRaw === 'suggestion' || sevRaw === 'nit' || sevRaw === 'praise'
      ? sevRaw
      : 'suggestion';
  return {
    ok: true,
    comment: {
      id: String(input.id || `rc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).slice(0, 64),
      path: relPath,
      line,
      severity,
      body,
      ...(input.layerSha ? { layerSha: String(input.layerSha).slice(0, 40) } : {}),
      author: String(input.author || 'reviewer').trim().slice(0, 64),
      createdAt: input.createdAt || new Date().toISOString(),
    },
  };
}

// ============================================================================
// Autonomous Goal Loops (/goal & /loop)
// ============================================================================

export function parseLoopIntervalMs(spec = ''): number {
  const clean = String(spec || '').trim().toLowerCase();
  if (!clean) return 30_000;
  const m = clean.match(/^(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|m|min|mins|h|hr|hrs)?$/);
  if (!m) return 30_000;
  const val = Number(m[1]);
  const unit = m[2] || 's';
  const mult =
    unit === 'ms' ? 1 : unit.startsWith('h') ? 3_600_000 : unit.startsWith('m') ? 60_000 : 1000;
  const rawMs = Math.round(val * mult);
  return Math.max(10_000, Math.min(3_600_000, rawMs));
}

export function parseGoalCommandArg(rawArg = ''): {
  condition: string;
  mode: 'diagnostics' | 'command' | 'prompt';
  maxIterations: number;
  intervalMs: number;
} {
  let text = String(rawArg || '').trim();
  let maxIterations = 5;
  let intervalMs = 0;

  text = text.replace(/--max(?:=|\s+)(\d+)/i, (_m, n) => {
    maxIterations = Math.max(1, Math.min(20, Number(n) || 5));
    return '';
  });
  text = text.replace(/--every(?:=|\s+)([0-9a-z.]+)/i, (_m, spec) => {
    intervalMs = parseLoopIntervalMs(spec);
    return '';
  });
  const condition = text.replace(/\s+/g, ' ').trim() || 'diagnostics';
  const isDiag = /^(?:diagnostics?|tsc|typecheck|checks?)$/i.test(condition);
  const isCmd =
    /^(?:npm|npx|node|tsx|pytest|python3?|git|eslint|vitest|jest|cargo|ruff)\b/i.test(condition) ||
    /^go\s+(?:test|build|vet|run|mod|fmt|generate|tool|install|version|-)/i.test(condition) ||
    /^make(?:\s+(?:-[a-zA-Z]|test|build|lint|check|all|clean|install|dev|run|verify|ci|[a-z0-9_.-]+=\S*)(?:\s|$)|$)/i.test(condition);

  return {
    condition,
    mode: isDiag ? 'diagnostics' : isCmd ? 'command' : 'prompt',
    maxIterations,
    intervalMs,
  };
}

export function evaluateGoalExitCondition(opts: {
  mode: 'diagnostics' | 'command' | 'prompt';
  exitCode?: number;
  errorCount?: number;
  iteration: number;
  maxIterations: number;
}): { done: boolean; green: boolean; reason: string } {
  if (opts.mode === 'diagnostics') {
    if (Number(opts.errorCount ?? -1) === 0) {
      return { done: true, green: true, reason: `Diagnostics green (0 errors) on iteration ${opts.iteration}.` };
    }
  } else if (opts.mode === 'command') {
    if (Number(opts.exitCode ?? 1) === 0) {
      return { done: true, green: true, reason: `Command exited 0 (green) on iteration ${opts.iteration}.` };
    }
  }
  if (opts.iteration >= opts.maxIterations) {
    return {
      done: true,
      green: false,
      reason: `Reached max iterations (${opts.maxIterations}) before condition turned green.`,
    };
  }
  return {
    done: false,
    green: false,
    reason: `Condition still failing on iteration ${opts.iteration}/${opts.maxIterations}; continuing.`,
  };
}

// ============================================================================
// Ship Verification Pipeline (/ship)
// ============================================================================

export interface ShipCheckStep {
  id: 'diagnostics' | 'security' | 'stack' | 'tests';
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  detail: string;
}

export interface ShipChecklistSummary {
  readyToShip: boolean;
  steps: ShipCheckStep[];
  summary: string;
  blockers: string[];
}

export function buildShipChecklistSummary(input: {
  diagnostics?: { ok?: boolean; errorCount?: number; warningCount?: number } | null;
  security?: SecurityAuditReport | null;
  stackLayers?: StackLayer[] | null;
  dirtyFilesCount?: number;
  testRun?: { ok?: boolean; exitCode?: number; command?: string; skipped?: boolean } | null;
}): ShipChecklistSummary {
  const steps: ShipCheckStep[] = [];
  const blockers: string[] = [];

  if (input.diagnostics) {
    const errs = Number(input.diagnostics.errorCount || 0);
    const warns = Number(input.diagnostics.warningCount || 0);
    if (errs > 0) {
      steps.push({ id: 'diagnostics', label: 'Diagnostics (TS/Syntax)', status: 'fail', detail: `${errs} error(s), ${warns} warning(s)` });
      blockers.push(`${errs} diagnostic error(s)`);
    } else {
      steps.push({ id: 'diagnostics', label: 'Diagnostics (TS/Syntax)', status: 'pass', detail: warns > 0 ? `0 errors, ${warns} warning(s)` : '0 errors' });
    }
  } else {
    steps.push({ id: 'diagnostics', label: 'Diagnostics (TS/Syntax)', status: 'skipped', detail: 'Not run yet' });
  }

  if (input.security) {
    if (!input.security.passed) {
      steps.push({
        id: 'security',
        label: 'Security Audit',
        status: 'fail',
        detail: `${input.security.counts.critical} critical, ${input.security.counts.high} high`,
      });
      blockers.push('critical/high security findings');
    } else if (input.security.counts.medium > 0 || input.security.counts.low > 0) {
      steps.push({
        id: 'security',
        label: 'Security Audit',
        status: 'warn',
        detail: `Score ${input.security.score}/100 (${input.security.counts.medium} medium, ${input.security.counts.low} low)`,
      });
    } else {
      steps.push({ id: 'security', label: 'Security Audit', status: 'pass', detail: `Score ${input.security.score}/100 · clean` });
    }
  } else {
    steps.push({ id: 'security', label: 'Security Audit', status: 'skipped', detail: 'Not run yet' });
  }

  const layerCount = Array.isArray(input.stackLayers) ? input.stackLayers.length : 0;
  const dirtyCount = Math.max(0, Number(input.dirtyFilesCount || 0));
  if (layerCount === 0 && dirtyCount === 0) {
    steps.push({ id: 'stack', label: 'Branch Stack & Diff', status: 'warn', detail: 'No commits or uncommitted changes detected' });
  } else {
    steps.push({
      id: 'stack',
      label: 'Branch Stack & Diff',
      status: 'pass',
      detail: `${layerCount} commit(s), ${dirtyCount} modified file(s)`,
    });
  }

  if (input.testRun && !input.testRun.skipped) {
    if (input.testRun.ok && Number(input.testRun.exitCode ?? 0) === 0) {
      steps.push({ id: 'tests', label: 'Test Suite', status: 'pass', detail: `${input.testRun.command || 'tests'} exited 0` });
    } else {
      steps.push({ id: 'tests', label: 'Test Suite', status: 'fail', detail: `${input.testRun.command || 'tests'} exited ${input.testRun.exitCode ?? 1}` });
      blockers.push('failing test command');
    }
  } else {
    steps.push({ id: 'tests', label: 'Test Suite', status: 'skipped', detail: 'Run optional test command to verify' });
  }

  const readyToShip = blockers.length === 0;
  return {
    readyToShip,
    steps,
    blockers,
    summary: readyToShip
      ? 'Ready to ship — review changes and confirm PR creation explicitly.'
      : `Blocked: fix ${blockers.join(', ')} before shipping.`,
  };
}
