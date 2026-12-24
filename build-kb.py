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


def compute_corpus_top_pcs_mrl256(
    vecs_256: dict[str, list[float]] | list[list[float]],
    mean_vec: list[float] | None = None,
    top_k: int = 2,
    max_iters: int = 24,
    max_sample: int = 512,
) -> list[list[float]]:
    """
    All-but-the-Top (arXiv:1702.01417) deterministic deflated power iteration:
    Computes the top-k orthonormal principal directions on mean-centered MRL vectors
    without requiring numpy. Returns rounded unit vectors.
    """
    k = max(0, int(top_k or 0))
    if k == 0:
        return []
    rows = list(vecs_256.values()) if isinstance(vecs_256, dict) else list(vecs_256 or [])
    valid = [v for v in rows if isinstance(v, (list, tuple)) and len(v) > 0]
    if len(valid) < max(3, k + 1):
        return []
    dim = len(valid[0])
    valid = [v for v in valid if len(v) == dim]
    if len(valid) < max(3, k + 1):
        return []
    if len(valid) > max_sample:
        step = len(valid) / float(max_sample)
        valid = [valid[int(i * step)] for i in range(max_sample)]

    use_mean = mean_vec if (mean_vec and len(mean_vec) == dim) else [
        sum(float(v[j]) for v in valid) / float(len(valid)) for j in range(dim)
    ]
    centered = [
        [float(v[j]) - float(use_mean[j]) for j in range(dim)]
        for v in valid
    ]

    pcs: list[list[float]] = []
    iters = max(4, int(max_iters or 24))
    for p_idx in range(k):
        # Deterministic starting vector orthogonalized against prior PCs
        w = [math.sin((p_idx + 1) * (j + 1) * 0.731) + 0.1 for j in range(dim)]
        for prev in pcs:
            dot_prev = sum(w[j] * prev[j] for j in range(dim))
            for j in range(dim):
                w[j] -= dot_prev * prev[j]
        wn = math.sqrt(sum(x * x for x in w))
        if wn <= 1e-12:
            break
        w = [x / wn for x in w]

        converged_energy = 0.0
        for _ in range(iters):
            acc = [0.0] * dim
            for x in centered:
                d = sum(x[j] * w[j] for j in range(dim))
                for j in range(dim):
                    acc[j] += d * x[j]
            for prev in pcs:
                dot_prev = sum(acc[j] * prev[j] for j in range(dim))
                for j in range(dim):
                    acc[j] -= dot_prev * prev[j]
            an = math.sqrt(sum(v * v for v in acc))
            if an <= 1e-10:
                converged_energy = 0.0
                break
            converged_energy = an / float(len(centered))
            w = [v / an for v in acc]

        if converged_energy <= 1e-8:
            break
        pcs.append([round(v, 6) for v in w])
        # Deflate data matrix along the discovered principal component
        for x in centered:
            d = sum(x[j] * w[j] for j in range(dim))
            for j in range(dim):
                x[j] -= d * w[j]
    return pcs


def abtt_project_mrl256_unit(
    vec: list[float],
    mean_vec: list[float] | None,
    top_pcs: list[list[float]] | None = None,
) -> list[float]:
    """Subtract corpus mean and top-k PCs (arXiv:1702.01417), then L2-normalize."""
    n = len(vec or [])
    if not n:
        return []
    vals = [float(x) if math.isfinite(float(x)) else 0.0 for x in vec]
    work = [vals[j] - float(mean_vec[j]) for j in range(n)] if (mean_vec and len(mean_vec) == n) else list(vals)
    for pc in (top_pcs or ()):
        if len(pc) != n:
            continue
        pc_norm_sq = sum(float(pc[j]) * float(pc[j]) for j in range(n))
        if pc_norm_sq <= 1e-12:
            continue
        scale = sum(work[j] * float(pc[j]) for j in range(n)) / pc_norm_sq
        for j in range(n):
            work[j] -= scale * float(pc[j])
    wn = math.sqrt(sum(v * v for v in work))
    if wn > 1e-12:
        return [v / wn for v in work]
    return center_mrl256_unit(vals, None)


def apply_abtt_mrl256(
    vecs_256: dict[str, list[float]],
    top_k: int = 2,
) -> tuple[dict[str, list[float]], list[float], list[list[float]]]:
    """Center corpus vectors and remove top-k principal directions (opt-in ABTT)."""
    if not vecs_256 or len(vecs_256) < 2:
        return vecs_256, [], []
    mean_vec = compute_corpus_mean_mrl256(vecs_256)
    if not mean_vec:
        return vecs_256, [], []
    top_pcs = compute_corpus_top_pcs_mrl256(vecs_256, mean_vec=mean_vec, top_k=top_k)
    projected = {
        uid: abtt_project_mrl256_unit(v, mean_vec, top_pcs)
        for uid, v in vecs_256.items()
    }
    return projected, mean_vec, top_pcs


def compute_corpus_hubness_scores(
    vecs_256: dict[str, list[float]],
    k: int = 10,
    max_sample: int = 512,
    min_excess: float = 0.005,
    max_hub: float = 0.5,
) -> dict[str, float]:
    """
    Zero-training CSLS hubness excess (arXiv:2605.26575):
    For each unit vector u, compute r_T(u) = mean of top-k positive cosine
    similarities to other corpus vectors, then emit sparse non-negative excess
    max(0, r_T(u) - median(r_T)) clamped to [0, max_hub].
    Emitting only positive excess keeps legacy shards compatible and preserves
    Stage-A binary upper-bound soundness (sim_adj <= sim <= binUpper).
    """
    if not vecs_256 or len(vecs_256) < 4:
        return {}
    uids: list[str] = []
    rows: list[list[float]] = []
    dim = 0
    for uid, v in vecs_256.items():
        if not isinstance(v, (list, tuple)) or not v:
            continue
        if dim == 0:
            dim = len(v)
        elif len(v) != dim:
            continue
        vals = [float(x) if math.isfinite(float(x)) else 0.0 for x in v]
        nrm = math.sqrt(sum(x * x for x in vals))
        if nrm <= 1e-8:
            continue
        uids.append(uid)
        rows.append([x / nrm for x in vals])

    n = len(uids)
    if n < 4:
        return {}

    m_cap = max(2, int(max_sample or 512))
    if n <= m_cap:
        ref_indices = list(range(n))
    else:
        step = (n - 1) / float(m_cap - 1)
        ref_indices = sorted({min(n - 1, int(round(i * step))) for i in range(m_cap)})
    m = len(ref_indices)
    eff_k = max(1, min(int(k or 10), m - 1))
    ref_pos_by_uid = {uids[idx]: pos for pos, idx in enumerate(ref_indices)}

    r_vals: list[float] = []
    if np is not None:
        mat = np.asarray(rows, dtype=np.float32)
        ref_mat = mat[ref_indices]
        sims = mat @ ref_mat.T
        np.maximum(sims, 0.0, out=sims)
        for i, uid in enumerate(uids):
            self_pos = ref_pos_by_uid.get(uid)
            if self_pos is not None:
                sims[i, self_pos] = -1.0
        top_part = np.partition(sims, m - eff_k, axis=1)[:, m - eff_k :]
        np.maximum(top_part, 0.0, out=top_part)
        r_vals = [float(x) for x in top_part.mean(axis=1)]
    else:
        ref_rows = [rows[idx] for idx in ref_indices]
        for i, uid in enumerate(uids):
            u = rows[i]
            self_pos = ref_pos_by_uid.get(uid)
            cands: list[float] = []
            for pos, rv in enumerate(ref_rows):
                if pos == self_pos:
                    continue
                dot = sum(a * b for a, b in zip(u, rv))
                cands.append(dot if dot > 0.0 else 0.0)
            cands.sort(reverse=True)
            top_c = cands[:eff_k]
            r_vals.append(sum(top_c) / float(len(top_c)) if top_c else 0.0)

    if max(r_vals) - min(r_vals) <= 1e-6:
        return {}

    sorted_r = sorted(r_vals)
    mid = n // 2
    r_med = sorted_r[mid] if (n % 2 == 1) else 0.5 * (sorted_r[mid - 1] + sorted_r[mid])

    hub_map: dict[str, float] = {}
    cap_h = max(0.0, float(max_hub or 0.5))
    floor_e = max(0.0, float(min_excess or 0.0))
    for uid, r_u in zip(uids, r_vals):
        excess = r_u - r_med
        if excess > floor_e:
            hub_map[uid] = round(min(cap_h, excess), 4)
    return hub_map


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
            if float(r.get("h", 0.0) or 0.0) > 0.0:
                item["h"] = r["h"]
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


STAGE_BIT_BY_NAME_PY: dict[str, int] = {
    "prelims": 1 << 0,
    "mains": 1 << 1,
    "descriptive": 1 << 2,
    "interview": 1 << 3,
}

EXAM_BIT_BY_NAME_PY: dict[str, int] = {
    "sbi-po": 1 << 0,
    "sbi-clerk": 1 << 1,
    "ibps-po": 1 << 2,
    "ibps-clerk": 1 << 3,
    "rbi-grade-b": 1 << 4,
    "rbi-assistant": 1 << 5,
    "upsc": 1 << 6,
    "ssc": 1 << 7,
    "regulatory": 1 << 8,
    "general": 1 << 9,
}

SYLLABUS_BIT_BY_ID_PY: dict[str, int] = {
    "quant-speed-math": 1 << 0,
    "quant-arithmetic": 1 << 1,
    "quant-di-prelims": 1 << 2,
    "quant-di-mains": 1 << 3,
    "reasoning-prelims": 1 << 4,
    "reasoning-mains-puzzles": 1 << 5,
    "reasoning-critical": 1 << 6,
    "english-grammar-vocab": 1 << 7,
    "english-rc-inference": 1 << 8,
    "descriptive-essay-letter": 1 << 9,
    "ga-monetary-policy": 1 << 10,
    "ga-banking-regulation": 1 << 11,
    "ga-payment-systems": 1 << 12,
    "ga-budget-economy": 1 << 13,
    "ga-govt-schemes": 1 << 14,
    "ga-current-affairs": 1 << 15,
    "interview-gepi": 1 << 16,
    "computer-aptitude": 1 << 17,
}

SYLLABUS_NODE_STAGES_PY: dict[str, tuple[str, ...]] = {
    "quant-speed-math": ("prelims",),
    "quant-arithmetic": ("prelims", "mains"),
    "quant-di-prelims": ("prelims", "mains"),
    "quant-di-mains": ("mains",),
    "reasoning-prelims": ("prelims",),
    "reasoning-mains-puzzles": ("mains",),
    "reasoning-critical": ("mains",),
    "english-grammar-vocab": ("prelims", "mains"),
    "english-rc-inference": ("prelims", "mains"),
    "descriptive-essay-letter": ("descriptive",),
    "ga-monetary-policy": ("mains", "interview"),
    "ga-banking-regulation": ("mains", "interview"),
    "ga-payment-systems": ("mains", "interview"),
    "ga-budget-economy": ("mains", "interview"),
    "ga-govt-schemes": ("mains", "interview"),
    "ga-current-affairs": ("mains",),
    "interview-gepi": ("interview",),
    "computer-aptitude": ("mains",),
}

_EXAM_ALIAS_PY: dict[str, str] = {
    "sbipo": "sbi-po",
    "sbi-po": "sbi-po",
    "sbi_po": "sbi-po",
    "sbiclerk": "sbi-clerk",
    "sbi-clerk": "sbi-clerk",
    "sbi-ja": "sbi-clerk",
    "ibpspo": "ibps-po",
    "ibps-po": "ibps-po",
    "ibpsclerk": "ibps-clerk",
    "ibps-clerk": "ibps-clerk",
    "rbi-grade-b": "rbi-grade-b",
    "rbi-assistant": "rbi-assistant",
    "upsc": "upsc",
    "upsc-cse": "upsc",
    "ssc": "ssc",
    "regulatory": "regulatory",
    "general": "general",
}

_STAGE_ALIAS_PY: dict[str, str] = {
    "prelims": "prelims",
    "prelim": "prelims",
    "preliminary": "prelims",
    "phase-1": "prelims",
    "phase-i": "prelims",
    "mains": "mains",
    "main": "mains",
    "phase-2": "mains",
    "phase-ii": "mains",
    "descriptive": "descriptive",
    "desc": "descriptive",
    "essay": "descriptive",
    "letter": "descriptive",
    "interview": "interview",
    "gepi": "interview",
    "ge-pi": "interview",
    "psychometric": "interview",
}

_NODE_TEXT_PATTERNS_PY: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:simplification|approximation|number\s+series|missing\s+series|wrong\s+series|quadratic\s+equation|speed\s+math|bodmas)\b", re.I), "quant-speed-math"),
    (re.compile(r"\b(?:percentage|ratio\s+(?:and|&)?\s*proportion|profit\s+(?:and|&)?\s*loss|simple\s+interest|compound\s+interest|si[/-]?ci|time\s+(?:and|&)\s*work|pipes?\s+(?:and|&)\s*cisterns?|time\s+speed\s+distance|boats?\s+(?:and|&)\s*streams?|mixtures?\s+(?:and|&)?\s*alligations?|partnership|ages)\b", re.I), "quant-arithmetic"),
    (re.compile(r"\b(?:variable[- ]based\s+di|fill[- ]in[- ]the[- ]blank\s+di|data\s+sufficiency|quantity\s+(?:1|i)\s*(?:vs|and|&)\s*quantity\s*(?:2|ii)|q1\s*[/-]?\s*q2|mains\s+di|arithmetic\s+di|radar\s+di|funnel\s+di|candle[- ]?stick\s+di)\b", re.I), "quant-di-mains"),
    (re.compile(r"\b(?:data\s+interpretation|bar\s+graph|line\s+graph|pie\s+chart|tabular\s+di|caselet)\b", re.I), "quant-di-prelims"),
    (re.compile(r"\b(?:syllogism|coded\s+inequality|inequalities|alphanumeric\s+series|order\s+(?:and|&)\s*ranking|direction\s+sense|blood\s+relation)\b", re.I), "reasoning-prelims"),
    (re.compile(r"\b(?:machine\s+input|input[- ]output|floor\s+(?:and|&)\s*flat|scheduling\s+puzzle|multi[- ]variable\s+puzzle|mains\s+puzzle|coded\s+blood\s+relation|coded\s+direction)\b", re.I), "reasoning-mains-puzzles"),
    (re.compile(r"\b(?:critical\s+reasoning|course\s+of\s+action|statement\s+(?:and|&)\s*assumption|statement\s+(?:and|&)\s*argument|cause\s+(?:and|&)\s*effect|strong\s+and\s+weak\s+arguments)\b", re.I), "reasoning-critical"),
    (re.compile(r"\b(?:descriptive|essay\s+writing|letter\s+writing|formal\s+letter|precis\s+writing)\b", re.I), "descriptive-essay-letter"),
    (re.compile(r"\b(?:reading\s+comprehension|editorial\s+rc|tone\s+of\s+passage|inference\s+question)\b", re.I), "english-rc-inference"),
    (re.compile(r"\b(?:error\s+spotting|sentence\s+improvement|phrase\s+replacement|cloze\s+test|para\s*jumble|adjectives?|prepositions?|tenses?|subject[- ]verb\s+agreement)\b", re.I), "english-grammar-vocab"),
    (re.compile(r"\b(?:monetary\s+policy|mpc|repo\s+rate|reverse\s+repo|sdf|standing\s+deposit\s+facility|msf|marginal\s+standing\s+facility|crr|slr|open\s+market\s+operations|omo|laff?|laf|inflation\s+targeting|cpi\s+inflation|rbi\s+policy)\b", re.I), "ga-monetary-policy"),
    (re.compile(r"\b(?:basel|crar|cet1|priority\s+sector\s+lending|psl|npa|prompt\s+corrective\s+action|pca\s+framework|ibc|insolvency|nbfc|scale[- ]based\s+regulation|master\s+direction|rbi\s+circular|dicgc|sarfaesi|small\s+finance\s+bank|payment\s+bank)\b", re.I), "ga-banking-regulation"),
    (re.compile(r"\b(?:upi|npci|neft|rtgs|imps|cbdc|digital\s+rupee|e-rupee|aeps|bbps|cheque\s+truncation|cts|rupay|nach|fastag)\b", re.I), "ga-payment-systems"),
    (re.compile(r"\b(?:union\s+budget|economic\s+survey|fiscal\s+deficit|revenue\s+deficit|primary\s+deficit|gdp\s+forecast|gdp\s+growth|sebi|capital\s+market|disinvestment|capex|fpi|fii|reit|invit)\b", re.I), "ga-budget-economy"),
    (re.compile(r"\b(?:pmjdy|jan\s+dhan|mudra|pmmy|pmjjby|pmsby|atal\s+pension|apy|stand[- ]up\s+india|pli\s+scheme|financial\s+inclusion|svanidhi|sukanya\s+samriddhi)\b", re.I), "ga-govt-schemes"),
    (re.compile(r"\b(?:current\s+affairs|monthly\s+ga|banking\s+appointments?|summit|mou|committee\s+head|pib\s+release|awards\s+(?:and|&)\s*honours)\b", re.I), "ga-current-affairs"),
    (re.compile(r"\b(?:interview|group\s+exercise|ge[- ]pi|psychometric\s+test|hr\s+question)\b", re.I), "interview-gepi"),
    (re.compile(r"\b(?:computer\s+aptitude|dbms|osi\s+model|tcp[/-]ip|flowchart|logic\s+gate|binary\s+conversion)\b", re.I), "computer-aptitude"),
]

_NON_TARGET_EXAM_RE_PY = re.compile(
    r"\b(upsc(?:\s+cse)?|civil\s+services|ias\b|ips\b|ssc(?:\s+cgl|\s+chsl|\s+mts)?|sbi\s+clerk|ibps\s+clerk|junior\s+associate|cat\s+20\d{2}|gate\s+20\d{2})\b",
    re.I,
)


def _norm_exam_py(raw: object) -> str:
    clean = re.sub(r"[_\s]+", "-", str(raw or "").strip().lower())
    if not clean or clean in ("all", "any", "*"):
        return ""
    return _EXAM_ALIAS_PY.get(clean, clean)


def _norm_stage_py(raw: object) -> str:
    clean = re.sub(r"[_\s]+", "-", str(raw or "").strip().lower())
    if not clean or clean in ("all", "any", "*"):
        return ""
    if clean in _STAGE_ALIAS_PY:
        return _STAGE_ALIAS_PY[clean]
    if "prelim" in clean:
        return "prelims"
    if "descript" in clean or "essay" in clean:
        return "descriptive"
    if "interview" in clean or "psychometric" in clean:
        return "interview"
    if "main" in clean:
        return "mains"
    return ""


def _infer_curriculum_profile_py(target: dict | None) -> dict:
    if not isinstance(target, dict):
        return {
            "exams": [],
            "exam_mask": 0,
            "stages": [],
            "stage_mask": 0,
            "syllabus_nodes": [],
            "syllabus_mask": 0,
        }
    sm = target.get("syllabus_meta") or target.get("syllabusMeta") or {}
    if not isinstance(sm, dict):
        sm = {}

    exams: set[str] = set()
    for raw_ex in (
        target.get("exam"),
        *(target.get("exams") or ()),
        sm.get("exam"),
    ):
        ne = _norm_exam_py(raw_ex)
        if ne:
            exams.add(ne)
    exam_mask = int(target.get("exam_mask") or sm.get("exam_mask") or sm.get("examMask") or 0)
    for ex_name, bit in EXAM_BIT_BY_NAME_PY.items():
        if exam_mask & bit:
            exams.add(ex_name)
    if not exams:
        tkey = str(target.get("topic_key") or target.get("key") or "").strip().lower()
        prefix = tkey.split("/")[0] if "/" in tkey else ""
        np = _norm_exam_py(prefix)
        if np and np in EXAM_BIT_BY_NAME_PY:
            exams.add(np)
        else:
            hint_ex = f"{target.get('title') or ''} {target.get('doc_id') or ''} {target.get('url') or ''} {target.get('session') or target.get('session_title') or ''}"
            m_ex = _NON_TARGET_EXAM_RE_PY.search(hint_ex)
            if m_ex:
                ne = _norm_exam_py(m_ex.group(1))
                if ne:
                    exams.add(ne)
            elif re.search(r"\bsbi\s*po\b", hint_ex, re.I):
                exams.add("sbi-po")

    for ex in exams:
        exam_mask |= EXAM_BIT_BY_NAME_PY.get(ex, 0)

    syl_nodes: set[str] = set()
    for raw_sn in (
        target.get("syllabus_node"),
        *(target.get("syllabus_nodes") or ()),
        sm.get("syllabusNode"),
        *(sm.get("syllabusNodes") or ()),
    ):
        ns = re.sub(r"[_\s]+", "-", str(raw_sn or "").strip().lower())
        if ns in SYLLABUS_BIT_BY_ID_PY:
            syl_nodes.add(ns)
    syl_mask = int(target.get("syllabus_mask") or sm.get("syllabusMask") or 0)
    for nid, bit in SYLLABUS_BIT_BY_ID_PY.items():
        if syl_mask & bit:
            syl_nodes.add(nid)

    stages: set[str] = set()
    for raw_st in (
        target.get("stage"),
        *(target.get("stages") or ()),
        sm.get("stage"),
        *(sm.get("stages") or ()),
    ):
        st = _norm_stage_py(raw_st)
        if st:
            stages.add(st)
    stage_mask = int(target.get("stage_mask") or sm.get("stageMask") or 0)
    for st, bit in STAGE_BIT_BY_NAME_PY.items():
        if stage_mask & bit:
            stages.add(st)

    subj = str(target.get("subject") or target.get("source_subject") or "").strip().lower()
    if not syl_nodes:
        combined = " ".join([
            str(target.get("topic_key") or target.get("key") or ""),
            subj,
            str(target.get("title") or ""),
            str(target.get("summary") or target.get("preview") or ""),
            str(target.get("kind") or ""),
            " ".join(str(x) for x in (target.get("top_keywords") or target.get("keywords") or ())[:12]),
            " ".join(str(x) for x in (target.get("concepts") or ())[:8]),
        ]).strip()
        for pat, nid in _NODE_TEXT_PATTERNS_PY:
            if pat.search(combined):
                syl_nodes.add(nid)
        if subj == "descriptive":
            syl_nodes.add("descriptive-essay-letter")

    for nid in syl_nodes:
        syl_mask |= SYLLABUS_BIT_BY_ID_PY.get(nid, 0)

    if not stages:
        hint_st = f"{target.get('title') or ''} {target.get('session') or target.get('session_title') or ''} {target.get('topic_key') or ''}"
        for tok in ("prelims", "mains", "descriptive", "interview"):
            if re.search(rf"\b{tok}\b", hint_st, re.I):
                stages.add(tok)
        if not stages and syl_nodes:
            for nid in syl_nodes:
                stages.update(SYLLABUS_NODE_STAGES_PY.get(nid, ()))

    for st in stages:
        stage_mask |= STAGE_BIT_BY_NAME_PY.get(st, 0)

    return {
        "exams": sorted(exams),
        "exam_mask": exam_mask,
        "stages": [st for st in ("prelims", "mains", "descriptive", "interview") if st in stages],
        "stage_mask": stage_mask,
        "syllabus_nodes": sorted(syl_nodes),
        "syllabus_mask": syl_mask,
    }


def _collect_predicate_meta_py(units: list[dict] | tuple[dict, ...]) -> dict:
    outcomes: set[str] = set()
    dates: list[str] = []
    subjects: set[str] = set()
    exams: set[str] = set()
    exam_mask = 0
    stages: set[str] = set()
    stage_mask = 0
    syl_nodes: set[str] = set()
    syl_mask = 0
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
        cprof = _infer_curriculum_profile_py(u)
        exams.update(cprof["exams"])
        exam_mask |= cprof["exam_mask"]
        stages.update(cprof["stages"])
        stage_mask |= cprof["stage_mask"]
        syl_nodes.update(cprof["syllabus_nodes"])
        syl_mask |= cprof["syllabus_mask"]
    meta: dict = {}
    if outcomes:
        meta["outcomes"] = sorted(outcomes)
    if dates:
        meta["min_date"] = min(dates)
        meta["max_date"] = max(dates)
    if subjects:
        meta["subjects_covered"] = sorted(subjects)
    if exams:
        meta["exams"] = sorted(exams)
    if exam_mask:
        meta["exam_mask"] = exam_mask
    if stages:
        meta["stages"] = [st for st in ("prelims", "mains", "descriptive", "interview") if st in stages]
    if stage_mask:
        meta["stage_mask"] = stage_mask
    if syl_nodes:
        meta["syllabus_nodes"] = sorted(syl_nodes)
    if syl_mask:
        meta["syllabus_mask"] = syl_mask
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
    vec_exams: list[set[str]] = [set() for _ in range(n_vecs)]
    vec_exam_masks: list[int] = [0 for _ in range(n_vecs)]
    vec_stages: list[set[str]] = [set() for _ in range(n_vecs)]
    vec_stage_masks: list[int] = [0 for _ in range(n_vecs)]
    vec_syl_nodes: list[set[str]] = [set() for _ in range(n_vecs)]
    vec_syl_masks: list[int] = [0 for _ in range(n_vecs)]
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
            cprof = _infer_curriculum_profile_py(it)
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
                    vec_exams[vi].update(cprof["exams"])
                    vec_exam_masks[vi] |= cprof["exam_mask"]
                    vec_stages[vi].update(cprof["stages"])
                    vec_stage_masks[vi] |= cprof["stage_mask"]
                    vec_syl_nodes[vi].update(cprof["syllabus_nodes"])
                    vec_syl_masks[vi] |= cprof["syllabus_mask"]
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
            l_exams = set()
            l_exam_mask = 0
            l_stages = set()
            l_stage_mask = 0
            l_syl = set()
            l_syl_mask = 0
            for i in idxs:
                l_out.update(vec_outcomes[i])
                l_dates.update(vec_dates[i])
                l_exams.update(vec_exams[i])
                l_exam_mask |= vec_exam_masks[i]
                l_stages.update(vec_stages[i])
                l_stage_mask |= vec_stage_masks[i]
                l_syl.update(vec_syl_nodes[i])
                l_syl_mask |= vec_syl_masks[i]
                if emit_leaf_subjects:
                    l_subj.update(vec_subjects[i])
            if l_out:
                leaf_obj["outcomes"] = sorted(l_out)
            if emit_leaf_subjects and l_subj:
                leaf_obj["subjects"] = sorted(l_subj)
            if l_dates:
                leaf_obj["minDate"] = min(l_dates)
                leaf_obj["maxDate"] = max(l_dates)
            if l_exams:
                leaf_obj["exams"] = sorted(l_exams)
            if l_exam_mask:
                leaf_obj["exam_mask"] = l_exam_mask
            if l_stages:
                leaf_obj["stages"] = sorted(l_stages)
            if l_stage_mask:
                leaf_obj["stage_mask"] = l_stage_mask
            if l_syl:
                leaf_obj["syllabus_nodes"] = sorted(l_syl)
            if l_syl_mask:
                leaf_obj["syllabus_mask"] = l_syl_mask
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
        sub_exams = sorted(set(left_node.get("exams") or ()) | set(right_node.get("exams") or ()))
        sub_exam_mask = int(left_node.get("exam_mask") or 0) | int(right_node.get("exam_mask") or 0)
        sub_stages = sorted(set(left_node.get("stages") or ()) | set(right_node.get("stages") or ()))
        sub_stage_mask = int(left_node.get("stage_mask") or 0) | int(right_node.get("stage_mask") or 0)
        sub_syl = sorted(set(left_node.get("syllabus_nodes") or ()) | set(right_node.get("syllabus_nodes") or ()))
        sub_syl_mask = int(left_node.get("syllabus_mask") or 0) | int(right_node.get("syllabus_mask") or 0)
        if sub_exams:
            node_obj["exams"] = sub_exams
        if sub_exam_mask:
            node_obj["exam_mask"] = sub_exam_mask
        if sub_stages:
            node_obj["stages"] = sub_stages
        if sub_stage_mask:
            node_obj["stage_mask"] = sub_stage_mask
        if sub_syl:
            node_obj["syllabus_nodes"] = sub_syl
        if sub_syl_mask:
            node_obj["syllabus_mask"] = sub_syl_mask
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
        cprof = _infer_curriculum_profile_py(it)
        if cprof["exams"]:
            pred_sets["e_tagged"].append(i)
            for ex in cprof["exams"]:
                pred_sets[f"e:{ex}"].append(i)
        if cprof["stages"]:
            pred_sets["st_tagged"].append(i)
            for st in cprof["stages"]:
                pred_sets[f"st:{st}"].append(i)
        if cprof["syllabus_nodes"]:
            pred_sets["sn_tagged"].append(i)
            for sn in cprof["syllabus_nodes"]:
                pred_sets[f"sn:{sn}"].append(i)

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
    avg_dl = round(sum_dl / n, 2) if n > 0 else 280
    denom_avg = max(40.0, float(avg_dl))
    bm25_k1 = 1.2
    bm25_base_w = 1.5
    bm25_max_w = bm25_base_w * (bm25_k1 + 1.0)
    bm25p_delta = 0.75
    norm_scale = (bm25_k1 + 1.0) / (bm25_k1 + 1.0 + bm25p_delta)
    entry_re = re.compile(r"^(.+?)\*(\d+)$")
    part_re = re.compile(r"\[Part\s+\d+/\d+(?:\s*·\s*([^\]]+))?\]\s*$", re.I)
    strip_part_re = re.compile(r"\s*\[Part\s+\d+/\d+[^\]]*\]\s*$", re.I)

    def _build_breadcrumb(doc_it: dict) -> str:
        raw_t = str(doc_it.get("title") or "").strip()
        pm = part_re.search(raw_t)
        bracket_sec = (pm.group(1) or "").strip() if pm else ""
        clean_t = strip_part_re.sub("", raw_t).strip()
        doc_t = str(doc_it.get("doc_title") or doc_it.get("base_title") or doc_it.get("parent_title") or clean_t or "").strip()
        secs = doc_it.get("sections") or ()
        sec_h = str(
            doc_it.get("section_title")
            or doc_it.get("chapter_title")
            or (secs[0] if isinstance(secs, (list, tuple)) and secs else "")
            or bracket_sec
            or ""
        ).strip()
        parts: list[str] = []
        if doc_t:
            parts.append(doc_t)
        if sec_h and sec_h.lower() != doc_t.lower() and sec_h.lower() not in doc_t.lower():
            parts.append(sec_h)
        return " · ".join(parts)

    bm25p_w_raw: dict[str, list[int]] = defaultdict(list)
    for i, it in enumerate(items or ()):
        it = it or {}
        bc = _build_breadcrumb(it)
        tf_map: dict[str, int] = {}
        plain_tf_tokens: list[str] = []
        raw_btf = str(it.get("body_tf") or "").strip()
        if raw_btf:
            for ent in re.split(r"[\s,;]+", raw_btf):
                if not ent:
                    continue
                em = entry_re.match(ent)
                if "*" in ent and not em:
                    continue
                raw_term = em.group(1) if em else ent
                cnt = int(em.group(2)) if em else 1
                if cnt <= 0:
                    continue
                norm_term = _flix_normalize_comma_nums_py(raw_term).lower().strip()
                if not norm_term:
                    continue
                for tok in (p for p in _LEX_SPLIT_RE_PY.split(norm_term) if p):
                    plain_tf_tokens.append(tok)
                    tf_map[tok] = tf_map.get(tok, 0) + cnt
                    if "_" in tok or _HYPHEN_ALPHA_RE_PY.search(tok):
                        subs = [sp for sp in re.split(r"[_\-]+", tok) if sp]
                        if len(subs) > 1:
                            for sp in subs:
                                if sp and sp != tok and cnt > tf_map.get(sp, 0):
                                    tf_map[sp] = cnt
        b_str = " ".join([
            f"{bc} " if bc else "",
            " ".join(str(x) for x in (it.get("numbers") or ())),
            str(it.get("body_vocab") or ""),
            " ".join(plain_tf_tokens),
            str(it.get("summary") or ""),
        ])
        b_words = set(_flix_split_lex_words_py(b_str))
        len_norm = 0.72 + 0.28 * (doc_lens[i] / denom_avg)
        for tok in b_words:
            if not tok:
                continue
            tf = max(1, tf_map.get(tok, 1))
            tf_sat = (tf * (bm25_k1 + 1.0)) / (tf + bm25_k1 * len_norm)
            w = bm25_base_w * norm_scale * (tf_sat + bm25p_delta)
            q = max(1, min(255, int(math.floor((w / bm25_max_w) * 255.0 + 0.5))))
            bm25p_w_raw[tok].extend((i, q))

    vbin_bytes = encode_flix_binary_v1_py(n, sorted_terms, posting_words_by_term)
    return {
        "v": 1,
        "n": n,
        "avg_dl": avg_dl,
        "dl": doc_lens,
        "full_vocab": True,
        "bm25p_delta": bm25p_delta,
        "bm25p_scale": round(bm25_max_w, 4),
        "bm25p_w": {k: bm25p_w_raw[k] for k in sorted(bm25p_w_raw.keys())},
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
    k = u.get("kind", "")
    if k in {"core", "semantic"}:
        return "core"
    if u.get("is_kb_pattern"):
        return "patterns"
    if u.get("is_compendium"):
        return "compendiums"
    if k == "distilled":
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


def build_catalog_entity_passage_graph(
    index_units: list[dict],
    topic_key_set: set[str],
    base_bipartite_graph: dict | None = None,
) -> dict | None:
    """
    Build a catalog-aligned HippoRAG 2 bipartite entity-passage graph over all Stage-1
    shards (t:<topic_key> and g:<general_shard_id>), folding semantic.py's graph plus
    every compendium, pattern, distilled, core, and topic unit.
    """
    try:
        from semantic import (
            build_bipartite_entity_passage_graph as _sem_build_bipartite,
            normalize_entity_node_id as _sem_norm_entity,
        )
    except ImportError:
        return base_bipartite_graph if isinstance(base_bipartite_graph, dict) else None

    unit_docs: list[dict] = []
    doc_to_pid: dict[str, str] = {}
    for u in index_units or []:
        tk = str(u.get("topic_key") or "").strip()
        if tk in topic_key_set and not u.get("is_compendium") and not u.get("is_kb_pattern"):
            pid = f"t:{tk}"
        else:
            pid = f"g:{_general_shard_id(u)}"
        did = str(u.get("doc_id") or "").strip()
        src_rel = str(u.get("source_chat_rel") or "").strip()
        if did:
            doc_to_pid.setdefault(did, pid)
        if src_rel:
            doc_to_pid.setdefault(src_rel, pid)
        unit_docs.append({
            "passage_id": pid,
            "doc_id": did,
            "title": u.get("title") or "",
            "summary": u.get("preview") or "",
            "concepts": u.get("concepts") or [],
            "hooks": u.get("hooks") or [],
            "archetypes": u.get("archetypes") or [],
            "subtypes": u.get("subtypes") or [],
            "sections": u.get("sections") or [],
            "keywords": u.get("top_keywords") or [],
        })

    # Remap any semantic.py doc-level passage IDs onto real catalog shard IDs
    extra_chains = (
        base_bipartite_graph.get("entity_chains")
        if isinstance(base_bipartite_graph, dict)
        else None
    )
    if isinstance(base_bipartite_graph, dict):
        e2p_base = base_bipartite_graph.get("entity_to_passages") or {}
        remapped_docs: dict[str, dict] = {}
        for ent, edges in e2p_base.items():
            norm_ent = _sem_norm_entity(ent)
            if not norm_ent or not isinstance(edges, list):
                continue
            for edge in edges:
                if not isinstance(edge, dict):
                    continue
                raw_pid = str(edge.get("id") or "").strip()
                ed_doc = str(edge.get("doc_id") or "").strip()
                mapped_pid = ""
                if raw_pid.startswith("g:"):
                    mapped_pid = raw_pid
                elif raw_pid.startswith("t:"):
                    raw_tk = raw_pid[2:]
                    if raw_tk in topic_key_set:
                        mapped_pid = raw_pid
                    elif ed_doc and ed_doc in doc_to_pid:
                        mapped_pid = doc_to_pid[ed_doc]
                    elif raw_tk.startswith("core/"):
                        mapped_pid = "g:core"
                    elif raw_tk.endswith("/document") or "compendium" in raw_tk:
                        mapped_pid = "g:compendiums"
                if not mapped_pid:
                    continue
                bucket = remapped_docs.setdefault(
                    mapped_pid,
                    {"passage_id": mapped_pid, "doc_id": ed_doc, "title": "", "concepts": []},
                )
                if norm_ent not in bucket["concepts"]:
                    bucket["concepts"].append(norm_ent)
        unit_docs.extend(remapped_docs.values())

    if not unit_docs:
        return base_bipartite_graph if isinstance(base_bipartite_graph, dict) else None

    return _sem_build_bipartite(
        unit_docs,
        extra_entity_chains=extra_chains if isinstance(extra_chains, dict) else None,
        include_default_chains=True,
    )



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
    hubness: dict[str, float] | None = None,
    top_pcs: list[list[float]] | None = None,
) -> None:
    """
    Build the complete 2-stage Google MUVERA + MRL-256 int8 + BM25F sharded index inside:
    - _ai_bundles/idx/catalog.json & _ai_bundles/idx/general/<shard>.json & _ai_bundles/idx/<exam>/<subj>/<topic>.json
    - _ai_bundles/vecs/fde-router.json & _ai_bundles/vecs/general/<shard>.json & _ai_bundles/vecs/<exam>/<subj>/<topic>.json
    """
    IDX_DIR.mkdir(parents=True, exist_ok=True)
    VECS_DIR.mkdir(parents=True, exist_ok=True)
    hubness_map = hubness if hubness is not None else compute_corpus_hubness_scores(vecs_256)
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
        cprof = _infer_curriculum_profile_py(u)
        return {
            "url": u["url"],
            "doc_id": u["doc_id"],
            "session": u["session_title"],
            "kind": u["kind"],
            "doc_type": u.get("doc_type") or doc_type,
            "granularity": u.get("granularity") or granularity,
            "exam": u["exam"],
            **({ "exam_mask": cprof["exam_mask"] } if cprof["exam_mask"] else {}),
            "subject": u["subject"],
            "source_subject": u.get("source_subject", u["subject"]),
            **({ "stages": cprof["stages"], "stage_mask": cprof["stage_mask"] } if cprof["stage_mask"] else {}),
            **({ "syllabus_nodes": cprof["syllabus_nodes"], "syllabus_mask": cprof["syllabus_mask"] } if cprof["syllabus_mask"] else {}),
            "topic_key": u["topic_key"],
            "title": u["title"],
            "is_compendium": bool(u.get("is_compendium", False)),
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
                    l1_rec = {"f": raw_f, "b": b64, "b1": b1_b64, "s": sc}
                    h_val = float(hubness_map.get(uid, 0.0) or 0.0)
                    if h_val > 0.005:
                        l1_rec["h"] = round(min(0.5, h_val), 4)
                    vec_list.append(l1_rec)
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
                    h_val = float(hubness_map.get(uid, 0.0) or 0.0)
                    if h_val > 0.005:
                        v_rec["h"] = round(min(0.5, h_val), 4)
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
        for fld in ("outcomes", "min_date", "max_date", "exams", "exam_mask", "stages", "stage_mask", "syllabus_nodes", "syllabus_mask"):
            if t_pred_meta.get(fld):
                t_pred_fields[fld] = t_pred_meta[fld]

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
                    **{k: s_pmeta[k] for k in ("outcomes", "min_date", "max_date", "exams", "exam_mask", "stages", "stage_mask", "syllabus_nodes", "syllabus_mask") if s_pmeta.get(k)},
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
                    h_val = float(hubness_map.get(uid, 0.0) or 0.0)
                    if h_val > 0.005:
                        v_rec["h"] = round(min(0.5, h_val), 4)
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
                    **{k: g_pmeta[k] for k in ("outcomes", "min_date", "max_date", "exams", "exam_mask", "stages", "stage_mask", "syllabus_nodes", "syllabus_mask") if g_pmeta.get(k)},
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
            **{k: sh_pmeta[k] for k in ("outcomes", "min_date", "max_date", "exams", "exam_mask", "stages", "stage_mask", "syllabus_nodes", "syllabus_mask") if sh_pmeta.get(k)},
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
            **({"top_pcs": list(top_pcs)} if top_pcs else {}),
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
    catalog_bipartite_graph = build_catalog_entity_passage_graph(
        index_units,
        topic_key_set,
        base_bipartite_graph=graph.get("bipartite_graph") if isinstance(graph, dict) else None,
    )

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
        **({"entity_passage_graph": catalog_bipartite_graph} if isinstance(catalog_bipartite_graph, dict) else {}),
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


HTML_TEMPLATE = (Path(__file__).resolve().parent / "web" / "kb-template.html").read_text(encoding="utf-8")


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
    vecs_256, corpus_mean_vec, corpus_top_pcs = apply_abtt_mrl256(vecs_256, top_k=2)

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
        kb_recs = [r["url"] for r in part_records_by_doc.get(pat_rel, []) if r.get("pack_name") == "distilled-all"]
        p_urls = kb_recs or doc_to_pack_urls.get(pat_rel, [])
        if p_urls:
            kb_pattern_by_doc_ch[(src_rel, ch_n)] = p_urls[0]

    distilled_pack_urls_by_doc: dict[str, str] = {}
    for src_rel, d_item in distilled_by_source.items():
        d_path_str = d_item["path"].as_posix()
        d_recs = part_records_by_doc.get(d_path_str, [])
        pref = [r["url"] for r in d_recs if r.get("kind") == "topic_rollup"] or [
            r["url"] for r in d_recs if r.get("pack_name") == "distilled-all"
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
        top_pcs=corpus_top_pcs,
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
