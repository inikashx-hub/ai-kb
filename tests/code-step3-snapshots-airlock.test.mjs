import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  captureWorktreeSnapshot,
  createCodingSessionManager,
  isReadOnlyExecCommand,
  listSnapshotChangedPaths,
  restoreWorktreeSnapshot,
} from '../server-coding.mjs';
import {
  appendProvenanceEdge,
  canClaimTeamTask,
  createTeamMessageRecord,
  createTeamTaskRecord,
  quarantineProvenanceSubgraph,
  summarizeTeamState,
} from '../web/lib/coding-session-core.mjs';

test('isReadOnlyExecCommand separates read-only inspections from potentially mutating commands', () => {
  assert.equal(isReadOnlyExecCommand('ls', ['-la']), true);
  assert.equal(isReadOnlyExecCommand('cat', ['package.json']), true);
  assert.equal(isReadOnlyExecCommand('git', ['status', '--short']), true);
  assert.equal(isReadOnlyExecCommand('git', ['diff', 'HEAD']), true);
  assert.equal(isReadOnlyExecCommand('git', ['branch', '--show-current']), true);
  assert.equal(isReadOnlyExecCommand('node', ['--version']), true);

  assert.equal(isReadOnlyExecCommand('git', ['branch', '-D', 'feat']), false);
  assert.equal(isReadOnlyExecCommand('git', ['checkout', '--', 'foo.js']), false);
  assert.equal(isReadOnlyExecCommand('node', ['-e', 'console.log(1)']), false);
  assert.equal(isReadOnlyExecCommand('npm', ['test']), false);
  assert.equal(isReadOnlyExecCommand('python3', ['script.py']), false);
});

test('temp-index git snapshot captures tracked+untracked files and restores exact state without touching HEAD or stash', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-tx-snap-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'tracked.mjs'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'keep_del.mjs'), 'export const k = true;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();

    // Uncommitted untracked file that existed BEFORE snapshot must be preserved on rollback
    fs.writeFileSync(path.join(dir, 'preexisting_untracked.txt'), 'keep me\n', 'utf8');

    const snap = captureWorktreeSnapshot(dir);
    assert.equal(snap.ok, true);
    assert.equal(snap.mode, 'git_temp_index');
    assert.match(snap.treeOid, /^[a-f0-9]{40,64}$/i);

    const noDelta = listSnapshotChangedPaths(dir, snap);
    assert.equal(noDelta.ok, true);
    assert.equal(noDelta.changed, false);

    // Mutate tracked, delete tracked, modify untracked, and add nested untracked file
    fs.writeFileSync(path.join(dir, 'tracked.mjs'), 'export const a = 999;\n', 'utf8');
    fs.unlinkSync(path.join(dir, 'keep_del.mjs'));
    fs.writeFileSync(path.join(dir, 'preexisting_untracked.txt'), 'corrupted\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'tmp_sub', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tmp_sub', 'nested', 'junk.mjs'), 'export const bad = 1;\n', 'utf8');

    const delta = listSnapshotChangedPaths(dir, snap);
    assert.equal(delta.ok, true);
    assert.equal(delta.changed, true);
    assert.ok(delta.paths.includes('tracked.mjs'));
    assert.ok(delta.paths.includes('keep_del.mjs'));
    assert.ok(delta.paths.includes('tmp_sub/nested/junk.mjs'));

    const rb = restoreWorktreeSnapshot(dir, snap);
    assert.equal(rb.ok, true);
    assert.equal(rb.restored, true);
    assert.ok(rb.removedPaths.includes('tmp_sub/nested/junk.mjs'));

    assert.equal(fs.readFileSync(path.join(dir, 'tracked.mjs'), 'utf8'), 'export const a = 1;\n');
    assert.equal(fs.readFileSync(path.join(dir, 'keep_del.mjs'), 'utf8'), 'export const k = true;\n');
    assert.equal(fs.readFileSync(path.join(dir, 'preexisting_untracked.txt'), 'utf8'), 'keep me\n');
    assert.equal(fs.existsSync(path.join(dir, 'tmp_sub')), false);

    const headAfter = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    assert.equal(headAfter, headBefore);
    const stashList = execFileSync('git', ['stash', 'list'], { cwd: dir, encoding: 'utf8' }).trim();
    assert.equal(stashList, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codingManager wraps editFile, applyPatch, execInSession, and runAdmittedFileMutation in atomic rollback snapshots', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step3-mgr-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');
  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_step3', title: 'Step 3 transactional test' });
    assert.equal(started.ok, true);
    const { session } = started;

    const w = manager.writeFile({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      path: 'calc.mjs',
      content: 'export function add(a, b) {\n  return a + b;\n}\n',
    });
    assert.equal(w.ok, true);

    // 1. Clean editFile attaches transaction metadata (opt-in captureSnapshot preserves hot-path lazy default)
    const eOk = manager.editFile({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      path: 'calc.mjs',
      oldText: 'return a + b;',
      newText: 'return Number(a) + Number(b);',
      captureSnapshot: true,
    });
    assert.equal(eOk.ok, true);
    assert.equal(eOk.transaction?.snapshotted, true);
    assert.equal(eOk.transaction?.backend, 'git_temp_index');
    assert.equal(eOk.transaction?.rolledBack, false);

    // 2. Clean applyPatch attaches transaction metadata
    const pOk = manager.applyPatch({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      captureSnapshot: true,
      patch: [
        '*** Begin Patch',
        '*** Update File: calc.mjs',
        '@@',
        ' export function add(a, b) {',
        '-  return Number(a) + Number(b);',
        '+  return Number(a) + Number(b) + 0;',
        ' }',
        '*** End Patch',
      ].join('\n'),
    });
    assert.equal(pOk.ok, true);
    assert.equal(pOk.transaction?.snapshotted, true);
    assert.equal(pOk.transaction?.rolledBack, false);

    // 3. Failing execInSession rolls back partial disk mutations automatically
    const failExec = await manager.execInSession({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      approved: true,
      command: 'node',
      args: [
        '-e',
        'const fs=require("fs"); fs.writeFileSync("calc.mjs","CORRUPT"); fs.writeFileSync("partial.tmp","junk"); process.exit(2);',
      ],
    });
    assert.equal(failExec.ok, false);
    assert.equal(failExec.rolledBack, true);
    assert.equal(failExec.transaction?.reason, 'exec_nonzero_exit');
    assert.match(fs.readFileSync(path.join(session.worktreeDir, 'calc.mjs'), 'utf8'), /return Number\(a\) \+ Number\(b\) \+ 0;/);
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'partial.tmp')), false);

    // 4. Exit-0 execInSession introducing syntax error is rolled back by admission gate
    const badSyntaxExec = await manager.execInSession({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      approved: true,
      command: 'node',
      args: ['-e', 'require("fs").writeFileSync("broken_gen.mjs","export function oops( {")'],
    });
    assert.equal(badSyntaxExec.ok, false);
    assert.equal(badSyntaxExec.admissionRejected, true);
    assert.equal(badSyntaxExec.rolledBack, true);
    assert.equal(badSyntaxExec.transaction?.reason, 'exec_diagnostics_regression');
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'broken_gen.mjs')), false);

    // 5. Exit-0 execInSession producing valid code is admitted and kept
    const goodExec = await manager.execInSession({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      approved: true,
      command: 'node',
      args: ['-e', 'require("fs").writeFileSync("good_gen.mjs","export const ok = 42;\\n")'],
    });
    assert.equal(goodExec.ok, true);
    assert.equal(goodExec.rolledBack, false);
    assert.equal(goodExec.transaction?.changed, true);
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'good_gen.mjs')), true);

    // 6. runAdmittedFileMutation delegates to runWithAdmissionGate with snapshot safety
    const admitted = await manager.runAdmittedFileMutation({
      workspaceId: 'ws_step3',
      sessionId: session.sessionId,
      toolCall: {
        name: 'write_file',
        args: { path: 'admitted.mjs', content: 'export const clean = true;\n' },
      },
    });
    assert.equal(admitted.ok, true);
    assert.equal(admitted.transaction?.snapshotted, true);
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'admitted.mjs')), true);
  } finally {
    try { manager.dispose(); } catch {}
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Airlock provenanceId[] and quarantineProvenanceSubgraph isolate only tainted downstream tasks/messages', () => {
  const rootTainted = createTeamTaskRecord({ title: 'Untrusted scrape' }).task;
  const childTainted = createTeamTaskRecord({ title: 'Parse scraped output', blockedBy: [rootTainted.id] }).task;
  const grandchildTainted = createTeamTaskRecord({ title: 'Apply parsed patch', provenanceId: [childTainted.id] }).task;
  const cleanParallel = createTeamTaskRecord({ title: 'Clean unit test task' }).task;

  assert.deepEqual(childTainted.provenanceId, [rootTainted.id]);
  appendProvenanceEdge(childTainted, [rootTainted.id, 'ext-source-1']);
  assert.deepEqual(childTainted.provenanceId, [rootTainted.id, 'ext-source-1']);

  const msgTainted = createTeamMessageRecord({ from: 'worker-a', to: 'worker-b', body: 'parsed payload', taskId: childTainted.id }).message;
  const msgReplyTainted = createTeamMessageRecord({ from: 'worker-b', to: 'coordinator', body: 'applying now', replyToId: msgTainted.id }).message;
  const msgClean = createTeamMessageRecord({ from: 'worker-c', to: 'coordinator', body: 'clean test green', taskId: cleanParallel.id }).message;

  const board = {
    tasks: [rootTainted, childTainted, grandchildTainted, cleanParallel],
    messages: [msgTainted, msgReplyTainted, msgClean],
    permissions: [],
  };

  const report = quarantineProvenanceSubgraph(board, rootTainted.id, {
    reason: 'Prompt injection detected by hook',
    flaggedBy: 'hook:security-audit',
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.quarantinedTaskIds.sort(), [rootTainted.id, childTainted.id, grandchildTainted.id].sort());
  assert.deepEqual(report.quarantinedMessageIds.sort(), [msgTainted.id, msgReplyTainted.id].sort());
  assert.deepEqual(report.untouchedTaskIds, [cleanParallel.id]);
  assert.deepEqual(report.untouchedMessageIds, [msgClean.id]);

  // Quarantined tasks cannot be claimed; clean parallel task remains claimable
  assert.equal(canClaimTeamTask(grandchildTainted, board.tasks, 'worker-b').ok, false);
  assert.equal(canClaimTeamTask(grandchildTainted, board.tasks, 'worker-b').quarantined, true);
  assert.equal(canClaimTeamTask(cleanParallel, board.tasks, 'worker-c').ok, true);

  const summary = summarizeTeamState({ ...board, viewerName: 'coordinator' });
  assert.equal(summary.quarantinedTasks, 3);
  assert.equal(summary.quarantinedMessages, 2);
  assert.equal(summary.unreadMessages, 1); // only msgClean counted as unread
});

test('codingManager team_* enforces online Airlock quarantine for secret-flagged messages and inherited lineage', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step3-airlock-'));
  const manager = createCodingSessionManager({
    defaultBaseDir: path.join(tmpRoot, 'ws'),
    dataDir: path.join(tmpRoot, 'data'),
  });
  try {
    const clean = manager.createTeamTask({ workspaceId: 'ws_air', title: 'Clean parallel work' });
    const upstream = manager.createTeamTask({ workspaceId: 'ws_air', title: 'Sub-agent research' });
    const downstream = manager.createTeamTask({
      workspaceId: 'ws_air',
      title: 'Implement research output',
      blockedBy: [upstream.task.id],
    });
    assert.ok(downstream.task.provenanceId.includes(upstream.task.id));

    // Secret-leak message linked to upstream triggers online Airlock quarantine on its downstream subgraph
    const fakeKey = 'AIza' + 'X'.repeat(35);
    const badMsg = manager.sendTeamMessage({
      workspaceId: 'ws_air',
      from: 'worker-1',
      to: 'worker-2',
      body: `Found token ${fakeKey} in output`,
      taskId: upstream.task.id,
    });
    assert.equal(badMsg.ok, true);
    assert.equal(badMsg.quarantined, true);
    assert.ok(badMsg.quarantine?.quarantinedMessageIds.includes(badMsg.message.id));

    // Quarantine upstream explicitly -> downstream is quarantined, clean task stays untouched
    const qRes = manager.quarantineTeamOutput({
      workspaceId: 'ws_air',
      originId: upstream.task.id,
      reason: 'Untrusted output leaked credentials',
      flaggedBy: 'hook:block-secrets',
    });
    assert.equal(qRes.ok, true);
    assert.ok(qRes.report.quarantinedTaskIds.includes(upstream.task.id));
    assert.ok(qRes.report.quarantinedTaskIds.includes(downstream.task.id));
    assert.ok(qRes.report.untouchedTaskIds.includes(clean.task.id));

    // Claiming quarantined task is rejected 409; clean parallel task succeeds
    const claimBad = manager.updateTeamTask({ workspaceId: 'ws_air', taskId: downstream.task.id, action: 'claim', agentName: 'worker-2' });
    assert.equal(claimBad.ok, false);
    assert.equal(claimBad.status, 409);
    assert.equal(claimBad.quarantined, true);

    const claimClean = manager.updateTeamTask({ workspaceId: 'ws_air', taskId: clean.task.id, action: 'claim', agentName: 'worker-3' });
    assert.equal(claimClean.ok, true);

    // Newly created task inheriting from a quarantined parent is auto-quarantined online
    const lateChild = manager.createTeamTask({
      workspaceId: 'ws_air',
      title: 'Late descendant',
      blockedBy: [downstream.task.id],
    });
    assert.equal(lateChild.ok, true);
    assert.equal(lateChild.quarantined, true);
    assert.equal(lateChild.task.status, 'quarantined');
  } finally {
    try { manager.dispose(); } catch {}
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
