import base64
import hashlib
import json
import logging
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

logger = logging.getLogger(__name__)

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

import sys as _sys
_REPO_ROOT = str(Path(__file__).resolve().parent)
if _REPO_ROOT not in _sys.path:
    _sys.path.insert(0, _REPO_ROOT)

from kb_build.constants import *  # noqa: F401,F403
from kb_build.vectors import *  # noqa: F401,F403
from kb_build.flix import *  # noqa: F401,F403
from kb_build.text_split import *  # noqa: F401,F403
from kb_build.graph import *  # noqa: F401,F403

# Keep explicit underscore imports for internal callers/tests
from kb_build.vectors import (
    _collect_predicate_meta_py,
    _compute_doc_muvera_fde_unit,
    _conformal_quantile,
    _cov_top_pc_py,
    _decode_int8_b64_py,
    _extract_iso_date_py,
    _get_rabitq_signs_py,
    _gram_top_pc_py,
    _infer_curriculum_profile_py,
    _norm_exam_py,
    _norm_stage_py,
    _normalize_vec_py,
    _orthonormalize_basis_py,
    _pack_binary_sign_words_py,
    _pack_raw_binary_sign_words_py,
    _round_down_5,
    _round_up_5,
    _binary_sign_cos_estimate_py,
)
from kb_build.flix import (
    _decode_rrr_block_15_py,
    _encode_rrr_block_15_py,
    _flix_infer_granularity_py,
    _flix_normalize_comma_nums_py,
    _flix_split_lex_words_py,
    _read_bits_le_py,
    _read_varuint_py,
    _select_topk_sparse_coords_py,
    _write_varuint_py,
)
from kb_build.graph import _BRIDGE_NOISE_SUBSTRS, _is_valid_bridge_token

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
        except (OSError, json.JSONDecodeError) as exc:
            logger.debug("build-kb:load_json failed: %s", exc)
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
                except ValueError as exc:
                    logger.debug("build-kb:invalid git timestamp %r: %s", line[7:], exc)
            else:
                p = Path(line)
                if p not in created and cur_ts > 0:
                    created[p] = cur_ts
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("build-kb:git created-time scan failed: %s", exc)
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
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("build-kb:git recent-date scan failed: %s", exc)
    return recent_map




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
    if total > 2:
        print(f"WARN: hot-core split into {total} parts (>2) — run distill.py / prune mastered mistakes to keep Turn 1 lean.")
    for idx, blocks in enumerate(chunks, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Tier 1: Core Knowledge (Part {idx}/{total})\n" if total > 1 else "# Tier 1: Core Knowledge\n"
        if total > 2 and idx == 1:
            header += f"> WARN: hot-core spans {total} parts. Evict mastered mistakes in Weak Areas & Mistake Radar.md to keep Session N+1 lean.\n"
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

    omitted_count = len(prioritized_groups) - len(chosen_root_groups)
    effective_hdr = list(extra_hdr)
    if omitted_count > 0:
        effective_hdr.append(
            f"# OVERFLOW: {omitted_count} catalog group(s) live only in [SUBJECT_CATALOGS] shards below — fetch cat-*.md on demand."
        )

    root_text = render_grouped_catalog_text(
        "Mini Search Catalog (<=28KB Direct Content Router)",
        chosen_root_groups,
        extra_header=effective_hdr,
        subject_catalog_lines=subj_cat_lines,
        skip_predeclared_groups=True,
    )
    if utf8_len(root_text) > MAX_SIDX_BYTES:
        for router_cap in (24, 10, 0):
            fallback_hdr = list(extra_hdr[:4])
            if router_cap > 0 and topic_router_lines:
                fallback_hdr.extend(["", "[TOPIC_ROUTERS]"] + topic_router_lines[:router_cap])
            if omitted_count > 0:
                fallback_hdr.append(
                    f"# OVERFLOW: {omitted_count} catalog group(s) live only in [SUBJECT_CATALOGS] shards below — fetch cat-*.md on demand."
                )
            root_text = render_grouped_catalog_text(
                "Mini Search Catalog (<=28KB Subject Router)",
                [],
                extra_header=fallback_hdr,
                subject_catalog_lines=subj_cat_lines,
                skip_predeclared_groups=True,
            )
            if utf8_len(root_text) <= MAX_SIDX_BYTES:
                break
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
            has_git_history = bool(recent_dates or git_created)
            mtime_date = date.fromtimestamp(path.stat().st_mtime)
            sort_d = info["updated_date"] or recent_dates.get(path) or (mtime_date if not has_git_history else date.min)
            cr_ts = git_created.get(path, path.stat().st_mtime)

            if (
                not is_hot
                and not is_topic_mastery
                and (info["updated_date"] or path in recent_dates or not has_git_history)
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

        resume_urls = pack_resume_urls(hot_core_urls, l1_url, l2_urls, tail_urls, sister_urls, max_urls=6)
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


def pack_resume_urls(
    hot_core_urls: list[str],
    l1_url: str,
    l2_urls: list[str],
    tail_urls: list[str],
    sister_urls: list[str],
    max_urls: int = 6,
) -> list[str]:
    """U-shaped edge packing: Mentor Profile first, recent/related turns middle, live mastery last."""
    if max_urls <= 0:
        return []
    core_head = list(dict.fromkeys(u for u in hot_core_urls if u))[:max_urls]
    raw_mastery = [l1_url] if l1_url else l2_urls[:2]
    mastery_edge = [
        u for u in dict.fromkeys(raw_mastery)
        if u and u not in core_head
    ][:max(0, max_urls - len(core_head))]
    middle_budget = max(0, max_urls - len(core_head) - len(mastery_edge))
    middle_urls = [
        u for u in dict.fromkeys(tail_urls + sister_urls)
        if u and u not in core_head and u not in mastery_edge
    ][:middle_budget]
    return (core_head + middle_urls + mastery_edge)[:max_urls]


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
