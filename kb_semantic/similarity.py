"""TF-IDF, BM25F, capped Chamfer, lexical subclauses, and pairwise similarity scoring."""

from __future__ import annotations

import math
import re
from collections import Counter

try:
    import numpy as np
except ImportError:
    np = None

try:
    from scipy import sparse as sp_sparse
except ImportError:
    sp_sparse = None

from kb_semantic.constants import BM25F_SYNONYMS, EMBED_DIMS
from kb_semantic.hierarchy_rae import cosine_dense_py, tokenize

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


def _capped_chamfer_scores_from_sim_matrix_with_risk(
    sims: list[list[float]],
    max_wins_per_doc: int | None = None,
    cardinality_alpha: float = 0.035,
    cardinality_norm: bool = True,
    risk_lambda: float = 0.25,
) -> tuple[float, float, float, bool, float, float]:
    """
    Capacity-Capped + Boilerplate-Spike-Resilient + Sub-Query-Risk-Minimized Multi-Vector MaxSim.
    Returns (chamfer, capped_mean, capped_peak, spike_flagged, min_clause_sim, clause_risk).
    """
    n_q = len(sims)
    n_doc = len(sims[0]) if n_q else 0
    if n_q == 0 or n_doc == 0:
        return 0.0, 0.0, 0.0, False, 0.0, 0.0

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
    capped_min = min(row_top1)
    q_clause_scores = list(row_top1)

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
        q_clause_scores = q_score
        capped_peak = max(q_score)
        capped_mean = sum(q_score) / n_q
        capped_min = min(q_score)
        if spike_flagged:
            capped_mean = 0.55 * capped_mean + 0.45 * top2_mean
            capped_peak = 0.70 * capped_peak + 0.30 * top2_mean
            capped_min = min(capped_min, top2_mean)

    downside_dev = 0.0
    if n_q >= 2:
        q_raw_mean = sum(q_clause_scores) / n_q
        down_sq = sum(max(0.0, q_raw_mean - s) ** 2 for s in q_clause_scores)
        downside_dev = math.sqrt(down_sq / n_q)

    card_scale = (
        1.0
        if (not cardinality_norm or n_doc <= 8)
        else 1.0 / (1.0 + cardinality_alpha * math.log2(n_doc / 4.0))
    )
    base_capped = (
        max(0.0, 0.25 * capped_peak + 0.55 * capped_mean + 0.20 * capped_min - risk_lambda * downside_dev)
        if n_q > 1
        else capped_peak
    )
    return base_capped * card_scale, capped_mean * card_scale, capped_peak * card_scale, spike_flagged, capped_min, downside_dev


def _capped_chamfer_scores_from_sim_matrix(
    sims: list[list[float]],
    max_wins_per_doc: int | None = None,
    cardinality_alpha: float = 0.035,
    cardinality_norm: bool = True,
    risk_lambda: float = 0.25,
) -> tuple[float, float, float, bool]:
    """
    Capacity-Capped + Boilerplate-Spike-Resilient + Sub-Query-Risk-Minimized Multi-Vector MaxSim.
    Returns (chamfer, capped_mean, capped_peak, spike_flagged).
    """
    ch, c_mean, c_peak, spike, _, _ = _capped_chamfer_scores_from_sim_matrix_with_risk(
        sims,
        max_wins_per_doc=max_wins_per_doc,
        cardinality_alpha=cardinality_alpha,
        cardinality_norm=cardinality_norm,
        risk_lambda=risk_lambda,
    )
    return ch, c_mean, c_peak, spike


def extract_lexical_subclauses(q_clean: str) -> list[tuple[list[str], list[str]]]:
    """Split multi-constraint queries into distinct lexical sub-clauses for downside coverage risk."""
    clean = str(q_clean or "").strip()
    if not clean:
        return []
    raw_parts = [
        p.strip()
        for p in re.split(r"[,;+]|(?:\s+(?:where|and|vs|with|but|or)\s+)", clean, flags=re.IGNORECASE)
        if p and len(p.strip()) >= 3
    ]
    if len(raw_parts) < 2:
        return []
    out: list[tuple[list[str], list[str]]] = []
    seen_sig: set[str] = set()
    for part in raw_parts[:5]:
        orig, syns = _expand_bm25f_tokens(tokenize(part))
        if not orig:
            continue
        sig = "|".join(sorted(orig))
        if sig in seen_sig:
            continue
        seen_sig.add(sig)
        out.append((orig, syns))
    return out if len(out) >= 2 else []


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
