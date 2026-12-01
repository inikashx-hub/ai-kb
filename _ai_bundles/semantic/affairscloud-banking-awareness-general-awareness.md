# Semantic Cluster: Affairscloud / Banking Awareness / General Awareness
> Cross-Folder Subjects: miscellaneous | Docs: 3
> Core Concepts: affairscloud, banking awareness, general awareness, ibps po, previous year questions, rbi & monetary policy, sbi po, ci/cd optimization
> Cluster URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/affairscloud-banking-awareness-general-awareness.md

## [miscellaneous] document
- **Summary:** Compiled a comprehensive AffairsCloud Self Evaluation Archive covering Topic-Wise Previous Year Questions from 2019 to 2026. Collated 3,246 questions across 18 thematic topics including RBI & Monetary Policy, Banking Awareness, and Government Schemes to prepare for banking and insurance exams.
  - Total Collated PYQs: 3,246 questions across 64 distinct exam papers.
  - Span: 2019 to 2026 across 18 thematic categories.
  - Key focus chapters: RBI & Monetary Policy (224 Qs), Banking & Financial Awareness (642 Qs).
  - Provides precise exam provenances for rigorous retrospective analysis.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/document.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md)

## [miscellaneous] Fixing GitHub Actions Workflow Errors
- **Summary:** Resolved GitHub Actions build failures caused by runner updates from Ubuntu 24.04 to 26.04 which removed legacy packages like `libgdk-pixbuf2.0-0`. Optimized the PDF building workflow and implemented incremental updates with `pypdf` to drastically reduce GitHub minutes and Git history bloat.
  - Updated Ubuntu package dependencies to `libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0`.
  - Fixed pip installation errors on modern Ubuntu versions by adding `--break-system-packages`.
  - Option A Incremental Updates: Reduced render time by ~95% and Git commit sizes by ~98% on large chat sessions.
  - Ensured workflow directory follows strict case sensitivity (`.github/workflows/`).
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Fixing%20GitHub%20Actions%20Workflow%20Errors.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md)

## [miscellaneous] Optimizing Two-Step LLM Routing
- **Summary:** Architects RAG-like capabilities within Google AI Studio Playground using GitHub as a document store and native URL Context without vector databases. Outlines four methods including sharded bundles, an llms.txt two-step router, GitHub Pages search grounding, and private repo sync. Addresses CDN caching gotchas and includes Google Apps Script code for automated GitHub repository syncing.
  - Use raw.githubusercontent.com or raw Gists instead of GitHub blob URLs to prevent token waste from HTML UI wrappers.
  - URL Context supports up to 20 raw URLs per request with individual files up to 34 MB within model context bounds.
  - Bypass 5-minute CDN caching or stale web index data by appending query strings like ?v=2 or referencing specific commit SHAs.
  - Bundle repos into clean 1 MB files using repomix --split-output 1mb for straightforward drag-and-drop or sharded prompts.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md)
