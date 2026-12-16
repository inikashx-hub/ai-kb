/**
 * Pure runtime-agnostic Multi-Tenant RBAC, Tenant ID Sanitization, Quota & Seal Key Derivation.
 * Zero Node/DOM globals — shared across Browser UI, Workers, and Express backend.
 */
export const DEFAULT_OWNER_USER_ID = 'owner';
export const DEFAULT_PERSONAL_WORKSPACE_ID = 'default';
const ROLE_WEIGHT = {
    viewer: 1,
    member: 2,
    admin: 3,
    owner: 4,
};
export function hasMinimumRole(role = '', minRole = 'viewer') {
    const actual = ROLE_WEIGHT[String(role || '').trim().toLowerCase()] || 0;
    const required = ROLE_WEIGHT[String(minRole || 'viewer').trim().toLowerCase()] || 1;
    return actual >= required;
}
export function sanitizeTenantId(raw = '', fallback = DEFAULT_PERSONAL_WORKSPACE_ID) {
    const cleaned = String(raw ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
    return cleaned || String(fallback ?? DEFAULT_PERSONAL_WORKSPACE_ID);
}
export function evaluateTenantQuota({ usageSummary = null, quotaPolicy = {}, hasByok = false, activeRunsCount = 0, } = {}) {
    if (hasByok) {
        return { allowed: true, reason: 'byok_bypass', message: '' };
    }
    const summary = usageSummary && typeof usageSummary === 'object' ? usageSummary : {};
    const policy = quotaPolicy && typeof quotaPolicy === 'object' ? quotaPolicy : {};
    const maxConcurrentRuns = Number(policy.maxConcurrentRuns ?? 8);
    if (Number.isFinite(maxConcurrentRuns) && maxConcurrentRuns > 0 && Number(activeRunsCount || 0) >= maxConcurrentRuns) {
        return {
            allowed: false,
            reason: 'concurrent_runs_limit',
            message: `Concurrent background run limit reached (${activeRunsCount}/${maxConcurrentRuns}). Wait for an active run to finish or configure BYOK.`,
        };
    }
    const max5hTotal = Number(policy.max5hTotal ?? summary.max5hTotal ?? 0);
    const used5hTotal = Number(summary.used5hTotal ?? 0);
    if (max5hTotal > 0 && used5hTotal >= max5hTotal) {
        return {
            allowed: false,
            reason: 'quota_5h_exhausted',
            message: `Workspace 5h request quota exhausted (${used5hTotal}/${max5hTotal}). Add a workspace Gemini BYOK key or wait for quota reset.`,
        };
    }
    const max24hTotal = Number(policy.max24hTotal ?? summary.max24hTotal ?? 0);
    const used24hTotal = Number(summary.used24hTotal ?? 0);
    if (max24hTotal > 0 && used24hTotal >= max24hTotal) {
        return {
            allowed: false,
            reason: 'quota_24h_exhausted',
            message: `Workspace 24h request quota exhausted (${used24hTotal}/${max24hTotal}). Add a workspace Gemini BYOK key or wait for quota reset.`,
        };
    }
    return { allowed: true, reason: 'within_quota', message: '' };
}
function fnvMixHex(str = '', seed = 0x811c9dc5) {
    let h1 = seed >>> 0;
    let h2 = (seed ^ 0x9e3779b9) >>> 0;
    for (let i = 0; i < str.length; i += 1) {
        const ch = str.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= (ch + i * 17) & 0xffff;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
export function deriveWorkspaceSealKeyHex(masterSecret = '', workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) {
    const secret = String(masterSecret || '');
    const ws = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const material = `aikb:ws-seal:v1:${ws}:${secret}`;
    let out = '';
    for (let round = 0; round < 4; round += 1) {
        out += fnvMixHex(`${round}:${material}:${out}`, 0x811c9dc5 + round * 0x1337);
    }
    return out.slice(0, 64);
}
export function resolveCloudflareWorkspaceId(req = null) {
    if (!req)
        return DEFAULT_PERSONAL_WORKSPACE_ID;
    try {
        let rawHdr = '';
        if (req.headers && typeof req.headers.get === 'function') {
            rawHdr = req.headers.get('x-workspace-id') || '';
        }
        else if (req.headers && typeof req.headers === 'object') {
            rawHdr = req.headers['x-workspace-id'] || req.headers['X-Workspace-Id'] || '';
        }
        if (rawHdr)
            return sanitizeTenantId(rawHdr, DEFAULT_PERSONAL_WORKSPACE_ID);
        if (req.url) {
            const u = new URL(req.url, 'https://worker.internal');
            const q = u.searchParams.get('workspaceId') || '';
            if (q)
                return sanitizeTenantId(q, DEFAULT_PERSONAL_WORKSPACE_ID);
        }
    }
    catch { }
    return DEFAULT_PERSONAL_WORKSPACE_ID;
}
//# sourceMappingURL=tenancy.js.map