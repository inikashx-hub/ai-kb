# Cold Knowledge Bundle: miscellaneous-part12


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 12/14]

1. **Which banking exams** are you targeting right now (e.g., IBPS PO, SBI PO, RRB PO, Clerk, RBI Grade B/Assistant) and approximate **Prelims/Mains target months**?
2. **Which mock platforms** do you mainly use (e.g., Oliveboard, Testbook, PracticeMock, Guidely, Smartkeeda)?
3. Do you also want a **Journey / Mistake Tracker tab** added directly inside your **`index.html` GitHub Pages UI** alongside the Subject Packs?

---

## User

Banking exams: SBI PO level since all other banking examinations covered automatically even though I take other exam Mocks. Approximate exam date: August 2027(Prelims), September 2027(Mains). Mock Platforms: Oliveboard, Practice mock, Guidely and Smartkeeda. Journey and Mistake tracker. I have about 70-80 chats per day. So, be conscious of any usage constraints without compromising quality of distillation

---

## Model

At **70–80 chats/day**, hitting Gemini API Free-Tier rate limits is the real bottleneck:
* `gemini-4-hydrogen` (strongest Free-Tier model, 1M context) is capped at **~5 RPM, 250K TPM, and ~20 RPD** per Google Cloud project (resetting midnight Pacific / 1:30 PM IST), while Batch API requires a paid billing account.
* Calling the API **once per chat** (70–80 RPD) would burn through `gemini-4-hydrogen` in ~2 hours and hit `429` errors constantly.

### How This Architecture Handles 70–80 Chats/Day Without Dropping Quality
1. **Multi-Chat Packed Distillation (`<= 5` small/medium chats or `<= 55 KB` per API call):**
   * Packs 5 topic chats into a single structured JSON call (only ~12–15K tokens out of 250K TPM), cutting **70–80 chats/day → ~14–16 API calls/day**—fitting inside **`gemini-4-hydrogen`'s 20 RPD** alone!
   * Chats `> 22 KB` still run 1-on-1 so complex sessions never lose detail.
2. **5 RPM Pacing + 5-Model Free-Tier Cascade:**
   * Sleeps **`13s`** between calls (`~4.6 RPM` < 5 RPM) so `gemini-4-hydrogen` never trips false RPM `429`s.
   * Cascades cleanly if a model hits RPD: **`gemini-4-hydrogen`** → **`gemini-3.8-flash`** → **`gemini-3.6-flash`** → **`gemini-3.5-flash-lite`** → **`gemini-3.1-flash-lite`** → **offline Python fallback** (auto-upgraded later).
   * Processes **newest chats first** so today's mocks/mistakes always distill first.
3. **Full SBI PO Journey & Mistake Tracker (`core/` + `tracker/journal.json` + `index.html`):**
   * Classifies `exam_relevant` chats (`Maths`, `Reasoning`, `English`, `General Awareness`) separately from coding/tool chats so non-exam chats don't pollute your **Mistake Radar**.
   * Auto-extracts mock scores (`Oliveboard`, `PracticeMock`, `Guidely`, `Smartkeeda`), error types (`Concept`, `Silly`, `Speed`, `Misread`), and rules into **`tracker/journal.json`**, **`core/Weak Areas & Mistake Radar.md`**, **`core/Mock Scoreboard.md`**, and **`core/Preparation Timeline.md`** (`hot-core.md` stays compact under 34 KB).
   * Adds a **🎯 Journey & Mistakes** view inside your GitHub Pages `index.html` with SBI PO countdowns (Aug/Sep 2027), error-type stats, subject/platform filters, and a **1-Tap Revision Drill** copy button.

---

### File 1 (Create): `core/Mentor Profile.md`
*(Loaded into every session via `hot-core.md`. Create a **`Mock Score Log [core]`** chat in Drive too if you want a dedicated place to drop scorecard screenshots.)*

```markdown
# Banking Exam Mentor Profile

- **Primary Target:** SBI PO (covers IBPS PO, RRB PO, IBPS/SBI Clerk automatically)
- **Target Timeline:** Prelims — **August 2027** | Mains — **September 2027**
- **Mock Platforms:** Oliveboard, PracticeMock, Guidely, Smartkeeda
- **Subjects:** Maths (Quant & DI), Reasoning & Computer Aptitude, English Language, General / Banking Awareness

## Coaching & Review Protocol (For AI Studio)
1. Diagnose my exact breakdown point first when I share an attempt or mock screenshot.
2. Prioritize SBI PO Mains/Prelims speed methods (ratios, approximation, option elimination, puzzle anchors, 15-sec skip judgment) over lengthy algebra.
3. Cross-check my Weak Areas & Mistake Radar before explaining; flag recurring traps immediately.
4. End every mistake/mock review with:
   `[TRACK | Subject: <Maths/Reasoning/English/GA> | Topic: <Subtopic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Practice> | Error: <Concept/Silly/Speed/Misread/None> | Action: <1-line rule>]`
```

---

### File 2 (Replace): `distill.py`

```python
#!/usr/bin/env python3
"""
Packed Incremental Distillation + SBI PO Journey & Mistake Tracker (stdlib only).
Packs up to 5 chats/call (<=55 KB) so 70-80 chats/day stays ~14-16 calls/day.
Cascade: gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> offline fallback.
"""

import datetime
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CHATS_DIR = Path("chats")
CORE_DIR = Path("core")
DISTILLED_DIR = Path("distilled")
TRACKER_DIR = Path("tracker")
JOURNAL_FILE = TRACKER_DIR / "journal.json"
ALLOWED_EXTS = {".md", ".txt"}

API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
DEFAULT_MODEL_CHAIN = "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
MODEL_CHAIN = [m.strip() for m in os.environ.get("GEMINI_MODELS", DEFAULT_MODEL_CHAIN).split(",") if m.strip()]

MAX_CALLS_PER_RUN = int(os.environ.get("MAX_DISTILL_CALLS_PER_RUN", "16"))
SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "13.0"))  # ~4.6 RPM (< 5 RPM Free Tier)
COMPACT_BYTES = 1_800
SOLO_CHAT_THRESHOLD = 22_000
PACK_MAX_CHATS = 5
PACK_MAX_CHARS = 55_000
MEGA_CHAT_CHAR_LIMIT = 150_000
MAX_CHUNKS_PER_CHAT = 4

EXAM_SUBJECTS = ("Maths", "Reasoning", "English", "General Awareness")
PLATFORMS = ("Oliveboard", "PracticeMock", "Guidely", "Smartkeeda")
ERROR_TYPES = ("Concept", "Silly", "Speed", "Misread", "None")

BATCH_SYSTEM_PROMPT = """You are distilling study/coaching chats for an SBI PO 2027 aspirant (who practices on Oliveboard, PracticeMock, Guidely, and Smartkeeda, plus occasional tech/misc chats).

For EACH chat provided (wrapped in === CHAT_ID: <id> ... ===), return a JSON object inside a JSON array matching:
[
  {
    "chat_id": 0,
    "exam_relevant": true,
    "subject": "Maths | Reasoning | English | General Awareness | Other",
    "subtopics": ["Time & Work", "Data Interpretation"],
    "mock_platform": "Oliveboard | PracticeMock | Guidely | Smartkeeda | General",
    "mock_score": {
      "detected": false,
      "exam": "",
      "test_name": "",
      "score": "",
      "percentile": "",
      "accuracy": "",
      "sections": "",
      "bottleneck": ""
    },
    "tldr": "1-2 crisp sentences summarizing what was learned.",
    "cheat_sheet_md": "Concise 200-450 word Markdown cheat sheet (## Key Concepts & Shortcuts, ## Final Rules/Code, ## Pitfalls). Skip greetings & dead wrong drafts.",
    "mistakes": [
      {
        "topic": "Specific subtopic",
        "error_type": "Concept | Silly | Speed | Misread",
        "what_went_wrong": "1-line root cause of mistake or trap",
        "fix_rule": "1-line actionable rule/shortcut to avoid repeating it"
      }
    ],
    "solved_cleanly": ["Subtopic mastered or solved without hints"]
  }
]

Rules:
- Set exam_relevant=false and subject="Other" for non-banking chats (coding, scripts, tools).
- Extract mistakes accurately when the user got a question wrong, took too long, fell for a trap, or asked why their approach failed. Keep mistakes=[] if none occurred.
- Output ONLY valid JSON array (no markdown fences, no commentary)."""

SOLO_MERGE_PROMPT = """Merge these distilled segment notes of one long chat into ONE single JSON object matching the exact schema below (not an array):
{
  "exam_relevant": true,
  "subject": "Maths | Reasoning | English | General Awareness | Other",
  "subtopics": ["..."],
  "mock_platform": "Oliveboard | PracticeMock | Guidely | Smartkeeda | General",
  "mock_score": {"detected": false, "exam": "", "test_name": "", "score": "", "percentile": "", "accuracy": "", "sections": "", "bottleneck": ""},
  "tldr": "...",
  "cheat_sheet_md": "Concise 300-600 word Markdown cheat sheet (final working solutions/rules only).",
  "mistakes": [{"topic": "...", "error_type": "Concept | Silly | Speed | Misread", "what_went_wrong": "...", "fix_rule": "..."}],
  "solved_cleanly": ["..."]
}"""

EXHAUSTED_MODELS: set[str] = set()

def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))

def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def extract_title_and_updated(path: Path, text: str) -> tuple[str, str, int]:
    title = path.stem
    m_h1 = re.search(r"^#\s+(.+)$", text, flags=re.MULTILINE)
    if m_h1:
        title = m_h1.group(1).strip()

    updated = ""
    ts = int(path.stat().st_mtime)
    m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if m_upd:
        updated = m_upd.group(1)
        try:
            dt = datetime.datetime.strptime(updated, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
            ts = int(dt.timestamp())
        except ValueError:
            pass
    else:
        updated = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
    return title, updated, ts

def parse_existing_meta(distilled_path: Path) -> dict[str, str]:
    if not distilled_path.exists():
        return {}
    head = distilled_path.read_text(encoding="utf-8", errors="ignore")[:1000]
    meta = {}
    for key in ("source-sha256", "distill-mode", "distill-model"):
        m = re.search(rf"<!--\s*{re.escape(key)}:\s*([^\s>]+)\s*-->", head)
        if m:
            meta[key] = m.group(1).strip()
    return meta

def call_gemini_raw(model: str, sys_prompt: str, user_prompt: str, json_mode: bool = True) -> tuple[str | None, str]:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(API_KEY)}"
    )
    gen_cfg: dict = {"temperature": 0.15, "maxOutputTokens": 8192}
    if json_mode:
        gen_cfg["responseMimeType"] = "application/json"

    payload = {
        "systemInstruction": {"parts": [{"text": sys_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": gen_cfg,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=110) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                candidates = data.get("candidates") or []
                if not candidates:
                    return None, "empty_candidates"
                parts = (candidates[0].get("content") or {}).get("parts") or []
                text_parts = [p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought") and p.get("text")]
                out = "\n".join(text_parts).strip()
                return (out, "ok") if out else (None, "empty_text")
        except urllib.error.HTTPError as exc:
            code = exc.code
            if code in (429, 403, 404, 400):
                return None, f"cooldown_{code}"
            if code in (500, 502, 503, 504) and attempt == 0:
                time.sleep(3.0)
                continue
            return None, f"http_{code}"
        except Exception as exc:
            if attempt == 0:
                time.sleep(2.0)
                continue
            return None, f"err_{type(exc).__name__}"
    return None, "failed"

def run_with_cascade(sys_prompt: str, user_prompt: str, json_mode: bool = True) -> tuple[str | None, str | None]:
    if not API_KEY or not MODEL_CHAIN:
        return None, None
    for model in MODEL_CHAIN:
        if model in EXHAUSTED_MODELS:
            continue
        raw_out, reason = call_gemini_raw(model, sys_prompt, user_prompt, json_mode=json_mode)
        if raw_out:
            return raw_out, model
        if reason.startswith("cooldown_"):
            print(f"Model '{model}' cooldown ({reason}); switching to next Free-Tier model.")
            EXHAUSTED_MODELS.add(model)
        else:
            print(f"Model '{model}' failed ({reason}); trying next model.")
    return None, None

def strip_json_fences(raw: str) -> str:
    s = raw.strip()
    s = re.sub(r"^```(?:json)?\s*\n?", "", s, flags=re.IGNORECASE) s = re.sub(r"\n?```\s*$", "", s)
    return s.strip()

def normalize_subject(raw_subj: str, rel_str: str) -> tuple[str, bool]:
    low = f"{raw_subj} {rel_str}".lower()
    if any(k in low for k in ("math", "quant", "di ", "/di/", "arithmetic", "number series", "quadratic")):
        return "Maths", True
    if any(k in low for k in ("reason", "puzzle", "seating", "syllog", "inequalit", "blood relation", "coding-decod")):
        return "Reasoning", True
    if any(k in low for k in ("english", "rc ", "reading comprehension", "cloze", "para jumble", "grammar", "vocab")):
        return "English", True
    if any(k in low for k in ("general awareness", "banking", "/ga/", " ga ", "rbi", "current affair", "financial")):
        return "General Awareness", True
    if raw_subj.strip() in EXAM_SUBJECTS:
        return raw_subj.strip(), True
    return "Other", False

def normalize_platform(raw_plat: str, raw_text: str) -> str:
    combined = f"{raw_plat} {raw_text[:4000]}".lower()
    if "oliveboard" in combined or "olive board" in combined:
        return "Oliveboard"
    if "practicemock" in combined or "practice mock" in combined:
        return "PracticeMock"
    if "guidely" in combined:
        return "Guidely"
    if "smartkeeda" in combined or "testzone" in combined:
        return "Smartkeeda"
    return "General"

def distill_batch_api(batch_items: list[dict]) -> tuple[dict[int, dict], str | None, int]:
    """
    Sends 1..PACK_MAX_CHATS chats in a single JSON call.
    Returns ({chat_id: parsed_obj}, model_used, api_calls_made).
    """
    if not batch_items:
        return {}, None, 0

    # Handle mega-chats (>150K chars) via chunked map-reduce cleanly
    if len(batch_items) == 1 and len(batch_items[0]["text"]) > MEGA_CHAT_CHAR_LIMIT:
        item = batch_items[0]
        raw = item["text"]
        chunks = [raw[i : i + MEGA_CHAT_CHAR_LIMIT] for i in range(0, len(raw), MEGA_CHAT_CHAR_LIMIT)][:MAX_CHUNKS_PER_CHAT]
        notes: list[str] = []
        calls = 0
        last_model = None
        for idx, ch in enumerate(chunks, start=1):
            sub_sys = (
                "Summarize this chat segment (300 words max) preserving concepts, formulas, mistakes made, "
                "mock scores, and final working solutions/code."
            )
            txt, model = run_with_cascade(sub_sys, f"File: {item['rel']} (Seg {idx}/{len(chunks)})\n\n{ch}", json_mode=False)
            if not txt:
                return {}, None, calls
            calls += 1
            last_model = model
            notes.append(f"### Segment {idx}\n{txt}")
            time.sleep(SLEEP_SEC)

        merged_raw, final_model = run_with_cascade(
            SOLO_MERGE_PROMPT,
            f"File: {item['rel']}\nTitle: {item['title']}\n\n" + "\n\n".join(notes),
            json_mode=True,
        )
        calls += 1
        if merged_raw:
            try:
                obj = json.loads(strip_json_fences(merged_raw))
                if isinstance(obj, list) and obj:
                    obj = obj[0]
                if isinstance(obj, dict):
                    obj["chat_id"] = 0
                    return {0: obj}, (final_model or last_model), calls
            except Exception:
                pass
        return {}, None, calls

    prompt_blocks = []
    for idx, it in enumerate(batch_items):
        prompt_blocks.append(
            f"=== CHAT_ID: {idx} | FILE: {it['rel']} | TITLE: {it['title']} ===\n"
            f"{it['text']}\n"
            f"=== END CHAT_ID: {idx} ==="
        )
    raw_json, model = run_with_cascade(BATCH_SYSTEM_PROMPT, "\n\n".join(prompt_blocks), json_mode=True)
    if not raw_json:
        return {}, None, 1

    results: dict[int, dict] = {}
    try:
        parsed = json.loads(strip_json_fences(raw_json))
        if isinstance(parsed, dict):
            parsed = [parsed]
        if isinstance(parsed, list):
            for obj in parsed:
                if isinstance(obj, dict) and "chat_id" in obj:
                    cid = int(obj["chat_id"])
                    if 0 <= cid < len(batch_items):
                        results[cid] = obj
    except Exception as exc:
        print(f"JSON parse warning on {model}: {exc}")
    return results, model, 1

def extractive_fallback(item: dict) -> dict:
    raw_body = item["text"]
    rel_str = item["rel"]
    title = item["title"]

    # Detect explicit [TRACK | ...] lines emitted by Mentor System Prompt if present
    track_hits = re.findall(
        r"\[TRACK\s*\|\s*Subject:\s*([^|\]]+)\|\s*Topic:\s*([^|\]]+)(?:\|\s*Platform:\s*([^|\]]+))?\|\s*Error:\s*([^|\]]+)\|\s*Action:\s*([^\]]+)\]",
        raw_body,
        flags=re.IGNORECASE,
    )
    mistakes = []
    subtopics = []
    subj_hint = ""
    for hit in track_hits:
        s_raw, top_raw, plat_raw, err_raw, act_raw = [x.strip() for x in hit]
        if not subj_hint:
            subj_hint = s_raw
        if top_raw and top_raw not in subtopics:
            subtopics.append(top_raw)
        if err_raw.lower() != "none":
            mistakes.append({
                "topic": top_raw or title,
                "error_type": err_raw if err_raw in ERROR_TYPES else "Concept",
                "what_went_wrong": f"Flagged during mentor review ({err_raw})",
                "fix_rule": act_raw,
            })

    subj, is_exam = normalize_subject(subj_hint, rel_str)
    platform = normalize_platform("", raw_body)

    prompts = re.findall(r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)", raw_body, flags=re.MULTILINE | re.DOTALL)
    p_lines = [f"- {' '.join(p.split())[:170]}" for p in prompts[:5] if p.strip()]
    headings = []
    for ln in raw_body.splitlines():
        m = re.match(r"^#{2,3}\s+(.+)$", ln.strip())
        if m and m.group(1).strip().lower() not in ("user", "model"):
            h = m.group(1).strip()
            if h not in headings:
                headings.append(h)

    code_blocks = re.findall(r"```[a-zA-Z0-9_-]*\n[\s\S]*?```", raw_body)
    final_code = code_blocks[-1] if code_blocks else ""
    if utf8_len(final_code) > 2000:
        final_code = final_code[:1800] + "\n...\n```"

    md_parts = [] if p_lines: md_parts.append("## Questions Covered\n" + "\n".join(p_lines)) if headings: md_parts.append("## Key Topics\n" + "\n".join(f"- {h}" for h in headings[:10])) if mistakes: md_parts.append("## Mistake Takeaways\n" + "\n".join(f"- **{m['topic']} ({m['error_type']}):** {m['fix_rule']}" for m in mistakes)) if final_code: md_parts.append("## Latest Code / Snippet\n" + final_code)

    return { "exam_relevant": is_exam, "subject": subj, "subtopics": subtopics[:5] or headings[:3], "mock_platform": platform, "mock_score": {"detected": False}, "tldr": f"Key notes and questions extracted from {title}.", "cheat_sheet_md": "\n\n".join(md_parts) or raw_body[:1500], "mistakes": mistakes, "solved_cleanly": [], }

def write_distilled_and_journal(item: dict, result: dict, mode: str, model_used: str, journal: dict) -> None: rel_str = item["rel"] out_path: Path = item["out_path"] out_path.parent.mkdir(parents=True, exist_ok=True)

    subj, is_exam = normalize_subject(str(result.get("subject", "")), rel_str) if result.get("exam_relevant") is False: is_exam = False platform = normalize_platform(str(result.get("mock_platform", "")), item["text"]) tldr = str(result.get("tldr", "")).strip cheat_md = str(result.get("cheat_sheet_md", "")).strip

    mistakes_clean = [] for m in (result.get("mistakes") or []): if not isinstance(m, dict): continue et = str(m.get("error_type", "Concept")).strip.title if et not in ERROR_TYPES or et == "None": et = "Concept" mistakes_clean.append({ "topic": str(m.get("topic") or item["title"]).strip[:80], "error_type": et, "what_went_wrong": str(m.get("what_went_wrong", "")).strip[:200], "fix_rule": str(m.get("fix_rule", "")).strip[:220], })

    mistake_md = "" if mistakes_clean: mistake_md = "\n\n## Mistakes & Fix Rules\n" + "\n".join( f"- **[{m['error_type']}] {m['topic']}:** {m['what_went_wrong']} → **Rule:** {m['fix_rule']}" for m in mistakes_clean )

    meta_line = ( f"> **Source:** `{rel_str}` | **Updated:** {item['updated']} | " f"**Subject:** {subj} | **Platform:** {platform} | **Engine:** `{model_used}`" ) final_md = ( f"<!-- source-path: {rel_str} -->\n" f"<!-- source-sha256: {item['hash']} -->\n" f"<!-- distill-mode: {mode} -->\n" f"<!-- distill-model: {model_used} -->\n\n" f"# {item['title']} (Distilled)\n\n" f"{meta_line}\n\n" f"**TL;DR:** {tldr}\n\n" f"---\n\n" f"{cheat_md}{mistake_md}\n" ) out_path.write_text(final_md, encoding="utf-8")

    # Update persistent journal.json entry
    mock_score = result.get("mock_score") if isinstance(result.get("mock_score"), dict) else {} journal["chats"][rel_str] = { "title": item["title"], "updated": item["updated"], "updated_ts": item["updated_ts"], "exam_relevant": bool(is_exam), "subject": subj, "subtopics": [str(x)[:60] for x in (result.get("subtopics") or [])[:6]], "platform": platform, "tldr": tldr[:280], "mistakes": mistakes_clean, "solved_cleanly": [str(x)[:80] for x in (result.get("solved_cleanly") or [])[:6]], "mock_score": mock_score if mock_score.get("detected") else None, "distill_mode": mode, "model": model_used, }

def regenerate_core_trackers(journal: dict) -> None: CORE_DIR.mkdir(parents=True, exist_ok=True) chats_map: dict[str, dict] = journal.get("chats") or {}

    exam_entries = [ (rel, rec) for rel, rec in chats_map.items if rec.get("exam_relevant") and rec.get("subject") in EXAM_SUBJECTS ] exam_entries.sort(key=lambda x: (-int(x.get("updated_ts", 0)), x))

    # 1. core/Weak Areas & Mistake Radar.md (strictly <= 12 KB so hot-core.md stays compact)
    subj_stats = {s: {"chats": 0, "mistakes": 0, "err_counts": {e: 0 for e in ERROR_TYPES[:-1]}, "topics": {}} for s in EXAM_SUBJECTS} all_mistakes = []

    for rel, rec in exam_entries: subj = rec["subject"] st = subj_stats[subj] st["chats"] += 1 for m in (rec.get("mistakes") or []): et = m.get("error_type", "Concept") st["mistakes"] += 1 if et in st["err_counts"]: st["err_counts"][et] += 1 top = m.get("topic") or "General" st["topics"][top] = st["topics"].get(top, 0) + 1 all_mistakes.append({ "updated": rec.get("updated", ""), "subject": subj, "platform": rec.get("platform", "General"), "topic": top, "error_type": et, "what": m.get("what_went_wrong", ""), "rule": m.get("fix_rule", ""), "source": rel, })

    radar_lines = [ "# SBI PO Weak Areas & Mistake Radar", "", f"> **Exam Targets:** SBI PO Prelims (Aug 2027) & Mains (Sep 2027) | **Chats Tracked:** {len(exam_entries)} | **Active Mistakes Logged:** {len(all_mistakes)}", "", "## Subject Health Matrix", "", "| Subject | Chats | Mistakes | Concept | Silly | Speed | Misread | Top Weak Spots |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |", ] for s in EXAM_SUBJECTS: st = subj_stats[s] ec = st["err_counts"] top_weak = sorted(st["topics"].items, key=lambda kv: (-kv, kv))[:3] weak_str = ", ".join(f"{k} ({v})" for k, v in top_weak) if top_weak else "None yet" radar_lines.append( f"| {s} | {st['chats']} | {st['mistakes']} | {ec['Concept']} | {ec['Silly']} | {ec['Speed']} | {ec['Misread']} | {weak_str} |" )

    radar_lines.extend(["", "## Rolling Active Mistake Log (Latest 25)", ""]) for m in all_mistakes[:25]: radar_lines.append( f"- **[{m['updated']}] {m['subject']} — {m['topic']}** (`{m['error_type']}` | {m['platform']}): " f"{m['what']} → **Rule:** {m['rule']}" ) if not all_mistakes: radar_lines.append("_No mistakes logged yet. Share mock questions and approaches in `KB/<Subject>/` chats to populate automatically._")

    radar_text = "\n".join(radar_lines) + "\n" if utf8_len(radar_text) > 12_000: radar_text = radar_text.encode("utf-8")[:11_900].decode("utf-8", errors="ignore") + "\n...\n" (CORE_DIR / "Weak Areas & Mistake Radar.md").write_text(radar_text, encoding="utf-8")

    # 2. core/Mock Scoreboard.md
    mock_rows = [] for rel, rec in exam_entries: ms = rec.get("mock_score") if isinstance(ms, dict) and ms.get("detected"): mock_rows.append(( rec.get("updated", ""), rec.get("platform", "General"), ms.get("test_name") or ms.get("exam") or rec.get("title", ""), ms.get("score", "-"), ms.get("percentile", "-"), ms.get("accuracy", "-"), ms.get("sections", "-"), ms.get("bottleneck", "-"), ))

    mock_lines = [ "# Banking Mock Test Scoreboard", "", "| Date | Platform | Exam / Test | Score | %ile | Accuracy | Sectional Split | Main Bottleneck |", "| --- | --- | --- | --- | --- | --- | --- | --- |", ] for r in mock_rows[:40]: safe = [str(c).replace("|", "/") for c in r] mock_lines.append("| " + " | ".join(safe) + " |") if not mock_rows: mock_lines.append("| - | Oliveboard / PM / Guidely / Smartkeeda | _Drop scorecards in Mock Score Log [core] or topic chats_ | - | - | - | - | - |") (CORE_DIR / "Mock Scoreboard.md").write_text("\n".join(mock_lines) + "\n", encoding="utf-8")

    # 3. core/Preparation Timeline.md (<= 6 KB)
    by_week: dict[str, list[tuple[str, dict]]] = {} for rel, rec in exam_entries: upd = rec.get("updated", "") try: dt = datetime.datetime.strptime(upd, "%Y-%m-%d").date wk = f"{dt.isocalendar.year}-W{dt.isocalendar.week:02d}" except Exception: wk = "Recent" by_week.setdefault(wk, []).append((rel, rec))

    tl_lines = ["# Preparation Timeline (Rolling Weekly Log)", ""] for wk in sorted(by_week.keys, reverse=True)[:8]: items = by_week[wk] subj_cnt: dict[str, int] = {} topics_seen: list[str] = [] for _, rec in items: s = rec["subject"] subj_cnt[s] = subj_cnt.get(s, 0) + 1 for t in (rec.get("subtopics") or []): if t not in topics_seen: topics_seen.append(t) mix_str = ", ".join(f"{k}: {v}" for k, v in sorted(subj_cnt.items)) tl_lines.append(f"### {wk} ({len(items)} chats — {mix_str})") if topics_seen: tl_lines.append(f"- Topics covered: {', '.join(topics_seen[:12])}") tl_lines.append("") if len(by_week) == 0: tl_lines.append("_Your weekly study momentum across Maths, Reasoning, English, and GA will appear here automatically._") (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl_lines) + "\n", encoding="utf-8")

def main -> None: TRACKER_DIR.mkdir(parents=True, exist_ok=True) DISTILLED_DIR.mkdir(parents=True, exist_ok=True)

    journal = {"version": 1, "chats": {}} if JOURNAL_FILE.exists: try: loaded = json.loads(JOURNAL_FILE.read_text(encoding="utf-8")) if isinstance(loaded, dict) and isinstance(loaded.get("chats"), dict): journal = loaded except Exception: pass

    if not CHATS_DIR.exists: regenerate_core_trackers(journal) JOURNAL_FILE.write_text(json.dumps(journal, ensure_ascii=False, indent=2), encoding="utf-8") return

    source_files = sorted(p for p in CHATS_DIR.rglob("*") if p.is_file and p.suffix.lower in ALLOWED_EXTS) expected_rel = {p.relative_to(CHATS_DIR) for p in source_files} expected_posix = {p.as_posix for p in source_files}

    # Prune deleted/moved raw chats from distilled/ and journal.json
    for existing in list(DISTILLED_DIR.rglob("*")): if existing.is_file and existing.relative_to(DISTILLED_DIR) not in expected_rel: existing.unlink for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True): if d.is_dir and not any(d.iterdir): d.rmdir for k in list(journal["chats"].keys): if k not in expected_posix: del journal["chats"][k]

    # Sort newest-first so today's practice/mocks always distill first
    candidates = [] skipped = 0 for src_path in source_files: raw_text = src_path.read_text(encoding="utf-8", errors="ignore") src_hash = sha256_text(raw_text) rel_sub = src_path.relative_to(CHATS_DIR) out_path = DISTILLED_DIR / rel_sub prev_meta = parse_existing_meta(out_path) prev_hash = prev_meta.get("source-sha256") prev_mode = prev_meta.get("distill-mode") rel_posix = src_path.as_posix

        if prev_hash == src_hash and rel_posix in journal["chats"]: if prev_mode in ("llm", "compact") or not API_KEY or len(EXHAUSTED_MODELS) >= len(MODEL_CHAIN): skipped += 1 continue

        title, updated, updated_ts = extract_title_and_updated(src_path, raw_text) candidates.append({ "src_path": src_path, "out_path": out_path, "rel": rel_posix, "title": title, "updated": updated, "updated_ts": updated_ts, "text": raw_text, "hash": src_hash, "char_len": len(raw_text), "prev_hash": prev_hash, "prev_mode": prev_mode, })

    candidates.sort(key=lambda x: (-x["updated_ts"], x["rel"]))

    # Handle ultra-tiny files locally without API calls
    api_queue = [] compact_cnt = 0 for it in candidates: if utf8_len(it["text"]) <= COMPACT_BYTES: fb = extractive_fallback(it) fb["tldr"] = it["text"].strip[:240] fb["cheat_sheet_md"] = it["text"].strip write_distilled_and_journal(it, fb, "compact", "none", journal) compact_cnt += 1 else: api_queue.append(it)

    # Pack small/medium chats (<=22 KB) into batches of up to 5 chats / <=55 KB
    batches: list[list[dict]] = [] cur_batch: list[dict] = [] cur_chars = 0 for it in api_queue: if it["char_len"] > SOLO_CHAT_THRESHOLD: batches.append([it]) continue if cur_batch and (len(cur_batch) >= PACK_MAX_CHATS or cur_chars + it["char_len"] > PACK_MAX_CHARS): batches.append(cur_batch) cur_batch, cur_chars = [], 0 cur_batch.append(it) cur_chars += it["char_len"] if cur_batch: batches.append(cur_batch)

    calls_used = 0 llm_chats = 0 fallback_chats = 0

    for batch in batches: if calls_used >= MAX_CALLS_PER_RUN: print(f"Reached MAX_DISTILL_CALLS_PER_RUN={MAX_CALLS_PER_RUN}; remaining batches wait cleanly.") break

        if not API_KEY or len(EXHAUSTED_MODELS) >= len(MODEL_CHAIN): for it in batch: if it["prev_hash"] == it["hash"] and it["prev_mode"] == "extractive": continue write_distilled_and_journal(it, extractive_fallback(it), "extractive", "python-fallback", journal) fallback_chats += 1 continue

        parsed_map, model_used, used = distill_batch_api(batch) calls_used += used

        missing_items = [] for idx, it in enumerate(batch): if idx in parsed_map and model_used: write_distilled_and_journal(it, parsed_map[idx], "llm", model_used, journal) llm_chats += 1 else: missing_items.append(it)

        # Retry any omitted chat individually if quota remains, else fallback
        for miss in missing_items: if calls_used < MAX_CALLS_PER_RUN and API_KEY and len(EXHAUSTED_MODELS) < len(MODEL_CHAIN) and len(batch) > 1: time.sleep(SLEEP_SEC) s_map, s_model, s_used = distill_batch_api([miss]) calls_used += s_used if 0 in s_map and s_model: write_distilled_and_journal(miss, s_map, "llm", s_model, journal) llm_chats += 1 continue if miss["prev_hash"] == miss["hash"] and miss["prev_mode"] == "extractive": continue write_distilled_and_journal(miss, extractive_fallback(miss), "extractive", "python-fallback", journal) fallback_chats += 1

        if calls_used < MAX_CALLS_PER_RUN and batch != batches[-1]: time.sleep(SLEEP_SEC)

    regenerate_core_trackers(journal) JOURNAL_FILE.write_text(json.dumps(journal, ensure_ascii=False, indent=2), encoding="utf-8") print( f"Distill complete: {llm_chats} LLM ({calls_used} API calls), " f"{compact_cnt} compact, {fallback_chats} fallback, {skipped} skipped." )

if __name__ == "__main__": main ```

---

### File 3 (Edit in Place): `build-kb.py`
*(Includes everything from your original script + 2-level `llms.txt` + `distilled/` packs + `hot-recent.md` distilled summaries + the new **🎯 Journey & Mistakes** interactive tab in `index.html`.)*

```python import hashlib import json import os import re import shutil import subprocess from datetime import date, datetime from fnmatch import fnmatch from pathlib import Path

OUT_DIR = Path("_ai_bundles") COLD_DIR = OUT_DIR / "cold" TOPICS_DIR = OUT_DIR / "topics" PACKS_DIR = OUT_DIR / "packs" PACKS_CONFIG = Path("packs.json") JOURNAL_FILE = Path("tracker/journal.json")

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"} MAX_PART_BYTES = 35_000 # Fits inside Playground's URL-context browse limit MAX_INDEX_BYTES = 30_000 # Safe ceiling for llms.txt & llms-<group>.txt shards MAX_URLS_PER_PROMPT = 20 # Google AI Studio URL Context cap per prompt MAX_RECENT_FILE_BYTES = 25_000 MAX_RECENT_TOTAL_BYTES = 34_000 MAX_RECENT_DIGEST_BYTES = 22_000 RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb") BRANCH = os.environ.get("GITHUB_REF_NAME", "main") RAW_BASE = f"" TODAY = date.today
