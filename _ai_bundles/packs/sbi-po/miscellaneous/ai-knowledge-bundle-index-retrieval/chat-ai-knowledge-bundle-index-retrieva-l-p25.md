# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 25/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 25/40]
<!-- Q-MAP: Q1: Comprehensive analysis of the ways to make our hybrid even b | Q2: 1. First: Add canonical topic taxonomy + fail-fast `429` + ` | Q3: 2. Second: Add Spaced Repetition (`Due Today`) + 1-Tap Revis | Q4: 3. Third: Add Chapter-level embeddings (`semantic.py`) + `we | Q5: 4. Optional later: Private proxy / File Search Store (`gemin | Q6: First. I don't want to compromise on quality. Doesn't Gemini | Q7: 1. Implicit caching never reduces `RPD`: Every `generateCont | Q8: 2. Minimum `4,096`-token prefix + no hit guarantee: On Gemin -->

## User

Comprehensive analysis of the ways to make our hybrid even better

## Model

Looking across your full stack (`Untitled.gs` → `render.py` → `distill.py` → `semantic.py` → `build-kb.py` → `index.html`) and the live November 2026 ecosystem, here are the highest-leverage ways to make your hybrid faster, smarter, quota-proof, and more effective for **SBI PO 2027**.

### Tier 1 — Immediate High-ROI Upgrades (Minimal Code, Zero New Infra)

#### 1. Make `distill.py` Quota-Proof Using Your Actual Free-Tier Profile
Your AI Studio screenshot showed `20 RPD` caps on flagship models while `Flash-Lite` had **`500 RPD`** (`15 RPM`, `250K TPM`) `` and **`Gemma 4`** sits in the **`10K+ RPD`** (`14,400 RPD`, `30 RPM`, `16K` per-call ceiling) `` `` tier:
* **Fail-fast on daily `429`s:** Parse the `429` error body for `PerDay` / `GenerateRequestsPerDay` and disable that model for the rest of the run on the **1st** `429` (saving wasted retries).
* **Tiered Model Routing:** Reserve `gemini-4-hydrogen` / `3.8-flash` (`20 RPD`) for `Semantic Synthesis` and mock scorecards, route routine 5-chat batches through `gemini-3.5-flash-lite` / `3.1-flash-lite` (`500 RPD`) ``, and add a **single-chat `gemma-4` (`<= 12 KB` prompt)** safety net right before `extractive` fallback so even a 500-chat backfill never degrades to offline regex extraction `` ``.
* **Free Context Caching on `3.8 Flash`:** `Gemini 3.8 Flash` includes free context caching on the Free Tier ``—if you ever pass a large fixed rubric or reference syllabus across multiple calls in a run, caching avoids re-counting those input tokens.

#### 2. Canonical SBI PO Taxonomy (Stops Mistake Radar Fragmentation)
Right now the LLM can label the same weak spot `"DI Ratio"`, `"Ratio & Proportion"`, or `"Data Interpretation - Ratios"`, splitting frequency counts in `Weak Areas & Mistake Radar.md`.
* **Upgrade:** Put a fixed **15–20 topic canonical list** per subject (`Quant`, `Reasoning`, `English`, `GA`) inside both `core/Mentor Profile.md` and `distill.py`'s JSON prompt, forcing normalized `topic` strings so recurring traps aggregate cleanly.

#### 3. Spaced Repetition + 1-Tap "Quiz Me" in `Journey & Mistakes`
Right now `Weak Areas & Mistake Radar.md` is a passive log.
* **Upgrade:** Track `review_count` and `next_review_date` (e.g., `1d → 3d → 7d → 21d` intervals) per mistake inside `tracker/journal.json`. Surface a **`🔥 Due Today for Revision`** block in `hot-core.md` and a **"Copy Today's Revision Quiz Prompt"** button inside `index.html`—one tap opens AI Studio with your due mistakes + a prompt to generate a 10-question timed drill from Oliveboard/SBI PO Mains patterns.

#### 4. Chapter-Granular Semantic Embeddings (`kb/` Compendiums & Long Chats)
Right now `semantic.py` computes **one** `768`-dim vector for an entire `kb/` book (`MAX_EMBED_TEXT_CHARS = 1800`) or multi-part chat.
* **Upgrade:** Embed each `split_compendium_by_chapters` section (`ch01`..`ch25`) individually so `semantic_graph.json`, `llms-semantic.txt`, and `## 🔗 Semantically Related Inter-URLs` link straight to the **exact chapter pack** (`ch08-banking-awareness-p1.md`) instead of the generic book record.

### Tier 2 — Architecture & Workflow Smoothness

#### 5. Eliminate the 4-Hour Sync Wait When Needed (`1-Tap Manual Trigger`)
Currently you wait up to 4 hours (`KB_BATCH_HOURS: 4`) or open the Apps Script editor on mobile to run `flushKbSyncNow()`.
* **Upgrade:** Add an `action: 'flush_kb'` branch to `doPost(e)` (or a `CALLBACK_SECRET`-protected `doGet(e)` / Android HTTP Shortcut) and a discreet **"Sync Drive → GitHub"** action in your personal shortcut app so Drive changes hit `ai-kb` on demand in ~15 seconds.

#### 6. Batch Phase 2 PDF Jobs + Multi-Part Orphan Cleanup (`Untitled.gs`)
* **1-Commit PDF Batching:** Phase 2 currently sends `2` GitHub API calls + `1` commit per job (`10` jobs = `10` commits). Reusing `pushBatchToGitHubRepo_()` for `jobs/*.json` turns `10` queued PDFs into **1 single Git Tree commit**.
* **Multi-Part Reset Cleanup:** Track `partIds: [id1, id2, ...]` in `_sync_state.json`. If an earlier-turn edit forces a `mode = 'full'` rebuild on a 2-part chat, trash **all** prior part PDFs instead of leaving `Part 1` orphaned in `AI Studio PDF`.

#### 7. Upgrade `index.html` Search to Client-Side BM25 + Clickable Concept Graph
* **Upgrade:** Replace substring `.includes(t)` scoring in `renderDocSearch()` with a ~40-line **BM25 + concept-tag boost** scorer, and make every `<span class="badge">` concept pill clickable so tapping `oliveboard` or `dopost` filters matching docs and builds a multi-URL semantic bundle in one tap.

#### 8. Capture DI Charts & Puzzle Diagrams Inside `ai-kb` (Not Just PDFs)
Currently `Untitled.gs` sends embedded images (`inlineData` / `driveImage`) only to `render.py` (for PDFs) and drops them from `ai-kb` Markdown—meaning **Data Interpretation graphs, pie charts, and seating screenshots** are invisible to `distill.py` and `semantic.py`.
* **Upgrade:** During `extractCleanChat_` (or a lightweight `gemini-3.5-flash-lite` vision caption step on image attachments), insert a compact **`> [Chart/Image Description]: ...`** block into the `.md` export so DI tables/charts become searchable, distillable, and semantically linked.

### Tier 3 — Ecosystem & Next-Gen Upgrades (Late-2026 Capabilities)

#### 9. Package Your Protocols as a Portable `SKILL.md` (`agentskills.io`)
Since Claude, ChatGPT/Codex, Gemini App, and Gemini CLI all share the **`SKILL.md` open standard** ``:
* Add `skills/sbi-po-mentor/SKILL.md` (with `references/taxonomy.md` and `references/routing.md` ``) in your repo.
* Invoke it inline with `/sbi-po-mentor` inside the **Gemini App** (even stacked alongside another skill), or reuse the exact same folder in **Claude** / **Codex** / **Gemini CLI** without copy-pasting System Instructions.

#### 10. Auto-Generate a Weekly `Gemini Notebook` Bridge Bundle
* Have `build-kb.py` emit one weekly merged file: `_ai_bundles/weekly-study-digest.md` (combining `hot-core.md`, `core/Semantic Synthesis.md`, and the last 7 days of `distilled/`).
* Drop that **1 file** into **Gemini Notebook** (formerly NotebookLM) every Sunday to generate **Audio Overviews (commute revision), Flashcards, Quizzes, and Mind Maps** over your own week's mistakes while using only 1 of your 50 free source slots.

#### 11. Two Paths If You Ever Need `ai-kb` to Be **Private**
Right now `ai-kb` must be public because AI Studio's URL Context tool cannot pass GitHub auth tokens:
* **Option A (Keep URL Context, Make Repo Private):** Put a tiny **Cloudflare Worker** or **Cloud Run** endpoint (Cloud Run free tier gives 2M requests/month ``) in front of a **private** `ai-kb` repo using an unguessable secret path prefix (`>/_ai_bundles/llms.txt`) that injects your GitHub PAT server-side.
* **Option B (Multimodal Managed RAG via Gemini File Search + MCP):** If you ever build a private frontend or query from Gemini CLI / Claude Code / Codex, push your `distilled/` + `kb/` + DI chart images into a **Gemini File Search Store** (`gemini-embedding-2`, free storage and free query-time embeddings—you only pay initial indexing tokens `` ``) or expose your Drive/GitHub data directly via Google's official **Workspace MCP server** (recommended by Google ahead of the Feb 1, 2027 REST agent quota cap) `` ``.

### Recommended Order to Tackle Next (After Confirming Today's Build Runs Cleanly)
1. **First:** Add **canonical topic taxonomy + fail-fast `429` + `gemma-4` fallback** in `distill.py` (protects daily quota & fixes Mistake Radar accuracy).
2. **Second:** Add **Spaced Repetition (`Due Today`) + 1-Tap Revision Quiz** in `distill.py` / `build-kb.py`.
3. **Third:** Add **Chapter-level embeddings** (`semantic.py`) + **`weekly-study-digest.md`** (`build-kb.py`) + **`skills/sbi-po-mentor/SKILL.md`**.
4. **Optional later:** Private proxy / File Search Store (`gemini-embedding-2`) if you ever want sensitive notes indexed too.

## User

First. I don't want to compromise on quality. Doesn't Gemini 4 hydrogen support implicit caching?

## Model

Yes — **`gemini-4-hydrogen` supports implicit caching**, and only implicit caching (`explicit` `cachedContents` / `caches.create` returns an error on Gemini 4) `` ``.

However, **implicit caching will NOT solve your `20 RPD` limit**, for three specific reasons in Google's November 2026 specs:

1. **Implicit caching never reduces `RPD`:** Every `generateContent` call still counts as `1` request against your **`20 RPD`** Free-Tier limit (and `cachedContentTokenCount` is still included inside `promptTokenCount`) `` `` ``.
2. **Minimum `4,096`-token prefix + no hit guarantee:** On Gemini 4 Hydrogen, implicit caching only activates when the **start** of consecutive requests shares a byte-identical prefix of at least **`4,096` tokens** (~3,000 words) `` ``. Even then, Google documents no hit guarantee, and late-November developer tests on `gemini-4-hydrogen` show independent single-turn requests frequently return `cachedContentTokenCount = 0` `` ``.
3. **`Batch API` doesn't bypass Free Tier `20 RPD`:** Although Hydrogen supports the Batch API (`3M` enqueued tokens), Google limits Batch API to the **Paid Tier** `` ``.

### How to Keep 100% Flagship Quality (`gemini-4-hydrogen`) on the Free Tier
You do **not** need to drop to Flash-Lite for daily distillation. Look at the numbers from your AI Studio screenshot:

1. **Pack 10 chats per call instead of 5 (Uses Hydrogen's `1M` context, zero quality loss):**
   * Currently `distill.py` packs at most `5` chats (`~14K` tokens) per call—just ~1.4% of Hydrogen's `1,048,576`-token window ``.
   * Raising `PACK_MAX_CHATS = 10` and `PACK_MAX_CHARS = 110_000` (`~27K` input tokens, `15s` pacing = `~108K` TPM < `250K` TPM cap) cuts **70–80 chats/day down to `7–8` API calls/day**.
   * **`7–8` calls/day fits completely inside `gemini-4-hydrogen`'s `20 RPD` limit**—and across your top 3 full-quality models (`gemini-4-hydrogen` + `3.8-flash` + `3.6-flash` = **`60 RPD`**), you get **~600 chats/day at full flagship quality** before `flash-lite` would ever be touched.

2. **Fix 2 Gemini 4 Hydrogen API quirks in `distill.py` (from Google's Nov 2026 migration guide):**
   * **Remove `"temperature": 0.2` for Gemini 4:** Hydrogen runs at fixed sampling parameters (`temperature: 1.0`, `topP: 0.95`, `topK: 64`) and ignores custom values `` ``.
   * **Add explicit `responseSchema`:** Hydrogen strictly prefers formal Structured Outputs (`responseSchema`) over raw JSON prompting ``, eliminating missed fields when packing 10 chats at once.

3. **Skip redundant `Semantic Synthesis` calls + `PerDay` `429` fast-fail:**
   * Cache a `cluster_hash` in `tracker/semantic_graph.json` so `semantic.py` only spends `1` `gemini-4-hydrogen` call on `core/Semantic Synthesis.md` when clusters actually change (instead of every 4-hour Drive sync).
   * Fail fast on the **1st** `PerDay` `429` so a maxed-out model immediately hands off to `gemini-3.8-flash` → `gemini-3.6-flash` (`20 RPD` each).

4. **(Bonus if you still want implicit cache hits for speed/Paid Tier):**
   * Placing a fixed **`>4,096`-token `systemInstruction`** (your full SBI PO canonical topic taxonomy + scoring rules + 3–4 full-text few-shot distillation examples) at the front of every `distill.py` call satisfies Hydrogen's `4,096`-token minimum prefix `` and tightens output quality at the exact same time.

If you'd like, I can patch those exact improvements (`PACK_MAX_CHATS = 10`, `responseSchema`, `PerDay` `429` fast-fail, no `temperature` on Gemini 4, canonical SBI PO taxonomy, and `cluster_hash` caching in `semantic.py`) into `distill.py` and `semantic.py` right now.

## User

Go ahead

## Model

Here are the complete updated **`distill.py`** and **`semantic.py`** (drop-in replacements at repo root—your existing **`build-kb.py`** and **`.github/workflows/build-kb.yml`** already work with them with **zero changes**).

### Key Upgrades Applied
1. **100% Flagship Quality Inside `20 RPD` (`distill.py`):** Raises packing to `10` chats / `110 KB` (`~27K` tokens) at `15s` pacing—cutting 70–80 chats/day to **7–8 calls/day** inside **`gemini-4-hydrogen`'s `20 RPD`** (`~600` chats/day across `4-hydrogen` → `3.8-flash` → `3.6-flash` before ever touching `flash-lite`).
2. **Gemini 4 Hydrogen REST API Compliance (`distill.py` & `semantic.py`):** Removes deprecated `temperature` (fixed on Gemini 4 & 3.8 Flash) ``, locks JSON output with formal `responseSchema` ``, uses `systemInstruction`, and adds **1st-hit `PerDay` `429` fail-fast** so maxed models hand off immediately without wasted retries.
3. **Canonical SBI PO 2027 Taxonomy + Revision Queue (`distill.py`):** Normalizes topic names across `Quant`, `Reasoning`, `English`, and `GA` so `core/Weak Areas & Mistake Radar.md` aggregates accurately and surfaces a **`🔥 Due Today for Revision`** block into `hot-core.md`.
4. **Chapter-Level `kb/` Embeddings + `cluster_hash` Synthesis Caching (`semantic.py`):** Embeds individual `kb/` compendium chapters (rather than one whole-book header) while preserving `doc_id` compatibility with `build-kb.py`, and skips redundant `core/Semantic Synthesis.md` calls whenever cluster content hasn't changed.

### Updated File 1: `distill.py`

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

# Pack 10 chats (~27K input tokens) at 15s pacing -> 70-80 chats/day in 7-8 calls/day!
PACK_MAX_CHATS = 10
PACK_MAX_CHARS = 110_000
MAX_PER_CHAT_CHARS = 14_000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", os.environ.get("MAX_DISTILL_PER_RUN", "16")))
RPM_SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "15.0"))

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
    "You are distilling study & engineering chats for an SBI PO 2027 aspirant and builder.\n"
    "Follow these strict rules:\n"
    "1. Preserve every numerical edge case, shortcut, formula, and engineering decision accurately.\n"
    "2. Never omit any chat provided in the batch; match each output item's rel_path verbatim.\n"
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
                    "rel_path": {"type": "STRING"},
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
                "required": ["rel_path", "summary", "key_facts", "concepts", "mistakes", "mocks"],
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
        # Token overlap match to prevent fragmentation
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

    summary = " ".join(bullets[:2])[:420] or text[:320].replace("\n", " ")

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

def is_daily_quota_error(err_txt: str) -> bool:
    low = err_txt.lower()
    return any(tok in low for tok in ("perday", "generaterequestsperday", "rpd", "daily"))

def call_gemini_pack(
    pack_items: list[dict],
    models: list[str],
    api_key: str,
    disabled_models: set[str],
    rpm_limited_counts: Counter,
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
        f"Distill all {len(pack_items)} chats below into the JSON schema.\n"
        "For each item: summary (2-4 dense sentences), key_facts (3-6 concrete takeaways/formulas/decisions), "
        "concepts (5-10 lowercase keywords), mistakes, and mocks.\n\n"
        + "\n".join(payload_blocks)
    )

    # Omit sampling parameters (temperature/topP/topK) for Gemini 4 & 3.8 Flash compatibility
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
                with urllib.request.urlopen(req, timeout=120) as resp:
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
                err_txt = e.read().decode("utf-8", errors="ignore")[:320]
                print(f"[WARN] Model {model} HTTP {e.code}: {err_txt}")
                if e.code == 404:
                    disabled_models.add(model)
                    break
                if e.code == 429:
                    if is_daily_quota_error(err_txt):
                        disabled_models.add(model)
                        break
                    rpm_limited_counts[model] += 1
                    if retry == 0:
                        time.sleep(16.0)
                        continue
                    if rpm_limited_counts[model] >= 2:
                        disabled_models.add(model)
                    break
```
