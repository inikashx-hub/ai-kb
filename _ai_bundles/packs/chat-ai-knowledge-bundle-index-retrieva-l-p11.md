# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 11/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 11/31]

```javascript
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

---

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

---

## Model

**Yes — replace this old `.github/workflows/build-kb.yml` with the upgraded version below.**

One important layout catch from reading your file: your repo runs **`distill.py` and `build-kb.py` at the repo root** (not inside `.github/scripts/`). Keep **`distill.py`**, **`semantic.py`**, and **`build-kb.py`** at **repo root** to match your existing setup (and delete any leftover `.github/scripts/build-kb.py` if one still exists).

---

### Complete Updated `.github/workflows/build-kb.yml`
