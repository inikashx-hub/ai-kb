import { sha256HexSync } from '../security/primitives.js';
import { randomHex, timingSafeEqualStrings } from './crypto-utils.js';

export type PermissionMode = 'auto' | 'auto_edit' | 'manual' | 'plan' | 'acceptEdits' | 'read_only';
export type PortableSurface = 'web' | 'cli' | 'ide' | 'mobile';

export interface PermissionPolicy {
  mode: PermissionMode;
  sandboxEnabled: boolean;
  networkIsolated: boolean;
  allowCompoundShellInSandbox: boolean;
  allowLocalPorts: number[];
  egressAllowlist: string[];
  preferMicroVm: boolean;
  allowRules: string[];
  askRules: string[];
  denyRules: string[];
  updatedAt?: string;
}

export const DEFAULT_EGRESS_NETWORK_POLICY = 'offline';

export const DEFAULT_LINUX_SECCOMP_DENIED_SYSCALLS: readonly string[] = Object.freeze([
  'ptrace',
  'mount',
  'umount2',
  'pivot_root',
  'kexec_load',
  'kexec_file_load',
  'init_module',
  'finit_module',
  'delete_module',
  'reboot',
  'swapon',
  'swapoff',
  'bpf',
  'userfaultfd',
  'perf_event_open',
  'keyctl',
  'add_key',
  'request_key',
]);

export const ALLOWED_PERMISSION_MODES: ReadonlySet<string> = new Set([
  'auto',
  'auto_edit',
  'manual',
  'plan',
  'acceptEdits',
  'read_only',
]);

export const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: readonly string[] = Object.freeze([
  '.ssh',
  '.aws',
  '.gnupg',
  '.config/gcloud',
  '.config/gh',
  '.kube',
  '.docker/config.json',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.env',
]);

export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = Object.freeze({
  mode: 'auto',
  sandboxEnabled: true,
  networkIsolated: true,
  allowCompoundShellInSandbox: true,
  allowLocalPorts: [3000, 5173, 8080],
  egressAllowlist: [],
  preferMicroVm: true,
  allowRules: [],
  askRules: [],
  denyRules: [
    '.env',
    'read:**/.env',
    'read:**/.env.local',
    'read:**/.env.production',
    'read:**/*.pem',
    'read:**/*.key',
    'edit:**/.git/**',
    'edit:**/.env',
    'edit:**/.env.local',
    'edit:**/.env.production',
    'bash:rm -rf /',
    'bash:git push --force',
    'bash:git reset --hard',
  ],
}) as PermissionPolicy;

const CREDENTIAL_FILE_RE = /(?:^|[\\/])(?:\.env(?:\.(?!example$|sample$|template$|dist$)[a-z0-9._-]+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_rsa|id_ed25519|credentials\.json|service-account[^/]*\.json|[^/]*\.(?:pem|p12|pfx|key))$/i;
const CREDENTIAL_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.kube|\.config[\\/](?:gcloud|gh))(?:[\\/]|$)/i;

const HARD_BLOCK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME|\*|\.\.)(?:\s|$)/i, reason: 'Recursive deletion of root, home, or parent path is blocked.' },
  { re: /\b(?:mkfs(?:\.[a-z0-9]+)?|dd\s+if=|wipefs|fdisk|parted)\b/i, reason: 'Destructive disk formatting command is blocked.' },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'Fork-bomb pattern is blocked.' },
  { re: /\bcurl\b[^|;\n]*\|\s*(?:ba)?sh\b/i, reason: 'Piping remote content directly to a shell is blocked.' },
  { re: /\bwget\b[^|;\n]*\|\s*(?:ba)?sh\b/i, reason: 'Piping remote content directly to a shell is blocked.' },
  { re: /\bgit\s+push\b[^;\n]*(?:--force(?!-with-lease)|-f\b)/i, reason: 'Force-pushing git history is blocked.' },
  { re: /\b(?:printenv|env)\b[^;\n]*(?:\||>)\s*(?:curl|wget|nc|netcat|socat)\b/i, reason: 'Potential environment secret exfiltration is blocked.' },
  { re: /\b(?:sudo|su\s+-|chown\s+-R\s+root)\b|\bchmod\s+(?:-[a-z]+\s+)*777\s+\/(?:\s|$|;|&|\|)/i, reason: 'Privilege escalation command is blocked.' },
  { re: /\b(?:cat|head|tail|less|more|grep|sed|awk|base64|xxd|od|strings|cp|tar|python3?|node)\b[^;\n]*(?:\/etc\/shadow|\.ssh\/id_|\.aws\/credentials|\.kube\/config|\.git-credentials)/i, reason: 'Reading sensitive credential files is blocked.' },
];

const ASK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\bgit\s+(?:push|reset\s+--hard|clean\s+-[a-z]*f|rebase|filter-branch)\b/i, reason: 'History-rewriting or remote git operation requires explicit approval.' },
  { re: /\b(?:npm|yarn|pnpm)\s+publish\b/i, reason: 'Publishing packages requires explicit approval.' },
  { re: /\b(?:curl|wget|nc|netcat|socat|ssh|scp|rsync)\b/i, reason: 'Outbound network or remote transfer command requires explicit approval.' },
  { re: /\brm\s+-[a-z]*r[a-z]*f/i, reason: 'Recursive deletion requires explicit approval.' },
  { re: /\b(?:deploy|terraform\s+apply|kubectl\s+(?:apply|delete)|gcloud\s+run\s+deploy)\b/i, reason: 'Deployment or infrastructure mutation requires explicit approval.' },
];

const SAFE_AUTO_EXEC_RE = /^(?:git\s+(?:status|diff|log|show|branch|rev-parse|ls-files|check-ignore)\b|node\s+(?:--test|--check|-v|--version)\b|npm\s+(?:test|run\s+(?:test|lint|build|typecheck|check))\b|npx\s+(?:tsc|tsx\s+--test|vitest|jest|eslint|prettier\s+--check)\b|tsx\s+--test\b|pytest\b|python3?\s+-m\s+(?:pytest|unittest|py_compile)\b|cargo\s+(?:test|check|clippy)\b|go\s+(?:test|vet)\b|tsc\b|ls\b|pwd\b|echo\b|wc\b)/i;

const SECRET_ENV_KEY_RE = /(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|AUTH_KEY|SESSION_KEY|DATABASE_URL|REDIS_URL|POSTGRES_URL|OPENAI|ANTHROPIC|GEMINI|GOOGLE_API|AWS_SECRET|AWS_SESSION|GITHUB_TOKEN|GITLAB_TOKEN|SLACK_TOKEN|STRIPE_KEY|STRIPE_ISSUING|TWILIO|SENDGRID|CLOUDFLARE|OP_SERVICE_ACCOUNT|OP_CONNECT|GIT_ASKPASS|AIKB_GIT_TOKEN|AIKB_BROKER|AIKB_VAULT|AIKB_TELEPORT|AIKB_APPROVAL|AIKB_SANDBOX_SECRET|SANDBOX_WORKER_SECRET|MCP_ENCRYPTION_SECRET|WORKSPACE_AUTH_SECRET|SESSION_SIGNING_SECRET)/i;

function hasShellControlOperators(commandLine: string): boolean {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    if (ch === '\\' && !inSingle) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '\r' || ch === '\n') return true;
    if (!inSingle) {
      if (ch === '`') return true;
      if (ch === '$' && commandLine[i + 1] === '(') return true;
    }
    if (!inSingle && !inDouble) {
      if (ch === ';' || ch === '&' || ch === '|' || ch === '>' || ch === '<') return true;
    }
  }
  return false;
}

function isSafeAutoExecCommand(commandLine: string): boolean {
  const cmd = String(commandLine ?? '').trim();
  if (!cmd || hasShellControlOperators(cmd)) return false;
  if (!SAFE_AUTO_EXEC_RE.test(cmd)) return false;
  if (/^node\b/i.test(cmd) && /\s(?:-r|--require|--import|--loader|-e|--eval|-p|--print|--test-reporter)(?:=|\s|$)/i.test(cmd)) return false;
  if (/^git\b/i.test(cmd) && /\s(?:-c|--config-env|--exec-path|--ext-diff|--output|--no-index)(?:=|\s|$)/i.test(cmd)) return false;
  if (/^git\s+branch\b/i.test(cmd) && /\s(?:-d|-D|-m|-M|-f|--delete|--move|--force|--copy|-c|-C)(?:\s|$)/.test(cmd)) return false;
  return true;
}

export function normalizePermissionMode(raw: unknown): PermissionMode {
  const s = String(raw ?? '').trim();
  if (!s) return 'auto';
  const lower = s.toLowerCase();
  if (lower === 'auto') return 'auto';
  if (lower === 'auto_edit' || lower === 'auto-edit' || lower === 'autoedit') return 'auto_edit';
  if (lower === 'manual' || lower === 'ask' || lower === 'default') return 'manual';
  if (lower === 'plan') return 'plan';
  if (lower === 'acceptedits' || lower === 'accept_edits' || lower === 'accept-edits' || lower === 'accept edits') return 'acceptEdits';
  if (lower === 'read_only' || lower === 'readonly' || lower === 'read-only') return 'read_only';
  // Fail closed to manual for bypass/yolo/skip/unsafe and any unrecognized mode string.
  return 'manual';
}

export function normalizePortableSurface(raw: unknown): PortableSurface {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (lower === 'cli' || lower === 'terminal') return 'cli';
  if (lower === 'ide' || lower === 'vscode' || lower === 'jetbrains') return 'ide';
  if (lower === 'mobile' || lower === 'pwa') return 'mobile';
  return 'web';
}

function normalizeRulesList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map(v => String(v ?? '').trim())
        .filter(v => v.length > 0 && v.length <= 240)
    )
  ).slice(0, 120);
}

export function normalizeEgressAllowlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    let host = String(item ?? '').trim().toLowerCase();
    if (!host) continue;
    host = host.replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^\.+|\.+$/g, '');
    if (!host || host === '*' || host === 'all') continue;
    if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)) continue;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '0.0.0.0' ||
      host === '127.0.0.1' ||
      host === '169.254.169.254' ||
      /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) continue;
    out.add(host);
    if (out.size >= 40) break;
  }
  return Array.from(out);
}

export function normalizePermissionPolicy(raw: any = {}): PermissionPolicy {
  const src = raw && typeof raw === 'object' ? raw : {};
  const ports: number[] = Array.isArray(src.allowLocalPorts)
    ? Array.from(
        new Set<number>(
          src.allowLocalPorts
            .map((p: any) => Math.floor(Number(p)))
            .filter((p: number) => Number.isFinite(p) && p >= 1 && p <= 65535)
        )
      ).slice(0, 16)
    : [...DEFAULT_PERMISSION_POLICY.allowLocalPorts];

  return {
    mode: normalizePermissionMode(src.mode ?? DEFAULT_PERMISSION_POLICY.mode),
    sandboxEnabled: src.sandboxEnabled !== false,
    networkIsolated: src.networkIsolated !== false,
    allowCompoundShellInSandbox: Boolean(src.allowCompoundShellInSandbox),
    allowLocalPorts: ports,
    egressAllowlist: normalizeEgressAllowlist(src.egressAllowlist),
    preferMicroVm: src.preferMicroVm !== false,
    allowRules: normalizeRulesList(src.allowRules),
    askRules: normalizeRulesList(src.askRules),
    denyRules: normalizeRulesList(src.denyRules ?? DEFAULT_PERMISSION_POLICY.denyRules),
    updatedAt: typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : new Date().toISOString(),
  };
}

function createRuleRegexCache(maxEntries = 256): (cacheKey: string, factory: () => RegExp) => RegExp {
  const cache = new Map<string, RegExp>();
  return (cacheKey: string, factory: () => RegExp): RegExp => {
    const hit = cache.get(cacheKey);
    if (hit) return hit;
    const compiled = factory();
    if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(cacheKey, compiled);
    return compiled;
  };
}

const getCachedRuleRegex = createRuleRegexCache(256);

function matchWildcardLinear(pattern: string, text: string): boolean {
  const p = pattern.toLowerCase();
  const s = text.toLowerCase();
  let pi = 0;
  let si = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi++;
      si++;
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi++;
      matchIdx = si;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      si = ++matchIdx;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi++;
  return pi === p.length;
}

function matchGlobPattern(glob: string, text: string): boolean {
  const normalized = glob.replace(/\*{3,}/g, '**').replace(/(?:\*\*\/){2,}/g, '**/');
  const wildcardGroups = (normalized.match(/\*{1,2}/g) || []).length;
  if (normalized.length > 256 || wildcardGroups > 2) {
    return matchGlobLinear(normalized, text);
  }
  const re = getCachedRuleRegex(`glob:${normalized}`, () => {
    const escaped = normalized
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\?/g, '.')
      .replace(/\*\*\//g, '___DOUBLE_STAR_SLASH___')
      .replace(/\*\*/g, '___DOUBLE_STAR___')
      .replace(/\*/g, '[^/]*')
      .replace(/___DOUBLE_STAR_SLASH___/g, '(?:.*/)?')
      .replace(/___DOUBLE_STAR___/g, '.*');
    return new RegExp(`^${escaped}$`, 'i');
  });
  return re.test(text);
}

function matchGlobLinear(glob: string, text: string): boolean {
  const p = glob.toLowerCase();
  const s = text.toLowerCase();
  const cols = s.length + 1;
  let prev = new Uint8Array(cols);
  let curr = new Uint8Array(cols);
  prev[0] = 1;
  let pi = 0;
  while (pi < p.length) {
    curr.fill(0);
    if (p.startsWith('**/', pi)) {
      let seen = 0;
      for (let j = 0; j < cols; j++) {
        if (prev[j]) {
          curr[j] = 1;
          seen = 1;
        } else if (seen && j > 0 && s[j - 1] === '/') {
          curr[j] = 1;
        }
      }
      pi += 3;
      const tmp = prev;
      prev = curr;
      curr = tmp;
      continue;
    }
    if (p.startsWith('**', pi)) {
      let seen = 0;
      for (let j = 0; j < cols; j++) {
        if (prev[j]) seen = 1;
        curr[j] = seen;
      }
      pi += 2;
      const tmp = prev;
      prev = curr;
      curr = tmp;
      continue;
    }
    const ch = p[pi];
    if (ch === '*') {
      for (let j = 0; j < cols; j++) {
        if (prev[j]) {
          curr[j] = 1;
        } else if (j > 0 && s[j - 1] !== '/' && curr[j - 1]) {
          curr[j] = 1;
        }
      }
    } else {
      for (let j = 1; j < cols; j++) {
        if (prev[j - 1] && (ch === '?' || ch === s[j - 1])) {
          curr[j] = 1;
        }
      }
    }
    pi += 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[s.length] === 1;
}

function matchBashPattern(pattern: string, text: string): boolean {
  const normalized = pattern.replace(/\*+/g, '*');
  const wildcardCount = (normalized.match(/\*/g) || []).length;
  if (normalized.length > 256 || wildcardCount > 2) {
    return matchWildcardLinear(normalized, text);
  }
  const re = getCachedRuleRegex(`bash:${normalized}`, () => {
    const escaped = normalized
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*+/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, 'i');
  });
  return re.test(text);
}

function ruleMatches(
  rule: string,
  toolName: string,
  subject: string,
  isRead: boolean,
  isEdit: boolean,
  isAllowRule = false
): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;

  let prefix = '';
  let pattern = trimmed;
  const callMatch = trimmed.match(/^([A-Za-z_*][A-Za-z0-9_-]*)\(([\s\S]*)\)$/);
  if (callMatch) {
    prefix = callMatch[1].toLowerCase().trim();
    pattern = callMatch[2].trim();
  } else {
    const idx = trimmed.indexOf(':');
    if (idx >= 0) {
      prefix = trimmed.slice(0, idx).toLowerCase().trim();
      pattern = trimmed.slice(idx + 1).trim();
    }
  }

  const cleanSubj = subject.replace(/\\/g, '/').trim();
  const lowerTool = toolName.toLowerCase();

  if (prefix) {
    const isReadPrefix = prefix === 'read';
    const isEditPrefix = prefix === 'edit' || prefix === 'write';
    const isBashPrefix = prefix === 'bash' || prefix === 'sh' || prefix === 'shell';

    if (isReadPrefix && !isRead && toolName !== 'code_read_file') return false;
    if (isEditPrefix && !isEdit && !['code_write_file', 'code_edit_file', 'code_apply_patch'].includes(toolName)) return false;
    if (isBashPrefix && !['code_exec', 'bash', 'sh', 'shell'].includes(lowerTool)) return false;
    if (!isReadPrefix && !isEditPrefix && !isBashPrefix && prefix !== '*' && prefix !== lowerTool) return false;
  }

  if (prefix === 'bash' || prefix === 'sh' || prefix === 'shell' || lowerTool === 'code_exec') {
    if (!pattern) return false;
    if (isAllowRule && hasShellControlOperators(cleanSubj)) {
      return false;
    }
    if (pattern === '*') return true;
    if (pattern.endsWith(':*')) {
      const base = pattern.slice(0, -2).trim();
      if (!base) return true;
      const re = getCachedRuleRegex(`prefix:${base.toLowerCase()}`, () => {
        const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`^${escapedBase}(?:\\s+.*)?$`, 'i');
      });
      return re.test(cleanSubj);
    }
    if (pattern.includes('*') || pattern.includes('?')) {
      return matchBashPattern(pattern, cleanSubj);
    }
    if (isAllowRule) {
      const ls = cleanSubj.toLowerCase();
      const lp = pattern.toLowerCase();
      return ls === lp || ls.startsWith(`${lp} `);
    }
    return cleanSubj.toLowerCase().includes(pattern.toLowerCase());
  }

  if (pattern.includes('*') || pattern.includes('?')) {
    return matchGlobPattern(pattern, cleanSubj);
  }
  return cleanSubj === pattern || cleanSubj.endsWith(`/${pattern}`);
}

export function detectHardBlockedCommand(commandLine: string): { blocked: boolean; reason: string; rule?: string } {
  const text = String(commandLine ?? '').trim();
  if (!text) return { blocked: false, reason: '' };
  for (const item of HARD_BLOCK_PATTERNS) {
    if (item.re.test(text)) {
      return { blocked: true, reason: item.reason, rule: 'HARD_BLOCK' };
    }
  }
  return { blocked: false, reason: '' };
}

export interface ExecutionPermissionEvaluation {
  decision: 'allow' | 'ask' | 'deny';
  mode: PermissionMode;
  matchedRule: string;
  reason: string;
  hardBlocked: boolean;
}

export function evaluateExecutionPermission(
  policyRaw: Partial<PermissionPolicy> | null | undefined,
  input: {
    toolName?: string;
    subject?: string;
    commandLine?: string;
    isRead?: boolean;
    isEdit?: boolean;
    sandboxed?: boolean;
  } = {}
): ExecutionPermissionEvaluation {
  const policy = normalizePermissionPolicy(policyRaw || DEFAULT_PERMISSION_POLICY);
  const toolName = String(input.toolName || '').trim();
  const subject = String(input.subject ?? input.commandLine ?? '').trim();
  const cmdLine = String(input.commandLine ?? (toolName === 'code_exec' ? subject : '')).trim();
  const isRead = Boolean(input.isRead || toolName === 'code_read_file' || toolName === 'code_glob' || toolName === 'code_grep');
  const isEdit = Boolean(input.isEdit || ['code_write_file', 'code_edit_file', 'code_apply_patch'].includes(toolName));

  // Hard-block commands always deny regardless of mode.
  if (cmdLine) {
    const hb = detectHardBlockedCommand(cmdLine);
    if (hb.blocked) {
      return { decision: 'deny', mode: policy.mode, matchedRule: 'HARD_BLOCK', reason: hb.reason, hardBlocked: true };
    }
  }

  // Credential paths always deny on reads/edits.
  if ((isRead || isEdit) && (CREDENTIAL_FILE_RE.test(subject) || CREDENTIAL_DIR_RE.test(subject))) {
    return {
      decision: 'deny',
      mode: policy.mode,
      matchedRule: 'CREDENTIAL_PATH_DENY',
      reason: `Access to sensitive credential path "${subject}" is denied.`,
      hardBlocked: true,
    };
  }

  // Explicit deny rules take highest precedence.
  for (const r of policy.denyRules) {
    if (ruleMatches(r, toolName, subject, isRead, isEdit)) {
      return {
        decision: 'deny',
        mode: policy.mode,
        matchedRule: r,
        reason: `Blocked by policy deny rule "${r}".`,
        hardBlocked: false,
      };
    }
  }

  // Explicit ask rules override allow rules and auto mode.
  for (const r of policy.askRules) {
    if (ruleMatches(r, toolName, subject, isRead, isEdit)) {
      return {
        decision: 'ask',
        mode: policy.mode,
        matchedRule: r,
        reason: `Policy ask rule "${r}" requires confirmation.`,
        hardBlocked: false,
      };
    }
  }

  // Read-only and Plan modes block edits and mutating exec.
  if (policy.mode === 'read_only' || policy.mode === 'plan') {
    if (isEdit) {
      return {
        decision: 'deny',
        mode: policy.mode,
        matchedRule: `MODE_${policy.mode.toUpperCase()}`,
        reason: `File edits are disabled in ${policy.mode} mode.`,
        hardBlocked: false,
      };
    }
    if (toolName === 'code_exec' && !isSafeAutoExecCommand(cmdLine)) {
      return {
        decision: 'ask',
        mode: policy.mode,
        matchedRule: `MODE_${policy.mode.toUpperCase()}`,
        reason: `Command execution requires approval in ${policy.mode} mode.`,
        hardBlocked: false,
      };
    }
  }

  // Check command ask patterns before allow rules.
  if (toolName === 'code_exec' && cmdLine) {
    for (const item of ASK_PATTERNS) {
      if (item.re.test(cmdLine)) {
        return {
          decision: 'ask',
          mode: policy.mode,
          matchedRule: 'ASK_PATTERN',
          reason: item.reason,
          hardBlocked: false,
        };
      }
    }
  }

  // Explicit allow rules.
  for (const r of policy.allowRules) {
    if (ruleMatches(r, toolName, subject, isRead, isEdit, true)) {
      return {
        decision: 'allow',
        mode: policy.mode,
        matchedRule: r,
        reason: `Allowed by policy rule "${r}".`,
        hardBlocked: false,
      };
    }
  }

  if (isRead) {
    return { decision: 'allow', mode: policy.mode, matchedRule: 'READ_DEFAULT', reason: 'Read allowed.', hardBlocked: false };
  }

  if (isEdit) {
    if (policy.mode === 'auto' || policy.mode === 'acceptEdits') {
      return { decision: 'allow', mode: policy.mode, matchedRule: `MODE_${policy.mode.toUpperCase()}`, reason: 'Edit allowed in active mode.', hardBlocked: false };
    }
    return { decision: 'ask', mode: policy.mode, matchedRule: 'MANUAL_EDIT', reason: 'File edit requires approval in manual mode.', hardBlocked: false };
  }

  if (toolName === 'code_exec') {
    if (policy.mode === 'auto' && isSafeAutoExecCommand(cmdLine)) {
      return { decision: 'allow', mode: policy.mode, matchedRule: 'AUTO_SAFE_EXEC', reason: 'Routine command approved in auto mode.', hardBlocked: false };
    }
    return { decision: 'ask', mode: policy.mode, matchedRule: 'EXEC_CONFIRM', reason: 'Command requires explicit confirmation.', hardBlocked: false };
  }

  return {
    decision: policy.mode === 'manual' ? 'ask' : 'allow',
    mode: policy.mode,
    matchedRule: 'DEFAULT',
    reason: policy.mode === 'manual' ? 'Manual approval required.' : 'Allowed.',
    hardBlocked: false,
  };
}

const REDACT_TOKEN_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bgh[pousr]_[A-Za-z0-9_]{20,255}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,255}\b/g,
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,255}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,120}\b/g,
  /\bxox[bpars]-[A-Za-z0-9-]{16,200}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
  /\b(x-access-token:)[^\s@/'"]+/gi,
]);

export function redactBrokeredSecretsFromOutput(text = '', extraSecrets: string[] = []): string {
  let out = String(text ?? '');
  if (!out) return out;
  for (const secret of Array.isArray(extraSecrets) ? extraSecrets : []) {
    const s = String(secret || '').trim();
    if (s.length >= 6 && out.includes(s)) {
      out = out.split(s).join('[REDACTED_BROKER_SECRET]');
    }
  }
  for (const re of REDACT_TOKEN_PATTERNS) {
    out = out.replace(re, (_m, prefix) => (prefix ? `${prefix}[REDACTED_SECRET]` : '[REDACTED_SECRET]'));
  }
  return out;
}

export function sanitizeSandboxEnv(
  sourceEnv: Record<string, any> = {},
  extraOpts: { egressEnv?: Record<string, string> | null; networkPolicy?: string } = {}
): Record<string, string> {
  const out: Record<string, string> = {};
  const allowKeys = new Set([
    'PATH',
    'HOME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TERM',
    'NODE_ENV',
    'CI',
    'COLOR',
    'NO_COLOR',
    'FORCE_COLOR',
    'PWD',
    'USER',
    'LOGNAME',
    'SHELL',
    'PYTHONPATH',
    'NODE_OPTIONS',
  ]);
  for (const [key, val] of Object.entries(sourceEnv || {})) {
    if (val === undefined || val === null) continue;
    if (SECRET_ENV_KEY_RE.test(key)) continue;
    if (allowKeys.has(key) || key.startsWith('LC_') || key.startsWith('XDG_') || key.startsWith('NPM_CONFIG_')) {
      out[key] = String(val);
    }
  }
  out.CI = out.CI || '1';
  out.GIT_TERMINAL_PROMPT = '0';
  out.AIKB_CREDENTIAL_BROKER_MODE = 'isolated';
  out.AIKB_NETWORK_POLICY = extraOpts.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY;
  if (extraOpts.egressEnv && typeof extraOpts.egressEnv === 'object') {
    for (const [k, v] of Object.entries(extraOpts.egressEnv)) {
      if (SECRET_ENV_KEY_RE.test(k)) continue;
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  return out;
}

export interface AllowlistedEgressResult {
  networkPolicy: 'offline' | 'allowlisted_egress';
  allowlistedDomains: string[];
  proxyActive: boolean;
  env: Record<string, string>;
}

export function buildAllowlistedEgressEnv(opts: {
  networkIsolated?: boolean;
  allowlistedDomains?: string[];
  egressProxyUrl?: string;
  caCertPath?: string;
} = {}): AllowlistedEgressResult {
  const allowlistedDomains = normalizeEgressAllowlist(opts.allowlistedDomains);
  const proxyUrl = String(opts.egressProxyUrl || '').trim();
  const networkIsolated = opts.networkIsolated !== false;

  if (networkIsolated && (allowlistedDomains.length === 0 || !proxyUrl)) {
    return {
      networkPolicy: 'offline',
      allowlistedDomains: [],
      proxyActive: false,
      env: {
        AIKB_NETWORK_POLICY: 'offline',
        HTTP_PROXY: '',
        HTTPS_PROXY: '',
        http_proxy: '',
        https_proxy: '',
        NO_PROXY: '',
        no_proxy: '',
      },
    };
  }

  if (proxyUrl && allowlistedDomains.length > 0) {
    const caPath = String(opts.caCertPath || '').trim();
    return {
      networkPolicy: 'allowlisted_egress',
      allowlistedDomains,
      proxyActive: true,
      env: {
        AIKB_NETWORK_POLICY: 'allowlisted_egress',
        AIKB_EGRESS_ALLOWLIST: allowlistedDomains.join(','),
        HTTP_PROXY: proxyUrl,
        HTTPS_PROXY: proxyUrl,
        http_proxy: proxyUrl,
        https_proxy: proxyUrl,
        NO_PROXY: '',
        no_proxy: '',
        ...(caPath ? { SSL_CERT_FILE: caPath, NODE_EXTRA_CA_CERTS: caPath } : {}),
      },
    };
  }

  return {
    networkPolicy: 'offline',
    allowlistedDomains: [],
    proxyActive: false,
    env: {
      AIKB_NETWORK_POLICY: 'offline',
      HTTP_PROXY: '',
      HTTPS_PROXY: '',
      http_proxy: '',
      https_proxy: '',
      NO_PROXY: '',
      no_proxy: '',
    },
  };
}

export interface SandlockProfile {
  scheme: 'landlock_seccomp_v1';
  networkPolicy: 'offline' | 'allowlisted_egress';
  landlock: {
    readOnlyPaths: string[];
    readWritePaths: string[];
    deniedPaths: string[];
    abiTarget: number;
  };
  seccomp: {
    defaultAction: 'allow';
    denySyscalls: string[];
    noNewPrivs: true;
  };
  allowlistedDomains: string[];
  allowLocalPorts: number[];
}

export function buildSandlockProfile(opts: {
  worktreeDir: string;
  execCwd?: string;
  existingCredPaths?: string[];
  networkIsolated?: boolean;
  allowLocalPorts?: number[];
  egressProxyUrl?: string;
  allowlistedDomains?: string[];
}): SandlockProfile {
  const worktreeDir = String(opts.worktreeDir || '');
  const allowlistedDomains = normalizeEgressAllowlist(opts.allowlistedDomains);
  const proxyUrl = String(opts.egressProxyUrl || '').trim();
  const networkPolicy: 'offline' | 'allowlisted_egress' =
    allowlistedDomains.length > 0 && proxyUrl ? 'allowlisted_egress' : 'offline';
  const ports = Array.isArray(opts.allowLocalPorts)
    ? opts.allowLocalPorts.filter(p => Number.isInteger(p) && p >= 1 && p <= 65535).slice(0, 16)
    : [];

  return {
    scheme: 'landlock_seccomp_v1',
    networkPolicy,
    landlock: {
      readOnlyPaths: ['/usr', '/lib', '/lib64', '/bin', '/etc/ssl', '/etc/resolv.conf'],
      readWritePaths: [worktreeDir, '/tmp'].filter(Boolean),
      deniedPaths: Array.isArray(opts.existingCredPaths) ? [...opts.existingCredPaths] : [],
      abiTarget: 4,
    },
    seccomp: {
      defaultAction: 'allow',
      denySyscalls: [...DEFAULT_LINUX_SECCOMP_DENIED_SYSCALLS],
      noNewPrivs: true,
    },
    allowlistedDomains: networkPolicy === 'allowlisted_egress' ? allowlistedDomains : [],
    allowLocalPorts: ports,
  };
}

export function buildSandboxedSpawnSpec(opts: {
  backend?: string;
  worktreeDir: string;
  execCwd?: string;
  command: string;
  args?: string[];
  homeDir?: string;
  existingCredPaths?: string[];
  networkIsolated?: boolean;
  allowLocalPorts?: number[];
  allowCompoundShell?: boolean;
  compoundCommandLine?: string;
  egressProxyUrl?: string;
  egressCaCertPath?: string;
  allowlistedDomains?: string[];
  dockerImage?: string;
}): {
  spawnCommand: string;
  spawnArgs: string[];
  backend: string;
  osIsolated: boolean;
  networkPolicy: 'offline' | 'allowlisted_egress';
  sandlockProfile: SandlockProfile;
} {
  const backend = String(opts.backend || 'constrained_exec');
  const command = String(opts.command || '');
  const args = Array.isArray(opts.args) ? opts.args.map(a => String(a ?? '')) : [];
  const worktreeDir = String(opts.worktreeDir || '');
  const execCwd = String(opts.execCwd || worktreeDir);
  const existingCredPaths = Array.isArray(opts.existingCredPaths) ? opts.existingCredPaths : [];
  const compoundCmd = String(opts.compoundCommandLine || '').trim();
  const useCompoundShell = Boolean(opts.allowCompoundShell && compoundCmd);
  const targetCommand = useCompoundShell ? 'sh' : command;
  const targetArgs = useCompoundShell ? ['-lc', compoundCmd] : args;
  const sandlockProfile = buildSandlockProfile({
    worktreeDir,
    execCwd,
    existingCredPaths,
    networkIsolated: opts.networkIsolated,
    allowLocalPorts: opts.allowLocalPorts,
    egressProxyUrl: opts.egressProxyUrl,
    allowlistedDomains: opts.allowlistedDomains,
  });

  if (backend === 'bwrap' && worktreeDir) {
    const bwrapArgs: string[] = [
      '--die-with-parent',
      '--new-session',
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-uts',
      '--ro-bind', '/', '/',
      '--bind', worktreeDir, worktreeDir,
      '--tmpfs', '/tmp',
      '--proc', '/proc',
      '--dev', '/dev',
      '--chdir', execCwd,
    ];
    if (opts.egressCaCertPath && sandlockProfile.networkPolicy === 'allowlisted_egress') {
      bwrapArgs.push('--ro-bind', opts.egressCaCertPath, opts.egressCaCertPath);
    }
    if (opts.networkIsolated !== false || sandlockProfile.networkPolicy === 'offline') {
      bwrapArgs.push('--unshare-net');
    }
    for (const p of existingCredPaths) {
      const normalized = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
      const base = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase();
      const isCredFile =
        base === '.env' ||
        base.startsWith('.env.') ||
        base === '.npmrc' ||
        base === '.pypirc' ||
        base === '.netrc' ||
        base === '.git-credentials' ||
        base === 'credentials.json' ||
        base === 'application_default_credentials.json' ||
        base === 'id_rsa' ||
        base === 'id_ed25519' ||
        base === 'id_ecdsa' ||
        base === 'id_dsa' ||
        (base === 'config.json' && normalized.toLowerCase().includes('/.docker/')) ||
        /\.(?:pem|key|p12|pfx|jks|keystore)$/.test(base);
      if (isCredFile) {
        bwrapArgs.push('--ro-bind', '/dev/null', p);
      } else {
        bwrapArgs.push('--tmpfs', p);
      }
    }
    bwrapArgs.push('--', targetCommand, ...targetArgs);
    return {
      spawnCommand: 'bwrap',
      spawnArgs: bwrapArgs,
      backend: 'bwrap',
      osIsolated: true,
      networkPolicy: sandlockProfile.networkPolicy,
      sandlockProfile,
    };
  }

  if (backend === 'docker' && worktreeDir) {
    const rawImage = String(opts.dockerImage || 'node:20-alpine').trim();
    const safeImage = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,127}$/.test(rawImage)
      ? rawImage
      : 'node:20-alpine';
    const dockerArgs: string[] = [
      'run',
      '--rm',
      '--init',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--pids-limit=256',
      '--memory=1g',
      '-v', `${worktreeDir}:${worktreeDir}:rw`,
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
      '-w', execCwd,
    ];
    if (opts.networkIsolated !== false || sandlockProfile.networkPolicy === 'offline') {
      dockerArgs.push('--network=none');
    }
    if (opts.egressCaCertPath && sandlockProfile.networkPolicy === 'allowlisted_egress') {
      dockerArgs.push('-v', `${opts.egressCaCertPath}:${opts.egressCaCertPath}:ro`);
    }
    dockerArgs.push('--', safeImage, targetCommand, ...targetArgs);
    return {
      spawnCommand: 'docker',
      spawnArgs: dockerArgs,
      backend: 'docker',
      osIsolated: true,
      networkPolicy: sandlockProfile.networkPolicy,
      sandlockProfile,
    };
  }

  if (backend === 'unshare') {
    const unshareArgs = ['--user', '--map-root-user', '--uts', '--ipc'];
    if (opts.networkIsolated !== false || sandlockProfile.networkPolicy === 'offline') {
      unshareArgs.push('--net');
    }
    // unshare lacks filesystem confinement, so never route compound shell strings here.
    unshareArgs.push('--', command, ...args);
    return {
      spawnCommand: 'unshare',
      spawnArgs: unshareArgs,
      backend: 'unshare',
      osIsolated: true,
      networkPolicy: sandlockProfile.networkPolicy,
      sandlockProfile,
    };
  }

  if (backend === 'sandbox-exec' && worktreeDir) {
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const denyLines = existingCredPaths
      .map(p => `(deny file-read* file-write* (subpath "${esc(p)}"))`)
      .join('\n');
    const netRule = sandlockProfile.networkPolicy === 'offline' ? '(deny network-outbound)' : '(allow network*)';
    const profile = [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      netRule,
      `(allow file-write* (subpath "${esc(worktreeDir)}") (subpath "/tmp") (subpath "/private/tmp"))`,
      denyLines,
    ]
      .filter(Boolean)
      .join('\n');
    return {
      spawnCommand: 'sandbox-exec',
      spawnArgs: ['-p', profile, targetCommand, ...targetArgs],
      backend: 'sandbox-exec',
      osIsolated: true,
      networkPolicy: sandlockProfile.networkPolicy,
      sandlockProfile,
    };
  }

  // Note: landlock_seccomp profile is advisory metadata until a kernel launcher
  // binary is wired; never claim osIsolated: true or run compound shells on raw host.
  return {
    spawnCommand: command,
    spawnArgs: args,
    backend: 'constrained_exec',
    osIsolated: false,
    networkPolicy: sandlockProfile.networkPolicy,
    sandlockProfile,
  };
}

export interface TeleportSessionBundle {
  version: number;
  bundleId: string;
  handoffCode: string;
  createdAt: string;
  expiresAt: string;
  sourceSurface: PortableSurface;
  targetSurface: PortableSurface;
  workspaceId: string;
  sessionId: string;
  title: string;
  branch: string;
  baseRef: string;
  permissionMode: PermissionMode;
  allowRules: string[];
  askRules: string[];
  denyRules: string[];
  threadId: string;
  threadTitle: string;
  recentTurns: any[];
  modifiedFiles: string[];
  diffSummary: { totalFiles: number; totalAdditions: number; totalDeletions: number };
  diagnosticsSummary: { errorCount: number; warningCount: number };
  digest: string;
  serverSignature?: string;
}

function canonicalTeleportDigestPayload(input: Partial<TeleportSessionBundle> = {}) {
  const createdAt = String(input.createdAt || '');
  const expiresAt = String(input.expiresAt || '');
  return {
    version: Number(input.version || 1),
    bundleId: String(input.bundleId || ''),
    handoffCode: String(input.handoffCode || ''),
    createdAt,
    expiresAt,
    sourceSurface: normalizePortableSurface(input.sourceSurface),
    targetSurface: normalizePortableSurface(input.targetSurface),
    workspaceId: String(input.workspaceId || 'default'),
    sessionId: String(input.sessionId || ''),
    title: String(input.title || 'Coding Session').slice(0, 160),
    branch: String(input.branch || 'main').slice(0, 120),
    baseRef: String(input.baseRef || 'HEAD').slice(0, 120),
    permissionMode: normalizePermissionMode(input.permissionMode || 'auto'),
    allowRules: normalizeRulesList(input.allowRules),
    askRules: normalizeRulesList(input.askRules),
    denyRules: normalizeRulesList(input.denyRules),
    threadId: String(input.threadId || 'thread-coordinator').slice(0, 120),
    threadTitle: String(input.threadTitle || 'Coordinator').slice(0, 160),
    recentTurns: Array.isArray(input.recentTurns) ? input.recentTurns.slice(-16) : [],
    modifiedFiles: Array.isArray(input.modifiedFiles)
      ? input.modifiedFiles.map(f => String(f)).slice(0, 100)
      : [],
    diffSummary: {
      totalFiles: Number(input.diffSummary?.totalFiles || 0),
      totalAdditions: Number(input.diffSummary?.totalAdditions || 0),
      totalDeletions: Number(input.diffSummary?.totalDeletions || 0),
    },
    diagnosticsSummary: {
      errorCount: Number(input.diagnosticsSummary?.errorCount || 0),
      warningCount: Number(input.diagnosticsSummary?.warningCount || 0),
    },
  };
}

export function computePortableBundleDigest(bundle: Partial<TeleportSessionBundle> = {}): string {
  return sha256HexSync(JSON.stringify(canonicalTeleportDigestPayload(bundle)));
}

export function buildTeleportSessionBundle(
  input: Partial<TeleportSessionBundle> & { nowMs?: number; ttlMs?: number } = {}
): TeleportSessionBundle {
  const now = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const ttlMs = Number.isFinite(input.ttlMs) && Number(input.ttlMs) > 0
    ? Number(input.ttlMs)
    : 24 * 60 * 60 * 1000;
  const createdAt = input.createdAt || new Date(now).toISOString();
  const expiresAt = input.expiresAt || new Date(now + ttlMs).toISOString();
  const base: Omit<TeleportSessionBundle, 'digest'> = canonicalTeleportDigestPayload({
    ...input,
    version: 1,
    bundleId: String(input.bundleId || `tp_${randomHex(6)}`),
    handoffCode: String(input.handoffCode || `AIKB-${randomHex(3).toUpperCase()}`),
    createdAt,
    expiresAt,
  });
  const digest = computePortableBundleDigest(base);
  return { ...base, digest };
}

export function validateTeleportSessionBundle(
  raw: unknown,
  opts: { nowMs?: number } = {}
): { ok: boolean; bundle?: TeleportSessionBundle; error?: string } {
  let obj: any = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Teleport bundle JSON is malformed.' };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Teleport bundle must be an object.' };
  }
  if (!obj.bundleId || !obj.handoffCode || !obj.workspaceId) {
    return { ok: false, error: 'Teleport bundle is missing required identifiers.' };
  }
  const nowMs = Number.isFinite(opts?.nowMs) ? Number(opts.nowMs) : Date.now();
  const expMs = Date.parse(String(obj.expiresAt || ''));
  if (!Number.isFinite(expMs) || expMs < nowMs) {
    return { ok: false, error: 'Teleport bundle has expired.' };
  }
  const base = canonicalTeleportDigestPayload(obj);
  const suppliedDigest = String(obj.digest || '').trim();
  const expectedDigest = computePortableBundleDigest(base);
  if (!suppliedDigest || suppliedDigest.length !== expectedDigest.length) {
    return { ok: false, error: 'Teleport bundle digest is missing or invalid.' };
  }
  if (!timingSafeEqualStrings(suppliedDigest, expectedDigest)) {
    return { ok: false, error: 'Teleport bundle digest verification failed.' };
  }
  const bundle: TeleportSessionBundle = {
    ...base,
    digest: suppliedDigest,
    ...(typeof obj.serverSignature === 'string' && obj.serverSignature
      ? { serverSignature: obj.serverSignature }
      : {}),
  };
  return { ok: true, bundle };
}

export function buildIdeIntegrationConfig(ide = 'vscode', origin = 'http://localhost:3000') {
  const cleanIde = String(ide || 'vscode').toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
  const cleanOrigin = (normalizeSafeOrigin(origin) || 'http://localhost:3000').replace(/\/+$/, '');
  if (cleanIde === 'jetbrains') {
    return {
      ide: 'jetbrains',
      displayName: 'JetBrains IDEs',
      endpoint: `${cleanOrigin}/api/coding`,
      configPath: '.idea/aikb-coding.json',
      settings: {
        serverUrl: cleanOrigin,
        teleportEndpoint: `${cleanOrigin}/api/coding/teleport`,
        resumeEndpoint: `${cleanOrigin}/api/coding/resume`,
        permissionMode: 'auto',
      },
      installHint: 'Add the server URL under Settings → Tools → AI KB Coding Companion.',
    };
  }
  return {
    ide: 'vscode',
    displayName: 'Visual Studio Code',
    endpoint: `${cleanOrigin}/api/coding`,
    configPath: '.vscode/settings.json',
    settings: {
      'aikb.coding.serverUrl': cleanOrigin,
      'aikb.coding.teleportEndpoint': `${cleanOrigin}/api/coding/teleport`,
      'aikb.coding.resumeEndpoint': `${cleanOrigin}/api/coding/resume`,
      'aikb.coding.permissionMode': 'auto',
    },
    installHint: 'Merge these settings into .vscode/settings.json or run `node bin/aikb-cli.mjs ide vscode`.',
  };
}

export interface CredentialPromptDescriptor {
  promptId: string;
  sessionId: string;
  origin: string;
  url: string;
  allowedOrigins: string[];
  fields: string[];
  reason: string;
  requiresOutOfBandForm: true;
  echoedToChat: false;
  createdAt: string;
}

function normalizeSafeOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function buildCredentialPromptDescriptor({
  sessionId = '',
  url = '',
  reason = 'login_required',
  fields = ['username', 'password'],
  allowedOrigins = [],
  nowMs = Date.now(),
}: {
  sessionId?: string;
  url?: string;
  reason?: string;
  fields?: string[];
  allowedOrigins?: string[];
  nowMs?: number;
} = {}): CredentialPromptDescriptor {
  const safeSessionId = String(sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const safeUrl = String(url || '').trim().slice(0, 400);
  const derivedOrigin = normalizeSafeOrigin(safeUrl);
  const cleanOrigins = Array.from(
    new Set(
      (Array.isArray(allowedOrigins) ? allowedOrigins : [])
        .map(o => normalizeSafeOrigin(String(o || '')))
        .filter(Boolean)
    )
  ).slice(0, 8);
  if (!cleanOrigins.length && derivedOrigin) cleanOrigins.push(derivedOrigin);
  const allowedFieldSet = new Set(['username', 'email', 'password', 'totp', 'otp', 'mfa']);
  const cleanFields = Array.from(
    new Set(
      (Array.isArray(fields) ? fields : ['username', 'password'])
        .map(f => String(f || '').trim().toLowerCase())
        .filter(f => allowedFieldSet.has(f))
    )
  );
  const finalFields = cleanFields.length ? cleanFields : ['username', 'password'];
  return {
    promptId: `cred_${randomHex(6)}`,
    sessionId: safeSessionId,
    origin: derivedOrigin,
    url: safeUrl,
    allowedOrigins: cleanOrigins,
    fields: finalFields,
    reason: String(reason || 'login_required').trim().slice(0, 120),
    requiresOutOfBandForm: true,
    echoedToChat: false,
    createdAt: new Date(nowMs).toISOString(),
  };
}

export function buildUnifiedTasksSnapshot({
  workspaceId = 'default',
  backgroundTasks = [],
  browserSessions = [],
  teleportBundles = [],
  codingSessions = [],
  nowMs = Date.now(),
}: {
  workspaceId?: string;
  backgroundTasks?: any[];
  browserSessions?: any[];
  teleportBundles?: any[];
  codingSessions?: any[];
  nowMs?: number;
} = {}) {
  const safeWs = String(workspaceId || 'default').trim() || 'default';
  const tasks = (Array.isArray(backgroundTasks) ? backgroundTasks : []).map(t => ({
    taskId: String(t?.taskId || t?.id || ''),
    sessionId: String(t?.sessionId || ''),
    kind: String(t?.kind || 'code_exec_bg'),
    label: String(t?.label || t?.command || t?.taskId || 'Background Task').slice(0, 140),
    status: String(t?.status || 'unknown'),
    exitCode: t?.exitCode ?? null,
    durationMs: Number(t?.durationMs || 0),
    startedAt: String(t?.startedAt || ''),
    finishedAt: String(t?.finishedAt || ''),
    canStop: ['running', 'queued', 'pending'].includes(String(t?.status || '').toLowerCase()),
  }));

  const credentialPrompts = (Array.isArray(browserSessions) ? browserSessions : [])
    .filter(s => {
      if (!s || typeof s !== 'object') return false;
      const reason = String(s.reason || '').toLowerCase();
      return (
        s.controller === 'human'
        || s.privacyMode === true
        || s.credentialPromptRequired === true
        || reason.includes('login')
        || reason.includes('credential')
        || reason.includes('auth')
        || reason.includes('2fa')
      );
    })
    .map(s =>
      buildCredentialPromptDescriptor({
        sessionId: String(s.sessionId || s.id || ''),
        url: String(s.url || ''),
        reason: String(s.reason || 'human_takeover_required'),
        fields: Array.isArray(s.promptFields) ? s.promptFields : ['username', 'password'],
        allowedOrigins: Array.isArray(s.allowedOrigins) ? s.allowedOrigins : [],
        nowMs,
      })
    );

  const normalizedBundles = (Array.isArray(teleportBundles) ? teleportBundles : []).map(b => {
    const expMs = Date.parse(String(b?.expiresAt || ''));
    const expired = Number.isFinite(expMs) && expMs < nowMs;
    const handoffCode = String(b?.handoffCode || '');
    return {
      bundleId: String(b?.bundleId || ''),
      handoffCode,
      sessionId: String(b?.sessionId || ''),
      title: String(b?.title || b?.threadTitle || 'Session Handoff').slice(0, 120),
      branch: String(b?.branch || ''),
      sourceSurface: String(b?.sourceSurface || 'web'),
      targetSurface: String(b?.targetSurface || 'cli'),
      permissionMode: String(b?.permissionMode || 'auto'),
      createdAt: String(b?.createdAt || ''),
      expiresAt: String(b?.expiresAt || ''),
      expired,
      digestPrefix: String(b?.digest || '').slice(0, 16),
      cliResumeCommand: handoffCode ? `node bin/aikb-cli.mjs resume ${handoffCode}` : '',
      resumeSurfaces: ['web', 'cli', 'vscode', 'jetbrains'],
    };
  });

  const sessions = (Array.isArray(codingSessions) ? codingSessions : []).map(s => ({
    sessionId: String(s?.sessionId || ''),
    title: String(s?.title || 'Coding Session').slice(0, 120),
    branch: String(s?.branch || ''),
    worktreeEpoch: Number(s?.worktreeEpoch || 0),
    isGitWorktree: Boolean(s?.isGitWorktree),
    updatedAt: String(s?.updatedAt || ''),
  }));

  const runningTasks = tasks.filter(t => t.canStop).length;
  return {
    ok: true,
    workspaceId: safeWs,
    counts: {
      runningTasks,
      totalTasks: tasks.length,
      pendingCredentialPrompts: credentialPrompts.length,
      teleportBundles: normalizedBundles.filter(b => !b.expired).length,
      activeSessions: sessions.length,
    },
    tasks,
    credentialPrompts,
    teleportBundles: normalizedBundles,
    sessions,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

