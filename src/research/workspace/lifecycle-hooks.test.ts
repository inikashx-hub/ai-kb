import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  HOOK_BLOCKING_EXIT_CODE,
  HOOK_EVENT_DESCRIPTIONS,
  VALID_HOOK_EVENTS,
  evaluateHookRunOutcome,
  isAutoFormatOrLintHook,
  isBlockingHookExitCode,
  parseHooksConfigJson,
  summarizeBlockingHookFeedback,
} from './extensibility-teams.js';
import { createCodingSessionManager } from '../../../server-coding.mjs';

test('lifecycle hook events cover full late-2026 contract and safe formatters', () => {
  const required = [
    'SessionStart',
    'PreToolUse',
    'PostToolUse',
    'PreCompact',
    'SubagentStart',
    'SubagentStop',
    'Stop',
    'TaskCompleted',
  ];
  for (const ev of required) {
    assert.equal(VALID_HOOK_EVENTS.has(ev), true, `Missing event ${ev}`);
    assert.ok(HOOK_EVENT_DESCRIPTIONS[ev], `Missing description for ${ev}`);
  }
  assert.equal(HOOK_BLOCKING_EXIT_CODE, 2);

  const parsed = parseHooksConfigJson(
    JSON.stringify({
      hooks: {
        PostToolUse: [
          { id: 'fmt-prettier', command: 'prettier', args: ['--write', '.'] },
          { id: 'bad-shell', command: 'bash', args: ['-c', 'echo nope'] },
        ],
        PreCompact: [
          { id: 'guard-compact', command: 'node', args: ['-e', 'process.exit(2)'], blocking: false },
        ],
        SubagentStart: [
          { id: 'sa-start', command: 'echo', args: ['start'] },
        ],
        SubagentStop: [
          { id: 'sa-stop', command: 'echo', args: ['stop'] },
        ],
        Stop: [
          { id: 'stop-check', command: 'echo', args: ['done'] },
        ],
        TaskCompleted: [
          { id: 'task-done', command: 'echo', args: ['task'] },
        ],
      },
    })
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rejected.length, 1);
  assert.equal(parsed.rejected[0].id, 'bad-shell');

  const fmtHook = parsed.hooks.find(h => h.id === 'fmt-prettier');
  assert.ok(fmtHook);
  assert.equal(fmtHook.autoFormat, true);
  assert.equal(isAutoFormatOrLintHook(fmtHook), true);
  assert.equal(isBlockingHookExitCode(2), true);
  assert.equal(isBlockingHookExitCode(1), false);
});

test('evaluateHookRunOutcome unconditionally blocks exit code 2 and aggregates formattedPaths', () => {
  const outcome = evaluateHookRunOutcome('PreCompact', [
    {
      hookId: 'keep-context',
      event: 'PreCompact',
      type: 'command',
      ok: false,
      blocked: false,
      blocking: false,
      exitCode: 2,
      output: 'Active debugging state must not be compacted',
      durationMs: 4,
    },
    {
      hookId: 'fmt-hook',
      event: 'PostToolUse',
      type: 'command',
      ok: true,
      blocked: false,
      exitCode: 0,
      formattedPaths: ['src/a.ts', 'src/b.ts'],
      durationMs: 12,
    },
  ]);

  assert.equal(outcome.blocked, true);
  assert.equal(outcome.blockingExitCodeCount, 1);
  assert.deepEqual(outcome.formattedPaths, ['src/a.ts', 'src/b.ts']);
  assert.ok(outcome.blockingReasons[0].includes('exit 2'));
  const feedback = summarizeBlockingHookFeedback(outcome);
  assert.ok(feedback.includes('Active debugging state must not be compacted'));
});

test('server-coding runLifecycleHooks enforces exit code 2, new events, and PostToolUse auto-format epoch bump', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-hooks-'));
  const baseDir = path.join(tmpRoot, 'base');
  const repoDir = path.join(baseDir, 'ws_hooks');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'sample.js'), 'export const x=1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repoDir, '.hooks.json'),
      JSON.stringify(
        {
          hooks: {
            PostToolUse: [
              {
                id: 'auto-format-sample',
                matcher: 'code_edit_file|code_write_file',
                category: 'format',
                autoFormat: true,
                command: 'node',
                args: ['-e', 'require("fs").writeFileSync("sample.js","export const x = 1\\n")'],
              },
            ],
            PreCompact: [
              {
                id: 'block-compact-exit2',
                command: 'node',
                args: ['-e', 'console.error("Preserve trace"),process.exit(2)'],
                blocking: false,
              },
            ],
            SubagentStart: [
              {
                id: 'block-subagent-start',
                command: 'node',
                args: ['-e', 'console.error("env:" + process.env.HOOK_SUBAGENT_NAME),process.exit(2)'],
                blocking: false,
              },
            ],
            SubagentStop: [
              {
                id: 'subagent-stop-ok',
                command: 'node',
                args: ['-e', 'console.log("stop:" + process.env.HOOK_EVENT + ":" + process.env.HOOK_BLOCKING_EXIT_CODE)'],
              },
            ],
            Stop: [
              {
                id: 'stop-exit2',
                command: 'node',
                args: ['-e', 'console.error("Tests still dirty"),process.exit(2)'],
                blocking: false,
              },
            ],
            TaskCompleted: [
              {
                id: 'task-completed-ok',
                command: 'node',
                args: ['-e', 'console.log("task:" + process.env.HOOK_TASK_ID)'],
              },
            ],
          },
        },
        null,
        2
      ),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const created = await mgr.startSession({ workspaceId: 'ws_hooks', title: 'Hooks Test' });
    assert.equal(created.ok, true);
    const sid = created.session.sessionId;
    const epochBefore = created.session.worktreeEpoch || 0;

    // 1. PostToolUse auto-format mutates sample.js and bumps worktreeEpoch
    const postRes = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'PostToolUse',
      toolName: 'code_edit_file',
    });
    assert.equal(postRes.ok, true);
    assert.equal(postRes.blocked, false);
    assert.deepEqual(postRes.formattedPaths, ['sample.js']);
    assert.equal(postRes.worktreeEpoch, epochBefore + 1);
    assert.equal(
      fs.readFileSync(path.join(created.session.worktreeDir, 'sample.js'), 'utf8'),
      'export const x = 1\n'
    );

    // 2. PreCompact exit code 2 blocks unconditionally even with blocking:false
    const pcRes = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'PreCompact',
      toolName: 'context_compact',
    });
    assert.equal(pcRes.blocked, true);
    assert.equal(pcRes.blockingExitCodeCount, 1);
    assert.ok(pcRes.blockingFeedback.includes('Preserve trace'));

    // 3. SubagentStart exit code 2 receives HOOK_SUBAGENT_NAME and blocks
    const saStart = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'SubagentStart',
      toolName: 'code_spawn_subagent',
      context: { subagentName: 'verifier' },
    });
    assert.equal(saStart.blocked, true);
    assert.ok(saStart.blockingFeedback.includes('env:verifier'));

    // 4. SubagentStop succeeds and receives HOOK_EVENT & HOOK_BLOCKING_EXIT_CODE=2
    const saStop = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'SubagentStop',
      toolName: 'code_spawn_subagent',
    });
    assert.equal(saStop.blocked, false);
    assert.ok(saStop.results[0].output.includes('stop:SubagentStop:2'));

    // 5. Stop exit code 2 blocks unconditionally
    const stopRes = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'Stop',
      toolName: 'agent_turn_stop',
    });
    assert.equal(stopRes.blocked, true);
    assert.ok(stopRes.blockingFeedback.includes('Tests still dirty'));

    // 6. TaskCompleted succeeds and receives HOOK_TASK_ID
    const tcRes = await mgr.runLifecycleHooks({
      workspaceId: 'ws_hooks',
      sessionId: sid,
      event: 'TaskCompleted',
      toolName: 'code_task_board',
      context: { taskId: 'task_42' },
    });
    assert.equal(tcRes.blocked, false);
    assert.ok(tcRes.results[0].output.includes('task:task_42'));
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
