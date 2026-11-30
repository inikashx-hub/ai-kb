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
