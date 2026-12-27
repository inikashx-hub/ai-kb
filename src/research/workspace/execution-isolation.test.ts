import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EGRESS_NETWORK_POLICY,
  DEFAULT_LINUX_SECCOMP_DENIED_SYSCALLS,
  DEFAULT_PERMISSION_POLICY,
  buildAllowlistedEgressEnv,
  buildSandboxedSpawnSpec,
  buildSandlockProfile,
  normalizeEgressAllowlist,
  normalizePermissionMode,
  normalizePermissionPolicy,
  redactBrokeredSecretsFromOutput,
  sanitizeSandboxEnv,
} from './execution-security.js';

test('default network policy is offline and allowlist blocks wildcards and loopback/metadata', () => {
  assert.equal(DEFAULT_EGRESS_NETWORK_POLICY, 'offline');
  assert.deepEqual(DEFAULT_PERMISSION_POLICY.egressAllowlist, []);
  const cleaned = normalizeEgressAllowlist([
    'https://api.github.com/repos',
    '*',
    'all',
    'localhost',
    '127.0.0.1',
    '169.254.169.254',
    'meta.internal',
    'registry.npmjs.org',
  ]);
  assert.deepEqual(cleaned, ['api.github.com', 'registry.npmjs.org']);
});

test('buildAllowlistedEgressEnv keeps default offline and only routes allowlisted domains via egress proxy', () => {
  const offline = buildAllowlistedEgressEnv({
    networkIsolated: true,
    allowlistedDomains: [],
    egressProxyUrl: 'http://127.0.0.1:8899',
  });
  assert.equal(offline.networkPolicy, 'offline');
  assert.equal(offline.proxyActive, false);
  assert.equal(offline.env.HTTP_PROXY, '');
  assert.equal(offline.env.AIKB_NETWORK_POLICY, 'offline');

  const allowed = buildAllowlistedEgressEnv({
    networkIsolated: true,
    allowlistedDomains: ['api.github.com'],
    egressProxyUrl: 'http://127.0.0.1:8899',
    caCertPath: '/tmp/egress-ca.pem',
  });
  assert.equal(allowed.networkPolicy, 'allowlisted_egress');
  assert.equal(allowed.proxyActive, true);
  assert.equal(allowed.env.HTTPS_PROXY, 'http://127.0.0.1:8899');
  assert.equal(allowed.env.SSL_CERT_FILE, '/tmp/egress-ca.pem');
  assert.equal(allowed.env.NODE_EXTRA_CA_CERTS, '/tmp/egress-ca.pem');
  assert.equal(allowed.env.AIKB_EGRESS_ALLOWLIST, 'api.github.com');
});

test('buildSandlockProfile defines Landlock RW/RO/denied paths and seccomp syscall denials', () => {
  const profile = buildSandlockProfile({
    worktreeDir: '/tmp/wt-1',
    existingCredPaths: ['/root/.ssh', '/root/.aws'],
    networkIsolated: true,
    allowLocalPorts: [3000],
  });
  assert.equal(profile.scheme, 'landlock_seccomp_v1');
  assert.equal(profile.networkPolicy, 'offline');
  assert.equal(profile.seccomp.noNewPrivs, true);
  assert.ok(profile.seccomp.denySyscalls.includes('ptrace'));
  assert.ok(profile.seccomp.denySyscalls.includes('bpf'));
  assert.equal(profile.seccomp.denySyscalls.length, DEFAULT_LINUX_SECCOMP_DENIED_SYSCALLS.length);
  assert.ok(profile.landlock.readWritePaths.includes('/tmp/wt-1'));
  assert.ok(profile.landlock.deniedPaths.includes('/root/.ssh'));
});

test('buildSandboxedSpawnSpec isolates bwrap and unshare namespaces offline by default', () => {
  const bwrap = buildSandboxedSpawnSpec({
    backend: 'bwrap',
    worktreeDir: '/tmp/wt-2',
    execCwd: '/tmp/wt-2',
    command: 'node',
    args: ['--test'],
    existingCredPaths: ['/root/.ssh'],
    networkIsolated: true,
  });
  assert.equal(bwrap.spawnCommand, 'bwrap');
  assert.equal(bwrap.osIsolated, true);
  assert.equal(bwrap.networkPolicy, 'offline');
  assert.ok(bwrap.spawnArgs.includes('--unshare-net'));
  assert.ok(bwrap.spawnArgs.includes('--unshare-pid'));
  assert.ok(bwrap.spawnArgs.includes('--unshare-ipc'));
  assert.ok(bwrap.spawnArgs.includes('--tmpfs'));

  const unshare = buildSandboxedSpawnSpec({
    backend: 'unshare',
    worktreeDir: '/tmp/wt-2',
    command: 'node',
    args: ['-v'],
    networkIsolated: true,
  });
  assert.equal(unshare.spawnCommand, 'unshare');
  assert.equal(unshare.osIsolated, true);
  assert.ok(unshare.spawnArgs.includes('--net'));
  assert.ok(unshare.spawnArgs.includes('--ipc'));
});

test('sanitizeSandboxEnv strips broker, cloud, vault, and API secrets and sets broker-isolated flags', () => {
  const env = sanitizeSandboxEnv({
    PATH: '/usr/bin',
    HOME: '/home/dev',
    GEMINI_API_KEY: 'AIzaTestSecret123456789012345',
    GITHUB_TOKEN: 'ghp_123456789012345678901234567890',
    AIKB_GIT_TOKEN: 'ghp_secret',
    GIT_ASKPASS: '/tmp/askpass.sh',
    SANDBOX_WORKER_SECRET: 'super-secret',
    MCP_ENCRYPTION_SECRET: 'enc-secret',
    WORKSPACE_AUTH_SECRET: 'ws-secret',
    OP_SERVICE_ACCOUNT_TOKEN: 'op-secret',
    STRIPE_ISSUING_KEY: 'sk_live_secret',
    CLOUDFLARE_API_TOKEN: 'cf-secret',
  });
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.AIKB_CREDENTIAL_BROKER_MODE, 'isolated');
  assert.equal(env.AIKB_NETWORK_POLICY, 'offline');
  for (const forbidden of [
    'GEMINI_API_KEY',
    'GITHUB_TOKEN',
    'AIKB_GIT_TOKEN',
    'GIT_ASKPASS',
    'SANDBOX_WORKER_SECRET',
    'MCP_ENCRYPTION_SECRET',
    'WORKSPACE_AUTH_SECRET',
    'OP_SERVICE_ACCOUNT_TOKEN',
    'STRIPE_ISSUING_KEY',
    'CLOUDFLARE_API_TOKEN',
  ]) {
    assert.equal(env[forbidden], undefined, `Expected ${forbidden} to be stripped`);
  }
});

test('redactBrokeredSecretsFromOutput scrubs provider tokens and exact brokered values', () => {
  const raw = [
    'fatal: failed with ghp_123456789012345678901234567890abcd',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc',
    'custom=mySuperCustomToken99',
  ].join('\n');
  const scrubbed = redactBrokeredSecretsFromOutput(raw, ['mySuperCustomToken99']);
  assert.ok(!scrubbed.includes('ghp_123456789012345678901234567890abcd'));
  assert.ok(!scrubbed.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc'));
  assert.ok(!scrubbed.includes('mySuperCustomToken99'));
  assert.ok(scrubbed.includes('[REDACTED_BROKER_SECRET]'));
  assert.ok(scrubbed.includes('[REDACTED_SECRET]'));
});

test('normalizePermissionPolicy never allows bypass modes and preserves egressAllowlist', () => {
  assert.equal(normalizePermissionMode('bypassPermissions'), 'manual');
  assert.equal(normalizePermissionMode('yolo'), 'manual');
  const pol = normalizePermissionPolicy({
    mode: 'auto',
    egressAllowlist: ['api.github.com', 'localhost'],
    preferMicroVm: false,
  });
  assert.equal(pol.mode, 'auto');
  assert.deepEqual(pol.egressAllowlist, ['api.github.com']);
  assert.equal(pol.preferMicroVm, false);
});

test('upsertCodeSlotConnector opportunistically syncs connector tokens to the credential broker', async () => {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const { createCodingSessionManager } = await import('../../../server-coding.mjs');

  const tmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'aikb-broker-sync-'));
  const rpcCalls: Array<{ method: string; params: any }> = [];
  const fakeBroker = {
    async rpc(method: string, params: any) {
      rpcCalls.push({ method, params });
      if (method === 'coding.syncConnectorToken') {
        return { ok: true, handle: 'cap_code_test_123' };
      }
      return { ok: false };
    },
  };

  const mgr = createCodingSessionManager({
    dataDir: tmpDir,
    credentialBroker: fakeBroker,
  });
  try {
    const fakeToken = ['ghp_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join('');
    const saved = await mgr.upsertCodeSlotConnector({
      workspaceId: 'ws_sync',
      slotId: 'github',
      input: {
        provider: 'github',
        label: 'GitHub',
        repoSlug: 'acme/demo',
        token: fakeToken,
      },
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.connector.brokered, true);
    assert.equal(saved.connector.hasToken, true);
    assert.equal(saved.connector.token, undefined);
    assert.equal(saved.connector.brokerHandle, undefined);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].method, 'coding.syncConnectorToken');
    assert.equal(rpcCalls[0].params.slotId, 'github');
    assert.equal(rpcCalls[0].params.token, fakeToken);
  } finally {
    mgr.dispose();
    fsMod.rmSync(tmpDir, { recursive: true, force: true });
  }
});
