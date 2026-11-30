<!-- source-path: chats/Optimizing Two-Step LLM Routing.md -->

# Optimizing Two-Step LLM Routing (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-27 | **Engine:** `gemini-3.5-flash-lite`
- **Source:** `chats/Optimizing Two-Step LLM Routing.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Optimizing%20Two-Step%20LLM%20Routing.md))
- **Concepts:** rag, llm routing, google ai studio, github, llms.txt, prompt engineering, context window

## Summary
This chat explores architectures for implementing Retrieval-Augmented Generation (RAG) inside Google AI Studio without external vector databases, using GitHub and URL contexts. It compares sharded bundles and llms.txt two-step routing methods to optimize token usage and context relevance.

## Key Takeaways & Formulas
- Use raw.githubusercontent.com URLs to bypass HTML UI wrappers and feed clean markdown directly.
- Method 1 uses sharded bundle files linked via system instructions for knowledge bases under 20 files.
- Method 2 uses an llms.txt index file as a two-step router to scale retrieval across large repositories.
- URL context checks Google's internal web index cache first; append query strings like ?v=2 to force fresh fetches.
- Combine Google Search Grounding with URL context for broad web search plus deep URL reading.

<!-- SEMANTIC_LINKS_START -->
## 🔗 Semantically Related URLs (Inter-URL Links)
- **[miscellaneous] Optimizing Two-Step LLM Routing** (`sim=0.78` · shared: `llm routing`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p24.md)
- **[miscellaneous] Fixing GitHub Actions Workflow Errors** (`sim=0.67`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Fixing%20GitHub%20Actions%20Workflow%20Errors.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md)
- **[core] Preparation Timeline** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md)
- **[core] Mock Scoreboard** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md)
- **[english] Adjectives** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/english/Adjectives.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/english-p1.md)
<!-- SEMANTIC_LINKS_END -->
