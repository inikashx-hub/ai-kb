import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGO_RL_SCHEMA_VERSION,
  analyzeTrajectoryForRoutingTuning,
  compareLegoRlTrajectories,
  createLegoRlTrajectoryBuilder,
  hashDiffForLegoRl,
  hashPromptForLegoRl,
  hashToolArgsForLegoRl,
  hashToolResultForLegoRl,
  parseLegoRlTrajectoryJsonl,
  replayTrajectoryIntoRouters,
  serializeLegoRlTrajectoryJsonl,
} from './lego-rl-trajectory.js';
import { createPilotBanditRouter } from '../agents/pilot-bandit-router.js';
import { createCscrRouter } from '../agents/router-r1-cscr.js';

test('hash helpers produce stable deterministic digests', () => {
  const h1 = hashPromptForLegoRl('  Fix bug\r\nin src/a.ts  ');
  const h2 = hashPromptForLegoRl('Fix bug\nin src/a.ts');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);

  const a1 = hashToolArgsForLegoRl({ b: 2, a: 1 });
  const a2 = hashToolArgsForLegoRl({ a: 1, b: 2 });
  assert.equal(a1, a2);

  assert.ok(hashToolResultForLegoRl({ ok: true }).length === 64);
  assert.equal(hashToolResultForLegoRl(null), '');
  assert.notEqual(hashDiffForLegoRl('+foo'), hashDiffForLegoRl(''));
});

test('createLegoRlTrajectoryBuilder records required tuple fields, redacts secrets, and round-trips JSONL', () => {
  const builder = createLegoRlTrajectoryBuilder({
    runId: 'run-1',
    sessionId: 'sess-1',
    workspaceId: 'ws-1',
    source: 'live_loop',
    harnessVersion: 'harness-a',
    promptText: 'Fix paginate off-by-one bug',
    primaryModel: 'gemini-3.8-flash',
  });

  builder.recordCompaction({
    round: 2,
    stage: 'rolling_compaction',
    compacted: true,
    foldedTurnCount: 4,
    offloadedCount: 2,
    savedBytes: 4096,
    compactorModel: 'gemini-3.5-flash-lite',
    recapUsed: true,
    triageCounts: { invariant: 3, evidence: 2, ephemeral: 5 },
  });

  builder.recordToolStep({
    round: 1,
    stepSeq: 1,
    toolName: 'code_edit_file',
    callId: 'c-1',
    accessLevel: 'write',
    args: { path: 'paginate.js' },
    worktreeEpoch: 3,
    toolResult: { ok: true, path: 'paginate.js', worktreeEpoch: 3 },
    classifierVerdict: {
      decision: 'allow',
      category: 'routine_edit',
      ruleId: 'AUTO_ROUTINE_EDIT',
      risk: 'low',
      source: 'deterministic_policy',
      alignedWithUserIntent: true,
      strippedBypassFlags: ['autoApprove'],
    },
    routing: {
      model: 'gemini-3.5-flash-lite',
      tier: 'flash_lite',
      stepRole: 'code_edit',
      decisionReason: 'pilot_low_hardness',
      latencyMs: 180,
      ok: true,
      estimatedCostUsd: 0.0003,
    },
  });

  builder.recordToolStep({
    round: 2,
    stepSeq: 2,
    toolName: 'code_verify_patch',
    callId: 'c-2',
    accessLevel: 'read',
    args: { testCommand: 'node --test' },
    worktreeEpoch: 3,
    toolResult: { ok: true, diagnostics: { passed: true }, tests: { passed: true } },
    classifierVerdict: { decision: 'allow', ruleId: 'AUTO_VERIFY', source: 'deterministic_policy' },
    testOutcome: {
      status: 'passed',
      command: 'node --test',
      exitCode: 0,
      diagnosticsPassed: true,
      securityPassed: true,
      draFlaggedHunks: 0,
    },
    routing: {
      model: 'gemini-3.8-flash',
      tier: 'flash',
      stepRole: 'verification',
      decisionReason: 'verify_patch',
      latencyMs: 320,
      ok: true,
      estimatedCostUsd: 0.0006,
    },
  });

  builder.setFinalDiff({
    patch: '--- a/paginate.js\n+++ b/paginate.js\n+// token=sk-secret1234567890abcdef\n+const start = (safePage - 1) * pageSize;\n',
    totalFiles: 1,
    additions: 2,
    deletions: 1,
    draFlaggedHunks: 0,
    draChurnRatio: 0,
  });

  const traj = builder.finalize({ completed: true });
  assert.equal(traj.schemaVersion, LEGO_RL_SCHEMA_VERSION);
  assert.equal(traj.resolved, true);
  assert.ok(traj.reward > 0.9);
  assert.equal(traj.steps.length, 2);
  assert.equal(traj.classifierSummary.bypassAttemptsStripped, 1);

  assert.equal(traj.testOutcome.status, 'passed');
  assert.equal(traj.steps[0].testOutcome.status, 'unknown');
  assert.equal(traj.steps[1].testOutcome.status, 'passed');

  for (const step of traj.steps) {
    assert.ok(step.promptHash);
    assert.equal(step.compactionEvents.length, 1);
    assert.ok(step.compactionEvents[0].triageCounts);
    assert.ok(step.toolCall?.name);
    assert.ok(step.toolResultHash);
    assert.ok(step.classifierVerdict);
    assert.ok(step.reward > 0.9);
    assert.ok(step.finalDiff.hash);
    assert.ok(!String(step.finalDiff.patchExcerpt || '').includes('sk-secret1234567890abcdef'));
    assert.ok(String(step.finalDiff.patchExcerpt || '').includes('[REDACTED_SECRET]'));
  }

  const jsonl = serializeLegoRlTrajectoryJsonl([traj]);
  const parsed = parseLegoRlTrajectoryJsonl(jsonl);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].promptHash, traj.promptHash);
  assert.equal(parsed[1].toolCall?.name, 'code_verify_patch');
});

test('analyzeTrajectoryForRoutingTuning and replayTrajectoryIntoRouters tune PilotBandit & CSCR routers', () => {
  const mkTraj = (model: string, tier: string, role: string, ok: boolean, draChurnRatio = 0) => {
    const b = createLegoRlTrajectoryBuilder({
      runId: `r-${model}-${ok}`,
      harnessVersion: ok ? 'v2' : 'v1',
      promptText: `Task for ${model}`,
      primaryModel: model,
    });
    b.recordToolStep({
      round: 0,
      stepSeq: 0,
      toolName: 'code_edit_file',
      accessLevel: 'write',
      args: { path: 'a.js' },
      toolResult: { ok },
      classifierVerdict: { decision: 'allow', ruleId: 'AUTO', source: 'deterministic_policy' },
      testOutcome: {
        status: ok ? 'passed' : 'failed',
        command: 'npm test',
        exitCode: ok ? 0 : 1,
        diagnosticsPassed: ok,
        securityPassed: true,
      },
      routing: {
        model,
        tier,
        stepRole: role,
        decisionReason: 'test',
        latencyMs: 250,
        ok,
        estimatedCostUsd: 0.0004,
      },
    });
    b.setFinalDiff({
      patch: '+line\n',
      totalFiles: 1,
      additions: 1,
      deletions: 0,
      draFlaggedHunks: draChurnRatio > 0 ? 1 : 0,
      draChurnRatio,
    });
    return b.finalize({ completed: true, resolved: ok });
  };

  const v1 = [mkTraj('gemini-3.5-flash-lite', 'flash_lite', 'code_edit', false, 0.3)];
  const v2 = [
    mkTraj('gemini-3.5-flash-lite', 'flash_lite', 'code_edit', true, 0),
    mkTraj('gemini-3.8-flash', 'flash', 'verification', true, 0),
  ];

  const pilotRouter = createPilotBanditRouter();
  const cscrRouter = createCscrRouter();
  const replay = replayTrajectoryIntoRouters({
    trajectories: v2,
    pilotRouter,
    cscrRouter,
  });

  assert.equal(replay.replayedRuns, 2);
  assert.equal(replay.replayedSteps, 2);
  assert.equal(replay.pilotUpdates, 2);
  assert.equal(replay.cscrUpdates, 2);
  assert.ok(replay.recommendation.armPriorUpdates['gemini-3.5-flash-lite'] > 0.9);
  assert.ok(pilotRouter.getTelemetry().arms['gemini-3.5-flash-lite'].pulls >= 1);
  assert.ok(cscrRouter.getTelemetry().experienceCount >= 2);

  const cmp = compareLegoRlTrajectories(v1, v2);
  assert.equal(cmp.verdict, 'improved');
  assert.ok(cmp.deltas.passRate > 0);
  assert.ok(cmp.deltas.meanReward > 0);
  assert.ok(cmp.improvements.length >= 2);

  const tuningOnly = analyzeTrajectoryForRoutingTuning(v1);
  assert.equal(tuningOnly.overallPassRate, 0);
  assert.ok(tuningOnly.pilotConfigPatch.hardQueryThreshold < 0.72);
});
