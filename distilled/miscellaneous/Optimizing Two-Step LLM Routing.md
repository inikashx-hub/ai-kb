<!-- source-path: chats/miscellaneous/Optimizing Two-Step LLM Routing.md -->
<!-- source-sha256: 4da04a92545ec993d67b759a6b6c65263e3356805e6e44eac3d553cc0658a15d -->
<!-- distill-mode: llm -->
<!-- distill-model: gemini-3.6-flash -->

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
