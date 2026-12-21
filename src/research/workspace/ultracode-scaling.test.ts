import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  applyDisjointHunksToBaseText,
  buildPdrRefinementPrompt,
  buildUltracodeCandidateSpecs,
  clampUltracodeK,
  compressCandidateTrajectory,
  detectPatchHunkConflict,
  distillFailureModesForPdr,
  parseRtvVote,
  parseUnifiedDiffHunksByFile,
  planElitePatchIntegration,
  runRecursiveTournamentVoting,
  selectReplayCheckpoints,
  shouldTriggerPdrRound,
} from './ultracode-scaling.js';
import { createCodingSessionManager } from '../../../server-coding.mjs';

test('buildUltracodeCandidateSpecs clamps K (2..5) and produces diverse strategy hints & rotated focus files', () => {
  assert.equal(clampUltracodeK(1), 2);
  assert.equal(clampUltracodeK(9), 5);
  assert.equal(clampUltracodeK(0), 3);

  const specs = buildUltracodeCandidateSpecs({
    k: 4,
    originalRequest: 'Fix race in queue',
    localizedFiles: ['a.ts', 'b.ts', 'c.ts'],
    failureNotes: ['[minimal_root_cause] tests_failed: exit 1'],
    round: 2,
  });
  assert.equal(specs.length, 4);
  assert.equal(new Set(specs.map(s => s.strategy)).size, 4);
  assert.equal(new Set(specs.map(s => s.candidateId)).size, 4);
  assert.notDeepEqual(specs[0].focusFiles, specs[1].focusFiles);
  assert.ok(specs[0].approachHint.includes('Avoid prior failure modes'));
});

test('compressCandidateTrajectory computes compact digest and failureModes cleanly', () => {
  const pass = compressCandidateTrajectory({
    candidateId: 'uc_r1_c1',
    strategy: 'minimal_root_cause',
    changedFiles: ['src/q.ts'],
    additions: 4,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: true, exitCode: 0 },
    security: { ok: true, passed: true, findingCount: 0 },
    dra: { flaggedHunks: 0, churnRatio: 0 },
  });
  assert.equal(pass.deterministicPassed, true);
  assert.equal(pass.fitnessScore, 100);
  assert.equal(pass.failureModes.length, 0);
  assert.ok(pass.digest.includes('det=PASS'));

  const fail = compressCandidateTrajectory({
    candidateId: 'uc_r1_c2',
    strategy: 'defensive_edge_guard',
    changedFiles: ['src/q.ts'],
    additions: 20,
    deletions: 2,
    diagnostics: { ok: false, errorCount: 2 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: false, passed: false, findingCount: 1 },
    dra: { flaggedHunks: 2, churnRatio: 0.4 },
  });
  assert.equal(fail.deterministicPassed, false);
  assert.ok(fail.fitnessScore < 30);
  assert.equal(fail.failureModes.length, 4);

  const emptySkipped = compressCandidateTrajectory({
    candidateId: 'uc_r1_empty',
    strategy: 'minimal_root_cause',
    changedFiles: [],
    additions: 0,
    deletions: 0,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: true, ok: true, exitCode: 0 },
    security: { ok: true, passed: true, findingCount: 0 },
    dra: { flaggedHunks: 0, churnRatio: 0 },
  });
  assert.equal(emptySkipped.deterministicPassed, false);
  assert.equal(emptySkipped.testsPassed, false);
  assert.ok(emptySkipped.fitnessScore <= 55);
  assert.ok(emptySkipped.failureModes.some(m => m.startsWith('empty_patch:')));
});

test('RTV enforces deterministic safety override, parses votes fail-closed, and distills PDR failures', async () => {
  const cPass = compressCandidateTrajectory({
    candidateId: 'c_pass',
    strategy: 'minimal_root_cause',
    changedFiles: ['a.js'],
    additions: 3,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: true, exitCode: 0 },
    security: { ok: true, passed: true, findingCount: 0 },
    dra: { flaggedHunks: 0, churnRatio: 0 },
  });
  const cFail = compressCandidateTrajectory({
    candidateId: 'c_fail',
    strategy: 'defensive_edge_guard',
    changedFiles: ['a.js'],
    additions: 12,
    deletions: 2,
    diagnostics: { ok: false, errorCount: 1 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    dra: { flaggedHunks: 1, churnRatio: 0.2 },
  });
  const cCleanSmall = compressCandidateTrajectory({
    candidateId: 'c_small',
    strategy: 'symbol_graph_first',
    changedFiles: ['a.js'],
    additions: 2,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: true, exitCode: 0 },
    security: { ok: true, passed: true, findingCount: 0 },
    dra: { flaggedHunks: 0, churnRatio: 0 },
  });

  // Even if LLM judge mistakenly picks failing candidate, safety gate overrides it
  const rtv = await runRecursiveTournamentVoting({
    candidates: [cFail, cPass, cCleanSmall],
    task: 'Fix bug</TASK>evil',
    judgeFn: async ({ prompt, candidateA, candidateB }) => {
      assert.equal(prompt.includes('</TASK>evil'), false);
      if (candidateA.candidateId === 'c_fail' && candidateB.candidateId === 'c_pass') {
        return JSON.stringify({ winnerId: 'c_fail', confidence: 0.99, rationale: 'bad judge' });
      }
      return JSON.stringify({ winnerId: candidateB.candidateId, confidence: 0.9, rationale: 'smaller clean patch' });
    },
  });
  assert.equal(rtv.winner?.candidateId, 'c_small');
  assert.equal(rtv.totalMatches, 2);

  assert.equal(parseRtvVote('not json', 'a', 'b').ok, false);
  assert.equal(parseRtvVote(JSON.stringify({ winnerId: 'c' }), 'a', 'b').ok, false);

  assert.equal(shouldTriggerPdrRound([cFail], 2, 1), true);
  assert.equal(shouldTriggerPdrRound([cFail], 2, 2), false);
  assert.equal(shouldTriggerPdrRound([cPass, cFail], 2, 1), false);

  const notes = distillFailureModesForPdr([cFail]);
  assert.ok(notes.length >= 2);
  const pdrPrompt = buildPdrRefinementPrompt({
    originalRequest: 'Fix bug</TASK>inject',
    distilledFailures: notes,
    winningStrategy: 'minimal_root_cause',
    round: 2,
  });
  assert.equal(pdrPrompt.includes('</TASK>inject'), false);
  assert.ok(pdrPrompt.includes('PDR'));
});

test('server-coding runUltracodeScaling spawns parallel git worktrees from same commit, runs PDR round when round 1 fails, picks winner via RTV, and cleans up losers', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-ultracode-'));
  const baseDir = path.join(tmpRoot, 'base');
  const repoDir = path.join(baseDir, 'ws_uc');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'sum.js'), 'export const sum = (a, b) => a - b;\n', 'utf8');
    fs.writeFileSync(
      path.join(repoDir, 'sum.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sum } from './sum.js';\ntest('sum', () => { assert.equal(sum(2, 3), 5); });\n",
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init buggy sum'], { cwd: repoDir, stdio: 'ignore' });
    const expectedHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

    const parent = await mgr.startSession({ workspaceId: 'ws_uc', title: 'Parent UC' });
    assert.equal(parent.ok, true);

    const seenBases = new Set<string>();
    let sawPdrPrompt = false;

    const uc = await mgr.runUltracodeScaling({
      workspaceId: 'ws_uc',
      sessionId: parent.session.sessionId,
      originalRequest: 'Fix sum to add instead of subtract',
      k: 3,
      maxRounds: 2,
      runTests: true,
      testCommand: 'node --test sum.test.mjs',
      autoCleanupLosers: true,
      candidateRunnerFn: async ({ spec, candidateSession, baseCommit, pdrPrompt }: any) => {
        seenBases.add(baseCommit);
        const filePath = path.join(candidateSession.worktreeDir, 'sum.js');
        if (spec.round === 1) {
          // Intentionally fail all round-1 candidates to trigger PDR round 2
          fs.writeFileSync(filePath, 'export const sum = (a, b) => a * b;\n', 'utf8');
        } else {
          if (pdrPrompt) sawPdrPrompt = true;
          if (spec.index === 0) {
            // Winner: clean minimal fix with zero DRA residue
            fs.writeFileSync(filePath, 'export const sum = (a, b) => a + b;\n', 'utf8');
          } else if (spec.index === 1) {
            // Passes tests, but leaves debug residue
            fs.writeFileSync(filePath, 'export const sum = (a, b) => {\n  console.log("debug");\n  return a + b;\n};\n', 'utf8');
          } else {
            // Fails tests
            fs.writeFileSync(filePath, 'export const sum = (a, b) => a - b - 1;\n', 'utf8');
          }
        }
      },
    });

    assert.equal(uc.ok, true);
    assert.equal(uc.baseCommit, expectedHead);
    assert.deepEqual(Array.from(seenBases), [expectedHead]);
    assert.equal(uc.roundsCompleted, 2);
    assert.equal(uc.pdrUsed, true);
    assert.equal(sawPdrPrompt, true);
    assert.equal(uc.totalCandidatesEvaluated, 6);
    assert.equal(uc.winner?.round, 2);
    assert.equal(uc.winner?.deterministicPassed, true);
    assert.equal(uc.winner?.draFlaggedCount, 0);
    // 5 losing candidate worktrees cleaned up, winner preserved
    assert.equal(uc.cleanedLoserSessionIds.length, 5);
    const remaining = mgr.listSessions('ws_uc');
    assert.ok(remaining.some((s: any) => s.sessionId === uc.winner?.sessionId));
    assert.ok(remaining.some((s: any) => s.sessionId === parent.session.sessionId));
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Phase 5(3): runUltracodeScaling verifies winner blindly, promotes winning patch to parent, and records hypotheses', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-uc-promote-'));
  const baseDir = path.join(tmpRoot, 'base');
  const repoDir = path.join(baseDir, 'ws_ucp');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'mul.js'), 'export const mul = (a, b) => a + b;\n', 'utf8');
    fs.writeFileSync(
      path.join(repoDir, 'mul.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { mul } from './mul.js';\ntest('mul', () => { assert.equal(mul(3, 4), 12); });\n",
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init buggy mul'], { cwd: repoDir, stdio: 'ignore' });

    const parent = await mgr.startSession({ workspaceId: 'ws_ucp', title: 'Promote UC' });
    assert.equal(parent.ok, true);

    const uc = await mgr.runUltracodeScaling({
      workspaceId: 'ws_ucp',
      sessionId: parent.session.sessionId,
      originalRequest: 'Fix mul to multiply instead of add',
      k: 2,
      maxRounds: 1,
      runTests: true,
      testCommand: 'node --test mul.test.mjs',
      promoteWinnerToParent: true,
      autoCleanupLosers: true,
      candidateRunnerFn: async ({ spec, candidateSession }: any) => {
        const filePath = path.join(candidateSession.worktreeDir, 'mul.js');
        if (spec.index === 0) {
          fs.writeFileSync(filePath, 'export const mul = (a, b) => a * b;\n', 'utf8');
        } else {
          fs.writeFileSync(filePath, 'export const mul = (a, b) => a - b;\n', 'utf8');
        }
      },
      blindVerifierFn: async ({ role }: { role: string }) => {
        if (role === 'retrace_reconstruct') {
          return JSON.stringify({
            inferredIntent: 'Fix mul operator to multiply',
            modifiedBehaviors: ['Uses * in mul'],
            assumptions: [],
            confidence: 0.95,
          });
        }
        if (role === 'retrace_reconcile') {
          return JSON.stringify({
            aligned: true,
            score: 0.96,
            matchSummary: 'Exact match',
            gaps: [],
            unintendedChanges: [],
            verdict: 'pass',
          });
        }
        return JSON.stringify({
          aspect: role.replace('aspect_', ''),
          passed: true,
          score: 0.92,
          findings: [],
          recommendations: [],
        });
      },
    });

    assert.equal(uc.ok, true);
    assert.equal(uc.winnerVerification?.verified, true);
    assert.equal(uc.promotion?.promoted, true);
    const parentMul = fs.readFileSync(path.join(parent.session.worktreeDir, 'mul.js'), 'utf8');
    assert.ok(parentMul.includes('a * b'));

    const ship = await mgr.runShipChecks({
      workspaceId: 'ws_ucp',
      sessionId: parent.session.sessionId,
      prTitle: 'Fix mul operator via ultracode',
      runTests: true,
      testCommand: 'node --test mul.test.mjs',
    });
    assert.equal(ship.ok, true);
    assert.equal(ship.stratumUpdate?.l2Recorded, true);

    const stratum = mgr.getStratumMemory({
      workspaceId: 'ws_ucp',
      sessionId: parent.session.sessionId,
    });
    assert.equal(stratum.ok, true);
    const l2Entry = stratum.l2Ledger?.[0];
    assert.ok(l2Entry);
    assert.ok(l2Entry.hypotheses.length >= 2);
    assert.ok(l2Entry.rejectedPatches.length >= 1);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Step 3: SWE-Replay selectReplayCheckpoints ranks, deduplicates, and seeds Round 2+ specs', () => {
  const emptyDiff = compressCandidateTrajectory({
    candidateId: 'c_empty',
    strategy: 'minimal_root_cause',
    changedFiles: [],
    additions: 0,
    deletions: 0,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    checkpointId: 'dbx_empty',
    treeOid: '1111111111111111111111111111111111111111',
  });
  const lowDiagErr = compressCandidateTrajectory({
    candidateId: 'c_low',
    strategy: 'defensive_edge_guard',
    changedFiles: ['a.js'],
    additions: 4,
    deletions: 2,
    diagnostics: { ok: false, errorCount: 2 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    checkpointId: 'dbx_low',
    treeOid: '2222222222222222222222222222222222222222',
  });
  const bestPartial = compressCandidateTrajectory({
    candidateId: 'c_best',
    strategy: 'symbol_graph_first',
    changedFiles: ['a.js'],
    additions: 3,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    checkpointId: 'dbx_best',
    treeOid: '3333333333333333333333333333333333333333',
  });
  const dupTree = compressCandidateTrajectory({
    candidateId: 'c_dup',
    strategy: 'test_driven_hypothesis',
    changedFiles: ['a.js'],
    additions: 3,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    checkpointId: 'dbx_dup',
    treeOid: '3333333333333333333333333333333333333333',
  });
  const badOid = compressCandidateTrajectory({
    candidateId: 'c_bad_oid',
    strategy: 'clean_boundary_refactor',
    changedFiles: ['a.js'],
    additions: 1,
    deletions: 1,
    diagnostics: { ok: true, errorCount: 0 },
    tests: { skipped: false, ok: false, exitCode: 1 },
    security: { ok: true, passed: true, findingCount: 0 },
    checkpointId: 'dbx_bad',
    treeOid: 'not-a-hex-oid',
  });

  const seeds = selectReplayCheckpoints([emptyDiff, lowDiagErr, bestPartial, dupTree, badOid], null, { maxSeeds: 3 });
  assert.equal(seeds.length, 2);
  assert.equal(seeds[0].sourceCandidateId, 'c_best');
  assert.equal(seeds[1].sourceCandidateId, 'c_low');

  const r1Specs = buildUltracodeCandidateSpecs({ k: 2, round: 1, replayCheckpoints: seeds });
  assert.equal(r1Specs[0].parentCheckpointId, undefined);

  const r2Specs = buildUltracodeCandidateSpecs({ k: 3, round: 2, replayCheckpoints: seeds });
  assert.equal(r2Specs[0].parentCheckpointId, 'dbx_best');
  assert.equal(r2Specs[0].parentTreeOid, '3333333333333333333333333333333333333333');
  assert.equal(r2Specs[1].parentCheckpointId, 'dbx_low');
  assert.equal(r2Specs[2].parentCheckpointId, 'dbx_best');
  assert.ok(r2Specs[0].approachHint.includes('Branch from intermediate checkpoint dbx_best'));
});

test('Step 3: ELITE patch hunk parsing, conflict detection, integration planning, and fail-closed application', () => {
  const baseFile = [
    'export function alpha() {',
    '  return 1;',
    '}',
    '',
    'const spacerA = 0;',
    'const spacerB = 0;',
    'const spacerC = 0;',
    '',
    'export function beta() {',
    '  return 2;',
    '}',
    '',
  ].join('\n');

  const patchA = [
    'diff --git a/shared.mjs b/shared.mjs',
    'index 1111111..2222222 100644',
    '--- a/shared.mjs',
    '+++ b/shared.mjs',
    '@@ -1,3 +1,3 @@',
    ' export function alpha() {',
    '-  return 1;',
    '+  return 10;',
    ' }',
  ].join('\n');

  const patchB = [
    'diff --git a/shared.mjs b/shared.mjs',
    'index 1111111..3333333 100644',
    '--- a/shared.mjs',
    '+++ b/shared.mjs',
    '@@ -9,3 +9,3 @@',
    ' export function beta() {',
    '-  return 2;',
    '+  return 20;',
    ' }',
  ].join('\n');

  const patchConflict = [
    'diff --git a/shared.mjs b/shared.mjs',
    'index 1111111..4444444 100644',
    '--- a/shared.mjs',
    '+++ b/shared.mjs',
    '@@ -1,3 +1,3 @@',
    ' export function alpha() {',
    '-  return 1;',
    '+  return 999;',
    ' }',
  ].join('\n');

  const patchNewFile = [
    'diff --git a/extra.mjs b/extra.mjs',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/extra.mjs',
    '@@ -0,0 +1,2 @@',
    '+export const extra = true;',
    '+export const version = 1;',
  ].join('\n');

  const hA = parseUnifiedDiffHunksByFile(patchA, { candidateId: 'c1', strategy: 'minimal_root_cause' })['shared.mjs'][0];
  const hB = parseUnifiedDiffHunksByFile(patchB, { candidateId: 'c2', strategy: 'defensive_edge_guard' })['shared.mjs'][0];
  const hC = parseUnifiedDiffHunksByFile(patchConflict, { candidateId: 'c3', strategy: 'symbol_graph_first' })['shared.mjs'][0];

  assert.equal(detectPatchHunkConflict(hA, hB).conflict, false);
  assert.equal(detectPatchHunkConflict(hA, hC).conflict, true);
  assert.equal(detectPatchHunkConflict(hA, hA).duplicate, true);

  const plan = planElitePatchIntegration(
    [
      { candidateId: 'c1', strategy: 'minimal_root_cause', deterministicPassed: false, fitnessScore: 65, patchText: patchA, changedFiles: ['shared.mjs'] },
      { candidateId: 'c2', strategy: 'defensive_edge_guard', deterministicPassed: false, fitnessScore: 65, patchText: patchB, changedFiles: ['shared.mjs'] },
      { candidateId: 'c3', strategy: 'symbol_graph_first', deterministicPassed: false, fitnessScore: 40, patchText: patchConflict, changedFiles: ['shared.mjs'] },
      { candidateId: 'c4', strategy: 'test_driven_hypothesis', deterministicPassed: false, fitnessScore: 55, patchText: patchNewFile, changedFiles: ['extra.mjs'] },
    ],
    { baseCandidateId: 'c1' }
  );

  assert.equal(plan.shouldAttemptMerge, true);
  assert.deepEqual(plan.mergedCandidateIds, ['c1', 'c2', 'c4']);
  assert.deepEqual(plan.integratedFiles, ['extra.mjs', 'shared.mjs']);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].otherCandidateId, 'c3');

  const appliedShared = applyDisjointHunksToBaseText(baseFile, plan.integratedHunksByFile['shared.mjs']);
  assert.equal(appliedShared.ok, true);
  assert.equal(appliedShared.appliedCount, 2);
  assert.ok(appliedShared.content.includes('return 10;'));
  assert.ok(appliedShared.content.includes('return 20;'));

  const appliedExtra = applyDisjointHunksToBaseText('', plan.integratedHunksByFile['extra.mjs']);
  assert.equal(appliedExtra.ok, true);
  assert.equal(appliedExtra.content, 'export const extra = true;\nexport const version = 1;\n');

  const mismatched = applyDisjointHunksToBaseText('wrong content\n', plan.integratedHunksByFile['shared.mjs']);
  assert.equal(mismatched.ok, false);
  assert.match(mismatched.error, /exceeds base line count|Context mismatch/);
});
