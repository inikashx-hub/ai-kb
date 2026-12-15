import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VM_EXEC_ALLOWED_COMMANDS } from '../web/lib/sandbox-core.mjs';
import {
  VM_DEV_EXEC_ALLOWED_COMMANDS,
  buildLspJsonRpcFrame,
  createLspStreamParser,
  normalizeLspDiagnostics,
  parseFallbackCheckDiagnostics,
  parseGitDiffSummary,
  parseGithubRepoSlug,
  validateCodingCommand,
} from '../web/lib/coding-session-core.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';

test('VM_DEV_EXEC_ALLOWED_COMMANDS unlocks dev toolchain without weakening sandbox vm_exec', () => {
  assert.equal(VM_EXEC_ALLOWED_COMMANDS.has('git'), false);
  assert.equal(VM_EXEC_ALLOWED_COMMANDS.has('npm'), false);
  assert.ok(VM_DEV_EXEC_ALLOWED_COMMANDS.has('git'));
  assert.ok(VM_DEV_EXEC_ALLOWED_COMMANDS.has('npm'));
  assert.ok(VM_DEV_EXEC_ALLOWED_COMMANDS.has('npx'));
  assert.ok(VM_DEV_EXEC_ALLOWED_COMMANDS.has('node'));
  assert.ok(VM_DEV_EXEC_ALLOWED_COMMANDS.has('python3'));
});

test('validateCodingCommand enforces strict allowlist, blocks shell injection and unsafe git/npm subcommands', () => {
  const okGit = validateCodingCommand('git', ['status', '--short']);
  assert.equal(okGit.ok, true);

  assert.equal(validateCodingCommand('bash', ['-lc', 'whoami']).ok, false);
  assert.equal(validateCodingCommand('git', ['status', '; rm -rf /']).ok, false);
  assert.equal(validateCodingCommand('git', ['push', 'origin', 'main']).ok, false);
  assert.equal(validateCodingCommand('npm', ['publish']).ok, false);
  assert.equal(validateCodingCommand('node', ['-e', 'process.exit(1)']).ok, false);
  assert.equal(validateCodingCommand('python3', ['-c', 'import os']).ok, false);
  assert.equal(validateCodingCommand('cat', ['../../etc/passwd']).ok, false);
  assert.equal(validateCodingCommand('git', ['status'], { cwd: '../outside' }).ok, false);
});

test('LSP JSON-RPC framing, chunked stream parsing, diagnostic normalizers, and diff/PR parsers', () => {
  const received = [];
  const parser = createLspStreamParser(msg => received.push(msg));
  const frame1 = buildLspJsonRpcFrame({ jsonrpc: '2.0', id: 1, result: { ok: true } });
  const frame2 = buildLspJsonRpcFrame({
    jsonrpc: '2.0',
    method: 'textDocument/publishDiagnostics',
    params: { uri: 'file:///repo/app.ts', diagnostics: [] },
  });
  const combined = Buffer.concat([frame1, frame2]);
  // Feed in awkward tiny slices to test boundary reassembly
  for (let i = 0; i < combined.length; i += 7) {
    parser.push(combined.subarray(i, i + 7));
  }
  assert.equal(received.length, 2);
  assert.equal(received[0].id, 1);
  assert.equal(received[1].method, 'textDocument/publishDiagnostics');

  const norm = normalizeLspDiagnostics('file:///repo/src/a.ts', [
    {
      severity: 1,
      range: { start: { line: 4, character: 2 }, end: { line: 4, character: 8 } },
      message: 'Cannot find name foo',
      code: '2304',
      source: 'typescript',
    },
  ]);
  assert.equal(norm[0].file, '/repo/src/a.ts');
  assert.equal(norm[0].line, 5);
  assert.equal(norm[0].column, 3);
  assert.equal(norm[0].severity, 'error');

  const nodeErr = parseFallbackCheckDiagnostics(
    'broken.mjs',
    '/tmp/broken.mjs:2\nconst x = ;\n          ^\nSyntaxError: Unexpected token \';\'',
    'node --check'
  );
  assert.equal(nodeErr.length, 1);
  assert.equal(nodeErr[0].line, 2);
  assert.match(nodeErr[0].message, /SyntaxError/);

  const diff = parseGitDiffSummary(
    'diff --git a/src/util.js b/src/util.js\nindex 111..222 100644\n--- a/src/util.js\n+++ b/src/util.js\n@@ -1,2 +1,3 @@\n export const a = 1;\n+export const b = 2;\n-export const c = 3;\n',
    ' M src/util.js\n?? newfile.txt\n'
  );
  assert.equal(diff.totalFiles, 2);
  assert.equal(diff.totalAdditions, 1);
  assert.equal(diff.totalDeletions, 1);

  assert.deepEqual(parseGithubRepoSlug('https://github.com/acme/project.git'), { owner: 'acme', repo: 'project' });
  assert.deepEqual(parseGithubRepoSlug('git@github.com:acme/project.git'), { owner: 'acme', repo: 'project' });
  assert.equal(parseGithubRepoSlug('https://evil.example.com/acme/project.git'), null);
});

test('createCodingSessionManager provisions git worktrees, runs commands, detects syntax errors via fallback check, diffs, and cleans up', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-coding-test-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');

  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_unit', title: 'Add helper test' });
    assert.equal(started.ok, true);
    const { session } = started;
    assert.ok(session.sessionId);
    assert.ok(session.branch.startsWith('agent/'));
    assert.equal(fs.existsSync(session.worktreePath), true);

    // Write valid JS and syntax-broken JS
    const w1 = await manager.writeFileInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      content: 'export const sum = (a, b) => a + b;\n',
    });
    assert.equal(w1.ok, true);

    const w2 = await manager.writeFileInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'bad.mjs',
      content: 'export const broken = (\n',
    });
    assert.equal(w2.ok, true);

    // Run native diagnostics -> must detect error in bad.mjs
    const diag = await manager.runDiagnostics({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diag.ok, true);
    assert.ok(diag.errorCount >= 1);
    assert.ok(diag.diagnostics.some(d => d.file === 'bad.mjs' && d.severity === 'error'));

    // Execute allowlisted git status & node inside worktree
    const execRes = await manager.execInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      command: 'git',
      args: ['status', '--short'],
    });
    assert.equal(execRes.ok, true);
    assert.match(execRes.stdout, /bad\.mjs/);

    const diffRes = await manager.getDiff({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.files.some(f => f.path === 'bad.mjs'));

    const closed = await manager.closeSession({ workspaceId: 'ws_unit', sessionId: session.sessionId, removeBranch: true });
    assert.equal(closed.ok, true);
    assert.equal(fs.existsSync(session.worktreePath), false);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
