# Subject Pack: distilled-all (Part 1/3)


---
## FILE: `distilled/Fixing GitHub Actions Workflow Errors.md`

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

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base


---
## FILE: `distilled/document.md`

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
## FILE: `distilled/miscellaneous/Fixing GitHub Actions Workflow Errors.md`

# Fixing GitHub Actions Workflow Errors (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.6-flash` | **Segments:** 8
- **Source:** `chats/Fixing GitHub Actions Workflow Errors.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Fixing%20GitHub%20Actions%20Workflow%20Errors.md))
- **Concepts:** github actions free tier, incremental pdf rendering, google apps script limits, urlfetchapp quotas, pypdf merging, git history bloat, weasyprint render optimization, mathjax pdf processing, incremental rendering, pypdf, pdf merging, google apps script, sha-256 hashing, weasyprint, size threshold

## Segment-by-Segment Notes

### Turns 1-3 (`gemini-3.6-flash`)
Resolved CI/CD pipeline failures in a GitHub Actions workflow building PDFs from Google AI Studio chats pushed via Google Apps Script. Fixed package resolution errors on Ubuntu 26.04 runners by updating WeasyPrint system dependencies and adding --break-system-packages for Python pip. Corrected repository directory casing to .github/workflows and resolved Google Apps Script HTTP 401 errors by configuring Web App access to 'Anyone' and adding exponential backoff retries for script lock timeouts.

- Ubuntu 26.04 runner update removed libgdk-pixbuf2.0-0 in favor of libgdk-pixbuf-2.0-0, while modern WeasyPrint only requires libpango-1.0-0, libharfbuzz0b, libpangoft2-1.0-0, and libharfbuzz-subset0.
- GitHub Actions runners enforce case sensitivity, failing to detect workflows stored in .GitHub/workflows instead of .github/workflows.
- Google Apps Script Web App webhooks called from external runners return 401 HTML login pages unless 'Who has access' is explicitly set to 'Anyone' and the URL ends with /exec.
- Handling concurrency between background Drive scanning and webhook callbacks requires implementing a 4-attempt exponential delay retry loop for lock timeout errors in render.py.

### Turns 4-4 (`gemini-3.6-flash`)
Investigated formatting and math rendering issues in a WeasyPrint PDF generation pipeline where LaTeX formulas appeared as raw code or got corrupted during Markdown conversion. Diagnosed the root cause as CommonMark stripping formatting inside LaTeX blocks and Google AI Studio exporting missing newlines before bullet items. Implemented a MathJax v3 SVG rendering pipeline using Node.js (mathjax-full) integrated into Python's render.py alongside a regex-based inline bullet restoration state machine.

- WeasyPrint does not natively render MathML or browser JS (MathJax), requiring pre-rendering of LaTeX math ($...$, $$...$$) into vector SVG paths.
- Using mathjax-full with fontCache: 'none' generates self-contained <svg> elements with inline paths that render without external fonts or CSS hacks in WeasyPrint.
- MarkdownIt CommonMark parser corrupts LaTeX formulas (eating _, *, \) if math tokens are not stashed into placeholders before Markdown rendering.
- AI Studio exports often omit newlines before bullet items (creating :* or .* artifacts), which can be repaired using an inline state-machine checking italic context.

### Turns 5-6 (`gemini-3.6-flash`)
This turn investigates workflow queue behavior, identifying why past chats were not re-processed and isolating two critical bugs in Google Apps Script. It reveals how regex pattern matching on `\s+` collapsed sentence endings into broken bullets (`:*` and `.*`), and how continuous 220-second ScriptLocks starved `doPost` calls. A dedicated `requeueAllPastChats()` function is introduced to reset state timestamps without creating duplicate files in Drive.

- JavaScript regex `\s+` matches newlines (`\n`), which inadvertently merged sentence-ending punctuation with list bullet stars.
- Long-running global script locks in `syncCleanMarkdown()` cause timeout errors in webhook entry points (`doPost()`).
- Clearing state timestamps (`st.t`, `st.pt`, `st.qt`, `st.qa`) while retaining file IDs (`st.m`, `st.p`) enables in-place backfilling without duplicate files.
- An execution guard of 220 seconds breaks large chat migration batches cleanly across 15-minute scheduled triggers.

### Turns 7-8 (`gemini-3.6-flash`)
This segment provides a complete Google Apps Script (`Code.gs`) implementation to synchronize AI Studio chats to Markdown in Drive and trigger PDF generation on GitHub Actions. It addresses execution lock issues where `requeueAllPastChats()` skips runs due to active cache locks (`gh_sync_running`). It also fixes MathJax LaTeX equation fallbacks by explicitly pinning `mathjax-full@3` in npm to avoid breaking path structure changes introduced in v4.

- Pinning `mathjax-full@3` prevents breaking path changes (`js/` to `cjs/`) present in MathJax v4 releases.
- Apps Script relies on `CacheService` (`gh_sync_running`, 300s timeout) to prevent duplicate concurrent executions of `syncCleanMarkdown`.
- Math formulas encapsulated in `$...$` and `$$...$$` are stashed prior to regex cleanup to prevent syntax mangling.
- `LockService.getScriptLock().waitLock(10000)` is isolated to script property updates to prevent blocking incoming webhook `doPost` requests.

### Turns 9-10 (`gemini-3.6-flash`)
This discussion provides the full YAML configuration and Python render engine script for an automated AI Studio PDF rendering workflow using GitHub Actions and MathJax. It diagnoses the HTTP 422 error caused by placing workflow files outside the `.github/workflows/` directory or using incorrect indentation. Additionally, it breaks down GitHub Free tier constraints, showing how 2,000 monthly Linux runner minutes easily cover the workload without incurring cost.

- GitHub Free tier private repositories include 2,000 Actions minutes/month (ubuntu-latest multiplier is 1x) and 500 MB of storage with a default $0 spending limit.
- Workflow files must be stored in exact lowercase path `.github/workflows/build-pdfs.yml` for GitHub Actions to parse `workflow_dispatch` triggers.
- REST API rate limits permit 1,000 requests/hour for automatic GITHUB_TOKEN and 5,000 requests/hour for Personal Access Tokens.
- Individual job execution limit is 6 hours (360 minutes), while `build-pdfs.yml` enforces a 30-minute timeout and single-job concurrency control.

### Turns 11-13 (`gemini-3.6-flash`)
Unit 2 analyzes resource and API bottlenecks when processing long session chats (500k+ tokens) with small incremental updates in GitHub Actions and Google Apps Script. It reveals a critical GitHub REST API limitation where GET /contents/{path} fails with 403 too_large for files over 1 MB, causing job deletion scripts to fail silently unless SHA is retrieved via git rev-parse HEAD:{path}. It evaluates runner hardware specs (4 vCPUs, 16 GB RAM), Apps Script UrlFetchApp 50 MB payload caps, V8 heap memory constraints (20-35 MB PDF limit), and WeasyPrint's super-linear performance degradation on 500+ page PDFs. Finally, it outlines Option A (pypdf merging) and Option B (separate continuation files) as solutions to eliminate full re-renders of massive sessions.

- GitHub Contents API GET /contents/{path} returns 403 too_large for files > 1 MB; using git rev-parse HEAD:{path} locally retrieves the SHA for job deletion without size limits.
- Standard GitHub-hosted Linux runners provide 4 vCPUs, 16 GB RAM, and 14 GB SSD storage.
- Google Apps Script UrlFetchApp has a 50 MB payload cap, while doPost V8 heap limits crash around 20-35 MB when handling base64-encoded PDFs.
- WeasyPrint exhibits super-linear performance degradation on large documents spanning 500-1000+ pages.

### Turns 14-14 (`gemini-3.6-flash`)
Unit 1 presents the complete drop-in implementation of Option A for incremental PDF rendering and stitching. Google Apps Script tracks turn count (tc) and a SHA-256 prefix hash (th) to queue only new delta turns to GitHub Actions when earlier turns are untouched. render.py compiles the delta markdown into PDF bytes using WeasyPrint and MathJax v3, retrieves the base PDF from Google Drive via a get_pdf webhook, and merges them using pypdf. If the existing PDF exceeds 15 MB, it automatically rolls over to a new (Part N).pdf file while preserving previous parts.

- Incremental delta rendering uses pypdf.PdfWriter to append newly rendered delta pages to the existing PDF fetched from Google Drive via get_pdf webhook.
- Google Apps Script stores tc (turn count) and th (SHA-256 turn prefix hash via Utilities.computeDigest) to verify prompt integrity before delta slicing (chat.turns.slice(prev.tc)).
- PDF file size threshold set to 15 MB (15 * 1024 * 1024 bytes); crossing it triggers mode = 'new_part' to roll over to (Part 2).pdf without trashing Part 1.
- doPost(e) includes an expectedTc guard to reject stale out-of-order delta callbacks and handle Drive file renames without re-queuing GitHub workflows.

### Turns 15-15 (`gemini-3.6-flash`)
Analysis of GitHub Actions workflow optimization using incremental rendering and pypdf merging (Option A) for converting large LLM chat sessions into PDFs. On a 500k-token session with 10k new tokens, rendering time drops by ~95%+ (from 2–8+ minutes down to 2–4 seconds), reducing total runner execution time to ~40–45 seconds (~0.7 min including boot). Additionally, commit payloads shrink by ~98% (from ~2.5–6+ MB to ~40–60 KB JSON), protecting Apps Script payload caps (50 MB) and avoiding repository bloat.

- Apps Script consumer limits: 90 min/day trigger runtime limit, 20,000 URL Fetch calls/day, 6 min script runtime execution limit, and 50 MB UrlFetchApp payload cap.
- GitHub Actions execution savings: On 500k-token chats, execution minutes drop by 75%–90% per update (~0.7 min vs 2.5–9 min), maintaining monthly consumption around 150–250 mins (~8%–12% of 2,000 free mins).
- Rendering & Git bloat efficiency: MathJax/WeasyPrint render time is reduced by ~95%+, and Git history commit size drops by ~98% (50x–100x less bloat, pushing ~40–60 KB JSON instead of 2.5–6 MB).
- PDF rollover safety: Implements a 15 MB PDF size rollover threshold to split multi-part PDFs and prevent Apps Script Drive blob and memory overhead failures.
