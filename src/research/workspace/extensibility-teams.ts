/**
 * Pure runtime-agnostic Extensibility, Lifecycle Hooks (.hooks.json),
 * Modular Skills & Plugins (SKILL.md, plugin.json, /skill-doctor, plugin eval),
 * and Peer-to-Peer Agent Teams (shared task board, direct messaging,
 * background permission forwarding). Zero Node/DOM globals.
 */

// ============================================================================
// Deterministic Lifecycle Hooks (.hooks.json)
// ============================================================================

export type HookEventName = 'PreToolUse' | 'PostToolUse' | 'WorktreeCreate' | 'Stop';

export const HOOK_EVENT_NAMES: HookEventName[] = [
  'PreToolUse',
  'PostToolUse',
  'WorktreeCreate',
  'Stop',
];

export const BUILTIN_HOOK_IDS = [
  'block-secrets',
  'block-traversal',
  'diagnostics',
  'security-audit',
  'format-check',
] as const;

export type BuiltinHookId = (typeof BUILTIN_HOOK_IDS)[number];

const ALLOWED_HOOK_COMMANDS = new Set([
  'npm',
  'npx',
  'node',
  'tsx',
  'git',
  'pytest',
  'python3',
  'ruff',
  'eslint',
  'prettier',
  'tsc',
  'go',
  'cargo',
  'make',
]);

const DISALLOWED_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh']);
const SAFE_BIN_RE = /^[a-zA-Z0-9._-]+$/;
const SHELL_META_RE = /[;&|`$<>]/;

export interface LifecycleHookDef {
  id: string;
  event: HookEventName;
  matcher: string;
  type: 'builtin' | 'command';
  builtinId?: BuiltinHookId;
  command?: string;
  args?: string[];
  timeoutMs: number;
  blocking: boolean;
  enabled: boolean;
  description?: string;
}

export interface ParsedHooksConfig {
  ok: boolean;
  sourcePath: string;
  hooks: LifecycleHookDef[];
  rejected: Array<{ id: string; event: string; reason: string }>;
  error?: string;
}

export interface HookExecutionResult {
  hookId: string;
  event: HookEventName;
  type: 'builtin' | 'command';
  ok: boolean;
  blocked: boolean;
  exitCode: number;
  durationMs: number;
  summary: string;
  output?: string;
}

function cleanRelPath(p = ''): string {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

function isUnsafeRelPath(p = ''): boolean {
  const clean = cleanRelPath(p);
  if (!clean || clean.includes('\0')) return true;
  if (/^[a-zA-Z]:/.test(clean) || String(p || '').trim().startsWith('/')) return true;
  return clean.split('/').some(seg => seg === '..' || seg === '.git');
}

export function normalizeHookEventName(raw = ''): HookEventName | null {
  const low = String(raw || '').trim().toLowerCase();
  if (low === 'pretooluse' || low === 'pre_tool_use' || low === 'pre-tool-use') return 'PreToolUse';
  if (low === 'posttooluse' || low === 'post_tool_use' || low === 'post-tool-use') return 'PostToolUse';
  if (low === 'worktreecreate' || low === 'worktree_create' || low === 'worktree-create') return 'WorktreeCreate';
  if (low === 'stop' || low === 'turnstop' || low === 'turn_stop') return 'Stop';
  return null;
}

export function parseHooksConfigJson(rawJson = '', sourcePath = '.hooks.json'): ParsedHooksConfig {
  const raw = String(rawJson || '').trim();
  if (!raw) {
    return { ok: true, sourcePath, hooks: [], rejected: [] };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (err: any) {
    return {
      ok: false,
      sourcePath,
      hooks: [],
      rejected: [],
      error: `Invalid JSON in ${sourcePath}: ${err?.message || 'parse error'}`,
    };
  }
  const root =
    parsed && typeof parsed === 'object' && parsed.hooks && typeof parsed.hooks === 'object' && !Array.isArray(parsed.hooks)
      ? parsed.hooks
      : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;

  if (!root) {
    return {
      ok: false,
      sourcePath,
      hooks: [],
      rejected: [],
      error: `${sourcePath} must be a JSON object mapping lifecycle events to hook definitions.`,
    };
  }

  const hooks: LifecycleHookDef[] = [];
  const rejected: Array<{ id: string; event: string; reason: string }> = [];
  let seq = 0;

  for (const [eventRaw, entriesRaw] of Object.entries(root)) {
    const event = normalizeHookEventName(eventRaw);
    if (!event) {
      rejected.push({ id: eventRaw, event: eventRaw, reason: `Unknown hook event "${eventRaw}"` });
      continue;
    }
    const entries = Array.isArray(entriesRaw) ? entriesRaw : [];
    for (const entry of entries.slice(0, 24)) {
      if (!entry || typeof entry !== 'object') continue;
      seq += 1;
      const e: any = entry;
      const id = String(e.id || `${event.toLowerCase()}-${seq}`).trim().slice(0, 64);
      const matcher = String(e.matcher || '*').trim().slice(0, 120) || '*';
      const timeoutMs = Math.max(1000, Math.min(30_000, Number(e.timeoutMs) || 12_000));
      const blocking = e.blocking !== undefined ? Boolean(e.blocking) : event === 'PreToolUse';
      const enabled = e.enabled !== false;
      const description = e.description ? String(e.description).trim().slice(0, 160) : undefined;

      if (e.builtin || e.type === 'builtin') {
        const bId = String(e.builtin || e.builtinId || '').trim();
        if (!(BUILTIN_HOOK_IDS as readonly string[]).includes(bId)) {
          rejected.push({ id, event, reason: `Unknown built-in hook "${bId || '(empty)'}"` });
          continue;
        }
        hooks.push({
          id,
          event,
          matcher,
          type: 'builtin',
          builtinId: bId as BuiltinHookId,
          timeoutMs,
          blocking,
          enabled,
          ...(description ? { description } : {}),
        });
        continue;
      }

      const cmd = String(e.command || '').trim();
      if (!cmd || !SAFE_BIN_RE.test(cmd) || DISALLOWED_SHELLS.has(cmd.toLowerCase())) {
        rejected.push({ id, event, reason: `Disallowed or unsafe hook command "${cmd || '(empty)'}"` });
        continue;
      }
      if (!ALLOWED_HOOK_COMMANDS.has(cmd)) {
        rejected.push({ id, event, reason: `Hook command "${cmd}" is not in the safe allowlist` });
        continue;
      }
      const argsRaw = Array.isArray(e.args) ? e.args : [];
      const args: string[] = [];
      let badArg = '';
      for (const a of argsRaw.slice(0, 20)) {
        const s = String(a ?? '').trim();
        if (!s) continue;
        if (s.length > 200 || s.includes('\0') || SHELL_META_RE.test(s)) {
          badArg = s;
          break;
        }
        args.push(s);
      }
      if (badArg) {
        rejected.push({ id, event, reason: `Rejected unsafe shell token in hook args: "${badArg.slice(0, 40)}"` });
        continue;
      }
      hooks.push({
        id,
        event,
        matcher,
        type: 'command',
        command: cmd,
        args,
        timeoutMs,
        blocking,
        enabled,
        ...(description ? { description } : {}),
      });
    }
  }

  return { ok: true, sourcePath, hooks, rejected };
}

export function matchHookToolPattern(matcher = '*', toolName = ''): boolean {
  const m = String(matcher || '*').trim();
  const tool = String(toolName || '').trim();
  if (!m || m === '*') return true;
  if (!tool) return true;
  const parts = m.split('|').map(p => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part === '*') return true;
    const escaped = part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    if (new RegExp(`^${escaped}$`, 'i').test(tool)) return true;
  }
  return false;
}

export function getHooksForEvent(
  config: ParsedHooksConfig | null | undefined,
  event: HookEventName,
  toolName = ''
): LifecycleHookDef[] {
  if (!config || !Array.isArray(config.hooks)) return [];
  return config.hooks.filter(h => h.enabled && h.event === event && matchHookToolPattern(h.matcher, toolName));
}

const SECRET_HOOK_RE =
  /(?:-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----|\b(?:AIza[0-9A-Za-z_-]{20,}|sk-(?:proj-)?[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})\b)/;

export function runBuiltinPreToolHook(
  builtinId: BuiltinHookId,
  input: { toolName?: string; args?: Record<string, any> } = {}
): { ok: boolean; blocked: boolean; summary: string } {
  const args = input.args && typeof input.args === 'object' ? input.args : {};
  const tool = String(input.toolName || '').trim();
  if (builtinId === 'block-secrets') {
    const serialized = JSON.stringify(args);
    if (SECRET_HOOK_RE.test(serialized)) {
      return {
        ok: false,
        blocked: true,
        summary: `Blocked ${tool || 'tool call'}: potential hardcoded secret detected in input.`,
      };
    }
    return { ok: true, blocked: false, summary: 'No secret patterns found in tool arguments.' };
  }
  if (builtinId === 'block-traversal') {
    const candidateKeys = ['path', 'filePath', 'targetPath', 'dirPath', 'cwd'];
    for (const k of candidateKeys) {
      const val = args[k];
      if (typeof val === 'string' && val.trim()) {
        if (isUnsafeRelPath(val)) {
          return {
            ok: false,
            blocked: true,
            summary: `Blocked ${tool || 'tool call'}: unsafe path "${val.slice(0, 80)}" in argument "${k}".`,
          };
        }
      }
    }
    return { ok: true, blocked: false, summary: 'Path arguments passed confinement check.' };
  }
  return { ok: true, blocked: false, summary: `Built-in validator "${builtinId}" ready.` };
}

export function evaluateHookRunOutcome(
  event: HookEventName,
  results: HookExecutionResult[] = []
): { blocked: boolean; blockerReason: string; warnings: string[]; passedCount: number; totalCount: number } {
  const list = Array.isArray(results) ? results : [];
  const blockingFail = list.find(r => r.blocked || (event === 'PreToolUse' && !r.ok));
  const warnings = list.filter(r => !r.ok && r !== blockingFail).map(r => `${r.hookId}: ${r.summary}`);
  const passedCount = list.filter(r => r.ok).length;
  return {
    blocked: Boolean(blockingFail),
    blockerReason: blockingFail ? `${blockingFail.hookId}: ${blockingFail.summary}` : '',
    warnings,
    passedCount,
    totalCount: list.length,
  };
}

// ============================================================================
// Modular Skills & Plugins (SKILL.md, plugin.json, /skill-doctor, plugin eval)
// ============================================================================

export interface ParsedSkillBundle {
  id: string;
  name: string;
  description: string;
  sourcePath: string;
  scope: 'repo' | 'plugin';
  tags: string[];
  headings: string[];
  lineCount: number;
  charCount: number;
  estimatedTokens: number;
  bodyPreview: string;
  hasFrontmatter: boolean;
  warnings: string[];
}

export interface PluginEvalCase {
  id: string;
  query: string;
  expectSkill: string;
  minScore?: number;
}

export interface ParsedPluginManifest {
  ok: boolean;
  sourcePath: string;
  name: string;
  version: string;
  description: string;
  skills: string[];
  hooksPath?: string;
  mcpRefs: string[];
  evals: PluginEvalCase[];
  rejected: string[];
  error?: string;
}

export interface SkillDoctorIssue {
  skillId: string;
  skillName: string;
  severity: 'error' | 'warn';
  code: string;
  message: string;
}

export interface SkillDoctorReport {
  ok: boolean;
  total: number;
  healthyCount: number;
  score: number;
  issues: SkillDoctorIssue[];
  summary: string;
}

export interface PluginEvalResultItem {
  id: string;
  query: string;
  expectSkill: string;
  matchedSkill: string;
  passed: boolean;
  score: number;
  reason: string;
}

export interface PluginEvalReport {
  ok: boolean;
  pluginName: string;
  total: number;
  passed: number;
  score: number;
  results: PluginEvalResultItem[];
  summary: string;
}

export function parseSkillMarkdown(
  rawMd = '',
  sourcePath = 'SKILL.md',
  scope: 'repo' | 'plugin' = 'repo'
): ParsedSkillBundle {
  const cleanPath = cleanRelPath(sourcePath) || 'SKILL.md';
  const text = String(rawMd || '').replace(/\r\n/g, '\n');
  const warnings: string[] = [];
  let hasFrontmatter = false;
  let body = text;
  const fm: Record<string, string> = {};

  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    hasFrontmatter = true;
    body = text.slice(fmMatch[0].length);
    for (const line of fmMatch[1].split('\n')) {
      const m = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!m) continue;
      fm[m[1].toLowerCase()] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }

  const folderGuess = (() => {
    const segs = cleanPath.split('/');
    return segs.length >= 2 ? segs[segs.length - 2] : cleanPath.replace(/\.md$/i, '');
  })();

  const name = (fm.name || folderGuess || 'unnamed-skill').trim().slice(0, 80);
  const description = (fm.description || '').trim().slice(0, 320);
  const tagsRaw = fm.tags || fm.triggers || '';
  const tags = tagsRaw
    ? tagsRaw
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map(t => t.trim().replace(/^["']|["']$/g, '').toLowerCase())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const headings: string[] = [];
  for (const line of body.split('\n')) {
    const hm = line.match(/^#{1,3}\s+(.+)$/);
    if (hm && headings.length < 16) headings.push(hm[1].trim().slice(0, 80));
  }

  const lineCount = text ? text.split('\n').length : 0;
  const charCount = text.length;
  const estimatedTokens = Math.max(1, Math.ceil(charCount / 4));
  const bodyPreview = body.trim().slice(0, 260);

  if (!hasFrontmatter) warnings.push('Missing YAML frontmatter block (---).');
  if (!description) warnings.push('Missing description in frontmatter.');
  if (charCount > 24_000) warnings.push('Large skill bundle (>24k chars); consider splitting into references.');

  return {
    id: `${scope}:${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}:${cleanPath.slice(0, 32)}`,
    name,
    description,
    sourcePath: cleanPath,
    scope,
    tags,
    headings,
    lineCount,
    charCount,
    estimatedTokens,
    bodyPreview,
    hasFrontmatter,
    warnings,
  };
}

export function parsePluginManifestJson(rawJson = '', sourcePath = 'plugin.json'): ParsedPluginManifest {
  const cleanSrc = cleanRelPath(sourcePath) || 'plugin.json';
  const raw = String(rawJson || '').trim();
  if (!raw) {
    return {
      ok: false,
      sourcePath: cleanSrc,
      name: '',
      version: '',
      description: '',
      skills: [],
      mcpRefs: [],
      evals: [],
      rejected: [],
      error: `Empty manifest at ${cleanSrc}`,
    };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (err: any) {
    return {
      ok: false,
      sourcePath: cleanSrc,
      name: '',
      version: '',
      description: '',
      skills: [],
      mcpRefs: [],
      evals: [],
      rejected: [],
      error: `Invalid JSON in ${cleanSrc}: ${err?.message || 'parse error'}`,
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      sourcePath: cleanSrc,
      name: '',
      version: '',
      description: '',
      skills: [],
      mcpRefs: [],
      evals: [],
      rejected: [],
      error: `${cleanSrc} must be a JSON object.`,
    };
  }

  const name = String(parsed.name || '').trim().slice(0, 80);
  if (!name) {
    return {
      ok: false,
      sourcePath: cleanSrc,
      name: '',
      version: '',
      description: '',
      skills: [],
      mcpRefs: [],
      evals: [],
      rejected: [],
      error: `${cleanSrc} is missing required "name" field.`,
    };
  }

  const rejected: string[] = [];
  const skills: string[] = [];
  for (const s of Array.isArray(parsed.skills) ? parsed.skills.slice(0, 40) : []) {
    const sp = String(s || '').trim();
    if (!sp || isUnsafeRelPath(sp)) {
      if (sp) rejected.push(`Rejected unsafe skill path: ${sp}`);
      continue;
    }
    skills.push(cleanRelPath(sp));
  }

  let hooksPath: string | undefined;
  if (typeof parsed.hooks === 'string' && parsed.hooks.trim()) {
    if (isUnsafeRelPath(parsed.hooks)) {
      rejected.push(`Rejected unsafe hooks path: ${parsed.hooks}`);
    } else {
      hooksPath = cleanRelPath(parsed.hooks);
    }
  }

  const mcpRefs = (Array.isArray(parsed.mcpServers) ? parsed.mcpServers : [])
    .slice(0, 20)
    .map((m: any) => String(typeof m === 'string' ? m : m?.name || '').trim())
    .filter(Boolean);

  const evals: PluginEvalCase[] = [];
  for (const [idx, ev] of (Array.isArray(parsed.evals) ? parsed.evals.slice(0, 30) : []).entries()) {
    if (!ev || typeof ev !== 'object') continue;
    const query = String(ev.query || '').trim().slice(0, 240);
    const expectSkill = String(ev.expectSkill || '').trim().slice(0, 80);
    if (!query || !expectSkill) continue;
    evals.push({
      id: String(ev.id || `eval-${idx + 1}`).slice(0, 48),
      query,
      expectSkill,
      minScore: Math.max(0.1, Math.min(1, Number(ev.minScore) || 0.25)),
    });
  }

  return {
    ok: true,
    sourcePath: cleanSrc,
    name,
    version: String(parsed.version || '0.0.0').trim().slice(0, 32),
    description: String(parsed.description || '').trim().slice(0, 320),
    skills,
    ...(hooksPath ? { hooksPath } : {}),
    mcpRefs,
    evals,
    rejected,
  };
}

export function diagnoseSkillsHealth(skills: ParsedSkillBundle[] = []): SkillDoctorReport {
  const list = Array.isArray(skills) ? skills : [];
  const issues: SkillDoctorIssue[] = [];
  const seenNames = new Map<string, string>();
  const unhealthyIds = new Set<string>();

  for (const sk of list) {
    const key = sk.name.toLowerCase();
    if (!sk.hasFrontmatter) {
      issues.push({
        skillId: sk.id,
        skillName: sk.name,
        severity: 'error',
        code: 'missing-frontmatter',
        message: 'SKILL.md is missing YAML frontmatter (--- name / description ---).',
      });
      unhealthyIds.add(sk.id);
    }
    if (!sk.description || sk.description.length < 16) {
      issues.push({
        skillId: sk.id,
        skillName: sk.name,
        severity: sk.description ? 'warn' : 'error',
        code: 'weak-description',
        message: sk.description
          ? 'Description is very short (<16 chars); skill triggering may be inaccurate.'
          : 'Missing skill description in frontmatter.',
      });
      if (!sk.description) unhealthyIds.add(sk.id);
    }
    if (seenNames.has(key)) {
      issues.push({
        skillId: sk.id,
        skillName: sk.name,
        severity: 'warn',
        code: 'duplicate-name',
        message: `Duplicate skill name "${sk.name}" (also at ${seenNames.get(key)}).`,
      });
    } else {
      seenNames.set(key, sk.sourcePath);
    }
    if (sk.charCount > 24_000) {
      issues.push({
        skillId: sk.id,
        skillName: sk.name,
        severity: 'warn',
        code: 'oversized-bundle',
        message: `Skill is ${sk.charCount} chars (~${sk.estimatedTokens} tok); split reference docs for progressive loading.`,
      });
    }
    if (sk.headings.length === 0) {
      issues.push({
        skillId: sk.id,
        skillName: sk.name,
        severity: 'warn',
        code: 'no-headings',
        message: 'No Markdown headings found; add clear sections for easier scanning.',
      });
    }
  }

  const errCount = issues.filter(i => i.severity === 'error').length;
  const warnCount = issues.filter(i => i.severity === 'warn').length;
  const score = list.length === 0 ? 100 : Math.max(0, 100 - errCount * 15 - warnCount * 5);
  const healthyCount = Math.max(0, list.length - unhealthyIds.size);
  const summary =
    list.length === 0
      ? 'No SKILL.md bundles discovered yet.'
      : `${healthyCount}/${list.length} healthy skill(s) · ${errCount} error(s), ${warnCount} warning(s) (score ${score}/100).`;

  return { ok: true, total: list.length, healthyCount, score, issues, summary };
}

function tokenizeWords(text = ''): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(w => w.length >= 3);
}

export function evaluatePluginBundle(
  plugin: ParsedPluginManifest,
  availableSkills: ParsedSkillBundle[] = [],
  hooksValid = true
): PluginEvalReport {
  const skills = Array.isArray(availableSkills) ? availableSkills : [];
  const results: PluginEvalResultItem[] = [];

  if (!plugin.ok) {
    return {
      ok: false,
      pluginName: plugin.name || 'invalid-plugin',
      total: 1,
      passed: 0,
      score: 0,
      results: [
        {
          id: 'manifest',
          query: plugin.sourcePath,
          expectSkill: '(valid manifest)',
          matchedSkill: '',
          passed: false,
          score: 0,
          reason: plugin.error || 'Invalid plugin.json manifest',
        },
      ],
      summary: `Plugin eval failed: ${plugin.error || 'Invalid manifest'}`,
    };
  }

  // Structural check for declared skills
  for (const declaredPath of plugin.skills) {
    const found = skills.find(s => cleanRelPath(s.sourcePath) === cleanRelPath(declaredPath) || s.sourcePath.endsWith(declaredPath));
    results.push({
      id: `skill:${declaredPath}`,
      query: `Resolve declared skill ${declaredPath}`,
      expectSkill: declaredPath,
      matchedSkill: found ? found.name : '',
      passed: Boolean(found),
      score: found ? 1 : 0,
      reason: found ? `Resolved "${found.name}"` : `Declared skill file not found: ${declaredPath}`,
    });
  }

  if (plugin.hooksPath) {
    results.push({
      id: 'hooks-valid',
      query: `Validate hooks manifest ${plugin.hooksPath}`,
      expectSkill: plugin.hooksPath,
      matchedSkill: hooksValid ? plugin.hooksPath : '',
      passed: hooksValid,
      score: hooksValid ? 1 : 0,
      reason: hooksValid ? 'Hooks manifest validated safely.' : 'Hooks manifest failed validation.',
    });
  }

  // Trigger-matching evaluation cases
  const cases: PluginEvalCase[] =
    plugin.evals.length > 0
      ? plugin.evals
      : skills.slice(0, 5).map((sk, idx) => ({
          id: `auto-${idx + 1}`,
          query: `${sk.name} ${sk.description.split(/\s+/).slice(0, 8).join(' ')}`.trim(),
          expectSkill: sk.name,
          minScore: 0.2,
        }));

  for (const c of cases) {
    const qTokens = new Set(tokenizeWords(c.query));
    let bestName = '';
    let bestScore = 0;
    for (const sk of skills) {
      const sTokens = tokenizeWords(`${sk.name} ${sk.description} ${sk.tags.join(' ')}`);
      if (sTokens.length === 0 || qTokens.size === 0) continue;
      let hits = 0;
      for (const tok of qTokens) {
        if (sTokens.includes(tok)) hits += 1;
      }
      const sc = hits / Math.max(1, qTokens.size);
      if (sc > bestScore) {
        bestScore = sc;
        bestName = sk.name;
      }
    }
    const matched = bestName.toLowerCase() === c.expectSkill.toLowerCase();
    const minSc = c.minScore ?? 0.2;
    const passed = matched && bestScore >= minSc;
    results.push({
      id: c.id,
      query: c.query,
      expectSkill: c.expectSkill,
      matchedSkill: bestName,
      passed,
      score: Number(bestScore.toFixed(2)),
      reason: passed
        ? `Matched "${bestName}" (${Math.round(bestScore * 100)}%)`
        : bestName
          ? `Matched "${bestName}" instead of "${c.expectSkill}" (${Math.round(bestScore * 100)}%)`
          : `No skill matched "${c.query}"`,
    });
  }

  const passed = results.filter(r => r.passed).length;
  const total = results.length;
  const score = total === 0 ? 100 : Math.round((passed / total) * 100);
  return {
    ok: true,
    pluginName: plugin.name,
    total,
    passed,
    score,
    results,
    summary: `Plugin "${plugin.name}": ${passed}/${total} eval check(s) passed (score ${score}/100).`,
  };
}

// ============================================================================
// Peer-to-Peer Agent Teams (Shared Task Board, Direct Messaging, Permissions)
// ============================================================================

export type TeamTaskStatus = 'todo' | 'claimed' | 'in_progress' | 'blocked' | 'done';

export interface TeamTask {
  id: string;
  title: string;
  description: string;
  status: TeamTaskStatus;
  priority: 'high' | 'normal' | 'low';
  assignee: string;
  blockedBy: string[];
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMessage {
  id: string;
  from: string;
  to: string; // '@agent' or 'broadcast'
  body: string;
  taskId?: string;
  replyToId?: string;
  readBy: string[];
  createdAt: string;
}

export interface TeamPermissionRequest {
  id: string;
  agentName: string;
  toolName: string;
  summary: string;
  risk: 'low' | 'medium' | 'high';
  status: 'pending' | 'approved_once' | 'approved_always' | 'denied';
  decidedBy?: string;
  decidedAt?: string;
  createdAt: string;
}

export function createTeamTaskRecord(input: {
  id?: string;
  title: string;
  description?: string;
  priority?: string;
  blockedBy?: string[];
  tags?: string[];
  createdBy?: string;
  nowIso?: string;
}): { ok: true; task: TeamTask } | { ok: false; error: string } {
  const title = String(input?.title || '').trim().slice(0, 140);
  if (!title) return { ok: false, error: 'Task title is required.' };
  const prioRaw = String(input?.priority || 'normal').trim().toLowerCase();
  const priority: TeamTask['priority'] = prioRaw === 'high' || prioRaw === 'low' ? prioRaw : 'normal';
  const nowIso = input?.nowIso || new Date().toISOString();
  const blockedBy = Array.isArray(input?.blockedBy)
    ? Array.from(new Set(input.blockedBy.map(b => String(b || '').trim()).filter(Boolean))).slice(0, 10)
    : [];
  const tags = Array.isArray(input?.tags)
    ? Array.from(new Set(input.tags.map(t => String(t || '').trim().toLowerCase()).filter(Boolean))).slice(0, 8)
    : [];
  return {
    ok: true,
    task: {
      id: String(input?.id || `tt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48),
      title,
      description: String(input?.description || '').trim().slice(0, 600),
      status: blockedBy.length > 0 ? 'blocked' : 'todo',
      priority,
      assignee: '',
      blockedBy,
      tags,
      createdBy: String(input?.createdBy || 'coordinator').trim().slice(0, 64),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export function canClaimTeamTask(
  task: TeamTask,
  allTasks: TeamTask[] = [],
  agentName = ''
): { ok: boolean; reason: string } {
  if (!task) return { ok: false, reason: 'Task not found.' };
  if (task.status === 'done') return { ok: false, reason: 'Task is already complete.' };
  if (task.assignee && task.assignee !== agentName && (task.status === 'claimed' || task.status === 'in_progress')) {
    return { ok: false, reason: `Already claimed by ${task.assignee}.` };
  }
  const byId = new Map(allTasks.map(t => [t.id, t]));
  const unfinishedDeps = (task.blockedBy || []).filter(depId => {
    const dep = byId.get(depId);
    return dep && dep.status !== 'done';
  });
  if (unfinishedDeps.length > 0) {
    return { ok: false, reason: `Blocked by unfinished task(s): ${unfinishedDeps.join(', ')}` };
  }
  return { ok: true, reason: 'Ready to claim.' };
}

export function createTeamMessageRecord(input: {
  id?: string;
  from: string;
  to?: string;
  body: string;
  taskId?: string;
  replyToId?: string;
  nowIso?: string;
}): { ok: true; message: TeamMessage } | { ok: false; error: string } {
  const from = String(input?.from || '').trim().slice(0, 64);
  if (!from) return { ok: false, error: 'Sender name is required.' };
  const toRaw = String(input?.to || 'broadcast').trim().slice(0, 64);
  const to = toRaw || 'broadcast';
  const body = String(input?.body || '').trim().slice(0, 1200);
  if (!body) return { ok: false, error: 'Message text is required.' };
  const nowIso = input?.nowIso || new Date().toISOString();
  return {
    ok: true,
    message: {
      id: String(input?.id || `tm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48),
      from,
      to,
      body,
      ...(input?.taskId ? { taskId: String(input.taskId).slice(0, 48) } : {}),
      ...(input?.replyToId ? { replyToId: String(input.replyToId).slice(0, 48) } : {}),
      readBy: [from],
      createdAt: nowIso,
    },
  };
}

export function createTeamPermissionRequest(input: {
  id?: string;
  agentName: string;
  toolName: string;
  summary: string;
  risk?: string;
  nowIso?: string;
}): { ok: true; request: TeamPermissionRequest } | { ok: false; error: string } {
  const agentName = String(input?.agentName || '').trim().slice(0, 64);
  const toolName = String(input?.toolName || '').trim().slice(0, 80);
  const summary = String(input?.summary || '').trim().slice(0, 320);
  if (!agentName || !toolName || !summary) {
    return { ok: false, error: 'agentName, toolName, and summary are required.' };
  }
  const rRaw = String(input?.risk || 'medium').trim().toLowerCase();
  const risk: TeamPermissionRequest['risk'] = rRaw === 'high' || rRaw === 'low' ? rRaw : 'medium';
  return {
    ok: true,
    request: {
      id: String(input?.id || `tp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48),
      agentName,
      toolName,
      summary,
      risk,
      status: 'pending',
      createdAt: input?.nowIso || new Date().toISOString(),
    },
  };
}

export function summarizeTeamState(input: {
  tasks?: TeamTask[];
  messages?: TeamMessage[];
  permissions?: TeamPermissionRequest[];
  viewerName?: string;
}): {
  totalTasks: number;
  openTasks: number;
  claimedTasks: number;
  doneTasks: number;
  totalMessages: number;
  unreadMessages: number;
  pendingPermissions: number;
} {
  const tasks = Array.isArray(input?.tasks) ? input.tasks : [];
  const messages = Array.isArray(input?.messages) ? input.messages : [];
  const permissions = Array.isArray(input?.permissions) ? input.permissions : [];
  const viewer = String(input?.viewerName || 'coordinator').trim();
  return {
    totalTasks: tasks.length,
    openTasks: tasks.filter(t => t.status === 'todo' || t.status === 'blocked').length,
    claimedTasks: tasks.filter(t => t.status === 'claimed' || t.status === 'in_progress').length,
    doneTasks: tasks.filter(t => t.status === 'done').length,
    totalMessages: messages.length,
    unreadMessages: messages.filter(m => !m.readBy?.includes(viewer) && (m.to === 'broadcast' || m.to === viewer)).length,
    pendingPermissions: permissions.filter(p => p.status === 'pending').length,
  };
}
