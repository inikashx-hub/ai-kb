import hashlib
import json
import logging
import os
import re
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath

logger = logging.getLogger(__name__)

from kb_parse import (
    build_confusable_pairs_summary,
    build_dual_hypergraph_index,
    extract_toc_chapters,
    load_dual_hypergraph_from_disk,
    load_radar_and_mentor_tracks,
    match_known_chapter,
    strip_md_noise,
)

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


def env_str(name: str, default: str) -> str:
    val = os.environ.get(name)
    if val is None:
        return default
    stripped = val.strip()
    return stripped if stripped else default


def env_int(name: str, default: int, minimum: int = 0) -> int:
    raw = env_str(name, "")
    if not raw:
        return max(minimum, default)
    try:
        return max(minimum, int(raw))
    except ValueError:
        print(f"[WARN] Invalid integer for {name}={raw!r}; using default {default}")
        return max(minimum, default)


def env_float(name: str, default: float, minimum: float = 0.0) -> float:
    raw = env_str(name, "")
    if not raw:
        return max(minimum, default)
    try:
        return max(minimum, float(raw))
    except ValueError:
        print(f"[WARN] Invalid float for {name}={raw!r}; using default {default}")
        return max(minimum, default)


CHATS_DIR = Path("chats")
KB_DIR = Path("kb")
DISTILLED_DIR = Path("distilled")
DISTILLED_KB_DIR = DISTILLED_DIR / "kb"
CORE_DIR = Path("core")
TOPIC_MASTERY_DIR = CORE_DIR / "topic-mastery"
TRACKER_DIR = Path("tracker")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
STATE_PATH = TRACKER_DIR / "precache_state.json"
DAILY_BRIEF_PATH = CORE_DIR / "Daily Practice Brief.md"
DAILY_DECK_PATH = CORE_DIR / "Daily Rapid-Fire Deck.json"

REPO = env_str("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = env_str("GITHUB_REF_NAME", env_str("KB_BRANCH", "main"))
RAW_BASE = (
    f"https://raw.githubusercontent.com/"
    f"{urllib.parse.quote(REPO, safe='/')}/{urllib.parse.quote(BRANCH, safe='/')}"
)
DEFAULT_EXAM = (
    re.sub(r"[^a-z0-9_-]+", "-", env_str("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-")
    or "sbi-po"
)

# AA v5.0.2 optimized specs:
# - HIGH (51 Index, <10% hallucination) for deep Topic Mastery synthesis & Daily Brief
# - MEDIUM (32.8% #1 GDP.pdf, 4.5x faster than 3.8-flash:HIGH) for KB chapter pattern extraction
SYNTH_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "HIGH"),
    ("gemini-3.6-flash", "HIGH"),
]
PATTERN_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "HIGH"),
    ("gemini-3.6-flash", "HIGH"),
]

MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-4-carbon": {"MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-4-argon": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-4-neon": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-pro-preview": {"LOW", "MEDIUM", "HIGH"},
}

LEVEL_ORDER = ["MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH"]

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
    "kb": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}


def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or "general"


def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)


EXCLUDED_SUBJECTS = {
    canonical_subject(s)
    for s in env_str("PRECACHE_EXCLUDE_SUBJECTS", "miscellaneous,misc,study-chats,general").split(",")
    if s.strip()
}

PRECACHE_SLEEP_SEC = env_float("PRECACHE_SLEEP_SEC", 18.0, minimum=0.0)
PRECACHE_TOPIC_MAX_CALLS = env_int("PRECACHE_TOPIC_MAX_CALLS", 3, minimum=0)
PRECACHE_KB_CHAPTERS_PER_RUN = env_int("PRECACHE_KB_CHAPTERS_PER_RUN", 6, minimum=0)
PRIMARY_SAFE_RPD_CEILING = env_int("PRECACHE_PRIMARY_CEILING", 16, minimum=0)
FOLD_DELTA_SEGMENTS = env_int("PRECACHE_FOLD_DELTA_SEGS", 2, minimum=1)
PRECACHE_MAX_OUTPUT_TOKENS = env_int("PRECACHE_MAX_OUTPUT_TOKENS", 16384, minimum=1024)
COMPENDIUM_MIN_CHARS = 40_000
MAX_TOPIC_MD_CHARS = 22_000
MAX_PATTERN_MD_CHARS = 20_000
MAX_DAILY_BRIEF_CHARS = 20_000
MAX_CHAPTER_INPUT_CHARS = 160_000  # ~40K tokens: safely below Hydrogen 200K+ stop-boundary threshold


def _approx_us_pacific_offset(utc_now: datetime) -> timedelta:
    """Fallback US Pacific offset (PST/PDT) when ZoneInfo tzdata is unavailable."""
    y = utc_now.year
    # 2nd Sunday of March at 10:00 UTC (02:00 PST) -> 1st Sunday of Nov at 09:00 UTC (02:00 PDT)
    mar1 = datetime(y, 3, 1, tzinfo=timezone.utc)
    mar_second_sun = mar1 + timedelta(days=(6 - mar1.weekday()) % 7 + 7, hours=10)
    nov1 = datetime(y, 11, 1, tzinfo=timezone.utc)
    nov_first_sun = nov1 + timedelta(days=(6 - nov1.weekday()) % 7, hours=9)
    if mar_second_sun <= utc_now < nov_first_sun:
        return timedelta(hours=-7)
    return timedelta(hours=-8)


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception as exc:
            logger.debug("precache:pacific_today_str fallback: %s", exc)
    now_utc = datetime.now(timezone.utc)
    return now_utc.astimezone(timezone(_approx_us_pacific_offset(now_utc))).date().isoformat()


def ist_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat()
        except Exception as exc:
            logger.debug("precache:ist_today_str fallback: %s", exc)
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date().isoformat()


def atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(path.parent),
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tf:
            tmp_path = Path(tf.name)
            tf.write(content)
            tf.flush()
            os.fsync(tf.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def safe_unlink(raw_path: str | Path | None) -> bool:
    if raw_path is None:
        return False
    s = str(raw_path).strip()
    if not s:
        return False
    p = Path(s)
    if p.is_file():
        p.unlink(missing_ok=True)
        return True
    return False


def load_json_safe(p: Path, default, backup_on_corrupt: bool = False):
    if p.is_file():
        try:
            raw = p.read_text(encoding="utf-8", errors="replace")
            return json.loads(raw)
        except Exception as e:
            print(f"[WARN] Failed parsing JSON {p}: {e}")
            if backup_on_corrupt:
                try:
                    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                    bak = p.with_name(f"{p.name}.corrupt.{ts}.bak")
                    bak.write_bytes(p.read_bytes())
                    print(f"[WARN] Backed up corrupt JSON to {bak}")
                except Exception as be:
                    print(f"[WARN] Could not back up corrupt JSON {p}: {be}")
    return default


def load_all_journal_chats() -> dict[str, dict]:
    """Load chats from sharded tracker/journal/*.json, with legacy tracker/journal.json fallback."""
    chats: dict[str, dict] = {}
    if JOURNAL_SHARDS_DIR.is_dir():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            if not isinstance(data, dict):
                print(f"[WARN] Ignoring non-object journal shard {p}")
                continue
            raw_chats = data.get("chats")
            if not isinstance(raw_chats, dict):
                continue
            for rel, rec in raw_chats.items():
                if isinstance(rec, dict):
                    chats[rel] = rec
    if not chats and LEGACY_JOURNAL_PATH.is_file():
        leg = load_json_safe(LEGACY_JOURNAL_PATH, {})
        if isinstance(leg, dict) and isinstance(leg.get("chats"), dict):
            for rel, rec in leg["chats"].items():
                if isinstance(rec, dict):
                    chats[rel] = rec
    return chats


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    data = load_json_safe(QUOTA_PATH, {})
    if isinstance(data, dict) and data.get("pacific_date") == p_day:
        if not isinstance(data.get("counts"), dict):
            data["counts"] = {}
        if not isinstance(data.get("exhausted"), dict):
            data["exhausted"] = {}
        if not isinstance(data.get("rpm_429s"), dict):
            data["rpm_429s"] = {}
        return data
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}, "rpm_429s": {}}


def save_quota_state(qstate: dict) -> None:
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_text(QUOTA_PATH, json.dumps(qstate, indent=2, ensure_ascii=False))


def record_quota_hit(
    qstate: dict,
    model: str,
    exhausted: bool = False,
    rate_limited: bool = False,
) -> None:
    if rate_limited:
        rpm_map = qstate.setdefault("rpm_429s", {})
        rpm_map[model] = int(rpm_map.get(model, 0)) + 1
    else:
        counts = qstate.setdefault("counts", {})
        counts[model] = int(counts.get(model, 0)) + 1
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def _clamp_thinking_level(model: str, lvl: str) -> str:
    allowed = MODEL_ALLOWED_LEVELS.get(model)
    if not allowed or lvl in allowed:
        return lvl
    if lvl not in LEVEL_ORDER:
        fallback = "HIGH" if "HIGH" in allowed else ("MEDIUM" if "MEDIUM" in allowed else sorted(allowed)[0])
        print(f"[WARN] Unknown thinkingLevel {lvl!r} for {model}; using {fallback}")
        return fallback
    idx = LEVEL_ORDER.index(lvl)
    best = min(allowed, key=lambda cand: (abs(LEVEL_ORDER.index(cand) - idx), LEVEL_ORDER.index(cand)))
    print(f"[WARN] Clamping unsupported thinkingLevel {lvl!r} for {model} -> {best!r}")
    return best


def parse_model_specs(env_name: str, defaults: list[tuple[str, str]]) -> list[tuple[str, str]]:
    raw = env_str(env_name, "")
    if not raw:
        return list(defaults)
    out: list[tuple[str, str]] = []
    default_levels = dict(defaults)
    for tok in raw.split(","):
        tok = tok.strip()
        if not tok:
            continue
        if ":" in tok:
            m, lvl = tok.split(":", 1)
            m, lvl = m.strip(), lvl.strip().upper()
        else:
            m = tok
            lvl = default_levels.get(m, "HIGH")
        if not m:
            continue
        lvl = _clamp_thinking_level(m, lvl)
        out.append((m, lvl))
    return out or list(defaults)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path | str | None, limit: int = 0) -> str:
    if p is None:
        return ""
    s = str(p).strip()
    if not s:
        return ""
    path = Path(s)
    if not path.is_file():
        return ""
    txt = path.read_text(encoding="utf-8", errors="ignore")
    return txt[:limit] if limit > 0 else txt


def short_slug(name: str, max_len: int = 36) -> str:
    s = sanitize_slug(name)
    if len(s) <= max_len:
        return s
    hash_len = 6 if max_len >= 14 else 4
    prefix_len = max(6, max_len - hash_len - 1)
    prefix = s[:prefix_len].rstrip("-") or s[:prefix_len]
    return f"{prefix}-{sha1_text(s)[:hash_len]}"


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    cleaned = " ".join(cleaned.split()).strip(" -_:")
    return cleaned or "Untitled"


def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return (
        " ".join(
            w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq", "sbi", "po"} else w.capitalize()
            for w in s.split()
        )
        or "General"
    )


def _norm_rel_posix(rel: str | Path) -> PurePosixPath:
    s = str(rel or "").replace("\\", "/").strip()
    while s.startswith("./"):
        s = s[2:]
    return PurePosixPath(s.lstrip("/"))


def extract_topic_stem(path: Path | str, clean_title: str, base_root: str = "chats") -> tuple[str, str]:
    posix = _norm_rel_posix(path)
    parts = posix.parts
    leaf_part_re = re.compile(r"^(?:part|pt|session|sess|day|class|lec|lecture|vol|set)[-_ ]*#?\d+$", re.IGNORECASE)

    if len(parts) >= 6 and parts[0] == base_root and sanitize_slug(parts[1]) == "exams":
        topic_dirs = list(parts[4:-1])
        if len(topic_dirs) >= 2 and leaf_part_re.match(topic_dirs[-1]):
            topic_dirs = topic_dirs[:-1]
        raw_sub = " ".join(topic_dirs)
        return short_slug(raw_sub, 36), prettify_label(raw_sub)

    if len(parts) > 3 and parts[0] == base_root and sanitize_slug(parts[1]) != "exams":
        topic_dirs = list(parts[2:-1])
        if len(topic_dirs) >= 2 and leaf_part_re.match(topic_dirs[-1]):
            topic_dirs = topic_dirs[:-1]
        raw_sub = " ".join(topic_dirs)
        return short_slug(raw_sub, 36), prettify_label(raw_sub)

    base_clean = clean_display_title(clean_title)
    t = base_clean
    # Strip explicit "(Part 2 of 4)" or small 1-2 digit "(2)" suffixes without stripping years like "(2026)"
    t = re.sub(
        r"\s*\(\s*(?:(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\d+(?:\s*(?:of|/)\s*\d+)?|#?\d{1,2})\s*\)$",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(
        r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
    m_trail = re.match(r"^(.*?)\s+([1-9]|1\d|20)$", t)
    if m_trail:
        prev_word = m_trail.group(1).split()[-1].lower().strip(".:-")
        if prev_word not in {
            "article", "basel", "clause", "form", "g", "grade", "level",
            "phase", "rule", "schedule", "section", "tier", "top", "type",
        }:
            t = m_trail.group(1)
    t = " ".join(t.split()).strip(" -_:.") or base_clean
    return short_slug(t, 36), t


def rec_content_sig(rec: dict) -> str:
    """Signature capturing raw file sha1, distill.py upgrades, segment edits, and L2 digest changes."""
    dist_meta: list[int] | None = None
    dist_raw = str(rec.get("distilled_path") or "").strip()
    if dist_raw:
        dp = Path(dist_raw)
        if dp.is_file():
            try:
                st = dp.stat()
                dist_meta = [st.st_mtime_ns, st.st_size]
            except OSError:
                dist_meta = None

    payload = {
        "sha1": rec.get("sha1", ""),
        "model": rec.get("model", ""),
        "title": rec.get("title", ""),
        "date": rec.get("date", ""),
        "summary": rec.get("summary") or "",
        "solved_subtypes": rec.get("solved_subtypes") or [],
        "key_facts": rec.get("key_facts") or [],
        "thought_shifts": rec.get("thought_shifts") or [],
        "problem_hooks": rec.get("problem_hooks") or [],
        "mistakes": rec.get("mistakes") or [],
        "active_recall": rec.get("active_recall") or [],
        "segments": rec.get("segments") or [],
        "distilled_stat": dist_meta,
    }
    return sha1_text(json.dumps(payload, sort_keys=True, ensure_ascii=False))


def is_daily_quota_error(full_err_txt: str) -> bool:
    """Identify RPD exhaustion while avoiding false positives on RPM/TPM quotaMetric names."""
    try:
        parsed = json.loads(full_err_txt)
        details = ((parsed.get("error") or {}).get("details")) or []
        quota_ids: list[str] = []
        for d in details:
            if not isinstance(d, dict):
                continue
            for v in (d.get("violations") or []):
                if isinstance(v, dict) and v.get("quotaId"):
                    quota_ids.append(str(v["quotaId"]).lower())
        if quota_ids:
            has_day = any(("perday" in qid or "rpd" in qid) for qid in quota_ids)
            has_min = any(("perminute" in qid or "rpm" in qid or "tpm" in qid) for qid in quota_ids)
            if has_day:
                return True
            if has_min:
                return False
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        logger.debug("precache:quota error payload parse failed: %s", exc)

    low = full_err_txt.lower()
    if any(tok in low for tok in ("perminute", "requestsperminute", "tokensperminute")):
        return "perday" in low or "generaterequestsperday" in low
    return any(tok in low for tok in ("perday", "generaterequestsperday", "rpd"))


def _is_fatal_auth_error(code: int, err_txt: str) -> bool:
    low = err_txt.lower()
    if code == 401:
        return True
    if code == 400 and ("api key" in low or "api_key" in low):
        return True
    if code == 403 and ("api key" in low or "api_key" in low):
        return True
    return False


def _sanitize_markdown_inline(text: str, max_len: int = 120) -> str:
    s = " ".join(str(text or "").split())
    s = s.replace("`", "'").replace("**", "")
    return s[:max_len]


def _escape_html_comment_text(text: str) -> str:
    return str(text).replace("-->", "--&gt;").replace("<!--", "&lt;!--")


def trim_markdown_safe(text: str, max_chars: int, max_bytes: int | None = None) -> str:
    """Trim markdown cleanly (char + optional UTF-8 byte cap) without leaving dangling fences."""
    s = text.strip()
    byte_cap = max_bytes if max_bytes is not None else max_chars
    if len(s) <= max_chars and len(s.encode("utf-8")) <= byte_cap:
        return s
    cut = s[:max_chars]
    while len(cut.encode("utf-8")) > byte_cap and cut:
        # Shrink proportionally based on UTF-8 byte overshoot
        overshoot = len(cut.encode("utf-8")) - byte_cap
        step = max(1, overshoot // 3)
        cut = cut[: max(0, len(cut) - step)]
    nl = cut.rfind("\n")
    if nl > int(len(cut) * 0.5):
        cut = cut[:nl]
    cut = cut.rstrip()
    if cut.count("```") % 2 == 1:
        cut += "\n```"
    return cut


def call_gemini_text(
    prompt: str,
    system_instruction: str,
    model_specs: list[tuple[str, str]],
    api_key: str | GeminiKeyRing,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    timeout_sec: int = 240,
    response_mime_type: str | None = None,
    response_schema: dict | None = None,
    api_state: dict | None = None,
) -> tuple[str | None, str]:
    key_ring = GeminiKeyRing.coerce(api_key)
    if not key_ring.has_usable_keys() or (api_state and api_state.get("auth_failed")):
        return None, ""

    per_model_ts = last_call_ts if isinstance(last_call_ts, dict) else None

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
            use_thinking = bool(thinking_lvl)
            rate_retries = 0
            server_retries = 0
            thinking_fallback_used = False
            skip_pace_sleep = False

            while True:
                url = endpoint_urls[endpoint_idx]
                prev_ts = per_model_ts.get(model, 0.0) if per_model_ts is not None else float(last_call_ts[0])
                elapsed = time.time() - prev_ts
                if not skip_pace_sleep and prev_ts > 0 and elapsed < PRECACHE_SLEEP_SEC and k_pos == 0:
                    time.sleep(PRECACHE_SLEEP_SEC - elapsed)
                skip_pace_sleep = False

                gen_cfg: dict = {"maxOutputTokens": PRECACHE_MAX_OUTPUT_TOKENS}
                if use_thinking and thinking_lvl:
                    gen_cfg["thinkingConfig"] = {
                        "thinkingLevel": thinking_lvl,
                        "includeThoughts": False,
                    }
                if response_mime_type:
                    gen_cfg["responseMimeType"] = response_mime_type
                if response_schema:
                    gen_cfg["responseSchema"] = response_schema

                payload: dict = {
                    "systemInstruction": {"parts": [{"text": system_instruction}]},
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": gen_cfg,
                }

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
                    now_ts = time.time()
                    if per_model_ts is not None:
                        per_model_ts[model] = now_ts
                    else:
                        last_call_ts[0] = now_ts

                    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                        raw = json.loads(resp.read().decode("utf-8"))

                    key_ring.mark_success(key_idx, model)
                    record_quota_hit(quota_state, model, exhausted=False, rate_limited=False)
                    block_reason = (raw.get("promptFeedback") or {}).get("blockReason")
                    if block_reason:
                        print(f"[WARN] precache {model} blocked prompt ({block_reason})")
                        break

                    cands = raw.get("candidates") or []
                    if not cands:
                        print(f"[WARN] precache {model} returned 0 candidates")
                        break

                    finish_reason = cands[0].get("finishReason", "")
                    parts = (cands[0].get("content") or {}).get("parts") or []
                    text_chunks = [
                        p["text"]
                        for p in parts
                        if isinstance(p, dict) and p.get("text") and not p.get("thought")
                    ]
                    txt = "".join(text_chunks).strip()
                    if txt:
                        if finish_reason and finish_reason not in {"STOP", "MAX_TOKENS"}:
                            print(f"[WARN] precache {model} finishReason={finish_reason}")
                        tag = f"{model}:{thinking_lvl.lower()}" if (use_thinking and thinking_lvl) else model
                        return txt, tag

                    print(f"[WARN] precache {model} returned no non-thought text (finishReason={finish_reason})")
                    break

                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] precache {model} ({thinking_lvl}, {key_ring.label(key_idx)}) HTTP {e.code}: {err_txt[:300]}")
                    if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                        endpoint_idx += 1
                        skip_pace_sleep = True
                        continue
                    if _is_fatal_auth_error(e.code, err_txt) or is_auth_or_key_error(e.code, err_txt):
                        key_ring.mark_auth_failed(key_idx)
                        if key_ring.all_auth_failed():
                            if api_state is not None:
                                api_state["auth_failed"] = True
                            return None, ""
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
                    if e.code == 400 and use_thinking and not thinking_fallback_used and "thinking" in err_txt.lower():
                        use_thinking = False
                        thinking_fallback_used = True
                        skip_pace_sleep = True
                        continue
                    if e.code == 429:
                        if is_daily_quota_error(err_txt):
                            all_keys_done = key_ring.mark_model_exhausted(key_idx, model)
                            if all_keys_done:
                                disabled_models.add(model)
                                record_quota_hit(quota_state, model, exhausted=True, rate_limited=False)
                            break
                        record_quota_hit(quota_state, model, exhausted=False, rate_limited=True)
                        if k_pos + 1 < len(candidate_indices):
                            key_ring.mark_cooldown(key_idx, model, 20.0)
                            break
                        if rate_retries < 2:
                            rate_retries += 1
                            retry_after_raw = e.headers.get("Retry-After") if e.headers else None
                            wait_s = 20.0 * rate_retries
                            if retry_after_raw:
                                try:
                                    wait_s = min(65.0, max(5.0, float(retry_after_raw)))
                                except ValueError as exc:
                                    logger.debug("precache:invalid Retry-After %r: %s", retry_after_raw, exc)
                            time.sleep(wait_s)
                            skip_pace_sleep = True
                            continue
                        break
                    if is_model_overload_error(e.code, err_txt):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            skip_pace_sleep = True
                            break
                        if not model_overload_retried:
                            model_overload_retried = True
                            time.sleep(2.0 if model == "gemini-4-hydrogen" else 3.0)
                            skip_pace_sleep = True
                            continue
                        key_ring.mark_model_overload(model, 120.0)
                        print(f"[INFO] Skipping {model} for 120s (model-wide HTTP {e.code} overload); falling back to next model.")
                        model_overloaded = True
                        break
                    if e.code in (408, 500, 502):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            skip_pace_sleep = True
                            break
                        model_server_failures += 1
                        if server_retries < 1 and model_server_failures < 2:
                            server_retries += 1
                            time.sleep(3.0)
                            skip_pace_sleep = True
                            continue
                        if model_server_failures >= 2:
                            model_overloaded = True
                        break
                    break
                except Exception as e:
                    print(f"[WARN] precache {model} ({key_ring.label(key_idx)}) failed: {e}")
                    break

            if model_not_found or model_overloaded:
                break

    return None, ""


# ===== JOB 1: 5-Layer Sequential Topic Mastery Folding (Frozen_Base + Active_Session) =====

def format_session_digest_for_fold(s_idx: int, rel: str, rec: dict) -> str:
    tag = f"S{s_idx}"
    segs = rec.get("segments") or []
    header_lines = [
        f"### [{tag}] {rec.get('title', rel)} (`{rel}`, Date: {rec.get('date', '')}, Segments: {len(segs)})",
        f"- Overview: {rec.get('summary', '')}",
    ]
    if rec.get("solved_subtypes"):
        header_lines.append(f"- Subtypes: {', '.join(str(x) for x in rec['solved_subtypes'][:12])}")
    if rec.get("key_facts"):
        header_lines.append("- Key Shortcuts/Rules:")
        for kf in rec["key_facts"][:8]:
            header_lines.append(f"  - {kf}")

    seg_lines: list[str] = []
    if len(segs) > 10:
        omitted = len(segs) - 10
        earlier_hooks: list[str] = []
        for s in segs[:omitted]:
            if isinstance(s, dict):
                earlier_hooks.extend(str(h) for h in (s.get("problem_hooks") or [])[:1])
        note = f"- [{tag}·Seg 1-{omitted}] Earlier segments also covered"
        if earlier_hooks:
            note += f": {' | '.join(earlier_hooks[:6])}"
        seg_lines.append(note)

    for s in segs[-10:]:
        if not isinstance(s, dict):
            continue
        tr = s.get("turn_range", f"Seg {s.get('idx', 1)}")
        prov = f"[{tag}·{tr}]"
        hooks = s.get("problem_hooks") or []
        shifts = s.get("thought_shifts") or []
        if hooks:
            seg_lines.append(f"- {prov} Problems: {' | '.join(str(h) for h in hooks[:5])}")
        for ts in shifts[:3]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
                sub = f" ({ts.get('subtype', '')})" if ts.get("subtype") else ""
                seg_lines.append(f"- {prov} Shift{sub}: {ts['habit']} -> {ts['trigger']}")

    tail_lines: list[str] = []
    if rec.get("mistakes"):
        tail_lines.append("- Mistakes/Traps:")
        for m in rec["mistakes"][:8]:
            if isinstance(m, dict):
                tail_lines.append(f"  - [{tag}·{m.get('error', 'Trap')}] {m.get('topic', '')}: {m.get('action', '')}")
            else:
                tail_lines.append(f"  - [{tag}·Trap] {m}")
    if rec.get("active_recall"):
        tail_lines.append("- Trap Checks:")
        for ar in rec["active_recall"][:4]:
            if isinstance(ar, dict):
                tail_lines.append(f"  - Q: {ar.get('q', '')} | A: {ar.get('a', '')}")
            else:
                tail_lines.append(f"  - {ar}")

    dist_raw = str(rec.get("distilled_path") or "").strip()
    l2_block = ""
    if dist_raw:
        dist_txt = read_text_safe(Path(dist_raw), 4200)
        if dist_txt:
            l2_block = "\n- Session L2 Digest:\n" + dist_txt

    header_txt = "\n".join(header_lines)[:5_000]
    tail_txt = "\n".join(tail_lines)[:4_000]
    seg_budget = max(2_000, 15_800 - len(header_txt) - len(tail_txt) - len(l2_block))
    seg_txt = "\n".join(seg_lines)[:seg_budget]

    parts = [p for p in (header_txt, seg_txt, tail_txt, l2_block) if p]
    return "\n".join(parts)[:16_000]


def fold_topic_markdown(
    exam: str,
    subj: str,
    topic_label: str,
    prev_master_md: str,
    new_sessions_text: str,
    session_count: int,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    api_state: dict | None = None,
) -> tuple[str | None, str]:
    sys_inst = (
        "You maintain a compact, high-signal Learner Cognitive Mastery Profile (L1) for an SBI PO / Banking aspirant.\n"
        "The user learns via Question + Thought-Process loops across 500K-token sessions.\n"
        "Preserve [S#·T#] provenance pointers beside critical rules & traps so exact derivations can be traced.\n"
        "Keep output concise (under ~2,400 words) so the file stays strictly under 20 KB."
    )

    prev_block = prev_master_md.strip()[:MAX_TOPIC_MD_CHARS] if prev_master_md else "(None — initial session of this topic.)"
    prompt = (
        f"Exam: {exam} | Subject: {subj} | Topic: {topic_label} | Cumulative Sessions Folded: {session_count}\n\n"
        "Produce ONE clean Markdown document with these exact sections:\n"
        f"# Topic Mastery Profile: {topic_label} ({exam} · {subj})\n"
        "## 1. Subtype Coverage Matrix (Crushed >=90% Clean vs Needs Speed Drill vs Pending Blind Spots)\n"
        "## 2. Your Thought-Process Habits vs. 5-Second Optimal Triggers (cite [S#·T#])\n"
        "## 3. Standardized Shortcuts, Formulas & Edge-Case Rules (cite [S#·T#])\n"
        "## 4. Active Trap & Mistake Ledger (Prioritize in Next Session)\n"
        "## 5. Session Handoff Bridge (Exact difficulty tier & next subtype to attempt)\n\n"
        f"=== FROZEN EARLIER MASTERY ===\n{prev_block}\n\n"
        f"=== NEW SESSION DATA TO FOLD ===\n{new_sessions_text[:18_000]}"
    )

    txt, used_model = call_gemini_text(
        prompt,
        sys_inst,
        synth_specs,
        api_key,
        quota_state,
        disabled_models,
        last_call_ts,
        api_state=api_state,
    )
    if not txt:
        return None, ""
    return trim_markdown_safe(txt, MAX_TOPIC_MD_CHARS - 500), used_model


def render_active_tail_delta(s_idx: int, rec: dict, new_segs: list[dict]) -> str:
    """0-RPD deterministic append for small mid-session deltas (< FOLD_DELTA_SEGMENTS)."""
    if not new_segs and not rec.get("mistakes"):
        return ""
    tag = f"S{s_idx}"
    lines = [
        "",
        f"## Live Active Session Tail (0-RPD Delta · {tag})",
    ]
    for s in new_segs[-4:]:
        if not isinstance(s, dict):
            continue
        tr = _sanitize_markdown_inline(s.get("turn_range", f"Seg {s.get('idx', 1)}"), 40)
        hooks = [_sanitize_markdown_inline(h, 80) for h in (s.get("problem_hooks") or [])[:5]]
        if hooks:
            lines.append(f"- **[{tag}·{tr}] Problems:** {' | '.join(hooks)}")
        for ts in (s.get("thought_shifts") or [])[:3]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
                h = _sanitize_markdown_inline(ts["habit"], 85)
                trig = _sanitize_markdown_inline(ts["trigger"], 110)
                lines.append(f"- **[{tag}·{tr}] Shift:** `{h}` → **{trig}**")
        for kf in (s.get("key_facts") or [])[:3]:
            lines.append(f"- **[{tag}·{tr}] Rule:** {_sanitize_markdown_inline(kf, 150)}")

    for m in (rec.get("mistakes") or [])[:3]:
        if isinstance(m, dict) and (m.get("topic") or m.get("action")):
            err = _sanitize_markdown_inline(m.get("error", "Trap"), 40)
            top = _sanitize_markdown_inline(m.get("topic", ""), 60)
            act = _sanitize_markdown_inline(m.get("action", ""), 110)
            lines.append(f"- **[{tag}·{err}] Trap ({top}):** {act}")

    return "\n".join(lines) if len(lines) > 2 else ""


def write_topic_mastery_file(
    out_path: Path,
    exam: str,
    subj: str,
    t_slug: str,
    t_label: str,
    sess_list: list[tuple[str, dict]],
    body_md: str,
    tail_md: str,
    used_model: str,
) -> None:
    mastered_subs = []
    seen_ms = set()
    for _, rec in sess_list:
        for st in (rec.get("solved_subtypes") or []):
            s_st = str(st)
            if "(clean)" in s_st.lower() and s_st.lower() not in seen_ms:
                seen_ms.add(s_st.lower())
                mastered_subs.append(s_st)

    meta_obj = {
        "exam": exam,
        "subject": subj,
        "topic_slug": t_slug,
        "topic_label": t_label,
        "sessions": len(sess_list),
        "mastered_subtypes": mastered_subs[:12],
    }
    meta_json = _escape_html_comment_text(json.dumps(meta_obj, ensure_ascii=False))
    safe_model = _sanitize_markdown_inline(used_model, 60)
    header_meta = (
        f"<!-- topic-mastery: {exam}/{subj}/{t_slug} | sessions: {len(sess_list)} | model: {_escape_html_comment_text(safe_model)} -->\n"
        f"<!-- mastery-meta: {meta_json} -->\n\n"
    )
    session_stems = ", ".join(
        f"S{i}:{_sanitize_markdown_inline(Path(r).stem, 40)}"
        for i, (r, _) in enumerate(sess_list, 1)
    )
    footer_links = "\n".join([
        "",
        "---",
        f"- **Sessions Consolidated:** {len(sess_list)} (`{session_stems}`)",
        f"- **Updated:** {ist_today_str()} | **Engine:** `{safe_model}`",
        "",
    ])
    tail_block = ("\n" + tail_md.strip()) if tail_md.strip() else ""
    overhead = len(header_meta) + len(footer_links) + len(tail_block) + 4
    allowed_body = max(2000, MAX_TOPIC_MD_CHARS - overhead)
    clean_body = trim_markdown_safe(body_md, allowed_body, max_bytes=MAX_TOPIC_MD_CHARS - len(header_meta.encode('utf-8')) - len(footer_links.encode('utf-8')) - len(tail_block.encode('utf-8')) - 16)
    full_doc = header_meta + clean_body + tail_block + footer_links
    if len(full_doc) > MAX_TOPIC_MD_CHARS:
        tail_budget = max(0, MAX_TOPIC_MD_CHARS - len(header_meta) - len(clean_body) - len(footer_links) - 4)
        tail_block = ("\n" + trim_markdown_safe(tail_md, tail_budget)) if tail_budget > 80 and tail_md.strip() else ""
        full_doc = header_meta + clean_body + tail_block + footer_links
    atomic_write_text(out_path, full_doc)


def _session_list_sig(sessions: list[tuple[str, dict]]) -> str:
    if not sessions:
        return ""
    return sha1_text(json.dumps([(r, rec_content_sig(rec)) for r, rec in sessions], ensure_ascii=False))


def run_topic_mastery_folding(
    chats_map: dict[str, dict],
    state: dict,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    api_state: dict | None = None,
) -> int:
    TOPIC_MASTERY_DIR.mkdir(parents=True, exist_ok=True)
    by_topic: dict[tuple[str, str, str], list[tuple[str, dict]]] = defaultdict(list)
    explicit_labels: dict[tuple[str, str, str], str] = {}
    fallback_labels: dict[tuple[str, str, str], str] = {}

    for rel, rec in chats_map.items():
        exam = sanitize_slug(rec.get("exam") or DEFAULT_EXAM)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        if subj in EXCLUDED_SUBJECTS:
            continue
        if rec.get("topic_slug"):
            t_slug = short_slug(rec["topic_slug"], 36)
            t_label = rec.get("topic_label") or prettify_label(t_slug)
        else:
            t_slug, t_label = extract_topic_stem(rel, rec.get("title", Path(rel).stem), "chats")
        key_tuple = (exam, subj, t_slug)
        by_topic[key_tuple].append((rel, rec))
        if rec.get("topic_label"):
            explicit_labels[key_tuple] = str(rec["topic_label"])
        fallback_labels.setdefault(key_tuple, t_label)

    topic_entries: list[tuple[tuple[str, float, str], tuple[str, str, str], list[tuple[str, dict]]]] = []
    expected_paths: set[Path] = set()
    active_keys: set[str] = set()

    for key_tuple, sess_list in by_topic.items():
        sess_list.sort(key=lambda x: (str(x[1].get("date", "")), float(x[1].get("mtime", 0) or 0), x[0]))
        total_segs = sum(len(r.get("segments") or []) for _, r in sess_list)
        total_raw_hint = sum(len(r.get("summary") or "") for _, r in sess_list)
        if len(sess_list) < 2 and total_segs < 3 and total_raw_hint < 350:
            continue

        exam, subj, t_slug = key_tuple
        t_key = f"{exam}/{subj}/{t_slug}"
        active_keys.add(t_key)
        expected_paths.add((TOPIC_MASTERY_DIR / exam / subj / f"{t_slug}.md").resolve())

        latest_date = str(sess_list[-1][1].get("date", ""))
        latest_mtime = float(sess_list[-1][1].get("mtime", 0) or 0)
        topic_entries.append(((latest_date, latest_mtime, t_key), key_tuple, sess_list))

    # Most recently touched topics go first to avoid alphabetical starvation
    topic_entries.sort(key=lambda item: item[0], reverse=True)

    topics_state = state.setdefault("topics", {})
    calls_made = 0

    for _, (exam, subj, t_slug), sess_list in topic_entries:
        t_key = f"{exam}/{subj}/{t_slug}"
        t_label = explicit_labels.get((exam, subj, t_slug)) or fallback_labels.get((exam, subj, t_slug), prettify_label(t_slug))
        out_path = TOPIC_MASTERY_DIR / exam / subj / f"{t_slug}.md"
        t_rec = topics_state.setdefault(t_key, {})

        legacy_key = f"{subj}-{t_slug}"[:52].strip("-")
        if (
            not t_rec
            and exam == DEFAULT_EXAM
            and legacy_key in topics_state
            and isinstance(topics_state[legacy_key], dict)
        ):
            t_rec.update(topics_state[legacy_key])

        frozen_list = sess_list[:-1]
        active_rel, active_rec = sess_list[-1]
        active_segs = active_rec.get("segments") or []
        active_seg_count = len(active_segs)
        active_model = str(active_rec.get("model", "extractive"))
        active_csig = rec_content_sig(active_rec)
        active_tail_sig = sha1_text(json.dumps(active_segs[-1], sort_keys=True, ensure_ascii=False)) if active_segs else ""

        frozen_sig = _session_list_sig(frozen_list)
        frozen_prefix_sig = _session_list_sig(frozen_list[:-1]) if frozen_list else ""
        active_sig = sha1_text(f"{frozen_sig}::{active_rel}::{active_csig}")

        if t_rec.get("output_sig") == active_sig and out_path.is_file():
            t_rec["path"] = out_path.as_posix()
            continue

        # 1. Ensure Frozen_Base_{k-1} is up-to-date
        base_master_md = t_rec.get("base_master_md", "")
        frozen_changed = bool(frozen_list and t_rec.get("frozen_sig") != frozen_sig)

        if frozen_changed:
            can_promote = (
                bool(t_rec.get("last_llm_md"))
                and t_rec.get("folded_active_rel") == frozen_list[-1][0]
                and t_rec.get("folded_active_csig") == rec_content_sig(frozen_list[-1][1])
                and t_rec.get("last_llm_base_sig", "") == frozen_prefix_sig
            )
            if can_promote:
                base_master_md = t_rec["last_llm_md"]
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = len(frozen_list)
                t_rec["last_llm_base_sig"] = frozen_prefix_sig
                t_rec.pop("partial_frozen_sig", None)
                t_rec.pop("partial_frozen_md", None)
                t_rec.pop("partial_frozen_count", None)
            elif not api_key or (api_state and api_state.get("auth_failed")) or calls_made >= PRECACHE_TOPIC_MAX_CALLS:
                continue
            elif (
                len(frozen_list) >= 2
                and base_master_md
                and t_rec.get("frozen_sig") == frozen_prefix_sig
            ):
                newly_frozen_rel, newly_frozen_rec = frozen_list[-1]
                digest = format_session_digest_for_fold(len(frozen_list), newly_frozen_rel, newly_frozen_rec)
                folded, _ = fold_topic_markdown(
                    exam, subj, t_label, base_master_md, digest, len(frozen_list),
                    synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
                )
                calls_made += 1
                if not folded:
                    continue
                base_master_md = folded
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = len(frozen_list)
                t_rec["last_llm_base_sig"] = "__needs_active_refold__"
                t_rec.pop("partial_frozen_sig", None)
                t_rec.pop("partial_frozen_md", None)
                t_rec.pop("partial_frozen_count", None)
            else:
                start_idx = 0
                cur_base = ""
                p_count = int(t_rec.get("partial_frozen_count", 0) or 0)
                if 0 < p_count < len(frozen_list) and t_rec.get("partial_frozen_md"):
                    if t_rec.get("partial_frozen_sig") == _session_list_sig(frozen_list[:p_count]):
                        start_idx = p_count
                        cur_base = t_rec["partial_frozen_md"]

                batch_buf: list[str] = []
                batch_len = 0
                batch_end_idx = start_idx
                ok = True

                for f_idx in range(start_idx + 1, len(frozen_list) + 1):
                    f_rel, f_rec = frozen_list[f_idx - 1]
                    dg = format_session_digest_for_fold(f_idx, f_rel, f_rec)
                    sep_len = 2 if batch_buf else 0
                    if batch_buf and batch_len + sep_len + len(dg) > 16_000:
                        if calls_made >= PRECACHE_TOPIC_MAX_CALLS or (api_state and api_state.get("auth_failed")):
                            ok = False
                            break
                        folded, _ = fold_topic_markdown(
                            exam, subj, t_label, cur_base, "\n\n".join(batch_buf), batch_end_idx,
                            synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
                        )
                        calls_made += 1
                        if not folded:
                            ok = False
                            break
                        cur_base = folded
                        t_rec["partial_frozen_md"] = cur_base
                        t_rec["partial_frozen_count"] = batch_end_idx
                        t_rec["partial_frozen_sig"] = _session_list_sig(frozen_list[:batch_end_idx])
                        batch_buf, batch_len = [], 0
                        sep_len = 0
                        if calls_made >= PRECACHE_TOPIC_MAX_CALLS:
                            ok = False
                            break
                    batch_buf.append(dg)
                    batch_len += sep_len + len(dg)
                    batch_end_idx = f_idx

                if ok and batch_buf:
                    if calls_made >= PRECACHE_TOPIC_MAX_CALLS or (api_state and api_state.get("auth_failed")):
                        ok = False
                    else:
                        folded, _ = fold_topic_markdown(
                            exam, subj, t_label, cur_base, "\n\n".join(batch_buf), len(frozen_list),
                            synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
                        )
                        calls_made += 1
                        if not folded:
                            ok = False
                        else:
                            cur_base = folded

                if not ok:
                    continue

                base_master_md = cur_base
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = len(frozen_list)
                t_rec["last_llm_base_sig"] = "__needs_active_refold__"
                t_rec.pop("partial_frozen_sig", None)
                t_rec.pop("partial_frozen_md", None)
                t_rec.pop("partial_frozen_count", None)
        elif not frozen_list:
            base_master_md = ""
            t_rec["base_master_md"] = ""
            t_rec["frozen_sig"] = ""
            t_rec["frozen_count"] = 0

        # 2. Decide between full active LLM fold vs 0-RPD tail append
        prev_folded_rel = t_rec.get("folded_active_rel", "")
        prev_folded_segs = int(t_rec.get("folded_active_seg_count", 0))
        prev_folded_src_model = str(t_rec.get("folded_active_src_model", ""))
        prev_folded_tail_sig = str(t_rec.get("folded_active_tail_sig", ""))
        prev_llm_md = t_rec.get("last_llm_md", "")
        delta_segs = active_seg_count - prev_folded_segs

        upgraded_from_extractive = ("extractive" in prev_folded_src_model) and ("extractive" not in active_model)
        base_mismatch = ("last_llm_base_sig" in t_rec) and (t_rec.get("last_llm_base_sig") != frozen_sig)
        need_llm_active = (
            not prev_llm_md
            or not out_path.is_file()
            or frozen_changed
            or base_mismatch
            or prev_folded_rel != active_rel
            or upgraded_from_extractive
            or delta_segs >= FOLD_DELTA_SEGMENTS
            or delta_segs < 0
        )

        if not need_llm_active:
            if prev_folded_segs < active_seg_count:
                new_tail_segs = active_segs[prev_folded_segs:]
            elif active_segs and prev_folded_tail_sig != active_tail_sig:
                new_tail_segs = active_segs[-1:]
            else:
                new_tail_segs = []

            tail_md = render_active_tail_delta(len(sess_list), active_rec, new_tail_segs)
            model_tag = t_rec.get("last_model", "cached") + ("+0rpd-tail" if tail_md else "")
            write_topic_mastery_file(
                out_path, exam, subj, t_slug, t_label,
                sess_list, prev_llm_md, tail_md, model_tag
            )
            t_rec["output_sig"] = active_sig
            t_rec["path"] = out_path.as_posix()
            t_rec["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            continue

        if not api_key or (api_state and api_state.get("auth_failed")) or calls_made >= PRECACHE_TOPIC_MAX_CALLS:
            continue

        active_digest = format_session_digest_for_fold(len(sess_list), active_rel, active_rec)
        final_md, used_model = fold_topic_markdown(
            exam, subj, t_label, base_master_md, active_digest, len(sess_list),
            synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
        )
        calls_made += 1
        if not final_md:
            continue

        write_topic_mastery_file(
            out_path, exam, subj, t_slug, t_label,
            sess_list, final_md, "", used_model
        )
        t_rec["last_llm_md"] = final_md
        t_rec["last_llm_base_sig"] = frozen_sig
        t_rec["last_model"] = used_model
        t_rec["folded_active_rel"] = active_rel
        t_rec["folded_active_seg_count"] = active_seg_count
        t_rec["folded_active_src_model"] = active_model
        t_rec["folded_active_tail_sig"] = active_tail_sig
        t_rec["folded_active_csig"] = active_csig
        t_rec["folded_active_sha1"] = active_rec.get("sha1", "")
        t_rec["output_sig"] = active_sig
        t_rec["path"] = out_path.as_posix()
        t_rec["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    for old_k in list(topics_state.keys()):
        if old_k not in active_keys:
            old_raw = topics_state[old_k].get("path", "") if isinstance(topics_state[old_k], dict) else ""
            if old_raw and Path(str(old_raw)).resolve() not in expected_paths:
                safe_unlink(old_raw)
            del topics_state[old_k]

    for f in sorted(TOPIC_MASTERY_DIR.rglob("*"), reverse=True):
        if f.is_file() and f.resolve() not in expected_paths:
            f.unlink(missing_ok=True)
        elif f.is_dir() and not any(f.iterdir()):
            f.rmdir()

    return calls_made


# ===== JOB 2: Pre-Cached KB Compendium Chapter Pattern Analyzer =====

# strip_md_noise, extract_toc_chapters, and match_known_chapter imported from kb_parse


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= COMPENDIUM_MIN_CHARS:
        return False
    if re.search(r"(?m)^##\s+User\s*$", text) and re.search(r"(?m)^##\s+Model\s*$", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    if "table of contents" in head_low or "included topic chapters" in head_low:
        return True
    q_count = len(re.findall(r"(?m)^[#*\- \t]{0,16}Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    return q_count >= 8 and ans_count >= 5


def split_compendium_chapters_full(text: str, known_chapters: list[tuple[int, str]]) -> list[dict]:
    sections: dict[int, dict] = {}
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence, seen_toc_first = False, False, False, False

    for line in text.splitlines(keepends=True):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
                seen_toc_first = False
                continue
            looks_like_qa = ("answer:" in low) or bool(re.match(r"^[#*\- \t]{0,16}(?:Q\.?\s*\d{1,4}[.)]|\d{1,4}[.)])\s+\S", line))
            if in_toc and ("answer:" in low or (seen_qa and looks_like_qa)):
                in_toc = False
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw}"
                in_toc = False
                seen_qa = True

            hit = match_known_chapter(line, known_chapters)
            if hit:
                is_md_heading = line.lstrip().startswith("#")
                is_first_ch = bool(known_chapters and hit[0] == known_chapters[0][0])
                cleaned_ln = strip_md_noise(line)
                has_q_count = bool(re.search(r"(?:\(\d+(?:\s*Qs?)?\)|[/\-–—|:]\s*\d+\s*Qs?|\b\d+\s*Qs?)\s*$", cleaned_ln, re.I))
                if seen_qa or not in_toc or (is_first_ch and (is_md_heading or has_q_count or seen_toc_first)):
                    in_toc = False
                    if hit[0] >= cur_num or hit[0] not in sections:
                        if cur_lines and cur_num > 0:
                            body_chunk = "".join(cur_lines).strip()
                            if body_chunk and (len(body_chunk.splitlines()) > 1 or len(body_chunk) >= 160):
                                prev = sections.setdefault(cur_num, {"num": cur_num, "title": cur_title, "raw_name": cur_raw, "text": ""})
                                prev["text"] += "\n" + body_chunk
                        cur_num, cur_title, cur_raw = hit
                        cur_lines = [line]
                        continue
                elif in_toc and is_first_ch:
                    seen_toc_first = True
        cur_lines.append(line)

    if cur_lines and cur_num > 0:
        body_chunk = "".join(cur_lines).strip()
        if body_chunk and (len(body_chunk.splitlines()) > 1 or len(body_chunk) >= 160):
            prev = sections.setdefault(cur_num, {"num": cur_num, "title": cur_title, "raw_name": cur_raw, "text": ""})
            prev["text"] += "\n" + body_chunk

    return [sections[k] for k in sorted(sections.keys()) if sections[k]["text"].strip()]


def infer_compendium_subject(p: Path, root_dir: Path) -> str:
    parts = p.relative_to(root_dir).parts
    if len(parts) >= 3 and sanitize_slug(parts[0]) == "exams":
        return canonical_subject(parts[2])
    if len(parts) >= 2:
        return canonical_subject(parts[0])
    return "general-awareness"


def _trim_chapter_on_boundaries(ch_body: str, max_chars: int) -> str:
    if len(ch_body) <= max_chars:
        return ch_body
    half = max_chars // 2 - 160
    head_cut = ch_body.rfind("\n\n", 0, half)
    if head_cut < int(half * 0.6):
        head_cut = ch_body.rfind("\n", 0, half)
    if head_cut < int(half * 0.5):
        head_cut = half

    tail_start = len(ch_body) - half
    tail_cut = ch_body.find("\n\n", tail_start)
    if tail_cut == -1 or tail_cut > tail_start + int(half * 0.4):
        tail_cut = ch_body.find("\n", tail_start)
    if tail_cut == -1:
        tail_cut = tail_start

    omitted_chars = max(0, tail_cut - head_cut)
    omitted_qs = len(re.findall(r"(?m)^[#*\- \t]{0,16}Q?\d{1,4}[.)]\s+\S", ch_body[head_cut:tail_cut]))
    marker = (
        f"\n\n[... middle excerpt omitted for context window: ~{omitted_chars:,} chars"
        + (f", ~{omitted_qs} numbered items" if omitted_qs else "")
        + "; compute shares over visible questions and note this omission ...]\n\n"
    )
    return ch_body[:head_cut].rstrip() + marker + ch_body[tail_cut:].lstrip()


def run_kb_compendium_analyzer(
    state: dict,
    pattern_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    api_state: dict | None = None,
) -> int:
    DISTILLED_KB_DIR.mkdir(parents=True, exist_ok=True)
    kb_state = state.setdefault("kb_chapters", {})

    compendiums: list[tuple[Path, str, str]] = []
    if KB_DIR.is_dir():
        for p in sorted(KB_DIR.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".md", ".txt"} and p.stat().st_size > 30_000:
                txt = read_text_safe(p)
                compendiums.append((p, infer_compendium_subject(p, KB_DIR), txt))
    if CHATS_DIR.is_dir():
        for p in sorted(CHATS_DIR.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".md", ".txt"} and p.stat().st_size > COMPENDIUM_MIN_CHARS:
                txt = read_text_safe(p)
                if is_non_chat_compendium(txt):
                    compendiums.append((p, infer_compendium_subject(p, CHATS_DIR), txt))

    active_keys: set[str] = set()
    expected_kb_paths: set[Path] = set()
    pending_chapters: list[dict] = []
    books_meta: dict[str, list[dict]] = defaultdict(list)
    today_str = ist_today_str()

    for p, subj, txt in compendiums:
        known = extract_toc_chapters(txt)
        if not known:
            continue
        book_prefix = f"{short_slug(p.stem, 14)}-{sha1_text(p.as_posix())[:6]}"
        book_title = clean_display_title(p.stem)
        chapters = split_compendium_chapters_full(txt, known)
        if not chapters:
            continue

        expected_kb_paths.add((DISTILLED_KB_DIR / f"{book_prefix}-patterns-master.md").resolve())

        for ch in chapters:
            c_num = ch["num"]
            c_raw = ch["raw_name"]
            c_slug = short_slug(c_raw, 28)
            ch_key = f"{book_prefix}-ch{c_num:02d}"
            active_keys.add(ch_key)
            out_path = DISTILLED_KB_DIR / f"{book_prefix}-ch{c_num:02d}-{c_slug}-pattern.md"
            expected_kb_paths.add(out_path.resolve())
            ch_sha = sha1_text(f"{p.as_posix()}::{c_num}::{ch['text']}")

            books_meta[book_prefix].append({
                "book_title": book_title,
                "source_rel": p.as_posix(),
                "subject": subj,
                "ch_num": c_num,
                "ch_title": ch["title"],
                "out_path": out_path,
            })

            cached = kb_state.get(ch_key)
            if isinstance(cached, dict):
                if cached.get("sha1") == ch_sha and out_path.is_file():
                    continue
                if cached.get("failed_sha1") == ch_sha and cached.get("failed_date") == today_str:
                    continue

            pending_chapters.append({
                "ch_key": ch_key,
                "book_title": book_title,
                "book_prefix": book_prefix,
                "source_rel": p.as_posix(),
                "subject": subj,
                "ch_num": c_num,
                "ch_title": ch["title"],
                "text": ch["text"],
                "sha1": ch_sha,
                "out_path": out_path,
            })

    primary_model = pattern_specs[0][0] if pattern_specs else ""
    calls_made = 0

    for item in pending_chapters[:PRECACHE_KB_CHAPTERS_PER_RUN]:
        if not api_key or (api_state and api_state.get("auth_failed")):
            break
        used_primary = int(quota_state.get("counts", {}).get(primary_model, 0)) if primary_model else 0
        primary_blocked = bool(
            primary_model
            and (
                primary_model in disabled_models
                or quota_state.get("exhausted", {}).get(primary_model)
                or used_primary >= PRIMARY_SAFE_RPD_CEILING
            )
        )
        active_specs = [
            (m, lvl)
            for m, lvl in (pattern_specs[1:] if primary_blocked else pattern_specs)
            if m not in disabled_models and not quota_state.get("exhausted", {}).get(m)
        ]
        if not active_specs:
            print(f"[INFO] Deferring remaining {len(pending_chapters) - calls_made} KB pattern chapter(s) (daily quota reached).")
            break

        ch_body = _trim_chapter_on_boundaries(item["text"], MAX_CHAPTER_INPUT_CHARS)

        sys_inst = (
            "You are an expert SBI PO / IBPS Banking exam analyst.\n"
            "Analyze every question inside the chapter accurately, citing exact Question numbers (Q#) and Exam years/names.\n"
            "Keep your final report concise (<= 2,200 words) so it fits cleanly inside 20 KB."
        )
        prompt = (
            f"Subject: {item['subject']} | Book: '{item['book_title']}' | Chapter: {item['ch_title']}\n"
            "Analyze the examiner's question-setting pattern for this chapter.\n"
            "Structure your output strictly with these sections:\n"
            f"# Pattern Analysis: {item['ch_title']} ({item['book_title']})\n"
            "## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)\n"
            "## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)\n"
            "## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)\n"
            "## 4. Recurring Examiner Traps & Elimination Rules\n"
            "## 5. High-Yield Revision Checklist\n\n"
            f"CHAPTER CONTENT:\n{ch_body}"
        )

        txt, used_model = call_gemini_text(
            prompt,
            sys_inst,
            active_specs,
            api_key,
            quota_state,
            disabled_models,
            last_call_ts,
            api_state=api_state,
        )
        if not txt:
            if not (api_state and api_state.get("auth_failed")):
                prev_rec = kb_state.get(item["ch_key"])
                kb_state[item["ch_key"]] = {
                    **(prev_rec if isinstance(prev_rec, dict) else {}),
                    "failed_sha1": item["sha1"],
                    "failed_date": today_str,
                }
            break

        calls_made += 1
        safe_rel = _escape_html_comment_text(item["source_rel"])
        header = f"<!-- source-path: {safe_rel} | subject: {item['subject']} | chapter: {item['ch_num']} | pattern-analysis -->\n\n"
        footer = f"\n\n---\n- **Source Compendium:** `{item['source_rel']}` | **Subject:** `{item['subject']}` | **Analyzed:** {today_str} | **Engine:** `{used_model}`\n"
        allowed_txt = max(2000, MAX_PATTERN_MD_CHARS - len(header) - len(footer) - 8)
        trimmed_txt = trim_markdown_safe(txt, allowed_txt, max_bytes=MAX_PATTERN_MD_CHARS - len(header.encode('utf-8')) - len(footer.encode('utf-8')) - 16)
        atomic_write_text(item["out_path"], header + trimmed_txt + footer)

        kb_state[item["ch_key"]] = {
            "sha1": item["sha1"],
            "path": item["out_path"].as_posix(),
            "model": used_model,
            "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }

    for old_k in list(kb_state.keys()):
        if old_k not in active_keys:
            old_raw = kb_state[old_k].get("path", "") if isinstance(kb_state[old_k], dict) else ""
            if old_raw and Path(str(old_raw)).resolve() not in expected_kb_paths:
                safe_unlink(old_raw)
            del kb_state[old_k]

    for b_prefix, ch_list in books_meta.items():
        if not ch_list:
            continue
        master_p = DISTILLED_KB_DIR / f"{b_prefix}-patterns-master.md"
        ready = [c for c in ch_list if c["out_path"].is_file()]
        lines = [
            f"<!-- source-path: {_escape_html_comment_text(ch_list[0]['source_rel'])} | subject: {ch_list[0]['subject']} | patterns-master -->",
            "",
            f"# Examiner Pattern Index: {ch_list[0]['book_title']} ({len(ready)}/{len(ch_list)} Chapters Ready)",
            "",
        ]
        for c in sorted(ch_list, key=lambda x: x["ch_num"]):
            if c["out_path"].is_file():
                rel_p = c["out_path"].as_posix()
                lines.append(f"- **{c['ch_title']}:** {RAW_BASE}/{urllib.parse.quote(rel_p, safe='/')}")
            else:
                lines.append(f"- **{c['ch_title']}:** *(Queued for next run)*")
        atomic_write_text(master_p, "\n".join(lines) + "\n")

    for f in sorted(DISTILLED_KB_DIR.rglob("*"), reverse=True):
        if f.is_file() and f.resolve() not in expected_kb_paths:
            f.unlink(missing_ok=True)
        elif f.is_dir() and not any(f.iterdir()):
            f.rmdir()

    return calls_made


# ===== JOB 3: Daily Personalized Think-First Brief + 6-Q Rapid-Fire Deck =====

def _extract_deck_items(txt: str, today_str: str) -> tuple[list[dict], str]:
    """Extract ```json-deck``` (preferred) or last ```json``` block cleanly."""
    pattern_pref = re.compile(
        r"```json-deck[^\S\r\n]*\r?\n([\s\S]*?)\r?\n?```",
        flags=re.IGNORECASE,
    )
    pattern_any = re.compile(
        r"```(?:json-deck|json)[^\S\r\n]*\r?\n([\s\S]*?)\r?\n?```",
        flags=re.IGNORECASE,
    )
    matches = list(pattern_pref.finditer(txt))
    if not matches:
        matches = list(pattern_any.finditer(txt))

    deck_items: list[dict] = []
    brief_md = txt.strip()
    if matches:
        m_deck = matches[-1]
        raw_json = m_deck.group(1).strip()
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict) and isinstance(parsed.get("items"), list):
                parsed = parsed["items"]
            if isinstance(parsed, list):
                for idx, it in enumerate(parsed[:6], 1):
                    if isinstance(it, dict) and it.get("prompt"):
                        deck_items.append({
                            "id": str(it.get("id") or f"rf-{today_str}-{idx}"),
                            "category": str(it.get("category") or "SBI PO Rapid-Fire"),
                            "title": str(it.get("title") or f"Rapid-Fire #{idx}")[:75],
                            "framework": str(it.get("framework") or "P-R-E-P / O-B-Q"),
                            "prompt": str(it.get("prompt") or ""),
                            "sample_opener": str(it.get("sample_opener") or ""),
                        })
            brief_md = (txt[: m_deck.start()] + txt[m_deck.end() :]).strip()
        except Exception as e:
            print(f"[WARN] Failed parsing json-deck block: {e}")
            deck_items = []

    return deck_items, brief_md


def _generate_deck_fallback(
    today_str: str,
    context_summary: str,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    api_state: dict | None = None,
) -> tuple[list[dict], str]:
    schema = {
        "type": "ARRAY",
        "items": {
            "type": "OBJECT",
            "properties": {
                "id": {"type": "STRING"},
                "category": {"type": "STRING"},
                "title": {"type": "STRING"},
                "framework": {"type": "STRING"},
                "prompt": {"type": "STRING"},
                "sample_opener": {"type": "STRING"},
            },
            "required": ["id", "category", "title", "framework", "prompt", "sample_opener"],
        },
    }
    sys_inst = "You are an SBI PO Interview panelist generating 6 crisp rapid-fire oral interview questions."
    prompt = (
        f"Generate exactly 6 rapid-fire oral SBI PO Interview / Group Exercise questions for {today_str} "
        f"tailored to this candidate context:\n\n{context_summary[:8000]}"
    )
    raw, used_model = call_gemini_text(
        prompt,
        sys_inst,
        synth_specs,
        api_key,
        quota_state,
        disabled_models,
        last_call_ts,
        response_mime_type="application/json",
        response_schema=schema,
        api_state=api_state,
    )
    if not raw:
        return [], ""
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, list):
            return [], used_model
        items = []
        for idx, it in enumerate(parsed[:6], 1):
            if isinstance(it, dict) and it.get("prompt"):
                items.append({
                    "id": str(it.get("id") or f"rf-{today_str}-{idx}"),
                    "category": str(it.get("category") or "SBI PO Rapid-Fire"),
                    "title": str(it.get("title") or f"Rapid-Fire #{idx}")[:75],
                    "framework": str(it.get("framework") or "P-R-E-P / O-B-Q"),
                    "prompt": str(it.get("prompt") or ""),
                    "sample_opener": str(it.get("sample_opener") or ""),
                })
        return items, used_model
    except Exception as e:
        print(f"[WARN] Structured fallback deck JSON parse failed: {e}")
        return [], used_model


def _sample_diverse_items(chats: list[dict], field: str, limit: int = 10) -> list[str]:
    """Round-robin across recent chats so one verbose chat doesn't monopolize all slots."""
    buckets: list[list[str]] = []
    for c in chats[:15]:
        subj = canonical_subject(c.get("subject", "general"))
        if subj in EXCLUDED_SUBJECTS:
            continue
        items = c.get(field) or []
        formatted: list[str] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            if field == "active_recall":
                q = str(item.get("q") or "").strip()
                a = str(item.get("a") or "").strip()
                if q:
                    formatted.append(f"- [{subj}] {q} (Trap Ans: {a})")
            elif field == "thought_shifts":
                h = str(item.get("habit") or "").strip()
                t = str(item.get("trigger") or "").strip()
                if h and t:
                    formatted.append(f"- [{subj}] {h} -> {t}")
        if formatted:
            buckets.append(formatted)

    out: list[str] = []
    idx = 0
    while len(out) < limit:
        added = False
        for b in buckets:
            if idx < len(b):
                out.append(b[idx])
                added = True
                if len(out) >= limit:
                    break
        if not added:
            break
        idx += 1
    return out


def _load_confusable_pairs_summary(
    limit: int = 8,
    focus_topics: list[tuple[str, str]] | None = None,
) -> str:
    """LECTOR (arXiv:2508.03275): summarize neighbor/cluster/fallback concept pairs from semantic_graph.json."""
    gpath = TRACKER_DIR / "semantic_graph.json"
    graph: dict = {}
    if gpath.is_file():
        try:
            loaded = json.loads(gpath.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                graph = loaded
        except (OSError, ValueError):
            graph = {}
    root = ROOT_DIR if "ROOT_DIR" in globals() else None
    dual_hg = load_dual_hypergraph_from_disk(root, graph=graph)
    return build_confusable_pairs_summary(
        graph,
        limit=limit,
        include_fallback=True,
        focus_topics=focus_topics,
        dual_hypergraph=dual_hg,
    )


def run_daily_practice_brief(
    chats_map: dict[str, dict],
    state: dict,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: dict[str, float] | list[float],
    api_state: dict | None = None,
) -> int:
    today_str = ist_today_str()
    force = env_str("FORCE_DAILY_BRIEF", "0") == "1"
    existing_deck = load_json_safe(DAILY_DECK_PATH, {}) if DAILY_DECK_PATH.is_file() else {}
    deck_fresh = (
        isinstance(existing_deck, dict)
        and existing_deck.get("date") == today_str
        and bool(existing_deck.get("items"))
    )

    if (
        not force
        and state.get("daily_brief_date") == today_str
        and DAILY_BRIEF_PATH.is_file()
        and deck_fresh
    ):
        return 0
    if not api_key or (api_state and api_state.get("auth_failed")):
        return 0

    context_blocks = [
        ("Mentor Profile", read_text_safe(Path("mentor-profile.md"), 4000)),
        ("Preparation Timeline", read_text_safe(CORE_DIR / "Preparation Timeline.md", 1200)),
        ("Weak Areas & Mistake Radar", read_text_safe(CORE_DIR / "Weak Areas & Mistake Radar.md", 4000)),
        ("Mock Scoreboard", read_text_safe(CORE_DIR / "Mock Scoreboard.md", 1800)),
        ("Semantic Synthesis", read_text_safe(CORE_DIR / "Semantic Synthesis.md", 2200)),
    ]
    non_empty_ctx = [f"### {title}\n{txt.strip()}" for title, txt in context_blocks if txt.strip()]

    if not non_empty_ctx and not chats_map:
        return 0

    chats = sorted(
        chats_map.values(),
        key=lambda c: (str(c.get("date", "")), float(c.get("mtime", 0) or 0)),
        reverse=True,
    )
    recall_pool = _sample_diverse_items(chats, "active_recall", limit=10)
    shift_pool = _sample_diverse_items(chats, "thought_shifts", limit=10)
    ctx_str = "\n\n".join(non_empty_ctx) if non_empty_ctx else "(No core profile notes yet.)"
    recall_str = "\n".join(recall_pool) or "- None yet."
    shift_str = "\n".join(shift_pool) or "- None yet."
    focus_topics: list[tuple[str, str]] = []
    seen_focus: set[tuple[str, str]] = set()
    for c in chats:
        for m in (c.get("mistakes") or []):
            if not isinstance(m, dict):
                continue
            s = str(m.get("subject") or c.get("subject") or "").strip()
            t = str(m.get("topic") or "").strip()
            key = (s.lower(), t.lower())
            if t and key not in seen_focus:
                seen_focus.add(key)
                focus_topics.append((s, t))
                if len(focus_topics) >= 6:
                    break
        if len(focus_topics) >= 6:
            break
    sem_pairs_str = _load_confusable_pairs_summary(limit=8, focus_topics=focus_topics)

    calls_used = 0

    if not force and state.get("daily_brief_date") == today_str and DAILY_BRIEF_PATH.is_file() and not deck_fresh:
        deck_items, deck_model = _generate_deck_fallback(
            today_str,
            f"{ctx_str}\n\nRecent Trap Checks:\n{recall_str}",
            synth_specs,
            api_key,
            quota_state,
            disabled_models,
            last_call_ts,
            api_state=api_state,
        )
        if deck_items:
            atomic_write_text(
                DAILY_DECK_PATH,
                json.dumps({"date": today_str, "model": deck_model, "items": deck_items}, indent=2, ensure_ascii=False),
            )
            return 1
        return 0

    sys_inst = (
        "You are an elite SBI PO 2027 mentor & Interview panelist creating a daily 'Think-First' practice brief "
        "AND a 6-question Rapid-Fire Oral Interview Deck.\n"
        "Answers must stay at the bottom of the brief so questions can be attempted unspoiled."
    )
    prompt = (
        f"Generate BOTH outputs for {today_str}:\n\n"
        "PART 1 — Compact Markdown Brief (<= 1,800 words):\n"
        f"# Daily Think-First Practice Brief ({today_str})\n"
        "## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)\n"
        "## 2. 3 PYQ-Pattern GA / Banking Questions\n"
        "## 3. Verification & Optimal 5-Second Triggers\n"
        "- LECTOR Contrast Pairing (REQUIRED): include an explicit `*LECTOR Pair:* <Concept A> vs. <Concept B>` line on every drill tied to a Radar 'Pair: ...' or a Semantic Pair below (and at least 2 paired look-alike drills overall even when the Radar is empty, e.g., 'Only a few' vs. 'Only', SDF vs. Reverse Repo, SI vs. CI).\n"
        "- EDF Scaffold Fading (REQUIRED): put an explicit `*Scaffold:* [<tier>]` tag under every drill heading in Section 1 using accuracy when known or the Radar tier: `<50%` or `Worked + Faded Step` (3+ mistakes or 2+ High-Conf) -> worked example + 1 faded step; `50-80%` or `Mains Trap + Hint Cue` (2 mistakes or 1 High-Conf) -> unspoiled Mains trap drill + 1-line hint cue; `>80%` or `Prelims Cold Sprint` (no/1 ordinary mistake) -> timed Prelims shortcut sprint (no hints).\n"
        "- LookAlike Distractors (REQUIRED for MCQs): anchor on the correct solution first, derive every wrong option from one realistic student bug, and list `- **Trap (X):** <1-line named misconception>` only inside Section 3 solutions so it stays hidden until grading.\n\n"
        "PART 2 — Append at the very end an exact ```json-deck``` code block containing a JSON array of "
        "6 rapid-fire oral SBI PO Interview / Group Exercise / Conversation Initiation questions tailored to the candidate's profile & recent notes. "
        "Each item MUST have keys: id, category, title, framework, prompt, sample_opener.\n\n"
        f"CONTEXT:\n{ctx_str}\n\n"
        f"Confusable Concept Pairs (semantic_graph.json):\n{sem_pairs_str}\n\n"
        f"Recent Trap Checks:\n{recall_str}\n\n"
        f"Recent Thought-Process Shifts:\n{shift_str}"
    )

    txt, used_model = call_gemini_text(
        prompt,
        sys_inst,
        synth_specs,
        api_key,
        quota_state,
        disabled_models,
        last_call_ts,
        api_state=api_state,
    )
    if not txt:
        return 0
    calls_used += 1

    deck_items, brief_md = _extract_deck_items(txt, today_str)
    footer = f"\n\n> Generated on `{today_str}` via `{used_model}`\n"
    clean_brief = trim_markdown_safe(brief_md, MAX_DAILY_BRIEF_CHARS - len(footer) - 8, max_bytes=MAX_DAILY_BRIEF_CHARS - len(footer.encode('utf-8')) - 16)
    atomic_write_text(DAILY_BRIEF_PATH, clean_brief + footer)

    deck_model = used_model
    if not deck_items and not (api_state and api_state.get("auth_failed")):
        deck_items, fb_model = _generate_deck_fallback(
            today_str,
            f"{ctx_str}\n\nRecent Trap Checks:\n{recall_str}",
            synth_specs,
            api_key,
            quota_state,
            disabled_models,
            last_call_ts,
            api_state=api_state,
        )
        if fb_model:
            calls_used += 1
            deck_model = fb_model

    if deck_items:
        atomic_write_text(
            DAILY_DECK_PATH,
            json.dumps({"date": today_str, "model": deck_model, "items": deck_items}, indent=2, ensure_ascii=False),
        )
        state["daily_brief_date"] = today_str
    else:
        state["daily_brief_date"] = ""

    return calls_used


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    TOPIC_MASTERY_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_KB_DIR.mkdir(parents=True, exist_ok=True)

    api_key = GeminiKeyRing.from_env()
    synth_specs = parse_model_specs("GEMINI_PRECACHE_MODELS", SYNTH_SPECS_DEFAULT)
    pattern_specs = parse_model_specs("GEMINI_PATTERN_MODELS", PATTERN_SPECS_DEFAULT)

    chats_map = load_all_journal_chats()
    state = load_json_safe(
        STATE_PATH,
        {"version": 2, "daily_brief_date": "", "topics": {}, "kb_chapters": {}},
        backup_on_corrupt=True,
    )
    if not isinstance(state, dict):
        state = {"version": 2, "daily_brief_date": "", "topics": {}, "kb_chapters": {}}
    state.setdefault("topics", {})
    state.setdefault("kb_chapters", {})

    quota_state = load_quota_state()
    api_key.sync_quota_state(quota_state)
    if len(api_key) > 1:
        print(f"precache.py: loaded {len(api_key)} Gemini API key(s) for automatic fallback.")
    disabled_models: set[str] = set()
    last_call_ts: dict[str, float] = {}
    api_state = {"auth_failed": False}

    topic_calls = 0
    brief_calls = 0
    kb_calls = 0

    try:
        # Priority 1: 5-Layer Sequential Topic Mastery Folding (0-RPD tail append for <2 seg delta)
        topic_calls = run_topic_mastery_folding(
            chats_map, state, synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
        )
        # Priority 2: Daily Think-First Brief + 6-Q Rapid-Fire Deck (1x/day)
        brief_calls = run_daily_practice_brief(
            chats_map, state, synth_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
        )
        # Priority 3: Background KB Compendium Chapter Pattern Analyzer (with Flash fallback)
        kb_calls = run_kb_compendium_analyzer(
            state, pattern_specs, api_key, quota_state, disabled_models, last_call_ts, api_state=api_state
        )
    finally:
        state["version"] = 2
        state["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        atomic_write_text(STATE_PATH, json.dumps(state, indent=2, ensure_ascii=False))
        save_quota_state(quota_state)

    print(
        f"precache.py complete: topic_calls={topic_calls}, brief_calls={brief_calls}, "
        f"kb_pattern_calls={kb_calls}, cached_topics={len(state.get('topics', {}))}, "
        f"cached_kb_chapters={len(state.get('kb_chapters', {}))}, "
        f"quota_counts={quota_state.get('counts', {})}, auth_failed={api_state['auth_failed']}"
    )


if __name__ == "__main__":
    main()
