<!-- source-path: chats/Optimizing Two-Step LLM Routing.md -->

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

<!-- SEMANTIC_LINKS_START -->
## 🔗 Semantically Related URLs (Inter-URL Links)
- **[miscellaneous] Fixing GitHub Actions Workflow Errors** (`sim=0.69`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Fixing%20GitHub%20Actions%20Workflow%20Errors.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md)
- **[core] Weak Areas & Mistake Radar** (`sim=0.64`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md)
- **[core] Mock Scoreboard** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md)
- **[core] Preparation Timeline** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md)
- **[miscellaneous] document** (`sim=0.65`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/document.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md)
<!-- SEMANTIC_LINKS_END -->
