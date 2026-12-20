import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Writable } from 'node:stream';
import { parseCliArgs, runCli } from '../bin/aikb-cli.mjs';
import { createCliSessionStore } from '../lib/aikb-cli-store.mjs';
import {
  createApprovalController,
  formatUnifiedDiff,
  renderToolCallBanner,
} from '../lib/aikb-cli-ui.mjs';
import {
  buildCliInteractionTools,
  compactHistoryForPrefixCache,
  createStandaloneCodingRuntime,
  runStandaloneAgentTurn,
} from '../lib/aikb-cli-agent.mjs';

function makeCaptureStream() {
  let buf = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      buf += chunk.toString('utf8');
      cb();
    },
  });
  return { stream, text: () => buf };
}

function makeTempGitRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-cli-standalone-'));
  const repoDir = path.join(root, 'repo');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@aikb.local'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'AI KB CLI Test'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'greet.js'), 'export const greet = () => "hi";\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  return { root, repoDir, stateDir };
}

test('buildCliInteractionTools emits lean core tool schemas with lowercase JSON Schema types', () => {
  const tools = buildCliInteractionTools();
  const names = tools.map(t => t.name);
  assert.ok(names.includes('code_read_file'));
  assert.ok(names.includes('code_edit_file'));
  assert.ok(names.includes('code_exec'));
  assert.ok(names.includes('code_inspect'));
  assert.ok(!names.includes('code_session_start'));
  assert.ok(tools.length <= 10);
  for (const t of tools) {
    assert.equal(t.type, 'function');
    assert.equal(t.parameters.type, 'object');
  }
});

test('formatUnifiedDiff and renderToolCallBanner format diffs and banners cleanly', () => {
  const patch = '--- a/greet.js\n+++ b/greet.js\n@@ -1 +1 @@\n-old\n+new\n';
  const colored = formatUnifiedDiff(patch, { color: true });
  assert.match(colored, /\x1b\[32m\+new/);
  assert.match(colored, /\x1b\[31m-old/);
  const plain = formatUnifiedDiff(patch, { color: false });
  assert.equal(plain, patch);
  const banner = renderToolCallBanner('code_edit_file', { path: 'greet.js' }, { color: false });
  assert.match(banner, /\[tool\] code_edit_file greet\.js/);
});

test('approval controller handles diff preview, always promotion, and non-interactive fail-closed', async () => {
  const answers = ['d', 'a'];
  const out = makeCaptureStream();
  const interactive = createApprovalController({
    mode: 'manual',
    isInteractive: true,
    askLine: async () => answers.shift() || 'n',
    output: out.stream,
    color: false,
  });
  const first = await interactive.requestApproval({
    toolName: 'code_edit_file',
    summary: 'edit greet.js',
    diffPreview: '-a\n+b\n',
  });
  assert.equal(first.approved, true);
  assert.match(out.text(), /\+b/);
  assert.equal(interactive.getMode(), 'accept_edits');

  const second = await interactive.requestApproval({
    toolName: 'code_write_file',
    summary: 'write other.js',
  });
  assert.equal(second.approved, true);
  assert.equal(second.reason, 'accept_edits');

  const ci = createApprovalController({
    mode: 'manual',
    yes: false,
    isInteractive: false,
    output: out.stream,
    color: false,
  });
  const blocked = await ci.requestApproval({
    toolName: 'code_edit_file',
    summary: 'edit greet.js',
  });
  assert.equal(blocked.approved, false);
  assert.equal(blocked.blockedNonInteractive, true);
});

test('standalone CLI runs headless exec CI mode, blocks unapproved writes, applies approved edits, and forks/resumes sessions', async () => {
  const { root, repoDir, stateDir } = makeTempGitRepo();
  try {
    // 1. Standalone status works without any server daemon
    const statusOut = makeCaptureStream();
    const statusCode = await runCli(
      ['status', '--repo', repoDir, '--state-dir', stateDir, '--json'],
      { output: statusOut.stream, stderr: makeCaptureStream().stream }
    );
    assert.equal(statusCode, 0);
    const statusJson = JSON.parse(statusOut.text());
    assert.equal(statusJson.standalone, true);
    assert.equal(statusJson.repoDir, path.resolve(repoDir));

    // 2. Headless CI exec without --yes blocks mutating edit with exit code 2
    const blockedOut = makeCaptureStream();
    let callCount = 0;
    const blockedCode = await runCli(
      ['exec', 'update greeting', '--repo', repoDir, '--state-dir', stateDir, '--json'],
      {
        output: blockedOut.stream,
        stderr: makeCaptureStream().stream,
        generateTurn: async () => {
          callCount += 1;
          if (callCount === 1) {
            return {
              steps: [
                {
                  type: 'function_call',
                  id: 'call_1',
                  name: 'code_edit_file',
                  arguments: {
                    path: 'greet.js',
                    oldText: '"hi"',
                    newText: '"hello"',
                  },
                },
              ],
              functionCalls: [
                {
                  type: 'function_call',
                  id: 'call_1',
                  name: 'code_edit_file',
                  arguments: {
                    path: 'greet.js',
                    oldText: '"hi"',
                    newText: '"hello"',
                  },
                },
              ],
              outputText: '',
              totalTokens: 120,
            };
          }
          return {
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Blocked.' }] }],
            functionCalls: [],
            outputText: 'Blocked.',
            totalTokens: 40,
          };
        },
      }
    );
    assert.equal(blockedCode, 2);
    const blockedJson = JSON.parse(blockedOut.text());
    assert.equal(blockedJson.blockedForApproval, true);
    assert.equal(fs.readFileSync(path.join(repoDir, 'greet.js'), 'utf8'), 'export const greet = () => "hi";\n');

    // 3. Headless CI exec with --yes --apply edits worktree, saves session, and applies cleanly to repo
    const execOut = makeCaptureStream();
    let step = 0;
    const execCode = await runCli(
      ['exec', 'say hello', '--repo', repoDir, '--state-dir', stateDir, '--yes', '--apply', '--json'],
      {
        output: execOut.stream,
        stderr: makeCaptureStream().stream,
        generateTurn: async () => {
          step += 1;
          if (step === 1) {
            return {
              steps: [
                {
                  type: 'function_call',
                  id: 'call_edit',
                  name: 'code_edit_file',
                  arguments: {
                    path: 'greet.js',
                    oldText: '"hi"',
                    newText: '"hello"',
                  },
                },
              ],
              functionCalls: [
                {
                  type: 'function_call',
                  id: 'call_edit',
                  name: 'code_edit_file',
                  arguments: {
                    path: 'greet.js',
                    oldText: '"hi"',
                    newText: '"hello"',
                  },
                },
              ],
              outputText: '',
              totalTokens: 150,
            };
          }
          return {
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Updated greeting to hello.' }] }],
            functionCalls: [],
            outputText: 'Updated greeting to hello.',
            totalTokens: 60,
          };
        },
      }
    );
    assert.equal(execCode, 0);
    const execJson = JSON.parse(execOut.text());
    assert.equal(execJson.ok, true);
    assert.equal(execJson.applied, true);
    assert.deepEqual(execJson.filesChanged, ['greet.js']);
    assert.match(execJson.patch, /\+export const greet = \(\) => "hello";/);
    assert.equal(
      fs.readFileSync(path.join(repoDir, 'greet.js'), 'utf8'),
      'export const greet = () => "hello";\n'
    );

    // 4. Fork and list sessions standalone
    const forkOut = makeCaptureStream();
    const forkCode = await runCli(
      ['fork', execJson.sessionId, 'Experiment', '--repo', repoDir, '--state-dir', stateDir, '--json'],
      { output: forkOut.stream, stderr: makeCaptureStream().stream }
    );
    assert.equal(forkCode, 0);
    const forkJson = JSON.parse(forkOut.text());
    assert.equal(forkJson.ok, true);
    assert.equal(forkJson.session.parentSessionId, execJson.sessionId);
    assert.equal(forkJson.session.turns.length, 1);

    const store = createCliSessionStore({ repoDir, stateDir });
    const sessions = store.listSessions();
    assert.equal(sessions.length, 3);

    // 5. parseCliArgs backwards compatibility check
    const parsed = parseCliArgs(['teleport', 'sess_1', '--target', 'vscode', '--origin', 'http://127.0.0.1:3000/']);
    assert.equal(parsed.cmd, 'teleport');
    assert.equal(parsed.flags.remote, true);
    assert.equal(parsed.flags.origin, 'http://127.0.0.1:3000');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('compactHistoryForPrefixCache uses keepTailEntries, preserves append-only prefix, and maps watermark summaries to user_input system_summary', () => {
  const steps = [];
  for (let i = 0; i < 40; i += 1) {
    steps.push(
      i % 2 === 0
        ? { type: 'user_input', content: [{ type: 'text', text: `request ${i}` }] }
        : { type: 'model_output', content: [{ type: 'text', text: `response ${i}` }] }
    );
  }

  const first = compactHistoryForPrefixCache(steps, {
    maxEntries: 30,
    keepTailEntries: 10,
    watermarkStride: 8,
  });

  assert.ok(first.state && typeof first.state === 'object');
  assert.equal(first.historyResetReason, null);
  assert.ok(first.compactionPasses >= 1);

  const summarySteps = first.steps.filter(s => s?.role === 'system_summary');
  assert.ok(summarySteps.length >= 1, 'expected at least one watermark summary step');
  for (const s of summarySteps) {
    assert.equal(s.type, 'user_input');
    assert.notEqual(s.type, 'model_output');
    assert.match(s.content[0].text, /WATERMARK_SUMMARY/);
  }
  assert.equal(first.steps.length - summarySteps.length, 10);

  // Append 2 more steps monotonically and reuse previous state
  const extended = [
    ...steps,
    { type: 'user_input', content: [{ type: 'text', text: 'request 40' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'response 41' }] },
  ];
  const second = compactHistoryForPrefixCache(extended, {
    state: first.state,
    maxEntries: 30,
    keepTailEntries: 10,
    watermarkStride: 8,
  });

  assert.equal(second.historyResetReason, null);
  assert.equal(second.cacheMetrics?.rootPrefixExactMatch, true);
  assert.equal(second.steps.length, first.steps.length + 2);
});

test('createCliSessionStore persists compactionState, clones on full fork, and resets on partial fork', () => {
  const { root, repoDir, stateDir } = makeTempGitRepo();
  try {
    const store = createCliSessionStore({ repoDir, stateDir });
    const session = store.createSession({ title: 'Compaction test' });
    assert.equal(session.compactionState, null);

    const mockCompactionState = {
      version: 1,
      strategy: 'append_only_watermark',
      rootPrefix: [{ role: 'system', tier: 'WATERMARK_SUMMARY', text: '[WATERMARK_SUMMARY id=wm_1_1]' }],
      tail: [],
      watermarks: [{ watermarkId: 'wm_1_1', startIndex: 0, endIndex: 10, entryCount: 10 }],
      processedCount: 10,
      watermarkIndex: 10,
      epoch: 1,
    };
    session.compactionState = mockCompactionState;
    store.appendTurn(session, {
      prompt: 'turn 1',
      response: 'done 1',
      toolCalls: [],
      filesChanged: [],
      tokens: 20,
    });
    store.appendTurn(session, {
      prompt: 'turn 2',
      response: 'done 2',
      toolCalls: [],
      filesChanged: [],
      tokens: 25,
    });

    const reloaded = store.loadSession(session.sessionId);
    assert.deepEqual(reloaded.compactionState, mockCompactionState);

    const fullFork = store.forkSession(session.sessionId, { title: 'Full fork' });
    assert.deepEqual(fullFork.compactionState, mockCompactionState);
    assert.notEqual(fullFork.compactionState, mockCompactionState);

    const partialFork = store.forkSession(session.sessionId, { title: 'Partial fork', atTurn: 1 });
    assert.equal(partialFork.turns.length, 1);
    assert.equal(partialFork.compactionState, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runStandaloneAgentTurn routes turns via createCodingTurnRouter, escalates to frontier on failure, and persists compactionState monotonically', async () => {
  const { root, repoDir, stateDir } = makeTempGitRepo();
  const runtime = createStandaloneCodingRuntime({ repoDir, stateDir });
  try {
    const store = createCliSessionStore({ repoDir, stateDir });
    const session = store.createSession({
      title: 'Routing test',
      model: 'gemini-3.8-pro',
    });

    const observedRounds = [];
    let callIdx = 0;
    const result = await runStandaloneAgentTurn({
      prompt: 'read greet.js',
      session,
      store,
      runtime,
      fastModel: 'gemini-3.8-flash',
      frontierModel: 'gemini-3.8-pro',
      enableTurnRouting: true,
      json: true,
      output: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
      generateTurn: async ({ model, routing, round, inputSteps }) => {
        observedRounds.push({
          round,
          model,
          tier: routing?.tier,
          escalated: routing?.escalated,
          inputLen: inputSteps.length,
        });
        callIdx += 1;
        if (callIdx === 1) {
          return {
            steps: [
              {
                type: 'function_call',
                id: 'call_missing',
                name: 'code_read_file',
                arguments: { path: 'does-not-exist.js' },
              },
            ],
            functionCalls: [
              {
                type: 'function_call',
                id: 'call_missing',
                name: 'code_read_file',
                arguments: { path: 'does-not-exist.js' },
              },
            ],
            outputText: '',
            totalTokens: 50,
          };
        }
        return {
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'File missing.' }] }],
          functionCalls: [],
          outputText: 'File missing.',
          totalTokens: 40,
        };
      },
    });

    assert.equal(result.ok, true);
    assert.equal(observedRounds.length, 2);
    assert.equal(observedRounds[0].tier, 'fast');
    assert.equal(observedRounds[0].model, 'gemini-3.8-flash');
    assert.equal(observedRounds[1].tier, 'frontier');
    assert.equal(observedRounds[1].model, 'gemini-3.8-pro');
    assert.equal(observedRounds[1].escalated, true);
    assert.ok(observedRounds[1].inputLen > observedRounds[0].inputLen);

    assert.ok(result.routingSummary);
    assert.equal(result.routingSummary.totalTurns, 2);
    assert.equal(result.routingSummary.fastTurns, 1);
    assert.equal(result.routingSummary.frontierTurns, 1);
    assert.equal(result.routingSummary.escalations, 1);

    const saved = store.loadSession(session.sessionId);
    assert.equal(saved.model, 'gemini-3.8-pro');
    assert.ok(saved.compactionState && typeof saved.compactionState === 'object');
    assert.equal(saved.compactionState.processedCount, saved.historySteps.length);
    assert.equal(saved.historySteps.length, 4);
  } finally {
    runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
