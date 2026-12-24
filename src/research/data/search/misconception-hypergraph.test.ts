import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDualHypergraphIndex,
  extractWebTrapPatterns,
  lookupUnitMisconceptions,
  mergeDualHypergraphDelta,
  parseTrackTagEntries,
} from "./misconception-hypergraph.js";

test("parseTrackTagEntries parses real [TRACK | ...] tags and ignores template placeholders & fenced code", () => {
  const md = [
    "Protocol template:",
    "[TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Self> | Error: <Conceptual/Calculation> | Action: <Specific 1-line drill> | Conf: <High/Med/Low>]",
    "```markdown",
    "[TRACK | Subject: Quant | Topic: Code Block Ignore | Error: Calculation | Action: Skip | Conf: High]",
    "```",
    "[TRACK | Subject: GA | Topic: SDF vs Reverse Repo | Platform: Oliveboard | Error: Conceptual | Action: Drill collateral vs no-collateral | Conf: High | Date: 2026-12-20]",
    "[TRACK | Subject: Quant | Topic: Percentage Change Base | Platform: PracticeMock | Error: Calculation | Action: Mark denominator before dividing | Conf: Med]",
  ].join("\n");

  const entries = parseTrackTagEntries(md, { source: "radar" });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].subject, "general awareness");
  assert.equal(entries[0].errorType, "Conceptual");
  assert.equal(entries[0].conf, "High");
  assert.equal(entries[0].date, "2026-12-20");
  assert.equal(entries[1].subject, "quant");
  assert.equal(entries[1].errorType, "Calculation");
  assert.equal(entries[1].conf, "Med");
});

test("extractWebTrapPatterns extracts contrast pairs and distractor warnings deterministically", () => {
  const text = [
    "The Standing Deposit Facility absorbs surplus liquidity overnight.",
    "Common trap: Do not confuse SDF with Fixed Reverse Repo, because SDF requires no collateral from banks.",
    "Watch out for the wrong option claiming CRR pays interest by RBI.",
    "A general introductory sentence without any trap markers.",
  ].join(" ");

  const traps = extractWebTrapPatterns(text, {
    url: "https://www.rbi.org.in/sdf-faq",
    title: "RBI SDF FAQ",
    subject: "GA",
    topic: "SDF",
    date: "2026-12-18",
  });

  assert.equal(traps.length, 2);
  assert.equal(traps[0].pairSource, "SDF");
  assert.equal(traps[0].pairTarget, "Fixed Reverse Repo");
  assert.equal(traps[0].errorType, "Conceptual");
  assert.match(traps[1].trapText, /CRR pays interest/i);
});

test("buildDualHypergraphIndex links concept & error hyperedges and prioritizes Conf: High hypercorrection", () => {
  const tracks = parseTrackTagEntries(
    [
      "[TRACK | Subject: GA | Topic: SDF | Error: Conceptual | Action: Verify no-collateral overnight window | Conf: High | Date: 2026-12-21]",
      "[TRACK | Subject: GA | Topic: SDF | Error: Reading | Action: Read whether question asks collateralized | Conf: Low | Date: 2026-12-21]",
    ].join("\n")
  );
  const webTraps = extractWebTrapPatterns(
    "Students often confuse SDF with Reverse Repo during LAF corridor questions.",
    { url: "https://www.rbi.org.in/laf", title: "LAF Guide", subject: "GA", topic: "SDF" }
  );

  const idx = buildDualHypergraphIndex({ tracks, webTraps });
  assert.ok(idx.stats.conceptHyperedgeCount >= 18);
  assert.equal(idx.stats.errorInstanceCount, 2);
  assert.equal(idx.stats.highConfCount, 1);
  assert.equal(idx.stats.webTrapCount, 1);
  assert.ok(idx.stats.bridgeEdgeCount >= 2);

  const overlay = lookupUnitMisconceptions(idx, {
    title: "Standing Deposit Facility (SDF)",
    topicKey: "sbi-po/ga/sdf",
    subject: "general awareness",
    keywords: ["sdf", "laf"],
  });
  assert.ok(overlay);
  assert.equal(overlay.hasHighConfMistake, true);
  assert.equal(overlay.dominantErrorType, "Conceptual");
  assert.match(overlay.confusableNeighbor, /Reverse Repo/i);
  assert.match(overlay.exactTrap, /High-Conf/i);
  assert.match(overlay.actionDrill, /no-collateral/i);
  assert.match(overlay.diagnosticPrompt, /Reverse Repo/i);
});

test("lookupUnitMisconceptions guards against cross-subject leakage", () => {
  const idx = buildDualHypergraphIndex({
    tracks: parseTrackTagEntries(
      "[TRACK | Subject: English | Topic: Quantifiers Few vs Little | Error: Reading | Action: Check countable noun | Conf: High]"
    ),
  });
  const unrelated = lookupUnitMisconceptions(idx, {
    title: "RBI Basel III Capital Buffers",
    topicKey: "sbi-po/ga/basel",
    subject: "general awareness",
    keywords: ["basel", "cet1", "ccb"],
  });
  assert.equal(unrelated, null);
});

test("mergeDualHypergraphDelta incrementally merges web traps and repeated mistakes", () => {
  const base = buildDualHypergraphIndex({
    tracks: parseTrackTagEntries(
      "[TRACK | Subject: Quant | Topic: Percentage Change Base | Error: Calculation | Action: Fix initial denominator | Conf: Med]"
    ),
  });
  const merged = mergeDualHypergraphDelta(base, {
    tracks: parseTrackTagEntries(
      "[TRACK | Subject: Quant | Topic: Percentage Change Base | Error: Calculation | Action: Re-check denominator in DI table | Conf: High]"
    ),
    webTraps: extractWebTrapPatterns(
      "Common mistake: Students confuse % change base with successive percentage in Data Interpretation.",
      { url: "https://example.org/di-traps", title: "DI Traps", subject: "Quant", topic: "Percentage" }
    ),
  });

  assert.equal(merged.stats.errorInstanceCount, 1);
  assert.equal(merged.errorInstances[0].count, 2);
  assert.equal(merged.errorInstances[0].conf, "High");
  assert.equal(merged.stats.webTrapCount, 1);
  const overlay = lookupUnitMisconceptions(merged, {
    title: "DI Percentage Change Base",
    subject: "quant",
    keywords: ["percentage", "base"],
  });
  assert.ok(overlay);
  assert.equal(overlay.hasHighConfMistake, true);
  assert.match(overlay.confusableNeighbor, /successive percentage/i);
});
