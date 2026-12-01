# Subject Pack: distilled-miscellaneous (Part 1/1)


---
## FILE: `distilled/miscellaneous/Fixing GitHub Actions Workflow Errors.md`

# Fixing GitHub Actions Workflow Errors (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.5-flash-lite`
- **Source:** `chats/Fixing GitHub Actions Workflow Errors.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Fixing%20GitHub%20Actions%20Workflow%20Errors.md))
- **Concepts:** github actions, weasyprint, ci/cd optimization, incremental pdf rendering, ubuntu-latest, git bloat reduction

## Summary
Resolved GitHub Actions build failures caused by runner updates from Ubuntu 24.04 to 26.04 which removed legacy packages like `libgdk-pixbuf2.0-0`. Optimized the PDF building workflow and implemented incremental updates with `pypdf` to drastically reduce GitHub minutes and Git history bloat.

## Key Takeaways & Formulas
- Updated Ubuntu package dependencies to `libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0`.
- Fixed pip installation errors on modern Ubuntu versions by adding `--break-system-packages`.
- Option A Incremental Updates: Reduced render time by ~95% and Git commit sizes by ~98% on large chat sessions.
- Ensured workflow directory follows strict case sensitivity (`.github/workflows/`).


---
## FILE: `distilled/miscellaneous/Optimizing Two-Step LLM Routing.md`

# Optimizing Two-Step LLM Routing (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-27 | **Engine:** `gemini-3.6-flash`
- **Source:** `chats/Optimizing Two-Step LLM Routing.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Optimizing%20Two-Step%20LLM%20Routing.md))
- **Concepts:** rag, llm routing, google ai studio, url context, github raw, llms.txt, repomix, google apps script

## Summary
Architects RAG-like capabilities within Google AI Studio Playground using GitHub as a document store and native URL Context without vector databases. Outlines four methods including sharded bundles, an llms.txt two-step router, GitHub Pages search grounding, and private repo sync. Addresses CDN caching gotchas and includes Google Apps Script code for automated GitHub repository syncing.

## Key Takeaways & Formulas
- Use raw.githubusercontent.com or raw Gists instead of GitHub blob URLs to prevent token waste from HTML UI wrappers.
- URL Context supports up to 20 raw URLs per request with individual files up to 34 MB within model context bounds.
- Bypass 5-minute CDN caching or stale web index data by appending query strings like ?v=2 or referencing specific commit SHAs.
- Bundle repos into clean 1 MB files using repomix --split-output 1mb for straightforward drag-and-drop or sharded prompts.


---
## FILE: `distilled/miscellaneous/document.md`

# document (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.5-flash-lite`
- **Source:** `chats/document.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/document.md))
- **Concepts:** general awareness, banking awareness, rbi & monetary policy, previous year questions, affairscloud, sbi po, ibps po

## Summary
Compiled a comprehensive AffairsCloud Self Evaluation Archive covering Topic-Wise Previous Year Questions from 2019 to 2026. Collated 3,246 questions across 18 thematic topics including RBI & Monetary Policy, Banking Awareness, and Government Schemes to prepare for banking and insurance exams.

## Key Takeaways & Formulas
- Total Collated PYQs: 3,246 questions across 64 distinct exam papers.
- Span: 2019 to 2026 across 18 thematic categories.
- Key focus chapters: RBI & Monetary Policy (224 Qs), Banking & Financial Awareness (642 Qs).
- Provides precise exam provenances for rigorous retrospective analysis.
