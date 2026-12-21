import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  createDeltaBoxCheckpointRecord,
  shouldDedupDeltaBoxCheckpoint,
  pruneDeltaBoxStack,
  selectBacktrackTarget,
  buildDeltaBoxTimelineSummary,
  isValidDeltaBoxTreeOid,
} from './deltabox-checkpoints.js';
import { createCodingSessionManager } from '../../../server-coding.mjs';

const OID_A = 'a'.repeat(40);
const OID_B = 'b'.repeat(40);
const OID_C = 'c'.repeat(40);

test('createDeltaBoxCheckpointRecord normalizes fields and rejects invalid tree OIDs', () => {
  const valid = createDeltaBoxCheckpointRecord({
    id: 'dbx_1',
    sessionId: 'sess_1',
    worktreeEpoch: 3.9,
    treeOid: OID_A.toUpperCase(),
    label: '  pre:code_edit_file\n  ',
    operation: 'code_edit_file',
    targetPath: 'src/index.ts',
    hypothesis: 'Try memoization',
    captureMs: 4.567,
    fileCount: 12,
    pinned: true,
  });
  assert.equal(valid.treeOid, OID_A);
  assert.equal(valid.worktreeEpoch, 3);
  assert.equal(valid.label, 'pre:code_edit_file');
  assert.equal(valid.captureMs, 4.57);
  assert.equal(valid.pinned, true);
  assert.equal(isValidDeltaBoxTreeOid(valid.treeOid), true);

  const invalid = createDeltaBoxCheckpointRecord({
    treeOid: 'not-a-valid-oid',
    captureMs: -5,
    worktreeEpoch: -2,
  });
  assert.equal(invalid.treeOid, '');
  assert.equal(invalid.captureMs, 0);
  assert.equal(invalid.worktreeEpoch, 0);
});

test('shouldDedupDeltaBoxCheckpoint skips redundant auto snapshots but preserves pinned and manual labels', () => {
  const stack = [
    createDeltaBoxCheckpointRecord({ id: 'dbx_0', treeOid: OID_A, label: 'pre:code_write_file' }),
  ];
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_A, 'pre:code_edit_file', false), true);
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_A, '', false), true);
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_A, 'pre:code_write_file', false), true);
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_A, 'before refactor', false), false);
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_A, 'pre:code_edit_file', true), false);
  assert.equal(shouldDedupDeltaBoxCheckpoint(stack, OID_B, 'pre:code_edit_file', false), false);
});

test('pruneDeltaBoxStack retains root and pinned snapshots while dropping oldest unpinned', () => {
  const items = [
    createDeltaBoxCheckpointRecord({ id: 'root', treeOid: OID_A, pinned: false }),
    createDeltaBoxCheckpointRecord({ id: 'u1', treeOid: OID_B, pinned: false }),
    createDeltaBoxCheckpointRecord({ id: 'p1', treeOid: OID_C, pinned: true }),
    createDeltaBoxCheckpointRecord({ id: 'u2', treeOid: OID_A, pinned: false }),
    createDeltaBoxCheckpointRecord({ id: 'u3', treeOid: OID_B, pinned: false }),
  ];
  const pruned = pruneDeltaBoxStack(items, 3);
  assert.deepEqual(
    pruned.map(x => x.id),
    ['root', 'p1', 'u3']
  );
});

test('selectBacktrackTarget resolves by checkpointId, hypothesis, and stepsBack', () => {
  const items = [
    createDeltaBoxCheckpointRecord({ id: 'c0', treeOid: OID_A, label: 'baseline' }),
    createDeltaBoxCheckpointRecord({ id: 'c1', treeOid: OID_B, hypothesis: 'Fix parser edge case' }),
    createDeltaBoxCheckpointRecord({ id: 'c2', treeOid: OID_C, hypothesis: 'Swap cache strategy' }),
  ];

  const byId = selectBacktrackTarget(items, { checkpointId: 'c1' });
  assert.equal(byId.ok, true);
  assert.equal(byId.target?.id, 'c1');
  assert.equal(byId.reason, 'checkpoint_id');

  const byHyp = selectBacktrackTarget(items, { hypothesis: 'PARSER' });
  assert.equal(byHyp.ok, true);
  assert.equal(byHyp.target?.id, 'c1');
  assert.equal(byHyp.reason, 'hypothesis_match');

  const bySteps = selectBacktrackTarget(items, { stepsBack: 2 });
  assert.equal(bySteps.ok, true);
  assert.equal(bySteps.target?.id, 'c0');
  assert.equal(bySteps.reason, 'steps_back');

  const clamped = selectBacktrackTarget(items, { stepsBack: 99 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.target?.id, 'c0');

  const missing = selectBacktrackTarget(items, { checkpointId: 'nope' });
  assert.equal(missing.ok, false);

  const badSteps = selectBacktrackTarget(items, { stepsBack: -1 });
  assert.equal(badSteps.ok, false);
});

test('buildDeltaBoxTimelineSummary computes capture and restore metrics', () => {
  const empty = buildDeltaBoxTimelineSummary([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.latestId, '');

  const summary = buildDeltaBoxTimelineSummary([
    createDeltaBoxCheckpointRecord({ id: 'a', treeOid: OID_A, captureMs: 4, pinned: true, restoreMs: 2, revertCount: 1, worktreeEpoch: 1 }),
    createDeltaBoxCheckpointRecord({ id: 'b', treeOid: OID_B, captureMs: 8, pinned: false, restoreMs: 6, revertCount: 2, worktreeEpoch: 4 }),
  ]);
  assert.equal(summary.count, 2);
  assert.equal(summary.pinnedCount, 1);
  assert.equal(summary.latestId, 'b');
  assert.equal(summary.latestEpoch, 4);
  assert.equal(summary.avgCaptureMs, 6);
  assert.equal(summary.maxCaptureMs, 8);
  assert.equal(summary.avgRestoreMs, 4);
  assert.equal(summary.maxRestoreMs, 6);
  assert.equal(summary.totalReverts, 3);
});

test('server-coding DeltaBox fast checkpoints capture before mutations and revert failed hypotheses in milliseconds', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-deltabox-'));
  const baseDir = path.join(tmpRoot, 'base');
  const repoDir = path.join(baseDir, 'ws_dbx');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'export const value = 1;\n', 'utf8');
    execFileSync('git', ['add', 'app.js'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const created = await mgr.startSession({
      workspaceId: 'ws_dbx',
      title: 'DeltaBox test',
    });
    assert.equal(created.ok, true);
    const sid = created.session.sessionId;
    const wtDir = created.session.worktreeDir;

    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wtDir, encoding: 'utf8' }).trim();

    // Manual pinned checkpoint before trying a risky hypothesis
    const manual = mgr.createDeltaBoxCheckpoint({
      workspaceId: 'ws_dbx',
      sessionId: sid,
      label: 'clean baseline',
      hypothesis: 'baseline before caching experiment',
      pinned: true,
    });
    assert.equal(manual.ok, true);
    assert.equal(manual.checkpoint.pinned, true);

    // Mutate existing file and add a brand-new file
    const w1 = mgr.writeFile({
      workspaceId: 'ws_dbx',
      sessionId: sid,
      path: 'scratch.js',
      content: 'export const scratch = true;\n',
      captureSnapshot: true,
    });
    assert.equal(w1.ok, true);
    assert.ok(w1.checkpointId);

    const e1 = mgr.editFile({
      workspaceId: 'ws_dbx',
      sessionId: sid,
      path: 'app.js',
      oldText: 'export const value = 1;',
      newText: 'export const value = 999;',
      captureSnapshot: true,
    });
    assert.equal(e1.ok, true, `editFile failed: ${JSON.stringify(e1)}`);
    assert.ok(e1.checkpointId);
    assert.equal(fs.readFileSync(path.join(wtDir, 'app.js'), 'utf8'), 'export const value = 999;\n');
    assert.equal(fs.existsSync(path.join(wtDir, 'scratch.js')), true);

    const epochBeforeRevert = e1.worktreeEpoch;

    // Stale expectedEpoch is rejected
    const stale = mgr.revertToDeltaBoxCheckpoint({
      workspaceId: 'ws_dbx',
      sessionId: sid,
      checkpointId: manual.checkpoint.id,
      expectedEpoch: epochBeforeRevert - 1,
    });
    assert.equal(stale.ok, false);

    // Revert by hypothesis back to clean baseline
    const reverted = mgr.revertToDeltaBoxCheckpoint({
      workspaceId: 'ws_dbx',
      sessionId: sid,
      hypothesis: 'caching experiment',
      expectedEpoch: epochBeforeRevert,
    });
    assert.equal(reverted.ok, true);
    assert.equal(reverted.checkpointId, manual.checkpoint.id);
    assert.equal(reverted.worktreeEpoch, epochBeforeRevert + 1);
    assert.equal(fs.readFileSync(path.join(wtDir, 'app.js'), 'utf8'), 'export const value = 1;\n');
    assert.equal(fs.existsSync(path.join(wtDir, 'scratch.js')), false);
    assert.ok(reverted.removedPaths.includes('scratch.js'));

    // Real HEAD remains completely untouched
    const headAfter = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wtDir, encoding: 'utf8' }).trim();
    assert.equal(headAfter, headBefore);

    const listed = mgr.listDeltaBoxCheckpoints({ workspaceId: 'ws_dbx', sessionId: sid });
    assert.equal(listed.ok, true);
    assert.equal(listed.summary.totalReverts, 1);
    assert.equal(listed.summary.pinnedCount, 1);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
