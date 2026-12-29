import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeManifestPath,
  isEphemeralWorkspacePath,
  isRecoveryRelevantWorkspacePath,
  computeManifestFingerprint,
  diffWorkspaceManifests,
  classifySandboxOperationSemantics,
  selectMicroVmSyncMode,
  evaluateTurnCheckpointElision,
  createTurnCheckpointElisionTracker,
  createOverlappedSyncScheduler,
  type WorkspaceFileManifestEntry,
} from './checkpoint-elision.js';

function entry(
  path: string,
  sha256: string,
  size = 100,
  mtimeMs = 1000,
  mode = 0o644
): WorkspaceFileManifestEntry {
  return { path, sha256, size, mtimeMs, mode };
}

test('normalizeManifestPath and ephemeral path filters reject traversal and scratch files', () => {
  assert.equal(normalizeManifestPath('./src/app.ts'), 'src/app.ts');
  assert.equal(normalizeManifestPath('src\\lib\\util.ts'), 'src/lib/util.ts');
  assert.equal(normalizeManifestPath('../secret.txt'), '');
  assert.equal(normalizeManifestPath('/etc/passwd'), '');
  assert.equal(normalizeManifestPath('.env'), '');
  assert.equal(normalizeManifestPath('src/foo\x00bar.ts'), '');

  assert.equal(isEphemeralWorkspacePath('__pycache__/mod.cpython-312.pyc'), true);
  assert.equal(isEphemeralWorkspacePath('src/cache.tmp'), true);
  assert.equal(isEphemeralWorkspacePath('.cache/data.json'), true);
  assert.equal(isEphemeralWorkspacePath('src/index.ts'), false);

  assert.equal(isRecoveryRelevantWorkspacePath('src/index.ts'), true);
  assert.equal(isRecoveryRelevantWorkspacePath('src/tmp.pyc'), false);
  assert.equal(isRecoveryRelevantWorkspacePath('../escape.ts'), false);
});

test('computeManifestFingerprint ignores volatile mtimeMs and diffWorkspaceManifests detects content/mode changes', () => {
  const prev = {
    'src/a.ts': entry('src/a.ts', 'aaa', 10, 1000),
    'src/b.ts': entry('src/b.ts', 'bbb', 20, 1000),
  };
  const touchedOnly = {
    'src/a.ts': entry('src/a.ts', 'aaa', 10, 9999),
    'src/b.ts': entry('src/b.ts', 'bbb', 20, 8888),
  };
  assert.equal(
    computeManifestFingerprint(prev),
    computeManifestFingerprint(touchedOnly)
  );
  const noopDiff = diffWorkspaceManifests(prev, touchedOnly);
  assert.equal(noopDiff.changed, false);
  assert.equal(noopDiff.unchangedCount, 2);

  const next = {
    'src/a.ts': entry('src/a.ts', 'aaa2', 12, 2000),
    'src/c.ts': entry('src/c.ts', 'ccc', 30, 2000),
  };
  const diff = diffWorkspaceManifests(prev, next);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.added, ['src/c.ts']);
  assert.deepEqual(diff.modified, ['src/a.ts']);
  assert.deepEqual(diff.deleted, ['src/b.ts']);
  assert.equal(diff.totalChangedBytes, 42);
});

test('classifySandboxOperationSemantics blocks shell redirection, chaining, substitution, and mutating find flags', () => {
  assert.equal(classifySandboxOperationSemantics('vm_read_file').canMutateFs, false);
  assert.equal(classifySandboxOperationSemantics('vm_list_files').semantics, 'read_only');

  const cleanLs = classifySandboxOperationSemantics('vm_exec', { command: 'ls', args: ['-la', 'src'] });
  assert.equal(cleanLs.semantics, 'read_only');
  assert.equal(cleanLs.canMutateFs, false);

  const echoRedirect = classifySandboxOperationSemantics('vm_exec', {
    command: 'echo pwned > src/index.ts',
  });
  assert.equal(echoRedirect.semantics, 'potentially_mutating');
  assert.equal(echoRedirect.canMutateFs, true);
  assert.match(echoRedirect.reason, /shell_meta_exec/);

  const echoRedirectArgs = classifySandboxOperationSemantics('vm_exec', {
    command: 'echo',
    args: ['pwned', '>', 'src/index.ts'],
  });
  assert.equal(echoRedirectArgs.semantics, 'potentially_mutating');
  assert.equal(echoRedirectArgs.canMutateFs, true);

  const lsChained = classifySandboxOperationSemantics('vm_exec', {
    command: 'ls -la; rm -rf src',
  });
  assert.equal(lsChained.semantics, 'potentially_mutating');
  assert.equal(lsChained.canMutateFs, true);

  const lsChainedArgs = classifySandboxOperationSemantics('vm_exec', {
    command: 'ls',
    args: ['-la;', 'rm', '-rf', 'src'],
  });
  assert.equal(lsChainedArgs.semantics, 'potentially_mutating');
  assert.equal(lsChainedArgs.canMutateFs, true);

  const substArg = classifySandboxOperationSemantics('vm_exec', {
    command: 'echo',
    args: ['$(touch pwned)'],
  });
  assert.equal(substArg.canMutateFs, true);

  const mutatingFind = classifySandboxOperationSemantics('vm_exec', {
    command: 'find',
    args: ['.', '-name', '*.tmp', '-delete'],
  });
  assert.equal(mutatingFind.semantics, 'potentially_mutating');
  assert.equal(mutatingFind.canMutateFs, true);

  const safeFind = classifySandboxOperationSemantics('vm_exec', {
    command: 'find',
    args: ['src', '-name', '*.ts'],
  });
  assert.equal(safeFind.semantics, 'read_only');
  assert.equal(safeFind.canMutateFs, false);
});

test('selectMicroVmSyncMode picks none, delta, or full based on epoch, hash, and byte budget', () => {
  assert.equal(
    selectMicroVmSyncMode({
      hostEpoch: 5,
      workerKnownEpoch: 5,
      hostManifestHash: 'abc',
      workerKnownHash: 'abc',
      deltaAvailable: true,
      deltaBytes: 500,
    }),
    'none'
  );
  assert.equal(
    selectMicroVmSyncMode({
      hostEpoch: 6,
      workerKnownEpoch: 5,
      deltaAvailable: true,
      deltaBytes: 2048,
      fullArchiveEstimatedBytes: 50000,
    }),
    'delta'
  );
  assert.equal(
    selectMicroVmSyncMode({
      hostEpoch: 6,
      workerKnownEpoch: 5,
      deltaAvailable: true,
      deltaBytes: 800000,
      maxDeltaBytes: 512000,
      fullArchiveEstimatedBytes: 900000,
    }),
    'full'
  );
});

test('evaluateTurnCheckpointElision and tracker elide read-only and no-op turns accurately', () => {
  const tracker = createTurnCheckpointElisionTracker({
    estimatedSnapshotBytes: 10000,
    initialWorkspaceEpoch: 1,
    initialWorkspaceHash: 'h1',
  });

  const readOnly = tracker.evaluateRound({
    round: 1,
    calls: [{ name: 'vm_read_file' }, { name: 'vm_exec', args: { command: 'ls', args: ['-la'] } }],
  });
  assert.equal(readOnly.elideWorkspaceSnapshot, true);
  assert.equal(readOnly.reason, 'read_only_turn');

  const mutatingWithoutEpoch = tracker.evaluateRound({
    round: 2,
    calls: [{ name: 'vm_exec', args: { command: 'echo', args: ['hi', '>', 'out.txt'] } }],
  });
  assert.equal(mutatingWithoutEpoch.elideWorkspaceSnapshot, false);
  assert.equal(mutatingWithoutEpoch.workspaceMutated, true);

  const noopWithEpoch = tracker.evaluateRound({
    round: 3,
    calls: [{ name: 'vm_exec', args: { command: 'touch', args: ['x'] } }],
    preWorkspaceEpoch: 1,
    postWorkspaceEpoch: 1,
    preWorkspaceHash: 'h1',
    postWorkspaceHash: 'h1',
  });
  assert.equal(noopWithEpoch.elideWorkspaceSnapshot, true);
  assert.equal(noopWithEpoch.reason, 'noop_os_state_unchanged');

  const stats = tracker.getStats();
  assert.equal(stats.totalTurns, 3);
  assert.equal(stats.elidedWorkspaceCheckpoints, 2);
  assert.equal(stats.committedWorkspaceCheckpoints, 1);
  assert.equal(stats.readOnlyTurns, 1);
  assert.equal(stats.noopTurnsElided, 1);
  assert.equal(stats.estimatedBytesSaved, 20000);
});

test('createOverlappedSyncScheduler preserves per-key order and flushes pending errors safely', async () => {
  const order: string[] = [];
  const scheduler = createOverlappedSyncScheduler();

  const p1 = scheduler.schedule('ws1', async () => {
    await new Promise(r => setTimeout(r, 15));
    order.push('first');
    return { elided: false };
  });
  const p2 = scheduler.schedule('ws1', async () => {
    order.push('second');
    throw new Error('sync boom');
  });

  assert.equal(scheduler.hasPending('ws1'), true);
  const flushed = await scheduler.flush('ws1');
  assert.equal(flushed.flushedKeys, 1);
  assert.equal(scheduler.hasPending('ws1'), false);

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(order, ['first', 'second']);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false);
  assert.match(String(r2.error), /sync boom/);

  const stats = scheduler.getStats();
  assert.equal(stats.scheduledCount, 2);
  assert.equal(stats.completedCount, 1);
  assert.equal(stats.failedCount, 1);
});
