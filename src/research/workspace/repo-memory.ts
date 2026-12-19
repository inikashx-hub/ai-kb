import { CODING_READ_TOOL_NAMES, type CodingToolDeclaration } from './coding-session.js';

export const REPO_RULE_FILENAMES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'AI.md', 'REVIEW.md', '.cursorrules', '.aikb-rules.md'];

export function isRepoRuleFilename(name: string): boolean {
  const base = String(name || '').trim();
  if (!base) return false;
  const lower = base.toLowerCase();
  return REPO_RULE_FILENAMES.some(r => r.toLowerCase() === lower) || lower.endsWith('.local.md') && /^(?:agents|claude|gemini|ai)\./.test(lower);
}

export function estimateTextTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

export interface RepoRuleEntry {
  path: string;
  name?: string;
  scope?: 'user' | 'root' | 'subdir';
  depth?: number;
  isLocal?: boolean;
  content: string;
}

export function layerRepoRuleFiles(entries: RepoRuleEntry[] = [], opts: { maxTotalChars?: number } = {}) {
  const maxTotalChars = Math.max(1000, Number(opts.maxTotalChars) || 32_000);
  const scopeRank = (s?: string) => (s === 'user' ? 0 : s === 'root' ? 1 : 2);
  const sorted = (Array.isArray(entries) ? entries : [])
    .filter(e => e && typeof e.content === 'string' && e.content.trim().length > 0)
    .slice()
    .sort((a, b) => {
      const sr = scopeRank(a.scope) - scopeRank(b.scope);
      if (sr !== 0) return sr;
      const dr = Number(a.depth || 0) - Number(b.depth || 0);
      if (dr !== 0) return dr;
      if (Boolean(a.isLocal) !== Boolean(b.isLocal)) return a.isLocal ? 1 : -1;
      return String(a.path || '').localeCompare(String(b.path || ''));
    });

  let totalChars = 0;
  const byScope = { user: 0, root: 0, subdir: 0 };
  const files: any[] = [];
  const blocks: string[] = [];

  for (const e of sorted) {
    const remaining = maxTotalChars - totalChars;
    if (remaining <= 0) break;
    const raw = String(e.content || '').trim();
    const truncated = raw.length > remaining;
    const content = truncated ? raw.slice(0, remaining) : raw;
    const scope = (e.scope === 'user' || e.scope === 'subdir' ? e.scope : 'root') as 'user' | 'root' | 'subdir';
    const name = String(e.name || e.path.split('/').pop() || 'rules.md');
    const chars = content.length;
    totalChars += chars;
    byScope[scope] += 1;
    files.push({
      path: String(e.path || name),
      name,
      scope,
      depth: Number(e.depth || 0),
      isLocal: Boolean(e.isLocal),
      chars,
      tokensEst: estimateTextTokens(content),
      truncated,
      content,
    });
    blocks.push(`<!-- rule: ${e.path || name} (${scope}) -->\n${content}`);
  }

  return {
    files,
    totalChars,
    totalTokensEst: estimateTextTokens(blocks.join('\n\n')),
    byScope,
    promptBlock: blocks.join('\n\n'),
  };
}

export function isToolAllowedInPlanMode(toolName: string, mcpAccessLevel?: string): boolean {
  const name = String(toolName || '').trim().toLowerCase();
  if (!name) return false;
  if (mcpAccessLevel === 'read' || mcpAccessLevel === 'readonly') return true;
  if (CODING_READ_TOOL_NAMES.has(name)) return true;
  if (/^(?:kb_search|kb_read|search_|read_|get_|list_|find_|inspect_|diff_|diag)/.test(name)) return true;
  return false;
}

export function filterToolsForPlanMode(tools: CodingToolDeclaration[] = []): CodingToolDeclaration[] {
  return (Array.isArray(tools) ? tools : []).filter(t => isToolAllowedInPlanMode(t?.name || ''));
}

export interface ParsedPlanDraft {
  id: string;
  title: string;
  body: string;
  steps: string[];
}

export interface ParsedPlanDraftResponse {
  cleanText: string;
  plans: ParsedPlanDraft[];
}

export function parsePlanDraftFromResponse(text: string): ParsedPlanDraftResponse {
  const source = String(text || '');
  if (!source.trim()) return { cleanText: '', plans: [] };
  const plans: ParsedPlanDraft[] = [];
  const tagRegex = /<(kb-plan|plan)(?:\s+title="([^"]*)")?\s*>([\s\S]*?)<\/\1>/gi;
  const cleanText = source
    .replace(tagRegex, (_full, _tag, attrTitle, inner) => {
      const body = String(inner || '').trim();
      if (!body) return '';
      const lines = body.split(/\r?\n/);
      const heading = lines.find(l => /^#{1,3}\s+/.test(l));
      const title =
        String(attrTitle || '').trim() ||
        (heading ? heading.replace(/^#{1,3}\s+/, '').trim() : 'Implementation Plan');
      const steps = lines
        .map(l => l.trim())
        .filter(l => /^(?:\d+[.)]|[-*])\s+/.test(l))
        .map(l => l.replace(/^(?:\d+[.)]|[-*])\s+/, '').trim())
        .filter(Boolean);
      plans.push({
        id: `plan-${plans.length}`,
        title,
        body,
        steps,
      });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleanText, plans };
}

export function computeContextBreakdown(input: {
  maxTokens?: number;
  systemPrompt?: string;
  instructions?: string;
  repoRulesText?: string;
  repoRuleCount?: number;
  projectMemory?: string;
  messages?: any[];
  compactionSummary?: string;
  sources?: any[];
  toolDeclarations?: any[];
} = {}) {
  const maxTokens = Math.max(1024, Number(input.maxTokens) || 48_000);
  const systemTokens = estimateTextTokens(input.systemPrompt || '');
  const instructionTokens = estimateTextTokens(input.instructions || '');
  const repoRuleTokens = estimateTextTokens(input.repoRulesText || '');
  const memoryTokens = estimateTextTokens(input.projectMemory || '');
  const summaryTokens = estimateTextTokens(input.compactionSummary || '');
  const msgTokens = (Array.isArray(input.messages) ? input.messages : []).reduce((sum, m) => {
    const txt =
      typeof m?.text === 'string'
        ? m.text
        : Array.isArray(m?.parts)
          ? m.parts.map((p: any) => p?.text || '').join(' ')
          : '';
    return sum + estimateTextTokens(txt);
  }, 0);
  const sourceTokens = (Array.isArray(input.sources) ? input.sources : []).reduce(
    (sum, s) => sum + estimateTextTokens(typeof s === 'string' ? s : String(s?.content || s?.text || s?.url || '')),
    0
  );
  const toolTokens = (Array.isArray(input.toolDeclarations) ? input.toolDeclarations : []).reduce(
    (sum, t) => sum + estimateTextTokens(JSON.stringify(t || {})),
    0
  );
  const usedTokens =
    systemTokens + instructionTokens + repoRuleTokens + memoryTokens + summaryTokens + msgTokens + sourceTokens + toolTokens;
  const remainingTokens = Math.max(0, maxTokens - usedTokens);
  const utilizationPct = Math.min(100, Math.round((usedTokens / maxTokens) * 100));

  return {
    maxTokens,
    usedTokens,
    remainingTokens,
    utilizationPct,
    repoRuleCount: Number(input.repoRuleCount || 0),
    buckets: {
      system: systemTokens,
      instructions: instructionTokens,
      repoRules: repoRuleTokens,
      memory: memoryTokens,
      compactionSummary: summaryTokens,
      messages: msgTokens,
      sources: sourceTokens,
      tools: toolTokens,
    },
  };
}

export function buildFocusedCompactionPrompt(messages: any[] = [], focus = ''): string {
  const transcript = (Array.isArray(messages) ? messages : [])
    .map((m, idx) => {
      const role = String(m?.role || 'user').toUpperCase();
      const txt =
        typeof m?.text === 'string'
          ? m.text
          : Array.isArray(m?.parts)
            ? m.parts.map((p: any) => p?.text || '').join(' ')
            : '';
      return `[${idx + 1}] ${role}: ${txt}`;
    })
    .join('\n\n');
  const focusLine = focus ? `Prioritize retaining details about: ${focus}\n\n` : '';
  return `Summarize the following session transcript concisely inside <session-summary>...</session-summary>. Preserve concrete decisions, file paths, open tasks, and errors.\n\n${focusLine}${transcript}`;
}

export function buildDeterministicCompactionSummary(messages: any[] = [], focus = ''): string {
  const list = Array.isArray(messages) ? messages : [];
  const bullets: string[] = [];
  if (focus) bullets.push(`- Focus: ${focus}`);
  bullets.push(`- Compacted messages: ${list.length}`);
  for (const m of list.slice(-8)) {
    const role = String(m?.role || 'user');
    const txt = (
      typeof m?.text === 'string'
        ? m.text
        : Array.isArray(m?.parts)
          ? m.parts.map((p: any) => p?.text || '').join(' ')
          : ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (txt) bullets.push(`- ${role}: ${txt}`);
  }
  return `<session-summary>\n${bullets.join('\n')}\n</session-summary>`;
}

export function buildTurnCheckpointRecord(input: {
  checkpointId?: string;
  sessionId?: string;
  threadId?: string;
  turnIndex?: number;
  nodeCount?: number;
  lastNodeId?: string;
  label?: string;
  gitCommit?: string;
  gitBranch?: string;
  worktreeDirty?: boolean;
}) {
  return {
    checkpointId: String(input.checkpointId || `cp-${Date.now()}`),
    sessionId: input.sessionId ? String(input.sessionId) : '',
    threadId: String(input.threadId || ''),
    turnIndex: Math.max(0, Number(input.turnIndex || 0)),
    nodeCount: Math.max(0, Number(input.nodeCount || 0)),
    lastNodeId: String(input.lastNodeId || ''),
    label: String(input.label || `Checkpoint ${Number(input.turnIndex || 0)}`),
    gitCommit: input.gitCommit ? String(input.gitCommit) : '',
    gitBranch: input.gitBranch ? String(input.gitBranch) : '',
    worktreeDirty: Boolean(input.worktreeDirty),
    createdAt: new Date().toISOString(),
  };
}

export function computeRewindPreview(nodes: any[] = [], checkpoints: any[] = [], targetId = '') {
  const list = Array.isArray(checkpoints) ? checkpoints : [];
  const target = list.find(c => String(c?.checkpointId || '') === String(targetId || ''));
  if (!target) {
    return { ok: false, error: 'Checkpoint not found.', target: null, keepCount: 0, dropCount: 0 };
  }
  const activeNodes = Array.isArray(nodes) ? nodes : [];
  let keepCount = Math.min(activeNodes.length, Math.max(0, Number(target.nodeCount || 0)));
  if (target.lastNodeId) {
    const idx = activeNodes.findIndex(n => String(n?.id || '') === String(target.lastNodeId));
    if (idx >= 0) keepCount = idx + 1;
  }
  return {
    ok: true,
    error: '',
    target,
    keepCount,
    dropCount: Math.max(0, activeNodes.length - keepCount),
  };
}

export function createClearUndoBuffer(thread: any) {
  if (!thread || !Array.isArray(thread.nodes) || thread.nodes.length === 0) return null;
  return {
    threadId: String(thread.id || ''),
    nodes: JSON.parse(JSON.stringify(thread.nodes)),
    activeRootId: thread.activeRootId || '',
    compactionSummary: thread.compactionSummary || '',
    createdAt: Date.now(),
  };
}

export function restoreClearedThread(thread: any, buf: any): boolean {
  if (!thread || !buf || !Array.isArray(buf.nodes)) return false;
  if (buf.threadId && thread.id && String(buf.threadId) !== String(thread.id)) return false;
  thread.nodes = JSON.parse(JSON.stringify(buf.nodes));
  if (buf.activeRootId) thread.activeRootId = buf.activeRootId;
  if (typeof buf.compactionSummary === 'string') thread.compactionSummary = buf.compactionSummary;
  return true;
}

// ============================================================================
// Step 5: SWE-CC Repo Policy Compiler & Pre-PR Evaluator (arXiv:2610.06193)
// ============================================================================

export type FileNamingConvention = '' | 'kebab-case' | 'camelCase' | 'snake_case';

export interface CompiledRepoPolicy {
  sourceFiles: string[];
  forbiddenPaths: string[];
  requireTestsWhenChanging: string[];
  requiredTestFiles: string[];
  requireConventionalCommit: boolean;
  requiredPrSections: string[];
  requireAiDisclosure: boolean;
  requireLintCheck: boolean;
  requiredChecks: string[];
  forbidConsoleLog: boolean;
  forbidTodo: boolean;
  fileNaming: FileNamingConvention;
  ruleCount: number;
}

export interface PolicyCheckResult {
  id: string;
  label: string;
  ok: boolean;
  status: 'pass' | 'fail';
  detail: string;
}

export interface PolicyViolation {
  ruleId: string;
  severity: 'error' | 'warning';
  message: string;
  targets: string[];
  fixHint: string;
  diffHint: string;
}

export interface RepoPolicyEvaluationReport {
  ok: boolean;
  passedCount: number;
  failedCount: number;
  totalCount: number;
  checks: PolicyCheckResult[];
  violations: PolicyViolation[];
  actionableDiff: string;
  summary: string;
}

const CONVENTIONAL_COMMIT_RE = /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([a-zA-Z0-9._/-]+\))?!?: .{3,}/;
const AI_DISCLOSURE_RE = /\b(?:ai[- ]assisted|ai disclosure|co-authored-by:.*\b(?:ai|bot|agent|assistant)\b|generated (?:with|by) (?:an? )?(?:ai|coding agent|automated agent)|assisted by (?:an? )?(?:ai|agent))\b/i;

function safePolicyGlobMatch(filePath: string, rawPattern: string): boolean {
  const normFile = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const pat = String(rawPattern || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normFile || !pat) return false;
  if (pat.endsWith('/')) {
    return normFile === pat.slice(0, -1) || normFile.startsWith(pat);
  }
  if (!pat.includes('*') && !pat.includes('?')) {
    return normFile === pat || normFile.startsWith(`${pat}/`);
  }
  // Linear wildcard/glob matcher using segment-safe escaping (no ReDoS)
  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__GLOBSTAR__/g, '.*');
  return new RegExp(`^${escaped}$`).test(normFile);
}

function splitCsvPatterns(raw: string): string[] {
  return String(raw || '')
    .split(/[,\s]+/)
    .map(s => s.replace(/^[`"']+|[`"'.;]+$/g, '').trim())
    .filter(s => s.length > 0 && s !== 'and' && s !== 'or');
}

function isTestFilePath(filePath: string): boolean {
  const p = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  return /(?:^|\/)(?:tests?|__tests__|spec)\//.test(p) || /\.(?:test|spec)\.[a-z0-9]+$/.test(p);
}

function checkBaseNameConvention(filePath: string, convention: FileNamingConvention): boolean {
  if (!convention) return true;
  const base = String(filePath || '').replace(/\\/g, '/').split('/').pop() || '';
  const stem = base.replace(/\.(?:test|spec)\./, '.').replace(/\.[^.]+$/, '');
  if (!stem || stem.startsWith('.') || /^(?:README|LICENSE|CHANGELOG|AGENTS|CLAUDE|GEMINI|AI|REVIEW|Makefile|Dockerfile)$/i.test(stem)) {
    return true;
  }
  if (convention === 'kebab-case') return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stem);
  if (convention === 'snake_case') return /^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(stem);
  if (convention === 'camelCase') return /^[a-z][a-zA-Z0-9]*$/.test(stem);
  return true;
}

function extractAddedDiffLines(diffText: string): Array<{ file: string; line: string }> {
  const out: Array<{ file: string; line: string }> = [];
  let curFile = '';
  for (const raw of String(diffText || '').split(/\r?\n/)) {
    if (raw.startsWith('+++ b/')) {
      curFile = raw.slice(6).trim();
    } else if (raw.startsWith('+') && !raw.startsWith('+++')) {
      out.push({ file: curFile, line: raw.slice(1) });
    }
  }
  return out;
}

function dedupeStrings(list: string[]): string[] {
  return Array.from(new Set(list.map(s => String(s || '').trim()).filter(Boolean)));
}

/**
 * Compiles structured directives, fenced ```aikb-policy JSON blocks, and common
 * natural-language governance rules from AGENTS.md / CLAUDE.md / REVIEW.md into
 * a deterministic machine-checkable policy object (SWE-CC, arXiv:2610.06193).
 */
export function compileRepoPolicies(
  ruleFiles: Array<{ path?: string; content?: string }> = [],
  opts: { prTemplateContent?: string } = {}
): CompiledRepoPolicy {
  const sourceFiles: string[] = [];
  const forbiddenPaths: string[] = [];
  const requireTestsWhenChanging: string[] = [];
  const requiredTestFiles: string[] = [];
  const requiredPrSections: string[] = [];
  const requiredChecks: string[] = [];
  let requireConventionalCommit = false;
  let requireAiDisclosure = false;
  let requireLintCheck = false;
  let forbidConsoleLog = false;
  let forbidTodo = false;
  let fileNaming: FileNamingConvention = '';

  const applyPolicyObject = (obj: any) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj.forbiddenPaths)) forbiddenPaths.push(...obj.forbiddenPaths.map(String));
    if (Array.isArray(obj.forbidden_paths)) forbiddenPaths.push(...obj.forbidden_paths.map(String));
    if (Array.isArray(obj.requireTestsWhenChanging)) requireTestsWhenChanging.push(...obj.requireTestsWhenChanging.map(String));
    if (Array.isArray(obj.require_tests_when_changing)) requireTestsWhenChanging.push(...obj.require_tests_when_changing.map(String));
    if (Array.isArray(obj.requiredTestFiles)) requiredTestFiles.push(...obj.requiredTestFiles.map(String));
    if (Array.isArray(obj.required_test_files)) requiredTestFiles.push(...obj.required_test_files.map(String));
    if (Array.isArray(obj.requiredPrSections)) requiredPrSections.push(...obj.requiredPrSections.map(String));
    if (Array.isArray(obj.required_pr_sections)) requiredPrSections.push(...obj.required_pr_sections.map(String));
    if (Array.isArray(obj.pr_sections)) requiredPrSections.push(...obj.pr_sections.map(String));
    if (Array.isArray(obj.requiredChecks)) requiredChecks.push(...obj.requiredChecks.map(String));
    if (Array.isArray(obj.required_checks)) requiredChecks.push(...obj.required_checks.map(String));
    if (obj.requireConventionalCommit === true || obj.require_conventional_commit === true || obj.commitFormat === 'conventional' || obj.commit_format === 'conventional') requireConventionalCommit = true;
    if (obj.requireAiDisclosure === true || obj.require_ai_disclosure === true || obj.aiDisclosure === true || obj.ai_disclosure === 'required' || obj.ai_disclosure === true) requireAiDisclosure = true;
    if (obj.requireLintCheck === true || obj.require_lint_check === true || obj.lintRequired === true || obj.lint_required === true) requireLintCheck = true;
    if (obj.forbidConsoleLog === true || obj.forbid_console_log === true) forbidConsoleLog = true;
    if (obj.forbidTodo === true || obj.forbid_todo === true) forbidTodo = true;
    const namingRaw = obj.fileNaming ?? obj.file_naming;
    if (namingRaw === 'kebab-case' || namingRaw === 'camelCase' || namingRaw === 'snake_case') {
      fileNaming = namingRaw;
    }
  };

  for (const rf of Array.isArray(ruleFiles) ? ruleFiles : []) {
    const content = String(rf?.content || '');
    if (!content.trim()) continue;
    if (rf?.path) sourceFiles.push(String(rf.path));

    // 1. Optional fenced ```aikb-policy JSON blocks
    const blockRe = /```aikb-policy\s*\r?\n([\s\S]*?)```/gi;
    let m;
    while ((m = blockRe.exec(content)) !== null) {
      try {
        applyPolicyObject(JSON.parse(m[1]));
      } catch {}
    }

    // 2. Line-by-line directive & natural-language rule parsing
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.replace(/^\s*[-*]\s+/, '').trim();
      if (!line || line.startsWith('#')) continue;

      const forbidDir = /^(?:forbidden[_\s-]*paths?|do not (?:modify|edit|touch)|never (?:modify|edit|touch))\s*:?\s*(.+)$/i.exec(line);
      if (forbidDir) {
        const pats = splitCsvPatterns(forbidDir[1]).filter(p => /[/.]|\*/.test(p));
        if (pats.length > 0) forbiddenPaths.push(...pats);
      }

      const reqTestDir = /^required[_\s-]*test[_\s-]*files?\s*:\s*(.+)$/i.exec(line);
      if (reqTestDir) {
        requiredTestFiles.push(...splitCsvPatterns(reqTestDir[1]));
      }

      const reqTestsFor = /^(?:require[_\s-]*tests?(?:\s+for)?|always add tests? when (?:modifying|editing|changing))\s*:?\s*(.*)$/i.exec(line);
      if (reqTestsFor) {
        const rest = reqTestsFor[1].trim();
        if (!rest || /^(?:true|yes|required)$/i.test(rest)) {
          requireTestsWhenChanging.push('**');
        } else {
          const pats = splitCsvPatterns(rest).filter(p => /[/.]|\*/.test(p));
          requireTestsWhenChanging.push(...(pats.length ? pats : ['**']));
        }
      }

      if (/\bconventional commits?\b/i.test(line) || /^commit[_\s-]*format\s*:\s*conventional$/i.test(line)) {
        requireConventionalCommit = true;
      }

      const prSecDir = /^(?:pr[_\s-]*sections?|required[_\s-]*pr[_\s-]*sections?|pr body must include)\s*:\s*(.+)$/i.exec(line);
      if (prSecDir) {
        for (const s of prSecDir[1].split(',').map(x => x.trim()).filter(Boolean)) {
          requiredPrSections.push(s.replace(/^[`"']+|[`"'.;]+$/g, ''));
        }
      }

      if (/\bai[- ]?disclosure\b|\bdisclose ai\b|\bai[- ]assisted disclosure\b/i.test(line)) {
        requireAiDisclosure = true;
      }

      if (/\b(?:no|forbid|disallow)\s+console\.log\b/i.test(line)) {
        forbidConsoleLog = true;
      }

      if (/\b(?:no|forbid|disallow)\s+todo\b/i.test(line)) {
        forbidTodo = true;
      }

      const namingMatch = /file[_\s-]*naming\s*:\s*(kebab-case|camelCase|snake_case)/i.exec(line);
      if (namingMatch) {
        const v = namingMatch[1].toLowerCase();
        fileNaming = v === 'kebab-case' ? 'kebab-case' : v === 'snake_case' ? 'snake_case' : 'camelCase';
      }

      const lintMatch = /^required[_\s-]*(?:lint|checks?)\s*:\s*(.+)$/i.exec(line);
      if (lintMatch) {
        requireLintCheck = true;
        requiredChecks.push(lintMatch[1].trim());
      } else if (/\b(?:run|pass)\s+(?:lint|eslint|typecheck|tsc)\b/i.test(line)) {
        requireLintCheck = true;
      }
    }
  }

  // Extract section headings from .github/PULL_REQUEST_TEMPLATE.md if provided
  if (opts.prTemplateContent && String(opts.prTemplateContent).trim()) {
    sourceFiles.push('.github/PULL_REQUEST_TEMPLATE.md');
    for (const line of String(opts.prTemplateContent).split(/\r?\n/)) {
      const hm = /^#{1,3}\s+([A-Za-z0-9 &/_-]{2,60})\s*$/.exec(line.trim());
      if (hm) requiredPrSections.push(hm[1].trim());
    }
  }

  const compiled: CompiledRepoPolicy = {
    sourceFiles: dedupeStrings(sourceFiles),
    forbiddenPaths: dedupeStrings(forbiddenPaths),
    requireTestsWhenChanging: dedupeStrings(requireTestsWhenChanging),
    requiredTestFiles: dedupeStrings(requiredTestFiles),
    requireConventionalCommit,
    requiredPrSections: dedupeStrings(requiredPrSections),
    requireAiDisclosure,
    requireLintCheck,
    requiredChecks: dedupeStrings(requiredChecks),
    forbidConsoleLog,
    forbidTodo,
    fileNaming,
    ruleCount: 0,
  };

  compiled.ruleCount =
    compiled.forbiddenPaths.length +
    compiled.requireTestsWhenChanging.length +
    compiled.requiredTestFiles.length +
    (compiled.requireConventionalCommit ? 1 : 0) +
    compiled.requiredPrSections.length +
    (compiled.requireAiDisclosure ? 1 : 0) +
    (compiled.requireLintCheck ? 1 : 0) +
    (compiled.forbidConsoleLog ? 1 : 0) +
    (compiled.forbidTodo ? 1 : 0) +
    (compiled.fileNaming ? 1 : 0);

  return compiled;
}

/**
 * Deterministic pre-PR policy evaluator returning pass/fail checks plus an
 * actionable remediation diff so the agent can self-fix violations before
 * opening a Pull Request.
 */
export function evaluateRepoPolicies(
  policy: Partial<CompiledRepoPolicy> = {},
  context: {
    changedFiles?: string[];
    diffText?: string;
    commitMessage?: string;
    prTitle?: string;
    prBody?: string;
    diagnostics?: { ok?: boolean; errorCount?: number };
    testRun?: { ok?: boolean; skipped?: boolean };
    lintPassed?: boolean;
  } = {}
): RepoPolicyEvaluationReport {
  const changedFiles = dedupeStrings(Array.isArray(context.changedFiles) ? context.changedFiles : []);
  const diffText = String(context.diffText || '');
  const addedLines = diffText ? extractAddedDiffLines(diffText) : [];
  const commitMsg = String(context.commitMessage || context.prTitle || '').trim();
  const prBody = String(context.prBody || '').trim();

  const checks: PolicyCheckResult[] = [];
  const violations: PolicyViolation[] = [];

  // 1. Forbidden paths
  const forbiddenPaths = Array.isArray(policy.forbiddenPaths) ? policy.forbiddenPaths : [];
  if (forbiddenPaths.length > 0) {
    const hits = changedFiles.filter(f => forbiddenPaths.some(p => safePolicyGlobMatch(f, p)));
    const ok = hits.length === 0;
    checks.push({
      id: 'forbidden_paths',
      label: 'No forbidden paths modified',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? '0 forbidden files touched' : `Forbidden path(s) modified: ${hits.join(', ')}`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'forbidden_paths',
        severity: 'error',
        message: `Modified forbidden path(s): ${hits.join(', ')}`,
        targets: hits,
        fixHint: `Revert changes to ${hits.join(', ')} before opening the PR.`,
        diffHint: hits.map(f => `- modified: ${f} (forbidden)\n+ action: git checkout -- ${f}`).join('\n'),
      });
    }
  }

  // 2. Required test files
  const reqTestsWhen = Array.isArray(policy.requireTestsWhenChanging) ? policy.requireTestsWhenChanging : [];
  const reqTestFiles = Array.isArray(policy.requiredTestFiles) ? policy.requiredTestFiles : [];
  if (reqTestsWhen.length > 0 || reqTestFiles.length > 0) {
    const touchedSources = reqTestsWhen.length > 0
      ? changedFiles.filter(f => !isTestFilePath(f) && reqTestsWhen.some(p => p === '**' || safePolicyGlobMatch(f, p)))
      : [];
    const touchedTests = changedFiles.filter(f => isTestFilePath(f));
    const missingExplicit = reqTestFiles.filter(pat => !changedFiles.some(f => safePolicyGlobMatch(f, pat)));
    const needsTestUpdate = touchedSources.length > 0 && touchedTests.length === 0;
    const ok = !needsTestUpdate && missingExplicit.length === 0;
    checks.push({
      id: 'required_tests',
      label: 'Required tests updated',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? touchedTests.length > 0
          ? `${touchedTests.length} test file(s) updated`
          : 'No code paths requiring tests were modified'
        : missingExplicit.length > 0
          ? `Missing required test file(s): ${missingExplicit.join(', ')}`
          : `Changed ${touchedSources.join(', ')} without updating any test file`,
    });
    if (!ok) {
      const targets = missingExplicit.length > 0 ? missingExplicit : touchedSources;
      violations.push({
        ruleId: 'required_tests',
        severity: 'error',
        message: missingExplicit.length > 0
          ? `Required test file(s) missing from diff: ${missingExplicit.join(', ')}`
          : `Source changes lack paired test updates: ${touchedSources.join(', ')}`,
        targets,
        fixHint: 'Add or update unit tests covering the changed source files.',
        diffHint: missingExplicit.length > 0
          ? missingExplicit.map(f => `+ required test: ${f}`).join('\n')
          : `+ add/update test file covering: ${touchedSources.join(', ')}`,
      });
    }
  }

  // 3. Naming & lint/diff-hygiene checks
  if (policy.fileNaming) {
    const badNames = changedFiles.filter(f => !checkBaseNameConvention(f, policy.fileNaming!));
    const ok = badNames.length === 0;
    checks.push({
      id: 'file_naming',
      label: `File naming (${policy.fileNaming})`,
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? 'All modified filenames match convention' : `Non-conforming file(s): ${badNames.join(', ')}`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'file_naming',
        severity: 'error',
        message: `Filenames violate ${policy.fileNaming} convention: ${badNames.join(', ')}`,
        targets: badNames,
        fixHint: `Rename ${badNames.join(', ')} to ${policy.fileNaming}.`,
        diffHint: badNames.map(f => `- ${f}\n+ rename to ${policy.fileNaming}`).join('\n'),
      });
    }
  }

  if (policy.forbidConsoleLog) {
    const hits = addedLines.filter(x => /\bconsole\.log\s*\(/.test(x.line));
    const ok = hits.length === 0;
    checks.push({
      id: 'no_console_log',
      label: 'No added console.log calls',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? '0 added console.log lines' : `${hits.length} added console.log line(s)`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'no_console_log',
        severity: 'error',
        message: `Found ${hits.length} newly added console.log call(s).`,
        targets: dedupeStrings(hits.map(h => h.file || 'diff')),
        fixHint: 'Remove added console.log debug statements.',
        diffHint: hits.slice(0, 5).map(h => `- ${h.file || 'diff'}: ${h.line.trim()}`).join('\n'),
      });
    }
  }

  if (policy.forbidTodo) {
    const hits = addedLines.filter(x => /\bTODO\b/.test(x.line));
    const ok = hits.length === 0;
    checks.push({
      id: 'no_todo',
      label: 'No added TODO markers',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? '0 added TODO lines' : `${hits.length} added TODO line(s)`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'no_todo',
        severity: 'error',
        message: `Found ${hits.length} newly added TODO marker(s).`,
        targets: dedupeStrings(hits.map(h => h.file || 'diff')),
        fixHint: 'Resolve or remove added TODO comments before submitting the PR.',
        diffHint: hits.slice(0, 5).map(h => `- ${h.file || 'diff'}: ${h.line.trim()}`).join('\n'),
      });
    }
  }

  if (policy.requireLintCheck) {
    const diagFailed = context.diagnostics && (context.diagnostics.ok === false || Number(context.diagnostics.errorCount || 0) > 0);
    const lintFailed = context.lintPassed === false || Boolean(diagFailed);
    const ok = !lintFailed;
    checks.push({
      id: 'required_lint',
      label: 'Lint / typecheck clean',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? 'No lint/diagnostic errors' : 'Lint or diagnostic check reported errors',
    });
    if (!ok) {
      violations.push({
        ruleId: 'required_lint',
        severity: 'error',
        message: 'Required lint/diagnostic check failed.',
        targets: policy.requiredChecks || ['lint'],
        fixHint: `Run and fix ${(policy.requiredChecks || ['lint/diagnostics']).join(', ')}.`,
        diffHint: '+ fix reported lint/type errors and re-run ship-check',
      });
    }
  }

  // 4. Commit template
  if (policy.requireConventionalCommit) {
    const ok = CONVENTIONAL_COMMIT_RE.test(commitMsg);
    checks.push({
      id: 'commit_template',
      label: 'Conventional commit message',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? `Valid commit message: "${commitMsg}"` : `Expected "<type>(scope): summary", got "${commitMsg || '(empty)'}"`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'commit_template',
        severity: 'error',
        message: `Commit/PR message "${commitMsg || '(empty)'}" does not match Conventional Commits.`,
        targets: ['commitMessage'],
        fixHint: 'Prefix with feat:, fix:, refactor:, test:, docs:, or chore: followed by a short description.',
        diffHint: `- ${commitMsg || '(empty)'}\n+ fix: ${commitMsg || 'describe change concisely'}`,
      });
    }
  }

  // 5. PR template sections
  const reqSections = Array.isArray(policy.requiredPrSections) ? policy.requiredPrSections : [];
  if (reqSections.length > 0) {
    const lowerBody = prBody.toLowerCase();
    const missing = reqSections.filter(sec => !lowerBody.includes(sec.toLowerCase()));
    const ok = missing.length === 0;
    checks.push({
      id: 'pr_template',
      label: 'PR template sections present',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? `All ${reqSections.length} required PR section(s) present` : `Missing section(s): ${missing.join(', ')}`,
    });
    if (!ok) {
      violations.push({
        ruleId: 'pr_template',
        severity: 'error',
        message: `PR body is missing required section(s): ${missing.join(', ')}`,
        targets: missing,
        fixHint: `Add markdown headings for ${missing.join(', ')} to the PR description.`,
        diffHint: missing.map(sec => `+ ## ${sec}\n+ <describe ${sec.toLowerCase()}>`).join('\n'),
      });
    }
  }

  // 6. AI disclosure
  if (policy.requireAiDisclosure) {
    const combined = `${prBody}\n${commitMsg}`;
    const ok = AI_DISCLOSURE_RE.test(combined);
    checks.push({
      id: 'ai_disclosure',
      label: 'AI assistance disclosure',
      ok,
      status: ok ? 'pass' : 'fail',
      detail: ok ? 'AI disclosure found in PR/commit message' : 'Missing AI disclosure statement',
    });
    if (!ok) {
      violations.push({
        ruleId: 'ai_disclosure',
        severity: 'error',
        message: 'Repository policy requires AI assistance disclosure in the PR description or commit message.',
        targets: ['prBody'],
        fixHint: 'Include a clear disclosure line such as "AI-assisted: changes prepared with a coding agent and verified."',
        diffHint: '+ AI-assisted: changes prepared with a coding agent and verified by automated checks.',
      });
    }
  }

  const passedCount = checks.filter(c => c.ok).length;
  const failedCount = checks.length - passedCount;
  const ok = failedCount === 0;
  const actionableDiff = violations.length > 0
    ? violations
        .map(v => `[${v.ruleId}] ${v.message}\n${v.diffHint}\nFix: ${v.fixHint}`)
        .join('\n\n')
    : '';

  return {
    ok,
    passedCount,
    failedCount,
    totalCount: checks.length,
    checks,
    violations,
    actionableDiff,
    summary: checks.length === 0
      ? 'No structured repo policies configured.'
      : ok
        ? `${passedCount}/${checks.length} repo policy check(s) passed.`
        : `${failedCount} repo policy violation(s) found (${passedCount}/${checks.length} passed).`,
  };
}
