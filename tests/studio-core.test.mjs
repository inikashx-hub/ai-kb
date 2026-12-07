import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseDailyBriefMarkdown,
  extractMasteryCardsFromMarkdown,
  buildFlashcardDeck,
  scheduleCardSM2,
  previewSM2Intervals,
  isCardDue,
  sortStudyQueue,
  computeDeckStats,
  evaluateQuizAttempt,
  formatStudyRichText,
} from "../web/lib/studio-core.mjs";

test("parseDailyBriefMarkdown parses all 5 trap drills + 3 GA questions and handles Drill 2 override", () => {
  const md = fs.readFileSync(path.resolve("core/Daily Practice Brief.md"), "utf8");
  const parsed = parseDailyBriefMarkdown(md);

  assert.equal(parsed.date, "2026-12-05");
  assert.equal(parsed.items.length, 8);

  const d1 = parsed.items.find(x => x.id === "drill-1");
  assert.equal(d1.correctKey, "C");
  assert.equal(d1.options.length, 5);
  assert.match(d1.trigger, /Percentage relations establish scale/i);

  // Drill 2 heading mentions (B), then self-corrects to **Correct Answer:** **(C) Only III follows**
  const d2 = parsed.items.find(x => x.id === "drill-2");
  assert.equal(d2.correctKey, "C");
  assert.match(d2.thoughtProcess, /Conclusion III is unconditionally TRUE/i);
  assert.match(d2.trigger, /Liquid/i);

  const d5 = parsed.items.find(x => x.id === "drill-5");
  assert.equal(d5.correctKey, "D");
  assert.equal(d5.subject, "maths");

  const ga1 = parsed.items.find(x => x.id === "ga-1");
  assert.equal(ga1.correctKey, "A");
  assert.equal(ga1.subject, "general-awareness");
  assert.match(ga1.trigger, /SMF \(10%\)/);

  const ga3 = parsed.items.find(x => x.id === "ga-3");
  assert.equal(ga3.correctKey, "C");
  assert.equal(ga3.options.length, 4);
});

test("extractMasteryCardsFromMarkdown extracts Section 2 habits and Section 4 traps cleanly without HTML comments", () => {
  const md = fs.readFileSync(path.resolve("core/topic-mastery/sbi-po/english/adjectives.md"), "utf8");
  const cards = extractMasteryCardsFromMarkdown(md);

  assert.equal(cards.length, 13); // 5 habit->trigger rows + 8 active trap ledger items
  const habits = cards.filter(c => c.type === "habit");
  const traps = cards.filter(c => c.type === "trap");
  assert.equal(habits.length, 5);
  assert.equal(traps.length, 8);

  for (const c of cards) {
    assert.equal(c.subject, "english");
    assert.equal(c.topic, "Adjectives");
    assert.doesNotMatch(c.front, /<!--|mastery-meta/);
    assert.doesNotMatch(c.back, /<!--|mastery-meta/);
    assert.ok(c.provenance.includes("S1"));
  }
});

test("buildFlashcardDeck deduplicates and merges journal active_recall, mistakes, thought_shifts with mastery docs", () => {
  const md = fs.readFileSync(path.resolve("core/topic-mastery/sbi-po/english/adjectives.md"), "utf8");
  const deck = buildFlashcardDeck({
    journalRecords: [
      {
        doc_id: "chats/english/Adjectives.md",
        subject: "english",
        topic_label: "Adjectives",
        date: "2026-12-05",
        mistakes: [{ topic: "Latinates", error: "Concept", action: "Use 'to' after senior/preferable" }],
        active_recall: [{ q: "When is 'less than' valid with plural numbers?", a: "For unified lump sums of time, money, distance, or weight.", why: "Avoid over-applying plural countability." }],
      },
    ],
    masteryDocs: [{ markdown: md, subject: "english", topic_label: "Adjectives", topic_key: "sbi-po/english/adjectives" }],
  });

  assert.equal(deck.length, 15);
  assert.equal(deck.filter(c => c.type === "mistake").length, 1);
  assert.equal(deck.filter(c => c.type === "recall").length, 1);
});

test("scheduleCardSM2 computes intervals and queue sorting accurately", () => {
  const today = "2026-12-07";

  const sGood1 = scheduleCardSM2(null, "good", today);
  assert.equal(sGood1.reps, 1);
  assert.equal(sGood1.intervalDays, 1);
  assert.equal(sGood1.dueDate, "2026-12-08");
  assert.equal(isCardDue(sGood1, today), false);
  assert.equal(isCardDue(sGood1, "2026-12-08"), true);

  const sGood2 = scheduleCardSM2(sGood1, "good", "2026-12-08");
  assert.equal(sGood2.reps, 2);
  assert.equal(sGood2.intervalDays, 6);
  assert.equal(sGood2.dueDate, "2026-12-14");

  const sAgain = scheduleCardSM2(sGood2, "again", "2026-12-14");
  assert.equal(sAgain.reps, 0);
  assert.equal(sAgain.lapses, 1);
  assert.equal(sAgain.requeue, true);
  assert.equal(isCardDue(sAgain, "2026-12-14"), true);

  const previews = previewSM2Intervals(sGood1, "2026-12-08");
  assert.equal(previews.again, "Re-queue");
  assert.equal(previews.hard, "2d");
  assert.equal(previews.good, "6d");
  assert.equal(previews.easy, "10d");

  const cards = [
    { id: "c1", type: "recall" },
    { id: "c2", type: "trap" },
    { id: "c3", type: "mistake" },
  ];
  const progress = {
    c1: sGood1, // not due on 2026-12-07
    c2: sAgain, // requeued -> highest priority
  };
  const ordered = sortStudyQueue(cards, progress, today);
  assert.deepEqual(ordered.map(c => c.id), ["c2", "c3", "c1"]);

  const stats = computeDeckStats(cards, { c1: sGood2, c2: sAgain }, today);
  assert.equal(stats.total, 3);
  assert.equal(stats.due, 2); // c2 (requeue) + c3 (unseen)
  assert.equal(stats.mastered, 1); // c1 (interval >= 6)
});

test("evaluateQuizAttempt scores answers, flags missed & slow drills, and formats [TRACK] logs", () => {
  const md = fs.readFileSync(path.resolve("core/Daily Practice Brief.md"), "utf8");
  const { items } = parseDailyBriefMarkdown(md);
  const res = evaluateQuizAttempt(
    items.slice(0, 3),
    { "drill-1": "C", "drill-2": "B", "drill-3": "B" },
    { "drill-1": 62, "drill-2": 18, "drill-3": 14 },
    45
  );

  assert.equal(res.attempted, 3);
  assert.equal(res.correct, 2);
  assert.equal(res.accuracyPct, 67);
  // drill-1 was slow (>45s), drill-2 was wrong -> 2 track logs
  assert.equal(res.trackLogs.length, 2);
  assert.match(res.trackLogs[0], /^\[TRACK \| Subject: Maths \|/);
  assert.match(res.trackLogs[1], /Picked \(B\), expected \(C\)/);
});

test("formatStudyRichText escapes XSS payloads and renders lightweight math/markdown cleanly", () => {
  const out = formatStudyRichText("<script>alert(1)</script> **Ratio** $\\implies 11:5$ & `code`");
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&lt;script&gt;/);
  assert.match(out, /<strong>Ratio<\/strong>/);
  assert.match(out, /⇒ 11:5/);
  assert.match(out, /<code class="inline-code">code<\/code>/);
});
