from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import urllib.parse
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from fnmatch import fnmatch
from pathlib import Path

try:
    import numpy as np
except ImportError:
    np = None

CORE_DIR = Path("core")
OUT_DIR = Path("_ai_bundles")
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
SIDX_DIR = OUT_DIR / "sidx"
IDX_DIR = OUT_DIR / "idx"
VECS_DIR = OUT_DIR / "vecs"
AUDIO_DIR = OUT_DIR / "audio"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
EMBED_SHARDS_DIR = TRACKER_DIR / "embeddings"
LEGACY_EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
DAILY_DECK_PATH = CORE_DIR / "Daily Rapid-Fire Deck.json"
AUDIO_MANIFEST_PATH = AUDIO_DIR / "manifest.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"

ALLOWED_EXTS = {".md", ".txt"}
MAX_PART_BYTES = int(os.environ.get("KB_MAX_PART_BYTES", "30000"))
MAX_INDEX_BYTES = int(os.environ.get("KB_MAX_INDEX_BYTES", "28000"))
MAX_SEMANTIC_PACK_BYTES = int(os.environ.get("KB_MAX_SEMANTIC_BYTES", "28000"))
MAX_SIDX_BYTES = int(os.environ.get("KB_MAX_SIDX_BYTES", "27500"))
MAX_JSON_SHARD_BYTES = int(os.environ.get("KB_MAX_JSON_SHARD_BYTES", "350000"))
MAX_URLS_PER_PROMPT = 20
MEGA_SESSION_RAW_PARTS = 4
MAX_RECENT_FILE_BYTES = 20_000
MAX_RECENT_TOTAL_BYTES = 29_000
MAX_RECENT_DIGEST_BYTES = 22_000
RECENT_DAYS = 14

# MUVERA & MRL-256 int8 parameters (deterministic PRNG seed shared with index.html JS)
MRL_DIM = 256
MUVERA_SEED = 0x9E3779B9
MUVERA_REPS = 16
MUVERA_KSIM = 6       # 64 SimHash buckets per rep
MUVERA_PROJ = 4       # 16 * 64 * 4 = 4096-dim int8 FDE
MUVERA_FDE_DIM = MUVERA_REPS * (1 << MUVERA_KSIM) * MUVERA_PROJ

REPO = (os.environ.get("GITHUB_REPOSITORY") or "inikashx-hub/ai-kb").strip() or "inikashx-hub/ai-kb"
BRANCH = (os.environ.get("GITHUB_REF_NAME") or os.environ.get("KB_BRANCH") or "main").strip() or "main"
RAW_BASE = (
    f"https://raw.githubusercontent.com/"
    f"{urllib.parse.quote(REPO.strip('/'), safe='/')}/"
    f"{urllib.parse.quote(BRANCH.strip('/'), safe='/')}"
)
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"
NOW_UTC = datetime.now(timezone.utc)
TODAY = NOW_UTC.date()

EXCLUDED_HOT_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("KB_EXCLUDE_HOT_SUBJECTS", "miscellaneous").split(",")
    if s.strip()
}

FENCE = "`" * 3
SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

CORE_SUBJECTS = [
    ("distilled", "Distilled"),
    ("maths", "Maths"),
    ("reasoning", "Reasoning"),
    ("english", "English"),
    ("general-awareness", "General Awareness"),
    ("miscellaneous", "Miscellaneous"),
]
SUBJECT_RANK = {slug: f"{idx:02d}" for idx, (slug, _) in enumerate(CORE_SUBJECTS)}
SUBJECT_ALIASES = {
    "distilled": ("distilled", "Distilled"),
    "maths": ("maths", "Maths"),
    "math": ("maths", "Maths"),
    "quant": ("maths", "Maths"),
    "quantitative-aptitude": ("maths", "Maths"),
    "reasoning": ("reasoning", "Reasoning"),
    "logical-reasoning": ("reasoning", "Reasoning"),
    "english": ("english", "English"),
    "general-awareness": ("general-awareness", "General Awareness"),
    "ga": ("general-awareness", "General Awareness"),
    "banking-ga": ("general-awareness", "General Awareness"),
    "gk": ("general-awareness", "General Awareness"),
    "books": ("general-awareness", "General Awareness"),
    "kb": ("general-awareness", "General Awareness"),
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

SIDX_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "what", "when",
    "where", "which", "your", "will", "into", "about", "there", "these", "those",
    "their", "then", "than", "some", "such", "also", "only", "more", "most",
    "very", "just", "like", "been", "were", "they", "them", "here", "each",
    "file", "part", "chat", "model", "user", "using", "following", "among",
    "none", "both", "neither", "either", "page", "http", "https", "raw",
    "github", "githubusercontent", "com", "main", "bundles", "packs", "chats",
    "distilled", "updated", "created", "summary", "takeaways", "other",
    "system", "instructions", "attachment", "prompt", "untitled",
}
SIDX_SHORT_WHITELIST = {
    "di", "ga", "gk", "si", "ci", "rc", "po", "ai", "kb", "ge",
    "pj", "cr", "lr", "qa", "va", "gd", "pi", "cp", "sp", "mp",
    "ap", "gp", "hp", "it", "hr", "fx", "x", "y", "z",
}

_N_MUVERA_BUCKETS = 1 << MUVERA_KSIM
_HAMMING_ROWS = [
    [bin(a ^ b).count("1") for b in range(_N_MUVERA_BUCKETS)]
    for a in range(_N_MUVERA_BUCKETS)
]
_HAMMING_MAT_NP = np.array(_HAMMING_ROWS, dtype=np.int32) if np is not None else None


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def truncate_utf8_lines(text: str, max_bytes: int) -> str:
    if utf8_len(text) <= max_bytes:
        return text
    out_lines: list[str] = []
    cur = 0
    for ln in text.splitlines(keepends=True):
        lb = utf8_len(ln)
        if cur + lb > max_bytes:
            break
        out_lines.append(ln)
        cur += lb
    if out_lines:
        return "".join(out_lines).rstrip("\n") + "\n"
    raw = text.encode("utf-8")[: max(0, max_bytes - 1)]
    return raw.decode("utf-8", errors="ignore").rstrip("\n") + "\n"


def raw_url_for(rel_path: str | Path) -> str:
    rel = rel_path.as_posix() if isinstance(rel_path, Path) else str(rel_path).lstrip("/")
    return f"{RAW_BASE}/{urllib.parse.quote(rel, safe='/')}"


def encode_url_if_needed(url: str) -> str:
    u = str(url or "").strip()
    if not u:
        return ""
    if u.startswith(("http://", "https://")):
        parts = urllib.parse.urlsplit(u)
        safe_path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/")
        return urllib.parse.urlunsplit((parts.scheme, parts.netloc, safe_path, parts.query, parts.fragment))
    return urllib.parse.quote(urllib.parse.unquote(u), safe="/")


def sha1_short(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:4]


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default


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


def decode_f16_to_mrl256(b64: str) -> list[float] | None:
    try:
        raw = base64.b64decode(b64.encode("ascii"))
        n = min(MRL_DIM, len(raw) // 2)
        if n < MRL_DIM:
            return None
        vals = list(struct.unpack(f"<{n}e", raw[: n * 2]))
        if not all(math.isfinite(v) for v in vals):
            return None
        norm = math.sqrt(sum(v * v for v in vals))
        if not math.isfinite(norm) or norm <= 1e-12:
            return None
        return [v / norm for v in vals]
    except Exception:
        return None


def quantize_int8_b64(vec: list[float]) -> tuple[str, float]:
    clean = [v if math.isfinite(v) else 0.0 for v in vec]
    max_abs = max((abs(v) for v in clean), default=0.0)
    if max_abs <= 1e-12 or not math.isfinite(max_abs):
        q_zero = bytes(len(clean))
        return base64.b64encode(q_zero).decode("ascii"), 1.0
    scale = max_abs / 127.0
    q = bytes(((int(round(max(-127.0, min(127.0, v / scale)))) + 256) % 256) for v in clean)
    return base64.b64encode(q).decode("ascii"), float(f"{scale:.9g}")


def load_sharded_mrl256_vectors() -> tuple[dict[str, list[float]], dict[str, dict]]:
    """Read semantic.py's 768d f16 shards and slice/L2-normalize top 256 MRL dims."""
    vecs_256: dict[str, list[float]] = {}
    unit_meta: dict[str, dict] = {}

    manifest = load_json_safe(EMBED_SHARDS_DIR / "manifest.json", {})
    if isinstance(manifest, dict):
        unit_meta = manifest.get("unit_meta") or {}

    if EMBED_SHARDS_DIR.exists():
        for p in sorted(EMBED_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            for uid, rec in (data.get("items") or {}).items():
                if isinstance(rec, dict) and rec.get("vec_f16"):
                    v = decode_f16_to_mrl256(rec["vec_f16"])
                    if v is not None:
                        vecs_256[uid] = v

    if not vecs_256 and LEGACY_EMBEDDINGS_PATH.exists():
        leg = load_json_safe(LEGACY_EMBEDDINGS_PATH, {})
        for uid, rec in (leg.get("items") or {}).items():
            if isinstance(rec, dict) and rec.get("vec_f16"):
                v = decode_f16_to_mrl256(rec["vec_f16"])
                if v is not None:
                    vecs_256[uid] = v

    return vecs_256, unit_meta


def build_muvera_projections():
    """Deterministic bit-identical PRNG projection tables shared with browser JS."""
    state = MUVERA_SEED & 0xFFFFFFFF

    def next_u32() -> int:
        nonlocal state
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        return state & 0xFFFFFFFF

    h_mats = []
    s_vecs = []
    p_maps = []
    for _ in range(MUVERA_REPS):
        h_rep = []
        for _ in range(MUVERA_KSIM):
            h_rep.append([1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM)])
        h_mats.append(h_rep)
        s_vecs.append([1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM)])
        p_maps.append([next_u32() % MUVERA_PROJ for _ in range(MRL_DIM)])
    return h_mats, s_vecs, p_maps


def compute_doc_muvera_fde(vecs_256: list[list[float]], proj_tables) -> tuple[str, float] | None:
    """Unnormalized MUVERA FDE scaled by 1/MUVERA_REPS so <Q_FDE, D_FDE> estimates mean Chamfer."""
    if not vecs_256:
        return None
    h_mats, s_vecs, p_maps = proj_tables
    n_buckets = _N_MUVERA_BUCKETS
    fde = [0.0] * MUVERA_FDE_DIM
    inv_reps = 1.0 / float(MUVERA_REPS)

    if np is not None and _HAMMING_MAT_NP is not None:
        v_mat = np.array(vecs_256, dtype=np.float32)
        for r in range(MUVERA_REPS):
            h_np = np.array(h_mats[r], dtype=np.float32)
            bits = (v_mat @ h_np.T) >= 0.0
            b_ids = np.zeros(len(vecs_256), dtype=np.int32)
            for k in range(MUVERA_KSIM):
                b_ids |= bits[:, k].astype(np.int32) << k

            signed = v_mat * np.array(s_vecs[r], dtype=np.float32)
            p_arr = np.array(p_maps[r], dtype=np.int32)

            b_sums = np.zeros((n_buckets, MUVERA_PROJ), dtype=np.float32)
            b_cnts = np.zeros(n_buckets, dtype=np.int32)
            for p_idx in range(MUVERA_PROJ):
                mask = p_arr == p_idx
                if np.any(mask):
                    np.add.at(b_sums[:, p_idx], b_ids, signed[:, mask].sum(axis=1))
            np.add.at(b_cnts, b_ids, 1)

            non_empty = np.where(b_cnts > 0)[0]
            if len(non_empty) == 0:
                continue
            b_sums[non_empty] /= b_cnts[non_empty, None]

            empty = np.where(b_cnts == 0)[0]
            if len(empty) > 0:
                best_idx = np.argmin(_HAMMING_MAT_NP[np.ix_(empty, non_empty)], axis=1)
                b_sums[empty] = b_sums[non_empty[best_idx]]

            base_off = r * n_buckets * MUVERA_PROJ
            fde[base_off : base_off + n_buckets * MUVERA_PROJ] = (b_sums * inv_reps).reshape(-1).tolist()
    else:
        for r in range(MUVERA_REPS):
            h_r = h_mats[r]
            s_r = s_vecs[r]
            p_r = p_maps[r]
            b_sums = [[0.0] * MUVERA_PROJ for _ in range(n_buckets)]
            b_cnts = [0] * n_buckets
            for v in vecs_256:
                b = 0
                for k in range(MUVERA_KSIM):
                    if sum(h_r[k][j] * v[j] for j in range(MRL_DIM)) >= 0.0:
                        b |= (1 << k)
                for j in range(MRL_DIM):
                    b_sums[b][p_r[j]] += s_r[j] * v[j]
                b_cnts[b] += 1

            non_empty = [b for b in range(n_buckets) if b_cnts[b] > 0]
            if not non_empty:
                continue
            for b in non_empty:
                inv_c = 1.0 / b_cnts[b]
                for p_idx in range(MUVERA_PROJ):
                    b_sums[b][p_idx] *= inv_c
            for eb in range(n_buckets):
                if b_cnts[eb] == 0:
                    best_nb = min(non_empty, key=lambda nb: _HAMMING_ROWS[eb][nb])
                    b_sums[eb] = list(b_sums[best_nb])

            base_off = r * n_buckets * MUVERA_PROJ
            for b in range(n_buckets):
                for p_idx in range(MUVERA_PROJ):
                    fde[base_off + b * MUVERA_PROJ + p_idx] = b_sums[b][p_idx] * inv_reps

    return quantize_int8_b64(fde)


def _git_shallow_boundaries() -> tuple[bool, set[str]]:
    try:
        is_sh = subprocess.check_output(
            ["git", "rev-parse", "--is-shallow-repository"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip().lower() == "true"
        if not is_sh:
            return False, set()
        roots = subprocess.check_output(
            ["git", "rev-list", "--max-parents=0", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        return True, {ln.strip() for ln in roots.splitlines() if ln.strip()}
    except Exception:
        return False, set()


def get_git_created_timestamps() -> dict[Path, float]:
    created: dict[Path, float] = {}
    try:
        is_sh, boundaries = _git_shallow_boundaries()
        out = subprocess.check_output(
            ["git", "-c", "core.quotePath=false", "log", "--diff-filter=A", "--reverse", "--name-only", "--format=__TS__:%H:%ct"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_ts = 0.0
        skip_commit = False
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__TS__:"):
                parts = line[7:].split(":", 1)
                chash = parts[0] if parts else ""
                skip_commit = is_sh and chash in boundaries
                try:
                    cur_ts = float(parts[1]) if len(parts) > 1 else 0.0
                except ValueError:
                    cur_ts = 0.0
            elif not skip_commit:
                p = Path(line)
                if p not in created and cur_ts > 0:
                    created[p] = cur_ts
    except Exception:
        pass
    return created


def get_git_recent_dates(days: int) -> dict[Path, date]:
    recent_map: dict[Path, date] = {}
    try:
        is_sh, boundaries = _git_shallow_boundaries()
        out = subprocess.check_output(
            ["git", "-c", "core.quotePath=false", "log", f"--since={days} days ago", "--name-only", "--format=__DATE__:%H:%cs"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_date = TODAY
        skip_commit = False
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__DATE__:"):
                parts = line[9:].split(":", 1)
                chash = parts[0] if parts else ""
                skip_commit = is_sh and chash in boundaries
                try:
                    cur_date = datetime.strptime(parts[1], "%Y-%m-%d").date() if len(parts) > 1 else TODAY
                except ValueError:
                    cur_date = TODAY
            elif not skip_commit:
                p = Path(line)
                if p not in recent_map:
                    recent_map[p] = cur_date
    except Exception:
        pass
    return recent_map


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    clean = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    match = re.match(r"^---\s*\n(.*?)\n---\s*(?:\n|$)", clean, re.DOTALL)
    if not match:
        return {}, clean
    block = match.group(1)
    meta: dict[str, str] = {}
    for ln in block.splitlines():
        s = ln.strip()
        if not s or s.startswith("#"):
            continue
        if re.match(r"^[A-Za-z_][A-Za-z0-9_-]*\s*:", ln):
            k, v = ln.split(":", 1)
            meta[k.strip().lower()] = v.strip()
        elif re.match(r"^(?:\s+-|\s+)", ln):
            continue
        else:
            return {}, clean
    if not meta:
        return {}, clean
    return meta, clean[match.end() :]


def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---\s*START OF FILE.*?---\s*\n+", "", text, flags=re.MULTILINE).strip()


def get_line_fence_state(lines: list[str]) -> list[tuple[bool, str, str, int]]:
    """Per-line (in_fence_body, fence_header, fence_char, fence_len). Unclosed EOF fences are unwound."""
    n = len(lines)
    state: list[tuple[bool, str, str, int]] = [(False, "", "", 0)] * n
    in_fence = False
    f_char = ""
    f_len = 0
    f_hdr = ""
    open_idx = -1

    for idx, raw_ln in enumerate(lines):
        ln = raw_ln.rstrip("\r\n")
        if not in_fence:
            state[idx] = (False, "", "", 0)
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                f_char = m.group(1)[0]
                f_len = len(m.group(1))
                f_hdr = ln
                open_idx = idx
        else:
            state[idx] = (True, f_hdr, f_char, f_len)
            if re.match(rf"^[ \t]{{0,3}}{re.escape(f_char)}{{{f_len},}}[ \t]*$", ln):
                in_fence = False
                f_char = ""
                f_len = 0
                f_hdr = ""
                open_idx = -1

    if in_fence and open_idx >= 0:
        for k in range(open_idx + 1, n):
            state[k] = (False, "", "", 0)

    return state


def compact_outside_fences(text: str) -> str:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    f_states = get_line_fence_state(lines)
    out: list[str] = []
    blank_streak = 0

    for ln, (in_fence, _, _, _) in zip(lines, f_states):
        if in_fence:
            blank_streak = 0
            out.append(ln)
            continue
        s = ln.strip()
        if not s:
            blank_streak += 1
            if blank_streak <= 1:
                out.append("")
        else:
            blank_streak = 0
            out.append(ln.rstrip())
    return "\n".join(out).strip()


def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower()
    return slug or "general"


def short_slug(name: str, max_len: int = 36) -> str:
    s = sanitize_slug(name)
    if len(s) <= max_len:
        return s
    return f"{s[: max(8, max_len - 5)].rstrip('-')}-{sha1_short(s)}"


def canonical_topic_key(slug: str) -> str:
    filler = {"and", "or", "the", "of", "in", "for", "on", "to", "with"}
    parts: list[str] = []
    for tok in slug.split("-"):
        if not tok or tok in filler:
            continue
        if len(tok) > 4 and tok.endswith("ies"):
            tok = tok[:-3] + "y"
        elif len(tok) > 4 and tok.endswith("es") and not tok.endswith(("ses", "xes", "zes")):
            tok = tok[:-2]
        elif len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
            tok = tok[:-1]
        parts.append(tok)
    return "-".join(parts) or slug


def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq", "di", "sbi", "po", "ibps"} else w.capitalize()
        for w in s.split()
    ) or "General"


def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)


def parse_topic_mastery_path(p: Path) -> tuple[str, str, str, str]:
    rel = p.relative_to(CORE_DIR / "topic-mastery").parts
    if len(rel) >= 3:
        exam = sanitize_slug(rel[0])
        subj = normalize_subject(rel[1], "general-awareness")[0]
        raw_topic = Path(rel[2]).stem if len(rel) == 3 else " ".join([*rel[2:-1], Path(rel[-1]).stem])
        return exam, subj, short_slug(raw_topic, 36), prettify_label(raw_topic)
    if len(rel) == 2:
        first_slug = sanitize_slug(rel[0])
        raw_topic = Path(rel[1]).stem
        if first_slug in SUBJECT_ALIASES:
            return DEFAULT_EXAM, SUBJECT_ALIASES[first_slug][0], short_slug(raw_topic, 36), prettify_label(raw_topic)
        stem = raw_topic.lower()
        for prefix in sorted(SUBJECT_ALIASES.keys(), key=len, reverse=True):
            if stem.startswith(prefix + "-"):
                subj = SUBJECT_ALIASES[prefix][0]
                raw_t = stem[len(prefix) + 1 :]
                return first_slug, subj, short_slug(raw_t, 36), prettify_label(raw_t)
        return first_slug, "general-awareness", short_slug(raw_topic, 36), prettify_label(raw_topic)
    stem = p.stem.lower()
    for prefix in sorted(SUBJECT_ALIASES.keys(), key=len, reverse=True):
        if stem.startswith(prefix + "-"):
            subj = SUBJECT_ALIASES[prefix][0]
            raw_t = stem[len(prefix) + 1 :]
            return DEFAULT_EXAM, subj, short_slug(raw_t, 36), prettify_label(raw_t)
    return DEFAULT_EXAM, "general-awareness", short_slug(stem, 36), prettify_label(stem)


def infer_exam_subject_topic(
    path: Path, clean_title: str, base_root: str, fm_meta: dict[str, str] | None = None
) -> tuple[str, str, str, str, str]:
    fm = fm_meta or {}
    parts = path.parts
    exam = sanitize_slug(fm["exam"]) if fm.get("exam") else DEFAULT_EXAM
    topic_folder = ""

    if len(parts) >= 4 and parts[0] == base_root and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(parts[2])
        raw_subj = parts[3] if len(parts) >= 5 else ("general-awareness" if base_root == "kb" else "miscellaneous")
        subj_slug, subj_label = normalize_subject(raw_subj, "general-awareness" if base_root == "kb" else "miscellaneous")
        if len(parts) >= 6:
            topic_folder = " ".join(parts[4:-1])
    elif len(parts) > 2 and parts[0] == base_root:
        subj_slug, subj_label = normalize_subject(parts[1], "general-awareness" if base_root == "kb" else "miscellaneous")
        if len(parts) > 3:
            topic_folder = " ".join(parts[2:-1])
    elif base_root == "kb":
        subj_slug, subj_label = "general-awareness", "General Awareness"
    else:
        subj_slug, subj_label = "miscellaneous", "Miscellaneous"

    if fm.get("topic"):
        t_label = " ".join(fm["topic"].split())
        t_slug = short_slug(t_label, 36)
    elif topic_folder:
        t_label = prettify_label(topic_folder)
        t_slug = short_slug(topic_folder, 36)
    else:
        t = clean_display_title(clean_title)
        t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s+#\d+$", "", t)
        t_label = " ".join(t.split()).strip(" -_:.") or clean_title
        t_slug = short_slug(t_label, 36)

    return exam, subj_slug, subj_label, t_slug, t_label


def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")


def make_chapter_slug(num: int, title: str) -> str:
    body_slug = short_slug(title, 32).strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"


def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:28_000]
    has_toc_hdr = bool(re.search(r"(?i)\b(?:table of contents|included topic chapters|chapter index)\b", head))
    raw_counted = re.findall(
        r"\b(0?[1-9]|[1-9]\d)\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{3,65}?)\s*\(\d+\)",
        head,
    )
    raw = list(raw_counted)
    if has_toc_hdr:
        raw.extend(
            re.findall(
                r"\b(0?[1-9]|[1-9]\d)\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
                head,
            )
        )
    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.split()).strip(" .:-")
        low = clean.lower()
        if (
            len(clean) >= 5
            and "answer:" not in low
            and "?" not in clean
            and " exam " not in low
            and not low.startswith(("option ", "statement "))
        ):
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 130:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None

    m_num = re.match(r"^(?:chapter\s+)?0?(\d{1,2})\s*[.:)\-]\s*(.+)$", cleaned, re.IGNORECASE)
    hits: list[tuple[int, str, str]] = []
    for num, ch_name in known_chapters:
        if m_num:
            if int(m_num.group(1)) != num:
                continue
            rest = m_num.group(2).strip()
            if re.fullmatch(rf"{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?", rest, re.IGNORECASE):
                hits.append((num, f"{num}. {ch_name}", ch_name))
        else:
            if re.fullmatch(
                rf"(?:chapter\s+0?{num}[:.\s-]*)?{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?",
                cleaned,
                re.IGNORECASE,
            ):
                hits.append((num, f"{num}. {ch_name}", ch_name))
    if not hits:
        return None
    hits.sort(key=lambda h: len(h[2]), reverse=True)
    return hits[0]


def find_chapter_markers(line: str, known_chapters: list[tuple[int, str]] | None = None) -> list[str]:
    cleaned = strip_md_noise(line)
    if not cleaned:
        return []
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return []

    numbered = re.findall(r"\b(\d{1,2}\.\s+[^()\n]{3,70}\(\d+\))", cleaned)
    if numbered:
        return [n.strip()[:90] for n in numbered]

    if known_chapters:
        m_known = match_known_chapter(line, known_chapters)
        if m_known:
            return [m_known[1]]

    m_h = re.match(r"^#{1,2}\s+(.+)$", line.strip())
    if m_h:
        txt = strip_md_noise(m_h.group(1))
        if txt and txt.lower() not in {"table of contents", "contents", "index", "user", "model"}:
            return [txt[:90]]

    return []


def split_utf8_safe(text: str, max_bytes: int) -> list[str]:
    raw = text.encode("utf-8")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        piece = raw[pos : pos + step].decode("utf-8", errors="ignore")
        consumed = utf8_len(piece)
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out


def extract_all_user_questions_from_chunk(
    chunk_text: str, is_chat: bool | None = None, starts_in_model: bool = False
) -> list[str]:
    """Extract compact 78-char fingerprints of ## User turns or non-Model Q# items in a <=30KB chunk."""
    lines = chunk_text.splitlines()
    f_states = get_line_fence_state(lines)
    if is_chat is None:
        is_chat = bool(re.search(r"(?m)^##\s+(?:User|Model)\s*$", chunk_text))
    in_model = starts_in_model if is_chat else False
    questions: list[str] = []
    i = 0

    while i < len(lines):
        ln = lines[i]
        in_fence, _, _, _ = f_states[i]
        if in_fence:
            i += 1
            continue
        if re.match(r"^##\s+Model\s*$", ln):
            in_model = True
            i += 1
            continue
        if re.match(r"^##\s+User\s*$", ln):
            in_model = False
            j = i + 1
            buf = []
            while j < len(lines) and not re.match(r"^(---|##\s+(?:Model|User|Other)\b)", lines[j].strip()):
                s = lines[j].strip()
                if s and not s.startswith("[Attachment:") and not s.startswith("<!--"):
                    buf.append(strip_md_noise(s))
                    if len(" ".join(buf)) >= 85:
                        break
                j += 1
            q_str = " ".join(" ".join(buf).split())[:78]
            if q_str:
                questions.append(q_str)
        elif re.match(r"^##\s+Other\s*$", ln):
            in_model = False
        elif not in_model and re.match(r"^(?:[#\s*\-]*)?Q?\d{1,4}[.)]\s+\S", ln.strip()):
            q_str = strip_md_noise(ln)[:78]
            if q_str and len(questions) < 60:
                questions.append(q_str)
        i += 1
    return questions[:60]


def split_plain_large_body_rich(body: str, max_bytes: int, context_prefix: str = "") -> list[dict]:
    """Fence-aware <=30KB splitter tracking turn ranges, fraction spans, and User/Q# questions."""
    total_len = max(1, len(body))
    is_chat = bool(re.search(r"(?m)^##\s+(?:User|Model)\s*$", body))
    if utf8_len(body) <= max_bytes and not context_prefix:
        qs = extract_all_user_questions_from_chunk(body, is_chat=is_chat, starts_in_model=False)
        turns = len(re.findall(r"(?m)^##\s+User\s*$", body))
        return [{
            "text": body,
            "turn_start": 1 if turns >= 1 else 0,
            "turn_end": turns,
            "frac_start": 0.0,
            "frac_end": 1.0,
            "questions": qs,
        }]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64)
    lines = body.splitlines(keepends=True)
    n = len(lines)
    if n == 0:
        return [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]

    f_states = get_line_fence_state(lines)
    in_fence_at = [fs[0] for fs in f_states]
    fence_hdr_at = [fs[1] for fs in f_states]
    fence_char_at = [fs[2] for fs in f_states]
    fence_len_at = [fs[3] for fs in f_states]

    line_char_start: list[int] = []
    line_turn_num: list[int] = []
    line_in_model: list[bool] = []
    char_pos = 0
    turn_counter = 0
    in_model = False

    for idx, ln in enumerate(lines):
        line_char_start.append(char_pos)
        char_pos += len(ln)
        s = ln.rstrip("\r\n")
        if not in_fence_at[idx]:
            if re.match(r"^##\s+User\s*$", s):
                turn_counter += 1
                in_model = False
            elif re.match(r"^##\s+Model\s*$", s):
                in_model = True
            elif re.match(r"^##\s+Other\s*$", s):
                in_model = False
        line_turn_num.append(turn_counter)
        line_in_model.append(in_model)

    chunks: list[dict] = []
    start = 0
    soft_floor = int(budget * 0.50)

    while start < n:
        base_prefix = ""
        if chunks and context_prefix:
            base_prefix += context_prefix + "\n\n"
        if in_fence_at[start]:
            hdr = fence_hdr_at[start] or FENCE
            base_prefix += hdr + "\n"

        cur_bytes = utf8_len(base_prefix)
        if cur_bytes + utf8_len(lines[start]) > budget:
            raw_ln = lines[start]
            close_tok = (fence_char_at[start] * fence_len_at[start]) if in_fence_at[start] and fence_char_at[start] else FENCE
            for p_idx, piece in enumerate(split_utf8_safe(raw_ln, max(2_000, budget - utf8_len(base_prefix) - 32))):
                piece_prefix = base_prefix
                if not chunks and p_idx > 0 and context_prefix:
                    piece_prefix = context_prefix + "\n\n" + (fence_hdr_at[start] + "\n" if in_fence_at[start] else "")
                part = (piece_prefix + piece).strip()
                if in_fence_at[start]:
                    part += f"\n{close_tok}"
                if part:
                    t_num = line_turn_num[start]
                    chunks.append({
                        "text": part,
                        "turn_start": t_num,
                        "turn_end": t_num,
                        "frac_start": line_char_start[start] / total_len,
                        "frac_end": (line_char_start[start] + len(raw_ln)) / total_len,
                        "questions": extract_all_user_questions_from_chunk(part, is_chat=is_chat, starts_in_model=line_in_model[start]),
                    })
            start += 1
            continue

        best_turn = -1
        best_head = -1
        best_qa = -1
        best_blank = -1
        best_line = -1
        end = start

        while end < n:
            ln = lines[end]
            lb = utf8_len(ln)
            if end > start and cur_bytes + lb > budget:
                break
            if end > start and cur_bytes >= soft_floor and not in_fence_at[end]:
                if re.match(r"^##\s+User\s*$", ln.rstrip("\r\n")):
                    best_turn = end
                elif re.match(r"^#{1,2}\s+\S", ln):
                    best_head = end
                elif re.match(r"^(?:[#\s*\-]*)?(?:Q?\d{1,4}[.)])\s+\S", ln.strip()):
                    best_qa = end
                elif ln.strip() == "":
                    best_blank = end + 1
                best_line = end
            cur_bytes += lb
            end += 1

        split_idx = n if end >= n else next((c for c in (best_turn, best_head, best_qa, best_blank, best_line, end) if c > start), end)
        chunk_txt = (base_prefix + "".join(lines[start:split_idx])).rstrip()
        if split_idx < n and in_fence_at[split_idx]:
            tok = (fence_char_at[split_idx] * fence_len_at[split_idx]) if fence_char_at[split_idx] else FENCE
            chunk_txt += f"\n{tok}"

        if chunk_txt.strip():
            ts = next((line_turn_num[k] for k in range(start, split_idx) if line_turn_num[k] > 0), line_turn_num[start])
            te = max(line_turn_num[start:split_idx] or [0])
            c0 = line_char_start[start]
            c1 = line_char_start[split_idx] if split_idx < n else total_len
            chunks.append({
                "text": chunk_txt.strip(),
                "turn_start": ts,
                "turn_end": te,
                "frac_start": c0 / total_len,
                "frac_end": c1 / total_len,
                "questions": extract_all_user_questions_from_chunk(
                    chunk_txt, is_chat=is_chat, starts_in_model=line_in_model[start]
                ),
            })
        start = split_idx

    return chunks or [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]


def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa = False, False

    lines = body.splitlines(keepends=True)
    f_states = get_line_fence_state(lines)

    for line, (in_fence, _, _, _) in zip(lines, f_states):
        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc):
                if cur_lines:
                    sections.append(
                        {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
                    )
                cur_num, cur_title, cur_raw_name = ch_hit
                cur_lines = [line]
                continue

        cur_lines.append(line)

    if cur_lines:
        sections.append(
            {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip()}
        )

    chunks: list[dict] = []
    for sec in sections:
        text = sec["text"]
        if not text:
            continue
        if utf8_len(text) <= max_bytes:
            chunks.append({
                "num": sec["num"],
                "title": sec["title"],
                "raw_name": sec["raw_name"],
                "text": text,
                "frac_start": 0.0,
                "frac_end": 1.0,
                "questions": extract_all_user_questions_from_chunk(text, is_chat=False),
            })
            continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else ""
        for piece in split_plain_large_body_rich(text, max_bytes, context_prefix=ctx):
            chunks.append({
                "num": sec["num"],
                "title": sec["title"],
                "raw_name": sec["raw_name"],
                "text": piece["text"],
                "frac_start": piece["frac_start"],
                "frac_end": piece["frac_end"],
                "questions": piece["questions"],
            })

    return chunks


def make_preview(text: str) -> str:
    clean_lines = [
        strip_md_noise(ln)
        for ln in text.splitlines()
        if ln.strip() and not ln.strip().startswith("## [Chapter Context:") and not ln.strip().startswith("<!--")
    ]
    joined = " ".join(ln for ln in clean_lines if ln)
    if len(joined) <= 200:
        return joined
    return f"{joined[:100]} ... {joined[-100:]}"


def extract_doc_info(
    path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None
) -> dict:
    lines = text.splitlines()
    f_states = get_line_fence_state(lines)

    title = clean_display_title(fallback_title or path.stem)
    found_h1 = False
    updated_date = None
    def extract_doc_info(
    path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None
) -> dict:
    lines = text.splitlines()
    f_states = get_line_fence_state(lines)

    title = clean_display_title(fallback_title or path.stem)
    found_h1 = False
    updated_date = None
    is_chat = False
    role = ""
    prompts: list[str] = []
    sections: list[str] = []
    seen_sec: set[str] = set()
    bold_terms: list[str] = []
    seen_bold: set[str] = set()
    skip_h3 = {"conclusion", "summary", "summary checklist before applying:"}

    i = 0
    while i < len(lines):
        ln = lines[i]
        in_fence, _, _, _ = f_states[i]
        if in_fence:
            i += 1
            continue

        if re.match(r"^##\s+User\s*$", ln):
            is_chat = True
            role = "user"
            if len(prompts) < 8:
                j = i + 1
                p_buf: list[str] = []
                while j < len(lines):
                    if f_states[j][0]:
                        j += 1
                        continue
                    s_raw = lines[j].strip()
                    if re.match(r"^(---|##\s+(?:Model|User|Other)\b)", s_raw):
                        break
                    if s_raw and not s_raw.startswith("[Attachment:") and not s_raw.startswith("<!--"):
                        p_buf.append(s_raw)
                        if len(" ".join(p_buf)) >= 110:
                            break
                    j += 1
                compact = " ".join(" ".join(p_buf).split())
                if compact:
                    prompts.append(compact[:95] + ("..." if len(compact) > 95 else ""))
            i += 1
            continue

        if re.match(r"^##\s+Model\s*$", ln):
            is_chat = True
            role = "model"
            i += 1
            continue

        if re.match(r"^##\s+Other\s*$", ln):
            role = "other"
            i += 1
            continue

        if not found_h1 and role == "":
            m_h1 = re.match(r"^#\s+(.+)$", ln)
            if m_h1:
                title = clean_display_title(m_h1.group(1).strip())
                found_h1 = True

        if updated_date is None and "**Updated:**" in ln:
            m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", ln)
            if m_upd:
                try:
                    updated_date = datetime.strptime(m_upd.group(1), "%Y-%m-%d").date()
                except ValueError:
                    updated_date = None

        if len(bold_terms) < 16:
            for bm in re.findall(r"\*\*([A-Za-z0-9][A-Za-z0-9 &/'\-]{2,42})\*\*", ln):
                b_clean = " ".join(bm.split()).strip(" .:-")
                if b_clean and b_clean.lower() not in {"model", "updated", "answer", "note"} and b_clean not in seen_bold:
                    seen_bold.add(b_clean)
                    bold_terms.append(b_clean)

        if re.match(r"^#{2,3}\s+(.+)$", ln):
            h3 = strip_md_noise(ln)
            if (
                h3
                and h3.lower() not in skip_h3
                and h3.lower() not in {"user", "model", "other", "system instructions"}
                and h3 not in seen_sec
                and len(sections) < 12
            ):
                seen_sec.add(h3)
                sections.append(h3[:90])
        elif not is_chat and len(sections) < 12:
            for ch in find_chapter_markers(ln, known_chapters):
                if ch not in seen_sec:
                    seen_sec.add(ch)
                    sections.append(ch)
                    if len(sections) >= 12:
                        break
        i += 1

    return {
        "title": title,
        "updated_date": updated_date,
        "prompts": prompts[:6],
        "sections": sections[:12],
        "bold_terms": bold_terms[:16],
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }


def format_file_block(rel_path: Path, body: str, part_label: str = "", q_map: list[str] | None = None) -> str:
    label = f" {part_label}" if part_label else ""
    q_hdr = ""
    if q_map:
        q_str = " | ".join(f"Q{i}: {q[:60]}" for i, q in enumerate(q_map[:8], 1))
        q_hdr = f"<!-- Q-MAP: {q_str} -->\n"
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n{q_hdr}\n{body}\n"


def resolve_pack_url(
    doc_id: str,
    matched_unit_id: str,
    matched_label: str,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    chats_journal: dict[str, dict] | None = None,
) -> str:
    records = part_records_by_doc.get(doc_id, [])
    if not records:
        cands = doc_to_pack_urls.get(doc_id, [])
        return encode_url_if_needed(cands[0]) if cands else ""

    def pref_score(rec: dict) -> int:
        return 3 if rec.get("kind") == "topic_rollup" else (2 if rec.get("kind") in {"subtopic", "distilled"} else 1)

    lbl_low = (matched_label or "").lower()
    lbl_toks = set(re.findall(r"[a-z0-9]{3,}", lbl_low))

    if matched_unit_id and "#ch" in matched_unit_id:
        m = re.search(r"#ch0*(\d+)", matched_unit_id)
        if m:
            ch_num = int(m.group(1))
            hits = [r for r in records if r.get("chapter_num") == ch_num]
            if hits:
                def ch_rank(r: dict):
                    hay = " ".join([r.get("part_label", ""), *r.get("sections", [])]).lower()
                    tok_ov = len(lbl_toks & set(re.findall(r"[a-z0-9]{3,}", hay))) if lbl_toks else 0
                    return (tok_ov, pref_score(r), -r.get("part_idx", 0))
                hits.sort(key=ch_rank, reverse=True)
                return hits[0]["url"]

    if lbl_low:
        best_r = None
        best_sc = 0
        for r in records:
            hay = " ".join([r.get("part_label", ""), *r.get("sections", [])]).lower()
            hay_toks = set(re.findall(r"[a-z0-9]{3,}", hay))
            sc = len(lbl_toks & hay_toks) * 10 + pref_score(r)
            if lbl_low in hay:
                sc += 25
            if sc > best_sc:
                best_sc = sc
                best_r = r
        if best_r and best_sc >= 10:
            return best_r["url"]

    if matched_unit_id and "#seg" in matched_unit_id:
        m = re.search(r"#seg0*(\d+)", matched_unit_id)
        if m:
            seg_num = int(m.group(1))
            unique_parts: dict[tuple[str, int], dict] = {}
            for r in records:
                if r.get("kind") == "subtopic":
                    unique_parts[(r.get("pack_name", ""), int(r.get("part_idx", 1)))] = r
            if not unique_parts:
                for r in records:
                    if r.get("kind") == "subject":
                        unique_parts[(r.get("pack_name", ""), int(r.get("part_idx", 1)))] = r

            doc_only_parts = sorted(
                unique_parts.values(),
                key=lambda r: (r.get("pack_name", ""), int(r.get("part_idx", 1))),
            )
            if doc_only_parts:
                jrec = (chats_journal or {}).get(doc_id, {})
                segs = jrec.get("segments") or []
                seg_obj = next((s for s in segs if int(s.get("idx", 0) or 0) == seg_num), None)
                if seg_obj is None and 1 <= seg_num <= len(segs):
                    seg_obj = segs[seg_num - 1]

                if seg_obj:
                    s_ts = int(seg_obj.get("turn_start", 0) or 0)
                    s_te = int(seg_obj.get("turn_end", 0) or 0)
                    if s_ts > 0 and s_te > 0:
                        best_r = None
                        best_ov = 0
                        for r in doc_only_parts:
                            r_ts = int(r.get("turn_start", 0) or 0)
                            r_te = int(r.get("turn_end", 0) or 0)
                            if r_ts > 0 and r_te > 0:
                                ov = min(s_te, r_te) - max(s_ts, r_ts) + 1
                                if ov > best_ov:
                                    best_ov = ov
                                    best_r = r
                        if best_r is not None:
                            return best_r["url"]

                    clean_chars = max(
                        1,
                        int(jrec.get("clean_chars", 0) or max((int(s.get("char_end", 0) or 0) for s in segs), default=1)),
                    )
                    c0 = float(seg_obj.get("char_start", 0) or 0) / clean_chars
                    c1 = float(seg_obj.get("char_end", 0) or 0) / clean_chars
                    if c1 > c0:
                        best_r = None
                        best_ov_f = 0.0
                        for r in doc_only_parts:
                            f0 = float(r.get("frac_start", 0.0) or 0.0)
                            f1 = float(r.get("frac_end", 1.0) or 1.0)
                            ov = min(c1, f1) - max(c0, f0)
                            if ov > best_ov_f:
                                best_ov_f = ov
                                best_r = r
                        if best_r is not None:
                            return best_r["url"]

                if len(segs) > 0:
                    target_f = min(1.0, max(0.0, (seg_num - 0.5) / len(segs)))
                    for r in doc_only_parts:
                        if float(r.get("frac_start", 0.0) or 0.0) <= target_f <= float(r.get("frac_end", 1.0) or 1.0):
                            return r["url"]

                idx = min(len(doc_only_parts) - 1, max(0, seg_num - 1))
                return doc_only_parts[idx]["url"]

    ranked = sorted(records, key=lambda r: (pref_score(r), -r.get("part_idx", 0)), reverse=True)
    return ranked[0]["url"]


def aggregate_inter_urls(
    doc_ids: list[str],
    exclude_pack_url: str,
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    chats_journal: dict[str, dict] | None = None,
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        for nb in neighbors.get(did, []):
            nid = nb["doc_id"]
            if nid in doc_set:
                continue
            resolved_pack = resolve_pack_url(
                nid,
                nb.get("matched_unit_id", ""),
                nb.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
                chats_journal=chats_journal,
            )
            dest_url = resolved_pack or encode_url_if_needed(nb.get("target_url") or nb.get("raw_url") or "")
            if not dest_url or dest_url == exclude_pack_url:
                continue
            prev = agg.get(dest_url)
            if not prev or nb["score"] > prev["score"]:
                agg[dest_url] = {
                    "url": dest_url,
                    "subject": nb.get("subject", "general"),
                    "title": nb.get("title", nid),
                    "score": nb["score"],
                    "shared": nb.get("shared_concepts", [])[:3],
                    "is_pack": bool(resolved_pack),
                }
    return sorted(agg.values(), key=lambda x: x["score"], reverse=True)[:4]


def inject_links_into_distilled(
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    chats_journal: dict[str, dict] | None = None,
) -> None:
    # Opt-in only so regular bundle builds do not mutate tracked distilled/ files or mtimes
    if os.environ.get("KB_INJECT_DISTILLED_LINKS") != "1":
        return

    neighbors = graph.get("neighbors", {})
    for doc_id, doc_meta in graph.get("docs", {}).items():
        dist_rel = doc_meta.get("distilled_rel")
        if not dist_rel or not dist_rel.startswith("distilled/"):
            continue
        p = Path(dist_rel)
        if not p.exists():
            continue

        raw = p.read_text(encoding="utf-8", errors="ignore")
        has_existing_block = SEMANTIC_HEADER_START in raw
        clean = re.sub(
            rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
            "\n",
            raw,
        ).rstrip()

        links = neighbors.get(doc_id, [])
        if not links:
            if has_existing_block and (clean + "\n") != raw:
                p.write_text(clean + "\n", encoding="utf-8")
            continue

        sec = [
            "",
            SEMANTIC_HEADER_START,
            "## 🔗 Semantically Related URLs (Inter-URL Links)",
        ]
        for ln in links[:5]:
            nid = ln["doc_id"]
            resolved_pack = resolve_pack_url(
                nid,
                ln.get("matched_unit_id", ""),
                ln.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
                chats_journal=chats_journal,
            )
            target_url = encode_url_if_needed(ln.get("target_url") or ln.get("raw_url") or "")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Exact Pack]({resolved_pack})" if resolved_pack else ""
            sec.append(
                f"- **[{ln['subject']}] {ln['title']}** (`sim={ln['score']:.2f}`{reason}) → "
                f"[Summary/Doc]({target_url}){pack_str}"
            )
        sec.append(SEMANTIC_HEADER_END)
        new_text = clean + "\n" + "\n".join(sec) + "\n"
        if new_text != raw:
            p.write_text(new_text, encoding="utf-8")


def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]:
    if not hot_core_items:
        (OUT_DIR / "hot-core.md").write_text(
            "# Tier 1: Core Knowledge\nNo core files configured yet.\n",
            encoding="utf-8",
        )
        return [raw_url_for("_ai_bundles/hot-core.md")]

    priority_names = {
        "mentor profile": 0,
        "weak areas & mistake radar": 1,
        "daily practice brief": 2,
        "mock scoreboard": 3,
        "semantic synthesis": 4,
        "preparation timeline": 5,
    }
    ordered = sorted(
        hot_core_items,
        key=lambda x: (priority_names.get(x.get("title", "").lower(), 50), x["path"].as_posix()),
    )

    chunks, current_blocks, current_size = [], [], 0
    for item in ordered:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        b_size = utf8_len(block)
        if current_blocks and (current_size + b_size > MAX_PART_BYTES - 500):
            chunks.append(current_blocks)
            current_blocks, current_size = [], 0
        current_blocks.append(block)
        current_size += b_size
    if current_blocks:
        chunks.append(current_blocks)

    urls: list[str] = []
    total = len(chunks)
    for idx, blocks in enumerate(chunks, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Tier 1: Core Knowledge (Part {idx}/{total})\n" if total > 1 else "# Tier 1: Core Knowledge\n"
        content = truncate_utf8_lines(header + "".join(blocks), MAX_PART_BYTES)
        (OUT_DIR / fname).write_text(content, encoding="utf-8")
        urls.append(raw_url_for(f"_ai_bundles/{fname}"))
    return urls


def sort_items_oldest_first(items: list[dict]) -> list[dict]:
    return sorted(
        items,
        key=lambda x: (float(x.get("created_ts", 0.0)), x["path"].as_posix(), int(x.get("part_idx", 0))),
    )


def write_semantic_bundles(
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    chats_journal: dict[str, dict],
) -> list[dict]:
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    docs_meta = graph.get("docs", {})
    clusters = graph.get("clusters", [])
    duplicates = graph.get("duplicates", [])

    cluster_outputs = []
    llms_sem_lines = [
        "# Inter-URL Semantic Concept Index",
        f"> Updated `{graph.get('updated_at', TODAY.isoformat())}` | Cross-Folder Clusters: {len(clusters)}",
        "> Use these URLs when a question spans multiple folders or dates.",
        "",
        "## Semantic Concept Clusters",
    ]

    for cl in clusters:
        slug = cl["slug"]
        rel_pack = f"_ai_bundles/semantic/{slug}.md"
        pack_url = raw_url_for(rel_pack)

        pack_lines = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            f"> Cluster URL: {pack_url}",
            "",
        ]
        source_packs_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_journal.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            exact_pack = resolve_pack_url(
                did, "", cl["label"], doc_to_pack_urls, part_records_by_doc, chats_journal=chats_journal
            )
            dist_url = encode_url_if_needed(dm.get("distilled_url") or dm.get("raw_url") or "")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"] if dist_url else []
            if exact_pack:
                u_parts.append(f"[Full Pack]({exact_pack})")
                source_packs_seen.add(exact_pack)
            if u_parts:
                block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            block_txt = "\n".join(block)

            if utf8_len("\n".join(pack_lines) + block_txt) <= MAX_SEMANTIC_PACK_BYTES:
                pack_lines.append(block_txt)

        sem_txt = truncate_utf8_lines("\n".join(pack_lines), MAX_SEMANTIC_PACK_BYTES)
        (SEMANTIC_DIR / f"{slug}.md").write_text(sem_txt, encoding="utf-8")

        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | folders: {', '.join(cl['subjects'])}): {pack_url}"
        )
        if source_packs_seen:
            llms_sem_lines.append(f"  - Source Packs: {', '.join(sorted(source_packs_seen)[:4])}")

        cluster_outputs.append({
            "cluster_id": cl["cluster_id"],
            "slug": slug,
            "label": cl["label"],
            "subjects": cl["subjects"],
            "concepts": cl["concepts"],
            "size": cl["size"],
            "url": pack_url,
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(source_packs_seen),
        })

    if duplicates:
        llms_sem_lines.extend(["", "## Cross-Folder Near-Duplicate Alerts (Avoid Double-Loading)"])
        for dup in duplicates[:15]:
            llms_sem_lines.append(f"- `{dup['a']}` <-> `{dup['b']}` (sim={dup['score']:.2f})")

    (OUT_DIR / "llms-semantic.txt").write_text("\n".join(llms_sem_lines) + "\n", encoding="utf-8")
    return cluster_outputs


def pack_dir_for_meta(meta_p: dict) -> tuple[Path, str]:
    exam = meta_p.get("exam") or DEFAULT_EXAM
    subj = meta_p["subject_slug"]
    t_slug = meta_p.get("topic_slug") or ""
    if subj == "distilled":
        rel_dir = Path("distilled") / short_slug(meta_p["pack_name"], 42)
    elif t_slug and meta_p["kind"] in {"topic_rollup", "subtopic"}:
        rel_dir = Path(exam) / subj / short_slug(t_slug, 36)
    else:
        rel_dir = Path(exam) / subj / short_slug(meta_p["pack_name"], 36)
    return PACKS_DIR / rel_dir, rel_dir.as_posix()


def write_pack_topic_index(
    pack_name: str, out_dir: Path, rel_dir_str: str, pack_title: str, part_entries: list[dict]
) -> list[str]:
    entry_blocks = []
    total = len(part_entries)
    for idx, ent in enumerate(part_entries, start=1):
        el = [
            f"- URL: {ent['url']}",
            f"  Part: {idx}/{total} ({ent['kb_size']:.1f} KB)",
            f"  Files/Parts: {' | '.join(ent['titles'])}",
        ]
        if ent["questions"]:
            el.append(f"  User Questions: {' | '.join(ent['questions'][:4])}")
        if ent["sections"]:
            el.append(f"  Topics/Chapters: {' | '.join(ent['sections'][:5])}")
        if ent["preview"]:
            el.append(f"  Preview: {ent['preview']}")
        el.append("")
        entry_blocks.append("\n".join(el))

    chunks, cur, cur_size = [], [], 0
    for blk in entry_blocks:
        b_size = utf8_len(blk)
        if cur and (cur_size + b_size > MAX_INDEX_BYTES - 300):
            chunks.append(cur)
            cur, cur_size = [], 0
        cur.append(blk)
        cur_size += b_size
    if cur:
        chunks.append(cur)

    out_dir.mkdir(parents=True, exist_ok=True)
    index_urls = []
    for idx, blks in enumerate(chunks, start=1):
        suffix = f"-p{idx}" if len(chunks) > 1 else ""
        fname = f"{pack_name}-index{suffix}.md"
        header = [
            f"# Topic Index: {pack_title} ({total} Parts · <=30 KB/URL · Oldest-First)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 12 most relevant Part URLs below for the user's question.",
            "",
        ]
        idx_txt = truncate_utf8_lines("\n".join(header + blks), MAX_INDEX_BYTES)
        (out_dir / fname).write_text(idx_txt, encoding="utf-8")
        index_urls.append(raw_url_for(f"_ai_bundles/packs/{rel_dir_str}/{fname}"))
    return index_urls


def write_static_packs(
    pack_items: dict[str, list[dict]],
    pack_meta: dict[str, dict],
    graph: dict,
    chats_journal: dict[str, dict] | None = None,
) -> tuple[dict[str, list[str]], dict[str, list[str]], dict[str, list[str]], dict[str, list[dict]], dict[str, list[dict]], list[dict]]:
    pack_urls: dict[str, list[str]] = {}
    pack_index_urls: dict[str, list[str]] = {}
    doc_to_pack_urls: dict[str, list[str]] = {}
    pack_related_urls: dict[str, list[dict]] = {}
    part_records_by_doc: dict[str, list[dict]] = defaultdict(list)
    all_pack_part_records: list[dict] = []

    planned_chunks: dict[str, tuple[Path, str, list[tuple[list[str], list[dict], str, str]]]] = {}

    for pack_name, items in sorted(pack_items.items()):
        meta_p = dict(pack_meta[pack_name])
        meta_p["pack_name"] = pack_name
        out_dir, rel_dir_str = pack_dir_for_meta(meta_p)
        subj_slug = meta_p["subject_slug"]
        ordered_items = sort_items_oldest_first(items)

        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in ordered_items:
            block = format_file_block(item["path"], item["body"], item.get("part_label", ""), item.get("questions"))
            block_size = utf8_len(block)
            if block_size > MAX_PART_BYTES - 1200:
                block_no_q = format_file_block(item["path"], item["body"], item.get("part_label", ""), None)
                if utf8_len(block_no_q) <= MAX_PART_BYTES - 1200:
                    block = block_no_q
                    block_size = utf8_len(block)
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1200):
                chunks.append((current_blocks, current_meta))
                current_blocks, current_meta, current_size = [], [], 0
            current_blocks.append(block)
            current_meta.append(item)
            current_size += block_size
        if current_blocks:
            chunks.append((current_blocks, current_meta))

        urls = []
        pack_entries = []
        total = len(chunks)
        for idx, (blocks, metas) in enumerate(chunks, start=1):
            filename = f"{pack_name}-p{idx}.md"
            url = raw_url_for(f"_ai_bundles/packs/{rel_dir_str}/{filename}")
            urls.append(url)
            pack_entries.append((blocks, metas, filename, url))
            est_kb = sum(utf8_len(b) for b in blocks) / 1024.0
            for m in metas:
                rel_str = m["path"].as_posix()
                doc_to_pack_urls.setdefault(rel_str, [])
                if url not in doc_to_pack_urls[rel_str]:
                    doc_to_pack_urls[rel_str].append(url)
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                rec = {
                    "pack_name": pack_name,
                    "kind": meta_p["kind"],
                    "exam": m.get("exam") or meta_p.get("exam") or DEFAULT_EXAM,
                    "subject": m.get("source_subject", subj_slug),
                    "subject_label": meta_p["subject_label"],
                    "topic_slug": m.get("topic_slug", ""),
                    "topic_label": m.get("topic_label", ""),
                    "url": url,
                    "part_idx": idx,
                    "total_parts": total,
                    "kb_size": est_kb,
                    "doc_id": rel_str,
                    "title": m.get("title", m["path"].stem),
                    "part_label": m.get("part_label", ""),
                    "turn_start": int(m.get("turn_start", 0) or 0),
                    "turn_end": int(m.get("turn_end", 0) or 0),
                    "frac_start": float(m.get("frac_start", 0.0) or 0.0),
                    "frac_end": float(m.get("frac_end", 1.0) or 1.0),
                    "chapter_num": m.get("chapter_num", 0),
                    "chapter_name": m.get("chapter_name", ""),
                    "is_compendium": bool(m.get("is_compendium", False)),
                    "is_kb_pattern": bool(m.get("is_kb_pattern", False)),
                    "is_topic_mastery": bool(m.get("is_topic_mastery", False)),
                    "is_l2_digest": bool(m.get("is_l2_digest", False)),
                    "date": d,
                    "created_ts": float(m.get("created_ts", 0.0)),
                    "questions": m.get("questions", []),
                    "prompts": m.get("prompts", []),
                    "sections": m.get("sections", []),
                    "bold_terms": m.get("bold_terms", []),
                    "preview": m.get("preview", "") or make_preview(m["body"]),
                    "body": m["body"],
                }
                part_records_by_doc[rel_str].append(rec)
                all_pack_part_records.append(rec)

        pack_urls[pack_name] = urls
        planned_chunks[pack_name] = (out_dir, rel_dir_str, pack_entries)

    rec_by_url_doc: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in all_pack_part_records:
        rec_by_url_doc[(r["url"], r["doc_id"])].append(r)

    for pack_name, (out_dir, rel_dir_str, pack_entries) in planned_chunks.items():
        out_dir.mkdir(parents=True, exist_ok=True)
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}
        meta_p = pack_meta[pack_name]

        for idx, (blocks, metas, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            cross_links = aggregate_inter_urls(
                doc_ids, url, graph, doc_to_pack_urls, part_records_by_doc, chats_journal=chats_journal
            )
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            link_lines = []
            if cross_links:
                link_lines.append("\n## 🔗 Related")
                for ln in cross_links[:3]:
                    link_lines.append(f"- [{ln['subject']}] {ln['title']} (`{ln['score']:.2f}`): {ln['url']}")
                link_lines.append("")

            hdr_line = f"# Subject Pack: {pack_name} (Part {idx}/{total} · Oldest-First)\n"
            joined_blocks = "".join(blocks)
            content = hdr_line + "\n".join(link_lines) + joined_blocks

            if utf8_len(content) > MAX_PART_BYTES:
                content = hdr_line + joined_blocks
            if utf8_len(content) > MAX_PART_BYTES:
                stripped_blocks = re.sub(r"<!-- Q-MAP:[^\n]*-->\n", "", joined_blocks)
                content = hdr_line + stripped_blocks
            if utf8_len(content) > MAX_PART_BYTES:
                content = truncate_utf8_lines(content, MAX_PART_BYTES)

            (out_dir / filename).write_text(content, encoding="utf-8")
            kb_size = utf8_len(content) / 1024.0

            titles, questions, sections, previews = [], [], [], []
            for m in metas:
                rel_str = m["path"].as_posix()
                for rec_match in rec_by_url_doc.get((url, rel_str), []):
                    rec_match["kb_size"] = kb_size
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
                full_t = f"{lbl} ({d})" if d else lbl
                if full_t not in titles:
                    titles.append(full_t)
                questions.extend(m.get("questions") or m.get("prompts", []))
                sections.extend(m.get("sections", []))
                if m.get("preview"):
                    previews.append(m["preview"])

            part_entries.append({
                "url": url,
                "kb_size": kb_size,
                "titles": titles,
                "questions": list(dict.fromkeys(questions))[:8],
                "sections": list(dict.fromkeys(sections))[:8],
                "preview": previews[0] if previews else "",
            })

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT or (
            meta_p["kind"] == "subtopic" and len(pack_urls[pack_name]) > MEGA_SESSION_RAW_PARTS
        ):
            pack_title = meta_p.get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, out_dir, rel_dir_str, pack_title, part_entries)
        else:
            pack_index_urls[pack_name] = []

    return pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls, part_records_by_doc, all_pack_part_records


def match_journal_segments_for_part(jrec: dict, rec: dict) -> list[dict]:
    segs = jrec.get("segments") or []
    if not segs:
        return []
    if len(segs) == 1 or rec.get("total_parts", 1) <= 1:
        return segs

    p_ts = int(rec.get("turn_start", 0) or 0)
    p_te = int(rec.get("turn_end", 0) or 0)
    matched = []
    if p_ts > 0 and p_te > 0:
        for s in segs:
            s_ts = int(s.get("turn_start", 0) or 0)
            s_te = int(s.get("turn_end", 0) or 0)
            if s_ts > 0 and s_te > 0 and not (p_te < s_ts or p_ts > s_te):
                matched.append(s)
        if matched:
            return matched

    clean_chars = max(1, int(jrec.get("clean_chars", 0) or max((int(s.get("char_end", 0) or 0) for s in segs), default=1)))
    f0 = float(rec.get("frac_start", 0.0) or 0.0)
    f1 = float(rec.get("frac_end", 1.0) or 1.0)
    for s in segs:
        sf0 = float(s.get("char_start", 0) or 0) / clean_chars
        sf1 = float(s.get("char_end", 0) or 0) / clean_chars
        if sf1 > sf0 and not (f1 <= sf0 or f0 >= sf1):
            matched.append(s)
    if matched:
        return matched

    n = len(segs)
    idx = rec.get("part_idx", 1)
    tot = rec.get("total_parts", 1)
    start = int(((idx - 1) / tot) * n)
    end = max(start + 1, int((idx / tot) * n))
    return segs[start:end]


def stem_token(t: str) -> str:
    if len(t) < 4 or not t.isalpha():
        return t
    if len(t) > 4 and t.endswith("ies"):
        return t[:-3] + "y"
    if len(t) > 5 and t.endswith("sses"):
        return t[:-2]
    if len(t) > 4 and t.endswith(("ches", "shes", "xes", "zes")):
        return t[:-2]
    if len(t) > 5 and t.endswith("ing"):
        return t[:-3]
    if len(t) > 4 and t.endswith("ed"):
        return t[:-2]
    if len(t) > 3 and t.endswith("s") and not t.endswith(("ss", "us", "is")):
        return t[:-1]
    return t


def sidx_tokenize(text: str) -> list[str]:
    raw_tokens = re.findall(r"[a-z0-9][a-z0-9_.\-%]*", text.lower())
    out: list[str] = []
    for tok in raw_tokens:
        t = tok.strip("_.-")
        if not t:
            continue
        candidates = [t]
        if "-" in t or "_" in t:
            for sub in re.split(r"[-_]+", t):
                sub = sub.strip(".")
                if sub and sub != t:
                    candidates.append(sub)
        for cand in candidates:
            if cand.isdigit() and len(cand) == 1:
                continue
            if len(cand) < 3 and not cand.isdigit() and cand not in SIDX_SHORT_WHITELIST:
                continue
            if cand in SIDX_STOPWORDS:
                continue
            c_trim = cand[:32]
            out.append(c_trim)
            st = stem_token(c_trim)
            if st != c_trim and len(st) >= 3 and st not in SIDX_STOPWORDS:
                out.append(st)
    return out


def extract_numbers_and_ratios(text: str) -> list[str]:
    hits = re.findall(r"\b\d{1,6}(?:\.\d+)?%|\b\d{1,4}:\d{1,4}\b|\b\d{2,6}\b", text)
    return list(dict.fromkeys(hits))[:64]


def build_index_units(
    all_pack_part_records: list[dict],
    chats_journal: dict[str, dict],
    graph: dict,
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    distilled_doc_to_source: dict[str, str],
) -> list[dict]:
    docs_g = graph.get("docs", {})

    prio_rank = {"topic_rollup": 5, "subtopic": 4, "distilled": 3, "subject": 2, "custom": 1}
    chosen: dict[tuple[str, str], dict] = {}
    distilled_chosen: dict[tuple[str, int], dict] = {}

    for rec in all_pack_part_records:
        if rec["kind"] == "custom":
            continue
        if rec["kind"] == "distilled":
            dkey = (rec["doc_id"], int(rec.get("part_idx", 1)))
            prev_d = distilled_chosen.get(dkey)
            # Prefer specific distilled-<subj> over distilled-all
            cur_score = 0 if rec["pack_name"] == "distilled-all" else 1
            prev_score = (-1 if prev_d is None else (0 if prev_d["pack_name"] == "distilled-all" else 1))
            if cur_score > prev_score:
                distilled_chosen[dkey] = rec
            continue

        key = (rec["url"], rec["doc_id"])
        prev = chosen.get(key)
        if not prev or prio_rank.get(rec["kind"], 0) > prio_rank.get(prev["kind"], 0):
            chosen[key] = rec

    doc_has_topic_rollup = {r["doc_id"] for r in chosen.values() if r["kind"] == "topic_rollup"}
    for (did, part_idx), rec in distilled_chosen.items():
        if did in doc_has_topic_rollup:
            continue
        chosen[(rec["url"], did)] = rec

    doc_has_dedicated = {r["doc_id"] for r in chosen.values() if r["kind"] == "subtopic"}
    units: list[dict] = []

    for rec in chosen.values():
        if rec["kind"] == "subject" and rec["doc_id"] in doc_has_dedicated:
            continue

        did = rec["doc_id"]
        src_chat_rel = distilled_doc_to_source.get(did, "")
        jrec = chats_journal.get(src_chat_rel or did, {})
        grec = docs_g.get(src_chat_rel or did, {})
        exam = rec.get("exam") or jrec.get("exam") or DEFAULT_EXAM
        subj = rec["subject"] if rec["kind"] != "distilled" else "distilled"
        topic_slug = rec.get("topic_slug") or jrec.get("topic_slug") or ""
        topic_label = rec.get("topic_label") or jrec.get("topic_label") or ""

        disp_title = rec["title"]
        if rec.get("part_label"):
            disp_title = f"{disp_title} {rec['part_label']}"

        part_segs = match_journal_segments_for_part(jrec, rec)
        if part_segs:
            j_concepts = list(dict.fromkeys(c for s in part_segs for c in (s.get("concepts") or [])))
            seg_subtypes = list(dict.fromkeys(st for s in part_segs for st in (s.get("solved_subtypes") or [])))
            seg_hooks = list(dict.fromkeys(h for s in part_segs for h in (s.get("problem_hooks") or [])))
            seg_shifts = [ts for s in part_segs for ts in (s.get("thought_shifts") or []) if isinstance(ts, dict)]
            m_topics = [f"{m.get('subject', '')} {m.get('topic', '')}" for s in part_segs for m in (s.get("mistakes") or [])]
            seg_sum = " ".join(s.get("summary", "") for s in part_segs if s.get("summary"))[:220]
            seg_indices = [int(s.get("idx", 1)) for s in part_segs]
        else:
            j_concepts = list(jrec.get("concepts") or grec.get("concepts") or [])
            seg_subtypes = list(jrec.get("solved_subtypes") or [])
            seg_hooks = list(jrec.get("problem_hooks") or [])
            seg_shifts = list(jrec.get("thought_shifts") or [])
            m_topics = [f"{m.get('subject', '')} {m.get('topic', '')}" for m in (jrec.get("mistakes") or [])]
            seg_sum = (jrec.get("summary") or "")[:220]
            seg_indices = []

        shift_strs = [
            f"{ts.get('habit', '')[:45]} -> {ts.get('trigger', '')[:55]}"
            for ts in seg_shifts[:4] if ts.get("habit") and ts.get("trigger")
        ]
        all_qs = list(dict.fromkeys(rec.get("questions") or rec.get("prompts") or []))
        body_raw = rec.get("body", "")
        numbers = extract_numbers_and_ratios(" ".join([*all_qs, *seg_hooks, *rec.get("sections", []), body_raw]))

        body_toks = sidx_tokenize(body_raw)
        unique_body_vocab = list(dict.fromkeys(body_toks))[:5000]

        hi_toks = sidx_tokenize(" ".join([
            disp_title, subj, topic_label,
            *rec.get("sections", [])[:8],
            *j_concepts[:10],
            *seg_subtypes[:6],
            *seg_hooks[:8],
            *shift_strs[:4],
            *m_topics[:6],
            *all_qs[:20],
            *rec.get("bold_terms", [])[:12],
        ]))
        kw_counts: Counter = Counter()
        for t in hi_toks:
            kw_counts[t] += 5
        for t in body_toks:
            kw_counts[t] += 1
        top_kw = [t for t, _ in kw_counts.most_common(32)]

        sections_enriched = list(dict.fromkeys([
            *rec.get("sections", [])[:6],
            *seg_subtypes[:4],
            *shift_strs[:2],
        ]))[:10]

        if rec.get("is_kb_pattern"):
            group_id = f"kbpat::{rec.get('chapter_num', 0):02d}::{did}"
            group_title = rec["title"]
        elif rec.get("chapter_num", 0) > 0 or rec["kind"] in {"subtopic", "topic_rollup"}:
            group_id = rec["pack_name"]
            ch_n = rec.get("chapter_num", 0)
            ch_nm = rec.get("chapter_name", "")
            group_title = f"{rec['title']} -> Ch{ch_n:02d}. {ch_nm}".strip(" .") if ch_n > 0 else rec["title"]
        else:
            group_id = f"{subj}::{did}"
            group_title = rec["title"]

        units.append({
            "unit_key": f"{did}::{rec['url']}",
            "group_id": group_id,
            "group_title": group_title,
            "pack_name": rec["pack_name"],
            "doc_id": did,
            "source_chat_rel": src_chat_rel,
            "session_title": rec["title"],
            "url": rec["url"],
            "title": disp_title[:95],
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "topic_label": topic_label,
            "topic_key": f"{exam}/{subj}/{topic_slug}" if topic_slug else "",
            "kind": rec["kind"],
            "is_compendium": bool(rec.get("is_compendium", False)),
            "is_kb_pattern": bool(rec.get("is_kb_pattern", False)),
            "is_topic_mastery": bool(rec.get("is_topic_mastery", False)),
            "is_l2_digest": bool(rec.get("is_l2_digest", False)),
            "chapter_num": rec.get("chapter_num", 0),
            "part_idx": rec.get("part_idx", 1),
            "total_parts": rec.get("total_parts", 1),
            "frac_start": float(rec.get("frac_start", 0.0) or 0.0),
            "frac_end": float(rec.get("frac_end", 1.0) or 1.0),
            "turn_range": f"T{rec['turn_start']}-{rec['turn_end']}" if rec.get("turn_start", 0) > 0 else "",
            "seg_indices": seg_indices,
            "date": rec.get("date", ""),
            "created_ts": float(rec.get("created_ts", 0.0)),
            "kb_size": round(rec.get("kb_size", 0.0), 1),
            "concepts": [str(c) for c in j_concepts[:12]],
            "subtypes": seg_subtypes[:8],
            "hooks": seg_hooks[:8],
            "shifts": shift_strs[:4],
            "numbers": numbers,
            "sections": sections_enriched,
            "questions": all_qs[:45],
            "prompts": all_qs[:4],
            "preview": (seg_sum or rec.get("preview") or "")[:200],
            "top_keywords": top_kw,
            "body_vocab": " ".join(unique_body_vocab),
        })

    for cl in semantic_clusters:
        units.append({
            "unit_key": f"cluster::{cl['slug']}",
            "group_id": f"cluster::{cl['slug']}",
            "group_title": f"Cluster: {cl['label']}",
            "pack_name": cl["slug"],
            "doc_id": cl["url"],
            "source_chat_rel": "",
            "session_title": f"Cluster: {cl['label']}",
            "url": cl["url"],
            "title": f"Cluster: {cl['label']}",
            "exam": DEFAULT_EXAM,
            "subject": "core-semantic",
            "topic_slug": "",
            "topic_label": "",
            "topic_key": "",
            "kind": "semantic",
            "is_compendium": False,
            "is_kb_pattern": False,
            "is_topic_mastery": False,
            "is_l2_digest": False,
            "chapter_num": 0,
            "part_idx": 1,
            "total_parts": 1,
            "frac_start": 0.0,
            "frac_end": 1.0,
            "turn_range": "",
            "seg_indices": [],
            "date": TODAY.isoformat(),
            "created_ts": NOW_UTC.timestamp(),
            "kb_size": 0.0,
            "concepts": cl["concepts"][:10],
            "subtypes": [],
            "hooks": [],
            "shifts": [],
            "numbers": [],
            "sections": cl["subjects"],
            "questions": [],
            "prompts": [],
            "preview": f"Cross-subject cluster ({cl['size']} docs): {', '.join(cl['concepts'][:6])}",
            "top_keywords": sidx_tokenize(f"{cl['label']} {' '.join(cl['concepts'])}")[:16],
            "body_vocab": "",
        })

    for idx, hu in enumerate(hot_core_urls, 1):
        units.append({
            "unit_key": f"hotcore::{idx}",
            "group_id": f"hotcore::{idx}",
            "group_title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "pack_name": f"hot-core-{idx}",
            "doc_id": hu,
            "source_chat_rel": "",
            "session_title": "Core Trackers",
            "url": hu,
            "title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "exam": DEFAULT_EXAM,
            "subject": "core-semantic",
            "topic_slug": "",
            "topic_label": "",
            "topic_key": "",
            "kind": "core",
            "is_compendium": False,
            "is_kb_pattern": False,
            "is_topic_mastery": False,
            "is_l2_digest": False,
            "chapter_num": 0,
            "part_idx": idx,
            "total_parts": len(hot_core_urls),
            "frac_start": 0.0,
            "frac_end": 1.0,
            "turn_range": "",
            "seg_indices": [],
            "date": TODAY.isoformat(),
            "created_ts": NOW_UTC.timestamp(),
            "kb_size": 0.0,
            "concepts": ["mentor-profile", "daily-brief", "weak-areas", "mistake-radar", "mock-scoreboard", "timeline", "semantic-synthesis"],
            "subtypes": [],
            "hooks": [],
            "shifts": [],
            "numbers": [],
            "sections": ["Mentor Profile", "Weak Areas", "Daily Practice Brief", "Mock Scoreboard"],
            "questions": [],
            "prompts": [],
            "preview": "Core SBI PO 2027 profile, daily think-first trap brief, Due Today drills, and mock scores.",
            "top_keywords": ["mentor", "daily", "brief", "weak", "mistake", "radar", "mock", "scoreboard", "timeline", "synthesis"],
            "body_vocab": "",
        })

    return units


def render_grouped_catalog_text(
    title: str,
    groups: list[dict],
    extra_header: list[str] | None = None,
    subject_catalog_lines: list[str] | None = None,
) -> str:
    seen_urls: dict[str, str] = {}
    url_list: list[tuple[str, str]] = []

    for g in groups:
        for u in g["urls"]:
            if u not in seen_urls:
                uid = f"U{len(url_list) + 1}"
                seen_urls[u] = uid
                url_list.append((uid, u))

    lines = [
        f"# {title}",
        "# INSTRUCTIONS: Do NOT browse nested links yet. Output ONE code block with ONLY the 1 to 14 most relevant full URLs from [URL_TABLE] / [TOPIC_MASTERY] / [KB_PATTERNS] / [SUBJECT_CATALOGS].",
        "",
    ]
    if extra_header:
        lines.extend(extra_header)
        lines.append("")

    if subject_catalog_lines:
        lines.append("[SUBJECT_CATALOGS]")
        lines.extend(subject_catalog_lines)
        lines.append("")

    lines.append("[URL_TABLE]")
    for uid, u in url_list:
        lines.append(f"{uid}: {u}")

    lines.extend(["", "[CATALOG]"])
    for g in groups:
        uids = [seen_urls[u] for u in g["urls"]]
        u_str = ",".join(uids)
        kw_str = ", ".join(g["keywords"][:8])
        hint_parts = []
        if g["sections"]:
            hint_parts.append("Sec: " + "; ".join(g["sections"][:3]))
        if g["prompts"]:
            hint_parts.append("Q: " + " | ".join(g["prompts"][:2]))
        elif kw_str:
            hint_parts.append("KW: " + kw_str)
        hint = " • ".join(hint_parts)[:150]
        lines.append(f"- {u_str} | [{g['subject']}] {g['title']} ({g['meta']}) | {hint}")

    return "\n".join(lines) + "\n"


def emit_subject_catalogs_recursive(
    subj: str,
    label: str,
    groups: list[dict],
    out_files: list[dict],
    seq_counter: list[int],
) -> None:
    if not groups:
        return
    txt = render_grouped_catalog_text(f"Subject Catalog: {label} (<=30KB Direct URLs)", groups)
    if utf8_len(txt) <= MAX_SIDX_BYTES or len(groups) == 1:
        seq_counter[0] += 1
        fname = f"cat-{subj}.md" if seq_counter[0] == 1 else f"cat-{subj}-p{seq_counter[0]}.md"
        txt = truncate_utf8_lines(txt, MAX_SIDX_BYTES)
        (SIDX_DIR / fname).write_text(txt, encoding="utf-8")
        out_files.append({
            "subject": subj,
            "label": label,
            "range": f"{len(groups)} topic(s)",
            "fname": fname,
            "url": raw_url_for(f"_ai_bundles/sidx/{fname}"),
            "kb": round(utf8_len(txt) / 1024.0, 1),
        })
        return

    mid = len(groups) // 2
    emit_subject_catalogs_recursive(subj, label, groups[:mid], out_files, seq_counter)
    emit_subject_catalogs_recursive(subj, label, groups[mid:], out_files, seq_counter)


def write_topic_raw_indexes(
    topic_cards: list[dict],
    index_units: list[dict],
) -> dict[str, list[str]]:
    units_by_topic: dict[str, list[dict]] = defaultdict(list)
    for u in index_units:
        if u["topic_key"] and u["kind"] in {"subtopic", "subject"}:
            units_by_topic[u["topic_key"]].append(u)

    topic_raw_idx_urls: dict[str, list[str]] = {}
    for tc in topic_cards:
        tkey = tc["topic_key"]
        t_units = sorted(
            units_by_topic.get(tkey, []),
            key=lambda x: (float(x.get("created_ts", 0.0)), x.get("date", ""), x["doc_id"], int(x.get("part_idx", 1))),
        )
        if len(t_units) <= 2:
            topic_raw_idx_urls[tkey] = []
            continue

        rel_dir = f"{tc['exam']}/{tc['subject']}/{short_slug(tc['topic_slug'], 36)}"
        out_dir = PACKS_DIR / rel_dir
        out_dir.mkdir(parents=True, exist_ok=True)

        fixed_hdr_lines = [
            f"# Raw Part Index: {tc['title']} ({tc['exam']} · {tc['subject']} · Part 99/99)",
            f"# L1 Mastery: {tc['l1_url'] or 'pending'}",
            f"# L2 Digests: {' | '.join(tc['l2_urls'][:3]) or 'pending'}",
            "# Output ONLY L1 + L2 + top 8-12 U# URLs from [URL_TABLE] for your question.",
            "",
            "[URL_TABLE]",
            "",
            "[PARTS]",
        ]
        base_overhead = utf8_len("\n".join(fixed_hdr_lines)) + 64

        shards: list[list[dict]] = []
        cur: list[dict] = []
        cur_bytes = base_overhead
        seen_shard_urls: dict[str, str] = {}

        for u in t_units:
            url_line_bytes = 0
            if u["url"] not in seen_shard_urls:
                uid_preview = f"U{len(seen_shard_urls) + 1}"
                url_line_bytes = utf8_len(f"{uid_preview}: {u['url']}\n")
            tr = f" {u['turn_range']}" if u.get("turn_range") else ""
            hooks = "; ".join((u.get("hooks") or u.get("questions") or [])[:3])[:110]
            part_line_bytes = utf8_len(
                f"- U999 | {u['session_title']} P{u['part_idx']}/{u['total_parts']}{tr} | {hooks}\n"
            )
            est = url_line_bytes + part_line_bytes
            if cur and cur_bytes + est > MAX_SIDX_BYTES:
                shards.append(cur)
                cur = []
                cur_bytes = base_overhead
                seen_shard_urls = {}
                uid_preview = "U1"
                url_line_bytes = utf8_len(f"{uid_preview}: {u['url']}\n")
                est = url_line_bytes + part_line_bytes
            if u["url"] not in seen_shard_urls:
                seen_shard_urls[u["url"]] = f"U{len(seen_shard_urls) + 1}"
            cur.append(u)
            cur_bytes += est
        if cur:
            shards.append(cur)

        urls = []
        for s_idx, sh_units in enumerate(shards, 1):
            suffix = f"-p{s_idx}" if len(shards) > 1 else ""
            fname = f"topic-raw-index{suffix}.md"
            lines = [
                f"# Raw Part Index: {tc['title']} ({tc['exam']} · {tc['subject']} · Part {s_idx}/{len(shards)})",
                f"# L1 Mastery: {tc['l1_url'] or 'pending'}",
                f"# L2 Digests: {' | '.join(tc['l2_urls'][:3]) or 'pending'}",
                "# Output ONLY L1 + L2 + top 8-12 U# URLs from [URL_TABLE] for your question.",
                "",
                "[URL_TABLE]",
            ]
            u_map: dict[str, str] = {}
            for u in sh_units:
                if u["url"] not in u_map:
                    uid = f"U{len(u_map) + 1}"
                    u_map[u["url"]] = uid
                    lines.append(f"{uid}: {u['url']}")
            lines.extend(["", "[PARTS]"])
            for u in sh_units:
                uid = u_map[u["url"]]
                tr = f" {u['turn_range']}" if u.get("turn_range") else ""
                hooks = "; ".join((u.get("hooks") or u.get("questions") or [])[:3])[:110]
                lines.append(f"- {uid} | {u['session_title']} P{u['part_idx']}/{u['total_parts']}{tr} | {hooks}")

            raw_idx_txt = truncate_utf8_lines("\n".join(lines) + "\n", MAX_SIDX_BYTES)
            (out_dir / fname).write_text(raw_idx_txt, encoding="utf-8")
            urls.append(raw_url_for(f"_ai_bundles/packs/{rel_dir}/{fname}"))

        topic_raw_idx_urls[tkey] = urls
    return topic_raw_idx_urls


def build_sidx(
    index_units: list[dict],
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    pack_index_urls: dict[str, list[str]],
    distilled_pack_urls_by_doc: dict[str, str],
    topic_cards: list[dict],
) -> tuple[str, list[dict]]:
    SIDX_DIR.mkdir(parents=True, exist_ok=True)

    grouped_map: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for u in index_units:
        grouped_map[(u["subject"], u["group_id"])].append(u)

    catalog_groups_by_subj: dict[str, list[dict]] = defaultdict(list)
    mastery_lines: list[str] = []
    kb_pattern_lines: list[str] = []

    for tc in topic_cards:
        if tc.get("l1_url"):
            mastery_lines.append(f"- [{tc['exam']}/{tc['subject']}] {tc['title']} ({tc['sessions_count']} sess): {tc['l1_url']}")
        elif tc.get("l2_urls"):
            mastery_lines.append(f"- [{tc['exam']}/{tc['subject']}] {tc['title']} L2 Digest: {tc['l2_urls'][0]}")

    for (subj, gid), g_units in grouped_map.items():
        g_units.sort(key=lambda x: (x.get("chapter_num", 0), x.get("part_idx", 1), x["url"]))
        p_name = g_units[0]["pack_name"]
        idx_urls = pack_index_urls.get(p_name, [])
        all_urls = list(dict.fromkeys(u["url"] for u in g_units))
        did = g_units[0]["doc_id"]

        if g_units[0].get("is_kb_pattern"):
            kb_pattern_lines.append(f"- {g_units[0]['group_title']}: {all_urls[0]}")

        if len(all_urls) > MEGA_SESSION_RAW_PARTS and idx_urls:
            slim_urls: list[str] = []
            d_url = distilled_pack_urls_by_doc.get(did)
            if d_url:
                slim_urls.append(d_url)
            slim_urls.extend(idx_urls[:2])
            slim_urls.append(all_urls[-1])
            compact_urls = list(dict.fromkeys(slim_urls))
        else:
            compact_urls = all_urls

        kws, seen_k = [], set()
        secs, seen_s = [], set()
        qs, seen_q = [], set()
        for u in g_units:
            for k in u["top_keywords"]:
                if k not in seen_k:
                    seen_k.add(k)
                    kws.append(k)
            for s in u["sections"]:
                if s not in seen_s:
                    seen_s.add(s)
                    secs.append(s)
            for q in u["prompts"]:
                if q not in seen_q:
                    seen_q.add(q)
                    qs.append(q)

        total_kb = sum(u.get("kb_size", 0.0) for u in g_units)
        meta_lbl = f"{len(all_urls)} part(s)" + (f", {total_kb:.0f}KB" if total_kb > 0 else "")
        if len(all_urls) > MEGA_SESSION_RAW_PARTS and idx_urls:
            meta_lbl += " · Distilled+Index+Tail"

        catalog_groups_by_subj[subj].append({
            "subject": subj,
            "group_id": gid,
            "title": g_units[0]["group_title"][:85],
            "meta": meta_lbl,
            "is_compendium": any(u.get("is_compendium") for u in g_units),
            "is_kb_pattern": any(u.get("is_kb_pattern") for u in g_units),
            "is_topic_mastery": any(u.get("is_topic_mastery") for u in g_units),
            "chapter_num": g_units[0].get("chapter_num", 0),
            "keywords": kws[:12],
            "sections": secs[:5],
            "prompts": qs[:3],
            "urls": compact_urls,
        })

    for subj in catalog_groups_by_subj:
        catalog_groups_by_subj[subj].sort(
            key=lambda g: (not g["is_topic_mastery"], not g["is_kb_pattern"], g["chapter_num"], g["title"])
        )

    subj_order = [
        s for s in ("core-semantic", "distilled", "general-awareness", "maths", "reasoning", "english", "miscellaneous")
        if s in catalog_groups_by_subj
    ] + sorted(
        s for s in catalog_groups_by_subj
        if s not in {"core-semantic", "distilled", "general-awareness", "maths", "reasoning", "english", "miscellaneous"}
    )

    cat_files: list[dict] = []
    for subj in subj_order:
        seq = [0]
        emit_subject_catalogs_recursive(subj, prettify_label(subj), catalog_groups_by_subj[subj], cat_files, seq)
        subj_cats = [c for c in cat_files if c["subject"] == subj]
        if len(subj_cats) > 1 and subj_cats[0]["fname"] == f"cat-{subj}.md":
            old_p = SIDX_DIR / subj_cats[0]["fname"]
            new_n = f"cat-{subj}-p1.md"
            old_p.rename(SIDX_DIR / new_n)
            subj_cats[0]["fname"] = new_n
            subj_cats[0]["url"] = raw_url_for(f"_ai_bundles/sidx/{new_n}")

    base_hdr = [
        "[HOT_BOOTSTRAP]",
        f"- Core Trackers, Profile & Daily Brief: {' | '.join(hot_core_urls)}",
        f"- Recent Study (14d, No Misc): {raw_url_for('_ai_bundles/hot-recent.md')}",
        f"- Semantic Cluster Map ({len(semantic_clusters)} clusters): {raw_url_for('_ai_bundles/llms-semantic.txt')}",
    ]
    extra_hdr = list(base_hdr)
    if mastery_lines:
        extra_hdr.extend(["", "[TOPIC_MASTERY]"] + mastery_lines[:25])
    if kb_pattern_lines:
        extra_hdr.extend(["", "[KB_PATTERNS]"] + sorted(kb_pattern_lines)[:25])

    subj_cat_lines = [
        f"- {c['label']} ({c['range']}, {c['kb']}KB): {c['url']}"
        for c in cat_files
    ]

    prioritized_groups: list[dict] = []
    for subj in subj_order:
        if subj == "miscellaneous":
            continue
        prioritized_groups.extend(catalog_groups_by_subj[subj])
    for g in catalog_groups_by_subj.get("miscellaneous", []):
        if g["is_compendium"]:
            prioritized_groups.append(g)
    for g in catalog_groups_by_subj.get("miscellaneous", []):
        if not g["is_compendium"]:
            prioritized_groups.append(g)

    lo, hi, best_k = 0, len(prioritized_groups), 0
    while lo <= hi:
        mid = (lo + hi) // 2
        cand_txt = render_grouped_catalog_text(
            "Mini Search Catalog (<=28KB Direct Content Router)",
            prioritized_groups[:mid],
            extra_header=extra_hdr,
            subject_catalog_lines=subj_cat_lines,
        )
        if utf8_len(cand_txt) <= MAX_SIDX_BYTES:
            best_k = mid
            lo = mid + 1
        else:
            hi = mid - 1

    root_text = render_grouped_catalog_text(
        "Mini Search Catalog (<=28KB Direct Content Router)",
        prioritized_groups[:best_k],
        extra_header=extra_hdr,
        subject_catalog_lines=subj_cat_lines,
    )
    if utf8_len(root_text) > MAX_SIDX_BYTES:
        root_text = render_grouped_catalog_text(
            "Mini Search Catalog (<=28KB Subject Router)",
            [],
            extra_header=base_hdr,
            subject_catalog_lines=subj_cat_lines,
        )
    if utf8_len(root_text) > MAX_SIDX_BYTES:
        root_text = truncate_utf8_lines(root_text, MAX_SIDX_BYTES)

    (SIDX_DIR / "root.md").write_text(root_text, encoding="utf-8")
    return raw_url_for("_ai_bundles/sidx/root.md"), cat_files


def write_2level_llms_index(
    topic_cards: list[dict],
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    sidx_root_url: str,
    pack_urls: dict[str, list[str]],
    pack_meta: dict[str, dict],
) -> None:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    master_lines = [
        "# Knowledge Base Master Directory (5-Layer · <=30KB/URL · Zero Raw Duplication)",
        f"# Mini Search Catalog (Fastest Lookup): {sidx_root_url}",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {raw_url_for('_ai_bundles/llms-semantic.txt')}",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Study Digest): {raw_url_for('_ai_bundles/hot-recent.md')}",
        f"# 1-Turn Static Packs List: {raw_url_for('_ai_bundles/packs-list.txt')}",
        "",
        "## Routing Instructions",
        "1. Prefer Mini Search Catalog (`sidx/root.md`) for direct <=30KB lookup, or `Topic Raw Index` URLs below for 10M-token topics.",
        "2. Load L1 Mastery + L2 Digests + top L3 Raw Parts (<=18 URLs total).",
        "",
        f"## Multi-Session Study Topics ({len(topic_cards)} topics)",
    ]

    for tc in topic_cards:
        t_lines = [f"- **[{tc['exam']}/{tc['subject']}] {tc['title']}** ({tc['sessions_count']} sess, {tc['parts_count']} parts)"]
        if tc.get("l1_url"):
            t_lines.append(f"  - L1 Mastery: {tc['l1_url']}")
        if tc.get("l2_urls"):
            t_lines.append(f"  - L2 Digests: {' | '.join(tc['l2_urls'][:3])}")
        if tc.get("raw_index_urls"):
            t_lines.append(f"  - L3 Raw Index: {' | '.join(tc['raw_index_urls'][:3])}")
        master_lines.extend(t_lines)

    master_lines.extend(["", "## Subject & Compendium Indexes"])
    by_subj: dict[str, list[str]] = defaultdict(list)
    for pname, urls in sorted(pack_urls.items()):
        m = pack_meta[pname]
        s = m["subject_slug"]
        by_subj[s].append(f"- {m['title']} ({len(urls)} part(s)): {urls[0]}")
    for s, s_lines in sorted(by_subj.items()):
        fname = f"llms-{s}.txt"
        (TOPICS_DIR / fname).write_text("\n".join([f"# Subject Index: {s}", ""] + s_lines) + "\n", encoding="utf-8")
        master_lines.append(f"- **{s}** ({len(s_lines)} pack(s)): {raw_url_for(f'_ai_bundles/topics/{fname}')}")

    master_txt = truncate_utf8_lines("\n".join(master_lines) + "\n", MAX_INDEX_BYTES)
    (OUT_DIR / "llms.txt").write_text(master_txt, encoding="utf-8")
    Path("llms.txt").write_text(master_txt, encoding="utf-8")


def build_hot_recent_text(
    recent_docs: list[dict],
    distilled_by_source: dict[str, dict],
    doc_to_pack_urls: dict[str, list[str]],
) -> str:
    if not recent_docs:
        return f"# Tier 1: Recent Study Changes\nNo study files updated in the last {RECENT_DAYS} days.\n"

    recent_docs.sort(key=lambda x: (x["sort_d"], -x["body_bytes"]), reverse=True)

    header = (
        f"# Tier 1: Recent Study Summaries + Activity Digest (Last {RECENT_DAYS} Days · Excludes Miscellaneous)\n"
        f"Covers {len(recent_docs)} recently updated study file(s) with distilled takeaways and direct Pack links.\n\n"
        "## Recent Activity Digest\n\n"
    )
    digest_blocks: list[str] = []
    cur_bytes = utf8_len(header)

    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        kb_sz = doc["body_bytes"] / 1024.0
        d_str = doc["sort_d"].isoformat() if doc["sort_d"] != date.min else "recent"
        packs = doc_to_pack_urls.get(rel_str, [])

        lines = [f"- **{doc['title']}** (`{rel_str}`, {kb_sz:.1f} KB, Updated: {d_str})"]
        if packs:
            p_ref = packs[0] if len(packs) == 1 else f"{packs[0]} .. ({len(packs)} parts)"
            lines.append(f"  - Pack: {p_ref}")
        if doc["prompts"]:
            lines.append(f"  - Prompts: {' | '.join(doc['prompts'][:2])}")
        elif doc["sections"]:
            lines.append(f"  - Sections: {', '.join(doc['sections'][:4])}")

        blk = "\n".join(lines) + "\n"
        if cur_bytes + utf8_len(blk) > MAX_RECENT_DIGEST_BYTES and digest_blocks:
            digest_blocks.append(f"\n_...and {len(recent_docs) - len(digest_blocks)} more recent files (see `llms.txt`)._\n")
            break
        digest_blocks.append(blk)
        cur_bytes += utf8_len(blk)

    inline_blocks: list[str] = []
    inline_header = "\n## Recent Distilled Digests (Full Inline)\n"
    inline_bytes = utf8_len(inline_header)
    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        dist = distilled_by_source.get(rel_str)
        if dist and dist["body_bytes"] <= 14_000:
            blk = format_file_block(dist["path"], dist["body"])
        elif doc["body_bytes"] <= MAX_RECENT_FILE_BYTES:
            blk = format_file_block(doc["path"], doc["body"])
        else:
            continue

        b_size = utf8_len(blk)
        if cur_bytes + inline_bytes + b_size > MAX_RECENT_TOTAL_BYTES:
            break
        inline_blocks.append(blk)
        inline_bytes += b_size

    out = [header + "".join(digest_blocks)]
    if inline_blocks:
        out.append(inline_header + "".join(inline_blocks))
    return truncate_utf8_lines("".join(out), MAX_RECENT_TOTAL_BYTES)


def _write_sharded_scope(
    items: list[dict],
    item_uids: list[list[str]],
    vec_pool: dict[str, dict],
    idx_prefix_rel: str,
    vecs_prefix_rel: str,
    extra_meta: dict,
) -> list[dict]:
    """Split a scope's index & vector payload into shards strictly <= MAX_JSON_SHARD_BYTES."""
    idx_parent = Path(idx_prefix_rel).parent
    vecs_parent = Path(vecs_prefix_rel).parent
    idx_parent.mkdir(parents=True, exist_ok=True)
    vecs_parent.mkdir(parents=True, exist_ok=True)

    if not items:
        idx_rel = f"{idx_prefix_rel}.json"
        vecs_rel = f"{vecs_prefix_rel}.json"
        Path(idx_rel).write_text(json.dumps({**extra_meta, "items": []}, ensure_ascii=False), encoding="utf-8")
        Path(vecs_rel).write_text(
            json.dumps({**extra_meta, "dim": MRL_DIM, "vecs": [], "p2v": []}, ensure_ascii=False),
            encoding="utf-8",
        )
        return [{"idx": idx_rel, "vecs": vecs_rel, "subjects": [], "exams": [], "keywords": [], "uids": []}]

    item_sizes = [utf8_len(json.dumps(it, ensure_ascii=False)) + 2 for it in items]
    vec_sizes = {uid: utf8_len(json.dumps(v, ensure_ascii=False)) + 2 for uid, v in vec_pool.items()}
    limit = max(32_000, MAX_JSON_SHARD_BYTES - 1_024)

    groups: list[list[int]] = []
    cur_indices: list[int] = []
    cur_idx_bytes = 128
    cur_vec_bytes = 128
    cur_seen_uids: set[str] = set()

    def build_shard_payload(indices: list[int]):
        s_items = [items[i] for i in indices]
        local_vecs: list[dict] = []
        local_uid_map: dict[str, int] = {}
        local_p2v: list[list[int]] = []
        for i in indices:
            row: list[int] = []
            for uid in item_uids[i]:
                if uid not in local_uid_map:
                    local_uid_map[uid] = len(local_vecs)
                    local_vecs.append(vec_pool[uid])
                row.append(local_uid_map[uid])
            local_p2v.append(row)
        ij = json.dumps({**extra_meta, "items": s_items}, ensure_ascii=False)
        vj = json.dumps({**extra_meta, "dim": MRL_DIM, "vecs": local_vecs, "p2v": local_p2v}, ensure_ascii=False)
        return ij, vj, list(local_uid_map.keys())

    for i in range(len(items)):
        add_idx = item_sizes[i]
        new_uids = [uid for uid in item_uids[i] if uid not in cur_seen_uids]
        add_vec = sum(vec_sizes.get(uid, 420) for uid in new_uids) + (len(item_uids[i]) * 5 + 6)
        if cur_indices and (cur_idx_bytes + add_idx > limit or cur_vec_bytes + add_vec > limit):
            groups.append(cur_indices)
            cur_indices = []
            cur_idx_bytes = 128
            cur_vec_bytes = 128
            cur_seen_uids = set()
            new_uids = list(dict.fromkeys(item_uids[i]))
            add_vec = sum(vec_sizes.get(uid, 420) for uid in new_uids) + (len(item_uids[i]) * 5 + 6)
        cur_indices.append(i)
        cur_idx_bytes += add_idx
        cur_vec_bytes += add_vec
        cur_seen_uids.update(new_uids)
    if cur_indices:
        groups.append(cur_indices)

    # Exact post-serialization verification split if any estimate crept above MAX_JSON_SHARD_BYTES
    verified_groups: list[tuple[list[int], str, str, list[str]]] = []
    pending = list(groups)
    while pending:
        grp = pending.pop(0)
        ij, vj, u_list = build_shard_payload(grp)
        if len(grp) > 1 and (utf8_len(ij) > MAX_JSON_SHARD_BYTES or utf8_len(vj) > MAX_JSON_SHARD_BYTES):
            mid = max(1, len(grp) // 2)
            pending.insert(0, grp[mid:])
            pending.insert(0, grp[:mid])
        else:
            verified_groups.append((grp, ij, vj, u_list))

    shard_records: list[dict] = []
    total = len(verified_groups)
    for s_idx, (grp, ij, vj, u_list) in enumerate(verified_groups, 1):
        suffix = f"-p{s_idx}" if total > 1 else ""
        idx_rel = f"{idx_prefix_rel}{suffix}.json"
        vecs_rel = f"{vecs_prefix_rel}{suffix}.json"
        Path(idx_rel).write_text(ij, encoding="utf-8")
        Path(vecs_rel).write_text(vj, encoding="utf-8")

        kw_cnt: Counter = Counter()
        subjs: list[str] = []
        exams: list[str] = []
        seen_s: set[str] = set()
        seen_e: set[str] = set()
        for i in grp:
            it = items[i]
            if it["subject"] not in seen_s:
                seen_s.add(it["subject"])
                subjs.append(it["subject"])
            if it["exam"] not in seen_e:
                seen_e.add(it["exam"])
                exams.append(it["exam"])
            for k in it.get("keywords", [])[:16]:
                kw_cnt[k] += 1

        shard_records.append({
            "idx": idx_rel,
            "vecs": vecs_rel,
            "subjects": subjs,
            "exams": exams,
            "keywords": [k for k, _ in kw_cnt.most_common(48)],
            "uids": u_list,
        })
    return shard_records


def build_sharded_search_and_muvera_vectors(
    index_units: list[dict],
    topic_cards: list[dict],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    kb_pattern_by_doc_ch: dict[tuple[str, int], str],
    vecs_256: dict[str, list[float]],
    unit_meta: dict[str, dict],
    chats_journal: dict[str, dict] | None = None,
) -> None:
    """
    Build the complete 2-stage Google MUVERA + MRL-256 int8 + BM25F sharded index inside:
    - _ai_bundles/idx/catalog.json & size-bounded _ai_bundles/idx/general*.json & _ai_bundles/idx/<exam>/<subj>/<topic>*.json
    - _ai_bundles/vecs/fde-router.json & size-bounded _ai_bundles/vecs/general*.json & _ai_bundles/vecs/<exam>/<subj>/<topic>*.json
    """
    IDX_DIR.mkdir(parents=True, exist_ok=True)
    VECS_DIR.mkdir(parents=True, exist_ok=True)
    neighbors = graph.get("neighbors", {})
    proj_tables = build_muvera_projections()

    vecs_by_doc: dict[str, list[tuple[str, dict, list[float]]]] = defaultdict(list)
    raw_vec_by_uid: dict[str, list[float]] = {}
    for uid, v256 in vecs_256.items():
        raw_vec_by_uid[uid] = v256
        um = unit_meta.get(uid)
        if um and um.get("doc_id"):
            vecs_by_doc[um["doc_id"]].append((uid, um, v256))
        else:
            doc_id = uid.split("#")[0]
            vecs_by_doc[doc_id].append((uid, {"doc_id": doc_id, "facet": "concept", "seg_idx": 0}, v256))

    def related_for_unit(u: dict) -> list[dict]:
        did = u.get("source_chat_rel") or u["doc_id"]
        nbs = []
        if u.get("is_compendium") and u.get("chapter_num", 0) > 0:
            pat_u = kb_pattern_by_doc_ch.get((u["doc_id"], u["chapter_num"]))
            if pat_u:
                nbs.append({
                    "title": f"Examiner Pattern Analysis (Ch{u['chapter_num']:02d})",
                    "subject": u["subject"],
                    "score": 1.0,
                    "url": pat_u,
                })
        for nb in neighbors.get(did, [])[:4]:
            resolved = resolve_pack_url(
                nb["doc_id"],
                nb.get("matched_unit_id", ""),
                nb.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
                chats_journal=chats_journal,
            )
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": resolved or encode_url_if_needed(nb.get("target_url") or nb.get("raw_url") or ""),
            })
        return nbs

    def compact_idx_item(u: dict) -> dict:
        return {
            "url": u["url"],
            "doc_id": u["doc_id"],
            "session": u["session_title"],
            "kind": u["kind"],
            "exam": u["exam"],
            "subject": u["subject"],
            "topic_key": u["topic_key"],
            "title": u["title"],
            "part_idx": u["part_idx"],
            "total_parts": u["total_parts"],
            "turn_range": u["turn_range"],
            "date": u["date"],
            "kb": u["kb_size"],
            "concepts": u["concepts"][:10],
            "subtypes": u["subtypes"][:6],
            "hooks": u["hooks"][:6],
            "shifts": u["shifts"][:4],
            "questions": u["questions"][:45],
            "numbers": u["numbers"][:32],
            "keywords": u["top_keywords"][:32],
            "body_vocab": u.get("body_vocab", ""),
            def compact_idx_item(u: dict) -> dict:
        return {
            "url": u["url"],
            "doc_id": u["doc_id"],
            "session": u["session_title"],
            "kind": u["kind"],
            "exam": u["exam"],
            "subject": u["subject"],
            "topic_key": u["topic_key"],
            "title": u["title"],
            "part_idx": u["part_idx"],
            "total_parts": u["total_parts"],
            "turn_range": u["turn_range"],
            "date": u["date"],
            "kb": u["kb_size"],
            "is_kb_pattern": bool(u.get("is_kb_pattern", False)),
            "concepts": u["concepts"][:10],
            "subtypes": u["subtypes"][:6],
            "hooks": u["hooks"][:6],
            "shifts": u["shifts"][:4],
            "questions": u["questions"][:45],
            "numbers": u["numbers"][:32],
            "keywords": u["top_keywords"][:32],
            "body_vocab": u.get("body_vocab", ""),
            "sections": u["sections"][:6],
            "summary": u["preview"],
            "related": related_for_unit(u),
        }

    topic_key_set = {tc["topic_key"] for tc in topic_cards}
    units_by_topic: dict[str, list[dict]] = defaultdict(list)
    general_units: list[dict] = []

    for u in index_units:
        if u["topic_key"] in topic_key_set and not u.get("is_compendium") and not u.get("is_kb_pattern"):
            units_by_topic[u["topic_key"]].append(u)
        else:
            general_units.append(u)

    fde_entries: list[dict] = []
    topic_catalog_entries: list[dict] = []
    q_cache: dict[str, tuple[str, float]] = {}

    def get_quant(uid: str, v256: list[float]) -> tuple[str, float]:
        if uid not in q_cache:
            q_cache[uid] = quantize_int8_b64(v256)
        return q_cache[uid]

    for tc in topic_cards:
        tkey = tc["topic_key"]
        exam, subj, tslug = tc["exam"], tc["subject"], tc["topic_slug"]
        t_units = units_by_topic.get(tkey, [])

        t_units.sort(
            key=lambda x: (
                not x.get("is_topic_mastery", False),
                not x.get("is_l2_digest", False),
                float(x.get("created_ts", 0.0)),
                x.get("date", ""),
                x["doc_id"],
                x["part_idx"],
            )
        )

        t_vec_pool: dict[str, dict] = {}
        topic_raw_uids: list[str] = []
        topic_seen_uids: set[str] = set()
        sess_raw_uids: dict[str, list[str]] = defaultdict(list)
        sess_seen_uids: dict[str, set[str]] = defaultdict(set)
        sess_meta: dict[str, dict] = {}

        if tc.get("l1_rel_path") and tc["l1_rel_path"] in vecs_by_doc:
            for uid, um, v256 in vecs_by_doc[tc["l1_rel_path"]]:
                if uid not in t_vec_pool:
                    b64, sc = get_quant(uid, v256)
                    t_vec_pool[uid] = {"f": um.get("facet", "mastery"), "b": b64, "s": sc}
                if uid not in topic_seen_uids:
                    topic_seen_uids.add(uid)
                    topic_raw_uids.append(uid)

        t_items: list[dict] = []
        t_item_uids: list[list[str]] = []
        all_topic_kw: Counter = Counter()

        for u in t_units:
            for k in u["top_keywords"]:
                all_topic_kw[k] += 1
            did = u["doc_id"]
            src_chat = u.get("source_chat_rel") or did
            is_raw_sess = (not u.get("is_l2_digest")) and (
                u["kind"] == "subtopic" or (u["kind"] == "subject" and (did.startswith("chats/") or did.startswith("kb/")))
            )
            if is_raw_sess and did not in sess_meta:
                sess_meta[did] = {
                    "doc_id": did,
                    "topic_key": tkey,
                    "title": u["session_title"],
                    "date": u["date"],
                    "created_ts": float(u.get("created_ts", 0.0)),
                }

            # Inherit source chat vectors cleanly for L2 Digests (distilled/... -> chats/...)
            doc_v = vecs_by_doc.get(src_chat, []) if u.get("is_l2_digest") else vecs_by_doc.get(did, [])
            matched_uids: list[str] = []
            seg_set = set(u.get("seg_indices") or [])

            for uid, um, v256 in doc_v:
                if u.get("is_l2_digest") and um.get("facet") == "problems":
                    continue
                s_i = int(um.get("seg_idx", 0) or 0)
                if u.get("is_l2_digest") or not seg_set or s_i == 0 or s_i in seg_set:
                    if uid not in t_vec_pool:
                        b64, sc = get_quant(uid, v256)
                        t_vec_pool[uid] = {"f": um.get("facet", "concept"), "b": b64, "s": sc}
                    if uid not in matched_uids:
                        matched_uids.append(uid)
                    if uid not in topic_seen_uids:
                        topic_seen_uids.add(uid)
                        topic_raw_uids.append(uid)
                    if is_raw_sess and uid not in sess_seen_uids[did]:
                        sess_seen_uids[did].add(uid)
                        sess_raw_uids[did].append(uid)

            t_items.append(compact_idx_item(u))
            t_item_uids.append(matched_uids)

        t_shards = _write_sharded_scope(
            t_items,
            t_item_uids,
            t_vec_pool,
            f"_ai_bundles/idx/{exam}/{subj}/{short_slug(tslug, 36)}",
            f"_ai_bundles/vecs/{exam}/{subj}/{short_slug(tslug, 36)}",
            {"topic_key": tkey},
        )

        topic_vecs = [raw_vec_by_uid[uid] for uid in topic_raw_uids if uid in raw_vec_by_uid]
        if topic_vecs:
            t_fde = compute_doc_muvera_fde(topic_vecs, proj_tables)
            if t_fde:
                fde_entries.append({
                    "id": tkey,
                    "kind": "topic",
                    "topic_key": tkey,
                    "exam": exam,
                    "subject": subj,
                    "title": tc["title"],
                    "b": t_fde[0],
                    "s": t_fde[1],
                })

        if len(t_shards) > 1:
            for sh in t_shards:
                sh_vecs = [raw_vec_by_uid[uid] for uid in sh["uids"] if uid in raw_vec_by_uid]
                if sh_vecs:
                    sh_fde = compute_doc_muvera_fde(sh_vecs, proj_tables)
                    if sh_fde:
                        fde_entries.append({
                            "id": sh["idx"],
                            "kind": "topic_shard",
                            "topic_key": tkey,
                            "shard_idx": sh["idx"],
                            "exam": exam,
                            "subject": subj,
                            "title": tc["title"],
                            "b": sh_fde[0],
                            "s": sh_fde[1],
                        })

        for did, sm in sorted(sess_meta.items(), key=lambda x: (x[1]["created_ts"], x[1]["date"], x[0])):
            sv = [raw_vec_by_uid[uid] for uid in sess_raw_uids.get(did, []) if uid in raw_vec_by_uid]
            if sv:
                s_fde = compute_doc_muvera_fde(sv, proj_tables)
                if s_fde:
                    fde_entries.append({
                        "id": did,
                        "kind": "session",
                        "topic_key": tkey,
                        "exam": exam,
                        "subject": subj,
                        "title": sm["title"],
                        "b": s_fde[0],
                        "s": s_fde[1],
                    })

        shards_meta = [
            {
                "idx": sh["idx"],
                "vecs": sh["vecs"],
                "subjects": sh["subjects"],
                "exams": sh["exams"],
                "keywords": sh["keywords"],
            }
            for sh in t_shards
        ]
        topic_catalog_entries.append({
            **tc,
            "idx_path": shards_meta[0]["idx"],
            "vecs_path": shards_meta[0]["vecs"],
            "shards": shards_meta,
            "keywords": [k for k, _ in all_topic_kw.most_common(24)],
        })

    general_units.sort(key=lambda u: (u["subject"], u["doc_id"], int(u.get("chapter_num", 0) or 0), int(u.get("part_idx", 1))))
    gen_items: list[dict] = []
    gen_item_uids: list[list[str]] = []
    gen_vec_pool: dict[str, dict] = {}

    for u in general_units:
        did = u.get("source_chat_rel") or u["doc_id"]
        doc_v = vecs_by_doc.get(did, [])
        ch_num = int(u.get("chapter_num", 0) or 0)
        f0 = float(u.get("frac_start", 0.0) or 0.0)
        f1 = float(u.get("frac_end", 1.0) or 1.0)

        ch_candidates = []
        aligned_candidates = []
        for uid, um, v256 in doc_v:
            seg_i = int(um.get("seg_idx", 0) or 0)
            if u.get("is_compendium"):
                if ch_num == 0:
                    if seg_i != 0:
                        continue
                elif seg_i != ch_num:
                    continue
            ch_candidates.append((uid, um, v256))
            sub_tot = int(um.get("sub_total", 1) or 1)
            sub_idx = int(um.get("sub_idx", 1) or 1)
            if sub_tot <= 1 or not u.get("is_compendium"):
                aligned_candidates.append((uid, um, v256))
            else:
                v_frac = (sub_idx - 0.5) / sub_tot
                if (f0 - 0.06) <= v_frac <= (f1 + 0.06):
                    aligned_candidates.append((uid, um, v256))

        chosen_vecs = aligned_candidates if aligned_candidates else ch_candidates
        matched_uids: list[str] = []
        for uid, um, v256 in chosen_vecs:
            if uid not in gen_vec_pool:
                b64, sc = get_quant(uid, v256)
                gen_vec_pool[uid] = {"f": um.get("facet", "concept"), "b": b64, "s": sc}
            if uid not in matched_uids:
                matched_uids.append(uid)

        gen_items.append(compact_idx_item(u))
        gen_item_uids.append(matched_uids)

    gen_shards = _write_sharded_scope(
        gen_items,
        gen_item_uids,
        gen_vec_pool,
        "_ai_bundles/idx/general",
        "_ai_bundles/vecs/general",
        {"topic_key": "__general__"},
    )

    for gsh in gen_shards:
        g_vecs = [raw_vec_by_uid[uid] for uid in gsh["uids"] if uid in raw_vec_by_uid]
        if g_vecs:
            g_fde = compute_doc_muvera_fde(g_vecs, proj_tables)
            if g_fde:
                fde_entries.append({
                    "id": gsh["idx"],
                    "kind": "general_shard",
                    "topic_key": "__general__",
                    "shard_idx": gsh["idx"],
                    "exams": gsh["exams"],
                    "subjects": gsh["subjects"],
                    "b": g_fde[0],
                    "s": g_fde[1],
                })

    gen_shards_meta = [
        {
            "idx": sh["idx"],
            "vecs": sh["vecs"],
            "subjects": sh["subjects"],
            "exams": sh["exams"],
            "keywords": sh["keywords"],
        }
        for sh in gen_shards
    ]

    Path(VECS_DIR / "fde-router.json").write_text(json.dumps({
        "version": 6,
        "seed": MUVERA_SEED,
        "mrl_dim": MRL_DIM,
        "reps": MUVERA_REPS,
        "ksim": MUVERA_KSIM,
        "proj": MUVERA_PROJ,
        "fde_dim": MUVERA_FDE_DIM,
        "entries": fde_entries,
    }, ensure_ascii=False), encoding="utf-8")

    Path(IDX_DIR / "catalog.json").write_text(json.dumps({
        "version": 6,
        "built": TODAY.isoformat(),
        "general_idx": gen_shards_meta[0]["idx"],
        "general_vecs": gen_shards_meta[0]["vecs"],
        "general_shards": gen_shards_meta,
        "fde_router": "_ai_bundles/vecs/fde-router.json",
        "topics": topic_catalog_entries,
    }, ensure_ascii=False), encoding="utf-8")


def build_journey_payload(chats_journal: dict[str, dict]) -> dict:
    mistakes = []
    mocks = []
    topic_counts: dict[str, int] = {}
    error_counts: dict[str, int] = {}

    for rel, rec in chats_journal.items():
        for m in rec.get("mistakes", []):
            raw_subj = (m.get("subject") or rec.get("subject") or "General").strip()
            s_slug = sanitize_slug(raw_subj)
            subj = SUBJECT_ALIASES[s_slug][1] if s_slug in SUBJECT_ALIASES else (" ".join(raw_subj.split()) or "General")
            topic = (m.get("topic") or "General").strip()
            err = (m.get("error") or "Review").strip()
            mistakes.append({
                "date": rec.get("date", ""),
                "subject": subj,
                "topic": topic,
                "platform": m.get("platform", "Self"),
                "error": err,
                "action": m.get("action", ""),
                "title": rec.get("title", rel),
            })
            key = f"{subj} -> {topic}"
            topic_counts[key] = topic_counts.get(key, 0) + 1
            error_counts[err] = error_counts.get(err, 0) + 1

        for mk in rec.get("mocks", []):
            mocks.append({
                "date": rec.get("date", ""),
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
            })

    prelims_days = (date(2027, 8, 15) - TODAY).days
    mains_days = (date(2027, 9, 20) - TODAY).days

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats_journal),
        "mistakes": sorted(mistakes, key=lambda x: x["date"], reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": sorted(topic_counts.items(), key=lambda x: x[1], reverse=True)[:12],
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }


def build_interview_scenarios(chats_journal: dict[str, dict]) -> list[dict]:
    deck = load_json_safe(DAILY_DECK_PATH, {})
    daily_items = [
        it for it in (deck.get("items") or [])
        if isinstance(it, dict) and it.get("prompt")
    ]
    scenarios: list[dict] = list(daily_items)
    seen_ids = {it.get("id") or it.get("title") or it.get("prompt") for it in scenarios}

    if len(scenarios) >= 6:
        return scenarios

    base = [
        {
            "id": "ge-first-speaker",
            "category": "SBI PO Group Exercise",
            "title": "Be Speaker #1 in Group Exercise (GE)",
            "framework": "P-R-E-P: Point -> Reason -> Example -> Point",
            "prompt": "Should public sector banks prioritize rural financial inclusion over short-term profitability? Open the table as Speaker #1 in 25 seconds.",
            "sample_opener": "Good morning everyone. I believe profitability and financial inclusion reinforce each other—sustainable branch economics enables deeper rural credit over time.",
        },
        {
            "id": "panel-intro",
            "category": "SBI PO Personal Interview",
            "title": "Rapid-Fire Intro & Banking Motivation",
            "framework": "Past -> Present -> Future + Hook",
            "prompt": "Tell us briefly about yourself and why you are choosing SBI PO right now.",
            "sample_opener": "Good morning Sir and Ma'am. I bring analytical problem-solving habits and focused banking awareness, and SBI PO combines credit judgment with frontline leadership.",
        },
        {
            "id": "casual-small-talk",
            "category": "Conversation Initiation",
            "title": "Break the Ice With a Peer",
            "framework": "O-B-Q: Observation -> Brief Note -> Open Question",
            "prompt": "You are waiting outside a mock center next to someone revising notes. Start a natural 2-sentence conversation without freezing.",
            "sample_opener": "Hey, I noticed you're working through PracticeMock Mains puzzles—how are you pacing yourself on the 2-variable sets?",
        },
        {
            "id": "unfamiliar-rbi",
            "category": "SBI PO Personal Interview",
            "title": "Bridge an Unfamiliar RBI Policy Question",
            "framework": "Acknowledge Honestly -> Anchor Known Principle -> Frame Constructively",
            "prompt": "What is your view on the RBI's recent liquidity framework changes and NBFC co-lending norms?",
            "sample_opener": "I don't recall the exact circular figure from memory, Sir, but conceptually RBI balances credit reach via co-lending with stronger bank liquidity buffers.",
        },
    ]

    for b in base:
        if len(scenarios) >= 6:
            break
        k = b.get("id") or b.get("title")
        if k not in seen_ids:
            seen_ids.add(k)
            scenarios.append(b)

    if len(scenarios) < 6:
        chats = sorted(
            chats_journal.values(),
            key=lambda c: (c.get("date", ""), float(c.get("mtime", 0) or 0)),
            reverse=True,
        )
        for idx, c in enumerate(chats[:25]):
            subj = (c.get("subject") or "").lower()
            if any(k in subj for k in ("ga", "general", "bank", "english")):
                item = {
                    "id": f"dyn-{idx}",
                    "category": f"From Your Notes ({c.get('subject', 'GA')})",
                    "title": f"Explain: {c.get('title', 'Current Topic')[:55]}",
                    "framework": "O-B-Q / Headline -> Impact on Banks -> Your Takeaway",
                    "prompt": f"Summarize '{c.get('title', 'this topic')}' aloud in 25 seconds for an interview panel.",
                    "sample_opener": f"At its core, {c.get('summary', '')[:190]}",
                }
                if item["title"] not in seen_ids:
                    seen_ids.add(item["title"])
                    scenarios.append(item)
                if len(scenarios) >= 6:
                    break
    return scenarios


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>AI KB — 5-Layer MUVERA Search, Topic Continuity &amp; SBI PO</title>
  <style>
    :root {
      --bg: #0b1020; --card: #141b2d; --card2: #1b243b; --border: #283454;
      --text: #eef2ff; --muted: #94a3b8; --accent: #3b82f6; --ok: #10b981; --warn: #f59e0b; --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg); color: var(--text); padding: 14px 12px 96px;
    }
    .wrap { max-width: 880px; margin: 0 auto; }
    h1 { font-size: 1.22rem; margin: 0 0 4px; }
    .sub { font-size: 0.82rem; color: var(--muted); margin-bottom: 12px; }
    .mode-nav { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
    .mode-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 8px 12px; border-radius: 10px; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    }
    .mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .quick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .chip {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 6px 10px; border-radius: 999px; font-size: 0.79rem; cursor: pointer; white-space: nowrap;
    }
    .chip.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
    .chip.ok { background: var(--ok); border-color: var(--ok); color: #052e16; font-weight: 600; }
    .search, input[type="password"], input[type="text"], textarea, select {
      width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--card); color: var(--text); font-size: 0.92rem; margin-bottom: 10px;
    }
    .tabs { display: flex; gap: 6px; flex-wrap: wrap; padding-bottom: 4px; margin-bottom: 10px; }
    .section-title {
      font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.06em;
      color: #93c5fd; margin: 16px 2px 8px; font-weight: 700;
    }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 12px;
      padding: 12px; margin-bottom: 10px;
    }
    .card.selected { border-color: var(--accent); background: var(--card2); }
    .bundle-banner {
      background: linear-gradient(135deg, #064e3b, #0f172a);
      border: 1px solid #10b981; border-radius: 12px; padding: 12px; margin-bottom: 12px;
    }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .title { font-size: 0.95rem; font-weight: 600; line-height: 1.3; }
    .meta { font-size: 0.78rem; color: var(--muted); margin-top: 4px; line-height: 1.4; }
    .meta.ok-txt { color: #6ee7b7; font-weight: 600; }
    .meta.warn-txt { color: #fcd34d; font-weight: 600; }
    .badge {
      display: inline-block; font-size: 0.71rem; padding: 2px 7px; border-radius: 999px;
      background: #1e293b; color: #cbd5e1; margin-right: 5px; margin-top: 2px;
    }
    .badge.idx { background: #312e81; color: #c7d2fe; border: 1px solid #4f46e5; }
    .badge.hit { background: #065f46; color: #a7f3d0; border: 1px solid #10b981; }
    .btns { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; align-items: center; }
    button {
      border: 1px solid var(--border); background: #223052; color: #fff;
      padding: 7px 11px; border-radius: 8px; font-size: 0.81rem; font-weight: 600; cursor: pointer;
    }
    button.copy-btn { background: var(--accent); border-color: var(--accent); }
    button.copy-btn.idx-btn { background: #4f46e5; border-color: #6366f1; }
    button.copy-btn.copied, button.copied { background: var(--ok) !important; border-color: var(--ok) !important; color: #052e16 !important; }
    button.sel-btn.on { background: #1d4ed8; border-color: #60a5fa; }
    button.rec-btn { background: #b91c1c; border-color: #ef4444; }
    button.good-btn { background: #047857; border-color: #10b981; }
    details { margin-top: 8px; }
    summary { font-size: 0.78rem; color: var(--muted); cursor: pointer; }
    .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
    .part-btn { background: #0f172a; font-size: 0.74rem; padding: 4px 8px; border-radius: 6px; }
    .batch-btn { background: #1e293b; border-color: #475569; font-size: 0.74rem; padding: 5px 9px; border-radius: 6px; }
    .rel-list { margin: 6px 0 0; padding-left: 16px; font-size: 0.78rem; color: var(--muted); }
    .rel-list a { color: #93c5fd; text-decoration: none; }
    .hidden { display: none !important; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .stat-num { font-size: 1.45rem; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { text-align: left; padding: 7px; border-bottom: 1px solid var(--border); }
    audio { width: 100%; margin-top: 8px; }
    .toggle-pill {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      background: #17213a; border: 1px solid #304473; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px;
    }
    .switch { position: relative; display: inline-block; width: 46px; height: 26px; flex-shrink: 0; }
    .switch input { opacity: 0; width: 0; height: 0; }
    .slider {
      position: absolute; cursor: pointer; inset: 0; background: #334155; border-radius: 26px; transition: .2s;
    }
    .slider:before {
      position: absolute; content: ""; height: 20px; width: 20px; left: 3px; bottom: 3px;
      background: white; border-radius: 50%; transition: .2s;
    }
    input:checked + .slider { background: var(--ok); }
    input:checked + .slider:before { transform: translateX(20px); }
    .meter-wrap { height: 8px; background: #0f172a; border-radius: 99px; overflow: hidden; margin: 8px 0; }
    .meter-fill { height: 100%; width: 0%; background: var(--ok); transition: width 0.08s; }
    .coach-box { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-top: 10px; font-size: 0.85rem; white-space: pre-wrap; }
    .search-bar-row { display: flex; gap: 6px; margin-bottom: 8px; align-items: center; }
    .search-bar-row input { margin-bottom: 0; flex: 1; }
    .bar {
      position: fixed; left: 0; right: 0; bottom: 0; background: #0f172a;
      border-top: 1px solid var(--border); padding: 10px 12px; display: none;
      align-items: center; justify-content: space-between; gap: 10px; z-index: 20;
    }
    .bar.show { display: flex; }
    .bar-info { font-size: 0.84rem; }
    .bar-info.over { color: #fca5a5; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>AI KB — 5-Layer MUVERA Search, Topic Packs &amp; SBI PO</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>
    <div class="tabs hidden" id="examTabs"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="search">🔎 Mini Search (MUVERA)</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey &amp; Mistakes</button>
      <button class="mode-btn" data-mode="audio">🎙️ Audio &amp; Interview</button>
    </div>

    <section id="view-packs">
      <input class="search" id="searchBox" type="search" placeholder="Filter topics, chapters, or sessions..." />
      <div class="tabs" id="subjectTabs"></div>
      <div id="listRoot"></div>
    </section>

    <section id="view-search" class="hidden">
      <div class="search-bar-row">
        <input class="search" id="docSearchBox" type="search" placeholder="Ask or search (e.g. 'commission >20k where x=100 fails', 'Kisan')..." />
        <button type="button" class="idx-btn copy-btn" id="deepSearchBtn" title="Run MUVERA FDE + Multi-Vector Chamfer + RRF + MMR">🧠 Deep</button>
        <button type="button" id="photoSearchBtn" title="Search using a question photo/screenshot">📷</button>
        <button type="button" id="searchKeyChip" title="Set local Gemini API Key for Deep/Photo Search">🔑</button>
        <input type="file" id="photoSearchInput" accept="image/*" class="hidden" />
      </div>
      <div class="card hidden" id="searchKeyPrompt">
        <div class="title">🔑 Local Gemini Key (for 🧠 Deep Search &amp; 📷 Photo Search)</div>
        <div class="meta">Stored strictly inside this browser (`localStorage`). Never uploaded to GitHub.</div>
        <div class="search-bar-row" style="margin-top:8px;">
          <input type="password" id="searchInlineKeyInput" placeholder="Paste Gemini API key (AIza...)" autocomplete="off" spellcheck="false" />
          <button type="button" class="good-btn" id="searchInlineKeySaveBtn">Save</button>
          <button type="button" id="searchInlineKeyHideBtn">Hide</button>
        </div>
      </div>
      <div class="tabs" id="docSearchSubjTabs"></div>
      <div class="tabs" id="docSearchTopicTabs"></div>
      <div class="meta" id="searchStatusLine" style="margin-bottom:8px;"></div>
      <div id="smartBundleBanner" class="hidden"></div>
      <div id="docSearchRoot"></div>
    </section>

    <section id="view-semantic" class="hidden">
      <input class="search" id="semanticSearchBox" type="search" placeholder="Filter cross-folder semantic clusters..." />
      <div id="semanticRoot"></div>
    </section>

    <section id="view-journey" class="hidden">
      <div class="stats-grid" id="journeyStats"></div>
      <div class="section-title">Top Recurring Weak Topics</div>
      <div class="card" id="weakTopicsBox"></div>
      <div class="section-title">Recent Mistakes &amp; Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>

    <section id="view-audio" class="hidden">
      <div class="toggle-pill">
        <div>
          <div class="title">🗣️ Conversation Initiation Mode (Rapid-Fire)</div>
          <div class="meta">Focus on the first 5s: 0 ms hardware TTS prompts, voice-onset delay timer, and <code>thinkingLevel: MINIMAL</code> (0.39s) when live.</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="initiationToggle" checked />
          <span class="slider"></span>
        </label>
      </div>

      <div class="toggle-pill">
        <div>
          <div class="title">🤖 Browser-Only Live AI Coach (Local Key)</div>
          <div class="meta">Stays strictly inside this browser. Unlocks <code>gemini-3.5-flash-lite</code> (4.5s TTFT) 4G SSE Coach, <code>gemini-4-live</code>, Photo Search &amp; MUVERA Deep Search.</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="liveCoachToggle" />
          <span class="slider"></span>
        </label>
      </div>

      <div class="card hidden" id="liveKeyCard">
        <div class="title">Browser-Only Gemini Key &amp; 4G Transport Mode</div>
        <div class="meta">Auto-saves locally (also powers 🧠 MUVERA Deep Search &amp; 📷 Photo Search).</div>
        <div style="margin-top:8px;">
          <input type="password" id="browserApiKey" placeholder="Paste Gemini API key (AIza...)" autocomplete="off" spellcheck="false" />
          <div class="btns" style="margin-bottom:8px;">
            <button type="button" class="good-btn" id="saveBrowserKeyBtn">Save Key Locally</button>
            <button type="button" id="toggleShowKeyBtn">👁️ Show</button>
            <button type="button" id="clearBrowserKeyBtn">Forget Key</button>
          </div>
          <div class="meta" id="keyStatusMsg" style="margin-bottom:10px;"></div>

          <label class="meta" for="coachModeSelect"><b>Transport Mode (4G vs Wi-Fi):</b></label>
          <select id="coachModeSelect" style="margin-top:4px;">
            <option value="rapid-deck">⚡ Rapid-Fire Local Deck (0 ms on 4G · Batch AI Audit)</option>
            <option value="lite-4g">💬 4G Ultra-Light Live (~2 KB/turn · 3.5-flash-lite MINIMAL)</option>
            <option value="gemini4-live">🎧 Gemini 4 Live Voice (Streaming + Hybrid VAD)</option>
            <option value="phonic-11">🎙️ Phonic 1.1 Realism (Optional Paid · pcm_8000)</option>
          </select>

          <div id="g4RateWrap" class="hidden" style="margin-bottom:8px;">
            <label class="meta" for="g4SampleRateSelect"><b>Gemini 4 Live Mic Rate (use 8 kHz to halve 4G upload):</b></label>
            <select id="g4SampleRateSelect" style="margin-top:4px;">
              <option value="16000">16 kHz (Standard)</option>
              <option value="8000">8 kHz (Low-Bandwidth 4G Mode)</option>
            </select>
          </div>

          <details id="phonicConfigDetails" class="hidden">
            <summary>Phonic 1.1 Optional Session Token Config (Never puts API key in GitHub)</summary>
            <div style="margin-top:8px;">
              <input type="password" id="phonicSessionToken" placeholder="Paste short-lived ph_session_... token" autocomplete="off" />
              <input type="text" id="phonicMinterUrl" placeholder="Optional: Token Minter Web App URL" />
              <div class="btns">
                <button type="button" class="good-btn" id="savePhonicBtn">Save Phonic Config</button>
                <button type="button" id="clearPhonicBtn">Clear Phonic</button>
              </div>
              <div class="meta" id="phonicStatusMsg"></div>
            </div>
          </details>
        </div>
      </div>

      <div class="stats-grid" id="speakingStats"></div>

      <div class="card">
        <div class="row">
          <div>
            <div class="title" id="scenarioTitle">Practice Drill</div>
            <div class="meta" id="scenarioCat"></div>
          </div>
          <div class="btns">
            <button type="button" id="speakPromptBtn">🔊 Ask Aloud</button>
            <button type="button" id="nextScenarioBtn">Next Prompt</button>
            <button type="button" id="toggleHintBtn">Show Framework</button>
          </div>
        </div>
        <div style="margin-top:10px;font-size:0.95rem;" id="scenarioPrompt"></div>
        <div class="coach-box hidden" id="scenarioHintBox"></div>

        <div style="margin-top:12px;">
          <div class="btns" id="drillActionBtns">
            <button type="button" class="copy-btn" id="startDrillBtn">▶ Rapid-Fire Go (0 ms)</button>
            <button type="button" class="rec-btn hidden" id="stopDrillBtn">⏹ Done Answering</button>
            <button type="button" class="hidden" id="stopBlitzBtn">⏹ Stop Blitz</button>
            <button type="button" class="good-btn hidden" id="aiAnalyzeBtn">🤖 Audit Answer (4-hydrogen LOW)</button>
            <button type="button" class="idx-btn copy-btn hidden" id="blitzRunBtn">⚡ Start 6-Q Blitz (0 ms/Q)</button>
            <button type="button" class="good-btn hidden" id="blitzAuditBtn">🤖 Audit Answered Blitz</button>

            <button type="button" class="idx-btn copy-btn hidden" id="lite4gStartBtn">💬 Start 4G Dynamic Panelist</button>
            <button type="button" class="rec-btn hidden" id="lite4gTurnBtn">🎙️ Speak Reply (4G Lite)</button>
            <button type="button" class="hidden" id="lite4gStopBtn">End 4G Round</button>

            <button type="button" class="idx-btn copy-btn hidden" id="liveConnectBtn">📞 Connect Neural Voice</button>
            <button type="button" class="rec-btn hidden" id="livePttBtn">🎙️ Push-to-Talk (Speak)</button>
            <button type="button" class="hidden" id="liveDisconnectBtn">End Call</button>
          </div>
          <div class="btns hidden" id="lite4gFallbackRow" style="margin-top:8px;">
            <input type="text" id="lite4gTextInput" placeholder="Optional quick reply if mic STT is blocked..." style="margin:0;flex:1;" />
            <button type="button" class="copy-btn" id="lite4gSendTextBtn">Send</button>
          </div>
          <div class="meter-wrap"><div class="meter-fill" id="micMeter"></div></div>
          <div class="meta" id="drillTimerLine">Ready. Pick Rapid-Fire Deck (0 ms on 4G) or enable Browser-Only Live AI Coach above.</div>
          <audio id="userPlayback" controls class="hidden"></audio>
        </div>

        <div class="coach-box hidden" id="aiFeedbackBox"></div>

        <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
          <div class="meta">Log Confidence (updates streak &amp; avg start delay):</div>
          <div class="parts" style="margin-top:6px;">
            <button type="button" class="part-btn" onclick="logPracticeScore(1)">1 (Froze)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(2)">2 (Hesitated)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(3)">3 (Started OK)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(4)">4 (Smooth)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(5)">5 (Natural)</button>
            <button type="button" class="batch-btn" id="copySpeakingTrackBtn">📋 Copy [TRACK] Log</button>
          </div>
        </div>
      </div>

      <div class="section-title">Daily Gemini Audio Overviews (Zero-Quota Listening)</div>
      <div id="audioTracksRoot"></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo">0 URLs selected</div>
    <div class="btns">
      <button onclick="clearMix()">Clear</button>
      <button class="copy-btn" id="copyMixBtn" onclick="copyMix()">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById("kb-data").textContent);
    const MAX_URLS = DATA.max_urls || 20;
    const ROOT_PREFIX = /\/_ai_bundles(\/|$)/.test(location.pathname) ? "../" : "";
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const RESUME_LINE = "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (L1), and final solved turns from my previous session. Skip basics I already crush, watch for my habitual blind spots, and get ready for my next question + thought process.";
    const SMART_BUNDLE_LINE = "Read every URL above via URL context (L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Answer precisely with exact FILE & Q-MAP citations for my question:";
    const REF_BUNDLE_LINE = "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations for my question:";
    const TOPIC_INDEX_LINE = "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context and output ONE text code block containing ONLY the 1 to 14 most relevant Part URLs for my question, followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";
    const SIDX_LINE = "Do NOT browse nested links or answer the main question yet. Read ONLY the Mini Search Catalog URL above via URL context and output ONE copy-ready text code block containing ONLY the 1 to 14 most relevant full content URLs from [URL_TABLE] / [TOPIC_MASTERY] / [KB_PATTERNS] / [SUBJECT_CATALOGS], followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";

    const memStore = {};
    let lsBlocked = false;
    function safeGet(k, defVal = "") {
      try {
        const v = localStorage.getItem(k);
        return v !== null ? v : (k in memStore ? memStore[k] : defVal);
      } catch (e) { lsBlocked = true; return k in memStore ? memStore[k] : defVal; }
    }
    function safeSet(k, v) {
      memStore[k] = v;
      try { localStorage.setItem(k, v); lsBlocked = false; return true; }
      catch (e) { lsBlocked = true; return false; }
    }
    function safeDel(k) {
      delete memStore[k];
      try { localStorage.removeItem(k); } catch (e) {}
    }

    function resolveAssetUrl(relPath) {
      const s = String(relPath || "").trim();
      if (!s) return "";
      if (/^(?:https?:)?\/\//i.test(s) || s.startsWith("/") || s.startsWith("../")) return s;
      return ROOT_PREFIX + s.replace(/^\.\//, "");
    }

    function safeHref(u) {
      const s = String(u || "").trim();
      if (/^https?:\/\//i.test(s)) return s;
      return "#";
    }

    let activeExam = (DATA.exams && DATA.exams[0]) || "sbi-po";
    let activeSubject = "all";
    let activeQuery = "";
    let activeSemQuery = "";
    let activeDocQuery = "";
    let activeSearchSubj = "all-study";
    let activeSearchTopicKey = "";
    const selectedPacks = new Set();
    const selectedExtraUrls = new Set();

    const shardCache = {};
    const shardInFlight = {};
    const CACHE_NAME = "ai-kb-v6-" + (DATA.build_id || DATA.built);
    let cachePruned = false;
    let catalogObj = null;
    let fdeRouterObj = null;
    let muveraTables = null;
    let searchSeq = 0;
    let lastDeepQueryStr = "";
    let lastDeepQueryVecs = null;
    let lastDeepPhotoVecs = null;
    let lastSmartBundlePayload = null;

    const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
    const BROWSER_KEY_STORE = "ai_kb_browser_gemini_key";
    const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
    const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
    const COACH_MODE_STORE = "ai_kb_coach_mode_v2";
    const G4_RATE_STORE = "ai_kb_g4_sample_rate";
    const PHONIC_TOKEN_STORE = "ai_kb_phonic_session_token";
    const PHONIC_MINTER_STORE = "ai_kb_phonic_minter_url";

    let scenarioIdx = 0;
    let mediaRec = null;
    let recChunks = [];
    let lastAudioBlob = null;
    let lastAudioMime = "audio/webm";
    let lastPlaybackUrl = null;
    let lastClipScenario = null;
    let audioCtx = null;
    let meterRaf = null;
    let speechStartMs = 0;
    let firstVoiceMs = null;
    let lastStartDelaySec = null;
    let lastDurationSec = 0;
    let blitzActive = false;
    let blitzCount = 0;
    let blitzNotes = [];
    let lite4gActive = false;
    let lite4gHistory = [];
    let speechRec = null;
    let lite4gTurnRec = null;
    let liveWs = null;
    let liveEngine = "";
    let liveStreamCtx = null;
    let liveStreamProc = null;
    let liveStreamSrc = null;
    let liveStreamGain = null;
    let liveMicStream = null;
    let livePttMuted = true;
    let playCtx = null;
    let nextPlayTime = 0;
    let activePlayNodes = [];

    document.getElementById("subInfo").textContent =
      `${DATA.repo} • ${(DATA.topics || []).length} study topic(s) • ${DATA.packs.length} pack(s) (<=30KB) • Prelims ${DATA.journey.prelims_days}d • Built ${DATA.built}`;

    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function flashBtn(btn, label) {
      if (!btn) return;
      const prev = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = prev;
      btn.classList.add("copied");
      btn.textContent = label;
      setTimeout(() => { btn.classList.remove("copied"); btn.textContent = btn.dataset.origLabel; }, 1500);
    }

    async function copyText(txt, btn) {
      try { await navigator.clipboard.writeText(txt); }
      catch {
        const ta = document.createElement("textarea");
        ta.value = txt; document.body.appendChild(ta); ta.select();
        document.execCommand("copy"); ta.remove();
      }
      flashBtn(btn, "Copied ✓");
    }

    function pruneOldCaches() {
      if (cachePruned || !("caches" in window)) return;
      cachePruned = true;
      try {
        caches.keys().then(keys => {
          keys.forEach(k => { if (k.startsWith("ai-kb-") && k !== CACHE_NAME) caches.delete(k).catch(() => {}); });
        }).catch(() => {});
      } catch (e) {}
    }

    async function fetchJsonCached(relPath) {
      if (!relPath) return null;
      if (shardCache[relPath]) return shardCache[relPath];
      if (shardInFlight[relPath]) return shardInFlight[relPath];

      pruneOldCaches();
      const verUrl = `${resolveAssetUrl(relPath)}?v=${encodeURIComponent(DATA.build_id || DATA.built)}`;

      shardInFlight[relPath] = (async () => {
        let cache = null;
        if ("caches" in window) {
          try {
            cache = await caches.open(CACHE_NAME);
            const hit = await cache.match(verUrl);
            if (hit) {
              const j = await hit.json();
              shardCache[relPath] = j;
              return j;
            }
          } catch (e) { cache = null; }
        }
        try {
          const resp = await fetch(verUrl);
          if (!resp.ok) return null;
          if (cache) { try { cache.put(verUrl, resp.clone()).catch(() => {}); } catch (e) {} }
          const j = await resp.json();
          shardCache[relPath] = j;
          return j;
        } catch (e) { return null; }
        finally { delete shardInFlight[relPath]; }
      })();

      return shardInFlight[relPath];
    }

    async function ensureSearchBootstrap() {
      if (!catalogObj) catalogObj = await fetchJsonCached("_ai_bundles/idx/catalog.json");
      if (!fdeRouterObj && catalogObj?.fde_router) fdeRouterObj = await fetchJsonCached(catalogObj.fde_router);
    }

    function speakLocal(text, onEnd, cancelPrev = true) {
      let done = false;
      let guard = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (guard) clearTimeout(guard);
        if (onEnd) onEnd();
      };
      const clean = String(text || "").trim();
      if (!clean || !("speechSynthesis" in window)) { finish(); return; }

      const words = clean.split(/\s+/).length;
      const maxWaitMs = Math.min(25000, Math.max(5500, words * 700 + 3000));
      guard = setTimeout(finish, maxWaitMs);

      const triggerSpeak = () => {
        if (done) return;
        try {
          const u = new SpeechSynthesisUtterance(clean);
          const voices = window.speechSynthesis.getVoices() || [];
          const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
          if (enIn) u.voice = enIn;
          u.lang = enIn ? enIn.lang : "en-IN";
          u.rate = 1.06;
          u.onstart = () => {
            if (guard) clearTimeout(guard);
            guard = setTimeout(finish, maxWaitMs);
          };
          u.onend = finish;
          u.onerror = finish;
          window.speechSynthesis.speak(u);
        } catch (e) { finish(); }
      };

      try {
        if (cancelPrev && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
          window.speechSynthesis.cancel();
          setTimeout(triggerSpeak, 65);
        } else {
          triggerSpeak();
        }
      } catch (e) { finish(); }
    }

    function switchMode(mode) {
      document.querySelectorAll(".mode-btn").forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
      ["packs", "search", "semantic", "journey", "audio"].forEach(m => {
        document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
      });
      if (mode === "search") openSearchTab();
      if (mode === "audio") initAudioAndSpeakingUI();
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.onclick = () => switchMode(btn.dataset.mode);
    });

    async function openSearchTab() {
      const st = document.getElementById("searchStatusLine");
      st.textContent = "Loading search catalog...";
      await ensureSearchBootstrap();
      if (activeSearchTopicKey) {
        const tc = (catalogObj?.topics || []).find(t => t.topic_key === activeSearchTopicKey);
        if (tc) {
          const shards = tc.shards || [{ idx: tc.idx_path, vecs: tc.vecs_path }];
          await Promise.all(shards.map(sh => fetchJsonCached(sh.idx)));
          shards.forEach(sh => { if (sh.vecs) fetchJsonCached(sh.vecs); });
        }
      }
      renderSearchSubjTabs();
      renderSearchTopicTabs();
      runHybridSearch(false);
    }

    function renderQuick() {
      const root = document.getElementById("quickBar");
      root.innerHTML = "";
      const items = [
        { label: "🔍 Copy Mini Search Catalog", cls: "chip ok", fn: b => copyText(DATA.quick.sidx_root + "\n\n" + SIDX_LINE, b) },
        { label: "⚡ Copy Core + Recent", cls: "chip", fn: b => copyText(DATA.quick.core_plus_recent.join("\n") + "\n\n" + PROMPT_LINE, b) },
        { label: "🧠 Copy Semantic Map", cls: "chip", fn: b => copyText(DATA.quick.llms_semantic + "\n\n" + PROMPT_LINE, b) },
        { label: "📚 Copy Master llms.txt", cls: "chip", fn: b => copyText(DATA.quick.llms + "\n\n" + PROMPT_LINE, b) },
        { label: "🎯 Copy Mentor Pack", cls: "chip", fn: b => copyText(DATA.quick.llms_mentor + "\n\n" + PROMPT_LINE, b) }
      ];
      items.forEach(it => {
        const btn = document.createElement("button");
        btn.className = it.cls; btn.textContent = it.label;
        btn.onclick = () => it.fn(btn);
        root.appendChild(btn);
      });
    }

    function renderExamTabs() {
      const box = document.getElementById("examTabs");
      const exams = DATA.exams || [];
      if (exams.length <= 1) { box.classList.add("hidden"); return; }
      box.classList.remove("hidden");
      box.innerHTML = "";
      exams.forEach(ex => {
        const b = document.createElement("button");
        b.className = "chip" + (activeExam === ex ? " active" : "");
        b.textContent = "Exam: " + ex.toUpperCase();
        b.onclick = () => {
          activeExam = ex;
          renderExamTabs();
          renderList();
          if (catalogObj) { renderSearchTopicTabs(); runHybridSearch(false); }
        };
        box.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const allBtn = document.createElement("button");
      allBtn.className = "chip" + (activeSubject === "all" ? " active" : "");
      allBtn.textContent = "All";
      allBtn.onclick = () => { activeSubject = "all"; renderTabs(); renderList(); };
      tabs.appendChild(allBtn);

      DATA.subjects.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function buildTopicCard(tc) {
      const card = document.createElement("div");
      card.className = "card";
      const sessList = (DATA.packs || []).filter(p => p.topic_key === tc.topic_key && p.kind === "subtopic");
      const l1l2 = [...(tc.l1_url ? [tc.l1_url] : []), ...(tc.l2_urls || [])].slice(0, 6);

      const row = document.createElement("div");
      row.className = "row";
      const left = document.createElement("div");
      left.innerHTML = `
        <div class="title">${esc(tc.title)}</div>
        <div class="meta">
          <span class="badge">${esc(tc.subject_label)}</span>
          ${tc.sessions_count} session(s) • ${tc.parts_count} raw part(s) • ~${tc.est_tokens_k}K tokens
        </div>`;

      const btns = document.createElement("div");
      btns.className = "btns";
      if (tc.resume_urls && tc.resume_urls.length) {
        const rb = document.createElement("button");
        rb.className = "good-btn";
        rb.textContent = `🚀 Resume (${tc.resume_urls.length})`;
        rb.onclick = () => copyText(tc.resume_urls.join("\n") + "\n\n" + RESUME_LINE, rb);
        btns.appendChild(rb);
      }
      if (l1l2.length) {
        const lb = document.createElement("button");
        lb.className = "copy-btn";
        lb.textContent = `📚 L1+L2 (${l1l2.length})`;
        lb.onclick = () => copyText(l1l2.join("\n") + "\n\n" + PROMPT_LINE, lb);
        btns.appendChild(lb);
      }
      const sb = document.createElement("button");
      sb.className = "idx-btn copy-btn";
      sb.textContent = "🔎 Search";
      sb.onclick = () => {
        activeSearchSubj = tc.subject;
        activeSearchTopicKey = tc.topic_key;
        switchMode("search");
      };
      btns.appendChild(sb);

      row.appendChild(left);
      row.appendChild(btns);
      card.appendChild(row);

      if (sessList.length || (tc.raw_index_urls && tc.raw_index_urls.length)) {
        const det = document.createElement("details");
        const sum = document.createElement("summary");
        sum.textContent = `Sessions (${sessList.length}) & Topic Raw Index ▾`;
        det.appendChild(sum);

        if (tc.raw_index_urls && tc.raw_index_urls.length) {
          const idxDiv = document.createElement("div");
          idxDiv.className = "parts";
          const b = document.createElement("button");
          b.className = "batch-btn";
          b.textContent = `Copy Topic Raw Index (${tc.raw_index_urls.length} URL)`;
          b.onclick = () => copyText(tc.raw_index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, b);
          idxDiv.appendChild(b);
          det.appendChild(idxDiv);
        }

        sessList.forEach((sp, i) => {
          const sRow = document.createElement("div");
          sRow.className = "row";
          sRow.style.marginTop = "8px";
          sRow.style.paddingTop = "6px";
          sRow.style.borderTop = "1px solid var(--border)";
          sRow.innerHTML = `<div><div class="meta"><b>S${i + 1}:</b> ${esc(sp.title)} (${sp.urls.length} parts, ${sp.kb.toFixed(0)} KB)</div></div>`;
          const sBtns = document.createElement("div");
          sBtns.className = "btns";
          if (sp.urls.length > MAX_URLS && sp.index_urls?.length) {
            const bi = document.createElement("button");
            bi.className = "batch-btn"; bi.textContent = "Index";
            bi.onclick = () => copyText(sp.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, bi);
            sBtns.appendChild(bi);
          } else {
            const bc = document.createElement("button");
            bc.className = "batch-btn"; bc.textContent = `Copy (${sp.urls.length})`;
            bc.onclick = () => copyText(sp.urls.join("\n") + "\n\n" + PROMPT_LINE, bc);
            sBtns.appendChild(bc);
          }
          const bTail = document.createElement("button");
          bTail.className = "part-btn"; bTail.textContent = "Tail";
          bTail.onclick = () => copyText(sp.urls.slice(-2).join("\n") + "\n\n" + PROMPT_LINE, bTail);
          sBtns.appendChild(bTail);
          sRow.appendChild(sBtns);
          det.appendChild(sRow);
        });
        card.appendChild(det);
      }
      return card;
    }

    function buildCard(pack) {
      const card = document.createElement("div");
      const overLimit = pack.urls.length > MAX_URLS;
      const hasIndex = pack.index_urls && pack.index_urls.length > 0;
      const isSel = selectedPacks.has(pack.name);
      card.className = "card" + (isSel ? " selected" : "");

      const row = document.createElement("div");
      row.className = "row";
      const left = document.createElement("div");
      const title = document.createElement("div");
      title.className = "title";
      title.textContent = pack.title;

      const meta = document.createElement("div");
      meta.className = "meta";
      const badge = `<span class="badge">${esc(pack.subject_label)}</span>`;
      const idxBadge = (overLimit && hasIndex) ? `<span class="badge idx">Index: ${pack.index_urls.length} URL</span>` : "";
      const fTitles = pack.file_titles || [];
      const topicPreview = fTitles.length
        ? `<br><b>Topics:</b> ${esc(fTitles.slice(0, 5).join(", "))}${fTitles.length > 5 ? ` (+${fTitles.length - 5} more)` : ""}`
        : "";
      meta.innerHTML = `${badge}${idxBadge}${pack.urls.length} URL(s) • ${pack.kb.toFixed(1)} KB • ${pack.files.length} file(s)${topicPreview}`;
      left.appendChild(title);
      left.appendChild(meta);

      const btns = document.createElement("div");
      btns.className = "btns";
      if (pack.resume_urls && pack.resume_urls.length > 0) {
        const resBtn = document.createElement("button");
        resBtn.className = "good-btn";
        resBtn.textContent = `🚀 Resume (${pack.resume_urls.length})`;
        resBtn.onclick = () => copyText(pack.resume_urls.join("\n") + "\n\n" + RESUME_LINE, resBtn);
        btns.appendChild(resBtn);
      }
      if (overLimit && hasIndex) {
        const idxBtn = document.createElement("button");
        idxBtn.className = "copy-btn idx-btn"; idxBtn.textContent = "Copy Index";
        idxBtn.onclick = () => copyText(pack.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, idxBtn);
        btns.appendChild(idxBtn);
      } else {
        const copyBtn = document.createElement("button");
        copyBtn.className = "copy-btn"; copyBtn.textContent = "Copy";
        copyBtn.onclick = () => copyText(pack.urls.join("\n") + "\n\n" + PROMPT_LINE, copyBtn);
        btns.appendChild(copyBtn);
      }
      if (pack.related && pack.related.length > 0) {
        const linkBtn = document.createElement("button");
        linkBtn.textContent = "+Links";
        linkBtn.onclick = () => {
          const combined = Array.from(new Set([...pack.urls.slice(0, 15), ...pack.related.map(r => r.url)])).slice(0, MAX_URLS);
          copyText(combined.join("\n") + "\n\n" + PROMPT_LINE, linkBtn);
        };
        btns.appendChild(linkBtn);
      }
      const selBtn = document.createElement("button");
      selBtn.className = "sel-btn" + (isSel ? " on" : "");
      selBtn.textContent = isSel ? "✓ Added" : "+";
      selBtn.onclick = () => {
        if (selectedPacks.has(pack.name)) selectedPacks.delete(pack.name);
        else selectedPacks.add(pack.name);
        renderList(); updateMixBar();
      };
      btns.appendChild(selBtn);

      row.appendChild(left);
      row.appendChild(btns);
      card.appendChild(row);

      if (pack.urls.length > 1 || fTitles.length > 0 || (pack.related && pack.related.length)) {
        const det = document.createElement("details");
        if (overLimit) det.open = true;
        const sum = document.createElement("summary");
        sum.textContent = overLimit
          ? `Parts (${pack.urls.length} URLs — use Copy Index or 20-URL batch)`
          : `Files/Topics (${fTitles.length || pack.files.length}) • ${pack.urls.length} URL(s)`;
        det.appendChild(sum);
        if (fTitles.length) {
          const fList = document.createElement("div");
          fList.className = "meta";
          fList.innerHTML = `<b>Included:</b> ${esc(fTitles.join(" · "))}`;
          det.appendChild(fList);
        }
        if (overLimit) {
          const batchWrap = document.createElement("div");
          batchWrap.className = "parts";
          for (let start = 0; start < pack.urls.length; start += MAX_URLS) {
            const slice = pack.urls.slice(start, start + MAX_URLS);
            const b = document.createElement("button");
            b.className = "batch-btn"; b.textContent = `Batch P${start + 1}–P${start + slice.length}`;
            b.onclick = () => copyText(slice.join("\n") + "\n\n" + PROMPT_LINE, b);
            batchWrap.appendChild(b);
          }
          det.appendChild(batchWrap);
        }
        if (pack.urls.length > 1) {
          const partsDiv = document.createElement("div");
          partsDiv.className = "parts";
          pack.urls.forEach((u, i) => {
            const pb = document.createElement("button");
            pb.className = "part-btn"; pb.textContent = `P${i + 1}`;
            pb.onclick = () => copyText(u + "\n\n" + PROMPT_LINE, pb);
            partsDiv.appendChild(pb);
          });
          det.appendChild(partsDiv);
        }
        if (pack.related && pack.related.length) {
          const ul = document.createElement("ul");
          ul.className = "rel-list";
          pack.related.forEach(r => {
            const li = document.createElement("li");
            li.innerHTML = `🔗 [${esc(r.subject)}] <a href="${esc(safeHref(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a> (sim ${r.score.toFixed(2)})`;
            ul.appendChild(li);
          });
          det.appendChild(ul);
        }
        card.appendChild(det);
      }
      return card;
    }

    function renderList() {
      const root = document.getElementById("listRoot");
      root.innerHTML = "";
      const q = activeQuery.trim().toLowerCase();

      const topics = (DATA.topics || []).filter(tc => {
        if (tc.exam && tc.exam !== activeExam) return false;
        if (activeSubject !== "all" && tc.subject !== activeSubject) return false;
        if (!q) return true;
        return tc.title.toLowerCase().includes(q) || tc.subject_label.toLowerCase().includes(q);
      });
      if (topics.length) {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `Study Topics (${topics.length} · 2-Level Continuity)`;
        root.appendChild(h);
        topics.forEach(tc => root.appendChild(buildTopicCard(tc)));
      }

      const topicOwnedKeys = new Set((DATA.topics || []).map(t => t.topic_key));
      const filtered = DATA.packs.filter(p => {
        if (p.exam && p.exam !== activeExam && p.subject !== "distilled" && p.subject !== "miscellaneous") return false;
        if (p.kind === "subtopic" && p.topic_key && topicOwnedKeys.has(p.topic_key) && !q) return false;
        if (activeSubject !== "all" && p.subject !== activeSubject && p.source_subject !== activeSubject) return false;
        if (!q) return true;
        return p.title.toLowerCase().includes(q) || p.subject_label.toLowerCase().includes(q) ||
          (p.file_titles || []).some(t => t.toLowerCase().includes(q)) ||
          p.files.some(f => f.toLowerCase().includes(q));
      });

      const sections = [
        ["topic_rollup", "L1 Mastery & L2 Digests (Mixable Topic Packs)"],
        ["distilled", "Distilled Digests & KB Examiner Patterns"],
        ["subject", "Subject Bundles (Compact & Short Chats)"],
        ["subtopic", "Compendium Chapters & Standalone Packs"],
        ["custom", "Custom Combos (packs.json)"]
      ];
      sections.forEach(([kind, heading]) => {
        const items = filtered.filter(p => p.kind === kind);
        if (!items.length) return;
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${heading} (${items.length})`;
        root.appendChild(h);
        items.forEach(p => root.appendChild(buildCard(p)));
      });

      if (!topics.length && !filtered.length) {
        root.innerHTML = `<div class="card"><div class="meta">No matching topics or packs found.</div></div>`;
      }
    }

    const SYNONYMS = {
      "rbi": ["reserve", "bank", "monetary", "mpc"],
      "di": ["data", "interpretation", "chart", "table", "graph"],
      "si": ["simple", "interest"],
      "ci": ["compound", "interest"],
      "tsd": ["time", "speed", "distance", "train", "boat"],
      "nbfc": ["non", "banking", "co-lending", "finance"],
      "rc": ["reading", "comprehension", "passage"],
      "ga": ["general", "awareness", "banking", "current"],
      "ge": ["group", "exercise", "discussion"],
      "pct": ["percentage", "percent"],
      "percent": ["percentage", "pct"],
      "p&l": ["profit", "loss", "discount", "markup"]
    };

    const JS_STOPWORDS = new Set([
      "the", "and", "for", "with", "that", "this", "from", "have", "what", "when",
      "where", "which", "your", "will", "into", "about", "there", "these", "those",
      "their", "then", "than", "some", "such", "also", "only", "more", "most",
      "very", "just", "like", "been", "were", "they", "them", "here", "each",
      "file", "part", "chat", "model", "user", "using", "following", "among",
      "none", "both", "neither", "either", "page", "http", "https", "raw",
      "github", "githubusercontent", "com", "main", "bundles", "packs", "chats",
      "distilled", "updated", "created", "summary", "takeaways", "other",
      "system", "instructions", "attachment", "prompt", "untitled"
    ]);
    const JS_SHORT_WHITELIST = new Set([
      "di", "ga", "gk", "si", "ci", "rc", "po", "ai", "kb", "ge",
      "pj", "cr", "lr", "qa", "va", "gd", "pi", "cp", "sp", "mp",
      "ap", "gp", "hp", "it", "hr", "fx", "x", "y", "z"
    ]);

    function stemToken(t) {
      if (t.length < 4 || !/^[a-z]+$/.test(t)) return t;
      if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
      if (t.length > 5 && t.endsWith("sses")) return t.slice(0, -2);
      if (t.length > 4 && /(ches|shes|xes|zes)$/.test(t)) return t.slice(0, -2);
      if (t.length > 5 && t.endsWith("ing")) return t.slice(0, -3);
      if (t.length > 4 && t.endsWith("ed")) return t.slice(0, -2);
      if (t.length > 3 && t.endsWith("s") && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
      return t;
    }

    function splitLexWords(str, keepAll = false) {
      const matches = String(str || "").toLowerCase().match(/[a-z0-9][a-z0-9_.\-%]*/g) || [];
      const out = [];
      for (const raw of matches) {
        const t = raw.replace(/^[._-]+|[._-]+$/g, "");
        if (!t) continue;
        const cands = [t];
        if (t.includes("-") || t.includes("_")) {
          for (const sub of t.split(/[-_]+/)) {
            const s = sub.replace(/^\.+|\.+$/g, "");
            if (s && s !== t) cands.push(s);
          }
        }
        for (const cand of cands) {
          if (/^\d$/.test(cand)) continue;
          if (!keepAll && cand.length < 3 && !/^\d+$/.test(cand) && !JS_SHORT_WHITELIST.has(cand)) continue;
          if (JS_STOPWORDS.has(cand)) continue;
          const trim = cand.slice(0, 32);
          out.push(trim);
          const st = stemToken(trim);
          if (st !== trim && st.length >= 3 && !JS_STOPWORDS.has(st)) out.push(st);
        }
      }
      return out;
    }

    function tokenizeQuery(q) {
      const raw = splitLexWords(q, false);
      const out = [];
      for (const t of raw) {
        out.push(t);
        if (SYNONYMS[t]) {
          for (const s of SYNONYMS[t]) {
            out.push(s);
            const st = stemToken(s);
            if (st !== s) out.push(st);
          }
        }
      }
      return Array.from(new Set(out));
    }

    const _edDp = new Int32Array(128);
    function editDistLE(a, b, maxD) {
      if (Math.abs(a.length - b.length) > maxD) return false;
      if (b.length >= 127) return false;
      for (let j = 0; j <= b.length; j++) _edDp[j] = j;
      for (let i = 1; i <= a.length; i++) {
        let prev = i - 1;
        _edDp[0] = i;
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
          const tmp = _edDp[j];
          _edDp[j] = a.charCodeAt(i - 1) === b.charCodeAt(j - 1)
            ? prev
            : 1 + Math.min(prev, _edDp[j], _edDp[j - 1]);
          prev = tmp;
          if (_edDp[j] < rowMin) rowMin = _edDp[j];
        }
        if (rowMin > maxD) return false;
      }
      return _edDp[b.length] <= maxD;
    }

    function countWordTF(words) {
      const map = new Map();
      for (const w of words) map.set(w, (map.get(w) || 0) + 1);
      return map;
    }

    function prepItemBm25(it) {
      if (it._bm) return it._bm;
      const titleStr = `${it.title || ""} ${(it.subtypes || []).join(" ")} ${(it.hooks || []).join(" ")}`.toLowerCase();
      const qArr = it.questions || [];
      const qStr = qArr.join(" | ").toLowerCase();
      const metaStr = `${(it.shifts || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.keywords || []).join(" ")} ${(it.sections || []).join(" ")}`.toLowerCase();
      const bodyStr = `${(it.numbers || []).join(" ")} ${it.body_vocab || ""} ${it.summary || ""}`.toLowerCase();

      const tWords = splitLexWords(titleStr, true);
      const qWords = splitLexWords(qStr, true);
      const mWords = splitLexWords(metaStr, true);
      const bWords = splitLexWords(bodyStr, true);

      const titleTF = countWordTF(tWords);
      const qTF = countWordTF(qWords);
      const metaTF = countWordTF(mWords);
      const bodySet = new Set(bWords);
      const hiWordList = Array.from(new Set([...titleTF.keys(), ...qTF.keys(), ...metaTF.keys()])).filter(w => w.length >= 4);
      const allWordArr = Array.from(new Set([...hiWordList, ...bodySet])).filter(w => w.length >= 4);
      const qPrepped = qArr.map(q => ({ raw: q, set: new Set(splitLexWords(q, true)) }));

      it._bm = {
        titleStr, qStr, titleTF, qTF, metaTF, bodySet,
        titleLen: Math.max(1, tWords.length),
        qLen: Math.max(1, qWords.length),
        metaLen: Math.max(1, mWords.length),
        hiWordList, allWordArr, qPrepped
      };
      return it._bm;
    }

    function bm25fScore(item, tokens, rawQ, idfMap, avgLens) {
      if (!tokens.length) {
        return { score: item.kind === "topic_rollup" ? 12 : (item.kind === "core" ? 10 : 1), hits: [] };
      }
      const bm = prepItemBm25(item);
      const k1 = 1.5, b = 0.5;
      let sc = 0;
      const hits = [];

      if (rawQ.length >= 4 && bm.titleStr.includes(rawQ)) { sc += 28; hits.push("Title/Hook Phrase"); }
      if (rawQ.length >= 4 && bm.qStr.includes(rawQ)) { sc += 22; hits.push("Exact Question Phrase"); }

      const nTitle = 1 - b + b * (bm.titleLen / (avgLens.title || 8));
      const nQ = 1 - b + b * (bm.qLen / (avgLens.q || 20));
      const nMeta = 1 - b + b * (bm.metaLen / (avgLens.meta || 18));

      for (const t of tokens) {
        const idf = idfMap[t] || 1.2;
        const tfT = (bm.titleTF.get(t) || 0) / nTitle;
        const tfQ = (bm.qTF.get(t) || 0) / nQ;
        const tfM = (bm.metaTF.get(t) || 0) / nMeta;
        const tfB = bm.bodySet.has(t) ? 1.0 : 0.0;

        const wTf = 3.2 * tfT + 2.6 * tfQ + 2.0 * tfM + 1.2 * tfB;
        if (wTf > 0) {
          sc += idf * ((wTf * (k1 + 1)) / (wTf + k1));
          if (tfQ > 0 && hits.length < 3) {
            const qm = bm.qPrepped.find(q => q.set.has(t));
            if (qm) hits.push(`Q: "${qm.raw.slice(0, 42)}..."`);
          } else if (tfB > 0 && !hits.length) {
            hits.push(`Body: ${t}`);
          }
          continue;
        }

        if (t.length >= 5) {
          if (bm.allWordArr.some(w => w.startsWith(t) || (t.length >= 6 && w.includes(t)))) {
            sc += 1.4 * idf;
          } else {
            const maxD = t.length >= 7 ? 2 : 1;
            const c0 = t.charCodeAt(0), c1 = t.charCodeAt(1);
            if (bm.hiWordList.some(w => Math.abs(w.length - t.length) <= maxD && (w.charCodeAt(0) === c0 || w.charCodeAt(1) === c1) && editDistLE(t, w, maxD))) {
              sc += 0.9 * idf;
            }
          }
        }
      }

      if (sc > 0 && item.kind === "topic_rollup") sc += 1.8;
      return { score: sc, hits };
    }

    function getMuveraTables() {
      if (muveraTables) return muveraTables;
      const cfg = fdeRouterObj || {};
      const dim = cfg.mrl_dim || 256, reps = cfg.reps || 16, ksim = cfg.ksim || 6, proj = cfg.proj || 4;
      let state = (cfg.seed || 0x9E3779B9) >>> 0;
      function nextU32() {
        state = (state ^ ((state << 13) >>> 0)) >>> 0;
        state = (state ^ (state >>> 17)) >>> 0;
        state = (state ^ ((state << 5) >>> 0)) >>> 0;
        return state >>> 0;
      }
      const hMats = [], sVecs = [], pMaps = [];
      for (let r = 0; r < reps; r++) {
        const hr = [];
        for (let k = 0; k < ksim; k++) {
          const row = new Float32Array(dim);
          for (let j = 0; j < dim; j++) row[j] = (nextU32() & 1) ? 1.0 : -1.0;
          hr.push(row);
        }
        hMats.push(hr);
        const sv = new Float32Array(dim);
        for (let j = 0; j < dim; j++) sv[j] = (nextU32() & 1) ? 1.0 : -1.0;
        sVecs.push(sv);
        const pm = new Uint8Array(dim);
        for (let j = 0; j < dim; j++) pm[j] = nextU32() % proj;
        pMaps.push(pm);
      }
      muveraTables = { dim, reps, ksim, proj, nBuckets: 1 << ksim, fdeDim: reps * (1 << ksim) * proj, hMats, sVecs, pMaps };
      return muveraTables;
    }

    function decodeInt8B64(b64, scale) {
      const bin = atob(b64);
      const out = new Float32Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        let v = bin.charCodeAt(i);
        if (v > 127) v -= 256;
        out[i] = v * scale;
      }
      return out;
    }

    function getDecodedShardVecs(vecData) {
      if (!vecData || !vecData.vecs) return null;
      if (!vecData._decoded) {
        vecData._decoded = vecData.vecs.map(v => ({ f: v.f, d: decodeInt8B64(v.b, v.s) }));
      }
      return vecData._decoded;
    }

    function dotFloat(a, b) {
      const n = Math.min(a.length, b.length);
      let s = 0;
      for (let i = 0; i < n; i++) s += a[i] * b[i];
      return Number.isFinite(s) ? s : 0;
    }

    function sliceAndNormalize256(vals) {
      if (!Array.isArray(vals) || vals.length < 256) return null;
      const out = new Float32Array(256);
      let nrm = 0;
      for (let i = 0; i < 256; i++) {
        const v = Number(vals[i]);
        if (!Number.isFinite(v)) return null;
        out[i] = v;
        nrm += v * v;
      }
      nrm = Math.sqrt(nrm);
      if (!Number.isFinite(nrm) || nrm <= 1e-12) return null;
      for (let i = 0; i < 256; i++) out[i] /= nrm;
      return out;
    }

    function ballCarving(vecs, cosThresh = 0.85) {
      const kept = [];
      for (const v of vecs) {
        if (!kept.some(k => dotFloat(k, v) >= cosThresh)) kept.push(v);
      }
      return kept;
    }

    function buildQueryMuveraFDE(queryVecs256) {
      const mt = getMuveraTables();
      const fde = new Float32Array(mt.fdeDim);
      const invQ = 1.0 / Math.max(1, queryVecs256.length);
      for (let r = 0; r < mt.reps; r++) {
        const hr = mt.hMats[r], sr = mt.sVecs[r], pr = mt.pMaps[r];
        const base = r * mt.nBuckets * mt.proj;
        for (const q of queryVecs256) {
          let b = 0;
          for (let k = 0; k < mt.ksim; k++) {
            if (dotFloat(hr[k], q) >= 0) b |= (1 << k);
          }
          const bOff = base + b * mt.proj;
          for (let j = 0; j < mt.dim; j++) {
            fde[bOff + pr[j]] += sr[j] * q[j] * invQ;
          }
        }
      }
      return fde;
    }

    function decomposeQueryClauses(qText) {
      const clauses = [qText];
      const parts = qText.split(/[,;+]|(?:\s+(?:where|and|vs|with|but)\s+)/i).map(s => s.trim()).filter(s => s.length >= 4);
      parts.slice(0, 3).forEach(p => { if (!clauses.includes(p)) clauses.push(p); });
      if (/trap|mistake|fail|wrong|slow|habit|x=100|assum/i.test(qText) && clauses.length < 5) {
        clauses.push("thought process habit trap mistake correction: " + qText);
      }
      return clauses.slice(0, 5);
    }

    async function embedQueryFanOut(qText, photoObj) {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key) return null;
      const models = ["gemini-embedding-2", "gemini-embedding-2-preview", "gemini-embedding-001"];

      if (photoObj) {
        let lastErr = "No embedding returned";
        for (const model of models) {
          try {
            const resp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(key)}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  model: `models/${model}`,
                  content: {
                    parts: [
                      { text: `task: search result | query: ${qText || "Find matching SBI PO problem, formula, shortcut, or solution"}` },
                      { inlineData: { mimeType: photoObj.mime, data: photoObj.b64 } }
                    ]
                  },
                  outputDimensionality: 256
                })
              }
            );
            const data = await resp.json();
            if (!resp.ok) { lastErr = data?.error?.message || `HTTP ${resp.status}`; continue; }
            const vec = sliceAndNormalize256(data.embedding?.values);
            if (vec) return [vec];
          } catch (e) { lastErr = e.message; }
        }
        throw new Error(lastErr);
      }

      const clauses = decomposeQueryClauses(qText);
      let lastErr = "No embeddings returned";
      for (const model of models) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${encodeURIComponent(key)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                requests: clauses.map(c => ({
                  model: `models/${model}`,
                  content: { parts: [{ text: `task: search result | query: ${c}` }] },
                  outputDimensionality: 256
                }))
              })
            }
          );
          const data = await resp.json();
          if (!resp.ok) { lastErr = data?.error?.message || `HTTP ${resp.status}`; continue; }
          const rawVecs = (data.embeddings || []).map(e => sliceAndNormalize256(e.values)).filter(Boolean);
          if (rawVecs.length) return ballCarving(rawVecs, 0.85);
        } catch (e) { lastErr = e.message; }
      }
      throw new Error(lastErr);
    }

    function renderSearchSubjTabs() {
      const box = document.getElementById("docSearchSubjTabs");
      box.innerHTML = "";
      const opts = [["all-study", "All Study (No Misc)"], ["all", "Everything"]];
      DATA.subjects.forEach(s => { if (s.slug !== "custom" && s.slug !== "distilled") opts.push([s.slug, s.label]); });
      opts.forEach(([key, label]) => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSearchSubj === key ? " active" : "");
        b.textContent = label;
        b.onclick = () => {
          activeSearchSubj = key;
          activeSearchTopicKey = "";
          renderSearchSubjTabs();
          renderSearchTopicTabs();
          runHybridSearch(false, null, !!lastDeepQueryVecs && activeDocQuery.trim() === lastDeepQueryStr);
        };
        box.appendChild(b);
      });
    }

    function renderSearchTopicTabs() {
      const box = document.getElementById("docSearchTopicTabs");
      box.innerHTML = "";
      const topics = (catalogObj?.topics || DATA.topics || []).filter(t => {
        if (t.exam && t.exam !== activeExam) return false;
        if (activeSearchSubj === "all" || activeSearchSubj === "all-study") return true;
        return t.subject === activeSearchSubj;
      });
      if (!topics.length) return;
      const allT = document.createElement("button");
      allT.className = "chip" + (!activeSearchTopicKey ? " active" : "");
      allT.textContent = "All Topics";
      allT.onclick = () => {
        activeSearchTopicKey = "";
        renderSearchTopicTabs();
        runHybridSearch(false, null, !!lastDeepQueryVecs && activeDocQuery.trim() === lastDeepQueryStr);
      };
      box.appendChild(allT);

      topics.forEach(tc => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSearchTopicKey === tc.topic_key ? " active" : "");
        b.textContent = tc.title;
        b.onclick = async () => {
          activeSearchTopicKey = tc.topic_key;
          renderSearchTopicTabs();
          const shards = tc.shards || [{ idx: tc.idx_path, vecs: tc.vecs_path }];
          await Promise.all(shards.map(sh => fetchJsonCached(sh.idx)));
          shards.forEach(sh => { if (sh.vecs) fetchJsonCached(sh.vecs); });
          runHybridSearch(false, null, !!lastDeepQueryVecs && activeDocQuery.trim() === lastDeepQueryStr);
        };
        box.appendChild(b);
      });
    }

    function scoreKeywordSetOverlap(wordsArr, qToks) {
      if (!qToks.length || !wordsArr.length) return 0;
      const wSet = new Set(splitLexWords(wordsArr.join(" "), true));
      const wList = Array.from(wSet);
      let hits = 0;
      for (const tok of qToks) {
        if (wSet.has(tok)) hits += 2;
        else if (tok.length >= 5 && wList.some(w => w.startsWith(tok))) hits += 1;
      }
      return hits;
    }

    async function runHybridSearch(useDeepVectors, photoObj = null, reuseLastVecs = false) {
      const mySeq = ++searchSeq;
      await ensureSearchBootstrap();
      if (mySeq !== searchSeq) return;

      const qRaw = activeDocQuery.trim();
      const qLow = qRaw.toLowerCase();
      const tokens = tokenizeQuery(qLow);
      const st = document.getElementById("searchStatusLine");
      const root = document.getElementById("docSearchRoot");
      const banner = document.getElementById("smartBundleBanner");

      let queryVecs = null;
      if (photoObj) {
        lastDeepQueryStr = qRaw;
      } else if (reuseLastVecs && lastDeepQueryVecs) {
        queryVecs = lastDeepQueryVecs;
      } else if (!useDeepVectors && qRaw !== lastDeepQueryStr) {
        lastDeepQueryVecs = null;
        lastDeepPhotoVecs = null;
      }

      let embedErrMsg = "";
      if (useDeepVectors && (qRaw || photoObj)) {
        const key = safeGet(BROWSER_KEY_STORE, "").trim();
        if (!key) {
          document.getElementById("searchKeyPrompt").classList.remove("hidden");
          embedErrMsg = "Paste your local Gemini Key above for 🧠 MUVERA Deep Search / 📷 Photo Search (offline BM25F active).";
        } else {
          st.textContent = photoObj ? "Embedding question photo via gemini-embedding-2..." : "Running Query Fan-Out + Ball Carving + Stage 1 MUVERA FDE...";
          try {
            queryVecs = await embedQueryFanOut(qRaw, photoObj);
            if (mySeq !== searchSeq) return;
            lastDeepQueryVecs = queryVecs;
            lastDeepQueryStr = qRaw;
            if (photoObj) lastDeepPhotoVecs = queryVecs;
          } catch (e) {
            if (mySeq !== searchSeq) return;
            embedErrMsg = "Embedding error (" + e.message + ") — showing offline BM25F results.";
          }
        }
      } else if (photoObj === null && reuseLastVecs && lastDeepPhotoVecs && !qRaw) {
        queryVecs = lastDeepPhotoVecs;
      }

      // Stage 1: Pick matching Topic shards & General shards within activeExam & activeSearchSubj
      const allTopics = (catalogObj?.topics || DATA.topics || []).filter(t => {
        if (t.exam && t.exam !== activeExam) return false;
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && t.subject !== activeSearchSubj) return false;
        return true;
      });
      const allGenShards = catalogObj?.general_shards || (
        catalogObj?.general_idx
          ? [{ idx: catalogObj.general_idx, vecs: catalogObj.general_vecs, subjects: [], exams: [], keywords: [] }]
          : []
      );
      const filteredGenShards = allGenShards.filter(sh => {
        if (sh.exams && sh.exams.length && !sh.exams.includes(activeExam) && !(sh.subjects || []).includes("distilled") && !(sh.subjects || []).includes("miscellaneous") && !(sh.subjects || []).includes("core-semantic")) {
          return false;
        }
        if (activeSearchSubj === "all-study" && sh.subjects && sh.subjects.length && sh.subjects.every(s => s === "miscellaneous")) {
          return false;
        }
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && sh.subjects && sh.subjects.length && !sh.subjects.includes(activeSearchSubj)) {
          return false;
        }
        return true;
      });

      let targetTopics = [];
      let targetGenShards = [];
      const topicFdeScores = {};
      const shardFdeScores = {};

      if (queryVecs && fdeRouterObj?.entries?.length) {
        const fq = buildQueryMuveraFDE(queryVecs);
        for (const e of fdeRouterObj.entries) {
          const fd = decodeInt8B64(e.b, e.s);
          const sim = dotFloat(fq, fd);
          if (e.kind === "topic" || e.kind === "session") {
            if (e.exam && e.exam !== activeExam) continue;
            if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj) continue;
            if (!(e.topic_key in topicFdeScores) || sim > topicFdeScores[e.topic_key]) {
              topicFdeScores[e.topic_key] = sim;
            }
          } else if (e.kind === "topic_shard" || e.kind === "general_shard") {
            if (!(e.shard_idx in shardFdeScores) || sim > shardFdeScores[e.shard_idx]) {
              shardFdeScores[e.shard_idx] = sim;
            }
          }
        }
      }

      if (activeSearchTopicKey) {
        targetTopics = allTopics.filter(t => t.topic_key === activeSearchTopicKey);
      } else if (queryVecs && Object.keys(topicFdeScores).length) {
        targetTopics = [...allTopics]
          .map(t => ({ t, sc: (t.topic_key in topicFdeScores ? topicFdeScores[t.topic_key] : -Infinity) }))
          .sort((a, b) => b.sc - a.sc)
          .slice(0, 3)
          .map(x => x.t);
      } else if (tokens.length) {
        targetTopics = [...allTopics]
          .map(t => {
            const kws = [...(t.keywords || []), t.title, t.subject];
            (t.shards || []).forEach(sh => { if (sh.keywords) kws.push(...sh.keywords); });
            return { t, sc: scoreKeywordSetOverlap(kws, tokens) };
          })
          .sort((a, b) => b.sc - a.sc)
          .slice(0, 3)
          .map(x => x.t);
      } else {
        targetTopics = allTopics.slice(0, 2);
      }

      if (!activeSearchTopicKey) {
        if (filteredGenShards.length <= 2) {
          targetGenShards = filteredGenShards;
        } else if (queryVecs && Object.keys(shardFdeScores).length) {
          targetGenShards = [...filteredGenShards]
            .map(sh => ({ sh, sc: (sh.idx in shardFdeScores ? shardFdeScores[sh.idx] : -Infinity) }))
            .sort((a, b) => b.sc - a.sc)
            .slice(0, 2)
            .map(x => x.sh);
        } else if (tokens.length) {
          targetGenShards = [...filteredGenShards]
            .map(sh => ({ sh, sc: scoreKeywordSetOverlap(sh.keywords || [], tokens) }))
            .sort((a, b) => b.sc - a.sc)
            .slice(0, 2)
            .map(x => x.sh);
        } else {
          targetGenShards = filteredGenShards.slice(0, 2);
        }
      }

      const activePools = [];
      for (const t of targetTopics) {
        const shards = t.shards || [{ idx: t.idx_path, vecs: t.vecs_path }];
        let picked = shards;
        if (shards.length > 2) {
          if (queryVecs && Object.keys(shardFdeScores).length) {
            picked = [...shards].sort((a, b) => (
              (b.idx in shardFdeScores ? shardFdeScores[b.idx] : -Infinity) -
              (a.idx in shardFdeScores ? shardFdeScores[a.idx] : -Infinity)
            )).slice(0, 2);
          } else if (tokens.length) {
            picked = [...shards].sort((a, b) => (
              scoreKeywordSetOverlap(b.keywords || [], tokens) -
              scoreKeywordSetOverlap(a.keywords || [], tokens)
            )).slice(0, 2);
          } else {
            picked = shards.slice(0, 2);
          }
        }
        picked.forEach(sh => activePools.push([sh.idx, sh.vecs]));
      }
      for (const sh of targetGenShards) {
        activePools.push([sh.idx, sh.vecs]);
      }

      await Promise.all(activePools.map(async ([idxPath, vecsPath]) => {
        await fetchJsonCached(idxPath);
        if (queryVecs && vecsPath) await fetchJsonCached(vecsPath);
      }));
      if (mySeq !== searchSeq) return;

      const rawItems = [];
      activePools.forEach(([idxPath, vecsPath]) => {
        const idxData = shardCache[idxPath];
        if (!idxData?.items) return;
        const vecData = vecsPath ? shardCache[vecsPath] : null;
        const decodedVecs = queryVecs ? getDecodedShardVecs(vecData) : null;
        idxData.items.forEach((it, idx) => {
          if (it.exam && it.exam !== activeExam && it.subject !== "distilled" && it.subject !== "miscellaneous" && it.subject !== "core-semantic") return;
          if (activeSearchSubj === "all-study" && it.subject === "miscellaneous") return;
          if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && it.subject !== activeSearchSubj) return;
          rawItems.push({ it, idx, vecData, decodedVecs });
        });
      });

      const idfMap = {};
      let sumTitle = 0, sumQ = 0, sumMeta = 0;
      const nItems = rawItems.length;
      const df = {};
      rawItems.forEach(({ it }) => {
        const bm = prepItemBm25(it);
        sumTitle += bm.titleLen;
        sumQ += bm.qLen;
        sumMeta += bm.metaLen;
        if (tokens.length) {
          tokens.forEach(t => {
            if (bm.titleTF.has(t) || bm.qTF.has(t) || bm.metaTF.has(t) || bm.bodySet.has(t)) {
              df[t] = (df[t] || 0) + 1;
            }
          });
        }
      });
      const avgLens = {
        title: nItems ? (sumTitle / nItems) : 8,
        q: nItems ? (sumQ / nItems) : 20,
        meta: nItems ? (sumMeta / nItems) : 18
      };
      if (tokens.length && nItems) {
        tokens.forEach(t => {
          idfMap[t] = Math.log((nItems + 1) / ((df[t] || 0) + 0.5)) + 0.5;
        });
      }

      const candidates = [];
      rawItems.forEach(({ it, idx, vecData, decodedVecs }) => {
        const bm = bm25fScore(it, tokens, qLow, idfMap, avgLens);
        let chamfer = 0;
        let maxClauseSim = 0;
        let vecReason = "";
        if (queryVecs && decodedVecs && vecData?.p2v?.[idx]?.length) {
          const pIdxs = vecData.p2v[idx];
          let bestFacet = "";
          let bestFacetSim = -1;
          let sumMaxP = 0;
          for (const qv of queryVecs) {
            let maxP = 0;
            for (const vi of pIdxs) {
              const dv = decodedVecs[vi];
              if (!dv) continue;
              const sim = Math.max(0, dotFloat(qv, dv.d));
              if (sim > maxP) maxP = sim;
              if (sim > bestFacetSim) { bestFacetSim = sim; bestFacet = dv.f; }
            }
            sumMaxP += maxP;
            if (maxP > maxClauseSim) maxClauseSim = maxP;
          }
          const meanSim = sumMaxP / queryVecs.length;
          chamfer = queryVecs.length > 1 ? (0.6 * maxClauseSim + 0.4 * meanSim) : meanSim;
          if (bestFacet === "trap") vecReason = "Trap Match";
          else if (bestFacet === "problems") vecReason = "Problem-Hook Match";
          else if (bestFacet === "mastery") vecReason = "L1 Mastery Match";
          else if (bestFacet === "chapter") vecReason = "Chapter Match";
          else if (bestFacet === "pattern") vecReason = "Pattern Match";
        }
        if (tokens.length === 0 && !queryVecs && it.kind !== "topic_rollup" && it.kind !== "core" && !it.is_kb_pattern) {
          if (!activeSearchTopicKey && idx > 8) return;
        }
        if ((!tokens.length && !queryVecs) || bm.score > 0 || chamfer > 0.34 || maxClauseSim >= 0.44) {
          candidates.push({ it, bm: bm.score, chamfer, hits: bm.hits, vecReason });
        }
      });

      // Stage 3: Reciprocal Rank Fusion (RRF)
      const byBm = [...candidates].sort((a, b) => b.bm - a.bm);
      const byCh = [...candidates].sort((a, b) => b.chamfer - a.chamfer);
      const bmRank = new Map(byBm.map((c, i) => [c.it.url + "::" + c.it.doc_id, i + 1]));
      const chRank = new Map(byCh.map((c, i) => [c.it.url + "::" + c.it.doc_id, i + 1]));

      candidates.forEach(c => {
        const k = c.it.url + "::" + c.it.doc_id;
        const rB = c.bm > 0 ? (1 / (60 + (bmRank.get(k) || 999))) : 0;
        const rC = c.chamfer > 0 ? (1 / (60 + (chRank.get(k) || 999))) : 0;
        c.rrf = rB + (queryVecs ? rC * 1.15 : 0);
      });
      candidates.sort((a, b) => b.rrf - a.rrf || b.bm - a.bm || (b.it.date || "").localeCompare(a.it.date || ""));

      // Smart Bundle Banner: L1+L2+L3 for matching Topic, OR Smart Reference Bundle for Compendiums/General
      const candTopicKeys = candidates.slice(0, 3).map(c => c.it.topic_key).filter(Boolean);
      const leadTopic = allTopics.find(t => t.topic_key === activeSearchTopicKey || candTopicKeys.includes(t.topic_key)) || null;

      if (leadTopic && (candidates.length > 0 || activeSearchTopicKey)) {
        const l1 = leadTopic.l1_url ? [leadTopic.l1_url] : [];
        const l2 = (leadTopic.l2_urls || []).slice(0, 3);
        const maxL3 = Math.max(6, 18 - l1.length - l2.length);
        const sessCounts = {};
        const l3Picked = [];

        const seenL3Urls = new Set([...l1, ...l2]);
        const pool = [];
        for (const c of candidates) {
          if ((c.it.kind === "subtopic" || c.it.kind === "subject") && !seenL3Urls.has(c.it.url)) {
            seenL3Urls.add(c.it.url);
            pool.push(c);
          }
        }

        while (l3Picked.length < maxL3 && pool.length) {
          let bestIdx = 0;
          let bestScore = -1;
          for (let i = 0; i < pool.length; i++) {
            const c = pool[i];
            const pen = (sessCounts[c.it.session] || 0) >= 2 ? 0.72 : 1.0;
            const sc = (c.rrf || 0.001) * pen;
            if (sc > bestScore) { bestScore = sc; bestIdx = i; }
          }
          const best = pool.splice(bestIdx, 1)[0];
          l3Picked.push(best);
          sessCounts[best.it.session] = (sessCounts[best.it.session] || 0) + 1;
        }

        const l3Urls = l3Picked.reverse().map(x => x.it.url);
        const allSmart = Array.from(new Set([...l1, ...l2, ...l3Urls])).slice(0, MAX_URLS);
        lastSmartBundlePayload = allSmart.join("\n") + "\n\n" + SMART_BUNDLE_LINE + "\n" + (qRaw || `Analyze ${leadTopic.title}`);

        banner.classList.remove("hidden");
        banner.className = "bundle-banner";
        banner.innerHTML = `
          <div class="row">
            <div>
              <div class="title">⚡ Smart L1+L2+L3 Bundle — ${esc(leadTopic.title)} (${allSmart.length} URLs)</div>
              <div class="meta" style="color:#d1fae5;">
                <b>${l1.length}</b> L1 Mastery + <b>${l2.length}</b> L2 Digest(s) + <b>${l3Urls.length}</b> Exact Raw Parts (top hits placed last)
              </div>
            </div>
            <div class="btns">
              <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${allSmart.length} URLs</button>
            </div>
          </div>`;
        document.getElementById("copySmartBundleBtn").onclick = (ev) => copyText(lastSmartBundlePayload, ev.target);
      } else if (candidates.length > 0 && (tokens.length > 0 || queryVecs)) {
        const patUrls = [];
        const refParts = [];
        const docCounts = {};
        for (const c of candidates) {
          if (c.it.is_kb_pattern && patUrls.length < 3 && !patUrls.includes(c.it.url)) patUrls.push(c.it.url);
          for (const rel of (c.it.related || [])) {
            if (rel.title && rel.title.includes("Examiner Pattern") && patUrls.length < 3 && !patUrls.includes(rel.url)) {
              patUrls.push(rel.url);
            }
          }
        }
        const pool = candidates.filter(c => !patUrls.includes(c.it.url));
        for (const c of pool) {
          if (refParts.length >= 12) break;
          const dk = c.it.doc_id || c.it.url;
          if ((docCounts[dk] || 0) >= 6) continue;
          if (!refParts.some(x => x.it.url === c.it.url)) {
            refParts.push(c);
            docCounts[dk] = (docCounts[dk] || 0) + 1;
          }
        }
        const refUrls = Array.from(new Set([...patUrls, ...refParts.reverse().map(x => x.it.url)])).slice(0, 15);
        lastSmartBundlePayload = refUrls.join("\n") + "\n\n" + REF_BUNDLE_LINE + "\n" + (qRaw || "Summarize top matching items");

        banner.classList.remove("hidden");
        banner.className = "bundle-banner";
        banner.innerHTML = `
          <div class="row">
            <div>
              <div class="title">⚡ Smart Reference Bundle (${refUrls.length} URLs · Top Hits Placed Last)</div>
              <div class="meta" style="color:#d1fae5;">
                <b>${patUrls.length}</b> Pattern Analysis + <b>${refUrls.length - patUrls.length}</b> Exact Matching Chapter / Study Parts
              </div>
            </div>
            <div class="btns">
              <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${refUrls.length} URLs</button>
            </div>
          </div>`;
        document.getElementById("copySmartBundleBtn").onclick = (ev) => copyText(lastSmartBundlePayload, ev.target);
      } else {
        banner.classList.add("hidden");
      }

      st.textContent = embedErrMsg || (
        queryVecs
          ? `MUVERA Stage 1 (${activePools.length} shard(s) across ${targetTopics.length} topic(s)) + Exact Chamfer MaxSim + BM25F RRF (${candidates.length} matches)`
          : `BM25F (IDF + Body Vocab + Questions) across ${activePools.length} shard(s) (${candidates.length} matches) — tap 🧠 Deep for vector Chamfer`
      );

      root.innerHTML = "";
      if (!qRaw && !queryVecs && (DATA.sidx_shards || []).length) {
        const shBox = document.createElement("div");
        shBox.className = "card";
        shBox.innerHTML = `<div class="title">🔍 AI-Side Catalogs (&lt;=28 KB, Direct URLs)</div><div class="meta">Let AI Studio itself choose URLs in Turn 1:</div><div class="parts"></div>`;
        const pWrap = shBox.querySelector(".parts");
        DATA.sidx_shards.forEach(sh => {
          const b = document.createElement("button");
          b.className = "batch-btn"; b.textContent = `${sh.label} (${sh.range}, ${sh.kb}KB)`;
          b.onclick = () => copyText(sh.url + "\n\n" + SIDX_LINE, b);
          pWrap.appendChild(b);
        });
        root.appendChild(shBox);
      }

      if (!candidates.length) {
        root.innerHTML += `<div class="card"><div class="meta">No matching parts or chapters found.</div></div>`;
        return;
      }

      candidates.slice(0, 30).forEach(({ it, chamfer, hits, vecReason }) => {
        const isSel = selectedExtraUrls.has(it.url);
        const card = document.createElement("div");
        card.className = "card" + (isSel ? " selected" : "");
        card.dataset.extraUrl = it.url;
        const kbStr = it.kb ? ` • ${it.kb} KB` : "";
        const trStr = it.turn_range ? ` • ${it.turn_range}` : "";
        const badges = [
          `<span class="badge">${esc(it.subject)}</span>`,
          `<span class="badge idx">${esc(it.kind)}</span>`,
          vecReason ? `<span class="badge hit">${esc(vecReason)} (${chamfer.toFixed(2)})</span>` : "",
          ...(hits || []).slice(0, 2).map(h => `<span class="badge hit">${esc(h)}</span>`)
        ].filter(Boolean).join("");
        const previewLine = (it.hooks && it.hooks.length)
          ? it.hooks.slice(0, 2).join(" | ")
          : ((it.sections && it.sections.length) ? it.sections.slice(0, 3).join(" · ") : (it.summary || "").slice(0, 170));

        card.innerHTML = `
          <div class="row">
            <div>
              <div class="title">${esc(it.title)}</div>
              <div class="meta">${badges} ${esc(it.date)}${trStr}${kbStr}</div>
              <div class="meta">${esc(previewLine)}</div>
            </div>
            <div class="btns">
              <button type="button" class="copy-btn">Copy</button>
              <button type="button" class="idx-btn copy-btn">+Related</button>
              <button type="button" class="sel-btn ${isSel ? "on" : ""}">${isSel ? "✓ Added" : "+"}</button>
            </div>
          </div>`;
        const btns = card.querySelectorAll("button");
        btns[0].onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const urls = Array.from(new Set([it.url, ...(it.related || []).map(r => r.url).filter(Boolean)])).slice(0, MAX_URLS);
          copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        btns[2].onclick = () => {
          if (selectedExtraUrls.has(it.url)) {
            selectedExtraUrls.delete(it.url);
            card.classList.remove("selected");
            btns[2].classList.remove("on");
            btns[2].textContent = "+";
          } else {
            selectedExtraUrls.add(it.url);
            card.classList.add("selected");
            btns[2].classList.add("on");
            btns[2].textContent = "✓ Added";
          }
          updateMixBar();
        };
        root.appendChild(card);
      });
    }

    function renderSemantic() {
      const root = document.getElementById("semanticRoot");
      root.innerHTML = "";
      const q = activeSemQuery.trim().toLowerCase();
      const clusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return c.label.toLowerCase().includes(q) ||
          c.subjects.join(" ").toLowerCase().includes(q) ||
          c.concepts.join(" ").toLowerCase().includes(q);
      });
      if (!clusters.length) {
        root.innerHTML = `<div class="card"><div class="meta">No semantic clusters match yet.</div></div>`;
        return;
      }
      clusters.forEach(c => {
        const card = document.createElement("div");
        card.className = "card";
        card.innerHTML = `
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta"><span class="badge">${c.size} docs</span> Folders: ${esc(c.subjects.join(", "))}<br>Concepts: ${esc(c.concepts.slice(0, 6).join(", "))}</div>
            </div>
            <div class="btns">
              <button class="copy-btn">Copy Cluster</button>
              <button class="idx-btn copy-btn">Copy Cluster+Sources</button>
            </div>
          </div>`;
        const btns = card.querySelectorAll("button");
        btns[0].onclick = () => copyText(c.url + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const all = [c.url, ...(c.source_pack_urls || [])].slice(0, MAX_URLS);
          copyText(all.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        root.appendChild(card);
      });
    }

    function renderJourney() {
      const j = DATA.journey;
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (~Aug 2027)</div><div class="stat-num">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (~Sep 2027)</div><div class="stat-num">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>`;

      const wt = document.getElementById("weakTopicsBox");
      wt.innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join(" ")
        : `<div class="meta">No [TRACK | ...] or implicit cognitive traps logged yet.</div>`;

      const mt = document.getElementById("mistakesTable");
      mt.innerHTML = "<tr><th>Date</th><th>Subject / Topic</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.length ? j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> · ${esc(m.topic)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") : "<tr><td colspan='4' class='meta'>Pending first tracked mistake.</td></tr>");

      const mkt = document.getElementById("mocksTable");
      mkt.innerHTML = "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>%ile</th><th>Weakest</th></tr>" +
        (j.mocks.length ? j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") : "<tr><td colspan='6' class='meta'>No mock scorecards logged yet.</td></tr>");
    }

    function getSpeakLogs() {
      try { return JSON.parse(safeGet(SPEAK_LOGS_KEY, "[]")); } catch { return []; }
    }

    function saveSpeakLogs(logs) {
      safeSet(SPEAK_LOGS_KEY, JSON.stringify(logs.slice(0, 200)));
    }

    function renderSpeakingStats() {
      const logs = getSpeakLogs();
      const delays = logs.map(l => l.delay).filter(d => typeof d === "number");
      const avgDelay = delays.length ? (delays.reduce((a, b) => a + b, 0) / delays.length).toFixed(1) + "s" : "-";
      const avgScore = logs.length ? (logs.reduce((a, b) => a + (b.score || 0), 0) / logs.length).toFixed(1) + "/5" : "-";
      const days = new Set(logs.map(l => l.date));
      document.getElementById("speakingStats").innerHTML = `
        <div class="card"><div class="meta">Drills Logged</div><div class="stat-num">${logs.length}</div></div>
        <div class="card"><div class="meta">Active Days</div><div class="stat-num">${days.size}</div></div>
        <div class="card"><div class="meta">Avg Start Delay</div><div class="stat-num">${avgDelay}</div></div>
        <div class="card"><div class="meta">Avg Confidence</div><div class="stat-num">${avgScore}</div></div>`;
    }

    function renderScenario() {
      const list = DATA.interview_scenarios || [];
      if (!list.length) return;
      const sc = list[scenarioIdx % list.length];
      const initMode = document.getElementById("initiationToggle").checked;
      document.getElementById("scenarioTitle").textContent = sc.title;
      document.getElementById("scenarioCat").textContent = sc.category + (initMode ? " • Focus: First 5s Initiation" : " • Full Answer");
      document.getElementById("scenarioPrompt").textContent = sc.prompt;
      document.getElementById("scenarioHintBox").innerHTML =
        `<b>Framework:</b> ${esc(sc.framework)}<br><br><b>Model 2-Sentence Opener:</b> ${esc(sc.sample_opener)}`;
    }

    let pendingActionAfterKey = null;
    function updateSearchKeyUi() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      const hasKey = key.length >= 10;
      const chip = document.getElementById("searchKeyChip");
      if (chip) {
        chip.textContent = hasKey ? "🔑 ✓" : "🔑";
        chip.classList.toggle("good-btn", hasKey);
      }
      const inlineInp = document.getElementById("searchInlineKeyInput");
      if (inlineInp && document.activeElement !== inlineInp) inlineInp.value = key;
    }

    function saveSharedGeminiKey(rawKey, btn) {
      const k = String(rawKey || "").replace(/\s+/g, "").trim();
      if (!k) {
        const st = document.getElementById("keyStatusMsg");
        if (st) {
          st.className = "meta warn-txt";
          st.textContent = "⚠️ Input is empty. Paste your AIza... Gemini key first.";
        }
        return false;
      }
      safeSet(BROWSER_KEY_STORE, k);
      const bInp = document.getElementById("browserApiKey");
      if (bInp) bInp.value = k;
      const sInp = document.getElementById("searchInlineKeyInput");
      if (sInp) sInp.value = k;
      updateSearchKeyUi();
      if (audioUIInited) refreshLiveCoachVisibility();
      if (btn) flashBtn(btn, "Saved ✓");
      return true;
    }

    function refreshLiveCoachVisibility() {
      const enabled = document.getElementById("liveCoachToggle").checked;
      document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);

      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      const hasKey = key.length >= 10;
      const mode = document.getElementById("coachModeSelect").value;

      const statusEl = document.getElementById("keyStatusMsg");
      if (hasKey) {
        const mask = key.length > 10 ? `${key.slice(0, 6)}...${key.slice(-4)}` : "****";
        statusEl.className = lsBlocked ? "meta warn-txt" : "meta ok-txt";
        statusEl.textContent = lsBlocked
          ? `✓ Key active for this tab (${mask}) — browser blocked persistent storage.`
          : `✓ Saved locally (${mask}) — Deep Search, Photo Search & Live Coach unlocked!`;
      } else {
        statusEl.className = "meta";
        statusEl.textContent = "Paste your Gemini API key above and tap Save Key Locally.";
      }

      document.getElementById("g4RateWrap").classList.toggle("hidden", mode !== "gemini4-live");
      document.getElementById("phonicConfigDetails").classList.toggle("hidden", mode !== "phonic-11");
      const pToken = safeGet(PHONIC_TOKEN_STORE, "").trim();
      const pMinter = safeGet(PHONIC_MINTER_STORE, "").trim();
      const hasPhonic = !!(pToken || pMinter);
      document.getElementById("phonicStatusMsg").textContent = hasPhonic
        ? (pToken ? "✓ Phonic session token ready." : "✓ Phonic token minter URL saved.")
        : "Optional: paste a short-lived ph_session_... token (or minter URL) to unlock Phonic 1.1.";

      const isRapid = !enabled || mode === "rapid-deck";
      const isLite4g = enabled && mode === "lite-4g";
      const isNeural = enabled && (mode === "gemini4-live" || mode === "phonic-11");

      document.getElementById("startDrillBtn").classList.toggle("hidden", !isRapid || blitzActive);
      document.getElementById("blitzRunBtn").classList.toggle("hidden", !isRapid || blitzActive);
      document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);
      document.getElementById("aiAnalyzeBtn").classList.toggle("hidden", !(enabled && hasKey && lastAudioBlob && isRapid && !blitzActive));
      document.getElementById("blitzAuditBtn").classList.toggle("hidden", !(enabled && hasKey && blitzNotes.length > 0 && isRapid && !blitzActive));

      document.getElementById("lite4gStartBtn").classList.toggle("hidden", !(isLite4g && hasKey && !lite4gActive));
      document.getElementById("lite4gTurnBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      document.getElementById("lite4gStopBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      if (!isLite4g) document.getElementById("lite4gFallbackRow").classList.add("hidden");

      const neuralReady = (mode === "gemini4-live" && hasKey) || (mode === "phonic-11" && hasPhonic);
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(isNeural && neuralReady && !liveWs));
      document.getElementById("livePttBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
      document.getElementById("liveDisconnectBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
    }

    function safeRelAudioPath(relPath) {
      const u = resolveAssetUrl(relPath);
      if (!u) return "";
      return u.split("/").map(seg => {
        if (seg === "." || seg === ".." || seg === "") return seg;
        try { return encodeURIComponent(decodeURIComponent(seg)); }
        catch (e) { return encodeURIComponent(seg); }
      }).join("/");
    }

    function renderAudioTracks() {
      const root = document.getElementById("audioTracksRoot");
      const tracks = (DATA.audio && DATA.audio.tracks) || [];
      if (!tracks.length) {
        root.innerHTML = `<div class="card"><div class="meta">No Gemini Audio Overviews generated yet. Run the workflow to build today's MP3 briefings.</div></div>`;
        return;
      }
      root.innerHTML = "";
      tracks.forEach(tr => {
        const card = document.createElement("div");
        card.className = "card";
        const rawRel = tr.pages_path || tr.rel_path || "";
        const src = rawRel ? safeRelAudioPath(rawRel) : safeHref(tr.raw_url);
        const txLines = (tr.transcript || []).map(l => `<div>${esc(l)}</div>`).join("");
        card.innerHTML = `
          <div class="title">${esc(tr.title || tr.label)}</div>
          <div class="meta"><span class="badge">${esc(tr.date)}</span>${esc(tr.label)} • ${esc(tr.tts_model || "gemini-tts")} • ${esc(tr.size_kb)} KB</div>
          <audio controls preload="none" src="${esc(src)}"></audio>
          ${txLines ? `<details><summary>Show Dialogue Transcript (${(tr.transcript || []).length} turns)</summary><div class="meta" style="margin-top:6px;">${txLines}</div></details>` : ""}`;
        root.appendChild(card);
      });
    }

    let audioUIInited = false;
    function initAudioAndSpeakingUI() {
      if (audioUIInited) return;
      audioUIInited = true;

      const initToggle = document.getElementById("initiationToggle");
      initToggle.checked = safeGet(INIT_TOGGLE_STORE, "1") !== "0";
      initToggle.onchange = () => {
        safeSet(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0");
        renderScenario();
      };

      const liveToggle = document.getElementById("liveCoachToggle");
      liveToggle.checked = safeGet(LIVE_TOGGLE_STORE, "0") === "1";
      liveToggle.onchange = () => {
        safeSet(LIVE_TOGGLE_STORE, liveToggle.checked ? "1" : "0");
        refreshLiveCoachVisibility();
      };

      const modeSel = document.getElementById("coachModeSelect");
      const savedMode = safeGet(COACH_MODE_STORE, "rapid-deck");
      if ([...modeSel.options].some(o => o.value === savedMode)) modeSel.value = savedMode;
      modeSel.onchange = () => {
        safeSet(COACH_MODE_STORE, modeSel.value);
        closeLiveSession();
        stopLite4gSession();
        refreshLiveCoachVisibility();
      };

      const rateSel = document.getElementById("g4SampleRateSelect");
      rateSel.value = safeGet(G4_RATE_STORE, "16000");
      rateSel.onchange = () => safeSet(G4_RATE_STORE, rateSel.value);

      const keyInput = document.getElementById("browserApiKey");
      const savedKey = safeGet(BROWSER_KEY_STORE, "");
      if (savedKey) keyInput.value = savedKey;

      document.getElementById("saveBrowserKeyBtn").onclick = () => {
        saveSharedGeminiKey(keyInput.value, document.getElementById("saveBrowserKeyBtn"));
      };
      keyInput.addEventListener("input", () => {
        const v = keyInput.value.replace(/\s+/g, "").trim();
        if (v.length >= 25 && v.startsWith("AIza")) {
          saveSharedGeminiKey(v, null);
        }
      });

      document.getElementById("toggleShowKeyBtn").onclick = () => {
        const showBtn = document.getElementById("toggleShowKeyBtn");
        keyInput.type = keyInput.type === "password" ? "text" : "password";
        showBtn.textContent = keyInput.type === "text" ? "🙈 Hide" : "👁️ Show";
      };

      document.getElementById("clearBrowserKeyBtn").onclick = () => {
        safeDel(BROWSER_KEY_STORE);
        keyInput.value = "";
        const sInp = document.getElementById("searchInlineKeyInput");
        if (sInp) sInp.value = "";
        updateSearchKeyUi();
        flashBtn(document.getElementById("clearBrowserKeyBtn"), "Cleared");
        refreshLiveCoachVisibility();
      };

      const pTok = document.getElementById("phonicSessionToken");
      const pMin = document.getElementById("phonicMinterUrl");
      pTok.value = safeGet(PHONIC_TOKEN_STORE, "");
      pMin.value = safeGet(PHONIC_MINTER_STORE, "");
      document.getElementById("savePhonicBtn").onclick = () => {
        safeSet(PHONIC_TOKEN_STORE, pTok.value.trim());
        safeSet(PHONIC_MINTER_STORE, pMin.value.trim());
        flashBtn(document.getElementById("savePhonicBtn"), "Saved ✓");
        refreshLiveCoachVisibility();
      };
      document.getElementById("clearPhonicBtn").onclick = () => {
        safeDel(PHONIC_TOKEN_STORE); safeDel(PHONIC_MINTER_STORE);
        pTok.value = ""; pMin.value = "";
        refreshLiveCoachVisibility();
      };

      document.getElementById("speakPromptBtn").onclick = () => {
        const list = DATA.interview_scenarios || [];
        const sc = list[scenarioIdx % Math.max(1, list.length)];
        if (sc) speakLocal(sc.prompt);
      };
      document.getElementById("nextScenarioBtn").onclick = () => {
        scenarioIdx++;
        renderScenario();
        document.getElementById("aiFeedbackBox").classList.add("hidden");
      };
      document.getElementById("toggleHintBtn").onclick = () => {
        document.getElementById("scenarioHintBox").classList.toggle("hidden");
      };
      document.getElementById("copySpeakingTrackBtn").onclick = () => {
        const logs = getSpeakLogs();
        const latest = logs[0] || { topic: "Conversation Initiation", score: 3, delay: 2.0 };
        const txt = `[TRACK | Subject: Interview & Communication | Topic: ${latest.topic || "Initiation"} | Platform: Self-Drill | Error: Delay ${latest.delay ?? "-"}s, Score ${latest.score}/5 | Action: Practice 30s speak-first opener daily]`;
        copyText(txt, document.getElementById("copySpeakingTrackBtn"));
      };

      document.getElementById("startDrillBtn").onclick = () => {
        blitzActive = false;
        blitzCount = 0;
        blitzNotes = [];
        startSpeakingDrill();
      };
      document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
      document.getElementById("stopBlitzBtn").onclick = () => { blitzActive = false; stopSpeakingDrill(); };
      document.getElementById("aiAnalyzeBtn").onclick = analyzeSingleClip;
      document.getElementById("blitzRunBtn").onclick = startSixQuestionBlitz;
      document.getElementById("blitzAuditBtn").onclick = auditBlitzSession;

      document.getElementById("lite4gStartBtn").onclick = startLite4gSession;
      document.getElementById("lite4gTurnBtn").onclick = toggleLite4gTurn;
      document.getElementById("lite4gStopBtn").onclick = stopLite4gSession;
      document.getElementById("lite4gSendTextBtn").onclick = () => {
        const inp = document.getElementById("lite4gTextInput");
        const val = inp.value.trim();
        if (val) { inp.value = ""; sendLite4gToGemini(val, null); }
      };

      document.getElementById("liveConnectBtn").onclick = startNeuralLiveSession;
      document.getElementById("livePttBtn").onclick = toggleLivePushToTalk;
      document.getElementById("liveDisconnectBtn").onclick = closeLiveSession;

      renderScenario();
      renderSpeakingStats();
      renderAudioTracks();
      refreshLiveCoachVisibility();
    }

    function startSixQuestionBlitz() {
      blitzActive = true; blitzCount = 0; blitzNotes = [];
      document.getElementById("aiFeedbackBox").classList.add("hidden");
      refreshLiveCoachVisibility();
      startSpeakingDrill();
    }

    function pickSupportedAudioMime(preferList) {
      if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
      for (const m of preferList) {
        try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {}
      }
      return "";
    }

    async function startSpeakingDrill() {
      const timerLine = document.getElementById("drillTimerLine");
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };
      const sessionIsBlitz = blitzActive;

      startBtn.disabled = true;
      timerLine.textContent = sessionIsBlitz ? `Blitz Q${blitzCount + 1}/6 — Listen & speak immediately...` : "Asking question aloud (0 ms)...";
      await new Promise(resolve => speakLocal(sc.prompt, resolve));
      await new Promise(r => setTimeout(r, 120));

      let stream = null;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch (e) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        recChunks = [];
        const chosenMime = pickSupportedAudioMime(["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]);
        mediaRec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
        lastAudioMime = mediaRec.mimeType || chosenMime || "audio/mp4";
        mediaRec.ondataavailable = e => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
        mediaRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          if (meterRaf) cancelAnimationFrame(meterRaf);
          try { if (audioCtx) audioCtx.close(); } catch (e) {}
          document.getElementById("micMeter").style.width = "0%";
          lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
          lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
          lastClipScenario = sc;
          const pb = document.getElementById("userPlayback");
          if (lastPlaybackUrl) {
            try { URL.revokeObjectURL(lastPlaybackUrl); } catch (e) {}
            lastPlaybackUrl = null;
          }
          lastPlaybackUrl = URL.createObjectURL(lastAudioBlob);
          pb.src = lastPlaybackUrl;
          pb.classList.remove("hidden");

          const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s onset` : "no onset";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}).`;
          startBtn.disabled = false;
          stopBtn.classList.add("hidden");

          if (sessionIsBlitz) {
            if (blitzNotes.length < 6) {
              blitzNotes.push({ prompt: sc.prompt, title: sc.title, delay: lastStartDelaySec, duration: lastDurationSec, blob: lastAudioBlob });
            }
            blitzCount++;
            if (blitzActive && blitzCount < Math.min(6, list.length)) {
              scenarioIdx++; renderScenario();
              setTimeout(() => startSpeakingDrill(), 300);
              return;
            }
            blitzActive = false;
            timerLine.textContent = `Rapid-Fire Blitz ended (${blitzNotes.length} clip(s) ready for audit).`;
          }
          refreshLiveCoachVisibility();
        };

        const AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AC();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);

        speechStartMs = Date.now();
        firstVoiceMs = null;
        lastStartDelaySec = null;
        mediaRec.start();
        startBtn.classList.add("hidden");
        document.getElementById("blitzRunBtn").classList.add("hidden");
        stopBtn.classList.remove("hidden");
        document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);

        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
          document.getElementById("micMeter").style.width = Math.min(100, Math.round((peak / 45) * 100)) + "%";
          if (firstVoiceMs === null && peak > 11) {
            firstVoiceMs = Date.now();
            lastStartDelaySec = Number(((firstVoiceMs - speechStartMs) / 1000).toFixed(2));
          }
          const elapsed = ((Date.now() - speechStartMs) / 1000).toFixed(1);
          timerLine.textContent = (sessionIsBlitz ? `Q${blitzCount + 1}/6 • ` : "") +
            `Speak ${elapsed}s` + (lastStartDelaySec !== null ? ` • Onset: ${lastStartDelaySec}s` : " • Listening...");
          meterRaf = requestAnimationFrame(tick);
        };
        tick();
      } catch (err) {
        if (stream) { try { stream.getTracks().forEach(t => t.stop()); } catch (e) {} }
        timerLine.textContent = "Microphone error: " + err.message;
        startBtn.disabled = false; blitzActive = false;
        refreshLiveCoachVisibility();
      }
    }

    function stopSpeakingDrill() {
      if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => {
          const res = String(fr.result || "");
          const comma = res.indexOf(",");
          resolve(comma >= 0 ? res.slice(comma + 1) : res);
        };
        fr.onerror = () => reject(fr.error || new Error("Failed to read audio blob"));
        fr.readAsDataURL(blob);
      });
    }

    async function resizeImageToBase64(file, maxDim = 1024) {
      try {
        const bmp = await createImageBitmap(file);
        const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
        const w = Math.max(1, Math.round(bmp.width * scale));
        const h = Math.max(1, Math.round(bmp.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
        bmp.close();
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        return { mime: "image/jpeg", b64: dataUrl.split(",")[1] };
      } catch (e) {
        return { mime: file.type || "image/jpeg", b64: await blobToBase64(file) };
      }
    }

    function extractNonThoughtText(data) {
      const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      return parts.filter(p => p.text && !p.thought).map(p => p.text).join("") || parts[0]?.text || "";
    }

    async function analyzeSingleClip() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key || !lastAudioBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = "Auditing answer clarity & 5s initiation (gemini-4-hydrogen LOW)...";
      const list = DATA.interview_scenarios || [];
      const sc = lastClipScenario || list[scenarioIdx % Math.max(1, list.length)] || { prompt: "General SBI PO introduction" };
      const b64 = await blobToBase64(lastAudioBlob);
      const mimeClean = (lastAudioBlob.type || lastAudioMime || "audio/webm").split(";")[0];
      const prompt = `Evaluate this SBI PO candidate's spoken answer for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure (O-B-Q/P-R-E-P), (3) One sharper 2-sentence model opener.`;

      for (const [m, lvl] of [["gemini-4-hydrogen", "LOW"], ["gemini-3.6-flash", "LOW"], ["gemini-3.8-flash", "MEDIUM"]]) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: mimeClean, data: b64 } }] }],
              generationConfig: { thinkingConfig: { thinkingLevel: lvl } }
            })
          });
          if (!resp.ok) continue;
          const txt = extractNonThoughtText(await resp.json());
          if (txt) { box.textContent = txt; return; }
        } catch (e) {}
      }
      box.textContent = "Audit failed — check API key or network.";
    }

    async function auditBlitzSession() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key || !blitzNotes.length) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = `Uploading ${blitzNotes.length} compressed clips (~${Math.round(blitzNotes.reduce((a, b) => a + b.blob.size, 0) / 1024)} KB) for SBI PO Panel Audit (gemini-4-hydrogen MEDIUM)...`;
      const parts = [{
        text: "You are an SBI PO Interview Panelist auditing a Rapid-Fire Blitz. For each numbered question + audio clip, score Fluency/Onset, Banking/Logical sharpness, and give 1 sharper 2-sentence model reply:\n" +
          blitzNotes.map((n, i) => `Q${i + 1}: ${n.prompt} (Onset: ${n.delay ?? "-"}s, Dur: ${n.duration}s)`).join("\n")
      }];
      for (const n of blitzNotes) {
        const mimeClean = (n.blob.type || lastAudioMime || "audio/webm").split(";")[0];
        parts.push({ inlineData: { mimeType: mimeClean, data: await blobToBase64(n.blob) } });
      }
      for (const [m, lvl] of [["gemini-4-hydrogen", "MEDIUM"], ["gemini-3.8-flash", "MEDIUM"], ["gemini-3.6-flash", "MEDIUM"]]) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts }],
              generationConfig: { thinkingConfig: { thinkingLevel: lvl } }
            })
          });
          if (!resp.ok) continue;
          const txt = extractNonThoughtText(await resp.json());
          if (txt) { box.textContent = txt; return; }
        } catch (e) {}
      }
      box.textContent = "Blitz audit failed — check API key or network.";
    }

    function startLite4gSession() {
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      lite4gActive = true; lite4gHistory = [];
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = `Panelist: ${sc.prompt}\n`;
      document.getElementById("lite4gFallbackRow").classList.remove("hidden");
      document.getElementById("drillTimerLine").textContent = "4G Lite Panelist active (gemini-3.5-flash-lite MINIMAL · 4.5s TTFT). Tap Speak Reply.";
      speakLocal(sc.prompt);
      refreshLiveCoachVisibility();
    }

    function stopLite4gSession() {
      lite4gActive = false;
      const btn = document.getElementById("lite4gTurnBtn");
      if (btn) { btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)"; }
      try { if (speechRec) speechRec.stop(); } catch (e) {}
      try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch (e) {}
      try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch (e) {}
      if (audioUIInited) refreshLiveCoachVisibility();
    }

    function toggleLite4gTurn() {
      const btn = document.getElementById("lite4gTurnBtn");
      if (btn.dataset.listening === "1") {
        btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
        try { if (speechRec) speechRec.stop(); } catch (e) {}
        try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch (e) {}
        return;
      }
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRec) {
        let finalTranscript = "";
        let fellBack = false;
        speechRec = new SpeechRec();
        speechRec.lang = "en-IN"; speechRec.interimResults = true; speechRec.continuous = true;
        btn.dataset.listening = "1"; btn.textContent = "⏹ Send Spoken Reply";
        document.getElementById("drillTimerLine").textContent = "Listening (4G text mode)... tap Send when finished.";
        speechRec.onresult = ev => {
          let txt = "";
          for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " ";
          finalTranscript = txt.trim();
          document.getElementById("drillTimerLine").textContent = "Heard: " + finalTranscript.slice(-90);
        };
        speechRec.onerror = ev => {
          if (fellBack || ev.error === "aborted" || !lite4gActive) return;
          fellBack = true;
          btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
          document.getElementById("drillTimerLine").textContent = `STT unavailable (${ev.error}) — recording compressed voice...`;
          recordCompressedOpusForLite4g();
        };
        speechRec.onend = () => {
          if (fellBack || !lite4gActive) return;
          btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
          if (finalTranscript.trim()) sendLite4gToGemini(finalTranscript.trim(), null);
        };
        try { speechRec.start(); return; } catch (e) {}
      }
      recordCompressedOpusForLite4g();
    }

    async function recordCompressedOpusForLite4g() {
      const btn = document.getElementById("lite4gTurnBtn");
      if (lite4gTurnRec && lite4gTurnRec.state === "recording") { lite4gTurnRec.stop(); return; }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const mime = pickSupportedAudioMime(["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]);
        const recOpts = mime ? { mimeType: mime, audioBitsPerSecond: 16000 } : { audioBitsPerSecond: 16000 };
        try { lite4gTurnRec = new MediaRecorder(stream, recOpts); }
        catch (e) { lite4gTurnRec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
        const actualMime = (lite4gTurnRec.mimeType || mime || "audio/mp4").split(";")[0];
        lite4gTurnRec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
        lite4gTurnRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
          if (!lite4gActive || !chunks.length) return;
          sendLite4gToGemini(null, { blob: new Blob(chunks, { type: actualMime }), mime: actualMime });
        };
        lite4gTurnRec.start();
        btn.dataset.listening = "1"; btn.textContent = "⏹ Send Audio (16kbps)";
        document.getElementById("drillTimerLine").textContent = "Recording 16kbps compressed audio... tap Send when done.";
      } catch (err) {
        document.getElementById("drillTimerLine").textContent = "Mic blocked: " + err.message + " (use text box below)";
      }
    }

    async function sendLite4gToGemini(userText, audioObj) {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      const t0 = performance.now();

      let currentUserTurn;
      let compactUserText = "";
      if (userText) {
        compactUserText = userText;
        box.textContent += `\nYou: ${userText}\nPanelist: `;
        currentUserTurn = { role: "user", parts: [{ text: userText }] };
      } else if (audioObj) {
        compactUserText = "[Candidate answered via voice]";
        box.textContent += `\nYou: [Voice ${(audioObj.blob.size / 1024).toFixed(1)}KB]\nPanelist: `;
        const b64 = await blobToBase64(audioObj.blob);
        currentUserTurn = { role: "user", parts: [{ text: "Candidate spoken answer:" }, { inlineData: { mimeType: audioObj.mime, data: b64 } }] };
      } else {
        return;
      }

      let reqHistory = lite4gHistory.slice(-4);
      while (reqHistory.length && reqHistory[0].role !== "user") reqHistory.shift();
      const reqContents = [...reqHistory, currentUserTurn];

      const sysText = `You are a sharp SBI PO Rapid-Fire Interviewer. Active topic: ${sc.prompt}. Give 1 brief reaction on clarity/logic + immediately ask 1 crisp rapid-fire follow-up question (MAX 40 words total, plain conversational text).`;

      for (const [model, lvl] of [["gemini-3.5-flash-lite", "MINIMAL"], ["gemini-3.6-flash", "MINIMAL"], ["gemini-4-hydrogen", "LOW"]]) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: sysText }] },
                contents: reqContents,
                generationConfig: { thinkingConfig: { thinkingLevel: lvl } }
              })
            }
          );
          if (!resp.ok) continue;
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = "", fullReply = "", firstSpoken = false, sentenceBuf = "";

          const processSseLine = (ln) => {
            if (!ln.startsWith("data:")) return;
            const jStr = ln.slice(5).trim();
            if (!jStr || jStr === "[DONE]") return;
            try {
              const obj = JSON.parse(jStr);
              const cparts = obj.candidates?.[0]?.content?.parts || [];
              const chunk = cparts.filter(p => p.text && !p.thought).map(p => p.text).join("");
              if (chunk) {
                fullReply += chunk; sentenceBuf += chunk; box.textContent += chunk;
                const matchSent = sentenceBuf.match(/^([\s\S]*?[.?!])\s+([\s\S]*)$/);
                if (matchSent) {
                  if (!firstSpoken) {
                    firstSpoken = true;
                    document.getElementById("drillTimerLine").textContent = `4G Lite replied in ${Math.round(performance.now() - t0)} ms (${model}:${lvl.toLowerCase()})`;
                    speakLocal(matchSent[1], null, true);
                  } else {
                    speakLocal(matchSent[1], null, false);
                  }
                  sentenceBuf = matchSent[2];
                }
              }
            } catch (e) {}
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            lines.forEach(processSseLine);
          }
          buf += decoder.decode();
          if (buf.trim()) buf.split("\n").forEach(processSseLine);

          if (sentenceBuf.trim()) speakLocal(sentenceBuf.trim(), null, !firstSpoken);
          if (fullReply.trim()) {
            lite4gHistory.push({ role: "user", parts: [{ text: compactUserText }] });
            lite4gHistory.push({ role: "model", parts: [{ text: fullReply.trim() }] });
            lite4gHistory = lite4gHistory.slice(-6);
            while (lite4gHistory.length && lite4gHistory[0].role !== "user") lite4gHistory.shift();
            box.textContent += "\n";
            return;
          }
        } catch (e) {}
      }
      box.textContent += "(4G Lite request failed — check API key or network)\n";
    }

    function ensurePlayCtx(sampleRate) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!playCtx || playCtx.state === "closed") {
        try { playCtx = new AC({ sampleRate }); }
        catch (e) { playCtx = new AC(); }
        nextPlayTime = 0;
      }
      if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
      return playCtx;
    }

    function playPcmChunkStream(b64, sampleRate) {
      if (!b64) return;
      try {
        const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const samples = Math.floor(raw.byteLength / 2);
        if (samples <= 0) return;
        const ctx = ensurePlayCtx(sampleRate);
        const view = new DataView(raw.buffer);
        const f32 = new Float32Array(samples);
        for (let i = 0; i < samples; i++) f32[i] = view.getInt16(i * 2, true) / 32768.0;
        const buf = ctx.createBuffer(1, samples, sampleRate);
        buf.copyToChannel(f32, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf; src.connect(ctx.destination);
        const now = ctx.currentTime;
        if (nextPlayTime < now + 0.04) nextPlayTime = now + 0.06;
        src.start(nextPlayTime);
        nextPlayTime += buf.duration;
        activePlayNodes.push(src);
        src.onended = () => { activePlayNodes = activePlayNodes.filter(n => n !== src); };
      } catch (e) {}
    }

    function clearPlayQueue() {
      activePlayNodes.forEach(n => { try { n.stop(); } catch (e) {} });
      activePlayNodes = []; nextPlayTime = 0;
    }

    function downsampleFloat32(f32, srcRate, dstRate) {
      if (!srcRate || srcRate === dstRate) return f32;
      const ratio = srcRate / dstRate;
      const outLen = Math.max(1, Math.floor(f32.length / ratio));
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        out[i] = (f32[idx] || 0) + ((f32[Math.min(idx + 1, f32.length - 1)] || 0) - (f32[idx] || 0)) * frac;
      }
      return out;
    }

    async function resolvePhonicToken() {
      const direct = safeGet(PHONIC_TOKEN_STORE, "").trim();
      if (direct) return direct;
      const minter = safeGet(PHONIC_MINTER_STORE, "").trim();
      if (!minter) return "";
      const resp = await fetch(minter, { method: "POST" });
      const data = await resp.json();
      return data.session_token || data.token || "";
    }

    let liveMsgQueue = Promise.resolve();
    function enqueueWsMsg(ev, handler) {
      liveMsgQueue = liveMsgQueue.then(async () => {
        const rawText = typeof ev.data === "string"
          ? ev.data
          : (ev.data instanceof Blob ? await ev.data.text() : new TextDecoder().decode(ev.data));
        handler(JSON.parse(rawText));
      }).catch(() => {});
    }

    async function startNeuralLiveSession() {
      const mode = document.getElementById("coachModeSelect").value;
      const box = document.getElementById("aiFeedbackBox");
      const status = document.getElementById("drillTimerLine");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      const initMode = document.getElementById("initiationToggle").checked;
      const g4Rate = Number(document.getElementById("g4SampleRateSelect").value || 16000);

      box.classList.remove("hidden");
      liveEngine = mode; livePttMuted = true; liveMsgQueue = Promise.resolve();
      ensurePlayCtx(mode === "phonic-11" ? 8000 : 24000);

      try {
        if (mode === "phonic-11") {
          const tok = await resolvePhonicToken();
          if (!tok) { box.textContent = "Missing Phonic session_token (or minter URL)."; return; }
          box.textContent = "Connecting to Phonic 1.1 (pcm_8000, push-to-talk)...";
          liveWs = new WebSocket(`wss://api.phonic.ai/v1/sts/ws?session_token=${encodeURIComponent(tok)}`);
          liveWs.onopen = async () => {
            try {
              liveWs.send(JSON.stringify({
                type: "config", model: "phonic-1.1", input_format: "pcm_8000", output_format: "pcm_8000", push_to_talk: true,
                system_prompt: `You are an SBI PO Interview panelist & coach. Open briefly with this prompt and evaluate clarity, hesitation, and structure in 1-2 crisp sentences: ${sc.prompt}`
              }));
              await initMicStreamer(8000);
              box.textContent = "Phonic 1.1 connected! Tap Push-to-Talk to speak.";
              refreshLiveCoachVisibility();
            } catch (err) {
              box.textContent = "Microphone init failed: " + err.message;
              closeLiveSession();
            }
          };
          liveWs.onmessage = ev => {
            enqueueWsMsg(ev, msg => {
              if (msg.type === "audio_chunk" && msg.audio) { playPcmChunkStream(msg.audio, 8000); if (msg.text) box.textContent += msg.text; }
              else if (msg.type === "user_finished_speaking") status.textContent = "Phonic 1.1 responding...";
              else if (msg.type === "assistant_finished_speaking") { box.textContent += "\n"; status.textContent = "Your turn — tap Push-to-Talk."; }
              else if (msg.type === "interrupted") clearPlayQueue();
              else if (msg.type === "error") box.textContent += `\nPhonic error: ${JSON.stringify(msg)}`;
            });
          };
        } else {
          const key = safeGet(BROWSER_KEY_STORE, "").trim();
          if (!key) return;
          box.textContent = `Connecting to gemini-4-live (v1beta, ${g4Rate}Hz, thinking=${initMode ? "MINIMAL" : "MEDIUM"})...`;
          liveWs = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`);
          liveWs.onopen = async () => {
            try {
              liveWs.send(JSON.stringify({
                setup: {
                  model: "models/gemini-4-live",
                  generationConfig: { responseModalities: ["AUDIO"], thinkingConfig: { thinkingLevel: initMode ? "MINIMAL" : "MEDIUM" } },
                  inputAudioTranscription: {},
                  outputAudioTranscription: {},
                  realtimeInputConfig: { automaticActivityDetection: { disabled: false, endOfSpeechSensitivity: "END_SENSITIVITY_HIGH", silenceDurationMs: initMode ? 350 : 600 } },
                  contextWindowCompression: { slidingWindow: {} },
                  systemInstruction: { parts: [{ text: `You are an SBI PO Rapid-Fire Interviewer & coach. Prompt: ${sc.prompt}. Wait for the candidate to speak first, then give sharp 1-2 sentence feedback + rapid follow-up.` }] }
                }
              }));
              await initMicStreamer(g4Rate);
              box.textContent = "Gemini 4 Live ready! Tap Push-to-Talk to speak.\n";
              refreshLiveCoachVisibility();
            } catch (err) {
              box.textContent = "Microphone init failed: " + err.message;
              closeLiveSession();
            }
          };
          liveWs.onmessage = ev => {
            enqueueWsMsg(ev, msg => {
              if (msg.serverContent?.interrupted) clearPlayQueue();
              const inTx = msg.serverContent?.inputTranscription?.text;
              if (inTx) box.textContent += inTx;
              const outTx = msg.serverContent?.outputTranscription?.text;
              if (outTx) box.textContent += outTx;
              const parts = msg.serverContent?.modelTurn?.parts || [];
              for (const p of parts) {
                if (p.inlineData?.data) playPcmChunkStream(p.inlineData.data, 24000);
                if (p.text && !p.thought) box.textContent += p.text;
              }
              const istat = msg.serverContent?.interactionStatus;
              if (istat === "IDLE" || (!istat && msg.serverContent?.turnComplete)) {
                if (msg.serverContent?.turnComplete) box.textContent += "\n";
                status.textContent = "Your turn — tap Push-to-Talk.";
              } else if (istat && istat !== "IDLE") {
                status.textContent = `Gemini 4 Live (${istat})...`;
              }
            });
          };
        }
        liveWs.onerror = () => { box.textContent += "\nWebSocket error (check network/key/token)."; };
        liveWs.onclose = () => closeLiveSession();
      } catch (err) { box.textContent = "Connection error: " + err.message; closeLiveSession(); }
    }

    async function initMicStreamer(targetSampleRate) {
      liveMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AC = window.AudioContext || window.webkitAudioContext;
      try { liveStreamCtx = new AC({ sampleRate: targetSampleRate }); }
      catch (e) { liveStreamCtx = new AC(); }
      if (liveStreamCtx.state === "suspended") await liveStreamCtx.resume().catch(() => {});
      const actualRate = liveStreamCtx.sampleRate || targetSampleRate;
      liveStreamSrc = liveStreamCtx.createMediaStreamSource(liveMicStream);
      liveStreamProc = liveStreamCtx.createScriptProcessor(4096, 1, 1);
      liveStreamGain = liveStreamCtx.createGain();
      liveStreamGain.gain.value = 0;
      liveStreamSrc.connect(liveStreamProc);
      liveStreamProc.connect(liveStreamGain);
      liveStreamGain.connect(liveStreamCtx.destination);
      liveStreamProc.onaudioprocess = e => {
        const outBuf = e.outputBuffer?.getChannelData?.(0);
        if (outBuf) outBuf.fill(0);
        if (livePttMuted || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
        const f32 = downsampleFloat32(e.inputBuffer.getChannelData(0), actualRate, targetSampleRate);
        const i16 = new Int16Array(f32.length);
        let peak = 0;
        for (let i = 0; i < f32.length; i++) {
          const s = Math.max(-1, Math.min(1, f32[i]));
          peak = Math.max(peak, Math.abs(s));
          i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        document.getElementById("micMeter").style.width = Math.min(100, Math.round(peak * 180)) + "%";
        const u8 = new Uint8Array(i16.buffer);
        let bin = "";
        for (let i = 0; i < u8.length; i += 8192) {
          bin += String.fromCharCode(...u8.subarray(i, i + 8192));
        }
        const b64 = btoa(bin);
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "audio_chunk", audio: b64 }));
        else liveWs.send(JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } } }));
      };
    }

    function toggleLivePushToTalk() {
      const btn = document.getElementById("livePttBtn"), status = document.getElementById("drillTimerLine");
      if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;
      if (playCtx && playCtx.state === "suspended") playCtx.resume().catch(() => {});
      if (liveStreamCtx && liveStreamCtx.state === "suspended") liveStreamCtx.resume().catch(() => {});
      if (livePttMuted) {
        clearPlayQueue(); livePttMuted = false; btn.textContent = "⏹ Done Speaking (Send)";
        status.textContent = "Streaming live audio... tap Done when finished.";
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "unmute" }));
      } else {
        livePttMuted = true; document.getElementById("micMeter").style.width = "0%";
        btn.textContent = "🎙️ Push-to-Talk (Speak)"; status.textContent = "Waiting for reply...";
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "mute" }));
        else liveWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      }
    }

    function closeLiveSession() {
      livePttMuted = true; clearPlayQueue(); liveMsgQueue = Promise.resolve();
      try { if (liveStreamProc) liveStreamProc.disconnect(); } catch (e) {}
      try { if (liveStreamGain) liveStreamGain.disconnect(); } catch (e) {}
      try { if (liveStreamSrc) liveStreamSrc.disconnect(); } catch (e) {}
      try { if (liveMicStream) liveMicStream.getTracks().forEach(t => t.stop()); } catch (e) {}
      try { if (liveStreamCtx) liveStreamCtx.close(); } catch (e) {}
      liveStreamProc = liveStreamGain = liveStreamSrc = liveMicStream = liveStreamCtx = null;
      if (liveWs) { try { liveWs.close(); } catch (e) {} liveWs = null; }
      document.getElementById("micMeter").style.width = "0%";
      if (audioUIInited) refreshLiveCoachVisibility();
    }

    window.logPracticeScore = function(score) {
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Initiation Drill" };
      const logs = getSpeakLogs();
      logs.unshift({ date: new Date().toISOString().slice(0, 10), topic: sc.title, score, delay: lastStartDelaySec, duration: lastDurationSec });
      saveSpeakLogs(logs); renderSpeakingStats();
      document.getElementById("drillTimerLine").textContent = `Logged confidence ${score}/5!`;
    };

    function getSelectedUrls() {
      const urls = [];
      DATA.packs.forEach(p => {
        if (!selectedPacks.has(p.name)) return;
        if ((p.urls.length > MAX_URLS || (p.kind === "subtopic" && p.urls.length > 4)) && p.index_urls && p.index_urls.length) {
          urls.push(...p.index_urls);
        } else {
          urls.push(...p.urls);
        }
      });
      selectedExtraUrls.forEach(u => urls.push(u));
      return Array.from(new Set(urls));
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar"), info = document.getElementById("mixInfo");
      const urls = getSelectedUrls();
      if (!selectedPacks.size && !selectedExtraUrls.size) { bar.classList.remove("show"); return; }
      bar.classList.add("show");
      info.className = "bar-info" + (urls.length > MAX_URLS ? " over" : "");
      info.textContent = urls.length > MAX_URLS
        ? `${urls.length} URLs (over ${MAX_URLS}-URL limit!)`
        : `${urls.length} / ${MAX_URLS} URLs selected`;
    }

    function clearMix() {
      selectedPacks.clear();
      selectedExtraUrls.clear();
      renderList();
      document.querySelectorAll("#docSearchRoot .card[data-extra-url]").forEach(card => {
        card.classList.remove("selected");
        const sb = card.querySelector(".sel-btn");
        if (sb) { sb.classList.remove("on"); sb.textContent = "+"; }
      });
      updateMixBar();
    }

    function copyMix() {
      const urls = getSelectedUrls();
      if (!urls.length) return;
      const isIdx = u => /\/[^/]+-index(?:-p\d+)?\.md$/i.test(u);
      const hasIndex = urls.some(isIdx);
      const allIndex = urls.every(isIdx);
      const suffix = allIndex
        ? TOPIC_INDEX_LINE
        : (hasIndex
          ? "Note: Some URLs above are Topic Index files; read direct content URLs via URL context and list relevant Part URLs from the index(es).\n" + PROMPT_LINE
          : PROMPT_LINE);
      copyText(urls.join("\n") + "\n\n" + suffix, document.getElementById("copyMixBtn"));
    }

    document.getElementById("searchKeyChip").onclick = () => {
      const box = document.getElementById("searchKeyPrompt");
      box.classList.toggle("hidden");
      if (!box.classList.contains("hidden")) {
        updateSearchKeyUi();
        document.getElementById("searchInlineKeyInput").focus();
      }
    };
    document.getElementById("searchInlineKeyHideBtn").onclick = () => {
      pendingActionAfterKey = null;
      document.getElementById("searchKeyPrompt").classList.add("hidden");
    };
    document.getElementById("searchInlineKeySaveBtn").onclick = () => {
      const ok = saveSharedGeminiKey(
        document.getElementById("searchInlineKeyInput").value,
        document.getElementById("searchInlineKeySaveBtn")
      );
      if (ok) {
        document.getElementById("searchKeyPrompt").classList.add("hidden");
        const fn = pendingActionAfterKey;
        pendingActionAfterKey = null;
        if (fn) fn();
        else if (activeDocQuery.trim()) runHybridSearch(true);
      }
    };

    let searchDebounce = null;
    document.getElementById("searchBox").addEventListener("input", e => { activeQuery = e.target.value; renderList(); });
    document.getElementById("semanticSearchBox").addEventListener("input", e => { activeSemQuery = e.target.value; renderSemantic(); });
    document.getElementById("docSearchBox").addEventListener("input", e => {
      activeDocQuery = e.target.value;
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => runHybridSearch(false), 120);
    });
    document.getElementById("docSearchBox").addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (!safeGet(BROWSER_KEY_STORE, "").trim() && activeDocQuery.trim()) {
          pendingActionAfterKey = () => runHybridSearch(true);
        }
        runHybridSearch(true);
      }
    });
    document.getElementById("deepSearchBtn").onclick = () => {
      if (!safeGet(BROWSER_KEY_STORE, "").trim() && activeDocQuery.trim()) {
        pendingActionAfterKey = () => runHybridSearch(true);
      }
      runHybridSearch(true);
    };
    document.getElementById("photoSearchBtn").onclick = () => document.getElementById("photoSearchInput").click();
    document.getElementById("photoSearchInput").onchange = async ev => {
      const f = ev.target.files?.[0];
      if (!f) return;
      const photoObj = await resizeImageToBase64(f, 1024);
      ev.target.value = "";
      if (!safeGet(BROWSER_KEY_STORE, "").trim()) {
        document.getElementById("searchKeyPrompt").classList.remove("hidden");
        document.getElementById("searchStatusLine").textContent = "Paste your local Gemini Key above to run 📷 Photo Search.";
        pendingActionAfterKey = () => runHybridSearch(true, photoObj);
        return;
      }
      runHybridSearch(true, photoObj);
    };

    renderQuick();
    renderExamTabs();
    renderTabs();
    renderList();
    renderSemantic();
    renderJourney();
    updateSearchKeyUi();
  </script>
</body>
</html>
"""


def build_one_tap_html(
    packs: list[dict],
    topics: list[dict],
    exams: list[str],
    quick_urls: dict,
    subjects: list[dict],
    semantic_clusters: list[dict],
    journey: dict,
    audio_manifest: dict,
    interview_scenarios: list[dict],
    sidx_shards: list[dict],
) -> None:
    build_id = NOW_UTC.strftime("%Y%m%d%H%M%S")
    payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "build_id": build_id,
        "max_urls": MAX_URLS_PER_PROMPT,
        "exams": exams,
        "quick": quick_urls,
        "subjects": subjects,
        "topics": topics,
        "packs": packs,
        "semantic_clusters": semantic_clusters,
        "journey": journey,
        "audio": audio_manifest,
        "interview_scenarios": interview_scenarios,
        "sidx_shards": [
            {"id": sh.get("id", ""), "label": sh["label"], "range": sh["range"], "kb": sh["kb"], "url": sh["url"]}
            for sh in sidx_shards
        ],
    }
    safe_json = (
        json.dumps(payload, ensure_ascii=False)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )
    html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)
    (OUT_DIR / "packs.html").write_text(html_out, encoding="utf-8")
    Path("index.html").write_text(html_out, encoding="utf-8")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for d in (TOPICS_DIR, PACKS_DIR, SEMANTIC_DIR, SIDX_DIR, IDX_DIR, VECS_DIR):
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    chats_journal = load_all_journal_chats()
    graph = load_json_safe(GRAPH_PATH, {"docs": {}, "clusters": [], "neighbors": {}, "duplicates": []})
    audio_manifest = load_json_safe(
        AUDIO_MANIFEST_PATH if AUDIO_MANIFEST_PATH.exists() else AUDIO_MANIFEST_TRACKER,
        {"tracks": []},
    )
    if isinstance(audio_manifest, dict) and isinstance(audio_manifest.get("tracks"), list):
        audio_manifest = {
            **audio_manifest,
            "tracks": [
                {
                    **tr,
                    "raw_url": encode_url_if_needed(tr.get("raw_url", "")) if tr.get("raw_url") else "",
                }
                for tr in audio_manifest["tracks"]
                if isinstance(tr, dict)
            ],
        }
    packs_cfg = load_json_safe(PACKS_CONFIG, {})
    recent_dates = get_git_recent_dates(RECENT_DAYS)
    git_created = get_git_created_timestamps()
    vecs_256, unit_meta = load_sharded_mrl256_vectors()

    hot_core_items: list[dict] = []
    recent_docs: list[dict] = []
    distilled_by_source: dict[str, dict] = {}
    distilled_doc_to_source: dict[str, str] = {}
    distilled_by_topic: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    topic_labels: dict[tuple[str, str, str], str] = {}
    raw_sources_by_topic: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    topic_mastery_map: dict[tuple[str, str, str], tuple[str, str]] = {}
    canonical_t_slug_for: dict[tuple[str, str, str], str] = {}
    kb_pattern_meta: dict[str, tuple[str, int]] = {}
    exams_seen: set[str] = {DEFAULT_EXAM}
    all_raw_items: list[dict] = []
    raw_doc_entries: list[dict] = []

    auto_packs: dict[str, list[dict]] = {}
    auto_pack_meta: dict[str, dict] = {}
    subject_seen: dict[str, str] = {slug: label for slug, label in CORE_SUBJECTS}

    def add_to_pack(
        pack_name: str,
        item: dict,
        kind: str,
        title: str,
        subj_slug: str,
        subj_label: str,
        sort_key: str,
        exam: str = DEFAULT_EXAM,
        topic_slug: str = "",
        topic_key: str = "",
        source_subject: str | None = None,
    ) -> None:
        auto_packs.setdefault(pack_name, []).append(item)
        if pack_name not in auto_pack_meta:
            auto_pack_meta[pack_name] = {
                "kind": kind,
                "title": title,
                "exam": exam,
                "subject": subj_slug,
                "subject_slug": subj_slug,
                "source_subject": source_subject or subj_slug,
                "subject_label": subj_label,
                "topic_slug": topic_slug,
                "topic_key": topic_key,
                "sort_key": sort_key,
            }
        else:
            cur = auto_pack_meta[pack_name]
            if cur.get("topic_key") and cur.get("topic_key") != topic_key:
                cur["topic_slug"] = ""
                cur["topic_key"] = ""
            if cur.get("exam") and cur.get("exam") != exam and kind == "distilled":
                cur["exam"] = DEFAULT_EXAM
        subject_seen[subj_slug] = subj_label

    # 1. Distilled knowledge cards (<=4.5KB L2 Digests + KB Examiner Patterns)
    if Path("distilled").exists():
        for path in sorted(Path("distilled").rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or any(pt.startswith(".") for pt in path.parts):
                continue
            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue

            source_m = re.search(r"<!--\s*source-(?:path|segment):\s*(.+?)(?=\s*\|\s*|\s*-->|\r?\n|$)", raw_text)
            src_rel = source_m.group(1).strip().replace("\\", "/") if source_m else ""
            if src_rel.startswith("./"):
                src_rel = src_rel[2:]
            if src_rel:
                distilled_doc_to_source[path.as_posix()] = src_rel

            ch_m = re.search(r"\|\s*chapter:\s*(\d+)", raw_text[:500])
            ch_num_meta = int(ch_m.group(1)) if ch_m else 0
            is_kb_pat = "pattern-analysis" in raw_text[:500]
            is_archive_part = " - Part " in path.stem and "<!-- source-segment:" in raw_text[:500]

            clean_body = re.sub(r"<!--\s*source-(?:path|segment):[^>]+-->\s*", "", raw_text)
            clean_body = re.sub(
                rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                "\n",
                clean_body,
            ).strip()
            info = extract_doc_info(path, clean_body, fallback_title=path.stem)
            rel_parts = path.relative_to("distilled").parts

            if len(rel_parts) >= 2 and rel_parts[0] == "kb":
                if src_rel:
                    exam, subj_slug, subj_label, _, _ = infer_exam_subject_topic(
                        Path(src_rel), info["title"], "kb" if src_rel.startswith("kb/") else "chats"
                    )
                else:
                    exam, subj_slug, subj_label = DEFAULT_EXAM, "general-awareness", "General Awareness"
                cr_ts = git_created.get(path, path.stat().st_mtime)
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "part_idx": 0,
                    "created_ts": cr_ts,
                    "exam": exam,
                    "source_subject": subj_slug,
                    "topic_slug": "kb-patterns",
                    "topic_label": "KB Examiner Patterns",
                    "title": info["title"],
                    "chapter_num": ch_num_meta,
                    "chapter_name": info["title"],
                    "is_kb_pattern": is_kb_pat,
                    "updated_date": info["updated_date"] or TODAY,
                    "questions": [],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "bold_terms": info["bold_terms"],
                    "preview": info["preview"],
                    "body_bytes": utf8_len(clean_body),
                }
                if is_kb_pat and src_rel and ch_num_meta > 0:
                    kb_pattern_meta[path.as_posix()] = (src_rel, ch_num_meta)
                add_to_pack(
                    "distilled-kb-patterns", item, "distilled", "KB Examiner Pattern Analyses (Pre-Cached)",
                    "distilled", "Distilled", "00-distilled-00a-kb", exam=exam, source_subject=subj_slug,
                )
                add_to_pack(
                    "distilled-all", item, "distilled", "All Distilled Knowledge (All Subjects)",
                    "distilled", "Distilled", "00-distilled-00", exam=exam, source_subject="distilled",
                )
                continue

            jrec = chats_journal.get(src_rel, {}) if src_rel else {}
            if jrec:
                exam = sanitize_slug(jrec.get("exam") or DEFAULT_EXAM)
                subj_slug, subj_label = normalize_subject(jrec.get("subject", "miscellaneous"))
                t_slug = short_slug(jrec.get("topic_slug") or info["title"], 36)
                t_label = jrec.get("topic_label") or prettify_label(t_slug)
            else:
                exam, subj_slug, subj_label, t_slug, t_label = infer_exam_subject_topic(
                    Path(src_rel) if src_rel else path, info["title"], "chats" if src_rel else "distilled"
                )
                t_slug = short_slug(t_slug, 36)

            exams_seen.add(exam)
            c_tuple = (exam, subj_slug, canonical_topic_key(t_slug))
            cr_ts = git_created.get(Path(src_rel), git_created.get(path, path.stat().st_mtime)) if src_rel else git_created.get(path, path.stat().st_mtime)
            item = {
                "path": path,
                "body": clean_body,
                "part_label": "",
                "part_idx": 0,
                "created_ts": cr_ts,
                "exam": exam,
                "source_subject": subj_slug,
                "topic_slug": t_slug,
                "topic_label": t_label,
                "title": info["title"],
                "updated_date": info["updated_date"],
                "questions": [],
                "prompts": info["prompts"],
                "sections": info["sections"],
                "bold_terms": info["bold_terms"],
                "preview": info["preview"],
                "body_bytes": utf8_len(clean_body),
                "is_l2_digest": not is_archive_part,
            }
            if src_rel and not is_archive_part:
                distilled_by_source[src_rel] = item
                distilled_by_topic[c_tuple].append(item)
                topic_labels.setdefault(c_tuple, t_label)

            if not is_archive_part:
                add_to_pack(
                    "distilled-all", item, "distilled", "All Distilled Digests (All Subjects)",
                    "distilled", "Distilled", "00-distilled-00", exam=exam, source_subject="distilled",
                )
                add_to_pack(
                    f"distilled-{subj_slug}", item, "distilled", f"Distilled — {subj_label}",
                    "distilled", "Distilled", f"00-distilled-01-{subj_slug}", exam=exam, source_subject=subj_slug,
                )

    # 2. Discover raw core/, chats/, kb/ ("core" runs first so L1 mastery anchors canonical topic slugs)
    daily_deck_resolved = DAILY_DECK_PATH.resolve() if DAILY_DECK_PATH.exists() else None
    for folder in ("core", "chats", "kb"):
        root_dir = Path(folder)
        if not root_dir.exists():
            continue
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or any(pt.startswith(".") for pt in path.parts):
                continue
            if path.name.lower() == "readme.md":
                continue
            if daily_deck_resolved and path.resolve() == daily_deck_resolved:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue

            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            if not body:
                continue

            parts = path.parts
            is_topic_mastery = len(parts) >= 3 and parts[0] == "core" and parts[1] == "topic-mastery"
            is_hot = (
                not is_topic_mastery
                and (
                    meta.get("tier") == "hot"
                    or (len(parts) >= 2 and parts[0] == "core")
                    or (len(parts) >= 3 and parts[0] == "kb" and parts[1] == "core")
                )
            )
            compacted_body = compact_outside_fences(body)
            body_bytes = utf8_len(compacted_body)

            prelim_info = extract_doc_info(path, body, fallback_title=path.stem)
            allow_chapter_split = (
                not is_hot
                and not is_topic_mastery
                and not prelim_info["is_chat"]
                and body_bytes > MAX_PART_BYTES
            )
            known_chapters = extract_toc_chapters(compacted_body) if allow_chapter_split else []
            info = extract_doc_info(path, body, fallback_title=path.stem, known_chapters=known_chapters) if known_chapters else prelim_info

            rel_str = path.as_posix()
            jrec = chats_journal.get(rel_str, {})
            if is_topic_mastery:
                exam, subj_slug, t_slug, t_label = parse_topic_mastery_path(path)
                _, subj_label = normalize_subject(subj_slug)
            elif jrec:
                exam = sanitize_slug(jrec.get("exam") or DEFAULT_EXAM)
                subj_slug, subj_label = normalize_subject(jrec.get("subject", "miscellaneous"))
                t_slug = short_slug(jrec.get("topic_slug") or info["title"], 36)
                t_label = jrec.get("topic_label") or prettify_label(t_slug)
            else:
                exam, subj_slug, subj_label, t_slug, t_label = infer_exam_subject_topic(path, info["title"], folder, meta)
                t_slug = short_slug(t_slug, 36)

            exams_seen.add(exam)
            c_tuple = (exam, subj_slug, canonical_topic_key(t_slug))

            upd_d = info["updated_date"]
            git_d = recent_dates.get(path)
            sort_d = max(upd_d, git_d) if (upd_d and git_d) else (upd_d or git_d or date.min)
            cr_ts = git_created.get(path, path.stat().st_mtime)

            if (
                not is_hot
                and not is_topic_mastery
                and (upd_d or path in recent_dates)
                and (sort_d == date.min or (TODAY - sort_d).days <= RECENT_DAYS)
                and subj_slug not in EXCLUDED_HOT_SUBJECTS
            ):
                recent_docs.append({
                    "path": path,
                    "title": info["title"],
                    "body": compacted_body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                })

            if not is_hot and known_chapters:
                doc_items = []
                ch_chunks = split_compendium_by_chapters(compacted_body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_text = ch["text"]
                    ch_info = extract_doc_info(path, part_text, fallback_title=info["title"], known_chapters=known_chapters)
                    doc_items.append({
                        "path": path,
                        "body": part_text,
                        "part_label": f"[Part {idx}/{total_parts} · {ch['title']}]",
                        "part_idx": idx,
                        "total_parts": total_parts,
                        "frac_start": ch["frac_start"],
                        "frac_end": ch["frac_end"],
                        "created_ts": cr_ts,
                        "exam": exam,
                        "source_subject": subj_slug,
                        "topic_slug": t_slug,
                        "topic_label": t_label,
                        "title": info["title"],
                        "updated_date": info["updated_date"],
                        "questions": ch["questions"],
                        "prompts": ch_info["prompts"],
                        "sections": ch_info["sections"] or [ch["title"]],
                        "bold_terms": ch_info["bold_terms"],
                        "preview": ch_info["preview"],
                        "chapter_num": ch["num"],
                        "chapter_name": ch["raw_name"],
                        "is_compendium": True,
                        "is_topic_mastery": False,
                    })
            else:
                rich_chunks = split_plain_large_body_rich(compacted_body, MAX_PART_BYTES - 1500)
                total_parts = len(rich_chunks)
                doc_items = []
                for idx, ch in enumerate(rich_chunks, start=1):
                    c_info = info if total_parts == 1 else extract_doc_info(path, ch["text"], fallback_title=info["title"])
                    doc_items.append({
                        "path": path,
                        "body": ch["text"],
                        "part_label": f"[Part {idx}/{total_parts}]" if total_parts > 1 else
                     "part_label": f"[Part {idx}/{total_parts}]" if total_parts > 1 else "",
                        "part_idx": idx,
                        "total_parts": total_parts,
                        "turn_start": ch["turn_start"],
                        "turn_end": ch["turn_end"],
                        "frac_start": ch["frac_start"],
                        "frac_end": ch["frac_end"],
                        "created_ts": cr_ts,
                        "exam": exam,
                        "source_subject": subj_slug,
                        "topic_slug": t_slug,
                        "topic_label": t_label,
                        "title": info["title"],
                        "updated_date": sort_d if sort_d != date.min else (TODAY if is_topic_mastery else None),
                        "questions": ch["questions"],
                        "prompts": c_info["prompts"],
                        "sections": c_info["sections"],
                        "bold_terms": c_info["bold_terms"],
                        "preview": c_info["preview"],
                        "is_compendium": False,
                        "is_topic_mastery": is_topic_mastery,
                    })

            if is_hot:
                hot_core_items.extend(doc_items)
                continue

            if is_topic_mastery:
                canon_t_slug = canonical_t_slug_for.setdefault(c_tuple, t_slug)
                topic_labels[c_tuple] = t_label
                rank = subject_rank_prefix(subj_slug)
                tkey = f"{exam}/{subj_slug}/{canon_t_slug}"
                pname = short_slug(f"mastery-{exam}-{subj_slug}-{canon_t_slug}", 55)
                topic_mastery_map[c_tuple] = (rel_str, pname)
                for it in doc_items:
                    it["topic_slug"] = canon_t_slug
                    it["topic_label"] = t_label
                    add_to_pack(
                        pname, it, "topic_rollup", f"{subj_label} -> {t_label} (L1 Cognitive Mastery)",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-000-{canon_t_slug}",
                        exam=exam, topic_slug=canon_t_slug, topic_key=tkey, source_subject=subj_slug,
                    )
                continue

            if not known_chapters:
                canon_t_slug = canonical_t_slug_for.setdefault(c_tuple, t_slug)
                canon_t_label = topic_labels.setdefault(c_tuple, t_label)
                for it in doc_items:
                    it["topic_slug"] = canon_t_slug
                    it["topic_label"] = canon_t_label
            else:
                canon_t_slug = t_slug
                canon_t_label = t_label

            all_raw_items.extend(doc_items)
            raw_doc_entries.append({
                "path": path,
                "rel_path": rel_str,
                "exam": exam,
                "subj_slug": subj_slug,
                "subj_label": subj_label,
                "c_tuple": c_tuple,
                "t_slug": canon_t_slug,
                "t_label": canon_t_label,
                "title": info["title"],
                "body_bytes": body_bytes,
                "created_ts": cr_ts,
                "known_chapters": known_chapters,
                "doc_items": doc_items,
            })

            if not known_chapters and parts[0] in {"chats", "kb"} and subj_slug not in EXCLUDED_HOT_SUBJECTS:
                raw_sources_by_topic[c_tuple].append({
                    "rel_path": rel_str,
                    "created_ts": cr_ts,
                    "title": info["title"],
                    "bytes": body_bytes,
                    "parts": len(doc_items),
                })

    study_topic_keys = {
        k for k in set(raw_sources_by_topic.keys()) | set(topic_mastery_map.keys()) | set(distilled_by_topic.keys())
        if k[1] not in EXCLUDED_HOT_SUBJECTS and (
            len(raw_sources_by_topic.get(k, [])) >= 2
            or k in topic_mastery_map
            or sum(x["parts"] for x in raw_sources_by_topic.get(k, [])) >= 3
        )
    }

    for entry in raw_doc_entries:
        exam, subj_slug, subj_label = entry["exam"], entry["subj_slug"], entry["subj_label"]
        t_slug, t_label = entry["t_slug"], entry["t_label"]
        tkey = f"{exam}/{subj_slug}/{t_slug}"
        rank = subject_rank_prefix(subj_slug)
        doc_items = entry["doc_items"]

        if entry["known_chapters"]:
            book_prefix = f"{short_slug(entry['path'].stem, 12)}-{sha1_short(entry['rel_path'])}"
            chapters_grouped: dict[tuple[int, str], list[dict]] = defaultdict(list)
            for it in doc_items:
                chapters_grouped[(it.get("chapter_num", 0), it.get("chapter_name", "Overview"))].append(it)
            for (c_num, c_name), c_items in chapters_grouped.items():
                c_slug = make_chapter_slug(c_num, c_name) if c_num > 0 else "ch00-toc"
                c_title = f"{c_num}. {c_name}" if c_num > 0 else "Table of Contents"
                sub_pack = f"{book_prefix}-{c_slug}"
                for it in c_items:
                    add_to_pack(
                        sub_pack, it, "subtopic", f"{subj_label} -> {entry['title']} -> {c_title}",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-02-{book_prefix}-{c_num:02d}",
                        exam=exam, topic_slug=t_slug, topic_key=tkey,
                    )
        else:
            is_multi_topic = entry["c_tuple"] in study_topic_keys
            if len(doc_items) <= MEGA_SESSION_RAW_PARTS and not is_multi_topic:
                subj_pack = f"{exam}-{subj_slug}" if exam != DEFAULT_EXAM else subj_slug
                for it in doc_items:
                    add_to_pack(
                        subj_pack, it, "subject", f"{subj_label} (Short Chats · Oldest-First)",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-00",
                        exam=exam, topic_slug=t_slug, topic_key=tkey,
                    )
            if len(doc_items) > 1 or is_multi_topic or entry["body_bytes"] > MAX_PART_BYTES:
                sub_pack = f"chat-{short_slug(entry['path'].stem, 31)}-{sha1_short(entry['rel_path'])}"
                for it in doc_items:
                    add_to_pack(
                        sub_pack, it, "subtopic", f"{entry['title']}",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-01-{t_slug}-{sub_pack}",
                        exam=exam, topic_slug=t_slug, topic_key=tkey,
                    )

    l2_digest_pack_names: dict[tuple[str, str, str], str] = {}
    for t_tuple in sorted(study_topic_keys):
        exam, subj_slug, c_key = t_tuple
        d_items = distilled_by_topic.get(t_tuple, [])
        if not d_items:
            continue
        canon_slug = canonical_t_slug_for.get(t_tuple) or d_items[0].get("topic_slug") or c_key
        t_label = topic_labels.get(t_tuple, prettify_label(canon_slug))
        _, subj_label = normalize_subject(subj_slug)
        digest_pack = short_slug(f"topic-{exam}-{subj_slug}-{canon_slug}-digest", 56)
        l2_digest_pack_names[t_tuple] = digest_pack
        rank = subject_rank_prefix(subj_slug)
        tkey = f"{exam}/{subj_slug}/{canon_slug}"
        for it in d_items:
            it["topic_slug"] = canon_slug
            it["topic_label"] = t_label
            add_to_pack(
                digest_pack, it, "topic_rollup", f"{subj_label} -> {t_label} (L2 All Sessions Digest)",
                subj_slug, subj_label, f"{rank}-{subj_slug}-00a-{canon_slug}",
                exam=exam, topic_slug=canon_slug, topic_key=tkey, source_subject=subj_slug,
            )

    if isinstance(packs_cfg, dict):
        for raw_name, patterns in packs_cfg.items():
            if not isinstance(patterns, list) or not patterns:
                continue
            pname = f"custom-{short_slug(raw_name, 31)}-{sha1_short(str(raw_name))}"
            matched = [it for it in all_raw_items if any(fnmatch(it["path"].as_posix(), pat) for pat in patterns)]
            if matched:
                auto_packs[pname] = matched
                auto_pack_meta[pname] = {
                    "kind": "custom", "title": f"Custom: {raw_name}", "exam": DEFAULT_EXAM,
                    "subject": "custom", "subject_slug": "custom", "source_subject": "custom",
                    "subject_label": "Custom Combos", "topic_slug": "", "topic_key": "", "sort_key": f"99-{pname}",
                }
                subject_seen["custom"] = "Custom Combos"

    hot_core_urls = write_hot_core_bundles(hot_core_items)
    (
        pack_urls,
        pack_index_urls,
        doc_to_pack_urls,
        pack_related_urls,
        part_records_by_doc,
        all_pack_part_records,
    ) = write_static_packs(auto_packs, auto_pack_meta, graph, chats_journal=chats_journal)

    kb_pattern_by_doc_ch: dict[tuple[str, int], str] = {}
    for pat_rel, (src_rel, ch_n) in kb_pattern_meta.items():
        pat_recs = part_records_by_doc.get(pat_rel, [])
        pref = [r["url"] for r in pat_recs if r.get("pack_name") == "distilled-kb-patterns"] or doc_to_pack_urls.get(pat_rel, [])
        if pref:
            kb_pattern_by_doc_ch[(src_rel, ch_n)] = pref[0]

    distilled_pack_urls_by_doc: dict[str, str] = {}
    for src_rel, d_item in distilled_by_source.items():
        d_path_str = d_item["path"].as_posix()
        d_recs = part_records_by_doc.get(d_path_str, [])
        pref = [r["url"] for r in d_recs if r.get("kind") == "topic_rollup"] or [
            r["url"] for r in d_recs if r.get("pack_name", "").startswith("distilled-") and r["pack_name"] != "distilled-all"
        ]
        if pref:
            distilled_pack_urls_by_doc[src_rel] = pref[0]

    inject_links_into_distilled(graph, doc_to_pack_urls, part_records_by_doc, chats_journal=chats_journal)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, part_records_by_doc, chats_journal)

    index_units = build_index_units(
        all_pack_part_records, chats_journal, graph, hot_core_urls, semantic_clusters, distilled_doc_to_source
    )

    topic_cards: list[dict] = []
    for t_tuple in sorted(study_topic_keys):
        exam, subj_slug, c_key = t_tuple
        canon_slug = canonical_t_slug_for.get(t_tuple) or (
            distilled_by_topic[t_tuple][0].get("topic_slug") if distilled_by_topic.get(t_tuple) else c_key
        )
        tkey = f"{exam}/{subj_slug}/{canon_slug}"
        t_label = topic_labels.get(t_tuple, prettify_label(canon_slug))
        _, subj_label = normalize_subject(subj_slug)
        raw_srcs = sorted(raw_sources_by_topic.get(t_tuple, []), key=lambda x: (x["created_ts"], x["rel_path"]))

        l1_rel, l1_pname = topic_mastery_map.get(t_tuple, ("", ""))
        l1_url = (pack_urls.get(l1_pname) or [""])[0] if l1_pname else ""
        l2_pname = l2_digest_pack_names.get(t_tuple, "")
        l2_urls = pack_urls.get(l2_pname, []) if l2_pname else []

        tail_urls: list[str] = []
        if raw_srcs:
            latest_rel = raw_srcs[-1]["rel_path"]
            lat_all = part_records_by_doc.get(latest_rel, [])
            lat_sub = [r for r in lat_all if r.get("kind") == "subtopic"] or lat_all
            lat_recs = sorted(lat_sub, key=lambda r: int(r.get("part_idx", 1)))
            tail_urls = list(dict.fromkeys(r["url"] for r in lat_recs))[-2:]

        sister_urls: list[str] = []
        if l1_rel:
            for nb in (graph.get("neighbors", {}).get(l1_rel) or [])[:2]:
                if nb.get("doc_type") == "topic_mastery" and nb.get("score", 0) >= 0.72:
                    u_nb = resolve_pack_url(
                        nb["doc_id"],
                        nb.get("matched_unit_id", ""),
                        nb.get("matched_label", ""),
                        doc_to_pack_urls,
                        part_records_by_doc,
                        chats_journal=chats_journal,
                    )
                    if u_nb:
                        sister_urls.append(u_nb)
                        break

        resume_urls = list(dict.fromkeys(hot_core_urls[:1] + ([l1_url] if l1_url else l2_urls[:2]) + tail_urls + sister_urls))[:6]
        total_bytes = sum(x["bytes"] for x in raw_srcs)
        total_parts = sum(x["parts"] for x in raw_srcs)

        topic_cards.append({
            "topic_key": tkey,
            "exam": exam,
            "subject": subj_slug,
            "subject_label": subj_label,
            "topic_slug": canon_slug,
            "title": t_label,
            "sessions_count": len(raw_srcs),
            "parts_count": total_parts,
            "est_tokens_k": max(1, round(total_bytes / 3800.0)) if total_bytes else 0,
            "l1_rel_path": l1_rel,
            "l1_url": l1_url,
            "l2_urls": l2_urls,
            "raw_index_urls": [],
            "resume_urls": resume_urls,
        })

    topic_raw_idx_urls = write_topic_raw_indexes(topic_cards, index_units)
    for tc in topic_cards:
        tc["raw_index_urls"] = topic_raw_idx_urls.get(tc["topic_key"], [])

    sidx_root_url, sidx_shards = build_sidx(
        index_units, hot_core_urls, semantic_clusters, pack_index_urls, distilled_pack_urls_by_doc, topic_cards
    )
    write_2level_llms_index(
        topic_cards, hot_core_urls, semantic_clusters, sidx_root_url, pack_urls, auto_pack_meta
    )
    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    list_lines = [f"# Static Pack Manifest ({REPO}) · <=30 KB/URL · Oldest-First", ""]
    by_subj_lines: dict[str, list[str]] = {}
    sorted_pack_names = sorted(pack_urls.keys(), key=lambda n: auto_pack_meta[n]["sort_key"])
    for pname in sorted_pack_names:
        meta = auto_pack_meta[pname]
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        entry = [f"## {pname} ({meta['title']} | {len(urls)} part(s))"]
        if idx_urls:
            entry.append(f"- Topic Index: {' | '.join(idx_urls)}")
        entry.extend(f"- {u}" for u in urls)
        entry.append("")
        list_lines.extend(entry)
        by_subj_lines.setdefault(meta["subject_slug"], []).extend(entry)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(list_lines), encoding="utf-8")
    for s_slug, lines in by_subj_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text(
            f"# Subject Pack List: {s_slug} (<=30 KB · Oldest-First)\n\n" + "\n".join(lines),
            encoding="utf-8",
        )

    tc_by_key = {t["topic_key"]: t for t in topic_cards}
    packs_payload = []
    for pname in sorted_pack_names:
        meta = auto_pack_meta[pname]
        items = auto_packs[pname]
        total_kb = sum(utf8_len(it["body"]) for it in items) / 1024.0
        files = sorted({it["path"].as_posix() for it in items})
        file_titles = list(dict.fromkeys(it.get("title", it["path"].stem) for it in sort_items_oldest_first(items)))
        tkey = meta.get("topic_key", "")
        tc_match = tc_by_key.get(tkey)
        packs_payload.append({
            "name": pname,
            "title": meta["title"],
            "kind": meta["kind"],
            "exam": meta.get("exam", DEFAULT_EXAM),
            "subject": meta["subject_slug"],
            "source_subject": meta.get("source_subject", meta["subject_slug"]),
            "subject_label": meta["subject_label"],
            "topic_key": tkey,
            "urls": pack_urls[pname],
            "index_urls": pack_index_urls.get(pname, []),
            "resume_urls": tc_match["resume_urls"] if (tc_match and meta["kind"] == "topic_rollup") else [],
            "related": pack_related_urls.get(pname, []),
            "kb": total_kb,
            "files": files,
            "file_titles": file_titles,
        })

    subjects_list = [{"slug": slug, "label": subject_seen[slug]} for slug, _ in CORE_SUBJECTS if slug in subject_seen]
    for slug in sorted(subject_seen.keys()):
        if slug not in SUBJECT_RANK and slug != "custom":
            subjects_list.append({"slug": slug, "label": subject_seen[slug]})
    if "custom" in subject_seen:
        subjects_list.append({"slug": "custom", "label": subject_seen["custom"]})

    distilled_all_first = (pack_urls.get("distilled-all") or [hot_core_urls[0]])[0]
    quick_urls = {
        "sidx_root": sidx_root_url,
        "core_plus_recent": hot_core_urls + [raw_url_for("_ai_bundles/hot-recent.md")],
        "llms": raw_url_for("_ai_bundles/llms.txt"),
        "llms_semantic": raw_url_for("_ai_bundles/llms-semantic.txt"),
        "llms_mentor": distilled_all_first,
    }

    build_sharded_search_and_muvera_vectors(
        index_units,
        topic_cards,
        graph,
        doc_to_pack_urls,
        part_records_by_doc,
        kb_pattern_by_doc_ch,
        vecs_256,
        unit_meta,
        chats_journal=chats_journal,
    )
    journey = build_journey_payload(chats_journal)
    interview_scenarios = build_interview_scenarios(chats_journal)
    build_one_tap_html(
        packs_payload,
        topic_cards,
        sorted(exams_seen),
        quick_urls,
        subjects_list,
        semantic_clusters,
        journey,
        audio_manifest,
        interview_scenarios,
        sidx_shards,
    )
    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built 5-layer MUVERA bundles: {len(topic_cards)} topics, {len(packs_payload)} packs, "
        f"{len(index_units)} units, {len(vecs_256)} MRL256 vectors, {len(sidx_shards)} sidx catalogs, "
        f"{len(semantic_clusters)} clusters, {len(audio_manifest.get('tracks', []))} audio tracks."
    )


if __name__ == "__main__":
    main()
