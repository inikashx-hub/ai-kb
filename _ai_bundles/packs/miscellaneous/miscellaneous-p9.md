# Subject Pack: miscellaneous (Part 9/9 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 4/4]

## User

?

## Model

Tap **`Cancel`** on that popup and let **Run `#55`** finish first—you don't need to trigger another run right now.

### What's Happening in Your Screenshot
1. **Why `#54` has the grey stop/cancel icon:** Because `build-kb.yml` uses `concurrency: build-and-pages`, pushing `distill.py` → `semantic.py` (`#54`) → `build-kb.yml` (`#55`) back-to-back automatically superseded `#54` so **`#55` (commit `13367a0`, which has all 3 updated files)** runs once instead of wasting duplicate API quota.
2. **Why `#55` is taking ~6+ minutes (normal):** Because it's running segment-delta `distill.py` (`15s` sleep/batch) + one-time `gemini-embedding-2` re-embedding (`12s` sleep/batch) + today's (`2026-12-01`) fresh TTS audio overviews (`23s` sleep).
3. **What `force_audio` is for:** Since today is a new date (`2026-12-01`), **`#55` already generates today's MP3s automatically** with the box unchecked. Only check `force_audio` later if you add big new notes mid-day and explicitly want to overwrite today's already-generated MP3 briefings.Your **`semantic.py` (`gemini-embedding-2` + `numpy`)**, **`audio.py`**, and **`build-kb.py`** steps all **succeeded** in this log (`docs=6, units=41, gemini_units=41, clusters=4`, `Built 24 pack(s)... and 4 audio track(s)`).

Two specific issues showed up in the log:
1. **Why the job failed at Step 10 (`exit code 128`):**
   * Run `#55` checked out commit `13367a0`, while an earlier run (`aef6f86`) had already pushed regenerated `_ai_bundles/cold/*.{hash}.md` files to `origin/main`.
   * When Step 10 ran `git pull --rebase origin main || true`, Git hit 50+ `CONFLICT (rename/rename)` and `CONFLICT (content)` errors on generated files, left HEAD detached, and caused `git push` to abort.
2. **Two fixes inside `distill.py` caught by Step 6:**
   * **Full `429` check:** `err_txt = e.read()...[:320]` chopped off the metric name (`genera...`) before `is_daily_quota_error()` could see `PerDay`, causing a redundant second `429` attempt on `4-hydrogen` / `3.6-flash`.
   * **`3.8-flash` read timeout:** Packing `8` large segments (`110 KB`) hit the `120s` HTTP timeout. Dropping to `PACK_MAX_UNITS = 6`, `PACK_MAX_CHARS = 75_000` (`~18K` tokens), and `timeout=180` prevents timeouts while still keeping 70–80 chats/day inside `20 RPD`.

*(Note: Your `20 RPD` Free-Tier quota resets at **1:30 PM IST** today—after that reset, the `38` pending segments will distill cleanly at full `gemini-4-hydrogen` quality.)*

### Fix 1 of 2: Complete `.github/workflows/build-kb.yml` (Zero-Conflict Git Sync)

*(Resets to latest `origin/main` before building AND, if `origin/main` advances mid-run, resets cleanly without rebasing generated hashes and re-runs `build-kb.py` in `<1s`.)*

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
      - "audio.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:
    inputs:
      force_audio:
        description: "Force regenerate today's Gemini TTS audio overviews"
        type: boolean
        default: false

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

      - name: Sync to latest origin/main tip
        run: |
          git fetch origin main
          git reset --hard origin/main

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Install Python dependencies (numpy)
        run: python3 -m pip install --no-cache-dir numpy

      - name: Ensure ffmpeg is available for MP3 compression
        run: |
          if ! command -v ffmpeg >/dev/null 2>&1; then
            sudo apt-get update && sudo apt-get install -y ffmpeg
          fi

      - name: Distill new/updated chats into distilled/ (segment-delta batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "15.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (gemini-embedding-2 + numpy)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Generate daily Gemini Audio Overviews (max 1x/day unless forced)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_AUDIO_SCRIPT_MODELS: "gemini-3.8-flash,gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash-lite"
          GEMINI_TTS_MODELS: "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts"
          ENABLE_AUDIO_OVERVIEWS: "1"
          FORCE_AUDIO: ${{ inputs.force_audio == true && '1' || '0' }}
        run: python3 audio.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, audio, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git fetch origin main
          if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
            echo "origin/main advanced during run; re-applying outputs onto latest main without conflicts..."
            rm -rf /tmp/kb_stage && mkdir -p /tmp/kb_stage
            cp -r distilled tracker core /tmp/kb_stage/ 2>/dev/null || true
            if [ -d _ai_bundles/audio ]; then cp -r _ai_bundles/audio /tmp/kb_stage/audio; fi
            git reset --hard origin/main
            cp -r /tmp/kb_stage/distilled /tmp/kb_stage/tracker /tmp/kb_stage/core . 2>/dev/null || true
            if [ -d /tmp/kb_stage/audio ]; then mkdir -p _ai_bundles && cp -r /tmp/kb_stage/audio _ai_bundles/audio; fi
            python3 build-kb.py
            touch .nojekyll
          fi
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: segment distill, gemini-embedding-2, audio & KB bundles [skip ci]"
            git push origin main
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

### Fix 2 of 2: Complete `distill.py` (Full `429` Error Parsing + `75 KB` Timeout-Safe Batches)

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
from collections import Counter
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

# Turn-segment delta settings (6 units / 75KB keeps sync requests well under 180s timeout)
SEGMENT_TRIGGER_CHARS = 28_000
SEGMENT_TARGET_CHARS = 38_000
MAX_UNIT_CHARS = 42_000
PACK_MAX_UNITS = 6
PACK_MAX_CHARS = 75_000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", os.environ.get("MAX_DISTILL_PER_RUN", "16")))
RPM_SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "15.0"))
MEGA_DISTILLED_SPLIT_CHARS = 22_000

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

CANONICAL_TOPICS = {
    "Quant": [
        "DI - Tabular & Bar/Line",
        "DI - Pie & Radar",
        "DI - Caselet & Missing",
        "Arithmetic - Percentage/Ratio/Profit",
        "Arithmetic - SI/CI & Partnerships",
        "Arithmetic - TSD/Boats/Trains",
        "Arithmetic - Time & Work/Pipes",
        "Arithmetic - Mixture/Alligation/Ages",
        "Number Series & Quadratic",
        "Approximation & Simplification",
        "P&C & Probability",
        "Mensuration & Data Sufficiency",
    ],
    "Reasoning": [
        "Puzzles - Linear & Parallel",
        "Puzzles - Circular & Polygon",
        "Puzzles - Floor/Flat/Box",
        "Puzzles - Scheduling/Day/Month",
        "Seating + Blood Relation/Variable",
        "Syllogism & Reverse Syllogism",
        "Inequality & Coded Inequality",
        "Alphanumeric & Coding-Decoding",
        "Blood Relations & Direction Sense",
        "Input-Output & Data Sufficiency",
        "Critical & Statement Reasoning",
    ],
    "English": [
        "Reading Comprehension",
        "Cloze Test",
        "Para Jumbles & Rearrangement",
        "Error Spotting & Grammar",
        "Sentence Improvement & Connectors",
        "Vocabulary/Fillers/Match Column",
        "Descriptive Essay & Letter",
    ],
    "GA": [
        "Banking & RBI Circulars",
        "Current Affairs",
        "Financial & Economic Awareness",
        "Static GK & Schemes",
        "Appointments/Reports/Indices",
    ],
}

SYSTEM_INSTRUCTION = (
    "You are distilling study & engineering chats (or turn segments of long 1M-token threads) "
    "for an SBI PO 2027 aspirant and builder.\n"
    "Follow these strict rules:\n"
    "1. Preserve every numerical edge case, shortcut, formula, and engineering decision accurately.\n"
    "2. Never omit any unit provided in the batch; echo each unit's exact unit_id verbatim.\n"
    "3. Extract any explicit [TRACK | ...] tags and mock scorecards into 'mistakes' and 'mocks'.\n"
    "4. For banking subjects, normalize 'mistakes[].subject' to one of Quant, Reasoning, English, GA "
    "and normalize 'mistakes[].topic' to the closest canonical topic below:\n"
    + "\n".join(f"   - {subj}: {', '.join(topics)}" for subj, topics in CANONICAL_TOPICS.items())
)

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "items": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "unit_id": {"type": "STRING"},
                    "summary": {"type": "STRING"},
                    "key_facts": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "concepts": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "mistakes": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "subject": {"type": "STRING"},
                                "topic": {"type": "STRING"},
                                "platform": {"type": "STRING"},
                                "error": {"type": "STRING"},
                                "action": {"type": "STRING"},
                            },
                            "required": ["subject", "topic", "platform", "error", "action"],
                        },
                    },
                    "mocks": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "platform": {"type": "STRING"},
                                "exam": {"type": "STRING"},
                                "score": {"type": "STRING"},
                                "percentile": {"type": "STRING"},
                                "weakest_area": {"type": "STRING"},
                            },
                            "required": ["platform", "exam", "score", "percentile", "weakest_area"],
                        },
                    },
                },
                "required": ["unit_id", "summary", "key_facts", "concepts", "mistakes", "mocks"],
            },
        }
    },
    "required": ["items"],
}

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

def trim_unit_text(text: str, limit: int = MAX_UNIT_CHARS) -> str:
    if len(text) <= limit:
        return text
    head = int(limit * 0.55)
    tail = limit - head - 80
    return (
        text[:head].rstrip()
        + "\n\n[... oversized single turn middle trimmed for batch budget ...]\n\n"
        + text[-tail:].lstrip()
    )

def canonicalize_subject_and_topic(raw_subj: str, raw_topic: str) -> tuple[str, str]:
    s_low = (raw_subj or "").strip().lower()
    if any(k in s_low for k in ("quant", "math", "di")):
        subj = "Quant"
    elif "reason" in s_low or "puzzle" in s_low:
        subj = "Reasoning"
    elif "eng" in s_low or "vocab" in s_low or "rc" in s_low:
        subj = "English"
    elif any(k in s_low for k in ("ga", "gk", "bank", "aware", "current")):
        subj = "GA"
    else:
        subj = (raw_subj or "General").strip()

    t_clean = (raw_topic or "General").strip()
    t_low = t_clean.lower()
    if subj in CANONICAL_TOPICS:
        for canon in CANONICAL_TOPICS[subj]:
            if canon.lower() == t_low:
                return subj, canon
        t_words = set(re.findall(r"[a-z0-9]+", t_low))
        best_canon, best_hits = None, 0
        for canon in CANONICAL_TOPICS[subj]:
            c_words = set(re.findall(r"[a-z0-9]+", canon.lower()))
            hits = len(t_words & c_words)
            if hits > best_hits:
                best_hits = hits
                best_canon = canon
        if best_canon and best_hits >= 1:
            return subj, best_canon
    return subj, t_clean

def get_git_commit_timestamps() -> dict[str, tuple[float, str]]:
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

def resolve_timestamp_and_date(
    text: str, rel_path: str, p: Path, git_dates: dict[str, tuple[float, str]]
) -> tuple[float, str]:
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

def split_chat_into_segments(rel_path: str, text: str) -> list[dict]:
    if len(text) <= SEGMENT_TRIGGER_CHARS:
        return [{
            "idx": 1,
            "unit_id": rel_path,
            "turn_range": "Full",
            "text": text,
            "sha1": sha1_text(text),
        }]

    user_matches = list(re.finditer(r"(?m)^##\s+User\b", text))
    if len(user_matches) >= 2:
        blocks = []
        for idx, m in enumerate(user_matches):
            start = m.start()
            end = user_matches[idx + 1].start() if idx + 1 < len(user_matches) else len(text)
            blk = text[start:end].strip()
            if blk:
                blocks.append((idx + 1, blk))

        segments = []
        cur_blocks = []
        cur_chars = 0
        start_turn = blocks[0][0] if blocks else 1

        for turn_num, blk in blocks:
            blk_len = len(blk)
            if cur_blocks and cur_chars + blk_len > SEGMENT_TARGET_CHARS:
                seg_txt = "\n\n".join(cur_blocks)
                seg_idx = len(segments) + 1
                end_turn = turn_num - 1
                segments.append({
                    "idx": seg_idx,
                    "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                    "turn_range": f"Turns {start_turn}-{end_turn}",
                    "text": seg_txt,
                    "sha1": sha1_text(seg_txt),
                })
                cur_blocks = []
                cur_chars = 0
                start_turn = turn_num

            cur_blocks.append(blk)
            cur_chars += blk_len

        if cur_blocks:
            seg_txt = "\n\n".join(cur_blocks)
            seg_idx = len(segments) + 1
            end_turn = blocks[-1][0]
            segments.append({
                "idx": seg_idx,
                "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                "turn_range": f"Turns {start_turn}-{end_turn}",
                "text": seg_txt,
                "sha1": sha1_text(seg_txt),
            })

        if len(segments) == 1:
            segments[0]["unit_id"] = rel_path
            segments[0]["turn_range"] = "Full"
        return segments

    segments = []
    pos = 0
    n = len(text)
    seg_idx = 1
    while pos < n:
        end = min(n, pos + SEGMENT_TARGET_CHARS)
        if end < n:
            nl = text.rfind("\n\n", pos + 10000, end)
            if nl > pos:
                end = nl
        piece = text[pos:end].strip()
        if piece:
            segments.append({
                "idx": seg_idx,
                "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                "turn_range": f"Section {seg_idx}",
                "text": piece,
                "sha1": sha1_text(piece),
            })
            seg_idx += 1
        pos = end if end > pos else pos + SEGMENT_TARGET_CHARS

    if len(segments) == 1:
        segments[0]["unit_id"] = rel_path
        segments[0]["turn_range"] = "Full"
    return segments

def parse_explicit_tracks(text: str) -> list[dict]:
    hits = []
    for m in TRACK_RE.finditer(text):
        subj, topic = canonicalize_subject_and_topic(m.group(1), m.group(2))
        hits.append({
            "subject": subj,
            "topic": topic,
            "platform": m.group(3).strip(),
            "error": m.group(4).strip(),
            "action": m.group(5).strip(),
        })
    return hits

def extractive_fallback(unit: dict) -> dict:
    text = unit["text"]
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

    summary = " ".join(bullets[:2])[:420] or text[:320].replace("\n", " ")

    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", unit["title"] + " " + summary)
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
        "unit_id": unit["unit_id"],
        "summary": summary,
        "key_facts": bullets[:5],
        "concepts": concepts,
        "mistakes": parse_explicit_tracks(text),
        "mocks": [],
        "model": "extractive",
    }

def is_daily_quota_error(full_err_txt: str) -> bool:
    low = full_err_txt.lower()
    return any(tok in low for tok in (
        "perday",
        "generaterequestsperday",
        "free_tier_requests",
        "rpd",
        "daily",
    ))

def call_gemini_pack(
    pack_units: list[dict],
    models: list[str],
    api_key: str,
    disabled_models: set[str],
    rpm_limited_counts: Counter,
) -> tuple[list[dict] | None, str]:
    payload_blocks = []
    for idx, u in enumerate(pack_units, 1):
        trimmed = trim_unit_text(u["text"])
        payload_blocks.append(
            f"=== UNIT {idx} ===\n"
            f"unit_id: {u['unit_id']}\n"
            f"subject: {u['subject']}\n"
            f"title: {u['title']} ({u['turn_range']})\n"
            f"date: {u['date']}\n"
            f"content:\n{trimmed}\n"
        )

    prompt = (
        f"Distill all {len(pack_units)} units below into the JSON schema.\n"
        "For each item: summary (2-4 dense sentences), key_facts (3-6 concrete takeaways/formulas/decisions), "
        "concepts (5-10 lowercase keywords), mistakes, and mocks.\n\n"
        + "\n".join(payload_blocks)
    )

    body = json.dumps({
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": RESPONSE_SCHEMA,
        },
    }).encode("utf-8")

    for model in models:
        if model in disabled_models:
            continue
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )

        for retry in range(2):
            req = urllib.request.Request(
                url,
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=180) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                cand = (parts[0].get("text") or "") if parts else ""
                if not cand:
                    break
                parsed = json.loads(strip_fence(cand))
                items = parsed.get("items", parsed if isinstance(parsed, list) else [])
                if isinstance(items, list) and items:
                    return items, model
                break
            except urllib.error.HTTPError as e:
                full_err = e.read().decode("utf-8", errors="ignore")
                print(f"[WARN] Model {model} HTTP {e.code}: {full_err[:420]}")
                if e.code == 404:
                    disabled_models.add(model)
                    break
                if e.code == 429:
                    if is_daily_quota_error(full_err):
                        print(f"[INFO] Disabling {model} for remainder of run (daily quota reached).")
                        disabled_models.add(model)
                        break
                    rpm_limited_counts[model] += 1
                    if retry == 0:
                        time.sleep(16.0)
                        continue
                    if rpm_limited_counts[model] >= 2:
                        disabled_models.add(model)
                    break
                if e.code in (400, 500, 503):
                    break
                return None, "extractive"
            except Exception as e:
                print(f"[WARN] Model {model} failed: {e}")
                break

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
    return {"version": 3, "updated_at": "", "chats": {}}

def compute_distilled_base_path(item: dict) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        return DISTILLED_DIR / "miscellaneous" / f"{rel_under_chats.stem}.md"
    sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
    return DISTILLED_DIR / item["subject"] / sub_rel

def render_segment_markdown(seg: dict, subj: str) -> str:
    out = [f"### {seg['turn_range']} (`{seg['model']}`)", seg.get("summary", "").strip(), ""]
    for kf in seg.get("key_facts", []):
        out.append(f"- {kf}")
    for m in seg.get("mistakes", []):
        out.append(
            f"- **Drill [{m.get('subject', subj)} / {m.get('topic', 'General')} · {m.get('error', 'Review')}]:** {m.get('action', '')}"
        )
    for mk in seg.get("mocks", []):
        out.append(
            f"- **Mock [{mk.get('platform', 'Mock')}]:** Score `{mk.get('score', '-')}` | %ile `{mk.get('percentile', '-')}`"
        )
    out.append("")
    return "\n".join(out)

def write_distilled_cards(item: dict, chat_rec: dict, old_part_paths: list[str]) -> tuple[str, list[str]]:
    subj = item["subject"]
    main_file = compute_distilled_base_path(item)
    main_file.parent.mkdir(parents=True, exist_ok=True)
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"
    segs = chat_rec.get("segments", [])

    for op in old_part_paths:
        p_op = Path(op)
        if p_op.exists():
            p_op.unlink()

    part_blocks = [render_segment_markdown(s, subj) for s in segs]
    body_combined = "\n".join(part_blocks)
    created_parts: list[str] = []

    if len(segs) == 1 or len(body_combined) <= MEGA_DISTILLED_SPLIT_CHARS:
        lines = [
            f"<!-- source-path: {item['rel_path']} -->",
            "",
            f"# {item['title']} (Distilled)",
            "",
            f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Engine:** `{chat_rec.get('model', 'extractive')}` | **Segments:** {len(segs)}",
            f"- **Source:** `{item['rel_path']}` ([raw]({src_url}))",
            f"- **Concepts:** {', '.join(chat_rec.get('concepts', [])[:15]) or 'general'}",
            "",
        ]
        if len(segs) == 1:
            lines.extend(["## Summary", chat_rec.get("summary", "").strip(), "", "## Key Takeaways & Formulas"])
            for kf in chat_rec.get("key_facts", []):
                lines.append(f"- {kf}")
            if chat_rec.get("mistakes"):
                lines.extend(["", "## Mistakes & Drills"])
                for m in chat_rec["mistakes"]:
                    lines.append(
                        f"- **{m.get('subject', subj)} / {m.get('topic', 'General')}** "
                        f"({m.get('platform', 'Self')} — {m.get('error', 'Review')}): {m.get('action', '')}"
                    )
            if chat_rec.get("mocks"):
                lines.extend(["", "## Mock Snapshot"])
                for mk in chat_rec["mocks"]:
                    lines.append(
                        f"- **{mk.get('platform', 'Mock')}** ({mk.get('exam', 'SBI PO')}): "
                        f"Score `{mk.get('score', '-')}` | Percentile `{mk.get('percentile', '-')}` | "
                        f"Focus: {mk.get('weakest_area', '-')}"
                    )
        else:
            lines.extend(["## Segment-by-Segment Notes", "", body_combined.strip()])

        main_file.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
        return main_file.as_posix(), created_parts

    part_chunks = []
    cur_buf = []
    cur_len = 0
    for blk in part_blocks:
        if cur_buf and cur_len + len(blk) > 19_000:
            part_chunks.append(cur_buf)
            cur_buf = []
            cur_len = 0
        cur_buf.append(blk)
        cur_len += len(blk)
    if cur_buf:
        part_chunks.append(cur_buf)

    for idx, chunk_blks in enumerate(part_chunks, 1):
        part_file = main_file.with_name(f"{main_file.stem} - Part {idx:02d}.md")
        p_lines = [
            f"<!-- source-segment: {item['rel_path']} -->",
            "",
            f"# {item['title']} — Distilled Archive (Part {idx}/{len(part_chunks)})",
            "",
            f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Source Segment:** `{item['rel_path']}` ([raw]({src_url}))",
            "",
            *chunk_blks,
        ]
        part_file.write_text("\n".join(p_lines).strip() + "\n", encoding="utf-8")
        created_parts.append(part_file.as_posix())

    latest_blks = part_blocks[-3:][::-1]
    exec_lines = [
        f"<!-- source-path: {item['rel_path']} -->",
        "",
        f"# {item['title']} (Distilled Master · {len(segs)} Segments)",
        "",
        f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Engine:** `{chat_rec.get('model', 'extractive')}`",
        f"- **Source:** `{item['rel_path']}` ([raw]({src_url}))",
        f"- **Archive Parts:** {len(created_parts)} (`{main_file.stem} - Part 01..{len(created_parts):02d}.md`)",
        f"- **Concepts:** {', '.join(chat_rec.get('concepts', [])[:15]) or 'general'}",
        "",
        "## Thread Overview & Latest Segments",
        chat_rec.get("summary", "").strip(),
        "",
        *latest_blks,
    ]
    exec_txt = "\n".join(exec_lines).strip()
    if len(exec_txt) > 9500:
        exec_txt = exec_txt[:9400].rstrip() + "\n"
    main_file.write_text(exec_txt + "\n", encoding="utf-8")
    return main_file.as_posix(), created_parts

def rebuild_core_trackers(journal: dict) -> None:
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    chats = journal.get("chats", {})
    today = date.today()

    all_mistakes = []
    all_mocks = []
    topic_counts: Counter = Counter()
    error_counts: Counter = Counter()
    latest_topic_action: dict[tuple[str, str], dict] = {}

    for rel, rec in chats.items():
        d_str = rec.get("date", "")
        for m in rec.get("mistakes", []):
            subj, topic = canonicalize_subject_and_topic(
                m.get("subject") or rec.get("subject") or "General",
                m.get("topic") or "General",
            )
            err = (m.get("error") or "Review").strip()
            plat = (m.get("platform") or "Self").strip()
            act = (m.get("action") or "").strip()
            entry = {
                "date": d_str,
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
            prev_t = latest_topic_action.get((subj, topic))
            if not prev_t or d_str >= prev_t["date"]:
                latest_topic_action[(subj, topic)] = entry

        for mk in rec.get("mocks", []):
            all_mocks.append({
                "date": d_str,
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
                "source": rel,
            })

    due_today = []
    for (subj, topic), info in latest_topic_action.items():
        try:
            d_obj = datetime.strptime(info["date"], "%Y-%m-%d").date()
            age = (today - d_obj).days
        except Exception:
            age = 1
        if age in (1, 3, 7, 14, 21) or (age == 0 and topic_counts[(subj, topic)] >= 2):
            due_today.append((topic_counts[(subj, topic)], age, subj, topic, info["action"]))
    due_today.sort(key=lambda x: (x[0], -x[1]), reverse=True)

    radar = [
        "# Weak Areas & Mistake Radar",
        "",
        f"> Auto-generated on `{today.isoformat()}` | Tracked Mistakes: **{len(all_mistakes)}**",
        "",
        "## 🔥 Due Today for Spaced Revision",
    ]
    if due_today:
        for cnt, age, subj, topic, act in due_today[:8]:
            radar.append(f"- **{subj} → {topic}** ({cnt}x, {age}d ago) — Drill: {act}")
    else:
        radar.append("- No interval drills due today; focus on top recurring weak topics below.")

    radar.extend(["", "## Top Recurring Weak Topics"])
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

    sb = [
        "# Mock Scoreboard (SBI PO 2027)",
        "",
        f"> Updated `{today.isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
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
        "- Clear `Due Today for Spaced Revision` drills before starting new mock tests.",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
    ]
    (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl) + "\n", encoding="utf-8")

def migrate_legacy_entry(prev: dict | None, item: dict, segments: list[dict]) -> dict[str, dict]:
    cached_by_sha: dict[str, dict] = {}
    if not prev:
        return cached_by_sha
    if isinstance(prev.get("segments"), list):
        for s in prev["segments"]:
            if s.get("sha1"):
                cached_by_sha[s["sha1"]] = s
    elif len(segments) == 1 and prev.get("sha1") == segments[0]["sha1"]:
        cached_by_sha[segments[0]["sha1"]] = {
            "idx": 1,
            "turn_range": "Full",
            "sha1": segments[0]["sha1"],
            "model": prev.get("model", "extractive"),
            "summary": prev.get("summary", ""),
            "key_facts": prev.get("key_facts", []),
            "concepts": prev.get("concepts", []),
            "mistakes": prev.get("mistakes", []),
            "mocks": prev.get("mocks", []),
            "distilled_at": prev.get("distilled_at", ""),
        }
    return cached_by_sha

def merge_chat_segments(item: dict, seg_records: list[dict]) -> dict:
    concepts = []
    seen_c = set()
    key_facts = []
    seen_kf = set()
    mistakes = []
    seen_m = set()
    mocks = []
    seen_mk = set()
    models_used = Counter()

    for s in reversed(seg_records):
        models_used[s.get("model", "extractive")] += 1
        for c in s.get("concepts", []):
            cl = str(c).strip().lower()
            if cl and cl not in seen_c:
                seen_c.add(cl)
                concepts.append(cl)
        for kf in s.get("key_facts", []):
            kfs = str(kf).strip()
            if kfs and kfs not in seen_kf:
                seen_kf.add(kfs)
                key_facts.append(kfs)
        for m in s.get("mistakes", []):
            mk_key = (m.get("subject", "").lower(), m.get("topic", "").lower(), m.get("error", "").lower(), m.get("action", "").lower())
            if mk_key not in seen_m:
                seen_m.add(mk_key)
                mistakes.append(m)
        for mk in s.get("mocks", []):
            m_key = (mk.get("platform", ""), mk.get("exam", ""), mk.get("score", ""))
            if m_key not in seen_mk:
                seen_mk.add(m_key)
                mocks.append(mk)

    for ex in parse_explicit_tracks(item["text"]):
        mk_key = (ex["subject"].lower(), ex["topic"].lower(), ex["error"].lower(), ex["action"].lower())
        if mk_key not in seen_m:
            seen_m.add(mk_key)
            mistakes.append(ex)

    if len(seg_records) == 1:
        summary = seg_records[0].get("summary", "")
    else:
        latest_summaries = [s.get("summary", "").strip() for s in seg_records[-2:] if s.get("summary")]
        summary = f"({len(seg_records)} segments) " + " ".join(latest_summaries)
        summary = summary[:650].strip()

    non_ext = [m for m in models_used if m != "extractive"]
    if models_used.get("extractive", 0) == len(seg_records):
        overall_model = "extractive"
    elif models_used.get("extractive", 0) > 0:
        overall_model = f"{non_ext[0]}+partial"
    else:
        overall_model = models_used.most_common(1)[0][0]

    return {
        "sha1": item["sha1"],
        "subject": item["subject"],
        "title": item["title"],
        "date": item["date"],
        "mtime": item["mtime"],
        "model": overall_model,
        "summary": summary,
        "key_facts": key_facts[:8],
        "concepts": concepts[:20],
        "mistakes": mistakes,
        "mocks": mocks,
        "segments": seg_records,
        "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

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

    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_rec = chats_map[old_rel]
            for p_str in [old_rec.get("distilled_path")] + list(old_rec.get("part_paths") or []):
                if p_str and Path(p_str).exists():
                    Path(p_str).unlink()
            del chats_map[old_rel]

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    pending_units = []
    chat_segments_plan: dict[str, tuple[dict, list[dict], dict[str, dict], bool]] = {}

    for item in discovered:
        rel = item["rel_path"]
        prev = chats_map.get(rel)
        segments = split_chat_into_segments(rel, item["text"])
        cached_by_sha = migrate_legacy_entry(prev, item, segments)

        expected_main = compute_distilled_base_path(item).as_posix()
        files_missing = not Path(expected_main).exists()
        need_any_write = files_missing or (not prev) or (prev.get("sha1") != item["sha1"]) or (prev.get("distilled_path") != expected_main)

        chat_segments_plan[rel] = (item, segments, cached_by_sha, need_any_write)

        for seg in segments:
            hit = cached_by_sha.get(seg["sha1"])
            is_new = hit is None
            is_upgrade = bool(api_key and hit and hit.get("model") == "extractive")
            if is_new or is_upgrade:
                priority = 2 if (is_new and seg["idx"] == len(segments)) else (1 if is_new else 0)
                pending_units.append((
                    priority,
                    item["mtime"],
                    seg["idx"],
                    {
                        "unit_id": seg["unit_id"],
                        "rel_path": rel,
                        "seg_idx": seg["idx"],
                        "turn_range": seg["turn_range"],
                        "subject": item["subject"],
                        "title": item["title"],
                        "date": item["date"],
                        "text": seg["text"],
                        "sha1": seg["sha1"],
                    },
                ))

    pending_units.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    ordered_units = [x[3] for x in pending_units]

    packs = []
    cur_pack = []
    cur_chars = 0
    for u in ordered_units:
        sz = min(len(u["text"]), MAX_UNIT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_UNITS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(u)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)

    api_calls = 0
    units_processed = 0
    disabled_models: set[str] = set()
    rpm_limited_counts: Counter = Counter()
    new_seg_results: dict[str, dict[str, dict]] = {}

    for pack in packs:
        llm_results = None
        used_model = "extractive"
        available_models = [m for m in models if m not in disabled_models]

        if api_key and available_models and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, models, api_key, disabled_models, rpm_limited_counts
            )
            api_calls += 1

        by_unit_id = {}
        if llm_results:
            for r in llm_results:
                uid = str(r.get("unit_id", "")).strip()
                if uid:
                    by_unit_id[uid] = r

        for u in pack:
            r = by_unit_id.get(u["unit_id"])
            if r:
                norm_mistakes = []
                seen_k = set()
                for m in (r.get("mistakes") or []):
                    subj, topic = canonicalize_subject_and_topic(
                        str(m.get("subject") or u["subject"]),
                        str(m.get("topic") or "General"),
                    )
                    err = str(m.get("error") or "Review").strip()
                    key = (subj.lower(), topic.lower(), err.lower())
                    if key not in seen_k:
                        seen_k.add(key)
                        norm_mistakes.append({
                            "subject": subj,
                            "topic": topic,
                            "platform": str(m.get("platform") or "Self").strip(),
                            "error": err,
                            "action": str(m.get("action") or "").strip(),
                        })

                seg_rec = {
                    "idx": u["seg_idx"],
                    "turn_range": u["turn_range"],
                    "sha1": u["sha1"],
                    "model": used_model,
                    "summary": str(r.get("summary", "")).strip(),
                    "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()],
                    "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()],
                    "mistakes": norm_mistakes,
                    "mocks": r.get("mocks") or [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                fb = extractive_fallback(u)
                seg_rec = {
                    "idx": u["seg_idx"],
                    "turn_range": u["turn_range"],
                    "sha1": u["sha1"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = seg_rec
            units_processed += 1

    chats_written = 0
    for rel, (item, segments, cached_by_sha, need_any_write) in chat_segments_plan.items():
        updated_map = new_seg_results.get(rel, {})
        if not updated_map and not need_any_write:
            if chats_map.get(rel) and not chats_map[rel].get("segments"):
                chats_map[rel]["segments"] = list(cached_by_sha.values())
            continue

        merged_segs = []
        for seg in segments:
            s_rec = updated_map.get(seg["sha1"]) or cached_by_sha.get(seg["sha1"])
            if not s_rec:
                fb = extractive_fallback({
                    "unit_id": seg["unit_id"],
                    "title": item["title"],
                    "text": seg["text"],
                })
                s_rec = {
                    "idx": seg["idx"],
                    "turn_range": seg["turn_range"],
                    "sha1": seg["sha1"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                s_rec = dict(s_rec)
                s_rec["idx"] = seg["idx"]
                s_rec["turn_range"] = seg["turn_range"]
            merged_segs.append(s_rec)

        prev_rec = chats_map.get(rel) or {}
        old_dist_path = prev_rec.get("distilled_path")
        old_parts = list(prev_rec.get("part_paths") or [])

        chat_rec = merge_chat_segments(item, merged_segs)
        main_path, part_paths = write_distilled_cards(item, chat_rec, old_parts)
        if old_dist_path and old_dist_path != main_path and Path(old_dist_path).exists():
            Path(old_dist_path).unlink()

        chat_rec["distilled_path"] = main_path
        chat_rec["part_paths"] = part_paths
        chats_map[rel] = chat_rec
        chats_written += 1

    journal["version"] = 3
    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
        f"distill.py complete: chats={len(discovered)}, pending_segments={len(ordered_units)}, "
        f"segments_processed={units_processed}, chats_written={chats_written}, "
        f"api_calls={api_calls}, total_journal={len(chats_map)}"
    )

if __name__ == "__main__":
    main()
```


---
## FILE: `chats/Adjectives.md` [Part 1/5 · Header / TOC]

# Adjectives[KB]

> **Model:** gemini-4-hydrogen | **Updated:** 2026-12-02 04:19 UTC

## System Instructions

Role: Teacher Subject: English Topic: Adjectives

## User

Comprehensive analysis of the common errors in the usage of adjectives in detail

## Model

Adjectives are essential for adding precision, detail, and nuance to nouns and pronouns. However, because adjectives interact closely with adverbs, determiners, syntax, and idiomatic comparisons, they are one of the most frequent sources of grammatical errors—even among advanced speakers.

Below is a comprehensive, analytical breakdown of the common errors in the usage of adjectives, categorized by grammatical function, along with the underlying rules and clear corrections.


---
## FILE: `chats/Adjectives.md` [Part 2/5 · 1. Errors in Degrees of Comparison]

## 1. Errors in Degrees of Comparison

Comparing qualities accurately requires strict attention to structure, logic, and word morphology.

### 1.1 Double Comparatives and Superlatives
English forms comparatives and superlatives either by adding suffixes (*-er / -est*) for short adjectives or by placing *more / most* before longer adjectives. Using both simultaneously is redundant and incorrect.
* ✗ *She is **more taller** than her sister.*
* ✓ *She is **taller** than her sister.*
* ✗ *This is the **most smartest** solution.*
* ✓ *This is the **smartest** solution.*

### 1.2 Faulty (Illogical) Comparisons
You must compare like with like. A common error occurs when a writer accidentally compares a *feature* of one thing to the *entirety* of another.
* ✗ *The climate of Bengaluru is better than **Mumbai**.* *(Illogical: compares a climate to a city.)*
* ✓ *The climate of Bengaluru is better than **that of Mumbai**.* *(or **Mumbai’s**)*

### 1.3 Omission of "Other" or "Else" in Exclusive Comparisons
When comparing one member of a group against the rest of that same group using a comparative adjective, you must exclude the subject from the comparison using **other** or **else**; otherwise, the subject is illogically compared against itself.
* ✗ *Gold is more precious than **any metal**.* *(Implies gold is more precious than gold.)*
* ✓ *Gold is more precious than **any other metal**.*
* ✗ *He is more intelligent than **anyone** in his class.*
* ✓ *He is more intelligent than **anyone else** in his class.*

*(Note: Do **not** use "other" with a superlative: ✓ "Gold is the most precious of **all** metals," not "all other metals.")*

### 1.4 Confusing Comparative and Superlative for Two Entities
The superlative degree is reserved for comparing **three or more** items. When comparing exactly **two** items, you must use the comparative degree—preceded by the definite article **"the"** in *of the two* constructions.
* ✗ *Of the two sisters, Maya is the **tallest**.*
* ✓ *Of the two sisters, Maya is the **taller**.*

### 1.5 Latinate Comparatives and "Preferable"
Adjectives ending in **-ior** derived from Latin—*senior, junior, superior, inferior, prior, anterior, posterior*—along with *preferable*, inherently contain a comparative meaning.
1. They take the preposition **to**, never **than**.
2. They never take *more* or *most*.
* ✗ *He is **more senior than** me.*
* ✓ *He is **senior to** me.*
* ✗ *Tea is **more preferable than** coffee.*
* ✓ *Tea is **preferable to** coffee.*

### 1.6 Non-Gradable (Absolute) Adjectives
Words that express an absolute state—such as *unique, universal, eternal, dead, complete, perfect, empty, supreme, chief, round, square*—logically cannot be graded.
* ✗ *That is the **most unique** painting I have ever seen.*
* ✓ *That is a **unique** painting.* *(Or, if qualifying: "a **truly** unique painting.")*

*(Stylistic nuance: While rhetoric occasionally breaks this rule—such as "a more perfect union"—traditional formal grammar and competitive exams strictly penalize grading absolute adjectives.)*

### 1.7 Redundancy with "Comparatively" and "Relatively"
The adverbs *comparatively* and *relatively* already establish a comparison. Therefore, they must be followed by the **positive** degree, not the comparative.
* ✗ *The weather is **comparatively better** today.*
* ✓ *The weather is **comparatively good** today.* (OR *The weather is **better** today.*)

### 1.8 Parallelism & Incomplete Double Comparisons
1. **Parallelism:** When joining two adjectives comparing the same subject, both must be in the same degree.
   * ✗ *He is **wiser and honest** than his brother.*
   * ✓ *He is **wiser and more honest** than his brother.*
2. **Incomplete Double Comparisons:** When combining *as...as* with a comparative in one sentence, both structures must be grammatically complete.
   * ✗ *She is **as intelligent, if not more intelligent than**, her peers.*
   * ✓ *She is **as intelligent as**, if not more intelligent than, her peers.*

## 2. Adjective vs. Adverb Confusion

Adjectives modify nouns and pronouns; adverbs modify verbs, adjectives, and other adverbs. Confusion arises primarily around verbs of perception and words ending in *-ly*.

### 2.1 Action Verbs vs. Linking (Copular) Verbs
Action verbs require **adverbs** to describe *how* an action is performed. Linking verbs (*be, seem, appear, become*) and verbs of sensation (*look, feel, smell, taste, sound*) require **predicate adjectives** when they describe the state or quality of the subject.
* ✗ *He ran **quick** to catch the train.* *(Modifies the action verb "ran".)*
* ✓ *He ran **quickly** to catch the train.*
* ✗ *The soup smells **deliciously**.* *(Describes the soup, not the soup's ability to sniff!)*
* ✓ *The soup smells **delicious**.*

**Classic Trap (*Feel bad* vs. *Feel badly*):**
* ✓ *I feel **bad** about missing the meeting.* *(Correct: expresses an emotional or physical state.)*
* ✗ *I feel **badly** about missing the meeting.* *(Strictly speaking, "feel badly" means your fingertips have an impaired sense of touch.)*

### 2.2 The "-ly" Adjective Trap
Because many adverbs end in *-ly*, learners mistakenly treat all *-ly* words as adverbs. Several common words ending in *-ly* are strictly **adjectives**: *friendly, lovely, lonely, cowardly, miserly, brotherly, lively, deadly, silly*. You cannot use them to modify a verb directly; instead, use an adverbial phrase (*in a [adjective] manner/way*).
* ✗ *She smiled at me **friendly**.*
* ✓ *She smiled at me **in a friendly manner**.*
* ✗ *The soldier behaved **cowardly**.*
* ✓ *The soldier behaved **in a cowardly way**.* (OR *cowardly* used as an adjective: *His behavior was cowardly.*)

### 2.3 Commonly Confused Modifiers: *Good vs. Well* and *Very vs. Too*
* **Good vs. Well:** *Good* is an adjective; *well* is normally an adverb. However, *well* functions as an adjective when referring to **health**.
  * ✗ *She speaks English very **good**.*
  * ✓ *She speaks English very **well**.*
  * ✓ *I am **well**.* (Health) vs. ✓ *I am **good**.* (General state/moral quality)
* **Very vs. Too:** *Very* indicates a high degree (positive or negative). **Too** implies an *excessive* degree—meaning "more than is desirable or manageable"—and usually implies a negative consequence. Using *too* to mean *very* in purely positive contexts is a widespread error.
  * ✗ *The movie was **too** good!* *(Incorrect if you simply mean it was wonderful.)*
  * ✓ *The movie was **very** good!*
  * ✓ *The coffee is **too** hot to drink.* *(Excessive heat prevents drinking.)*


---
## FILE: `chats/Adjectives.md` [Part 3/5 · 3. Errors in Determiners & Quantitative Adjectives]

## 3. Errors in Determiners & Quantitative Adjectives

Determiners and quantifiers behave like adjectives by modifying nouns, and errors here typically involve countable vs. uncountable nouns or numerical precision.

### 3.1 *Few / A Few / The Few* vs. *Little / A Little / The Little*
Mixing countable and uncountable categories—or missing the positive/negative implication of the article—changes the meaning entirely.

| Concept | Countable (Plural Nouns) | Uncountable (Mass Nouns) | Meaning |
| :--- | :--- | :--- | :--- |
| **Negative / Negligible** | **Few** | **Little** | Hardly any; almost none (insufficient) |
| **Positive / Moderate** | **A few** | **A little** | Some; a small number/amount (sufficient) |
| **Specific / Total Available** | **The few** | **The little** | Not many/much, but all that is available |

* ✗ *I have **few** money, so I cannot buy lunch.* *(Money is uncountable.)*
* ✓ *I have **little** money, so I cannot buy lunch.*
* ✗ *There is **little** hope left, so don't give up!* *(Contradictory: "little" means almost zero hope.)*
* ✓ *There is **a little** hope left, so don't give up!*

### 3.2 *Fewer* vs. *Less*
* **Fewer** modifies plural countable nouns (individual units).
* **Less** modifies uncountable nouns (bulk quantity/volume).
* ✗ *There are **less** students in class today.*
* ✓ *There are **fewer** students in class today.*

*(Important Exception: Use **less** with plural nouns representing a single lump sum of **time, money, distance, or weight**: ✓ "It takes **less** than two hours"; ✓ "It costs **less** than ten dollars.")*

### 3.3 *Some* vs. *Any*
* **Some** is standard in affirmative statements, and in polite offers or requests where you expect "yes."
* **Any** is standard in negative sentences and neutral questions.
* ✗ *I don't have **some** time to spare.*
* ✓ *I don't have **any** time to spare.*
* ✓ *Would you like **some** tea?* *(Polite offer)*

### 3.4 *Each / Every* and *Either / Neither*
* **Each** refers to two or more items individually; **Every** refers to three or more items collectively. Furthermore, *each* can function as a pronoun, whereas *every* is strictly an adjective and cannot directly precede *of*.
  * ✗ ***Every** of the students passed the exam.*
  * ✓ ***Each** of the students passed the exam.* (OR ***Every one** of the students...*)
* **Either / Neither** are strictly used for **two** options. For **three or more**, use **any / none**.
  * ✗ ***Neither** of the four candidates was selected.*
  * ✓ ***None** of the four candidates was selected.*

### 3.5 *Many* vs. *Much* & Subject-Verb Agreement
* **Many** = countable; **Much** = uncountable. (In affirmative prose, *a lot of / plenty of* is often preferred over *much*.)
* **Many a** takes a **singular noun** and a **singular verb**, whereas **A great many** takes a **plural noun** and a **plural verb**.
  * ✗ *Many a **soldiers were** killed.*
  * ✓ *Many a **soldier was** killed.*


---
## FILE: `chats/Adjectives.md` [Part 4/5 · 4. Syntactic and Positional Errors]

## 4. Syntactic and Positional Errors

Where an adjective sits in a sentence—and how it is punctuated or hyphenated—is governed by strict syntactic rules.

### 4.1 Order of Cumulative Adjectives (OSASCOMP)
When multiple adjectives precede a noun and build upon one another (cumulative adjectives), they must follow a fixed natural order in English:
> **Determiner $\rightarrow$ Opinion $\rightarrow$ Size $\rightarrow$ Age $\rightarrow$ Shape $\rightarrow$ Color $\rightarrow$ Origin $\rightarrow$ Material $\rightarrow$ Purpose + Noun**

* ✗ *She bought a **wooden square old small** box.*
* ✓ *She bought a **small old square wooden** box.* *(Size $\rightarrow$ Age $\rightarrow$ Shape $\rightarrow$ Material)*

**Comma Punctuation Rule:**
* **Cumulative adjectives** (following OSASCOMP) do **not** take commas: ✓ *a large Italian leather sofa.*
* **Coordinate adjectives** (same category, usually opinion, where you could insert *and* or reverse their order) **must** take a comma: ✓ *a cold, windy evening* (since *a windy and cold evening* makes sense).

### 4.2 Attributive-Only vs. Predicative-Only Adjectives
Most adjectives can sit either before a noun (**attributive**: *a happy child*) or after a linking verb (**predicative**: *the child is happy*). However, some are restricted to one position:
* **Predicative-only** (especially *a-* adjectives like *afraid, asleep, awake, alive, alone, ashamed, aware*): Cannot directly precede a noun.
  * ✗ *I saw an **asleep** baby.*
  * ✓ *I saw a **sleeping** baby.* / ✓ *The baby was **asleep**.*
  * ✗ *The **alone** man walked down the street.*
  * ✓ *The **lonely** man walked down the street.* / ✓ *The man was **alone**.*
* **Attributive-only** (*main, sheer, utter, mere, former, elder, indoor*): Cannot sit alone after a linking verb.
  * ✗ *The reason for his absence was **main**.*
  * ✓ *That was the **main** reason for his absence.*

### 4.3 Postpositive Adjectives (Following the Word They Modify)
Adjectives must follow—not precede—indefinite pronouns (*something, anyone, nothing, everywhere*), and certain specific adjectives like **enough** (when modifying another adjective) and **worth**.
* ✗ *I want to read **interesting something**.*
* ✓ *I want to read **something interesting**.*
* ✗ *She is **enough smart** to figure it out.*
* ✓ *She is **smart enough** to figure it out.* *(Note: "enough" precedes nouns: ✓ "enough money," and follows adjectives/adverbs: ✓ "tall enough.")*
* ✗ *It is a **worth watching** movie.*
* ✓ *It is a movie **worth watching**.*

### 4.4 Predeterminer Placement Errors
1. **All and Both:** Must come **before** possessives (*my, his, their*) and articles (*the*), never after.
   * ✗ ***My both** friends are doctors.*
   * ✓ ***Both my** friends are doctors.* (OR ***Both of my** friends...*)
2. **Whole vs. All:** *Whole* follows *the* when modifying singular countable nouns (*the whole town*), whereas *all* precedes *the* (*all the towns*). With proper nouns (countries/cities), use *the whole of*.
   * ✗ ***Whole** India celebrated the victory.*
   * ✓ ***The whole of** India celebrated the victory.* (OR ***All** India...*)
3. **So, Too, As, How + Adjective + Article:** When these adverbs modify an adjective before a singular countable noun, the article *a/an* moves **after** the adjective.
   * ✗ *He is **a so good** teacher.*
   * ✓ *He is **so good a** teacher.* (OR *He is **such a good** teacher.*)

### 4.5 Compound Adjectives (Singularization and Hyphenation)
When a number and a noun combine to act as a single compound adjective before another noun, the unit noun **remains singular** and is linked by **hyphens**.
* ✗ *He is a **five-years-old** boy.*
* ✓ *He is a **five-year-old** boy.*
* ✗ *I found a **hundred-rupees** note.*
* ✓ *I found a **hundred-rupee** note.*

*(Note: When used predicatively after the verb, it reverts to a standard plural noun phrase without hyphens: ✓ "The boy is five years old.")*

### 4.6 Nominalized Adjectives (*The + Adjective*)
When "the + adjective" refers to an entire class of people (*the rich, the poor, the blind, the elderly, the unemployed*), it acts as a plural noun.
1. Never add an **-s** to the adjective.
2. Always pair it with a **plural verb**.
* ✗ *The **poors is** struggling due to inflation.*
* ✓ *The **poor are** struggling due to inflation.*

### 4.7 Dangling / Misplaced Adjectival Phrases
An introductory participial or adjectival phrase must logically modify the **subject** that immediately follows the comma.
* ✗ *Covered in mud, the owner finally washed the dog.* *(Implies the owner was covered in mud.)*
* ✓ *Covered in mud, the dog was finally washed by its owner.*

## 5. Errors with Participial Adjectives (*-ing* vs. *-ed*)

Present participles (*-ing*) and past participles (*-ed*) frequently function as adjectives, but reversing them swaps the cause and the experiencer:
* **-ing (Active / Causative):** Describes the person or thing *causing* the feeling (*boring, confusing, tiring, frightening*).
* **-ed (Passive / Experiential):** Describes the person *experiencing* the feeling (*bored, confused, tired, frightened*).

* ✗ *I am very **boring** in this lecture.* *(Means you are making others bored!)*
* ✓ *I am very **bored** in this lecture.* *(You are experiencing boredom.)*
* ✓ *The lecture is very **boring**.* *(The lecture is causing boredom.)*

*(Bonus nuance: Normally, **very** modifies present participles [✓ "very interesting"], while **much / very much** modifies past participles [✗ "very surprised" in strict traditional usage, though "very tired," "very pleased," and "very surprised" have become fully accepted in modern English because these participles act as pure adjectives].)*


---
## FILE: `chats/Adjectives.md` [Part 5/5 · 6. Commonly Confused Adjective Pairs]

## 6. Commonly Confused Adjective Pairs

Many errors arise from choosing an adjective whose meaning is close to, but distinct from, what the context demands.

| Pair | Rule & Distinction | Incorrect (✗) vs. Correct (✓) |
| :--- | :--- | :--- |
| **Elder / Eldest**<br>vs.<br>**Older / Oldest** | *Elder/Eldest* apply strictly to **people within the same family**. *Elder* cannot be followed by *than*. *Older/Oldest* apply to anyone/anything and take *than*. | ✗ *She is **elder than** me.*<br>✓ *She is **older than** me.*<br>✓ *She is my **elder** sister.* |
| **Farther**<br>vs.<br>**Further** | *Farther* refers to measurable **physical distance**. *Further* means **"additional"** or figurative advancement. | ✗ *Wait for **farther** instructions.*<br>✓ *Wait for **further** instructions.*<br>✓ *Delhi is **farther** than Agra.* |
| **Later / Latest**<br>vs.<br>**Latter / Last** | *Later/Latest* refer to **time**. *Latter/Last* refer to **order/position** (*latter* for two items; *last* for three or more). | ✗ *Of tea and coffee, I prefer the **later**.*<br>✓ *Of tea and coffee, I prefer the **latter**.*<br>✓ *What is the **latest** news?* |
| **Nearest**<br>vs.<br>**Next** | *Nearest* denotes shortest **physical distance**. *Next* denotes **sequence or order**. | ✗ *Take me to the **next** hospital.* *(Unless you already passed one.)*<br>✓ *Take me to the **nearest** hospital.* |
| **Oral**<br>vs.<br>**Verbal** | *Oral* means **spoken** (by mouth). *Verbal* means **using words** (either spoken or written). | ✗ *We had a **verbal** exam.* *(All exams use words!)*<br>✓ *We had an **oral** exam.* |
| **Historic**<br>vs.<br>**Historical** | *Historic* means **famous or momentous** in history. *Historical* means **relating to past history**. | ✗ *The moon landing was a **historical** event.*<br>✓ *The moon landing was a **historic** event.*<br>✓ *I love reading **historical** novels.* |
| **Economic**<br>vs.<br>**Economical** | *Economic* relates to the **economy/finances**. *Economical* means **thrifty or cost-effective**. | ✗ *This hybrid car is very **economic**.*<br>✓ *This hybrid car is very **economical**.*<br>✓ *The country faces an **economic** crisis.* |
| **Childlike**<br>vs.<br>**Childish** | *Childlike* is positive (**innocent, pure**). *Childish* is negative (**immature, silly**). | ✗ *Stop throwing **childlike** tantrums.*<br>✓ *Stop throwing **childish** tantrums.*<br>✓ *She has a **childlike** sense of wonder.* |
| **Mutual**<br>vs.<br>**Common** | *Mutual* means **reciprocal** (felt by A toward B and B toward A). *Common* means **shared** by two or more parties. | ✗ *John is our **mutual** friend.* *(Strict formal rule)*<br>✓ *John is our **common** friend.*<br>✓ *We share **mutual** respect.* |

### Summary Checklist for Error-Free Adjective Usage
When editing your writing or analyzing sentences for errors, ask yourself these five diagnostic questions:
1. **Comparison Logic:** Am I comparing two like things, using *other* where needed, and avoiding double comparatives or *than* after Latin *-ior* words?
2. **Verb Check:** Does the verb express an *action* (use an adverb) or a *state/sense* (use a predicate adjective)?
3. **Countability:** Is the noun countable (*fewer, many, few*) or uncountable (*less, much, little*)?
4. **Placement:** Do my cumulative adjectives follow **OSASCOMP**? Are *both/all*, *enough*, and indefinite pronoun modifiers in the right positions?
5. **Form & Voice:** Is a hyphenated compound adjective kept singular (*ten-page*), and does the *-ing / -ed* participle accurately match the cause vs. the experiencer?
