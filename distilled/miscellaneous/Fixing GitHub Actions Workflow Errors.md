<!-- source-path: chats/Fixing GitHub Actions Workflow Errors.md -->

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

<!-- SEMANTIC_LINKS_START -->
## 🔗 Semantically Related URLs (Inter-URL Links)
- **[miscellaneous] Optimizing Two-Step LLM Routing** (`sim=0.71` · shared: `github actions`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p24.md)
- **[miscellaneous] Optimizing Two-Step LLM Routing** (`sim=0.67`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md)
- **[miscellaneous] document** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/document.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md)
<!-- SEMANTIC_LINKS_END -->
