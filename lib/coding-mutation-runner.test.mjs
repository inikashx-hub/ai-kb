import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { runHunkMutationSuite, runReproTestRedGreen } from './coding-mutation-runner.mjs';

function makeTempRepo() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-mut-runner-'));
  execFileSync('git', ['init'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
  return tmpDir;
}

test('runHunkMutationSuite excludes dist, .next, build, coverage from scratch worktree and leaves source clean', () => {
  const repoDir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true });
    for (const ignored of ['dist', '.next', 'build', 'coverage']) {
      fs.mkdirSync(path.join(repoDir, ignored), { recursive: true });
      fs.writeFileSync(path.join(repoDir, ignored, 'sentinel.txt'), 'should-not-copy\n', 'utf8');
    }

    const baseSrc = 'export function isPositive(x) {\n  return false;\n}\n';
    fs.writeFileSync(path.join(repoDir, 'src', 'num.mjs'), baseSrc, 'utf8');
    fs.writeFileSync(
      path.join(repoDir, 'tests', 'num.test.mjs'),
      [
        "import fs from 'node:fs';",
        "import assert from 'node:assert/strict';",
        "import { isPositive } from '../src/num.mjs';",
        "for (const dir of ['dist', '.next', 'build', 'coverage']) {",
        "  assert.equal(fs.existsSync(dir), false, `${dir} must be excluded from scratch copy`);",
        '}',
        'assert.equal(isPositive(5), true);',
        'assert.equal(isPositive(1), true);',
        'assert.equal(isPositive(0), false);',
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: repoDir, stdio: 'ignore' });

    const patchedSrc = 'export function isPositive(x) {\n  if (x > 0) return true;\n  return false;\n}\n';
    fs.writeFileSync(path.join(repoDir, 'src', 'num.mjs'), patchedSrc, 'utf8');
    const diffText = execFileSync('git', ['diff', '--unified=3', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });

    const report = runHunkMutationSuite({
      worktreeDir: repoDir,
      diffText,
      testCommand: 'node tests/num.test.mjs',
      maxMutants: 4,
      minKillScore: 0.7,
      testsPassed: true,
    });

    assert.equal(report.skipped, false);
    assert.ok(report.killedCount >= 1);
    assert.equal(report.killScore, 1);
    assert.equal(report.passed, true);
    assert.equal(report.vacuousTestWarning, false);
    // Original worktree retains patched source untouched
    assert.equal(fs.readFileSync(path.join(repoDir, 'src', 'num.mjs'), 'utf8'), patchedSrc);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('runHunkMutationSuite detects vacuous test suites when mutants survive', () => {
  const repoDir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true });

    fs.writeFileSync(path.join(repoDir, 'src', 'num.mjs'), 'export function check(n) {\n  return false;\n}\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'tests', 'vacuous.test.mjs'), 'process.exit(0);\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: repoDir, stdio: 'ignore' });

    fs.writeFileSync(path.join(repoDir, 'src', 'num.mjs'), 'export function check(n) {\n  if (n > 0) return true;\n  return false;\n}\n', 'utf8');
    const diffText = execFileSync('git', ['diff', '--unified=3', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });

    const report = runHunkMutationSuite({
      worktreeDir: repoDir,
      diffText,
      testCommand: 'node tests/vacuous.test.mjs',
      maxMutants: 3,
      minKillScore: 0.6,
      testsPassed: true,
    });

    assert.equal(report.skipped, false);
    assert.equal(report.killedCount, 0);
    assert.ok(report.survivedCount >= 1);
    assert.equal(report.killScore, 0);
    assert.equal(report.vacuousTestWarning, true);
    assert.equal(report.passed, false);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('runHunkMutationSuite enforces timeoutMs cap and rejects disallowed binaries', () => {
  const repoDir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true });

    fs.writeFileSync(path.join(repoDir, 'src', 'slow.mjs'), 'export const check = x => false;\n', 'utf8');
    fs.writeFileSync(
      path.join(repoDir, 'tests', 'hang.test.mjs'),
      'setTimeout(() => process.exit(0), 5000);\n',
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: repoDir, stdio: 'ignore' });

    fs.writeFileSync(
      path.join(repoDir, 'src', 'slow.mjs'),
      'export function check(x) {\n  if (x > 0) return true;\n  return false;\n}\n',
      'utf8'
    );
    const diffText = execFileSync('git', ['diff', '--unified=3', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });

    const timedOutReport = runHunkMutationSuite({
      worktreeDir: repoDir,
      diffText,
      testCommand: 'node tests/hang.test.mjs',
      maxMutants: 1,
      timeoutMs: 1000,
      testsPassed: true,
    });

    assert.equal(timedOutReport.skipped, false);
    assert.equal(timedOutReport.totalExecuted, 1);
    assert.equal(timedOutReport.timeoutCount, 1);
    assert.equal(timedOutReport.results[0].status, 'timeout');
    assert.equal(timedOutReport.results[0].exitCode, 124);

    const disallowedReport = runHunkMutationSuite({
      worktreeDir: repoDir,
      diffText,
      testCommand: 'bash -c "exit 1"',
      maxMutants: 1,
      testsPassed: true,
    });
    assert.equal(disallowedReport.killedCount, 0);
    assert.equal(disallowedReport.errorCount, 1);
    assert.equal(disallowedReport.results[0].status, 'error');
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('runReproTestRedGreen overlays new repro test onto base commit for Red->Green check and rejects disallowed commands', () => {
  const repoDir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src', 'add.mjs'), 'export const add = (a, b) => a - b;\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'buggy add'], { cwd: repoDir, stdio: 'ignore' });

    // Fix bug + add brand-new repro test in worktree
    fs.writeFileSync(path.join(repoDir, 'src', 'add.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
    fs.writeFileSync(
      path.join(repoDir, 'tests', 'repro.test.mjs'),
      "import assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\nassert.equal(add(2, 3), 5);\n",
      'utf8'
    );

    const jvr = runReproTestRedGreen({
      worktreeDir: repoDir,
      baseRef: 'HEAD',
      reproTestCommand: 'node tests/repro.test.mjs',
      changedFiles: ['src/add.mjs', 'tests/repro.test.mjs'],
    });

    assert.equal(jvr.ok, true);
    assert.equal(jvr.skipped, false);
    assert.ok(jvr.overlaidTests.includes('tests/repro.test.mjs'));
    assert.equal(jvr.baseRedRan, true);
    assert.notEqual(jvr.baseExitCode, 0);
    assert.equal(jvr.patchGreenRan, true);
    assert.equal(jvr.patchExitCode, 0);

    const rejected = runReproTestRedGreen({
      worktreeDir: repoDir,
      baseRef: 'HEAD',
      reproTestCommand: 'sh -c "exit 0"',
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.skipped, true);
    assert.equal(rejected.baseRedRan, false);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});
