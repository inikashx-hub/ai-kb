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
- **Total Distilled Chats:** 3

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-12-01 03:17 UTC` | Engine: `gemini-3.6-flash` | Clusters Synthesized: 2

## Weak / Areas / Mistake

* **Common Thread**: Groundwork and tracking infrastructure setup as of December 1, 2026, preparing for Phase 1 of the SBI PO 2027 timeline (~257 days to Prelims, ~293 days to Mains). The focus is on structuring trackers (Mistake Radar, Mock Scoreboard, Timeline) prior to heavy mock iteration.
* **Recurring Bottlenecks / Architectural Decisions**: Cold-start operational latency—scaffolding and tracking tools (covering Oliveboard, PracticeMock, Guidely, and Smartkeeda) are fully defined architectural components, but currently contain zero active mistake entries or logged mock scores.
* **Concrete Next Action**: Take and log a baseline SBI PO Prelims mock test on one chosen platform to populate the Mock Scoreboard and seed the initial data into the Mistake Radar.

---

## Affairscloud / Banking Awareness / General Awareness

* **Common Thread**: Integrating massive General Awareness study archives (3,246 AffairsCloud PYQs from 2019–2026 across 18 banking themes) with self-hosted technical build pipelines (GitHub Actions, custom PDF generators, and lightweight LLM routing).
* **Recurring Bottlenecks / Architectural Decisions**: Bypassing heavyweight infrastructure costs (avoiding vector databases in favor of GitHub as a document store with AI Studio URL Context) while resolving CI/CD brittle points (runner OS migration breaks like missing `libgdk-pixbuf` libraries during automated PDF compilation).
* **Concrete Next Action**: Deploy the `llms.txt` two-step routing manifest in the repository to enable fast, zero-vector-DB querying across the 18 thematic banking topics.
