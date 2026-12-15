import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';

import {
  FEAVL_MERSENNE_PRIME,
  createFeavlStore,
  fromText,
  toText,
  charAt,
  substring,
  joinAvl,
  concatAvl,
  splitAvl,
  insertAt,
  deleteRange,
  replaceRange,
  applyMinimalPatch,
  hashString61,
  feavlSliceHash61,
  feavlEquals,
  feavlLce,
  feavlLcp,
  feavlLcs,
  computeFeavlLineDiff,
  exportFeavlGrammarSnapshot,
  hydrateFeavlGrammarSnapshot,
  createFeavlDocHistoryStore,
  createSqlFeavlDocRevisionStore,
  getFeavlNode,
} from '../web/lib/feavl-core.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';
import { wrapNodeSqlite } from '../web/lib/edge-storage-core.mjs';

function assertAvlInvariants(store, rootId) {
  if (!rootId) return { ok: true, height: 0, length: 0 };
  const node = getFeavlNode(store, rootId);
  assert.ok(node, `Missing node ${rootId}`);
  if (node.kind === 'leaf') {
    assert.equal(node.height, 1);
    assert.equal(node.length, node.text.length);
    assert.equal(node.hash61, hashString61(node.text));
    return { height: 1, length: node.text.length };
  }
  const left = assertAvlInvariants(store, node.leftId);
  const right = assertAvlInvariants(store, node.rightId);
  assert.ok(
    Math.abs(left.height - right.height) <= 1,
    `AVL balance violated at ${rootId}: left=${left.height}, right=${right.height}`
  );
  assert.equal(node.height, Math.max(left.height, right.height) + 1);
  assert.equal(node.length, left.length + right.length);
  return { height: node.height, length: node.length };
}

test('FeAVL persistent AVL operations maintain balance invariants, immutability, and Mersenne hash associativity', () => {
  const store = createFeavlStore();
  const baseText = Array.from({ length: 48 }, (_, i) => `line_${i}: alpha_beta_gamma_${i * 7}\n`).join('');
  const v1 = fromText(store, baseText);
  assertAvlInvariants(store, v1);
  assert.equal(toText(store, v1), baseText);
  assert.equal(getFeavlNode(store, v1).hash61, hashString61(baseText));
  assert.ok(getFeavlNode(store, v1).hash61 < FEAVL_MERSENNE_PRIME);

  // Persistent edits preserve v1 untouched
  const v2 = insertAt(store, v1, 140, '/* INSERTED SPAN */\n');
  assertAvlInvariants(store, v2);
  assert.equal(toText(store, v1), baseText);
  const expectedV2 = baseText.slice(0, 140) + '/* INSERTED SPAN */\n' + baseText.slice(140);
  assert.equal(toText(store, v2), expectedV2);

  const v3 = deleteRange(store, v2, 60, 120);
  assertAvlInvariants(store, v3);
  const expectedV3 = expectedV2.slice(0, 60) + expectedV2.slice(120);
  assert.equal(toText(store, v3), expectedV3);
  assert.equal(toText(store, v2), expectedV2);

  const v4 = replaceRange(store, v3, 300, 360, '<<REPLACED_BLOCK>>');
  assertAvlInvariants(store, v4);
  const expectedV4 = expectedV3.slice(0, 300) + '<<REPLACED_BLOCK>>' + expectedV3.slice(360);
  assert.equal(toText(store, v4), expectedV4);

  // splitAvl / concatAvl round-trip & associative substring hashes
  const { leftId: left, rightId: right } = splitAvl(store, v4, 211);
  assertAvlInvariants(store, left);
  assertAvlInvariants(store, right);
  const rejoined = concatAvl(store, left, right);
  assertAvlInvariants(store, rejoined);
  assert.equal(feavlEquals(store, v4, rejoined), true);
  assert.equal(joinAvl(store, left, right), rejoined);

  for (const [start, end] of [
    [0, 17],
    [13, 199],
    [140, 260],
    [299, expectedV4.length],
  ]) {
    assert.equal(substring(store, v4, start, end), expectedV4.slice(start, end));
    assert.equal(feavlSliceHash61(store, v4, start, end), hashString61(expectedV4.slice(start, end)));
  }
  assert.equal(charAt(store, v4, 15), expectedV4[15]);
});

test('FeAVL O(1) equality, dynamic LCE/LCP/LCS, and in-memory unified diffs work cleanly', () => {
  const store = createFeavlStore();
  const docA = [
    '# Quant Topic Notes',
    ...Array.from({ length: 40 }, (_, i) => `Rule ${i}: Keep ratio normalized to 100 units.`),
    'Target: Revise mixtures replacement formula.',
    ...Array.from({ length: 40 }, (_, i) => `Practice ${i}: Solved with accuracy ${(80 + i) % 100}%.`),
  ].join('\n');

  const baseRoot = fromText(store, docA);
  const clonedRoot = fromText(store, docA);
  assert.equal(feavlEquals(store, baseRoot, clonedRoot), true);

  const docB = docA.replace(
    'Target: Revise mixtures replacement formula.',
    'Target: Master mixtures replacement AND alligation shortcut.\nFollow-up: Drill 15 timed sets.'
  );
  const patched = applyMinimalPatch(store, baseRoot, docB);
  assert.equal(patched.changed, true);
  assertAvlInvariants(store, patched.rootId);
  assert.equal(feavlEquals(store, baseRoot, patched.rootId), false);

  const expectedLcp = docA.indexOf('Revise');
  assert.equal(feavlLcp(store, baseRoot, patched.rootId), expectedLcp);
  assert.equal(feavlLce(store, baseRoot, 0, patched.rootId, 0), expectedLcp);

  const tailOffsetA = docA.indexOf('Practice 0:');
  const tailOffsetB = docB.indexOf('Practice 0:');
  const lceTail = feavlLce(store, baseRoot, tailOffsetA, patched.rootId, tailOffsetB);
  assert.equal(lceTail, docA.length - tailOffsetA);

  const lcs = feavlLcs(store, baseRoot, patched.rootId, { excludePrefix: expectedLcp });
  assert.ok(lcs >= docA.length - tailOffsetA);

  const diff = computeFeavlLineDiff(store, baseRoot, patched.rootId, {
    filePath: 'core/Quant.md',
    contextLines: 2,
  });
  assert.equal(diff.equal, false);
  assert.equal(diff.deletions, 1);
  assert.equal(diff.additions, 2);
  assert.match(diff.rawDiff, /-Target: Revise mixtures replacement formula\./);
  assert.match(diff.rawDiff, /\+Target: Master mixtures replacement AND alligation shortcut\./);
  assert.match(diff.rawDiff, /\+Follow-up: Drill 15 timed sets\./);
});

test('FeAVL grammar compression deduplicates shared subtrees and SQLite revision store survives cache reset', () => {
  const hist = createFeavlDocHistoryStore({ maxVersionsPerDoc: 16 });
  const bigBody = Array.from({ length: 120 }, (_, i) => `Section ${i}: Deterministic FeAVL persistent rope storage benchmark row #${i}\n`).join('');
  hist.commitVersion('notes/bench.md', bigBody, { source: 'base' });
  for (let i = 1; i <= 8; i++) {
    const edited = bigBody.replace(`row #${i * 10}\n`, `row #${i * 10} [REV ${i}]\n`);
    hist.commitVersion('notes/bench.md', edited, { source: `edit_${i}` });
  }
  // Duplicate identical commit is deduplicated in O(1)
  const dup = hist.commitVersion('notes/bench.md', hist.getVersionText('notes/bench.md', 'latest').content, { source: 'noop' });
  assert.equal(dup.deduplicated, true);

  const stats = hist.getStats('notes/bench.md');
  assert.equal(stats.totalVersions, 9);
  assert.equal(stats.dedupedCommits, 1);
  assert.ok(stats.compressionRatio > 2, `Expected >2x grammar compression across 9 versions, got ${stats.compressionRatio}`);

  const exported = hist.exportDocGrammar('notes/bench.md');
  const hydratedStore = createFeavlStore();
  const rehydrated = hydrateFeavlGrammarSnapshot(exported.snapshot, hydratedStore);
  assert.equal(rehydrated.roots.length, 9);
  assert.equal(toText(hydratedStore, rehydrated.roots[0]), bigBody);

  // SQLite persistent store round-trip across cache reset
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE IF NOT EXISTS workspace_docs (key_path TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT NOT NULL);');
  const sql = wrapNodeSqlite(db);
  const revStore = createSqlFeavlDocRevisionStore({ sql, maxVersionsPerDoc: 12 });
  revStore.commitDoc({ keyPath: 'core/Test.md', content: '# Test v1\nAlpha\n', source: 'init' });
  revStore.commitDoc({ keyPath: 'core/Test.md', content: '# Test v1\nAlpha\nBeta\n', source: 'edit' });

  revStore.resetMemoryCache();
  const afterResetHistory = revStore.listHistory('core/Test.md');
  assert.equal(afterResetHistory.versions.length, 2);
  const afterResetDiff = revStore.diffVersions('core/Test.md', 1, 2);
  assert.equal(afterResetDiff.ok, true);
  assert.equal(afterResetDiff.additions, 1);
  assert.match(afterResetDiff.rawDiff, /\+Beta/);
  db.close();
});

test('FeAVL integrates into coding worktree histories + rollback, express sandbox histories, and server-edge /docs/* routes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-feavl-int-'));
  try {
    // 1. Coding worktree session FeAVL history & rollback
    const manager = createCodingSessionManager({
      defaultBaseDir: path.join(tmpRoot, 'coding-ws'),
      dataDir: path.join(tmpRoot, 'coding-data'),
    });
    const started = await manager.startSession({ workspaceId: 'ws_feavl', title: 'FeAVL edit trace' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    const w1 = await manager.writeFileInSession({
      workspaceId: 'ws_feavl',
      sessionId: sid,
      path: 'calc.mjs',
      content: 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n',
    });
    assert.equal(w1.ok, true);
    assert.ok(w1.feavl.version >= 2);

    await manager.writeFileInSession({
      workspaceId: 'ws_feavl',
      sessionId: sid,
      path: 'calc.mjs',
      content: 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\nexport const sub = (a, b) => a - b;\n',
    });

    const histOut = manager.getFileHistory({ workspaceId: 'ws_feavl', sessionId: sid, path: 'calc.mjs' });
    assert.equal(histOut.ok, true);
    assert.equal(histOut.versions.length, 3); // empty base + 2 agent edits

    const diffVer = manager.diffSessionFileVersions({
      workspaceId: 'ws_feavl',
      sessionId: sid,
      path: 'calc.mjs',
      fromVersion: 2,
      toVersion: 3,
    });
    assert.equal(diffVer.ok, true);
    assert.equal(diffVer.additions, 1);
    assert.match(diffVer.rawDiff, /\+export const sub/);

    const diffSummary = await manager.getDiff({ workspaceId: 'ws_feavl', sessionId: sid });
    assert.equal(diffSummary.ok, true);
    assert.equal(diffSummary.feavl.totalVersions, 3);

    const rb = manager.rollbackSessionFile({ workspaceId: 'ws_feavl', sessionId: sid, path: 'calc.mjs', version: 2 });
    assert.equal(rb.ok, true);
    assert.equal(rb.restoredFromVersion, 2);
    assert.equal(fs.readFileSync(path.join(started.session.worktreePath, 'calc.mjs'), 'utf8').includes('sub'), false);
    manager.dispose();

    // 2. Sandbox runtime FeAVL file history & diff
    const sandbox = createExpressSandboxRuntime({
      baseDir: path.join(tmpRoot, 'sb-ws'),
      snapshotsDir: path.join(tmpRoot, 'sb-snaps'),
      allowUnisolatedDev: true,
    });
    const wr = await sandbox.writeFile('alpha', 'notes/draft.md', 'Line 1\nLine 2\n');
    assert.equal(wr.ok, true);
    assert.equal(wr.feavl.version, 1);
    const ed = await sandbox.editFile('alpha', 'notes/draft.md', 'Line 2', 'Line 2 updated');
    assert.equal(ed.ok, true);
    assert.equal(ed.feavl.version, 2);
    const sbDiff = sandbox.diffFileVersions('alpha', 'notes/draft.md', 1, 2);
    assert.equal(sbDiff.ok, true);
    assert.equal(sbDiff.additions, 1);
    assert.equal(sbDiff.deletions, 1);
    sandbox.dispose();

    // 3. server-edge /docs/* + seed-core
    const edgeRoot = path.join(tmpRoot, 'edge-root');
    fs.mkdirSync(path.join(edgeRoot, 'core'), { recursive: true });
    fs.writeFileSync(path.join(edgeRoot, 'core', 'Sample Notes.md'), '# Sample\nFirst line\n', 'utf8');
    const edge = createLocalEdgeRouter({ dbPath: ':memory:', rootDir: edgeRoot, startScheduler: false });
    const app = express();
    app.use(express.json());
    app.use('/api/edge', edge.router);
    const srv = http.createServer(app);
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const origin = `http://127.0.0.1:${port}`;
    const baseUrl = `${origin}/api/edge`;
    try {
      const boot = await fetch(`${baseUrl}/auth/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ passcode: 'feavl-edge-secret', label: 'Test' }),
      });
      assert.equal(boot.status, 201);
      const cookie = String(boot.headers.get('set-cookie') || '').split(';')[0];

      const seedRes = await fetch(`${baseUrl}/docs/seed-core`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: origin },
      });
      assert.equal(seedRes.status, 200);
      const seedJson = await seedRes.json();
      assert.equal(seedJson.seeded.some(s => s.keyPath === 'core/Sample Notes.md' && s.version === 1), true);

      const c1 = await fetch(`${baseUrl}/docs/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
        body: JSON.stringify({
          keyPath: 'core/Sample Notes.md',
          content: '# Sample\nFirst line\nSecond line via FeAVL\n',
          source: 'unit_test',
          reason: 'Add second line',
        }),
      });
      assert.equal(c1.status, 200);
      const c1Json = await c1.json();
      assert.equal(c1Json.version, 2);

      const histRes = await fetch(`${baseUrl}/docs/history?keyPath=${encodeURIComponent('core/Sample Notes.md')}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(histRes.status, 200);
      const histJson = await histRes.json();
      assert.equal(histJson.versions.length, 2);

      const diffRes = await fetch(`${baseUrl}/docs/diff?keyPath=${encodeURIComponent('core/Sample Notes.md')}&from=1&to=2`, {
        headers: { Cookie: cookie },
      });
      assert.equal(diffRes.status, 200);
      const diffJson = await diffRes.json();
      assert.equal(diffJson.additions, 1);
      assert.match(diffJson.rawDiff, /\+Second line via FeAVL/);
    } finally {
      edge.close();
      await new Promise(r => srv.close(r));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
