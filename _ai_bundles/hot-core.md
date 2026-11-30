# Tier 1: Core Knowledge


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-11-30` | Tracked Mistakes: **0**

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
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-11-30 08:36 UTC` | Engine: `gemini-3.6-flash` | Clusters Synthesized: 3

## Weak / Areas / Mistake (slug: weak-areas-mistake)

1. **Common Thread:** Establishing core progress-tracking infrastructure for the SBI PO 2027 timeline (~258 days to Prelims, ~294 days to Mains as of late Nov 2026), unifying mock score logging, active phase tracking, and spaced revision radars.
2. **Recurring Gaps & Technical Decisions:** A clear cold-start gap exists between system design and actual logging (e.g., the Mistake Radar active framework shows 0 tracked mistakes despite mock integration templates existing). Technical choice leans toward template-first tracking across multi-platform mock providers (Oliveboard, PM, Guidely, Smartkeeda).
3. **Concrete Next Action:** Populate the Mock Scoreboard with data from 3 recent mock tests and tag at least 5 specific recurring error types in the Mistake Radar to activate the spaced revision engine.

---

## LLM Routing / Apps Script / Banking Exam Mentor (slug: llm-routing-apps-script-banking-exam-mentor)

1. **Common Thread:** Architectural optimization of a custom, low-cost AI Banking Exam Mentor using Google AI Studio and Google Apps Script without relying on external paid vector databases.
2. **Recurring Gaps & Technical Decisions:** Overcoming Google Apps Script payload/storage bottlenecks (migrating state storage off restrictive `ScriptProperties` onto Google Drive JSON objects) and trading traditional vector DB embeddings for lightweight 2-step routing ( sharded `llms.txt` / GitHub context index files -> targeted prompt context retrieval).
3. **Concrete Next Action:** Deploy the Drive JSON state management script and execute a latency/accuracy benchmark comparing full-bundle context injection against the 2-step routing approach.

---

## AffairsCloud / Banking Awareness / General Awareness (slug: affairscloud-banking-awareness-general-awareness)

1. **Common Thread:** End-to-end automation pipeline designed to extract, categorize (18 thematic topics), and compile 3,246+ AffairsCloud General/Banking Awareness PYQs (2019–2026) into clean printable archives via CI/CD workflows.
2. **Recurring Gaps & Technical Decisions:** CI/CD pipeline breakage caused by dynamic GitHub Actions runner environment shifts (Ubuntu runner updates removing native C/system libraries like `libgdk-pixbuf2.0-0`). Shifted from OS-dependent rendering packages to a pure Python incremental PDF compilation setup using `pypdf`.
3. **Concrete Next Action:** Lock the workflow environment via a standardized Docker container step in GitHub Actions to prevent future host OS package deprecation issues during document compilation runs.
