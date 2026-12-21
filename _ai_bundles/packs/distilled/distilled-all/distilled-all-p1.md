# Subject Pack: distilled-all (Part 1/12 · Oldest-First)


---
## FILE: `distilled/english/Adjectives.md`
<!-- Q-MAP: #1: Problems Solved -->

# Adjectives (Distilled)

- **Exam/Subj/Topic:** `sbi-po` / `english` / `Adjectives`
- **Updated:** 2026-12-19 | **Engine:** `gemini-4-hydrogen:medium` | **Segments:** 1
- **Source:** `chats/english/Adjectives.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/english/Adjectives.md))
- **Concepts:** degrees of comparison & illogical comparisons, latinate comparatives & absolute adjectives, adjective vs. adverb (copular verbs & -ly adjectives), quantifiers & determiners (few/little, fewer/less, each/every), osascomp order & syntactic placement, compound & nominalized adjectives, participial adjectives (-ing vs. -ed), confused adjective pairs (elder/older, farther/further, later/latter)

## Summary
Comprehensive grammar reference covering six major categories of adjective errors for competitive exams: degrees of comparison, adjective vs. adverb confusion, determiners/quantifiers, syntactic positioning, participial adjectives (-ing vs. -ed), and commonly confused pairs. Key exam traps include illogical comparisons, Latinate -ior adjectives taking 'to', countability rules (few/little, fewer/less), OSASCOMP ordering, and hyphenated singular compound adjectives.

## Key Takeaways & Formulas
- Double comparatives/superlatives (more taller, most smartest) are invalid; use 'the + comparative' for exactly two entities (the taller of the two).
- Exclusive comparisons require 'other' or 'else' (more precious than any other metal); superlatives take 'all' without 'other'.
- Latinate -ior adjectives (senior, junior, superior, inferior, prior, anterior, posterior) and 'preferable' take 'to' instead of 'than' and never take more/most.
- Non-gradable absolute adjectives (unique, perfect, complete, dead, universal) and 'comparatively/relatively + positive degree' cannot take comparative/superlative forms.
- Linking/sensation verbs (look, feel, smell, taste, sound, seem) take predicate adjectives (smells delicious, feel bad), not adverbs; -ly adjectives (friendly, cowardly) require 'in a ... manner' to modify verbs.
- Countability: few/fewer/many for plural countables vs. little/less/much for uncountables; 'less' is used with plural nouns denoting lump-sum time, money, distance, or weight.
- Many a + singular noun + singular verb; a great many + plural noun + plural verb; neither/either for two vs. none/any for three or more.
- Cumulative adjectives follow OSASCOMP (Opinion-Size-Age-Shape-Color-Origin-Material-Purpose) without commas; predicative-only (asleep, afraid, alone) cannot precede nouns.

## Problems Solved
- Climate of A better than B | Compare like with like ('that of B' / B's) | More precious than any metal | Exclusive comparative needs 'other' or 'else' | Senior / preferable than me | Latinate -ior and preferable take 'to', no more/most | Soup smells deliciously / smiled friendly | Sensation verbs take adjectives; -ly adjectives need 'in a ... way' | Less students / less than ten dollars | Fewer for countables; less for uncountables and lump-sum time/money | Many a soldiers were / neither of four | Many a + singular verb; none/any for >2 items | Five-years-old boy / a so good teacher | Hyphenated compound adj stays singular; so + adj + a/an + noun | Boring in lecture / elder than me | -ed for experiencer vs -ing for cause; elder for family without 'than'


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


---
## FILE: `distilled/kb/document-bf3fcd-ch01-rbi-monetary-policy-224-qs-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share (cite… | Q1: Numerical Thresholds, Limits, Ratios & Tenures — 72… | Q2: RBI Initiatives, Portals, CBDC & Strategy Documents… | Q3: Static RBI Structure, Acts, Instruments & Policy… | Q4: Regulatory Actions, Penalties, Licensing &… | Q5: Reports, Surveys, Macro Forecasts & Acronyms — 21 Qs… | Q6: RBI Committees, Panels & Frameworks — 13 Qs (5.8%) | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "NOT / Exclusion" Trap in Frameworks & Lists: | Q2: Old vs. Revised Threshold & Date Traps: | Q3: Entity-Type Cross-Contamination: | Q4: Single-Letter Acronym Isolation: | Q5: Regulator & Ownership Misattribution: | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 1. RBI & Monetary Policy 224 Qs (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

Across 2019–2026, **RBI & Monetary Policy (224 Qs)** averages **28 questions per year**, acting as the foundational pillar of General Awareness across all banking tiers. However, the examiner's thematic focus has evolved significantly:

| Year | Qs (Share) | Q# Range | Dominant Examiner Focus |
| :--- | :---: | :--- | :--- |
| **2019** | 41 (18.3%) | Q184–Q224 | **Committees & Static Basics:** Heavy on RBI panels (Q184–Q189, Q214, Q218–Q219), foundational RBI facts (Q192, Q202–Q204), and early digital roadmaps like Utkarsh, CMS, and CISBI (Q207, Q220–Q221). |
| **2020** | 17 (7.6%) | Q167–Q183 | **Pandemic Operations & Statutory Sections:** 24×7 NEFT batches (Q169), PoS/PPI limits (Q170, Q172, Q174), TLTRO (Q183), RBI dividend (Q182), and RBI Act sections/schedules (Q177, Q181). |
| **2021** | 23 (10.3%) | Q144–Q166 | **Liquidity & Inclusion Limits:** MSF/WMA/CRAR (Q147, Q165–Q166), Resolution 2.0 (Q150), SFB capital & agri-credit limits (Q153–Q155), and ATM/Payment Bank/PIDF rules (Q148, Q151, Q158, Q161). |
| **2022** | 39 (17.4%) | Q105–Q143 | **Penalties, CBDC & Thresholds:** Surge in regulatory penalties/PCA (Q117, Q126, Q129, Q135), CBDC-W & Daksh SupTech (Q128, Q133, Q139), Retail Direct (Q119–Q123), and NBFC/CRILC norms (Q109, Q113, Q125). |
| **2023** | 29 (12.9%) | Q76–Q104 | **Portals, Pilots & Governance:** Launch of UDGAM (Q76, Q80), CBDC retail pilot exclusions (Q82, Q92), Paytm PB/ICICI penalties (Q91, Q99, Q102), and bank governance/ownership (Q93, Q96, Q103). |
| **2024** | 33 (14.7%) | Q43–Q75 | **Deposit Revisions & UPI Limits:** Bulk deposit hike to ₹3 Cr (Q44, Q58), UDGAM/unclaimed rules (Q57, Q62, Q65), UPI Lite/tax limits (Q46–Q47), NBFC/BoB penalties (Q50, Q67), and Green Deposits (Q68, Q75). |
| **2025** | 25 (11.2%) | Q18–Q42 | **AI, New Benchmarks & Portals:** FREE-AI framework & committee (Q21, Q29), PRAVAAH portal (Q18), SORR benchmark (Q28, Q33), IFC/LAB/WMA limits (Q30, Q39, Q42), and FSDC/FEMA/PSS Act (Q26, Q36–Q38). |
| **2026** | 17 (7.6%) | Q1–Q17 | **Return to Core Monetary & Static Mechanics (PO Mains):** LAF Reverse Repo & SDF (Q2, Q15), SLR daily maintenance (Q12), CD maturity (Q13), NDS-OM & e-Kuber (Q3, Q6), UCB PSL 60% (Q5), alongside ULI & ReBIT (Q4, Q9). |

**Key Trend:** Between 2019 and 2022, questions shifted from **committee-chairperson recall** toward **fintech/CBDC launches and penalty circulars**. From 2024 to 2026, PO Mains examiners increasingly blend **current DPI/AI frameworks** (ULI, PRAVAAH, FREE-AI, SORR) with **deep static banking mechanics** (NDS-OM, e-Kuber, SLR maintenance, SDF tenure, CD maturity).

---

## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)

Classifying all 224 questions by primary testing intent reveals six distinct archetypes:

1. **Numerical Thresholds, Limits, Ratios & Tenures — 72 Qs (32.1%)**
   * **Policy & Prudential Ratios:** SLR daily basis/max 40%/18% (Q12, Q55, Q118), CPI target 4% ± 2% (Q70), Bank Rate/hikes (Q85, Q127), NBFC/RRB CRAR 9% (Q116, Q175), SCB CRAR 14.7% (Q166), Leverage Ratio 4%/3.5% (Q224).
   * **Monetary Limits, Capital & Tenures:** CDES ₹65/bag (Q1), DRI ₹20,000 (Q8), 3 free metro ATM txns (Q11), CD 7-day min (Q13), LRS $2,50,000 (Q19, Q54, Q108), IFC NOF ₹300 Cr (Q30), WMA ₹1.5L Cr / ₹1.25L Cr (Q39, Q165), LAB bulk deposit ₹1 Cr (Q42), SCB bulk deposit ₹3 Cr (Q44, Q58), UPI Lite ₹500 & UPI tax ₹5L (Q46–Q47), RBI capital ₹5 Cr (Q52), PSL targets (UCB 60% Q5, SFB 75% Q53), Indo-Nepal ₹50,000/12 txns (Q56), 30-day doc release (Q64), 10-yr unclaimed (Q65), FRSB 0.35% / 7 yrs (Q69, Q100), I-CRR 25/25/50% (Q77), 26% promoter cap (Q96), Non-callable TD ₹1 Cr (Q101), BBPOU ₹25 Cr (Q109), CRILC ₹5 Cr (Q113), Internal Ombudsman ₹5,000 Cr NBFC (Q125), IMPS ₹5L (Q141), ATM interchange ₹17 & ₹10,000 cash-out penalty (Q148, Q158), SFB ₹200 Cr (Q153, Q206), Agri loan ₹1.6L (Q154), NEFT 48 batches (Q169), PPI ₹10,000 & 18–24m KYC (Q172, Q174, Q190), SGB 1g–4kg (Q222).

2. **RBI Initiatives, Portals, CBDC & Strategy Documents — 47 Qs (21.0%)**
   * **Portals & Platforms:** NDS-OM (Q3), ULI (Q4), e-Kuber/DEAF (Q6), PRAVAAH (Q18), Retail Direct (Q34, Q89, Q100, Q119–Q123), UDGAM (Q57, Q62, Q65, Q76, Q80), Daksh (Q128), PIDF (Q98, Q161), PCR (Q162, Q212, Q215), CISBI (Q207), CMS (Q221).
   * **CBDC & Digital Indexes/Visions:** e-Rupee retail/wholesale/rules (Q10, Q24, Q82, Q92, Q133, Q139), DPI base year Mar 2018 & parameters (Q66, Q78), FI-Index (Q81), Harbinger & Sandbox (Q114, Q163), Utkarsh 2022/2.0 (Q93, Q164, Q220), NSFE/NSFI & Payments Vision (Q49, Q51, Q72, Q94, Q156, Q167, Q223).

3. **Static RBI Structure, Acts, Instruments & Policy Mechanics — 37 Qs (16.5%)**
   * **Monetary & Market Tools:** Reverse Repo (Q2), SDF overnight (Q15), MPC (Q105, Q192), CD issuers (Q106), Soiled notes (Q138), MSF (Q147), Bi-monthly policy (Q204, Q209).
   * **Acts, Governance & Subsidiaries:** ReBIT (Q9), PSS Act 2007 (Q26), RBI Board 4-yr tenure (Q31, Q61), FSDC (Q36, Q38), FEMA (Q37), Statutory framework (Q48), Ombudsman/CRPC Chandigarh (Q71, Q142, Q210), D-SIBs (Q79), 4 CICs & 4 AIFIs (Q110, Q115), Sec 2 SCB (Q136), RBI 1935/1949 & Apr-Mar year (Q145, Q149, Q176), Dewas press (Q160), 2nd Schedule & Sec 42 (Q177, Q181), 4 Deputy Governors (Q180, Q202), HFC regulation (Q211, Q216), plus static economy/banking items (Q201, Q203).

4. **Regulatory Actions, Penalties, Licensing & Compliance Circulars — 34 Qs (15.2%)**
   * **Penalties & PCA:** Navi/Asirvad/Arohan/DMI (Q50), BoB ₹5 Cr (Q67), Paytm PB ban & ₹5.4 Cr penalty (Q91, Q99), ICICI ₹12.19 Cr (Q102), Central Bank PCA (Q117), TCPSL ₹2 Cr (Q126), Vakrangee ₹1.76 Cr (Q129), PMC Bank (Q135, Q198), Equitas SFB (Q186).
   * **Licensing & Governance Circulars:** EbixCash AD-II (Q14), Tata Capital CIC-to-ICC (Q43), 2 WTDs on board (Q103), Paytm 2nd Schedule (Q124), Kerala DCB merger (Q196), On-tap payment auth (Q197), SBI repo-linked deposits (Q208).
   * **Operational Circulars:** Guarantee/Co-acceptance (Q20), Counterfeit notes (Q22), Coin themes (Q27), PSL applicability (Q40), Green Deposits (Q68, Q75, Q83), Compliance monitoring (Q74), PCA parameters (Q86), Card tokenization (Q90, Q104), UFCE Directions (Q130), PSL shortfall/RIDF (Q132), CIC Ombudsman (Q134), SRO for PSOs (Q178).

5. **Reports, Surveys, Macro Forecasts & Acronyms — 21 Qs (9.4%)**
   * **Reports & Surveys:** Trend & Progress (Q7, Q63), GDP forecasts (Q16, Q144), Currency & Finance (Q17), IESH 19 cities (Q35, Q88), CAD $11.5B (Q41), KLEMS (Q87), Consumer Confidence (Q95), FSR/GNPA (Q112, Q200), Sectoral credit (Q131), OBICUS (Q140), MPC schedule (Q152), Nowcast (Q157), Residential Asset Price (Q217).
   * **Acronyms & Placeholders:** SORR (Q28), DEAF (Q159), plus course-reference/notification placeholders (Q32, Q73, Q205).

6. **RBI Committees, Panels & Frameworks — 13 Qs (5.8%)**
   * FREE-AI 7 sutras & Pushpak Bhattacharyya (Q21, Q29), MIBOR/SORR Ramanathan Subramanian (Q33), K.V. Kamath (Q59, Q143), VG Kannan (Q184), U.K. Sinha (Q185), T.N. Manoharan (Q187, Q189, Q218), Harsh Vardhan (Q188, Q219), Tapan Ray (Q214).

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Exam Tier | Primary Question Style | Typical Topics & Citations |
| :--- | :--- | :--- |
| **PO Mains** *(IBPS PO, SBI PO, SIB PO)* | **Conceptual mechanics, multi-statement traps, and "NOT/Exclusion" questions.** Tests *why* or *under what condition* a rule applies. | LAF absorption & SDF overnight (Q2, Q15), SLR daily maintenance (Q12), NDS-OM & ULI ownership (Q3–Q4), FREE-AI 7 sutras exclusion (Q21), PSL non-applicability (Q40), I-CRR 25/25/50% release (Q77), CBDC Phase 1 exclusion (Q92), 26% promoter cap & 2 WTDs (Q96, Q103), UFCE date trap (Q130), PSL shortfall exclusion (Q132), Leverage Ratio 4% vs. 3.5% (Q224). |
| **Clerk Mains** *(IBPS Clerk, SBI Clerk, Repco/SIB Clerk)* | **Direct factual recall, exact numbers, acronym letters, and recent penalty/news one-liners.** | SORR 'O' = Overnight (Q28), Pushpak Bhattacharyya (Q29), 1 RDG account (Q34), IESH 19 cities (Q35, Q88), FSDC chair/full form (Q36, Q38), Bulk deposit ₹2 Cr→₹3 Cr (Q44), UPI Lite/tax limits (Q46–Q47), RBI Board 4 yrs (Q61), DPI base Mar 2018 (Q66), BoB ₹5 Cr penalty (Q67), PCA parameters (Q86), KLEMS 'K' = Capital (Q87), 12 lead PSBs (Q107), 4 CICs (Q110), Dewas press (Q160), Sec 42 CRR (Q181). |
| **RRB Mains** *(RRB PO, Scale I/II, Clerk/OA)* | **Foundational static RBI, rural/agri/cooperative norms, and flagship consumer portals.** | ReBIT IT subsidiary (Q9), PSS Act 2007 (Q26), Coin Mudra themes (Q27), UDGAM portal (Q57, Q80), Bulk deposit ₹3 Cr (Q58), D-SIB ICICI (Q79), Soiled notes (Q138), ATM interchange ₹15→₹17 (Q148), Payment Bank ₹2L (Q151), SFB ₹200 Cr (Q153), Agri loan ₹1.6L (Q154), PSL weaker sections (Q155), RRB 9% CRAR (Q175), Apr 1, 1935 (Q176). |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "NOT / Exclusion" Trap in Frameworks & Lists:**
   Examiners routinely take a well-known list (7 sutras, eligible banks, RIDF agencies) and ask which option does *not* belong.
   * *Examples:* FREE-AI 7 sutras exclude *Productivity* (Q21); PSL excludes *Salary Earners' Banks* (Q40); Integrated Ombudsman excludes *Local Area Banks* (Q71); CBDC Phase 1 retail pilot excluded *Axis Bank* (Q92); PSL shortfall funds go to NABARD/SIDBI/NHB, *not* MUDRA Ltd (Q132).
   * *Elimination Rule:* When memorizing any RBI scheme or list, explicitly tag the **1–2 excluded entities** alongside the included ones.

2. **Old vs. Revised Threshold & Date Traps:**
   In statement-based PO Mains questions, examiners embed an *outdated* figure or *wrong effective date* inside an otherwise true statement.
   * *Examples:* UFCE Directions effective date planted as 1st April instead of **1st January 2023** (Q130); Bulk deposit hiked from ₹2 Cr to **₹3 Cr** (Q44, Q58); Non-callable TD hiked from ₹15 lakh to **₹1 Cr** (Q101); ATM interchange ₹15 to **₹17** (Q148); Promoter cap 15% to **26%** (Q96).
   * *Elimination Rule:* Whenever a statement cites a calendar date (1st April vs. 1st Jan) or a round-number cap, treat it as the primary suspect.

3. **Entity-Type Cross-Contamination:**
   Examiners mix up identical rules that have different numbers for SCBs, UCBs, SFBs, and LABs.
   * *Examples:* PSL target is **60%** for UCBs (Q5) vs. **75%** for SFBs (Q53); Bulk deposit is **₹3 Cr** for SCBs (Q44) vs. **₹1 Cr** for LABs (Q42); Leverage Ratio is **4%** for D-SIBs vs. **3.5%** for other banks (Q224).
   * *Elimination Rule:* Never memorize a ratio or deposit limit without its **entity prefix** (SCB / UCB / SFB / LAB / D-SIB).

4. **Single-Letter Acronym Isolation:**
   Instead of asking the full form of an acronym, examiners isolate one letter (often in Clerk Mains).
   * *Examples:* 'O' in SORR = *Overnight* (Q28); 'K' in KLEMS = *Capital* (Q87); 'M' in MPC = *Monetary* (Q105); 'A' in DEAF = *Awareness* (Q159); 'C' in dPCR = *Credit* (Q212); 'P' in PCR = *Public* (Q215).

5. **Regulator & Ownership Misattribution:**
   Examiners test whether a platform/council is owned or chaired by **RBI** versus **NPCI, SEBI, ED, or the Finance Ministry**.
   * *Examples:* NDS-OM and ULI are owned by **RBI** (Q3–Q4); ReBIT is RBI's IT subsidiary (Q9); PSS Act 2007 is regulated by **RBI** (Q26); FSDC is chaired by the **Union Finance Minister**, not the RBI Governor (Q36); FEMA is regulated by **RBI** but investigated by **ED** (Q37).

---

## 5. High-Yield Revision Checklist

- **Monetary Policy & Liquidity Mechanics:**
  - LAF tools: Reverse Repo (absorbs liquidity, Q2), SDF (overnight parking without collateral, Q15), MSF (overnight liquidity, Q147), Bank Rate (Q85, Q127).
  - Reserve Ratios: CRR under Sec 42 of RBI Act (Q181); SLR maintained on a **daily basis** (Q12) with 40% statutory ceiling (Q55); MPC inflation target **4% ± 2%** (Q70) chaired by RBI Governor (Q192).
- **Critical Thresholds, PSL & Licensing:**
  - PSL: UCB **60%** (Q5), SFB **75%** (Q53), weaker sections (Q155), Salary Earners' Bank excluded (Q40), RIDF/shortfall excludes MUDRA (Q132).
  - Deposits & Money Market: Bulk deposit **₹3 Cr** (SCB, Q44) / **₹1 Cr** (LAB, Q42); Non-callable TD **₹1 Cr** (Q101); CD min maturity **7 days** (Q13); SFB on-tap capital **₹200 Cr** (Q153); IFC NOF **₹300 Cr** (Q30); BBPOU net worth **₹25 Cr** (Q109).
  - Remittance & Retail Limits: LRS **$2,50,000/FY** for resident individuals (Q19, Q54); Indo-Nepal **₹50,000** / 12 txns (Q56); UPI Lite **₹500** (Q46); UPI tax **₹5 lakh** (Q47); IMPS **₹5 lakh** (Q141); Free metro other-bank ATM txns **3/month** (Q11); Agri collateral-free **₹1.6 lakh** (Q154).
- **RBI Portals, DPI & Digital Currency:**
  - **PRAVAAH** (authorisations, Q18), **ULI** (frictionless credit DPI, Q4), **NDS-OM** (G-Sec trading, Q3), **e-Kuber** (DEAF transfers, Q6), **UDGAM** (unclaimed deposits >10 yrs, Q57, Q65), **Retail Direct** (1 RDG account, FRSB 7 yrs / +0.35% over NSC, Q34, Q69, Q100), **Daksh** (SupTech, Q128), **PIDF** (Tier 3–6, extended to 2025, Q98, Q161).
  - **CBDC (e-Rupee):** No minimum balance (Q24), wholesale segment for secondary G-Sec trade (Q133), DPI base year **March 2018** (Q66).
- **Governance, Acts, Committees & Surveys:**
  - RBI Act 1934 (2nd Schedule Q124, Q177; paid-up capital ₹5 Cr Q52; 4 Deputy Governors Q180; Board tenure 4 yrs Q61); Subsidiaries (**ReBIT** Q9); **FSDC** (Finance Minister Q36); **FEMA** (RBI/ED Q37); Integrated Ombudsman excludes LABs (Q71), CRPC at **Chandigarh** (Q142).
  - Key Panels & Surveys: **FREE-AI** (Pushpak Bhattacharyya, 7 sutras, Q21, Q29); **SORR/MIBOR** (Ramanathan Subramanian, Q28, Q33); **IESH** across **19 cities** (Q35, Q88); **OBICUS** (Q140); **KLEMS** (Q87); Annual reports (*Trend & Progress*, *Currency & Finance*, Q7, Q17).
- **Penalties, Currency & Supervision:**
  - PCA parameters: Capital, Asset Quality, Leverage (not customer service, Q86); CDES coin distribution **₹65/bag** (Q1); Recent major enforcement actions (Paytm PB Q91/Q99, ICICI Q102, BoB Q67, NBFCs Q50).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-07 | **Engine:** `gemini-4-hydrogen:medium`
