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
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
TRACKER_DIR = Path("tracker")
JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
CORE_DIR = Path("core")

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"

EXCLUDED_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("DISTILL_EXCLUDE_SUBJECTS", "miscellaneous,misc,study-chats,general").split(",")
    if s.strip()
}

SUBJECT_ALIASES = {
    "maths": "maths",
    "math": "maths",
    "quant": "maths",
    "quantitative-aptitude": "maths",
    "reasoning": "reasoning",
    "logical-reasoning": "reasoning",
    "english": "english",
    "general-awareness": "general-awareness",
    "ga": "general-awareness",
    "banking-ga": "general-awareness",
    "gk": "general-awareness",
    "books": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}

# Aligned ~28KB segment budget so segments map cleanly to build-kb.py <=30KB raw parts
SEGMENT_TRIGGER_CHARS = 26_000
SEGMENT_TARGET_CHARS = 28_000
MAX_UNIT_CHARS = 36_000
PACK_MAX_UNITS = 6
PACK_MAX_CHARS = 75_000
MAX_CALLS_PER_RUN = int(os.environ.get("DISTILL_MAX_CALLS", os.environ.get("MAX_DISTILL_PER_RUN", "16")))
DISTILL_UPGRADE_CALLS = int(os.environ.get("DISTILL_UPGRADE_CALLS", "2"))
RPM_SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "15.0"))
DIGEST_MAIN_MAX_CHARS = 4_500
ARCHIVE_PART_MAX_CHARS = 18_500
COMPENDIUM_MIN_CHARS = 40_000

DEFAULT_MODEL_SPECS = [
    ("gemini-4-hydrogen", "MEDIUM"),
    ("gemini-3.8-flash", "MEDIUM"),
    ("gemini-3.6-flash", "MEDIUM"),
    ("gemini-3.5-flash-lite", "HIGH"),
]

MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
}

MODEL_DEFAULT_LEVEL = {
    "gemini-4-hydrogen": "MEDIUM",
    "gemini-3.8-flash": "MEDIUM",
    "gemini-3.6-flash": "MEDIUM",
    "gemini-3.5-flash-lite": "HIGH",
    "gemini-3.1-flash-lite": "HIGH",
}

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
    "You are distilling interactive problem-solving study segments for an SBI PO / Banking aspirant.\n"
    "In each turn pair, the User shares a question PLUS their thought process/attempt, "
    "and the Model diagnoses it and shares the optimal thought process.\n"
    "Follow these strict rules:\n"
    "1. Echo each unit's exact unit_id verbatim; never omit any unit.\n"
    "2. Set canonical_topic to a crisp standard topic label (e.g. 'Percentage', 'Floor Puzzles', 'Error Spotting').\n"
    "3. Preserve every numerical edge case, shortcut, formula, and rule in key_facts.\n"
    "4. Extract problem_hooks (4-8 ultra-compact 1-liners capturing each distinct problem + numerical/logical constraint, e.g. 'Commission >20k bonus threshold | x=100 vs net-fraction').\n"
    "5. Compare User's stated attempt vs. Model's method to extract:\n"
    "   - thought_shifts (up to 4): subtype, User's mental habit/stumble, and optimal 5-second trigger.\n"
    "   - solved_subtypes (up to 6 concise labels marked '(Clean)' or '(Struggled)').\n"
    "   - active_recall (1-2 crisp trap-check Q&As from stumbled questions).\n"
    "6. Extract explicit [TRACK | ...] tags and mock scorecards into mistakes and mocks.\n"
    "   Even WITHOUT [TRACK], extract up to 2-3 highest-signal implicit conceptual traps or slow brute-force habits "
    "revealed in User's thought process into mistakes (skip trivial arithmetic typos unless recurring).\n"
    "7. Normalize mistakes[].subject to Quant, Reasoning, English, or GA, and mistakes[].topic to the closest canonical topic:\n"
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
                    "canonical_topic": {"type": "STRING"},
                    "summary": {"type": "STRING"},
                    "key_facts": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "concepts": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "problem_hooks": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "solved_subtypes": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "thought_shifts": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "subtype": {"type": "STRING"},
                                "habit": {"type": "STRING"},
                                "trigger": {"type": "STRING"},
                            },
                            "required": ["subtype", "habit", "trigger"],
                        },
                    },
                    "active_recall": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "q": {"type": "STRING"},
                                "a": {"type": "STRING"},
                            },
                            "required": ["q", "a"],
                        },
                    },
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
                "required": [
                    "unit_id",
                    "canonical_topic",
                    "summary",
                    "key_facts",
                    "concepts",
                    "problem_hooks",
                    "solved_subtypes",
                    "thought_shifts",
                    "active_recall",
                    "mistakes",
                    "mocks",
                ],
            },
        }
    },
    "required": ["items"],
}


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception:
            pass
    return datetime.now(timezone(timedelta(hours=-8))).date().isoformat()


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    if QUOTA_PATH.exists():
        try:
            data = json.loads(QUOTA_PATH.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(data, dict) and data.get("pacific_date") == p_day:
                data.setdefault("counts", {})
                data.setdefault("exhausted", {})
                return data
        except Exception:
            pass
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}}


def save_quota_state(qstate: dict) -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    QUOTA_PATH.write_text(json.dumps(qstate, indent=2, ensure_ascii=False), encoding="utf-8")


def record_quota_hit(qstate: dict, model: str, exhausted: bool = False) -> None:
    counts = qstate.setdefault("counts", {})
    counts[model] = int(counts.get(model, 0)) + 1
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def parse_model_specs() -> list[tuple[str, str]]:
    env_raw = os.environ.get("GEMINI_MODEL_SPECS", "") or os.environ.get("GEMINI_MODELS", "")
    if not env_raw.strip():
        return list(DEFAULT_MODEL_SPECS)
    specs: list[tuple[str, str]] = []
    for tok in env_raw.split(","):
        tok = tok.strip()
        if not tok:
            continue
        if ":" in tok:
            m, lvl = tok.split(":", 1)
            m = m.strip()
            lvl = lvl.strip().upper()
        else:
            m = tok
            lvl = MODEL_DEFAULT_LEVEL.get(m, "MEDIUM")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = "LOW" if lvl == "MINIMAL" and "LOW" in allowed else MODEL_DEFAULT_LEVEL.get(m, "MEDIUM")
        specs.append((m, lvl))
    return specs or list(DEFAULT_MODEL_SPECS)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")


def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or "general"


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.DOTALL)
    if not match:
        return {}, text
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
    return meta, text[match.end() :]


def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---\s*START OF FILE.*?---\s*\n+", "", text, flags=re.MULTILINE).strip()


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


def infer_exam_subject_topic(rel_path: str, clean_title: str, fm_meta: dict[str, str]) -> tuple[str, str, str, str]:
    """
    Support 5-layer paths cleanly:
    - chats/exams/<exam>/<subject>/<topic>/<file>.md
    - chats/<subject>/<topic>/<file>.md  (exam defaults to DEFAULT_EXAM or frontmatter exam:)
    - chats/<subject>/<file>.md
    """
    parts = Path(rel_path).parts
    exam = sanitize_slug(fm_meta["exam"]) if fm_meta.get("exam") else DEFAULT_EXAM
    topic_folder = ""

    if len(parts) >= 4 and parts[0] == "chats" and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(parts[2])
        raw_subj = sanitize_slug(parts[3]) if len(parts) >= 5 else "miscellaneous"
        subj = SUBJECT_ALIASES.get(raw_subj, raw_subj)
        if len(parts) >= 6:
            topic_folder = " ".join(parts[4:-1])
    elif len(parts) >= 3 and parts[0] == "chats":
        raw_subj = sanitize_slug(parts[1])
        subj = SUBJECT_ALIASES.get(raw_subj, raw_subj)
        if len(parts) >= 4:
            topic_folder = " ".join(parts[2:-1])
    else:
        subj = "miscellaneous"

    if fm_meta.get("topic"):
        topic_label = " ".join(fm_meta["topic"].split())
        topic_slug = sanitize_slug(topic_label)[:40]
    elif topic_folder:
        topic_label = " ".join(
            w.upper() if w.lower() in {"kb", "ga", "di", "rbi", "si", "ci", "rc"} else w.capitalize()
            for w in re.sub(r"[-_]+", " ", topic_folder).split()
        )
        topic_slug = sanitize_slug(topic_folder)[:40]
    else:
        t = clean_display_title(clean_title)
        t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
        t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
        topic_label = " ".join(t.split()).strip(" -_:.") or clean_title
        topic_slug = sanitize_slug(topic_label)[:40]

    return exam, subj, topic_slug, topic_label


def find_user_turn_offsets(text: str) -> list[int]:
    offsets: list[int] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    pos = 0

    for ln in text.splitlines(keepends=True):
        s = ln.rstrip("\r\n")
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
            elif re.match(r"^##\s+User\b", s):
                offsets.append(pos)
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s):
                in_fence = False
                fence_char = ""
                fence_len = 0
        pos += len(ln)
    return offsets


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= COMPENDIUM_MIN_CHARS:
        return False
    if find_user_turn_offsets(text) or re.search(r"(?m)^##\s+Model\b", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    if "table of contents" in head_low or "included topic chapters" in head_low:
        return True
    q_count = len(re.findall(r"(?m)^(?:\*\*?)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    return q_count >= 8 and ans_count >= 5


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
        raw_txt = read_text_safe(p).strip()
        if len(raw_txt) < 40:
            continue

        fm_meta, body = parse_frontmatter(raw_txt)
        clean_body = clean_chat_wrapper(body)
        if len(clean_body) < 40:
            continue

        title = clean_display_title(p.stem)
        exam, subj, topic_slug, topic_label = infer_exam_subject_topic(rel, title, fm_meta)
        if subj in EXCLUDED_SUBJECTS:
            continue
        if is_non_chat_compendium(clean_body):
            print(f"[INFO] Skipping non-chat compendium in chats/: {rel}")
            continue

        ts, d_str = resolve_timestamp_and_date(raw_txt, rel, p, git_dates)
        out.append({
            "rel_path": rel,
            "path": p,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "topic_label": topic_label,
            "has_topic_folder": (
                (len(Path(rel).parts) >= 6 and sanitize_slug(Path(rel).parts[1]) == "exams")
                or (len(Path(rel).parts) >= 4 and sanitize_slug(Path(rel).parts[1]) != "exams")
            ),
            "title": title,
            "mtime": ts,
            "date": d_str,
            "raw_text": raw_txt,
            "clean_body": clean_body,
            "sha1": sha1_text(raw_txt),
        })
    return out


def split_chat_into_segments(rel_path: str, clean_body: str) -> tuple[list[dict], int]:
    """Split clean_body into ~28KB segments while tracking exact (char_start, char_end) & turn ranges."""
    turn_offsets = find_user_turn_offsets(clean_body)
    total_turns = len(turn_offsets)

    if len(clean_body) <= SEGMENT_TRIGGER_CHARS:
        return [{
            "idx": 1,
            "unit_id": rel_path,
            "turn_range": f"Turns 1-{total_turns}" if total_turns >= 2 else "Full",
            "turn_start": 1 if total_turns >= 1 else 0,
            "turn_end": total_turns,
            "char_start": 0,
            "char_end": len(clean_body),
            "text": clean_body,
            "sha1": sha1_text(clean_body),
        }], total_turns

    if len(turn_offsets) >= 2:
        blocks = []
        for idx, start in enumerate(turn_offsets):
            end = turn_offsets[idx + 1] if idx + 1 < len(turn_offsets) else len(clean_body)
            blk = clean_body[start:end].strip()
            if blk:
                blocks.append((idx + 1, start, end, blk))

        segments = []
        cur_blocks: list[str] = []
        cur_chars = 0
        start_turn = blocks[0][0]
        seg_char_start = 0  # Include any pre-turn intro header in segment 1

        for b_i, (turn_num, b_start, b_end, blk) in enumerate(blocks):
            blk_len = len(blk)
            if cur_blocks and cur_chars + blk_len > SEGMENT_TARGET_CHARS:
                seg_txt = "\n\n".join(cur_blocks)
                seg_idx = len(segments) + 1
                end_turn = blocks[b_i - 1][0]
                seg_char_end = blocks[b_i - 1][2]
                segments.append({
                    "idx": seg_idx,
                    "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                    "turn_range": f"Turns {start_turn}-{end_turn}",
                    "turn_start": start_turn,
                    "turn_end": end_turn,
                    "char_start": seg_char_start,
                    "char_end": seg_char_end,
                    "text": seg_txt,
                    "sha1": sha1_text(seg_txt),
                })
                cur_blocks = []
                cur_chars = 0
                start_turn = turn_num
                seg_char_start = b_start

            cur_blocks.append(blk)
            cur_chars += blk_len

        if cur_blocks:
            seg_txt = "\n\n".join(cur_blocks)
            seg_idx = len(segments) + 1
            end_turn = blocks[-1][0]
            seg_char_end = len(clean_body)
            segments.append({
                "idx": seg_idx,
                "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                "turn_range": f"Turns {start_turn}-{end_turn}",
                "turn_start": start_turn,
                "turn_end": end_turn,
                "char_start": seg_char_start,
                "char_end": seg_char_end,
                "text": seg_txt,
                "sha1": sha1_text(seg_txt),
            })

        if len(segments) == 1:
            segments[0]["unit_id"] = rel_path
            segments[0]["char_start"] = 0
            segments[0]["char_end"] = len(clean_body)
        return segments, total_turns

    segments = []
    pos = 0
    n = len(clean_body)
    seg_idx = 1
    while pos < n:
        end = min(n, pos + SEGMENT_TARGET_CHARS)
        if end < n:
            nl = clean_body.rfind("\n\n", pos + 10_000, end)
            if nl > pos:
                end = nl
        piece = clean_body[pos:end].strip()
        if piece:
            segments.append({
                "idx": seg_idx,
                "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                "turn_range": f"Section {seg_idx}",
                "turn_start": 0,
                "turn_end": 0,
                "char_start": pos,
                "char_end": end,
                "text": piece,
                "sha1": sha1_text(piece),
            })
            seg_idx += 1
        pos = end if end > pos else pos + SEGMENT_TARGET_CHARS

    if len(segments) == 1:
        segments[0]["unit_id"] = rel_path
        segments[0]["turn_range"] = "Full"
        segments[0]["char_start"] = 0
        segments[0]["char_end"] = n
    return segments, total_turns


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
    hooks = []
    for ln in lines:
        if ln.startswith(("#", "-", "*", "1.", "2.", "3.")) and len(ln) > 12:
            cleaned = ln.lstrip("#*-0123456789. ").strip()[:200]
            if cleaned.lower() not in {"user", "model", "system instructions"}:
                bullets.append(cleaned)
                if len(hooks) < 4:
                    hooks.append(cleaned[:95])
        if len(bullets) >= 6:
            break
    if not bullets:
        bullets = [ln[:200] for ln in lines[:4]]

    summary = " ".join(bullets[:2])[:400] or text[:320].replace("\n", " ")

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
        "canonical_topic": unit.get("topic_label", unit["title"]),
        "summary": summary,
        "key_facts": bullets[:5],
        "concepts": concepts,
        "problem_hooks": hooks,
        "solved_subtypes": [],
        "thought_shifts": [],
        "active_recall": [],
        "mistakes": parse_explicit_tracks(text),
        "mocks": [],
        "model": "extractive",
    }


def is_daily_quota_error(full_err_txt: str) -> bool:
    low = full_err_txt.lower()
    return any(tok in low for tok in ("perday", "generaterequestsperday", "free_tier_requests", "rpd", "daily"))


def call_gemini_pack(
    pack_units: list[dict],
    model_specs: list[tuple[str, str]],
    api_key: str,
    disabled_models: set[str],
    rpm_limited_counts: Counter,
    quota_state: dict,
) -> tuple[list[dict] | None, str]:
    payload_blocks = []
    for idx, u in enumerate(pack_units, 1):
        trimmed = trim_unit_text(u["text"])
        payload_blocks.append(
            f"=== UNIT {idx} ===\n"
            f"unit_id: {u['unit_id']}\n"
            f"exam: {u['exam']} | subject: {u['subject']}\n"
            f"title: {u['title']} ({u['turn_range']})\n"
            f"date: {u['date']}\n"
            f"content:\n{trimmed}\n"
        )

    prompt = (
        f"Distill all {len(pack_units)} units below into the JSON schema.\n"
        "For each item:\n"
        "- canonical_topic: concise SBI PO topic label\n"
        "- summary: 2-4 dense sentences covering problems solved and core takeaways\n"
        "- key_facts: 4-8 concrete shortcuts, formulas, rules, or numerical edge cases\n"
        "- concepts: 5-10 lowercase keywords/subtopic tags\n"
        "- problem_hooks: 4-8 ultra-compact 1-liners capturing specific problems & constraints solved\n"
        "- solved_subtypes: up to 6 concise archetypes marked '(Clean)' or '(Struggled)'\n"
        "- thought_shifts: up to 4 {subtype, habit, trigger} comparing User's attempt vs Model's 5s optimal trigger\n"
        "- active_recall: 1-2 crisp trap-check {q, a} pairs from stumbled questions\n"
        "- mistakes: explicit [TRACK] + up to 2-3 highest-signal implicit traps/slow habits (no trivial typos)\n"
        "- mocks: any logged mock scorecards\n\n"
        + "\n".join(payload_blocks)
    )

    for model, thinking_lvl in model_specs:
        if model in disabled_models or quota_state.get("exhausted", {}).get(model):
            continue
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )

        use_thinking = True
        for retry in range(2):
            gen_cfg: dict = {
                "responseMimeType": "application/json",
                "responseSchema": RESPONSE_SCHEMA,
            }
            if use_thinking and thinking_lvl:
                gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_lvl}

            body = json.dumps({
                "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": gen_cfg,
            }).encode("utf-8")

            req = urllib.request.Request(
                url, data=body, headers={"Content-Type": "application/json"}, method="POST"
            )
            try:
                with urllib.request.urlopen(req, timeout=180) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                record_quota_hit(quota_state, model, exhausted=False)
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                cand = ""
                for p in (parts or []):
                    if p.get("text") and not p.get("thought"):
                        cand = p["text"]
                        break
                if not cand and parts:
                    cand = parts[0].get("text") or ""
                if not cand:
                    break
                parsed = json.loads(strip_fence(cand))
                items = parsed.get("items", parsed if isinstance(parsed, list) else [])
                if isinstance(items, list) and items:
                    return items, f"{model}:{thinking_lvl.lower()}" if use_thinking else model
                break
            except urllib.error.HTTPError as e:
                full_err = e.read().decode("utf-8", errors="ignore")
                print(f"[WARN] Model {model} ({thinking_lvl}) HTTP {e.code}: {full_err[:420]}")
                if e.code == 404:
                    disabled_models.add(model)
                    break
                if e.code == 400 and use_thinking and "thinking" in full_err.lower():
                    use_thinking = False
                    continue
                if e.code == 429:
                    if is_daily_quota_error(full_err):
                        print(f"[INFO] Disabling {model} for remainder of Pacific day (daily quota reached).")
                        disabled_models.add(model)
                        record_quota_hit(quota_state, model, exhausted=True)
                        break
                    record_quota_hit(quota_state, model, exhausted=False)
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


def load_sharded_journals() -> tuple[dict[str, dict], bool]:
    """Load sharded tracker/journal/<subj>.json files, migrating legacy tracker/journal.json cleanly."""
    all_chats: dict[str, dict] = {}
    migrated_legacy = False

    if LEGACY_JOURNAL_PATH.exists():
        try:
            leg = json.loads(read_text_safe(LEGACY_JOURNAL_PATH))
            for rel, rec in (leg.get("chats") or {}).items():
                if isinstance(rec, dict):
                    all_chats[rel] = rec
            migrated_legacy = True
        except Exception:
            pass

    if JOURNAL_SHARDS_DIR.exists():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            try:
                shard = json.loads(read_text_safe(p))
                for rel, rec in (shard.get("chats") or {}).items():
                    if isinstance(rec, dict):
                        all_chats[rel] = rec
            except Exception:
                pass

    return all_chats, migrated_legacy


def save_sharded_journals(chats_map: dict[str, dict]) -> list[str]:
    JOURNAL_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    by_subj: dict[str, dict[str, dict]] = defaultdict(dict)
    for rel, rec in sorted(chats_map.items()):
        subj = sanitize_slug(rec.get("subject", "general"))
        by_subj[subj][rel] = rec

    written_files = []
    manifest_shards = {}
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    for subj, s_chats in sorted(by_subj.items()):
        p = JOURNAL_SHARDS_DIR / f"{subj}.json"
        payload = {
            "version": 5,
            "subject": subj,
            "updated_at": now_str,
            "chat_count": len(s_chats),
            "chats": s_chats,
        }
        p.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        written_files.append(p.name)
        manifest_shards[subj] = {
            "path": p.as_posix(),
            "chat_count": len(s_chats),
            "size_kb": round(p.stat().st_size / 1024.0, 1),
        }

    for stale in JOURNAL_SHARDS_DIR.glob("*.json"):
        if stale.name != "manifest.json" and stale.name not in written_files:
            stale.unlink()

    (JOURNAL_SHARDS_DIR / "manifest.json").write_text(
        json.dumps({"version": 5, "updated_at": now_str, "total_chats": len(chats_map), "shards": manifest_shards}, indent=2),
        encoding="utf-8",
    )

    if LEGACY_JOURNAL_PATH.exists():
        LEGACY_JOURNAL_PATH.unlink()

    return written_files


def compute_distilled_base_path(item: dict) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        return DISTILLED_DIR / item["subject"] / f"{rel_under_chats.stem}.md"
    if sanitize_slug(rel_under_chats.parts[0]) == "exams":
        return DISTILLED_DIR / rel_under_chats.with_suffix(".md")
    sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
    return DISTILLED_DIR / item["subject"] / sub_rel


def render_segment_markdown(seg: dict, subj: str) -> str:
    out = [f"### {seg['turn_range']} (`{seg['model']}`)", seg.get("summary", "").strip(), ""]
    if seg.get("solved_subtypes"):
        out.append(f"- **Subtypes:** {', '.join(seg['solved_subtypes'][:6])}")
    if seg.get("problem_hooks"):
        out.append(f"- **Problems Solved:** {' | '.join(seg['problem_hooks'][:8])}")
    for kf in seg.get("key_facts", []):
        out.append(f"- {kf}")
    for ts in seg.get("thought_shifts", []):
        sub = str(ts.get("subtype", "")).strip()
        hab = str(ts.get("habit", "")).strip()
        trg = str(ts.get("trigger", "")).strip()
        if hab and trg:
            lbl = f"[{sub}] " if sub else ""
            out.append(f"- **Thought Shift {lbl}:** `{hab}` → **{trg}**")
    for ar in seg.get("active_recall", []):
        q = str(ar.get("q", "")).strip()
        a = str(ar.get("a", "")).strip()
        if q and a:
            out.append(f"- **Trap Check:** {q} *(Ans: {a})*")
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


def build_compact_session_digest(item: dict, chat_rec: dict, src_url: str, part_count: int, main_stem: str) -> str:
    """Keep <Session>.md strictly <=4.5 KB so 10-20 sessions pack into 1-3 L2 URLs."""
    subj = item["subject"]
    segs = chat_rec.get("segments", [])
    lines = [
        f"<!-- source-path: {item['rel_path']} | exam: {item['exam']} | topic: {chat_rec.get('topic_slug', item['topic_slug'])} -->",
        "",
        f"# {item['title']} (L2 Session Digest · {len(segs)} Segs)",
        "",
        f"- **Exam/Subj/Topic:** `{item['exam']}` / `{subj}` / `{chat_rec.get('topic_label', item['topic_label'])}`",
        f"- **Updated:** {item['date']} | **Engine:** `{chat_rec.get('model', 'extractive')}` | **Raw:** [{item['rel_path']}]({src_url})",
    ]
    if part_count > 0:
        lines.append(f"- **Detailed Archive:** `{main_stem} - Part 01..{part_count:02d}.md`")
    lines.append(f"- **Concepts:** {', '.join(chat_rec.get('concepts', [])[:14]) or 'general'}")
    lines.extend(["", "## Thread Overview", chat_rec.get("summary", "").strip()])

    if chat_rec.get("solved_subtypes"):
        lines.extend(["", "## Subtypes", "- " + ", ".join(chat_rec["solved_subtypes"][:10])])

    if chat_rec.get("key_facts"):
        lines.extend(["", "## Top Shortcuts & Rules"])
        for kf in chat_rec["key_facts"][:6]:
            lines.append(f"- {kf[:180]}")

    if chat_rec.get("thought_shifts"):
        lines.extend(["", "## Key Thought Shifts (Habit → 5s Trigger)"])
        for ts in chat_rec["thought_shifts"][:5]:
            sub = f"[{ts.get('subtype', '')}] " if ts.get("subtype") else ""
            lines.append(f"- {sub}`{ts.get('habit', '')[:80]}` → **{ts.get('trigger', '')[:110]}**")

    if chat_rec.get("mistakes"):
        lines.extend(["", "## Logged Traps & Drills"])
        for m in chat_rec["mistakes"][:4]:
            lines.append(f"- **{m.get('topic', 'General')} ({m.get('error', 'Trap')}):** {m.get('action', '')[:130]}")

    lines.extend(["", "## Segment-to-Problem Map"])
    for s in segs:
        hooks = s.get("problem_hooks") or s.get("solved_subtypes") or []
        h_str = "; ".join(hooks[:4]) if hooks else s.get("summary", "")[:110]
        cand = f"- **{s['turn_range']}:** {h_str[:180]}"
        if len("\n".join(lines) + "\n" + cand) > DIGEST_MAIN_MAX_CHARS - 80:
            break
        lines.append(cand)

    txt = "\n".join(lines).strip()
    if len(txt) > DIGEST_MAIN_MAX_CHARS:
        txt = txt[: DIGEST_MAIN_MAX_CHARS - 20].rsplit("\n", 1)[0]
    return txt + "\n"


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

    if len(segs) == 1 or len(body_combined) <= DIGEST_MAIN_MAX_CHARS:
        lines = [
            f"<!-- source-path: {item['rel_path']} | exam: {item['exam']} | topic: {chat_rec.get('topic_slug', item['topic_slug'])} -->",
            "",
            f"# {item['title']} (Distilled)",
            "",
            f"- **Exam/Subj/Topic:** `{item['exam']}` / `{subj}` / `{chat_rec.get('topic_label', item['topic_label'])}`",
            f"- **Updated:** {item['date']} | **Engine:** `{chat_rec.get('model', 'extractive')}` | **Segments:** {len(segs)}",
            f"- **Source:** `{item['rel_path']}` ([raw]({src_url}))",
            f"- **Concepts:** {', '.join(chat_rec.get('concepts', [])[:15]) or 'general'}",
            "",
        ]
        if len(segs) == 1:
            lines.extend(["## Summary", chat_rec.get("summary", "").strip(), "", "## Key Takeaways & Formulas"])
            for kf in chat_rec.get("key_facts", []):
                lines.append(f"- {kf}")
            if chat_rec.get("problem_hooks"):
                lines.extend(["", "## Problems Solved", "- " + " | ".join(chat_rec["problem_hooks"][:8])])
            if chat_rec.get("solved_subtypes"):
                lines.extend(["", "## Solved Subtypes", "- " + ", ".join(chat_rec["solved_subtypes"][:10])])
            if chat_rec.get("thought_shifts"):
                lines.extend(["", "## Thought-Process Shifts (Habit → 5s Trigger)"])
                for ts in chat_rec["thought_shifts"][:8]:
                    sub = f"**[{ts.get('subtype', '')}]** " if ts.get("subtype") else ""
                    lines.append(f"- {sub}`{ts.get('habit', '')}` → **{ts.get('trigger', '')}**")
            if chat_rec.get("active_recall"):
                lines.extend(["", "## Active-Recall Trap Checks"])
                for ar in chat_rec["active_recall"][:4]:
                    lines.append(f"- **Q:** {ar.get('q', '')} — *Ans:* {ar.get('a', '')}")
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

    # Multi-segment full archives (<= 19KB each)
    part_chunks = []
    cur_buf = []
    cur_len = 0
    for blk in part_blocks:
        if cur_buf and cur_len + len(blk) > ARCHIVE_PART_MAX_CHARS:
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
            f"<!-- source-segment: {item['rel_path']} | exam: {item['exam']} -->",
            "",
            f"# {item['title']} — Distilled Archive (Part {idx}/{len(part_chunks)})",
            "",
            f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Source:** `{item['rel_path']}` ([raw]({src_url}))",
            "",
            *chunk_blks,
        ]
        part_file.write_text("\n".join(p_lines).strip() + "\n", encoding="utf-8")
        created_parts.append(part_file.as_posix())

    # Write ultra-dense <=4.5 KB session digest as <Session>.md
    digest_txt = build_compact_session_digest(item, chat_rec, src_url, len(created_parts), main_file.stem)
    main_file.write_text(digest_txt, encoding="utf-8")
    return main_file.as_posix(), created_parts


def rebuild_core_trackers(chats_map: dict[str, dict]) -> None:
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    today = date.today()

    all_mistakes = []
    all_mocks = []
    recent_shifts = []
    topic_counts: Counter = Counter()
    error_counts: Counter = Counter()
    latest_topic_action: dict[tuple[str, str], dict] = {}
    exams_seen: set[str] = set()

    for rel, rec in chats_map.items():
        exams_seen.add(rec.get("exam", DEFAULT_EXAM))
        d_str = rec.get("date", "")
        r_subj = rec.get("subject", "general")
        for ts in (rec.get("thought_shifts") or [])[:4]:
            if ts.get("habit") and ts.get("trigger"):
                recent_shifts.append((d_str, r_subj, ts.get("subtype", ""), ts["habit"], ts["trigger"]))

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
        radar.append("- No `[TRACK | ...]` or implicit cognitive traps logged yet.")

    radar.extend(["", "## Error Type Breakdown"])
    if error_counts:
        for err, cnt in error_counts.most_common(10):
            radar.append(f"- **{err}:** {cnt}")
    else:
        radar.append("- Pending first tracked session.")

    if recent_shifts:
        radar.extend(["", "## Recent Thought-Process Shifts (Habit → 5s Trigger)"])
        recent_shifts.sort(key=lambda x: x[0], reverse=True)
        for d_s, sub_s, stype, hab, trg in recent_shifts[:12]:
            lbl = f" ({stype})" if stype else ""
            radar.append(f"- `{d_s}` **[{sub_s}]{lbl}** `{hab[:90]}` → **{trg[:120]}**")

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
        f"- **Active Exams:** {', '.join(sorted(exams_seen)) or DEFAULT_EXAM}",
        f"- **Days to Prelims (~Aug 2027):** **{days_prelims} days**",
        f"- **Days to Mains (~Sep 2027):** **{days_mains} days**",
        f"- **Active Phase:** {phase}",
        f"- **Total Study Distilled Chats:** {len(chats_map)}",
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
            "turn_range": segments[0]["turn_range"],
            "turn_start": segments[0]["turn_start"],
            "turn_end": segments[0]["turn_end"],
            "char_start": segments[0]["char_start"],
            "char_end": segments[0]["char_end"],
            "sha1": segments[0]["sha1"],
            "model": prev.get("model", "extractive"),
            "canonical_topic": prev.get("topic_label", item["topic_label"]),
            "summary": prev.get("summary", ""),
            "key_facts": prev.get("key_facts", []),
            "concepts": prev.get("concepts", []),
            "problem_hooks": prev.get("problem_hooks", []),
            "solved_subtypes": prev.get("solved_subtypes", []),
            "thought_shifts": prev.get("thought_shifts", []),
            "active_recall": prev.get("active_recall", []),
            "mistakes": prev.get("mistakes", []),
            "mocks": prev.get("mocks", []),
            "distilled_at": prev.get("distilled_at", ""),
        }
    return cached_by_sha


def merge_chat_segments(item: dict, seg_records: list[dict]) -> dict:
    concepts, seen_c = [], set()
    key_facts, seen_kf = [], set()
    problem_hooks, seen_ph = [], set()
    solved_subtypes, seen_st = [], set()
    thought_shifts, seen_ts = [], set()
    active_recall, seen_ar = [], set()
    mistakes, seen_m = [], set()
    mocks, seen_mk = [], set()
    models_used = Counter()
    llm_topics = Counter()

    for s in reversed(seg_records):
        models_used[s.get("model", "extractive")] += 1
        ct = str(s.get("canonical_topic", "")).strip()
        if ct and s.get("model", "extractive") != "extractive":
            llm_topics[ct] += 1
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
        for ph in s.get("problem_hooks", []):
            phs = str(ph).strip()
            if phs and phs.lower() not in seen_ph:
                seen_ph.add(phs.lower())
                problem_hooks.append(phs)
        for st in s.get("solved_subtypes", []):
            sts = str(st).strip()
            if sts and sts.lower() not in seen_st:
                seen_st.add(sts.lower())
                solved_subtypes.append(sts)
        for ts in s.get("thought_shifts", []):
            if not isinstance(ts, dict):
                continue
            key = (str(ts.get("subtype", "")).lower(), str(ts.get("habit", "")).lower()[:60])
            if key not in seen_ts and ts.get("habit") and ts.get("trigger"):
                seen_ts.add(key)
                thought_shifts.append({
                    "subtype": str(ts.get("subtype", "")).strip(),
                    "habit": str(ts.get("habit", "")).strip(),
                    "trigger": str(ts.get("trigger", "")).strip(),
                })
        for ar in s.get("active_recall", []):
            if not isinstance(ar, dict):
                continue
            qk = str(ar.get("q", "")).strip()
            if qk and qk.lower() not in seen_ar and ar.get("a"):
                seen_ar.add(qk.lower())
                active_recall.append({"q": qk, "a": str(ar.get("a", "")).strip()})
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

    for ex in parse_explicit_tracks(item["clean_body"]):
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

    # Subfolder > Filename stem; fall back to LLM canonical_topic only when no folder exists & stem is vague
    if item["has_topic_folder"]:
        t_slug, t_label = item["topic_slug"], item["topic_label"]
    elif llm_topics and item["topic_slug"] in {"untitled", "general", "chat", "study", "practice"}:
        t_label = llm_topics.most_common(1)[0][0]
        t_slug = sanitize_slug(t_label)[:40]
    else:
        t_slug, t_label = item["topic_slug"], item["topic_label"]

    non_ext = [m for m in models_used if m != "extractive"]
    if models_used.get("extractive", 0) == len(seg_records):
        overall_model = "extractive"
    elif models_used.get("extractive", 0) > 0:
        overall_model = f"{non_ext[0]}+partial"
    else:
        overall_model = models_used.most_common(1)[0][0]

    return {
        "sha1": item["sha1"],
        "exam": item["exam"],
        "subject": item["subject"],
        "topic_slug": t_slug,
        "topic_label": t_label,
        "canonical_topic_llm": llm_topics.most_common(1)[0][0] if llm_topics else t_label,
        "title": item["title"],
        "date": item["date"],
        "mtime": item["mtime"],
        "clean_chars": len(item["clean_body"]),
        "model": overall_model,
        "summary": summary,
        "key_facts": key_facts[:10],
        "concepts": concepts[:20],
        "problem_hooks": problem_hooks[:24],
        "solved_subtypes": solved_subtypes[:16],
        "thought_shifts": thought_shifts[:12],
        "active_recall": active_recall[:8],
        "mistakes": mistakes,
        "mocks": mocks,
        "segments": seg_records,
        "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def build_packs(units: list[dict]) -> list[list[dict]]:
    packs, cur_pack, cur_chars = [], [], 0
    for u in units:
        sz = min(len(u["text"]), MAX_UNIT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_UNITS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(u)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)
    return packs


def parse_llm_seg_record(u: dict, r: dict, used_model: str) -> dict:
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

    shifts = []
    for ts in (r.get("thought_shifts") or [])[:4]:
        if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
            shifts.append({
                "subtype": str(ts.get("subtype", "")).strip(),
                "habit": str(ts.get("habit", "")).strip(),
                "trigger": str(ts.get("trigger", "")).strip(),
            })

    recalls = []
    for ar in (r.get("active_recall") or [])[:2]:
        if isinstance(ar, dict) and ar.get("q") and ar.get("a"):
            recalls.append({
                "q": str(ar.get("q", "")).strip(),
                "a": str(ar.get("a", "")).strip(),
            })

    return {
        "idx": u["seg_idx"],
        "turn_range": u["turn_range"],
        "turn_start": u["turn_start"],
        "turn_end": u["turn_end"],
        "char_start": u["char_start"],
        "char_end": u["char_end"],
        "sha1": u["sha1"],
        "model": used_model,
        "canonical_topic": str(r.get("canonical_topic", u.get("topic_label", ""))).strip()[:60],
        "summary": str(r.get("summary", "")).strip(),
        "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()][:8],
        "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()][:10],
        "problem_hooks": [str(h).strip() for h in (r.get("problem_hooks") or []) if str(h).strip()][:8],
        "solved_subtypes": [str(s).strip() for s in (r.get("solved_subtypes") or []) if str(s).strip()][:6],
        "thought_shifts": shifts,
        "active_recall": recalls,
        "mistakes": norm_mistakes,
        "mocks": r.get("mocks") or [],
        "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    JOURNAL_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    model_specs = parse_model_specs()
    primary_model, primary_lvl = model_specs[0]

    quota_state = load_quota_state()
    chats_map, migrated_legacy = load_sharded_journals()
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

    normal_pending = []
    upgrade_pending = []
    chat_segments_plan: dict[str, tuple[dict, list[dict], dict[str, dict], bool]] = {}

    for item in discovered:
        rel = item["rel_path"]
        prev = chats_map.get(rel)
        segments, _ = split_chat_into_segments(rel, item["clean_body"])
        cached_by_sha = migrate_legacy_entry(prev, item, segments)

        expected_main = compute_distilled_base_path(item).as_posix()
        files_missing = not Path(expected_main).exists()
        need_any_write = (
            files_missing
            or migrated_legacy
            or (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_main)
            or (prev.get("subject") != item["subject"])
            or (prev.get("exam") != item["exam"])
            or (prev.get("title") != item["title"])
        )

        chat_segments_plan[rel] = (item, segments, cached_by_sha, need_any_write)

        for seg in segments:
            hit = cached_by_sha.get(seg["sha1"])
            is_new = hit is None
            hit_model_base = str((hit or {}).get("model", "")).split(":")[0]
            is_extractive = bool(api_key and hit and hit_model_base == "extractive")
            is_weak_upgrade = bool(
                api_key
                and hit
                and not is_new
                and hit_model_base not in ("extractive", primary_model)
            )
            unit_obj = {
                "unit_id": seg["unit_id"],
                "rel_path": rel,
                "seg_idx": seg["idx"],
                "turn_range": seg["turn_range"],
                "turn_start": seg["turn_start"],
                "turn_end": seg["turn_end"],
                "char_start": seg["char_start"],
                "char_end": seg["char_end"],
                "exam": item["exam"],
                "subject": item["subject"],
                "topic_label": item["topic_label"],
                "title": item["title"],
                "date": item["date"],
                "text": seg["text"],
                "sha1": seg["sha1"],
            }
            if is_new or is_extractive:
                priority = 2 if (is_new and seg["idx"] == len(segments)) else (1 if is_new else 0)
                normal_pending.append((priority, item["mtime"], seg["idx"], unit_obj))
            elif is_weak_upgrade:
                upgrade_pending.append((item["mtime"], seg["idx"], unit_obj))

    normal_pending.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    ordered_normal = [x[3] for x in normal_pending]
    normal_packs = build_packs(ordered_normal)

    api_calls = 0
    units_processed = 0
    disabled_models: set[str] = set()
    rpm_limited_counts: Counter = Counter()
    new_seg_results: dict[str, dict[str, dict]] = {}

    for pack in normal_packs:
        llm_results = None
        used_model = "extractive"
        available_specs = [
            (m, lvl) for m, lvl in model_specs
            if m not in disabled_models and not quota_state.get("exhausted", {}).get(m)
        ]

        if api_key and available_specs and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, model_specs, api_key, disabled_models, rpm_limited_counts, quota_state
            )
            api_calls += 1

        by_unit_id = {
            str(r.get("unit_id", "")).strip(): r
            for r in (llm_results or [])
            if str(r.get("unit_id", "")).strip()
        }

        for u in pack:
            r = by_unit_id.get(u["unit_id"])
            if r:
                seg_rec = parse_llm_seg_record(u, r, used_model)
            else:
                fb = extractive_fallback(u)
                seg_rec = {
                    "idx": u["seg_idx"],
                    "turn_range": u["turn_range"],
                    "turn_start": u["turn_start"],
                    "turn_end": u["turn_end"],
                    "char_start": u["char_start"],
                    "char_end": u["char_end"],
                    "sha1": u["sha1"],
                    "model": "extractive",
                    "canonical_topic": fb["canonical_topic"],
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "problem_hooks": fb["problem_hooks"],
                    "solved_subtypes": [],
                    "thought_shifts": [],
                    "active_recall": [],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = seg_rec
            units_processed += 1

    # Gentle lossless backfill of weak/flash-lite segments ONLY when no new segments are pending
    primary_used_today = int(quota_state.get("counts", {}).get(primary_model, 0))
    if (
        not normal_packs
        and upgrade_pending
        and api_key
        and DISTILL_UPGRADE_CALLS > 0
        and primary_model not in disabled_models
        and not quota_state.get("exhausted", {}).get(primary_model)
        and primary_used_today <= 10
    ):
        upgrade_pending.sort(key=lambda x: (x[0], x[1]), reverse=True)
        upgrade_packs = build_packs([x[2] for x in upgrade_pending])[:DISTILL_UPGRADE_CALLS]
        for up_pack in upgrade_packs:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                up_pack, [(primary_model, primary_lvl)], api_key, disabled_models, rpm_limited_counts, quota_state
            )
            api_calls += 1
            if not llm_results or used_model == "extractive":
                break
            by_unit_id = {
                str(r.get("unit_id", "")).strip(): r
                for r in llm_results
                if str(r.get("unit_id", "")).strip()
            }
            for u in up_pack:
                r = by_unit_id.get(u["unit_id"])
                if r:
                    new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = parse_llm_seg_record(u, r, used_model)
                    units_processed += 1

    chats_written = 0
    for rel, (item, segments, cached_by_sha, need_any_write) in chat_segments_plan.items():
        updated_map = new_seg_results.get(rel, {})
        if not updated_map and not need_any_write:
            continue

        merged_segs = []
        for seg in segments:
            s_rec = updated_map.get(seg["sha1"]) or cached_by_sha.get(seg["sha1"])
            if not s_rec:
                fb = extractive_fallback({
                    "unit_id": seg["unit_id"],
                    "title": item["title"],
                    "topic_label": item["topic_label"],
                    "text": seg["text"],
                })
                s_rec = {
                    "idx": seg["idx"],
                    "turn_range": seg["turn_range"],
                    "turn_start": seg["turn_start"],
                    "turn_end": seg["turn_end"],
                    "char_start": seg["char_start"],
                    "char_end": seg["char_end"],
                    "sha1": seg["sha1"],
                    "model": "extractive",
                    "canonical_topic": fb["canonical_topic"],
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "problem_hooks": fb["problem_hooks"],
                    "solved_subtypes": [],
                    "thought_shifts": [],
                    "active_recall": [],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                s_rec = dict(s_rec)
                s_rec["idx"] = seg["idx"]
                s_rec["turn_range"] = seg["turn_range"]
                s_rec["turn_start"] = seg["turn_start"]
                s_rec["turn_end"] = seg["turn_end"]
                s_rec["char_start"] = seg["char_start"]
                s_rec["char_end"] = seg["char_end"]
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

    shard_files = save_sharded_journals(chats_map)
    save_quota_state(quota_state)
    rebuild_core_trackers(chats_map)

    print(
        f"distill.py complete: study_chats={len(discovered)}, pending_segments={len(ordered_normal)}, "
        f"segments_processed={units_processed}, chats_written={chats_written}, "
        f"api_calls={api_calls}, shards={len(shard_files)}, total_journal={len(chats_map)}"
    )


if __name__ == "__main__":
    main()
