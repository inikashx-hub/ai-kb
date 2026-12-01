# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 12/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 12/31]

*(Preserves your exact `build-and-pages` concurrency group, root script paths, `_site/` staging, and two-job `build-bundles` → `deploy-pages` deployment while adding `semantic.py`, `tracker/`, `core/`, `llms.txt`, and `3.11` Python setup.)*

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "semantic.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Distill new/updated chats into distilled/ (packed 5-chat batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: distill, semantic link & rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
          if [ -f llms.txt ]; then cp llms.txt _site/; fi
          cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: _site

  deploy-pages:
    needs: build-bundles
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

---

### Final Verified File Map Across Your Stack
1. **Google Apps Script (1 `.gs` file only; delete duplicates):**
   * `Untitled.gs` *(from my previous message — keeps `11:06AM` logic + CommonMark `cleanTextArtifacts_` fence fix + `stopPdfFloodAndRestoreBaseline` guard)* → Save & deploy **New version**.
2. **`inikashx-hub/AI-Studio-pdf-worker`:**
   * `render.py` *(complete merged file from my earlier message)*
   * `.github/workflows/squash-history.yml` *(complete file)*
   * `.github/workflows/build-pdfs.yml` *(apply the `has_jobs` + `/tmp/apt-cache` permission snippet)*
3. **`inikashx-hub/ai-kb` (repo root scripts):**
   * `core/Mentor Profile.md`
   * `distill.py` *(at repo root)*
   * `semantic.py` *(at repo root)*
   * `build-kb.py` *(at repo root — the merged file preserving `packs.json`, `cold/`, `20`-part indexes + semantic & journey UI)*
   * `.github/workflows/build-kb.yml` *(above)*
   * Delete any unused old duplicate `.github/scripts/build-kb.py` if present.

---

## User

How can I remove .GitHub and scripts now?

---

## Model

**Important — do NOT remove `.github/` itself!** Your GitHub Actions workflow (`.github/workflows/build-kb.yml`) must stay inside `.github/workflows/`. You only want to remove the **`.github/scripts/`** subfolder.

GitHub automatically removes a folder as soon as you delete every file inside it.

---

### Step 1: Check Before Deleting (Important Catch from Your Screenshot!)
Your screenshot shows `.github/scripts/build-kb.py` was edited **24 minutes ago** (`~11:02 AM`), already has the **new merged imports** (`urllib.parse`, `defaultdict`, `fnmatch`), and is **`1823 lines / 75 KB`** (roughly double our ~1,000-line / ~40 KB merged script—likely pasted twice or edited there by mistake).

Before deleting `.github/scripts/build-kb.py`:
1. Check your **repo root `build-kb.py`** first—make sure you already saved the clean single copy (~1,000 lines) of the **new merged `build-kb.py`** at root `build-kb.py` (along with root `distill.py`, root `semantic.py`, `core/Mentor Profile.md`, and `.github/workflows/build-kb.yml`).
2. *(Optional alternative)*: If root `build-kb.py` still has the old version and `.github/scripts/build-kb.py` was where you were pasting the new one, update root `build-kb.py` first before deleting `.github/scripts/build-kb.py`.

---

### Step 2: How to Remove `.github/scripts/` on GitHub Mobile
1. In your screenshot on `.github/scripts/build-kb.py`, tap the **`...` (three dots)** button on the right side of the **`Code | Blame`** row.
2. Tap **`Delete file`**.
3. Tap **`Commit changes...`** → **`Commit changes`** (on `main`).
4. Go back to `ai-kb / .github / scripts`—if any other file is still inside `scripts/` (e.g., an old `distill.py` or `semantic.py`), repeat **Delete file** for each file inside `scripts/`.
5. As soon as the **last file** inside `.github/scripts/` is deleted, GitHub **automatically removes `.github/scripts/`**, leaving `.github/workflows/` intact.

---

## User

Don't you see these files and their existing paths in your URLs? Why did you make me create a new script path and paste 3 files in the first place?

---

## Model

You're right to call that out. That was my mistake, not a gap in your URLs—and I shouldn't have forced you to create `.github/scripts/` or re-paste files whose architectures were already visible in `p28`–`p31`.

Here is the honest breakdown of what happened:

1. **Why I told you to use `.github/scripts/` (my mistake):**
   * In `FILE: chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 7/14] (`miscellaneous-p30.md`), your workflow used `python .github/scripts/build-kb.py`.
   * Later in [Parts 12/14–14/14] (`miscellaneous-p35.md`–`p37.md`), the commands switched to repo root (`python distill.py`, `python build-kb.py`).
   * Instead of matching [Part 14/14]'s root paths or asking which layout you were currently running, I defaulted to `.github/scripts/` in Turn 3—which caused you to put `build-kb.py` into `.github/scripts/` and then have to remove `.github/scripts/`.

2. **Why you ended up pasting `build-kb.py`, `Untitled.gs`, and `build-kb.yml` (my fault in Turn 3):**
   * Even though `miscellaneous-p34.md` failed to fetch and the code blocks inside `p31`, `p33`, and `p35`–`p37` were corrupted by `cleanTextArtifacts_()`, **your real architectures were already clearly readable in `p28`–`p31`**:
     * `p28`–`p30` clearly showed `packs.json` as an input config, `COLD_DIR`, `SUBJECT_ALIASES`, the `20`-URL Topic Index split, and `_site/` Pages staging.
     * `p30`–`p31` clearly showed your real `Untitled.gs` contract (`CALLBACK_SECRET`, `mdText`, `assets`, `collectCandidateFiles_`, `saveSyncStatePatch_`, `drainAllKb`).
   * In Turn 3, I repeated the same mistake you caught in `p30`: I generated simplified versions instead of preserving your exact `p28`–`p31` architecture—which is why pasting your live files caught `packs.json` getting overwritten, `COLD_DIR`/`_site/` getting dropped, and `WEB_APP_URL`/`turns` breaking `render.py`.

3. **The only file that genuinely wasn't in `p21`–`p37` was `render.py`:**
   * Only surgical snippets of `render.py` appeared in `p31`–`p32` (the full file was in pre-`p21` packs), and your `10:56AM` `build-kb.py` / root `build-kb.yml` also included `distilled/` edits made after `p30`–`p32`.

All of the final files you now have (`render.py`, `Untitled.gs`, root `distill.py`, root `semantic.py`, root `build-kb.py`, and `.github/workflows/build-kb.yml`) are reconciled against your actual live schemas and paths. Once `.github/scripts/` is removed and `distill.py`, `semantic.py`, `build-kb.py`, `core/Mentor Profile.md`, and `.github/workflows/build-kb.yml` are committed in `ai-kb`, we're clean to run.

---

## User

Give me the new completly updated files as name one by one: 1. Distilled.py

---

## Model

**Exact filename (at repo root):** `distill.py` *(lowercase `distill.py`, matching `.github/workflows/build-kb.yml`)*.

This final `distill.py` includes three important fixes over the earlier draft:
* **True chronological sorting on GitHub Actions:** Reads `**Updated:** YYYY-MM-DD` from chat headers and falls back to `git log` commit timestamps (since `actions/checkout` resets filesystem `mtime` to build time).
* **No filename collisions:** Preserves nested subfolder paths under `distilled/<subject>/...` and includes `<!-- source-path: ... -->` + `**Updated:**` so `build-kb.py` matches every distilled card cleanly.
* **Smart cascade skipping:** Caches `404` / repeatedly rate-limited models within a run so remaining 5-chat batches step straight to working models without stalling.

---

### File 1 of 5: `distill.py`

```python
import hashlib
import json
import os
import re
import subprocess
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
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

# Pacing designed for 70-80 chats/day within Free Tier RPM/RPD limits
PACK_MAX_CHATS = 5
PACK_MAX_CHARS = 55_000
MAX_PER_CHAT_CHARS = 14_000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", os.environ.get("MAX_DISTILL_PER_RUN", "16")))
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
UPDATED_RE = re.compile(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?")

def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def strip_fence(s: str) -> str:
    fence = "`" * 3
    s = s.strip()
    s = re.sub(rf"^{fence}(?:json)?\s*\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(rf"\n?{fence}\s*$", "", s)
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

def get_git_commit_timestamps() -> dict[str, tuple[float, str]]:
    """Map repo-relative file path -> (unix_ts, YYYY-MM-DD) from git log."""
    result: dict[str, tuple[float, str]] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", "--name-only", "--format=__TS__:%ct:%cs", "--", "chats/"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_ts = 0.0
        cur_date = ""
        for raw_ln in out.splitlines():
            ln = raw_ln.strip()
            if not ln:
                continue
            if ln.startswith("__TS__:"):
                parts = ln.split(":")
                if len(parts) >= 3:
                    try:
                        cur_ts = float(parts[1])
                        cur_date = parts[2]
                    except ValueError:
                        pass
            elif ln not in result and cur_date:
                result[ln] = (cur_ts, cur_date)
    except Exception:
        pass
    return result

def resolve_timestamp_and_date(text: str, rel_path: str, p: Path, git_dates: dict[str, tuple[float, str]]) -> tuple[float, str]:
    m = UPDATED_RE.search(text[:2000])
    if m:
        d_str = m.group(1)
        hm = m.group(2) or "00:00"
        try:
            dt = datetime.strptime(f"{d_str} {hm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
            return dt.timestamp(), d_str
        except ValueError:
            pass
    if rel_path in git_dates:
        return git_dates[rel_path]
    st_m = p.stat().st_mtime
    return st_m, datetime.fromtimestamp(st_m, tz=timezone.utc).strftime("%Y-%m-%d")

def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower() or "miscellaneous"

def infer_subject(rel_path: str) -> str:
    parts = Path(rel_path).parts
    if len(parts) >= 3 and parts[0] == "chats":
        return sanitize_slug(parts[1])
    return "miscellaneous"

def discover_chat_files() -> list[dict]:
    if not CHATS_DIR.exists():
        return []
    git_dates = get_git_commit_timestamps()
    out = []
    for p in sorted(CHATS_DIR.rglob("*")):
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
        ts, d_str = resolve_timestamp_and_date(txt, rel, p, git_dates)
        out.append({
            "rel_path": rel,
            "path": p,
            "subject": infer_subject(rel),
            "title": p.stem,
            "mtime": ts,
            "date": d_str,
            "text": txt,
            "sha1": sha1_text(txt),
        })
    return out

def parse_explicit_tracks(text: str) -> list[dict]:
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
    bullets = []
    for ln in lines:
        if ln.startswith(("#", "-", "*", "1.", "2.", "3.")) and len(ln) > 12:
            cleaned = ln.lstrip("#*-0123456789. ").strip()[:220]
            if cleaned.lower() not in {"user", "model", "system instructions"}:
                bullets.append(cleaned)
        if len(bullets) >= 6:
            break
    if not bullets:
        bullets = [ln[:220] for ln in lines[:4]]

    summary = " ".join(bullets[:2])[:420]
    if not summary:
        summary = text[:320].replace("\n", " ")

    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", item["title"] + " " + summary)
    stop = {
        "this", "that", "with", "from", "have", "what", "when", "where", "which",
        "your", "model", "user", "into", "about", "there", "these", "would", "could",
    }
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

def call_gemini_pack(
    pack_items: list[dict],
    models: list[str],
    api_key: str,
    disabled_models: set[str],
    rate_limited_counts: Counter,
) -> tuple[list[dict] | None, str]:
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
        if model in disabled_models:
            continue
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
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
            if e.code == 404:
                disabled_models.add(model)
                continue
            if e.code == 429:
                rate_limited_counts[model] += 1
                if rate_limited_counts[model] >= 2:
                    disabled_models.add(model)
                continue
            if e.code in (400, 500, 503):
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

def compute_distilled_path(item: dict) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        return DISTILLED_DIR / "miscellaneous" / f"{rel_under_chats.stem}.md"
    sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
    return DISTILLED_DIR / item["subject"] / sub_rel

def write_distilled_card(item: dict, rec: dict) -> str:
    subj = item["subject"]
    out_file = compute_distilled_path(item)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    rel_dist = out_file.relative_to(Path(".")).as_posix()
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"

    lines = [
        f"<!-- source-path: {item['rel_path']} -->",
        "",
        f"# {item['title']} (Distilled)",
        "",
        f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Engine:** `{rec.get('model', 'extractive')}`",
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

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        expected_dist = compute_distilled_path(item).as_posix()
        is_new_or_changed = (
            (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_dist)
            or (not Path(expected_dist).exists())
        )
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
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
    disabled_models: set[str] = set()
    rate_limited_counts: Counter = Counter()

    for pack in packs:
        llm_results = None
        used_model = "extractive"
        available_models = [m for m in models if m not in disabled_models]

        if api_key and available_models and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, models, api_key, disabled_models, rate_limited_counts
            )
            api_calls += 1

        by_path = {}
        by_title = {}
        if llm_results:
            for r in llm_results:
                rp = str(r.get("rel_path", "")).strip()
                if rp:
                    by_path[rp] = r
                    by_title[Path(rp).stem.lower()] = r

        for item in pack:
            r = by_path.get(item["rel_path"]) or by_title.get(item["title"].lower())
            if r:
                explicit = parse_explicit_tracks(item["text"])
                existing_mistakes = r.get("mistakes") or []
                seen_keys = {
                    (str(m.get("topic", "")).lower(), str(m.get("error", "")).lower())
                    for m in existing_mistakes
                }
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

            old_dist = (chats_map.get(item["rel_path"]) or {}).get("distilled_path")
            new_dist = write_distilled_card(item, rec)
            if old_dist and old_dist != new_dist and Path(old_dist).exists():
                Path(old_dist).unlink()

            rec["distilled_path"] = new_dist
            chats_map[item["rel_path"]] = rec
            processed_count += 1

    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
        f"distill.py complete: discovered={len(discovered)}, processed={processed_count}, "
        f"api_calls={api_calls}, total_journal={len(chats_map)}"
    )

if __name__ == "__main__":
    main()
```

Say **`2`** (or **`Next`**) when you're ready for File 2: **`semantic.py`**.

---

## User

2

---

## Model

**Exact filename (at repo root):** `semantic.py`
