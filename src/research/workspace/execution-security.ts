/**
 * Pure runtime-agnostic execution security policy, sandboxed spawn helpers,
 * portable teleport/resume bundles, and IDE bridge config builders.
 */

export type PermissionMode = 'ask' | 'auto' | 'plan' | 'read-only';
export type PortableSurface = 'web' | 'cli' | 'ide' | 'desktop';

export interface PermissionPolicy {
  mode: PermissionMode;
  sandboxEnabled: boolean;
  networkIsolated: boolean;
  allowCompoundShellInSandbox: boolean;
  allowRules: string[];
  askRules: string[];
  denyRules: string[];
}

export const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: string[] = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.config/gcloud',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.docker/config.json',
  '.kube/config',
];

export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = {
  mode: 'auto',
  sandboxEnabled: true,
  networkIsolated: true,
  allowCompoundShellInSandbox: false,
  allowRules: ['code_localize', 'code_plan', 'code_glob', 'code_grep', 'code_read_file', 'code_diagnostics', 'code_diff', 'code_lsp_*'],
  askRules: ['code_git_pr'],
  denyRules: ['rm -rf /', 'sudo *', 'curl * | sh', 'wget * | sh', '**/.env', '**/.env.*', '**/id_rsa'],
};

const HARD_BLOCK_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-z]*r[a-z]*f?\s+\/(?:\s|$)/i, reason: 'Blocked catastrophic root filesystem deletion.' },
  { pattern: /\bmkfs(?:\.[a-z0-9]+)?\b/i, reason: 'Blocked filesystem formatting command.' },
  { pattern: /\bdd\s+if=.*\bof=\/dev\//i, reason: 'Blocked raw block device overwrite.' },
  { pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'Blocked fork bomb payload.' },
  { pattern: /\b(?:curl|wget)\b[^|]*\|\s*(?:ba)?sh\b/i, reason: 'Blocked remote pipe-to-shell execution.' },
  { pattern: /\bsudo\b/i, reason: 'Privilege escalation (sudo) is blocked inside sandbox.' },
];

const SECRET_ENV_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|PRIVATE|COOKIE|BEARER)/i;

export function normalizePermissionMode(raw = 'auto'): PermissionMode {
  const s = String(raw || 'auto').trim().toLowerCase();
  if (s === 'ask' || s === 'auto' || s === 'plan' || s === 'read-only') return s;
  if (s === 'readonly' || s === 'read_only') return 'read-only';
  return 'auto';
}

export function normalizePermissionPolicy(raw: Partial<PermissionPolicy> = {}): PermissionPolicy {
  const cleanList = (arr: any, fallback: string[]) =>
    Array.isArray(arr) ? arr.map(x => String(x || '').trim()).filter(Boolean).slice(0, 64) : [...fallback];

  return {
    mode: normalizePermissionMode(raw?.mode ?? DEFAULT_PERMISSION_POLICY.mode),
    sandboxEnabled: raw?.sandboxEnabled !== false,
    networkIsolated: raw?.networkIsolated !== false,
    allowCompoundShellInSandbox: Boolean(raw?.allowCompoundShellInSandbox),
    allowRules: cleanList(raw?.allowRules, DEFAULT_PERMISSION_POLICY.allowRules),
    askRules: cleanList(raw?.askRules, DEFAULT_PERMISSION_POLICY.askRules),
    denyRules: cleanList(raw?.denyRules, DEFAULT_PERMISSION_POLICY.denyRules),
  };
}

export function normalizePortableSurface(raw = 'web'): PortableSurface {
  const s = String(raw || 'web').trim().toLowerCase();
  if (s === 'web' || s === 'cli' || s === 'ide' || s === 'desktop') return s;
  return 'web';
}

export function detectHardBlockedCommand(commandLine = ''): { blocked: boolean; reason: string } {
  const cmd = String(commandLine || '').trim();
  if (!cmd) return { blocked: false, reason: '' };
  for (const rule of HARD_BLOCK_PATTERNS) {
    if (rule.pattern.test(cmd)) {
      return { blocked: true, reason: rule.reason };
    }
  }
  return { blocked: false, reason: '' };
}

function matchRulePattern(value = '', pattern = ''): boolean {
  const cleanVal = String(value || '').trim();
  const cleanPat = String(pattern || '').trim();
  if (!cleanPat) return false;
  if (cleanPat === '*' || cleanPat === cleanVal) return true;
  const rx = new RegExp(
    `^${cleanPat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '::GLOBSTAR::')
      .replace(/\*/g, '[^\\s]*')
      .replace(/::GLOBSTAR::/g, '.*')
      .replace(/\?/g, '.')}$`,
    'i'
  );
  return rx.test(cleanVal);
}

export function evaluateExecutionPermission(
  policy: Partial<PermissionPolicy> = DEFAULT_PERMISSION_POLICY,
  {
    toolName = '',
    subject = '',
    commandLine = '',
    isEdit = false,
  }: { toolName?: string; subject?: string; commandLine?: string; isEdit?: boolean } = {}
): { decision: 'allow' | 'ask' | 'deny'; matchedRule: string; reason: string } {
  const norm = normalizePermissionPolicy(policy);
  const effectiveCmd = String(commandLine || subject || '').trim();

  if (effectiveCmd) {
    const hard = detectHardBlockedCommand(effectiveCmd);
    if (hard.blocked) {
      return { decision: 'deny', matchedRule: 'hard-block', reason: hard.reason };
    }
  }

  for (const rule of norm.denyRules) {
    if (matchRulePattern(subject, rule) || matchRulePattern(effectiveCmd, rule) || matchRulePattern(toolName, rule)) {
      return { decision: 'deny', matchedRule: rule, reason: `Blocked by deny rule "${rule}".` };
    }
  }

  for (const rule of norm.askRules) {
    if (matchRulePattern(toolName, rule) || matchRulePattern(effectiveCmd, rule) || matchRulePattern(subject, rule)) {
      return { decision: 'ask', matchedRule: rule, reason: `Requires confirmation per ask rule "${rule}".` };
    }
  }

  if ((norm.mode === 'plan' || norm.mode === 'read-only') && isEdit) {
    return {
      decision: 'deny',
      matchedRule: `mode:${norm.mode}`,
      reason: `Edits are disabled in "${norm.mode}" mode.`,
    };
  }

  for (const rule of norm.allowRules) {
    if (matchRulePattern(toolName, rule) || matchRulePattern(effectiveCmd, rule) || matchRulePattern(subject, rule)) {
      return { decision: 'allow', matchedRule: rule, reason: `Allowed by rule "${rule}".` };
    }
  }

  if (norm.mode === 'ask' && (isEdit || toolName === 'code_exec')) {
    return { decision: 'ask', matchedRule: 'mode:ask', reason: 'Interactive ask mode requires confirmation.' };
  }

  return { decision: 'allow', matchedRule: `mode:${norm.mode}`, reason: `Allowed in ${norm.mode} mode.` };
}

export function sanitizeSandboxEnv(env: Record<string, any> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (v === undefined || v === null) continue;
    if (SECRET_ENV_RE.test(k)) continue;
    out[k] = String(v);
  }
  out.CI = out.CI || '1';
  out.NO_COLOR = out.NO_COLOR || '1';
  return out;
}

export function buildSandboxedSpawnSpec({
  backend = 'constrained_exec',
  worktreeDir = '',
  execCwd = '',
  command = '',
  args = [],
  cwd = '',
  homeDir = '',
  existingCredPaths = [],
  sandboxEnabled = true,
  networkIsolated = true,
  allowLocalPorts = [],
  allowCompoundShell = false,
  compoundCommandLine = '',
  deniedPaths = [],
}: {
  backend?: string;
  worktreeDir?: string;
  execCwd?: string;
  command?: string;
  args?: string[];
  cwd?: string;
  homeDir?: string;
  existingCredPaths?: string[];
  sandboxEnabled?: boolean;
  networkIsolated?: boolean;
  allowLocalPorts?: number[];
  allowCompoundShell?: boolean;
  compoundCommandLine?: string;
  deniedPaths?: string[];
} = {}) {
  const cleanCmd = String(command || '').trim();
  const cleanArgs = Array.isArray(args) ? args.map(String) : [];
  const useCompound = Boolean(allowCompoundShell && String(compoundCommandLine || '').trim());
  const spawnCommand = useCompound ? '/bin/sh' : cleanCmd;
  const spawnArgs = useCompound ? ['-c', String(compoundCommandLine).trim()] : cleanArgs;
  const effectiveCwd = String(execCwd || cwd || worktreeDir || '');
  const mergedDenied = [
    ...(Array.isArray(existingCredPaths) ? existingCredPaths.map(String) : []),
    ...(Array.isArray(deniedPaths) ? deniedPaths.map(String) : []),
  ];

  return {
    spawnCommand,
    spawnArgs,
    command: cleanCmd,
    args: cleanArgs,
    cwd: effectiveCwd,
    worktreeDir: String(worktreeDir || ''),
    homeDir: String(homeDir || ''),
    sandboxEnabled: Boolean(sandboxEnabled),
    networkIsolated: Boolean(networkIsolated),
    allowLocalPorts: Array.isArray(allowLocalPorts) ? allowLocalPorts : [],
    deniedPaths: mergedDenied,
    wrapped: useCompound,
    backend: String(backend || (sandboxEnabled ? 'constrained_exec' : 'unrestricted')),
  };
}

export function buildTeleportSessionBundle({
  sessionId = '',
  workspaceId = 'default',
  branch = '',
  sourceSurface = 'web',
  targetSurface = 'cli',
  threadId = 'thread-coordinator',
  threadTitle = 'Coordinator',
  recentTurns = [],
  modifiedFiles = [],
}: Record<string, any> = {}) {
  const id = `tp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const code = id.slice(3, 11).toUpperCase();
  return {
    version: 1,
    bundleId: id,
    code,
    sessionId: String(sessionId || '').trim(),
    workspaceId: String(workspaceId || 'default').trim(),
    branch: String(branch || '').trim(),
    sourceSurface: normalizePortableSurface(sourceSurface),
    targetSurface: normalizePortableSurface(targetSurface),
    threadId: String(threadId || 'thread-coordinator').trim(),
    threadTitle: String(threadTitle || 'Coordinator').trim().slice(0, 120),
    recentTurns: Array.isArray(recentTurns) ? recentTurns.slice(-20) : [],
    modifiedFiles: Array.isArray(modifiedFiles) ? modifiedFiles.map(String).slice(0, 100) : [],
    createdAt: new Date().toISOString(),
  };
}

export function validateTeleportSessionBundle(raw: any) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Teleport bundle is not valid JSON.', bundle: null };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Teleport bundle must be an object.', bundle: null };
  }
  if (!obj.sessionId && !obj.bundleId) {
    return { ok: false, error: 'Teleport bundle is missing sessionId/bundleId.', bundle: null };
  }
  return {
    ok: true,
    bundle: {
      ...obj,
      sourceSurface: normalizePortableSurface(obj.sourceSurface),
      targetSurface: normalizePortableSurface(obj.targetSurface),
    },
  };
}

export function buildIdeIntegrationConfig(ide = 'vscode', origin = 'http://localhost:3000') {
  const cleanIde = String(ide || 'vscode').trim().toLowerCase();
  const cleanOrigin = String(origin || 'http://localhost:3000').replace(/\/+$/, '');
  const mcpUrl = `${cleanOrigin}/api/mcp`;

  if (cleanIde === 'cursor' || cleanIde === 'windsurf') {
    return {
      ide: cleanIde,
      filename: `.${cleanIde}/mcp.json`,
      config: { mcpServers: { aikb: { url: mcpUrl } } },
    };
  }
  if (cleanIde === 'jetbrains') {
    return {
      ide: 'jetbrains',
      filename: 'aikb-mcp.json',
      config: { servers: [{ name: 'aikb', transport: 'http', url: mcpUrl }] },
    };
  }
  return {
    ide: 'vscode',
    filename: '.vscode/mcp.json',
    config: { servers: { aikb: { type: 'http', url: mcpUrl } } },
  };
}
