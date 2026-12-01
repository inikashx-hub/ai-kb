# Tier 1: Core Knowledge


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-12-01` | Tracked Mistakes: **0**

## 🔥 Due Today for Spaced Revision
- No interval drills due today; focus on top recurring weak topics below.

## Top Recurring Weak Topics
- No `[TRACK | ...]` or mock errors logged yet.

## Error Type Breakdown
- Pending first tracked session.

## Recent Mistake Log & Action Drills


---
## FILE: `core/Mock Scoreboard.md`

# Mock Scoreboard (SBI PO 2027)

> Updated `2026-12-01` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

| Date | Platform | Exam | Score | Percentile | Weakest Area |
|---|---|---|---|---|---|
| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |


---
## FILE: `core/Preparation Timeline.md`

# SBI PO 2027 Preparation Timeline

- **Current Date:** 2026-12-01
- **Days to Prelims (~Aug 2027):** **257 days**
- **Days to Mains (~Sep 2027):** **293 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Study Distilled Chats:** 0

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-12-01 15:48 UTC` | Engine: `gemini-4-hydrogen` | Clusters Synthesized: 3

## Preparation / Timeline / Mock (`preparation-timeline-mock`)

1. **Common thread across folders/dates:** Both `core` files were updated on `2026-12-01` to establish the baseline tracking system for SBI PO 2027—pairing a macro countdown (257 days to Prelims, 293 days to Mains; Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI) with a multi-platform Mock Scoreboard (Oliveboard, PracticeMock, Guidely, Smartkeeda).
2. **Recurring bottlenecks/mistakes or architectural decisions:** The tracking architecture is fully scaffolded across four test platforms, but the scoreboard still only contains a placeholder row (`Log a sc...`). Without initial scores logged, Phase 1 study priorities lack empirical baseline data on weak areas.
3. **One concrete next action:** Attempt one baseline SBI PO mock on any of the four listed platforms and populate the first full row in the Mock Scoreboard (`Date`, `Platform`, `Score`, `Percentile`, and `Weakest Area`).

---

## Optimizing / Two Step / Llm (`optimizing-two-step-llm`)

1. **Common thread across folders/dates:** Spanning `2026-11-27` to `2026-12-01` in `miscellaneous` using `gemini-4-hydrogen`, both chats focus on engineering a no-API, RAG-like retrieval workflow inside standard Google AI Studio via the URL context toggle.
2. **Recurring bottlenecks/mistakes or architectural decisions:** You made an architectural decision to avoid API-based RAG by combining two-step LLM routing with temporally ordered Knowledge Bundle URLs and strict `FILE` citation prompts. The main bottleneck to guard against is retrieval accuracy and context limits when forcing the model to read every URL via URL context before answering.
3. **One concrete next action:** Run a benchmark query against a small batch of temporally arranged bundle URLs in Google AI Studio to verify that two-step routing retrieves the right source and outputs exact `FILE` citations reliably.

---

## Document / Fixing / Github (`document-fixing-github`)

1. **Common thread across folders/dates:** Both `miscellaneous` items support your underlying knowledge assets and automation pipeline—pairing a static, high-volume Banking & Insurance GA compendium (3,246 topic-wise PYQs from 2019–2026 via AffairsCloud) with a `2026-11-28` automation build connecting Google Apps Script, GitHub Actions, and Google AI Studio exports.
2. **Recurring bottlenecks/mistakes or architectural decisions:** You chose a Google Apps Script → GitHub Actions pipeline to automatically convert and publish AI Studio chats (the publishing backbone needed for your URL-context RAG setup), but GitHub Actions workflow errors have been blocking reliable execution; meanwhile, large archives like the 3,246-question compendium require clean structuring to remain usable.
3. **One concrete next action:** Trigger one test dispatch from Google Apps Script to your fixed GitHub Actions workflow and confirm that a sample Google AI Studio chat converts and saves cleanly without job errors.
