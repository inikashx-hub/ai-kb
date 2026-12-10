# Subject Pack: distilled-all (Part 1/13 · Oldest-First)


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
## FILE: `distilled/kb/document-bf3fcd-ch10-science-technology-defence-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share (cite… | Q1: Space Missions, Agencies & Private Aerospace — 50 Qs… | Q2: Defence Assets, Missiles, DRDO & Security Forces —… | Q3: Emerging Tech, AI, Cybersecurity, Acronyms & Digital… | Q4: Transport, Railway, Energy & Strategic… | Q5: Military Exercises & Disaster/Maritime Operations —… | Q6: Biotech, Healthcare, Ocean/Polar & Basic Scientific… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: Acronym Letter-Specificity Trap: Examiners rarely… | Q2: Manufacturer vs. Operator Confusion: Questions… | Q3: Commercial Arm vs. Nodal Regulator Confusion in Space: | Q4: "First" & "100%" Milestone Overlap: Examiners test… | Q5: Host Country vs. Participating Country in Exercises… | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 10. Science, Technology & Defence (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

Across **216 questions** spanning 2019–2026, *Science, Technology & Defence* is a high-frequency, current-affairs-driven pillar of Banking & Insurance Mains examinations. However, its internal composition has undergone a sharp structural shift from traditional defence hardware and bilateral drills toward sovereign digital public infrastructure, commercial spaceflight, and artificial intelligence.

| Year | Total Qs | Dominant Thematic Focus & Shift |
| :--- | :---: | :--- |
| **2019** | **61** | **Peak Defence & Infra Cycle:** Heavily skewed toward bilateral/multilateral military exercises (Q156, Q158, Q160, Q165, Q189–Q191, Q195, Q197–Q199), naval/aviation procurements (Q171, Q177, Q196, Q205, Q211–Q213), and green/rail infrastructure (Q157, Q174, Q183, Q185, Q216). |
| **2020** | **10** | **Pandemic-Compressed Cycle:** Focused on DRDO institutional moves (Q146, Q150), Gaganyaan astronaut training & launch pads (Q148–Q149), and naval/air assets (Q151–Q154). |
| **2021** | **24** | **Digital & EV Transition:** Shift toward payment/tracking tech (FASTag RFID Q122, Aarogya Setu Q135), judicial AI (SUPACE Q138), EVs (FAME II Q141), and international space probes (Q124, Q126–Q127, Q137). |
| **2022** | **20** | **Deep Tech, Biotech & Missiles:** Emergence of supercomputing/quantum/crypto (Q103–Q104, Q107, Q110), health/biotech (GM Mustard Q114, ABHA Q117, Omicron Q120), and indigenous naval/missile systems (Q111–Q113, Q116). |
| **2023** | **33** | **Generative AI & Lunar/Orbital Surge:** Explosion of AI/Big Tech launches (ChatGPT Q80, Q98; Google GenAI Q76; Gemini Q89; Threads Q71), ISRO launch vehicles (PSLV-C56 Q72, SSLV-D2 Q82, LVM3-M3 Q86), and naval commissioning (Q70, Q97, Q100). |
| **2024** | **28** | **AI Models, Acronyms & Private Space:** Heavy testing of AI LLMs (Llama 3.1 Q46, SARAH Q50, Phi-3-mini Q51), tech acronyms (LIDAR Q45, Deepfake Q61), and private aerospace (Skyroot Q52, Blue Origin Q55, Project Kuiper Q49). |
| **2025** | **29** | **Sovereign AI & Exercise Resurgence:** Return of major military exercises/relief ops (Zapad Q17, Bright Star Q20, Surya Kiran Q22, La Perouse Q25, Operation Brahma Q36) alongside indigenous AI/digital platforms (AADIVANI Q21, Bhashini Q26, Sayuj Q34, Arattai Q13) and private space/ISRO infra (TLP Q24, Ananth Tech Q32, Agnibaan Q38). |
| **2026** | **11** | **Deep-Ocean Tech & Space Partnerships:** Pivot toward Blue Economy/Ocean tech (Sagar Manthan Q3, Matsya 6000 Q10), Indo-French space ties (TRISHNA/CNES Q1, Q11), and static-linked infrastructure/security (CISF seaports Q2, SCR 100% electrification Q4, New Pamban Bridge Q9). |

---

## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)

Examiners distribute questions across six distinct archetypes:

1. **Space Missions, Agencies & Private Aerospace — 50 Qs (23.1%)**
   * **ISRO Missions & Launch Vehicles:** Chandrayaan-1/-2/-3 (Q6, Q77, Q184), Gaganyaan (Q81, Q148, Q215), Aditya-L1 (Q65), XPoSaT/PSLV-C58 (Q67), PSLV-C56 (Q72), SSLV-D2 (Q82), LVM3-M3 (Q86), Pushpak (Q44), Orbital Venus (Q43), Project Netra (Q192), Third Launch Pad (Q24).
   * **Global & Bilateral Space:** TRISHNA/CNES (Q1, Q11), Gaia/ESA (Q39), JWST (Q115), NASA Psyche/Lucy/Dragonfly/PUNCH/Apollo (Q73, Q137, Q168–Q169, Q207, Q209), Japan SLIM/H-2B/wood satellite (Q53, Q126, Q193), UAE Hope (Q127), China Gaofen-10/RKA (Q106, Q201).
   * **Commercial/Private Space & Agencies:** Antrix (Q16), NSIL (Q182, Q214), IN-SPACe (Q32, Q54), Skyroot Kalam-250 (Q52), Agnibaan SOrTeD (Q38), Blue Origin (Q55), Project Kuiper (Q49), VSSC HQ (Q7), APPLE acronym (Q19), NavIC 'C' (Q92).

2. **Defence Assets, Missiles, DRDO & Security Forces — 48 Qs (22.2%)**
   * **Naval Ships & Submarines:** INS Surat (Q27), INS Nistar (Q30), INS Chennai (Q64), INS Dronacharya (Q69), INS Vikrant (Q70), INS Sindhudhvaj (Q94), INS Vagir (Q97), INS Imphal (Q100, Q177), INS Visakhapatnam (Q111), INS Vela (Q112, Q205), INS Viraat (Q152), INS Khanderi (Q194), GRSE warships (Q171), CGS C-452 (Q151), Naval Ensign Nishaan (Q85).
   * **Missiles, Air Defence & Weaponry:** C-Dome (Q56), Iron Dome (Q75), Pinaka (Q60, Q213), Pralay (Q116), ASMI pistol (Q123), Varuna drone (Q95), Bavar 373 (Q159), Shaheen-II (Q181), Minuteman III (Q200), Strum Ataka (Q211), Apache/Chinook/C-295/Tejas (Q113, Q154, Q164, Q196, Q212).
   * **DRDO, Forces & Static Defence:** CISF seaports (Q2), NSG 1984 (Q14), QTRC Delhi (Q31), Defence PSUs (Q88), DRDO labs/patents/HWT/Mission Shakti (Q144–Q146, Q150, Q162), Navy SSB Kolkata (Q170, Q179), Operation Trident (Q134), Women aviation firsts (Q175, Q204).

3. **Emerging Tech, AI, Cybersecurity, Acronyms & Digital Platforms — 41 Qs (19.0%)**
   * **AI Models & Sovereign Platforms:** AADIVANI (Q21), Bhashini (Q26), Sayuj (Q34), Llama 3.1 (Q46), WHO SARAH (Q50), Phi-3-mini (Q51), Google GenAI/Gemini (Q76, Q89), ChatGPT (Q80, Q98), SUPACE (Q138), AI odd-one-out (Q18), ARTPARK (Q103), AI University UAE (Q202).
   * **Social Media, Apps & Digital Systems:** WAVES OTT (Q8), Arattai/Zoho (Q13), Bluesky (Q28), Meta/Threads/WhatsApp (Q57, Q71, Q101), Siri (Q59), Facebook Bulletin (Q128), TikTok ban (Q172), Aarogya Setu (Q135).
   * **Core Tech, Crypto & Acronyms:** Blockchain/Crypto (Q5, Q110, Q180, Q208), LIDAR (Q45), Deepfake (Q61), ISO/IEC 27001:2022 (Q62), CAPTCHA (Q90), FLOPS (Q107), FASTag RFID (Q122), OTT (Q129), Cloud computing (Q131), AI (Q155), PARAM Shakti (Q104), National Quantum Mission (Q78), 319 Tbps internet (Q140).

4. **Transport, Railway, Energy & Strategic Infrastructure — 34 Qs (15.7%)**
   * **Railways & Bridges:** SCR 100% electrification (Q4), WCR 1st electrified zone (Q142), New Pamban Bridge (Q9), BLW Varanasi solar track (Q35), Kavach (Q47, Q79), Vande Bharat (Q48), EDFC (Q132), Tri-Netra (Q163), Santacruz Wi-Fi (Q174), Cherlopalli-Rapuru tunnel (Q185), Maglev (Q143), Hyperloop (Q188), Delhi Metro waste-to-energy (Q157, Q183, Q216).
   * **Strategic, Road, Telecom & Industrial Infra:** Mig La Pass BRO (Q12), KLI Submarine Cable (Q68), 3D-printed Post Office (Q74), Steel Slag road Surat (Q105), Maitri Bridge (Q206), Pegatron Chennai (Q96), Semiconductor plant (Q119), Nuclear plants (Q15, Q161, Q173), Paste Fill mining (Q40), Bharat NCAP (Q87), CNG tractor (Q125), Seaplane (Q130), IGI ATC tower (Q186), 3D traffic signal (Q187), Air India taxi boat (Q203).

5. **Military Exercises & Disaster/Maritime Operations — 24 Qs (11.1%)**
   * **Bilateral/Multilateral Drills:** Zapad (Q17), Bright Star (Q20), Surya Kiran (Q22), La Perouse (Q25), Nomadic Elephant (Q29), Yudh Abhyas (Q37), Dustlik (Q102), Tiger Triumph (Q147), Malabar (Q153, Q158), Garuda (Q156), TSENTR (Q160), Pitch Black (Q165), Sunrise-2 (Q167), Simbex (Q178), IMBEX (Q189), Mitra Shakti (Q190), Ekuverin (Q191), Chang Thang (Q195), Him Vijay (Q197), Vajra Prahar (Q198), Shinyuu Maitri (Q199), Chinese fleet review (Q176).
   * **Disaster Relief Ops:** Operation Brahma—Myanmar earthquake (Q36).

6. **Biotech, Healthcare, Ocean/Polar & Basic Scientific Research — 19 Qs (8.8%)**
   * **Ocean & Polar:** Sagar Manthan/GRSE (Q3), Matsya 6000 (Q10), IIT Madras shallow wave basin (Q23), NCPOR Antarctica (Q66).
   * **Medical, Biotech & Agri-Tech:** BHISHM cubes (Q41), IASST (Q42), iNCOVACC Bharat Biotech (Q84), ICMR entomologists (Q109), GM Mustard (Q114), ABHA app (Q117), Omicron (Q120), IISR black pepper (Q91), Nano Urea IFFCO (Q139), Indian Brain Atlas IIIT-H (Q166).
   * **Astronomy & Physics:** CSIR (Q58), Green Comet C/2022 E3 (Q83), RF23 IIT Madras (Q99), LHC Switzerland (Q108), ILMT Uttarakhand (Q118).

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Parameter | PO Mains (IBPS PO, SBI PO) | Clerk Mains (IBPS Clerk, SBI Clerk) | RRB Mains (Scale 1/PO & Clerk/OA) |
| :--- | :--- | :--- | :--- |
| **Question Depth** | **Multi-layered & Analytical:** Tests partnerships, operational specs, or "which is NOT correct" elimination (Q18, Q38–Q39, Q74, Q97–Q98, Q115–Q116). | **Fact-Dense & Granular:** Tests exact project costs, orbital days, island counts, and commissioning dates (Q24, Q26, Q65, Q67–Q68, Q93). | **Direct One-Liners:** Focuses on single-attribute recall—founders, parent firms, host countries, and full forms (Q6–Q9, Q20–Q21, Q50–Q57). |
| **Core Focus** | Bilateral space/tech tie-ups (Q1, Q11), advanced defence classes (Q97, Q100), industrial/mining tech (Q40, Q113–Q114), and conceptual tech (Q5, Q45). | Military exercises (Q22, Q25, Q29), naval vessels (Q27, Q30, Q64, Q70, Q94, Q112), DRDO/BRO locations (Q12, Q31, Q35), and tech acronyms (Q92, Q107, Q122, Q141). | Static space/defence anchors (Q6–Q7, Q134), AI/app launches (Q50–Q51, Q117, Q131), and flagship national infra/missions (Q8–Q9, Q79, Q81). |
| **Trap Level** | High—mixes regulators/tech tools (Q18) or asks exact numerical ranges/distances (Q115–Q116). | Moderate—tests close numerical figures (Q24, Q65, Q68) or similar-sounding INS ships. | Low—straightforward recall with minimal distractor complexity. |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **Acronym Letter-Specificity Trap:** Examiners rarely ask for the full expansion of an acronym; instead, they isolate a single middle/end letter.
   * *Examples:* "R" in LIDAR (Q45), "S" in SARAH (Q50), "P" in CAPTCHA (Q90), "C" in NavIC (Q92), "O" in FLOPS (Q107), "C" in ICE (Q141), "A" in APPLE (Q19).
   * *Elimination Rule:* Memorize exact word-for-word expansions of tech/space acronyms; eliminate options that swap nouns for verbs (e.g., *Constellation* vs. *Communication* in NavIC).
2. **Manufacturer vs. Operator Confusion:** Questions frequently swap the **user** (Indian Navy/IAF/ISRO) with the **builder/designer** (GRSE, MDL, CSL, L&T, Boeing, Tata).
   * *Examples:* Sagar Manthan built by GRSE (Q3), INS Vikrant by Cochin Shipyard (Q70), INS Visakhapatnam/Vela by MDL (Q111, Q205), CGS C-452 by L&T (Q151), C-295 by Tata Advanced Systems (Q113), Apache/Chinook by Boeing (Q154, Q212).
   * *Elimination Rule:* Match shipyards to vessel class—MDL (submarines/destroyers like Scorpene/P15B), CSL (aircraft carrier), GRSE (research vessels/smaller warships).
3. **Commercial Arm vs. Nodal Regulator Confusion in Space:**
   * *Examples:* Antrix (Q16) vs. NSIL (Q182, Q214) vs. IN-SPACe (Q32, Q54).
   * *Elimination Rule:* **IN-SPACe** = nodal/authorizing agency for private players; **NSIL** & **Antrix** = commercial arms of ISRO.
4. **"First" & "100%" Milestone Overlap:** Examiners test chronological "firsts" against recent updates.
   * *Examples:* 1st fully electrified railway zone was **West Central Railway** (Q142, 2021), whereas **South Central Railway** hit 100% in July 2026 data (Q4). Similarly, distinguish *world's* 1st 3D-printed rocket (Agnibaan SOrTeD, Q38) from *India's* 1st 3D-printed post office (L&T + IIT Madras, Q74).
5. **Host Country vs. Participating Country in Exercises:** In multilateral drills like *Zapad* (Russia/Belarus, Q17), *Bright Star* (Egypt, Q20), *La Perouse* (hosted by France, Q25), and *TSENTR* (Russia, Q160), options often include participating nations (like India or the US) as distractors for the host.

---

## 5. High-Yield Revision Checklist

* **ISRO & Private Space:**
  * Upcoming/Recent Missions: *TRISHNA* (ISRO + CNES France), *Orbital Venus* (2028), *Pushpak* (Chitradurga), *Gaganyaan* (400 km orbit, 3 crew), *Aditya-L1* (16 days Earth-bound), *XPoSaT* (PSLV-C58, 60th mission).
  * Private Sector & Infra: *Third Launch Pad* (SDSC Sriharikota, Rs 3,984.86 cr), *Ananth Technologies* (1st private satellite broadband via IN-SPACe), *Agnibaan SOrTeD* (3D-printed engine), *Skyroot* (Kalam-250).
  * Global Space: *Gaia* (ESA), *SLIM* (Japan), *Project Kuiper* (Amazon), *Blue Origin NS-25* (Gopi Thotakura / Jeff Bezos).
* **Defence Hardware, DRDO & Forces:**
  * Naval Vessels: *INS Surat*, *INS Nistar* (1st indigenous Diving Support Vessel), *INS Vagir* (Project 75 Kalvari), *INS Imphal* (Project 15B), *Matsya 6000* & *Sagar Manthan* (GRSE).
  * DRDO & Security: *QTRC* (Delhi), *Pinaka* (MBRL), *Pralay* (150–500 km), *CISF* (seaport security), *NSG* (est. 1984), *Defence PSUs* (BEL, BDL, MIDHANI—exclude BHEL).
* **Military Exercises & Relief Ops (2024–2026):**
  * *Operation Brahma* (Myanmar earthquake relief), *Zapad* (Russia-Belarus), *Bright Star* (Egypt), *Surya Kiran* (Nepal), *Nomadic Elephant* (Mongolia), *Yudh Abhyas* (US, Rajasthan), *La Perouse* (France + 8 nations).
* **AI, Sovereign Digital Platforms & Tech Acronyms:**
  * Indian Platforms: *AADIVANI* (MoTA tribal AI), *Bhashini* (22 languages), *Sayuj* (STPI startup AI), *WAVES* (Prasar Bharati OTT), *Arattai* (Zoho).
  * Global AI & Tech: *SARAH* (WHO), *Phi-3-mini* (Microsoft), *Llama 3.1* (Meta), *Gemini* (Google), *ChatGPT* (OpenAI).
  * Must-Know Acronyms: *LIDAR*, *CAPTCHA*, *NavIC*, *FLOPS*, *RFID*, *FAME-ICE*, *ISO/IEC 27001:2022*.
* **Strategic & Rail Infrastructure:**
  * *Mig La Pass* (BRO Project Himank, highest motorable road), *New Pamban Bridge* (1st vertical lift sea bridge), *BLW Varanasi* (removable solar panels between tracks), *Kavach* (Automatic Train Protection), *KLI Cable* (Kochi to 11 Lakshadweep islands), *SCR* (100% rail electrification, July 2026).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-07 | **Engine:** `gemini-4-hydrogen:medium`
