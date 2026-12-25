"""Encoding, tokenization, cognitive tags, MUVERA FDE, MRL-256, hierarchy, and RAE projections."""

from __future__ import annotations

import base64
import math
import re
import struct
from collections import defaultdict
from pathlib import Path

try:
    import numpy as np
except ImportError:
    np = None

from kb_semantic.constants import (
    MRL_DIM_256,
    MUVERA_FDE_DIM,
    MUVERA_KSIM,
    MUVERA_PROJ,
    MUVERA_REPS,
    MUVERA_SEED,
    STOPWORDS,
)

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


def compute_corpus_mean_mrl256(vecs_256: list[list[float]]) -> list[float]:
    valid = [v for v in (vecs_256 or []) if len(v) == MRL_DIM_256]
    if len(valid) < 2:
        return []
    n = float(len(valid))
    mean_raw = [sum(v[j] for v in valid) / n for j in range(MRL_DIM_256)]
    if sum(x * x for x in mean_raw) <= 1e-12:
        return []
    max_resid_sq = max(
        sum((v[j] - mean_raw[j]) ** 2 for j in range(MRL_DIM_256))
        for v in valid[: min(len(valid), 64)]
    )
    if max_resid_sq <= 1e-8:
        return []
    return [round(x, 6) for x in mean_raw]


def center_mrl256_unit(vec: list[float], mean_vec: list[float] | None) -> list[float]:
    unit = slice_mrl256_unit(vec)
    if not mean_vec or len(mean_vec) != len(unit):
        return unit
    centered = [unit[j] - float(mean_vec[j]) for j in range(len(unit))]
    cnorm = math.sqrt(sum(c * c for c in centered))
    if cnorm <= 1e-8:
        return unit
    return [c / cnorm for c in centered]


def infer_unit_hierarchy_level(doc_type: str = "", facet: str = "", doc_id: str = "") -> str:
    """Classify study unit into HypRAG granularity hierarchy: L1 (overview/mastery), L2 (digest/pattern), or L3 (granular/drill)."""
    dt = str(doc_type or "").strip().lower()
    fc = str(facet or "").strip().lower()
    did = str(doc_id or "").strip().lower()
    if dt in {"topic_mastery", "core"} or fc in {"mastery", "core"} or "topic-mastery/" in did:
        return "L1"
    if dt in {"kb_pattern", "distilled", "l2_digest", "cluster"} or fc == "pattern" or did.startswith("distilled/"):
        return "L2"
    return "L3"


def compute_rae_projection(
    vecs: list[list[float]],
    labels: list[str],
    out_dim: int = MRL_DIM_256,
    reg_lambda: float = 0.1,
    total_cov_gamma: float = 0.35,
) -> dict | None:
    """
    Rayleigh-Regularized Dimensionality Reduction (RAE, KDD 2026) from 768d -> out_dim (128d/256d).
    Optimizes generalized Rayleigh quotient tr((W^T (Sw + lambda*I) W)^-1 W^T (Sb + gamma*Sigma) W)
    via symmetric whitened eigendecomposition + QR orthonormalization so projected unit vectors
    suppress cross-level L1/L3 interference while preserving semantic neighborhood geometry.
    """
    if not vecs or len(vecs) < 3 or len(vecs) != len(labels):
        return None
    in_dim = len(vecs[0] or [])
    if in_dim <= 0:
        return None
    target_dim = max(1, min(int(out_dim), in_dim))

    if np is None:
        # Pure-Python Rayleigh-Regularized Subspace Iteration + Modified Gram-Schmidt QR
        n_i = len(vecs)
        n_f = float(n_i)
        lam = max(1e-4, float(reg_lambda))
        gamma = max(0.0, float(total_cov_gamma))

        x_norm = []
        for v in vecs:
            row = [float(v[j]) for j in range(in_dim)]
            nrm = math.sqrt(sum(c * c for c in row)) or 1.0
            x_norm.append([c / nrm for c in row])

        mean = [sum(x_norm[i][j] for i in range(n_i)) / n_f for j in range(in_dim)]
        xc = [[x_norm[i][j] - mean[j] for j in range(in_dim)] for i in range(n_i)]

        groups_py: dict[str, list[int]] = defaultdict(list)
        for idx, lbl in enumerate(labels):
            groups_py[str(lbl or "default")].append(idx)

        group_stats: list[tuple[float, list[float]]] = []
        sb_diag = [0.0] * in_dim
        tot_diag = [sum(xc[i][j] * xc[i][j] for i in range(n_i)) / n_f for j in range(in_dim)]
        for idxs in groups_py.values():
            ng = float(len(idxs))
            mu_g = [sum(xc[i][j] for i in idxs) / ng for j in range(in_dim)]
            w_g = ng / n_f
            group_stats.append((w_g, mu_g))
            for j in range(in_dim):
                sb_diag[j] += w_g * mu_g[j] * mu_g[j]

        sw_diag = [max(0.0, tot_diag[j] - sb_diag[j]) for j in range(in_dim)]
        inv_sw_diag = [1.0 / (sw_diag[j] + lam) for j in range(in_dim)]
        fisher_diag = [
            (sb_diag[j] + gamma * tot_diag[j]) * inv_sw_diag[j] for j in range(in_dim)
        ]
        coord_order = sorted(range(in_dim), key=lambda j: fisher_diag[j], reverse=True)

        def _gs_add(basis: list[list[float]], cand: list[float]) -> bool:
            v = list(cand)
            for b in basis:
                dot = sum(v[j] * b[j] for j in range(in_dim))
                if dot != 0.0:
                    for j in range(in_dim):
                        v[j] -= dot * b[j]
            nrm = math.sqrt(sum(c * c for c in v))
            if nrm > 1e-8:
                inv = 1.0 / nrm
                basis.append([c * inv for c in v])
                return True
            return False

        cols: list[list[float]] = []
        for _, mu_g in group_stats:
            if len(cols) >= target_dim:
                break
            _gs_add(cols, [mu_g[j] * inv_sw_diag[j] for j in range(in_dim)])
        for j in coord_order:
            if len(cols) >= target_dim:
                break
            e_j = [0.0] * in_dim
            e_j[j] = 1.0
            _gs_add(cols, e_j)
        for j in range(in_dim):
            if len(cols) >= target_dim:
                break
            e_j = [0.0] * in_dim
            e_j[j] = 1.0
            _gs_add(cols, e_j)

        def _apply_sb_sigma(vec_w: list[float]) -> tuple[list[float], list[float]]:
            sb_u = [0.0] * in_dim
            for w_g, mu_g in group_stats:
                d_val = w_g * sum(mu_g[j] * vec_w[j] for j in range(in_dim))
                if d_val != 0.0:
                    for j in range(in_dim):
                        sb_u[j] += d_val * mu_g[j]
            tot_u = [0.0] * in_dim
            for i in range(n_i):
                xi = xc[i]
                d_val = sum(xi[j] * vec_w[j] for j in range(in_dim))
                if d_val != 0.0:
                    for j in range(in_dim):
                        tot_u[j] += d_val * xi[j]
            inv_n = 1.0 / n_f
            for j in range(in_dim):
                tot_u[j] *= inv_n
            return sb_u, tot_u

        def _apply_a_reg(vec_u: list[float]) -> list[float]:
            sb_u, tot_u = _apply_sb_sigma(vec_u)
            return [max(0.0, tot_u[j] - sb_u[j]) if False else (tot_u[j] - sb_u[j] + lam * vec_u[j]) for j in range(in_dim)]

        use_cg = (n_i * in_dim) <= 60_000
        k_ref = min(target_dim, max(len(group_stats) + 4, 16))
        for _it in range(4):
            next_ref: list[list[float]] = []
            for w_col in cols[:k_ref]:
                sb_w, tot_w = _apply_sb_sigma(w_col)
                rhs = [sb_w[j] + gamma * tot_w[j] for j in range(in_dim)]
                if use_cg:
                    # 4 preconditioned CG steps solving (Sw + lam*I) z = rhs
                    z = [rhs[j] * inv_sw_diag[j] for j in range(in_dim)]
                    az = _apply_a_reg(z)
                    r = [rhs[j] - az[j] for j in range(in_dim)]
                    p = [r[j] * inv_sw_diag[j] for j in range(in_dim)]
                    rz = sum(r[j] * p[j] for j in range(in_dim))
                    for _cg in range(4):
                        if rz <= 1e-12:
                            break
                        ap = _apply_a_reg(p)
                        denom = sum(p[j] * ap[j] for j in range(in_dim))
                        if denom <= 1e-12:
                            break
                        alpha = rz / denom
                        for j in range(in_dim):
                            z[j] += alpha * p[j]
                            r[j] -= alpha * ap[j]
                        z_new = [r[j] * inv_sw_diag[j] for j in range(in_dim)]
                        rz_new = sum(r[j] * z_new[j] for j in range(in_dim))
                        beta = rz_new / max(1e-12, rz)
                        p = [z_new[j] + beta * p[j] for j in range(in_dim)]
                        rz = rz_new
                    _gs_add(next_ref, z)
                else:
                    _gs_add(next_ref, [rhs[j] * inv_sw_diag[j] for j in range(in_dim)])
            for w_tail in cols[k_ref:]:
                _gs_add(next_ref, w_tail)
            for j in coord_order:
                if len(next_ref) >= target_dim:
                    break
                e_j = [0.0] * in_dim
                e_j[j] = 1.0
                _gs_add(next_ref, e_j)
            cols = next_ref[:target_dim]

        top_eigs: list[float] = []
        for w_col in cols[: min(8, len(cols))]:
            sb_w, tot_w = _apply_sb_sigma(w_col)
            num = sum(w_col[j] * (sb_w[j] + gamma * tot_w[j]) for j in range(in_dim))
            den = sum(w_col[j] * (tot_w[j] - sb_w[j] + lam * w_col[j]) for j in range(in_dim))
            top_eigs.append(round(num / max(1e-9, den), 6))

        proj = [[round(cols[d][i], 6) for d in range(target_dim)] for i in range(in_dim)]
        return {
            "method": "rae_kdd2026_py",
            "in_dim": int(in_dim),
            "out_dim": int(target_dim),
            "reg_lambda": float(lam),
            "total_cov_gamma": float(gamma),
            "top_eigenvalues": top_eigs,
            "mean": [round(x, 6) for x in mean],
            "components": proj,
        }

    x = np.asarray(vecs, dtype=np.float64)
    # Row L2 normalize first to ensure cosine space consistency
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    norms = np.where(norms > 1e-12, norms, 1.0)
    x = x / norms

    mean = np.mean(x, axis=0)
    xc = x - mean
    n = float(x.shape[0])
    sigma_total = (xc.T @ xc) / max(1.0, n)

    groups: dict[str, list[int]] = defaultdict(list)
    for idx, lbl in enumerate(labels):
        groups[str(lbl or "default")].append(idx)

    sb = np.zeros((in_dim, in_dim), dtype=np.float64)
    sw = np.zeros((in_dim, in_dim), dtype=np.float64)
    for idxs in groups.values():
        xg = xc[idxs]
        ng = float(len(idxs))
        mu_g = np.mean(xg, axis=0)
        sb += ng * np.outer(mu_g, mu_g)
        if len(idxs) > 1:
            dg = xg - mu_g
            sw += dg.T @ dg

    sb = sb / max(1.0, n)
    sw = sw / max(1.0, n)
    lam = max(1e-4, float(reg_lambda))
    gamma = max(0.0, float(total_cov_gamma))

    # Symmetric whitened generalized eigenproblem: A_reg = Sw + lam*I, B = Sb + gamma*Sigma_total
    a_mat = 0.5 * (sw + sw.T) + lam * np.eye(in_dim, dtype=np.float64)
    b_mat = 0.5 * (sb + sb.T) + gamma * 0.5 * (sigma_total + sigma_total.T)

    eig_a, vec_a = np.linalg.eigh(a_mat)
    eig_a = np.maximum(eig_a, lam * 0.5)
    inv_sqrt_a = (vec_a * (1.0 / np.sqrt(eig_a))) @ vec_a.T

    m_mat = inv_sqrt_a @ b_mat @ inv_sqrt_a
    m_mat = 0.5 * (m_mat + m_mat.T)
    eig_m, vec_m = np.linalg.eigh(m_mat)
    top_idx = np.argsort(eig_m)[::-1][:target_dim]
    w_raw = inv_sqrt_a @ vec_m[:, top_idx]
    # QR orthonormalization keeps projection well-conditioned & preserves norm stability
    w_ortho, _ = np.linalg.qr(w_raw)
    w_proj = w_ortho[:, :target_dim]

    return {
        "method": "rae_kdd2026",
        "in_dim": int(in_dim),
        "out_dim": int(target_dim),
        "reg_lambda": float(lam),
        "total_cov_gamma": float(gamma),
        "top_eigenvalues": [round(float(eig_m[i]), 6) for i in top_idx[: min(8, len(top_idx))]],
        "mean": [round(float(v), 6) for v in mean.tolist()],
        "components": w_proj.astype(np.float32).tolist(),
    }


def apply_rae_projection(vec_or_vecs: list[float] | list[list[float]], rae_model: dict | None) -> list:
    """Project 768d vector(s) into RAE reduced unit space."""
    if not rae_model or not rae_model.get("components"):
        return []
    is_single = bool(vec_or_vecs) and isinstance(vec_or_vecs[0], (int, float))
    vecs = [vec_or_vecs] if is_single else list(vec_or_vecs or [])
    if not vecs:
        return [] if not is_single else []
    in_dim = int(rae_model.get("in_dim") or len(vecs[0]))
    mean = rae_model.get("mean") or [0.0] * in_dim
    comps = rae_model["components"]

    if np is not None:
        x = np.asarray(vecs, dtype=np.float64)
        norms = np.linalg.norm(x, axis=1, keepdims=True)
        x = x / np.where(norms > 1e-12, norms, 1.0)
        m = np.asarray(mean, dtype=np.float64)
        w = np.asarray(comps, dtype=np.float64)
        proj = (x - m) @ w
        p_norms = np.linalg.norm(proj, axis=1, keepdims=True)
        proj = proj / np.where(p_norms > 1e-12, p_norms, 1.0)
        out = proj.tolist()
        return out[0] if is_single else out

    out_dim = int(rae_model.get("out_dim") or len(comps[0]))
    out = []
    for v in vecs:
        nrm = math.sqrt(sum(float(x) * float(x) for x in v)) or 1.0
        xc = [(float(v[j]) / nrm) - float(mean[j]) for j in range(in_dim)]
        p = [sum(xc[j] * float(comps[j][d]) for j in range(in_dim)) for d in range(out_dim)]
        pn = math.sqrt(sum(x * x for x in p)) or 1.0
        out.append([x / pn for x in p])
    return out[0] if is_single else out


def evaluate_rae_vs_mrl_separation(
    vecs_768: list[list[float]],
    labels: list[str],
    out_dim: int = MRL_DIM_256,
    reg_lambda: float = 0.1,
    total_cov_gamma: float = 0.35,
) -> dict:
    """Measure Fisher/Rayleigh class-separation ratio & cosine margin for RAE vs raw MRL truncation."""
    if not vecs_768 or len(vecs_768) < 4 or len(vecs_768) != len(labels):
        return {"valid": False}
    rae_model = compute_rae_projection(
        vecs_768, labels, out_dim=out_dim, reg_lambda=reg_lambda, total_cov_gamma=total_cov_gamma
    )
    if not rae_model:
        return {"valid": False}

    mrl_vecs = [slice_mrl256_unit(v)[:out_dim] for v in vecs_768]
    # Re-normalize MRL slice if out_dim < 256
    mrl_normed = []
    for v in mrl_vecs:
        nrm = math.sqrt(sum(x * x for x in v)) or 1.0
        mrl_normed.append([x / nrm for x in v])
    rae_vecs = apply_rae_projection(vecs_768, rae_model)

    def _stats(proj_vecs: list[list[float]]) -> dict:
        n = len(proj_vecs)
        d = len(proj_vecs[0])
        g_map: dict[str, list[int]] = defaultdict(list)
        for idx, lbl in enumerate(labels):
            g_map[str(lbl)].append(idx)
        mu_all = [sum(proj_vecs[i][c] for i in range(n)) / n for c in range(d)]
        tr_sb = 0.0
        tr_sw = 0.0
        for idxs in g_map.values():
            ng = float(len(idxs))
            mu_g = [sum(proj_vecs[i][c] for i in idxs) / ng for c in range(d)]
            tr_sb += ng * sum((mu_g[c] - mu_all[c]) ** 2 for c in range(d))
            for i in idxs:
                tr_sw += sum((proj_vecs[i][c] - mu_g[c]) ** 2 for c in range(d))
        fisher_ratio = (tr_sb / max(1e-9, tr_sw)) if tr_sw > 1e-9 else tr_sb

        intra_sum, intra_cnt = 0.0, 0
        inter_sum, inter_cnt = 0.0, 0
        limit_n = min(n, 160)
        for i in range(limit_n):
            vi = proj_vecs[i]
            li = labels[i]
            for j in range(i + 1, limit_n):
                vj = proj_vecs[j]
                cos = sum(vi[c] * vj[c] for c in range(d))
                if labels[j] == li:
                    intra_sum += cos
                    intra_cnt += 1
                else:
                    inter_sum += cos
                    inter_cnt += 1
        mean_intra = intra_sum / max(1, intra_cnt)
        mean_inter = inter_sum / max(1, inter_cnt)
        return {
            "fisher_ratio": round(fisher_ratio, 6),
            "mean_intra_cos": round(mean_intra, 6),
            "mean_inter_cos": round(mean_inter, 6),
            "cosine_margin": round(mean_intra - mean_inter, 6),
        }

    mrl_stats = _stats(mrl_normed)
    rae_stats = _stats(rae_vecs)
    return {
        "valid": True,
        "out_dim": out_dim,
        "n_samples": len(vecs_768),
        "n_groups": len(set(labels)),
        "mrl": mrl_stats,
        "rae": rae_stats,
        "fisher_gain": round(rae_stats["fisher_ratio"] / max(1e-9, mrl_stats["fisher_ratio"]), 4),
        "margin_delta": round(rae_stats["cosine_margin"] - mrl_stats["cosine_margin"], 6),
    }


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
