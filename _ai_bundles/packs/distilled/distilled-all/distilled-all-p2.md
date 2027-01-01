# Subject Pack: distilled-all (Part 2/13 · Oldest-First)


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
## FILE: `distilled/kb/document-bf3fcd-ch04-government-schemes-in-2cc6f0-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share | Q1: Numerical Parameters: Outlays, Limits, Targets… | Q2: Digital Portals, Apps & Scheme Identification (~17%… | Q3: Beneficiary Scope, Eligibility, Components &… | Q4: Nodal Ministry, Implementing Agency & Institutional… | Q5: Geographic Location, State-First Milestones &… | Q6: Acronym Expansion & Letter-Specific Decoding (~5% |… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "Single-Letter Acronym" Trap: | Q2: The "Exception / Negative-Filter" Trap: | Q3: Revised vs. Original Figures Trap: | Q4: Ministry vs. Implementing Agency Confusion: | Q5: Outlay vs. State Share vs. Sub-Scheme Outlay: | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 4. Government Schemes & Initiatives (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

With **342 questions** across 2019–2026, *Government Schemes & Initiatives* is one of the highest-yielding pillars of General Awareness in banking and insurance Mains exams.

| Year | Question Count | Q# Range | Share of Chapter | Key Thematic & Structural Shift |
| :--- | :---: | :--- | :---: | :--- |
| **2026** | 16 | Q1–Q16 | 4.7% | Clean transport/offshore energy (Q1, Q3, Q14), geriatric/transgender welfare (Q2, Q8), digital governance (Q9, Q10, Q16), and static flagship dates/limits (Q4, Q6, Q7, Q13). |
| **2025** | 48 | Q17–Q64 | 14.0% | Sharp focus on Cabinet-approved outlays/extensions (Q23, Q35, Q43, Q45, Q46, Q53), digital health/crop/startup registries (Q37, Q38, Q42, Q56, Q57), and targeted welfare (Q36, Q55). |
| **2024** | 48 | Q65–Q112 | 14.0% | Multi-scheme budget allocations (Q77, Q78), mission durations/targets (Q72, Q95, Q96, Q106, Q111), rural/artisan inclusion (Q89, Q91, Q102, Q104, Q105), and savings/pension rules (Q66, Q70, Q110). |
| **2023** | 50 | Q113–Q162 | 14.6% | Heavy emphasis on Green Hydrogen/Ethanol/Net-Zero targets (Q120, Q132, Q137, Q157, Q158, Q161), MSME/logistics credit rules (Q143–Q146, Q149, Q150), and citizen portals (Q125, Q135, Q162). |
| **2022** | 44 | Q163–Q206 | 12.9% | PLI sector outlays (Q172, Q182, Q202), post-pandemic extensions (Q167, Q173), infrastructure milestones (Q174, Q192, Q193, Q196), and statement-based scheme audits (Q176–Q178, Q189, Q203, Q204). |
| **2021** | 53 | Q207–Q259 | 15.5% | Classic static-banking-plus-scheme blend: Jan Dhan/PMFBY/Mudra/APY/NULM limits (Q216, Q221, Q222, Q238, Q243, Q248, Q252) alongside Covid-era relief & Agri Infra Fund (Q213, Q218, Q233, Q247, Q258, Q259). |
| **2020** | 13 | Q260–Q272 | 3.8% | Compressed exam cycle; focused on PM-KISAN, PM-KUSUM, Mudra, CLCSS, and 2022–2025 macro targets (Q260–Q264, Q266, Q268). |
| **2019** | 70 | Q273–Q342 | 20.5% | Highest volume, driven by State-specific welfare schemes (Q273, Q275, Q279, Q293, Q294, Q317, Q319, Q322, Q334, Q336, Q339–Q341), LIC/banking-linked plans (Q288, Q306, Q314), and newly launched 2019 central schemes (Q286, Q313, Q327, Q331). |

**Macro Trend (2019 → 2026):**
- **State Schemes → Central Digital & Mission-Mode Governance:** In 2019, state-level schemes accounted for a large share (e.g., Sikkim's UBI and *One Family, One Job* in Q317, Q319; Karnataka's *Jalamrutha* and *Pink Sarathi* in Q336, Q340). From 2022–2026, examiners pivoted sharply toward **Central Sector/Sponsored Missions, digital platforms** (e.g., *BHAVISHYA* Q25, *BHASKAR* Q42, *Zoowin* Q56, *CDP-SURAKSHA* Q89, *Sanchar Saathi* Q125, *Jan Samarth* Q188), and **exact Cabinet-approved financial outlays**.
- **Resurgence of Static Flagship Rules:** Between 2023 and 2026, 2015–2020 flagship schemes (PMMY, DAY-NRLM, AIF, PMKVY, PMJJBY, PMGSY, MGNREGA) continue to be tested via **granular operational rules** rather than launch headlines (Q4, Q6, Q7, Q13, Q19, Q54, Q98, Q100).

---

## 2. Question-Setting Archetypes & Exact Share

Classifying all 342 questions reveals six distinct examiner archetypes:

1. **Numerical Parameters: Outlays, Limits, Targets, Digits & Dates (~39% | ~133 Qs)**
   - *Budgetary Outlays & Corpus:* Q23 (Rs. 7,332 cr), Q35 (Rs. 8,314 cr), Q43 (Rs. 2,481 cr), Q45 (Rs. 67,000 cr), Q46 (Rs. 6,839 cr), Q53 (Rs. 1,600 cr), Q69 (Rs. 200 cr), Q78 (Rs. 1 lakh cr state share), Q87 (Rs. 10,000 cr), Q148 (Rs. 3.91 lakh cr), Q182 (Rs. 76,000 cr), Q213 (Rs. 22,810 cr), Q247 (Rs. 1 lakh cr).
   - *Loan, Subsidy, Fine & Premium Limits:* Q33 (Rs. 2,250/quintal), Q47 (25%), Q54/Q191 (Rs. 436), Q66 (14% NPS), Q68 (75% guarantee), Q70 (8.2% SSY), Q88 (30% TREAD), Q107 (Rs. 25,000 fine), Q110 (40% MSSC), Q118 (Rs. 1 lakh PMSBY), Q142 (Rs. 200 PM-SYM), Q144 (75% CGSS), Q145 (Rs. 50 lakh PMEGP), Q159 (Rs. 30 lakh SCSS), Q216 (Rs. 20 lakh NULM), Q221/Q243 (Rs. 10,000 PMJDY OD), Q238 (Rs. 5–10 lakh Tarun), Q262 (Rs. 5 lakh Kishore).
   - *Age, Tenure, Target Years & ID Digits:* Q5 (0–18 yrs), Q11 (March 2027), Q19 (50 yrs), Q22 (18 digits UDID), Q36 (18–70 yrs Bima Sakhi), Q38/Q65 (14 digits ABHA), Q72/Q120/Q137/Q150/Q175 (2030 targets), Q106 (8 yrs NQM), Q111 (2021–2026 PRITHVI), Q160 (10 yrs ATPL/CPL), Q220 (15–35 yrs DDU-GKY), Q248 (5 APY plans).

2. **Digital Portals, Apps & Scheme Identification (~17% | ~58 Qs)**
   - Matching a specific function or initiative to its exact portal/app/scheme name: Q10 (*Mobile Seva*), Q12 (*SARAS/e-SARAS*), Q14 (*PM Surya Sarovar*), Q16 (*DigiLocker*), Q17 (*Jeevan Pramaan*), Q25 (*BHAVISHYA*), Q29 (*E-Upahaar*), Q32 (*Bharat Gaurav*), Q42 (*BHASKAR*), Q82 (*e-Jagriti*), Q89 (*CDP-SURAKSHA*), Q103/Q136 (*Mission Karmayogi*), Q113 (*SAKSHAM*), Q117 (*ULLAS*), Q125 (*Sanchar Saathi*), Q135 (*Digi Yatra*), Q162 (*PRANA*), Q185 (*AVSAR*), Q188 (*Jan Samarth*), Q201 (*MSME Sambandh*), Q235 (*CHAMPIONS*), Q251 (*SWAYAM*), Q253 (*Mera Ration*), Q270 (*Chunauti*), Q305 (*PMJDY*).

3. **Beneficiary Scope, Eligibility, Components & Statement Audits (~15% | ~51 Qs)**
   - Testing who is covered, what is excluded, or multi-statement accuracy: Q4 (PMMY borrowers), Q8/Q55 (Transgender persons under SMILE & Garima Greh), Q20 (Producer Organization members), Q26 (Soil Health Card), Q58 (Green Hydrogen SDGs), Q59 (PM VIKAS 5 schemes), Q77 (7 agri schemes allocation), Q83 (PM-KISAN), Q91 (Coir weavers as Artisans), Q98 (PMGSY), Q104 (Svamitva Record of Rights), Q116 (Banks NOT issuing MSSC), Q124 (DBT schemes), Q131 (PMFBY land tenancy), Q151 (PM CARES), Q154 (GeM), Q158 (Green Credit *NOT true*), Q176 (PMKSY *NOT a component*), Q177–Q178 (RuPay/BHIM-UPI), Q189 (NRLM SHGs), Q194 (Donate-a-Pension), Q203 (PM MITRA), Q204 (PMAY), Q227 (Poshan Abhiyan), Q236 (PRASAD not education), Q237 (MGNREGA 100 days).

4. **Nodal Ministry, Implementing Agency & Institutional Ownership (~12% | ~41 Qs)**
   - Testing *who* runs or co-develops the scheme: Q1 (NITI Aayog), Q3 (MoPNG), Q44 (NeGD for DigiLocker), Q49 (IEPFA for Niveshak Didi), Q56 (UNDP for Zoowin), Q57 (Dept. of Agri & Farmers' Welfare), Q71 (MoRD for Lakhpati Didi), Q112 (MoIB & MoHUA), Q114 (MoHI for FAME), Q128 (Jal Shakti for GOBARDHAN), Q129 (DFS for APY), Q168/Q226 (REC for Saubhagya), Q171/Q184/Q244/Q329 (MSME), Q219 (MoRD for PM-FME), Q228 (SIDBI), Q229 (SFAC for eNAM), Q234 (NSIC for SC/ST Hub), Q277/Q306 (LIC), Q299 (MoHUA), Q314 (Allahabad Bank for PAiSA).

5. **Geographic Location, State-First Milestones & Infrastructure Mapping (~12% | ~41 Qs)**
   - *State-first / Project-site questions:* Q9 (HP FaceAuth PDS), Q34 (Mizoram exception in NER PMMSY), Q37 (4 states 100% Digital Crop Survey), Q39 (Soreng, Sikkim organic fisheries), Q60/Q64 (Highway/Railway states), Q174 (Arunachal Pradesh Donyi Polo), Q183 (Kalol Nano Urea), Q187 (Rajasthan urban employment), Q192 (MP & UP Ken-Betwa), Q193 (Dholera), Q196 (Karnataka MMLP), Q198 (Gwalior Drone School), Q209 (Koppal Toy Cluster), Q210 (6 Lighthouse cities), Q246 (Puri 24x7 water), Q265 (HP Luhri Hydro), Q279 (Rajasthan biofuel), Q294 (Odisha ABADHA), Q317/Q319 (Sikkim), Q336/Q339/Q340 (Karnataka), Q341 (Telangana).

6. **Acronym Expansion & Letter-Specific Decoding (~5% | ~17 Qs)**
   - Q2 (SHATAYU – **H**olistic), Q15 (BHAVYA – **V**ikas), Q27 (PM-ABHIM – **H**ealth), Q31 (PM-JUGA – **U**nnat), Q67 (Bio**E3** – Economy, Environment, Employment), Q94 (PRAYAS – **R**egular), Q147 (SHRESHTA – **T**argeted), Q156 (ACABC – **C**linic), Q202 (MMF – **M**ade), Q225 (ASHA – **A**ccredited), Q231 (RAFTAAR – **R**ejuvenation), Q242 (TOPS – **P**odium), Q302 (SHREYAS), Q315 (KUSUM – **S**uraksha), Q338 (EQuIP – **I**ndustrial).

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Dimension | PO Mains (IBPS PO, SBI PO) | Clerk Mains (IBPS Clerk, SBI Clerk) | RRB (Scale 1 PO & Clerk/OA) |
| :--- | :--- | :--- | :--- |
| **Question Format** | Heavy use of **multi-statement, exception ("NOT true / NOT a component"), and multi-layered questions** (Q26, Q58, Q59, Q77, Q83, Q154, Q158, Q176, Q177–Q178, Q203, Q204, Q257). | Predominantly **single-line factual recall** targeting exact numbers, limits, digits, and dates (Q19, Q22, Q33, Q35–Q39, Q43, Q46, Q53, Q54, Q65–Q69, Q107, Q110, Q142–Q150). | Mix of **direct one-liners** and **rural/agri-focused statement questions** (Q98, Q99, Q131, Q189, Q237). |
| **Core Subject Skew** | **Policy architecture & macro-finance:** SDG alignments (Q58, Q161), VGF/State-share splits (Q78, Q122), TReDS/Gati-Shakti pillars (Q80, Q81), SHAKTI power policy (Q153), and cabinet infra approvals (Q1, Q3, Q60, Q64). | **Retail banking, IDs & granular outlays:** Insurance premiums/ages (Q19, Q36, Q54, Q118), ABHA/UDID digits (Q22, Q38, Q65), MSSC issuing banks (Q116), and exact crore outlays (Q35, Q43, Q53, Q69, Q148). | **Agriculture, MSME, SHGs & Financial Inclusion:** DAY-NRLM (Q6, Q86, Q189), PMGSY (Q98), MGNREGA (Q96, Q100, Q237), PMFBY (Q131, Q222), PM-KUSUM/eNAM/RAFTAAR (Q229, Q231, Q315), SHG branding/loans (Q12, Q185, Q216), and MSME/Mudra (Q184, Q228, Q238). |
| **Acronym & Static Depth** | Tests nuanced static rules (e.g., DAY-NRLM 5-member remote SHG rule in Q6; PMMY non-corporate non-farm borrowers in Q4) and newly coined acronyms (Q2, Q15). | Tests older/newer acronyms (Q147, Q242) and basic static launch years (Q45, Q248, Q252). | Frequently tests **acronym letters** (Q27, Q31, Q94, Q225, Q231) and **launch years** (Q7, Q28). |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "Single-Letter Acronym" Trap:**
   Examiners rarely ask for the full expansion of a 6-word scheme; they isolate **one ambiguous letter** (e.g., *H* in SHATAYU [Q2], *V* in BHAVYA [Q15], *U* in PM-JUGA [Q31], *R* in PRAYAS [Q94], *T* in SHRESHTA [Q147], *C* in ACABC [Q156], *2nd M* in MMF [Q202]). *Rule:* When revising any new scheme acronym, specifically memorize the middle/ambiguous letters rather than just the first and last words.

2. **The "Exception / Negative-Filter" Trap:**
   Questions deliberately invert expectations by asking for **what is excluded**: *all NE states EXCEPT Arunachal Pradesh and \_\_\_\_* (Q34: Mizoram), *which banks do NOT issue MSSC* (Q116: private/IDBI banks), *which is NOT a component of PMKSY* (Q176), *which is NOT related to education* (Q236: PRASAD), *which is NOT true about Green Credit* (Q158). *Rule:* Flag "Except / Not / Incorrect" in the stem immediately and test each option for sectoral mismatch (e.g., PRASAD is Tourism, not Education).

3. **Revised vs. Original Figures Trap:**
   Examiners target **updated limits and extended deadlines** over original launch figures: PM SVANidhi revised outlay Rs. 7,332 cr & March 2030 (Q23) vs. Dec 2024 (Q167); PMJJBY revised premium Rs. 436 (Q54, Q191) vs. old Rs. 330; SCSS enhanced deposit limit Rs. 30 lakh (Q159) vs. old Rs. 15 lakh; PMEGP manufacturing cap Rs. 50 lakh (Q145); NPS private-sector employer share 14% (Q66); PM-SGMBY extension to March 2027 (Q11); JJM extension to 2028 (Q45). *Rule:* Always discard pre-amendment numbers when a scheme has been modified in the current or preceding fiscal year.

4. **Ministry vs. Implementing Agency Confusion:**
   A scheme's parent ministry often differs from its **channelizing/implementing body**: e.g., *Saubhagya* → REC (Q168, Q226); *eNAM* → SFAC (Q229); *National SC/ST Hub* → NSIC (Q234); *DigiLocker* → NeGD (Q44); *Niveshak Didi* → IEPFA (Q49); *Zoowin* → UNDP co-developed (Q56); *ACABC* → NABARD channelizing agency (Q156); *GOBARDHAN* → Ministry of Jal Shakti (Q128), not New & Renewable Energy. *Rule:* Separate "Nodal Ministry" from "Implementing/Nodal Agency" in your notes.

5. **Outlay vs. State Share vs. Sub-Scheme Outlay:**
   In PO Mains, examiners split total outlay from **state share** (PMAY-G Rs. 3,06,137 cr total vs. Rs. 1 lakh cr state share in Q78) or **sub-component outlay** (M-CADWM Rs. 1,600 cr under PMKSY in Q53; WDC-PMKSY 2.0 Rs. 8,314 cr in Q35). *Rule:* Check whether the stem asks for the *umbrella* budget or a *sub-scheme/state-share* slice.

---

## 5. High-Yield Revision Checklist

- [ ] **Flagship Static Rules (Asked Repeatedly Across 2019–2026):**
  - *PMMY (Mudra):* Non-corporate, non-farm micro/small enterprises (Q4); Kishore max Rs. 5 lakh (Q262), Tarun Rs. 5–10 lakh (Q238).
  - *PMJJBY & PMSBY:* PMJJBY age 18–50 yrs (Q19), premium Rs. 436/yr (Q54, Q191); PMSBY partial disability Rs. 1 lakh (Q118).
  - *PMJDY & APY:* PMJDY OD limit Rs. 10,000 (Q221, Q243); APY 5 pension slabs Rs. 1,000–5,000 (Q248), under DFS/MoF (Q129).
  - *DAY-NRLM / NULM / SHGs:* 5-member minimum in remote/tribal areas (Q6); NULM SHG max loan Rs. 20 lakh (Q216); *SARAS/e-SARAS* (Q12) & *AVSAR* (Q185) for SHG marketing.
  - *Small Savings & Pensions:* SCSS limit Rs. 30 lakh (Q159), 5-yr maturity (Q208); SSY 8.2% (Q70); MSSC 40% partial withdrawal (Q110); PM-SYM Rs. 200/month under 40 yrs, income < Rs. 15,000 (Q142, Q215); PMLVMDY age 18–40, GST turnover < Rs. 1.5 cr (Q276, Q313, Q331).
  - *Agri & Rural Core:* AIF launched 2020, Rs. 1 lakh cr corpus, FY 2020–2029 (Q7, Q115, Q247, Q258, Q259); PMFBY 2% Kharif (Q222) & land tenancy eligibility (Q131); DDU-GKY age 15–35 yrs (Q152, Q214, Q220); RSETI age 18–45 yrs (Q223); MGNREGA 100 days (Q237).

- [ ] **2024–2026 Cabinet Outlays, Extensions & Deadlines:**
  - *PM SVANidhi:* Rs. 7,332 cr outlay, extended to 31 March 2030 (Q23).
  - *PM-SGMBY:* Extended till March 2027 (Q11); *Jal Jeevan Mission:* Extended till 2028, Rs. 67,000 cr (Q45).
  - *Vibrant Villages Programme (VVP-II):* 17 States/UTs (Q24), Rs. 6,839 cr outlay (Q46).
  - *PMAY-G (2024–29):* Rs. 3,06,137 cr total, Rs. 1 lakh cr state share (Q78).
  - *National Mission on Natural Farming (NMNF):* Rs. 2,481 cr (Q43); *M-CADWM (PMKSY):* Rs. 1,600 cr (Q53); *WDC-PMKSY 2.0:* Rs. 8,314 cr (Q35).
  - *Bima Sakhi Yojana:* Women aged 18–70 yrs (Q36); *RBSK 2.0:* 0–18 yrs (Q5).

- [ ] **High-Frequency Portals, Apps & ID Digit Counts:**
  - *Digit Counts:* ABHA = 14 digits (Q38, Q65); UDID = 18 digits (Q22).
  - *Portals/Apps:* *BHAVISHYA* (Pension tracking, Q25), *E-Upahaar* (President's gifts auction, Q29), *BHASKAR* (DPIIT startup registry, Q42), *Zoowin* (MoHFW + UNDP, Q56), *e-Jagriti* (Consumer Affairs, Q82), *CDP-SURAKSHA* (Horticulture subsidy, Q89), *Sanchar Saathi* (Lost phones, Q125), *Digi Yatra* (Airports, Q135), *Jan Samarth* (Govt loans/subsidies, Q188), *Mobile Seva* (Govt SMS, Q10).

- [ ] **2030 & Long-Term Targets:**
  - National Logistics Policy (Top 25 LPI, Q150, Q175), Indian Railways Net-Zero (Q120), National Green Hydrogen Mission 5 MMT (Q137) & NMH (Q72), India Carbon Emission cut 30–35% (Q290).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-05 | **Engine:** `gemini-4-hydrogen:medium`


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
