import { randomHex } from './crypto-utils.js';

export interface SubagentDefinition {
  name: string;
  description: string;
  tools: string[];
  disallowedTools: string[];
  model: string;
  isolation: 'worktree' | 'none';
  maxRounds: number;
  instructions: string;
  path: string;
  scope: string;
  issues: string[];
}

export interface LeaseRecord {
  id: string;
  owner: string;
  sessionId: string;
  branch: string;
  path: string;
  symbol: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
}

const HITL_TOOLS = new Set([
  'code_git_pr',
  'code_merge_worktree',
  'deploy_prod',
  'delete_workspace',
]);

function parseListValue(raw: string): string[] {
  const s = raw.trim();
  if (!s) return [];
  if (s.startsWith('[') && s.endsWith(']')) {
    return s
      .slice(1, -1)
      .split(',')
      .map(v => v.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  return s
    .split(',')
    .map(v => v.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

export function parseSubagentFrontmatter(markdown = '', relPath = '', scope = 'repo'): SubagentDefinition {
  const text = String(markdown || '');
  const issues: string[] = [];
  let frontmatter = '';
  let body = text;

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (fmMatch) {
    frontmatter = fmMatch[1];
    body = fmMatch[2].trim();
  }

  const meta: Record<string, string> = {};
  let activeListKey = '';
  const listBuckets: Record<string, string[]> = {};

  for (const line of frontmatter.split(/\r?\n/)) {
    const listItem = /^\s*-\s+(.+)$/.exec(line);
    if (listItem && activeListKey) {
      listBuckets[activeListKey] = listBuckets[activeListKey] || [];
      listBuckets[activeListKey].push(listItem[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      const k = kv[1].trim();
      const v = kv[2].trim();
      meta[k] = v.replace(/^["']|["']$/g, '');
      activeListKey = v === '' ? k : '';
    }
  }

  const fallbackName = relPath
    ? relPath.split('/').pop()!.replace(/\.md$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
    : 'subagent';
  const name = (meta.name || fallbackName).trim();
  const description = (meta.description || '').trim();
  const tools = listBuckets.tools || (meta.tools ? parseListValue(meta.tools) : []);
  const disallowedTools = listBuckets.disallowedTools || (meta.disallowedTools ? parseListValue(meta.disallowedTools) : []);
  const model = (meta.model || 'inherit').trim();
  const isolationRaw = (meta.isolation || 'none').trim().toLowerCase();
  const isolation: 'worktree' | 'none' = isolationRaw === 'worktree' ? 'worktree' : 'none';
  const rawMaxRounds = Number(meta.maxRounds);
  const maxRounds = Math.max(1, Math.min(48, Math.trunc(Number.isFinite(rawMaxRounds) && rawMaxRounds > 0 ? rawMaxRounds : 12)));

  if (!description) issues.push('Missing description in frontmatter.');

  return {
    name,
    description,
    tools,
    disallowedTools,
    model,
    isolation,
    maxRounds,
    instructions: body,
    path: relPath,
    scope,
    issues,
  };
}

export function resolveSubagentToolAllowlist(
  def: Partial<SubagentDefinition> = {},
  availableTools: string[] = [],
  opts: { allowHitlTools?: boolean; allowWhenNoAvailableTools?: boolean } = {}
): string[] {
  const avail = Array.isArray(availableTools) ? availableTools.map(String) : [];
  if (avail.length === 0 && !opts.allowWhenNoAvailableTools) {
    return [];
  }
  const requested = Array.isArray(def.tools) && def.tools.length > 0 ? def.tools : avail;
  const disallowed = new Set(Array.isArray(def.disallowedTools) ? def.disallowedTools.map(String) : []);
  const availSet = avail.length > 0 ? new Set(avail) : null;

  return Array.from(
    new Set(
      requested.filter(t => {
        if (!t || disallowed.has(t)) return false;
        if (!opts.allowHitlTools && HITL_TOOLS.has(t)) return false;
        if (availSet && !availSet.has(t)) return false;
        return true;
      })
    )
  );
}

export function pruneExpiredLeases(leases: LeaseRecord[] = [], nowMs = Date.now()): LeaseRecord[] {
  return (Array.isArray(leases) ? leases : []).filter(l => {
    if (!l || !l.owner || !l.path) return false;
    const exp = Date.parse(String(l.expiresAt || ''));
    return Number.isFinite(exp) && exp > nowMs;
  });
}

export function createLeaseRecord(input: {
  owner?: string;
  sessionId?: string;
  branch?: string;
  path?: string;
  symbol?: string;
  reason?: string;
  ttlMs?: number;
}): { ok: boolean; lease?: LeaseRecord; error?: string } {
  const owner = String(input.owner || '').trim();
  const rawPath = String(input.path || '').trim();
  if (!owner) return { ok: false, error: 'Lease owner is required.' };
  if (
    !rawPath ||
    rawPath.includes('\0') ||
    /^[\\/]/.test(rawPath) ||
    /^[A-Za-z]:/.test(rawPath)
  ) {
    return { ok: false, error: 'Valid relative file path is required.' };
  }
  const relPath = rawPath.replace(/\\/g, '/').trim();
  if (
    !relPath ||
    relPath.startsWith('/') ||
    /^[A-Za-z]:/.test(relPath) ||
    relPath.split('/').some(seg => seg === '..')
  ) {
    return { ok: false, error: 'Valid relative file path is required.' };
  }
  const rawTtl = Number(input.ttlMs);
  const ttlMs = Number.isFinite(rawTtl) && rawTtl > 0 ? Math.max(5_000, Math.min(3_600_000, Math.trunc(rawTtl))) : 300_000;
  const now = Date.now();
  return {
    ok: true,
    lease: {
      id: `lease_${randomHex(5)}`,
      owner,
      sessionId: String(input.sessionId || ''),
      branch: String(input.branch || ''),
      path: relPath,
      symbol: String(input.symbol || '').trim(),
      reason: String(input.reason || '').slice(0, 240),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    },
  };
}

export function evaluateWriteLeaseConflict(
  leases: LeaseRecord[] = [],
  req: { owner?: string; path?: string; symbol?: string } = {}
): { allowed: boolean; conflict?: LeaseRecord; reason: string } {
  const active = pruneExpiredLeases(leases);
  const owner = String(req.owner || '').trim();
  const relPath = String(req.path || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const symbol = String(req.symbol || '').trim();

  for (const l of active) {
    if (l.path !== relPath) continue;
    if (owner && l.owner === owner) continue;
    // File-wide lease conflicts with any write; symbol lease conflicts with same symbol or whole-file write.
    if (!l.symbol || !symbol || l.symbol === symbol) {
      return {
        allowed: false,
        conflict: l,
        reason: `File "${relPath}"${l.symbol ? ` (symbol ${l.symbol})` : ''} is currently leased by "${l.owner}".`,
      };
    }
  }
  return { allowed: true, reason: '' };
}

export function computeTaskBoardReadiness(tasks: any[] = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  const doneIds = new Set(list.filter(t => t?.status === 'done' || t?.status === 'completed').map(t => String(t.id)));
  const readyIds: string[] = [];
  const blockedIds: string[] = [];
  const quarantinedIds: string[] = [];

  for (const t of list) {
    if (!t?.id) continue;
    if (t.quarantined || t.status === 'quarantined') {
      quarantinedIds.push(String(t.id));
      continue;
    }
    if (doneIds.has(String(t.id)) || t.status === 'in_progress') continue;
    const deps: string[] = Array.isArray(t.blockedBy) ? t.blockedBy.map(String) : [];
    const allMet = deps.every(d => doneIds.has(d));
    if (allMet) readyIds.push(String(t.id));
    else blockedIds.push(String(t.id));
  }
  return { readyIds, blockedIds, quarantinedIds, doneCount: doneIds.size, totalCount: list.length };
}

export function detectTaskBoardDagCycle(
  existingTasks: any[] = [],
  newTaskId = '',
  newBlockedBy: string[] = []
): boolean {
  const adj = new Map<string, string[]>();
  for (const t of Array.isArray(existingTasks) ? existingTasks : []) {
    if (!t?.id) continue;
    adj.set(String(t.id), Array.isArray(t.blockedBy) ? t.blockedBy.map(String) : []);
  }
  if (newTaskId) {
    adj.set(String(newTaskId), (Array.isArray(newBlockedBy) ? newBlockedBy : []).map(String));
  }
  const visited = new Set<string>();
  const stack = new Set<string>();

  const dfs = (node: string): boolean => {
    if (stack.has(node)) return true;
    if (visited.has(node)) return false;
    visited.add(node);
    stack.add(node);
    for (const next of adj.get(node) || []) {
      if (dfs(next)) return true;
    }
    stack.delete(node);
    return false;
  };

  for (const id of adj.keys()) {
    if (dfs(id)) return true;
  }
  return false;
}

function extractBalancedParensSpan(source: string, openIdx: number, maxScanChars = 4096): { params: string; endIdx: number } {
  if (source[openIdx] !== '(') return { params: '', endIdx: -1 };
  let depth = 0;
  let quote: '"' | "'" | '`' | '' = '';
  const limit = Math.min(source.length, openIdx + Math.max(64, maxScanChars));
  for (let i = openIdx; i < limit; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return { params: source.slice(openIdx + 1, i).replace(/\s+/g, ' ').trim(), endIdx: i };
      }
    }
  }
  return { params: '', endIdx: -1 };
}

export function extractExportedSignatures(source = ''): Map<string, string> {
  const map = new Map<string, string>();
  const fnRe = /export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(source))) {
    const { params, endIdx } = extractBalancedParensSpan(source, m.index + m[0].length - 1);
    if (endIdx !== -1) map.set(m[1], params);
  }
  const clsRe = /export\s+class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  while ((m = clsRe.exec(source))) {
    map.set(m[1], 'class');
  }
  const constFnRe = /export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\(/g;
  while ((m = constFnRe.exec(source))) {
    const { params, endIdx } = extractBalancedParensSpan(source, m.index + m[0].length - 1);
    if (endIdx !== -1 && /^\s*(?::[^=]+)?=>/.test(source.slice(endIdx + 1, endIdx + 257))) {
      map.set(m[1], params);
    }
  }
  return map;
}

export function checkSymbolSignatureCompatibility(
  filePath = '',
  baseText = '',
  parentText = '',
  childText = ''
): Array<{ file: string; symbol: string; severity: 'error' | 'warning'; message: string }> {
  const baseSigs = extractExportedSignatures(baseText);
  const parentSigs = extractExportedSignatures(parentText);
  const childSigs = extractExportedSignatures(childText);
  const issues: Array<{ file: string; symbol: string; severity: 'error' | 'warning'; message: string }> = [];

  for (const [sym, baseSig] of baseSigs.entries()) {
    const pHas = parentSigs.has(sym);
    const cHas = childSigs.has(sym);
    if (!pHas && !cHas) continue;
    const pSig = parentSigs.get(sym);
    const cSig = childSigs.get(sym);
    if (pHas !== cHas) {
      issues.push({
        file: filePath,
        symbol: sym,
        severity: 'error',
        message: `Exported symbol "${sym}" was ${!cHas ? 'removed in child' : 'removed in parent'} while modified in the other branch.`,
      });
    } else if (pSig !== cSig && pSig !== baseSig && cSig !== baseSig) {
      issues.push({
        file: filePath,
        symbol: sym,
        severity: 'error',
        message: `Exported symbol "${sym}" signature diverged: parent(${pSig}) vs child(${cSig}).`,
      });
    } else if (pSig !== cSig) {
      issues.push({
        file: filePath,
        symbol: sym,
        severity: 'warning',
        message: `Exported symbol "${sym}" signature changed in one branch: parent(${pSig}) vs child(${cSig}).`,
      });
    }
  }

  for (const [sym, pSig] of parentSigs.entries()) {
    if (baseSigs.has(sym) || !childSigs.has(sym)) continue;
    const cSig = childSigs.get(sym);
    if (pSig !== cSig) {
      issues.push({
        file: filePath,
        symbol: sym,
        severity: 'error',
        message: `Newly added exported symbol "${sym}" signature diverged: parent(${pSig}) vs child(${cSig}).`,
      });
    }
  }
  return issues;
}

export type SubagentModelTier = 'fast' | 'balanced' | 'frontier';

export function resolveSubagentModelTier(raw: unknown): SubagentModelTier {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'inherit' || s === 'default' || s === 'balanced' || s === 'standard') return 'balanced';
  if (s === 'fast' || s === 'lite' || s === 'cheap' || s === 'haiku' || s.includes('flash-lite') || s.includes('mini')) {
    return 'fast';
  }
  if (s === 'frontier' || s === 'strong' || s === 'pro' || s.includes('opus') || s.includes('sonnet') || s.includes('o3')) {
    return 'frontier';
  }
  return 'balanced';
}

export function normalizeSubagentSummary(input: any = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const statusRaw = String(src.status || 'completed').trim().toLowerCase();
  const status = ['completed', 'failed', 'blocked', 'partial'].includes(statusRaw) ? statusRaw : 'completed';
  const findings = Array.isArray(src.findings)
    ? src.findings.map((f: any) => String(f || '').trim()).filter(Boolean).slice(0, 20)
    : [];
  const changedFiles = Array.from(
    new Set(
      (Array.isArray(src.changedFiles) ? src.changedFiles : [])
        .map((f: any) => String(f || '').replace(/\\/g, '/').trim())
        .filter((f: string) =>
          Boolean(f) &&
          !f.includes('\0') &&
          !f.startsWith('/') &&
          !/^[A-Za-z]:\//.test(f) &&
          !f.split('/').includes('..')
        )
    )
  ).slice(0, 80);
  const v = src.verification && typeof src.verification === 'object' ? src.verification : {};
  const checksRun = Array.isArray(v.checksRun) ? v.checksRun.map((c: any) => String(c || '').trim()).filter(Boolean).slice(0, 20) : [];
  const confNum = Number(src.confidence);
  const confidence = Number.isFinite(confNum) ? Math.max(0, Math.min(1, confNum)) : (status === 'completed' ? 0.75 : 0.3);
  return {
    status,
    findings,
    changedFiles,
    branch: String(src.branch || '').trim(),
    verification: {
      passed: Boolean(v.passed),
      summary: String(v.summary || '').trim().slice(0, 400),
      checksRun,
    },
    confidence,
  };
}
