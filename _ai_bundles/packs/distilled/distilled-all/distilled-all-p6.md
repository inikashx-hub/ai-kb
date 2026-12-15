# Subject Pack: distilled-all (Part 6/13 · Oldest-First)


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
## FILE: `distilled/kb/document-bf3fcd-ch09-mous-partnerships-acq-a13df2-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share | Q1: Banking, Fintech & Insurance Partnerships — 42 Qs… | Q2: Bilateral/Multilateral Agreements, Trade Deals & MDB… | Q3: Corporate, Defence, Energy & Tech Partnerships — 24… | Q4: M&A, Equity Stakes, Bank Amalgamations & Rebranding… | Q5: Govt–Academia–Institutional Collaborations &… | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: The "Swapped PSB / DFI Pair" Trap | Q2: The "Multilateral Lender Role" Trap (World Bank vs… | Q3: The "Parent Group vs. Operating Subsidiary" Trap | Q4: The "Similar Trade Pact / Acronym" Trap | Q5: The "Second-Order Metric" Trap (Cost, Tenure, or… | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 9. MoUs, Partnerships & Acquisitions (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

Chapter 9 comprises **135 questions** across 2019–2026, making it one of the highest-yielding Current Affairs chapters in banking and regulatory Mains exams.

| Year | Q Count | Share | Q# Range | Dominant Thematic Focus |
| :--- | :---: | :---: | :---: | :--- |
| **2026** | 6 | 4.4% | Q1–Q6 | RBI 9.99% equity caps, PSB–defence/AI/M&A MoUs, UPI merchant expansion |
| **2025** | 18 | 13.3% | Q7–Q24 | Defence/shipbuilding indigenization, IIT/NITI tech portals, ADB loans, CEPA/ECTA |
| **2024** | 16 | 11.9% | Q25–Q40 | Green/blue finance ($500M IFC lines), PSB–DFI co-lending, critical minerals, UPI |
| **2023** | 24 | 17.8% | Q41–Q64 | EV financing ($1B SIDBI–WB), Tata Group restructuring, decarbonization, FTAs |
| **2022** | 15 | 11.1% | Q65–Q79 | Mega M&As (ZEE–Sony, HSBC–L&T), corporate rebranding, EVs, sports tie-ups |
| **2021** | 18 | 13.3% | Q80–Q97 | Insurtech/fintech tie-ups, EV manufacturing, social impact bonds, rebranding |
| **2020** | 9 | 6.7% | Q98–Q106 | PSB mega-amalgamation, ed-tech/skill tie-ups, healthcare/infra acquisitions |
| **2019** | 29 | 21.5% | Q107–Q135 | Bank/NBFC mergers, ADB/World Bank state loans, co-branded cards, sponsorships |

**Structural Shift (2019 → 2026):**
* **2019–2020** prioritized domestic bank amalgamations (Q98, Q120, Q128, Q130), state-level ADB/World Bank infra loans (Q110, Q111, Q134), and brand ambassador/sports tie-ups (Q118, Q119, Q123).
* **2021–2023** pivoted sharply toward **EV ecosystems** (Q53, Q55, Q66, Q69, Q85, Q90), **corporate consolidation & rebranding** (Q56, Q72, Q75, Q79, Q92), and **bilateral FTAs** (Q41, Q57).
* **2024–2026** reflects India’s strategic priorities: **UPI globalization via NIPL** (Q3, Q20, Q36), **defence & space co-production** (Q8, Q15, Q21, Q27, Q39), **critical minerals** (Q35), **green/renewable co-lending** (Q28, Q37, Q38), and **AI/digital public infrastructure** (Q6, Q11).

---

## 2. Question-Setting Archetypes & Exact Share

All 135 questions fall into five distinct archetypes:

1. **Banking, Fintech & Insurance Partnerships — 42 Qs (31.1%)**
   * *Scope:* Co-branded credit cards, co-lending MoUs, bancassurance, UPI cross-border tie-ups, and AI/digital banking collaborations.
   * *Exact Q#s:* Q2, Q3, Q5, Q6, Q7, Q12, Q19, Q20, Q22, Q25, Q34, Q36, Q37, Q38, Q44, Q47, Q49, Q51, Q53, Q55, Q69, Q70, Q73, Q78, Q82, Q84, Q87, Q88, Q90, Q99, Q100, Q102, Q105, Q108, Q123, Q124, Q126, Q127, Q129, Q131, Q133, Q135.

2. **Bilateral/Multilateral Agreements, Trade Deals & MDB Loans — 30 Qs (22.2%)**
   * *Scope:* FTAs (CEPA/ECTA), World Bank/ADB/IFC loan lines, ISRO international pacts, and country-to-country mineral/agri/defence MoUs.
   * *Exact Q#s:* Q4, Q8, Q9, Q13, Q16, Q17, Q18, Q23, Q24, Q27, Q28, Q32, Q35, Q39, Q41, Q57, Q60, Q76, Q80, Q81, Q83, Q95, Q97, Q104, Q107, Q110, Q111, Q122, Q125, Q134.

3. **Corporate, Defence, Energy & Tech Partnerships — 24 Qs (17.8%)**
   * *Scope:* B2B manufacturing JVs, aviation/defence production transfers, decarbonization pacts, IT contracts, and unicorn/infra deals.
   * *Exact Q#s:* Q15, Q21, Q26, Q29, Q33, Q42, Q46, Q48, Q50, Q58, Q59, Q61, Q62, Q66, Q71, Q85, Q86, Q89, Q106, Q109, Q113, Q114, Q116, Q117.

4. **M&A, Equity Stakes, Bank Amalgamations & Rebranding — 22 Qs (16.3%)**
   * *Scope:* RBI-approved bank stake acquisitions (up to 9.99%), CCI merger approvals, PSU/bank amalgamations, IPO stake sales, and brand renamings.
   * *Exact Q#s:* Q1, Q30, Q43, Q56, Q63, Q64, Q65, Q72, Q74, Q75, Q77, Q79, Q92, Q93, Q98, Q101, Q112, Q115, Q120, Q128, Q130, Q132.

5. **Govt–Academia–Institutional Collaborations & Sports/Brand Sponsorships — 17 Qs (12.6%)**
   * *Scope:* Ministries/NITI Aayog partnering with IITs/IISc/universities, ed-tech tie-ups, and BCCI/IOA/marathon sponsorships.
   * *Exact Q#s:* Q10, Q11, Q14, Q31, Q40, Q45, Q52, Q54, Q67, Q68, Q91, Q94, Q96, Q103, Q118, Q119, Q121.

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Exam Tier | Q Count (Share) | Question Complexity & Examiner Focus |
| :--- | :---: | :--- |
| **PO Mains** *(IBPS PO, SBI PO, RRB PO/Scale 1)* | **53 Qs (39.3%)** | **Granular & Quantitative:** Tests exact stake caps (Q1, Q43: 9.99%; Q74: 6%), deal valuations (Q75: $425M; Q71: ₹60,000 cr; Q132: ₹31 cr), loan amounts & program names (Q23: $350M ADB SMILE; Q28: $500M Axis–IFC; Q32: $500M HDFC–IFC), statement-based MoUs (Q62: IBM–IndiaAI), and JV founding partners (Q131: RXIL). |
| **Clerk Mains** *(SBI Clerk, IBPS Clerk, RRB Clerk/OA)* | **60 Qs (44.4%)** | **Direct Partner Identification:** One-liner "Who partnered with whom?" format focusing on flagship portals/initiatives (Q11: IIT Madras VISTAAR; Q8: ISRO–ESA; Q21: TASL–Dassault; Q36: GPay–NPCI), PSB–DFI co-lending (Q37, Q38), FTAs (Q16, Q57), and sponsorships (Q14, Q40). Occasionally tests exact counts/costs (Q13: ₹391 cr; Q56: 7 firms). |
| **RRB** *(Subset of PO/Clerk above: 8 PO + 9 Clerk/OA)* | **17 Qs (12.6%)** | **Rural, Agri, MSME & Domestic Focus:** Heavily skewed toward rural/SHG financing (Q32), agri-tech & cooperatives (Q30: IFFCO; Q48: Amazon Kisan–ICAR; Q87: Dvara–IFFCO Tokio cattle tag), MSME/aviation SMEs (Q33: Airbus–SIDBI), domestic cards/apps (Q47, Q88, Q89), and water/dam institutes (Q31: Jal Shakti–IISc). |
| **Regulatory / Insurance / Other** *(RBI Gr B/Asst, LIC, NABARD, ESIC)* | **22 Qs (16.3%)** | **Policy, Infra & Financial Inclusion:** Focuses on industry-academia sustainability schools (Q51), overseas corporate capex (Q50), bilateral aid/ports (Q107, Q122, Q125), and bank/NBFC mergers (Q120, Q128). |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **The "Swapped PSB / DFI Pair" Trap**
   * *Pattern:* Examiners frequently test near-identical MoUs signed in the same window by different PSBs or DFIs.
   * *Examples:* **PNB** signed with **IREDA** for renewable energy (Q37), whereas **Bank of Baroda** signed with **REC** for power/infra (Q38). Similarly, **LIC** got RBI nod for **9.99% in ICICI Bank** (Q1), while **SBIFML** got **9.99% in IndusInd Bank** (Q43).
   * *Elimination Rule:* Anchor each PSB to its specific DFI/target partner (PNB–IREDA; BoB–REC; BoB–Mizuho Q5; PNB–BHASHINI Q6).

2. **The "Multilateral Lender Role" Trap (World Bank vs. ADB vs. IFC)**
   * *Pattern:* Mixing up which multilateral institution funded which sector or entity.
   * *Examples:* **World Bank** backs sovereign/state resilience, DIPAM advisory, and SIDBI/NITI EV risk-sharing funds (Q53, Q55, Q69, Q81, Q104, Q134). **ADB** backs sovereign logistics (SMILE, Q23), Pacific private-sector ocean impact (Q24), and state power/road corridors (Q110, Q111). **IFC** (World Bank's private-sector arm) specifically funds **private Indian banks/HFCs** like Axis Bank (Q28) and HDFC (Q32, Q95).
   * *Elimination Rule:* If the borrower is a **private bank/HFC**, eliminate ADB and default to **IFC**; if it is a **state govt or SIDBI guarantee fund**, choose **World Bank** or **ADB** based on sector.

3. **The "Parent Group vs. Operating Subsidiary" Trap**
   * *Pattern:* Options list both the parent conglomerate and the specific subsidiary.
   * *Examples:* **NPCI International (NIPL)** handles cross-border UPI deals (Q3, Q20, Q36), not domestic NPCI alone; **Tata Advanced Systems (TASL)** signed the Dassault Rafale deal (Q21), **Tata Sons** bought Tejas Networks (Q93), **Tata Group** bought Wistron (Q63), and **Tata Projects** won the Parliament bid (Q106); **Reliance Industries** owns Campa (Q40).
   * *Elimination Rule:* Match the vertical to the exact legal entity (Defence = TASL; Infra = Tata Projects; UPI Global = NIPL).

4. **The "Similar Trade Pact / Acronym" Trap**
   * *Pattern:* Confusing India’s recent FTAs by acronym or anniversary milestone.
   * *Examples:* **CEPA** (3rd anniversary in Feb 2025; Business Council in Feb 2023) is always **UAE** (Q16, Q41), whereas **ECTA** is always **Australia** (Q9, Q57).
   * *Elimination Rule:* Lock **CEPA = UAE** and **ECTA = Australia**; do not confuse with EFTA.

5. **The "Second-Order Metric" Trap (Cost, Tenure, or Purpose)**
   * *Pattern:* Instead of asking *who* signed the deal, PO/Clerk Mains increasingly ask *what* the deal value, tenure, or specific purpose is (Q13: ₹391 cr India–EU Marine Plastic; Q29: 15-year TCS deal; Q32: SHG microloans; Q56: 7 Tata Steel metal firms; Q75: $425M HSBC–L&T).
   * *Elimination Rule:* Never memorize only the two signing parties—always note the **₹/$ figure, % stake, tenure, or exact sub-program name**.

---

## 5. High-Yield Revision Checklist

* **RBI Equity & Bank M&A Approvals:** Memorize all RBI-approved **9.99% stake** acquisitions (Q1: LIC–ICICI; Q43: SBIFML–IndusInd), bank-fintech/M&A MoUs (Q5: BoB–Mizuho; Q6: PNB–BHASHINI; Q2: PNB–Indian Army cards), and major CCI/NCLT mergers (Q56, Q72, Q75, Q98).
* **UPI & Payment Globalization (NIPL):** Track every country/platform partnered with NIPL for UPI merchant/remittance corridors (Q3: Uzbekistan; Q20: UPU; Q36: GPay).
* **Multilateral Loan Matrix (ADB / World Bank / IFC):** Maintain a 3-column table separating **IFC** (private bank lines: Axis Q28, HDFC Q32/Q95), **ADB** (SMILE $350M Q23, Frontier Seed Q24, state power/roads Q110/Q111), and **World Bank** (SIDBI EV $1B Q53/Q55, state resilience Q134).
* **PSB–DFI Co-Lending Pairs:** Revise exact pairings—PNB–IREDA (Q37), BoB–REC (Q38), SIDBI–IPPB (Q44), Airbus–SIDBI (Q33), IEPFA–IPPB (Q7, Q19).
* **Strategic Defence, Space & Critical Minerals:** Focus on indigenization and bilateral tech MoUs (Q8: ISRO–ESA; Q15: GRSE–Kongsberg Norway; Q21: TASL–Dassault; Q27: India–Japan UNICORN mast; Q35: KABIL–CAMYEN Argentina; Q39: ISRO–Mauritius).
* **IIT/IISc & Ministry Flagship Portals:** Note every academic-government tech launch (Q10: NITI–IIMB GearShift; Q11: MoA&FW–IIT Madras VISTAAR; Q31: Jal Shakti–IISc Dams; Q51: Kotak–IIT Kanpur KSS).
* **Trade Agreements & Rebrands:** Verify **CEPA (UAE)** vs. **ECTA (Australia)** milestones (Q9, Q16, Q41, Q57) and major corporate rebrandings/ownerships (Q40: Campa–RIL; Q66: Hero–Vida; Q79: Grofers–Blinkit; Q92: Magma–Poonawalla).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-07 | **Engine:** `gemini-4-hydrogen:medium`
