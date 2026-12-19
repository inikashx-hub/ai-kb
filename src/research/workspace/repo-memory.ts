/**
 * Pure runtime-agnostic repo rules discovery, policy compilation/evaluation,
 * and turn checkpoint record helpers for Git worktree coding sessions.
 */

export interface RepoRuleEntry {
  path: string;
  scope?: 'root' | 'subdir' | 'local' | string;
  content: string;
  dir?: string;
}

export interface LayeredRepoRules {
  files: Array<RepoRuleEntry & { scope: string; priority: number }>;
  combinedPrompt: string;
  totalChars: number;
}

export interface CompiledRepoPolicies {
  prRequiredSections: string[];
  deniedPaths: string[];
  requiredChecks: string[];
  notes: string[];
}

export interface RepoPolicyEvaluationResult {
  passed: boolean;
  violations: Array<{ rule: string; severity: 'error' | 'warning'; message: string }>;
  warnings: string[];
}

export interface TurnCheckpointRecord {
  checkpointId: string;
  sessionId: string;
  threadId: string;
  turnIndex: number;
  nodeCount: number;
  lastNodeId: string;
  label: string;
  gitCommit: string;
  gitTree: string;
  createdAt: string;
  modifiedFiles: string[];
}

const RULE_FILENAME_SET = new Set([
  'claude.md',
  'claude.local.md',
  'agents.md',
  'agents.local.md',
  'review.md',
  'review.local.md',
  'cursorrules',
  '.cursorrules',
  '.windsurfrules',
  'copilot-instructions.md',
  'pull_request_template.md',
]);

export function isRepoRuleFilename(filename = ''): boolean {
  const clean = String(filename || '').trim().toLowerCase();
  if (!clean) return false;
  const base = clean.includes('/') ? clean.slice(clean.lastIndexOf('/') + 1) : clean;
  return RULE_FILENAME_SET.has(base);
}

export function discoverSubdirChainForPath(relPath = ''): string[] {
  const raw = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!raw || raw.split('/').some(seg => seg === '..')) return [''];
  const parts = raw.split('/').filter(Boolean);
  const dirs = /\.[A-Za-z0-9]+$/.test(parts[parts.length - 1] || '') ? parts.slice(0, -1) : parts;
  const chain = [''];
  let cur = '';
  for (const seg of dirs) {
    cur = cur ? `${cur}/${seg}` : seg;
    chain.push(cur);
  }
  return chain;
}

function inferScope(relPath = '', fallbackScope = 'root'): string {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (/\.local\.md$/i.test(clean)) return 'local';
  if (clean.includes('/')) return 'subdir';
  return fallbackScope || 'root';
}

function scopePriority(scope = 'root', relPath = ''): number {
  const depth = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean).length;
  if (scope === 'local') return 300 + depth;
  if (scope === 'subdir') return 200 + depth;
  return 100 + depth;
}

export function layerRepoRuleFiles(
  entries: RepoRuleEntry[] = [],
  { activePath = '', maxChars = 16_000 }: { activePath?: string; maxChars?: number } = {}
): LayeredRepoRules {
  const normActive = String(activePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const activeDir = normActive.includes('/') ? normActive.slice(0, normActive.lastIndexOf('/')) : '';

  const normalized = (Array.isArray(entries) ? entries : [])
    .filter(e => e && typeof e.path === 'string' && e.path.trim())
    .map(e => {
      const cleanPath = e.path.replace(/\\/g, '/').replace(/^\/+/, '');
      const scope = e.scope && e.scope !== 'root' ? e.scope : inferScope(cleanPath, e.scope || 'root');
      const dir = cleanPath.includes('/') ? cleanPath.slice(0, cleanPath.lastIndexOf('/')) : '';
      return {
        ...e,
        path: cleanPath,
        scope,
        dir,
        content: String(e.content || ''),
        priority: scopePriority(scope, cleanPath),
      };
    })
    .filter(e => {
      if (!activeDir || e.scope === 'root' || e.scope === 'local' || !e.dir) return true;
      return activeDir === e.dir || activeDir.startsWith(`${e.dir}/`);
    })
    .sort((a, b) => a.priority - b.priority || a.path.localeCompare(b.path));

  const sections: string[] = [];
  let totalChars = 0;
  const kept: Array<RepoRuleEntry & { scope: string; priority: number }> = [];
  for (const f of normalized) {
    const chunk = `### ${f.path} (${f.scope})\n${f.content.trim()}`;
    if (totalChars + chunk.length > maxChars && kept.length > 0) break;
    kept.push(f);
    sections.push(chunk);
    totalChars += chunk.length + 2;
  }

  return {
    files: kept,
    combinedPrompt: sections.join('\n\n'),
    totalChars,
  };
}

export function compileRepoPolicies(
  files: RepoRuleEntry[] = [],
  { prTemplateContent = '' }: { prTemplateContent?: string } = {}
): CompiledRepoPolicies {
  const prRequiredSections: string[] = [];
  const deniedPaths: string[] = [];
  const requiredChecks: string[] = [];
  const notes: string[] = [];

  const template = String(prTemplateContent || '');
  for (const m of template.matchAll(/^#{1,3}\s+(.+)$/gm)) {
    const title = m[1].trim();
    if (title) prRequiredSections.push(title);
  }

  for (const f of Array.isArray(files) ? files : []) {
    const text = String(f?.content || '');
    for (const m of text.matchAll(/(?:never edit|do not touch|deny path|forbid(?:den)?)\s+[`"']?([A-Za-z0-9_./*-]+)[`"']?/gi)) {
      if (m[1]) deniedPaths.push(m[1]);
    }
    for (const m of text.matchAll(/(?:must run|required check|run before (?:pr|merge)):\s*`?([^`\n]+)`?/gi)) {
      if (m[1]?.trim()) requiredChecks.push(m[1].trim());
    }
    if (/review\.md$/i.test(String(f?.path || ''))) {
      notes.push(`Loaded review guidelines from ${f.path}`);
    }
  }

  return {
    prRequiredSections: Array.from(new Set(prRequiredSections)),
    deniedPaths: Array.from(new Set(deniedPaths)),
    requiredChecks: Array.from(new Set(requiredChecks)),
    notes,
  };
}

export interface RepoPolicyEvaluationResult {
  ok: boolean;
  passed: boolean;
  summary: string;
  actionableDiff: string;
  violations: Array<{ rule: string; severity: 'error' | 'warning'; message: string }>;
  warnings: string[];
}

export function evaluateRepoPolicies(
  policies: Partial<CompiledRepoPolicies> = {},
  {
    changedFiles = [],
    diffText = '',
    commitMessage = '',
    prTitle = '',
    prBody = '',
    checksPassed = [],
    diagnostics,
    testRun,
    lintPassed,
  }: {
    changedFiles?: string[];
    diffText?: string;
    commitMessage?: string;
    prTitle?: string;
    prBody?: string;
    checksPassed?: string[];
    diagnostics?: any;
    testRun?: any;
    lintPassed?: boolean;
  } = {}
): RepoPolicyEvaluationResult {
  const violations: Array<{ rule: string; severity: 'error' | 'warning'; message: string }> = [];
  const warnings: string[] = [];

  const denied = Array.isArray(policies?.deniedPaths) ? policies.deniedPaths : [];
  for (const rel of Array.isArray(changedFiles) ? changedFiles : []) {
    for (const pat of denied) {
      if (rel === pat || rel.startsWith(pat.replace(/\*.*$/, ''))) {
        violations.push({
          rule: `deny_path:${pat}`,
          severity: 'error',
          message: `Modified restricted path "${rel}" matching rule "${pat}".`,
        });
      }
    }
  }

  const body = String(prBody || '');
  if (body) {
    for (const sec of Array.isArray(policies?.prRequiredSections) ? policies.prRequiredSections : []) {
      if (!body.toLowerCase().includes(sec.toLowerCase())) {
        warnings.push(`PR body missing template section "${sec}".`);
      }
    }
  }

  const passedSet = new Set((Array.isArray(checksPassed) ? checksPassed : []).map(c => String(c || '').toLowerCase()));
  for (const reqCheck of Array.isArray(policies?.requiredChecks) ? policies.requiredChecks : []) {
    if (passedSet.size > 0 && !passedSet.has(reqCheck.toLowerCase())) {
      warnings.push(`Required check not recorded as passing: "${reqCheck}".`);
    }
  }

  if (lintPassed === false) {
    violations.push({ rule: 'lint', severity: 'error', message: 'Lint check reported failures.' });
  }
  if (diagnostics && Number(diagnostics.errorCount || 0) > 0 && (policies as any)?.requireLintCheck) {
    violations.push({
      rule: 'diagnostics',
      severity: 'error',
      message: `Diagnostics reported ${Number(diagnostics.errorCount)} error(s).`,
    });
  }
  if (testRun && testRun.ok === false) {
    warnings.push(`Test run exited with failure for "${commitMessage || prTitle || 'session'}".`);
  }

  const passed = violations.every(v => v.severity !== 'error');
  const summary = passed
    ? warnings.length > 0
      ? `Policies passed with ${warnings.length} warning(s).`
      : 'All repo policies satisfied.'
    : violations.map(v => v.message).join(' ');

  return {
    ok: passed,
    passed,
    summary,
    actionableDiff: String(diffText || '').slice(0, 4000),
    violations,
    warnings,
  };
}

export function buildTurnCheckpointRecord({
  checkpointId = '',
  sessionId = '',
  threadId = '',
  turnIndex = 0,
  nodeCount = 0,
  lastNodeId = '',
  label = '',
  gitCommit = '',
  gitTree = '',
  modifiedFiles = [],
  createdAt = '',
}: Partial<TurnCheckpointRecord> = {}): TurnCheckpointRecord {
  const nowIso = createdAt || new Date().toISOString();
  const id = String(checkpointId || `cp_${Date.now().toString(36)}_${Math.max(0, Math.round(Number(turnIndex) || 0))}`).trim();
  return {
    checkpointId: id,
    sessionId: String(sessionId || '').trim(),
    threadId: String(threadId || '').trim(),
    turnIndex: Math.max(0, Math.round(Number(turnIndex) || 0)),
    nodeCount: Math.max(0, Math.round(Number(nodeCount) || 0)),
    lastNodeId: String(lastNodeId || '').trim(),
    label: String(label || `Turn ${turnIndex}`).trim().slice(0, 120),
    gitCommit: String(gitCommit || '').trim(),
    gitTree: String(gitTree || '').trim(),
    createdAt: nowIso,
    modifiedFiles: Array.isArray(modifiedFiles) ? modifiedFiles.map(String).slice(0, 200) : [],
  };
}

export function estimateTextTokens(text = ''): number {
  const s = typeof text === 'string' ? text : JSON.stringify(text ?? '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

function messageText(m: any): string {
  if (!m) return '';
  if (typeof m === 'string') return m;
  if (typeof m.text === 'string') return m.text;
  if (Array.isArray(m.parts)) {
    return m.parts
      .map((p: any) => (typeof p?.text === 'string' ? p.text : p?.functionCall ? JSON.stringify(p.functionCall) : p?.functionResponse ? JSON.stringify(p.functionResponse) : ''))
      .join(' ');
  }
  return '';
}

export function computeContextBreakdown({
  maxTokens = 48_000,
  systemPrompt = '',
  instructions = '',
  repoRulesText = '',
  repoRuleCount = 0,
  projectMemory = '',
  knowledgeGraphContext = '',
  messages = [],
  compactionSummary = '',
  sources = [],
  toolDeclarations = [],
}: {
  maxTokens?: number;
  systemPrompt?: string;
  instructions?: string;
  repoRulesText?: string;
  repoRuleCount?: number;
  projectMemory?: string;
  knowledgeGraphContext?: string;
  messages?: any[];
  compactionSummary?: string;
  sources?: any[];
  toolDeclarations?: any[];
} = {}) {
  const cap = Math.max(1000, Number(maxTokens) || 48_000);
  const sysTok = estimateTextTokens(systemPrompt) + estimateTextTokens(instructions);
  const rulesTok = estimateTextTokens(repoRulesText);
  const memTok = estimateTextTokens(projectMemory) + estimateTextTokens(knowledgeGraphContext);
  const srcList = Array.isArray(sources) ? sources : [];
  const srcTok = srcList.reduce((sum, s) => sum + estimateTextTokens(typeof s === 'string' ? s : s?.content || s?.snippet || s?.title || ''), 0);
  const msgList = Array.isArray(messages) ? messages : [];
  const msgTok = msgList.reduce((sum, m) => sum + estimateTextTokens(messageText(m)), 0);
  const compTok = estimateTextTokens(compactionSummary);
  const toolList = Array.isArray(toolDeclarations) ? toolDeclarations : [];
  const toolTok = toolList.length ? estimateTextTokens(JSON.stringify(toolList)) : 0;

  const pct = (tok: number) => (cap > 0 ? Math.min(100, Math.round((tok / cap) * 1000) / 10) : 0);
  const categories = [
    { key: 'system', label: 'System & Instructions', tokens: sysTok, pct: pct(sysTok), color: '#6366f1', detail: instructions ? 'Includes project instructions' : 'Base prompt' },
    { key: 'rules', label: 'Repo Rules', tokens: rulesTok, pct: pct(rulesTok), color: '#8b5cf6', detail: repoRuleCount ? `${repoRuleCount} rule file(s)` : 'None loaded' },
    { key: 'memory', label: 'Memory & Graph', tokens: memTok, pct: pct(memTok), color: '#0ea5e9', detail: memTok ? 'Pinned facts & context' : 'Empty' },
    { key: 'sources', label: 'Sources', tokens: srcTok, pct: pct(srcTok), color: '#14b8a6', detail: `${srcList.length} attached` },
    { key: 'tools', label: 'Tool Schemas', tokens: toolTok, pct: pct(toolTok), color: '#f59e0b', detail: `${toolList.length} tool(s)` },
    { key: 'summary', label: 'Compaction Summary', tokens: compTok, pct: pct(compTok), color: '#ec4899', detail: compTok ? 'Folded history' : 'None' },
    { key: 'messages', label: 'Conversation', tokens: msgTok, pct: pct(msgTok), color: '#22c55e', detail: `${msgList.length} message(s)` },
  ];
  const usedTokens = categories.reduce((sum, c) => sum + c.tokens, 0);
  const remainingTokens = Math.max(0, cap - usedTokens);
  const utilizationPct = Math.min(100, Math.round((usedTokens / cap) * 100));
  const status = utilizationPct >= 85 ? 'danger' : utilizationPct >= 65 ? 'warn' : 'ok';
  return { maxTokens: cap, usedTokens, remainingTokens, utilizationPct, status, categories };
}

export function buildFocusedCompactionPrompt(messages: any[] = [], focus = ''): string {
  const transcript = (Array.isArray(messages) ? messages : [])
    .map((m, i) => {
      const role = m?.role === 'user' ? 'USER' : 'ASSISTANT';
      return `[${i + 1}] ${role}: ${messageText(m).slice(0, 1600)}`;
    })
    .join('\n\n');
  const focusLine = focus ? `Prioritize retaining details related to: ${focus}\n` : '';
  return [
    'Summarize the conversation below inside <session-summary>...</session-summary>.',
    focusLine + 'Preserve concrete file paths, decisions, constraints, unresolved errors, and exact identifiers.',
    '',
    transcript.slice(0, 24_000),
  ].join('\n');
}

export function buildDeterministicCompactionSummary(messages: any[] = [], focus = ''): string {
  const list = Array.isArray(messages) ? messages : [];
  const bullets: string[] = [];
  if (focus) bullets.push(`- Focus: ${String(focus).trim()}`);
  const fileRefs = new Set<string>();
  for (const m of list) {
    const txt = messageText(m).trim();
    if (!txt) continue;
    for (const match of txt.matchAll(/\b(?:src|web|tests|code|dist)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+\b/g)) {
      if (fileRefs.size < 12) fileRefs.add(match[0]);
    }
    const role = m?.role === 'user' ? 'User' : 'Assistant';
    const compact = txt.replace(/\s+/g, ' ').slice(0, 180);
    if (bullets.length < 16) bullets.push(`- ${role}: ${compact}${txt.length > 180 ? '…' : ''}`);
  }
  if (fileRefs.size > 0) {
    bullets.push(`- Files referenced: ${Array.from(fileRefs).join(', ')}`);
  }
  return `<session-summary>\nCompacted ${list.length} earlier message(s).\n${bullets.join('\n')}\n</session-summary>`;
}

export function computeRewindPreview(activeNodes: any[] = [], checkpoints: any[] = [], targetId = '') {
  const nodes = Array.isArray(activeNodes) ? activeNodes : [];
  const list = Array.isArray(checkpoints) ? checkpoints : [];
  const id = String(targetId || '').trim();
  const target = list.find(c => String(c?.checkpointId || '') === id);
  if (!target) {
    return { ok: false, error: `Checkpoint "${id || 'unknown'}" not found.`, target: null, keptNodes: nodes, droppedCount: 0 };
  }
  let keepCount = Math.max(0, Math.min(nodes.length, Number(target.nodeCount ?? nodes.length)));
  if (target.lastNodeId) {
    const idx = nodes.findIndex(n => String(n?.id || '') === String(target.lastNodeId));
    if (idx >= 0) keepCount = idx + 1;
  }
  const keptNodes = nodes.slice(0, keepCount);
  return {
    ok: true,
    error: '',
    target,
    keptNodes,
    droppedCount: Math.max(0, nodes.length - keptNodes.length),
  };
}

export function createClearUndoBuffer(thread: any) {
  const nodes = Array.isArray(thread?.nodes) ? thread.nodes : [];
  if (!thread || nodes.length === 0) return null;
  return {
    threadId: String(thread.id || ''),
    title: String(thread.title || 'Thread'),
    nodes: nodes.map((n: any) => ({ ...n })),
    activeRootId: String(thread.activeRootId || nodes[0]?.id || ''),
    compactionSummary: String(thread.compactionSummary || ''),
    savedAt: new Date().toISOString(),
  };
}

export function restoreClearedThread(target: any, buffer: any): boolean {
  if (!target || !buffer || !Array.isArray(buffer.nodes) || buffer.nodes.length === 0) return false;
  target.nodes = buffer.nodes.map((n: any) => ({ ...n }));
  target.activeRootId = String(buffer.activeRootId || target.nodes[0]?.id || '');
  target.compactionSummary = String(buffer.compactionSummary || '');
  target.updatedAt = new Date().toISOString();
  return true;
}

export function parseLoopIntervalMs(raw = ''): number {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|m|min|mins|h|hr|hrs)?$/);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const unit = m[2] || 's';
  if (unit === 'ms') return Math.round(n);
  if (unit.startsWith('h')) return Math.round(n * 3_600_000);
  if (unit.startsWith('m')) return Math.round(n * 60_000);
  return Math.round(n * 1000);
}

export function parseGoalCommandArg(raw = '') {
  const input = String(raw || '').trim();
  if (!input || /^diagnostics?$/i.test(input) || /^typecheck$/i.test(input)) {
    return { mode: 'diagnostics' as const, condition: 'diagnostics', maxIterations: 5, intervalMs: 0 };
  }
  const tokens = input.split(/\s+/);
  let intervalMs = 0;
  let maxIterations = 5;
  const rest: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^(?:--every|every)$/i.test(t) && tokens[i + 1]) {
      intervalMs = parseLoopIntervalMs(tokens[++i]);
      continue;
    }
    if (/^(?:--max|max)$/i.test(t) && tokens[i + 1]) {
      maxIterations = Math.max(1, Math.min(20, Number(tokens[++i]) || 5));
      continue;
    }
    rest.push(t);
  }
  const condition = rest.join(' ').trim() || 'diagnostics';
  if (/^diagnostics?$/i.test(condition)) {
    return { mode: 'diagnostics' as const, condition: 'diagnostics', maxIterations, intervalMs };
  }
  if (/^(?:npm|npx|node|pnpm|yarn|bun|pytest|cargo|go|make|vitest|jest|tsc)\b/i.test(condition)) {
    return { mode: 'command' as const, condition, maxIterations, intervalMs };
  }
  return { mode: 'prompt' as const, condition, maxIterations, intervalMs };
}

export function evaluateGoalExitCondition({
  mode = 'diagnostics',
  errorCount = -1,
  exitCode = 1,
  iteration = 1,
  maxIterations = 5,
}: {
  mode?: string;
  errorCount?: number;
  exitCode?: number;
  iteration?: number;
  maxIterations?: number;
} = {}) {
  if (mode === 'diagnostics' && Number(errorCount) === 0) {
    return { done: true, green: true, reason: 'Zero diagnostics errors' };
  }
  if (mode === 'command' && Number(exitCode) === 0) {
    return { done: true, green: true, reason: 'Command exited with 0' };
  }
  if (Number(iteration) >= Math.max(1, Number(maxIterations) || 5)) {
    return { done: true, green: false, reason: `Reached max iterations (${maxIterations})` };
  }
  return { done: false, green: false, reason: '' };
}

export function buildPlanModePromptDirective(
  opts: { codingSessionActive?: boolean } = {}
): string {
  const scopeNote = opts.codingSessionActive
    ? 'An active worktree session is attached — inspect with read-only code_* tools only (no edits, patches, or shell commands).'
    : 'Remain strictly read-only — do not modify files or execute mutating commands.';
  return [
    'Plan Mode is active.',
    scopeNote,
    'Investigate the codebase, verify assumptions, and present your complete implementation plan inside a `<kb-plan title="Concise Plan Title">...</kb-plan>` block covering target files, invariants, step-by-step edits, risks, and verification commands.',
    'Do not apply edits until the user clicks **Approve & Exit Plan Mode**.',
  ].join(' ');
}
