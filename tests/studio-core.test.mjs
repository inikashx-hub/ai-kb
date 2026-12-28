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
  normalizeStudioSearchSubject,
  resolveStudioRetrievalConfig,
  buildStudioSectionReadArgs,
  formatStudioSectionPreview,
  buildMistakeRadarFlashcard,
  buildKbRemediationFlashcards,
  buildQuizMistakeFlashcards,
  stableShortHash,
  normalizeConfidence,
  confidenceRank,
  isTwinDrillSubject,
  safeEvalArithmeticExpression,
  verifyTwinDrillAnswer,
  buildTwinDrillKey,
  buildTwinDrillPrompt,
  applyTwinDrillEvent,
} from "../web/lib/studio-core.mjs";

const SAMPLE_DAILY_BRIEF_MD = `# Daily Practice Brief (2026-12-05)

## 1. Trap Drills

### Drill 1: Ratio & Percentage Scale
A shopkeeper marks up goods by 40% and gives a 10% discount. Find profit percent.
- (A) 24%
- (B) 25%
- (C) 26%
- (D) 28%
- (E) 30%

### Drill 2: Reasoning Syllogism
Statements: Some A are B. All B are C.
- (A) Only I follows
- (B) Only II follows
- (C) Only III follows
- (D) Both I and II follow
- (E) None follows

### Drill 3: English Adjective Agreement
Pick the correct usage.
- (A) Option A
- (B) Option B
- (C) Option C
- (D) Option D
- (E) Option E

### Drill 4: Arithmetic Mixtures
Ratio problem.
- (A) 1:2
- (B) 2:3
- (C) 3:4
- (D) 4:5
- (E) 5:6

### Drill 5: Quantitative Arithmetic Comparison
Quantity I vs Quantity II.
- (A) Q1 > Q2
- (B) Q1 < Q2
- (C) Q1 >= Q2
- (D) Relationship cannot be determined
- (E) Q1 = Q2

## 2. General Awareness

### Question 1: PSL Targets
What is the SMF sub-target under PSL?
- (A) 10%
- (B) 12%
- (C) 18%
- (D) 7.5%

### Question 2: Monetary Policy
MPC stands for?
- (A) Monetary Policy Committee
- (B) Market Price Council
- (C) Monetary Plan Board
- (D) None

### Question 3: Banking Ombudsman
Integrated Ombudsman Scheme year?
- (A) 2019
- (B) 2020
- (C) 2021
- (D) 2022

## 3. Verification & Triggers

#### Drill 1: (C) 26%
* **Trigger:** Percentage relations establish scale quickly.
* **Thought Process:**
  * Initial 100 -> 140 -> 126.

#### Drill 2: (B) Only II follows
* **Thought Process:**
  * Wait: re-check the Liquid overlap carefully; Conclusion III is unconditionally TRUE.
  * **Correct Answer:** **(C) Only III follows**
* **Trigger:** Liquid/Solid Venn overlap forces Conclusion III.

#### Drill 3: (B) Option B
* **Trigger:** Match singular subject cleanly.

#### Drill 4: (A) 1:2
* **Trigger:** Alligation cross difference.

#### Drill 5: (D) Relationship cannot be determined
* **Trigger:** Test negative roots before comparing.

#### Question 1: (A) 10%
* **Trigger:** Small & Marginal Farmers SMF (10%) sub-target.

#### Question 2: (A) Monetary Policy Committee
* **Trigger:** RBI Act Section 45ZB.

#### Question 3: (C) 2021
* **Trigger:** One Nation One Ombudsman launched Nov 2021.
`;

test("parseDailyBriefMarkdown parses all 5 trap drills + 3 GA questions and handles Drill 2 override", () => {
  const parsed = parseDailyBriefMarkdown(SAMPLE_DAILY_BRIEF_MD);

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

test("parseDailyBriefMarkdown handles the live Daily Practice Brief on disk cleanly", () => {
  const md = fs.readFileSync(path.resolve("core/Daily Practice Brief.md"), "utf8");
  const parsed = parseDailyBriefMarkdown(md);

  assert.match(parsed.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(parsed.items.length, 8);

  const ga1 = parsed.items.find(x => x.id === "ga-1");
  assert.ok(ga1);
  assert.equal(ga1.subject, "general-awareness");
  assert.ok(ga1.trigger.length > 0 || ga1.thoughtProcess.length > 0);
  if (ga1.options.length > 0) {
    assert.ok(ga1.options.length >= 4);
    assert.match(ga1.correctKey, /^[A-E]$/);
  }

  const d5 = parsed.items.find(x => x.id === "drill-5");
  assert.ok(d5);
  assert.match(d5.correctKey, /^[A-E]$/);
  assert.ok(d5.options.length >= 4);
  assert.ok(d5.trigger.length > 0);

  const openItem = parsed.items.find(x => x.options.length === 0) || ga1;
  const openPick = openItem.options.length === 0 ? "SELF_OK" : openItem.correctKey;
  const selfEval = evaluateQuizAttempt(
    [openItem, d5],
    { [openItem.id]: openPick, [d5.id]: d5.correctKey },
    { [openItem.id]: 10, [d5.id]: 8 }
  );
  assert.equal(selfEval.attempted, 2);
  assert.equal(selfEval.correct, 2);
  assert.equal(selfEval.accuracyPct, 100);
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
  const { items } = parseDailyBriefMarkdown(SAMPLE_DAILY_BRIEF_MD);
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
  // flashcards generated for missed/slow drills
  assert.equal(res.flashcards.length, 2);
  assert.match(res.flashcards[0].id, /^kbfc-quiz-/);
  assert.equal(res.flashcards[0].type, "habit"); // slow drill
  assert.equal(res.flashcards[1].type, "mistake"); // wrong drill
  assert.match(res.flashcards[1].front, /Daily Brief Drill 2/);
  assert.match(res.flashcards[1].back, /Answer: \(C\)/);
});

test("formatStudyRichText escapes XSS payloads and renders lightweight math/markdown cleanly", () => {
  const out = formatStudyRichText("<script>alert(1)</script> **Ratio** $\\implies 11:5$ & `code`");
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&lt;script&gt;/);
  assert.match(out, /<strong>Ratio<\/strong>/);
  assert.match(out, /⇒ 11:5/);
  assert.match(out, /<code class="inline-code">code<\/code>/);
});

test("Phase 2: normalizeStudioSearchSubject and resolveStudioRetrievalConfig map Studio items to search intents & WEAK filters", () => {
  assert.equal(normalizeStudioSearchSubject("General Awareness"), "general-awareness");
  assert.equal(normalizeStudioSearchSubject("Quant"), "maths");
  assert.equal(normalizeStudioSearchSubject("Quantitative Aptitude"), "maths");
  assert.equal(normalizeStudioSearchSubject("Reasoning"), "reasoning");
  assert.equal(normalizeStudioSearchSubject(""), "all-study");

  const gaCfg = resolveStudioRetrievalConfig({
    kind: "quiz_ga",
    title: "PSL Weaker Sections Target",
    subject: "general-awareness",
    trigger: "12% ANBC sub-target under RBI master circular",
    missed: true,
  });
  assert.equal(gaCfg.intent, "studio_verify_ga");
  assert.equal(gaCfg.subject, "general-awareness");
  assert.equal(gaCfg.outcomeFilter, "WEAK");
  assert.match(gaCfg.query, /PSL/i);

  const trapCfg = resolveStudioRetrievalConfig({
    kind: "flashcard",
    title: "Adjectives",
    topic: "Adjectives",
    subject: "English",
    type: "trap",
    front: "Slow Habit: Using than after senior",
    hint: "Latinate comparatives use to",
    isWeak: true,
  });
  assert.equal(trapCfg.intent, "studio_remediate");
  assert.equal(trapCfg.subject, "english");
  assert.equal(trapCfg.outcomeFilter, "WEAK");

  const calcCfg = resolveStudioRetrievalConfig({
    kind: "calc_summary",
    presetLabel: "2-Digit Multiplication Sprint",
    weakestOp: "*",
  });
  assert.equal(calcCfg.intent, "studio_problems");
  assert.equal(calcCfg.subject, "maths");
  assert.match(calcCfg.query, /Multiplication/i);

  const customCalcCfg = resolveStudioRetrievalConfig({
    kind: "calc_summary",
    presetLabel: "Custom",
    weakestOp: "×",
  });
  assert.match(customCalcCfg.query, /simplification/i);
  assert.match(customCalcCfg.query, /multiplication/i);
  assert.doesNotMatch(customCalcCfg.query, /\bcustom\b/i);

  const batchCfg = resolveStudioRetrievalConfig({
    kind: "quiz_batch_summary",
    items: [{ title: "Ratio" }, { title: "Syllogism" }],
  });
  assert.equal(batchCfg.outcomeFilter, "WEAK");
});

test("Tier 2: buildStudioSectionReadArgs and formatStudioSectionPreview format CDU stitched KB sections", () => {
  const args = buildStudioSectionReadArgs(
    { url: "https://kb.test/pack-p2.md", title: "PSL Targets" },
    { query: "SMF sub-target 10% ANBC" }
  );
  assert.equal(args.urlOrDocId, "https://kb.test/pack-p2.md");
  assert.equal(args.query, "SMF sub-target 10% ANBC");
  assert.equal(args.includeSiblings, true);
  assert.equal(args.maxChars, 2400);

  const preview = formatStudioSectionPreview(
    {
      isCoherentUnit: true,
      partRange: [1, 3],
      partCount: 3,
      category: "L3 Study Part",
      excerpt: `<!-- internal -->\n## PSL Targets\nSmall and Marginal Farmers target is 10% of ANBC. ${"Detailed guideline context on agricultural advances. ".repeat(5)}\n\nWeaker sections target is 12%.`,
    },
    220
  );
  assert.equal(preview.ok, true);
  assert.equal(preview.headerMeta, "CDU p1–3 · L3 Study Part");
  assert.equal(preview.truncated, true);
  assert.doesNotMatch(preview.bodyText, /internal/);
  assert.match(preview.bodyText, /Small and Marginal Farmers target is 10% of ANBC\./);

  const errRes = formatStudioSectionPreview({ error: "Pack missing" });
  assert.equal(errRes.ok, false);
  assert.equal(errRes.error, "Pack missing");
});

test("Tier 3: buildMistakeRadarFlashcard and buildKbRemediationFlashcards synthesize grounded SM-2 cards", () => {
  const radarCard = buildMistakeRadarFlashcard({
    date: "2026-12-10",
    subject: "Quant",
    topic: "Commission & Percentage",
    error: "Assumed commission >20k uses x=100 total instead of remainder",
    action: "Separate base slab vs bonus increment before equating",
    platform: "Testbook Mock 4",
  });
  assert.match(radarCard.id, /^kbfc-radar-/);
  assert.equal(radarCard.subject, "maths");
  assert.equal(radarCard.type, "mistake");
  assert.match(radarCard.front, /Commission & Percentage/);
  assert.match(radarCard.back, /Separate base slab/);

  const kbCards = buildKbRemediationFlashcards({
    results: [
      {
        title: "Adjectives Comparison",
        subject: "english",
        category: "L3 Study Part",
        topicKey: "sbi-po/english/adjectives",
        outcome: "WEAK",
        url: "https://kb.test/adj-p1.md",
        hooks: [
          "Senior/Junior/Preferable -> Always take 'to', never 'than'",
          "Double comparative trap: Never write 'more stronger'",
        ],
        matchedQuestions: [
          { q: "She is senior than all colleagues in the branch." },
        ],
        summary: "Latinate comparatives govern 'to'.",
      },
      {
        title: "Priority Sector Lending",
        subject: "General Awareness",
        category: "L3 Study Part",
        url: "https://kb.test/psl.md",
        matchedQuestions: [
          { q: "132. Shortfall of PSL by banks is not given to → MUDRA Ltd (Options were NABARD, SIDBI, MUDRA)" },
        ],
        summary: "SMF sub-target is 10% of ANBC.",
      },
    ],
    sectionExcerpts: {
      "https://kb.test/adj-p1.md": "Full rule excerpt: Latinate comparatives ending in -ior always pair with 'to'.",
      "https://kb.test/psl.md": "Master target table: Small & Marginal Farmers = 10% of ANBC; Weaker Sections = 12% of ANBC.",
    },
    maxCards: 6,
  });

  assert.equal(kbCards.length >= 4 && kbCards.length <= 6, true);
  assert.ok(kbCards.every(c => c.id.startsWith("kbfc-")));
  assert.ok(kbCards.some(c => c.type === "mistake" && /senior than/i.test(c.front) && /Latinate comparatives/i.test(c.back)));
  assert.ok(kbCards.some(c => /Senior\/Junior\/Preferable/.test(c.front) && /Always take 'to'/.test(c.back)));
  const pslCard = kbCards.find(c => c.subject === "general-awareness" && /Shortfall of PSL/i.test(c.front));
  assert.ok(pslCard);
  assert.doesNotMatch(pslCard.front, /MUDRA Ltd/);
  assert.match(pslCard.front, /Options were NABARD/);
  assert.match(pslCard.back, /Answer: MUDRA Ltd/);
});

test("Step 4: normalizeConfidence, confidenceRank, and evaluateQuizAttempt propagate Conf tags & High-Conf flashcards", () => {
  assert.equal(normalizeConfidence("high"), "High");
  assert.equal(normalizeConfidence("Medium"), "Med");
  assert.equal(normalizeConfidence("low"), "Low");
  assert.equal(normalizeConfidence("<High/Med/Low>"), "");
  assert.equal(confidenceRank("High"), 2);
  assert.equal(confidenceRank("Med"), 1);
  assert.equal(confidenceRank("Low"), 0);
  assert.equal(confidenceRank(""), 0);

  const { items } = parseDailyBriefMarkdown(SAMPLE_DAILY_BRIEF_MD);
  const res = evaluateQuizAttempt(
    items.slice(0, 2),
    { "drill-1": "A", "drill-2": "B" },
    { "drill-1": 15, "drill-2": 20 },
    45,
    { "drill-1": "high", "drill-2": "low" }
  );
  assert.equal(res.trackLogs.length, 2);
  assert.match(res.trackLogs[0], /\| Conf: High\]$/);
  assert.match(res.trackLogs[1], /\| Conf: Low\]$/);
  assert.equal(res.details[0].conf, "High");
  assert.equal(res.flashcards[0].typeLabel, "High-Conf Fix");
  assert.match(res.flashcards[0].hint, /Conf: High/);
});

test("Step 7: parseDailyBriefMarkdown parses Trap (X) distractor bugs and logs exact misconception on wrong pick", () => {
  const md = `# Daily Practice Brief (2026-12-20)

## 1. Trap Drills

### Drill 1: Sign Flip Check
Solve for x in 2 - x = 7.
- (A) 5
- (B) 9
- (C) -5
- (D) -9

## 3. Verification & Triggers

#### Drill 1: (C) -5
* **Trigger:** Move -x to RHS or divide both sides by -1 cleanly.
* **Trap (A):** Ignored negative sign | after moving 2
* **Trap (B):** Added 2 and 7 instead of subtracting
* **Trap (C):** Should be ignored for the correct answer
* **Thought Process:**
  * 2 - x = 7 => -x = 5 => x = -5.
`;
  const parsed = parseDailyBriefMarkdown(md);
  assert.equal(parsed.items.length, 1);
  const d1 = parsed.items[0];
  assert.equal(d1.correctKey, "C");
  assert.deepEqual(d1.distractorBugs, {
    A: "Ignored negative sign after moving 2",
    B: "Added 2 and 7 instead of subtracting",
  });
  assert.doesNotMatch(d1.thoughtProcess, /Trap \(/i);
  assert.match(d1.thoughtProcess, /2 - x = 7/);

  const res = evaluateQuizAttempt([d1], { "drill-1": "B" }, { "drill-1": 18 }, 45);
  assert.equal(res.details[0].misconception, "Added 2 and 7 instead of subtracting");
  assert.match(res.trackLogs[0], /Picked \(B\) bug: Added 2 and 7 instead of subtracting/);
  assert.equal(res.flashcards.length, 1);
  assert.equal(res.flashcards[0].misconception, "Added 2 and 7 instead of subtracting");
  assert.match(res.flashcards[0].back, /Trap \(B\): Added 2 and 7 instead of subtracting/);

  const directCards = buildQuizMistakeFlashcards([d1], { "drill-1": "A" }, { "drill-1": 10 }, 45);
  assert.equal(directCards[0].misconception, "Ignored negative sign after moving 2");
  assert.match(directCards[0].back, /Trap \(A\): Ignored negative sign after moving 2/);
});

test("Step 8: Twin Drill subject guard, safe zero-eval math verifier, prompt builder, and mistake-clearing state", () => {
  assert.equal(isTwinDrillSubject("Quant"), true);
  assert.equal(isTwinDrillSubject("Quantitative Aptitude"), true);
  assert.equal(isTwinDrillSubject("Maths"), true);
  assert.equal(isTwinDrillSubject("Reasoning"), true);
  assert.equal(isTwinDrillSubject("Puzzles & Seating"), true);
  assert.equal(isTwinDrillSubject("English"), false);
  assert.equal(isTwinDrillSubject("General Awareness"), false);
  assert.equal(isTwinDrillSubject("GA"), false);

  assert.deepEqual(safeEvalArithmeticExpression("100 × (1 + 20/100) × (1 - 20/100)"), { ok: true, value: 96 });
  assert.deepEqual(safeEvalArithmeticExpression("2^3 + 4 * 5 - 10 / 2"), { ok: true, value: 23 });
  assert.deepEqual(safeEvalArithmeticExpression("-2^2 + 10"), { ok: true, value: 6 });
  assert.deepEqual(safeEvalArithmeticExpression("2^-3"), { ok: true, value: 0.125 });
  assert.deepEqual(safeEvalArithmeticExpression("1,200 ÷ 4 − 50"), { ok: true, value: 250 });
  assert.equal(safeEvalArithmeticExpression("10 / 0").ok, false);
  assert.equal(safeEvalArithmeticExpression("10 % 0").ok, false);
  assert.equal(safeEvalArithmeticExpression("process.exit(1)").ok, false);
  assert.equal(safeEvalArithmeticExpression("alert(1)").ok, false);
  assert.equal(safeEvalArithmeticExpression("(2 + 3").ok, false);

  const okCheck = verifyTwinDrillAnswer({ expression: "1000 * (1.1)^2 - 1000", claimedAnswer: "210" });
  assert.equal(okCheck.verified, true);
  assert.equal(okCheck.computed, 210);

  const pctCheck = verifyTwinDrillAnswer({ expression: "(126 - 100) / 100 * 100", claimedAnswer: "26%" });
  assert.equal(pctCheck.verified, true);

  const badCheck = verifyTwinDrillAnswer({ expression: "100 * 1.2 * 0.8", claimedAnswer: 100 });
  assert.equal(badCheck.verified, false);
  assert.match(badCheck.reason, /96 != claimed 100/);

  const prompt = buildTwinDrillPrompt({
    subject: "Quant",
    topic: "Successive Percentage",
    promptMarkdown: "Price rises 20% then falls 20%.",
    picked: "A",
    expected: "B",
    misconception: "Added +20% and -20% directly",
    trigger: "Use a + b + ab/100",
  });
  assert.match(prompt, /isomorphic \*\*Twin Drill\*\*/i);
  assert.match(prompt, /Added \+20% and -20% directly/);
  assert.match(prompt, /change ALL numbers, names, and entities/i);
  assert.match(prompt, /Twin Solved — Error Cleared/);

  assert.equal(
    buildTwinDrillKey({ subject: "Quant", topic: "Ratio & Mixtures" }),
    buildTwinDrillKey({ subject: "Maths", topic: "Ratio & Mixtures" })
  );

  const s1 = applyTwinDrillEvent({}, { subject: "Quant", topic: "Percentage", status: "pending", nowIso: "2026-12-21T00:00:00Z" });
  assert.equal(s1.entry.status, "pending");
  assert.equal(s1.entry.attempts, 1);

  const s2 = applyTwinDrillEvent(s1.store, {
    subject: "Maths",
    topic: "Percentage",
    status: "cleared",
    verifiedExpr: "100*1.2*0.8",
    verifiedValue: 96,
    nowIso: "2026-12-21T00:05:00Z",
  });
  assert.equal(s2.key, s1.key);
  assert.equal(s2.entry.status, "cleared");
  assert.equal(s2.entry.verifiedValue, 96);

  const s3 = applyTwinDrillEvent(s2.store, { subject: "Quant", topic: "Percentage", status: "pending", nowIso: "2026-12-21T01:00:00Z" });
  assert.equal(s3.entry.status, "pending");
  assert.equal(s3.entry.attempts, 2);
  assert.equal(s3.entry.clearedAt, undefined);
});

test("Phase 10 TRL-3 P2: verifyTwinDrillAnswer handles Unicode minus/currency and extractMasteryCardsFromMarkdown skips table headers cleanly", () => {
  const unicodeMinus = verifyTwinDrillAnswer({ expression: "10 - 52", claimedAnswer: "−42" });
  assert.equal(unicodeMinus.verified, true);
  assert.equal(unicodeMinus.computed, -42);

  const rupeeClaim = verifyTwinDrillAnswer({ expression: "150 * 4", claimedAnswer: "₹600" });
  assert.equal(rupeeClaim.verified, true);
  assert.equal(rupeeClaim.computed, 600);

  const md = [
    "<!-- mastery-meta: {broken json -->",
    "## 2. Habit Triggers",
    "| Wrong Instinct | Trigger |",
    "| --- | --- |",
    "| Guess early | Check ratio base first |",
    "## 3. Drill Core",
    "Notes.",
    "## 4. Active Trap Ledger",
    "1. **Sign flip**: Distribute negative [S1]",
  ].join("\n");
  const cards = extractMasteryCardsFromMarkdown(md, { subject: "maths", topic_label: "Algebra" });
  assert.equal(cards.length, 2);
  assert.equal(cards[0].front, "Slow Habit: Guess early");
  assert.equal(cards[1].front, "Trap Alert: Sign flip");
});


