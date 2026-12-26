import hashlib
import json
import logging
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

from gemini_keys import (
    GeminiKeyRing,
    build_generate_content_urls,
    is_auth_or_key_error,
    is_model_overload_error,
    is_vertex_express_key,
)
from kb_parse import (
    build_dual_hypergraph_index as _kb_build_dual_hypergraph_index,
    load_dual_hypergraph_from_disk as _kb_load_dual_hypergraph_from_disk,
    load_radar_and_mentor_tracks as _kb_load_radar_and_mentor_tracks,
    pick_confusable_neighbor as _kb_pick_confusable_neighbor,
)


logger = logging.getLogger(__name__)


def env_str(name: str, default: str = "") -> str:
    val = os.environ.get(name)
    if val is None:
        return default
    s = val.strip()
    return s if s else default


def env_int(name: str, default: int, alt_name: str | None = None) -> int:
    raw = env_str(name, "")
    if not raw and alt_name:
        raw = env_str(alt_name, "")
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        print(f"[WARN] Invalid integer for {name}={raw!r}; using default {default}")
        return default


def env_float(name: str, default: float) -> float:
    raw = env_str(name, "")
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        print(f"[WARN] Invalid float for {name}={raw!r}; using default {default}")
        return default


def parse_iso_date_env(name: str, default: date) -> date:
    raw = env_str(name, "")
    if not raw:
        return default
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError:
        print(f"[WARN] Invalid YYYY-MM-DD for {name}={raw!r}; using default {default.isoformat()}")
        return default


ROOT_DIR = Path(env_str("KB_ROOT", ".")).resolve()
CHATS_DIR = ROOT_DIR / "chats"
DISTILLED_DIR = ROOT_DIR / "distilled"
TRACKER_DIR = ROOT_DIR / "tracker"
JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
SEMANTIC_GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
CORE_DIR = ROOT_DIR / "core"

REPO = env_str("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
_gh_event = env_str("GITHUB_EVENT_NAME", "")
_raw_branch = (
    env_str("KB_BRANCH", "main")
    if _gh_event == "pull_request"
    else env_str("GITHUB_REF_NAME", env_str("KB_BRANCH", "main"))
)
BRANCH = _raw_branch or "main"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{urllib.parse.quote(BRANCH, safe='/')}"
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", env_str("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"
LOCAL_TZ_NAME = env_str("DISTILL_LOCAL_TZ", "Asia/Kolkata")

SUBJECT_ALIASES = {
    "maths": "maths",
    "math": "maths",
    "quant": "maths",
    "quants": "maths",
    "quantitative-aptitude": "maths",
    "di": "maths",
    "data-interpretation": "maths",
    "arithmetic": "maths",
    "reasoning": "reasoning",
    "logical-reasoning": "reasoning",
    "puzzles": "reasoning",
    "english": "english",
    "rc": "english",
    "reading-comprehension": "english",
    "vocab": "english",
    "vocabulary": "english",
    "grammar": "english",
    "general-awareness": "general-awareness",
    "ga": "general-awareness",
    "banking-ga": "general-awareness",
    "gk": "general-awareness",
    "books": "general-awareness",
    "current-affairs": "general-awareness",
    "economy": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}

_raw_excluded = [
    s.strip().lower()
    for s in env_str("DISTILL_EXCLUDE_SUBJECTS", "miscellaneous,misc,study-chats,general").split(",")
    if s.strip()
]
EXCLUDED_SUBJECTS = {SUBJECT_ALIASES.get(s, s) for s in _raw_excluded} | set(_raw_excluded)

# Aligned ~28KB segment budget so segments map cleanly to build-kb.py <=30KB raw parts
SEGMENT_TRIGGER_CHARS = 28_000
SEGMENT_TARGET_CHARS = 28_000
MAX_UNIT_CHARS = 36_000
PACK_MAX_UNITS = 6
PACK_MAX_CHARS = 75_000
MAX_CALLS_PER_RUN = max(0, env_int("DISTILL_MAX_CALLS", 16, alt_name="MAX_DISTILL_PER_RUN"))
DISTILL_UPGRADE_CALLS = max(0, env_int("DISTILL_UPGRADE_CALLS", 2))
UPGRADE_QUOTA_CAP = max(0, env_int("DISTILL_UPGRADE_QUOTA_CAP", 10))
DECISIONS_MODEL = "gemini-decision-1"
DISTILL_DECISIONS_GATE = env_str("DISTILL_DECISIONS_GATE", "1") not in {"0", "false", "no"}
DECISIONS_QUOTA_CAP = max(0, env_int("DISTILL_DECISIONS_QUOTA_CAP", 400))
GENERIC_TOPIC_SLUGS = {"untitled", "general", "chat", "study", "practice"}
RPM_SLEEP_SEC = max(0.0, env_float("DISTILL_SLEEP_SEC", 15.0))
DIGEST_MAIN_MAX_CHARS = 4_500
ARCHIVE_PART_MAX_CHARS = 18_500
COMPENDIUM_MIN_CHARS = 40_000
CONTEXT_HINT_CHARS = 320

DEFAULT_MODEL_SPECS = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "HIGH"),
    ("gemini-3.6-flash", "HIGH"),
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
    "gemini-4-hydrogen": "HIGH",
    "gemini-3.8-flash": "HIGH",
    "gemini-3.6-flash": "HIGH",
    "gemini-3.5-flash-lite": "HIGH",
    "gemini-3.1-flash-lite": "HIGH",
}

PRELIMS_TARGET = parse_iso_date_env("PRELIMS_TARGET_DATE", date(2027, 8, 15))
MAINS_TARGET = parse_iso_date_env("MAINS_TARGET_DATE", date(2027, 9, 20))

TRACK_RE = re.compile(r"\[TRACK\s*\|([^\n\]]+)\]", re.IGNORECASE)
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

TOPIC_SYNONYMS: dict[str, dict[str, set[str]]] = {
    "Quant": {
        "DI - Tabular & Bar/Line": {"di", "tabular", "table", "bar", "line", "graph", "chart"},
        "DI - Pie & Radar": {"pie", "radar", "spider", "degree", "chart"},
        "DI - Caselet & Missing": {"caselet", "missing", "venn", "funnel"},
        "Arithmetic - Percentage/Ratio/Profit": {
            "percentage", "percent", "ratio", "proportion", "profit", "loss", "discount", "marked", "cp", "sp",
        },
        "Arithmetic - SI/CI & Partnerships": {
            "si", "ci", "simple", "compound", "interest", "installment", "installments", "partnership", "partnerships",
        },
        "Arithmetic - TSD/Boats/Trains": {
            "tsd", "speed", "distance", "boat", "boats", "stream", "streams", "train", "trains", "race", "relative",
        },
        "Arithmetic - Time & Work/Pipes": {
            "work", "pipe", "pipes", "cistern", "cisterns", "tank", "efficiency", "wages", "men",
        },
        "Arithmetic - Mixture/Alligation/Ages": {
            "mixture", "mixtures", "alligation", "allegation", "age", "ages", "average", "averages", "replacement",
        },
        "Number Series & Quadratic": {"number", "series", "wrong", "missing", "quadratic", "equation", "equations"},
        "Approximation & Simplification": {"approximation", "simplification", "bodmas", "surds", "indices"},
        "P&C & Probability": {"permutation", "combination", "combinatorics", "probability", "dice", "cards", "balls"},
        "Mensuration & Data Sufficiency": {
            "mensuration", "area", "volume", "perimeter", "cylinder", "cone", "sphere", "geometry", "sufficiency", "quantity",
        },
    },
    "Reasoning": {
        "Puzzles - Linear & Parallel": {"linear", "parallel", "row", "rows", "seating", "uncertain"},
        "Puzzles - Circular & Polygon": {"circular", "circle", "square", "rectangular", "triangle", "polygon", "around"},
        "Puzzles - Floor/Flat/Box": {"floor", "floors", "flat", "flats", "box", "boxes", "stack", "building"},
        "Puzzles - Scheduling/Day/Month": {"scheduling", "schedule", "day", "days", "month", "months", "year", "date", "week", "designation"},
        "Seating + Blood Relation/Variable": {"variable", "variables", "parameter", "family"},
        "Syllogism & Reverse Syllogism": {"syllogism", "syllogisms", "reverse", "only", "few", "possibility"},
        "Inequality & Coded Inequality": {"inequality", "inequalities", "coded", "either"},
        "Alphanumeric & Coding-Decoding": {"alphanumeric", "coding", "decoding", "chinese", "letter", "symbol", "series"},
        "Blood Relations & Direction Sense": {"blood", "relation", "relations", "family", "direction", "directions", "distance", "shadow"},
        "Input-Output & Data Sufficiency": {"input", "output", "machine", "sufficiency"},
        "Critical & Statement Reasoning": {
            "critical", "statement", "assumption", "inference", "conclusion", "argument", "course", "cause", "effect",
        },
    },
    "English": {
        "Reading Comprehension": {"rc", "reading", "comprehension", "passage", "inference", "tone", "title"},
        "Cloze Test": {"cloze", "blank", "blanks"},
        "Para Jumbles & Rearrangement": {"para", "parajumble", "parajumbles", "jumble", "rearrangement", "starter"},
        "Error Spotting & Grammar": {"error", "spotting", "grammar", "tense", "subject", "verb", "preposition", "modifier"},
        "Sentence Improvement & Connectors": {"improvement", "connector", "connectors", "phrase", "replacement", "swap"},
        "Vocabulary/Fillers/Match Column": {"vocabulary", "vocab", "filler", "fillers", "synonym", "antonym", "idiom", "column", "match"},
        "Descriptive Essay & Letter": {"descriptive", "essay", "letter", "precis", "formal"},
    },
    "GA": {
        "Banking & RBI Circulars": {"banking", "rbi", "circular", "circulars", "mpc", "repo", "basel", "npa", "sebi", "nabard"},
        "Current Affairs": {"current", "affairs", "news", "summit", "mou", "defense", "sports", "awards"},
        "Financial & Economic Awareness": {"financial", "economic", "economy", "budget", "gdp", "inflation", "fiscal", "monetary"},
        "Static GK & Schemes": {"static", "gk", "scheme", "schemes", "yojana", "national", "park", "headquarters"},
        "Appointments/Reports/Indices": {"appointment", "appointments", "report", "reports", "index", "indices", "ranking"},
    },
}

PLATFORM_ALIASES = {
    "ob": "Oliveboard",
    "oliveboard": "Oliveboard",
    "olive board": "Oliveboard",
    "pm": "PracticeMock",
    "practicemock": "PracticeMock",
    "practice mock": "PracticeMock",
    "sk": "Smartkeeda",
    "smartkeeda": "Smartkeeda",
    "tb": "Testbook",
    "testbook": "Testbook",
    "guidely": "Guidely",
    "adda": "Adda247",
    "adda247": "Adda247",
    "self": "Self",
}

ACRONYM_TOKENS = {
    "kb", "ga", "gk", "di", "rbi", "si", "ci", "rc", "sbi", "po", "ibps",
    "rrb", "sebi", "nabard", "sidbi", "lic", "gdp", "gnp", "cpi", "wpi",
    "mpc", "upi", "neft", "rtgs", "imps", "nbfc", "npa", "slr", "crr",
    "laf", "msf", "kyc", "aml", "tsd", "pc", "ds", "lr", "cr", "pj",
}

SYSTEM_INSTRUCTION = (
    "You distill study chat segments for an SBI PO / Banking aspirant into strict JSON.\n"
    "Rules:\n"
    "1. Echo every input unit's exact unit_id verbatim; never omit a unit.\n"
    "2. Set canonical_topic to a crisp standard topic label (e.g. 'Percentage', 'Floor Puzzles', 'Error Spotting', 'Banking & RBI Circulars').\n"
    "3. Keep summary dense (2-4 sentences). Capture every numerical edge case, shortcut, formula, or rule in key_facts.\n"
    "4. Extract 4-8 ultra-compact problem_hooks (1-line problem + constraint, e.g. 'Commission >20k bonus | net-fraction vs x=100').\n"
    "5. Where the User shares problem attempts/stumbles vs Model's optimal method, extract:\n"
    "   - thought_shifts (up to 4): subtype, User's habit/stumble, and optimal 5-second trigger.\n"
    "   - solved_subtypes (up to 6) marked '(Clean)' or '(Struggled)'.\n"
    "   - active_recall (1-2 crisp trap-check Q&As from stumbled questions).\n"
    "   For pure concept/GA/editorial reading notes with no user attempt or stumble, leave thought_shifts=[] and implicit mistakes=[].\n"
    "6. Extract explicit [TRACK | ...] tags and mock scorecards into mistakes and mocks.\n"
    "   For interactive problem-solving turns without [TRACK], also extract up to 2-3 high-signal conceptual traps or slow brute-force habits into mistakes (skip trivial arithmetic slips).\n"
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
                    "unit_id": {"type": "STRING", "description": "Exact unit_id echoed verbatim"},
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
                                "conf": {"type": "STRING"},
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


def _nth_weekday_of_month(year: int, month: int, weekday: int, nth: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (nth - 1) * 7)


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception as exc:
            logger.debug("distill:pacific_today_str fallback: %s", exc)
    now_utc = datetime.now(timezone.utc)
    y = now_utc.year
    # US DST: 2nd Sunday in March 10:00 UTC to 1st Sunday in November 09:00 UTC
    dst_start = datetime.combine(_nth_weekday_of_month(y, 3, 6, 2), datetime.min.time(), tzinfo=timezone.utc) + timedelta(hours=10)
    dst_end = datetime.combine(_nth_weekday_of_month(y, 11, 6, 1), datetime.min.time(), tzinfo=timezone.utc) + timedelta(hours=9)
    offset_hrs = -7 if dst_start <= now_utc < dst_end else -8
    return now_utc.astimezone(timezone(timedelta(hours=offset_hrs))).date().isoformat()


def study_today() -> date:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo(LOCAL_TZ_NAME)).date()
        except Exception as exc:
            logger.debug("distill:study_today fallback: %s", exc)
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date()


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    if QUOTA_PATH.exists():
        try:
            data = json.loads(QUOTA_PATH.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(data, dict) and data.get("pacific_date") == p_day:
                data.setdefault("counts", {})
                data.setdefault("exhausted", {})
                return data
        except Exception as e:
            print(f"[WARN] Failed to parse {QUOTA_PATH}: {e}; resetting quota state for {p_day}.")
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}}


def save_quota_state(qstate: dict) -> None:
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_text(QUOTA_PATH, json.dumps(qstate, indent=2, ensure_ascii=False))


def record_quota_hit(qstate: dict, model: str, exhausted: bool = False) -> None:
    counts = qstate.setdefault("counts", {})
    counts[model] = int(counts.get(model, 0)) + 1
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def parse_model_specs() -> list[tuple[str, str]]:
    env_raw = env_str("GEMINI_MODEL_SPECS", "") or env_str("GEMINI_MODELS", "")
    if not env_raw:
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
            lvl = MODEL_DEFAULT_LEVEL.get(m, "HIGH")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = "LOW" if lvl == "MINIMAL" and "LOW" in allowed else MODEL_DEFAULT_LEVEL.get(m, "HIGH")
        specs.append((m, lvl))
    return specs or list(DEFAULT_MODEL_SPECS)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8-sig", errors="ignore")


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or ""))
    slug = re.sub(r"[-_]+", "-", slug).strip("-").lower()
    return slug or "general"


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def clean_md_cell(val: str, max_len: int = 200) -> str:
    s = " ".join(str(val or "").split())
    return s.replace("|", "/")[:max_len].strip()


def md_code(val: str, max_len: int = 120) -> str:
    s = " ".join(str(val or "").split())[:max_len].strip()
    if not s:
        return "`-`"
    runs = re.findall(r"`+", s)
    fence = "`" * (max((len(r) for r in runs), default=0) + 1)
    pad = " " if s.startswith("`") or s.endswith("`") else ""
    return f"{fence}{pad}{s}{pad}{fence}"


def _strip_yaml_quotes(val: str) -> str:
    s = val.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in {"'", '"'}:
        return s[1:-1].strip()
    return s


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    clean = text.lstrip("\ufeff")
    match = re.match(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", clean, re.DOTALL)
    if not match:
        return {}, clean
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = _strip_yaml_quotes(v)
    return meta, clean[match.end():]


def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---[ \t]*START OF FILE.*?---[ \t]*(?:\r?\n)+", "", text.lstrip("\ufeff"), flags=re.MULTILINE).strip()


def strip_fence(s: str) -> str:
    fence = "`" * 3
    s = s.strip()
    s = re.sub(rf"^{fence}(?:json)?[ \t]*\r?\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(rf"\r?\n?{fence}[ \t]*$", "", s)
    return s.strip()


def extract_json_payload(raw_text: str):
    cleaned = strip_fence(raw_text)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError as exc:
        logger.debug("distill:extract_json_payload direct parse failed: %s", exc)
    for opener, closer in (("{", "}"), ("[", "]")):
        start = cleaned.find(opener)
        end = cleaned.rfind(closer)
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except json.JSONDecodeError:
                continue
    raise ValueError("Unable to parse JSON payload from Gemini response")


def trim_unit_text(text: str, limit: int = MAX_UNIT_CHARS) -> str:
    if len(text) <= limit:
        return text
    head_lim = int(limit * 0.55)
    tail_lim = limit - head_lim - 80
    head_cut = text.rfind("\n", int(head_lim * 0.75), head_lim)
    if head_cut <= 0:
        head_cut = head_lim
    tail_start_min = max(head_cut, len(text) - tail_lim)
    tail_cut = text.find("\n", tail_start_min, min(len(text), tail_start_min + 400))
    if tail_cut <= 0:
        tail_cut = tail_start_min
    return (
        text[:head_cut].rstrip()
        + "\n\n[... oversized single turn middle trimmed for batch budget ...]\n\n"
        + text[tail_cut:].lstrip()
    )


def canonicalize_platform(raw_plat: str) -> str:
    p = " ".join(str(raw_plat or "").split()).strip()
    if not p:
        return "Self"
    return PLATFORM_ALIASES.get(p.lower(), p)


def canonicalize_subject_and_topic(raw_subj: str, raw_topic: str) -> tuple[str, str]:
    s_low = " ".join(re.sub(r"[-_]+", " ", str(raw_subj or "").strip().lower()).split())
    if re.search(r"\b(quant\w*|maths?|di|data interpretation|arithmetic|numeracy|alligation|mensuration|simplification|approximation|number series|quadratic|tsd|si/ci|si ci)\b", s_low):
        subj = "Quant"
    elif re.search(r"\b(reason\w*|puzzles?|seating|logical|coding|syllogism\w*|inequalit\w*|blood relation\w*|direction\w*|input-output)\b", s_low):
        subj = "Reasoning"
    elif re.search(r"\b(eng\w*|vocab\w*|grammar|rc|reading comprehension|cloze|parajumbles?)\b", s_low):
        subj = "English"
    elif re.search(r"\b(ga|gk|general awareness|banking\w*|current affairs|static gk|econom\w*|rbi)\b", s_low):
        subj = "GA"
    else:
        subj = (raw_subj or "General").strip()

    t_clean = " ".join(str(raw_topic or "General").split()).strip() or "General"
    t_low = t_clean.lower()

    if subj in CANONICAL_TOPICS:
        for canon in CANONICAL_TOPICS[subj]:
            if canon.lower() == t_low:
                return subj, canon

        t_words = set(re.findall(r"[a-z0-9]+", t_low))
        syn_map = TOPIC_SYNONYMS.get(subj, {})
        best_canon, best_score = None, 0.0

        for canon in CANONICAL_TOPICS[subj]:
            c_words = set(re.findall(r"[a-z0-9]+", canon.lower()))
            syn_words = syn_map.get(canon, set())
            direct_hits = len(t_words & c_words)
            syn_hits = len(t_words & syn_words)
            score = direct_hits * 1.5 + syn_hits * 1.2
            # Disambiguate pure seating vs seating+blood relation
            if subj == "Reasoning" and canon == "Seating + Blood Relation/Variable":
                if "seating" in t_words and not (t_words & {"blood", "relation", "relations", "variable", "variables", "family"}):
                    score -= 1.0
            if score > best_score:
                best_score = score
                best_canon = canon

        if best_canon and best_score >= 1.0:
            return subj, best_canon
    return subj, t_clean


def is_git_shallow() -> bool:
    try:
        out = subprocess.check_output(
            ["git", "-C", str(ROOT_DIR), "rev-list", "--is-shallow-repository"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        if out == "true":
            return True
        count_out = subprocess.check_output(
            ["git", "-C", str(ROOT_DIR), "rev-list", "--count", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        return int(count_out) <= 1
    except Exception:
        return False


def get_git_commit_timestamps() -> dict[str, tuple[float, str]]:
    result: dict[str, tuple[float, str]] = {}
    try:
        out = subprocess.check_output(
            ["git", "-C", str(ROOT_DIR), "-c", "core.quotePath=false", "log", "--name-only", "--format=__TS__:%ct:%cs", "--", "chats/"],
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
                    except ValueError as exc:
                        logger.debug("distill:invalid git ts %r: %s", parts[1], exc)
            elif ln not in result and cur_date:
                result[ln] = (cur_ts, cur_date)
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("distill:git history scan failed: %s", exc)
    return result


def resolve_timestamp_and_date(
    text: str,
    rel_path: str,
    p: Path,
    fm_meta: dict[str, str],
    git_dates: dict[str, tuple[float, str]],
    prev_rec: dict | None = None,
    shallow_git: bool = False,
) -> tuple[float, str]:
    for key in ("updated", "date"):
        val = fm_meta.get(key, "")
        m_fm = re.match(r"^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?", val)
        if m_fm:
            d_str = m_fm.group(1)
            hm = m_fm.group(2) or "00:00"
            try:
                dt = datetime.strptime(f"{d_str} {hm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
                return dt.timestamp(), d_str
            except ValueError as exc:
                logger.debug("distill:invalid frontmatter date %r: %s", f"{d_str} {hm}", exc)

    probe = text[:3000] if len(text) <= 4500 else (text[:3000] + "\n" + text[-1500:])
    m = UPDATED_RE.search(probe)
    if m:
        d_str = m.group(1)
        hm = m.group(2) or "00:00"
        try:
            dt = datetime.strptime(f"{d_str} {hm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
            return dt.timestamp(), d_str
        except ValueError as exc:
            logger.debug("distill:invalid fallback date %r: %s", f"{d_str} {hm}", exc)

    if rel_path in git_dates and not shallow_git:
        return git_dates[rel_path]
    if shallow_git and prev_rec and prev_rec.get("date") and prev_rec.get("mtime"):
        return float(prev_rec["mtime"]), str(prev_rec["date"])
    if rel_path in git_dates:
        return git_dates[rel_path]

    st_m = p.stat().st_mtime
    return st_m, datetime.fromtimestamp(st_m, tz=timezone.utc).strftime("%Y-%m-%d")


def _format_folder_topic_label(folder_text: str) -> str:
    words = re.sub(r"[-_]+", " ", folder_text).split()
    out = []
    for w in words:
        wl = w.lower()
        if wl in ACRONYM_TOKENS:
            out.append(w.upper())
        elif w.isupper() and len(w) <= 5:
            out.append(w)
        else:
            out.append(w.capitalize())
    return " ".join(out) or folder_text


def infer_exam_subject_topic(rel_path: str, clean_title: str, fm_meta: dict[str, str]) -> tuple[str, str, str, str, bool]:
    """
    Support 5-layer paths cleanly:
    - chats/exams/<exam>/<subject>/<topic>/<file>.md
    - chats/<subject>/<topic>/<file>.md  (exam defaults to DEFAULT_EXAM or frontmatter exam:)
    - chats/<subject>/<file>.md
    """
    parts = Path(rel_path).parts
    exam = sanitize_slug(fm_meta["exam"]) if fm_meta.get("exam") else DEFAULT_EXAM
    topic_folder = ""
    has_folder = False

    if len(parts) >= 4 and parts[0] == "chats" and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(fm_meta["exam"]) if fm_meta.get("exam") else sanitize_slug(parts[2])
        raw_subj = sanitize_slug(parts[3]) if len(parts) >= 5 else "miscellaneous"
        subj = SUBJECT_ALIASES.get(raw_subj, raw_subj)
        if len(parts) >= 6:
            topic_folder = " ".join(parts[4:-1])
            has_folder = True
    elif len(parts) >= 3 and parts[0] == "chats":
        raw_subj = sanitize_slug(parts[1])
        subj = SUBJECT_ALIASES.get(raw_subj, raw_subj)
        if len(parts) >= 4:
            topic_folder = " ".join(parts[2:-1])
            has_folder = True
    else:
        subj = "miscellaneous"

    has_explicit_topic = False
    if fm_meta.get("topic"):
        topic_label = " ".join(fm_meta["topic"].split())
        topic_slug = sanitize_slug(topic_label)[:40]
        has_explicit_topic = True
    elif topic_folder:
        topic_label = _format_folder_topic_label(topic_folder)
        topic_slug = sanitize_slug(topic_folder)[:40]
        has_explicit_topic = has_folder
    else:
        t = clean_display_title(clean_title)
        t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
        if not re.search(r"\b(?:Article|Amendment|Section|Schedule|Rule|Form|Top)\s+(?:[1-9]|1\d|20)$", t, flags=re.IGNORECASE):
            t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
        topic_label = " ".join(t.split()).strip(" -_:.") or clean_title
        topic_slug = sanitize_slug(topic_label)[:40]

    return exam, subj, topic_slug, topic_label, has_explicit_topic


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
            elif re.match(r"^#{1,3}\s+User\b|^\*\*User(?:\s*\([^)]*\))?:\*\*\s*$", s):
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
    if find_user_turn_offsets(text) or re.search(r"(?m)^#{1,3}\s+Model\b|^\*\*Model:\*\*", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    if "table of contents" in head_low or "included topic chapters" in head_low:
        return True
    q_count = len(re.findall(r"(?m)^(?:\*\*?)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    return q_count >= 8 and ans_count >= 5


def discover_chat_files(prev_chats: dict[str, dict] | None = None) -> list[dict]:
    if not CHATS_DIR.exists():
        return []
    git_dates = get_git_commit_timestamps()
    shallow_git = is_git_shallow()
    prev_chats = prev_chats or {}
    out = []

    for p in sorted(CHATS_DIR.rglob("*")):
        if not p.is_file():
            continue
        rel_under_chats = p.relative_to(CHATS_DIR)
        if any(part.startswith(".") for part in rel_under_chats.parts):
            continue
        if p.name.lower() == "readme.md":
            continue
        if p.suffix.lower() not in {".md", ".txt"}:
            continue

        rel = p.relative_to(ROOT_DIR).as_posix()
        raw_txt = read_text_safe(p).strip()
        if len(raw_txt) < 40:
            continue

        fm_meta, body = parse_frontmatter(raw_txt)
        clean_body = clean_chat_wrapper(body)
        if len(clean_body) < 40:
            continue

        title = clean_display_title(fm_meta.get("title") or p.stem)
        exam, subj, topic_slug, topic_label, has_explicit_topic = infer_exam_subject_topic(rel, title, fm_meta)
        if subj in EXCLUDED_SUBJECTS:
            continue
        if is_non_chat_compendium(clean_body):
            print(f"[INFO] Skipping non-chat compendium in chats/: {rel}")
            continue

        ts, d_str = resolve_timestamp_and_date(
            raw_txt, rel, p, fm_meta, git_dates, prev_rec=prev_chats.get(rel), shallow_git=shallow_git
        )
        out.append({
            "rel_path": rel,
            "path": p,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "topic_label": topic_label,
            "has_topic_folder": has_explicit_topic,
            "title": title,
            "mtime": ts,
            "date": d_str,
            "raw_text": raw_txt,
            "clean_body": clean_body,
            "sha1": sha1_text(raw_txt),
        })
    return out


def split_chat_into_segments(rel_path: str, clean_body: str) -> tuple[list[dict], int]:
    """Split clean_body into ~28KB segments while tracking exact (char_start, char_end) & preserving cache SHA-1."""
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
            "context_hint": "",
        }], total_turns

    if len(turn_offsets) >= 2:
        blocks: list[tuple[int, int, int]] = []
        for idx, start in enumerate(turn_offsets):
            end = turn_offsets[idx + 1] if idx + 1 < len(turn_offsets) else len(clean_body)
            eff_start = 0 if idx == 0 else start  # Include any pre-turn header in block 1
            if clean_body[eff_start:end].strip():
                blocks.append((idx + 1, eff_start, end))

        segments: list[dict] = []
        seg_start_turn = blocks[0][0]
        seg_char_start = blocks[0][1]
        last_turn_end = blocks[0][0]
        last_char_end = blocks[0][1]
        has_content = False

        for turn_num, b_start, b_end in blocks:
            candidate_len = b_end - seg_char_start
            if has_content and candidate_len > SEGMENT_TARGET_CHARS:
                seg_txt = clean_body[seg_char_start:last_char_end].strip()
                seg_idx = len(segments) + 1
                prev_tail = segments[-1]["text"][-CONTEXT_HINT_CHARS:].strip() if segments else ""
                segments.append({
                    "idx": seg_idx,
                    "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                    "turn_range": f"Turns {seg_start_turn}-{last_turn_end}",
                    "turn_start": seg_start_turn,
                    "turn_end": last_turn_end,
                    "char_start": seg_char_start,
                    "char_end": last_char_end,
                    "text": seg_txt,
                    "sha1": sha1_text(seg_txt),
                    "context_hint": prev_tail,
                })
                seg_start_turn = turn_num
                seg_char_start = b_start
                has_content = False

            last_turn_end = turn_num
            last_char_end = b_end
            has_content = True

        if has_content:
            seg_txt = clean_body[seg_char_start:len(clean_body)].strip()
            seg_idx = len(segments) + 1
            prev_tail = segments[-1]["text"][-CONTEXT_HINT_CHARS:].strip() if segments else ""
            segments.append({
                "idx": seg_idx,
                "unit_id": f"{rel_path}#seg{seg_idx:03d}",
                "turn_range": f"Turns {seg_start_turn}-{last_turn_end}",
                "turn_start": seg_start_turn,
                "turn_end": last_turn_end,
                "char_start": seg_char_start,
                "char_end": len(clean_body),
                "text": seg_txt,
                "sha1": sha1_text(seg_txt),
                "context_hint": prev_tail,
            })

        if len(segments) == 1:
            segments[0]["unit_id"] = rel_path
            segments[0]["char_start"] = 0
            segments[0]["char_end"] = len(clean_body)
            segments[0]["context_hint"] = ""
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
            prev_tail = segments[-1]["text"][-CONTEXT_HINT_CHARS:].strip() if segments else ""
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
                "context_hint": prev_tail,
            })
            seg_idx += 1
        pos = end if end > pos else pos + SEGMENT_TARGET_CHARS

    if len(segments) == 1:
        segments[0]["unit_id"] = rel_path
        segments[0]["turn_range"] = "Full"
        segments[0]["char_start"] = 0
        segments[0]["char_end"] = n
        segments[0]["context_hint"] = ""
    return segments, total_turns


def _strip_fenced_blocks(text: str) -> str:
    kept: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    for ln in text.splitlines(keepends=True):
        s = ln.rstrip("\r\n")
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
            else:
                kept.append(ln)
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s):
                in_fence = False
                fence_char = ""
                fence_len = 0
    return "".join(kept)


def _normalize_confidence(raw: str) -> str:
    low = str(raw or "").strip().lower()
    if low.startswith("hi"):
        return "High"
    if low.startswith("med") or low.startswith("mid"):
        return "Med"
    if low.startswith("lo"):
        return "Low"
    return ""


def _load_semantic_interference_graph() -> dict:
    if not SEMANTIC_GRAPH_PATH.is_file():
        return {}
    try:
        data = json.loads(SEMANTIC_GRAPH_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _pick_confusable_neighbor(
    subject: str,
    topic: str,
    graph: dict,
    dual_hypergraph: dict | None = None,
) -> str:
    """LECTOR (arXiv:2508.03275) + MisEdu-RAG dual-hypergraph: return 1 look-alike neighbor."""
    dh = dual_hypergraph
    if dh is None:
        dh = _kb_load_dual_hypergraph_from_disk(ROOT_DIR, graph=graph)
    return clean_md_cell(
        _kb_pick_confusable_neighbor(subject, topic, graph, max_len=70, dual_hypergraph=dh),
        70,
    )


def parse_explicit_tracks(text: str) -> list[dict]:
    hits = []
    scan_text = _strip_fenced_blocks(text)
    for m in TRACK_RE.finditer(scan_text):
        fields: dict[str, str] = {}
        for seg in m.group(1).split("|"):
            if ":" not in seg:
                continue
            k, v = seg.split(":", 1)
            k_clean = k.strip().lower()
            v_clean = v.strip()
            if k_clean and v_clean:
                fields[k_clean] = v_clean
        raw_subj = fields.get("subject", "")
        raw_topic = fields.get("topic", "")
        raw_platform = fields.get("platform", "Self")
        raw_error = fields.get("error", "")
        raw_action = fields.get("action", "")
        req_fields = [raw_subj, raw_topic, raw_error, raw_action]
        if not all(req_fields):
            continue
        check_fields = req_fields + ([raw_platform] if "platform" in fields else [])
        if any(f.startswith("<") and f.endswith(">") for f in check_fields):
            continue
        if any(f.lower() in {"...", "topic", "subject", "error", "action"} for f in req_fields):
            continue
        subj, topic = canonicalize_subject_and_topic(raw_subj, raw_topic)
        item = {
            "subject": subj,
            "topic": topic,
            "platform": canonicalize_platform(raw_platform),
            "error": " ".join(raw_error.split()),
            "action": " ".join(raw_action.split()),
        }
        conf = _normalize_confidence(fields.get("conf") or fields.get("confidence") or "")
        if conf:
            item["conf"] = conf
        hits.append(item)
    return hits


def extractive_fallback(unit: dict) -> dict:
    text = _strip_fenced_blocks(unit["text"])
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith(">")]
    bullets = []
    hooks = []
    for ln in lines:
        if ln.startswith(("#", "-", "*", "1.", "2.", "3.")) and len(ln) > 12:
            cleaned = ln.lstrip("#*-0123456789. ").strip()[:200]
            low_c = cleaned.lower()
            if low_c in {"user", "model", "system instructions"} or low_c.startswith(("user (", "user:", "model (")):
                continue
            bullets.append(cleaned)
            if len(hooks) < 4:
                hooks.append(cleaned[:95])
        if len(bullets) >= 6:
            break
    if not bullets:
        bullets = [ln[:200] for ln in lines[:4]]

    summary = " ".join(bullets[:2])[:400] or unit["text"][:320].replace("\n", " ")

    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", unit["title"] + " " + summary)
    stop = {
        "this", "that", "with", "from", "have", "what", "when", "where", "which",
        "your", "model", "user", "into", "about", "there", "these", "would", "could",
        "question", "answer", "solve", "solved", "method", "correct", "wrong",
        "example", "problem", "given", "option", "options", "find", "value",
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
        "mistakes": parse_explicit_tracks(unit["text"]),
        "mocks": [],
        "model": "extractive",
    }


def make_extractive_seg_record(u: dict, title: str | None = None, topic_label: str | None = None) -> dict:
    fb = extractive_fallback({
        "unit_id": u["unit_id"],
        "title": title if title is not None else u["title"],
        "topic_label": topic_label if topic_label is not None else u.get("topic_label", ""),
        "text": u["text"],
    })
    return {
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


def classify_429_error(full_err_txt: str) -> tuple[bool, float]:
    """Return (is_daily_or_zero_quota, retry_delay_sec) without confusing FreeTier RPM for RPD."""
    retry_sec = 16.0
    quota_flag: bool | None = None
    try:
        err_obj = json.loads(full_err_txt).get("error", {})
        for d in err_obj.get("details") or []:
            if not isinstance(d, dict):
                continue
            dtype = str(d.get("@type", ""))
            if "RetryInfo" in dtype and d.get("retryDelay"):
                m = re.match(r"([\d.]+)s", str(d["retryDelay"]))
                if m:
                    retry_sec = min(max(float(m.group(1)) + 1.0, 2.0), 65.0)
            if "QuotaFailure" in dtype:
                ids = " ".join(str(v.get("quotaId", "")) for v in (d.get("violations") or []) if isinstance(v, dict))
                if "PerDay" in ids or "Daily" in ids:
                    quota_flag = True
                elif ("PerMinute" in ids or "PerSecond" in ids) and quota_flag is None:
                    quota_flag = False
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        logger.debug("distill:quota error payload parse failed: %s", exc)

    if quota_flag is not None:
        return quota_flag, retry_sec

    low = full_err_txt.lower()
    if "limit: 0" in low or any(tok in low for tok in ("perday", "generaterequestsperday", "rpd")):
        return True, retry_sec
    return False, retry_sec


def call_gemini_pack(
    pack_units: list[dict],
    model_specs: list[tuple[str, str]],
    api_key: str | GeminiKeyRing,
    disabled_models: set[str],
    rpm_limited_counts: Counter,
    quota_state: dict,
) -> tuple[list[dict] | None, str]:
    key_ring = GeminiKeyRing.coerce(api_key)
    if not key_ring.has_usable_keys():
        return None, "extractive"

    payload_blocks = []
    for idx, u in enumerate(pack_units, 1):
        trimmed = trim_unit_text(u["text"])
        ctx_line = f"prev_context: {u['context_hint']}\n" if u.get("context_hint") else ""
        payload_blocks.append(
            f"=== UNIT {idx} ===\n"
            f"unit_id: {u['unit_id']}\n"
            f"exam: {u['exam']} | subject: {u['subject']}\n"
            f"title: {u['title']} ({u['turn_range']})\n"
            f"date: {u['date']}\n"
            f"{ctx_line}"
            f"content:\n{trimmed}\n"
        )

    prompt = (
        f"Distill all {len(pack_units)} study units below into the JSON schema.\n"
        "Echo each unit_id verbatim.\n\n"
        + "\n".join(payload_blocks)
    )

    for model, thinking_lvl in model_specs:
        if model in disabled_models or quota_state.get("exhausted", {}).get(model):
            continue
        if key_ring.is_model_overloaded(model):
            continue
        candidate_indices = key_ring.iter_candidate_indices(model)
        if not candidate_indices:
            disabled_models.add(model)
            continue

        model_not_found = False
        model_overloaded = False
        model_overload_retried = False
        model_server_failures = 0
        for k_pos, key_idx in enumerate(candidate_indices):
            cur_key = key_ring.key_at(key_idx)
            endpoint_urls = build_generate_content_urls(model, cur_key)
            endpoint_idx = 0
            use_thinking = True
            transient_retries = 0
            max_attempts = 6
            for _ in range(max_attempts):
                url = endpoint_urls[endpoint_idx]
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
                    url,
                    data=body,
                    headers={"Content-Type": "application/json", "x-goog-api-key": cur_key},
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=180) as resp:
                        raw = json.loads(resp.read().decode("utf-8"))
                    key_ring.mark_success(key_idx, model)
                    record_quota_hit(quota_state, model, exhausted=False)

                    cands = raw.get("candidates") or []
                    c0 = cands[0] if cands and isinstance(cands[0], dict) else {}
                    finish_reason = str(c0.get("finishReason", ""))
                    parts = (c0.get("content") or {}).get("parts") or []
                    cand = "".join(
                        p["text"]
                        for p in parts
                        if isinstance(p, dict) and p.get("text") and not p.get("thought")
                    )
                    if not cand or finish_reason == "MAX_TOKENS":
                        print(f"[WARN] Model {model} incomplete response (finishReason={finish_reason!r}, chars={len(cand)})")
                        break

                    parsed = extract_json_payload(cand)
                    if isinstance(parsed, dict):
                        items = parsed.get("items") or []
                    elif isinstance(parsed, list):
                        items = parsed
                    else:
                        items = []
                    if isinstance(items, list) and items:
                        return items, f"{model}:{thinking_lvl.lower()}" if use_thinking else model
                    break
                except urllib.error.HTTPError as e:
                    full_err = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] Model {model} ({thinking_lvl}, {key_ring.label(key_idx)}) HTTP {e.code}: {full_err[:420]}")
                    if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                        endpoint_idx += 1
                        continue
                    if is_auth_or_key_error(e.code, full_err):
                        key_ring.mark_auth_failed(key_idx)
                        if key_ring.all_auth_failed():
                            print("[ERROR] All configured Gemini API keys failed authentication; disabling API calls for this run.")
                            for m_all, _ in model_specs:
                                disabled_models.add(m_all)
                            return None, "extractive"
                        break
                    if e.code == 404:
                        if is_vertex_express_key(cur_key) and any(
                            not is_vertex_express_key(key_ring.key_at(i))
                            for i in candidate_indices[k_pos + 1 :]
                        ):
                            break
                        disabled_models.add(model)
                        model_not_found = True
                        break
                    if e.code == 400 and use_thinking and any(tok in full_err.lower() for tok in ("thinking", "budget", "level")):
                        use_thinking = False
                        continue
                    if e.code == 429:
                        is_daily, retry_sec = classify_429_error(full_err)
                        if is_daily:
                            all_keys_done = key_ring.mark_model_exhausted(key_idx, model)
                            if all_keys_done:
                                print(f"[INFO] Disabling {model} for remainder of Pacific day (daily quota reached on all keys).")
                                disabled_models.add(model)
                                record_quota_hit(quota_state, model, exhausted=True)
                            else:
                                print(f"[INFO] Rotating away from {key_ring.label(key_idx)} on {model} (daily quota reached).")
                            break
                        record_quota_hit(quota_state, model, exhausted=False)
                        has_more_keys = k_pos + 1 < len(candidate_indices)
                        if has_more_keys:
                            key_ring.mark_cooldown(key_idx, model, retry_sec)
                            break
                        rpm_limited_counts[model] += 1
                        if transient_retries == 0:
                            transient_retries += 1
                            time.sleep(retry_sec)
                            continue
                        if rpm_limited_counts[model] >= 2:
                            disabled_models.add(model)
                        break
                    if is_model_overload_error(e.code, full_err):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            break
                        if not model_overload_retried:
                            model_overload_retried = True
                            time.sleep(2.0 if model == "gemini-4-hydrogen" else 3.0)
                            continue
                        key_ring.mark_model_overload(model, 120.0)
                        print(f"[INFO] Skipping {model} for 120s (model-wide HTTP {e.code} overload); falling back to next model.")
                        model_overloaded = True
                        break
                    if e.code in (500, 502):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            break
                        model_server_failures += 1
                        if transient_retries == 0 and model_server_failures < 2:
                            transient_retries += 1
                            time.sleep(3.0)
                            continue
                        if model_server_failures >= 2:
                            model_overloaded = True
                        break
                    if e.code == 400:
                        break
                    break
                except Exception as e:
                    print(f"[WARN] Model {model} ({key_ring.label(key_idx)}) failed: {e}")
                    if transient_retries == 0:
                        transient_retries += 1
                        time.sleep(2.0)
                        continue
                    break

            if model_not_found or model_overloaded:
                break

    return None, "extractive"


def _decision_subject_key(raw_subj: str) -> str:
    canon, _ = canonicalize_subject_and_topic(raw_subj, "General")
    return canon if canon in CANONICAL_TOPICS else ""


def build_chat_gate_request(item: dict) -> dict:
    body = str(item.get("clean_body") or "")
    if len(body) <= 4400:
        preview = body
    else:
        preview = body[:2800].rstrip() + "\n\n[... middle omitted ...]\n\n" + body[-1400:].lstrip()

    meta = {
        "rel_path": item.get("rel_path", ""),
        "title": item.get("title", ""),
        "subject": item.get("subject", ""),
        "topic_label": item.get("topic_label", ""),
        "has_topic_folder": bool(item.get("has_topic_folder")),
        "chars": len(body),
    }

    questions: dict = {
        "is_exam_study": {
            "type": "noul",
            "instructions": (
                "Is this file Banking/SBI PO exam study material (Quant, Reasoning, English, "
                "General Awareness, Banking/Finance, or Study Strategy), rather than an unrelated "
                "software code, HTML/JS UI, or CI debugging chat?"
            ),
            "criteria": {
                "true_description": "Contains exam questions, concepts, solutions, grammar, RC, GK/banking notes, or exam strategy.",
                "false_description": "Primarily software engineering, GitHub Actions, HTML/CSS/JS debugging, or unrelated non-exam chatter.",
            },
        },
        "content_kind": {
            "type": "choice",
            "instructions": "Which category best describes the structure and purpose of this file?",
            "criteria": {
                "interactive_practice": "Back-and-forth study chat where user solves questions, asks doubts, or reviews mock mistakes.",
                "concept_notes": "Structured concept notes, formulas, vocabulary, or solved examples without conversational turns.",
                "off_topic_meta": "Off-topic software debugging, repository tooling, UI edits, or non-study conversation.",
                "reference_compendium": "Standalone large Q&A compendium or chapter archive rather than a conversational study session.",
                "other": "Any content outside these categories.",
            },
        },
    }

    canon_subj = _decision_subject_key(item.get("subject", ""))
    if canon_subj and canon_subj in CANONICAL_TOPICS:
        topic_criteria = {t: f"Primary study topic fits {canon_subj}: {t}" for t in CANONICAL_TOPICS[canon_subj]}
        topic_criteria["other"] = f"Fits outside listed {canon_subj} subtopics."
        questions["canonical_topic"] = {
            "type": "choice",
            "instructions": f"Pick the single best canonical {canon_subj} topic for this study file.",
            "criteria": topic_criteria,
        }

    return {
        "model": DECISIONS_MODEL,
        "input": [
            {"type": "text", "text": json.dumps(meta, ensure_ascii=False) + "\n"},
            {"type": "text", "text": preview},
        ],
        "questions": questions,
    }


def interpret_chat_gate_answers(answers: dict | None, item: dict) -> dict:
    if not isinstance(answers, dict) or not answers:
        return {"skip_reason": None, "canonical_topic": None}

    is_study = answers.get("is_exam_study") or {}
    kind = answers.get("content_kind") or {}
    topic_ans = answers.get("canonical_topic") or {}

    skip_reason = None
    if (
        is_study.get("type") == "noul"
        and isinstance(is_study.get("noul"), (int, float))
        and is_study["noul"] < 0.25
        and float(is_study.get("confidence", 0.0)) >= 0.75
    ):
        skip_reason = "off_topic_meta"
    elif (
        kind.get("type") == "choice"
        and kind.get("choice") == "off_topic_meta"
        and float(kind.get("confidence", 0.0)) >= 0.80
    ):
        skip_reason = "off_topic_meta"
    elif (
        kind.get("type") == "choice"
        and kind.get("choice") == "reference_compendium"
        and float(kind.get("confidence", 0.0)) >= 0.85
        and not find_user_turn_offsets(str(item.get("clean_body") or ""))
    ):
        skip_reason = "reference_compendium"

    picked_topic = None
    if (
        skip_reason is None
        and topic_ans.get("type") == "choice"
        and float(topic_ans.get("confidence", 0.0)) >= 0.65
    ):
        ch = str(topic_ans.get("choice") or "").strip()
        if ch and ch != "other":
            picked_topic = ch

    return {
        "skip_reason": skip_reason,
        "canonical_topic": picked_topic,
    }


def call_gemini_decisions(
    payload: dict,
    api_key: str | GeminiKeyRing,
    disabled_models: set[str],
    quota_state: dict,
) -> dict | None:
    key_ring = GeminiKeyRing.coerce(api_key)
    if (
        not key_ring.has_usable_keys()
        or DECISIONS_MODEL in disabled_models
        or quota_state.get("exhausted", {}).get(DECISIONS_MODEL)
        or key_ring.is_model_overloaded(DECISIONS_MODEL)
    ):
        return None
    if int(quota_state.get("counts", {}).get(DECISIONS_MODEL, 0)) >= DECISIONS_QUOTA_CAP:
        return None

    candidate_indices = key_ring.iter_candidate_indices(DECISIONS_MODEL)
    if not candidate_indices:
        disabled_models.add(DECISIONS_MODEL)
        return None

    url = "https://generativelanguage.googleapis.com/v1beta/decisions"
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    overload_retried = False

    for k_pos, key_idx in enumerate(candidate_indices):
        cur_key = key_ring.key_at(key_idx)
        for attempt in range(2):
            req = urllib.request.Request(
                url,
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": cur_key,
                    "User-Agent": "aistudio-build",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                key_ring.mark_success(key_idx, DECISIONS_MODEL)
                record_quota_hit(quota_state, DECISIONS_MODEL, exhausted=False)
                answers = raw.get("answers")
                if isinstance(answers, dict) and answers:
                    return answers
                return None
            except urllib.error.HTTPError as e:
                full_err = e.read().decode("utf-8", errors="ignore")
                print(f"[WARN] {DECISIONS_MODEL} ({key_ring.label(key_idx)}) HTTP {e.code}: {full_err[:300]}")
                if is_auth_or_key_error(e.code, full_err):
                    key_ring.mark_auth_failed(key_idx)
                    if key_ring.all_auth_failed():
                        disabled_models.add(DECISIONS_MODEL)
                        return None
                    break
                if e.code == 404:
                    disabled_models.add(DECISIONS_MODEL)
                    return None
                if e.code == 429:
                    is_daily, retry_sec = classify_429_error(full_err)
                    if is_daily:
                        all_keys_done = key_ring.mark_model_exhausted(key_idx, DECISIONS_MODEL)
                        if all_keys_done:
                            record_quota_hit(quota_state, DECISIONS_MODEL, exhausted=True)
                            disabled_models.add(DECISIONS_MODEL)
                            return None
                        break
                    record_quota_hit(quota_state, DECISIONS_MODEL, exhausted=False)
                    if k_pos + 1 < len(candidate_indices):
                        key_ring.mark_cooldown(key_idx, DECISIONS_MODEL, retry_sec)
                        break
                    if attempt == 0:
                        time.sleep(min(retry_sec, 10.0))
                        continue
                    return None
                if is_model_overload_error(e.code, full_err):
                    if not overload_retried:
                        overload_retried = True
                        time.sleep(2.0)
                        continue
                    key_ring.mark_model_overload(DECISIONS_MODEL, 120.0)
                    return None
                if e.code in (500, 502) and attempt == 0:
                    time.sleep(2.0)
                    continue
                return None
            except Exception as e:
                print(f"[WARN] {DECISIONS_MODEL} ({key_ring.label(key_idx)}) failed: {e}")
                if attempt == 0:
                    time.sleep(1.5)
                    continue
                return None
    return None


def evaluate_chat_gate_decision(
    item: dict,
    api_key: str,
    disabled_models: set[str],
    quota_state: dict,
) -> dict:
    payload = build_chat_gate_request(item)
    answers = call_gemini_decisions(payload, api_key, disabled_models, quota_state)
    return interpret_chat_gate_answers(answers, item)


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
        except Exception as e:
            print(f"[WARN] Failed to load legacy journal {LEGACY_JOURNAL_PATH}: {e}")

    if JOURNAL_SHARDS_DIR.exists():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            try:
                shard = json.loads(read_text_safe(p))
                for rel, rec in (shard.get("chats") or {}).items():
                    if isinstance(rec, dict):
                        all_chats[rel] = rec
            except Exception as e:
                print(f"[WARN] Failed to load journal shard {p}: {e}")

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
        atomic_write_text(p, json.dumps(payload, indent=2, ensure_ascii=False))
        written_files.append(p.name)
        manifest_shards[subj] = {
            "path": p.as_posix(),
            "chat_count": len(s_chats),
            "size_kb": round(p.stat().st_size / 1024.0, 1),
        }

    for stale in JOURNAL_SHARDS_DIR.glob("*.json"):
        if stale.name != "manifest.json" and stale.name not in written_files:
            stale.unlink()

    atomic_write_text(
        JOURNAL_SHARDS_DIR / "manifest.json",
        json.dumps({"version": 5, "updated_at": now_str, "total_chats": len(chats_map), "shards": manifest_shards}, indent=2),
    )

    if LEGACY_JOURNAL_PATH.exists():
        LEGACY_JOURNAL_PATH.unlink()

    return written_files


def compute_distilled_base_path(item: dict, used_targets: set[str] | None = None) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        cand = DISTILLED_DIR / item["subject"] / f"{rel_under_chats.stem}.md"
    elif sanitize_slug(rel_under_chats.parts[0]) == "exams":
        # Normalize exam & subject folders consistently (e.g., exams/sbi-po/quant -> exams/sbi-po/maths)
        rest = rel_under_chats.parts[3:]
        if rest:
            cand = DISTILLED_DIR / "exams" / item["exam"] / item["subject"] / Path(*rest).with_suffix(".md")
        else:
            cand = DISTILLED_DIR / "exams" / item["exam"] / f"{rel_under_chats.stem}.md"
    else:
        sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
        cand = DISTILLED_DIR / item["subject"] / sub_rel

    if used_targets is not None:
        key = cand.as_posix().lower()
        if key in used_targets:
            suffix = hashlib.sha1(item["rel_path"].encode("utf-8")).hexdigest()[:6]
            cand = cand.with_name(f"{cand.stem}--{suffix}.md")
        used_targets.add(cand.as_posix().lower())
    return cand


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
            out.append(f"- **Thought Shift {lbl}:** {md_code(hab, 120)} → **{clean_md_cell(trg, 160)}**")
    for ar in seg.get("active_recall", []):
        q = str(ar.get("q", "")).strip()
        a = str(ar.get("a", "")).strip()
        if q and a:
            out.append(f"- **Trap Check:** {clean_md_cell(q, 180)} *(Ans: {clean_md_cell(a, 180)})*")
    for m in seg.get("mistakes", []):
        out.append(
            f"- **Drill [{m.get('subject', subj)} / {m.get('topic', 'General')} · {m.get('error', 'Review')}]:** {clean_md_cell(m.get('action', ''), 200)}"
        )
    for mk in seg.get("mocks", []):
        if isinstance(mk, dict):
            out.append(
                f"- **Mock [{clean_md_cell(mk.get('platform', 'Mock'), 40)}]** ({clean_md_cell(mk.get('exam', 'SBI PO'), 40)}): "
                f"Score {md_code(mk.get('score', '-'), 30)} | %ile {md_code(mk.get('percentile', '-'), 20)} | "
                f"Focus: {clean_md_cell(mk.get('weakest_area', '-'), 80)}"
            )
    out.append("")
    return "\n".join(out)


def _format_seg_map_line(seg: dict, part_no: int | None = None) -> str:
    hooks = seg.get("problem_hooks") or seg.get("solved_subtypes") or []
    h_str = "; ".join(hooks[:4]) if hooks else seg.get("summary", "")[:110]
    p_tag = f" *(Part {part_no:02d})*" if part_no is not None else ""
    return f"- **{seg['turn_range']}{p_tag}:** {clean_md_cell(h_str, 180)}"


def build_compact_session_digest(
    item: dict,
    chat_rec: dict,
    src_url: str,
    part_turn_ranges: list[tuple[int, str]],
    seg_to_part: dict[int, int],
    main_stem: str,
) -> str:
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
    if part_turn_ranges:
        p_index = " | ".join(f"Part {pn:02d} ({tr})" for pn, tr in part_turn_ranges)
        lines.append(f"- **Detailed Archive (`{main_stem} - Part XX.md`):** {p_index}")
    lines.append(f"- **Concepts:** {', '.join(chat_rec.get('concepts', [])[:14]) or 'general'}")
    lines.extend(["", "## Thread Overview", chat_rec.get("summary", "").strip()])

    if chat_rec.get("solved_subtypes"):
        lines.extend(["", "## Subtypes", "- " + ", ".join(chat_rec["solved_subtypes"][:10])])

    if chat_rec.get("key_facts"):
        lines.extend(["", "## Top Shortcuts & Rules"])
        for kf in chat_rec["key_facts"][:6]:
            lines.append(f"- {clean_md_cell(kf, 180)}")

    if chat_rec.get("thought_shifts"):
        lines.extend(["", "## Key Thought Shifts (Habit → 5s Trigger)"])
        for ts in chat_rec["thought_shifts"][:5]:
            sub = f"[{ts.get('subtype', '')}] " if ts.get("subtype") else ""
            lines.append(f"- {sub}{md_code(ts.get('habit', ''), 80)} → **{clean_md_cell(ts.get('trigger', ''), 110)}**")

    if chat_rec.get("mistakes"):
        lines.extend(["", "## Logged Traps & Drills"])
        for m in chat_rec["mistakes"][:4]:
            lines.append(f"- **{m.get('topic', 'General')} ({m.get('error', 'Trap')}):** {clean_md_cell(m.get('action', ''), 130)}")

    # Reserve remaining budget for Segment-to-Problem Map (head + newest turns)
    cur_text = "\n".join(lines)
    budget = DIGEST_MAIN_MAX_CHARS - len(cur_text) - 90
    if budget > 120 and segs:
        map_lines = ["", "## Segment-to-Problem Map"]
        used = len("\n".join(map_lines))
        if len(segs) <= 4:
            selected_indices = list(range(len(segs)))
        else:
            # Always prioritize oldest 1-2 + newest tail segments so recent turns stay visible
            selected_indices = [0] + list(range(len(segs) - 1, 0, -1))

        picked_head: list[tuple[int, str]] = []
        picked_tail: list[tuple[int, str]] = []
        for idx in selected_indices:
            s = segs[idx]
            cand = _format_seg_map_line(s, seg_to_part.get(s["idx"]))
            if used + len(cand) + 1 > budget:
                if idx == 0:
                    continue
                break
            used += len(cand) + 1
            if idx == 0:
                picked_head.append((idx, cand))
            else:
                picked_tail.append((idx, cand))

        picked_tail.sort(key=lambda x: x[0])
        if picked_head or picked_tail:
            lines.extend(map_lines)
            for _, ln in picked_head:
                lines.append(ln)
            omitted = len(segs) - (len(picked_head) + len(picked_tail))
            if omitted > 0:
                lines.append(f"- *... ({omitted} intermediate segments in archive parts above)*")
            for _, ln in picked_tail:
                lines.append(ln)

    txt = "\n".join(lines).strip()
    if len(txt) > DIGEST_MAIN_MAX_CHARS:
        txt = txt[: DIGEST_MAIN_MAX_CHARS - 20].rsplit("\n", 1)[0]
    return txt + "\n"


def write_distilled_cards(
    item: dict,
    chat_rec: dict,
    old_part_paths: list[str],
    main_file: Path,
) -> tuple[str, list[str]]:
    subj = item["subject"]
    main_file.parent.mkdir(parents=True, exist_ok=True)
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"
    segs = chat_rec.get("segments", [])

    for op in old_part_paths:
        p_op = Path(op)
        if not p_op.is_absolute():
            p_op = ROOT_DIR / p_op
        if p_op.exists():
            p_op.unlink()

    part_blocks = [render_segment_markdown(s, subj) for s in segs]
    body_combined = "\n".join(part_blocks)
    created_parts: list[str] = []

    if len(segs) == 1 or len(body_combined) <= (DIGEST_MAIN_MAX_CHARS - 800):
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
                    lines.append(f"- {sub}{md_code(ts.get('habit', ''), 120)} → **{clean_md_cell(ts.get('trigger', ''), 160)}**")
            if chat_rec.get("active_recall"):
                lines.extend(["", "## Active-Recall Trap Checks"])
                for ar in chat_rec["active_recall"][:4]:
                    lines.append(f"- **Q:** {clean_md_cell(ar.get('q', ''), 180)} — *Ans:* {clean_md_cell(ar.get('a', ''), 180)}")
            if chat_rec.get("mistakes"):
                lines.extend(["", "## Mistakes & Drills"])
                for m in chat_rec["mistakes"]:
                    lines.append(
                        f"- **{m.get('subject', subj)} / {m.get('topic', 'General')}** "
                        f"({m.get('platform', 'Self')} — {m.get('error', 'Review')}): {clean_md_cell(m.get('action', ''), 200)}"
                    )
            if chat_rec.get("mocks"):
                lines.extend(["", "## Mock Snapshot"])
                for mk in chat_rec["mocks"]:
                    if isinstance(mk, dict):
                        lines.append(
                            f"- **{clean_md_cell(mk.get('platform', 'Mock'), 40)}** ({clean_md_cell(mk.get('exam', 'SBI PO'), 40)}): "
                            f"Score {md_code(mk.get('score', '-'), 30)} | Percentile {md_code(mk.get('percentile', '-'), 20)} | "
                            f"Focus: {clean_md_cell(mk.get('weakest_area', '-'), 80)}"
                        )
        else:
            lines.extend(["## Segment-by-Segment Notes", "", body_combined.strip()])

        atomic_write_text(main_file, "\n".join(lines).strip() + "\n")
        return main_file.relative_to(ROOT_DIR).as_posix(), created_parts

    # Multi-segment full archives (<= 19KB each)
    part_chunks: list[list[tuple[dict, str]]] = []
    cur_buf: list[tuple[dict, str]] = []
    cur_len = 0
    for seg_obj, blk in zip(segs, part_blocks):
        if cur_buf and cur_len + len(blk) > ARCHIVE_PART_MAX_CHARS:
            part_chunks.append(cur_buf)
            cur_buf = []
            cur_len = 0
        cur_buf.append((seg_obj, blk))
        cur_len += len(blk)
    if cur_buf:
        part_chunks.append(cur_buf)

    part_turn_ranges: list[tuple[int, str]] = []
    seg_to_part: dict[int, int] = {}

    for idx, chunk_items in enumerate(part_chunks, 1):
        part_file = main_file.with_name(f"{main_file.stem} - Part {idx:02d}.md")
        first_tr = chunk_items[0][0]["turn_range"]
        last_tr = chunk_items[-1][0]["turn_range"]
        if len(chunk_items) == 1:
            span = first_tr
        elif chunk_items[0][0]["turn_start"] and chunk_items[-1][0]["turn_end"]:
            span = f"Turns {chunk_items[0][0]['turn_start']}-{chunk_items[-1][0]['turn_end']}"
        else:
            span = f"{first_tr}..{last_tr}"
        part_turn_ranges.append((idx, span))
        for seg_obj, _ in chunk_items:
            seg_to_part[seg_obj["idx"]] = idx

        p_lines = [
            f"<!-- source-segment: {item['rel_path']} | exam: {item['exam']} -->",
            "",
            f"# {item['title']} — Distilled Archive (Part {idx}/{len(part_chunks)} · {span})",
            "",
            f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Source:** `{item['rel_path']}` ([raw]({src_url}))",
            "",
            *[blk for _, blk in chunk_items],
        ]
        atomic_write_text(part_file, "\n".join(p_lines).strip() + "\n")
        created_parts.append(part_file.relative_to(ROOT_DIR).as_posix())

    digest_txt = build_compact_session_digest(
        item, chat_rec, src_url, part_turn_ranges, seg_to_part, main_file.stem
    )
    atomic_write_text(main_file, digest_txt)
    return main_file.relative_to(ROOT_DIR).as_posix(), created_parts


def _spaced_revision_bucket(age: int, cnt: int) -> bool:
    if age < 0:
        return False
    if age == 0:
        return cnt >= 2
    return age in {1, 2, 3, 4, 7, 8, 14, 15, 21, 22}


def rebuild_core_trackers(chats_map: dict[str, dict]) -> None:
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    today = study_today()

    all_mistakes = []
    all_mocks = []
    seen_global_mocks: set[tuple[str, str, str, str]] = set()
    recent_shifts = []
    topic_counts: Counter = Counter()
    high_conf_counts: Counter = Counter()
    error_counts: Counter = Counter()
    latest_topic_action: dict[tuple[str, str], dict] = {}
    exams_seen: set[str] = set()

    for rel, rec in chats_map.items():
        exams_seen.add(rec.get("exam", DEFAULT_EXAM))
        d_str = str(rec.get("date", "") or "")
        canon_rec_subj, _ = canonicalize_subject_and_topic(rec.get("subject", "General"), "General")
        for ts in (rec.get("thought_shifts") or [])[:4]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
                recent_shifts.append((d_str, canon_rec_subj, str(ts.get("subtype", "")), str(ts["habit"]), str(ts["trigger"])))

        for m in rec.get("mistakes", []):
            if not isinstance(m, dict):
                continue
            subj, topic = canonicalize_subject_and_topic(
                m.get("subject") or rec.get("subject") or "General",
                m.get("topic") or "General",
            )
            err = clean_md_cell(m.get("error") or "Review", 80) or "Review"
            plat = canonicalize_platform(m.get("platform") or "Self")
            act = clean_md_cell(m.get("action") or "", 200)
            conf = _normalize_confidence(m.get("conf") or m.get("confidence") or "")
            entry = {
                "date": d_str,
                "subject": subj,
                "topic": topic,
                "platform": plat,
                "error": err,
                "action": act,
                "conf": conf,
                "source": rel,
            }
            all_mistakes.append(entry)
            topic_counts[(subj, topic)] += 1
            if conf == "High":
                high_conf_counts[(subj, topic)] += 1
            error_counts[err] += 1
            prev_t = latest_topic_action.get((subj, topic))
            if (
                not prev_t
                or d_str > prev_t["date"]
                or (d_str == prev_t["date"] and len(act) > len(prev_t["action"]))
            ):
                latest_topic_action[(subj, topic)] = entry

        for mk in rec.get("mocks", []):
            if not isinstance(mk, dict):
                continue
            plat = clean_md_cell(canonicalize_platform(mk.get("platform") or "Mock"), 40)
            exam = clean_md_cell(mk.get("exam") or "SBI PO", 40)
            score = clean_md_cell(mk.get("score") or "-", 30)
            pct = clean_md_cell(mk.get("percentile") or "-", 20)
            weak = clean_md_cell(mk.get("weakest_area") or "-", 80)
            g_key = (d_str, plat.lower(), exam.lower(), score.lower())
            if g_key in seen_global_mocks:
                continue
            seen_global_mocks.add(g_key)
            all_mocks.append({
                "date": d_str,
                "platform": plat,
                "exam": exam,
                "score": score,
                "percentile": pct,
                "weakest_area": weak,
                "source": rel,
            })

    sem_graph = _load_semantic_interference_graph()

    def _tasa_priority(cnt: int, age_days: int, hc: int) -> float:
        decay = 1.0 + min(max(age_days, 0), 30) / 14.0
        return round(cnt * decay * (1.35 if hc > 0 else 1.0), 1)

    def _scaffold_tier(cnt: int, hc: int, accuracy_pct: float | None = None) -> str:
        if accuracy_pct is not None:
            if accuracy_pct < 50.0:
                return "Worked + Faded Step"
            if accuracy_pct <= 80.0:
                return "Mains Trap + Hint Cue"
            return "Prelims Cold Sprint"
        if cnt >= 3 or hc >= 2:
            return "Worked + Faded Step"
        if cnt == 2 or hc == 1:
            return "Mains Trap + Hint Cue"
        return "Prelims Cold Sprint"

    topic_correct_counts: Counter = Counter()
    topic_attempt_totals: Counter = Counter()
    last_correct_dates: dict[tuple[str, str], str] = {}
    for rec in chats_map.values():
        d_str = str(rec.get("date", "") or "")
        for att in (rec.get("attempts") or rec.get("topic_stats") or []):
            if not isinstance(att, dict):
                continue
            a_subj, a_topic = canonicalize_subject_and_topic(
                att.get("subject") or rec.get("subject") or "General",
                att.get("topic") or "General",
            )
            correct_n = int(att.get("correct") or 0)
            total_n = int(att.get("total") or (correct_n + int(att.get("wrong") or 0)))
            if total_n > 0:
                topic_correct_counts[(a_subj, a_topic)] += max(0, correct_n)
                topic_attempt_totals[(a_subj, a_topic)] += total_n
            lc = str(att.get("last_correct_date") or att.get("lastCorrectDate") or (d_str if correct_n > 0 else "")).strip()
            if lc and lc > last_correct_dates.get((a_subj, a_topic), ""):
                last_correct_dates[(a_subj, a_topic)] = lc

    due_today = []
    ranked_topics = []
    for (subj, topic), info in latest_topic_action.items():
        ref_date = last_correct_dates.get((subj, topic)) or info["date"]
        if not ref_date:
            continue
        try:
            d_obj = datetime.strptime(ref_date, "%Y-%m-%d").date()
            age = (today - d_obj).days
        except ValueError:
            continue
        cnt = topic_counts[(subj, topic)]
        hc = high_conf_counts[(subj, topic)]
        tot_att = topic_attempt_totals.get((subj, topic), 0)
        acc_pct = (topic_correct_counts.get((subj, topic), 0) / tot_att * 100.0) if tot_att > 0 else None
        prio = _tasa_priority(cnt, age, hc)
        tier = _scaffold_tier(cnt, hc, acc_pct)
        ranked_topics.append((prio, subj, topic, tier, cnt, hc))
        if _spaced_revision_bucket(age, cnt):
            pair = _pick_confusable_neighbor(subj, topic, sem_graph)
            due_today.append((prio, cnt, age, subj, topic, info["action"], hc, tier, pair))
    due_today.sort(key=lambda x: (x[0], 1 if x[6] > 0 else 0, x[1]), reverse=True)
    ranked_topics.sort(key=lambda x: (x[0], x[4], x[5]), reverse=True)

    radar = [
        "# Weak Areas & Mistake Radar",
        "",
        f"> Auto-generated on `{today.isoformat()}` | Tracked Mistakes: **{len(all_mistakes)}**",
    ]
    if ranked_topics:
        top2 = " | ".join(
            f"{subj} → {topic} [Score: {prio} · {tier}]"
            for prio, subj, topic, tier, _c, _h in ranked_topics[:2]
        )
        radar.append(f"> Top 2 Focus (TutorLLM Priority): {top2}")
    radar.extend([
        "",
        "## 🔥 Due Today for Spaced Revision",
    ])
    if due_today:
        for prio, cnt, age, subj, topic, act, hc, tier, pair in due_today[:8]:
            act_disp = act or "Review recent mistakes & solve 5 timed sets"
            hc_badge = f" · ⚡ {hc} High-Conf" if hc else ""
            pair_badge = f" | Pair: {pair}" if pair else ""
            radar.append(
                f"- **{subj} → {topic}** ({cnt}x, {age}d ago{hc_badge}) "
                f"[Score: {prio} · {tier}] — Drill: {act_disp}{pair_badge}"
            )
    else:
        radar.append("- No interval drills due today; focus on top recurring weak topics below.")

    radar.extend(["", "## Top Recurring Weak Topics"])
    if ranked_topics:
        for prio, subj, topic, tier, cnt, hc in ranked_topics[:15]:
            hc_badge = f", {hc} High-Conf" if hc else ""
            pair = _pick_confusable_neighbor(subj, topic, sem_graph)
            pair_badge = f" | Pair: {pair}" if pair else ""
            radar.append(f"- **{subj} → {topic}** ({cnt}x{hc_badge}) [Score: {prio} · {tier}]{pair_badge}")
    elif topic_counts:
        sorted_topics = sorted(
            topic_counts.items(),
            key=lambda kv: (1 if high_conf_counts[kv[0]] > 0 else 0, high_conf_counts[kv[0]], kv[1]),
            reverse=True,
        )[:15]
        for (subj, topic), cnt in sorted_topics:
            hc = high_conf_counts[(subj, topic)]
            hc_badge = f", {hc} High-Conf" if hc else ""
            tier = _scaffold_tier(cnt, hc)
            pair = _pick_confusable_neighbor(subj, topic, sem_graph)
            pair_badge = f" | Pair: {pair}" if pair else ""
            radar.append(f"- **{subj} → {topic}** ({cnt}x{hc_badge}) · {tier}{pair_badge}")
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
            lbl = f" ({clean_md_cell(stype, 40)})" if stype else ""
            radar.append(f"- `{d_s}` **[{sub_s}]{lbl}** {md_code(hab, 90)} → **{clean_md_cell(trg, 120)}**")

    def _conf_rank(c: str) -> int:
        return 2 if c == "High" else (1 if c == "Med" else 0)

    radar.extend(["", "## Recent Mistake Log & Action Drills"])
    for e in sorted(all_mistakes, key=lambda x: (_conf_rank(x.get("conf", "")), x["date"]), reverse=True)[:30]:
        conf_suffix = f" · Conf: {e['conf']}" if e.get("conf") else ""
        radar.append(
            f"- `{e['date']}` **{e['subject']} / {e['topic']}** "
            f"[{e['platform']} · {e['error']}{conf_suffix}]: {e['action']}"
        )
    atomic_write_text(CORE_DIR / "Weak Areas & Mistake Radar.md", "\n".join(radar) + "\n")

    sb = [
        f"# Mock Scoreboard ({DEFAULT_EXAM.upper().replace('-', ' ')})",
        "",
        f"> Updated `{today.isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
        "",
        "| Date | Platform | Exam | Score | Percentile | Weakest Area |",
        "|---|---|---|---|---|---|",
    ]
    if all_mocks:
        for mk in sorted(all_mocks, key=lambda x: x["date"], reverse=True)[:40]:
            sb.append(
                f"| {mk['date'] or '-'} | {mk['platform']} | {mk['exam']} | "
                f"{mk['score']} | {mk['percentile']} | {mk['weakest_area']} |"
            )
    else:
        sb.append("| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |")
    atomic_write_text(CORE_DIR / "Mock Scoreboard.md", "\n".join(sb) + "\n")

    days_prelims = (PRELIMS_TARGET - today).days
    days_mains = (MAINS_TARGET - today).days
    if days_prelims > 180:
        phase = "Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI"
    elif days_prelims > 60:
        phase = "Phase 2: Speed Drills & Sectional Mocks"
    elif days_prelims > 0:
        phase = "Phase 3: Full-Length Prelims Sprint & Mistake Pruning"
    elif days_mains > 0:
        phase = "Phase 4: Mains Intensive, Descriptive & GA Sprint"
    else:
        phase = "Post-Exam Review & Interview Prep"

    tl = [
        f"# {DEFAULT_EXAM.upper().replace('-', ' ')} Preparation Timeline",
        "",
        f"- **Current Date ({LOCAL_TZ_NAME}):** {today.isoformat()}",
        f"- **Active Exams:** {', '.join(sorted(exams_seen)) or DEFAULT_EXAM}",
        f"- **Days to Prelims ({PRELIMS_TARGET.isoformat()}):** **{days_prelims} days**",
        f"- **Days to Mains ({MAINS_TARGET.isoformat()}):** **{days_mains} days**",
        f"- **Active Phase:** {phase}",
        f"- **Total Study Distilled Chats:** {len(chats_map)}",
        "",
        "## Weekly Focus Priorities",
        "- Clear `Due Today for Spaced Revision` drills before starting new mock tests.",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
    ]
    atomic_write_text(CORE_DIR / "Preparation Timeline.md", "\n".join(tl) + "\n")


def migrate_legacy_entry(prev: dict | None, item: dict, segments: list[dict]) -> dict[str, dict]:
    cached_by_sha: dict[str, dict] = {}
    if not prev:
        return cached_by_sha
    if isinstance(prev.get("segments"), list):
        for s in prev["segments"]:
            if isinstance(s, dict) and s.get("sha1"):
                cached_by_sha[s["sha1"]] = s
    elif len(segments) == 1 and prev.get("sha1") in {segments[0]["sha1"], item["sha1"]}:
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


def _mistake_fingerprint(m: dict) -> tuple[str, str, str, str]:
    return (
        str(m.get("subject", "")).strip().lower(),
        str(m.get("topic", "")).strip().lower(),
        str(m.get("error", "")).strip().lower(),
        " ".join(str(m.get("action", "")).lower().split())[:60],
    )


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

    # Seed explicit [TRACK] tags first so verbatim action text takes precedence over LLM paraphrase
    explicit_tracks = parse_explicit_tracks(item["clean_body"])
    explicit_words_by_ste: dict[tuple[str, str, str], list[set[str]]] = defaultdict(list)
    for ex in explicit_tracks:
        ste_k = (ex["subject"].lower(), ex["topic"].lower(), ex["error"].lower())
        explicit_words_by_ste[ste_k].append(set(re.findall(r"[a-z0-9]+", ex["action"].lower())))
        mk_key = _mistake_fingerprint(ex)
        if mk_key not in seen_m:
            seen_m.add(mk_key)
            mistakes.append(ex)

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
            if not isinstance(m, dict):
                continue
            ste_key = (
                str(m.get("subject", "")).strip().lower(),
                str(m.get("topic", "")).strip().lower(),
                str(m.get("error", "")).strip().lower(),
            )
            mk_key = _mistake_fingerprint(m)
            if mk_key in seen_m:
                continue
            if ste_key in explicit_words_by_ste:
                act_words = set(re.findall(r"[a-z0-9]+", str(m.get("action", "")).lower()))
                if any(
                    not ew or not act_words or (len(ew & act_words) / max(1, min(len(ew), len(act_words)))) >= 0.5
                    for ew in explicit_words_by_ste[ste_key]
                ):
                    continue
            seen_m.add(mk_key)
            mistakes.append(m)
        for mk in s.get("mocks", []):
            if not isinstance(mk, dict):
                continue
            m_key = (
                canonicalize_platform(str(mk.get("platform", ""))).lower(),
                str(mk.get("exam", "")).strip().lower(),
                str(mk.get("score", "")).strip().lower(),
            )
            if m_key not in seen_mk:
                seen_mk.add(m_key)
                mocks.append(mk)

    if len(seg_records) == 1:
        summary = seg_records[0].get("summary", "")
    else:
        latest_summaries = [s.get("summary", "").strip() for s in seg_records[-2:] if s.get("summary")]
        summary = f"({len(seg_records)} segments) " + " ".join(latest_summaries)
        summary = summary[:650].strip()

    if item["has_topic_folder"]:
        t_slug, t_label = item["topic_slug"], item["topic_label"]
    elif llm_topics and item["topic_slug"] in GENERIC_TOPIC_SLUGS:
        t_label = llm_topics.most_common(1)[0][0]
        t_slug = sanitize_slug(t_label)[:40]
    elif item.get("decision_topic") and item["topic_slug"] in GENERIC_TOPIC_SLUGS:
        t_label = str(item["decision_topic"])
        t_slug = sanitize_slug(t_label)[:40]
    else:
        t_slug, t_label = item["topic_slug"], item["topic_label"]

    non_ext_counts = Counter({m: c for m, c in models_used.items() if m != "extractive"})
    if not non_ext_counts:
        overall_model = "extractive"
    elif models_used.get("extractive", 0) > 0:
        overall_model = f"{non_ext_counts.most_common(1)[0][0]}+partial"
    else:
        overall_model = non_ext_counts.most_common(1)[0][0]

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
        if not isinstance(m, dict):
            continue
        subj, topic = canonicalize_subject_and_topic(
            str(m.get("subject") or u["subject"]),
            str(m.get("topic") or "General"),
        )
        err = " ".join(str(m.get("error") or "Review").split()) or "Review"
        act = " ".join(str(m.get("action") or "").split())
        key = (subj.lower(), topic.lower(), err.lower(), act.lower()[:60])
        if key not in seen_k:
            seen_k.add(key)
            rec_m = {
                "subject": subj,
                "topic": topic,
                "platform": canonicalize_platform(str(m.get("platform") or "Self")),
                "error": err,
                "action": act,
            }
            conf = _normalize_confidence(str(m.get("conf") or m.get("confidence") or ""))
            if conf:
                rec_m["conf"] = conf
            norm_mistakes.append(rec_m)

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

    norm_mocks = []
    for mk in (r.get("mocks") or []):
        if not isinstance(mk, dict):
            continue
        norm_mocks.append({
            "platform": canonicalize_platform(str(mk.get("platform") or "Mock")),
            "exam": " ".join(str(mk.get("exam") or "SBI PO").split()) or "SBI PO",
            "score": " ".join(str(mk.get("score") or "-").split()) or "-",
            "percentile": " ".join(str(mk.get("percentile") or "-").split()) or "-",
            "weakest_area": " ".join(str(mk.get("weakest_area") or "-").split()) or "-",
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
        "mocks": norm_mocks,
        "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _match_pack_results(pack: list[dict], llm_results: list[dict] | None) -> dict[str, dict]:
    if not llm_results:
        return {}
    by_exact: dict[str, dict] = {}
    by_norm: dict[str, dict] = {}
    for r in llm_results:
        if not isinstance(r, dict):
            continue
        uid = str(r.get("unit_id", "")).strip()
        if uid:
            by_exact[uid] = r
            by_norm[urllib.parse.unquote(uid).strip().lower()] = r

    matched: dict[str, dict] = {}
    for u in pack:
        uid = u["unit_id"]
        hit = by_exact.get(uid) or by_norm.get(uid.lower())
        if hit:
            matched[uid] = hit
    return matched


def _unlink_repo_path(path_str: str | None) -> None:
    if not path_str:
        return
    p = Path(path_str)
    if not p.is_absolute():
        p = ROOT_DIR / p
    if p.exists():
        p.unlink()


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    JOURNAL_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    api_key = GeminiKeyRing.from_env()
    model_specs = parse_model_specs()
    primary_model, primary_lvl = model_specs[0]

    quota_state = load_quota_state()
    api_key.sync_quota_state(quota_state)
    if len(api_key) > 1:
        print(f"distill.py: loaded {len(api_key)} Gemini API key(s) for automatic fallback.")
    chats_map, migrated_legacy = load_sharded_journals()
    discovered = discover_chat_files(prev_chats=chats_map)
    discovered_paths = {d["rel_path"] for d in discovered}

    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_rec = chats_map[old_rel]
            for p_str in [old_rec.get("distilled_path")] + list(old_rec.get("part_paths") or []):
                _unlink_repo_path(p_str)
            del chats_map[old_rel]

    normal_pending = []
    upgrade_pending = []
    used_distilled_targets: set[str] = set()
    chat_segments_plan: dict[str, tuple[dict, list[dict], dict[str, dict], bool, Path]] = {}

    disabled_models: set[str] = set()
    decision_gated_skips = 0

    for item in discovered:
        rel = item["rel_path"]
        prev = chats_map.get(rel)
        segments, _ = split_chat_into_segments(rel, item["clean_body"])

        if api_key and not prev and DISTILL_DECISIONS_GATE and segments:
            gate = evaluate_chat_gate_decision(item, api_key, disabled_models, quota_state)
            if gate.get("skip_reason"):
                decision_gated_skips += 1
                print(f"[INFO] Decision-1 gate skipped {rel} ({gate['skip_reason']})")
                continue
            if gate.get("canonical_topic"):
                item["decision_topic"] = gate["canonical_topic"]
                if not item["has_topic_folder"] and item["topic_slug"] in GENERIC_TOPIC_SLUGS:
                    item["topic_label"] = gate["canonical_topic"]
                    item["topic_slug"] = sanitize_slug(gate["canonical_topic"])[:40]

        cached_by_sha = migrate_legacy_entry(prev, item, segments)

        target_path = compute_distilled_base_path(item, used_targets=used_distilled_targets)
        expected_main = target_path.relative_to(ROOT_DIR).as_posix()

        main_missing = not target_path.exists()
        parts_missing = any(
            not (Path(pp) if Path(pp).is_absolute() else ROOT_DIR / pp).exists()
            for pp in ((prev or {}).get("part_paths") or [])
            if pp
        )
        need_any_write = (
            main_missing
            or parts_missing
            or migrated_legacy
            or (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_main)
            or (prev.get("subject") != item["subject"])
            or (prev.get("exam") != item["exam"])
            or (prev.get("title") != item["title"])
            or (prev.get("date") != item["date"])
        )

        chat_segments_plan[rel] = (item, segments, cached_by_sha, need_any_write, target_path)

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
                "context_hint": seg.get("context_hint", ""),
                "sha1": seg["sha1"],
                "had_cached": hit is not None,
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

        by_unit_id = _match_pack_results(pack, llm_results)

        for u in pack:
            r = by_unit_id.get(u["unit_id"])
            if r:
                new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = parse_llm_seg_record(u, r, used_model)
                units_processed += 1
            elif not u["had_cached"]:
                # Only persist a fresh extractive record for brand-new segments; preserve existing cached extractive segments untouched
                new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = make_extractive_seg_record(u)
                units_processed += 1

    # Gentle lossless backfill of weak/flash-lite segments ONLY when no new segments are pending
    primary_used_today = int(quota_state.get("counts", {}).get(primary_model, 0))
    if (
        not normal_packs
        and upgrade_pending
        and api_key
        and DISTILL_UPGRADE_CALLS > 0
        and api_calls < MAX_CALLS_PER_RUN
        and primary_model not in disabled_models
        and not quota_state.get("exhausted", {}).get(primary_model)
        and primary_used_today < UPGRADE_QUOTA_CAP
    ):
        upgrade_pending.sort(key=lambda x: (x[0], x[1]), reverse=True)
        upgrade_packs = build_packs([x[2] for x in upgrade_pending])[:DISTILL_UPGRADE_CALLS]
        for up_pack in upgrade_packs:
            cur_primary_used = int(quota_state.get("counts", {}).get(primary_model, 0))
            if api_calls >= MAX_CALLS_PER_RUN or cur_primary_used >= UPGRADE_QUOTA_CAP:
                break
            if primary_model in disabled_models or quota_state.get("exhausted", {}).get(primary_model):
                break
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                up_pack, [(primary_model, primary_lvl)], api_key, disabled_models, rpm_limited_counts, quota_state
            )
            api_calls += 1
            if not llm_results or used_model == "extractive":
                break
            by_unit_id = _match_pack_results(up_pack, llm_results)
            for u in up_pack:
                r = by_unit_id.get(u["unit_id"])
                if r:
                    new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = parse_llm_seg_record(u, r, used_model)
                    units_processed += 1

    chats_written = 0
    for rel, (item, segments, cached_by_sha, need_any_write, target_path) in chat_segments_plan.items():
        updated_map = new_seg_results.get(rel, {})
        if not updated_map and not need_any_write:
            continue

        merged_segs = []
        for seg in segments:
            s_rec = updated_map.get(seg["sha1"]) or cached_by_sha.get(seg["sha1"])
            if not s_rec:
                s_rec = make_extractive_seg_record(
                    {
                        "unit_id": seg["unit_id"],
                        "seg_idx": seg["idx"],
                        "turn_range": seg["turn_range"],
                        "turn_start": seg["turn_start"],
                        "turn_end": seg["turn_end"],
                        "char_start": seg["char_start"],
                        "char_end": seg["char_end"],
                        "sha1": seg["sha1"],
                        "text": seg["text"],
                    },
                    title=item["title"],
                    topic_label=item["topic_label"],
                )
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
        main_path, part_paths = write_distilled_cards(item, chat_rec, old_parts, target_path)
        if old_dist_path and old_dist_path != main_path:
            _unlink_repo_path(old_dist_path)

        chat_rec["distilled_path"] = main_path
        chat_rec["part_paths"] = part_paths
        chats_map[rel] = chat_rec
        chats_written += 1

    # Prune empty directories AFTER all stale cards/parts have been unlinked
    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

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
