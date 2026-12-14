/**
 * Pure multi-tenant identity, RBAC, quota evaluation, and object-prefix utilities.
 * Runs identically in Node 22+, Browsers, and Cloudflare Workers with zero runtime-specific APIs.
 */

export const WORKSPACE_ROLES = ['viewer', 'member', 'admin', 'owner'];
export const WORKSPACE_ROLE_RANK = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export const WORKSPACE_KINDS = ['personal', 'team'];
export const DEFAULT_PERSONAL_WORKSPACE_ID = 'default';
export const DEFAULT_OWNER_USER_ID = 'user_owner_default';

export function sanitizeTenantId(raw = '', fallback = DEFAULT_PERSONAL_WORKSPACE_ID) {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  return clean || fallback;
}

export function sanitizeUserId(raw = '', fallback = '') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.:-]/g, '_')
    .slice(0, 80);
  return clean || fallback;
}

export function normalizeWorkspaceRole(raw = '', fallback = 'viewer') {
  const clean = String(raw || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(WORKSPACE_ROLE_RANK, clean) ? clean : fallback;
}

export function hasMinimumRole(actualRole = '', requiredRole = 'viewer') {
  const actualRank = WORKSPACE_ROLE_RANK[normalizeWorkspaceRole(actualRole, '')] || 0;
  const requiredRank = WORKSPACE_ROLE_RANK[normalizeWorkspaceRole(requiredRole, 'viewer')] || 1;
  return actualRank >= requiredRank;
}

export function canAssignRole(actorRole = '', targetRole = '') {
  const actor = normalizeWorkspaceRole(actorRole, '');
  const target = normalizeWorkspaceRole(targetRole, '');
  if (!actor || !target) return false;
  if (actor === 'owner') return true;
  if (actor === 'admin') return target === 'admin' || target === 'member' || target === 'viewer';
  return false;
}

export function normalizeWorkspaceKind(raw = '', fallback = 'personal') {
  const clean = String(raw || '').trim().toLowerCase();
  return WORKSPACE_KINDS.includes(clean) ? clean : fallback;
}

export function slugifyWorkspaceName(name = '', fallback = 'workspace') {
  const slug = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || fallback;
}

export function normalizeUserRecord(raw = {}, nowIso = new Date().toISOString()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const userId = sanitizeUserId(src.userId || src.user_id || src.id || '', '');
  const email = String(src.email || '').trim().toLowerCase().slice(0, 160);
  const displayName = String(src.displayName || src.display_name || src.name || email.split('@')[0] || 'Workspace User')
    .trim()
    .slice(0, 120);
  const avatarUrl = String(src.avatarUrl || src.avatar_url || '').trim().slice(0, 500);
  const status = String(src.status || 'active').trim().toLowerCase() === 'disabled' ? 'disabled' : 'active';
  return {
    userId,
    email,
    displayName,
    avatarUrl,
    status,
    createdAt: String(src.createdAt || src.created_at || nowIso),
    updatedAt: String(src.updatedAt || src.updated_at || nowIso),
  };
}

export function normalizeWorkspaceRecord(raw = {}, nowIso = new Date().toISOString()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const workspaceId = sanitizeTenantId(src.workspaceId || src.workspace_id || src.id || '', DEFAULT_PERSONAL_WORKSPACE_ID);
  const name = String(src.name || (workspaceId === DEFAULT_PERSONAL_WORKSPACE_ID ? 'Personal Workspace' : workspaceId))
    .trim()
    .slice(0, 80);
  const kind = normalizeWorkspaceKind(src.kind, workspaceId === DEFAULT_PERSONAL_WORKSPACE_ID ? 'personal' : 'team');
  const ownerUserId = sanitizeUserId(src.ownerUserId || src.owner_user_id || DEFAULT_OWNER_USER_ID, DEFAULT_OWNER_USER_ID);
  const slug = slugifyWorkspaceName(src.slug || name, workspaceId);
  const activeDomainPackId = String(src.activeDomainPackId || src.active_domain_pack_id || 'sbi-po-2027')
    .trim()
    .toLowerCase()
    .slice(0, 64);
  const preferredKeyIndex = Math.max(0, Number.parseInt(String(src.preferredKeyIndex ?? src.preferred_key_index ?? 0), 10) || 0);

  let quotaPolicy = null;
  if (src.quotaPolicy && typeof src.quotaPolicy === 'object') {
    quotaPolicy = src.quotaPolicy;
  } else if (typeof src.quotaPolicyJson === 'string' && src.quotaPolicyJson.trim()) {
    try { quotaPolicy = JSON.parse(src.quotaPolicyJson); } catch {}
  } else if (typeof src.quota_policy_json === 'string' && src.quota_policy_json.trim()) {
    try { quotaPolicy = JSON.parse(src.quota_policy_json); } catch {}
  }

  return {
    workspaceId,
    slug,
    name,
    kind,
    ownerUserId,
    activeDomainPackId,
    preferredKeyIndex,
    hasByok: Boolean(src.hasByok || src.byok_key_enc || src.byokKeyEnc),
    quotaPolicy: quotaPolicy && typeof quotaPolicy === 'object' ? quotaPolicy : {},
    role: src.role ? normalizeWorkspaceRole(src.role, 'viewer') : undefined,
    createdAt: String(src.createdAt || src.created_at || nowIso),
    updatedAt: String(src.updatedAt || src.updated_at || nowIso),
  };
}

export function normalizeWorkspaceMemberRecord(raw = {}, nowIso = new Date().toISOString()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    workspaceId: sanitizeTenantId(src.workspaceId || src.workspace_id || '', DEFAULT_PERSONAL_WORKSPACE_ID),
    userId: sanitizeUserId(src.userId || src.user_id || '', ''),
    email: String(src.email || '').trim().toLowerCase().slice(0, 160),
    displayName: String(src.displayName || src.display_name || '').trim().slice(0, 120),
    avatarUrl: String(src.avatarUrl || src.avatar_url || '').trim().slice(0, 500),
    role: normalizeWorkspaceRole(src.role, 'member'),
    invitedBy: sanitizeUserId(src.invitedBy || src.invited_by || '', ''),
    joinedAt: String(src.joinedAt || src.joined_at || nowIso),
  };
}

export function normalizeWorkspaceInviteRecord(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const expiresAtMs = Number(src.expiresAtMs || src.expires_at_ms || nowMs + 7 * 24 * 60 * 60_000);
  const rawStatus = String(src.status || 'pending').trim().toLowerCase();
  const status = ['pending', 'accepted', 'revoked', 'expired'].includes(rawStatus)
    ? (rawStatus === 'pending' && expiresAtMs < nowMs ? 'expired' : rawStatus)
    : 'pending';
  return {
    inviteId: String(src.inviteId || src.invite_id || '').trim().slice(0, 64),
    workspaceId: sanitizeTenantId(src.workspaceId || src.workspace_id || '', DEFAULT_PERSONAL_WORKSPACE_ID),
    email: String(src.email || '').trim().toLowerCase().slice(0, 160),
    role: normalizeWorkspaceRole(src.role, 'member'),
    invitedBy: sanitizeUserId(src.invitedBy || src.invited_by || '', ''),
    status,
    expiresAtMs,
    createdAt: String(src.createdAt || src.created_at || new Date(nowMs).toISOString()),
  };
}

export const DEFAULT_TENANT_QUOTA_POLICY = {
  maxRequestsPerHour: 120,
  maxRequestsPerDay: 800,
  maxTokensPerDay: 2_000_000,
  maxConcurrentRuns: 4,
};

export function normalizeTenantQuotaPolicy(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clamp = (val, def, min, max) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return def;
    return Math.max(min, Math.min(max, Math.trunc(n)));
  };
  return {
    maxRequestsPerHour: clamp(src.maxRequestsPerHour, DEFAULT_TENANT_QUOTA_POLICY.maxRequestsPerHour, 5, 100_000),
    maxRequestsPerDay: clamp(src.maxRequestsPerDay, DEFAULT_TENANT_QUOTA_POLICY.maxRequestsPerDay, 10, 1_000_000),
    maxTokensPerDay: clamp(src.maxTokensPerDay, DEFAULT_TENANT_QUOTA_POLICY.maxTokensPerDay, 10_000, 500_000_000),
    maxConcurrentRuns: clamp(src.maxConcurrentRuns, DEFAULT_TENANT_QUOTA_POLICY.maxConcurrentRuns, 1, 32),
  };
}

export function evaluateTenantQuota({
  usageSummary = {},
  quotaPolicy = {},
  hasByok = false,
  activeRunsCount = 0,
} = {}) {
  const policy = normalizeTenantQuotaPolicy(quotaPolicy);
  const usedHour = Number(usageSummary?.requestsLastHour || usageSummary?.hourRequests || 0) || 0;
  const usedDay = Number(usageSummary?.requestsToday || usageSummary?.dayRequests || 0) || 0;
  const tokensDay = Number(usageSummary?.tokensToday || usageSummary?.dayTokens || 0) || 0;
  const activeRuns = Math.max(0, Number(activeRunsCount || 0) || 0);

  if (activeRuns >= policy.maxConcurrentRuns) {
    return {
      allowed: false,
      reason: 'concurrent_runs_limit',
      message: `Workspace concurrent run limit reached (${activeRuns}/${policy.maxConcurrentRuns}).`,
      bypassedByByok: false,
      policy,
      usage: { usedHour, usedDay, tokensDay, activeRuns },
    };
  }

  if (hasByok) {
    return {
      allowed: true,
      reason: 'byok_active',
      message: '',
      bypassedByByok: true,
      policy,
      usage: { usedHour, usedDay, tokensDay, activeRuns },
    };
  }

  if (usedHour >= policy.maxRequestsPerHour) {
    return {
      allowed: false,
      reason: 'hourly_request_quota',
      message: `Hourly workspace quota reached (${usedHour}/${policy.maxRequestsPerHour} requests). Add a workspace BYOK Gemini key or wait for the next window.`,
      bypassedByByok: false,
      policy,
      usage: { usedHour, usedDay, tokensDay, activeRuns },
    };
  }
  if (usedDay >= policy.maxRequestsPerDay) {
    return {
      allowed: false,
      reason: 'daily_request_quota',
      message: `Daily workspace quota reached (${usedDay}/${policy.maxRequestsPerDay} requests). Add a workspace BYOK Gemini key to continue uncapped.`,
      bypassedByByok: false,
      policy,
      usage: { usedHour, usedDay, tokensDay, activeRuns },
    };
  }
  if (tokensDay >= policy.maxTokensPerDay) {
    return {
      allowed: false,
      reason: 'daily_token_quota',
      message: `Daily workspace token budget reached (${tokensDay.toLocaleString()}/${policy.maxTokensPerDay.toLocaleString()} tokens).`,
      bypassedByByok: false,
      policy,
      usage: { usedHour, usedDay, tokensDay, activeRuns },
    };
  }

  return {
    allowed: true,
    reason: 'within_quota',
    message: '',
    bypassedByByok: false,
    policy,
    usage: { usedHour, usedDay, tokensDay, activeRuns },
  };
}

export function deriveTenantObjectPrefix(workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) {
  return `tenants/${sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID)}`;
}

export function buildTenantObjectKey(workspaceId, category, ...segments) {
  const prefix = deriveTenantObjectPrefix(workspaceId);
  const safeCat = String(category || 'artifacts')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const cleanSegs = segments
    .flatMap(s => String(s || '').split('/'))
    .map(s => s.trim())
    .filter(s => s && s !== '.' && s !== '..' && !s.includes('\\'))
    .map(s => s.replace(/[^a-zA-Z0-9._-]/g, '_'));
  return [prefix, safeCat, ...cleanSegs].join('/');
}

/**
 * Cryptographically bind a master seal key to a specific workspaceId so
 * one tenant's sealed secrets can never be decrypted under another tenant's context.
 */
export async function deriveWorkspaceSealKeyHex(masterSecret = '', workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) {
  const cleanMaster = String(masterSecret || '').trim();
  if (!cleanMaster) throw new Error('Master seal secret cannot be empty.');
  const wsId = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(cleanMaster),
    'HKDF',
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode(`aikb-tenant-vault:${wsId}`),
      info: enc.encode('workspace-seal-v1'),
    },
    baseKey,
    256
  );
  return Array.from(new Uint8Array(bits))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function resolveCloudflareWorkspaceId({
  headerWorkspaceId = '',
  queryWorkspaceId = '',
  sessionWorkspaceId = '',
  envWorkspaceId = '',
} = {}) {
  const candidate =
    String(headerWorkspaceId || '').trim() ||
    String(queryWorkspaceId || '').trim() ||
    String(sessionWorkspaceId || '').trim() ||
    String(envWorkspaceId || '').trim() ||
    'default-workspace';
  return sanitizeTenantId(candidate, 'default-workspace');
}
