# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 14/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 14/40]
<!-- Q-MAP: Q1: Can I delete this old javascript file? | Q2: 1. Uses your live `ScriptProperties` keys (`last_scan_iso`,  | Q3: 2. Has `collectCandidateFiles_()` (detects files moved out o | Q4: 1. The CommonMark line-by-line fence parser in `cleanTextArt | Q5: 2. The `stopPdfFloodAndRestoreBaseline()` + `baselineSettled -->

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "kb/**"
      - "core/**"
      - "packs.json"
      - ".github/scripts/**"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: build-ai-kb
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Run packed distillation (distill.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python .github/scripts/distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python .github/scripts/semantic.py

      - name: Build bundles, semantic packs & Pages UI (build-kb.py)
        run: python .github/scripts/build-kb.py

      - name: Commit generated KB artifacts
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git pull --rebase origin main || true
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if ! git diff --cached --quiet; then
            git commit -m "Rebuild distilled, semantic links & KB bundles [skip ci]"
            git push origin main
          else
            echo "No changes to commit."
          fi

      - name: Setup GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: "."

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

## User

Can I delete this old javascript file?

## Model

### Can you delete this old JavaScript file?
* **Yes — if you have two `.gs` files in the same Google Apps Script project** (for example `Code.gs` + `Untitled.gs`), **you must keep only ONE `.gs` file and delete the duplicate**. Apps Script shares a single global namespace across all `.gs` files, so having two files with `const CONFIG`, `syncCleanMarkdown`, or `doPost` causes identifier collisions or silent function overrides.
* **Do NOT delete its logic in favor of my previous `Untitled.gs` draft!** Just like your `build-kb.py`, this `11:06AM` script is actually newer and already contains important improvements we must keep:
  1. Uses your live `ScriptProperties` keys (`last_scan_iso`, `last_pdf_dispatch_ts`, `last_kb_dispatch_ts`, `sync_state_file_id_v2`).
  2. Has `collectCandidateFiles_()` (detects files moved **out** of `[KB]` folders and trashed files via `clearedKbIds` + `kbByFolder`), `drainAllKb` (`flushKbSyncNow()`), `oversize` skipping, and `doPostTs` concurrency protection in `saveSyncStatePatch_()`.
* **The only 2 things missing in your `11:06AM` file are:**
  1. The **CommonMark line-by-line fence parser** in `cleanTextArtifacts_()` (your `11:06AM` file still has `/```[\s\S]*?```/`, which breaks whenever exported code contains backtick regexes like in `distill.py`).
  2. The **`stopPdfFloodAndRestoreBaseline()` + `baselineSettled` guard** (so legacy `md_sync_*` records without `p` don't flood Phase 2).

### Complete Merged `.gs` File (Your `11:06AM` Script + Both Fixes)

*(Delete any duplicate `.gs` file in your Apps Script project, paste this into your single remaining `.gs` file, save, run `stopPdfFloodAndRestoreBaseline` once if any legacy PDFs are still un-settled, then **Deploy → Manage deployments → Edit → New version**.)*

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Built directly on your 11:06AM Code.gs/render.py contract + CommonMark fence fix + baseline flood protection.
 * Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',
  STATE_FILE_NAME: '_sync_state.json',

  // Private PDF Worker Repo
  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  // Public Selective Knowledge Base Repo (Choice A)
  KB_GITHUB_OWNER: 'inikashx-hub',
  KB_GITHUB_REPO: 'ai-kb',
  KB_GITHUB_BRANCH: 'main',
  KB_FOLDER_NAME: 'KB',
  KB_TAG_REGEX: /\[kb\]/i,
  KB_CORE_TAG_REGEX: /\[core\]/i,
  KB_IDLE_MINUTES: 15,
  KB_BATCH_HOURS: 4,
  KB_MAX_BATCH_FILES: 25,

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_FILE_ID_KEY: 'sync_state_file_id_v2',
  SCAN_STATE_KEY: 'last_scan_iso',
  DISPATCH_STATE_KEY: 'last_pdf_dispatch_ts',
  KB_DISPATCH_STATE_KEY: 'last_kb_dispatch_ts',

  PDF_IDLE_MINUTES: 25,
  PDF_BATCH_HOURS: 4,
  PDF_MAX_JOBS_PER_RUN: 10,
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024,
  MAX_JSON_BYTES: 15 * 1024 * 1024
};

function getSecrets_() {
  const props = PropertiesService.getScriptProperties();
  const token = (props.getProperty('GITHUB_TOKEN') || '').trim();
  const kbToken = (props.getProperty('AI_KB_TOKEN') || token).trim();
  const secret = (props.getProperty('CALLBACK_SECRET') || '').trim();
  if (!token || !secret) {
    throw new Error('Missing GITHUB_TOKEN or CALLBACK_SECRET in Project Settings -> Script Properties.');
  }
  return { token, kbToken, secret };
}

function hashTurns_(turns) {
  const raw = JSON.stringify(turns);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
}

function syncCleanMarkdown() {
  syncCleanMarkdown_({ forcePdfFlush: false, forceKbFlush: false, drainAllKb: false });
}

function flushPendingPdfsNow() {
  syncCleanMarkdown_({ forcePdfFlush: true, forceKbFlush: false, drainAllKb: false });
}

function flushKbSyncNow() {
  syncCleanMarkdown_({ forcePdfFlush: false, forceKbFlush: true, drainAllKb: true });
}

function syncCleanMarkdown_(opts) {
  const options = opts || {};
  const forcePdfFlush = Boolean(options.forcePdfFlush);
  const forceKbFlush = Boolean(options.forceKbFlush);
  const drainAllKb = Boolean(options.drainAllKb);

  const cache = CacheService.getScriptCache();
  if (cache.get('gh_sync_running')) return;
  cache.put('gh_sync_running', '1', 300);

  const startTime = Date.now();
  const fullScan = forcePdfFlush || forceKbFlush;

  try {
    const { token, kbToken } = getSecrets_();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const rootId = DriveApp.getRootFolder().getId();
    const props = PropertiesService.getScriptProperties();

    const state = loadSyncState_(props, mdFolder);
    const lastScanIso = props.getProperty(CONFIG.SCAN_STATE_KEY) || '';
    const sinceIso = (!fullScan && lastScanIso)
      ? new Date(Math.max(0, new Date(lastScanIso).getTime() - 5 * 60 * 1000)).toISOString()
      : '';
    const scanWindowEndIso = new Date().toISOString();

    const sourceData = collectCandidateFiles_(mdFolder, pdfFolder, state, sinceIso, fullScan);
    let patchedFiles = {};
    let patchedCount = 0;
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive (0 GitHub minutes)
    for (const item of sourceData.files) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      const file = item.file;
      if (file.isTrashed()) continue;
      if (file.getName() === CONFIG.STATE_FILE_NAME) continue;

      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (/\.(pdf|png|jpe?g|gif|webp|mp4|mp3|wav|zip|tar|gz)$/i.test(file.getName())) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const prev = state.files[id] ? Object.assign({}, state.files[id]) : {};

      const baseName = cleanName_(file.getName());
      const kbInfo = resolveKbTarget_(file, baseName, rootId);
      const targetKbPath = kbInfo.targetPath || '';
      const kbByFolder = Boolean(kbInfo.byFolder);
      const isPlainText = /\.(md|txt)$/i.test(file.getName());

      const needsMd = !prev.oversize && (prev.t !== updatedMs || !prev.m);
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
        } else {
          delete prev.kbTarget;
          prev.kbByFolder = false;
        }
        state.files[id] = prev;
        patchedFiles[id] = prev;
        patchedCount++;
      } else {
        if (needsMd) {
          if (file.getSize() > CONFIG.MAX_JSON_BYTES) {
            prev.t = updatedMs;
            prev.oversize = true;
            state.files[id] = prev;
            patchedFiles[id] = prev;
            patchedCount++;
            continue;
          }

          let rawStr = file.getBlob().getDataAsString('UTF-8');
          let data;
          try { data = JSON.parse(rawStr); } catch (e) { rawStr = null; continue; }
          rawStr = null;
          if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) { data = null; continue; }

          const chat = extractCleanChat_(data, file);
          data = null;
          const mdName = `${baseName}.md`;
          let fullMdText = renderCleanMd_(chat);

          let mdId = prev.m || null;
          if (!mdId) {
            const byName = mdFolder.getFilesByName(mdName);
            while (byName.hasNext()) {
              const ef = byName.next();
              if (!ef.isTrashed()) { mdId = ef.getId(); break; }
            }
          }
          let updated = false;
          if (mdId && !prev.isPlainText) {
            try {
              const ex = DriveApp.getFileById(mdId);
              if (!ex.isTrashed()) {
                ex.setContent(fullMdText);
                if (ex.getName() !== mdName) ex.setName(mdName);
                updated = true;
              }
            } catch (e) {}
          }
          if (!updated) mdId = mdFolder.createFile(Utilities.newBlob(fullMdText, 'text/markdown', mdName)).getId();
          fullMdText = null;

          prev.t = updatedMs;
          prev.m = mdId;
          prev.isPlainText = false;
          prev.oversize = false;
          delete prev.baselineSettled;
          mdCount++;
        }

        if (targetKbPath) prev.kbTarget = targetKbPath;
        else delete prev.kbTarget;
        prev.kbByFolder = kbByFolder;

        state.files[id] = prev;
        patchedFiles[id] = prev;
        patchedCount++;
      }

      if (patchedCount >= 20) {
        saveSyncStatePatch_(props, mdFolder, patchedFiles, null, startTime);
        patchedFiles = {};
        patchedCount = 0;
      }
    }

    // Clear KB targets for files trashed or moved out of KB folders
    for (const id of sourceData.clearedKbIds) {
      if (!state.files[id]) continue;
      const prev = Object.assign({}, state.files[id]);
      delete prev.kbTarget;
      prev.kbByFolder = false;
      state.files[id] = prev;
      patchedFiles[id] = prev;
      patchedCount++;
    }

    if (patchedCount > 0 || sourceData.folderSignaturesDirty) {
      saveSyncStatePatch_(
        props,
        mdFolder,
        patchedFiles,
        sourceData.folderSignaturesDirty ? sourceData.newFolderSignatures : null,
        startTime
      );
    }

    if (!paused && !fullScan) {
      props.setProperty(CONFIG.SCAN_STATE_KEY, scanWindowEndIso);
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing (Exact render.py schema)
    const lastPdfMs = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      const pdfPatches = {};
      const candidates = [];

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || prev.isPlainText || prev.oversize) continue;
        if (prev.baselineSettled && prev.pt === prev.t) continue;
        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;
        candidates.push({ id, t: prev.t });
      }
      candidates.sort((a, b) => b.t - a.t);

      for (const cand of candidates) {
        if (queuedPdfCount >= CONFIG.PDF_MAX_JOBS_PER_RUN) break;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        const id = cand.id;
        const prev = Object.assign({}, state.files[id]);

        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > CONFIG.MAX_JSON_BYTES) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        const baseName = cleanName_(file.getName());

        // Self-heal missing prev.p if settled PDF already exists in AI Studio PDF folder
        if (!prev.p && prev.pt === updatedMs) {
          const exIt = pdfFolder.getFilesByName(`${baseName}.pdf`);
          if (exIt.hasNext()) {
            const ef = exIt.next();
            if (!ef.isTrashed()) {
              prev.p = ef.getId();
              state.files[id] = prev;
              pdfPatches[id] = prev;
              continue;
            }
          }
        }

        let rawStr = file.getBlob().getDataAsString('UTF-8');
        let data;
        try { data = JSON.parse(rawStr); } catch (e) { rawStr = null; continue; }
        rawStr = null;
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) { data = null; continue; }

        const chat = extractCleanChat_(data, file);
        data = null;
        const fullMdText = renderCleanMd_(chat);

        const fullTc = chat.turns.length;
        const fullTh = hashTurns_(chat.turns);
        let mode = 'full', part = 1, partStartTc = 0, expectedTc = 0, existingPdfId = null;
        let pdfName = `${baseName}.pdf`, turnsForPdf = chat.turns, jobMdText = fullMdText, skipQueue = false;

        if (prev.p && typeof prev.tc === 'number' && prev.tc > 0 && prev.tc <= fullTc && prev.th) {
          const prefixHash = hashTurns_(chat.turns.slice(0, prev.tc));
          if (prefixHash === prev.th) {
            try {
              const existingPdf = DriveApp.getFileById(prev.p);
              if (!existingPdf.isTrashed()) {
                const curPart = prev.part || 1;
                const curPdfName = curPart > 1 ? `${baseName} (Part ${curPart}).pdf` : `${baseName}.pdf`;
                if (fullTc === prev.tc) {
                  if (existingPdf.getName() !== curPdfName) existingPdf.setName(curPdfName);
                  prev.pt = updatedMs;
                  skipQueue = true;
                } else if (existingPdf.getSize() < CONFIG.MAX_SINGLE_PDF_BYTES) {
                  mode = 'append'; part = curPart; partStartTc = prev.partStartTc || 0;
                  expectedTc = prev.tc; existingPdfId = prev.p; pdfName = curPdfName;
                  turnsForPdf = chat.turns.slice(prev.tc);
                  jobMdText = renderContinuationMd_(chat, turnsForPdf, prev.tc, fullTc, null);
                } else {
                  mode = 'new_part'; part = curPart + 1; partStartTc = prev.tc;
                  expectedTc = prev.tc; existingPdfId = null; pdfName = `${baseName} (Part ${part}).pdf`;
                  turnsForPdf = chat.turns.slice(prev.tc);
                  jobMdText = renderContinuationMd_(chat, turnsForPdf, prev.tc, fullTc, part);
                }
              }
            } catch (e) {}
          }
        }

        if (!skipQueue) {
          const assets = collectAssets_(turnsForPdf);
          let jobPayload = {
            sourceId: id, updatedMs, baseName, pdfName, mode, existingPdfId,
            expectedTc, nextTc: fullTc, nextTh: fullTh, part, partStartTc,
            mdText: jobMdText, assets
          };
          if (pushJobToGitHub_(`jobs/${id}.json`, jobPayload, token)) {
            prev.qt = updatedMs;
            prev.qa = Date.now();
            queuedPdfCount++;
          }
          jobPayload = null;
        }
        state.files[id] = prev;
        pdfPatches[id] = prev;
      }

      if (Object.keys(pdfPatches).length > 0) {
        saveSyncStatePatch_(props, mdFolder, pdfPatches, null, startTime);
      }

      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused && candidates.length <= CONFIG.PDF_MAX_JOBS_PER_RUN) {
          props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
        }
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo (with 25-file cooldown fix)
    const lastKbMs = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const dirtyIds = [];

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || !prev.m) continue;
        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;
        dirtyIds.push(id);
      }

      let cursor = 0;
      while (cursor < dirtyIds.length) {
        if (Date.now() - startTime > 240000) { paused = true; break; }

        const kbOps = [];
        const pendingStateUpdates = [];

        while (cursor < dirtyIds.length) {
          const id = dirtyIds[cursor];
          const prev = Object.assign({}, state.files[id]);
          const targetPath = prev.kbTarget || null;
          const oldPath = prev.kbP || null;
          let srcFile;
          try { srcFile = DriveApp.getFileById(id); } catch (e) { cursor++; continue; }

          const opsForFile = [];
          if (srcFile.isTrashed() || !targetPath) {
            if (oldPath) {
              opsForFile.push({ path: oldPath, content: null });
              delete prev.kbP; delete prev.kbT; delete prev.kbTarget;
              prev.kbByFolder = false;
            }
          } else {
            const updatedMs = srcFile.getLastUpdated().getTime();
            if (!forceKbFlush && (Date.now() - updatedMs < kbIdleMs)) { cursor++; continue; }
            let mdText = '';
            try {
              const mdFile = DriveApp.getFileById(prev.m);
              if (mdFile.isTrashed()) { cursor++; continue; }
              mdText = mdFile.getBlob().getDataAsString('UTF-8');
            } catch (e) { cursor++; continue; }

            if (oldPath && oldPath !== targetPath) {
              opsForFile.push({ path: oldPath, content: null });
            }
            opsForFile.push({ path: targetPath, content: mdText });
            prev.kbP = targetPath;
            prev.kbT = prev.t;
          }

          if (kbOps.length > 0 && kbOps.length + opsForFile.length > CONFIG.KB_MAX_BATCH_FILES) {
            break;
          }
          for (const op of opsForFile) kbOps.push(op);
          if (opsForFile.length > 0 || !targetPath) {
            pendingStateUpdates.push({ id, prev });
          }
          cursor++;

          if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;
        }

        if (kbOps.length > 0) {
          const pushed = pushBatchToGitHubRepo_(
            CONFIG.KB_GITHUB_OWNER,
            CONFIG.KB_GITHUB_REPO,
            CONFIG.KB_GITHUB_BRANCH,
            kbOps,
            `sync: batch update ${kbOps.length} KB file(s) from Drive`,
            kbToken
          );
          if (pushed) {
            kbSyncedCount += pendingStateUpdates.length;
            const kbPatches = {};
            for (const item of pendingStateUpdates) {
              state.files[item.id] = item.prev;
              kbPatches[item.id] = item.prev;
            }
            saveSyncStatePatch_(props, mdFolder, kbPatches, null, startTime);
          } else {
            break;
          }
        } else if (pendingStateUpdates.length > 0) {
          const kbPatches = {};
          for (const item of pendingStateUpdates) {
            state.files[item.id] = item.prev;
            kbPatches[item.id] = item.prev;
          }
          saveSyncStatePatch_(props, mdFolder, kbPatches, null, startTime);
        }

        if (!drainAllKb) break;
      }

      const hasMoreKbPending = cursor < dirtyIds.length;
      if (!hasMoreKbPending && !paused && kbSyncedCount > 0) {
        props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
      }
    }

    console.log(paused
      ? `Paused at time guard. Scanned: ${sourceData.files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}.`
      : `Done! Scanned: ${sourceData.files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}`);
  } finally {
    cache.remove('gh_sync_running');
  }
}

/* ===== Drive-Backed State (_sync_state.json) ===== */

function getOrCreateStateFile_(props, mdFolder) {
  const cachedId = props.getProperty(CONFIG.STATE_FILE_ID_KEY) || props.getProperty('gh_state_file_id');
  if (cachedId) {
    try {
      const f = DriveApp.getFileById(cachedId);
      if (!f.isTrashed()) {
        props.setProperty(CONFIG.STATE_FILE_ID_KEY, f.getId());
        return f;
      }
    } catch (e) {}
  }
  const iter = mdFolder.getFilesByName(CONFIG.STATE_FILE_NAME);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) {
      props.setProperty(CONFIG.STATE_FILE_ID_KEY, f.getId());
      return f;
    }
  }
  const created = mdFolder.createFile(
    CONFIG.STATE_FILE_NAME,
    JSON.stringify({ version: 2, migratedFromProps: true, folderSignatures: {}, files: {} }),
    MimeType.PLAIN_TEXT
  );
  props.setProperty(CONFIG.STATE_FILE_ID_KEY, created.getId());
  return created;
}

function loadSyncState_(props, mdFolder) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let state = null;
    try { state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8')); } catch (e) {}
    if (!state || typeof state !== 'object') state = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} };
    if (!state.files) state.files = {};
    if (!state.folderSignatures) state.folderSignatures = {};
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
    try { latest = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8')); }
    catch (e) { latest = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} }; }
    if (!latest.files) latest.files = {};
    if (!latest.folderSignatures) latest.folderSignatures = {};

    if (newFolderSignatures) latest.folderSignatures = newFolderSignatures;

    if (patchedFiles) {
      for (const id of Object.keys(patchedFiles)) {
        const patch = patchedFiles[id];
        const curr = latest.files[id] || {};
        const merged = Object.assign({}, curr, patch);
        if (!patch.kbP) delete merged.kbP;
        if (!patch.kbT) delete merged.kbT;
        if (!patch.kbTarget) delete merged.kbTarget;
        if (!patch.qa) delete merged.qa;
        if (!patch.baselineSettled) delete merged.baselineSettled;

        // Protect any PDF fields written concurrently by doPost() after syncStartMs
        if (curr.doPostTs && syncStartMs && curr.doPostTs >= syncStartMs) {
          merged.p = curr.p;
          merged.pt = curr.pt;
          merged.tc = curr.tc;
          merged.th = curr.th;
          merged.part = curr.part;
          merged.partStartTc = curr.partStartTc;
          merged.doPostTs = curr.doPostTs;
          delete merged.qa;
          delete merged.baselineSettled;
        }
        latest.files[id] = merged;
      }
    }
    stateFile.setContent(JSON.stringify(latest));
  } finally {
    lock.releaseLock();
  }
}

/* ===== Folder & File Collection (Move/Rename/Trash-Aware) ===== */

function collectCandidateFiles_(mdFolder, pdfFolder, state, sinceIso, fullScan) {
  const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);
  const folders = [];
  const folderMeta = new Map();

  function walk(folder, parentIsKb, parentId) {
    const fid = folder.getId();
    if (visited.has(fid)) return;
    visited.add(fid);
    const fname = folder.getName();
    const isKbFolder = parentIsKb || /^kb$/i.test(fname.trim()) ||
      CONFIG.KB_TAG_REGEX.test(fname) || CONFIG.KB_CORE_TAG_REGEX.test(fname) || /\/kb(\/|$)/i.test(fname);

    folders.push(folder);
    folderMeta.set(fid, { name: fname, parentId: parentId || 'root', isKbFolder });

    const si = folder.getFolders();
    while (si.hasNext()) {
      const s = si.next();
      if (!s.isTrashed()) walk(s, isKbFolder, fid);
    }
  }

  for (const rootFolder of getSourceFolders_()) {
    const pIter = rootFolder.getParents();
    walk(rootFolder, false, pIter.hasNext() ? pIter.next().getId() : 'root');
  }

  const oldSigs = state.folderSignatures || {};
  const hasBaselineSigs = Object.keys(oldSigs).length > 0;
  const newSigs = {};
  let folderSignaturesDirty = !hasBaselineSigs;

  for (const [fid, fm] of folderMeta.entries()) {
    const sig = `${fm.name}|${fm.parentId}|${fm.isKbFolder ? 1 : 0}`;
    newSigs[fid] = sig;
    if (hasBaselineSigs && oldSigs[fid] !== sig) {
      fm.signatureChanged = true;
      folderSignaturesDirty = true;
    }
  }
  if (hasBaselineSigs) {
    for (const oldFid of Object.keys(oldSigs)) {
      if (!newSigs[oldFid]) { folderSignaturesDirty = true; break; }
    }
  }

  const files = [];
  const seen = new Set();
  const seenInKbFolders = new Set();

  for (const folder of folders) {
    const fm = folderMeta.get(folder.getId());
    const sweepFull = Boolean(fullScan || !sinceIso || fm.isKbFolder || fm.signatureChanged);
    const fi = sweepFull
      ? folder.getFiles()
      : folder.searchFiles(`trashed = false and modifiedDate > "${sinceIso}"`);
    while (fi.hasNext()) {
      const f = fi.next();
      if (f.isTrashed()) continue;
      const fid = f.getId();
      if (fm.isKbFolder) seenInKbFolders.add(fid);
      if (!seen.has(fid)) {
        seen.add(fid);
        files.push({ file: f });
      }
    }
  }

  // Also include makersuite prompt files directly across Drive (preserving original behavior)
  try {
    const baseQ = 'mimeType = "application/vnd.google-makersuite.prompt" and trashed = false';
    const fullQ = sinceIso ? `${baseQ} and modifiedDate > "${sinceIso}"` : baseQ;
    const q = DriveApp.searchFiles(fullQ);
    while (q.hasNext()) {
      const pf = q.next();
      if (!seen.has(pf.getId())) {
        seen.add(pf.getId());
        files.push({ file: pf });
      }
    }
  } catch (e) {}

  // Catch files moved OUT of KB folders or trashed
  const clearedKbIds = [];
  for (const id of Object.keys(state.files)) {
    const rec = state.files[id];
    if (!rec || !rec.kbByFolder || (!rec.kbTarget && !rec.kbP)) continue;
    if (seenInKbFolders.has(id) || seen.has(id)) continue;

    try {
      const f = DriveApp.getFileById(id);
```
