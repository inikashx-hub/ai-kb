import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

import {
  createSandboxWorkerApp,
  resolveSandboxWorkerAllowUnisolatedDev,
  startSandboxWorkerServer,
} from '../bin/sandbox-worker.mjs';
import { createMicroVmWorkerAdapter } from '../server-microvm-worker.mjs';
import {
  ROUTINE_BACKOFF_BASE_MS,
  ROUTINE_BACKOFF_MAX_MS,
  ROUTINE_ERROR_PAUSE_THRESHOLD,
  ROUTINE_MISSING_KEY_RETRY_MS,
  computeRoutineFailureBackoffMs,
  computeRoutineFailureSchedule,
  countConsecutiveFailedRoutineRuns,
  shouldSkipOverlappingRoutineRun,
} from '../web/lib/routine-resilience.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';

test('resolveSandboxWorkerAllowUnisolatedDev aligns with compose env vars and fails closed', () => {
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'production', AIKB_ALLOW_UNISOLATED_DEV_SANDBOX: '1' }), false);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development', AIKB_STRICT_SANDBOX: '1', AIKB_ALLOW_UNISOLATED_DEV: '1' }), false);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development', AIKB_ALLOW_UNISOLATED_DEV: '0' }), false);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development', AIKB_ALLOW_UNISOLATED_DEV: '1' }), true);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development', AIKB_ALLOW_UNISOLATED_DEV_SANDBOX: '1' }), true);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development', AIKB_ALLOW_UNISOLATED_DEV_SANDBOX: '0', AIKB_ALLOW_UNISOLATED_DEV: '1' }), false);
  assert.equal(resolveSandboxWorkerAllowUnisolatedDev({ NODE_ENV: 'development' }), false);
});

test('sandbox-worker /healthz and WS upgrade fail closed with 503 when production secret is empty', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sbx-prod-'));
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const srvInfo = startSandboxWorkerServer({
    workerSecret: '',
    port: 0,
    host: '127.0.0.1',
    baseDir: path.join(tmpRoot, 'ws'),
    snapshotsDir: path.join(tmpRoot, 'snaps'),
  });
  t.after(() => srvInfo.close());

  await new Promise(resolve => {
    if (srvInfo.server.listening) resolve();
    else srvInfo.server.once('listening', resolve);
  });
  const port = srvInfo.server.address().port;

  const healthResp = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(healthResp.status, 503);
  const healthJson = await healthResp.json();
  assert.equal(healthJson.ok, false);
  assert.equal(healthJson.authConfigured, false);
  assert.equal(healthJson.authReady, false);
  assert.equal(healthJson.microVmWorkerAvailable, false);

  const runResp = await fetch(`http://127.0.0.1:${port}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'python', code: 'print(1)' }),
  });
  assert.equal(runResp.status, 503);

  // Raw WS upgrade must fail closed with 503 instead of bypassing auth
  const upgradeHead = await new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(
        `GET /browser/cdp/ws/fake_token HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = '';
    sock.on('data', chunk => {
      buf += chunk.toString('utf8');
      sock.destroy();
      resolve(buf);
    });
    sock.on('error', err => {
      if (buf) resolve(buf);
      else reject(err);
    });
  });
  assert.match(upgradeHead, /^HTTP\/1\.1 503 Service Unavailable/);
});

test('createSandboxWorkerApp reads AIKB_SANDBOX_WORKSPACES_DIR and rejects bad bearer', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sbx-dir-'));
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const info = createSandboxWorkerApp({
    workerSecret: 'secret-123',
    baseDir: path.join(tmpRoot, 'custom-ws'),
    snapshotsDir: path.join(tmpRoot, 'custom-snaps'),
    allowUnisolatedDev: true,
  });
  t.after(() => info.sandboxRuntime.dispose());
  const srv = http.createServer(info.app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => srv.close(r)));
  const port = srv.address().port;

  const badAuth = await fetch(`http://127.0.0.1:${port}/network-policy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
    body: JSON.stringify({ workspaceId: 'default', networkPolicy: 'offline' }),
  });
  assert.equal(badAuth.status, 401);

  const okHealth = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(okHealth.status, 200);
  const hj = await okHealth.json();
  assert.equal(hj.authConfigured, true);
  assert.equal(hj.ok, true);
});

test('MicroVM adapter circuit breaker opens on failure, auto-recovers with backoff, and invalidates epoch on apply error', async () => {
  let fakeNow = 1_000_000;
  let healthCalls = 0;
  let mode = 'down';
  const fetchImpl = async url => {
    if (String(url).endsWith('/healthz')) {
      healthCalls += 1;
      if (mode === 'down') {
        throw new Error('ECONNREFUSED');
      }
      return new Response(JSON.stringify({ ok: true, driver: 'gvisor', isolationTier: 'microvm_gvisor' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (String(url).endsWith('/run')) {
      if (mode === 'bad_delta') {
        return new Response(JSON.stringify({
          ok: true,
          stdout: 'hi',
          syncMode: 'delta',
          stateEpoch: 99,
          manifestHash: 'hash-99',
          delta: { mode: 'delta', files: [] },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error('socket hang up');
    }
    throw new Error(`unexpected ${url}`);
  };

  let applyFail = true;
  const fallback = {
    getWorkspaceStateEpoch: () => ({ stateEpoch: 1, manifestHash: 'hash-1', fileCount: 1 }),
    getWorkspaceTaintStatus: () => ({ workspaceTainted: false }),
    computeWorkspaceDelta: () => ({ mode: 'none', targetEpoch: 1, targetManifestHash: 'hash-1' }),
    snapshot: async () => ({ ok: true }),
    getSnapshotArchiveBytes: () => null,
    applyWorkspaceDelta: async () => {
      if (applyFail) throw new Error('corrupt delta');
    },
  };

  const adapter = createMicroVmWorkerAdapter({
    workerUrl: 'http://sandbox-worker:4100',
    workerSecret: 'tok',
    sandboxRuntimeFallback: fallback,
    fetchImpl,
    reprobeBaseMs: 5_000,
    reprobeMaxMs: 20_000,
    failureThreshold: 2,
    nowFn: () => fakeNow,
  });

  assert.equal(adapter.isConfigured(), true);
  assert.equal(adapter.isAvailable(), true);

  // Deduplicated concurrent health probe opens circuit immediately on failure
  const [p1, p2] = await Promise.all([adapter.probeHealth(), adapter.probeHealth()]);
  assert.equal(p1.ok, false);
  assert.equal(p2.ok, false);
  assert.equal(healthCalls, 1);
  assert.equal(adapter.isAvailable(), false);
  assert.equal(adapter.getIsolationStatus().circuitState, 'open');

  // Before backoff window expires, maybeAutoRecover skips probe
  assert.equal(adapter.maybeAutoRecover(), null);
  assert.equal(healthCalls, 1);

  // Advance past backoff and bring worker back up -> auto-recovers
  fakeNow += 6_000;
  mode = 'healthy';
  const rec = await adapter.maybeAutoRecover();
  assert.equal(rec?.ok, true);
  assert.equal(adapter.isAvailable(), true);
  assert.equal(adapter.getIsolationStatus().circuitState, 'closed');
  assert.equal(adapter.getIsolationStatus().consecutiveFailures, 0);

  // Inbound delta apply failure surfaces syncApplyError and increments syncErrors
  mode = 'bad_delta';
  const runOut = await adapter.runCode('ws1', 'python', { code: 'print(1)' });
  assert.match(runOut.syncApplyError || '', /corrupt delta/);
  assert.equal(adapter.getSyncStats().syncErrors, 1);

  // 2 consecutive transport failures trip circuit breaker open
  mode = 'down';
  await assert.rejects(() => adapter.runCode('ws1', 'python', { code: '1' }));
  assert.equal(adapter.isAvailable(), true); // threshold is 2
  await assert.rejects(() => adapter.runCode('ws1', 'python', { code: '1' }));
  assert.equal(adapter.isAvailable(), false);
  assert.equal(adapter.getIsolationStatus().circuitState, 'open');
  applyFail = false;
});

test('routine resilience helpers enforce backoff, error pause, and overlap guarding', () => {
  assert.equal(
    countConsecutiveFailedRoutineRuns([
      { status: 'running' },
      { status: 'failed' },
      { status: 'error' },
      { status: 'completed' },
      { status: 'failed' },
    ]),
    2
  );

  assert.equal(computeRoutineFailureBackoffMs(1), ROUTINE_BACKOFF_BASE_MS);
  assert.equal(computeRoutineFailureBackoffMs(2), ROUTINE_BACKOFF_BASE_MS * 2);
  assert.equal(computeRoutineFailureBackoffMs(20), ROUTINE_BACKOFF_MAX_MS);

  const nowMs = 10_000_000;
  const pausedPlan = computeRoutineFailureSchedule({
    runs: Array.from({ length: ROUTINE_ERROR_PAUSE_THRESHOLD }, () => ({ status: 'failed' })),
    normalNextRunMs: nowMs + 60_000,
    nowMs,
  });
  assert.equal(pausedPlan.paused, true);
  assert.equal(pausedPlan.lastStatus, 'error_paused');
  assert.ok(pausedPlan.nextRunMs >= nowMs + pausedPlan.backoffMs);

  // Overlap guard skips recent running scheduled run, allows manual trigger and stale run
  const recentRunning = [{ runId: 'r1', status: 'running', startedAtMs: nowMs - 30_000 }];
  assert.equal(
    shouldSkipOverlappingRoutineRun({ recentRuns: recentRunning, triggerSource: 'scheduler', nowMs }).skip,
    true
  );
  assert.equal(
    shouldSkipOverlappingRoutineRun({ recentRuns: recentRunning, triggerSource: 'alarm', nowMs }).skip,
    true
  );
  assert.equal(
    shouldSkipOverlappingRoutineRun({ recentRuns: recentRunning, triggerSource: 'manual', nowMs }).skip,
    false
  );
  const staleRunning = [{ runId: 'r1', status: 'running', startedAtMs: nowMs - 20 * 60_000 }];
  assert.equal(
    shouldSkipOverlappingRoutineRun({ recentRuns: staleRunning, triggerSource: 'scheduler', nowMs }).skip,
    false
  );
});

test('server-edge defers missing_key routines, isolates thrown dispatch errors, and exposes scheduler telemetry', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-edge-proact-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  let shouldHaveKeys = false;
  const edge = createLocalEdgeRouter({
    dbPath: path.join(tmpRoot, 'edge.sqlite'),
    startScheduler: false,
    hasGeminiKeys: () => shouldHaveKeys,
    getGeminiKeys: () => (shouldHaveKeys ? ['fake-key-for-unit-test'] : []),
    dispatchBackgroundTurn: async () => {
      throw new Error('simulated upstream boom');
    },
  });
  t.after(() => edge.close());

  const now = Date.now();
  edge.db.prepare(`
    INSERT INTO routines (
      id, title, enabled, schedule_kind, schedule_value, timezone_offset_min,
      goal_prompt, topic_scope, target_role, allowed_connectors_json, notify_mode,
      event_source_json, webhook_secret, last_run_at, next_run_ms, last_job_id, last_status, updated_at
    ) VALUES (?, ?, 1, 'interval', '5', 0, 'Check health', '', 'worker', '[]', 'always', '{}', '', '', ?, '', '', ?)
  `).run('rtn-test-1', 'Health Check', now - 1000, new Date(now).toISOString());

  // 1. Missing key defers next_run_ms instead of leaving it in the past (preventing 50ms spin loop)
  const miss = await edge.triggerRoutineById('rtn-test-1', 'scheduler');
  assert.equal(miss.missingKey, true);
  assert.ok(miss.nextRunMs >= now + ROUTINE_MISSING_KEY_RETRY_MS - 1000);
  const afterMiss = edge.db.prepare('SELECT last_status, next_run_ms FROM routines WHERE id = ?').get('rtn-test-1');
  assert.equal(afterMiss.last_status, 'missing_key');
  assert.ok(afterMiss.next_run_ms >= now + ROUTINE_MISSING_KEY_RETRY_MS - 1000);

  // 2. Thrown dispatch settles run as failed and applies exponential backoff
  shouldHaveKeys = true;
  const failOut = await edge.triggerRoutineById('rtn-test-1', 'scheduler');
  assert.equal(failOut.ok, false);
  assert.equal(failOut.lastStatus, 'error');
  assert.equal(failOut.consecutiveFailures, 1);
  assert.ok(failOut.nextRunMs >= now + ROUTINE_BACKOFF_BASE_MS - 1000);
  const runs = edge.listRoutineRuns('rtn-test-1', 5);
  assert.equal(runs[0]?.status, 'failed');

  // 3. Scheduler status includes new resilience fields
  const wakeRes = await edge.runSchedulerCadencePassAsync(now, { reason: 'unit_test' });
  assert.equal(wakeRes.ok, true);
  const status = edge.getWorkflowSchedulerStatus();
  assert.equal(typeof status.lastSchedulerError, 'string');
  assert.equal(typeof status.consecutiveSchedulerErrors, 'number');
  assert.equal(typeof status.skippedOverlapCount, 'number');
  assert.equal(typeof status.routineFailureCount, 'number');
});
