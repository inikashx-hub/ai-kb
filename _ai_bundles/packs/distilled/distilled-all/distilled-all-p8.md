# Subject Pack: distilled-all (Part 8/13 · Oldest-First)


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
## FILE: `distilled/kb/document-bf3fcd-ch05-appointments-resignations-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share (cite… | Q1: Direct Post-to-Person Recall — 86 Qs (61.9%) | Q2: Reverse / Attribution / Previous-Role Mapping — 25… | Q3: Numeric, Ordinal, Date & "First-Ever" Milestones —… | Q4: Multi-Entity / Match-the-Following / Odd-One-Out — 6… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "Previous Designation" Trap (PO Mains Favorite): | Q2: Cabinet vs. Minister of State (MoS) Confusion: | Q3: Ordinal Rank & Tenure Precision: | Q4: "First Woman / First-Ever" Overlap: | Q5: Corporate Role Swaps (Chair vs. MD & CEO vs. Founder): | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 5. Appointments & Resignations (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

This chapter comprises **139 questions** across 2019–2026, making Appointments & Resignations one of the highest-frequency pillars of Banking & Insurance General Awareness. However, the **volume and depth** of questions have shifted significantly over time:

| Year | Question Count | Share (%) | Dominant Thematic & Structural Shift |
| :--- | :---: | :---: | :--- |
| **2019** | 63 | 45.3% | **Post-Election Cabinet & First-Ever Surge:** Driven by the 2019 Lok Sabha reshuffle (Union Ministers, CMs, Governors, Ladakh's 1st LG) and landmark "firsts" (1st Lokpal, 1st BCCI Ombudsman, 1st woman INSA/JMI/ICC officials). |
| **2020** | 11 | 7.9% | **Pandemic Governance & Bank/Committee Heads:** Shift toward TRAI, NIPFP, National Medical Commission (Q74), RBI Internal Working Group (Q76), and bank liquidator/CEO roles (Q66, Q68, Q75). |
| **2021** | 11 | 7.9% | **Health, Statistics & Corporate/Aviation Static:** Focus on NHA (Q55), EAC-PM (Q61), CSI (Q62), SAIL's 1st woman chair (Q65), and corporate-founder links (HCL Q58, Akasa Q59). |
| **2022** | 24 | 17.3% | **Global Churn, G20 & Diplomatic/Defence:** Surge in international leadership (57th UK PM Q35, 23rd Pakistan PM Q40, ILO DG Q49), G20 Sherpa (Q32), Foreign/Ukraine Envoys (Q43–Q44), and Tech CEOs (Q51–Q54). |
| **2023** | 9 | 6.5% | **Indian-Origin Global CEOs & G20/B20:** Concentrated on Indian-origin tech/finance leaders (Q25–Q26), G20/B20 chairs (Q27, Q30), and bank/trust boards (Q22, Q28, Q29). |
| **2024** | 5 | 3.6% | **Low Volume, High Depth:** Fewer direct questions; shift to **previous-role mapping** (Partha Pratim Sengupta's prior bank Q17, Arvind Panagariya's NITI Aayog role Q21) and global events (Pavel Durov Q19, Nita Ambani IOC Q18). |
| **2025** | 11 | 7.9% | **Post-2024 Cabinet, MoS & Regulatory/Fintech:** Covers new Union/MoS portfolios (Q9, Q13), VP's former Governor state (Q6), Fintech committee (Q16), CCI (Q8), DGCA (Q10), and WIPO (Q7). |
| **2026** | 5 | 3.6% | **Financial Institutions & Core Cabinet:** Sharp focus on NABARD (Q1), LIC MD & CEO (Q4), World Bank ED (Q5), MNRE (Q3), and Brand Ambassadors (Q2). |

**Key Trend:** Between 2019 and 2026, examiners moved away from bulk, surface-level Cabinet/Governor lists toward **fewer, higher-value questions** that test **prior designations, international financial/regulatory bodies, and Ministry of State (MoS) portfolios**.

---

## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)

Every question in this chapter falls into one of four distinct structural archetypes:

### 1. Direct Post-to-Person Recall — **86 Qs (61.9%)**
* **Pattern:** *"Who is the current/newly appointed [Post/Organization]?"*
* **Coverage:**
  * **Union Cabinet & Political:** Q3 (MNRE), Q9 (Rural Dev), Q13 (MoS Jal Shakti), Q14 (Odisha CM), Q80–Q82, Q85–Q87, Q92, Q97, Q104, Q107, Q116, Q120, Q123.
  * **Banking, Insurance & Regulatory:** Q1 (NABARD), Q4 (LIC MD & CEO), Q8 (CCI), Q16 (IMICF), Q22 (HDFC Bank), Q63 (ICICI), Q68 (HDFC), Q69 (TRAI), Q75 (BoB), Q76 (RBI IWG), Q99 (IBA), Q100 (HDFC Chair), Q105 (SEBI), Q115 (FSDC), Q118 (LIC), Q135 (NHB), Q136 (Yes Bank).
  * **Constitutional, Statutory, Defence & Diplomatic:** Q10 (DGCA), Q15 (AIIA), Q20 (Census Commissioner), Q27 (G20 Sherpa), Q28 (PM CARES), Q30 (B20), Q36 (IN-SPACe), Q37 (Delimitation Comm.), Q42/Q112/Q139 (CEA), Q43 (Foreign Secy), Q44 (Ukraine Envoy), Q61 (EAC-PM), Q62 (CSI), Q70 (Finance Standing Comm.), Q72 (NIPFP), Q91/Q93 (NSA), Q94/Q137 (Navy Chief), Q109/Q121 (NGT), Q122 (CIC).
  * **International & Corporate:** Q5 (World Bank ED), Q7 (WIPO), Q18 (IOC), Q24 (Vedanta), Q45 (Jio), Q46 (Infosys), Q47 (Zomato), Q49 (ILO), Q56 (Twitter), Q57 (SpaceX), Q71 (Japan PM), Q73 (MakeMyTrip), Q78 (Mongolia), Q79 (World Bank CFO), Q83 (UK PM), Q98 (UN Women), Q110/Q131 (World Bank Pres.), Q119 (Truecaller), Q127 (Malaysia PM), Q133 (Japan Emperor).

### 2. Reverse / Attribution / Previous-Role Mapping — **25 Qs (18.0%)**
* **Pattern:** The person's name is given in the stem; the candidate must identify their **country, state, organization, sport, constituency, or previous role/predecessor**.
* **Sub-types & Q#s:**
  * **Previous Role / Predecessor:** Q6 (C.P. Radhakrishnan — former Governor of Maharashtra), Q17 (Partha Pratim Sengupta — former MD & CEO of IOB), Q21 (Arvind Panagariya — former Vice Chairman NITI Aayog), Q26 (Ajay Banga — former CEO of Mastercard), Q34 (Ruchir Sharma — resigned from Morgan Stanley), Q55 (R S Sharma — succeeded Indu Bhushan), Q102 (Karnam Sekar — former MD & CEO of Dena Bank).
  * **Country / State / Constituency Mapping:** Q12 (Mark Carney — Canada), Q23 (Doraiswami — UK), Q67 (Hemant Soren — Jharkhand), Q77 (Arif Mohammad Khan — Kerala), Q124 (Lalji Tandon — MP), Q126 (Edgar Lungu — Zambia), Q128 (Ram Vilas Paswan — Bihar constituency), Q129 (Jagdeep Dhankhar — West Bengal).
  * **Organization / Sport / Company Link:** Q11 (Bahadur Singh Sagoo — Shot Put), Q19 (Pavel Durov — Telegram), Q32 (Amitabh Kant — G20 Sherpa), Q38 (Sanjiv Mehta — FICCI), Q58 (Shiv Nadar — HCL), Q59 (Rakesh Jhunjhunwala — Akasa), Q64 (Narinder Batra — FIH), Q66 (Vijay Kumar Iyer — Aditya Birla Idea Payments Bank), Q111 (Vikramjit Singh Sahney — ICC-India), Q134 (Anshula Kant — World Bank).

### 3. Numeric, Ordinal, Date & "First-Ever" Milestones — **22 Qs (15.8%)**
* **Pattern:** Explicitly tests rank/edition numbers, tenure length, exact dates, or "First Woman / First-Ever" tags.
* **Exact Q#s:**
  * **Exact Number / Tenure / Date:** Q29 (R Gandhi Yes Bank tenure — 3 years), Q33 (Shinzo Abe 1st PM date — 26 Sep 2006), Q35 (Rishi Sunak — 57th UK PM), Q60 (N Rangaswamy — 4th time CM).
  * **Ordinal Rank in Stem:** Q39 (29th Army Chief), Q40 (23rd Pakistan PM), Q41 (22nd Delhi LG), Q101 (47th CJI), Q113 (23rd CEC).
  * **"First-Ever" / "First Woman" / "Youngest":** Q31 (1st woman SEBI Chair), Q48 (1st woman combat aviator), Q65 (1st woman SAIL Chair), Q74 (1st NMC Chair), Q84 (1st woman INSA head), Q89 (1st BCCI Ombudsman), Q95 (1st Lokpal), Q106 (1st woman ICC match referee), Q108 & Q114 (1st lady VC JMI), Q125 (1st LG Ladakh), Q130 (Myntra's 1st brand ambassadors), Q138 (youngest RBI Deputy Governor).

### 4. Multi-Entity / Match-the-Following / Odd-One-Out — **6 Qs (4.3%)**
* **Pattern:** Tests 3–4 appointments simultaneously within a single question frame.
* **Exact Q#s:** Q25 (multi-select Indian-origin global CEOs — IBPS RRB Scale 1 2023), Q51–Q54 (4-part Match-the-Following Companies & CEOs — SBI PO Mains 2022), Q96 ("Which option is wrong?" Cabinet Ministers — LIC ADO Mains 2019).

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Parameter | PO Mains (SBI PO, IBPS PO, RBI Gr B, NABARD, NIACL AO) | Clerk Mains (SBI Clerk, IBPS Clerk, RBI Asst, ESIC, EPFO) | RRB (RRB PO/Scale 1 & RRB Clerk/OA Mains) |
| :--- | :--- | :--- | :--- |
| **Cognitive Depth** | **High:** Tests **previous roles** (Q17, Q102), **former governorships** (Q6), **committees** (Q16, Q103), **minister constituencies** (Q128), and **Match/Multi-select** (Q51–Q54). | **Moderate / Direct:** Heavy on one-liner current appointments, **exact numbers/tenures/dates** (Q29, Q33, Q60), and **corporate founders** (Q58, Q59, Q73). | **Targeted / Practical:** Mix of direct recall and **multi-option/reverse** items (Q25 Indian-origin CEOs, Q39 29th Army Chief, Q48 1st woman aviator). |
| **Preferred Domains** | **Global Financial Orgs** (World Bank ED Q5, WB CFO Q79), **Insurance/Banking** (LIC Q4, IOB Q17), **Cabinet & Commissions** (MNRE Q3, Delimitation Q37, B20 Q30). | **MoS & State CMs** (MoS Jal Shakti Q13, Odisha CM Q14), **Sports/Health/Stats** (AFI sport Q11, DGCA Q10, AIIA Q15, CSI Q62, NHA Q55), **Private Bank CEOs** (Q63, Q68). | **Rural/Agri & Regulatory** (NABARD Q1, Rural Dev Q9, CCI Q8), **Diplomacy & Defence** (UK Envoy Q23, Ukraine Envoy Q44, Foreign Secy Q43, Army Chief Q39), **WIPO/Tech** (Q7, Q45–Q47). |
| **2024–2026 Focus** | SBI PO 2026 (Q3–Q5), SBI PO 2024–25 (Q16), IBPS PO 2025 (Q6), IBPS PO 2024 (Q17–Q19). | SBI Clerk 2025 (Q10–Q15), SBI Clerk 2023–24 (Q21), RRB Clerk 2024 (Q20). | RRB Clerk 2025–26 (Q1–Q2), RRB PO 2025 (Q7–Q9). |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "Previous Designation" Trap (PO Mains Favorite):**
   * Examiners increasingly name the *newly appointed* head in the question and ask for their **immediate prior post**—e.g., C.P. Radhakrishnan's former state as Governor (Q6), Partha Pratim Sengupta's former bank (Q17), Arvind Panagariya's former NITI Aayog role (Q21), Ajay Banga's former company (Q26), and Karnam Sekar's former bank (Q102).
   * *Rule:* Never memorize a high-profile appointment in isolation; always log **"From Where → To Where"**.
2. **Cabinet vs. Minister of State (MoS) Confusion:**
   * While Cabinet Ministers are standard (Q3, Q9), Clerk Mains now probes **Ministers of State (MoS)**—e.g., MoS for Jal Shakti (Q13: Raj Bhushan Choudhary & V. Somanna)—and **Minister Constituencies** (Q128).
   * *Rule:* Check whether the question specifies *Cabinet* or *MoS* before eliminating options.
3. **Ordinal Rank & Tenure Precision:**
   * Questions like Q29 (3 years), Q35 (57th UK PM), Q39 (29th Army Chief), Q40 (23rd Pakistan PM), Q41 (22nd Delhi LG), Q60 (4th time CM), Q101 (47th CJI), and Q113 (23rd CEC) punish vague familiarity.
   * *Rule:* Pair every constitutional/global head with their **exact ordinal number** and **standard tenure** (3 vs. 5 years).
4. **"First Woman / First-Ever" Overlap:**
   * Examiners repeatedly test "Firsts" across years (Q31, Q48, Q65, Q74, Q84, Q89, Q95, Q106, Q108/Q114, Q125).
   * *Rule:* Maintain a dedicated "First-Ever" micro-list; if an option is a male incumbent or a second-term appointee, eliminate immediately.
5. **Corporate Role Swaps (Chair vs. MD & CEO vs. Founder):**
   * Questions distinguish between **Chairman** (Q24 Vedanta, Q45 Jio, Q100 HDFC Bank) and **MD & CEO** (Q4 LIC, Q22 HDFC Bank, Q46 Infosys, Q63 ICICI, Q75 BoB), as well as **Founders** (Q19 Telegram, Q47 Zomato, Q73 MakeMyTrip).
   * *Rule:* Verify the exact corporate title—especially in Banking (PSB/Private Bank Chairman vs. MD & CEO) and Tech.

---

## 5. High-Yield Revision Checklist

Use this prioritized checklist for final revision before Mains:

- [ ] **Union Council of Ministers:** All Cabinet Ministers (especially newly reshuffled portfolios like MNRE Q3, Rural Dev Q9) + key **MoS** (Q13) + **Chief Ministers & Governors** (especially recently changed states/UTs and former states of newly elevated leaders like VP Q6).
- [ ] **Financial & Regulatory Chiefs:** RBI (Governor & Dy Governors), SEBI, NABARD (Q1), LIC (Q4), CCI (Q8), TRAI, PFRDA, IRDAI, and **MD & CEOs of major Public/Private Banks** (with their **previous bank**, Q17).
- [ ] **Constitutional, Judicial & Statutory Heads:** CJI (with ordinal #, Q101), CEC (with ordinal #), Lokpal, NGT, CIC, CEA, Foreign Secretary, Census Commissioner (Q20), Finance Commission Chair (with prior role, Q21), and **1st-ever appointees** in any statutory/defence body.
- [ ] **Committees & Commissions:** Recent GoI/RBI/SEBI committees (e.g., IMICF Fintech Committee Q16, Delimitation Commission, Social Stock Exchange panel) — **Chairperson + Purpose**.
- [ ] **International Orgs & Indian-Origin Global Leaders:** World Bank (President, MD/CFO, ED representing India-Bangladesh-Bhutan-Sri Lanka Q5), IMF, WIPO (Q7), ILO, UN bodies, and **Indian-origin CEOs** of Fortune 500 tech/finance firms (Q25–Q26, Q51–Q54).
- [ ] **World Leaders & Envoys:** Newly elected PMs/Presidents of G7/G20/neighbouring nations (e.g., Canada Q12, UK, Pakistan) + **Indian Ambassadors/High Commissioners** to key nations (UK, USA, Ukraine, Russia).
- [ ] **Sports Federations & Brand Ambassadors:** Heads of IOC/IOA, AFI (plus their **associated sport**, Q11), BCCI/ICC, FIH, and major national/corporate **Brand Ambassadors** (Q2, Q130).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-05 | **Engine:** `gemini-4-hydrogen:medium`
