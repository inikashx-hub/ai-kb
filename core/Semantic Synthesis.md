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
