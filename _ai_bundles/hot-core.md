# Tier 1: Core Knowledge


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-11-30` | Tracked Mistakes: **0**

## Top Recurring Weak Topics
- No `[TRACK | ...]` or mock errors logged yet.

## Error Type Breakdown
- Pending first tracked session.

## Recent Mistake Log & Action Drills


---
## FILE: `core/Mock Scoreboard.md`

# Mock Scoreboard (SBI PO 2027)

> Updated `2026-11-30` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

| Date | Platform | Exam | Score | Percentile | Weakest Area |
|---|---|---|---|---|---|
| 2026-11-30 | Oliveboard, PracticeMock, Guidely, Smartkeeda | SBI PO 2027 |  |  | Identified via Mistake Radar and Topic Tracker |


---
## FILE: `core/Preparation Timeline.md`

# SBI PO 2027 Preparation Timeline

- **Current Date:** 2026-11-30
- **Days to Prelims (~Aug 2027):** **258 days**
- **Days to Mains (~Sep 2027):** **294 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Distilled Chats:** 5

## Weekly Focus Priorities
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.
- Review top 3 recurring items in `core/Weak Areas & Mistake Radar.md` before every weekend mock.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-11-30 06:49 UTC` | Engine: `gemini-3.5-flash-lite` | Clusters Synthesized: 3

## Weak / Areas / Mistake (slug: weak-areas-mistake)

* **Common Thread:** Establishing the initial tracking infrastructure, timeline baselines (~258 days to Prelims as of late Nov 2026), and baseline scoreboards for the SBI PO 2027 journey across core preparation documents.
* **Recurring Gaps / Mistakes / Technical Decisions:** Complete absence of active error logging (`Tracked Mistakes: 0`, no mock errors recorded yet), indicating a bootstrap phase where data collection mechanisms are set up but empirical performance data from mocks has not yet populated.
* **Concrete Next Action:** Log the first full-length mock test score and input at least 5 active mistake entries into the Weak Areas & Mistake Radar to initialize the feedback loop.

---

## Llm Routing / Apps Script / Banking Exam Mentor (slug: llm-routing-apps-script-banking-exam-mentor)

* **Common Thread:** Designing and optimizing custom backend architectures, specifically focusing on lightweight RAG, prompt routing, and state management without relying on external vector databases.
* **Recurring Gaps / Mistakes / Technical Decisions:** Hitting storage limitations with Google Apps Script's `ScriptProperties`; migrating state persistence to Drive JSON / GitHub contexts, and evaluating sharded bundles versus two-step `llms.txt` routing frameworks.
* **Concrete Next Action:** Finalize the migration of state management from `ScriptProperties` to a structured Drive JSON storage system to prevent payload overflow during RAG index scaling.

---

## Affairscloud / Banking Awareness / General Awareness (slug: affairscloud-banking-awareness-general-awareness)

* **Common Thread:** Building, maintaining, and automating heavy content archives (such as the 3,246-question AffairsCloud PYQ repository) alongside the technical CI/CD pipelines required to compile and build study materials.
* **Recurring Gaps / Mistakes / Technical Decisions:** Encountering pipeline failures due to GitHub Actions runner updates (Ubuntu 24.04 to 26.04) deprecating legacy packages (`libgdk-pixbuf2.0-0`), solved by optimizing PDF build scripts and transitioning to `pypdf` for incremental updates.
* **Concrete Next Action:** Run a test execution of the updated GitHub Actions PDF-building workflow to ensure the `pypdf` incremental update script executes cleanly on the latest runner environment.
