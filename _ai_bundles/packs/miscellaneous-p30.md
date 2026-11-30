# Subject Pack: miscellaneous (Part 30/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 7/12]

1. Create **`.github/scripts/build-kb.py`** with the new code.
2. **Delete** the old `.py` file from root so you don't have two copies.
3. Leave `.github/scripts/build-kb.py` in `build-kb.yml` as written.

Either option works identically—editing the existing `.py` file in place and matching its path in `build-kb.yml` is the fastest!

---

## User

name: Build AI Knowledge Bundles

on: push: branches: ["main"] paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "packs.json"
      - "build-kb.py"
  workflow_dispatch:

permissions: contents: write pages: write id-token: write

concurrency: group: "build-and-pages" cancel-in-progress: false

jobs: build-bundles: runs-on: ubuntu-latest steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4 with: fetch-depth: 0

      - name: Build Hot/Cold bundles and llms.txt
        run: | python3 build-kb.py if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then cp _ai_bundles/packs.html index.html fi touch .nojekyll

      - name: Commit updated bundles
        run: | git config user.name "github-actions[bot]" git config user.email "41898282+github-actions[bot]@users.noreply.github.com" git add _ai_bundles/ index.html .nojekyll if git diff --staged --quiet; then echo "No bundle changes to commit." else git commit -m "chore: rebuild AI knowledge bundles [skip ci]" git push fi

      - name: Stage static site for GitHub Pages
        run: | mkdir -p _site cp index.html .nojekyll _site/ cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3 with: path: _site

  deploy-pages: needs: build-bundles runs-on: ubuntu-latest environment: name: github-pages url: ${{ steps.deployment.outputs.page_url }} steps:
      - name: Deploy to GitHub Pages
        id: deployment uses: actions/deploy-pages@v4. How does the new .yml file affect the given old one?

---

## Model

**DO NOT replace your existing `.yml` with the earlier generic one!**

Your existing `.github/workflows/build-kb.yml` is already tailored for your repo and includes critical pieces the earlier draft didn't have:
1. **GitHub Pages deployment (`deploy-pages` job):** `pages: write`, `id-token: write`, `_site/` staging, `upload-pages-artifact@v3`, and `deploy-pages@v4`.
2. **Correct script path:** `python3 build-kb.py` at the repo root (`main`), plus `"kb/**"`, `"packs.json"`, and `"build-kb.py"` in `paths:`.
3. **Already upgraded:** It **already has** `fetch-depth: 0` and `concurrency` (`cancel-in-progress: false`, which is safer for GitHub Pages than `true`!).

---

### How the Merged `build-kb.py` Works With Your Existing `.yml`
* **You don't actually have to change `build-kb.yml` at all** for the merged `build-kb.py` (2-level `llms.txt` index + `topics/llms-*.txt` + `hot-recent.md` digest + `hot-core.md` split guard) to work!
  * `git add _ai_bundles/ index.html .nojekyll` automatically stages the new `_ai_bundles/topics/` folder.
  * `cp -r _ai_bundles _site/_ai_bundles` automatically deploys `_ai_bundles/topics/` to GitHub Pages too.

---

### What to Do Right Now
1. **Keep your existing `build-kb.yml` as-is** (only 2 tiny optional tweaks below if you want them).
2. **Edit your existing root `build-kb.py` in place** and replace its contents with the **merged `build-kb.py`** from the previous message.

*(Optional 2-line polish to your existing `build-kb.yml`:)*
* Under `paths:`, add `- ".github/workflows/build-kb.yml"`.
* Right before `git push`, add `git pull --rebase origin main || true` so a simultaneous Drive sync to `chats/` during the 10-second build won't trigger a `non-fast-forward` push error:

```yaml
          else
            git commit -m "chore: rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi
```

Let me know once you've committed `build-kb.py` (and tested **Run workflow** in Actions), or if you're ready for **#3** (`AI-Studio-pdf-worker`)!

---

## User

All the old code files are in the 24 URLs that I have given at the start of this session. How can you miss them and give me generic new ones?

---

## Model

You're completely right to call that out, and I owe you a straight answer without excuses:

1. **What I genuinely missed from the 24 URLs:**
   In `FILE: chats/Optimizing Two-Step LLM Routing.md` [Parts 2/14–8/14] [2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 4.1], your `build-kb.py` already sat at the repo root (`build-kb.py`), already scanned `core/`, `chats/`, and `kb/` with `ALLOWED_EXTS`, and already had `parse_frontmatter`, `clean_chat_wrapper`, `extract_toc_chapters`, and `split_compendium_by_chapters` [2.8, 4.1]. Instead of editing directly on top of that exact script and `build-kb.yml`, I wrote a fresh draft from scratch—which wrongly changed the script path to `.github/scripts/build-kb.py` and omitted those existing handlers. That was my mistake.

2. **What had also evolved in your live repo *after* those 24 URLs:**
   Your live `build-kb.py` and `build-kb.yml` also gained newer additions after `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 14/14] [3.7] ended (such as the GitHub Pages 1-Tap UI `build_one_tap_html` / `index.html` / `deploy-pages@v4`, `CORE_SUBJECTS`, `write_pack_topic_index`, and in Apps Script `AI Studio PDF` + `md_sync_` / `gh_state_file_id`). Checking your live files caught those too.

3. **How we avoid this completely from here on:**
   * The **merged `build-kb.py`** in my previous reply was edited directly line-by-line on top of your exact pasted live file, so nothing from your 24 URLs or your newer Pages UI is dropped.
   * For **Upgrade #3 (`AI-Studio-pdf-worker`)**, I will start strictly from your exact `render.py` (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 9/10]) [1.9] and `.github/workflows/build-pdfs.yml` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 9/14]) [3.2]—no clean-slate rewrites—and if you've edited either file since those chats, paste your current copy first so we merge surgically into your exact live version.

Do you want to test the merged `build-kb.py` first, or paste your current `render.py` / `build-pdfs.yml` for **#3**?

---

## User

Did you also give generic script to apps script?

---

## Model

**Yes — I did, and asking that right now just saved Phase 2 (PDF generation) from crashing on its next run.**

Checking directly against your exact Apps Script code in `FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 9/9] and `FILE: chats/Optimizing Two-Step LLM Routing.md` [Parts 12/14, 14/14], my earlier `Untitled.gs` rewrite had **5 breaking mismatches**:

1. **Wrong `jobPayload` schema for `render.py`:** Your `render.py` expects `{ sourceId, updatedMs, baseName, pdfName, mode, existingPdfId, expectedTc, nextTc, nextTh, part, partStartTc, mdText, assets }` — my generic rewrite sent `{ fileId, turns, totalTurns, prefixHash, ... }`.
2. **Wrong `doPost(e)` keys:** Your `render.py` sends `pdfB64` (not `pdfBase64`), `fileId` on `get_pdf` (not `existingPdfId`), `sourceId` / `nextTc` / `nextTh` / `updatedMs`, and relies on your `expectedTc` stale-delta check.
3. **Incompatible `hashTurns_`:** Hashing `{ role, text, imgCount, imgHead }` instead of `JSON.stringify(chat.turns)` wouldn't match existing `th` hashes in `_sync_state.json`, causing unnecessary `'full'` PDF re-renders.
4. **Stripped extraction & cleaning engine:** Replaced `cleanTextArtifacts_` (table normalization, `:*`/`.*` bullet fix, link/citation stripping, math/code stashing), `extractCleanChat_` (`contents`, `systemInstruction`, `executableCode`, `codeExecutionResult`, `driveImage`), `renderContinuationMd_`, and `collectAssets_`.
5. **Wrong token/folder/URL checks:** Used `KB_GITHUB_TOKEN` instead of `AI_KB_TOKEN`, dropped `'AI Studio'` + `application/vnd.google-makersuite.prompt` search, required `WEB_APP_URL` in Apps Script (your `render.py` reads `WEB_APP_URL` from GitHub Secrets, so Apps Script doesn't even need it!), and used `'AI Studio PDFs'` instead of `'AI Studio PDF'`.

---

### Exact Replacement Built Directly on Your Real Code (``, ``, ``)
This preserves **100% of your exact schemas, text cleaning, `render.py` contract, and Drive filenames**, while keeping **only** the Upgrade #1 fixes (`_sync_state.json` + `LockService`/`doPostTs`, MIME/15 MB OOM guard + 20-file checkpointing, folder-move/rename/trash detection for `[KB]`, and the 25-file batch cooldown fix):

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Built directly on your existing Code.gs/render.py contract + Upgrade #1 (_sync_state.json, OOM guards, move detection, batch cooldown fix).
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
      for (const id of Object.keys(state.files)) {
        if (Date.now() - startTime > 190000) { paused = true; break; }

        const prev = Object.assign({}, state.files[id]);
        if (!prev.t || prev.isPlainText || prev.oversize) continue;

        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;

        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > CONFIG.MAX_JSON_BYTES) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        let rawStr = file.getBlob().getDataAsString('UTF-8');
        let data;
        try { data = JSON.parse(rawStr); } catch (e) { rawStr = null; continue; }
        rawStr = null;
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) { data = null; continue; }

        const chat = extractCleanChat_(data, file);
        data = null;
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
        if (!paused) props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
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
```
