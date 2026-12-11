import base64
import hashlib
import json
import math
import os
import re
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from kb_parse import (
    extract_toc_chapters,
    match_known_chapter as _kb_match_known_chapter,
    strip_md_noise,
)
from gemini_keys import (
    GeminiKeyRing,
    build_generate_content_urls,
    is_auth_or_key_error,
    is_model_overload_error,
    is_vertex_express_key,
)

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

try:
    import numpy as np
except ImportError:
    np = None

try:
    from scipy import sparse as sp_sparse
except ImportError:
    sp_sparse = None


def sanitize_slug(name: str, default: str = "miscellaneous") -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or default


SUBJECT_ALIASES = {
    "distilled": "distilled",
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
    "kb": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}


def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)


CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
DISTILLED_KB_DIR = DISTILLED_DIR / "kb"
KB_DIR = Path("kb")
CORE_DIR = Path("core")
TRACKER_DIR = Path("tracker")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
EMBED_SHARDS_DIR = TRACKER_DIR / "embeddings"
LEGACY_EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
SYNTHESIS_PATH = CORE_DIR / "Semantic Synthesis.md"
SKIP_CORE_FILES = {"Semantic Synthesis.md", "Daily Practice Brief.md", "Daily Rapid-Fire Deck.json"}

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = (
    f"https://raw.githubusercontent.com/"
    f"{urllib.parse.quote(REPO, safe='/')}/{urllib.parse.quote(BRANCH, safe='/')}"
)
DEFAULT_EXAM = sanitize_slug(os.environ.get("KB_DEFAULT_EXAM", "sbi-po"), default="sbi-po")

EXCLUDED_SUBJECTS = {
    canonical_subject(s)
    for s in os.environ.get("SEMANTIC_EXCLUDE_SUBJECTS", "miscellaneous").split(",")
    if re.search(r"[a-zA-Z0-9]", s)
}

EMBED_MODEL = "gemini-embedding-2"
EMBED_DIMS = 768  # MRL full stored dim; build-kb.py slices [:256] + int8 for 4G browser shards
MRL_DIM_256 = 256
MUVERA_SEED = 0x9E3779B9
MUVERA_REPS = 8
MUVERA_KSIM = 4
MUVERA_PROJ = 8
MUVERA_FDE_DIM = MUVERA_REPS * (1 << MUVERA_KSIM) * MUVERA_PROJ  # 1024

EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
EMBED_RPM_LIMIT = max(1, int(os.environ.get("EMBED_RPM_LIMIT", "90")))
EMBED_TPM_LIMIT = max(1000, int(os.environ.get("EMBED_TPM_LIMIT", "27000")))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "40"))
MAX_EMBED_TEXT_CHARS = 2200
MAX_KB_CHAPTER_VECTORS = int(os.environ.get("MAX_KB_CHAPTER_VECTORS", "600"))
MAX_KB_PER_CHAPTER_VECTORS = int(os.environ.get("MAX_KB_PER_CHAPTER_VECTORS", "48"))
COMPENDIUM_MIN_CHARS = 40_000
STRUCTURED_COMPENDIUM_MIN_CHARS = 12_000
MAX_SYNTHESIS_CHARS = 24_000
DUPLICATE_THRESHOLD = 0.90

FINAL_FILTER_MODEL = (
    os.environ.get("SEMANTIC_FINAL_FILTER_MODEL", "gemini-3.5-flash-lite").strip()
    or "gemini-3.5-flash-lite"
)
FINAL_FILTER_LEVEL = os.environ.get("SEMANTIC_FINAL_FILTER_LEVEL", "HIGH").strip().upper() or "HIGH"
GREY_NEIGHBOR_LOW = 0.46
GREY_NEIGHBOR_HIGH = 0.66
GREY_DUP_LOW = 0.82
GREY_DUP_HIGH = 0.92
MAX_FINAL_FILTER_PAIRS = max(0, int(os.environ.get("MAX_FINAL_FILTER_PAIRS", "24")))

SYNTH_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "HIGH"),
    ("gemini-3.6-flash", "HIGH"),
]

MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
}

SYNTH_LEVEL_ORDER = ["MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH"]

BM25F_SYNONYMS = {
    "rbi": ("reserve", "bank", "monetary", "mpc"),
    "di": ("data", "interpretation", "chart", "table", "graph"),
    "si": ("simple", "interest"),
    "ci": ("compound", "interest"),
    "tsd": ("time", "speed", "distance", "train", "boat"),
    "nbfc": ("non", "banking", "co-lending", "finance"),
    "rc": ("reading", "comprehension", "passage"),
    "ga": ("general", "awareness", "banking", "current"),
    "ge": ("group", "exercise", "discussion"),
    "pct": ("percentage", "percent"),
    "percent": ("percentage", "pct"),
    "p&l": ("profit", "loss", "discount", "markup"),
    "pnl": ("profit", "loss", "discount", "markup"),
    "slr": ("statutory", "liquidity", "ratio"),
    "crr": ("cash", "reserve", "ratio"),
    "msf": ("marginal", "standing", "facility"),
    "sdf": ("standing", "deposit", "facility"),
    "mpc": ("monetary", "policy", "committee"),
    "psl": ("priority", "sector", "lending"),
    "crar": ("capital", "adequacy", "risk"),
    "lrs": ("liberalised", "remittance", "scheme"),
    "cbdc": ("digital", "rupee", "wholesale", "retail"),
}

STOPWORDS = {
    "this", "that", "with", "from", "have", "what", "when", "where", "which",
    "your", "will", "into", "about", "there", "these", "those", "their", "then",
    "than", "some", "such", "also", "only", "more", "most", "very", "just",
    "like", "been", "were", "they", "them", "here", "each", "file", "part",
    "chat", "distilled", "summary", "takeaways", "model", "user", "using",
    # Common 2-char English/Markdown noise (domain codes like si/ci/di/rc/po/ga/gk preserved)
    "am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is",
    "it", "me", "my", "no", "of", "ok", "on", "or", "so", "to", "up", "us",
    "vs", "we",
    # Common 3-char English stopwords (domain codes like rbi/gdp/emi/lcm/hcf preserved)
    "all", "and", "any", "are", "but", "can", "did", "for", "had", "has",
    "her", "his", "how", "its", "not", "our", "out", "she", "the", "was",
    "who", "why", "you",
}

KNOWN_STUDY_SUBJECTS = {"maths", "reasoning", "english", "general-awareness"}
SUBJECT_PREFIX_ALIASES = sorted(
    [(alias, canon) for alias, canon in SUBJECT_ALIASES.items()],
    key=lambda kv: len(kv[0]),
    reverse=True,
)


def atomic_write_text(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    try:
        tmp_path.write_text(text, encoding="utf-8")
        os.replace(tmp_path, p)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception:
            pass
        raise


def _us_pacific_offset(utc_dt: datetime) -> timezone:
    """Compute US Pacific UTC offset (PST -8 / PDT -7) without zoneinfo."""
    year = utc_dt.year
    # 2nd Sunday in March at 02:00 PST (10:00 UTC)
    mar1 = datetime(year, 3, 1, tzinfo=timezone.utc)
    mar_sun1 = 1 + (6 - mar1.weekday()) % 7
    dst_start_utc = datetime(year, 3, mar_sun1 + 7, 10, 0, tzinfo=timezone.utc)
    # 1st Sunday in November at 02:00 PDT (09:00 UTC)
    nov1 = datetime(year, 11, 1, tzinfo=timezone.utc)
    nov_sun1 = 1 + (6 - nov1.weekday()) % 7
    dst_end_utc = datetime(year, 11, nov_sun1, 9, 0, tzinfo=timezone.utc)
    if dst_start_utc <= utc_dt < dst_end_utc:
        return timezone(timedelta(hours=-7))
    return timezone(timedelta(hours=-8))


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception:
            pass
    now_utc = datetime.now(timezone.utc)
    return now_utc.astimezone(_us_pacific_offset(now_utc)).date().isoformat()


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception as e:
            print(f"[WARN] Failed to load JSON from {p}: {e}")
    return default


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    data = load_json_safe(QUOTA_PATH, {})
    if isinstance(data, dict) and data.get("pacific_date") == p_day:
        data.setdefault("counts", {})
        data.setdefault("exhausted", {})
        return data
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}}


def save_quota_state(qstate: dict) -> None:
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_text(QUOTA_PATH, json.dumps(qstate, indent=2, ensure_ascii=False))


def record_quota_hit(qstate: dict, model: str, exhausted: bool = False, count: int = 1) -> None:
    counts = qstate.setdefault("counts", {})
    counts[model] = int(counts.get(model, 0)) + max(0, int(count))
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def is_daily_quota_error(full_err_txt: str) -> bool:
    low = full_err_txt.lower()
    if any(
        tok in low
        for tok in (
            "perday",
            "per_day",
            "requestsperday",
            "generaterequestsperday",
            "free_tier_requests",
            "rpd",
        )
    ):
        return True
    return bool(re.search(r"\bdaily\s+(?:limit|quota|cap)\b", low))


def _nearest_allowed_level(lvl: str, allowed: set[str]) -> str:
    if lvl in allowed:
        return lvl
    if lvl not in SYNTH_LEVEL_ORDER:
        return "HIGH" if "HIGH" in allowed else ("MEDIUM" if "MEDIUM" in allowed else sorted(allowed)[0])
    target_idx = SYNTH_LEVEL_ORDER.index(lvl)
    candidates = sorted(
        allowed,
        key=lambda a: (abs(SYNTH_LEVEL_ORDER.index(a) - target_idx), SYNTH_LEVEL_ORDER.index(a))
        if a in SYNTH_LEVEL_ORDER
        else (99, 0),
    )
    return candidates[0] if candidates else lvl


def parse_synth_specs() -> list[tuple[str, str]]:
    raw = os.environ.get("GEMINI_SYNTH_MODELS", "").strip()
    if not raw:
        return list(SYNTH_SPECS_DEFAULT)
    out: list[tuple[str, str]] = []
    for tok in raw.split(","):
        tok = tok.strip()
        if not tok:
            continue
        if ":" in tok:
            m, lvl = tok.split(":", 1)
            m, lvl = m.strip(), lvl.strip().upper()
        else:
            m = tok
            lvl = dict(SYNTH_SPECS_DEFAULT).get(m, "HIGH")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = _nearest_allowed_level(lvl, allowed)
        out.append((m, lvl))
    return out or list(SYNTH_SPECS_DEFAULT)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def parse_topic_mastery_path(p: Path) -> tuple[str, str, str]:
    """Parse core/topic-mastery/<exam>/<subj>/<topic>.md (with fallback for 2-part & flat paths)."""
    rel = p.relative_to(CORE_DIR / "topic-mastery").parts
    if len(rel) >= 3:
        return sanitize_slug(rel[0], default=DEFAULT_EXAM), canonical_subject(rel[1]), sanitize_slug(Path(rel[-1]).stem)
    if len(rel) == 2:
        cand_subj = canonical_subject(rel[0])
        topic_slug = sanitize_slug(Path(rel[1]).stem)
        if cand_subj in KNOWN_STUDY_SUBJECTS:
            return DEFAULT_EXAM, cand_subj, topic_slug
        return sanitize_slug(rel[0], default=DEFAULT_EXAM), "core", topic_slug
    stem = p.stem.lower()
    for alias, canon in SUBJECT_PREFIX_ALIASES:
        prefix = f"{alias}-"
        if stem.startswith(prefix) and canon != "miscellaneous":
            return DEFAULT_EXAM, canon, sanitize_slug(stem[len(prefix) :])
    return DEFAULT_EXAM, "core", sanitize_slug(stem)


def infer_path_exam_subject(rel: str, root_name: str) -> tuple[str, str]:
    clean_rel = str(rel or "").lstrip("./")
    parts = Path(clean_rel).parts
    if len(parts) >= 4 and parts[0] == root_name and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(parts[2], default=DEFAULT_EXAM)
        subj = (
            canonical_subject(parts[3])
            if len(parts) >= 5
            else ("general-awareness" if root_name == "kb" else "miscellaneous")
        )
        return exam, subj
    if len(parts) >= 3 and parts[0] == root_name:
        return DEFAULT_EXAM, canonical_subject(parts[1])
    return DEFAULT_EXAM, ("general-awareness" if root_name == "kb" else "miscellaneous")


def encode_f16_b64(vec: list[float]) -> str:
    clean = [float(v) if math.isfinite(float(v)) else 0.0 for v in vec]
    norm = math.sqrt(sum(v * v for v in clean))
    if not math.isfinite(norm) or norm <= 0.0:
        norm = 1.0
    unit = [max(-65500.0, min(65500.0, v / norm)) for v in clean]
    raw = struct.pack(f"<{len(unit)}e", *unit)
    return base64.b64encode(raw).decode("ascii")


def decode_f16_b64(b64: str) -> list[float]:
    raw = base64.b64decode(b64.encode("ascii"))
    n = len(raw) // 2
    return list(struct.unpack(f"<{n}e", raw))


def decode_f16_b64_np(b64: str):
    raw = base64.b64decode(b64.encode("ascii"))
    return np.frombuffer(raw, dtype="<f2").copy()


def cosine_dense_py(a, b) -> float:
    if a is None or b is None or len(a) == 0 or len(a) != len(b):
        return 0.0
    dot = sum(float(x) * float(y) for x, y in zip(a, b))
    na = math.sqrt(sum(float(x) * float(x) for x in a))
    nb = math.sqrt(sum(float(y) * float(y) for y in b))
    return dot / (na * nb) if (na > 0 and nb > 0) else 0.0


def normalize_comma_nums(text: str) -> str:
    return re.sub(r"\b\d{1,3}(?:,\d{2})*,\d{3}\b", lambda m: m.group(0).replace(",", ""), str(text or ""))


def tokenize(text: str) -> list[str]:
    clean = normalize_comma_nums(text).lower()
    tokens = re.findall(r"[a-z0-9]+(?:[_.\-%:/][a-z0-9]+)*%?", clean)
    return [t for t in tokens if (len(t) >= 2 or any(ch.isdigit() for ch in t)) and t not in STOPWORDS]


def extract_seg_cognitive_tags(seg: dict) -> dict:
    """Summarize Question Archetypes and cognitive outcomes (Clean/Slow/Wrong) from a segment."""
    clean_cnt = 0
    slow_cnt = 0
    wrong_cnt = 0
    archetypes: list[str] = []
    seen_arch: set[str] = set()

    def _push_arch(raw_name: str) -> None:
        name = re.sub(r"\s*[\[(](?:clean|slow|struggled|wrong|bottleneck|crushed|speed_drill)[^\]\)]*[\])]\s*$", "", str(raw_name or ""), flags=re.I).strip()
        if not name:
            return
        low = name.lower()
        if low not in seen_arch:
            seen_arch.add(low)
            archetypes.append(name)

    for st in (seg.get("solved_subtypes") or []):
        s_txt = str(st or "").strip()
        if not s_txt:
            continue
        _push_arch(s_txt)
        low = s_txt.lower()
        if "(struggled)" in low or "(wrong)" in low or "wrong" in low:
            wrong_cnt += 1
        elif "(slow)" in low or "slow" in low:
            slow_cnt += 1
        elif "(clean)" in low or "clean" in low:
            clean_cnt += 1

    for ts in (seg.get("thought_shifts") or []):
        if isinstance(ts, dict):
            _push_arch(ts.get("subtype", ""))

    mistakes = seg.get("mistakes") or []
    wrong_cnt += len(mistakes)

    if wrong_cnt > 0:
        outcome_label = "BOTTLENECK"
    elif slow_cnt > 0:
        outcome_label = "SPEED_DRILL"
    elif clean_cnt > 0:
        outcome_label = "CRUSHED"
    else:
        outcome_label = ""

    return {
        "clean": clean_cnt,
        "slow": slow_cnt,
        "wrong": wrong_cnt,
        "outcome_label": outcome_label,
        "archetypes": archetypes[:8],
    }


def build_muvera_projections_256() -> tuple[list[list[list[float]]], list[list[float]], list[list[int]]]:
    """Deterministic bit-identical MUVERA PRNG tables shared with build-kb.py and web/lib/search-core.mjs."""
    state = MUVERA_SEED & 0xFFFFFFFF

    def next_u32() -> int:
        nonlocal state
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        return state & 0xFFFFFFFF

    h_mats: list[list[list[float]]] = []
    s_vecs: list[list[float]] = []
    p_maps: list[list[int]] = []
    mask = MUVERA_PROJ - 1
    use_mask = (MUVERA_PROJ & mask) == 0
    for _ in range(MUVERA_REPS):
        h_rep = [[1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM_256)] for _ in range(MUVERA_KSIM)]
        h_mats.append(h_rep)
        s_vecs.append([1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM_256)])
        p_maps.append([(next_u32() & mask) if use_mask else (next_u32() % MUVERA_PROJ) for _ in range(MRL_DIM_256)])
    return h_mats, s_vecs, p_maps


def slice_mrl256_unit(vec: list[float]) -> list[float]:
    v256 = [float(x) if math.isfinite(float(x)) else 0.0 for x in vec[:MRL_DIM_256]]
    if len(v256) < MRL_DIM_256:
        v256.extend([0.0] * (MRL_DIM_256 - len(v256)))
    norm = math.sqrt(sum(x * x for x in v256)) or 1.0
    return [x / norm for x in v256]


def compute_muvera_fde_256(vecs_256: list[list[float]], proj_tables=None) -> list[float]:
    """Encode a bag of 256-dim vectors into a unit-norm 1024-dim MUVERA FDE vector."""
    if not vecs_256:
        return []
    if proj_tables is None:
        proj_tables = build_muvera_projections_256()
    h_mats, s_vecs, p_maps = proj_tables
    n_buckets = 1 << MUVERA_KSIM
    fde = [0.0] * MUVERA_FDE_DIM
    inv_sqrt_n = 1.0 / math.sqrt(max(1, len(vecs_256)))

    for r in range(MUVERA_REPS):
        hr = h_mats[r]
        sr = s_vecs[r]
        pr = p_maps[r]
        base = r * n_buckets * MUVERA_PROJ
        counts = [0] * n_buckets
        sums = [[0.0] * MUVERA_PROJ for _ in range(n_buckets)]

        for v in vecs_256:
            b = 0
            for k in range(MUVERA_KSIM):
                if sum(hr[k][j] * v[j] for j in range(MRL_DIM_256)) >= 0.0:
                    b |= 1 << k
            counts[b] += 1
            sb = sums[b]
            for j in range(MRL_DIM_256):
                sb[pr[j]] += sr[j] * v[j]

        norm_sums = [
            [sums[b][p] / math.sqrt(float(counts[b])) for p in range(MUVERA_PROJ)]
            if counts[b] > 0
            else [0.0] * MUVERA_PROJ
            for b in range(n_buckets)
        ]
        non_empty_buckets = [b for b in range(n_buckets) if counts[b] > 0]
        for b in range(n_buckets):
            b_base = base + b * MUVERA_PROJ
            if counts[b] > 0:
                for p in range(MUVERA_PROJ):
                    fde[b_base + p] += norm_sums[b][p] * inv_sqrt_n
            else:
                hd1_nbs = [nb for nb in non_empty_buckets if bin(nb ^ b).count("1") == 1]
                if hd1_nbs:
                    hd_scale = 0.18 / len(hd1_nbs)
                    for p in range(MUVERA_PROJ):
                        fde[b_base + p] += sum(norm_sums[nb][p] for nb in hd1_nbs) * hd_scale * inv_sqrt_n

    nrm = math.sqrt(sum(x * x for x in fde)) or 1.0
    return [x / nrm for x in fde]


def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str] | None:
    hit = _kb_match_known_chapter(line, known_chapters)
    return (hit[0], hit[1]) if hit else None


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= STRUCTURED_COMPENDIUM_MIN_CHARS:
        return False
    if re.search(r"(?m)^##\s+(User|Model)\b", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    has_toc = "table of contents" in head_low or "included topic chapters" in head_low
    q_count = len(re.findall(r"(?m)^(?:[#\s*\-]*)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    is_structured_qa = has_toc or (q_count >= 8 and ans_count >= 5)
    if len(text) > COMPENDIUM_MIN_CHARS:
        return is_structured_qa
    return is_structured_qa


def slice_chapter_body(
    ch_num: int, ch_title: str, body: str, base_char_start: int, max_windows: int = 12
) -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Sub-slice a long chapter into line-aligned overlapping windows so Q6-Q120+
    inside 40KB+ chapters get full semantic vector coverage with exact char spans.
    Returns list of (ch_num, sub_idx, sub_total, ch_title, text, char_start, char_end).
    """
    stripped = body.strip()
    if not stripped:
        return []
    lead_ws = len(body) - len(body.lstrip())
    trail_ws = len(body) - len(body.rstrip())
    clean_start = base_char_start + lead_ws
    clean_end = base_char_start + len(body) - trail_ws

    prefix_base = f"Chapter: {ch_title}\n"
    if len(prefix_base) + len(stripped) <= MAX_EMBED_TEXT_CHARS:
        txt = (prefix_base + stripped)[:MAX_EMBED_TEXT_CHARS]
        return [(ch_num, 1, 1, ch_title, txt, clean_start, clean_end)]

    lines = body.splitlines(keepends=True)
    header_budget = len(f"Chapter: {ch_title} (Part 99/99)\n")
    budget = max(800, MAX_EMBED_TEXT_CHARS - header_budget)
    overlap_budget = min(180, budget // 4)

    windows: list[tuple[str, int, int]] = []
    cur_buf: list[tuple[str, int, int]] = []
    cur_len = 0
    pos = 0

    def emit_buf(buf: list[tuple[str, int, int]]) -> None:
        if not buf:
            return
        raw_chunk = "".join(x[0] for x in buf)
        w_txt = raw_chunk.strip()
        if not w_txt:
            return
        c0 = buf[0][1] + (len(raw_chunk) - len(raw_chunk.lstrip()))
        c1 = buf[-1][2] - (len(raw_chunk) - len(raw_chunk.rstrip()))
        windows.append((w_txt, c0, c1))

    for ln in lines:
        ln_start = base_char_start + pos
        ln_end = ln_start + len(ln)
        if len(ln) > budget:
            emit_buf(cur_buf)
            cur_buf, cur_len = [], 0
            step = max(200, budget - overlap_budget)
            for step_pos in range(0, len(ln), step):
                raw_piece = ln[step_pos : step_pos + budget]
                piece = raw_piece.strip()
                if piece:
                    p0 = ln_start + step_pos + (len(raw_piece) - len(raw_piece.lstrip()))
                    p1 = ln_start + min(len(ln), step_pos + budget) - (len(raw_piece) - len(raw_piece.rstrip()))
                    windows.append((piece, p0, p1))
                if step_pos + budget >= len(ln):
                    break
            pos += len(ln)
            continue

        if cur_buf and cur_len + len(ln) > budget:
            emit_buf(cur_buf)
            overlap_buf: list[tuple[str, int, int]] = []
            ov_len = 0
            for item in reversed(cur_buf):
                if ov_len + len(item[0]) <= overlap_budget and ov_len + len(item[0]) + len(ln) <= budget:
                    overlap_buf.append(item)
                    ov_len += len(item[0])
                else:
                    break
            overlap_buf.reverse()
            cur_buf = overlap_buf
            cur_len = ov_len

        cur_buf.append((ln, ln_start, ln_end))
        cur_len += len(ln)
        pos += len(ln)

    emit_buf(cur_buf)

    cap = max(1, max_windows)
    if len(windows) > cap:
        step = len(windows) / float(cap)
        windows = [windows[int(i * step)] for i in range(cap)]

    tot = len(windows)
    out = []
    for idx, (w_txt, c0, c1) in enumerate(windows, 1):
        hdr = f"Chapter: {ch_title} (Part {idx}/{tot})\n" if tot > 1 else prefix_base
        out.append((ch_num, idx, tot, ch_title, (hdr + w_txt)[:MAX_EMBED_TEXT_CHARS], c0, c1))
    return out


def split_kb_chapters(txt: str, book_stem: str = "") -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Split a compendium into chapter sub-slices:
    [(ch_num, sub_idx, sub_total, ch_title, embed_text, char_start, char_end), ...]
    """
    known_chapters = extract_toc_chapters(txt)
    raw_sections: list[tuple[int, str, list[tuple[str, int, int]]]] = []

    if known_chapters:
        by_num: dict[int, dict] = {}
        cur_items: list[tuple[str, int, int]] = []
        pre_items: list[tuple[str, int, int]] = []
        cur_num, cur_title = 0, "Header / TOC"
        pos = 0
        in_toc, seen_qa, in_fence, seen_toc_first = False, False, False, False
        seen_toc_nums: set[int] = set()

        def flush_cur() -> None:
            if not cur_items or cur_num <= 0:
                return
            sec_raw = "".join(x[0] for x in cur_items)
            if not sec_raw.strip():
                return
            c0 = cur_items[0][1]
            c1 = cur_items[-1][2]
            prev = by_num.get(cur_num)
            if prev:
                prev["chunks"].append((sec_raw, c0, c1))
            else:
                by_num[cur_num] = {"num": cur_num, "title": cur_title, "chunks": [(sec_raw, c0, c1)]}

        first_known_num = known_chapters[0][0]
        for line in txt.splitlines(keepends=True):
            ln_start = pos
            ln_end = pos + len(line)
            s_line = line.strip()
            if s_line.startswith("```"):
                in_fence = not in_fence
            low = line.lower()
            if not in_fence:
                if "included topic chapters" in low or "table of contents" in low:
                    in_toc = True
                    seen_toc_first = False
                    pre_items.clear()
                    pos = ln_end
                    continue

                ch_hit = match_known_chapter(line, known_chapters)
                cleaned_ln = strip_md_noise(line)
                has_q_count = bool(re.search(r"(?:\(\d+(?:\s*Qs?)?\)|[/\-–—|:]\s*\d+\s*Qs?|\b\d+\s*Qs?)\s*$", cleaned_ln, re.I))
                is_md_heading = bool(re.match(r"^#{1,3}\s+", s_line))

                if in_toc and not seen_qa:
                    if ch_hit:
                        is_first_ch = ch_hit[0] == first_known_num
                        has_real_prev = len(cur_items) >= 3 and sum(len(x[0]) for x in cur_items) >= 180
                        if has_real_prev or (is_first_ch and (has_q_count or is_md_heading or seen_toc_first)):
                            in_toc = False
                        elif (ch_hit[0] in seen_toc_nums) and (has_q_count or is_md_heading):
                            in_toc = False
                        else:
                            seen_toc_nums.add(ch_hit[0])
                            if is_first_ch:
                                seen_toc_first = True
                            pos = ln_end
                            continue
                    else:
                        inline_nums = [int(n) for n in re.findall(r"\b(0?[1-9]|[1-9]\d|1\d\d)\.\s+[A-Z]", line)]
                        if len(inline_nums) >= 2:
                            seen_toc_nums.update(inline_nums)
                            if first_known_num in seen_toc_nums:
                                seen_toc_first = True
                            pos = ln_end
                            continue
                        if s_line in {"---", "***", "___"} and len(seen_toc_nums) >= 2:
                            in_toc = False
                        elif is_md_heading and len(seen_toc_nums) >= 2:
                            in_toc = False

                if "answer:" in low:
                    if not seen_qa and cur_num == 0:
                        cur_num = first_known_num
                        cur_title = f"{cur_num}. {known_chapters[0][1]}"
                        cur_items = list(pre_items)
                        pre_items.clear()
                    in_toc = False
                    seen_qa = True

                if ch_hit and (seen_qa or not in_toc):
                    flush_cur()
                    cur_num, cur_title = ch_hit
                    cur_items = [(line, ln_start, ln_end)]
                    pre_items.clear()
                    pos = ln_end
                    continue

            if cur_num > 0:
                cur_items.append((line, ln_start, ln_end))
            elif not in_toc:
                if not line.strip():
                    pre_items.clear()
                else:
                    pre_items.append((line, ln_start, ln_end))
            pos = ln_end

        flush_cur()
        for k in sorted(by_num.keys()):
            s = by_num[k]
            chunks = s["chunks"]
            # Drop single-line TOC stub if an actual body chunk also exists for this chapter
            if len(chunks) > 1:
                filtered = [
                    ch for ch in chunks
                    if len([ln for ln in ch[0].splitlines() if ln.strip()]) > 1 or len(ch[0].strip()) >= 140
                ]
                if filtered:
                    chunks = filtered
            if chunks:
                raw_sections.append((s["num"], s["title"], chunks))

    if not raw_sections:
        heading_re = re.compile(r"(?m)^(#{1,3}\s+.+|(?:0?[1-9]|[1-9]\d|1\d\d)\.\s+[A-Z][^\n]{2,100})$")
        matches = list(heading_re.finditer(txt))
        if len(matches) >= 3:
            for idx, m in enumerate(matches):
                start = m.start()
                end = matches[idx + 1].start() if idx + 1 < len(matches) else len(txt)
                raw_slice = txt[start:end]
                if len(raw_slice.strip()) < 180:
                    continue
                ch_title = strip_md_noise(m.group(1))[:70]
                raw_sections.append((len(raw_sections) + 1, ch_title, [(raw_slice, start, end)]))

    if not raw_sections:
        step = max(2000, len(txt) // min(MAX_KB_CHAPTER_VECTORS, max(1, len(txt) // 2000)))
        for idx, p0 in enumerate(range(0, len(txt), step), 1):
            p1 = min(len(txt), p0 + MAX_EMBED_TEXT_CHARS - 40)
            if txt[p0:p1].strip():
                raw_sections.append((idx, f"Part {idx}", [(txt[p0:p1], p0, p1)]))
            if len(raw_sections) >= MAX_KB_CHAPTER_VECTORS:
                break

    if not raw_sections:
        fallback_title = clean_display_title(book_stem) if book_stem else "Overview"
        end_p = min(len(txt), MAX_EMBED_TEXT_CHARS - 40)
        raw_sections = [(1, fallback_title, [(txt[:end_p], 0, end_p)])]

    all_ch_windows: list[tuple[int, str, list[tuple[int, int, int, str, str, int, int]]]] = []
    for ch_num, ch_title, chunks in raw_sections:
        ch_windows: list[tuple[int, int, int, str, str, int, int]] = []
        for body_raw, c0, _c1 in chunks:
            ch_windows.extend(slice_chapter_body(ch_num, ch_title, body_raw, c0, max_windows=MAX_KB_PER_CHAPTER_VECTORS))
        if ch_windows:
            all_ch_windows.append((ch_num, ch_title, ch_windows))

    total_w = sum(len(cw[2]) for cw in all_ch_windows)
    allocs = [len(cw[2]) for cw in all_ch_windows]
    if total_w > MAX_KB_CHAPTER_VECTORS and all_ch_windows:
        allocs = [
            max(1 if len(cw[2]) == 1 else 2, int(round(MAX_KB_CHAPTER_VECTORS * (len(cw[2]) / total_w))))
            for cw in all_ch_windows
        ]
        while sum(allocs) > MAX_KB_CHAPTER_VECTORS:
            idx_max = max(range(len(allocs)), key=lambda idx: allocs[idx])
            if allocs[idx_max] <= 1:
                break
            allocs[idx_max] -= 1

    slices: list[tuple[int, int, int, str, str, int, int]] = []
    for (ch_num, ch_title, ch_windows), cap in zip(all_ch_windows, allocs):
        if len(ch_windows) > cap:
            step = len(ch_windows) / float(cap)
            ch_windows = [ch_windows[int(i * step)] for i in range(cap)]
        tot = len(ch_windows)
        for s_idx, w in enumerate(ch_windows, 1):
            body_part = w[4].split("\n", 1)[1] if w[4].startswith("Chapter: ") and "\n" in w[4] else w[4]
            hdr = f"Chapter: {ch_title} (Part {s_idx}/{tot})\n" if tot > 1 else f"Chapter: {ch_title}\n"
            slices.append((ch_num, s_idx, tot, ch_title, (hdr + body_part)[:MAX_EMBED_TEXT_CHARS], w[5], w[6]))

    return slices[:MAX_KB_CHAPTER_VECTORS]


def make_embed_payload(doc_title: str, raw_text: str) -> tuple[str, str]:
    """Official gemini-embedding-2 asymmetric document prefix: title: {title} | text: {content}"""
    t = " ".join(str(doc_title or "none").replace("|", " ").split())[:100] or "none"
    content = raw_text.encode("utf-8", "replace").decode("utf-8").strip()[:MAX_EMBED_TEXT_CHARS]
    prefixed = f"title: {t} | text: {content}"
    return prefixed, sha1_text(prefixed)


def add_compendium_doc(
    rel: str,
    p: Path,
    exam: str,
    subj: str,
    txt: str,
    docs: list[dict],
    embed_units: list[dict],
) -> None:
    clean_title = clean_display_title(p.stem)
    slices = split_kb_chapters(txt, clean_title)
    unit_ids = []
    seen_uids: set[str] = set()
    outline_titles = []
    seen_titles = set()
    snippet_samples = []

    for ch_num, sub_idx, sub_total, ch_title, ch_text, c_start, c_end in slices:
        if ch_title not in seen_titles:
            seen_titles.add(ch_title)
            outline_titles.append(ch_title)

        uid = f"{rel}#ch{ch_num:02d}" if sub_total == 1 else f"{rel}#ch{ch_num:02d}_s{sub_idx:02d}"
        if uid in seen_uids:
            uid = f"{uid}_{len(seen_uids) + 1:02d}"
        seen_uids.add(uid)

        lbl = ch_title if sub_total == 1 else f"{ch_title} (Part {sub_idx}/{sub_total})"
        # Avoid duplicating "Chapter: <title> (Part x/y)" inside text when title already includes it
        body_for_payload = (
            ch_text.split("\n", 1)[1]
            if ch_text.startswith("Chapter: ") and "\n" in ch_text
            else ch_text
        )
        prefixed, sha = make_embed_payload(f"{clean_title} - {lbl}", body_for_payload)
        if sub_idx == 1 and len(snippet_samples) < 12:
            snippet_samples.append(f"{ch_title}: {body_for_payload[:380]}")
        unit_ids.append(uid)
        embed_units.append({
            "unit_id": uid,
            "doc_id": rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": sanitize_slug(clean_title)[:40],
            "facet": "chapter",
            "seg_idx": ch_num,
            "sub_idx": sub_idx,
            "sub_total": sub_total,
            "turn_range": ch_title,
            "char_start": c_start,
            "char_end": c_end,
            "label": lbl,
            "date": "",
            "text": prefixed,
            "sha1": sha,
        })

    outline = ", ".join(outline_titles[:10])
    all_outline = ", ".join(outline_titles)
    sample_body = "\n".join(snippet_samples) if snippet_samples else txt[:1200]
    docs.append({
        "doc_id": rel,
        "doc_type": "kb",
        "exam": exam,
        "subject": subj,
        "topic_slug": sanitize_slug(clean_title)[:40],
        "title": clean_title,
        "date": "",
        "source_rel": rel,
        "distilled_rel": "",
        "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
        "distilled_url": "",
        "concepts": tokenize(clean_title + " " + all_outline)[:12],
        "summary": f"Reference chapters: {outline}"[:260],
        "embed_text": f"Reference Book: {clean_title}\n{all_outline}\n{sample_body}"[:6000],
        "sha1": sha1_text(txt),
        "stem_norm": normalize_stem(rel),
        "unit_ids": unit_ids,
    })


def add_sliced_doc_units(
    rel: str,
    doc_title: str,
    exam: str,
    subj: str,
    topic_slug: str,
    facet: str,
    seg_idx: int,
    base_uid: str,
    base_label: str,
    raw_body: str,
    embed_units: list[dict],
    max_windows: int = 8,
) -> list[str]:
    """Chunk longer single-file docs (chats/core/mastery/pattern) while preserving legacy UIDs for 1-slice docs."""
    body_stripped = raw_body.strip()
    if len(body_stripped) <= MAX_EMBED_TEXT_CHARS:
        prefixed, sha = make_embed_payload(doc_title, body_stripped)
        embed_units.append({
            "unit_id": base_uid,
            "doc_id": rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "facet": facet,
            "seg_idx": seg_idx,
            "sub_idx": 1,
            "sub_total": 1,
            "turn_range": "Full" if facet == "concept" else "",
            "char_start": 0,
            "char_end": len(raw_body),
            "label": base_label,
            "date": "",
            "text": prefixed,
            "sha1": sha,
        })
        return [base_uid]

    slices = slice_chapter_body(seg_idx, doc_title, raw_body, 0, max_windows=max_windows)
    unit_ids: list[str] = []
    for _ch, sub_idx, sub_total, _ch_title, ch_text, c_start, c_end in slices:
        uid = base_uid if sub_total == 1 else f"{base_uid}_s{sub_idx:02d}"
        lbl = base_label if sub_total == 1 else (
            f"{base_label} (Part {sub_idx}/{sub_total})" if base_label else f"Part {sub_idx}/{sub_total}"
        )
        body_part = ch_text.split("\n", 1)[1] if ch_text.startswith("Chapter: ") and "\n" in ch_text else ch_text
        title_arg = doc_title if sub_total == 1 else f"{doc_title} (Part {sub_idx}/{sub_total})"
        prefixed, sha = make_embed_payload(title_arg, body_part)
        unit_ids.append(uid)
        embed_units.append({
            "unit_id": uid,
            "doc_id": rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "facet": facet,
            "seg_idx": seg_idx,
            "sub_idx": sub_idx,
            "sub_total": sub_total,
            "turn_range": f"Part {sub_idx}/{sub_total}" if sub_total > 1 else ("Full" if facet == "concept" else ""),
            "char_start": c_start,
            "char_end": c_end,
            "label": lbl,
            "date": "",
            "text": prefixed,
            "sha1": sha,
        })
    return unit_ids


def load_all_journal_chats() -> dict[str, dict]:
    chats: dict[str, dict] = {}
    if JOURNAL_SHARDS_DIR.exists():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            for rel, rec in (data.get("chats") or {}).items():
                if isinstance(rec, dict):
                    chats[rel] = rec
    if not chats and LEGACY_JOURNAL_PATH.exists():
        leg = load_json_safe(LEGACY_JOURNAL_PATH, {})
        for rel, rec in (leg.get("chats") or {}).items():
            if isinstance(rec, dict):
                chats[rel] = rec
    return chats


def collect_documents(chats_journal: dict[str, dict]) -> tuple[list[dict], list[dict]]:
    docs = []
    embed_units = []

    def add_seg_point_cloud(
        chat_rel: str,
        exam: str,
        subj: str,
        topic_slug: str,
        topic_label: str,
        title: str,
        date_str: str,
        seg: dict,
        is_single: bool,
        unit_ids: list[str],
        doc_texts: list[str],
        seen_base_uids: set[str],
    ) -> None:
        s_idx = int(seg.get("idx", 1))
        t_range = seg.get("turn_range", f"Segment {s_idx}")
        c_start = int(seg.get("char_start", 0) or 0)
        c_end = int(seg.get("char_end", 0) or 0)
        base_uid = chat_rel if is_single else f"{chat_rel}#seg{s_idx:03d}"
        if base_uid in seen_base_uids:
            dup_n = 2
            while f"{base_uid}_d{dup_n}" in seen_base_uids:
                dup_n += 1
            base_uid = f"{base_uid}_d{dup_n}"
        seen_base_uids.add(base_uid)

        s_concepts = [str(c).strip().lower() for c in (seg.get("concepts") or []) if str(c).strip()]
        s_subtypes = [str(st).strip() for st in (seg.get("solved_subtypes") or []) if str(st).strip()]
        s_facts = " | ".join(seg.get("key_facts") or [])
        s_hooks = [str(h).strip() for h in (seg.get("problem_hooks") or []) if str(h).strip()]
        s_shifts = [
            f"{ts.get('subtype', '')}: {ts.get('habit', '')} -> {ts.get('trigger', '')}".strip()
            for ts in (seg.get("thought_shifts") or [])
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger")
        ]
        s_mistakes = [
            f"{m.get('topic', '')} ({m.get('error', '')}): {m.get('action', '')}"
            for m in (seg.get("mistakes") or [])
        ]
        s_recalls = [
            f"Q: {ar.get('q', '')} | A: {ar.get('a', '')}"
            for ar in (seg.get("active_recall") or [])
            if isinstance(ar, dict) and ar.get("q")
        ]

        cog = extract_seg_cognitive_tags(seg)

        # Facet 1: Concept + Rules + Summary
        concept_txt = (
            f"Exam: {exam} | Subject: {subj} | Topic: {topic_label}\n"
            f"Subtypes: {', '.join(s_subtypes)}\n"
            f"Concepts: {', '.join(s_concepts)}\n"
            f"Summary: {seg.get('summary', '')}\n"
            f"Rules/Shortcuts: {s_facts}"
        )
        p_c, sha_c = make_embed_payload(f"{title} ({t_range})", concept_txt)
        uid_c = f"{base_uid}#c"
        unit_ids.append(uid_c)
        doc_texts.append(concept_txt[:450])
        embed_units.append({
            "unit_id": uid_c,
            "doc_id": chat_rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "facet": "concept",
            "seg_idx": s_idx,
            "sub_idx": 1,
            "sub_total": 1,
            "turn_range": t_range,
            "char_start": c_start,
            "char_end": c_end,
            "label": t_range if not is_single else "Concepts",
            "date": date_str,
            "outcome": cog["outcome_label"],
            "archetypes": cog["archetypes"],
            "text": p_c,
            "sha1": sha_c,
        })

        # Facet 2: Cognitive Traps + Thought Shifts + Mistakes
        if s_shifts or s_mistakes or s_recalls:
            trap_txt = (
                f"Topic: {topic_label} ({subj}) | Thought-Process Traps & Corrections\n"
                + ("Shifts: " + " | ".join(s_shifts) + "\n" if s_shifts else "")
                + ("Mistakes: " + " | ".join(s_mistakes) + "\n" if s_mistakes else "")
                + ("Trap Checks: " + " | ".join(s_recalls) if s_recalls else "")
            )
            p_t, sha_t = make_embed_payload(f"{title} ({t_range} Traps)", trap_txt)
            uid_t = f"{base_uid}#t"
            unit_ids.append(uid_t)
            doc_texts.append(trap_txt[:350])
            embed_units.append({
                "unit_id": uid_t,
                "doc_id": chat_rel,
                "exam": exam,
                "subject": subj,
                "topic_slug": topic_slug,
                "facet": "trap",
                "seg_idx": s_idx,
                "sub_idx": 1,
                "sub_total": 1,
                "turn_range": t_range,
                "char_start": c_start,
                "char_end": c_end,
                "label": f"{t_range} · Traps" if not is_single else "Traps & Shifts",
                "date": date_str,
                "outcome": cog["outcome_label"] or "BOTTLENECK",
                "archetypes": cog["archetypes"],
                "text": p_t,
                "sha1": sha_t,
            })

        # Facet 3: Problem-Hook Sub-Groups (1-4 hooks each -> crisp constraint matching without dilution)
        if s_hooks:
            for grp_i in range(0, len(s_hooks), 4):
                sub_hooks = s_hooks[grp_i : grp_i + 4]
                p_idx = (grp_i // 4) + 1
                prob_txt = f"Topic: {topic_label} ({subj}) | Solved Problems ({t_range}):\n" + "\n".join(
                    f"- {h}" for h in sub_hooks
                )
                p_p, sha_p = make_embed_payload(f"{title} ({t_range} Problems {p_idx})", prob_txt)
                uid_p = f"{base_uid}#p{p_idx}"
                unit_ids.append(uid_p)
                doc_texts.append(prob_txt[:350])
                embed_units.append({
                    "unit_id": uid_p,
                    "doc_id": chat_rel,
                    "exam": exam,
                    "subject": subj,
                    "topic_slug": topic_slug,
                    "facet": "problems",
                    "seg_idx": s_idx,
                    "sub_idx": p_idx,
                    "sub_total": (len(s_hooks) + 3) // 4,
                    "turn_range": t_range,
                    "char_start": c_start,
                    "char_end": c_end,
                    "label": f"{t_range} · Problems" if not is_single else "Problems",
                    "date": date_str,
                    "outcome": cog["outcome_label"],
                    "archetypes": cog["archetypes"],
                    "text": p_p,
                    "sha1": sha_p,
                })

    # 1. Distilled study chats (excluded subjects skipped)
    seen_chat_sources = set()
    for chat_rel, rec in sorted(chats_journal.items()):
        exam = sanitize_slug(rec.get("exam") or DEFAULT_EXAM, default=DEFAULT_EXAM)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        if subj in EXCLUDED_SUBJECTS:
            continue
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        title = clean_display_title(rec.get("title", Path(chat_rel).stem))
        topic_slug = sanitize_slug(rec.get("topic_slug") or title)[:40]
        topic_label = rec.get("topic_label") or title
        date_str = rec.get("date", "")
        segs = rec.get("segments") or []

        concepts = {str(c).strip().lower() for c in (rec.get("concepts") or []) if str(c).strip()}
        for m in (rec.get("mistakes") or []):
            t_norm = str(m.get("topic", "")).strip().lower()
            if t_norm and t_norm != "general":
                concepts.add(t_norm)

        unit_ids: list[str] = []
        doc_texts: list[str] = []
        seen_base_uids: set[str] = set()
        if segs:
            is_single = len(segs) == 1
            for s in segs:
                add_seg_point_cloud(
                    chat_rel, exam, subj, topic_slug, topic_label, title, date_str,
                    s, is_single, unit_ids, doc_texts, seen_base_uids,
                )
        else:
            synth_seg = {
                "idx": 1,
                "turn_range": "Full",
                "char_start": 0,
                "char_end": int(rec.get("clean_chars", 0) or 0),
                "summary": rec.get("summary", ""),
                "key_facts": rec.get("key_facts") or [],
                "concepts": sorted(concepts),
                "problem_hooks": rec.get("problem_hooks") or [],
                "solved_subtypes": rec.get("solved_subtypes") or [],
                "thought_shifts": rec.get("thought_shifts") or [],
                "mistakes": rec.get("mistakes") or [],
                "active_recall": rec.get("active_recall") or [],
            }
            add_seg_point_cloud(
                chat_rel, exam, subj, topic_slug, topic_label, title, date_str,
                synth_seg, True, unit_ids, doc_texts, seen_base_uids,
            )

        doc_cog = {"clean": 0, "slow": 0, "wrong": 0}
        doc_archetypes: list[str] = []
        seen_doc_arch: set[str] = set()
        doc_hooks: list[str] = []
        doc_shifts: list[str] = []
        for seg_item in (segs if segs else [{"solved_subtypes": rec.get("solved_subtypes") or [], "thought_shifts": rec.get("thought_shifts") or [], "mistakes": rec.get("mistakes") or [], "problem_hooks": rec.get("problem_hooks") or []}]):
            scog = extract_seg_cognitive_tags(seg_item)
            doc_cog["clean"] += scog["clean"]
            doc_cog["slow"] += scog["slow"]
            doc_cog["wrong"] += scog["wrong"]
            for a in scog["archetypes"]:
                if a.lower() not in seen_doc_arch:
                    seen_doc_arch.add(a.lower())
                    doc_archetypes.append(a)
            for h in (seg_item.get("problem_hooks") or []):
                if str(h).strip() and len(doc_hooks) < 12:
                    doc_hooks.append(str(h).strip())
            for ts in (seg_item.get("thought_shifts") or []):
                if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger") and len(doc_shifts) < 10:
                    doc_shifts.append(f"{ts.get('subtype', '')}: {ts.get('habit', '')} -> {ts.get('trigger', '')}".strip())

        if doc_cog["wrong"] > 0:
            doc_outcome = "BOTTLENECK"
        elif doc_cog["slow"] > 0:
            doc_outcome = "SPEED_DRILL"
        elif doc_cog["clean"] > 0:
            doc_outcome = "CRUSHED"
        else:
            doc_outcome = ""

        combined_doc_text = "\n".join(doc_texts)[:6000]
        raw_exists = Path(chat_rel).exists()
        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "title": title,
            "date": date_str,
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}" if raw_exists else "",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted(concepts),
            "archetypes": doc_archetypes[:12],
            "hooks": doc_hooks,
            "shifts": doc_shifts,
            "outcomes": doc_cog,
            "outcome_label": doc_outcome,
            "summary": rec.get("summary", ""),
            "embed_text": combined_doc_text,
            "sha1": rec.get("sha1") or sha1_text(combined_doc_text),
            "stem_norm": normalize_stem(chat_rel),
            "unit_ids": unit_ids,
        })

    # 2. Un-distilled raw study chats & compendiums inside chats/
    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if rel in seen_chat_sources:
                continue
            txt = read_text_safe(p).strip()
            if len(txt) < 40:
                continue

            exam, subj = infer_path_exam_subject(rel, "chats")
            # Always embed non-chat reference compendiums even if sitting in chats/ (miscellaneous)
            if is_non_chat_compendium(txt):
                comp_subj = "general-awareness" if subj in EXCLUDED_SUBJECTS else subj
                if comp_subj not in EXCLUDED_SUBJECTS:
                    add_compendium_doc(rel, p, exam, comp_subj, txt, docs, embed_units)
                continue

            if subj in EXCLUDED_SUBJECTS:
                continue

            clean_title = clean_display_title(p.stem)
            t_slug = sanitize_slug(clean_title)[:40]
            raw_txt = f"Subject: {subj}\n{txt}"
            unit_ids = add_sliced_doc_units(
                rel, clean_title, exam, subj, t_slug, "concept", 1, f"{rel}#c", "", raw_txt, embed_units
            )
            docs.append({
                "doc_id": rel,
                "doc_type": "chat",
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(clean_title)[:6],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": raw_txt[:6000],
                "sha1": sha1_text(txt),
                "stem_norm": normalize_stem(rel),
                "unit_ids": unit_ids,
            })

    # 3. Core study docs + 5-layer topic-mastery L1 profiles
    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            if p.name in SKIP_CORE_FILES:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            is_tm = "topic-mastery" in p.parts
            clean_title = clean_display_title(p.stem)
            if is_tm:
                exam, subj, t_slug = parse_topic_mastery_path(p)
                doc_type = "topic_mastery"
                facet = "mastery"
            else:
                exam, subj, t_slug = DEFAULT_EXAM, "core", sanitize_slug(p.stem)
                doc_type = "core"
                facet = "core"

            if subj in EXCLUDED_SUBJECTS:
                continue

            unit_ids = add_sliced_doc_units(
                rel, clean_title, exam, subj, t_slug, facet, 0, f"{rel}#{facet}", "", txt, embed_units
            )
            docs.append({
                "doc_id": rel,
                "doc_type": doc_type,
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(clean_title)[:8],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": txt[:6000],
                "sha1": sha1_text(txt),
                "stem_norm": normalize_stem(rel),
                "unit_ids": unit_ids,
            })

    # 4. Pre-cached KB Examiner Pattern cards (distilled/kb/*-pattern.md)
    if DISTILLED_KB_DIR.exists():
        for p in sorted(DISTILLED_KB_DIR.glob("*-pattern.md")):
            if not p.is_file() or p.name.startswith("."):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            src_m = re.search(r"<!--\s*source-path:\s*(.+?)(?=\s*(?:\||-->|\n|$))", txt)
            src_rel = src_m.group(1).strip() if src_m else ""
            ch_m = re.search(r"\|\s*chapter:\s*(\d+)", txt)
            ch_num = int(ch_m.group(1)) if ch_m else 0
            exam, subj = (
                infer_path_exam_subject(src_rel, "kb" if src_rel.lstrip("./").startswith("kb/") else "chats")
                if src_rel
                else (DEFAULT_EXAM, "general-awareness")
            )
            if subj in EXCLUDED_SUBJECTS:
                continue
            clean_title = clean_display_title(p.stem)
            unit_ids = add_sliced_doc_units(
                rel, clean_title, exam, subj, "kb-patterns", "pattern", ch_num,
                f"{rel}#pattern", "Pattern Analysis", txt, embed_units,
            )
            docs.append({
                "doc_id": rel,
                "doc_type": "kb_pattern",
                "exam": exam,
                "subject": subj,
                "topic_slug": "kb-patterns",
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(clean_title)[:8],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": txt[:6000],
                "sha1": sha1_text(txt),
                "stem_norm": normalize_stem(rel),
                "unit_ids": unit_ids,
            })

    # 5. KB compendiums
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            exam, subj = infer_path_exam_subject(rel, "kb")
            if subj in EXCLUDED_SUBJECTS:
                continue
            add_compendium_doc(rel, p, exam, subj, txt, docs, embed_units)

    return docs, embed_units


def load_sharded_embeddings() -> tuple[dict[str, dict], bool]:
    """Load vectors from sharded tracker/embeddings/*.json, migrating legacy tracker/embeddings.json cleanly."""
    items: dict[str, dict] = {}
    migrated = False

    if LEGACY_EMBEDDINGS_PATH.exists():
        leg = load_json_safe(LEGACY_EMBEDDINGS_PATH, {})
        if isinstance(leg, dict) and leg.get("model") == EMBED_MODEL and int(leg.get("dims", 0)) == EMBED_DIMS:
            for uid, rec in (leg.get("items") or {}).items():
                if isinstance(rec, dict):
                    items[uid] = rec
            migrated = True

    if EMBED_SHARDS_DIR.exists():
        for p in sorted(EMBED_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            if isinstance(data, dict) and data.get("model") == EMBED_MODEL and int(data.get("dims", 0)) == EMBED_DIMS:
                for uid, rec in (data.get("items") or {}).items():
                    if isinstance(rec, dict):
                        items[uid] = rec

    return items, migrated


def save_sharded_embeddings(
    items: dict[str, dict],
    embed_units: list[dict],
    force_rewrite: bool = False,
) -> None:
    EMBED_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    unit_by_id = {u["unit_id"]: u for u in embed_units}
    by_subj: dict[str, dict[str, dict]] = defaultdict(dict)
    unit_meta_index: dict[str, dict] = {}

    for uid, rec in sorted(items.items()):
        u = unit_by_id.get(uid)
        if not u:
            continue
        subj = sanitize_slug(u.get("subject", "general"))
        by_subj[subj][uid] = rec
        unit_meta_index[uid] = {
            "doc_id": u["doc_id"],
            "exam": u["exam"],
            "subject": subj,
            "topic_slug": u["topic_slug"],
            "facet": u["facet"],
            "seg_idx": u["seg_idx"],
            "sub_idx": u.get("sub_idx", 1),
            "sub_total": u.get("sub_total", 1),
            "turn_range": u["turn_range"],
            "char_start": u["char_start"],
            "char_end": u["char_end"],
            "label": u["label"],
            "outcome": u.get("outcome", ""),
            "archetypes": u.get("archetypes", [])[:6],
        }

    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    written_files = []
    shard_summary = {}
    any_changed = force_rewrite

    for subj, s_items in sorted(by_subj.items()):
        p = EMBED_SHARDS_DIR / f"{subj}.json"
        written_files.append(p.name)
        need_write = force_rewrite or not p.exists()
        if not need_write:
            try:
                prev_shard = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                if (
                    prev_shard.get("version") != 5
                    or prev_shard.get("model") != EMBED_MODEL
                    or int(prev_shard.get("dims", 0)) != EMBED_DIMS
                    or prev_shard.get("subject") != subj
                    or prev_shard.get("items") != s_items
                ):
                    need_write = True
            except Exception:
                need_write = True

        if need_write:
            payload = {
                "version": 5,
                "model": EMBED_MODEL,
                "dims": EMBED_DIMS,
                "subject": subj,
                "updated_at": now_str,
                "count": len(s_items),
                "items": s_items,
            }
            atomic_write_text(p, json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
            any_changed = True

        shard_summary[subj] = {
            "path": p.as_posix(),
            "count": len(s_items),
            "size_kb": round(p.stat().st_size / 1024.0, 1),
        }

    for stale in EMBED_SHARDS_DIR.glob("*.json"):
        if stale.name != "manifest.json" and stale.name not in written_files:
            stale.unlink()
            any_changed = True

    manifest_path = EMBED_SHARDS_DIR / "manifest.json"
    total_vectors = sum(len(v) for v in by_subj.values())
    need_manifest = any_changed or not manifest_path.exists()
    if not need_manifest:
        try:
            prev_mf = json.loads(manifest_path.read_text(encoding="utf-8", errors="ignore"))
            if (
                prev_mf.get("version") != 5
                or prev_mf.get("model") != EMBED_MODEL
                or int(prev_mf.get("dims", 0)) != EMBED_DIMS
                or prev_mf.get("total_vectors") != total_vectors
                or prev_mf.get("shards") != shard_summary
                or prev_mf.get("unit_meta") != unit_meta_index
            ):
                need_manifest = True
        except Exception:
            need_manifest = True

    if need_manifest:
        atomic_write_text(
            manifest_path,
            json.dumps({
                "version": 5,
                "model": EMBED_MODEL,
                "dims": EMBED_DIMS,
                "updated_at": now_str,
                "total_vectors": total_vectors,
                "shards": shard_summary,
                "unit_meta": unit_meta_index,
            }, ensure_ascii=False, separators=(",", ":")),
        )

    if LEGACY_EMBEDDINGS_PATH.exists():
        LEGACY_EMBEDDINGS_PATH.unlink()


def _batch_embed_mldev(texts: list[str], api_key: str) -> list[list[float]]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{EMBED_MODEL}:batchEmbedContents"
    requests_payload = [
        {
            "model": f"models/{EMBED_MODEL}",
            "content": {"parts": [{"text": t.encode("utf-8", "replace").decode("utf-8")}]},
            "outputDimensionality": EMBED_DIMS,
        }
        for t in texts
    ]
    body = json.dumps({"requests": requests_payload}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    embs = raw.get("embeddings", [])
    return [e.get("values", []) for e in embs]


def _batch_embed_vertex(texts: list[str], api_key: str) -> list[list[float]]:
    vertex_url = (
        f"https://aiplatform.googleapis.com/v1beta1/publishers/google/models/"
        f"{urllib.parse.quote(EMBED_MODEL)}:embedContent"
    )
    out: list[list[float]] = []
    for t in texts:
        clean_t = t.encode("utf-8", "replace").decode("utf-8")
        body = json.dumps({
            "content": {"role": "user", "parts": [{"text": clean_t}]},
            "embedContentConfig": {"outputDimensionality": EMBED_DIMS},
        }).encode("utf-8")
        req = urllib.request.Request(
            vertex_url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        vals = (raw.get("embedding") or {}).get("values", [])
        out.append(vals)
    return out


def batch_embed_gemini(texts: list[str], api_key: str) -> list[list[float]]:
    if not texts:
        return []
    try:
        return _batch_embed_mldev(texts, api_key)
    except urllib.error.HTTPError as e:
        if is_vertex_express_key(api_key) and e.code in (400, 401, 403, 404):
            return _batch_embed_vertex(texts, api_key)
        raise


def _parse_retry_delay(err_txt: str, headers=None, default: float = 35.0) -> float:
    if headers is not None:
        ra = headers.get("Retry-After")
        if ra:
            try:
                return max(5.0, min(90.0, float(ra)))
            except ValueError:
                pass
    m = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', err_txt)
    if m:
        return max(5.0, min(90.0, float(m.group(1)) + 1.0))
    return default


def refresh_embeddings(
    embed_units: list[dict],
    items: dict[str, dict],
    api_key: str | GeminiKeyRing,
    quota_state: dict,
    checkpoint_cb=None,
) -> tuple[dict, int]:
    key_ring = GeminiKeyRing.coerce(api_key)
    active_ids = {u["unit_id"] for u in embed_units}
    for k in list(items.keys()):
        if k not in active_ids:
            del items[k]

    need_api = []
    for u in embed_units:
        prev = items.get(u["unit_id"])
        if not prev or prev.get("sha1") != u["sha1"] or not prev.get("vec_f16"):
            need_api.append(u)

    # Prioritize Topic Mastery first, then recent chats (concepts/traps before problems), then KB chapters
    need_api.sort(
        key=lambda u: (
            1 if u["facet"] == "mastery" else 0,
            u["date"],
            1 if u["facet"] in ("concept", "trap") else 0,
            u["unit_id"],
        ),
        reverse=True,
    )

    state = {
        "api_batches": 0,
        "stop_api": False,
        "window": [],  # list of (monotonic_ts, item_count, token_count)
        "last_start": None,
        "last_cooldown": 0.0,
    }

    def wait_for_rate_budget(n_items: int, est_tokens: float) -> None:
        now = time.monotonic()
        if state["last_start"] is not None:
            min_gap = max(EMBED_SLEEP_SEC, state["last_cooldown"])
            elapsed = now - state["last_start"]
            if elapsed < min_gap:
                time.sleep(min_gap - elapsed)
                now = time.monotonic()

        while True:
            state["window"] = [w for w in state["window"] if now - w[0] < 60.0]
            if not state["window"]:
                break
            cur_items = sum(w[1] for w in state["window"])
            cur_tokens = sum(w[2] for w in state["window"])
            if cur_items + n_items <= EMBED_RPM_LIMIT and cur_tokens + est_tokens <= EMBED_TPM_LIMIT:
                break
            wait_sec = 60.05 - (now - state["window"][0][0])
            if wait_sec > 0:
                time.sleep(wait_sec)
            now = time.monotonic()

    def process_batch(sub_batch: list[dict]) -> None:
        if (
            state["stop_api"]
            or state["api_batches"] >= MAX_EMBED_BATCHES
            or not sub_batch
            or not key_ring.has_usable_keys()
            or key_ring.is_model_overloaded(EMBED_MODEL)
        ):
            return
        est_tokens = sum(len(b["text"]) for b in sub_batch) / 3.5
        candidate_indices = key_ring.iter_candidate_indices(EMBED_MODEL)
        if not candidate_indices:
            state["stop_api"] = True
            return

        overload_retried = False
        for k_pos, key_idx in enumerate(candidate_indices):
            cur_key = key_ring.key_at(key_idx)
            for attempt in range(3):
                if state["stop_api"] or state["api_batches"] >= MAX_EMBED_BATCHES:
                    return
                wait_for_rate_budget(len(sub_batch), est_tokens)
                req_start = time.monotonic()
                state["last_start"] = req_start
                state["last_cooldown"] = max(
                    EMBED_SLEEP_SEC,
                    (len(sub_batch) * 60.0) / EMBED_RPM_LIMIT,
                    (est_tokens * 60.0) / EMBED_TPM_LIMIT,
                )
                state["window"].append((req_start, len(sub_batch), est_tokens))

                try:
                    vecs = batch_embed_gemini([b["text"] for b in sub_batch], cur_key)
                    key_ring.mark_success(key_idx, EMBED_MODEL)
                    state["api_batches"] += 1
                    record_quota_hit(quota_state, EMBED_MODEL, exhausted=False, count=len(sub_batch))
                    if len(vecs) != len(sub_batch):
                        print(
                            f"[WARN] Embedding batch length mismatch: expected {len(sub_batch)}, got {len(vecs)}"
                        )
                        if len(sub_batch) > 1:
                            mid = len(sub_batch) // 2
                            process_batch(sub_batch[:mid])
                            process_batch(sub_batch[mid:])
                        return

                    for unit, vec in zip(sub_batch, vecs):
                        if isinstance(vec, list) and len(vec) == EMBED_DIMS:
                            items[unit["unit_id"]] = {
                                "sha1": unit["sha1"],
                                "vec_f16": encode_f16_b64(vec),
                            }
                        else:
                            got_len = len(vec) if isinstance(vec, list) else type(vec).__name__
                            print(f"[WARN] Skipping invalid embedding dims for {unit['unit_id']}: {got_len}")

                    if checkpoint_cb is not None and state["api_batches"] % 10 == 0:
                        checkpoint_cb()
                    return
                except urllib.error.HTTPError as e:
                    full_err = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] Embedding API ({key_ring.label(key_idx)}) HTTP {e.code}: {full_err[:260]}")
                    if is_auth_or_key_error(e.code, full_err):
                        key_ring.mark_auth_failed(key_idx)
                        if key_ring.all_auth_failed():
                            state["stop_api"] = True
                            return
                        break
                    if e.code == 429:
                        if is_daily_quota_error(full_err):
                            all_done = key_ring.mark_model_exhausted(key_idx, EMBED_MODEL)
                            if all_done:
                                record_quota_hit(quota_state, EMBED_MODEL, exhausted=True, count=0)
                                state["stop_api"] = True
                                return
                            break
                        delay = _parse_retry_delay(full_err, e.headers, default=35.0)
                        if k_pos + 1 < len(candidate_indices):
                            key_ring.mark_cooldown(key_idx, EMBED_MODEL, delay)
                            break
                        if attempt < 2:
                            time.sleep(delay)
                            continue
                        state["stop_api"] = True
                        return
                    if e.code == 400:
                        if len(sub_batch) > 1:
                            mid = len(sub_batch) // 2
                            process_batch(sub_batch[:mid])
                            process_batch(sub_batch[mid:])
                        else:
                            print(f"[WARN] Skipping malformed embed unit {sub_batch[0]['unit_id']} (HTTP 400)")
                        return
                    if is_model_overload_error(e.code, full_err):
                        if not overload_retried:
                            overload_retried = True
                            time.sleep(4.0)
                            continue
                        key_ring.mark_model_overload(EMBED_MODEL, 120.0)
                        state["stop_api"] = True
                        return
                    return
                except Exception as e:
                    print(f"[WARN] Embedding API ({key_ring.label(key_idx)}) failed: {e}")
                    return

    if key_ring.has_usable_keys() and need_api and not quota_state.get("exhausted", {}).get(EMBED_MODEL):
        for i in range(0, len(need_api), EMBED_BATCH_SIZE):
            if state["stop_api"] or state["api_batches"] >= MAX_EMBED_BATCHES:
                break
            process_batch(need_api[i : i + EMBED_BATCH_SIZE])

    dense_vecs: dict = {}
    use_np = np is not None
    for u in embed_units:
        rec = items.get(u["unit_id"])
        if rec and rec.get("sha1") == u["sha1"] and rec.get("vec_f16"):
            try:
                if use_np:
                    arr = decode_f16_b64_np(rec["vec_f16"])
                    if len(arr) == EMBED_DIMS:
                        dense_vecs[u["unit_id"]] = arr
                else:
                    vec = decode_f16_b64(rec["vec_f16"])
                    if len(vec) == EMBED_DIMS:
                        dense_vecs[u["unit_id"]] = vec
            except Exception:
                pass

    return dense_vecs, state["api_batches"]


def build_tfidf_dicts(docs: list[dict]) -> tuple[list[dict[str, float]], list[str]]:
    n_docs = max(1, len(docs))
    doc_tokens = []
    df: Counter = Counter()
    for d in docs:
        toks = tokenize(d["embed_text"] + " " + " ".join(d["concepts"] * 2))
        tf = Counter(toks)
        doc_tokens.append(tf)
        for term in tf:
            df[term] += 1

    # Prune df < 2 terms from stored sparse vectors while preserving full-vocab L2 norm
    # (mathematically invariant for all off-diagonal dot products, cutting vocab/RAM by 60-80%)
    shared_terms = {t for t, c in df.items() if c >= 2}
    vecs = []
    for tf in doc_tokens:
        total = sum(tf.values()) or 1
        w = {}
        norm_sq = 0.0
        for term, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
            val = (cnt / total) * idf
            norm_sq += val * val
            if term in shared_terms:
                w[term] = val
        norm = math.sqrt(norm_sq) or 1.0
        vecs.append({t: val / norm for t, val in w.items()})
    return vecs, sorted(shared_terms)


def _compute_tfidf_sim_numpy(n_docs: int, tfidf_dicts: list[dict[str, float]], vocab: list[str]):
    if not vocab:
        return np.zeros((n_docs, n_docs), dtype=np.float32)

    vocab_idx = {t: idx for idx, t in enumerate(vocab)}
    if sp_sparse is not None:
        rows, cols, data = [], [], []
        for i, d_tf in enumerate(tfidf_dicts):
            for term, val in d_tf.items():
                j = vocab_idx.get(term)
                if j is not None:
                    rows.append(i)
                    cols.append(j)
                    data.append(val)
        if not data:
            return np.zeros((n_docs, n_docs), dtype=np.float32)
        csr = sp_sparse.csr_matrix((np.array(data, dtype=np.float32), (rows, cols)), shape=(n_docs, len(vocab)))
        tfidf_sim = (csr @ csr.T).toarray().astype(np.float32, copy=False)
        del csr
        np.clip(tfidf_sim, 0.0, 1.0, out=tfidf_sim)
        return tfidf_sim

    # Column-chunked fallback avoids allocating huge dense (n_docs x len(vocab)) arrays
    n_vocab = len(vocab)
    chunk_cols = max(512, min(n_vocab, 4096))
    if n_vocab <= chunk_cols:
        t_mat = np.zeros((n_docs, n_vocab), dtype=np.float32)
        for i, d_tf in enumerate(tfidf_dicts):
            for term, val in d_tf.items():
                t_mat[i, vocab_idx[term]] = val
        tfidf_sim = t_mat @ t_mat.T
        del t_mat
        np.clip(tfidf_sim, 0.0, 1.0, out=tfidf_sim)
        return tfidf_sim

    doc_indexed = [[(vocab_idx[t], v) for t, v in d_tf.items()] for d_tf in tfidf_dicts]
    tfidf_sim = np.zeros((n_docs, n_docs), dtype=np.float32)
    t_chunk = np.zeros((n_docs, chunk_cols), dtype=np.float32)
    for c_start in range(0, n_vocab, chunk_cols):
        c_end = min(n_vocab, c_start + chunk_cols)
        width = c_end - c_start
        buf = t_chunk[:, :width]
        buf.fill(0.0)
        for i, pairs in enumerate(doc_indexed):
            for col, val in pairs:
                if c_start <= col < c_end:
                    buf[i, col - c_start] = val
        tfidf_sim += buf @ buf.T
    del t_chunk
    np.clip(tfidf_sim, 0.0, 1.0, out=tfidf_sim)
    return tfidf_sim


def _compute_tag_sim_numpy(docs: list[dict]):
    n_docs = len(docs)
    tag_df: Counter = Counter()
    doc_sets = [set(d["concepts"]) for d in docs]
    for s in doc_sets:
        for c in s:
            tag_df[c] += 1
    shared_tags = sorted(t for t, cnt in tag_df.items() if cnt >= 2)
    if not shared_tags:
        return np.zeros((n_docs, n_docs), dtype=np.float32)

    tag_idx = {c: idx for idx, c in enumerate(shared_tags)}
    deg = np.array([float(len(s)) for s in doc_sets], dtype=np.float32).reshape(n_docs, 1)

    if sp_sparse is not None:
        rows, cols, data = [], [], []
        for i, s in enumerate(doc_sets):
            for c in s:
                j = tag_idx.get(c)
                if j is not None:
                    rows.append(i)
                    cols.append(j)
                    data.append(1.0)
        c_csr = sp_sparse.csr_matrix((np.array(data, dtype=np.float32), (rows, cols)), shape=(n_docs, len(shared_tags)))
        inter = (c_csr @ c_csr.T).toarray().astype(np.float32, copy=False)
        del c_csr
    else:
        c_mat = np.zeros((n_docs, len(shared_tags)), dtype=np.float32)
        for i, s in enumerate(doc_sets):
            for c in s:
                j = tag_idx.get(c)
                if j is not None:
                    c_mat[i, j] = 1.0
        inter = c_mat @ c_mat.T
        del c_mat

    union = deg + deg.T - inter
    np.divide(inter, np.maximum(union, 1.0), out=inter, where=union > 0.0)
    inter[union <= 0.0] = 0.0
    del union, deg
    return inter


def _expand_bm25f_tokens(tokens: list[str]) -> tuple[list[str], list[str]]:
    orig: list[str] = []
    seen_orig: set[str] = set()
    for t in tokens:
        if t not in seen_orig:
            seen_orig.add(t)
            orig.append(t)
    syns: list[str] = []
    seen_syn: set[str] = set()
    for t in orig:
        for s in BM25F_SYNONYMS.get(t, ()):
            if s not in seen_orig and s not in seen_syn:
                seen_syn.add(s)
                syns.append(s)
    return orig, syns


def build_bm25f_dicts(docs: list[dict]) -> tuple[list[dict[str, float]], list[str]]:
    """
    4-field BM25F weighted sparse vectors matching web/lib/search-core.mjs weights:
    title/archetypes (4.2) > hooks (3.8) > meta/shifts/concepts (2.8) > body/summary (2.0).
    """
    n_docs = max(1, len(docs))
    field_docs: list[dict[str, float]] = []
    df: Counter = Counter()

    raw_lengths: list[int] = []
    parsed_fields: list[tuple[Counter, Counter, Counter, Counter, int]] = []
    for d in docs:
        f_title = Counter(tokenize(f"{d.get('title', '')} {' '.join(d.get('archetypes') or [])}"))
        f_hooks = Counter(tokenize(" ".join(d.get("hooks") or [])))
        f_meta = Counter(tokenize(f"{' '.join(d.get('shifts') or [])} {' '.join(d.get('concepts') or [])} {d.get('outcome_label', '')}"))
        f_body = Counter(tokenize(f"{d.get('summary', '')} {d.get('embed_text', '')[:3000]}"))
        dlen = max(20, sum(f_body.values()) + sum(f_meta.values()) + sum(f_hooks.values()))
        raw_lengths.append(dlen)
        parsed_fields.append((f_title, f_hooks, f_meta, f_body, dlen))
        doc_terms = set(f_title) | set(f_hooks) | set(f_meta) | set(f_body)
        for term in doc_terms:
            df[term] += 1

    avg_len = (sum(raw_lengths) / len(raw_lengths)) if raw_lengths else 280.0
    shared_terms = {t for t, c in df.items() if c >= 2}
    k1 = 1.2

    for f_title, f_hooks, f_meta, f_body, dlen in parsed_fields:
        len_norm = 0.72 + 0.28 * (dlen / max(40.0, avg_len))
        w: dict[str, float] = {}
        norm_sq = 0.0
        doc_terms = set(f_title) | set(f_hooks) | set(f_meta) | set(f_body)
        for term in doc_terms:
            pseudo_tf = (
                4.2 * f_title.get(term, 0)
                + 3.8 * f_hooks.get(term, 0)
                + 2.8 * f_meta.get(term, 0)
                + 2.0 * f_body.get(term, 0)
            )
            if pseudo_tf <= 0.0:
                continue
            tf_sat = (pseudo_tf * (k1 + 1.0)) / (pseudo_tf + k1 * len_norm)
            idf = math.log((n_docs + 1.0) / (df[term] + 0.5)) + 0.5
            val = tf_sat * idf
            norm_sq += val * val
            if term in shared_terms:
                w[term] = val
        norm = math.sqrt(norm_sq) or 1.0
        field_docs.append({t: val / norm for t, val in w.items()})

    return field_docs, sorted(shared_terms)


def _capped_chamfer_scores_from_sim_matrix(
    sims: list[list[float]],
    max_wins_per_doc: int | None = None,
    cardinality_alpha: float = 0.035,
    cardinality_norm: bool = True,
) -> tuple[float, float, float, bool]:
    """
    Capacity-Capped + Boilerplate-Spike-Resilient + Cardinality-Calibrated Multi-Vector MaxSim.
    Returns (chamfer, capped_mean, capped_peak, spike_flagged).
    """
    n_q = len(sims)
    n_doc = len(sims[0]) if n_q else 0
    if n_q == 0 or n_doc == 0:
        return 0.0, 0.0, 0.0, False

    row_top1: list[float] = []
    row_top2_mean: list[float] = []
    unconstrained_wins = [0] * n_doc
    pairs: list[tuple[float, int, int]] = []
    peak_sim = 0.0

    for qi, row in enumerate(sims):
        m1 = 0.0
        m2 = 0.0
        best_di = 0
        for di, raw_v in enumerate(row):
            sim = raw_v if raw_v > 0.0 else 0.0
            if sim > m1:
                m2 = m1
                m1 = sim
                best_di = di
            elif sim > m2:
                m2 = sim
            if n_q >= 2 and n_doc >= 2:
                pairs.append((sim, qi, di))
        row_top1.append(m1)
        row_top2_mean.append(0.5 * (m1 + m2) if n_doc >= 2 else m1)
        unconstrained_wins[best_di] += 1
        if m1 > peak_sim:
            peak_sim = m1

    raw_mean = sum(row_top1) / n_q
    top2_mean = sum(row_top2_mean) / n_q
    max_winner_share = max(unconstrained_wins) / n_q
    spike_flagged = bool(
        (n_q >= 3 and n_doc >= 3 and max_winner_share >= 0.75)
        or (n_q == 2 and n_doc >= 4 and max_winner_share >= 0.99)
    )

    capped_mean = raw_mean
    capped_peak = peak_sim
    if n_q >= 2 and n_doc >= 2:
        cap = max_wins_per_doc if max_wins_per_doc is not None else max(1, math.ceil(n_q / 2))
        pairs.sort(key=lambda x: x[0], reverse=True)
        q_assigned = [False] * n_q
        q_score = [0.0] * n_q
        d_wins = [0] * n_doc
        assigned_cnt = 0
        for sim, qi, di in pairs:
            if q_assigned[qi] or d_wins[di] >= cap:
                continue
            q_assigned[qi] = True
            q_score[qi] = sim
            d_wins[di] += 1
            assigned_cnt += 1
            if assigned_cnt == n_q:
                break
        if assigned_cnt < n_q:
            for qi in range(n_q):
                if not q_assigned[qi]:
                    q_score[qi] = row_top2_mean[qi]
        capped_peak = max(q_score)
        capped_mean = sum(q_score) / n_q
        if spike_flagged:
            capped_mean = 0.55 * capped_mean + 0.45 * top2_mean
            capped_peak = 0.70 * capped_peak + 0.30 * top2_mean

    card_scale = (
        1.0
        if (not cardinality_norm or n_doc <= 8)
        else 1.0 / (1.0 + cardinality_alpha * math.log2(n_doc / 4.0))
    )
    base_capped = (0.45 * capped_peak + 0.55 * capped_mean) if n_q > 1 else capped_peak
    return base_capped * card_scale, capped_mean * card_scale, capped_peak * card_scale, spike_flagged


def compute_similarity_numpy(
    docs: list[dict], dense_vecs: dict
) -> tuple:
    """
    OOM-safe chunked Multi-Vector Chamfer (MaxSim) + 4-Field BM25F + TF-IDF + Concept-Tag similarity.
    Uses np.maximum.reduceat over contiguous doc slices and in-place (N, N) buffers.
    """
    n_docs = len(docs)
    if n_docs == 0:
        return (
            np.zeros((0, 0), dtype=np.float32),
            np.zeros((0, 0), dtype=np.float32),
            np.zeros((0, 0), dtype=bool),
            [],
            np.zeros((0, EMBED_DIMS), dtype=np.float32),
            {},
        )

    tfidf_dicts, vocab = build_tfidf_dicts(docs)
    tfidf_sim = _compute_tfidf_sim_numpy(n_docs, tfidf_dicts, vocab)
    del tfidf_dicts, vocab

    bm25f_dicts, bm_vocab = build_bm25f_dicts(docs)
    bm25f_sim = _compute_tfidf_sim_numpy(n_docs, bm25f_dicts, bm_vocab)
    del bm25f_dicts, bm_vocab

    lex_sim = bm25f_sim * np.float32(0.60)
    lex_sim += tfidf_sim * np.float32(0.40)
    del tfidf_sim, bm25f_sim

    tag_sim = _compute_tag_sim_numpy(docs)

    valid_refs = []
    valid_unit_ids = []
    active_docs = []
    doc_slices: dict[int, tuple[int, int]] = {}

    for d_idx, d in enumerate(docs):
        start_u = len(valid_refs)
        for uid in d["unit_ids"]:
            vec = dense_vecs.get(uid)
            if vec is not None and len(vec) == EMBED_DIMS:
                valid_refs.append(vec)
                valid_unit_ids.append(uid)
        end_u = len(valid_refs)
        if end_u > start_u:
            active_docs.append(d_idx)
            doc_slices[d_idx] = (start_u, end_u)

    gem_peak = np.full((n_docs, n_docs), -1.0, dtype=np.float32)
    dir_chamfer = np.full((n_docs, n_docs), -1.0, dtype=np.float32)

    m_units = len(valid_refs)
    u_mat = np.zeros((0, EMBED_DIMS), dtype=np.float32)
    if m_units > 0 and active_docs:
        u_mat = np.empty((m_units, EMBED_DIMS), dtype=np.float32)
        for idx, vec in enumerate(valid_refs):
            u_mat[idx] = vec
        del valid_refs
        np.nan_to_num(u_mat, copy=False, nan=0.0, posinf=0.0, neginf=0.0)
        norms = np.linalg.norm(u_mat, axis=1, keepdims=True)
        norms = np.where(norms > 1e-8, norms, 1.0)
        u_mat /= norms
        del norms

        doc_starts = np.array([doc_slices[d_idx][0] for d_idx in active_docs], dtype=np.int64)
        doc_spans = np.array(
            [doc_slices[d_idx][1] - doc_slices[d_idx][0] for d_idx in active_docs],
            dtype=np.float32,
        )
        card_scales = np.where(
            doc_spans > 8.0,
            1.0 / (1.0 + np.float32(0.035) * np.log2(np.maximum(doc_spans, np.float32(4.0)) / np.float32(4.0))),
            np.float32(1.0),
        ).astype(np.float32)
        active_arr = np.array(active_docs, dtype=np.int64)

        batch_start = 0
        while batch_start < len(active_docs):
            batch_docs = []
            unit_count = 0
            while batch_start < len(active_docs):
                d_i = active_docs[batch_start]
                s_i, e_i = doc_slices[d_i]
                span = e_i - s_i
                if batch_docs and unit_count + span > 512:
                    break
                batch_docs.append((d_i, s_i, e_i))
                unit_count += span
                batch_start += 1
                if unit_count >= 384:
                    break

            u_lo = batch_docs[0][1]
            u_hi = batch_docs[-1][2]
            sub_sim = u_mat[u_lo:u_hi] @ u_mat.T
            np.clip(sub_sim, 0.0, 1.0, out=sub_sim)
            u_to_doc_max = np.maximum.reduceat(sub_sim, doc_starts, axis=1)
            del sub_sim

            for d_i, s_i, e_i in batch_docs:
                block = u_to_doc_max[s_i - u_lo : e_i - u_lo]
                dir_chamfer[d_i, active_arr] = block.mean(axis=0) * card_scales
                gem_peak[d_i, active_arr] = block.max(axis=0) * card_scales
            del u_to_doc_max
    else:
        del valid_refs

    has_both = (gem_peak >= 0.0) & (gem_peak.T >= 0.0)
    np.maximum(gem_peak, 0.0, out=gem_peak)
    np.maximum(gem_peak, gem_peak.T, out=gem_peak)

    sym_chamfer = np.zeros((n_docs, n_docs), dtype=np.float32)
    np.add(dir_chamfer, dir_chamfer.T, out=sym_chamfer)
    sym_chamfer *= 0.5
    sym_chamfer[~has_both] = 0.0

    subset_chamfer = np.maximum(dir_chamfer, dir_chamfer.T)
    subset_chamfer[~has_both] = 0.0
    del dir_chamfer

    # Sparse fallback base: 0.85 * lex_sim (BM25F+TFIDF) + 0.15 * tag_sim
    fallback_mat = lex_sim * np.float32(0.85)
    fallback_mat += tag_sim * np.float32(0.15)
    np.clip(fallback_mat, 0.0, 1.0, out=fallback_mat)

    # Dense base lexical add-on: 0.12 * lex_sim + 0.08 * tag_sim
    lex_addon = lex_sim * np.float32(0.12)
    del lex_sim
    lex_addon += tag_sim * np.float32(0.08)
    del tag_sim

    # cluster_mat = 0.80 * (0.50 * gem_peak + 0.50 * sym_chamfer) + lex_addon
    cluster_mat = gem_peak * np.float32(0.40)
    cluster_mat += sym_chamfer * np.float32(0.40)
    cluster_mat += lex_addon
    np.clip(cluster_mat, 0.0, 1.0, out=cluster_mat)
    cluster_mat[~has_both] = fallback_mat[~has_both]

    # neighbor_mat = 0.80 * (0.55 * gem_peak + 0.30 * subset_chamfer + 0.15 * sym_chamfer) + lex_addon
    neighbor_mat = gem_peak
    neighbor_mat *= np.float32(0.44)
    neighbor_mat += subset_chamfer * np.float32(0.24)
    neighbor_mat += sym_chamfer * np.float32(0.12)
    neighbor_mat += lex_addon
    del subset_chamfer, sym_chamfer, lex_addon
    np.clip(neighbor_mat, 0.0, 1.0, out=neighbor_mat)
    neighbor_mat[~has_both] = fallback_mat[~has_both]
    del fallback_mat

    np.fill_diagonal(neighbor_mat, 1.0)
    np.fill_diagonal(cluster_mat, 1.0)
    return neighbor_mat, cluster_mat, has_both, valid_unit_ids, u_mat, doc_slices


def find_best_matched_unit_numpy(
    d_i: int, d_j: int, u_mat, doc_slices: dict[int, tuple[int, int]], valid_unit_ids: list[str]
) -> str:
    if u_mat is None or d_i not in doc_slices or d_j not in doc_slices:
        return ""
    s_i, e_i = doc_slices[d_i]
    s_j, e_j = doc_slices[d_j]
    sub = u_mat[s_i:e_i] @ u_mat[s_j:e_j].T
    best_j_local = int(np.unravel_index(np.argmax(sub), sub.shape)[1])
    return valid_unit_ids[s_j + best_j_local]


def compute_similarity_pure(docs: list[dict], dense_vecs: dict) -> tuple:
    n_docs = len(docs)
    tfidf_dicts, _ = build_tfidf_dicts(docs)
    bm25f_dicts, _ = build_bm25f_dicts(docs)

    def cos_sp(a: dict, b: dict) -> float:
        if not a or not b:
            return 0.0
        if len(a) > len(b):
            a, b = b, a
        return sum(val * b.get(k, 0.0) for k, val in a.items())

    neighbor_mat = [[0.0] * n_docs for _ in range(n_docs)]
    cluster_mat = [[0.0] * n_docs for _ in range(n_docs)]
    has_both = [[False] * n_docs for _ in range(n_docs)]
    best_uid_map: dict[tuple[int, int], str] = {}
    concept_sets = [set(d["concepts"]) for d in docs]

    for i in range(n_docs):
        sa = concept_sets[i]
        u1_list = [(u, dense_vecs[u]) for u in docs[i]["unit_ids"] if u in dense_vecs]
        for j in range(i, n_docs):
            if i == j:
                neighbor_mat[i][j] = cluster_mat[i][j] = 1.0
                continue
            tf_sim = cos_sp(tfidf_dicts[i], tfidf_dicts[j])
            bm_sim = cos_sp(bm25f_dicts[i], bm25f_dicts[j])
            lex_sim = 0.60 * bm_sim + 0.40 * tf_sim
            sb = concept_sets[j]
            tag_sim = (len(sa & sb) / len(sa | sb)) if (sa and sb) else 0.0
            u2_list = [(u, dense_vecs[u]) for u in docs[j]["unit_ids"] if u in dense_vecs]

            if u1_list and u2_list:
                sims = [[max(0.0, cosine_dense_py(v1, v2)) for _, v2 in u2_list] for _, v1 in u1_list]
                _, dir_ij, peak_ij, _ = _capped_chamfer_scores_from_sim_matrix(sims)
                sims_t = [[sims[r][c] for r in range(len(u1_list))] for c in range(len(u2_list))]
                _, dir_ji, peak_ji, _ = _capped_chamfer_scores_from_sim_matrix(sims_t)
                peak = max(peak_ij, peak_ji)
                sym_c = 0.5 * (dir_ij + dir_ji)
                sub_c = max(dir_ij, dir_ji)

                n_gem = 0.55 * peak + 0.30 * sub_c + 0.15 * sym_c
                c_gem = 0.50 * peak + 0.50 * sym_c
                neighbor_mat[i][j] = neighbor_mat[j][i] = min(1.0, 0.80 * n_gem + 0.12 * lex_sim + 0.08 * tag_sim)
                cluster_mat[i][j] = cluster_mat[j][i] = min(1.0, 0.80 * c_gem + 0.12 * lex_sim + 0.08 * tag_sim)
                has_both[i][j] = has_both[j][i] = True

                best_r, best_c = 0, 0
                best_v = -1.0
                for r_i, row in enumerate(sims):
                    for c_i, val in enumerate(row):
                        if val > best_v:
                            best_v, best_r, best_c = val, r_i, c_i
                best_uid_map[(i, j)] = u2_list[best_c][0]
                best_uid_map[(j, i)] = u1_list[best_r][0]
            else:
                sc = min(1.0, 0.85 * lex_sim + 0.15 * tag_sim)
                neighbor_mat[i][j] = neighbor_mat[j][i] = cluster_mat[i][j] = cluster_mat[j][i] = sc

    return neighbor_mat, cluster_mat, has_both, best_uid_map


def cluster_documents(docs: list[dict], score_mat, mostly_dense: bool) -> list[dict]:
    type_priority = {
        "chat": 3,
        "topic_mastery": 2,
        "core": 1,
        "kb_pattern": 1,
        "kb": 0,
    }
    order = sorted(
        range(len(docs)),
        key=lambda idx: (
            type_priority.get(docs[idx]["doc_type"], 0),
            docs[idx]["date"],
            docs[idx]["doc_id"],
        ),
        reverse=True,
    )
    clusters = []
    max_cluster_size = 12
    sim_threshold = 0.68 if mostly_dense else 0.24

    for idx in order:
        best_cl = -1
        best_sim = 0.0
        for cl_i, cl in enumerate(clusters):
            members_idx = cl["members"]
            if len(members_idx) >= max_cluster_size:
                continue
            sim = sum(float(score_mat[idx][m_idx]) for m_idx in members_idx) / len(members_idx)
            if sim >= sim_threshold and sim > best_sim:
                best_sim = sim
                best_cl = cl_i

        if best_cl >= 0:
            clusters[best_cl]["members"].append(idx)
        else:
            clusters.append({"members": [idx]})

    grouped_clusters: list[tuple[list[dict], bool]] = []
    singletons: list[dict] = []
    for cl in clusters:
        if len(cl["members"]) >= 2:
            grouped_clusters.append(([docs[i] for i in cl["members"]], False))
        else:
            singletons.extend([docs[i] for i in cl["members"]])

    if singletons:
        by_subj = defaultdict(list)
        for s in singletons:
            by_subj[s["subject"]].append(s)
        for subj_key in sorted(by_subj.keys()):
            members = by_subj[subj_key]
            for i in range(0, len(members), max_cluster_size):
                grouped_clusters.append((members[i : i + max_cluster_size], True))

    labeled = []
    used_slugs = set()
    for idx, (members, is_fallback) in enumerate(grouped_clusters, 1):
        concept_counts: Counter = Counter()
        subjects: Counter = Counter()
        for m in members:
            subjects[m["subject"]] += 1
            for c in m["concepts"]:
                concept_counts[c] += 1

        top_terms = [w for w, _ in concept_counts.most_common(3)]
        if not top_terms:
            title_tokens: Counter = Counter()
            for m in members:
                for tok in tokenize(m["title"]):
                    title_tokens[tok] += 1
            top_terms = [w for w, _ in title_tokens.most_common(3)] or [members[0]["subject"]]

        if is_fallback:
            subj_label = members[0]["subject"].replace("-", " ").title()
            label = f"{subj_label} · Unclustered"
            base_slug = re.sub(r"[^a-z0-9]+", "-", f"{members[0]['subject']}-unclustered").strip("-")
        else:
            label = " / ".join(t.replace("-", " ").title() for t in top_terms)
            base_slug = re.sub(r"[^a-z0-9]+", "-", "-".join(top_terms).lower()).strip("-") or f"cluster-{idx}"

        slug = base_slug or f"cluster-{idx}"
        n = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{n}"
            n += 1
        used_slugs.add(slug)

        labeled.append({
            "cluster_id": "",
            "slug": slug,
            "label": label,
            "subjects": sorted(subjects.keys()),
            "concepts": [w for w, _ in concept_counts.most_common(8)],
            "doc_ids": [m["doc_id"] for m in members],
            "size": len(members),
            "is_fallback_bucket": is_fallback,
        })

    labeled.sort(key=lambda c: (not c["is_fallback_bucket"], c["size"]), reverse=True)
    for idx, cl in enumerate(labeled, 1):
        cl["cluster_id"] = f"c{idx:03d}"
    return labeled


def _active_semantic_clusters(clusters: list[dict]) -> list[dict]:
    return [c for c in clusters if c["size"] >= 2 and not c.get("is_fallback_bucket")][:8]


def compute_synthesis_hash(
    clusters: list[dict], doc_map: dict, chats_journal: dict[str, dict] | None = None
) -> str:
    active = _active_semantic_clusters(clusters)
    payload = []
    for c in active:
        doc_entries = []
        for did in sorted(c["doc_ids"]):
            if did not in doc_map:
                continue
            shift_sig = ""
            if chats_journal:
                jrec = chats_journal.get(did, {})
                shifts = jrec.get("thought_shifts") or []
                if shifts:
                    shift_sig = sha1_text(json.dumps(shifts[:4], sort_keys=True))[:12]
            doc_entries.append((did, doc_map[did]["sha1"], shift_sig))
        payload.append({"docs": doc_entries})
    return sha1_text(json.dumps(payload, sort_keys=True))


def _existing_synthesis_is_llm() -> bool:
    if not SYNTHESIS_PATH.exists():
        return False
    txt = read_text_safe(SYNTHESIS_PATH)
    return "| Engine:" in txt and "| Deterministic Semantic Summary |" not in txt


def synthesize_clusters(
    clusters: list[dict],
    doc_map: dict,
    chats_journal: dict[str, dict],
    api_key: str | GeminiKeyRing,
    prev_graph: dict,
    quota_state: dict,
    synth_specs: list[tuple[str, str]],
) -> tuple[str | None, str, str]:
    key_ring = GeminiKeyRing.coerce(api_key)
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = _active_semantic_clusters(clusters)
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    synth_hash = compute_synthesis_hash(clusters, doc_map, chats_journal)

    prev_mode = prev_graph.get("synthesis_mode")
    if prev_mode is None:
        prev_mode = "llm" if _existing_synthesis_is_llm() else "fallback"

    if (
        SYNTHESIS_PATH.exists()
        and prev_graph.get("synthesis_hash") == synth_hash
        and os.environ.get("FORCE_SYNTHESIS", "0") != "1"
        and (prev_mode == "llm" or not enabled or not key_ring.has_usable_keys() or not active)
    ):
        print("[INFO] Cluster hash unchanged; reusing cached Semantic Synthesis.md (0 RPD spent).")
        return None, synth_hash, prev_mode

    if not active:
        return (
            "# Cross-URL Semantic Synthesis (Study Subjects)\n\n"
            f"> Updated `{now_str}` — Waiting for 2+ semantically connected study chats (`maths`, `reasoning`, `english`, `GA`, `kb`) to form active clusters.\n",
            synth_hash,
            "empty",
        )

    attempted_llm = False
    if enabled and key_ring.has_usable_keys():
        blocks = []
        for cl in active:
            member_notes = []
            for did in cl["doc_ids"][:8]:
                d = doc_map[did]
                jrec = chats_journal.get(did, {})
                shifts = "; ".join(
                    f"{ts.get('habit', '')} -> {ts.get('trigger', '')}"
                    for ts in (jrec.get("thought_shifts") or [])[:2]
                    if isinstance(ts, dict)
                )
                shift_str = f" | Shifts: {shifts}" if shifts else ""
                member_notes.append(f"- [{d['subject']}] {d['title']}: {d['summary'][:200]}{shift_str}")
            blocks.append(
                f"CLUSTER: {cl['label']} (slug: {cl['slug']}, subjects: {', '.join(cl['subjects'])})\n"
                + "\n".join(member_notes)
            )

        prompt = (
            "Synthesize cross-chat study & cognitive patterns for an SBI PO / Banking aspirant.\n"
            "For each cluster below, write concise cross-URL insights: "
            "(1) common concept thread across subjects/dates, "
            "(2) shared thought-process bottlenecks or recurring traps, and "
            "(3) one concrete 5-second mental trigger / drill.\n"
            "Format cleanly in Markdown with ## headings per cluster (keep total under 2,600 words).\n\n"
            + "\n\n".join(blocks)
        )

        for model, thinking_lvl in synth_specs:
            if quota_state.get("exhausted", {}).get(model) or key_ring.is_model_overloaded(model):
                continue
            candidate_indices = key_ring.iter_candidate_indices(model)
            if not candidate_indices:
                continue
            attempted_llm = True
            model_overloaded = False
            model_overload_retried = False
            for k_pos, key_idx in enumerate(candidate_indices):
                cur_key = key_ring.key_at(key_idx)
                endpoint_urls = build_generate_content_urls(model, cur_key)
                endpoint_idx = 0
                use_thinking = True
                for attempt in range(4):
                    url = endpoint_urls[endpoint_idx]
                    payload: dict = {"contents": [{"role": "user", "parts": [{"text": prompt}]}]}
                    if use_thinking and thinking_lvl:
                        payload["generationConfig"] = {"thinkingConfig": {"thinkingLevel": thinking_lvl}}
                    body = json.dumps(payload).encode("utf-8")
                    req = urllib.request.Request(
                        url,
                        data=body,
                        headers={
                            "Content-Type": "application/json",
                            "x-goog-api-key": cur_key,
                        },
                        method="POST",
                    )
                    try:
                        with urllib.request.urlopen(req, timeout=120) as resp:
                            raw = json.loads(resp.read().decode("utf-8"))
                        key_ring.mark_success(key_idx, model)
                        record_quota_hit(quota_state, model, exhausted=False, count=1)
                        cands = raw.get("candidates") or []
                        parts = (cands[0].get("content") or {}).get("parts") if cands else []
                        text_parts = [p["text"].strip() for p in (parts or []) if p.get("text") and not p.get("thought")]
                        txt = "\n\n".join(tp for tp in text_parts if tp)
                        if not txt and parts:
                            txt = "\n\n".join((p.get("text") or "").strip() for p in parts if p.get("text"))
                        if txt:
                            engine_lbl = f"{model}:{thinking_lvl.lower()}" if (use_thinking and thinking_lvl) else model
                            out_md = (
                                "# Cross-URL Semantic Synthesis (Study Subjects)\n\n"
                                f"> Updated `{now_str}` | Engine: `{engine_lbl}` | Clusters Synthesized: {len(active)}\n\n"
                                + txt
                            )
                            if len(out_md) > MAX_SYNTHESIS_CHARS:
                                out_md = out_md[: MAX_SYNTHESIS_CHARS - 20].rstrip() + "\n"
                            return out_md.rstrip() + "\n", synth_hash, "llm"
                        break
                    except urllib.error.HTTPError as e:
                        err_txt = e.read().decode("utf-8", errors="ignore")
                        print(f"[WARN] Synthesis model {model} ({thinking_lvl}, {key_ring.label(key_idx)}) HTTP {e.code}: {err_txt[:220]}")
                        if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                            endpoint_idx += 1
                            continue
                        if is_auth_or_key_error(e.code, err_txt):
                            key_ring.mark_auth_failed(key_idx)
                            if key_ring.all_auth_failed():
                                model_overloaded = True
                            break
                        if e.code == 404:
                            if is_vertex_express_key(cur_key) and any(
                                not is_vertex_express_key(key_ring.key_at(i))
                                for i in candidate_indices[k_pos + 1 :]
                            ):
                                break
                            model_overloaded = True
                            break
                        if e.code == 400 and use_thinking and "thinking" in err_txt.lower():
                            use_thinking = False
                            continue
                        if e.code == 429:
                            if is_daily_quota_error(err_txt):
                                all_done = key_ring.mark_model_exhausted(key_idx, model)
                                if all_done:
                                    record_quota_hit(quota_state, model, exhausted=True, count=0)
                                break
                            delay = _parse_retry_delay(err_txt, e.headers, default=12.0)
                            if k_pos + 1 < len(candidate_indices):
                                key_ring.mark_cooldown(key_idx, model, delay)
                                break
                            if attempt == 0:
                                time.sleep(delay)
                                continue
                        if is_model_overload_error(e.code, err_txt):
                            if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                                break
                            if not model_overload_retried:
                                model_overload_retried = True
                                time.sleep(2.0 if model == "gemini-4-hydrogen" else 3.0)
                                continue
                            key_ring.mark_model_overload(model, 120.0)
                            model_overloaded = True
                            break
                        break
                    except Exception as e:
                        print(f"[WARN] Synthesis model {model} ({key_ring.label(key_idx)}) failed: {e}")
                        break
                if model_overloaded:
                    break

    # Do not overwrite an existing LLM synthesis when transient API errors prevent regeneration
    if attempted_llm and _existing_synthesis_is_llm():
        print("[WARN] Keeping existing LLM Semantic Synthesis.md after API failure; will retry next run.")
        return None, "", "preserved_on_error"

    lines = [
        "# Cross-URL Semantic Synthesis (Study Subjects)",
        "",
        f"> Updated `{now_str}` | Deterministic Semantic Summary | Active Clusters: {len(active)}",
        "",
    ]
    for cl in active:
        lines.append(f"## {cl['label']}")
        lines.append(f"- **Cross-Subject Scope:** {', '.join(cl['subjects'])} ({cl['size']} linked docs)")
        lines.append(f"- **Core Concepts:** {', '.join(cl['concepts'][:6])}")
        for did in cl["doc_ids"][:5]:
            d = doc_map[did]
            lines.append(f"  - `{d['doc_id']}` — {d['summary'][:160]}")
        lines.append("")
    out_md = "\n".join(lines)
    if len(out_md) > MAX_SYNTHESIS_CHARS:
        out_md = out_md[: MAX_SYNTHESIS_CHARS - 20].rstrip() + "\n"

    # Keep synthesis_hash empty when API key was missing or LLM failed so next run retries LLM
    out_hash = synth_hash if not enabled else ""
    out_mode = "deterministic_disabled" if not enabled else "fallback"
    return out_md, out_hash, out_mode


def compute_compendium_chapter_neighbors(
    docs: list[dict],
    embed_units: list[dict],
    dense_vecs: dict,
    unit_labels: dict[str, str],
    u_mat,
    doc_slices: dict[int, tuple[int, int]],
    valid_unit_ids: list[str],
) -> dict[str, list[dict]]:
    """Compute per-chapter cross-doc neighbors for compendiums without collapsing all chapters into 5 links."""
    chapters: dict[tuple[str, int], list[dict]] = defaultdict(list)
    for u in embed_units:
        ch_n = int(u.get("seg_idx", 0) or 0)
        if u.get("facet") == "chapter" and ch_n > 0:
            chapters[(u["doc_id"], ch_n)].append(u)
    if not chapters:
        return {}

    tfidf_dicts, _ = build_tfidf_dicts(docs)
    n_docs = len(docs)
    df_doc: Counter = Counter()
    for d in docs:
        for t in set(tokenize(d["embed_text"])):
            df_doc[t] += 1

    uid_to_mat_idx = {uid: idx for idx, uid in enumerate(valid_unit_ids)}
    active_docs = sorted(doc_slices.keys())
    doc_starts = np.array([doc_slices[d_idx][0] for d_idx in active_docs], dtype=np.int64) if (np is not None and active_docs) else None

    out: dict[str, list[dict]] = {}
    for (doc_id, ch_n), ch_units in sorted(chapters.items()):
        ch_text = "\n".join(u.get("text", "") for u in ch_units[:8])
        ch_toks = Counter(tokenize(ch_text))
        ch_tot = sum(ch_toks.values()) or 1
        ch_tf: dict[str, float] = {}
        ch_norm_sq = 0.0
        for t, cnt in ch_toks.items():
            if df_doc[t] <= 0:
                continue
            idf = math.log((1.0 + n_docs) / (1.0 + df_doc[t])) + 1.0
            val = (cnt / ch_tot) * idf
            ch_norm_sq += val * val
            ch_tf[t] = val
        ch_norm = math.sqrt(ch_norm_sq) or 1.0
        ch_tf = {t: v / ch_norm for t, v in ch_tf.items()}

        def sparse_sim(j: int) -> float:
            b = tfidf_dicts[j]
            if not ch_tf or not b:
                return 0.0
            return sum(v * b.get(k, 0.0) for k, v in ch_tf.items())

        ch_mat_idxs = [uid_to_mat_idx[u["unit_id"]] for u in ch_units if u["unit_id"] in uid_to_mat_idx]
        scored: list[tuple[float, int, str, bool]] = []

        if np is not None and u_mat is not None and doc_starts is not None and ch_mat_idxs:
            sub = u_mat[ch_mat_idxs] @ u_mat.T
            np.clip(sub, 0.0, 1.0, out=sub)
            block_max = np.maximum.reduceat(sub, doc_starts, axis=1)
            ch_dir = block_max.mean(axis=0)
            ch_peak = block_max.max(axis=0)
            for pos, d_j in enumerate(active_docs):
                d2 = docs[d_j]
                if d2["doc_id"] == doc_id:
                    continue
                dense_sc = 0.55 * float(ch_peak[pos]) + 0.45 * float(ch_dir[pos])
                raw_sim = round(min(1.0, 0.85 * dense_sc + 0.15 * sparse_sim(d_j)), 4)
                if raw_sim < 0.54:
                    continue
                s_j, e_j = doc_slices[d_j]
                best_col = int(np.unravel_index(np.argmax(sub[:, s_j:e_j]), (len(ch_mat_idxs), e_j - s_j))[1])
                scored.append((raw_sim, d_j, valid_unit_ids[s_j + best_col], True))
        else:
            ch_dense = [(u["unit_id"], dense_vecs[u["unit_id"]]) for u in ch_units if u["unit_id"] in dense_vecs]
            for d_j, d2 in enumerate(docs):
                if d2["doc_id"] == doc_id:
                    continue
                u2_list = [(u, dense_vecs[u]) for u in d2["unit_ids"] if u in dense_vecs]
                if ch_dense and u2_list:
                    sims = [[max(0.0, cosine_dense_py(v1, v2)) for _, v2 in u2_list] for _, v1 in ch_dense]
                    row_max = [max(r) for r in sims]
                    dense_sc = 0.55 * max(row_max) + 0.45 * (sum(row_max) / len(row_max))
                    raw_sim = round(min(1.0, 0.85 * dense_sc + 0.15 * sparse_sim(d_j)), 4)
                    if raw_sim < 0.54:
                        continue
                    best_c = max(range(len(u2_list)), key=lambda c: max(sims[r][c] for r in range(len(ch_dense))))
                    scored.append((raw_sim, d_j, u2_list[best_c][0], True))
                else:
                    raw_sim = round(min(1.0, sparse_sim(d_j)), 4)
                    if raw_sim >= 0.16:
                        scored.append((raw_sim, d_j, "", False))

        scored.sort(key=lambda x: x[0], reverse=True)
        ch_subj = ch_units[0].get("subject", "general-awareness")
        ch_links: list[dict] = []
        for raw_sim, d_j, matched_uid, used_dense in scored[:4]:
            d2 = docs[d_j]
            matched_lbl = unit_labels.get(matched_uid, "")
            disp_title = f"{d2['title']} · {matched_lbl}" if matched_lbl else d2["title"]
            ch_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "exam": d2["exam"],
                "subject": d2["subject"],
                "topic_slug": d2["topic_slug"],
                "title": disp_title,
                "matched_unit_id": matched_uid,
                "matched_label": matched_lbl,
                "score": raw_sim,
                "shared_concepts": sorted(set(tokenize(ch_units[0].get("turn_range", ""))) & set(d2["concepts"]))[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": "gemini2+chamfer" if used_dense else "tfidf",
                "chapter_subject": ch_subj,
            })
        out[f"{doc_id}#ch{ch_n:02d}"] = ch_links
    return out


def _call_flash_lite_json(
    prompt: str,
    response_schema: dict,
    api_key: str | GeminiKeyRing,
    quota_state: dict,
    model: str = FINAL_FILTER_MODEL,
    thinking_lvl: str = FINAL_FILTER_LEVEL,
    timeout_sec: int = 45,
) -> tuple[dict | None, bool]:
    """Call gemini-3.5-flash-lite @ HIGH with structured JSON output and GeminiKeyRing rotation."""
    key_ring = GeminiKeyRing.coerce(api_key)
    if (
        not key_ring.has_usable_keys()
        or quota_state.get("exhausted", {}).get(model)
        or key_ring.is_model_overloaded(model)
    ):
        return None, False

    candidate_indices = key_ring.iter_candidate_indices(model)
    if not candidate_indices:
        return None, False

    attempted = False
    for k_pos, key_idx in enumerate(candidate_indices):
        cur_key = key_ring.key_at(key_idx)
        endpoint_urls = build_generate_content_urls(model, cur_key)
        endpoint_idx = 0
        use_thinking = bool(thinking_lvl)
        for attempt in range(3):
            url = endpoint_urls[endpoint_idx]
            gen_cfg: dict = {
                "responseMimeType": "application/json",
                "responseSchema": response_schema,
            }
            if use_thinking and thinking_lvl:
                gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_lvl}
            payload = {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": gen_cfg,
            }
            body = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(
                url,
                data=body,
                headers={"Content-Type": "application/json", "x-goog-api-key": cur_key},
                method="POST",
            )
            attempted = True
            try:
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                key_ring.mark_success(key_idx, model)
                record_quota_hit(quota_state, model, exhausted=False, count=1)
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                txt = "".join(
                    (p.get("text") or "") for p in (parts or []) if p.get("text") and not p.get("thought")
                ).strip()
                if not txt and parts:
                    txt = "".join((p.get("text") or "") for p in parts if p.get("text")).strip()
                if txt:
                    return json.loads(txt), attempted
                return None, attempted
            except urllib.error.HTTPError as e:
                err_txt = e.read().decode("utf-8", errors="ignore")
                if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                    endpoint_idx += 1
                    continue
                if is_auth_or_key_error(e.code, err_txt):
                    key_ring.mark_auth_failed(key_idx)
                    if key_ring.all_auth_failed():
                        return None, attempted
                    break
                if e.code == 400 and use_thinking and "thinking" in err_txt.lower():
                    use_thinking = False
                    continue
                if e.code == 429:
                    if is_daily_quota_error(err_txt):
                        all_done = key_ring.mark_model_exhausted(key_idx, model)
                        if all_done:
                            record_quota_hit(quota_state, model, exhausted=True, count=0)
                        break
                    delay = _parse_retry_delay(err_txt, e.headers, default=8.0)
                    if k_pos + 1 < len(candidate_indices):
                        key_ring.mark_cooldown(key_idx, model, delay)
                        break
                    if attempt == 0:
                        time.sleep(min(delay, 15.0))
                        continue
                if is_model_overload_error(e.code, err_txt):
                    key_ring.mark_model_overload(model, 120.0)
                    return None, attempted
                break
            except Exception as e:
                print(f"[WARN] Final filter {model} ({key_ring.label(key_idx)}) failed: {e}")
                break
    return None, attempted


def filter_borderline_pairs_with_gemini(
    neighbors: dict[str, list[dict]],
    duplicates: list[dict],
    doc_map: dict[str, dict],
    api_key: str | GeminiKeyRing,
    prev_graph: dict,
    quota_state: dict,
) -> tuple[dict[str, list[dict]], list[dict], dict[str, dict], dict]:
    """
    Conditionally invoke gemini-3.5-flash-lite @ HIGH ONLY on uncached grey-zone semantic pairs:
      - Neighbor links with GREY_NEIGHBOR_LOW <= score < GREY_NEIGHBOR_HIGH
      - Duplicate candidates with GREY_DUP_LOW <= score < GREY_DUP_HIGH
    Decisive high-confidence links cost 0 API calls; cached verdicts cost 0 API calls.
    """
    enabled = os.environ.get("ENABLE_FINAL_FILTER", "1").strip() == "1"
    key_ring = GeminiKeyRing.coerce(api_key)
    prev_cache = prev_graph.get("filter_cache") if isinstance(prev_graph, dict) else {}
    filter_cache: dict[str, dict] = {
        k: v for k, v in (prev_cache or {}).items() if isinstance(v, dict) and v.get("verdict")
    }

    def make_pair_hash(kind: str, a_id: str, b_id: str) -> str:
        c1, c2 = (a_id, b_id) if a_id <= b_id else (b_id, a_id)
        s1 = (doc_map.get(c1) or {}).get("sha1", "")
        s2 = (doc_map.get(c2) or {}).get("sha1", "")
        return sha1_text(f"{kind}|{c1}:{s1}|{c2}:{s2}|{FINAL_FILTER_MODEL}")[:16]

    candidates: list[dict] = []
    seen_hashes: set[str] = set()

    for doc_id, nb_list in neighbors.items():
        d1 = doc_map.get(doc_id)
        if not d1:
            continue
        for nb in nb_list:
            sc = float(nb.get("score", 0.0) or 0.0)
            target_id = nb.get("doc_id", "")
            d2 = doc_map.get(target_id)
            if not d2:
                continue
            if GREY_NEIGHBOR_LOW <= sc < GREY_NEIGHBOR_HIGH:
                ph = make_pair_hash("neighbor", doc_id, target_id)
                if ph not in seen_hashes:
                    seen_hashes.add(ph)
                    candidates.append({
                        "pair_id": ph,
                        "kind": "neighbor",
                        "a": doc_id,
                        "b": target_id,
                        "score": sc,
                        "shared": nb.get("shared_concepts", []),
                        "dist_mid": abs(sc - 0.56),
                    })

    for dup in duplicates:
        sc = float(dup.get("score", 0.0) or 0.0)
        a_id, b_id = dup.get("a", ""), dup.get("b", "")
        if a_id in doc_map and b_id in doc_map and (GREY_DUP_LOW <= sc < GREY_DUP_HIGH):
            ph = make_pair_hash("duplicate", a_id, b_id)
            if ph not in seen_hashes:
                seen_hashes.add(ph)
                candidates.append({
                    "pair_id": ph,
                    "kind": "duplicate",
                    "a": a_id,
                    "b": b_id,
                    "score": sc,
                    "shared": dup.get("shared_concepts", []),
                    "dist_mid": abs(sc - DUPLICATE_THRESHOLD),
                })

    candidates.sort(key=lambda c: (c["kind"] == "duplicate", -c["dist_mid"], -c["score"]), reverse=True)
    capped_candidates = candidates[:MAX_FINAL_FILTER_PAIRS]

    cache_hits = 0
    uncached: list[dict] = []
    for c in capped_candidates:
        if c["pair_id"] in filter_cache:
            cache_hits += 1
        else:
            uncached.append(c)

    api_calls = 0
    if enabled and uncached and key_ring.has_usable_keys():
        schema = {
            "type": "OBJECT",
            "properties": {
                "verdicts": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "pair_id": {"type": "STRING"},
                            "verdict": {"type": "STRING", "enum": ["keep", "bottleneck_link", "drop"]},
                            "reason": {"type": "STRING"},
                        },
                        "required": ["pair_id", "verdict"],
                    },
                }
            },
            "required": ["verdicts"],
        }
        for start in range(0, len(uncached), 12):
            batch = uncached[start : start + 12]
            lines = [
                "You are a precision semantic-graph verifier for an SBI PO study KB.",
                "For each borderline pair below, decide whether the two docs share a REAL conceptual/methodological or cognitive-bottleneck link (`keep` or `bottleneck_link`) vs accidental keyword overlap (`drop`).",
                "",
            ]
            for item in batch:
                da = doc_map[item["a"]]
                db = doc_map[item["b"]]
                lines.append(
                    f"- pair_id={item['pair_id']} | kind={item['kind']} | sim={item['score']:.3f} | shared={','.join(item['shared'][:4])}\n"
                    f"  A: [{da['subject']}] {da['title']} | outcome={da.get('outcome_label') or '-'} | arch={','.join(da.get('archetypes', [])[:3])} | {da.get('summary', '')[:130]}\n"
                    f"  B: [{db['subject']}] {db['title']} | outcome={db.get('outcome_label') or '-'} | arch={','.join(db.get('archetypes', [])[:3])} | {db.get('summary', '')[:130]}"
                )
            parsed, did_call = _call_flash_lite_json(
                "\n".join(lines), schema, key_ring, quota_state, FINAL_FILTER_MODEL, FINAL_FILTER_LEVEL
            )
            if did_call:
                api_calls += 1
            if not isinstance(parsed, dict):
                break
            now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            for v in parsed.get("verdicts") or []:
                pid = str(v.get("pair_id", "")).strip()
                verdict = str(v.get("verdict", "")).strip()
                if pid and verdict in {"keep", "bottleneck_link", "drop"}:
                    filter_cache[pid] = {
                        "verdict": verdict,
                        "reason": str(v.get("reason", ""))[:120],
                        "model": FINAL_FILTER_MODEL,
                        "updated_at": now_iso,
                    }

    kept_cnt = 0
    btl_cnt = 0
    dropped_cnt = 0

    filtered_neighbors: dict[str, list[dict]] = {}
    for doc_id, nb_list in neighbors.items():
        new_list: list[dict] = []
        for nb in nb_list:
            target_id = nb.get("doc_id", "")
            ph = make_pair_hash("neighbor", doc_id, target_id)
            rec = filter_cache.get(ph)
            if rec:
                v = rec.get("verdict")
                if v == "drop":
                    dropped_cnt += 1
                    continue
                nb = dict(nb)
                nb["llm_filtered"] = True
                nb["filter_verdict"] = v
                if v == "bottleneck_link":
                    btl_cnt += 1
                else:
                    kept_cnt += 1
            new_list.append(nb)
        filtered_neighbors[doc_id] = new_list

    filtered_duplicates: list[dict] = []
    for dup in duplicates:
        ph = make_pair_hash("duplicate", dup.get("a", ""), dup.get("b", ""))
        rec = filter_cache.get(ph)
        if rec and rec.get("verdict") == "drop":
            dropped_cnt += 1
            continue
        if rec:
            dup = dict(dup)
            dup["llm_filtered"] = True
            dup["filter_verdict"] = rec.get("verdict")
        filtered_duplicates.append(dup)

    if len(filter_cache) > 2000:
        trimmed = sorted(
            filter_cache.items(),
            key=lambda kv: str(kv[1].get("updated_at", "")),
            reverse=True,
        )[:2000]
        filter_cache = dict(trimmed)

    stats = {
        "enabled": enabled,
        "model": FINAL_FILTER_MODEL,
        "thinking_level": FINAL_FILTER_LEVEL,
        "borderline_checked": len(capped_candidates),
        "cache_hits": cache_hits,
        "api_calls": api_calls,
        "kept": kept_cnt,
        "bottleneck_links": btl_cnt,
        "dropped": dropped_cnt,
        "bypassed": api_calls == 0,
    }
    return filtered_neighbors, filtered_duplicates, filter_cache, stats


def search_units_hybrid(
    query: str,
    docs: list[dict],
    dense_vecs: dict | None = None,
    query_vecs_256: list[list[float]] | None = None,
    top_k: int = 8,
    intent: str = "tutor",
    api_key: str | GeminiKeyRing | None = None,
    quota_state: dict | None = None,
    enable_final_filter: bool = True,
) -> dict:
    """
    Hybrid BM25F + MUVERA FDE + Vector Chamfer MaxSim + Outcome-aware RRF retrieval,
    with conditional gemini-3.5-flash-lite @ HIGH final filtering when borderline.
    """
    q_clean = str(query or "").strip()
    if not docs:
        return {
            "query": q_clean,
            "results": [],
            "final_filter": {"used": False, "model": FINAL_FILTER_MODEL, "thinking_level": FINAL_FILTER_LEVEL, "reason": "empty_docs"},
        }

    q_raw_toks = tokenize(q_clean)
    q_orig_toks, q_syn_toks = _expand_bm25f_tokens(q_raw_toks)
    q_terms = q_orig_toks + q_syn_toks
    q_orig_set = set(q_orig_toks)
    n_docs = max(1, len(docs))

    parsed = []
    df: Counter = Counter()
    total_len = 0
    for d in docs:
        title_str = f"{d.get('title', '')} {' '.join(d.get('archetypes', []))}"
        hooks_str = " ".join(d.get("hooks", []))
        meta_str = f"{' '.join(d.get('concepts', []))} {' '.join(d.get('shifts', []))} {d.get('outcome_label', '')} {d.get('summary', '')}"
        body_str = d.get("embed_text", "")
        f_title = Counter(tokenize(title_str))
        f_hooks = Counter(tokenize(hooks_str))
        f_meta = Counter(tokenize(meta_str))
        f_body = Counter(tokenize(body_str))
        dlen = max(20, sum(f_body.values()) + sum(f_meta.values()))
        total_len += dlen
        doc_vocab = set(f_title) | set(f_hooks) | set(f_meta) | set(f_body)
        for t in doc_vocab:
            df[t] += 1
        parsed.append((f_title, f_hooks, f_meta, f_body, dlen))
    avg_len = max(40.0, total_len / n_docs)

    q_norm_vecs = [slice_mrl256_unit(v) for v in (query_vecs_256 or []) if v]
    dense_map = dense_vecs or {}
    proj_tables = build_muvera_projections_256() if q_norm_vecs else None
    q_fde = compute_muvera_fde_256(q_norm_vecs, proj_tables) if q_norm_vecs else []

    scored: list[dict] = []
    q_low = normalize_comma_nums(q_clean).lower()
    for idx, d in enumerate(docs):
        f_title, f_hooks, f_meta, f_body, dlen = parsed[idx]
        len_norm = 0.72 + 0.28 * (dlen / avg_len)
        bm = 0.0
        if q_low and len(q_low) >= 4 and q_low in f"{d.get('title', '')} {' '.join(d.get('hooks', []))}".lower():
            bm += 18.0
        for t in q_terms:
            pseudo_tf = (
                4.2 * f_title.get(t, 0)
                + 3.8 * f_hooks.get(t, 0)
                + 2.8 * f_meta.get(t, 0)
                + 2.0 * f_body.get(t, 0)
            )
            if pseudo_tf > 0.0:
                tf_sat = (pseudo_tf * 2.2) / (pseudo_tf + 1.2 * len_norm)
                idf = math.log((n_docs + 1.0) / (df[t] + 0.5)) + 0.5
                mult = 1.0 if t in q_orig_set else 0.45
                bm += tf_sat * idf * mult

        fde_sim = 0.0
        chamfer = 0.0
        if q_norm_vecs:
            doc_vecs_256 = []
            for uid in d.get("unit_ids", []):
                raw_v = dense_map.get(uid)
                if raw_v is not None and len(raw_v) >= MRL_DIM_256:
                    doc_vecs_256.append(slice_mrl256_unit(list(raw_v)))
            if doc_vecs_256:
                doc_fde = compute_muvera_fde_256(doc_vecs_256, proj_tables)
                fde_sim = max(0.0, sum(a * b for a, b in zip(q_fde, doc_fde)))
                sim_mat = [[max(0.0, sum(a * b for a, b in zip(qv, dv))) for dv in doc_vecs_256] for qv in q_norm_vecs]
                chamfer, _, _, _ = _capped_chamfer_scores_from_sim_matrix(sim_mat)

        if not q_terms and not q_norm_vecs:
            bm = 1.0
        if bm > 0.0 or chamfer > 0.24:
            scored.append({
                "doc_id": d["doc_id"],
                "title": d.get("title", ""),
                "subject": d.get("subject", ""),
                "outcome_label": d.get("outcome_label", ""),
                "archetypes": d.get("archetypes", []),
                "bm25f": round(bm, 4),
                "fde": round(fde_sim, 4),
                "chamfer": round(chamfer, 4),
                "doc": d,
            })

    if not scored:
        return {
            "query": q_clean,
            "results": [],
            "final_filter": {"used": False, "model": FINAL_FILTER_MODEL, "thinking_level": FINAL_FILTER_LEVEL, "reason": "no_matches"},
        }

    by_bm = sorted(scored, key=lambda x: x["bm25f"], reverse=True)
    by_ch = sorted(scored, key=lambda x: x["chamfer"], reverse=True)
    max_bm = by_bm[0]["bm25f"] or 1.0
    max_ch = by_ch[0]["chamfer"] or 1.0
    bm_rank = {x["doc_id"]: i + 1 for i, x in enumerate(by_bm)}
    ch_rank = {x["doc_id"]: i + 1 for i, x in enumerate(by_ch)}

    for x in scored:
        rb = (1.0 / (15.0 + bm_rank[x["doc_id"]]) + 0.004 * (x["bm25f"] / max_bm)) if x["bm25f"] > 0 else 0.0
        rc = (1.0 / (15.0 + ch_rank[x["doc_id"]]) + 0.004 * (x["chamfer"] / max_ch)) if x["chamfer"] > 0 else 0.0
        rrf = rb + (1.15 * rc if q_norm_vecs else 0.0)
        cog_mult = 1.0
        lbl = x.get("outcome_label", "")
        if intent in {"tutor", "drill"}:
            if lbl == "BOTTLENECK":
                cog_mult = 1.08
            elif lbl == "SPEED_DRILL":
                cog_mult = 1.04
            elif lbl == "CRUSHED":
                cog_mult = 0.98
        x["rrf"] = round(rrf * cog_mult, 6)

    scored.sort(key=lambda x: (x["rrf"], x["bm25f"]), reverse=True)

    # Conditional gemini-3.5-flash-lite @ HIGH Final Filter ("if required")
    top1 = scored[0]
    top2 = scored[1] if len(scored) > 1 else None
    margin = ((top1["rrf"] - top2["rrf"]) / max(top1["rrf"], 1e-6)) if top2 else 1.0
    is_decisive = (top2 is None) or (margin >= 0.25 and top1["bm25f"] > 0 and (not q_norm_vecs or top1["chamfer"] >= 0.62))
    filter_meta = {
        "used": False,
        "model": FINAL_FILTER_MODEL,
        "thinking_level": FINAL_FILTER_LEVEL,
        "reason": "decisive_top_match" if is_decisive else "disabled_or_no_keys",
    }

    key_ring = GeminiKeyRing.coerce(api_key) if api_key is not None else GeminiKeyRing([])
    q_state = quota_state if quota_state is not None else {"date": pacific_today_str(), "exhausted": {}, "models": {}}

    if enable_final_filter and not is_decisive and key_ring.has_usable_keys() and len(scored) >= 2:
        pool = scored[: min(6, len(scored))]
        schema = {
            "type": "OBJECT",
            "properties": {
                "keep_ids": {"type": "ARRAY", "items": {"type": "STRING"}},
                "drop_ids": {"type": "ARRAY", "items": {"type": "STRING"}},
                "reason": {"type": "STRING"},
            },
            "required": ["keep_ids", "drop_ids"],
        }
        cand_lines = []
        for idx, c in enumerate(pool, 1):
            d = c["doc"]
            cand_lines.append(
                f"{idx}. id={d['doc_id']} | [{d.get('subject')}] {d.get('title')} | "
                f"outcome={d.get('outcome_label') or '-'} | arch={','.join(d.get('archetypes', [])[:3])} | "
                f"bm25f={c['bm25f']:.2f} | chamfer={c['chamfer']:.3f} | {d.get('summary', '')[:160]}"
            )
        prompt = (
            f"Query: {q_clean}\nIntent: {intent}\n"
            "Select which borderline candidates truly match the query concept, trap, or calculation archetype (`keep_ids` in priority order) and which are false positives (`drop_ids`).\n\n"
            + "\n".join(cand_lines)
        )
        parsed, did_call = _call_flash_lite_json(
            prompt, schema, key_ring, q_state, FINAL_FILTER_MODEL, FINAL_FILTER_LEVEL
        )
        if did_call and isinstance(parsed, dict):
            keep_ids = [str(i).strip() for i in (parsed.get("keep_ids") or [])]
            drop_set = {str(i).strip() for i in (parsed.get("drop_ids") or [])}
            keep_rank = {did: i for i, did in enumerate(keep_ids)}
            reranked_pool = [c for c in pool if c["doc_id"] not in drop_set]
            if not reranked_pool:
                reranked_pool = list(pool)
            reranked_pool.sort(key=lambda c: (0 if c["doc_id"] in keep_rank else 1, keep_rank.get(c["doc_id"], 99), -c["rrf"]))
            for c in reranked_pool:
                c["llm_verified"] = c["doc_id"] in keep_rank
            scored = reranked_pool + scored[len(pool):]
            filter_meta = {
                "used": True,
                "model": FINAL_FILTER_MODEL,
                "thinking_level": FINAL_FILTER_LEVEL,
                "reason": str(parsed.get("reason", "ambiguous_rrf_margin"))[:140],
                "kept": len(reranked_pool),
                "dropped": len(drop_set),
            }

    return {
        "query": q_clean,
        "results": scored[:top_k],
        "final_filter": filter_meta,
    }


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    EMBED_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    chats_journal = load_all_journal_chats()
    prev_graph = load_json_safe(GRAPH_PATH, {})
    quota_state = load_quota_state()
    synth_specs = parse_synth_specs()

    docs, embed_units = collect_documents(chats_journal)
    doc_map = {d["doc_id"]: d for d in docs}
    unit_labels = {u["unit_id"]: u["label"] for u in embed_units}
    api_key = GeminiKeyRing.from_env()
    api_key.sync_quota_state(quota_state)
    if len(api_key) > 1:
        print(f"semantic.py: loaded {len(api_key)} Gemini API key(s) for automatic fallback.")

    emb_items, migrated = load_sharded_embeddings()
    dense_vecs: dict = {}
    embed_batches = 0
    try:
        dense_vecs, embed_batches = refresh_embeddings(
            embed_units,
            emb_items,
            api_key,
            quota_state,
            checkpoint_cb=lambda: (
                save_sharded_embeddings(emb_items, embed_units, force_rewrite=migrated),
                save_quota_state(quota_state),
            ),
        )
    finally:
        save_sharded_embeddings(emb_items, embed_units, force_rewrite=migrated)
        save_quota_state(quota_state)

    if np is not None:
        neighbor_mat, cluster_mat, has_both, valid_unit_ids, u_mat, doc_slices = compute_similarity_numpy(
            docs, dense_vecs
        )
        pure_uid_map = None
    else:
        print("[WARN] numpy not installed; using pure-Python Chamfer fallback.")
        neighbor_mat, cluster_mat, has_both, pure_uid_map = compute_similarity_pure(docs, dense_vecs)
        valid_unit_ids, u_mat, doc_slices = [], None, {}

    dense_docs = sum(1 for d in docs if any(u in dense_vecs for u in d["unit_ids"]))
    mostly_dense = bool(docs) and (dense_docs >= len(docs) * 0.7)

    neighbors = {}
    duplicates = []
    seen_dup_pairs = set()
    n_docs = len(docs)
    concept_sets = [set(d["concepts"]) for d in docs]
    use_np_filter = np is not None

    for i in range(n_docs):
        d1 = docs[i]
        scored = []
        c1 = concept_sets[i]

        if use_np_filter:
            row_n = neighbor_mat[i]
            row_hb = has_both[i]
            thresh_vec = np.where(row_hb, GREY_NEIGHBOR_LOW, 0.18)
            cand_indices = np.flatnonzero(row_n >= thresh_vec)
        else:
            cand_indices = range(n_docs)

        for j in cand_indices:
            j = int(j)
            if i == j:
                continue
            d2 = docs[j]
            raw_sim = round(float(neighbor_mat[i][j]), 4)
            pair_dense = bool(has_both[i][j])
            pair_thresh = GREY_NEIGHBOR_LOW if pair_dense else 0.18
            if raw_sim < pair_thresh:
                continue

            shared = sorted(c1 & concept_sets[j])
            cl_sim = float(cluster_mat[i][j])
            if (
                raw_sim >= GREY_DUP_LOW
                and cl_sim >= 0.80
                and d1["subject"] != d2["subject"]
                and d1["doc_type"] == "chat"
                and d2["doc_type"] == "chat"
            ):
                pair_key = tuple(sorted([d1["doc_id"], d2["doc_id"]]))
                if pair_key not in seen_dup_pairs:
                    seen_dup_pairs.add(pair_key)
                    duplicates.append({
                        "a": d1["doc_id"],
                        "b": d2["doc_id"],
                        "score": raw_sim,
                        "shared_concepts": shared[:5],
                    })

            if raw_sim < (0.56 if pair_dense else 0.18) and not shared:
                continue

            cross_bonus = 0.02 if d1["subject"] != d2["subject"] else 0.0
            scored.append((raw_sim + cross_bonus, raw_sim, j, d2, shared, pair_dense))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_links = []
        same_stem_kept = 0
        for _, raw_sim, j, d2, shared, used_dense in scored:
            is_same_stem = bool(
                d1["stem_norm"] and d1["stem_norm"] == d2["stem_norm"] and d1["subject"] == d2["subject"]
            )
            if is_same_stem:
                if same_stem_kept >= 1:
                    continue
                same_stem_kept += 1

            if pure_uid_map is not None:
                matched_uid = pure_uid_map.get((i, j), "")
            else:
                matched_uid = find_best_matched_unit_numpy(i, j, u_mat, doc_slices, valid_unit_ids)
            matched_lbl = unit_labels.get(matched_uid, "")
            disp_title = f"{d2['title']} · {matched_lbl}" if matched_lbl else d2["title"]
            top_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "exam": d2["exam"],
                "subject": d2["subject"],
                "topic_slug": d2["topic_slug"],
                "title": disp_title,
                "matched_unit_id": matched_uid,
                "matched_label": matched_lbl,
                "score": raw_sim,
                "shared_concepts": shared[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": "gemini2+chamfer+bm25f" if used_dense else "bm25f+tfidf",
            })
            if len(top_links) >= 5:
                break
        neighbors[d1["doc_id"]] = top_links

    neighbors, duplicates, filter_cache, filter_stats = filter_borderline_pairs_with_gemini(
        neighbors, duplicates, doc_map, api_key, prev_graph, quota_state
    )

    chapter_neighbors = compute_compendium_chapter_neighbors(
        docs, embed_units, dense_vecs, unit_labels, u_mat, doc_slices, valid_unit_ids
    )
    u_mat = None
    clusters = cluster_documents(docs, cluster_mat, mostly_dense)
    synth_md, synth_hash, synth_mode = synthesize_clusters(
        clusters, doc_map, chats_journal, api_key, prev_graph, quota_state, synth_specs
    )
    if synth_md is not None:
        atomic_write_text(SYNTHESIS_PATH, synth_md)

    graph = {
        "version": 6,
        "embed_model": EMBED_MODEL,
        "embed_dims": EMBED_DIMS,
        "bm25f_enabled": True,
        "muvera_fde_dim": MUVERA_FDE_DIM,
        "final_filter_model": FINAL_FILTER_MODEL,
        "final_filter_level": FINAL_FILTER_LEVEL,
        "final_filter": filter_stats,
        "filter_cache": filter_cache,
        "numpy_accelerated": np is not None,
        "excluded_subjects": sorted(EXCLUDED_SUBJECTS),
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "synthesis_hash": synth_hash,
        "synthesis_mode": synth_mode,
        "doc_count": len(docs),
        "embed_unit_count": len(embed_units),
        "gemini_embedded_units": len(dense_vecs),
        "embed_api_batches": embed_batches,
        "clusters": clusters,
        "duplicates": sorted(duplicates, key=lambda x: x["score"], reverse=True)[:30],
        "neighbors": neighbors,
        "chapter_neighbors": chapter_neighbors,
        "docs": {
            d["doc_id"]: {
                "doc_type": d["doc_type"],
                "exam": d["exam"],
                "subject": d["subject"],
                "topic_slug": d["topic_slug"],
                "title": d["title"],
                "date": d["date"],
                "distilled_rel": d["distilled_rel"],
                "raw_url": d["raw_url"],
                "distilled_url": d["distilled_url"],
                "concepts": d["concepts"],
                "archetypes": d.get("archetypes", []),
                "hooks": d.get("hooks", []),
                "outcome_label": d.get("outcome_label", ""),
                "outcomes": d.get("outcomes", {}),
                "summary": d["summary"][:280],
                "unit_ids": d["unit_ids"],
                "unit_labels": {uid: unit_labels.get(uid, "") for uid in d["unit_ids"] if unit_labels.get(uid)},
            }
            for d in docs
        },
    }
    atomic_write_text(GRAPH_PATH, json.dumps(graph, ensure_ascii=False, separators=(",", ":")))
    save_quota_state(quota_state)

    print(
        f"semantic.py complete ({EMBED_MODEL}, BM25F+Chamfer+MRL768+MUVERA{MUVERA_FDE_DIM}): study_docs={len(docs)}, "
        f"point_cloud_units={len(embed_units)}, gemini_units={len(dense_vecs)}, embed_batches={embed_batches}, "
        f"clusters={len(clusters)}, duplicates={len(duplicates)}, "
        f"final_filter={filter_stats['model']}@{filter_stats['thinking_level']}(checked={filter_stats['borderline_checked']},calls={filter_stats['api_calls']},drops={filter_stats['dropped']})"
    )


if __name__ == "__main__":
    main()

