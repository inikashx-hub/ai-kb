# Tier 1: Recent Distilled Summaries + Activity Digest (Last 14 Days)
Covers 6 recently updated file(s) with distilled takeaways and direct Pack/Cold links.

## Recent Activity Digest

- **Optimizing Two-Step LLM Routing** (`chats/miscellaneous/Optimizing Two-Step LLM Routing.md`, 448.4 KB, Updated: 2026-11-29)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p24.md .. (14 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-miscellaneous-part1.98664241.md .. (14 bundles)
  - Prompts: Read every URL above via URL context and answer my question with exact FILE citations. Wait, I will give anoth... | Read every URL above via URL context and answer my question with exact FILE citations. Is there any upgrade le...
- **Knowledge Base** (`chats/README.md`, 0.0 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p23.md
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.aaa3bba0.md
  - Sections: Knowledge Base
- **Adjectives** (`chats/english/Adjectives.md`, 16.6 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/english-p1.md
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-english.714541b1.md
  - Prompts: Comprehensive analysis of the common errors in using adjectives
- **Fixing GitHub Actions Workflow Errors** (`chats/Fixing GitHub Actions Workflow Errors.md`, 289.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md .. (18 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part1.696469d3.md .. (9 bundles)
  - Prompts: I needed GitHub to run the jobs that are sent by Google apps script to convert and save Google AI Studio chats... | But, all the re-runs are failed
- **Banking & Insurance General Awareness Compendium** (`chats/document.md`, 692.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md .. (57 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.aaa3bba0.md .. (28 bundles)
  - Sections: Banking & Insurance General Awareness Compendium, 1. RBI & Monetary Policy (224), 02. Banking & Financial Awareness (642), 3. Indian Economy & Union Budget (156)
- **Optimizing Two-Step LLM Routing** (`chats/Optimizing Two-Step LLM Routing.md`, 447.5 KB, Updated: 2026-11-27)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md .. (28 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part10.28d8068d.md .. (14 bundles)
  - Prompts: Thinking of ways to get RAG like functionality in normal Google AI Studio instead of using API with the help o... | Compare method 1 and 2

## Recent Distilled & Compact Notes (Full Inline)


---
## FILE: `distilled/miscellaneous/Optimizing Two-Step LLM Routing.md`

# Optimizing Two-Step LLM Routing (Distilled)

> **Source:** `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` | **Updated:** 2026-11-29 | **Engine:** `gemini-3.6-flash`

---

## TL;DR
Optimizes multi-tiered LLM routing, packed distillation, and state management for high-volume chat feeds. Replaces Apps Script `ScriptProperties` with Drive-backed JSON state (`_sync_state.json`), auto-shards RAG knowledge indexes to stay within AI Studio context caps, and deploys an automated Gemini fallback cascade pipeline via GitHub Pages.

---

## Key Concepts, Rules & Formulas

### 1. Storage, PDF & Sync Caps
* **Apps Script Limits**: `ScriptProperties` cap = 500 KB (>50 keys locks IDE settings UI). Checkpoints: Phase 1 (120s), Phase 2 (190s), Phase 3 (240s). Max JSON payload = 18 MB (`MAX_JSON_BYTES`).
* **PDF Engine**: Batch interval = 4h, idle debounce = 25m. Single PDF split cap = 15 MB (`MAX_SINGLE_PDF_BYTES`). Uploads exceeding 18 MB (`MAX_UPLOAD_PDF_BYTES`) trigger auto-rollover to `(Part N+1).pdf`.
* **State Sync**: Driven by `_sync_state.json` via Drive. Folders track structural signatures (`folderName|parentId|isKbFolder|isCoreFolder`). Sync dispatch occurs in batches (`KB_MAX_BATCH_FILES = 25`).

### 2. Context Limits & Routing Architecture
* **AI Studio Constraints**: Context limit = 20 URLs/prompt. Split/Bundle max = 34 KB (`MAX_BUNDLE_BYTES`). Topic Index shard cap = 30 KB (`MAX_INDEX_BYTES`), autosharding to `llms-<topic>-N.txt`. Individual context chunk limit = 35 KB (`MAX_PART_BYTES`).
* **2-Level Routing Index**:
  1. **Master (`llms.txt`)**: Points to `hot-core.md`, `hot-recent.md`, and Topic Indexes.
  2. **Topic Indexes (`llms-<topic>.txt`)**: Contains doc metadata, headings, and prompts. When subject packs exceed 20 parts, context switches to 1-URL Topic Index routing (directing models to select 1–8 target URLs).
* **Hot Context Budgets (`MAX_BUNDLE_BYTES` = 34 KB)**:
  * `Weak Areas & Mistake Radar.md`: Capped to $\le$12 KB (top 25 active mistakes).
  * `Preparation Timeline.md`: Capped to $\le$6 KB (rolling 8-week log).
  * `hot-recent.md`: 14-day window (`RECENT_DAYS`), chats >25 KB use condensed reference entries.

### 3. Distillation Engine & Gemini Rate Limits
* **Quota Management**: `gemini-4-hydrogen` Free Tier (~5 RPM, 250K TPM, 20 RPD).
* **Pacing & Thresholds**: Sleep `13.0s` between calls. `MAX_DISTILL_CALLS_PER_RUN = 16`.
  * $\le 1.8 \text{ KB}$ (`COMPACT_BYTES`): Processed locally in Python without API calls.
  * $> 22 \text{ KB}$ (`SOLO_CHAT_THRESHOLD`): Executed as solo API calls.
  * $> 150 \text{ KB}$ (`MEGA_CHAT_CHAR_LIMIT`): Segmented via map-reduce (max 4 segments).
* **Packing Budget**: Packs up to **5 chats** (`PACK_MAX_CHATS`) or **55 KB** (`PACK_MAX_CHARS`) per API request (~12–15K tokens).
* **Fallback Cascade Chain**: `gemini-4-hydrogen` $\rightarrow$ `gemini-3.8-flash` $\rightarrow$ `gemini-3.6-flash` $\rightarrow$ `gemini-3.5-flash-lite` $\rightarrow$ `gemini-3.1-flash-lite` $\rightarrow$ `Offline Extractive Python`.

---

## Final Working Code & Pipelines

### 1. Apps Script PDF Baseline Settlement
```javascript
function stopPdfFloodAndRestoreBaseline() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    for (const id of Object.keys(state.files || {})) {
      const rec = state.files[id];
      if (rec && rec.t && !rec.pt && !rec.p) {
        rec.pt = rec.t; // Mark legacy records as settled to stop queueing floods
        delete rec.qa; delete rec.qt;
      }
    }
    stateFile.setContent(JSON.stringify(state));
    props.setProperty(CONFIG.SCAN_STATE_KEY, new Date().toISOString());
    props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
  } finally { lock.releaseLock(); }
}
```

### 2. PDF Worker Rollover Guard (`render.py`)
```python
if upload_mode == 'append' and len(final_pdf_bytes) > MAX_UPLOAD_PDF_BYTES:
    upload_mode = 'new_part'
    upload_part = int(job.get('part') or 1) + 1
    upload_pdf_name = f"{job['baseName']} (Part {upload_part}).pdf"
    part_md = f"# {job['baseName']} (Part {upload_part})\n\n" + re.sub(r'^#\s+.*?\n+', '', job['mdText'], count=1)
    part_html = build_html(part_md, job.get('assets', []), upload_pdf_name, is_continuation=True)
    final_pdf_bytes = weasyprint.HTML(string=part_html).write_pdf()
```

### 3. Unified GitHub Actions CI/CD Pipeline (`build-kb.yml`)
```yaml
name: Build AI Knowledge Bundles
on:
  push:
    branches: ["main"]
    paths: ["chats/**", "core/**", "kb/**", "distilled/**", "packs.json", "distill.py", "build-kb.py"]
  workflow_dispatch:

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-and-deploy:
    runs-on: ubuntu-latest
    permissions: { contents: write, pages: write, id-token: write }
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - name: Distill & Rebuild Bundles
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          MAX_DISTILL_CALLS_PER_RUN: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: |
          python3 distill.py
          python3 build-kb.py
          [ -f _ai_bundles/packs.html ] && cp _ai_bundles/packs.html index.html
          touch .nojekyll
      - name: Commit Changes
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html .nojekyll
          if ! git diff --staged --quiet; then
            git commit -m "chore: distill chats, update tracker, rebuild bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi
      - name: Deploy Pages
        run: |
          mkdir -p _site && cp index.html .nojekyll _site/ && cp -r _ai_bundles _site/
        uses: actions/upload-pages-artifact@v3
        with: { path: _site }
  deploy-pages:
    needs: build-and-deploy
    runs-on: ubuntu-latest
    environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }
    steps:
      - uses: actions/deploy-pages@v4
        id: deployment
```

---

## Gotchas & Pitfalls

* **Apps Script Property UI Read-Only Lockout**: Storing >50 keys locks the IDE settings screen. Run legacy property purging (`migrateLegacyPropsAndUnlockUI()`) to clear obsolete keys before writing new configurations.
* **LaTeX Math Group Corruption**: String `.replace()` using `"$1"` or `"$$"` corrupts stashed LaTeX blocks. Use functional callbacks for replacement: `out.replace('@@STASH_' + i + '@@', () => val);`.
* **Premature Cooldown Stamping**: Setting `KB_DISPATCH_STATE_KEY` on early loop exit starves items past `KB_MAX_BATCH_FILES` (25). Update timestamp **only** when `hasMoreKbPending === false`.
* **Jekyll Folder Suppression**: GitHub Pages ignores `_ai_bundles/` by default because of the leading underscore. You **must** generate a `.nojekyll` file in both root and `_site/`.
* **Infinite CI Loops**: Failing to include `[skip ci]` in automated GitHub Action commit messages causes recursive, infinite action executions.


---
## FILE: `distilled/README.md`

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base


---
## FILE: `distilled/english/Adjectives.md`

# Adjectives (Distilled)

> **Source:** `chats/english/Adjectives.md` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.6-flash`

---

## TL;DR
English adjectives modify nouns/pronouns and follow strict syntax (OSASCOMP order), morphological rules (non-pluralization, comparative forms), and semantic constraints (countable vs. uncountable quantifiers). Major errors arise from misordering, double comparatives, illogical comparisons, misusing `-ed`/`-ing` participles, and using adverbs after linking verbs.

---

## Key Concepts, Rules & Formulas

### Adjective Order (OSASCOMP)
When stacking pre-noun adjectives: **O**pinion $\rightarrow$ **S**ize $\rightarrow$ **A**ge $\rightarrow$ **S**hape $\rightarrow$ **C**olor $\rightarrow$ **O**rigin $\rightarrow$ **M**aterial $\rightarrow$ **P**urpose.
*   **Coordinate Adjectives:** Same OSASCOMP category. Separate with commas or *and* (*kind, generous teacher*).
*   **Cumulative Adjectives:** Different OSASCOMP categories. No commas (*bright red silk saree*).

### Quantifier & Degree Rules by Count
*   **2 Items:** Comparative (`-er`/`more`), *either*, *neither*, *latter*.
*   **3+ Items:** Superlative (`-est`/`most`), *any*, *none*, *every*.
*   **Countable (Plural):** `Fewer`, `few` (almost none), `a few` (some).
*   **Uncountable:** `Less`, `little` (almost none), `a little` (some).

### Structural Rules & Formats
*   **Latin Comparatives (`-ior`):** *senior, junior, superior, inferior, prior* + *preferable* take **to** (never *than* or *more/most*).
*   **Group Exclusion:** Comparatives within a group require *other* or *else* (*"Gold is more precious than any **other** metal"*).
*   **Parallel Structure:** Combine forms correctly (*as good **as**, if not better than*).
*   **Hyphenation:** Hyphenate compound adjectives *before* nouns (*a five-year-old boy*), but leave open *after* linking verbs (*the boy is five years old*). **Never** hyphenate `-ly` adverbs (*a clearly written report*).
*   **Participles:** `-ing` = active source/cause (*exciting news*); `-ed` = passive experiencer (*bored student*).

---

## Final Working Reference & Decisions

| Context / Adjective Class | Rule | Correct Syntax Example |
| :--- | :--- | :--- |
| **Sense/Linking Verbs** | Use **Adjective** (describes state, not verb) | *Smells **delicious*** (not *deliciously*) |
| **Predicative-Only (`a-` words)** | Cannot precede nouns (*afraid, asleep, alive, alone, awake*) | *A **sleeping** baby* OR *The baby is **asleep*** |
| **Attributive-Only** | Must precede nouns (*former, main, chief, inner, utter, mere*) | *The **main** issue* (not *The issue is main*) |
| **Postpositive** | Placed *after* indefinite pronouns | *Something **interesting*** |
| **Nominalized Adjectives** | `the + adjective` = plural class (no `-s`) | *The **poor** need help* (plural verb) |
| **Preposition Locks** | Fixed collocations | *Good **at***, *Married **to***, *Afraid **of***, *Interested **in***, *Different **from*** |

---

## Gotchas & Pitfalls

*   **Absolutes Are Non-Gradable:** Never use *more/most/very* with absolute terms (*unique, dead, perfect, square, infinite, empty*).
*   **Illogical Comparisons:** Compare like entities using *that of* / *those of*.
    *   ❌ *The climate of X is cooler than Y.*
    *   ✅ *The climate of X is cooler than **that of** Y.*
*   **Intensifier Errors:**
    *   Use **very** for positive adjectives/`-ing` forms (*very happy*).
    *   Use **much** (or *very much*) for comparatives and true passive past participles (*much better*, *very much appreciated*).
    *   Use **too** only for negative excess (*too hot to drink*), not as a synonym for *very*.
*   **Misplacing "Enough":** *Enough* follows adjectives/adverbs (*old **enough***), but precedes nouns (* **enough** time*).
*   **Dangling Participial Modifiers:** Introductory adjectival phrases must explicitly describe the primary subject following the comma.
    *   ❌ *Covered in mud, I bathed the dog.*
    *   ✅ *Covered in mud, the dog needed a bath.*
*   **Redundancies (Tautology):** Omit redundant modifiers (*past history*, *free gift*, *final conclusion*, *true facts*).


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
