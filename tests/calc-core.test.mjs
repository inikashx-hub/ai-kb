import test from "node:test";
import assert from "node:assert/strict";
import {
  CALC_PRESETS,
  DEFAULT_CALC_SETTINGS,
  createSeededRng,
  clampCalcSettings,
  applyCalcPreset,
  generateChainQuestion,
  generateDiPercentQuestion,
  generatePowersSprintQuestion,
  generateCalcQuestion,
  evaluateCalcAnswer,
  summarizeCalcSession,
  normalizeCalcStore,
  updateCalcStoreAfterSession,
  formatCalcTrackLog,
} from "../web/lib/calc-core.mjs";

test("left-to-right chain engine strictly ignores BODMAS and keeps integer division clean", () => {
  const rng = createSeededRng(42);
  for (let i = 0; i < 40; i++) {
    const q = generateChainQuestion(
      {
        presetId: "custom",
        mode: "chain",
        operations: ["+", "-", "*", "/"],
        numbersPerQuestion: 8,
        digitsPerNumber: 2,
        maxMultiplier: 9,
        allowNegative: false,
      },
      rng
    );
    assert.equal(q.steps.length, 8);
    let expected = q.steps[0].value;
    assert.ok(expected >= 10 && expected <= 99);
    for (let s = 1; s < q.steps.length; s++) {
      const step = q.steps[s];
      assert.equal(step.prevTotal, expected);
      if (step.op === "+") expected += step.value;
      else if (step.op === "-") expected -= step.value;
      else if (step.op === "*") expected *= step.value;
      else if (step.op === "/") {
        assert.equal(expected % step.value, 0, "division must stay exact integer");
        expected = Math.trunc(expected / step.value);
      }
      assert.equal(step.runningTotal, expected);
      assert.ok(expected >= 0, "allowNegative=false must keep running total >= 0");
    }
    assert.equal(q.answer, expected);
  }
});

test("allowNegative=true allows negative running totals without crashing", () => {
  const rng = createSeededRng(99);
  let sawNegative = false;
  for (let i = 0; i < 50; i++) {
    const q = generateChainQuestion(
      {
        presetId: "custom",
        mode: "flash",
        operations: ["-"],
        numbersPerQuestion: 6,
        digitsPerNumber: 2,
        allowNegative: true,
      },
      rng
    );
    if (q.answer < 0) sawNegative = true;
    assert.equal(Number.isInteger(q.answer), true);
  }
  assert.equal(sawNegative, true);
});

test("SBI PO presets load expected configurations cleanly", () => {
  const warmup = applyCalcPreset(DEFAULT_CALC_SETTINGS, "prelims-warmup");
  assert.equal(warmup.presetId, "prelims-warmup");
  assert.equal(warmup.mode, "chain");
  assert.deepEqual(warmup.operations, ["+", "-"]);
  assert.equal(warmup.numbersPerQuestion, 6);

  const flash = applyCalcPreset(warmup, "flash-anzan");
  assert.equal(flash.mode, "flash");
  assert.equal(flash.numbersPerQuestion, 12);
  assert.equal(flash.flashSpeedMs, 1000);

  const custom = applyCalcPreset(flash, "custom");
  assert.equal(custom.presetId, "custom");
  assert.equal(custom.numbersPerQuestion, 12);
  assert.ok(CALC_PRESETS.some(p => p.id === "di-percent"));
  assert.ok(CALC_PRESETS.some(p => p.id === "powers-sprint"));
});

test("DI % & Ratio and Squares & Cubes generators produce exact integer answers", () => {
  const rng = createSeededRng(777);
  for (let i = 0; i < 30; i++) {
    const di = generateDiPercentQuestion(rng);
    assert.equal(di.kind, "di-percent");
    assert.equal(Number.isInteger(di.answer), true);
    assert.ok(di.prompt.length > 4);
    assert.ok(di.steps.length >= 1);

    const pw = generatePowersSprintQuestion(rng);
    assert.equal(pw.kind, "powers-sprint");
    assert.equal(Number.isInteger(pw.answer), true);
    assert.ok(pw.prompt.length >= 2);
  }

  const dispatchedDi = generateCalcQuestion({ presetId: "di-percent" }, rng);
  assert.equal(dispatchedDi.kind, "di-percent");
});

test("evaluateCalcAnswer validates integer input cleanly", () => {
  assert.deepEqual(evaluateCalcAnswer("", 42), { isValid: false, parsed: null, isCorrect: false });
  assert.deepEqual(evaluateCalcAnswer("abc", 42), { isValid: false, parsed: null, isCorrect: false });
  assert.deepEqual(evaluateCalcAnswer(" 42 ", 42), { isValid: true, parsed: 42, isCorrect: true });
  assert.deepEqual(evaluateCalcAnswer("-18", -18), { isValid: true, parsed: -18, isCorrect: true });
  assert.deepEqual(evaluateCalcAnswer("41", 42), { isValid: true, parsed: 41, isCorrect: false });
});

test("summarizeCalcSession, updateCalcStoreAfterSession, and formatCalcTrackLog compute stats and track strings", () => {
  const summary = summarizeCalcSession(
    [
      { prompt: "10 + 5", expected: 15, userAnswer: 15, isCorrect: true, elapsedSec: 2.4, opsUsed: ["+"] },
      { prompt: "18 × 4", expected: 72, userAnswer: 64, isCorrect: false, elapsedSec: 4.6, opsUsed: ["*"] },
      { prompt: "20 + 8", expected: 28, userAnswer: 28, isCorrect: true, elapsedSec: 2.0, opsUsed: ["+"] },
      { prompt: "25 + 15", expected: 40, userAnswer: 40, isCorrect: true, elapsedSec: 3.0, opsUsed: ["+"] },
    ],
    { presetId: "prelims-warmup", mode: "chain", date: "2026-12-10" }
  );

  assert.equal(summary.total, 4);
  assert.equal(summary.correct, 3);
  assert.equal(summary.accuracyPct, 75);
  assert.equal(summary.bestStreak, 2);
  assert.equal(summary.avgSec, 3.0);
  assert.equal(summary.weakestOp, "*");

  const store0 = normalizeCalcStore(null);
  const store1 = updateCalcStoreAfterSession(store0, summary);
  assert.equal(store1.stats.sessions, 1);
  assert.equal(store1.stats.bestStreak, 2);
  assert.equal(store1.stats.bestAccuracy, 75);
  assert.equal(store1.recentSessions.length, 1);

  const track = formatCalcTrackLog(summary);
  assert.match(track, /^\[TRACK \| Subject: Maths \| Topic: Rapid Calc \(Prelims Warmup\)/);
  assert.match(track, /× bottleneck/);
});

test("clampCalcSettings enforces safe bounds", () => {
  const c = clampCalcSettings({
    operations: [],
    numbersPerQuestion: 100,
    digitsPerNumber: 9,
    numberSize: 20,
    flashSpeedMs: 123,
  });
  assert.deepEqual(c.operations, ["+"]);
  assert.equal(c.numbersPerQuestion, 24);
  assert.equal(c.digitsPerNumber, 4);
  assert.equal(c.numberSize, 8);
  assert.equal(c.flashSpeedMs, 250);
});

test("Phase 10 TRL-3 P2: summarizes sparse results, ignores NaN store totals, and strips brackets from [TRACK] logs", () => {
  const sparse = summarizeCalcSession([
    null,
    undefined,
    { prompt: "10 + 5", expected: 15, userAnswer: 15, isCorrect: true, elapsedSec: 2, opsUsed: ["+"] },
  ]);
  assert.equal(sparse.total, 1);
  assert.equal(sparse.accuracyPct, 100);
  assert.equal(sparse.avgSec, 2);
  assert.equal(sparse.results.length, 1);

  const s0 = normalizeCalcStore(null);
  const afterNan = updateCalcStoreAfterSession(s0, { total: Number.NaN, correct: 1, accuracyPct: 100, bestStreak: 1, avgSec: 1 });
  assert.equal(afterNan.stats.sessions, 0);
  assert.equal(afterNan.recentSessions.length, 0);

  const track = formatCalcTrackLog({
    presetLabel: "Speed] [Drill",
    total: 5,
    correct: 4,
    accuracyPct: 80,
    avgSec: 2.5,
    bestStreak: 3,
    weakestOp: "*",
  });
  assert.match(track, /^\[TRACK \|.*\]$/);
  assert.equal(track.slice(1, -1).includes("]"), false);
  assert.equal(track.slice(1, -1).includes("["), false);
});

