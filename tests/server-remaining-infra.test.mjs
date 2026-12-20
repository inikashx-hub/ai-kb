import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTenantObjectStore } from '../server-object-store.mjs';
import { createDistributedCoordinator } from '../server-redis.mjs';
import { getOnePasswordStatus, listOnePasswordItems } from '../server-onepassword.mjs';
import { createMicroVmWorkerAdapter } from '../server-microvm-worker.mjs';
import { createOrchestrationService } from '../server-orchestrator.mjs';

test('server-object-store supports local disk put/get/delete and sanitizes object keys', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-objstore-test-'));
  try {
    const store = createTenantObjectStore({ env: {}, dataDir: tmpDir });
    assert.equal(store.mode, 'local_disk');

    const put = await store.putObject('ws/../alpha', 'docs', '../report.json', JSON.stringify({ ok: true }), 'application/json');
    assert.equal(put.ok, true);
    assert.doesNotMatch(put.key, /\.\./);

    const got = await store.getObject('ws/../alpha', 'docs', '../report.json');
    assert.equal(got.ok, true);
    assert.equal(got.contentType, 'application/json');
    assert.deepEqual(JSON.parse(got.bytes.toString('utf8')), { ok: true });

    await store.deleteObject('ws/../alpha', 'docs', '../report.json');
    const missing = await store.getObject('ws/../alpha', 'docs', '../report.json');
    assert.equal(missing, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server-redis in-memory coordinator supports KV, consumeKey, pub/sub, locks, and local RPC', async () => {
  const coord = createDistributedCoordinator({ redisUrl: '' });
  try {
    assert.equal(coord.mode, 'memory');
    assert.equal(coord.isRemoteEnabled(), false);

    await coord.setEx('k1', { hello: 'world' }, 60);
    assert.deepEqual(JSON.parse(await coord.get('k1')), { hello: 'world' });
    assert.equal(await coord.consumeKey('k1'), JSON.stringify({ hello: 'world' }));
    assert.equal(await coord.get('k1'), null);

    await coord.setEx('k2', 'v2', 60);
    assert.equal(await coord.del('k2'), 1);
    assert.equal(await coord.del('k2'), 0);

    const seen = [];
    const unsub = coord.subscribe('events', msg => seen.push(msg));
    assert.equal(await coord.publish('events', { id: 1 }), 1);
    unsub();
    assert.equal(await coord.publish('events', { id: 2 }), 0);
    assert.deepEqual(seen, [{ id: 1 }]);

    const lockA = await coord.acquireLock('job-1', 5000);
    assert.equal(lockA.acquired, true);
    const lockB = await coord.acquireLock('job-1', 5000);
    assert.equal(lockB.acquired, false);
    await lockA.release();
    const lockC = await coord.acquireLock('job-1', 5000);
    assert.equal(lockC.acquired, true);
    await lockC.release();

    coord.registerReplicaRpcHandler(async msg => ({ echoed: msg }));
    assert.deepEqual(await coord.requestReplicaRpc(coord.replicaId, 'ping'), { echoed: 'ping' });
    await assert.rejects(
      () => coord.requestReplicaRpc('other-replica', 'ping'),
      /not clustered/i
    );
  } finally {
    await coord.close();
  }
});

test('server-onepassword reports configuration modes accurately and fails closed when unconfigured', async () => {
  assert.deepEqual(getOnePasswordStatus({}), {
    configured: false,
    mode: 'unconfigured',
    serviceAccountConfigured: false,
    connectConfigured: false,
  });
  assert.equal(
    getOnePasswordStatus({ OP_CONNECT_HOST: 'https://op.internal', OP_CONNECT_TOKEN: 'tok' }).mode,
    'connect'
  );
  assert.equal(
    getOnePasswordStatus({ OP_SERVICE_ACCOUNT_TOKEN: 'ops_token' }).mode,
    'sdk'
  );

  const res = await listOnePasswordItems({ env: {} });
  assert.equal(res.configured, false);
  assert.deepEqual(res.items, []);
});

test('server-microvm-worker tracks availability and health probe transitions', async () => {
  const unset = createMicroVmWorkerAdapter({ workerUrl: '' });
  assert.equal(unset.isAvailable(), false);
  assert.equal((await unset.probeHealth()).ok, false);
  assert.equal(unset.getIsolationStatus().microVmWorkerAvailable, false);

  let failNext = false;
  const adapter = createMicroVmWorkerAdapter({
    workerUrl: 'https://worker.internal/',
    workerSecret: 'secret-token',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://worker.internal/healthz');
      assert.equal(init.headers.Authorization, 'Bearer secret-token');
      if (failNext) return { ok: false, status: 503, json: async () => ({ error: 'unhealthy' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, driver: 'gvisor', isolationTier: 'microvm' }) };
    },
  });

  const ok = await adapter.probeHealth();
  assert.equal(ok.ok, true);
  assert.equal(adapter.isAvailable(), true);
  assert.equal(adapter.getIsolationStatus().microVmDriver, 'gvisor');

  failNext = true;
  const bad = await adapter.probeHealth();
  assert.equal(bad.ok, false);
  assert.equal(adapter.isAvailable(), false);
  assert.equal(adapter.getIsolationStatus().probeError, 'unhealthy');
});

test('server-orchestrator registers expected routes and rejects invalid runId on read endpoints', async () => {
  const routes = new Map();
  const mockApp = {
    get: (p, h) => routes.set(`GET ${p}`, h),
    post: (p, h) => routes.set(`POST ${p}`, h),
    put: (p, h) => routes.set(`PUT ${p}`, h),
    patch: (p, h) => routes.set(`PATCH ${p}`, h),
    delete: (p, h) => routes.set(`DELETE ${p}`, h),
  };

  const svc = createOrchestrationService({
    getServerJobStore: () => ({}),
    getServerRunStore: () => ({}),
    getLocalEdge: () => null,
    getCoordinator: () => null,
    getMcpRegistryForWorkspaceAsync: async () => null,
    getGeminiApiKeys: () => [],
    resolveEffectiveGeminiKeysForWorkspace: async () => [],
    enforceTenantQuotaForRequest: async () => ({ ok: true }),
    resolveExpressTenantAuth: async () => ({ ok: true, workspaceId: 'personal', role: 'owner' }),
    verifyExpressSameOrigin: () => ({ ok: true }),
    extractTransientWorkspaceTokens: () => ({}),
    resolveActiveDomainPack: () => null,
    resolveActiveDomainPackAsync: async () => null,
    resolveRequestDomainPackAsync: async () => null,
    resolveMergedWorkspaceTokens: async () => ({}),
    parseChatRequestParams: () => ({}),
    parseSynthesizeRequestParams: () => ({}),
    runServerChatCascade: async () => ({}),
    runServerSynthesizeCascade: async () => ({}),
    resumeServerChatAfterApproval: async () => ({}),
    formatGeminiError: err => String(err?.message || err),
  });

  svc.mountOrchestrationRoutes(mockApp);
  assert.equal(typeof svc.startBackgroundJob, 'function');
  assert.equal(typeof svc.launchResumedBackgroundJob, 'function');
  assert.equal(typeof svc.reapStaleAndRecoverOnBoot, 'function');
  assert.ok(routes.has('GET /api/runs/:runId/rac-lineage'));

  let statusCode = 200;
  let body = null;
  const mockRes = {
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; },
  };
  await routes.get('GET /api/runs/:runId/rac-lineage')({ params: { runId: '../bad' } }, mockRes);
  assert.equal(statusCode, 400);
  assert.equal(body.error, 'Invalid runId');
});
