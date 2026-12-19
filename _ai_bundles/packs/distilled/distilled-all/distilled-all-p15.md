# Subject Pack: distilled-all (Part 15/15 · Oldest-First)


---
## FILE: `distilled/kb/document-bf3fcd-patterns-master.md`

# Examiner Pattern Index: document (18/18 Chapters Ready)

- **1. RBI & Monetary Policy 224 Qs:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch01-rbi-monetary-policy-224-qs-pattern.md
- **2. Banking & Financial Awareness:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch02-banking-financial-awareness-pattern.md
- **3. Indian Economy & Union Budget:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch03-indian-economy-union-budget-pattern.md
- **4. Government Schemes & Initiatives:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch04-government-schemes-in-2cc6f0-pattern.md
- **5. Appointments & Resignations:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch05-appointments-resignations-pattern.md
- **6. Awards & Honours:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch06-awards-honours-pattern.md
- **7. Summits, Conferences & Events:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch07-summits-conferences-events-pattern.md
- **8. Reports, Indices & Rankings:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch08-reports-indices-rankings-pattern.md
- **9. MoUs, Partnerships & Acquisitions:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch09-mous-partnerships-acq-a13df2-pattern.md
- **10. Science, Technology & Defence:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch10-science-technology-defence-pattern.md
- **11. Sports & Championships:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch11-sports-championships-pattern.md
- **12. Books, Authors & Obituaries:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch12-books-authors-obituaries-pattern.md
- **13. Important Days & Themes:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch13-important-days-themes-pattern.md
- **14. International Organisations & HQ:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch14-international-organis-154fd8-pattern.md
- **15. Indian Polity & Constitution:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch15-indian-polity-constitution-pattern.md
- **16. Geography, National Parks & Ramsar:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch16-geography-national-pa-e9cc71-pattern.md
- **17. Art, Culture & Heritage:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch17-art-culture-heritage-pattern.md
- **18. Countries, Capitals & General Static GK:** https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/kb/document-bf3fcd-ch18-countries-capitals-ge-30ab33-pattern.md


---
## FILE: `distilled/MCP%20Scaling%20&%20Plug-and-Play%20Connectors%20%28arXiv%202025-2026%29.md`
<!-- Q-MAP: Q1: Standardized Discovery & Auth (`server.json` + OAuth… | Q2: Coarse-to-Fine Hierarchical Routing (`MCP-Zero` +… | Q3: Two-Phase Lazy Schema Loading (`Tool Attention`)… | Q4: Backward Prerequisite Resolution (`ToolDerive` /… | #5: Extracted arXiv Papers (Through December 16, 2026) | Q1: Zero-Complexity Plug-and-Play Ingestion… | Q2: 2-Stage Coarse-to-Fine Hierarchical Routing… | Q3: Two-Phase Lazy Schema Loading (`Tool Attention`… | Q4: Backward Prerequisite Matching (`ToolDerive`… -->

# MCP Scaling & Plug-and-Play Connectors — arXiv 2025–2026 Synthesis (Distilled)

> **Updated:** 2026-12-16 | **Scope:** Plug-and-Play Thousands of MCP Connectors (Claude Duet Pattern) Without UI or Context Complexity | **Engine:** `gemini-4-hydrogen`

---

## TL;DR
To support **thousands of plug-and-play MCP connectors** cleanly (matching Claude Duet's zero-config connector experience without exposing extra knobs or blowing context budgets), combine four verified 2025–2026 research breakthroughs:
1. **Standardized Discovery & Auth (`server.json` + OAuth 2.1 CIMD/DCR + Stateless-First Negotiation):** Official MCP Registry (`registry.modelcontextprotocol.io/v0/servers`) + OAuth Client ID Metadata Documents (`/.well-known/oauth-client.json`, eliminating DCR credential sprawl) + `2026-07-28` stateless-first with automatic `2025-03-26` `initialize` fallback (`arXiv:2611.41880`).
2. **Coarse-to-Fine Hierarchical Routing (`MCP-Zero` + `MCPacific`):** Rank connector/server capability summaries first, then rank tools only inside the top matching servers across hierarchical capability taxonomies (`arXiv:2506.01056`, `arXiv:2610.05319`).
3. **Two-Phase Lazy Schema Loading (`Tool Attention`):** Keep context compact (~95% token reduction, eliminating the 10k–60k "MCP/Tools Tax") by gating tools with Intent-Schema Overlap (ISO) + `discover_mcp_tools` stubs before hydrating full JSON schemas on demand (`arXiv:2604.21816`).
4. **Backward Prerequisite Resolution (`ToolDerive` / EGCA):** Automatically retrieve prerequisite read/list producer tools whenever unmet parameter IDs (e.g., `channel`, `repo`, `page_id`, `issue_id`, `database_id`) appear in user intent or execution stalls (`arXiv:2612.22756`).

---

## Extracted arXiv Papers (Through December 16, 2026)

| arXiv ID | Date | Title & Authors | Core Finding & Architecture Takeaway |
| :--- | :--- | :--- | :--- |
| **`2612.22756`** | Dec 2026 | *Active Tool Discovery and Retrieval for LLM Agents: From Relevance to Execution* (Asadolahi, Farhadi, Zamanifar, BaniRostam, Talebi) | Introduces **ToolDerive** & Execution-Grounded Capability Acquisition (EGCA). Identifies the **Prerequisite Exposure–Selection Gap** (LLMs select on-frontier prerequisite tools <=20% of the time if left to free discretion). Solves it by reasoning backward from unmet parameter requirements to retrieve missing producer tools without static precompiled graphs (**70.7%** on PlanBench-XL vs **13.3%** MCP-Zero; **79.7%** on MCP-Atlas). |
| **`2611.41880`** | Nov 2026 | *Remote MCP Endpoints After the Stateless Revision: Compatibility and Protocol-Era Transitions* (Wang, Zhu, Chen, Wang) | Audits 1,000 Official MCP Registry servers post-`2026-07-28` stateless revision. Proves production clients must probe **stateless-first** while keeping silent automatic fallback to `2025-03-26` stateful `initialize` + `Mcp-Session-Id` lifecycle during ecosystem transition. |
| **`2610.05319`** | Oct 2026 | *Understanding the Hierarchical Structure and Functional Landscape of the Model Context Protocol Ecosystem* (Tang, Chen, Xiao) | Introduces **MCPacific**: maps >1M tool specs across 17 marketplaces into a hierarchical server-category + functional capability taxonomy (~85% non-developer utilities). Demonstrates coarse-to-fine category taxonomy navigation outperforms flat tool catalogs. |
| **`2604.21816`** | Apr 2026 | *Tool Attention Is All You Need: Dynamic Tool Gating and Lazy Schema Loading for Eliminating the MCP/Tools Tax in Scalable Agentic Workflows* (Sadani, Kumar) | Quantifies the 10k–60k token "MCP/Tools Tax". Solves it via **Intent-Schema Overlap (ISO)** scoring + **two-phase lazy schema loading** (compact signature declarations first, full JSON parameter schemas hydrated on demand), cutting token bloat by **~95%**. |
| **`2601.08276`** | Jan 2026 | *ToolACE-MCP / ACE-Router: Generalizing History-Aware Routing from MCP Tools to the Agent Web* (Yao et al.) | Models multi-turn tool-transition priors over large candidate graphs, feeding lightweight history-aware routing signals into Top-K selection. |
| **`2508.07575`** | Aug 2025 | *MCPToolBench++: A Large Scale AI Agent Model Context Protocol MCP Tool Use Benchmark* | Evaluates multi-domain agent orchestration across **4,000+ MCP servers** in 40+ functional categories, validating hierarchical retrieval over naive tool dumps. |
| **`2506.01056`** | Jun 2025 | *MCP-Zero: Active Tool Discovery for Autonomous LLM Agents* | Replaces static upfront schema dumps with agent-initiated active discovery (`discover_mcp_tools`) + **server-then-tool hierarchical vector/BM25 retrieval** across ~3,000 tools / 308 servers. |
| **`2505.06416`** | May 2025 | *ScaleMCP: Dynamic and Auto-Synchronizing Model Context Protocol Tools for LLM Agents* | Keeps an auto-synchronizing MCP catalog index (tool-description-weighted embeddings + CRUD sync hooks) so connectors added at runtime are immediately routable without restarting runs. |
| **`2505.03275`** | May 2025 | *RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation* | First empirical proof that injecting all MCP schemas degrades selection accuracy; retrieval-before-injection preserves accuracy while bounding per-turn prompt size. |

---

## Key Concepts, Rules & Architectural Decisions

1. **Zero-Complexity Plug-and-Play Ingestion (`server.json` + CIMD):**
   * **Official MCP Registry Adapter:** Parse standard `server.json` manifests (`name`, `title`, `description`, `version`, `remotes[]` for `streamable-http`/`sse`, and `packages[]` for `npm`/`pypi`/`oci` mapped cleanly to `npx -y`, `uvx`, `docker`). All parsed endpoints pass strict SSRF checks (`https://`, no private/metadata hosts) and command allowlists.
   * **Auth Simplicity:** Prefer OAuth 2.1 CIMD (`client_id = https://<app>/.well-known/oauth-client.json`, RFC 9728 protected-resource discovery, RFC 8414/OIDC metadata, PKCE S256) with automatic RFC 7591 DCR fallback, static Bearer token drawer when auth is manual, or 1-click connect for public/tokenless Streamable HTTP MCP endpoints.
2. **2-Stage Coarse-to-Fine Hierarchical Routing (`MCP-Zero` + `MCPacific`):**
   * **Never do an $O(N \cdot M)$ flat scan or pair explosion across 1,000+ connectors:**
     * *Stage 1 (Connector Selection):* Score each connector's compact capability card (`name + description + category + aggregated tool keywords`, optionally weighted by `queryVector` & transition priors) and prune candidate expansion to the top $K_s$ connectors (e.g., top 12–24 when total enabled connectors exceed ~24, always retaining `builtIn` and pinned connectors).
     * *Stage 2 (Fine Tool Ranking + Dedupe):* Rank tools only within those top connectors using Hybrid BM25 + Cosine + Transition Priors + ISO (`paramsText` overlap), capped at `MCP_MAX_TOOLS_PER_TURN` (<=16).
   * **Safe Ecosystem Overlap Detection:** Replace unbounded $O(T^2)$ pairwise comparison in ecosystem audits with inverted signature/verb bucketing so even 5,000+ tools across 1,000 connectors analyze in milliseconds.
3. **Two-Phase Lazy Schema Loading (`Tool Attention`, `2604.21816`):**
   * Always expose `discover_mcp_tools` when pruned tools exist (`prunedCount > 0`).
   * Support `lazySchemas` / `compactSignature` mode: primary Top-K tools include full parameter schemas (needed for reliable calling), while exploratory secondary tools or deferred stubs can omit heavy nested property descriptions (~75–95% token reduction) until activated mid-turn via `discover_mcp_tools`.
4. **Backward Prerequisite Matching (`ToolDerive`, `2612.22756`):**
   * Detect unmet entity identifiers or missing parameter targets in the intent/stall context (e.g., `channel`, `repo`, `owner`, `page_id`, `database_id`, `issue_id`, `team_id`, `user_id`, `project_id`, `table`, `file_id`, `branch`) and automatically boost read/list/search producer tools (`list_*`, `search_*`, `get_*`, `find_*`) matching those nouns on the same or matching connector.

---

## Gotchas & Pitfalls
* **Do Not Expose Complexity in UI:** Users want Duet-like **Search -> Category -> 1-Click Connect** across curated OAuth + Marketplace + Live Official MCP Registry—not routing hyperparameter sliders or raw `server.json` boilerplate. Keep advanced diagnostics inside the existing inspector drawer.
* **Keep Well-Known OIDC Order Compliant:** For path-scoped OAuth issuers like `https://auth.example.com/tenant/a`, try `/.well-known/oauth-authorization-server/tenant/a`, `/.well-known/openid-configuration/tenant/a`, and `<issuer>/.well-known/openid-configuration` (OIDC Discovery Section 4), blocking SSRF/private hosts at every discovery hop.
* **Resilient Offline/Hermetic Registry Fetch:** Live calls to `https://registry.modelcontextprotocol.io/v0/servers` must use short timeouts (~3.5s), safe caching, and seamless fallback to the built-in normalized catalog so tests and air-gapped workspaces never stall.
