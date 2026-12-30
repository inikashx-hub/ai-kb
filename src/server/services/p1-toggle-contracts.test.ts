import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAllowedMcpConnectors } from './chat-loop-helpers';
import { resolveSchedulerConfig } from '../../research/workspace/deploy';
import { normalizeCuratedTokenInput } from '../../research/mcp/mcp-directory';

test('filterAllowedMcpConnectors denies all connectors when __deny_all__ sentinel is present', () => {
  const connectors = [{ id: 'github' }, { id: 'notion' }];
  assert.deepEqual(filterAllowedMcpConnectors(connectors, ['__deny_all__']), []);
  assert.deepEqual(filterAllowedMcpConnectors(connectors, ['__deny_all__', '*']), []);
  assert.deepEqual(filterAllowedMcpConnectors(connectors, []).length, 2);
  assert.deepEqual(filterAllowedMcpConnectors(connectors, ['mcp:github']), [{ id: 'github' }]);
});

test('resolveSchedulerConfig handles 0/false/no/off consistently', () => {
  assert.equal(resolveSchedulerConfig({}).enabled, true);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: '1' }).enabled, true);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: '0' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'false' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'FALSE' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'no' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'off' }).enabled, false);
});

test('normalizeCuratedTokenInput rejects explicit empty enabledRoles instead of enabling both', () => {
  const rejected = normalizeCuratedTokenInput('github', {
    token: 'ghp_1234567890abcdef',
    enabledRoles: [],
  });
  assert.equal(rejected.ok, false);

  const workerOnly = normalizeCuratedTokenInput('github', {
    token: 'ghp_1234567890abcdef',
    enabledRoles: ['worker'],
  });
  assert.equal(workerOnly.ok, true);
  if (workerOnly.ok) {
    assert.deepEqual(workerOnly.enabledRoles, ['worker']);
  }

  const defaulted = normalizeCuratedTokenInput('github', {
    token: 'ghp_1234567890abcdef',
  });
  assert.equal(defaulted.ok, true);
  if (defaulted.ok) {
    assert.deepEqual(defaulted.enabledRoles, ['coordinator', 'worker']);
  }
});
