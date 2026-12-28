/**
 * Phase 14 — Gate 3 (Dogfooding & Subtraction) Deterministic Unit Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFrictionScore,
  evaluateBlindAbPair,
  findUnusedExportsInFiles,
  parseBlindJudgeVerdict,
} from './audit-phase14-gate3-lib';

test('computeFrictionScore tallies real daily-use friction accurately', () => {
  const clean = computeFrictionScore([
    { sessionId: 's1', wrongResults: 0, retries: 0, confusionEvents: 0, manualFallbacks: 0 },
  ]);
  assert.equal(clean.totalFriction, 0);
  assert.equal(clean.dependable, true);

  const rough = computeFrictionScore([
    { sessionId: 's1', wrongResults: 1, retries: 1, confusionEvents: 0, manualFallbacks: 1 },
  ]);
  assert.equal(rough.totalFriction, 3);
  assert.equal(rough.dependable, false);
});

test('findUnusedExportsInFiles flags exports with zero external references', () => {
  const result = findUnusedExportsInFiles(
    [
      { module: 'mod-a', exports: ['usedFn', 'deadHelper'] },
      { module: 'mod-b', exports: ['onlyInTest'] },
    ],
    new Map([['src/app.ts', 'import { usedFn } from "./mod-a"; usedFn();']]),
    new Map([['src/mod-b.test.ts', 'onlyInTest();']])
  );
  assert.deepEqual(result.unusedInProd, [
    { module: 'mod-a', symbol: 'deadHelper', usedInTestsOnly: false },
    { module: 'mod-b', symbol: 'onlyInTest', usedInTestsOnly: true },
  ]);
  assert.equal(result.totalExports, 3);
  assert.equal(result.unusedCount, 2);
});

test('parseBlindJudgeVerdict parses strict rubric JSON and rejects invalid payloads explicitly', () => {
  const ok = parseBlindJudgeVerdict(
    JSON.stringify({
      winner: 'X',
      scores: {
        X: { clarity: 5, pedagogy: 4, socraticTone: 5 },
        Y: { clarity: 4, pedagogy: 3, socraticTone: 2 },
      },
      rationale: 'X asks a guiding question instead of spoiling the answer.',
    })
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.winner, 'X');
    assert.equal(ok.value.scores.X.socraticTone, 5);
  }

  const bad = parseBlindJudgeVerdict('not json at all');
  assert.equal(bad.ok, false);

  const badWinner = parseBlindJudgeVerdict(
    JSON.stringify({ winner: 'MODULE_ON', scores: {}, rationale: 'leaky' })
  );
  assert.equal(badWinner.ok, false);
});

test('evaluateBlindAbPair maps blinded X/Y back to arm without leaking names in prompt', () => {
  const mapped = evaluateBlindAbPair(
    { arm: 'module_on', text: 'What preposition follows Latinate comparatives?' },
    { arm: 'baseline', text: 'Use "to" instead of "than".' },
    true // swapped: X = baseline, Y = module_on
  );
  assert.equal(mapped.xArm, 'baseline');
  assert.equal(mapped.yArm, 'module_on');
  assert.equal(mapped.promptContainsModuleName, false);
});
