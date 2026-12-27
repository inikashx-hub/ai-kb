import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodingSessionManager } from '../server-coding.mjs';
import { computePortableBundleDigest } from '../web/lib/coding-session-core.mjs';
import { parseCliArgs } from '../bin/aikb-cli.mjs';

test('Category 4: OS sandbox status, permission modes, pattern rules, approval gate, teleport/resume, IDE config, and CLI arg parsing', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-cat4-'));
  const repoDir = path.join(tmpRoot, 'repo');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@aikb.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'AI KB Test'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'console.log("hello");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

  const manager = createCodingSessionManager({ defaultBaseDir: repoDir, dataDir });
  try {
    const started = await manager.startSession({ workspaceId: 'ws_cat4', title: 'Cat4 Sandbox Test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    // 1. OS Sandbox status
    const sb = manager.getSandboxStatus({ workspaceId: 'ws_cat4' });
    assert.equal(sb.ok, true);
    assert.ok(sb.sandbox.backend);
    assert.equal(sb.policy.mode, 'auto');

    // 2. Manual mode gates non-allowlisted command with 409 requiresApproval
    manager.updatePermissionPolicy({
      workspaceId: 'ws_cat4',
      patch: { mode: 'manual' },
    });
    const askRes = await manager.execInSession({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      command: 'node',
      args: ['-e', 'console.log(42)'],
    });
    assert.equal(askRes.ok, false);
    assert.equal(askRes.status, 409);
    assert.equal(askRes.requiresApproval, true);

    // 3. Explicit approval executes once and reports sandbox backend
    const approvedRes = await manager.execInSession({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      command: 'node',
      args: ['-e', 'console.log(42)'],
      approved: true,
    });
    assert.equal(approvedRes.ok, true);
    assert.match(approvedRes.stdout, /42/);
    assert.ok(approvedRes.sandboxBackend);

    // 4. Hard-block always denies even in auto mode with wildcard allow
    manager.updatePermissionPolicy({
      workspaceId: 'ws_cat4',
      patch: { mode: 'auto', allowRules: ['Bash(*)'] },
    });
    const hardRes = await manager.execInSession({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      command: 'rm',
      args: ['-rf', '/'],
      commandLine: 'rm -rf /',
    });
    assert.equal(hardRes.ok, false);
    assert.equal(hardRes.status, 403);
    assert.equal(hardRes.hardBlocked, true);

    // 5. Fine-grained pattern rule preview
    const previewOk = manager.previewExecPermission({
      workspaceId: 'ws_cat4',
      commandLine: 'npm test --watch',
    });
    assert.equal(previewOk.ok, true);
    assert.equal(previewOk.evaluation.decision, 'allow');

    manager.updatePermissionPolicy({
      workspaceId: 'ws_cat4',
      patch: { mode: 'manual', denyRules: ['Bash(npm publish:*)'] },
    });
    const previewDeny = manager.previewExecPermission({
      workspaceId: 'ws_cat4',
      commandLine: 'npm publish',
    });
    assert.equal(previewDeny.evaluation.decision, 'deny');

    // 6. Teleport & Resume round-trip
    const tp = await manager.createTeleportBundle({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      sourceSurface: 'web',
      targetSurface: 'vscode',
      threadId: 'th_cat4',
      threadTitle: 'Sandbox Debug',
      recentTurns: [{ role: 'user', text: 'Check sandbox policy' }],
    });
    assert.equal(tp.ok, true);
    assert.match(tp.bundle.handoffCode, /^AIKB-/);
    assert.match(tp.cliResumeCommand, /bin\/aikb-cli\.mjs resume/);

    const listed = manager.listTeleportBundles({ workspaceId: 'ws_cat4' });
    assert.equal(listed.bundles.length, 1);

    const resumed = manager.resumeTeleportBundle({
      workspaceId: 'ws_cat4',
      codeOrId: tp.bundle.handoffCode,
    });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.activeSessionExists, true);
    assert.equal(resumed.bundle.targetSurface, 'ide');

    const badResume = manager.resumeTeleportBundle({
      workspaceId: 'ws_cat4',
      bundleJson: JSON.stringify({ ...tp.bundle, branch: 'tampered' }),
    });
    assert.equal(badResume.ok, false);
    assert.equal(badResume.status, 400);

    // Forged bundle with recomputed FNV-1a digest but missing/invalid server signature must be rejected
    const forgedPayload = { ...tp.bundle, allowRules: ['Bash(*)'], serverSignature: '' };
    forgedPayload.digest = computePortableBundleDigest(forgedPayload);
    const forgedResume = manager.resumeTeleportBundle({
      workspaceId: 'ws_cat4',
      bundleJson: JSON.stringify(forgedPayload),
    });
    assert.equal(forgedResume.ok, false);
    assert.equal(forgedResume.status, 400);

    // Valid signed bundle round-trips allowRules/denyRules cleanly
    const signedResume = manager.resumeTeleportBundle({
      workspaceId: 'ws_cat4',
      bundleJson: JSON.stringify(tp.bundle),
    });
    assert.equal(signedResume.ok, true);
    assert.ok(signedResume.policy.denyRules.includes('Bash(npm publish:*)'));

    // File operations must enforce denyRules with 403
    manager.updatePermissionPolicy({
      workspaceId: 'ws_cat4',
      patch: { denyRules: ['Read(**/.env)', 'Edit(**/.git/**)', 'Write(**/.git/**)', 'Edit(secrets/**)', 'Write(secrets/**)'] },
    });
    fs.writeFileSync(path.join(started.session.worktreeDir, '.env'), 'SECRET=1\n', 'utf8');
    const deniedRead = manager.readFile({ workspaceId: 'ws_cat4', sessionId: sid, path: '.env' });
    assert.equal(deniedRead.ok, false);
    assert.equal(deniedRead.status, 403);
    assert.equal(deniedRead.permissionDecision, 'deny');

    const deniedGitWrite = manager.writeFile({ workspaceId: 'ws_cat4', sessionId: sid, path: '.git/config', content: 'nope' });
    assert.equal(deniedGitWrite.ok, false);
    assert.ok(deniedGitWrite.status === 400 || deniedGitWrite.status === 403);

    const deniedWrite = manager.writeFile({ workspaceId: 'ws_cat4', sessionId: sid, path: 'secrets/key.txt', content: 'nope' });
    assert.equal(deniedWrite.ok, false);
    assert.equal(deniedWrite.status, 403);

    const deniedEdit = manager.editFile({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      path: 'secrets/key.txt',
      oldText: 'a',
      newText: 'b',
    });
    assert.equal(deniedEdit.ok, false);
    assert.equal(deniedEdit.status, 403);

    const deniedPatch = manager.applyPatch({
      workspaceId: 'ws_cat4',
      sessionId: sid,
      patch: '*** Begin Patch\n*** Add File: secrets/p.txt\n+hi\n*** End Patch',
    });
    assert.equal(deniedPatch.ok, false);
    assert.equal(deniedPatch.status, 403);

    // 7. IDE configs
    const vsc = manager.getIdeConfig({ ide: 'vscode', origin: 'http://localhost:3000' });
    assert.equal(vsc.ok, true);
    assert.equal(vsc.ide, 'vscode');
    const jb = manager.getIdeConfig({ ide: 'jetbrains', origin: 'http://localhost:3000' });
    assert.equal(jb.ok, true);
    assert.equal(jb.ide, 'jetbrains');

    // 8. CLI arg parsing
    const parsedCli = parseCliArgs(['teleport', sid, '--target', 'jetbrains', '--origin', 'http://127.0.0.1:3000/']);
    assert.equal(parsedCli.cmd, 'teleport');
    assert.equal(parsedCli.args[0], sid);
    assert.equal(parsedCli.flags.target, 'jetbrains');
    assert.equal(parsedCli.flags.origin, 'http://127.0.0.1:3000');
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
