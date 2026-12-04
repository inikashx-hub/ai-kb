# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 9/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 9/40]
<!-- Q-MAP: Q1: 2. Google Apps Script — Complete `Untitled.gs` (100% Aligned -->

## 2. Google Apps Script — Complete `Untitled.gs` (100% Aligned with `render.py` + `_sync_state.json`)

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs (render.py schema) + Public ai-kb Sync.
 * - Uses Drive-backed _sync_state.json (sync_state_file_id_v2 / gh_state_file_id) with LockService merges.
 * - Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Script Properties.
 * - Supports [kb] / [core] on BOTH folder names (e.g. "English[KB]") and file names, plus "KB/" subfolders.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

  // Private PDF Worker Repo
  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  // Public Selective Knowledge Base Repo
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
  STATE_FILE_NAME: '_sync_state.json',
  STATE_PROP_KEY: 'sync_state_file_id_v2',
  LEGACY_STATE_PROP_KEY: 'gh_state_file_id',

  PDF_IDLE_MINUTES: 25,
  PDF_BATCH_HOURS: 4,
  PDF_MAX_JOBS_PER_RUN: 10,
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024,
  MAX_JSON_BYTES: 15 * 1024 * 1024,
  CHECKPOINT_EVERY_FILES: 20,

  IGNORED_EXTENSIONS_REGEX: /\.(pdf|png|jpe?g|gif|webp|zip|rar|7z|mp3|mp4|wav|mov|epub|docx?|xlsx?|pptx?|exe|bin)$/i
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

function getOrCreateStateFile_(props, mdFolder) {
  const savedId = props.getProperty(CONFIG.STATE_PROP_KEY) || props.getProperty(CONFIG.LEGACY_STATE_PROP_KEY);
  if (savedId) {
    try {
      const f = DriveApp.getFileById(savedId);
      if (!f.isTrashed()) {
        if (!props.getProperty(CONFIG.STATE_PROP_KEY)) {
          props.setProperty(CONFIG.STATE_PROP_KEY, f.getId());
        }
        return f;
      }
    } catch (e) {}
  }

  const it = mdFolder.getFilesByName(CONFIG.STATE_FILE_NAME);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) {
      props.setProperty(CONFIG.STATE_PROP_KEY, f.getId());
      return f;
    }
  }

  const initial = {
    version: 2,
    lastScanMs: Number(props.getProperty('gh_last_scan_ms') || 0),
    lastPdfDispatchMs: Number(props.getProperty('gh_last_pdf_dispatch_ms') || 0),
    lastKbDispatchMs: Number(props.getProperty('gh_last_kb_dispatch_ms') || 0),
    folderSignatures: {},
    files: {}
  };
  const created = mdFolder.createFile(CONFIG.STATE_FILE_NAME, JSON.stringify(initial), MimeType.PLAIN_TEXT);
  props.setProperty(CONFIG.STATE_PROP_KEY, created.getId());
  return created;
}

function readState_(stateFile) {
  try {
    const raw = stateFile.getBlob().getDataAsString('UTF-8');
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version || 2,
        lastScanMs: Number(parsed.lastScanMs || 0),
        lastPdfDispatchMs: Number(parsed.lastPdfDispatchMs || 0),
        lastKbDispatchMs: Number(parsed.lastKbDispatchMs || 0),
        folderSignatures: parsed.folderSignatures || {},
        files: parsed.files || {}
      };
    }
  } catch (e) {
    console.warn('State parse fallback: ' + e.message);
  }
  return { version: 2, lastScanMs: 0, lastPdfDispatchMs: 0, lastKbDispatchMs: 0, folderSignatures: {}, files: {} };
}

function commitStateDelta_(stateFile, dirtyFilesMap, deletedIds, metaUpdates) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const latest = readState_(stateFile);
    if (metaUpdates) {
      if (metaUpdates.lastScanMs !== undefined) latest.lastScanMs = metaUpdates.lastScanMs;
      if (metaUpdates.lastPdfDispatchMs !== undefined) latest.lastPdfDispatchMs = metaUpdates.lastPdfDispatchMs;
      if (metaUpdates.lastKbDispatchMs !== undefined) latest.lastKbDispatchMs = metaUpdates.lastKbDispatchMs;
      if (metaUpdates.folderSignatures) latest.folderSignatures = metaUpdates.folderSignatures;
    }
    if (deletedIds && deletedIds.length) {
      for (const id of deletedIds) delete latest.files[id];
    }
    if (dirtyFilesMap) {
      for (const id of Object.keys(dirtyFilesMap)) {
        const cur = latest.files[id] || {};
        const upd = dirtyFilesMap[id];
        // Preserve newer PDF delivery fields written concurrently by doPost
        if (cur.pt && (!upd.pt || cur.pt > upd.pt) && cur.p) {
          upd.p = cur.p;
          upd.pt = cur.pt;
          upd.tc = cur.tc;
          upd.th = cur.th;
          upd.part = cur.part;
          upd.partStartTc = cur.partStartTc;
          delete upd.qa;
        }
        latest.files[id] = upd;
      }
    }
    stateFile.setContent(JSON.stringify(latest));
    return latest;
  } finally {
    lock.releaseLock();
  }
}

function hashTurns_(turns) {
  const raw = JSON.stringify(turns);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
}

function syncCleanMarkdown() {
  syncCleanMarkdown_(false, false);
}

function flushPendingPdfsNow() {
  syncCleanMarkdown_(true, false);
}

function flushKbSyncNow() {
  syncCleanMarkdown_(false, true);
}

function syncCleanMarkdown_(forcePdfFlush, forceKbFlush) {
  const cache = CacheService.getScriptCache();
  if (cache.get('gh_sync_running')) return;
  cache.put('gh_sync_running', '1', 300);

  const startTime = Date.now();
  const fullScan = forcePdfFlush || forceKbFlush;

  try {
    const { token, kbToken } = getSecrets_();
    const props = PropertiesService.getScriptProperties();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let state = readState_(stateFile);

    const rootId = DriveApp.getRootFolder().getId();
    const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);
    const sourceFolders = getSourceFolders_();

    // Detect folder renames/moves via folder signature map
    const folderSigs = Object.assign({}, state.folderSignatures || {});
    let folderTopologyChanged = false;
    for (const sf of sourceFolders) {
      const sig = sf.getName() + '|' + sf.getLastUpdated().getTime();
      if (folderSigs[sf.getId()] !== sig) {
        folderTopologyChanged = true;
        folderSigs[sf.getId()] = sig;
      }
    }

    const lastScanMs = Number(state.lastScanMs || 0);
    const sinceIso = (!fullScan && !folderTopologyChanged && lastScanMs > 0)
      ? new Date(lastScanMs - 5 * 60 * 1000).toISOString()
      : '';

    const files = [];
    for (const f of sourceFolders) collectFiles_(f, visited, files, sinceIso);

    const seen = new Set(files.map(f => f.getId()));
    try {
      const baseQ = 'mimeType = "application/vnd.google-makersuite.prompt" and trashed = false';
      const fullQ = sinceIso ? `${baseQ} and modifiedDate > "${sinceIso}"` : baseQ;
      const q = DriveApp.searchFiles(fullQ);
      while (q.hasNext()) {
        const pf = q.next();
        if (!seen.has(pf.getId())) { seen.add(pf.getId()); files.push(pf); }
      }
    } catch (e) {}

    const dirtyFiles = {};
    const deletedIds = [];
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive
    for (let i = 0; i < files.length; i++) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      const file = files[i];
      if (file.isTrashed()) continue;
      const fname = file.getName();
      if (fname === CONFIG.STATE_FILE_NAME || fname.startsWith('.')) continue;
      if (CONFIG.IGNORED_EXTENSIONS_REGEX.test(fname)) continue;

      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (file.getSize() > CONFIG.MAX_JSON_BYTES) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const prev = Object.assign({}, state.files[id] || {});
      const targetKbPath = resolveKbTarget_(file, cleanName_(fname), rootId);

      const needsMd = prev.t !== updatedMs || !prev.m;
      const needsKbPathSync = (targetKbPath || '') !== (prev.kbTarget || '') || (targetKbPath || '') !== (prev.kbP || '');
      if (!needsMd && !needsKbPathSync) continue;

      if (needsMd) {
        let data = null;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) {}

        if (data && (data.chunkedPrompt || data.contents || data.runSettings)) {
          const chat = extractCleanChat_(data, file);
          const baseName = cleanName_(fname);
          const mdName = `${baseName}.md`;
          const fullMdText = renderCleanMd_(chat);

          let mdId = prev.m || null;
          if (!mdId) {
            const byName = mdFolder.getFilesByName(mdName);
            while (byName.hasNext()) {
              const ef = byName.next();
              if (!ef.isTrashed()) { mdId = ef.getId(); break; }
            }
          }
          let updated = false;
          if (mdId) {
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

          prev.t = updatedMs;
          prev.m = mdId;
          delete prev.isPlainText;
          delete prev.baselineSettled;
          mdCount++;
        } else if (targetKbPath && /\.(md|txt)$/i.test(fname)) {
          prev.t = updatedMs;
          prev.m = id;
          prev.isPlainText = true;
        } else {
          continue;
        }
      }

      if (targetKbPath) prev.kbTarget = targetKbPath;
      else delete prev.kbTarget;

      state.files[id] = prev;
      dirtyFiles[id] = prev;

      if (Object.keys(dirtyFiles).length % CONFIG.CHECKPOINT_EVERY_FILES === 0) {
        state = commitStateDelta_(stateFile, dirtyFiles, null, { folderSignatures: folderSigs });
        for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
      }
    }

    const meta1 = { folderSignatures: folderSigs };
    if (!paused) meta1.lastScanMs = startTime;
    if (Object.keys(dirtyFiles).length > 0 || !paused || folderTopologyChanged) {
      state = commitStateDelta_(stateFile, dirtyFiles, null, meta1);
      for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing
    const lastPdfMs = Number(state.lastPdfDispatchMs || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      const candidates = [];
      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || prev.isPlainText) continue;
        if (prev.baselineSettled && prev.pt === prev.t) continue;
        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;
        candidates.push({ id, prev });
      }
      // Process newest chats first
      candidates.sort((a, b) => (b.prev.t || 0) - (a.prev.t || 0));

      for (const item of candidates) {
        if (queuedPdfCount >= CONFIG.PDF_MAX_JOBS_PER_RUN) break;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        const id = item.id;
        const prev = Object.assign({}, item.prev);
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
              dirtyFiles[id] = prev;
              continue;
            }
          }
        }

        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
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
          const jobPayload = {
            sourceId: id, updatedMs, baseName, pdfName, mode, existingPdfId,
            expectedTc, nextTc: fullTc, nextTh: fullTh, part, partStartTc,
            mdText: jobMdText, assets
          };
          if (pushJobToGitHub_(`jobs/${id}.json`, jobPayload, token)) {
            prev.qt = updatedMs;
            prev.qa = Date.now();
            queuedPdfCount++;
          }
        }
        dirtyFiles[id] = prev;
      }

      const meta2 = {};
      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused && candidates.length <= CONFIG.PDF_MAX_JOBS_PER_RUN) {
          meta2.lastPdfDispatchMs = Date.now();
        }
      }
      if (Object.keys(dirtyFiles).length > 0 || meta2.lastPdfDispatchMs !== undefined) {
        state = commitStateDelta_(stateFile, dirtyFiles, null, meta2);
        for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo
    const lastKbMs = Number(state.lastKbDispatchMs || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const kbOps = [];
      const pendingStateUpdates = [];
      let totalNeedingKb = 0;

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || !prev.m) continue;
        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;
        totalNeedingKb++;

        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) continue;
        if (Date.now() - startTime > 240000) { paused = true; break; }

        let srcFile;
        try { srcFile = DriveApp.getFileById(id); } catch (e) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            deletedIds.push(id);
          }
          continue;
        }

        if (srcFile.isTrashed() || !targetPath) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            const next = Object.assign({}, prev);
            delete next.kbP; delete next.kbT; delete next.kbTarget;
            pendingStateUpdates.push({ id, prev: next });
          }
          continue;
        }

        const updatedMs = srcFile.getLastUpdated().getTime();
        if (!forceKbFlush && (Date.now() - updatedMs < kbIdleMs)) continue;

        let mdText = '';
        try {
          const mdFile = DriveApp.getFileById(prev.m);
          if (mdFile.isTrashed()) continue;
          mdText = mdFile.getBlob().getDataAsString('UTF-8');
        } catch (e) { continue; }

        if (oldPath && oldPath !== targetPath) {
          kbOps.push({ path: oldPath, content: null });
        }
        kbOps.push({ path: targetPath, content: mdText });
        const next = Object.assign({}, prev);
        next.kbP = targetPath;
        next.kbT = prev.t;
        pendingStateUpdates.push({ id, prev: next });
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
          kbSyncedCount = pendingStateUpdates.length;
          for (const item of pendingStateUpdates) dirtyFiles[item.id] = item.prev;
          const meta3 = {};
          // Cooldown trap fix: only start cooldown timer when backlog is cleared
          if (!paused && totalNeedingKb <= CONFIG.KB_MAX_BATCH_FILES) {
            meta3.lastKbDispatchMs = Date.now();
          }
          commitStateDelta_(stateFile, dirtyFiles, deletedIds, meta3);
        }
      }
    }

    console.log(paused
      ? `Paused at time guard. Scanned: ${files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}.`
      : `Done! Scanned: ${files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}`);
  } finally {
    cache.remove('gh_sync_running');
  }
}

function sanitizePathSlug_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
}

function resolveKbTarget_(file, baseName, rootId) {
  const rawName = file.getName();
  let isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  let isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);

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
        if (CONFIG.KB_CORE_TAG_REGEX.test(segs[i])) isCoreTag = true;
        if (CONFIG.KB_TAG_REGEX.test(segs[i])) isKbTag = true;
        chain.unshift(segs[i]);
      }
    }
    cur = parent;
  }

  const kbIdx = chain.findIndex(n => n.toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase());
  const inKbFolder = kbIdx !== -1;
  if (!isCoreTag && !isKbTag && !inKbFolder) return null;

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
    return `core/${cleanFile}.md`;
  }
  if (cleanFolders.length > 0) {
    return `chats/${cleanFolders.join('/')}/${cleanFile}.md`;
  }
  return `chats/${cleanFile}.md`;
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
  const stateFile = getOrCreateStateFile_(props, mdFolder);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const state = readState_(stateFile);
    let settled = 0;
    for (const id of Object.keys(state.files)) {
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
  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const stateFile = getOrCreateStateFile_(props, mdFolder);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let resetCount = 0;
  try {
    const state = readState_(stateFile);
    state.lastScanMs = 0;
    state.lastPdfDispatchMs = 0;
    state.lastKbDispatchMs = 0;
    for (const id of Object.keys(state.files)) {
      const st = state.files[id];
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget; delete st.isPlainText;
      delete st.baselineSettled;
      resetCount++;
    }
    stateFile.setContent(JSON.stringify(state));
  } finally {
    lock.releaseLock();
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_(true, true);
}

// --- WEB APP RECEIVER (Exact match for render.py) ---
function doPost(e) {
  try {
    const { secret } = getSecrets_();
    const payload = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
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

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const props = PropertiesService.getScriptProperties();
      const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
      const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
```
