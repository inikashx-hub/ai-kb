import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyHunkMutantToText,
  buildRevealTestRefinementPrompt,
  computeMutationKillReport,
  evaluateJointValidation,
  generateHunkMutants,
  parseChangedAddedLinesFromDiff,
  type MutantExecutionResult,
} from './mutation-verify.js';

test('parseChangedAddedLinesFromDiff tracks exact added lines and skips test files and deletions', () => {
  const diff = [
    'diff --git a/src/math.ts b/src/math.ts',
    '--- a/src/math.ts',
    '+++ b/src/math.ts',
    '@@ -10,4 +10,5 @@',
    ' export function clamp(x: number, max: number) {',
    '-  if (x > max) return max;',
    '+  if (x >= max) return max;',
    '+  if (x < 0) return 0;',
    '   return x;',
    ' }',
    'diff --git a/src/math.test.ts b/src/math.test.ts',
    '--- a/src/math.test.ts',
    '+++ b/src/math.test.ts',
    '@@ -1,1 +1,2 @@',
    '+assert.equal(clamp(5, 3), 3);',
  ].join('\n');

  const added = parseChangedAddedLinesFromDiff(diff);
  assert.deepEqual(added, { 'src/math.ts': [11, 12] });

  const withTests = parseChangedAddedLinesFromDiff(diff, { includeTests: true });
  assert.deepEqual(withTests['src/math.test.ts'], [1]);
});

test('generateHunkMutants generates safe operators on changed lines and ignores comments/strings/imports', () => {
  const src = [
    "import { foo } from './foo';",
    '// if (a === b) return true;',
    'const msg = "x === y && z > 0";',
    'export function isAllowed(age: number, active: boolean) {',
    '  if (age >= 18 && active) return true;',
    '  return false;',
    '}',
  ].join('\n');

  const mutants = generateHunkMutants(
    { 'src/auth.ts': src },
    { 'src/auth.ts': [1, 2, 3, 5, 6] },
    { maxMutants: 8 }
  );

  assert.ok(mutants.length >= 4);
  assert.equal(mutants.some(m => m.line <= 3), false, 'Imports, comments, and strings must not be mutated');
  const ops = new Set(mutants.map(m => m.operator));
  assert.ok(ops.has('cond_negate'));
  assert.ok(ops.has('logical_flip'));
  assert.ok(ops.has('boundary_shift'));
  assert.ok(ops.has('bool_flip'));

  const first = mutants[0];
  const mutated = applyHunkMutantToText(src, first);
  assert.ok(mutated && mutated !== src);
  // Fail-safe when line text doesn't match
  assert.equal(applyHunkMutantToText(src, { ...first, originalLine: 'does not match' }), null);
});

test('generateHunkMutants round-robins across multiple touched files', () => {
  const a = 'export function a(x: number) {\n  if (x > 0) return true;\n  return false;\n}\n';
  const b = 'export function b(y: number) {\n  if (y === 1) return true;\n  return false;\n}\n';
  const mutants = generateHunkMutants(
    { 'src/a.ts': a, 'src/b.ts': b },
    { 'src/a.ts': [2], 'src/b.ts': [2] },
    { maxMutants: 4 }
  );
  assert.equal(mutants.length, 4);
  assert.equal(mutants[0].path, 'src/a.ts');
  assert.equal(mutants[1].path, 'src/b.ts');
});

test('computeMutationKillReport detects vacuous tests and calculates kill score accurately', () => {
  const survivedOnly: MutantExecutionResult[] = [
    {
      mutantId: 'm1',
      path: 'src/a.ts',
      line: 2,
      operator: 'cond_negate',
      status: 'survived',
      exitCode: 0,
      durationMs: 25,
      description: 'flip > to <=',
      originalLine: '  if (x > 0) return 1;',
      mutatedLine: '  if (x <= 0) return 1;',
    },
  ];
  const vacuous = computeMutationKillReport(survivedOnly, { testsPassed: true, minKillScore: 0.7 });
  assert.equal(vacuous.killScore, 0);
  assert.equal(vacuous.passed, false);
  assert.equal(vacuous.vacuousTestWarning, true);
  assert.match(vacuous.summary, /Vacuous test warning/i);

  const mixed: MutantExecutionResult[] = [
    { ...survivedOnly[0], mutantId: 'm1', status: 'killed', exitCode: 1 },
    { ...survivedOnly[0], mutantId: 'm2', status: 'killed', exitCode: 1 },
    { ...survivedOnly[0], mutantId: 'm3', status: 'survived', exitCode: 0 },
  ];
  const report = computeMutationKillReport(mixed, { testsPassed: true, minKillScore: 0.65 });
  assert.equal(report.killedCount, 2);
  assert.equal(report.survivedCount, 1);
  assert.equal(report.killScore, 0.667);
  assert.equal(report.passed, true);
  assert.equal(report.vacuousTestWarning, false);
});

test('evaluateJointValidation enforces Red->Green->Kill matrix and builds ReVeal feedback prompt', () => {
  const skipped = evaluateJointValidation({});
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.passed, true);

  const notRepro = evaluateJointValidation({
    reproTestCommand: 'node --test repro.test.mjs',
    baseRedRan: true,
    baseExitCode: 0,
    patchGreenRan: true,
    patchExitCode: 0,
  });
  assert.equal(notRepro.status, 'not_reproduced');
  assert.equal(notRepro.passed, false);
  assert.equal(notRepro.jointValidationRate, 0.5);

  const patchFailed = evaluateJointValidation({
    reproTestCommand: 'node --test repro.test.mjs',
    baseRedRan: true,
    baseExitCode: 1,
    patchGreenRan: true,
    patchExitCode: 1,
  });
  assert.equal(patchFailed.status, 'patch_failed');
  assert.equal(patchFailed.passed, false);

  const weakMut = computeMutationKillReport(
    [
      {
        mutantId: 'm1',
        path: 'src/a.ts',
        line: 5,
        operator: 'boundary_shift',
        status: 'survived',
        exitCode: 0,
        durationMs: 12,
        description: 'shift boundary 0 -> 1',
        originalLine: 'if (x > 0) return true;',
        mutatedLine: 'if (x > 1) return true;',
      },
    ],
    { testsPassed: true, minKillScore: 0.7 }
  );
  const weakJvr = evaluateJointValidation({
    reproTestCommand: 'node --test repro.test.mjs',
    baseRedRan: true,
    baseExitCode: 1,
    patchGreenRan: true,
    patchExitCode: 0,
    mutationReport: weakMut,
  });
  assert.equal(weakJvr.status, 'weak_tests');
  assert.equal(weakJvr.passed, false);
  assert.equal(weakJvr.vacuousTestWarning, true);
  assert.equal(weakJvr.jointValidationRate, 0.667);

  const prompt = buildRevealTestRefinementPrompt(weakJvr, weakMut);
  assert.match(prompt, /Surviving hunk mutants/);
  assert.match(prompt, /src\/a\.ts:5/);
  assert.match(prompt, /boundary_shift/);

  const strongMut = computeMutationKillReport(
    [
      {
        mutantId: 'm1',
        path: 'src/a.ts',
        line: 5,
        operator: 'boundary_shift',
        status: 'killed',
        exitCode: 1,
        durationMs: 12,
        description: 'shift boundary 0 -> 1',
        originalLine: 'if (x > 0) return true;',
        mutatedLine: 'if (x > 1) return true;',
      },
    ],
    { testsPassed: true, minKillScore: 0.7 }
  );
  const strongJvr = evaluateJointValidation({
    reproTestCommand: 'node --test repro.test.mjs',
    baseRedRan: true,
    baseExitCode: 1,
    patchGreenRan: true,
    patchExitCode: 0,
    mutationReport: strongMut,
  });
  assert.equal(strongJvr.status, 'pass');
  assert.equal(strongJvr.passed, true);
  assert.equal(strongJvr.jointValidationRate, 1);
  assert.equal(buildRevealTestRefinementPrompt(strongJvr, strongMut), '');
});
