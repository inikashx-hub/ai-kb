# Subject Pack: miscellaneous (Part 26/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 3/12]

```javascript
      let data = null;
      try {
        data = JSON.parse(rawStr);
      } catch (_) {
        rawStr = null;
        continue;
      }
      rawStr = null;

      let turns = extractTurnsFromAiStudioJson_(data);
      data = null;
      if (!turns.length) continue;

      const cleanTitle = sanitizeFileName_(stripKbTags_(file.getName().replace(/\.json$/i, '')));
      const totalTurns = turns.length;
      const newPrefixHash = computeTurnsPrefixHash_(turns, totalTurns);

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
            rec.pt = rec.t;
            state.files[id] = rec;
            pdfPatches[id] = rec;
            turns = null;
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
      let jobPayload = {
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
      turns = null;
      turnsToSend = null;

      pushJobToGitHub_(pdfToken, 'jobs/' + id + '.json', jobPayload);
      jobPayload = null;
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
          } catch (_) {}
        }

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
 * FILE FILTER & DRIVE-BACKED STATE ENGINE
 * ========================================================================== */

function isAllowedSourceFile_(file, rawName) {
  if (!rawName || rawName === CONFIG.STATE_FILE_NAME) return false;
  const mime = String(file.getMimeType() || '').toLowerCase();
  if (
    mime.indexOf('application/vnd.google-apps.') === 0 ||
    mime.indexOf('image/') === 0 ||
    mime.indexOf('video/') === 0 ||
    mime.indexOf('audio/') === 0 ||
    mime === 'application/pdf' ||
    mime === 'application/zip'
  ) {
    return false;
  }
  if (/\.(pdf|png|jpe?g|gif|webp|mp4|mp3|wav|zip|tar|gz)$/i.test(rawName)) {
    return false;
  }
  return true;
}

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
    let state = null;
    try {
      state = JSON.parse(stateFile.getBlob().getDataAsString());
    } catch (_) {}

    if (!state || typeof state !== 'object') {
      state = { version: 2, migratedFromProps: false, folderSignatures: {}, files: {} };
    }
    if (!state.files || typeof state.files !== 'object') state.files = {};
    if (!state.folderSignatures || typeof state.folderSignatures !== 'object') state.folderSignatures = {};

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
 * ========================================================================== */

function getSourceFolders_() {
  const outList = [];
  const seenFolderIds = {};
  const folderById = {};

  function addRootFolder(folder, relParts, isKb, isCore, parentId) {
    if (!folder || seenFolderIds[folder.getId()]) return;
    walkSubfolders_(folder, relParts, isKb, isCore, parentId || 'root', outList, seenFolderIds, folderById);
  }

  const studioIter = DriveApp.getFoldersByName(CONFIG.SOURCE_FOLDER_NAME);
  while (studioIter.hasNext()) {
    const f = studioIter.next();
    if (!f.isTrashed()) addRootFolder(f, [], false, false, 'root');
  }

  const kbIter = DriveApp.getFoldersByName('KB');
  while (kbIter.hasNext()) {
    const f = kbIter.next();
    if (!f.isTrashed()) addRootFolder(f, [], true, false, 'root');
  }

  const taggedIter = DriveApp.searchFolders("trashed = false and (title contains 'KB' or title contains 'kb' or title contains '[core]')");
  while (taggedIter.hasNext()) {
    const f = taggedIter.next();
    const name = f.getName();
    if (name === CONFIG.MARKDOWN_FOLDER_NAME || name === CONFIG.PDF_FOLDER_NAME) continue;
    if (hasKbTag_(name) || hasCoreTag_(name) || /^KB$/i.test(name.trim())) {
      const pIter = f.getParents();
      const parentId = pIter.hasNext() ? pIter.next().getId() : 'root';
      const rel = /^KB$/i.test(name.trim()) ? [] : [name];
      addRootFolder(f, rel, true, hasCoreTag_(name), parentId);
    }
  }

  return { folders: outList, folderById: folderById };
}

function walkSubfolders_(folder, relParts, parentIsKb, parentIsCore, parentId, outList, seenFolderIds, folderById) {
  const fid = folder.getId();
  if (seenFolderIds[fid]) return;
  seenFolderIds[fid] = true;

  const fname = folder.getName();
  const isKbFolder = parentIsKb || hasKbTag_(fname) || /^KB$/i.test(fname.trim());
  const isCoreFolder = parentIsCore || hasCoreTag_(fname);

  const info = {
    folder: folder,
    folderId: fid,
    folderName: fname,
    parentId: parentId,
    relParts: relParts,
    isKbFolder: isKbFolder,
    isCoreFolder: isCoreFolder
  };
  outList.push(info);
  folderById[fid] = info;

  const subIter = folder.getFolders();
  while (subIter.hasNext()) {
    const sub = subIter.next();
    if (sub.isTrashed()) continue;
    walkSubfolders_(
      sub,
      relParts.concat([sub.getName()]),
      isKbFolder,
      isCoreFolder,
      fid,
      outList,
      seenFolderIds,
      folderById
    );
  }
}

function collectCandidateFiles_(sourceInfo, state, sinceIso, fullScan) {
  const candidates = [];
  const seenCandidateIds = {};
  const seenInKbFolderIds = {};
  const clearedKbIds = [];

  const oldSigs = state.folderSignatures || {};
  const hasBaselineSigs = Object.keys(oldSigs).length > 0;
  const newSigs = {};
  let folderSignaturesDirty = !hasBaselineSigs;

  for (let i = 0; i < sourceInfo.folders.length; i++) {
    const fi = sourceInfo.folders[i];
    const sig = fi.folderName + '|' + fi.parentId + '|' + (fi.isKbFolder ? '1' : '0') + '|' + (fi.isCoreFolder ? '1' : '0');
    newSigs[fi.folderId] = sig;
    if (hasBaselineSigs && oldSigs[fi.folderId] !== sig) {
      fi.signatureChanged = true;
      folderSignaturesDirty = true;
    }
  }

  if (hasBaselineSigs) {
    const oldFolderIds = Object.keys(oldSigs);
    for (let i = 0; i < oldFolderIds.length; i++) {
      if (!newSigs[oldFolderIds[i]]) {
        folderSignaturesDirty = true;
        break;
      }
    }
  }

  for (let i = 0; i < sourceInfo.folders.length; i++) {
    const fi = sourceInfo.folders[i];
    const sweepFullFolder = Boolean(fullScan || !sinceIso || fi.isKbFolder || fi.signatureChanged);
    const iter = sweepFullFolder
      ? fi.folder.getFiles()
      : fi.folder.searchFiles("trashed = false and modifiedDate > '" + sinceIso + "'");

    while (iter.hasNext()) {
      const f = iter.next();
      if (f.isTrashed()) continue;
      const fName = f.getName();
      if (fName === CONFIG.STATE_FILE_NAME) continue;

      const fid = f.getId();
      if (fi.isKbFolder) {
        seenInKbFolderIds[fid] = true;
      }
      if (!seenCandidateIds[fid]) {
        seenCandidateIds[fid] = true;
        candidates.push({ file: f, folderInfo: fi });
      }
    }
  }

  const trackedIds = Object.keys(state.files);
  for (let i = 0; i < trackedIds.length; i++) {
    const id = trackedIds[i];
    const rec = state.files[id];
    if (!rec || !rec.kbByFolder || (!rec.kbTarget && !rec.kbP)) continue;
    if (seenInKbFolderIds[id] || seenCandidateIds[id]) continue;

    try {
      const f = DriveApp.getFileById(id);
      if (f.isTrashed()) {
        clearedKbIds.push(id);
      } else {
        const name = f.getName();
        if (hasKbTag_(name) || hasCoreTag_(name)) {
          const pIter = f.getParents();
          const pid = pIter.hasNext() ? pIter.next().getId() : '';
          const fallbackFolderInfo = sourceInfo.folderById[pid] || {
            folderId: pid,
            relParts: [],
            isKbFolder: false,
            isCoreFolder: false
          };
          seenCandidateIds[id] = true;
          candidates.push({ file: f, folderInfo: fallbackFolderInfo });
        } else {
          clearedKbIds.push(id);
        }
      }
    } catch (_) {
      clearedKbIds.push(id);
    }
  }

  if (!fullScan && sinceIso) {
    const trashedIter = DriveApp.searchFiles("trashed = true and modifiedDate > '" + sinceIso + "'");
    while (trashedIter.hasNext()) {
      const tf = trashedIter.next();
      const tid = tf.getId();
      const rec = state.files[tid];
      if (rec && (rec.kbTarget || rec.kbP) && clearedKbIds.indexOf(tid) === -1) {
        clearedKbIds.push(tid);
      }
    }
  }

  return {
    candidates: candidates,
    clearedKbIds: clearedKbIds,
    newFolderSignatures: newSigs,
    folderSignaturesDirty: folderSignaturesDirty
  };
}

/* ============================================================================
 * KB TARGET ROUTING & CLEAN MARKDOWN RENDERER
 * ========================================================================== */

function hasKbTag_(name) {
  return /\[kb\]/i.test(name) || /(?:\s|_|-|^)KB$/i.test(name.trim());
}

function hasCoreTag_(name) {
  return /\[core\]/i.test(name);
}

function stripKbTags_(name) {
  return String(name || '')
    .replace(/\[(?:kb|core)\]/gi, '')
    .replace(/(?:\s|_|-)+KB$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifySegment_(name) {
  return stripKbTags_(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveKbTarget_(fileName, cleanTitle, folderInfo) {
  const fileHasCore = hasCoreTag_(fileName);
  const fileHasKb = hasKbTag_(fileName);
  const isCore = Boolean(fileHasCore || (folderInfo && folderInfo.isCoreFolder));
  const isKb = Boolean(isCore || fileHasKb || (folderInfo && folderInfo.isKbFolder));

  if (!isKb) {
    return { targetPath: '', byFolder: false };
  }

  const byFolder = Boolean(folderInfo && (folderInfo.isKbFolder || folderInfo.isCoreFolder));
  const relSlugs = [];
  const rawParts = (folderInfo && folderInfo.relParts) ? folderInfo.relParts : [];

  for (let i = 0; i < rawParts.length; i++) {
    const s = slugifySegment_(rawParts[i]);
    if (s && s !== 'kb' && s !== 'core') {
      relSlugs.push(s);
    }
  }

  const rootDir = isCore ? 'core' : 'chats';
  const subPath = relSlugs.length ? relSlugs.join('/') + '/' : '';
  return {
    targetPath: rootDir + '/' + subPath + cleanTitle + '.md',
    byFolder: byFolder
  };
}

function extractTurnsFromAiStudioJson_(data) {
  const chunks = (data && data.chunkedPrompt && Array.isArray(data.chunkedPrompt.chunks))
    ? data.chunkedPrompt.chunks
    : [];
  const turns = [];

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c || c.isThought) continue;
    const role = (c.role === 'user') ? 'User' : 'Model';
    const textParts = [];
    const images = [];

    if (Array.isArray(c.parts)) {
      for (let p = 0; p < c.parts.length; p++) {
        const part = c.parts[p];
        if (!part || part.thought) continue;
        if (typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text);
        } else if (part.inlineData && part.inlineData.data) {
          images.push({
            mimeType: part.inlineData.mimeType || 'image/png',
            data: part.inlineData.data
          });
        }
      }
    } else if (typeof c.text === 'string' && c.text.trim()) {
      textParts.push(c.text);
    }

    const joined = textParts.join('\n').trim();
    if (!joined && !images.length) continue;

    turns.push({
      role: role,
      text: cleanTextArtifacts_(joined),
      images: images
    });
  }
  return turns;
}

function cleanTextArtifacts_(text) {
  if (!text) return '';
  const stashed = [];
  function stash(match) {
    const key = '@@STASH_' + stashed.length + '@@';
    stashed.push(match);
    return key;
  }

  let out = text
    .replace(/```[\s\S]*?```/g, stash)
    .replace(/`[^`\n]+`/g, stash)
    .replace(/\$\$[\s\S]*?\$\$/g, stash)
    .replace(/\$[^$\n]+\$/g, stash);

  out = out
    .replace(/([A-Za-z0-9.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/\n{3,}/g, '\n\n');

  for (let i = 0; i < stashed.length; i++) {
    const val = stashed[i];
    out = out.replace('@@STASH_' + i + '@@', function() { return val; });
  }
  return out.trim();
}

function buildCleanMarkdown_(title, updatedMs, turns) {
  const dateStr = Utilities.formatDate(new Date(updatedMs), Session.getScriptTimeZone() || 'UTC', 'yyyy-MM-dd');
  const lines = [
    '# ' + title,
    '',
    '**Updated:** ' + dateStr,
    '',
    '---',
    ''
  ];

  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    lines.push('## ' + t.role);
    lines.push('');
    if (t.text) lines.push(t.text);
    if (t.images && t.images.length) {
      lines.push('');
      lines.push('*[' + t.images.length + ' embedded image(s) — see PDF export]*');
    }
    lines.push('');
    if (i < turns.length - 1) {
      lines.push('---');
      lines.push('');
    }
  }
  return lines.join('\n');
}

/* ============================================================================
 * GENERAL UTILITIES & GITHUB API HELPERS
 * ========================================================================== */

function getOrCreateFolder_(parent, name) {
  const iter = parent.getFoldersByName(name);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) return f;
  }
  return parent.createFolder(name);
}

function upsertDriveFile_(folder, fileName, content, mimeType) {
  const iter = folder.getFilesByName(fileName);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) {
      f.setContent(content);
      return f;
    }
  }
  return folder.createFile(fileName, content, mimeType || MimeType.PLAIN_TEXT);
}

function sanitizeFileName_(name) {
  return String(name || 'Untitled')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 120) || 'Untitled';
}

function computeTurnsPrefixHash_(turns, count) {
  const slice = turns.slice(0, count).map(function(t) {
    return {
      role: t.role,
      text: t.text,
      imgCount: t.images ? t.images.length : 0,
      imgHead: (t.images && t.images[0] && t.images[0].data) ? t.images[0].data.substring(0, 64) : ''
    };
  });
  return sha256Hex_(JSON.stringify(slice));
}

function sha256Hex_(str) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  return bytes.map(function(b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function githubRequest_(url, method, token, bodyObj) {
  const options = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  };
  if (bodyObj !== undefined && bodyObj !== null) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(bodyObj);
  }
  const res = UrlFetchApp.fetch(url, options);
  const code = res.getResponseCode();
  const txt = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('GitHub API ' + method + ' ' + url + ' -> ' + code + ': ' + txt.substring(0, 300));
  }
  return txt ? JSON.parse(txt) : {};
}

function pushJobToGitHub_(token, path, payloadObj) {
  const apiUrl = 'https://api.github.com/repos/' + CONFIG.GITHUB_OWNER + '/' + CONFIG.GITHUB_REPO + '/contents/' + path;
  let existingSha = null;
  try {
    const existing = githubRequest_(apiUrl + '?ref=' + encodeURIComponent(CONFIG.GITHUB_BRANCH), 'get', token, null);
    existingSha = existing.sha || null;
  } catch (_) {}

  const body = {
    message: 'Queue PDF job ' + path,
    content: Utilities.base64Encode(Utilities.newBlob(JSON.stringify(payloadObj), 'application/json').getBytes()),
    branch: CONFIG.GITHUB_BRANCH
  };
  if (existingSha) body.sha = existingSha;
  githubRequest_(apiUrl, 'put', token, body);
}

function dispatchGitHubWorkflow_(token) {
  const url = 'https://api.github.com/repos/' + CONFIG.GITHUB_OWNER + '/' + CONFIG.GITHUB_REPO + '/actions/workflows/build-pdfs.yml/dispatches';
  githubRequest_(url, 'post', token, { ref: CONFIG.GITHUB_BRANCH });
}

function pushBatchToGitHubRepo_(token, owner, repo, branch, ops, commitMessage) {
  if (!ops || !ops.length) return;
  const base = 'https://api.github.com/repos/' + owner + '/' + repo;

  const refObj = githubRequest_(base + '/git/ref/heads/' + encodeURIComponent(branch), 'get', token, null);
  const headCommitSha = refObj.object.sha;
  const commitObj = githubRequest_(base + '/git/commits/' + headCommitSha, 'get', token, null);
  const baseTreeSha = commitObj.tree.sha;

  const fullTree = githubRequest_(base + '/git/trees/' + baseTreeSha + '?recursive=1', 'get', token, null);
  const existingPathSet = {};
  if (fullTree && Array.isArray(fullTree.tree)) {
    for (let i = 0; i < fullTree.tree.length; i++) {
      existingPathSet[fullTree.tree[i].path] = fullTree.tree[i].sha;
    }
  }

  const treeEntries = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.action === 'delete') {
      if (existingPathSet[op.path]) {
        treeEntries.push({
          path: op.path,
          mode: '100644',
          type: 'blob',
          sha: null
        });
      }
    } else if (op.action === 'upsert') {
      const blob = githubRequest_(base + '/git/blobs', 'post', token, {
        content: Utilities.base64Encode(Utilities.newBlob(op.content, 'text/plain').getBytes()),
        encoding: 'base64'
      });
      if (existingPathSet[op.path] !== blob.sha) {
        treeEntries.push({
          path: op.path,
          mode: '100644',
          type: 'blob',
          sha: blob.sha
        });
      }
    }
  }

  if (!treeEntries.length) return;

  const newTree = githubRequest_(base + '/git/trees', 'post', token, {
    base_tree: baseTreeSha,
    tree: treeEntries
  });

  if (newTree.sha === baseTreeSha) return;

  const newCommit = githubRequest_(base + '/git/commits', 'post', token, {
    message: commitMessage,
    tree: newTree.sha,
    parents: [headCommitSha]
  });

  githubRequest_(base + '/git/refs/heads/' + encodeURIComponent(branch), 'patch', token, {
    sha: newCommit.sha,
    force: false
  });
}

/* ============================================================================
 * WEB APP CALLBACK (GitHub Actions -> Drive PDF + _sync_state.json)
 * ========================================================================== */

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const expectedSecret = props.getProperty(CONFIG.CALLBACK_SECRET_KEY);
    const data = JSON.parse(e.postData.contents);

    if (!expectedSecret || data.secret !== expectedSecret) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    if (data.action === 'get_pdf') {
      const pdfFile = DriveApp.getFileById(data.existingPdfId);
      if (pdfFile.isTrashed()) {
        return jsonResponse_({ ok: false, error: 'Existing PDF trashed' });
      }
      return jsonResponse_({
        ok: true,
        pdfBase64: Utilities.base64Encode(pdfFile.getBlob().getBytes())
      });
    }

    const fileId = data.fileId;
    const pdfName = data.pdfName;
    const pdfBytes = Utilities.base64Decode(data.pdfBase64);
    const pdfBlob = Utilities.newBlob(pdfBytes, 'application/pdf', pdfName);
    const pdfFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.PDF_FOLDER_NAME);

    if (data.mode === 'append' && data.existingPdfId) {
      try {
        const existing = DriveApp.getFileById(data.existingPdfId);
        if (!existing.isTrashed()) existing.setTrashed(true);
      } catch (_) {}
    }

    const sameNameIter = pdfFolder.getFilesByName(pdfName);
    while (sameNameIter.hasNext()) {
      const old = sameNameIter.next();
      if (!old.isTrashed()) old.setTrashed(true);
    }
    const savedPdfFile = pdfFolder.createFile(pdfBlob);

    updateSingleFileStateFromDoPost_(fileId, {
      p: savedPdfFile.getId(),
      pt: Number(data.sourceUpdatedMs || Date.now()),
      tc: Number(data.totalTurns || 0),
      th: String(data.prefixHash || ''),
      part: Number(data.part || 1),
      partStartTc: Number(data.partStartTc || 0)
    });

    return jsonResponse_({ ok: true, pdfId: savedPdfFile.getId() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
```

---

### Next Step
1. Select all and replace `Untitled.gs`, save, and select **`diagnoseSyncEnvironment`** from the top dropdown → click **Run**.
2. Paste the Execution Log output here (or if it shows clean counts, run **`syncCleanMarkdown`** and deploy **New version** under **Deploy → Manage deployments**).

---

## Model

That diagnostic output explains the `Out of memory error.` cleanly:
* No single file is `>10 MB`, **but** `last_scan_iso` is **`(empty)`** and `_sync_state.json` only has **20** tracked files out of **726**.
* Because `last_scan_iso` was empty, `syncCleanMarkdown()` tried to read and `JSON.parse()` **706 Drive files in a single execution**—exhausting Apps Script's Blob/V8 memory after ~31 seconds.

Before running `syncCleanMarkdown()`, let's check **two things** in 5 seconds so we don't accidentally re-render 700 already-converted chats or miss differently-named `ScriptProperties` keys from your old script:
1. Whether your previous script saved state/cursor under **other key names** in `ScriptProperties`.
2. How many `.md` and `.pdf` files **already exist** in `AI Studio Markdown/` and `AI Studio PDFs/`.

Paste this small read-only helper at the very bottom of `Untitled.gs`, select **`inspectExistingState`** from the dropdown, click **Run**, and send a screenshot of the Execution Log (it masks all tokens/secrets):

```javascript
function inspectExistingState() {
  const props = PropertiesService.getScriptProperties();
  const keys = props.getKeys();
  const prefixCounts = {};
  const nonSecretKeys = [];

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (/token|secret|url/i.test(k)) {
      nonSecretKeys.push(k + ' [MASKED]');
      continue;
    }
    const m = k.match(/^([a-zA-Z0-9]+_)/);
    const prefix = m ? m[1] : k;
    prefixCounts[prefix] = (prefixCounts[prefix] || 0) + 1;
    if (!/^[a-zA-Z0-9]+_[A-Za-z0-9_-]{15,}$/.test(k)) {
      nonSecretKeys.push(k + ' = ' + String(props.getProperty(k) || '').substring(0, 60));
    }
  }

  function countFolder(name) {
    const it = DriveApp.getFoldersByName(name);
    if (!it.hasNext()) return 0;
    const f = it.next().getFiles();
    let n = 0;
    while (f.hasNext()) { if (!f.next().isTrashed()) n++; }
    return n;
  }

  const src = getSourceFolders_();
  let totalBytes = 0;
  const sizes = [];
  for (let i = 0; i < src.folders.length; i++) {
    const fit = src.folders[i].folder.getFiles();
    while (fit.hasNext()) {
```
