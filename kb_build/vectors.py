from __future__ import annotations

import base64
import hashlib
import json
import logging
import math
import os
import random
import re
import struct
from collections import Counter, defaultdict
from pathlib import Path

logger = logging.getLogger(__name__)

from kb_parse import (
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

TRACKER_DIR = Path("tracker")
EMBED_SHARDS_DIR = TRACKER_DIR / "embeddings"
LEGACY_EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"

from kb_build.constants import (
    BIT_COUNT_TABLE,
    DEFAULT_EXAM,
    FDE_BIN_VER_EF2,
    FDE_ROUTER_MAGIC,
    FDE_ROUTER_SLAB_FORMAT,
    FDE_SPARSE_ENCODING,
    FDE_SUCCINCT_ENCODING,
    MRL_DIM,
    MUVERA_FDE_DIM,
    MUVERA_KSIM,
    MUVERA_PROJ,
    MUVERA_REPS,
    MUVERA_SEED,
    MUVERA_SPARSE_K,
    RABITQ_ROT_METHOD,
    RABITQ_ROT_SEED,
    _RABITQ_SIGN_CACHE,
)

def _load_json_safe_local(p: Path, default):
    if p.exists():
        try:
            data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(default, dict) and not isinstance(data, dict):
                return default
            if isinstance(default, list) and not isinstance(data, list):
                return default
            return data
        except (OSError, json.JSONDecodeError) as exc:
            logger.debug("kb_build.vectors:load_json failed: %s", exc)
    return default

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

    manifest = _load_json_safe_local(EMBED_SHARDS_DIR / "manifest.json", {})
    if isinstance(manifest, dict):
        unit_meta = manifest.get("unit_meta") or {}

    loaded = False
    if EMBED_SHARDS_DIR.exists():
        for p in sorted(EMBED_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = _load_json_safe_local(p, {})
            for uid, rec in (data.get("items") or {}).items():
                if isinstance(rec, dict) and rec.get("vec_f16"):
                    v = decode_f16_to_mrl256(rec["vec_f16"])
                    if v is not None:
                        vecs_256[uid] = v
            loaded = True

    if not loaded and LEGACY_EMBEDDINGS_PATH.exists():
        leg = _load_json_safe_local(LEGACY_EMBEDDINGS_PATH, {})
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
