# Subject Pack: c-ai-knowledg-f37c-bdb1 (Part 1/18 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 1/18]
<!-- Q-MAP: #1: Read every URL above via URL context and answer my… | #3: Where Your Project Stands (Parts 21→37) | Q2: Verify deployment & clean up temporary helpers: | Q4: Remaining deferred Apps Script polish (`FILE… | Q2: Patch `.github/workflows/build-pdfs.yml` (`FILE… | Q3: Deploy the `ai-kb` Upgrade (2-Level Index +… | Q3: Create `distill.py` (5-chat packed batching + `13s`… | Q5: Run `Build AI Knowledge Bundles→Run workflow` once to… | Q1: Large catch-all folders like `miscellaneous` (37… | Q3: `distill.py` summarizes chats independently without… | Q1: `distill.py`→Distills new/updated… | Q3: `build-kb.py`→Generates subject… | Q2: Scope of synthesis: Do you want the 1-call/run… | Q1: Google Apps Script — `Untitled.gs | #36: Surgical Patches for `render.py` and… | Q2: `.github/workflows/build-pdfs.yml` — Add `has_jobs`… | #41: Complete File 2: `.github/scripts/distill.py | #43: Complete File 4: `.github/scripts/build-kb.py | Q1: Apps Script: Replace your script with `Untitled.gs`… | Q3: `ai-kb`: Add `GEMINI_API_KEY` in Settings→Secrets and variables… -->

# AI Knowledge Bundle Index Retrieva l

## User

Read every URL above via URL context and answer my question with exact FILE citations. These URLs are arranged temporally from 21 to 37 for the project I am working on. What should we do next?

---

## Model

### URL Context Status
I read **16 of the 17 URLs** in full (`miscellaneous-p21.md` through `miscellaneous-p33.md`, plus `miscellaneous-p35.md` through `miscellaneous-p37.md`).
* **Gap (`miscellaneous-p34.md`):** `google:browse` returned an access error twice for `miscellaneous-p34.md` (`[3.2, 4.1]`), which sits between `[Part 10/14]` (`miscellaneous-p33.md`) and `[Part 12/14]` (`miscellaneous-p35.md`) of `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md`. Nothing below assumes unread content from `miscellaneous-p34.md`.

---

### Where Your Project Stands (Parts 21 → 37)
Across `p21`–`p37`, you added `[kb]`/`[core]` folder sync (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Parts 12/14–14/14]), migrated Apps Script state to Drive's `_sync_state.json` and restored the `render.py`-compatible script (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 1/14–8/14]), reviewed `AI-Studio-pdf-worker` upgrades ([Parts 8/14–9/14]), and designed the **2-level `llms.txt` + Packed Distillation + SBI PO 2027 Journey & Mistake Tracker** for `ai-kb` ([Parts 9/14–14/14]).

Here is **what to do next**, ordered so nothing breaks:

---

### 1. Stabilize & Patch Google Apps Script (`Untitled.gs`) First
1. **Confirm the PDF flood stop was run:**
   * Importing the 232 legacy May-2026 `md_sync_*` keys (which had no `p`/`pt`) caused Phase 2 to queue 38 old chats before hitting the 190s time guard and blocking Phase 3 (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]).
   * If you haven't already, run `stopPdfFloodAndRestoreBaseline()` once to settle legacy `md_sync_*` records (`rec.pt = rec.t`), cancel any unwanted 38-job workflow run in `AI-Studio-pdf-worker → Actions`, and confirm in **Executions** that `syncCleanMarkdown` returns to ~5–10s with `PDF queued: 0` and Phase 3 (`ai-kb synced`) running unblocked (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]).
2. **Verify deployment & clean up temporary helpers:**
   * Confirm **Deploy → Manage deployments** has a **New version** published for the `_sync_state.json`-aware `doPost(e)` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 7/14]), and delete temporary functions (`inspectExistingState`, `checkStateAndPdfs`, `migrateLegacyPropsAndUnlockUI`, `stopPdfFloodAndRestoreBaseline`) once verified (`[Part 4/14, Part 8/14]`).
3. **Fix the `cleanTextArtifacts_()` code-fence bug before syncing code-heavy chats:**
   * In `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 13/14] and `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14], `cleanTextArtifacts_()` uses `/```[\s\S]*?```|`[^`\n]+`/g` to stash fenced code blocks.
   * When a chat contains triple backticks inside a code string (such as `re.sub(r"^```(?:json)?...", ...)` in `distill.py`), that regex ends the fence early and treats the rest of the code as prose—collapsing lines and stripping `()`, `[0]`/`[1]`, and `https://...` URLs (visible directly in `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 9/14–10/14, 12/14–14/14]).
   * **Next fix:** Replace that regex in `cleanTextArtifacts_()` with a line-by-line fence parser (only opening/closing on lines starting with ```` ``` ````) so embedded regex/string backticks never break Markdown export.
4. **Remaining deferred Apps Script polish (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 1/14]):**
   * Batch Phase 2 PDF job pushes via Git Trees API (`1` commit per batch instead of `2N` commits) and add multi-part cleanup (`Part 1` trashing if an earlier-turn edit forces `mode = 'full'`).

---

### 2. Apply Pending Hardening Edits in `inikashx-hub/AI-Studio-pdf-worker`
Since you confirmed nothing changed in `AI-Studio-pdf-worker` since the prior day's setup (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]) and you already run `Squash Git History` weekly (`[Part 9/14]`):
1. **Patch `render.py` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 8/14–9/14]):**
   * Add `409`/`422`/`5xx` SHA-refresh retry + error logging in `delete_github_job`.
   * Add the `MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024` rollover guard in `main()` so an image-heavy `append` safely rolls over to `new_part` instead of hitting Apps Script's `doPost` memory ceiling.
2. **Patch `.github/workflows/build-pdfs.yml` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]):**
   * Add the `Check for pending jobs` (`has_jobs`) early-exit check and clean `/tmp/apt-cache/partial` + `/tmp/apt-cache/lock` permissions (`chmod -R a+rX`).
3. **Harden your existing `Squash Git History` workflow (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]):**
   * Skip creating `.github/workflows/prune-history.yml`.
   * Add `concurrency: group: ai-studio-pdf-renderer` (`cancel-in-progress: false`) and replace `git push -f origin main` with `git push --force-with-lease=main:${{ github.sha }} origin main` so a weekly squash never collides with a live PDF run or overwrites a newly queued `jobs/*.json`.

---

### 3. Deploy the `ai-kb` Upgrade (2-Level Index + Distillation + SBI PO 2027 Tracker)
Since your repo is still running the **original `build-kb.py`** (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]), execute the rollout from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 12/14, 14/14]:
1. **Add `GEMINI_API_KEY`** under `inikashx-hub/ai-kb` → **Settings → Secrets and variables → Actions** (`[Part 14/14]`).
2. **Create `core/Mentor Profile.md`** (SBI PO Aug/Sep 2027 targets, Oliveboard/PracticeMock/Guidely/Smartkeeda platforms, and `[TRACK | ...]` coaching rule) (`[Part 12/14, Part 14/14]`).
3. **Create `distill.py`** (5-chat packed batching + `13s` pacing for 70–80 chats/day, 5-model Free-Tier cascade `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → offline fallback, generating `distilled/`, `tracker/journal.json`, `core/Weak Areas & Mistake Radar.md`, `core/Mock Scoreboard.md`, and `core/Preparation Timeline.md`) (`[Part 12/14, Part 14/14]`).
4. **Edit `build-kb.py` and `.github/workflows/build-kb.yml` in place** (adds 2-level `llms.txt` → `topics/llms-*.txt`, `distilled/` packs, `hot-recent.md` compact digest + inline summaries, `hot-core.md` >34 KB split, **Journey & Mistakes** tab in `index.html`, and runs `distill.py` before `build-kb.py`) (`[Part 12/14–14/14]`).
   * **Important warning:** **Do not copy-paste `distill.py`, `build-kb.py`, or `build-kb.yml` from `miscellaneous-p35.md`–`p37.md`!** Because of the `cleanTextArtifacts_()` fence bug above, those archived exports have broken syntax: `RAW_BASE = f""` (URL stripped), `TODAY = date.today` (empty `()` stripped), `known_chapters` / `hits` / `previews` (missing `[0]`/`[1]`), `(0?|1\d|2)` (corrupted regex), and collapsed single-line blocks (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 12/14–14/14]). Copy from your original chat session or request fresh, uncorrupted copies of those 3 files before committing.
5. **Run `Build AI Knowledge Bundles → Run workflow`** once to verify `distilled/`, `tracker/journal.json`, `_ai_bundles/topics/llms-*.txt`, and the **Journey & Mistakes** UI tab deploy cleanly (`[Part 14/14]`).
6. **Optional cleanup:** Check whether you want to keep both `chats/Optimizing Two-Step LLM Routing.md` (`p21`–`p23`) and `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` (`p24`–`p37`), and consider creating a `Mock Score Log [core]` chat in Drive + pasting the `core/Mentor Profile.md` coaching protocol into your subject chats' System Instructions (`[Part 12/14, Part 14/14]`).

If you'd like, tell me which step you want to execute first—I can immediately output **clean, syntax-verified, ready-to-paste code** for either **(A)** the `cleanTextArtifacts_()` line-fence patch in `Untitled.gs`, **(B)** `AI-Studio-pdf-worker` (`render.py` + `build-pdfs.yml` + `squash-history.yml`), or **(C)** the uncorrupted `distill.py` + `build-kb.py` + `build-kb.yml` for `ai-kb`.

---

## User

Before execution; Right now, our architecture processes intra URL content nicely. I need it to process inter URLs through semantic also.

---

## Model

Pausing before execution is the right call. Right now, `ai-kb` routes and bundles purely by **Drive folder and chronology** (`_ai_bundles/packs/<subject>-pN.md`, `_ai_bundles/topics/llms-<subject>.txt`, and `hot-recent.md` in `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 5/14, 12/14–14/14])—so each URL is an **intra-URL / intra-folder island**. That causes three blind spots:
1. Large catch-all folders like `miscellaneous` (37 packs) mix unrelated topics (`Apps Script`, `PDF Worker`, `Distillation`, `SBI PO Strategy`) with no topic-level URL routing.
2. Related discussions in different folders or dates (e.g., an Oliveboard DI error in `miscellaneous` vs. a ratio shortcut in `quant`, or `chats/Optimizing Two-Step LLM Routing.md` vs. `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) never link to one another.
3. `distill.py` summarizes chats independently without synthesizing cross-chat patterns across URLs.

Because your KB is a **static GitHub Pages / `raw.githubusercontent.com` repo** queried via **AI Studio URL Context**, we can build **inter-URL semantic processing at build time** (in GitHub Actions) without needing a vector database and without draining your `~20 RPD` `gemini-4-hydrogen` generation quota.

---

### Proposed Inter-URL Semantic Architecture (4 Static Layers)

#### 1. Incremental Semantic Vectors (`tracker/embeddings.json`) — Separate Free-Tier Quota
* **What gets embedded:** Only each file's **distilled summary + title + topic/error tags** (~150–250 tokens per chat) plus `core/*.md` and `kb/` chapter summaries—never raw multi-MB chat logs.
* **Model & Quota:** Uses **`gemini-embedding-001`** (`outputDimensionality: 768` via Matryoshka scaling, `2,048` max input tokens) ``. Its Free Tier sits on a **separate quota pool** from text generation (`100 RPM`, `30,000 TPM`, `1,000 RPD`) ``. At **70–80 chats/day**, embedding distilled summaries uses ~15K tokens/day (~4 batched `batchEmbedContents` calls), and `content_sha1` caching means existing files cost **0 calls** on future runs.
* **Zero-API Deterministic Fallback:** If `GEMINI_API_KEY` is absent or rate-limited, a pure-Python **TF-IDF + concept-tag cosine vector** fallback computes links locally with zero extra dependencies.
* **Compact Storage:** Vectors are stored compactly (base64 `float16` or quantized `int8`—~1.5 KB/doc, so 1,000 docs ≈ ~1.5 MB) to avoid bloating git history.

#### 2. Inter-URL Semantic Graph & In-File Backlinks (`tracker/semantic_graph.json`)
* Every build computes cross-repo cosine similarity (boosted by shared `[TRACK]` topic/error tags and filtering out same-chat multi-part neighbors so `Part 12` doesn't waste slots pointing only to `Part 13`).
* **Direct Inter-URL Injection into Files:** `build-kb.py` injects a compact `## 🔗 Semantically Related URLs` block at the top of every `_ai_bundles/packs/<subject>-pN.md` and `distilled/<subject>/<file>.md`, containing the exact `https://raw.githubusercontent.com/...` URLs and similarity reasons for its **top 5 cross-pack / cross-subject matches**.
  * *Why this matters for URL Context:* Giving Gemini **any single URL** automatically exposes the exact semantic neighbor URLs it should fetch next or reference across folders.
* **Cross-URL Duplicate / Evolution Flags:** Pairs with similarity `>= 0.90` across folders (such as `chats/Optimizing Two-Step LLM Routing.md` vs. `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) are flagged in `semantic_graph.json` and `llms-semantic.txt` so you don't burn context window on superseded copies.

#### 3. Cross-Folder Semantic Routing & Synthesis (`llms-semantic.txt` + `_ai_bundles/semantic/*.md`)
* **Cluster across ALL folders:** Greedy/agglomerative cosine clustering groups semantically related URLs regardless of which Drive folder they came from (e.g., separating `miscellaneous-p1..p37` into distinct `Apps Script Sync`, `PDF Worker Hardening`, and `SBI PO Tracker` clusters).
* **`_ai_bundles/llms-semantic.txt` (linked at the top of root `llms.txt`):** Acts as a **2nd routing axis** alongside `topics/llms-<subject>.txt`—when you paste `llms.txt`, Gemini can route by **meaning/concept** across folders instead of folder guesses.
* **Virtual Semantic Packs (`_ai_bundles/semantic/<cluster-slug>.md`, `< 34 KB` each):** Each active cluster gets a compact semantic pack combining the distilled notes of its member chats + direct `raw.githubusercontent.com` URLs to the full source packs.
* **Cross-URL Meta-Synthesis (`core/Semantic Synthesis.md`):** Optional **1 generation call per workflow run** over the top 3–5 active clusters with new chats synthesizes multi-chat trends (e.g., *"Across 6 DI chats in Quant + Oliveboard Mocks, errors shifted from ratio conversion to 2-step approximation"*).

#### 4. GitHub Pages UI (`index.html`) — Semantic Explorer & 1-Tap Cluster Bundles
* Adds a **`🧠 Semantic Clusters`** view alongside `Packs`, `Distilled`, and `Journey & Mistakes`.
* Every pack/distilled/mistake card shows its **Top-5 Semantically Related URLs** (across folders) with a **"Copy Semantic Bundle (Top-5 URLs)"** button for one-tap pasting into Google AI Studio.
* Includes a **lightweight client-side search index** (`_ai_bundles/search-index.json`) in `index.html` so typing a concept/error instantly ranks matching URLs + their cross-linked neighbors directly in your browser.

---

### Clean Pipeline Execution Order (`build-kb.yml`)
1. `distill.py` → Distills new/updated chats (`5 chats/call`, `<=16` calls) → updates `distilled/`, `tracker/journal.json`, and `core/` trackers.
2. `semantic.py` *(new modular script)* → Incrementally embeds changed summaries (`gemini-embedding-001` `` + TF-IDF fallback) → updates `tracker/embeddings.json`, `tracker/semantic_graph.json`, and optional `core/Semantic Synthesis.md`.
3. `build-kb.py` → Generates subject packs (now with `## 🔗 Semantically Related URLs` headers), `llms.txt` + `topics/llms-*.txt` + `llms-semantic.txt` + `_ai_bundles/semantic/*.md`, `hot-recent.md`, `search-index.json`, and the upgraded `index.html`.

---

### Two Quick Confirmations Before I Generate the Clean Files
1. **Architecture layout:** Should I keep the semantic engine in its own clean **`semantic.py`** module (called between `distill.py` and `build-kb.py` in `build-kb.yml`) so each stage stays easy to debug? *(Recommended)*
2. **Scope of synthesis:** Do you want the **1-call/run Cross-URL Synthesis (`core/Semantic Synthesis.md`)** enabled by default, or embeddings + cross-URL linking + semantic packs only (saving that 1 generation call/run)?

Once you confirm (or say "go ahead with recommended defaults"), I will output the **complete, uncorrupted, ready-to-commit files** for:
* Apps Script `cleanTextArtifacts_()` fence-fix patch (`Untitled.gs`)
* `AI-Studio-pdf-worker` patches (`render.py`, `build-pdfs.yml`, `squash-history.yml`)
* `ai-kb` (`core/Mentor Profile.md`, `distill.py`, `semantic.py`, `build-kb.py`, `.github/workflows/build-kb.yml`).

---

## User

Go ahead with the recommended defaults. But, give me complete code files.

---

## Model

Below are the **complete, ready-to-commit files** implementing the approved defaults across your stack:

* **Google Apps Script (`Untitled.gs`):** Full schema-compatible script from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 7/14–8/14], with the **`cleanTextArtifacts_()` CommonMark fence-parser fix** so code blocks containing backtick regexes never corrupt exports again.
* **`inikashx-hub/AI-Studio-pdf-worker`:** Complete `.github/workflows/squash-history.yml` (pasted in full in [Part 9/14]) plus the exact surgical patches for `render.py` and `.github/workflows/build-pdfs.yml` *(the full originals of those two files reside in pre-`p21` packs not included in your URL list, so I am not guessing unseen Playwright lines; paste those two if you want full merged files)*.
* **`inikashx-hub/ai-kb`:** Complete `core/Mentor Profile.md`, `.github/scripts/distill.py`, `.github/scripts/semantic.py` (**new inter-URL semantic engine** using `gemini-embedding-001` + TF-IDF fallback, cross-folder clustering, duplicate detection, and 1-call `core/Semantic Synthesis.md`), `.github/scripts/build-kb.py` (with `## 🔗 Semantically Related URLs` headers in packs/distilled files, `llms-semantic.txt`, `_ai_bundles/semantic/*.md`, 2-level `llms.txt`, `hot-recent.md`, `search-index.json`, and 4-tab `index.html`), and `.github/workflows/build-kb.yml`.

---

## 1. Google Apps Script — `Untitled.gs`

*(Paste into your Apps Script project, save, run `syncCleanMarkdown` manually once to verify, and publish a **New version** under **Deploy → Manage deployments**.)*

> _[Superseded revision of `Untitled.gs` (951 lines) omitted — see the latest revision later in this transcript, or the full original in `_archive/chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`.]_

---

## 2. `inikashx-hub/AI-Studio-pdf-worker`

### Complete File: `.github/workflows/squash-history.yml`

```yaml
name: Squash Git History

on:
  schedule:
    - cron: '30 21 * * 6'
  workflow_dispatch:

concurrency:
  group: ai-studio-pdf-renderer
  cancel-in-progress: false

jobs:
  squash:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Check for pending jobs before squashing
        id: check
        run: |
          if ls jobs/*.json 1> /dev/null 2>&1; then
            echo "pending=true" >> "$GITHUB_OUTPUT"
          else
            echo "pending=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Squash git history safely
        if: steps.check.outputs.pending == 'false'
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git checkout --orphan temp-clean-main
          git add -A
          git commit -m "Squash git history [skip ci]"
          git branch -D main
          git branch -m main
          git push --force-with-lease=main:${{ github.sha }} origin main
```

### Surgical Patches for `render.py` and `.github/workflows/build-pdfs.yml`
*(Because the complete original code for `render.py` and `build-pdfs.yml` sits in pre-`p21` packs not included in your URL list, apply these exact blocks from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 8/14–9/14]—or paste your current `render.py` and `build-pdfs.yml` and I will merge them in full.)*

1. **`render.py` — Replace `delete_github_job` & add `18 MB` rollover guard:**

```python
MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024  # Safe ceiling below Apps Script doPost RAM cap

def delete_github_job(job_path: str, sha: str, token: str, repo: str) -> None:
    url = f"https://api.github.com/repos/{repo}/contents/{job_path}"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
    }
    cur_sha = sha
    for attempt in range(3):
        resp = requests.delete(
            url,
            headers=headers,
            json={"message": f"Clean processed job {job_path}", "sha": cur_sha},
            timeout=30,
        )
        if resp.status_code in (200, 204, 404):
            return
        if resp.status_code in (409, 422, 500, 502, 503):
            ref = requests.get(url, headers=headers, timeout=30)
            if ref.status_code == 200:
                cur_sha = ref.json().get("sha", cur_sha)
            elif ref.status_code == 404:
                return
        print(f"[WARN] delete_github_job attempt {attempt+1} HTTP {resp.status_code}: {resp.text[:200]}")
        time.sleep(1.5 * (attempt + 1))
```

In `main()`, right after merging `existing_pdf` + `new_pdf` when `mode == "append"`:

```python
if mode == "append" and merged_size_bytes > MAX_UPLOAD_PDF_BYTES:
    print(f"[INFO] Merged PDF ({merged_size_bytes} bytes) exceeds 18MB limit; rolling over to new_part.")
    mode = "new_part"
    pdf_bytes_to_upload = new_part_bytes
```

2. **`.github/workflows/build-pdfs.yml` — Add `has_jobs` early-exit & `/tmp/apt-cache` permissions:**

```yaml
      - name: Check for pending jobs
        id: jobs
        run: |
          if ls jobs/*.json 1> /dev/null 2>&1; then
            echo "has_jobs=true" >> "$GITHUB_OUTPUT"
          else
            echo "has_jobs=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Clean apt cache lock permissions
        if: steps.jobs.outputs.has_jobs == 'true'
        run: |
          sudo rm -rf /tmp/apt-cache/partial /tmp/apt-cache/lock || true
          sudo mkdir -p /tmp/apt-cache/partial
          sudo chmod -R a+rX /tmp/apt-cache || true
```

*(Gate the subsequent `apt` / `pip` / `playwright` / `python render.py` steps with `if: steps.jobs.outputs.has_jobs == 'true'`.)*

---

## 3. `inikashx-hub/ai-kb` (Complete Files)

### Complete File 1: `core/Mentor Profile.md`

```markdown
# Banking Exam Mentor Profile (SBI PO 2027)

## Target Profile
- **Primary Benchmark:** SBI PO (covers IBPS PO, IBPS Clerk, SBI Clerk, RRB PO/Clerk automatically)
- **Target Prelims:** August 2027
- **Target Mains:** September 2027
- **Primary Mock Platforms:** Oliveboard, PracticeMock, Guidely, Smartkeeda
- **Subjects:** Quantitative Aptitude & DI, Reasoning & Puzzles, English Language, General/Banking Awareness & Descriptive

---

## Coaching & Tracking Protocol (Paste into AI Studio System Instructions)
1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.
2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end of your response so the automated tracker captures it cleanly:
   `[TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill>]`
3. For mock scorecards, summarize Section-wise Score / Attempts / Accuracy / Percentile and emit `[TRACK | ...]` tags for the bottom 2 accuracy/speed drags.
4. Keep formulas, approximation tricks, and puzzle conditions crisp so weekly distillation preserves every numerical edge case.
```

---

### Complete File 2: `.github/scripts/distill.py`

> _[Superseded revision of `distill.py` (519 lines) omitted — see the latest revision later in this transcript, or the full original in `_archive/chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`.]_

---

### Complete File 3: `.github/scripts/semantic.py`

> _[Superseded revision of `semantic.py` (619 lines) omitted — see the latest revision later in this transcript, or the full original in `_archive/chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`.]_

---

### Complete File 4: `.github/scripts/build-kb.py`

> _[Superseded revision of `build-kb.py` (1036 lines) omitted — see the latest revision later in this transcript, or the full original in `_archive/chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`.]_

---

### Complete File 5: `.github/workflows/build-kb.yml`

> _[Superseded revision of `build-kb.yml` (79 lines) omitted — see the latest revision later in this transcript, or the full original in `_archive/chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md`.]_

---

### Execution Checklist
1. **Apps Script:** Replace your script with **`Untitled.gs`** above, save, run `syncCleanMarkdown` once (and confirm `stopPdfFloodAndRestoreBaseline()` was already settled if needed), then **Deploy → Manage deployments → Edit → New version**.
2. **`AI-Studio-pdf-worker`:** Commit `.github/workflows/squash-history.yml` and apply the two surgical blocks to `render.py` and `.github/workflows/build-pdfs.yml` (or paste your current `render.py` + `build-pdfs.yml` here for full merged versions).
3. **`ai-kb`:** Add `GEMINI_API_KEY` in **Settings → Secrets and variables → Actions**, commit `core/Mentor Profile.md`, `.github/scripts/distill.py`, `.github/scripts/semantic.py`, `.github/scripts/build-kb.py`, and `.github/workflows/build-kb.yml`, then manually run **Build AI Knowledge Bundles → Run workflow** once to populate `distilled/`, `tracker/embeddings.json`, `tracker/semantic_graph.json`, `_ai_bundles/llms-semantic.txt`, and the upgraded **GitHub Pages UI**.

---
