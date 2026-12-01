# Subject Pack: distilled-miscellaneous (Part 1/3)


---
## FILE: `distilled/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`

# AI Knowledge Bundle Index Retrieva l (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-12-01 | **Engine:** `gemini-3.6-flash+partial` | **Segments:** 20
- **Source:** `chats/AI Knowledge Bundle Index Retrieva l.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/AI%20Knowledge%20Bundle%20Index%20Retrieva%20l.md))
- **Concepts:** github actions, distill.py, build-kb.yml, git conflicts, gemini-embedding-2, rate limiting, rpd quota, batch processing, semantic.py, vector cache, audio briefing, github pages, validation, knowledge, bundle

## Segment-by-Segment Notes

### Turns 1-2 (`gemini-4-hydrogen`)
Audited project state across temporal packs miscellaneous-p21 through p37 (noting p34 failed google:browse twice) and sequenced stabilization steps for Untitled.gs, AI-Studio-pdf-worker, and ai-kb before rollout. Diagnosed a cleanTextArtifacts_() regex bug where embedded triple backticks inside code strings terminate fences prematurely and corrupt exports in p35-p37, warning against copying those broken scripts. Designed a 4-layer static inter-URL semantic architecture (semantic.py) inserted between distill.py and build-kb.py to link related files across Drive folders without a vector database.

- Importing 232 legacy md_sync_* keys lacking p/pt fields caused Phase 2 to queue 38 old PDFs, hitting the 190s Apps Script timeout and blocking Phase 3 until settled via stopPdfFloodAndRestoreBaseline().
- cleanTextArtifacts_() regex-based fence stashing breaks on embedded triple backticks in distill.py code strings, collapsing lines and stripping (), [0]/[1], and URLs; it requires a line-by-line fence parser.
- AI-Studio-pdf-worker hardening adds 409/422/5xx SHA-refresh retries and MAX_UPLOAD_PDF_BYTES=18MB rollover in render.py, has_jobs early exit and /tmp/apt-cache permissions in build-pdfs.yml, and concurrency plus --force-with-lease in squash-history.yml.
- semantic.py embeds 150-250 token distilled summaries via gemini-embedding-001 (outputDimensionality=768, 2048 max input tokens, separate 100 RPM / 30000 TPM / 1000 RPD quota) cached by content_sha1 as ~1.5KB float16/int8 vectors in tracker/embeddings.json with TF-IDF fallback.
- tracker/semantic_graph.json powers top-5 cross-folder Semantically Related URLs headers, >=0.90 duplicate flagging, <34KB _ai_bundles/semantic/*.md virtual packs, llms-semantic.txt, and an optional 1-call/run core/Semantic Synthesis.md.

### Turns 3-3 (`gemini-4-hydrogen`)
Delivered complete, ready-to-commit implementation files for the approved inter-URL semantic and KB sync defaults across Google Apps Script and GitHub Actions. Provided Untitled.gs with Drive _sync_state.json persistence, 190s execution guards, Phase 2 PDF job queuing, Phase 3 Git Trees API batching to inikashx-hub/ai-kb, and a CommonMark fence-parser fix for cleanTextArtifacts_(). Included the complete ai-kb build pipeline (build-kb.py with 4-tab index.html UI, search-index.json, llms-semantic.txt, and build-kb.yml orchestrating distill.py, semantic.py, and build-kb.py) alongside surgical patches for AI-Studio-pdf-worker.

- Untitled.gs enforces MAX_EXECUTION_MS=190000, MAX_JSON_BYTES=18MB, PDF_MAX_JOBS_PER_RUN=10, KB_MAX_BATCH_FILES=25, KB_BATCH_HOURS=4, and checkpoints _sync_state.json every 20 files.
- Phase 3 KB sync batches adds and deletes into a single Git Trees commit and bypasses the 4-hour cooldown when pending backlog reaches at least 10 files.
- build-kb.yml runs daily at 22:00 UTC or on chats/kb/core pushes, executing distill.py (DISTILL_MAX_CALLS=16, DISTILL_SLEEP_SEC=13.0 across 5 Gemini models) before semantic.py (ENABLE_CLUSTER_SYNTHESIS=1) and build-kb.py.
- build-kb.py generates llms.txt, _ai_bundles/llms-semantic.txt, _ai_bundles/semantic/*.md, hot-core.md, hot-recent.md, search-index.json, packs.json, and a 4-tab GitHub Pages UI (Quick & Search, Subject Packs, Semantic Clusters, Journey & Mistakes) plus .nojekyll.
- Unseen render.py and build-pdfs.yml files in AI-Studio-pdf-worker were not guessed; only surgical patches and squash-history.yml were provided.

### Turns 4-4 (`gemini-4-hydrogen`)
Review of the live AI-Studio-pdf-worker render.py pipeline uncovered a schema mismatch against earlier drafts, showing that jobs/*.json must supply mdText, assets, baseName, pdfName, updatedMs, nextTc, nextTh, part, and partStartTc while calling GAS doPost with secret and action get_pdf. The aligned architecture pairs render.py (WeasyPrint, MarkdownIt, MathJax SVG via Node, Mermaid.ink, Pygments, and pypdf merging) with a rebuilt Untitled.gs Apps Script backend using _sync_state.json and LockService atomic updates. Key safeguards include an 18 MB upload ceiling in render.py for part rollover, a 5 MB per-image attachment cap, stale-delta expectedTc validation, baseline flood protection, and a line-by-line CommonMark fence-safe text cleaner.

- Schema alignment: render.py expects jobs/<id>.json fields mdText, assets, baseName, pdfName, updatedMs, nextTc, nextTh, part, and partStartTc, and posts callbacks to GAS_WEBHOOK_URL with secret, mode, expectedTc, and action get_pdf.
- PDF rendering & sizing limits: MAX_UPLOAD_PDF_BYTES is capped at 18 * 1024 * 1024 (18 MB) below the Apps Script doPost RAM ceiling, Drive image assets are filtered below 5 * 1024 * 1024 (5 MB), and tables with >= 5 columns get compact-tbl styling on landscape wide-page.
- Retry & concurrency thresholds: MathJax node subprocess uses a 120s timeout; get_pdf retries up to 3 times with attempt * 10s backoff; final GAS callback retries up to 4 times with attempt * 15s backoff on lock timeout; LockService uses waitLock(30000).
- Stale-delta & rollover protection: doPost rejects append updates when payload.expectedTc !== prev.tc and trashes prior/duplicate PDFs unless mode === new_part.
- Flood & reset utilities: stopPdfFloodAndRestoreBaseline() sets rec.pt = rec.t and baselineSettled = true on legacy records so incremental sync does not re-render old chats, while requeueAllPastChats() clears state timestamps/counters for a full resync.
- CommonMark fence-safe cleaning: cleanTextArtifacts_() parses code fences line-by-line (auto-closing unclosed fences), stashes math blocks before stripping URLs/citations/page headers, and normalizes Markdown table delimiters.

### Turns 5-5 (`extractive`)
Can you delete that `build-kb.py` file? If it's a duplicate copy** (e.g., an old `./build-kb.py` at repo root while your workflow runs `.github/scripts/build-kb.py`), yes—keep only one at `.github/scripts/build-kb.py`.

- Can you delete that `build-kb.py` file?
- If it's a duplicate copy** (e.g., an old `./build-kb.py` at repo root while your workflow runs `.github/scripts/build-kb.py`), yes—keep only one at `.github/scripts/build-kb.py`.
- Do NOT delete its logic or overwrite it directly with my earlier `build-kb.py` draft!** The file you just pasted is **more advanced** than the earlier `p28` version and already has critical features you must keep:
- `packs.json` is an input config** for `custom-*` combo packs (my earlier draft would have overwritten `packs.json` as an output!).
- `_ai_bundles/cold/cold-*.{hash}.md`** cache-busted bundles + **2-level `_ai_bundles/llms.txt` → `_ai_bundles/topics/llms-*.txt`** routing.

### Turns 6-6 (`extractive`)
Can you delete this old JavaScript file? Yes — if you have two `.gs` files in the same Google Apps Script project** (for example `Code.gs` + `Untitled.gs`), **you must keep only ONE `.gs` file and delete the duplicate**. Apps Script shares a single global names

- Can you delete this old JavaScript file?
- Yes — if you have two `.gs` files in the same Google Apps Script project** (for example `Code.gs` + `Untitled.gs`), **you must keep only ONE `.gs` file and delete the duplicate**. Apps Script shares a single global names
- Do NOT delete its logic in favor of my previous `Untitled.gs` draft!** Just like your `build-kb.py`, this `11:06AM` script is actually newer and already contains important improvements we must keep:
- Uses your live `ScriptProperties` keys (`last_scan_iso`, `last_pdf_dispatch_ts`, `last_kb_dispatch_ts`, `sync_state_file_id_v2`).
- Has `collectCandidateFiles_()` (detects files moved **out** of `[KB]` folders and trashed files via `clearedKbIds` + `kbByFolder`), `drainAllKb` (`flushKbSyncNow()`), `oversize` skipping, and `doPostTs` concurrency prote

### Turns 7-10 (`gemini-3.6-flash`)
Upgraded the repository layout and .github/workflows/build-kb.yml workflow to execute root-level scripts distill.py, semantic.py, and build-kb.py within Python 3.11. Addressed directory cleanup by demonstrating how to delete files inside .github/scripts/ without removing .github/workflows/. Provided the full distill.py script which handles 5-chat batching, Gemini model cascades with extractive fallbacks, and automatic generation of SBI PO core trackers.

- Keep distill.py, semantic.py, and build-kb.py at repo root to match GitHub Actions steps and avoid script path errors.
- distill.py packs up to 5 chats or 55,000 characters per API call with a 13.0-second rate limit sleep between calls.
- Chronological sorting reads Updated: YYYY-MM-DD headers or fallback git log commit timestamps because GitHub checkout resets file modification times.
- Generates core markdown trackers including Weak Areas & Mistake Radar.md, Mock Scoreboard.md, and Preparation Timeline.md automatically from journal data.

### Turns 11-11 (`extractive`)
Exact filename (at repo root):** `semantic.py` File 2 of 5: `semantic.py`

- Exact filename (at repo root):** `semantic.py`
- File 2 of 5: `semantic.py`
- Distilled chats (primary semantic units for chats/)
- Any un-distilled raw chat files (fallback)
- Core docs (excluding Semantic Synthesis itself to avoid self-feedback loop)

### Turns 12-12 (`extractive`)
Exact filename (at repo root):** `build-kb.py` `<!-- source-path: ... -->` space-safe matching:** Captures paths containing spaces (such as `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) and strips old `SEMANTIC_LINKS` blocks before packing `distilled/` su

- Exact filename (at repo root):** `build-kb.py`
- `<!-- source-path: ... -->` space-safe matching:** Captures paths containing spaces (such as `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) and strips old `SEMANTIC_LINKS` blocks before packing `distilled/` su
- XSS/quote-safe copy buttons:** Replaces inline `JSON.stringify(...)` inside `onclick` attributes in Semantic Clusters & Search cards with index-based JS lookups so apostrophes or special characters in chat titles never b
- File 3 of 5: `build-kb.py`
- bg: #0b1020; --card: #141b2d; --card2: #1b243b; --border: #283454;

### Turns 13-13 (`extractive`)
Why it happened Is it harmless?** Yes—your actual Python code in `build-kb.py` is untouched, and run **#41** is running normally.

- Why it happened
- Is it harmless?** Yes—your actual Python code in `build-kb.py` is untouched, and run **#41** is running normally.
- How to avoid it next time:** Type a quick manual title (e.g. `Update build-kb.py`) in the commit summary box instead of tapping the Copilot commit-message generator on large pastes.
- One Thing to Check Right Below It (Run `#40` ❌)
- Wait 1–2 minutes for **Run `#41`** (`In progress`) to finish.

### Turns 14-14 (`extractive`)
Why it froze Updated `build-kb.py` (Complete Fixed File)

- Why it froze
- Updated `build-kb.py` (Complete Fixed File)
- (Replace `build-kb.py` at repo root with this file and commit—Pages will rebuild automatically.)*
- bg: #0b1020; --card: #141b2d; --card2: #1b243b; --border: #283454;
- text: #eef2ff; --muted: #94a3b8; --accent: #3b82f6; --ok: #10b981; --warn: #f59e0b;
- **Drill [Quant / <Exact Topic> · <Conceptual/Calculation/Time-Trap/Reading/Guessing>]:** <Specific 1-line drill>

### Turns 15-18 (`extractive`)
(Transparency note: I don't have live web search enabled in this turn, so references to Claude Projects, ChatGPT Projects, and NotebookLM reflect their established architectures through early 2026—exact per-plan file/sou Side-by-Side Architecture Comparison

- (Transparency note: I don't have live web search enabled in this turn, so references to Claude Projects, ChatGPT Projects, and NotebookLM reflect their established architectures through early 2026—exact per-plan file/sou
- Side-by-Side Architecture Comparison
- Where Your Hybrid Architecture Wins Decisively
- Closed-loop memory at high volume (70–80 chats/day):**
- Transparent, non-lossy routing for huge KBs:**

### Turns 19-19 (`extractive`)
Key Upgrades Applied % Flagship Quality Inside `20 RPD` (`distill.py`):** Raises packing to `10` chats / `110 KB` (`~27K` tokens) at `15s` pacing—cutting 70–80 chats/day to **7–8 calls/day** inside **`gemini-4-hydrogen`'s `20 RPD`** (`~600`

- Key Upgrades Applied
- % Flagship Quality Inside `20 RPD` (`distill.py`):** Raises packing to `10` chats / `110 KB` (`~27K` tokens) at `15s` pacing—cutting 70–80 chats/day to **7–8 calls/day** inside **`gemini-4-hydrogen`'s `20 RPD`** (`~600` 
- Gemini 4 Hydrogen REST API Compliance (`distill.py` & `semantic.py`):** Removes deprecated `temperature` (fixed on Gemini 4 & 3.8 Flash) ``, locks JSON output with formal `responseSchema` ``, uses `systemInstruction`, an
- Canonical SBI PO 2027 Taxonomy + Revision Queue (`distill.py`):** Normalizes topic names across `Quant`, `Reasoning`, `English`, and `GA` so `core/Weak Areas & Mistake Radar.md` aggregates accurately and surfaces a **`🔥 
- Updated File 1: `distill.py`

### Turns 20-21 (`gemini-3.6-flash`)
This turn addresses Gemini API rate limit constraints and designs an audio interview preparation pipeline for SBI PO aspirants. It details why key rotation violates Google ToS and fails to increase per-project quota limits, offering multi-model fallback chains and paid tier upgrades as compliant solutions. Additionally, it outlines zero-cost daily audio briefings via dedicated TTS API quotas and a browser-based conversation initiation framework using standard communication models.

- Gemini API rate limits (RPM, TPM, RPD) are enforced per Google Cloud project, rendering multi-key rotation ineffective and non-compliant under Google ToS Section 2(d).
- Free-tier RPD quotas reset daily at midnight Pacific Time (1:30 PM IST).
- Model fallback chain (gemini-4-hydrogen -> 3.8-flash -> 3.6-flash) provides up to 60 RPD using temporary re-distillable extractive placeholders.
- Gemini TTS models operate on dedicated quotas (20 RPD combined), allowing daily 2-speaker audio generation without consuming text distillation allowances.
- Conversation initiation drills utilize PREP (Point-Reason-Example-Point) for Group Exercises and OBQ (Observation-Bridge-Open Question) for personal interviews.

### Turns 22-22 (`gemini-3.6-flash`)
This turn implements automated daily multi-speaker TTS Audio Overviews and a browser-only interview initiation coach within the AI Knowledge Bundle system. Using script files audio.py and build-kb.py alongside GitHub Actions, the system generates study briefings and initiation drills using gemini-3.8-flash-tts and gemini-3.8-flash-lite-tts, compressing 24 kHz WAV files into 64 kbps MP3s with a 7-day rolling retention window. It also adds an Audio & Interview interface with dynamic audio sampling, acoustic latency measurement, and optional gemini-3.8-live WebSocket integration via local browser storage.

- TTS quota isolation executes max 1x/day using gemini-3.8-flash-tts and gemini-3.8-flash-lite-tts with 23s sleep intervals to adhere to 3 RPM / 10 RPD limits.
- Audio compression converts 24 kHz WAV to 64 kbps MP3 via ffmpeg with a 7-day rolling retention policy.
- Browser-only AI coach stores API keys strictly in localStorage and streams mic audio via gemini-3.8-live WebSockets.
- Mic recorder measures acoustic start latency at 0.1s precision and resamples audio to 16 kHz PCM for live evaluation.
- Syntax error fix: Remove stray Markdown code fences (```python and ```) at the absolute top and bottom of audio.py.

### Turns 23-31 (`extractive`)
Timeline of Bottlenecks (Earliest → Latest) Weeks 1–4: Gemini Free Tier `20 RPD` & Private PDF Worker Minutes**

- Timeline of Bottlenecks (Earliest → Latest)
- Weeks 1–4: Gemini Free Tier `20 RPD` & Private PDF Worker Minutes**
- Gemini API (`20 RPD` on `4-hydrogen` / `3.8-flash` / `3.6-flash`):** Already handled for daily runs (`7–8 calls/day` at 10 chats/call), unless you fire multiple manual `workflow_dispatch` runs in one day.
- Private `AI-Studio-pdf-worker` (`2,000` Linux minutes / `$12` compute/month on GitHub Free):** Standard Actions runners are unlimited only on **public** repos; **private** repos cap at `2,000` Linux min/month (then block
- Risk:* If all 70–80 chats/day queue PDFs across 4–6 batches/day (~150 runs/mo × ~3–5 min/run), you sit at ~450–750 min/mo normally—but a full `requeueAllPastChats()` or uncached `apt`/`WeasyPrint` rebuild can burn throug

### Turns 32-32 (`extractive`)
What Changed for 1M-Token Threads Zero Middle-Turn Data Loss (`split_chat_into_segments`):** Chats over `28 KB` split forward along `## User` turn boundaries into `~42 KB` (`~10.5K`-token) segments (`Turns 1–18`, `Turns 19–36`, ...)—or clean heading/para

- What Changed for 1M-Token Threads
- Zero Middle-Turn Data Loss (`split_chat_into_segments`):** Chats over `28 KB` split forward along `## User` turn boundaries into `~42 KB` (`~10.5K`-token) segments (`Turns 1–18`, `Turns 19–36`, ...)—or clean heading/para
- True Incremental Tail Distillation:** Each segment is cached by its own `sha1` inside `tracker/journal.json["chats"][path]["segments"]`. When you append new turns to a 1M-token thread today, **all unchanged earlier segme
- Zero-Cost Migration of Existing Small Chats:** Existing cached chats (`<= 28 KB`) automatically upgrade to the segmented format in `journal.json` without re-calling Gemini, while previously truncated mega-chats automatic
- Complete Upgraded File: `distill.py`

### Turns 33-33 (`extractive`)
Upgrading to `gemini-embedding-2` (from `gemini-embedding-001`) Better accuracy on your mix of notes:** Jumps from `76.0` → **`84.0`** on MTEB Code (Apps Script/Python/CI threads) and `68.4` → **`69.9`** on Multilingual text, with a **`8,192`-token** context window (4x larger than `0

- Upgrading to `gemini-embedding-2` (from `gemini-embedding-001`)
- Better accuracy on your mix of notes:** Jumps from `76.0` → **`84.0`** on MTEB Code (Apps Script/Python/CI threads) and `68.4` → **`69.9`** on Multilingual text, with a **`8,192`-token** context window (4x larger than `0
- Free Tier & Dimensions:** Available on the Free Tier (**`1,000 RPD`**) `` ``, with built-in Matryoshka auto-normalization at **`768`**, `1536`, or `3072` dimensions ``. (`768` hits `67.99` vs `68.17` at `1536` on MTEB—**
- Future Multimodal Bonus:** Text, PNG/JPEG DI screenshots, MP3 briefings (`<=180s`), and PDFs (`<=6 pages`) share **one unified vector space** if you ever want cross-modal search later ``.
- Three Breaking Changes We Must Handle in `semantic.py`

### Turns 34-34 (`extractive`)
What Changed in `semantic.py` Switched to `gemini-embedding-2` (`768` dims, `8,192`-token context):**

- What Changed in `semantic.py`
- Switched to `gemini-embedding-2` (`768` dims, `8,192`-token context):**
- Drops `taskType` and prepends Google's documented inline prefix **`task: clustering | query: ...`** `` ``.
- Automatically wipes any old `gemini-embedding-001` vectors in `tracker/embeddings.json` once so incompatible vector spaces never mix `` ``.
- Segment-Level Vectors for 1M-Token Threads:** Reads `segments[]` from your upgraded `distill.py` (`journal.json` v3) so each `~42 KB` turn segment is embedded & cached individually by `sha1` (`0` re-embedding on unchange

### Turns 35-35 (`gemini-3.6-flash`)
Verification steps for validating automated GitHub Actions workflow runs after deploying index retrieval and script updates. Outlines expected log signatures for vector cache resets in semantic.py, segment-delta execution in distill.py, and audio generation via Gemini TTS. Confirms workflow for appending [KB] tags to drive files to trigger study bundle updates.

- semantic.py triggers a clean vector cache reset when switching embedding specs (gemini-embedding-001:768 to gemini-embedding-2:768).
- distill.py processes new segment deltas without re-running existing small chats (0 wasted API calls).
- Deploy-pages step delivers refreshed MP3 audio briefings to the GitHub Pages Audio & Interview section.

### Turns 36-36 (`gemini-3.6-flash`)
This update resolves GitHub Actions Step 10 deployment failures and Python script execution errors within the AI Knowledge Bundle pipeline. Workflow configuration `build-kb.yml` is updated to perform clean git resets against origin/main to eliminate rename and content merge conflicts during automated commits. Additionally, `distill.py` is patched to handle full 429 quota error strings without truncation and reduces batch sizing to 6 units or 75 KB to prevent read timeouts on Gemini Flash API calls.

- Git merge conflict exit code 128 resolved by replacing git pull --rebase with git fetch origin main and git reset --hard origin/main.
- distill.py batch limits dropped to PACK_MAX_UNITS = 6 and PACK_MAX_CHARS = 75_000 to remain within 180s HTTP timeout window.
- Error string truncation fixed (err_txt[:320]) to ensure is_daily_quota_error() detects PerDay RPD limit resets accurately.
- Free-tier 20 RPD Gemini quota resets daily at 1:30 PM IST.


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
