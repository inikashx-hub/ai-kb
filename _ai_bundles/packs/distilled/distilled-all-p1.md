# Subject Pack: distilled-all (Part 1/1 · Oldest-First)


---
## FILE: `distilled/Fixing GitHub Actions Workflow Errors.md`

<!-- source-sha256: 50c28dfe5e9dbcaa40afb7026a6edcccf1670ebd86f274ba25f32278e69b2372 -->
<!-- distill-mode: llm -->
<!-- distill-model: gemini-4-hydrogen -->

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
## FILE: `distilled/Optimizing Two-Step LLM Routing.md`

<!-- source-sha256: 245dda5749c1d74c19a7f19f33edee0f54b0d48313259761029329718697863d -->
<!-- distill-mode: llm -->
<!-- distill-model: gemini-4-hydrogen -->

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
## FILE: `distilled/README.md`

<!-- source-sha256: a5a3a81cdc9800977f2a30c5281ffca0fadf5b42593efdf76fa0697670c2b3d5 -->
<!-- distill-mode: compact -->
<!-- distill-model: none -->

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base


---
## FILE: `distilled/document.md`

<!-- source-sha256: 25425f8181baef2b801d7660b9664fff5adf02f5b381ed9e0ac1cf2a445e2b07 -->
<!-- distill-mode: llm -->
<!-- distill-model: gemini-3.6-flash -->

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
## FILE: `distilled/english/Adjectives.md`

# Adjectives (Distilled)

- **Subject:** `english` | **Updated:** 2026-12-02 | **Engine:** `gemini-4-hydrogen` | **Segments:** 1
- **Source:** `chats/english/Adjectives.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/english/Adjectives.md))
- **Concepts:** adjectives, degrees of comparison, latinate comparatives, osascomp order, determiners and quantifiers, participial adjectives, compound adjectives, error spotting, linking verbs, commonly confused words

## Summary
This unit comprehensively covers adjective error spotting rules across degrees of comparison, adjective-adverb distinctions, determiners, syntax, participial forms, and commonly confused pairs. Key comparison rules enforce like-with-like comparisons (using 'that of'), excluding the subject with 'other/else', pairing Latin '-ior' adjectives and 'preferable' with 'to', using the positive degree after 'comparatively/relatively', and avoiding grading absolute adjectives like 'unique'. Syntactic rules cover OSASCOMP cumulative ordering, predicative-only 'a-' adjectives versus attributive-only adjectives, postpositive placement ('something interesting', 'adj + enough'), singularized hyphenated compounds ('five-year-old'), plural verbs for 'the + adjective', and predeterminer patterns like 'so/too/as + adj + a/an + noun'. Finally, it distinguishes countable/uncountable quantifiers ('few/little', 'fewer/less' with lump-sum exceptions), '-ing' versus '-ed' participles, and pairs such as 'elder/older', 'farther/further', 'later/latter', 'oral/verbal', and 'mutual/common'.

## Key Takeaways & Formulas
- Comparison rules: Use 'that of' for like-with-like comparisons, 'other/else' in exclusive comparatives (never with superlatives), 'the + comparative' for two items, positive degree after 'comparatively/relatively', and 'to' (not 'than'/'more') after 'preferable' and Latin '-ior' adjectives (senior, junior, superior, inferior, prior, anterior, posterior).
- Adjective vs Adverb: Linking and sensation verbs (be, seem, look, feel, smell, taste, sound) take predicate adjectives ('feel bad'), while '-ly' adjectives (friendly, cowardly, miserly, lonely) require 'in a [adj] manner/way' to modify verbs; 'too' denotes negative excess whereas 'very' denotes high degree.
- Quantifiers & Determiners: 'Few/a few/the few' and 'fewer' take plural countables, while 'little/a little/the little' and 'less' take uncountables (exception: 'less than' for lump sums of time, money, distance, or weight); 'either/neither' apply to two and 'any/none' to three+; 'many a' takes singular noun + singular verb.
- Syntax & Order: Cumulative adjectives follow OSASCOMP (Determiner-Opinion-Size-Age-Shape-Color-Origin-Material-Purpose) without commas; 'a-' adjectives (asleep, afraid, alone, alive) are predicative-only while 'main, sheer, utter, former, elder' are attributive-only; adjectives follow indefinite pronouns and 'enough' follows adjectives/adverbs.
- Pre/Post-modifiers & Agreement: Place 'all/both' before possessives/articles ('both my friends'); use 'so/too/as/how + adj + a/an + noun'; keep hyphenated pre-nominal compounds singular ('hundred-rupee note'); treat 'the + adjective' classes ('the poor') as plural without '-s' + plural verb.
- Participles & Confused Pairs: '-ing' is causative while '-ed' is experiential; distinguish 'elder' (same family, no 'than') vs 'older', 'farther' (distance) vs 'further' (additional), 'later/latest' (time) vs 'latter/last' (order), 'nearest' (distance) vs 'next' (sequence), 'historic' (momentous) vs 'historical', 'economic' vs 'economical', and 'mutual' (reciprocal) vs 'common' (shared).


---
## FILE: `distilled/miscellaneous/document - Part 01.md`

# document — Distilled Archive (Part 1/2)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Source Segment:** `chats/document.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/document.md))

### Section 1 (`gemini-3.6-flash`)
This section presents compiled exam questions focusing on RBI operations, monetary policy tools, regulatory frameworks, and financial directives from 2019 to 2026. It details key parameters governing liquidity management, priority sector lending quotas, central bank digital initiatives, and bank penalty mechanisms. Operational details such as account maintenance rules, remittance caps, and money market instrument structures are thoroughly outlined.

- Under the Currency Distribution and Exchange Scheme (CDES), banks receive an incentive of Rs 65 per bag for coin distribution.
- Urban Co-operative Banks have an overall Priority Sector Lending (PSL) target of 60%, while Small Finance Banks must achieve 75%.
- Statutory Liquidity Ratio (SLR) must be maintained by banks on a daily basis, with a statutory maximum ceiling of 40%.
- The Liberalised Remittance Scheme (LRS) allows resident individuals to remit up to USD 250,000 per financial year.
- The minimum maturity period for a Certificate of Deposit (CD) issued by commercial banks in India is 7 days.

### Section 2 (`gemini-3.6-flash`)
This section collates banking and financial awareness previous year questions spanning exam papers from 2019 to 2026. It covers regulatory exposure limits, RBI Act provisions, digital payment parameters, and structural bank metrics. Key highlights include NEFT operating parameters, payment instrument rules, and financial inclusion program definitions.

- NEFT operates 24x7 in 48 half-hourly daily batches; Tier-III to VI PoS cash withdrawal limit is Rs 2,000 per day.
- Urban Co-operative Bank exposure limits are revised to 10% (single borrower) and 25% (group) of Tier-I capital.
- RTGS Unique Transaction Reference (UTR) numbers consist of 22 characters, and BHIM UPI operates in 20 languages.
- Individual Sovereign Gold Bond (SGB) subscription limits range from a minimum of 1 gram to a maximum of 4 kg.
- The minimum equity capital required for setting up a Small Finance Bank (SFB) under the 'on tap' regime is Rs 200 crore.

### Section 3 (`gemini-3.6-flash`)
Unit 2 compiles recent financial regulations, policy updates, and banking exam questions from 2022 to 2024. Critical regulatory thresholds include the Debt Recovery Tribunal (DRT) limit set at Rs 20 Lakhs, e-way bill generation threshold at Rs 50,000, and a minimum Net Owned Fund (NOF) requirement of Rs 10 crore for NBFCs by March 2027. Key digital banking milestones feature Peru becoming the first South American nation to adopt UPI, HDFC Bank issuing India's first Electronic Bank Guarantee with NeSL, and voice-based payments via Hello UPI. Institutional actions include LIC increasing its Bank of Maharashtra stake to 7.10% through a QIP and DICGC launching the Daava Soochak portal to track claims without any time limit for DEA fund refunds.

- A savings or current account turns inoperative if no customer-induced transactions occur for 24 months (2 years).
- Asset Reconstruction Companies (ARCs) must hold a minimum Net Owned Fund (NOF) of Rs 1000 crore to act as Resolution Applicants under the Insolvency and Bankruptcy Code (IBC).
- Foreign Reinsurance Branches (FRBs) had their minimum capital requirements reduced from Rs 100 crore to Rs 50 crore.
- Under amended Prevention of Money Laundering (PMLA) rules, any individual/entity holding a 10% shareholding threshold is considered a beneficial owner.
- Standard transaction limits include Rs 5,000 per transaction for NFC payments, Rs 10,000 for UPI ATM withdrawals, and Rs 50,000 per transaction for walk-in remittances to Nepal.

### Section 4 (`gemini-3.6-flash`)
Unit 1 synthesizes historical General Awareness and Banking Awareness questions from previous years' IBPS PO, RRB, SBI PO, and RBI Assistant Mains exams spanning 2020 to 2022. Key regulatory highlights include DICGC deposit insurance extending up to Rs 5 lakhs (covering 50.9% of total assessable bank deposits), SFBs needing a 15% minimum Capital Adequacy Ratio (CAR), and SEBI's USD 7 billion cap on mutual funds foreign investment. Key institutional developments include IndusInd Bank becoming the first Indian bank to offer cross-border remittances over UPI and Shivalik Mercantile Co-operative Bank transiting into an SFB. Standard operational rules detailed include the 3-month validity for demand drafts, 6-year partial withdrawal timeline for PPF accounts, and Rs 50/g discount on SGB digital applications.

- IndusInd Bank became the 1st Indian bank to go live on UPI for cross-border payments and NRI remittances.
- Small Finance Banks (SFBs) must maintain a minimum Capital Adequacy Ratio (CAR) of 15%, while New Umbrella Entities (NUE) require Rs 500 crore paid-up capital and Rs 300 crore net worth.
- Public Provident Fund (PPF) permits partial withdrawals starting from 6 years, with a minimum required annual deposit of Rs 500.
- Under corporate governance rules, eligible companies must spend at least 2% of their average net profits over the last 3 years on CSR.
- The Advisory Board for Banking Frauds (ABBF), set up by the CVC and chaired by T M Bhasin, examines banking frauds exceeding Rs 50 crore.

### Section 5 (`gemini-3.6-flash`)
This collection covers memory-based questions from 2019-2026 banking and insurance exams focusing on financial product terminology, regulatory mechanisms, legal frameworks, and digital banking platforms. Key structural details covered include public sector bank mergers, ownership breakdowns for Regional Rural Banks, insurance actuarial metrics like Human Life Value (HLV), and transaction identifiers like CVV, MMID, and IFSC codes. Macroeconomic indicators such as GDP definitions, WPI/CPI indices, and national accounts publication norms are also cataloged.

- Regional Rural Banks (RRBs) are co-owned in a 50:15:35 shareholding ratio by the Central Government, State Government, and Sponsor Bank respectively.
- The standard validity period of a cheque is 3 months from the date of issue.
- Commercial Paper in global financial markets is an unsecured promissory note with a maximum maturity of 270 days.
- Small Finance Banks and Bharat Bill Payment Operating Units (BBPOUs) require a minimum capital/net worth threshold of Rs. 100 crore.
- Under section 80C of the Income Tax Act, the maximum aggregate tax deduction limit for eligible investments is Rs. 1.5 lakh.
- Negotiable instruments allow 3 grace days when calculating the due date of a bill of exchange.

### Section 6 (`gemini-3.6-flash`)
This segment compiles historical exam questions from 2019 through 2026 focusing on the Indian Economy, Union Budget allocations, taxation, export statistics, and key flagship government schemes. It details critical metrics and guidelines for social welfare and infrastructure programs including PMMY, DAY-NRLM, SMILE, PMJJBY, and PM SVANidhi. The compilation also highlights sector-specific policies such as FDI limits, Sarfaesi threshold revisions, and agricultural pricing structures.

- Spices Board of India operates under the Ministry of Commerce and Industry.
- Under DAY-NRLM, the minimum number of members permitted in a Self-Help Group (SHG) in remote/tribal areas is 5 members.
- PMJJBY entry age limit is 18 to 50 years with an annual premium of Rs. 436.
- Under Budget 2021, the minimum loan size for debt recovery under the SARFAESI Act 2002 was reduced from Rs. 50 lakhs to Rs. 20 lakhs.
- The approved FDI limit for the Defence sector under approved routes was raised to 74%.
- The 11-digit IFSC code reserves its 5th character as '0' (zero) for future use.

### Section 7 (`gemini-3.6-flash`)
This segment detailed government welfare initiatives, infrastructure targets, and key policy parameters asked in major bank examinations from 2021 to 2024. Key topics covered include funding limits for startup funds, financial outlays for PLI schemes, and scheme operational durations. It highlights parameters of flagship programs like PMAY-G, National Quantum Mission, and PM-JANMAN alongside MSME support frameworks.

- PMAY-G implementation for FY 2024-2029 has an outlay of Rs 3,06,137 crore, including a state share of Rs 1 Lakh crore.
- Navratna status allows IREDA to invest up to Rs 1,000 crore without prior GoI approval, while Fund of Funds for Startups (FFS) was approved with Rs 10,000 crore corpus.
- National Quantum Mission is launched for an 8-year duration, and PRITHVI scheme spans 2021 to 2026.
- Mahila Samman Savings Certificate (MSSC) allows partial withdrawals up to 40% of the eligible balance.
- Stand-Up India Scheme loans are repayable over 7 years with a maximum moratorium period of 18 months.

### Section 8 (`gemini-3.6-flash`)
This segment compiles memory-based questions on central government schemes and major leadership appointments from bank mains exams between 2019 and 2026. Key scheme data includes financial targets, age limits, and organizational managers, such as PMJDY financial inclusion parameters and Agriculture Infrastructure Fund allocations. It also tracks historical and recent appointments across regulatory bodies, international agencies, financial institutions, and central ministries.

- Spectrum auction in Dec 2020 was approved for Rs 3,92,332.70 crore offering a total of 2251.25 MHz.
- Agriculture Infrastructure Fund has a financial outlay of Rs 1 Lakh crore for the duration of FY 2020 to 2029.
- Pradhan Mantri Laghu Vyapari Maan-Dhan Yojana offers Rs 3,000 monthly pension for age group 18-40 years with GST turnover limit up to Rs 1.5 crore.
- Under PMJDY, one woman per SHG is eligible for an overdraft limit of Rs 5,000, while general PMJDY accounts offer an overdraft up to Rs 10,000.
- Key 2025-2026 appointments: Shaji K.V. (NABARD Chairman), Pralhad Joshi (MNRE Minister), R. Doraiswamy (LIC MD & CEO), and Ravneet Kaur (CCI Chair).

### Section 9 (`gemini-3.6-flash`)
This section consolidates high-frequency exam questions spanning 2019 to 2026 covering key administrative appointments, civilian and domain-specific awards, and major international summits. High-profile national and international developments include the 72nd National Film Awards hosted in Ekta Nagar, Gujarat, and key Nobel Prize milestones across physics, chemistry, literature, and economics. International event venues and themes are detailed, such as the 17th BRICS Summit in Rio de Janeiro, COP 28 in the UAE, COP 29 in Azerbaijan, and the WEF 2025 theme 'Collaboration for the Intelligent Age'.

- The 72nd National Film Awards were presented in Ekta Nagar, Gujarat, with 'Article 370' among the winning films.
- Nobel Prizes are awarded across six categories (excluding Mathematics), including attosecond science (Physics 2023) and Lithium-Ion battery development (Chemistry 2019).
- Booker Prize awards a prize money of £50,000, while Vigyan Ratna represents the lifetime achievement category of Rashtriya Vigyan Puraskar.
- Rio de Janeiro, Brazil hosted the 17th BRICS Summit (2025), while France hosted the inaugural International Space Summit 2026.
- WEF 55th Annual Meeting (2025) in Switzerland centered on the theme 'Collaboration for the Intelligent Age'.

### Section 10 (`gemini-3.6-flash`)
A comprehensive compilation of competitive examination questions spanning 2019 to 2026 focusing on global and national summits, economic outlooks, and multi-sectoral indices. Key details highlight international events such as G20 hostings (Japan 2019, Saudi Arabia 2020, India 2022) and UN/WEF conferences alongside domestic urban rankings like Swachh Vayu Survekshan (Lucknow ranked 1st in 2026 for >10L population). Additionally, major economic indicators and index rankings are documented, including India's 38th rank in the WIPO Global Innovation Index 2025, NABARD NAFIS rural household average income of Rs 12,698, and IMF's 3.0% global growth projection for 2026.

- Lucknow secured 1st rank in Swachh Vayu Survekshan 2026 for cities with population above 10 lakh.
- IMF July 2026 WEO projected global economic growth rate at 3.0%, while S&P upgraded India's credit rating to BBB in August 2025.
- According to WIPO's Global Innovation Index 2025, India ranked 38th globally; NABARD's NAFIS reported average monthly rural household income of Rs 12,698 in FY22-23.
- India ranked 2nd globally in the supply of seafarers under the BIMCO-ICS Seafarer Workforce Report 2026.
- Global Peace Index 2025 named Iceland as the most peaceful country, while USA ranked 1st in Network Readiness Index 2024.

### Section 11 (`gemini-4-hydrogen`)
This unit spans three General Awareness sections across 2019–2026 banking mains exams: the conclusion of 2019 Global Reports and Indices, the complete 135-question MoUs, Partnerships, and Acquisitions archive, and the opening 2026 Science, Technology, and Defence questions. It tracks major bank stake acquisitions, multilateral development loans, fintech and UPI global tie-ups, and corporate mergers alongside sovereign and international infrastructure agreements. Notable 2026 updates include RBI's 9.99% stake approval for LIC in ICICI Bank, NIPL's UPI expansion to Uzbekistan, and ISRO-CNES collaboration on TRISHNA.

- Banking stake acquisitions and mergers: RBI approved LIC to acquire up to 9.99% in ICICI Bank (Sept 2026) and SBIFML up to 9.99% in IndusInd Bank; PNB amalgamated with OBC and United Bank of India; LVB merged with Indiabulls Housing Finance; IndusInd Bank merged with BFIL; and RXIL was formed as a SIDBI-NSE JV on Feb 25, 2016.
- Multilateral and EV financing deals: World Bank and SIDBI launched a USD 1 billion default guarantee fund for 2/3-wheeler EVs alongside a USD 300 million NITI Aayog EV risk-sharing instrument; ADB signed a USD 350 million SMILE logistics loan and USD 451 million (TN CKIC) / USD 200 million (Maharashtra roads) loans; IFC extended USD 500 million each to Axis Bank (blue finance) and HDFC Bank (SHG microloans).
- 2025-2026 banking and fintech MoUs: PNB launched LUXURA Metal and Parakram Credit Cards with the Indian Army and partnered with BHASHINI; BoB tied up with Mizuho Bank for M&A financing; NIPL partnered with Uzbekistan (Aug 2026) and Universal Postal Union (July 2025) for UPI; and India-EU Marine Plastic Agreement totals Rs. 391 crore.
- Corporate M&A and investments: Tata Steel merged 7 metal companies and committed GBP 1.2 billion at Port Talbot; HSBC AMC acquired 100% of L&T Investment Management for USD 425 million; Manipal Hospitals acquired Columbia Asia for Rs. 2,100 crore; ArcelorMittal Nippon Steel committed Rs. 60,000 crore at Hazira; and CCI approved the Zee-BEPL-Sony merger.
- 2019 indices and 2026 science/infra highlights: India ranked 141/163 in Global Peace Index 2019 (Iceland 1st) and 78th in Global Corruption Index 2019, while HDFC Bank topped Forbes World's Best Bank survey; in 2026, GRSE built ORV Sagar Manthan, South Central Railway achieved 100% electrification, Prasar Bharati launched WAVES OTT, and New Pamban Bridge is India's first vertical lift sea bridge.

### Section 12 (`gemini-4-hydrogen`)
This unit compiles previous year General Awareness questions from 2019 to 2026 banking and insurance mains examinations covering Science, Technology, Space Missions, Infrastructure, and Defence. It spans ISRO and global space milestones, indigenous naval and missile platforms, bilateral and multilateral military exercises, and emerging AI, digital, and clean-energy initiatives. Key focus areas include exact orbital altitudes, project costs, missile ranges, ship classes, and institutional partnerships frequently tested in SBI PO, IBPS PO, RBI, and LIC exams.

- Space benchmarks: Union Cabinet approved ISRO's Third Launch Pad at SDSC Sriharikota at Rs. 3984.86 crore; Orbital Venus Mission is targeted for 2028; Gaganyaan targets 400 km orbit, SSLV-D2 targeted 450 km circular orbit, XPoSaT was PSLV-C58's 60th mission (260 tons), Aditya-L1 stays 16 days in Earth-bound orbit, and JWST sits 1.5 million km from Earth.
- Ocean and domestic tech milestones: Matsya 6000 is India's first crewed deep-sea submersible (3 humans), BRO built the world's highest motorable road at Mig La Pass (Oct 2025), Bhashini targets 22 Indian languages, BHISHM Cubes treat up to 200 emergency patients, and KLI submarine cable links Kochi to 11 Lakshadweep islands.
- Defence platforms and ranges: Pralay missile range is 150 to 500 km; INS Vagir is Kalvari-class (Project 75), INS Imphal is 3rd Project 15B Visakhapatnam-class ship, INS Vela is 4th Scorpene-class submarine, INS Nistar is India's first indigenous Diving Support Vessel, and C-Dome is the naval version of Israel's Iron Dome.
- Key military exercises: Zapad 9th edition (Russia and Belarus), Bright Star (Egypt), Surya Kiran (India-Nepal), LA PEROUSE (France-hosted), Nomadic Elephant (India-Mongolia), Yudh Abhyas and Vajra Prahar (India-US), Dustlik (India-Uzbekistan), Garuda (India-France), Pitch Black (India-Australia), Simbex (India-Singapore), Mitra Shakti (India-Sri Lanka), and Ekuverin (India-Maldives).
- AI, rail, and tech acronyms: AADIVANI is MoTA's AI tribal language translator, Sayuj is STPI's startup AI platform, SARAH stands for Smart AI Resource Assistant for Health (WHO), KAVACH is deployed on 1,465 route km, RFID powers FASTag, and NavIC's C stands for Constellation.


---
## FILE: `distilled/miscellaneous/document - Part 02.md`

# document — Distilled Archive (Part 2/2)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Source Segment:** `chats/document.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/document.md))

### Section 13 (`gemini-4-hydrogen`)
This segment compiles 2019 to 2026 banking and insurance General Awareness questions spanning Space & Defence technology (2019), Sports & Championships (159 questions), and Books, Authors & Obituaries (part 1, 46 questions). It details India's key defence and space milestones alongside major international sporting venues, championship winners, national sports awards, and athlete-sport associations. The literary section tracks recent Booker and International Booker Prize winners, RBI governor memoirs, and prominent national and international obituaries.

- Science and defence takeaways include IDRBT developing India's model blockchain platform, ISRO's commercial arm NSIL and Gaganyaan mission, DRDO's Pinaka multi-barrel rocket launcher, Boeing CH-47F Chinooks, and NASA's Dragonfly (Titan) and PUNCH (Sun) missions.
- Major upcoming and recent sports hosts include Ahmedabad (2030 centenary Commonwealth Games), Milano Cortina (2026 Winter Paralympics, March 6-15), Los Angeles (2028 Summer Olympics), and Brisbane (2032 Olympics, 3rd Australian host city).
- Notable sporting records and winners include Dhiraj Bommadevara (2026 Archery World Cup Final gold), India defeating South Africa in Women's Cricket World Cup final, Curtis Campher (first man in professional cricket to take 5 wickets in 5 balls), Harmanpreet Singh (Major Dhyan Chand Khel Ratna 2024), Mirabai Chanu (48 kg gold at 2025 Commonwealth Weightlifting), and 800 gm minimum javelin weight.
- Landmark literary awards include 'Heart Lamp' winning the 2025 International Booker Prize (first short story collection), Yael van der Wouden's 'The Safekeep' winning the 2024 Booker Prize, and Damon Galgut's 'The Promise' winning the 2021 Booker Prize.
- Essential Indian banking and political books include 'Forks in the Road: My Days at RBI and Beyond' by C. Rangarajan, 'Overdraft: Saving the Indian Saver' by Urjit Patel, 'Pandemonium: The Great Indian Banking Tragedy' by Tamal Bandyopadhyay, 'A Nation in Making' by Surendranath Banerjee, and 'The Golden Road' by William Dalrymple.

### Section 14 (`gemini-4-hydrogen`)
This compilation covers General Awareness questions from 2019 to 2026 banking and insurance mains exams across three major themes: Books, Authors & Obituaries (2019), Important Days & Themes (77 questions), and International Organisations & Headquarters (part 1, 87 questions). It captures recurring static GK mappings such as global agency headquarters, UN observance dates, and landmark economic and biographical publications alongside recent current affairs updates through 2026. The segment also includes notable institutional groupings, development bank programs, and a dense miscellaneous 2019 current affairs block covering RBI digital payment panels, repo-linked deposits, and banking milestones.

- Key international headquarters include UN Women (New York), IMO (London), WADA (Montreal), IOC (Lausanne), WTO and ITU (Geneva), FATF (Paris), BIS (Basel), UNFCCC (Bonn), Green Climate Fund (Incheon), UN-Habitat (Nairobi), WEF (Cologny/Davos), and IFSC (Gandhinagar).
- Recent geopolitical and grouping updates highlight Indonesia becoming the 10th full member of BRICS in January 2025, the USA withdrawing from WHO in January 2025, ASEAN having 11 members, SCO having 10 permanent members, IORA having 23 members, and EAEU comprising Russia, Belarus, Kazakhstan, Kyrgyzstan, and Armenia.
- Critical financial institution facts cover FSAP jointly conducted by the IMF and World Bank, IBRD established in 1944, IDA established in 1960 for interest-free loans to poorest nations, BRICS Bank formally called New Development Bank, and RBI's Nandan Nilekani committee on digital payments.
- Important observance dates and themes include World Water Day (22 March), National Youth Day (12 January), Human Rights Day (10 December), Lokpal Diwas (16 January 2025), 18th Pravasi Bharatiya Divas 2025 theme ('Diaspora's contribution to a Viksit Bharat'), National Space Day (23 August 2024), and UN declaring 2025 as the International Year of Quantum Science and Technology.
- High-frequency book-author pairs include 'The Third Pillar' by Raghuram Rajan, 'Planned Economy of India' by M. Visvesvaraya, 'The Argumentative Indian' by Amartya Sen, 'Lessons Life Taught Me Unknowingly' by Anupam Kher, and 'How to Avoid a Climate Disaster' by Bill Gates.

### Section 15 (`gemini-3.6-flash`)
This segment reviews bank mains exam questions from 2019 to 2026 across international organizations, Indian polity, constitutional provisions, and environmental geography. It details key governance structures, such as the 3 Union Territories with legislative assemblies and constitutional appointments by the President. Environment and geography topics cover national parks, tiger reserves, and Ramsar sites, alongside global economic agreements like the G7 global corporate tax minimum.

- G7 Finance Ministers agreed on a 15% minimum global corporate tax rate for multinational companies.
- Only 3 Union Territories in India have their own Legislative Assembly: Delhi, Puducherry, and Jammu & Kashmir.
- Article 112 of the Indian Constitution refers to the Union Budget as the Annual Financial Statement (AFS).
- An Electronic Voting Machine (EVM) has a maximum capacity to record 2,000 votes.
- Sundarban Wetland is the largest Ramsar Site in India by area, while Kuno National Park hosted the first translocated cheetahs from Namibia under Project Cheetah.

### Section 16 (`gemini-3.6-flash`)
This section compiles general awareness and static GK exam questions from bank mains examinations between 2019 and 2026, focusing on geography, infrastructure, and art and culture. Key geography highlights include the Krem Puri sandstone cave in Meghalaya, the 19,300-foot high Umling La Pass, and Census 2011 data. Cultural coverage details UNESCO World Heritage additions such as Sarnath as India's 45th site, regional GI tags, traditional festivals, and historical architectural styles.

- Umling La Pass in Ladakh, constructed by BRO, sits at an elevation of 19,300 feet.
- Sarnath was designated as India's 45th UNESCO World Heritage Site.
- According to the 2011 Census, the rural population of India stands at 833.1 million.
- Shri Ram Janmbhoomi Mandir in Ayodhya was designed in the Nagara style of temple architecture.
- The year 2021 marked the 50th anniversary of the signing of the Ramsar Convention.

### Section 17 (`gemini-3.6-flash`)
Compilation of general awareness and static GK questions from major banking mains exams spanning 2019 to 2021 (IBPS PO/Clerk/RRB, SBI PO/Clerk, RBI Assistant/Grade B, LIC, EPFO, and ESIC). Key topics covered include country capitals, currencies, national and international organizations, geographic statistics, sports figures, and historical milestones. Essential numerical and factual details include population stats, crop classifications, and institutional headquarters across India and globally.

- Geographical & Demographic facts: 3rd most populated country is the USA; 2nd largest tea and tobacco producer is India; highest renewable water resource state is Brazil; 21 zeros exist in Kotipakoti.
- Capitals & Currencies: Riga (Latvia), Reykjavík (Iceland), Budapest (Hungary), Tehran (Iran), Cairo (Egypt), Vientiane (Laos), Hanoi (Vietnam), Helsinki (Finland), Manila (Philippines), Freetown (Sierra Leone), Brasilia (Brazil); South Korea uses Won, Oman uses Omani Rial, UK uses Pound Sterling, Philippines uses Peso.
- Institutional Locations: Serum Institute of India (Pune), Tropical Forest Research Institute (Jabalpur), Vikram Solar (Kolkata), Public Affairs Centre & Indian Institute of Astrophysics (Bengaluru), Indian Institute of Biotechnology (Hyderabad).
- Historical & Electoral Milestones: First Indian woman governor was Sarojini Naidu; Doctrine of Lapse devised by Lord Dalhousie; highest Lok Sabha 2019 polling station was Tashigang, HP (15,256 ft); first US city to ban facial recognition was San Francisco.
