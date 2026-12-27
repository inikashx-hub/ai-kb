import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createCodingSessionManager } from '../server-coding.mjs';
import { evaluateExpectedWorktreeEpoch } from '../web/lib/coding-session-core.mjs';
import {
  canonicalizeToolCacheKey,
  createSpeculativeToolCache,
  resolveMutationInvalidationNamespaces,
} from '../web/research/agents/speculative-tool-cache.js';

test('worktreeEpoch increments monotonically on mutations, persists, and gates localizeSessionFiles cache', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-epoch-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');

  const events = [];
  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_ep', title: 'Epoch test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;
    assert.equal(started.session.worktreeEpoch, 0);

    const unsub = manager.subscribeSession(sid, ev => events.push(ev));

    // Initial write bumps epoch 0 -> 1
    const w1 = manager.writeFile({
      workspaceId: 'ws_ep',
      sessionId: sid,
      path: 'src/math.js',
      content: 'export function alphaOld() { return 1; }\n',
    });
    assert.equal(w1.ok, true);
    assert.equal(w1.worktreeEpoch, 1);

    const loc1 = manager.localizeSessionFiles({
      workspaceId: 'ws_ep',
      sessionId: sid,
      query: 'alphaOld',
    });
    assert.equal(loc1.ok, true);
    assert.equal(loc1.worktreeEpoch, 1);
    assert.ok(loc1.results.some(r => r.path === 'src/math.js'));

    // Edit bumps epoch 1 -> 2 and invalidates cached code graph
    const e1 = manager.editFile({
      workspaceId: 'ws_ep',
      sessionId: sid,
      path: 'src/math.js',
      oldText: 'alphaOld',
      newText: 'betaRenamed',
    });
    assert.equal(e1.ok, true);
    assert.equal(e1.worktreeEpoch, 2);

    const loc2 = manager.localizeSessionFiles({
      workspaceId: 'ws_ep',
      sessionId: sid,
      query: 'betaRenamed',
    });
    assert.equal(loc2.ok, true);
    assert.equal(loc2.worktreeEpoch, 2);
    assert.ok(loc2.results.some(r => r.path === 'src/math.js'));

    // Patch dryRun does NOT bump epoch
    const dryPatch = manager.applyPatch({
      workspaceId: 'ws_ep',
      sessionId: sid,
      patch: [
        '*** Begin Patch',
        '*** Update File: src/math.js',
        '@@',
        '-export function betaRenamed() { return 1; }',
        '+export function gammaPatched() { return 2; }',
        '*** End Patch',
      ].join('\n'),
      dryRun: true,
    });
    assert.equal(dryPatch.ok, true);
    assert.equal(manager.getWorktreeEpoch('ws_ep', sid).worktreeEpoch, 2);

    // Real patch bumps epoch 2 -> 3
    const p1 = manager.applyPatch({
      workspaceId: 'ws_ep',
      sessionId: sid,
      patch: [
        '*** Begin Patch',
        '*** Update File: src/math.js',
        '@@',
        '-export function betaRenamed() { return 1; }',
        '+export function gammaPatched() { return 2; }',
        '*** End Patch',
      ].join('\n'),
    });
    assert.equal(p1.ok, true);
    assert.equal(p1.worktreeEpoch, 3);

    // Capture checkpoint at epoch 3, then rollback bumps 3 -> 4
    const cp = manager.captureTurnCheckpoint({
      workspaceId: 'ws_ep',
      sessionId: sid,
      label: 'Before rollback',
    });
    assert.equal(cp.ok, true);

    const rb = manager.rollbackSessionFile({
      workspaceId: 'ws_ep',
      sessionId: sid,
      path: 'src/math.js',
      version: 'previous',
    });
    assert.equal(rb.ok, true);
    assert.equal(rb.worktreeEpoch, 4);

    // Rewind to checkpoint bumps 4 -> 5
    const rw = manager.rewindToCheckpoint({
      workspaceId: 'ws_ep',
      sessionId: sid,
      checkpointId: cp.checkpoint.checkpointId,
    });
    assert.equal(rw.ok, true);
    assert.equal(rw.worktreeEpoch, 5);

    // Read-only exec does NOT bump epoch
    const roExec = await manager.execInSession({
      workspaceId: 'ws_ep',
      sessionId: sid,
      command: 'git',
      args: ['status'],
    });
    assert.equal(roExec.ok, true);
    assert.equal(roExec.worktreeEpoch, 5);

    // Mutating exec bumps epoch 5 -> 6
    const mutExec = await manager.execInSession({
      workspaceId: 'ws_ep',
      sessionId: sid,
      command: 'node',
      args: ['-e', "require('fs').writeFileSync('extra.txt', 'hello\\n')"],
      approved: true,
    });
    assert.equal(mutExec.ok, true);
    assert.equal(mutExec.worktreeEpoch, 6);

    // Events emitted carried monotonic worktreeEpoch
    const fileEvents = events.filter(e => e.type === 'file_changed' && typeof e.worktreeEpoch === 'number');
    assert.ok(fileEvents.length >= 4);
    assert.equal(fileEvents[fileEvents.length - 1].worktreeEpoch, 4);

    unsub();
    manager.dispose();

    // Persistence check: new manager instance restores worktreeEpoch = 6
    const manager2 = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
    try {
      const ep = manager2.getWorktreeEpoch('ws_ep', sid);
      assert.equal(ep.ok, true);
      assert.equal(ep.worktreeEpoch, 6);
      const sum = manager2.getSessionSummary('ws_ep', sid);
      assert.equal(sum.session.worktreeEpoch, 6);
    } finally {
      manager2.dispose();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('speculative-tool-cache scopes entries by epoch, drops stale prefetches, and invalidates code namespace', async () => {
  // code_* mutations invalidate both code and vm namespaces
  assert.deepEqual(resolveMutationInvalidationNamespaces('code_write_file'), ['code', 'vm']);
  assert.deepEqual(resolveMutationInvalidationNamespaces('code_edit_file'), ['code', 'vm']);
  assert.deepEqual(resolveMutationInvalidationNamespaces('code_apply_patch'), ['code', 'vm']);
  assert.deepEqual(resolveMutationInvalidationNamespaces('vm_write_file'), ['vm']);

  // Cache keys stay distinct across epochs
  const k1 = canonicalizeToolCacheKey('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'a.ts' }, { epoch: 1 });
  const k2 = canonicalizeToolCacheKey('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'a.ts' }, { epoch: 2 });
  assert.notEqual(k1.key, k2.key);

  const cache = createSpeculativeToolCache({ maxEntries: 32 });
  cache.setSessionEpoch('ws1', 'sess_1', 1);

  cache.set('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'a.ts' }, { toolResult: { ok: true, content: 'v1' } });
  assert.equal(cache.get('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'a.ts' })?.entry.value.toolResult.content, 'v1');

  // Advancing epoch evicts epoch-1 entry immediately
  const evicted = cache.setSessionEpoch('ws1', 'sess_1', 2);
  assert.equal(evicted, 1);
  assert.equal(cache.get('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'a.ts' }), null);

  // Stale write from epoch 1 is silently dropped
  const dropped = cache.set(
    'ws1',
    'vm_read_file',
    { sessionId: 'sess_1', path: 'a.ts' },
    { toolResult: { ok: true, content: 'stale-v1' } },
    { epoch: 1 }
  );
  assert.equal(dropped, null);

  // Monotonic guard prevents epoch regression (2 -> 1 stays 2)
  cache.setSessionEpoch('ws1', 'sess_1', 1);
  assert.equal(cache.getSessionEpoch('ws1', 'sess_1'), 2);

  // Mid-flight prefetch started at epoch 2 is dropped if epoch advances to 3 before completion
  let resolvePrefetch;
  const pfPromise = cache.registerPrefetchPromise(
    'ws1',
    'vm_read_file',
    { sessionId: 'sess_1', path: 'b.ts' },
    () => new Promise(res => { resolvePrefetch = res; })
  );
  await Promise.resolve();
  assert.equal(typeof resolvePrefetch, 'function');
  cache.setSessionEpoch('ws1', 'sess_1', 3);
  resolvePrefetch({ toolResult: { ok: true, content: 'from-epoch-2' } });
  await pfPromise;
  assert.equal(cache.get('ws1', 'vm_read_file', { sessionId: 'sess_1', path: 'b.ts' }), null);
});

test('Phase-0(3): evaluateExpectedWorktreeEpoch and optimistic concurrency control reject stale writes without mutating disk', async () => {
  // Pure helper behavior
  assert.deepEqual(evaluateExpectedWorktreeEpoch(3, undefined), { ok: true, currentEpoch: 3, checked: false });
  assert.deepEqual(evaluateExpectedWorktreeEpoch(3, null), { ok: true, currentEpoch: 3, checked: false });
  assert.deepEqual(evaluateExpectedWorktreeEpoch(3, 3), { ok: true, currentEpoch: 3, checked: true });

  const mismatch = evaluateExpectedWorktreeEpoch(3, 2);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.conflict, true);
  assert.equal(mismatch.expectedEpoch, 2);
  assert.equal(mismatch.currentEpoch, 3);

  const invalidNeg = evaluateExpectedWorktreeEpoch(3, -1);
  assert.equal(invalidNeg.ok, false);
  assert.equal(invalidNeg.status, 400);
  const invalidFloat = evaluateExpectedWorktreeEpoch(3, 1.5);
  assert.equal(invalidFloat.ok, false);
  assert.equal(invalidFloat.status, 400);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-cas-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');
  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_cas', title: 'CAS Guard Test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    const w0 = manager.writeFile({
      workspaceId: 'ws_cas',
      sessionId: sid,
      path: 'app.js',
      content: 'export const v = 1;\n',
      expectedEpoch: 0,
    });
    assert.equal(w0.ok, true);
    assert.equal(w0.worktreeEpoch, 1);

    // Read tools expose worktreeEpoch
    const readRes = manager.readFile({ workspaceId: 'ws_cas', sessionId: sid, path: 'app.js' });
    assert.equal(readRes.ok, true);
    assert.equal(readRes.worktreeEpoch, 1);

    const globRes = manager.listFiles({ workspaceId: 'ws_cas', sessionId: sid });
    assert.equal(globRes.ok, true);
    assert.equal(globRes.worktreeEpoch, 1);

    const grepRes = manager.grepFiles({ workspaceId: 'ws_cas', sessionId: sid, pattern: 'const v' });
    assert.equal(grepRes.ok, true);
    assert.equal(grepRes.worktreeEpoch, 1);

    // Capture checkpoint at epoch 1
    const cp = manager.captureTurnCheckpoint({ workspaceId: 'ws_cas', sessionId: sid, label: 'ep1' });
    assert.equal(cp.ok, true);

    // Stale expectedEpoch=0 fails closed on write/edit/patch/rollback/rewind without changing disk or epoch
    const staleWrite = manager.writeFile({
      workspaceId: 'ws_cas',
      sessionId: sid,
      path: 'app.js',
      content: 'export const v = 999;\n',
      expectedEpoch: 0,
    });
    assert.equal(staleWrite.ok, false);
    assert.equal(staleWrite.status, 409);
    assert.equal(staleWrite.conflict, true);

    const staleEdit = manager.editFile({
      workspaceId: 'ws_cas',
      sessionId: sid,
      path: 'app.js',
      oldText: 'v = 1',
      newText: 'v = 2',
      expectedEpoch: 0,
    });
    assert.equal(staleEdit.ok, false);
    assert.equal(staleEdit.status, 409);

    const patchText = [
      '*** Begin Patch',
      '*** Update File: app.js',
      '@@',
      '-export const v = 1;',
      '+export const v = 2;',
      '*** End Patch',
    ].join('\n');

    // dryRun patch succeeds even with stale expectedEpoch because it does not mutate disk
    const dryPatch = manager.applyPatch({
      workspaceId: 'ws_cas',
      sessionId: sid,
      patch: patchText,
      dryRun: true,
      expectedEpoch: 0,
    });
    assert.equal(dryPatch.ok, true);

    const stalePatch = manager.applyPatch({
      workspaceId: 'ws_cas',
      sessionId: sid,
      patch: patchText,
      expectedEpoch: 0,
    });
    assert.equal(stalePatch.ok, false);
    assert.equal(stalePatch.status, 409);

    const staleRb = manager.rollbackSessionFile({
      workspaceId: 'ws_cas',
      sessionId: sid,
      path: 'app.js',
      version: 'base',
      expectedEpoch: 0,
    });
    assert.equal(staleRb.ok, false);
    assert.equal(staleRb.status, 409);

    const staleRewind = manager.rewindToCheckpoint({
      workspaceId: 'ws_cas',
      sessionId: sid,
      checkpointId: cp.checkpoint.checkpointId,
      expectedEpoch: 0,
    });
    assert.equal(staleRewind.ok, false);
    assert.equal(staleRewind.status, 409);

    // Disk and epoch remain untouched after all rejected stale mutations
    assert.equal(manager.getWorktreeEpoch('ws_cas', sid).worktreeEpoch, 1);
    assert.equal(manager.readFile({ workspaceId: 'ws_cas', sessionId: sid, path: 'app.js' }).content, 'export const v = 1;\n');

    // Matching expectedEpoch=1 succeeds and bumps epoch to 2
    const okEdit = manager.editFile({
      workspaceId: 'ws_cas',
      sessionId: sid,
      path: 'app.js',
      oldText: 'v = 1',
      newText: 'v = 2',
      expectedEpoch: 1,
    });
    assert.equal(okEdit.ok, true);
    assert.equal(okEdit.worktreeEpoch, 2);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
