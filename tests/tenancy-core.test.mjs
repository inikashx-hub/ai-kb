import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTenantObjectKey,
  canAssignRole,
  deriveTenantObjectPrefix,
  deriveWorkspaceSealKeyHex,
  evaluateTenantQuota,
  hasMinimumRole,
  normalizeTenantQuotaPolicy,
  normalizeUserRecord,
  normalizeWorkspaceInviteRecord,
  normalizeWorkspaceMemberRecord,
  normalizeWorkspaceRecord,
  normalizeWorkspaceRole,
  resolveCloudflareWorkspaceId,
  sanitizeTenantId,
} from '../web/lib/tenancy-core.mjs';

test('tenancy-core: role hierarchy and assignment boundaries', () => {
  assert.equal(normalizeWorkspaceRole('ADMIN'), 'admin');
  assert.equal(normalizeWorkspaceRole('unknown', 'viewer'), 'viewer');

  assert.equal(hasMinimumRole('owner', 'admin'), true);
  assert.equal(hasMinimumRole('admin', 'member'), true);
  assert.equal(hasMinimumRole('member', 'member'), true);
  assert.equal(hasMinimumRole('viewer', 'member'), false);
  assert.equal(hasMinimumRole('member', 'admin'), false);

  assert.equal(canAssignRole('owner', 'owner'), true);
  assert.equal(canAssignRole('admin', 'owner'), false);
  assert.equal(canAssignRole('admin', 'member'), true);
  assert.equal(canAssignRole('member', 'viewer'), false);
});

test('tenancy-core: workspace, user, member, and invite normalization', () => {
  const u = normalizeUserRecord({ userId: 'usr 1', email: 'Alice@Example.COM', displayName: 'Alice' });
  assert.equal(u.userId, 'usr_1');
  assert.equal(u.email, 'alice@example.com');

  const ws = normalizeWorkspaceRecord({ workspaceId: 'team alpha!', name: 'Quant Lab', kind: 'team', ownerUserId: 'usr_1' });
  assert.equal(ws.workspaceId, 'team_alpha_');
  assert.equal(ws.slug, 'quant-lab');
  assert.equal(ws.kind, 'team');

  const m = normalizeWorkspaceMemberRecord({ workspaceId: ws.workspaceId, userId: 'usr_2', role: 'editor' });
  assert.equal(m.role, 'member');

  const pastInvite = normalizeWorkspaceInviteRecord({ inviteId: 'inv_1', email: 'bob@x.com', expiresAtMs: 1000 }, 2000);
  assert.equal(pastInvite.status, 'expired');
});

test('tenancy-core: quota evaluation respects limits and BYOK override', () => {
  const policy = normalizeTenantQuotaPolicy({ maxRequestsPerHour: 10, maxRequestsPerDay: 50, maxTokensPerDay: 100_000, maxConcurrentRuns: 2 });

  const okRes = evaluateTenantQuota({
    usageSummary: { requestsLastHour: 4, requestsToday: 20, tokensToday: 10_000 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 1,
  });
  assert.equal(okRes.allowed, true);

  const blockedHour = evaluateTenantQuota({
    usageSummary: { requestsLastHour: 10, requestsToday: 20, tokensToday: 10_000 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 0,
  });
  assert.equal(blockedHour.allowed, false);
  assert.equal(blockedHour.reason, 'hourly_request_quota');

  const byokRes = evaluateTenantQuota({
    usageSummary: { requestsLastHour: 99, requestsToday: 999, tokensToday: 9_000_000 },
    quotaPolicy: policy,
    hasByok: true,
    activeRunsCount: 1,
  });
  assert.equal(byokRes.allowed, true);
  assert.equal(byokRes.bypassedByByok, true);

  const concBlocked = evaluateTenantQuota({
    usageSummary: { requestsLastHour: 0, requestsToday: 0, tokensToday: 0 },
    quotaPolicy: policy,
    hasByok: true,
    activeRunsCount: 2,
  });
  assert.equal(concBlocked.allowed, false);
  assert.equal(concBlocked.reason, 'concurrent_runs_limit');
});

test('tenancy-core: tenant object paths, HKDF key isolation, and Worker DO routing', async () => {
  assert.equal(sanitizeTenantId('../evil/ws'), '___evil_ws');
  assert.equal(deriveTenantObjectPrefix('team-42'), 'tenants/team-42');
  assert.equal(
    buildTenantObjectKey('team-42', 'vm-snapshots', '../latest.tar.gz.enc'),
    'tenants/team-42/vm-snapshots/latest.tar.gz.enc'
  );

  const keyA = await deriveWorkspaceSealKeyHex('master-secret', 'ws-a');
  const keyB = await deriveWorkspaceSealKeyHex('master-secret', 'ws-b');
  assert.equal(keyA.length, 64);
  assert.notEqual(keyA, keyB);

  assert.equal(
    resolveCloudflareWorkspaceId({ headerWorkspaceId: 'team-9', sessionWorkspaceId: 'team-1', envWorkspaceId: 'default-workspace' }),
    'team-9'
  );
  assert.equal(
    resolveCloudflareWorkspaceId({ sessionWorkspaceId: 'team-1', envWorkspaceId: 'default-workspace' }),
    'team-1'
  );
});
