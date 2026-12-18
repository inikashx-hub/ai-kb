import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VM_EXEC_ALLOWED_COMMANDS } from '../web/lib/sandbox-core.mjs';
import {
  CODING_READ_TOOL_NAMES,
  CODING_TOOL_NAMES,
  CODING_WRITE_TOOL_NAMES,
  VM_DEV_EXEC_ALLOWED_COMMANDS,
  applyHunksToText,
  getCodingToolDeclarations,
  isCodingReadTool,
  isCodingTool,
  matchCodingGlob,
  parseCodexOrUnifiedPatch,
  parseUnifiedDiffFiles,
  splitCodingShellCommand,
} from '../web/lib/coding-session-core.mjs';
import { buildConversationMessagesFromNodes, parseSlashCommand } from '../web/lib/project-core.mjs';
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

test('coding-session-core declarations cover full 12-tool lifecycle and mark only code_git_pr as HITL write', () => {
  const decls = getCodingToolDeclarations();
  assert.equal(decls.length, 12);
  for (const d of decls) {
    assert.equal(isCodingTool(d.name), true);
    assert.ok(CODING_TOOL_NAMES.has(d.name));
  }
  assert.equal(isCodingTool('search_kb_hybrid'), false);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_git_pr'), true);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_write_file'), false);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_diagnostics'), false);
  for (const readName of ['code_glob', 'code_grep', 'code_read_file', 'code_diagnostics', 'code_diff']) {
    assert.equal(CODING_READ_TOOL_NAMES.has(readName), true);
    assert.equal(isCodingReadTool(readName), true);
  }
  assert.equal(isCodingReadTool('code_edit_file'), false);
});

test('pure helpers: glob matcher, shell splitter, patch parsers, hunk applicator, diff parser, and multi-turn conversation builder', () => {
  assert.equal(matchCodingGlob('src/web/features/tutor-coding.ts', 'src/**/*.ts'), true);
  assert.equal(matchCodingGlob('src/web/features/tutor-coding.ts', '*.{ts,tsx}'), true);
  assert.equal(matchCodingGlob('src/web/features/tutor-coding.ts', '*.py'), false);

  const parsedCmd = splitCodingShellCommand(`git commit -m "fix: handle 'quotes' cleanly" --no-verify`);
  assert.equal(parsedCmd.command, 'git');
  assert.deepEqual(parsedCmd.args, ['commit', '-m', "fix: handle 'quotes' cleanly", '--no-verify']);

  // Codex patch parsing (update + add + delete)
  const codexPatch = [
    '*** Begin Patch',
    '*** Update File: src/app.ts',
    '@@ const a = 1',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 42;',
    '*** Add File: src/new.ts',
    '+export const added = true;',
    '*** Delete File: src/old.ts',
    '*** End Patch',
  ].join('\n');
  const codexParsed = parseCodexOrUnifiedPatch(codexPatch);
  assert.equal(codexParsed.ok, true);
  assert.equal(codexParsed.format, 'codex');
  assert.equal(codexParsed.files.length, 3);
  assert.equal(codexParsed.files[0].op, 'update');
  assert.equal(codexParsed.files[1].op, 'add');
  assert.match(codexParsed.files[1].content, /added = true/);
  assert.equal(codexParsed.files[2].op, 'delete');

  const applied = applyHunksToText('const a = 1;\nconst b = 2;\nconst c = 3;\n', codexParsed.files[0].hunks);
  assert.equal(applied.ok, true);
  assert.equal(applied.text, 'const a = 1;\nconst b = 42;\nconst c = 3;\n');

  const mismatch = applyHunksToText('completely different\n', codexParsed.files[0].hunks);
  assert.equal(mismatch.ok, false);

  // Standard unified diff parsing
  const unified = [
    'diff --git a/foo.txt b/foo.txt',
    '--- a/foo.txt',
    '+++ b/foo.txt',
    '@@ -1,2 +1,2 @@',
    ' line1',
    '-line2',
    '+line2_updated',
  ].join('\n');
  const uniParsed = parseCodexOrUnifiedPatch(unified);
  assert.equal(uniParsed.ok, true);
  assert.equal(uniParsed.format, 'unified');
  const blocks = parseUnifiedDiffFiles(unified);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].filePath, 'foo.txt');
  assert.ok(blocks[0].lines.some(l => l.kind === 'add' && l.text === '+line2_updated'));

  // Slash command & multi-turn builder
  assert.deepEqual(parseSlashCommand('/code fix parser'), { cmd: 'code', arg: 'fix parser' });
  assert.deepEqual(parseSlashCommand('/diff'), { cmd: 'diff', arg: '' });
  assert.deepEqual(parseSlashCommand('/test npm test'), { cmd: 'test', arg: 'npm test' });

  const msgs = buildConversationMessagesFromNodes(
    [
      { id: 'u1', role: 'user', text: 'First question' },
      { id: 'm1', role: 'model', text: 'First answer' },
      { id: 'm_draft', role: 'model', text: 'Thinking...' },
    ],
    'Follow-up question',
    ['m_draft']
  );
  assert.deepEqual(msgs, [
    { role: 'user', text: 'First question' },
    { role: 'model', text: 'First answer' },
    { role: 'user', text: 'Follow-up question' },
  ]);
});

test('createCodingSessionManager supports write/read/edit/patch/glob/grep, ts diagnostics, FeAVL rollback, and worktree isolation', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-coding-test-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');

  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_unit', title: 'Add helper test' });
    assert.equal(started.ok, true);
    const { session } = started;
    assert.ok(session.sessionId);
    assert.ok(session.branch.startsWith('aikb/'));
    assert.equal(fs.existsSync(session.worktreeDir), true);

    // Non-allowlisted shell or escaping cwd is rejected fail-closed
    const blockedCmd = await manager.execInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      command: 'bash',
      args: ['-lc', 'whoami'],
    });
    assert.equal(blockedCmd.ok, false);
    assert.equal(blockedCmd.status, 400);

    const escapedCwd = await manager.execInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      command: 'git',
      args: ['status'],
      cwd: '../outside',
    });
    assert.equal(escapedCwd.ok, false);
    assert.equal(escapedCwd.status, 400);

    // Cross-workspace access is rejected 403
    const crossTenant = await manager.execInSession({
      workspaceId: 'ws_other',
      sessionId: session.sessionId,
      command: 'git',
      args: ['status'],
    });
    assert.equal(crossTenant.ok, false);
    assert.equal(crossTenant.status, 403);

    // Write & read files via coding API
    const wOk = manager.writeFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      content: 'export const sum = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n',
    });
    assert.equal(wOk.ok, true);

    const readSlice = manager.readFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      startLine: 2,
      endLine: 2,
    });
    assert.equal(readSlice.ok, true);
    assert.match(readSlice.numberedContent, /2\s*\|\s*export const mul/);

    // Edit file: unique match vs ambiguous vs missing
    const missingEdit = manager.editFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      oldText: 'does_not_exist',
      newText: 'x',
    });
    assert.equal(missingEdit.ok, false);
    assert.equal(missingEdit.status, 400);

    const ambigEdit = manager.editFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      oldText: 'export const',
      newText: 'export let',
    });
    assert.equal(ambigEdit.ok, false);
    assert.equal(ambigEdit.status, 400);

    const goodEdit = manager.editFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      oldText: 'a + b',
      newText: 'a + b + 1',
    });
    assert.equal(goodEdit.ok, true);
    assert.match(goodEdit.diff, /\+export const sum = \(a, b\) => a \+ b \+ 1;/);

    // Atomic multi-file applyPatch: failing second file must roll back first file change
    const atomicFail = manager.applyPatch({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      patch: [
        '*** Begin Patch',
        '*** Update File: ok.mjs',
        '@@',
        '-export const mul = (a, b) => a * b;',
        '+export const mul = (a, b) => a * b * 2;',
        '*** Update File: missing.mjs',
        '@@',
        '-nope',
        '+yep',
        '*** End Patch',
      ].join('\n'),
    });
    assert.equal(atomicFail.ok, false);
    assert.doesNotMatch(fs.readFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'utf8'), /a \* b \* 2/);

    // Atomic multi-file applyPatch succeeding across update + add
    const atomicOk = manager.applyPatch({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      patch: [
        '*** Begin Patch',
        '*** Update File: ok.mjs',
        '@@',
        '-export const mul = (a, b) => a * b;',
        '+export const mul = (a, b) => a * b * 2;',
        '*** Add File: typed_bad.ts',
        '+const count: number = "not_a_number";',
        '*** End Patch',
      ].join('\n'),
    });
    assert.equal(atomicOk.ok, true);
    assert.equal(atomicOk.appliedFiles.length, 2);

    // Glob & Grep inside worktree
    const globRes = manager.listFiles({ workspaceId: 'ws_unit', sessionId: session.sessionId, pattern: '*.ts' });
    assert.equal(globRes.ok, true);
    assert.ok(globRes.files.some(f => f.path === 'typed_bad.ts'));

    const grepRes = manager.grepFiles({ workspaceId: 'ws_unit', sessionId: session.sessionId, pattern: 'not_a_number', contextLines: 0 });
    assert.equal(grepRes.ok, true);
    assert.equal(grepRes.matches.length, 1);
    assert.equal(grepRes.matches[0].path, 'typed_bad.ts');

    // Write syntax-broken JS too and run diagnostics (TS + JS)
    fs.writeFileSync(path.join(session.worktreeDir, 'bad.mjs'), 'export const broken = (\n', 'utf8');
    const diag = await manager.runDiagnostics({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diag.ok, true);
    assert.ok(diag.errorCount >= 1);
    assert.ok(diag.diagnostics.some(d => d.path === 'bad.mjs' && d.severity === 'error'));
    assert.ok(diag.diagnostics.some(d => d.path === 'typed_bad.ts' && d.severity === 'error'));

    // Execute allowlisted git status inside worktree
    const execRes = await manager.execInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      command: 'git',
      args: ['status', '--short'],
    });
    assert.equal(execRes.ok, true);
    assert.match(execRes.stdout, /bad\.mjs/);

    // Track diff (including untracked files) & FeAVL revision history + rollback
    const diffRes = await manager.getDiff({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.files.some(f => f.path === 'bad.mjs'));
    assert.match(diffRes.patch, /typed_bad\.ts/);

    const hist = manager.getFileHistory({ workspaceId: 'ws_unit', sessionId: session.sessionId, path: 'ok.mjs' });
    assert.equal(hist.ok, true);
    assert.ok(hist.versions.length >= 3);
    const revDiff = manager.diffSessionFileVersions({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      fromVersion: hist.versions[1].version,
      toVersion: 'latest',
    });
    assert.equal(revDiff.ok, true);

    const rb = manager.rollbackSessionFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      version: hist.versions[1].version,
    });
    assert.equal(rb.ok, true);
    assert.equal(
      fs.readFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'utf8'),
      'export const sum = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n'
    );

    const closed = await manager.closeSession({ workspaceId: 'ws_unit', sessionId: session.sessionId, removeBranch: true });
    assert.equal(closed.ok, true);
    assert.equal(fs.existsSync(session.worktreeDir), false);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('createCodingSessionManager supports Step 3 Morae patch dryRun/skipDeletes, previous rollback, and localCommitOnly', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-coding-morae-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');

  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_morae', title: 'Morae forks' });
    assert.equal(started.ok, true);
    const { session } = started;

    manager.writeFile({ workspaceId: 'ws_morae', sessionId: session.sessionId, path: 'alpha.txt', content: 'v1\n' });
    manager.writeFile({ workspaceId: 'ws_morae', sessionId: session.sessionId, path: 'keep.txt', content: 'stay\n' });
    manager.writeFile({ workspaceId: 'ws_morae', sessionId: session.sessionId, path: 'alpha.txt', content: 'v2\n' });

    const patchWithDelete = [
      '*** Begin Patch',
      '*** Update File: alpha.txt',
      '@@',
      '-v2',
      '+v3',
      '*** Delete File: keep.txt',
      '*** End Patch',
    ].join('\n');

    // Dry-run validates without mutating disk
    const dryRes = manager.applyPatch({
      workspaceId: 'ws_morae',
      sessionId: session.sessionId,
      patch: patchWithDelete,
      dryRun: true,
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRunOnly, true);
    assert.equal(fs.readFileSync(path.join(session.worktreeDir, 'alpha.txt'), 'utf8'), 'v2\n');
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'keep.txt')), true);

    // skipDeletes applies updates while preserving deleted target
    const skipDelRes = manager.applyPatch({
      workspaceId: 'ws_morae',
      sessionId: session.sessionId,
      patch: patchWithDelete,
      skipDeletes: true,
    });
    assert.equal(skipDelRes.ok, true);
    assert.deepEqual(skipDelRes.skippedDeletes, ['keep.txt']);
    assert.equal(fs.readFileSync(path.join(session.worktreeDir, 'alpha.txt'), 'utf8'), 'v3\n');
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'keep.txt')), true);

    // Rollback 'previous' steps back 1 revision (v3 -> v2) instead of full base reset
    const prevRb = manager.rollbackSessionFile({
      workspaceId: 'ws_morae',
      sessionId: session.sessionId,
      path: 'alpha.txt',
      version: 'previous',
    });
    assert.equal(prevRb.ok, true);
    assert.equal(fs.readFileSync(path.join(session.worktreeDir, 'alpha.txt'), 'utf8'), 'v2\n');

    // Local commit only succeeds without requiring remote GitHub token/push
    const localCommitRes = await manager.createPullRequestFromSession({
      workspaceId: 'ws_morae',
      sessionId: session.sessionId,
      title: 'chore: save local commit only',
      localCommitOnly: true,
    });
    assert.equal(localCommitRes.ok, true);
    assert.equal(localCommitRes.localCommitOnly, true);
    assert.equal(localCommitRes.commitCreated, true);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
