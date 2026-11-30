# Subject Pack: miscellaneous (Part 27/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 4/12]

```javascript
      const f = fit.next();
      if (f.isTrashed()) continue;
      const sz = f.getSize();
      totalBytes += sz;
      sizes.push({ name: f.getName(), sz: sz });
    }
  }
  sizes.sort(function(a, b) { return b.sz - a.sz; });

  Logger.log('ScriptProperties total keys: ' + keys.length);
  Logger.log('Prefix counts: ' + JSON.stringify(prefixCounts));
  Logger.log('Non-file keys: ' + nonSecretKeys.join(' | '));
  Logger.log('AI Studio Markdown files: ' + countFolder(CONFIG.MARKDOWN_FOLDER_NAME));
  Logger.log('AI Studio PDFs files: ' + countFolder(CONFIG.PDF_FOLDER_NAME));
  Logger.log('Total source MB (726 files): ' + (totalBytes / (1024 * 1024)).toFixed(1) + ' MB');
  Logger.log('Top 5 largest: ' + sizes.slice(0, 5).map(function(x) {
    return x.name + ' (' + (x.sz / (1024 * 1024)).toFixed(2) + ' MB)';
  }).join(', '));
}
```

*(Also check line 1 of `Untitled.gs`—if old functions from before are still above `const CONFIG`, let me know.)*

---

## Model

That already caught one huge culprit: you have **240.7 MB** across 726 files, including large **`.pdf` ebooks** (`Tolkien...pdf`, `war-peace.pdf`, `797The-Count-of-Monte-Cristo.pdf`) sitting inside the source folders—the new `isAllowedSourceFile_` filter now skips those, which prevented the crash before!

However, the **top 5 lines** of the Execution Log scrolled out of view above `Total source MB`. Could you hide the keyboard and scroll up in the Execution Log (or re-run `inspectExistingState`) to screenshot those top 5 lines:
* `ScriptProperties total keys`
* `Prefix counts`
* `Non-file keys`
* `AI Studio Markdown files`
* `AI Studio PDFs files`

*(Once I see those numbers, I'll know whether your old script used a different `last_scan` / `sync_` key name or if we just need a per-run file/MB cap so the remaining files process smoothly in safe chunks without hitting memory limits.)*

---

## User

function inspectExistingState { const props = PropertiesService.getScriptProperties; const keys = props.getKeys; const prefixCounts = {}; const nonSecretKeys = [];

  for (let i = 0; i < keys.length; i++) { const k = keys[i]; if (/token|secret|url/i.test(k)) { nonSecretKeys.push(k + ' [MASKED]'); continue; } const m = k.match(/^([a-zA-Z0-9]+_)/); const prefix = m ? m : k; prefixCounts[prefix] = (prefixCounts[prefix] || 0) + 1; if (!/^[a-zA-Z0-9]+_[A-Za-z0-9_-]{15,}$/.test(k)) { nonSecretKeys.push(k + ' = ' + String(props.getProperty(k) || '').substring(0, 60)); } }

  function countFolder(name) { const it = DriveApp.getFoldersByName(name); if (!it.hasNext) return 0; const f = it.next.getFiles; let n = 0; while (f.hasNext) { if (!f.next.isTrashed) n++; } return n; }

  const src = getSourceFolders_; let totalBytes = 0; const sizes = []; for (let i = 0; i < src.folders.length; i++) { const fit = src.folders[i].folder.getFiles; while (fit.hasNext) { const f = fit.next; if (f.isTrashed) continue; const sz = f.getSize; totalBytes += sz; sizes.push({ name: f.getName, sz: sz }); } } sizes.sort(function(a, b) { return b.sz - a.sz; });

  Logger.log('ScriptProperties total keys: ' + keys.length); Logger.log('Prefix counts: ' + JSON.stringify(prefixCounts)); Logger.log('Non-file keys: ' + nonSecretKeys.join(' | ')); Logger.log('AI Studio Markdown files: ' + countFolder(CONFIG.MARKDOWN_FOLDER_NAME)); Logger.log('AI Studio PDFs files: ' + countFolder(CONFIG.PDF_FOLDER_NAME)); Logger.log('Total source MB (726 files): ' + (totalBytes / (1024 * 1024)).toFixed(1) + ' MB'); Logger.log('Top 5 largest: ' + sizes.slice(0, 5).map(function(x) { return x.name + ' (' + (x.sz / (1024 * 1024)).toFixed(2) + ' MB)'; }).join(', ')); }

---

## Model

It looks like your clipboard pasted the function code instead of the Execution Log output!

You don't even have to re-run it if it's still saved in history:
* Tap the **Executions** icon (the list/clock icon in the far-left sidebar) → tap the `inspectExistingState` run → screenshot the **top lines** (`ScriptProperties total keys`, `Prefix counts`, `Non-file keys`, `AI Studio Markdown files`, `AI Studio PDFs files`).

*(Or if you prefer to re-run it so everything fits on one mobile screen without scrolling, just comment out/delete the last `Top 5 largest` `Logger.log(...)` line and run `inspectExistingState` again.)*

---

## Model

Awesome—the Executions list shows two great things already:
1. Your time-driven `syncCleanMarkdown` finished catching up in two runs (`123s` at 8:45 AM → `87s` at 9:00 AM → **`5.87s` at 9:15 AM**) with **zero OOM errors**, and `last_kb_dispatch_ts` already updated (`ai-kb` Phase 3 ran!).
2. **However**, your logs revealed **3 important clues** from your older script:
   * `ScriptProperties` still has **`gh_state_file_id = 1aL_Xz6U0PDV_nzkky0rgVHf1FztE4EIB`** (plus 232 old `md_` keys and 2 other `gh_` keys).
   * **`AI Studio PDFs files: 0`** (either your PDFs live in a differently-named folder, or PDFs aren't dispatching yet).
   * Neither `WEB_APP_URL` nor `KB_GITHUB_TOKEN` appears in `ScriptProperties` (`Non-file keys`).

Run this tiny **1-screen** check so we see what `gh_state_file_id` holds, where any PDFs live, and whether `CONFIG.WEB_APP_URL` is configured:

```javascript
function checkStateAndPdfs() {
  const props = PropertiesService.getScriptProperties();
  const stateId = props.getProperty('sync_state_file_id_v2');
  const oldStateId = props.getProperty('gh_state_file_id');

  function summarizeJsonFile(id, label) {
    if (!id) return Logger.log(label + ': none');
    try {
      const f = DriveApp.getFileById(id);
      const obj = JSON.parse(f.getBlob().getDataAsString());
      const files = obj.files || obj;
      const keys = Object.keys(files);
      const sample = keys.length ? JSON.stringify(files[keys[0]]).substring(0, 140) : '{}';
      Logger.log(label + ' (' + f.getName() + '): ' + keys.length + ' entries | sample: ' + sample);
    } catch (e) {
      Logger.log(label + ' err: ' + e);
    }
  }

  summarizeJsonFile(stateId, 'NEW _sync_state');
  summarizeJsonFile(oldStateId, 'OLD gh_state_file_id');

  const pdfFolders = DriveApp.searchFolders("trashed = false and title contains 'PDF'");
  const pfList = [];
  while (pdfFolders.hasNext()) {
    const pf = pdfFolders.next();
    let cnt = 0;
    const it = pf.getFiles();
    while (it.hasNext()) { if (!it.next().isTrashed()) cnt++; }
    pfList.push(pf.getName() + ' (' + cnt + ')');
  }

  const ghKeys = props.getKeys().filter(function(k) { return k.indexOf('gh_') === 0; });
  Logger.log('gh_* keys: ' + ghKeys.join(', '));
  Logger.log('PDF folders: ' + (pfList.join(' | ') || 'None'));
  Logger.log('WEB_APP_URL set: ' + Boolean(props.getProperty('WEB_APP_URL') || (CONFIG.WEB_APP_URL && CONFIG.WEB_APP_URL.indexOf('PASTE_') === -1)));
}
```

Paste and run `checkStateAndPdfs`, then share the Cloud logs screenshot!

---

## Model

That 2-second check caught **two critical configuration mismatches** before anything went wrong:

1. **Wrong PDF folder name (`0` vs `119` files):**
   * Your existing 119 PDFs live in **`AI Studio PDF`** (singular), while `CONFIG.PDF_FOLDER_NAME` had `'AI Studio PDFs'` (plural, empty).
2. **`WEB_APP_URL set: false`:**
   * Because `WEB_APP_URL` wasn't pasted into `CONFIG` or Script Properties, Phase 2 (PDF rendering) is currently paused.
3. **Good news on state:**
   * `NEW _sync_state` and `OLD gh_state_file_id` both point to the exact same `_sync_state.json` (`120` entries), so your existing state records are intact!

---

### 3 Quick Fixes to Complete Setup

1. **Fix the PDF folder name in `Untitled.gs`:**
   * Change line 10 from:
     ```javascript
     PDF_FOLDER_NAME: 'AI Studio PDFs',
     ```
     to:
     ```javascript
     PDF_FOLDER_NAME: 'AI Studio PDF',
     ```
   * *(Tap **Save**.)*

2. **Re-deploy & copy your Web App URL:**
   * Tap **Deploy → Manage deployments**.
   * Copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
   * Tap the **Edit (pencil) icon → Version: New version → Deploy** *(required so the live Web App uses the new `_sync_state.json` `doPost` handler)*.

3. **Save `WEB_APP_URL` in Script Properties (recommended so code edits never wipe it):**
   * Tap **Project Settings (gear icon) → Script Properties → Add script property**:
     * **Property:** `WEB_APP_URL`
     * **Value:** paste your `https://script.google.com/macros/s/.../exec` URL → **Save**.

---

### Cleanup & Final Test
* *(Optional)* In Google Drive, trash the empty **`AI Studio PDFs`** folder (keep **`AI Studio PDF`** with your 119 files), and you can delete the temporary `inspectExistingState` / `checkStateAndPdfs` functions when ready.
* Select **`syncCleanMarkdown`** and tap **Run** once (or wait for the next 15-min trigger), then check **Executions → Cloud logs** to confirm Phase 2 either skips already-synced PDFs or queues only recent updates.

Once Upgrade #1 is humming cleanly, let me know if you want to move to **#2** (`2-level llms.txt index + hot-recent.md compact digest + build-kb.yml concurrency`) or **#3** (`ghcr.io container + batched PDF job push/delete + Git history squash`)!

---

## Model

Aha—that screenshot explains everything!

1. Your older script used the **`md_sync_`** prefix (232 keys), whereas our migrator only looked for `gh_sync_`.
2. Because `241 > 50` keys remain in Script Properties, Apps Script locks the **Script Properties** UI to **read-only**, which stops you from adding `WEB_APP_URL` there until those legacy keys are cleared.

---

### Step 1: Migrate `md_sync_*` & Unlock Script Properties UI
Paste this function temporarily (at the bottom of `Untitled.gs` or in your helper file), select **`migrateLegacyPropsAndUnlockUI`**, and tap **Run**:

```javascript
function migrateLegacyPropsAndUnlockUI() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.MARKDOWN_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let state = JSON.parse(stateFile.getBlob().getDataAsString());
    if (!state || typeof state !== 'object') state = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} };
    if (!state.files) state.files = {};

    const allProps = props.getProperties();

    // Preserve old PDF dispatch timestamp if not yet set under the new key
    if (!allProps[CONFIG.DISPATCH_STATE_KEY] && allProps.gh_last_pdf_dispatch_ms) {
      props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(allProps.gh_last_pdf_dispatch_ms));
    }

    const keysToDelete = [];
    let mergedCount = 0;

    for (const key in allProps) {
      if (key.indexOf('md_sync_') === 0 || key.indexOf('gh_sync_') === 0) {
        const fileId = key.substring(8);
        try {
          const oldRec = JSON.parse(allProps[key]);
          if (oldRec && typeof oldRec === 'object') {
            const curr = state.files[fileId];
            if (!curr) {
              state.files[fileId] = oldRec;
            } else {
              // Merge without overwriting newer fields already in _sync_state.json
              const next = Object.assign({}, oldRec, curr);
              if ((oldRec.t || 0) > (curr.t || 0)) {
                next.t = oldRec.t;
                next.m = oldRec.m || curr.m;
              } else {
                next.m = curr.m || oldRec.m;
              }
              if ((oldRec.pt || 0) > (curr.pt || 0)) {
                next.p = oldRec.p || curr.p;
                next.pt = oldRec.pt;
              } else {
                next.p = curr.p || oldRec.p;
              }
              state.files[fileId] = next;
            }
            mergedCount++;
          }
          keysToDelete.push(key);
        } catch (_) {}
      } else if (
        key === 'gh_state_file_id' ||
        key === 'gh_last_scan_ms' ||
        key === 'gh_last_kb_dispatch_ms' ||
        key === 'gh_last_pdf_dispatch_ms' ||
        key === 'kb_tracked_ids_v1'
      ) {
        keysToDelete.push(key);
      }
    }

    state.version = 2;
    state.migratedFromProps = true;
    stateFile.setContent(JSON.stringify(state));

    // Verify Drive readback before deleting ScriptProperties keys
    const verify = JSON.parse(DriveApp.getFileById(stateFile.getId()).getBlob().getDataAsString());
    if (!verify || !verify.files) {
      throw new Error('Verification readback failed; aborting deletion.');
    }

    for (let i = 0; i < keysToDelete.length; i++) {
      props.deleteProperty(keysToDelete[i]);
    }

    Logger.log('Merged/imported md_sync_/gh_sync_ records: ' + mergedCount);
    Logger.log('Deleted legacy keys: ' + keysToDelete.length);
    Logger.log('Total tracked files in _sync_state.json: ' + Object.keys(verify.files).length);
    Logger.log('Remaining ScriptProperties keys: ' + props.getKeys().length);
  } finally {
    lock.releaseLock();
  }
}
```

---

### Step 2: Finish Setup (Once Remaining Keys Drops Below 50)
1. Confirm **`PDF_FOLDER_NAME: 'AI Studio PDF'`** is saved in `Untitled.gs` (singular, without `s`), and delete any temporary helper functions/files once done.
2. **Deploy → Manage deployments**:
   * Copy your **Web app URL** (`https://script.google.com/macros/s/.../exec`).
   * Tap **Edit (pencil) → Version: New version → Deploy**.
3. **Refresh the browser tab**, open **Project Settings (gear) → Script Properties** (now unlocked!) → **Add script property**:
   * **Property:** `WEB_APP_URL`
   * **Value:** paste your `/exec` URL → **Save**.
4. Run **`syncCleanMarkdown`** once and check **Executions** to verify everything runs cleanly.

---

## Model

**Upgrade #1 is live and running cleanly!**
* `migrateLegacyPropsAndUnlockUI` completed (`39.75 s`), and your subsequent `syncCleanMarkdown` runs finished in **3.3 s – 5.3 s** (`Completed` with zero errors — meaning nothing got stuck or re-rendered).
* *(Note: "No logs are available" on the `9:51:05 AM` run simply means nothing was queued/changed during that run, or Cloud Logs hadn't flushed the empty log yet.)*

### Quick Final Sanity Check (30 Seconds)
Just make sure these 3 items are checked off before moving on:
1. Tap the **`migrateLegacyPropsAndUnlockUI`** row (`9:45:27 AM`) in **Executions** if you want to confirm `Remaining ScriptProperties keys` dropped below `10`.
2. In **Project Settings → Script Properties**, verify **`WEB_APP_URL`** is saved (alongside `GITHUB_TOKEN`, `CALLBACK_SECRET`, etc.), and confirm **`CONFIG.PDF_FOLDER_NAME`** in `Untitled.gs` is **`'AI Studio PDF'`**.
3. In **Deploy → Manage deployments**, confirm you deployed a **New version** after updating `Untitled.gs` (and delete the temporary `inspectExistingState` / `checkStateAndPdfs` / `migrateLegacyPropsAndUnlockUI` functions whenever convenient).

---

Ready for **#2** (`ai-kb`: **2-level `llms.txt` index** + **compact `hot-recent.md` digest** + **`build-kb.yml` `concurrency:`**) or **#3** (`AI-Studio-pdf-worker`: **pre-built `ghcr.io` container** + **batched PDF job push/delete** + **Git history pruning**)?

---

## User

2

---

## Model

Here is **Upgrade #2** for **`inikashx-hub/ai-kb`** — zero third-party Python dependencies, backwards-compatible with your existing `chat-<slug>-pN.md` / `<topic>-pN.md` / `packs.json` setup (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]) [4.1], and strictly capped below AI Studio URL Context's ~35–40 KB truncation ceiling (`[Part 6/14, Part 8/14]`) [2.7, 4.1].

### What Upgrade #2 Fixes
1. **2-Level `llms.txt` Index + Auto-Sharding:**
   * `_ai_bundles/llms.txt` becomes a tiny **Master Directory** (`<= 30 KB`) listing Tier 1 URLs (`hot-core.md`, `hot-recent.md`), routing rules, and each topic's sub-index (`_ai_bundles/topics/llms-<topic>.txt`) (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]) [4.1].
   * Each `_ai_bundles/topics/llms-<topic>.txt` is capped at `30 KB` (and auto-shards to `llms-<topic>-1.txt`, `llms-<topic>-2.txt` if a single folder grows huge), while indexing **every chat inside multi-chat Cold bundles** (not just the first 10 prompts across the whole bundle).
2. **Fixes Empty `hot-recent.md` on 10k-Token Chats:**
   * Instead of silently dropping recent files `> 25 KB` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 7/14, Part 8/14]) [2.8, 4.1], `hot-recent.md` (`<= 32 KB`) now builds a **Compact Recent Activity Digest** for all files updated in the last 14 days (title, path, date, Pack + Cold URLs, and top User prompts), plus full inline text for small notes (`<= 8 KB`) if space remains.
3. **Code-Fence-Safe Splitting + `hot-core.md` Overflow Guard:**
   * Splits oversized files cleanly at headings/paragraphs/lines (`<= 34 KB`), preserves `[Context: ...]` breadcrumbs, closes/reopens ` ``` ` code fences if split mid-block, and auto-splits `hot-core.md` into `hot-core-p2.md` if `core/` ever exceeds 34 KB.
   * Omits volatile generation timestamps so unchanged Cold/Pack files produce **zero unnecessary Git diffs**.
4. **Hardened `build-kb.yml` Workflow:**
   * Adds `concurrency:` (prevents `git push` collisions), `fetch-depth: 0` (fixes `git log` dates for plain `.md` notes), `- "packs.json"` path trigger (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]) [4.1], and `git pull --rebase` retry protection.

---

### File 1: `.github/scripts/build-kb.py`
*(If your repo keeps this at `scripts/build-kb.py` instead of `.github/scripts/build-kb.py`, place it at your existing path and match that line in `build-kb.yml`.)*

```python
#!/usr/bin/env python3
"""
ai-kb Bundle Builder (Tiered Hybrid + 2-Level Index + Static 1-Turn Packs)
Zero external dependencies (Python 3 stdlib only).
"""

import datetime
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Dict, List, Optional, Tuple

GITHUB_OWNER = os.environ.get("KB_GITHUB_OWNER", "inikashx-hub")
GITHUB_REPO = os.environ.get("KB_GITHUB_REPO", "ai-kb")
GITHUB_BRANCH = os.environ.get("KB_GITHUB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/{GITHUB_BRANCH}"

CORE_DIR = Path("core")
CHATS_DIR = Path("chats")
PACKS_CONFIG_FILE = Path("packs.json")

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"

MAX_BUNDLE_BYTES = 34_000       # Safe ceiling below ~35-40 KB URL-Context truncation
MAX_INDEX_BYTES = 30_000        # Safe ceiling for llms.txt & llms-<topic>.txt
MAX_RECENT_DAYS = 14
MAX_RECENT_TOTAL_BYTES = 32_000
MAX_RECENT_INLINE_BYTES = 8_000
URL_LIMIT_WARN = 20

def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))

def sanitize_slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "untitled"

def truncate_chars(text: str, limit: int = 140) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 3].rstrip() + "..."

def get_git_updated_ts(path: Path) -> Optional[int]:
    try:
        out = subprocess.check_output(
            ["git", "log", "-1", "--format=%ct", "--", path.as_posix()],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out.isdigit():
            return int(out)
    except Exception:
        pass
    return None

def parse_updated_info(path: Path, text: str) -> Tuple[str, int]:
    # Prefer explicit **Updated:** YYYY-MM-DD or frontmatter updated: YYYY-MM-DD
    m = re.search(r"(?:\*\*Updated:\*\*|^updated:)\s*(\d{4}-\d{2}-\d{2})", text, re.MULTILINE | re.IGNORECASE)
    if m:
        date_str = m.group(1)
        try:
            dt = datetime.datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
            return date_str, int(dt.timestamp())
        except ValueError:
            pass

    git_ts = get_git_updated_ts(path)
    if git_ts is not None:
        dt = datetime.datetime.fromtimestamp(git_ts, tz=datetime.timezone.utc)
        return dt.strftime("%Y-%m-%d"), git_ts

    stat_ts = int(path.stat().st_mtime)
    dt = datetime.datetime.fromtimestamp(stat_ts, tz=datetime.timezone.utc)
    return dt.strftime("%Y-%m-%d"), stat_ts

def extract_doc_info(path: Path, text: str, is_chat: bool) -> dict:
    rel_posix = path.as_posix()
    lines = text.splitlines()

    title = path.stem
    for ln in lines[:20]:
        m = re.match(r"^#\s+(.+)$", ln.strip())
        if m:
            title = m.group(1).strip()
            break

    # Extract headings excluding ## User / ## Model
    headings: List[str] = []
    for ln in lines:
        m = re.match(r"^#{2,3}\s+(.+)$", ln.strip())
        if m:
            h = m.group(1).strip()
            if h.lower() not in ("user", "model"):
                headings.append(h)

    # Extract User prompts cleanly for chats
    prompts: List[str] = []
    if is_chat:
        raw_prompts = re.findall(
            r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
            text,
            flags=re.MULTILINE | re.DOTALL,
        )
        seen_p = set()
        for p in raw_prompts:
            snippet = truncate_chars(p, 130)
            if snippet and snippet not in seen_p:
                seen_p.add(snippet)
                prompts.append(snippet)
                if len(prompts) >= 3:
                    break

    # Fallback preview snippet
    preview = ""
    if prompts:
        preview = prompts[0]
    else:
        for ln in lines:
            s = ln.strip()
            if not s or s.startswith("#") or s.startswith("**Updated:**") or s == "---":
                continue
            preview = truncate_chars(s, 130)
            break

    updated_str, updated_ts = parse_updated_info(path, text)
    parts = path.parts
    if is_chat:
        topic = sanitize_slug(parts[1]) if len(parts) >= 3 else "general-chats"
    else:
        topic = "core"

    return {
        "path": path,
        "rel": rel_posix,
        "title": title,
        "is_chat": is_chat,
        "topic": topic,
        "updated": updated_str,
        "updated_ts": updated_ts,
        "size": utf8_len(text),
        "text": text,
        "headings": list(dict.fromkeys(headings))[:6],
        "prompts": prompts,
        "preview": preview,
    }

def split_utf8_safe(text: str, max_bytes: int) -> List[str]:
    raw = text.encode("utf-8")
    out: List[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        slice_bytes = raw[pos : pos + step]
        piece = slice_bytes.decode("utf-8", errors="ignore")
        consumed = len(piece.encode("utf-8"))
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out

def split_markdown_cleanly(rel_path: str, title: str, text: str, max_bytes: int) -> List[str]:
    """
    Splits Markdown into chunks strictly <= max_bytes UTF-8, preserving heading context
    and balancing ``` code fences if forced to split inside a long code block. """ header_overhead = 220 budget = max(4_000, max_bytes - header_overhead) if utf8_len(text) <= max_bytes: return [text]

    lines = text.splitlines(keepends=True) chunks: List[str] = [] buf: List[str] = [] buf_bytes = 0 current_heading = "" open_fence: Optional[str] = None

    def flush_chunk(is_continuation: bool) -> None: nonlocal buf, buf_bytes if not buf: return body = "".join(buf).rstrip if open_fence is not None: body += "\n```"
        chunks.append(body)
        buf = []
        buf_bytes = 0
        if is_continuation:
            ctx = f"[Context: {title} | {rel_path}" + (f" | {current_heading}" if current_heading else "") + "]\n\n"
            if open_fence is not None:
                ctx += f"```{open_fence}\n" buf.append(ctx) buf_bytes = utf8_len(ctx)

    for ln in lines: stripped = ln.strip if open_fence is None: m_head = re.match(r"^(#{1,3}\s+.+)$", stripped) if m_head and m_head.group(1).lower not in ("## user", "## model"): current_heading = m_head.group(1)

        ln_bytes = utf8_len(ln) if ln_bytes > budget: if buf: flush_chunk(is_continuation=True) for piece in split_utf8_safe(ln, budget): ctx = f"[Context: {title} | {rel_path}]\n\n" if chunks else "" if open_fence is not None: ctx += f"```{open_fence}\n"
                chunk_body = (ctx + piece).rstrip()
                if open_fence is not None:
                    chunk_body += "\n```" chunks.append(chunk_body) continue

        if buf_bytes + ln_bytes > budget and buf: flush_chunk(is_continuation=True)

        buf.append(ln) buf_bytes += ln_bytes

        # Update fence state AFTER appending line
        if stripped.startswith("```"):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        body = "".join(buf).rstrip()
        if body:
            chunks.append(body)

    total = len(chunks)
    if total == 1:
        return chunks

    labeled: List[str] = []
    for idx, body in enumerate(chunks, start=1):
        prefix = f"<!-- FILE: {rel_path} [Part {idx}/{total}] -->\n"
        labeled.append(prefix + body)
    return labeled

def pack_docs_into_parts(docs: List[dict], max_bytes: int) -> List[Tuple[str, List[dict]]]:
    """
    Packs a list of docs into <= max_bytes bundles. Returns [(markdown_text, [included_docs])].
    """
    parts: List[Tuple[str, List[dict]]] = []
    cur_blocks: List[str] = []
    cur_docs: List[dict] = []
    cur_bytes = 0

    def flush() -> None:
        nonlocal cur_blocks, cur_docs, cur_bytes
        if cur_blocks:
            parts.append(("\n\n---\n\n".join(cur_blocks).strip() + "\n", cur_docs))
            cur_blocks = []
            cur_docs = []
            cur_bytes = 0

    for doc in docs:
        wrapper_prefix = f"<!-- FILE: {doc['rel']} | Updated: {doc['updated']} -->\n"
        sub_budget = max_bytes - utf8_len(wrapper_prefix) - 64
        pieces = split_markdown_cleanly(doc["rel"], doc["title"], doc["text"], sub_budget)

        for piece in pieces:
            block = wrapper_prefix + piece
            block_bytes = utf8_len(block) + 8
            if cur_blocks and (cur_bytes + block_bytes > max_bytes):
                flush()
            cur_blocks.append(block)
            if doc not in cur_docs:
                cur_docs.append(doc)
            cur_bytes += block_bytes

    flush()
    return parts

def collect_docs() -> Tuple[List[dict], List[dict]]:
    core_docs: List[dict] = []
    chat_docs: List[dict] = []

    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*.md")):
            txt = p.read_text(encoding="utf-8", errors="replace")
            core_docs.append(extract_doc_info(p, txt, is_chat=False))

    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*.md")):
            txt = p.read_text(encoding="utf-8", errors="replace")
            doc = extract_doc_info(p, txt, is_chat=True)
            if re.search(r"^tier:\s*hot\b", txt, flags=re.MULTILINE | re.IGNORECASE):
                core_docs.append(doc)
            else:
                chat_docs.append(doc)

    return core_docs, chat_docs

def write_hot_core(core_docs: List[dict]) -> List[str]:
    if not core_docs:
        out = OUT_DIR / "hot-core.md"
        out.write_text(
            "# Hot Core Knowledge Base\n\n"
            "_No files in `core/` yet. Add `[core]` to any Drive chat/folder or place Markdown files under `core/`._\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    parts = pack_docs_into_parts(core_docs, MAX_BUNDLE_BYTES - 200)
    urls: List[str] = []
    total = len(parts)
    for idx, (body, _) in enumerate(parts, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Hot Core Knowledge Base (Part {idx}/{total})\n\n" if total > 1 else "# Hot Core Knowledge Base\n\n"
        (OUT_DIR / fname).write_text(header + body, encoding="utf-8")
        urls.append(f"{RAW_BASE}/_ai_bundles/{fname}")
    return urls

def write_cold_and_2level_index(
    chat_docs: List[dict],
    hot_core_urls: List[str],
    pack_urls_by_topic: Dict[str, List[str]],
) -> Dict[str, List[str]]:
    """
    Writes _ai_bundles/cold/*.md, _ai_bundles/topics/llms-<topic>.txt (sharded if >30 KB),
    and Master _ai_bundles/llms.txt. Returns {rel_path: [cold_urls]}.
    """
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)

    docs_by_topic: Dict[str, List[dict]] = {}
    for d in chat_docs:
        docs_by_topic.setdefault(d["topic"], []).append(d)

    doc_to_cold_urls: Dict[str, List[str]] = {}
    master_topic_rows: List[str] = []

    for topic in sorted(docs_by_topic.keys()):
        tdocs = sorted(docs_by_topic[topic], key=lambda x: x["rel"])
        bundles = pack_docs_into_parts(tdocs, MAX_BUNDLE_BYTES - 160)

        topic_entries: List[str] = []
        for idx, (body, inc_docs) in enumerate(bundles, start=1):
            content_hash = hashlib.sha256(body.encode("utf-8")).hexdigest()[:8]
            fname = f"{topic}-{idx:02d}-{content_hash}.md"
            cold_path = COLD_DIR / fname
            cold_path.write_text(body, encoding="utf-8")

            cold_url = f"{RAW_BASE}/_ai_bundles/cold/{fname}"
            kb_size = utf8_len(body) / 1024.0
            for d in inc_docs:
                doc_to_cold_urls.setdefault(d["rel"], [])
                if cold_url not in doc_to_cold_urls[d["rel"]]:
                    doc_to_cold_urls[d["rel"]].append(cold_url)

            # Build per-bundle index block guaranteeing every doc in the bundle is represented
            entry_lines = [
                f"### Bundle: {cold_url} ({kb_size:.1f} KB)",
            ]
            for d in inc_docs:
                entry_lines.append(f"- **File:** `{d['rel']}` | **Title:** {d['title']} | **Updated:** {d['updated']}")
                if d["headings"]:
                    entry_lines.append(f"  - Sections: {', '.join(d['headings'][:4])}")
                if d["prompts"]:
                    p_str = " | ".join(f'"{p}"' for p in d["prompts"][:2])
                    entry_lines.append(f"  - Prompts: {p_str}")
                elif d["preview"]:
                    entry_lines.append(f"  - Preview: {d['preview']}")
            topic_entries.append("\n".join(entry_lines))

        # Shard llms-<topic>.txt if total entries exceed MAX_INDEX_BYTES
        shard_texts: List[str] = []
        cur_entries: List[str] = []
        cur_bytes = 0
        header_base = f"# Topic Index: {topic} ({len(tdocs)} file(s), {len(bundles)} cold bundle(s))\n"
        pack_list = pack_urls_by_topic.get(topic, [])
        if pack_list:
            header_base += f"# 1-Turn Static Pack ({len(pack_list)} part(s)): {pack_list[0]}\n"
        header_base += "\n"

        for ent in topic_entries:
            eb = utf8_len(ent) + 2
            if cur_entries and (utf8_len(header_base) + cur_bytes + eb > MAX_INDEX_BYTES):
                shard_texts.append(header_base + "\n\n".join(cur_entries) + "\n")
                cur_entries = []
                cur_bytes = 0
            cur_entries.append(ent)
            cur_bytes += eb
        if cur_entries:
            shard_texts.append(header_base + "\n\n".join(cur_entries) + "\n")

        shard_urls: List[str] = []
        for s_idx, s_body in enumerate(shard_texts, start=1):
            t_fname = f"llms-{topic}.txt" if len(shard_texts) == 1 else f"llms-{topic}-{s_idx}.txt"
            (TOPICS_DIR / t_fname).write_text(s_body, encoding="utf-8")
            shard_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{t_fname}")

        sample_titles = ", ".join(d["title"] for d in tdocs[:5])
        if len(tdocs) > 5:
            sample_titles += f", +{len(tdocs) - 5} more"

        row_lines = [
            f"## Topic: `{topic}` ({len(tdocs)} files, {len(bundles)} cold bundles)",
            f"- Index URL(s): " + " | ".join(shard_urls),
        ]
        if pack_list:
            row_lines.append(f"- 1-Turn Pack ({len(pack_list)} part(s)): `{topic}-p1..p{len(pack_list)}.md` -> {pack_list[0]}")
        row_lines.append(f"- Topics/Chats: {sample_titles}")
        master_topic_rows.append("\n".join(row_lines))

    master_lines = [
        "# ai-kb Master Directory (2-Level Index)",
        "",
        "## Tier 1 (Always-Ready Bundles)",
        *[f"- Hot Core: {u}" for u in hot_core_urls],
        f"- Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"- All 1-Turn Static Packs: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. If the user's question matches a topic below with <=20 pack parts, suggest the Static Pack URLs for 1-turn reading.",
        "2. Otherwise, output ONLY the matching Topic Index URL(s) (`llms-<topic>.txt`) first, then pick exact Cold Bundle URLs from inside it.",
        "",
        f"## Tier 2 Topic Indexes ({len(docs_by_topic)} topics, {len(chat_docs)} total chat files)",
        "",
        *master_topic_rows,
        "",
    ]

    master_text = "\n".join(master_lines)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        # Trim sample titles gracefully if repo ever reaches hundreds of topics
        compact_rows = [
            re.sub(r"\n- Topics/Chats:.*", "", r) for r in master_topic_rows
```
