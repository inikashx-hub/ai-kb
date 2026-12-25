from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import random
import re
import struct
from collections import Counter, defaultdict
from pathlib import Path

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

from kb_build.constants import (
    SIDX_SHORT_WHITELIST,
    SIDX_STOPWORDS,
)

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

def _sidx_tokenize_local(text: str) -> list[str]:
    return [
        t for t in tokenize_search_terms(text)
        if (len(t) >= 3 or t in SIDX_SHORT_WHITELIST) and t not in SIDX_STOPWORDS
    ]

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
        meta_toks = set(_sidx_tokenize_local(" ".join(meta_phrases)))

        # Add clean hyphenated 2-token slugs from short metadata labels (e.g. "predicative-only", "section-45za")
        for label in [
            *(u.get("concepts") or []),
            *(u.get("subtypes") or []),
            *(u.get("archetypes") or []),
            *(u.get("sections") or []),
        ]:
            parts = [p for p in _sidx_tokenize_local(str(label)) if _is_valid_bridge_token(p)]
            if 2 <= len(parts) <= 4:
                for i in range(len(parts) - 1):
                    slug = f"{parts[i]}-{parts[i + 1]}"
                    if 5 <= len(slug) <= 40:
                        meta_toks.add(slug)

        q_kw_toks = set(_sidx_tokenize_local(" ".join([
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
