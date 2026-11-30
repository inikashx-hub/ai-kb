# Subject Pack: miscellaneous (Part 25/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 2/12]

```javascript
 * ========================================================================== */

function getSourceFolders_() {
  const outList = [];
  const seenFolderIds = {};
  const folderById = {};

  function addRootFolder(folder, relParts, isKb, isCore, parentId) {
    if (!folder || seenFolderIds[folder.getId()]) return;
    walkSubfolders_(folder, relParts, isKb, isCore, parentId || 'root', outList, seenFolderIds, folderById);
  }

  // 1. Primary "Google AI Studio" folder + all subfolders
  const studioIter = DriveApp.getFoldersByName(CONFIG.SOURCE_FOLDER_NAME);
  while (studioIter.hasNext()) {
    const f = studioIter.next();
    if (!f.isTrashed()) addRootFolder(f, [], false, false, 'root');
  }

  // 2. Top-level "KB" folder + all subfolders
  const kbIter = DriveApp.getFoldersByName('KB');
  while (kbIter.hasNext()) {
    const f = kbIter.next();
    if (!f.isTrashed()) addRootFolder(f, [], true, false, 'root');
  }

  // 3. Any folder containing "KB" or "[core]" in its name anywhere in Drive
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
  const newSigs = {};
  let folderSignaturesDirty = false;

  // Detect new, renamed, or moved folders
  for (let i = 0; i < sourceInfo.folders.length; i++) {
    const fi = sourceInfo.folders[i];
    const sig = fi.folderName + '|' + fi.parentId + '|' + (fi.isKbFolder ? '1' : '0') + '|' + (fi.isCoreFolder ? '1' : '0');
    newSigs[fi.folderId] = sig;
    if (oldSigs[fi.folderId] !== sig) {
      fi.signatureChanged = true;
      folderSignaturesDirty = true;
    }
  }
  const oldFolderIds = Object.keys(oldSigs);
  for (let i = 0; i < oldFolderIds.length; i++) {
    if (!newSigs[oldFolderIds[i]]) {
      folderSignaturesDirty = true;
      break;
    }
  }

  for (let i = 0; i < sourceInfo.folders.length; i++) {
    const fi = sourceInfo.folders[i];
    // Sweep full contents for KB folders and any renamed/moved folder; incremental for regular folders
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

  // Catch files moved OUT of a KB folder (without renaming the folder or editing the file)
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
          // Still tagged in filename even though moved out of KB folder; queue re-resolution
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

  // Catch files trashed since last scan (e.g. [kb] file deleted from Drive)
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

  // Protect code fences, inline code, and LaTeX math before fixing trailing bullet artifacts
  let out = text
    .replace(/```[\s\S]*?```/g, stash)
    .replace(/`[^`\n]+`/g, stash)
    .replace(/\$\$[\s\S]*?\$\$/g, stash)
    .replace(/\$[^$\n]+\$/g, stash);

  out = out
    .replace(/([A-Za-z0-9.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/\n{3,}/g, '\n\n');

  for (let i = 0; i < stashed.length; i++) {
    out = out.replace('@@STASH_' + i + '@@', stashed[i]);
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

  // Read existing tree paths to avoid 422 errors if deleting a path already missing on GitHub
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

    // Mode 1: Worker requests existing PDF bytes for pypdf append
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

    // Mode 2: Worker uploads rendered PDF bytes
    const fileId = data.fileId;
    const pdfName = data.pdfName;
    const pdfBytes = Utilities.base64Decode(data.pdfBase64);
    const pdfBlob = Utilities.newBlob(pdfBytes, 'application/pdf', pdfName);
    const pdfFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.PDF_FOLDER_NAME);

    let savedPdfFile = null;
    if (data.mode === 'append' && data.existingPdfId) {
      try {
        const existing = DriveApp.getFileById(data.existingPdfId);
        if (!existing.isTrashed()) {
          // Replace in place by removing old file or creating updated version cleanly
          existing.setTrashed(true);
        }
      } catch (_) {}
    }

    // Trash any same-named PDFs in pdfFolder before writing new file
    const sameNameIter = pdfFolder.getFilesByName(pdfName);
    while (sameNameIter.hasNext()) {
      const old = sameNameIter.next();
      if (!old.isTrashed()) old.setTrashed(true);
    }
    savedPdfFile = pdfFolder.createFile(pdfBlob);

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

### Quick Setup Checklist (30 Seconds)
1. **Check `WEB_APP_URL`:** Either set `WEB_APP_URL` in **Project Settings → Script Properties** or paste your `/exec` URL into `CONFIG.WEB_APP_URL` above.
2. **Re-deploy Web App (`doPost` changed!):** Click **Deploy → Manage deployments → Edit (pencil icon) → Version: New version → Deploy** (this updates your existing `/exec` URL so GitHub Actions uses the new `_sync_state.json`-aware `doPost`).
3. **Verify migration once:** Run `migrateScriptPropsToDriveNow()` in the editor (or wait for your 15-minute `syncCleanMarkdown` trigger) and check **Execution log** — you should see `_sync_state.json` appear inside `AI Studio Markdown/` and your `gh_sync_*` keys disappear from Script Properties.

Want to move on to **#2** (2-level `llms.txt` index + compact `hot-recent.md` digest + `build-kb.yml` `concurrency:` in `ai-kb`) or **#3** (`ghcr.io` container + batch job push/delete + Git history pruning in `AI-Studio-pdf-worker`)?

---

## Model

Two things jump out from your screenshot:

1. **Why `Out of memory error.` happened at 31s:**
   * On the first v2 run, `state.folderSignatures` started empty (`{}`), so `oldSigs[fid] !== sig` triggered a **full sweep** of every folder in `Google AI Studio/`—hitting an oversized chat (`>18 MB` JSON with base64 images) or a non-JSON binary file without a MIME/size guard inside `file.getBlob().getDataAsString()` + `JSON.parse()`.
   * Also, notice `doPost(e)` is at **line 1192** in `Untitled.gs` (our whole script was ~900 lines), which usually means ~250–300 old lines were still sitting above line 1.

2. **What this fixed version changes:**
   * **No cold-start full sweep:** When `folderSignatures` is empty (`first run`), it saves the baseline signatures without forcing `sweepFullFolder = true` on non-KB folders.
   * **MIME + Size Guard (`MAX_JSON_BYTES = 18 MB`):** Skips images/PDFs/Docs/Videos and any `>18 MB` file before `getBlob()`/`JSON.parse()`, explicitly frees parsed objects (`null`), and checkpoints `_sync_state.json` every **20 files** in Phase 1.
   * **Fixes LaTeX `$$` restore:** Uses a callback in `cleanTextArtifacts_` so `$$...$$` isn't corrupted by `String.replace`.
   * **Adds `diagnoseSyncEnvironment()`:** Run this first (~2 seconds) to print folder counts, `_sync_state.json` status, and flag any `>15 MB` files in your Drive folders.

---

### Replace ALL of `Untitled.gs` (Select All → Delete → Paste)

> **Important before pasting:** Make sure you **Select All → Delete** everything currently in `Untitled.gs` first so no old code remains above line 1, and confirm `WEB_APP_URL` is either in **Script Properties** (`WEB_APP_URL`) or pasted into `CONFIG.WEB_APP_URL`.

```javascript
/**
 * Google AI Studio -> Clean Markdown + Incremental PDF Worker + Selective ai-kb Sync
 * OOM-hardened: Drive-backed _sync_state.json, MIME/size guards, folder-move/rename detection, batch cooldown fix.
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
  MAX_JSON_BYTES: 18 * 1024 * 1024,           // 18 MB V8 heap safety guard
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
 * ENTRY POINTS & DIAGNOSTICS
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

function diagnoseSyncEnvironment() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  const state = loadSyncState_(props, mdFolder);
  const sourceInfo = getSourceFolders_();

  let totalFiles = 0;
  const largeFiles = [];
  for (let i = 0; i < sourceInfo.folders.length; i++) {
    const fi = sourceInfo.folders[i];
    const iter = fi.folder.getFiles();
    while (iter.hasNext()) {
      const f = iter.next();
      if (f.isTrashed()) continue;
      totalFiles++;
      const sz = f.getSize();
      if (sz > 10 * 1024 * 1024) {
        largeFiles.push(f.getName() + ' (' + (sz / (1024 * 1024)).toFixed(1) + ' MB, ' + f.getMimeType() + ')');
      }
    }
  }

  Logger.log('Folders found: ' + sourceInfo.folders.length);
  Logger.log('Total files across source folders: ' + totalFiles);
  Logger.log('Tracked files in _sync_state.json: ' + Object.keys(state.files).length);
  Logger.log('last_scan_iso: ' + (props.getProperty(CONFIG.SCAN_STATE_KEY) || '(empty)'));
  Logger.log('Large files (>10 MB): ' + (largeFiles.length ? largeFiles.join(' | ') : 'None'));
}

/* ============================================================================
 * CORE 3-PHASE PIPELINE
 * ========================================================================== */

function syncCleanMarkdown_(options) {
  const opts = options || {};
  const startTime = Date.now();
  const props = PropertiesService.getScriptProperties();

  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.PDF_FOLDER_NAME);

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
  let patchedFiles = {};
  let patchedCount = 0;
  let paused = false;

  /* ------------------------------------------------------------------------
   * PHASE 1: Drive AI Studio JSON -> Clean Markdown + KB Target Resolution
   * ---------------------------------------------------------------------- */
  for (let i = 0; i < candidateResult.candidates.length; i++) {
    if (Date.now() - startTime > 120000) {
      paused = true;
      Logger.log('Phase 1 time guard reached at candidate ' + i + '/' + candidateResult.candidates.length);
      break;
    }

    const item = candidateResult.candidates[i];
    const file = item.file;
    const id = file.getId();
    const rawName = file.getName();

    if (!isAllowedSourceFile_(file, rawName)) continue;

    const updatedMs = file.getLastUpdated().getTime();
    const prev = state.files[id] ? Object.assign({}, state.files[id]) : {};

    const isPlainText = /\.(md|txt)$/i.test(rawName);
    const cleanTitle = sanitizeFileName_(stripKbTags_(rawName.replace(/\.(json|md|txt)$/i, '')));
    const kbInfo = resolveKbTarget_(rawName, cleanTitle, item.folderInfo);
    const targetKbPath = kbInfo.targetPath || '';
    const kbByFolder = Boolean(kbInfo.byFolder);

    const needsMd = !prev.oversize && ((prev.t !== updatedMs) || !prev.m);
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
        patchedCount++;
      } else if (prev.kbTarget || prev.kbP) {
        prev.kbTarget = '';
        prev.kbByFolder = false;
        state.files[id] = prev;
        patchedFiles[id] = prev;
        patchedCount++;
      }
    } else {
      if (needsMd) {
        const fileSize = file.getSize();
        if (fileSize > CONFIG.MAX_JSON_BYTES) {
          Logger.log('Skipping oversized file (>18 MB): ' + rawName + ' (' + (fileSize / (1024 * 1024)).toFixed(1) + ' MB)');
          prev.t = updatedMs;
          prev.oversize = true;
          prev.parentId = item.folderInfo.folderId;
          state.files[id] = prev;
          patchedFiles[id] = prev;
          patchedCount++;
          continue;
        }

        let rawStr = file.getBlob().getDataAsString();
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

        let mdText = buildCleanMarkdown_(cleanTitle, updatedMs, turns);
        turns = null;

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
        mdText = null;

        prev.t = updatedMs;
        prev.m = mdFile.getId();
        prev.isPlainText = false;
        prev.oversize = false;
      }

      prev.kbTarget = targetKbPath;
      prev.kbByFolder = kbByFolder;
      prev.parentId = item.folderInfo.folderId;
      state.files[id] = prev;
      patchedFiles[id] = prev;
      patchedCount++;
    }

    // Checkpoint every 20 patched files so progress survives pauses/limits
    if (patchedCount >= 20) {
      saveSyncStatePatch_(props, mdFolder, patchedFiles, null, startTime);
      patchedFiles = {};
      patchedCount = 0;
    }
  }

  for (let i = 0; i < candidateResult.clearedKbIds.length; i++) {
    const id = candidateResult.clearedKbIds[i];
    const prev = state.files[id] ? Object.assign({}, state.files[id]) : null;
    if (!prev) continue;
    prev.kbTarget = '';
    prev.kbByFolder = false;
    state.files[id] = prev;
    patchedFiles[id] = prev;
    patchedCount++;
  }

  if (patchedCount > 0 || candidateResult.folderSignaturesDirty) {
    saveSyncStatePatch_(
      props,
      mdFolder,
      patchedFiles,
      candidateResult.folderSignaturesDirty ? candidateResult.newFolderSignatures : null,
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
    if (!rec || rec.isPlainText || rec.oversize || !rec.t) continue;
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

      if (file.getSize() > CONFIG.MAX_JSON_BYTES) {
        rec.oversize = true;
        rec.pt = rec.t;
        state.files[id] = rec;
        pdfPatches[id] = rec;
        continue;
      }

      let rawStr = file.getBlob().getDataAsString();
```
