"""HippoRAG 2 banking entity seed graph, bipartite entity-passage graph, and PPR scoring."""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict

from kb_semantic.constants import DEFAULT_EXAM, STOPWORDS

DEFAULT_BANKING_ENTITY_CHAINS: dict[str, list[dict]] = {
    "rbi": [
        {"to": "mpc", "w": 0.90, "rel": "governs"},
        {"to": "monetary-policy", "w": 0.90, "rel": "sets"},
        {"to": "basel-iii", "w": 0.72, "rel": "enforces"},
        {"to": "psl", "w": 0.74, "rel": "mandates"},
        {"to": "pca", "w": 0.68, "rel": "supervises"},
        {"to": "cbdc", "w": 0.62, "rel": "issues"},
    ],
    "mpc": [
        {"to": "repo-rate", "w": 0.92, "rel": "decides"},
        {"to": "sdf", "w": 0.80, "rel": "corridor"},
        {"to": "msf", "w": 0.80, "rel": "corridor"},
        {"to": "inflation-targeting", "w": 0.86, "rel": "mandate"},
        {"to": "cpi", "w": 0.78, "rel": "target_index"},
        {"to": "section-45zb", "w": 0.70, "rel": "statutory"},
    ],
    "monetary-policy": [
        {"to": "repo-rate", "w": 0.92, "rel": "instrument"},
        {"to": "crr", "w": 0.82, "rel": "instrument"},
        {"to": "slr", "w": 0.82, "rel": "instrument"},
        {"to": "omo", "w": 0.76, "rel": "instrument"},
        {"to": "monetary-transmission", "w": 0.86, "rel": "outcome"},
        {"to": "inflation-targeting", "w": 0.80, "rel": "objective"},
    ],
    "repo-rate": [
        {"to": "eblr", "w": 0.90, "rel": "transmits_to"},
        {"to": "mclr", "w": 0.82, "rel": "transmits_to"},
        {"to": "sdf", "w": 0.84, "rel": "laf_corridor"},
        {"to": "msf", "w": 0.84, "rel": "laf_corridor"},
        {"to": "nim", "w": 0.76, "rel": "impacts"},
        {"to": "monetary-transmission", "w": 0.84, "rel": "drives"},
    ],
    "repo": [
        {"to": "repo-rate", "w": 0.95, "rel": "alias"},
        {"to": "eblr", "w": 0.86, "rel": "transmits_to"},
        {"to": "sdf", "w": 0.80, "rel": "laf_corridor"},
        {"to": "msf", "w": 0.80, "rel": "laf_corridor"},
    ],
    "sdf": [
        {"to": "laf", "w": 0.88, "rel": "floor"},
        {"to": "repo-rate", "w": 0.84, "rel": "corridor"},
        {"to": "reverse-repo", "w": 0.82, "rel": "contrasts_with"},
        {"to": "liquidity", "w": 0.80, "rel": "absorbs"},
    ],
    "msf": [
        {"to": "laf", "w": 0.88, "rel": "ceiling"},
        {"to": "repo-rate", "w": 0.84, "rel": "corridor"},
        {"to": "slr", "w": 0.76, "rel": "carve_out"},
        {"to": "bank-rate", "w": 0.82, "rel": "aligned_with"},
    ],
    "crr": [
        {"to": "ndtl", "w": 0.90, "rel": "base"},
        {"to": "liquidity", "w": 0.84, "rel": "drains"},
        {"to": "nim", "w": 0.72, "rel": "impacts"},
        {"to": "monetary-transmission", "w": 0.74, "rel": "channel"},
    ],
    "slr": [
        {"to": "ndtl", "w": 0.90, "rel": "base"},
        {"to": "g-sec", "w": 0.86, "rel": "held_as"},
        {"to": "lcr", "w": 0.82, "rel": "overlaps_with"},
        {"to": "t-bills", "w": 0.78, "rel": "held_as"},
    ],
    "ndtl": [
        {"to": "crr", "w": 0.88, "rel": "determines"},
        {"to": "slr", "w": 0.88, "rel": "determines"},
        {"to": "lcr", "w": 0.70, "rel": "liquidity_link"},
    ],
    "eblr": [
        {"to": "mclr", "w": 0.84, "rel": "successor"},
        {"to": "nim", "w": 0.80, "rel": "impacts"},
        {"to": "msme-credit", "w": 0.76, "rel": "prices"},
        {"to": "monetary-transmission", "w": 0.88, "rel": "accelerates"},
    ],
    "mclr": [
        {"to": "eblr", "w": 0.82, "rel": "benchmark_shift"},
        {"to": "nim", "w": 0.78, "rel": "impacts"},
        {"to": "deposit-rates", "w": 0.74, "rel": "funding_cost"},
    ],
    "nim": [
        {"to": "casa", "w": 0.80, "rel": "funding_mix"},
        {"to": "npa", "w": 0.76, "rel": "eroded_by"},
        {"to": "credit-growth", "w": 0.74, "rel": "driver"},
        {"to": "basel-iii", "w": 0.64, "rel": "capital_return"},
    ],
    "g-sec": [
        {"to": "slr", "w": 0.84, "rel": "eligible"},
        {"to": "omo", "w": 0.82, "rel": "traded_in"},
        {"to": "lcr", "w": 0.78, "rel": "hqla"},
        {"to": "yield-curve", "w": 0.76, "rel": "benchmark"},
    ],
    "omo": [
        {"to": "g-sec", "w": 0.86, "rel": "uses"},
        {"to": "liquidity", "w": 0.86, "rel": "manages"},
        {"to": "yield-curve", "w": 0.72, "rel": "signals"},
    ],
    "basel-iii": [
        {"to": "crar", "w": 0.94, "rel": "mandates"},
        {"to": "cet1", "w": 0.88, "rel": "tier1"},
        {"to": "lcr", "w": 0.86, "rel": "liquidity"},
        {"to": "nsfr", "w": 0.82, "rel": "funding"},
        {"to": "ccb", "w": 0.80, "rel": "buffer"},
        {"to": "pca", "w": 0.76, "rel": "trigger"},
        {"to": "rwa", "w": 0.82, "rel": "denominator"},
        {"to": "msme-credit", "w": 0.68, "rel": "risk_weight_effect"},
    ],
    "crar": [
        {"to": "basel-iii", "w": 0.90, "rel": "framework"},
        {"to": "cet1", "w": 0.86, "rel": "component"},
        {"to": "rwa", "w": 0.84, "rel": "denominator"},
        {"to": "pca", "w": 0.80, "rel": "threshold"},
        {"to": "npa", "w": 0.76, "rel": "pressure"},
        {"to": "provisioning", "w": 0.72, "rel": "absorbs"},
    ],
    "lcr": [
        {"to": "slr", "w": 0.80, "rel": "carve_out"},
        {"to": "hqla", "w": 0.86, "rel": "numerator"},
        {"to": "nsfr", "w": 0.82, "rel": "pair_ratio"},
        {"to": "basel-iii", "w": 0.84, "rel": "framework"},
    ],
    "psl": [
        {"to": "anbc", "w": 0.94, "rel": "base"},
        {"to": "msme-credit", "w": 0.88, "rel": "sub_sector"},
        {"to": "financial-inclusion", "w": 0.88, "rel": "descriptive_angle"},
        {"to": "pslc", "w": 0.80, "rel": "trading_tool"},
        {"to": "ridf", "w": 0.80, "rel": "shortfall_penalty"},
        {"to": "agriculture", "w": 0.78, "rel": "sub_sector"},
        {"to": "climate-finance", "w": 0.68, "rel": "renewable_energy"},
        {"to": "npa", "w": 0.66, "rel": "asset_quality"},
    ],
    "anbc": [
        {"to": "psl", "w": 0.92, "rel": "denominator"},
        {"to": "ceobe", "w": 0.84, "rel": "alternative"},
    ],
    "npa": [
        {"to": "provisioning", "w": 0.88, "rel": "requires"},
        {"to": "pcr", "w": 0.84, "rel": "coverage"},
        {"to": "pca", "w": 0.82, "rel": "trigger"},
        {"to": "ibc", "w": 0.82, "rel": "resolution"},
        {"to": "narcl", "w": 0.76, "rel": "bad_bank"},
        {"to": "sarfaesi", "w": 0.76, "rel": "recovery"},
        {"to": "crar", "w": 0.74, "rel": "erodes"},
        {"to": "asset-quality", "w": 0.84, "rel": "descriptive_angle"},
    ],
    "pca": [
        {"to": "crar", "w": 0.88, "rel": "indicator"},
        {"to": "npa", "w": 0.86, "rel": "indicator"},
        {"to": "leverage-ratio", "w": 0.78, "rel": "indicator"},
        {"to": "basel-iii", "w": 0.72, "rel": "framework"},
    ],
    "nbfc": [
        {"to": "scale-based-regulation", "w": 0.88, "rel": "framework"},
        {"to": "co-lending", "w": 0.82, "rel": "psl_link"},
        {"to": "psl", "w": 0.72, "rel": "on_lending"},
        {"to": "financial-inclusion", "w": 0.76, "rel": "descriptive_angle"},
        {"to": "crar", "w": 0.70, "rel": "capital_norm"},
    ],
    "monetary-transmission": [
        {"to": "eblr", "w": 0.86, "rel": "channel"},
        {"to": "mclr", "w": 0.80, "rel": "channel"},
        {"to": "inflation-targeting", "w": 0.82, "rel": "goal"},
        {"to": "credit-growth", "w": 0.78, "rel": "macro_effect"},
    ],
    "financial-inclusion": [
        {"to": "psl", "w": 0.84, "rel": "policy_lever"},
        {"to": "msme-credit", "w": 0.80, "rel": "pillar"},
        {"to": "upi", "w": 0.80, "rel": "digital_rail"},
        {"to": "cbdc", "w": 0.72, "rel": "innovation"},
        {"to": "pmjdy", "w": 0.82, "rel": "flagship"},
        {"to": "digital-lending", "w": 0.74, "rel": "extension"},
    ],
    "msme-credit": [
        {"to": "psl", "w": 0.86, "rel": "eligible"},
        {"to": "cgtmse", "w": 0.82, "rel": "guarantee"},
        {"to": "treds", "w": 0.78, "rel": "receivables"},
        {"to": "financial-inclusion", "w": 0.80, "rel": "descriptive_angle"},
    ],
    "cbdc": [
        {"to": "e-rupee", "w": 0.90, "rel": "alias"},
        {"to": "upi", "w": 0.78, "rel": "interoperability"},
        {"to": "monetary-policy", "w": 0.70, "rel": "transmission_impact"},
        {"to": "financial-inclusion", "w": 0.76, "rel": "descriptive_angle"},
    ],
    "climate-finance": [
        {"to": "green-deposits", "w": 0.84, "rel": "instrument"},
        {"to": "psl", "w": 0.74, "rel": "renewable_quota"},
        {"to": "rbi", "w": 0.70, "rel": "guidance"},
        {"to": "esg", "w": 0.76, "rel": "framework"},
    ],
    "digital-lending": [
        {"to": "fintech", "w": 0.82, "rel": "ecosystem"},
        {"to": "kfs", "w": 0.80, "rel": "disclosure"},
        {"to": "nbfc", "w": 0.74, "rel": "regulated_entity"},
        {"to": "financial-inclusion", "w": 0.74, "rel": "descriptive_angle"},
    ],
}

_BIPARTITE_STOPWORDS = STOPWORDS | {
    "bank", "banks", "banking", "india", "indian", "sbi", "po", "exam",
    "prelims", "mains", "general", "awareness", "ga", "explain", "describe",
    "current", "latest", "impact", "notes", "chapter", "session", "question",
}


def normalize_entity_node_id(raw: str) -> str:
    s = str(raw or "").strip().lower()
    s = re.sub(r"[\u2013\u2014_/]+", "-", s)
    s = re.sub(r"[^a-z0-9.\-%]+", "-", s)
    s = re.sub(r"-+", "-", s).strip(".-%")
    if not s or len(s) < 2 or len(s) > 48:
        return ""
    if s in _BIPARTITE_STOPWORDS:
        return ""
    if s.isdigit() and len(s) <= 2:
        return ""
    return s


def _passage_node_id_for_doc(doc: dict) -> str:
    explicit_pid = str(doc.get("passage_id") or "").strip()
    if explicit_pid:
        return explicit_pid
    doc_id = str(doc.get("doc_id") or "").strip()
    exam = str(doc.get("exam") or DEFAULT_EXAM).strip()
    subj = str(doc.get("subject") or "").strip()
    slug = str(doc.get("topic_slug") or "").strip()
    if exam and subj and slug and doc.get("doc_type") != "core":
        return f"t:{exam}/{subj}/{slug}"
    return f"t:{doc_id}" if doc_id else ""


def extract_doc_entities_for_bipartite(doc: dict, max_entities: int = 24) -> list[tuple[str, float, str]]:
    """Extract weighted entity terms from a semantic.py doc record for HippoRAG 2 bipartite indexing."""
    best: dict[str, tuple[float, str]] = {}

    def _add(raw_val: str, weight: float, kind: str) -> None:
        nid = normalize_entity_node_id(raw_val)
        if not nid:
            return
        prev = best.get(nid)
        if prev is None or weight > prev[0]:
            best[nid] = (round(float(weight), 4), kind)

    for c in (doc.get("concepts") or []):
        _add(str(c), 0.92, "concept")
    for h in (doc.get("hooks") or []):
        _add(str(h), 0.85, "hook")
    for a in (doc.get("archetypes") or []):
        _add(str(a), 0.80, "archetype")
    for st in (doc.get("subtypes") or []):
        _add(str(st), 0.74, "subtype")
    for kw in (doc.get("keywords") or doc.get("top_keywords") or [])[:12]:
        _add(str(kw), 0.68, "keyword")

    title_txt = str(doc.get("title") or "")
    for tok in re.split(r"[\s,;:()/&|]+", title_txt):
        _add(tok, 0.70, "title")

    # Detect multi-word banking chain phrases inside title + summary + concepts + sections + keywords
    hay = " ".join([
        title_txt,
        str(doc.get("summary") or doc.get("preview") or "")[:800],
        " ".join(str(x) for x in (doc.get("concepts") or [])),
        " ".join(str(x) for x in (doc.get("sections") or [])[:6]),
        " ".join(str(x) for x in (doc.get("keywords") or doc.get("top_keywords") or [])[:12]),
    ]).lower()
    for chain_key in DEFAULT_BANKING_ENTITY_CHAINS:
        if "-" in chain_key:
            phrase = chain_key.replace("-", " ")
            if chain_key in hay or phrase in hay:
                _add(chain_key, 0.94, "domain_entity")
        elif re.search(rf"\b{re.escape(chain_key)}\b", hay):
            _add(chain_key, 0.88, "domain_entity")

    ordered = sorted(best.items(), key=lambda kv: (-kv[1][0], kv[0]))[: max(1, int(max_entities))]
    return [(ent, w, kind) for ent, (w, kind) in ordered]


def build_bipartite_entity_passage_graph(
    docs: list[dict],
    extra_entity_chains: dict[str, list[dict]] | None = None,
    include_default_chains: bool = True,
    max_entities_per_doc: int = 24,
    max_passages_per_entity: int = 40,
) -> dict:
    """
    Build a HippoRAG 2 (arXiv:2502.14802) bipartite entity–passage graph for semantic_graph.json.
    Stores entity_to_passages, passage_to_entities, IDF specificity weights, and associative
    entity_chains (domain banking policy -> instrument -> Basel/PSL -> descriptive + PMI co-occurrence).
    """
    e2p: dict[str, dict[str, dict]] = defaultdict(dict)
    p2e: dict[str, dict[str, dict]] = defaultdict(dict)
    chains: dict[str, dict[str, dict]] = defaultdict(dict)
    co_counts: Counter = Counter()
    ent_doc_counts: Counter = Counter()
    passages_seen: set[str] = set()

    def _add_chain(src_raw: str, dst_raw: str, weight: float, rel: str = "co_mention") -> None:
        src = normalize_entity_node_id(src_raw)
        dst = normalize_entity_node_id(dst_raw)
        if not src or not dst or src == dst or weight <= 0.0:
            return
        prev = chains[src].get(dst)
        if prev is None or weight > prev["w"]:
            chains[src][dst] = {"to": dst, "w": round(float(weight), 4), "rel": rel}

    for doc in (docs or []):
        pid = _passage_node_id_for_doc(doc)
        if not pid:
            continue
        passages_seen.add(pid)
        doc_id = str(doc.get("doc_id") or "")
        extracted = extract_doc_entities_for_bipartite(doc, max_entities=max_entities_per_doc)
        doc_ents = [ent for ent, _w, _k in extracted]
        for ent, w, kind in extracted:
            prev_p = e2p[ent].get(pid)
            if prev_p is None or w > prev_p["w"]:
                edge = {"id": pid, "w": round(float(w), 4), "kind": kind}
                if doc_id:
                    edge["doc_id"] = doc_id
                e2p[ent][pid] = edge
            prev_e = p2e[pid].get(ent)
            if prev_e is None or w > prev_e["w"]:
                p2e[pid][ent] = {"entity": ent, "w": round(float(w), 4), "kind": kind}
            ent_doc_counts[ent] += 1

        # Track pairwise entity co-occurrence across the same doc (capped to top 10 entities)
        top_co = doc_ents[:10]
        for i in range(len(top_co)):
            for j in range(i + 1, len(top_co)):
                a, b = (top_co[i], top_co[j]) if top_co[i] < top_co[j] else (top_co[j], top_co[i])
                co_counts[(a, b)] += 1

    # Add PMI-inspired co-occurrence entity links for pairs appearing together in >= 2 docs
    total_docs = max(1, len(docs or []))
    for (a, b), cnt in co_counts.items():
        if cnt < 2:
            continue
        da = max(1, ent_doc_counts[a])
        db = max(1, ent_doc_counts[b])
        denom = math.sqrt(da * db)
        strength = min(0.88, max(0.25, (cnt / denom) * (1.0 + 0.1 * math.log1p(total_docs / max(1, cnt)))))
        _add_chain(a, b, strength, "co_occur")
        _add_chain(b, a, strength, "co_occur")

    if include_default_chains:
        for src, edge_list in DEFAULT_BANKING_ENTITY_CHAINS.items():
            for edge in edge_list:
                _add_chain(src, edge["to"], float(edge["w"]), str(edge.get("rel") or "banking_chain"))
                _add_chain(edge["to"], src, float(edge["w"]) * 0.62, f"{edge.get('rel') or 'banking_chain'}_rev")

    if isinstance(extra_entity_chains, dict):
        for src, edge_list in extra_entity_chains.items():
            if not isinstance(edge_list, list):
                continue
            for edge in edge_list:
                if isinstance(edge, dict) and edge.get("to"):
                    _add_chain(src, str(edge["to"]), float(edge.get("w") or 0.65), str(edge.get("rel") or "extra"))

    total_passages = max(1, len(passages_seen))
    entity_to_passages_out: dict[str, list[dict]] = {}
    passage_to_entities_out: dict[str, list[dict]] = {}
    entity_idf: dict[str, float] = {}
    edge_count = 0

    for ent in sorted(e2p.keys()):
        kept = sorted(e2p[ent].values(), key=lambda x: (-x["w"], x["id"]))[: max(1, int(max_passages_per_entity))]
        if not kept:
            continue
        entity_to_passages_out[ent] = kept
        edge_count += len(kept)
        entity_idf[ent] = round(math.log(1.0 + total_passages / (1.0 + len(kept))), 4)

    for pid in sorted(p2e.keys()):
        kept = [
            e
            for e in sorted(p2e[pid].values(), key=lambda x: (-x["w"], x["entity"]))
            if e["entity"] in entity_to_passages_out
        ][: max(1, int(max_entities_per_doc))]
        if kept:
            passage_to_entities_out[pid] = kept

    entity_chains_out: dict[str, list[dict]] = {}
    chain_edge_count = 0
    for src in sorted(chains.keys()):
        kept = sorted(chains[src].values(), key=lambda x: (-x["w"], x["to"]))[:10]
        if kept:
            entity_chains_out[src] = kept
            chain_edge_count += len(kept)

    all_entities = set(entity_to_passages_out.keys()) | set(entity_chains_out.keys())
    for edge_list in entity_chains_out.values():
        for edge in edge_list:
            all_entities.add(edge["to"])

    return {
        "version": 1,
        "entities": sorted(all_entities),
        "passages": sorted(passage_to_entities_out.keys()),
        "entity_to_passages": entity_to_passages_out,
        "passage_to_entities": passage_to_entities_out,
        "entity_chains": entity_chains_out,
        "entity_idf": entity_idf,
        "stats": {
            "entity_count": len(all_entities),
            "passage_count": len(passage_to_entities_out),
            "edge_count": edge_count,
            "chain_edge_count": chain_edge_count,
        },
    }


def compute_ppr_scores(
    bipartite_graph: dict,
    seed_entities: list[str] | None = None,
    seed_passages: list[str] | None = None,
    alpha: float = 0.45,
    max_iter: int = 24,
    tol: float = 1e-5,
    top_k: int = 12,
    chain_transition_share: float = 0.50,
) -> dict:
    """
    Pure-Python deterministic power-iteration Personalized PageRank (HippoRAG 2)
    matching src/research/data/search/hipporag-ppr.ts.
    """
    clamped_alpha = max(0.15, min(0.92, float(alpha)))
    eff_chain_share = max(0.0, min(0.9, float(chain_transition_share)))
    e2p = bipartite_graph.get("entity_to_passages") or {}
    p2e = bipartite_graph.get("passage_to_entities") or {}
    chains = bipartite_graph.get("entity_chains") or {}
    idf_map = bipartite_graph.get("entity_idf") or {}

    ent_set: set[str] = set()
    pas_set: set[str] = set()
    for e, edges in e2p.items():
        ent_set.add(e)
        for edge in edges or []:
            if edge.get("id"):
                pas_set.add(edge["id"])
    for p, edges in p2e.items():
        pas_set.add(p)
        for edge in edges or []:
            if edge.get("entity"):
                ent_set.add(edge["entity"])
    for e, edges in chains.items():
        ent_set.add(e)
        for edge in edges or []:
            if edge.get("to"):
                ent_set.add(edge["to"])

    ent_list = sorted(ent_set)
    pas_list = sorted(pas_set)
    num_e = len(ent_list)
    num_p = len(pas_list)
    n_nodes = num_e + num_p
    if n_nodes == 0:
        return {"active": False, "iterations": 0, "converged": True, "ranked": [], "scores": {}}

    node_idx: dict[str, int] = {}
    for i, e in enumerate(ent_list):
        node_idx[f"E:{e}"] = i
    for i, p in enumerate(pas_list):
        node_idx[f"P:{p}"] = num_e + i

    active_seed_ents: list[str] = []
    for raw_e in (seed_entities or []):
        ne = normalize_entity_node_id(raw_e)
        if ne and ne in ent_set and ne not in active_seed_ents:
            active_seed_ents.append(ne)
    active_seed_pass: list[str] = []
    for raw_p in (seed_passages or []):
        np_id = raw_p if str(raw_p).startswith(("t:", "g:")) else f"t:{str(raw_p).strip()}"
        if np_id in pas_set and np_id not in active_seed_pass:
            active_seed_pass.append(np_id)

    if not active_seed_ents and not active_seed_pass:
        return {"active": False, "iterations": 0, "converged": True, "ranked": [], "scores": {}}

    # Row-stochastic transition adjacency
    out_edges: list[list[tuple[int, float]]] = [[] for _ in range(n_nodes)]
    for i, ent in enumerate(ent_list):
        pe = e2p.get(ent) or []
        ce = chains.get(ent) or []
        p_budget = (1.0 - eff_chain_share) if (pe and ce) else (1.0 if pe else 0.0)
        c_budget = eff_chain_share if (pe and ce) else (1.0 if ce else 0.0)
        if pe:
            p_sum = sum(max(0.01, float(x.get("w") or 0.5)) for x in pe)
            if p_sum > 0:
                for x in pe:
                    j = node_idx.get(f"P:{x.get('id', '')}")
                    if j is not None:
                        out_edges[i].append((j, (max(0.01, float(x.get("w") or 0.5)) / p_sum) * p_budget))
        if ce:
            c_sum = sum(max(0.01, float(x.get("w") or 0.5)) for x in ce)
            if c_sum > 0:
                for x in ce:
                    j = node_idx.get(f"E:{x.get('to', '')}")
                    if j is not None:
                        out_edges[i].append((j, (max(0.01, float(x.get("w") or 0.5)) / c_sum) * c_budget))

    for i, pid in enumerate(pas_list):
        ee = p2e.get(pid) or []
        e_sum = sum(max(0.01, float(x.get("w") or 0.5)) * max(0.25, float(idf_map.get(x.get("entity", ""), 1.0))) for x in ee)
        if e_sum > 0:
            for x in ee:
                ent_name = x.get("entity", "")
                j = node_idx.get(f"E:{ent_name}")
                if j is not None:
                    w = max(0.01, float(x.get("w") or 0.5)) * max(0.25, float(idf_map.get(ent_name, 1.0)))
                    out_edges[num_e + i].append((j, w / e_sum))

    s = [0.0] * n_nodes
    ent_share = 0.72 if (active_seed_ents and active_seed_pass) else (1.0 if active_seed_ents else 0.0)
    pass_share = (1.0 - ent_share) if active_seed_pass else 0.0
    if active_seed_ents:
        ew = {e: max(0.35, float(idf_map.get(e, 1.0))) for e in active_seed_ents}
        esum = sum(ew.values())
        for e, val in ew.items():
            s[node_idx[f"E:{e}"]] += (val / esum) * ent_share
    if active_seed_pass:
        pshare_each = pass_share / len(active_seed_pass)
        for pid in active_seed_pass:
            s[node_idx[f"P:{pid}"]] += pshare_each

    s_norm = sum(s)
    s = [v / s_norm for v in s]

    p_vec = list(s)
    iterations = 0
    converged = False
    for it in range(max(1, int(max_iter))):
        iterations = it + 1
        nxt = [0.0] * n_nodes
        dangling = 0.0
        for u in range(n_nodes):
            pu = p_vec[u]
            if pu == 0.0:
                continue
            edges = out_edges[u]
            if not edges:
                dangling += pu
                continue
            scaled = (1.0 - clamped_alpha) * pu
            for v, prob in edges:
                nxt[v] += scaled * prob
        restart = clamped_alpha + (1.0 - clamped_alpha) * dangling
        delta = 0.0
        for u in range(n_nodes):
            nv = nxt[u] + restart * s[u]
            delta += abs(nv - p_vec[u])
            nxt[u] = nv
        p_vec = nxt
        if delta <= tol:
            converged = True
            break

    ranked = []
    scores = {}
    for i, pid in enumerate(pas_list):
        sc = p_vec[num_e + i]
        if sc <= 1e-6:
            continue
        scores[pid] = round(sc, 6)
        ranked.append({"id": pid, "score": round(sc, 6)})
    ranked.sort(key=lambda x: (-x["score"], x["id"]))
    return {
        "active": True,
        "alpha": round(clamped_alpha, 4),
        "iterations": iterations,
        "converged": converged,
        "seed_entities": active_seed_ents,
        "seed_passages": active_seed_pass,
        "ranked": ranked[: max(1, int(top_k))],
        "scores": scores,
    }
