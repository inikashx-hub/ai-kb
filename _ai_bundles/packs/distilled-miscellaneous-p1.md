# Subject Pack: distilled-miscellaneous (Part 1/2)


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


---
## FILE: `distilled/miscellaneous/Optimizing Two-Step LLM Routing.md`

# Optimizing Two-Step LLM Routing (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-27 | **Engine:** `gemini-3.6-flash+partial` | **Segments:** 13
- **Source:** `chats/Optimizing Two-Step LLM Routing.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Optimizing%20Two-Step%20LLM%20Routing.md))
- **Concepts:** google apps script, drive chat syncing, github tree api batch commit, knowledge base publishing, pdf generation debouncing, markdown text sanitization, latex math stashing, folder tag resolution, google drive api, github git data api, markdown sync, state management, propertyservice, knowledge base, batch commits

## Segment-by-Segment Notes

### Turns 1-9 (`extractive`)
First, Two Crucial Rules for GitHub + URL Context Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**

- First, Two Crucial Rules for GitHub + URL Context
- Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**
- Public repos only:**
- Method 1: The "Saved Prompt + Sharded Bundles" Setup (Best for < 20 Files / Medium KBs)
- Organize your repo into topic files** (e.g., `docs/architecture.md`, `docs/api-spec.md`, `notes/decisions.md`).

### Turns 10-14 (`extractive`)
Google Docs natively supports **File → Download → Markdown (.md)** AND (as of Oct 2026!) Google Drive / Docs natively opens and edits `.md` files directly in Markdown Mode without converting them! In Google AI Studio, you *can* attach files from Google Drive manually per prompt—**however**, that's static attachment per chat (not dynamic RAG across dozens of folders, and doesn't auto-sync when files are edited afte

- Google Docs natively supports **File → Download → Markdown (.md)** AND (as of Oct 2026!) Google Drive / Docs natively opens and edits `.md` files directly in Markdown Mode without converting them!
- In Google AI Studio, you *can* attach files from Google Drive manually per prompt—**however**, that's static attachment per chat (not dynamic RAG across dozens of folders, and doesn't auto-sync when files are edited afte
- Quickest Option (Manual Upload from Android/Desktop — 2 Minutes, Zero Extra Setup):**
- If your Drive files are `.md` or `.txt`:**
- Go to `inikashx-hub/ai-kb` → navigate into `kb/core/` (or create `kb/<topic>/` with a tiny placeholder file first so the folder exists) → tap **Add file → Upload files**.

### Turns 15-18 (`extractive`)
What to Set Instead (Tap the Tune/Sliders Icon at Top Right): Tools → URL context:** Toggle **ON** *(this is the only required switch)*.

- What to Set Instead (Tap the Tune/Sliders Icon at Top Right):
- Tools → URL context:** Toggle **ON** *(this is the only required switch)*.
- Thinking level** *(optional)*: Leave at default (or set higher for complex multi-file lookups, lower for faster 1-turn answers).
- It actually worked!** Look at your last two screenshots:
- Gemini fetched both `hot-recent.md` and `llms.txt` directly from `raw.githubusercontent.com` (**Sources 1 & 2**).

### Turns 19-20 (`extractive`)
Untitled prompt Evidence Scope & Archive Structure

- Untitled prompt
- Evidence Scope & Archive Structure
- `FILE: chats/document.md [Part 5/13]`** contains the tail of Chapter 2 (*Banking & Financial Awareness*, Q593–Q642), the entire Chapter 3 (*Indian Economy & Union Budget*, 156 Qs: Q1–Q156), and the start of Chapter 4 (*G
- `FILE: chats/document.md [Part 6/13]`** contains Chapter 4 (*Government Schemes & Initiatives*) Q72–Q286 retrieved before browse snippet truncation.
- `FILE: chats/document.md [Part 7/13]`** begins in Chapter 5 (*Appointments & Resignations*) and continues into Chapter 6 (*Awards & Honours*), confirming that Chapter 4 ends inside Part 6. *(Note: Chapter 4 Q20–Q71 in Pa

### Turns 21-21 (`extractive`)
Knowledge Base Index (Tier 2 Cold Bundles) Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.

- Knowledge Base Index (Tier 2 Cold Bundles)
- Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.
- Part 1’s Table of Contents poisoned Parts 2–23:**
- Body chapter headers didn't match the old regex:**
- The Fix (3 Tweaks in `build-kb.py`)

### Turns 22-24 (`extractive`)
Knowledge Base Index (Tier 2 Cold Bundles) Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.

- Knowledge Base Index (Tier 2 Cold Bundles)
- Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.
- Why `18. Countries...` still leaked onto Parts 2–23:**
- Why body chapters didn't override it:**
- (Good news: Thanks to the new `Preview:` lines, you can already see right in `llms.txt` that **all 342 questions of Chapter 4 live cleanly inside `Part 9`, `Part 10`, and `Part 11`**!)*

### Turns 25-26 (`gemini-3.6-flash`)
This unit details updates to build-kb.py to support automated and flexible static 1-turn Subject Packs constrained to <=35 KB per file for Google AI Studio URL context. The script parses table-of-contents structures from multi-chapter compendiums to construct topic-specific packs (such as ch04-government-schemes) and standalone chat bundles. It also introduces user-controlled wildcard matching via packs.json, generating a ready-to-use URL cheat sheet at _ai_bundles/packs-list.txt alongside unified System Instructions.

- MAX_PART_BYTES is enforced at 35,000 bytes to match AI Studio Playground's URL-context browse truncation ceiling
- Multi-chapter compendiums are auto-split by TOC regex pattern detection into chapter sub-packs (e.g., ch01-rbi-monetary-policy)
- Optional packs.json file allows wildcard string matching (e.g., ch04-*, core) to construct user-defined dynamic packs
- _ai_bundles/packs-list.txt compiles single-turn copy-paste URL blocks capped at <= 20 URLs per prompt
- System instructions are unified to handle both 1-turn prompt queries with direct pack URLs and 2-turn fallback discovery using llms.txt

### Turns 27-31 (`gemini-3.6-flash`)
This unit provides instructions for configuring custom subject packs via a packs.json file in the ai-kb repository root and details strategies to prevent hitting platform compute and storage limits. At a generation volume of 50 long chats per day (10,000 tokens each), pipelines risk exceeding private GitHub Actions runner minutes, Google Apps Script daily runtime caps, and AI Studio prompt limits. Recommended solutions include pre-filtering or distilling raw chats into compact Markdown cheat sheets, batching CI/CD pushes, and organizing content into small subfolders to keep pack sizes manageable.

- Generating 50 chats/day at 10k tokens each yields ~500k tokens/day (~2.25 MB/day of text), totaling ~67.5 MB/month and 1,500 files/month
- Private GitHub Actions repos have a free limit of 2,000 Linux minutes/month, where every job execution rounds up to the nearest minute
- Google Apps Script consumer limits cap execution runtime at 90 minutes/day total and 6 minutes per execution
- AI Studio Playground enforces a maximum 20-URL limit per request and a ~35–40 KB browse truncation ceiling on index files
- Individual pack sizes should be kept under ~250 KB (~7 URLs max), transitioning to a 2-level index (llms-<topic>.txt) once llms.txt nears 30 KB

### Turns 32-32 (`gemini-3.6-flash`)
This unit addresses key compute overhead and daily quota bottlenecks within a Google Apps Script to private GitHub Actions workflow designed for converting AI Studio chat sessions into Markdown and PDF format. The setup is patched by implementing dependency caching for apt, pip, and MathJax inside the GitHub Action workflow, reducing boot times by ~75%. Google Apps Script is optimized using a 25-minute idle debounce delay, a 4-hour batch trigger policy, incremental Drive search queries based on modified timestamps, and a manual PDF flush function.

- Dependency caching for apt (/tmp/apt-cache), pip (~/.cache/pip), and MathJax (/tmp/mj/node_modules) cuts GitHub Action setup time by ~75%
- PDF queueing is debounced until a chat has been idle for at least 25 minutes (PDF_IDLE_MINUTES: 25)
- GitHub Actions workflow dispatch is batched to run at most once every 4 hours (PDF_BATCH_HOURS: 4), capping monthly usage between 180–250 minutes out of the 2,000-minute free limit
- Incremental Drive folder scanning uses modifiedDate > sinceIso with a 5-minute safety overlap to reduce Apps Script execution to ~1–3 seconds per run
- Apps Script ScriptProperties has a 500 KB total storage cap, capable of holding ~2,000 chat records at ~230 bytes per entry

### Turns 33-36 (`gemini-3.6-flash`)
Presents the complete Google Apps Script codebase for cleaning AI Studio prompts, rendering clean Markdown files, and queuing PDF generation jobs to GitHub Actions. Clarifies Apps Script deployment rules, noting that code updates execute immediately for time-based triggers without requiring Web App redeployment. Evaluates three KB sync architectures (Selective Sync, Auto-Distill, and Raw Sync) across storage growth, Git bloat, LLM turn compatibility, and API reliance.

- Time-driven triggers and manual execution functions run the latest saved Apps Script code automatically without re-deploying the Web App URL.
- Updating an Apps Script Web App without altering its endpoint URL requires selecting 'Manage Deployments' -> Edit (pencil icon) -> 'New version' -> Deploy.
- Choice A (Selective Sync) limits growth to ~5–15 MB/month and preserves 1-Turn pack compatibility; Choice B (Auto-Distill) yields ~15x compression (~4.5 MB/month) but requires API calls; Choice C (Raw 50/day sync) expands at ~67.5 MB/month and risks severe Git bloat.

### Turns 37-38 (`gemini-3.6-flash`)
Implemented Choice A (Selective Sync) in Google Apps Script to handle a volume of 50 chats per day by writing private Markdown and PDFs to Google Drive while pushing only designated study chats to the public `ai-kb` GitHub repo. Selective routing relies on `[kb]` or `[core]` filename tags or placement inside a designated `KB/` Drive folder, executing single batched Git commits every 4 hours. The segment also covers troubleshooting GitHub Fine-Grained Personal Access Tokens versus Classic PATs when granting repository write permissions.

- Selective sync routes chats via `[kb]` (to `chats/<subject>/...`), `[core]` (to `core/` for Tier 1 `hot-core.md`), or by storing them in a `KB/` subfolder.
- Apps Script executes private Drive Markdown syncs on a 15-minute trigger and debounces public KB commits after 15 minutes of idle time at most every 4 hours.
- Classic GitHub tokens starting with `ghp_` work across repositories automatically, whereas fine-grained tokens (`github_pat_`) require explicit `Contents: Read and write` permissions for `ai-kb` or dedicated `AI_KB_TOKEN` configuration.

### Turns 39-39 (`gemini-3.6-flash`)
Debugged a Google Apps Script automation that processes Google AI Studio chats, generates clean Markdown files, queues PDFs for GitHub workflow rendering, and selectively syncs knowledge base content to a public GitHub repository. Addressed a Drive folder hierarchy bug where typing slashes in folder names created literal flat folder titles at root rather than nested paths. Updated Apps Script traversal logic (resolveKbTarget_) and implemented low-level Git Data API calls for batched commit tree creation.

- Google Drive UI creates flat folder names containing literal slashes (e.g., 'Google AI Studio/KB/English') when users type path strings instead of creating nested subfolders.
- Apps Script PropertiesService state map tracks file update timestamps (t), Markdown IDs (m), PDF IDs (p), turn counts (tc), and target GitHub KB paths (kbTarget).
- Selective knowledge base publishing filters files by folder context or [kb] / [core] tags, routing outputs to core/ or chats/ directory structures in GitHub.
- Batched commits to GitHub repositories without git CLI rely on GitHub Git Data API endpoint chain: fetch ref SHA -> get base tree SHA -> create blobs -> build tree -> create commit -> patch ref.

### Turns 40-40 (`gemini-3.6-flash`)
Complete Google Apps Script implementation for orchestrating AI Studio chat syncing to Markdown, PDF generation, and public Knowledge Base publishing. The script parses chat JSONs, sanitizes text while preserving math LaTeX and code blocks, and detects [kb] / [core] tags on both files and parent folder names (e.g., English[KB]). It manages dual GitHub repository integrations: queueing PDF build jobs to a private worker repository and executing batched Git tree commits to a public ai-kb repository.

- Folder & File tagging: Detects [kb] and [core] tags on folder names (e.g., English[KB]) up to 6 levels deep in Drive hierarchy, mapping output paths to core/*.md or chats/*/*.md.
- Dispatch Timing & Thresholds: Debounces PDF builds with 25-minute chat idle time and 4-hour batch intervals; debounces KB syncs with 15-minute idle time, 4-hour batch intervals, and max 25 files per commit payload.
- Single PDF Size Threshold: Sets MAX_SINGLE_PDF_BYTES to 15 MB (15 * 1024 * 1024 bytes) before splitting chat PDFs into multi-part continuation documents.
- Text & Artifact Cleaning: Uses placeholder stashing (\u0000CD_n\u0000 for code blocks, \u0000MT_n\u0000 for LaTeX math) during regex text sanitization to prevent corrupting code syntax or equations.
