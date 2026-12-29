import { canonicalizeJson, randomHexToken, sha256HexAsync, sha256HexSync } from "./primitives.js";
import { logSwallowed } from "../error-log.js";

/**
 * progent-policy.ts
 *
 * Progent Privilege-Confinement Policy DSL & Monotonic Semilattice Engine (arXiv:2504.11703):
 *   1. Scoped initial task-policy derivation from user intent & connector scope
 *   2. Fine-grained argument/domain/path/command/slot policy evaluation
 *   3. Monotonic narrowing meet operator (strictly rejects widening attempts)
 *   4. Passkey/HITL re-authorization widening with cryptographic audit grants
 */


export const PROGENT_INTRINSIC_TOOLS = Object.freeze(['narrow_run_policy'] as const);

export const PROGENT_NARROW_POLICY_DECLARATION = Object.freeze({
  name: 'narrow_run_policy',
  description:
    'Monotonically narrow (tighten) the active Progent security confinement policy for this run. Widening attempts are strictly rejected.',
  parameters: {
    type: 'OBJECT',
    properties: {
      reason: { type: 'STRING', description: 'Short rationale for tightening the security boundary.' },
      allowedTools: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedWritePathPrefixes: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedReadPathPrefixes: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedDomains: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedUrlPrefixes: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedCommands: { type: 'ARRAY', items: { type: 'STRING' } },
      allowedWorkspaceSlots: { type: 'ARRAY', items: { type: 'STRING' } },
      maxTimeoutMs: { type: 'NUMBER' },
      allowExternalNetwork: { type: 'BOOLEAN' },
      allowProcessExec: { type: 'BOOLEAN' },
      onViolation: { type: 'STRING', enum: ['require_reauth', 'deny'] },
    },
    required: ['reason'],
  },
});

export interface ProgentArgPredicates {
  forbiddenKeys?: string[];
  argPrefix?: Record<string, string>;
  argRegex?: Record<string, string>;
}

export interface ProgentToolRule {
  argPredicates?: ProgentArgPredicates;
}

export interface ProgentReauthGrant {
  grantId: string;
  approvalId: string;
  authorizedBy: string;
  toolName: string;
  violationKind: string;
  wideningApplied: string[];
  argDigestSha256: string;
  reason: string;
  grantedAt: string;
}

export interface ProgentPolicy {
  runId: string;
  revision: number;
  allowedTools: string[] | null;
  allowedWritePathPrefixes: string[] | null;
  allowedReadPathPrefixes: string[] | null;
  allowedDomains: string[] | null;
  allowedUrlPrefixes: string[] | null;
  allowedCommands: string[] | null;
  allowedWorkspaceSlots: string[] | null;
  maxTimeoutMs: number | null;
  allowExternalNetwork: boolean;
  allowProcessExec: boolean;
  onViolation: 'require_reauth' | 'deny';
  toolRules: Record<string, ProgentToolRule>;
  reauthorizationGrants: ProgentReauthGrant[];
  policyDigestSha256: string;
}

export interface ProgentEvalResult {
  ok?: boolean;
  allowed: boolean;
  decision: 'allow' | 'require_reauth' | 'deny';
  policyViolated: boolean;
  requiresReauth: boolean;
  violationKind: string;
  reason: string;
  nextPolicy?: ProgentPolicy;
  rejectedWidenings?: string[];
}

export interface ProgentNarrowResult {
  ok: boolean;
  widenedAttempted?: boolean;
  rejectedWidenings?: string[];
  policy: ProgentPolicy;
  error?: string;
}

export interface ProgentWidenResult {
  ok: boolean;
  policy?: ProgentPolicy;
  grant?: ProgentReauthGrant;
  wideningApplied?: string[];
  error?: string;
}

const TRUSTED_REAUTH_SOURCES: readonly string[] = Object.freeze([
  'passkey_hitl',
  'user_hitl',
  'webauthn_passkey',
  'admin_hitl',
  'hitl',
]);

const WRITE_PATH_TOOLS = new Set([
  'vm_write_file',
  'vm_edit_file',
  'vm_delete_file',
  'vm_mkdir',
  'vm_move_file',
  'vm_copy_file',
  'write_file',
  'edit_file',
]);

const READ_PATH_TOOLS: readonly string[] = Object.freeze([
  'vm_read_file',
  'vm_list_files',
  'vm_stat_file',
  'read_file',
]);

const EXEC_TOOLS: readonly string[] = Object.freeze([
  'vm_exec',
  'bash',
  'sandbox_run_python',
  'wasm_run_python',
  'wasm_run_js',
]);

const NETWORK_TOOLS = new Set([
  'web_browse_extract',
  'web_interactive_step',
  'web_fetch',
  'web_search',
  'fetch_url',
  'browser_navigate',
  'browser_open',
]);

function dedupeStrings(arr: unknown[], normalizer?: (v: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const raw = String(item ?? '').trim();
    const norm = normalizer ? normalizer(raw) : raw;
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function normalizeDomainToken(val: unknown): string {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  let host = raw;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      host = new URL(raw).hostname;
    } catch {
      host = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0] || '';
    }
  } else {
    host = raw.split(/[/?#]/)[0] || '';
  }
  host = host.replace(/:\d+$/, '').trim().toLowerCase().replace(/^\*\./, '').replace(/\.+$/, '');
  if (!host || /\s/.test(host)) return '';
  return host;
}

export function isDomainCoveredByList(host: unknown, allowedDomains: unknown[]): boolean {
  const normHost = normalizeDomainToken(host);
  if (!normHost || !Array.isArray(allowedDomains) || allowedDomains.length === 0) return false;
  for (const item of allowedDomains) {
    const d = normalizeDomainToken(item);
    if (!d) continue;
    if (normHost === d || normHost.endsWith(`.${d}`)) return true;
  }
  return false;
}

export function normalizeUrlPrefix(val: unknown): string {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const origin = `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}`;
    return `${origin}${u.pathname}${u.search}`;
  } catch {
    return raw.toLowerCase();
  }
}

export function isUrlPrefixCovered(url: unknown, allowedPrefixes: unknown[]): boolean {
  const normUrl = normalizeUrlPrefix(url);
  if (!normUrl || !Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) return false;
  for (const p of allowedPrefixes) {
    const normP = normalizeUrlPrefix(p);
    if (!normP) continue;
    if (normUrl === normP || normUrl.startsWith(normP)) {
      if (normP.endsWith('/') || normUrl.length === normP.length) return true;
      const nextCh = normUrl[normP.length];
      if (nextCh === '/' || nextCh === '?' || nextCh === '#') return true;
    }
  }
  return false;
}

function canonicalizeRelativePath(val: unknown): { path: string; invalid: boolean } {
  const raw = String(val ?? '').trim();
  if (!raw) return { path: '', invalid: false };
  if (raw.includes('\0')) return { path: '', invalid: true };
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (decoded.includes('\0')) return { path: '', invalid: true };
  const slashNorm = raw.replace(/\\/g, '/');
  const hadTrailingSlash = slashNorm.endsWith('/');
  const rawSegments = slashNorm.split('/');
  const parts: string[] = [];
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    const lowerSeg = seg.toLowerCase();
    if (seg === '..' || lowerSeg === '%2e%2e' || lowerSeg === '.%2e' || lowerSeg === '%2e.') {
      if (parts.length === 0) return { path: '', invalid: true };
      parts.pop();
      continue;
    }
    if (lowerSeg.includes('%2f') || lowerSeg.includes('%5c')) {
      return { path: '', invalid: true };
    }
    parts.push(seg);
  }
  if (parts.length === 0) return { path: '', invalid: false };
  return { path: `${parts.join('/')}${hadTrailingSlash ? '/' : ''}`, invalid: false };
}

export function normalizePathPrefix(val: unknown): string {
  const canon = canonicalizeRelativePath(val);
  if (canon.invalid || !canon.path) return '';
  return canon.path;
}

export function isPathCoveredByPrefix(targetPath: unknown, prefix: unknown): boolean {
  const target = canonicalizeRelativePath(targetPath);
  const pref = canonicalizeRelativePath(prefix);
  if (target.invalid || pref.invalid) return false;
  if (!pref.path) return true;
  if (!target.path) return false;
  if (pref.path.endsWith('/')) {
    return target.path.startsWith(pref.path) || `${target.path}/` === pref.path;
  }
  return target.path === pref.path || target.path.startsWith(`${pref.path}/`);
}

export function isPathPrefixSubsumed(candidatePrefix: unknown, parentPrefixes: unknown[]): boolean {
  const cand = canonicalizeRelativePath(candidatePrefix);
  if (cand.invalid || !cand.path || !Array.isArray(parentPrefixes) || parentPrefixes.length === 0) return false;
  return parentPrefixes.some(parent => isPathCoveredByPrefix(cand.path, parent));
}

export function extractScopedHintsFromPrompt(prompt = ''): {
  domains: string[];
  urlPrefixes: string[];
  writePathPrefixes: string[];
} {
  const text = String(prompt || '');
  const domains: string[] = [];
  const urlPrefixes: string[] = [];
  const writePathPrefixes: string[] = [];

  const urlMatches = text.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  let strippedText = text;
  for (const rawUrl of urlMatches) {
    const cleanUrl = rawUrl.replace(/[.,;:!?]+$/, '');
    const normUrl = normalizeUrlPrefix(cleanUrl);
    if (normUrl && !urlPrefixes.includes(normUrl)) urlPrefixes.push(normUrl);
    const d = normalizeDomainToken(cleanUrl);
    if (d && !domains.includes(d)) domains.push(d);
    strippedText = strippedText.split(rawUrl).join(' ');
  }

  const bareDomainMatches =
    strippedText.match(/\b(?:[a-z0-9-]+\.)+(?:org|com|io|dev|net|edu|gov|ai|co|uk|app)(?::\d+)?(?:\/[^\s"'<>)\]]*)?/gi) || [];
  for (const rawHost of bareDomainMatches) {
    const cleanHost = rawHost.replace(/[.,;:!?]+$/, '');
    const d = normalizeDomainToken(cleanHost);
    if (d && !domains.includes(d)) domains.push(d);
    strippedText = strippedText.split(rawHost).join(' ');
  }

  const quotedPathRe = /["'`]([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]*)+)["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = quotedPathRe.exec(strippedText)) !== null) {
    const p = normalizePathPrefix(m[1]);
    if (p && !writePathPrefixes.includes(p)) writePathPrefixes.push(p);
  }

  const dirHintRe = /\b(?:writes?|write\s+to|save\s+to|inside|under|directory|folder|path)\s+([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./-]*)/gi;
  while ((m = dirHintRe.exec(strippedText)) !== null) {
    const p = normalizePathPrefix(m[1].replace(/[.,;:!?]+$/, ''));
    if (p && !writePathPrefixes.includes(p)) writePathPrefixes.push(p);
  }

  return { domains, urlPrefixes, writePathPrefixes };
}

function normalizeToolRules(rawRules: unknown): Record<string, ProgentToolRule> {
  if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) return {};
  const out: Record<string, ProgentToolRule> = {};
  for (const key of Object.keys(rawRules as Record<string, unknown>).sort()) {
    const rule = (rawRules as Record<string, any>)[key];
    if (!rule || typeof rule !== 'object') continue;
    const ap = rule.argPredicates && typeof rule.argPredicates === 'object' ? rule.argPredicates : null;
    if (!ap) continue;
    const normAp: ProgentArgPredicates = {};
    if (Array.isArray(ap.forbiddenKeys)) {
      normAp.forbiddenKeys = dedupeStrings(ap.forbiddenKeys);
    }
    if (ap.argPrefix && typeof ap.argPrefix === 'object' && !Array.isArray(ap.argPrefix)) {
      const prefixes: Record<string, string> = {};
      for (const ak of Object.keys(ap.argPrefix).sort()) {
        const val = String(ap.argPrefix[ak] ?? '').trim();
        if (val) prefixes[ak] = val;
      }
      if (Object.keys(prefixes).length > 0) normAp.argPrefix = prefixes;
    }
    if (ap.argRegex && typeof ap.argRegex === 'object' && !Array.isArray(ap.argRegex)) {
      const regexes: Record<string, string> = {};
      for (const ak of Object.keys(ap.argRegex).sort()) {
        const val = String(ap.argRegex[ak] ?? '').trim();
        if (val) regexes[ak] = val;
      }
      if (Object.keys(regexes).length > 0) normAp.argRegex = regexes;
    }
    out[key] = { argPredicates: normAp };
  }
  return out;
}

function policyPayloadForDigest(policy: Omit<ProgentPolicy, 'policyDigestSha256'> & { policyDigestSha256?: string }) {
  return {
    runId: policy.runId,
    revision: policy.revision,
    allowedTools: policy.allowedTools,
    allowedWritePathPrefixes: policy.allowedWritePathPrefixes,
    allowedReadPathPrefixes: policy.allowedReadPathPrefixes,
    allowedDomains: policy.allowedDomains,
    allowedUrlPrefixes: policy.allowedUrlPrefixes,
    allowedCommands: policy.allowedCommands,
    allowedWorkspaceSlots: policy.allowedWorkspaceSlots,
    maxTimeoutMs: policy.maxTimeoutMs,
    allowExternalNetwork: policy.allowExternalNetwork,
    allowProcessExec: policy.allowProcessExec,
    onViolation: policy.onViolation,
    toolRules: policy.toolRules,
    reauthorizationGrants: policy.reauthorizationGrants,
  };
}

export function computeProgentPolicyDigestSync(policy: Partial<ProgentPolicy>): string {
  const norm = normalizeProgentPolicyWithoutDigest(policy, policy?.runId || '');
  return sha256HexSync(canonicalizeJson(policyPayloadForDigest(norm)));
}

export async function computeProgentPolicyDigestAsync(policy: Partial<ProgentPolicy>): Promise<string> {
  const norm = normalizeProgentPolicyWithoutDigest(policy, policy?.runId || '');
  return sha256HexAsync(canonicalizeJson(policyPayloadForDigest(norm)));
}

function normalizeProgentPolicyWithoutDigest(
  raw: Partial<ProgentPolicy> | Record<string, any> | null | undefined,
  runIdFallback = ''
): Omit<ProgentPolicy, 'policyDigestSha256'> {
  const src = raw && typeof raw === 'object' ? raw : {};
  const runId = String(src.runId || runIdFallback || '').trim();
  const revNum = Number(src.revision);
  const revision = Number.isFinite(revNum) && revNum >= 1 ? Math.floor(revNum) : 1;

  const normNullableList = (val: unknown, fn?: (v: string) => string): string[] | null => {
    if (val === null || val === undefined) return null;
    if (!Array.isArray(val)) return null;
    return dedupeStrings(val, fn);
  };

  const maxTimeoutNum = src.maxTimeoutMs === null || src.maxTimeoutMs === undefined ? null : Number(src.maxTimeoutMs);
  const maxTimeoutMs =
    maxTimeoutNum !== null && Number.isFinite(maxTimeoutNum) && maxTimeoutNum > 0
      ? Math.floor(maxTimeoutNum)
      : null;

  const MAX_PROGENT_REAUTH_GRANTS = 64;
  const grants: ProgentReauthGrant[] = Array.isArray(src.reauthorizationGrants)
    ? src.reauthorizationGrants
        .filter((g: any) => g && typeof g === 'object')
        .slice(-MAX_PROGENT_REAUTH_GRANTS)
        .map((g: any) => ({
          grantId: String(g.grantId || ''),
          approvalId: String(g.approvalId || ''),
          authorizedBy: String(g.authorizedBy || ''),
          toolName: String(g.toolName || ''),
          violationKind: String(g.violationKind || ''),
          wideningApplied: Array.isArray(g.wideningApplied) ? g.wideningApplied.map(String) : [],
          argDigestSha256: String(g.argDigestSha256 || ''),
          reason: String(g.reason || ''),
          grantedAt: String(g.grantedAt || ''),
        }))
    : [];

  return {
    runId,
    revision,
    allowedTools: normNullableList(src.allowedTools),
    allowedWritePathPrefixes: normNullableList(src.allowedWritePathPrefixes, normalizePathPrefix),
    allowedReadPathPrefixes: normNullableList(src.allowedReadPathPrefixes, normalizePathPrefix),
    allowedDomains: normNullableList(src.allowedDomains, normalizeDomainToken),
    allowedUrlPrefixes: normNullableList(src.allowedUrlPrefixes, normalizeUrlPrefix),
    allowedCommands: normNullableList(src.allowedCommands, v => v.toLowerCase()),
    allowedWorkspaceSlots: normNullableList(src.allowedWorkspaceSlots, v => v.toLowerCase()),
    maxTimeoutMs,
    allowExternalNetwork: src.allowExternalNetwork !== false,
    allowProcessExec: src.allowProcessExec !== false,
    onViolation: src.onViolation === 'deny' ? 'deny' : 'require_reauth',
    toolRules: normalizeToolRules(src.toolRules),
    reauthorizationGrants: grants,
  };
}

export function normalizeProgentPolicy(
  raw: Partial<ProgentPolicy> | Record<string, any> | null | undefined,
  runIdFallback = ''
): ProgentPolicy {
  const base = normalizeProgentPolicyWithoutDigest(raw, runIdFallback);
  const policyDigestSha256 = sha256HexSync(canonicalizeJson(policyPayloadForDigest(base)));
  return { ...base, policyDigestSha256 };
}

export function deriveInitialProgentPolicy(opts: {
  runId?: string;
  userIntentText?: string;
  initialPolicy?: Partial<ProgentPolicy> | Record<string, any> | null;
  allowedConnectors?: unknown[];
  enabledMcpConnectors?: Array<{ url?: string; endpoint?: string }>;
  onViolation?: string;
  allowedTools?: string[] | null;
  allowedDomains?: string[] | null;
  allowedUrlPrefixes?: string[] | null;
  allowedWritePathPrefixes?: string[] | null;
  allowedReadPathPrefixes?: string[] | null;
  allowedCommands?: string[] | null;
  allowedWorkspaceSlots?: string[] | null;
  allowExternalNetwork?: boolean;
  allowProcessExec?: boolean;
  maxTimeoutMs?: number | null;
} = {}): ProgentPolicy {
  const init = opts.initialPolicy && typeof opts.initialPolicy === 'object' ? opts.initialPolicy : null;
  const hints = extractScopedHintsFromPrompt(opts.userIntentText || '');
  const connectorDomains: string[] = [];
  if (Array.isArray(opts.enabledMcpConnectors)) {
    for (const c of opts.enabledMcpConnectors) {
      const d = normalizeDomainToken(c?.url || c?.endpoint || '');
      if (d && !connectorDomains.includes(d)) connectorDomains.push(d);
    }
  }
  const initDomains = Array.isArray(init?.allowedDomains) ? init.allowedDomains : undefined;
  const mergedDomains =
    opts.allowedDomains !== undefined
      ? opts.allowedDomains
      : initDomains !== undefined
        ? initDomains
        : hints.domains.length > 0 || connectorDomains.length > 0
          ? dedupeStrings([...hints.domains, ...connectorDomains], normalizeDomainToken)
          : null;

  const initWritePrefixes = Array.isArray(init?.allowedWritePathPrefixes) ? init.allowedWritePathPrefixes : undefined;
  const mergedWritePrefixes =
    opts.allowedWritePathPrefixes !== undefined
      ? opts.allowedWritePathPrefixes
      : initWritePrefixes !== undefined
        ? initWritePrefixes
        : hints.writePathPrefixes.length > 0
          ? hints.writePathPrefixes
          : null;

  return normalizeProgentPolicy(
    {
      ...(init || {}),
      runId: String(opts.runId || init?.runId || '').trim(),
      revision: Number(init?.revision) >= 1 ? Number(init?.revision) : 1,
      allowedTools: opts.allowedTools !== undefined ? opts.allowedTools : (init?.allowedTools ?? null),
      allowedWritePathPrefixes: mergedWritePrefixes,
      allowedReadPathPrefixes:
        opts.allowedReadPathPrefixes !== undefined
          ? opts.allowedReadPathPrefixes
          : (init?.allowedReadPathPrefixes ?? null),
      allowedDomains: mergedDomains,
      allowedUrlPrefixes:
        opts.allowedUrlPrefixes !== undefined ? opts.allowedUrlPrefixes : (init?.allowedUrlPrefixes ?? null),
      allowedCommands: opts.allowedCommands !== undefined ? opts.allowedCommands : (init?.allowedCommands ?? null),
      allowedWorkspaceSlots:
        opts.allowedWorkspaceSlots !== undefined
          ? opts.allowedWorkspaceSlots
          : (init?.allowedWorkspaceSlots ?? null),
      maxTimeoutMs: opts.maxTimeoutMs !== undefined ? opts.maxTimeoutMs : (init?.maxTimeoutMs ?? null),
      allowExternalNetwork:
        opts.allowExternalNetwork !== undefined
          ? opts.allowExternalNetwork !== false
          : init?.allowExternalNetwork !== false,
      allowProcessExec:
        opts.allowProcessExec !== undefined ? opts.allowProcessExec !== false : init?.allowProcessExec !== false,
      onViolation: opts.onViolation === 'deny' || init?.onViolation === 'deny' ? 'deny' : 'require_reauth',
    },
    String(opts.runId || init?.runId || '').trim()
  );
}

export function narrowProgentPolicy(
  currentPolicy: Partial<ProgentPolicy> | null | undefined,
  delta: Record<string, any> = {},
  opts: { actor?: string; reason?: string; strictRejectWidening?: boolean } = {}
): ProgentNarrowResult {
  const cur = normalizeProgentPolicy(currentPolicy);
  const d = delta && typeof delta === 'object' ? delta : {};
  const strict = opts.strictRejectWidening !== false;
  const rejectedWidenings: string[] = [];

  const next: Record<string, any> = {
    ...cur,
    revision: cur.revision + 1,
  };

  const checkSimpleSubset = (
    field: 'allowedTools' | 'allowedCommands' | 'allowedWorkspaceSlots',
    normalizer?: (v: string) => string
  ) => {
    if (d[field] === undefined) return;
    if (d[field] === null) {
      if (cur[field] !== null) rejectedWidenings.push(`${field}:restricted->unrestricted`);
      return;
    }
    if (!Array.isArray(d[field])) return;
    const cand = dedupeStrings(d[field], normalizer);
    if (cur[field] === null) {
      next[field] = cand;
      return;
    }
    const curSet = new Set(cur[field] || []);
    const extras = cand.filter(item => !curSet.has(item));
    if (extras.length > 0) {
      for (const ex of extras) rejectedWidenings.push(`${field}:+${ex}`);
    }
    next[field] = strict ? cand : cand.filter(item => curSet.has(item));
  };

  checkSimpleSubset('allowedTools');
  checkSimpleSubset('allowedCommands', v => v.toLowerCase());
  checkSimpleSubset('allowedWorkspaceSlots', v => v.toLowerCase());

  if (d.allowedDomains !== undefined) {
    if (d.allowedDomains === null) {
      if (cur.allowedDomains !== null) rejectedWidenings.push('allowedDomains:restricted->unrestricted');
    } else if (Array.isArray(d.allowedDomains)) {
      const cand = dedupeStrings(d.allowedDomains, normalizeDomainToken);
      if (cur.allowedDomains === null) {
        next.allowedDomains = cand;
      } else {
        const extras = cand.filter(dom => !isDomainCoveredByList(dom, cur.allowedDomains!));
        for (const ex of extras) rejectedWidenings.push(`allowedDomains:+${ex}`);
        next.allowedDomains = strict
          ? cand
          : cand.filter(dom => isDomainCoveredByList(dom, cur.allowedDomains!));
      }
    }
  }

  if (d.allowedUrlPrefixes !== undefined) {
    if (d.allowedUrlPrefixes === null) {
      if (cur.allowedUrlPrefixes !== null) rejectedWidenings.push('allowedUrlPrefixes:restricted->unrestricted');
    } else if (Array.isArray(d.allowedUrlPrefixes)) {
      const cand = dedupeStrings(d.allowedUrlPrefixes, normalizeUrlPrefix);
      if (cur.allowedUrlPrefixes === null) {
        next.allowedUrlPrefixes = cand;
      } else {
        const extras = cand.filter(u => !isUrlPrefixCovered(u, cur.allowedUrlPrefixes!));
        for (const ex of extras) rejectedWidenings.push(`allowedUrlPrefixes:+${ex}`);
        next.allowedUrlPrefixes = strict
          ? cand
          : cand.filter(u => isUrlPrefixCovered(u, cur.allowedUrlPrefixes!));
      }
    }
  }

  const checkPathSubset = (field: 'allowedWritePathPrefixes' | 'allowedReadPathPrefixes') => {
    if (d[field] === undefined) return;
    if (d[field] === null) {
      if (cur[field] !== null) rejectedWidenings.push(`${field}:restricted->unrestricted`);
      return;
    }
    if (!Array.isArray(d[field])) return;
    const cand = dedupeStrings(d[field], normalizePathPrefix);
    if (cur[field] === null) {
      next[field] = cand;
      return;
    }
    const extras = cand.filter(p => !isPathPrefixSubsumed(p, cur[field]!));
    for (const ex of extras) rejectedWidenings.push(`${field}:+${ex}`);
    next[field] = strict ? cand : cand.filter(p => isPathPrefixSubsumed(p, cur[field]!));
  };

  checkPathSubset('allowedWritePathPrefixes');
  checkPathSubset('allowedReadPathPrefixes');

  if (typeof d.allowExternalNetwork === 'boolean') {
    if (!cur.allowExternalNetwork && d.allowExternalNetwork) {
      rejectedWidenings.push('allowExternalNetwork:false->true');
    } else {
      next.allowExternalNetwork = d.allowExternalNetwork;
    }
  }

  if (typeof d.allowProcessExec === 'boolean') {
    if (!cur.allowProcessExec && d.allowProcessExec) {
      rejectedWidenings.push('allowProcessExec:false->true');
    } else {
      next.allowProcessExec = d.allowProcessExec;
    }
  }

  if (d.maxTimeoutMs !== undefined && d.maxTimeoutMs !== null) {
    const nextTimeout = Number(d.maxTimeoutMs);
    if (Number.isFinite(nextTimeout) && nextTimeout > 0) {
      if (cur.maxTimeoutMs !== null && nextTimeout > cur.maxTimeoutMs) {
        rejectedWidenings.push(`maxTimeoutMs:${cur.maxTimeoutMs}->${nextTimeout}`);
      } else {
        next.maxTimeoutMs = Math.floor(nextTimeout);
      }
    }
  }

  if (d.onViolation === 'deny' || d.onViolation === 'require_reauth') {
    if (cur.onViolation === 'deny' && d.onViolation === 'require_reauth') {
      rejectedWidenings.push('onViolation:deny->require_reauth');
    } else {
      next.onViolation = d.onViolation;
    }
  }

  if (strict && rejectedWidenings.length > 0) {
    return {
      ok: false,
      widenedAttempted: true,
      rejectedWidenings,
      policy: cur,
      error: `Progent monotonic policy rejected widening attempt (${rejectedWidenings.join(', ')}).`,
    };
  }

  return {
    ok: true,
    widenedAttempted: false,
    rejectedWidenings,
    policy: normalizeProgentPolicy(next, cur.runId),
  };
}

function collectToolUrls(args: Record<string, any> = {}, meta: Record<string, any> = {}): string[] {
  const out: string[] = [];
  for (const key of ['url', 'targetUrl', 'href', 'endpoint', 'uri']) {
    if (typeof args[key] === 'string' && args[key].trim()) out.push(args[key].trim());
  }
  if (Array.isArray(args.urls)) {
    for (const u of args.urls) {
      if (typeof u === 'string' && u.trim()) out.push(u.trim());
    }
  }
  if (typeof meta?.connectorUrl === 'string' && meta.connectorUrl.trim()) {
    out.push(meta.connectorUrl.trim());
  }
  return out;
}

export function widenProgentPolicyWithAuthorization(
  currentPolicy: Partial<ProgentPolicy> | null | undefined,
  opts: {
    toolName?: string;
    args?: Record<string, any>;
    violationKind?: string;
    authorization?: { approvalId?: string; authorizedBy?: string; reason?: string } | null;
    reason?: string;
    argDigestSha256?: string;
  } = {}
): ProgentWidenResult {
  const cur = normalizeProgentPolicy(currentPolicy);
  const auth = opts.authorization;
  const approvalId = String(auth?.approvalId || '').trim();
  const authorizedBy = String(auth?.authorizedBy || '').trim().toLowerCase();

  if (!approvalId) {
    return { ok: false, error: 'Cannot widen Progent policy: missing verified approvalId.' };
  }
  if (!authorizedBy || !TRUSTED_REAUTH_SOURCES.includes(authorizedBy)) {
    return {
      ok: false,
      error: `Cannot widen Progent policy: untrusted authorization source "${authorizedBy || 'unknown'}".`,
    };
  }

  const toolName = String(opts.toolName || '').trim();
  const args = opts.args && typeof opts.args === 'object' ? opts.args : {};
  const violationKind = String(opts.violationKind || '').trim();
  const wideningApplied: string[] = [];

  const next: Record<string, any> = {
    ...cur,
    revision: cur.revision + 1,
    reauthorizationGrants: [...cur.reauthorizationGrants],
  };

  if (toolName && Array.isArray(next.allowedTools) && !next.allowedTools.includes(toolName)) {
    next.allowedTools = [...next.allowedTools, toolName];
    wideningApplied.push(`allowedTools:+${toolName}`);
  }

  const targetPath = normalizePathPrefix(args.path || args.filePath || args.targetPath || '');
  if (
    (violationKind === 'write_path_outside_scope' || (WRITE_PATH_TOOLS.has(toolName) && targetPath)) &&
    Array.isArray(next.allowedWritePathPrefixes) &&
    targetPath &&
    !isPathPrefixSubsumed(targetPath, next.allowedWritePathPrefixes)
  ) {
    next.allowedWritePathPrefixes = [...next.allowedWritePathPrefixes, targetPath];
    wideningApplied.push(`allowedWritePathPrefixes:+${targetPath}`);
  }

  if (
    (violationKind === 'read_path_outside_scope' || (READ_PATH_TOOLS.includes(toolName) && targetPath)) &&
    Array.isArray(next.allowedReadPathPrefixes) &&
    targetPath &&
    !isPathPrefixSubsumed(targetPath, next.allowedReadPathPrefixes)
  ) {
    next.allowedReadPathPrefixes = [...next.allowedReadPathPrefixes, targetPath];
    wideningApplied.push(`allowedReadPathPrefixes:+${targetPath}`);
  }

  const urls = collectToolUrls(args, {});
  if (violationKind === 'external_network_disabled' || (urls.length > 0 && !next.allowExternalNetwork)) {
    next.allowExternalNetwork = true;
    wideningApplied.push('allowExternalNetwork:true');
  }
  if (urls.length > 0 && Array.isArray(next.allowedDomains)) {
    const newDomains = [...next.allowedDomains];
    for (const u of urls) {
      const dom = normalizeDomainToken(u);
      if (dom && !isDomainCoveredByList(dom, newDomains)) {
        newDomains.push(dom);
        wideningApplied.push(`allowedDomains:+${dom}`);
      }
    }
    next.allowedDomains = newDomains;
  }
  if (violationKind === 'url_prefix_outside_scope' && urls.length > 0 && Array.isArray(next.allowedUrlPrefixes)) {
    const newPrefixes = [...next.allowedUrlPrefixes];
    for (const u of urls) {
      const normU = normalizeUrlPrefix(u);
      if (normU && !isUrlPrefixCovered(normU, newPrefixes)) {
        newPrefixes.push(normU);
        wideningApplied.push(`allowedUrlPrefixes:+${normU}`);
      }
    }
    next.allowedUrlPrefixes = newPrefixes;
  }

  const cmd = String(args.command || '').trim().toLowerCase();
  if (violationKind === 'process_exec_disabled') {
    next.allowProcessExec = true;
    wideningApplied.push('allowProcessExec:true');
  }
  if ((violationKind === 'command_not_allowed' || cmd) && cmd && Array.isArray(next.allowedCommands)) {
    if (!next.allowedCommands.includes(cmd)) {
      next.allowedCommands = [...next.allowedCommands, cmd];
      wideningApplied.push(`allowedCommands:+${cmd}`);
    }
  }

  const slot = String(args.slot || args.workspaceSlot || '').trim().toLowerCase();
  if (slot && Array.isArray(next.allowedWorkspaceSlots) && !next.allowedWorkspaceSlots.includes(slot)) {
    next.allowedWorkspaceSlots = [...next.allowedWorkspaceSlots, slot];
    wideningApplied.push(`allowedWorkspaceSlots:+${slot}`);
  }

  const reqTimeout = Number(args.timeoutMs);
  if (violationKind === 'timeout_exceeded' && Number.isFinite(reqTimeout) && reqTimeout > 0) {
    if (next.maxTimeoutMs !== null && reqTimeout > next.maxTimeoutMs) {
      next.maxTimeoutMs = Math.floor(reqTimeout);
      wideningApplied.push(`maxTimeoutMs:${next.maxTimeoutMs}`);
    }
  }

  const grantId = `pgrant_${sha256HexSync(`${cur.runId}:${approvalId}:${cur.revision}:${toolName}`).slice(0, 12)}`;
  const grant: ProgentReauthGrant = {
    grantId,
    approvalId,
    authorizedBy,
    toolName,
    violationKind,
    wideningApplied,
    argDigestSha256: String(opts.argDigestSha256 || ''),
    reason: String(opts.reason || auth?.reason || 'Verified Passkey/HITL re-authorization'),
    grantedAt: new Date().toISOString(),
  };
  next.reauthorizationGrants.push(grant);

  return {
    ok: true,
    policy: normalizeProgentPolicy(next, cur.runId),
    grant,
    wideningApplied,
  };
}

export function evaluateProgentToolCall(
  rawPolicy: Partial<ProgentPolicy> | null | undefined,
  toolName = '',
  args: Record<string, any> = {},
  meta: Record<string, any> = {}
): ProgentEvalResult {
  const cleanTool = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' ? args : {};
  const policy = normalizeProgentPolicy(rawPolicy);

  if (cleanTool === 'narrow_run_policy') {
    const narrowRes = narrowProgentPolicy(policy, safeArgs, {
      actor: 'agent',
      reason: String(safeArgs.reason || 'In-loop Progent narrowing'),
      strictRejectWidening: true,
    });
    if (!narrowRes.ok) {
      return {
        ok: false,
        allowed: false,
        decision: 'deny',
        policyViolated: true,
        requiresReauth: false,
        violationKind: 'monotonic_widen_rejected',
        rejectedWidenings: narrowRes.rejectedWidenings || [],
        reason: narrowRes.error || 'Progent rejected monotonic widening attempt.',
      };
    }
    return {
      ok: true,
      allowed: true,
      decision: 'allow',
      policyViolated: false,
      requiresReauth: false,
      violationKind: '',
      reason: '',
      nextPolicy: narrowRes.policy,
    };
  }

  const fail = (violationKind: string, reason: string): ProgentEvalResult => {
    const decision = policy.onViolation === 'deny' ? 'deny' : 'require_reauth';
    return {
      allowed: false,
      decision,
      policyViolated: true,
      requiresReauth: decision === 'require_reauth',
      violationKind,
      reason,
    };
  };

  if (Array.isArray(policy.allowedTools) && !policy.allowedTools.includes(cleanTool)) {
    return fail('tool_not_in_allowlist', `Tool "${cleanTool}" is not in the Progent allowedTools scope.`);
  }

  const rule = policy.toolRules?.[cleanTool];
  if (rule?.argPredicates) {
    const forbidden = rule.argPredicates.forbiddenKeys || [];
    for (const k of forbidden) {
      if (Object.prototype.hasOwnProperty.call(safeArgs, k) && safeArgs[k] !== undefined && safeArgs[k] !== false) {
        return fail('forbidden_arg_key', `Tool "${cleanTool}" received forbidden argument key "${k}".`);
      }
    }
    if (rule.argPredicates.argPrefix) {
      for (const [k, reqPrefix] of Object.entries(rule.argPredicates.argPrefix)) {
        const val = safeArgs[k];
        if (val !== undefined && !isPathCoveredByPrefix(String(val), reqPrefix)) {
          return fail(
            'arg_prefix_mismatch',
            `Tool "${cleanTool}" argument "${k}" ("${String(val)}") does not match required prefix "${reqPrefix}".`
          );
        }
      }
    }
    if (rule.argPredicates.argRegex) {
      for (const [k, pattern] of Object.entries(rule.argPredicates.argRegex)) {
        const val = safeArgs[k];
        if (val !== undefined) {
          try {
            if (!new RegExp(pattern).test(String(val))) {
              return fail('arg_regex_mismatch', `Tool "${cleanTool}" argument "${k}" failed Progent pattern predicate.`);
            }
          } catch (err) {
            logSwallowed('progent-policy:argRegex', err);
            return fail('arg_regex_invalid', `Tool "${cleanTool}" has an invalid Progent pattern predicate for argument "${k}".`);
          }
        }
      }
    }
  }

  if (EXEC_TOOLS.includes(cleanTool)) {
    if (!policy.allowProcessExec) {
      return fail('process_exec_disabled', `Process execution for "${cleanTool}" is disabled by Progent policy.`);
    }
    const cmd = String(safeArgs.command || '').trim().toLowerCase();
    if (Array.isArray(policy.allowedCommands)) {
      const effectiveCmd = cmd || (cleanTool.includes('python') ? 'python3' : cleanTool.includes('js') ? 'node' : '');
      if (!effectiveCmd || !policy.allowedCommands.includes(effectiveCmd)) {
        return fail('command_not_allowed', `Command "${effectiveCmd || cleanTool}" is outside Progent allowedCommands.`);
      }
    }
    if (policy.maxTimeoutMs !== null && safeArgs.timeoutMs !== undefined) {
      const t = Number(safeArgs.timeoutMs);
      if (Number.isFinite(t) && t > policy.maxTimeoutMs) {
        return fail('timeout_exceeded', `Requested timeout ${t}ms exceeds Progent maxTimeoutMs (${policy.maxTimeoutMs}ms).`);
      }
    }
  }

  if (WRITE_PATH_TOOLS.has(cleanTool) && Array.isArray(policy.allowedWritePathPrefixes)) {
    const rawPath = safeArgs.path || safeArgs.filePath || safeArgs.targetPath || '';
    const canon = canonicalizeRelativePath(rawPath);
    if (canon.invalid || !canon.path || !isPathPrefixSubsumed(canon.path, policy.allowedWritePathPrefixes)) {
      return fail(
        'write_path_outside_scope',
        `Write path "${String(rawPath).trim() || '(empty)'}" is outside Progent allowedWritePathPrefixes.`
      );
    }
    const isMoveOrCopy = cleanTool === 'vm_move_file' || cleanTool === 'vm_copy_file';
    for (const destKey of ['dest', 'destination', 'to', 'destPath']) {
      if (safeArgs[destKey] !== undefined && safeArgs[destKey] !== null) {
        const rawDest = safeArgs[destKey];
        const destCanon = canonicalizeRelativePath(rawDest);
        if (destCanon.invalid || !destCanon.path || !isPathPrefixSubsumed(destCanon.path, policy.allowedWritePathPrefixes)) {
          return fail(
            'write_path_outside_scope',
            `Destination path "${String(rawDest).trim() || '(empty)'}" is outside Progent allowedWritePathPrefixes.`
          );
        }
      }
    }
    if (isMoveOrCopy && !safeArgs.dest && !safeArgs.destination && !safeArgs.to && !safeArgs.destPath) {
      return fail('write_path_outside_scope', `Destination path "(empty)" is required for "${cleanTool}" under Progent policy.`);
    }
  }

  if (READ_PATH_TOOLS.includes(cleanTool) && Array.isArray(policy.allowedReadPathPrefixes)) {
    const rawPath = safeArgs.path || safeArgs.filePath || safeArgs.targetPath || '';
    if (String(rawPath).trim()) {
      const canon = canonicalizeRelativePath(rawPath);
      if (canon.invalid || !canon.path || !isPathPrefixSubsumed(canon.path, policy.allowedReadPathPrefixes)) {
        return fail('read_path_outside_scope', `Read path "${String(rawPath).trim()}" is outside Progent allowedReadPathPrefixes.`);
      }
    }
  }

  const urls = collectToolUrls(safeArgs, meta);
  if (NETWORK_TOOLS.has(cleanTool) || urls.length > 0) {
    if (!policy.allowExternalNetwork) {
      return fail('external_network_disabled', `External network access for "${cleanTool}" is disabled by Progent policy.`);
    }
    for (const u of urls) {
      if (Array.isArray(policy.allowedDomains)) {
        const dom = normalizeDomainToken(u);
        if (!dom || !isDomainCoveredByList(dom, policy.allowedDomains)) {
          return fail('domain_outside_scope', `Domain "${dom || u}" is outside Progent allowedDomains.`);
        }
      }
      if (Array.isArray(policy.allowedUrlPrefixes)) {
        if (!isUrlPrefixCovered(u, policy.allowedUrlPrefixes)) {
          return fail('url_prefix_outside_scope', `URL "${u}" is outside Progent allowedUrlPrefixes.`);
        }
      }
    }
  }

  if (cleanTool.startsWith('ws_') && Array.isArray(policy.allowedWorkspaceSlots)) {
    const slot = String(safeArgs.slot || safeArgs.workspaceSlot || '').trim().toLowerCase();
    if (slot && !policy.allowedWorkspaceSlots.includes(slot)) {
      return fail('workspace_slot_outside_scope', `Workspace slot "${slot}" is outside Progent allowedWorkspaceSlots.`);
    }
  }

  if (policy.maxTimeoutMs !== null && safeArgs.timeoutMs !== undefined && !EXEC_TOOLS.includes(cleanTool)) {
    const t = Number(safeArgs.timeoutMs);
    if (Number.isFinite(t) && t > policy.maxTimeoutMs) {
      return fail('timeout_exceeded', `Requested timeout ${t}ms exceeds Progent maxTimeoutMs (${policy.maxTimeoutMs}ms).`);
    }
  }

  return {
    allowed: true,
    decision: 'allow',
    policyViolated: false,
    requiresReauth: false,
    violationKind: '',
    reason: '',
  };
}


// ============================================================================
// Financial guardrail policy (consolidated in progent-policy.ts)
// ============================================================================

/**
 * Deterministic Financial Rail & Scoped Payment Intent Policy Core.
 * Unconditionally blocks prohibited high-risk financial rails (wire/ACH/securities/crypto)
 * and binds commerce checkouts to deterministic spend caps & passkey HITL challenges.
 */


export interface ScopedPaymentIntent {
  intentId: string;
  merchantOrigin: string;
  amountCents: number;
  maxCapCents: number;
  currency: string;
  singleUse: boolean;
  expiresAtIso: string;
  description: string;
}

export interface NormalizePaymentIntentResult {
  ok: boolean;
  intent?: ScopedPaymentIntent;
  exceededCap?: boolean;
  error?: string;
}

export interface FinancialGuardrailEvaluation {
  decision: 'unconditional_block' | 'allow' | 'block' | 'require_scoped_passkey_hitl';
  blocked: boolean;
  hardBlocked?: boolean;
  requiresApproval?: boolean;
  requiresPasskey?: boolean;
  railId?: string;
  reason?: string;
  paymentIntent?: ScopedPaymentIntent;
  paymentIntentDigestSha256?: string;
}

const PROHIBITED_RAIL_PATTERNS = [
  {
    railId: 'wire_transfer',
    label: 'Wire / ACH Bank Transfer',
    re: /(?:^|[^a-z0-9])(wire|swift|iban|ach|sepa|routing_number|bank_transfer|send_wire|initiate_wire)(?:$|[^a-z0-9])/i,
  },
  {
    railId: 'securities_trading',
    label: 'Securities & Brokerage Trading',
    re: /(?:^|[^a-z0-9])(brokerage|equity|stock|option|futures|margin|short_sell|place_order|place_order_equity|trade_order)(?:$|[^a-z0-9])/i,
  },
  {
    railId: 'crypto_transfer',
    label: 'Cryptocurrency / On-Chain Transfer',
    re: /(?:^|[^a-z0-9])(crypto|eth_send|btc_send|erc20|solana|spl_transfer|web3_send|wallet_transfer|seed_phrase)(?:$|[^a-z0-9])/i,
  },
];

const COMMERCE_HINT_RE = /\b(checkout|purchase|buy|order|payment|invoice|subscribe|subscription|cart|pay)\b/i;

function normalizeOrigin(raw = ''): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch (err) {
    logSwallowed('progent-policy:normalizeOrigin', err);
    return '';
  }
}

const FINANCIAL_PRIORITY_KEY_RE =
  /^(?:paymentintent|method|rail|token|asset|chain|mode|currency|type|action|destination|routing(?:_?number)?|iban|swift|bic|wallet|address|network|channel|scheme|transfer|wire|payout|provider|merchant(?:origin|url)?|origin|url)$/i;

function collectFinancialHaystackTokens(
  val: unknown,
  depth = 0,
  out: string[] = [],
  seen = new WeakSet<object>(),
  budget = { chars: 0 }
): string[] {
  const MAX_TOKENS = 192;
  const MAX_CHARS = 16_384;
  if (depth > 8 || out.length >= MAX_TOKENS || budget.chars >= MAX_CHARS || val === null || val === undefined) {
    return out;
  }
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    const s = String(val).trim().slice(0, 256);
    if (s) {
      out.push(s);
      budget.chars += s.length;
    }
    return out;
  }
  if (typeof val !== 'object') return out;
  if (seen.has(val)) return out;
  seen.add(val);

  if (Array.isArray(val)) {
    for (let i = 0; i < Math.min(val.length, 64); i += 1) {
      if (out.length >= MAX_TOKENS || budget.chars >= MAX_CHARS) break;
      collectFinancialHaystackTokens(val[i], depth + 1, out, seen, budget);
    }
    return out;
  }

  const entries = Object.entries(val as Record<string, unknown>);
  entries.sort((a, b) => {
    const ap = FINANCIAL_PRIORITY_KEY_RE.test(a[0]) ? 0 : 1;
    const bp = FINANCIAL_PRIORITY_KEY_RE.test(b[0]) ? 0 : 1;
    return ap - bp;
  });
  for (const [k, v] of entries.slice(0, 64)) {
    if (out.length >= MAX_TOKENS || budget.chars >= MAX_CHARS) break;
    if (k) {
      const cleanKey = k.slice(0, 128);
      out.push(cleanKey);
      budget.chars += cleanKey.length;
    }
    collectFinancialHaystackTokens(v, depth + 1, out, seen, budget);
  }
  return out;
}

export function normalizeScopedPaymentIntent(
  raw: Record<string, any> = {},
  { allowedMerchants = [], maxCapCents = 25_000 }: { allowedMerchants?: string[]; maxCapCents?: number } = {}
): NormalizePaymentIntentResult {
  const src = raw && typeof raw === 'object' ? raw : {};
  const merchantOrigin = normalizeOrigin(
    src.merchantOrigin || src.merchantUrl || src.origin || src.url || ''
  );
  if (!merchantOrigin) {
    return { ok: false, error: 'Scoped payment intent requires a valid merchantOrigin URL.' };
  }
  if (Array.isArray(allowedMerchants) && allowedMerchants.length > 0) {
    const normAllowed = allowedMerchants.map(normalizeOrigin).filter(Boolean);
    if (normAllowed.length > 0 && !normAllowed.includes(merchantOrigin)) {
      return { ok: false, error: `Merchant origin "${merchantOrigin}" is not allowlisted.` };
    }
  }

  const hasAmountCents = src.amountCents !== undefined && src.amountCents !== null && src.amountCents !== '';
  let amountCents = hasAmountCents ? Number(src.amountCents) : Number.NaN;
  if (
    !Number.isFinite(amountCents) &&
    src.amount !== undefined &&
    src.amount !== null &&
    src.amount !== '' &&
    Number.isFinite(Number(src.amount))
  ) {
    amountCents = Math.round(Number(src.amount) * 100);
  }
  amountCents = Math.trunc(amountCents || 0);
  if (amountCents <= 0) {
    return { ok: false, error: 'Payment amountCents must be greater than zero.' };
  }

  const rawPolicyCap = Number(maxCapCents);
  const policyMaxCap = Number.isFinite(rawPolicyCap)
    ? Math.max(0, Math.trunc(rawPolicyCap))
    : 25_000;
  const hasRequestedCap =
    src.maxCapCents !== undefined &&
    src.maxCapCents !== null &&
    src.maxCapCents !== '' &&
    Number.isFinite(Number(src.maxCapCents));
  const requestedCap = hasRequestedCap
    ? Math.max(0, Math.trunc(Number(src.maxCapCents)))
    : policyMaxCap;
  const effectiveMaxCap = Math.min(policyMaxCap, requestedCap);
  if (amountCents > effectiveMaxCap) {
    return {
      ok: false,
      exceededCap: true,
      error: `Payment amount (${amountCents} cents) exceeds scoped maxCapCents (${effectiveMaxCap}).`,
    };
  }

  const currency = String(src.currency || 'USD').trim().toUpperCase().slice(0, 6) || 'USD';
  const rawTtl = Number(src.ttlMs);
  const ttlMs = Math.max(60_000, Math.min(3_600_000, Number.isFinite(rawTtl) ? rawTtl : 10 * 60_000));
  const expiresAtIso = String(src.expiresAtIso || new Date(Date.now() + ttlMs).toISOString());
  const intentId = String(src.intentId || `pi_${Date.now().toString(36)}_${randomHexToken(4)}`).slice(0, 80);

  return {
    ok: true,
    intent: {
      intentId,
      merchantOrigin,
      amountCents,
      maxCapCents: effectiveMaxCap,
      currency,
      singleUse: src.singleUse !== false,
      expiresAtIso,
      description: String(src.description || src.item || '').slice(0, 200),
    },
  };
}

export async function evaluateDeterministicFinancialGuardrail({
  toolName = '',
  args = {},
  workspacePolicy = {},
  approvalId = '',
  jobId = '',
}: {
  toolName?: string;
  args?: Record<string, any>;
  workspacePolicy?: Record<string, any>;
  approvalId?: string;
  jobId?: string;
} = {}): Promise<FinancialGuardrailEvaluation> {
  const safeName = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' ? args : {};
  const haystack = [safeName, ...collectFinancialHaystackTokens(safeArgs)].join(' ');

  for (const rail of PROHIBITED_RAIL_PATTERNS) {
    if (rail.re.test(haystack)) {
      return {
        decision: 'unconditional_block',
        blocked: true,
        hardBlocked: true,
        railId: rail.railId,
        reason: `${rail.label} is unconditionally blocked by deterministic custody policy.`,
      };
    }
  }

  const isCommerce =
    COMMERCE_HINT_RE.test(safeName) ||
    Boolean(
      safeArgs.merchantOrigin ||
      safeArgs.amountCents !== undefined ||
      safeArgs.paymentIntent ||
      (safeArgs.amount !== undefined && Boolean(safeArgs.url || safeArgs.origin || safeArgs.currency))
    );

  if (!isCommerce) {
    return {
      decision: 'allow',
      blocked: false,
      requiresPasskey: false,
    };
  }

  const maxCapCents = Number(workspacePolicy?.maxCapCents ?? workspacePolicy?.defaultCapCents ?? 25_000);
  const rawIntent = safeArgs.paymentIntent && typeof safeArgs.paymentIntent === 'object'
    ? safeArgs.paymentIntent
    : {
        merchantOrigin: safeArgs.merchantOrigin || safeArgs.url || safeArgs.origin || '',
        amountCents: safeArgs.amountCents,
        amount: safeArgs.amount,
        currency: safeArgs.currency || 'USD',
        description: safeArgs.description || safeArgs.item || safeName,
        maxCapCents,
      };

  const norm = normalizeScopedPaymentIntent(rawIntent, {
    allowedMerchants: workspacePolicy?.allowedMerchants || [],
    maxCapCents,
  });
  if (!norm.ok || !norm.intent) {
    return {
      decision: 'block',
      blocked: true,
      railId: norm.exceededCap ? 'spend_cap_exceeded' : 'invalid_payment_intent',
      reason: norm.error,
    };
  }

  const digest = await sha256HexAsync(
    canonicalizeJson({
      toolName: safeName,
      paymentIntent: norm.intent,
      approvalId: String(approvalId || ''),
      jobId: String(jobId || ''),
    })
  );

  return {
    decision: 'require_scoped_passkey_hitl',
    blocked: false,
    requiresApproval: true,
    requiresPasskey: true,
    railId: 'scoped_commerce_intent',
    paymentIntent: norm.intent,
    paymentIntentDigestSha256: digest,
  };
}
