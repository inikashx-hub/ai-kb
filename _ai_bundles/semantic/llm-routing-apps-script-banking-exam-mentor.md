# Semantic Cluster: Llm Routing / Apps Script / Banking Exam Mentor
> Cross-Folder Subjects: miscellaneous | Docs: 2
> Core Concepts: llm routing, apps script, banking exam mentor, github actions, rag scaling, sbi po 2027, telemetry tracking, context window
> Cluster URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/llm-routing-apps-script-banking-exam-mentor.md

## [miscellaneous] Optimizing Two-Step LLM Routing
- **Summary:** Explored optimization strategies for a two-step LLM routing system, focusing on storage limits, RAG scaling, and build efficiencies. Outlined upgrades for migrating state from ScriptProperties to Drive JSON, organizing KB indices, and implementing an automated Banking Exam Mentor telemetry tracker for SBI PO 2027.
  - ScriptProperties has a hard 500 KB limit, requiring migration of chat state to a Drive JSON file (_sync_state.json).
  - A 2-level index (llms.txt -> llms-<topic>.txt) prevents URL context truncation past 35-40 KB.
  - Set up core memory files (`core/Mentor Profile.md`, `core/Weak Areas & Mistake Radar.md`) for instant context injection.
  - Daily Routine: Use GitHub Pages UI to copy core/recent prompts, log mock scorecards, and review weak areas.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p24.md)

## [miscellaneous] Optimizing Two-Step LLM Routing
- **Summary:** This chat explores architectures for implementing Retrieval-Augmented Generation (RAG) inside Google AI Studio without external vector databases, using GitHub and URL contexts. It compares sharded bundles and llms.txt two-step routing methods to optimize token usage and context relevance.
  - Use raw.githubusercontent.com URLs to bypass HTML UI wrappers and feed clean markdown directly.
  - Method 1 uses sharded bundle files linked via system instructions for knowledge bases under 20 files.
  - Method 2 uses an llms.txt index file as a two-step router to scale retrieval across large repositories.
  - URL context checks Google's internal web index cache first; append query strings like ?v=2 to force fresh fetches.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md)
