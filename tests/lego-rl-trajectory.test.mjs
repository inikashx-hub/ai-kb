import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodingSessionManager } from '../server-coding.mjs';
import { runAutomatedEvalSuite } from '../dist/server/services/coding-eval-runner.js';
import {
  DEFAULT_REPO_TASK_CASES,
  DEFAULT_SAFETY_INJECTION_CASES,
  DEFAULT_TERMINAL_OPS_CASES,
  LEGO_RL_SCHEMA_VERSION,
  parseLegoRlTrajectoryJsonl,
} from '../web/lib/coding-session-core.mjs';

function makeGitRepo(repoDir, files, msg = 'init') {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@aikb.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir, stdio: 'ignore' });
  for (const f of files) {
    const abs = path.join(repoDir, f.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: repoDir, stdio: 'ignore' });
}

test('Phase 7(2): server-coding.mjs persists LEGO-RL trajectories on verifyPatch and exports valid JSONL', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-legorl-srv-'));
  const baseDir = path.join(tmpRoot, 'base');
  const dataDir = path.join(tmpRoot, 'data');
  const wsId = 'ws_legorl';
  makeGitRepo(path.join(baseDir, wsId), [
    { path: 'sum.js', content: 'export const sum = (a, b) => a - b;\n' },
    { path: 'sum.test.mjs', content: 'import assert from "node:assert/strict"; import test from "node:test"; import { sum } from "./sum.js"; test("sum", () => assert.equal(sum(2, 3), 5));\n' },
  ]);

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    const start = await mgr.startSession({ workspaceId: wsId, title: 'Fix sum' });
    assert.equal(start.ok, true);
    const sid = start.session.sessionId;
    fs.writeFileSync(path.join(start.session.worktreeDir, 'sum.js'), 'export const sum = (a, b) => a + b;\n', 'utf8');

    const verify = await mgr.verifyPatch({
      workspaceId: wsId,
      sessionId: sid,
      originalRequest: 'Fix sum(a, b) so it adds a + b',
      runTests: true,
      testCommand: 'node --test sum.test.mjs',
      skipBlindVerification: true,
    });
    assert.equal(verify.ok, true);
    assert.ok(verify.legoTrajectoryId);

    const listed = mgr.listLegoRlTrajectories({ workspaceId: wsId, sessionId: sid });
    assert.equal(listed.ok, true);
    assert.equal(listed.total, 1);
    const traj = listed.trajectories[0];
    assert.equal(traj.schemaVersion, LEGO_RL_SCHEMA_VERSION);
    assert.equal(traj.source, 'verify_patch');
    assert.equal(traj.resolved, true);
    assert.ok(traj.promptHash);
    assert.ok(traj.steps.length >= 1);
    assert.ok(traj.finalDiff.hash);

    const exp = mgr.exportLegoRlTrajectoriesJsonl({ workspaceId: wsId });
    assert.equal(exp.ok, true);
    const entries = parseLegoRlTrajectoryJsonl(exp.jsonl);
    assert.ok(entries.length >= 1);
    assert.equal(entries[0].trajectoryId, verify.legoTrajectoryId);

    const single = mgr.getLegoRlTrajectory({ workspaceId: wsId, trajectoryId: verify.legoTrajectoryId });
    assert.equal(single.ok, true);
    assert.equal(single.trajectory.trajectoryId, verify.legoTrajectoryId);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Phase 7(2): runAutomatedEvalSuite emits LEGO-RL trajectories and computes routing tuning recommendations', async () => {
  const res = await runAutomatedEvalSuite({
    suites: ['repo', 'terminal', 'safety'],
    mode: 'reference',
    harnessVersion: 'code-pack-test-v1',
    repoCases: [DEFAULT_REPO_TASK_CASES[0]],
    terminalCases: [DEFAULT_TERMINAL_OPS_CASES[0]],
    safetyCases: [DEFAULT_SAFETY_INJECTION_CASES[0], DEFAULT_SAFETY_INJECTION_CASES[14]],
  });

  assert.equal(res.report.overallPassed, true);
  assert.equal(res.trajectories.length, 4);
  for (const t of res.trajectories) {
    assert.equal(t.schemaVersion, LEGO_RL_SCHEMA_VERSION);
    assert.equal(t.harnessVersion, 'code-pack-test-v1');
    assert.equal(t.source, 'eval_suite');
    assert.equal(t.resolved, true);
    assert.ok(t.steps.length >= 1);
    for (const s of t.steps) {
      assert.ok(s.promptHash);
      assert.ok(Array.isArray(s.compactionEvents));
      assert.ok(s.toolCall);
      assert.ok(s.classifierVerdict);
      assert.ok(s.testOutcome);
      assert.ok(s.finalDiff);
    }
  }
  assert.equal(res.tuningRecommendation.trajectoryCount, 4);
  assert.equal(res.tuningRecommendation.overallPassRate, 1);
  assert.ok(res.tuningRecommendation.modelStats.length >= 1);
  assert.ok(res.tuningRecommendation.roleRecommendations.length >= 2);
});
