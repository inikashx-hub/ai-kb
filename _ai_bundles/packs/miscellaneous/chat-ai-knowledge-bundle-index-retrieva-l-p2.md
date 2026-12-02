# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 2/4 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 2/4]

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
      if (f.isTrashed()) {
        clearedKbIds.push(id);
      } else {
        const name = f.getName();
        if (CONFIG.KB_TAG_REGEX.test(name) || CONFIG.KB_CORE_TAG_REGEX.test(name)) {
          seen.add(id);
          files.push({ file: f });
        } else {
          clearedKbIds.push(id);
        }
      }
    } catch (e) {
      clearedKbIds.push(id);
    }
  }

  if (!fullScan && sinceIso) {
    try {
      const tq = DriveApp.searchFiles(`trashed = true and modifiedDate > "${sinceIso}"`);
      while (tq.hasNext()) {
        const tid = tq.next().getId();
        const rec = state.files[tid];
        if (rec && (rec.kbTarget || rec.kbP) && clearedKbIds.indexOf(tid) === -1) {
          clearedKbIds.push(tid);
        }
      }
    } catch (e) {}
  }

  return { files, clearedKbIds, newFolderSignatures: newSigs, folderSignaturesDirty };
}

/* ===== KB Path Resolution & GitHub Helpers (Exact Original Contract) ===== */

function sanitizePathSlug_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
}

function resolveKbTarget_(file, baseName, rootId) {
  const rawName = file.getName();
  let isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  let isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);
  let folderHasKb = false;

  const chain = [];
  let cur = file;
  for (let depth = 0; depth < 6; depth++) {
    const parents = cur.getParents();
    if (!parents.hasNext()) break;
    const parent = parents.next();
    if (rootId && parent.getId() === rootId) break;
    const pName = parent.getName();
    if (CONFIG.SOURCE_FOLDER_NAMES.some(n => n.toLowerCase() === pName.toLowerCase())) break;
    const segs = pName.split('/').map(s => s.trim()).filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) {
      if (!CONFIG.SOURCE_FOLDER_NAMES.some(n => n.toLowerCase() === segs[i].toLowerCase())) {
        if (CONFIG.KB_CORE_TAG_REGEX.test(segs[i])) { isCoreTag = true; folderHasKb = true; }
        if (CONFIG.KB_TAG_REGEX.test(segs[i])) { isKbTag = true; folderHasKb = true; }
        if (segs[i].toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase()) folderHasKb = true;
        chain.unshift(segs[i]);
      }
    }
    cur = parent;
  }

  const kbIdx = chain.findIndex(n => n.toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase());
  const inKbFolder = kbIdx !== -1;
  const byFolder = folderHasKb || inKbFolder;
  if (!isCoreTag && !isKbTag && !inKbFolder) return { targetPath: null, byFolder: false };

  const relFolders = inKbFolder ? chain.slice(kbIdx + 1) : chain;
  const cleanFile = baseName
    .replace(/\s*\[(kb|core)\]\s*/gi, ' ')
    .replace(/[#?%\\/:*|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';

  const cleanFolders = relFolders
    .map(f => sanitizePathSlug_(f.replace(/\s*\[(kb|core)\]\s*/gi, ' ')))
    .filter(Boolean);

  if (isCoreTag || (cleanFolders.length > 0 && cleanFolders[0] === 'core')) {
    return { targetPath: `core/${cleanFile}.md`, byFolder };
  }
  if (cleanFolders.length > 0) {
    return { targetPath: `chats/${cleanFolders.join('/')}/${cleanFile}.md`, byFolder };
  }
  return { targetPath: `chats/${cleanFile}.md`, byFolder };
}

function pushBatchToGitHubRepo_(owner, repo, branch, ops, commitMessage, token) {
  const baseApi = `https://api.github.com/repos/${owner}/${repo}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };

  const refResp = UrlFetchApp.fetch(`${baseApi}/git/ref/heads/${branch}`, { method: 'get', headers, muteHttpExceptions: true });
  if (refResp.getResponseCode() !== 200) {
    console.error(`KB ref fetch failed (${refResp.getResponseCode()}): ${refResp.getContentText()}`);
    return false;
  }
  const headSha = JSON.parse(refResp.getContentText()).object.sha;

  const commitResp = UrlFetchApp.fetch(`${baseApi}/git/commits/${headSha}`, { method: 'get', headers, muteHttpExceptions: true });
  if (commitResp.getResponseCode() !== 200) {
    console.error(`KB commit fetch failed (${commitResp.getResponseCode()}): ${commitResp.getContentText()}`);
    return false;
  }
  const baseTreeSha = JSON.parse(commitResp.getContentText()).tree.sha;

  const treeEntries = [];
  for (const op of ops) {
    if (op.content === null) {
      const chk = UrlFetchApp.fetch(`${baseApi}/contents/${encodeURI(op.path)}?ref=${branch}`, {
        method: 'get', headers, muteHttpExceptions: true
      });
      if (chk.getResponseCode() === 200) {
        treeEntries.push({ path: op.path, mode: '100644', type: 'blob', sha: null });
      }
      continue;
    }
    const blobResp = UrlFetchApp.fetch(`${baseApi}/git/blobs`, {
      method: 'post', contentType: 'application/json', headers,
      payload: JSON.stringify({ content: op.content, encoding: 'utf-8' }), muteHttpExceptions: true
    });
    if (blobResp.getResponseCode() !== 201) {
      console.error(`KB blob failed (${blobResp.getResponseCode()}): ${blobResp.getContentText()}`);
      return false;
    }
    const blobSha = JSON.parse(blobResp.getContentText()).sha;
    treeEntries.push({ path: op.path, mode: '100644', type: 'blob', sha: blobSha });
  }

  if (treeEntries.length === 0) return true;

  const treeResp = UrlFetchApp.fetch(`${baseApi}/git/trees`, {
    method: 'post', contentType: 'application/json', headers,
    payload: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }), muteHttpExceptions: true
  });
  if (treeResp.getResponseCode() !== 201) {
    console.error(`KB tree failed (${treeResp.getResponseCode()}): ${treeResp.getContentText()}`);
    return false;
  }
  const newTreeSha = JSON.parse(treeResp.getContentText()).sha;

  const newCommitResp = UrlFetchApp.fetch(`${baseApi}/git/commits`, {
    method: 'post', contentType: 'application/json', headers,
    payload: JSON.stringify({ message: commitMessage, tree: newTreeSha, parents: [headSha] }), muteHttpExceptions: true
  });
  if (newCommitResp.getResponseCode() !== 201) {
    console.error(`KB commit create failed (${newCommitResp.getResponseCode()}): ${newCommitResp.getContentText()}`);
    return false;
  }
  const newCommitSha = JSON.parse(newCommitResp.getContentText()).sha;

  const patchResp = UrlFetchApp.fetch(`${baseApi}/git/refs/heads/${branch}`, {
    method: 'patch', contentType: 'application/json', headers,
    payload: JSON.stringify({ sha: newCommitSha }), muteHttpExceptions: true
  });
  if (patchResp.getResponseCode() !== 200) {
    console.error(`KB ref update failed (${patchResp.getResponseCode()}): ${patchResp.getContentText()}`);
    return false;
  }
  return true;
}

function collectAssets_(turns) {
  const assets = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.type === 'image_b64' && item.data && item.data.length < 7000000) {
        assets.push({ mimeType: item.mimeType || 'image/png', dataB64: item.data });
      } else if (item.type === 'image_drive') {
        try {
          const blob = DriveApp.getFileById(item.fileId).getBlob();
          const bytes = blob.getBytes();
          if (bytes.length < 5 * 1024 * 1024) {
            assets.push({ mimeType: blob.getContentType() || 'image/png', dataB64: Utilities.base64Encode(bytes) });
          }
        } catch (e) {}
      }
    }
  }
  return assets;
}

function stopPdfFloodAndRestoreBaseline() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    let settled = 0;
    for (const id of Object.keys(state.files || {})) {
      const rec = state.files[id];
      if (rec && rec.t && !rec.p) {
        rec.pt = rec.t;
        rec.baselineSettled = true;
        delete rec.qa;
        settled++;
      }
    }
    stateFile.setContent(JSON.stringify(state));
    console.log(`Settled ${settled} legacy un-PDF'd record(s) so Phase 2 stays incremental.`);
  } finally {
    lock.releaseLock();
  }
}

function requeueAllPastChats() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.SCAN_STATE_KEY);
  props.deleteProperty(CONFIG.DISPATCH_STATE_KEY);
  props.deleteProperty(CONFIG.KB_DISPATCH_STATE_KEY);

  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let resetCount = 0;
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    for (const id of Object.keys(state.files || {})) {
      const st = state.files[id];
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget; delete st.kbByFolder;
      delete st.isPlainText; delete st.oversize; delete st.baselineSettled;
      resetCount++;
    }
    stateFile.setContent(JSON.stringify(state));
  } finally {
    lock.releaseLock();
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_({ forcePdfFlush: true, forceKbFlush: true, drainAllKb: true });
}

function doPost(e) {
  try {
    const { secret } = getSecrets_();
    const payload = JSON.parse(e.postData.contents);
    if (!payload || payload.secret !== secret) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    if (payload.action === 'get_pdf') {
      const existing = DriveApp.getFileById(payload.fileId);
      if (existing.isTrashed()) {
        return jsonResponse_({ ok: false, error: 'Existing PDF is trashed' });
      }
      const bytes = existing.getBlob().getBytes();
      return jsonResponse_({ ok: true, pdfB64: Utilities.base64Encode(bytes) });
    }

    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const props = PropertiesService.getScriptProperties();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const stateFile = getOrCreateStateFile_(props, mdFolder);
      let state;
      try { state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8')); }
      catch (err) { state = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} }; }
      if (!state.files) state.files = {};

      const prev = state.files[payload.sourceId] ? Object.assign({}, state.files[payload.sourceId]) : {};

      if (payload.mode === 'append' && typeof payload.expectedTc === 'number' &&
          typeof prev.tc === 'number' && prev.tc !== payload.expectedTc) {
        return jsonResponse_({ ok: false, error: 'Stale delta: expectedTc mismatch' });
      }

      if (prev.p && payload.mode !== 'new_part') {
        try {
          const old = DriveApp.getFileById(prev.p);
          if (!old.isTrashed()) old.setTrashed(true);
        } catch (err) {}
      }
      const dupes = pdfFolder.getFilesByName(payload.pdfName);
      while (dupes.hasNext()) {
        const df = dupes.next();
        if (!df.isTrashed()) df.setTrashed(true);
      }

      const bytes = Utilities.base64Decode(payload.pdfB64);
      const blob = Utilities.newBlob(bytes, 'application/pdf', payload.pdfName);
      const created = pdfFolder.createFile(blob);

      prev.p = created.getId();
      prev.pt = payload.updatedMs;
      if (typeof payload.nextTc === 'number') prev.tc = payload.nextTc;
      if (payload.nextTh) prev.th = payload.nextTh;
      prev.part = payload.part || 1;
      prev.partStartTc = payload.partStartTc || 0;
      prev.doPostTs = Date.now();
      delete prev.qa;
      delete prev.baselineSettled;

      state.files[payload.sourceId] = prev;
      stateFile.setContent(JSON.stringify(state));

      return jsonResponse_({ ok: true, pdfId: created.getId() });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function pushJobToGitHub_(path, obj, token) {
  const url = `https://api.github.com/repos/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/contents/${path}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };

  let sha = null;
  const getResp = UrlFetchApp.fetch(url, { method: 'get', headers, muteHttpExceptions: true });
  if (getResp.getResponseCode() === 200) {
    try { sha = JSON.parse(getResp.getContentText()).sha; } catch (e) {}
  }

  const body = {
    message: `Queue ${path}`,
    content: Utilities.base64Encode(JSON.stringify(obj), Utilities.Charset.UTF_8),
    branch: CONFIG.GITHUB_BRANCH
  };
  if (sha) body.sha = sha;

  const putResp = UrlFetchApp.fetch(url, {
    method: 'put', contentType: 'application/json', headers,
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
  const code = putResp.getResponseCode();
  if (code !== 200 && code !== 201) {
    console.error(`GitHub PUT failed (${code}): ${putResp.getContentText()}`);
    return false;
  }
  return true;
}

function triggerGitHubWorkflow_(token) {
  const url = `https://api.github.com/repos/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/actions/workflows/build-pdfs.yml/dispatches`;
  const resp = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: CONFIG.GITHUB_BRANCH }), muteHttpExceptions: true
  });
  const code = resp.getResponseCode();
  if (code !== 204 && code !== 200) {
    console.error(`GitHub workflow trigger failed (${code}): ${resp.getContentText()}`);
  }
}

/* ===== Text Cleaning & Extraction (CommonMark Fence-Safe) ===== */

function joinStreamText_(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (/^[,.;:!?)}\]\'"*]/.test(b) || /[(\[{\"\'*-]$/.test(a)) return a + b;
  return a + ' ' + b;
}

function cleanTextArtifacts_(raw) {
  const rawLines = String(raw || '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n').split('\n');
  const code = [];
  const rebuilt = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceBuf = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!inFence) {
      const openM = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (openM) {
        const marker = openM[1];
        const info = openM[2] || '';
        if (!(marker.charAt(0) === '`' && info.indexOf('`') !== -1)) {
          inFence = true;
          fenceChar = marker.charAt(0);
          fenceLen = marker.length;
          fenceBuf = [line];
          continue;
        }
      }
      rebuilt.push(line);
    } else {
      fenceBuf.push(line);
      const closeRe = new RegExp('^[ \\t]{0,3}' + fenceChar + '{' + fenceLen + ',}[ \\t]*$');
      if (closeRe.test(line)) {
        const tok = `\u0000CD_${code.length}\u0000`;
        code.push(fenceBuf.join('\n'));
        rebuilt.push(tok);
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        fenceBuf = [];
      }
    }
  }
  if (inFence && fenceBuf.length > 0) {
    const tok = `\u0000CD_${code.length}\u0000`;
    code.push(fenceBuf.join('\n') + '\n' + fenceChar.repeat(fenceLen));
    rebuilt.push(tok);
  }

  let text = rebuilt.join('\n').replace(/`[^`\n]+`/g, m => {
    const tok = `\u0000CD_${code.length}\u0000`;
    code.push(m);
    return tok;
  });

  const math = [];
  const stashMath = m => {
    const tok = `\u0000MT_${math.length}\u0000`;
    math.push(m);
    return tok;
  };
  text = text
    .replace(/(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$/g, stashMath)
    .replace(/(?<!\\)\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)(?<!\\)\$(?!\d)/g, stashMath);

  text = text
    .replace(/!?\[([^\]]*)\]\((?:https?:\/\/|mailto:)[^)\s]+\)/gi, '$1')
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]+>/gi, '')
    .replace(/\b(?:https?:\/\/|mailto:)[^\s)\]>"]+/gi, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[(?:cite_start|cite_end|cite:[^\]]*|source|citation needed)\]/gi, '')
    .replace(/\[(?:\d+(?:\s*[-–,]\s*\d+)*)\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\*\*([^\n*]+?)\*\*/g, (_, inner) => {
      const lead = (/^\s+/.exec(inner) || [''])[0], trail = (/\s+$/.exec(inner) || [''])[0], core = inner.trim();
      return core ? `${lead}**${core}**${trail}` : '';
    })
    .replace(/([.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/([A-Za-z0-9.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/^[ \t]*(?:[-=]{2,}[ \t]*)?Page[ \t]+\d+(?:[ \t]+of[ \t]+\d+)?(?:[ \t]*[-=]{2,})?[ \t]*$/gim, '')
    .replace(/([A-Za-z]{2,})-\n([A-Za-z]{2,})/g, '$1$2');

  const lines = text.split('\n'), out = [];
  let tbl = [];
  const isSep = l => l.includes('|') && /^\|?\s*:?[-–—]{1,}:?\s*(\|\s*:?[-–—]{1,}:?\s*)+\|?$/.test(l.trim());
  const isStruct = l => {
    const t = l.trim();
    return !t || /^#{1,6}\s/.test(t) || /^[-*+]\s/.test(t) || /^\d+[.)]\s/.test(t) ||
           /^>\s?/.test(t) || /^(-{3,}|\*{3,}|_{3,})$/.test(t) || /^\u0000(?:CD|MT)_\d+\u0000$/.test(t);
  };
  const flushTbl = () => {
    if (!tbl.length) return;
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    const splitR = r => r.replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').replace(/\\\|/g, '\u0000P\u0000')
      .split('|').map(c => c.replace(/\u0000P\u0000/g, '|').trim());
    const parsed = tbl.map(splitR);
    const cols = Math.max(...parsed.map(r => r.length));
    tbl.forEach((rawRow, idx) => {
      const cells = parsed[idx].slice(0, cols);
      while (cells.length < cols) cells.push('');
      if (isSep(rawRow)) {
        out.push('| ' + cells.map(c => (c.startsWith(':') && c.endsWith(':')) ? ':---:' : (c.startsWith(':') ? ':---' : (c.endsWith(':') ? '---:' : '---'))).join(' | ') + ' |');
      } else {
        out.push('| ' + cells.map(c => c.replace(/\|/g, '\\|')).join(' | ') + ' |');
      }
    });
    out.push('');
    tbl = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim();
    const isTbl = /^\|.*\|$/.test(t) || (t.includes('|') && (tbl.length > 0 || (i + 1 < lines.length && isSep(lines[i + 1]))));
    if (isTbl) { tbl.push(t); continue; }
    flushTbl();
    if (out.length && !isStruct(line) && !isStruct(out[out.length - 1]) && !/  $/.test(out[out.length - 1])) {
      out[out.length - 1] = out[out.length - 1].replace(/\s+$/, '') + ' ' + t;
    } else {
      out.push(line);
    }
  }
  flushTbl();

  return out.join('\n')
    .replace(/(\S) {2,}/g, '$1 ')
    .replace(/\u0000MT_(\d+)\u0000/g, (_, i) => math[Number(i)])
    .replace(/\u0000CD_(\d+)\u0000/g, (_, i) => code[Number(i)])
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractCleanChat_(data, file) {
  const title = file.getName().replace(/\.(json|prompt|txt)$/i, '') || 'Untitled prompt';
  const model = data.runSettings?.model ? String(data.runSettings.model).replace(/^models\//, '') : 'unknown';
  const updatedIso = file.getLastUpdated().toISOString();
  const rawSys = data.systemInstruction
    ? (typeof data.systemInstruction === 'string'
        ? data.systemInstruction
        : (data.systemInstruction.text || (data.systemInstruction.parts || []).map(p => p.text || '').join('')))
    : '';
  const systemInstruction = rawSys ? cleanTextArtifacts_(rawSys) : '';

  const fence = String.fromCharCode(96, 96, 96);
  const rawTurns = [];
  const appendItem = (role, item, joiner) => {
    const lastTurn = rawTurns[rawTurns.length - 1];
    if (lastTurn && lastTurn.role === role) {
      const lastItem = lastTurn.items[lastTurn.items.length - 1];
      if (lastItem && lastItem.type === item.type && (item.type === 'text' || item.type === 'thought')) {
        lastItem.text = joiner(lastItem.text, item.text);
        return;
      }
      lastTurn.items.push(item);
    } else {
      rawTurns.push({ role, items: [item] });
    }
  };

  const extractRawParts = (role, parts) => {
    for (const p of (parts || [])) {
      if (!p) continue;
      const th = Boolean(p.thought || p.isThought);
      if (th && !CONFIG.INCLUDE_THOUGHTS) continue;
      if (p.text) appendItem(role, { type: th ? 'thought' : 'text', text: String(p.text) }, (a, b) => a + b);
      else if (p.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('image/')) {
        appendItem(role, { type: 'image_b64', mimeType: p.inlineData.mimeType, data: p.inlineData.data }, null);
      } else if (p.executableCode?.code) {
        appendItem(role, { type: 'text', text: `\n${fence}${(p.executableCode.language || 'python').toLowerCase()}\n${p.executableCode.code}\n${fence}\n` }, joinStreamText_);
      } else if (p.codeExecutionResult?.output) {
        appendItem(role, { type: 'text', text: `\n**Execution Output:**\n${fence}text\n${p.codeExecutionResult.output}\n${fence}\n` }, joinStreamText_);
      }
    }
  };

  if (Array.isArray(data.chunkedPrompt?.chunks)) {
    for (const c of data.chunkedPrompt.chunks) {
      const role = String(c.role || '').toLowerCase() === 'user' ? 'User' : (String(c.role || '').toLowerCase() === 'model' ? 'Model' : 'Other');
      if (Array.isArray(c.parts)) extractRawParts(role, c.parts);
      else {
        const th = Boolean(c.isThought || c.thought);
        if ((!th || CONFIG.INCLUDE_THOUGHTS) && c.text) appendItem(role, { type: th ? 'thought' : 'text', text: String(c.text) }, joinStreamText_);
        if (c.inlineImage?.data) appendItem(role, { type: 'image_b64', mimeType: c.inlineImage.mimeType || 'image/png', data: c.inlineImage.data }, null);
        if (c.driveImage?.id) appendItem(role, { type: 'image_drive', fileId: c.driveImage.id }, null);
      }
    }
  } else if (Array.isArray(data.contents)) {
    for (const c of data.contents) {
      extractRawParts(String(c.role || '').toLowerCase() === 'user' ? 'User' : 'Model', c.parts);
    }
  }

  const turns = [];
  for (const turn of rawTurns) {
    const cleanedItems = [];
    for (const item of turn.items) {
      if (item.type === 'text' || item.type === 'thought') {
        const clean = cleanTextArtifacts_(item.text);
        if (clean) cleanedItems.push({ type: item.type, text: clean });
      } else cleanedItems.push(item);
    }
    if (cleanedItems.length) turns.push({ role: turn.role, items: cleanedItems });
  }
  return { title, model, updatedIso, systemInstruction, turns };
}

function formatTurnsMd_(turns) {
  const lines = [];
  for (const turn of turns) {
    const body = turn.items.filter(i => i.type === 'text' || i.type === 'thought')
      .map(i => i.type === 'thought' ? `<details>\n<summary>Thinking Process</summary>\n\n${i.text}\n\n</details>` : i.text)
      .join('\n\n');
    if (body.trim()) lines.push(`## ${turn.role}`, '', body, '', '---', '');
  }
  return lines;
}

function renderCleanMd_(chat) {
  const lines = [`# ${chat.title}`, ''];
  if (CONFIG.INCLUDE_METADATA) {
    lines.push(`> **Model:** ${chat.model} | **Updated:** ${chat.updatedIso.replace('T', ' ').slice(0, 16)} UTC`, '', '---', '');
  }
  if (chat.systemInstruction) lines.push('## System Instructions', '', chat.systemInstruction, '', '---', '');
  lines.push(...formatTurnsMd_(chat.turns));
  return lines.join('\n').trim() + '\n';
}

function renderContinuationMd_(chat, turns, startIdx, endIdx, partNum) {
  const lines = [];
  if (partNum) lines.push(`# ${chat.title} (Part ${partNum})`, '');
  const rangeLabel = `Turns ${startIdx + 1}–${endIdx}`;
  if (CONFIG.INCLUDE_METADATA) {
    lines.push(`> **Continuation (${rangeLabel})** | **Model:** ${chat.model} | **Updated:** ${chat.updatedIso.replace('T', ' ').slice(0, 16)} UTC`, '', '---', '');
  } else {
    lines.push(`> **Continuation (${rangeLabel})**`, '', '---', '');
  }
  lines.push(...formatTurnsMd_(turns));
  return lines.join('\n').trim() + '\n';
}

function getSourceFolders_() {
  const out = [];
  const seenIds = new Set();
  const addFolder = f => {
    if (f && !f.isTrashed() && !seenIds.has(f.getId())) {
      seenIds.add(f.getId());
      out.push(f);
    }
  };
  for (const n of [...CONFIG.SOURCE_FOLDER_NAMES, CONFIG.KB_FOLDER_NAME]) {
    const it = DriveApp.getFoldersByName(n);
    while (it.hasNext()) addFolder(it.next());
  }
  const queries = [
    `title contains '${CONFIG.KB_FOLDER_NAME}' and trashed = false`,
    `title contains 'core' and trashed = false`
  ];
  for (const qStr of queries) {
    try {
      const q = DriveApp.searchFolders(qStr);
      while (q.hasNext()) {
        const f = q.next();
        const name = f.getName().trim();
        if (/^kb$/i.test(name) || /\[(kb|core)\]/i.test(name) || /\/kb(\/|$)/i.test(name)) {
          addFolder(f);
        }
      }
    } catch (e) {}
  }
  return out;
}

function getOrCreateFolder_(name) {
  const it = DriveApp.getFoldersByName(name);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFolder(name);
}

function cleanName_(raw) {
  return raw.replace(/\.(json|prompt|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled prompt';
}
```

## User

name: Build AI Knowledge Bundles

on: push: branches: ["main"] paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  workflow_dispatch:

permissions: contents: write pages: write id-token: write

concurrency: group: "build-and-pages" cancel-in-progress: false

jobs: build-bundles: runs-on: ubuntu-latest steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4 with: fetch-depth: 0

      - name: Distill new/updated chats into distilled/
        env: GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }} GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite" MAX_DISTILL_PER_RUN: "15" run: python3 distill.py

      - name: Build Hot/Cold bundles and llms.txt
        run: | python3 build-kb.py if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then cp _ai_bundles/packs.html index.html fi touch .nojekyll

      - name: Commit updated distilled notes and bundles
        run: | git config user.name "github-actions[bot]" git config user.email "41898282+github-actions[bot]@users.noreply.github.com" git add distilled/ _ai_bundles/ index.html .nojekyll if git diff --staged --quiet; then echo "No bundle changes to commit." else git commit -m "chore: distill chats and rebuild AI knowledge bundles [skip ci]" git pull --rebase origin main || true git push fi

      - name: Stage static site for GitHub Pages
        run: | mkdir -p _site cp index.html .nojekyll _site/ cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3 with: path: _site

  deploy-pages: needs: build-bundles runs-on: ubuntu-latest environment: name: github-pages url: ${{ steps.deployment.outputs.page_url }} steps:
      - name: Deploy to GitHub Pages
        id: deployment uses: actions/deploy-pages@v4. old YAML file

## Model

**Yes — replace this old `.github/workflows/build-kb.yml` with the upgraded version below.**

One important layout catch from reading your file: your repo runs **`distill.py` and `build-kb.py` at the repo root** (not inside `.github/scripts/`). Keep **`distill.py`**, **`semantic.py`**, and **`build-kb.py`** at **repo root** to match your existing setup (and delete any leftover `.github/scripts/build-kb.py` if one still exists).

### Complete Updated `.github/workflows/build-kb.yml`

*(Preserves your exact `build-and-pages` concurrency group, root script paths, `_site/` staging, and two-job `build-bundles` → `deploy-pages` deployment while adding `semantic.py`, `tracker/`, `core/`, `llms.txt`, and `3.11` Python setup.)*

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "semantic.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Distill new/updated chats into distilled/ (packed 5-chat batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: distill, semantic link & rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
          if [ -f llms.txt ]; then cp llms.txt _site/; fi
          cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: _site

  deploy-pages:
    needs: build-bundles
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

### Final Verified File Map Across Your Stack
1. **Google Apps Script (1 `.gs` file only; delete duplicates):**
   * `Untitled.gs` *(from my previous message — keeps `11:06AM` logic + CommonMark `cleanTextArtifacts_` fence fix + `stopPdfFloodAndRestoreBaseline` guard)* → Save & deploy **New version**.
2. **`inikashx-hub/AI-Studio-pdf-worker`:**
   * `render.py` *(complete merged file from my earlier message)*
   * `.github/workflows/squash-history.yml` *(complete file)*
   * `.github/workflows/build-pdfs.yml` *(apply the `has_jobs` + `/tmp/apt-cache` permission snippet)*
3. **`inikashx-hub/ai-kb` (repo root scripts):**
   * `core/Mentor Profile.md`
   * `distill.py` *(at repo root)*
   * `semantic.py` *(at repo root)*
   * `build-kb.py` *(at repo root — the merged file preserving `packs.json`, `cold/`, `20`-part indexes + semantic & journey UI)*
   * `.github/workflows/build-kb.yml` *(above)*
   * Delete any unused old duplicate `.github/scripts/build-kb.py` if present.

## User

How can I remove .GitHub and scripts now?

## Model

**Important — do NOT remove `.github/` itself!** Your GitHub Actions workflow (`.github/workflows/build-kb.yml`) must stay inside `.github/workflows/`. You only want to remove the **`.github/scripts/`** subfolder.

GitHub automatically removes a folder as soon as you delete every file inside it.

### Step 1: Check Before Deleting (Important Catch from Your Screenshot!)
Your screenshot shows `.github/scripts/build-kb.py` was edited **24 minutes ago** (`~11:02 AM`), already has the **new merged imports** (`urllib.parse`, `defaultdict`, `fnmatch`), and is **`1823 lines / 75 KB`** (roughly double our ~1,000-line / ~40 KB merged script—likely pasted twice or edited there by mistake).

Before deleting `.github/scripts/build-kb.py`:
1. Check your **repo root `build-kb.py`** first—make sure you already saved the clean single copy (~1,000 lines) of the **new merged `build-kb.py`** at root `build-kb.py` (along with root `distill.py`, root `semantic.py`, `core/Mentor Profile.md`, and `.github/workflows/build-kb.yml`).
2. *(Optional alternative)*: If root `build-kb.py` still has the old version and `.github/scripts/build-kb.py` was where you were pasting the new one, update root `build-kb.py` first before deleting `.github/scripts/build-kb.py`.

### Step 2: How to Remove `.github/scripts/` on GitHub Mobile
1. In your screenshot on `.github/scripts/build-kb.py`, tap the **`...` (three dots)** button on the right side of the **`Code | Blame`** row.
2. Tap **`Delete file`**.
3. Tap **`Commit changes...`** → **`Commit changes`** (on `main`).
4. Go back to `ai-kb / .github / scripts`—if any other file is still inside `scripts/` (e.g., an old `distill.py` or `semantic.py`), repeat **Delete file** for each file inside `scripts/`.
5. As soon as the **last file** inside `.github/scripts/` is deleted, GitHub **automatically removes `.github/scripts/`**, leaving `.github/workflows/` intact.

## User

Don't you see these files and their existing paths in your URLs? Why did you make me create a new script path and paste 3 files in the first place?

## Model

You're right to call that out. That was my mistake, not a gap in your URLs—and I shouldn't have forced you to create `.github/scripts/` or re-paste files whose architectures were already visible in `p28`–`p31`.

Here is the honest breakdown of what happened:

1. **Why I told you to use `.github/scripts/` (my mistake):**
   * In `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 7/14] (`miscellaneous-p30.md`), your workflow used `python .github/scripts/build-kb.py`.
   * Later in [Parts 12/14–14/14] (`miscellaneous-p35.md`–`p37.md`), the commands switched to repo root (`python distill.py`, `python build-kb.py`).
   * Instead of matching [Part 14/14]'s root paths or asking which layout you were currently running, I defaulted to `.github/scripts/` in Turn 3—which caused you to put `build-kb.py` into `.github/scripts/` and then have to remove `.github/scripts/`.

2. **Why you ended up pasting `build-kb.py`, `Untitled.gs`, and `build-kb.yml` (my fault in Turn 3):**
   * Even though `miscellaneous-p34.md` failed to fetch and the code blocks inside `p31`, `p33`, and `p35`–`p37` were corrupted by `cleanTextArtifacts_()`, **your real architectures were already clearly readable in `p28`–`p31`**:
     * `p28`–`p30` clearly showed `packs.json` as an input config, `COLD_DIR`, `SUBJECT_ALIASES`, the `20`-URL Topic Index split, and `_site/` Pages staging.
     * `p30`–`p31` clearly showed your real `Untitled.gs` contract (`CALLBACK_SECRET`, `mdText`, `assets`, `collectCandidateFiles_`, `saveSyncStatePatch_`, `drainAllKb`).
   * In Turn 3, I repeated the same mistake you caught in `p30`: I generated simplified versions instead of preserving your exact `p28`–`p31` architecture—which is why pasting your live files caught `packs.json` getting overwritten, `COLD_DIR`/`_site/` getting dropped, and `WEB_APP_URL`/`turns` breaking `render.py`.

3. **The only file that genuinely wasn't in `p21`–`p37` was `render.py`:**
   * Only surgical snippets of `render.py` appeared in `p31`–`p32` (the full file was in pre-`p21` packs), and your `10:56AM` `build-kb.py` / root `build-kb.yml` also included `distilled/` edits made after `p30`–`p32`.

All of the final files you now have (`render.py`, `Untitled.gs`, root `distill.py`, root `semantic.py`, root `build-kb.py`, and `.github/workflows/build-kb.yml`) are reconciled against your actual live schemas and paths. Once `.github/scripts/` is removed and `distill.py`, `semantic.py`, `build-kb.py`, `core/Mentor Profile.md`, and `.github/workflows/build-kb.yml` are committed in `ai-kb`, we're clean to run.

## User

Give me the new completly updated files as name one by one: 1. Distilled.py

## Model

**Exact filename (at repo root):** `distill.py` *(lowercase `distill.py`, matching `.github/workflows/build-kb.yml`)*.

This final `distill.py` includes three important fixes over the earlier draft:
* **True chronological sorting on GitHub Actions:** Reads `**Updated:** YYYY-MM-DD` from chat headers and falls back to `git log` commit timestamps (since `actions/checkout` resets filesystem `mtime` to build time).
* **No filename collisions:** Preserves nested subfolder paths under `distilled/<subject>/...` and includes `<!-- source-path: ... -->` + `**Updated:**` so `build-kb.py` matches every distilled card cleanly.
* **Smart cascade skipping:** Caches `404` / repeatedly rate-limited models within a run so remaining 5-chat batches step straight to working models without stalling.

### File 1 of 5: `distill.py`

```python
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
TRACKER_DIR = Path("tracker")
CORE_DIR = Path("core")
JOURNAL_PATH = TRACKER_DIR / "journal.json"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

# Pacing designed for 70-80 chats/day within Free Tier RPM/RPD limits
PACK_MAX_CHATS = 5
PACK_MAX_CHARS = 55_000
MAX_PER_CHAT_CHARS = 14_000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", os.environ.get("MAX_DISTILL_PER_RUN", "16")))
RPM_SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "13.0"))

DEFAULT_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
]

PRELIMS_TARGET = date(2027, 8, 15)
MAINS_TARGET = date(2027, 9, 20)

TRACK_RE = re.compile(
    r"\[TRACK\s*\|\s*Subject:\s*([^|\]]+)\|\s*Topic:\s*([^|\]]+)\|\s*Platform:\s*([^|\]]+)\|\s*Error:\s*([^|\]]+)\|\s*Action:\s*([^\]]+)\]",
    re.IGNORECASE,
)
UPDATED_RE = re.compile(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?")

def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def strip_fence(s: str) -> str:
    fence = "`" * 3
    s = s.strip()
    s = re.sub(rf"^{fence}(?:json)?\s*\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(rf"\n?{fence}\s*$", "", s)
    return s.strip()

def trim_chat_text(text: str, limit: int = MAX_PER_CHAT_CHARS) -> str:
    if len(text) <= limit:
        return text
    head = int(limit * 0.55)
    tail = limit - head - 80
    return (
        text[:head].rstrip()
        + "\n\n[... middle turns trimmed for distillation budget ...]\n\n"
        + text[-tail:].lstrip()
    )

def get_git_commit_timestamps() -> dict[str, tuple[float, str]]:
    """Map repo-relative file path -> (unix_ts, YYYY-MM-DD) from git log."""
    result: dict[str, tuple[float, str]] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", "--name-only", "--format=__TS__:%ct:%cs", "--", "chats/"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_ts = 0.0
        cur_date = ""
        for raw_ln in out.splitlines():
            ln = raw_ln.strip()
            if not ln:
                continue
            if ln.startswith("__TS__:"):
                parts = ln.split(":")
                if len(parts) >= 3:
                    try:
                        cur_ts = float(parts[1])
                        cur_date = parts[2]
                    except ValueError:
                        pass
            elif ln not in result and cur_date:
                result[ln] = (cur_ts, cur_date)
    except Exception:
        pass
    return result

def resolve_timestamp_and_date(text: str, rel_path: str, p: Path, git_dates: dict[str, tuple[float, str]]) -> tuple[float, str]:
    m = UPDATED_RE.search(text[:2000])
    if m:
        d_str = m.group(1)
        hm = m.group(2) or "00:00"
        try:
            dt = datetime.strptime(f"{d_str} {hm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
            return dt.timestamp(), d_str
        except ValueError:
            pass
    if rel_path in git_dates:
        return git_dates[rel_path]
    st_m = p.stat().st_mtime
    return st_m, datetime.fromtimestamp(st_m, tz=timezone.utc).strftime("%Y-%m-%d")

def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower() or "miscellaneous"

def infer_subject(rel_path: str) -> str:
    parts = Path(rel_path).parts
    if len(parts) >= 3 and parts[0] == "chats":
        return sanitize_slug(parts[1])
    return "miscellaneous"

def discover_chat_files() -> list[dict]:
    if not CHATS_DIR.exists():
        return []
    git_dates = get_git_commit_timestamps()
    out = []
    for p in sorted(CHATS_DIR.rglob("*")):
        if not p.is_file():
            continue
        if p.name.lower() == "readme.md" or p.name.startswith("."):
            continue
        if p.suffix.lower() not in {".md", ".txt"}:
            continue
        rel = p.relative_to(Path(".")).as_posix()
        txt = read_text_safe(p).strip()
        if len(txt) < 40:
            continue
        ts, d_str = resolve_timestamp_and_date(txt, rel, p, git_dates)
        out.append({
            "rel_path": rel,
            "path": p,
            "subject": infer_subject(rel),
            "title": p.stem,
            "mtime": ts,
            "date": d_str,
            "text": txt,
            "sha1": sha1_text(txt),
        })
    return out

def parse_explicit_tracks(text: str) -> list[dict]:
    hits = []
    for m in TRACK_RE.finditer(text):
        hits.append({
            "subject": m.group(1).strip(),
            "topic": m.group(2).strip(),
            "platform": m.group(3).strip(),
            "error": m.group(4).strip(),
            "action": m.group(5).strip(),
        })
    return hits

def extractive_fallback(item: dict) -> dict:
    text = item["text"]
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith(">")]
    bullets = []
    for ln in lines:
        if ln.startswith(("#", "-", "*", "1.", "2.", "3.")) and len(ln) > 12:
            cleaned = ln.lstrip("#*-0123456789. ").strip()[:220]
            if cleaned.lower() not in {"user", "model", "system instructions"}:
                bullets.append(cleaned)
        if len(bullets) >= 6:
            break
    if not bullets:
        bullets = [ln[:220] for ln in lines[:4]]

    summary = " ".join(bullets[:2])[:420]
    if not summary:
        summary = text[:320].replace("\n", " ")

    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", item["title"] + " " + summary)
    stop = {
        "this", "that", "with", "from", "have", "what", "when", "where", "which",
        "your", "model", "user", "into", "about", "there", "these", "would", "could",
    }
    concepts = []
    for w in words:
        wl = w.lower()
        if wl not in stop and wl not in concepts:
            concepts.append(wl)
        if len(concepts) >= 8:
            break

    return {
        "rel_path": item["rel_path"],
        "summary": summary,
        "key_facts": bullets[:5],
        "concepts": concepts,
        "mistakes": parse_explicit_tracks(text),
        "mocks": [],
        "model": "extractive",
    }

def call_gemini_pack(
    pack_items: list[dict],
    models: list[str],
    api_key: str,
    disabled_models: set[str],
    rate_limited_counts: Counter,
) -> tuple[list[dict] | None, str]:
    payload_blocks = []
    for idx, it in enumerate(pack_items, 1):
        trimmed = trim_chat_text(it["text"])
        payload_blocks.append(
            f"=== CHAT {idx} ===\n"
            f"rel_path: {it['rel_path']}\n"
            f"subject: {it['subject']}\n"
            f"title: {it['title']}\n"
            f"date: {it['date']}\n"
            f"content:\n{trimmed}\n"
        )

    prompt = (
        "You are distilling study & engineering chats for an SBI PO 2027 aspirant and developer.\n"
        "Return a valid JSON object with a top-level key 'items' containing one object per chat.\n"
        "Schema per item:\n"
        "{\n"
        '  "rel_path": "exact rel_path provided",\n'
        '  "summary": "2-4 dense sentences capturing core goal, method, formulas/architecture, and conclusion",\n'
        '  "key_facts": ["3 to 6 crisp, actionable bullets or formulas or code decisions"],\n'
        '  "concepts": ["5 to 10 normalized lowercase topic tags/keywords for semantic linking"],\n'
        '  "mistakes": [{"subject": "", "topic": "", "platform": "", "error": "", "action": ""}],\n'
        '  "mocks": [{"platform": "", "exam": "", "score": "", "percentile": "", "weakest_area": ""}]\n'
        "}\n"
        "Preserve any explicit [TRACK | ...] items accurately inside 'mistakes'. Do not omit any chat.\n\n"
        + "\n".join(payload_blocks)
    )

    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }).encode("utf-8")

    for model in models:
        if model in disabled_models:
            continue
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            cand = raw["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(strip_fence(cand))
            items = parsed.get("items", parsed if isinstance(parsed, list) else [])
            if isinstance(items, list) and items:
                return items, model
        except urllib.error.HTTPError as e:
            err_txt = e.read().decode("utf-8", errors="ignore")[:240]
            print(f"[WARN] Model {model} HTTP {e.code}: {err_txt}")
            if e.code == 404:
                disabled_models.add(model)
                continue
            if e.code == 429:
                rate_limited_counts[model] += 1
                if rate_limited_counts[model] >= 2:
                    disabled_models.add(model)
                continue
            if e.code in (400, 500, 503):
                continue
            break
        except Exception as e:
            print(f"[WARN] Model {model} failed: {e}")
            continue

    return None, "extractive"

def load_journal() -> dict:
    if JOURNAL_PATH.exists():
        try:
            data = json.loads(read_text_safe(JOURNAL_PATH))
            if isinstance(data, dict):
                data.setdefault("chats", {})
                return data
        except Exception:
            pass
    return {"version": 2, "updated_at": "", "chats": {}}

def compute_distilled_path(item: dict) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        return DISTILLED_DIR / "miscellaneous" / f"{rel_under_chats.stem}.md"
    sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
    return DISTILLED_DIR / item["subject"] / sub_rel

def write_distilled_card(item: dict, rec: dict) -> str:
    subj = item["subject"]
    out_file = compute_distilled_path(item)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    rel_dist = out_file.relative_to(Path(".")).as_posix()
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"

    lines = [
        f"<!-- source-path: {item['rel_path']} -->",
        "",
        f"# {item['title']} (Distilled)",
        "",
        f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Engine:** `{rec.get('model', 'extractive')}`",
        f"- **Source:** `{item['rel_path']}` ([raw]({src_url}))",
        f"- **Concepts:** {', '.join(rec.get('concepts', [])) or 'general'}",
        "",
        "## Summary",
        rec.get("summary", "").strip(),
        "",
        "## Key Takeaways & Formulas",
    ]
    for kf in rec.get("key_facts", []):
        lines.append(f"- {kf}")

    mistakes = rec.get("mistakes", [])
    if mistakes:
        lines.extend(["", "## Mistakes & Drills"])
        for m in mistakes:
            lines.append(
                f"- **{m.get('subject', subj)} / {m.get('topic', 'General')}** "
                f"({m.get('platform', 'Self')} — {m.get('error', 'Review')}): {m.get('action', '')}"
            )

    mocks = rec.get("mocks", [])
    if mocks:
        lines.extend(["", "## Mock Snapshot"])
        for mk in mocks:
            lines.append(
                f"- **{mk.get('platform', 'Mock')}** ({mk.get('exam', 'SBI PO')}): "
                f"Score `{mk.get('score', '-')}` | Percentile `{mk.get('percentile', '-')}` | "
                f"Focus: {mk.get('weakest_area', '-')}"
            )

    lines.append("")
    out_file.write_text("\n".join(lines), encoding="utf-8")
    return rel_dist

def rebuild_core_trackers(journal: dict) -> None:
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    chats = journal.get("chats", {})

    all_mistakes = []
    all_mocks = []
    topic_counts = Counter()
    error_counts = Counter()

    for rel, rec in chats.items():
        for m in rec.get("mistakes", []):
            subj = (m.get("subject") or rec.get("subject") or "General").strip()
            topic = (m.get("topic") or "General").strip()
            err = (m.get("error") or "Review").strip()
            plat = (m.get("platform") or "Self").strip()
            act = (m.get("action") or "").strip()
            entry = {
                "date": rec.get("date", ""),
                "subject": subj,
                "topic": topic,
                "platform": plat,
                "error": err,
                "action": act,
                "source": rel,
            }
            all_mistakes.append(entry)
            topic_counts[(subj, topic)] += 1
            error_counts[err] += 1

        for mk in rec.get("mocks", []):
            all_mocks.append({
                "date": rec.get("date", ""),
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
                "source": rel,
            })

    # 1. Weak Areas & Mistake Radar.md
    radar = [
        "# Weak Areas & Mistake Radar",
        "",
        f"> Auto-generated on `{date.today().isoformat()}` | Tracked Mistakes: **{len(all_mistakes)}**",
        "",
        "## Top Recurring Weak Topics",
    ]
    if topic_counts:
        for (subj, topic), cnt in topic_counts.most_common(15):
            radar.append(f"- **{subj} → {topic}** ({cnt}x)")
    else:
        radar.append("- No `[TRACK | ...]` or mock errors logged yet.")

    radar.extend(["", "## Error Type Breakdown"])
    if error_counts:
        for err, cnt in error_counts.most_common(10):
            radar.append(f"- **{err}:** {cnt}")
    else:
        radar.append("- Pending first tracked session.")

    radar.extend(["", "## Recent Mistake Log & Action Drills"])
    for e in sorted(all_mistakes, key=lambda x: x["date"], reverse=True)[:30]:
        radar.append(
            f"- `{e['date']}` **{e['subject']} / {e['topic']}** "
            f"[{e['platform']} · {e['error']}]: {e['action']}"
        )
    (CORE_DIR / "Weak Areas & Mistake Radar.md").write_text("\n".join(radar) + "\n", encoding="utf-8")

    # 2. Mock Scoreboard.md
    sb = [
        "# Mock Scoreboard (SBI PO 2027)",
        "",
        f"> Updated `{date.today().isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
        "",
        "| Date | Platform | Exam | Score | Percentile | Weakest Area |",
        "|---|---|---|---|---|---|",
    ]
    if all_mocks:
        for mk in sorted(all_mocks, key=lambda x: x["date"], reverse=True)[:40]:
            sb.append(
                f"| {mk['date']} | {mk['platform']} | {mk['exam']} | "
                f"{mk['score']} | {mk['percentile']} | {mk['weakest_area']} |"
            )
    else:
        sb.append("| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |")
    (CORE_DIR / "Mock Scoreboard.md").write_text("\n".join(sb) + "\n", encoding="utf-8")

    # 3. Preparation Timeline.md
    today = date.today()
    days_prelims = (PRELIMS_TARGET - today).days
    days_mains = (MAINS_TARGET - today).days
    phase = (
        "Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI"
        if days_prelims > 180
        else ("Phase 2: Speed Drills & Sectional Mocks" if days_prelims > 60 else "Phase 3: Full-Length Prelims Sprint & Mistake Pruning")
    )
    tl = [
        "# SBI PO 2027 Preparation Timeline",
        "",
        f"- **Current Date:** {today.isoformat()}",
        f"- **Days to Prelims (~Aug 2027):** **{days_prelims} days**",
        f"- **Days to Mains (~Sep 2027):** **{days_mains} days**",
        f"- **Active Phase:** {phase}",
        f"- **Total Distilled Chats:** {len(chats)}",
        "",
        "## Weekly Focus Priorities",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
        "- Review top 3 recurring items in `core/Weak Areas & Mistake Radar.md` before every weekend mock.",
    ]
    (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl) + "\n", encoding="utf-8")

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_MODELS

    journal = load_journal()
    chats_map = journal["chats"]
    discovered = discover_chat_files()
    discovered_paths = {d["rel_path"] for d in discovered}

    # Prune deleted chats from journal & distilled/
    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_dist = chats_map[old_rel].get("distilled_path")
            if old_dist and Path(old_dist).exists():
                Path(old_dist).unlink()
            del chats_map[old_rel]

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        expected_dist = compute_distilled_path(item).as_posix()
        is_new_or_changed = (
            (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_dist)
            or (not Path(expected_dist).exists())
        )
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
            priority = 1 if is_new_or_changed else 0
            to_process.append((priority, item["mtime"], item))

    to_process.sort(key=lambda x: (x[0], x[1]), reverse=True)
    pending_items = [x[2] for x in to_process]

    # Build packed batches (<= 5 chats and <= 55KB per call)
    packs = []
    cur_pack = []
    cur_chars = 0
    for it in pending_items:
        sz = min(len(it["text"]), MAX_PER_CHAT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_CHATS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(it)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)

    api_calls = 0
    processed_count = 0
    disabled_models: set[str] = set()
    rate_limited_counts: Counter = Counter()

    for pack in packs:
        llm_results = None
        used_model = "extractive"
        available_models = [m for m in models if m not in disabled_models]

        if api_key and available_models and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, models, api_key, disabled_models, rate_limited_counts
            )
            api_calls += 1

        by_path = {}
        by_title = {}
        if llm_results:
            for r in llm_results:
                rp = str(r.get("rel_path", "")).strip()
                if rp:
                    by_path[rp] = r
                    by_title[Path(rp).stem.lower()] = r

        for item in pack:
            r = by_path.get(item["rel_path"]) or by_title.get(item["title"].lower())
            if r:
                explicit = parse_explicit_tracks(item["text"])
                existing_mistakes = r.get("mistakes") or []
                seen_keys = {
                    (str(m.get("topic", "")).lower(), str(m.get("error", "")).lower())
                    for m in existing_mistakes
                }
                for ex in explicit:
                    if (ex["topic"].lower(), ex["error"].lower()) not in seen_keys:
                        existing_mistakes.append(ex)

                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": used_model,
                    "summary": str(r.get("summary", "")).strip(),
                    "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()],
                    "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()],
                    "mistakes": existing_mistakes,
                    "mocks": r.get("mocks") or [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                fb = extractive_fallback(item)
                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            old_dist = (chats_map.get(item["rel_path"]) or {}).get("distilled_path")
            new_dist = write_distilled_card(item, rec)
            if old_dist and old_dist != new_dist and Path(old_dist).exists():
                Path(old_dist).unlink()

            rec["distilled_path"] = new_dist
            chats_map[item["rel_path"]] = rec
            processed_count += 1

    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
        f"distill.py complete: discovered={len(discovered)}, processed={processed_count}, "
        f"api_calls={api_calls}, total_journal={len(chats_map)}"
    )

if __name__ == "__main__":
    main()
```

Say **`2`** (or **`Next`**) when you're ready for File 2: **`semantic.py`**.

## User

2

## Model

**Exact filename (at repo root):** `semantic.py`

This updated `semantic.py` is tuned for `gemini-embedding-001`'s `30,000 TPM` Free-Tier ceiling (`15`-doc batches with adaptive TPM pacing and partial-cache saving so an initial backfill never triggers `429` or loses progress), aligns `SUBJECT_ALIASES` with `build-kb.py`, and falls back deterministically to TF-IDF + tag similarity if `GEMINI_API_KEY` is unavailable.

### File 2 of 5: `semantic.py`

```python
import base64
import hashlib
import json
import math
import os
import re
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
KB_DIR = Path("kb")
CORE_DIR = Path("core")
TRACKER_DIR = Path("tracker")

JOURNAL_PATH = TRACKER_DIR / "journal.json"
EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
SYNTHESIS_PATH = CORE_DIR / "Semantic Synthesis.md"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 768
EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "15"))
MAX_EMBED_TEXT_CHARS = 1800  # ~450 tokens max -> <= 6,750 tokens/batch (safe for 30K TPM)
DUPLICATE_THRESHOLD = 0.90

DEFAULT_SYNTH_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
]

SUBJECT_ALIASES = {
    "distilled": "distilled",
    "maths": "maths",
    "math": "maths",
    "quant": "maths",
    "quantitative-aptitude": "maths",
    "reasoning": "reasoning",
    "logical-reasoning": "reasoning",
    "english": "english",
    "general-awareness": "general-awareness",
    "ga": "general-awareness",
    "banking-ga": "general-awareness",
    "gk": "general-awareness",
    "books": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}

STOPWORDS = {
    "this", "that", "with", "from", "have", "what", "when", "where", "which",
    "your", "will", "into", "about", "there", "these", "those", "their", "then",
    "than", "some", "such", "also", "only", "more", "most", "very", "just",
    "like", "been", "were", "they", "them", "here", "each", "file", "part",
    "chat", "distilled", "summary", "takeaways", "model", "user", "using",
}

def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower() or "miscellaneous"

def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)

def encode_f16_b64(vec: list[float]) -> str:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    unit = [max(-65500.0, min(65500.0, float(v) / norm)) for v in vec]
    raw = struct.pack(f"<{len(unit)}e", *unit)
    return base64.b64encode(raw).decode("ascii")

def decode_f16_b64(b64: str) -> list[float]:
    raw = base64.b64decode(b64.encode("ascii"))
    n = len(raw) // 2
    return list(struct.unpack(f"<{n}e", raw))

def cosine_dense(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if (na > 0 and nb > 0) else 0.0

def tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
    return [t for t in tokens if t not in STOPWORDS]

def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem

def collect_documents(journal: dict) -> list[dict]:
    docs = []
    chats_journal = journal.get("chats", {})

    # 1. Distilled chats (primary semantic units for chats/)
    seen_chat_sources = set()
    for chat_rel, rec in chats_journal.items():
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        concepts = rec.get("concepts") or []
        facts = " | ".join(rec.get("key_facts") or [])
        mistakes = " ".join(
            f"{m.get('subject', '')} {m.get('topic', '')} {m.get('error', '')} {m.get('action', '')}"
            for m in (rec.get("mistakes") or [])
        )
        embed_text = (
            f"Subject: {subj}\n"
            f"Title: {rec.get('title', '')}\n"
            f"Concepts: {', '.join(concepts)}\n"
            f"Summary: {rec.get('summary', '')}\n"
            f"Facts: {facts}\n"
            f"Mistakes: {mistakes}"
        )[:MAX_EMBED_TEXT_CHARS]

        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "subject": subj,
            "title": rec.get("title", Path(chat_rel).stem),
            "date": rec.get("date", ""),
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted({str(c).strip().lower() for c in concepts if str(c).strip()}),
            "summary": rec.get("summary", ""),
            "embed_text": embed_text,
            "sha1": sha1_text(embed_text),
            "stem_norm": normalize_stem(chat_rel),
        })

    # 2. Any un-distilled raw chat files (fallback)
    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if rel in seen_chat_sources:
                continue
            txt = read_text_safe(p).strip()
            if len(txt) < 40:
                continue
            txt_head = txt[:MAX_EMBED_TEXT_CHARS]
            parts = p.relative_to(CHATS_DIR).parts
            subj = canonical_subject(parts[0]) if len(parts) >= 2 else "miscellaneous"
            docs.append({
                "doc_id": rel,
                "doc_type": "chat",
                "subject": subj,
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(p.stem)[:6],
                "summary": txt_head[:260].replace("\n", " "),
                "embed_text": f"Title: {p.stem}\nSubject: {subj}\n{txt_head}"[:MAX_EMBED_TEXT_CHARS],
                "sha1": sha1_text(txt_head),
                "stem_norm": normalize_stem(rel),
            })

    # 3. Core docs (excluding Semantic Synthesis itself to avoid self-feedback loop)
    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if p.name == SYNTHESIS_PATH.name:
                continue
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            embed_text = f"Core Document: {p.stem}\n{txt}"[:MAX_EMBED_TEXT_CHARS]
            docs.append({
                "doc_id": rel,
                "doc_type": "core",
                "subject": "core",
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(p.stem)[:6],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": embed_text,
                "sha1": sha1_text(embed_text),
                "stem_norm": normalize_stem(rel),
            })

    # 4. KB compendiums
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            headings = [ln.strip() for ln in txt.splitlines() if ln.strip().startswith("#")][:40]
            head_block = "\n".join(headings) if headings else txt[:1200]
            embed_text = f"Reference Book: {p.stem}\nOutline:\n{head_block}\n{txt[:700]}"[:MAX_EMBED_TEXT_CHARS]
            docs.append({
                "doc_id": rel,
                "doc_type": "kb",
                "subject": "general-awareness",
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(p.stem + " " + head_block)[:8],
                "summary": head_block[:260].replace("\n", " "),
                "embed_text": embed_text,
                "sha1": sha1_text(embed_text),
                "stem_norm": normalize_stem(rel),
            })

    return docs

def load_embeddings_cache() -> dict:
    if EMBEDDINGS_PATH.exists():
        try:
            data = json.loads(read_text_safe(EMBEDDINGS_PATH))
            if isinstance(data, dict):
                data.setdefault("items", {})
                return data
        except Exception:
            pass
    return {"model": EMBED_MODEL, "dims": EMBED_DIMS, "items": {}}

def batch_embed_gemini(texts: list[str], api_key: str) -> list[list[float]]:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{EMBED_MODEL}:batchEmbedContents?key={urllib.parse.quote(api_key)}"
    )
    requests_payload = [
        {
            "model": f"models/{EMBED_MODEL}",
            "content": {"parts": [{"text": t}]},
            "taskType": "SEMANTIC_SIMILARITY",
            "outputDimensionality": EMBED_DIMS,
        }
        for t in texts
    ]
    body = json.dumps({"requests": requests_payload}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    embs = raw.get("embeddings", [])
    return [e.get("values", []) for e in embs]

def refresh_embeddings(docs: list[dict], cache: dict, api_key: str) -> tuple[dict[str, list[float]], int]:
    items = cache.get("items", {})
    active_ids = {d["doc_id"] for d in docs}
    for k in list(items.keys()):
        if k not in active_ids:
            del items[k]

    need_api = []
    for d in docs:
        prev = items.get(d["doc_id"])
        if not prev or prev.get("sha1") != d["sha1"] or not prev.get("vec_f16"):
            need_api.append(d)

    # Newest dated chats embedded first if initial backfill exceeds batch cap
    need_api.sort(key=lambda d: (d["date"], d["doc_id"]), reverse=True)

    api_batches = 0
    if api_key and need_api:
        for i in range(0, len(need_api), EMBED_BATCH_SIZE):
            if api_batches >= MAX_EMBED_BATCHES:
                break
            batch = need_api[i : i + EMBED_BATCH_SIZE]
            if api_batches > 0:
                time.sleep(EMBED_SLEEP_SEC)

            for attempt in range(2):
                try:
                    vecs = batch_embed_gemini([b["embed_text"] for b in batch], api_key)
                    api_batches += 1
                    if len(vecs) == len(batch):
                        for doc, vec in zip(batch, vecs):
                            if vec:
                                items[doc["doc_id"]] = {
                                    "sha1": doc["sha1"],
                                    "vec_f16": encode_f16_b64(vec),
                                }
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")[:200]
                    print(f"[WARN] Embedding API HTTP {e.code}: {err_txt}")
                    if e.code == 429 and attempt == 0:
                        time.sleep(30.0)
                        continue
                    need_api = []  # Stop further batches cleanly on quota/fatal errors
                    break
                except Exception as e:
                    print(f"[WARN] Embedding API failed: {e}")
                    need_api = []
                    break

    dense_vecs = {}
    for d in docs:
        rec = items.get(d["doc_id"])
        if rec and rec.get("sha1") == d["sha1"] and rec.get("vec_f16"):
            try:
                dense_vecs[d["doc_id"]] = decode_f16_b64(rec["vec_f16"])
            except Exception:
                pass

    cache["model"] = EMBED_MODEL
    cache["dims"] = EMBED_DIMS
    cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cache["items"] = items
    return dense_vecs, api_batches

def build_tfidf_vectors(docs: list[dict]) -> dict[str, dict[str, float]]:
    n_docs = max(1, len(docs))
    doc_tokens = {}
    df: Counter = Counter()
    for d in docs:
        toks = tokenize(d["embed_text"] + " " + " ".join(d["concepts"] * 2))
        tf = Counter(toks)
        doc_tokens[d["doc_id"]] = tf
        for term in tf:
            df[term] += 1

    vecs = {}
    for d in docs:
        tf = doc_tokens[d["doc_id"]]
        total = sum(tf.values()) or 1
        w = {}
        for term, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
            w[term] = (cnt / total) * idf
        norm = math.sqrt(sum(v * v for v in w.values())) or 1.0
        vecs[d["doc_id"]] = {t: val / norm for t, val in w.items()}
    return vecs

def cosine_sparse(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        a, b = b, a
    return sum(val * b.get(k, 0.0) for k, val in a.items())

def jaccard_concepts(a: list[str], b: list[str]) -> float:
    sa, sb = set(a), set(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)

def pair_similarity(d1: dict, d2: dict, dense_vecs: dict, tfidf_vecs: dict) -> tuple[float, list[str], str]:
    id1, id2 = d1["doc_id"], d2["doc_id"]
    tf_sim = cosine_sparse(tfidf_vecs.get(id1, {}), tfidf_vecs.get(id2, {}))
    tag_sim = jaccard_concepts(d1["concepts"], d2["concepts"])
    shared = sorted(set(d1["concepts"]) & set(d2["concepts"]))

    v1, v2 = dense_vecs.get(id1), dense_vecs.get(id2)
    if v1 and v2:
        gem_sim = max(0.0, cosine_dense(v1, v2))
        score = min(1.0, 0.80 * gem_sim + 0.12 * tf_sim + 0.08 * tag_sim)
        return round(score, 4), shared, "gemini+hybrid"
    score = min(1.0, 0.85 * tf_sim + 0.15 * tag_sim)
    return round(score, 4), shared, "tfidf"

def cluster_documents(docs: list[dict], dense_vecs: dict, tfidf_vecs: dict) -> list[dict]:
    candidates = sorted(docs, key=lambda d: (d["doc_type"] != "chat", d["date"], d["doc_id"]), reverse=True)
    clusters = []
    max_cluster_size = 12
    mostly_dense = bool(docs) and (len(dense_vecs) >= len(docs) * 0.7)
    sim_threshold = 0.72 if mostly_dense else 0.24

    for d in candidates:
        best_idx = -1
        best_sim = 0.0
        for idx, cl in enumerate(clusters):
            if len(cl["members"]) >= max_cluster_size:
                continue
            anchor = cl["anchor"]
            sim, _, _ = pair_similarity(d, anchor, dense_vecs, tfidf_vecs)
            if len(cl["members"]) > 1:
                sims = [pair_similarity(d, m, dense_vecs, tfidf_vecs)[0] for m in cl["members"][:3]]
                sim = sum(sims) / len(sims)
            if sim >= sim_threshold and sim > best_sim:
                best_sim = sim
                best_idx = idx

        if best_idx >= 0:
            clusters[best_idx]["members"].append(d)
        else:
            clusters.append({"anchor": d, "members": [d]})

    final_clusters = []
    singletons = []
    for cl in clusters:
        if len(cl["members"]) >= 2:
            final_clusters.append(cl["members"])
        else:
            singletons.extend(cl["members"])

    if singletons:
        by_subj = defaultdict(list)
        for s in singletons:
            by_subj[s["subject"]].append(s)
        for members in by_subj.values():
            for i in range(0, len(members), max_cluster_size):
                final_clusters.append(members[i : i + max_cluster_size])

    labeled = []
    used_slugs = set()
    for idx, members in enumerate(final_clusters, 1):
        concept_counts: Counter = Counter()
        subjects: Counter = Counter()
        for m in members:
            subjects[m["subject"]] += 1
            for c in m["concepts"]:
                concept_counts[c] += 1

        top_terms = [w for w, _ in concept_counts.most_common(3)]
        if not top_terms:
            top_terms = tokenize(members[0]["title"])[:3] or [members[0]["subject"]]
        label = " / ".join(t.replace("-", " ").title() for t in top_terms)
        base_slug = re.sub(r"[^a-z0-9]+", "-", "-".join(top_terms).lower()).strip("-") or f"cluster-{idx}"
        slug = base_slug
        n = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{n}"
            n += 1
        used_slugs.add(slug)

        labeled.append({
            "cluster_id": f"c{idx:03d}",
            "slug": slug,
            "label": label,
            "subjects": sorted(subjects.keys()),
            "concepts": [w for w, _ in concept_counts.most_common(8)],
            "doc_ids": [m["doc_id"] for m in members],
            "size": len(members),
        })

    labeled.sort(key=lambda c: c["size"], reverse=True)
    return labeled

def synthesize_clusters(clusters: list[dict], doc_map: dict, api_key: str) -> str:
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = [c for c in clusters if c["size"] >= 2][:4]
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_SYNTH_MODELS

    if not active:
        return (
            "# Cross-URL Semantic Synthesis\n\n"
            f"> Updated `{now_str}` — Waiting for 2+ semantically connected chats to form active clusters.\n"
        )

    if enabled and api_key:
        blocks = []
        for cl in active:
            member_notes = []
            for did in cl["doc_ids"][:8]:
                d = doc_map[did]
                member_notes.append(f"- [{d['subject']}] {d['title']}: {d['summary'][:240]}")
            blocks.append(
                f"CLUSTER: {cl['label']} (slug: {cl['slug']}, subjects: {', '.join(cl['subjects'])})\n"
                + "\n".join(member_notes)
            )

        prompt = (
            "You are synthesizing cross-chat patterns for an SBI PO 2027 aspirant and builder.\n"
            "For each semantic cluster below, write concise cross-URL insights: "
            "(1) common thread uniting these chats across folders/dates, "
            "(2) recurring gaps/mistakes or technical decisions, and "
            "(3) one concrete next action.\n"
            "Format cleanly in Markdown with ## headings per cluster.\n\n"
            + "\n\n".join(blocks)
        )
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.25},
        }).encode("utf-8")

        for model in models:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            )
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=75) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                txt = (parts[0].get("text") or "").strip() if parts else ""
                if txt:
                    return (
                        "# Cross-URL Semantic Synthesis\n\n"
                        f"> Updated `{now_str}` | Engine: `{model}` | Clusters Synthesized: {len(active)}\n\n"
                        + txt
                        + "\n"
                    )
            except urllib.error.HTTPError as e:
                print(f"[WARN] Synthesis model {model} HTTP {e.code}")
                continue
            except Exception as e:
                print(f"[WARN] Synthesis model {model} failed: {e}")
                continue

    lines = [
        "# Cross-URL Semantic Synthesis",
        "",
        f"> Updated `{now_str}` | Deterministic Semantic Summary | Active Clusters: {len(active)}",
        "",
    ]
    for cl in active:
        lines.append(f"## {cl['label']}")
        lines.append(f"- **Cross-Folder Scope:** {', '.join(cl['subjects'])} ({cl['size']} linked docs)")
        lines.append(f"- **Core Concepts:** {', '.join(cl['concepts'][:6])}")
        for did in cl["doc_ids"][:5]:
            d = doc_map[did]
            lines.append(f"  - `{d['doc_id']}` — {d['summary'][:160]}")
        lines.append("")
    return "\n".join(lines)

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    journal = {"chats": {}}
    if JOURNAL_PATH.exists():
        try:
            journal = json.loads(read_text_safe(JOURNAL_PATH))
        except Exception:
            pass

    docs = collect_documents(journal)
    doc_map = {d["doc_id"]: d for d in docs}
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    emb_cache = load_embeddings_cache()
    dense_vecs, embed_batches = refresh_embeddings(docs, emb_cache, api_key)
    EMBEDDINGS_PATH.write_text(json.dumps(emb_cache, ensure_ascii=False), encoding="utf-8")

    tfidf_vecs = build_tfidf_vectors(docs)

    mostly_dense = bool(docs) and (len(dense_vecs) >= len(docs) * 0.7)
    min_threshold = 0.62 if mostly_dense else 0.18
    neighbors = {}
    duplicates = []
    seen_dup_pairs = set()

    for d1 in docs:
        scored = []
        same_stem_kept = 0
        for d2 in docs:
            if d1["doc_id"] == d2["doc_id"]:
                continue
            sim, shared, mode = pair_similarity(d1, d2, dense_vecs, tfidf_vecs)

            if sim >= DUPLICATE_THRESHOLD and d1["subject"] != d2["subject"]:
                pair_key = tuple(sorted([d1["doc_id"], d2["doc_id"]]))
                if pair_key not in seen_dup_pairs:
                    seen_dup_pairs.add(pair_key)
                    duplicates.append({
                        "a": d1["doc_id"],
                        "b": d2["doc_id"],
                        "score": sim,
                        "shared_concepts": shared[:5],
                    })

            if sim < min_threshold:
                continue

            is_same_stem = bool(
                d1["stem_norm"] and d1["stem_norm"] == d2["stem_norm"] and d1["subject"] == d2["subject"]
            )
            if is_same_stem and same_stem_kept >= 1:
                continue
            if is_same_stem:
                same_stem_kept += 1

            cross_bonus = 0.02 if d1["subject"] != d2["subject"] else 0.0
            scored.append((sim + cross_bonus, sim, d2, shared, mode))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_links = []
        for _, raw_sim, d2, shared, mode in scored[:5]:
            top_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "subject": d2["subject"],
                "title": d2["title"],
                "score": raw_sim,
                "shared_concepts": shared[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": mode,
            })
        neighbors[d1["doc_id"]] = top_links

    clusters = cluster_documents(docs, dense_vecs, tfidf_vecs)
    synth_md = synthesize_clusters(clusters, doc_map, api_key)
    SYNTHESIS_PATH.write_text(synth_md, encoding="utf-8")

    graph = {
        "version": 1,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "doc_count": len(docs),
        "gemini_embedded_count": len(dense_vecs),
        "embed_api_batches": embed_batches,
        "clusters": clusters,
        "duplicates": sorted(duplicates, key=lambda x: x["score"], reverse=True)[:30],
        "neighbors": neighbors,
        "docs": {
            d["doc_id"]: {
                "doc_type": d["doc_type"],
                "subject": d["subject"],
                "title": d["title"],
                "date": d["date"],
                "distilled_rel": d["distilled_rel"],
                "raw_url": d["raw_url"],
                "distilled_url": d["distilled_url"],
                "concepts": d["concepts"],
                "summary": d["summary"][:280],
            }
            for d in docs
        },
    }
    GRAPH_PATH.write_text(json.dumps(graph, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"semantic.py complete: docs={len(docs)}, gemini_vecs={len(dense_vecs)}, "
        f"embed_batches={embed_batches}, clusters={len(clusters)}, duplicates={len(duplicates)}"
    )

if __name__ == "__main__":
    main()
```

Say **`3`** (or **`Next`**) when you're ready for File 3: **`build-kb.py`**.

## User

3

## Model

**Exact filename (at repo root):** `build-kb.py`

This updated `build-kb.py` preserves 100% of your existing features (`packs.json` custom combos, `COLD_DIR`, `20`-part Topic Indexes, `SUBJECT_ALIASES`, `extract_toc_chapters`, `split_compendium_by_chapters`, fence-safe `split_plain_large_body`, `packs-list.txt`, `list-{subject}.txt`, `_ai_bundles/packs.html` + root `index.html`, and the `+` Mix Bar), and adds two key fixes on top of the previous draft:
* **`<!-- source-path: ... -->` space-safe matching:** Captures paths containing spaces (such as `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) and strips old `SEMANTIC_LINKS` blocks before packing `distilled/` summaries into `hot-recent.md`.
* **XSS/quote-safe copy buttons:** Replaces inline `JSON.stringify(...)` inside `onclick` attributes in Semantic Clusters & Search cards with index-based JS lookups so apostrophes or special characters in chat titles never break buttons.

### File 3 of 5: `build-kb.py`

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_SEMANTIC_PACK_BYTES = 32_000
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

FENCE = "`" * 3
SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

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

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default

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

def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.DOTALL)
    if not match:
        return {}, text
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
    return meta, text[match.end() :]

def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---\s*START OF FILE.*?---\s*\n+", "", text, flags=re.MULTILINE).strip()

def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())

def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return slug or "general"

def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize()
        for w in s.split()
    ) or "General"

def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)

def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")

def make_chapter_slug(num: int, title: str) -> str:
    body_slug = sanitize_slug(title)[:32].strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"

def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:25_000]
    raw = re.findall(
        r"\b(0?[1-9]|1\d|2[0-5])\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
        head,
    )
    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.split()).strip(" .:-")
        low = clean.lower()
        if len(clean) >= 6 and "answer:" not in low and "?" not in clean and " exam " not in low:
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []

def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 130:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None

    hits = []
    for num, ch_name in known_chapters:
        pat = rf"(?:^|\b)(?:0?{num}\.\s+)?{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?(?=\s|$)"
        if re.search(pat, cleaned, re.IGNORECASE):
            hits.append((num, f"{num}. {ch_name}", ch_name))
    return hits[0] if len(hits) == 1 else None

def find_chapter_markers(line: str, known_chapters: list[tuple[int, str]] | None = None) -> list[str]:
    cleaned = strip_md_noise(line)
    if not cleaned:
        return []
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return []

    numbered = re.findall(r"\b(\d{1,2}\.\s+[^()\n]{3,70}\(\d+\))", cleaned)
    if numbered:
        return [n.strip()[:90] for n in numbered]

    if known_chapters:
        m_known = match_known_chapter(line, known_chapters)
        if m_known:
            return [m_known[1]]

    m_h = re.match(r"^#{1,2}\s+(.+)$", line.strip())
    if m_h:
        txt = strip_md_noise(m_h.group(1))
        if txt and txt.lower() not in {"table of contents", "contents", "index", "user", "model"}:
            return [txt[:90]]

    return []

def split_utf8_safe(text: str, max_bytes: int) -> list[str]:
    raw = text.encode("utf-8")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        piece = raw[pos : pos + step].decode("utf-8", errors="ignore")
        consumed = utf8_len(piece)
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out

def split_plain_large_body(body: str, max_bytes: int, context_prefix: str = "") -> list[str]:
    if utf8_len(body) <= max_bytes and not context_prefix:
        return [body]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64)
    chunks: list[str] = []
    buf: list[str] = []
    buf_bytes = 0
    open_fence: str | None = None

    def flush(add_context: bool):
        nonlocal buf, buf_bytes
        if not buf:
            return
        text_out = "".join(buf).strip()
        if open_fence is not None:
            text_out += f"\n{FENCE}"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"{FENCE}{open_fence}\n"
            if prefix:
                buf.append(prefix)
                buf_bytes = utf8_len(prefix)

    for ln in body.splitlines(keepends=True):
        stripped = ln.strip()
        ln_bytes = utf8_len(ln)

        if ln_bytes > budget:
            if buf:
                flush(add_context=True)
            for piece in split_utf8_safe(ln, budget):
                ctx = (context_prefix + "\n\n") if (chunks and context_prefix) else ""
                if open_fence is not None:
                    ctx += f"{FENCE}{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += f"\n{FENCE}"
                chunks.append(chunk_text)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush(add_context=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        if stripped.startswith(FENCE):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        text_out = "".join(buf).strip()
        if text_out:
            chunks.append(text_out)

    return chunks or [body]

def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False

    for line in body.splitlines(keepends=True):
        if line.lstrip().startswith(FENCE):
            in_fence = not in_fence

        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc):
                if cur_lines:
                    sections.append(
                        {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
                    )
                cur_num, cur_title, cur_raw_name = ch_hit
                cur_lines = [line]
                continue

        cur_lines.append(line)

    if cur_lines:
        sections.append(
            {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
        )

    chunks: list[dict] = []
    for sec in sections:
        text = sec["text"]
        if not text:
            continue
        if utf8_len(text) <= max_bytes:
            chunks.append(sec)
            continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else ""
        for piece in split_plain_large_body(text, max_bytes, context_prefix=ctx):
            chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": piece})

    return chunks

def make_preview(text: str) -> str:
    clean_lines = [
        strip_md_noise(ln)
        for ln in text.splitlines()
        if ln.strip() and not ln.strip().startswith("## [Chapter Context:") and not ln.strip().startswith("<!--")
    ]
    joined = " ".join(ln for ln in clean_lines if ln)
    if len(joined) <= 200:
        return joined
    return f"{joined[:100]} ... {joined[-100:]}"

def extract_doc_info(
    path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None
) -> dict:
    h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
    title = h1_match.group(1).strip() if h1_match else (fallback_title or path.stem)

    updated_date = None
    upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if upd_match:
        try:
            updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date()
        except ValueError:
            updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE))
    prompts, sections = [], []

    if is_chat:
        raw_prompts = re.findall(
            r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
            text,
            re.DOTALL | re.MULTILINE,
        )
        for p in raw_prompts[:4]:
            compact = " ".join(p.split())
            if compact:
                prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE)
        skip = {"conclusion", "summary", "summary checklist before applying:"}
        sections = [h.strip()[:90] for h in h3s if h.strip().lower() not in skip][:8]
    else:
        seen = set()
        for line in text.splitlines():
            for ch in find_chapter_markers(line, known_chapters):
                if ch not in seen:
                    seen.add(ch)
                    sections.append(ch)
                    if len(sections) >= 12:
                        break
            if len(sections) >= 12:
                break

    return {
        "title": title,
        "updated_date": updated_date,
        "prompts": prompts,
        "sections": sections,
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }

def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str:
    label = f" {part_label}" if part_label else ""
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"

def aggregate_inter_urls(
    doc_ids: list[str], exclude_pack_url: str, graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        for nb in neighbors.get(did, []):
            nid = nb["doc_id"]
            if nid in doc_set:
                continue
            pack_candidates = doc_to_pack_urls.get(nid, [])
            dest_url = pack_candidates[0] if pack_candidates else (nb.get("target_url") or nb.get("raw_url"))
            if not dest_url or dest_url == exclude_pack_url:
                continue
            prev = agg.get(dest_url)
            if not prev or nb["score"] > prev["score"]:
                agg[dest_url] = {
                    "url": dest_url,
                    "subject": nb.get("subject", "general"),
                    "title": nb.get("title", nid),
                    "score": nb["score"],
                    "shared": nb.get("shared_concepts", [])[:3],
                    "is_pack": bool(pack_candidates),
                }
    return sorted(agg.values(), key=lambda x: x["score"], reverse=True)[:5]

def inject_links_into_distilled(graph: dict, doc_to_pack_urls: dict[str, list[str]]) -> None:
    neighbors = graph.get("neighbors", {})
    for doc_id, doc_meta in graph.get("docs", {}).items():
        dist_rel = doc_meta.get("distilled_rel")
        if not dist_rel or not dist_rel.startswith("distilled/"):
            continue
        p = Path(dist_rel)
        if not p.exists():
            continue

        raw = p.read_text(encoding="utf-8", errors="ignore")
        clean = re.sub(
            rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
            "\n",
            raw,
        ).rstrip()

        links = neighbors.get(doc_id, [])
        if not links:
            p.write_text(clean + "\n", encoding="utf-8")
            continue

        sec = [
            "",
            SEMANTIC_HEADER_START,
            "## 🔗 Semantically Related URLs (Inter-URL Links)",
        ]
        for ln in links[:5]:
            nid = ln["doc_id"]
            p_urls = doc_to_pack_urls.get(nid, [])
            target_url = ln.get("target_url") or ln.get("raw_url")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Full Pack]({p_urls[0]})" if p_urls else ""
            sec.append(
                f"- **[{ln['subject']}] {ln['title']}** (`sim={ln['score']:.2f}`{reason}) → "
                f"[Summary/Doc]({target_url}){pack_str}"
            )
        sec.append(SEMANTIC_HEADER_END)
        p.write_text(clean + "\n" + "\n".join(sec) + "\n", encoding="utf-8")

def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]:
    if not hot_core_items:
        (OUT_DIR / "hot-core.md").write_text(
            "# Tier 1: Core Knowledge\nNo core files configured yet.\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    priority_names = {
        "mentor profile": 0,
        "weak areas & mistake radar": 1,
        "mock scoreboard": 2,
        "semantic synthesis": 3,
        "preparation timeline": 4,
    }
    ordered = sorted(
        hot_core_items,
        key=lambda x: (priority_names.get(x.get("title", "").lower(), 50), x["path"].as_posix()),
    )

    chunks, current_blocks, current_size = [], [], 0
    for item in ordered:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        b_size = utf8_len(block)
        if current_blocks and (current_size + b_size > MAX_PART_BYTES - 500):
            chunks.append(current_blocks)
            current_blocks, current_size = [], 0
        current_blocks.append(block)
        current_size += b_size
    if current_blocks:
        chunks.append(current_blocks)

    urls: list[str] = []
    total = len(chunks)
    for idx, blocks in enumerate(chunks, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Tier 1: Core Knowledge (Part {idx}/{total})\n" if total > 1 else "# Tier 1: Core Knowledge\n"
        (OUT_DIR / fname).write_text(header + "".join(blocks), encoding="utf-8")
        urls.append(f"{RAW_BASE}/_ai_bundles/{fname}")
    return urls

def write_cold_chunks(
    group_name: str, items: list[dict], graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> tuple[list[dict], dict[str, list[str]]]:
    chunks, current_blocks, current_meta, current_size = [], [], [], 0
    for item in items:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        block_size = utf8_len(block)
        if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1500):
            chunks.append((current_blocks, current_meta))
            current_blocks, current_meta, current_size = [], [], 0
        current_blocks.append(block)
        current_meta.append(item)
        current_size += block_size
    if current_blocks:
        chunks.append((current_blocks, current_meta))

    written = []
    doc_cold_map: dict[str, list[str]] = {}
    for idx, (blocks, metas) in enumerate(chunks, start=1):
        suffix = f"-part{idx}" if len(chunks) > 1 else ""
        doc_ids = [m["path"].as_posix() for m in metas]
        cross_links = aggregate_inter_urls(doc_ids, "", graph, doc_to_pack_urls)
        link_lines = []
        if cross_links:
            link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
            for ln in cross_links:
                shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                link_lines.append(f"- [{ln['subject']}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}")
            link_lines.append("")

        content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "\n".join(link_lines) + "".join(blocks)
        short_hash = hashlib.md5(content.encode("utf-8")).hexdigest()[:8]
        filename = f"cold-{group_name}{suffix}.{short_hash}.md"
        (COLD_DIR / filename).write_text(content, encoding="utf-8")
        url = f"{RAW_BASE}/_ai_bundles/cold/{filename}"

        titles, prompts, sections, previews = [], [], [], []
        per_doc_details = []
        seen_rel = set()
        for m in metas:
            rel_str = m["path"].as_posix()
            doc_cold_map.setdefault(rel_str, [])
            if url not in doc_cold_map[rel_str]:
                doc_cold_map[rel_str].append(url)

            d = m["updated_date"].isoformat() if m.get("updated_date") else ""
            lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
            full_t = f"{lbl} ({d})" if d else lbl
            if full_t not in titles:
                titles.append(full_t)
            prompts.extend(m.get("prompts", []))
            sections.extend(m.get("sections", []))
            if m.get("preview"):
                previews.append(m["preview"])

            if rel_str not in seen_rel:
                seen_rel.add(rel_str)
                per_doc_details.append({
                    "title": full_t,
                    "prompts": m.get("prompts", [])[:2],
                    "sections": m.get("sections", [])[:4],
                })

        written.append(
            {
                "url": url,
                "group": group_name,
                "bundle_name": f"{group_name}{suffix}",
                "kb_size": utf8_len(content) / 1024.0,
                "titles": titles,
                "prompts": list(dict.fromkeys(prompts))[:10],
                "sections": list(dict.fromkeys(sections))[:12],
                "preview": previews[0] if previews else "",
                "per_doc_details": per_doc_details,
            }
        )
    return written, doc_cold_map

def write_semantic_bundles(
    graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict
) -> list[dict]:
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    docs_meta = graph.get("docs", {})
    clusters = graph.get("clusters", [])
    duplicates = graph.get("duplicates", [])
    chats_j = journal.get("chats", {})

    cluster_outputs = []
    llms_sem_lines = [
        "# Inter-URL Semantic Concept Index",
        f"> Updated `{graph.get('updated_at', TODAY.isoformat())}` | Cross-Folder Clusters: {len(clusters)}",
        "> Use these URLs when a question spans multiple folders or dates.",
        "",
        "## Semantic Concept Clusters",
    ]

    for cl in clusters:
        slug = cl["slug"]
        rel_pack = f"_ai_bundles/semantic/{slug}.md"
        pack_url = f"{RAW_BASE}/{rel_pack}"

        pack_lines = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            f"> Cluster URL: {pack_url}",
            "",
        ]
        source_packs_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_j.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            p_urls = doc_to_pack_urls.get(did, [])
            dist_url = dm.get("distilled_url") or dm.get("raw_url")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"]
            if p_urls:
                u_parts.append(f"[Full Pack]({p_urls[0]})")
                source_packs_seen.add(p_urls[0])
            block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            block_txt = "\n".join(block)

            if utf8_len("\n".join(pack_lines) + block_txt) <= MAX_SEMANTIC_PACK_BYTES:
                pack_lines.append(block_txt)

        (SEMANTIC_DIR / f"{slug}.md").write_text("\n".join(pack_lines), encoding="utf-8")

        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | folders: {', '.join(cl['subjects'])}): {pack_url}"
        )
        if source_packs_seen:
            llms_sem_lines.append(f"  - Source Packs: {', '.join(sorted(source_packs_seen)[:4])}")

        cluster_outputs.append({
            "cluster_id": cl["cluster_id"],
            "slug": slug,
            "label": cl["label"],
            "subjects": cl["subjects"],
            "concepts": cl["concepts"],
            "size": cl["size"],
            "url": pack_url,
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(source_packs_seen),
        })

    if duplicates:
        llms_sem_lines.extend(["", "## Cross-Folder Near-Duplicate Alerts (Avoid Double-Loading)"])
        for dup in duplicates[:15]:
            llms_sem_lines.append(f"- `{dup['a']}` <-> `{dup['b']}` (sim={dup['score']:.2f})")

    (OUT_DIR / "llms-semantic.txt").write_text("\n".join(llms_sem_lines) + "\n", encoding="utf-8")
    return cluster_outputs

def write_2level_llms_index(
    cold_groups: dict[str, list[dict]],
    hot_core_urls: list[str],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    semantic_clusters: list[dict],
) -> dict[str, list[str]]:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    doc_to_cold_urls: dict[str, list[str]] = {}
    master_group_blocks: list[str] = []

    for group_name, items in sorted(cold_groups.items()):
        entries, g_map = write_cold_chunks(group_name, items, graph, doc_to_pack_urls)
        for rel_k, urls_v in g_map.items():
            doc_to_cold_urls.setdefault(rel_k, [])
            for u in urls_v:
                if u not in doc_to_cold_urls[rel_k]:
                    doc_to_cold_urls[rel_k].append(u)

        entry_blocks = []
        for ent in entries:
            el = [f"- URL: {ent['url']} ({ent['kb_size']:.1f} KB)", f"  Topic Group: {ent['bundle_name']}"]
            for doc_det in ent["per_doc_details"]:
                el.append(f"  - File: {doc_det['title']}")
                if doc_det["prompts"]:
                    el.append(f"    Questions: {' | '.join(doc_det['prompts'])}")
                if doc_det["sections"]:
                    el.append(f"    Sections: {' | '.join(doc_det['sections'])}")
            if ent["preview"]:
                el.append(f"  Preview: {ent['preview']}")
            el.append("")
            entry_blocks.append("\n".join(el))

        shards: list[list[str]] = []
        cur, cur_size = [], 0
        header_base = [
            f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s))",
            "# Output ONLY the 1 to 8 most relevant Cold Bundle URLs below for the user's question.",
            "",
        ]
        header_bytes = utf8_len("\n".join(header_base)) + 16
        for blk in entry_blocks:
            b_size = utf8_len(blk) + 2
            if cur and (header_bytes + cur_size + b_size > MAX_INDEX_BYTES):
                shards.append(cur)
                cur, cur_size = [], 0
            cur.append(blk)
            cur_size += b_size
        if cur:
            shards.append(cur)

        topic_urls: list[str] = []
        for s_idx, blks in enumerate(shards, start=1):
            suffix = f"-p{s_idx}" if len(shards) > 1 else ""
            fname = f"llms-{group_name}{suffix}.txt"
            (TOPICS_DIR / fname).write_text("\n".join(header_base + blks), encoding="utf-8")
            topic_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{fname}")

        sample_titles = []
        for ent in entries:
            for t in ent["titles"]:
                base_t = re.sub(r"\s*\[Part \d+/\d+.*?\]", "", t)
                if base_t not in sample_titles:
                    sample_titles.append(base_t)
                if len(sample_titles) >= 5:
                    break
            if len(sample_titles) >= 5:
                break

        g_lines = [
            f"## Group: `{group_name}` ({len(entries)} cold bundle(s))",
            f"- Topic Index: {' | '.join(topic_urls)}",
        ]
        if sample_titles:
            g_lines.append(f"- Includes: {', '.join(sample_titles)}")
        g_lines.append("")
        master_group_blocks.append("\n".join(g_lines))

    master_header = [
        "# Knowledge Base Master Directory (2-Level + Semantic Index)",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"# 1-Turn Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. For cross-folder topics or concepts, pick Semantic Cluster URLs from `llms-semantic.txt`; otherwise pick matching Topic Index URL(s) (`llms-*.txt`) below.",
        "2. In Turn 2, read that Topic Index or Semantic Cluster to load the exact 1 to 8 URLs.",
        "",
        f"## Tier 2 Topic Sub-Indexes ({len(cold_groups)} groups)",
        "",
    ]

    master_text = "\n".join(master_header + master_group_blocks)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        compact_blocks = [re.sub(r"\n- Includes:.*", "", b) for b in master_group_blocks]
        master_text = "\n".join(master_header + compact_blocks)

    (OUT_DIR / "llms.txt").write_text(master_text, encoding="utf-8")
    Path("llms.txt").write_text(master_text, encoding="utf-8")
    return doc_to_cold_urls

def write_pack_topic_index(pack_name: str, pack_title: str, part_entries: list[dict]) -> list[str]:
    entry_blocks = []
    total = len(part_entries)
    for idx, ent in enumerate(part_entries, start=1):
        el = [
            f"- URL: {ent['url']}",
            f"  Part: {idx}/{total}",
            f"  Files/Parts: {' | '.join(ent['titles'])}",
        ]
        if ent["prompts"]:
            el.append(f"  User Questions: {' | '.join(ent['prompts'])}")
        if ent["sections"]:
            el.append(f"  Topics/Chapters: {' | '.join(ent['sections'])}")
        if ent["preview"]:
            el.append(f"  Preview: {ent['preview']}")
        el.append("")
        entry_blocks.append("\n".join(el))

    chunks, cur, cur_size = [], [], 0
    for blk in entry_blocks:
        b_size = utf8_len(blk)
        if cur and (cur_size + b_size > MAX_INDEX_BYTES):
            chunks.append(cur)
            cur, cur_size = [], 0
        cur.append(blk)
        cur_size += b_size
    if cur:
        chunks.append(cur)

    index_urls = []
    for idx, blks in enumerate(chunks, start=1):
        suffix = f"-p{idx}" if len(chunks) > 1 else ""
        fname = f"{pack_name}-index{suffix}.md"
        header = [
            f"# Topic Index: {pack_title} ({total} Parts)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 8 most relevant Part URLs below for the user's question.",
            "",
        ]
        (PACKS_DIR / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{fname}")
    return index_urls

def write_static_packs(
    pack_items: dict[str, list[dict]], pack_meta: dict[str, dict], graph: dict
) -> tuple[dict[str, list[str]], dict[str, list[str]], dict[str, list[str]], dict[str, list[dict]]]:
    pack_urls: dict[str, list[str]] = {}
    pack_index_urls: dict[str, list[str]] = {}
    doc_to_pack_urls: dict[str, list[str]] = {}
    pack_related_urls: dict[str, list[dict]] = {}

    planned_chunks: dict[str, list[tuple[list[str], list[dict], str, str]]] = {}
    for pack_name, items in sorted(pack_items.items()):
        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in items:
            block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
            block_size = utf8_len(block)
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1400):
                chunks.append((current_blocks, current_meta))
                current_blocks, current_meta, current_size = [], [], 0
            current_blocks.append(block)
            current_meta.append(item)
            current_size += block_size
        if current_blocks:
            chunks.append((current_blocks, current_meta))

        urls = []
        pack_entries = []
        for idx, (blocks, metas) in enumerate(chunks, start=1):
            filename = f"{pack_name}-p{idx}.md"
            url = f"{RAW_BASE}/_ai_bundles/packs/{filename}"
            urls.append(url)
            pack_entries.append((blocks, metas, filename, url))
            for m in metas:
                rel_str = m["path"].as_posix()
                doc_to_pack_urls.setdefault(rel_str, [])
                if url not in doc_to_pack_urls[rel_str]:
                    doc_to_pack_urls[rel_str].append(url)

        pack_urls[pack_name] = urls
        planned_chunks[pack_name] = pack_entries

    for pack_name, pack_entries in planned_chunks.items():
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}

        for idx, (blocks, metas, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            cross_links = aggregate_inter_urls(doc_ids, url, graph, doc_to_pack_urls)
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            link_lines = []
            if cross_links:
                link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
                for ln in cross_links:
                    kind = "Pack" if ln["is_pack"] else "Doc"
                    shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                    link_lines.append(
                        f"- [{ln['subject']} · {kind}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}"
                    )
                link_lines.append("")

            content = f"# Subject Pack: {pack_name} (Part {idx}/{total})\n" + "\n".join(link_lines) + "".join(blocks)
            (PACKS_DIR / filename).write_text(content, encoding="utf-8")

            titles, prompts, sections, previews = [], [], [], []
            for m in metas:
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
                full_t = f"{lbl} ({d})" if d else lbl
                if full_t not in titles:
                    titles.append(full_t)
                prompts.extend(m.get("prompts", []))
                sections.extend(m.get("sections", []))
                if m.get("preview"):
                    previews.append(m["preview"])

            part_entries.append(
                {
                    "url": url,
                    "titles": titles,
                    "prompts": list(dict.fromkeys(prompts))[:6],
                    "sections": list(dict.fromkeys(sections))[:8],
                    "preview": previews[0] if previews else "",
                }
            )

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT:
            pack_title = pack_meta.get(pack_name, {}).get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, pack_title, part_entries)
        else:
            pack_index_urls[pack_name] = []

    return pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls

def build_hot_recent_text(
    recent_docs: list[dict],
    distilled_by_source: dict[str, dict],
    doc_to_pack_urls: dict[str, list[str]],
    doc_to_cold_urls: dict[str, list[str]],
) -> str:
    if not recent_docs:
        return f"# Tier 1: Recent Changes\nNo files updated in the last {RECENT_DAYS} days.\n"

    recent_docs.sort(key=lambda x: (x["sort_d"], -x["body_bytes"]), reverse=True)

    header = (
        f"# Tier 1: Recent Distilled Summaries + Activity Digest (Last {RECENT_DAYS} Days)\n"
        f"Covers {len(recent_docs)} recently updated file(s) with distilled takeaways and direct Pack/Cold links.\n\n"
        "## Recent Activity Digest\n\n"
    )
    digest_blocks: list[str] = []
    cur_bytes = utf8_len(header)

    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        kb_sz = doc["body_bytes"] / 1024.0
        d_str = doc["sort_d"].isoformat() if doc["sort_d"] != date.min else "recent"
        packs = doc_to_pack_urls.get(rel_str, [])
        colds = doc_to_cold_urls.get(rel_str, [])

        lines = [f"- **{doc['title']}** (`{rel_str}`, {kb_sz:.1f} KB, Updated: {d_str})"]
        if packs:
            p_ref = packs[0] if len(packs) == 1 else f"{packs[0]} .. ({len(packs)} parts)"
            lines.append(f"  - Pack: {p_ref}")
        if colds:
            c_ref = colds[0] if len(colds) == 1 else f"{colds[0]} .. ({len(colds)} bundles)"
            lines.append(f"  - Cold: {c_ref}")
        if doc["prompts"]:
            lines.append(f"  - Prompts: {' | '.join(doc['prompts'][:2])}")
        elif doc["sections"]:
            lines.append(f"  - Sections: {', '.join(doc['sections'][:4])}")

        blk = "\n".join(lines) + "\n"
        if cur_bytes + utf8_len(blk) > MAX_RECENT_DIGEST_BYTES and digest_blocks:
            digest_blocks.append(f"\n_...and {len(recent_docs) - len(digest_blocks)} more recent files (see `llms.txt`)._\n")
            break
        digest_blocks.append(blk)
        cur_bytes += utf8_len(blk)

    inline_blocks: list[str] = []
    inline_header = "\n## Recent Distilled & Compact Notes (Full Inline)\n"
    inline_bytes = utf8_len(inline_header)
    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        dist = distilled_by_source.get(rel_str)
        if dist and dist["body_bytes"] <= 10_000:
            blk = format_file_block(dist["path"], dist["body"])
        elif doc["body_bytes"] <= MAX_RECENT_FILE_BYTES:
            blk = format_file_block(doc["path"], doc["body"])
        else:
            continue

        b_size = utf8_len(blk)
        if cur_bytes + inline_bytes + b_size > MAX_RECENT_TOTAL_BYTES:
            break
        inline_blocks.append(blk)
        inline_bytes += b_size

    out = [header + "".join(digest_blocks)]
    if inline_blocks:
        out.append(inline_header + "".join(inline_blocks))
    return "".join(out)

def build_search_index(graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict) -> list[dict]:
    docs_meta = graph.get("docs", {})
    neighbors = graph.get("neighbors", {})
    chats_j = journal.get("chats", {})

    items = []
    for doc_id, dm in docs_meta.items():
        jrec = chats_j.get(doc_id, {})
        nbs = []
        for nb in neighbors.get(doc_id, [])[:5]:
            p_urls = doc_to_pack_urls.get(nb["doc_id"], [])
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": p_urls[0] if p_urls else (nb.get("target_url") or nb.get("raw_url")),
            })
        p_urls = doc_to_pack_urls.get(doc_id, [])
        items.append({
            "doc_id": doc_id,
            "type": dm.get("doc_type", "chat"),
            "subject": dm.get("subject", "miscellaneous"),
            "title": dm.get("title", doc_id),
            "date": dm.get("date", ""),
            "concepts": dm.get("concepts", []),
            "summary": jrec.get("summary") or dm.get("summary", ""),
            "pack_url": p_urls[0] if p_urls else "",
            "distilled_url": dm.get("distilled_url", ""),
            "raw_url": dm.get("raw_url", ""),
            "related": nbs,
        })

    (OUT_DIR / "search-index.json").write_text(
        json.dumps({"updated_at": TODAY.isoformat(), "items": items}, ensure_ascii=False),
        encoding="utf-8",
    )
    return items

def build_journey_payload(journal: dict) -> dict:
    chats = journal.get("chats", {})
    mistakes = []
    mocks = []
    topic_counts: dict[str, int] = {}
    error_counts: dict[str, int] = {}

    for rel, rec in chats.items():
        for m in rec.get("mistakes", []):
            subj = (m.get("subject") or rec.get("subject") or "General").strip()
            topic = (m.get("topic") or "General").strip()
            err = (m.get("error") or "Review").strip()
            mistakes.append({
                "date": rec.get("date", ""),
                "subject": subj,
                "topic": topic,
                "platform": m.get("platform", "Self"),
                "error": err,
                "action": m.get("action", ""),
                "title": rec.get("title", rel),
            })
            key = f"{subj} -> {topic}"
            topic_counts[key] = topic_counts.get(key, 0) + 1
            error_counts[err] = error_counts.get(err, 0) + 1

        for mk in rec.get("mocks", []):
            mocks.append({
                "date": rec.get("date", ""),
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
            })

    prelims_days = (date(2027, 8, 15) - TODAY).days
    mains_days = (date(2027, 9, 20) - TODAY).days

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats),
        "mistakes": sorted(mistakes, key=lambda x: x["date"], reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": sorted(topic_counts.items(), key=lambda x: x[1], reverse=True)[:12],
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }

HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>AI KB — 1-Tap Packs, Semantic & SBI PO 2027</title>
  <style>
    :root {
      --bg: #0b1020; --card: #141b2d; --card2: #1b243b; --border: #283454;
      --text: #eef2ff; --muted: #94a3b8; --accent: #3b82f6; --ok: #10b981; --warn: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg); color: var(--text); padding: 14px 12px 96px;
    }
    .wrap { max-width: 860px; margin: 0 auto; }
    h1 { font-size: 1.25rem; margin: 0 0 4px; }
    .sub { font-size: 0.84rem; color: var(--muted); margin-bottom: 12px; }
    .mode-nav { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
    .mode-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 8px 12px; border-radius: 10px; font-size: 0.84rem; font-weight: 600; cursor: pointer;
    }
    .mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .quick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .chip {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 6px 10px; border-radius: 999px; font-size: 0.8rem; cursor: pointer; white-space: nowrap;
    }
    .chip.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
    .chip.ok { background: var(--ok); border-color: var(--ok); color: #052e16; font-weight: 600; }
    .search {
      width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--card); color: var(--text); font-size: 0.95rem; margin-bottom: 10px;
    }
    .tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 8px; margin-bottom: 10px; }
    .section-title {
      font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.06em;
      color: #93c5fd; margin: 16px 2px 8px; font-weight: 700;
    }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 12px;
      padding: 11px 12px; margin-bottom: 9px;
    }
    .card.selected { border-color: var(--accent); background: var(--card2); }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .title { font-size: 0.96rem; font-weight: 600; line-height: 1.3; }
    .meta { font-size: 0.78rem; color: var(--muted); margin-top: 4px; line-height: 1.35; }
    .badge {
      display: inline-block; font-size: 0.72rem; padding: 2px 7px; border-radius: 999px;
      background: #1e293b; color: #cbd5e1; margin-right: 6px;
    }
    .badge.idx { background: #312e81; color: #c7d2fe; border: 1px solid #4f46e5; }
    .btns { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
    button {
      border: 1px solid var(--border); background: #223052; color: #fff;
      padding: 7px 11px; border-radius: 8px; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    }
    button.copy-btn { background: var(--accent); border-color: var(--accent); }
    button.copy-btn.idx-btn { background: #4f46e5; border-color: #6366f1; }
    button.copy-btn.copied { background: var(--ok); border-color: var(--ok); color: #052e16; }
    button.sel-btn.on { background: #1d4ed8; border-color: #60a5fa; }
    details { margin-top: 8px; }
    summary { font-size: 0.78rem; color: var(--muted); cursor: pointer; }
    .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
    .part-btn { background: #0f172a; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px; }
    .batch-btn { background: #1e293b; border-color: #475569; font-size: 0.75rem; padding: 5px 9px; border-radius: 6px; }
    .rel-list { margin: 6px 0 0; padding-left: 16px; font-size: 0.78rem; color: var(--muted); }
    .rel-list a { color: #93c5fd; text-decoration: none; }
    .hidden { display: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .stat-num { font-size: 1.45rem; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { text-align: left; padding: 7px; border-bottom: 1px solid var(--border); }
    .bar {
      position: fixed; left: 0; right: 0; bottom: 0; background: #0f172a;
      border-top: 1px solid var(--border); padding: 10px 12px; display: none;
      align-items: center; justify-content: space-between; gap: 10px; z-index: 20;
    }
    .bar.show { display: flex; }
    .bar-info { font-size: 0.84rem; }
    .bar-info.over { color: #fca5a5; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>AI KB — 1-Tap Subject Packs & Inter-URL Semantic</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Semantic Search</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey & Mistakes</button>
    </div>

    <section id="view-packs">
      <input class="search" id="searchBox" type="search" placeholder="Search subject, chapter, or chat..." />
      <div class="tabs" id="subjectTabs"></div>
      <div id="listRoot"></div>
    </section>

    <section id="view-semantic" class="hidden">
      <input class="search" id="semanticSearchBox" type="search" placeholder="Filter cross-folder semantic clusters..." />
      <div id="semanticRoot"></div>
    </section>

    <section id="view-search" class="hidden">
      <input class="search" id="docSearchBox" type="search" placeholder="Search concepts, formulas, Oliveboard, Apps Script across all folders..." />
      <div id="docSearchRoot"></div>
    </section>

    <section id="view-journey" class="hidden">
      <div class="stats-grid" id="journeyStats"></div>
      <div class="section-title">Top Recurring Weak Topics</div>
      <div class="card" id="weakTopicsBox"></div>
      <div class="section-title">Recent Mistakes & Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo"></div>
    <div class="btns">
      <button id="mixClearBtn">Clear</button>
      <button class="copy-btn" id="mixCopyBtn">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById('kb-data').textContent);
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const DISCOVERY_LINE = "Read the Master Knowledge Base Index via URL context and output only the matching Semantic Cluster, Topic Index (`llms-*.txt`), or Cold Bundle URLs for my question.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;
    let activeSubject = "all";
    const selected = new Set();
    let visibleClusters = [];
    let visibleSearchItems = [];

    function esc(s) {
      return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function copyText(text, btn, labelAfter) {
      const done = () => {
        if (!btn) return;
        const orig = btn.textContent;
        btn.textContent = labelAfter || "Copied!";
        btn.classList.add("copied", "ok");
        setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied", "ok"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }

    function effectiveUrls(p) {
      return (p.index_urls && p.index_urls.length > 0) ? p.index_urls : p.urls;
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      if (selected.size === 0) { bar.classList.remove("show"); return; }
      let totalUrls = 0;
      DATA.packs.forEach(p => { if (selected.has(p.name)) totalUrls += effectiveUrls(p).length; });
      bar.classList.add("show");
      info.textContent = `Selected: ${selected.size} pack(s) • ${totalUrls} / 20 URLs`;
      info.classList.toggle("over", totalUrls > 20);
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
      });
    });

    function renderQuick() {
      document.getElementById("subInfo").textContent =
        `${DATA.repo} • ${DATA.packs.length} pack(s) • ${DATA.semantic_clusters.length} semantic clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\n") : DATA.quick.core;
      const items = [
        { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\n" + DISCOVERY_LINE },
        { label: "Copy llms-semantic.txt", text: DATA.quick.semantic + "\n" + DISCOVERY_LINE },
        { label: "Copy Core + Recent", text: coreJoined + "\n" + DATA.quick.recent + "\n" + PROMPT_LINE },
        { label: "Copy Core Only", text: coreJoined + "\n" + PROMPT_LINE }
      ];
      items.forEach(it => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {};
      DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; });
      const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({
        slug: s.slug,
        label: `${s.label} (${counts[s.slug] || 0})`
      }))];
      all.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function renderList() {
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      });

      const groups = new Map();
      filtered.forEach(p => {
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      });

      if (groups.size === 0) {
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${subjObj.label} yet. Create a "${subjObj.label}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }

      groups.forEach((packs, subjLabel) => {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${subjLabel} (${packs.length})`;
        root.appendChild(h);

        packs.forEach(p => {
          const isLarge = p.index_urls && p.index_urls.length > 0;
          const card = document.createElement("div");
          card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div");
          row.className = "row";

          const left = document.createElement("div");
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = p.title;
          left.appendChild(title);

          const meta = document.createElement("div");
          meta.className = "meta";
          const badge = document.createElement("span");
          badge.className = "badge" + (isLarge ? " idx" : "");
          badge.textContent = isLarge
            ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)`
            : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`;
          meta.appendChild(badge);
          const sumSpan = document.createElement("span");
          sumSpan.textContent = p.summary;
          meta.appendChild(sumSpan);
          left.appendChild(meta);

          const btns = document.createElement("div");
          btns.className = "btns";

          const selBtn = document.createElement("button");
          selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : "");
          selBtn.textContent = selected.has(p.name) ? "✓" : "+";
          selBtn.onclick = () => {
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          };

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {
            const txt = isLarge
              ? (p.index_urls.join("\n") + "\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\n") + "\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          };

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);

          const rels = p.related_urls || [];
          if (!isLarge && rels.length > 0 && p.urls.length + rels.length <= 20) {
            const relBtn = document.createElement("button");
            relBtn.textContent = "+Links";
            relBtn.title = "Copy Pack URLs + Top Inter-URL Semantic Neighbors";
            relBtn.onclick = () => {
              const allU = [...new Set([...p.urls, ...rels.map(r => r.url)])].slice(0, 20);
              copyText(allU.join("\n") + "\n" + PROMPT_LINE, relBtn, "Copied!");
            };
            btns.appendChild(relBtn);
          }

          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1 || rels.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches, parts & ${rels.length} semantic link(s)`
              : `Parts (${p.urls.length}) & ${rels.length} semantic link(s)`;
            det.appendChild(sum);

            if (isLarge) {
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${start + 1}–P${end}`;
                bb.onclick = () => copyText(slice.join("\n") + "\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }
              det.appendChild(batchDiv);
            }

            if (p.urls.length > 1) {
              const partsDiv = document.createElement("div");
              partsDiv.className = "parts";
              p.urls.forEach((u, idx) => {
                const pb = document.createElement("button");
                pb.className = "part-btn";
                pb.textContent = `P${idx + 1}`;
                pb.onclick = () => copyText(u + "\n" + PROMPT_LINE, pb, "✓");
                partsDiv.appendChild(pb);
              });
              det.appendChild(partsDiv);
            }

            if (rels.length > 0) {
              const ul = document.createElement("ul");
              ul.className = "rel-list";
              rels.forEach(r => {
                const li = document.createElement("li");
                li.innerHTML = `[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim=${Number(r.score).toFixed(2)})`;
                ul.appendChild(li);
              });
              det.appendChild(ul);
            }
            card.appendChild(det);
          }

          root.appendChild(card);
        });
      });
    }

    function copySemanticCluster(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      copyText(c.url + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySemanticBundle(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      const bundle = [...new Set([c.url, ...(c.source_pack_urls || []).slice(0, 5)])].slice(0, 20);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySearchBundle(idx, btn) {
      const it = visibleSearchItems[idx];
      if (!it) return;
      const primary = it.pack_url || it.distilled_url || it.raw_url;
      const bundle = [...new Set([primary, ...(it.related || []).map(r => r.url)].filter(Boolean))].slice(0, 8);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function renderSemanticClusters() {
      const q = document.getElementById("semanticSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("semanticRoot");
      visibleClusters = DATA.semantic_clusters.filter(c => {
        if (!q) return true;
        return (c.label + " " + c.subjects.join(" ") + " " + c.concepts.join(" ")).toLowerCase().includes(q);
      });
      root.innerHTML = visibleClusters.map((c, idx) => `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta">${c.size} linked docs • Folders: ${esc(c.subjects.join(", "))}</div>
              <div class="meta">${c.concepts.slice(0, 6).map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>
            </div>
            <div class="btns">
              <button class="copy-btn" onclick="copySemanticCluster(${idx}, this)">Copy Cluster</button>
              <button onclick="copySemanticBundle(${idx}, this)">+Source Packs</button>
            </div>
          </div>
        </div>
      `).join("") || '<div class="card meta">No semantic clusters built yet. Run workflow once to generate.</div>';
    }

    function renderDocSearch() {
      const q = document.getElementById("docSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("docSearchRoot");
      const terms = q ? q.split(/\s+/) : [];
      const scored = (DATA.search_items || []).map(it => {
        const hay = (it.title + " " + it.subject + " " + (it.concepts || []).join(" ") + " " + (it.summary || "")).toLowerCase();
        let score = 0;
        if (!terms.length) score = 1;
        else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
        return { it, score };
      }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);

      visibleSearchItems = scored.map(x => x.it);
      root.innerHTML = visibleSearchItems.map((it, idx) => {
        const rels = (it.related || []).slice(0, 3).map(r =>
          `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${Number(r.score).toFixed(2)})</li>`
        ).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">[${esc(it.subject)}] ${esc(it.title)}</div>
                <div class="meta">${esc(it.date)} • ${(it.concepts || []).slice(0, 5).map(c => `<span class="badge">${esc(c)}</span>`).join("")}</div>
                <div class="meta">${esc((it.summary || "").slice(0, 190))}</div>
                ${rels ? `<ul class="rel-list">${rels}</ul>` : ""}
              </div>
              <div class="btns">
                <button class="copy-btn" onclick="copySearchBundle(${idx}, this)">Copy + Related</button>
              </div>
            </div>
          </div>
        `;
      }).join("") || '<div class="card meta">No matching notes found.</div>';
    }

    function renderJourney() {
      const j = DATA.journey;
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (Aug 2027)</div><div class="stat-num" style="color:#60a5fa;">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (Sep 2027)</div><div class="stat-num" style="color:var(--warn);">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num" style="color:var(--ok);">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>
      `;
      document.getElementById("weakTopicsBox").innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join("")
        : '<span class="meta">No [TRACK] items logged yet.</span>';

      document.getElementById("mistakesTable").innerHTML =
        "<tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

      document.getElementById("mocksTable").innerHTML =
        "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>" +
        (j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
    }

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("semanticSearchBox").addEventListener("input", renderSemanticClusters);
    document.getElementById("docSearchBox").addEventListener("input", renderDocSearch);
    document.getElementById("mixClearBtn").onclick = () => { selected.clear(); updateMixBar(); renderList(); };
    document.getElementById("mixCopyBtn").onclick = () => {
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {
        if (selected.has(p.name)) {
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }
      });
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\n") + "\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    };

    renderQuick();
    renderTabs();
    renderList();
    renderSemanticClusters();
    renderDocSearch();
    renderJourney();
  </script>
</body>
</html>
"""

def build_one_tap_html(data_payload: dict) -> str:
    safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/")
    return HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    shutil.rmtree(SEMANTIC_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})

    git_recent_dates = get_git_recent_dates(RECENT_DAYS)
    hot_core_items = []
    recent_docs = []
    distilled_by_source: dict[str, dict] = {}
    cold_groups: dict[str, list[dict]] = {}
    auto_packs: dict[str, list[dict]] = {}
    pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str):
        if pname not in pack_meta:
            pack_meta[pname] = {
                "subject_slug": subj_slug,
                "subject_label": subj_label,
                "title": title,
                "sort_key": sort_key,
                "files": [],
            }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str):
        register_pack_meta(pname, subj_slug, subj_label, title, sort_key)
        if source_title and source_title not in pack_meta[pname]["files"]:
            pack_meta[pname]["files"].append(source_title)
        auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [
        p for d in (Path("kb"),) if d.exists()
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    ]
    multi_root_kb_books = len(root_kb_books) > 1

    distilled_to_source = {
        rec.get("distilled_path"): rel_p
        for rel_p, rec in journal.get("chats", {}).items()
        if rec.get("distilled_path")
    }

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            parts = path.parts

            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*(.+?)\s*-->", raw_text)
                m_src_line = re.search(r"-\s*\*\*Source:\*\*\s*`([^`]+)`", raw_text)
                rel_dist = path.as_posix()
                src_rel = (
                    m_src.group(1).strip() if m_src
                    else (m_src_line.group(1).strip() if m_src_line
                          else distilled_to_source.get(rel_dist, f"chats/{path.relative_to(root_dir).as_posix()}"))
                )
                clean_body = re.sub(
                    rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                    "\n",
                    body,
                )
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", clean_body, flags=re.MULTILINE).strip()
                info = extract_doc_info(path, clean_body)
                distilled_by_source[src_rel] = {
                    "path": path,
                    "body": clean_body,
                    "body_bytes": utf8_len(clean_body),
                    "title": info["title"],
                }
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "title": info["title"],
                    "updated_date": info["updated_date"],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "preview": info["preview"],
                }
                add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"])
                if len(parts) > 2:
                    sub_slug, sub_label = normalize_subject(parts[1], "miscellaneous")
                    pname = f"distilled-{sub_slug}"
                    add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"])
                continue

            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE))
            known_chapters = [] if is_chat_doc else extract_toc_chapters(body)
            top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = (
                root_dir.name == "core"
                or (root_dir.name == "kb" and len(parts) > 2 and parts[1] == "core")
                or meta.get("tier") == "hot"
            )

            body_bytes = utf8_len(body)
            if top_info["updated_date"] is not None:
                is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS
                sort_d = top_info["updated_date"]
            elif path in git_recent_dates:
                is_recent = True
                sort_d = git_recent_dates[path]
            else:
                is_recent = False
                sort_d = date.min

            if is_recent:
                recent_docs.append({
                    "path": path,
                    "title": top_info["title"],
                    "body": body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": top_info["prompts"],
                    "sections": top_info["sections"],
                })

            if is_hot:
                for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1):
                    hot_core_items.append(
                        {
                            "path": path,
                            "body": part_body,
                            "part_label": f"[Part {idx}]" if idx > 1 else "",
                            "title": top_info["title"],
                            "updated_date": top_info["updated_date"],
                            "prompts": top_info["prompts"],
                            "sections": top_info["sections"],
                            "preview": top_info["preview"],
                        }
                    )
                continue

            if root_dir.name == "chats":
                if len(parts) > 2:
                    group_key = sanitize_slug(parts[1])
                elif top_info["updated_date"] is not None:
                    group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"
                else:
                    group_key = "chats-general"
            else:
                raw_sub = parts[1] if len(parts) > 2 else "general"
                group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "general-awareness")
                    book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-"
                else:
                    subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness")
                    book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug)
                ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_label = f"[Part {idx}/{total_parts} — {ch['title']}]"
                    part_info = extract_doc_info(
                        path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters
                    )
                    item = {
                        "path": path,
                        "body": ch["text"],
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500)
                total_parts = len(body_parts)
                for idx, part_body in enumerate(body_parts, start=1):
                    part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else ""
                    part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"])
                    item = {
                        "path": path,
                        "body": part_body,
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if sub_pack:
                        add_pack_item(
                            sub_pack, subj_slug, subj_label,
                            sub_title, sub_sort,
                            item, top_info["title"],
                        )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs)
    if hot_core_items:
        all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {}
    if PACKS_CONFIG.exists():
        cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8"))
        for custom_name, patterns in cfg.items():
            matched_items = []
            for src_name, src_items in sorted(all_pack_sources.items()):
                if any(fnmatch(src_name, pat) for pat in patterns):
                    matched_items.extend(src_items)
            if matched_items:
                cname = f"custom-{sanitize_slug(custom_name)}"
                custom_packs[cname] = matched_items
                register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}")
                pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs, **custom_packs}
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(combined_packs, pack_meta, graph)

    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    search_items = build_search_index(graph, doc_to_pack_urls, journal)

    ordered_pack_names = sorted(pack_urls.keys(), key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [
        "# 1-Turn Dynamic Packs (Grouped by Subject)",
        "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.",
        "",
    ]
    by_subject_lines: dict[str, list[str]] = {}
    current_subject = None

    for pname in ordered_pack_names:
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        meta_p = pack_meta[pname]
        s_slug = meta_p["subject_slug"]
        s_label = meta_p["subject_label"]

        if s_label != current_subject:
            pack_lines.append("# ========================================")
            pack_lines.append(f"# SUBJECT: {s_label}")
            pack_lines.append("# ========================================")
            pack_lines.append("")
            current_subject = s_label

        if idx_urls:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)",
                *idx_urls,
                "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.",
                "",
            ]
        else:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)",
                *urls,
                "Read every URL above via URL context and answer my question with exact FILE citations.",
                "",
            ]

        pack_lines.extend(block)
        by_subject_lines.setdefault(
            s_slug,
            [f"# 1-Turn Packs — Subject: {s_label}", ""],
        ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")
    for s_slug, s_lines in by_subject_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS}
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        if m["subject_slug"] not in seen_subj:
            seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = []
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "")
        html_packs.append(
            {
                "name": pname,
                "title": m["title"],
                "subject_slug": m["subject_slug"],
                "subject_label": m["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related_urls": pack_related_urls.get(pname, []),
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
        "semantic_clusters": semantic_clusters,
        "search_items": search_items[:500],
        "journey": build_journey_payload(journal),
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"{len(semantic_clusters)} semantic cluster(s), and {len(list(TOPICS_DIR.glob('*.txt')))} topic index(es)."
    )

if __name__ == "__main__":
    main()
```

Say **`4`** (or **`Next`**) when you're ready for File 4: **`.github/workflows/build-kb.yml`**.

## User

Why does GitHub copilot prints hello to goodbye?

## Model

That string is **only a Git commit message** on commit `82ce41d`—it does **not** mean any Go / `fmt.Println` code is inside your files.

### Why it happened
When you paste or replace an entire large file (like `build-kb.py`) in GitHub's Web/Mobile editor and tap Copilot's **Generate commit message** icon (or accept its suggestion), Copilot often falls back to a generic placeholder example like `"Update fmt.Println output from 'Hello' to 'Goodbye'"` if the diff is too large or truncated for its summary window.

* **Is it harmless?** Yes—your actual Python code in `build-kb.py` is untouched, and run **#41** is running normally.
* **How to avoid it next time:** Type a quick manual title (e.g. `Update build-kb.py`) in the commit summary box instead of tapping the Copilot commit-message generator on large pastes.

### One Thing to Check Right Below It (Run `#40` ❌)
Notice **Run `#40`** (`Add semantic.py...`) failed after **`6m 6s`**. Since you hadn't reached **File 4 (`.github/workflows/build-kb.yml`)** yet—or if a step errored during `distill.py` / `semantic.py` / `build-kb.py`:

1. Wait 1–2 minutes for **Run `#41`** (`In progress`) to finish.
2. Tap **Run `#40`** (and `#41` if it also fails) → tap **`build-bundles`** → tap the red step to view the exact error line and paste/screenshot it here so we can fix it immediately.
3. Say **`4`** whenever you're ready for **File 4: `.github/workflows/build-kb.yml`** (and **`5`** for **`core/Mentor Profile.md`**).

## Model

That screenshot explains everything clearly—and **you do NOT need to set up billing**:

### What Your Rate Limits Screenshot Shows
* **Rows 1–3 (`29/20`, `29/20`, `23/20` RPD — red):** Your 3 flagship `20 RPD` models (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`) hit their daily 20-request cap from multiple workflow runs + initial chat backfilling today.
* **Row 4 (`1.58K / 30K` TPM · `16 / 1K` RPD):** That is **`gemini-embedding-001`** (`semantic.py`). It already embedded ~16 batches cleanly using barely 5% of its `30K TPM` limit and `1.6%` of its `1,000 RPD` quota.
* **Row 5 (`12.93K / 250K` TPM · `4 / 500` RPD):** That is **`gemini-3.5-flash-lite`** (`500 RPD`!). It still has **496 requests remaining today** and handles overflow automatically whenever the `20 RPD` models cap out.

> **Tip for today's backfill:** Until the `20 RPD` counters reset (midnight Pacific Time / ~1:30 PM IST), you can leave `gemini-3.5-flash-lite` first in `GEMINI_MODELS` below for one run to finish backfilling your older chats using those 496 remaining calls, then move `gemini-4-hydrogen` back to the front for normal daily runs (`~15 calls/day` at 5 chats/call).

### File 4 of 5: `.github/workflows/build-kb.yml`

*(Notice `concurrency` prevents overlapping runs from burning duplicate quota, `tracker/` and `core/` are included in `git add`, `packs.json` is preserved as input-only, and `_site/` is staged cleanly for Pages.)*

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "semantic.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Distill new/updated chats into distilled/ (packed 5-chat batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: distill, semantic link & rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
          if [ -f llms.txt ]; then cp llms.txt _site/; fi
          cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: _site

  deploy-pages:
    needs: build-bundles
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

Say **`5`** (or **`Next`**) for **File 5 of 5: `core/Mentor Profile.md`** (or paste the error log from `#40` / `#41` if either failed).

## User

I can't click page tabs

## Model

Found the exact bug immediately from your screenshot—notice `subInfo`, `quickBar`, `subjectTabs`, and `listRoot` are all empty and none of the buttons work.

### Why it froze
In `build-kb.py`, `HTML_TEMPLATE` was a normal triple-quoted Python string (`"""..."""`) instead of a **raw string (`r"""..."""`)**. That caused Python to convert JavaScript's `"\n"` into literal line breaks inside double-quoted JS strings (like `TOPIC_INDEX_LINE` and `join("\n")`), throwing a JS `SyntaxError` so the entire `<script>` block never ran.

Changing `HTML_TEMPLATE = r"""` (plus adding a defensive `try/catch` around initial renders) fixes it immediately.

### Updated `build-kb.py` (Complete Fixed File)

*(Replace `build-kb.py` at repo root with this file and commit—Pages will rebuild automatically.)*

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_SEMANTIC_PACK_BYTES = 32_000
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

FENCE = "`" * 3
SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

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

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default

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

def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.DOTALL)
    if not match:
        return {}, text
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
    return meta, text[match.end() :]

def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---\s*START OF FILE.*?---\s*\n+", "", text, flags=re.MULTILINE).strip()

def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())

def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return slug or "general"

def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize()
        for w in s.split()
    ) or "General"

def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)

def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")

def make_chapter_slug(num: int, title: str) -> str:
    body_slug = sanitize_slug(title)[:32].strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"

def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:25_000]
    raw = re.findall(
        r"\b(0?[1-9]|1\d|2[0-5])\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
        head,
    )
    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.split()).strip(" .:-")
        low = clean.lower()
        if len(clean) >= 6 and "answer:" not in low and "?" not in clean and " exam " not in low:
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []

def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 130:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None

    hits = []
    for num, ch_name in known_chapters:
        pat = rf"(?:^|\b)(?:0?{num}\.\s+)?{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?(?=\s|$)"
        if re.search(pat, cleaned, re.IGNORECASE):
            hits.append((num, f"{num}. {ch_name}", ch_name))
    return hits[0] if len(hits) == 1 else None

def find_chapter_markers(line: str, known_chapters: list[tuple[int, str]] | None = None) -> list[str]:
    cleaned = strip_md_noise(line)
    if not cleaned:
        return []
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return []

    numbered = re.findall(r"\b(\d{1,2}\.\s+[^()\n]{3,70}\(\d+\))", cleaned)
    if numbered:
        return [n.strip()[:90] for n in numbered]

    if known_chapters:
        m_known = match_known_chapter(line, known_chapters)
        if m_known:
            return [m_known[1]]

    m_h = re.match(r"^#{1,2}\s+(.+)$", line.strip())
    if m_h:
        txt = strip_md_noise(m_h.group(1))
        if txt and txt.lower() not in {"table of contents", "contents", "index", "user", "model"}:
            return [txt[:90]]

    return []

def split_utf8_safe(text: str, max_bytes: int) -> list[str]:
    raw = text.encode("utf-8")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        piece = raw[pos : pos + step].decode("utf-8", errors="ignore")
        consumed = utf8_len(piece)
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out

def split_plain_large_body(body: str, max_bytes: int, context_prefix: str = "") -> list[str]:
    if utf8_len(body) <= max_bytes and not context_prefix:
        return [body]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64)
    chunks: list[str] = []
    buf: list[str] = []
    buf_bytes = 0
    open_fence: str | None = None

    def flush(add_context: bool):
        nonlocal buf, buf_bytes
        if not buf:
            return
        text_out = "".join(buf).strip()
        if open_fence is not None:
            text_out += f"\n{FENCE}"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"{FENCE}{open_fence}\n"
            if prefix:
                buf.append(prefix)
                buf_bytes = utf8_len(prefix)

    for ln in body.splitlines(keepends=True):
        stripped = ln.strip()
        ln_bytes = utf8_len(ln)

        if ln_bytes > budget:
            if buf:
                flush(add_context=True)
            for piece in split_utf8_safe(ln, budget):
                ctx = (context_prefix + "\n\n") if (chunks and context_prefix) else ""
                if open_fence is not None:
                    ctx += f"{FENCE}{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += f"\n{FENCE}"
                chunks.append(chunk_text)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush(add_context=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        if stripped.startswith(FENCE):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        text_out = "".join(buf).strip()
        if text_out:
            chunks.append(text_out)

    return chunks or [body]

def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False

    for line in body.splitlines(keepends=True):
        if line.lstrip().startswith(FENCE):
            in_fence = not in_fence

        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc):
                if cur_lines:
                    sections.append(
                        {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
                    )
                cur_num, cur_title, cur_raw_name = ch_hit
                cur_lines = [line]
                continue

        cur_lines.append(line)

    if cur_lines:
        sections.append(
            {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
        )

    chunks: list[dict] = []
    for sec in sections:
        text = sec["text"]
        if not text:
            continue
        if utf8_len(text) <= max_bytes:
            chunks.append(sec)
            continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else ""
        for piece in split_plain_large_body(text, max_bytes, context_prefix=ctx):
            chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": piece})

    return chunks

def make_preview(text: str) -> str:
    clean_lines = [
        strip_md_noise(ln)
        for ln in text.splitlines()
        if ln.strip() and not ln.strip().startswith("## [Chapter Context:") and not ln.strip().startswith("<!--")
    ]
    joined = " ".join(ln for ln in clean_lines if ln)
    if len(joined) <= 200:
        return joined
    return f"{joined[:100]} ... {joined[-100:]}"

def extract_doc_info(
    path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None
) -> dict:
    h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
    title = h1_match.group(1).strip() if h1_match else (fallback_title or path.stem)

    updated_date = None
    upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if upd_match:
        try:
            updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date()
        except ValueError:
            updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE))
    prompts, sections = [], []

    if is_chat:
        raw_prompts = re.findall(
            r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
            text,
            re.DOTALL | re.MULTILINE,
        )
        for p in raw_prompts[:4]:
            compact = " ".join(p.split())
            if compact:
                prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE)
        skip = {"conclusion", "summary", "summary checklist before applying:"}
        sections = [h.strip()[:90] for h in h3s if h.strip().lower() not in skip][:8]
    else:
        seen = set()
        for line in text.splitlines():
            for ch in find_chapter_markers(line, known_chapters):
                if ch not in seen:
                    seen.add(ch)
                    sections.append(ch)
                    if len(sections) >= 12:
                        break
            if len(sections) >= 12:
                break

    return {
        "title": title,
        "updated_date": updated_date,
        "prompts": prompts,
        "sections": sections,
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }

def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str:
    label = f" {part_label}" if part_label else ""
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"

def aggregate_inter_urls(
    doc_ids: list[str], exclude_pack_url: str, graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        for nb in neighbors.get(did, []):
            nid = nb["doc_id"]
            if nid in doc_set:
                continue
            pack_candidates = doc_to_pack_urls.get(nid, [])
            dest_url = pack_candidates[0] if pack_candidates else (nb.get("target_url") or nb.get("raw_url"))
            if not dest_url or dest_url == exclude_pack_url:
                continue
            prev = agg.get(dest_url)
            if not prev or nb["score"] > prev["score"]:
                agg[dest_url] = {
                    "url": dest_url,
                    "subject": nb.get("subject", "general"),
                    "title": nb.get("title", nid),
                    "score": nb["score"],
                    "shared": nb.get("shared_concepts", [])[:3],
                    "is_pack": bool(pack_candidates),
                }
    return sorted(agg.values(), key=lambda x: x["score"], reverse=True)[:5]

def inject_links_into_distilled(graph: dict, doc_to_pack_urls: dict[str, list[str]]) -> None:
    neighbors = graph.get("neighbors", {})
    for doc_id, doc_meta in graph.get("docs", {}).items():
        dist_rel = doc_meta.get("distilled_rel")
        if not dist_rel or not dist_rel.startswith("distilled/"):
            continue
        p = Path(dist_rel)
        if not p.exists():
            continue

        raw = p.read_text(encoding="utf-8", errors="ignore")
        clean = re.sub(
            rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
            "\n",
            raw,
        ).rstrip()

        links = neighbors.get(doc_id, [])
        if not links:
            p.write_text(clean + "\n", encoding="utf-8")
            continue

        sec = [
            "",
            SEMANTIC_HEADER_START,
            "## 🔗 Semantically Related URLs (Inter-URL Links)",
        ]
        for ln in links[:5]:
            nid = ln["doc_id"]
            p_urls = doc_to_pack_urls.get(nid, [])
            target_url = ln.get("target_url") or ln.get("raw_url")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Full Pack]({p_urls[0]})" if p_urls else ""
            sec.append(
                f"- **[{ln['subject']}] {ln['title']}** (`sim={ln['score']:.2f}`{reason}) → "
                f"[Summary/Doc]({target_url}){pack_str}"
            )
        sec.append(SEMANTIC_HEADER_END)
        p.write_text(clean + "\n" + "\n".join(sec) + "\n", encoding="utf-8")

def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]:
    if not hot_core_items:
        (OUT_DIR / "hot-core.md").write_text(
            "# Tier 1: Core Knowledge\nNo core files configured yet.\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    priority_names = {
        "mentor profile": 0,
        "weak areas & mistake radar": 1,
        "mock scoreboard": 2,
        "semantic synthesis": 3,
        "preparation timeline": 4,
    }
    ordered = sorted(
        hot_core_items,
        key=lambda x: (priority_names.get(x.get("title", "").lower(), 50), x["path"].as_posix()),
    )

    chunks, current_blocks, current_size = [], [], 0
    for item in ordered:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        b_size = utf8_len(block)
        if current_blocks and (current_size + b_size > MAX_PART_BYTES - 500):
            chunks.append(current_blocks)
            current_blocks, current_size = [], 0
        current_blocks.append(block)
        current_size += b_size
    if current_blocks:
        chunks.append(current_blocks)

    urls: list[str] = []
    total = len(chunks)
    for idx, blocks in enumerate(chunks, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Tier 1: Core Knowledge (Part {idx}/{total})\n" if total > 1 else "# Tier 1: Core Knowledge\n"
        (OUT_DIR / fname).write_text(header + "".join(blocks), encoding="utf-8")
        urls.append(f"{RAW_BASE}/_ai_bundles/{fname}")
    return urls

def write_cold_chunks(
    group_name: str, items: list[dict], graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> tuple[list[dict], dict[str, list[str]]]:
    chunks, current_blocks, current_meta, current_size = [], [], [], 0
    for item in items:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        block_size = utf8_len(block)
        if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1500):
            chunks.append((current_blocks, current_meta))
            current_blocks, current_meta, current_size = [], [], 0
        current_blocks.append(block)
        current_meta.append(item)
        current_size += block_size
    if current_blocks:
        chunks.append((current_blocks, current_meta))

    written = []
    doc_cold_map: dict[str, list[str]] = {}
    for idx, (blocks, metas) in enumerate(chunks, start=1):
        suffix = f"-part{idx}" if len(chunks) > 1 else ""
        doc_ids = [m["path"].as_posix() for m in metas]
        cross_links = aggregate_inter_urls(doc_ids, "", graph, doc_to_pack_urls)
        link_lines = []
        if cross_links:
            link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
            for ln in cross_links:
                shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                link_lines.append(f"- [{ln['subject']}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}")
            link_lines.append("")

        content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "\n".join(link_lines) + "".join(blocks)
        short_hash = hashlib.md5(content.encode("utf-8")).hexdigest()[:8]
        filename = f"cold-{group_name}{suffix}.{short_hash}.md"
        (COLD_DIR / filename).write_text(content, encoding="utf-8")
        url = f"{RAW_BASE}/_ai_bundles/cold/{filename}"

        titles, prompts, sections, previews = [], [], [], []
        per_doc_details = []
        seen_rel = set()
        for m in metas:
            rel_str = m["path"].as_posix()
            doc_cold_map.setdefault(rel_str, [])
            if url not in doc_cold_map[rel_str]:
                doc_cold_map[rel_str].append(url)

            d = m["updated_date"].isoformat() if m.get("updated_date") else ""
            lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
            full_t = f"{lbl} ({d})" if d else lbl
            if full_t not in titles:
                titles.append(full_t)
            prompts.extend(m.get("prompts", []))
            sections.extend(m.get("sections", []))
            if m.get("preview"):
                previews.append(m["preview"])

            if rel_str not in seen_rel:
                seen_rel.add(rel_str)
                per_doc_details.append({
                    "title": full_t,
                    "prompts": m.get("prompts", [])[:2],
                    "sections": m.get("sections", [])[:4],
                })

        written.append(
            {
                "url": url,
                "group": group_name,
                "bundle_name": f"{group_name}{suffix}",
                "kb_size": utf8_len(content) / 1024.0,
                "titles": titles,
                "prompts": list(dict.fromkeys(prompts))[:10],
                "sections": list(dict.fromkeys(sections))[:12],
                "preview": previews[0] if previews else "",
                "per_doc_details": per_doc_details,
            }
        )
    return written, doc_cold_map

def write_semantic_bundles(
    graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict
) -> list[dict]:
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    docs_meta = graph.get("docs", {})
    clusters = graph.get("clusters", [])
    duplicates = graph.get("duplicates", [])
    chats_j = journal.get("chats", {})

    cluster_outputs = []
    llms_sem_lines = [
        "# Inter-URL Semantic Concept Index",
        f"> Updated `{graph.get('updated_at', TODAY.isoformat())}` | Cross-Folder Clusters: {len(clusters)}",
        "> Use these URLs when a question spans multiple folders or dates.",
        "",
        "## Semantic Concept Clusters",
    ]

    for cl in clusters:
        slug = cl["slug"]
        rel_pack = f"_ai_bundles/semantic/{slug}.md"
        pack_url = f"{RAW_BASE}/{rel_pack}"

        pack_lines = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            f"> Cluster URL: {pack_url}",
            "",
        ]
        source_packs_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_j.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            p_urls = doc_to_pack_urls.get(did, [])
            dist_url = dm.get("distilled_url") or dm.get("raw_url")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"]
            if p_urls:
                u_parts.append(f"[Full Pack]({p_urls[0]})")
                source_packs_seen.add(p_urls[0])
            block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            block_txt = "\n".join(block)

            if utf8_len("\n".join(pack_lines) + block_txt) <= MAX_SEMANTIC_PACK_BYTES:
                pack_lines.append(block_txt)

        (SEMANTIC_DIR / f"{slug}.md").write_text("\n".join(pack_lines), encoding="utf-8")

        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | folders: {', '.join(cl['subjects'])}): {pack_url}"
        )
        if source_packs_seen:
            llms_sem_lines.append(f"  - Source Packs: {', '.join(sorted(source_packs_seen)[:4])}")

        cluster_outputs.append({
            "cluster_id": cl["cluster_id"],
            "slug": slug,
            "label": cl["label"],
            "subjects": cl["subjects"],
            "concepts": cl["concepts"],
            "size": cl["size"],
            "url": pack_url,
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(source_packs_seen),
        })

    if duplicates:
        llms_sem_lines.extend(["", "## Cross-Folder Near-Duplicate Alerts (Avoid Double-Loading)"])
        for dup in duplicates[:15]:
            llms_sem_lines.append(f"- `{dup['a']}` <-> `{dup['b']}` (sim={dup['score']:.2f})")

    (OUT_DIR / "llms-semantic.txt").write_text("\n".join(llms_sem_lines) + "\n", encoding="utf-8")
    return cluster_outputs

def write_2level_llms_index(
    cold_groups: dict[str, list[dict]],
    hot_core_urls: list[str],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    semantic_clusters: list[dict],
) -> dict[str, list[str]]:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    doc_to_cold_urls: dict[str, list[str]] = {}
    master_group_blocks: list[str] = []

    for group_name, items in sorted(cold_groups.items()):
        entries, g_map = write_cold_chunks(group_name, items, graph, doc_to_pack_urls)
        for rel_k, urls_v in g_map.items():
            doc_to_cold_urls.setdefault(rel_k, [])
            for u in urls_v:
                if u not in doc_to_cold_urls[rel_k]:
                    doc_to_cold_urls[rel_k].append(u)

        entry_blocks = []
        for ent in entries:
            el = [f"- URL: {ent['url']} ({ent['kb_size']:.1f} KB)", f"  Topic Group: {ent['bundle_name']}"]
            for doc_det in ent["per_doc_details"]:
                el.append(f"  - File: {doc_det['title']}")
                if doc_det["prompts"]:
                    el.append(f"    Questions: {' | '.join(doc_det['prompts'])}")
                if doc_det["sections"]:
                    el.append(f"    Sections: {' | '.join(doc_det['sections'])}")
            if ent["preview"]:
                el.append(f"  Preview: {ent['preview']}")
            el.append("")
            entry_blocks.append("\n".join(el))

        shards: list[list[str]] = []
        cur, cur_size = [], 0
        header_base = [
            f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s))",
            "# Output ONLY the 1 to 8 most relevant Cold Bundle URLs below for the user's question.",
            "",
        ]
        header_bytes = utf8_len("\n".join(header_base)) + 16
        for blk in entry_blocks:
            b_size = utf8_len(blk) + 2
            if cur and (header_bytes + cur_size + b_size > MAX_INDEX_BYTES):
                shards.append(cur)
                cur, cur_size = [], 0
            cur.append(blk)
            cur_size += b_size
        if cur:
            shards.append(cur)

        topic_urls: list[str] = []
        for s_idx, blks in enumerate(shards, start=1):
            suffix = f"-p{s_idx}" if len(shards) > 1 else ""
            fname = f"llms-{group_name}{suffix}.txt"
            (TOPICS_DIR / fname).write_text("\n".join(header_base + blks), encoding="utf-8")
            topic_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{fname}")

        sample_titles = []
        for ent in entries:
            for t in ent["titles"]:
                base_t = re.sub(r"\s*\[Part \d+/\d+.*?\]", "", t)
                if base_t not in sample_titles:
                    sample_titles.append(base_t)
                if len(sample_titles) >= 5:
                    break
            if len(sample_titles) >= 5:
                break

        g_lines = [
            f"## Group: `{group_name}` ({len(entries)} cold bundle(s))",
            f"- Topic Index: {' | '.join(topic_urls)}",
        ]
        if sample_titles:
            g_lines.append(f"- Includes: {', '.join(sample_titles)}")
        g_lines.append("")
        master_group_blocks.append("\n".join(g_lines))

    master_header = [
        "# Knowledge Base Master Directory (2-Level + Semantic Index)",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"# 1-Turn Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. For cross-folder topics or concepts, pick Semantic Cluster URLs from `llms-semantic.txt`; otherwise pick matching Topic Index URL(s) (`llms-*.txt`) below.",
        "2. In Turn 2, read that Topic Index or Semantic Cluster to load the exact 1 to 8 URLs.",
        "",
        f"## Tier 2 Topic Sub-Indexes ({len(cold_groups)} groups)",
        "",
    ]

    master_text = "\n".join(master_header + master_group_blocks)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        compact_blocks = [re.sub(r"\n- Includes:.*", "", b) for b in master_group_blocks]
        master_text = "\n".join(master_header + compact_blocks)

    (OUT_DIR / "llms.txt").write_text(master_text, encoding="utf-8")
    Path("llms.txt").write_text(master_text, encoding="utf-8")
    return doc_to_cold_urls

def write_pack_topic_index(pack_name: str, pack_title: str, part_entries: list[dict]) -> list[str]:
    entry_blocks = []
    total = len(part_entries)
    for idx, ent in enumerate(part_entries, start=1):
        el = [
            f"- URL: {ent['url']}",
            f"  Part: {idx}/{total}",
            f"  Files/Parts: {' | '.join(ent['titles'])}",
        ]
        if ent["prompts"]:
            el.append(f"  User Questions: {' | '.join(ent['prompts'])}")
        if ent["sections"]:
            el.append(f"  Topics/Chapters: {' | '.join(ent['sections'])}")
        if ent["preview"]:
            el.append(f"  Preview: {ent['preview']}")
        el.append("")
        entry_blocks.append("\n".join(el))

    chunks, cur, cur_size = [], [], 0
    for blk in entry_blocks:
        b_size = utf8_len(blk)
        if cur and (cur_size + b_size > MAX_INDEX_BYTES):
            chunks.append(cur)
            cur, cur_size = [], 0
        cur.append(blk)
        cur_size += b_size
    if cur:
        chunks.append(cur)

    index_urls = []
    for idx, blks in enumerate(chunks, start=1):
        suffix = f"-p{idx}" if len(chunks) > 1 else ""
        fname = f"{pack_name}-index{suffix}.md"
        header = [
            f"# Topic Index: {pack_title} ({total} Parts)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 8 most relevant Part URLs below for the user's question.",
            "",
        ]
        (PACKS_DIR / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{fname}")
    return index_urls

def write_static_packs(
    pack_items: dict[str, list[dict]], pack_meta: dict[str, dict], graph: dict
) -> tuple[dict[str, list[str]], dict[str, list[str]], dict[str, list[str]], dict[str, list[dict]]]:
    pack_urls: dict[str, list[str]] = {}
    pack_index_urls: dict[str, list[str]] = {}
    doc_to_pack_urls: dict[str, list[str]] = {}
    pack_related_urls: dict[str, list[dict]] = {}

    planned_chunks: dict[str, list[tuple[list[str], list[dict], str, str]]] = {}
    for pack_name, items in sorted(pack_items.items()):
        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in items:
            block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
            block_size = utf8_len(block)
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1400):
                chunks.append((current_blocks, current_meta))
                current_blocks, current_meta, current_size = [], [], 0
            current_blocks.append(block)
            current_meta.append(item)
            current_size += block_size
        if current_blocks:
            chunks.append((current_blocks, current_meta))

        urls = []
        pack_entries = []
        for idx, (blocks, metas) in enumerate(chunks, start=1):
            filename = f"{pack_name}-p{idx}.md"
            url = f"{RAW_BASE}/_ai_bundles/packs/{filename}"
            urls.append(url)
            pack_entries.append((blocks, metas, filename, url))
            for m in metas:
                rel_str = m["path"].as_posix()
                doc_to_pack_urls.setdefault(rel_str, [])
                if url not in doc_to_pack_urls[rel_str]:
                    doc_to_pack_urls[rel_str].append(url)

        pack_urls[pack_name] = urls
        planned_chunks[pack_name] = pack_entries

    for pack_name, pack_entries in planned_chunks.items():
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}

        for idx, (blocks, metas, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            cross_links = aggregate_inter_urls(doc_ids, url, graph, doc_to_pack_urls)
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            link_lines = []
            if cross_links:
                link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
                for ln in cross_links:
                    kind = "Pack" if ln["is_pack"] else "Doc"
                    shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                    link_lines.append(
                        f"- [{ln['subject']} · {kind}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}"
                    )
                link_lines.append("")

            content = f"# Subject Pack: {pack_name} (Part {idx}/{total})\n" + "\n".join(link_lines) + "".join(blocks)
            (PACKS_DIR / filename).write_text(content, encoding="utf-8")

            titles, prompts, sections, previews = [], [], [], []
            for m in metas:
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
                full_t = f"{lbl} ({d})" if d else lbl
                if full_t not in titles:
                    titles.append(full_t)
                prompts.extend(m.get("prompts", []))
                sections.extend(m.get("sections", []))
                if m.get("preview"):
                    previews.append(m["preview"])

            part_entries.append(
                {
                    "url": url,
                    "titles": titles,
                    "prompts": list(dict.fromkeys(prompts))[:6],
                    "sections": list(dict.fromkeys(sections))[:8],
                    "preview": previews[0] if previews else "",
                }
            )

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT:
            pack_title = pack_meta.get(pack_name, {}).get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, pack_title, part_entries)
        else:
            pack_index_urls[pack_name] = []

    return pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls

def build_hot_recent_text(
    recent_docs: list[dict],
    distilled_by_source: dict[str, dict],
    doc_to_pack_urls: dict[str, list[str]],
    doc_to_cold_urls: dict[str, list[str]],
) -> str:
    if not recent_docs:
        return f"# Tier 1: Recent Changes\nNo files updated in the last {RECENT_DAYS} days.\n"

    recent_docs.sort(key=lambda x: (x["sort_d"], -x["body_bytes"]), reverse=True)

    header = (
        f"# Tier 1: Recent Distilled Summaries + Activity Digest (Last {RECENT_DAYS} Days)\n"
        f"Covers {len(recent_docs)} recently updated file(s) with distilled takeaways and direct Pack/Cold links.\n\n"
        "## Recent Activity Digest\n\n"
    )
    digest_blocks: list[str] = []
    cur_bytes = utf8_len(header)

    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        kb_sz = doc["body_bytes"] / 1024.0
        d_str = doc["sort_d"].isoformat() if doc["sort_d"] != date.min else "recent"
        packs = doc_to_pack_urls.get(rel_str, [])
        colds = doc_to_cold_urls.get(rel_str, [])

        lines = [f"- **{doc['title']}** (`{rel_str}`, {kb_sz:.1f} KB, Updated: {d_str})"]
        if packs:
            p_ref = packs[0] if len(packs) == 1 else f"{packs[0]} .. ({len(packs)} parts)"
            lines.append(f"  - Pack: {p_ref}")
        if colds:
            c_ref = colds[0] if len(colds) == 1 else f"{colds[0]} .. ({len(colds)} bundles)"
            lines.append(f"  - Cold: {c_ref}")
        if doc["prompts"]:
            lines.append(f"  - Prompts: {' | '.join(doc['prompts'][:2])}")
        elif doc["sections"]:
            lines.append(f"  - Sections: {', '.join(doc['sections'][:4])}")

        blk = "\n".join(lines) + "\n"
        if cur_bytes + utf8_len(blk) > MAX_RECENT_DIGEST_BYTES and digest_blocks:
            digest_blocks.append(f"\n_...and {len(recent_docs) - len(digest_blocks)} more recent files (see `llms.txt`)._\n")
            break
        digest_blocks.append(blk)
        cur_bytes += utf8_len(blk)

    inline_blocks: list[str] = []
    inline_header = "\n## Recent Distilled & Compact Notes (Full Inline)\n"
    inline_bytes = utf8_len(inline_header)
    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        dist = distilled_by_source.get(rel_str)
        if dist and dist["body_bytes"] <= 10_000:
            blk = format_file_block(dist["path"], dist["body"])
        elif doc["body_bytes"] <= MAX_RECENT_FILE_BYTES:
            blk = format_file_block(doc["path"], doc["body"])
        else:
            continue

        b_size = utf8_len(blk)
        if cur_bytes + inline_bytes + b_size > MAX_RECENT_TOTAL_BYTES:
            break
        inline_blocks.append(blk)
        inline_bytes += b_size

    out = [header + "".join(digest_blocks)]
    if inline_blocks:
        out.append(inline_header + "".join(inline_blocks))
    return "".join(out)

def build_search_index(graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict) -> list[dict]:
    docs_meta = graph.get("docs", {})
    neighbors = graph.get("neighbors", {})
    chats_j = journal.get("chats", {})

    items = []
    for doc_id, dm in docs_meta.items():
        jrec = chats_j.get(doc_id, {})
        nbs = []
        for nb in neighbors.get(doc_id, [])[:5]:
            p_urls = doc_to_pack_urls.get(nb["doc_id"], [])
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": p_urls[0] if p_urls else (nb.get("target_url") or nb.get("raw_url")),
            })
        p_urls = doc_to_pack_urls.get(doc_id, [])
        items.append({
            "doc_id": doc_id,
            "type": dm.get("doc_type", "chat"),
            "subject": dm.get("subject", "miscellaneous"),
            "title": dm.get("title", doc_id),
            "date": dm.get("date", ""),
            "concepts": dm.get("concepts", []),
            "summary": jrec.get("summary") or dm.get("summary", ""),
            "pack_url": p_urls[0] if p_urls else "",
            "distilled_url": dm.get("distilled_url", ""),
            "raw_url": dm.get("raw_url", ""),
            "related": nbs,
        })

    (OUT_DIR / "search-index.json").write_text(
        json.dumps({"updated_at": TODAY.isoformat(), "items": items}, ensure_ascii=False),
        encoding="utf-8",
    )
    return items

def build_journey_payload(journal: dict) -> dict:
    chats = journal.get("chats", {})
    mistakes = []
    mocks = []
    topic_counts: dict[str, int] = {}
    error_counts: dict[str, int] = {}

    for rel, rec in chats.items():
        for m in rec.get("mistakes", []):
            subj = (m.get("subject") or rec.get("subject") or "General").strip()
            topic = (m.get("topic") or "General").strip()
            err = (m.get("error") or "Review").strip()
            mistakes.append({
                "date": rec.get("date", ""),
                "subject": subj,
                "topic": topic,
                "platform": m.get("platform", "Self"),
                "error": err,
                "action": m.get("action", ""),
                "title": rec.get("title", rel),
            })
            key = f"{subj} -> {topic}"
            topic_counts[key] = topic_counts.get(key, 0) + 1
            error_counts[err] = error_counts.get(err, 0) + 1

        for mk in rec.get("mocks", []):
            mocks.append({
                "date": rec.get("date", ""),
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
            })

    prelims_days = (date(2027, 8, 15) - TODAY).days
    mains_days = (date(2027, 9, 20) - TODAY).days

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats),
        "mistakes": sorted(mistakes, key=lambda x: x["date"], reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": sorted(topic_counts.items(), key=lambda x: x[1], reverse=True)[:12],
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }

HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>AI KB — 1-Tap Packs, Semantic & SBI PO 2027</title>
  <style>
    :root {
      --bg: #0b1020; --card: #141b2d; --card2: #1b243b; --border: #283454;
      --text: #eef2ff; --muted: #94a3b8; --accent: #3b82f6; --ok: #10b981; --warn: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg); color: var(--text); padding: 14px 12px 96px;
    }
    .wrap { max-width: 860px; margin: 0 auto; }
    h1 { font-size: 1.25rem; margin: 0 0 4px; }
    .sub { font-size: 0.84rem; color: var(--muted); margin-bottom: 12px; }
    .mode-nav { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
    .mode-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 8px 12px; border-radius: 10px; font-size: 0.84rem; font-weight: 600; cursor: pointer;
    }
    .mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .quick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .chip {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 6px 10px; border-radius: 999px; font-size: 0.8rem; cursor: pointer; white-space: nowrap;
    }
    .chip.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
    .chip.ok { background: var(--ok); border-color: var(--ok); color: #052e16; font-weight: 600; }
    .search {
      width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--card); color: var(--text); font-size: 0.95rem; margin-bottom: 10px;
    }
    .tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 8px; margin-bottom: 10px; }
    .section-title {
      font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.06em;
      color: #93c5fd; margin: 16px 2px 8px; font-weight: 700;
    }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 12px;
      padding: 11px 12px; margin-bottom: 9px;
    }
    .card.selected { border-color: var(--accent); background: var(--card2); }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .title { font-size: 0.96rem; font-weight: 600; line-height: 1.3; }
    .meta { font-size: 0.78rem; color: var(--muted); margin-top: 4px; line-height: 1.35; }
    .badge {
      display: inline-block; font-size: 0.72rem; padding: 2px 7px; border-radius: 999px;
      background: #1e293b; color: #cbd5e1; margin-right: 6px;
    }
    .badge.idx { background: #312e81; color: #c7d2fe; border: 1px solid #4f46e5; }
    .btns { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
    button {
      border: 1px solid var(--border); background: #223052; color: #fff;
      padding: 7px 11px; border-radius: 8px; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    }
    button.copy-btn { background: var(--accent); border-color: var(--accent); }
    button.copy-btn.idx-btn { background: #4f46e5; border-color: #6366f1; }
    button.copy-btn.copied { background: var(--ok); border-color: var(--ok); color: #052e16; }
    button.sel-btn.on { background: #1d4ed8; border-color: #60a5fa; }
    details { margin-top: 8px; }
    summary { font-size: 0.78rem; color: var(--muted); cursor: pointer; }
    .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
    .part-btn { background: #0f172a; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px; }
    .batch-btn { background: #1e293b; border-color: #475569; font-size: 0.75rem; padding: 5px 9px; border-radius: 6px; }
    .rel-list { margin: 6px 0 0; padding-left: 16px; font-size: 0.78rem; color: var(--muted); }
    .rel-list a { color: #93c5fd; text-decoration: none; }
    .hidden { display: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .stat-num { font-size: 1.45rem; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { text-align: left; padding: 7px; border-bottom: 1px solid var(--border); }
    .bar {
      position: fixed; left: 0; right: 0; bottom: 0; background: #0f172a;
      border-top: 1px solid var(--border); padding: 10px 12px; display: none;
      align-items: center; justify-content: space-between; gap: 10px; z-index: 20;
    }
    .bar.show { display: flex; }
    .bar-info { font-size: 0.84rem; }
    .bar-info.over { color: #fca5a5; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>AI KB — 1-Tap Subject Packs & Inter-URL Semantic</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Semantic Search</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey & Mistakes</button>
    </div>

    <section id="view-packs">
      <input class="search" id="searchBox" type="search" placeholder="Search subject, chapter, or chat..." />
      <div class="tabs" id="subjectTabs"></div>
      <div id="listRoot"></div>
    </section>

    <section id="view-semantic" class="hidden">
      <input class="search" id="semanticSearchBox" type="search" placeholder="Filter cross-folder semantic clusters..." />
      <div id="semanticRoot"></div>
    </section>

    <section id="view-search" class="hidden">
      <input class="search" id="docSearchBox" type="search" placeholder="Search concepts, formulas, Oliveboard, Apps Script across all folders..." />
      <div id="docSearchRoot"></div>
    </section>

    <section id="view-journey" class="hidden">
      <div class="stats-grid" id="journeyStats"></div>
      <div class="section-title">Top Recurring Weak Topics</div>
      <div class="card" id="weakTopicsBox"></div>
      <div class="section-title">Recent Mistakes & Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo"></div>
    <div class="btns">
      <button id="mixClearBtn">Clear</button>
      <button class="copy-btn" id="mixCopyBtn">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById('kb-data').textContent);
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const DISCOVERY_LINE = "Read the Master Knowledge Base Index via URL context and output only the matching Semantic Cluster, Topic Index (`llms-*.txt`), or Cold Bundle URLs for my question.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;
    let activeSubject = "all";
    const selected = new Set();
    let visibleClusters = [];
    let visibleSearchItems = [];

    function esc(s) {
      return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function copyText(text, btn, labelAfter) {
      const done = () => {
        if (!btn) return;
        const orig = btn.textContent;
        btn.textContent = labelAfter || "Copied!";
        btn.classList.add("copied", "ok");
        setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied", "ok"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }

    function effectiveUrls(p) {
      return (p.index_urls && p.index_urls.length > 0) ? p.index_urls : p.urls;
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      if (selected.size === 0) { bar.classList.remove("show"); return; }
      let totalUrls = 0;
      DATA.packs.forEach(p => { if (selected.has(p.name)) totalUrls += effectiveUrls(p).length; });
      bar.classList.add("show");
      info.textContent = `Selected: ${selected.size} pack(s) • ${totalUrls} / 20 URLs`;
      info.classList.toggle("over", totalUrls > 20);
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
      });
    });

    function renderQuick() {
      document.getElementById("subInfo").textContent =
        `${DATA.repo} • ${DATA.packs.length} pack(s) • ${(DATA.semantic_clusters || []).length} semantic clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\n") : DATA.quick.core;
      const items = [
        { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\n" + DISCOVERY_LINE },
        { label: "Copy llms-semantic.txt", text: DATA.quick.semantic + "\n" + DISCOVERY_LINE },
        { label: "Copy Core + Recent", text: coreJoined + "\n" + DATA.quick.recent + "\n" + PROMPT_LINE },
        { label: "Copy Core Only", text: coreJoined + "\n" + PROMPT_LINE }
      ];
      items.forEach(it => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {};
      DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; });
      const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({
        slug: s.slug,
        label: `${s.label} (${counts[s.slug] || 0})`
      }))];
      all.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function renderList() {
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      });

      const groups = new Map();
      filtered.forEach(p => {
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      });

      if (groups.size === 0) {
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${subjObj.label} yet. Create a "${subjObj.label}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }

      groups.forEach((packs, subjLabel) => {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${subjLabel} (${packs.length})`;
        root.appendChild(h);

        packs.forEach(p => {
          const isLarge = p.index_urls && p.index_urls.length > 0;
          const card = document.createElement("div");
          card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div");
          row.className = "row";

          const left = document.createElement("div");
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = p.title;
          left.appendChild(title);

          const meta = document.createElement("div");
          meta.className = "meta";
          const badge = document.createElement("span");
          badge.className = "badge" + (isLarge ? " idx" : "");
          badge.textContent = isLarge
            ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)`
            : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`;
          meta.appendChild(badge);
          const sumSpan = document.createElement("span");
          sumSpan.textContent = p.summary;
          meta.appendChild(sumSpan);
          left.appendChild(meta);

          const btns = document.createElement("div");
          btns.className = "btns";

          const selBtn = document.createElement("button");
          selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : "");
          selBtn.textContent = selected.has(p.name) ? "✓" : "+";
          selBtn.onclick = () => {
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          };

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {
            const txt = isLarge
              ? (p.index_urls.join("\n") + "\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\n") + "\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          };

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);

          const rels = p.related_urls || [];
          if (!isLarge && rels.length > 0 && p.urls.length + rels.length <= 20) {
            const relBtn = document.createElement("button");
            relBtn.textContent = "+Links";
            relBtn.title = "Copy Pack URLs + Top Inter-URL Semantic Neighbors";
            relBtn.onclick = () => {
              const allU = [...new Set([...p.urls, ...rels.map(r => r.url)])].slice(0, 20);
              copyText(allU.join("\n") + "\n" + PROMPT_LINE, relBtn, "Copied!");
            };
            btns.appendChild(relBtn);
          }

          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1 || rels.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches, parts & ${rels.length} semantic link(s)`
              : `Parts (${p.urls.length}) & ${rels.length} semantic link(s)`;
            det.appendChild(sum);

            if (isLarge) {
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${start + 1}–P${end}`;
                bb.onclick = () => copyText(slice.join("\n") + "\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }
              det.appendChild(batchDiv);
            }

            if (p.urls.length > 1) {
              const partsDiv = document.createElement("div");
              partsDiv.className = "parts";
              p.urls.forEach((u, idx) => {
                const pb = document.createElement("button");
                pb.className = "part-btn";
                pb.textContent = `P${idx + 1}`;
                pb.onclick = () => copyText(u + "\n" + PROMPT_LINE, pb, "✓");
                partsDiv.appendChild(pb);
              });
              det.appendChild(partsDiv);
            }

            if (rels.length > 0) {
              const ul = document.createElement("ul");
              ul.className = "rel-list";
              rels.forEach(r => {
                const li = document.createElement("li");
                li.innerHTML = `[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim=${Number(r.score).toFixed(2)})`;
                ul.appendChild(li);
              });
              det.appendChild(ul);
            }
            card.appendChild(det);
          }

          root.appendChild(card);
        });
      });
    }

    function copySemanticCluster(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      copyText(c.url + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySemanticBundle(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      const bundle = [...new Set([c.url, ...(c.source_pack_urls || []).slice(0, 5)])].slice(0, 20);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySearchBundle(idx, btn) {
      const it = visibleSearchItems[idx];
      if (!it) return;
      const primary = it.pack_url || it.distilled_url || it.raw_url;
      const bundle = [...new Set([primary, ...(it.related || []).map(r => r.url)].filter(Boolean))].slice(0, 8);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function renderSemanticClusters() {
      const q = document.getElementById("semanticSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("semanticRoot");
      visibleClusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return (c.label + " " + c.subjects.join(" ") + " " + c.concepts.join(" ")).toLowerCase().includes(q);
      });
      root.innerHTML = visibleClusters.map((c, idx) => `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta">${c.size} linked docs • Folders: ${esc(c.subjects.join(", "))}</div>
              <div class="meta">${c.concepts.slice(0, 6).map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>
            </div>
            <div class="btns">
              <button class="copy-btn" onclick="copySemanticCluster(${idx}, this)">Copy Cluster</button>
              <button onclick="copySemanticBundle(${idx}, this)">+Source Packs</button>
            </div>
          </div>
        </div>
      `).join("") || '<div class="card meta">No semantic clusters built yet. Run workflow once to generate.</div>';
    }

    function renderDocSearch() {
      const q = document.getElementById("docSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("docSearchRoot");
      const terms = q ? q.split(/\s+/) : [];
      const scored = (DATA.search_items || []).map(it => {
        const hay = (it.title + " " + it.subject + " " + (it.concepts || []).join(" ") + " " + (it.summary || "")).toLowerCase();
        let score = 0;
        if (!terms.length) score = 1;
        else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
        return { it, score };
      }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);

      visibleSearchItems = scored.map(x => x.it);
      root.innerHTML = visibleSearchItems.map((it, idx) => {
        const rels = (it.related || []).slice(0, 3).map(r =>
          `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${Number(r.score).toFixed(2)})</li>`
        ).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">[${esc(it.subject)}] ${esc(it.title)}</div>
                <div class="meta">${esc(it.date)} • ${(it.concepts || []).slice(0, 5).map(c => `<span class="badge">${esc(c)}</span>`).join("")}</div>
                <div class="meta">${esc((it.summary || "").slice(0, 190))}</div>
                ${rels ? `<ul class="rel-list">${rels}</ul>` : ""}
              </div>
              <div class="btns">
                <button class="copy-btn" onclick="copySearchBundle(${idx}, this)">Copy + Related</button>
              </div>
            </div>
          </div>
        `;
      }).join("") || '<div class="card meta">No matching notes found.</div>';
    }

    function renderJourney() {
      const j = DATA.journey || { prelims_days: 0, mains_days: 0, total_distilled: 0, mistakes: [], mocks: [], top_topics: [] };
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (Aug 2027)</div><div class="stat-num" style="color:#60a5fa;">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (Sep 2027)</div><div class="stat-num" style="color:var(--warn);">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num" style="color:var(--ok);">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>
      `;
      document.getElementById("weakTopicsBox").innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join("")
        : '<span class="meta">No [TRACK] items logged yet.</span>';

      document.getElementById("mistakesTable").innerHTML =
        "<tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

      document.getElementById("mocksTable").innerHTML =
        "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>" +
        (j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
    }

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("semanticSearchBox").addEventListener("input", renderSemanticClusters);
    document.getElementById("docSearchBox").addEventListener("input", renderDocSearch);
    document.getElementById("mixClearBtn").onclick = () => { selected.clear(); updateMixBar(); renderList(); };
    document.getElementById("mixCopyBtn").onclick = () => {
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {
        if (selected.has(p.name)) {
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }
      });
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\n") + "\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    };

    try {
      renderQuick();
      renderTabs();
      renderList();
      renderSemanticClusters();
      renderDocSearch();
      renderJourney();
    } catch (err) {
      document.getElementById("subInfo").textContent = "Render error: " + err.message;
    }
  </script>
</body>
</html>
"""

def build_one_tap_html(data_payload: dict) -> str:
    safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/")
    return HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    shutil.rmtree(SEMANTIC_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})

    git_recent_dates = get_git_recent_dates(RECENT_DAYS)
    hot_core_items = []
    recent_docs = []
    distilled_by_source: dict[str, dict] = {}
    cold_groups: dict[str, list[dict]] = {}
    auto_packs: dict[str, list[dict]] = {}
    pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str):
        if pname not in pack_meta:
            pack_meta[pname] = {
                "subject_slug": subj_slug,
                "subject_label": subj_label,
                "title": title,
                "sort_key": sort_key,
                "files": [],
            }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str):
        register_pack_meta(pname, subj_slug, subj_label, title, sort_key)
        if source_title and source_title not in pack_meta[pname]["files"]:
            pack_meta[pname]["files"].append(source_title)
        auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [
        p for d in (Path("kb"),) if d.exists()
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    ]
    multi_root_kb_books = len(root_kb_books) > 1

    distilled_to_source = {
        rec.get("distilled_path"): rel_p
        for rel_p, rec in journal.get("chats", {}).items()
        if rec.get("distilled_path")
    }

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            parts = path.parts

            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*(.+?)\s*-->", raw_text)
                m_src_line = re.search(r"-\s*\*\*Source:\*\*\s*`([^`]+)`", raw_text)
                rel_dist = path.as_posix()
                src_rel = (
                    m_src.group(1).strip() if m_src
                    else (m_src_line.group(1).strip() if m_src_line
                          else distilled_to_source.get(rel_dist, f"chats/{path.relative_to(root_dir).as_posix()}"))
                )
                clean_body = re.sub(
                    rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                    "\n",
                    body,
                )
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", clean_body, flags=re.MULTILINE).strip()
                info = extract_doc_info(path, clean_body)
                distilled_by_source[src_rel] = {
                    "path": path,
                    "body": clean_body,
                    "body_bytes": utf8_len(clean_body),
                    "title": info["title"],
                }
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "title": info["title"],
                    "updated_date": info["updated_date"],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "preview": info["preview"],
                }
                add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"])
                if len(parts) > 2:
                    sub_slug, sub_label = normalize_subject(parts[1], "miscellaneous")
                    pname = f"distilled-{sub_slug}"
                    add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"])
                continue

            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE))
            known_chapters = [] if is_chat_doc else extract_toc_chapters(body)
            top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = (
                root_dir.name == "core"
                or (root_dir.name == "kb" and len(parts) > 2 and parts[1] == "core")
                or meta.get("tier") == "hot"
            )

            body_bytes = utf8_len(body)
            if top_info["updated_date"] is not None:
                is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS
                sort_d = top_info["updated_date"]
            elif path in git_recent_dates:
                is_recent = True
                sort_d = git_recent_dates[path]
            else:
                is_recent = False
                sort_d = date.min

            if is_recent:
                recent_docs.append({
                    "path": path,
                    "title": top_info["title"],
                    "body": body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": top_info["prompts"],
                    "sections": top_info["sections"],
                })

            if is_hot:
                for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1):
                    hot_core_items.append(
                        {
                            "path": path,
                            "body": part_body,
                            "part_label": f"[Part {idx}]" if idx > 1 else "",
                            "title": top_info["title"],
                            "updated_date": top_info["updated_date"],
                            "prompts": top_info["prompts"],
                            "sections": top_info["sections"],
                            "preview": top_info["preview"],
                        }
                    )
                continue

            if root_dir.name == "chats":
                if len(parts) > 2:
                    group_key = sanitize_slug(parts[1])
                elif top_info["updated_date"] is not None:
                    group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"
                else:
                    group_key = "chats-general"
            else:
                raw_sub = parts[1] if len(parts) > 2 else "general"
                group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "general-awareness")
                    book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-"
                else:
                    subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness")
                    book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug)
                ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_label = f"[Part {idx}/{total_parts} — {ch['title']}]"
                    part_info = extract_doc_info(
                        path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters
                    )
                    item = {
                        "path": path,
                        "body": ch["text"],
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500)
                total_parts = len(body_parts)
                for idx, part_body in enumerate(body_parts, start=1):
                    part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else ""
                    part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"])
                    item = {
                        "path": path,
                        "body": part_body,
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if sub_pack:
                        add_pack_item(
                            sub_pack, subj_slug, subj_label,
                            sub_title, sub_sort,
                            item, top_info["title"],
                        )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs)
    if hot_core_items:
        all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {}
    if PACKS_CONFIG.exists():
        cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8"))
        for custom_name, patterns in cfg.items():
            matched_items = []
            for src_name, src_items in sorted(all_pack_sources.items()):
                if any(fnmatch(src_name, pat) for pat in patterns):
                    matched_items.extend(src_items)
            if matched_items:
                cname = f"custom-{sanitize_slug(custom_name)}"
                custom_packs[cname] = matched_items
                register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}")
                pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs, **custom_packs}
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(combined_packs, pack_meta, graph)

    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    search_items = build_search_index(graph, doc_to_pack_urls, journal)

    ordered_pack_names = sorted(pack_urls.keys(), key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [
        "# 1-Turn Dynamic Packs (Grouped by Subject)",
        "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.",
        "",
    ]
    by_subject_lines: dict[str, list[str]] = {}
    current_subject = None

    for pname in ordered_pack_names:
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        meta_p = pack_meta[pname]
        s_slug = meta_p["subject_slug"]
        s_label = meta_p["subject_label"]

        if s_label != current_subject:
            pack_lines.append("# ========================================")
            pack_lines.append(f"# SUBJECT: {s_label}")
            pack_lines.append("# ========================================")
            pack_lines.append("")
            current_subject = s_label

        if idx_urls:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)",
                *idx_urls,
                "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.",
                "",
            ]
        else:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)",
                *urls,
                "Read every URL above via URL context and answer my question with exact FILE citations.",
                "",
            ]

        pack_lines.extend(block)
        by_subject_lines.setdefault(
            s_slug,
            [f"# 1-Turn Packs — Subject: {s_label}", ""],
        ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")
    for s_slug, s_lines in by_subject_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS}
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        if m["subject_slug"] not in seen_subj:
            seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = []
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "")
        html_packs.append(
            {
                "name": pname,
                "title": m["title"],
                "subject_slug": m["subject_slug"],
                "subject_label": m["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related_urls": pack_related_urls.get(pname, []),
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
        "semantic_clusters": semantic_clusters,
        "search_items": search_items[:500],
        "journey": build_journey_payload(journal),
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"{len(semantic_clusters)} semantic cluster(s), and {len(list(TOPICS_DIR.glob('*.txt')))} topic index(es)."
    )

if __name__ == "__main__":
    main()
```

### File 5 of 5 (Optional / Final File): `core/Mentor Profile.md`

*(Create this file if not already in `core/`, and paste its coaching protocol into your Google AI Studio subject chats' System Instructions.)*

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

## User

Compare our hybrid architecture with Claude, Chatgpt, NotebookLM project feature right now

## Model

Here is an honest, architecture-level comparison between your custom hybrid stack (**Drive + Apps Script + `AI-Studio-pdf-worker` + `ai-kb` (`distill.py` → `semantic.py` → `build-kb.py`) + GitHub Pages + AI Studio URL Context**) and the native project workspaces in **Claude**, **ChatGPT**, and **NotebookLM**.

*(Transparency note: I don't have live web search enabled in this turn, so references to Claude Projects, ChatGPT Projects, and NotebookLM reflect their established architectures through early 2026—exact per-plan file/source caps may have shifted slightly since, though the structural trade-offs hold.)*

### 1. Side-by-Side Architecture Comparison

| Dimension | Your Hybrid Architecture | Claude Projects | ChatGPT Projects | Google NotebookLM |
| --- | --- | --- | --- | --- |
| **Ingestion at 70–80 chats/day** | **Fully automated.** Drive chats auto-convert to clean `.md`, PDFs, and packed distilled cards. | Manual upload / copy-paste of exports into Project Knowledge. | Manual upload; chats stay inside the project without auto-distilling. | Manual import (Docs/PDFs/URLs); no auto-sync from AI Studio chats. |
| **How Retrieval Works** | **Deterministic + Semantic 2-Level Routing.** `llms.txt` / `llms-semantic.txt` / 1-Tap UI lets you load exact `<35 KB` packs or semantic clusters. | Prompt-cached full context (for small KBs) or automatic RAG when KB overflows context. | Opaque chunked vector RAG + search (you don't control exact chunks loaded). | Source-grounded RAG over the active notebook's sources. |
| **Inter-Topic / Cross-Folder Linking** | **Built-in (`semantic.py`).** Links across folders, flags near-duplicates (`>=0.90`), builds `semantic/*.md` packs + `Semantic Synthesis.md`. | **Siloed per Project.** Projects don't semantically link or deduplicate across projects. | **Siloed per Project** (plus light account-level memory). | **Siloed per Notebook.** Notebook A cannot link to or cluster with Notebook B. |
| **Domain Automation (SBI PO 2027)** | **Custom pipeline.** Parses `[TRACK]` tags & mocks into `Mistake Radar`, `Mock Scoreboard`, `Timeline`, and UI dashboard. | Static instructions only; doesn't mutate structured trackers across chats. | Static instructions + memory; no automated multi-chat mistake radar. | Study guides/FAQs per source set, no custom scorecards or `[TRACK]` pipeline. |
| **Large Books / Compendiums (`kb/`)** | **Chapter-aware splitting** (`extract_toc_chapters`, `>20`-part Topic Index) avoids truncation. | Auto-RAG chunks large PDFs; exact chapter boundaries aren't guaranteed. | Auto-RAG chunks PDFs; prone to missing specific tables/questions in huge docs. | Handles large PDFs well inside a single notebook up to source limits. |
| **Output & Ownership** | **100% yours.** Plain Markdown in Git + math/Mermaid PDFs in Drive. Portable to *any* LLM. | Locked inside Anthropic UI unless manually exported. | Locked inside OpenAI UI unless manually exported. | Locked inside Google NotebookLM unless manually copied out. |
| **Privacy** | **Mixed:** Drive + `AI-Studio-pdf-worker` are private; **`ai-kb` must be public** for unauthenticated `raw` URL Context. | **Private by default.** | **Private by default.** | **Private by default.** |
| **Latency & UX Friction** | **Higher friction:** 4h batch sync + copy-pasting URLs from Pages UI / 2-step `llms.txt`. | **Zero friction:** Ask directly in one turn. | **Zero friction:** Ask directly in one turn. | **Zero friction** inside a single notebook. |
| **Cost** | **~$0/month** (GitHub Free + Drive + Gemini Free Tier, subject to `20 RPD` / `500 RPD` caps). | Paid subscription (~$20+/mo) for serious daily usage & high limits. | Paid subscription (~$20+/mo) for full Project limits. | Free tier generous; Plus tier paid for higher source/audio caps. |

### 2. Where Your Hybrid Architecture Wins Decisively
1. **Closed-loop memory at high volume (70–80 chats/day):**
   Claude, ChatGPT, and NotebookLM treat chats as *consumers* of a static knowledge base—your chats rarely become structured, deduplicated, compacted knowledge automatically. Your pipeline turns every daily chat into a **distilled card → semantic cluster → updated Weak Areas Radar / Mock Scoreboard**, which feeds right back into `hot-core.md` for tomorrow's chats.
2. **Transparent, non-lossy routing for huge KBs:**
   In ChatGPT/Claude Projects, once your files outgrow the context window, opaque vector RAG decides which fragments the model sees—often dropping a crucial formula or mis-retrieving across 500 pages of a GA compendium. Your **chapter-split packs + Topic Index + `llms-semantic.txt` + `hot-core.md`** let you see *exactly* what the model is reading (`with exact FILE citations`).
3. **Cross-folder synthesis + duplicate control:**
   With `semantic.py`, saving something into `miscellaneous` instead of `maths` no longer strands it. Virtual semantic packs (`_ai_bundles/semantic/*.md`) and near-duplicate alerts solve a problem none of the three consumer Project UIs handle natively.
4. **Print-ready archival (`AI-Studio-pdf-worker`):**
   None of the native platforms incrementally append math-typeset (`MathJax`), Mermaid-rendered (`WeasyPrint`) PDFs into Google Drive folders automatically.

### 3. Where Claude, ChatGPT, and NotebookLM Still Beat Your Hybrid
1. **Zero-click UX & real-time indexing:**
   In Claude/ChatGPT/NotebookLM, you upload a file once and ask immediately. Your system has a **sync/build delay** (Apps Script 4h batching + GitHub Actions run) and requires tapping **GitHub Pages (`index.html`) → Copy → Paste into AI Studio**.
2. **Privacy by default:**
   Because AI Studio's URL Context needs public `raw.githubusercontent.com` URLs without auth headers, **`ai-kb` is public**. Never tag personal/sensitive files `[kb]` or `[core]`—keep those in Drive or inside private Claude/ChatGPT/NotebookLM workspaces.
3. **Maintenance burden & API quota babysitting:**
   You are maintaining Apps Script, a PDF worker repo, and a KB builder repo—meaning you occasionally have to debug things like `cleanTextArtifacts_` fence bugs, `20 RPD` Free-Tier caps, or JS syntax errors in `index.html`. Native apps handle all infrastructure invisibly.
4. **Specialized native tools:**
   * **NotebookLM** is unbeatable for **Audio Overviews (podcast-style revision)** and clickable inline source citations over a curated set of 10–30 PDFs/articles.
   * **ChatGPT Projects** excel at running **Python Code Interpreter** directly on uploaded Excel/CSV files inside the chat.
   * **Claude Projects** excel at **Artifacts** and low-hallucination reasoning over pinned coding/writing specs with prompt caching.

### 4. Practical Verdict: Use Your Hybrid as the "Factory," Not Just the Chat UI
Because your pipeline outputs **clean, pre-distilled `<35 KB` files (`hot-core.md`, `hot-recent.md`, `_ai_bundles/semantic/*.md`, and `core/Weak Areas & Mistake Radar.md`)**, you don't even have to choose exclusively:

* **Daily Driver (70–80 chats/day + SBI PO Tracking):** **Google AI Studio + your Hybrid KB** — unbeatable for volume, zero cost, automated `[TRACK]` extraction, and cross-URL semantic linking.
* **Commute / Passive Revision:** Drop `hot-core.md` + your top 3–5 `_ai_bundles/semantic/*.md` files into a **NotebookLM** notebook once a week to generate Audio Overviews and Q&A drills over your own distilled weak areas.
* **Private / Heavy Coding or Spreadsheet Work:** Keep sensitive data out of `[kb]` and run it in a private **Claude/ChatGPT** workspace (or local Markdown).

## User

I have enabled Google search toggle on. Read Claude, Chatgpt, NotebookLM and Skills feature docs as of 30th November 2026

## Model

Here is the **verified comparison as of November 30, 2026**, pulled directly from the official Anthropic, OpenAI, and Google documentation—including two major late-2026 shifts (**NotebookLM → Gemini Notebook**, and all three vendors adopting the open **`SKILL.md` Agent Skills** standard).

### 1. Official Feature Snapshot (as of Nov 30, 2026)

#### A. **Claude Projects** *(Claude Help Center, updated Oct–Nov 2026)*
* **Two versions live (`What are projects?`, Oct 30, 2026):**
  * **Classic Projects:** Free accounts get up to **5 projects** (in-context only) ``. Paid plans (`Pro`, `Max`, `Ultra`, `Team`, `Enterprise`) get **`1M` token context windows** on Opus 5.5/5, Sonnet 5.5/5, Haiku 5.5, and Fable 5.2/5.1 (`30 MB`/file) ``, plus **automatic RAG mode expanding project capacity up to 10x** when files exceed the context window ``.
  * **New Projects Beta (`claude.ai/code` & Desktop Code tab):** One continuous project conversation where Claude spawns **parallel cloud threads** sharing project files, repos, instructions, memory, and a **Library** of uploaded + Claude-generated files ``.
* **Sync & Sharing:** Google Docs stay in sync automatically; GitHub repos sync manually via **Sync now** ``. Sharing is Team/Enterprise only ``.

#### B. **ChatGPT Projects & Space** *(OpenAI Help Center, updated Nov 27–29, 2026)*
* **Hard File Caps (`Projects in ChatGPT`, updated Nov 29, 2026):** Unlimited projects, but uploaded files remain strictly capped at **5** (Free), **25** (Go / Plus), and **40 files/project** (Pro / Business / Enterprise / Edu), max 10 uploaded at once ``.
* **New Project Features:**
  * **Sharing on ALL plans** (Free: 5 collaborators, Go/Plus: 10, Pro/Business/Enterprise/Edu: 100) ``.
  * **Save chat responses directly:** *"Add to project sources"* turns any chat reply into a reusable project source ``.
  * **App links & Memory:** Supports Google Drive & Slack links separately from the file cap—**but the Google Drive app does NOT pre-sync in advance for retrieval** ``. Memory can toggle between *Default* and *Project-only* ``.
  * **Space (Nov 29, 2026):** Replaces Library on Pro/Business/Enterprise (rolling out to Plus) with editable multi-page collaborative docs & slides alongside Projects ``.

#### C. **Google NotebookLM → Now `Gemini Notebook`** *(Google Help, Nov 2026)*
* **Rebrand & Integration:** Google is officially renaming NotebookLM to **Gemini Notebook** `` and integrated it directly into **Gemini Apps** (`@Gemini Notebook` + sidebar Notebooks + Study Notebooks) ``.
* **Plan Caps (`Learn about Gemini Notebook's plans`):**
  * **Free:** `100` notebooks, **`50` sources/notebook** (`500` notes sources) ``
  * **AI Plus:** `200` notebooks, **`100` sources/notebook** ``
  * **AI Pro:** `500` notebooks, **`300` sources/notebook** (`500` notes) ``
  * **AI Ultra (20 TB / 30 TB):** `500` notebooks, **`500` / `600` sources/notebook** (`600` notes) `` *(200 MB / 500K words per source)* ``.
* **Studio & Quotas:** Generates **Audio Overviews, Video Overviews, Mind Maps, Flashcards, Quizzes, Infographics, Slide Decks, Reports, and Sites**, plus **Connected Apps** (`Web` toggle) ``. Since Sept 2026, fixed daily counts were replaced by **compute-based limits resetting every 5 hours** (with a weekly cap and a *"Generate later"* web queue) ``.

#### D. **Skills (`SKILL.md` Open Standard across Anthropic, OpenAI & Google)**
All three vendors converged on the open Markdown **`SKILL.md`** format (`agentskills.io`) ``—folders containing YAML `name` + `description`, Markdown instructions, and optional `scripts/` / `references/` / `assets/` ``:
* **Claude Skills (`Oct 30, 2026`):** Available on **all plans (including Free)** in `claude.ai`, Claude Code (`~/.claude/skills/`), and API ``. Uses **3-stage progressive disclosure** (`~100` tokens metadata always loaded → `<5K` tokens `SKILL.md` via bash when triggered → scripts/refs loaded only when needed, script code never enters context) ``. Does **not** auto-sync between `claude.ai`, API, and Claude Code ``.
* **ChatGPT & Codex Skills (`Nov 27, 2026`):** Available to ChatGPT **Business, Enterprise, Healthcare, and Edu** (plus standalone in ChatGPT Desktop, Codex CLI, and IDE extension; bundled inside universal **Plugins** across web/mobile) ``. Triggered via `@` in ChatGPT or `$` in Codex (`@skill-creator` / `$skill-creator`) ``. Does not auto-sync between Codex and ChatGPT ``.
* **Google Gemini Skills (`Nov 9, 2026`):** Google is **retiring Gemini Gems** (moved to Settings Nov 17, 2026; forced migration starts no sooner than March 2027 Business / June 2027 Education) ``. Gemini Skills work inline in any Gemini app or Workspace app (`Gmail`, `Docs`, `Slides`, `Drive`, `Chat`) via `/` or `@`, and **multiple skills can be stacked in one prompt** ``. Note: Gemini app skills don't sync to Workspace yet ``, and Google AI Studio developers are still requesting native Skills/MCP support inside AI Studio ``.

### 2. What Changed vs. Your Hybrid Architecture?

| Capability | Your Hybrid (`ai-kb` + Drive + PDF Worker) | Claude (`Projects` + `Skills`) | ChatGPT (`Projects` + `Space` + `Skills`) | Google (`Gemini Notebook` + `Gemini Skills`) |
| --- | --- | --- | --- | --- |
| **Auto-ingest 70–80 AI Studio chats/day** | **Yes (Automated)** `[distill.py]` | **No** (manual upload; Drive syncs Docs only) `` | **No** (Drive links don't pre-sync; 5/25/40 file cap) `` | **No** (manual source import; 50 Free / 300 Pro cap) `` | | |
| **Inter-URL / Cross-Project Linking** | **Yes (`semantic.py`)** — clusters across all folders + duplicate flags | **No** (RAG stays inside one project) `` | **No** (account memory only; shared projects siloed) `` | **No** (cross-notebook search is a hard gap) `` | | |
| **Structured Coaching Tracker (`[TRACK]` → Radar/Scoreboard)** | **Yes (Automated)** (`journal.json` + Pages dashboard) | **No** (Skills execute tasks in sandboxes ``, don't maintain cross-chat Git trackers) | **No** (*"Add to project sources"* is manual per reply) `` | **No** (generates static Study Guides/Quizzes/Flashcards per notebook) `` | | |
| **Progressive Disclosure Pattern** | **Yes (for Knowledge):** `llms.txt` → `llms-semantic.txt` → `<35 KB` packs | **Yes (for Procedures):** 3-stage `SKILL.md` (`~100` tok startup) `` | **Yes (for Procedures):** `SKILL.md` progressive disclosure `` | **Yes (for Procedures):** `/` or `@` inline `SKILL.md` stacking `` | | |
| **Parallel / Visual / Study UX** | Clean GitHub Pages UI + Drive PDFs | Beta parallel cloud threads (`Claude Code`) `` + Artifacts `` | Canvas, `GPT-Live` Voice in Projects, `Space` pages `` | Audio/Video Overviews, Mind Maps, Flashcards, Quizzes `` | | |
| **Cost for Heavy Daily Scale** | **~$0/mo** (Gemini Free Tier + GitHub/Drive) | Paid (`Pro`/`Max`/`Ultra`) needed for RAG & `1M` context `` | Paid needed beyond 5 files / heavy GPT-6 usage `` | Free (`50` sources, 5h compute cap); Pro/Ultra paid `` | | |

### 3. Two Practical Takeaways for Your Project Today
1. **Your Knowledge Pipeline Still Has No Native Equivalent:** Even as of Nov 30, 2026, **Claude Projects**, **ChatGPT Projects**, **Gemini Notebook**, and **Skills** still treat knowledge bases as **upload-and-query** (or isolated workspaces)—none of them automatically ingest 70–80 daily chats, pack-distill them on free-tier limits, build a cross-folder semantic cluster graph, and regenerate an SBI PO Mistake Radar & Mock Scoreboard.
2. **You Can Turn `core/Mentor Profile.md` Into a Portable `SKILL.md`:**
   Because **Claude**, **ChatGPT/Codex**, and the **Gemini App** all now use the exact same **`SKILL.md` open standard** ``—and Anthropic specifically frames it as *"Projects say 'here's what you need to know,' Skills say 'here's how to do things'"* ``—you can add a lightweight `skills/sbi-po-mentor/SKILL.md` in `ai-kb` (with your `[TRACK | ...]` protocol and `llms.txt` / `llms-semantic.txt` 2-step routing rules).
   * In the **Gemini App**, you can invoke it inline via `/sbi-po-mentor` alongside any other skill ``.
   * In **Claude** or **ChatGPT/Codex**, the same `SKILL.md` file works without rewriting ``.
   * In **Google AI Studio** (where native `SKILL.md` isn't live yet ``), you keep pasting `core/Mentor Profile.md` into System Instructions as usual.

## User

Comprehensive analysis of the ways to make our hybrid even better

## Model

Looking across your full stack (`Untitled.gs` → `render.py` → `distill.py` → `semantic.py` → `build-kb.py` → `index.html`) and the live November 2026 ecosystem, here are the highest-leverage ways to make your hybrid faster, smarter, quota-proof, and more effective for **SBI PO 2027**.

### Tier 1 — Immediate High-ROI Upgrades (Minimal Code, Zero New Infra)

#### 1. Make `distill.py` Quota-Proof Using Your Actual Free-Tier Profile
Your AI Studio screenshot showed `20 RPD` caps on flagship models while `Flash-Lite` had **`500 RPD`** (`15 RPM`, `250K TPM`) `` and **`Gemma 4`** sits in the **`10K+ RPD`** (`14,400 RPD`, `30 RPM`, `16K` per-call ceiling) `` `` tier:
* **Fail-fast on daily `429`s:** Parse the `429` error body for `PerDay` / `GenerateRequestsPerDay` and disable that model for the rest of the run on the **1st** `429` (saving wasted retries).
* **Tiered Model Routing:** Reserve `gemini-4-hydrogen` / `3.8-flash` (`20 RPD`) for `Semantic Synthesis` and mock scorecards, route routine 5-chat batches through `gemini-3.5-flash-lite` / `3.1-flash-lite` (`500 RPD`) ``, and add a **single-chat `gemma-4` (`<= 12 KB` prompt)** safety net right before `extractive` fallback so even a 500-chat backfill never degrades to offline regex extraction `` ``.
* **Free Context Caching on `3.8 Flash`:** `Gemini 3.8 Flash` includes free context caching on the Free Tier ``—if you ever pass a large fixed rubric or reference syllabus across multiple calls in a run, caching avoids re-counting those input tokens.

#### 2. Canonical SBI PO Taxonomy (Stops Mistake Radar Fragmentation)
Right now the LLM can label the same weak spot `"DI Ratio"`, `"Ratio & Proportion"`, or `"Data Interpretation - Ratios"`, splitting frequency counts in `Weak Areas & Mistake Radar.md`.
* **Upgrade:** Put a fixed **15–20 topic canonical list** per subject (`Quant`, `Reasoning`, `English`, `GA`) inside both `core/Mentor Profile.md` and `distill.py`'s JSON prompt, forcing normalized `topic` strings so recurring traps aggregate cleanly.

#### 3. Spaced Repetition + 1-Tap "Quiz Me" in `Journey & Mistakes`
Right now `Weak Areas & Mistake Radar.md` is a passive log.
* **Upgrade:** Track `review_count` and `next_review_date` (e.g., `1d → 3d → 7d → 21d` intervals) per mistake inside `tracker/journal.json`. Surface a **`🔥 Due Today for Revision`** block in `hot-core.md` and a **"Copy Today's Revision Quiz Prompt"** button inside `index.html`—one tap opens AI Studio with your due mistakes + a prompt to generate a 10-question timed drill from Oliveboard/SBI PO Mains patterns.

#### 4. Chapter-Granular Semantic Embeddings (`kb/` Compendiums & Long Chats)
Right now `semantic.py` computes **one** `768`-dim vector for an entire `kb/` book (`MAX_EMBED_TEXT_CHARS = 1800`) or multi-part chat.
* **Upgrade:** Embed each `split_compendium_by_chapters` section (`ch01`..`ch25`) individually so `semantic_graph.json`, `llms-semantic.txt`, and `## 🔗 Semantically Related Inter-URLs` link straight to the **exact chapter pack** (`ch08-banking-awareness-p1.md`) instead of the generic book record.

### Tier 2 — Architecture & Workflow Smoothness

#### 5. Eliminate the 4-Hour Sync Wait When Needed (`1-Tap Manual Trigger`)
Currently you wait up to 4 hours (`KB_BATCH_HOURS: 4`) or open the Apps Script editor on mobile to run `flushKbSyncNow()`.
* **Upgrade:** Add an `action: 'flush_kb'` branch to `doPost(e)` (or a `CALLBACK_SECRET`-protected `doGet(e)` / Android HTTP Shortcut) and a discreet **"Sync Drive → GitHub"** action in your personal shortcut app so Drive changes hit `ai-kb` on demand in ~15 seconds.

#### 6. Batch Phase 2 PDF Jobs + Multi-Part Orphan Cleanup (`Untitled.gs`)
* **1-Commit PDF Batching:** Phase 2 currently sends `2` GitHub API calls + `1` commit per job (`10` jobs = `10` commits). Reusing `pushBatchToGitHubRepo_()` for `jobs/*.json` turns `10` queued PDFs into **1 single Git Tree commit**.
* **Multi-Part Reset Cleanup:** Track `partIds: [id1, id2, ...]` in `_sync_state.json`. If an earlier-turn edit forces a `mode = 'full'` rebuild on a 2-part chat, trash **all** prior part PDFs instead of leaving `Part 1` orphaned in `AI Studio PDF`.

#### 7. Upgrade `index.html` Search to Client-Side BM25 + Clickable Concept Graph
* **Upgrade:** Replace substring `.includes(t)` scoring in `renderDocSearch()` with a ~40-line **BM25 + concept-tag boost** scorer, and make every `<span class="badge">` concept pill clickable so tapping `oliveboard` or `dopost` filters matching docs and builds a multi-URL semantic bundle in one tap.

#### 8. Capture DI Charts & Puzzle Diagrams Inside `ai-kb` (Not Just PDFs)
Currently `Untitled.gs` sends embedded images (`inlineData` / `driveImage`) only to `render.py` (for PDFs) and drops them from `ai-kb` Markdown—meaning **Data Interpretation graphs, pie charts, and seating screenshots** are invisible to `distill.py` and `semantic.py`.
* **Upgrade:** During `extractCleanChat_` (or a lightweight `gemini-3.5-flash-lite` vision caption step on image attachments), insert a compact **`> [Chart/Image Description]: ...`** block into the `.md` export so DI tables/charts become searchable, distillable, and semantically linked.

### Tier 3 — Ecosystem & Next-Gen Upgrades (Late-2026 Capabilities)

#### 9. Package Your Protocols as a Portable `SKILL.md` (`agentskills.io`)
Since Claude, ChatGPT/Codex, Gemini App, and Gemini CLI all share the **`SKILL.md` open standard** ``:
* Add `skills/sbi-po-mentor/SKILL.md` (with `references/taxonomy.md` and `references/routing.md` ``) in your repo.
* Invoke it inline with `/sbi-po-mentor` inside the **Gemini App** (even stacked alongside another skill), or reuse the exact same folder in **Claude** / **Codex** / **Gemini CLI** without copy-pasting System Instructions.

#### 10. Auto-Generate a Weekly `Gemini Notebook` Bridge Bundle
* Have `build-kb.py` emit one weekly merged file: `_ai_bundles/weekly-study-digest.md` (combining `hot-core.md`, `core/Semantic Synthesis.md`, and the last 7 days of `distilled/`).
* Drop that **1 file** into **Gemini Notebook** (formerly NotebookLM) every Sunday to generate **Audio Overviews (commute revision), Flashcards, Quizzes, and Mind Maps** over your own week's mistakes while using only 1 of your 50 free source slots.

#### 11. Two Paths If You Ever Need `ai-kb` to Be **Private**
Right now `ai-kb` must be public because AI Studio's URL Context tool cannot pass GitHub auth tokens:
* **Option A (Keep URL Context, Make Repo Private):** Put a tiny **Cloudflare Worker** or **Cloud Run** endpoint (Cloud Run free tier gives 2M requests/month ``) in front of a **private** `ai-kb` repo using an unguessable secret path prefix (`>/_ai_bundles/llms.txt`) that injects your GitHub PAT server-side.
* **Option B (Multimodal Managed RAG via Gemini File Search + MCP):** If you ever build a private frontend or query from Gemini CLI / Claude Code / Codex, push your `distilled/` + `kb/` + DI chart images into a **Gemini File Search Store** (`gemini-embedding-2`, free storage and free query-time embeddings—you only pay initial indexing tokens `` ``) or expose your Drive/GitHub data directly via Google's official **Workspace MCP server** (recommended by Google ahead of the Feb 1, 2027 REST agent quota cap) `` ``.

### Recommended Order to Tackle Next (After Confirming Today's Build Runs Cleanly)
1. **First:** Add **canonical topic taxonomy + fail-fast `429` + `gemma-4` fallback** in `distill.py` (protects daily quota & fixes Mistake Radar accuracy).
2. **Second:** Add **Spaced Repetition (`Due Today`) + 1-Tap Revision Quiz** in `distill.py` / `build-kb.py`.
3. **Third:** Add **Chapter-level embeddings** (`semantic.py`) + **`weekly-study-digest.md`** (`build-kb.py`) + **`skills/sbi-po-mentor/SKILL.md`**.
4. **Optional later:** Private proxy / File Search Store (`gemini-embedding-2`) if you ever want sensitive notes indexed too.

## User

First. I don't want to compromise on quality. Doesn't Gemini 4 hydrogen support implicit caching?

## Model

Yes — **`gemini-4-hydrogen` supports implicit caching**, and only implicit caching (`explicit` `cachedContents` / `caches.create` returns an error on Gemini 4) `` ``.

However, **implicit caching will NOT solve your `20 RPD` limit**, for three specific reasons in Google's November 2026 specs:

1. **Implicit caching never reduces `RPD`:** Every `generateContent` call still counts as `1` request against your **`20 RPD`** Free-Tier limit (and `cachedContentTokenCount` is still included inside `promptTokenCount`) `` `` ``.
2. **Minimum `4,096`-token prefix + no hit guarantee:** On Gemini 4 Hydrogen, implicit caching only activates when the **start** of consecutive requests shares a byte-identical prefix of at least **`4,096` tokens** (~3,000 words) `` ``. Even then, Google documents no hit guarantee, and late-November developer tests on `gemini-4-hydrogen` show independent single-turn requests frequently return `cachedContentTokenCount = 0` `` ``.
3. **`Batch API` doesn't bypass Free Tier `20 RPD`:** Although Hydrogen supports the Batch API (`3M` enqueued tokens), Google limits Batch API to the **Paid Tier** `` ``.

### How to Keep 100% Flagship Quality (`gemini-4-hydrogen`) on the Free Tier
You do **not** need to drop to Flash-Lite for daily distillation. Look at the numbers from your AI Studio screenshot:

1. **Pack 10 chats per call instead of 5 (Uses Hydrogen's `1M` context, zero quality loss):**
   * Currently `distill.py` packs at most `5` chats (`~14K` tokens) per call—just ~1.4% of Hydrogen's `1,048,576`-token window ``.
   * Raising `PACK_MAX_CHATS = 10` and `PACK_MAX_CHARS = 110_000` (`~27K` input tokens, `15s` pacing = `~108K` TPM < `250K` TPM cap) cuts **70–80 chats/day down to `7–8` API calls/day**.
   * **`7–8` calls/day fits completely inside `gemini-4-hydrogen`'s `20 RPD` limit**—and across your top 3 full-quality models (`gemini-4-hydrogen` + `3.8-flash` + `3.6-flash` = **`60 RPD`**), you get **~600 chats/day at full flagship quality** before `flash-lite` would ever be touched.

2. **Fix 2 Gemini 4 Hydrogen API quirks in `distill.py` (from Google's Nov 2026 migration guide):**
   * **Remove `"temperature": 0.2` for Gemini 4:** Hydrogen runs at fixed sampling parameters (`temperature: 1.0`, `topP: 0.95`, `topK: 64`) and ignores custom values `` ``.
   * **Add explicit `responseSchema`:** Hydrogen strictly prefers formal Structured Outputs (`responseSchema`) over raw JSON prompting ``, eliminating missed fields when packing 10 chats at once.

3. **Skip redundant `Semantic Synthesis` calls + `PerDay` `429` fast-fail:**
   * Cache a `cluster_hash` in `tracker/semantic_graph.json` so `semantic.py` only spends `1` `gemini-4-hydrogen` call on `core/Semantic Synthesis.md` when clusters actually change (instead of every 4-hour Drive sync).
   * Fail fast on the **1st** `PerDay` `429` so a maxed-out model immediately hands off to `gemini-3.8-flash` → `gemini-3.6-flash` (`20 RPD` each).

4. **(Bonus if you still want implicit cache hits for speed/Paid Tier):**
   * Placing a fixed **`>4,096`-token `systemInstruction`** (your full SBI PO canonical topic taxonomy + scoring rules + 3–4 full-text few-shot distillation examples) at the front of every `distill.py` call satisfies Hydrogen's `4,096`-token minimum prefix `` and tightens output quality at the exact same time.

If you'd like, I can patch those exact improvements (`PACK_MAX_CHATS = 10`, `responseSchema`, `PerDay` `429` fast-fail, no `temperature` on Gemini 4, canonical SBI PO taxonomy, and `cluster_hash` caching in `semantic.py`) into `distill.py` and `semantic.py` right now.
