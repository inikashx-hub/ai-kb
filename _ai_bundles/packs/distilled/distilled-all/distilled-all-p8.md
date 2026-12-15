# Subject Pack: distilled-all (Part 8/13 · Oldest-First)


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
## FILE: `distilled/kb/document-bf3fcd-ch18-countries-capitals-ge-30ab33-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q1: Collapse of Pure "Country–Capital–Currency" Rote… | Q2: Rise of "Country-of-Origin" Current Static GK: From… | Q3: Deeper Data & Multi-Concept Framing (2023–2025)… | Q2: Question-Setting Archetypes & Exact Share (cite… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q1: PO Mains (SBI PO, IBPS PO, RBI Grade B) | Q2: Clerk Mains (SBI Clerk, IBPS Clerk, RBI Assistant… | Q3: RRB (RRB PO Mains, RRB Clerk Mains / Office Assistant) | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "Old HQ vs. Relocated HQ" Trap: | Q2: The "Stockholm vs. Oslo" Nobel Trap: | Q3: The "2nd / 3rd Place" & Exclusion ("NOT") Trap: | Q4: Exact Question Recycling Across Years: | Q5: Elimination Rule for "Highest-Valued Currency" (Q23): | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 18. Countries, Capitals & General Static GK (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

This chapter contains **237 total entries**, making it one of the broadest static-plus-current-affairs buckets in banking and insurance examinations. However, a strict audit of the source compilation shows an important structural split:
* **125 substantive text-bearing questions** (actual exam questions with identifiable stems/answers).
* **112 quiz-link / exam-summary placeholders** concentrated heavily in **2020** (55 of 66 entries) and **2021** (52 of 66 entries), alongside minor placeholders in **2022** (Q42) and **2019** (Q207, Q209–Q211).

| Exam Year | Total Entries | Substantive Qs | Key Dominant Themes |
| :--- | :---: | :---: | :--- |
| **2026** | 1 | 1 | Indian State Capitals (Q1) |
| **2025** | 11 | 11 | World Leaders, Indian State Capitals, National HQs, Global Production & Migration (Q2–Q12) |
| **2024** | 6 | 6 | Statutory HQs, Geographical Locations in News, Indian City Nicknames (Q13–Q18) |
| **2023** | 19 | 19 | Corporate Origins, Census 2011, Currencies, Policy/Conservation Static GK (Q19–Q37) |
| **2022** | 13 | 12 | Agricultural Output, Geography, US/Indian History, International Leaders (Q38–Q50) |
| **2021** | 66 | 14 | Entity/Airline Origins, Crop/Water/Tea Stats, Sports & Numerical Static GK (Q51–Q116) |
| **2020** | 66 | 11 | Capitals, Currencies, Company Origins, World Legislatures & Institutes (Q117–Q182) |
| **2019** | 55 | 51 | Pure World Capitals & Currencies (19 Qs), Research Institutes, Sobriquets (Q183–Q237) |

**The 2019–2026 Paradigm Shift:**
1. **Collapse of Pure "Country–Capital–Currency" Rote Questions:** In **2019**, pure capitals and currencies accounted for **37.3%** (19/51) of substantive questions (e.g., Riga, Reykjavík, Budapest, Vientiane, Hanoi, Helsinki, Manila, Freetown, Male). Between **2023 and 2026**, pure world capital questions vanished completely; only **Indian state capitals** (Q1 Gangtok, Q5 Kohima) and **contextual currency questions** (Q20 UAE Dirham, Q23 Pound vs. INR) survived.
2. **Rise of "Country-of-Origin" Current Static GK:** From 2021 onward, examiners shifted to testing geography indirectly through **news-driven entities**—asking which country a newly elected PM (Q2, Q3), a global corporation/bank (Q25, Q28, Q32, Q59, Q71), or a landmark/event (Q15 Normandy, Q18 Cape Horn, Q40 Museum of the Future) belongs to.
3. **Deeper Data & Multi-Concept Framing (2023–2025):** Recent SBI PO and IBPS PO Mains papers test **Census 2011** (Q30, Q31), **environmental/conservation parameters** (Q35 AQI ranges, Q37 IBCA species), and **global commodity/migration rankings** (Q11, Q12, Q29).

---

## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)

Percentages below are calculated against the **125 substantive questions** in the chapter:

| Archetype | Share (Count) | Representative Q#s & Exams |
| :--- | :---: | :--- |
| **1. Country of Origin (Leaders, Personalities & Corporates)** | **24.8% (31 Qs)** | **Leaders/Personalities (20):** Q2 (IBPS Clerk 2025), Q3 (RRB PO 2025), Q9 (SBI Clerk 2025), Q38–Q39 (ESIC UDC 2022), Q48 (RRB Clerk 2022), Q51 (IBPS Clerk 2021), Q88 (RRB Clerk 2021), Q112 (SBI Clerk 2021), Q117 (IBPS Clerk 2020), Q124 (RBI Asst 2020), Q189, Q204, Q212–Q213, Q217, Q220, Q225, Q229, Q232 (2019).<br>**Companies/Brands (11):** Q25 (LIC ADO 2023), Q28 (SBI Clerk 2023), Q32, Q34 (SBI PO 2023), Q41 (IBPS Clerk 2022), Q59, Q71 (IBPS PO 2021), Q109 (SBI Clerk 2021), Q129 (RBI Asst 2020), Q141 (SBI Clerk 2020), Q208 (IBPS PO 2019). |
| **2. World/State Capitals & Currencies** | **21.6% (27 Qs)** | **World Capitals (15):** Q118 (IBPS Clerk 2020), Q176 (SBI Clerk 2020), Q184, Q188, Q195, Q197, Q200, Q219, Q221, Q224, Q227–Q228, Q230, Q234–Q235 (2019).<br>**State Capitals (3):** Q1 (RRB Clerk 2026), Q5 (RRB PO 2025), Q199 (ESIC UDC 2019).<br>**Currencies (9):** Q20 (IBPS Clerk 2023), Q23 (RRB Scale 1 2023), Q159 (SBI Clerk 2020), Q191–Q192, Q196, Q198, Q216, Q218 (2019). |
| **3. Geography, Landmarks, Policies & "World Firsts"** | **18.4% (23 Qs)** | **Geography/Nicknames (11):** Q15 (IBPS PO 2024), Q17 (RRB Clerk 2024), Q18 (SBI Clerk 2024), Q40 (ESIC UDC 2022), Q43 (IBPS Clerk 2022), Q121 (RBI Asst 2020), Q183, Q186, Q193, Q201, Q205 (2019).<br>**Policies/Flags/Firsts (12):** Q4 (RRB PO 2025), Q8 (SBI Clerk 2025), Q24 (LIC AAO 2023), Q33 (SBI PO 2023), Q47 (IBPS PO 2022), Q52–Q53 (IBPS Clerk 2021), Q202–Q203, Q223, Q231, Q236 (2019). |
| **4. National/International HQs, Institutes & Bodies** | **12.8% (16 Qs)** | **Indian HQs/Institutes (12):** Q6 (RRB PO 2025), Q10 (SBI Clerk 2025), Q13 (IBPS Clerk 2024), Q22 (RRB OA 2023), Q27 (RBI Asst 2023), Q44 (IBPS Clerk 2022), Q107 (SBI Clerk 2021), Q162 (SBI Clerk 2020), Q185, Q206, Q222, Q233 (2019).<br>**Global Bodies/Venues (4):** Q21 (IBPS PO 2023), Q130 (RBI Asst 2020), Q180 (SBI Clerk 2020), Q226 (RBI Gr B 2019). |
| **5. General Static GK (History, Science, Ecology, Misc)** | **12.0% (15 Qs)** | **History/Wars (5):** Q14 (IBPS PO 2024), Q19 (IBPS Clerk 2023), Q36 (SBI PO 2023), Q49 (RRB PO 2022), Q194 (ESIC UDC 2019).<br>**Science/Ecology/Sports (10):** Q7 (SBI Clerk 2025), Q35, Q37 (SBI PO 2023), Q46 (IBPS Clerk 2022), Q108, Q115–Q116 (SBI PO/Clerk 2021), Q187, Q214, Q237 (2019). |
| **6. Production, Census, Demographics & Rankings** | **10.4% (13 Qs)** | **Commodity/Resource Leaders (7):** Q12 (SBI PO 2025), Q29 (SBI Clerk 2023), Q45 (IBPS Clerk 2022), Q50 (RRB PO 2022), Q110–Q111 (SBI Clerk 2021), Q215 (IDBI AM 2019).<br>**Demographics/Census/Tech (6):** Q11 (SBI PO 2025), Q16 (IBPS PO 2024), Q26 (LIC ADO 2023), Q30 (SBI Clerk 2023), Q31 (SBI PO 2023), Q190 (ESIC UDC 2019). |

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

### 1. PO Mains (SBI PO, IBPS PO, RBI Grade B)
* **Profile:** High analytical density, multi-option traps, and current-affairs-anchored static GK. Pure capital/currency questions are virtually absent (except RBI Grade B Prelims 2019: Q224, Q227–Q228).
* **Distinctive Patterns:**
  * **Global Policy & Corporate Geopolitics:** Q32 (Lafarge–France terrorism charge, SBI PO 2023), Q33 (Visa-free countries Oct/Nov 2023, SBI PO 2023), Q47 (H-1B Visa–US, IBPS PO 2022), Q59 & Q71 (JCB–Japan, SBM–Mauritius, IBPS PO 2021).
  * **Deep Static & Environmental Nuances:** Q31 (smallest minority in Census 2011: Parsi, SBI PO 2023), Q34 (Mastercard logo colors, SBI PO 2023), Q35 (CPCB AQI range for "Poor", SBI PO 2023), Q36 (4th Arab-Israeli War / Yom Kippur War, SBI PO 2023), Q37 (Caracal excluded from IBCA 7 big cats, SBI PO 2023), Q115 (21 zeros in *Kotipakoti*, SBI PO 2021).
  * **Multi-Country/Option Aggregation:** Q12 ("Producing Tea Countries in 2024: All of Above — Kenya, India, China", SBI PO 2025).

### 2. Clerk Mains (SBI Clerk, IBPS Clerk, RBI Assistant, ESIC UDC)
* **Profile:** Direct one-liner factual recall covering statutory HQs, research institutes, company origins, Census 2011 state-level data, and science/history static GK.
* **Distinctive Patterns:**
  * **HQ & Establishment Dates:** Q10 (Prasar Bharati–New Delhi, SBI Clerk 2025), Q13 (Animal Welfare Board–Ballabgarh, IBPS Clerk 2024), Q27 (PCI est. 1966, RBI Asst 2023), Q44 (Wildlife Institute of India–Dehradun, IBPS Clerk 2022), Q162 (Serum Institute–Pune, SBI Clerk 2020).
  * **Brand/CEO & Production Leaders:** Q9 (Osamu Suzuki–Japan, SBI Clerk 2025), Q28–Q29 (Holcim–Switzerland, Cement–China, SBI Clerk 2023), Q45 (Rubber–Kerala, IBPS Clerk 2022), Q110–Q111 (2nd largest tea producer–India, highest renewable water–Brazil, SBI Clerk 2021).
  * **Science & Geography Static:** Q7 (Pluto reclassified 2006, SBI Clerk 2025), Q18 (Cape Horn–Chile, SBI Clerk 2024), Q46 (Isobaric lines–Pressure, IBPS Clerk 2022).

### 3. RRB (RRB PO Mains, RRB Clerk Mains / Office Assistant)
* **Profile:** Most traditional and India-centric tier. Frequently tests **Indian state capitals**, **agricultural/geographical superlatives**, and **straightforward global static facts**.
* **Distinctive Patterns:**
  * **Indian State Capitals & Postal/Admin GK:** Q1 (Gangtok–Sikkim, RRB Clerk 2026), Q5 (Kohima–Nagaland, RRB PO 2025), Q6 (23 Postal Circles, RRB PO 2025), Q17 (Diamond City–Surat, RRB Clerk 2024), Q22 (Home Minister Amit Shah, RRB OA 2023).
  * **Classic Static & Easy Current GK:** Q3 (Sanae Takaichi–Japan, RRB PO 2025), Q4 (Nepal's non-quadrilateral flag, RRB PO 2025), Q23 (highest-valued currency vs INR: Pound, RRB Scale 1 2023), Q49 (A.O. Hume not Governor-General, RRB PO 2022), Q50 (largest wheat producer: China, RRB PO 2022).

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "Old HQ vs. Relocated HQ" Trap:**
   * **Example:** Q13 (IBPS Clerk 2024) asks for the Animal Welfare Board of India (AWBI) HQ. Candidates reflexively mark *Chennai* (its historical HQ), whereas it shifted to **Ballabgarh, Haryana** in 2018. Always verify recent HQ shifts for statutory boards.
2. **The "Stockholm vs. Oslo" Nobel Trap:**
   * **Example:** Q21 (IBPS PO 2023) asks where the **Nobel Peace Prize** is awarded. Five Nobel prizes are awarded in Stockholm, Sweden, but Peace is exclusively awarded in **Oslo, Norway**.
3. **The "2nd / 3rd Place" & Exclusion ("NOT") Trap:**
   * Examiners routinely skip #1 to catch candidates who only memorize toppers: Q43 (*3rd-largest* continent: North America), Q110 (*2nd-largest* tea producer: India), Q190 (*3rd-most* populated country: USA), Q215 (*2nd-largest* tobacco producer: India).
   * Negative-stem traps appear across tiers: Q4 (flag *not* quadrilateral: Nepal), Q37 (*not* in IBCA big cats: Caracal), Q49 (*not* Governor-General: A.O. Hume), Q192 (European country *not* using Euro: Switzerland).
4. **Exact Question Recycling Across Years:**
   * **Nepal's non-quadrilateral flag** appeared in Q231 (Repco Bank Clerk 2019) and resurfaced verbatim in **Q4 (RRB PO Mains 2025)**.
   * **Brazil's capital (Brasilia)** appeared twice in 2020 (Q118, Q176); **Vietnam's capital (Hanoi)** appeared twice in 2019 (Q221, Q235); **Tea production rankings** appeared in Q110 (2021) and Q12 (2025).
5. **Elimination Rule for "Highest-Valued Currency" (Q23):**
   * When asked for the highest-valued currency against INR, eliminate USD and Euro immediately if **Pound Sterling (GBP)**, **Kuwaiti Dinar (KWD)**, **Bahraini Dinar (BHD)**, or **Omani Rial (OMR)** are present.

---

## 5. High-Yield Revision Checklist

* **1. Indian State Capitals & Admin Facts (Especially for RRB & Clerk):**
  * Revise North-Eastern capitals (Sikkim–Gangtok Q1, Nagaland–Kohima Q5) and newer/renamed capitals (Andhra Pradesh–Amaravati Q199).
  * Note India Post structure (23 civilian Postal Circles, Q6) and Indian city sobriquets (Surat–Diamond City Q17, Chennai–Detroit of India Q193).
* **2. "Country-of-Origin" Tracker (Last 6–8 Months Current Affairs):**
  * Whenever a foreign PM/President visits India or takes office (Q2, Q3), a global MNC faces litigation/M&A (Q25, Q28, Q32, Q59, Q71), or an international landmark/summit is in news (Q15, Q18, Q40, Q180), log the **Country, Capital, and Currency**.
* **3. Statutory Bodies, Research Institutes & Relocated HQs:**
  * Memorize exact cities for: AWBI (Ballabgarh, Q13), Prasar Bharati (New Delhi, Q10), Wildlife Institute of India (Dehradun, Q44), TFRI (Jabalpur, Q185), Serum Institute (Pune, Q162), Public Affairs Centre & Indian Institute of Astrophysics (Bengaluru, Q206, Q233), Indian Institute of Biotechnology (Hyderabad, Q222), and PCI establishment year (1966, Q27).
* **4. Census 2011 & Global Production Top-3 Lists:**
  * **Census 2011:** Highest urban population state (Maharashtra, Q30), smallest minority community (Parsi, Q31).
  * **Commodities (Top 2–3, not just #1):** Tea (China, India, Kenya — Q12, Q110), Wheat & Cement (China — Q29, Q50), Tobacco (China, India — Q215), Rubber in India (Kerala — Q45), Renewable water (Brazil — Q111).
* **5. Environment, Science & Global Symbols (PO Mains Differentiators):**
  * CPCB AQI color codes and numerical ranges (Q35), International Big Cat Alliance 7 species (Tiger, Lion, Leopard, Snow Leopard, Puma, Jaguar, Cheetah — *exclude Caracal*, Q37), Pluto dwarf-planet reclassification year (2006, Q7), and unique national flags/nomenclatures (Nepal Q4/Q231, Cooperative Republic of Guyana Q24).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-07 | **Engine:** `gemini-4-hydrogen:medium`
