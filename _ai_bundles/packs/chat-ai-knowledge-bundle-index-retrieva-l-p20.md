# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 20/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 20/31]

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

---

## User

Go ahead

---

## Model

Here are the complete updated **`distill.py`** and **`semantic.py`** (drop-in replacements at repo root—your existing **`build-kb.py`** and **`.github/workflows/build-kb.yml`** already work with them with **zero changes**).

### Key Upgrades Applied
1. **100% Flagship Quality Inside `20 RPD` (`distill.py`):** Raises packing to `10` chats / `110 KB` (`~27K` tokens) at `15s` pacing—cutting 70–80 chats/day to **7–8 calls/day** inside **`gemini-4-hydrogen`'s `20 RPD`** (`~600` chats/day across `4-hydrogen` → `3.8-flash` → `3.6-flash` before ever touching `flash-lite`).
2. **Gemini 4 Hydrogen REST API Compliance (`distill.py` & `semantic.py`):** Removes deprecated `temperature` (fixed on Gemini 4 & 3.8 Flash) ``, locks JSON output with formal `responseSchema` ``, uses `systemInstruction`, and adds **1st-hit `PerDay` `429` fail-fast** so maxed models hand off immediately without wasted retries.
3. **Canonical SBI PO 2027 Taxonomy + Revision Queue (`distill.py`):** Normalizes topic names across `Quant`, `Reasoning`, `English`, and `GA` so `core/Weak Areas & Mistake Radar.md` aggregates accurately and surfaces a **`🔥 Due Today for Revision`** block into `hot-core.md`.
4. **Chapter-Level `kb/` Embeddings + `cluster_hash` Synthesis Caching (`semantic.py`):** Embeds individual `kb/` compendium chapters (rather than one whole-book header) while preserving `doc_id` compatibility with `build-kb.py`, and skips redundant `core/Semantic Synthesis.md` calls whenever cluster content hasn't changed.

---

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

    # Spaced-repetition due queue (1d, 3d, 7d, 14d, 21d intervals)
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

    # 2. Mock Scoreboard.md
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

    # 3. Preparation Timeline.md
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
    rpm_limited_counts: Counter = Counter()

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
                raw_mistakes = r.get("mistakes") or []
                normalized_mistakes = []
                seen_keys = set()
                for m in raw_mistakes:
                    subj, topic = canonicalize_subject_and_topic(
                        str(m.get("subject") or item["subject"]),
                        str(m.get("topic") or "General"),
                    )
                    err = str(m.get("error") or "Review").strip()
                    key = (subj.lower(), topic.lower(), err.lower())
                    if key not in seen_keys:
                        seen_keys.add(key)
                        normalized_mistakes.append({
                            "subject": subj,
                            "topic": topic,
                            "platform": str(m.get("platform") or "Self").strip(),
                            "error": err,
                            "action": str(m.get("action") or "").strip(),
                        })

                for ex in parse_explicit_tracks(item["text"]):
                    key = (ex["subject"].lower(), ex["topic"].lower(), ex["error"].lower())
                    if key not in seen_keys:
                        seen_keys.add(key)
                        normalized_mistakes.append(ex)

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
                    "mistakes": normalized_mistakes,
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
```
