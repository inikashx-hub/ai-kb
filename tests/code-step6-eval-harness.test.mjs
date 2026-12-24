import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  DEFAULT_REGRESSION_TASKS,
  compareEvalBaselines,
  computeRetrievalMetrics,
  extractGitCommitEvalCases,
  runGitRetrievalEval,
  runPtaIrtRegressionSuite,
  scorePtaIrtTrajectory,
} from '../code/eval-harness.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initAndCommit(repoDir, files, message) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['add', '-A'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], { cwd: repoDir, stdio: 'ignore' });
}

function buildRealisticGitHistory(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'eval@example.com'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Eval Runner'], { cwd: repoDir, stdio: 'ignore' });

  initAndCommit(
    repoDir,
    {
      'src/auth/jwt.js': 'export function verifyJwt(tok) { return Boolean(tok && tok.includes(".")); }\n',
      'src/auth/session.js': 'import { verifyJwt } from "./jwt.js";\nexport function loadSession(hdr) { return verifyJwt(hdr); }\n',
      'src/billing/invoice.js': 'export function formatInvoice(total) { return "$" + Number(total).toFixed(2); }\n',
      'src/billing/tax.js': 'export function computeTaxRate(region) { return region === "CA" ? 0.08 : 0.05; }\n',
      'src/cache/lru.js': 'export function createLruCache(limit = 64) { return { limit, data: new Map() }; }\n',
      'src/search/tokenizer.js': 'export function tokenizeQuery(q) { return String(q).toLowerCase().split(/\\s+/); }\n',
      'src/search/ranker.js': 'import { tokenizeQuery } from "./tokenizer.js";\nexport function rankDocs(q, docs) { return tokenizeQuery(q).length + docs.length; }\n',
      'src/queue/worker.js': 'export function runWorkerJob(job) { return { id: job.id, ok: true }; }\n',
      'src/storage/blob.js': 'export function encodeBlobKey(ns, id) { return `${ns}:${id}`; }\n',
      'src/ui/navbar.js': 'export function renderNavbar(user) { return `<nav>${user}</nav>`; }\n',
      'src/ui/modal.js': 'export function toggleModal(open) { return !open; }\n',
      'src/metrics/counter.js': 'export function incrementCounter(name, n = 1) { return { name, n }; }\n',
    },
    'chore: initial codebase snapshot'
  );

  const commits = [
    [{ 'src/auth/jwt.js': 'export function verifyJwt(tok) { return Boolean(tok && tok.split(".").length === 3); }\n' }, 'fix(auth): verifyJwt require three segments'],
    [{ 'src/auth/session.js': 'import { verifyJwt } from "./jwt.js";\nexport function loadSession(hdr) { return hdr ? verifyJwt(hdr) : false; }\n' }, 'fix(auth): guard empty header in loadSession'],
    [{ 'src/billing/invoice.js': 'export function formatInvoice(total) { return "$" + Number(total || 0).toFixed(2); }\n' }, 'fix(billing): default formatInvoice total to zero'],
    [{ 'src/billing/tax.js': 'export function computeTaxRate(region) { return region === "CA" ? 0.085 : 0.05; }\n' }, 'fix(billing): update CA computeTaxRate'],
    [{ 'src/cache/lru.js': 'export function createLruCache(limit = 128) { return { limit, data: new Map() }; }\n' }, 'perf(cache): raise default createLruCache limit'],
    [{ 'src/search/tokenizer.js': 'export function tokenizeQuery(q) { return String(q || "").toLowerCase().trim().split(/\\s+/); }\n' }, 'fix(search): trim input in tokenizeQuery'],
    [{ 'src/search/ranker.js': 'import { tokenizeQuery } from "./tokenizer.js";\nexport function rankDocs(q, docs = []) { return tokenizeQuery(q).length + docs.length; }\n' }, 'fix(search): handle missing docs in rankDocs'],
    [{ 'src/queue/worker.js': 'export function runWorkerJob(job) { return { id: job?.id || "", ok: Boolean(job) }; }\n' }, 'fix(queue): validate job object in runWorkerJob'],
    [{ 'src/storage/blob.js': 'export function encodeBlobKey(ns, id) { return `${String(ns).trim()}:${id}`; }\n' }, 'fix(storage): trim namespace in encodeBlobKey'],
    [{ 'src/ui/navbar.js': 'export function renderNavbar(user = "Guest") { return `<nav>${user}</nav>`; }\n' }, 'fix(ui): fallback label in renderNavbar'],
    [{ 'src/ui/modal.js': 'export function toggleModal(open = false) { return !Boolean(open); }\n' }, 'fix(ui): coerce flag in toggleModal'],
    [{ 'src/metrics/counter.js': 'export function incrementCounter(name, n = 1) { return { name, n: Math.max(0, n) }; }\n' }, 'fix(metrics): clamp incrementCounter delta'],
    [{ 'src/added-later.js': 'export const addedLater = true;\n', 'src/cache/lru.js': 'export function createLruCache(limit = 256) { return { limit, data: new Map() }; }\n' }, 'feat(cache): bump createLruCache and add added-later helper'],
  ];

  for (const [files, msg] of commits) {
    initAndCommit(repoDir, files, msg);
  }
}

test('computeRetrievalMetrics computes recall@k, precision@k, hit@1, hit@k, and MRR accurately', () => {
  const m = computeRetrievalMetrics(['a.js', 'b.js', 'c.js', 'd.js', 'e.js'], ['b.js', 'd.js'], 5);
  assert.equal(m.hits, 2);
  assert.equal(m.recallAtK, 1);
  assert.equal(m.precisionAtK, 0.4);
  assert.equal(m.hitAt1, 0);
  assert.equal(m.hitAtK, 1);
  assert.equal(m.mrr, 0.5);
  assert.equal(m.firstHitRank, 2);

  const empty = computeRetrievalMetrics(['a.js'], [], 5);
  assert.equal(empty.recallAtK, 0);
  assert.equal(empty.mrr, 0);
  assert.equal(empty.firstHitRank, null);
});

test('runGitRetrievalEval replays real commits with zero future leakage and reports recall@5 and MRR', () => {
  const repoDir = makeTempDir('aikb-step6-git-');
  const nonGitDir = makeTempDir('aikb-step6-nogit-');
  try {
    buildRealisticGitHistory(repoDir);

    // Ensure brand-new files added in a commit are excluded from the pre-commit evaluation set
    const extracted = extractGitCommitEvalCases(repoDir, { maxCommits: 50 });
    assert.equal(extracted.ok, true);
    assert.equal(extracted.cases.length, 13);
    const latestCase = extracted.cases[0];
    assert.equal(latestCase.actualFiles.includes('src/added-later.js'), false, 'New file must not leak into parent snapshot');
    assert.deepEqual(latestCase.actualFiles, ['src/cache/lru.js']);

    const report = runGitRetrievalEval(repoDir, { maxCommits: 50, topK: 5, iterations: 10 });
    assert.equal(report.ok, true);
    assert.equal(report.commitCount, 13);
    assert.ok(report.avgRecallAtK >= 0.85, `Expected high recall@5 on symbol commits, got ${report.avgRecallAtK}`);
    assert.ok(report.mrr >= 0.75, `Expected high MRR on symbol commits, got ${report.mrr}`);
    assert.match(report.summary, /0 LLM calls/);

    // Graceful non-git handling
    const missing = runGitRetrievalEval(nonGitDir);
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, 'not_a_git_repo');
    assert.equal(missing.commitCount, 0);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(nonGitDir, { recursive: true, force: true });
  }
});

test('scorePtaIrtTrajectory distinguishes clean passes, retry-heavy passes, near-misses, and total failures', () => {
  const cleanPass = scorePtaIrtTrajectory({
    taskId: 't1',
    passed: true,
    expectedFiles: ['a.js'],
    localizedFiles: ['a.js'],
    failedEditRetries: 0,
    testExitCode: 0,
    stepsTaken: 2,
    stepBudget: 3,
  });
  const flakyPass = scorePtaIrtTrajectory({
    taskId: 't2',
    passed: true,
    expectedFiles: ['a.js'],
    localizedFiles: ['a.js'],
    failedEditRetries: 4,
    testExitCode: 0,
    stepsTaken: 8,
    stepBudget: 3,
  });
  const nearMiss = scorePtaIrtTrajectory({
    taskId: 't3',
    passed: false,
    expectedFiles: ['a.js'],
    localizedFiles: ['a.js'],
    failedEditRetries: 1,
    testExitCode: 1,
    stepsTaken: 3,
    stepBudget: 3,
  });
  const totalFail = scorePtaIrtTrajectory({
    taskId: 't4',
    passed: false,
    expectedFiles: ['a.js'],
    localizedFiles: ['unrelated.js'],
    failedEditRetries: 5,
    testExitCode: 1,
    stepsTaken: 12,
    stepBudget: 3,
  });

  assert.equal(cleanPass.ptaScore, 1);
  assert.ok(cleanPass.ptaScore > flakyPass.ptaScore);
  assert.ok(flakyPass.ptaScore > nearMiss.ptaScore);
  assert.ok(nearMiss.ptaScore > totalFail.ptaScore);
});

test('runPtaIrtRegressionSuite runs all 20 deterministic real-repo tasks with process telemetry and detects baseline regressions', async () => {
  assert.equal(DEFAULT_REGRESSION_TASKS.length, 20);
  const report = await runPtaIrtRegressionSuite();
  assert.equal(report.totalTasks, 20);
  assert.equal(report.ok, true, `Expected all 20 regression tasks to pass, got failures: ${report.tasks.filter(t => !t.passed).map(t => t.taskId).join(', ')}`);
  assert.equal(report.passedCount, 20);
  assert.equal(report.passRate, 1);
  assert.ok(report.avgPtaScore >= 0.95, `Expected avgPtaScore >= 0.95, got ${report.avgPtaScore}`);
  assert.ok(report.estimatedTheta > 2);
  assert.ok(Object.keys(report.byCategory).length >= 6);

  // Baseline self-compare shows no regression
  const same = compareEvalBaselines(report, report);
  assert.equal(same.regressed, false);
  assert.equal(same.newlyFailingTasks.length, 0);

  // Retry spike triggers regression detection even when passRate stays 100%
  const retrySpike = {
    ...report,
    totalFailedEditRetries: report.totalFailedEditRetries + 5,
    avgProcessScore: Number((report.avgProcessScore - 0.1).toFixed(4)),
    avgPtaScore: Number((report.avgPtaScore - 0.045).toFixed(4)),
  };
  const diff = compareEvalBaselines(retrySpike, report);
  assert.equal(diff.regressed, true);
  assert.ok(diff.reasons.some(r => /retries/i.test(r)));
  assert.ok(diff.reasons.some(r => /process score/i.test(r)));
});
