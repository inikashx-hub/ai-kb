# Subject Pack: miscellaneous (Part 3/9 · Oldest-First)


---
## FILE: `chats/Optimizing Two-Step LLM Routing.md` [Part 5/5 · 4. Enforce Strict Router & Grounding Rules]

## [Chapter Context: 4. Enforce Strict Router & Grounding Rules]

## User

Choice A

## Model

Let's implement **Choice A (Selective Sync)**.

Every 15 minutes, Apps Script will continue building clean `.md` files privately in Google Drive for **all 50 chats/day**. Then, in **4-hour batches** (after 15 minutes of idle time), it will push **only** selected study chats into `inikashx-hub/ai-kb` in **one single batched Git commit** (so `build-kb.yml` only rebuilds once per batch, keeping `.git` history tiny).

### How You Control What Goes to `ai-kb`
Any chat stays **100% private in Google Drive** *unless* it matches one of these simple rules:
1. **Tag in filename:** Add **`[kb]`** anywhere in the chat title/filename (e.g., `Percentages Tricks [kb]`) → syncs to `chats/<your-subject-folder>/...` in `ai-kb` (the `[kb]` tag is automatically stripped from the GitHub filename).
2. **Core cheat sheets:** Add **`[core]`** in the filename (e.g., `Math Formulas [core]`) → syncs to `core/` in `ai-kb` (always loaded in Tier 1 `hot-core.md`).
3. **Or use a `KB` folder:** Put files inside a folder named **`KB`** inside your AI Studio folder (e.g., `Google AI Studio/KB/Maths/...` or `Google AI Studio/KB/core/...`) → auto-syncs everything inside `KB/` without needing `[kb]` in every filename.

### Step 1: Give Apps Script Write Access to `ai-kb` (Important!)
In Apps Script → **Project Settings → Script Properties**, check your `GITHUB_TOKEN`:
* If your `GITHUB_TOKEN` is a fine-grained token scoped **only** to `AI-Studio-pdf-worker`, either:
  * **Option 1:** Edit that token on GitHub to also grant **Contents: Read and write** on **`ai-kb`**, **OR**
  * **Option 2:** Create a second fine-grained token for `ai-kb` (**Contents: Read and write**) and add it to Script Properties as **`AI_KB_TOKEN`** (the script checks `AI_KB_TOKEN` first and falls back to `GITHUB_TOKEN`).

### Step 2: Replace Your Google Apps Script with This Complete Code
Select all, delete your old script, paste this in, and save (`syncCleanMarkdown` stays on your existing 15-minute trigger, and you get a new **`flushKbSyncNow()`** function if you ever want an immediate push to `ai-kb`!):

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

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
  KB_IDLE_MINUTES: 15,        // Wait 15 min idle before pushing to ai-kb
  KB_BATCH_HOURS: 4,          // Push batched commit to ai-kb at most every 4 hours
  KB_MAX_BATCH_FILES: 25,

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_PREFIX: 'gh_sync_',
  SCAN_STATE_KEY: 'gh_last_scan_ms',
  DISPATCH_STATE_KEY: 'gh_last_pdf_dispatch_ms',
  KB_DISPATCH_STATE_KEY: 'gh_last_kb_dispatch_ms',

  PDF_IDLE_MINUTES: 25,       // Only build PDF after chat has been idle for 25 min
  PDF_BATCH_HOURS: 4,         // Trigger GitHub PDF batch at most every 4 hours (max 6x/day)
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024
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
  syncCleanMarkdown_(false, false);
}

// Run manually anytime you want pending PDFs built immediately
function flushPendingPdfsNow() {
  syncCleanMarkdown_(true, false);
}

// Run manually anytime you want [kb] / [core] chats pushed to ai-kb immediately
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
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);

    const props = PropertiesService.getScriptProperties();
    const lastScanMs = Number(props.getProperty(CONFIG.SCAN_STATE_KEY) || 0);
    const sinceIso = (!fullScan && lastScanMs > 0)
      ? new Date(lastScanMs - 5 * 60 * 1000).toISOString()
      : '';

    const files = [];
    for (const f of getSourceFolders_()) collectFiles_(f, visited, files, sinceIso);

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

    const stateMap = props.getProperties();
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive (0 GitHub minutes)
    for (const file of files) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      if (file.isTrashed()) continue;
      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (file.getSize() > 15 * 1024 * 1024) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const key = CONFIG.STATE_PREFIX + id;
      let prev = {};
      if (stateMap[key]) { try { prev = JSON.parse(stateMap[key]); } catch (e) {} }

      const targetKbPath = resolveKbTarget_(file, cleanName_(file.getName()));
      const needsMd = prev.t !== updatedMs || !prev.m;
      const needsKbPathSync = (targetKbPath || '') !== (prev.kbP || '');
      if (!needsMd && !needsKbPathSync) continue;

      if (needsMd) {
        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
        const baseName = cleanName_(file.getName());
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
        mdCount++;
      }

      if (targetKbPath) prev.kbTarget = targetKbPath;
      else delete prev.kbTarget;

      saveStateKey_(props, stateMap, key, prev);
    }

    if (!paused) {
      props.setProperty(CONFIG.SCAN_STATE_KEY, String(startTime));
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing
    const lastPdfMs = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t) continue;

        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > 15 * 1024 * 1024) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
        const baseName = cleanName_(file.getName());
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
        saveStateKey_(props, stateMap, key, prev);
      }

      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused) props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo (1 single commit for all changed [kb]/[core] files)
    const lastKbMs = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;

    if (canDispatchKb && !paused) {
      const kbOps = [];
      const pendingStateUpdates = [];

      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;
        if (Date.now() - startTime > 240000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t || !prev.m) continue;

        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let srcFile;
        try { srcFile = DriveApp.getFileById(id); } catch (e) { continue; }

        // If source file was trashed or [kb] tag removed, delete old file from ai-kb
        if (srcFile.isTrashed() || !targetPath) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            delete prev.kbP; delete prev.kbT; delete prev.kbTarget;
            pendingStateUpdates.push({ key, prev });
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
        prev.kbP = targetPath;
        prev.kbT = prev.t;
        pendingStateUpdates.push({ key, prev });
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
          for (const item of pendingStateUpdates) {
            saveStateKey_(props, stateMap, item.key, item.prev);
          }
          if (!paused) props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
        }
      }
    }

    console.log(paused
      ? `Paused at time guard. MD: ${mdCount}, PDF queued: ${queuedPdfCount}, KB synced: ${kbSyncedCount}.`
      : `Done! MD: ${mdCount}, PDF batch queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}`);
  } finally {
    cache.remove('gh_sync_running');
  }
}

function saveStateKey_(props, stateMap, key, prev) {
  const pLock = LockService.getScriptLock();
  pLock.waitLock(10000);
  try {
    let latest = {};
    const latestRaw = props.getProperty(key);
    if (latestRaw) { try { latest = JSON.parse(latestRaw); } catch (e) {} }
    const merged = Object.assign({}, latest, prev);
    if (!prev.kbP) delete merged.kbP;
    if (!prev.kbT) delete merged.kbT;
    if (!prev.kbTarget) delete merged.kbTarget;
    const serialized = JSON.stringify(merged);
    props.setProperty(key, serialized);
    stateMap[key] = serialized;
  } finally {
    pLock.releaseLock();
  }
}

function sanitizePathSlug_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
}

function resolveKbTarget_(file, baseName) {
  const rawName = file.getName();
  const isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  const isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);

  const chain = [];
  let cur = file;
  for (let depth = 0; depth < 6; depth++) {
    const parents = cur.getParents();
    if (!parents.hasNext()) break;
    const parent = parents.next();
    const pName = parent.getName();
    if (CONFIG.SOURCE_FOLDER_NAMES.some(n => n.toLowerCase() === pName.toLowerCase())) break;
    chain.unshift(pName);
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

  if (isCoreTag || (relFolders.length > 0 && relFolders[0].toLowerCase() === 'core')) {
    return `core/${cleanFile}.md`;
  }
  if (relFolders.length > 0) {
    const folderPath = relFolders.map(sanitizePathSlug_).join('/');
    return `chats/${folderPath}/${cleanFile}.md`;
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
      // Only delete if path actually exists on remote branch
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

function requeueAllPastChats() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.SCAN_STATE_KEY);
  props.deleteProperty(CONFIG.DISPATCH_STATE_KEY);
  props.deleteProperty(CONFIG.KB_DISPATCH_STATE_KEY);
  const all = props.getProperties();
  let resetCount = 0;

  for (const key of Object.keys(all)) {
    if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
    try {
      const st = JSON.parse(all[key]);
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget;
      props.setProperty(key, JSON.stringify(st));
      resetCount++;
    } catch (e) {}
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_(true, true);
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

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
      const props = PropertiesService.getScriptProperties();
      const key = CONFIG.STATE_PREFIX + payload.sourceId;

      let prev = {};
      const raw = props.getProperty(key);
      if (raw) { try { prev = JSON.parse(raw); } catch (err) {} }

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
      delete prev.qa;
      props.setProperty(key, JSON.stringify(prev));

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

/* ===== Text Cleaning & Extraction ===== */

function joinStreamText_(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (/^[,.;:!?)}\]'"*]/.test(b) || /[(\[{\"'*-]$/.test(a)) return a + b;
  return a + ' ' + b;
}

function cleanTextArtifacts_(raw) {
  let text = String(raw || '').replace(/\r\n/g, '\n').replace(/\f/g, '\n');
  if (((text.match(/^[ \t]*```/gm) || []).length % 2) === 1) text += '\n```';

  const code = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => {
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
        appendItem(role, { type: 'text', text: `\n\`\`\`${(p.executableCode.language || 'python').toLowerCase()}\n${p.executableCode.code}\n\`\`\`\n` }, joinStreamText_);
      } else if (p.codeExecutionResult?.output) {
        appendItem(role, { type: 'text', text: `\n**Execution Output:**\n\`\`\`text\n${p.codeExecutionResult.output}\n\`\`\`\n` }, joinStreamText_);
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
  if (partNum) {
    lines.push(`# ${chat.title} (Part ${partNum})`, '');
  }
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
  for (const n of CONFIG.SOURCE_FOLDER_NAMES) {
    const it = DriveApp.getFoldersByName(n);
    while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) out.push(f); }
  }
  return out;
}

function getOrCreateFolder_(name) {
  const it = DriveApp.getFoldersByName(name);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFolder(name);
}

function collectFiles_(folder, visited, out, sinceIso) {
  const id = folder.getId();
  if (visited.has(id)) return;
  visited.add(id);
  const fi = sinceIso
    ? folder.searchFiles(`trashed = false and modifiedDate > "${sinceIso}"`)
    : folder.getFiles();
  while (fi.hasNext()) out.push(fi.next());
  const si = folder.getFolders();
  while (si.hasNext()) {
    const s = si.next();
    if (!s.isTrashed()) collectFiles_(s, visited, out, sinceIso);
  }
}

function cleanName_(raw) {
  return raw.replace(/\.(json|prompt|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled prompt';
}
```

### Quick Test to Verify End-to-End
1. Make sure your `GITHUB_TOKEN` (or a new `AI_KB_TOKEN` in Script Properties) has **Contents: Read & write** on `inikashx-hub/ai-kb`.
2. Add **`[kb]`** to the name of one chat JSON in Drive (or move one chat into `Google AI Studio/KB/Maths/`).
3. In Apps Script, select **`flushKbSyncNow`** and tap **Run**.
4. Within ~20 seconds, you’ll see that file land cleanly in `inikashx-hub/ai-kb`, trigger `build-kb.yml`, and automatically generate its 1-turn Subject Pack in `_ai_bundles/packs-list.txt` and Cold Bundle in `_ai_bundles/llms.txt`!

## User

I don't know how to edit the token

## Model

First, check which kind of token you already have—you might not even need to edit it!

### Step 1: Check Your Token Prefix in Apps Script
1. In Google Apps Script, tap **Project Settings (⚙️ gear icon)** on the left.
2. Scroll down to **Script Properties** and look at `GITHUB_TOKEN`:
   * If it starts with **`ghp_`** *(Classic token)* → **You don’t need to change anything!** It already works on both repos.
   * If it starts with **`github_pat_`** *(Fine-grained token)* → Follow Step 2 below.

### Step 2: Grant Access to `ai-kb` on GitHub
Open **`https://github.com/settings/personal-access-tokens`** in your phone browser *(or tap your **Profile picture → Settings → scroll down to Developer settings → Personal access tokens → Fine-grained tokens**)*.

From there, pick whichever is easier:

#### Easiest Way: Edit Your Existing Token *(No Apps Script Changes Needed)*
1. Tap the **name** of your existing token.
2. Scroll to **Repository access** → choose **Only select repositories**.
3. Make sure **BOTH `AI-Studio-pdf-worker` AND `ai-kb`** are checked! *(Double-check that `AI-Studio-pdf-worker` stays selected so your PDF builder doesn't lose access.)*
4. Under **Repository permissions**, confirm **Contents** is set to **Read and write** (keep **Actions** / **Workflows** as-is for your PDF worker).
5. Tap **Save** / **Update permissions** at the bottom. Done—your token string stays the same!

#### Alternative Way: Add a Separate `AI_KB_TOKEN` *(Zero Risk to PDF Worker)*
1. On the **Fine-grained tokens** page, tap **Generate new token**.
2. **Token name:** `ai-kb-sync` (pick any **Expiration** you prefer).
3. **Repository access:** **Only select repositories** → select **`ai-kb`**.
4. **Repository permissions → Contents:** **Read and write**.
5. Tap **Generate token** and copy the `github_pat_...` string.
6. Back in Apps Script → **Project Settings (⚙️) → Script Properties → Add script property**:
   * **Property:** `AI_KB_TOKEN`
   * **Value:** *(paste your new token)*
   * Tap **Save script properties**.

Once done, tag one chat in Drive with `[kb]` (or run **`flushKbSyncNow`** in Apps Script) to test the sync!

## Model

Your script pasted cleanly and ran with **zero errors**!

`MD: 0, PDF batch queued: 0, ai-kb synced: 0` just means your existing Drive files were already synced to Markdown, and **none of the source chats are marked for `ai-kb` yet**.

### How to Run Your First `ai-kb` Sync Test
1. **Go to your source AI Studio folder in Google Drive** (`Google AI Studio` or `AI Studio` — *not* `AI Studio Markdown`).
2. Pick one study chat (for example, inside `Maths/`) and either:
   * **Rename it** to include **`[kb]`** (e.g., `Percentages [kb]`), **OR**
   * Move it into a subfolder named **`KB`** inside `Google AI Studio` (e.g., `Google AI Studio/KB/Maths/`).
   *(Remember: `[core]` sends it to `core/` for Tier 1 instead.)*
3. Come back to Apps Script and tap **Run** on **`flushKbSyncNow`**.

### What to Look For in the Execution Log
* **Success:** You'll see `ai-kb synced: 1` (and the chat will appear inside `inikashx-hub/ai-kb/chats/...` within seconds).
* **If it logs a `403` or `404` error:** That just means the token needs `Contents: Read & write` access to `ai-kb`—share the exact log message if that happens and we'll sort it right away!

## User

I renamed it in drive. But, app script still shows 0 processed

## Model

Look at your Drive screenshot—that explains it immediately!

Look at **`Google AI Studio/KB/English` (Modified 8:02 pm)** in `My Drive`:
1. Unlike GitHub, **Google Drive does not create nested folders when you type `/`**—so it created one flat folder at the root of `My Drive` literally named `"Google AI Studio/KB/English"`.
2. Because that folder sits at `My Drive` root (outside `Google AI Studio`) and its literal name isn't `"KB"`, Apps Script skipped it. *(Also remember: always put `[kb]` or `KB/` on your **source AI Studio chat files**, not the `.md` copies inside `AI Studio Markdown`.)*

### Quick 2-Step Fix

#### 1. (Optional Tidy-Up in Drive)
You can either keep that folder as-is (the updated script below now handles `/` in Drive folder names too!), **or** organize cleanly as:
* `My Drive` → create folder **`KB`** → create **`English`**, **`Maths`**, etc. inside **`KB`** → move source chats in.
* **Or** leave chats inside `General Awareness` / `Google AI Studio` and just add **`[kb]`** to the chat filename.

#### 2. Update Apps Script (Now Scans `My Drive/KB`, Handles `/`, & Logs Counts)
Paste this updated complete code (adds `KB` root scanning, strips `My Drive` from paths, handles slash-named folders like `Google AI Studio/KB/English`, and prints `Scanned` + `KB tracked` counts in the log):

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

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
  KB_IDLE_MINUTES: 15,        // Wait 15 min idle before pushing to ai-kb
  KB_BATCH_HOURS: 4,          // Push batched commit to ai-kb at most every 4 hours
  KB_MAX_BATCH_FILES: 25,

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_PREFIX: 'gh_sync_',
  SCAN_STATE_KEY: 'gh_last_scan_ms',
  DISPATCH_STATE_KEY: 'gh_last_pdf_dispatch_ms',
  KB_DISPATCH_STATE_KEY: 'gh_last_kb_dispatch_ms',

  PDF_IDLE_MINUTES: 25,       // Only build PDF after chat has been idle for 25 min
  PDF_BATCH_HOURS: 4,         // Trigger GitHub PDF batch at most every 4 hours (max 6x/day)
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024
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
  syncCleanMarkdown_(false, false);
}

// Run manually anytime you want pending PDFs built immediately
function flushPendingPdfsNow() {
  syncCleanMarkdown_(true, false);
}

// Run manually anytime you want [kb] / [core] chats pushed to ai-kb immediately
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
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const rootId = DriveApp.getRootFolder().getId();
    const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);

    const props = PropertiesService.getScriptProperties();
    const lastScanMs = Number(props.getProperty(CONFIG.SCAN_STATE_KEY) || 0);
    const sinceIso = (!fullScan && lastScanMs > 0)
      ? new Date(lastScanMs - 5 * 60 * 1000).toISOString()
      : '';

    const files = [];
    for (const f of getSourceFolders_()) collectFiles_(f, visited, files, sinceIso);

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

    const stateMap = props.getProperties();
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive (0 GitHub minutes)
    for (const file of files) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      if (file.isTrashed()) continue;
      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (file.getSize() > 15 * 1024 * 1024) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const key = CONFIG.STATE_PREFIX + id;
      let prev = {};
      if (stateMap[key]) { try { prev = JSON.parse(stateMap[key]); } catch (e) {} }

      const targetKbPath = resolveKbTarget_(file, cleanName_(file.getName()), rootId);
      const needsMd = prev.t !== updatedMs || !prev.m;
      const needsKbPathSync = (targetKbPath || '') !== (prev.kbTarget || '') || (targetKbPath || '') !== (prev.kbP || '');
      if (!needsMd && !needsKbPathSync) continue;

      if (needsMd) {
        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
        const baseName = cleanName_(file.getName());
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
        mdCount++;
      }

      if (targetKbPath) prev.kbTarget = targetKbPath;
      else delete prev.kbTarget;

      saveStateKey_(props, stateMap, key, prev);
    }

    if (!paused) {
      props.setProperty(CONFIG.SCAN_STATE_KEY, String(startTime));
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing
    const lastPdfMs = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t) continue;

        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > 15 * 1024 * 1024) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
        const baseName = cleanName_(file.getName());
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
        saveStateKey_(props, stateMap, key, prev);
      }

      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused) props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo
    const lastKbMs = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const kbOps = [];
      const pendingStateUpdates = [];

      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;
        if (Date.now() - startTime > 240000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t || !prev.m) continue;

        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let srcFile;
        try { srcFile = DriveApp.getFileById(id); } catch (e) { continue; }

        if (srcFile.isTrashed() || !targetPath) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            delete prev.kbP; delete prev.kbT; delete prev.kbTarget;
            pendingStateUpdates.push({ key, prev });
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
        prev.kbP = targetPath;
        prev.kbT = prev.t;
        pendingStateUpdates.push({ key, prev });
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
          for (const item of pendingStateUpdates) {
            saveStateKey_(props, stateMap, item.key, item.prev);
          }
          if (!paused) props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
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

function saveStateKey_(props, stateMap, key, prev) {
  const pLock = LockService.getScriptLock();
  pLock.waitLock(10000);
  try {
    let latest = {};
    const latestRaw = props.getProperty(key);
    if (latestRaw) { try { latest = JSON.parse(latestRaw); } catch (e) {} }
    const merged = Object.assign({}, latest, prev);
    if (!prev.kbP) delete merged.kbP;
    if (!prev.kbT) delete merged.kbT;
    if (!prev.kbTarget) delete merged.kbTarget;
    const serialized = JSON.stringify(merged);
    props.setProperty(key, serialized);
    stateMap[key] = serialized;
  } finally {
    pLock.releaseLock();
  }
}

function sanitizePathSlug_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
}

function resolveKbTarget_(file, baseName, rootId) {
  const rawName = file.getName();
  const isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  const isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);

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

  if (isCoreTag || (relFolders.length > 0 && relFolders[0].toLowerCase() === 'core')) {
    return `core/${cleanFile}.md`;
  }
  if (relFolders.length > 0) {
    const folderPath = relFolders.map(sanitizePathSlug_).join('/');
    return `chats/${folderPath}/${cleanFile}.md`;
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

function requeueAllPastChats() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.SCAN_STATE_KEY);
  props.deleteProperty(CONFIG.DISPATCH_STATE_KEY);
  props.deleteProperty(CONFIG.KB_DISPATCH_STATE_KEY);
  const all = props.getProperties();
  let resetCount = 0;

  for (const key of Object.keys(all)) {
    if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
    try {
      const st = JSON.parse(all[key]);
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget;
      props.setProperty(key, JSON.stringify(st));
      resetCount++;
    } catch (e) {}
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_(true, true);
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

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
      const props = PropertiesService.getScriptProperties();
      const key = CONFIG.STATE_PREFIX + payload.sourceId;

      let prev = {};
      const raw = props.getProperty(key);
      if (raw) { try { prev = JSON.parse(raw); } catch (err) {} }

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
      delete prev.qa;
      props.setProperty(key, JSON.stringify(prev));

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

/* ===== Text Cleaning & Extraction ===== */

function joinStreamText_(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (/^[,.;:!?)}\]'"*]/.test(b) || /[(\[{\"'*-]$/.test(a)) return a + b;
  return a + ' ' + b;
}

function cleanTextArtifacts_(raw) {
  let text = String(raw || '').replace(/\r\n/g, '\n').replace(/\f/g, '\n');
  if (((text.match(/^[ \t]*```/gm) || []).length % 2) === 1) text += '\n```';

  const code = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => {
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
        appendItem(role, { type: 'text', text: `\n\`\`\`${(p.executableCode.language || 'python').toLowerCase()}\n${p.executableCode.code}\n\`\`\`\n` }, joinStreamText_);
      } else if (p.codeExecutionResult?.output) {
        appendItem(role, { type: 'text', text: `\n**Execution Output:**\n\`\`\`text\n${p.codeExecutionResult.output}\n\`\`\`\n` }, joinStreamText_);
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
  if (partNum) {
    lines.push(`# ${chat.title} (Part ${partNum})`, '');
  }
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
  const targets = [...CONFIG.SOURCE_FOLDER_NAMES, CONFIG.KB_FOLDER_NAME];
  for (const n of targets) {
    const it = DriveApp.getFoldersByName(n);
    while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) out.push(f); }
  }
  // Also catch Drive folders containing "/KB" in their name
  const q = DriveApp.searchFolders(`title contains "/${CONFIG.KB_FOLDER_NAME}" and trashed = false`);
  while (q.hasNext()) { const f = q.next(); if (!f.isTrashed()) out.push(f); }
  return out;
}

function getOrCreateFolder_(name) {
  const it = DriveApp.getFoldersByName(name);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFolder(name);
}

function collectFiles_(folder, visited, out, sinceIso) {
  const id = folder.getId();
  if (visited.has(id)) return;
  visited.add(id);
  const fi = sinceIso
    ? folder.searchFiles(`trashed = false and modifiedDate > "${sinceIso}"`)
    : folder.getFiles();
  while (fi.hasNext()) out.push(fi.next());
  const si = folder.getFolders();
  while (si.hasNext()) {
    const s = si.next();
    if (!s.isTrashed()) collectFiles_(s, visited, out, sinceIso);
  }
}

function cleanName_(raw) {
  return raw.replace(/\.(json|prompt|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled prompt';
}
```

Save and run **`flushKbSyncNow`** once more—check the **`Scanned:`**, **`KB tracked:`**, and **`ai-kb synced:`** numbers in the Execution log!

## User

Still no

## Model

Aha—I see **`English[KB]`** right there in your Drive screenshot!

That actually makes a great workflow (putting `[KB]` on a **folder** name instead of renaming every file inside it), **and** it explains why `KB tracked: 0` happened: our script was only checking `[kb]` on **filenames**, not on **folder names** like `English[KB]`.

I updated the script so **`[kb]` / `[core]` works on BOTH folder names (like `English[KB]`, `Maths[KB]`, `Formulas[core]`) AND file names**, plus it even handles plain `.md`/`.txt` files if you drop any into a `[KB]` folder.

### Replace Your Code in `Untitled 2.gs` with This Complete Version

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Supports [kb] / [core] on BOTH folder names (e.g. "English[KB]") and file names, OR a folder named "KB".
 * Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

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
  KB_IDLE_MINUTES: 15,        // Wait 15 min idle before pushing to ai-kb
  KB_BATCH_HOURS: 4,          // Push batched commit to ai-kb at most every 4 hours
  KB_MAX_BATCH_FILES: 25,

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_PREFIX: 'gh_sync_',
  SCAN_STATE_KEY: 'gh_last_scan_ms',
  DISPATCH_STATE_KEY: 'gh_last_pdf_dispatch_ms',
  KB_DISPATCH_STATE_KEY: 'gh_last_kb_dispatch_ms',

  PDF_IDLE_MINUTES: 25,       // Only build PDF after chat has been idle for 25 min
  PDF_BATCH_HOURS: 4,         // Trigger GitHub PDF batch at most every 4 hours (max 6x/day)
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024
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
  syncCleanMarkdown_(false, false);
}

// Run manually anytime you want pending PDFs built immediately
function flushPendingPdfsNow() {
  syncCleanMarkdown_(true, false);
}

// Run manually anytime you want [kb] / [core] chats pushed to ai-kb immediately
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
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const rootId = DriveApp.getRootFolder().getId();
    const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);

    const props = PropertiesService.getScriptProperties();
    const lastScanMs = Number(props.getProperty(CONFIG.SCAN_STATE_KEY) || 0);
    const sinceIso = (!fullScan && lastScanMs > 0)
      ? new Date(lastScanMs - 5 * 60 * 1000).toISOString()
      : '';

    const files = [];
    for (const f of getSourceFolders_()) collectFiles_(f, visited, files, sinceIso);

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

    const stateMap = props.getProperties();
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive (0 GitHub minutes)
    for (const file of files) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      if (file.isTrashed()) continue;
      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (file.getSize() > 15 * 1024 * 1024) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const key = CONFIG.STATE_PREFIX + id;
      let prev = {};
      if (stateMap[key]) { try { prev = JSON.parse(stateMap[key]); } catch (e) {} }

      const targetKbPath = resolveKbTarget_(file, cleanName_(file.getName()), rootId);
      const needsMd = prev.t !== updatedMs || !prev.m;
      const needsKbPathSync = (targetKbPath || '') !== (prev.kbTarget || '') || (targetKbPath || '') !== (prev.kbP || '');
      if (!needsMd && !needsKbPathSync) continue;

      if (needsMd) {
        let data = null;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) {}

        if (data && (data.chunkedPrompt || data.contents || data.runSettings)) {
          const chat = extractCleanChat_(data, file);
          const baseName = cleanName_(file.getName());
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
          mdCount++;
        } else if (targetKbPath && /\.(md|txt)$/i.test(file.getName())) {
          // Also allow direct .md / .txt files placed inside [KB] / KB folders
          prev.t = updatedMs;
          prev.m = id;
          prev.isPlainText = true;
        } else {
          continue;
        }
      }

      if (targetKbPath) prev.kbTarget = targetKbPath;
      else delete prev.kbTarget;

      saveStateKey_(props, stateMap, key, prev);
    }

    if (!paused) {
      props.setProperty(CONFIG.SCAN_STATE_KEY, String(startTime));
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing
    const lastPdfMs = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t || prev.isPlainText) continue;

        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > 15 * 1024 * 1024) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
        const baseName = cleanName_(file.getName());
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
        saveStateKey_(props, stateMap, key, prev);
      }

      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused) props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo
    const lastKbMs = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const kbOps = [];
      const pendingStateUpdates = [];

      for (const key of Object.keys(stateMap)) {
        if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;
        if (Date.now() - startTime > 240000) { paused = true; break; }

        let prev = {};
        try { prev = JSON.parse(stateMap[key]); } catch (e) { continue; }
        if (!prev.t || !prev.m) continue;

        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;

        const id = key.slice(CONFIG.STATE_PREFIX.length);
        let srcFile;
        try { srcFile = DriveApp.getFileById(id); } catch (e) { continue; }

        if (srcFile.isTrashed() || !targetPath) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            delete prev.kbP; delete prev.kbT; delete prev.kbTarget;
            pendingStateUpdates.push({ key, prev });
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
        prev.kbP = targetPath;
        prev.kbT = prev.t;
        pendingStateUpdates.push({ key, prev });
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
          for (const item of pendingStateUpdates) {
            saveStateKey_(props, stateMap, item.key, item.prev);
          }
          if (!paused) props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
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

function saveStateKey_(props, stateMap, key, prev) {
  const pLock = LockService.getScriptLock();
  pLock.waitLock(10000);
  try {
    let latest = {};
    const latestRaw = props.getProperty(key);
    if (latestRaw) { try { latest = JSON.parse(latestRaw); } catch (e) {} }
    const merged = Object.assign({}, latest, prev);
    if (!prev.kbP) delete merged.kbP;
    if (!prev.kbT) delete merged.kbT;
    if (!prev.kbTarget) delete merged.kbTarget;
    const serialized = JSON.stringify(merged);
    props.setProperty(key, serialized);
    stateMap[key] = serialized;
  } finally {
    pLock.releaseLock();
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

function requeueAllPastChats() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.SCAN_STATE_KEY);
  props.deleteProperty(CONFIG.DISPATCH_STATE_KEY);
  props.deleteProperty(CONFIG.KB_DISPATCH_STATE_KEY);
  const all = props.getProperties();
  let resetCount = 0;

  for (const key of Object.keys(all)) {
    if (!key.startsWith(CONFIG.STATE_PREFIX)) continue;
    try {
      const st = JSON.parse(all[key]);
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget; delete st.isPlainText;
      props.setProperty(key, JSON.stringify(st));
      resetCount++;
    } catch (e) {}
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_(true, true);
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

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
      const props = PropertiesService.getScriptProperties();
      const key = CONFIG.STATE_PREFIX + payload.sourceId;

      let prev = {};
      const raw = props.getProperty(key);
      if (raw) { try { prev = JSON.parse(raw); } catch (err) {} }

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
      delete prev.qa;
      props.setProperty(key, JSON.stringify(prev));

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

/* ===== Text Cleaning & Extraction ===== */

function joinStreamText_(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (/^[,.;:!?)}\]'"*]/.test(b) || /[(\[{\"'*-]$/.test(a)) return a + b;
  return a + ' ' + b;
}

function cleanTextArtifacts_(raw) {
  let text = String(raw || '').replace(/\r\n/g, '\n').replace(/\f/g, '\n');
  if (((text.match(/^[ \t]*```/gm) || []).length % 2) === 1) text += '\n```';

  const code = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => {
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
        appendItem(role, { type: 'text', text: `\n\`\`\`${(p.executableCode.language || 'python').toLowerCase()}\n${p.executableCode.code}\n\`\`\`\n` }, joinStreamText_);
      } else if (p.codeExecutionResult?.output) {
        appendItem(role, { type: 'text', text: `\n**Execution Output:**\n\`\`\`text\n${p.codeExecutionResult.output}\n\`\`\`\n` }, joinStreamText_);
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
  if (partNum) {
    lines.push(`# ${chat.title} (Part ${partNum})`, '');
  }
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

function collectFiles_(folder, visited, out, sinceIso) {
  const id = folder.getId();
  if (visited.has(id)) return;
  visited.add(id);
  const fi = sinceIso
    ? folder.searchFiles(`trashed = false and modifiedDate > "${sinceIso}"`)
    : folder.getFiles();
  while (fi.hasNext()) out.push(fi.next());
  const si = folder.getFolders();
  while (si.hasNext()) {
    const s = si.next();
    if (!s.isTrashed()) collectFiles_(s, visited, out, sinceIso);
  }
}

function cleanName_(raw) {
  return raw.replace(/\.(json|prompt|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled prompt';
}
```

Save and run **`flushKbSyncNow`**—any valid chats inside **`English[KB]`** will now push cleanly to `chats/english/...` in `inikashx-hub/ai-kb`! *(Note: Make sure the files inside `English[KB]` are your AI Studio JSON/chat files or `.md`/`.txt` files, not PDFs or Google Docs.)*


---
## FILE: `chats/document.md` [Part 1/18 · 1. RBI & Monetary Policy]

**AFFAIRSCLOUD SELF EVALUATION ARCHIVE**

# Banking & Insurance General Awareness Compendium

### AffairsCloud Self Evaluation Archive · Topic-Wise Previous Year Questions (2019 - 2026)

| Total Collated Questions | **3246** |
| --- | ---: |
| Thematic Topics Covered | **18 of 18** |
| Examination Year Span | **2019 - 2026** |
| Distinct Exam Papers | **64** |
| Document Format | **Study Guide (Chapter Overviews, Inline Answers & Exam**  |
|  | **Provenance)** |
| Compiled On | **Nov 14, 2026** |

### Included Topic Chapters

1. RBI & Monetary Policy (224) 02. Banking & Financial Awareness (642)

<div></div>

3. Indian Economy & Union Budget (156) 04. Government Schemes & Initiatives (342)

<div></div>

5. Appointments & Resignations (139) 06. Awards & Honours (134)

<div></div>

7. Summits, Conferences & Events (88) 08. Reports, Indices & Rankings (166)

<div></div>

9. MoUs, Partnerships & Acquisitions (135) 10. Science, Technology & Defence (216)

<div></div>

11. Sports & Championships (159) 12. Books, Authors & Obituaries (74)

<div></div>

13. Important Days & Themes (77) 14. International Organisations & HQ (146)

<div></div>

15. Indian Polity & Constitution (75) 16. Geography, National Parks & Ramsar (148)

<div></div>

17. Art, Culture & Heritage (88) 18. Countries, Capitals & General Static GK (237)

Source Attribution: AffairsCloud General Awareness Self Analysis Series · Classified by Topic for Banking & Insurance Aspirants

Questions are categorized by thematic topic and ordered chronologically.

# Table of Contents

1. **RBI & Monetary Policy**
2. **Banking & Financial Awareness**
3. **Indian Economy & Union Budget**
4. **Government Schemes & Initiatives**
5. **Appointments & Resignations**
6. **Awards & Honours**
7. **Summits, Conferences & Events**
8. **Reports, Indices & Rankings**
9. **MoUs, Partnerships & Acquisitions**
10. **Science, Technology & Defence**
11. **Sports & Championships**
12. **Books, Authors & Obituaries**
13. **Important Days & Themes**
14. **International Organisations & HQ**
15. **Indian Polity & Constitution**
16. **Geography, National Parks & Ramsar**
17. **Art, Culture & Heritage**
18. **Countries, Capitals & General Static GK**

224 Qs **p. 3**

642 Qs **p. 32**

156 Qs **p. 108**

342 Qs **p. 127**

139 Qs **p. 169**

134 Qs **p. 185**

88 Qs **p. 202**

166 Qs **p. 213**

135 Qs **p. 234**

216 Qs **p. 252**

159 Qs **p. 278**

74 Qs **p. 297**

77 Qs **p. 306**

146 Qs **p. 316**

75 Qs **p. 334**

148 Qs **p. 344**

88 Qs **p. 361**

237 Qs **p. 372**

1. **RBI & Monetary Policy** **224 Qs**

**Years Covered:** 2026 (17) · 2025 (25) · 2024 (33) · 2023 (29) · 2022 (39) · 2021 (23) · 2020 (17) · 2019 (41) **Key Sub-Topics:** Priority Sector Lending · Currency Management · Digital Currency · Bank Penalties · RBI Initiatives · Committees & Panels

**2026 Examinations**

1. **As per the Reserve Bank of India (RBI) guidelines on the Currency Distribution and Exchange Scheme (CDES), what incentive is paid to banks per bag for the distribution of coins?**

**Answer:** Rs 65

IBPS PO Mains Exam 2026 · 2026 · Currency Management · Static Banking & Finance

2. **Which policy rate is used by the Reserve Bank of India (RBI) to absorb excess liquidity from the banking system under the Liquidity Adjustment Facility (LAF)?**

**Answer:** Reverse Repo Rate

IBPS PO Mains Exam 2026 · 2026 · Monetary Policy Tools · Static Banking & Finance

3. **Who owns the Negotiated Dealing System - Order Matching (NDS-OM), the electronic platform used for secondary market trading in Government securities?**

**Answer:** Reserve Bank of India (RBI)

IBPS PO Mains Exam 2026 · 2026 · Securities Market · Static Banking & Finance

4. **Who owns the Unified Lending Interface (ULI), a Digital Public Infrastructure (DPI) platform designed to enable frictionless and consent-based digital credit delivery?**

**Answer:** Reserve Bank of India (RBI)

IBPS PO Mains Exam 2026 · 2026 · Digital Infrastructure · Current Affairs

5. **As per the Reserve Bank of India (RBI) Priority Sector Lending (PSL) guidelines, what is the overall PSL target prescribed for Urban Co-operative Banks (UCBs)?**

**Answer:** 60%

IBPS PO Mains Exam 2026 · 2026 · Priority Sector Lending · Static Banking & Finance

6. **Through which platform do banks transfer amounts to the Depositor Education and Awareness Fund (DEAF) maintained by the Reserve Bank of India (RBI)?**

**Answer:** e-Kuber

IBPS PO Mains Exam 2026 · 2026 · Banking Systems · Static Banking & Finance

7. **At what frequency does the Reserve Bank of India (RBI) publish the "Report on Trend and Progress of Banking in India"?**

**Answer:** Annually

IBPS PO Mains Exam 2026 · 2026 · Reporting · Static Banking & Finance

8. **Under the Reserve Bank of India (RBI) guidelines relating to the Differential Rate of Interest (DRI) Scheme, eligible Scheduled Caste (SC) and Scheduled Tribe (ST) borrowers satisfying the prescribed income criteria can avail an additional housing loan of how much per beneficiary over and above the standard Rs.15,000 individual loan?**

**Answer:** Rs.20000

IBPS PO Mains Exam 2026 · 2026 · Credit Scheme · Static Banking & Finance

9. **Which of the following is the dedicated IT and cyber security subsidiary of the Reserve Bank of India (RBI)?**

**Answer:** ReBIT

RRB Clerk Mains Exam 2025 - 2026 · 2026 · RBI Subsidiaries · Static Banking & Finance

10. **Which of the following banks participates in India's Central Bank Digital Currency (CBDC) - Digital Rupee (eRs. ) initiative?**

**Answer:** State Bank of India (SBI)

SBI PO Mains Exam 2026 · 2026 · Digital Rupee CBDC · Current Affairs

11. **Under the Reserve Bank of India (RBI) guidelines, how many free ATM transactions per month are allowed at other-bank ATMs in metro locations?**

**Answer:** 3

SBI PO Mains Exam 2026 · 2026 · RBI ATM Guidelines · Static Banking & Finance

12. **On what basis is the Statutory Liquidity Ratio (SLR) required to be maintained by banks in India?**

**Answer:** Daily basis

SBI PO Mains Exam 2026 · 2026 · Statutory Liquidity Ratio · Static Banking & Finance

13. **What is the minimum maturity period of a Certificate of Deposit (CD) issued by a commercial bank in India?**

**Answer:** 7 days

SBI PO Mains Exam 2026 · 2026 · Money Market Instruments · Static Banking & Finance

14. **Which company became the first non-bank entity in India to secure a perpetual Authorised Dealer Category-II (AD-II) licence from the Reserve Bank of India (RBI)?**

**Answer:** EbixCash World Money.

SBI PO Mains Exam 2026 · 2026 · RBI Licensing · Current Affairs

15. **How long can banks park their surplus funds with the Reserve Bank of India (RBI) under the Standing Deposit Facility (SDF)?**

**Answer:** Overnight

SBI PO Mains Exam 2026 · 2026 · Monetary Policy Tools · Static Banking & Finance

16. **Rbi increased the gdp growth forecast to 6.7% from 6.5 %. What is the reason?**

**Answer:** Expected domestic economic activity

SBI PO Mains Exam 2026 · 2026 · RBI GDP Forecasts · Current Affairs

17. **Reserve Bank of India report on currency and finance related is released by?**

**Answer:** Annual

SBI PO Mains Exam 2026 · 2026 · RBI Publications · Static Banking & Finance

**2025 Examinations**

18. **Which organisation launched the PRAVAAH Portal for authorisation and regulatory approvals?**

**Answer:** Reserve Bank of India (RBI)

IBPS PO Mains Exam 2025 · 2025 · Regulatory Portals · Current Affairs

19. **What is the annual remittance limit for resident individuals under the Reserve Bank of India's (RBI) Liberalised Remittance Scheme (LRS), as of May 2025?**

**Answer:** USD 2,50,000 per financial year

IBPS PO Mains Exam 2025 · 2025 · Forex Guidelines · Current Affairs

20. **RBI guidelines on Guarantee and Co-acceptance - What do they regulate?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Guarantee Norms · Static Banking & Finance

21. **Which among the following is not 7 sutras of RBI's Free-AI framework?**

**Answer:** Productivity

IBPS PO Mains Exam 2025 · 2025 · AI Framework · Current Affairs

22. **According to RBI circular on Counterfeit notes, 2025, when a bank receives counterfeit note, what should they do**

**Answer:** i.credit the amount to customer

IBPS PO Mains Exam 2025 · 2025 · Counterfeit Currency Policy · Current Affairs

23. **Citizens' Charter - services by RBI?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Customer Rights · Static Banking & Finance

24. **What is the minimum balance required to maintain a Central Bank Digital Currency (CBDC) eRupee wallet?**

**Answer:** No minimum balance

IBPS PO Mains Exam 2025 · 2025 · Digital Currency · Current Affairs

25. **Under the Currency Distribution & Exchange Scheme (CDES), what is the incentive per packet for banks exchanging soiled notes up to Rs. 50 denomination?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Currency Management · Static Banking & Finance

26. **Under the Payment and Settlement Systems Act, 2007, which authority is designated for the regulation and supervision of payment systems in India?**

**Answer:** RBI

RRB PO Mains Exam 2025 · 2025 · Payment Systems Regulation · Static Banking & Finance

27. **Reserve Bank of India put into circulation new coins of Indian Rupees with the theme ?**

**Answer:** \`All of the Above (Nritya Mudra, Shikhara Mudra, Kartari Mudra, Mushti Mudra)

RRB PO Mains Exam 2025 · 2025 · Currency & Coins · Current Affairs

28. **The Reserve Bank of India (RBI) has decided to float a new interest rate benchmark SORR. What does the letter "O" stand for in SORR?**

**Answer:** Overnight (Secured Overnight Rupee Rate)

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RBI Interest Rates · Static Banking & Finance

29. **In December 2024, the Reserve Bank of India (RBI) announced the formation of an 8-member committee to develop a framework for responsible and ethical artificial intelligence (FREE-AI) in the financial sector.**

**Answer:** Who will chair the committee? Pushpak Bhattacharyya

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RBI Committee · Current Affairs

30. **What is the minimum Net Owned Fund (NOF) requirement for an Infrastructure Finance Company (IFC) as per the Reserve Bank of India (RBI) guidelines in January 2025?**

**Answer:** Rs 300 crore

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · NBFC/IFC Regulations · Static Banking & Finance

31. **Non-official directors in the RBI's central board include 10 government-nominated directors from various fields, 2 government officials, & 4 directors representing the RBI's 4 local boards.Tenure of officials in RBI board?**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RBI Board Composition · Static Banking & Finance

32. **Covered in Static Banking Awareness Course**

**Answer:** Reserve Bank of India Part 1

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RBI Overview · Static Banking & Finance

33. **The RBI's decision to introduce 'SORR' was based on the recommendations of the committee on the Mumbai Interbank Outright Rate (MIBOR) benchmark, headed by**

**Answer:** Ramanathan Subramanian

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RBI Committee Recommendations · Static Banking & Finance

34. **Under the Retail Direct Scheme how many RBI Retail Direct Gilt Account an individual can open?**

**Answer:** 1

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Retail Direct Scheme · Static Banking & Finance

35. **The RBI's September 2025 Inflation Expectations Survey of Households (IESH) is conducted across how many cities in India?**

**Answer:** 19

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · RBI Survey · Current Affairs

36. **Financial stability and development council (FSDC) is chaired by**

**Answer:** Union finance minister

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Regulatory Bodies · Static Banking & Finance

37. **Which act is regulated by the Reserve Bank of India (RBI) and investigated by the Enforcement Directorate (ED)?**

**Answer:** FEMA Act

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Financial Legislation · Static Banking & Finance

38. **What does FSDC stand for?**

**Answer:** Financial Stability Development Council.

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · FSDC Definition · Static Banking & Finance

39. **For the first half (H1) of FY 2025-26, the Reserve Bank of India has fixed the Ways and Means Advances (WMA) limit at \_\_\_\_\_\_\_.**

**Answer:** 1.5 crore

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Ways and Means · Static Banking & Finance

40. **Which of the following banks is not applicable to the Priority Sector Lending (PSL) guidelines?**

**Answer:** Applicable to i.Commercial Bank \[including Regional Rural Bank (RRB), ii.Small Finance Bank (SFB),

1. Local Area Bank (LAB)\] and iv.Primary UCB other than Salary Earners' Bank.

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · PSL Guidelines · Static Banking & Finance

41. **According to RBI's latest data, what is the value of India's Current Account Deficit (CAD) for Q3 2024-25 (FY25)?**

**Answer:** USD 11.5 billion

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Balance of Payments · Current Affairs

42. **In June 2024, the Reserve Bank of India (RBI) proposed to define the bulk deposit limit for Local Area Banks (LABs) as\_\_\_\_\_.**

**Answer:** Rs. 1 crore

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Bulk Deposit Norms · Static Banking & Finance

**2024 Examinations**

43. **RBI has cleared the conversion of Which financial and investment services provider into a non-** **banking finance company (NBFC)-investment credit company (ICC) from a NBFC-core investment company (CIC)?**

**Answer:** Tata Capital Limited (TCL) , LNT

IBPS Clerk Mains Exam 2024 · 2024 · NBFC Licensing · Current Affairs

44. **RBI has hiked the threshold for bulk fixed deposits to Rs 3 crore from \_\_\_\_\_\_ for SCB's?**

**Answer:** 2 crore

IBPS Clerk Mains Exam 2024 · 2024 · Bulk Deposits Limit · Current Affairs

45. **RBI Signs Local Currency Agreement with which of the following countries?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2024 · 2024 · Local Currency Agreement · Current Affairs

46. **RBI increased upper limit offline transaction in UPI Lite in August 2023 to?**

**Answer:** Rs.500

IBPS Clerk Mains Exam 2024 · 2024 · UPI Transaction Limits · Current Affairs

47. **RBI increases the UPI transaction limit for tax payments to \_\_\_\_\_\_ per transaction?**

**Answer:** Rs 5 lakh

IBPS Clerk Mains Exam 2024 · 2024 · UPI Payment Limits · Current Affairs

48. **Question related to, Reserve bank regulates financial markets within the overarching statutory framework of which of the following acts?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2024 · 2024 · RBI Act Framework · Static Banking & Finance

49. **National Strategy for Financial Education is by which of the following?**

**Answer:** RBI

IBPS Clerk Mains Exam 2024 · 2024 · Financial Literacy · Static Banking & Finance

50. **What was the penalty imposed on the recent NBFCs (Ashirwaad, Arohan, Navi, DMI) in October?**

**Answer:** Navi Finserv, Asirvad Microfinance, Arohan Financial Services, and DMI Finance

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Regulatory Penalties · Current Affairs

51. **RBI's "Payments vision 2025" document is presented across the 5 anchor goalposts-** **Integrity,Innovation,Institutionalisation and Internationalisation**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Payment Vision · Static Banking & Finance

52. **What is the paid-up capital requirement for RBI?**

**Answer:** 5 Crore

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · RBI Fundamentals · Static Banking & Finance

53. **What is the target for the Small Finance Bank's PSL (Priority Sector Lending) as per recent guidelines?**

**Answer:** 75% of total credit

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Priority Sector Lending · Static Banking & Finance

54. **Under the Liberalised Remittance Scheme, which of the following can transmit USD 2,50,000 freely?**

**Answer:** Resident Individuals

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Remittance Regulations · Static Banking & Finance

55. **What is the maximum limit for SLR (Statutory Liquidity Ratio)?**

**Answer:** 40%

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Banking Ratios · Static Banking & Finance

56. **What is the Indo-Nepal Remittance Facility limit per transaction?**

**Answer:** Rs 50000 and 12

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Remittance Facility · Static Banking & Finance

57. **Which portal has been developed by RBI for Unclaimed deposits?**

**Answer:** UDGAM Portal

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Unclaimed Deposit Portal · Static Banking & Finance

58. **RBI has proposed to revise the definition of bulk deposits as 'Single Rupee term deposit of\_\_\_\_\_\_\_\_\_ for Scheduled Commercial Banks?**

**Answer:** Rs.3 crores

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Bulk Deposit Definition · Static Banking & Finance

59. **In August 2020, COVID-19 stress committee headed by \_\_\_\_\_\_\_\_\_.- K.V.**

**Answer:** Kamath

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · COVID Stress Committee · Static Banking & Finance

60. **Which of the following is not included for the Liberalised Remittance Scheme (LRS)?**

**Answer:** Gift or donation, Abroad education, overseas medical treatment, special trip

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · LRS Regulations · Static Banking & Finance

61. **The Tenure of Board of Directors of the Reserve Bank of India is \_\_\_\_\_\_\_.**

**Answer:** 4 years

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · RBI Governance · Static Banking & Finance

62. **The UDGAM portal to simplify the process for the public to locate their \_\_\_\_\_\_\_in various banks through a single platform.**

**Answer:** Unclaimed Deposits

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Unclaimed Deposits · Current Affairs

63. **Question related RBI's Report on Trend and Progress of Banking in India 2023, GNPA of SCB**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Financial Stability Report · Current Affairs

64. **The Reserve Bank of India (RBI) asks banks, NBFCs to release original movable, immovable property documents within \_\_\_\_\_ days of full repayment of loan-30 days**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Loan Documentation Norms · Current Affairs

65. **The Reserve Bank of India launched a Centralised Web Portal called UDGAM Portal for Unclaimed Deposits.**

**Answer:** For How many years Balances in savings / current accounts which are not operated considered as unclaimed deposits.- 10 years

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Unclaimed Deposit Norms · Current Affairs

66. **What is the Base Year of Digital Payments Index (DPI)?**

**Answer:** March 2018

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Digital Payment Index · Static Banking & Finance

67. **Which bank has received Rs.5 crore penalty from RBI over shortfall in soiled note remittances?**

**Answer:** Bank of Baroda

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Bank Penalties · Current Affairs

68. **Question released to Framework for Acceptance of Green Deposits by RBI.**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Green Deposits Framework · Current Affairs

69. **The interest rate on RBI Floating Rate Savings Bonds has a spread of \_\_\_\_\_\_\_ over and above the interest rate on the National Savings Certificate (NSC).**

**Answer:** 0.35%

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Floating Rate Bonds · Static Banking & Finance

70. **RBI set an objective of achieving the medium-term target for CPI inflation of \_\_\_\_\_\_ within a band of +/- 2%, while supporting growth.- 4%**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Inflation Targeting · Static Banking & Finance

71. **RBI ombudsman not for \_\_\_\_\_.**

**Answer:** Local Area Banks

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Banking Ombudsman · Static Banking & Finance

72. **Payments Vision document is '4Es'**

**Answer:** 'E-payments for Everyone, Everywhere, Every time'

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Payments System Vision · Current Affairs

73. **Question related to Statutory Liquidity Ratio**

**Answer:** Content - Covered, Static Banking awareness Course - RBI part 1

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Liquidity Ratios · Static Banking & Finance

74. **RBI asks regulated entities to leverage technology to enhance the effectiveness of internal Compliance monitoring.This rule is applicable to- SFB, SCB, PBS, UCBs, NBFCs, CICs, AIFIs.**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Compliance Regulations · Current Affairs

75. **Statement related to RBI's Green Deposits?**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Green Finance Norms · Current Affairs

**2023 Examinations**

76. **Name the unclaimed deposits portal released by the Reserve Bank of India (RBI)?**

**Answer:** UDGAM portal

IBPS Clerk Mains Exam 2023 · 2023 · Unclaimed Deposits · Current Affairs

77. **The Reserve Bank of India has decided to discontinue the incremental Cash Reserve Ratio (I-** **CRR) in a phased manner, \_\_\_\_ released on September 9,2023, another \_\_\_\_ would be released on September 23,2023 and the balance \_\_\_\_\_ would be released on October 7, 2023.- 25%, 25%, 50%**

**Answer:** Not provided in source

IBPS PO Mains Exam 2023 · 2023 · Cash Reserve Ratio · Current Affairs

78. **Which of the following is the Parameters of RBI-DPI in India?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2023 · 2023 · Digital Payment Index · Static Banking & Finance

79. **Which bank is named as Domestic Systemically Important Banks (D-SIBs), as per RBI?**

**Answer:** ICICI Bank

IBPS RRB OA 2023 · 2023 · D-SIBs classification · Static Banking & Finance

80. **What is the aim of the Udgam Portal that has been launched by RBI in August 2023?**

**Answer:** Settle the Unclaimed Deposit

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · RBI Initiatives · Current Affairs

81. **Question related to the Financial Inclusion Index?**

**Answer:** Not provided in source

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Financial Inclusion · Static Banking & Finance

82. **Which bank is not included to process Central Bank Digital Currency (CBDC)?**

**Answer:** Not provided in source

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Digital Currency · Current Affairs

83. **RBI's Green Deposits are applicable to which banks?**

**Answer:** Not provided in source

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Green Deposits · Current Affairs

84. **RBI has stipulated a minimum cooling period of \_\_\_\_\_\_\_\_in respect of exposures other than farm credit exposures.- 12 months**

**Answer:** Not provided in source

RBI Assistant MAINS Exam 2023 · 2023 · Asset Exposure Norms · Static Banking & Finance

85. **Recently in December, Bank Rate has been increased how much basis point from 6.15%?**

**Answer:** 35 basis

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · Bank Rate Hike · Current Affairs

86. **Which are the key are for monitoring Prompt Corrective Action (PCA) Framework of RBI?**

**Answer:** a) Customer service b) Leverage c) Capital d)Asset quality - b, c & d Only

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · PCA Framework Parameters · Static Banking & Finance

87. **RBI released an update on measuring productivity at Industry Level-the India KLEMS database. What does K stand for?**

**Answer:** Capital

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · India KLEMS Database · Current Affairs

88. **Inflation expected survey of households of sept 2022, RBI was conducted in how many major cities?**

**Answer:** -19

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · Inflation Expectations Survey · Current Affairs

89. **Which of the following investments cannot be made through the RBI Retail Direct platform?**

**Answer:** Government securities (G-Sec)

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Retail Direct Platform · Static Banking & Finance

90. **According to the Reserve Bank of India (RBI), new Credit and Debit Card tokenization rules were implemented from \_\_\_\_\_\_\_\_. -1 October 2022.**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Payment System Regulations · Static Banking & Finance

91. **Name the Payments Bank that has been directed by the Reserve Bank of India (RBI) to stop onboarding new customers.- Paytm Payments Bank**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Regulatory Actions · Current Affairs

92. **Which bank is not in the RBI retail pilot project (Phase 1) of the central bank digital currency (CBDC)?**

**Answer:** Axis Bank

SBI PO Mains Exam 2023 · 2023 · CBDC Pilot participants · Current Affairs

93. **Which of the following statements regarding Utkarsh 2.0 is true?**

**Answer:** The Reserve Bank of India's Medium-term Strategy Framework for the period 2023- 2025.

SBI PO Mains Exam 2023 · 2023 · RBI strategic framework · Current Affairs

94. **The Reserve Bank of India (RBI) formulated the National Strategy for Financial Inclusion for \_\_\_\_\_\_\_ period?**

**Answer:** 2019-2024

SBI PO Mains Exam 2023 · 2023 · Financial inclusion strategy · Current Affairs

95. **The Consumer Confidence Survey is launched by which organisation?**

**Answer:** Reserve Bank of India (RBI)

SBI PO Mains Exam 2023 · 2023 · Economic indicators surveys · Current Affairs

96. **RBI issued 'Acquisition and Holding of Shares or Voting Rights in Banking Companies Directions, 2023' which allowed promoters to hold \_\_\_\_\_\_\_ from the current 15%?**

**Answer:** 26 percent

SBI PO Mains Exam 2023 · 2023 · Bank ownership regulations · Current Affairs

97. **Who allowed 7 Global Consultancy Services to use AI/ML to improve the regulatory framework?**

**Answer:** RBI

SBI PO Mains Exam 2023 · 2023 · RegTech implementation · Current Affairs

98. **Reserve Bank of India (RBI) has extended the Payments Infrastructure Development Fund (PIDF) scheme by \_\_\_\_\_\_\_\_\_.**

**Answer:** 2025

SBI PO MAINS Exam 2023 · 2023 · PIDF Scheme Extension · Static Banking & Finance

99. **Reserve Bank of India (RBI) Imposed Rs.**

**Answer:** 5.4 Crore Penalty On \_\_\_\_\_\_\_\_\_\_\_.-Paytm Payments Bank

SBI PO MAINS Exam 2023 · 2023 · Bank Penalties · Current Affairs

100. **RBI has expanded the range of products offered through RBI Retail Direct portal by allowing retail investors to subscribe to Floating Rate Savings Bonds , 2020 (Taxable)- FRSB 2020 (T).**

**Answer:** For how many years the bonds have been issued?- seven years

SBI PO MAINS Exam 2023 · 2023 · Retail Direct Bonds · Static Banking & Finance

101. **The Reserve Bank of India (RBI) increased the minimum amount for offering Non-Callable Term Deposits (TDs) from Rs 15 lakh to \_\_\_\_\_\_\_.-Rs 1 crore**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Term Deposit Rules · Static Banking & Finance

102. **The Reserve Bank of India (RBI) has imposed a penalty of Rs 12.19 crore on ICICI Bank for \_\_\_\_\_\_\_\_\_\_\_\_\_.- non-compliance of certain rules and regulations of the central bank**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Bank Penalties · Current Affairs

103. **The RBI has asked which type of banks to ensure the presence of at least two Whole Time Directors (WTDs),including the Managing Director and Chief Executive Officer (MD & CEO), on their boards?**

**Answer:** Private banks and wholly owned subsidiaries of foreign banks

SBI PO MAINS Exam 2023 · 2023 · Bank Board Governance · Static Banking & Finance

104. **Statement Question based RBI tokenization.**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Card Tokenization · Static Banking & Finance

**2022 Examinations**

105. **In April 2022, RBI's MPC released the 1st bi-monthly monetary policy of 2022-23. In MPC, what does 'M' stand for?**

**Answer:** Monetary

ESIC UDC Mains Exam 2022 · 2022 · MPC Framework · Static Banking & Finance

106. **Which of the following can issue Certificate of deposit (CD)?**

**Answer:** Options are SFB, AIFI, RRB, SFB and All the Above

IBPS CLERK Mains Exam 2022 · 2022 · Certificates of Deposit · Static Banking & Finance

107. **According to the RBI, how many PSB assigned as lead bank responsibility of India?**

**Answer:** 12

IBPS CLERK Mains Exam 2022 · 2022 · Lead Bank Scheme · Static Banking & Finance

108. **What is the limit under the Liberalised Remittance Scheme (LRS)?**

**Answer:** USD 250000

IBPS CLERK Mains Exam 2022 · 2022 · LRS Limit · Static Banking & Finance

109. **According to the RBI, what is the net-worth requirement to set up non-bank Bharat Bill Payment Operating Units (BBPOU)?**

**Answer:** Rs 25 crore

IBPS CLERK Mains Exam 2022 · 2022 · BBPOU Networth Requirement · Current Affairs

110. **How many credit Information companies are regulated by the RBI?**

**Answer:** 4 (TransUnion CIBIL, Equifax, Experian, and CRIF High Mark)

IBPS CLERK Mains Exam 2022 · 2022 · Credit Information Companies · Static Banking & Finance

111. **RBI observes Financial Literacy Week since \_\_.**

**Answer:** 2016

IBPS CLERK Mains Exam 2022 · 2022 · Financial Literacy Week · Static Banking & Finance

112. **As per the RBI's 25th issue of the Financial Stability Report (FSR), the Gross Non-Performing Assets (GNPAs) ratio of Scheduled Commercial Banks (SCBs) decline to \_\_\_\_\_\_.**

**Answer:** 9%

IBPS CLERK Mains Exam 2022 · 2022 · Financial Stability Report · Current Affairs

113. **Aggregate fund-based and non-fund based exposure of\_\_\_\_\_\_and above to CRILC maintained by RBI?**

**Answer:** Rs 5 crore

IBPS CLERK Mains Exam 2022 · 2022 · CRILC Reporting Threshold · Static Banking & Finance

114. **What was the theme of RBI's 1st global hackathon - 'HARBINGER 2021'?**

**Answer:** -Smarter Digital Payments

IBPS CLERK Mains Exam 2022 · 2022 · RBI Initiatives · Current Affairs

115. **As of November 2021, the total number of All India Financial Institutions in India?**

**Answer:** 4

IBPS CLERK Mains Exam 2022 · 2022 · Financial Institutions · Static Banking & Finance

116. **What is the minimum capital to risk-weighted assets ratio (CRAR) for NBFC?**

**Answer:** 9%

IBPS CLERK Mains Exam 2022 · 2022 · Regulatory Norms · Static Banking & Finance

117. **Which is the only bank that is currently (in Jan'22) under RBI's Prompt Corrective Action (PCA) Framework?**

**Answer:** -Central Bank of India

IBPS CLERK Mains Exam 2022 · 2022 · PCA Framework · Current Affairs

118. **What is the present Statutory Liquidity Ratio (SLR) rate of RBI?**

**Answer:** -18%

IBPS CLERK Mains Exam 2022 · 2022 · Banking Ratios · Static Banking & Finance

119. **Which of the following investments cannot be made through the RBI Retail Direct platform?**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Retail Direct · Static Banking & Finance

120. **Treasury Bills (T-Bills)**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Money Market · Static Banking & Finance

121. **Government securities (G-Sec)**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · G-Sec Markets · Static Banking & Finance

122. **State Development Loans (SDLs)**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Government Debt · Static Banking & Finance

123. **Sovereign Gold Bonds (SGB)**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Investment Bonds · Static Banking & Finance

124. **Paytm Payment Bank received the Scheduled Payment Bank status from RBI, and got included into the 2nd schedule of Reserve Bank of India Act, \_\_\_\_\_. -1934**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Banking Act · Static Banking & Finance

125. **Which type of NBFCs with asset size of Rs 5,000 crore and above are directed by RBI to appoint an Internal Ombudsman?**

**Answer:** -Non-Deposit taking NBFCs

IBPS CLERK Mains Exam 2022 · 2022 · NBFC Regulation · Static Banking & Finance

126. **What was the Penalty awarded by RBI to Tata Communications Payment Solutions Ltd (TCPSL) for Non-compliance on directions related to White Label ATM deployment targets & Net-** **worth requirement?**

**Answer:** -Rs. 2 Crore

IBPS CLERK Mains Exam 2022 · 2022 · Regulatory Action · Current Affairs

127. **What is the current (as of Oct '22) Bank Rate 2022?**

**Answer:** 6.15%

IBPS PO Mains Exam 2022 · 2022 · Repo Rate/Bank Rate · Static Banking & Finance

128. **Name of the SupTech app that has launched by the Reserve Bank of India (RBI)**

**Answer:** to improve the Supervisory Monitoring System?- Daksh

IBPS PO Mains Exam 2022 · 2022 · Supervisory Technology · Current Affairs

129. **To which company, RBI has imposed a 1.76 crore Penalty in September 2022 for non-** **compliance with certain provisions of the White Label ATM (WLA) directions?**

**Answer:** Vakrangee Limited

IBPS PO Mains Exam 2022 · 2022 · Penalty Actions · Current Affairs

130. **Statement type Question based on 'RBI (Unhedged Foreign Currency Exposure-UFCE) Directions, 2022'?**

**Answer:** Date of implementation was given as 1st April which is wrong. It is 1st Jan, 2023

IBPS PO Mains Exam 2022 · 2022 · Forex Guidelines · Current Affairs

131. **The Sectoral Deployment of Bank credit for September 2022, published by RBI on 31st Oct 2022, \_\_\_\_\_\_ accelerate to 20.00% in Sept 2022 from 1.2% a year ago.**

**Answer:** Credit Growth to Services Sector.

IBPS PO Mains Exam 2022 · 2022 · Sectoral Credit · Current Affairs

132. **As per the RBI guideline, the Shortfall of Priority Sector Lending (PSL) by banks are not given to**

**Answer:** MUDRA Ltd (Options were NABARD, NIIF, SIDBI, NHB, MUDRA)

IBPS PO Mains Exam 2022 · 2022 · Priority Sector Lending · Static Banking & Finance

133. **RBI implemented Central Bank Digital Currency (CBDC) in the Wholesale Segment (eRs. -W) for?**

**Answer:** Secondary trade in government securities (G-secs).

IBPS PO Mains Exam 2022 · 2022 · Digital Currency · Current Affairs

134. **Statement type Question based on RBI Internal Ombudsman mechanism for Credit.**

**Answer:** Information Companies (CICs).

IBPS PO Mains Exam 2022 · 2022 · Ombudsman Scheme · Static Banking & Finance

135. **RBI extended the validity of its directions for the scam-hit Punjab and Maharashtra Cooperative (PMC) Bank from January 1, 2022 to \_\_\_\_\_\_\_\_\_\_\_. -March 31, 2022**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · Bank Regulation · Current Affairs

136. **Which of the following is a scheduled commercial Bank are included, According to section 2 of RBI Scheduled Commercial Banks?**

**Answer:** Not provided in source

IBPS RRB CLERK Mains Exam 2022 · 2022 · Scheduled Commercial Banks · Static Banking & Finance

137. **Which of the following organisations is regulated by the Reserve Bank of India (RBI) ?**

**Answer:** Options like RRB, EXIM,and Etc.

IBPS RRB PO Mains Exam 2022 · 2022 · Regulatory Oversight · Static Banking & Finance

138. **What are Soiled notes?**

**Answer:** Soiled Notes are those which have become dirty and slightly cut.

IBPS RRB PO Mains Exam 2022 · 2022 · Currency Management · Static Banking & Finance

139. **Statement type question about e-rupee**

**Answer:** Not provided in source

RBI Assistant Mains Exam 2022 · 2022 · Digital Currency Policy · Static Banking & Finance

140. **What is the full form of OBICUS?**

**Answer:** Order Books, Inventories and Capacity Utilization Surve

RBI Assistant Mains Exam 2022 · 2022 · RBI Survey Terminology · Static Banking & Finance

141. **Recently, RBI increased the Immediate Payment Service (IMPS) transaction limit from Rs 2 lakhs to \_\_\_\_\_\_\_. -Rs 5 lakhs**

**Answer:** Not provided in source

SBI PO Mains Exam 2022 · 2022 · IMPS Transaction Limit · Static Banking & Finance

142. **Where is the RBI Banking Ombudsman Office for Centralised Receipt and Processing Centre (CRPC) located?**

**Answer:** -Chandigarh

SBI PO Mains Exam 2022 · 2022 · Banking Ombudsman · Static Banking & Finance

143. **Who headed the Resolution Framework - 2.0: Resolution of Covid-19 related stress of Individuals and Small Businesses?**

**Answer:** -K. V. Kamath

SBI PO Mains Exam 2022 · 2022 · Resolution Framework Committee · Current Affairs

**2021 Examinations**

144. **What is the GDP growth estimated by RBI during the MPC meeting?**

**Answer:** 10.5%

IBPS Clerk Mains Exam · 2021 · Economic Outlook · Current Affairs

145. **When was the Reserve Bank of India Nationalized?**

**Answer:** 1949

IBPS Clerk Mains Exam · 2021 · Historical RBI · Static Banking & Finance

146. **Which organization frames the guidelines of Priority Sector Lending (PSL)?**

**Answer:** Reserve Bank of India (RBI)

IBPS Clerk Mains Exam · 2021 · Priority Sector Lending · Static Banking & Finance

147. **\_\_\_\_\_ is a provision made by RBI through which scheduled commercial banks can obtain liquidity overnight?**

**Answer:** MSF

IBPS PO Mains Exam · 2021 · Liquidity Framework · Static Banking & Finance

148. **In June, RBI increased the ATM Interchange Fee to Rs 17 per transaction from the existing \_\_\_\_\_ per transaction.**

**Answer:** Rs 15

IBPS RRB Clerk Mains Exam · 2021 · ATM Interchange Fees · Current Affairs

149. **What is the duration of RBI's New Accounting Year?**

**Answer:** April-March

IBPS RRB Clerk Mains Exam · 2021 · RBI Accounting Year · Static Banking & Finance

150. **Under the Resolution Framework 2.0, RBI extended the exposure tenure for restructuring loan benefits to \_\_\_\_\_\_\_\_\_\_\_.**

**Answer:** Rs 50 crore

IBPS RRB Clerk Mains Exam · 2021 · Loan Restructuring Framework · Current Affairs

151. **RBI increased the limit of Outstanding balance in Payment bank's from 1 Lakh to 2 Lakh for a \_\_\_\_\_\_\_.**

**Answer:** Day

IBPS RRB PO Mains Exam · 2021 · Payment bank limits · Current Affairs

152. **When will RBI conduct the last Monetary Policy Committee (MPC) meeting for Financial Year 2022?**

**Answer:** February 2022

IBPS RRB PO Mains Exam · 2021 · MPC meeting schedule · Current Affairs

153. **What is the minimum paid-up capital for on-tap licence to small finance banks(SFB) as per the RBI guidelines ?**

**Answer:** 200 crore

IBPS RRB PO Mains Exam · 2021 · Small Finance Banks · Static Banking & Finance

154. **As per the RBI, what is the limit on collateral-free agriculture loans?**

**Answer:** 1.6 lakh

IBPS RRB PO Mains Exam · 2021 · Agricultural Credit Norms · Static Banking & Finance

155. **which of the following borrowers is/are included under the weaker section in the priority sector lending(PSL)?**

**Answer:** (SHG, SC/ST, Small and marginal farmers)

IBPS RRB PO Mains Exam · 2021 · Priority Sector Definition · Static Banking & Finance

156. **Which organisation released the National Strategy for Financial Education 2020-2025?**

**Answer:** RBI

IBPS RRB PO Mains Exam · 2021 · Financial Literacy Strategy · Current Affairs

157. **RBI Published 1st ever 'nowcast'**

**Answer:** Not provided in source

IBPS RRB PO Mains Exam · 2021 · RBI Publications · Current Affairs

158. **RBI announced a penalty of \_\_\_\_\_\_\_\_ per ATM in-case Cash-out for more than 10 hours in a month.**

**Answer:** Rs 10,000

SBI Clerk Mains Exam · Shift 1 · 2021 · ATM Penalties · Static Banking & Finance

159. **What does 'A' represent in the 'DEAF' Scheme of the RBI?**

**Answer:** Depositor Education and Awareness Fund Scheme (DEAF Scheme)

SBI Clerk Mains Exam · Shift 1 · 2021 · Banking Schemes · Static Banking & Finance

160. **Where is RBI's Bank Note Press located?**

**Answer:** Dewas, Madhya Pradesh

SBI Clerk Mains Exam · Shift 1 · 2021 · Currency Printing Presses · Static Banking & Finance

161. **Related to features of PIDF (Payment Infrastructure Development fund) ?**

**Answer:** -Tier-3 to Tier-6 Centres

SBI PO Mains Exam · 2021 · PIDF Features · Static Banking & Finance

162. **Which is the target year of Public Credit Registry(PCR)?**

**Answer:** March 2022

SBI PO Mains Exam · 2021 · Public Credit Registry · Current Affairs

163. **RBI announces 2nd cohort under regulatory sandbox with theme of?**

**Answer:** Cross Border Payments

SBI PO Mains Exam · 2021 · Regulatory Sandbox · Current Affairs

164. **Utkarsh 2022 was launched by which Organisation ?**

**Answer:** RBI

SBI PO Mains Exam · 2021 · RBI Initiatives · Current Affairs

165. **What is the Ways and Means Advances (WMA) Limit for 2nd half of FY 2020-21?**

**Answer:** Rs 1,25,000

SBI PO Mains Exam · 2021 · WMA Limit · Current Affairs

166. **Capital to risk-weighted assets (CRAR) ratio of scheduled commercial banks (SCBs) strengthened from 14.3% at end-March 2019 to \_\_\_\_\_\_\_ at end-March 2020.**

**Answer:** 14.7%

SBI PO Mains Exam · 2021 · CRAR Ratio · Current Affairs

**2020 Examinations**

167. **As per Payments system vision 2019-2021, no. of digital transactions is expected to increase from 2069 crore in December 2018 to \_\_\_\_ crore in December 2021?**

**Answer:** 8707 crore.

IBPS Clerk Mains Exam 2020 · 2020 · Payments Vision stats · Current Affairs

168. **What is the minimum paid-up capital required for an urban cooperative bank to voluntarily convert into a small finance bank?**

**Answer:** Initially Rs.100 crore.

IBPS Clerk Mains Exam 2020 · 2020 · UCB to SFB conversion · Static Banking & Finance

169. **After Neft was made available 24\*7, NEFT transactions will now take place in how many batches per day?**

**Answer:** 48 half hourly batches in a day.

IBPS Clerk Mains Exam 2020 · 2020 · NEFT operations · Current Affairs

170. **RBI has asked banks to extend PoS cash withdrawal facility up to \_\_\_\_\_\_\_ per day in Tier-III to VI centres**

**Answer:** Rs 2,000.

IBPS Clerk Mains Exam 2020 · 2020 · PoS cash withdrawal · Current Affairs

171. **An urban cooperative bank's exposure limits will be revised to 10 percent and 25 percent of its Tier-I capital for single borrower/party and a group of connected borrowers/parties, respectively. They will also have to lower their existing exposures in excess of the revised limits by \_\_\_\_\_\_?**

**Answer:** March 31, 2023.

IBPS Clerk Mains Exam 2020 · 2020 · UCB exposure limits · Current Affairs

172. **RBI has increased the timeline for the conversion of minimum KYC detail for prepaid payment instruments (PPIs) to full KYC compliant PPIs from 18 months to \_\_\_\_\_\_?**

**Answer:** the

IBPS Clerk Mains Exam 2020 · 2020 · KYC timeline · Current Affairs

173. **According to RBI, the interest rate linked to an external benchmark has to be revised at least once in how many months?**

**Answer:** 3 months.

IBPS Clerk Mains Exam 2020 · 2020 · External benchmark interest · Current Affairs

174. **RBI introduced semi closed prepaid payment instrument to enhance digital payments at local shops and retail outlets for the purchase of daily household goods and services. What is the monthly rechargeable limit of PPI?**

**Answer:** Rs.10,000

IBPS Clerk Mains Exam 2020 · 2020 · PPI recharge limit · Current Affairs

175. **RBI directs regional rural banks to keep 9% CRAR from this year**

**Answer:** Current Banking/Financial Affairs

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · RRB Regulatory Norms · Current Affairs

176. **April 1, 1935**

**Answer:** Banking or Financial Static

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · RBI Establishment Date · Static Banking & Finance

177. **Under which schedule of RBI Act the IPPB registered as a payment bank?**

**Answer:** Second

RBI Assistant Mains 2020 · 2020 · RBI Act Schedules · Static Banking & Finance

178. **RBI released a draft framework for self-regulatory organizations, for which of the following?**

**Answer:** Payment Systems Operators (PSOs)

RBI Assistant Mains 2020 · 2020 · Regulatory Framework · Current Affairs

179. **What is the rate of consumer inflation in September 2020**

**Answer:** 7.34%

SBI Clerk Mains 2020 · Shift 1 · 2020 · Consumer Inflation Rate · Current Affairs

180. **Sri M. Rajeshwar Rao is appointed as a Deputy Governor; how many number of Deputy Governors are there in RBI**

**Answer:** 4

SBI Clerk Mains 2020 · Shift 1 · 2020 · RBI Deputy Governors · Static Banking & Finance

181. **Cash Reserve Ratio (CRR) is under which rbi section?**

**Answer:** Section 42

SBI Clerk Mains 2020 · Shift 2 · 2020 · RBI Act Section · Static Banking & Finance

182. **Reserve Bank of India (RBI) approved the transfer of\_\_\_\_\_\_\_\_\_\_\_ as surplus to the government for the accounting year 2019-20?**

**Answer:** 57,128 crore

SBI Clerk Mains 2020 · Shift 2 · 2020 · RBI Dividend · Current Affairs

183. **On tap Long term repo rate(TLTRO) ?**

**Answer:** Rs 1 lakh cr

SBI Clerk Mains 2020 · Shift 2 · 2020 · Monetary Policy · Current Affairs

**2019 Examinations**

184. **The Reserve Bank of India has constituted a six-member committee to review the ATM interchange fee structure. The head of the committee is**

**Answer:** VG Kannan

CWC Junior Superintendent Mains Exam 2019 · 2019 · Committees & Panels · Covered in AC

185. **The Reserve Bank set up an eight-member expert committee to review the current framework for the MSME sector. Who is the head of the committee**

**Answer:** U.K. Sinha

CWC Junior Superintendent Mains Exam 2019 · 2019 · Committees & Panels · Covered in AC

186. **The Reserve Bank of India (RBI) has barred from opening new branches after it missed the deadline to list its shares by which bank?**

**Answer:** Equitas Small Finance Bank

EPFO Assistant Mains Exam 2019 · 2019 · Banking Regulation · Current Affairs

187. **The Reserve Bank of India (RBI) formed a task force for the development of secondary markets for corporate loans, is headed by?**

**Answer:** T.N. Manoharan, Chairman of Canara Bank

EPFO Assistant Mains Exam 2019 · 2019 · Committee Chairpersons · Current Affairs

188. **The Reserve Bank of India had formed a Committee for the Development of Housing Finance Securitisation Market. Who is the chairman of the Committee?**

**Answer:** Dr. Harsh Vardhan

EPFO Assistant Mains Exam 2019 · 2019 · Committee Chairpersons · Current Affairs

189. **Who heads the 6-member taskforce on the secondary market for corporate loans, which has submitted its report to Reserve Bank of India(RBI) recently?**

**Answer:** TN Manoharan

EPFO SSA Mains Exam 2019 · 2019 · Committees & Panels · Current Affairs

190. **The Reserve Bank of India (RBI) has extended the deadline for prepaid payment instruments to became fully KYC complaint, from \_\_months to \_\_months?**

**Answer:** 18 to 24 months

EPFO SSA Mains Exam 2019 · 2019 · KYC Norms · Current Affairs

191. **The Reserve Bank of India (RBI) has been set up the average base rate of how much percent for Non-Banking Financial Company (NBFC)- Micro Finance Institutions (MFI) borrowers for the July quarter?**

**Answer:** 9.18%

EPFO SSA Mains Exam 2019 · 2019 · NBFCs · Current Affairs

192. **Who is the Chairperson of the Monetary Policy Committee?**

**Answer:** RBI Governor

ESIC UDC Prelims Exam 2019 · Shift 2 · 2019 · MPC Governance · Covered in AC

193. **As per RBI, how much % of demonetized currency returned to banks**

**Answer:** 99.30%

IBPS Clerk Mains Exam 2019 · 2019 · Demonetization Data · Covered in AC

194. **Reverse repo rate of RBI**

**Answer:** 6.25%

IBPS Clerk Mains Exam 2019 · 2019 · Policy Rates · Covered in AC

195. **Recently RBI has Asked Banks Having how many Branches to have Internal Ombudsman Exclusive of RRBs?**

**Answer:** 10

IBPS Clerk Mains Exam 2019 · 2019 · Banking Regulation · Covered in AC

196. **RBI approves the merger of 13 District Cooperative Banks with state cooperative banks of which state?**

**Answer:** Kerala

IBPS PO Main Exam 2019 · 2019 · Cooperative Banking Regulation · Current Affairs

197. **RBI issued guidelines for on \_\_\_\_\_authorization of payment systems, including minimum net worth criteria for different players, with an aim to encourage innovation and competition?**

**Answer:** ON -TAP

IBPS PO Main Exam 2019 · 2019 · Payment Systems Authorization · Current Affairs

198. **RBI raised withdrawal limit of PMC bank holders from 40k to 50k with this what percent of depositers will be able to withdraw their entire account balance?**

**Answer:** 78%

IBPS PO Main Exam 2019 · 2019 · Bank Regulation · Current Affairs

199. **Which of the following constitutes the Task Force on Offshore Rupee Markets?**

**Answer:** RBI

IDBI Assistant Manager Exam 2019 · 2019 · RBI Task Forces · Covered in AC

200. **Financial Stability Report is issued by**

**Answer:** RBI

IDBI Assistant Manager Exam 2019 · 2019 · Financial Stability · Covered in AC

201. **The current Bank rate?**

**Answer:** 6% - Covered in ACThe full form of NDTL - Net Demand and Time Liabilities - Covered in AC - Covered in ACGST (Goods & Services Tax) day is observed on - 1st July - Covered in ACHow many digits are there in Card Verification Value (CVV)? 3 digitMobile Money Identifier (MMID) is a \_\_ digit number of a bank customer, issued by banks for effecting financial transactions through the user's mobile phone. - Seven - Covered in ACIn which of the following market forms a firm does not exercise command over price? Perfect Competition.Name the bank that has 3 joint owners - Union Govt, State Govt, and Sponsor bank? Regional Rural Banks(Shares in the ratios as follows Central Government - 50%, State Government - 15% and Sponsor Banks - 35%) - Covered in ACWhich of the following is a German philosopher? Karl Marx (other options - Adam Smith, John Keynes, Oscar Lang)The study of the behavior of the economy as a whole called? macroeconomics - Covered in ACWhich of the following banks has launched a unified integrated app called YONO (You Need Only One) that would offer all kinds of financial and lifestyle products? SBI - Covered in ACUnified Payments Interface(UPI) was launched by? NPCI - Covered in ACFather of Economics - Adam Smith - Covered in ACWhich of the following is the most important characteristic of developing countries? Low Per Capita Income (High native population, Weak market, Civil strike)The full form of KYC? Know Your Customer - Covered in ACThe full form of MIBOR? Mumbai Interbank Offer Rate - Covered in ACThe maximum number of Deputy Governors that can be appointed by RBI? FourThe first Indian state to issue "Masala Bond"- Kerala - Covered in ACWho governed the Financial Stability and Development Council (FSDC) meeting which was held on June 2019? Nirmala Sitharaman - Covered in ACThe full form of LPG - Liquefied Petroleum Gas - Covered in ACThe full form of NEFT - National Electronic Funds Transfer - Covered in ACName the Act under which Private Banks in India have been opened - Banking Regulation Act, 1949Name the organization that regulates Digital Payments in India - RBIIndian Government has a policy of helping farmers get remunerative prices through - Minimum Support Price (MSP)How many grace days are allowed while calculating the due date of a bill? Three DaysWho cannot operate digital /net banking services? Children below 10 years (other options - persons having a saving account, corporates)The author of the "Planned Economy of India" - M. Visvesvaraya - Covered in ACThe Reserve Bank of India (RBI) banned 500 and 1000rs notes on 8 November 2016. The process is called - demonetizationUnder which scheme farmers can avail a short-term crop loan up to Rs 3 lakhs at a subsidized interest rate of 7 percent? Interest Subvention Scheme - Covered in ACThe Chairperson of Niti Aayog? Prime Minister of India (Mr. Narendra Modi) - Covered in ACFERA (Foreign Exchange Management Act) was renamed in 2002. The new name for the ACT is \_\_\_\_ Prevention of Money Laundering Act, 2002The second-largest tobacco-producing nation? IndiaThe Generalized System of Preference recently in news. Which country has this trade program? US - Covered in ACFinancial Inclusion program launched by govt of India in which more than 12 crore bank accounts were opened is called?. PMJDY (Pradhan Mantri Jan Dhan Yojana) - Covered in ACWhich of the following statements is true?\[Statement 1 - RBI was earlier known as the Imperial Bank of India. Statement 2 - SBI is India's largest bank and is listed in the Fortune Global 500 list.\] - Statement 2A period of a significant decline in output, income, and employment that lasts more than a few months and marked by widespread contractions in many sectors of the economy is called? recessionIndia's national accounts are published by? Ministry of Statistics & Programme ImplementationDifference between total sales and total cost?Which of the following is established as the think tank within the government? NITI Aayog - Covered in AC An additional tax that is paid when an individual earns an additional rupee of income? CRM - Full form - Customer Relationship Management - Covered in ACThe current finance minister of India - Nirmala Sitharaman - Covered in ACThe currency of the UK - Pound sterlingAs per the RBI, minor above what age can operate a bank account? 10 yearsRetail Banking refers to the provision of banking products to - individual customers - Covered in ACMeasures of average level of prices? Consumer Price Index - Covered in ACFinancial Inclusion campaign to expand and access bank accounts facilities, remittance, credit insurance, to the remote areas in India. PMJDY (Pradhan Mantri Jan Dhan Yojana)Think tank of the Government of India? NITI AayogSocialism is the middle ground between capitalism and - communismWho launched Micro Bachat Yojana? LIC - Covered in ACThe equilibrium price is - market-clearing priceA has to avail a loan against LIC policy with a paid-up value of 10 lakh. He has to \_\_ the policy? pledge the policy - Covered in ACThe rise in the price level of a thousand or a million percent a year is also known as? inflation - Covered in ACUNSD goals for 2030 are - 17 - Covered in ACHealth component under HDI is measured by? life expectancyPlanning commission published NHD report in which year? 2001The full form of ISIN? International Securities Identification Number - Covered in ACWho conducted the economic census of 2019? Ministry of Statistics and Program Implementation - Covered in ACThe bi-monthly policy is decided by which of the following? RBI Lorry receipt contains the name of consignee. What does consignee refer to? seller or sender of the goodsWhat are the minimum and the maximum number of people required to start a public limited company? GOI formulated its forest policy for the first time in which of the following year? 1952ECS (CREDIT) is?Without an end to end encryption, what is the transaction limit a bank can handle? Rs. 5000Most of the world's population lives - Developing countriesIn India, administered pricing mechanism for petroleum products was abolished in? April 1 2002Which of the following is not correct for Primary dealers?

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Bank Rate & NDTL · Static Banking & Finance

202. **The maximum number of Deputy Governors that can be appointed by RBI?**

**Answer:** Four

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · RBI Organization · Static Banking & Finance

203. **The Reserve Bank of India (RBI) banned 500 and 1000rs notes on 8 November 2016. The process is called**

**Answer:** demonetization

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Demonetization Process · Static Banking & Finance

204. **The bi-monthly policy is decided by which of the following?**

**Answer:** RBI

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Bi-monthly Policy · Static Banking & Finance

205. **General Awareness Questions asked in RBI Grade B Prelims Exam**

**Answer:** November 9, 2019 Exam are listed below. If you have any more questions from the exam, then kindly share it in the comment section.

RBI Grade B Prelims Exam 2019 · 2019 · Exam Notification · Current Affairs

206. **The Reserve Bank of India (RBI) announced a minimum equity capital of \_\_\_\_\_ crore to set up a small finance bank (SFB) under the 'on tap' license regimes?**

**Answer:** Rs 200 crore

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Bank Licensing Norms · Static Banking & Finance

207. **The reserve bank of India has introduced a new reporting system for cooperative banks. It is known as?**

**Answer:** Central Information System for Banking Infrastructure (CISBI)

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Banking System · Static Banking & Finance

208. **Which will be India's 1st bank to link its interest rate on savings bank deposits with a balance above Rs 1 lakh & short-term loans to RBI's repo rate?**

**Answer:** SBI

Repco Bank Clerk Exam 2019 · 2019 · Interest Rates · Covered in AC

209. **Repo rate is decided by which of the following organizations?**

**Answer:** RBI

Repco Bank Clerk Exam 2019 · 2019 · Policy Framework · Covered in AC

210. **RBI implemented an 'Ombudsman Scheme' for**

**Answer:** Digital Transactions Covered in AC

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Ombudsman Scheme · Static Banking & Finance

211. **Which of the following is to regulate housing finance firms**

**Answer:** RBI

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Regulatory Roles · Covered in AC

212. **In dPCR, C stands for**

**Answer:** Credit, digital Public Credit Registry

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Credit Registry · Covered in AC

213. **An Internal Working Group of Reserve Bank of India (RBI) extended the Foreign Exchange Market hours from 9 AM to 9 PM. The inter-bank call money market, which now operates between 9 AM and 5 PM, is proposed to be closed at**

**Answer:** 6 PM

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Market Hours · Covered in AC

214. **Which of the following has formed a committee headed by Tapan Ray to review regulatory guidelines and supervisory framework applicable to Core Investment Companies(CIC)**

**Answer:** RBI

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Committees · Covered in AC

215. **In PCR, P stands for**

**Answer:** Public Credit Registry

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Credit Registry · Covered in AC

216. **Which of the following is to regulate housing finance firms?**

**Answer:** RBI

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Regulatory Roles · Covered in AC

217. **Residential Asset Price Monitoring Survey conducted by which of the following organization?**

**Answer:** RBI

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · RBI Surveys · Current Affairs

218. **Which constitutes task force on the secondary market for corporate loans headed by T.N.Manoharan?**

**Answer:** RBI

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · RBI Committees · Covered in AC

219. **RBI sets up committee for the development of housing finance securitization market headed by?**

**Answer:** -Harsh Vardan

SBI PO Mains Exam 2019 · 2019 · RBI Committees · Covered in AC

220. **The Reserve Bank of India (RBI) board has finalized three-year Roadmap Project UTKARSH. It is**

**Answer:** for improving regulation supervision of bank

SBI PO Mains Exam 2019 · 2019 · RBI Projects/Roadmaps · Covered in AC

221. **Reserve Bank of India (RBI) has launched a software application on its website for facilitating RBI's grievance redressal process**

**Answer:** Complaint Management System (CMS)

SBI PO Mains Exam 2019 · 2019 · RBI Digital Initiatives · Covered in AC

222. **What are the minimum and maximum limit of subscription in Sovereign Gold Bond (SGB) for individuals?**

**Answer:** 1 gram and 4 kg

SIB Clerk Exam 2019 · Shift 2 · 2019 · Sovereign Gold Bonds · Covered in AC

223. **Which of the following has recently released the 'Payment and Settlement System in India: Vision 2019 - 2021' document?**

**Answer:** RBI

SIB PO Exam 2019 · 2019 · RBI Policy Documents · Covered in AC

224. **The leverage ratio stands reduced to how much % for Domestic Systemically Important Banks (DSIBs)**

**Answer:** 4%(3.5% for other banks)

SIB PO Exam 2019 · 2019 · Banking Regulation Ratios · Covered in AC


---
## FILE: `chats/document.md` [Part 2/18 · 2. Banking & Financial Awareness]

2. **Banking & Financial Awareness** **642 Qs**

**Years Covered:** 2026 (22) · 2025 (54) · 2024 (73) · 2023 (95) · 2022 (67) · 2021 (108) · 2020 (65) · 2019 (158) **Key Sub-Topics:** Quiz Reference · Bank Mergers · Insurance Products · Small Savings Schemes · Small Finance Banks · Bank Headquarters

**2026 Examinations**

1. **Which of the following public sector banks does not sponsor any Regional Rural Bank (RRB) in India?**

**Answer:** Central Bank of India (CBI)

IBPS PO Mains Exam 2026 · 2026 · RRB Sponsorship · Static Banking & Finance

2. **Tax Deducted at Source (TDS) is applicable to which of the following types of payments under the Income Tax framework?**

**Answer:** Salary, dividend, interest and rent

IBPS PO Mains Exam 2026 · 2026 · Income Tax · Static Banking & Finance

3. **Which type of online scam, highlighted by the Indian Cyber Crime Coordination Centre (I4C) in its advisory, involves fraudsters posing as police, Central Bureau of Investigation (CBI), Reserve Bank of India (RBI) or other government officials and using fear or intimidation to extort money from victims?**

**Answer:** Digital Arrest Scam

IBPS PO Mains Exam 2026 · 2026 · Cyber Security · Current Affairs

4. **Which of the following Indian currency denominations ceased to be legal tender following the demonetisation announced by the Government of India(GoI)?**

**Answer:** Rs. 1000

IBPS PO Mains Exam 2026 · 2026 · Currency History · Static Banking & Finance

5. **Which of the following Central Public Sector Enterprises (CPSEs), upgraded from Category-I Miniratna status, is a Navratna company under the Ministry of Petroleum and Natural Gas (MoPNG)?**

**Answer:** ONGC Videsh Limited (OVL)

IBPS PO Mains Exam 2026 · 2026 · PSU Classification · Static Banking & Finance

6. **Which organisation maintains the Central KYC Records Registry (CKYCR) in India?**

**Answer:** Central Registry of Securitisation Asset Reconstruction and Security Interest of India (CERSAI)

IBPS PO Mains Exam 2026 · 2026 · KYC Norms · Static Banking & Finance

7. **The headquarters of Indian Bank is located in which city?**

**Answer:** Chennai

RRB Clerk Mains Exam 2025 - 2026 · 2026 · Bank Headquarters · Static Banking & Finance

8. **As per government norms, what is the minimum number of members required to form a Self-** **Help Group (SHG) in a remote/tribal area?**

**Answer:** Not provided in source

RRB Clerk Mains Exam 2025 - 2026 · 2026 · SHG Guidelines · Static Banking & Finance

9. **In DRDA, A stands for?**

**Answer:** Agency (District Rural Development Agency)

RRB Clerk Mains Exam 2025 - 2026 · 2026 · Rural Development Schemes · Static Banking & Finance

10. **How many digits are there in the Universal Account Number (UAN) of EPFO?**

**Answer:** 12

RRB Clerk Mains Exam 2025 - 2026 · 2026 · EPFO Services · Static Banking & Finance

11. **How many characters are there in the Unique Transaction Reference (UTR) number generated for a Real Time Gross Settlement (RTGS) transaction?**

**Answer:** 22

SBI PO Mains Exam 2026 · 2026 · Payment Systems RTGS · Static Banking & Finance

12. **In how many languages is the Bharat Interface for Money (BHIM) Unified Payments Interface (UPI) application available?**

**Answer:** 20

SBI PO Mains Exam 2026 · 2026 · Digital Payments UPI · Current Affairs

13. **The Liquidity Coverage Ratio (LCR), designed to ensure banks maintain sufficient high-quality liquid assets to meet short-term liquidity needs, was introduced under which Basel norms?**

**Answer:** Basel III

SBI PO Mains Exam 2026 · 2026 · Basel III Norms · Static Banking & Finance

14. **In ESG, a framework used to assess an organisation's sustainability and responsible business practices, what does 'G' stand for?**

**Answer:** Governance

SBI PO Mains Exam 2026 · 2026 · Sustainable Finance ESG · Static Banking & Finance

15. **Mitsui Bank, which later became part of Sumitomo Mitsui Banking Corporation (SMBC), originated in which country?**

**Answer:** Japan

SBI PO Mains Exam 2026 · 2026 · International Banking History · Static Banking & Finance

16. **When did the State Bank of India (SBI) come into existence following the transformation of the Imperial Bank of India?**

**Answer:** 1955

SBI PO Mains Exam 2026 · 2026 · Indian Banking History · Static Banking & Finance

17. **India's first Artificial Intelligence (AI)-powered "phygital" banking branch, launched by Slice Small Finance Bank (Slice SFB), is located in which state?**

**Answer:** Assam

SBI PO Mains Exam 2026 · 2026 · Digital Banking Innovations · Current Affairs

18. **39 .Name the Artificial Intelligence (AI)-powered grievance redressal platform launched by the Pension Fund Regulatory and Development Authority (PFRDA) for pension scheme subscribers?**

**Answer:** Pension Sahayak

SBI PO Mains Exam 2026 · 2026 · Pension Sector Initiatives · Current Affairs

19. **What happened to the banking sector when the non performing asset(NPA) declined in India?**

**Answer:** Asset quality and bank profitability increase

SBI PO Mains Exam 2026 · 2026 · Non-Performing Assets · Static Banking & Finance

20. **How many countries in India's Unified payment interface(UPI) live and operate globally?**

**Answer:** 11 countries

SBI PO Mains Exam 2026 · 2026 · UPI Global Expansion · Current Affairs

21. **Where is the headquarters of the Insurance Information Bureau of India (IIB), established by the Insurance Regulatory and Development Authority of India (IRDAI), located?**

**Answer:** Hyderabad, Telangana

SBI PO Mains Exam 2026 · 2026 · Insurance Regulatory Bodies · Static Banking & Finance

22. **Where is the global headquarters of the multinational banking and financial services company BNP Paribas situated?**

**Answer:** France

SBI PO Mains Exam 2026 · 2026 · Global Bank Headquarters · Static Banking & Finance

**2025 Examinations**

23. **Short Term Loan Duration in Gold monetisation Scheme?**

**Answer:** 1-3 years

IBPS Clerk Mains Exam 2025 · 2025 · Gold Monetisation Scheme · Static Banking & Finance

24. **Which bank became the first major Indian bank to join the Partnership for Carbon Accounting Financials (PCAF) in September 2024?**

**Answer:** Union Bank of India

IBPS Clerk Mains Exam 2025 · 2025 · Green Banking Initiatives · Current Affairs

25. **The Employees' Provident Fund Organisation (EPFO) has enhanced the auto-settlement limit for advance claims from 1 lakh to \_\_\_\_\_.**

**Answer:** 5 lakh

IBPS Clerk Mains Exam 2025 · 2025 · EPFO Regulations · Current Affairs

26. **Which stock exchange did SEBI permit to exit, leading to the withdrawal of its recognition as per the notification dated December 26, 2024?**

**Answer:** Indian Commodity Exchange Limited

IBPS Clerk Mains Exam 2025 · 2025 · Stock Market Regulation · Current Affairs

27. **From which year was the National Pension System (NPS) made available to all citizens on a voluntary basis?**

**Answer:** 2009

IBPS Clerk Mains Exam 2025 · 2025 · Pension Schemes · Static Banking & Finance

28. **National Household Income Survey... 'H' stands for in NHIS ?**

**Answer:** Household

IBPS Clerk Mains Exam 2025 · 2025 · Financial Terminology · Static Banking & Finance

29. **Which one is not included in Financial inclusion?**

**Answer:** make in india

IBPS Clerk Mains Exam 2025 · 2025 · Financial Inclusion · Static Banking & Finance

30. **Which of the following is the oldest mutual fund established in India in 1963?**

**Answer:** Unit Trust of India (UTI)

IBPS Clerk Mains Exam 2025 · 2025 · Mutual Funds History · Static Banking & Finance

31. **Which organization launched the Self-Help Group (SHG) Bank Linkage Programme (SBLP) in India?**

**Answer:** NABARD

IBPS Clerk Mains Exam 2025 · 2025 · SHG Linkage Programme · Static Banking & Finance

32. **The SCORES Portal, an online platform launched by \_\_\_\_\_\_\_**

**Answer:** SEBI

IBPS Clerk Mains Exam 2025 · 2025 · Investor Grievance Portals · Static Banking & Finance

33. **Sovereign Gold Bond Scheme - Who issues it and what is its purpose?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Government Securities · Static Banking & Finance

34. **Which bank is not eligible to issue Kisan credit cards?**

**Answer:** Payment Bank

IBPS PO Mains Exam 2025 · 2025 · Banking Instruments · Static Banking & Finance

35. **Which institution operates the Aadhaar Enabled Payment System (AePS), for which the RBI issued final guidelines in June 2025 to streamline onboarding and enhance fraud risk management for Touchpoint Operators (ATOs)?**

**Answer:** NPCI

IBPS PO Mains Exam 2025 · 2025 · Payment Systems · Current Affairs

36. **What is QIP (Qualified Institutional Placement)?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Capital Markets · Static Banking & Finance

37. **Which type of deposits are not insured by DICGC (Deposit Insurance and Credit Guarantee Corporation)?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Deposit Insurance · Static Banking & Finance

38. **What are the committees under the Lead bank scheme?**

**Answer:** Content - Not Covered

IBPS PO Mains Exam 2025 · 2025 · Lead Bank Scheme · Static Banking & Finance

39. **What is the limit of transactions in a Small Account as per RBI norms**

**Answer:** Not provided in source

IBPS PO Mains Exam 2025 · 2025 · Account Regulations · Static Banking & Finance

40. **The Head Office of the Central Bank of India is located in?**

**Answer:** Mumbai, Maharashtra

RRB PO Mains Exam 2025 · 2025 · Bank HQs · Static Banking & Finance

41. **As per Directorate General of Civil Aviation (DGCA) guidelines, what is the compensation amount that an airline must pay in case of a passenger's death during a flight?**

**Answer:** Rs.20 lakh

RRB PO Mains Exam 2025 · 2025 · Aviation Regulations · Current Affairs

42. **Which of the following countries currently accepts UPI (Unified Payments Interface) for Indian tourists?**

**Answer:** All the above (UAE, Singapore, France, Mauritius, Bhutan, Nepal, Sri Lanka and Qatar)

RRB PO Mains Exam 2025 · 2025 · Digital Payment Systems · Current Affairs

43. **Which company is currently leading in terms of UPI transactions in India?**

**Answer:** Phonepe

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · UPI Market Share · Current Affairs

44. **How much capital infusion was released by the Department of Financial Services (DFS) to IFCI Limited in January 2025 for FY 2024-25?**

**Answer:** Rs.500 crore

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · IFCI Capital Infusion · Current Affairs

45. **What is the maximum contribution allowed in the NPS Vatsalya scheme?**

**Answer:** No limit (Minimum -Rs 1,000 to Maximum no limit)

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · NPS Contribution Limits · Static Banking & Finance

46. **Micro & Small Enterprises: Credit guarantee cover increased from Rs.5 crore to Rs.10 crore, expected to provide \_\_\_\_\_\_\_in additional credit over the next 5 years.**

**Answer:** Rs.1.5 lakh crore

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Credit Guarantee Cover · Current Affairs

47. **How many RBI-regulated TReDS platforms are in India?**

**Answer:** 5 (KredX, RXIL, Invoicemart, M1xchange & C2treds)

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · TReDS Platforms · Static Banking & Finance

48. **Which of the following RRBs is sponsored by SBI?**

**Answer:** Madhyanchal Gramin Bank

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · RRB Sponsorship · Static Banking & Finance

49. **The Indian government holds what percent stake in the Small Industries Development Bank of India (SIDBI)?**

**Answer:** 20.85%

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · SIDBI Ownership Structure · Static Banking & Finance

50. **Most of the post office Small Savings Schemes are allowed deductions benefits under 'Section 80C' of the 'Income Tax Act, 1961'.**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Small Savings Schemes · Static Banking & Finance

51. **What is the minimum sum assured under 'LIC Saral Jeevan Bima'?**

**Answer:** 5 Lakh

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Insurance Products · Static Banking & Finance

52. **As per Section 49 of the Indian Standards Rules, 2018, if a consumer buys hallmarked gold jewellery that is found to be less pure than stated, they are entitled to compensation. The compensation will be how much the difference amount calculated on the purity shortfall and the weight of the article.**

**Answer:** Twice

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Consumer Rights/Gold · Static Banking & Finance

53. **Which country is the Largest importer of Indian spices?**

**Answer:** China

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Import Export Trends · Current Affairs

54. **Which of the following countries are correctly matched with their respective Stock Market Indexes?**

**Answer:** like NIFTY & India, NASDAQ & US.

SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Global Stock Indices · Static GK

55. **under Kisan Credit Card who is eligible for R.2lakh loan limit (Fisheries, Lac culture, silk, sericulture)**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Kisan Credit Card · Static Banking & Finance

56. **Covered in Static Banking Awareness Course**

**Answer:** Chapter Banking Innovation

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Banking Innovation · Static Banking & Finance

57. **Under the Senior Citizens' Saving Scheme, the tenure can be extended by \_\_\_\_\_\_ before its maturity period.**

**Answer:** 3 Years

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Saving Schemes · Static Banking & Finance

58. **Central Depository Services Limited (CDSL) initially promoted by \_\_\_\_\_\_**

**Answer:** BSE limited

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Financial Market Infrastructure · Static Banking & Finance

59. **The Consumer Protection Act, 2019 provides for a \_\_\_\_\_\_ quasi-judicial machinery at District, State, and National levels for consumer dispute redressal.**

**Answer:** three tier

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Consumer Protection · Static Banking & Finance

60. **Lock-in-period of Equity Linked Saving Scheme (ELSS)**

**Answer:** 3 years

SBI Clerk Mains Exam 2025 · Shift 1 · 2025 · Investment Schemes · Static Banking & Finance

61. **In July 2025, the NPCI International Payments Limited (NIPL) announced the inclusion of 13 additional Indian banks into the Unified Payment Interface (UPI)-PayNow, a payment linkage between India and which country?**

**Answer:** Singapore.

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Digital Payment Systems · Current Affairs

62. **An income tax return must be e-verified within how many days?**

**Answer:** 30 days.

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Income Tax Rules · Static Banking & Finance

63. **Under the financial literacy initiatives launched in March 2025 by the RBI and NCFE, the Centre for Financial Literacy (CFL) camp targets people in which age group?**

**Answer:** 18-60 years

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Financial Literacy · Current Affairs

64. **Which organisation unveiled "Dharohar" a digital knowledge repository, on January 26, 2025?**

**Answer:** SEBI.

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Market Regulation · Current Affairs

65. **Which Indian currency note is not in circulation following demonetization?**

**Answer:** Rs.1000 .

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Indian Currency · Static Banking & Finance

66. **Which country became the first in the world to sign a licensing agreement with India's NPCI International Payments Limited (NIPL) to adopt UPI technology?**

**Answer:** Namibia

SBI Clerk Mains Exam 2025 · Shift 2 · 2025 · Digital Payment Adoption · Current Affairs

67. **Under the new amendments to banking laws approved by the Union Cabinet, the maximum number of nominees allowed for a Fixed Deposit (FD) account has been set to \_\_\_\_.**

**Answer:** Not provided in source

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Nomination Rules · Static Banking & Finance

68. **As per the Reserve Bank of India's circular dated March 28, 2025, the maximum fee a customer may be charged per ATM transaction beyond the free usage limit, effective from May 1, 2025, is \_\_\_\_\_\_\_\_.**

**Answer:** Rs.23

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · ATM Transaction Charges · Static Banking & Finance

69. **Certificate of Deposit Minimum Tenure?**

**Answer:** Not provided in source

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Money Market Instruments · Static Banking & Finance

70. **Which of the following is not Priority Sector Lending?**

**Answer:** Not provided in source

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · PSL Guidelines · Static Banking & Finance

71. **RBI develops novel tool to tackle digital fraud?**

**Answer:** MuleHunter.AI

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Cyber Fraud Prevention · Current Affairs

72. **Gold monetisation scheme was discontinued?**

**Answer:** MLTGD

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Gold Schemes · Static Banking & Finance

73. **BHIM 3.0 launched with enhanced digital payment features?**

**Answer:** Not provided in source

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Digital Payment Systems · Current Affairs

74. **IDPMS is an online tool set up by the Reserve Bank of India (RBI) to make it easier to manage and monitor import transactions for businesses in India. P Stands for?**

**Answer:** Processing

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Trade Finance Tools · Static Banking & Finance

75. **Iso 20022 First Launched By India For Transaction?**

**Answer:** Not provided in source

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Payment Messaging Standards · Static Banking & Finance

76. **Local area banks paid up capital?**

**Answer:** 5cr

SBI PO Mains Exam 2024 - 2025 · Shift 1 · 2025 · Capital Requirements · Static Banking & Finance

**2024 Examinations**

77. **The National Payments Corporation of India (NPCI) has incorporated NBSL as a wholly owned subsidiary. What does B stand for?**

**Answer:** BHIM (NBSL - NPCI BHIM Services Limited)

IBPS Clerk Mains Exam 2024 · 2024 · NPCI Subsidiaries · Current Affairs

78. **IRDAI Retains the 'D-SIIs' status for Which of the Insurance Company?**

**Answer:** LIC, GIC Re and New India Assurance Company

IBPS Clerk Mains Exam 2024 · 2024 · Insurance Regulation · Current Affairs

79. **How many core promoter banks form the consortium that owns NPCI?**

**Answer:** 10

IBPS Clerk Mains Exam 2024 · 2024 · NPCI Structure · Static Banking & Finance

80. **Micro, Small, and Medium Enterprises Development Act of 2006, the MSMEs are classified based on investment in plant, machinery, or equipment, and turnover: Micro-enterprise are Investment \_\_\_\_\_\_\_\_\_ and Turnover Rs 5 crore?**

**Answer:** Rs 1 crore

IBPS Clerk Mains Exam 2024 · 2024 · MSME Classification · Static Banking & Finance

81. **SEBI has instructed BSE to pay a differential regulatory fee for the past periods with applicable interest of \_\_\_\_\_\_ per annum?**

**Answer:** 15%

IBPS Clerk Mains Exam 2024 · 2024 · SEBI Regulations · Current Affairs

82. **RBI directs deposit taking HFCs to maintain \_\_\_\_\_\_\_\_\_ in liquid assets by January 1, 2025?**

**Answer:** 14%

IBPS Clerk Mains Exam 2024 · 2024 · HFC Liquidity Norms · Current Affairs

83. **Question related to Senior Citizen saving account?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2024 · 2024 · Small Savings Schemes · Static Banking & Finance

84. **Mutual fund related term KIM, SID, free look period, STP, Exit load?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2024 · 2024 · Mutual Fund Terms · Static Banking & Finance

85. **Which Organisation will issue certificates for Migrant workers for the social security scheme?**

**Answer:** EPFO

IBPS Clerk Mains Exam 2024 · 2024 · Social Security Schemes · Current Affairs

86. **What is the maximum limit for UPI123 Pay and UPI Lite Wallet?**

**Answer:** Rs. 10,000 per transaction for UPI123 Pay, Rs. 5,000 for UPI Lite Wallet.

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Digital Payment Limits · Static Banking & Finance

87. **Which small finance bank recently merged with North East Small Finance Bank?**

**Answer:** Slice

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Bank Mergers · Current Affairs

88. **Which bank recently opened a branch in Singapore?**

**Answer:** ICICI Bank

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · International Banking · Current Affairs

89. **Question related to the Finance ministry reveals, PSB's have recorded 26% growth in net profit 1st half of FY25(H1 FY25)?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · PSB Performance · Current Affairs

90. **Which Australian university has opened a campus in GIFT City?**

**Answer:** Australia's University of Wollongong

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Foreign Universities · Current Affairs

91. **What is the minimum net-owned fund requirement for an NBFC?**

**Answer:** 10 Crore

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · NBFC Norms · Static Banking & Finance

92. **What is the investment limit for F&O (Futures and Options) according to SEBI?**

**Answer:** Rs. 7,500 crore or 15% of the total open interest, whichever is higher.

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Market Regulations · Static Banking & Finance

93. **What is the CET Tier and CAR (capital adequacy ratio) required for Urban Cooperative Banks (UCBs)?**

**Answer:** 9%

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Cooperative Bank Norms · Static Banking & Finance

94. **Promoters of 'National centre for Financial Education'-RBI,SEBI,IRDAI,PFRDA**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Financial Education · Static Banking & Finance

95. **What is the maximum financial assistance that can be provided by banks at a concessional rate of interest of 4% per annum to weaker sections of the community under 'Differential rate of interest(DRI) scheme?**

**Answer:** -Rs 15,000

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Loan Schemes · Static Banking & Finance

96. **As per revised norms,RBI reduced ceiling on quantum of public deposits that deposit -taking Housing Finance company(HFC) can hold to \_\_\_\_\_\_ its net owned fund?**

**Answer:** 1.5 Times

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Housing Finance Norms · Static Banking & Finance

97. **As of March 31,2024,the National strategy for Financial Inclusion (NSFI) 2019-2024 has achieved the goal of providing banking access to every village within a 5 Kms radius.**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Financial Inclusion · Static Banking & Finance

98. **Reserve Bank of India (RBI) has joined Project Nexus, an initiative to enable instant cross-** **border payments. Which of the following countries is not a founding member of the group?**

**Answer:** UAE

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Cross-border Payments · Current Affairs

99. **LIC announced that it has raised its shareholding in Bank of Maharashtra from 4.05 per cent to \_\_\_\_\_\_\_ following a Qualified Institutional Placement (QIP)?**

**Answer:** 7.10 per cent

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Banking Equity · Current Affairs

100. **Bank of Baroda sold its \_\_\_\_\_\_\_\_\_ operations to Bank Dhofar as part of a strategy to rationalize its foreign operations?**

**Answer:** Oman

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Overseas Banking · Current Affairs

101. **Which of the following has introduced Daava Soochak, an online tool for depositors to track their claim status?**

**Answer:** DICGC

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Deposit Insurance · Static Banking & Finance

102. **Tokenisation is a security measure wherein your existing card details get replaced with a unique code referred to as a token, By which of the method tokens can be generated?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Digital Security · Static Banking & Finance

103. **What is the IPO launched in November 2024?**

**Answer:** Niva Pupa

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Capital Markets · Current Affairs

104. **How much compensation is given for mental harassment under the Ombudsman scheme?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Ombudsman Scheme · Static Banking & Finance

105. **Which of the following is add-on for Insurance?**

**Answer:** Riders

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Insurance Products · Static Banking & Finance

106. **Custodian under NPS?**

**Answer:** 5 years

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Pension Schemes · Static Banking & Finance

107. **Question related to CERSAI (Central Registry of Securitisation Asset Reconstruction and Security Interest of India)?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Asset Registry · Static Banking & Finance

108. **Monetary limit for filing cases in DRT?**

**Answer:** 20 Lakhs

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Debt Recovery · Static Banking & Finance

109. **MLI (CGS-1) of CGTMSE**

**Answer:** Not provided in source

IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Credit Guarantee · Static Banking & Finance

110. **Which digital payments platform launched its UPI infrastructure, known as the UPI switch, in collaboration with Airtel Payments Bank in January 2024?**

**Answer:** Razorpay

IBPS RRB Clerk Mains Exam 2024 · Shift 1 · 2024 · Digital Payment Platforms · Current Affairs

111. **Recently in April 2024, IRDA has changed the age gap for buying health insurance policies. What will be the maximum age limit for new insurance policies?**

**Answer:** 65 years

IBPS RRB Clerk Mains Exam 2024 · Shift 1 · 2024 · Insurance Regulations · Current Affairs

112. **Self-Help Groups (SHGs) are informal groups that work together to address common issues. Which of the following are sources of funds for SHGs?**

**Answer:** Sources of SHG: 1.Member savings, interest income, Funds from federation, Bank loan

IBPS RRB Clerk Mains Exam 2024 · Shift 1 · 2024 · Microfinance/SHG Funds · Static Banking & Finance

113. **Which of the following statements about the Public Provident Fund (PPF) is incorrect?**

**Answer:** Not provided in source

IBPS RRB Clerk Mains Exam 2024 · Shift 1 · 2024 · Small Savings Schemes · Static Banking & Finance

114. **NABARD Partners with Reserve Bank Innovation Hub to Fast-Track Digital Agri Lending, According to the agreement, NABARD will integrate its electronic Kisan Credit Card (e-KCC), .The integration will help\_\_\_\_\_\_\_?**

**Answer:** District & State cooperative banks, RRB

IBPS RRB Clerk Mains Exam 2024 · Shift 1 · 2024 · Agri-Digital Lending · Current Affairs

115. **What is the time limit to claim the refund from DEA (Depositor Education and Awareness)**

**Answer:** No limit

IBPS RRB Clerk Mains Exam 2024 · Shift 2 · 2024 · Depositor Education Policy · Static Banking & Finance

116. **Question related to IRDAI regulation 2024 on Life Insurance products which will be implemented on 30th September 2024**

**Answer:** Not provided in source

IBPS RRB Clerk Mains Exam 2024 · Shift 2 · 2024 · Insurance Regulation 2024 · Current Affairs

117. **\_\_\_\_\_\_\_\_\_\_ became the First South American Country to Adopt UPI?**

**Answer:** Peru

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · International UPI Expansion · Current Affairs

118. **A savings/ current account will be treated as inoperative if there are no customer induced transactions for?**

**Answer:** 24 months.

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Inoperative Accounts Rule · Static Banking & Finance

119. **Which Banks Are Allowed to Become Universal Banks?**

**Answer:** Small Finance Bank

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Universal Banking Licensing · Static Banking & Finance

120. **Statement Based Question related to Alternative Investment Fund?**

**Answer:** Not provided in source

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · AIF Investment Rules · Static Banking & Finance

121. **Who issues surety bonds in India to provide financial guarantees in contracts and projects?**

**Answer:** Insurance company

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Surety Bond Issuance · Static Banking & Finance

122. **TReDS (Trade Receivables Discounting System) is not applicable to?**

**Answer:** GST

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Trade Receivables System · Static Banking & Finance

123. **Which of the following Private Sector Banks is not a lead Bank under RBI?**

**Answer:** Not provided in source

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Lead Bank Scheme · Static Banking & Finance

124. **Which abbreviation is related to banking but not related to loans?**

**Answer:** CVV

IBPS RRB Scale 1 Mains Exam 2024 · Shift 1 · 2024 · Card Security Codes · Static Banking & Finance

125. **Content - Covered, Static banking Awareness Course**

**Answer:** Acts & Committees

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Acts and Committees · Static Banking & Finance

126. **Match the Correct pair:**

**Answer:** Number of RRB -43, Public sector bank - 12, Local Area Bank-2, Small Finance Bank- 12

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Banking Structure · Static Banking & Finance

127. **Regional Rural Banks (RRBs) located in which of the following Union Territory (UTs)**

**Answer:** Puducherry, Lakshadweep, J&K, Ladak, Daman & Diu

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Regional Rural Banks · Static Banking & Finance

128. **How many unicorns are in 2021 and 2022?**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Startup Unicorns · Current Affairs

129. **Eway Bill should be generated when the value exceeds\_\_\_\_\_\_\_\_\_.- Rs.**

**Answer:** 50,000

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · E-way Bill Threshold · Static Banking & Finance

130. **An account becomes inoperative after \_\_\_\_\_\_ (years).**

**Answer:** 2 years

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Account Classification · Static Banking & Finance

131. **REC Limited issues inaugural Yen Denominated Green Bonds aggregating to JPY 61.1 Billion for how many years?**

**Answer:** 5-year

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Green Bond Issuance · Current Affairs

132. **How many housing finance companies are added to the upper layer of Non-Banking Financial Companies (NBFCs)?**

**Answer:** 15

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · NBFC Regulatory Layers · Current Affairs

133. **Question about Participants on the Trade Receivables Discounting System (TReDS) platform.**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · TReDS Platform · Static Banking & Finance

134. **Unsubstantiated claims terms like environmentally friendly, eco used by advertising standards council called ?**

**Answer:** Greenwashing

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Marketing Ethics · Static Banking & Finance

135. **State Bank of India (SBI) had raised Rs. \_\_\_\_\_\_\_\_ through its second Basel III compliant Additional Tier 1 bond issuance for the current financial year.**

**Answer:** 5,000 crore

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Basel III Bonds · Current Affairs

136. **The transaction limit for UPI payments for Retail Direct Scheme and IPO subscriptions is upto Rs \_\_\_\_\_\_\_\_.- 5 lakh**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · UPI Transaction Limits · Static Banking & Finance

137. **Which of the following are the Domestic Systemically Important Insurers (D-SIIs)?**

**Answer:** Life Insurance Corporation of India (LIC), General Insurance Corporation of India Limited (GIC Re), and New India Assurance

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · D-SIIs Classification · Static Banking & Finance

138. **Which Bank has applied to the Monetary Authority of Singapore for a banking licence?**

**Answer:** HDFC Bank

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Foreign Banking Licence · Current Affairs

139. **Which of the following is not regulated by SEBI?**

**Answer:** Clearing Corporation of India Limited

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · SEBI Regulations · Static Banking & Finance

140. **Presence of Indian banks increased in overseas through \_\_\_\_\_\_\_\_.- Subsidiaries route/** **Branches and etc**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 1 · 2024 · Overseas Banking · Static Banking & Finance

141. **SBI raised 600 million dollars via 5-year senior unsecured fixed rate notes from which branch?**

**Answer:** London

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · International Bond Issuance · Current Affairs

142. **Name the Voice-based UPI payments that allow users to make UPI payments using their voice commands.**

**Answer:** Hello UPI

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · UPI Technology · Current Affairs

143. **Mudra loan can not be extended by which type of banks?**

**Answer:** RRB / Payment Bank/ Local Area Bank / NBFC / Foreign Banks

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Mudra Loan Eligibility · Static Banking & Finance

144. **Content - Covered, Static Banking Awareness Course**

**Answer:** Banking Sector Acts in India Part 1

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Banking Sector Acts · Static Banking & Finance

145. **Unified Payments Interface (UPI) transactions hit a record with \_\_\_\_\_\_ in December 2023.- Rs.18 lakh crore**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · UPI Transaction Trends · Current Affairs

146. **Question related to Depository definition**

**Answer:** Content - Covered, Static Banking Awareness Course - Financial market in India

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Financial Markets · Static Banking & Finance

147. **What is the Limit of Debt Recovery Tribunal (DRT)?**

**Answer:** Rs 20 lakhs

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Debt Recovery Laws · Static Banking & Finance

148. **Which of the following payments banks are listed on both NSE & BSE?**

**Answer:** Fino Payments Banks

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Payment Banks · Current Affairs

149. **Question related to CCI probes DHL, FedEx, UPS does allegedly violate antitrust laws & price collusion.**

**Answer:** Not provided in source

SBI Clerk Mains Exam 2023 - 2024 · Shift 2 · 2024 · Competition Law · Current Affairs

**2023 Examinations**

150. **Name the app that has launched by YES Bank in collaboration with customer feedback.- iris**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2023 · 2023 · Banking Apps · Current Affairs

151. **SBI - electoral bonds is issued in the form of**

**Answer:** Promissory Note

IBPS Clerk Mains Exam 2023 · 2023 · Electoral Bonds · Static Banking & Finance

152. **check truncation systems are located at?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2023 · 2023 · Cheque Truncation System · Static Banking & Finance

153. **Question related to the star (\*) symbol on the number panel of the banknote.**

**Answer:** Daily Quiz- August 1, 2023, Q21

IBPS Clerk Mains Exam 2023 · 2023 · Banknote Features · Static Banking & Finance

154. **Which company has the largest number of white label ATMs in India?**

**Answer:** India1

IBPS Clerk Mains Exam 2023 · 2023 · White Label ATMs · Static Banking & Finance

155. **Which of the following denominations of coins to commemorate G20?**

**Answer:** Rs75, Rs100

IBPS Clerk Mains Exam 2023 · 2023 · Commemorative Coins · Current Affairs

156. **T+3 timeline fixed by which organization?**

**Answer:** Securities and Exchange Board of India (SEBI)

IBPS Clerk Mains Exam 2023 · 2023 · Stock Market Settlement · Current Affairs

157. **Number of credit information companies (CIC) operating in India**

**Answer:** Four

IBPS Clerk Mains Exam 2023 · 2023 · Credit Bureau Operations · Static Banking & Finance

158. **Insurance Regulatory and Development Authority of India (IRDAI) has committed to**

**Answer:** enable 'Insurance for Everyone' - 2047

IBPS Clerk Mains Exam 2023 · 2023 · Insurance Regulatory Goals · Current Affairs

159. **Which organization has asked banks to display its logo?**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2023 · 2023 · Banking Regulations · Current Affairs

160. **How many tiers in urban cooperative banks**

**Answer:** 4 tiers

IBPS Clerk Mains Exam 2023 · 2023 · Cooperative Bank Structure · Static Banking & Finance

161. **Total no. of Debts Recovery Appellate Tribunals (DRAT's)**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2023 · 2023 · Debt Recovery Tribunals · Static Banking & Finance

162. **The Demand deposit is not authorised by \_\_\_\_\_\_\_\_- Co-operative Urban Bank , Non-Bank Financial Company (NBFC), Payment bank.**

**Answer:** Not provided in source

IBPS Clerk Mains Exam 2023 · 2023 · Deposit Authorization · Static Banking & Finance

163. **Which company has introduced Pincode on India's Open Network for Digital Commerce (ONDC) Platform?**

**Answer:** Phonepe

IBPS PO Mains Exam 2023 · 2023 · Digital Commerce · Current Affairs

164. **Which of the following companies are Top 2 Stock Brokers?**

**Answer:** Zeroda angel and grow

IBPS PO Mains Exam 2023 · 2023 · Stock Market Brokers · Current Affairs

165. **Regulator of Public General insurance companies**

**Answer:** IRDAI

IBPS PO Mains Exam 2023 · 2023 · Insurance Regulation · Static Banking & Finance

166. **Type of issues are made in the Primary Market.Public/Right/Bonus.**

**Answer:** Not provided in source

IBPS PO Mains Exam 2023 · 2023 · Primary Market Issues · Static Banking & Finance

167. **What is the Theme of EASE 5.0?**

**Answer:** Not provided in source

IBPS PO Mains Exam 2023 · 2023 · EASE Reforms Agenda · Current Affairs

168. **BIS official application which provide authenticity of HallMark?**

**Answer:** BIS Care

IBPS PO Mains Exam 2023 · 2023 · BIS Services · Current Affairs

169. **Which of the following are Shareholders in a tokenization transaction?**

**Answer:** Merchant/Card Issuer/Customer/Account Aggregator

IBPS PO Mains Exam 2023 · 2023 · Tokenization Process · Static Banking & Finance

170. **Which of the following is Not the DPI ecosystem of India?**

**Answer:** Aadhar/ Digilocker/E kuber/ UPI-E kuber

IBPS PO Mains Exam 2023 · 2023 · Digital Public Infrastructure · Static Banking & Finance

171. **Which of the following launched India's first Number less credit card?**

**Answer:** Axis Bank and Fibe Partner

IBPS PO Mains Exam 2023 · 2023 · Credit Card Innovation · Current Affairs

172. **Which is PSU/PSE?**

**Answer:** IOCL/ONGC/NTPC/HAL

IBPS PO Mains Exam 2023 · 2023 · Public Sector Enterprises · Static GK

173. **Which of the following foreign banks have branches in india?**

**Answer:** Not provided in source

IBPS RRB OA 2023 · 2023 · Foreign Banks · Static Banking & Finance

174. **Which of the following is the Maharatna company?**

**Answer:** Not provided in source

IBPS RRB OA 2023 · 2023 · Maharatna Companies · Static Banking & Finance

175. **Which of the following is a general Insurance company under IRDAI?**

**Answer:** Not provided in source

IBPS RRB OA 2023 · 2023 · Insurance Companies · Static Banking & Finance

176. **Zudio is the brand of which company?**

**Answer:** Tata Group

IBPS RRB OA 2023 · 2023 · Corporate Brands · Current Affairs

177. **What is the Abbreviation of PACS?**

**Answer:** -Primary Agriculture Cooperative Credit Societies

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Banking Terms · Static Banking & Finance

178. **Question about the products of National Payments Corporation of India (NPCI)?**

**Answer:** a) IMPS b)NACH c)e-rupi d)Rupay

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Digital Payments · Static Banking & Finance

179. **What is the Abbreviation of ESG?**

**Answer:** Environmental, Social and Governance

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Banking Terms · Static Banking & Finance

180. **Which of the following Department has recently launched Rural Postal Life Insurance (RPLI)?**

**Answer:** Department of Post, Ministry of Communications

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Insurance Sector · Current Affairs

181. **Which of the following is a payment bank?**

**Answer:** NSDL

IBPS RRB Scale 1 Mains Exam 2023 · 2023 · Types of Banks · Static Banking & Finance

182. **SEBI asked investors to link their Permanent Account Number (PAN) with Aadhaar number by\_\_\_\_\_\_\_\_\_\_\_- 31 March 2023**

**Answer:** Not provided in source

LIC AAO mains exam 2023 · 2023 · PAN-Aadhaar Linking · Current Affairs

183. **According to the 'Endorsements Know-hows!' for social-media influencers guidelines, the Central Consumer Protection Authority (CCPA) can impose a penalty of up to \_\_\_\_\_\_\_\_\_ on manufacturers, advertisers and endorsers and for repeated offences.**

**Answer:** 10 lakh to 50 lakh

LIC AAO mains exam 2023 · 2023 · Consumer Protection Guidelines · Current Affairs

184. **Which company is the Most valuable Company?**

**Answer:** Apple

LIC AAO mains exam 2023 · 2023 · Market Valuation · Current Affairs

185. **Which other precious metals are covered by the Bureau of Indian Standards (BIS) recently except Gold?**

**Answer:** Not provided in source

LIC AAO mains exam 2023 · 2023 · BIS Quality Standards · Current Affairs

186. **Question based on updates rules for foreign donations via NEFT, RTGS**

**Answer:** Not provided in source

LIC ADO Mains Examination 2023 · 2023 · NEFT RTGS Regulations · Static Banking & Finance

187. **Which of the following is not a stock broking company?**

**Answer:** ACKO

LIC ADO Mains Examination 2023 · 2023 · Financial Institutions · Static Banking & Finance

188. **In which city, the Indian Oil Corporation will build a petrochemical plant with the investment of Rs 61,077 crore?**

**Answer:** Paradip, Odisha

LIC ADO Mains Examination 2023 · 2023 · Corporate Investment · Current Affairs

189. **What does the "C" in " National Strategy for Financial Education (NFSE) - 5C approach" not represent?**

**Answer:** (5C- Content; Capacity; Community; Communication; and Collaboration)

LIC ADO Mains Examination 2023 · 2023 · Financial Literacy · Static Banking & Finance

190. **Who is the biggest shareholder of IndiaFirst Life Insurance Company (IndiaFirst Life), besides Bank of Baroda?**

**Answer:** Warburg Pincus (26%) and Union Bank of India (9%)

LIC ADO Mains Examination 2023 · 2023 · Insurance Ownership · Static Banking & Finance

191. **Which company owns the Surf Excel company?**

**Answer:** Hindustan Unilever Limited (HUL)

LIC ADO Mains Examination 2023 · 2023 · Corporate Acquisitions · Static Banking & Finance

192. **Bank of India issues \_\_\_\_\_\_\_\_\_worth 4500 crore AT the face value of 44.91 crore equity shares at an issue price of Rs. 100.20 per equity share. (options: QIP, GDR, RIGHTS)**

**Answer:** Not provided in source

RBI Assistant MAINS Exam 2023 · 2023 · Capital Raising Mechanism · Static Banking & Finance

193. **What is the limit of Near Field Communication (NFC) per transaction?**

**Answer:** Rs5000

RBI Assistant MAINS Exam 2023 · 2023 · Payment System Limits · Static Banking & Finance

194. **What is the limit of UPI ATM withdrawal?**

**Answer:** Rs10000

RBI Assistant MAINS Exam 2023 · 2023 · UPI ATM Limits · Static Banking & Finance

195. **Which among the following is Not a All India Financial Institutions (AIFI)?**

**Answer:** ECGC (NHB, EXIM, NABARD, SIDBI, NaBFID)

RBI Assistant MAINS Exam 2023 · 2023 · Financial Institution Structure · Static Banking & Finance

196. **Which non-profit organisation became the first entity to list on the social stock exchanges (SSE) through issuance of Zero Coupon Zero Principal Instruments?**

**Answer:** SGBS Unnati Foundation (SUF)

RBI Assistant MAINS Exam 2023 · 2023 · Social Stock Exchange · Current Affairs

197. **A minimum of \_\_\_\_\_\_\_of the total assets of an IFC-NBFC (Non Banking Financial Company) should be deployed in infrastructure loans.- 75%**

**Answer:** Not provided in source

RBI Assistant MAINS Exam 2023 · 2023 · NBFC Asset Rules · Static Banking & Finance

198. **Statement type question related to Cross-Border Payments.**

**Answer:** Not provided in source

RBI Assistant MAINS Exam 2023 · 2023 · Cross Border Payments · Current Affairs

199. **Which of the following NBFC comes in the Base Layer of UCB.**

**Answer:** a) Account Aggregator

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · NBFC Regulatory Layers · Static Banking & Finance

200. **How many scheduled commercial banks are presently listed in the National Stock Exchange?**

**Answer:** -12

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · NSE Listed Banks · Current Affairs

201. **Phone calls pretending to be from bank/ telecom service providers in order to lure customers into sharing confidential details in the pretext of KYC update, what is the name of Fraud?**

**Answer:** Vishing

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · Cyber Fraud Awareness · Static Banking & Finance

202. **RBI lifted restrictions on \_\_\_\_\_\_\_\_\_\_\_ for recovery operations via third party collection agents.- Mahindra & Mahindra Financial Services Limited**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · RBI Regulatory Action · Current Affairs

203. **Which bank is the sponsor of NARCL?**

**Answer:** Canara Bank

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · NARCL Sponsorship · Current Affairs

204. **To generate e-invoice in B2B, how much turnover is required?**

**Answer:** -10cr

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · E-invoice Turnover Limit · Static Banking & Finance

205. **Exim Bank has given LoC to Uzbekistan. What are the conditions in LoC?**

**Answer:** a) support to government b) social infrastructure and other development project

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · Exim Bank LoC Terms · Current Affairs

206. **Zero MDR (Merchant Discount Rate) apply for Rupay Credit card upto \_\_\_\_\_\_ on UPI?**

**Answer:** Rs 2000

SBI Clerk Mains Examination 2023 · Shift 1 · 2023 · UPI Merchant Rates · Current Affairs

207. **Which bank has partnered with 'Petersburg Social Commercial Bank (PSCB) for undertaking businesses with Russia?**

**Answer:** Yes Bank

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Bank International Partnership · Current Affairs

208. **Name the latest Small Finance Bank that has commenced operations by RBI?**

**Answer:** Unity Small Finance Bank

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Small Finance Banks · Current Affairs

209. **The Guideline on Digital Lending to Protect Borrowers has issued by the RBI cover the following regulated entities**

**Answer:** All Commercial Banks, Primary (Urban) Co-operative Banks, State Co-operative Banks, District Central Co-operative Banks; and Non-Banking Financial Companies (including Housing Finance Companies)

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Digital Lending Guidelines · Current Affairs

210. **The Securities and Exchange Board of India (SEBI) cancelled the certificate of registration of \_\_\_\_\_\_\_\_\_ and directed it to wind up operations in 6 months.- Brickwork Ratings**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · SEBI Regulatory Action · Current Affairs

211. **In Bharat Bond ETFs, what does E stands for?**

**Answer:** Exchange

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Bharat Bond ETF Terms · Static Banking & Finance

212. **SBI has decided to accept Rs 4,000 crore at a coupon rate of 7.57 per cent payable annually for a tenor of \_\_\_\_\_\_\_ years with a call option after 10 years.- 15 years**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Bank Bond Issuance · Current Affairs

213. **How many Regional Rural Banks are sponsored by SBI?**

**Answer:** 14

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · SBI RRB Sponsorship · Static Banking & Finance

214. **How many NBFCs are identified as upper-layer NBFCs (NBFC-UL) under the Scale Based Regulation (SBR): A Revised Regulatory Framework for NBFCs?**

**Answer:** -16

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · NBFC Regulation · Static Banking & Finance

215. **In FY22, Rural Electrification Corporation (REC) Ltd made its highest ever net profit of Rs 10,046 crores and reached a net worth of \_\_\_\_\_\_\_\_, owing to its cost-effective resource management and strong financial policies.- Rs 50,986 crores**

**Answer:** Not provided in source

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · Financial Performance · Current Affairs

216. **The Existing NBFCs to achieve Net Owned Fund (NoF) of \_\_\_\_\_\_\_ by March 2027.**

**Answer:** Rs 10 crore

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · NBFC Capital Norms · Static Banking & Finance

217. **Question related to National Asset Reconstruction Company Ltd (NARCL)**

**Answer:** (i)the Union Cabinet approved a government guarantee of up to Rs 30,600 crore to back SRs for 5 years that will be issued by NARCL.

SBI Clerk Mains Examination 2023 · Shift 2 · 2023 · NARCL Operations · Static Banking & Finance

218. **The Sahyadri Farmer Producer Company (FPC) launched India's first private agri mandi (market) for grapes in \_\_\_\_\_\_\_\_\_\_\_. -Nashik**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · Agri infrastructure development · Current Affairs

219. **The State Bank of India (SBI) raised Rs 9,718 crore through its 2nd infrastructure bond issuance at a coupon rate of 7.70% per annum for the \_\_\_\_\_\_\_\_\_\_ bond. -15-year**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · Infrastructure bond issuance · Current Affairs

220. **How many credit rating agencies are there in india?**

**Answer:** -6

SBI PO Mains Exam 2023 · 2023 · Credit rating agencies · Static Banking & Finance

221. **Which bank is the largest public shareholder in the YES bank?**

**Answer:** State Bank of India (SBI)

SBI PO Mains Exam 2023 · 2023 · Bank shareholding patterns · Current Affairs

222. **Which bank doesn't have a share in UTI Asset Management Company?**

**Answer:** Canara Bank

SBI PO Mains Exam 2023 · 2023 · Asset Management Companies · Current Affairs

223. **India's first ETF was listed in which year?**

**Answer:** 2002

SBI PO Mains Exam 2023 · 2023 · ETF market history · Static Banking & Finance

224. **The District Level Review Committee (DLRC) meetings should be convened by the Lead Banks at least \_\_\_\_\_\_\_\_ in a quarter. -Once**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · Lead bank meeting · Static Banking & Finance

225. **How many Small Finance Banks (SFB) & Payments Banks are there in India?**

**Answer:** 12,6 respectively

SBI PO Mains Exam 2023 · 2023 · Banking sector structure · Static Banking & Finance

226. **The financial influencers or FinInfluencer regulated by which organisation?**

**Answer:** Securities and Exchange Board of India

SBI PO Mains Exam 2023 · 2023 · Regulatory bodies supervision · Current Affairs

227. **The Gross Non-Performing Assets (GNPA) ratio of Scheduled Commercial Banks (SCBs) has been declining sequentially from its peak in \_\_\_to reach 5.8 per cent at end-March 2022, led by lower slippages as well as reduction in outstanding GNPAs. -2017-18**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · NPA trends analysis · Current Affairs

228. **Financial Institutions and other creditors have released \_\_\_\_\_\_\_\_ percent amount as on 30th September 2022 through NCLT revised CIRP?**

**Answer:** 201

SBI PO Mains Exam 2023 · 2023 · Insolvency resolution data · Current Affairs

229. **Shares of Paytm's parent One97 Communications fell over 10 per cent after\_\_\_ sold 4.5 per cent stake in the company through an open market transaction- SoftBank Group Corp**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · Corporate equity sales · Current Affairs

230. **The Securities and Exchange Board of India (SEBI) has increased the investment limit of mutual funds (MFs) in debt instruments issued by a single issuer to \_\_\_\_\_\_\_ of the Net Asset Value (NAV) from 10%. -12%**

**Answer:** Not provided in source

SBI PO Mains Exam 2023 · 2023 · Mutual fund regulations · Current Affairs

231. **According to the Worldline India Digital Payments Report Q1 2022, which of the following companies holds the Highest UPI Transaction as of March 2022?**

**Answer:** GPay/PhonePe

SBI PO Mains Exam 2023 · 2023 · Digital payment reports · Current Affairs

232. **According to the RBI data, In which region of India, the Credit-deposit ratio of scheduled commercial banks declined in 2022?**

**Answer:** Northern and Western Regions

SBI PO Mains Exam 2023 · 2023 · Regional credit data · Current Affairs

233. **How to find the purity of gold?**

**Answer:** (Option: hallmark, earmark, watermark)- Hallmark

SBI PO Mains Exam 2023 · 2023 · Gold standards verification · Static Banking & Finance

234. **RBI issues guidelines for property documents released after loan closure related to the Which Act?**

**Answer:** Banking regulation Act

SBI PO MAINS Exam 2023 · 2023 · Loan Document Norms · Static Banking & Finance

235. **Indian contract Act 1872**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Legal Acts · Static Banking & Finance

236. **Banking regulation Act**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Banking Regulation Act · Static Banking & Finance

237. **Negotiable Instrument Act**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Negotiable Instruments · Static Banking & Finance

238. **Nation housing Act**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · Housing Legislation · Static Banking & Finance

239. **Which of the following launched India's first tradeable weather Index?**

**Answer:** NCDEX

SBI PO MAINS Exam 2023 · 2023 · Tradeable Weather Index · Current Affairs

240. **The minimum capital requirements of Foreign Reinsurance Branches (FRBs) have been reduced from\_\_\_\_ to\_\_\_\_.**

**Answer:** 100cr, 50cr

SBI PO MAINS Exam 2023 · 2023 · Reinsurance Capital Norms · Current Affairs

241. **The Walk-in / Non-customer can remit upto \_\_\_\_\_\_ per transaction to Nepal residing beneficiary.- Rs.**

**Answer:** 50,000

SBI PO MAINS Exam 2023 · 2023 · Remittance Limits · Static Banking & Finance

242. **Under the notified changes in the prevention of money laundering( maintenance of records) rules 2005, a person holding what percentage of share will be considered the beneficial owner?**

**Answer:** 10%

SBI PO MAINS Exam 2023 · 2023 · PMLA Rules · Static Banking & Finance

243. **Mutual funds have moved the RBI to enhance the overall industry limit on overseas equity investment.**

**Answer:** What is the current limit for it?- USD 7 billion

SBI PO MAINS Exam 2023 · 2023 · MF Overseas Investment · Current Affairs

244. **With regards to Deposit Insurance and Credit Guarantee Corporation (DICGC) , In terms of Number 98.1% of deposit insurance coverage while in terms of amount only \_\_\_\_% assessable deposits protected.- 46.3%**

**Answer:** Not provided in source

SBI PO MAINS Exam 2023 · 2023 · DICGC Coverage · Static Banking & Finance

**2022 Examinations**

245. **Shubman Gill and \_\_\_\_\_\_ is the brand ambassador of My11circle.**

**Answer:** Ruturaj Gaikwad

ESIC UDC Mains Exam 2022 · 2022 · Brand Ambassador · Current Affairs

246. **When was the Financial Literacy Week 2022 that was conducted by RBI?**

**Answer:** -14th to 18th February 2022

ESIC UDC Mains Exam 2022 · 2022 · Financial Literacy · Current Affairs

247. **In NIRYAT, what does A stand for?**

**Answer:** Analysis

IBPS CLERK Mains Exam 2022 · 2022 · NIRYAT Portal Meaning · Current Affairs

248. **Which organisation is related to recovery of bad loans?**

**Answer:** NARCL

IBPS CLERK Mains Exam 2022 · 2022 · Bad Loans Recovery · Static Banking & Finance

249. **Name the bank that holds 30% shareholding in Yes bank?**

**Answer:** SBI

IBPS CLERK Mains Exam 2022 · 2022 · Bank Shareholdings · Current Affairs

250. **The legal entity identifier (LEI) codes with a total exposure of above Rs 5 crore to Rs 10 crore to be obtained on or before \_\_\_\_\_\_\_. -April 30, 2025.**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · LEI Guidelines · Current Affairs

251. **AMFI is an association of \_\_\_ AMC?**

**Answer:** 43

IBPS CLERK Mains Exam 2022 · 2022 · AMFI Association · Static Banking & Finance

252. **What is the minimum contribution required to open a National Pension System (NPS) Tier-II account?**

**Answer:** 1000.

IBPS CLERK Mains Exam 2022 · 2022 · NPS Tier-II · Static Banking & Finance

253. **Under which act, Indian Trade Rupee is covered?**

**Answer:** Foreign Exchange Management Act, 1999 (FEMA)

IBPS CLERK Mains Exam 2022 · 2022 · Trade Rupee FEMA · Static Banking & Finance

254. **What is the maximum age limit for Arogya Sanjeevani yojana?**

**Answer:** 65

IBPS CLERK Mains Exam 2022 · 2022 · Arogya Sanjeevani Insurance · Static Banking & Finance

255. **Which of the following is not part of small saving schemes?**

**Answer:** PM Vaya Vandana Yojana

IBPS CLERK Mains Exam 2022 · 2022 · Small Savings Schemes · Static Banking & Finance

256. **As per the Foreign Contribution (Regulation) Amendment Rules, 2022, Indians can now receive up to \_\_\_\_\_\_ in a year from relatives living abroad without informing the authorities.**

**Answer:** Rs 10 Lakhs

IBPS CLERK Mains Exam 2022 · 2022 · FCRA Amendment Rules · Current Affairs

257. **In matured Self Help Group's (SHG), loans may be given beyond the limit of \_\_\_\_\_\_\_the savings.**

**Answer:** 4 times

IBPS CLERK Mains Exam 2022 · 2022 · SHG Loan Limits · Static Banking & Finance

258. **Name the Airport that is developed by International Airport Private Limited (YIAPL). -Noida International Airport**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Aviation Infrastructure · Current Affairs

259. **USSD is a popular mobile banking facility. What does 'U' stand for in USSD?**

**Answer:** -Unstructured Supplementary Service Data (USSD)

IBPS CLERK Mains Exam 2022 · 2022 · Digital Banking · Static Banking & Finance

260. **Which Company has set up 8 million tonne per annum crushing and washing plant at its captive Khondbond Iron and Manganese Mine near Joda in Keonjhar district of Odisha.- Tata Steel**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Industrial Projects · Current Affairs

261. **In November 2021, One97 Communications owned Paytm made India's largest ever Initial Public Offering (IPO) of \_\_\_\_\_\_ in the Stock Market. -Rs. 18,300 crore**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Capital Markets · Current Affairs

262. **Which Company made India's highest ever Quarterly profit of Rs 18,348 crore in Q2 of FY22?**

**Answer:** -ONGC

IBPS CLERK Mains Exam 2022 · 2022 · Corporate Earnings · Current Affairs

263. **Indian startup Unicorn**

**Answer:** 'Spinny' is \_\_\_\_\_\_ platform. -Used Car sales

IBPS CLERK Mains Exam 2022 · 2022 · Startup Ecosystem · Current Affairs

264. **What does 'S' represent in 'ESG' with respect to corporate companies?**

**Answer:** -Environmental, Social, and Governance

IBPS CLERK Mains Exam 2022 · 2022 · Corporate Governance · Static Banking & Finance

265. **Identify the bank that raised Rs 3,595 crore (in Nov'21) through Infrastructure Bonds. -ICICI Bank**

**Answer:** Not provided in source

IBPS CLERK Mains Exam 2022 · 2022 · Banking Bonds · Current Affairs

266. **Which is the 1st Small Finance Bank (SFB) to launch a 'QR (Quick Response) Code Sound Box' for digital payment alerts?**

**Answer:** -AU SFB

IBPS CLERK Mains Exam 2022 · 2022 · Small Finance Banks · Current Affairs

267. **Which of the following is the 12th Mahratna Company?**

**Answer:** REC Ltd

IBPS PO Mains Exam 2022 · 2022 · Corporate Updates · Current Affairs

268. **Sprite, has achieved a valuation of USD 1 billion, is the brand of which company?**

**Answer:** Coca-Cola

IBPS PO Mains Exam 2022 · 2022 · Corporate Valuation · Current Affairs

269. **Which company has launched India's first Auto Index Fund?**

**Answer:** ICICI Prudential Mutual Fund

IBPS PO Mains Exam 2022 · 2022 · Mutual Funds · Current Affairs

270. **Asset Reconstruction Company (ARC) with a minimum net owned fund (NOF) of \_\_\_\_\_\_\_\_\_\_ to undertake Resolution Applicant (RA) under Insolvency and Bankruptcy Code, 2016 (IBC).-1000 crore**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · ARC Guidelines · Static Banking & Finance

271. **Which is the first bank in India to issue an Electronic Bank Guarantee (e-BG) in partnership with National E-Governance Services Limited (NeSL)?**

**Answer:** HDFC Bank

IBPS PO Mains Exam 2022 · 2022 · Digital Banking · Current Affairs

272. **What is the Service Charge (GST) levied to non chest bank branches per 100 pieces?**

**Answer:** Rs 8 per Packet

IBPS PO Mains Exam 2022 · 2022 · Currency Operations · Static Banking & Finance

273. **CCI imposed Rs 392 crore penalty on Which of the following companies?**

**Answer:** MakeMyTrip, Goibibo & OYO

IBPS PO Mains Exam 2022 · 2022 · Regulatory Penalties · Current Affairs

274. **Which of the following can't open a Saving Account with Scheduled Commercial Banks (SCB)?**

**Answer:** (Options: Municipal Corporation, Any Political Parties, Panchayat Samiti, APMC and KVIB)

IBPS PO Mains Exam 2022 · 2022 · Bank Account Rules · Static Banking & Finance

275. **Statement Type Question based on SEBI's framework for Social Stock Exchanges.**

**Answer:** i. SSE will be a separate segment from existing stock exchanges.

IBPS PO Mains Exam 2022 · 2022 · SEBI Framework · Current Affairs

276. **The SEBI permitted Real Estate Investment Trust (REIT) & Infrastructure Investment Trust (InvIT) to issue Commercial Papers (CPs), which have net worth of at least\_\_\_\_\_\_\_\_\_.- Rs 100 crore**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · Investment Trusts · Current Affairs

277. **The Russian bank Gazprombank has opened a Special Vostro Account with Which India bank?**

**Answer:** UCO Bank

IBPS PO Mains Exam 2022 · 2022 · Vostro Accounts · Current Affairs

278. **Indian Banks' Association (IBA) complained to the RBI on lack of which material for ATM cards?**

**Answer:** Semiconductor chips for Debit card

IBPS PO Mains Exam 2022 · 2022 · Operational Challenges · Current Affairs

279. **In December 2021, SEBI issued new rules as per which Companies listed under NSE Prime need to have at least \_\_\_\_ public shareholding against the previous 25%.**

**Answer:** 40%

IBPS PO Mains Exam 2022 · 2022 · SEBI Regulations · Current Affairs

280. **Which method of Auctioning was preferred by SBI & Union Bank for NPA auctioning of KSK Mahanadi Power loans?**

**Answer:** Swiss Challenge

IBPS PO Mains Exam 2022 · 2022 · Loan Recovery Methods · Static Banking & Finance

281. **As per the new SEBI guidelines on Book-built issues opening in IPO, what portion of the Non-** **Institutional Investors (NII) will be reserved for applicants with application size of more than Rs 10 lakh rupees.**

**Answer:** 1/3rd

IBPS PO Mains Exam 2022 · 2022 · IPO Guidelines · Current Affairs

282. **Name the Bank that launched 'Namaste UK' account to Indian Professionals on long term visas to Britain providing banking services in the UK before they leave India. -SBI**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · Banking Products · Current Affairs

283. **Name the Bank that recently became the 2nd largest Merchant Acquiring Bank by installing over 2 lakh PoS Machines in 2021. -Axis Bank**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · POS Infrastructure · Current Affairs

284. **Who Chaired RBI's Expert Committee to Review Governance of Boards in India?**

**Answer:** -PJ Nayak

IBPS PO Mains Exam 2022 · 2022 · RBI Committees · Static Banking & Finance

285. **\_\_\_\_\_\_ is India's first credit rating agency, incorporated in 1987. -CRISIL**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · Credit Rating Agencies · Static Banking & Finance

286. **Name the Organisation that partnered to introduce a tokenization facility for Rupay card holders. -NPCI**

**Answer:** Not provided in source

IBPS PO Mains Exam 2022 · 2022 · Digital Payment Systems · Current Affairs

287. **Which bank recently became the 1st Indian bank to go live on UPI for Cross Border Payments/** **NRI Remittances?**

**Answer:** -IndusInd Bank

IBPS PO Mains Exam 2022 · 2022 · UPI Services · Current Affairs

288. **In December 2021, SBI acquired a minority stake in JSW Cement for Rs 100 crore through CCPS. What does CCPS stand for?**

**Answer:** -Compulsorily Convertible Preference Shares (CCPS)

IBPS PO Mains Exam 2022 · 2022 · Financial Instruments · Static Banking & Finance

289. **Affairscloud Excluded News**

**Answer:** 1 (Q27)

IBPS RRB CLERK Mains Exam 2022 · 2022 · General Knowledge · Static Banking & Finance

290. **Cyrus S. Poonawalla is the current Chairman and Managing Director of which company?**

**Answer:** Serum Institute of India(SII)

IBPS RRB CLERK Mains Exam 2022 · 2022 · Corporate Leadership · Current Affairs

291. **Steve Jobs & \_\_\_\_\_\_\_\_are the founders of Apple company. Who is the current Chief Executive Officer (CEO) of Organisation?**

**Answer:** Steve Wozniak

IBPS RRB CLERK Mains Exam 2022 · 2022 · Corporate Knowledge · Static Banking & Finance

292. **Money Generator from Illegal activity and injected into the formal financial system called \_\_\_\_\_\_\_-Money laundering**

**Answer:** Not provided in source

IBPS RRB CLERK Mains Exam 2022 · 2022 · Anti-Money Laundering · Static Banking & Finance

293. **What is the Full Form of TSX?**

**Answer:** Toronto Stock Exchange.

IBPS RRB CLERK Mains Exam 2022 · 2022 · Stock Exchanges · Static Banking & Finance

294. **Question about Officially Valid Documents of Know Your Customer (KYC)?**

**Answer:** Not provided in source

IBPS RRB CLERK Mains Exam 2022 · 2022 · KYC Documentation · Static Banking & Finance

295. **What is the abbreviation of ICCW?**

**Answer:** Interoperable Card-less Cash Withdrawal (ICCW)

IBPS RRB PO Mains Exam 2022 · 2022 · Digital Banking Terms · Static Banking & Finance

296. **What is the other name of NARCL?**

**Answer:** Bad Bank

IBPS RRB PO Mains Exam 2022 · 2022 · Bad Bank Terminology · Static Banking & Finance

297. **Which of the following companies won the 5g spectrum auction?**

**Answer:** Not provided in source

IBPS RRB PO Mains Exam 2022 · 2022 · Spectrum Auction · Current Affairs

298. **National Bank for Agriculture and Rural Development (NABARD) Portal-related question?**

**Answer:** ENSURE

IBPS RRB PO Mains Exam 2022 · 2022 · NABARD Portals · Current Affairs

299. **The Systematic Withdrawal Plan is related to \_\_\_\_\_.**

**Answer:** Mutual Fund

RBI Assistant Mains Exam 2022 · 2022 · Mutual Fund Investment · Static Banking & Finance

300. **Name the oldest insurance company in India.**

**Answer:** Oriental Life Insurance Company

RBI Assistant Mains Exam 2022 · 2022 · Insurance History · Static Banking & Finance

301. **The World Bank launched (in March'22) the world's first wildlife conservation bond (WCB) to conserve the endangered black rhino species in which country?**

**Answer:** South Africa

RBI Assistant Mains Exam 2022 · 2022 · World Bank Bond · Current Affairs

302. **In the Public Provident Fund (PPF), when one can withdraw (partial) their money in \_\_\_\_ years.**

**Answer:** 6 years

RBI Assistant Mains Exam 2022 · 2022 · PPF Withdrawal Rules · Static Banking & Finance

303. **The Stock Holding Corporation of India Limited (SHCIL) is under which organisation?**

**Answer:** -Industrial Finance Corporation of India

RBI Assistant Mains Exam 2022 · 2022 · Financial Institution Ownership · Static Banking & Finance

304. **The Term 'TREDS' related to\_\_\_\_\_. -MSME**

**Answer:** Not provided in source

RBI Assistant Mains Exam 2022 · 2022 · MSME Trade Platform · Static Banking & Finance

305. **As per the 7th Tranche of Sovereign Gold Bond (SGB) Scheme in Nov'21, How much discount was given pre gram on the nominal value to those investors who are applying in Digital mode?**

**Answer:** -Rs 50 per gram

RBI Assistant Mains Exam 2022 · 2022 · Sovereign Gold Bond · Current Affairs

306. **What is the Full form of PRAN, that was launched by the Pension Fund Regulatory & Development Authority?**

**Answer:** Permanent Retirement Account Number

RBI Assistant Mains Exam 2022 · 2022 · PFRDA Pension Terms · Static Banking & Finance

307. **In March 2022, Vodafone Idea Board Approved the Raising Funds up to \_\_\_\_\_ crore from promoters and promoter group?**

**Answer:** 4,500 crore

RBI Assistant Mains Exam 2022 · 2022 · Corporate Fund Raising · Current Affairs

308. **How many Public Sector Bank branches are there in India (as of Jan'22)?**

**Answer:** 85,166

SBI PO Mains Exam 2022 · 2022 · PSB Branch Count · Current Static GK

309. **Which of the following banks has merged with Bank of Baroda in 2019?**

**Answer:** -Vijaya Bank

SBI PO Mains Exam 2022 · 2022 · Bank Mergers · Static Banking & Finance

310. **What is the total stake held by State Bank of India (SBI) in Jio Payment Bank?**

**Answer:** -30%

SBI PO Mains Exam 2022 · 2022 · Bank Stake Holding · Current Affairs

311. **What is the FDI limit in India in the Defence Sector (as of Jan'22)?**

**Answer:** 74%

SBI PO Mains Exam 2022 · 2022 · FDI Defence Limit · Static Banking & Finance

**2021 Examinations**

312. **General Awareness Questions: 50 Collected**

**Answer:** 40 Covered - Level: Easy

IBPS Clerk Mains Exam · 2021 · Exam Overview · Current Affairs

313. **Quiz - https://affairscloud.com/current-affairs-quiz-29-october-2020/**

**Answer:** Q4

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

314. **Which organization forms policies & regulatory framework for Mutual funds?**

**Answer:** SEBI

IBPS Clerk Mains Exam · 2021 · Regulatory Bodies · Static Banking & Finance

315. **What is the maximum validity period of a Demand draft?**

**Answer:** 3 months

IBPS Clerk Mains Exam · 2021 · Financial Instruments · Static Banking & Finance

316. **Quiz - https://affairscloud.com/current-affairs-quiz-5-february-2021/**

**Answer:** Q1

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

317. **Content - https://affairscloud.com/current-affairs-today-march-22-2018/?**

**Answer:** amp

IBPS Clerk Mains Exam · 2021 · Content Reference · Current Affairs

318. **Quiz - https://affairscloud.com/current-affairs-quiz-march-22-2018/**

**Answer:** Q8

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

319. **Which Bank recently (in Dec'20) opened its representative office in Nepal?**

**Answer:** ICICI

IBPS Clerk Mains Exam · 2021 · Bank Expansion · Current Affairs

320. **Electoral Bond that are issued by State Bank of India are Validity for \_\_\_\_\_\_ 15 days**

**Answer:** Quiz - https://affairscloud.com/current-affairs-quiz-1-2-january-2021/ - Q7

IBPS Clerk Mains Exam · 2021 · Electoral Bonds · Static Banking & Finance

321. **What percentage of the Total Shares in NABARD is held by the Government of India?**

**Answer:** GOI 100% share

IBPS Clerk Mains Exam · 2021 · NABARD Structure · Static Banking & Finance

322. **Quiz - https://affairscloud.com/current-affairs-quiz-23-december-2020/**

**Answer:** Q17

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

323. **Quiz - Feb 10 Quiz**

**Answer:** Q28

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

324. **Quiz - https://affairscloud.com/current-affairs-quiz-29-september-2020/Static**

**Answer:** Q3

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

325. **Quiz - https://affairscloud.com/current-affairs-quiz-15-16-january-2021/**

**Answer:** Q8

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

326. **Quiz - https://affairscloud.com/current-affairs-quiz-20-21-december-2020/**

**Answer:** Q25

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

327. **Quiz - Feb 9 Quiz**

**Answer:** Q9

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

328. **Quiz - https://affairscloud.com/current-affairs-quiz-18-19-october-2020/**

**Answer:** Q7

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

329. **Quiz - https://affairscloud.com/current-affairs-quiz-11-february-2021/**

**Answer:** Q4

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

330. **Which organization was banned by SEBI for insider trading?**

**Answer:** Future group

IBPS Clerk Mains Exam · 2021 · Regulatory Action · Current Affairs

331. **Quiz - https://affairscloud.com/current-affairs-quiz-4-february-2021/**

**Answer:** Q1

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

332. **Which country introduced a Remittance Facility Scheme enabling remittance transfer upto Rs. 50,000?**

**Answer:** Nepal

IBPS Clerk Mains Exam · 2021 · Remittance Facilities · Current Affairs

333. **Quiz - https://affairscloud.com/current-affairs-quiz-29-december-2020/**

**Answer:** Q8

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

334. **Quiz - CA Quiz Feb 2**

**Answer:** Q10

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

335. **Which payment service provider company recently closed its operation in India?**

**Answer:** PayPal

IBPS Clerk Mains Exam · 2021 · Fintech Operations · Current Affairs

336. **Quiz - https://affairscloud.com/current-affairs-quiz-5-september-2020/**

**Answer:** Q4

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

337. **Nikkei 225 or Nikkei Stock average is the Stock Market Index of \_\_\_\_\_\_\_\_.**

**Answer:** JAPAN

IBPS Clerk Mains Exam · 2021 · Global Stock Markets · Static Banking & Finance

338. **Quiz - CA Quiz Jan 3&4**

**Answer:** Q2

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

339. **One Question was asked from remittance Transfer?**

**Answer:** Content - https://affairscloud.com/payment-systems-neft-rtgs/

IBPS Clerk Mains Exam · 2021 · Payment Systems · Static Banking & Finance

340. **How many regional offices of Banking Ombudsman are there in India?**

**Answer:** 22

IBPS Clerk Mains Exam · 2021 · Ombudsman Scheme · Static Banking & Finance

341. **Which is the specialized financial institution that buys bad assets (NPAs) from banks?**

**Answer:** Asset reconstruction company

IBPS Clerk Mains Exam · 2021 · NPAs and ARCs · Static Banking & Finance

342. **Which is the New Health Insurance Policy introduced by IRDAI, covering hospitalization related to Vector Borne Diseases?**

**Answer:** Mashak rakshak

IBPS Clerk Mains Exam · 2021 · Insurance Policies · Current Affairs

343. **Quiz - CA Quiz Feb 5**

**Answer:** Q8

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

344. **Quiz - https://affairscloud.com/current-affairs-quiz-17-december-2020/**

**Answer:** Q1

IBPS Clerk Mains Exam · 2021 · Quiz Reference · Current Affairs

345. **Which Bank has launched 'Atmanirbhar Women Scheme'?**

**Answer:** Bank of Baroda (BoB)

IBPS PO Mains Exam · 2021 · Banking Product Launch · Current Affairs

346. **Which bank launched imobile pay app?**

**Answer:** ICICI Bank

IBPS PO Mains Exam · 2021 · Digital Payment App · Current Affairs

347. **Which bank launched "FX 4U" for Forex Remittance through Internet Banking?**

**Answer:** Canara Bank

IBPS PO Mains Exam · 2021 · Banking Service Launch · Current Affairs

348. **What is the Neo Bank?**

**Answer:** a bank which is 100% digital.

IBPS PO Mains Exam · 2021 · Banking Definitions · Static Banking & Finance

349. **What is the name of the App launched by India Post Payments Bank for UPI payments?**

**Answer:** DakPay

IBPS PO Mains Exam · 2021 · Digital Payment App · Current Affairs

350. **Which organisation has launched 'Payout Links', a new initiative, for businesses?**

**Answer:** Paytm

IBPS PO Mains Exam · 2021 · Fintech Initiatives · Current Affairs

351. **Which bank launched a signature visa credit card for high net worth individuals who are maintaining an average quarterly balance of rs 10 lakhs and above?**

**Answer:** Bank of India

IBPS PO Mains Exam · 2021 · Credit Card Launch · Current Affairs

352. **NBFC is registered under which act?**

**Answer:** Companies Act 1956

IBPS PO Mains Exam · 2021 · Regulatory Acts · Static Banking & Finance

353. **1st Urban Co-operative Bank has transited to Small finance bank?**

**Answer:** Shivalik Mercantile Co-operative Bank (SMCB) Ltd

IBPS PO Mains Exam · 2021 · Banking Restructuring · Current Affairs

354. **What is the unsecured loan amount given by Public Sector Banks to individuals for COVID-19 treatment?**

**Answer:** Rs 5 lakhs

IBPS RRB Clerk Mains Exam · 2021 · COVID-19 Loan Schemes · Current Affairs

355. **What is the current Interest rate under the National Savings Certificates (NSC) scheme?**

**Answer:** 6.8%

IBPS RRB Clerk Mains Exam · 2021 · Small Savings Schemes · Static Banking & Finance

356. **The Chartered Accountants Act was enacted in which year?**

**Answer:** 1949

IBPS RRB Clerk Mains Exam · 2021 · Statutory Acts · Static Banking & Finance

357. **What percent of the total Project Cost was given as Loan to the Agriculture Sector by NABARD under its RIDF in 2020?**

**Answer:** Not provided in source

IBPS RRB Clerk Mains Exam · 2021 · NABARD RIDF Loans · Static Banking & Finance

358. **What is the minimum investment limit set by the RBI on 'Sovereign Gold Bonds'?**

**Answer:** 1 gram

IBPS RRB Clerk Mains Exam · 2021 · Sovereign Gold Bonds · Static Banking & Finance

359. **What is the minimum Capital Adequacy Ratio (CAR) that needs to be maintained to retain Small Finance Bank (SFB) Status?**

**Answer:** 15%

IBPS RRB Clerk Mains Exam · 2021 · Small Finance Banks · Static Banking & Finance

360. **Which of the following is covered under the Ombudsman Scheme:**

**Answer:** i.Banking Ombudsman

IBPS RRB Clerk Mains Exam · 2021 · Ombudsman Scheme · Static Banking & Finance

361. **What is the minimum net capital required for setting up a 'New Umbrella Entity' (NUE) in India?**

**Answer:** Minimum paid-up capital - Rs. 500 crore & Minimum net worth - Rs. 300 crore

IBPS RRB Clerk Mains Exam · 2021 · New Umbrella Entity · Static Banking & Finance

362. **Kisan credit card's credit limit is valid upto?**

**Answer:** 5 years

IBPS RRB Clerk Mains Exam · 2021 · Kisan Credit Card · Static Banking & Finance

363. **What is the Maturity Benefit or Survival benefit provided under "Pradhan Mantri Jeevan Jyoti Bima Yojana(PMJJBY)"?**

**Answer:** No benefits

IBPS RRB Clerk Mains Exam · 2021 · PMJJBY Insurance Terms · Static Banking & Finance

364. **The National Asset Reconstruction Company Ltd (NARCL) that was established by the Central Govt. is set to deal with \_\_\_\_\_\_\_\_\_.**

**Answer:** Bad Loan (NPA)

IBPS RRB Clerk Mains Exam · 2021 · Bad Bank NARCL · Current Affairs

365. **Technology used in paywave or "Tap and Go "service?**

**Answer:** Near field Communication(NFC)

IBPS RRB Clerk Mains Exam · 2021 · NFC technology usage · Static Banking & Finance

366. **Payment banks can hold the maximum deposit limit from each customer?**

**Answer:** 1 lakh rupees

IBPS RRB Clerk Mains Exam · 2021 · Payment bank limits · Static Banking & Finance

367. **Substandard assets are those which should not be extended by?**

**Answer:** 12 months

IBPS RRB Clerk Mains Exam · 2021 · Substandard assets duration · Static Banking & Finance

368. **The Annual minimum amount in PPF should be?**

**Answer:** 500 Rupees

IBPS RRB Clerk Mains Exam · 2021 · PPF minimum deposit · Static Banking & Finance

369. **Kisan credit card provides which type of loan?**

**Answer:** Short term loan

IBPS RRB Clerk Mains Exam · 2021 · KCC loan nature · Static Banking & Finance

370. **What is the Maximum denomination of Currency Notes that can be printed in India?**

**Answer:** 10000 rupees

IBPS RRB Clerk Mains Exam · 2021 · Currency denomination limits · Static Banking & Finance

371. **FCCB full form?**

**Answer:** Foreign Currency convertible Bond

IBPS RRB Clerk Mains Exam · 2021 · FCCB full form · Static Banking & Finance

372. **Which company is part of the Hinduja group?**

**Answer:** Ashok Leyland

IBPS RRB Clerk Mains Exam · 2021 · Hinduja group entities · Current Affairs

373. **Cross cheque is payable by whom?**

**Answer:** Darwee

IBPS RRB Clerk Mains Exam · 2021 · Cross cheque payee · Static Banking & Finance

374. **Electronic holding of Shares replaced in paper securities called?**

**Answer:** Dematerialisation

IBPS RRB Clerk Mains Exam · 2021 · Dematerialisation definition · Static Banking & Finance

375. **What was the net profit gained by Public Sector Banks (PSB) in FY21?**

**Answer:** Rs 31,817 crore

IBPS RRB PO Mains Exam · 2021 · Public Sector Bank Profits · Current Affairs

376. **The condition when cash is not available in an ATM is called as \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_.**

**Answer:** Cash-Out

IBPS RRB PO Mains Exam · 2021 · ATM Banking terminology · Static Banking & Finance

377. **Which organisation cleared the 'Kalrock-Jalan plan' to revive Jet Airways?**

**Answer:** National Company Law Tribunal (NCLT)

IBPS RRB PO Mains Exam · 2021 · Corporate insolvency resolution · Current Affairs

378. **Which type of code is used in Cheque?**

**Answer:** MICR (Magnetic Ink Character Recognition technology)

IBPS RRB PO Mains Exam · 2021 · Cheque security technology · Static Banking & Finance

379. **Which bank launched "Salute Doctors" - a customised digital banking solution for doctors?**

**Answer:** ICICI Bank

IBPS RRB PO Mains Exam · 2021 · Digital banking products · Current Affairs

380. **When was the Insolvency and Bankruptcy Code (IBBC) launched?**

**Answer:** 2016

IBPS RRB PO Mains Exam · 2021 · IBC legal framework · Static Banking & Finance

381. **\_\_\_\_\_\_\_\_\_\_ refers to the period of time during which one does not have to pay an EMI on the loan taken.**

**Answer:** Moratorium

IBPS RRB PO Mains Exam · 2021 · Loan repayment terms · Static Banking & Finance

382. **Currently, How many Small Finance Banks (SFB) are under operation in India?**

**Answer:** 11

IBPS RRB PO Mains Exam · 2021 · Small Finance Banks · Static Banking & Finance

383. **Who headed the committee to evolve an improved procedure for conducting transactions in Public Sector Bonds (PSU Bonds) and units of mutual funds that was framed in 1992?**

**Answer:** Janakiraman Committee

IBPS RRB PO Mains Exam · 2021 · Financial sector committees · Static Banking & Finance

384. **General Awareness Questions: 35 Collected**

**Answer:** 32 Covered - Level: Hard

IBPS RRB PO Mains Exam · 2021 · Exam Pattern Analysis · Current Affairs

385. **Which public sector bank has been merged with Allahabad Bank?**

**Answer:** Indian Bank

IBPS RRB PO Mains Exam · 2021 · Bank Mergers · Current Affairs

386. **Which is India's first small finance bank?**

**Answer:** -Capital Small Finance Bank

IBPS RRB PO Mains Exam · 2021 · First SFB in India · Static Banking & Finance

387. **Central Vigilance Commission sets up Advisory Board for Banking Frauds (ABBF) headed by T M Bhasin to examine bank fraud above \_\_\_\_\_\_\_\_\_\_\_\_\_\_ crore?**

**Answer:** 50 crore

IBPS RRB PO Mains Exam · 2021 · Banking Fraud Regulation · Current Affairs

388. **Identify the bank that launched**

**Answer:** 'Merchant Stack', a digital banking service for entrepreneurs. ICICI Bank

SBI Clerk Mains Exam · Shift 1 · 2021 · Digital Banking Services · Current Affairs

389. **Companies operating in India should spend at least 2% of their average net profits in the last \_\_\_ years.**

**Answer:** 3 years

SBI Clerk Mains Exam · Shift 1 · 2021 · CSR Regulations · Static Banking & Finance

390. **The Deposit Insurance and Credit Guarantee Corporation (DICGC) allowed the customers of failed/stressed banks to withdraw upto Rs 5 lakhs of their deposit under the moratorium period, this amount equals to \_\_\_\_\_ of the total deposits held with banks.**

**Answer:** 50.9%

SBI Clerk Mains Exam · Shift 1 · 2021 · Deposit Insurance · Static Banking & Finance

391. **Which state has received the highest RIDF fund from NABARD?**

**Answer:** Odisha

SBI Clerk Mains Exam · Shift 1 · 2021 · NABARD Fund Allocation · Current Affairs

392. **Name the organization that is responsible for implementing interest subvention schemes for the MSME sector?**

**Answer:** SIDBI

SBI Clerk Mains Exam · Shift 1 · 2021 · MSME Support Agencies · Static Banking & Finance

393. **Which of the following is NOT a FMCG (Fast Moving Consumer Goods) Company?**

**Answer:** Zomato

SBI Clerk Mains Exam · Shift 1 · 2021 · Corporate Sector Knowledge · Static Banking & Finance

394. **5 PSB merged with?**

**Answer:** 13

SBI Clerk Mains Exam · Shift 1 · 2021 · Bank Mergers · Static Banking & Finance

395. **Which of the following is a Pension Fund (PF) offered by the Government?**

**Answer:** All Three (General PF, Public PF, Employee PF)

SBI Clerk Mains Exam · Shift 1 · 2021 · Pension Schemes · Static Banking & Finance

396. **Which of the following insurance companies is NOT owned by the Government?**

**Answer:** Navi General Insurance

SBI Clerk Mains Exam · Shift 1 · 2021 · Insurance Sector · Static Banking & Finance

397. **Which of the following Act defines the term 'Shares'?**

**Answer:** Companies Act, 2013

SBI Clerk Mains Exam · Shift 1 · 2021 · Corporate Law · Static Banking & Finance

398. **Central Government revised the MSME guidelines to include Wholesale & Retail trades, which will be now considered for \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ Priority Sector Lending (PSL)**

**Answer:** Not provided in source

SBI Clerk Mains Exam · Shift 1 · 2021 · Priority Sector Lending · Static Banking & Finance

399. **What is the Full form of 'LLP'?**

**Answer:** Limited Liability Partnership

SBI Clerk Mains Exam · Shift 2 · 2021 · Business Entities · Static Banking & Finance

400. **Which of the following points is wrong with respect to "e-RUPI"?**

**Answer:** I. e-RUPI is a contactless digital payment voucher developed by RBI

SBI Clerk Mains Exam · Shift 2 · 2021 · Digital Payment Systems · Current Affairs

401. **Which of the following is not a Public Sector Bank (PSB)?**

**Answer:** IndusInd Bank

SBI Clerk Mains Exam · Shift 2 · 2021 · Public Sector Banks · Static Banking & Finance

402. **Which of the following Companies is not listed in the Stock Exchange?**

**Answer:** LIC

SBI Clerk Mains Exam · Shift 2 · 2021 · Stock Market Listings · Static Banking & Finance

403. **Which company issued the highest number of cards as of November 2020?**

**Answer:** Rupay

SBI Clerk Mains Exam · Shift 2 · 2021 · Card Networks · Static Banking & Finance

404. **In 2006, Muhammad Yunus and Grameen Bank jointly received Nobel Peace Prize for their efforts on Poverty alleviation through \_\_\_\_\_\_\_\_\_ initiative.**

**Answer:** Micro-credit

SBI Clerk Mains Exam · Shift 2 · 2021 · Microfinance History · Static Banking & Finance

405. **What is the maximum FDI allowed in the Oil & Refinery sector?**

**Answer:** 49%

SBI Clerk Mains Exam · Shift 2 · 2021 · FDI Limits · Static Banking & Finance

406. **When did India's 1st IFSC Unit become Operational?**

**Answer:** 2015

SBI Clerk Mains Exam · Shift 2 · 2021 · IFSC Establishment · Static Banking & Finance

407. **Identify the organization that launched" Savdhan Rahein, Safe Rahein"**

**Answer:** a public awareness campaign on financial frauds. Bajaj Finserv

SBI Clerk Mains Exam · Shift 2 · 2021 · Financial Awareness Campaign · Current Affairs

408. **Which Insurance company won't give term insurance?**

**Answer:** Not provided in source

SBI Clerk Mains Exam · Shift 2 · 2021 · Insurance Products · Static Banking & Finance

409. **When was the General Insurance business in India Nationalized?**

**Answer:** 1972

SBI Clerk Mains Exam · Shift 2 · 2021 · Insurance History · Static Banking & Finance

410. **Startups with capital over USD 1 billion are called as \_\_\_\_\_\_\_\_\_\_\_.**

**Answer:** Unicorn

SBI Clerk Mains Exam · Shift 2 · 2021 · Startup Terminology · Static Banking & Finance

411. **In NOHFC , what does "O" stand for?**

**Answer:** Non-Operative Financial Holding company

SBI PO Mains Exam · 2021 · NOHFC Full Form · Static Banking & Finance

412. **What is the full form of QIP?**

**Answer:** Qualified Institutional Placement

SBI PO Mains Exam · 2021 · QIP Full Form · Static Banking & Finance

413. **What do H in GRIHA stand for?**

**Answer:** Habitat - Green Rating for Integrated Habitat Assessment(GRIHA)

SBI PO Mains Exam · 2021 · GRIHA Full Form · Static Banking & Finance

414. **Which company owned the Java bike in 2018?**

**Answer:** Mahindra

SBI PO Mains Exam · 2021 · Corporate Ownership · Current Affairs

415. **Name the Unified Payments Interface(UPI) Recurring Payment feature launched by National Payments Corporation of India(NPCI) ?**

**Answer:** UPI AutoPay

SBI PO Mains Exam · 2021 · NPCI UPI Products · Current Affairs

416. **Centralized KYC registry (CKYCR) will be effective from which Year?**

**Answer:** 1st April 2021

SBI PO Mains Exam · 2021 · KYC Registry · Current Affairs

417. **In Which Bank LIC has 51% stakes?**

**Answer:** IDBI Bank

SBI PO Mains Exam · 2021 · Bank Stakeholding · Current Affairs

418. **what is the overall industry limit of Foreign Investment Cap limit of Mutual Funds by SEBI**

**Answer:** 7 billion

SBI PO Mains Exam · 2021 · Mutual Funds SEBI · Current Affairs

419. **SBI raised how many million by 5.5 years OFFSHORE Bond at a coupon of 1.8?**

**Answer:** Not provided in source

SBI PO Mains Exam · 2021 · SBI Bond Issue · Current Affairs

**2020 Examinations**

420. **How much percentageDigital payments constitute out of total non-cash retail payments during the period October 2018 to September 2019?**

**Answer:** 96%

IBPS Clerk Mains Exam 2020 · 2020 · Digital payment share · Current Affairs

421. **Which bank will be the lead bank convenor in Jammu and Kashmir ?**

**Answer:** Jammu and Kashmir bank.

IBPS Clerk Mains Exam 2020 · 2020 · Lead bank convenor · Static Banking & Finance

422. **What is the fixed maturity series of Bharat bond ETF?**

**Answer:** 3yrs and 10yrs.

IBPS Clerk Mains Exam 2020 · 2020 · Bharat Bond ETF · Current Affairs

423. **What does M stand for in MANI app launched for the visually challenged people?**

**Answer:** Mobile Aided Note Identifier.

IBPS Clerk Mains Exam 2020 · 2020 · MANI app fullform · Current Affairs

424. **What does M stand for in MDR?**

**Answer:** Merchant Discount Rate.

IBPS Clerk Mains Exam 2020 · 2020 · MDR fullform · Static Banking & Finance

425. **What is the name given to a type of mutual fund or exchange-traded fund (ETF) that emphasizes current income, either on a monthly or quarterly basis, as opposed to capital gains or appreciation?**

**Answer:** Income fund (Static Banking Awareness)

IBPS Clerk Mains Exam 2020 · 2020 · Income fund definition · Static Banking & Finance

426. **Computer Knowledge4020**

**Answer:** Not provided in source

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Computer Awareness · Static Banking & Finance

427. **Financial Awareness4040**

**Answer:** Not provided in source

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Financial Awareness · Static Banking & Finance

428. **English or Hindi Language4040**

**Answer:** Not provided in source

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Language Proficiency · Static GK

429. **Quantitative Aptitude & DI4050**

**Answer:** Total200200

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Quantitative Aptitude · Static GK

430. **AffairsCloud Self Analysis**

**Answer:** Financial Awareness Section :

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Financial Literacy · Static Banking & Finance

431. **Current Banking/Financial Affairs242419**

**Answer:** Not provided in source

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Current Financial Affairs · Current Affairs

432. **Banking or Financial Static14124**

**Answer:** Total383623

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Banking Static GK · Static Banking & Finance

433. **Aapka Bank Aapke Dwar**

**Answer:** Banking or Financial Static

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Banking Initiatives · Covered

434. **Self Certified Syndicate Bank**

**Answer:** Banking or Financial Static

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Banking Terminology · Static Banking & Finance

435. **Quiz- https://affairscloud.com/banking-awareness-quiz-set-184/?**

**Answer:** amp

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · General Awareness · Current Affairs

436. **Ques 14: Negotiable instruments act**

**Answer:** Section 13

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Negotiable Instruments Act · Static Banking & Finance

437. **Hang Seng Index**

**Answer:** Banking or Financial Static

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Stock Market Indices · Static Banking & Finance

438. **February 4, 2020**

**Answer:** Current Banking/Financial Affairs

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Event Chronology · Current Affairs

439. **March 31, 2021**

**Answer:** Current Banking/Financial Affairs

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Financial Timelines · Current Affairs

440. **Funded Interest Term Loan**

**Answer:** News covered content missed

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Loan Products · Current Affairs

441. **Ques 37: Education under Priority Sector Lending (PSL): Rs. 10 lakh for studies in India and Rs. 20 lakh for studies abroad**

**Answer:** Banking or Financial Static

IBPS RRB Officer Scale II GBO Exam 2020 · 2020 · Priority Sector Lending · Static Banking & Finance

442. **What is the Net Profit of SBI in September 2020?**

**Answer:** Rs. 4,574.16 crore

RBI Assistant Mains 2020 · 2020 · Banking Results · Current Affairs

443. **Which is not a Foreign Bank?**

**Answer:** IDFC First

RBI Assistant Mains 2020 · 2020 · Bank Categorization · Static Banking & Finance

444. **What is Nominal Capital?**

**Answer:** Authorized capital

RBI Assistant Mains 2020 · 2020 · Capital Definitions · Static Banking & Finance

445. **What is the full form of DLT?**

**Answer:** Distributed Ledger Technology

RBI Assistant Mains 2020 · 2020 · Financial Technology · Static Banking & Finance

446. **A CD (Certificate of Deposit) can be issued for a minimum investment amount of?**

**Answer:** 1 Lakh

RBI Assistant Mains 2020 · 2020 · Money Market Instruments · Static Banking & Finance

447. **Finance Minister Nirmala Sitharaman launched eBkray, an online auction platform to increase transparency in auctioning of?**

**Answer:** Banking Assets

RBI Assistant Mains 2020 · 2020 · Banking Platforms · Current Affairs

448. **What is the permissible amount of gold that can be held by entities Under the Sovereign Gold Bond Scheme?**

**Answer:** 20kg

RBI Assistant Mains 2020 · 2020 · Investment Schemes · Static Banking & Finance

449. **Which Country Sovereign Wealth Fund (SWF) has become the first foreign SWF that has been notified and granted 100% income-tax exemption for the long-term investments to be made in the specified priority sectors in India?**

**Answer:** Abu Dhabi's

RBI Assistant Mains 2020 · 2020 · Sovereign Wealth Funds · Current Affairs

450. **State Bank of India's SBICAP unit would set up a Special Purpose Vehicle (SPV) to assist?**

**Answer:** NBFCs and HFCs

RBI Assistant Mains 2020 · 2020 · NBFC Financing · Current Affairs

451. **RBI mandated two interoperable QR codes one is UPI QR, What is the other code?**

**Answer:** Bharat QR

RBI Assistant Mains 2020 · 2020 · Digital Payments · Current Affairs

452. **SEBI enhanced the penalty of Rs 1 crore against 3 rating agencies ICRA, CARE and India Ratings & Research for their lapses in giving credit rating to non- convertible debentures to which company?**

**Answer:** IL&FS

RBI Assistant Mains 2020 · 2020 · Regulatory Actions · Current Affairs

453. **Which bank launched Shaurya KGC card?**

**Answer:** HDFC

SBI Clerk Mains 2020 · Shift 1 · 2020 · Bank Card Launch · Current Affairs

454. **Which bank launched ACE Credit Card in collaboration with Google Pay and Visa**

**Answer:** Axis

SBI Clerk Mains 2020 · Shift 1 · 2020 · Credit Card Partnership · Current Affairs

455. **Headquarters of the Federal Bank is located at ?**

**Answer:** Kerala

SBI Clerk Mains 2020 · Shift 1 · 2020 · Bank Headquarters · Static Banking & Finance

456. **What is the share of central government in Regional Rural Banks (RRB)**

**Answer:** 50%

SBI Clerk Mains 2020 · Shift 1 · 2020 · RRB Ownership Structure · Static Banking & Finance

457. **Titan Pay, India's 1st contactless payment watches launched by titan in association with?**

**Answer:** SBI

SBI Clerk Mains 2020 · Shift 1 · 2020 · Digital Payment Launch · Current Affairs

458. **What is the minimum paid up capital for retail banking under a new umbrella entity?**

**Answer:** 500Cr.

SBI Clerk Mains 2020 · Shift 1 · 2020 · Banking Capital Norms · Static Banking & Finance

459. **Which public sector bank has launched 'Insta Click Savings Account' uses a new form of digital KYC and Aadhaar-based OTP?**

**Answer:** Bank of Baroda

SBI Clerk Mains 2020 · Shift 1 · 2020 · Digital Savings Account · Current Affairs

460. **If the funds of firm is managed by SEBI then it is called as**

**Answer:** Asset Management Company (AMC)

SBI Clerk Mains 2020 · Shift 1 · 2020 · AMC SEBI Regulations · Static Banking & Finance

461. **Atal Pension Yojana is regulated by?**

**Answer:** PFRDA

SBI Clerk Mains 2020 · Shift 1 · 2020 · Pension Scheme Regulation · Static Banking & Finance

462. **Which bank has launched 'Home Utsav', a virtual property exhibition, for Delhi-NCR that digitally showcases real estate projects by renowned developers in and around the region**

**Answer:** ICICI

SBI Clerk Mains 2020 · Shift 1 · 2020 · Bank Virtual Exhibition · Current Affairs

463. **MUDRA is the subsidiary of which organization?**

**Answer:** SIDBI

SBI Clerk Mains 2020 · Shift 1 · 2020 · MUDRA Subsidiary Status · Static Banking & Finance

464. **According to recent amalgamation OBC is merged with?**

**Answer:** PNB

SBI Clerk Mains 2020 · Shift 1 · 2020 · Bank Amalgamation · Current Affairs

465. **Indian Postal Payments Bank (IPPB) is established in which year?**

**Answer:** 2018

SBI Clerk Mains 2020 · Shift 1 · 2020 · IPPB Establishment · Static Banking & Finance

466. **Which is the first ever network of white label ATM ?**

**Answer:** Tata Communications payments Limited - Indicash.

SBI Clerk Mains 2020 · Shift 1 · 2020 · White Label ATM · Static Banking & Finance

467. **Which organization launched the first of its kind offering, "Shagun**

**Answer:** Gift an Insurance", a unique gift of Personal Accident policy - SBI General Insurance.

SBI Clerk Mains 2020 · Shift 1 · 2020 · Insurance Product Launch · Current Affairs

468. **Which Bank has launched Insta Flexi Cash paperless overdraft facility for salary accounts?**

**Answer:** ICICI Bank

SBI Clerk Mains 2020 · Shift 1 · 2020 · Bank Loan Facility · Current Affairs

469. **What is the Stake of RIL (Reliance Industries Limited) in Jio Payments Bank- launched in association with SBI?**

**Answer:** 70%

SBI Clerk Mains 2020 · Shift 1 · 2020 · Payments Bank Stake · Static Banking & Finance

470. **Harley-Davidson has announced that it will be shutting down its plant from which state in India**

**Answer:** Haryana.

SBI Clerk Mains 2020 · Shift 1 · 2020 · Corporate Plant Closure · Current Affairs

471. **According to RBI's India annual report Bank frauds worth more than Rs 1.85 lakh crore were reported in the year ended June 2020, Which has the Highest Bank frauds in terms of value**

**Answer:** Bank Loans (Advance).

SBI Clerk Mains 2020 · Shift 1 · 2020 · Banking Fraud Report · Current Affairs

472. **The Reserve Bank of India (RBI) has asked banks to implement a system called Positive Pay, related to which?**

**Answer:** Cheque Truncation System

SBI Clerk Mains 2020 · Shift 2 · 2020 · Cheque System Security · Static Banking & Finance

473. **In 2017, how many bank associates amalgamated into sbi?**

**Answer:** 5

SBI Clerk Mains 2020 · Shift 2 · 2020 · Bank Mergers · Static Banking & Finance

474. **Where is the headquarters of jana small finance bank located?**

**Answer:** Bengaluru

SBI Clerk Mains 2020 · Shift 2 · 2020 · Bank Head Office · Static Banking & Finance

475. **Indian bank will be merged with Allahabad Bank under which schedule?**

**Answer:** Second Schedule

SBI Clerk Mains 2020 · Shift 2 · 2020 · Bank Mergers · Static Banking & Finance

476. **Central Registry of Securitisation Asset Reconstruction and Security Interest (CERSAI) operation under which provision?**

**Answer:** SARFAESI Act

SBI Clerk Mains 2020 · Shift 2 · 2020 · Financial Law · Static Banking & Finance

477. **FEMA (Foreign Exchange Management Act) was introduced in which year?**

**Answer:** 1999

SBI Clerk Mains 2020 · Shift 2 · 2020 · Financial Act · Static Banking & Finance

478. **Know Your Customer (KYC) / Anti-Money Laundering (AML) / CFT guidelines is to prevent Bank from being used,intentionally or unintentionally, by criminal elements for money laundering or terrorist financing activities. What does 'C' in CFT stands for?**

**Answer:** Combating

SBI Clerk Mains 2020 · Shift 2 · 2020 · KYC Guidelines · Static Banking & Finance

479. **Which of the following accounts have cheque facilities?**

**Answer:** i Recurring Account

SBI Clerk Mains 2020 · Shift 2 · 2020 · Banking Products · Static Banking & Finance

480. **iv Term and fixed Account**

**Answer:** Both 2 and 3

SBI Clerk Mains 2020 · Shift 2 · 2020 · Banking Products · Static Banking & Finance

481. **Which of the following is peer 2 peer business platform ?**

**Answer:** Mobikwik

SBI Clerk Mains 2020 · Shift 2 · 2020 · Digital Banking · Current Affairs

482. **What are the Three pillars of Basel**

**Answer:** II

SBI Clerk Mains 2020 · Shift 2 · 2020 · Basel Norms · Static Banking & Finance

483. **i.Pledge ii.Mortgage iii.Hypothecation iv Subvention v.Lien**

**Answer:** Subvention

SBI Clerk Mains 2020 · Shift 2 · 2020 · Financial Terminology · Static Banking & Finance

484. **Main Function of SEBI**

**Answer:** issuing securities, protecting investors and traders and a financial mediator - All

SBI Clerk Mains 2020 · Shift 2 · 2020 · Financial Regulators · Static Banking & Finance

**2019 Examinations**

485. **Which company Launches WhatsApp Platform For Mutual Funds?**

**Answer:** Motilal Oswal

CWC Junior Superintendent Mains Exam 2019 · 2019 · Digital Banking · Covered in AC

486. **The full form of "SDG"**

**Answer:** Sustainable Development Goals

CWC Junior Superintendent Mains Exam 2019 · 2019 · Financial Abbreviations · Covered in AC

487. **General Awareness Questions asked in EPFO Assistant Mains Exam**

**Answer:** November 7, 2019 Exam are listed below. If you have any more questions from the exam, then kindly share it in the comment section.

EPFO Assistant Mains Exam 2019 · 2019 · Exam Resources · Current Affairs

488. **The full form of SFIO?**

**Answer:** Serious Fraud Investigation Office(SFIO)

EPFO Assistant Mains Exam 2019 · 2019 · Banking Abbreviations · Static Banking & Finance

489. **The Self Help Groups (SHG) member of local women having a verified Jan Dhan account will get an overdraft facility of how many rupees?**

**Answer:** Rs. 5,000

EPFO Assistant Mains Exam 2019 · 2019 · Financial Inclusion · Current Affairs

490. **IRDAI has set up a nine-member working group for trade credit insurance policy headed by?**

**Answer:** Atul Sahai

EPFO Assistant Mains Exam 2019 · 2019 · Insurance Regulation · Current Affairs

491. **United Bank of India (UBI) and Oriental Bank of Commerce (OBC) with the merger of which bank?**

**Answer:** Punjab National Bank(PNB)

EPFO Assistant Mains Exam 2019 · 2019 · Bank Mergers · Current Affairs

492. **What is the full form of CDRP?**

**Answer:** Climate Disaster Recovery Process(CDRP)

EPFO Assistant Mains Exam 2019 · 2019 · Banking Abbreviations · Static Banking & Finance

493. **The small finance banks (SFB) need a minimum of how many crores as capital in on tap license regimes?**

**Answer:** Rs 200 crores

EPFO Assistant Mains Exam 2019 · 2019 · SFB Licensing · Static Banking & Finance

494. **What is the Abbreviation of 'S' in SFIO?**

**Answer:** Serious

EPFO SSA Mains Exam 2019 · 2019 · Financial Regulations · Static Banking & Finance

495. **The Central Vigilance Commission (CVC) has constituted Advisory Board for Banking Frauds (ABBF) headed by former Vigilance Commissioner \_\_\_ to examine bank fraud over Rs. 50 crores and recommend action?**

**Answer:** T M Bhasin

EPFO SSA Mains Exam 2019 · 2019 · Financial Regulations · Current Affairs

496. **After the mergers, the country will have how many public sector banks, still now?**

**Answer:** 12

EPFO SSA Mains Exam 2019 · 2019 · Bank Mergers · Current Affairs

497. **BHIM is a mobile payment App developed by which organization based on the Unified Payments Interface (UPI)?**

**Answer:** National Payments Corporation of India

EPFO SSA Mains Exam 2019 · 2019 · UPI & Digital Payments · Static Banking & Finance

498. **The corporate headquarters of SBI is located in**

**Answer:** Mumbai

ESIC UDC Mains Exam 2019 · 2019 · Bank Headquarters · Covered in AC

499. **Which of the following is the first company in India offering life insurance coverage, was established in Calcutta in 1818**

**Answer:** The Oriental Life Insurance Company.

ESIC UDC Mains Exam 2019 · 2019 · Insurance History · Covered in AC

500. **Which of the following state has the maximum number of Operational Special Economic Zones(SEZ)?**

**Answer:** Tamil Nadu

ESIC UDC Mains Exam 2019 · 2019 · Economic Infrastructure · Static Banking & Finance

501. **The amount payable to the policyholder from the life insurance company if he decides to exit the policy before maturity.**

**Answer:** Surrender Value

ESIC UDC Mains Exam 2019 · 2019 · Insurance Terminology · Static Banking & Finance

502. **In ULIP, L stands for**

**Answer:** Linked(Unit Linked Insurance Plans)

ESIC UDC Mains Exam 2019 · 2019 · Insurance Terminology · Static Banking & Finance

503. **Dena Bank and Vijaya Bank merged with which bank- Bank of Baroda**

**Answer:** Not provided in source

ESIC UDC Prelims Exam 2019 · Shift 1 · 2019 · Bank Merger Details · Covered in AC

504. **Total digits in Aadhaar**

**Answer:** 12

ESIC UDC Prelims Exam 2019 · Shift 2 · 2019 · Identification Document Facts · Covered in AC

505. **Chairman of SEBI**

**Answer:** Ajay Tyagi

ESIC UDC Prelims Exam 2019 · Shift 2 · 2019 · Regulatory Body Leadership · Covered in AC

506. **General Awareness and Insurance Awareness Questions asked in LIC ADO Mains**

**Answer:** August 11, 2019, Exam are listed below. If you have any more questions from the exam, then kindly share it in the comment section. General Awareness section is moderate to easy. It includes Current Affairs, Static GK, Banking Current Affairs and Static Banking Awareness/Financial Awareness. Most of the GA questions asked from the last six months(February to July). Insurance Awareness will be the deciding factor for all the aspirants to get the selection for the interview. The questions were quite difficult.

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Exam Pattern Analysis · Current Affairs

507. **Which of the following became the second-largest state-owned lender after merging Dena Bank and Vijaya Bank**

**Answer:** Bank of Baroda (BOB)

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Bank Mergers · Covered in AC

508. **IGMS stands for**

**Answer:** Integrated Grievance Management System

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Acronyms · Static Banking & Finance

509. **Who among the following is considered as the primary stakeholder in the insurance claim process?**

**Answer:** Customer

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Fundamentals · Static Banking & Finance

510. **TPA stands for**

**Answer:** Third-Party Administrator

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Acronyms · Static Banking & Finance

511. **NAV stands for**

**Answer:** Net Asset Value

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Acronyms · Static Banking & Finance

512. **FPR stands for**

**Answer:** First Premium Receipt

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Acronyms · Static Banking & Finance

513. **4P's of marketing**

**Answer:** Price, Product, Promotion, and Place.

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Marketing Concepts · Static Banking & Finance

514. **Origins of modern insurance business can be traced on**

**Answer:** Lloyds

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance History · Static Banking & Finance

515. **The Life Insurance Companies Act and the Provident Fund Act**

**Answer:** 1912

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Legislation · Static Banking & Finance

516. **Which among the following is not a pre-requisite for launching a complaint with the Ombudsman?**

**Answer:** A. The complaint must be by an individual on a "Personal Lines insurance. B. The complaint must be lodged within 1 year of the insurer rejecting the complaint. C. Complainant has to approach a consumer forum prior to the Ombudsman. D. The total relief sought must be within an amount of Rs.20 lakhs

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Ombudsman · Static Banking & Finance

517. **Who devised the concept of HLV?**

**Answer:** A. Dr. Martin Luther King B. Warren Buffet C. Prof. Hubener D. George Soros

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Principles · Static Banking & Finance

518. **Which of the below is the most appropriate explanation for the fact that young people are charged lesser life insurance premium as compared to old people?**

**Answer:** A. Young people are mostly dependant.B. Old people can afford to pay more. C. Mortality is related to age. D. Mortality is inversely related to age

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Principles · Static Banking & Finance

519. **Which among the following can be categorized under contingency products?**

**Answer:** A. Bank deposits B. Life insurance C. Shares. D. Bonds

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Principles · Static Banking & Finance

520. **Which among the following is an intangible product?**

**Answer:** A. Car B. House C. Life insurance D. Soap

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Principles · Static Banking & Finance

521. **Which of the below is an example of an endowment assurance plan?**

**Answer:** A. Mortgage Redemption Plan B. Credit Life Insurance Plan C. Money Back Plan D. Whole Life Plan

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Products · Static Banking & Finance

522. **The sum assured under the keyman insurance policy is generally linked to which of the following?**

**Answer:** A. Keyman income B. Business profitability C. Business history D. Inflation index

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Products · Static Banking & Finance

523. **Who bears the investment risk in case of ULIPs?**

**Answer:** A. Insurer B. Insured C. State D. IRDA

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Principles · Static Banking & Finance

524. **Which of the below is one of the ways of defining surplus?**

**Answer:** A. Excessive liabilities B. Excessive turnover C. Excess value of liabilities over assets D. Excess value of assets over liabilities

GA & Insurance Questions asked in LIC ADO Mains Exam · 2019 · Insurance Financials · Static Banking & Finance

525. **The committee head of the merger of the public sector banks**

**Answer:** Finance Minister Arun Jaitley

IBPS Clerk Mains Exam 2019 · 2019 · Committee & Commission · Covered in AC

526. **The minimum paid-up capital for small finance banks**

**Answer:** Rs. 100 crore

IBPS Clerk Mains Exam 2019 · 2019 · Small Finance Banks · Static Banking

527. **What is the minimum charge to file a case in a Lok Adalat?**

**Answer:** no court fee

IBPS Clerk Mains Exam 2019 · 2019 · Legal Framework · Static Banking & Finance

528. **Minimum SIP investment in Paytm Money app?**

**Answer:** Rs 100

IBPS Clerk Mains Exam 2019 · 2019 · Investment Products · Covered in AC

529. **The registry where wilful defaults, Pending files, are seen is**

**Answer:** Public Credit Registry

IBPS Clerk Mains Exam 2019 · 2019 · Credit Systems · Covered in AC

530. **Maximum deposits in Payments Bank**

**Answer:** Rs 1 lakh

IBPS Clerk Mains Exam 2019 · 2019 · Payments Bank · Static Banking

531. **Which Payments Bank introduced the cardless cash withdrawal at it's ATM?**

**Answer:** Airtel Payments Bank

IBPS Clerk Mains Exam 2019 · 2019 · Payments Bank · Covered in AC

532. **The validity of a cheque**

**Answer:** 3 months

IBPS Clerk Mains Exam 2019 · 2019 · Cheque Instruments · Static Banking

533. **The premium of auto insurance mandatory for all-vehicle owners**

**Answer:** Rs 750-Covered in AC.

IBPS Clerk Mains Exam 2019 · 2019 · Insurance Products · Current Affairs

534. **General Awareness(GA/GK) Questions asked in IBPS PO Main 2019 Exam**

**Answer:** November 30 are listed below. It includes Current Affairs, Current Banking Awareness, Static Banking Awareness, and Static GK. Most of the Current Affairs questions asked from September, October, and November. One question asked from July. If you have any more questions from the exam, then kindly share it in the comment section.

IBPS PO Main Exam 2019 · 2019 · Banking & Insurance

535. **Baroda FASTag is based on which technology?**

**Answer:** Radio Frequency Identification (RFID) technology

IBPS PO Main Exam 2019 · 2019 · Digital Payment Technology · Static Banking & Finance

536. **Automated Teller Machines (ATMs) set up, owned and operated by non-bank entities are called?**

**Answer:** "White Label ATMs" (WLAs)

IBPS PO Main Exam 2019 · 2019 · Types of ATMs · Static Banking & Finance

537. **Which bank has launched a new Fixed Deposit (FD) scheme - FD Health?**

**Answer:** ICICI Bank

IBPS PO Main Exam 2019 · 2019 · Banking Product Launch · Current Affairs

538. **SBI launched sbiINTOUCH Tap & Go Debit Card is based on which technology?**

**Answer:** NFC (Near Field Technology)

IBPS PO Main Exam 2019 · 2019 · Digital Payment Technology · Current Affairs

539. **Bharosa Saving Accounts is launched by which Payments Bank?**

**Answer:** Airtel Payments Bank

IBPS PO Main Exam 2019 · 2019 · Payments Bank Products · Current Affairs

540. **The CIBIL Score containing how many digits?**

**Answer:** Three (The CIBIL Score is a 3-digit number ranging from 300-900).

IBPS PO Main Exam 2019 · 2019 · Credit Scoring Systems · Static Banking & Finance

541. **Which resolution scheme was launched to solve the NPA problem through a market-led approach?**

**Answer:** Project Sashakt

IBPS PO Main Exam 2019 · 2019 · NPA Resolution · Current Affairs

542. **Allahabad bank partnered with with \_\_\_\_\_\_\_ for development of e-auction platform for sale of NPA through SARFAESI act?**

**Answer:** MSTC ltd.

IBPS PO Main Exam 2019 · 2019 · NPA Management · Current Affairs

543. **Nirmala Sitharaman said public sector banks will provide loans to retail, agriculture, and MSME loans and farmers under \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ category,vehicles ,housing loans and Mudra loans can also be availed in 400 districts**

**Answer:** RAM

IBPS PO Main Exam 2019 · 2019 · Banking Loan Schemes · Current Affairs

544. **General Awareness(GA/GK) Questions asked in IBPS RRB Clerk Mains 2019 Exam**

**Answer:** October 20 are listed below. It includes Current Affairs, Current Banking Awareness, Static Banking Awareness, and Static GK. Most of the Current Affairs questions asked from the last six months(April to September). If you have any more questions from the exam, then kindly share it in the comment section.

IBPS RRB Clerk Mains Exam 2019 · 2019 · Exam Pattern Analysis · Current Affairs

545. **General Awareness Questions asked in IBPS RRB Clerk Mains 2019 Exam**

**Answer:** October 19

IBPS RRB Clerk Mains Exam 2019 · 2019 · Exam Pattern Analysis · Current Affairs

546. **I in "CIC" stands for**

**Answer:** Investment, Core Investment Company

IBPS RRB Clerk Mains Exam 2019 · 2019 · Financial Abbreviations · Covered in AC

547. **The first Indian company to cross 1 trillion in market capitalization**

**Answer:** Reliance Industries Limited(RIL)

IBPS RRB PO Mains Exam 2019 · 2019 · Corporate Market Cap · Current Affairs

548. **A name or sign used on certain products which correspond to a specific geographical location or origin (e.g. a town, region, or country) is known as**

**Answer:** Geographical Indication (GI)

IBPS RRB PO Mains Exam 2019 · 2019 · GI Tag Definition · Static Banking & Finance

549. **Headquarters of the Fincare Small Finance Bank is located in**

**Answer:** Bengaluru

IDBI Assistant Manager Exam 2019 · 2019 · Small Finance Banks · Covered in AC

550. **Which is an investment fund that is characterized by diversification among two or more asset classes?**

**Answer:** Hybrid fund

IDBI Assistant Manager Exam 2019 · 2019 · Investment Funds · Static Banking & Finance

551. **The Chairman of the panel on digital payments**

**Answer:** Nandan Nilekani

IDBI Assistant Manager Exam 2019 · 2019 · Digital Payment Committees · Covered in AC

552. **In TPA, "A" stands for**

**Answer:** Third Party Administrator

IDBI Assistant Manager Exam 2019 · 2019 · Insurance Terminology · Covered in AC

553. **A type of long-term debt issued by a company that can be converted into stock after a specified period**

**Answer:** Convertible debentures

IDBI Assistant Manager Exam 2019 · 2019 · Financial Instruments · Covered in AC

554. **A specialized financial institution that buys the NPAs or bad assets from banks and financial institutions**

**Answer:** Asset Reconstruction Company(ARC)

IDBI Assistant Manager Exam 2019 · 2019 · NPA Management · Covered in AC

555. **(D) primary dealers provide a market for government securities and deals in govt. SecuritiesNeeraj gave Rahul a cheque of Rs. 10,000 but Rahul scored out the printed word 'Bearer'. Which of the following term describes this scenario?**

**Answer:** (A) Material alteration

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Cheque Instruments · Static Banking & Finance

556. **(D) proprietorshipWhich of the following is a financial service in UPI fund transfer?**

**Answer:** sending money using mobile no

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · UPI Services · Current Affairs

557. **The full form of NDTL**

**Answer:** Net Demand and Time Liabilities - Covered in AC

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Banking Terms · Covered in AC

558. **How many digits are there in Card Verification Value (CVV)?**

**Answer:** 3 digit

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Card Security · Static Banking & Finance

559. **Mobile Money Identifier (MMID) is a \_\_ digit number of a bank customer, issued by banks for effecting financial transactions through the user's mobile phone.**

**Answer:** Seven

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Mobile Banking · Covered in AC

560. **Name the bank that has 3 joint owners - Union Govt, State Govt, and Sponsor bank?**

**Answer:** Regional Rural Banks(Shares in the ratios as follows Central Government - 50%, State Government - 15% and Sponsor Banks - 35%)

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Regional Rural Banks · Covered in AC

561. **Which of the following banks has launched a unified integrated app called YONO (You Need Only One) that would offer all kinds of financial and lifestyle products?**

**Answer:** SBI

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Digital Banking App · Covered in AC

562. **Unified Payments Interface(UPI) was launched by?**

**Answer:** NPCI

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · UPI Payments · Covered in AC

563. **The full form of KYC?**

**Answer:** Know Your Customer

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · KYC Norms · Covered in AC

564. **The full form of MIBOR?**

**Answer:** Mumbai Interbank Offer Rate

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Money Market Rates · Covered in AC

565. **The full form of NEFT**

**Answer:** National Electronic Funds Transfer

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · NEFT System · Covered in AC

566. **Name the Act under which Private Banks in India have been opened**

**Answer:** Banking Regulation Act, 1949

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Banking Regulation · Static Banking & Finance

567. **Name the organization that regulates Digital Payments in India**

**Answer:** RBI

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Digital Payment Regulation · Static Banking & Finance

568. **How many grace days are allowed while calculating the due date of a bill?**

**Answer:** Three Days

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Negotiable Instruments · Static Banking & Finance

569. **Who cannot operate digital /net banking services?**

**Answer:** Children below 10 years (other options - persons having a saving account, corporates)

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Net Banking Eligibility · Static Banking & Finance

570. **Which of the following statements is true?**

**Answer:** \[Statement 1 - RBI was earlier known as the Imperial Bank of India. Statement 2 - SBI is India's largest bank and is listed in the Fortune Global 500 list.\] - Statement 2

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Banking History · Static Banking & Finance

571. **CRM - Full form**

**Answer:** Customer Relationship Management

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Management Abbreviations · Covered in AC

572. **As per the RBI, minor above what age can operate a bank account?**

**Answer:** 10 years

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Minors Account · Static Banking & Finance

573. **Retail Banking refers to the provision of banking products to**

**Answer:** individual customers

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Retail Banking Definition · Covered in AC

574. **A has to avail a loan against LIC policy with a paid-up value of 10 lakh. He has to \_\_ the policy?**

**Answer:** pledge the policy

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Loan Against Policy · Covered in AC

575. **The full form of ISIN?**

**Answer:** International Securities Identification Number

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Security Identifiers · Covered in AC

576. **Lorry receipt contains the name of consignee. What does consignee refer to?**

**Answer:** seller or sender of the goods

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Trade Documents · Static Banking & Finance

577. **Without an end to end encryption, what is the transaction limit a bank can handle?**

**Answer:** Rs. 5000

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Transaction Security · Current Affairs

578. **Neeraj gave Rahul a cheque of Rs. 10,000 but Rahul scored out the printed word 'Bearer'. Which of the following term describes this scenario?**

**Answer:** (A) Material alteration

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Cheque Instruments · Static Banking & Finance

579. **Which of the following is a financial service in UPI fund transfer?**

**Answer:** sending money using mobile no

IDBI PGDBF Assistant Manager Exam 2019 · 2019 · UPI Services · Current Affairs

580. **Airbnb will invest $100mn in Indian hotel startup OYO. Airbnb deals in**

**Answer:** Hospitality service.

LIC AAO Mains Exam 2019 · 2019 · Company Business Models · Current Affairs

581. **Insurance and Financial Market Awareness**

**Answer:** 30 Questions

LIC AAO Mains Exam 2019 · 2019 · Financial Awareness Syllabus · Static Banking & Finance

582. **A person invests Rs. 100000 in an insurance policy, 40000 Rs in a PPF account. He also invests fees of his two children 40000rs each. Then how much of his amount is tax exempted under 80c.**

**Answer:** under 80c 1.5 lakh is tax benefit

LIC AAO Mains Exam 2019 · 2019 · Taxation and Investments · Static Banking & Finance

583. **General Awareness Questions asked in LIC HFL Assistant 2019 Exam**

**Answer:** October 9 are listed below. In LIC HFL Assistant 2019 Exam, all questions are asked from current affairs and static gk. Most of the CA questions asked from the last six months(April to September). If you have any more questions from the exam, then kindly share it in the comment section.

LIC HFL Assistant Exam 2019 · 2019 · Banking & Insurance

584. **Which of the following state tops India in rooftop solar capacity?**

**Answer:** Gujarat

LIC HFL Assistant Exam 2019 · 2019 · Energy Sector Data · Covered in AC

585. **HDFC ERGO launches cyber insurance policy**

**Answer:** 'E@Secure'

NIACL AO Mains Exam 2019 · 2019 · Insurance Products · Covered in AC

586. **Full form of CPA**

**Answer:** Compulsory Personal Accident

NIACL AO Mains Exam 2019 · 2019 · Insurance Terminology · Covered in AC

587. **Where is the headquarters of Credit Saison India?**

**Answer:** Bengaluru

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Bank Headquarters · Static Banking & Finance

588. **Where is the headquarters of Lakshmi Vilas Bank?**

**Answer:** Chennai

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Bank Headquarters · Static Banking & Finance

589. **Which organization has announced relaxation in norms for 'Muni Bonds' to help smart cities and other registered entities working in areas of city planning and urban development work like municipalities to raise funds through issuance and listing of their debt securities?**

**Answer:** SEBI

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Regulatory Measures · Current Affairs

590. **Which organization has constituted a working group on Social Stock Exchanges (SSE) under the chairmanship of Ishaat Hussain, Director, SBI Foundation?**

**Answer:** SEBI

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Regulatory Committees · Current Affairs

591. **Indian Government has recently approved the infusion of 9300 Crore in which Bank?**

**Answer:** IDBI

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Bank Recapitalization · Current Affairs

592. **Which Mutual Fund is renamed as "Nippon India Mutual Fund"**

**Answer:** Reliance Mutual Fund

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Financial Rebranding · Current Affairs

593. **Which bank has started Express Fixed Scheme**

**Answer:** Axis Bank

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Banking Schemes · Current Affairs

594. **Among the following which bank is about to be merged with PNB?**

**Answer:** OBC & United Bank of India

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Bank Mergers · Current Affairs

595. **In a bid to Raise Awareness about the Importance of Life Insurance, the industry has come together with the tagline?**

**Answer:** SabsePehle Life Insurance

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Industry Campaigns · Current Affairs

596. **Recently Reserve Bank of India gives its concurrence to which of the following state to merge all its district cooperative banks to form one bank?**

**Answer:** Kerala

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Cooperative Banking · Current Affairs

597. **Which Indian bank became the first bank in the country to deploy industrial robotic arms to count currency notes?**

**Answer:** ICICI bank

RBI Grade B Prelims Exam 2019 · Shift 1 · 2019 · Banking Automation · Current Affairs

598. **What is the net worth of the Bharat Bill Payment Operating Unit (BBPOU)?**

**Answer:** Rs 100 crore

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · BBPOU Net Worth · Static Banking & Finance

599. **Name the bank which is recently launched a fixed deposit scheme called FD Health?**

**Answer:** ICICI Bank

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Bank FD Scheme · Current Affairs

600. **Gross non-profit assets(NPA) ratio declined to what percent in FY19 from 11.2?**

**Answer:** Not provided in source

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · NPA Ratio · Static Banking & Finance

601. **The unified payments interface-based transactions at merchant locations, the government has proposed the abolition of all charges at businesses with an annual turnover of more than how many crores?**

**Answer:** 50 crores

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Merchant Charges · Static Banking & Finance

602. **Which company became the first company in India to hit the market capitalization of Rs.9 lakh crore?**

**Answer:** Reliance Industries(RIL)

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Market Capitalization · Current Affairs

603. **NPCI's new version of the BHIM app allows real-time fund transfer and supports three additional languages- Konkani, Bhojpuri and another one?**

**Answer:** Haryanavi

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · BHIM App Updates · Current Affairs

604. **Central Vigilance Commission formed a committee to examine bank frauds of how many crore?**

**Answer:** 50 crore

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Fraud Committee · Static Banking & Finance

605. **As per the announcement of Finance Minister Nirmala Sitharaman, Andhra Bank and Corporation bank will merger of which bank?**

**Answer:** Union Bank of India (UBI)

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Bank Merger · Current Affairs

606. **Nearly 17 months after it began operations, which payments bank has announced winding up of its business?**

**Answer:** Aditya Birla Idea Payments Bank

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Payment Bank · Current Affairs

607. **The Digi smart card is launched from which bank?**

**Answer:** Standard Chartered Bank

RBI Grade B Prelims Exam 2019 · Shift 2 · 2019 · Card Launch · Current Affairs

608. **India's first interactive credit card with buttons**

**Answer:** IndusInd Bank

Repco Bank Clerk Exam 2019 · 2019 · Banking Innovations · Covered in AC

609. **The new Rs 20 banknote has a motif of**

**Answer:** Ellora Caves on the reverse

Repco Bank Clerk Exam 2019 · 2019 · Currency Motifs · Covered in AC

610. **Which has launched Cyber Defence Insurance to protect businesses from financial and reputational losses due to cyber-attacks?**

**Answer:** SBI General Insurance

Repco Bank Clerk Exam 2019 · 2019 · Insurance Products · Covered in AC

611. **Which Bank has launched the 'NRI-Insta-Online' account-opening process for NRIs residing in the Financial Action Task Force (FATF) member countries?**

**Answer:** IDBI Bank

Repco Bank Clerk Exam 2019 · 2019 · Banking Services · Covered in AC

612. **General Awareness Questions asked in SBI Clerk Mains 2019**

**Answer:** August 10 Exam are listed below. If you have any more questions from the exam, then kindly share it in the comment section. General Awareness section was of moderate level and was surprisingly tougher than that of SBI PO Mains. It includes Current Affairs, Static GK, Banking Current Affairs and Static Banking Awareness/Financial Awareness. Most of the GA questions asked from the last six months(February to July). One or two questions asked from 2018.

SBI Clerk Mains Exam 2019 · 2019 · Exam Pattern · Current Affairs

613. **The First Indian State to issue Masala Bond**

**Answer:** Kerala

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Debt Markets · Covered in AC

614. **Commercial paper, in the global financial market, is an unsecured promissory note with a fixed maturity of not more than**

**Answer:** 270 days

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Money Market · Static Banking & Finance

615. **How many business firms have withdrawn more than Rs 100 crore in cash, cumulatively withdrawing Rs 5.56 lakh crore during the fiscal year 2017-18?**

**Answer:** 448

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Banking Trends · Current Affairs

616. **\_\_\_\_\_\_ summarizes the chances a company faces in the course of conducting its daily business activities, procedures, and systems**

**Answer:** Operational risk

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Risk Management · Static Banking & Finance

617. **Which of the following bank saw the highest number of wilful defaults at Rs 46158 crore?**

**Answer:** SBI

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · NPAs/Defaults · Covered in AC

618. **Which of the following is a money market instrument?**

**Answer:** Certificate of Deposit (CD)

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Money Market · Covered in AC

619. **Which type of fund is a diversified portfolio of stocks that has a capital appreciation as its primary goal, with little or no dividend payout?**

**Answer:** Growth fund

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Mutual Funds · Static Banking & Finance

620. **What is the name of the account in which the broker lends cash to an investor for purchasing stocks/other financial products?**

**Answer:** Margin Account

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Trading Accounts · Static Banking & Finance

621. **A bond with no maturity date is known as**

**Answer:** Perpetual bond

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Bond Types · Static Banking & Finance

622. **According to the Insurance regulator, IRDAI data, as on March 31, 2018, the total unclaimed money of policyholders lying with insurers was**

**Answer:** Rs 15,166.47 crore

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Insurance Sector · Current Affairs

623. **The Reserve Bank of India has allowed Asset Reconstruction Companies (ARCs) to buy financial assets from other ARCs. The transactions must be settled on what basis between the 2 ARCs?**

**Answer:** Cash

SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · ARCs · Current Affairs

624. **A type of risk that is not under your control and affects a large number of assets is**

**Answer:** Systematic Risk

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Risk Management · Static Banking & Finance

625. **Which bank becomes the first foreign bank to operate from GIFT City**

**Answer:** Standard Chartered Bank

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Banking Sector · Covered in AC

626. **Which of the following bank to set up 50bn 'bad bank' as part of the overhaul**

**Answer:** Deutsche Bank

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Banking Reforms · Current Affairs

627. **In SFIO, F stands for**

**Answer:** Serious Fraud Investigation Office

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Financial Fraud · Covered in AC

628. **Which of the following is a pooled investment fund that invests in other types of funds?**

**Answer:** Fund of Funds (FOF)

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Mutual Funds · Static Banking & Finance

629. **The initial money required to start a new business is**

**Answer:** Seed Capital

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Financial Terminology · Static Banking & Finance

630. **The chance that an unexpected change in interest rates will negatively affect the value of an investment is known as**

**Answer:** Interest rate risk

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Financial Risk Management · Static Banking & Finance

631. **A person buys or sells stock based on information that is not available to the public is known as**

**Answer:** Insider trading

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Stock Market Regulation · Covered in AC

632. **Which of the following is a situation where the future price of a commodity is higher than the spot price?**

**Answer:** Contango

SBI Clerk Mains Exam 2019 · Shift 2 · 2019 · Commodity Market Terms · Static Banking & Finance

633. **The fifth character of IFSC Code is 0 (zero) and reserved for**

**Answer:** future use.

SBI PO Mains Exam 2019 · 2019 · IFSC Code Structure · Covered in AC

634. **The government will pump in \_\_\_\_\_ into public sector banks (PSBs) to strengthen them and enhance their lending capacity**

**Answer:** Rs 70,000 crore

SBI PO Mains Exam 2019 · 2019 · PSB Capital Infusion · Covered in AC

635. **NCLAT order on Essar Steel has rewritten IBC rules. What is the full form of NCLAT?**

**Answer:** National Company Law Appellate Tribunal

SBI PO Mains Exam 2019 · 2019 · Banking Legal Terms · Static Banking & Finance

636. **The Priority Sector Lending Certificates(PSLCs) can be traded using the RBI's**

**Answer:** e-Kuber

SBI PO Mains Exam 2019 · 2019 · Priority Sector Lending · Covered in AC

637. **Eligible investors to invest in SGB include**

**Answer:** individuals, HUFs, trusts, universities and charitable institutions

SBI PO Mains Exam 2019 · 2019 · Sovereign Gold Bonds · Covered in AC

638. **A \_\_\_\_ will be set up in the current fiscal to deepen the long-term bond market**

**Answer:** Credit Guarantee Enhancement Corporation

SBI PO Mains Exam 2019 · 2019 · Bond Market Developments · Covered in AC

639. **The first Indian state to tap into the market for masala bonds**

**Answer:** Kerala

SIB Clerk Exam 2019 · Shift 1 · 2019 · Masala Bonds · Covered in AC

640. **Which bank introduces home loans linked to RBI's repo rate**

**Answer:** SBI

SIB Clerk Exam 2019 · Shift 2 · 2019 · Retail Banking Products · Covered in AC

641. **Interest rates on small saving schemes are reviewed**

**Answer:** before the end of every quarter

SIB PO Exam 2019 · 2019 · Small Savings Schemes · Static Banking & Finance

642. **The name of Facebook's cryptocurrency will launch in 2020**

**Answer:** Libra

SIB PO Exam 2019 · 2019 · Cryptocurrency Developments · Covered in AC
