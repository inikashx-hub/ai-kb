import crypto from 'node:crypto';

export type PermissionMode = 'auto' | 'manual' | 'plan' | 'acceptEdits' | 'read_only';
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
  allowCompoundShellInSandbox: false,
  allowLocalPorts: [3000, 5173, 8080],
  egressAllowlist: [],
  preferMicroVm: true,
  allowRules: [],
  askRules: [],
  denyRules: [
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
  { re: /\b(?:sudo|su\s+-|chmod\s+777\s+\/|chown\s+-R\s+root)\b/i, reason: 'Privilege escalation command is blocked.' },
  { re: /\b(?:cat|head|tail|less|more|grep|sed|awk)\b[^;\n]*(?:\/etc\/shadow|\.ssh\/id_|\.aws\/credentials|\.git-credentials)/i, reason: 'Reading sensitive credential files is blocked.' },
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

export function normalizePermissionMode(raw: unknown): PermissionMode {
  const s = String(raw ?? '').trim();
  const lower = s.toLowerCase();
  if (lower === 'auto') return 'auto';
  if (lower === 'manual' || lower === 'ask' || lower === 'default') return 'manual';
  if (lower === 'plan') return 'plan';
  if (lower === 'acceptedits' || lower === 'accept_edits' || lower === 'accept-edits') return 'acceptEdits';
  if (lower === 'read_only' || lower === 'readonly' || lower === 'read-only') return 'read_only';
  // Never allow bypass/yolo/skip modes; fail safe to manual.
  if (lower.includes('bypass') || lower.includes('yolo') || lower.includes('skip') || lower.includes('unsafe')) {
    return 'manual';
  }
  return 'auto';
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
    if (host === 'localhost' || host === '127.0.0.1' || host === '169.254.169.254' || host.endsWith('.internal')) continue;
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

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___DOUBLE_STAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/___DOUBLE_STAR___/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function ruleMatches(rule: string, toolName: string, subject: string, isRead: boolean, isEdit: boolean): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;
  const idx = trimmed.indexOf(':');
  const prefix = idx >= 0 ? trimmed.slice(0, idx).toLowerCase().trim() : '';
  const pattern = idx >= 0 ? trimmed.slice(idx + 1).trim() : trimmed;
  const cleanSubj = subject.replace(/\\/g, '/').trim();

  if (prefix) {
    if (prefix === 'read' && !isRead && toolName !== 'code_read_file') return false;
    if (prefix === 'edit' && !isEdit && !['code_write_file', 'code_edit_file', 'code_apply_patch'].includes(toolName)) return false;
    if (prefix === 'bash' && !['code_exec', 'bash', 'sh', 'shell'].includes(toolName.toLowerCase())) return false;
    if (!['read', 'edit', 'bash', '*'].includes(prefix) && prefix !== toolName.toLowerCase()) return false;
  }

  if (prefix === 'bash' || toolName === 'code_exec') {
    if (!pattern) return false;
    if (pattern.includes('*')) return globToRegExp(pattern).test(cleanSubj);
    return cleanSubj.toLowerCase().includes(pattern.toLowerCase());
  }

  if (pattern.includes('*') || pattern.includes('?')) {
    return globToRegExp(pattern).test(cleanSubj);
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
    if (toolName === 'code_exec' && !SAFE_AUTO_EXEC_RE.test(cmdLine)) {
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
    if (ruleMatches(r, toolName, subject, isRead, isEdit)) {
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
    if (policy.mode === 'auto' && SAFE_AUTO_EXEC_RE.test(cmdLine)) {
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
      bwrapArgs.push('--tmpfs', p);
    }
    bwrapArgs.push('--', command, ...args);
    return {
      spawnCommand: 'bwrap',
      spawnArgs: bwrapArgs,
      backend: 'bwrap',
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
      netRule,
      denyLines,
      `(allow file-write* (subpath "${esc(worktreeDir)}") (subpath "/tmp") (subpath "/private/tmp"))`,
    ]
      .filter(Boolean)
      .join('\n');
    return {
      spawnCommand: 'sandbox-exec',
      spawnArgs: ['-p', profile, command, ...args],
      backend: 'sandbox-exec',
      osIsolated: true,
      networkPolicy: sandlockProfile.networkPolicy,
      sandlockProfile,
    };
  }

  return {
    spawnCommand: command,
    spawnArgs: args,
    backend: backend === 'landlock_seccomp' ? 'landlock_seccomp' : 'constrained_exec',
    osIsolated: backend === 'landlock_seccomp',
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

export function buildTeleportSessionBundle(input: Partial<TeleportSessionBundle> = {}): TeleportSessionBundle {
  const now = Date.now();
  const createdAt = input.createdAt || new Date(now).toISOString();
  const expiresAt = input.expiresAt || new Date(now + 24 * 60 * 60 * 1000).toISOString();
  const base: Omit<TeleportSessionBundle, 'digest'> = {
    version: 1,
    bundleId: String(input.bundleId || `tp_${crypto.randomBytes(6).toString('hex')}`),
    handoffCode: String(input.handoffCode || `AIKB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`),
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
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify(base))
    .digest('hex');
  return { ...base, digest };
}

export function validateTeleportSessionBundle(
  raw: unknown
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
  const expMs = Date.parse(String(obj.expiresAt || ''));
  if (Number.isFinite(expMs) && expMs < Date.now()) {
    return { ok: false, error: 'Teleport bundle has expired.' };
  }
  const bundle: TeleportSessionBundle = {
    version: Number(obj.version || 1),
    bundleId: String(obj.bundleId),
    handoffCode: String(obj.handoffCode),
    createdAt: String(obj.createdAt || new Date().toISOString()),
    expiresAt: String(obj.expiresAt || new Date(Date.now() + 3600_000).toISOString()),
    sourceSurface: normalizePortableSurface(obj.sourceSurface),
    targetSurface: normalizePortableSurface(obj.targetSurface),
    workspaceId: String(obj.workspaceId),
    sessionId: String(obj.sessionId || ''),
    title: String(obj.title || 'Coding Session').slice(0, 160),
    branch: String(obj.branch || 'main').slice(0, 120),
    baseRef: String(obj.baseRef || 'HEAD').slice(0, 120),
    permissionMode: normalizePermissionMode(obj.permissionMode || 'auto'),
    allowRules: normalizeRulesList(obj.allowRules),
    askRules: normalizeRulesList(obj.askRules),
    denyRules: normalizeRulesList(obj.denyRules),
    threadId: String(obj.threadId || 'thread-coordinator').slice(0, 120),
    threadTitle: String(obj.threadTitle || 'Coordinator').slice(0, 160),
    recentTurns: Array.isArray(obj.recentTurns) ? obj.recentTurns.slice(-16) : [],
    modifiedFiles: Array.isArray(obj.modifiedFiles) ? obj.modifiedFiles.map((f: any) => String(f)).slice(0, 100) : [],
    diffSummary: {
      totalFiles: Number(obj.diffSummary?.totalFiles || 0),
      totalAdditions: Number(obj.diffSummary?.totalAdditions || 0),
      totalDeletions: Number(obj.diffSummary?.totalDeletions || 0),
    },
    diagnosticsSummary: {
      errorCount: Number(obj.diagnosticsSummary?.errorCount || 0),
      warningCount: Number(obj.diagnosticsSummary?.warningCount || 0),
    },
    digest: String(obj.digest || ''),
    ...(typeof obj.serverSignature === 'string' && obj.serverSignature
      ? { serverSignature: obj.serverSignature }
      : {}),
  };
  return { ok: true, bundle };
}

export function buildIdeIntegrationConfig(ide = 'vscode', origin = 'http://localhost:3000') {
  const cleanIde = String(ide || 'vscode').toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
  const cleanOrigin = String(origin || 'http://localhost:3000').replace(/\/+$/, '');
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
