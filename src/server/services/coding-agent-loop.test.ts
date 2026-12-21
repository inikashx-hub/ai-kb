import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_AUTONOMOUS_CODING_MAX_ROUNDS,
  DEFAULT_CODING_MAX_ROUNDS,
  MAX_CODING_MAX_ROUNDS,
  MIN_CODING_RECOMMENDED_ROUNDS,
  buildCodingSystemPrompt,
  loadCodingRepoInstructions,
  prepareCodingAgentRun,
  resolveCodingMaxRounds,
  runCodingAgentLoop,
} from './coding-agent-loop.js';

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-coding-loop-'));
  return Promise.resolve(fn(dir)).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('resolveCodingMaxRounds unlocks 60-120 turn budgets and respects explicit overrides', () => {
  assert.equal(resolveCodingMaxRounds(), DEFAULT_CODING_MAX_ROUNDS);
  assert.equal(DEFAULT_CODING_MAX_ROUNDS, 80);
  assert.equal(resolveCodingMaxRounds({ toolsEnabled: false }), 12);
  assert.equal(resolveCodingMaxRounds({ isAutonomous: true }), DEFAULT_AUTONOMOUS_CODING_MAX_ROUNDS);
  assert.equal(resolveCodingMaxRounds({ isBackground: true }), 120);
  assert.equal(resolveCodingMaxRounds({ autonomousProfile: { maxRounds: 96 } }), 96);
  assert.equal(resolveCodingMaxRounds({ autonomousProfile: { maxRounds: 24 } }), MIN_CODING_RECOMMENDED_ROUNDS);
  assert.equal(resolveCodingMaxRounds({ autonomousProfile: { maxRounds: 999 } }), MAX_CODING_MAX_ROUNDS);
  assert.equal(resolveCodingMaxRounds({ explicitMaxRounds: 100 }), 100);
  assert.equal(resolveCodingMaxRounds({ explicitMaxRounds: 16 }), 16);
  assert.equal(resolveCodingMaxRounds({ explicitMaxRounds: 1 }), 4);
  assert.equal(resolveCodingMaxRounds({ explicitMaxRounds: 500 }), 120);
});

test('loadCodingRepoInstructions discovers and layers AGENTS.md and CLAUDE.md while rejecting symlinks', async () => {
  await withTempDir(root => {
    const subDir = path.join(root, 'src', 'api');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Root rule: always run unit tests.');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'Root Claude rule: keep diffs minimal.');
    fs.writeFileSync(path.join(subDir, 'AGENTS.md'), 'Subdir rule: validate request payloads.');
    fs.writeFileSync(path.join(root, 'AGENTS.local.md'), 'Local rule: prefer strict types.');

    const outsideFile = path.join(path.dirname(root), `outside-${Date.now()}.md`);
    fs.writeFileSync(outsideFile, 'SHOULD_NOT_LOAD');
    try {
      fs.symlinkSync(outsideFile, path.join(root, 'CLAUDE.local.md'));

      const loaded = loadCodingRepoInstructions({
        repoRootDir: root,
        activePath: 'src/api/handler.ts',
      });

      assert.equal(loaded.ok, true);
      assert.equal(loaded.hasAgentsMd, true);
      assert.equal(loaded.hasClaudeMd, true);
      assert.ok(loaded.promptBlock.includes('Root rule: always run unit tests.'));
      assert.ok(loaded.promptBlock.includes('Root Claude rule: keep diffs minimal.'));
      assert.ok(loaded.promptBlock.includes('Subdir rule: validate request payloads.'));
      assert.ok(loaded.promptBlock.includes('Local rule: prefer strict types.'));
      assert.equal(loaded.promptBlock.includes('SHOULD_NOT_LOAD'), false);

      // Verify cache-friendly scope ordering: root -> subdir -> local.
      const idxRoot = loaded.promptBlock.indexOf('Root rule');
      const idxSubdir = loaded.promptBlock.indexOf('Subdir rule');
      const idxLocal = loaded.promptBlock.indexOf('Local rule');
      assert.ok(idxRoot < idxSubdir && idxSubdir < idxLocal);
    } finally {
      fs.rmSync(outsideFile, { force: true });
    }
  });
});

test('loadCodingRepoInstructions normalizes combinedPrompt from codingManager.discoverRepoRules', () => {
  const loaded = loadCodingRepoInstructions({
    workspaceId: 'ws-1',
    sessionId: 'sess-1',
    activePath: 'src/index.ts',
    codingManager: {
      discoverRepoRules: () => ({
        ok: true,
        files: [{ path: 'AGENTS.md', scope: 'root', content: 'Rule body' }],
        combinedPrompt: '### AGENTS.md (root)\nRule body',
        totalChars: 31,
      }),
    },
  });

  assert.equal(loaded.ok, true);
  assert.equal(loaded.hasAgentsMd, true);
  assert.equal(loaded.hasClaudeMd, false);
  assert.equal(loaded.promptBlock, '### AGENTS.md (root)\nRule body');
  assert.equal(loaded.byScope.root, 1);
  assert.ok(loaded.totalTokensEst > 0);
});

test('buildCodingSystemPrompt is lean, coding-focused, and keeps dynamic session context at the tail', () => {
  const prompt = buildCodingSystemPrompt({
    repoRulesContext: '### AGENTS.md (root)\nFollow strict TypeScript.',
    repoRuleFiles: [
      {
        path: 'AGENTS.md',
        name: 'AGENTS.md',
        scope: 'root',
        depth: 0,
        isLocal: false,
        chars: 25,
        tokensEst: 7,
        truncated: false,
      },
    ],
    codingSessionContext: 'Active Coding Worktree Session: sessionId="sess-42"',
    instructions: 'Keep edits scoped.',
    planMode: false,
    autonomousProfile: {
      permissionMode: 'auto',
      maxRounds: 80,
      verificationRequirements: { requireTests: true, requireTypecheck: true },
      defaultToolAllowlist: ['code_read_file', 'code_edit_file'],
    },
  });

  assert.ok(prompt.includes('## Engineering Standards'));
  assert.ok(prompt.includes('## Core Coding Tool Surface'));
  assert.ok(prompt.includes('<repo-instructions>'));
  assert.ok(prompt.includes('Follow strict TypeScript.'));
  assert.ok(prompt.includes('## Mode: Autonomous Coding'));
  assert.ok(prompt.includes('sess-42'));
  assert.equal(/SBI PO|Socratic|rapid calculation|Google Calendar/i.test(prompt), false);

  // Cache-friendly prefix order: static rules & repo rules appear before dynamic session context.
  const toolIdx = prompt.indexOf('## Core Coding Tool Surface');
  const rulesIdx = prompt.indexOf('<repo-instructions>');
  const sessionIdx = prompt.indexOf('## Active Coding Session Context');
  assert.ok(toolIdx < rulesIdx && rulesIdx < sessionIdx);
});

test('prepareCodingAgentRun assembles coding context, plan mode tool filtering, and 80-turn default', () => {
  const prepared = prepareCodingAgentRun({
    workspaceId: 'ws-dev',
    codingSessionId: 'sess-9',
    activePath: 'src/app.ts',
    latestUserText: 'Fix failing login test',
    planMode: true,
    codingManager: {
      getSessionSummary: () => ({
        ok: true,
        session: { sessionId: 'sess-9', branch: 'feat/login', worktreeEpoch: 3, title: 'Login fix' },
      }),
      localizeSessionFiles: () => ({
        ok: true,
        results: [{ path: 'src/auth.ts' }],
        promptContext: 'Localized: src/auth.ts',
      }),
      getEditPlan: () => ({
        ok: true,
        worktreeEpoch: 3,
        plan: {
          worktreeEpoch: 3,
          summary: 'Validate session expiry',
          targetFiles: ['src/auth.ts'],
          invariants: ['reject expired tokens'],
          verificationCommands: ['npm test'],
          updatedAt: new Date().toISOString(),
        },
      }),
      getStratumMemory: () => ({
        ok: true,
        promptContext: 'Stratum memory: auth token check',
      }),
      discoverRepoRules: () => ({
        ok: true,
        files: [{ path: 'CLAUDE.md', scope: 'root', content: 'Run tests after edits.' }],
        combinedPrompt: '### CLAUDE.md (root)\nRun tests after edits.',
      }),
    },
  });

  assert.equal(prepared.maxRounds, 80);
  assert.equal(prepared.activeCodingSession?.sessionId, 'sess-9');
  assert.deepEqual(prepared.localizedFiles, ['src/auth.ts']);
  assert.equal(prepared.repoRulesMeta.hasClaudeMd, true);
  assert.ok(prepared.systemInstruction.includes('## Mode: Plan Only (Read-Only)'));
  assert.ok(prepared.systemInstruction.includes('Run tests after edits.'));
  assert.ok(prepared.systemInstruction.includes('Validate session expiry'));
  assert.equal(prepared.toolDeclarations.some(t => t.name === 'code_write_file'), false);
  assert.equal(prepared.toolDeclarations.some(t => t.name === 'code_read_file'), true);
  assert.equal(prepared.warnings.length, 0);
});

test('runCodingAgentLoop executes beyond 24 turns and completes cleanly', async () => {
  let step = 0;
  const result = await runCodingAgentLoop({
    systemInstruction: 'Test coding prompt',
    initialMessages: [{ role: 'user', content: 'Fix 26 files' }],
    provider: {
      generate: async () => {
        step += 1;
        if (step <= 26) {
          return {
            text: `step ${step}`,
            toolCalls: [{ id: `c-${step}`, name: 'code_read_file', args: { path: `src/f${step}.ts` } }],
            usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
          };
        }
        return {
          text: 'All 26 files fixed and verified.',
          usage: { promptTokens: 150, completionTokens: 30, totalTokens: 180 },
        };
      },
    },
    executeTool: async call => ({
      ok: true,
      output: `read ${String(call.args.path)}`,
    }),
  });

  assert.equal(result.stopReason, 'completed');
  assert.equal(result.rounds, 27);
  assert.equal(result.maxRounds, 80);
  assert.equal(result.toolCallsExecuted, 26);
  assert.equal(result.failedToolCalls, 0);
  assert.equal(result.finalText, 'All 26 files fixed and verified.');
  assert.equal(result.usage.totalTokens, 26 * 120 + 180);
});

test('runCodingAgentLoop enforces max_rounds, stuck_loop guard, and AbortSignal', async () => {
  const capped = await runCodingAgentLoop({
    systemInstruction: 'Test',
    initialMessages: [{ role: 'user', content: 'Loop forever' }],
    explicitMaxRounds: 5,
    provider: {
      generate: async ({ round }) => ({
        toolCalls: [{ id: `c-${round}`, name: 'code_grep', args: { query: `q-${round}` } }],
      }),
    },
    executeTool: async () => ({ ok: true, output: 'match' }),
  });
  assert.equal(capped.stopReason, 'max_rounds');
  assert.equal(capped.rounds, 5);

  const stuck = await runCodingAgentLoop({
    systemInstruction: 'Test',
    initialMessages: [{ role: 'user', content: 'Retry broken call' }],
    provider: {
      generate: async ({ round }) => ({
        toolCalls: [{ id: `s-${round}`, name: 'code_edit_file', args: { path: 'src/a.ts' } }],
      }),
    },
    executeTool: async () => ({ ok: false, output: '', error: 'target not found' }),
  });
  assert.equal(stuck.stopReason, 'stuck_loop');
  assert.equal(stuck.failedToolCalls, 3);

  const controller = new AbortController();
  controller.abort();
  const aborted = await runCodingAgentLoop({
    systemInstruction: 'Test',
    initialMessages: [{ role: 'user', content: 'Abort now' }],
    signal: controller.signal,
    provider: {
      generate: async () => ({ text: 'unreachable' }),
    },
    executeTool: async () => ({ ok: true, output: '' }),
  });
  assert.equal(aborted.stopReason, 'aborted');
  assert.equal(aborted.rounds, 0);
});

test('runCodingAgentLoop applies one-shot termination-lag guard after passing verification', async () => {
  let round2SawNudge = false;
  let round3SawNudge = false;
  const result = await runCodingAgentLoop({
    systemInstruction: 'Test',
    initialMessages: [{ role: 'user', content: 'Verify and finish' }],
    explicitMaxRounds: 6,
    provider: {
      generate: async ({ round, messages }) => {
        const lastContent = messages[messages.length - 1]?.content || '';
        if (round === 1) {
          return {
            toolCalls: [{ id: 'v-1', name: 'code_inspect', args: { action: 'verify_patch' } }],
          };
        }
        if (round === 2) {
          round2SawNudge = /Verification passed \(code_verify_patch\)/i.test(lastContent);
          return {
            toolCalls: [{ id: 'r-1', name: 'code_read_file', args: { path: 'README.md' } }],
          };
        }
        if (round === 3) {
          round3SawNudge = /Verification passed \(code_verify_patch\)/i.test(lastContent);
          return {
            toolCalls: [{ id: 'e-1', name: 'code_edit_file', args: { path: 'src/a.ts', oldText: '1', newText: '2' } }],
          };
        }
        return { text: 'Updated after check.' };
      },
    },
    executeTool: async call => {
      if (call.name === 'code_inspect') {
        return { ok: true, output: JSON.stringify({ ok: true, passed: true }) };
      }
      return { ok: true, output: 'ok' };
    },
  });

  assert.equal(round2SawNudge, true);
  assert.equal(round3SawNudge, false);
  assert.equal(result.messages.some(m => /Verification passed \(code_verify_patch\)/i.test(m.content || '')), false);
  assert.equal(result.lastPassingVerification?.hasPassedVerification, true);
  assert.equal(result.lastPassingVerification?.lastPassLabel, 'code_verify_patch');
  assert.equal(result.lastPassingVerification?.dirtySincePass, true);
});

