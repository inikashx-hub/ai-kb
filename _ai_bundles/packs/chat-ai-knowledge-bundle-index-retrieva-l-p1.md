# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 1/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 1/31]

# AI Knowledge Bundle Index Retrieva[KB]l

> **Model:** gemini-4-hydrogen | **Updated:** 2026-12-01 07:17 UTC

---

## User

Read every URL above via URL context and answer my question with exact FILE citations. These URLs are arranged temporally from 21 to 37 for the project I am working on. What should we do next?

---

## Model

### URL Context Status
I read **16 of the 17 URLs** in full (`miscellaneous-p21.md` through `miscellaneous-p33.md`, plus `miscellaneous-p35.md` through `miscellaneous-p37.md`). 
* **Gap (`miscellaneous-p34.md`):** `google:browse` returned an access error twice for `miscellaneous-p34.md` (`[3.2, 4.1]`), which sits between `[Part 10/14]` (`miscellaneous-p33.md`) and `[Part 12/14]` (`miscellaneous-p35.md`) of `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md`. Nothing below assumes unread content from `miscellaneous-p34.md`.

---

### Where Your Project Stands (Parts 21 → 37)
Across `p21`–`p37`, you added `[kb]`/`[core]` folder sync (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Parts 12/14–14/14]), migrated Apps Script state to Drive's `_sync_state.json` and restored the `render.py`-compatible script (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 1/14–8/14]), reviewed `AI-Studio-pdf-worker` upgrades ([Parts 8/14–9/14]), and designed the **2-level `llms.txt` + Packed Distillation + SBI PO 2027 Journey & Mistake Tracker** for `ai-kb` ([Parts 9/14–14/14]).

Here is **what to do next**, ordered so nothing breaks:

---

### 1. Stabilize & Patch Google Apps Script (`Untitled.gs`) First
1. **Confirm the PDF flood stop was run:**
   * Importing the 232 legacy May-2026 `md_sync_*` keys (which had no `p`/`pt`) caused Phase 2 to queue 38 old chats before hitting the 190s time guard and blocking Phase 3 (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]).
   * If you haven't already, run `stopPdfFloodAndRestoreBaseline()` once to settle legacy `md_sync_*` records (`rec.pt = rec.t`), cancel any unwanted 38-job workflow run in `AI-Studio-pdf-worker → Actions`, and confirm in **Executions** that `syncCleanMarkdown` returns to ~5–10s with `PDF queued: 0` and Phase 3 (`ai-kb synced`) running unblocked (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]).
2. **Verify deployment & clean up temporary helpers:**
   * Confirm **Deploy → Manage deployments** has a **New version** published for the `_sync_state.json`-aware `doPost(e)` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 7/14]), and delete temporary functions (`inspectExistingState`, `checkStateAndPdfs`, `migrateLegacyPropsAndUnlockUI`, `stopPdfFloodAndRestoreBaseline`) once verified (`[Part 4/14, Part 8/14]`).
3. **Fix the `cleanTextArtifacts_()` code-fence bug before syncing code-heavy chats:**
   * In `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 13/14] and `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14], `cleanTextArtifacts_()` uses `/```[\s\S]*?```|`[^`\n]+`/g` to stash fenced code blocks.
   * When a chat contains triple backticks inside a code string (such as `re.sub(r"^```(?:json)?...", ...)` in `distill.py`), that regex ends the fence early and treats the rest of the code as prose—collapsing lines and stripping `()`, `[0]`/`[1]`, and `https://...` URLs (visible directly in `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 9/14–10/14, 12/14–14/14]).
   * **Next fix:** Replace that regex in `cleanTextArtifacts_()` with a line-by-line fence parser (only opening/closing on lines starting with ```` ``` ````) so embedded regex/string backticks never break Markdown export.
4. **Remaining deferred Apps Script polish (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 1/14]):**
   * Batch Phase 2 PDF job pushes via Git Trees API (`1` commit per batch instead of `2N` commits) and add multi-part cleanup (`Part 1` trashing if an earlier-turn edit forces `mode = 'full'`).

---

### 2. Apply Pending Hardening Edits in `inikashx-hub/AI-Studio-pdf-worker`
Since you confirmed nothing changed in `AI-Studio-pdf-worker` since the prior day's setup (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/14]) and you already run `Squash Git History` weekly (`[Part 9/14]`):
1. **Patch `render.py` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 8/14–9/14]):**
   * Add `409`/`422`/`5xx` SHA-refresh retry + error logging in `delete_github_job`.
   * Add the `MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024` rollover guard in `main()` so an image-heavy `append` safely rolls over to `new_part` instead of hitting Apps Script's `doPost` memory ceiling.
2. **Patch `.github/workflows/build-pdfs.yml` (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]):**
   * Add the `Check for pending jobs` (`has_jobs`) early-exit check and clean `/tmp/apt-cache/partial` + `/tmp/apt-cache/lock` permissions (`chmod -R a+rX`).
3. **Harden your existing `Squash Git History` workflow (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]):**
   * Skip creating `.github/workflows/prune-history.yml`.
   * Add `concurrency: group: ai-studio-pdf-renderer` (`cancel-in-progress: false`) and replace `git push -f origin main` with `git push --force-with-lease=main:${{ github.sha }} origin main` so a weekly squash never collides with a live PDF run or overwrites a newly queued `jobs/*.json`.

---

### 3. Deploy the `ai-kb` Upgrade (2-Level Index + Distillation + SBI PO 2027 Tracker)
Since your repo is still running the **original `build-kb.py`** (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 9/14]), execute the rollout from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 12/14, 14/14]:
1. **Add `GEMINI_API_KEY`** under `inikashx-hub/ai-kb` → **Settings → Secrets and variables → Actions** (`[Part 14/14]`).
2. **Create `core/Mentor Profile.md`** (SBI PO Aug/Sep 2027 targets, Oliveboard/PracticeMock/Guidely/Smartkeeda platforms, and `[TRACK | ...]` coaching rule) (`[Part 12/14, Part 14/14]`).
3. **Create `distill.py`** (5-chat packed batching + `13s` pacing for 70–80 chats/day, 5-model Free-Tier cascade `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → offline fallback, generating `distilled/`, `tracker/journal.json`, `core/Weak Areas & Mistake Radar.md`, `core/Mock Scoreboard.md`, and `core/Preparation Timeline.md`) (`[Part 12/14, Part 14/14]`).
4. **Edit `build-kb.py` and `.github/workflows/build-kb.yml` in place** (adds 2-level `llms.txt` → `topics/llms-*.txt`, `distilled/` packs, `hot-recent.md` compact digest + inline summaries, `hot-core.md` >34 KB split, **Journey & Mistakes** tab in `index.html`, and runs `distill.py` before `build-kb.py`) (`[Part 12/14–14/14]`).
   * **Important warning:** **Do not copy-paste `distill.py`, `build-kb.py`, or `build-kb.yml` from `miscellaneous-p35.md`–`p37.md`!** Because of the `cleanTextArtifacts_()` fence bug above, those archived exports have broken syntax: `RAW_BASE = f""` (URL stripped), `TODAY = date.today` (empty `()` stripped), `known_chapters` / `hits` / `previews` (missing `[0]`/`[1]`), `(0?|1\d|2)` (corrupted regex), and collapsed single-line blocks (`FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 12/14–14/14]). Copy from your original chat session or request fresh, uncorrupted copies of those 3 files before committing.
5. **Run `Build AI Knowledge Bundles → Run workflow`** once to verify `distilled/`, `tracker/journal.json`, `_ai_bundles/topics/llms-*.txt`, and the **Journey & Mistakes** UI tab deploy cleanly (`[Part 14/14]`).
6. **Optional cleanup:** Check whether you want to keep both `chats/Optimizing Two-Step LLM Routing.md` (`p21`–`p23`) and `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` (`p24`–`p37`), and consider creating a `Mock Score Log [core]` chat in Drive + pasting the `core/Mentor Profile.md` coaching protocol into your subject chats' System Instructions (`[Part 12/14, Part 14/14]`).

If you'd like, tell me which step you want to execute first—I can immediately output **clean, syntax-verified, ready-to-paste code** for either **(A)** the `cleanTextArtifacts_()` line-fence patch in `Untitled.gs`, **(B)** `AI-Studio-pdf-worker` (`render.py` + `build-pdfs.yml` + `squash-history.yml`), or **(C)** the uncorrupted `distill.py` + `build-kb.py` + `build-kb.yml` for `ai-kb`.

---

## User

Before execution; Right now, our architecture processes intra URL content nicely. I need it to process inter URLs through semantic also.

---

## Model

Pausing before execution is the right call. Right now, `ai-kb` routes and bundles purely by **Drive folder and chronology** (`_ai_bundles/packs/<subject>-pN.md`, `_ai_bundles/topics/llms-<subject>.txt`, and `hot-recent.md` in `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 5/14, 12/14–14/14])—so each URL is an **intra-URL / intra-folder island**. That causes three blind spots:
1. Large catch-all folders like `miscellaneous` (37 packs) mix unrelated topics (`Apps Script`, `PDF Worker`, `Distillation`, `SBI PO Strategy`) with no topic-level URL routing.
2. Related discussions in different folders or dates (e.g., an Oliveboard DI error in `miscellaneous` vs. a ratio shortcut in `quant`, or `chats/Optimizing Two-Step LLM Routing.md` vs. `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) never link to one another.
3. `distill.py` summarizes chats independently without synthesizing cross-chat patterns across URLs.

Because your KB is a **static GitHub Pages / `raw.githubusercontent.com` repo** queried via **AI Studio URL Context**, we can build **inter-URL semantic processing at build time** (in GitHub Actions) without needing a vector database and without draining your `~20 RPD` `gemini-4-hydrogen` generation quota.

---

### Proposed Inter-URL Semantic Architecture (4 Static Layers)

#### 1. Incremental Semantic Vectors (`tracker/embeddings.json`) — Separate Free-Tier Quota
* **What gets embedded:** Only each file's **distilled summary + title + topic/error tags** (~150–250 tokens per chat) plus `core/*.md` and `kb/` chapter summaries—never raw multi-MB chat logs.
* **Model & Quota:** Uses **`gemini-embedding-001`** (`outputDimensionality: 768` via Matryoshka scaling, `2,048` max input tokens) ``. Its Free Tier sits on a **separate quota pool** from text generation (`100 RPM`, `30,000 TPM`, `1,000 RPD`) ``. At **70–80 chats/day**, embedding distilled summaries uses ~15K tokens/day (~4 batched `batchEmbedContents` calls), and `content_sha1` caching means existing files cost **0 calls** on future runs.
* **Zero-API Deterministic Fallback:** If `GEMINI_API_KEY` is absent or rate-limited, a pure-Python **TF-IDF + concept-tag cosine vector** fallback computes links locally with zero extra dependencies.
* **Compact Storage:** Vectors are stored compactly (base64 `float16` or quantized `int8`—~1.5 KB/doc, so 1,000 docs ≈ ~1.5 MB) to avoid bloating git history.

#### 2. Inter-URL Semantic Graph & In-File Backlinks (`tracker/semantic_graph.json`)
* Every build computes cross-repo cosine similarity (boosted by shared `[TRACK]` topic/error tags and filtering out same-chat multi-part neighbors so `Part 12` doesn't waste slots pointing only to `Part 13`).
* **Direct Inter-URL Injection into Files:** `build-kb.py` injects a compact `## 🔗 Semantically Related URLs` block at the top of every `_ai_bundles/packs/<subject>-pN.md` and `distilled/<subject>/<file>.md`, containing the exact `https://raw.githubusercontent.com/...` URLs and similarity reasons for its **top 5 cross-pack / cross-subject matches**.
  * *Why this matters for URL Context:* Giving Gemini **any single URL** automatically exposes the exact semantic neighbor URLs it should fetch next or reference across folders.
* **Cross-URL Duplicate / Evolution Flags:** Pairs with similarity `>= 0.90` across folders (such as `chats/Optimizing Two-Step LLM Routing.md` vs. `chats/miscellaneous/Optimizing Two-Step LLM Routing.md`) are flagged in `semantic_graph.json` and `llms-semantic.txt` so you don't burn context window on superseded copies.

#### 3. Cross-Folder Semantic Routing & Synthesis (`llms-semantic.txt` + `_ai_bundles/semantic/*.md`)
* **Cluster across ALL folders:** Greedy/agglomerative cosine clustering groups semantically related URLs regardless of which Drive folder they came from (e.g., separating `miscellaneous-p1..p37` into distinct `Apps Script Sync`, `PDF Worker Hardening`, and `SBI PO Tracker` clusters).
* **`_ai_bundles/llms-semantic.txt` (linked at the top of root `llms.txt`):** Acts as a **2nd routing axis** alongside `topics/llms-<subject>.txt`—when you paste `llms.txt`, Gemini can route by **meaning/concept** across folders instead of folder guesses.
* **Virtual Semantic Packs (`_ai_bundles/semantic/<cluster-slug>.md`, `< 34 KB` each):** Each active cluster gets a compact semantic pack combining the distilled notes of its member chats + direct `raw.githubusercontent.com` URLs to the full source packs.
* **Cross-URL Meta-Synthesis (`core/Semantic Synthesis.md`):** Optional **1 generation call per workflow run** over the top 3–5 active clusters with new chats synthesizes multi-chat trends (e.g., *"Across 6 DI chats in Quant + Oliveboard Mocks, errors shifted from ratio conversion to 2-step approximation"*).

#### 4. GitHub Pages UI (`index.html`) — Semantic Explorer & 1-Tap Cluster Bundles
* Adds a **`🧠 Semantic Clusters`** view alongside `Packs`, `Distilled`, and `Journey & Mistakes`.
* Every pack/distilled/mistake card shows its **Top-5 Semantically Related URLs** (across folders) with a **"Copy Semantic Bundle (Top-5 URLs)"** button for one-tap pasting into Google AI Studio.
* Includes a **lightweight client-side search index** (`_ai_bundles/search-index.json`) in `index.html` so typing a concept/error instantly ranks matching URLs + their cross-linked neighbors directly in your browser.

---

### Clean Pipeline Execution Order (`build-kb.yml`)
1. `distill.py` → Distills new/updated chats (`5 chats/call`, `<=16` calls) → updates `distilled/`, `tracker/journal.json`, and `core/` trackers.
2. `semantic.py` *(new modular script)* → Incrementally embeds changed summaries (`gemini-embedding-001` `` + TF-IDF fallback) → updates `tracker/embeddings.json`, `tracker/semantic_graph.json`, and optional `core/Semantic Synthesis.md`.
3. `build-kb.py` → Generates subject packs (now with `## 🔗 Semantically Related URLs` headers), `llms.txt` + `topics/llms-*.txt` + `llms-semantic.txt` + `_ai_bundles/semantic/*.md`, `hot-recent.md`, `search-index.json`, and the upgraded `index.html`.

---

### Two Quick Confirmations Before I Generate the Clean Files
1. **Architecture layout:** Should I keep the semantic engine in its own clean **`semantic.py`** module (called between `distill.py` and `build-kb.py` in `build-kb.yml`) so each stage stays easy to debug? *(Recommended)*
2. **Scope of synthesis:** Do you want the **1-call/run Cross-URL Synthesis (`core/Semantic Synthesis.md`)** enabled by default, or embeddings + cross-URL linking + semantic packs only (saving that 1 generation call/run)?

Once you confirm (or say "go ahead with recommended defaults"), I will output the **complete, uncorrupted, ready-to-commit files** for:
* Apps Script `cleanTextArtifacts_()` fence-fix patch (`Untitled.gs`)
* `AI-Studio-pdf-worker` patches (`render.py`, `build-pdfs.yml`, `squash-history.yml`)
* `ai-kb` (`core/Mentor Profile.md`, `distill.py`, `semantic.py`, `build-kb.py`, `.github/workflows/build-kb.yml`).

---

## User

Go ahead with the recommended defaults. But, give me complete code files.

---

## Model

Below are the **complete, ready-to-commit files** implementing the approved defaults across your stack:

* **Google Apps Script (`Untitled.gs`):** Full schema-compatible script from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 7/14–8/14], with the **`cleanTextArtifacts_()` CommonMark fence-parser fix** so code blocks containing backtick regexes never corrupt exports again.
* **`inikashx-hub/AI-Studio-pdf-worker`:** Complete `.github/workflows/squash-history.yml` (pasted in full in [Part 9/14]) plus the exact surgical patches for `render.py` and `.github/workflows/build-pdfs.yml` *(the full originals of those two files reside in pre-`p21` packs not included in your URL list, so I am not guessing unseen Playwright lines; paste those two if you want full merged files)*.
* **`inikashx-hub/ai-kb`:** Complete `core/Mentor Profile.md`, `.github/scripts/distill.py`, `.github/scripts/semantic.py` (**new inter-URL semantic engine** using `gemini-embedding-001` + TF-IDF fallback, cross-folder clustering, duplicate detection, and 1-call `core/Semantic Synthesis.md`), `.github/scripts/build-kb.py` (with `## 🔗 Semantically Related URLs` headers in packs/distilled files, `llms-semantic.txt`, `_ai_bundles/semantic/*.md`, 2-level `llms.txt`, `hot-recent.md`, `search-index.json`, and 4-tab `index.html`), and `.github/workflows/build-kb.yml`.

---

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
```
