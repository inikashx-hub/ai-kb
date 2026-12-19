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

export function parsePlanDraftFromResponse(text: string): { title: string; steps: string[]; raw: string } | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const tagMatch = raw.match(/<plan>([\s\S]*?)<\/plan>/i);
  const body = tagMatch ? tagMatch[1].trim() : raw;
  const lines = body.split(/\r?\n/);
  const heading = lines.find(l => /^#{1,3}\s+/.test(l));
  const title = heading ? heading.replace(/^#{1,3}\s+/, '').trim() : 'Implementation Plan';
  const steps = lines
    .map(l => l.trim())
    .filter(l => /^(?:\d+[.)]|[-*])\s+/.test(l))
    .map(l => l.replace(/^(?:\d+[.)]|[-*])\s+/, '').trim())
    .filter(Boolean);
  if (!tagMatch && steps.length < 2) return null;
  return { title, steps, raw: body };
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
