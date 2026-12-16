import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VM_EXEC_ALLOWED_COMMANDS } from '../web/lib/sandbox-core.mjs';
import {
  CODING_TOOL_NAMES,
  CODING_WRITE_TOOL_NAMES,
  VM_DEV_EXEC_ALLOWED_COMMANDS,
  getCodingToolDeclarations,
  isCodingTool,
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

test('coding-session-core declarations cover coding lifecycle and mark code_git_pr as HITL write', () => {
  const decls = getCodingToolDeclarations();
  assert.equal(decls.length, 5);
  for (const d of decls) {
    assert.equal(isCodingTool(d.name), true);
    assert.ok(CODING_TOOL_NAMES.has(d.name));
  }
  assert.equal(isCodingTool('search_kb_hybrid'), false);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_git_pr'), true);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_diagnostics'), false);
});

test('createCodingSessionManager provisions worktrees, enforces command allowlists, detects syntax errors, diffs, rolls back, and cleans up', async () => {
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

    // Write valid JS and syntax-broken JS inside worktreeDir
    fs.writeFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'export const sum = (a, b) => a + b;\n', 'utf8');
    fs.writeFileSync(path.join(session.worktreeDir, 'bad.mjs'), 'export const broken = (\n', 'utf8');

    // Run native diagnostics -> must detect syntax error in bad.mjs
    const diag = await manager.runDiagnostics({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diag.ok, true);
    assert.ok(diag.errorCount >= 1);
    assert.ok(diag.diagnostics.some(d => d.path === 'bad.mjs' && d.severity === 'error'));

    // Execute allowlisted git status inside worktree
    const execRes = await manager.execInSession({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      command: 'git',
      args: ['status', '--short'],
    });
    assert.equal(execRes.ok, true);
    assert.match(execRes.stdout, /bad\.mjs/);

    // Track diff & FeAVL revision history + rollback
    const diffRes = await manager.getDiff({ workspaceId: 'ws_unit', sessionId: session.sessionId });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.files.some(f => f.path === 'bad.mjs'));

    fs.writeFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'export const sum = (a, b) => a + b + 1;\n', 'utf8');
    const hist = manager.getFileHistory({ workspaceId: 'ws_unit', sessionId: session.sessionId, path: 'ok.mjs' });
    assert.equal(hist.ok, true);
    assert.ok(hist.versions.length >= 2);
    const revDiff = manager.diffSessionFileVersions({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      fromVersion: hist.versions[0].version,
      toVersion: 'latest',
    });
    assert.equal(revDiff.ok, true);

    const rb = manager.rollbackSessionFile({
      workspaceId: 'ws_unit',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      version: hist.versions[0].version,
    });
    assert.equal(rb.ok, true);
    assert.equal(fs.readFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'utf8'), 'export const sum = (a, b) => a + b;\n');

    const closed = await manager.closeSession({ workspaceId: 'ws_unit', sessionId: session.sessionId, removeBranch: true });
    assert.equal(closed.ok, true);
    assert.equal(fs.existsSync(session.worktreeDir), false);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
