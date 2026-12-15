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
## FILE: `distilled/kb/document-bf3fcd-ch02-banking-financial-awareness-pattern.md`
<!-- Q-MAP: Q1: Chapter Weightage & Year-by-Year Shift (2019–2026) | Q2: Question-Setting Archetypes & Exact Share | Q1: Regulatory Norms, Thresholds, Limits & Capital… | Q2: Digital Payments, FinTech, UPI & Cyber Security… | Q3: Banking Structure, Mergers, HQs, Ownership &… | Q4: Capital Markets, SEBI, Mutual Funds, Bonds &… | Q5: Financial Acronyms, Terminology, Legal Acts &… | Q6: Insurance, Pension, Small Savings & Social Security… | Q7: Meta-References & Quiz Placeholders (~6% | ~40 Qs) | Q3: Exam-Tier Differences (PO Mains vs. Clerk Mains vs… | Q4: Recurring Examiner Traps & Elimination Rules | Q1: Negative / Exclusion Framing ("NOT / Cannot / Not… | Q2: Middle-Letter Acronym Traps: | Q3: Regulator & Institution Misattribution (RBI vs. SEBI… | Q4: Threshold & Entity-Type Cross-Contamination: | Q5: High-Yield Revision Checklist -->

# Pattern Analysis: 2. Banking & Financial Awareness (document)

## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)

Chapter 2 contains **642 entries** spanning **2019 to 2026** (including ~40 exam-overview/quiz-reference placeholders such as Q56, Q125, Q144, Q289, Q312–313, Q316–318, Q322–329, Q384, Q426–435, Q487, Q506, Q534, Q544–545, Q581, Q583, Q612, leaving ~600 substantive questions).

| Year | Qs Count (Q# Range) | Dominant Thematic Focus & Shift |
| :--- | :--- | :--- |
| **2019** | **158 Qs** (Q485–Q642) | **PSB Mergers & Insurance Boom:** Heavy testing of PSB amalgamations (Q491, Q496, Q503, Q507, Q525, Q594, Q605), insurance concepts/acronyms from LIC ADO/AAO/NIACL AO (Q501–524, Q585–586, Q595), NPA resolution/Project Sashakt (Q541–542), and early SFB/Payments Bank norms (Q493, Q526, Q530–531). |
| **2020** | **65 Qs** (Q420–Q484) | **Digital Transition & Bank Consolidation:** Digital banking launches (Q423, Q451, Q453, Q457, Q459, Q472 Positive Pay), SBI/OBC/Allahabad mergers (Q464, Q473, Q475), and static ownership/HQs (Q455–456, Q469, Q474). |
| **2021** | **108 Qs** (Q312–Q419) | **COVID-19 Relief & Fintech Apps:** Pandemic loan/moratorium rules (Q354, Q381, Q390), NARCL/Bad Bank inception (Q341, Q364), bank app launches (Q346–350, Q379, Q388, Q400 e-RUPI, Q415 UPI AutoPay), and NUE/SFB/PB capital caps (Q353, Q359, Q361, Q366). |
| **2022** | **67 Qs** (Q245–Q311) | **Cross-Border Rupee Trade & SEBI Reforms:** Special Vostro Accounts (Q277), cross-border UPI (Q287), Social Stock Exchange & REIT/InvIT/IPO rules (Q275–276, Q279, Q281), NARCL (Q248, Q296), and e-BG/Green/Wildlife bonds (Q264, Q271, Q301). |
| **2023** | **95 Qs** (Q150–Q244) | **NBFC Scale-Based Regulation & Legal Acts:** NBFC layers & NOF norms (Q199, Q214, Q216), Digital Lending/Tokenisation/DPI (Q169–170, Q193–194, Q209), FinInfluencers/SSE (Q196, Q226), and statutory Acts (Q234–238, Q242 PMLA). |
| **2024** | **73 Qs** (Q77–Q149) | **Global UPI, HFCs & D-SIIs:** Project Nexus & Peru UPI (Q98, Q117), HFC liquidity/deposit ceilings (Q82, Q96), D-SIIs (Q78, Q137), UPI123Pay/UPI Lite/TReDS/DRT limits (Q86, Q108, Q122, Q147), and Slice–NESFB merger/SFB-to-Universal Bank (Q87, Q119). |
| **2025** | **54 Qs** (Q23–Q76) | **AI Fraud Tools, UPI Globalisation & Social Security:** MuleHunter.AI (Q71), UPI in Namibia/Singapore PayNow (Q42–43, Q61, Q66), NPS Vatsalya & EPFO Rs 5L limit (Q25, Q45), ATM fee Rs 23 (Q68), TReDS 5 platforms (Q47), and SEBI *Dharohar* (Q64). |
| **2026** | **22 Qs** (Q1–Q22) | **AI Banking, Cyber Scams & Core Static Revival:** Digital Arrest Scam (Q3), Slice SFB AI phygital branch (Q17), Pension Sahayak (Q18), BHIM 20 languages & 11 UPI countries (Q12, Q20), alongside classic static banking (Q1 CBI–RRB, Q6 CKYCR, Q11 RTGS UTR, Q13 Basel III LCR, Q15–16, Q21–22). |

**Key Macro Shift:** Between 2019 and 2026, examiner focus shifted from **PSB mergers and basic banking/insurance definitions** (2019–2020) toward **RBI/SEBI regulatory micro-thresholds, NBFC/HFC tiers, cross-border UPI, and AI-driven banking/fraud prevention** (2023–2026), while retaining a steady ~30–35% core of static banking structure and statutory limits.

---

## 2. Question-Setting Archetypes & Exact Share

1. **Regulatory Norms, Thresholds, Limits & Capital Ratios (~26% | ~165 Qs)**
   - Tests exact numerical caps, minimum net-owned funds (NOF), CAR/LCR, age/tenure rules, and fee/penalty revisions.
   - *Cited Examples:* Q10 (12-digit UAN), Q11 (22-char RTGS UTR), Q25 (EPFO Rs 5L), Q45 (NPS Vatsalya no max limit), Q46 (MSE guarantee Rs 10cr), Q68 (ATM fee Rs 23), Q76 (LAB Rs 5cr), Q80 (MSME Rs 1cr/5cr), Q86 (UPI123Pay Rs 10k / UPI Lite Rs 5k), Q91 & Q216 (NBFC NOF Rs 10cr), Q93 (UCB CAR 9%), Q108 & Q147 (DRT Rs 20L), Q118 & Q130 (inoperative account 24 months/2 yrs), Q193–194 (NFC Rs 5,000 / UPI ATM Rs 10,000), Q242 (PMLA 10%), Q359 (SFB CAR 15%), Q366 & Q530 (Payments Bank Rs 1L), Q493 & Q526 (SFB capital Rs 200cr / Rs 100cr).

2. **Digital Payments, FinTech, UPI & Cyber Security (~16% | ~103 Qs)**
   - Covers NPCI rails, international UPI tie-ups, digital banking apps, tokenisation, AI tools, and cyber-fraud terms.
   - *Cited Examples:* Q3 (Digital Arrest Scam), Q12 (BHIM 20 languages), Q17 (Slice SFB AI branch), Q18 (Pension Sahayak), Q20, Q42, Q61, Q66, Q98 & Q117 (UPI global expansion: 11 countries, PayNow, Namibia, Project Nexus, Peru), Q35 (AePS/NPCI), Q43 & Q231 (PhonePe/GPay share), Q71 (MuleHunter.AI), Q102 & Q169 (Tokenisation), Q142 (Hello UPI), Q178 (NPCI products), Q201 (Vishing), Q271 (e-BG), Q400 (e-RUPI), Q415 (UPI AutoPay), Q472 (Positive Pay).

3. **Banking Structure, Mergers, HQs, Ownership & Shareholding (~15% | ~96 Qs)**
   - Tests institutional counts, RRB sponsorship, domestic/international HQs, D-SIIs, and stakeholdings.
   - *Cited Examples:* Q1, Q48, Q213 & Q560 (RRB sponsorship & 50:15:35 split), Q7, Q21–22, Q40, Q455, Q474 & Q587–588 (HQs), Q49 (SIDBI 20.85% GoI), Q78 & Q137 (D-SIIs), Q87 (Slice–NESFB merger), Q126 (43 RRBs, 12 PSBs, 2 LABs, 12 SFBs), Q221 & Q249 (SBI stake in Yes Bank), Q309, Q464, Q491, Q503, Q507, Q594 & Q605 (PSB mergers), Q310 & Q469 (Jio Payments Bank 30% SBI / 70% RIL).

4. **Capital Markets, SEBI, Mutual Funds, Bonds & Bad-Loan Resolution (~14% | ~90 Qs)**
   - Covers stock exchanges, SGBs, ETFs, Masala/Green/Electoral bonds, IPO/QIP norms, and ARCs/NARCL.
   - *Cited Examples:* Q26 (ICEX exit), Q30 (UTI 1963), Q33, Q305, Q358, Q448 & Q637 (SGB), Q58 (CDSL/BSE), Q60 (ELSS 3 yrs), Q131, Q135 & Q219 (Green/AT1/Infra bonds), Q151 & Q320 (Electoral bonds), Q196, Q275 & Q590 (Social Stock Exchange), Q203, Q217, Q248, Q296 & Q364 (NARCL/Bad Bank), Q223 (First ETF 2002), Q279 & Q281 (SEBI NSE Prime/IPO), Q553 (Convertible debentures), Q613 & Q639 (Kerala Masala Bond), Q621 (Perpetual bond).

5. **Financial Acronyms, Terminology, Legal Acts & Committees (~13% | ~84 Qs)**
   - Focuses on single-letter expansions, risk/market terms, statutory Acts, and RBI expert panels.
   - *Cited Examples:* Q9 (DRDA), Q14, Q179 & Q264 (ESG), Q28 (NHIS), Q74 (IDPMS), Q77 (NBSL), Q124 (CVV), Q177 (PACS), Q211 (ETF), Q234–238 (BR/Contract/NI/Housing Acts), Q253 & Q477 (FEMA 1999), Q284 (PJ Nayak Committee), Q288 (CCPS), Q295 (ICCW), Q306 (PRAN), Q383 (Janakiraman Committee), Q411–413 (NOHFC, QIP, GRIHA), Q445 (DLT), Q476 (CERSAI/SARFAESI), Q488, Q494 & Q627 (SFIO), Q555 & Q578 (Material alteration), Q616, Q624 & Q630 (Operational/Systematic/Interest rate risk).

6. **Insurance, Pension, Small Savings & Social Security (~10% | ~64 Qs)**
   - Covers IRDAI norms, life/health insurance products, EPFO, NPS, PPF, SCSS, and government schemes.
   - *Cited Examples:* Q18 (Pension Sahayak), Q23 & Q72 (GMS), Q27 (NPS 2009), Q45 (NPS Vatsalya), Q50 & Q57 (Small Savings/SCSS 3 yrs), Q51 (LIC Saral Jeevan Bima Rs 5L), Q111 & Q254 (Health insurance max age 65), Q113, Q302 & Q368 (PPF rules), Q158 (Insurance for Everyone 2047), Q180 (RPLI), Q363 (PMJJBY), Q461 (APY/PFRDA), Q501–524 (LIC ADO insurance principles/products).

7. **Meta-References & Quiz Placeholders (~6% | ~40 Qs)**
   - Compilation markers and course/quiz pointers (e.g., Q56, Q125, Q144, Q289, Q312–344 placeholders, Q384, Q426–435, Q487, Q506, Q534, Q544–545, Q581, Q583, Q612).

---

## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)

| Dimension | PO Mains (SBI PO / IBPS PO) | Clerk Mains (SBI Clerk / IBPS Clerk) | RRB (PO / Scale 1 / Clerk Mains) |
| :--- | :--- | :--- | :--- |
| **Core Testing Style** | Policy mechanics, regulatory ratios, multi-statement/exclusion traps, and statutory Acts. | High-volume factual recall, exact numerical limits, recent product launches, and acronyms. | Rural/agri-banking, SHGs, NABARD, basic static definitions, and straightforward abbreviations. |
| **Representative Questions** | **IBPS PO Mains 2026:** Q1 (CBI no RRB), Q2 (TDS), Q6 (CKYCR/CERSAI).<br>**SBI PO Mains 2026:** Q11 (RTGS UTR), Q13 (Basel III LCR), Q15 (Mitsui), Q21–22 (IIB/BNP Paribas HQs).<br>**IBPS PO Mains 2024:** Q91–96 (NBFC NOF, F&O limit, UCB CAR, DRI Rs 15k, HFC 1.5x NOF), Q98 (Project Nexus), Q108 (DRT Rs 20L).<br>**SBI PO Mains 2023:** Q234–238 (Legal Acts), Q240 (FRB capital), Q242 (PMLA 10%), Q244 (DICGC 46.3%). | **SBI Clerk Mains 2025:** Q43 (PhonePe), Q45 (NPS Vatsalya), Q47 (TReDS 5 platforms), Q49 (SIDBI 20.85%), Q51 (Saral Jeevan Bima Rs 5L), Q57 (SCSS 3 yrs), Q60 (ELSS 3 yrs), Q66 (Namibia UPI).<br>**IBPS Clerk Mains 2025:** Q23 (GMS 1–3 yrs), Q25 (EPFO Rs 5L), Q30 (UTI 1963), Q32 (SCORES/SEBI).<br>**SBI Clerk Mains 2024:** Q126 (Banking counts), Q129 (E-way bill Rs 50k), Q134 (Greenwashing), Q148 (Fino PB). | **RRB Clerk Mains 2026:** Q7 (Indian Bank HQ), Q8 (SHG min members), Q9 (DRDA 'A'), Q10 (12-digit UAN).<br>**RRB Clerk Mains 2024:** Q112 (SHG fund sources), Q113 (PPF), Q114 (NABARD e-KCC), Q115 (DEA Fund no time limit).<br>**RRB Scale 1 Mains 2024:** Q117 (Peru UPI), Q118 (Inoperative 24 months), Q119 (SFB to Universal Bank), Q122 (TReDS–GST), Q124 (CVV).<br>**RRB Scale 1 2023:** Q177 (PACS), Q178 (NPCI), Q180 (RPLI). |
| **Difficulty Differentiator** | Combines **current circulars with static law** (e.g., Q234 property doc release under BR Act; Q275–281 SEBI SSE/REIT/IPO rules). | Tests **granular numbers & recent news** (e.g., Q44 IFCI Rs 500cr; Q68 ATM fee Rs 23; Q81 SEBI 15% interest). | Tests **applied rural/retail basics** with fewer multi-layered traps (e.g., Q362–374 KCC, PPF, cross cheque, demat). |

---

## 4. Recurring Examiner Traps & Elimination Rules

1. **Negative / Exclusion Framing ("NOT / Cannot / Not Applicable"):**
   - Examiners frequently invert factual lists into exclusion MCQs.
   - *Cited Cases:* Q1 (PSB *not* sponsoring RRB: CBI), Q29 (*not* in Financial Inclusion: Make in India), Q34 (*not* eligible for KCC: Payment Bank), Q70 (*not* PSL), Q98 (*not* a founding member of Project Nexus: UAE), Q122 (TReDS *not* applicable to: GST), Q139 (*not* regulated by SEBI: CCIL), Q143 (Mudra loan *cannot* be extended by), Q170 (*not* in DPI ecosystem: e-Kuber), Q195 (*not* an AIFI: ECGC), Q222 (*doesn't* have share in UTI AMC: Canara Bank), Q274 (*can't* open Savings Account), Q396 (*not* GoI-owned), Q401 (*not* a PSB: IndusInd), Q443 (*not* a Foreign Bank: IDFC First).
   - *Elimination Rule:* When 3 options belong to the standard statutory/RBI list (e.g., AIFIs = NABARD, SIDBI, NHB, EXIM, NaBFID), eliminate them immediately to isolate the outlier (ECGC).

2. **Middle-Letter Acronym Traps:**
   - Instead of asking the full expansion, questions isolate a single ambiguous letter.
   - *Cited Cases:* Q9 (`A` in DRDA = Agency), Q14 & Q264 (`G`/`S` in ESG), Q28 (`H` in NHIS), Q74 (`P` in IDPMS = Processing), Q77 (`B` in NBSL = BHIM), Q211 (`E` in ETF = Exchange), Q247 (`A` in NIRYAT = Analysis), Q259 (`U` in USSD), Q411 (`O` in NOHFC = Operative), Q413 (`H` in GRIHA = Habitat), Q423 (`M` in MANI = Mobile), Q424 (`M` in MDR = Merchant), Q478 (`C` in CFT = Combating), Q494 & Q627 (`S`/`F` in SFIO), Q502 (`L` in ULIP = Linked), Q546 (`I` in CIC = Investment), Q552 (`A` in TPA = Administrator).
   - *Elimination Rule:* Verify the **domain** first (trade, payment, housing, fraud) before locking the word—e.g., *IDPMS* is trade-data *Processing*, not *Payment*.

3. **Regulator & Institution Misattribution (RBI vs. SEBI vs. NPCI vs. PFRDA):**
   - Options deliberately swap RBI and NPCI, or RBI and SEBI.
   - *Cited Cases:* Q400 traps candidates by stating e-RUPI was developed by **RBI** (wrong—it was **NPCI**); Q139 tests **CCIL** (regulated by RBI, not SEBI); Q35/Q497/Q562 anchor AePS, BHIM, and UPI to **NPCI**; Q32/Q64 anchor SCORES and *Dharohar* to **SEBI**; Q461 anchors APY to **PFRDA**.
   - *Elimination Rule:* Separate **market/investor platforms** (SEBI) and **retail payment rails** (NPCI) from **monetary/clearing oversight** (RBI).

4. **Threshold & Entity-Type Cross-Contamination:**
   - Examiners mix up capital/deposit/tenure limits across similar entities:
     - **SFB vs. LAB vs. PB:** LAB paid-up capital = Rs 5cr (Q76); SFB = Rs 100cr / Rs 200cr on-tap (Q493, Q526); PB deposit cap = Rs 1L (Q366, Q530).
     - **DRT vs. Ombudsman:** Both share **Rs 20 lakh** (DRT minimum filing Q108/Q147; Insurance Ombudsman relief cap Q516).
     - **Account & Scheme Tenures:** Inoperative account = **24 months / 2 years** (Q118, Q130); SCSS extension = **3 years** (Q57); ELSS lock-in = **3 years** (Q60); PPF partial withdrawal = **6 years** (Q302).

---

## 5. High-Yield Revision Checklist

- **RBI, NPCI & Payment Rail Caps:**
  - RTGS UTR length (22 chars, Q11), ATM interchange/customer fee beyond free limit (Rs 23, Q68), UPI123Pay (Rs 10,000) & UPI Lite (Rs 5,000, Q86), NFC/UPI ATM limits (Rs 5,000 / Rs 10,000, Q193–194), Nepal remittance cap (Rs 50,000, Q241, Q332), TReDS platforms (5 platforms, Q47; not for GST, Q122), and BHIM languages/global UPI countries (20 languages / 11 countries, Q12, Q20, Q42, Q61, Q66, Q117).
- **Banking Structure, Ownership & Mergers:**
  - Current counts (12 PSBs, 43 RRBs, 12 SFBs, 2 LABs, 6 PBs—Q126, Q225), RRB ownership (50:15:35, Q456, Q560) & CBI sponsoring zero RRBs (Q1), Slice–NESFB merger (Q87) & SFB-to-Universal Bank eligibility (Q119), D-SIIs (LIC, GIC Re, New India Assurance—Q78, Q137), and SIDBI/Jio PB/Yes Bank stakes (Q49, Q221, Q310, Q469).
- **NBFC, HFC, UCB & Capital Norms:**
  - NBFC minimum NOF (Rs 10cr, Q91, Q216), UCB CAR (9%, Q93) & 4 tiers (Q160), HFC liquid assets (14%, Q82) & deposit ceiling (1.5x NOF, Q96), SFB CAR (15%, Q359), and AIFIs list (NABARD, SIDBI, NHB, EXIM, NaBFID—not ECGC, Q195).
- **SEBI, Capital Markets, Bonds & Resolution:**
  - SGB rules & Digital discount (Q33, Q305, Q358, Q448, Q637), Social Stock Exchange (Q196, Q275, Q590), NARCL/Bad Bank & Canara Bank sponsorship (Q203, Q217, Q248, Q296), DRT Rs 20L limit (Q108, Q147), and CKYCR/CERSAI under SARFAESI (Q6, Q476).
- **Social Security, Insurance, Small Savings & Cyber Security:**
  - EPFO 12-digit UAN & Rs 5L auto-settlement (Q10, Q25), NPS 2009 & NPS Vatsalya (Q27, Q45), SCSS/ELSS 3-yr rules (Q57, Q60), LIC Saral Jeevan Bima Rs 5L (Q51), DEA Fund no claim limit (Q115), and AI/Cyber tools: Digital Arrest Scam (Q3), MuleHunter.AI (Q71), Pension Sahayak (Q18), Vishing (Q201).
- **Core Statutory Acts & Committees:**
  - Basel III LCR (Q13), FEMA 1999 (Q253, Q477), PMLA 10% beneficial owner (Q242), BR Act 1949 (Q234, Q566), NI Act Section 13 & 3 grace days (Q436, Q568), and PJ Nayak / Janakiraman / T M Bhasin (ABBF) committees (Q284, Q383, Q387).

---
- **Source Compendium:** `chats/document.md` | **Subject:** `general-awareness` | **Analyzed:** 2026-12-05 | **Engine:** `gemini-4-hydrogen:medium`


---
## FILE: `distilled/english/Adjectives.md`
<!-- Q-MAP: #1: Problems Solved -->

# Adjectives (Distilled)

- **Exam/Subj/Topic:** `sbi-po` / `english` / `Adjectives`
- **Updated:** 2026-12-12 | **Engine:** `gemini-4-hydrogen:medium` | **Segments:** 1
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
