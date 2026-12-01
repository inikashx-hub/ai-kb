<!-- source-path: chats/Optimizing Two-Step LLM Routing.md -->

# Optimizing Two-Step LLM Routing (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-27 | **Engine:** `gemini-3.6-flash+partial` | **Segments:** 16
- **Source:** `chats/Optimizing Two-Step LLM Routing.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Optimizing%20Two-Step%20LLM%20Routing.md))
- **Concepts:** google apps script, drive chat syncing, github tree api batch commit, knowledge base publishing, pdf generation debouncing, markdown text sanitization, latex math stashing, folder tag resolution, google drive api, github git data api, markdown sync, state management, propertyservice, knowledge base, batch commits

## Segment-by-Segment Notes

### Turns 1-7 (`extractive`)
First, Two Crucial Rules for GitHub + URL Context Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**

- First, Two Crucial Rules for GitHub + URL Context
- Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**
- Public repos only:**
- Method 1: The "Saved Prompt + Sharded Bundles" Setup (Best for < 20 Files / Medium KBs)
- Organize your repo into topic files** (e.g., `docs/architecture.md`, `docs/api-spec.md`, `notes/decisions.md`).

### Turns 8-12 (`extractive`)
The 2 Code Files (Exact Paths Required) `scripts/build_kb.py`** → The Python builder script.

- The 2 Code Files (Exact Paths Required)
- `scripts/build_kb.py`** → The Python builder script.
- `.github/workflows/build-kb.yml`** → The GitHub Action workflow.
- (GitHub Actions only detects workflows inside `.github/workflows/`, and that workflow specifically runs `scripts/build_kb.py`, so those folder names must match exactly.)*
- Your Knowledge Files (`.md` and `.txt`)

### Turns 13-17 (`extractive`)
Your folder is named **`chats/`** at the root (instead of `kb/chats/`). Your Python file is at the root named **`build-kb.py`** (with a hyphen, instead of `scripts/build_kb.py`).

- Your folder is named **`chats/`** at the root (instead of `kb/chats/`).
- Your Python file is at the root named **`build-kb.py`** (with a hyphen, instead of `scripts/build_kb.py`).
- Fix 1: Update `.github/workflows/build-kb.yml`
- Open **`.github/workflows`** → tap **`build-kb.yml`** → tap the **pencil icon (✏️)** to edit.
- Replace everything with this:

### Turns 18-18 (`extractive`)
Auto-Splits Giant Files (<65 KB Chunks):** Splits large books/compendiums like `document.md` cleanly at `#` / `##` chapter boundaries (ignoring `#` inside code blocks) so URL Context reads **100% of every fetched part**  Protects `hot-recent.md`:** Never dumps huge (>40 KB) compendiums into `hot-recent.md`, and caps `hot-recent.md` at 70 KB total (newest chats first) so Turn 1 stays fast and complete.

- Auto-Splits Giant Files (<65 KB Chunks):** Splits large books/compendiums like `document.md` cleanly at `#` / `##` chapter boundaries (ignoring `#` inside code blocks) so URL Context reads **100% of every fetched part** 
- Protects `hot-recent.md`:** Never dumps huge (>40 KB) compendiums into `hot-recent.md`, and caps `hot-recent.md` at 70 KB total (newest chats first) so Turn 1 stays fast and complete.
- Dual-Mode Indexing (`Chats` vs. `Compendiums`):**
- For **AI Studio chats** (`## User` / `## Model`): extracts **User Questions + `###` subheadings**.
- For **Books / Compendiums** (like `document.md`): extracts **`#`, `##`, and `###` chapter titles** so `llms.txt` points straight to the exact chapter part.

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

### Turns 22-23 (`extractive`)
Knowledge Base Index (Tier 2 Cold Bundles) Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.

- Knowledge Base Index (Tier 2 Cold Bundles)
- Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.
- Why `18. Countries...` still leaked onto Parts 2–23:**
- Why body chapters didn't override it:**
- (Good news: Thanks to the new `Preview:` lines, you can already see right in `llms.txt` that **all 342 questions of Chapter 4 live cleanly inside `Part 9`, `Part 10`, and `Part 11`**!)*

### Turns 24-25 (`extractive`)
Option 1: Static "Subject Packs" via URL Context *(Best if You Want Pure GitHub + URL Toggle)* Pack A (Schemes & Economy):** `schemes-1.md`, `schemes-2.md`, `schemes-3.md`, `economy.md`, `hot-recent.md`

- Option 1: Static "Subject Packs" via URL Context *(Best if You Want Pure GitHub + URL Toggle)*
- Pack A (Schemes & Economy):** `schemes-1.md`, `schemes-2.md`, `schemes-3.md`, `economy.md`, `hot-recent.md`
- Pack B (Static GK, Days, Awards & Sports):** `days.md`, `awards-sports.md`, `static-gk.md`, `hot-recent.md`
- Pack C (Banking & RBI):** `rbi.md`, `banking-1.md`, `banking-2.md`, `banking-3.md`, `hot-recent.md`
- How 1-Turn works:**

### Turns 26-30 (`extractive`)
Auto-Packs by Folder & Chapter (Zero Hardcoding):** Any folder you create (e.g., `chats/quant/`, `chats/coding/`) automatically becomes its own pack (`quant-p1.md`, `coding-p1.md`).

- Auto-Packs by Folder & Chapter (Zero Hardcoding):**
- Any folder you create (e.g., `chats/quant/`, `chats/coding/`) automatically becomes its own pack (`quant-p1.md`, `coding-p1.md`).
- Any multi-chapter book automatically creates **one pack per chapter** using its own TOC title (`ch04-government-schemes-p1..p3.md`, `ch13-important-days-p1.md`, etc.)—works on *any* subject or PDF you upload in the futur
- Optional `packs.json` to Bundle Your Own Custom Packs:**
- One Prompt Supports Both Modes:**

### Turns 31-31 (`extractive`)
Drive saves become instant again (tiny JSONs instead of multi-MB ones), and your AI Studio quota goes much further. Your private converter doesn't have to keep re-rendering a giant 150-page PDF every time you send one new prompt!

- Drive saves become instant again (tiny JSONs instead of multi-MB ones), and your AI Studio quota goes much further.
- Your private converter doesn't have to keep re-rendering a giant 150-page PDF every time you send one new prompt!
- How to Cut Your Private Repo Compute by ~85–90%
- Separate Fast `.md` Conversion from Heavy `.pdf` Rendering
- `.md` conversion (`JSON → .md`)** is pure text parsing—converting 25 AI Studio JSONs in one Python batch takes **< 2 seconds** (or can even run directly inside Google Apps Script using `JSON.parse()` for **0 GitHub minut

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

### Turns 37-37 (`extractive`)
How You Control What Goes to `ai-kb` Tag in filename:** Add **`[kb]`** anywhere in the chat title/filename (e.g., `Percentages Tricks [kb]`) → syncs to `chats/<your-subject-folder>/...` in `ai-kb` (the `[kb]` tag is automatically stripped from the GitHub fi

- How You Control What Goes to `ai-kb`
- Tag in filename:** Add **`[kb]`** anywhere in the chat title/filename (e.g., `Percentages Tricks [kb]`) → syncs to `chats/<your-subject-folder>/...` in `ai-kb` (the `[kb]` tag is automatically stripped from the GitHub fi
- Core cheat sheets:** Add **`[core]`** in the filename (e.g., `Math Formulas [core]`) → syncs to `core/` in `ai-kb` (always loaded in Tier 1 `hot-core.md`).
- Or use a `KB` folder:** Put files inside a folder named **`KB`** inside your AI Studio folder (e.g., `Google AI Studio/KB/Maths/...` or `Google AI Studio/KB/core/...`) → auto-syncs everything inside `KB/` without needing
- Step 1: Give Apps Script Write Access to `ai-kb` (Important!)

### Turns 38-38 (`extractive`)
Step 1: Check Your Token Prefix in Apps Script In Google Apps Script, tap **Project Settings (⚙️ gear icon)** on the left.

- Step 1: Check Your Token Prefix in Apps Script
- In Google Apps Script, tap **Project Settings (⚙️ gear icon)** on the left.
- Scroll down to **Script Properties** and look at `GITHUB_TOKEN`:
- If it starts with **`ghp_`** *(Classic token)* → **You don’t need to change anything!** It already works on both repos.
- If it starts with **`github_pat_`** *(Fine-grained token)* → Follow Step 2 below.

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

<!-- SEMANTIC_LINKS_START -->
## 🔗 Semantically Related URLs (Inter-URL Links)
- **[miscellaneous] Fixing GitHub Actions Workflow Errors · Turns 15-15** (`sim=0.79` · shared: `google apps script`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Fixing%20GitHub%20Actions%20Workflow%20Errors.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md)
- **[miscellaneous] AI Knowledge Bundle Index Retrieva l · Turns 4-4** (`sim=0.76`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/AI%20Knowledge%20Bundle%20Index%20Retrieva%20l.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-ai-knowledge-bundle-index-retrieva-l-p1.md)
- **[miscellaneous] document · Section 1** (`sim=0.68`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/document.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md)
- **[core] Preparation Timeline** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md)
- **[core] Weak Areas & Mistake Radar** (`sim=0.62`) → [Summary/Doc](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md)
<!-- SEMANTIC_LINKS_END -->
