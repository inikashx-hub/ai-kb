import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OWNER_USER_ID,
  DEFAULT_PERSONAL_WORKSPACE_ID,
  deriveWorkspaceSealKeyHex,
  evaluateTenantQuota,
  hasMinimumRole,
  resolveCloudflareWorkspaceId,
  sanitizeTenantId,
} from '../web/lib/tenancy-core.mjs';

test('tenancy-core: defaults and role hierarchy boundaries', () => {
  assert.equal(DEFAULT_OWNER_USER_ID, 'owner');
  assert.equal(DEFAULT_PERSONAL_WORKSPACE_ID, 'default');

  assert.equal(hasMinimumRole('owner', 'admin'), true);
  assert.equal(hasMinimumRole('ADMIN', 'member'), true);
  assert.equal(hasMinimumRole('member', 'member'), true);
  assert.equal(hasMinimumRole('viewer', 'member'), false);
  assert.equal(hasMinimumRole('member', 'admin'), false);
  assert.equal(hasMinimumRole('unknown', 'viewer'), false);
});

test('tenancy-core: quota evaluation respects 5h/24h limits, concurrency, and BYOK override', () => {
  const policy = { max5hTotal: 10, max24hTotal: 50, maxConcurrentRuns: 2 };

  const okRes = evaluateTenantQuota({
    usageSummary: { used5hTotal: 4, used24hTotal: 20 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 1,
  });
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.reason, 'within_quota');

  const blocked5h = evaluateTenantQuota({
    usageSummary: { used5hTotal: 10, used24hTotal: 20 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 0,
  });
  assert.equal(blocked5h.allowed, false);
  assert.equal(blocked5h.reason, 'quota_5h_exhausted');

  const blocked24h = evaluateTenantQuota({
    usageSummary: { used5hTotal: 2, used24hTotal: 50 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 0,
  });
  assert.equal(blocked24h.allowed, false);
  assert.equal(blocked24h.reason, 'quota_24h_exhausted');

  const concBlocked = evaluateTenantQuota({
    usageSummary: { used5hTotal: 0, used24hTotal: 0 },
    quotaPolicy: policy,
    hasByok: false,
    activeRunsCount: 2,
  });
  assert.equal(concBlocked.allowed, false);
  assert.equal(concBlocked.reason, 'concurrent_runs_limit');

  const byokRes = evaluateTenantQuota({
    usageSummary: { used5hTotal: 99, used24hTotal: 999 },
    quotaPolicy: policy,
    hasByok: true,
    activeRunsCount: 5,
  });
  assert.equal(byokRes.allowed, true);
  assert.equal(byokRes.reason, 'byok_bypass');
});

test('tenancy-core: tenant sanitization, workspace seal key isolation, and Cloudflare request routing', () => {
  assert.equal(sanitizeTenantId('../evil/ws'), 'evil_ws');
  assert.equal(sanitizeTenantId('  Team Alpha!  '), 'team_alpha');
  assert.equal(sanitizeTenantId('', 'fallback_ws'), 'fallback_ws');

  const keyA = deriveWorkspaceSealKeyHex('master-secret', 'ws-a');
  const keyA2 = deriveWorkspaceSealKeyHex('master-secret', 'ws-a');
  const keyB = deriveWorkspaceSealKeyHex('master-secret', 'ws-b');
  const keyOtherSecret = deriveWorkspaceSealKeyHex('other-secret', 'ws-a');
  const keyAmb1 = deriveWorkspaceSealKeyHex('c', 'a_b');
  const keyAmb2 = deriveWorkspaceSealKeyHex('b_c', 'a');
  assert.equal(keyA.length, 64);
  assert.match(keyA, /^[0-9a-f]{64}$/);
  assert.equal(keyA, keyA2);
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyOtherSecret);
  assert.notEqual(keyAmb1, keyAmb2);

  assert.equal(
    resolveCloudflareWorkspaceId({
      headers: { 'x-workspace-id': 'team-9' },
      url: 'https://worker.internal/chat?workspaceId=team-1',
    }),
    'team-9'
  );
  assert.equal(
    resolveCloudflareWorkspaceId({
      headers: new Map([['x-workspace-id', 'Team Alpha']]),
      url: 'https://worker.internal/chat',
    }),
    'team_alpha'
  );
  assert.equal(
    resolveCloudflareWorkspaceId({
      headers: {},
      url: 'https://worker.internal/chat?workspaceId=team-1',
    }),
    'team-1'
  );
  assert.equal(resolveCloudflareWorkspaceId(null), DEFAULT_PERSONAL_WORKSPACE_ID);
});
