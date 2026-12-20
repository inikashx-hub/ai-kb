import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCodingSessionManager } from '../server-coding.mjs';

test('P2(1): lifted repo/file/copy/patch/write caps work without silent truncation', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-p2-caps-'));
  const repoDir = path.join(tmpRoot, 'ws_p2');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@aikb.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'AI KB Test'], { cwd: repoDir });

  // Create 900 files to exceed the old 800-file walk cap in listFiles.
  const filesDir = path.join(repoDir, 'src');
  fs.mkdirSync(filesDir, { recursive: true });
  for (let i = 0; i < 900; i += 1) {
    fs.writeFileSync(path.join(filesDir, `mod_${String(i).padStart(4, '0')}.js`), `export const v = ${i};\n`);
  }
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init 900 files'], { cwd: repoDir });

  const capturedVmCalls = [];
  const mockMicroVm = {
    isAvailable: () => true,
    executeVmTool: async (toolName, payload) => {
      capturedVmCalls.push({ toolName, payload });
      return { ok: true, exitCode: 0, stdout: 'vm-compound-ok\n', stderr: '' };
    },
  };

  const manager = createCodingSessionManager({
    defaultBaseDir: tmpRoot,
    dataDir,
    microVmWorker: mockMicroVm,
  });

  try {
    const started = await manager.startSession({ workspaceId: 'ws_p2', title: 'P2 Caps Test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    // 1. listFiles walks past old 800 cap and returns all 900 files with truncated=false.
    const listed = manager.listFiles({ workspaceId: 'ws_p2', sessionId: sid, maxResults: 1000 });
    assert.equal(listed.ok, true);
    assert.equal(listed.totalWalked, 900);
    assert.equal(listed.totalMatched, 900);
    assert.equal(listed.truncated, false);

    // 2. writeFile accepts >512 KB files (700 KB) and rejects >4 MB with clear error.
    const largeOk = 'x'.repeat(700 * 1024);
    const wrOk = manager.writeFile({ workspaceId: 'ws_p2', sessionId: sid, path: 'large.txt', content: largeOk });
    assert.equal(wrOk.ok, true);
    assert.equal(wrOk.bytes, 700 * 1024);

    const tooLarge = 'y'.repeat(4 * 1024 * 1024 + 1024);
    const wrFail = manager.writeFile({ workspaceId: 'ws_p2', sessionId: sid, path: 'huge.txt', content: tooLarge });
    assert.equal(wrFail.ok, false);
    assert.equal(wrFail.status, 400);
    assert.match(wrFail.error, /4 MB/i);

    // 3. getDiff preserves patches >120 KB (e.g. ~200 KB) without silent slicing.
    const trackedPath = 'big_diff.txt';
    const bigLines = Array.from({ length: 4000 }, (_, i) => `line_${i}_${'a'.repeat(48)}`).join('\n') + '\n';
    fs.writeFileSync(path.join(started.session.worktreeDir, trackedPath), bigLines, 'utf8');
    execFileSync('git', ['add', trackedPath], { cwd: started.session.worktreeDir });
    execFileSync('git', ['commit', '-m', 'add big file'], { cwd: started.session.worktreeDir });
    const updatedLines = Array.from({ length: 4000 }, (_, i) => `mod_${i}_${'b'.repeat(48)}`).join('\n') + '\n';
    manager.writeFile({ workspaceId: 'ws_p2', sessionId: sid, path: trackedPath, content: updatedLines });

    const diffRes = await manager.getDiff({ workspaceId: 'ws_p2', sessionId: sid });
    assert.equal(diffRes.ok, true);
    assert.ok(diffRes.patch.length > 200_000, `Expected full patch > 200KB, got ${diffRes.patch.length}`);
    assert.equal(diffRes.patchTruncated, false);

    // 4. getSandboxStatus reports lifted limits and sandbox metadata.
    const sb = manager.getSandboxStatus({ workspaceId: 'ws_p2' });
    assert.equal(sb.limits.listFilesWalkCap, 10_000);
    assert.equal(sb.limits.nonGitCopyMaxFiles, 2_000);
    assert.equal(sb.limits.maxWriteBytes, 4 * 1024 * 1024);
    assert.equal(sb.limits.maxPatchBytes, 2 * 1024 * 1024);
    assert.equal(sb.allowlistEnforcedWhenUnsandboxed, true);

    // 5. Sandboxed execution (MicroVM active) bypasses static allowlist and runs compound shell commands.
    // Unapproved arbitrary compound command is gated by permission policy (409), NOT static allowlist (400).
    const askCompound = await manager.execInSession({
      workspaceId: 'ws_p2',
      sessionId: sid,
      commandLine: 'FOO=1 python3 -c "print(1)" | cat && echo done',
    });
    assert.equal(askCompound.ok, false);
    assert.equal(askCompound.status, 409);
    assert.equal(askCompound.requiresApproval, true);

    const execCompound = await manager.execInSession({
      workspaceId: 'ws_p2',
      sessionId: sid,
      commandLine: 'FOO=1 python3 -c "print(1)" | cat && echo done',
      approved: true,
    });
    assert.equal(execCompound.ok, true, JSON.stringify(execCompound));
    assert.equal(execCompound.sandboxBackend, 'microvm_worker');
    assert.equal(capturedVmCalls.length, 1);
    assert.equal(capturedVmCalls[0].payload.command, 'sh');
    assert.equal(capturedVmCalls[0].payload.args[0], '-lc');
    assert.match(capturedVmCalls[0].payload.commandLine, /python3/);
    assert.match(capturedVmCalls[0].payload.commandLine, /&& echo done/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2(1): non-git startSession fallback copies more than 150 files', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-p2-nongit-'));
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const virtualFiles = new Map();
  for (let i = 0; i < 200; i += 1) {
    virtualFiles.set(`app/f_${String(i).padStart(3, '0')}.js`, `export const n = ${i};\n`);
  }
  const fakeSandboxRuntime = {
    listFiles: async () => ({
      ok: true,
      files: Array.from(virtualFiles.keys()).map(p => ({ path: p, type: 'file' })),
    }),
    readFile: async (_ws, relPath) => ({
      ok: true,
      content: virtualFiles.get(relPath),
    }),
  };

  const manager = createCodingSessionManager({
    defaultBaseDir: path.join(tmpRoot, 'no_git_here'),
    dataDir,
    sandboxRuntime: fakeSandboxRuntime,
  });

  try {
    const started = await manager.startSession({ workspaceId: 'ws_nongit', title: 'Non-git 200 files' });
    assert.equal(started.ok, true);
    const listed = manager.listFiles({
      workspaceId: 'ws_nongit',
      sessionId: started.session.sessionId,
      maxResults: 500,
    });
    assert.equal(listed.ok, true);
    assert.equal(listed.totalMatched, 200);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
