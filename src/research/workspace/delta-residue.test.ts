import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  analyzeDeltaResidue,
  classifyHunkResidue,
  parseDiffHunksForDra,
  revertHunksFromFileContent,
} from './delta-residue.js';
import { createCodingSessionManager } from '../../../server-coding.mjs';

test('parseDiffHunksForDra extracts file paths, function scopes, and stable hunkIds', () => {
  const diff = [
    'diff --git a/src/math.js b/src/math.js',
    'index 1111111..2222222 100644',
    '--- a/src/math.js',
    '+++ b/src/math.js',
    '@@ -1,3 +1,4 @@ export function add(a, b) {',
    ' export function add(a, b) {',
    '+  console.log("DEBUG add", a, b);',
    '   return a + b;',
    ' }',
    '@@ -10,3 +11,3 @@ export function sub(a, b) {',
    ' export function sub(a, b) {',
    '-  return a - b;',
    '+  return Number(a) - Number(b);',
    ' }',
  ].join('\n');

  const hunks = parseDiffHunksForDra(diff);
  assert.equal(hunks.length, 2);
  assert.equal(hunks[0].filePath, 'src/math.js');
  assert.equal(hunks[0].functionScope, 'add');
  assert.equal(hunks[1].functionScope, 'sub');
  assert.ok(hunks[0].hunkId.startsWith('h_1_'));
  assert.ok(hunks[1].hunkId.startsWith('h_2_'));
  // Stable across repeated parses
  assert.deepEqual(hunks.map(h => h.hunkId), parseDiffHunksForDra(diff).map(h => h.hunkId));
});

test('analyzeDeltaResidue flags debug code, speculative fallbacks, and unrelated refactors while sparing core edits', () => {
  const diff = [
    'diff --git a/src/calc.js b/src/calc.js',
    '--- a/src/calc.js',
    '+++ b/src/calc.js',
    '@@ -1,4 +1,5 @@ export function divide(a, b) {',
    ' export function divide(a, b) {',
    '+  if (b === 0) throw new Error("Division by zero");',
    '   return a / b;',
    ' }',
    '@@ -10,3 +11,4 @@ export function helper(x) {',
    ' export function helper(x) {',
    '+  console.debug("TEMP helper", x);',
    '   return x * 2;',
    ' }',
    '@@ -20,3 +22,4 @@ export function safeParse(raw) {',
    ' export function safeParse(raw) {',
    '+  try { return JSON.parse(raw); } catch {}',
    '   return raw;',
    ' }',
    'diff --git a/src/unrelated.js b/src/unrelated.js',
    '--- a/src/unrelated.js',
    '+++ b/src/unrelated.js',
    '@@ -1,2 +1,2 @@ export function banner() {',
    '-  return   "hi"',
    '+  return "hi";',
    'diff --git a/src/other.js b/src/other.js',
    '--- a/src/other.js',
    '+++ b/src/other.js',
    '@@ -1,2 +1,2 @@ export function renameMe() {',
    '-  return 1;',
    '+  return 2;',
  ].join('\n');

  const report = analyzeDeltaResidue(diff, {
    originalRequest: 'Guard divide against division by zero',
    targetFiles: ['src/calc.js'],
  });

  assert.equal(report.ok, true);
  assert.equal(report.totalHunks, 5);
  assert.equal(report.coreHunks, 1);
  assert.equal(report.byCategory.debug_code, 1);
  assert.equal(report.byCategory.speculative_fallback, 1);
  assert.equal(report.byCategory.unrelated_refactor, 2);
  assert.equal(report.autoRevertCandidateIds.length, 3); // debug line + empty catch addition + formatting-only hunk
  assert.equal(report.groups.length, 3);
  const calcGroup = report.groups.find(g => g.filePath === 'src/calc.js');
  assert.ok(calcGroup);
  assert.equal(calcGroup.functions.length, 3);
  assert.ok(report.churnRatio > 0.5);

  // Explicit request for logging disables debug_code flag
  const debugHunk = report.hunks.find(h => h.functionScope === 'helper')!;
  const allowed = classifyHunkResidue(debugHunk, { originalRequest: 'Add debug logging to helper' });
  assert.equal(allowed.category, 'core');
  assert.equal(allowed.flagged, false);
});

test('revertHunksFromFileContent reverts selected hunks in descending order and fails closed on mismatch', () => {
  const diff = [
    'diff --git a/app.js b/app.js',
    '--- a/app.js',
    '+++ b/app.js',
    '@@ -1,3 +1,4 @@ export function a() {',
    ' export function a() {',
    '+  console.log("debug");',
    '   return 1;',
    ' }',
    '@@ -6,3 +7,4 @@ export function b() {',
    ' export function b() {',
    '+  debugger;',
    '   return 2;',
    ' }',
  ].join('\n');

  const hunks = parseDiffHunksForDra(diff);
  const fileContent = [
    'export function a() {',
    '  console.log("debug");',
    '  return 1;',
    '}',
    '',
    'export function b() {',
    '  debugger;',
    '  return 2;',
    '}',
    '',
  ].join('\n');

  const rev = revertHunksFromFileContent(fileContent, hunks);
  assert.equal(rev.ok, true);
  if (rev.ok) {
    assert.equal(rev.content.includes('console.log'), false);
    assert.equal(rev.content.includes('debugger'), false);
    assert.ok(rev.content.includes('return 1;'));
    assert.ok(rev.content.includes('return 2;'));
  }

  const bad = revertHunksFromFileContent('completely different content\n', [hunks[0]]);
  assert.equal(bad.ok, false);
});

test('server-coding pruneDeltaResidue analyzes, creates DeltaBox checkpoint, auto-reverts debug residue, bumps worktreeEpoch, and re-runs tests', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-dra-prune-'));
  const baseDir = path.join(tmpRoot, 'base');
  const repoDir = path.join(baseDir, 'ws_dra');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  try {
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(
      path.join(repoDir, 'math.js'),
      [
        'export function divide(a, b) {',
        '  return a / b;',
        '}',
        '',
        'export const VERSION = "1.0.0";',
        'export const NAME = "math";',
        'export const SCALE = 1;',
        'export const OFFSET = 0;',
        'export const MODE = "strict";',
        'export const PRECISION = 6;',
        '',
        'export function multiply(a, b) {',
        '  return a * b;',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(repoDir, 'math.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { divide, multiply } from './math.js';\ntest('math', () => { assert.throws(() => divide(4, 0)); assert.equal(multiply(2, 3), 6); });\n",
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const created = await mgr.startSession({ workspaceId: 'ws_dra', title: 'DRA Test' });
    assert.equal(created.ok, true);
    const sid = created.session.sessionId;

    // Add one core fix + one leftover debug statement in separate hunks
    mgr.editFile({
      workspaceId: 'ws_dra',
      sessionId: sid,
      path: 'math.js',
      oldText: 'export function divide(a, b) {\n  return a / b;\n}',
      newText: 'export function divide(a, b) {\n  if (b === 0) throw new Error("zero");\n  return a / b;\n}',
    });
    mgr.editFile({
      workspaceId: 'ws_dra',
      sessionId: sid,
      path: 'math.js',
      oldText: 'export function multiply(a, b) {\n  return a * b;\n}',
      newText: 'export function multiply(a, b) {\n  console.log("DEBUG mult", a, b);\n  return a * b;\n}',
    });

    const epochBefore = created.session.worktreeEpoch;
    const dryRun = await mgr.pruneDeltaResidue({
      workspaceId: 'ws_dra',
      sessionId: sid,
      originalRequest: 'Guard divide against zero',
      targetFiles: ['math.js'],
      autoRevert: false,
    });
    assert.equal(dryRun.ok, true);
    assert.equal(dryRun.revertedCount, 0);
    assert.equal(dryRun.before.byCategory.debug_code, 1);
    assert.equal(dryRun.before.coreHunks, 1);

    const pruned = await mgr.pruneDeltaResidue({
      workspaceId: 'ws_dra',
      sessionId: sid,
      originalRequest: 'Guard divide against zero',
      targetFiles: ['math.js'],
      autoRevert: true,
      runTests: true,
      testCommand: 'node --test math.test.mjs',
    });
    assert.equal(pruned.ok, true);
    assert.equal(pruned.revertedCount, 1);
    assert.ok(pruned.checkpointId);
    assert.ok(pruned.worktreeEpoch > epochBefore);
    assert.equal(pruned.after.flaggedHunks, 0);
    assert.equal(pruned.tests.skipped, false);
    assert.equal(pruned.tests.ok, true);

    const updated = fs.readFileSync(path.join(created.session.worktreeDir, 'math.js'), 'utf8');
    assert.ok(updated.includes('if (b === 0) throw new Error("zero");'));
    assert.equal(updated.includes('console.log'), false);
  } finally {
    mgr.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
