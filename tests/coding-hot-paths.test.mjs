import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodingSessionManager } from '../server-coding.mjs';

function makeTempGitRepo(name = 'ws_hot') {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-hot-paths-'));
  const repoDir = path.join(tmpRoot, name);
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'app.mjs'), 'export function greet(name) {\n  return `hi ${name}`;\n}\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'util.mjs'), 'export const VERSION = 1;\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
  return { tmpRoot, repoDir, dataDir };
}

test('writeFile uses lazy backups by default and supports opt-in captureSnapshot', async () => {
  const { tmpRoot, dataDir } = makeTempGitRepo('ws_hot_write');
  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: tmpRoot });
  try {
    const started = await mgr.startSession({ workspaceId: 'ws_hot_write', title: 'Hot Write' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    const w1 = mgr.writeFile({
      workspaceId: 'ws_hot_write',
      sessionId: sid,
      path: 'util.mjs',
      content: 'export const VERSION = 2;\n',
    });
    assert.equal(w1.ok, true);
    assert.equal(w1.transaction.snapshotted, false);
    assert.equal(w1.transaction.backend, 'in_memory_file_backup');
    assert.equal(w1.checkpointId, undefined);
    assert.equal(mgr.listDeltaBoxCheckpoints({ workspaceId: 'ws_hot_write', sessionId: sid }).checkpoints.length, 0);

    // Pre-write version should still be preserved in file history and support rollback
    const hist = mgr.getFileHistory({ workspaceId: 'ws_hot_write', sessionId: sid, path: 'util.mjs' });
    assert.equal(hist.ok, true);
    assert.ok(hist.versions.length >= 2, 'Expected base/pre_write and post-write versions');
    const rb = mgr.rollbackSessionFile({ workspaceId: 'ws_hot_write', sessionId: sid, path: 'util.mjs', version: 'base' });
    assert.equal(rb.ok, true);
    assert.equal(fs.readFileSync(path.join(started.session.worktreeDir, 'util.mjs'), 'utf8'), 'export const VERSION = 1;\n');

    const w2 = mgr.writeFile({
      workspaceId: 'ws_hot_write',
      sessionId: sid,
      path: 'util.mjs',
      content: 'export const VERSION = 3;\n',
      captureSnapshot: true,
    });
    assert.equal(w2.ok, true);
    assert.equal(w2.transaction.snapshotted, true);
    assert.ok(w2.checkpointId);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('editFile skips eager snapshot and duplicate syntax pass by default, computes diff in memory, and supports captureSnapshot', async () => {
  const { tmpRoot, dataDir } = makeTempGitRepo('ws_hot_edit');
  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: tmpRoot });
  try {
    const started = await mgr.startSession({ workspaceId: 'ws_hot_edit', title: 'Hot Edit' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    // Invalid syntax is rejected pre-write without leaving broken file on disk
    const bad = mgr.editFile({
      workspaceId: 'ws_hot_edit',
      sessionId: sid,
      path: 'app.mjs',
      oldText: 'return `hi ${name}`;',
      newText: 'return `hi ${name}` + (;',
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.gated, true);
    assert.match(fs.readFileSync(path.join(started.session.worktreeDir, 'app.mjs'), 'utf8'), /hi \$\{name\}/);

    // Routine valid edit skips full worktree snapshot and returns in-memory diff
    const e1 = mgr.editFile({
      workspaceId: 'ws_hot_edit',
      sessionId: sid,
      path: 'app.mjs',
      oldText: 'return `hi ${name}`;',
      newText: 'return `hello ${name}`;',
    });
    assert.equal(e1.ok, true);
    assert.equal(e1.transaction.snapshotted, false);
    assert.equal(e1.transaction.backend, 'in_memory_file_backup');
    assert.equal(e1.transaction.snapshotMs, 0);
    assert.equal(e1.checkpointId, undefined);
    assert.match(e1.diff, /-.*hi \$\{name\}/);
    assert.match(e1.diff, /\+.*hello \$\{name\}/);

    // Explicit captureSnapshot still records DeltaBox snapshot
    const e2 = mgr.editFile({
      workspaceId: 'ws_hot_edit',
      sessionId: sid,
      path: 'app.mjs',
      oldText: 'return `hello ${name}`;',
      newText: 'return `hey ${name}`;',
      captureSnapshot: true,
    });
    assert.equal(e2.ok, true);
    assert.equal(e2.transaction.snapshotted, true);
    assert.ok(e2.checkpointId);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('applyPatch uses lazy backup by default, rejects invalid syntax atomically, and supports captureSnapshot', async () => {
  const { tmpRoot, dataDir } = makeTempGitRepo('ws_hot_patch');
  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: tmpRoot });
  try {
    const started = await mgr.startSession({ workspaceId: 'ws_hot_patch', title: 'Hot Patch' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;
    const wt = started.session.worktreeDir;

    // Multi-file patch where second file has a syntax error must reject cleanly without modifying first file
    const badPatch = [
      '*** Begin Patch',
      '*** Update File: util.mjs',
      '@@',
      '-export const VERSION = 1;',
      '+export const VERSION = 2;',
      '*** Add File: broken.mjs',
      '+export function oops( {',
      '*** End Patch',
    ].join('\n');
    const rejected = mgr.applyPatch({
      workspaceId: 'ws_hot_patch',
      sessionId: sid,
      patch: badPatch,
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.gated, true);
    assert.equal(fs.readFileSync(path.join(wt, 'util.mjs'), 'utf8'), 'export const VERSION = 1;\n');
    assert.equal(fs.existsSync(path.join(wt, 'broken.mjs')), false);

    // Valid small patch uses lazy in-memory backup (no full worktree snapshot)
    const goodPatch = [
      '*** Begin Patch',
      '*** Update File: util.mjs',
      '@@',
      '-export const VERSION = 1;',
      '+export const VERSION = 2;',
      '*** Add File: extra.mjs',
      '+export const EXTRA = true;',
      '*** End Patch',
    ].join('\n');
    const p1 = mgr.applyPatch({
      workspaceId: 'ws_hot_patch',
      sessionId: sid,
      patch: goodPatch,
    });
    assert.equal(p1.ok, true);
    assert.equal(p1.transaction.snapshotted, false);
    assert.equal(p1.transaction.backend, 'in_memory_file_backup');
    assert.equal(p1.checkpointId, undefined);
    assert.equal(fs.readFileSync(path.join(wt, 'util.mjs'), 'utf8'), 'export const VERSION = 2;\n');
    assert.equal(fs.readFileSync(path.join(wt, 'extra.mjs'), 'utf8'), 'export const EXTRA = true;\n');

    // Opt-in captureSnapshot records full DeltaBox snapshot
    const p2 = mgr.applyPatch({
      workspaceId: 'ws_hot_patch',
      sessionId: sid,
      patch: [
        '*** Begin Patch',
        '*** Update File: util.mjs',
        '@@',
        '-export const VERSION = 2;',
        '+export const VERSION = 3;',
        '*** End Patch',
      ].join('\n'),
      captureSnapshot: true,
    });
    assert.equal(p2.ok, true);
    assert.equal(p2.transaction.snapshotted, true);
    assert.ok(p2.checkpointId);
    assert.equal(fs.readFileSync(path.join(wt, 'util.mjs'), 'utf8'), 'export const VERSION = 3;\n');
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('applyPatch rolls back earlier writes in memory when a later write fails', async () => {
  const { tmpRoot, dataDir } = makeTempGitRepo('ws_hot_rb');
  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: tmpRoot });
  try {
    const started = await mgr.startSession({ workspaceId: 'ws_hot_rb', title: 'Hot Rollback' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;
    const wt = started.session.worktreeDir;

    // Create a directory at blocker.mjs so fs.writeFileSync fails with EISDIR after util.mjs is updated
    fs.mkdirSync(path.join(wt, 'blocker.mjs'), { recursive: true });

    const rbPatch = [
      '*** Begin Patch',
      '*** Update File: util.mjs',
      '@@',
      '-export const VERSION = 1;',
      '+export const VERSION = 99;',
      '*** Add File: created.mjs',
      '+export const CREATED = 1;',
      '*** Add File: blocker.mjs',
      '+export const FAIL = 1;',
      '*** End Patch',
    ].join('\n');

    const res = mgr.applyPatch({
      workspaceId: 'ws_hot_rb',
      sessionId: sid,
      patch: rbPatch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 500);
    assert.equal(res.rolledBack, true);
    assert.equal(res.transaction.backend, 'in_memory_file_backup');
    assert.equal(fs.readFileSync(path.join(wt, 'util.mjs'), 'utf8'), 'export const VERSION = 1;\n');
    assert.equal(fs.existsSync(path.join(wt, 'created.mjs')), false);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
