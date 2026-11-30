# Subject Pack: miscellaneous (Part 24/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 1/12]

# Optimizing Two-Step LLM Routing

> **Model:** gemini-4-hydrogen | **Updated:** 2026-11-30 01:53 UTC

---

## User

Read every URL above via URL context and answer my question with exact FILE citations. Wait, I will give another set set of URLs since I have the limit of 20 URLs

---

## Model

I have read all 14 URLs (`chat-optimizing-two-step-llm-routing-p1.md` through `chat-optimizing-two-step-llm-routing-p14.md`) containing `FILE: chats/Optimizing Two-Step LLM Routing.md` [Parts 1/14–14/14].

Please go ahead and send the next set of URLs along with your question, and I will answer with exact `FILE` citations.

---

## User

Read every URL above via URL context and answer my question with exact FILE citations. Is there any upgrade left for our hybrid?

---

## Model

**Yes** — while your hybrid already has batching, idle debounce, incremental `pypdf` PDF appending, MathJax v3 SVG rendering, dependency caching, selective `[kb]`/`[core]` sync, and `<=35 KB` static packs, there are **5 major upgrades (and a few real edge-case bugs)** left across both parts of the system:

---

### 1. Critical Time-Bomb: Migrate `ScriptProperties` State (500 KB Limit)
* **The gap:** `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 10/14] warns that Apps Script's `ScriptProperties` has a hard **500 KB total storage cap** (estimated at ~2,000 chats when records were ~230 bytes). Adding Option A's `tc`/`th`/`part`/`partStartTc` and Phase 3's `kbTarget`/`kbP`/`kbT` fields (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14]) pushes each record higher—meaning at **50 chats/day** (`~1,500 chats/month`, [Part 8/14]), you will hit the 500 KB ceiling in roughly **~1 month** and sync will fail.
* **Upgrade left:** Move per-chat `gh_sync_*` state out of `ScriptProperties` into a **Drive JSON file** (`_sync_state.json`) or **Google Sheet**, keeping only tokens, `CALLBACK_SECRET`, and scan timestamps in `ScriptProperties`.

---

### 2. RAG Scaling Upgrades in `ai-kb` (`build-kb.py` & `build-kb.yml`)
1. **2-Level Index (`llms.txt` → `llms-<topic>.txt`):**
   * `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14] flags that a single flat `llms.txt` gets truncated by AI Studio URL Context once it crosses **~35–40 KB** (~65–80 Cold Bundles), and defers building a 2-level index (`llms.txt` master directory → `llms-<topic>.txt`). `build-kb.py` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 7/14–8/14]) still builds one flat `llms.txt`.
2. **Fix Empty `hot-recent.md` for 10k-Token Chats:**
   * `build-kb.py` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 5/14, Part 7/14]) skips files over `MAX_RECENT_FILE_BYTES = 25_000` from `hot-recent.md`, and [Part 8/14] explicitly notes a 10k-token chat (~45 KB) won't fit in `hot-recent.md` (`40 KB` cap).
   * **Upgrade left:** Instead of skipping large recent chats completely, inject a **compact index/digest entry** (title, date, first few User prompts, and pack/Cold URLs) into `hot-recent.md` for any recent chat `>25 KB`.
3. **Zero-API Auto-Keyword Folder Routing & Pack Cap Protection:**
   * `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14] notes that unfoldered `[kb]` chats dump into `study-chats` (breaking 1-turn mode past 20 URLs) and suggests **automatic keyword-to-folder routing** in Apps Script. Currently `resolveKbTarget_` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 14/14]) only routes by Drive subfolder or `[kb]`/`[core]` tags.
   * Also, multi-part long chats can blow past the **20-URL per-turn limit** (for example, `Optimizing Two-Step LLM Routing` + `Fixing GitHub Actions Workflow Errors` alone span **24 parts** across `packs/`)—so **periodic chat distillation** (`Choice B`, `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 11/14]) into `core/` or `distilled/` remains unused unless done manually.
4. **Better `llms.txt` Per-Chat Coverage & `build-kb.yml` Safety:**
   * In `build-kb.py` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]), `prompts` is capped at `[:10]` across an entire Cold bundle and `preview` is blank for chats (`""`), so later chats inside a multi-chat bundle can drop out of `llms.txt`.
   * `build-kb.yml` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 2/14–3/14]) lacks a `concurrency:` block (risking `git push` race failures on back-to-back commits), still lacks `- "packs.json"` in `paths:` unless manually added (`[Part 8/14]`), and still runs `on: push` rather than a `cron` schedule (`[Part 8/14]`).

---

### 3. Bugs & Efficiency Gaps Left in `Untitled 2.gs` (Drive Sync)
1. **Folder-Move / Rename Blind Spot (`modifiedDate > sinceIso`):**
   * In `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14], incremental 15-minute runs query files using `modifiedDate > sinceIso`. Moving an older chat into `KB/` or renaming a folder to `English[KB]` does **not** necessarily update the child file's `modifiedDate`, so incremental runs won't pick it up until you manually run `flushKbSyncNow()` (`fullScan = true`).
2. **`KB_MAX_BATCH_FILES: 25` Cooldown Trap:**
   * In Phase 3 (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14]), hitting `if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;` leaves `paused = false`, so `KB_DISPATCH_STATE_KEY` still gets stamped—forcing file #26+ to wait another **4 hours** instead of continuing on the next 15-minute cycle.
3. **Phase 2 Still Creates `2N` Commits per Batch:**
   * Phase 3 uses `pushBatchToGitHubRepo_` (Git Trees API, **1 commit** per batch) (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14]), while Phase 2 still calls `pushJobToGitHub_` per chat and `render.py` calls `delete_github_job` per chat (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 9/10])—creating `2N` separate commits per batch in `AI-Studio-pdf-worker`.

---

### 4. Compute, Caching & PDF Edge Cases (`build-pdfs.yml` & `render.py`)
1. **Replace `apt-cache` + Runtime Installs with a Pre-Built GHCR Image:**
   * `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14] notes using *"actions/cache (or a pre-built image on ghcr.io)"*. The `build-pdfs.yml` in `[Part 9/14]` uses `actions/cache@v4` on `/tmp/apt-cache`, `~/.cache/pip`, and `/tmp/mj/node_modules`, which still runs `sudo apt-get update`, `apt-get install`, `fc-cache -f`, and `pip install` every boot (and `apt` creates root/`_apt`-owned files inside `/tmp/apt-cache`). A pre-built **Docker container on `ghcr.io`** eliminates `apt`/`pip`/`npm` steps at runtime completely.
2. **Git History Pruning (Both Repos):**
   * `FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 7/10, Part 10/10] and `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14] highlight that deleted `jobs/*.json` blobs and rewritten `cold/`/`packs/` stay forever in `.git` history. Adding a **scheduled orphan-branch squash** (e.g., monthly on `AI-Studio-pdf-worker`, or periodic squash on `ai-kb`) keeps repo size permanently near zero history overhead.
3. **Two Minor Option-A PDF Guards:**
   * **Pre-upload merged size check (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/10–9/10]):** `Code.gs` only checks `existingPdf.getSize() < 15 MB` before queueing; if a 14 MB PDF gets a large image-heavy delta pushing `final_pdf_bytes` past ~20–35 MB, `doPost` can still hit Apps Script's V8 memory ceiling.
   * **Multi-part reset cleanup (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14]):** If an earlier turn in a 2-part chat is edited (`mode` falls back to `'full'`), `doPost` trashes `prev.p` (`Part 2`) and creates `Chat Name.pdf`—without trashing `Part 1` if an older `Part 1` existed under a different ID.

---

### Which Upgrade Gives the Biggest Win Next?
1. **Drive-backed state (`_sync_state.json`)** + fixing the **25-file batch cooldown & folder-move scan** in `Untitled 2.gs` *(prevents breaking at ~1,500 chats)*.
2. **2-Level `llms.txt` index + `hot-recent.md` compact digest + `build-kb.yml` `concurrency:`** in `ai-kb` *(prevents `llms.txt` truncation as your `[kb]` library scales)*.
3. **Pre-built `ghcr.io` container + batch job push/delete + periodic Git history squash** in `AI-Studio-pdf-worker` *(slashes remaining setup minutes and repo bloat)*.

Tell me which one (`1`, `2`, or `3`) you want to tackle first and I can write the exact drop-in update.

---

## User

1

---

## Model

Here is the complete drop-in replacement for **`Untitled 2.gs`** implementing **Upgrade #1**:

### What Changed vs. Your Current `Untitled 2.gs`
1. **Drive-Backed State (`_sync_state.json`) + Safe Auto-Migration:**
   * Replaces per-chat `gh_sync_*` and `kb_tracked_ids_v1` entries in `ScriptProperties` (which hits its 500 KB ceiling around ~1,400–2,000 chats, `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 10/14]) with `_sync_state.json` inside `AI Studio Markdown/`.
   * On first run, `loadSyncState_()` automatically migrates all existing `gh_sync_*` entries from `ScriptProperties` into `_sync_state.json`, verifies the JSON readback from Drive, and then cleans the old keys out of `ScriptProperties`.
   * Uses `LockService.getScriptLock()` + `doPostTs` conflict guards so `syncCleanMarkdown()` and GitHub Actions' `doPost(e)` callback (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 9/10]) never overwrite each other's fields.
2. **Folder-Move, Rename, and Trash Detection (`collectCandidateFiles_`):**
   * Keeps normal folders fast (`modifiedDate > sinceIso`), while sweeping **KB-tagged folders** (`KB/`, `*[KB]*`, `*[core]*`) and any folder whose `name`/`parentId` signature changed without the `sinceIso` filter—so moving an old chat into `English[KB]` or renaming `English` → `English[KB]` is caught automatically on the next 15-minute run instead of waiting for `flushKbSyncNow()` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14, Part 14/14]).
   * Tracks `kbByFolder: true/false` so moving an old chat **out** of a KB folder (or trashing a `[kb]` file) immediately triggers removal from `ai-kb` without scanning unrelated files.
3. **Fixes the 25-File Batch Cooldown Trap (`PHASE 3`):**
   * Previously, hitting `KB_MAX_BATCH_FILES` (`25`) broke out of the loop and still stamped `KB_DISPATCH_STATE_KEY`, forcing files #26+ to wait another 4 hours (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 12/14]). Now, `KB_DISPATCH_STATE_KEY` only updates once `hasMoreKbPending === false` (so backlogs drain 25 files per 15-minute run automatically, and `flushKbSyncNow()` loops until drained).
   * Pre-checks `git/trees` before deleting from `ai-kb` so manually deleted paths don't cause `422` errors.

---

### Drop-in Replacement: `Untitled 2.gs`

```javascript
/**
 * Google AI Studio -> Clean Markdown + Incremental PDF Worker + Selective ai-kb Sync
 * Upgraded: Drive-backed _sync_state.json, folder-move/rename detection, batch cooldown fix.
 */

const CONFIG = {
  SOURCE_FOLDER_NAME: 'Google AI Studio',
  MARKDOWN_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDFs',
  STATE_FILE_NAME: '_sync_state.json',

  // Private PDF Worker repo
  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  // Public KB repo
  KB_GITHUB_OWNER: 'inikashx-hub',
  KB_GITHUB_REPO: 'ai-kb',
  KB_GITHUB_BRANCH: 'main',

  // PDF batching / limits
  DISPATCH_INTERVAL_MS: 4 * 60 * 60 * 1000,   // 4 hours
  IDLE_DEBOUNCE_MS: 25 * 60 * 1000,           // 25 minutes
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024,     // 15 MB rollover
  PDF_DELAY_MS: 1000,

  // KB batching / limits
  KB_DISPATCH_INTERVAL_MS: 4 * 60 * 60 * 1000, // 4 hours
  KB_IDLE_DEBOUNCE_MS: 15 * 60 * 1000,         // 15 minutes
  KB_MAX_BATCH_FILES: 25,

  // Fallback Web App URL (prefer storing WEB_APP_URL in Script Properties)
  WEB_APP_URL: 'PASTE_YOUR_WEB_APP_URL_HERE',

  // ScriptProperties keys (small metadata & secrets only)
  SCAN_STATE_KEY: 'last_scan_iso',
  DISPATCH_STATE_KEY: 'last_pdf_dispatch_ts',
  KB_DISPATCH_STATE_KEY: 'last_kb_dispatch_ts',
  STATE_FILE_ID_KEY: 'sync_state_file_id_v2',
  CALLBACK_SECRET_KEY: 'CALLBACK_SECRET',
  GITHUB_TOKEN_KEY: 'GITHUB_TOKEN',
  KB_GITHUB_TOKEN_KEY: 'KB_GITHUB_TOKEN'
};

/* ============================================================================
 * ENTRY POINTS (Triggers & Manual Flush)
 * ========================================================================== */

function syncCleanMarkdown() {
  return syncCleanMarkdown_({
    fullScan: false,
    forceDispatchPdf: false,
    forceDispatchKb: false,
    skipScanCursorUpdate: false,
    drainAllKbBatches: false
  });
}

function flushPendingPdfsNow() {
  return syncCleanMarkdown_({
    fullScan: true,
    forceDispatchPdf: true,
    forceDispatchKb: false,
    skipScanCursorUpdate: true,
    drainAllKbBatches: false
  });
}

function flushKbSyncNow() {
  return syncCleanMarkdown_({
    fullScan: true,
    forceDispatchPdf: false,
    forceDispatchKb: true,
    skipScanCursorUpdate: true,
    drainAllKbBatches: true
  });
}

function migrateScriptPropsToDriveNow() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  const state = loadSyncState_(props, mdFolder);
  Logger.log('State ready. Tracked files: ' + Object.keys(state.files).length);
}

/* ============================================================================
 * CORE 3-PHASE PIPELINE
 * ========================================================================== */

function syncCleanMarkdown_(options) {
  const opts = options || {};
  const startTime = Date.now();
  const props = PropertiesService.getScriptProperties();

  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  const pdfFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.PDF_FOLDER_NAME);

  const state = loadSyncState_(props, mdFolder);
  const lastScanIso = props.getProperty(CONFIG.SCAN_STATE_KEY) || '';
  const sinceIso = (!opts.fullScan && lastScanIso)
    ? new Date(Math.max(0, new Date(lastScanIso).getTime() - 2 * 60 * 1000)).toISOString()
    : '';
  const scanWindowEndIso = new Date().toISOString();

  const sourceInfo = getSourceFolders_();
  if (!sourceInfo.folders.length) {
    Logger.log('No source folders found.');
    return;
  }

  const candidateResult = collectCandidateFiles_(sourceInfo, state, sinceIso, Boolean(opts.fullScan));
  const patchedFiles = {};
  let paused = false;

  /* ------------------------------------------------------------------------
   * PHASE 1: Drive AI Studio JSON -> Clean Markdown + KB Target Resolution
   * ---------------------------------------------------------------------- */
  for (let i = 0; i < candidateResult.candidates.length; i++) {
    if (Date.now() - startTime > 120000) {
      paused = true;
      Logger.log('Phase 1 time guard reached; pausing safely.');
      break;
    }

    const item = candidateResult.candidates[i];
    const file = item.file;
    const id = file.getId();
    const rawName = file.getName();
    const updatedMs = file.getLastUpdated().getTime();
    const prev = state.files[id] ? Object.assign({}, state.files[id]) : {};

    const isPlainText = /\.(md|txt)$/i.test(rawName);
    const cleanTitle = sanitizeFileName_(stripKbTags_(rawName.replace(/\.(json|md|txt)$/i, '')));
    const kbInfo = resolveKbTarget_(rawName, cleanTitle, item.folderInfo);
    const targetKbPath = kbInfo.targetPath || '';
    const kbByFolder = Boolean(kbInfo.byFolder);

    const needsMd = (prev.t !== updatedMs) || !prev.m;
    const needsKbPathSync =
      (targetKbPath !== (prev.kbTarget || '')) ||
      (targetKbPath !== (prev.kbP || '')) ||
      (kbByFolder !== Boolean(prev.kbByFolder));

    if (!needsMd && !needsKbPathSync) continue;

    if (isPlainText) {
      if (targetKbPath) {
        prev.t = updatedMs;
        prev.m = id;
        prev.isPlainText = true;
        prev.kbTarget = targetKbPath;
        prev.kbByFolder = kbByFolder;
        prev.parentId = item.folderInfo.folderId;
        state.files[id] = prev;
        patchedFiles[id] = prev;
      } else if (prev.kbTarget || prev.kbP) {
        prev.kbTarget = '';
        prev.kbByFolder = false;
        state.files[id] = prev;
        patchedFiles[id] = prev;
      }
      continue;
    }

    let data = null;
    if (needsMd) {
      try {
        data = JSON.parse(file.getBlob().getDataAsString());
      } catch (e) {
        continue; // Not an AI Studio JSON export
      }
      const turns = extractTurnsFromAiStudioJson_(data);
      if (!turns.length) continue;

      const mdText = buildCleanMarkdown_(cleanTitle, updatedMs, turns);
      const mdName = cleanTitle + '.md';
      let mdFile = null;
      if (prev.m && !prev.isPlainText) {
        try {
          mdFile = DriveApp.getFileById(prev.m);
          if (mdFile.isTrashed()) mdFile = null;
        } catch (_) {
          mdFile = null;
        }
      }
      if (mdFile) {
        if (mdFile.getName() !== mdName) mdFile.setName(mdName);
        mdFile.setContent(mdText);
      } else {
        mdFile = upsertDriveFile_(mdFolder, mdName, mdText, MimeType.PLAIN_TEXT);
      }

      prev.t = updatedMs;
      prev.m = mdFile.getId();
      prev.isPlainText = false;
    }

    prev.kbTarget = targetKbPath;
    prev.kbByFolder = kbByFolder;
    prev.parentId = item.folderInfo.folderId;
    state.files[id] = prev;
    patchedFiles[id] = prev;
  }

  // Apply files detected as trashed or moved OUT of KB folders
  for (let i = 0; i < candidateResult.clearedKbIds.length; i++) {
    const id = candidateResult.clearedKbIds[i];
    const prev = state.files[id] ? Object.assign({}, state.files[id]) : null;
    if (!prev) continue;
    prev.kbTarget = '';
    prev.kbByFolder = false;
    state.files[id] = prev;
    patchedFiles[id] = prev;
  }

  // Persist Phase 1 changes immediately under lock
  if (Object.keys(patchedFiles).length > 0 || candidateResult.folderSignaturesDirty) {
    saveSyncStatePatch_(
      props,
      mdFolder,
      patchedFiles,
      candidateResult.newFolderSignatures,
      startTime
    );
  }

  /* ------------------------------------------------------------------------
   * PHASE 2: Batched & Debounced PDF Worker Queue (AI-Studio-pdf-worker)
   * ---------------------------------------------------------------------- */
  const pdfToken = props.getProperty(CONFIG.GITHUB_TOKEN_KEY);
  const callbackSecret = props.getProperty(CONFIG.CALLBACK_SECRET_KEY);
  const webAppUrl = props.getProperty('WEB_APP_URL') || CONFIG.WEB_APP_URL;
  const lastPdfDispatch = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);

  let newestPdfActivityMs = 0;
  const pendingPdfIds = [];
  const allFileIds = Object.keys(state.files);

  for (let i = 0; i < allFileIds.length; i++) {
    const id = allFileIds[i];
    const rec = state.files[id];
    if (!rec || rec.isPlainText || !rec.t) continue;
    if (rec.pt !== rec.t) {
      pendingPdfIds.push(id);
      if (rec.t > newestPdfActivityMs) newestPdfActivityMs = rec.t;
    }
  }

  const pdfIntervalPassed = (Date.now() - lastPdfDispatch) >= CONFIG.DISPATCH_INTERVAL_MS;
  const pdfIdlePassed = newestPdfActivityMs === 0 || (Date.now() - newestPdfActivityMs) >= CONFIG.IDLE_DEBOUNCE_MS;
  const canDispatchPdf = Boolean(
    !paused &&
    pdfToken &&
    callbackSecret &&
    webAppUrl &&
    webAppUrl.indexOf('PASTE_YOUR_WEB_APP_URL') === -1 &&
    pendingPdfIds.length > 0 &&
    (opts.forceDispatchPdf || (pdfIntervalPassed && pdfIdlePassed))
  );

  if (canDispatchPdf) {
    let queuedPdfCount = 0;
    const pdfPatches = {};

    for (let i = 0; i < pendingPdfIds.length; i++) {
      if (Date.now() - startTime > 190000) {
        paused = true;
        Logger.log('Phase 2 time guard reached; pausing PDF dispatch.');
        break;
      }

      const id = pendingPdfIds[i];
      const rec = state.files[id] ? Object.assign({}, state.files[id]) : null;
      if (!rec) continue;

      let file;
      try {
        file = DriveApp.getFileById(id);
        if (file.isTrashed()) continue;
      } catch (_) {
        continue;
      }

      let data;
      try {
        data = JSON.parse(file.getBlob().getDataAsString());
      } catch (_) {
        continue;
      }

      const turns = extractTurnsFromAiStudioJson_(data);
      if (!turns.length) continue;

      const cleanTitle = sanitizeFileName_(stripKbTags_(file.getName().replace(/\.json$/i, '')));
      const totalTurns = turns.length;
      const newPrefixHash = computeTurnsPrefixHash_(turns, totalTurns);

      // Verify existing PDF in Drive
      let existingPdf = null;
      if (rec.p) {
        try {
          existingPdf = DriveApp.getFileById(rec.p);
          if (existingPdf.isTrashed()) existingPdf = null;
        } catch (_) {
          existingPdf = null;
        }
      }
      if (!existingPdf && rec.p) {
        rec.p = '';
        rec.pt = 0;
        rec.tc = 0;
        rec.th = '';
        rec.part = 1;
        rec.partStartTc = 0;
        state.files[id] = rec;
        pdfPatches[id] = rec;
      }

      let mode = 'full';
      let part = 1;
      let partStartTc = 0;
      let turnsToSend = turns;
      let existingPdfId = '';

      if (existingPdf && rec.tc > 0 && rec.tc <= totalTurns && rec.th) {
        const currentPrefixHash = computeTurnsPrefixHash_(turns, rec.tc);
        if (currentPrefixHash === rec.th) {
          if (totalTurns === rec.tc) {
            // Only non-turn metadata changed; mark PDF synced without re-rendering
            rec.pt = rec.t;
            state.files[id] = rec;
            pdfPatches[id] = rec;
            continue;
          }
          if (existingPdf.getSize() < CONFIG.MAX_SINGLE_PDF_BYTES) {
            mode = 'append';
            part = rec.part || 1;
            partStartTc = rec.partStartTc || 0;
            turnsToSend = turns.slice(rec.tc);
            existingPdfId = existingPdf.getId();
          } else {
            mode = 'new_part';
            part = (rec.part || 1) + 1;
            partStartTc = rec.tc;
            turnsToSend = turns.slice(rec.tc);
          }
        }
      }

      const pdfName = cleanTitle + (part > 1 ? ' (Part ' + part + ').pdf' : '.pdf');
      const jobPayload = {
        fileId: id,
        title: cleanTitle + (part > 1 ? ' (Part ' + part + ')' : ''),
        pdfName: pdfName,
        mode: mode,
        existingPdfId: existingPdfId,
        part: part,
        partStartTc: partStartTc,
        totalTurns: totalTurns,
        prefixHash: newPrefixHash,
        sourceUpdatedMs: rec.t,
        turns: turnsToSend,
        webAppUrl: webAppUrl,
        callbackSecret: callbackSecret
      };

      pushJobToGitHub_(pdfToken, 'jobs/' + id + '.json', jobPayload);
      queuedPdfCount++;

      if (CONFIG.PDF_DELAY_MS > 0 && i < pendingPdfIds.length - 1) {
        Utilities.sleep(CONFIG.PDF_DELAY_MS);
      }
    }

    if (Object.keys(pdfPatches).length > 0) {
      saveSyncStatePatch_(props, mdFolder, pdfPatches, null, startTime);
    }

    if (queuedPdfCount > 0) {
      dispatchGitHubWorkflow_(pdfToken);
      if (!paused) {
        props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
      }
      Logger.log('Queued ' + queuedPdfCount + ' PDF job(s) to GitHub.');
    }
  }

  /* ------------------------------------------------------------------------
   * PHASE 3: Batched Selective Sync to Public ai-kb (Git Data API)
   * ---------------------------------------------------------------------- */
  const kbToken = props.getProperty(CONFIG.KB_GITHUB_TOKEN_KEY) || pdfToken;
  const lastKbDispatch = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);

  let newestKbActivityMs = 0;
  const pendingKbIds = [];

  for (let i = 0; i < allFileIds.length; i++) {
    const id = allFileIds[i];
    const rec = state.files[id];
    if (!rec) continue;
    const target = rec.kbTarget || '';
    const pushedPath = rec.kbP || '';
    const isDirty = (target !== pushedPath) || (target !== '' && rec.kbT !== rec.t);
    if (isDirty) {
      pendingKbIds.push(id);
      if (rec.t && rec.t > newestKbActivityMs) newestKbActivityMs = rec.t;
    }
  }

  const kbIntervalPassed = (Date.now() - lastKbDispatch) >= CONFIG.KB_DISPATCH_INTERVAL_MS;
  const kbIdlePassed = newestKbActivityMs === 0 || (Date.now() - newestKbActivityMs) >= CONFIG.KB_IDLE_DEBOUNCE_MS;
  const canDispatchKb = Boolean(
    !paused &&
    kbToken &&
    pendingKbIds.length > 0 &&
    (opts.forceDispatchKb || (kbIntervalPassed && kbIdlePassed))
  );

  if (canDispatchKb) {
    let cursor = 0;
    let totalBatchesPushed = 0;

    while (cursor < pendingKbIds.length) {
      if (Date.now() - startTime > 240000) {
        paused = true;
        Logger.log('Phase 3 time guard reached.');
        break;
      }

      const kbOps = [];
      const batchFileUpdates = [];

      while (cursor < pendingKbIds.length) {
        const id = pendingKbIds[cursor];
        const rec = state.files[id];
        const target = rec.kbTarget || '';
        const pushedPath = rec.kbP || '';
        const opsForThisFile = [];

        if (pushedPath && pushedPath !== target) {
          opsForThisFile.push({ action: 'delete', path: pushedPath });
        }
        if (target && rec.m) {
          try {
            const mdFile = DriveApp.getFileById(rec.m);
            if (!mdFile.isTrashed()) {
              opsForThisFile.push({
                action: 'upsert',
                path: target,
                content: mdFile.getBlob().getDataAsString()
              });
            }
          } catch (_) {
            // Markdown file missing; skip upsert
          }
        }

        // Do not exceed batch cap unless a single file itself needs 2 ops (move = delete + upsert)
        if (kbOps.length > 0 && kbOps.length + opsForThisFile.length > CONFIG.KB_MAX_BATCH_FILES) {
          break;
        }

        for (let k = 0; k < opsForThisFile.length; k++) kbOps.push(opsForThisFile[k]);
        batchFileUpdates.push({ id: id, newTarget: target, newT: target ? rec.t : 0 });
        cursor++;

        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) {
          break;
        }
      }

      if (kbOps.length > 0) {
        pushBatchToGitHubRepo_(
          kbToken,
          CONFIG.KB_GITHUB_OWNER,
          CONFIG.KB_GITHUB_REPO,
          CONFIG.KB_GITHUB_BRANCH,
          kbOps,
          'Sync ' + batchFileUpdates.length + ' KB file(s) from Drive'
        );
        totalBatchesPushed++;
      }

      if (batchFileUpdates.length > 0) {
        const kbPatches = {};
        for (let u = 0; u < batchFileUpdates.length; u++) {
          const upd = batchFileUpdates[u];
          const nextRec = Object.assign({}, state.files[upd.id]);
          nextRec.kbP = upd.newTarget;
          nextRec.kbT = upd.newT;
          state.files[upd.id] = nextRec;
          kbPatches[upd.id] = nextRec;
        }
        saveSyncStatePatch_(props, mdFolder, kbPatches, null, startTime);
      }

      if (!opts.drainAllKbBatches) {
        break;
      }
    }

    const hasMoreKbPending = cursor < pendingKbIds.length;
    if (!hasMoreKbPending && !paused) {
      // Only start 4-hour cooldown once the entire KB queue is drained
      props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
    } else if (hasMoreKbPending) {
      Logger.log('Remaining KB files queued (' + (pendingKbIds.length - cursor) + '); skipping 4h cooldown so next run drains.');
    }
    Logger.log('Phase 3 pushed ' + totalBatchesPushed + ' KB commit(s).');
  }

  if (!paused && !opts.skipScanCursorUpdate) {
    props.setProperty(CONFIG.SCAN_STATE_KEY, scanWindowEndIso);
  }
}

/* ============================================================================
 * DRIVE-BACKED STATE ENGINE (_sync_state.json + ScriptProperties migration)
 * ========================================================================== */

function getOrCreateStateFile_(props, mdFolder) {
  const cachedId = props.getProperty(CONFIG.STATE_FILE_ID_KEY);
  if (cachedId) {
    try {
      const f = DriveApp.getFileById(cachedId);
      if (!f.isTrashed()) return f;
    } catch (_) {}
  }

  const iter = mdFolder.getFilesByName(CONFIG.STATE_FILE_NAME);
  if (iter.hasNext()) {
    const existing = iter.next();
    if (!existing.isTrashed()) {
      props.setProperty(CONFIG.STATE_FILE_ID_KEY, existing.getId());
      return existing;
    }
  }

  const initialPayload = JSON.stringify({
    version: 2,
    migratedFromProps: false,
    folderSignatures: {},
    files: {}
  });
  const created = mdFolder.createFile(CONFIG.STATE_FILE_NAME, initialPayload, MimeType.PLAIN_TEXT);
  props.setProperty(CONFIG.STATE_FILE_ID_KEY, created.getId());
  return created;
}

function loadSyncState_(props, mdFolder) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let state;
    try {
      state = JSON.parse(stateFile.getBlob().getDataAsString());
    } catch (_) {
      state = null;
    }
    if (!state || typeof state !== 'object') {
      state = { version: 2, migratedFromProps: false, folderSignatures: {}, files: {} };
    }
    if (!state.files || typeof state.files !== 'object') state.files = {};
    if (!state.folderSignatures || typeof state.folderSignatures !== 'object') state.folderSignatures = {};

    // One-time auto-migration from ScriptProperties (gh_sync_*)
    if (!state.migratedFromProps) {
      const allProps = props.getProperties();
      const oldKeys = [];
      let importedCount = 0;

      for (const key in allProps) {
        if (key.indexOf('gh_sync_') === 0) {
          oldKeys.push(key);
          const fileId = key.substring(8);
          try {
            const parsed = JSON.parse(allProps[key]);
            if (parsed && typeof parsed === 'object' && !state.files[fileId]) {
              state.files[fileId] = parsed;
              importedCount++;
            }
          } catch (_) {}
        } else if (key === 'kb_tracked_ids_v1') {
          oldKeys.push(key);
        }
      }

      state.version = 2;
      state.migratedFromProps = true;
      stateFile.setContent(JSON.stringify(state));

      // Verify Drive write succeeded cleanly before deleting old ScriptProperties keys
      const verify = JSON.parse(DriveApp.getFileById(stateFile.getId()).getBlob().getDataAsString());
      if (verify && verify.migratedFromProps === true && oldKeys.length > 0) {
        for (let i = 0; i < oldKeys.length; i++) {
          props.deleteProperty(oldKeys[i]);
        }
        Logger.log('Migrated ' + importedCount + ' records to _sync_state.json and freed ' + oldKeys.length + ' ScriptProperties keys.');
      }
    }

    return state;
  } finally {
    lock.releaseLock();
  }
}

function saveSyncStatePatch_(props, mdFolder, patchedFiles, newFolderSignatures, syncStartMs) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let latest;
    try {
      latest = JSON.parse(stateFile.getBlob().getDataAsString());
    } catch (_) {
      latest = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} };
    }
    if (!latest.files) latest.files = {};
    if (!latest.folderSignatures) latest.folderSignatures = {};

    if (newFolderSignatures) {
      latest.folderSignatures = newFolderSignatures;
    }

    if (patchedFiles) {
      const ids = Object.keys(patchedFiles);
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const patch = patchedFiles[id];
        const curr = latest.files[id] || {};
        const merged = Object.assign({}, curr, patch);

        // Protect any PDF fields updated concurrently by doPost() after syncStartMs
        if (curr.doPostTs && syncStartMs && curr.doPostTs >= syncStartMs) {
          merged.p = curr.p;
          merged.pt = curr.pt;
          merged.tc = curr.tc;
          merged.th = curr.th;
          merged.part = curr.part;
          merged.partStartTc = curr.partStartTc;
          merged.doPostTs = curr.doPostTs;
        }

        latest.files[id] = merged;
      }
    }

    stateFile.setContent(JSON.stringify(latest));
  } finally {
    lock.releaseLock();
  }
}

function updateSingleFileStateFromDoPost_(fileId, updates) {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let latest;
    try {
      latest = JSON.parse(stateFile.getBlob().getDataAsString());
    } catch (_) {
      latest = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} };
    }
    if (!latest.files) latest.files = {};
    const curr = latest.files[fileId] || {};
    latest.files[fileId] = Object.assign({}, curr, updates, { doPostTs: Date.now() });
    stateFile.setContent(JSON.stringify(latest));
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * FOLDER DISCOVERY & MOVE/RENAME/TRASH-AWARE FILE COLLECTION
```
