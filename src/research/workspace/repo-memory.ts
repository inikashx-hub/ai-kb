/**
 * Pure runtime-agnostic Repo Memory, Rules Layering, Plan Mode Read-Only Gate,
 * Context Breakdown Inspector, Focused Compaction & Unified Turn Rewind helpers.
 * Zero Node/DOM globals.
 */

export const REPO_RULE_BASE_FILENAMES = ['CLAUDE.md', 'AGENTS.md', 'REVIEW.md'] as const;
export const REPO_RULE_LOCAL_FILENAMES = ['CLAUDE.local.md', 'AGENTS.local.md', 'REVIEW.local.md'] as const;
export const REPO_RULE_ALL_FILENAMES: Set<string> = new Set([
  ...REPO_RULE_BASE_FILENAMES,
  ...REPO_RULE_LOCAL_FILENAMES,
]);

export type RepoRuleScope = 'user' | 'root' | 'subdir';

export interface RawRepoRuleFile {
  path: string;
  name?: string;
  scope: RepoRuleScope;
  content: string;
  modifiedAt?: string;
}

export interface LayeredRepoRuleFile {
  path: string;
  dirPath: string;
  name: string;
  scope: RepoRuleScope;
  depth: number;
  isLocal: boolean;
  priority: number;
  content: string;
  chars: number;
  tokensEst: number;
  truncated: boolean;
  modifiedAt?: string;
}

export interface LayeredRepoRulesResult {
  files: LayeredRepoRuleFile[];
  totalChars: number;
  totalTokensEst: number;
  droppedCount: number;
  promptBlock: string;
  byScope: {
    user: number;
    root: number;
    subdir: number;
  };
}

function normalizePosixRel(p = ''): string {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

function getBasename(p = ''): string {
  const clean = normalizePosixRel(p);
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function getDirname(p = ''): string {
  const clean = normalizePosixRel(p);
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : '';
}

function hasUnsafeRelSegment(p = ''): boolean {
  const clean = normalizePosixRel(p);
  if (!clean || clean.includes('\0')) return true;
  return clean.split('/').some(seg => seg === '..' || seg === '.git');
}

function getFilenamePriority(name = ''): number {
  const upper = String(name || '').toUpperCase();
  if (upper === 'CLAUDE.MD') return 10;
  if (upper === 'AGENTS.MD') return 20;
  if (upper === 'REVIEW.MD') return 30;
  if (upper === 'CLAUDE.LOCAL.MD') return 40;
  if (upper === 'AGENTS.LOCAL.MD') return 50;
  if (upper === 'REVIEW.LOCAL.MD') return 60;
  return 90;
}

export function isRepoRuleFilename(fileNameOrPath = ''): boolean {
  const base = getBasename(fileNameOrPath);
  if (!base) return false;
  if (REPO_RULE_ALL_FILENAMES.has(base)) return true;
  const upper = base.toUpperCase();
  for (const cand of REPO_RULE_ALL_FILENAMES) {
    if (cand.toUpperCase() === upper) return true;
  }
  return false;
}

/**
 * Compute directory chain from repo root down to a target relative file path.
 * E.g. "src/server/routes/chat.ts" -> ["", "src", "src/server", "src/server/routes"].
 */
export function discoverSubdirChainForPath(relPath = ''): string[] {
  const clean = normalizePosixRel(relPath);
  if (!clean || hasUnsafeRelSegment(clean)) return [''];
  const parts = clean.split('/').filter(Boolean);
  const chain: string[] = [''];
  // If path looks like a file (contains a dot in final segment), drop final segment
  const dirParts = parts.length > 0 && parts[parts.length - 1].includes('.') ? parts.slice(0, -1) : parts;
  let acc = '';
  for (const seg of dirParts) {
    acc = acc ? `${acc}/${seg}` : seg;
    chain.push(acc);
  }
  return chain;
}

/**
 * Layer user, repo-root, and subdirectory CLAUDE.md / AGENTS.md / REVIEW.md files
 * in deterministic precedence order with per-file and total character budgets.
 */
export function layerRepoRuleFiles(
  entries: RawRepoRuleFile[] = [],
  opts: {
    activePath?: string;
    maxFileChars?: number;
    maxTotalChars?: number;
    maxFiles?: number;
  } = {}
): LayeredRepoRulesResult {
  const maxFileChars = Math.max(256, Math.min(24_000, Number(opts.maxFileChars) || 4000));
  const maxTotalChars = Math.max(512, Math.min(48_000, Number(opts.maxTotalChars) || 14_000));
  const maxFiles = Math.max(1, Math.min(40, Number(opts.maxFiles) || 16));
  const activeChain = opts.activePath ? new Set(discoverSubdirChainForPath(opts.activePath)) : null;

  const deduped = new Map<string, LayeredRepoRuleFile>();
  for (const raw of Array.isArray(entries) ? entries : []) {
    if (!raw || typeof raw !== 'object') continue;
    const rawPath = normalizePosixRel(raw.path);
    if (!rawPath || hasUnsafeRelSegment(rawPath)) continue;
    const name = raw.name ? getBasename(raw.name) : getBasename(rawPath);
    if (!isRepoRuleFilename(name)) continue;
    const contentRaw = String(raw.content || '').replace(/\r\n/g, '\n').trim();
    if (!contentRaw) continue;

    const scope: RepoRuleScope =
      raw.scope === 'user' || raw.scope === 'root' || raw.scope === 'subdir'
        ? raw.scope
        : rawPath.includes('/')
          ? 'subdir'
          : 'root';
    const dirPath = scope === 'user' ? '~' : getDirname(rawPath);
    const depth = scope === 'user' ? -1 : scope === 'root' || !dirPath ? 0 : dirPath.split('/').length;
    const isLocal = /\.local\.md$/i.test(name);
    const priority = getFilenamePriority(name);

    const key = `${scope}:${rawPath.toLowerCase()}`;
    const truncated = contentRaw.length > maxFileChars;
    const content = truncated ? `${contentRaw.slice(0, maxFileChars).trimEnd()}\n... [truncated]` : contentRaw;

    deduped.set(key, {
      path: rawPath,
      dirPath,
      name,
      scope,
      depth,
      isLocal,
      priority,
      content,
      chars: content.length,
      tokensEst: estimateTextTokens(content),
      truncated,
      ...(raw.modifiedAt ? { modifiedAt: String(raw.modifiedAt) } : {}),
    });
  }

  const scopeRank = (s: RepoRuleScope) => (s === 'user' ? 0 : s === 'root' ? 1 : 2);
  const candidates = Array.from(deduped.values()).sort((a, b) => {
    const sr = scopeRank(a.scope) - scopeRank(b.scope);
    if (sr !== 0) return sr;
    if (activeChain && a.scope === 'subdir' && b.scope === 'subdir') {
      const aMatch = activeChain.has(a.dirPath) ? 0 : 1;
      const bMatch = activeChain.has(b.dirPath) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    if (a.depth !== b.depth) return a.depth - b.depth;
    if (a.dirPath !== b.dirPath) return a.dirPath.localeCompare(b.dirPath);
    return a.priority - b.priority;
  });

  const kept: LayeredRepoRuleFile[] = [];
  let totalChars = 0;
  let droppedCount = 0;
  const byScope = { user: 0, root: 0, subdir: 0 };

  for (const item of candidates) {
    if (kept.length >= maxFiles) {
      droppedCount += 1;
      continue;
    }
    const remaining = maxTotalChars - totalChars;
    if (remaining < 160) {
      droppedCount += 1;
      continue;
    }
    let finalItem = item;
    if (item.chars > remaining) {
      const sliced = `${item.content.slice(0, Math.max(80, remaining - 20)).trimEnd()}\n... [truncated]`;
      finalItem = {
        ...item,
        content: sliced,
        chars: sliced.length,
        tokensEst: estimateTextTokens(sliced),
        truncated: true,
      };
    }
    kept.push(finalItem);
    totalChars += finalItem.chars;
    byScope[finalItem.scope] += 1;
  }

  return {
    files: kept,
    totalChars,
    totalTokensEst: estimateTextTokens(kept.map(f => f.content).join('\n\n')),
    droppedCount,
    promptBlock: formatRepoRulesPrompt(kept),
    byScope,
  };
}

export function formatRepoRulesPrompt(files: LayeredRepoRuleFile[] = []): string {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return '';
  const scopeLabel = (s: RepoRuleScope) =>
    s === 'user' ? 'User Global' : s === 'root' ? 'Repo Root' : 'Subdirectory';
  const blocks = list.map((f, idx) => {
    const header = `#### [${idx + 1}] ${f.path} (${scopeLabel(f.scope)}${f.isLocal ? ' · local override' : ''})`;
    return `${header}\n${f.content}`;
  });
  return [
    'Follow these auto-discovered repository instruction and review files in precedence order (later/deeper files refine earlier ones):',
    ...blocks,
  ].join('\n\n');
}

// ============================================================================
// Explicit Plan Mode (Shift+Tab / Read-Only Gate)
// ============================================================================

export const PLAN_MODE_BLOCKED_CODING_TOOLS: Set<string> = new Set([
  'code_write_file',
  'code_edit_file',
  'code_apply_patch',
  'code_exec',
  'code_rollback',
  'code_git_pr',
]);

export const PLAN_MODE_BLOCKED_TOOLS: Set<string> = new Set([
  ...PLAN_MODE_BLOCKED_CODING_TOOLS,
  'vm_write_file',
  'vm_edit_file',
  'vm_exec',
  'ws_calendar_create_event',
  'ws_gmail_create_draft',
  'ws_gmail_send_draft',
  'ws_drive_save_note',
  'ws_tasks_upsert',
  'web_interactive_step',
  'browser_request_credential_fill',
]);

/**
 * Determine whether a tool call is allowed under Plan Mode's strict read-only gate.
 */
export function isToolAllowedInPlanMode(toolName = '', mcpAccessLevel?: string): boolean {
  const clean = String(toolName || '').trim();
  if (!clean) return false;
  if (mcpAccessLevel === 'write') return false;
  if (PLAN_MODE_BLOCKED_TOOLS.has(clean)) return false;
  if (/^ws_.*(?:create|send|save|upsert|delete|update|write)/i.test(clean)) return false;
  return true;
}

/**
 * Strip mutating tool declarations when Plan Mode is enabled.
 */
export function filterToolsForPlanMode(
  declarations: any[] = [],
  mcpAccessLookup?: Map<string, any> | null
): any[] {
  return (Array.isArray(declarations) ? declarations : []).filter(d => {
    const name = String(d?.name || '').trim();
    if (!name) return false;
    const entry = mcpAccessLookup?.get?.(name);
    return isToolAllowedInPlanMode(name, entry?.accessLevel);
  });
}

export function buildPlanModePromptDirective(opts: { codingSessionActive?: boolean } = {}): string {
  return [
    '### PLAN MODE ACTIVE — STRICT READ-ONLY GATE',
    '- You are currently in **Plan Mode** (`Shift+Tab`). Mutating tools (file edits, patches, shell exec, rollbacks, PR creation, VM writes, and external writes) are locked off for this turn.',
    opts.codingSessionActive
      ? '- Explore the repository strictly with read-only tools (`code_glob`, `code_grep`, `code_read_file`, `code_diagnostics`, `code_diff`, KB/search tools).'
      : '- Explore strictly with read-only tools (`search_kb_hybrid`, `grep_kb_corpus`, `read_pack_section`, `code_glob`, `code_grep`, `code_read_file`, `web_browse_extract`).',
    '- Do NOT claim you modified any files or ran commands. Instead, produce a concrete, minimal architectural plan wrapped in ONE `<kb-plan title="Concise Plan Title">...</kb-plan>` block covering:',
    '  1. **Goal & Scope**',
    '  2. **Files to Create / Modify** (exact paths & responsibilities)',
    '  3. **Implementation Steps**',
    '  4. **Verification & Edge Cases**',
    '- End by asking the user to approve the plan so they can click **Approve & Exit Plan Mode** to begin edits.',
  ].join('\n');
}

export interface ParsedPlanBlock {
  title: string;
  body: string;
  id: string;
}

export function parsePlanDraftFromResponse(rawMarkdown = ''): {
  cleanText: string;
  plans: ParsedPlanBlock[];
} {
  const raw = String(rawMarkdown || '').replace(/\r\n/g, '\n');
  const plans: ParsedPlanBlock[] = [];
  let seq = 0;
  const cleanText = raw
    .replace(/<kb-plan\b([^>]*)>([\s\S]*?)<\/kb-plan>/gi, (_full, attrStr, body) => {
      seq += 1;
      const titleMatch = String(attrStr || '').match(/title\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const title = String(titleMatch?.[1] || titleMatch?.[2] || 'Proposed Implementation Plan').trim();
      const planBody = String(body || '').trim();
      if (planBody) {
        plans.push({
          id: `plan-${seq}`,
          title: title.slice(0, 120),
          body: planBody,
        });
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleanText, plans };
}

// ============================================================================
// Live /context Breakdown & User-Invoked /compact <focus>
// ============================================================================

export function estimateTextTokens(text = ''): number {
  const len = String(text || '').length;
  if (len <= 0) return 0;
  return Math.ceil(len / 4);
}

export interface ContextBreakdownCategory {
  key: 'system_prompt' | 'repo_rules' | 'project_memory' | 'history' | 'sources' | 'tool_schemas' | 'other';
  label: string;
  tokens: number;
  chars: number;
  pct: number;
  color: string;
  detail: string;
}

export interface ContextBreakdownReport {
  usedTokens: number;
  maxTokens: number;
  freeTokens: number;
  utilizationPct: number;
  status: 'ok' | 'warn' | 'danger';
  messageCount: number;
  hasCompactionSummary: boolean;
  compactionSummaryTokens: number;
  repoRuleCount: number;
  categories: ContextBreakdownCategory[];
  topHeavyTurns: Array<{ index: number; role: string; tokens: number; preview: string }>;
}

export function computeContextBreakdown(opts: {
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
  attachmentsText?: string;
} = {}): ContextBreakdownReport {
  const maxTokens = Math.max(4096, Math.min(240_000, Number(opts.maxTokens) || 48_000));
  const systemText = [opts.systemPrompt || '', opts.instructions || ''].filter(Boolean).join('\n');
  const repoRulesText = String(opts.repoRulesText || '');
  const memText = [opts.projectMemory || '', opts.knowledgeGraphContext || ''].filter(Boolean).join('\n');
  const compactionSummary = String(opts.compactionSummary || '');

  const messages = Array.isArray(opts.messages) ? opts.messages : [];
  let historyChars = compactionSummary.length;
  const heavyTurns: Array<{ index: number; role: string; tokens: number; preview: string }> = [];
  messages.forEach((m, idx) => {
    const txt =
      typeof m?.text === 'string'
        ? m.text
        : Array.isArray(m?.parts)
          ? m.parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join(' ')
          : '';
    historyChars += txt.length;
    if (txt.length > 0) {
      heavyTurns.push({
        index: idx + 1,
        role: m?.role === 'user' ? 'user' : 'model',
        tokens: estimateTextTokens(txt),
        preview: txt.replace(/\s+/g, ' ').trim().slice(0, 96),
      });
    }
  });
  heavyTurns.sort((a, b) => b.tokens - a.tokens);

  const sources = Array.isArray(opts.sources) ? opts.sources : [];
  const sourcesChars = sources.reduce((acc, s) => acc + String(s?.text || '').length + String(s?.title || '').length, 0);

  const tools = Array.isArray(opts.toolDeclarations) ? opts.toolDeclarations : [];
  let toolChars = 0;
  for (const d of tools) {
    try {
      toolChars += JSON.stringify(d).length;
    } catch {}
  }

  const otherChars = String(opts.attachmentsText || '').length;

  const rawCats: Array<Omit<ContextBreakdownCategory, 'pct'>> = [
    {
      key: 'system_prompt',
      label: 'System & Instructions',
      chars: systemText.length,
      tokens: estimateTextTokens(systemText),
      color: '#64748b',
      detail: systemText ? 'Persona, grounding & mode directives' : 'Default prompt',
    },
    {
      key: 'repo_rules',
      label: 'Repo Rules',
      chars: repoRulesText.length,
      tokens: estimateTextTokens(repoRulesText),
      color: '#38bdf8',
      detail: Number(opts.repoRuleCount || 0) > 0
        ? `${Number(opts.repoRuleCount)} discovered file(s)`
        : 'No rule files loaded',
    },
    {
      key: 'project_memory',
      label: 'Memory & Graph',
      chars: memText.length,
      tokens: estimateTextTokens(memText),
      color: '#a78bfa',
      detail: memText ? 'Cross-thread memory & KG context' : 'Empty',
    },
    {
      key: 'history',
      label: 'Conversation History',
      chars: historyChars,
      tokens: estimateTextTokens('x'.repeat(historyChars)),
      color: '#22c55e',
      detail: compactionSummary
        ? `${messages.length} turn(s) + compacted anchor`
        : `${messages.length} turn(s)`,
    },
    {
      key: 'sources',
      label: 'Loaded Sources',
      chars: sourcesChars,
      tokens: estimateTextTokens('x'.repeat(sourcesChars)),
      color: '#f59e0b',
      detail: `${sources.length} [S#] source(s)`,
    },
    {
      key: 'tool_schemas',
      label: 'Tool Schemas',
      chars: toolChars,
      tokens: estimateTextTokens('x'.repeat(toolChars)),
      color: '#ec4899',
      detail: `${tools.length} active tool(s)`,
    },
    {
      key: 'other',
      label: 'Attachments & Other',
      chars: otherChars,
      tokens: estimateTextTokens('x'.repeat(otherChars)),
      color: '#94a3b8',
      detail: otherChars > 0 ? 'Attached context payloads' : 'None',
    },
  ];

  const usedTokens = rawCats.reduce((sum, c) => sum + c.tokens, 0);
  const freeTokens = Math.max(0, maxTokens - usedTokens);
  const utilizationPct = Math.min(100, Math.round((usedTokens / maxTokens) * 100));
  const status: 'ok' | 'warn' | 'danger' = utilizationPct >= 85 ? 'danger' : utilizationPct >= 65 ? 'warn' : 'ok';

  const categories: ContextBreakdownCategory[] = rawCats.map(c => ({
    ...c,
    pct: maxTokens > 0 ? Number(((c.tokens / maxTokens) * 100).toFixed(1)) : 0,
  }));

  return {
    usedTokens,
    maxTokens,
    freeTokens,
    utilizationPct,
    status,
    messageCount: messages.length,
    hasCompactionSummary: Boolean(compactionSummary.trim()),
    compactionSummaryTokens: estimateTextTokens(compactionSummary),
    repoRuleCount: Number(opts.repoRuleCount || 0),
    categories,
    topHeavyTurns: heavyTurns.slice(0, 3),
  };
}

export function buildFocusedCompactionPrompt(messages: any[] = [], focus = ''): string {
  const cleanFocus = String(focus || '').trim().slice(0, 500);
  const transcript = (Array.isArray(messages) ? messages : [])
    .map((m, i) => {
      const role = m?.role === 'user' ? 'USER' : 'ASSISTANT';
      const txt = String(
        typeof m?.text === 'string'
          ? m.text
          : Array.isArray(m?.parts)
            ? m.parts.map((p: any) => p?.text || '').join(' ')
            : ''
      ).trim();
      return `[${i + 1}] ${role}: ${txt.slice(0, 2400)}`;
    })
    .filter(Boolean)
    .join('\n\n');

  return [
    'Compact the following conversation into a concise, high-signal `<session-summary>` anchor so work can continue with minimal context loss.',
    cleanFocus
      ? `USER FOCUS DIRECTIVE (preserve extra detail for this): ${cleanFocus}`
      : 'Preserve: user goal, architectural decisions, exact file paths/symbols modified, test/diagnostic outcomes, unresolved errors, and next steps.',
    'Keep the output under 320 words using crisp Markdown bullets.',
    '',
    transcript,
  ].join('\n');
}

export function buildDeterministicCompactionSummary(messages: any[] = [], focus = ''): string {
  const list = Array.isArray(messages) ? messages : [];
  const cleanFocus = String(focus || '').trim();
  const focusTokens = cleanFocus
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(t => t.length >= 3);

  const userGoals: string[] = [];
  const fileRefs = new Set<string>();
  const focusHits: string[] = [];
  const keyOutcomes: string[] = [];

  for (const m of list) {
    const txt = String(
      typeof m?.text === 'string'
        ? m.text
        : Array.isArray(m?.parts)
          ? m.parts.map((p: any) => p?.text || '').join(' ')
          : ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!txt) continue;

    // Extract plausible repo file paths
    const pathMatches = txt.match(/\b(?:src|web|tests|lib|bin)\/[a-zA-Z0-9_./-]+\.[a-z]{1,6}\b/g) || [];
    for (const p of pathMatches) fileRefs.add(p);

    if (m?.role === 'user') {
      userGoals.push(txt.slice(0, 140));
    } else if (keyOutcomes.length < 4) {
      keyOutcomes.push(txt.slice(0, 160));
    }

    if (focusTokens.length > 0 && focusHits.length < 4) {
      const low = txt.toLowerCase();
      if (focusTokens.some(tok => low.includes(tok))) {
        focusHits.push(`${m?.role === 'user' ? 'User' : 'Model'}: ${txt.slice(0, 180)}`);
      }
    }
  }

  const lines: string[] = ['<session-summary>'];
  if (cleanFocus) lines.push(`Focus: ${cleanFocus}`);
  lines.push(`Turns compacted: ${list.length}`);
  if (userGoals.length) {
    lines.push('Requests:');
    for (const g of userGoals.slice(-4)) lines.push(`- ${g}`);
  }
  if (fileRefs.size > 0) {
    lines.push(`Files referenced: ${Array.from(fileRefs).slice(0, 12).join(', ')}`);
  }
  if (focusHits.length) {
    lines.push('Focus-relevant excerpts:');
    for (const fh of focusHits) lines.push(`- ${fh}`);
  } else if (keyOutcomes.length) {
    lines.push('Key outcomes:');
    for (const o of keyOutcomes.slice(-3)) lines.push(`- ${o}`);
  }
  lines.push('</session-summary>');
  return lines.join('\n');
}

// ============================================================================
// Unified Turn Rewind (/rewind) & Undo-Clear
// ============================================================================

export interface TurnCheckpointRecord {
  checkpointId: string;
  sessionId?: string;
  threadId?: string;
  turnIndex: number;
  nodeCount: number;
  lastNodeId: string;
  label: string;
  gitCommit?: string;
  gitBranch?: string;
  worktreeDirty?: boolean;
  createdAt: string;
}

export function buildTurnCheckpointRecord(input: Partial<TurnCheckpointRecord> & {
  checkpointId: string;
  turnIndex: number;
  nodeCount: number;
  lastNodeId?: string;
  label?: string;
}): TurnCheckpointRecord {
  return {
    checkpointId: String(input.checkpointId || '').trim().slice(0, 80),
    ...(input.sessionId ? { sessionId: String(input.sessionId).slice(0, 64) } : {}),
    ...(input.threadId ? { threadId: String(input.threadId).slice(0, 80) } : {}),
    turnIndex: Math.max(0, Math.floor(Number(input.turnIndex) || 0)),
    nodeCount: Math.max(0, Math.floor(Number(input.nodeCount) || 0)),
    lastNodeId: String(input.lastNodeId || '').slice(0, 80),
    label: String(input.label || `Turn ${input.turnIndex}`).replace(/\s+/g, ' ').trim().slice(0, 120),
    ...(input.gitCommit ? { gitCommit: String(input.gitCommit).slice(0, 64) } : {}),
    ...(input.gitBranch ? { gitBranch: String(input.gitBranch).slice(0, 80) } : {}),
    ...(typeof input.worktreeDirty === 'boolean' ? { worktreeDirty: input.worktreeDirty } : {}),
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

export function computeRewindPreview(
  nodes: any[] = [],
  checkpoints: TurnCheckpointRecord[] = [],
  targetCheckpointId = ''
): {
  ok: boolean;
  target: TurnCheckpointRecord | null;
  keptNodes: any[];
  droppedCount: number;
  error?: string;
} {
  const list = Array.isArray(nodes) ? nodes : [];
  const cp = (Array.isArray(checkpoints) ? checkpoints : []).find(c => c.checkpointId === targetCheckpointId) || null;
  if (!cp) {
    return {
      ok: false,
      target: null,
      keptNodes: list,
      droppedCount: 0,
      error: `Checkpoint "${targetCheckpointId}" not found.`,
    };
  }
  let keepCount = Math.min(list.length, Math.max(0, cp.nodeCount));
  if (cp.lastNodeId) {
    const idx = list.findIndex(n => n?.id === cp.lastNodeId);
    if (idx >= 0) keepCount = idx + 1;
  }
  const keptNodes = list.slice(0, keepCount);
  return {
    ok: true,
    target: cp,
    keptNodes,
    droppedCount: Math.max(0, list.length - keptNodes.length),
  };
}

export interface ClearUndoBuffer {
  threadId: string;
  title: string;
  nodes: any[];
  compactionSummary: string;
  checkpoints: TurnCheckpointRecord[];
  clearedAt: string;
}

export function createClearUndoBuffer(thread: any): ClearUndoBuffer | null {
  if (!thread || typeof thread !== 'object') return null;
  const nodes = Array.isArray(thread.nodes) ? thread.nodes.map((n: any) => ({ ...n })) : [];
  const checkpoints = Array.isArray(thread.checkpoints) ? thread.checkpoints.map((c: any) => ({ ...c })) : [];
  if (!nodes.length && !thread.compactionSummary) return null;
  return {
    threadId: String(thread.id || ''),
    title: String(thread.title || 'Thread'),
    nodes,
    compactionSummary: String(thread.compactionSummary || ''),
    checkpoints,
    clearedAt: new Date().toISOString(),
  };
}

export function restoreClearedThread(thread: any, undoBuffer: ClearUndoBuffer | null): boolean {
  if (!thread || !undoBuffer || thread.id !== undoBuffer.threadId) return false;
  thread.nodes = undoBuffer.nodes.map(n => ({ ...n }));
  thread.compactionSummary = undoBuffer.compactionSummary;
  thread.checkpoints = undoBuffer.checkpoints.map(c => ({ ...c }));
  thread.updatedAt = new Date().toISOString();
  return true;
}
