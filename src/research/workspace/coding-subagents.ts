/**
 * Pure, runtime-agnostic helpers for Phase 3 Subagents, Worktree Parallelism,
 * STORM-style advisory write-time leases, semantic signature compatibility checks,
 * and Task Board DAG cycle validation. Zero Node.js or DOM globals.
 */

export type SubagentModelTier = 'fast' | 'balanced' | 'frontier';
export type SubagentIsolation = 'shared' | 'worktree';

export interface SubagentDefinition {
  name: string;
  description: string;
  sourcePath: string;
  scope: string;
  tools: string[];
  disallowedTools: string[];
  model: string;
  modelTier: SubagentModelTier;
  isolation: SubagentIsolation;
  maxRounds: number;
  instructions: string;
  valid: boolean;
  issues: string[];
}

export interface SubagentSummary {
  status: 'completed' | 'failed' | 'blocked' | 'timeout' | 'quarantined';
  findings: string[];
  changedFiles: string[];
  branch: string;
  verification: {
    passed: boolean;
    summary: string;
    checksRun: string[];
  };
  confidence: number;
}

export interface TeamWriteLease {
  id: string;
  owner: string;
  sessionId: string;
  branch: string;
  path: string;
  symbol: string;
  reason: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface LeaseConflictResult {
  allowed: boolean;
  conflict: TeamWriteLease | null;
  reason: string;
}

export interface ExportedSymbolSignature {
  name: string;
  kind: 'function' | 'class' | 'const' | 'type' | 'interface';
  params: string;
  arity: number;
  hasRest: boolean;
  requiredArity: number;
}

export interface SignatureCompatibilityIssue {
  path: string;
  symbol: string;
  kind: 'removed_export' | 'kind_changed' | 'arity_mismatch' | 'parent_child_drift';
  severity: 'error' | 'warning';
  detail: string;
}

export interface SubagentMergeLayerResult {
  ok: boolean;
  summary: string;
  details?: any;
}

export interface SubagentMergeReport {
  ok: boolean;
  dryRun: boolean;
  merged: boolean;
  parentBranch: string;
  childBranch: string;
  sharedFiles: string[];
  layers: {
    textualMerge: SubagentMergeLayerResult;
    verification: SubagentMergeLayerResult;
    signatureCompatibility: SubagentMergeLayerResult;
  };
  signatureIssues: SignatureCompatibilityIssue[];
  error?: string;
}

const DEFAULT_MAX_ROUNDS = 12;
const MIN_MAX_ROUNDS = 1;
const MAX_MAX_ROUNDS = 40;
const DEFAULT_LEASE_TTL_MS = 10 * 60 * 1000;
const MAX_LEASE_TTL_MS = 60 * 60 * 1000;

function cleanStr(val: unknown, maxLen = 240): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeRelPath(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .trim();
  if (!s || s.startsWith('/') || /^[a-zA-Z]:/.test(s)) return '';
  const parts = s.split('/').filter(Boolean);
  if (parts.some(p => p === '..' || p === '.')) return '';
  return parts.join('/');
}

function slugName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function parseListValue(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1)
      : trimmed;
  return inner
    .split(/[,]+/)
    .map(item => item.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean)
    .slice(0, 64);
}

/**
 * Resolve a model hint or alias into a cost/capability tier.
 */
export function resolveSubagentModelTier(modelSpec = ''): SubagentModelTier {
  const clean = cleanStr(modelSpec, 80).toLowerCase();
  if (!clean || clean === 'balanced' || clean === 'default' || clean.includes('sonnet')) {
    return 'balanced';
  }
  if (
    clean === 'fast' ||
    clean === 'cheap' ||
    clean === 'light' ||
    clean.includes('flash') ||
    clean.includes('haiku') ||
    clean.includes('mini') ||
    clean.includes('lite')
  ) {
    return 'fast';
  }
  if (
    clean === 'frontier' ||
    clean === 'deep' ||
    clean === 'reasoning' ||
    clean.includes('opus') ||
    clean.includes('pro') ||
    clean.includes('ultra')
  ) {
    return 'frontier';
  }
  return 'balanced';
}

/**
 * Parse a file-driven subagent markdown definition (`.agents/*.md` or `.claude/agents/*.md`).
 * Supports YAML-style frontmatter with inline lists or indented `- item` lists.
 */
export function parseSubagentFrontmatter(
  markdown = '',
  sourcePath = '',
  scope = 'repo'
): SubagentDefinition {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  const normSource = normalizeRelPath(sourcePath) || cleanStr(sourcePath, 160);
  const fallbackBase = normSource.split('/').pop()?.replace(/\.md$/i, '') || 'subagent';
  const issues: string[] = [];

  const fields: Record<string, string | string[]> = {};
  let body = text;

  if (text.startsWith('---\n')) {
    const endIdx = text.indexOf('\n---\n', 4);
    const endEof = endIdx === -1 && text.endsWith('\n---') ? text.length - 4 : -1;
    const closeAt = endIdx !== -1 ? endIdx : endEof;
    if (closeAt !== -1) {
      const fm = text.slice(4, closeAt);
      body = endIdx !== -1 ? text.slice(endIdx + 5) : '';
      const lines = fm.split('\n');
      let currentKey = '';
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        if (currentKey && /^-\s+/.test(trimmed)) {
          const item = trimmed.replace(/^-\s+/, '').replace(/^['"]|['"]$/g, '').trim();
          if (item) {
            const existing = Array.isArray(fields[currentKey])
              ? (fields[currentKey] as string[])
              : [];
            existing.push(item);
            fields[currentKey] = existing;
          }
          continue;
        }
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx <= 0) continue;
        const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
        const val = trimmed.slice(colonIdx + 1).trim();
        currentKey = key;
        if (!val) {
          fields[key] = [];
        } else {
          fields[key] = val.replace(/^['"]|['"]$/g, '').trim();
        }
      }
    } else {
      issues.push('Unclosed frontmatter block (missing closing ---).');
    }
  }

  const rawName = Array.isArray(fields.name) ? fields.name[0] || '' : String(fields.name || '');
  const name = slugName(rawName || fallbackBase) || 'subagent';
  const rawDesc = Array.isArray(fields.description)
    ? fields.description.join(' ')
    : String(fields.description || '');
  const description = cleanStr(rawDesc, 400);
  if (!description) {
    issues.push('Missing description in subagent frontmatter.');
  }

  const toToolList = (val: string | string[] | undefined): string[] => {
    if (!val) return [];
    const items = Array.isArray(val) ? val : parseListValue(val);
    return Array.from(
      new Set(
        items
          .map(t => cleanStr(t, 64))
          .filter(t => /^[a-zA-Z0-9_.:-]+$/.test(t))
      )
    ).slice(0, 64);
  };

  const tools = toToolList(fields.tools);
  const disallowedTools = toToolList(fields.disallowedtools || fields['disallowed-tools']);
  const model = cleanStr(Array.isArray(fields.model) ? fields.model[0] : fields.model || '', 80);
  const modelTier = resolveSubagentModelTier(model);

  const rawIsolation = cleanStr(
    Array.isArray(fields.isolation) ? fields.isolation[0] : fields.isolation || '',
    32
  ).toLowerCase();
  const isolation: SubagentIsolation = rawIsolation === 'worktree' ? 'worktree' : 'shared';
  if (rawIsolation && rawIsolation !== 'worktree' && rawIsolation !== 'shared') {
    issues.push(`Unknown isolation mode "${rawIsolation}"; defaulting to "shared".`);
  }

  const rawRounds = Number(Array.isArray(fields.maxrounds) ? fields.maxrounds[0] : fields.maxrounds || fields['max-rounds']);
  let maxRounds = DEFAULT_MAX_ROUNDS;
  if (Number.isFinite(rawRounds) && rawRounds > 0) {
    maxRounds = Math.max(MIN_MAX_ROUNDS, Math.min(MAX_MAX_ROUNDS, Math.floor(rawRounds)));
  }

  const instructions = body.trim().slice(0, 24_000);
  if (!instructions) {
    issues.push('Subagent definition body (instructions) is empty.');
  }

  return {
    name,
    description,
    sourcePath: normSource,
    scope: cleanStr(scope, 32) || 'repo',
    tools,
    disallowedTools,
    model,
    modelTier,
    isolation,
    maxRounds,
    instructions,
    valid: Boolean(name && instructions && !issues.some(i => i.startsWith('Unclosed'))),
    issues,
  };
}

/**
 * Compute the effective tool allowlist for a subagent. Never escalates outside
 * `availableTools`, applies `disallowedTools` after `tools`, and blocks HITL-only
 * external PR creation unless `allowHitlTools` is explicitly true.
 */
export function resolveSubagentToolAllowlist(
  def: Pick<SubagentDefinition, 'tools' | 'disallowedTools'> | null | undefined,
  availableTools: string[] = [],
  { allowHitlTools = false }: { allowHitlTools?: boolean } = {}
): string[] {
  const avail = Array.from(new Set((availableTools || []).map(t => String(t || '').trim()).filter(Boolean)));
  const availSet = new Set(avail);
  const requested = Array.isArray(def?.tools) && def!.tools.length > 0
    ? def!.tools.filter(t => availSet.has(t))
    : avail;
  const denied = new Set(Array.isArray(def?.disallowedTools) ? def!.disallowedTools : []);
  if (!allowHitlTools) {
    denied.add('code_git_pr');
  }
  return Array.from(new Set(requested.filter(t => !denied.has(t))));
}

/**
 * Build a compact, bounded structured summary returned from a child subagent
 * to the parent context window.
 */
export function normalizeSubagentSummary(raw: any = {}): SubagentSummary {
  const allowedStatuses = new Set(['completed', 'failed', 'blocked', 'timeout', 'quarantined']);
  const statusRaw = cleanStr(raw?.status || 'completed', 32).toLowerCase();
  const status = (allowedStatuses.has(statusRaw) ? statusRaw : 'failed') as SubagentSummary['status'];

  const findings = (Array.isArray(raw?.findings) ? raw.findings : [])
    .map((f: unknown) => cleanStr(f, 360))
    .filter(Boolean)
    .slice(0, 20);

  const changedFiles: string[] = Array.from(
    new Set<string>(
      (Array.isArray(raw?.changedFiles) ? raw.changedFiles : [])
        .map((p: unknown) => normalizeRelPath(p))
        .filter((p): p is string => Boolean(p))
    )
  ).slice(0, 80);

  const branch = cleanStr(raw?.branch || '', 120);
  const checksRun = (Array.isArray(raw?.verification?.checksRun) ? raw.verification.checksRun : [])
    .map((c: unknown) => cleanStr(c, 160))
    .filter(Boolean)
    .slice(0, 20);
  const verificationPassed = Boolean(raw?.verification?.passed);
  const verificationSummary = cleanStr(raw?.verification?.summary || '', 300);

  const confRaw = Number(raw?.confidence);
  const confidence = Number.isFinite(confRaw)
    ? Number(Math.max(0, Math.min(1, confRaw)).toFixed(2))
    : status === 'completed' && verificationPassed
      ? 0.85
      : 0.4;

  return {
    status,
    findings,
    changedFiles,
    branch,
    verification: {
      passed: verificationPassed,
      summary: verificationSummary,
      checksRun,
    },
    confidence,
  };
}

/**
 * Remove expired advisory write-time leases.
 */
export function pruneExpiredLeases(
  leases: TeamWriteLease[] = [],
  nowMs = Date.now()
): TeamWriteLease[] {
  if (!Array.isArray(leases)) return [];
  return leases.filter(l => {
    if (!l || !l.owner || !l.path) return false;
    const exp = Date.parse(String(l.expiresAt || ''));
    if (!Number.isFinite(exp)) return true;
    return exp > nowMs;
  });
}

/**
 * Build a validated advisory write-time lease record.
 */
export function createLeaseRecord({
  owner = '',
  sessionId = '',
  branch = '',
  path: relPath = '',
  symbol = '',
  reason = '',
  ttlMs = DEFAULT_LEASE_TTL_MS,
  nowMs = Date.now(),
}: {
  owner?: string;
  sessionId?: string;
  branch?: string;
  path?: string;
  symbol?: string;
  reason?: string;
  ttlMs?: number;
  nowMs?: number;
} = {}): { ok: true; lease: TeamWriteLease } | { ok: false; error: string } {
  const cleanOwner = cleanStr(owner, 64);
  const cleanPath = normalizeRelPath(relPath);
  const cleanSymbol = cleanStr(symbol, 80).replace(/[^a-zA-Z0-9_.$]/g, '');
  if (!cleanOwner) return { ok: false, error: 'Lease requires an owner/agentName.' };
  if (!cleanPath) return { ok: false, error: 'Lease requires a valid relative file path.' };
  const clampedTtl = Math.max(5_000, Math.min(MAX_LEASE_TTL_MS, Math.floor(Number(ttlMs) || DEFAULT_LEASE_TTL_MS)));
  const idSeed = `${cleanPath}${cleanSymbol ? `#${cleanSymbol}` : ''}::${cleanOwner}::${nowMs}`;
  let hash = 2166136261;
  for (let i = 0; i < idSeed.length; i += 1) {
    hash ^= idSeed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const id = `lease_${(hash >>> 0).toString(36)}`;
  return {
    ok: true,
    lease: {
      id,
      owner: cleanOwner,
      sessionId: cleanStr(sessionId, 80),
      branch: cleanStr(branch, 120),
      path: cleanPath,
      symbol: cleanSymbol,
      reason: cleanStr(reason, 200),
      acquiredAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + clampedTtl).toISOString(),
    },
  };
}

/**
 * STORM-style advisory write-time lease conflict check.
 * - Same owner is always allowed (re-entrant).
 * - A whole-file lease (symbol === '') conflicts with any write or symbol lease on that file.
 * - A symbol lease conflicts with whole-file writes/leases on that file or the same symbol.
 */
export function evaluateWriteLeaseConflict(
  leases: TeamWriteLease[] = [],
  {
    owner = '',
    path: relPath = '',
    symbol = '',
    nowMs = Date.now(),
  }: { owner?: string; path?: string; symbol?: string; nowMs?: number } = {}
): LeaseConflictResult {
  const cleanPath = normalizeRelPath(relPath);
  const cleanOwner = cleanStr(owner, 64);
  const cleanSymbol = cleanStr(symbol, 80).replace(/[^a-zA-Z0-9_.$]/g, '');
  if (!cleanPath) return { allowed: true, conflict: null, reason: '' };

  const active = pruneExpiredLeases(leases, nowMs);
  for (const lease of active) {
    if (lease.path !== cleanPath) continue;
    if (cleanOwner && lease.owner === cleanOwner) continue;
    const isWholeFileLease = !lease.symbol;
    const isWholeFileReq = !cleanSymbol;
    if (isWholeFileLease || isWholeFileReq || lease.symbol === cleanSymbol) {
      const target = lease.symbol ? `${lease.path}#${lease.symbol}` : lease.path;
      return {
        allowed: false,
        conflict: lease,
        reason: `Write lease held by "${lease.owner}" on ${target} until ${lease.expiresAt}.`,
      };
    }
  }
  return { allowed: true, conflict: null, reason: '' };
}

function countParams(paramList: string): { arity: number; requiredArity: number; hasRest: boolean } {
  const clean = paramList.trim();
  if (!clean) return { arity: 0, requiredArity: 0, hasRest: false };
  // Split top-level commas ignoring nested (), <>, {}, []
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '(' || ch === '<' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '>' || ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(clean.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  let hasRest = false;
  let requiredArity = 0;
  for (const p of parts) {
    if (!p) continue;
    if (p.startsWith('...')) {
      hasRest = true;
      continue;
    }
    const isOptional = /\?(\s*:|$)/.test(p) || p.includes('=');
    if (!isOptional) requiredArity += 1;
  }
  return { arity: parts.filter(Boolean).length, requiredArity, hasRest };
}

/**
 * Extract exported JS/TS symbol signatures cleanly for semantic pre-merge compatibility checks.
 */
export function extractExportedSignatures(sourceText = ''): ExportedSymbolSignature[] {
  const text = String(sourceText ?? '');
  const out = new Map<string, ExportedSymbolSignature>();

  // Exported functions: export (async)? function name(...)
  const fnRe = /\bexport\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{}()]*>)?\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(text)) !== null) {
    const name = m[1];
    const params = m[2].replace(/\s+/g, ' ').trim();
    const { arity, requiredArity, hasRest } = countParams(params);
    out.set(name, { name, kind: 'function', params, arity, requiredArity, hasRest });
  }

  // Exported arrow / function expressions: export const foo = (async)? (...) =>
  const constFnRe = /\bexport\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:<[^>{}()]*>)?\s*\(([^)]*)\)\s*(?::[^=]+)?=>/g;
  while ((m = constFnRe.exec(text)) !== null) {
    const name = m[1];
    if (out.has(name)) continue;
    const params = m[2].replace(/\s+/g, ' ').trim();
    const { arity, requiredArity, hasRest } = countParams(params);
    out.set(name, { name, kind: 'const', params, arity, requiredArity, hasRest });
  }

  // Exported classes
  const classRe = /\bexport\s+(?:default\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  while ((m = classRe.exec(text)) !== null) {
    const name = m[1];
    if (!out.has(name)) {
      out.set(name, { name, kind: 'class', params: '', arity: 0, requiredArity: 0, hasRest: false });
    }
  }

  // Exported interfaces & types
  const typeRe = /\bexport\s+(interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  while ((m = typeRe.exec(text)) !== null) {
    const kind = m[1] === 'interface' ? 'interface' : 'type';
    const name = m[2];
    if (!out.has(name)) {
      out.set(name, { name, kind, params: '', arity: 0, requiredArity: 0, hasRest: false });
    }
  }

  return Array.from(out.values());
}

/**
 * Layer-3 semantic conflict check: compare exported symbol signatures between
 * base, parent, and child versions of a shared file.
 */
export function checkSymbolSignatureCompatibility(
  filePath: string,
  baseContent = '',
  parentContent = '',
  childContent = ''
): SignatureCompatibilityIssue[] {
  const pathClean = normalizeRelPath(filePath) || filePath;
  const baseMap = new Map(extractExportedSignatures(baseContent).map(s => [s.name, s]));
  const parentMap = new Map(extractExportedSignatures(parentContent).map(s => [s.name, s]));
  const childMap = new Map(extractExportedSignatures(childContent).map(s => [s.name, s]));
  const issues: SignatureCompatibilityIssue[] = [];

  for (const [name, baseSig] of baseMap.entries()) {
    const parentSig = parentMap.get(name);
    const childSig = childMap.get(name);
    if (parentSig && !childSig) {
      issues.push({
        path: pathClean,
        symbol: name,
        kind: 'removed_export',
        severity: 'error',
        detail: `Child branch removed exported symbol "${name}" that parent still exports.`,
      });
      continue;
    }
    if (!parentSig || !childSig) continue;

    if (parentSig.kind !== childSig.kind) {
      issues.push({
        path: pathClean,
        symbol: name,
        kind: 'kind_changed',
        severity: 'error',
        detail: `Symbol "${name}" changed kind: parent=${parentSig.kind}, child=${childSig.kind}.`,
      });
      continue;
    }

    const parentChanged = parentSig.params !== baseSig.params || parentSig.requiredArity !== baseSig.requiredArity;
    const childChanged = childSig.params !== baseSig.params || childSig.requiredArity !== baseSig.requiredArity;

    if (parentChanged && childChanged && parentSig.params !== childSig.params) {
      issues.push({
        path: pathClean,
        symbol: name,
        kind: 'parent_child_drift',
        severity: 'error',
        detail: `Both parent (${parentSig.params}) and child (${childSig.params}) modified signature of "${name}".`,
      });
    } else if (
      (parentSig.kind === 'function' || parentSig.kind === 'const') &&
      childSig.requiredArity > parentSig.requiredArity &&
      !parentSig.hasRest &&
      childSig.requiredArity > baseSig.requiredArity
    ) {
      issues.push({
        path: pathClean,
        symbol: name,
        kind: 'arity_mismatch',
        severity: 'warning',
        detail: `Child increased required arguments of "${name}" from ${parentSig.requiredArity} to ${childSig.requiredArity}.`,
      });
    }
  }

  return issues;
}

/**
 * Detect whether adding/updating `candidateId` with `blockedBy` introduces a cycle
 * in the Team Task Board DAG.
 */
export function detectTaskBoardDagCycle(
  tasks: Array<{ id?: string; blockedBy?: string[] }> = [],
  candidateId = '',
  blockedBy: string[] = []
): boolean {
  const startId = String(candidateId || '').trim();
  const deps = Array.isArray(blockedBy) ? blockedBy.map(d => String(d || '').trim()).filter(Boolean) : [];
  if (!startId || !deps.length) return false;
  if (deps.includes(startId)) return true;

  const adj = new Map<string, string[]>();
  for (const t of tasks || []) {
    const tid = String(t?.id || '').trim();
    if (!tid) continue;
    adj.set(tid, Array.isArray(t.blockedBy) ? t.blockedBy.map(x => String(x || '').trim()).filter(Boolean) : []);
  }
  adj.set(startId, deps);

  const visited = new Set<string>();
  const stack = [...deps];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === startId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const nexts = adj.get(cur) || [];
    for (const n of nexts) {
      if (n === startId) return true;
      if (!visited.has(n)) stack.push(n);
    }
  }
  return false;
}

/**
 * Compute ready, blocked, and quarantined task partitions for the Team Task Board DAG.
 */
export function computeTaskBoardReadiness(
  tasks: Array<{ id: string; status?: string; blockedBy?: string[]; quarantined?: boolean }> = []
): { readyIds: string[]; blockedIds: string[]; quarantinedIds: string[]; doneIds: string[] } {
  const doneSet = new Set(tasks.filter(t => t.status === 'done').map(t => t.id));
  const readyIds: string[] = [];
  const blockedIds: string[] = [];
  const quarantinedIds: string[] = [];
  const doneIds: string[] = [];

  for (const t of tasks) {
    if (t.quarantined || t.status === 'quarantined') {
      quarantinedIds.push(t.id);
      continue;
    }
    if (t.status === 'done') {
      doneIds.push(t.id);
      continue;
    }
    const deps = Array.isArray(t.blockedBy) ? t.blockedBy : [];
    const waiting = deps.some(depId => !doneSet.has(depId));
    if (waiting) blockedIds.push(t.id);
    else readyIds.push(t.id);
  }
  return { readyIds, blockedIds, quarantinedIds, doneIds };
}
