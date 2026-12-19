/**
 * Pure runtime-agnostic Execution Security, Session Permission Modes,
 * Fine-Grained Pattern Rules (e.g. Bash(npm test:*)), OS-Level Sandbox Specs,
 * Local CLI / IDE Extension Descriptors, and Cross-Surface Teleport / Resume Bundles.
 * Zero Node/DOM globals.
 */

export type PermissionMode = 'manual' | 'accept_edits' | 'auto_bypass';

export const PERMISSION_MODES: PermissionMode[] = ['manual', 'accept_edits', 'auto_bypass'];

export type RuleAction = 'allow' | 'ask' | 'deny';

export type RuleToolClass = 'Bash' | 'Edit' | 'Write' | 'Read' | 'Web' | 'MCP' | 'Any';

export interface PermissionPatternRule {
  id: string;
  action: RuleAction;
  tool: RuleToolClass;
  pattern: string;
  raw: string;
  description?: string;
}

export interface PermissionPolicy {
  mode: PermissionMode;
  sandboxEnabled: boolean;
  allowCompoundShellInSandbox: boolean;
  networkIsolated: boolean;
  allowLocalPorts?: number[];
  allowRules: string[];
  askRules: string[];
  denyRules: string[];
  updatedAt?: string;
}

export interface ExecutionPermissionEvaluation {
  decision: RuleAction;
  mode: PermissionMode;
  matchedRule: string;
  reason: string;
  hardBlocked: boolean;
  toolClass: RuleToolClass;
  subject: string;
}

export type OsSandboxBackendId = 'bwrap' | 'sandbox-exec' | 'unshare' | 'constrained_exec';

export interface OsSandboxCapabilities {
  backend: OsSandboxBackendId;
  label: string;
  osIsolated: boolean;
  supportsCompoundShell: boolean;
  networkIsolated: boolean;
  filesystemConfined: boolean;
  availableBinaries: string[];
  notes: string;
}

export type PortableSurface = 'web' | 'cli' | 'desktop' | 'vscode' | 'jetbrains';

export const PORTABLE_SURFACES: PortableSurface[] = ['web', 'cli', 'desktop', 'vscode', 'jetbrains'];

export interface TeleportSessionBundle {
  schemaVersion: 'aikb.teleport.v1';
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
  askRules?: string[];
  denyRules: string[];
  threadId: string;
  threadTitle: string;
  recentTurns: Array<{ role: 'user' | 'assistant'; text: string; at?: string }>;
  modifiedFiles: string[];
  diffSummary: { totalFiles: number; totalAdditions: number; totalDeletions: number };
  diagnosticsSummary: { errorCount: number; warningCount: number };
  digest: string;
  serverSignature?: string;
}

export interface IdeIntegrationConfig {
  ide: 'vscode' | 'jetbrains';
  displayName: string;
  extensionId: string;
  version: string;
  endpoints: {
    sessions: string;
    diff: string;
    diagnostics: string;
    exec: string;
    policy: string;
    teleport: string;
    resume: string;
  };
  commands: Array<{ id: string; title: string; keybinding?: string; apiPath: string }>;
  manifestJson: string;
  usageSteps: string[];
}

export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = {
  mode: 'manual',
  sandboxEnabled: true,
  allowCompoundShellInSandbox: true,
  networkIsolated: true,
  allowRules: [
    'Read(**)',
    'Bash(git status:*)',
    'Bash(git diff:*)',
    'Bash(git log:*)',
    'Bash(git rev-parse:*)',
    'Bash(ls:*)',
    'Bash(pwd)',
  ],
  askRules: [
    'Bash(npm install:*)',
    'Bash(git push:*)',
    'Bash(git reset:*)',
  ],
  denyRules: [
    'Bash(rm -rf /:*)',
    'Bash(rm -rf /*:*)',
    'Bash(rm -rf ~:*)',
    'Bash(sudo:*)',
    'Bash(chmod 777 /:*)',
    'Bash(curl * | sh)',
    'Bash(wget * | sh)',
    'Read(**/.env)',
    'Read(**/.ssh/**)',
    'Edit(**/.git/**)',
    'Write(**/.git/**)',
  ],
};

// Always hard-blocked regardless of permission mode or allow rules.
const HARD_BLOCK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME\b)/i, reason: 'Destructive recursive deletion targeting root or home directory.' },
  { re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/i, reason: 'Fork bomb pattern detected.' },
  { re: /\bmkfs(?:\.[a-z0-9]+)?\b/i, reason: 'Filesystem format command is hard-blocked.' },
  { re: /\bdd\s+[^#\n]*of=\/dev\//i, reason: 'Direct raw block-device write is hard-blocked.' },
  { re: /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:ba|z|da)?sh\b/i, reason: 'Piping remote download directly to shell is hard-blocked.' },
  { re: /\b(?:shutdown|reboot|poweroff|halt)\b/i, reason: 'Host power/control command is hard-blocked.' },
  { re: /\/etc\/(?:shadow|sudoers)\b/i, reason: 'Protected system credential path is hard-blocked.' },
  { re: /~\/\.ssh\/|\/\.ssh\/id_(?:rsa|ed25519|ecdsa)\b/i, reason: 'Private SSH key access is hard-blocked.' },
  { re: /\bprintenv\b|\benv\s*(?:\||;|&&|\|\||$)/i, reason: 'Dumping raw environment secrets is hard-blocked.' },
  { re: /\bnode\b[^\n]*\bprocess\.env\b|\bpython3?\b[^\n]*\bos\.environ\b/i, reason: 'Inline script environment secret dump is hard-blocked.' },
  { re: /\b(?:cat|head|tail|less|more|grep|rg|awk|sed)\s+(?:[^|;\n]*[\s/'"])?\.env(?:\.[a-z0-9_-]+)?(?=$|[\s'"|;])/i, reason: 'Direct shell read of .env secrets is hard-blocked.' },
];

export function normalizePermissionMode(raw = ''): PermissionMode {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'accept_edits' || s === 'acceptedits' || s === 'accept' || s === 'edits') return 'accept_edits';
  if (s === 'auto_bypass' || s === 'autobypass' || s === 'auto' || s === 'bypass' || s === 'yolo') return 'auto_bypass';
  return 'manual';
}

export function getPermissionModeLabel(mode: PermissionMode): string {
  if (mode === 'accept_edits') return 'Accept Edits';
  if (mode === 'auto_bypass') return 'Auto / Bypass';
  return 'Manual';
}

export function normalizePortableSurface(raw = ''): PortableSurface {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'cli' || s === 'terminal') return 'cli';
  if (s === 'desktop' || s === 'app') return 'desktop';
  if (s === 'vscode' || s === 'vs_code' || s === 'code') return 'vscode';
  if (s === 'jetbrains' || s === 'intellij' || s === 'webstorm' || s === 'pycharm') return 'jetbrains';
  return 'web';
}

function normalizeToolClass(raw = ''): RuleToolClass {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'bash' || s === 'exec' || s === 'shell' || s === 'code_exec' || s === 'terminal') return 'Bash';
  if (s === 'edit' || s === 'code_edit_file' || s === 'code_apply_patch' || s === 'patch') return 'Edit';
  if (s === 'write' || s === 'code_write_file') return 'Write';
  if (s === 'read' || s === 'code_read_file' || s === 'code_glob' || s === 'code_grep') return 'Read';
  if (s === 'web' || s === 'fetch' || s === 'browser') return 'Web';
  if (s === 'mcp') return 'MCP';
  return 'Any';
}

/**
 * Parse a rule string such as `Bash(npm test:*)`, `Edit(src/**)`, or `deny:Bash(rm -rf:*)`.
 */
export function parsePermissionRule(rawRule = '', defaultAction: RuleAction = 'allow'): PermissionPatternRule | null {
  let raw = String(rawRule || '').trim();
  if (!raw || raw.length > 200) return null;

  let action: RuleAction = defaultAction;
  const prefixMatch = raw.match(/^(allow|ask|deny)\s*:\s*(.+)$/i);
  if (prefixMatch) {
    action = prefixMatch[1].toLowerCase() as RuleAction;
    raw = prefixMatch[2].trim();
  }

  const fnMatch = raw.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*\((.*)\)\s*$/);
  if (!fnMatch) {
    // Allow shorthand like "npm test:*" -> Bash(npm test:*)
    if (/^[a-zA-Z0-9._/*:= -]+$/.test(raw)) {
      const normalized = `Bash(${raw})`;
      return {
        id: `${action}:${normalized.toLowerCase()}`,
        action,
        tool: 'Bash',
        pattern: raw,
        raw: normalized,
      };
    }
    return null;
  }

  const rawTool = fnMatch[1];
  const tool = normalizeToolClass(rawTool);
  const pattern = fnMatch[2].trim();
  if (!pattern) return null;

  // Support granular MCP tool parameter rules, e.g. mcp__github__create_pull_request(repo:acme/*)
  if (/^mcp__/i.test(rawTool)) {
    const qualifiedPattern = `${rawTool.toLowerCase()}(${pattern})`;
    return {
      id: `${action}:MCP:${qualifiedPattern.toLowerCase()}`,
      action,
      tool: 'MCP',
      pattern: qualifiedPattern,
      raw: `${rawTool}(${pattern})`,
    };
  }

  return {
    id: `${action}:${tool}:${pattern.toLowerCase()}`,
    action,
    tool,
    pattern,
    raw: `${tool}(${pattern})`,
  };
}

function escapeRegExp(str = ''): string {
  return str.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match a pattern like `npm test:*`, `git status`, `src/**`, `*.ts` against a subject string.
 */
export function matchPermissionPattern(pattern = '', subject = ''): boolean {
  const pat = String(pattern || '').trim();
  const sub = String(subject || '').trim();
  if (!pat) return false;
  if (pat === '*' || pat === '**' || pat === '**/*') return true;

  // Claude-Code prefix wildcard syntax: `npm test:*` matches `npm test` and `npm test --watch`
  if (pat.endsWith(':*')) {
    const prefix = pat.slice(0, -2).trim();
    if (!prefix) return true;
    const prefixRe = new RegExp(`^${escapeRegExp(prefix).replace(/\*/g, '.*')}(?:\\s|$|/)`, 'i');
    if (prefixRe.test(sub)) return true;
    return sub.toLowerCase() === prefix.toLowerCase();
  }

  // Glob-style matching
  let rx = '^';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '*') {
      if (pat[i + 1] === '*') {
        if (pat[i + 2] === '/') {
          rx += '(?:.*/)?';
          i += 2;
        } else {
          rx += '.*';
          i += 1;
        }
      } else {
        rx += '.*';
      }
    } else if (ch === '?') {
      rx += '.';
    } else {
      rx += escapeRegExp(ch);
    }
  }
  rx += '$';
  return new RegExp(rx, 'i').test(sub);
}

/**
 * Check for unconditional hard-blocked shell command patterns.
 */
export function detectHardBlockedCommand(commandLine = ''): { blocked: boolean; reason: string } {
  const text = String(commandLine || '').trim();
  if (!text) return { blocked: false, reason: '' };
  for (const item of HARD_BLOCK_PATTERNS) {
    if (item.re.test(text)) {
      return { blocked: true, reason: item.reason };
    }
  }
  return { blocked: false, reason: '' };
}

/**
 * Evaluate a tool/command request against the active permission policy.
 * Precedence: Hard-block > Deny rules > Ask rules > Allow rules > Session Mode default.
 */
export function evaluateExecutionPermission(
  policyInput: Partial<PermissionPolicy> | null | undefined,
  req: {
    toolName: string;
    subject: string;
    commandLine?: string;
    toolArgs?: Record<string, any>;
    isEdit?: boolean;
    isRead?: boolean;
    sandboxed?: boolean;
  }
): ExecutionPermissionEvaluation {
  const mode = normalizePermissionMode(policyInput?.mode || 'manual');
  const rawToolLower = String(req.toolName || '').trim().toLowerCase();
  const isMcpCall = rawToolLower.startsWith('mcp__');
  const toolClass = isMcpCall ? 'MCP' : normalizeToolClass(req.toolName);
  const subject = String(req.subject || req.commandLine || '').trim();
  const effectiveCmd = String(req.commandLine || (toolClass === 'Bash' ? subject : '')).trim();

  if (toolClass === 'Bash' || effectiveCmd) {
    const hard = detectHardBlockedCommand(effectiveCmd);
    if (hard.blocked) {
      return {
        decision: 'deny',
        mode,
        matchedRule: 'HARD_BLOCK',
        reason: hard.reason,
        hardBlocked: true,
        toolClass: 'Bash',
        subject,
      };
    }
  }

  const compileList = (list: string[] | undefined, act: RuleAction): PermissionPatternRule[] =>
    (Array.isArray(list) ? list : [])
      .map(r => parsePermissionRule(r, act))
      .filter((x): x is PermissionPatternRule => Boolean(x));

  const denyRules = compileList(policyInput?.denyRules ?? DEFAULT_PERMISSION_POLICY.denyRules, 'deny');
  const askRules = compileList(policyInput?.askRules ?? DEFAULT_PERMISSION_POLICY.askRules, 'ask');
  const allowRules = compileList(policyInput?.allowRules ?? DEFAULT_PERMISSION_POLICY.allowRules, 'allow');

  const matchesRule = (rule: PermissionPatternRule): boolean => {
    if (rule.tool !== 'Any' && rule.tool !== toolClass) return false;
    // Granular MCP parameter match: mcp__server__tool(param:pattern)
    if (rule.tool === 'MCP' && isMcpCall) {
      const m = rule.pattern.match(/^(mcp__[a-z0-9_-]+)\(([^:]+):(.*)\)$/i);
      if (m) {
        const [, ruleTool, paramKey, paramPattern] = m;
        if (ruleTool.toLowerCase() !== rawToolLower) return false;
        const val = req.toolArgs && typeof req.toolArgs === 'object' ? req.toolArgs[paramKey.trim()] : undefined;
        if (val === undefined || val === null) return false;
        return matchPermissionPattern(paramPattern.trim(), String(val));
      }
      if (/^mcp__/i.test(rule.pattern)) {
        return matchPermissionPattern(rule.pattern, rawToolLower);
      }
    }
    return matchPermissionPattern(rule.pattern, subject);
  };

  for (const r of denyRules) {
    if (matchesRule(r)) {
      return {
        decision: 'deny',
        mode,
        matchedRule: r.raw,
        reason: `Blocked by deny rule ${r.raw}.`,
        hardBlocked: false,
        toolClass,
        subject,
      };
    }
  }

  for (const r of askRules) {
    if (matchesRule(r)) {
      return {
        decision: 'ask',
        mode,
        matchedRule: r.raw,
        reason: `Explicit confirmation required by rule ${r.raw}.`,
        hardBlocked: false,
        toolClass,
        subject,
      };
    }
  }

  for (const r of allowRules) {
    if (matchesRule(r)) {
      return {
        decision: 'allow',
        mode,
        matchedRule: r.raw,
        reason: `Allowed by rule ${r.raw}.`,
        hardBlocked: false,
        toolClass,
        subject,
      };
    }
  }

  // Fallback to session permission mode default
  const isRead = Boolean(req.isRead || toolClass === 'Read');
  const isEdit = Boolean(req.isEdit || toolClass === 'Edit' || toolClass === 'Write');

  if (isRead) {
    return {
      decision: 'allow',
      mode,
      matchedRule: `mode:${mode}:read`,
      reason: 'Read-only inspection is allowed in all permission modes.',
      hardBlocked: false,
      toolClass,
      subject,
    };
  }

  if (mode === 'auto_bypass') {
    return {
      decision: 'allow',
      mode,
      matchedRule: 'mode:auto_bypass',
      reason: req.sandboxed
        ? 'Allowed in Auto/Bypass mode inside OS sandbox.'
        : 'Allowed in Auto/Bypass mode (hard-blocks remain active).',
      hardBlocked: false,
      toolClass,
      subject,
    };
  }

  if (mode === 'accept_edits' && isEdit) {
    return {
      decision: 'allow',
      mode,
      matchedRule: 'mode:accept_edits',
      reason: 'File edits are auto-accepted in Accept Edits mode.',
      hardBlocked: false,
      toolClass,
      subject,
    };
  }

  return {
    decision: 'ask',
    mode,
    matchedRule: `mode:${mode}`,
    reason:
      mode === 'accept_edits'
        ? `Command "${subject.slice(0, 48)}" requires approval in Accept Edits mode (add an allow rule to auto-run).`
        : `Requires approval in Manual mode (no matching allow rule).`,
    hardBlocked: false,
    toolClass,
    subject,
  };
}

/**
 * Strip sensitive secret/token environment variables before spawning sandboxed child processes.
 */
export function sanitizeSandboxEnv(envObj: Record<string, string | undefined> = {}): Record<string, string> {
  const secretKeyRe = /(?:api[_-]?key|token|secret|password|passwd|private[_-]?key|database[_-]?url|redis[_-]?url|aws_|gcp_|service[_-]?account|cookie|authorization)/i;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(envObj)) {
    if (v === undefined) continue;
    if (secretKeyRe.test(k)) continue;
    out[k] = String(v);
  }
  out.CI = '1';
  out.GIT_TERMINAL_PROMPT = '0';
  return out;
}

/**
 * Build a strictly parameterized (shell: false) spawn specification for an OS sandbox backend.
 * Never constructs an interpolated host shell string.
 */
export const SANDBOX_DENIED_CREDENTIAL_SUBPATHS = [
  '.ssh',
  '.aws',
  '.config/gcloud',
  '.azure',
  '.gnupg',
  '.kube',
  '.docker',
  '.netrc',
  '.npmrc',
  '.pypirc',
] as const;

export function buildSandboxedSpawnSpec(opts: {
  backend: OsSandboxBackendId;
  worktreeDir: string;
  execCwd: string;
  command: string;
  args: string[];
  homeDir?: string;
  existingCredPaths?: string[];
  networkIsolated?: boolean;
  allowLocalPorts?: number[];
  allowCompoundShell?: boolean;
  compoundCommandLine?: string;
}): {
  spawnCommand: string;
  spawnArgs: string[];
  osIsolated: boolean;
  usedCompoundShell: boolean;
  backend: OsSandboxBackendId;
} {
  const {
    backend,
    worktreeDir,
    execCwd,
    command,
    args,
    homeDir = '',
    existingCredPaths = [],
    networkIsolated = true,
    allowLocalPorts = [],
    allowCompoundShell = false,
    compoundCommandLine = '',
  } = opts;
  const cleanArgs = Array.isArray(args) ? args.map(a => String(a ?? '')) : [];
  const wantsCompound = Boolean(allowCompoundShell && compoundCommandLine && /[|&;<>]/.test(compoundCommandLine));
  const cleanPorts = Array.isArray(allowLocalPorts)
    ? Array.from(new Set(allowLocalPorts.map(p => Math.floor(Number(p))).filter(p => Number.isInteger(p) && p >= 1 && p <= 65535))).slice(0, 16)
    : [];
  const cleanHome = String(homeDir || '').replace(/\/+$/, '');

  if (backend === 'bwrap') {
    const bwrapArgs = [
      '--die-with-parent',
      '--new-session',
      '--ro-bind', '/usr', '/usr',
      '--ro-bind', '/bin', '/bin',
      '--ro-bind', '/lib', '/lib',
      '--ro-bind-try', '/lib64', '/lib64',
      '--ro-bind-try', '/etc', '/etc',
      '--proc', '/proc',
      '--dev', '/dev',
      '--tmpfs', '/tmp',
      '--bind', worktreeDir, worktreeDir,
      '--chdir', execCwd,
      ...(networkIsolated ? ['--unshare-net'] : []),
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-uts',
    ];
    // Deny access to local SSH keys, cloud logins, and credential stores inside sandboxed commands
    if (Array.isArray(existingCredPaths) && existingCredPaths.length > 0) {
      for (const credPath of existingCredPaths.slice(0, 16)) {
        const cleanCred = String(credPath || '').trim();
        if (cleanCred && cleanCred.startsWith('/') && !worktreeDir.startsWith(cleanCred)) {
          bwrapArgs.push('--tmpfs', cleanCred);
        }
      }
    }
    if (cleanHome) {
      bwrapArgs.push('--setenv', 'HOME', '/tmp');
    }
    bwrapArgs.push('--');
    if (wantsCompound) {
      bwrapArgs.push('/bin/bash', '-lc', compoundCommandLine);
      return { spawnCommand: 'bwrap', spawnArgs: bwrapArgs, osIsolated: true, usedCompoundShell: true, backend };
    }
    bwrapArgs.push(command, ...cleanArgs);
    return { spawnCommand: 'bwrap', spawnArgs: bwrapArgs, osIsolated: true, usedCompoundShell: false, backend };
  }

  if (backend === 'sandbox-exec') {
    const localPortRules =
      networkIsolated && cleanPorts.length > 0
        ? cleanPorts.map(p => `(allow network-outbound (remote ip "localhost:${p}"))`).join(' ')
        : '';
    const netClause = networkIsolated ? `(deny network*) ${localPortRules}`.trim() : '(allow network*)';
    const safeWorktree = worktreeDir.replace(/["\\]/g, '\\$&');
    const credReadDenies = cleanHome
      ? SANDBOX_DENIED_CREDENTIAL_SUBPATHS.map(rel => {
          const full = `${cleanHome}/${rel}`.replace(/["\\]/g, '\\$&');
          const kind = rel.startsWith('.') && (rel.endsWith('rc')) ? 'literal' : 'subpath';
          return `(deny file-read* (${kind} "${full}"))`;
        }).join(' ')
      : '';
    const profile = `(version 1) (allow default) (deny file-write*) (allow file-write* (subpath "${safeWorktree}") (subpath "/tmp") (subpath "/private/tmp")) ${credReadDenies} ${netClause}`.replace(/\s+/g, ' ').trim();
    const seArgs = ['-p', profile, '--'];
    if (wantsCompound) {
      seArgs.push('/bin/bash', '-lc', compoundCommandLine);
      return { spawnCommand: 'sandbox-exec', spawnArgs: seArgs, osIsolated: true, usedCompoundShell: true, backend };
    }
    seArgs.push(command, ...cleanArgs);
    return { spawnCommand: 'sandbox-exec', spawnArgs: seArgs, osIsolated: true, usedCompoundShell: false, backend };
  }

  if (backend === 'unshare') {
    const uArgs = [
      ...(networkIsolated ? ['--net'] : []),
      '--uts',
      '--ipc',
      '--map-root-user',
      '--',
      command,
      ...cleanArgs,
    ];
    return { spawnCommand: 'unshare', spawnArgs: uArgs, osIsolated: true, usedCompoundShell: false, backend };
  }

  return {
    spawnCommand: command,
    spawnArgs: cleanArgs,
    osIsolated: false,
    usedCompoundShell: false,
    backend: 'constrained_exec',
  };
}

/**
 * Compute a deterministic non-cryptographic FNV-1a + length hex digest (runtime-agnostic)
 * for pure client/server bundle integrity validation when Node crypto is unavailable.
 */
export function computePortableBundleDigest(payload: Omit<TeleportSessionBundle, 'digest'>): string {
  const canonical = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    bundleId: payload.bundleId,
    handoffCode: payload.handoffCode,
    expiresAt: payload.expiresAt,
    workspaceId: payload.workspaceId,
    sessionId: payload.sessionId,
    branch: payload.branch,
    baseRef: payload.baseRef,
    permissionMode: payload.permissionMode,
    allowRules: Array.isArray(payload.allowRules) ? payload.allowRules : [],
    askRules: Array.isArray(payload.askRules) ? payload.askRules : [],
    denyRules: Array.isArray(payload.denyRules) ? payload.denyRules : [],
    threadId: payload.threadId,
    recentTurns: payload.recentTurns,
    modifiedFiles: payload.modifiedFiles,
    diffSummary: payload.diffSummary || null,
    diagnosticsSummary: payload.diagnosticsSummary || null,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${canonical.length.toString(16).padStart(6, '0')}`;
}

export function buildTeleportSessionBundle(input: {
  bundleId: string;
  handoffCode: string;
  sourceSurface?: PortableSurface;
  targetSurface?: PortableSurface;
  workspaceId?: string;
  sessionId?: string;
  title?: string;
  branch?: string;
  baseRef?: string;
  permissionMode?: PermissionMode;
  allowRules?: string[];
  askRules?: string[];
  denyRules?: string[];
  threadId?: string;
  threadTitle?: string;
  recentTurns?: Array<{ role: 'user' | 'assistant'; text: string; at?: string }>;
  modifiedFiles?: string[];
  diffSummary?: { totalFiles: number; totalAdditions: number; totalDeletions: number };
  diagnosticsSummary?: { errorCount: number; warningCount: number };
  ttlMs?: number;
  nowMs?: number;
}): TeleportSessionBundle {
  const now = Number(input.nowMs) || Date.now();
  const ttl = Math.max(60_000, Math.min(7 * 86_400_000, Number(input.ttlMs) || 86_400_000));
  const base: Omit<TeleportSessionBundle, 'digest'> = {
    schemaVersion: 'aikb.teleport.v1',
    bundleId: String(input.bundleId || '').trim().slice(0, 64),
    handoffCode: String(input.handoffCode || '').trim().toUpperCase().slice(0, 24),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
    sourceSurface: normalizePortableSurface(input.sourceSurface || 'web'),
    targetSurface: normalizePortableSurface(input.targetSurface || 'cli'),
    workspaceId: String(input.workspaceId || 'default').trim().slice(0, 80),
    sessionId: String(input.sessionId || '').trim().slice(0, 64),
    title: String(input.title || 'Coding Session').trim().slice(0, 140),
    branch: String(input.branch || 'main').trim().slice(0, 120),
    baseRef: String(input.baseRef || 'HEAD').trim().slice(0, 80),
    permissionMode: normalizePermissionMode(input.permissionMode || 'manual'),
    allowRules: Array.isArray(input.allowRules) ? input.allowRules.slice(0, 40).map(String) : [],
    askRules: Array.isArray(input.askRules) ? input.askRules.slice(0, 40).map(String) : [],
    denyRules: Array.isArray(input.denyRules) ? input.denyRules.slice(0, 40).map(String) : [],
    threadId: String(input.threadId || 'thread-coordinator').trim().slice(0, 80),
    threadTitle: String(input.threadTitle || 'Coordinator').trim().slice(0, 120),
    recentTurns: (Array.isArray(input.recentTurns) ? input.recentTurns : []).slice(-12).map(t => ({
      role: t?.role === 'assistant' ? 'assistant' : 'user',
      text: String(t?.text || '').slice(0, 1600),
      ...(t?.at ? { at: String(t.at) } : {}),
    })),
    modifiedFiles: (Array.isArray(input.modifiedFiles) ? input.modifiedFiles : []).slice(0, 60).map(String),
    diffSummary: {
      totalFiles: Math.max(0, Number(input.diffSummary?.totalFiles) || 0),
      totalAdditions: Math.max(0, Number(input.diffSummary?.totalAdditions) || 0),
      totalDeletions: Math.max(0, Number(input.diffSummary?.totalDeletions) || 0),
    },
    diagnosticsSummary: {
      errorCount: Math.max(0, Number(input.diagnosticsSummary?.errorCount) || 0),
      warningCount: Math.max(0, Number(input.diagnosticsSummary?.warningCount) || 0),
    },
  };
  return {
    ...base,
    digest: computePortableBundleDigest(base),
  };
}

export function validateTeleportSessionBundle(
  raw: unknown,
  opts: { nowMs?: number } = {}
): { ok: true; bundle: TeleportSessionBundle } | { ok: false; error: string } {
  let obj: any = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Teleport bundle is not valid JSON.' };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Teleport bundle must be a JSON object.' };
  }
  if (obj.schemaVersion !== 'aikb.teleport.v1') {
    return { ok: false, error: `Unsupported bundle schemaVersion "${String(obj.schemaVersion || '')}".` };
  }
  if (!obj.bundleId || !obj.handoffCode) {
    return { ok: false, error: 'Teleport bundle is missing bundleId or handoffCode.' };
  }
  const now = Number(opts.nowMs) || Date.now();
  const expMs = Date.parse(String(obj.expiresAt || ''));
  if (Number.isFinite(expMs) && expMs < now) {
    return { ok: false, error: 'Teleport bundle has expired.' };
  }
  const expected = computePortableBundleDigest(obj as Omit<TeleportSessionBundle, 'digest'>);
  if (obj.digest !== expected) {
    return { ok: false, error: 'Teleport bundle integrity digest mismatch.' };
  }
  return { ok: true, bundle: obj as TeleportSessionBundle };
}

export function buildIdeIntegrationConfig(ide: 'vscode' | 'jetbrains', origin = 'http://localhost:3000'): IdeIntegrationConfig {
  const cleanOrigin = String(origin || 'http://localhost:3000').replace(/\/+$/, '');
  const endpoints = {
    sessions: `${cleanOrigin}/api/coding/sessions`,
    diff: `${cleanOrigin}/api/coding/sessions/{sessionId}/diff`,
    diagnostics: `${cleanOrigin}/api/coding/sessions/{sessionId}/diagnostics`,
    exec: `${cleanOrigin}/api/coding/sessions/{sessionId}/exec`,
    policy: `${cleanOrigin}/api/coding/security/policy`,
    teleport: `${cleanOrigin}/api/coding/teleport`,
    resume: `${cleanOrigin}/api/coding/resume`,
  };
  const commands = [
    { id: 'aikb.openDiff', title: 'AI KB: Open Worktree Inline Diff', keybinding: 'Ctrl+Alt+D', apiPath: endpoints.diff },
    { id: 'aikb.runDiagnostics', title: 'AI KB: Run TypeScript & Syntax Diagnostics', keybinding: 'Ctrl+Alt+T', apiPath: endpoints.diagnostics },
    { id: 'aikb.teleportHere', title: 'AI KB: Teleport Active Session to IDE', keybinding: 'Ctrl+Alt+P', apiPath: endpoints.teleport },
    { id: 'aikb.resumeSession', title: 'AI KB: Resume Session by Handoff Code', keybinding: 'Ctrl+Alt+R', apiPath: endpoints.resume },
  ];
  const cliCommandMap: Record<string, string> = {
    'aikb.openDiff': 'diff',
    'aikb.runDiagnostics': 'diagnostics',
    'aikb.teleportHere': 'teleport',
    'aikb.resumeSession': 'resume',
  };

  if (ide === 'jetbrains') {
    const manifestObj = {
      id: 'com.aikb.worktree-bridge',
      name: 'AI KB Worktree Bridge (JetBrains)',
      version: '1.0.0',
      ideaVersion: { sinceBuild: '241' },
      bridgeOrigin: cleanOrigin,
      externalTools: commands.map(c => ({
        name: c.title,
        program: 'node',
        arguments: ['bin/aikb-cli.mjs', cliCommandMap[c.id] || c.id.replace('aikb.', ''), '--origin', cleanOrigin],
      })),
    };
    return {
      ide: 'jetbrains',
      displayName: 'JetBrains (IntelliJ / WebStorm / PyCharm)',
      extensionId: 'com.aikb.worktree-bridge',
      version: '1.0.0',
      endpoints,
      commands,
      manifestJson: JSON.stringify(manifestObj, null, 2),
      usageSteps: [
        'Open Settings -> Tools -> External Tools in IntelliJ / WebStorm.',
        'Import the External Tool entries calling `node bin/aikb-cli.mjs`.',
        'Use `/teleport` in Web or `node bin/aikb-cli.mjs resume <code>` to sync active worktrees and diagnostics.',
      ],
    };
  }

  const manifestObj = {
    name: 'aikb-worktree-bridge',
    displayName: 'AI KB Worktree Bridge (VS Code)',
    version: '1.0.0',
    engines: { vscode: '^1.90.0' },
    contributes: {
      configuration: {
        title: 'AI KB Worktree',
        properties: {
          'aikb.serverOrigin': { type: 'string', default: cleanOrigin },
          'aikb.defaultPermissionMode': { type: 'string', enum: PERMISSION_MODES, default: 'manual' },
        },
      },
      commands: commands.map(c => ({ command: c.id, title: c.title })),
      keybindings: commands.map(c => ({ command: c.id, key: c.keybinding })),
    },
  };
  return {
    ide: 'vscode',
    displayName: 'Visual Studio Code',
    extensionId: 'aikb.aikb-worktree-bridge',
    version: '1.0.0',
    endpoints,
    commands,
    manifestJson: JSON.stringify(manifestObj, null, 2),
    usageSteps: [
      'Run `node bin/aikb-cli.mjs ide-config vscode > .vscode/aikb-extension.json`.',
      'Set `aikb.serverOrigin` to your running workspace URL.',
      'Use Ctrl+Alt+D for inline worktree diffs, Ctrl+Alt+T for diagnostics, or Ctrl+Alt+R to resume a teleported session.',
    ],
  };
}

export function normalizePermissionPolicy(raw: Partial<PermissionPolicy> | null | undefined): PermissionPolicy {
  const mode = normalizePermissionMode(raw?.mode || DEFAULT_PERMISSION_POLICY.mode);
  const sanitizeList = (arr: any, fallback: string[]) => {
    if (!Array.isArray(arr)) return [...fallback];
    return Array.from(
      new Set(
        arr
          .map(x => String(x || '').trim())
          .filter(x => x.length > 0 && x.length <= 200)
      )
    ).slice(0, 60);
  };
  const sanitizePorts = (arr: any) =>
    Array.isArray(arr)
      ? Array.from(new Set(arr.map(x => Math.floor(Number(x))).filter(p => Number.isInteger(p) && p >= 1 && p <= 65535))).slice(0, 16)
      : [];
  return {
    mode,
    sandboxEnabled: raw?.sandboxEnabled !== undefined ? Boolean(raw.sandboxEnabled) : DEFAULT_PERMISSION_POLICY.sandboxEnabled,
    allowCompoundShellInSandbox:
      raw?.allowCompoundShellInSandbox !== undefined
        ? Boolean(raw.allowCompoundShellInSandbox)
        : DEFAULT_PERMISSION_POLICY.allowCompoundShellInSandbox,
    networkIsolated: raw?.networkIsolated !== undefined ? Boolean(raw.networkIsolated) : DEFAULT_PERMISSION_POLICY.networkIsolated,
    allowLocalPorts: sanitizePorts(raw?.allowLocalPorts),
    allowRules: sanitizeList(raw?.allowRules, DEFAULT_PERMISSION_POLICY.allowRules),
    askRules: sanitizeList(raw?.askRules, DEFAULT_PERMISSION_POLICY.askRules),
    denyRules: sanitizeList(raw?.denyRules, DEFAULT_PERMISSION_POLICY.denyRules),
    updatedAt: raw?.updatedAt ? String(raw.updatedAt) : new Date().toISOString(),
  };
}
