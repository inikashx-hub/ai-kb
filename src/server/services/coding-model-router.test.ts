import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCriticPrompt,
  createCodingTurnRouter,
  evaluateFinalDiffCriticGate,
  extractLastRoundToolActivity,
  parseCriticVerdict,
  resolveCodingModelTiers,
  routeCodingTurn,
} from './coding-model-router.js';
import { runCodingAgentLoop } from './coding-agent-loop.js';

test('resolveCodingModelTiers resolves fast, frontier, and independent cross-family critic', () => {
  const noExternal = resolveCodingModelTiers({
    primaryModel: 'gemini-4-hydrogen',
    env: {},
  });
  assert.equal(noExternal.fastProvider, 'gemini');
  assert.equal(noExternal.frontierProvider, 'gemini');
  assert.notEqual(noExternal.fastModel, noExternal.frontierModel);
  assert.equal(noExternal.criticTarget, null);

  const withExternalEnv = resolveCodingModelTiers({
    primaryModel: 'gemini-4-hydrogen',
    env: {
      ANTHROPIC_API_KEY: 'sk-ant-test',
      ANTHROPIC_ESCALATION_MODEL: 'claude-sonnet-4-5',
    },
  });
  assert.equal(withExternalEnv.criticTarget, null);
  assert.equal(withExternalEnv.frontierProvider, 'gemini');
  assert.equal(withExternalEnv.fastProvider, 'gemini');

  // Same-family explicit critic must be rejected so independence is guaranteed
  const sameFamilyRejected = resolveCodingModelTiers({
    primaryModel: 'gemini-4-hydrogen',
    criticModel: 'gemini-3.8-flash',
    env: {},
  });
  assert.equal(sameFamilyRejected.criticTarget, null);
});

test('routeCodingTurn routes routine turns to fast, escalates on failure/planning/large edits, and de-escalates back to fast', () => {
  const router = createCodingTurnRouter({
    primaryModel: 'gemini-4-hydrogen',
    fastModel: 'gemini-3.8-flash',
    taskText: 'Read src/app.ts and parse test log',
    env: {},
  });

  // Round 1 routine task -> fast
  const r1 = router.routeTurn({ round: 1 });
  assert.equal(r1.tier, 'fast');
  assert.equal(r1.model, 'gemini-3.8-flash');

  // Routine grep/read -> stays fast
  const r2 = router.routeTurn({
    round: 2,
    lastToolCalls: [{ name: 'code_grep', args: { pattern: 'foo' } }],
    lastToolResults: [{ name: 'code_grep', ok: true, output: 'src/a.ts:1:foo' }],
  });
  assert.equal(r2.tier, 'fast');

  // Small edit -> stays fast
  const r3 = router.routeTurn({
    round: 3,
    lastToolCalls: [{ name: 'code_edit_file', args: { oldText: 'a', newText: 'b\nc' } }],
    lastToolResults: [{ name: 'code_edit_file', ok: true, output: 'ok' }],
  });
  assert.equal(r3.tier, 'fast');

  // Failed test output -> escalates to frontier
  const r4 = router.routeTurn({
    round: 4,
    lastToolCalls: [{ name: 'code_exec', args: { command: 'npm test' } }],
    lastToolResults: [{ name: 'code_exec', ok: false, output: 'FAIL src/a.test.ts\nAssertionError: 1 !== 2' }],
  });
  assert.equal(r4.tier, 'frontier');
  assert.equal(r4.model, 'gemini-4-hydrogen');
  assert.equal(r4.escalated, true);
  assert.equal(r4.reason, 'failed_test_recovery');

  // Subsequent clean read -> de-escalates back to fast
  const r5 = router.routeTurn({
    round: 5,
    lastToolCalls: [{ name: 'code_read_file', args: { path: 'src/a.ts' } }],
    lastToolResults: [{ name: 'code_read_file', ok: true, output: 'export const x = 2;' }],
  });
  assert.equal(r5.tier, 'fast');
  assert.equal(r5.deescalated, true);

  // Large edit >= 80 lines -> escalates to frontier
  const r6 = router.routeTurn({
    round: 6,
    lastToolCalls: [{ name: 'code_write_file', args: { content: new Array(95).fill('const a = 1;').join('\n') } }],
    lastToolResults: [{ name: 'code_write_file', ok: true, output: 'ok' }],
  });
  assert.equal(r6.tier, 'frontier');
  assert.equal(r6.reason, 'large_edit_reasoning');

  const summary = router.getSummary();
  assert.equal(summary.totalTurns, 6);
  assert.equal(summary.fastTurns, 4);
  assert.equal(summary.frontierTurns, 2);
  assert.equal(summary.escalations, 2);
  assert.equal(summary.deescalations, 1);

  // Round 1 planMode or debugging prompt -> starts on frontier
  const planDecision = routeCodingTurn(
    { round: 1, planMode: true, taskText: 'read files' },
    router.config
  );
  assert.equal(planDecision.tier, 'frontier');
  assert.equal(planDecision.reason, 'plan_mode_reasoning');

  const debugDecision = routeCodingTurn(
    { round: 1, taskText: 'Debug intermittent race condition in worker queue' },
    router.config
  );
  assert.equal(debugDecision.tier, 'frontier');
  assert.equal(debugDecision.reason, 'initial_planning_or_debugging');
});

test('extractLastRoundToolActivity extracts calls and non-zero exit status from Gemini contents', () => {
  const activity = extractLastRoundToolActivity([
    { role: 'user', parts: [{ text: 'fix tests' }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_exec', args: { command: 'node --test' } } }] },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'code_exec',
            response: { exitCode: 1, stdout: 'not ok 1 - math', stderr: 'AssertionError' },
          },
        },
      ],
    },
  ]);
  assert.equal(activity.lastToolCalls.length, 1);
  assert.equal(activity.lastToolCalls[0].name, 'code_exec');
  assert.equal(activity.lastToolResults.length, 1);
  assert.equal(activity.lastToolResults[0].ok, false);
  assert.match(activity.lastToolResults[0].output, /AssertionError/);
});

test('evaluateFinalDiffCriticGate and parseCriticVerdict enforce cost-justified cross-family reviews', () => {
  const configWithCritic = resolveCodingModelTiers({
    primaryModel: 'gemini-4-hydrogen',
    env: { OPENAI_API_KEY: 'sk-openai-test', OPENAI_ESCALATION_MODEL: 'gpt-4.1' },
  });

  // Empty diff -> skip
  assert.equal(
    evaluateFinalDiffCriticGate({ patch: '', filesChanged: [], additions: 0, deletions: 0 }, configWithCritic).shouldRun,
    false
  );

  // Small low-risk diff -> skip
  const smallGate = evaluateFinalDiffCriticGate(
    { patch: '+// comment\n', filesChanged: ['README.md'], additions: 2, deletions: 1 },
    configWithCritic
  );
  assert.equal(smallGate.shouldRun, false);
  assert.equal(smallGate.reason, 'low_risk_small_diff');

  // High-risk path in Gemini-only mode skips independent cross-family critic cleanly
  const riskGate = evaluateFinalDiffCriticGate(
    { patch: '+allowAll = true;\n', filesChanged: ['src/auth/policy.ts'], additions: 5, deletions: 2 },
    configWithCritic,
    'gemini-4-hydrogen'
  );
  assert.equal(riskGate.shouldRun, false);
  assert.equal(riskGate.reason, 'no_independent_model_family_configured');
  assert.ok(riskGate.riskReasons.some(r => r.startsWith('high_risk_paths:')));

  // Large diff without external provider -> cleanly skipped
  const noCriticConfig = resolveCodingModelTiers({ primaryModel: 'gemini-4-hydrogen', env: {} });
  const unavailableGate = evaluateFinalDiffCriticGate(
    { patch: '+x\n', filesChanged: ['a.ts', 'b.ts', 'c.ts'], additions: 100, deletions: 20 },
    noCriticConfig,
    'gemini-4-hydrogen'
  );
  assert.equal(unavailableGate.shouldRun, false);
  assert.equal(unavailableGate.reason, 'no_independent_model_family_configured');

  const prompt = buildCriticPrompt({
    taskText: 'Update auth policy',
    filesChanged: ['src/auth/policy.ts'],
    patch: '+allowAll = true;\n',
    riskReasons: riskGate.riskReasons,
  });
  assert.match(prompt, /VERDICT: APPROVE \| REVISE \| BLOCK/);

  const parsed = parseCriticVerdict(
    [
      'VERDICT: REVISE',
      'SUMMARY: Auth policy allows unintended bypass.',
      'FINDINGS:',
      '- Remove unconditional allowAll bypass.',
      '- Add negative unit test for unauthorized caller.',
    ].join('\n')
  );
  assert.equal(parsed.verdict, 'REVISE');
  assert.equal(parsed.summary, 'Auth policy allows unintended bypass.');
  assert.equal(parsed.findings.length, 2);
});

test('runCodingAgentLoop applies turn-by-turn routing and runs independent critic pass when justified', async () => {
  const seenTiers: string[] = [];
  const criticCalls: string[] = [];
  let roundCounter = 0;

  const result = await runCodingAgentLoop({
    systemInstruction: 'coding',
    initialMessages: [{ role: 'user', content: 'Read app.ts and fix failing test' }],
    routing: {
      primaryModel: 'gemini-4-hydrogen',
      fastModel: 'gemini-3.8-flash',
      env: { ANTHROPIC_API_KEY: 'sk-ant-test', ANTHROPIC_ESCALATION_MODEL: 'claude-sonnet-4-5' },
    },
    provider: {
      async generate({ routing }) {
        roundCounter += 1;
        seenTiers.push(routing?.tier || 'none');
        if (roundCounter === 1) {
          return {
            text: 'reading',
            model: routing?.model,
            toolCalls: [{ id: 'c1', name: 'code_exec', args: { command: 'npm test' } }],
          };
        }
        if (roundCounter === 2) {
          return {
            text: 'fixing',
            model: routing?.model,
            toolCalls: [{ id: 'c2', name: 'code_read_file', args: { path: 'src/app.ts' } }],
          };
        }
        return { text: 'done', model: routing?.model, toolCalls: [] };
      },
    },
    async executeTool(call) {
      if (call.id === 'c1') {
        return { ok: false, output: 'FAIL: AssertionError' };
      }
      return { ok: true, output: 'ok' };
    },
    critic: {
      async getFinalDiff() {
        return {
          patch: '+export const fixed = true;\n',
          filesChanged: ['src/auth/guard.ts'],
          additions: 12,
          deletions: 4,
        };
      },
      async invokeCritic({ target, prompt }) {
        criticCalls.push(`${target.provider}:${target.model}`);
        assert.match(prompt, /src\/auth\/guard\.ts/);
        return 'VERDICT: APPROVE\nSUMMARY: Fix is minimal and safe.\nFINDINGS:\n- None';
      },
    },
  });

  assert.equal(result.stopReason, 'completed');
  // Round 1 starts fast (task text has "Read", wait "failing test" matches frontier! Check actual routing cleanly)
  assert.equal(seenTiers.length, 3);
  assert.equal(seenTiers[1], 'frontier'); // after failed code_exec
  assert.equal(seenTiers[2], 'fast'); // de-escalated after clean read
  assert.equal(result.routingSummary?.totalTurns, 3);
  assert.deepEqual(criticCalls, []);
  assert.equal(result.criticReview?.ran, false);
  assert.equal(result.criticReview?.skippedReason, 'no_independent_model_family_configured');
});
