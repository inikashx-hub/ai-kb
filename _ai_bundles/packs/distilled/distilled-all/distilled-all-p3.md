# Subject Pack: distilled-all (Part 3/12 · Oldest-First)


---
## FILE: `distilled/Fixing GitHub Actions Workflow Errors.md`
<!-- Q-MAP: Q1: `.github/workflows/build-pdfs.yml | Q2: `render.py` (Tokenization, Merge, >1 MB Delete &… | Q3: `Code.gs` & Deploy Order -->

# Fixing GitHub Actions Workflow Errors (Distilled)

> **Source:** `chats/Fixing GitHub Actions Workflow Errors.md` | **Updated:** 2026-11-28 | **Engine:** `gemini-4-hydrogen`

---

## TL;DR
Fixes a GitHub Actions + Google Apps Script (GAS) AI Studio PDF pipeline—resolving Ubuntu 26.04 WeasyPrint deprecations, PEP 668 errors, GAS lock starvation, and MathJax v3 SVG rendering—and upgrades it to incremental turn-only rendering (`Option A`). By hashing turn prefixes and merging deltas via `pypdf`, follow-up renders cut GitHub Actions minutes by **75%–90%+** and Git history bloat by **~98%**.

---

## Key Concepts, Rules & Formulas

* **Platform Quotas & Limits:**
  * **GitHub Actions (Free, Private):** **2,000 min/month**, **500 MB** artifacts, **20** concurrent jobs, **4 vCPUs / 16 GB RAM / 14 GB SSD**, **1,000 req/hr** (`GITHUB_TOKEN`). `GET /contents/{path}` fails (`403 too_large`) **> 1 MB** (`PUT` allows 100 MB).
  * **GAS (Consumer):** **6 min/exec** (220s time guard), **90 min/day** triggers, **20,000 URL Fetch/day**, **50 MB** `UrlFetchApp`/`DriveApp` cap (~**20–35 MB** practical `doPost` JSON/base64 V8 ceiling).
* **Ubuntu 26.04 & PEP 668:** `libgdk-pixbuf2.0-0` is removed. Install `libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0 fontconfig fonts-noto-color-emoji fonts-noto-core fonts-symbola` + `fc-cache -f`, and pass `--break-system-packages` to `pip` in CI.
* **GAS Auth & Lock Optimization:** Deploy as **Execute as: Me**, **Who has access: Anyone** via `/exec` (never `/dev`). Use `CacheService` (300s TTL) for scan exclusivity; restrict `LockService` (`waitLock(10000)`) to atomic `PropertiesService` writes.
* **LaTeX & MathJax v3:** Pin `mathjax-full@3` with `SVG({ fontCache: 'none' })`. Keep `height: auto` off inline math SVGs to preserve `ex` alignment. Stash code blocks and math (`$$...$$`, `\(...\)`, `$...$`) into `\uE000M{i}\uE001` tokens *before* text regexes or CommonMark parsing.
* **Incremental Turn Hashing (`Option A`):** GAS stores `tc` (turn count) and `th` (SHA-256 of `turns[0..tc-1]`):
  * `prefixHash === th` & `fullTc === tc` → rename/timestamp update only (**0 GH min**).
  * `prefixHash === th` & `fullTc > tc` & PDF **< 15 MB** → `mode: 'append'` (renders `turns.slice(tc)`, fetches old PDF, merges with `pypdf`; **~0.7 min** vs. 2.5–9+ min).
  * Existing PDF **>= 15 MB** → `mode: 'new_part'` (keeps `Part 1`, writes `Part 2.pdf`).
  * `prefixHash !== th` or missing PDF → `mode: 'full'`.

---

## Final Working Code / Config / Decisions ONLY

### 1. `.github/workflows/build-pdfs.yml`
```yaml
name: Build AI Studio PDFs
on:
  workflow_dispatch:
permissions:
  contents: write
concurrency:
  group: ai-studio-pdf-renderer
  cancel-in-progress: false
jobs:
  render:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - run: |
          sudo apt-get update -qq
          sudo apt-get install -y -qq libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0 fontconfig fonts-noto-color-emoji fonts-noto-core fonts-symbola
          fc-cache -f
      - run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests pypdf
      - run: npm install --no-save --prefix /tmp/mj mathjax-full@3
      - env:
          GAS_WEBHOOK_URL: ${{ secrets.GAS_WEBHOOK_URL }}
          GAS_SECRET: ${{ secrets.GAS_SECRET }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPO: ${{ github.repository }}
        run: python3 render.py
```

### 2. `render.py` (Tokenization, Merge, >1 MB Delete & Retry)
* **MathJax Node bridge:** `TeX({ packages: AllPackages })` + `SVG({ fontCache: 'none' })`; log `proc.returncode`/`proc.stderr` on failure (`timeout=120`).
* **Tokenize safely:** Stash fenced/inline code first, then `$$...$$`, `\( ... \)`, and `$...$` (`(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)`), then restore code before Markdown parsing.
* **Incremental merge & >1 MB deletion:** Fetch `existingPdfId` via `doPost` (`action: 'get_pdf'`), stitch with `PdfWriter().append(old)` + `append(delta)`, and use `"Cont. · Page " counter(page) " of " counter(pages)` footers. Resolve large job SHAs locally before `DELETE`:
```python
p = subprocess.run(['git', 'rev-parse', f'HEAD:{rel_path}'], text=True, capture_output=True, timeout=10)
sha = p.stdout.strip() if p.returncode == 0 else None
```
* **Webhook retries (`timeout=180`):** Retry up to 4× with `attempt * 15`s backoff on `lock timeout` / `timed out`; wrap `resp.json()` in `try/except`.

### 3. `Code.gs` & Deploy Order
* **`cleanTextArtifacts_`:** Stash code/math tokens, apply `text.replace(/([.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')`, then restore.
* **`doPost` guards:** Verify `expectedTc === prev.tc` on `append` to reject stale deltas; skip trashing `prev.p` when `payload.mode === 'new_part'`.
* **Deploy order:** Commit workflow + `render.py` → update `Code.gs` → **Deploy → Manage deployments → Edit → New version** → run `requeueAllPastChats()` once.

---

## Gotchas & Pitfalls
* **Path & YAML Casing:** Path must be exact lowercase `.github/workflows/build-pdfs.yml` with `workflow_dispatch:` indented 2 spaces; `.github/build-pdfs.yml` or `.GitHub/` causes `422` trigger errors.
* **Workflow Re-runs (`↻`):** Re-running an old run executes its original commit SHA; trigger a **new** `workflow_dispatch` after committing fixes.
* **Unpinned `mathjax-full`:** Installing v4 breaks `/js/` requires (moved to `cjs/`/`mjs/`), silently producing gray `.math-fallback` boxes.
* **Regex & Currency:** Using `\s+\*` instead of `[ \t]+\*` collapses newlines (`:\n* item` → `:* item`). Omitting `(?!\d)` or space lookarounds breaks `$50`–`$100` currency text.
* **>1 MB Jobs & Part 1 Deletion:** Without `git rev-parse`, >1 MB `jobs/*.json` fail deletion and re-render forever. Unconditionally trashing `prev.p` in `doPost` deletes `Part 1` on `new_part` rollover.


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


---
## FILE: `distilled/README.md`

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base
