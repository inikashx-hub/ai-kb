# Subject Pack: distilled-miscellaneous (Part 1/1 · Oldest-First)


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
## FILE: `distilled/MCP%20Scaling%20&%20Plug-and-Play%20Connectors%20%28arXiv%202025-2026%29.md`
<!-- Q-MAP: Q1: Standardized Discovery & Auth (`server.json` + OAuth… | Q2: Coarse-to-Fine Hierarchical Routing (`MCP-Zero` +… | Q3: Two-Phase Lazy Schema Loading (`Tool Attention`)… | Q4: Backward Prerequisite Resolution (`ToolDerive` /… | #5: Extracted arXiv Papers (Through December 16, 2026) | Q1: Zero-Complexity Plug-and-Play Ingestion… | Q2: 2-Stage Coarse-to-Fine Hierarchical Routing… | Q3: Two-Phase Lazy Schema Loading (`Tool Attention`… | Q4: Backward Prerequisite Matching (`ToolDerive`… -->

# MCP Scaling & Plug-and-Play Connectors — arXiv 2025–2026 Synthesis (Distilled)

> **Updated:** 2026-12-16 | **Scope:** Plug-and-Play Thousands of MCP Connectors (Claude Duet Pattern) Without UI or Context Complexity | **Engine:** `gemini-4-hydrogen`

---

## TL;DR
To support **thousands of plug-and-play MCP connectors** cleanly (matching Claude Duet's zero-config connector experience without exposing extra knobs or blowing context budgets), combine four verified 2025–2026 research breakthroughs:
1. **Standardized Discovery & Auth (`server.json` + OAuth 2.1 CIMD/DCR + Stateless-First Negotiation):** Official MCP Registry (`registry.modelcontextprotocol.io/v0/servers`) + OAuth Client ID Metadata Documents (`/.well-known/oauth-client.json`, eliminating DCR credential sprawl) + `2026-07-28` stateless-first with automatic `2025-03-26` `initialize` fallback (`arXiv:2611.41880`).
2. **Coarse-to-Fine Hierarchical Routing (`MCP-Zero` + `MCPacific`):** Rank connector/server capability summaries first, then rank tools only inside the top matching servers across hierarchical capability taxonomies (`arXiv:2506.01056`, `arXiv:2610.05319`).
3. **Two-Phase Lazy Schema Loading (`Tool Attention`):** Keep context compact (~95% token reduction, eliminating the 10k–60k "MCP/Tools Tax") by gating tools with Intent-Schema Overlap (ISO) + `discover_mcp_tools` stubs before hydrating full JSON schemas on demand (`arXiv:2604.21816`).
4. **Backward Prerequisite Resolution (`ToolDerive` / EGCA):** Automatically retrieve prerequisite read/list producer tools whenever unmet parameter IDs (e.g., `channel`, `repo`, `page_id`, `issue_id`, `database_id`) appear in user intent or execution stalls (`arXiv:2612.22756`).

---

## Extracted arXiv Papers (Through December 16, 2026)

| arXiv ID | Date | Title & Authors | Core Finding & Architecture Takeaway |
| :--- | :--- | :--- | :--- |
| **`2612.22756`** | Dec 2026 | *Active Tool Discovery and Retrieval for LLM Agents: From Relevance to Execution* (Asadolahi, Farhadi, Zamanifar, BaniRostam, Talebi) | Introduces **ToolDerive** & Execution-Grounded Capability Acquisition (EGCA). Identifies the **Prerequisite Exposure–Selection Gap** (LLMs select on-frontier prerequisite tools <=20% of the time if left to free discretion). Solves it by reasoning backward from unmet parameter requirements to retrieve missing producer tools without static precompiled graphs (**70.7%** on PlanBench-XL vs **13.3%** MCP-Zero; **79.7%** on MCP-Atlas). |
| **`2611.41880`** | Nov 2026 | *Remote MCP Endpoints After the Stateless Revision: Compatibility and Protocol-Era Transitions* (Wang, Zhu, Chen, Wang) | Audits 1,000 Official MCP Registry servers post-`2026-07-28` stateless revision. Proves production clients must probe **stateless-first** while keeping silent automatic fallback to `2025-03-26` stateful `initialize` + `Mcp-Session-Id` lifecycle during ecosystem transition. |
| **`2610.05319`** | Oct 2026 | *Understanding the Hierarchical Structure and Functional Landscape of the Model Context Protocol Ecosystem* (Tang, Chen, Xiao) | Introduces **MCPacific**: maps >1M tool specs across 17 marketplaces into a hierarchical server-category + functional capability taxonomy (~85% non-developer utilities). Demonstrates coarse-to-fine category taxonomy navigation outperforms flat tool catalogs. |
| **`2604.21816`** | Apr 2026 | *Tool Attention Is All You Need: Dynamic Tool Gating and Lazy Schema Loading for Eliminating the MCP/Tools Tax in Scalable Agentic Workflows* (Sadani, Kumar) | Quantifies the 10k–60k token "MCP/Tools Tax". Solves it via **Intent-Schema Overlap (ISO)** scoring + **two-phase lazy schema loading** (compact signature declarations first, full JSON parameter schemas hydrated on demand), cutting token bloat by **~95%**. |
| **`2601.08276`** | Jan 2026 | *ToolACE-MCP / ACE-Router: Generalizing History-Aware Routing from MCP Tools to the Agent Web* (Yao et al.) | Models multi-turn tool-transition priors over large candidate graphs, feeding lightweight history-aware routing signals into Top-K selection. |
| **`2508.07575`** | Aug 2025 | *MCPToolBench++: A Large Scale AI Agent Model Context Protocol MCP Tool Use Benchmark* | Evaluates multi-domain agent orchestration across **4,000+ MCP servers** in 40+ functional categories, validating hierarchical retrieval over naive tool dumps. |
| **`2506.01056`** | Jun 2025 | *MCP-Zero: Active Tool Discovery for Autonomous LLM Agents* | Replaces static upfront schema dumps with agent-initiated active discovery (`discover_mcp_tools`) + **server-then-tool hierarchical vector/BM25 retrieval** across ~3,000 tools / 308 servers. |
| **`2505.06416`** | May 2025 | *ScaleMCP: Dynamic and Auto-Synchronizing Model Context Protocol Tools for LLM Agents* | Keeps an auto-synchronizing MCP catalog index (tool-description-weighted embeddings + CRUD sync hooks) so connectors added at runtime are immediately routable without restarting runs. |
| **`2505.03275`** | May 2025 | *RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation* | First empirical proof that injecting all MCP schemas degrades selection accuracy; retrieval-before-injection preserves accuracy while bounding per-turn prompt size. |

---

## Key Concepts, Rules & Architectural Decisions

1. **Zero-Complexity Plug-and-Play Ingestion (`server.json` + CIMD):**
   * **Official MCP Registry Adapter:** Parse standard `server.json` manifests (`name`, `title`, `description`, `version`, `remotes[]` for `streamable-http`/`sse`, and `packages[]` for `npm`/`pypi`/`oci` mapped cleanly to `npx -y`, `uvx`, `docker`). All parsed endpoints pass strict SSRF checks (`https://`, no private/metadata hosts) and command allowlists.
   * **Auth Simplicity:** Prefer OAuth 2.1 CIMD (`client_id = https://<app>/.well-known/oauth-client.json`, RFC 9728 protected-resource discovery, RFC 8414/OIDC metadata, PKCE S256) with automatic RFC 7591 DCR fallback, static Bearer token drawer when auth is manual, or 1-click connect for public/tokenless Streamable HTTP MCP endpoints.
2. **2-Stage Coarse-to-Fine Hierarchical Routing (`MCP-Zero` + `MCPacific`):**
   * **Never do an $O(N \cdot M)$ flat scan or pair explosion across 1,000+ connectors:**
     * *Stage 1 (Connector Selection):* Score each connector's compact capability card (`name + description + category + aggregated tool keywords`, optionally weighted by `queryVector` & transition priors) and prune candidate expansion to the top $K_s$ connectors (e.g., top 12–24 when total enabled connectors exceed ~24, always retaining `builtIn` and pinned connectors).
     * *Stage 2 (Fine Tool Ranking + Dedupe):* Rank tools only within those top connectors using Hybrid BM25 + Cosine + Transition Priors + ISO (`paramsText` overlap), capped at `MCP_MAX_TOOLS_PER_TURN` (<=16).
   * **Safe Ecosystem Overlap Detection:** Replace unbounded $O(T^2)$ pairwise comparison in ecosystem audits with inverted signature/verb bucketing so even 5,000+ tools across 1,000 connectors analyze in milliseconds.
3. **Two-Phase Lazy Schema Loading (`Tool Attention`, `2604.21816`):**
   * Always expose `discover_mcp_tools` when pruned tools exist (`prunedCount > 0`).
   * Support `lazySchemas` / `compactSignature` mode: primary Top-K tools include full parameter schemas (needed for reliable calling), while exploratory secondary tools or deferred stubs can omit heavy nested property descriptions (~75–95% token reduction) until activated mid-turn via `discover_mcp_tools`.
4. **Backward Prerequisite Matching (`ToolDerive`, `2612.22756`):**
   * Detect unmet entity identifiers or missing parameter targets in the intent/stall context (e.g., `channel`, `repo`, `owner`, `page_id`, `database_id`, `issue_id`, `team_id`, `user_id`, `project_id`, `table`, `file_id`, `branch`) and automatically boost read/list/search producer tools (`list_*`, `search_*`, `get_*`, `find_*`) matching those nouns on the same or matching connector.

---

## Gotchas & Pitfalls
* **Do Not Expose Complexity in UI:** Users want Duet-like **Search -> Category -> 1-Click Connect** across curated OAuth + Marketplace + Live Official MCP Registry—not routing hyperparameter sliders or raw `server.json` boilerplate. Keep advanced diagnostics inside the existing inspector drawer.
* **Keep Well-Known OIDC Order Compliant:** For path-scoped OAuth issuers like `https://auth.example.com/tenant/a`, try `/.well-known/oauth-authorization-server/tenant/a`, `/.well-known/openid-configuration/tenant/a`, and `<issuer>/.well-known/openid-configuration` (OIDC Discovery Section 4), blocking SSRF/private hosts at every discovery hop.
* **Resilient Offline/Hermetic Registry Fetch:** Live calls to `https://registry.modelcontextprotocol.io/v0/servers` must use short timeouts (~3.5s), safe caching, and seamless fallback to the built-in normalized catalog so tests and air-gapped workspaces never stall.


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
