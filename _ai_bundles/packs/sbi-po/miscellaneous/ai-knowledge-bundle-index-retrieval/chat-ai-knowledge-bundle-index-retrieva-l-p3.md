# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 3/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 3/40]
<!-- Q-MAP: Q1: 2. `inikashx-hub/AI-Studio-pdf-worker | Q2: 1. `render.py` — Replace `delete_github_job` & add `18 MB` r | Q3: 2. `.github/workflows/build-pdfs.yml` — Add `has_jobs` early | Q4: 3. `inikashx-hub/ai-kb` (Complete Files) -->

```javascript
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
        f"> Updated `{date.today().isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
        "",
        "| Date | Platform | Exam | Score | Percentile | Weakest Area |",
        "|---|---|---|---|---|---|",
    ]
    if all_mocks:
        for mk in sorted(all_mocks, key=lambda x: x["date"], reverse=True)[:40]:
            sb.append(
                f"| {mk['date']} | {mk['platform']} | {mk['exam']} | "
                f"{mk['score']} | {mk['percentile']} | {mk['weakest_area']} |"
            )
    else:
        sb.append("| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |")
    (CORE_DIR / "Mock Scoreboard.md").write_text("\n".join(sb) + "\n", encoding="utf-8")

    # 3. Preparation Timeline.md
    today = date.today()
    days_prelims = (PRELIMS_TARGET - today).days
    days_mains = (MAINS_TARGET - today).days
    phase = (
        "Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI"
        if days_prelims > 180
        else ("Phase 2: Speed Drills & Sectional Mocks" if days_prelims > 60 else "Phase 3: Full-Length Prelims Sprint & Mistake Pruning")
    )
    tl = [
        "# SBI PO 2027 Preparation Timeline",
        "",
        f"- **Current Date:** {today.isoformat()}",
        f"- **Days to Prelims (~Aug 2027):** **{days_prelims} days**",
        f"- **Days to Mains (~Sep 2027):** **{days_mains} days**",
        f"- **Active Phase:** {phase}",
        f"- **Total Distilled Chats:** {len(chats)}",
        "",
        "## Weekly Focus Priorities",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
        "- Review top 3 recurring items in `core/Weak Areas & Mistake Radar.md` before every weekend mock.",
    ]
    (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl) + "\n", encoding="utf-8")

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_MODELS

    journal = load_journal()
    chats_map = journal["chats"]
    discovered = discover_chat_files()
    discovered_paths = {d["rel_path"] for d in discovered}

    # Prune deleted chats from journal & distilled/
    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_dist = chats_map[old_rel].get("distilled_path")
            if old_dist and Path(old_dist).exists():
                Path(old_dist).unlink()
            del chats_map[old_rel]

    # Clean empty dirs in distilled/
    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        is_new_or_changed = (not prev) or (prev.get("sha1") != item["sha1"]) or (not prev.get("distilled_path")) or (not Path(prev["distilled_path"]).exists())
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
            # New/changed chats take strict priority over retrying extractive upgrades
            priority = 1 if is_new_or_changed else 0
            to_process.append((priority, item["mtime"], item))

    to_process.sort(key=lambda x: (x[0], x[1]), reverse=True)
    pending_items = [x[2] for x in to_process]

    # Build packed batches (<= 5 chats and <= 55KB per call)
    packs = []
    cur_pack = []
    cur_chars = 0
    for it in pending_items:
        sz = min(len(it["text"]), MAX_PER_CHAT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_CHATS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(it)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)

    api_calls = 0
    processed_count = 0
    for idx, pack in enumerate(packs):
        llm_results = None
        used_model = "extractive"

        if api_key and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(pack, models, api_key)
            api_calls += 1

        by_path = {}
        if llm_results:
            for r in llm_results:
                rp = r.get("rel_path")
                if rp:
                    by_path[rp] = r

        for item in pack:
            r = by_path.get(item["rel_path"])
            if r:
                # Merge explicit [TRACK] tags so none are ever dropped
                explicit = parse_explicit_tracks(item["text"])
                existing_mistakes = r.get("mistakes") or []
                seen_keys = {(m.get("topic", "").lower(), m.get("error", "").lower()) for m in existing_mistakes}
                for ex in explicit:
                    if (ex["topic"].lower(), ex["error"].lower()) not in seen_keys:
                        existing_mistakes.append(ex)

                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": used_model,
                    "summary": str(r.get("summary", "")).strip(),
                    "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()],
                    "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()],
                    "mistakes": existing_mistakes,
                    "mocks": r.get("mocks") or [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                fb = extractive_fallback(item)
                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            rec["distilled_path"] = write_distilled_card(item, rec)
            chats_map[item["rel_path"]] = rec
            processed_count += 1

    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
```
