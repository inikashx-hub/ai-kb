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

> Updated `2026-11-30 06:27 UTC` | Engine: `gemini-3.6-flash` | Clusters Synthesized: 3

## Weak / Areas / Mistake

* **Common Thread:** Foundation-stage infrastructure setup for tracking SBI PO 2027 prep telemetry—establishing baseline timelines (~258 days to Prelims), error radars, and multi-platform mock scoreboards.
* **Recurring Gaps / Technical Decisions:** Tracking overhead is built out, but operational logging is empty; zero `[TRACK]` mistake entries or mock scores have been logged into the system despite active Phase 1 readiness.
* **Concrete Next Action:** Take and log 1 baseline Oliveboard or PracticeMock Prelims test to populate the score board and seed the Mistake Radar with initial weak-topic tags.

---

## Llm Routing / Apps Script / Banking Exam Mentor

* **Common Thread:** Designing zero-cost/low-infrastructure RAG and LLM mentoring workflows tailored for banking exam prep using Google AI Studio, Apps Script, GitHub, and light context routing.
* **Recurring Gaps / Technical Decisions:** Transitioning away from Google Apps Script's restrictive `ScriptProperties` quota toward Drive-backed JSON stores while bypassing expensive vector DBs in favor of `llms.txt` and sharded index routing.
* **Concrete Next Action:** Deploy the Drive JSON schema script and benchmark full-context vs. two-step `llms.txt` routing accuracy on a subset of banking awareness questions.

---

## Affairscloud / Banking Awareness / General Awareness

* **Common Thread:** Ingestion, structural archiving, and automated PDF compilation of massive GA resources (3,246 AffairsCloud PYQs across 18 thematic topics from 2019–2026) for long-term revision.
* **Recurring Gaps / Technical Decisions:** Build failures stemming from OS runner upgrades (Ubuntu 24.04 to 26.04 breaking native dependencies like `libgdk-pixbuf2.0-0`), prompting a refactor toward lightweight Python-native incremental compilation using `pypdf`.
* **Concrete Next Action:** Pin OS dependencies or containerize the PDF-generation environment in the GitHub Actions workflow to prevent future runner updates from breaking incremental GA builds.
