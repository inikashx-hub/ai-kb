# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 2/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 2/31]

```javascript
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
  }
  if (inFence && fenceBuf.length > 0) {
    codeBlocks.push(fenceBuf.join('\n'));
    rebuilt.push('\uE000FENCE' + (codeBlocks.length - 1) + '\uE000');
  }

  let t = rebuilt.join('\n');

  // Step 2: Stash inline code spans
  const inlineCode = [];
  t = t.replace(/`[^`\n]+`/g, function(m) {
    inlineCode.push(m);
    return '\uE000INLINE' + (inlineCode.length - 1) + '\uE000';
  });

  // Step 3: Clean UI/grounding artifacts on prose only
  t = t.replace(/\u200B|\uFEFF/g, '');
  t = t.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/gi, '$1');
  t = t.replace(/\[(?:\d+(?:\s*[-–,]\s*\d+)*)\]/g, '');
  t = t.replace(/\(\s*\)/g, '');
  t = t.replace(/[ \t]+\n/g, '\n');
  t = t.replace(/\n{3,}/g, '\n\n');

  // Step 4: Restore inline code and fenced code verbatim
  t = t.replace(/\uE000INLINE(\d+)\uE000/g, function(_, idx) {
    return inlineCode[Number(idx)] || '';
  });
  t = t.replace(/\uE000FENCE(\d+)\uE000/g, function(_, idx) {
    return codeBlocks[Number(idx)] || '';
  });

  return t.trim();
}

function formatChatMarkdown_(fileName, parsed, mtimeMs) {
  const title = fileName.replace(/\.(json|md|txt|markdown)$/i, '').trim();
  const updated = formatDate_(new Date(mtimeMs || Date.now()));
  const out = [
    '# ' + title,
    '',
    '> **Model:** ' + (parsed.model || 'unknown') + ' | **Updated:** ' + updated,
    ''
  ];

  for (let i = 0; i < parsed.turns.length; i++) {
    const turn = parsed.turns[i];
    out.push(turn.role === 'user' ? '## User' : '## Model');
    out.push('');
    out.push(turn.text);
    out.push('');
  }
  return out.join('\n');
}

function stripTrailingPrompt_(text) {
  if (!text) return '';
  return text.replace(/\n{2,}---\s*$/g, '').trim();
}

function hashTurns_(turns) {
  const parts = [];
  for (let i = 0; i < turns.length; i++) {
    const digest = Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_1,
      turns[i].role + '|' + turns[i].text,
      Utilities.Charset.UTF_8
    );
    parts.push(
      digest.map(function(b) {
        const v = (b < 0) ? b + 256 : b;
        return ('0' + v.toString(16)).slice(-2);
      }).join('').slice(0, 12)
    );
  }
  return parts;
}

// --- DRIVE & HTTP UTILITIES ---
function getOrCreateFolder_(name) {
  const iter = DriveApp.getFoldersByName(name);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) return f;
  }
  return DriveApp.createFolder(name);
}

function findFileInFolder_(folder, name) {
  const iter = folder.getFilesByName(name);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

function saveOrUpdateTextFile_(folder, name, content) {
  const existing = findFileInFolder_(folder, name);
  if (existing) {
    existing.setContent(content);
    return existing;
  }
  return folder.createFile(name, content, MimeType.PLAIN_TEXT);
}

function encodePath_(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function githubRequest_(method, repo, path, token, payload, ignoreErrors) {
  const url = 'https://api.github.com/repos/' + repo + path;
  const opts = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  };
  if (payload !== null && payload !== undefined) {
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(payload);
  }
  const resp = UrlFetchApp.fetch(url, opts);
  const code = resp.getResponseCode();
  const txt = resp.getContentText();
  if (code >= 200 && code < 300) {
    return txt ? JSON.parse(txt) : {};
  }
  if (ignoreErrors) return null;
  throw new Error('GitHub ' + method + ' ' + path + ' -> HTTP ' + code + ': ' + txt.slice(0, 300));
}

function escapeHtml_(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sleep_(ms) {
  Utilities.sleep(ms);
}

function formatDate_(d) {
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd HH:mm') + ' UTC';
}
```

---

## 2. `inikashx-hub/AI-Studio-pdf-worker`

### Complete File: `.github/workflows/squash-history.yml`

```yaml
name: Squash Git History

on:
  schedule:
    - cron: '30 21 * * 6'
  workflow_dispatch:

concurrency:
  group: ai-studio-pdf-renderer
  cancel-in-progress: false

jobs:
  squash:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Check for pending jobs before squashing
        id: check
        run: |
          if ls jobs/*.json 1> /dev/null 2>&1; then
            echo "pending=true" >> "$GITHUB_OUTPUT"
          else
            echo "pending=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Squash git history safely
        if: steps.check.outputs.pending == 'false'
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git checkout --orphan temp-clean-main
          git add -A
          git commit -m "Squash git history [skip ci]"
          git branch -D main
          git branch -m main
          git push --force-with-lease=main:${{ github.sha }} origin main
```

### Surgical Patches for `render.py` and `.github/workflows/build-pdfs.yml`
*(Because the complete original code for `render.py` and `build-pdfs.yml` sits in pre-`p21` packs not included in your URL list, apply these exact blocks from `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Parts 8/14–9/14]—or paste your current `render.py` and `build-pdfs.yml` and I will merge them in full.)*

1. **`render.py` — Replace `delete_github_job` & add `18 MB` rollover guard:**

```python
MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024  # Safe ceiling below Apps Script doPost RAM cap

def delete_github_job(job_path: str, sha: str, token: str, repo: str) -> None:
    url = f"https://api.github.com/repos/{repo}/contents/{job_path}"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
    }
    cur_sha = sha
    for attempt in range(3):
        resp = requests.delete(
            url,
            headers=headers,
            json={"message": f"Clean processed job {job_path}", "sha": cur_sha},
            timeout=30,
        )
        if resp.status_code in (200, 204, 404):
            return
        if resp.status_code in (409, 422, 500, 502, 503):
            ref = requests.get(url, headers=headers, timeout=30)
            if ref.status_code == 200:
                cur_sha = ref.json().get("sha", cur_sha)
            elif ref.status_code == 404:
                return
        print(f"[WARN] delete_github_job attempt {attempt+1} HTTP {resp.status_code}: {resp.text[:200]}")
        time.sleep(1.5 * (attempt + 1))
```

In `main()`, right after merging `existing_pdf` + `new_pdf` when `mode == "append"`:

```python
if mode == "append" and merged_size_bytes > MAX_UPLOAD_PDF_BYTES:
    print(f"[INFO] Merged PDF ({merged_size_bytes} bytes) exceeds 18MB limit; rolling over to new_part.")
    mode = "new_part"
    pdf_bytes_to_upload = new_part_bytes
```

2. **`.github/workflows/build-pdfs.yml` — Add `has_jobs` early-exit & `/tmp/apt-cache` permissions:**

```yaml
      - name: Check for pending jobs
        id: jobs
        run: |
          if ls jobs/*.json 1> /dev/null 2>&1; then
            echo "has_jobs=true" >> "$GITHUB_OUTPUT"
          else
            echo "has_jobs=false" >> "$GITHUB_OUTPUT"
          fi

      - name: Clean apt cache lock permissions
        if: steps.jobs.outputs.has_jobs == 'true'
        run: |
          sudo rm -rf /tmp/apt-cache/partial /tmp/apt-cache/lock || true
          sudo mkdir -p /tmp/apt-cache/partial
          sudo chmod -R a+rX /tmp/apt-cache || true
```

*(Gate the subsequent `apt` / `pip` / `playwright` / `python render.py` steps with `if: steps.jobs.outputs.has_jobs == 'true'`.)*

---

## 3. `inikashx-hub/ai-kb` (Complete Files)

### Complete File 1: `core/Mentor Profile.md`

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

---

### Complete File 2: `.github/scripts/distill.py`

```python
import hashlib
import json
import os
import re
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
BRANCH = os.environ.get("KB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

# Pacing designed for 70-80 chats/day within Free Tier RPM/RPD limits
PACK_MAX_CHATS = 5
PACK_MAX_CHARS = 55000
MAX_PER_CHAT_CHARS = 14000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", "16"))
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

def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def strip_fence(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\n?```\s*$", "", s)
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

def infer_subject(rel_path: str) -> str:
    parts = Path(rel_path).parts
    if len(parts) >= 3 and parts[0] == "chats":
        return parts[1].lower()
    return "miscellaneous"

def discover_chat_files():
    if not CHATS_DIR.exists():
        return []
    out = []
    for p in CHATS_DIR.rglob("*"):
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
        st = p.stat()
        out.append({
            "rel_path": rel,
            "path": p,
            "subject": infer_subject(rel),
            "title": p.stem,
            "mtime": st.st_mtime,
            "date": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).strftime("%Y-%m-%d"),
            "text": txt,
            "sha1": sha1_text(txt),
        })
    return out

def parse_explicit_tracks(text: str):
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
    # Pull headings & bullet takeaways
    bullets = []
    for ln in lines:
        if ln.startswith(("#", "-", "*", "1.", "2.", "3.")) and len(ln) > 12:
            bullets.append(ln.lstrip("#*-0123456789. ").strip()[:220])
        if len(bullets) >= 6:
            break
    if not bullets:
        bullets = [ln[:220] for ln in lines[:4]]

    summary = " ".join(bullets[:2])[:420]
    if not summary:
        summary = text[:320].replace("\n", " ")

    # Lightweight keyword extraction
    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", item["title"] + " " + summary)
    stop = {"this", "that", "with", "from", "have", "what", "when", "where", "which", "your", "model", "user", "into", "about", "there", "these"}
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

def call_gemini_pack(pack_items: list, models: list, api_key: str) -> tuple:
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
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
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
            if e.code in (400, 404, 429, 500, 503):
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

def write_distilled_card(item: dict, rec: dict) -> str:
    subj = item["subject"]
    out_dir = DISTILLED_DIR / subj
    out_dir.mkdir(parents=True, exist_ok=True)
    out_file = out_dir / f"{item['path'].stem}.md"
    rel_dist = out_file.relative_to(Path(".")).as_posix()
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"

    lines = [
        f"# {item['title']} (Distilled)",
        "",
        f"- **Subject:** `{subj}` | **Date:** {item['date']} | **Engine:** `{rec.get('model', 'extractive')}`",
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
    by_subject = defaultdict(list)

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
            by_subject[subj].append(entry)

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
```
