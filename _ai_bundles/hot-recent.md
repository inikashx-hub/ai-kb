# Tier 1: Recent Distilled Summaries + Activity Digest (Last 14 Days)
Covers 6 recently updated file(s) with distilled takeaways and direct Pack/Cold links.

## Recent Activity Digest

- **Optimizing Two-Step LLM Routing** (`chats/miscellaneous/Optimizing Two-Step LLM Routing.md`, 359.5 KB, Updated: 2026-11-30)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p24.md .. (12 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-miscellaneous-part1.aeb6c088.md .. (12 bundles)
  - Prompts: Read every URL above via URL context and answer my question with exact FILE citations. Wait, I will give anoth... | Read every URL above via URL context and answer my question with exact FILE citations. Is there any upgrade le...
- **Knowledge Base** (`chats/README.md`, 0.0 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p23.md
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.6c486f80.md
  - Sections: Knowledge Base
- **Adjectives** (`chats/english/Adjectives.md`, 16.6 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/english-p1.md
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-english.decac743.md
  - Prompts: Comprehensive analysis of the common errors in using adjectives
- **Fixing GitHub Actions Workflow Errors** (`chats/Fixing GitHub Actions Workflow Errors.md`, 289.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md .. (18 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part1.7c7bb0c6.md .. (9 bundles)
  - Prompts: I needed GitHub to run the jobs that are sent by Google apps script to convert and save Google AI Studio chats... | But, all the re-runs are failed
- **Banking & Insurance General Awareness Compendium** (`chats/document.md`, 692.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md .. (59 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.6c486f80.md .. (29 bundles)
  - Sections: Banking & Insurance General Awareness Compendium, 1. RBI & Monetary Policy (224), 02. Banking & Financial Awareness (642), 3. Indian Economy & Union Budget (156)
- **Optimizing Two-Step LLM Routing** (`chats/Optimizing Two-Step LLM Routing.md`, 447.5 KB, Updated: 2026-11-27)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md .. (28 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part10.e1dd5912.md .. (14 bundles)
  - Prompts: Thinking of ways to get RAG like functionality in normal Google AI Studio instead of using API with the help o... | Compare method 1 and 2

## Recent Distilled & Compact Notes (Full Inline)


---
## FILE: `distilled/README.md`

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base


---
## FILE: `distilled/english/Adjectives.md`

# Adjectives (Distilled)

- **Subject:** `english` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.5-flash-lite`
- **Source:** `chats/english/Adjectives.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/english/Adjectives.md))
- **Concepts:** adjectives, comparatives, superlatives, syntax, morphology, quantifiers, participles, grammar

## Summary
This chat analyzes common grammatical errors in English adjective usage, focusing on syntax, morphology, and semantics. It details rules regarding degrees of comparison, participial adjectives, quantifiers, and prepositional collocations to improve formal writing.

## Key Takeaways & Formulas
- Never combine -er/-est endings with more/most (double comparatives).
- Use comparative for 2 items and superlative for 3 or more.
- Adjectives modify nouns/pronouns; adverbs modify verbs, adjectives, and other adverbs.
- Latin comparatives ending in -ior (e.g., senior, inferior) take 'to' instead of 'than'.
- Compound adjectives before a noun require hyphens, but never hyphenate after -ly adverbs.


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


---
## FILE: `distilled/miscellaneous/Optimizing Two-Step LLM Routing.md`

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
