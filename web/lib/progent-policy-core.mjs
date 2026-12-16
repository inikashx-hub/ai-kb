/**
 * progent-policy-core.mjs
 *
 * Pure cross-runtime (Node + Cloudflare Worker + Browser) Privilege Control Engine
 * implementing Progent (arXiv:2504.11703):
 *   1. Fine-grained policy DSL over tool names & argument predicates
 *   2. Monotonic confinement semilattice: narrowProgentPolicy computes the strict
 *      meet/intersection so policies can tighten during a run and NEVER widen
 *      without explicit Passkey / broker re-authorization
 *   3. Task-scope derivation from initial user prompt & explicit run configuration
 *   4. Deterministic enforcement over FS paths, outbound domains/URLs, commands,
 *      workspace slots, external network, process execution, and per-tool predicates
 */

import { canonicalCavJson, sha256HexSync } from './cav-skiplist-core.mjs';

const DOMAIN_LIKE_RE = /(?:^|[\s([{"'`])(?:https?:\/\/)?([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.(?:com|org|net|io|dev|edu|gov|ai|co|app|uk|in|us|de|fr|jp|edu\.in|co\.in|ac\.in|co\.uk))(?::\d{2,5})?(?:\/[^\s)"'`]*)?/gi;
const URL_LITERAL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
const EXPLICIT_WRITE_SCOPE_RE = /\b(?:restrict\s+(?:file\s+)?writes?\s+to|write\s+only\s+(?:to|inside|under)|only\s+write\s+(?:to|inside|under)|lock\s+writes?\s+to)\s+["'`]?([a-zA-Z0-9_./-]{1,120})["'`]?/gi;

const CODE_FILE_EXT_RE = /\.(?:py|mjs|cjs|js|ts|tsx|jsx|json|md|txt|csv|html|css|yaml|yml|toml|sh|sql|pdf|png|jpg|svg|zip)$/i;

export const PROGENT_INTRINSIC_TOOLS = new Set([
  'read_run_artifact',
  'declassify_run_artifact',
  'narrow_run_policy',
  'start_focus',
  'complete_focus',
  'checkpoint_focus',
  'consolidate_phase',
  'query_episodic_timeline',
]);

export const PROGENT_NARROW_POLICY_DECLARATION = {
  name: 'narrow_run_policy',
  description:
    'Monotonically narrow this run’s privilege policy (Progent confinement) for the rest of the task—for example locking allowedDomains, allowedWritePathPrefixes, allowedWorkspaceSlots, allowedCommands, or disabling external network/process execution. Policies can only narrow and can never widen without user re-authorization.',
  parameters: {
    type: 'OBJECT',
    properties: {
      reason: {
        type: 'STRING',
        description: 'Brief explanation of why narrowing the privilege boundary reduces risk for the current subtask.',
      },
      allowedTools: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Optional narrower allowlist of tool names permitted for the rest of the run.',
      },
      deniedTools: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Additional tool names to permanently block for the rest of the run.',
      },
      allowedWritePathPrefixes: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Relative workspace path prefixes permitted for vm_write_file / vm_edit_file (e.g. ["notes/", "src/auth/"]).',
      },
      allowedReadPathPrefixes: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Relative workspace path prefixes permitted for vm_read_file / vm_list_files.',
      },
      allowedDomains: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Allowed outbound hostnames/domains for web browsing and sandbox egress proxy (e.g. ["docs.example.org"]).',
      },
      allowedUrlPrefixes: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Allowed URL prefixes for web tools (e.g. ["https://docs.example.org/v2/"]).',
      },
      allowedWorkspaceSlots: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Allowed workspace slots for ws_* tools (e.g. ["maths", "reasoning"]).',
      },
      allowedCommands: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: 'Allowed executable commands for vm_exec (e.g. ["python3", "node"]).',
      },
      allowExternalNetwork: {
        type: 'BOOLEAN',
        description: 'Set to false to revoke all external network egress tools for the rest of the run.',
      },
      allowProcessExec: {
        type: 'BOOLEAN',
        description: 'Set to false to revoke all code/process execution tools for the rest of the run.',
      },
      maxTimeoutMs: {
        type: 'INTEGER',
        description: 'Upper bound timeout in milliseconds for execution tools.',
      },
    },
    required: ['reason'],
  },
};

export function normalizeDomainToken(raw = '') {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^https?:\/\//.test(s)) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  s = s.replace(/^\[|\]$/g, '');
  const colonIdx = s.indexOf(':');
  if (colonIdx > 0 && !s.includes('::')) {
    s = s.slice(0, colonIdx);
  }
  s = s.replace(/^\.+|\.+$/g, '').split('/')[0].trim();
  if (!s || s.length > 253 || /[\s"'<>\\]/.test(s)) return '';
  return s;
}

export function isDomainCoveredByList(host = '', allowedList = []) {
  const cleanHost = normalizeDomainToken(host);
  if (!cleanHost) return false;
  if (!Array.isArray(allowedList) || allowedList.length === 0) return false;
  return allowedList.some(rawPattern => {
    const dom = normalizeDomainToken(rawPattern);
    return Boolean(dom && (cleanHost === dom || cleanHost.endsWith(`.${dom}`)));
  });
}

export function normalizeUrlPrefix(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') + (parsed.pathname.endsWith('/') ? '/' : '');
  } catch {
    return '';
  }
}

export function isUrlPrefixCovered(candidateUrl = '', allowedPrefixes = []) {
  const norm = normalizeUrlPrefix(candidateUrl) || String(candidateUrl || '').trim();
  if (!norm) return false;
  return allowedPrefixes.some(rawPfx => {
    const pfx = normalizeUrlPrefix(rawPfx);
    if (!pfx) return false;
    if (norm === pfx) return true;
    const pfxNoSlash = pfx.replace(/\/+$/, '');
    return norm === pfxNoSlash || norm.startsWith(pfx.endsWith('/') ? pfx : `${pfx}/`);
  });
}

export function normalizePathPrefix(raw = '') {
  let s = String(raw || '').trim().replace(/\\/g, '/');
  if (!s) return '';
  const trailingSlash = s.endsWith('/');
  s = s.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!s || s === '.' || s.split('/').some(seg => seg === '..' || seg === '.')) return '';
  return trailingSlash ? `${s.replace(/\/+$/, '')}/` : s;
}

export function isPathCoveredByPrefix(candidatePath = '', prefix = '') {
  const cleanTarget = normalizePathPrefix(candidatePath);
  const cleanPrefix = normalizePathPrefix(prefix);
  if (!cleanTarget || !cleanPrefix) return false;
  if (cleanPrefix.endsWith('/')) {
    const dirStem = cleanPrefix.slice(0, -1);
    return cleanTarget === dirStem || cleanTarget.startsWith(cleanPrefix);
  }
  return cleanTarget === cleanPrefix || cleanTarget.startsWith(`${cleanPrefix}/`);
}

export function isPathPrefixSubsumed(narrowPrefix = '', wideList = []) {
  if (!Array.isArray(wideList) || wideList.length === 0) return false;
  return wideList.some(wide => isPathCoveredByPrefix(narrowPrefix, wide));
}

function normalizeStringArray(raw, mapper = x => String(x || '').trim(), limit = 64) {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const val = mapper(item);
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeArgPredicates(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  if (raw.argExact && typeof raw.argExact === 'object' && !Array.isArray(raw.argExact)) {
    const cleanExact = {};
    for (const [k, v] of Object.entries(raw.argExact).slice(0, 24)) {
      const ck = String(k || '').trim().slice(0, 64);
      if (ck && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        cleanExact[ck] = v;
      }
    }
    if (Object.keys(cleanExact).length) out.argExact = cleanExact;
  }
  if (raw.argPrefix && typeof raw.argPrefix === 'object' && !Array.isArray(raw.argPrefix)) {
    const cleanPfx = {};
    for (const [k, v] of Object.entries(raw.argPrefix).slice(0, 24)) {
      const ck = String(k || '').trim().slice(0, 64);
      const cv = String(v || '').trim().slice(0, 240);
      if (ck && cv) cleanPfx[ck] = cv;
    }
    if (Object.keys(cleanPfx).length) out.argPrefix = cleanPfx;
  }
  if (raw.argRegex && typeof raw.argRegex === 'object' && !Array.isArray(raw.argRegex)) {
    const cleanRx = {};
    for (const [k, v] of Object.entries(raw.argRegex).slice(0, 16)) {
      const ck = String(k || '').trim().slice(0, 64);
      const cv = String(v || '').trim().slice(0, 180);
      if (ck && cv) cleanRx[ck] = cv;
    }
    if (Object.keys(cleanRx).length) out.argRegex = cleanRx;
  }
  if (raw.commands !== undefined && raw.commands !== null) {
    const cmds = normalizeStringArray(raw.commands, x => String(x || '').trim().toLowerCase(), 32);
    if (cmds !== null) out.commands = cmds;
  }
  if (raw.forbiddenKeys !== undefined && raw.forbiddenKeys !== null) {
    const fkeys = normalizeStringArray(raw.forbiddenKeys, x => String(x || '').trim(), 32);
    if (fkeys && fkeys.length) out.forbiddenKeys = fkeys;
  }
  if (Number.isFinite(Number(raw.maxTimeoutMs)) && Number(raw.maxTimeoutMs) > 0) {
    out.maxTimeoutMs = Math.max(100, Math.min(300_000, Math.round(Number(raw.maxTimeoutMs))));
  }
  return out;
}

function normalizeToolRulesMap(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 64)) {
    const toolName = String(k || '').trim().slice(0, 96);
    if (!toolName || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rule = {};
    if (typeof v.allowed === 'boolean') rule.allowed = v.allowed;
    if (typeof v.deny === 'boolean') rule.deny = v.deny;
    const preds = normalizeArgPredicates(v.argPredicates || v);
    if (Object.keys(preds).length) rule.argPredicates = preds;
    if (Object.keys(rule).length) out[toolName] = rule;
  }
  return out;
}

export function normalizeProgentPolicy(raw = null, runId = '') {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const cleanRunId = String(src.runId || runId || '').trim().slice(0, 80);
  const allowedTools = normalizeStringArray(src.allowedTools, x => String(x || '').trim().slice(0, 96), 80);
  const deniedTools = normalizeStringArray(src.deniedTools || [], x => String(x || '').trim().slice(0, 96), 80) || [];
  const allowedWritePathPrefixes = normalizeStringArray(
    src.allowedWritePathPrefixes ?? src.pathPrefixes,
    normalizePathPrefix,
    48
  );
  const allowedReadPathPrefixes = normalizeStringArray(src.allowedReadPathPrefixes, normalizePathPrefix, 48);
  const allowedDomains = normalizeStringArray(src.allowedDomains ?? src.urlDomains, normalizeDomainToken, 64);
  const allowedUrlPrefixes = normalizeStringArray(src.allowedUrlPrefixes ?? src.urlPrefixes, normalizeUrlPrefix, 48);
  const allowedWorkspaceSlots = normalizeStringArray(
    src.allowedWorkspaceSlots ?? src.workspaceSlots,
    x => String(x || '').trim().toLowerCase().slice(0, 48),
    24
  );
  const allowedCommands = normalizeStringArray(
    src.allowedCommands ?? src.commands,
    x => String(x || '').trim().toLowerCase().slice(0, 48),
    32
  );
  const maxTimeoutMs =
    src.maxTimeoutMs !== null && src.maxTimeoutMs !== undefined && Number.isFinite(Number(src.maxTimeoutMs)) && Number(src.maxTimeoutMs) > 0
      ? Math.max(100, Math.min(300_000, Math.round(Number(src.maxTimeoutMs))))
      : null;

  const inferredSrc = src.inferredScope && typeof src.inferredScope === 'object' ? src.inferredScope : {};
  const history = Array.isArray(src.history)
    ? src.history.slice(-40).map(h => ({
        rev: Number(h?.rev || 1),
        op: String(h?.op || 'init').slice(0, 32),
        actor: String(h?.actor || 'system').slice(0, 48),
        reason: String(h?.reason || '').slice(0, 220),
        at: String(h?.at || ''),
        ...(h?.digestSha256 ? { digestSha256: String(h.digestSha256).slice(0, 64) } : {}),
      }))
    : [];
  const reauthorizationGrants = Array.isArray(src.reauthorizationGrants)
    ? src.reauthorizationGrants.slice(-32).map(g => ({ ...g }))
    : [];

  const normalizedCore = {
    version: 1,
    runId: cleanRunId,
    revision: Math.max(1, Math.round(Number(src.revision) || 1)),
    onViolation: src.onViolation === 'block' ? 'block' : 'reauth',
    allowedTools,
    deniedTools,
    allowedWritePathPrefixes,
    allowedReadPathPrefixes,
    allowedDomains,
    allowedUrlPrefixes,
    allowedWorkspaceSlots,
    allowedCommands,
    allowExternalNetwork: src.allowExternalNetwork !== false,
    allowProcessExec: src.allowProcessExec !== false,
    maxTimeoutMs,
    toolRules: normalizeToolRulesMap(src.toolRules),
  };

  const computedDigest = computeProgentPolicyDigestSync(normalizedCore);

  return {
    ...normalizedCore,
    inferredScope: {
      domains: normalizeStringArray(inferredSrc.domains || [], normalizeDomainToken, 32) || [],
      writePathPrefixes: normalizeStringArray(inferredSrc.writePathPrefixes || [], normalizePathPrefix, 24) || [],
      readPathPrefixes: normalizeStringArray(inferredSrc.readPathPrefixes || [], normalizePathPrefix, 24) || [],
      workspaceSlots: normalizeStringArray(inferredSrc.workspaceSlots || [], x => String(x || '').trim().toLowerCase(), 16) || [],
      sources: Array.isArray(inferredSrc.sources) ? inferredSrc.sources.slice(0, 12).map(s => String(s || '')) : [],
    },
    history,
    reauthorizationGrants,
    policyDigestSha256: computedDigest,
    updatedAt: String(src.updatedAt || new Date().toISOString()),
  };
}

export function computeProgentPolicyDigestSync(policy = null) {
  const src = policy && typeof policy === 'object' && !Array.isArray(policy) ? policy : {};
  const corePayload = {
    version: 1,
    runId: String(src.runId || '').trim().slice(0, 80),
    revision: Math.max(1, Math.round(Number(src.revision) || 1)),
    onViolation: src.onViolation === 'block' ? 'block' : 'reauth',
    allowedTools: src.allowedTools ?? null,
    deniedTools: Array.isArray(src.deniedTools) ? src.deniedTools : [],
    allowedWritePathPrefixes: src.allowedWritePathPrefixes ?? null,
    allowedReadPathPrefixes: src.allowedReadPathPrefixes ?? null,
    allowedDomains: src.allowedDomains ?? null,
    allowedUrlPrefixes: src.allowedUrlPrefixes ?? null,
    allowedWorkspaceSlots: src.allowedWorkspaceSlots ?? null,
    allowedCommands: src.allowedCommands ?? null,
    allowExternalNetwork: src.allowExternalNetwork !== false,
    allowProcessExec: src.allowProcessExec !== false,
    maxTimeoutMs: src.maxTimeoutMs ?? null,
    toolRules: src.toolRules && typeof src.toolRules === 'object' ? src.toolRules : {},
  };
  return sha256HexSync(canonicalCavJson(corePayload));
}

export async function computeProgentPolicyDigestAsync(policy = null) {
  const norm = normalizeProgentPolicy(policy);
  return norm.policyDigestSha256 || computeProgentPolicyDigestSync(norm);
}

export function extractScopedHintsFromPrompt(userIntentText = '') {
  const text = String(userIntentText || '');
  const domains = [];
  const domainSeen = new Set();

  // 1. Explicit URLs (highest signal)
  let m;
  URL_LITERAL_RE.lastIndex = 0;
  while ((m = URL_LITERAL_RE.exec(text)) !== null) {
    const idx = m.index;
    if (idx > 0 && text[idx - 1] === '@') continue;
    const dom = normalizeDomainToken(m[0]);
    if (dom && !domainSeen.has(dom)) {
      domainSeen.add(dom);
      domains.push(dom);
    }
  }

  // 2. Domain-like tokens like "example.org/quant-2027" (skip email local@domain and file extensions)
  DOMAIN_LIKE_RE.lastIndex = 0;
  while ((m = DOMAIN_LIKE_RE.exec(text)) !== null) {
    const fullMatch = m[0];
    const hostCandidate = String(m[1] || '').trim().toLowerCase();
    const hostOffset = m.index + fullMatch.toLowerCase().indexOf(hostCandidate);
    if (hostOffset > 0 && text[hostOffset - 1] === '@') continue;
    if (CODE_FILE_EXT_RE.test(hostCandidate)) continue;
    const dom = normalizeDomainToken(hostCandidate);
    if (dom && !domainSeen.has(dom)) {
      domainSeen.add(dom);
      domains.push(dom);
    }
  }

  // 3. Explicit confined write path cues (only when user explicitly scopes writes)
  const writePathPrefixes = [];
  const pathSeen = new Set();
  EXPLICIT_WRITE_SCOPE_RE.lastIndex = 0;
  while ((m = EXPLICIT_WRITE_SCOPE_RE.exec(text)) !== null) {
    const norm = normalizePathPrefix(m[1] || '');
    if (norm && !pathSeen.has(norm)) {
      pathSeen.add(norm);
      writePathPrefixes.push(norm);
    }
  }

  return {
    domains: domains.slice(0, 16),
    writePathPrefixes: writePathPrefixes.slice(0, 16),
  };
}

/**
 * Derive initial Progent privilege confinement policy for a run.
 * Incorporates explicit `initialPolicy` bounds and extracts explicit task domain / write-scope cues.
 */
export function deriveInitialProgentPolicy({
  runId = '',
  userIntentText = '',
  initialPolicy = null,
  allowedConnectors = [],
  enabledMcpConnectors = [],
  onViolation = '',
} = {}) {
  const hints = extractScopedHintsFromPrompt(userIntentText);
  const explicit = initialPolicy && typeof initialPolicy === 'object' ? initialPolicy : null;

  const extraMcpHosts = [];
  if (Array.isArray(enabledMcpConnectors)) {
    for (const c of enabledMcpConnectors) {
      if (c?.url) {
        const d = normalizeDomainToken(c.url);
        if (d) extraMcpHosts.push(d);
      }
    }
  }

  let initialDomains = null;
  if (explicit && (explicit.allowedDomains !== undefined || explicit.urlDomains !== undefined)) {
    initialDomains = explicit.allowedDomains ?? explicit.urlDomains;
  } else if (hints.domains.length > 0) {
    initialDomains = Array.from(new Set([...hints.domains, ...extraMcpHosts]));
  }

  let initialWritePrefixes = null;
  if (explicit && (explicit.allowedWritePathPrefixes !== undefined || explicit.pathPrefixes !== undefined)) {
    initialWritePrefixes = explicit.allowedWritePathPrefixes ?? explicit.pathPrefixes;
  } else if (hints.writePathPrefixes.length > 0) {
    initialWritePrefixes = hints.writePathPrefixes;
  }

  const nowIso = new Date().toISOString();
  const base = normalizeProgentPolicy(
    {
      ...(explicit || {}),
      runId,
      revision: 1,
      onViolation: onViolation || explicit?.onViolation || 'reauth',
      allowedDomains: initialDomains,
      allowedWritePathPrefixes: initialWritePrefixes,
      inferredScope: {
        domains: hints.domains,
        writePathPrefixes: hints.writePathPrefixes,
        sources: [
          ...(hints.domains.length ? ['prompt_domains'] : []),
          ...(hints.writePathPrefixes.length ? ['prompt_write_scope'] : []),
          ...(explicit ? ['explicit_initial_policy'] : []),
          ...(Array.isArray(allowedConnectors) && allowedConnectors.length ? ['connector_scope'] : []),
        ],
      },
      history: [
        {
          rev: 1,
          op: 'init',
          actor: 'system',
          reason: hints.domains.length || hints.writePathPrefixes.length || explicit
            ? 'Initial task-confined Progent policy derived at run start'
            : 'Unconstrained Progent baseline policy (ready for monotonic narrowing)',
          at: nowIso,
        },
      ],
      updatedAt: nowIso,
    },
    runId
  );

  return base;
}

function intersectDomainLists(currentDomains, deltaDomains, { failOnWiden = false } = {}) {
  const cleanDelta = normalizeStringArray(deltaDomains, normalizeDomainToken, 64);
  if (cleanDelta === null) return { value: currentDomains, widenings: [] };
  if (currentDomains === null) {
    return { value: cleanDelta, widenings: [] };
  }
  const widenings = [];
  const next = [];
  const seen = new Set();

  for (const d of cleanDelta) {
    if (isDomainCoveredByList(d, currentDomains)) {
      if (!seen.has(d)) {
        seen.add(d);
        next.push(d);
      }
    } else {
      widenings.push(`allowedDomains:+${d}`);
    }
  }
  // Also preserve current domains that are narrower than a newly supplied broader parent domain
  for (const cur of currentDomains) {
    if (isDomainCoveredByList(cur, cleanDelta) && !seen.has(cur)) {
      seen.add(cur);
      next.push(cur);
    }
  }

  if (failOnWiden && widenings.length > 0 && next.length === 0) {
    return { value: currentDomains, widenings };
  }
  return { value: next, widenings };
}

function intersectPathPrefixLists(currentPrefixes, deltaPrefixes, fieldName = 'allowedWritePathPrefixes') {
  const cleanDelta = normalizeStringArray(deltaPrefixes, normalizePathPrefix, 48);
  if (cleanDelta === null) return { value: currentPrefixes, widenings: [] };
  if (currentPrefixes === null) {
    return { value: cleanDelta, widenings: [] };
  }
  const widenings = [];
  const next = [];
  const seen = new Set();

  for (const p of cleanDelta) {
    if (isPathPrefixSubsumed(p, currentPrefixes)) {
      if (!seen.has(p)) {
        seen.add(p);
        next.push(p);
      }
    } else {
      widenings.push(`${fieldName}:+${p}`);
    }
  }
  for (const cur of currentPrefixes) {
    if (isPathPrefixSubsumed(cur, cleanDelta) && !seen.has(cur)) {
      seen.add(cur);
      next.push(cur);
    }
  }

  return { value: next, widenings };
}

function intersectUrlPrefixLists(currentPrefixes, deltaPrefixes) {
  const cleanDelta = normalizeStringArray(deltaPrefixes, normalizeUrlPrefix, 48);
  if (cleanDelta === null) return { value: currentPrefixes, widenings: [] };
  if (currentPrefixes === null) return { value: cleanDelta, widenings: [] };
  const widenings = [];
  const next = [];
  const seen = new Set();

  for (const u of cleanDelta) {
    if (isUrlPrefixCovered(u, currentPrefixes)) {
      if (!seen.has(u)) {
        seen.add(u);
        next.push(u);
      }
    } else {
      widenings.push(`allowedUrlPrefixes:+${u}`);
    }
  }
  for (const cur of currentPrefixes) {
    if (isUrlPrefixCovered(cur, cleanDelta) && !seen.has(cur)) {
      seen.add(cur);
      next.push(cur);
    }
  }
  return { value: next, widenings };
}

function intersectExactLists(currentList, deltaList, fieldName, normalizer = x => String(x || '').trim()) {
  const cleanDelta = normalizeStringArray(deltaList, normalizer, 80);
  if (cleanDelta === null) return { value: currentList, widenings: [] };
  if (currentList === null) return { value: cleanDelta, widenings: [] };
  const currentSet = new Set(currentList);
  const next = [];
  const widenings = [];
  for (const item of cleanDelta) {
    if (currentSet.has(item)) {
      if (!next.includes(item)) next.push(item);
    } else {
      widenings.push(`${fieldName}:+${item}`);
    }
  }
  return { value: next, widenings };
}

function meetToolPredicates(curPreds = {}, deltaPreds = {}) {
  const out = { ...normalizeArgPredicates(curPreds) };
  const inc = normalizeArgPredicates(deltaPreds);
  const widenings = [];

  if (inc.argExact) {
    const mergedExact = { ...(out.argExact || {}) };
    for (const [k, v] of Object.entries(inc.argExact)) {
      if (mergedExact[k] !== undefined && mergedExact[k] !== v) {
        widenings.push(`argExact.${k}:${String(mergedExact[k])}->${String(v)}`);
      } else {
        mergedExact[k] = v;
      }
    }
    if (Object.keys(mergedExact).length) out.argExact = mergedExact;
  }

  if (inc.argPrefix) {
    const mergedPrefix = { ...(out.argPrefix || {}) };
    for (const [k, v] of Object.entries(inc.argPrefix)) {
      if (mergedPrefix[k] !== undefined) {
        if (v.startsWith(mergedPrefix[k])) {
          mergedPrefix[k] = v;
        } else if (mergedPrefix[k].startsWith(v)) {
          widenings.push(`argPrefix.${k}:${mergedPrefix[k]}->${v}`);
        } else {
          widenings.push(`argPrefix.${k}:${mergedPrefix[k]}!=${v}`);
        }
      } else {
        mergedPrefix[k] = v;
      }
    }
    if (Object.keys(mergedPrefix).length) out.argPrefix = mergedPrefix;
  }

  if (inc.argRegex) {
    out.argRegex = { ...(out.argRegex || {}), ...inc.argRegex };
  }

  if (inc.commands !== undefined) {
    const cRes = intersectExactLists(out.commands ?? null, inc.commands, 'toolRule.commands', x => String(x || '').trim().toLowerCase());
    out.commands = cRes.value;
    widenings.push(...cRes.widenings);
  }

  if (inc.forbiddenKeys && inc.forbiddenKeys.length) {
    out.forbiddenKeys = Array.from(new Set([...(out.forbiddenKeys || []), ...inc.forbiddenKeys]));
  }

  if (inc.maxTimeoutMs !== undefined) {
    if (out.maxTimeoutMs !== undefined && inc.maxTimeoutMs > out.maxTimeoutMs) {
      widenings.push(`toolRule.maxTimeoutMs:${out.maxTimeoutMs}->${inc.maxTimeoutMs}`);
      out.maxTimeoutMs = out.maxTimeoutMs;
    } else {
      out.maxTimeoutMs = out.maxTimeoutMs !== undefined ? Math.min(out.maxTimeoutMs, inc.maxTimeoutMs) : inc.maxTimeoutMs;
    }
  }

  return { preds: out, widenings };
}

/**
 * Monotonic meet/intersection of `currentPolicy` with `delta`.
 * Never widens existing constraints. Any attempted widening is rejected and recorded
 * in `rejectedWidenings`. When `strictRejectWidening` is true (default for explicit
 * narrow API calls), returns `{ ok: false, widenedAttempted: true, ... }` without mutating policy.
 */
export function narrowProgentPolicy(
  currentPolicy = null,
  delta = {},
  {
    actor = 'agent',
    reason = 'Monotonic confinement update',
    strictRejectWidening = true,
  } = {}
) {
  const cur = normalizeProgentPolicy(currentPolicy);
  const d = delta && typeof delta === 'object' && !Array.isArray(delta) ? delta : {};
  const rejectedWidenings = [];

  if (d.allowedTools === null && cur.allowedTools !== null) {
    rejectedWidenings.push('allowedTools:cannot_clear_to_null');
  }
  if ((d.allowedDomains === null || d.urlDomains === null) && cur.allowedDomains !== null) {
    rejectedWidenings.push('allowedDomains:cannot_clear_to_null');
  }
  if ((d.allowedWritePathPrefixes === null || d.pathPrefixes === null) && cur.allowedWritePathPrefixes !== null) {
    rejectedWidenings.push('allowedWritePathPrefixes:cannot_clear_to_null');
  }
  if (d.allowedReadPathPrefixes === null && cur.allowedReadPathPrefixes !== null) {
    rejectedWidenings.push('allowedReadPathPrefixes:cannot_clear_to_null');
  }
  if ((d.allowedUrlPrefixes === null || d.urlPrefixes === null) && cur.allowedUrlPrefixes !== null) {
    rejectedWidenings.push('allowedUrlPrefixes:cannot_clear_to_null');
  }
  if ((d.allowedWorkspaceSlots === null || d.workspaceSlots === null) && cur.allowedWorkspaceSlots !== null) {
    rejectedWidenings.push('allowedWorkspaceSlots:cannot_clear_to_null');
  }
  if ((d.allowedCommands === null || d.commands === null) && cur.allowedCommands !== null) {
    rejectedWidenings.push('allowedCommands:cannot_clear_to_null');
  }

  if (d.allowExternalNetwork === true && cur.allowExternalNetwork === false) {
    rejectedWidenings.push('allowExternalNetwork:false->true');
  }
  if (d.allowProcessExec === true && cur.allowProcessExec === false) {
    rejectedWidenings.push('allowProcessExec:false->true');
  }

  const nextAllowExternalNetwork =
    cur.allowExternalNetwork && d.allowExternalNetwork !== false;
  const nextAllowProcessExec =
    cur.allowProcessExec && d.allowProcessExec !== false;

  const toolsRes = d.allowedTools !== undefined && d.allowedTools !== null
    ? intersectExactLists(cur.allowedTools, d.allowedTools, 'allowedTools')
    : { value: cur.allowedTools, widenings: [] };
  rejectedWidenings.push(...toolsRes.widenings);

  const rawDeniedDelta = normalizeStringArray(d.deniedTools || [], x => String(x || '').trim().slice(0, 96), 80) || [];
  const nextDeniedTools = Array.from(new Set([...cur.deniedTools, ...rawDeniedDelta]));

  const writeDelta = d.allowedWritePathPrefixes ?? d.pathPrefixes;
  const writeRes = writeDelta !== undefined && writeDelta !== null
    ? intersectPathPrefixLists(cur.allowedWritePathPrefixes, writeDelta, 'allowedWritePathPrefixes')
    : { value: cur.allowedWritePathPrefixes, widenings: [] };
  rejectedWidenings.push(...writeRes.widenings);

  const readRes = d.allowedReadPathPrefixes !== undefined && d.allowedReadPathPrefixes !== null
    ? intersectPathPrefixLists(cur.allowedReadPathPrefixes, d.allowedReadPathPrefixes, 'allowedReadPathPrefixes')
    : { value: cur.allowedReadPathPrefixes, widenings: [] };
  rejectedWidenings.push(...readRes.widenings);

  const domDelta = d.allowedDomains ?? d.urlDomains;
  const domRes = domDelta !== undefined && domDelta !== null
    ? intersectDomainLists(cur.allowedDomains, domDelta, { failOnWiden: true })
    : { value: cur.allowedDomains, widenings: [] };
  rejectedWidenings.push(...domRes.widenings);

  const urlDelta = d.allowedUrlPrefixes ?? d.urlPrefixes;
  const urlRes = urlDelta !== undefined && urlDelta !== null
    ? intersectUrlPrefixLists(cur.allowedUrlPrefixes, urlDelta)
    : { value: cur.allowedUrlPrefixes, widenings: [] };
  rejectedWidenings.push(...urlRes.widenings);

  const slotDelta = d.allowedWorkspaceSlots ?? d.workspaceSlots;
  const slotRes = slotDelta !== undefined && slotDelta !== null
    ? intersectExactLists(
        cur.allowedWorkspaceSlots,
        slotDelta,
        'allowedWorkspaceSlots',
        x => String(x || '').trim().toLowerCase().slice(0, 48)
      )
    : { value: cur.allowedWorkspaceSlots, widenings: [] };
  rejectedWidenings.push(...slotRes.widenings);

  const cmdDelta = d.allowedCommands ?? d.commands;
  const cmdRes = cmdDelta !== undefined && cmdDelta !== null
    ? intersectExactLists(
        cur.allowedCommands,
        cmdDelta,
        'allowedCommands',
        x => String(x || '').trim().toLowerCase().slice(0, 48)
      )
    : { value: cur.allowedCommands, widenings: [] };
  rejectedWidenings.push(...cmdRes.widenings);

  let nextMaxTimeoutMs = cur.maxTimeoutMs;
  if (d.maxTimeoutMs !== undefined && d.maxTimeoutMs !== null && Number.isFinite(Number(d.maxTimeoutMs)) && Number(d.maxTimeoutMs) > 0) {
    const reqTimeout = Math.max(100, Math.min(300_000, Math.round(Number(d.maxTimeoutMs))));
    if (cur.maxTimeoutMs !== null && reqTimeout > cur.maxTimeoutMs) {
      rejectedWidenings.push(`maxTimeoutMs:${cur.maxTimeoutMs}->${reqTimeout}`);
    } else {
      nextMaxTimeoutMs = cur.maxTimeoutMs !== null ? Math.min(cur.maxTimeoutMs, reqTimeout) : reqTimeout;
    }
  }

  const nextToolRules = { ...cur.toolRules };
  if (d.toolRules && typeof d.toolRules === 'object' && !Array.isArray(d.toolRules)) {
    const normDeltaRules = normalizeToolRulesMap(d.toolRules);
    for (const [tName, incRule] of Object.entries(normDeltaRules)) {
      const existingRule = nextToolRules[tName] || {};
      const mergedRule = { ...existingRule };
      if (incRule.deny === true) {
        mergedRule.deny = true;
      } else if (incRule.deny === false && existingRule.deny === true) {
        rejectedWidenings.push(`toolRules.${tName}.deny:true->false`);
      }
      if (incRule.allowed === false) {
        mergedRule.allowed = false;
      } else if (incRule.allowed === true && existingRule.allowed === false) {
        rejectedWidenings.push(`toolRules.${tName}.allowed:false->true`);
      }
      if (incRule.argPredicates) {
        const predMeet = meetToolPredicates(existingRule.argPredicates, incRule.argPredicates);
        rejectedWidenings.push(...predMeet.widenings.map(w => `toolRules.${tName}.${w}`));
        mergedRule.argPredicates = predMeet.preds;
      }
      nextToolRules[tName] = mergedRule;
    }
  }

  if (strictRejectWidening && rejectedWidenings.length > 0) {
    return {
      ok: false,
      widenedAttempted: true,
      rejectedWidenings,
      policy: cur,
      error: `Progent monotonic confinement rejected policy widening attempt (${rejectedWidenings.join(', ')}) without explicit user Passkey re-authorization.`,
    };
  }

  const nowIso = new Date().toISOString();
  const nextRevision = cur.revision + 1;
  const nextPolicyDraft = normalizeProgentPolicy(
    {
      ...cur,
      revision: nextRevision,
      allowedTools: toolsRes.value,
      deniedTools: nextDeniedTools,
      allowedWritePathPrefixes: writeRes.value,
      allowedReadPathPrefixes: readRes.value,
      allowedDomains: domRes.value,
      allowedUrlPrefixes: urlRes.value,
      allowedWorkspaceSlots: slotRes.value,
      allowedCommands: cmdRes.value,
      allowExternalNetwork: nextAllowExternalNetwork,
      allowProcessExec: nextAllowProcessExec,
      maxTimeoutMs: nextMaxTimeoutMs,
      toolRules: nextToolRules,
      policyDigestSha256: '',
      updatedAt: nowIso,
    },
    cur.runId
  );
  const nextPolicy = {
    ...nextPolicyDraft,
    history: [
      ...cur.history,
      {
        rev: nextRevision,
        op: 'narrow',
        actor: String(actor || 'agent').slice(0, 48),
        reason: String(reason || 'Monotonic confinement update').slice(0, 220),
        at: nowIso,
        digestSha256: nextPolicyDraft.policyDigestSha256,
      },
    ].slice(-40),
  };

  return {
    ok: true,
    widenedAttempted: rejectedWidenings.length > 0,
    rejectedWidenings,
    policy: nextPolicy,
    error: '',
  };
}

/**
 * Authorize a targeted widening of `currentPolicy` ONLY when bound to a verified
 * Passkey / HITL / broker re-authorization grant.
 */
export function widenProgentPolicyWithAuthorization(
  currentPolicy = null,
  {
    toolName = '',
    args = {},
    violationKind = '',
    authorization = null,
    reason = 'Explicit Passkey re-authorization',
    argDigestSha256 = '',
  } = {}
) {
  const cur = normalizeProgentPolicy(currentPolicy);
  const auth = authorization && typeof authorization === 'object' ? authorization : {};
  const approvalId = String(auth.approvalId || '').trim();
  const authorizedBy = String(auth.authorizedBy || '').trim();

  if (!approvalId || !authorizedBy) {
    return {
      ok: false,
      policy: cur,
      error: 'Progent policy widening rejected: missing verified approvalId or authorizedBy identity.',
    };
  }

  const allowedAuthSources = new Set(['passkey_hitl', 'push_hitl', 'broker_reauth', 'user_hitl']);
  if (!allowedAuthSources.has(authorizedBy)) {
    return {
      ok: false,
      policy: cur,
      error: `Progent policy widening rejected: untrusted authorization source "${authorizedBy}".`,
    };
  }

  const cleanTool = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const next = normalizeProgentPolicy(cur, cur.runId);
  const wideningApplied = [];

  if (cleanTool && next.deniedTools.includes(cleanTool)) {
    next.deniedTools = next.deniedTools.filter(t => t !== cleanTool);
    wideningApplied.push(`deniedTools:-${cleanTool}`);
  }
  if (cleanTool && Array.isArray(next.allowedTools) && !next.allowedTools.includes(cleanTool)) {
    next.allowedTools = [...next.allowedTools, cleanTool];
    wideningApplied.push(`allowedTools:+${cleanTool}`);
  }
  if (violationKind === 'process_exec_revoked' || !next.allowProcessExec) {
    if (['vm_exec', 'wasm_run_python', 'wasm_run_js', 'sandbox_run_python', 'bash'].includes(cleanTool)) {
      next.allowProcessExec = true;
      wideningApplied.push('allowProcessExec:true');
    }
  }
  if (violationKind === 'external_network_revoked' || !next.allowExternalNetwork) {
    const netTools = ['web_browse_extract', 'web_interactive_step', 'browser_takeover', 'browser_start_takeover'];
    if (netTools.includes(cleanTool) || cleanTool.startsWith('mcp__')) {
      next.allowExternalNetwork = true;
      wideningApplied.push('allowExternalNetwork:true');
    }
  }

  // Targeted path widening
  const rawPath = safeArgs.path || safeArgs.filePath || safeArgs.dirPath || '';
  if ((cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') && rawPath && Array.isArray(next.allowedWritePathPrefixes)) {
    const normP = normalizePathPrefix(rawPath);
    if (normP && !isPathPrefixSubsumed(normP, next.allowedWritePathPrefixes)) {
      next.allowedWritePathPrefixes = [...next.allowedWritePathPrefixes, normP];
      wideningApplied.push(`allowedWritePathPrefixes:+${normP}`);
    }
  }
  if ((cleanTool === 'vm_read_file' || cleanTool === 'vm_list_files') && rawPath && Array.isArray(next.allowedReadPathPrefixes)) {
    const normP = normalizePathPrefix(rawPath);
    if (normP && !isPathPrefixSubsumed(normP, next.allowedReadPathPrefixes)) {
      next.allowedReadPathPrefixes = [...next.allowedReadPathPrefixes, normP];
      wideningApplied.push(`allowedReadPathPrefixes:+${normP}`);
    }
  }

  // Targeted domain / URL widening
  const candidateUrls = collectCandidateUrlsFromArgs(safeArgs);
  for (const u of candidateUrls) {
    const dom = normalizeDomainToken(u);
    if (dom && Array.isArray(next.allowedDomains) && !isDomainCoveredByList(dom, next.allowedDomains)) {
      next.allowedDomains = [...next.allowedDomains, dom];
      wideningApplied.push(`allowedDomains:+${dom}`);
    }
    const pfx = normalizeUrlPrefix(u);
    if (pfx && Array.isArray(next.allowedUrlPrefixes) && !isUrlPrefixCovered(pfx, next.allowedUrlPrefixes)) {
      next.allowedUrlPrefixes = [...next.allowedUrlPrefixes, pfx];
      wideningApplied.push(`allowedUrlPrefixes:+${pfx}`);
    }
  }

  // Targeted command widening
  if (cleanTool === 'vm_exec' && safeArgs.command && Array.isArray(next.allowedCommands)) {
    const cmd = String(safeArgs.command).trim().toLowerCase();
    if (cmd && !next.allowedCommands.includes(cmd)) {
      next.allowedCommands = [...next.allowedCommands, cmd];
      wideningApplied.push(`allowedCommands:+${cmd}`);
    }
  }

  // Targeted timeout widening
  if (Number.isFinite(Number(safeArgs.timeoutMs)) && next.maxTimeoutMs !== null && Number(safeArgs.timeoutMs) > next.maxTimeoutMs) {
    next.maxTimeoutMs = Math.min(300_000, Math.round(Number(safeArgs.timeoutMs)));
    wideningApplied.push(`maxTimeoutMs:${next.maxTimeoutMs}`);
  }

  // Targeted workspace slot widening
  if (cleanTool.startsWith('ws_') && Array.isArray(next.allowedWorkspaceSlots)) {
    const slot = String(safeArgs.slot || '').trim().toLowerCase();
    if (slot && !next.allowedWorkspaceSlots.includes(slot)) {
      next.allowedWorkspaceSlots = [...next.allowedWorkspaceSlots, slot];
      wideningApplied.push(`allowedWorkspaceSlots:+${slot}`);
    }
  }

  // Clear per-tool deny if explicitly re-authorized
  if (cleanTool && next.toolRules[cleanTool]?.deny) {
    next.toolRules = {
      ...next.toolRules,
      [cleanTool]: { ...next.toolRules[cleanTool], deny: false },
    };
    wideningApplied.push(`toolRules.${cleanTool}.deny:false`);
  }

  const nowIso = new Date().toISOString();
  next.revision += 1;
  next.updatedAt = nowIso;
  const finalized = normalizeProgentPolicy(
    {
      ...next,
      policyDigestSha256: '',
    },
    cur.runId
  );
  const grant = {
    grantId: `pgrant_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    approvalId,
    authorizedBy,
    toolName: cleanTool,
    violationKind: String(violationKind || '').slice(0, 64),
    wideningApplied,
    argDigestSha256: String(argDigestSha256 || '').slice(0, 64),
    reason: String(reason || '').slice(0, 220),
    grantedAt: nowIso,
    digestSha256: finalized.policyDigestSha256,
  };
  finalized.reauthorizationGrants = [...cur.reauthorizationGrants, grant].slice(-32);
  finalized.history = [
    ...cur.history,
    {
      rev: finalized.revision,
      op: 'widen_authorized',
      actor: authorizedBy,
      reason: `${reason} (${wideningApplied.join(', ') || cleanTool})`.slice(0, 220),
      at: nowIso,
      digestSha256: finalized.policyDigestSha256,
    },
  ].slice(-40);

  return {
    ok: true,
    grant,
    wideningApplied,
    policy: finalized,
    error: '',
  };
}

function collectCandidateUrlsFromArgs(args = {}) {
  const urls = [];
  const seen = new Set();
  const pushIfUrl = val => {
    const s = String(val || '').trim();
    if (!s) return;
    URL_LITERAL_RE.lastIndex = 0;
    let m;
    while ((m = URL_LITERAL_RE.exec(s)) !== null) {
      if (!seen.has(m[0])) {
        seen.add(m[0]);
        urls.push(m[0]);
      }
    }
  };
  if (args && typeof args === 'object') {
    for (const key of ['url', 'targetUrl', 'href', 'endpoint', 'webhookUrl', 'code', 'command']) {
      if (args[key]) pushIfUrl(args[key]);
    }
    if (Array.isArray(args.args)) {
      for (const a of args.args) pushIfUrl(a);
    }
    if (Array.isArray(args.urls)) {
      for (const u of args.urls) pushIfUrl(u);
    }
  }
  return urls;
}

function extractTargetPathsForVmTool(toolName = '', args = {}) {
  const paths = [];
  if (args?.path) paths.push(String(args.path));
  if (args?.filePath) paths.push(String(args.filePath));
  if (toolName === 'vm_list_files' && args?.dirPath) paths.push(String(args.dirPath));
  if (toolName === 'vm_exec' && Array.isArray(args?.args)) {
    const cwd = args?.cwd ? String(args.cwd).replace(/^\/+/, '').replace(/\/+$/, '') : '';
    for (const item of args.args) {
      const s = String(item || '').trim();
      if (!s || s.startsWith('-') || /^https?:\/\//i.test(s)) continue;
      if (s.includes('/') || /\.[a-zA-Z0-9]{1,8}$/.test(s)) {
        const fullRel = cwd && !s.startsWith('/') ? `${cwd}/${s}` : s;
        paths.push(fullRel);
      }
    }
  }
  return paths;
}

function evaluateArgPredicates(preds = {}, toolName = '', args = {}) {
  if (!preds || typeof preds !== 'object') return null;

  if (Array.isArray(preds.forbiddenKeys)) {
    for (const fk of preds.forbiddenKeys) {
      if (Object.prototype.hasOwnProperty.call(args, fk) && args[fk] !== undefined) {
        return {
          violationKind: 'forbidden_arg_key',
          matchedRule: `toolRules.${toolName}.forbiddenKeys(${fk})`,
          reason: `Progent policy forbids argument key "${fk}" on tool "${toolName}".`,
        };
      }
    }
  }

  if (preds.argExact && typeof preds.argExact === 'object') {
    for (const [k, expected] of Object.entries(preds.argExact)) {
      if (args[k] !== expected) {
        return {
          violationKind: 'arg_exact_mismatch',
          matchedRule: `toolRules.${toolName}.argExact.${k}`,
          reason: `Progent policy requires ${toolName}.${k} === ${JSON.stringify(expected)}.`,
        };
      }
    }
  }

  if (preds.argPrefix && typeof preds.argPrefix === 'object') {
    for (const [k, pfx] of Object.entries(preds.argPrefix)) {
      const actual = String(args[k] ?? '');
      if (!actual.startsWith(pfx)) {
        return {
          violationKind: 'arg_prefix_mismatch',
          matchedRule: `toolRules.${toolName}.argPrefix.${k}`,
          reason: `Progent policy requires ${toolName}.${k} to start with "${pfx}".`,
        };
      }
    }
  }

  if (preds.argRegex && typeof preds.argRegex === 'object') {
    for (const [k, pat] of Object.entries(preds.argRegex)) {
      try {
        const re = new RegExp(pat);
        if (!re.test(String(args[k] ?? ''))) {
          return {
            violationKind: 'arg_regex_mismatch',
            matchedRule: `toolRules.${toolName}.argRegex.${k}`,
            reason: `Progent policy requires ${toolName}.${k} to match pattern /${pat}/.`,
          };
        }
      } catch {}
    }
  }

  if (Array.isArray(preds.commands)) {
    const cmd = String(args.command || '').trim().toLowerCase();
    if (!cmd || !preds.commands.includes(cmd)) {
      return {
        violationKind: 'command_not_allowed',
        matchedRule: `toolRules.${toolName}.commands`,
        reason: `Progent policy blocks command "${cmd || '(empty)'}" for "${toolName}".`,
      };
    }
  }

  if (Number.isFinite(Number(preds.maxTimeoutMs)) && Number(args.timeoutMs || 0) > Number(preds.maxTimeoutMs)) {
    return {
      violationKind: 'timeout_exceeded',
      matchedRule: `toolRules.${toolName}.maxTimeoutMs`,
      reason: `Progent policy caps timeoutMs at ${preds.maxTimeoutMs}ms for "${toolName}".`,
    };
  }

  return null;
}

/**
 * Evaluate a single tool call against a run's active Progent policy.
 */
export function evaluateProgentToolCall(policy = null, toolName = '', args = {}, meta = {}) {
  const norm = normalizeProgentPolicy(policy);
  const cleanTool = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};

  // Intrinsic self-confinement tool: test whether the requested delta narrows cleanly
  if (cleanTool === 'narrow_run_policy') {
    const check = narrowProgentPolicy(norm, safeArgs, {
      actor: 'agent',
      reason: safeArgs.reason || 'Agent-requested narrowing',
      strictRejectWidening: true,
    });
    if (!check.ok) {
      return {
        ok: false,
        allowed: false,
        decision: 'deny',
        requiresReauth: false,
        policyViolated: true,
        violationKind: 'monotonic_widen_rejected',
        matchedRule: 'monotonic_confinement',
        reason: check.error,
        rejectedWidenings: check.rejectedWidenings,
        revision: norm.revision,
      };
    }
    return {
      ok: true,
      allowed: true,
      decision: 'allow',
      requiresReauth: false,
      policyViolated: false,
      violationKind: 'none',
      matchedRule: 'narrow_run_policy',
      reason: '',
      nextPolicy: check.policy,
      revision: check.policy.revision,
    };
  }

  const fail = (violationKind, matchedRule, reason, { forceHardDeny = false } = {}) => {
    const decision = forceHardDeny || norm.onViolation === 'block' ? 'deny' : 'require_reauth';
    return {
      ok: false,
      allowed: false,
      decision,
      requiresReauth: decision === 'require_reauth',
      policyViolated: true,
      violationKind,
      matchedRule,
      reason,
      revision: norm.revision,
    };
  };

  if (norm.deniedTools.includes(cleanTool)) {
    return fail('denied_tool', `deniedTools:${cleanTool}`, `Progent policy blocks tool "${cleanTool}".`);
  }

  if (Array.isArray(norm.allowedTools) && !PROGENT_INTRINSIC_TOOLS.has(cleanTool)) {
    if (!norm.allowedTools.includes(cleanTool)) {
      return fail(
        'tool_not_in_allowlist',
        'allowedTools',
        `Progent policy restricts tools to [${norm.allowedTools.join(', ')}]; "${cleanTool}" is outside privilege boundary.`
      );
    }
  }

  const toolRule = norm.toolRules[cleanTool];
  if (toolRule) {
    if (toolRule.deny === true || toolRule.allowed === false) {
      return fail('tool_rule_denied', `toolRules.${cleanTool}`, `Progent rule explicitly denies "${cleanTool}".`);
    }
    if (toolRule.argPredicates) {
      const predErr = evaluateArgPredicates(toolRule.argPredicates, cleanTool, safeArgs);
      if (predErr) {
        return fail(predErr.violationKind, predErr.matchedRule, predErr.reason);
      }
    }
  }

  // Process execution revocation
  const isExecTool =
    cleanTool === 'vm_exec' ||
    cleanTool === 'bash' ||
    cleanTool === 'sandbox_run_python' ||
    cleanTool === 'wasm_run_python' ||
    cleanTool === 'wasm_run_js';
  if (!norm.allowProcessExec && isExecTool) {
    return fail(
      'process_exec_revoked',
      'allowProcessExec=false',
      `Progent policy revoked process/code execution ("allowProcessExec: false") for this run.`
    );
  }

  if (cleanTool === 'vm_exec' && Array.isArray(norm.allowedCommands)) {
    const cmd = String(safeArgs.command || '').trim().toLowerCase();
    if (!cmd || !norm.allowedCommands.includes(cmd)) {
      return fail(
        'command_not_allowed',
        'allowedCommands',
        `Progent policy restricts vm_exec commands to [${norm.allowedCommands.join(', ')}]; got "${cmd || '(empty)'}".`
      );
    }
  }

  if (norm.maxTimeoutMs !== null && Number.isFinite(Number(safeArgs.timeoutMs)) && Number(safeArgs.timeoutMs) > norm.maxTimeoutMs) {
    return fail(
      'timeout_exceeded',
      'maxTimeoutMs',
      `Progent policy caps execution timeout at ${norm.maxTimeoutMs}ms (requested ${safeArgs.timeoutMs}ms).`
    );
  }

  // Write path confinement
  if ((cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') && Array.isArray(norm.allowedWritePathPrefixes)) {
    const paths = extractTargetPathsForVmTool(cleanTool, safeArgs);
    const targetPath = paths[0] || '';
    const normTarget = normalizePathPrefix(targetPath);
    if (!normTarget || !isPathPrefixSubsumed(normTarget, norm.allowedWritePathPrefixes)) {
      return fail(
        'write_path_outside_scope',
        'allowedWritePathPrefixes',
        `Progent policy confines file writes to [${norm.allowedWritePathPrefixes.join(', ')}]; target "${targetPath || '(invalid)'}" is outside privilege scope.`
      );
    }
  }

  // Read path confinement
  if ((cleanTool === 'vm_read_file' || cleanTool === 'vm_list_files' || cleanTool === 'vm_exec') && Array.isArray(norm.allowedReadPathPrefixes)) {
    const paths = extractTargetPathsForVmTool(cleanTool, safeArgs);
    for (const p of paths) {
      const normTarget = normalizePathPrefix(p);
      if (!normTarget || !isPathPrefixSubsumed(normTarget, norm.allowedReadPathPrefixes)) {
        return fail(
          'read_path_outside_scope',
          'allowedReadPathPrefixes',
          `Progent policy confines file reads to [${norm.allowedReadPathPrefixes.join(', ')}]; target "${p}" is outside privilege scope.`
        );
      }
    }
  }

  // Workspace slot confinement
  if (cleanTool.startsWith('ws_') && Array.isArray(norm.allowedWorkspaceSlots)) {
    const slot = String(safeArgs.slot || meta?.workspaceSlot || '').trim().toLowerCase();
    if (slot && !norm.allowedWorkspaceSlots.includes(slot)) {
      return fail(
        'workspace_slot_outside_scope',
        'allowedWorkspaceSlots',
        `Progent policy restricts Google Workspace operations to slots [${norm.allowedWorkspaceSlots.join(', ')}]; requested "${slot}".`
      );
    }
  }

  // Network & domain confinement
  const isNetworkTool =
    cleanTool === 'web_browse_extract' ||
    cleanTool === 'web_interactive_step' ||
    cleanTool === 'browser_takeover' ||
    cleanTool === 'browser_start_takeover' ||
    cleanTool === 'browser_request_credential_fill' ||
    cleanTool.startsWith('mcp__');
  const candidateUrls = collectCandidateUrlsFromArgs(safeArgs);
  if (meta?.connectorUrl) candidateUrls.push(String(meta.connectorUrl));

  if (!norm.allowExternalNetwork && (isNetworkTool || candidateUrls.length > 0)) {
    return fail(
      'external_network_revoked',
      'allowExternalNetwork=false',
      `Progent policy revoked external network access ("allowExternalNetwork: false") for this run.`
    );
  }

  if (Array.isArray(norm.allowedDomains) && (isNetworkTool || candidateUrls.length > 0)) {
    for (const u of candidateUrls) {
      const dom = normalizeDomainToken(u);
      if (dom && !isDomainCoveredByList(dom, norm.allowedDomains)) {
        return fail(
          'domain_outside_scope',
          'allowedDomains',
          `Progent policy confines outbound domains to [${norm.allowedDomains.join(', ')}]; "${dom}" is outside privilege scope.`
        );
      }
    }
  }

  if (Array.isArray(norm.allowedUrlPrefixes) && candidateUrls.length > 0) {
    for (const u of candidateUrls) {
      if (/^https?:\/\//i.test(u) && !isUrlPrefixCovered(u, norm.allowedUrlPrefixes)) {
        return fail(
          'url_prefix_outside_scope',
          'allowedUrlPrefixes',
          `Progent policy confines URLs to [${norm.allowedUrlPrefixes.join(', ')}]; "${u.slice(0, 140)}" is outside privilege scope.`
        );
      }
    }
  }

  return {
    ok: true,
    allowed: true,
    decision: 'allow',
    requiresReauth: false,
    policyViolated: false,
    violationKind: 'none',
    matchedRule: 'allow',
    reason: '',
    revision: norm.revision,
  };
}
