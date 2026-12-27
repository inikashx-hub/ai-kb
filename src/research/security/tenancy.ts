/**
 * Pure runtime-agnostic Multi-Tenant RBAC, Tenant ID Sanitization, Quota & Seal Key Derivation.
 * Zero Node/DOM globals — shared across Browser UI, Workers, and Express backend.
 */

import { sha256HexSync } from './primitives.js';
import { logSwallowed } from '../error-log.js';

export const DEFAULT_OWNER_USER_ID = 'owner';
export const DEFAULT_PERSONAL_WORKSPACE_ID = 'default';

export type WorkspaceRole = 'viewer' | 'member' | 'admin' | 'owner';

export interface TenantQuotaSummary {
  max5hTotal?: number;
  used5hTotal?: number;
  max24hTotal?: number;
  used24hTotal?: number;
}

export const DEFAULT_MAX_CONCURRENT_RUNS = 8;
export const DEFAULT_BYOK_MAX_CONCURRENT_RUNS = 32;

export interface TenantQuotaPolicy {
  maxConcurrentRuns?: number;
  maxByokConcurrentRuns?: number;
  max5hTotal?: number;
  max24hTotal?: number;
}

export interface TenantQuotaInput {
  usageSummary?: TenantQuotaSummary | null;
  quotaPolicy?: TenantQuotaPolicy | null;
  hasByok?: boolean;
  activeRunsCount?: number;
}

export interface TenantQuotaEvaluation {
  allowed: boolean;
  reason: 'byok_bypass' | 'concurrent_runs_limit' | 'quota_5h_exhausted' | 'quota_24h_exhausted' | 'within_quota';
  message: string;
}

const ROLE_WEIGHT: Record<string, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function hasMinimumRole(role = '', minRole = 'viewer'): boolean {
  const actualKey = String(role || '').trim().toLowerCase();
  const requiredKey = String(minRole || 'viewer').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(ROLE_WEIGHT, requiredKey)) return false;
  if (!Object.prototype.hasOwnProperty.call(ROLE_WEIGHT, actualKey)) return false;
  return ROLE_WEIGHT[actualKey] >= ROLE_WEIGHT[requiredKey];
}

function normalizeTenantSegment(raw: unknown): string {
  const collapsed = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_');
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed.charCodeAt(start) === 95) start += 1;
  while (end > start && collapsed.charCodeAt(end - 1) === 95) end -= 1;
  return collapsed.slice(start, end).slice(0, 48);
}

export function sanitizeTenantId(raw = '', fallback = DEFAULT_PERSONAL_WORKSPACE_ID): string {
  const cleaned = normalizeTenantSegment(raw);
  if (cleaned) return cleaned;
  const cleanFallback = normalizeTenantSegment(fallback);
  return cleanFallback || DEFAULT_PERSONAL_WORKSPACE_ID;
}

export function evaluateTenantQuota({
  usageSummary = null,
  quotaPolicy = {},
  hasByok = false,
  activeRunsCount = 0,
}: TenantQuotaInput = {}): TenantQuotaEvaluation {
  const summary = usageSummary && typeof usageSummary === 'object' ? usageSummary : {};
  const policy = quotaPolicy && typeof quotaPolicy === 'object' ? quotaPolicy : {};

  const rawMaxConcurrent = policy.maxConcurrentRuns == null ? DEFAULT_MAX_CONCURRENT_RUNS : Number(policy.maxConcurrentRuns);
  const maxConcurrentRuns = Number.isFinite(rawMaxConcurrent)
    ? Math.max(0, Math.trunc(rawMaxConcurrent))
    : DEFAULT_MAX_CONCURRENT_RUNS;
  const rawActiveRuns = Number(activeRunsCount);
  const activeRuns = Number.isFinite(rawActiveRuns) ? Math.max(0, Math.trunc(rawActiveRuns)) : 0;

  if (hasByok) {
    const rawByokCap =
      policy.maxByokConcurrentRuns == null
        ? Math.max(maxConcurrentRuns, DEFAULT_BYOK_MAX_CONCURRENT_RUNS)
        : Number(policy.maxByokConcurrentRuns);
    const byokCap = Number.isFinite(rawByokCap)
      ? Math.max(0, Math.trunc(rawByokCap))
      : DEFAULT_BYOK_MAX_CONCURRENT_RUNS;
    if (maxConcurrentRuns === 0 || activeRuns >= byokCap) {
      return {
        allowed: false,
        reason: 'concurrent_runs_limit',
        message: `Concurrent background run limit reached (${activeRuns}/${maxConcurrentRuns === 0 ? 0 : byokCap}). Wait for an active run to finish.`,
      };
    }
    return { allowed: true, reason: 'byok_bypass', message: '' };
  }

  if (activeRuns >= maxConcurrentRuns) {
    return {
      allowed: false,
      reason: 'concurrent_runs_limit',
      message: `Concurrent background run limit reached (${activeRuns}/${maxConcurrentRuns}). Wait for an active run to finish or configure BYOK.`,
    };
  }

  const rawMax5h = Number(policy.max5hTotal ?? summary.max5hTotal ?? 0);
  const max5hTotal = Number.isFinite(rawMax5h) ? rawMax5h : 0;
  const rawUsed5h = Number(summary.used5hTotal ?? 0);
  const used5hTotal = Number.isFinite(rawUsed5h) ? Math.max(0, rawUsed5h) : 0;
  if (max5hTotal < 0 || (max5hTotal > 0 && used5hTotal >= max5hTotal)) {
    return {
      allowed: false,
      reason: 'quota_5h_exhausted',
      message: `Workspace 5h request quota exhausted (${used5hTotal}/${max5hTotal}). Add a workspace Gemini BYOK key or wait for quota reset.`,
    };
  }

  const rawMax24h = Number(policy.max24hTotal ?? summary.max24hTotal ?? 0);
  const max24hTotal = Number.isFinite(rawMax24h) ? rawMax24h : 0;
  const rawUsed24h = Number(summary.used24hTotal ?? 0);
  const used24hTotal = Number.isFinite(rawUsed24h) ? Math.max(0, rawUsed24h) : 0;
  if (max24hTotal < 0 || (max24hTotal > 0 && used24hTotal >= max24hTotal)) {
    return {
      allowed: false,
      reason: 'quota_24h_exhausted',
      message: `Workspace 24h request quota exhausted (${used24hTotal}/${max24hTotal}). Add a workspace Gemini BYOK key or wait for quota reset.`,
    };
  }

  return { allowed: true, reason: 'within_quota', message: '' };
}

export function deriveWorkspaceSealKeyHex(masterSecret = '', workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID): string {
  const secret = String(masterSecret ?? '');
  if (!secret.trim()) {
    throw new Error('Workspace seal masterSecret is required.');
  }
  const ws = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
  // Two-step domain-separated SHA-256 with unambiguous length prefixing prevents
  // boundary collisions between workspaceId and masterSecret (replaces FNV-1a).
  const inner = sha256HexSync(`aikb:ws-seal:v2:inner:${ws.length}:${ws}:${secret.length}:${secret}`);
  return sha256HexSync(`aikb:ws-seal:v2:outer:${ws.length}:${ws}:${inner}`);
}

export function resolveCloudflareWorkspaceId(req: any = null): string {
  if (!req) return DEFAULT_PERSONAL_WORKSPACE_ID;
  try {
    let rawHdr = '';
    if (req.headers && typeof req.headers.get === 'function') {
      rawHdr = String(req.headers.get('x-workspace-id') || '').trim();
    } else if (req.headers && typeof req.headers === 'object') {
      const hdrs = req.headers as Record<string, unknown>;
      for (const k in hdrs) {
        if (!Object.prototype.hasOwnProperty.call(hdrs, k)) continue;
        if (k.toLowerCase() !== 'x-workspace-id') continue;
        const v = hdrs[k];
        if (typeof v === 'string' && v.trim()) {
          rawHdr = v.trim();
          break;
        }
        if (Array.isArray(v)) {
          const first = v.find((item) => typeof item === 'string' && item.trim());
          if (typeof first === 'string') {
            rawHdr = first.trim();
            break;
          }
        }
      }
    }
    if (rawHdr) return sanitizeTenantId(rawHdr, DEFAULT_PERSONAL_WORKSPACE_ID);
    if (req.url) {
      const u = new URL(req.url, 'https://worker.internal');
      const q = u.searchParams.get('workspaceId') || '';
      if (q) return sanitizeTenantId(q, DEFAULT_PERSONAL_WORKSPACE_ID);
    }
  } catch (err) {
    logSwallowed('tenancy:resolveCloudflareWorkspaceId', err);
  }
  return DEFAULT_PERSONAL_WORKSPACE_ID;
}
