import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import { createMicroVmWorkerAdapter } from '../server-microvm-worker.mjs';
import { createSandboxWorkerApp } from '../bin/sandbox-worker.mjs';
import { createCooldownTracker } from '../web/lib/gemini-cascade-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';

test('server-sandbox (Crab): read-only ops, identical-content writes, and scratch files elide epoch bumps & tar.gz rebuilds while preserving restore parity', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-crab-sbx-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
    allowUnisolatedDev: true,
  });
  t.after(() => runtime.dispose());

  await runtime.ensureWorkspace('crabws');
  const ep0 = runtime.getWorkspaceStateEpoch('crabws');
  assert.equal(ep0.ok, true);
  const startEpoch = ep0.stateEpoch;

  // Read-only exec & file listing must NOT bump stateEpoch
  const ls0 = await runtime.exec('crabws', 'ls', ['.']);
  assert.equal(ls0.ok, true);
  assert.equal(ls0.mutated, false);
  const list0 = await runtime.listFiles('crabws');
  assert.equal(list0.ok, true);
  assert.equal(runtime.getWorkspaceStateEpoch('crabws').stateEpoch, startEpoch);

  // Clean snapshot on unmodified workspace -> once initial snapshot taken, subsequent clean snapshots elide
  const snapInit = await runtime.snapshot('crabws');
  assert.equal(snapInit.ok, true);
  const snapElided = await runtime.snapshot('crabws');
  assert.equal(snapElided.ok, true);
  assert.equal(snapElided.elided, true);

  // Write real file -> mutates epoch and forces real snapshot commit
  const wr1 = await runtime.writeFile('crabws', 'src/main.txt', 'hello crab v1\n');
  assert.equal(wr1.ok, true);
  assert.equal(wr1.noopWrite, false);
  const ep1 = runtime.getWorkspaceStateEpoch('crabws');
  assert.equal(ep1.stateEpoch, startEpoch + 1);

  const snapCommit = await runtime.snapshot('crabws');
  assert.equal(snapCommit.ok, true);
  assert.equal(snapCommit.elided, false);

  // Identical-byte rewrite -> no-op, epoch stays ep1, snapshot elides
  const wrNoop = await runtime.writeFile('crabws', 'src/main.txt', 'hello crab v1\n');
  assert.equal(wrNoop.ok, true);
  assert.equal(wrNoop.noopWrite, true);
  assert.equal(runtime.getWorkspaceStateEpoch('crabws').stateEpoch, ep1.stateEpoch);
  const snapAfterNoop = await runtime.snapshot('crabws');
  assert.equal(snapAfterNoop.ok, true);
  assert.equal(snapAfterNoop.elided, true);

  // Scratch file in .tmp/ during Python run -> read-only computation with zero recovery mutation -> elides epoch bump!
  const pyNoop = await runtime.runCode('crabws', 'python', {
    code: [
      'import os',
      'with open(".tmp/scratch.txt", "w") as f: f.write("ignore-me")',
      'with open("src/main.txt", "r") as f: print(f.read().strip())',
    ].join('\n'),
  });
  assert.equal(pyNoop.ok, true);
  assert.equal(pyNoop.mutated, false);
  assert.match(pyNoop.stdout, /hello crab v1/);
  assert.equal(runtime.getWorkspaceStateEpoch('crabws').stateEpoch, ep1.stateEpoch);

  // Delta computation and restore onto a separate sandbox instance
  const delta = await runtime.computeWorkspaceDelta('crabws', { sinceEpoch: startEpoch });
  assert.equal(delta.ok, true);
  assert.equal(delta.mode, 'delta');
  assert.ok(delta.upserts.some(u => u.path === 'src/main.txt'));

  const targetRuntime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'target-ws'),
    snapshotsDir: path.join(tmpRoot, 'target-snaps'),
    allowUnisolatedDev: true,
  });
  t.after(() => targetRuntime.dispose());
  const applied = await targetRuntime.applyWorkspaceDelta('crabws', delta);
  assert.equal(applied.ok, true);
  assert.equal(applied.upsertsCount, 1);
  const readTarget = await targetRuntime.readFile('crabws', 'src/main.txt');
  assert.equal(readTarget.ok, true);
  assert.equal(readTarget.content, 'hello crab v1\n');

  // Path traversal in delta must fail closed
  const badDelta = await targetRuntime.applyWorkspaceDelta('crabws', {
    targetEpoch: 99,
    upserts: [{ path: '../escape.txt', contentB64: Buffer.from('bad').toString('base64') }],
    deletes: [],
  });
  assert.equal(badDelta.ok, false);
  assert.equal(badDelta.blocked, true);

  const elisionStats = runtime.getCheckpointElisionStats('crabws');
  assert.ok(elisionStats.elidedSnapshots >= 2);
});

test('microVM worker (Crab): negotiates none/delta/full sync modes and skips base64 archives on clean/read-only turns', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-crab-mvm-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const prevDevOptIn = process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX;
  process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX = '1';
  t.after(() => {
    if (prevDevOptIn === undefined) delete process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX;
    else process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX = prevDevOptIn;
  });

  const workerAppInfo = createSandboxWorkerApp({
    workerSecret: 'crab-secret-token',
    baseDir: path.join(tmpRoot, 'worker-ws'),
    snapshotsDir: path.join(tmpRoot, 'worker-snaps'),
    driver: 'docker_gvisor',
  });
  t.after(() => workerAppInfo.sandboxRuntime.dispose());

  const workerServer = http.createServer((req, res) => workerAppInfo.app(req, res));
  await new Promise(resolve => workerServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => workerServer.close(resolve)));
  const port = workerServer.address().port;
  const workerUrl = `http://127.0.0.1:${port}`;

  const hostSandbox = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'host-ws'),
    snapshotsDir: path.join(tmpRoot, 'host-snaps'),
    allowUnisolatedDev: true,
  });
  t.after(() => hostSandbox.dispose());

  const adapter = createMicroVmWorkerAdapter({
    workerUrl,
    workerSecret: 'crab-secret-token',
    sandboxRuntimeFallback: hostSandbox,
  });

  // Turn 1: initial empty workspace read-only vm_list_files -> zero archive traffic in either direction
  const ls1 = await adapter.executeVmTool('vm_list_files', {}, { workspaceId: 'ws-crab' });
  assert.equal(ls1.ok, true);
  assert.equal(ls1.outboundSyncMode, 'none');
  assert.equal(ls1.inboundSyncMode, 'none');
  assert.equal(ls1.checkpointElided, true);

  // Turn 2: vm_write_file mutates inside worker -> worker sends delta back to host (no full tar.gz)
  const wr2 = await adapter.executeVmTool(
    'vm_write_file',
    { path: 'notes.txt', content: 'written-on-turn-2' },
    { workspaceId: 'ws-crab', overlapHostSync: false }
  );
  assert.equal(wr2.ok, true);
  assert.equal(wr2.outboundSyncMode, 'none');
  assert.equal(wr2.inboundSyncMode, 'delta');
  assert.equal(wr2.checkpointElided, false);

  // Turn 3: host mutates a file out-of-band -> next microVM read-only turn pushes compact host delta -> worker
  await hostSandbox.writeFile('ws-crab', 'host-note.txt', 'from-host-delta');
  const read3 = await adapter.executeVmTool('vm_read_file', { path: 'host-note.txt' }, { workspaceId: 'ws-crab' });
  assert.equal(read3.ok, true);
  assert.equal(read3.content, 'from-host-delta');
  assert.equal(read3.outboundSyncMode, 'delta');
  assert.equal(read3.inboundSyncMode, 'none');
  assert.equal(read3.checkpointElided, true);

  // Turn 4: pure compute Python run reads notes.txt & host-note.txt without mutating -> elided in both directions!
  const py4 = await adapter.runCode('ws-crab', 'python', {
    code: 'print(open("notes.txt").read() + "|" + open("host-note.txt").read())',
  });
  assert.equal(py4.ok, true);
  assert.match(py4.stdout, /written-on-turn-2\|from-host-delta/);
  assert.equal(py4.outboundSyncMode, 'none');
  assert.equal(py4.inboundSyncMode, 'none');
  assert.equal(py4.checkpointElided, true);

  await adapter.flushPendingSync('ws-crab');
  const readOnHost = await hostSandbox.readFile('ws-crab', 'notes.txt');
  assert.equal(readOnHost.ok, true);
  assert.equal(readOnHost.content, 'written-on-turn-2');

  const syncStats = adapter.getSyncStats();
  assert.equal(syncStats.totalCalls, 4);
  assert.ok(syncStats.outboundElided >= 3);
  assert.equal(syncStats.outboundDeltas, 1);
  assert.ok(syncStats.inboundElided >= 3);
  assert.equal(syncStats.inboundDeltas, 1);
  assert.equal(syncStats.outboundFullSnapshots, 0);
  assert.equal(syncStats.inboundFullSnapshots, 0);
});

test('managed-agent-harness (Crab): elides clean turn checkpoints (>=75%) and overlaps mutating sync with LLM wait time', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-crab-loop-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
    allowUnisolatedDev: true,
  });
  t.after(() => runtime.dispose());
  await runtime.ensureWorkspace('loopws');
  await runtime.writeFile('loopws', 'readme.txt', 'workspace ready');

  const tracker = createCooldownTracker();
  const checkpoints = [];
  const syncCalls = [];
  let roundCounter = 0;

  const result = await runManagedToolLoop({
    keys: ['AIzaCrabTestKey'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: [],
    cooldownTracker: tracker,
    workspaceId: 'loopws',
    contents: [{ role: 'user', parts: [{ text: 'Inspect files, write output.txt once, then verify' }] }],
    maxRounds: 8,
    resolveWorkspaceStateEpoch: ({ refresh }) => runtime.getWorkspaceStateEpoch('loopws', { refresh }),
    onWorkspaceDeltaSync: async ({ round }) => {
      await new Promise(r => setTimeout(r, 45));
      const snap = await runtime.snapshot('loopws', { reason: 'crab_test', round });
      syncCalls.push({ round, elided: snap.elided });
      return snap;
    },
    onRoundCheckpoint: cp => checkpoints.push(cp),
    generateRound: async ({ round }) => {
      roundCounter += 1;
      // Simulate LLM inference wait (>45ms after round 2 so overlapped sync completes during LLM wait)
      if (round >= 3) {
        await new Promise(r => setTimeout(r, 70));
      }
      if (round === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_list_files', args: {} } }] },
          functionCalls: [{ id: 'c1', name: 'vm_list_files', args: {} }],
          text: '',
        };
      }
      if (round === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_read_file', args: { path: 'readme.txt' } } }] },
          functionCalls: [{ id: 'c2', name: 'vm_read_file', args: { path: 'readme.txt' } }],
          text: '',
        };
      }
      if (round === 2) {
        // Mutating turn -> schedules overlapped sync that finishes while round 3 generateRound waits
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_write_file', args: { path: 'output.txt', content: 'done-1' } } }] },
          functionCalls: [{ id: 'c3', name: 'vm_write_file', args: { path: 'output.txt', content: 'done-1' } }],
          text: '',
        };
      }
      if (round === 3) {
        // Writing exact same bytes again -> semantic no-op -> elided!
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_write_file', args: { path: 'output.txt', content: 'done-1' } } }] },
          functionCalls: [{ id: 'c4', name: 'vm_write_file', args: { path: 'output.txt', content: 'done-1' } }],
          text: '',
        };
      }
      if (round === 4) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_read_file', args: { path: 'output.txt' } } }] },
          functionCalls: [{ id: 'c5', name: 'vm_read_file', args: { path: 'output.txt' } }],
          text: '',
        };
      }
      return { functionCalls: [], text: 'All checks finished.' };
    },
    executeCallBatch: async ({ calls }) => {
      const fc = calls[0];
      if (fc.name === 'vm_list_files') {
        const res = await runtime.listFiles('loopws');
        return { paused: false, responseParts: [{ functionResponse: { name: fc.name, response: { result: res } } }] };
      }
      if (fc.name === 'vm_read_file') {
        const res = await runtime.readFile('loopws', fc.args.path);
        return { paused: false, responseParts: [{ functionResponse: { name: fc.name, response: { result: res } } }] };
      }
      if (fc.name === 'vm_write_file') {
        const res = await runtime.writeFile('loopws', fc.args.path, fc.args.content);
        return { paused: false, responseParts: [{ functionResponse: { name: fc.name, response: { result: res } } }] };
      }
      return { paused: false, responseParts: [] };
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.text, 'All checks finished.');
  assert.equal(roundCounter, 6);
  assert.equal(checkpoints.length, 5);
  assert.equal(checkpoints[0].checkpointElision.elideWorkspaceSnapshot, true);
  assert.equal(checkpoints[1].checkpointElision.elideWorkspaceSnapshot, true);
  assert.equal(checkpoints[2].checkpointElision.elideWorkspaceSnapshot, false);
  assert.equal(checkpoints[3].checkpointElision.elideWorkspaceSnapshot, true);
  assert.equal(checkpoints[3].checkpointElision.reason, 'noop_os_state_unchanged');
  assert.equal(checkpoints[4].checkpointElision.elideWorkspaceSnapshot, true);

  // Only 1 workspace snapshot sync executed across 5 tool turns (80% elided >= 75%)
  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].round, 3);
  assert.equal(result.checkpointElisionStats.totalTurns, 5);
  assert.equal(result.checkpointElisionStats.elidedWorkspaceCheckpoints, 4);
  assert.equal(result.checkpointElisionStats.committedWorkspaceCheckpoints, 1);
  assert.ok(result.checkpointElisionStats.elisionRate >= 0.75);
  assert.ok(result.checkpointElisionStats.scheduler.overlapWaitSavedMs > 0);
});
