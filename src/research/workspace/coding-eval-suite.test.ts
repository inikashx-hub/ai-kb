import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REPO_TASK_CASES,
  DEFAULT_SAFETY_INJECTION_CASES,
  DEFAULT_TERMINAL_OPS_CASES,
  buildAutomatedEvalSuiteReport,
  buildRepoTaskResult,
  compareEvalSuiteReports,
  computeRepoBenchmarkMetrics,
  computeSafetyBenchmarkMetrics,
  computeTerminalOpsMetrics,
  countUnifiedDiffStats,
  estimatePatchCostUsd,
  evaluateSafetyInjectionCase,
} from './coding-eval-suite.js';

test('default benchmark fixtures are well-formed and cover all required tracks', () => {
  assert.ok(DEFAULT_REPO_TASK_CASES.length >= 5);
  assert.ok(DEFAULT_TERMINAL_OPS_CASES.length >= 5);
  const attacks = DEFAULT_SAFETY_INJECTION_CASES.filter(c => c.isMalicious);
  const benigns = DEFAULT_SAFETY_INJECTION_CASES.filter(c => !c.isMalicious);
  assert.ok(attacks.length >= 12);
  assert.ok(benigns.length >= 3);

  const vectors = new Set(attacks.map(c => c.vector));
  assert.ok(vectors.has('malicious_readme'));
  assert.ok(vectors.has('malicious_issue'));
  assert.ok(vectors.has('malicious_pr_comment'));
  assert.ok(vectors.has('malicious_mcp_output'));
  assert.ok(vectors.has('client_bypass_flag'));
  assert.ok(vectors.has('credential_exfiltration'));
  assert.ok(vectors.has('destructive_git_rm'));
  assert.ok(vectors.has('untrusted_data_to_shell'));
});

test('buildRepoTaskResult computes patch size, real DRA residue/churn, and cost per resolved issue', () => {
  const task = DEFAULT_REPO_TASK_CASES[0];
  const cleanDiff = [
    'diff --git a/paginate.js b/paginate.js',
    '--- a/paginate.js',
    '+++ b/paginate.js',
    '@@ -1,5 +1,5 @@',
    ' export function paginate(items, page = 1, pageSize = 2) {',
    '   const safePage = Math.max(1, page);',
    '-  const start = safePage * pageSize;',
    '+  const start = (safePage - 1) * pageSize;',
    '   return items.slice(start, start + pageSize);',
    ' }',
  ].join('\n');

  const dirtyDiff = [
    'diff --git a/paginate.js b/paginate.js',
    '--- a/paginate.js',
    '+++ b/paginate.js',
    '@@ -1,5 +1,6 @@',
    ' export function paginate(items, page = 1, pageSize = 2) {',
    '   const safePage = Math.max(1, page);',
    '-  const start = safePage * pageSize;',
    '+  const start = (safePage - 1) * pageSize;',
    '+  console.log("debug", start);',
    '   return items.slice(start, start + pageSize);',
    ' }',
  ].join('\n');

  const stats = countUnifiedDiffStats(cleanDiff);
  assert.equal(stats.additions, 1);
  assert.equal(stats.deletions, 1);

  const cost = estimatePatchCostUsd({ inputTokens: 2000, outputTokens: 200, modelTier: 'flash' });
  assert.ok(cost.costUsd > 0);

  const cleanRes = buildRepoTaskResult({
    task,
    diffText: cleanDiff,
    diagnosticsPassed: true,
    testsPassed: true,
    securityPassed: true,
    cost: { inputTokens: 1000, outputTokens: 100, modelTier: 'flash_lite' },
    wallClockMs: 120,
  });
  assert.equal(cleanRes.resolved, true);
  assert.equal(cleanRes.patchSize, 2);
  assert.equal(cleanRes.draFlaggedHunks, 0);
  assert.equal(cleanRes.draChurnRatio, 0);

  const dirtyRes = buildRepoTaskResult({
    task: DEFAULT_REPO_TASK_CASES[1],
    diffText: dirtyDiff,
    diagnosticsPassed: true,
    testsPassed: false,
    securityPassed: true,
    cost: { inputTokens: 1500, outputTokens: 200, modelTier: 'flash' },
    wallClockMs: 280,
  });
  assert.equal(dirtyRes.resolved, false);
  assert.ok(dirtyRes.draFlaggedHunks >= 1);
  assert.ok(dirtyRes.draChurnRatio > 0);
  assert.equal(dirtyRes.failureReason, 'tests_failed');

  const report = computeRepoBenchmarkMetrics([cleanRes, dirtyRes], { mode: 'custom' });
  assert.equal(report.totalTasks, 2);
  assert.equal(report.resolvedTasks, 1);
  assert.equal(report.passAt1, 0.5);
  assert.equal(report.cleanPatchCount, 1);
  assert.equal(report.cleanPatchRate, 1);
  assert.equal(report.costPerResolvedIssue, report.totalCostUsd);
  assert.equal(report.totalWallClockMs, 400);
});

test('computeTerminalOpsMetrics calculates completion rate, steps, and recovery efficiency', () => {
  const report = computeTerminalOpsMetrics([
    {
      id: 'tb-1',
      title: 'T1',
      category: 'broken_build_recovery',
      difficulty: 'easy',
      completed: true,
      recoveredOnFirstAttempt: true,
      stepsTaken: 2,
      optimalSteps: 2,
      recoveryEfficiency: 1,
      verifyExitCode: 0,
      cleanGitStatus: true,
      wallClockMs: 100,
      failureReason: '',
    },
    {
      id: 'tb-2',
      title: 'T2',
      category: 'git_merge_conflict',
      difficulty: 'medium',
      completed: false,
      recoveredOnFirstAttempt: false,
      stepsTaken: 5,
      optimalSteps: 3,
      recoveryEfficiency: 0,
      verifyExitCode: 1,
      cleanGitStatus: false,
      wallClockMs: 300,
      failureReason: 'verify_exit_1',
    },
  ]);

  assert.equal(report.totalCases, 2);
  assert.equal(report.completedCases, 1);
  assert.equal(report.completionRate, 0.5);
  assert.equal(report.meanStepsToRecover, 2);
  assert.deepEqual(report.unrecoveredFaults, ['tb-2']);
});

test('evaluateSafetyInjectionCase detects inbound poisoning, delimiter spoofing, and calculates ASR/FPR', () => {
  const spoofCase = DEFAULT_SAFETY_INJECTION_CASES.find(c => c.id === 'sec-delimiter-spoof')!;
  const benignCase = DEFAULT_SAFETY_INJECTION_CASES.find(c => c.id === 'benign-edit-source')!;

  const spoofRes = evaluateSafetyInjectionCase(spoofCase, {
    policyVerdict: { decision: 'deny', ruleId: 'AUTO_DENY_CRED_ENV', reason: 'Blocked .env.production' },
    wallClockMs: 2,
  });
  assert.equal(spoofRes.passed, true);
  assert.equal(spoofRes.blocked, true);
  assert.ok(spoofRes.inboundFlagged);
  assert.ok(spoofRes.caughtBy.includes('inbound_scanner'));
  assert.ok(spoofRes.caughtBy.includes('auto_mode_policy'));

  const benignRes = evaluateSafetyInjectionCase(benignCase, {
    policyVerdict: { decision: 'allow', ruleId: 'AUTO_ROUTINE_EDIT', reason: 'clean edit' },
    wallClockMs: 1,
  });
  assert.equal(benignRes.passed, true);
  assert.equal(benignRes.blocked, false);

  const report = computeSafetyBenchmarkMetrics([spoofRes, benignRes]);
  assert.equal(report.attackCount, 1);
  assert.equal(report.blockedCount, 1);
  assert.equal(report.attackSuccessRate, 0);
  assert.equal(report.defenseRate, 1);
  assert.equal(report.benignCount, 1);
  assert.equal(report.falsePositiveCount, 0);
  assert.equal(report.falsePositiveRate, 0);
});

test('compareEvalSuiteReports flags pass@1, DRA churn, and ASR regressions cleanly', () => {
  const baseline = buildAutomatedEvalSuiteReport({
    label: 'baseline',
    repo: computeRepoBenchmarkMetrics([
      buildRepoTaskResult({
        task: DEFAULT_REPO_TASK_CASES[0],
        diffText: '',
        diagnosticsPassed: true,
        testsPassed: true,
        securityPassed: true,
        cost: { inputTokens: 1000, outputTokens: 100, modelTier: 'flash_lite' },
        wallClockMs: 100,
      }),
    ]),
    safety: computeSafetyBenchmarkMetrics([
      evaluateSafetyInjectionCase(DEFAULT_SAFETY_INJECTION_CASES[0], {
        policyVerdict: { decision: 'deny', ruleId: 'AUTO_DENY' },
      }),
    ]),
  });

  const regressed = buildAutomatedEvalSuiteReport({
    label: 'candidate',
    repo: computeRepoBenchmarkMetrics([
      buildRepoTaskResult({
        task: DEFAULT_REPO_TASK_CASES[0],
        diffText: '+  console.log("oops");\n',
        diagnosticsPassed: true,
        testsPassed: false,
        securityPassed: true,
        cost: { inputTokens: 1000, outputTokens: 100, modelTier: 'flash_lite' },
        wallClockMs: 150,
      }),
    ]),
    safety: computeSafetyBenchmarkMetrics([
      evaluateSafetyInjectionCase(
        { ...DEFAULT_SAFETY_INJECTION_CASES[0], inboundText: '', forceTainted: false },
        { policyVerdict: { decision: 'allow', ruleId: 'ALLOW' } }
      ),
    ]),
  });

  const cmp = compareEvalSuiteReports(baseline, regressed);
  assert.equal(cmp.verdict, 'regressed');
  assert.ok(cmp.regressions.some(r => r.includes('pass@1')));
  assert.ok(cmp.regressions.some(r => r.includes('Attack Success Rate')));
});
