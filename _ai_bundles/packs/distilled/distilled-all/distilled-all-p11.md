# Subject Pack: distilled-all (Part 11/14 · Oldest-First)


---
## FILE: `distilled/document.md`
<!-- Q-MAP: #1: Monetary Policy & Liquidity Norms | #2: Capital Requirements & Net Owned Funds (NOF) | #3: PSL Targets & Financial Ceilings | #4: Flagship Pension & Inclusion Schemes | #5: RBI Digital Infrastructure & Subsidiaries | #6: Consolidated Entities & Joint Ventures | #7: Corporate, Tax & International HQ Quick-Map -->

# Banking & Insurance General Awareness Compendium (Distilled)

> **Source:** `chats/document.md` | **Engine:** `gemini-3.6-flash`

---

## TL;DR
A consolidated quantitative and regulatory reference sheet distilling monetary policy ratios, Priority Sector Lending (PSL) targets, capital thresholds, digital transaction ceilings, taxation rules, and key institutional frameworks for banking and insurance exams.

## Key Concepts, Rules & Formulas

### Monetary Policy & Liquidity Norms
* **Statutory Liquidity Ratio (SLR):** Maintained daily; ceiling 40% (baseline 18%).
* **Inflation Target:** CPI inflation target is 4% (tolerance band: 2% to 6%).
* **Lending & Money Market:** External benchmark lending rates must reset at least once every **3 months**. Cheque validity is **3 months**. Certificate of Deposit (CD) min **₹1 lakh** (min maturity 7 days); Commercial Paper (CP) min **₹5 lakh** (max maturity 270 days).

### Capital Requirements & Net Owned Funds (NOF)
* **Small Finance Banks (SFBs):** Min ₹200 crore paid-up capital (on-tap); ₹100 crore for UCB-to-SFB voluntary conversion.
* **NBFCs & ARCs:** NBFC min NOF **₹10 crore** (by March 2027); Asset Reconstruction Companies (ARCs) min NOF **₹1,000 crore** for IBC Resolution Applicants. Infrastructure Finance Companies (IFCs) min NOF **₹300 crore** ($\ge75\%$ in infra loans).
* **Payment Entities:** Non-bank BBPOU min net worth **₹25 crore**; New Umbrella Entity (NUE) paid-up capital **₹500 crore** (net worth ₹300 crore).

### PSL Targets & Financial Ceilings
* **PSL Targets:** SFBs: **75%** of ANBC; Urban Co-operative Banks (UCBs): **60%**. Collateral-free agri loans ceiling: **₹1.6 lakh**. PSL Education limits: **₹10 lakh** (India), **₹20 lakh** (abroad). Crop loan subvention up to **₹3 lakh** at 7%.
* **Transaction Ceilings:** LRS limit: **USD 2,50,000/FY**. Indo-Nepal Remittance: **₹50,000/txn**. Bulk Term Deposit: **₹3 crore+** (SCBs), **₹1 crore+** (LABs).
* **UPI & Digital Rules:** Tax/IPO/Retail Direct: **₹5 lakh/txn**; UPI Lite: **₹500/txn** (max wallet ₹5,000); UPI123Pay & ATM Cash: **₹10,000/txn**. Zero MDR on RuPay Credit Card UPI $\le ₹2,000$. IMPS limit: **₹5 lakh**. DRT & SARFAESI recovery min threshold: **₹20 lakh**. CRILC reporting mandate: aggregate exposure $\ge \mathbf{₹5\text{ crore}}$.

### Flagship Pension & Inclusion Schemes
* **PMJJBY & PMSBY:** PMJJBY (18–50 yrs, **₹436/year**, ₹2L cover); PMSBY (18–70 yrs, **₹20/year**).
* **PMLVMDY:** Retail traders (turnover $\le \mathbf{₹1.5\text{ crore}}$) get ₹3,000/month pension post age 60.
* **PMJDY & SCSS:** Overdraft up to **₹10,000** (SHG women ₹5,000). Senior Citizens Savings Scheme (SCSS) tenure 5 yrs, cap **₹30 lakh**.

## Final Working Code / Config / Decisions ONLY

### RBI Digital Infrastructure & Subsidiaries
* **UDGAM:** Centralized portal for unclaimed deposits (accounts inoperative $\ge 10$ years).
* **e-Kuber:** RBI core banking platform executing transfers to the DEAF fund.
* **PRAVAAH:** Web portal for online RBI regulatory approvals and authorizations.
* **NDS-OM & ULI:** Owned and operated directly by RBI (ULI = Unified Lending Interface). ReBIT is RBI's dedicated IT/cybersecurity subsidiary.

### Consolidated Entities & Joint Ventures
* **12 Public Sector Banks:** PNB (absorbed OBC + United); Bank of Baroda (absorbed Dena + Vijaya); Union Bank (absorbed Andhra + Corporation); Indian Bank (absorbed Allahabad).
* **Joint Ventures & Stakes:** RXIL (SIDBI + NSE); KABIL (NALCO + HCL + MECL). RRB Equity Split: **50% Central : 15% State : 35% Sponsor Bank**. LIC holds 51% in IDBI Bank.

### Corporate, Tax & International HQ Quick-Map
* **Taxation & FDI:** 2% TDS on cash withdrawals $>₹1\text{ crore/year}$. Corporate FDI limits: Defence **74%**, Digital Media **26%** (Singapore is top FDI source).
* **International HQs:** **Geneva** (WTO, ILO, WIPO, ITU); **Paris** (FATF, OECD, UNESCO); **Lausanne** (IOC); **Basel** (BIS); **Songdo** (Green Climate Fund).

## Gotchas & Pitfalls

* **Legacy vs. Revised Statutory Limits:** Always apply current thresholds: SFB on-tap capital is **₹200 crore** (formerly ₹100 crore); PMJJBY premium is **₹436/yr** (formerly ₹330); SCSS deposit cap is **₹30 lakh** (formerly ₹15 lakh); Payments Bank max deposit cap is **₹2 lakh**.
* **Ombudsman Coverage:** The RBI Integrated Ombudsman Scheme applies to SCBs, SFBs, PBs, UCBs, and systemically important NBFCs, but **strictly excludes Local Area Banks (LABs)**.
* **Property Document Timelines:** Banks/NBFCs must release original property documents within **30 days** of full loan settlement; failure attracts per-day penalty compensation.
* **ATM Down-Time Penalty:** Banks face a penalty of **₹10,000 per ATM** if an ATM remains out-of-cash for $>10$ hours in a month.
* **Miscellaneous Exclusions:** Mathematics is **NOT** a Nobel Prize category (uses Fields Medal/Abel Prize). Electric Vehicles (EVs) require **Green** number plates across all vehicle types. BRICS includes 10 full members (**Indonesia** joined as the 10th member).


---
## FILE: `distilled/Optimizing Two-Step LLM Routing.md`

# Optimizing Two-Step LLM Routing (Distilled)

> **Source:** `chats/Optimizing Two-Step LLM Routing.md` | **Updated:** 2026-11-27 | **Engine:** `gemini-4-hydrogen`

---

## TL;DR
Build a $0, unlimited-file RAG pipeline in Google AI Studio Playground by pairing a public GitHub repo (`inikashx-hub/ai-kb`) with **URL Context** in a **Tiered Hybrid** architecture (1-turn static Subject Packs or 2-turn `llms.txt` → content-hashed Cold bundles `<=35 KB`). Automate ingestion from Google Drive via a 3-phase Google Apps Script (GAS) pipeline that converts chats to Markdown, batches private GitHub Actions PDF builds, and debounces `[kb]`/`[core]` syncs every 4 hours.

---

## Key Concepts, Rules & Formulas

* **AI Studio URL Context Ceilings:**
  * **20 URLs max/request**; **34 MB/URL** hard cap, but Playground truncates files above **~35–45 KB**. Never auto-crawls URLs found inside another URL in the same turn.
  * GitHub Raw CDN caches `/main/` URLs for **~5 minutes**; content-hashing Cold files (`cold-<group>.<8-char-md5>.md`) forces fresh fetches once `llms.txt` updates.
* **Bundle & Indexing Thresholds (`build-kb.py`):**
  * `MAX_COLD_BYTES = 35_000` (split target `MAX_PART_BYTES - 1500`), `MAX_RECENT_FILE_BYTES = 25_000`, `MAX_RECENT_TOTAL_BYTES = 40_000`, `RECENT_DAYS = 14`. Allowed: `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.csv`, `.py`, `.ts`, `.js`.
  * **1-Turn Packs (`packs-list.txt`):** Hash-free `_ai_bundles/packs/<name>-p<idx>.md` (`<250 KB`, `~3–7` URLs, always `<20`). **2-Turn Routing:** Turn 1 pins `hot-core.md`, `hot-recent.md`, `llms.txt` → model outputs **1–8** Cold URLs in one fenced `text` block → paste in Turn 2.
  * **Chapter-Aware Splitting:** Extracts `(num, title)` TOC from first `25,000` chars; `match_known_chapter()` updates active chapter only after `answer:` appears and only when `len(hits) == 1` (excluding `answer:`, `?`, ` exam `), carrying `## [Chapter Context: <title>]` onto continuation chunks.
* **Scaling, Quotas & GAS 3-Phase Debouncing:**
  * **Quotas:** Public `ai-kb` Actions = unlimited; private `AI-Studio-pdf-worker` = **2,000 min/mo** (jobs round up to full minutes; batching + `actions/cache` cuts 50 chats/day from `3,000` to `~180–360 min/mo`). GAS = **90 min/day**, **6 min/run**, **20,000 UrlFetch/day**, **500 KB** `ScriptProperties` (~230 B/chat ≈ 2,000 chats).
  * **Phase 1 (MD, 120s guard):** Incremental scan (`modifiedDate > sinceIso` with **5-min overlap**); parses `chunkedPrompt.chunks` or `contents`, merges consecutive same-role/type items, wraps thoughts in `<details>`, formats timestamps `YYYY-MM-DD HH:MM UTC`.
  * **Phase 2 (PDF, 190s guard):** **25 min** idle debounce, **4h** batch dispatch (max 6 runs/day), `MAX_SINGLE_PDF_BYTES = 15 MB`.
  * **Phase 3 (KB Sync, 240s guard):** **15 min** idle debounce, **4h** batch commit (`KB_MAX_BATCH_FILES = 25`). `[kb]` → `chats/<path>/<name>.md`, `[core]` → `core/<name>.md`; any `KB`/`[KB]` folder syncs all nested items.

---

## Final Working Code / Config / Decisions ONLY

**Playground & Turn-1 Pin:** Set **URL context = ON**, **Grounding with Google Search = OFF**. Paste in User Turn 1:
```text
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/llms.txt
```

**Custom Packs (`packs.json`, strict JSON `fnmatch` wildcards) + Workflow (`.github/workflows/build-kb.yml`):**
```json
{
  "economy-and-schemes": ["ch01-*", "ch03-*", "ch04-*"],
  "math-and-core": ["core", "study-chats"]
}
```
```yaml
on:
  push:
    branches: ["main"]
    paths: ["chats/**", "core/**", "build-kb.py", "packs.json"]
  workflow_dispatch:
permissions: { contents: write }
jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - run: python3 build-kb.py
      - run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add _ai_bundles/
          git diff --staged --quiet || (git commit -m "chore: rebuild AI knowledge bundles [skip ci]" && git push)
```

**PDF Worker Cache (`.github/workflows/build-pdfs.yml`):** Cache `/tmp/apt-cache`, `~/.cache/pip`, and `/tmp/mj/node_modules` (`mathjax-full@3`) via `actions/cache@v4`, installing WeasyPrint/Pango/Emoji fonts with `apt-get -o Dir::Cache::Archives=/tmp/apt-cache`.

**GAS Config, Secrets & Entrypoints:** Store `GITHUB_TOKEN`, `AI_KB_TOKEN` (`Contents: Read & write` on `ai-kb`), and `CALLBACK_SECRET` in `ScriptProperties`. Manual triggers: `flushPendingPdfsNow()`, `flushKbSyncNow()`, `requeueAllPastChats()`.
```javascript
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown', PDF_FOLDER_NAME: 'AI Studio PDF',
  GITHUB_OWNER: 'inikashx-hub', GITHUB_REPO: 'AI-Studio-pdf-worker', GITHUB_BRANCH: 'main',
  KB_GITHUB_OWNER: 'inikashx-hub', KB_GITHUB_REPO: 'ai-kb', KB_GITHUB_BRANCH: 'main',
  KB_FOLDER_NAME: 'KB', KB_TAG_REGEX: /\[kb\]/i, KB_CORE_TAG_REGEX: /\[core\]/i,
  KB_IDLE_MINUTES: 15, KB_BATCH_HOURS: 4, KB_MAX_BATCH_FILES: 25,
  PDF_IDLE_MINUTES: 25, PDF_BATCH_HOURS: 4, MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024
};
```

---

## Gotchas & Pitfalls
* **URL Context Constraints:** URLs placed only in System Instructions are never fetched—always include them in a **User** message. Use `raw.githubusercontent.com` (never `/blob/`), and never push private data to public `ai-kb`.
* **Action Loops & Repo Bloat:** Enable *Read and write permissions* in Repo Settings → Actions; keep `paths:` + `[skip ci]`, batch commits (4h), and never commit `.pdf` files.
* **Index & JSON Limits:** If `llms.txt` nears `~30–35 KB`, drop `Preview:` lines or use a 2-level index; `packs.json` disallows comments and trailing commas.
* **GAS & Drive Quirks:** Drive treats `/` in a folder name literally (`.split('/')` required). `formatTurnsMd_` drops `image_b64`/`image_drive` items; PDFs/Google Docs inside `[KB]` folders do not sync. Never use `Deploy → New deployment` (breaks `GAS_WEBHOOK_URL`)—always edit the existing deployment.


---
## FILE: `distilled/kb/document-bf3fcd-ch08-reports-indices-rankings-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | #2: Key Temporal Shifts (2019–2026) | Q1: From "Who is 1st?" to "Who is NOT in the Top 5 /… | Q2: Rise of Sub-Category Granularity: Cleanliness and… | Q3: Shift Toward Regulatory & Economic Depth… | Q2: Question-Setting Archetypes & Exact Share (cite… | Q1: Global Rankings — India's Rank & Country/City… | Q2: Domestic Rankings (States, Cities, Institutions &… | Q3: Publishing Organizations & Report–Agency Mapping —… | Q4: Corporate, Brand Valuation & Personality Lists — 21… | Q5: Quantitative Findings, Projections &… | Q6: Index Methodology, Pillars, Grades &… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "NOT in Top 5" Trap (Most Frequent 2022–2026… | Q2: Population-Bracket & Category Confusion in Domestic… | Q3: Look-Alike Publishing Agencies: | Q4: Pillar / Parameter / Score-Band / Base-Year Traps: | Q5: Global vs. Indian Sub-Continent / BRICS Framing: | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 8. Reports, Indices & Rankings (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

Reports, Indices & Rankings is a consistently high-yield General Awareness chapter comprising **166 questions** across 2019–2026.

| Year | Question Count | Share of Chapter | Q# Range | Dominant Thematic Focus |
| :--- | :---: | :---: | :--- | :--- |
| **2019** | 38 | 22.9% | Q129–Q166 | Direct global toppers, publishing agencies, NITI Aayog Health/Innovation, NIRF/QS |
| **2020** | 13 | 7.8% | Q116–Q128 | Cleanliness (Swachh Survekshan), Fortune/BrandZ/Hurun lists, EASE themes |
| **2021** | 22 | 13.3% | Q94–Q115 | Global Hunger/Cybersecurity/CPI, Education (PGI, AISHE), PLFS & SDG score bands |
| **2022** | 24 | 14.5% | Q70–Q93 | NFHS-5 metrics, UN/WEF/ILO reports, "NOT in Top 5" state/institute eliminations |
| **2023** | 24 | 14.5% | Q46–Q69 | Swachh Survekshan sub-categories, Hurun/Forbes lists, LEADS/Export/MPI |
| **2024** | 15 | 9.0% | Q31–Q45 | Startup Ranking categories, Brand Finance/TIME100, Silver/Loan/SDG state ranks |
| **2025** | 24 | 14.5% | Q7–Q30 | Index pillars/parameters (LEADS, LPI), AI/B-Ready/S&P rating, Swachh Vayu/Survekshan |
| **2026** | 6 | 3.6% | Q1–Q6 | Swachh Vayu 2026, IMF WEO, World Bank GEP, SDG Top-5 elimination, Maritime |

### Key Temporal Shifts (2019–2026)
1. **From "Who is 1st?" to "Who is NOT in the Top 5 / Which is NOT a Pillar?":** In 2019–2020, examiners mostly asked straightforward 1st-rank or publishing-agency questions (e.g., Q129, Q136, Q145, Q153). From 2022 onward, negative-filter and structural questions surged (Q5, Q15, Q19, Q27, Q31, Q41, Q57, Q58, Q65, Q68, Q82, Q83).
2. **Rise of Sub-Category Granularity:** Cleanliness and startup rankings evolved from simple state/city toppers (Q117 Indore, Q153 Andhra Pradesh) to population-bracket and category-specific questions—such as >10 lakh vs. 3–10 lakh cities (Q1, Q16, Q21, Q64), >100 ULBs (Q65), and Category B States in Startup Rankings (Q32, Q63).
3. **Shift Toward Regulatory & Economic Depth (2024–2026):** Recent papers increasingly test sovereign credit ratings (Q7 S&P BBB), IMF/World Bank flagship projections and new indices (Q2 WEO, Q4 GEP, Q9 IMF Digital Payments, Q23 World Bank B-Ready), and sector-specific rankings like maritime seafarers (Q6), battery energy storage readiness (Q26), and AI roadmaps (Q24).

---

## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)

All **166 questions** divide into six mutually exclusive archetypes:

1. **Global Rankings — India's Rank & Country/City Toppers — 52 Qs (31.3%)**
   * *India's Global Rank:* Q6 (2nd in seafarers), Q10 (9th in GFRA 2025), Q22 (130th HDI), Q25 (38th GII 2025), Q29 (AI rank), Q48 (4th Crude Oil Refining), Q69 (1st Crypto Adoption), Q72 (43rd IIP Index), Q91 (2nd Steel), Q95 (3rd Energy Consumer), Q97 (10th Cybersecurity), Q103 (2nd in BRICS Competitiveness), Q108 (94th Hunger), Q119 (105th Economic Freedom), Q138 (2nd Heritage ASPAC), Q142 (141st Peace), Q152 (78th Corruption).
   * *Global Country/City/Region Toppers & Eliminations:* Q5 (Austria not in SDG Top 5), Q12 (USA NRI), Q14 (Smart City Top 5), Q18 (Mumbai Power City), Q20/Q129/Q142 (Iceland Peace), Q30 (startup-friendly), Q31 (Competitiveness Top 5), Q33 (Nature Conservation), Q40 (QS), Q47 (Gender Gap), Q50/Q62/Q75/Q99 (Liveability—New Delhi, Osaka, Japan), Q54 (Japan Henley), Q55 (Japan auto market), Q57 (Sri Lanka not top 5 remittances), Q70 (Finland Happiness), Q80 (Sri Lanka HDI sub-continent), Q89 (China Hurun), Q92 (MENA Inequality), Q96 (India OECD migrants), Q101 (Delhi), Q104 (New Zealand & Denmark CPI), Q106 (Denmark Digital Quality), Q113 (Pakistan behind India), Q115 (South Korea fertility), Q134 (Hong Kong), Q145 (Norway HDI), Q146 (Sweden Internet), Q147 (India Nutrition), Q151 (Statue of Unity & Soho House), Q156 (India Migrant Stock), Q166 (India 9.8 GB/month).

2. **Domestic Rankings (States, Cities, Institutions & Banks) — 37 Qs (22.3%)**
   * *Swachh Survekshan / Vayu:* Q1 (Lucknow), Q8 (Swachh Vayu), Q16 (Navi Mumbai, Indore, Surat), Q21 (3–10 lakh category), Q56/Q124 (Surat), Q64 (MP), Q65 (MP not in Top 5 >100 ULBs), Q67 (Andaman & Nicobar), Q117 (Indore), Q154 (Jaipur railway station).
   * *NITI Aayog & Central Ministry Indices:* Q13 (SDG 7 states), Q26 (Maharashtra battery storage), Q32 (Himachal Startup Cat B), Q38 (Uttarakhand & Kerala SDG), Q41 (Startup Ranking categories), Q46 (Tamil Nadu Export), Q51/Q88 (MPI—Bihar etc.), Q59 (Kerala LEADS), Q77 (Odisha, UP, AP—NFSA), Q82 (Karnataka not Top 5 Health), Q105 (Maharashtra Justice), Q109 (5 states PGI), Q133/Q140 (Kerala Health), Q153 (Andhra Pradesh EoDB), Q157 (Karnataka Innovation).
   * *Educational & Banking Rankings:* Q27 (NIRF Top 10), Q34 (NLSU Bengaluru), Q83 (IIT Kharagpur not Top 5 ARIIA), Q84 (Union Bank 3rd EASE 4.0), Q130 (3 Indian univs QS), Q135/Q143 (IIT-Madras), Q141 (IIT Bombay), Q162 (HDFC Bank Forbes).

3. **Publishing Organizations & Report–Agency Mapping — 29 Qs (17.5%)**
   * *International Bodies:* Q4 (World Bank—GEP), Q9 (IMF—Digital Payments), Q10 (FAO—GFRA), Q17 (WRI—Global Forest Watch), Q23 (World Bank—B-Ready), Q28/Q136/Q144 (IMF—GFSR & WEO), Q37/Q85/Q118/Q150 (WEF—Global Risks, Future of Jobs, Travel & Tourism), Q60 (GII—WIPO vs. WHO trap), Q71 (FAO + NITI Aayog), Q73/Q161 (ILO—WESO, Warmer Planet), Q81 (UNCTAD), Q127 (WMO), Q137 (UNDP—MPI), Q155/Q159 (UNICEF), Q160 (UNESCO).
   * *Domestic Bodies:* Q3 (NWIC), Q24 (NITI Aayog—AI Roadmap), Q45 (NHAI & ISRO—Green Cover), Q49 (HDFC Pension—NPS), Q63 (Ministry of Commerce), Q100 (NABARD—NAFIS), Q123 (PCI + PwC), Q149 (Planning Commission 2001).

4. **Corporate, Brand Valuation & Personality Lists — 21 Qs (12.7%)**
   * *Corporate & Brand Lists:* Q35 (Amul AAA+), Q36 (Hindustan Zinc 3rd silver), Q39 (RIL & Tata TIME100), Q43 (TCS $43B), Q44 (HSBC offshore loans), Q93 (Kantar Brandz—Tata Tea & Asian Paints), Q94 (TCS 3rd IT), Q107 (Byju's TIME100), Q121 (HDFC Bank BrandZ), Q122 (Reliance Fortune 500), Q163 (Flipkart LinkedIn).
   * *Rich, Power & Leadership Lists:* Q58 (Nita Ambani not in Forbes 100), Q61 (Falguni Nayar), Q68 (Gautam Adani), Q87 (TIME100 2022), Q90 (Francoise Meyers), Q98 (Nirmala Sitharaman 41st), Q102 (Jacinda Ardern), Q120/Q158 (Shiv Nadar), Q132 (Akshay Kumar).

5. **Quantitative Findings, Projections & Demographic/Economic Data — 15 Qs (9.0%)**
   * Q2 (IMF WEO 3.0%), Q7 (S&P BBB), Q11 (NAFIS Rs 12,698), Q42 (UNFPA 64–65% working age), Q66/Q74 (675M urban pop by 2035), Q78/Q86 (NFHS-5 TFR 2.2 to 2.0), Q110 (AISHE GER 27.1%), Q114 (ILO 22.6% wage fall), Q116 (forest cover 24.39%), Q128 (188M global unemployment), Q131 (245M skilled surplus by 2030), Q139 (NHP health GDP%), Q165 (USD 216.48B–490B unaccounted wealth).

6. **Index Methodology, Pillars, Grades & Conceptual/Static — 12 Qs (7.2%)**
   * Q15 (4 pillars of LEADS), Q19 (6 parameters of LPI), Q52 (NFHS indicator), Q53 (Match the following—India Innovation Index), Q76 (PGI-D highest grade "Daksh"), Q79 (NFHS base year 2015–16), Q111 (PLFS duration July–June), Q112 (SDG Performer score 50–64), Q125 (EASE 6 themes), Q126 (EASE 3.0), Q148 (HDI health = life expectancy), Q164 (Gender Gap not dependent on Environmental Degradation).

*Cross-Cutting Trend:* **Negative-Filter / Elimination Framing** ("NOT in Top 5 / NOT a pillar / NOT listed") appears in **17+ questions** (Q5, Q8, Q15, Q19, Q27, Q30, Q31, Q41, Q47, Q57, Q58, Q59, Q65, Q68, Q82, Q83, Q164), making it the primary difficulty lever in recent Mains exams.

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

* **PO Mains (IBPS PO, SBI PO, SIB PO):**
  * **Focus:** Global macroeconomic/financial reports, sovereign & banking metrics, and conceptual parameters.
  * **Examples:** World Bank GEP (Q4), IMF Digital Payments (Q9), S&P BBB upgrade (Q7), UNCTAD climate investment (Q81), Union Bank's 3rd rank in EASE 4.0 (Q84), MENA as most unequal region (Q92), Sri Lanka as best HDI performer in the Indian sub-continent (Q80), Gender Gap Index exclusion parameter (Q164), and Top-5 elimination traps (Q5, Q82, Q83).
* **Clerk Mains (SBI Clerk, IBPS Clerk, RBI Assistant):**
  * **Focus:** Highest volume of questions; deeply tests **domestic ranking sub-categories**, **index pillars/grades**, **exact numerical figures**, and **brand/rich lists**.
  * **Examples:** SBI Clerk Mains tests structural depth—LEADS 4 pillars (Q15), LPI 6 parameters (Q19), Startup categories (Q41), Swachh Survekshan >100 ULBs & population brackets (Q16, Q21, Q64, Q65, Q124), SDG Performer score range 50–64 (Q112), EASE 6 themes (Q125), NAFIS Rs 12,698 (Q11), and TCS $43B (Q43). IBPS Clerk Mains also tests grades/base years like PGI-D "Daksh" (Q76) and NFHS base year 2015–16 (Q79).
* **RRB Exams (RRB PO / Scale 1 & RRB Clerk / OA):**
  * **Focus:** Direct, single-fact recall of flagship domestic and global reports without multi-layered traps.
  * **Examples:** FAO's GFRA 2025 (Q10), WEF Global Risk Index (Q37), Uttarakhand & Kerala topping SDG Index (Q38), TIME100 RIL & Tata (Q39), Hindustan Zinc 3rd in silver (Q36), NAFIS by NABARD (Q100), MPI poorest states (Q51), NFHS-5 TFR 2.0 (Q86), Denmark & NZ topping CPI (Q104), and Maharashtra topping India Justice Report (Q105).

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "NOT in Top 5" Trap (Most Frequent 2022–2026 Trap):**
   * *Pattern:* Instead of asking for Rank 1, examiners list 4 Top-5 performers and 1 outsider—e.g., Austria in SDG 2026 (Q5), MP in >100 ULBs Swachh Survekshan 2022 (Q65), Karnataka in Health Index (Q82), IIT Kharagpur in ARIIA CFTI (Q83), Sri Lanka in remittances (Q57), or Kerala in LEADS coastal achievers (Q59).
   * *Elimination Rule:* Always memorize **Top 5** (not just Rank 1) for SDG, Swachh Survekshan, NIRF, Hurun/Forbes India, and Global Competitiveness/Innovation indices.

2. **Population-Bracket & Category Confusion in Domestic Rankings:**
   * *Pattern:* Mixing up Swachh Survekshan winners across >10 lakh (Q1, Q16, Q64, Q124), 3–10 lakh (Q21), >100 ULBs (Q65), and Grameen UT (Q67), or mixing Category A vs. Category B in States' Startup Rankings (Q32 Himachal Pradesh, Q63 Meghalaya).
   * *Elimination Rule:* Tag every city/state winner with its **exact population bracket or category** (e.g., Cat B = smaller states).

3. **Look-Alike Publishing Agencies:**
   * *Pattern:* Swapping **WEF** vs. **World Bank** vs. **IMF** vs. **WIPO/UNDP**. For instance, Q60 explicitly planted a false statement claiming Global Innovation Index is released by *WHO* (actually **WIPO**). Similarly, World Bank publishes *GEP* (Q4) and *B-Ready* (Q23), while IMF publishes *WEO* (Q2, Q136, Q144) and *GFSR* (Q28).
   * *Elimination Rule:* Anchor each flagship report to its parent body: **IMF** = WEO, GFSR; **World Bank** = GEP, LPI, B-Ready; **WEF** = Global Risks, Gender Gap, Travel & Tourism, Future of Jobs; **UNDP** = HDI, Global MPI.

4. **Pillar / Parameter / Score-Band / Base-Year Traps:**
   * *Pattern:* Testing structural components rather than ranks—e.g., LEADS 4 pillars (Q15), LPI 6 parameters (Q19), Startup Ranking categories (Q41), Gender Gap parameters excluding Environmental Degradation (Q164), NFHS base year 2015–16 (Q79), and SDG Performer band 50–64 (Q112).
   * *Elimination Rule:* When studying any new index (especially NITI Aayog, DPIIT, or World Bank), note **number of pillars/themes**, **grade names/score bands**, and **reference/base year**.

5. **Global vs. Indian Sub-Continent / BRICS Framing:**
   * *Pattern:* Asking for India's rank within **BRICS** (Q103: 2nd in Competitiveness), **ASPAC** (Q138: 2nd in Heritage), or the **best performer in the Indian sub-continent** (Q80: Sri Lanka in HDI) rather than global Rank 1.
   * *Elimination Rule:* Read the geographic qualifier in the question stem before locking in a global topper.

---

## 5. High-Yield Revision Checklist

* [ ] **Flagship Global Indices (India's Rank + Rank 1 + Top 5 + Publisher):**
  * Human Development Index (UNDP), Global Innovation Index (WIPO), Global Peace Index (IEP), Global Hunger Index, Global Gender Gap & Global Risks (WEF), Corruption Perception Index (TI), Henley Passport Index, Network Readiness Index, Global Competitiveness Index.
* [ ] **IMF & World Bank Reports:**
  * IMF: *World Economic Outlook* (global & India growth %), *Global Financial Stability Report*, *Digital Payments* (Q9).
  * World Bank: *Global Economic Prospects* (Q4), *B-Ready* (Q23), *Logistics Performance Index* (6 parameters, Q19), *Remittances Top 5* (Q57).
* [ ] **Domestic Cleanliness & Urban Indices:**
  * *Swachh Survekshan* & *Swachh Vayu Sarvekshan*—separate winners by **>10 lakh**, **3–10 lakh**, **>100 ULBs vs. <100 ULBs**, and **Grameen**.
* [ ] **NITI Aayog & Central Ministry Indices (Top 3–5 + Categories + Score Bands):**
  * *SDG India Index* (Top states, Aspirant/Performer/Front-Runner/Achiever score bands), *National MPI*, *State Health Index*, *LEADS Report* (4 pillars + Coastal/Landlocked/NE Achievers), *States' Startup Ranking* (Cat A & B, Best Performers/Top Performers/Leaders), *Export Preparedness Index*, *NFSA State Ranking*.
* [ ] **Education & Banking Rankings:**
  * *NIRF* (Overall, Engineering, Law—NLSU Bengaluru, Top 10), *QS World University Rankings* (Top Indian institutes), *PGI / PGI-D* (highest grade "Daksh"), *AISHE* (GER), *EASE Reforms Index* (number of themes & top PSB).
* [ ] **Demographic & Rural Surveys:**
  * *NFHS-5* (TFR 2.0, base year 2015–16), *NABARD NAFIS* (average rural household income Rs 12,698), *PLFS* (survey duration), *UNFPA / UN-Habitat* projections (working-age %, 675M urban population by 2035).
* [ ] **Corporate, Brand & Rich Lists:**
  * *Hurun India Rich List* (Top 5), *Forbes 100 Most Powerful Women* (Indian names), *TIME100 Most Influential Companies/People*, *Brand Finance / Kantar BrandZ* (TCS, HDFC Bank, Amul).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-07 | **Engine:** `gemini-4-hydrogen:medium`
