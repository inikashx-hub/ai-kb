<!-- source-path: chats/Fixing GitHub Actions Workflow Errors.md -->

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

<!-- SEMANTIC_LINKS_START -->
## 🔗 Semantically Related URLs (Inter-URL Links)
- **[miscellaneous] Optimizing Two-Step LLM Routing** (`sim=0.78` · shared: `google apps script`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md)
- **[core] Weak Areas & Mistake Radar** (`sim=0.63`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md)
- **[core] Mock Scoreboard** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md)
- **[core] Preparation Timeline** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md)
- **[miscellaneous] document** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/document.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md)
<!-- SEMANTIC_LINKS_END -->
