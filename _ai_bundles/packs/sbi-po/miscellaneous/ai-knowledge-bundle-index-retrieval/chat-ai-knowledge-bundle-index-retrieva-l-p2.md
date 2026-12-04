# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 2/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 2/40]
<!-- Q-MAP: Q1: Go ahead with the recommended defaults. But, give me complet | Q2: 1. Google Apps Script — `Untitled.gs -->

## User

Go ahead with the recommended defaults. But, give me complete code files.

## Model

Below are the **complete, ready-to-commit files** implementing the approved defaults across your stack:

* **Google Apps Script (`Untitled.gs`):** Full schema-compatible script from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 7/14–8/14], with the **`cleanTextArtifacts_()` CommonMark fence-parser fix** so code blocks containing backtick regexes never corrupt exports again.
* **`inikashx-hub/AI-Studio-pdf-worker`:** Complete `.github/workflows/squash-history.yml` (pasted in full in [Part 9/14]) plus the exact surgical patches for `render.py` and `.github/workflows/build-pdfs.yml` *(the full originals of those two files reside in pre-`p21` packs not included in your URL list, so I am not guessing unseen Playwright lines; paste those two if you want full merged files)*.
* **`inikashx-hub/ai-kb`:** Complete `core/Mentor Profile.md`, `.github/scripts/distill.py`, `.github/scripts/semantic.py` (**new inter-URL semantic engine** using `gemini-embedding-001` + TF-IDF fallback, cross-folder clustering, duplicate detection, and 1-call `core/Semantic Synthesis.md`), `.github/scripts/build-kb.py` (with `## 🔗 Semantically Related URLs` headers in packs/distilled files, `llms-semantic.txt`, `_ai_bundles/semantic/*.md`, 2-level `llms.txt`, `hot-recent.md`, `search-index.json`, and 4-tab `index.html`), and `.github/workflows/build-kb.yml`.

## 1. Google Apps Script — `Untitled.gs`

*(Paste into your Apps Script project, save, run `syncCleanMarkdown` manually once to verify, and publish a **New version** under **Deploy → Manage deployments**.)*

```javascript
// --- CONFIGURATION ---
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio'],
  PDF_FOLDER_NAME: 'AI Studio PDF',
  KB_ROOT_FOLDER_NAME: 'KB',
  GITHUB_REPO: 'inikashx-hub/AI-Studio-pdf-worker',
  KB_GITHUB_REPO: 'inikashx-hub/ai-kb',
  STATE_FILE_NAME: '_sync_state.json',

  MAX_EXECUTION_MS: 190 * 1000,   // ~3m10s soft guard (Apps Script cap is 6m)
  MAX_JSON_BYTES: 18 * 1024 * 1024, // Skip >18MB raw files to prevent OOM
  PDF_MAX_JOBS_PER_RUN: 10,
  KB_MAX_BATCH_FILES: 25,
  KB_BATCH_HOURS: 4,
  FORCE_FULL_REPAIR_DAYS: 21,
  CHECKPOINT_EVERY_FILES: 20,

  ALLOWED_SOURCE_EXTS: {
    '.json': true,
    '.md': true,
    '.txt': true,
    '.markdown': true
  },
  IGNORED_EXTENSIONS_REGEX: /\.(pdf|png|jpe?g|gif|webp|zip|rar|7z|mp3|mp4|wav|mov|epub|docx?|xlsx?|pptx?|exe|bin)$/i
};

const STATE_CACHE = {
  fileId: null,
  dirty: false
};

// --- PROPERTY & STATE HELPERS ---
function ensureConfigProps_() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('GITHUB_BRANCH')) props.setProperty('GITHUB_BRANCH', 'main');
  if (!props.getProperty('KB_GITHUB_BRANCH')) props.setProperty('KB_GITHUB_BRANCH', 'main');
  if (!props.getProperty('KB_GITHUB_REPO')) props.setProperty('KB_GITHUB_REPO', CONFIG.KB_GITHUB_REPO);
  if (!props.getProperty('GITHUB_REPO')) props.setProperty('GITHUB_REPO', CONFIG.GITHUB_REPO);
}

function getConfigValue_(key, fallback) {
  const val = PropertiesService.getScriptProperties().getProperty(key);
  return (val !== null && val !== undefined && String(val).trim() !== '') ? String(val).trim() : fallback;
}

function getAiKbToken_() {
  return getConfigValue_('AI_KB_TOKEN', '') || getConfigValue_('GITHUB_TOKEN', '');
}

function ensureSyncStateFile_() {
  if (STATE_CACHE.fileId) {
    try {
      return DriveApp.getFileById(STATE_CACHE.fileId);
    } catch (e) {
      STATE_CACHE.fileId = null;
    }
  }

  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('sync_state_file_id_v2') || props.getProperty('gh_state_file_id');
  if (savedId) {
    try {
      const f = DriveApp.getFileById(savedId);
      if (!f.isTrashed()) {
        STATE_CACHE.fileId = f.getId();
        props.setProperty('sync_state_file_id_v2', STATE_CACHE.fileId);
        return f;
      }
    } catch (e) {}
  }

  const folder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
  let file = findFileInFolder_(folder, CONFIG.STATE_FILE_NAME);
  if (!file) {
    const initial = {
      version: 2,
      last_scan_iso: '',
      kb_last_sync_at: 0,
      folder_signatures: {},
      files: {}
    };
    file = folder.createFile(CONFIG.STATE_FILE_NAME, JSON.stringify(initial), MimeType.PLAIN_TEXT);
  }
  STATE_CACHE.fileId = file.getId();
  props.setProperty('sync_state_file_id_v2', STATE_CACHE.fileId);
  return file;
}

function loadSyncState_() {
  const file = ensureSyncStateFile_();
  try {
    const raw = file.getBlob().getDataAsString('UTF-8');
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version || 2,
        last_scan_iso: parsed.last_scan_iso || '',
        kb_last_sync_at: Number(parsed.kb_last_sync_at || 0),
        folder_signatures: parsed.folder_signatures || {},
        files: parsed.files || {}
      };
    }
  } catch (e) {
    console.warn('Could not parse _sync_state.json, initializing fresh state: ' + e.message);
  }
  return {
    version: 2,
    last_scan_iso: '',
    kb_last_sync_at: 0,
    folder_signatures: {},
    files: {}
  };
}

function saveSyncState_(state) {
  const file = ensureSyncStateFile_();
  file.setContent(JSON.stringify(state));
  STATE_CACHE.dirty = false;
}

// --- DRIVE DISCOVERY & SAFE READ ---
function buildTargetFolderMap_() {
  const map = {};
  (CONFIG.SOURCE_FOLDER_NAMES || []).forEach(function(name) {
    const folders = DriveApp.getFoldersByName(name);
    while (folders.hasNext()) {
      const f = folders.next();
      if (!f.isTrashed()) map[f.getId()] = { folder: f, name: f.getName(), kind: 'source' };
    }
  });

  const kbRoots = DriveApp.getFoldersByName(CONFIG.KB_ROOT_FOLDER_NAME);
  while (kbRoots.hasNext()) {
    const root = kbRoots.next();
    if (!root.isTrashed()) collectFolderTree_(root, CONFIG.KB_ROOT_FOLDER_NAME, map, 'kb');
  }

  // Also capture top-level / nested [kb] or [core] tagged folders
  const allFolders = DriveApp.getFolders();
  while (allFolders.hasNext()) {
    const f = allFolders.next();
    if (f.isTrashed()) continue;
    const fname = f.getName();
    if (/\[(kb|core)\]/i.test(fname) && !map[f.getId()]) {
      map[f.getId()] = { folder: f, name: fname, kind: 'tagged' };
    }
  }
  return map;
}

function collectFolderTree_(folder, pathPrefix, map, kind) {
  map[folder.getId()] = { folder: folder, name: pathPrefix, kind: kind };
  const children = folder.getFolders();
  while (children.hasNext()) {
    const child = children.next();
    if (!child.isTrashed()) {
      collectFolderTree_(child, pathPrefix + '/' + child.getName(), map, kind);
    }
  }
}

function isAllowedSourceFile_(file) {
  if (!file || file.isTrashed()) return false;
  const name = file.getName() || '';
  if (name.startsWith('.') || name === CONFIG.STATE_FILE_NAME) return false;
  if (CONFIG.IGNORED_EXTENSIONS_REGEX.test(name)) return false;

  const mime = (file.getMimeType() || '').toLowerCase();
  if (mime === MimeType.GOOGLE_DOCS || mime === MimeType.GOOGLE_SHEETS || mime === MimeType.GOOGLE_SLIDES) {
    return false;
  }

  const size = file.getSize();
  if (size > CONFIG.MAX_JSON_BYTES) {
    console.warn('Skipping oversized file (' + Math.round(size / (1024 * 1024)) + 'MB): ' + name);
    return false;
  }

  const dotIdx = name.lastIndexOf('.');
  if (dotIdx === -1) {
    // Google AI Studio raw saves have no extension and are JSON
    return mime.indexOf('json') !== -1 || mime.indexOf('text') !== -1 || mime === 'application/octet-stream' || mime === '';
  }
  const ext = name.slice(dotIdx).toLowerCase();
  return !!CONFIG.ALLOWED_SOURCE_EXTS[ext];
}

function getFileContentSafe_(file) {
  const size = file.getSize();
  if (size > CONFIG.MAX_JSON_BYTES) return null;
  try {
    return file.getBlob().getDataAsString('UTF-8');
  } catch (e) {
    console.warn('Failed reading ' + file.getName() + ': ' + e.message);
    return null;
  }
}

// --- MAIN SYNC PIPELINE ---
function syncCleanMarkdown() {
  const startedAt = Date.now();
  ensureConfigProps_();

  const state = loadSyncState_();
  const folderMap = buildTargetFolderMap_();
  const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);

  const pdfRepo = getConfigValue_('GITHUB_REPO', CONFIG.GITHUB_REPO);
  const pdfBranch = getConfigValue_('GITHUB_BRANCH', 'main');
  const pdfToken = getConfigValue_('GITHUB_TOKEN', '');
  const webAppUrl = getConfigValue_('WEB_APP_URL', '');

  const kbRepo = getConfigValue_('KB_GITHUB_REPO', CONFIG.KB_GITHUB_REPO);
  const kbBranch = getConfigValue_('KB_GITHUB_BRANCH', 'main');
  const kbToken = getAiKbToken_();

  const seenIds = {};
  const changedFolderIds = {};
  let scannedCount = 0;

  // Detect folder additions/renames/modifications
  Object.keys(folderMap).forEach(function(fid) {
    const info = folderMap[fid];
    const sig = info.name + '|' + info.folder.getLastUpdated().getTime();
    if (state.folder_signatures[fid] !== sig) {
      changedFolderIds[fid] = true;
      state.folder_signatures[fid] = sig;
      STATE_CACHE.dirty = true;
    }
  });

  // Phase 1: Scan Drive folders & refresh state entries
  const sinceIso = state.last_scan_iso || '';
  const nowIso = new Date().toISOString();
  const folderIds = Object.keys(folderMap);

  for (let i = 0; i < folderIds.length; i++) {
    if (Date.now() - startedAt > CONFIG.MAX_EXECUTION_MS) break;
    const fid = folderIds[i];
    const info = folderMap[fid];
    const filesIter = info.folder.getFiles();

    while (filesIter.hasNext()) {
      if (Date.now() - startedAt > CONFIG.MAX_EXECUTION_MS) break;
      const file = filesIter.next();
      if (!isAllowedSourceFile_(file)) continue;

      const id = file.getId();
      seenIds[id] = true;
      scannedCount++;

      const mtime = file.getLastUpdated().getTime();
      const rec = state.files[id];
      const needsRefresh = !rec ||
        Number(rec.m || 0) !== mtime ||
        changedFolderIds[fid] ||
        !rec.n;

      if (needsRefresh || !sinceIso) {
        processDriveFile_(file, info, state, pdfFolder);
        STATE_CACHE.dirty = true;
      } else if (!rec.kb && resolveKbTarget_(file, info, getAllKbTargetFolders_(folderMap))) {
        // Folder path / tag updated for KB routing
        processDriveFile_(file, info, state, pdfFolder);
        STATE_CACHE.dirty = true;
      }

      if (STATE_CACHE.dirty && scannedCount % CONFIG.CHECKPOINT_EVERY_FILES === 0) {
        saveSyncState_(state);
      }
    }
  }

  // Handle deleted / trashed Drive files for ai-kb cleanup
  const kbDeleteQueue = [];
  if (Date.now() - startedAt <= CONFIG.MAX_EXECUTION_MS) {
    Object.keys(state.files).forEach(function(id) {
      if (!seenIds[id]) {
        try {
          const f = DriveApp.getFileById(id);
          if (!f.isTrashed()) {
            // Check if still in a tracked folder
            const parents = f.getParents();
            let stillTracked = false;
            while (parents.hasNext()) {
              if (folderMap[parents.next().getId()]) stillTracked = true;
            }
            if (stillTracked) return;
          }
        } catch (e) {}

        const oldRec = state.files[id];
        if (oldRec && oldRec.kb && oldRec.kbPath) {
          kbDeleteQueue.push({ id: id, path: oldRec.kbPath });
        }
        delete state.files[id];
        STATE_CACHE.dirty = true;
      }
    });
    state.last_scan_iso = nowIso;
    STATE_CACHE.dirty = true;
  }

  if (STATE_CACHE.dirty) saveSyncState_(state);

  // Phase 2: Queue PDF jobs for AI Studio JSON chats
  let pdfQueued = 0;
  if (pdfToken && webAppUrl) {
    const pdfCandidates = [];
    Object.keys(state.files).forEach(function(id) {
      const rec = state.files[id];
      if (!rec || rec.isPlainDoc) return;
      if (!rec.t || Number(rec.t) <= 0) return;

      const needsPdf = !rec.p || Number(rec.pt || 0) < Number(rec.t);
      if (needsPdf) pdfCandidates.push({ id: id, rec: rec });
    });

    // Prioritize newest modified first
    pdfCandidates.sort(function(a, b) { return (b.rec.m || 0) - (a.rec.m || 0); });

    for (let i = 0; i < pdfCandidates.length && pdfQueued < CONFIG.PDF_MAX_JOBS_PER_RUN; i++) {
      if (Date.now() - startedAt > CONFIG.MAX_EXECUTION_MS) break;
      const item = pdfCandidates[i];
      try {
        const file = DriveApp.getFileById(item.id);
        const raw = getFileContentSafe_(file);
        if (!raw) continue;

        const parsed = extractCleanChat_(raw);
        if (!parsed || !parsed.turns || parsed.turns.length === 0) continue;

        const rec = item.rec;
        const jobOk = pushJobToGitHub_(
          pdfRepo, pdfBranch, pdfToken,
          file, parsed, rec, webAppUrl
        );
        if (jobOk) {
          pdfQueued++;
          rec.pt = rec.t;
          STATE_CACHE.dirty = true;
        }
      } catch (e) {
        console.warn('PDF queue failed for ' + item.id + ': ' + e.message);
      }
    }

    if (pdfQueued > 0) {
      triggerGitHubWorkflow_(pdfRepo, pdfBranch, pdfToken, 'build-pdfs.yml');
      saveSyncState_(state);
    }
  }

  // Phase 3: Batch sync [kb] / [core] files to inikashx-hub/ai-kb
  let kbSynced = 0;
  if (kbToken && Date.now() - startedAt <= CONFIG.MAX_EXECUTION_MS) {
    const nowMs = Date.now();
    const cooldownMs = CONFIG.KB_BATCH_HOURS * 3600 * 1000;
    const kbTargets = getAllKbTargetFolders_(folderMap);
    const kbCandidates = [];

    Object.keys(state.files).forEach(function(id) {
      const rec = state.files[id];
      if (!rec || !rec.kb || !rec.kbPath) return;
      if (!rec.kbSyncedM || Number(rec.kbSyncedM) < Number(rec.m || 0) || rec.kbSyncedPath !== rec.kbPath) {
        kbCandidates.push({ id: id, rec: rec });
      }
    });

    const hasPending = kbCandidates.length > 0 || kbDeleteQueue.length > 0;
    const cooldownElapsed = (nowMs - Number(state.kb_last_sync_at || 0)) >= cooldownMs;
    const highBacklog = kbCandidates.length >= 10;

    if (hasPending && (cooldownElapsed || highBacklog || !state.kb_last_sync_at)) {
      const batchAdds = [];
      const batchDeletes = [];
      const processedIds = [];

      kbCandidates.sort(function(a, b) { return (b.rec.m || 0) - (a.rec.m || 0); });
      const slice = kbCandidates.slice(0, CONFIG.KB_MAX_BATCH_FILES);

      for (let i = 0; i < slice.length; i++) {
        if (Date.now() - startedAt > CONFIG.MAX_EXECUTION_MS) break;
        const item = slice[i];
        try {
          const file = DriveApp.getFileById(item.id);
          const raw = getFileContentSafe_(file);
          if (!raw) continue;

          let mdOut = '';
          if (item.rec.isPlainDoc) {
            mdOut = cleanTextArtifacts_(raw);
          } else {
            const parsed = extractCleanChat_(raw);
            if (!parsed || !parsed.turns.length) continue;
            mdOut = formatChatMarkdown_(file.getName(), parsed, item.rec.m);
          }

          if (item.rec.kbSyncedPath && item.rec.kbSyncedPath !== item.rec.kbPath) {
            batchDeletes.push(item.rec.kbSyncedPath);
          }
          batchAdds.push({ path: item.rec.kbPath, content: mdOut });
          processedIds.push({ id: item.id, path: item.rec.kbPath, m: item.rec.m });
        } catch (e) {
          console.warn('KB prep error for ' + item.id + ': ' + e.message);
        }
      }

      kbDeleteQueue.forEach(function(d) { batchDeletes.push(d.path); });

      if (batchAdds.length > 0 || batchDeletes.length > 0) {
        const ok = pushBatchToGitHubRepo_(
          kbRepo, kbBranch, kbToken,
          batchAdds, batchDeletes,
          'Sync ' + batchAdds.length + ' updated, ' + batchDeletes.length + ' removed KB files'
        );
        if (ok) {
          kbSynced = batchAdds.length;
          processedIds.forEach(function(p) {
            if (state.files[p.id]) {
              state.files[p.id].kbSyncedM = p.m;
              state.files[p.id].kbSyncedPath = p.path;
            }
          });
          // Only advance cooldown timer when no backlog remains
          if (kbCandidates.length <= CONFIG.KB_MAX_BATCH_FILES) {
            state.kb_last_sync_at = nowMs;
          }
          saveSyncState_(state);
        }
      }
    }
  }

  console.log(
    'syncCleanMarkdown done in ' + Math.round((Date.now() - startedAt) / 1000) + 's' +
    ' | scanned=' + scannedCount +
    ' | pdfQueued=' + pdfQueued +
    ' | kbSynced=' + kbSynced
  );
}

function processDriveFile_(file, folderInfo, state, pdfFolder) {
  const id = file.getId();
  const name = file.getName();
  const mtime = file.getLastUpdated().getTime();
  const prev = state.files[id] || {};
  const isPlain = /\.(md|txt|markdown)$/i.test(name);

  let turnCount = Number(prev.t || 0);
  let turnHashes = prev.h || [];

  if (!isPlain && Number(prev.m || 0) !== mtime) {
    const raw = getFileContentSafe_(file);
    if (raw) {
      const parsed = extractCleanChat_(raw);
      if (parsed && parsed.turns) {
        turnCount = parsed.turns.length;
        turnHashes = hashTurns_(parsed.turns);
      }
    }
  }

  const kbTarget = resolveKbTarget_(file, folderInfo, null);
  const rec = {
    n: name,
    m: mtime,
    t: turnCount,
    pt: Number(prev.pt || 0),
    p: prev.p || '',
    p2: prev.p2 || '',
    h: turnHashes,
    isPlainDoc: isPlain,
    kb: !!kbTarget,
    kbPath: kbTarget ? kbTarget.repoPath : '',
    kbSyncedM: Number(prev.kbSyncedM || 0),
    kbSyncedPath: prev.kbSyncedPath || ''
  };
  state.files[id] = rec;
}

// --- KB ROUTING ---
function getAllKbTargetFolders_(folderMap) {
  const out = {};
  Object.keys(folderMap || {}).forEach(function(fid) {
    const info = folderMap[fid];
    if (info && (info.kind === 'kb' || info.kind === 'tagged')) out[fid] = info;
  });
  return out;
}

function resolveKbTarget_(file, folderInfo, kbFolders) {
  const name = file.getName();
  const folderName = (folderInfo && folderInfo.name) ? folderInfo.name : '';
  const isCoreFile = /\[core\]/i.test(name) || /\[core\]/i.test(folderName) || /^core(\/|$)/i.test(folderName);
  const isKbFile = /\[kb\]/i.test(name) || /\[kb\]/i.test(folderName) ||
    folderName === CONFIG.KB_ROOT_FOLDER_NAME || folderName.indexOf(CONFIG.KB_ROOT_FOLDER_NAME + '/') === 0;

  if (!isCoreFile && !isKbFile) return null;

  let cleanBase = name
    .replace(/\[(kb|core)\]/gi, '')
    .replace(/\.(json|md|txt|markdown)$/i, '')
    .trim();
  if (!cleanBase) cleanBase = 'Untitled';

  if (isCoreFile) {
    return { bucket: 'core', repoPath: 'core/' + cleanBase + '.md' };
  }

  // Extract subfolder under KB/ or tagged folder name
  let subject = 'miscellaneous';
  if (folderName.indexOf(CONFIG.KB_ROOT_FOLDER_NAME + '/') === 0) {
    subject = folderName.slice(CONFIG.KB_ROOT_FOLDER_NAME.length + 1);
  } else if (/\[(kb|core)\]/i.test(folderName)) {
    subject = folderName.replace(/\[(kb|core)\]/gi, '').trim();
  }
  subject = subject.replace(/\s+/g, '-').toLowerCase().replace(/[^a-z0-9/_-]/g, '') || 'miscellaneous';
  subject = subject.replace(/^\/+|\/+$/g, '') || 'miscellaneous';

  return { bucket: 'chats', repoPath: 'chats/' + subject + '/' + cleanBase + '.md' };
}

// --- GITHUB API HELPERS ---
function pushBatchToGitHubRepo_(repo, branch, token, adds, deletes, commitMsg) {
  try {
    const refData = githubRequest_('GET', repo, '/git/ref/heads/' + encodeURIComponent(branch), token, null);
    if (!refData || !refData.object || !refData.object.sha) return false;
    const baseCommitSha = refData.object.sha;

    const commitData = githubRequest_('GET', repo, '/git/commits/' + baseCommitSha, token, null);
    if (!commitData || !commitData.tree || !commitData.tree.sha) return false;
    const baseTreeSha = commitData.tree.sha;

    const treeItems = [];
    for (let i = 0; i < adds.length; i++) {
      const blob = githubRequest_('POST', repo, '/git/blobs', token, {
        content: Utilities.base64Encode(Utilities.newBlob(adds[i].content, 'text/plain; charset=UTF-8').getBytes()),
        encoding: 'base64'
      });
      if (!blob || !blob.sha) return false;
      treeItems.push({ path: adds[i].path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    for (let j = 0; j < deletes.length; j++) {
      // Check file exists before scheduling deletion in Git Tree
      const existing = githubRequest_('GET', repo, '/contents/' + encodePath_(deletes[j]) + '?ref=' + encodeURIComponent(branch), token, null, true);
      if (existing && existing.sha) {
        treeItems.push({ path: deletes[j], mode: '100644', type: 'blob', sha: null });
      }
    }

    if (treeItems.length === 0) return true;

    const newTree = githubRequest_('POST', repo, '/git/trees', token, {
      base_tree: baseTreeSha,
      tree: treeItems
    });
    if (!newTree || !newTree.sha) return false;

    const newCommit = githubRequest_('POST', repo, '/git/commits', token, {
      message: commitMsg,
      tree: newTree.sha,
      parents: [baseCommitSha]
    });
    if (!newCommit || !newCommit.sha) return false;

    const updatedRef = githubRequest_('PATCH', repo, '/git/refs/heads/' + encodeURIComponent(branch), token, {
      sha: newCommit.sha,
      force: false
    });
    return !!(updatedRef && updatedRef.object);
  } catch (e) {
    console.error('pushBatchToGitHubRepo_ error: ' + e.message);
    return false;
  }
}

function pushJobToGitHub_(repo, branch, token, file, parsed, rec, webAppUrl) {
  const sourceId = file.getId();
  const baseName = file.getName().replace(/\.json$/i, '');
  const expectedTc = parsed.turns.length;

  let mode = 'full';
  let startTurn = 0;
  const oldHashes = rec.h || [];
  const newHashes = hashTurns_(parsed.turns);

  if (rec.p && oldHashes.length > 0 && newHashes.length >= oldHashes.length) {
    let prefixMatch = true;
    for (let i = 0; i < oldHashes.length; i++) {
      if (oldHashes[i] !== newHashes[i]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch && newHashes.length > oldHashes.length) {
      mode = 'append';
      startTurn = oldHashes.length;
    } else if (prefixMatch && newHashes.length === oldHashes.length) {
      mode = 'full';
      startTurn = 0;
    }
  }

  const turnsToRender = (mode === 'append') ? parsed.turns.slice(startTurn) : parsed.turns;
  const jobPayload = {
    sourceId: sourceId,
    title: baseName,
    model: parsed.model || '',
    mode: mode,
    startTurn: startTurn,
    expectedTc: expectedTc,
    existingPdfId: rec.p || '',
    part2PdfId: rec.p2 || '',
    webAppUrl: webAppUrl,
    turns: turnsToRender
  };

  const jobPath = 'jobs/' + sourceId + '.json';
  const existing = githubRequest_('GET', repo, '/contents/' + jobPath + '?ref=' + encodeURIComponent(branch), token, null, true);
  const body = {
    message: 'Queue PDF job: ' + baseName + ' (' + mode + ')',
    content: Utilities.base64Encode(Utilities.newBlob(JSON.stringify(jobPayload), 'application/json; charset=UTF-8').getBytes()),
    branch: branch
  };
  if (existing && existing.sha) body.sha = existing.sha;

  const res = githubRequest_('PUT', repo, '/contents/' + jobPath, token, body);
  if (res && res.content) {
    rec.h = newHashes;
    return true;
  }
  return false;
}

function triggerGitHubWorkflow_(repo, branch, token, workflowFile) {
  try {
    githubRequest_(
      'POST',
      repo,
      '/actions/workflows/' + encodeURIComponent(workflowFile) + '/dispatches',
      token,
      { ref: branch },
      true
    );
  } catch (e) {
    console.warn('Workflow dispatch warning: ' + e.message);
  }
}

// --- WEB APP RECEIVER (Called by render.py) ---
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
    const mode = (data.mode || 'full').toLowerCase();
    const fileId = data.fileId || '';
    const pdfB64 = data.pdfB64 || '';
    const sourceId = data.sourceId || '';
    const expectedTc = Number(data.expectedTc || 0);
    const title = data.title || 'AI Studio Chat';

    if (!pdfB64) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Missing pdfB64' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const pdfBytes = Utilities.base64Decode(pdfB64);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    let savedFile = null;

    if ((mode === 'append' || mode === 'replace') && fileId) {
      try {
        const existing = DriveApp.getFileById(fileId);
        if (!existing.isTrashed()) {
          const blob = Utilities.newBlob(pdfBytes, MimeType.PDF, existing.getName());
          Drive.Files.update({}, existing.getId(), blob);
          savedFile = existing;
        }
      } catch (err) {
        console.warn('Could not update existing PDF ' + fileId + ', creating new file: ' + err.message);
      }
    }

    if (!savedFile) {
      const targetName = (mode === 'new_part' ? title + ' (Part 2).pdf' : title + '.pdf');
      const existingByName = findFileInFolder_(pdfFolder, targetName);
      if (existingByName && mode !== 'new_part') {
        const blob = Utilities.newBlob(pdfBytes, MimeType.PDF, targetName);
        Drive.Files.update({}, existingByName.getId(), blob);
        savedFile = existingByName;
      } else {
        const blob = Utilities.newBlob(pdfBytes, MimeType.PDF, targetName);
        savedFile = pdfFolder.createFile(blob);
      }
    }

    if (sourceId) {
      const state = loadSyncState_();
      if (!state.files[sourceId]) state.files[sourceId] = {};
      if (mode === 'new_part') {
        state.files[sourceId].p2 = savedFile.getId();
      } else {
        state.files[sourceId].p = savedFile.getId();
      }
      if (expectedTc > 0) state.files[sourceId].pt = expectedTc;
      saveSyncState_(state);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: true, fileId: savedFile.getId() }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

// --- CHAT PARSING & TEXT CLEANING (FIXED FENCE PARSER) ---
function extractCleanChat_(rawJson) {
  try {
    const obj = JSON.parse(rawJson);
    const model = (obj.runSettings && obj.runSettings.model) ? obj.runSettings.model : '';
    const chunks = (obj.chunkedPrompt && Array.isArray(obj.chunkedPrompt.chunks))
      ? obj.chunkedPrompt.chunks
      : (Array.isArray(obj.chunks) ? obj.chunks : []);

    const turns = [];
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (!c || c.isThought) continue;
      let text = '';
      if (typeof c.text === 'string') {
        text = c.text;
      } else if (Array.isArray(c.parts)) {
        text = c.parts.map(function(p) { return (p && p.text) ? p.text : ''; }).join('');
      }
      text = cleanTextArtifacts_(text);
      if (!text) continue;

      const role = (c.role === 'model' || c.role === 'assistant') ? 'model' : 'user';
      if (turns.length > 0 && turns[turns.length - 1].role === role) {
        turns[turns.length - 1].text += '\n\n' + text;
      } else {
        turns.push({ role: role, text: text });
      }
    }

    if (turns.length > 0 && turns[turns.length - 1].role === 'user') {
      turns[turns.length - 1].text = stripTrailingPrompt_(turns[turns.length - 1].text);
      if (!turns[turns.length - 1].text) turns.pop();
    }
    return { model: model, turns: turns };
  } catch (e) {
    return null;
  }
}

function cleanTextArtifacts_(raw) {
  if (!raw) return '';

  // Step 1: CommonMark line-by-line fenced code extractor.
  // Never closes early on triple-backtick regexes embedded inside code lines.
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const codeBlocks = [];
  const rebuilt = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceBuf = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence) {
      const openMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2] || '';
        // CommonMark rule: backtick info string cannot contain backticks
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
        codeBlocks.push(fenceBuf.join('\n'));
        rebuilt.push('\uE000FENCE' + (codeBlocks.length - 1) + '\uE000');
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        fenceBuf = [];
      }
    }
```
