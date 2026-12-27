import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBackgroundJobStore } from '../server-jobs.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';

function makeTempRepo() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-bg-'));
  const repoDir = path.join(tmpRoot, 'repo');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@aikb.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'AI KB Test'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'console.log("ok");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  return { tmpRoot, repoDir, dataDir };
}

test('server-jobs persists code_exec_bg and async_mcp job kinds across restarts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-jobs-bg-'));
  const dbPath = path.join(tmpDir, 'jobs.sqlite');
  let store = createBackgroundJobStore({ dbPath });
  try {
    const j1 = store.createJob({ kind: 'code_exec_bg', workspaceId: 'ws_a', primaryModel: 'npm test' });
    store.appendChunk(j1.jobId, 'PASS line 1\n');
    store.finishJob(j1.jobId);

    const j2 = store.createJob({ kind: 'async_mcp', workspaceId: 'ws_a', primaryModel: 'gh:ci_status' });
    store.appendChunk(j2.jobId, 'pending...');
    store.close();

    store = createBackgroundJobStore({ dbPath });
    const reloaded1 = store.getJob(j1.jobId);
    assert.equal(reloaded1.kind, 'code_exec_bg');
    assert.equal(reloaded1.status, 'done');
    assert.match(reloaded1.text, /PASS line 1/);

    const reloaded2 = store.getJob(j2.jobId);
    assert.equal(reloaded2.kind, 'async_mcp');
    assert.equal(reloaded2.status, 'error');
    assert.match(reloaded2.error, /server restart/i);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('codingManager background exec streams WS logs, scrubs secrets, persists to server-jobs, isolates tenants, stops cleanly, tracks async MCP, and auto-wakes coordinator', async () => {
  const { tmpRoot, repoDir, dataDir } = makeTempRepo();
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const broadcasts = [];
  const sessionEvents = [];
  const wakeups = [];

  const manager = createCodingSessionManager({
    defaultBaseDir: repoDir,
    dataDir,
    jobStore,
    onBroadcast: evt => broadcasts.push(evt),
    onTaskComplete: evt => wakeups.push(evt),
    maxBgTasksPerWorkspace: 2,
  });

  try {
    const started = await manager.startSession({ workspaceId: 'ws_bg', title: 'BG Tasks Test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;
    manager.subscribeSession(sid, evt => sessionEvents.push(evt));

    // 1. Security checks: hard-block, non-allowlisted binary, cwd traversal
    const hardDeny = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'rm',
      args: ['-rf', '/'],
      commandLine: 'rm -rf /',
    });
    assert.equal(hardDeny.ok, false);
    assert.equal(hardDeny.status, 403);

    const badBin = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'curl',
      args: ['https://example.com'],
    });
    assert.equal(badBin.ok, false);
    assert.equal(badBin.status, 400);

    const badCwd = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-v'],
      cwd: '../../etc',
    });
    assert.equal(badCwd.ok, false);
    assert.equal(badCwd.status, 400);

    // 2. Permission gate blocks unapproved non-routine command (409), then runs when approved
    const fakeToken = ['ghp_', 'A'.repeat(28)].join('');
    const unapprovedBg = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-e', 'console.log("nope")'],
      label: 'needs-approval',
    });
    assert.equal(unapprovedBg.ok, false);
    assert.equal(unapprovedBg.status, 409);
    assert.equal(unapprovedBg.requiresApproval, true);

    const bg = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-e', `console.log("line1"); console.log("tok=${fakeToken}"); console.error("warn2");`],
      label: 'quick-bg-check',
      approved: true,
      wakeThreadId: 'th_coord_1',
      wakeOnComplete: true,
    });
    assert.equal(bg.ok, true);
    assert.equal(bg.status, 202);
    assert.equal(bg.taskStatus, 'running');
    assert.ok(bg.taskId);

    // Wait briefly for completion
    let statusRes;
    for (let i = 0; i < 60; i++) {
      statusRes = manager.getBackgroundTaskStatus({ workspaceId: 'ws_bg', taskId: bg.taskId });
      if (statusRes.task?.status !== 'running') break;
      await new Promise(r => setTimeout(r, 30));
    }
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.task.status, 'done');
    assert.equal(statusRes.task.exitCode, 0);

    // Log polling, tailing, stream filtering, and secret redaction
    const allLogs = manager.getBackgroundTaskLogs({ workspaceId: 'ws_bg', taskId: bg.taskId });
    assert.equal(allLogs.ok, true);
    assert.match(allLogs.logs, /line1/);
    assert.match(allLogs.logs, /warn2/);
    assert.doesNotMatch(allLogs.logs, new RegExp(fakeToken));
    assert.match(allLogs.logs, /\[REDACTED_SECRET\]/);

    const errOnly = manager.getBackgroundTaskLogs({ workspaceId: 'ws_bg', taskId: bg.taskId, stream: 'stderr' });
    assert.match(errOnly.logs, /warn2/);
    assert.doesNotMatch(errOnly.logs, /line1/);

    const offsetRes = manager.getBackgroundTaskLogs({ workspaceId: 'ws_bg', taskId: bg.taskId, offset: 5, maxChars: 10 });
    assert.equal(offsetRes.logs.length, 10);
    assert.equal(offsetRes.nextOffset, 15);
    assert.equal(offsetRes.hasMore, true);

    // Persisted in server-jobs
    const job = jobStore.getJob(bg.taskId);
    assert.ok(job);
    assert.equal(job.kind, 'code_exec_bg');
    assert.equal(job.status, 'done');
    assert.doesNotMatch(job.text, new RegExp(fakeToken));

    // Streamed to both session WS subscribers and edge broadcasts
    assert.ok(sessionEvents.some(e => e.type === 'bg_task_started' && e.taskId === bg.taskId));
    assert.ok(sessionEvents.some(e => e.type === 'bg_task_log' && e.taskId === bg.taskId));
    assert.ok(sessionEvents.some(e => e.type === 'bg_task_completed' && e.taskId === bg.taskId));
    assert.ok(broadcasts.some(e => e.type === 'bg_task_completed' && e.taskId === bg.taskId));

    // Auto-wake fired once with wakeThreadId and scrubbed tail
    await new Promise(r => setTimeout(r, 20));
    assert.equal(wakeups.length, 1);
    assert.equal(wakeups[0].taskId, bg.taskId);
    assert.equal(wakeups[0].wakeThreadId, 'th_coord_1');
    assert.doesNotMatch(wakeups[0].logTail, new RegExp(fakeToken));

    // Cross-tenant isolation
    const foreignStatus = manager.getBackgroundTaskStatus({ workspaceId: 'ws_other', taskId: bg.taskId });
    assert.equal(foreignStatus.ok, false);
    assert.equal(foreignStatus.status, 404);
    const foreignLogs = manager.getBackgroundTaskLogs({ workspaceId: 'ws_other', taskId: bg.taskId });
    assert.equal(foreignLogs.ok, false);
    assert.equal(foreignLogs.status, 404);
    const foreignStop = manager.stopBackgroundTask({ workspaceId: 'ws_other', taskId: bg.taskId });
    assert.equal(foreignStop.ok, false);
    assert.equal(foreignStop.status, 404);

    // 3. Concurrency cap + clean stop (no auto-wake on cancel)
    const sleeper1 = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-e', 'setTimeout(() => console.log("never"), 15000)'],
      label: 'sleeper-1',
      approved: true,
    });
    const sleeper2 = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-e', 'setTimeout(() => console.log("never"), 15000)'],
      label: 'sleeper-2',
      approved: true,
    });
    assert.equal(sleeper1.ok, true);
    assert.equal(sleeper2.ok, true);

    const capped = await manager.execBgInSession({
      workspaceId: 'ws_bg',
      sessionId: sid,
      command: 'node',
      args: ['-v'],
      label: 'over-cap',
    });
    assert.equal(capped.ok, false);
    assert.equal(capped.status, 429);

    const stop1 = manager.stopBackgroundTask({ workspaceId: 'ws_bg', taskId: sleeper1.taskId, reason: 'Abort test' });
    assert.equal(stop1.ok, true);
    assert.equal(stop1.status, 'cancelled');
    assert.equal(stop1.alreadyStopped, false);
    manager.stopBackgroundTask({ workspaceId: 'ws_bg', taskId: sleeper2.taskId });

    await new Promise(r => setTimeout(r, 40));
    assert.equal(wakeups.length, 1); // Cancelled tasks must NOT trigger auto-wake
    assert.ok(broadcasts.some(e => e.type === 'bg_task_stopped' && e.taskId === sleeper1.taskId));

    // 4. Async MCP tracking + auto-wake
    const mcpTracked = manager.trackAsyncMcpTask({
      workspaceId: 'ws_bg',
      sessionId: sid,
      serverId: 'github',
      toolName: 'ci_wait',
      label: 'github:ci_wait',
      promise: new Promise(resolve => setTimeout(() => resolve({ conclusion: 'success' }), 25)),
      wakeThreadId: 'th_coord_mcp',
    });
    assert.equal(mcpTracked.ok, true);
    assert.equal(mcpTracked.task.kind, 'async_mcp');

    let mcpStatus;
    for (let i = 0; i < 40; i++) {
      mcpStatus = manager.getBackgroundTaskStatus({ workspaceId: 'ws_bg', taskId: mcpTracked.taskId });
      if (mcpStatus.task?.status !== 'running') break;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(mcpStatus.task.status, 'done');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(wakeups.length, 2);
    assert.equal(wakeups[1].kind, 'async_mcp');
    assert.equal(wakeups[1].wakeThreadId, 'th_coord_mcp');

    const listed = manager.getBackgroundTaskStatus({ workspaceId: 'ws_bg' });
    assert.equal(listed.ok, true);
    assert.ok(listed.totalCount >= 4);
    assert.equal(listed.runningCount, 0);
  } finally {
    manager.dispose();
    jobStore.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
