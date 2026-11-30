# Subject Pack: miscellaneous (Part 32/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/12]

```python
    r_del = requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': sha}, timeout=20)
    if r_del.status_code in (409, 422, 500, 502, 503):
        r_get = requests.get(url, headers=headers, timeout=20)
        if r_get.status_code == 200:
            fresh_sha = r_get.json().get('sha')
            if fresh_sha:
                r_del = requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': fresh_sha}, timeout=20)
    if r_del.status_code not in (200, 204):
        print(f'Warning: failed deleting {rel_path} ({r_del.status_code}): {r_del.text[:200]}')
```

**Edit B — Pre-upload >18 MB Merged PDF Guard inside `main()`:** In `main()`, right after `final_pdf_bytes = ...` and before building `payload` (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/9]) [1.1], add the 18 MB auto-rollover guard (so an image-heavy delta never crashes `doPost` memory) and pass `upload_mode`, `upload_pdf_name`, `upload_part`, and `upload_part_start_tc` in `payload`:

```python
        MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024
        upload_mode = mode
        upload_pdf_name = job['pdfName']
        upload_part = job.get('part', 1)
        upload_part_start_tc = job.get('partStartTc', 0)

        if upload_mode == 'append' and len(final_pdf_bytes) > MAX_UPLOAD_PDF_BYTES:
            upload_mode = 'new_part'
            upload_part = int(job.get('part') or 1) + 1
            upload_part_start_tc = int(job.get('expectedTc') or 0)
            upload_pdf_name = f"{job['baseName']} (Part {upload_part}).pdf"
            part_md = f"# {job['baseName']} (Part {upload_part})\n\n" + re.sub(r'^#\s+.*?\n+', '', job['mdText'], count=1)
            part_html = build_html(part_md, job.get('assets', []), f"{job['baseName']} (Part {upload_part})", is_continuation=True)
            final_pdf_bytes = weasyprint.HTML(string=part_html).write_pdf()
            print(f'Merged PDF >18 MB; auto-rolled over to {upload_pdf_name} ({len(final_pdf_bytes)/1024:.1f} KB).')

        payload = {
            'secret': secret,
            'mode': upload_mode,
            'sourceId': job['sourceId'],
            'updatedMs': job['updatedMs'],
            'pdfName': upload_pdf_name,
            'pdfB64': base64.b64encode(final_pdf_bytes).decode('ascii'),
            'expectedTc': job.get('expectedTc', 0),
            'nextTc': job['nextTc'],
            'nextTh': job['nextTh'],
            'part': upload_part,
            'partStartTc': upload_part_start_tc,
        }
```

---

### 2. `.github/workflows/build-pdfs.yml`
Built directly on your existing workflow (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 9/14]) [1.4], adding an empty-queue early exit and cleaning `/tmp/apt-cache/partial` + `lock` so `actions/cache@v4` never hits `_apt` permission issues:

```yaml
name: Render AI Studio PDFs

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
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Check for pending jobs
        id: check
        run: |
          if ls jobs/*.json >/dev/null 2>&1; then
            echo "has_jobs=true" >> "$GITHUB_OUTPUT"
          else
            echo "has_jobs=false" >> "$GITHUB_OUTPUT"
            echo "No pending jobs in jobs/."
          fi

      - name: Cache apt packages, pip wheels, and MathJax
        if: steps.check.outputs.has_jobs == 'true'
        uses: actions/cache@v4
        with:
          path: |
            /tmp/apt-cache
            ~/.cache/pip
            /tmp/mj/node_modules
          key: pdf-deps-${{ runner.os }}-v1

      - name: Install WeasyPrint dependencies and Emoji/Symbol fonts
        if: steps.check.outputs.has_jobs == 'true'
        run: |
          sudo mkdir -p /tmp/apt-cache
          sudo apt-get update -qq
          sudo apt-get -o Dir::Cache::Archives=/tmp/apt-cache install -y -qq \
            libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0 \
            fontconfig fonts-noto-color-emoji fonts-noto-core fonts-symbola
          sudo rm -rf /tmp/apt-cache/partial /tmp/apt-cache/lock || true
          sudo chmod -R a+rX /tmp/apt-cache || true
          fc-cache -f

      - name: Install Python packages
        if: steps.check.outputs.has_jobs == 'true'
        run: |
          python3 -m pip install --break-system-packages -q \
            weasyprint markdown-it-py pygments beautifulsoup4 requests pypdf

      - name: Install MathJax Node engine
        if: steps.check.outputs.has_jobs == 'true'
        run: |
          if [ ! -d "/tmp/mj/node_modules/mathjax-full" ]; then
            mkdir -p /tmp/mj
            npm install --no-save --prefix /tmp/mj mathjax-full@3
          fi

      - name: Render pending jobs and deliver to Drive
        if: steps.check.outputs.has_jobs == 'true'
        env:
          GAS_WEBHOOK_URL: ${{ secrets.GAS_WEBHOOK_URL }}
          GAS_SECRET: ${{ secrets.GAS_SECRET }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPO: ${{ github.repository }}
        run: python3 render.py
```

---

### 3. New File: `.github/workflows/prune-history.yml` (Monthly History Squash)
Eliminates permanent `.git` history bloat from deleted `jobs/*.json` blobs (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 9/9]) [1.2], using the same `ai-studio-pdf-renderer` concurrency group + `--force-with-lease` so it never collides with a live PDF batch:

```yaml
name: Prune Worker Git History

on:
  schedule:
    - cron: "0 21 1 * *"   # 1st of each month at 21:00 UTC (02:30 IST)
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: ai-studio-pdf-renderer
  cancel-in-progress: false

jobs:
  prune:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 1

      - name: Verify queue is empty before pruning
        id: check
        run: |
          if ls jobs/*.json >/dev/null 2>&1; then
            echo "Pending jobs found in jobs/; skipping prune."
            echo "safe=false" >> "$GITHUB_OUTPUT"
          else
            echo "safe=true" >> "$GITHUB_OUTPUT"
          fi

      - name: Squash main to clean orphan commit
        if: steps.check.outputs.safe == 'true'
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git checkout --orphan clean-main
          git add -A
          git commit -m "chore: monthly orphan history reset"
          git branch -M clean-main main
          git push --force-with-lease=main:${{ github.sha }} origin main
```

---

Once those 3 updates are committed, all three layers of your hybrid (**Apps Script**, **`ai-kb`**, and **`AI-Studio-pdf-worker`**) are fully upgraded and hardened! Let me know if any test run needs tweaking.

---

## User

Didn't squash history present in your URLs?

---

## Model

**No** — there is no history-squashing workflow (`prune-history.yml` or `git checkout --orphan`) implemented anywhere in those URLs.

What your URLs actually covered was:
* `FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 7/9, Part 9/9]: Identified that deleted `jobs/*.json` blobs remain permanently in `AI-Studio-pdf-worker`'s `.git` history, and reduced per-commit growth by **~98%** (`~40–60 KB` instead of `~2.5–6 MB`) via Option A's incremental delta payloads.
* `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 11/14]: Mentioned rotating `ai-kb` annually (`ai-kb-2026`, `ai-kb-2027`) only under Choice C (50 raw chats/day), before you chose Choice A.

So adding **`.github/workflows/prune-history.yml`** on `AI-Studio-pdf-worker` is brand-new—it closes that remaining `.git` history bloat warning cleanly while keeping your Option A `render.py` and `build-pdfs.yml` setup intact.

---

## User

name: Squash Git History

on: schedule:
    - cron: '30 21 * * 6' # Weekly: Sunday 03:00 AM IST (Saturday 21:30 UTC)
  workflow_dispatch:

permissions: contents: write

jobs: squash: runs-on: ubuntu-latest steps:
      - name: Checkout latest 2 commits
        uses: actions/checkout@v4 with: fetch-depth: 2

      - name: Squash history into a single commit
        run: | COMMIT_COUNT=$(git rev-list --count HEAD) echo "Checked commit count: $COMMIT_COUNT" if [ "$COMMIT_COUNT" -le 1 ]; then echo "History already has 1 commit. Skipping." exit 0 fi

          # Safety check for AI-Studio-pdf-worker: skip if queued jobs are waiting
          if [ -d "jobs" ] && [ -n "$(find jobs -maxdepth 1 -name '*.json' -print -quit)" ]; then echo "Pending jobs found in jobs/. Skipping squash this run." exit 0 fi

          git config user.name "github-actions[bot]" git config user.email "github-actions[bot]@users.noreply.github.com"

          git checkout --orphan temp-clean-main git add -A git commit -m "chore: squash repository history [skip ci]" git branch -M main git push -f origin main. Seriously, you didn't find this one on URLs

---

## Model

I genuinely re-checked the exact parts you shared, and **`Squash Git History` is not in any of the 24 URLs from the start of this session**:

* `FILE: chats/Fixing GitHub Actions Workflow Errors.md` ends at **[Part 9/9]** (right after the Option A savings breakdown; `...-p10.md` doesn't exist [1.4]).
* `FILE: chats/Optimizing Two-Step LLM Routing.md` ends at **[Part 14/14]** (right after the `English[KB]` Apps Script update).

Just like your GitHub Pages UI (`index.html` / `deploy-pages@v4`) in `ai-kb` and your `_sync_state.json` (`gh_state_file_id`) in Apps Script, **`Squash Git History` was built in another chat that wasn't included in those 24 URLs.**

---

### What to Do With `AI-Studio-pdf-worker` Now
1. **Skip `.github/workflows/prune-history.yml` completely** — your existing **`Squash Git History`** workflow already handles `--orphan` squashing weekly (`fetch-depth: 2` + `find jobs -maxdepth 1 -name '*.json'` is smart and clean).
2. **Optional 2-line safety hardening on your existing `Squash Git History`:**
   * Add **`concurrency:`** matching `build-pdfs.yml` so a delayed PDF run and weekly squash never overlap:
     ```yaml
     concurrency:
       group: ai-studio-pdf-renderer
       cancel-in-progress: false
     ```
   * Change `git push -f origin main` to **`git push --force-with-lease=main:${{ github.sha }} origin main`** so if Apps Script happens to push a new `jobs/*.json` during those ~3 seconds, the squash aborts safely instead of overwriting the new job.

And for `AI-Studio-pdf-worker`, that means only the **`render.py`** guards (409 retry + >18 MB rollover) and **`build-pdfs.yml`** (`has_jobs` check + `/tmp/apt-cache` permissions) apply!

---

## User

You confuse across previous chats files. Can we add automated distillation layer in GitHub?

---

## Model

**Yes — cleanly, incrementally, and without touching Apps Script at all.**

Because your raw exports already land in `chats/` inside `inikashx-hub/ai-kb`, GitHub Actions can automatically distill each new or updated chat into a compact **2–4 KB cheat sheet** inside a **`distilled/`** folder right before `build-kb.py` builds `_ai_bundles/` and `index.html`.

---

### How It Fits Your Current `ai-kb` Pipeline
1. **Raw `chats/` stay untouched** as the source of truth for exact `FILE:` citations and Tier 2 Cold bundles.
2. **`distill.py` runs incrementally inside `build-kb.yml`** right before `python3 build-kb.py`:
   * Embeds `<!-- source-sha256: ... -->` in each `distilled/...` file so **unchanged chats are skipped (0 work / 0 API calls)**.
   * Skips giant `kb/` Q&A compendiums by default (since those are already structured chapter question banks).
   * Compresses a ~45 KB–450 KB multi-turn chat down to **~2–4 KB** (key rules, final working code/configs only, gotchas, and a `Source:` pointer back to the raw file).
3. **`build-kb.py` packs `distilled/` into 1-Turn Cheat-Sheet Packs:**
   * Creates `distilled-<subject>-p1..pN.md`, `distilled-all-p1..pN.md`, and a **Distilled** tab in your `index.html` 1-Tap UI, plus populates `hot-recent.md` with full distilled summaries of your last 14 days.
   * **Impact:** Instead of needing 24 URLs across 2 turns for two long troubleshooting chats, **10–15 distilled chats fit inside a single 35 KB URL**.

---

### Choose Your Distillation Engine
* **Option A — True LLM Distillation (`GEMINI_API_KEY` secret):** Uses a Google AI Studio Gemini API key via pure Python stdlib (`urllib`, zero extra installs) with a per-run cap (`MAX_PER_RUN`) and sleep to stay inside free-tier rate limits. Summarizes concepts, drops dead troubleshooting attempts, and keeps only final solutions.
* **Option B — Zero-API Deterministic Extractor (100% offline Python):** Extracts `## User` prompts, `###` headings, takeaways, and **only the final code/YAML blocks** per chat (stripping repeated intermediate script pastes). Zero keys or rate limits, though it can't rewrite/summarize prose paragraphs.
* **Option C — Hybrid (Recommended):** Uses `GEMINI_API_KEY` (`gemini-2.5-flash`) by default and automatically falls back to Option B if rate-limited (`429`) or no key is configured.

---

### 2 Quick Confirmations Before I Write the Files
1. Which engine do you want: **A**, **B**, or **C**?
2. Which `build-kb.py` is currently live in `inikashx-hub/ai-kb`—the **original one you pasted earlier** or the **merged 2-level index version**—so I patch directly on top of your exact live `build-kb.py` and `build-kb.yml`?

---

## User

Hasn't Gemini 2.5 Flash been in the retirement stage before I confirm?

---

## Model

**Good catch — yes, `gemini-2.5-flash` is already deprecated and removed from Google AI Studio.**

Here is the current official status:
* **Retirement / Routing:** `gemini-2.5-flash` is restricted to legacy active users (returns `404 NOT_FOUND` otherwise), and **starting December 1, 2026** (2 days from now), all `gemini-2.5-flash` API requests automatically route to **`gemini-3.5-flash-lite`** at 3.5 Flash-Lite rates.
* **Current Active Models to Use Instead:**
  * **`gemini-3.5-flash-lite`** *(best for bulk distillation)*: Official direct replacement for 2.5 Flash; **1M input / 64K output**, `Free Tier` available (`$0.30 / $2.50` per 1M if paid), and high daily quota (~500 RPD) with fast `minimal` default thinking.
  * **`gemini-3.8-flash`** *(newest Flash model)*: Higher reasoning, `Free Tier` available (`$0.75 / $3.75` per 1M through Dec 31, 2026 if paid), though much tighter free-tier daily quota (~20 RPD).
* **Future-proofing:** We'll read the model name from an env var `GEMINI_MODEL` (defaulting to **`gemini-3.5-flash-lite`**) rather than hardcoding it, so swapping to a newer model later (e.g., `gemini-3.8-flash` or `gemini-4-*`) is a 1-line workflow edit.

*(Also note: Free Tier prompts on Gemini API may be used to improve Google products unless billing is linked, and recently some Free Tier projects require checking the AI Studio Rate Limit dashboard / age verification if restricted.)*

---

### Ready When You Confirm:
1. **Engine:** **A** (`GEMINI_API_KEY` via `gemini-3.5-flash-lite`), **B** (zero-API offline Python extractor), or **C** (Hybrid: `gemini-3.5-flash-lite` with Option B fallback on `429`/missing key)?
2. **Which `build-kb.py` is currently live in `ai-kb`** (the one you pasted earlier, or the merged 2-level index version)?

---

## User

Why do we use Gemini 3.5 flash lite as default if a model can be used conditionally if the best available model for the free tier hits usage limits?

---

## Model

**You're completely right — there's no reason to settle for `3.5-flash-lite` first when you can cascade from the strongest Free-Tier model down.**

Checking the live Gemini API model lineup (`Nov 29, 2026`), here is the exact **Free-Tier quality-first fallback chain** (`GEMINI_MODELS`):

1. **`gemini-4-hydrogen`** *(Primary — strongest Free-Tier model)*: `Free of charge` on the Free Tier (1M context), Gemini 4 reasoning quality. *(Note: `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-argon`, and `gemini-3.1-pro-preview` are Paid-only and return errors on Free Tier.)*
2. **`gemini-3.8-flash`** *(Fallback 1)*: Previous-generation flagship Flash, `Free of charge` on Free Tier (1M input / 64K output). *(Avoids `thinkingLevel: "minimal"` since `3.8-flash` rejects `minimal`.)*
3. **`gemini-3.6-flash`** *(Fallback 2)*: `Free of charge` on Free Tier (1M input / 64K output).
4. **`gemini-3.5-flash-lite`** *(Fallback 3 — high-quota safety net)*: `Free of charge` on Free Tier, built for high-volume throughput when the smarter models exhaust daily RPD.
5. **Offline Python Extractive Fallback** *(Fallback 4)*: Runs if all API quotas are exhausted (and tags the file `distill-mode: extractive` so a future run automatically upgrades it once Free-Tier quota resets!).

### How the Conditional Cascade Works Per Run
* `distill.py` starts every batch with **`gemini-4-hydrogen`**.
* If any model returns `429` (quota/RPM/RPD exhausted), `403`/`404` (not enabled on key), or `503`, `distill.py` marks that model as **cooled-down for the rest of that workflow run** and instantly cascades to the next model—no wasted API retries.
* Overriding the chain anytime is just changing the `GEMINI_MODELS` comma-separated env var in `build-kb.yml`.

---

### Ready to Generate `distill.py` + `build-kb.py` Hook + `build-kb.yml`
Just confirm **one thing** so I edit the exact file sitting in your repo right now:
* Did you already commit the **merged 2-level index `build-kb.py`** from earlier, **or** is your repo still running the **original `build-kb.py`** you pasted?

---

## User

Original build-kb.py is still running

---

## Model

Here is the complete drop-in **Automated Distillation Layer + Upgrade #2** built directly on top of your exact original **`build-kb.py`** and **`.github/workflows/build-kb.yml`**.

---

### How the 3 Files Work Together
1. **`distill.py` (New file at repo root):**
   * Scans `chats/` incrementally using `<!-- source-sha256: ... -->` (unchanged chats = 0 calls).
   * Cascades quality-first through active Free-Tier models: **`gemini-4-hydrogen`** [5.1.1, 5.2.6] → **`gemini-3.8-flash`** [1.1.3] → **`gemini-3.6-flash`** [2.2.1, 2.2.3] → **`gemini-3.5-flash-lite`** [2.2.4, 5.2.6] → **offline Python extractive fallback**.
   * Cools down any model that hits `429`/`403`/`404` for the rest of the run, uses `maxOutputTokens: 4096`, strips model thinking parts (`thought: true`), auto-upgrades prior `extractive` files once quota resets, and cleans up deleted `chats/` from `distilled/`.
2. **`build-kb.py` (Merged directly on your exact original file):**
   * Keeps **100%** of your GitHub Pages 1-Tap UI (`index.html`, `packs.html`), `CORE_SUBJECTS`, `kb/` compendium chapter splitter, `>20`-part Topic Indexes, and `list-<subject>.txt`.
   * Adds the **`Distilled` (`distilled`)** tab + packs (`distilled-all`, `distilled-<topic>`), injects full distilled summaries of recent 14-day chats right into **`hot-recent.md`**, adds the **2-level `llms.txt` → `topics/llms-<group>.txt`** index, `hot-core.md` >34 KB split, and line/fence-safe chunking.
3. **`.github/workflows/build-kb.yml` (Merged directly on your exact original workflow):**
   * Runs `python3 distill.py` before `python3 build-kb.py`, commits `distilled/` alongside `_ai_bundles/ index.html .nojekyll`, adds `git pull --rebase` safety, and preserves your `deploy-pages` job untouched.

---

### File 1 (Create at Repo Root): `distill.py`

```python
#!/usr/bin/env python3
"""
Incremental Chat Distillation Layer for ai-kb (stdlib only).
Cascades Free-Tier Gemini models:
  gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-3.5-flash-lite -> offline Python extractor.
"""

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
ALLOWED_EXTS = {".md", ".txt"}

API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
DEFAULT_MODEL_CHAIN = "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite"
MODEL_CHAIN = [
    m.strip()
    for m in os.environ.get("GEMINI_MODELS", DEFAULT_MODEL_CHAIN).split(",")
    if m.strip()
]

MAX_PER_RUN = int(os.environ.get("MAX_DISTILL_PER_RUN", "15"))
SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "4.0"))
COMPACT_THRESHOLD_BYTES = 2_500
CHUNK_CHAR_LIMIT = 150_000
MAX_CHUNKS_PER_CHAT = 4

SYSTEM_PROMPT = (
    "You are distilling a raw AI study/coding chat into a dense, ultra-clean reference cheat sheet "
    "(300-600 words max, concise Markdown). Preserve:\n"
    "1. ## TL;DR (1-2 crisp sentences)\n"
    "2. ## Key Concepts, Rules & Formulas (exact numbers, thresholds, edge cases)\n"
    "3. ## Final Working Code / Config / Decisions ONLY (drop dead intermediate drafts, greetings, and repetition)\n"
    "4. ## Gotchas & Pitfalls\n"
    "Output ONLY the clean Markdown body (no outer ```markdown fences)." )

EXHAUSTED_MODELS: set[str] = set

def utf8_len(text: str) -> int: return len(text.encode("utf-8"))

def sha256_text(text: str) -> str: return hashlib.sha256(text.encode("utf-8")).hexdigest

def parse_existing_meta(distilled_path: Path) -> dict[str, str]: if not distilled_path.exists: return {} head = distilled_path.read_text(encoding="utf-8", errors="ignore")[:1000] meta = {} for key in ("source-sha256", "distill-mode", "distill-model"): m = re.search(rf"<!--\s*{re.escape(key)}:\s*([^\s>]+)\s*-->", head) if m: meta[key] = m.group(1).strip return meta

def call_gemini_model(model: str, prompt_text: str) -> tuple[str | None, str]: """ Calls Gemini generateContent REST API using pure stdlib. Returns (text_or_None, status_reason). """ url = ( f"" f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(API_KEY)}" ) payload = { "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]}, "contents": [{"role": "user", "parts": [{"text": prompt_text}]}], "generationConfig": { "temperature": 0.2, "maxOutputTokens": 4096, }, } req = urllib.request.Request( url, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"}, method="POST", )

    for attempt in range(2): try: with urllib.request.urlopen(req, timeout=90) as resp: data = json.loads(resp.read.decode("utf-8")) candidates = data.get("candidates") or [] if not candidates: return None, "empty_candidates" parts = (candidates.get("content") or {}).get("parts") or [] out_parts = [ p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought") and p.get("text") ] result = "\n".join(out_parts).strip return (result, "ok") if result else (None, "empty_text") except urllib.error.HTTPError as exc: code = exc.code if code in (429, 403, 404, 400): return None, f"cooldown_{code}" if code in (500, 502, 503, 504) and attempt == 0: time.sleep(3.0) continue return None, f"http_{code}" except Exception as exc: if attempt == 0: time.sleep(2.0) continue return None, f"err_{type(exc).__name__}"

    return None, "failed"

def distill_with_cascade(title: str, rel_str: str, raw_body: str) -> tuple[str | None, str | None]: if not API_KEY or not MODEL_CHAIN: return None, None

    # Split massive chats (>150K chars) into chunks and synthesize cleanly
    if len(raw_body) > CHUNK_CHAR_LIMIT: step = CHUNK_CHAR_LIMIT chunks = [raw_body[i : i + step] for i in range(0, len(raw_body), step)][:MAX_CHUNKS_PER_CHAT] chunk_notes: list[str] = [] used_model = None for idx, ch in enumerate(chunks, start=1): prompt = f"File: {rel_str} (Part {idx}/{len(chunks)})\nTitle: {title}\n\n{ch}" note, model = try_cascade_once(prompt) if not note: return None, None used_model = model chunk_notes.append(f"### Segment {idx}\n{note}") time.sleep(SLEEP_SEC)

        if len(chunk_notes) == 1: return chunk_notes, used_model

        merge_prompt = ( f"Merge these {len(chunk_notes)} distilled segments of '{title}' ({rel_str}) " f"into one cohesive 400-700 word cheat sheet, removing duplicate intermediate drafts:\n\n"
            + "\n\n".join(chunk_notes)
        ) merged, final_model = try_cascade_once(merge_prompt) return (merged or "\n\n".join(chunk_notes)), (final_model or used_model)

    prompt = f"File: {rel_str}\nTitle: {title}\n\n{raw_body}" return try_cascade_once(prompt)

def try_cascade_once(prompt_text: str) -> tuple[str | None, str | None]: for model in MODEL_CHAIN: if model in EXHAUSTED_MODELS: continue text, reason = call_gemini_model(model, prompt_text) if text: return text, model if reason.startswith("cooldown_"): print(f"Model '{model}' unavailable/rate-limited ({reason}); cooling down for this run.") EXHAUSTED_MODELS.add(model) else: print(f"Model '{model}' error ({reason}); cascading to next model.") return None, None

def extractive_fallback(title: str, raw_body: str) -> str: """Zero-API deterministic fallback: keeps User prompts, headings, key bullets, and final code blocks.""" prompts = re.findall( r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)", raw_body, flags=re.MULTILINE | re.DOTALL, ) prompt_lines = [] for p in prompts[:6]: one = " ".join(p.split) if one: prompt_lines.append(f"- {one[:180]}{'...' if len(one) > 180 else ''}")

    headings = [] for ln in raw_body.splitlines: m = re.match(r"^#{2,3}\s+(.+)$", ln.strip) if m: h = m.group(1).strip if h.lower not in ("user", "model") and h not in headings: headings.append(h)

    code_blocks = re.findall(r"```[a-zA-Z0-9_-]*\n[\s\S]*?```", raw_body) final_code = code_blocks[-1] if code_blocks else "" if utf8_len(final_code) > 2_200: final_code = final_code[:2_000] + "\n... (truncated; see raw source)\n```"

    sections = ["## TL;DR (Extractive Fallback)", f"Key points & questions extracted from **{title}**."]
    if prompt_lines:
        sections.append("\n## Questions Covered\n" + "\n".join(prompt_lines))
    if headings:
        sections.append("\n## Key Topics\n" + "\n".join(f"- {h}" for h in headings[:12]))
    if final_code:
        sections.append("\n## Latest Code / Snippet\n" + final_code)
    return "\n".join(sections).strip()

def extract_title_and_updated(path: Path, text: str) -> tuple[str, str]:
    title = path.stem
    m_h1 = re.search(r"^#\s+(.+)$", text, flags=re.MULTILINE)
    if m_h1:
        title = m_h1.group(1).strip()
    updated = ""
    m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if m_upd:
        updated = m_upd.group(1)
    return title, updated

def main() -> None:
    if not CHATS_DIR.exists():
        print("No chats/ directory found; skipping distillation.")
        return

    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    source_files = sorted(
        p for p in CHATS_DIR.rglob("*")
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    )

    # Remove stale distilled files whose raw chat was deleted or moved
    expected_rel = {p.relative_to(CHATS_DIR) for p in source_files}
    for existing in list(DISTILLED_DIR.rglob("*")):
        if existing.is_file():
            rel = existing.relative_to(DISTILLED_DIR)
            if rel not in expected_rel:
                existing.unlink()
    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    processed_llm = 0
    processed_fallback = 0
    skipped = 0
    api_calls_made = 0

    for src_path in source_files:
        rel_sub = src_path.relative_to(CHATS_DIR)
        out_path = DISTILLED_DIR / rel_sub
        raw_text = src_path.read_text(encoding="utf-8", errors="ignore")
        src_hash = sha256_text(raw_text)
        prev_meta = parse_existing_meta(out_path)

        prev_hash = prev_meta.get("source-sha256")
        prev_mode = prev_meta.get("distill-mode")

        # Skip if source unchanged AND already LLM-distilled (or compact, or no API key to upgrade extractive)
        if prev_hash == src_hash:
            if prev_mode in ("llm", "compact") or not API_KEY or len(EXHAUSTED_MODELS) >= len(MODEL_CHAIN):
                skipped += 1
                continue

        if (processed_llm + processed_fallback) >= MAX_PER_RUN:
            print(f"Reached MAX_DISTILL_PER_RUN={MAX_PER_RUN}; remaining chats will distill on next run.")
            break

        title, updated = extract_title_and_updated(src_path, raw_text)
        rel_posix = src_path.as_posix()
        out_path.parent.mkdir(parents=True, exist_ok=True)

        if utf8_len(raw_text) <= COMPACT_THRESHOLD_BYTES:
            body_out = raw_text.strip()
            mode = "compact"
            model_used = "none"
        else:
            llm_body, model_used = distill_with_cascade(title, rel_posix, raw_text)
            if llm_body:
                body_out = llm_body
                mode = "llm"
                processed_llm += 1
                api_calls_made += 1
                time.sleep(SLEEP_SEC)
            else:
                # If source hash unchanged and already extractive, keep existing file without rewriting
                if prev_hash == src_hash and prev_mode == "extractive":
                    skipped += 1
                    continue
                body_out = extractive_fallback(title, raw_text)
                mode = "extractive"
                model_used = "python-fallback"
                processed_fallback += 1

        meta_line = f"> **Source:** `{rel_posix}`" + (f" | **Updated:** {updated}" if updated else "") + f" | **Engine:** `{model_used}`"
        final_md = (
            f"<!-- source-path: {rel_posix} -->\n"
            f"<!-- source-sha256: {src_hash} -->\n"
            f"<!-- distill-mode: {mode} -->\n"
            f"<!-- distill-model: {model_used} -->\n\n"
            f"# {title} (Distilled)\n\n"
            f"{meta_line}\n\n"
            f"---\n\n"
            f"{body_out}\n"
        )
        out_path.write_text(final_md, encoding="utf-8")

    print(
        f"Distill complete: {processed_llm} LLM, {processed_fallback} extractive/fallback, "
        f"{skipped} skipped (unchanged)."
    )

if __name__ == "__main__":
    main()
```

---

### File 2 (Edit in Place): `build-kb.py`

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
PACKS_CONFIG = Path("packs.json")

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

CORE_SUBJECTS = [
    ("distilled", "Distilled"),
    ("maths", "Maths"),
    ("reasoning", "Reasoning"),
    ("english", "English"),
    ("general-awareness", "General Awareness"),
    ("miscellaneous", "Miscellaneous"),
]
SUBJECT_RANK = {slug: f"{idx:02d}" for idx, (slug, _) in enumerate(CORE_SUBJECTS)}
SUBJECT_ALIASES = {
    "distilled": ("distilled", "Distilled"),
    "maths": ("maths", "Maths"),
    "math": ("maths", "Maths"),
    "quant": ("maths", "Maths"),
    "quantitative-aptitude": ("maths", "Maths"),
    "reasoning": ("reasoning", "Reasoning"),
    "logical-reasoning": ("reasoning", "Reasoning"),
    "english": ("english", "English"),
    "general-awareness": ("general-awareness", "General Awareness"),
    "ga": ("general-awareness", "General Awareness"),
    "banking-ga": ("general-awareness", "General Awareness"),
    "gk": ("general-awareness", "General Awareness"),
    "books": ("general-awareness", "General Awareness"),
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))

def get_git_recent_dates(days: int) -> dict[Path, date]:
    recent_map: dict[Path, date] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", f"--since={days} days ago", "--name-only", "--format=__DATE__:%cs"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_date = TODAY
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__DATE__:"):
                try:
                    cur_date = datetime.strptime(line[9:], "%Y-%m-%d").date()
                except ValueError:
                    cur_date = TODAY
            else:
                p = Path(line)
                if p not in recent_map:
                    recent_map[p] = cur_date
    except Exception:
        pass
    return recent_map
```
