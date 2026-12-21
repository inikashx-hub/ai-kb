import base64
import hashlib
import json
import math
import os
import random
import re
import shutil
import struct
import subprocess
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from fnmatch import fnmatch
from pathlib import Path

from kb_parse import (
    SEMANTIC_HEADER_END,
    SEMANTIC_HEADER_START,
    build_compact_qmap,
    extract_all_user_questions_from_chunk,
    extract_toc_chapters,
    match_known_chapter,
    normalize_comma_numbers,
    smart_truncate,
    strip_distiller_comments,
    strip_md_noise,
    strip_source_url_noise,
    tokenize_search_terms,
    utf8_len,
)

try:
    import numpy as np
except ImportError:
    np = None

CORE_DIR = Path("core")
OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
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

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = int(os.environ.get("KB_MAX_PART_BYTES", "30000"))
MAX_INDEX_BYTES = int(os.environ.get("KB_MAX_INDEX_BYTES", "28000"))
MAX_SEMANTIC_PACK_BYTES = int(os.environ.get("KB_MAX_SEMANTIC_BYTES", "28000"))
MAX_SIDX_BYTES = int(os.environ.get("KB_MAX_SIDX_BYTES", "27500"))
MAX_URLS_PER_PROMPT = 20
MEGA_SESSION_RAW_PARTS = 4
MAX_RECENT_FILE_BYTES = 20_000
MAX_RECENT_TOTAL_BYTES = 29_000
MAX_RECENT_DIGEST_BYTES = 22_000
RECENT_DAYS = 14

# MUVERA & MRL-256 int8 parameters (deterministic PRNG seed shared with index.html JS)
# 8 reps * 16 buckets (2^4) * 8 CountSketch dims = 1024-dim int8 FDE (4x lower sketch variance)
MRL_DIM = 256
MUVERA_SEED = 0x9E3779B9
MUVERA_REPS = 8
MUVERA_KSIM = 4       # 16 SimHash buckets per rep
MUVERA_PROJ = 8       # 8 * 16 * 8 = 1024-dim int8 FDE
MUVERA_FDE_DIM = MUVERA_REPS * (1 << MUVERA_KSIM) * MUVERA_PROJ
MUVERA_SPARSE_K = 192  # Single-Stage Sparse Coding Top-K active FDE coordinates
FDE_SPARSE_ENCODING = "sparse_topk_i8_v1"
FDE_SUCCINCT_ENCODING = "sparse_ef_i8_v2"
FDE_ROUTER_SLAB_FORMAT = "fder_ef_i8_v2"
FDE_ROUTER_MAGIC = b"FDER02\x00\x00"
FDE_BIN_VER_EF2 = 0x20
BIT_COUNT_TABLE = [bin(i).count("1") for i in range(1 << MUVERA_KSIM)]

# RaBitQ-SSD (arXiv:2610.02652) deterministic orthogonal FWHT + Rademacher sign-flip rotation
RABITQ_ROT_SEED = 0x517CC1B7
RABITQ_ROT_METHOD = "fwht_rademacher"
_RABITQ_SIGN_CACHE: dict[tuple[int, int], list[float]] = {}

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
B2_BASE_URL = os.environ.get("KB_B2_BASE_URL", "").strip().rstrip("/")
OFFLOAD_PACK_BYTES = int(os.environ.get("KB_OFFLOAD_PACK_BYTES", str(150 * 1024)))
OFFLOAD_DOC_BYTES = int(os.environ.get("KB_OFFLOAD_DOC_BYTES", str(500 * 1024)))
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"
TODAY = datetime.now(timezone.utc).date()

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
    "file", "part", "chat", "model", "user", "using", "based", "given", "below",
    "above", "following", "among", "none", "both", "neither", "either",
    "answer", "question", "questions", "option", "options", "correct", "incorrect",
    "statement", "statements", "exam", "shift", "mains", "prelims", "page",
    "http", "https", "raw", "github", "githubusercontent", "com", "main", "bundles",
    "packs", "chats", "distilled", "updated", "created", "summary", "takeaways",
    "other", "system", "instructions", "attachment", "prompt", "untitled",
}
SIDX_SHORT_WHITELIST = {"di", "ga", "gk", "si", "ci", "rc", "po", "ai", "kb", "ge"}


def sha1_short(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:4]


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(default, dict) and not isinstance(data, dict):
                return default
            if isinstance(default, list) and not isinstance(data, list):
                return default
            return data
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
        if norm <= 1e-12:
            return None
        return [v / norm for v in vals]
    except Exception:
        return None


def compute_corpus_mean_mrl256(vecs_256: dict[str, list[float]] | list[list[float]]) -> list[float]:
    """Compute rounded corpus mean vector across MRL-256 unit vectors for anisotropy removal."""
    rows = list(vecs_256.values()) if isinstance(vecs_256, dict) else list(vecs_256 or [])
    valid = [v for v in rows if isinstance(v, (list, tuple)) and len(v) == MRL_DIM]
    if len(valid) < 2:
        return []
    n = float(len(valid))
    mean_raw = [sum(v[j] for v in valid) / n for j in range(MRL_DIM)]
    mean_norm_sq = sum(x * x for x in mean_raw)
    if mean_norm_sq <= 1e-12:
        return []
    # Guard against degenerate identical-vector sets where centering zeroes out every vector
    max_resid_sq = max(
        sum((v[j] - mean_raw[j]) ** 2 for j in range(MRL_DIM))
        for v in valid[: min(len(valid), 64)]
    )
    if max_resid_sq <= 1e-8:
        return []
    return [round(x, 6) for x in mean_raw]


def center_mrl256_unit(vec: list[float], mean_vec: list[float] | None) -> list[float]:
    """Subtract corpus mean vector (when compatible) and L2-normalize to unit sphere."""
    n = len(vec or [])
    if not n:
        return []
    vals = [float(x) if math.isfinite(float(x)) else 0.0 for x in vec]
    if mean_vec and len(mean_vec) == n:
        centered = [vals[j] - float(mean_vec[j]) for j in range(n)]
        cnorm = math.sqrt(sum(c * c for c in centered))
        if cnorm > 1e-8:
            return [c / cnorm for c in centered]
    norm = math.sqrt(sum(v * v for v in vals)) or 1.0
    return [v / norm for v in vals]


def apply_corpus_mean_centering(vecs_256: dict[str, list[float]]) -> tuple[dict[str, list[float]], list[float]]:
    """Center all corpus MRL-256 vectors by subtracting the shared mean direction."""
    if not vecs_256 or len(vecs_256) < 2:
        return vecs_256, []
    mean_vec = compute_corpus_mean_mrl256(vecs_256)
    if not mean_vec:
        return vecs_256, []
    centered = {uid: center_mrl256_unit(v, mean_vec) for uid, v in vecs_256.items()}
    return centered, mean_vec


INT8_SLAB_MIN_VECS = 48
INT8_SLAB_FORMAT = "f32_i8_v1"


def quantize_int8_b64(vec: list[float]) -> tuple[str, float]:
    max_abs = max((abs(v) for v in vec if math.isfinite(v)), default=0.0)
    scale = (max_abs / 127.0) if max_abs > 1e-12 else 1.0
    q = bytes(
        ((int(round(max(-127.0, min(127.0, (v if math.isfinite(v) else 0.0) / scale)))) + 256) % 256)
        for v in vec
    )
    return base64.b64encode(q).decode("ascii"), float(f"{scale:.7g}")


def pack_int8_slab_bytes_py(vec_list: list[dict], dim: int = MRL_DIM) -> bytes:
    """Pack contiguous [float32_le scale][int8[dim]] records matching f32_i8_v1 binary slab layout."""
    d = max(1, int(dim or MRL_DIM))
    buf = bytearray()
    for rec in vec_list:
        raw_q = base64.b64decode(str(rec.get("b") or "").encode("ascii")) if rec.get("b") else b""
        if len(raw_q) < d:
            raw_q = raw_q + b"\x00" * (d - len(raw_q))
        elif len(raw_q) > d:
            raw_q = raw_q[:d]
        sc_f32 = struct.unpack("<f", struct.pack("<f", float(rec.get("s", 0.0) or 0.0)))[0]
        buf.extend(struct.pack("<f", sc_f32))
        buf.extend(raw_q)
    return bytes(buf)


def emit_split_vec_shard_py(
    vecs_rel: str,
    vec_payload: dict,
    min_vecs: int = INT8_SLAB_MIN_VECS,
    pca_max_depth: int = 4,
    pca_min_leaf_size: int = 12,
    pca_subspace_k: int = 16,
    items: list[dict] | None = None,
) -> dict:
    """
    Build pca_tree and split large vec shards (>= min_vecs) into:
      - Lean JSON Tier-A shard (`vecs` holds only `f`, `b1`, optional `o`; plus `pca_tree`, `p2v`, `int8_slab` metadata)
      - Contiguous `<shard>.bin` Tier-B int8 slab (`stride = 4 + dim`, `[float32_le scale][int8[dim]]`)
    Smaller shards keep inline `b`/`s` in JSON to avoid extra Range roundtrips.
    """
    vecs_path = Path(vecs_rel)
    slab_rel = re.sub(r"\.json$", ".bin", vecs_rel)
    slab_path = Path(slab_rel)
    raw_vecs = list(vec_payload.get("vecs") or [])
    dim = int(vec_payload.get("dim") or MRL_DIM)
    use_split = len(raw_vecs) >= int(min_vecs)

    if use_split:
        # Snap scales to exact IEEE-754 float32 before building pca_tree so tree & .bin share bit-exact scales
        norm_vecs = []
        for r in raw_vecs:
            sc_f32 = struct.unpack("<f", struct.pack("<f", float(r.get("s", 0.0) or 0.0)))[0]
            norm_vecs.append({**r, "s": sc_f32})
    else:
        norm_vecs = raw_vecs

    pca_tree = build_shard_pca_tree(
        norm_vecs,
        max_depth=pca_max_depth,
        min_vecs=min_vecs,
        min_leaf_size=pca_min_leaf_size,
        subspace_k=pca_subspace_k,
        items=items,
        p2v=vec_payload.get("p2v"),
    )

    out_payload = {k: v for k, v in vec_payload.items() if k != "pca_tree"}
    if pca_tree is not None:
        out_payload["pca_tree"] = pca_tree

    if use_split:
        slab_bytes = pack_int8_slab_bytes_py(norm_vecs, dim=dim)
        slab_path.parent.mkdir(parents=True, exist_ok=True)
        slab_path.write_bytes(slab_bytes)
        lean_vecs = []
        for r in norm_vecs:
            item = {"f": r.get("f", "concept"), "b1": r.get("b1", "")}
            if r.get("o"):
                item["o"] = r["o"]
            if r.get("w"):
                item["w"] = r["w"]
            lean_vecs.append(item)
        out_payload["vecs"] = lean_vecs
        out_payload["int8_slab"] = slab_rel
        out_payload["int8_stride"] = 4 + dim
        out_payload["int8_count"] = len(lean_vecs)
        out_payload["int8_format"] = INT8_SLAB_FORMAT
    else:
        if slab_path.exists():
            slab_path.unlink()
        out_payload["vecs"] = norm_vecs

    vecs_path.parent.mkdir(parents=True, exist_ok=True)
    vecs_path.write_text(json.dumps(out_payload, ensure_ascii=False), encoding="utf-8")
    return out_payload


def _get_rabitq_signs_py(dim: int, seed: int = RABITQ_ROT_SEED) -> list[float]:
    """Deterministic Rademacher (+1/-1) diagonal vector via xorshift32 matching JS getRabitqSigns."""
    d = int(dim or 0)
    s = (int(seed) & 0xFFFFFFFF) or RABITQ_ROT_SEED
    key = (d, s)
    cached = _RABITQ_SIGN_CACHE.get(key)
    if cached is not None:
        return cached
    state = s
    signs: list[float] = [1.0] * d
    for i in range(d):
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        state &= 0xFFFFFFFF
        signs[i] = 1.0 if (state & 1) else -1.0
    _RABITQ_SIGN_CACHE[key] = signs
    return signs


def apply_fwht_rotation_py(vec: list[float], seed: int = RABITQ_ROT_SEED) -> list[float]:
    """
    Orthogonal randomized Fast Walsh-Hadamard Transform: R(x) = H_d * diag(signs) * x / sqrt(d).
    Eliminates outlier coordinate spikes before 1-bit RaBitQ sign packing while preserving inner products.
    """
    n = len(vec or [])
    if not n:
        return []
    if n < 2 or (n & (n - 1)) != 0:
        return [float(x) if math.isfinite(float(x)) else 0.0 for x in vec]
    signs = _get_rabitq_signs_py(n, seed)
    out = [
        (float(vec[i]) if math.isfinite(float(vec[i])) else 0.0) * signs[i]
        for i in range(n)
    ]
    step_half = 1
    while step_half < n:
        step = step_half << 1
        for i in range(0, n, step):
            for j in range(step_half):
                u = out[i + j]
                w = out[i + j + step_half]
                out[i + j] = u + w
                out[i + j + step_half] = u - w
        step_half = step
    inv_sqrt_n = 1.0 / math.sqrt(n)
    return [x * inv_sqrt_n for x in out]


def _pack_raw_binary_sign_words_py(vec: list[float]) -> list[int]:
    n = len(vec)
    n_words = max(1, (n + 31) // 32)
    words = [0] * n_words
    for i, val in enumerate(vec):
        if math.isfinite(val) and val >= 0.0:
            words[i >> 5] |= 1 << (i & 31)
    return words


def pack_binary_sign_b64(
    vec: list[float],
    rotate: bool = True,
    rot_seed: int = RABITQ_ROT_SEED,
) -> str:
    """Pack bit-aligned 1-bit sign codes (FWHT-rotated by default) matching JS packBinarySignWords."""
    words = _pack_binary_sign_words_py(vec, rotate=rotate, rot_seed=rot_seed)
    n_words = len(words)
    return base64.b64encode(struct.pack(f"<{n_words}I", *words)).decode("ascii")


def _pack_binary_sign_words_py(
    vec: list[float],
    rotate: bool = True,
    rot_seed: int = RABITQ_ROT_SEED,
) -> list[int]:
    src = apply_fwht_rotation_py(vec, seed=rot_seed) if rotate else vec
    return _pack_raw_binary_sign_words_py(src)


def _decode_int8_b64_py(b64: str, scale: float) -> list[float]:
    raw = base64.b64decode(b64.encode("ascii"))
    return [(x - 256 if x > 127 else x) * scale for x in raw]


def _binary_sign_cos_estimate_py(w1: list[int], w2: list[int], dim: int = MRL_DIM) -> float:
    if not dim or not w1 or not w2:
        return 0.0
    if hasattr(int, "bit_count"):
        hamming = sum((a ^ b).bit_count() for a, b in zip(w1, w2))
    else:
        hamming = sum(bin(a ^ b).count("1") for a, b in zip(w1, w2))
    return max(0.0, math.cos(math.pi * hamming / float(dim)))


def _conformal_quantile(vals: list[float], alpha: float) -> float:
    if not vals:
        return 0.24
    s = sorted(vals)
    n = len(s)
    idx = min(n - 1, max(0, math.ceil((n + 1) * (1.0 - alpha)) - 1))
    return max(0.0, float(s[idx]))


def calibrate_b1_conformal_bounds(
    vecs_256: dict[str, list[float]],
    unit_meta: dict[str, dict] | None = None,
    alpha: float = 0.01,
    num_bins: int = 10,
    max_pairs: int = 12000,
    seed: int = MUVERA_SEED,
    min_bin_samples: int = 25,
    rotate: bool = True,
    rot_seed: int = RABITQ_ROT_SEED,
) -> dict:
    """
    Split-conformal calibration (Li et al. 2607.02338) of 1-bit b1 Hamming cosine
    estimates (with FWHT rotation) vs exact int8-quantized cosine on real MRL-256 vectors.
    """
    if not vecs_256 or len(vecs_256) < 12:
        return {}
    rng = random.Random(seed)
    meta_map = unit_meta if isinstance(unit_meta, dict) else {}

    items: list[tuple[str, str, list[float], list[int]]] = []
    for uid in sorted(vecs_256.keys()):
        v = vecs_256[uid]
        if not isinstance(v, (list, tuple)) or len(v) != MRL_DIM:
            continue
        if sum(x * x for x in v) <= 1e-12:
            continue
        b64, sc = quantize_int8_b64(v)
        d_int8 = _decode_int8_b64_py(b64, sc)
        b1_words = _pack_binary_sign_words_py(v, rotate=rotate, rot_seed=rot_seed)
        um = meta_map.get(uid) or {}
        grp = str(um.get("topic_slug") or um.get("doc_id") or uid.split("#")[0] or "all")
        items.append((uid, grp, d_int8, b1_words))

    if len(items) < 12:
        return {}
    if len(items) > 2000:
        items = rng.sample(items, 2000)

    by_group: dict[str, list[int]] = defaultdict(list)
    for idx, (_uid, grp, _d, _b1) in enumerate(items):
        by_group[grp].append(idx)

    pairs: list[tuple[int, int]] = []
    seen_pairs: set[tuple[int, int]] = set()

    def _add_pair(i: int, j: int) -> None:
        if i == j:
            return
        key = (i, j) if i < j else (j, i)
        if key not in seen_pairs:
            seen_pairs.add(key)
            pairs.append(key)

    # Intra-topic/doc pairs capture medium-to-high similarity range [0.25..0.95]
    intra_budget = max_pairs // 2
    multi_groups = [idxs for idxs in by_group.values() if len(idxs) >= 2]
    if multi_groups:
        per_grp_cap = max(8, intra_budget // len(multi_groups))
        for idxs in multi_groups:
            n_g = len(idxs)
            possible = n_g * (n_g - 1) // 2
            draws = min(possible, per_grp_cap)
            if possible <= draws:
                for a_pos in range(n_g):
                    for b_pos in range(a_pos + 1, n_g):
                        _add_pair(idxs[a_pos], idxs[b_pos])
            else:
                attempts = 0
                while len(pairs) < intra_budget and attempts < draws * 4:
                    a, b = rng.sample(idxs, 2)
                    _add_pair(a, b)
                    attempts += 1
            if len(pairs) >= intra_budget:
                break

    # Cross-corpus random pairs capture low-to-medium tail [0.0..0.35]
    n_total = len(items)
    max_possible = n_total * (n_total - 1) // 2
    target_total = min(max_pairs, max_possible)
    attempts = 0
    while len(pairs) < target_total and attempts < target_total * 4:
        a, b = rng.sample(range(n_total), 2)
        _add_pair(a, b)
        attempts += 1

    if len(pairs) < 20:
        return {}

    bins_pos: list[list[float]] = [[] for _ in range(num_bins)]
    bins_neg: list[list[float]] = [[] for _ in range(num_bins)]
    all_pos: list[float] = []
    all_neg: list[float] = []

    for i, j in pairs:
        _ui, _gi, d1, b1_i = items[i]
        _uj, _gj, d2, b1_j = items[j]
        exact_cos = sum(x * y for x, y in zip(d1, d2))
        est_cos = _binary_sign_cos_estimate_py(b1_i, b1_j, MRL_DIM)
        pos_r = exact_cos - est_cos
        neg_r = est_cos - exact_cos
        bi = min(num_bins - 1, max(0, int(est_cos * num_bins)))
        bins_pos[bi].append(pos_r)
        bins_neg[bi].append(neg_r)
        all_pos.append(pos_r)
        all_neg.append(neg_r)

    global_upper = min(0.32, max(0.02, _conformal_quantile(all_pos, alpha)))
    global_lower = min(0.35, max(0.02, _conformal_quantile(all_neg, alpha)))

    eff_min_bin = max(min_bin_samples, math.ceil(1.0 / max(1e-6, alpha)) - 1)
    upper_margins: list[float] = []
    lower_margins: list[float] = []
    for bi in range(num_bins):
        cnt = len(bins_pos[bi])
        if cnt >= eff_min_bin:
            u_q = min(0.32, max(0.02, _conformal_quantile(bins_pos[bi], alpha)))
            l_q = min(0.35, max(0.02, _conformal_quantile(bins_neg[bi], alpha)))
        elif cnt > 0:
            u_q = min(0.32, max(0.02, _conformal_quantile(bins_pos[bi], alpha), global_upper))
            l_q = min(0.35, max(0.02, _conformal_quantile(bins_neg[bi], alpha), global_lower))
        else:
            u_q = global_upper
            l_q = global_lower
        upper_margins.append(round(u_q, 4))
        lower_margins.append(round(l_q, 4))

    return {
        "version": 1,
        "method": "split_conformal_mondrian",
        "rotation": RABITQ_ROT_METHOD if rotate else "none",
        "rot_seed": rot_seed if rotate else 0,
        "alpha": float(alpha),
        "dim": MRL_DIM,
        "num_bins": num_bins,
        "sample_count": len(all_pos),
        "global_upper": round(global_upper, 4),
        "global_lower": round(global_lower, 4),
        "upper_margins": upper_margins,
        "lower_margins": lower_margins,
        "bin_counts": [len(b) for b in bins_pos],
    }


def _normalize_vec_py(vec: list[float]) -> list[float]:
    n2 = sum(x * x for x in vec)
    if n2 <= 1e-18:
        out = [0.0] * len(vec)
        if out:
            out[0] = 1.0
        return out
    inv = 1.0 / math.sqrt(n2)
    return [x * inv for x in vec]


def _cov_top_pc_py(sub_vecs: list[list[float]], iters: int = 18) -> list[float]:
    if not sub_vecs:
        return [1.0] + [0.0] * (MRL_DIM - 1)
    dim = len(sub_vecs[0])
    n_v = len(sub_vecs)
    mean = [sum(v[d] for v in sub_vecs) / n_v for d in range(dim)]
    centered = [[v[d] - mean[d] for d in range(dim)] for v in sub_vecs]
    u = _normalize_vec_py([math.sin((d + 1) * 1.37) for d in range(dim)])
    for _ in range(iters):
        acc = [0.0] * dim
        for v in centered:
            proj = sum(v[d] * u[d] for d in range(dim))
            if proj != 0.0:
                for d in range(dim):
                    acc[d] += proj * v[d]
        n2 = sum(x * x for x in acc)
        if n2 <= 1e-18:
            break
        inv = 1.0 / math.sqrt(n2)
        u = [x * inv for x in acc]
    return u


def _gram_top_pc_py(sub_vecs: list[list[float]], iters: int = 18, seed_offset: float = 0.0) -> list[float]:
    if not sub_vecs:
        return [1.0] + [0.0] * (MRL_DIM - 1)
    dim = len(sub_vecs[0])
    u = _normalize_vec_py([math.sin((d + 1) * (1.37 + seed_offset)) for d in range(dim)])
    for _ in range(iters):
        acc = [0.0] * dim
        for v in sub_vecs:
            proj = sum(v[d] * u[d] for d in range(dim))
            if proj != 0.0:
                for d in range(dim):
                    acc[d] += proj * v[d]
        n2 = sum(x * x for x in acc)
        if n2 <= 1e-18:
            break
        inv = 1.0 / math.sqrt(n2)
        u = [x * inv for x in acc]
    return u


def _orthonormalize_basis_py(axes: list[list[float]]) -> list[list[float]]:
    ortho: list[list[float]] = []
    for raw in axes:
        v = list(raw)
        for prev in ortho:
            proj = sum(v[d] * prev[d] for d in range(len(v)))
            for d in range(len(v)):
                v[d] -= proj * prev[d]
        n2 = sum(x * x for x in v)
        if n2 <= 1e-12:
            continue
        inv = 1.0 / math.sqrt(n2)
        ortho.append([x * inv for x in v])
    return ortho


def _round_down_5(x: float) -> float:
    return math.floor((x - 1e-6) * 100000.0) / 100000.0


def _round_up_5(x: float) -> float:
    return math.ceil((x + 1e-6) * 100000.0) / 100000.0


def _extract_iso_date_py(val: object) -> str:
    s = str(val or "").strip()
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
    return m.group(1) if m else ""


def _collect_predicate_meta_py(units: list[dict] | tuple[dict, ...]) -> dict:
    outcomes: set[str] = set()
    dates: list[str] = []
    subjects: set[str] = set()
    for u in (units or ()):
        if not isinstance(u, dict):
            continue
        oc = str(u.get("outcome") or "").strip().upper()
        if oc:
            outcomes.add(oc)
        dt = _extract_iso_date_py(u.get("date"))
        if dt:
            dates.append(dt)
        subj = str(u.get("subject") or "").strip().lower()
        if subj:
            subjects.add(subj)
        src_subj = str(u.get("source_subject") or "").strip().lower()
        if src_subj:
            subjects.add(src_subj)
    meta: dict = {}
    if outcomes:
        meta["outcomes"] = sorted(outcomes)
    if dates:
        meta["min_date"] = min(dates)
        meta["max_date"] = max(dates)
    if subjects:
        meta["subjects_covered"] = sorted(subjects)
    return meta


def build_shard_pca_tree(
    vec_list: list[dict],
    max_depth: int = 4,
    min_vecs: int = 48,
    min_leaf_size: int = 12,
    subspace_k: int = 16,
    items: list[dict] | None = None,
    p2v: list[list[int]] | None = None,
) -> dict | None:
    """
    Build a shallow balanced 3-to-4 level PCA halfspace range tree (8-16 leaves)
    for large MRL-256 vector shards (Louver + Khanna et al. VecDB) with exact
    conservative Cauchy-Schwarz bounds (zero false negatives above threshold).
    """
    if not isinstance(vec_list, list) or len(vec_list) < max(16, min_vecs):
        return None

    decoded_vecs: list[list[float]] = []
    for rec in vec_list:
        if isinstance(rec, dict) and rec.get("b"):
            decoded_vecs.append(_decode_int8_b64_py(rec["b"], float(rec.get("s", 1.0) or 1.0)))
        elif isinstance(rec, (list, tuple)):
            decoded_vecs.append([float(x) for x in rec])
        else:
            decoded_vecs.append([0.0] * MRL_DIM)

    n_vecs = len(decoded_vecs)
    dim = len(decoded_vecs[0]) if decoded_vecs else MRL_DIM
    if n_vecs < max(16, min_vecs) or dim <= 0:
        return None

    eff_max_depth = min(4, max(3, int(max_depth))) if n_vecs >= 96 else 3
    if n_vecs < 192 and eff_max_depth > 3:
        eff_max_depth = 3
    eff_min_leaf = max(6, min(int(min_leaf_size), n_vecs // (1 << eff_max_depth)))

    # Global top-K uncentered PCA basis (minimizes residual ||v_perp|| even if shard mean != 0)
    k_eff = min(int(subspace_k), dim, max(4, n_vecs // 4))
    basis_encoded: list[dict] = []
    basis_raw_decoded: list[list[float]] = []
    if k_eff >= 2:
        res = [list(v) for v in decoded_vecs]
        for c in range(k_eff):
            u = _gram_top_pc_py(res, iters=16, seed_offset=0.71 * c)
            for prev in basis_raw_decoded:
                proj = sum(u[d] * prev[d] for d in range(dim))
                for d in range(dim):
                    u[d] -= proj * prev[d]
            u = _normalize_vec_py(u)
            b64, sc = quantize_int8_b64(u)
            u_q = _normalize_vec_py(_decode_int8_b64_py(b64, sc))
            basis_encoded.append({"b": b64, "s": sc})
            basis_raw_decoded.append(u_q)
            for v in res:
                proj = sum(v[d] * u_q[d] for d in range(dim))
                for d in range(dim):
                    v[d] -= proj * u_q[d]
        basis_ortho = _orthonormalize_basis_py(basis_raw_decoded)
        k_eff = len(basis_ortho)
    else:
        basis_ortho = []

    vec_norms_sq = [sum(x * x for x in v) for v in decoded_vecs]
    vec_norms = [math.sqrt(n2) for n2 in vec_norms_sq]
    zs = [
        [sum(v[d] * b[d] for d in range(dim)) for b in basis_ortho]
        for v in decoded_vecs
    ] if k_eff > 0 else [[] for _ in range(n_vecs)]

    vec_outcomes: list[set[str]] = [set() for _ in range(n_vecs)]
    vec_subjects: list[set[str]] = [set() for _ in range(n_vecs)]
    vec_dates: list[set[str]] = [set() for _ in range(n_vecs)]
    all_shard_subjects: set[str] = set()
    for vi, rec in enumerate(vec_list):
        if isinstance(rec, dict) and rec.get("o"):
            vec_outcomes[vi].add(str(rec["o"]).strip().upper())
    if isinstance(items, list) and isinstance(p2v, list):
        for doc_idx, vi_list in enumerate(p2v):
            if doc_idx >= len(items) or not isinstance(items[doc_idx], dict) or not isinstance(vi_list, list):
                continue
            it = items[doc_idx]
            oc = str(it.get("outcome") or "").strip().upper()
            dt = _extract_iso_date_py(it.get("date"))
            subj = str(it.get("subject") or "").strip().lower()
            src_subj = str(it.get("source_subject") or "").strip().lower()
            for s in (subj, src_subj):
                if s:
                    all_shard_subjects.add(s)
            for vi in vi_list:
                if isinstance(vi, int) and 0 <= vi < n_vecs:
                    if oc:
                        vec_outcomes[vi].add(oc)
                    if dt:
                        vec_dates[vi].add(dt)
                    if subj:
                        vec_subjects[vi].add(subj)
                    if src_subj:
                        vec_subjects[vi].add(src_subj)
    emit_leaf_subjects = len(all_shard_subjects) > 1

    leaf_counter = 0

    def _build_node(idxs: list[int], depth: int) -> dict:
        nonlocal leaf_counter
        if depth >= eff_max_depth or len(idxs) < 2 * eff_min_leaf:
            leaf_counter += 1
            max_norm = max(vec_norms[i] for i in idxs)
            mean_full = [sum(decoded_vecs[i][d] for i in idxs) / len(idxs) for d in range(dim)]
            c_unit = _normalize_vec_py(mean_full)
            cb, cs = quantize_int8_b64(c_unit)
            c_q = _normalize_vec_py(_decode_int8_b64_py(cb, cs))
            c_projs = [sum(decoded_vecs[i][d] * c_q[d] for d in range(dim)) for i in idxs]
            leaf_obj: dict = {
                "leaf": True,
                "idx": idxs,
                "maxNorm": _round_up_5(max_norm),
                "cb": cb,
                "cs": cs,
                "cMin": _round_down_5(min(c_projs)),
                "cMax": _round_up_5(max(c_projs)),
            }
            l_out = set()
            l_subj = set()
            l_dates = set()
            for i in idxs:
                l_out.update(vec_outcomes[i])
                l_dates.update(vec_dates[i])
                if emit_leaf_subjects:
                    l_subj.update(vec_subjects[i])
            if l_out:
                leaf_obj["outcomes"] = sorted(l_out)
            if emit_leaf_subjects and l_subj:
                leaf_obj["subjects"] = sorted(l_subj)
            if l_dates:
                leaf_obj["minDate"] = min(l_dates)
                leaf_obj["maxDate"] = max(l_dates)
            if k_eff > 0:
                mins = [_round_down_5(min(zs[i][c] for i in idxs)) for c in range(k_eff)]
                maxs = [_round_up_5(max(zs[i][c] for i in idxs)) for c in range(k_eff)]
                cen = [round(sum(zs[i][c] for i in idxs) / len(idxs), 5) for c in range(k_eff)]
                sub_rad = max(
                    math.sqrt(sum((zs[i][c] - cen[c]) ** 2 for c in range(k_eff)))
                    for i in idxs
                )
                perp_rad = max(
                    math.sqrt(max(0.0, vec_norms_sq[i] - sum(zs[i][c] ** 2 for c in range(k_eff))))
                    for i in idxs
                )
                leaf_obj["k"] = {
                    "mins": mins,
                    "maxs": maxs,
                    "cen": cen,
                    "subRad": _round_up_5(sub_rad),
                    "perpRad": _round_up_5(perp_rad),
                }
            return leaf_obj

        u = _cov_top_pc_py([decoded_vecs[i] for i in idxs], iters=18)
        ub, us = quantize_int8_b64(u)
        u_q = _normalize_vec_py(_decode_int8_b64_py(ub, us))
        projs = sorted(
            ((sum(decoded_vecs[i][d] * u_q[d] for d in range(dim)), i) for i in idxs),
            key=lambda x: (x[0], x[1]),
        )
        mid = len(projs) // 2
        left_idxs = [i for _, i in projs[:mid]]
        right_idxs = [i for _, i in projs[mid:]]
        l_norms = [vec_norms[i] for i in left_idxs]
        r_norms = [vec_norms[i] for i in right_idxs]
        left_node = _build_node(left_idxs, depth + 1)
        right_node = _build_node(right_idxs, depth + 1)
        node_obj: dict = {
            "leaf": False,
            "ub": ub,
            "us": us,
            "lMin": _round_down_5(projs[0][0]),
            "lMax": _round_up_5(projs[mid - 1][0]),
            "lNorm": _round_up_5(max(l_norms)),
            "rMin": _round_down_5(projs[mid][0]),
            "rMax": _round_up_5(projs[-1][0]),
            "rNorm": _round_up_5(max(r_norms)),
            "left": left_node,
            "right": right_node,
        }
        sub_out = sorted(set(left_node.get("outcomes") or ()) | set(right_node.get("outcomes") or ()))
        if sub_out:
            node_obj["outcomes"] = sub_out
        if emit_leaf_subjects:
            sub_subj = sorted(set(left_node.get("subjects") or ()) | set(right_node.get("subjects") or ()))
            if sub_subj:
                node_obj["subjects"] = sub_subj
        sub_mins = [d for d in (left_node.get("minDate"), right_node.get("minDate")) if d]
        sub_maxs = [d for d in (left_node.get("maxDate"), right_node.get("maxDate")) if d]
        if sub_mins:
            node_obj["minDate"] = min(sub_mins)
        if sub_maxs:
            node_obj["maxDate"] = max(sub_maxs)
        return node_obj

    root = _build_node(list(range(n_vecs)), 0)
    return {
        "version": 2,
        "dim": dim,
        "vec_count": n_vecs,
        "leaf_count": leaf_counter,
        "max_depth": eff_max_depth,
        "subspace_k": k_eff,
        "basis": basis_encoded,
        "root": root,
    }



def load_sharded_mrl256_vectors() -> tuple[dict[str, list[float]], dict[str, dict]]:
    """Read semantic.py's 768d f16 shards and slice/L2-normalize top 256 MRL dims."""
    vecs_256: dict[str, list[float]] = {}
    unit_meta: dict[str, dict] = {}

    manifest = load_json_safe(EMBED_SHARDS_DIR / "manifest.json", {})
    if isinstance(manifest, dict):
        unit_meta = manifest.get("unit_meta") or {}

    loaded = False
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
            loaded = True

    if not loaded and LEGACY_EMBEDDINGS_PATH.exists():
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
    mask = MUVERA_PROJ - 1
    use_mask = (MUVERA_PROJ & mask) == 0
    for _ in range(MUVERA_REPS):
        h_rep = []
        for _ in range(MUVERA_KSIM):
            h_rep.append([1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM)])
        h_mats.append(h_rep)
        s_vecs.append([1.0 if (next_u32() & 1) else -1.0 for _ in range(MRL_DIM)])
        p_maps.append([(next_u32() & mask) if use_mask else (next_u32() % MUVERA_PROJ) for _ in range(MRL_DIM)])
    return h_mats, s_vecs, p_maps


def _compute_doc_muvera_fde_unit(vecs_256: list[list[float]], proj_tables) -> list[float] | None:
    if not vecs_256:
        return None
    h_mats, s_vecs, p_maps = proj_tables
    n_buckets = 1 << MUVERA_KSIM
    fde = [0.0] * MUVERA_FDE_DIM

    if np is not None:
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

            for pj in range(MUVERA_PROJ):
                col_mask = p_arr == pj
                if np.any(col_mask):
                    sk_pj = signed[:, col_mask].sum(axis=1)
                    np.add.at(b_sums[:, pj], b_ids, sk_pj)
            np.add.at(b_cnts, b_ids, 1)

            non_empty = np.where(b_cnts > 0)[0]
            if len(non_empty) == 0:
                continue
            # Sub-linear pooling preserves rare facets (e.g. trap) alongside dense concept vectors
            b_sums[non_empty] /= np.sqrt(b_cnts[non_empty, None].astype(np.float32))

            # Soft 1-bit Hamming neighbor fill (0.18 decay) instead of 1.0x cloning all 16 buckets,
            # preserving SimHash bucket selectivity while keeping 1-bit boundary tolerance.
            non_empty_list = [int(nb) for nb in non_empty]
            empty = np.where(b_cnts == 0)[0]
            for eb in empty:
                eb_i = int(eb)
                hd1_nbs = [nb for nb in non_empty_list if BIT_COUNT_TABLE[eb_i ^ nb] == 1]
                if hd1_nbs:
                    b_sums[eb_i] = 0.18 * (np.sum(b_sums[hd1_nbs], axis=0) / len(hd1_nbs))

            base_off = r * n_buckets * MUVERA_PROJ
            fde[base_off : base_off + n_buckets * MUVERA_PROJ] = b_sums.reshape(-1).tolist()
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
                row = b_sums[b]
                for j in range(MRL_DIM):
                    row[p_r[j]] += s_r[j] * v[j]
                b_cnts[b] += 1

            non_empty = [b for b in range(n_buckets) if b_cnts[b] > 0]
            if not non_empty:
                continue
            for b in non_empty:
                denom = math.sqrt(b_cnts[b])
                b_sums[b] = [x / denom for x in b_sums[b]]
            for eb in range(n_buckets):
                if b_cnts[eb] == 0:
                    hd1_nbs = [nb for nb in non_empty if BIT_COUNT_TABLE[eb ^ nb] == 1]
                    if hd1_nbs:
                        scale = 0.18 / len(hd1_nbs)
                        b_sums[eb] = [sum(b_sums[nb][pj] for nb in hd1_nbs) * scale for pj in range(MUVERA_PROJ)]

            base_off = r * n_buckets * MUVERA_PROJ
            for b in range(n_buckets):
                for pj in range(MUVERA_PROJ):
                    fde[base_off + b * MUVERA_PROJ + pj] = b_sums[b][pj]

    norm = math.sqrt(sum(x * x for x in fde)) or 1.0
    return [x / norm for x in fde]


def encode_succinct_sorted_array_py(sorted_idx: list[int], universe: int = MUVERA_FDE_DIM) -> tuple[int, bytes]:
    """
    SuccinctSortedArray (Elias-Fano, Dec 2026) magnitude-adaptive encoding for strictly
    non-decreasing coordinate indices `sorted_idx` in `[0, universe)`.
    Matches JS `encodeSuccinctSortedArray` byte-for-byte.
    """
    k = len(sorted_idx or ())
    u_val = max(1, int(universe or MUVERA_FDE_DIM))
    if k <= 0:
        return 0, b""
    ratio = u_val // k
    low_bits = min(15, ratio.bit_length() - 1) if ratio >= 1 else 0
    low_mask = (1 << low_bits) - 1
    low_byte_len = (k * low_bits + 7) >> 3
    last_val = min(u_val - 1, max(0, int(sorted_idx[-1])))
    max_upper_bit = (last_val >> low_bits) + k - 1
    upper_byte_len = (max_upper_bit >> 3) + 1
    out = bytearray(low_byte_len + upper_byte_len)

    if low_bits > 0:
        bit_buf = 0
        bit_count = 0
        out_pos = 0
        for raw_v in sorted_idx:
            v = min(u_val - 1, max(0, int(raw_v)))
            bit_buf |= (v & low_mask) << bit_count
            bit_count += low_bits
            while bit_count >= 8:
                out[out_pos] = bit_buf & 0xFF
                out_pos += 1
                bit_buf >>= 8
                bit_count -= 8
        if bit_count > 0 and out_pos < low_byte_len:
            out[out_pos] = bit_buf & 0xFF

    for p, raw_v in enumerate(sorted_idx):
        v = min(u_val - 1, max(0, int(raw_v)))
        bit_idx = (v >> low_bits) + p
        out[low_byte_len + (bit_idx >> 3)] |= 1 << (bit_idx & 7)

    return low_bits, bytes(out)


def decode_succinct_sorted_array_py(data: bytes, count: int, low_bits: int, offset: int = 0, byte_end: int = -1) -> list[int]:
    """Decode Elias-Fano SuccinctSortedArray bytes via LSB bitscan."""
    k = max(0, int(count or 0))
    if k == 0:
        return []
    lb = max(0, min(15, int(low_bits or 0)))
    low_byte_len = (k * lb + 7) >> 3
    low_start = offset
    upper_start = offset + low_byte_len
    end = min(len(data), byte_end) if byte_end > 0 else len(data)
    low_mask = (1 << lb) - 1

    bit_buf = 0
    bit_count = 0
    low_ptr = low_start
    out: list[int] = []
    for byte_ptr in range(upper_start, end):
        if len(out) >= k:
            break
        w = data[byte_ptr]
        if w == 0:
            continue
        base_bit = (byte_ptr - upper_start) << 3
        while w != 0 and len(out) < k:
            lsb = w & -w
            bit_in_byte = lsb.bit_length() - 1
            q = (base_bit | bit_in_byte) - len(out)
            low_val = 0
            if lb > 0:
                while bit_count < lb and low_ptr < upper_start:
                    bit_buf |= data[low_ptr] << bit_count
                    low_ptr += 1
                    bit_count += 8
                low_val = bit_buf & low_mask
                bit_buf >>= lb
                bit_count -= lb
            out.append((q << lb) | low_val)
            w ^= lsb
    return out


# ---------------------------------------------------------------------------
# RRRBitVec (15-bit binomial blocks) + FliX Flipped Shard Index (FLIX01)
# ---------------------------------------------------------------------------

RRR_BLOCK_SIZE = 15
FLIX_MAGIC_PY = b"FLIX01\x00\x00"
FLIX_BUCKET_SIZE_PY = 16

_RRR_BINOM: list[list[int]] = []
for _n in range(16):
    _row = [0] * 16
    _row[0] = 1
    for _k in range(1, _n + 1):
        _row[_k] = _RRR_BINOM[_n - 1][_k - 1] + _RRR_BINOM[_n - 1][_k]
    _RRR_BINOM.append(_row)

_RRR_CLASS_OFFSET_BITS: list[int] = [
    0 if _RRR_BINOM[15][_c] <= 1 else (_RRR_BINOM[15][_c] - 1).bit_length()
    for _c in range(16)
]


def _write_varuint_py(out: bytearray, val: int) -> None:
    v = max(0, int(val))
    while v >= 0x80:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v & 0x7F)


def _read_varuint_py(data: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    n = len(data)
    while pos < n:
        b = data[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            break
        shift += 7
    return val, pos


def _encode_rrr_block_15_py(block_val: int) -> tuple[int, int]:
    v = block_val & 0x7FFF
    c = v.bit_count() if hasattr(v, "bit_count") else bin(v).count("1")
    if c == 0 or c == 15:
        return c, 0
    o = 0
    rem = c
    for i in range(14, -1, -1):
        if rem <= 0:
            break
        if (v >> i) & 1:
            o += _RRR_BINOM[i][rem]
            rem -= 1
    return c, o


def _decode_rrr_block_15_py(c: int, o: int) -> int:
    if c <= 0:
        return 0
    if c >= 15:
        return 0x7FFF
    v = 0
    rem = c
    rank = o
    for i in range(14, -1, -1):
        if rem <= 0:
            break
        comb = _RRR_BINOM[i][rem]
        if rank >= comb:
            v |= 1 << i
            rank -= comb
            rem -= 1
    return v


def _read_bits_le_py(data: bytes, bit_pos: int, count: int) -> int:
    if count <= 0:
        return 0
    byte_idx = bit_pos >> 3
    bit_off = bit_pos & 7
    acc = 0
    shift = 0
    rem = count
    n_bytes = len(data)
    while rem > 0 and byte_idx < n_bytes:
        take = min(rem, 8 - bit_off)
        mask = (1 << take) - 1
        acc |= ((data[byte_idx] >> bit_off) & mask) << shift
        shift += take
        rem -= take
        byte_idx += 1
        bit_off = 0
    return acc


def encode_rrr_stream_py(num_bits: int, words: list[int]) -> bytes:
    """Encode raw 15-bit RRR `(class, offset)` bitstream matching JS `encodeRRRStreamBytes`."""
    n = max(0, int(num_bits or 0))
    if n == 0:
        return b""
    num_blocks = (n + RRR_BLOCK_SIZE - 1) // RRR_BLOCK_SIZE
    out = bytearray()
    bit_buf = 0
    bit_cnt = 0

    def push_bits(val: int, n_bits: int) -> None:
        nonlocal bit_buf, bit_cnt
        if n_bits <= 0:
            return
        bit_buf |= (val & ((1 << n_bits) - 1)) << bit_cnt
        bit_cnt += n_bits
        while bit_cnt >= 8:
            out.append(bit_buf & 0xFF)
            bit_buf >>= 8
            bit_cnt -= 8

    for b in range(num_blocks):
        start_bit = b * RRR_BLOCK_SIZE
        wi = start_bit >> 5
        bo = start_bit & 31
        val = (words[wi] if wi < len(words) else 0) >> bo
        if bo > 17 and wi + 1 < len(words):
            val |= words[wi + 1] << (32 - bo)
        rem_bits = min(RRR_BLOCK_SIZE, n - start_bit)
        raw_block = val & ((1 << rem_bits) - 1)
        c, o = _encode_rrr_block_15_py(raw_block)
        push_bits(c, 4)
        o_bits = _RRR_CLASS_OFFSET_BITS[c]
        if o_bits > 0:
            push_bits(o, o_bits)

    if bit_cnt > 0:
        out.append(bit_buf & 0xFF)
    return bytes(out)


def decode_rrr_stream_to_words_py(num_bits: int, stream: bytes) -> list[int]:
    """Decode raw 15-bit RRR bitstream into uint32 words matching JS `decodeRRRStreamToWords`."""
    n = max(0, int(num_bits or 0))
    nw = (n + 31) >> 5
    words = [0] * nw
    if n == 0:
        return words
    num_blocks = (n + RRR_BLOCK_SIZE - 1) // RRR_BLOCK_SIZE
    bit_pos = 0
    for b in range(num_blocks):
        c = _read_bits_le_py(stream, bit_pos, 4)
        bit_pos += 4
        o_bits = _RRR_CLASS_OFFSET_BITS[c]
        o = _read_bits_le_py(stream, bit_pos, o_bits) if o_bits > 0 else 0
        bit_pos += o_bits
        if c == 0:
            continue
        b_val = _decode_rrr_block_15_py(c, o)
        start_bit = b * RRR_BLOCK_SIZE
        wi = start_bit >> 5
        bo = start_bit & 31
        words[wi] = (words[wi] | ((b_val << bo) & 0xFFFFFFFF)) & 0xFFFFFFFF
        if bo > 17 and wi + 1 < nw:
            words[wi + 1] = (words[wi + 1] | (b_val >> (32 - bo))) & 0xFFFFFFFF
    rem = n & 31
    if nw > 0 and rem != 0:
        words[nw - 1] &= (1 << rem) - 1
    return words


def encode_rrr_bitvec_py(num_bits: int, indices: list[int] | set[int]) -> bytes:
    """Encode `(varuint numBits + RRR stream)` matching JS `RRRBitVec.fromIndices().encodeBytes()`."""
    n = max(0, int(num_bits or 0))
    nw = (n + 31) >> 5
    words = [0] * nw
    for raw_idx in indices or ():
        idx = int(raw_idx)
        if 0 <= idx < n:
            words[idx >> 5] |= 1 << (idx & 31)
    out = bytearray()
    _write_varuint_py(out, n)
    out.extend(encode_rrr_stream_py(n, words))
    return bytes(out)


def decode_rrr_bitvec_py(data: bytes) -> tuple[int, list[int]]:
    """Decode `RRRBitVec` bytes to `(num_bits, set_indices)`."""
    n, pos = _read_varuint_py(data, 0)
    words = decode_rrr_stream_to_words_py(n, data[pos:])
    idxs: list[int] = []
    for wi, w in enumerate(words):
        cur = w
        base = wi << 5
        while cur:
            lsb = cur & -cur
            idx = base + (lsb.bit_length() - 1)
            if idx < n:
                idxs.append(idx)
            cur ^= lsb
    return n, idxs


_COMMA_NUM_RE_PY = re.compile(r"\b\d{1,3}(?:,\d{2})*,\d{3}\b")
_LEX_SPLIT_RE_PY = re.compile(r"[^a-z0-9_.\-%]+")
_HYPHEN_ALPHA_RE_PY = re.compile(r"[a-z]-[a-z]")
_BODY_TF_MULT_RE_PY = re.compile(r"\*\d+")
_L1_WORD_RE_PY = re.compile(r"\bl1\b|mastery", re.I)
_L2_WORD_RE_PY = re.compile(r"\bl2\b|digest", re.I)


def _flix_normalize_comma_nums_py(s: str) -> str:
    return _COMMA_NUM_RE_PY.sub(lambda m: m.group(0).replace(",", ""), str(s or ""))


def _flix_split_lex_words_py(s: str) -> list[str]:
    norm = _flix_normalize_comma_nums_py(s).lower()
    raw_parts = [p for p in _LEX_SPLIT_RE_PY.split(norm) if p]
    out: list[str] = []
    for tok in raw_parts:
        out.append(tok)
        if "_" in tok or _HYPHEN_ALPHA_RE_PY.search(tok):
            subs = [sp for sp in re.split(r"[_\-]+", tok) if sp]
            if len(subs) > 1:
                for sp in subs:
                    if sp and sp != tok:
                        out.append(sp)
    return out


def _flix_infer_granularity_py(it: dict) -> str:
    raw_doc_type = str(it.get("doc_type") or "").strip().lower()
    kind = str(it.get("kind") or "").strip().lower()
    title = str(it.get("title") or "").strip().lower()
    doc_id = str(it.get("doc_id") or "").strip().lower()
    doc_type = raw_doc_type
    if not doc_type:
        if it.get("is_topic_mastery") or (
            kind == "topic_rollup"
            and not it.get("is_l2_digest")
            and (_L1_WORD_RE_PY.search(title) or "topic-mastery" in doc_id)
        ):
            doc_type = "topic_mastery"
        elif kind == "core":
            doc_type = "core"
        elif it.get("is_l2_digest") or kind == "distilled" or (
            kind == "topic_rollup" and (_L2_WORD_RE_PY.search(title) or "topic-mastery" not in doc_id)
        ):
            doc_type = "l2_digest"
        elif it.get("is_kb_pattern"):
            doc_type = "kb_pattern"
        elif kind == "semantic":
            doc_type = "cluster"
        elif it.get("is_compendium") or doc_id.startswith("kb/"):
            doc_type = "compendium"
        else:
            doc_type = "study_part"
    gran = str(it.get("granularity") or "").strip().upper()
    if gran not in ("L1", "L2", "L3"):
        if doc_type in ("topic_mastery", "core"):
            gran = "L1"
        elif doc_type in ("l2_digest", "kb_pattern", "cluster"):
            gran = "L2"
        else:
            gran = "L3"
    return gran


def encode_flix_binary_v1_py(num_docs: int, sorted_terms: list[str], posting_words_by_term: dict[str, list[int]]) -> bytes:
    """Pack FLIX01 front-coded vocabulary + headerless 15-bit RRR postings matching JS `encodeFlixBinaryV1`."""
    n_terms = len(sorted_terms)
    b_size = FLIX_BUCKET_SIZE_PY
    n_buckets = (n_terms + b_size - 1) // b_size if n_terms > 0 else 0
    header_len = 20 + n_buckets * 4
    bucket_offsets: list[int] = [0] * n_buckets
    body = bytearray()

    for b in range(n_buckets):
        bucket_offsets[b] = header_len + len(body)
        t_start = b * b_size
        t_end = min(n_terms, t_start + b_size)
        prev_bytes = b""
        for ti in range(t_start, t_end):
            term = sorted_terms[ti]
            cur_bytes = term.encode("utf-8")
            lcp = 0
            if ti > t_start:
                lim = min(255, len(prev_bytes), len(cur_bytes))
                while lcp < lim and prev_bytes[lcp] == cur_bytes[lcp]:
                    lcp += 1
            suf_len = len(cur_bytes) - lcp
            body.append(lcp & 0xFF)
            _write_varuint_py(body, suf_len)
            body.extend(cur_bytes[lcp:])
            post_bytes = encode_rrr_stream_py(num_docs, posting_words_by_term[term])
            _write_varuint_py(body, len(post_bytes))
            body.extend(post_bytes)
            prev_bytes = cur_bytes

    hdr = bytearray(header_len)
    struct.pack_into("<8sIIHH", hdr, 0, FLIX_MAGIC_PY, num_docs & 0xFFFFFFFF, n_terms & 0xFFFFFFFF, b_size, n_buckets)
    for b, off in enumerate(bucket_offsets):
        struct.pack_into("<I", hdr, 20 + b * 4, off & 0xFFFFFFFF)
    hdr.extend(body)
    return bytes(hdr)


def build_flix_shard_index_py(items: list[dict]) -> dict:
    """
    Build FliX flipped shard index (`_flix`) for any idx shard `items` list.
    Stores exact BM25F doc lengths, RRRBitVec predicate masks, and FLIX01 vocab+postings.
    """
    n = len(items or ())
    doc_lens: list[int] = [20] * n
    sum_dl = 0
    term_sets: dict[str, list[int]] = defaultdict(list)
    pred_sets: dict[str, list[int]] = defaultdict(list)

    for i, it in enumerate(items or ()):
        it = it or {}
        title_str = " ".join([
            str(it.get("title") or ""),
            " ".join(str(x) for x in (it.get("subtypes") or ())),
            " ".join(str(x) for x in (it.get("archetypes") or ())),
            " ".join(str(x) for x in (it.get("hooks") or ())),
        ])
        q_str = " | ".join(str(x) for x in (it.get("questions") or ()))
        meta_str = " ".join([
            " ".join(str(x) for x in (it.get("shifts") or ())),
            " ".join(str(x) for x in (it.get("concepts") or ())),
            " ".join(str(x) for x in (it.get("keywords") or ())),
            " ".join(str(x) for x in (it.get("sections") or ())),
            str(it.get("outcome") or ""),
        ])
        body_tf_plain = _BODY_TF_MULT_RE_PY.sub("", str(it.get("body_tf") or ""))
        body_str = " ".join([
            " ".join(str(x) for x in (it.get("numbers") or ())),
            str(it.get("body_vocab") or ""),
            body_tf_plain,
            str(it.get("summary") or ""),
        ])

        title_w = set(_flix_split_lex_words_py(title_str))
        q_w = set(_flix_split_lex_words_py(q_str))
        meta_w = set(_flix_split_lex_words_py(meta_str))
        body_w = set(_flix_split_lex_words_py(body_str))

        dl = max(20, len(body_w) + len(meta_w))
        doc_lens[i] = dl
        sum_dl += dl

        for tok in (title_w | q_w | meta_w | body_w):
            if tok:
                term_sets[tok].append(i)

        subj = str(it.get("subject") or "").strip().lower()
        src_subj = str(it.get("source_subject") or "").strip().lower()
        if subj:
            pred_sets[f"s:{subj}"].append(i)
        if src_subj:
            pred_sets[f"ss:{src_subj}"].append(i)
        if subj == "miscellaneous" or (subj == "distilled" and src_subj == "miscellaneous"):
            pred_sets["misc_eff"].append(i)
        if it.get("outcome"):
            pred_sets[f"o:{str(it.get('outcome')).strip().lower()}"].append(i)
        if it.get("kind"):
            pred_sets[f"k:{str(it.get('kind')).strip().lower()}"].append(i)
        if it.get("is_kb_pattern"):
            pred_sets["pat"].append(i)
        gran = _flix_infer_granularity_py(it)
        if gran:
            pred_sets[f"g:{gran}"].append(i)

    nw = (n + 31) >> 5
    sorted_terms = sorted(term_sets.keys())
    posting_words_by_term: dict[str, list[int]] = {}
    for term in sorted_terms:
        words = [0] * nw
        for idx in term_sets[term]:
            words[idx >> 5] |= 1 << (idx & 31)
        posting_words_by_term[term] = words

    pred_obj = {
        k: base64.b64encode(encode_rrr_bitvec_py(n, idxs)).decode("ascii")
        for k, idxs in sorted(pred_sets.items())
    }
    vbin_bytes = encode_flix_binary_v1_py(n, sorted_terms, posting_words_by_term)
    return {
        "v": 1,
        "n": n,
        "avg_dl": round(sum_dl / n, 2) if n > 0 else 280,
        "dl": doc_lens,
        "full_vocab": True,
        "pred": pred_obj,
        "vbin": base64.b64encode(vbin_bytes).decode("ascii"),
    }



def _select_topk_sparse_coords_py(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> tuple[list[int], list[int], float, int] | None:
    n = len(fde_vec or [])
    if not n:
        return None
    k_cap = max(1, min(n, int(top_k or MUVERA_SPARSE_K)))
    active = [(abs(float(v)), i, float(v)) for i, v in enumerate(fde_vec) if abs(float(v)) > 1e-8]
    if not active:
        return [0], [0], 0.0, n
    active.sort(key=lambda t: (-t[0], t[1]))
    picked = sorted(active[:k_cap], key=lambda t: t[1])
    norm = math.sqrt(sum(t[2] * t[2] for t in picked)) or 1.0
    unit_vals = [t[2] / norm for t in picked]
    max_abs = max((abs(v) for v in unit_vals), default=0.0)
    scale = (max_abs / 127.0) if max_abs > 1e-12 else (1.0 / 127.0)
    q_vals = [max(-127, min(127, int(round(v / scale)))) for v in unit_vals]
    return [t[1] for t in picked], q_vals, scale, n


def encode_sparse_fde(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> dict | None:
    """
    Single-Stage Sparse Coding for MUVERA FDE (SSR-style Top-K sparsification, ICML 2026):
    Retains the Top-K largest-magnitude non-zero FDE coordinates, L2-renormalizes,
    and packs (uint16 index array, int8 quantized value array, float scale).
    """
    sel = _select_topk_sparse_coords_py(fde_vec, top_k=top_k)
    if sel is None:
        return None
    idxs, q_vals, scale, n = sel
    si_b64 = base64.b64encode(struct.pack(f"<{len(idxs)}H", *idxs)).decode("ascii")
    sv_b64 = base64.b64encode(struct.pack(f"<{len(q_vals)}b", *q_vals)).decode("ascii")
    return {
        "si": si_b64,
        "sv": sv_b64,
        "s": 0.0 if scale == 0.0 else round(scale, 8),
        "k": len(idxs),
        "dim": n,
    }


def pack_sparse_fde_binary_py(
    fde_or_sparse: list[float] | dict,
    top_k: int = MUVERA_SPARSE_K,
    dim: int = MUVERA_FDE_DIM,
) -> bytes | None:
    """
    Pack a float FDE vector or sparse dict (`si`/`sv` or `sf`) into compact binary:
    [flags(u8)][k(u16_le)][dim(u16_le)][scale(f32_le)][int8[k]][SuccinctSortedArray].
    """
    if isinstance(fde_or_sparse, dict):
        if fde_or_sparse.get("sf"):
            raw = base64.b64decode(str(fde_or_sparse["sf"]).encode("ascii"))
            if unpack_sparse_fde_binary_py(raw) is not None:
                return raw
        si_str = fde_or_sparse.get("si") or fde_or_sparse.get("sp_i") or ""
        sv_str = fde_or_sparse.get("sv") or fde_or_sparse.get("sp_v") or ""
        if si_str and sv_str:
            idx_bytes = base64.b64decode(si_str.encode("ascii"))
            val_bytes = base64.b64decode(sv_str.encode("ascii"))
            count = min(len(idx_bytes) // 2, len(val_bytes))
            idxs = list(struct.unpack(f"<{count}H", idx_bytes[: count * 2]))
            q_vals = list(struct.unpack(f"<{count}b", val_bytes[:count]))
            scale = float(fde_or_sparse.get("s") or fde_or_sparse.get("sp_s") or 0.0)
            eff_dim = max(1, int(fde_or_sparse.get("dim") or dim or MUVERA_FDE_DIM))
        elif fde_or_sparse.get("b"):
            dense = _decode_int8_b64_py(fde_or_sparse["b"], float(fde_or_sparse.get("s", 0.0) or 0.0))
            sel = _select_topk_sparse_coords_py(dense, top_k=top_k)
            if sel is None:
                return None
            idxs, q_vals, scale, eff_dim = sel
        else:
            return None
    else:
        sel = _select_topk_sparse_coords_py(fde_or_sparse, top_k=top_k)
        if sel is None:
            return None
        idxs, q_vals, scale, eff_dim = sel

    k = len(idxs)
    low_bits, ef_bytes = encode_succinct_sorted_array_py(idxs, universe=eff_dim)
    flags = FDE_BIN_VER_EF2 | (low_bits & 0x0F)
    hdr = struct.pack("<BHHf", flags, k, eff_dim, float(scale))
    vals_bytes = struct.pack(f"<{k}b", *q_vals) if k > 0 else b""
    return hdr + vals_bytes + ef_bytes


def unpack_sparse_fde_binary_py(raw_bytes: bytes) -> dict | None:
    if not raw_bytes or len(raw_bytes) < 9:
        return None
    flags, k, eff_dim, scale = struct.unpack_from("<BHHf", raw_bytes, 0)
    if (flags & 0xF0) != FDE_BIN_VER_EF2:
        return None
    if 9 + k > len(raw_bytes):
        return None
    low_bits = flags & 0x0F
    vals = list(struct.unpack_from(f"<{k}b", raw_bytes, 9)) if k > 0 else []
    idxs = decode_succinct_sorted_array_py(raw_bytes, k, low_bits, offset=9 + k)
    return {
        "idx": idxs,
        "vals": vals,
        "scale": float(scale),
        "dim": max(1, int(eff_dim)),
        "k": k,
    }


def encode_succinct_sparse_fde_py(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> dict | None:
    raw = pack_sparse_fde_binary_py(fde_vec, top_k=top_k)
    if raw is None:
        return None
    _flags, k, eff_dim, _scale = struct.unpack_from("<BHHf", raw, 0)
    return {
        "sf": base64.b64encode(raw).decode("ascii"),
        "k": k,
        "dim": eff_dim,
    }


def emit_split_fde_router_py(router_rel: str, router_payload: dict) -> dict:
    """
    Pack router vector payloads (from `entries` & `facet_indexes`) into a deduplicated
    contiguous `FDER02` binary slab (`fde-router.bin`) using SuccinctSortedArray (Elias-Fano)
    coordinate compression, leaving lightweight integer `"fv"` references in `fde-router.json`.
    """
    router_path = Path(router_rel)
    slab_rel = re.sub(r"\.json$", ".bin", router_rel)
    slab_path = Path(slab_rel)
    default_dim = int(router_payload.get("fde_dim") or MUVERA_FDE_DIM)
    default_k = int(router_payload.get("sparse_k") or MUVERA_SPARSE_K)

    vec_records: list[bytes] = []
    rec_dedup: dict[bytes, int] = {}

    def _compact_entry_list(items: list[dict] | None) -> list[dict]:
        out_items: list[dict] = []
        for entry in (items or ()):
            if not isinstance(entry, dict):
                continue
            packed = pack_sparse_fde_binary_py(entry, top_k=default_k, dim=default_dim)
            clean = {k: v for k, v in entry.items() if k not in {"b", "s", "si", "sv", "sp_i", "sp_v", "sp_s", "sf", "k", "fv"}}
            if packed is not None:
                vid = rec_dedup.get(packed)
                if vid is None:
                    vid = len(vec_records)
                    rec_dedup[packed] = vid
                    vec_records.append(packed)
                clean["fv"] = vid
            else:
                for copy_k in ("b", "s", "si", "sv", "sf", "k"):
                    if copy_k in entry:
                        clean[copy_k] = entry[copy_k]
            out_items.append(clean)
        return out_items

    out_payload = dict(router_payload)
    out_payload["entries"] = _compact_entry_list(router_payload.get("entries"))
    raw_facets = router_payload.get("facet_indexes") or {}
    if isinstance(raw_facets, dict):
        out_facets: dict[str, list[dict]] = {}
        for bucket, lst in raw_facets.items():
            out_facets[bucket] = _compact_entry_list(lst if isinstance(lst, list) else [])
        out_payload["facet_indexes"] = out_facets

    vec_count = len(vec_records)
    dir_end = 16 + (vec_count + 1) * 4
    offsets: list[int] = [dir_end]
    cur = dir_end
    for rec in vec_records:
        cur += len(rec)
        offsets.append(cur)

    slab_buf = bytearray(FDE_ROUTER_MAGIC)
    slab_buf.extend(struct.pack("<II", vec_count, 0))
    slab_buf.extend(struct.pack(f"<{vec_count + 1}I", *offsets))
    for rec in vec_records:
        slab_buf.extend(rec)

    slab_path.parent.mkdir(parents=True, exist_ok=True)
    slab_path.write_bytes(bytes(slab_buf))

    out_payload["version"] = max(9, int(router_payload.get("version") or 0))
    out_payload["fde_encoding"] = FDE_SUCCINCT_ENCODING
    out_payload["fde_slab"] = slab_rel
    out_payload["fde_slab_format"] = FDE_ROUTER_SLAB_FORMAT
    out_payload["fde_slab_count"] = vec_count
    out_payload["fde_slab_bytes"] = len(slab_buf)

    router_path.parent.mkdir(parents=True, exist_ok=True)
    router_path.write_text(json.dumps(out_payload, ensure_ascii=False), encoding="utf-8")
    return out_payload


def decode_sparse_fde_py(sp_obj: dict, dim: int = MUVERA_FDE_DIM) -> list[float]:
    if not isinstance(sp_obj, dict):
        return [0.0] * dim
    if sp_obj.get("sf"):
        raw = base64.b64decode(str(sp_obj["sf"]).encode("ascii"))
        unpacked = unpack_sparse_fde_binary_py(raw)
        if unpacked is not None:
            eff_dim = int(unpacked.get("dim") or dim or MUVERA_FDE_DIM)
            out = [0.0] * eff_dim
            sc = unpacked["scale"]
            for pos, qv in zip(unpacked["idx"], unpacked["vals"]):
                if 0 <= pos < eff_dim:
                    out[pos] = qv * sc
            return out
    if sp_obj.get("b") and not (sp_obj.get("si") or sp_obj.get("sp_i")):
        return _decode_int8_b64_py(sp_obj["b"], float(sp_obj.get("s", 0.0) or 0.0))
    si_str = sp_obj.get("si") or sp_obj.get("sp_i") or ""
    sv_str = sp_obj.get("sv") or sp_obj.get("sp_v") or ""
    if not si_str or not sv_str:
        return [0.0] * dim
    eff_dim = int(sp_obj.get("dim") or dim or MUVERA_FDE_DIM)
    idx_bytes = base64.b64decode(si_str.encode("ascii"))
    val_bytes = base64.b64decode(sv_str.encode("ascii"))
    count = min(len(idx_bytes) // 2, len(val_bytes))
    idxs = struct.unpack(f"<{count}H", idx_bytes[: count * 2])
    vals = struct.unpack(f"<{count}b", val_bytes[:count])
    scale = float(sp_obj.get("s") or sp_obj.get("sp_s") or 0.0)
    out = [0.0] * eff_dim
    for pos, qv in zip(idxs, vals):
        if 0 <= pos < eff_dim:
            out[pos] = qv * scale
    return out


def compute_doc_muvera_fde(vecs_256: list[list[float]], proj_tables) -> tuple[str, float] | None:
    fde_unit = _compute_doc_muvera_fde_unit(vecs_256, proj_tables)
    if fde_unit is None:
        return None
    return quantize_int8_b64(fde_unit)


def compute_doc_muvera_sparse_fde(
    vecs_256: list[list[float]],
    proj_tables,
    top_k: int = MUVERA_SPARSE_K,
) -> dict | None:
    fde_unit = _compute_doc_muvera_fde_unit(vecs_256, proj_tables)
    if fde_unit is None:
        return None
    return encode_sparse_fde(fde_unit, top_k=top_k)


FDE_FACET_BUCKETS = ("concept", "trap", "problems")


def normalize_fde_facet_bucket(raw_facet: str | None) -> str:
    low = str(raw_facet or "").strip().lower()
    if low in {"trap", "mistake", "mistakes", "weak", "shift", "bottleneck"}:
        return "trap"
    if low in {"problems", "problem", "question", "questions", "drill", "example"}:
        return "problems"
    return "concept"


def compute_facet_muvera_fdes(
    vecs_with_facets: list[tuple[str, list[float]]],
    proj_tables,
    include_sparse: bool = False,
    sparse_k: int = MUVERA_SPARSE_K,
) -> dict[str, dict]:
    if not vecs_with_facets:
        return {}
    by_bucket: dict[str, list[list[float]]] = defaultdict(list)
    for raw_f, vec in vecs_with_facets:
        if not vec or sum(x * x for x in vec) <= 1e-12:
            continue
        by_bucket[normalize_fde_facet_bucket(raw_f)].append(vec)
    out: dict[str, dict] = {}
    for bucket in FDE_FACET_BUCKETS:
        b_vecs = by_bucket.get(bucket)
        if not b_vecs:
            continue
        fde_unit = _compute_doc_muvera_fde_unit(b_vecs, proj_tables)
        if fde_unit is None:
            continue
        b64, sc = quantize_int8_b64(fde_unit)
        rec = {"b": b64, "s": sc, "count": len(b_vecs)}
        if include_sparse:
            sp = encode_sparse_fde(fde_unit, top_k=sparse_k)
            if sp:
                rec["sparse"] = sp
                rec["si"] = sp["si"]
                rec["sv"] = sp["sv"]
                rec["k"] = sp["k"]
        out[bucket] = rec
    return out


def get_git_created_timestamps() -> dict[Path, float]:
    created: dict[Path, float] = {}
    try:
        out = subprocess.check_output(
            ["git", "-c", "core.quotePath=false", "log", "--diff-filter=A", "--reverse", "--name-only", "--format=__TS__:%ct"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_ts = 0.0
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__TS__:"):
                try:
                    cur_ts = float(line[7:])
                except ValueError:
                    pass
            else:
                p = Path(line)
                if p not in created and cur_ts > 0:
                    created[p] = cur_ts
    except Exception:
        pass
    return created


def get_git_recent_dates(days: int) -> dict[Path, date]:
    recent_map: dict[Path, date] = {}
    try:
        out = subprocess.check_output(
            ["git", "-c", "core.quotePath=false", "log", f"--since={days} days ago", "--name-only", "--format=__DATE__:%cs"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_date = TODAY
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__DATE__:"):
                try:
                    cur_date = datetime.strptime(line[9:], "%Y-%m-%d").date()
                except ValueError:
                    cur_date = TODAY
            else:
                p = Path(line)
                if p not in recent_map:
                    recent_map[p] = cur_date
    except Exception:
        pass
    return recent_map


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


def compact_outside_fences(text: str) -> str:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    out: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    blank_streak = 0

    prev_rule = False
    for ln in lines:
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                blank_streak = 0
                prev_rule = False
                out.append(ln)
                continue
            s = ln.strip()
            if s in {"---", "***", "___"}:
                if out and not prev_rule:
                    out.append("---")
                    prev_rule = True
                blank_streak = 0
                continue
            if not s:
                blank_streak += 1
                if blank_streak <= 1:
                    out.append("")
            else:
                blank_streak = 0
                prev_rule = False
                out.append(ln.rstrip())
        else:
            out.append(ln)
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
    while out and out[-1] in {"", "---"}:
        out.pop()
    return "\n".join(out).strip()


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower()
    return slug or "general"


def short_slug(name: str, max_len: int = 36) -> str:
    s = sanitize_slug(name)
    if len(s) <= max_len:
        return s
    return f"{s[: max(8, max_len - 5)].rstrip('-')}-{sha1_short(s)}"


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
        t_slug = short_slug(Path(rel[2]).stem, 36)
        return exam, subj, t_slug, prettify_label(Path(rel[2]).stem)
    if len(rel) == 2:
        subj = normalize_subject(rel[0], "general-awareness")[0]
        t_slug = short_slug(Path(rel[1]).stem, 36)
        return DEFAULT_EXAM, subj, t_slug, prettify_label(Path(rel[1]).stem)
    stem = p.stem.lower()
    for prefix in ("general-awareness-", "reasoning-", "english-", "maths-", "miscellaneous-"):
        if stem.startswith(prefix):
            subj = prefix.rstrip("-")
            raw_t = stem[len(prefix) :]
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
        t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
        t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
        t_label = " ".join(t.split()).strip(" -_:.") or clean_title
        t_slug = short_slug(t_label, 36)

    return exam, subj_slug, subj_label, t_slug, t_label


def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")


def make_chapter_slug(num: int, title: str) -> str:
    body_slug = short_slug(title, 32).strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"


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
    raw = text.encode("utf-8", errors="replace")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        end = min(n, pos + step)
        if end < n:
            while end > pos and (raw[end] & 0xC0) == 0x80:
                end -= 1
            if end == pos:
                end = min(n, pos + step)
        piece = raw[pos:end].decode("utf-8", errors="ignore")
        if piece:
            out.append(piece)
        pos = max(end, pos + 1)
    return out


def truncate_lines_to_bytes(text: str, max_bytes: int) -> str:
    if utf8_len(text) <= max_bytes:
        return text
    out_lines: list[str] = []
    cur_bytes = 0
    for ln in text.splitlines():
        lb = utf8_len(ln) + 1
        if cur_bytes + lb > max_bytes:
            break
        out_lines.append(ln)
        cur_bytes += lb
    return "\n".join(out_lines).rstrip() + "\n"


def split_plain_large_body_rich(body: str, max_bytes: int, context_prefix: str = "") -> list[dict]:
    """Fence-aware <=30KB splitter tracking turn ranges, fraction spans, and all User questions."""
    total_len = max(1, len(body))
    if utf8_len(body) <= max_bytes and not context_prefix:
        qs = extract_all_user_questions_from_chunk(body)
        turns = len(re.findall(r"(?m)^##\s+User\s*$", body))
        return [{
            "text": body,
            "turn_start": 1 if turns >= 1 else 0,
            "turn_end": turns,
            "frac_start": 0.0,
            "frac_end": 1.0,
            "questions": qs,
        }]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 96)
    lines = body.splitlines(keepends=True)
    n = len(lines)
    if n == 0:
        return [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]

    in_fence_at: list[bool] = []
    fence_hdr_at: list[str] = []
    fence_tok_at: list[str] = []
    line_char_start: list[int] = []
    line_turn_num: list[int] = []
    line_heading_at: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    active_hdr = ""
    active_tok = ""
    active_heading = ""
    char_pos = 0
    turn_counter = 0

    for ln in lines:
        line_char_start.append(char_pos)
        char_pos += len(ln)
        in_fence_at.append(in_fence)
        fence_hdr_at.append(active_hdr if in_fence else "")
        fence_tok_at.append(active_tok if in_fence else "")
        line_heading_at.append(active_heading)
        s = ln.rstrip("\r\n")
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                active_hdr = s
                active_tok = m.group(1)
            elif re.match(r"^##\s+User\s*$", s):
                turn_counter += 1
                active_heading = ""
            else:
                mh = re.match(r"^#{1,3}\s+(.+)$", s)
                if mh:
                    htxt = strip_md_noise(mh.group(1))
                    if htxt and htxt.lower() not in {"user", "model", "other"}:
                        active_heading = htxt[:72]
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s):
                in_fence = False
                fence_char = ""
                fence_len = 0
                active_hdr = ""
                active_tok = ""
        line_turn_num.append(turn_counter)

    chunks: list[dict] = []
    start = 0
    soft_floor = int(budget * 0.50)
    pref_floor = int(budget * 0.68)

    while start < n:
        prefix = ""
        if chunks and context_prefix:
            prefix += context_prefix + "\n\n"
        elif chunks and not in_fence_at[start] and line_heading_at[start] and not lines[start].lstrip().startswith("#"):
            prefix += f"## [Continued: {line_heading_at[start]}]\n\n"
        if in_fence_at[start]:
            hdr = fence_hdr_at[start] or FENCE
            prefix += hdr + "\n"

        cur_bytes = utf8_len(prefix)
        if cur_bytes + utf8_len(lines[start]) > budget:
            raw_ln = lines[start]
            close_tok = fence_tok_at[start] or FENCE
            reserve_close = (len(close_tok) + 2) if in_fence_at[start] else 0
            for piece in split_utf8_safe(raw_ln, max(2_000, budget - cur_bytes - reserve_close - 32)):
                part = (prefix + piece).strip()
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
                        "questions": extract_all_user_questions_from_chunk(part),
                    })
            start += 1
            continue

        pref_turn = pref_head = pref_qa = pref_blank = pref_line = -1
        best_turn = best_head = best_qa = best_blank = best_line = -1
        end = start

        while end < n:
            ln = lines[end]
            lb = utf8_len(ln)
            if end > start and cur_bytes + lb > budget:
                break
            if end > start and cur_bytes >= soft_floor and not in_fence_at[end]:
                is_pref = cur_bytes >= pref_floor
                if re.match(r"^##\s+User\b", ln):
                    best_turn = end
                    if is_pref:
                        pref_turn = end
                elif re.match(r"^#{1,2}\s+\S", ln):
                    best_head = end
                    if is_pref:
                        pref_head = end
                elif re.match(r"^(?:[#\s*\-]*)?(?:Q?\d{1,4}[.)])\s+\S", ln.strip()):
                    best_qa = end
                    if is_pref:
                        pref_qa = end
                elif ln.strip() == "":
                    best_blank = end + 1
                    if is_pref:
                        pref_blank = end + 1
                best_line = end
                if is_pref:
                    pref_line = end
            cur_bytes += lb
            end += 1

        split_idx = n if end >= n else next(
            (c for c in (pref_turn, pref_head, pref_qa, pref_blank, pref_line, best_turn, best_head, best_qa, best_blank, best_line, end) if c > start),
            end,
        )
        chunk_txt = (prefix + "".join(lines[start:split_idx])).rstrip()
        if split_idx < n and in_fence_at[split_idx]:
            tok = fence_tok_at[split_idx] or FENCE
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
                "questions": extract_all_user_questions_from_chunk(chunk_txt),
            })
        start = split_idx

    return chunks or [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]


def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False
    toc_lines_seen = 0
    fence_char, fence_len = "", 0

    for line in body.splitlines(keepends=True):
        s_line = line.rstrip("\r\n")
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s_line)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s_line):
                in_fence = False
                fence_char = ""
                fence_len = 0

        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
                toc_lines_seen = 0
            if in_toc:
                if s_line.strip() in {"---", "***", "___"} and toc_lines_seen >= 2:
                    in_toc = False
                elif re.match(r"^#{1,3}\s+\S", s_line) and toc_lines_seen >= 2:
                    in_toc = False
                elif re.search(r"\b\d{1,2}\.\s+[A-Z]", s_line):
                    toc_lines_seen += 1
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc or (re.match(r"^#{1,3}\s+", s_line) and toc_lines_seen >= 1)):
                in_toc = False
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
                "questions": extract_all_user_questions_from_chunk(text),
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
    in_fence = False
    fence_char = ""
    fence_len = 0

    title = clean_display_title(fallback_title or path.stem)
    found_h1 = False
    updated_date = None
    is_chat = False
    prompts: list[str] = []
    sections: list[str] = []
    seen_sec: set[str] = set()
    bold_terms: list[str] = []
    seen_bold: set[str] = set()
    skip_h3 = {"conclusion", "summary", "summary checklist before applying:"}

    i = 0
    while i < len(lines):
        ln = lines[i]
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
                i += 1
                continue

            if not found_h1:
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

            if re.match(r"^##\s+(User|Model)\s*$", ln):
                is_chat = True
                if re.match(r"^##\s+User\s*$", ln) and len(prompts) < 8:
                    j = i + 1
                    p_buf: list[str] = []
                    while j < len(lines) and not re.match(r"^(---|##\s+(Model|User|Other)\b|#{1,3}\s+)", lines[j].strip()):
                        s = lines[j].strip()
                        if s and not s.startswith("[Attachment:"):
                            p_buf.append(s)
                            if len(" ".join(p_buf)) >= 110:
                                break
                        j += 1
                    compact = " ".join(" ".join(p_buf).split())
                    if compact:
                        prompts.append(compact[:95] + ("..." if len(compact) > 95 else ""))
            elif re.match(r"^#{2,3}\s+(.+)$", ln):
                h3 = strip_md_noise(ln)
                if h3 and h3.lower() not in skip_h3 and h3.lower() not in {"user", "model", "other", "system instructions"} and h3 not in seen_sec and len(sections) < 12:
                    seen_sec.add(h3)
                    sections.append(h3[:90])
            elif not is_chat and len(sections) < 12:
                for ch in find_chapter_markers(ln, known_chapters):
                    if ch not in seen_sec:
                        seen_sec.add(ch)
                        sections.append(ch)
                        if len(sections) >= 12:
                            break
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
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
        q_str = build_compact_qmap(q_map, max_bytes=1200)
        if q_str:
            q_hdr = f"<!-- Q-MAP: {q_str} -->\n"
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n{q_hdr}\n{body}\n"


def resolve_pack_url(
    doc_id: str,
    matched_unit_id: str,
    matched_label: str,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
) -> str:
    records = part_records_by_doc.get(doc_id, [])
    if not records:
        cands = doc_to_pack_urls.get(doc_id, [])
        return cands[0] if cands else ""

    def pref_score(rec: dict) -> int:
        return 3 if rec.get("kind") == "topic_rollup" else (2 if rec.get("kind") in {"subtopic", "distilled"} else 1)

    if matched_unit_id and "#ch" in matched_unit_id:
        m = re.search(r"#ch0*(\d+)(?:_s0*(\d+))?", matched_unit_id)
        if m:
            ch_num = int(m.group(1))
            sub_idx = int(m.group(2)) if m.group(2) else 0
            sub_tot = 0
            if matched_label:
                mp = re.search(r"\bPart\s+(\d+)\s*/\s*(\d+)", matched_label, re.IGNORECASE)
                if mp:
                    sub_idx = sub_idx or int(mp.group(1))
                    sub_tot = int(mp.group(2))
            hits = [r for r in records if r.get("chapter_num") == ch_num]
            if hits:
                if matched_label and len(hits) > 1:
                    lbl_low = matched_label.lower()
                    lbl_toks = set(re.findall(r"[a-z0-9]{3,}", lbl_low)) - {"part", "chapter"}
                    if lbl_toks:
                        best_h, best_hsc = None, 0
                        for r in hits:
                            hay = " ".join([r.get("part_label", ""), *r.get("sections", []), *(r.get("questions") or [])[:10]]).lower()
                            hay_toks = set(re.findall(r"[a-z0-9]{3,}", hay))
                            sc = len(lbl_toks & hay_toks) * 10 + pref_score(r)
                            if sc > best_hsc:
                                best_hsc = sc
                                best_h = r
                        if best_h and best_hsc >= 20:
                            return best_h["url"]
                if sub_idx > 0 and len(hits) > 1:
                    eff_tot = max(sub_tot, sub_idx, len(hits))
                    target_frac = (sub_idx - 0.5) / eff_tot
                    def ch_slice_key(r: dict):
                        f0 = float(r.get("frac_start", 0.0) or 0.0)
                        f1 = float(r.get("frac_end", 1.0) or 1.0)
                        in_span = 1 if (f0 - 0.05) <= target_frac <= (f1 + 0.05) else 0
                        dist = abs(((f0 + f1) * 0.5) - target_frac)
                        return (pref_score(r), in_span, -dist, -r.get("part_idx", 0))
                    hits.sort(key=ch_slice_key, reverse=True)
                else:
                    hits.sort(key=lambda r: (pref_score(r), -r.get("part_idx", 0)), reverse=True)
                return hits[0]["url"]

    if matched_label:
        lbl_low = matched_label.lower()
        lbl_toks = set(re.findall(r"[a-z0-9]{3,}", lbl_low))
        best_r = None
        best_sc = 0
        for r in records:
            hay = " ".join([r.get("part_label", ""), *r.get("sections", []), *(r.get("questions") or [])[:8]]).lower()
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
            doc_only_parts = sorted(
                {r["part_idx"]: r for r in records if r.get("kind") == "subtopic"}.values(),
                key=lambda r: r.get("part_idx", 1),
            )
            if doc_only_parts:
                est_segs = max(seg_num, len(doc_only_parts))
                target_frac = (seg_num - 0.5) / est_segs
                idx = min(len(doc_only_parts) - 1, max(0, int(target_frac * len(doc_only_parts))))
                return doc_only_parts[idx]["url"]

    ranked = sorted(records, key=lambda r: (pref_score(r), -r.get("part_idx", 0)), reverse=True)
    return ranked[0]["url"]


def is_meaningful_neighbor(nb: dict, is_chapter_exact: bool = False) -> bool:
    sc = float(nb.get("score", 0.0) or 0.0)
    shared = nb.get("shared_concepts") or []
    nid = str(nb.get("doc_id") or "")
    if nid.startswith("core/") and not nid.startswith("core/topic-mastery/"):
        return sc >= 0.72 and len(shared) >= 1
    if is_chapter_exact:
        return sc >= 0.65 or (sc >= 0.58 and len(shared) >= 1)
    return sc >= 0.65 or (sc >= 0.60 and len(shared) >= 1)


def alpha_prune_doc_neighbors(
    neighbors: dict[str, list[dict]],
    alpha: float = 1.15,
    min_keep: int = 1,
) -> dict[str, list[dict]]:
    """
    DiskANN / Vamana alpha-reachability pruning (RP-Tuning) on doc-level neighbors.
    Removes redundant transitive shortcuts u -> v when an already-kept closer neighbor
    w satisfies alpha * (1 - sim(w, v)) <= (1 - sim(u, v)), preserving 2-hop reachability
    and angular diversity without hub bloat.
    """
    if not isinstance(neighbors, dict) or not neighbors:
        return {}
    eff_alpha = max(1.0, float(alpha or 1.15))
    pair_sim: dict[tuple[str, str], float] = {}
    for src_id, nb_list in neighbors.items():
        if not isinstance(nb_list, list):
            continue
        for nb in nb_list:
            if not isinstance(nb, dict):
                continue
            tgt_id = str(nb.get("doc_id") or "")
            sc = float(nb.get("score", 0.0) or 0.0)
            if not tgt_id or tgt_id == src_id or sc <= 0.0:
                continue
            if sc > pair_sim.get((src_id, tgt_id), 0.0):
                pair_sim[(src_id, tgt_id)] = sc
            if sc > pair_sim.get((tgt_id, src_id), 0.0):
                pair_sim[(tgt_id, src_id)] = sc

    pruned: dict[str, list[dict]] = {}
    for src_id, nb_list in neighbors.items():
        if not isinstance(nb_list, list) or len(nb_list) <= min_keep:
            pruned[src_id] = list(nb_list) if isinstance(nb_list, list) else []
            continue
        ordered = sorted(
            [nb for nb in nb_list if isinstance(nb, dict) and nb.get("doc_id")],
            key=lambda x: float(x.get("score", 0.0) or 0.0),
            reverse=True,
        )
        kept: list[dict] = []
        for nb in ordered:
            v_id = str(nb.get("doc_id") or "")
            s_uv = float(nb.get("score", 0.0) or 0.0)
            if len(kept) < min_keep:
                kept.append(nb)
                continue
            d_uv = max(1e-6, 1.0 - s_uv)
            v_is_core = v_id.startswith("core/") and not v_id.startswith("core/topic-mastery/")
            occluded = False
            for w_nb in kept:
                w_id = str(w_nb.get("doc_id") or "")
                w_is_core = w_id.startswith("core/") and not w_id.startswith("core/topic-mastery/")
                if w_is_core and not v_is_core:
                    continue
                s_wv = pair_sim.get((w_id, v_id), 0.0)
                if s_wv <= 0.0:
                    continue
                d_wv = max(1e-6, 1.0 - s_wv)
                if eff_alpha * d_wv <= d_uv:
                    occluded = True
                    break
            if not occluded:
                kept.append(nb)
        pruned[src_id] = kept
    return pruned


def compute_k_truss_graph(
    undirected_adj: dict[str, dict[str, float]],
) -> tuple[dict[tuple[str, str], int], dict[tuple[str, str], int]]:
    """
    Exact k-truss decomposition on an undirected graph.
    Returns (truss_k_by_edge, triangle_support_by_edge) keyed by sorted (u, v) tuples.
    k = 2 denotes a non-triangle edge; k >= 3 means every edge in that k-truss
    participates in at least (k - 2) triangles within the subgraph.
    """
    from collections import deque

    cur_nbrs: dict[str, set[str]] = defaultdict(set)
    edges: set[tuple[str, str]] = set()
    for u, nbr_map in (undirected_adj or {}).items():
        for v, w in (nbr_map or {}).items():
            if not u or not v or u == v or float(w or 0.0) <= 0.0:
                continue
            e = (u, v) if u < v else (v, u)
            edges.add(e)
            cur_nbrs[u].add(v)
            cur_nbrs[v].add(u)

    if not edges:
        return {}, {}

    tri_count: dict[tuple[str, str], int] = {}
    for u, v in edges:
        tri_count[(u, v)] = len(cur_nbrs[u] & cur_nbrs[v])

    cur_sup = dict(tri_count)
    truss_k: dict[tuple[str, str], int] = {e: 2 for e in edges}
    active: set[tuple[str, str]] = set(edges)
    k = 3

    while active:
        need = k - 2
        q = deque(e for e in active if cur_sup[e] < need)
        in_q = set(q)
        while q:
            e = q.popleft()
            if e not in active:
                continue
            active.remove(e)
            truss_k[e] = k - 1
            u, v = e
            cur_nbrs[u].discard(v)
            cur_nbrs[v].discard(u)
            common = cur_nbrs[u] & cur_nbrs[v]
            for w in common:
                e_uw = (u, w) if u < w else (w, u)
                e_vw = (v, w) if v < w else (w, v)
                for adj_e in (e_uw, e_vw):
                    if adj_e in active:
                        cur_sup[adj_e] -= 1
                        if cur_sup[adj_e] < need and adj_e not in in_q:
                            q.append(adj_e)
                            in_q.add(adj_e)
        if not active:
            break
        for e in active:
            truss_k[e] = k
        k += 1

    return truss_k, tri_count


def build_truss_alpha_pruned_topic_graph(
    topic_edge_best: dict[str, dict[tuple[str, str], float]],
    topic_key_set: set[str],
    alpha: float = 1.15,
    max_degree: int = 8,
) -> tuple[dict[str, list[dict]], dict]:
    """
    Upgrade topic_graph with:
    1) Pre-pruned k-truss cohesiveness (truss_k & triangle support per edge).
    2) DiskANN alpha-reachability pruning (RP-Tuning) to eliminate redundant transitive
       shortcuts and hub sprawl while protecting direct topic-to-topic edges from
       synthetic shard hubs (patterns/compendiums).
    """
    eff_alpha = max(1.0, float(alpha or 1.15))
    undirected_adj: dict[str, dict[str, float]] = defaultdict(dict)
    raw_edge_count = 0

    for src_k, edges_map in (topic_edge_best or {}).items():
        for (_tgt_kind, tgt_val), sc in (edges_map or {}).items():
            if not src_k or not tgt_val or src_k == tgt_val:
                continue
            score = float(sc or 0.0)
            if score <= 0.0:
                continue
            raw_edge_count += 1
            if score > undirected_adj[src_k].get(tgt_val, 0.0):
                undirected_adj[src_k][tgt_val] = score
            if score > undirected_adj[tgt_val].get(src_k, 0.0):
                undirected_adj[tgt_val][src_k] = score

    truss_k, tri_count = compute_k_truss_graph(undirected_adj)

    topic_graph: dict[str, list[dict]] = {}
    pruned_edge_count = 0
    kept_edge_count = 0
    max_truss = 2

    for src_k, edges_map in sorted((topic_edge_best or {}).items()):
        cands: list[tuple[str, str, float, int, int]] = []
        for (tgt_kind, tgt_val), sc in (edges_map or {}).items():
            e_key = (src_k, tgt_val) if src_k < tgt_val else (tgt_val, src_k)
            tk = int(truss_k.get(e_key, 2))
            tri = int(tri_count.get(e_key, 0))
            cands.append((tgt_kind, tgt_val, float(sc), tk, tri))

        # Process closest/strongest candidates first for DiskANN alpha-RNG pruning
        cands.sort(key=lambda x: (x[2], x[3], x[4]), reverse=True)
        kept: list[tuple[str, str, float, int, int]] = []

        for tgt_kind, tgt_val, s_uv, tk, tri in cands:
            if not kept:
                kept.append((tgt_kind, tgt_val, s_uv, tk, tri))
                continue
            d_uv = max(1e-6, 1.0 - s_uv)
            occluded = False
            for w_kind, w_val, _s_uw, _wtk, _wtri in kept:
                # Never allow synthetic general-shard hubs to alpha-prune direct topic-to-topic edges
                if src_k in topic_key_set and tgt_kind == "topic_key" and w_kind != "topic_key":
                    continue
                s_wv = undirected_adj.get(w_val, {}).get(tgt_val, 0.0)
                if s_wv <= 0.0:
                    continue
                d_wv = max(1e-6, 1.0 - s_wv)
                if eff_alpha * d_wv <= d_uv:
                    occluded = True
                    break
            if occluded:
                pruned_edge_count += 1
            else:
                kept.append((tgt_kind, tgt_val, s_uv, tk, tri))

        # Rank surviving edges by cohesiveness-aware score (k-truss + cosine)
        kept.sort(
            key=lambda x: (x[2] + 0.03 * max(0, x[3] - 2) + 0.015 * min(4, x[4]), x[2]),
            reverse=True,
        )
        final_kept = kept[:max_degree]
        kept_edge_count += len(final_kept)
        for _tk, _tv, _sc, tk, _tri in final_kept:
            if tk > max_truss:
                max_truss = tk

        topic_graph[src_k] = [
            {
                tgt_kind: tgt_val,
                "score": round(float(sc), 3),
                "truss": int(tk),
                "triangles": int(tri),
            }
            for tgt_kind, tgt_val, sc, tk, tri in final_kept
        ]

    stats = {
        "alpha": round(eff_alpha, 3),
        "raw_edges": raw_edge_count,
        "pruned_edges": pruned_edge_count,
        "kept_edges": kept_edge_count,
        "max_truss": max_truss,
    }
    return topic_graph, stats


def aggregate_inter_urls(
    doc_ids: list[str],
    exclude_pack_url: str,
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    chapter_num: int = 0,
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    chapter_neighbors = graph.get("chapter_neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        ch_nbs = chapter_neighbors.get(f"{did}#ch{chapter_num:02d}", []) if chapter_num > 0 else []
        use_nbs = ch_nbs if ch_nbs else neighbors.get(did, [])
        is_ch_exact = bool(ch_nbs)
        for nb in use_nbs:
            nid = nb["doc_id"]
            if nid in doc_set:
                continue
            if not is_meaningful_neighbor(nb, is_chapter_exact=is_ch_exact):
                continue
            resolved_pack = resolve_pack_url(
                nid,
                nb.get("matched_unit_id", ""),
                nb.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
            )
            dest_url = resolved_pack or nb.get("target_url") or nb.get("raw_url")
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


def _hot_core_priority(title: str) -> int:
    low = (title or "").lower()
    if "mentor profile" in low:
        return 0
    if "weak areas" in low or "mistake radar" in low:
        return 1
    if "daily practice brief" in low:
        return 2
    if "mock scoreboard" in low:
        return 3
    if "semantic synthesis" in low:
        return 4
    if "preparation timeline" in low:
        return 5
    return 50


def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]:
    if not hot_core_items:
        (OUT_DIR / "hot-core.md").write_text(
            "# Tier 1: Core Knowledge\nNo core files configured yet.\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    ordered = sorted(
        hot_core_items,
        key=lambda x: (_hot_core_priority(x.get("title", "")), x["path"].as_posix()),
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
        (OUT_DIR / fname).write_text(header + "".join(blocks), encoding="utf-8")
        urls.append(f"{RAW_BASE}/_ai_bundles/{fname}")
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
        base_header = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            "",
        ]
        hdr_txt = "\n".join(base_header)
        hdr_bytes = utf8_len(hdr_txt)

        doc_blocks: list[str] = []
        source_packs_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_journal.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            exact_pack = resolve_pack_url(did, "", cl["label"], doc_to_pack_urls, part_records_by_doc)
            dist_url = dm.get("distilled_url") or dm.get("raw_url")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"]
            if exact_pack:
                u_parts.append(f"[Full Pack]({exact_pack})")
                source_packs_seen.add(exact_pack)
            block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            doc_blocks.append("\n".join(block))

        shards: list[list[str]] = []
        cur_blocks: list[str] = []
        cur_bytes = hdr_bytes + 80
        for blk in doc_blocks:
            b_len = utf8_len(blk) + 1
            if cur_blocks and cur_bytes + b_len > MAX_SEMANTIC_PACK_BYTES:
                shards.append(cur_blocks)
                cur_blocks = []
                cur_bytes = hdr_bytes + 80
            cur_blocks.append(blk)
            cur_bytes += b_len
        if cur_blocks:
            shards.append(cur_blocks)
        if not shards:
            shards = [[]]

        shard_urls: list[str] = []
        all_cluster_text_parts: list[str] = []
        total_shards = len(shards)
        for s_idx, blk_list in enumerate(shards, start=1):
            fname = f"{slug}.md" if total_shards == 1 else f"{slug}-p{s_idx}.md"
            part_url = f"{RAW_BASE}/_ai_bundles/semantic/{fname}"
            part_hdr = [
                f"# Semantic Cluster: {cl['label']}" + (f" (Part {s_idx}/{total_shards})" if total_shards > 1 else ""),
                f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
                f"> Core Concepts: {', '.join(cl['concepts'])}",
                f"> Cluster URL: {part_url}",
                "",
            ]
            full_txt = truncate_lines_to_bytes("\n".join(part_hdr + blk_list) + "\n", MAX_SEMANTIC_PACK_BYTES)
            (SEMANTIC_DIR / fname).write_text(full_txt, encoding="utf-8")
            shard_urls.append(part_url)
            all_cluster_text_parts.append(full_txt)

        pack_url = shard_urls[0]
        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | folders: {', '.join(cl['subjects'])}): {' | '.join(shard_urls)}"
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
            "urls": shard_urls,
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(source_packs_seen),
            "_bundle_text": "\n".join(all_cluster_text_parts),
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

    max_body = max(4_000, MAX_INDEX_BYTES - 350)
    chunks, cur, cur_size = [], [], 0
    for blk in entry_blocks:
        b_size = utf8_len(blk)
        if cur and (cur_size + b_size > max_body):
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
        (out_dir / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{rel_dir_str}/{fname}")
    return index_urls


def write_static_packs(
    pack_items: dict[str, list[dict]], pack_meta: dict[str, dict], graph: dict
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
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 950):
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
            url = f"{RAW_BASE}/_ai_bundles/packs/{rel_dir_str}/{filename}"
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

    rec_by_url_doc = {(r["url"], r["doc_id"]): r for r in all_pack_part_records}
    subtopic_recs_by_topic: dict[str, list[dict]] = defaultdict(list)
    for r in all_pack_part_records:
        r_tkey = r.get("topic_key") or (
            f"{r.get('exam', '')}/{r.get('subject', '')}/{r.get('topic_slug', '')}" if r.get("topic_slug") else ""
        )
        if r.get("kind") == "subtopic" and r_tkey:
            subtopic_recs_by_topic[r_tkey].append(r)

    for pack_name, (out_dir, rel_dir_str, pack_entries) in planned_chunks.items():
        out_dir.mkdir(parents=True, exist_ok=True)
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}
        meta_p = pack_meta[pack_name]

        for idx, (blocks, metas, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            ch_nums = {int(m.get("chapter_num", 0) or 0) for m in metas if int(m.get("chapter_num", 0) or 0) > 0}
            ch_filter = next(iter(ch_nums)) if len(ch_nums) == 1 and all(m.get("is_compendium") for m in metas) else 0
            cross_links = aggregate_inter_urls(doc_ids, url, graph, doc_to_pack_urls, part_records_by_doc, chapter_num=ch_filter)
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            hdr = f"# Subject Pack: {pack_name} (Part {idx}/{total} · Oldest-First)\n"
            body_joined = "".join(blocks)
            link_lines = []
            if cross_links:
                cand_links = ["\n## 🔗 Related"]
                for ln in cross_links[:3]:
                    cand_links.append(f"- [{ln['subject']}] {ln['title'][:60]} (`{ln['score']:.2f}`): {ln['url']}")
                cand_links.append("")
                cand_txt = "\n".join(cand_links)
                if utf8_len(hdr) + utf8_len(cand_txt) + utf8_len(body_joined) <= MAX_PART_BYTES:
                    link_lines = cand_txt.splitlines()

            teleport_txt = ""
            if meta_p.get("kind") == "topic_rollup" and any(m.get("is_l2_digest") for m in metas) and meta_p.get("topic_key"):
                t_subs = subtopic_recs_by_topic.get(meta_p["topic_key"], [])
                if t_subs:
                    seen_turls: set[str] = set()
                    t_lines = ["\n## 🎯 [L3_SOURCE_PARTS] Direct Raw Part Teleports"]
                    budget_left = MAX_PART_BYTES - (utf8_len(hdr) + utf8_len("\n".join(link_lines)) + utf8_len(body_joined) + 64)
                    cur_t_bytes = utf8_len(t_lines[0]) + 1
                    for sr in sorted(t_subs, key=lambda r: (r.get("date", ""), r["doc_id"], r.get("part_idx", 1))):
                        su = sr["url"]
                        if su in seen_turls:
                            continue
                        seen_turls.add(su)
                        tr = f" T{sr['turn_start']}-{sr['turn_end']}" if sr.get("turn_start", 0) > 0 else ""
                        stitle = smart_truncate(sr.get("title", ""), 28)
                        line = f"- P{sr.get('part_idx', 1)}/{sr.get('total_parts', 1)}{tr} ({stitle}): {su}"
                        lb = utf8_len(line) + 1
                        if cur_t_bytes + lb > budget_left:
                            break
                        t_lines.append(line)
                        cur_t_bytes += lb
                    if len(t_lines) > 1:
                        teleport_txt = "\n".join(t_lines) + "\n"

            content = hdr + ("\n".join(link_lines) + "\n" if link_lines else "") + body_joined + teleport_txt
            (out_dir / filename).write_text(content, encoding="utf-8")
            kb_size = utf8_len(content) / 1024.0

            titles, questions, sections, previews = [], [], [], []
            for m in metas:
                rel_str = m["path"].as_posix()
                if (url, rel_str) in rec_by_url_doc:
                    rec_by_url_doc[(url, rel_str)]["kb_size"] = kb_size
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
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT or (meta_p["kind"] == "subtopic" and len(pack_urls[pack_name]) > MEGA_SESSION_RAW_PARTS):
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


def sidx_tokenize(text: str) -> list[str]:
    return tokenize_search_terms(text, SIDX_STOPWORDS, SIDX_SHORT_WHITELIST)


def extract_numbers_and_ratios(text: str) -> list[str]:
    cleaned = re.sub(r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}(?::\d{2})?\b", " ", strip_source_url_noise(text))
    norm = normalize_comma_numbers(cleaned)
    hits = re.findall(r"(?:₹|rs\.?\s*|\$)\d{1,7}(?:\.\d+)?|\b\d{1,6}(?:\.\d+)?%|\b\d{1,4}:\d{1,4}\b|\b\d{1,4}/\d{1,4}\b|\b\d{1,6}\.\d+\b|\b\d{2,6}\b", norm, flags=re.IGNORECASE)
    return list(dict.fromkeys("".join(h.split()) for h in hits))[:40]


def _encode_body_tf(toks: list[str], limit: int = 2200) -> tuple[str, int, Counter]:
    tf = Counter(toks)
    lead = list(dict.fromkeys(toks))[:600]
    lead_set = set(lead)
    tail = [t for t, _ in tf.most_common() if t not in lead_set][: max(0, limit - len(lead))]
    selected = lead + tail
    encoded = " ".join(f"{t}*{tf[t]}" if tf[t] > 1 else t for t in selected)
    return encoded, len(toks), tf


def infer_unit_hierarchy_fields(u: dict) -> tuple[str, str]:
    """Return canonical (doc_type, granularity) for HypRAG L1/L2/L3 & FDNN diversity bucketing."""
    if not isinstance(u, dict):
        return "study_part", "L3"
    kind = str(u.get("kind") or "").strip().lower()
    title = str(u.get("title") or "").strip().lower()
    if u.get("is_topic_mastery") or (kind == "topic_rollup" and not u.get("is_l2_digest") and ("l1" in title or "mastery" in title)):
        return "topic_mastery", "L1"
    if kind == "core":
        return "core", "L1"
    if u.get("is_l2_digest") or kind == "distilled" or (kind == "topic_rollup" and ("l2" in title or "digest" in title)):
        return "l2_digest", "L2"
    if u.get("is_kb_pattern"):
        return "kb_pattern", "L2"
    if kind == "semantic":
        return "cluster", "L2"
    if u.get("is_compendium"):
        return "compendium", "L3"
    return "study_part", "L3"


def build_index_units(
    all_pack_part_records: list[dict],
    chats_journal: dict[str, dict],
    graph: dict,
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    distilled_doc_to_source: dict[str, str],
    hot_core_items: list[dict] | None = None,
) -> list[dict]:
    docs_g = graph.get("docs", {})

    prio_rank = {"topic_rollup": 5, "subtopic": 4, "distilled": 3, "subject": 2, "custom": 1}
    chosen: dict[tuple[str, str], dict] = {}
    for rec in all_pack_part_records:
        if rec["kind"] == "custom":
            continue
        key = (rec["url"], rec["doc_id"])
        prev = chosen.get(key)
        if not prev or prio_rank.get(rec["kind"], 0) > prio_rank.get(prev["kind"], 0):
            chosen[key] = rec

    doc_has_dedicated = {r["doc_id"] for r in chosen.values() if r["kind"] == "subtopic"}
    doc_has_specific_distilled = {
        r["doc_id"] for r in chosen.values()
        if r["kind"] in {"distilled", "topic_rollup"} and r["pack_name"] != "distilled-all"
    }
    units: list[dict] = []

    for rec in chosen.values():
        if rec["kind"] == "subject" and rec["doc_id"] in doc_has_dedicated:
            continue
        if rec["pack_name"] == "distilled-all" and rec["doc_id"] in doc_has_specific_distilled:
            continue

        did = rec["doc_id"]
        src_chat_rel = distilled_doc_to_source.get(did, "")
        jrec = chats_journal.get(src_chat_rel or did, {})
        grec = docs_g.get(src_chat_rel or did, {})
        exam = rec.get("exam") or jrec.get("exam") or DEFAULT_EXAM
        src_subj = rec["subject"]
        subj = src_subj if (rec["kind"] != "distilled" or rec.get("is_kb_pattern")) else "distilled"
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
        encoded_tf, tok_len, body_tf = _encode_body_tf(body_toks, limit=2200)

        hi_toks = sidx_tokenize(" ".join([
            disp_title, subj, src_subj, topic_label,
            *rec.get("sections", [])[:8],
            *j_concepts[:10],
            *seg_subtypes[:6],
            *seg_hooks[:8],
            *shift_strs[:4],
            *m_topics[:6],
            *all_qs[:80],
            *rec.get("bold_terms", [])[:12],
        ]))
        top_kw = [t for t, _ in (Counter(hi_toks) + body_tf).most_common(28)]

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

        seg_slow = 0
        seg_wrong = 0
        seg_clean = 0
        seg_arch: list[str] = []
        seen_arch: set[str] = set()
        for s in (part_segs or ([jrec] if jrec else [])):
            for st in (s.get("solved_subtypes") or []):
                s_str = str(st).strip()
                if not s_str:
                    continue
                low_s = s_str.lower()
                if any(k in low_s for k in ("wrong", "mistake", "fail", "trap")):
                    seg_wrong += 1
                elif any(k in low_s for k in ("slow", "retry", "hesitat")):
                    seg_slow += 1
                elif any(k in low_s for k in ("clean", "crushed", "fast")):
                    seg_clean += 1
                clean_a = re.sub(r"\[(?:clean|slow|wrong|crushed|speed_drill|bottleneck)\]", "", s_str, flags=re.I).strip(" :-|")
                if clean_a and clean_a.lower() not in seen_arch:
                    seen_arch.add(clean_a.lower())
                    seg_arch.append(clean_a[:48])
            for ts in (s.get("thought_shifts") or []):
                if isinstance(ts, dict):
                    sub_t = str(ts.get("subtype", "")).strip()
                    if sub_t and sub_t.lower() not in seen_arch:
                        seen_arch.add(sub_t.lower())
                        seg_arch.append(sub_t[:48])
                    seg_wrong += 1
            seg_wrong += len(s.get("mistakes") or [])
        part_outcome = (
            "BOTTLENECK" if seg_wrong > 0
            else ("SPEED_DRILL" if seg_slow > 0 else ("CRUSHED" if seg_clean > 0 else grec.get("outcome_label", "")))
        )
        if not seg_arch:
            seg_arch = list(grec.get("archetypes") or [])[:6]

        doc_type, granularity = infer_unit_hierarchy_fields({
            "kind": rec["kind"],
            "is_compendium": bool(rec.get("is_compendium", False)),
            "is_kb_pattern": bool(rec.get("is_kb_pattern", False)),
            "is_topic_mastery": bool(rec.get("is_topic_mastery", False)),
            "is_l2_digest": bool(rec.get("is_l2_digest", False)),
            "title": disp_title,
        })

        units.append({
            "unit_key": f"{did}::{rec['url']}",
            "group_id": group_id,
            "group_title": group_title,
            "pack_name": rec["pack_name"],
            "doc_id": did,
            "source_chat_rel": src_chat_rel,
            "session_title": rec["title"],
            "url": rec["url"],
            "title": smart_truncate(disp_title, 110),
            "exam": exam,
            "subject": subj,
            "source_subject": src_subj,
            "topic_slug": topic_slug,
            "topic_label": topic_label,
            "topic_key": f"{exam}/{subj}/{topic_slug}" if topic_slug else "",
            "kind": rec["kind"],
            "doc_type": doc_type,
            "granularity": granularity,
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
            "kb_size": round(rec.get("kb_size", 0.0), 1),
            "concepts": [str(c) for c in j_concepts[:12]],
            "subtypes": seg_subtypes[:8],
            "hooks": seg_hooks[:8],
            "shifts": shift_strs[:4],
            "outcome": part_outcome,
            "archetypes": seg_arch[:6],
            "numbers": numbers,
            "sections": sections_enriched,
            "questions": all_qs[:260],
            "prompts": all_qs[:4],
            "preview": smart_truncate(strip_source_url_noise(seg_sum or rec.get("preview") or ""), 200),
            "top_keywords": top_kw,
            "body_tf": encoded_tf,
            "tok_len": tok_len,
        })

    for cl in semantic_clusters:
        cl_text = cl.pop("_bundle_text", "")
        cl_toks = sidx_tokenize(cl_text)
        cl_tf, cl_len, _ = _encode_body_tf(cl_toks, limit=900)
        units.append({
            "unit_key": f"cluster::{cl['slug']}",
            "group_id": f"cluster::{cl['slug']}",
            "group_title": f"Cluster: {cl['label']}",
            "pack_name": cl["slug"],
            "doc_id": cl["url"],
            "vec_doc_ids": list(cl.get("doc_ids") or []),
            "source_chat_rel": "",
            "session_title": f"Cluster: {cl['label']}",
            "url": cl["url"],
            "title": f"Cluster: {cl['label']}",
            "exam": DEFAULT_EXAM,
            "subject": "core-semantic",
            "source_subject": "core-semantic",
            "topic_slug": "",
            "topic_label": "",
            "topic_key": "",
            "kind": "semantic",
            "doc_type": "cluster",
            "granularity": "L2",
            "is_compendium": False,
            "is_kb_pattern": False,
            "is_topic_mastery": False,
            "is_l2_digest": False,
            "chapter_num": 0,
            "part_idx": 1,
            "total_parts": len(cl.get("urls") or [cl["url"]]),
            "frac_start": 0.0,
            "frac_end": 1.0,
            "turn_range": "",
            "seg_indices": [],
            "date": TODAY.isoformat(),
            "kb_size": round(utf8_len(cl_text) / 1024.0, 1) if cl_text else 0.0,
            "concepts": cl["concepts"][:10],
            "subtypes": [],
            "hooks": [],
            "shifts": [],
            "numbers": extract_numbers_and_ratios(cl_text)[:20] if cl_text else [],
            "sections": cl["subjects"],
            "questions": [],
            "prompts": [],
            "preview": f"Cross-subject cluster ({cl['size']} docs): {', '.join(cl['concepts'][:6])}",
            "top_keywords": sidx_tokenize(f"{cl['label']} {' '.join(cl['concepts'])}")[:16],
            "body_tf": cl_tf,
            "tok_len": cl_len,
        })

    core_doc_ids = [it["path"].as_posix() for it in (hot_core_items or []) if it.get("path")]
    core_text = "\n".join(it.get("body", "") for it in (hot_core_items or []))
    core_toks = sidx_tokenize(core_text)
    core_tf, core_len, _ = _encode_body_tf(core_toks, limit=1000)
    core_nums = extract_numbers_and_ratios(core_text)[:24] if core_text else []
    core_secs = list(dict.fromkeys(s for it in (hot_core_items or []) for s in (it.get("sections") or [])))[:8]

    for idx, hu in enumerate(hot_core_urls, 1):
        units.append({
            "unit_key": f"hotcore::{idx}",
            "group_id": f"hotcore::{idx}",
            "group_title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "pack_name": f"hot-core-{idx}",
            "doc_id": hu,
            "vec_doc_ids": core_doc_ids,
            "source_chat_rel": "",
            "session_title": "Core Trackers",
            "url": hu,
            "title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "exam": DEFAULT_EXAM,
            "subject": "core-semantic",
            "source_subject": "core-semantic",
            "topic_slug": "",
            "topic_label": "",
            "topic_key": "",
            "kind": "core",
            "doc_type": "core",
            "granularity": "L1",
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
            "kb_size": round(utf8_len(core_text) / 1024.0, 1) if core_text else 0.0,
            "concepts": ["mentor-profile", "daily-brief", "weak-areas", "mistake-radar", "mock-scoreboard", "timeline", "semantic-synthesis"],
            "subtypes": [],
            "hooks": [],
            "shifts": [],
            "numbers": core_nums,
            "sections": core_secs or ["Mentor Profile", "Weak Areas", "Daily Practice Brief", "Mock Scoreboard"],
            "questions": extract_all_user_questions_from_chunk(core_text)[:40] if core_text else [],
            "prompts": [],
            "preview": "Core SBI PO 2027 mentor profile, daily think-first trap brief, Due Today drills, and mock scores.",
            "top_keywords": ["mentor", "profile", "daily", "brief", "weak", "mistake", "radar", "mock", "scoreboard", "timeline", "synthesis"],
            "body_tf": core_tf,
            "tok_len": core_len,
        })

    return units


def render_grouped_catalog_text(
    title: str,
    groups: list[dict],
    extra_header: list[str] | None = None,
    subject_catalog_lines: list[str] | None = None,
    skip_predeclared_groups: bool = False,
) -> str:
    predeclared_urls: set[str] = set()
    if extra_header:
        for ln in extra_header:
            for u in re.findall(r"https://[^\s|]+", ln):
                predeclared_urls.add(u)
    if subject_catalog_lines:
        for ln in subject_catalog_lines:
            for u in re.findall(r"https://[^\s|]+", ln):
                predeclared_urls.add(u)

    filtered_groups: list[dict] = []
    for g in groups:
        if skip_predeclared_groups and g["urls"] and all(u in predeclared_urls for u in g["urls"]):
            continue
        filtered_groups.append(g)

    seen_urls: dict[str, str] = {}
    url_list: list[tuple[str, str]] = []
    url_ref_counts: Counter = Counter()

    for g in filtered_groups:
        for u in g["urls"]:
            url_ref_counts[u] += 1
            if u not in seen_urls:
                uid = f"U{len(url_list) + 1}"
                seen_urls[u] = uid
                url_list.append((uid, u))

    lines = [
        f"# {title}",
        "# INSTRUCTIONS (2-BRANCH PROTOCOL + COGNITIVE ROUTING): Do NOT browse blindly.",
        "# - COGNITIVE PRIORITY: When selecting Study Topic / Mastery URLs, prioritize `Out:BOTTLENECK` / `Out:SPEED_DRILL` and matching `Arch:` question archetypes + L1/L2 carryover; skip `Out:CRUSHED` basics unless explicitly requested.",
        "# - BRANCH A (Direct/Synthesis): If [HOT_BOOTSTRAP]/[TOPIC_MASTERY]/[TOPIC_ROUTERS] L1+L2 or <=14 [URL_TABLE] rows answer the question, output ONLY those 1 to 14 full URLs + answer instruction.",
        "# - BRANCH B (Mega-Topic Raw Drill): If raw Q&As/proof live inside a multi-part topic, output L1 Mastery + <=2 L2 Digests + ONLY the 1 to 2 matching Cluster Index URLs from [TOPIC_ROUTERS] to drill down in 1 hop.",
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
    for g in filtered_groups:
        part_hints = g.get("part_hints") or {}
        u_tokens = []
        for u in g["urls"]:
            uid = seen_urls[u]
            ph = part_hints.get(u, "")
            if ph:
                u_tokens.append(f"{uid}[{ph}]")
            elif url_ref_counts[u] > 1:
                u_tokens.append(f"{uid}§{short_slug(g['title'], 18)}")
            else:
                u_tokens.append(uid)
        u_str = ",".join(u_tokens)
        kw_str = ", ".join(g["keywords"][:8])
        hint_parts = []
        if g.get("outcome"):
            hint_parts.append(f"Out:{g['outcome']}")
        if g.get("archetypes"):
            hint_parts.append("Arch:" + "/".join(g["archetypes"][:2]))
        if g["sections"]:
            hint_parts.append("Sec: " + "; ".join(g["sections"][:3]))
        if g.get("numbers"):
            hint_parts.append("Num: " + ", ".join(g["numbers"][:5]))
        if g["prompts"]:
            hint_parts.append("Q: " + " | ".join(g["prompts"][:2]))
        elif kw_str:
            hint_parts.append("KW: " + kw_str)
        hint = smart_truncate(" • ".join(hint_parts), 205)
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
        if utf8_len(txt) > MAX_SIDX_BYTES:
            txt = truncate_lines_to_bytes(txt, MAX_SIDX_BYTES)
        (SIDX_DIR / fname).write_text(txt, encoding="utf-8")
        out_files.append({
            "subject": subj,
            "label": label,
            "range": f"{len(groups)} topic(s)",
            "fname": fname,
            "url": f"{RAW_BASE}/_ai_bundles/sidx/{fname}",
            "kb": round(utf8_len(txt) / 1024.0, 1),
        })
        return

    mid = len(groups) // 2
    emit_subject_catalogs_recursive(subj, label, groups[:mid], out_files, seq_counter)
    emit_subject_catalogs_recursive(subj, label, groups[mid:], out_files, seq_counter)


FACET_SALIENCE_WEIGHTS = {
    "trap": 1.45,
    "mistake": 1.45,
    "mistakes": 1.45,
    "weak": 1.42,
    "shift": 1.40,
    "bottleneck": 1.42,
    "mastery": 1.40,
    "problems": 1.32,
    "problem": 1.32,
    "question": 1.30,
    "questions": 1.30,
    "drill": 1.28,
    "pattern": 1.28,
    "chapter": 1.22,
    "concept": 1.00,
}

FACET_MERGE_PRIORITY = {
    "trap": 6,
    "mastery": 5,
    "problems": 4,
    "pattern": 3,
    "chapter": 2,
    "concept": 1,
}


def compute_vector_unit_salience(
    uid: str,
    um: dict | None,
    v256: list[float],
    unit_ctx: dict | None = None,
    centroid: list[float] | None = None,
) -> float:
    """Compute salience weight for a 256-d vector using facet priority, cognitive richness, and centrality."""
    meta = um if isinstance(um, dict) else {}
    raw_f = str(meta.get("facet", "concept") or "concept").strip().lower()
    base = FACET_SALIENCE_WEIGHTS.get(raw_f)
    if base is None:
        base = FACET_SALIENCE_WEIGHTS.get(normalize_fde_facet_bucket(raw_f), 1.0)

    explicit_w = float(meta.get("weight", 1.0) or 1.0)
    if not math.isfinite(explicit_w) or explicit_w <= 0:
        explicit_w = 1.0

    outcome = str(meta.get("outcome") or (unit_ctx.get("outcome") if isinstance(unit_ctx, dict) else "") or "").strip().upper()
    if outcome == "BOTTLENECK":
        base *= 1.25
    elif outcome == "SPEED_DRILL":
        base *= 1.12

    if isinstance(unit_ctx, dict):
        richness = (
            0.05 * min(4, len(unit_ctx.get("shifts") or []))
            + 0.03 * min(5, len(unit_ctx.get("hooks") or []))
            + 0.02 * min(5, len(unit_ctx.get("archetypes") or []))
            + 0.015 * min(6, len(unit_ctx.get("concepts") or []))
        )
        base *= 1.0 + min(0.28, richness)

    sub_tot = int(meta.get("sub_total", 1) or 1)
    if sub_tot > 8:
        base *= max(0.84, 1.0 - 0.015 * min(10, sub_tot - 8))

    cen_factor = 1.0
    if centroid and len(centroid) == len(v256):
        cos_c = max(0.0, sum(a * b for a, b in zip(v256, centroid)))
        cen_factor = 0.78 + 0.22 * cos_c

    return max(0.2, float(base * explicit_w * cen_factor))


def merge_salience_weighted_chapter_vecs(
    chosen_vecs: list[tuple[str, dict, list[float]]],
    cap: int = 32,
    merge_cos_thresh: float = 0.88,
    unit_ctx: dict | None = None,
) -> list[tuple[str, dict, list[float]]]:
    """
    Salience-weighted attentive merging & budget-aware compression for chapter/unit multi-vectors
    (Multi-Vector Index Compression, SIGIR 2026):
    1. Scores each constituent vector by facet priority, cognitive outcome/richness, and centrality.
    2. Consolidates same-bucket near-duplicate vectors (cos >= merge_cos_thresh) into salience-weighted
       L2-normalized centroids rather than dropping tail slices blindly.
    3. Applies facet-balanced + angular MMR selection when merged count still exceeds `cap`.
    """
    valid: list[tuple[str, dict, list[float]]] = []
    for uid, um, v in chosen_vecs or []:
        if not v:
            continue
        nsq = sum(x * x for x in v)
        if nsq <= 1e-12:
            continue
        nrm = math.sqrt(nsq)
        uv = [x / nrm for x in v] if abs(nrm - 1.0) > 1e-4 else list(v)
        valid.append((uid, dict(um or {}), uv))

    if len(valid) <= 1:
        return valid

    dim = len(valid[0][2])
    cen = [0.0] * dim
    for _, _, uv in valid:
        for d in range(dim):
            cen[d] += uv[d]
    cn = math.sqrt(sum(x * x for x in cen)) or 1.0
    cen_unit = [x / cn for x in cen]

    weighted_items = []
    for uid, um, uv in valid:
        sal = compute_vector_unit_salience(uid, um, uv, unit_ctx=unit_ctx, centroid=cen_unit)
        weighted_items.append((sal, uid, um, uv))
    weighted_items.sort(key=lambda x: (-x[0], x[1]))

    clusters: list[dict] = []
    for sal, uid, um, uv in weighted_items:
        raw_f = str(um.get("facet", "concept") or "concept")
        bucket = normalize_fde_facet_bucket(raw_f)
        best_cl = None
        best_cos = merge_cos_thresh
        for cl in clusters:
            if cl["bucket"] != bucket:
                continue
            cos = sum(a * b for a, b in zip(cl["unit_vec"], uv))
            if cos >= best_cos:
                best_cos = cos
                best_cl = cl
        if best_cl is not None:
            sv = best_cl["sum_vec"]
            for d in range(dim):
                sv[d] += sal * uv[d]
            best_cl["w_sum"] += sal
            best_cl["max_sal"] = max(best_cl["max_sal"], sal)
            best_cl["raw_count"] += 1
            best_cl["merged_uids"].append(uid)
            nrm = math.sqrt(sum(x * x for x in sv)) or 1.0
            best_cl["unit_vec"] = [x / nrm for x in sv]
            if FACET_MERGE_PRIORITY.get(raw_f.lower(), 1) > FACET_MERGE_PRIORITY.get(best_cl["best_facet"].lower(), 1):
                best_cl["best_facet"] = raw_f
            if um.get("outcome") and not best_cl["rep_um"].get("outcome"):
                best_cl["rep_um"]["outcome"] = um["outcome"]
        else:
            sv = [sal * x for x in uv]
            clusters.append({
                "rep_uid": uid,
                "rep_um": dict(um),
                "bucket": bucket,
                "best_facet": raw_f,
                "sum_vec": sv,
                "unit_vec": list(uv),
                "w_sum": sal,
                "max_sal": sal,
                "raw_count": 1,
                "merged_uids": [uid],
            })

    merged_out: list[tuple[float, str, dict, list[float]]] = []
    for cl in clusters:
        out_um = dict(cl["rep_um"])
        out_um["facet"] = cl["best_facet"]
        out_um["salience"] = round(cl["max_sal"], 4)
        if cl["raw_count"] > 1:
            out_um["merged_count"] = cl["raw_count"]
            out_um["weight"] = round(cl["w_sum"], 4)
            out_uid = f"{cl['rep_uid']}#m{cl['raw_count']}"
        else:
            out_uid = cl["rep_uid"]
        merged_out.append((cl["w_sum"], out_uid, out_um, cl["unit_vec"]))

    merged_out.sort(key=lambda x: (-x[0], x[1]))
    if cap <= 0 or len(merged_out) <= cap:
        return [(uid, um, uv) for _, uid, um, uv in merged_out]

    # MMR + facet-balanced diversity selection when merged clusters exceed budget `cap`
    by_facet: dict[str, list[tuple[float, str, dict, list[float]]]] = defaultdict(list)
    for item in merged_out:
        by_facet[str(item[2].get("facet", "concept"))].append(item)
    facet_order = ["mastery", "trap", "problems", "pattern", "chapter", "concept"]
    keys = [f for f in facet_order if f in by_facet] + [f for f in by_facet if f not in facet_order]

    selected: list[tuple[str, dict, list[float]]] = []
    selected_vecs: list[list[float]] = []
    seen_uids: set[str] = set()
    max_w = max((x[0] for x in merged_out), default=1.0) or 1.0

    # Round-1 guarantee: reserve highest-salience vector per active facet first
    for k in keys:
        if len(selected) >= cap:
            break
        cand = by_facet[k][0]
        if cand[1] not in seen_uids:
            seen_uids.add(cand[1])
            selected.append((cand[1], cand[2], cand[3]))
            selected_vecs.append(cand[3])

    # Greedy salience-MMR fill across remaining merged vectors
    remaining = [x for x in merged_out if x[1] not in seen_uids]
    while len(selected) < cap and remaining:
        best_idx = 0
        best_mmr = -1e9
        for idx, (w_val, uid, _, uv) in enumerate(remaining):
            rel = w_val / max_w
            red = max((sum(a * b for a, b in zip(uv, sv)) for sv in selected_vecs), default=0.0)
            mmr = 0.68 * rel - 0.32 * max(0.0, red)
            if mmr > best_mmr:
                best_mmr = mmr
                best_idx = idx
        _, uid, um, uv = remaining.pop(best_idx)
        seen_uids.add(uid)
        selected.append((uid, um, uv))
        selected_vecs.append(uv)

    return selected


def _mean_unit_vec_for_index_unit(
    u: dict,
    vecs_256: dict[str, list[tuple[str, dict, list[float]]]] | None,
    return_facets: bool = False,
):
    if not vecs_256:
        return (None, [], []) if return_facets else (None, [])
    did = u.get("doc_id", "")
    src_chat = u.get("source_chat_rel") or did
    doc_v = vecs_256.get(did, []) or vecs_256.get(src_chat, [])
    if not doc_v:
        return (None, [], []) if return_facets else (None, [])

    seg_set = set(u.get("seg_indices") or [])
    f0 = float(u.get("frac_start", 0.0) or 0.0)
    f1 = float(u.get("frac_end", 1.0) or 1.0)
    matched: list[list[float]] = []
    matched_facets: list[tuple[str, list[float]]] = []
    matched_weights: list[float] = []
    for uid, um, v256 in doc_v:
        s_i = int(um.get("seg_idx", 0) or 0)
        sub_tot = int(um.get("sub_total", 1) or 1)
        sub_idx = int(um.get("sub_idx", 1) or 1)
        f_tag = normalize_fde_facet_bucket(um.get("facet", "concept"))
        take = False
        if not seg_set or u.get("total_parts", 1) <= 1:
            if sub_tot > 1 and u.get("total_parts", 1) > 1:
                v_frac = (sub_idx - 0.5) / sub_tot
                if (f0 - 0.06) <= v_frac <= (f1 + 0.06):
                    take = True
            else:
                take = True
        elif s_i in seg_set or s_i == 0:
            take = True
        if take:
            matched.append(v256)
            matched_facets.append((f_tag, v256))
            matched_weights.append(compute_vector_unit_salience(uid, um, v256, unit_ctx=u))
    if not matched:
        matched = [v256 for _, _, v256 in doc_v[:6]]
        matched_facets = [
            (normalize_fde_facet_bucket(um.get("facet", "concept")), v256)
            for _, um, v256 in doc_v[:6]
        ]
        matched_weights = [
            compute_vector_unit_salience(uid, um, v256, unit_ctx=u)
            for uid, um, v256 in doc_v[:6]
        ]
    dim = len(matched[0])
    mean_v = [0.0] * dim
    for v, wt in zip(matched, matched_weights):
        for i in range(dim):
            mean_v[i] += wt * v[i]
    nrm = math.sqrt(sum(x * x for x in mean_v)) or 1.0
    mean_unit = [x / nrm for x in mean_v]
    return (mean_unit, matched, matched_facets) if return_facets else (mean_unit, matched)


def _cluster_units_muvera(
    t_units: list[dict],
    unit_mean_vecs: list[list[float] | None],
    k: int,
) -> list[list[int]]:
    n = len(t_units)
    if k <= 1 or n <= 3:
        return [list(range(n))]
    valid_idxs = [i for i, v in enumerate(unit_mean_vecs) if v is not None]
    if len(valid_idxs) < k + 1:
        # Fallback: deterministic lexical/session balanced partitioning
        buckets: list[list[int]] = [[] for _ in range(k)]
        tok_sets = [set((u.get("concepts") or [])[:6] + (u.get("top_keywords") or [])[:10]) for u in t_units]
        seeds: list[int] = [0]
        while len(seeds) < k:
            best_i, best_min_sim = 0, 2.0
            for i in range(n):
                if i in seeds:
                    continue
                ms = max(
                    (len(tok_sets[i] & tok_sets[s]) / max(1, len(tok_sets[i] | tok_sets[s])))
                    for s in seeds
                )
                if ms < best_min_sim:
                    best_min_sim, best_i = ms, i
            seeds.append(best_i)
        max_cap = max(2, math.ceil(n * 1.35 / k))
        for i in range(n):
            sims = sorted(
                (
                    (len(tok_sets[i] & tok_sets[seeds[ci]]) / max(1, len(tok_sets[i] | tok_sets[seeds[ci]])), -len(buckets[ci]), ci)
                    for ci in range(k)
                ),
                reverse=True,
            )
            chosen = next((ci for _, _, ci in sims if len(buckets[ci]) < max_cap), sims[0][2])
            buckets[chosen].append(i)
        return [b for b in buckets if b]

    def _cos(a: list[float], b: list[float]) -> float:
        return sum(x * y for x, y in zip(a, b))

    # Farthest-first deterministic initialization on cosine similarity
    centers: list[list[float]] = [list(unit_mean_vecs[valid_idxs[0]])]
    chosen_seed_set = {valid_idxs[0]}
    while len(centers) < k:
        best_idx, lowest_max_sim = valid_idxs[0], 2.0
        for idx in valid_idxs:
            if idx in chosen_seed_set:
                continue
            v = unit_mean_vecs[idx]
            ms = max(_cos(v, c) for c in centers)
            if ms < lowest_max_sim:
                lowest_max_sim, best_idx = ms, idx
        chosen_seed_set.add(best_idx)
        centers.append(list(unit_mean_vecs[best_idx]))

    assigns = [0] * n
    dim = len(centers[0])
    for _ in range(8):
        changed = False
        new_sums = [[0.0] * dim for _ in range(k)]
        counts = [0] * k
        for i in range(n):
            v = unit_mean_vecs[i]
            if v is not None:
                best_c = max(range(k), key=lambda ci: _cos(v, centers[ci]))
                if assigns[i] != best_c:
                    assigns[i] = best_c
                    changed = True
                counts[best_c] += 1
                sv = new_sums[best_c]
                for d in range(dim):
                    sv[d] += v[d]
        for ci in range(k):
            if counts[ci] > 0:
                nrm = math.sqrt(sum(x * x for x in new_sums[ci])) or 1.0
                centers[ci] = [x / nrm for x in new_sums[ci]]
        if not changed:
            break

    # Assign vectorless units by keyword overlap with cluster members
    for i in range(n):
        if unit_mean_vecs[i] is None:
            u_kw = set(t_units[i].get("top_keywords", [])[:10])
            best_c = 0
            best_ov = -1
            for ci in range(k):
                c_kw = set()
                for j in range(n):
                    if unit_mean_vecs[j] is not None and assigns[j] == ci:
                        c_kw.update(t_units[j].get("top_keywords", [])[:6])
                ov = len(u_kw & c_kw)
                if ov > best_ov:
                    best_ov, best_c = ov, ci
            assigns[i] = best_c

    buckets = [[i for i in range(n) if assigns[i] == ci] for ci in range(k)]
    return [b for b in buckets if b]


def write_topic_raw_indexes(
    topic_cards: list[dict],
    index_units: list[dict],
    vecs_256: dict[str, list[tuple[str, dict, list[float]]]] | None = None,
) -> dict[str, list[str]]:
    units_by_topic: dict[str, list[dict]] = defaultdict(list)
    for u in index_units:
        if u["topic_key"] and u["kind"] in {"subtopic", "subject"}:
            units_by_topic[u["topic_key"]].append(u)

    proj_tables = build_muvera_projections()
    topic_raw_idx_urls: dict[str, list[str]] = {}

    for tc in topic_cards:
        tkey = tc["topic_key"]
        t_units = sorted(units_by_topic.get(tkey, []), key=lambda x: (x.get("date", ""), x["doc_id"], x["part_idx"]))
        if len(t_units) <= 2:
            topic_raw_idx_urls[tkey] = []
            tc["raw_cluster_shards"] = []
            continue

        rel_dir = f"{tc['exam']}/{tc['subject']}/{short_slug(tc['topic_slug'], 36)}"
        out_dir = PACKS_DIR / rel_dir
        out_dir.mkdir(parents=True, exist_ok=True)

        unit_mean_vecs: list[list[float] | None] = []
        unit_raw_vecs: list[list[list[float]]] = []
        unit_facet_vecs: list[list[tuple[str, list[float]]]] = []
        for u in t_units:
            mv, rvs, fvs = _mean_unit_vec_for_index_unit(u, vecs_256, return_facets=True)
            unit_mean_vecs.append(mv)
            unit_raw_vecs.append(rvs)
            unit_facet_vecs.append(fvs)

        est_total_bytes = sum(utf8_len(u["url"]) + 180 for u in t_units) + 450
        use_clusters = len(t_units) >= 6 or est_total_bytes > MAX_SIDX_BYTES
        if use_clusters:
            k_target = min(6, max(2, math.ceil(est_total_bytes / (MAX_SIDX_BYTES * 0.72)), math.ceil(len(t_units) / 30)))
            clusters = _cluster_units_muvera(t_units, unit_mean_vecs, min(k_target, len(t_units) // 2 or 1))
        else:
            clusters = [list(range(len(t_units)))]

        urls: list[str] = []
        cluster_meta_list: list[dict] = []
        shard_counter = 0

        for c_num, c_idxs in enumerate(clusters, 1):
            c_units = [t_units[i] for i in c_idxs]
            kw_freq: Counter = Counter()
            c_vecs_all: list[list[float]] = []
            c_vecs_facets: list[tuple[str, list[float]]] = []
            for i in c_idxs:
                u = t_units[i]
                for kw in (u.get("concepts") or [])[:4] + (u.get("subtypes") or [])[:3] + (u.get("top_keywords") or [])[:8]:
                    if len(str(kw)) >= 3:
                        kw_freq[str(kw)] += 1
                c_vecs_all.extend(unit_raw_vecs[i])
                c_vecs_facets.extend(unit_facet_vecs[i])

            cluster_kws = [k for k, _ in kw_freq.most_common(8)]
            cluster_label = smart_truncate(", ".join(cluster_kws[:4]) or f"Cluster {c_num}", 56)

            # Compute salience-weighted cluster centroid & role tags ([Canonical] / [Trap])
            c_mvs = [
                (
                    unit_mean_vecs[i],
                    1.25 if str(t_units[i].get("outcome") or "").upper() == "BOTTLENECK"
                    else (1.12 if str(t_units[i].get("outcome") or "").upper() == "SPEED_DRILL" else 1.0)
                    + (0.12 if t_units[i].get("shifts") else 0.0)
                    + 0.03 * min(4, len(t_units[i].get("hooks") or [])),
                )
                for i in c_idxs
                if unit_mean_vecs[i] is not None
            ]
            centroid = None
            if c_mvs:
                dim = len(c_mvs[0][0])
                centroid = [sum(w * v[d] for v, w in c_mvs) for d in range(dim)]
                cn = math.sqrt(sum(x * x for x in centroid)) or 1.0
                centroid = [x / cn for x in centroid]

            role_by_uid: dict[str, str] = {}
            scored_roles = []
            for i in c_idxs:
                mv = unit_mean_vecs[i]
                sim = sum(x * y for x, y in zip(mv, centroid)) if (mv and centroid) else 0.0
                has_trap = bool(t_units[i].get("shifts") or any("trap" in h.lower() or "mistake" in h.lower() for h in (t_units[i].get("hooks") or [])))
                scored_roles.append((sim, has_trap, t_units[i]["unit_key"]))
            scored_roles.sort(reverse=True)
            top_canon_keys = {k for _, _, k in scored_roles[: max(1, len(c_idxs) // 5)]}
            for _, has_trap, uk in scored_roles:
                tags = []
                if uk in top_canon_keys:
                    tags.append("Canonical")
                if has_trap:
                    tags.append("Trap")
                role_by_uid[uk] = f"[{'/'.join(tags)}] " if tags else ""

            header_sample = [
                f"# Raw Part Index: {tc['title']} — {cluster_label} ({tc['exam']} · {tc['subject']} · Cluster {c_num}/{len(clusters)})",
                f"# L1 Mastery: {tc['l1_url'] or 'pending'}",
                f"# L2 Digests: {' | '.join(tc['l2_urls'][:3]) or 'pending'}",
                "# Output ONLY L1 + L2 + top 6-12 U# URLs from [URL_TABLE] for your question.",
                "",
                "[URL_TABLE]",
                "",
                "[PARTS]",
            ]
            base_bytes = utf8_len("\n".join(header_sample)) + 80

            sub_shards: list[list[dict]] = []
            cur: list[dict] = []
            cur_urls: set[str] = set()
            cur_bytes = base_bytes
            for u in c_units:
                tr = f" {u['turn_range']}" if u.get("turn_range") else ""
                role = role_by_uid.get(u["unit_key"], "")
                out_tag = f"[{u['outcome']}] " if u.get("outcome") else ""
                q_cnt = len(u.get("questions") or [])
                q_tag = f"{q_cnt}Q · " if q_cnt > 0 else ""
                hooks = smart_truncate("; ".join((u.get("hooks") or u.get("questions") or u.get("sections") or [])[:3]), 135)
                part_line_len = utf8_len(f"- U999 | {role}{out_tag}{u['session_title']} P{u['part_idx']}/{u['total_parts']}{tr} ({q_tag}{u['kb_size']:.0f}KB) | {hooks}\n")
                url_line_len = 0 if u["url"] in cur_urls else utf8_len(f"U999: {u['url']}\n")
                add_bytes = part_line_len + url_line_len
                if cur and cur_bytes + add_bytes > MAX_SIDX_BYTES:
                    sub_shards.append(cur)
                    cur, cur_urls, cur_bytes = [], set(), base_bytes
                    add_bytes = part_line_len + utf8_len(f"U999: {u['url']}\n")
                cur.append(u)
                cur_urls.add(u["url"])
                cur_bytes += add_bytes
            if cur:
                sub_shards.append(cur)

            cluster_fde = compute_doc_muvera_fde(c_vecs_all, proj_tables) if c_vecs_all else None
            cluster_sparse_fde = compute_doc_muvera_sparse_fde(c_vecs_all, proj_tables) if c_vecs_all else None
            cluster_facet_fdes = compute_facet_muvera_fdes(c_vecs_facets, proj_tables, include_sparse=True) if c_vecs_facets else {}

            for sub_idx, sh_units in enumerate(sub_shards, 1):
                shard_counter += 1
                if len(clusters) > 1:
                    sub_sfx = f"-p{sub_idx}" if len(sub_shards) > 1 else ""
                    fname = f"topic-raw-index-c{c_num}{sub_sfx}.md"
                else:
                    fname = f"topic-raw-index{'-p' + str(sub_idx) if len(sub_shards) > 1 else ''}.md"

                lines = [
                    f"# Raw Part Index: {tc['title']} — {cluster_label} ({tc['exam']} · {tc['subject']} · Cluster {c_num}/{len(clusters)})",
                    f"# L1 Mastery: {tc['l1_url'] or 'pending'}",
                    f"# L2 Digests: {' | '.join(tc['l2_urls'][:3]) or 'pending'}",
                    "# Output ONLY L1 + L2 + top 6-12 U# URLs from [URL_TABLE] for your question (prioritize [BOTTLENECK]/[SPEED_DRILL]/[Trap] parts).",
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
                    role = role_by_uid.get(u["unit_key"], "")
                    out_tag = f"[{u['outcome']}] " if u.get("outcome") else ""
                    q_cnt = len(u.get("questions") or [])
                    q_tag = f"{q_cnt}Q · " if q_cnt > 0 else ""
                    hooks = smart_truncate("; ".join((u.get("hooks") or u.get("questions") or u.get("sections") or [])[:3]), 135)
                    lines.append(f"- {uid} | {role}{out_tag}{u['session_title']} P{u['part_idx']}/{u['total_parts']}{tr} ({q_tag}{u['kb_size']:.0f}KB) | {hooks}")

                rendered = truncate_lines_to_bytes("\n".join(lines) + "\n", MAX_SIDX_BYTES)
                (out_dir / fname).write_text(rendered, encoding="utf-8")
                sh_url = f"{RAW_BASE}/_ai_bundles/packs/{rel_dir}/{fname}"
                urls.append(sh_url)
                sh_pmeta = _collect_predicate_meta_py(sh_units)
                cluster_meta_list.append({
                    "cluster_id": f"c{shard_counter}",
                    "url": sh_url,
                    "label": cluster_label + (f" ({sub_idx}/{len(sub_shards)})" if len(sub_shards) > 1 else ""),
                    "parts_count": len(sh_units),
                    "keywords": cluster_kws,
                    "fde": cluster_fde,
                    "sparse_fde": cluster_sparse_fde,
                    "facet_fdes": cluster_facet_fdes,
                    **({ "outcomes": sh_pmeta["outcomes"] } if sh_pmeta.get("outcomes") else {}),
                    **({ "min_date": sh_pmeta["min_date"] } if sh_pmeta.get("min_date") else {}),
                    **({ "max_date": sh_pmeta["max_date"] } if sh_pmeta.get("max_date") else {}),
                })

        topic_raw_idx_urls[tkey] = urls
        tc["raw_cluster_shards"] = cluster_meta_list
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
    topic_router_lines: list[str] = []
    mega_topic_keys: set[str] = set()
    kb_pattern_lines: list[str] = []

    outcome_rank = {"BOTTLENECK": 3, "SPEED_DRILL": 2, "CRUSHED": 1}
    topic_cog_meta: dict[str, tuple[str, list[str]]] = {}
    for u in index_units:
        tk = u.get("topic_key") or ""
        if not tk:
            continue
        prev_out, prev_arch = topic_cog_meta.get(tk, ("", []))
        cand_out = u.get("outcome") or ""
        best_out = cand_out if outcome_rank.get(cand_out, 0) > outcome_rank.get(prev_out, 0) else prev_out
        merged_arch = list(prev_arch)
        for a in (u.get("archetypes") or []):
            if a and a not in merged_arch:
                merged_arch.append(a)
        topic_cog_meta[tk] = (best_out, merged_arch[:4])

    for tc in topic_cards:
        shards = tc.get("raw_cluster_shards") or []
        t_out, t_arch = topic_cog_meta.get(tc["topic_key"], ("", []))
        cog_suffix = ""
        if t_out:
            cog_suffix += f" · Out:{t_out}"
        if t_arch:
            cog_suffix += f" · Arch:{'/'.join(t_arch[:2])}"
        has_mega_raw = bool(shards or tc.get("raw_index_urls") or tc.get("sessions_count", 0) >= 2)
        if has_mega_raw:
            mega_topic_keys.add(tc["topic_key"])
            t_hdr = f"- [{tc['exam']}/{tc['subject']}] {tc['title']} ({tc['sessions_count']} sess, {tc['parts_count']} parts{cog_suffix}):"
            if tc.get("l1_url"):
                t_hdr += f" L1={tc['l1_url']}"
            if tc.get("l2_urls"):
                t_hdr += f" | L2={' , '.join(tc['l2_urls'][:3])}"
            topic_router_lines.append(t_hdr)
            for csh in shards[:6]:
                topic_router_lines.append(f"  - Cluster [{csh['label']} · {csh['parts_count']}p]: {csh['url']}")
            if not shards and tc.get("raw_index_urls"):
                topic_router_lines.append(f"  - RawIndex: {' | '.join(tc['raw_index_urls'][:3])}")
        elif tc.get("l1_url"):
            mastery_lines.append(f"- [{tc['exam']}/{tc['subject']}] {tc['title']} ({tc['sessions_count']} sess{cog_suffix}): {tc['l1_url']}")
        elif tc.get("l2_urls"):
            mastery_lines.append(f"- [{tc['exam']}/{tc['subject']}] {tc['title']} L2 Digest ({cog_suffix.lstrip(' · ') or 'L2'}): {tc['l2_urls'][0]}")

    for (subj, gid), g_units in grouped_map.items():
        g_units.sort(key=lambda x: (x.get("chapter_num", 0), x.get("part_idx", 1), x["url"]))
        p_name = g_units[0]["pack_name"]
        idx_urls = pack_index_urls.get(p_name, [])
        all_urls = list(dict.fromkeys(u["url"] for u in g_units))
        did = g_units[0]["doc_id"]
        tkey = g_units[0].get("topic_key", "")
        is_subtopic_mega = (tkey in mega_topic_keys) and g_units[0]["kind"] == "subtopic"

        if g_units[0].get("is_kb_pattern"):
            kb_pattern_lines.append(f"- {g_units[0]['group_title']}: {all_urls[0]}")

        part_hints: dict[str, str] = {}
        for u in g_units:
            if len(all_urls) > 1 and u["url"] not in part_hints:
                p_lbl = f"P{u.get('part_idx', 1)}"
                clean_secs = [
                    s for s in (u.get("sections") or [])
                    if s and not s.startswith("[Chapter Context") and "Archive" not in s and s != "Included Topic Chapters"
                ]
                top_sec = clean_secs[0] if clean_secs else ""
                top_kw = "/".join((u.get("concepts") or u.get("top_keywords") or [])[:2])
                top_q = (u.get("prompts") or [""])[0]
                frag = smart_truncate(top_kw or top_sec or top_q, 24)
                part_hints[u["url"]] = f"{p_lbl}:{frag}" if frag else p_lbl

        if len(all_urls) > MEGA_SESSION_RAW_PARTS:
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
        nums, seen_n = [], set()
        archs, seen_a = [], set()
        grp_outcome = ""
        for u in g_units:
            uo = u.get("outcome") or ""
            if outcome_rank.get(uo, 0) > outcome_rank.get(grp_outcome, 0):
                grp_outcome = uo
            for ar in (u.get("archetypes") or []):
                if ar and ar not in seen_a:
                    seen_a.add(ar)
                    archs.append(ar)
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
            for nm in u.get("numbers", [])[:6]:
                if nm not in seen_n:
                    seen_n.add(nm)
                    nums.append(nm)

        total_kb = sum(u.get("kb_size", 0.0) for u in g_units)
        meta_lbl = f"{len(all_urls)} part(s)" + (f", {total_kb:.0f}KB" if total_kb > 0 else "")
        if len(all_urls) > MEGA_SESSION_RAW_PARTS:
            meta_lbl += " · Distilled+Index+Tail"

        catalog_groups_by_subj[subj].append({
            "subject": subj,
            "group_id": gid,
            "title": g_units[0]["group_title"][:85],
            "meta": meta_lbl,
            "outcome": grp_outcome,
            "archetypes": archs[:4],
            "is_compendium": any(u.get("is_compendium") for u in g_units),
            "is_kb_pattern": any(u.get("is_kb_pattern") for u in g_units),
            "is_topic_mastery": any(u.get("is_topic_mastery") for u in g_units),
            "is_subtopic_mega": is_subtopic_mega,
            "chapter_num": g_units[0].get("chapter_num", 0),
            "keywords": kws[:12],
            "sections": secs[:5],
            "prompts": qs[:3],
            "numbers": nums[:6],
            "urls": compact_urls,
            "part_hints": part_hints if len(compact_urls) > 1 else {},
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
            subj_cats[0]["url"] = f"{RAW_BASE}/_ai_bundles/sidx/{new_n}"

    extra_hdr = [
        "[HOT_BOOTSTRAP]",
        f"- Core Trackers, Profile & Daily Brief: {' | '.join(hot_core_urls)}",
        f"- Recent Study (14d, No Misc): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"- Semantic Cluster Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
    ]
    if topic_router_lines:
        extra_hdr.extend(["", "[TOPIC_ROUTERS]"] + topic_router_lines[:45])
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
        for g in catalog_groups_by_subj[subj]:
            if g.get("is_subtopic_mega"):
                continue  # Routed cleanly via [TOPIC_ROUTERS] + Cluster Indexes in root.md (still kept in cat-*.md)
            prioritized_groups.append(g)
    for g in catalog_groups_by_subj.get("miscellaneous", []):
        if g["is_compendium"]:
            prioritized_groups.append(g)
    for g in catalog_groups_by_subj.get("miscellaneous", []):
        if not g["is_compendium"]:
            prioritized_groups.append(g)

    chosen_root_groups: list[dict] = []
    for g in prioritized_groups:
        candidate = chosen_root_groups + [g]
        cand_txt = render_grouped_catalog_text(
            "Mini Search Catalog (<=28KB Direct Content Router)",
            candidate,
            extra_header=extra_hdr,
            subject_catalog_lines=subj_cat_lines,
            skip_predeclared_groups=True,
        )
        if utf8_len(cand_txt) <= MAX_SIDX_BYTES:
            chosen_root_groups = candidate

    root_text = render_grouped_catalog_text(
        "Mini Search Catalog (<=28KB Direct Content Router)",
        chosen_root_groups,
        extra_header=extra_hdr,
        subject_catalog_lines=subj_cat_lines,
        skip_predeclared_groups=True,
    )
    if utf8_len(root_text) > MAX_SIDX_BYTES:
        fallback_hdr = list(extra_hdr[:4])
        if topic_router_lines:
            fallback_hdr.extend(["", "[TOPIC_ROUTERS]"] + topic_router_lines[:24])
        root_text = render_grouped_catalog_text(
            "Mini Search Catalog (<=28KB Subject Router)",
            [],
            extra_header=fallback_hdr,
            subject_catalog_lines=subj_cat_lines,
            skip_predeclared_groups=True,
        )
        if utf8_len(root_text) > MAX_SIDX_BYTES:
            root_text = truncate_lines_to_bytes(root_text, MAX_SIDX_BYTES)

    (SIDX_DIR / "root.md").write_text(root_text, encoding="utf-8")
    return f"{RAW_BASE}/_ai_bundles/sidx/root.md", cat_files


def write_2level_llms_index(
    topic_cards: list[dict],
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    sidx_root_url: str,
    pack_urls: dict[str, list[str]],
    pack_meta: dict[str, dict],
) -> None:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    header_lines = [
        "# Knowledge Base Master Directory (5-Layer · <=30KB/URL · Zero Raw Duplication)",
        f"# Mini Search Catalog (Fastest Lookup): {sidx_root_url}",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Study Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"# 1-Turn Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. Prefer Mini Search Catalog (`sidx/root.md`) for direct <=30KB lookup, or `Topic Raw Index` URLs below for 10M-token topics.",
        "2. Load L1 Mastery + L2 Digests + top L3 Raw Parts (<=18 URLs total).",
        "",
        f"## Multi-Session Study Topics ({len(topic_cards)} topics)",
    ]

    subj_section = ["", "## Subject & Compendium Indexes"]
    by_subj: dict[str, list[str]] = defaultdict(list)
    for pname, urls in sorted(pack_urls.items()):
        m = pack_meta[pname]
        s = m["subject_slug"]
        by_subj[s].append(f"- {m['title']} ({len(urls)} part(s)): {urls[0]}")
    for s, s_lines in sorted(by_subj.items()):
        fname = f"llms-{s}.txt"
        (TOPICS_DIR / fname).write_text("\n".join([f"# Subject Index: {s}", ""] + s_lines) + "\n", encoding="utf-8")
        subj_section.append(f"- **{s}** ({len(s_lines)} pack(s)): {RAW_BASE}/_ai_bundles/topics/{fname}")

    fixed_bytes = utf8_len("\n".join(header_lines + subj_section) + "\n")
    topic_blocks: list[list[str]] = []
    for tc in topic_cards:
        t_lines = [f"- **[{tc['exam']}/{tc['subject']}] {tc['title']}** ({tc['sessions_count']} sess, {tc['parts_count']} parts)"]
        if tc.get("l1_url"):
            t_lines.append(f"  - L1 Mastery: {tc['l1_url']}")
        if tc.get("l2_urls"):
            t_lines.append(f"  - L2 Digests: {' | '.join(tc['l2_urls'][:3])}")
        if tc.get("raw_index_urls"):
            t_lines.append(f"  - L3 Raw Index: {' | '.join(tc['raw_index_urls'][:3])}")
        topic_blocks.append(t_lines)

    kept_topic_lines: list[str] = []
    cur_bytes = fixed_bytes
    overflowed = False
    for idx, t_lines in enumerate(topic_blocks):
        blk_bytes = utf8_len("\n".join(t_lines) + "\n")
        if cur_bytes + blk_bytes > MAX_INDEX_BYTES - 200:
            overflowed = True
            all_topics_txt = "\n".join([f"# Full Topic Index ({len(topic_cards)} topics)", ""] + [ln for tb in topic_blocks for ln in tb]) + "\n"
            (TOPICS_DIR / "llms-topics.txt").write_text(truncate_lines_to_bytes(all_topics_txt, MAX_INDEX_BYTES), encoding="utf-8")
            kept_topic_lines.append(
                f"- _...and {len(topic_blocks) - idx} more topic(s): {RAW_BASE}/_ai_bundles/topics/llms-topics.txt_"
            )
            break
        kept_topic_lines.extend(t_lines)
        cur_bytes += blk_bytes

    master_txt = "\n".join(header_lines + kept_topic_lines + subj_section) + "\n"
    if not overflowed and utf8_len(master_txt) > MAX_INDEX_BYTES:
        master_txt = truncate_lines_to_bytes(master_txt, MAX_INDEX_BYTES)
    elif utf8_len(master_txt) > MAX_INDEX_BYTES:
        master_txt = truncate_lines_to_bytes(master_txt, MAX_INDEX_BYTES)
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
            continue
        inline_blocks.append(blk)
        inline_bytes += b_size

    out = [header + "".join(digest_blocks)]
    if inline_blocks:
        out.append(inline_header + "".join(inline_blocks))
    return "".join(out)


def _general_shard_id(u: dict) -> str:
    if u["kind"] in {"core", "semantic"}:
        return "core"
    if u.get("is_kb_pattern"):
        return "patterns"
    if u.get("is_compendium"):
        return "compendiums"
    if u["kind"] == "distilled":
        return "distilled"
    return "misc"


_BRIDGE_NOISE_SUBSTRS = (
    "githubusercontent",
    "source-sha256",
    "distill-mode",
    "distill-model",
    "q-map",
    "semantic_links",
    "http://",
    "https://",
)


def _is_valid_bridge_token(tok: str) -> bool:
    if not tok or len(tok) > 40:
        return False
    if tok in SIDX_STOPWORDS:
        return False
    if any(ns in tok for ns in _BRIDGE_NOISE_SUBSTRS):
        return False
    if tok.startswith(("http", "www.")):
        return False
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", tok):
        return False
    if len(tok) >= 12 and re.fullmatch(r"[0-9a-f]{12,}", tok):
        return False
    has_digit = any(ch.isdigit() for ch in tok)
    if len(tok) < 2:
        return False
    if len(tok) == 2 and not has_digit and tok not in SIDX_SHORT_WHITELIST:
        return False
    return True


def build_entity_bridge_index(
    index_units: list[dict],
    topic_key_set: set[str],
    max_shards_per_key: int = 4,
    max_entries: int = 4500,
) -> dict:
    """
    Build a compact O(1) Entity-to-Shard Bridge index for Stage-1 routing
    (Bridge-RAG / hashed recall pointer concept: Wang et al. arXiv:2612.13325).
    Maps discriminating entities, formulas, numbers, hooks, and rare markers
    appearing in <= max_shards_per_key shards directly to target topic/general shards.
    """
    shard_to_idx: dict[str, int] = {}
    shards: list[str] = []

    def _shard_idx_for_unit(u: dict) -> int:
        tk = str(u.get("topic_key") or "")
        if tk in topic_key_set and not u.get("is_compendium") and not u.get("is_kb_pattern"):
            code = f"t:{tk}"
        else:
            code = f"g:{_general_shard_id(u)}"
        idx = shard_to_idx.get(code)
        if idx is None:
            idx = len(shards)
            shards.append(code)
            shard_to_idx[code] = idx
        return idx

    tok_shards: dict[str, set[int]] = defaultdict(set)
    tok_tier: dict[str, int] = {}
    tok_non_misc: dict[str, bool] = {}
    tok_unit_hits: Counter = Counter()

    for u in index_units:
        sh_idx = _shard_idx_for_unit(u)
        is_misc_unit = shards[sh_idx] == "g:misc"

        meta_phrases = [
            str(u.get("title") or ""),
            *[str(x) for x in (u.get("concepts") or [])],
            *[str(x) for x in (u.get("subtypes") or [])],
            *[str(x) for x in (u.get("archetypes") or [])],
            *[str(x) for x in (u.get("hooks") or [])],
            *[str(x) for x in (u.get("sections") or [])],
            *[str(x) for x in (u.get("numbers") or [])],
        ]
        meta_toks = set(sidx_tokenize(" ".join(meta_phrases)))

        # Add clean hyphenated 2-token slugs from short metadata labels (e.g. "predicative-only", "section-45za")
        for label in [
            *(u.get("concepts") or []),
            *(u.get("subtypes") or []),
            *(u.get("archetypes") or []),
            *(u.get("sections") or []),
        ]:
            parts = [p for p in sidx_tokenize(str(label)) if _is_valid_bridge_token(p)]
            if 2 <= len(parts) <= 4:
                for i in range(len(parts) - 1):
                    slug = f"{parts[i]}-{parts[i + 1]}"
                    if 5 <= len(slug) <= 40:
                        meta_toks.add(slug)

        q_kw_toks = set(sidx_tokenize(" ".join([
            *[str(x) for x in (u.get("questions") or [])[:35]],
            *[str(x) for x in (u.get("top_keywords") or [])],
        ])))

        for tok in meta_toks:
            if not _is_valid_bridge_token(tok):
                continue
            tok_shards[tok].add(sh_idx)
            tok_tier[tok] = 2
            if not is_misc_unit:
                tok_non_misc[tok] = True
            tok_unit_hits[tok] += 1

        for tok in q_kw_toks:
            if tok in meta_toks or not _is_valid_bridge_token(tok):
                continue
            if tok.isdigit() and len(tok) <= 3:
                continue
            tok_shards[tok].add(sh_idx)
            tok_tier[tok] = max(tok_tier.get(tok, 0), 1)
            if not is_misc_unit:
                tok_non_misc[tok] = True
            tok_unit_hits[tok] += 1

        raw_body_tf = [tok.split("*", 1)[0].strip("_.-") for tok in (u.get("body_tf") or "").split() if tok]
        body_seen: set[str] = set()
        for tok in raw_body_tf:
            if tok in meta_toks or tok in q_kw_toks or tok in body_seen:
                continue
            body_seen.add(tok)
            if not _is_valid_bridge_token(tok):
                continue
            if tok.isdigit() and len(tok) <= 3:
                continue
            if len(tok) < 4 and not any(ch.isdigit() for ch in tok):
                continue
            tok_shards[tok].add(sh_idx)
            tok_tier.setdefault(tok, 0)
            if not is_misc_unit:
                tok_non_misc[tok] = True
            tok_unit_hits[tok] += 1

    eligible = [
        (tok, sorted(sh_set))
        for tok, sh_set in tok_shards.items()
        if 1 <= len(sh_set) <= max_shards_per_key
    ]
    eligible.sort(
        key=lambda item: (
            not tok_non_misc.get(item[0], False),
            -tok_tier.get(item[0], 0),
            len(item[1]),
            -tok_unit_hits[item[0]],
            item[0],
        )
    )

    entries = {tok: sh_list for tok, sh_list in eligible[:max_entries]}
    return {
        "version": 1,
        "max_shards_per_key": int(max_shards_per_key),
        "shards": shards,
        "entries": entries,
    }


def _select_diverse_vecs(
    chosen_vecs: list[tuple[str, dict, list[float]]],
    cap: int = 32,
    unit_ctx: dict | None = None,
    merge_cos_thresh: float = 0.88,
) -> list[tuple[str, dict, list[float]]]:
    return merge_salience_weighted_chapter_vecs(
        chosen_vecs,
        cap=cap,
        merge_cos_thresh=merge_cos_thresh,
        unit_ctx=unit_ctx,
    )


def build_sharded_search_and_muvera_vectors(
    index_units: list[dict],
    topic_cards: list[dict],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    kb_pattern_by_doc_ch: dict[tuple[str, int], str],
    vecs_256: dict[str, list[float]],
    unit_meta: dict[str, dict],
    mean_vec: list[float] | None = None,
) -> None:
    """
    Build the complete 2-stage Google MUVERA + MRL-256 int8 + BM25F sharded index inside:
    - _ai_bundles/idx/catalog.json & _ai_bundles/idx/general/<shard>.json & _ai_bundles/idx/<exam>/<subj>/<topic>.json
    - _ai_bundles/vecs/fde-router.json & _ai_bundles/vecs/general/<shard>.json & _ai_bundles/vecs/<exam>/<subj>/<topic>.json
    """
    IDX_DIR.mkdir(parents=True, exist_ok=True)
    VECS_DIR.mkdir(parents=True, exist_ok=True)
    raw_neighbors_map = graph.get("neighbors", {})
    neighbors = alpha_prune_doc_neighbors(raw_neighbors_map, alpha=1.15, min_keep=1)
    chapter_neighbors = graph.get("chapter_neighbors", {})
    proj_tables = build_muvera_projections()

    vecs_by_doc: dict[str, list[tuple[str, dict, list[float]]]] = defaultdict(list)
    for uid, v256 in vecs_256.items():
        um = unit_meta.get(uid)
        if um and um.get("doc_id"):
            vecs_by_doc[um["doc_id"]].append((uid, um, v256))
        else:
            doc_id = uid.split("#")[0]
            vecs_by_doc[doc_id].append((uid, {"doc_id": doc_id, "facet": "concept", "seg_idx": 0}, v256))

    compendium_urls_by_doc_ch: dict[tuple[str, int], str] = {}
    for u in index_units:
        ch_n = int(u.get("chapter_num", 0) or 0)
        if u.get("is_compendium") and ch_n > 0 and (u["doc_id"], ch_n) not in compendium_urls_by_doc_ch:
            compendium_urls_by_doc_ch[(u["doc_id"], ch_n)] = u["url"]

    def related_for_unit(u: dict) -> list[dict]:
        did = u.get("source_chat_rel") or u["doc_id"]
        nbs: list[dict] = []
        seen_urls: set[str] = {u["url"]}
        ch_n = int(u.get("chapter_num", 0) or 0)
        if u.get("is_compendium") and ch_n > 0:
            pat_u = kb_pattern_by_doc_ch.get((u["doc_id"], ch_n))
            if pat_u and pat_u not in seen_urls:
                seen_urls.add(pat_u)
                nbs.append({
                    "title": f"Examiner Pattern Analysis (Ch{ch_n:02d})",
                    "subject": u["subject"],
                    "score": 1.0,
                    "url": pat_u,
                })
        elif u.get("is_kb_pattern") and ch_n > 0 and u.get("source_chat_rel"):
            comp_u = compendium_urls_by_doc_ch.get((u["source_chat_rel"], ch_n))
            if comp_u and comp_u not in seen_urls:
                seen_urls.add(comp_u)
                nbs.append({
                    "title": f"Compendium Chapter {ch_n:02d} (Questions & Answers)",
                    "subject": u.get("source_subject", u["subject"]),
                    "score": 1.0,
                    "url": comp_u,
                })

        ch_nbs = chapter_neighbors.get(f"{did}#ch{ch_n:02d}", []) if (u.get("is_compendium") and ch_n > 0) else []
        src_nbs = ch_nbs if ch_nbs else neighbors.get(did, [])
        is_ch_exact = bool(ch_nbs)
        for nb in src_nbs[:6]:
            if not is_meaningful_neighbor(nb, is_chapter_exact=is_ch_exact):
                continue
            resolved = resolve_pack_url(
                nb["doc_id"],
                nb.get("matched_unit_id", ""),
                nb.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
            )
            dest_u = resolved or nb.get("target_url") or nb.get("raw_url")
            if not dest_u or dest_u in seen_urls:
                continue
            seen_urls.add(dest_u)
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": dest_u,
            })
            if len(nbs) >= 5:
                break
        return nbs

    def compact_idx_item(u: dict) -> dict:
        doc_type, granularity = infer_unit_hierarchy_fields(u)
        return {
            "url": u["url"],
            "doc_id": u["doc_id"],
            "session": u["session_title"],
            "kind": u["kind"],
            "doc_type": u.get("doc_type") or doc_type,
            "granularity": u.get("granularity") or granularity,
            "exam": u["exam"],
            "subject": u["subject"],
            "source_subject": u.get("source_subject", u["subject"]),
            "topic_key": u["topic_key"],
            "title": u["title"],
            "is_kb_pattern": bool(u.get("is_kb_pattern", False)),
            "part_idx": u["part_idx"],
            "total_parts": u["total_parts"],
            "turn_range": u["turn_range"],
            "date": u["date"],
            "kb": u["kb_size"],
            "concepts": u["concepts"][:10],
            "subtypes": u["subtypes"][:6],
            "hooks": u["hooks"][:6],
            "shifts": u["shifts"][:4],
            "outcome": u.get("outcome", ""),
            "archetypes": (u.get("archetypes") or [])[:6],
            "questions": u["questions"][:260],
            "numbers": u["numbers"][:32],
            "keywords": u["top_keywords"][:28],
            "body_tf": u.get("body_tf", ""),
            "tok_len": u.get("tok_len", 0),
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
    fde_facet_indexes: dict[str, list[dict]] = {b: [] for b in FDE_FACET_BUCKETS}

    def _emit_facet_entries(base_meta: dict, facet_fdes: dict[str, dict]) -> None:
        for b_name, f_obj in (facet_fdes or {}).items():
            if b_name not in fde_facet_indexes:
                continue
            entry = {
                **base_meta,
                "facet": b_name,
                "count": int(f_obj.get("count", 1) or 1),
                "b": f_obj["b"],
                "s": f_obj["s"],
            }
            sp = f_obj.get("sparse") or (f_obj if ("si" in f_obj and "sv" in f_obj) else None)
            if sp and "si" in sp and "sv" in sp:
                entry["si"] = sp["si"]
                entry["sv"] = sp["sv"]
                entry["k"] = sp.get("k", MUVERA_SPARSE_K)
            fde_facet_indexes[b_name].append(entry)

    topic_catalog_entries: list[dict] = []
    session_catalog_entries: list[dict] = []

    for tc in topic_cards:
        tkey = tc["topic_key"]
        exam, subj, tslug = tc["exam"], tc["subject"], tc["topic_slug"]
        t_units = units_by_topic.get(tkey, [])

        t_units.sort(
            key=lambda x: (
                not x.get("is_topic_mastery", False),
                not x.get("is_l2_digest", False),
                x.get("date", ""),
                x["doc_id"],
                x["part_idx"],
            )
        )

        idx_rel = f"_ai_bundles/idx/{exam}/{subj}/{tslug}.json"
        vecs_rel = f"_ai_bundles/vecs/{exam}/{subj}/{tslug}.json"
        idx_path = Path(idx_rel)
        vecs_path = Path(vecs_rel)
        idx_path.parent.mkdir(parents=True, exist_ok=True)
        vecs_path.parent.mkdir(parents=True, exist_ok=True)

        vec_list: list[dict] = []
        vec_uid_to_idx: dict[str, int] = {}
        topic_raw_vecs_256: list[list[float]] = []
        topic_raw_facet_vecs: list[tuple[str, list[float]]] = []
        sess_raw_vecs_256: dict[str, list[list[float]]] = defaultdict(list)
        sess_raw_facet_vecs: dict[str, list[tuple[str, list[float]]]] = defaultdict(list)
        seen_sess_uids: dict[str, set[str]] = defaultdict(set)
        sess_meta: dict[str, dict] = {}

        if tc.get("l1_rel_path") and tc["l1_rel_path"] in vecs_by_doc:
            for uid, um, v256 in vecs_by_doc[tc["l1_rel_path"]]:
                if sum(x * x for x in v256) <= 1e-12:
                    continue
                if uid not in vec_uid_to_idx:
                    b64, sc = quantize_int8_b64(v256)
                    b1_b64 = pack_binary_sign_b64(v256)
                    raw_f = um.get("facet", "mastery")
                    vec_uid_to_idx[uid] = len(vec_list)
                    vec_list.append({"f": raw_f, "b": b64, "b1": b1_b64, "s": sc})
                    topic_raw_vecs_256.append(v256)
                    topic_raw_facet_vecs.append((raw_f, v256))

        part_items = []
        part_to_vec_indices: list[list[int]] = []
        all_topic_kw = Counter()

        for u in t_units:
            for k in u["top_keywords"]:
                all_topic_kw[k] += 1
            did = u["doc_id"]
            src_chat = u.get("source_chat_rel") or did

            if u["kind"] == "subtopic" or (u["kind"] == "subject" and did.startswith("chats/")):
                s_rec = sess_meta.setdefault(did, {
                    "doc_id": did,
                    "topic_key": tkey,
                    "title": u["session_title"],
                    "date": u["date"],
                    "parts_count": 0,
                    "kw": Counter(),
                })
                s_rec["parts_count"] = max(s_rec["parts_count"], u["total_parts"])
                for k in u["top_keywords"][:12]:
                    s_rec["kw"][k] += 1

            direct_v = vecs_by_doc.get(did, [])
            doc_v = direct_v if direct_v else (vecs_by_doc.get(src_chat, []) if u.get("is_l2_digest") else [])
            seg_set = set(u.get("seg_indices") or [])

            seg_specific: list[tuple[str, dict, list[float]]] = []
            doc_level: list[tuple[str, dict, list[float]]] = []
            f0 = float(u.get("frac_start", 0.0) or 0.0)
            f1 = float(u.get("frac_end", 1.0) or 1.0)
            for uid, um, v256 in doc_v:
                if u.get("is_l2_digest") and not direct_v and um.get("facet") == "problems":
                    continue
                s_i = int(um.get("seg_idx", 0) or 0)
                sub_tot = int(um.get("sub_total", 1) or 1)
                sub_idx = int(um.get("sub_idx", 1) or 1)
                if u.get("is_l2_digest") or not seg_set or u.get("total_parts", 1) <= 1:
                    if sub_tot > 1 and u.get("total_parts", 1) > 1 and not u.get("is_l2_digest"):
                        v_frac = (sub_idx - 0.5) / sub_tot
                        if (f0 - 0.06) <= v_frac <= (f1 + 0.06):
                            seg_specific.append((uid, um, v256))
                    else:
                        seg_specific.append((uid, um, v256))
                elif s_i in seg_set:
                    seg_specific.append((uid, um, v256))
                elif s_i == 0:
                    doc_level.append((uid, um, v256))

            chosen_doc_v = seg_specific if seg_specific else doc_level
            if len(chosen_doc_v) > 32:
                chosen_doc_v = _select_diverse_vecs(chosen_doc_v, cap=32, unit_ctx=u)
            elif len(chosen_doc_v) > 6:
                chosen_doc_v = merge_salience_weighted_chapter_vecs(chosen_doc_v, cap=32, merge_cos_thresh=0.92, unit_ctx=u)
            matched_v_idxs: list[int] = []

            for uid, um, v256 in chosen_doc_v:
                if sum(x * x for x in v256) <= 1e-12:
                    continue
                if uid not in vec_uid_to_idx:
                    b64, sc = quantize_int8_b64(v256)
                    b1_b64 = pack_binary_sign_b64(v256)
                    raw_f = um.get("facet", "concept")
                    vec_uid_to_idx[uid] = len(vec_list)
                    v_rec = {"f": raw_f, "b": b64, "b1": b1_b64, "s": sc}
                    if um.get("outcome"):
                        v_rec["o"] = um["outcome"]
                    if float(um.get("weight", 1.0) or 1.0) > 1.05:
                        v_rec["w"] = round(float(um["weight"]), 3)
                    vec_list.append(v_rec)
                    topic_raw_vecs_256.append(v256)
                    topic_raw_facet_vecs.append((raw_f, v256))
                if src_chat == did and uid not in seen_sess_uids[did]:
                    seen_sess_uids[did].add(uid)
                    sess_raw_vecs_256[did].append(v256)
                    sess_raw_facet_vecs[did].append((um.get("facet", "concept"), v256))
                matched_v_idxs.append(vec_uid_to_idx[uid])

            part_items.append(compact_idx_item(u))
            part_to_vec_indices.append(matched_v_idxs)

        idx_payload = {"topic_key": tkey, "items": part_items}
        if part_items:
            idx_payload["_flix"] = build_flix_shard_index_py(part_items)
        idx_path.write_text(json.dumps(idx_payload, ensure_ascii=False), encoding="utf-8")
        t_vec_payload = {
            "topic_key": tkey,
            "dim": MRL_DIM,
            "b1_rot": RABITQ_ROT_METHOD,
            "b1_rot_seed": RABITQ_ROT_SEED,
            "vecs": vec_list,
            "p2v": part_to_vec_indices,
        }
        emit_split_vec_shard_py(vecs_rel, t_vec_payload, items=part_items)

        t_pred_meta = _collect_predicate_meta_py(t_units)
        t_pred_fields = {}
        if t_pred_meta.get("outcomes"):
            t_pred_fields["outcomes"] = t_pred_meta["outcomes"]
        if t_pred_meta.get("min_date"):
            t_pred_fields["min_date"] = t_pred_meta["min_date"]
        if t_pred_meta.get("max_date"):
            t_pred_fields["max_date"] = t_pred_meta["max_date"]

        if topic_raw_vecs_256:
            t_fde = compute_doc_muvera_fde(topic_raw_vecs_256, proj_tables)
            t_sparse = compute_doc_muvera_sparse_fde(topic_raw_vecs_256, proj_tables)
            t_meta = {
                "id": tkey,
                "kind": "topic",
                "topic_key": tkey,
                "exam": exam,
                "subject": subj,
                "title": tc["title"],
                **t_pred_fields,
            }
            if t_fde:
                t_rec = {**t_meta, "b": t_fde[0], "s": t_fde[1]}
                if t_sparse:
                    t_rec["si"] = t_sparse["si"]
                    t_rec["sv"] = t_sparse["sv"]
                    t_rec["k"] = t_sparse["k"]
                fde_entries.append(t_rec)
            _emit_facet_entries(t_meta, compute_facet_muvera_fdes(topic_raw_facet_vecs, proj_tables, include_sparse=True))

        units_by_sess: dict[str, list[dict]] = defaultdict(list)
        for u in t_units:
            units_by_sess[u["doc_id"]].append(u)

        for did, sm in sorted(sess_meta.items(), key=lambda x: (x[1]["date"], x[0])):
            sv = sess_raw_vecs_256.get(did, [])
            if sv:
                s_fde = compute_doc_muvera_fde(sv, proj_tables)
                s_sparse = compute_doc_muvera_sparse_fde(sv, proj_tables)
                s_pmeta = _collect_predicate_meta_py(units_by_sess.get(did, []))
                s_meta = {
                    "id": did,
                    "kind": "session",
                    "topic_key": tkey,
                    "exam": exam,
                    "subject": subj,
                    "title": sm["title"],
                    **({ "outcomes": s_pmeta["outcomes"] } if s_pmeta.get("outcomes") else {}),
                    **({ "min_date": s_pmeta["min_date"] } if s_pmeta.get("min_date") else {}),
                    **({ "max_date": s_pmeta["max_date"] } if s_pmeta.get("max_date") else {}),
                }
                if s_fde:
                    s_rec = {**s_meta, "b": s_fde[0], "s": s_fde[1]}
                    if s_sparse:
                        s_rec["si"] = s_sparse["si"]
                        s_rec["sv"] = s_sparse["sv"]
                        s_rec["k"] = s_sparse["k"]
                    fde_entries.append(s_rec)
                _emit_facet_entries(
                    s_meta,
                    compute_facet_muvera_fdes(sess_raw_facet_vecs.get(did, []), proj_tables, include_sparse=True),
                )
            session_catalog_entries.append({
                "doc_id": did,
                "topic_key": tkey,
                "title": sm["title"],
                "date": sm["date"],
                "parts_count": sm["parts_count"],
                "keywords": [k for k, _ in sm["kw"].most_common(12)],
            })

        public_clusters = []
        for csh in (tc.get("raw_cluster_shards") or []):
            c_fde = csh.get("fde")
            c_sparse = csh.get("sparse_fde")
            c_meta = {
                "id": f"{tkey}::{csh['cluster_id']}",
                "kind": "topic_cluster",
                "topic_key": tkey,
                "cluster_url": csh["url"],
                "label": csh["label"],
                "exam": exam,
                "subject": subj,
                "title": f"{tc['title']} — {csh['label']}",
                **({ "outcomes": csh["outcomes"] } if csh.get("outcomes") else {}),
                **({ "min_date": csh["min_date"] } if csh.get("min_date") else {}),
                **({ "max_date": csh["max_date"] } if csh.get("max_date") else {}),
            }
            if c_fde:
                c_rec = {**c_meta, "b": c_fde[0], "s": c_fde[1]}
                if c_sparse:
                    c_rec["si"] = c_sparse["si"]
                    c_rec["sv"] = c_sparse["sv"]
                    c_rec["k"] = c_sparse["k"]
                fde_entries.append(c_rec)
            _emit_facet_entries(c_meta, csh.get("facet_fdes") or {})
            public_clusters.append({
                "cluster_id": csh["cluster_id"],
                "url": csh["url"],
                "label": csh["label"],
                "parts_count": csh["parts_count"],
                "keywords": csh.get("keywords", [])[:6],
                **({ "outcomes": csh["outcomes"] } if csh.get("outcomes") else {}),
                **({ "min_date": csh["min_date"] } if csh.get("min_date") else {}),
                **({ "max_date": csh["max_date"] } if csh.get("max_date") else {}),
            })

        tc_clean = {k: v for k, v in tc.items() if k != "raw_cluster_shards"}
        topic_catalog_entries.append({
            **tc_clean,
            **t_pred_fields,
            "raw_cluster_shards": public_clusters,
            "idx_path": idx_rel,
            "vecs_path": vecs_rel,
            "keywords": [k for k, _ in all_topic_kw.most_common(24)],
        })

    # Write sharded general/<shard>.json + vecs/general/<shard>.json with routed MUVERA FDE entries
    gen_shards_by_id: dict[str, list[dict]] = defaultdict(list)
    for u in general_units:
        gen_shards_by_id[_general_shard_id(u)].append(u)

    gen_shard_titles = {
        "core": "Core Trackers, Mentor Profile & Semantic Clusters",
        "patterns": "KB Examiner Pattern Analyses",
        "compendiums": "PYQ Compendiums & Topic Chapters",
        "distilled": "Distilled Subject Digests",
        "misc": "Standalone Study Notes & Short Chats",
    }
    gen_shard_order = ["core", "patterns", "compendiums", "distilled", "misc"]
    general_catalog_entries: list[dict] = []
    (IDX_DIR / "general").mkdir(parents=True, exist_ok=True)
    (VECS_DIR / "general").mkdir(parents=True, exist_ok=True)

    for shard_id in gen_shard_order:
        sh_units = gen_shards_by_id.get(shard_id, [])
        if not sh_units:
            continue
        shard_key = f"__general__::{shard_id}"
        sh_idx_rel = f"_ai_bundles/idx/general/{shard_id}.json"
        sh_vecs_rel = f"_ai_bundles/vecs/general/{shard_id}.json"

        sh_items = [compact_idx_item(u) for u in sh_units]
        sh_idx_payload = {"shard_key": shard_key, "shard_id": shard_id, "items": sh_items}
        if sh_items:
            sh_idx_payload["_flix"] = build_flix_shard_index_py(sh_items)
        Path(sh_idx_rel).write_text(json.dumps(sh_idx_payload, ensure_ascii=False), encoding="utf-8")

        sh_vec_list: list[dict] = []
        sh_uid_to_idx: dict[str, int] = {}
        sh_p2v: list[list[int]] = []
        sh_group_vecs: dict[str, tuple[dict, list[list[float]], list[tuple[str, list[float]]]]] = {}
        sh_kw = Counter()
        sh_subjects: set[str] = set()

        for u in sh_units:
            for k in u["top_keywords"][:14]:
                sh_kw[k] += 1
            sh_subjects.add(u["subject"])
            if u.get("source_subject"):
                sh_subjects.add(u["source_subject"])

            vec_dids = u.get("vec_doc_ids") or []
            if vec_dids:
                doc_v = []
                seen_v_u: set[str] = set()
                for vdid in vec_dids:
                    for uid, um, v256 in vecs_by_doc.get(vdid, []):
                        if uid not in seen_v_u:
                            seen_v_u.add(uid)
                            doc_v.append((uid, um, v256))
            else:
                direct_v = vecs_by_doc.get(u["doc_id"], [])
                if direct_v:
                    doc_v = direct_v
                elif u.get("source_chat_rel"):
                    if u["doc_id"].endswith("-patterns-master.md"):
                        doc_v = []
                    else:
                        doc_v = vecs_by_doc.get(u["source_chat_rel"], [])
                else:
                    doc_v = []

            ch_num = int(u.get("chapter_num", 0) or 0)
            f0 = float(u.get("frac_start", 0.0) or 0.0)
            f1 = float(u.get("frac_end", 1.0) or 1.0)

            ch_candidates = []
            aligned_candidates = []
            for uid, um, v256 in doc_v:
                if ch_num > 0 and int(um.get("seg_idx", 0) or 0) != ch_num:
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
            if vec_dids and len(chosen_vecs) > 32:
                chosen_vecs = _select_diverse_vecs(chosen_vecs, cap=32, unit_ctx=u)
            elif len(chosen_vecs) > 6:
                chosen_vecs = merge_salience_weighted_chapter_vecs(chosen_vecs, cap=32, merge_cos_thresh=0.92, unit_ctx=u)

            matched_v: list[int] = []
            raw_vecs_u: list[list[float]] = []
            facet_vecs_u: list[tuple[str, list[float]]] = []
            for uid, um, v256 in chosen_vecs:
                if sum(x * x for x in v256) <= 1e-12:
                    continue
                raw_f = um.get("facet", "concept")
                if uid not in sh_uid_to_idx:
                    b64, sc = quantize_int8_b64(v256)
                    b1_b64 = pack_binary_sign_b64(v256)
                    sh_uid_to_idx[uid] = len(sh_vec_list)
                    v_rec = {"f": raw_f, "b": b64, "b1": b1_b64, "s": sc}
                    if um.get("outcome"):
                        v_rec["o"] = um["outcome"]
                    if float(um.get("weight", 1.0) or 1.0) > 1.05:
                        v_rec["w"] = round(float(um["weight"]), 3)
                    sh_vec_list.append(v_rec)
                matched_v.append(sh_uid_to_idx[uid])
                raw_vecs_u.append(v256)
                facet_vecs_u.append((raw_f, v256))

            sh_p2v.append(matched_v)
            if raw_vecs_u:
                gid = u["group_id"]
                if gid not in sh_group_vecs:
                    sh_group_vecs[gid] = (u, [], [], [])
                sh_group_vecs[gid][1].extend(raw_vecs_u)
                sh_group_vecs[gid][2].extend(facet_vecs_u)
                sh_group_vecs[gid][3].append(u)

        for gid, (u_rep, g_vecs, g_facet_vecs, g_units) in sh_group_vecs.items():
            if g_vecs:
                g_fde = compute_doc_muvera_fde(g_vecs, proj_tables)
                g_sparse = compute_doc_muvera_sparse_fde(g_vecs, proj_tables)
                g_pmeta = _collect_predicate_meta_py(g_units)
                g_meta = {
                    "id": gid,
                    "kind": "general",
                    "shard_id": shard_id,
                    "topic_key": shard_key,
                    "exam": u_rep["exam"],
                    "subject": u_rep["subject"],
                    "source_subject": u_rep.get("source_subject", u_rep["subject"]),
                    "title": u_rep["group_title"][:90],
                    **({ "outcomes": g_pmeta["outcomes"] } if g_pmeta.get("outcomes") else {}),
                    **({ "min_date": g_pmeta["min_date"] } if g_pmeta.get("min_date") else {}),
                    **({ "max_date": g_pmeta["max_date"] } if g_pmeta.get("max_date") else {}),
                }
                if g_fde:
                    g_rec = {**g_meta, "b": g_fde[0], "s": g_fde[1]}
                    if g_sparse:
                        g_rec["si"] = g_sparse["si"]
                        g_rec["sv"] = g_sparse["sv"]
                        g_rec["k"] = g_sparse["k"]
                    fde_entries.append(g_rec)
                _emit_facet_entries(g_meta, compute_facet_muvera_fdes(g_facet_vecs, proj_tables, include_sparse=True))

        sh_vec_payload = {
            "topic_key": shard_key,
            "shard_id": shard_id,
            "dim": MRL_DIM,
            "b1_rot": RABITQ_ROT_METHOD,
            "b1_rot_seed": RABITQ_ROT_SEED,
            "vecs": sh_vec_list,
            "p2v": sh_p2v,
        }
        emit_split_vec_shard_py(sh_vecs_rel, sh_vec_payload, items=sh_items)

        sh_pmeta = _collect_predicate_meta_py(sh_units)
        general_catalog_entries.append({
            "shard_key": shard_key,
            "shard_id": shard_id,
            "title": gen_shard_titles.get(shard_id, prettify_label(shard_id)),
            "subjects": sorted(sh_subjects),
            **({ "outcomes": sh_pmeta["outcomes"] } if sh_pmeta.get("outcomes") else {}),
            **({ "min_date": sh_pmeta["min_date"] } if sh_pmeta.get("min_date") else {}),
            **({ "max_date": sh_pmeta["max_date"] } if sh_pmeta.get("max_date") else {}),
            "idx_path": sh_idx_rel,
            "vecs_path": sh_vecs_rel,
            "units_count": len(sh_items),
            "keywords": [k for k, _ in sh_kw.most_common(24)],
        })

    global_df: Counter = Counter()
    for u in index_units:
        raw_body_tf_toks = [tok.split("*", 1)[0] for tok in (u.get("body_tf") or "").split() if tok]
        hi_toks = sidx_tokenize(" ".join([
            u["title"], u["subject"], u.get("source_subject", ""),
            *u.get("concepts", []), *u.get("subtypes", []), *u.get("hooks", []),
            *u.get("sections", []), *u.get("questions", [])[:25],
            *u.get("top_keywords", []),
        ]))
        u_toks = set(hi_toks) | set(raw_body_tf_toks)
        for tok in u_toks:
            global_df[tok] += 1
    compact_global_df = {
        t: c for t, c in global_df.items()
        if c >= 2 and not any(noise in t for noise in ("githubusercontent", "source-sha256", "distill-mode", "distill-model", "q-map"))
    }

    b1_conformal = calibrate_b1_conformal_bounds(vecs_256, unit_meta=unit_meta)

    fde_router_emitted = emit_split_fde_router_py(
        str(VECS_DIR / "fde-router.json"),
        {
            "version": 9,
            "seed": MUVERA_SEED,
            "mrl_dim": MRL_DIM,
            "reps": MUVERA_REPS,
            "ksim": MUVERA_KSIM,
            "proj": MUVERA_PROJ,
            "fde_dim": MUVERA_FDE_DIM,
            "fde_encoding": FDE_SUCCINCT_ENCODING,
            "sparse_k": MUVERA_SPARSE_K,
            "mean_vec": list(mean_vec or []),
            "b1_rot": RABITQ_ROT_METHOD,
            "b1_rot_seed": RABITQ_ROT_SEED,
            "b1_conformal": b1_conformal,
            "entries": fde_entries,
            "facet_indexes": fde_facet_indexes,
        },
    )

    # Build compact 1-hop topic_graph adjacency map for Stage-1 shard expansion
    doc_to_topic_key: dict[str, str] = {}
    doc_to_general_id: dict[str, str] = {}
    url_to_topic_key: dict[str, str] = {}
    for tc in topic_cards:
        if tc.get("l1_url"):
            url_to_topic_key[tc["l1_url"]] = tc["topic_key"]
        for l2u in (tc.get("l2_urls") or []):
            url_to_topic_key[l2u] = tc["topic_key"]
    for u in index_units:
        url_to_topic_key.setdefault(u["url"], u["topic_key"] if u["topic_key"] in topic_key_set else "")
        did = u.get("source_chat_rel") or u["doc_id"]
        if u["topic_key"] in topic_key_set and not u.get("is_compendium") and not u.get("is_kb_pattern"):
            doc_to_topic_key.setdefault(u["doc_id"], u["topic_key"])
            if did:
                doc_to_topic_key.setdefault(did, u["topic_key"])
        else:
            gid_sh = _general_shard_id(u)
            doc_to_general_id.setdefault(u["doc_id"], gid_sh)
            if did:
                doc_to_general_id.setdefault(did, gid_sh)

    topic_edge_best: dict[str, dict[tuple[str, str], float]] = defaultdict(dict)

    def _rec_graph_edge(src_key: str, tgt_kind: str, tgt_val: str, score: float) -> None:
        if not src_key or not tgt_val or score < 0.50:
            return
        if tgt_kind == "topic_key" and tgt_val == src_key:
            return
        if tgt_kind == "shard_id" and src_key in {tgt_val, f"__general__::{tgt_val}"}:
            return
        k = (tgt_kind, tgt_val)
        prev = topic_edge_best[src_key].get(k, 0.0)
        if score > prev:
            topic_edge_best[src_key][k] = round(float(score), 3)

    raw_neighbors = graph.get("neighbors", {})
    for u in index_units:
        src_tk = u["topic_key"] if (u["topic_key"] in topic_key_set and not u.get("is_compendium") and not u.get("is_kb_pattern")) else _general_shard_id(u)
        src_did = u.get("source_chat_rel") or u["doc_id"]
        for nb in (raw_neighbors.get(src_did) or [])[:8]:
            if not is_meaningful_neighbor(nb, is_chapter_exact=False):
                continue
            nb_did = nb.get("doc_id", "")
            sc = float(nb.get("score", 0.0) or 0.0)
            if nb_did in doc_to_topic_key:
                _rec_graph_edge(src_tk, "topic_key", doc_to_topic_key[nb_did], sc)
                _rec_graph_edge(doc_to_topic_key[nb_did], "topic_key" if src_tk in topic_key_set else "shard_id", src_tk, sc)
            elif nb_did in doc_to_general_id:
                _rec_graph_edge(src_tk, "shard_id", doc_to_general_id[nb_did], sc)
        if u.get("is_compendium") and int(u.get("chapter_num", 0) or 0) > 0:
            _rec_graph_edge("compendiums", "shard_id", "patterns", 0.90)
            _rec_graph_edge("patterns", "shard_id", "compendiums", 0.90)
        elif u.get("is_kb_pattern") and u.get("topic_key") in topic_key_set:
            _rec_graph_edge(u["topic_key"], "shard_id", "patterns", 0.84)
            _rec_graph_edge("patterns", "topic_key", u["topic_key"], 0.84)

    topic_graph, topic_graph_stats = build_truss_alpha_pruned_topic_graph(
        topic_edge_best,
        topic_key_set=topic_key_set,
        alpha=1.15,
        max_degree=8,
    )

    entity_bridge = build_entity_bridge_index(index_units, topic_key_set)

    Path(IDX_DIR / "catalog.json").write_text(json.dumps({
        "version": 7,
        "built": TODAY.isoformat(),
        "general_shards": general_catalog_entries,
        "fde_router": "_ai_bundles/vecs/fde-router.json",
        "fde_router_slab": fde_router_emitted.get("fde_slab", "_ai_bundles/vecs/fde-router.bin"),
        "fde_router_slab_bytes": int(fde_router_emitted.get("fde_slab_bytes", 0) or 0),
        "total_units": len(index_units),
        "global_df": compact_global_df,
        "topic_graph": topic_graph,
        "topic_graph_stats": topic_graph_stats,
        "entity_bridge": entity_bridge,
        "topics": topic_catalog_entries,
        "sessions": session_catalog_entries,
    }, ensure_ascii=False), encoding="utf-8")


def build_journey_payload(chats_journal: dict[str, dict]) -> dict:
    mistakes = []
    mocks = []
    topic_counts: dict[str, int] = {}
    topic_high_conf: dict[str, int] = {}
    topic_labels: dict[str, str] = {}
    error_counts: dict[str, int] = {}

    def _norm_conf(raw) -> str:
        low = str(raw or "").strip().lower()
        if low.startswith("hi"):
            return "High"
        if low.startswith("med") or low.startswith("mid"):
            return "Med"
        if low.startswith("lo"):
            return "Low"
        return ""

    def _conf_rank(c: str) -> int:
        return 2 if c == "High" else (1 if c == "Med" else 0)

    for rel, rec in chats_journal.items():
        rec_date = str(rec.get("date", "") or "").strip()
        for m in rec.get("mistakes", []):
            subj = (m.get("subject") or rec.get("subject") or "General").strip()
            topic = (m.get("topic") or "General").strip()
            err = (m.get("error") or "Review").strip()
            conf = _norm_conf(m.get("conf") or m.get("confidence") or "")
            m_date = str(m.get("date") or rec_date or "").strip()
            mistakes.append({
                "date": m_date,
                "subject": subj,
                "topic": topic,
                "platform": m.get("platform", "Self"),
                "error": err,
                "action": m.get("action", ""),
                "conf": conf,
                "title": rec.get("title", rel),
            })
            canon_key = f"{subj.lower()} -> {topic.lower()}"
            if canon_key not in topic_labels:
                topic_labels[canon_key] = f"{subj} -> {topic}"
            topic_counts[canon_key] = topic_counts.get(canon_key, 0) + 1
            if conf == "High":
                topic_high_conf[canon_key] = topic_high_conf.get(canon_key, 0) + 1
            error_counts[err] = error_counts.get(err, 0) + 1

        for mk in rec.get("mocks", []):
            mocks.append({
                "date": rec_date,
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
            })

    prelims_days = (date(2027, 8, 15) - TODAY).days
    mains_days = (date(2027, 9, 20) - TODAY).days

    sorted_topic_keys = sorted(
        topic_counts.keys(),
        key=lambda k: (1 if topic_high_conf.get(k, 0) > 0 else 0, topic_high_conf.get(k, 0), topic_counts[k]),
        reverse=True,
    )[:12]

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats_journal),
        "mistakes": sorted(mistakes, key=lambda x: (_conf_rank(x.get("conf", "")), x["date"]), reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": [(topic_labels[k], topic_counts[k]) for k in sorted_topic_keys],
        "high_conf_counts": {topic_labels[k]: topic_high_conf[k] for k in sorted_topic_keys if topic_high_conf.get(k, 0) > 0},
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }


def build_interview_scenarios(chats_journal: dict[str, dict]) -> list[dict]:
    deck = load_json_safe(DAILY_DECK_PATH, {})
    daily_items = [
        it for it in (deck.get("items") or [])
        if isinstance(it, dict) and it.get("prompt")
    ]
    if len(daily_items) >= 4:
        return daily_items[:6]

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

    chats = sorted(
        chats_journal.values(),
        key=lambda c: (c.get("date", ""), float(c.get("mtime", 0) or 0)),
        reverse=True,
    )
    for idx, c in enumerate(chats[:25]):
        norm_subj = normalize_subject(c.get("subject") or "")[0]
        raw_tokens = set(re.findall(r"[a-z]+", (c.get("subject") or "").lower()))
        if norm_subj in {"general-awareness", "english"} or bool(raw_tokens & {"ga", "gk", "banking", "economy", "finance"}):
            base.append({
                "id": f"dyn-{idx}",
                "category": f"From Your Notes ({c.get('subject', 'GA')})",
                "title": f"Explain: {c.get('title', 'Current Topic')[:55]}",
                "framework": "O-B-Q / Headline -> Impact on Banks -> Your Takeaway",
                "prompt": f"Summarize '{c.get('title', 'this topic')}' aloud in 25 seconds for an interview panel.",
                "sample_opener": f"At its core, {c.get('summary', '')[:190]}",
            })
            if len(base) >= 6:
                break
    return base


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
    .bundle-banner .row { flex-wrap: wrap; }
    .bundle-banner .btns { max-width: 100%; }
    .sidx-strip {
      background: #11192e; border: 1px solid var(--border); border-radius: 10px;
      padding: 8px 10px; margin-bottom: 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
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
    .q-hit-box { margin-top: 8px; padding: 8px 10px; background: #0f172a; border: 1px solid #263554; border-radius: 8px; font-size: 0.81rem; line-height: 1.45; }
    .q-hit-item { padding: 4px 0; border-bottom: 1px dashed #1e293b; display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .q-hit-item:last-child { border-bottom: none; padding-bottom: 0; }
    .q-copy-btn { padding: 3px 7px; font-size: 0.72rem; border-radius: 6px; flex-shrink: 0; }
    mark.qhl { background: #fde04733; color: #fde68a; padding: 0 2px; border-radius: 3px; font-weight: 600; }
    .ctx-box { margin-top: 8px; padding: 8px 10px; background: #090e1c; border: 1px solid #334155; border-radius: 8px; font-size: 0.79rem; white-space: pre-wrap; color: #cbd5e1; max-height: 260px; overflow-y: auto; }
    .coach-box.rubric-mode { white-space: normal; }
    .rubric-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
    .rubric-score-pill { background: #1e293b; border: 1px solid var(--ok); color: #6ee7b7; padding: 4px 10px; border-radius: 8px; font-weight: 700; font-size: 0.9rem; }
    .rubric-grid { display: grid; gap: 8px; margin-bottom: 10px; }
    .rubric-row { background: #141b2d; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
    .rubric-row-top { display: flex; justify-content: space-between; gap: 8px; font-size: 0.82rem; font-weight: 600; margin-bottom: 4px; }
    .rubric-bar-track { height: 6px; background: #0b1020; border-radius: 999px; overflow: hidden; margin: 4px 0; }
    .rubric-bar-fill { height: 100%; background: linear-gradient(90deg, #3b82f6, #10b981); border-radius: 999px; }
    .rubric-flags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .rubric-err { color: #fca5a5; font-weight: 600; }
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
    <h1>AI KB — 5-Layer MUVERA Search, Topic Continuity &amp; SBI PO</h1>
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
        <input type="file" id="photoSearchInput" accept="image/*" class="hidden" />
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
            <button type="button" class="idx-btn copy-btn hidden" id="decisionScoreBtn">🎯 Rubric Score (Decision-1)</button>
            <button type="button" class="idx-btn copy-btn hidden" id="blitzRunBtn">⚡ Start 6-Q Blitz (0 ms/Q)</button>
            <button type="button" class="good-btn hidden" id="blitzAuditBtn">🤖 Audit Answered Blitz</button>
            <button type="button" class="idx-btn copy-btn hidden" id="decisionBlitzBtn">🎯 Score Blitz (Decision-1)</button>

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
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const RESUME_LINE = "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (L1), and final solved turns from my previous session. Skip basics I already crush, watch for my habitual blind spots, and get ready for my next question + thought process.";
    const SMART_BUNDLE_LINE = "Read every URL above via URL context (L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Answer precisely with exact FILE & Q-MAP citations for my question:";
    const REF_BUNDLE_LINE = "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations for my question:";
    const TOPIC_INDEX_LINE = "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context and output ONE text code block containing ONLY the 1 to 14 most relevant Part URLs for my question, followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";
    const DRILL_LINE = "Search [PARTS] in these Cluster Index / L2 URLs for the exact concepts/entities/numbers below, and output ONE copy-ready text code block containing ONLY the L1 Mastery URL (if helpful) + top 6 to 12 exact matching Part URLs, followed inside that code block by:\n" + PROMPT_LINE;
    const SIDX_LINE = "Read ONLY the Mini Search Catalog URL above via URL context (do NOT browse nested links blindly yet). Choose Branch A or Branch B:\n- BRANCH A (Direct/Synthesis): If [HOT_BOOTSTRAP]/[TOPIC_MASTERY]/[TOPIC_ROUTERS] L1+L2 or <=14 [URL_TABLE] rows answer my question, output ONE copy-ready code block with ONLY those 1 to 14 full URLs, followed inside that code block by:\n" + PROMPT_LINE + "\n- BRANCH B (Mega-Topic Raw Drill): If raw Q&As/examples live inside a multi-part topic in [TOPIC_ROUTERS], output ONE copy-ready code block with L1 Mastery + up to 2 L2 Digests + ONLY the 1 to 2 matching Cluster Index URLs, followed inside that code block by:\n" + DRILL_LINE + "\nQuestion: ";
    const VIRTUAL_CATALOG_LINE = "Above is a MUVERA+BM25F pre-filtered Virtual Mini-Catalog for my exact question ([CORE_ANCHORS] + [URL_TABLE] + [MUVERA_RANKED_PARTS]). Either read the exact top 6 to 14 matching URLs from [CORE_ANCHORS]/[URL_TABLE] via URL context and answer directly, OR if selecting first, output ONE copy-ready code block of ONLY the 6 to 14 optimal full URLs followed by:\n" + PROMPT_LINE;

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
    const ACTIVE_CACHE_NAME = "ai-kb-v6-" + (DATA.build_id || DATA.built);
    let cacheCleaned = false;
    let catalogObj = null;
    let fdeRouterObj = null;
    let muveraTables = null;
    let lastDeepPhotoVecs = null;
    let lastSmartBundlePayload = null;
    let lastVirtualCatalogObj = null;
    let searchSeq = 0;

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

    async function fetchJsonCached(relPath) {
      if (!relPath) return null;
      if (shardCache[relPath]) return shardCache[relPath];
      const verUrl = `${relPath}?v=${encodeURIComponent(DATA.build_id || DATA.built)}`;
      try {
        if ("caches" in window) {
          if (!cacheCleaned) {
            cacheCleaned = true;
            caches.keys().then(keys => keys.forEach(k => {
              if (k.startsWith("ai-kb-") && k !== ACTIVE_CACHE_NAME) caches.delete(k).catch(() => {});
            })).catch(() => {});
          }
          const cache = await caches.open(ACTIVE_CACHE_NAME);
          const hit = await cache.match(verUrl);
          if (hit) {
            const j = await hit.json();
            shardCache[relPath] = j;
            return j;
          }
          const resp = await fetch(verUrl);
          if (resp.ok) {
            cache.put(verUrl, resp.clone()).catch(() => {});
            const j = await resp.json();
            shardCache[relPath] = j;
            return j;
          }
        } else {
          const resp = await fetch(verUrl);
          if (resp.ok) {
            const j = await resp.json();
            shardCache[relPath] = j;
            return j;
          }
        }
      } catch (e) {}
      return null;
    }

    async function fetchBinCached(relPath) {
      if (!relPath) return null;
      const verUrl = relPath + "?v=" + encodeURIComponent(DATA.build_id || DATA.built || "");
      try {
        const resp = await fetch(verUrl);
        if (resp.ok) return new Uint8Array(await resp.arrayBuffer());
      } catch (e) {}
      return null;
    }

    function unpackSparseFdeBinaryInline(bytes, offset = 0, byteLen = -1) {
      const end = byteLen >= 0 ? Math.min(bytes.length, offset + byteLen) : bytes.length;
      if (end - offset < 9 || (bytes[offset] & 0xf0) !== 0x20) return null;
      const lb = bytes[offset] & 0x0f;
      const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, end - offset);
      const k = dv.getUint16(1, true);
      const dim = Math.max(1, dv.getUint16(3, true));
      const sc = dv.getFloat32(5, true);
      if (offset + 9 + k > end) return null;
      const out = new Float32Array(dim);
      const lowByteLen = (k * lb + 7) >>> 3;
      const lowStart = offset + 9 + k;
      const upperStart = lowStart + lowByteLen;
      const lowMask = (1 << lb) - 1;
      let bitBuf = 0, bitCount = 0, lowPtr = lowStart, p = 0;
      for (let bp = upperStart; bp < end && p < k; bp++) {
        let w = bytes[bp];
        const baseBit = (bp - upperStart) << 3;
        while (w !== 0 && p < k) {
          const lsb = w & -w;
          const q = (baseBit | (31 - Math.clz32(lsb))) - p;
          let lv = 0;
          if (lb > 0) {
            while (bitCount < lb && lowPtr < upperStart) { bitBuf |= bytes[lowPtr++] << bitCount; bitCount += 8; }
            lv = bitBuf & lowMask; bitBuf >>>= lb; bitCount -= lb;
          }
          const idx = (q << lb) | lv;
          let qv = bytes[offset + 9 + p];
          if (qv > 127) qv -= 256;
          if (idx < dim) out[idx] = qv * sc;
          p++;
          w ^= lsb;
        }
      }
      return out;
    }

    function hydrateFdeRouterSlabInline(router, bytes) {
      if (!router || !bytes || bytes.byteLength < 16) return;
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const count = dv.getUint32(8, true);
      if (!count || bytes.byteLength < 16 + (count + 1) * 4) return;
      const vecs = new Array(count);
      for (let i = 0; i < count; i++) {
        const st = dv.getUint32(16 + i * 4, true), en = dv.getUint32(16 + (i + 1) * 4, true);
        vecs[i] = en > st && en <= bytes.byteLength ? unpackSparseFdeBinaryInline(bytes, st, en - st) : null;
      }
      router._slabDecoded = vecs;
      for (const list of [router.entries || [], ...Object.values(router.facet_indexes || {})]) {
        for (const e of list || []) {
          if (e && Number.isInteger(e.fv) && vecs[e.fv]) e._decoded = vecs[e.fv];
        }
      }
    }

    async function ensureSearchBootstrap() {
      if (!catalogObj) catalogObj = await fetchJsonCached("_ai_bundles/idx/catalog.json");
      if (!catalogObj?.general_shards?.length && catalogObj?.general_idx && !shardCache[catalogObj.general_idx]) {
        await fetchJsonCached(catalogObj.general_idx);
      }
      if (!fdeRouterObj && catalogObj?.fde_router) {
        const slabPath = catalogObj?.fde_router_slab || "";
        const [rj, sb] = await Promise.all([
          fetchJsonCached(catalogObj.fde_router),
          slabPath ? fetchBinCached(slabPath) : Promise.resolve(null),
        ]);
        fdeRouterObj = rj;
        if (fdeRouterObj?.fde_slab && (!sb || sb.byteLength === 0)) {
          const sb2 = await fetchBinCached(fdeRouterObj.fde_slab);
          if (sb2) hydrateFdeRouterSlabInline(fdeRouterObj, sb2);
        } else if (fdeRouterObj && sb) {
          hydrateFdeRouterSlabInline(fdeRouterObj, sb);
        }
      }
    }

    function speakLocal(text, onEnd, cancelPrev = true) {
      let done = false;
      const finish = () => { if (done) return; done = true; if (onEnd) onEnd(); };
      const clean = String(text || "").trim();
      if (!clean || !("speechSynthesis" in window)) { finish(); return; }
      const guard = setTimeout(finish, Math.min(9000, Math.max(1600, clean.length * 75)));
      try {
        if (cancelPrev) window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        const voices = window.speechSynthesis.getVoices() || [];
        const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
        if (enIn) u.voice = enIn;
        u.lang = enIn ? enIn.lang : "en-IN";
        u.rate = 1.06;
        u.onend = () => { clearTimeout(guard); finish(); };
        u.onerror = () => { clearTimeout(guard); finish(); };
        window.speechSynthesis.speak(u);
      } catch (e) { clearTimeout(guard); finish(); }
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
          await fetchJsonCached(tc.idx_path);
          if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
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
        { label: "🔍 Copy Mini Search Catalog", cls: "chip ok", fn: b => copyText(DATA.quick.sidx_root + "\n\n" + SIDX_LINE + (activeDocQuery.trim() || ""), b) },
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
        b.onclick = () => { activeExam = ex; renderExamTabs(); renderList(); if (catalogObj) { renderSearchTopicTabs(); runHybridSearch(false); } };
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
            li.innerHTML = `🔗 [${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim ${r.score.toFixed(2)})`;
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
      "p&l": ["profit", "loss", "discount", "markup"],
      "pnl": ["profit", "loss", "discount", "markup"],
      "slr": ["statutory", "liquidity", "ratio"],
      "crr": ["cash", "reserve", "ratio"],
      "msf": ["marginal", "standing", "facility"],
      "sdf": ["standing", "deposit", "facility"],
      "mpc": ["monetary", "policy", "committee"],
      "psl": ["priority", "sector", "lending"],
      "crar": ["capital", "adequacy", "risk"],
      "lrs": ["liberalised", "remittance", "scheme"],
      "cbdc": ["digital", "rupee", "wholesale", "retail"]
    };

    function normalizeCommaNumsJs(str) {
      return String(str || "").replace(/\b\d{1,3}(?:,\d{2})*,\d{3}\b/g, m => m.replace(/,/g, ""));
    }

    function splitLexWords(str) {
      let s = normalizeCommaNumsJs(str).toLowerCase();
      s = s.replace(/(?:₹|\brs\.?\s*)(\d+(?:\.\d+)?)/g, " rs$1 $1 ");
      const rawParts = s.split(/[^a-z0-9_.\-:%/]+/);
      const out = [];
      for (const raw of rawParts) {
        const tok = raw.replace(/^[.:/\-]+|[.:/\-]+$/g, "");
        if (!tok) continue;
        if (tok.includes("/") && !/^\d{1,4}\/\d{1,4}$/.test(tok)) {
          for (const sub of tok.split("/")) {
            const st = sub.replace(/^[.:/\-]+|[.:/\-]+$/g, "");
            if (st) out.push(st);
          }
        } else {
          out.push(tok);
        }
      }
      return out;
    }

    function simpleStem(w) {
      if (w.length <= 4) return w;
      if (w.endsWith("ies") && w.length >= 6) return w.slice(0, -3) + "y";
      if (w.endsWith("ing") && w.length >= 7) return w.slice(0, -3);
      if (w.endsWith("ed") && w.length >= 6) return w.slice(0, -2);
      if (w.endsWith("es") && w.length >= 6) return w.slice(0, -2);
      if (w.endsWith("s") && !w.endsWith("ss") && w.length >= 5) return w.slice(0, -1);
      return w;
    }

    const SEARCH_STOPWORDS = new Set([
      "the", "and", "for", "with", "that", "this", "from", "have", "has", "had",
      "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
      "is", "are", "was", "were", "am", "be", "been", "being", "do", "does", "did",
      "a", "an", "of", "in", "on", "at", "to", "by", "as", "or", "into", "about",
      "there", "these", "those", "their", "then", "than", "some", "such", "also",
      "only", "more", "most", "very", "just", "like", "they", "them", "here", "each",
      "among", "none", "both", "neither", "either", "following", "answer", "question",
      "questions", "option", "options", "correct", "incorrect", "statement", "statements"
    ]);

    function tokenizeQuery(q) {
      const low = String(q || "").toLowerCase();
      const rawOrig = splitLexWords(low);
      const filtered = rawOrig.filter(w => !SEARCH_STOPWORDS.has(w) && (w.length >= 2 || /\d/.test(w)));
      const orig = filtered.length ? filtered : rawOrig;
      const origSet = new Set(orig);
      const synSet = new Set();

      if (/\bp\s*&\s*l\b/.test(low)) {
        SYNONYMS["p&l"].forEach(s => { if (!origSet.has(s)) synSet.add(s); });
      }
      orig.forEach(t => {
        if (SYNONYMS[t]) {
          SYNONYMS[t].forEach(s => { if (!origSet.has(s)) synSet.add(s); });
        }
      });
      return {
        origTokens: Array.from(origSet),
        synTokens: Array.from(synSet),
        allTokens: Array.from(new Set([...origSet, ...synSet]))
      };
    }

    function editDistLE(a, b, maxD) {
      if (Math.abs(a.length - b.length) > maxD) return false;
      const dp = Array(b.length + 1).fill(0).map((_, i) => i);
      for (let i = 1; i <= a.length; i++) {
        let prev = i - 1;
        dp[0] = i;
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
          const tmp = dp[j];
          dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
          prev = tmp;
          if (dp[j] < rowMin) rowMin = dp[j];
        }
        if (rowMin > maxD) return false;
      }
      return dp[b.length] <= maxD;
    }

    function highlightTermsHtml(text, toks) {
      const s = String(text || "");
      const cleanToks = (toks || []).filter(t => t.length >= 2).sort((a, b) => b.length - a.length);
      if (!cleanToks.length) return esc(s);
      const pat = cleanToks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
      const re = new RegExp(`(${pat})`, "gi");
      return s.split(re).map((seg, i) => (i % 2 === 1 ? `<mark class="qhl">${esc(seg)}</mark>` : esc(seg))).join("");
    }

    function scoreItemQuestions(item, qTokObj, rawQ, idfMap) {
      const qs = item.questions || [];
      if (!qs.length || !qTokObj.origTokens.length) return [];
      const { origTokens, synTokens } = qTokObj;
      const cleanPhrase = origTokens.join(" ");
      const out = [];
      for (let idx = 0; idx < qs.length; idx++) {
        const qText = qs[idx];
        const qLow = normalizeCommaNumsJs(qText).toLowerCase();
        const qWords = splitLexWords(qLow);
        const qWordSet = new Set(qWords);
        let sc = 0;
        let matched = 0;
        if (rawQ.length >= 4 && qLow.includes(rawQ)) sc += 25;
        else if (origTokens.length >= 2 && cleanPhrase.length >= 4 && qLow.includes(cleanPhrase)) sc += 18;

        for (const t of origTokens) {
          const idf = idfMap[t] || 1.2;
          const tRoot = simpleStem(t);
          if (qWordSet.has(t)) {
            sc += 4.2 * idf;
            matched += 1;
          } else if (t.length >= 4 && qWords.some(w => (t.length === 4 ? (w.startsWith(t) && w.length <= 8) : (w.startsWith(t) || (tRoot.length >= 4 && w.startsWith(tRoot)) || (t.length >= 6 && w.includes(t)))))) {
            sc += 2.3 * idf;
            matched += 0.75;
          } else if (t.length >= 5 && qWords.some(w => Math.abs(w.length - t.length) <= (t.length >= 7 ? 2 : 1) && editDistLE(t, w, t.length >= 7 ? 2 : 1))) {
            sc += 1.2 * idf;
            matched += 0.5;
          }
        }
        for (const t of synTokens) {
          if (qWordSet.has(t)) sc += 1.1 * (idfMap[t] || 1.1);
        }
        if (sc > 0 && matched > 0) {
          if (origTokens.length > 1) sc *= (0.55 + matched / origTokens.length);
          out.push({ q: qText, sc, matched, idx });
        }
      }
      out.sort((a, b) => b.sc - a.sc || b.matched - a.matched || a.idx - b.idx);
      return out.slice(0, 10);
    }

    function prepItemBm25(it) {
      if (it._bm) return it._bm;
      const titleStr = normalizeCommaNumsJs(`${it.title || ""} ${(it.subtypes || []).join(" ")} ${(it.hooks || []).join(" ")}`).toLowerCase();
      const qStr = normalizeCommaNumsJs((it.questions || []).join(" | ")).toLowerCase();
      const metaStr = normalizeCommaNumsJs(`${(it.shifts || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.keywords || []).join(" ")} ${(it.sections || []).join(" ")}`).toLowerCase();

      const titleWords = new Set(splitLexWords(titleStr));
      const qWords = new Set(splitLexWords(qStr));
      const metaWords = new Set(splitLexWords(metaStr));

      const bodyTf = new Map();
      const rawTfStr = String(it.body_tf || "").trim();
      if (rawTfStr) {
        for (const entry of rawTfStr.split(/\s+/)) {
          if (!entry) continue;
          const star = entry.indexOf("*");
          if (star > 0) {
            const tok = entry.slice(0, star);
            const cnt = Math.max(1, parseInt(entry.slice(star + 1), 10) || 1);
            bodyTf.set(tok, Math.max(bodyTf.get(tok) || 0, cnt));
          } else {
            bodyTf.set(entry, Math.max(bodyTf.get(entry) || 0, 1));
          }
        }
      }
      const fallbackBodyStr = normalizeCommaNumsJs(`${(it.numbers || []).join(" ")} ${it.body_vocab || ""} ${it.summary || ""}`).toLowerCase();
      for (const tok of splitLexWords(fallbackBodyStr)) {
        if (!bodyTf.has(tok)) bodyTf.set(tok, 1);
      }

      const allWordArr = Array.from(new Set([...titleWords, ...qWords, ...metaWords, ...bodyTf.keys()])).filter(w => w.length >= 3);
      const docLen = Math.max(20, Number(it.tok_len || 0) || (metaWords.size + bodyTf.size));

      it._bm = { titleStr, qStr, titleWords, qWords, metaWords, bodyTf, allWordArr, docLen };
      return it._bm;
    }

    function bm25fScore(item, qTokObj, rawQ, idfMap, avgDocLen = 280) {
      const { origTokens, synTokens } = qTokObj;
      if (!origTokens.length) {
        return { score: 0, hits: [], matchedQs: [] };
      }
      const bm = prepItemBm25(item);
      const lenNorm = 0.72 + 0.28 * (bm.docLen / Math.max(40, avgDocLen));
      const matchedQs = scoreItemQuestions(item, qTokObj, rawQ, idfMap);
      let sc = 0;
      let origMatched = 0;
      const hits = [];

      if (rawQ.length >= 4 && bm.titleStr.includes(rawQ)) { sc += 24; hits.push("Title/Hook Phrase"); }
      if (rawQ.length >= 4 && bm.qStr.includes(rawQ)) { sc += 18; hits.push("Exact Question Phrase"); }
      if (matchedQs.length) {
        sc += Math.min(18, matchedQs[0].sc * 0.45);
        hits.push(`Q: "${matchedQs[0].q.slice(0, 46)}..."`);
      }

      const scoreGroup = (toks, mult, isOrig) => {
        toks.forEach(t => {
          const idf = idfMap[t] || 1.2;
          const tRoot = simpleStem(t);
          let fieldSc = 0;
          let fieldCount = 0;
          if (bm.titleWords.has(t)) { fieldSc = Math.max(fieldSc, 4.2 / lenNorm); fieldCount++; }
          if (bm.qWords.has(t)) { fieldSc = Math.max(fieldSc, 3.8 / lenNorm); fieldCount++; }
          if (bm.metaWords.has(t)) { fieldSc = Math.max(fieldSc, 2.8 / lenNorm); fieldCount++; }
          const tf = bm.bodyTf.get(t) || 0;
          if (tf > 0) {
            const tfSat = (tf * 2.2) / (tf + 1.2 * lenNorm);
            fieldSc = Math.max(fieldSc, 2.0 * tfSat);
            fieldCount++;
            if (isOrig && hits.length < 3) hits.push(`Body: ${t}${tf > 1 ? ` (${tf}x)` : ""}`);
          }
          if (fieldCount > 0) {
            const sat = fieldSc + Math.min(1.5, (fieldCount - 1) * 0.45) / lenNorm;
            sc += sat * idf * mult;
            if (isOrig) origMatched++;
          } else if (t.length >= 4) {
            const prefixMatch = bm.allWordArr.some(w =>
              (t.length === 4 ? (w.startsWith(t) && w.length <= 8) : (w.startsWith(t) || (tRoot.length >= 4 && w.startsWith(tRoot)) || (t.length >= 6 && w.includes(t))))
            );
            if (prefixMatch) {
              sc += (1.6 / lenNorm) * idf * mult;
              if (isOrig) origMatched += 0.7;
            } else if (t.length >= 5) {
              const maxD = t.length >= 7 ? 2 : 1;
              if (bm.allWordArr.some(w => Math.abs(w.length - t.length) <= maxD && editDistLE(t, w, maxD))) {
                sc += (1.0 / lenNorm) * idf * mult;
                if (isOrig) origMatched += 0.5;
              }
            }
          }
        });
      };

      scoreGroup(origTokens, 1.0, true);
      scoreGroup(synTokens, 0.45, false);

      if (sc > 0 && origTokens.length > 1) {
        const cov = origMatched / origTokens.length;
        sc *= (0.6 + 0.8 * cov);
      }
      if (sc > 0 && item.kind === "topic_rollup") sc += 2.2;
      if (sc > 0 && item.is_kb_pattern) sc += 1.5;
      return { score: sc, hits, matchedQs };
    }

    function getMuveraTables() {
      if (muveraTables) return muveraTables;
      const cfg = fdeRouterObj || {};
      const dim = cfg.mrl_dim || 256, reps = cfg.reps || 8, ksim = cfg.ksim || 4, proj = cfg.proj || 8;
      let state = (cfg.seed || 0x9E3779B9) >>> 0;
      function nextU32() {
        state = (state ^ ((state << 13) >>> 0)) >>> 0;
        state = (state ^ (state >>> 17)) >>> 0;
        state = (state ^ ((state << 5) >>> 0)) >>> 0;
        return state >>> 0;
      }
      const mask = proj - 1;
      const useMask = (proj & mask) === 0;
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
        for (let j = 0; j < dim; j++) {
          const rv = nextU32();
          pm[j] = useMask ? (rv & mask) : (rv % proj);
        }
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

    function getDecodedFde(entry) {
      if (!entry) return null;
      if (entry._decoded) return entry._decoded;
      if (entry.sf) {
        const raw = atob(entry.sf);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        entry._decoded = unpackSparseFdeBinaryInline(bytes) || new Float32Array(entry.dim || 1024);
        return entry._decoded;
      }
      if (entry.si && entry.sv) {
        const idxBin = atob(entry.si);
        const valBin = atob(entry.sv);
        const k = Math.min(Math.floor(idxBin.length / 2), valBin.length);
        const out = new Float32Array(entry.dim || 1024);
        const scale = Number(entry.s) || 1.0;
        for (let i = 0; i < k; i++) {
          const idx = idxBin.charCodeAt(i * 2) | (idxBin.charCodeAt(i * 2 + 1) << 8);
          let v = valBin.charCodeAt(i);
          if (v > 127) v -= 256;
          if (idx < out.length) out[idx] = v * scale;
        }
        entry._decoded = out;
        return out;
      }
      if (entry.b) {
        entry._decoded = decodeInt8B64(entry.b, entry.s);
        return entry._decoded;
      }
      return new Float32Array(1024);
    }

    function getDecodedShardVecs(vecData) {
      if (!vecData || !vecData.vecs) return null;
      if (!vecData._decoded) {
        vecData._decoded = vecData.vecs.map(v => ({ f: v.f, d: decodeInt8B64(v.b, v.s) }));
      }
      return vecData._decoded;
    }

    function dotFloat(a, b) {
      let s = 0;
      for (let i = 0; i < a.length; i++) s += a[i] * b[i];
      return s;
    }

    function ballCarving(vecs, cosThresh = 0.85) {
      const kept = [];
      for (const v of vecs) {
        if (!kept.some(k => dotFloat(k, v) >= cosThresh)) kept.push(v);
      }
      return kept;
    }

    const BIT_COUNT_16 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
    function popcountInt(x) {
      let c = 0;
      let v = x >>> 0;
      while (v > 0) { c += BIT_COUNT_16[v & 15]; v >>>= 4; }
      return c;
    }

    function buildQueryMuveraFDE(queryVecs256) {
      const mt = getMuveraTables();
      const fde = new Float32Array(mt.fdeDim);
      for (let r = 0; r < mt.reps; r++) {
        const hr = mt.hMats[r], sr = mt.sVecs[r], pr = mt.pMaps[r];
        const base = r * mt.nBuckets * mt.proj;
        const bCnts = new Int32Array(mt.nBuckets);
        for (const q of queryVecs256) {
          let b = 0;
          for (let k = 0; k < mt.ksim; k++) {
            if (dotFloat(hr[k], q) >= 0) b |= (1 << k);
          }
          bCnts[b]++;
          const bucketBase = base + b * mt.proj;
          for (let j = 0; j < mt.dim; j++) {
            fde[bucketBase + pr[j]] += sr[j] * q[j];
          }
        }
        const nonEmpty = [];
        for (let b = 0; b < mt.nBuckets; b++) {
          if (bCnts[b] > 0) {
            nonEmpty.push(b);
            const denom = Math.sqrt(bCnts[b]);
            const bucketBase = base + b * mt.proj;
            for (let pj = 0; pj < mt.proj; pj++) fde[bucketBase + pj] /= denom;
          }
        }
        if (nonEmpty.length) {
          for (let eb = 0; eb < mt.nBuckets; eb++) {
            if (bCnts[eb] !== 0) continue;
            const hd1 = nonEmpty.filter(nb => popcountInt(eb ^ nb) === 1);
            if (hd1.length) {
              const scale = 0.18 / hd1.length;
              const ebBase = base + eb * mt.proj;
              for (let pj = 0; pj < mt.proj; pj++) {
                let acc = 0;
                for (const nb of hd1) acc += fde[base + nb * mt.proj + pj];
                fde[ebBase + pj] = acc * scale;
              }
            }
          }
        }
      }
      let nrm = 0;
      for (let i = 0; i < fde.length; i++) nrm += fde[i] * fde[i];
      nrm = Math.sqrt(nrm) || 1.0;
      for (let i = 0; i < fde.length; i++) fde[i] /= nrm;
      return fde;
    }

    function decomposeQueryClauses(qText) {
      const clauses = [qText];
      const parts = qText.split(/[,;+]|(?:\s+(?:where|and|vs|with|but)\s+)/i).map(s => s.trim()).filter(s => s.length >= 4);
      parts.slice(0, 3).forEach(p => { if (!clauses.includes(p)) clauses.push(p); });
      if (/(?:\btrap\b|\bmistake\b|\bfail|\bwrong\b|\bhabit\b|x=100|\bassum|\bpitfall)/i.test(qText) && clauses.length < 5) {
        clauses.push("thought process habit trap mistake correction: " + qText);
      }
      return clauses.slice(0, 5);
    }

    async function embedQueryFanOut(qText, photoObj) {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key) return null;

      if (photoObj) {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent?key=${encodeURIComponent(key)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: "models/gemini-embedding-2",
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
        if (!resp.ok) throw new Error(data?.error?.message || `HTTP ${resp.status}`);
        const vals = data.embedding?.values;
        if (!vals) return null;
        const nrm = Math.sqrt(vals.reduce((a, b) => a + b * b, 0)) || 1.0;
        return [new Float32Array(vals.map(v => v / nrm))];
      }

      const clauses = decomposeQueryClauses(qText);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requests: clauses.map(c => ({
              model: "models/gemini-embedding-2",
              content: { parts: [{ text: `task: search result | query: ${c}` }] },
              outputDimensionality: 256
            }))
          })
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error?.message || `HTTP ${resp.status}`);
      const rawVecs = (data.embeddings || []).map(e => {
        const v = e.values || [];
        const nrm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1.0;
        return new Float32Array(v.map(x => x / nrm));
      }).filter(v => v.length === 256);
      return rawVecs.length ? ballCarving(rawVecs, 0.85) : null;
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
          runHybridSearch(false);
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
      allT.onclick = () => { activeSearchTopicKey = ""; renderSearchTopicTabs(); runHybridSearch(false); };
      box.appendChild(allT);

      topics.forEach(tc => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSearchTopicKey === tc.topic_key ? " active" : "");
        b.textContent = tc.title;
        b.onclick = async () => {
          activeSearchTopicKey = tc.topic_key;
          renderSearchTopicTabs();
          await fetchJsonCached(tc.idx_path);
          if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
          runHybridSearch(false);
        };
        box.appendChild(b);
      });
    }

    function selectStage1Shards({ allTopics, generalShards, fdeEntries, queryVecs, qTokObj, sessLexByTopic, activeExam, activeSearchSubj, activeSearchTopicKey }) {
      const hasQuery = qTokObj.origTokens.length > 0 || !!queryVecs;
      const fdeTopic = {};
      const fdeGeneral = {};
      const bestClusterByTopic = {};
      if (queryVecs && fdeEntries?.length) {
        const fq = buildQueryMuveraFDE(queryVecs);
        for (const e of fdeEntries) {
          if (e.exam && e.exam !== activeExam) continue;
          if (e.topic_key === "__general__" || String(e.topic_key || "").startsWith("__general__::")) {
            if (activeSearchSubj === "all-study" && (e.subject === "miscellaneous" || (e.subject === "distilled" && e.source_subject === "miscellaneous"))) continue;
            if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj && e.source_subject !== activeSearchSubj) continue;
            const sim = dotFloat(fq, getDecodedFde(e));
            const gk = e.topic_key.startsWith("__general__::") ? e.topic_key : "__general__";
            fdeGeneral[gk] = (gk in fdeGeneral) ? Math.max(fdeGeneral[gk], sim) : sim;
          } else {
            if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj) continue;
            const sim = dotFloat(fq, getDecodedFde(e));
            if (e.kind === "topic_cluster" && e.topic_key) {
              const prevC = bestClusterByTopic[e.topic_key];
              if (!prevC || sim > prevC.score) {
                bestClusterByTopic[e.topic_key] = { label: e.label || "", url: e.cluster_url || "", score: sim };
              }
            }
            if (e.topic_key) {
              fdeTopic[e.topic_key] = (e.topic_key in fdeTopic) ? Math.max(fdeTopic[e.topic_key], sim) : sim;
            }
          }
        }
      }

      if (activeSearchTopicKey) {
        return {
          targetTopics: allTopics.filter(t => t.topic_key === activeSearchTopicKey),
          targetGeneral: [],
          bestClusterByTopic
        };
      }

      let targetTopics = [];
      if (hasQuery) {
        const scoredTopics = allTopics.map(t => {
          const hay = `${t.title} ${t.subject} ${(t.keywords || []).join(" ")}`.toLowerCase();
          let lexHits = sessLexByTopic[t.topic_key] || 0;
          qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) lexHits++; });
          qTokObj.synTokens.forEach(tok => { if (hay.includes(tok)) lexHits += 0.5; });
          const fSc = Math.max(0, fdeTopic[t.topic_key] || 0);
          const sc = queryVecs ? (fSc + lexHits * 0.08) : lexHits;
          return { t, sc, lexHits };
        }).sort((a, b) => b.sc - a.sc || (b.lexHits - a.lexHits));
        const bestSc = scoredTopics[0]?.sc || 0;
        const minCut = queryVecs ? Math.max(0.16, bestSc * 0.55) : Math.max(1.0, bestSc * 0.45);
        targetTopics = scoredTopics
          .filter((x, i) => i < 3 || (i < 8 && (x.sc >= minCut || x.lexHits > 0)))
          .map(x => x.t);
      } else {
        targetTopics = allTopics.slice(0, 3);
      }

      const eligibleGen = (generalShards || []).filter(sh => {
        if (activeSearchSubj === "all" || activeSearchSubj === "all-study") return true;
        return (sh.subjects || []).includes(activeSearchSubj);
      });

      let targetGeneral = [];
      if (!hasQuery) {
        const browsePref = new Set(["core", "patterns", "compendiums"]);
        targetGeneral = eligibleGen.filter(sh => browsePref.has(sh.shard_id));
        if (!targetGeneral.length) targetGeneral = eligibleGen.slice(0, 3);
      } else if (queryVecs) {
        const scoredGen = eligibleGen.map(sh => {
          const hay = `${sh.title} ${(sh.subjects || []).join(" ")} ${(sh.keywords || []).join(" ")}`.toLowerCase();
          let lexHits = 0;
          qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) lexHits++; });
          const fSc = Math.max(0, fdeGeneral[sh.shard_key] || fdeGeneral.__general__ || 0);
          return { sh, sc: fSc + lexHits * 0.06, lexHits };
        }).sort((a, b) => b.sc - a.sc || (b.lexHits - a.lexHits));
        const bestG = scoredGen[0]?.sc || 0;
        const gCut = Math.max(0.14, bestG * 0.50);
        targetGeneral = scoredGen
          .filter((x, i) => i < 2 || (i < 4 && (x.sc >= gCut || x.lexHits > 0)))
          .map(x => x.sh);
      } else {
        // Offline BM25F: scan subject-eligible general shards (4-5 small shards) so exact matches never miss top-24 keyword cap
        targetGeneral = eligibleGen;
      }

      return { targetTopics, targetGeneral, bestClusterByTopic };
    }

    function candidateTokenSet(it) {
      if (it._mmrToks) return it._mmrToks;
      const raw = `${it.title || ""} ${(it.concepts || []).join(" ")} ${(it.subtypes || []).join(" ")} ${(it.hooks || []).slice(0, 4).join(" ")} ${(it.keywords || []).slice(0, 16).join(" ")} ${(it.sections || []).slice(0, 4).join(" ")}`.toLowerCase();
      it._mmrToks = new Set(splitLexWords(raw).filter(w => w.length >= 2));
      return it._mmrToks;
    }

    function jaccardSets(a, b) {
      if (!a.size || !b.size) return 0;
      let inter = 0;
      for (const x of a) if (b.has(x)) inter++;
      const uni = a.size + b.size - inter;
      return uni > 0 ? inter / uni : 0;
    }

    function applyMmrRerank(candidates, poolSize = 40, topK = 30, lambda = 0.72) {
      if (candidates.length <= 2) return candidates;
      const pool = candidates.slice(0, poolSize);
      const maxRrf = Math.max(1e-9, pool[0]?.rrf || 1e-9);
      const docBase = it => String(it.url || it.doc_id || "").replace(/-p\d+(\.md)$/, "$1");

      const features = pool.map(c => {
        let centroid = null;
        if (c.decodedVecs && c.vecData?.p2v?.[c.idx]?.length) {
          const pIdxs = c.vecData.p2v[c.idx];
          const sum = new Float32Array(256);
          let cnt = 0;
          for (const vi of pIdxs.slice(0, 12)) {
            const dv = c.decodedVecs[vi]?.d;
            if (!dv) continue;
            for (let j = 0; j < 256; j++) sum[j] += dv[j];
            cnt++;
          }
          if (cnt > 0) {
            let nrm = 0;
            for (let j = 0; j < 256; j++) nrm += sum[j] * sum[j];
            nrm = Math.sqrt(nrm) || 1.0;
            for (let j = 0; j < 256; j++) sum[j] /= nrm;
            centroid = sum;
          }
        }
        return {
          c,
          normRrf: c.rrf / maxRrf,
          base: docBase(c.it),
          session: c.it.session || "",
          toks: candidateTokenSet(c.it),
          centroid
        };
      });

      const pairSim = (fa, fb) => {
        const struct = fa.base === fb.base ? 0.55 : (fa.session && fa.session === fb.session ? 0.35 : 0);
        const lex = jaccardSets(fa.toks, fb.toks);
        if (fa.centroid && fb.centroid) {
          const cos = Math.max(0, dotFloat(fa.centroid, fb.centroid));
          return Math.min(1.0, Math.max(struct, 0.65 * cos + 0.35 * lex));
        }
        return Math.min(1.0, Math.max(struct, struct * 0.5 + lex * 0.75));
      };

      const selected = [features[0]];
      const remaining = features.slice(1);
      const targetLen = Math.min(topK, features.length);

      while (selected.length < targetLen && remaining.length) {
        let bestIdx = 0;
        let bestMmr = -Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const cand = remaining[i];
          let maxRed = 0;
          for (const sel of selected) {
            const s = pairSim(cand, sel);
            if (s > maxRed) maxRed = s;
          }
          const mmr = lambda * cand.normRrf - (1 - lambda) * maxRed;
          if (mmr > bestMmr) { bestMmr = mmr; bestIdx = i; }
        }
        selected.push(remaining.splice(bestIdx, 1)[0]);
      }

      const out = selected.map(f => f.c).concat(remaining.map(f => f.c)).concat(candidates.slice(poolSize));
      return out;
    }

    function composeSmartBundle({ candidates, leadTopic, qRaw, quickUrls, activeSearchTopicKey, maxUrls = 20 }) {
      const coreAll = (quickUrls?.core_plus_recent || []).filter(u => /hot-core(?:-p\d+)?\.md$/.test(u));
      const wantsCore = /(?:profile|mentor|weak|mistake|mock|timeline|habit|trap|score|plan|daily|brief)/i.test(qRaw || "") || !!activeSearchTopicKey;
      const coreUrls = coreAll.slice(0, wantsCore ? 2 : 1);

      const topicUrls = [];
      if (leadTopic) {
        if (leadTopic.l1_url) topicUrls.push(leadTopic.l1_url);
        for (const u of (leadTopic.l2_urls || []).slice(0, 2)) {
          if (!topicUrls.includes(u)) topicUrls.push(u);
        }
      }

      const patUrls = [];
      const fixedSet = new Set([...coreUrls, ...topicUrls]);
      for (const c of candidates) {
        if (patUrls.length >= 2) break;
        if ((c.it.is_kb_pattern || c.it.kind === "semantic") && !fixedSet.has(c.it.url) && !patUrls.includes(c.it.url)) {
          patUrls.push(c.it.url);
        }
        for (const rel of (c.it.related || [])) {
          if (patUrls.length >= 2) break;
          if (rel.title && /Examiner Pattern/i.test(rel.title) && !fixedSet.has(rel.url) && !patUrls.includes(rel.url)) {
            patUrls.push(rel.url);
          }
        }
      }

      const seenAll = new Set([...coreUrls, ...topicUrls, ...patUrls]);
      const detailSlots = Math.max(4, maxUrls - seenAll.size);
      const distinctSessions = new Set(candidates.map(c => c.it.session || c.it.doc_id || c.it.url)).size;
      const sessCap = distinctSessions >= 3 ? 4 : 6;
      const sessCounts = {};
      const detailPicked = [];

      const orderedPool = leadTopic
        ? [
            ...candidates.filter(c => c.it.topic_key === leadTopic.topic_key),
            ...candidates.filter(c => c.it.topic_key !== leadTopic.topic_key)
          ]
        : candidates;

      for (const c of orderedPool) {
        if (detailPicked.length >= detailSlots) break;
        if (seenAll.has(c.it.url)) continue;
        const sk = c.it.session || c.it.doc_id || c.it.url;
        if ((sessCounts[sk] || 0) >= sessCap) continue;
        seenAll.add(c.it.url);
        detailPicked.push(c);
        sessCounts[sk] = (sessCounts[sk] || 0) + 1;
      }

      // Highest-scoring detail hits placed LAST for strong LLM recency attention
      const detailUrlsLast = [...detailPicked].reverse().map(c => c.it.url);
      const urls = Array.from(new Set([...coreUrls, ...topicUrls, ...patUrls, ...detailUrlsLast])).slice(0, maxUrls);

      const hintLines = [];
      for (const c of detailPicked.slice(0, 5)) {
        const fname = (c.it.url.split("/").pop() || c.it.title || "").slice(0, 42);
        const loc = c.it.turn_range || (c.it.total_parts > 1 ? `P${c.it.part_idx}/${c.it.total_parts}` : c.it.kind);
        const sig = c.vecReason || (c.hits && c.hits[0]) || "BM25F";
        const snippet = ((c.matchedQs && c.matchedQs[0]?.q) || (c.it.hooks && c.it.hooks[0]) || c.it.title || "").replace(/\s+/g, " ").slice(0, 82);
        hintLines.push(`- ${fname} (${loc} | ${sig}): ${snippet}`);
      }
      let hintsBlock = hintLines.join("\n");
      if (hintsBlock.length > 900) hintsBlock = hintsBlock.slice(0, 897) + "...";

      const baseLine = leadTopic ? SMART_BUNDLE_LINE : REF_BUNDLE_LINE;
      const qPrompt = qRaw || (leadTopic ? `Analyze ${leadTopic.title}` : "Summarize top matching items");
      const hintsSection = hintsBlock ? `\n\n[RETRIEVAL_HINTS]\n${hintsBlock}` : "";
      const payload = `${urls.join("\n")}${hintsSection}\n\n${baseLine}\n${qPrompt}`;

      return {
        urls,
        counts: {
          core: coreUrls.length,
          topic: topicUrls.length,
          patterns: patUrls.length,
          detail: detailUrlsLast.length
        },
        hints: hintsBlock,
        payload,
        isTopicBundle: !!leadTopic
      };
    }

    function composeVirtualCatalog({ candidates, leadTopic, qRaw, quickUrls, activeSearchTopicKey, bestCluster = null, maxCandidates = 36, maxBytes = 8200 }) {
      const coreAll = (quickUrls?.core_plus_recent || []).filter(u => /hot-core(?:-p\d+)?\.md$/.test(u));
      const anchorLines = [];
      const anchorUrls = [];
      const seenUrls = new Set();

      if (coreAll[0]) {
        anchorLines.push(`- Core Trackers & Profile: ${coreAll[0]}`);
        anchorUrls.push(coreAll[0]); seenUrls.add(coreAll[0]);
      }
      if (leadTopic) {
        if (leadTopic.l1_url && !seenUrls.has(leadTopic.l1_url)) {
          anchorLines.push(`- L1 Mastery (${leadTopic.title}): ${leadTopic.l1_url}`);
          anchorUrls.push(leadTopic.l1_url); seenUrls.add(leadTopic.l1_url);
        }
        (leadTopic.l2_urls || []).slice(0, 3).forEach((u, i) => {
          if (!seenUrls.has(u)) {
            anchorLines.push(`- L2 Digest #${i + 1}: ${u}`);
            anchorUrls.push(u); seenUrls.add(u);
          }
        });
        if (bestCluster?.url && !seenUrls.has(bestCluster.url)) {
          anchorLines.push(`- Cluster Raw Index (${bestCluster.label}): ${bestCluster.url}`);
          anchorUrls.push(bestCluster.url); seenUrls.add(bestCluster.url);
        }
      }

      const pool = (candidates || []).slice(0, maxCandidates);
      const distinctSessions = new Set(pool.map(c => c.it.session || c.it.doc_id || c.it.url)).size;
      const topRrf = Math.max(1e-9, pool[0]?.rrf || 1e-9);
      const tailRrf = pool[Math.min(pool.length - 1, 14)]?.rrf || 0;
      const flatTailRatio = pool.length >= 16 ? (tailRrf / topRrf) : 0;
      const recommendCatalog = (candidates || []).length > 16 || distinctSessions >= 4 || flatTailRatio >= 0.45;

      const uMap = {};
      const urlTableLines = [];
      const partRows = [];
      const urls = [...anchorUrls];
      let byteEst = 650 + anchorLines.join("\n").length;

      for (const c of pool) {
        const it = c.it || {};
        const u = it.url;
        if (!u) continue;
        let uid = uMap[u];
        let newUrlLine = "";
        if (!uid) {
          if (seenUrls.has(u) && it.kind === "topic_rollup") continue;
          uid = "U" + (urlTableLines.length + 1);
          uMap[u] = uid;
          newUrlLine = `${uid}: ${u}`;
          if (!seenUrls.has(u)) { seenUrls.add(u); urls.push(u); }
        }
        const loc = it.turn_range ? `P${it.part_idx || 1}/${it.total_parts || 1} ${it.turn_range}` : (it.total_parts > 1 ? `P${it.part_idx || 1}/${it.total_parts}` : it.kind);
        const sig = [c.vecReason, c.hits && c.hits[0]].filter(Boolean).join(" + ") || "BM25F";
        const snippet = ((c.matchedQs && c.matchedQs[0]?.q) || (it.hooks && it.hooks[0]) || (it.sections && it.sections[0]) || it.summary || it.title || "").replace(/\s+/g, " ").slice(0, 96);
        const rowLine = `- ${uid} | ${(it.session || it.title || "").slice(0, 26)} (${loc}) | ${sig} | ${snippet}`;
        const addLen = rowLine.length + (newUrlLine ? newUrlLine.length + 1 : 0) + 2;
        if (partRows.length >= 8 && byteEst + addLen > maxBytes) break;
        if (newUrlLine) urlTableLines.push(newUrlLine);
        partRows.push(rowLine);
        byteEst += addLen;
      }

      const qPrompt = qRaw || (leadTopic ? `Targeted analysis for ${leadTopic.title}` : "Answer using the best matching parts");
      const scopeLabel = leadTopic ? `${leadTopic.title} (${(candidates || []).length} matches across ${distinctSessions} session(s))` : `${(candidates || []).length} matches across ${distinctSessions} session(s)`;
      const sections = [
        `# MUVERA Virtual Mini-Catalog — ${scopeLabel}`,
        ...(anchorLines.length ? ["[CORE_ANCHORS]", ...anchorLines, ""] : []),
        "[URL_TABLE]",
        ...urlTableLines,
        "",
        `[MUVERA_RANKED_PARTS — Pre-pruned Top ${partRows.length} of ${(candidates || []).length}]`,
        ...partRows,
        "",
        VIRTUAL_CATALOG_LINE,
        `Question: ${qPrompt}`,
      ];
      const payload = sections.join("\n");
      return {
        payload,
        count: partRows.length,
        kb: Math.max(0.5, Math.round(payload.length / 102.4) / 10),
        urls,
        uMap,
        anchorUrls,
        distinctSessions,
        recommendCatalog,
      };
    }

    function parseAiPickIds(rawText, uMap) {
      const rev = {};
      Object.entries(uMap || {}).forEach(([url, uid]) => { rev[uid.toUpperCase()] = url; });
      const picked = [];
      const addUrl = (u) => { if (u && !picked.includes(u)) picked.push(u); };
      try {
        const cleanJson = String(rawText || "").replace(/^```(?:json)?\s*|\s*```$/gim, "").trim();
        const parsed = JSON.parse(cleanJson);
        const list = Array.isArray(parsed) ? parsed : (parsed.selected_uids || parsed.uids || parsed.urls || []);
        for (const x of list) {
          const s = String(x || "").trim();
          if (rev[s.toUpperCase()]) addUrl(rev[s.toUpperCase()]);
          else if (/^https:\/\//i.test(s)) addUrl(s);
        }
      } catch (e) {}
      if (!picked.length) {
        const matches = String(rawText || "").match(/\bU\d+\b/gi) || [];
        for (const m of matches) {
          if (rev[m.toUpperCase()]) addUrl(rev[m.toUpperCase()]);
        }
      }
      return picked.slice(0, 14);
    }

    async function aiPickFromVirtualCatalog(vCat, qRaw, leadTopic, key) {
      const prompt = `Select ONLY the 4 to 14 optimal candidate U# IDs from [URL_TABLE] + [MUVERA_RANKED_PARTS] needed to completely answer this question with zero fluff.\nReturn strictly JSON: {"selected_uids":["U1","U4"],"reason":"short 1-line why"}.\n\n${vCat.payload}`;
      for (const [model, lvl] of [["gemini-3.5-flash-lite", "MINIMAL"], ["gemini-4-hydrogen", "LOW"], ["gemini-3.8-flash", "MINIMAL"]]) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                responseMimeType: "application/json",
                thinkingConfig: { thinkingLevel: lvl }
              }
            })
          });
          if (!resp.ok) continue;
          const txt = extractNonThoughtText(await resp.json());
          const pickedParts = parseAiPickIds(txt, vCat.uMap);
          if (pickedParts.length) {
            const finalUrls = Array.from(new Set([...(vCat.anchorUrls || []).slice(0, 4), ...pickedParts])).slice(0, MAX_URLS);
            const baseLine = leadTopic ? SMART_BUNDLE_LINE : REF_BUNDLE_LINE;
            return {
              urls: finalUrls,
              payload: `${finalUrls.join("\n")}\n\n${baseLine}\n${qRaw || "Analyze selected references"}`
            };
          }
        } catch (e) {}
      }
      return null;
    }

    async function runHybridSearch(useDeepVectors, photoObj = null) {
      const mySeq = ++searchSeq;
      await ensureSearchBootstrap();
      if (mySeq !== searchSeq) return;

      const qRaw = activeDocQuery.trim();
      const qLow = normalizeCommaNumsJs(qRaw.toLowerCase());
      const qTokObj = tokenizeQuery(qLow);
      const tokens = qTokObj.allTokens;
      const st = document.getElementById("searchStatusLine");
      const root = document.getElementById("docSearchRoot");
      const banner = document.getElementById("smartBundleBanner");

      let queryVecs = photoObj ? lastDeepPhotoVecs : null;
      let embedErrMsg = "";
      if (useDeepVectors && (qRaw || photoObj)) {
        const key = safeGet(BROWSER_KEY_STORE, "").trim();
        if (!key) {
          embedErrMsg = "Save your Browser-Only Gemini Key in 🎙️ Audio & Interview for MUVERA Deep Search (offline BM25F active).";
        } else {
          st.textContent = photoObj ? "Embedding question photo via gemini-embedding-2..." : "Running Query Fan-Out + Ball Carving + Stage 1 MUVERA FDE...";
          try {
            queryVecs = await embedQueryFanOut(qRaw, photoObj);
            if (mySeq !== searchSeq) return;
            if (photoObj) lastDeepPhotoVecs = queryVecs;
          } catch (e) {
            if (mySeq !== searchSeq) return;
            embedErrMsg = "Embedding error (" + e.message + ") — showing offline BM25F results.";
          }
        }
      }

      const allTopics = (catalogObj?.topics || DATA.topics || []).filter(t => {
        if (t.exam && t.exam !== activeExam) return false;
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && t.subject !== activeSearchSubj) return false;
        return true;
      });
      const generalShards = catalogObj?.general_shards?.length
        ? catalogObj.general_shards
        : (catalogObj?.general_idx ? [{ shard_key: "__general__", shard_id: "general", title: "General KB", subjects: ["core-semantic", "general-awareness", "maths", "reasoning", "english", "distilled"], idx_path: catalogObj.general_idx, vecs_path: catalogObj.general_vecs }] : []);

      const sessLexByTopic = {};
      if (tokens.length && catalogObj?.sessions?.length) {
        for (const s of catalogObj.sessions) {
          const hay = `${s.title} ${(s.keywords || []).join(" ")}`.toLowerCase();
          let hits = 0;
          for (const tok of qTokObj.origTokens) { if (hay.includes(tok)) hits++; }
          if (hits > (sessLexByTopic[s.topic_key] || 0)) sessLexByTopic[s.topic_key] = hits;
        }
      }

      // Stage 1: Unified MUVERA FDE + lexical shard routing across BOTH topics AND sharded general/ shards
      const { targetTopics, targetGeneral, bestClusterByTopic } = selectStage1Shards({
        allTopics,
        generalShards,
        fdeEntries: fdeRouterObj?.entries || [],
        queryVecs,
        qTokObj,
        sessLexByTopic,
        activeExam,
        activeSearchSubj,
        activeSearchTopicKey
      });

      await Promise.all([
        ...targetTopics.map(async t => {
          await fetchJsonCached(t.idx_path);
          if (queryVecs && t.vecs_path) await fetchJsonCached(t.vecs_path);
        }),
        ...targetGeneral.map(async sh => {
          await fetchJsonCached(sh.idx_path);
          if (queryVecs && sh.vecs_path) await fetchJsonCached(sh.vecs_path);
        })
      ]);
      if (mySeq !== searchSeq) return;

      const activePools = [];
      targetTopics.forEach(t => activePools.push([t.idx_path, t.vecs_path]));
      targetGeneral.forEach(sh => activePools.push([sh.idx_path, sh.vecs_path]));

      const rawItems = [];
      activePools.forEach(([idxPath, vecsPath]) => {
        const idxData = shardCache[idxPath];
        if (!idxData?.items) return;
        const vecData = vecsPath ? shardCache[vecsPath] : null;
        const decodedVecs = queryVecs ? getDecodedShardVecs(vecData) : null;
        idxData.items.forEach((it, idx) => {
          if (activeSearchSubj === "all-study" && (it.subject === "miscellaneous" || (it.subject === "distilled" && it.source_subject === "miscellaneous"))) return;
          if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && it.subject !== activeSearchSubj && it.source_subject !== activeSearchSubj) return;
          rawItems.push({ it, idx, vecData, decodedVecs });
        });
      });

      const idfMap = {};
      let avgDocLen = 280;
      if (rawItems.length) {
        let sumLen = 0;
        const df = {};
        const nItems = Math.max(catalogObj?.total_units || 0, rawItems.length);
        const globalDf = catalogObj?.global_df || {};
        rawItems.forEach(({ it }) => {
          const bm = prepItemBm25(it);
          sumLen += bm.docLen;
          if (tokens.length) {
            tokens.forEach(t => {
              if (bm.titleWords.has(t) || bm.qWords.has(t) || bm.metaWords.has(t) || bm.bodyTf.has(t)) {
                df[t] = (df[t] || 0) + 1;
              }
            });
          }
        });
        avgDocLen = sumLen / rawItems.length;
        tokens.forEach(t => {
          const effDf = Math.max(globalDf[t] || 0, df[t] || 0);
          idfMap[t] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
        });
      }

      let candidates = [];
      rawItems.forEach(({ it, idx, vecData, decodedVecs }) => {
        const bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen);
        let chamfer = 0;
        let vecReason = "";
        if (queryVecs && decodedVecs && vecData?.p2v?.[idx]?.length) {
          const pIdxs = vecData.p2v[idx];
          let bestFacet = "";
          let bestFacetSim = -1;
          let chamferSum = 0;
          let peakSim = 0;
          for (const qv of queryVecs) {
            let maxP = 0;
            for (const vi of pIdxs) {
              const dv = decodedVecs[vi];
              if (!dv) continue;
              const sim = Math.max(0, dotFloat(qv, dv.d));
              if (sim > maxP) maxP = sim;
              if (sim > bestFacetSim) { bestFacetSim = sim; bestFacet = dv.f; }
            }
            chamferSum += maxP;
            if (maxP > peakSim) peakSim = maxP;
          }
          const meanMax = chamferSum / queryVecs.length;
          chamfer = queryVecs.length > 1 ? (0.55 * peakSim + 0.45 * meanMax) : peakSim;
          if (bestFacet === "trap") vecReason = "Trap Match";
          else if (bestFacet === "problems") vecReason = "Problem-Hook Match";
          else if (bestFacet === "mastery") vecReason = "L1 Mastery Match";
          else if (bestFacet === "chapter") vecReason = "Chapter Match";
          else if (bestFacet === "pattern") vecReason = "Pattern Match";
        }
        if (tokens.length === 0 && !queryVecs && it.kind !== "topic_rollup" && it.kind !== "core" && it.kind !== "semantic" && !it.is_kb_pattern) {
          if (!activeSearchTopicKey && idx > 8) return;
        }
        if (!tokens.length || bm.score > 0 || chamfer > 0.20) {
          const browsePrio = (it.kind === "topic_rollup" ? 12 : it.is_kb_pattern ? 11 : it.kind === "core" ? 10 : it.kind === "semantic" ? 9 : 1);
          candidates.push({ it, idx, vecData, decodedVecs, bm: bm.score, chamfer, hits: bm.hits, matchedQs: bm.matchedQs || [], vecReason, browsePrio });
        }
      });

      if (!qTokObj.origTokens.length && !queryVecs) {
        candidates.sort((a, b) => b.browsePrio - a.browsePrio || (b.it.date || "").localeCompare(a.it.date || ""));
      } else {
        // Stage 3: Hybrid RRF (k=15) + bounded normalized tie-breaker + Greedy MMR diversity re-ranking
        const byBm = [...candidates].sort((a, b) => b.bm - a.bm);
        const byCh = [...candidates].sort((a, b) => b.chamfer - a.chamfer);
        const maxBm = byBm[0]?.bm || 1;
        const maxCh = byCh[0]?.chamfer || 1;
        const bmRank = new Map(byBm.map((c, i) => [c.it.url + "::" + c.it.doc_id, i + 1]));
        const chRank = new Map(byCh.map((c, i) => [c.it.url + "::" + c.it.doc_id, i + 1]));

        candidates.forEach(c => {
          const k = c.it.url + "::" + c.it.doc_id;
          const rB = c.bm > 0 ? (1 / (15 + (bmRank.get(k) || 999))) + 0.004 * (c.bm / maxBm) : 0;
          const rC = c.chamfer > 0 ? (1 / (15 + (chRank.get(k) || 999))) + 0.004 * (c.chamfer / maxCh) : 0;
          c.rrf = rB + (queryVecs ? rC * 1.15 : 0);
        });
        candidates.sort((a, b) => b.rrf - a.rrf || b.bm - a.bm || (b.it.date || "").localeCompare(a.it.date || ""));
        candidates = applyMmrRerank(candidates, 40, 30, 0.72);
      }

      // Smart Adaptive Bundle (Core + L1+L2 + Patterns + MMR-diversified L3 + [RETRIEVAL_HINTS], max 20 URLs)
      const topTopicKey = candidates[0]?.it?.topic_key || "";
      const preferredTopicKey = activeSearchTopicKey || topTopicKey;
      const leadTopic = preferredTopicKey ? (allTopics.find(t => t.topic_key === preferredTopicKey) || null) : null;
      const bestCluster = (preferredTopicKey && bestClusterByTopic[preferredTopicKey]) || null;

      if ((leadTopic && (candidates.length > 0 || activeSearchTopicKey)) || (candidates.length > 0 && (tokens.length > 0 || queryVecs))) {
        const bundle = composeSmartBundle({
          candidates,
          leadTopic,
          qRaw,
          quickUrls: DATA.quick,
          activeSearchTopicKey,
          maxUrls: MAX_URLS
        });
        const vCat = composeVirtualCatalog({
          candidates,
          leadTopic,
          qRaw,
          quickUrls: DATA.quick,
          activeSearchTopicKey,
          bestCluster,
          maxCandidates: 36
        });
        lastSmartBundlePayload = bundle.payload;
        lastVirtualCatalogObj = vCat;

        const partsSummary = [];
        if (bundle.counts.core) partsSummary.push(`<b>${bundle.counts.core}</b> Core`);
        if (bundle.counts.topic) partsSummary.push(`<b>${bundle.counts.topic}</b> L1+L2`);
        if (bundle.counts.patterns) partsSummary.push(`<b>${bundle.counts.patterns}</b> Pattern/Cluster`);
        partsSummary.push(`<b>${bundle.counts.detail}</b> MMR Detail Hits (best last + Hints)`);
        if (bestCluster?.label) partsSummary.push(`Cluster: <b>${esc(bestCluster.label)}</b>`);

        const hasKey = !!safeGet(BROWSER_KEY_STORE, "").trim();
        const catBtnClass = vCat.recommendCatalog ? "good-btn" : "batch-btn";
        const directBtnClass = vCat.recommendCatalog ? "batch-btn" : "good-btn";
        const catTitleSuffix = vCat.recommendCatalog ? " · Recommended for broad hits" : "";

        banner.classList.remove("hidden");
        banner.className = "bundle-banner";
        banner.innerHTML = `
          <div class="row">
            <div>
              <div class="title">⚡ ${bundle.isTopicBundle ? `Smart L1+L2+L3 Bundle — ${esc(leadTopic.title)}` : "Smart Reference Bundle"} (${bundle.urls.length} URLs)</div>
              <div class="meta" style="color:#d1fae5;">${partsSummary.join(" + ")}${catTitleSuffix}</div>
            </div>
            <div class="btns">
              <button type="button" class="${directBtnClass}" id="copySmartBundleBtn">Copy ${bundle.urls.length} URLs + Hints</button>
              <button type="button" class="${catBtnClass}" id="copyVirtualCatalogBtn">🧭 Copy MUVERA Catalog (Top ${vCat.count} · ${vCat.kb}KB)</button>
              ${hasKey ? `<button type="button" class="idx-btn copy-btn" id="aiPickCatalogBtn">✨ AI Pick &lt;=14</button>` : ""}
            </div>
          </div>`;
        document.getElementById("copySmartBundleBtn").onclick = (ev) => copyText(lastSmartBundlePayload, ev.target);
        document.getElementById("copyVirtualCatalogBtn").onclick = (ev) => copyText(lastVirtualCatalogObj.payload, ev.target);
        const aiBtn = document.getElementById("aiPickCatalogBtn");
        if (aiBtn) {
          aiBtn.onclick = async (ev) => {
            const btn = ev.target;
            const prevTxt = btn.textContent;
            btn.disabled = true; btn.textContent = "Picking via 3.5-lite...";
            const picked = await aiPickFromVirtualCatalog(lastVirtualCatalogObj, qRaw, leadTopic, safeGet(BROWSER_KEY_STORE, "").trim());
            btn.disabled = false; btn.textContent = prevTxt;
            if (picked) {
              await copyText(picked.payload, btn);
              st.textContent = `AI Pick selected ${picked.urls.length} causal URLs from Top ${lastVirtualCatalogObj.count} MUVERA Catalog.`;
            } else {
              await copyText(lastSmartBundlePayload, btn);
              st.textContent = "AI Pick fallback: copied deterministic Smart Bundle.";
            }
          };
        }
      } else {
        lastVirtualCatalogObj = null;
        banner.classList.add("hidden");
      }

      const shardScope = `${targetTopics.length} topic + ${targetGeneral.length} general shard(s)`;
      st.textContent = embedErrMsg || (
        queryVecs
          ? `MUVERA Stage 1 (${shardScope}) + Exact Chamfer MaxSim + BM25F TF RRF + MMR (${candidates.length} matches)`
          : `BM25F TF+IDF (${shardScope}, ${candidates.length} matches) — tap 🧠 Deep for vector Chamfer`
      );

      root.innerHTML = "";
      if ((DATA.sidx_shards || []).length) {
        const scopedShards = (activeSearchSubj !== "all" && activeSearchSubj !== "all-study")
          ? DATA.sidx_shards.filter(sh => sh.subject === activeSearchSubj)
          : DATA.sidx_shards;
        const shownShards = scopedShards.length ? scopedShards : DATA.sidx_shards;
        const shBox = document.createElement("div");
        if (!qRaw && !queryVecs) {
          shBox.className = "card";
          shBox.innerHTML = `<div class="title">🔍 AI-Side Catalogs (&lt;=28 KB, Direct URLs)</div><div class="meta">Let AI Studio itself choose URLs (Branch A Direct or Branch B Cluster Drill):</div><div class="parts"></div>`;
        } else {
          shBox.className = "sidx-strip";
          shBox.innerHTML = `<span class="meta" style="margin-top:0;">🔍 Static sidx:</span><div class="parts" style="margin-top:0;"></div>`;
        }
        const pWrap = shBox.querySelector(".parts");
        shownShards.forEach(sh => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "batch-btn"; b.textContent = `${sh.label} (${sh.range}, ${sh.kb}KB)`;
          b.onclick = () => copyText(sh.url + "\n\n" + SIDX_LINE + (qRaw ? qRaw : ""), b);
          pWrap.appendChild(b);
        });
        root.appendChild(shBox);
      }

      if (!candidates.length) {
        root.innerHTML += `<div class="card"><div class="meta">No matching parts or chapters found.</div></div>`;
        return;
      }

      const packTextCache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
      async function loadPackText(rawUrl) {
        if (packTextCache[rawUrl]) return packTextCache[rawUrl];
        const relMatch = rawUrl.match(/\/(_ai_bundles\/.+)$/);
        const tryUrls = (window.location.protocol !== "file:" && relMatch) ? [relMatch[1], rawUrl] : [rawUrl];
        for (const u of tryUrls) {
          try {
            const resp = await fetch(u);
            if (resp.ok) {
              const txt = await resp.text();
              packTextCache[rawUrl] = txt;
              return txt;
            }
          } catch (e) {}
        }
        return "";
      }

      function extractPackExcerpts(mdText, qToks) {
        const lines = String(mdText || "").split(/\r?\n/);
        const blocks = [];
        const cleanToks = (qToks || []).filter(t => t.length >= 2);
        const isHeadingOrQ = ln => /^(?:\d{1,4}[.)]\s+|Q\d{1,4}[.):]\s+|#{1,3}\s+)/.test(ln.trim());
        const seenRanges = [];
        for (let i = 0; i < lines.length; i++) {
          const low = normalizeCommaNumsJs(lines[i]).toLowerCase();
          if (!cleanToks.length) {
            if (isHeadingOrQ(lines[i])) {
              blocks.push(lines.slice(i, Math.min(lines.length, i + 5)).join("\n"));
              if (blocks.length >= 4) break;
            }
            continue;
          }
          const hitCnt = cleanToks.filter(t => low.includes(t)).length;
          if (!hitCnt) continue;
          let start = i;
          while (start > Math.max(0, i - 6) && lines[start].trim() !== "" && !isHeadingOrQ(lines[start])) start--;
          if (start > 0 && !isHeadingOrQ(lines[start])) start = Math.max(0, i - 2);
          let end = i + 1;
          while (end < Math.min(lines.length, i + 7)) {
            const s = lines[end].trim();
            if (s === "---" || (end > i + 1 && isHeadingOrQ(lines[end]))) break;
            end++;
          }
          if (seenRanges.some(([a, b]) => !(end <= a || start >= b))) continue;
          seenRanges.push([start, end]);
          const snippet = lines.slice(start, end).join("\n").trim();
          if (snippet) blocks.push({ hitCnt, snippet });
          if (blocks.length >= 12) break;
        }
        if (cleanToks.length && blocks.length && typeof blocks[0] === "object") {
          blocks.sort((a, b) => b.hitCnt - a.hitCnt);
          return blocks.slice(0, 5).map(b => b.snippet);
        }
        return (typeof blocks[0] === "string") ? blocks : [];
      }

      // Top Direct Question Matches panel (aggregates highest-scoring exact Q&As across top units)
      if (qTokObj.origTokens.length) {
        const topDirectQs = [];
        const seenDirect = new Set();
        candidates.slice(0, 12).forEach(({ it, matchedQs }) => {
          (matchedQs || []).slice(0, 4).forEach(mq => {
            if (seenDirect.has(mq.q)) return;
            seenDirect.add(mq.q);
            topDirectQs.push({ mq, it });
          });
        });
        topDirectQs.sort((a, b) => b.mq.sc - a.mq.sc || b.mq.matched - a.mq.matched);
        if (topDirectQs.length) {
          const qPanel = document.createElement("div");
          qPanel.className = "card";
          qPanel.style.borderColor = "#10b981";
          qPanel.innerHTML = `<div class="title">🎯 Exact Question Matches (${Math.min(8, topDirectQs.length)})</div><div class="q-hit-box"></div>`;
          const qBox = qPanel.querySelector(".q-hit-box");
          topDirectQs.slice(0, 8).forEach(({ mq, it }) => {
            const row = document.createElement("div");
            row.className = "q-hit-item";
            row.innerHTML = `<div><div>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</div><div class="meta" style="margin-top:2px;">${esc(it.title)}</div></div><div class="btns"><button type="button" class="q-copy-btn">Copy Q</button><button type="button" class="q-copy-btn copy-btn">Copy URL</button></div>`;
            const [cqBtn, cuBtn] = row.querySelectorAll("button");
            cqBtn.onclick = () => copyText(mq.q, cqBtn);
            cuBtn.onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE + "\nQuestion: " + mq.q, cuBtn);
            qBox.appendChild(row);
          });
          root.appendChild(qPanel);
        }
      }

      candidates.slice(0, 30).forEach(({ it, chamfer, hits, matchedQs, vecReason }, candIdx) => {
        const isSel = selectedExtraUrls.has(it.url);
        const card = document.createElement("div");
        card.className = "card" + (isSel ? " selected" : "");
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
            <div style="min-width:0;flex:1;">
              <div class="title">${esc(it.title)}</div>
              <div class="meta">${badges} ${esc(it.date)}${trStr}${kbStr}</div>
              <div class="meta">${esc(previewLine)}</div>
            </div>
            <div class="btns">
              <button type="button" class="copy-btn">Copy</button>
              <button type="button" class="idx-btn copy-btn">+Related</button>
              <button type="button">🔎 Context</button>
              <button type="button" class="sel-btn ${isSel ? "on" : ""}">${isSel ? "✓ Added" : "+"}</button>
            </div>
          </div>`;

        if (matchedQs && matchedQs.length) {
          const qBox = document.createElement("div");
          qBox.className = "q-hit-box";
          matchedQs.slice(0, 3).forEach(mq => {
            const qi = document.createElement("div");
            qi.className = "q-hit-item";
            qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><button type="button" class="q-copy-btn">Copy Q</button>`;
            qi.querySelector("button").onclick = (ev) => copyText(mq.q, ev.target);
            qBox.appendChild(qi);
          });
          if (matchedQs.length > 3) {
            const det = document.createElement("details");
            det.innerHTML = `<summary>Show +${matchedQs.length - 3} more matched question(s)</summary>`;
            matchedQs.slice(3).forEach(mq => {
              const qi = document.createElement("div");
              qi.className = "q-hit-item";
              qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><button type="button" class="q-copy-btn">Copy Q</button>`;
              qi.querySelector("button").onclick = (ev) => copyText(mq.q, ev.target);
              det.appendChild(qi);
            });
            qBox.appendChild(det);
          }
          card.appendChild(qBox);
        }

        const ctxBox = document.createElement("div");
        ctxBox.className = "ctx-box hidden";
        card.appendChild(ctxBox);

        async function showLiveContext(autoTrigger = false) {
          if (!autoTrigger && !ctxBox.classList.contains("hidden")) {
            ctxBox.classList.add("hidden");
            return;
          }
          ctxBox.classList.remove("hidden");
          ctxBox.textContent = "Loading exact passage...";
          const md = await loadPackText(it.url);
          if (mySeq !== searchSeq) return;
          if (!md) {
            if (autoTrigger) ctxBox.classList.add("hidden");
            else ctxBox.textContent = "Unable to load pack text (open via HTTP/GitHub Pages or copy URL above).";
            return;
          }
          const excerpts = extractPackExcerpts(md, qTokObj.origTokens);
          if (!excerpts.length) {
            if (autoTrigger) ctxBox.classList.add("hidden");
            else ctxBox.textContent = md.slice(0, 1400);
            return;
          }
          ctxBox.innerHTML = excerpts.map(ex => `<div style="margin-bottom:8px;padding-bottom:6px;border-bottom:1px dashed #1e293b;">${highlightTermsHtml(ex, qTokObj.origTokens)}</div>`).join("");
        }

        const btns = card.querySelectorAll(".btns button");
        btns[0].onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const urls = Array.from(new Set([it.url, ...(it.related || []).map(r => r.url)])).slice(0, MAX_URLS);
          copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        btns[2].onclick = () => showLiveContext(false);
        btns[3].onclick = () => {
          if (selectedExtraUrls.has(it.url)) selectedExtraUrls.delete(it.url);
          else selectedExtraUrls.add(it.url);
          runHybridSearch(false);
          updateMixBar();
        };
        if (candIdx < 2 && (!matchedQs || !matchedQs.length) && (tokens.length > 0 || queryVecs)) {
          showLiveContext(true);
        }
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
          const cUrls = (c.urls && c.urls.length) ? c.urls : [c.url];
          const all = Array.from(new Set([...cUrls, ...(c.source_pack_urls || [])])).slice(0, MAX_URLS);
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

      const hcCounts = j.high_conf_counts || {};
      const wt = document.getElementById("weakTopicsBox");
      wt.innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => {
            const hc = hcCounts[k] || 0;
            return `<span class="badge">${esc(k)} (${v}x${hc ? ` · ⚡ ${hc} High-Conf` : ""})</span>`;
          }).join(" ")
        : `<div class="meta">No [TRACK | ...] or implicit cognitive traps logged yet.</div>`;

      const confRank = c => {
        const l = String(c || "").toLowerCase();
        return l.startsWith("hi") ? 2 : (l.startsWith("med") || l.startsWith("mid") ? 1 : 0);
      };
      const sortedMistakes = [...j.mistakes].sort((a, b) =>
        (confRank(b.conf) - confRank(a.conf)) || String(b.date || "").localeCompare(String(a.date || ""))
      );
      const mt = document.getElementById("mistakesTable");
      mt.innerHTML = "<tr><th>Date</th><th>Subject / Topic</th><th>Conf</th><th>Error</th><th>Drill</th></tr>" +
        (sortedMistakes.length ? sortedMistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> · ${esc(m.topic)}</td><td>${m.conf ? `<span class="badge">${m.conf === "High" ? "⚡ High" : esc(m.conf)}</span>` : "—"}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") : "<tr><td colspan='5' class='meta'>Pending first tracked mistake.</td></tr>");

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

    function refreshLiveCoachVisibility() {
      const enabled = document.getElementById("liveCoachToggle").checked;
      safeSet(LIVE_TOGGLE_STORE, enabled ? "1" : "0");
      document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);

      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      const hasKey = key.length >= 10;
      const mode = document.getElementById("coachModeSelect").value;
      safeSet(COACH_MODE_STORE, mode);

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
      document.getElementById("decisionScoreBtn").classList.toggle("hidden", !(lastAudioBlob && isRapid && !blitzActive));
      document.getElementById("blitzAuditBtn").classList.toggle("hidden", !(enabled && hasKey && blitzNotes.length > 0 && isRapid && !blitzActive));
      document.getElementById("decisionBlitzBtn").classList.toggle("hidden", !(blitzNotes.length > 0 && isRapid && !blitzActive));

      document.getElementById("lite4gStartBtn").classList.toggle("hidden", !(isLite4g && hasKey && !lite4gActive));
      document.getElementById("lite4gTurnBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      document.getElementById("lite4gStopBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      if (!isLite4g) document.getElementById("lite4gFallbackRow").classList.add("hidden");

      const neuralReady = (mode === "gemini4-live" && hasKey) || (mode === "phonic-11" && hasPhonic);
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(isNeural && neuralReady && !liveWs));
      document.getElementById("livePttBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
      document.getElementById("liveDisconnectBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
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
        const src = tr.b2_url || tr.pages_path || tr.raw_url || tr.rel_path;
        const txLines = (tr.transcript || []).map(l => `<div>${esc(l)}</div>`).join("");
        card.innerHTML = `
          <div class="title">${esc(tr.title || tr.label)}</div>
          <div class="meta"><span class="badge">${esc(tr.date)}</span>${esc(tr.label)} • ${esc(tr.tts_model || "gemini-tts")} • ${esc(tr.size_kb)} KB</div>
          <audio controls preload="none" src="${esc(src)}"></audio>
          ${txLines ? `<details><summary>Show Dialogue Transcript (${(tr.transcript || []).length} turns)</summary><div class="meta" style="margin-top:6px;">${txLines}</div></details>` : ""}`;
        root.appendChild(card);
      });
    }

    function pickSupportedAudioMime() {
      if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
      const cands = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
      return cands.find(m => MediaRecorder.isTypeSupported(m)) || "";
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
      liveToggle.onchange = refreshLiveCoachVisibility;

      const modeSel = document.getElementById("coachModeSelect");
      const savedMode = safeGet(COACH_MODE_STORE, "rapid-deck");
      if ([...modeSel.options].some(o => o.value === savedMode)) modeSel.value = savedMode;
      modeSel.onchange = () => { closeLiveSession(); stopLite4gSession(); refreshLiveCoachVisibility(); };

      const rateSel = document.getElementById("g4SampleRateSelect");
      rateSel.value = safeGet(G4_RATE_STORE, "16000");
      rateSel.onchange = () => safeSet(G4_RATE_STORE, rateSel.value);

      const keyInput = document.getElementById("browserApiKey");
      const savedKey = safeGet(BROWSER_KEY_STORE, "");
      if (savedKey) keyInput.value = savedKey;

      const saveKeyAction = (explicitBtn) => {
        const k = keyInput.value.replace(/\s+/g, "").trim();
        if (!k) {
          const st = document.getElementById("keyStatusMsg");
          st.className = "meta warn-txt";
          st.textContent = "⚠️ Input is empty. Paste your AIza... Gemini key first.";
          return;
        }
        keyInput.value = k;
        safeSet(BROWSER_KEY_STORE, k);
        flashBtn(explicitBtn, "Saved ✓");
        refreshLiveCoachVisibility();
      };

      document.getElementById("saveBrowserKeyBtn").onclick = () => saveKeyAction(document.getElementById("saveBrowserKeyBtn"));
      keyInput.addEventListener("input", () => {
        const v = keyInput.value.replace(/\s+/g, "").trim();
        if (v.length >= 25 && v.startsWith("AIza")) {
          safeSet(BROWSER_KEY_STORE, v);
          refreshLiveCoachVisibility();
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
        blitzActive = false; blitzCount = 0; blitzNotes = [];
        startSpeakingDrill();
      };
      document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
      document.getElementById("stopBlitzBtn").onclick = () => { blitzActive = false; stopSpeakingDrill(); };
      document.getElementById("aiAnalyzeBtn").onclick = analyzeSingleClip;
      document.getElementById("decisionScoreBtn").onclick = scoreSingleWithDecision1;
      document.getElementById("blitzRunBtn").onclick = startSixQuestionBlitz;
      document.getElementById("blitzAuditBtn").onclick = auditBlitzSession;
      document.getElementById("decisionBlitzBtn").onclick = scoreBlitzWithDecision1;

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

    async function startSpeakingDrill() {
      const timerLine = document.getElementById("drillTimerLine");
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };

      startBtn.disabled = true;
      timerLine.textContent = blitzActive ? `Blitz Q${blitzCount + 1}/6 — Listen & speak immediately...` : "Asking question aloud (0 ms)...";
      await new Promise(resolve => speakLocal(sc.prompt, resolve));

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recChunks = [];
        const pickedMime = pickSupportedAudioMime();
        mediaRec = pickedMime ? new MediaRecorder(stream, { mimeType: pickedMime }) : new MediaRecorder(stream);
        lastAudioMime = mediaRec.mimeType || pickedMime || "audio/webm";
        mediaRec.ondataavailable = e => { if (e.data.size > 0) recChunks.push(e.data); };
        mediaRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          if (meterRaf) cancelAnimationFrame(meterRaf);
          try { if (audioCtx) audioCtx.close(); } catch (e) {}
          document.getElementById("micMeter").style.width = "0%";
          lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
          lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
          const pb = document.getElementById("userPlayback");
          pb.src = URL.createObjectURL(lastAudioBlob);
          pb.classList.remove("hidden");

          const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s onset` : "no onset";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}).`;
          startBtn.disabled = false;
          stopBtn.classList.add("hidden");

          if (blitzNotes.length < 6 && (blitzActive || blitzCount > 0)) {
            blitzNotes.push({ prompt: sc.prompt, title: sc.title, delay: lastStartDelaySec, duration: lastDurationSec, blob: lastAudioBlob, mime: lastAudioMime });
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

        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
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
          timerLine.textContent = (blitzActive ? `Q${blitzCount + 1}/6 • ` : "") +
            `Speak ${elapsed}s` + (lastStartDelaySec !== null ? ` • Onset: ${lastStartDelaySec}s` : " • Listening...");
          meterRaf = requestAnimationFrame(tick);
        };
        tick();
      } catch (err) {
        timerLine.textContent = "Microphone error: " + err.message;
        startBtn.disabled = false; blitzActive = false;
        refreshLiveCoachVisibility();
      }
    }

    function stopSpeakingDrill() {
      if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
    }

    async function blobToBase64(blob) {
      const ab = await blob.arrayBuffer();
      const bytes = new Uint8Array(ab);
      const chunks = [];
      for (let i = 0; i < bytes.length; i += 8192) {
        chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
      }
      return btoa(chunks.join(""));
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
      box.classList.remove("hidden", "rubric-mode");
      box.textContent = "Auditing answer clarity & 5s initiation (gemini-4-hydrogen HIGH)...";
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % list.length];
      const b64 = await blobToBase64(lastAudioBlob);
      const prompt = `Evaluate this SBI PO candidate's spoken answer for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure (O-B-Q/P-R-E-P), (3) One sharper 2-sentence model opener.`;

      for (const [m, lvl] of [["gemini-4-hydrogen", "HIGH"], ["gemini-3.6-flash", "HIGH"], ["gemini-3.8-flash", "HIGH"]]) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: lastAudioMime.split(";")[0], data: b64 } }] }],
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

    function renderDecisionRubricCard(box, payload) {
      box.classList.remove("hidden");
      box.classList.add("rubric-mode");
      const dims = Object.values(payload.dimensions || {});
      const dimRows = dims.map(d => {
        const pct = Math.max(0, Math.min(100, Math.round(((d.score5 - 1) / 4) * 100)));
        const confPct = Math.round((d.confidence || 0) * 100);
        return `
          <div class="rubric-row">
            <div class="rubric-row-top">
              <span>${esc(d.label)}</span>
              <span>${esc(d.score5.toFixed(2))}/5 · Conf ${confPct}%</span>
            </div>
            <div class="rubric-bar-track"><div class="rubric-bar-fill" style="width:${pct}%"></div></div>
            ${d.topLevelLabel ? `<div class="meta">${esc(d.topLevelLabel)}</div>` : ""}
          </div>`;
      }).join("");
      const chks = Object.values(payload.checks || {});
      const flagHtml = chks.map(c => {
        const isGood = c.key === "direct_answer_first" ? c.detected : !c.detected;
        const pPct = Math.round((c.probability || 0) * 100);
        return `<span class="badge ${isGood ? "hit" : ""}">${esc(c.label)}: ${c.detected ? "Yes" : "No"} (${pPct}%)</span>`;
      }).join("");
      box.innerHTML = `
        <div class="rubric-head">
          <div>
            <div class="title">Calibrated Rubric Evaluation (${esc(payload.model || "gemini-decision-1")})</div>
            <div class="meta">${esc(payload.title || "Practice Drill")} · Onset: ${payload.onsetDelaySec ?? "-"}s · Dur: ${payload.durationSec ?? "-"}s</div>
          </div>
          <div class="rubric-score-pill">${esc(Number(payload.overallScore5 || 0).toFixed(2))}/5.0</div>
        </div>
        <div class="rubric-grid">${dimRows}</div>
        <div class="rubric-flags">${flagHtml}</div>
        <div class="btns">
          <button type="button" class="good-btn" id="applyCalibratedScoreBtn">✅ Log Calibrated Score (${esc(payload.recommendedLogScore)}/5)</button>
        </div>`;
      const applyBtn = document.getElementById("applyCalibratedScoreBtn");
      if (applyBtn) {
        applyBtn.onclick = () => {
          window.logPracticeScore(payload.recommendedLogScore);
          flashBtn(applyBtn, "Logged ✓");
        };
      }
    }

    async function scoreSingleWithDecision1() {
      if (!lastAudioBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      const btn = document.getElementById("decisionScoreBtn");
      box.classList.remove("hidden", "rubric-mode");
      box.textContent = "Scoring audio against calibrated rubric (gemini-decision-1)...";
      btn.disabled = true;
      try {
        const list = DATA.interview_scenarios || [];
        const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };
        const audioB64 = await blobToBase64(lastAudioBlob);
        const resp = await fetch("/api/decisions/score-audio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: sc.title,
            prompt: sc.prompt,
            mimeType: lastAudioMime,
            audioB64,
            onsetDelaySec: lastStartDelaySec,
            durationSec: lastDurationSec,
            initiationFocus: document.getElementById("initiationToggle").checked
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          box.innerHTML = `<div class="rubric-err">${esc(data.error || `Server returned HTTP ${resp.status}. Decision-1 requires the Node server with GEMINI_API_KEY configured.`)}</div>`;
          box.classList.add("rubric-mode");
          return;
        }
        renderDecisionRubricCard(box, data);
      } catch (e) {
        box.textContent = `Rubric scoring failed: ${e.message || "Network error"}`;
      } finally {
        btn.disabled = false;
      }
    }

    async function scoreBlitzWithDecision1() {
      if (!blitzNotes.length) return;
      const box = document.getElementById("aiFeedbackBox");
      const btn = document.getElementById("decisionBlitzBtn");
      box.classList.remove("hidden", "rubric-mode");
      box.textContent = `Scoring ${blitzNotes.length} Blitz clip(s) on calibrated rubric (gemini-decision-1)...`;
      btn.disabled = true;
      try {
        const clips = [];
        for (const n of blitzNotes) {
          clips.push({
            title: n.title,
            prompt: n.prompt,
            mimeType: n.mime || lastAudioMime,
            audioB64: await blobToBase64(n.blob),
            onsetDelaySec: n.delay,
            durationSec: n.duration
          });
        }
        const resp = await fetch("/api/decisions/score-blitz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clips,
            initiationFocus: document.getElementById("initiationToggle").checked
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          box.innerHTML = `<div class="rubric-err">${esc(data.error || `Server returned HTTP ${resp.status}.`)}</div>`;
          box.classList.add("rubric-mode");
          return;
        }
        box.classList.remove("hidden");
        box.classList.add("rubric-mode");
        const rows = (data.clips || []).map(c => `
          <div class="rubric-row">
            <div class="rubric-row-top">
              <span>Q${esc(c.index)}: ${esc(c.title)}</span>
              <span>${esc(Number(c.overallScore5 || 0).toFixed(2))}/5</span>
            </div>
            <div class="meta">Onset: ${c.onsetDelaySec ?? "-"}s · Initiation: ${esc(c.dimensions?.initiation_clarity?.score5?.toFixed?.(1) ?? "-")}/5 · Structure: ${esc(c.dimensions?.structure_obq_prep?.score5?.toFixed?.(1) ?? "-")}/5 · Sharpness: ${esc(c.dimensions?.domain_sharpness?.score5?.toFixed?.(1) ?? "-")}/5</div>
          </div>`).join("");
        box.innerHTML = `
          <div class="rubric-head">
            <div>
              <div class="title">Blitz Calibrated Audit (${esc(data.clipCount)} clips · ${esc(data.model || "gemini-decision-1")})</div>
              <div class="meta">Probability-weighted average across all recorded clips</div>
            </div>
            <div class="rubric-score-pill">${esc(Number(data.averageScore5 || 0).toFixed(2))}/5.0</div>
          </div>
          <div class="rubric-grid">${rows}</div>
          <div class="btns">
            <button type="button" class="good-btn" id="applyBlitzScoreBtn">✅ Log Blitz Calibrated Score (${esc(data.recommendedLogScore)}/5)</button>
          </div>`;
        const applyBtn = document.getElementById("applyBlitzScoreBtn");
        if (applyBtn) {
          applyBtn.onclick = () => {
            window.logPracticeScore(data.recommendedLogScore);
            flashBtn(applyBtn, "Logged ✓");
          };
        }
      } catch (e) {
        box.textContent = `Blitz rubric scoring failed: ${e.message || "Network error"}`;
      } finally {
        btn.disabled = false;
      }
    }

    async function auditBlitzSession() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key || !blitzNotes.length) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden", "rubric-mode");
      box.textContent = `Uploading ${blitzNotes.length} compressed clips (~${Math.round(blitzNotes.reduce((a, b) => a + b.blob.size, 0)/1024)} KB) for SBI PO Panel Audit (gemini-4-hydrogen HIGH)...`;
      const parts = [{
        text: "You are an SBI PO Interview Panelist auditing a Rapid-Fire Blitz. For each numbered question + audio clip, score Fluency/Onset, Banking/Logical sharpness, and give 1 sharper 2-sentence model reply:\n" +
          blitzNotes.map((n, i) => `Q${i+1}: ${n.prompt} (Onset: ${n.delay ?? "-"}s, Dur: ${n.duration}s)`).join("\n")
      }];
      for (const n of blitzNotes) {
        parts.push({ inlineData: { mimeType: (n.mime || lastAudioMime).split(";")[0], data: await blobToBase64(n.blob) } });
      }
      for (const [m, lvl] of [["gemini-4-hydrogen", "HIGH"], ["gemini-3.8-flash", "HIGH"], ["gemini-3.6-flash", "HIGH"]]) {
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
      try { if (speechRec) speechRec.stop(); } catch (e) {}
      try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch (e) {}
      try { window.speechSynthesis.cancel(); } catch (e) {}
      refreshLiveCoachVisibility();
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
          if (fellBack) return;
          fellBack = true;
          btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
          document.getElementById("drillTimerLine").textContent = `STT unavailable (${ev.error}) — recording 16kbps Opus...`;
          recordCompressedOpusForLite4g();
        };
        speechRec.onend = () => {
          if (fellBack) return;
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
        const picked = pickSupportedAudioMime();
        lite4gTurnRec = picked
          ? new MediaRecorder(stream, { mimeType: picked, audioBitsPerSecond: 16000 })
          : new MediaRecorder(stream);
        const mime = lite4gTurnRec.mimeType || picked || "audio/webm";
        lite4gTurnRec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        lite4gTurnRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          btn.dataset.listening = "0"; btn.textContent = "🎙️ Speak Reply (4G Lite)";
          sendLite4gToGemini(null, { blob: new Blob(chunks, { type: mime }), mime: mime.split(";")[0] });
        };
        lite4gTurnRec.start();
        btn.dataset.listening = "1"; btn.textContent = "⏹ Send Audio (16kbps)";
        document.getElementById("drillTimerLine").textContent = "Recording 16kbps Opus... tap Send when done.";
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

      if (userText) {
        box.textContent += `\nYou: ${userText}\nPanelist: `;
        lite4gHistory.push({ role: "user", parts: [{ text: userText }] });
      } else if (audioObj) {
        box.textContent += `\nYou: [Voice ${(audioObj.blob.size/1024).toFixed(1)}KB]\nPanelist: `;
        const b64 = await blobToBase64(audioObj.blob);
        lite4gHistory.push({ role: "user", parts: [{ text: "Candidate spoken answer:" }, { inlineData: { mimeType: audioObj.mime, data: b64 } }] });
      }
      lite4gHistory = lite4gHistory.slice(-6);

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
                contents: lite4gHistory,
                generationConfig: { thinkingConfig: { thinkingLevel: lvl } }
              })
            }
          );
          if (!resp.ok) continue;
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = "", fullReply = "", firstSpoken = false, sentenceBuf = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            for (const rawLn of lines) {
              const ln = rawLn.replace(/\r$/, "");
              if (!ln.startsWith("data:")) continue;
              const jStr = ln.slice(5).trim();
              if (!jStr || jStr === "[DONE]") continue;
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
                    } else { speakLocal(matchSent[1], null, false); }
                    sentenceBuf = matchSent[2];
                  }
                }
              } catch (e) {}
            }
          }
          if (sentenceBuf.trim()) speakLocal(sentenceBuf.trim(), null, !firstSpoken);
          if (fullReply.trim()) {
            lite4gHistory.push({ role: "model", parts: [{ text: fullReply.trim() }] });
            box.textContent += "\n";
            return;
          }
        } catch (e) {}
      }
      if (lite4gHistory.length && lite4gHistory[lite4gHistory.length - 1].role === "user") {
        lite4gHistory.pop();
      }
      box.textContent += "(4G Lite request failed — check API key or network)\n";
    }

    function ensurePlayCtx(sampleRate) {
      if (!playCtx || playCtx.state === "closed") {
        playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate });
        nextPlayTime = 0;
      }
      if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
      return playCtx;
    }

    function playPcmChunkStream(b64, sampleRate) {
      try {
        const ctx = ensurePlayCtx(sampleRate);
        const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const view = new DataView(raw.buffer);
        const samples = Math.floor(raw.byteLength / 2);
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

    async function startNeuralLiveSession() {
      const mode = document.getElementById("coachModeSelect").value;
      const box = document.getElementById("aiFeedbackBox");
      const status = document.getElementById("drillTimerLine");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      const initMode = document.getElementById("initiationToggle").checked;
      const g4Rate = Number(document.getElementById("g4SampleRateSelect").value || 16000);

      box.classList.remove("hidden");
      liveEngine = mode; livePttMuted = true;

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
            } catch (micErr) {
              box.textContent = "Microphone error: " + micErr.message;
              closeLiveSession();
            }
          };
          liveWs.onmessage = async ev => {
            const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
            if (msg.type === "audio_chunk" && msg.audio) { playPcmChunkStream(msg.audio, 8000); if (msg.text) box.textContent += msg.text; }
            else if (msg.type === "user_finished_speaking") status.textContent = "Phonic 1.1 responding...";
            else if (msg.type === "assistant_finished_speaking") { box.textContent += "\n"; status.textContent = "Your turn — tap Push-to-Talk."; }
            else if (msg.type === "interrupted") clearPlayQueue();
            else if (msg.type === "error") box.textContent += `\nPhonic error: ${JSON.stringify(msg)}`;
          };
        } else {
          const key = safeGet(BROWSER_KEY_STORE, "").trim();
          if (!key) return;
          box.textContent = `Connecting to gemini-4-live (v1beta, ${g4Rate}Hz, thinking=${initMode ? "MINIMAL" : "HIGH"})...`;
          liveWs = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`);
          liveWs.onopen = async () => {
            try {
              liveWs.send(JSON.stringify({
                setup: {
                  model: "models/gemini-4-live",
                  generationConfig: { responseModalities: ["AUDIO"], thinkingConfig: { thinkingLevel: initMode ? "MINIMAL" : "HIGH" } },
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
            } catch (micErr) {
              box.textContent = "Microphone error: " + micErr.message;
              closeLiveSession();
            }
          };
          liveWs.onmessage = async ev => {
            const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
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
          };
        }
        liveWs.onerror = () => { box.textContent += "\nWebSocket error (check network/key/token)."; };
        liveWs.onclose = () => closeLiveSession();
      } catch (err) { box.textContent = "Connection error: " + err.message; closeLiveSession(); }
    }

    async function initMicStreamer(targetSampleRate) {
      liveMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveStreamCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: targetSampleRate });
      const actualRate = liveStreamCtx.sampleRate || targetSampleRate;
      liveStreamSrc = liveStreamCtx.createMediaStreamSource(liveMicStream);
      liveStreamProc = liveStreamCtx.createScriptProcessor(4096, 1, 1);
      liveStreamSrc.connect(liveStreamProc); liveStreamProc.connect(liveStreamCtx.destination);
      liveStreamProc.onaudioprocess = e => {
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
        const chunks = [];
        for (let i = 0; i < u8.length; i += 4096) {
          chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 4096)));
        }
        const b64 = btoa(chunks.join(""));
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "audio_chunk", audio: b64 }));
        else liveWs.send(JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } } }));
      };
    }

    function toggleLivePushToTalk() {
      const btn = document.getElementById("livePttBtn"), status = document.getElementById("drillTimerLine");
      if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;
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
      livePttMuted = true; clearPlayQueue();
      try { if (liveStreamProc) liveStreamProc.disconnect(); } catch (e) {}
      try { if (liveStreamSrc) liveStreamSrc.disconnect(); } catch (e) {}
      try { if (liveMicStream) liveMicStream.getTracks().forEach(t => t.stop()); } catch (e) {}
      try { if (liveStreamCtx) liveStreamCtx.close(); } catch (e) {}
      liveStreamProc = liveStreamSrc = liveMicStream = liveStreamCtx = null;
      if (liveWs) { try { liveWs.close(); } catch (e) {} liveWs = null; }
      document.getElementById("micMeter").style.width = "0%";
      refreshLiveCoachVisibility();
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
        if (p.urls.length > MAX_URLS && p.index_urls && p.index_urls.length) urls.push(...p.index_urls);
        else urls.push(...p.urls);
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

    function clearMix() { selectedPacks.clear(); selectedExtraUrls.clear(); renderList(); if (catalogObj) runHybridSearch(false); updateMixBar(); }
    function copyMix() {
      const urls = getSelectedUrls();
      if (urls.length) copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, document.getElementById("copyMixBtn"));
    }

    let searchDebounce = null;
    document.getElementById("searchBox").addEventListener("input", e => { activeQuery = e.target.value; renderList(); });
    document.getElementById("semanticSearchBox").addEventListener("input", e => { activeSemQuery = e.target.value; renderSemantic(); });
    document.getElementById("docSearchBox").addEventListener("input", e => {
      activeDocQuery = e.target.value;
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => runHybridSearch(false), 120);
    });
    document.getElementById("docSearchBox").addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); runHybridSearch(true); }
    });
    document.getElementById("deepSearchBtn").onclick = () => runHybridSearch(true);
    document.getElementById("photoSearchBtn").onclick = () => document.getElementById("photoSearchInput").click();
    document.getElementById("photoSearchInput").onchange = async ev => {
      const f = ev.target.files?.[0];
      if (!f) return;
      const photoObj = await resizeImageToBase64(f, 1024);
      runHybridSearch(true, photoObj);
      ev.target.value = "";
    };

    renderQuick();
    renderExamTabs();
    renderTabs();
    renderList();
    renderSemantic();
    renderJourney();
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
    tpl_path = Path("web/template.html")
    tpl = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""
    payload_core = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "b2_base_url": B2_BASE_URL,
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
    hasher = hashlib.sha256()
    hasher.update(json.dumps(payload_core, ensure_ascii=False, sort_keys=True).encode("utf-8"))
    for asset_p in (tpl_path, Path("web/app.js"), Path("web/styles.css")):
        if asset_p.exists():
            hasher.update(asset_p.read_bytes())
    payload = {**payload_core, "build_id": hasher.hexdigest()[:12]}
    safe_json = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    if tpl:
        index_html = (
            tpl.replace("__SITE_ROOT__", "./")
            .replace("__ASSET_BASE__", "./")
            .replace("__DATA_JSON__", safe_json)
        )
        Path("index.html").write_text(index_html, encoding="utf-8")
    else:
        html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)
        Path("index.html").write_text(html_out, encoding="utf-8")
    (OUT_DIR / "packs.html").unlink(missing_ok=True)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for d in (COLD_DIR, TOPICS_DIR, PACKS_DIR, SEMANTIC_DIR, SIDX_DIR, IDX_DIR, VECS_DIR):
        shutil.rmtree(d, ignore_errors=True)
        if d is not COLD_DIR:
            d.mkdir(parents=True, exist_ok=True)
    for item in OUT_DIR.iterdir():
        if item.is_file():
            item.unlink(missing_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    chats_journal = load_all_journal_chats()
    graph = load_json_safe(GRAPH_PATH, {"docs": {}, "clusters": [], "neighbors": {}, "duplicates": []})
    audio_manifest = load_json_safe(
        AUDIO_MANIFEST_PATH if AUDIO_MANIFEST_PATH.exists() else AUDIO_MANIFEST_TRACKER,
        {"tracks": []},
    )
    packs_cfg = load_json_safe(PACKS_CONFIG, {})
    recent_dates = get_git_recent_dates(RECENT_DAYS)
    git_created = get_git_created_timestamps()
    vecs_256, unit_meta = load_sharded_mrl256_vectors()
    vecs_256, corpus_mean_vec = apply_corpus_mean_centering(vecs_256)

    hot_core_items: list[dict] = []
    recent_docs: list[dict] = []
    distilled_by_source: dict[str, dict] = {}
    distilled_doc_to_source: dict[str, str] = {}
    distilled_by_topic: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    topic_labels: dict[tuple[str, str, str], str] = {}
    raw_sources_by_topic: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    topic_mastery_map: dict[tuple[str, str, str], str] = {}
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
        subject_seen[subj_slug] = subj_label

    # 1. Distilled knowledge cards (<=4.5KB L2 Digests + KB Examiner Patterns)
    if Path("distilled").exists():
        for path in sorted(Path("distilled").rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or path.name.startswith("."):
                continue
            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue

            source_m = re.search(r"<!--\s*source-(?:path|segment):\s*(.+?)\s*(?:\||-->)", raw_text)
            src_rel = source_m.group(1).strip() if source_m else ""
            if src_rel:
                distilled_doc_to_source[path.as_posix()] = src_rel

            subj_meta_m = re.search(r"\|\s*subject:\s*([a-z0-9_-]+)", raw_text[:400], re.IGNORECASE)
            ch_m = re.search(r"\|\s*chapter:\s*(\d+)", raw_text)
            ch_num_meta = int(ch_m.group(1)) if ch_m else 0
            is_kb_pat = "pattern-analysis" in raw_text[:400]
            is_archive_part = " - Part " in path.stem and "<!-- source-segment:" in raw_text[:400]

            clean_body = strip_distiller_comments(raw_text)
            info = extract_doc_info(path, clean_body, fallback_title=path.stem)
            rel_parts = path.relative_to("distilled").parts

            if len(rel_parts) >= 2 and rel_parts[0] == "kb":
                if subj_meta_m:
                    exam = DEFAULT_EXAM
                    subj_slug, subj_label = normalize_subject(subj_meta_m.group(1), "general-awareness")
                elif src_rel:
                    exam, subj_slug, subj_label, _, _ = infer_exam_subject_topic(
                        Path(src_rel), info["title"], "kb" if src_rel.startswith("kb/") else "chats"
                    )
                    if subj_slug in EXCLUDED_HOT_SUBJECTS:
                        subj_slug, subj_label = "general-awareness", "General Awareness"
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
                    "questions": extract_all_user_questions_from_chunk(clean_body),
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
                if subj_slug in EXCLUDED_HOT_SUBJECTS and src_rel and Path(src_rel).exists():
                    src_txt_peek = Path(src_rel).read_text(encoding="utf-8", errors="ignore")
                    if utf8_len(src_txt_peek) > MAX_PART_BYTES and extract_toc_chapters(src_txt_peek):
                        subj_slug, subj_label = "general-awareness", "General Awareness"
                t_slug = short_slug(t_slug, 36)

            exams_seen.add(exam)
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
                "questions": extract_all_user_questions_from_chunk(clean_body),
                "prompts": info["prompts"],
                "sections": info["sections"],
                "bold_terms": info["bold_terms"],
                "preview": info["preview"],
                "body_bytes": utf8_len(clean_body),
                "is_l2_digest": not is_archive_part,
            }
            if src_rel and not is_archive_part:
                distilled_by_source[src_rel] = item
                distilled_by_topic[(exam, subj_slug, t_slug)].append(item)
                topic_labels[(exam, subj_slug, t_slug)] = t_label

            if not is_archive_part:
                add_to_pack(
                    "distilled-all", item, "distilled", "All Distilled Digests (All Subjects)",
                    "distilled", "Distilled", "00-distilled-00", exam=exam, source_subject="distilled",
                )
                add_to_pack(
                    f"distilled-{subj_slug}", item, "distilled", f"Distilled — {subj_label}",
                    "distilled", "Distilled", f"00-distilled-01-{subj_slug}", exam=exam, source_subject=subj_slug,
                )

    # 2. Discover root mentor-profile.md and raw core/, chats/, kb/
    mentor_path = Path("mentor-profile.md")
    if mentor_path.exists() and mentor_path.is_file():
        m_raw = mentor_path.read_text(encoding="utf-8", errors="ignore").strip()
        m_raw = re.sub(r"^(?:markdown|md)\s*\n+(?=#|---)", "", m_raw, flags=re.IGNORECASE)
        m_meta, m_body = parse_frontmatter(m_raw)
        m_body = compact_outside_fences(clean_chat_wrapper(m_body))
        if m_body:
            m_info = extract_doc_info(mentor_path, m_body, fallback_title="Mentor Profile")
            m_title = m_info["title"] if "mentor profile" in m_info["title"].lower() else f"Mentor Profile — {m_info['title']}"
            hot_core_items.append({
                "path": mentor_path,
                "body": m_body,
                "part_label": "",
                "part_idx": 1,
                "total_parts": 1,
                "turn_start": 0,
                "turn_end": 0,
                "frac_start": 0.0,
                "frac_end": 1.0,
                "created_ts": git_created.get(mentor_path, mentor_path.stat().st_mtime),
                "exam": DEFAULT_EXAM,
                "source_subject": "core-semantic",
                "topic_slug": "",
                "topic_label": "",
                "title": m_title,
                "updated_date": m_info["updated_date"] or TODAY,
                "questions": extract_all_user_questions_from_chunk(m_body),
                "prompts": m_info["prompts"],
                "sections": m_info["sections"],
                "bold_terms": m_info["bold_terms"],
                "preview": m_info["preview"],
                "is_compendium": False,
                "is_topic_mastery": False,
            })

    for folder in ("core", "chats", "kb"):
        root_dir = Path(folder)
        if not root_dir.exists():
            continue
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or path.name.startswith("."):
                continue
            if path.name.lower() == "readme.md" or path.parent.name.startswith("."):
                continue
            if path.name == DAILY_DECK_PATH.name:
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
                if known_chapters and subj_slug in EXCLUDED_HOT_SUBJECTS:
                    subj_slug, subj_label = "general-awareness", "General Awareness"
                t_slug = short_slug(t_slug, 36)

            exams_seen.add(exam)
            sort_d = info["updated_date"] or recent_dates.get(path) or date.min
            cr_ts = git_created.get(path, path.stat().st_mtime)

            if (
                not is_hot
                and not is_topic_mastery
                and (info["updated_date"] or path in recent_dates)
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

            chunk_budget = max(4_000, MAX_PART_BYTES - 2_000)
            if not is_hot and known_chapters:
                doc_items = []
                ch_chunks = split_compendium_by_chapters(compacted_body, chunk_budget, known_chapters)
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
                rich_chunks = split_plain_large_body_rich(compacted_body, chunk_budget)
                total_parts = len(rich_chunks)
                doc_items = []
                for idx, ch in enumerate(rich_chunks, start=1):
                    c_info = info if total_parts == 1 else extract_doc_info(path, ch["text"], fallback_title=info["title"])
                    doc_items.append({
                        "path": path,
                        "body": ch["text"],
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
                        "updated_date": info["updated_date"] or (TODAY if is_topic_mastery else None),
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
                rank = subject_rank_prefix(subj_slug)
                tkey = f"{exam}/{subj_slug}/{t_slug}"
                pname = short_slug(f"mastery-{exam}-{subj_slug}-{t_slug}", 55)
                topic_mastery_map[(exam, subj_slug, t_slug)] = rel_str
                topic_labels[(exam, subj_slug, t_slug)] = t_label
                for it in doc_items:
                    add_to_pack(
                        pname, it, "topic_rollup", f"{subj_label} -> {t_label} (L1 Cognitive Mastery)",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-000-{t_slug}",
                        exam=exam, topic_slug=t_slug, topic_key=tkey, source_subject=subj_slug,
                    )
                continue

            all_raw_items.extend(doc_items)
            raw_doc_entries.append({
                "path": path,
                "rel_path": rel_str,
                "exam": exam,
                "subj_slug": subj_slug,
                "subj_label": subj_label,
                "t_slug": t_slug,
                "t_label": t_label,
                "title": info["title"],
                "body_bytes": body_bytes,
                "created_ts": cr_ts,
                "known_chapters": known_chapters,
                "doc_items": doc_items,
            })

            if not known_chapters and parts[0] == "chats" and subj_slug not in EXCLUDED_HOT_SUBJECTS:
                raw_sources_by_topic[(exam, subj_slug, t_slug)].append({
                    "rel_path": rel_str,
                    "created_ts": cr_ts,
                    "title": info["title"],
                    "bytes": body_bytes,
                    "parts": len(doc_items),
                })
                topic_labels[(exam, subj_slug, t_slug)] = t_label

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
        path_hash = sha1_short(entry["rel_path"])

        if entry["known_chapters"]:
            book_prefix = f"{short_slug(entry['path'].stem, 11)}-{path_hash}"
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
            is_multi_topic = (exam, subj_slug, t_slug) in study_topic_keys
            if len(doc_items) <= MEGA_SESSION_RAW_PARTS and not is_multi_topic:
                subj_pack = f"{exam}-{subj_slug}" if exam != DEFAULT_EXAM else subj_slug
                for it in doc_items:
                    add_to_pack(
                        subj_pack, it, "subject", f"{subj_label} (Short Chats · Oldest-First)",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-00",
                        exam=exam, topic_slug=t_slug, topic_key=tkey,
                    )
            if len(doc_items) > 1 or is_multi_topic or entry["body_bytes"] > MAX_PART_BYTES:
                sub_pack = f"c-{short_slug(entry['path'].stem, 16)}-{path_hash}"
                for it in doc_items:
                    add_to_pack(
                        sub_pack, it, "subtopic", f"{entry['title']}",
                        subj_slug, subj_label, f"{rank}-{subj_slug}-01-{t_slug}-{sub_pack}",
                        exam=exam, topic_slug=t_slug, topic_key=tkey,
                    )

    l2_digest_pack_names: dict[tuple[str, str, str], str] = {}
    for t_tuple in sorted(study_topic_keys):
        exam, subj_slug, t_slug = t_tuple
        d_items = distilled_by_topic.get(t_tuple, [])
        if not d_items:
            continue
        t_label = topic_labels.get(t_tuple, prettify_label(t_slug))
        _, subj_label = normalize_subject(subj_slug)
        digest_pack = short_slug(f"topic-{exam}-{subj_slug}-{t_slug}-digest", 56)
        l2_digest_pack_names[t_tuple] = digest_pack
        rank = subject_rank_prefix(subj_slug)
        for it in d_items:
            add_to_pack(
                digest_pack, it, "topic_rollup", f"{subj_label} -> {t_label} (L2 All Sessions Digest)",
                subj_slug, subj_label, f"{rank}-{subj_slug}-00a-{t_slug}",
                exam=exam, topic_slug=t_slug, topic_key=f"{exam}/{subj_slug}/{t_slug}", source_subject=subj_slug,
            )

    if isinstance(packs_cfg, dict):
        for raw_name, patterns in packs_cfg.items():
            if not isinstance(patterns, list) or not patterns:
                continue
            pname = f"custom-{short_slug(raw_name, 36)}"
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
    ) = write_static_packs(auto_packs, auto_pack_meta, graph)

    kb_pattern_by_doc_ch: dict[tuple[str, int], str] = {}
    for pat_rel, (src_rel, ch_n) in kb_pattern_meta.items():
        kb_recs = [r["url"] for r in part_records_by_doc.get(pat_rel, []) if r.get("pack_name") == "distilled-kb-patterns"]
        p_urls = kb_recs or doc_to_pack_urls.get(pat_rel, [])
        if p_urls:
            kb_pattern_by_doc_ch[(src_rel, ch_n)] = p_urls[0]

    distilled_pack_urls_by_doc: dict[str, str] = {}
    for src_rel, d_item in distilled_by_source.items():
        d_path_str = d_item["path"].as_posix()
        d_recs = part_records_by_doc.get(d_path_str, [])
        pref = [r["url"] for r in d_recs if r.get("kind") == "topic_rollup"] or [
            r["url"] for r in d_recs if r.get("pack_name", "").startswith("distilled-") and r["pack_name"] != "distilled-all"
        ]
        if pref:
            distilled_pack_urls_by_doc[src_rel] = pref[0]

    # Semantic links stay strictly inside _ai_bundles/packs, semantic bundles, and search indexes (distilled/ stays read-only).
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, part_records_by_doc, chats_journal)

    index_units = build_index_units(
        all_pack_part_records, chats_journal, graph, hot_core_urls, semantic_clusters, distilled_doc_to_source, hot_core_items=hot_core_items
    )

    topic_cards: list[dict] = []
    for t_tuple in sorted(study_topic_keys):
        exam, subj_slug, t_slug = t_tuple
        tkey = f"{exam}/{subj_slug}/{t_slug}"
        t_label = topic_labels.get(t_tuple, prettify_label(t_slug))
        _, subj_label = normalize_subject(subj_slug)
        raw_srcs = sorted(raw_sources_by_topic.get(t_tuple, []), key=lambda x: (x["created_ts"], x["rel_path"]))

        l1_rel = topic_mastery_map.get(t_tuple, "")
        l1_pname = short_slug(f"mastery-{exam}-{subj_slug}-{t_slug}", 55)
        l1_url = (pack_urls.get(l1_pname) or [""])[0]
        l2_pname = l2_digest_pack_names.get(t_tuple, "")
        l2_urls = pack_urls.get(l2_pname, []) if l2_pname else []

        tail_urls: list[str] = []
        if raw_srcs:
            latest_rel = raw_srcs[-1]["rel_path"]
            lat_recs = sorted(part_records_by_doc.get(latest_rel, []), key=lambda r: (r["kind"] != "subtopic", r.get("part_idx", 1)))
            tail_urls = list(dict.fromkeys(r["url"] for r in lat_recs))[-2:]

        sister_urls: list[str] = []
        if l1_rel:
            for nb in (graph.get("neighbors", {}).get(l1_rel) or [])[:2]:
                if nb.get("doc_type") == "topic_mastery" and nb.get("score", 0) >= 0.72:
                    u_nb = resolve_pack_url(nb["doc_id"], "", "", doc_to_pack_urls, part_records_by_doc)
                    if u_nb:
                        sister_urls.append(u_nb)
                        break

        resume_urls = list(dict.fromkeys(hot_core_urls + ([l1_url] if l1_url else l2_urls[:2]) + tail_urls + sister_urls))[:6]
        total_bytes = sum(x["bytes"] for x in raw_srcs)
        total_parts = sum(x["parts"] for x in raw_srcs)

        topic_cards.append({
            "topic_key": tkey,
            "exam": exam,
            "subject": subj_slug,
            "subject_label": subj_label,
            "topic_slug": t_slug,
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

    topic_raw_idx_urls = write_topic_raw_indexes(topic_cards, index_units, vecs_256=vecs_256)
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
        if len(urls) > MAX_URLS_PER_PROMPT and idx_urls:
            entry.append(f"- Topic Index (>20 parts): {' | '.join(idx_urls)}")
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

    packs_payload = []
    for pname in sorted_pack_names:
        meta = auto_pack_meta[pname]
        items = auto_packs[pname]
        total_kb = sum(utf8_len(it["body"]) for it in items) / 1024.0
        files = sorted({it["path"].as_posix() for it in items})
        file_titles = list(dict.fromkeys(it.get("title", it["path"].stem) for it in sort_items_oldest_first(items)))
        tkey = meta.get("topic_key", "")
        tc_match = next((t for t in topic_cards if t["topic_key"] == tkey), None)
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
        "core_plus_recent": hot_core_urls + [f"{RAW_BASE}/_ai_bundles/hot-recent.md"],
        "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
        "llms_semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "llms_mentor": distilled_all_first,
    }

    build_sharded_search_and_muvera_vectors(
        index_units, topic_cards, graph, doc_to_pack_urls, part_records_by_doc, kb_pattern_by_doc_ch, vecs_256, unit_meta,
        mean_vec=corpus_mean_vec,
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
    offload_paths = collect_b2_offload_paths()
    offload_file = OUT_DIR / "b2-offload.txt"
    if offload_paths:
        offload_file.write_text("\n".join(offload_paths) + "\n", encoding="utf-8")
    else:
        offload_file.unlink(missing_ok=True)

    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built 5-layer MUVERA bundles: {len(topic_cards)} topics, {len(packs_payload)} packs, "
        f"{len(index_units)} units, {len(vecs_256)} MRL256 vectors, {len(sidx_shards)} sidx catalogs, "
        f"{len(semantic_clusters)} clusters, {len(audio_manifest.get('tracks', []))} audio tracks"
        + (f", {len(offload_paths)} B2-offloaded extras." if offload_paths else ".")
    )


def collect_b2_offload_paths() -> list[str]:
    paths: list[str] = []
    if COLD_DIR.exists():
        for p in sorted(COLD_DIR.rglob("*")):
            if p.is_file():
                paths.append(p.as_posix())
    if PACKS_DIR.exists():
        for p in sorted(PACKS_DIR.rglob("*")):
            if p.is_file() and p.stat().st_size >= OFFLOAD_PACK_BYTES:
                paths.append(p.as_posix())
    for d in (CORE_DIR, Path("distilled")):
        if d.exists():
            for p in sorted(d.rglob("*")):
                if p.is_file() and p.stat().st_size >= OFFLOAD_DOC_BYTES:
                    paths.append(p.as_posix())
    return paths


if __name__ == "__main__":
    main()
