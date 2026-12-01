# Tier 1: Core Knowledge


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-12-01` | Tracked Mistakes: **2**

## 🔥 Due Today for Spaced Revision
- No interval drills due today; focus on top recurring weak topics below.

## Top Recurring Weak Topics
- **Quant → <Exact Topic>** (1x)
- **Interview → ${sc.title}** (1x)

## Error Type Breakdown
- **<Conceptual/Calculation/Time-Trap/Reading/Guessing>:** 1
- **${latest.score <= 2 ? "Time-Trap" : "Fluency-Practice"}:** 1

## Recent Mistake Log & Action Drills
- `2026-12-01` **Quant / <Exact Topic>** [<Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> · <Conceptual/Calculation/Time-Trap/Reading/Guessing>]: <Specific 1-line drill>
- `2026-12-01` **Interview / ${sc.title}** [Self · ${latest.score <= 2 ? "Time-Trap" : "Fluency-Practice"}]: Practice 30s opener daily (start delay ${latest.latency ?? "-"}s, confidence ${latest.score}/5)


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
- **Total Distilled Chats:** 4

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-12-01 09:11 UTC` | Engine: `gemini-4-hydrogen` | Clusters Synthesized: 2

## Google Apps Script / ${Sc.Title} / <Exact Topic> (`google-apps-script-sc-title-exact-topic`)

1. **Common thread:** All three chats focus on building, debugging, and verifying an automated knowledge-pipeline connecting Google Apps Script (GAS), Google AI Studio chat exports, and GitHub Actions—converting chats into clean Markdown, rendering PDFs, updating vector search indices (`semantic.py`), and selectively syncing outputs to a public GitHub repository.
2. **Recurring bottlenecks & architectural decisions:**
   - **Incremental delta architecture:** Rather than reprocessing entire chats, the pipeline uses Option A incremental PDF rendering/stitching in GAS (tracking turn count `tc` and SHA-256 prefix hash `th`), segment-delta execution, and vector cache resets in `semantic.py`, paired with two-step LLM routing.
   - **Integration & verification overhead:** Cross-system handoffs between GAS queueing and GitHub Actions repeatedly require debugging workflow errors, routing logic, and manual log-signature verification after deployments. (Minor title/template artifacts like `${Sc.Title}` and `Retrieva l` also appear in the cluster metadata.)
3. **Concrete next action:** Trigger one end-to-end GAS-to-GitHub Actions run on an updated AI Studio chat and verify the workflow logs against your expected `tc`/`th` delta-PDF stitching and `semantic.py` vector-cache-reset signatures, confirming zero workflow errors before automating further topics.

---

## Preparation / Timeline / Mock (`preparation-timeline-mock`)

1. **Common thread:** Both artifacts are anchored to the same baseline date (`2026-12-01`) and form the core tracking pair for SBI PO 2027—linking a countdown/phase roadmap (257 days to Prelims, 293 days to Mains; Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI) with a multi-platform mock tracker (Oliveboard, PracticeMock, Guidely, Smartkeeda).
2. **Recurring bottlenecks & architectural decisions:**
   - **Structure before data:** The tracking architecture cleanly separates long-term phase planning from granular performance metrics (`Score`, `Percentile`, `Weakest Area`), which is sound—but the Mock Scoreboard currently contains only empty placeholder rows (`-`) and no logged attempts.
   - **Static baseline risk:** Both files are fixed at `2026-12-01`, meaning countdowns and Phase 1 focus aren't yet informed by real diagnostic feedback or updated execution logs.
3. **Concrete next action:** Attempt one full-length baseline SBI PO mock on Oliveboard or PracticeMock and log its `Date`, `Score`, `Percentile`, and `Weakest Area` in the Mock Scoreboard to ground your Phase 1 foundation and Puzzle/DI schedule in real diagnostic data.
