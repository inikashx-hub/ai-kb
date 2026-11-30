import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("KB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
PAGES_BASE = f"https://{REPO.split('/')[0]}.github.io/{REPO.split('/')[1]}"

CHATS_DIR = Path("chats")
KB_DIR = Path("kb")
CORE_DIR = Path("core")
DISTILLED_DIR = Path("distilled")
TRACKER_DIR = Path("tracker")

OUT_DIR = Path("_ai_bundles")
PACKS_DIR = OUT_DIR / "packs"
TOPICS_DIR = OUT_DIR / "topics"
SEMANTIC_DIR = OUT_DIR / "semantic"

JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

ALLOWED_EXTS = {".md", ".txt"}
CORE_SUBJECTS = {"core", "syllabus", "strategy", "formulas", "vocabulary", "vocab"}

MAX_CHARS_PER_PACK = 42000
HOT_CORE_SPLIT_CHARS = 34000
SEMANTIC_PACK_MAX_CHARS = 32000
RECENT_DAYS = 14
HOT_RECENT_MAX_CHATS = 40
HOT_RECENT_MAX_CHARS = 38000
MAX_PREVIEW_CHARS = 1800

SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"


def slugify(s: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.strip().lower()).strip("-")
    return s or "untitled"


def human_title(stem: str) -> str:
    return re.sub(r"[-_]+", " ", stem).strip()


def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")


def estimate_tokens(chars: int) -> int:
    return max(1, chars // 4)


def git_last_commit_date(p: Path) -> str:
    try:
        out = subprocess.check_output(
            ["git", "log", "-1", "--format=%cs", "--", p.as_posix()],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out:
            return out
    except Exception:
        pass
    return datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%d")


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(read_text_safe(p))
        except Exception:
            pass
    return default


# --- KB COMPENDIUM CHAPTER SPLITTER (Preserved from original build-kb.py) ---
def extract_toc_chapters(text: str) -> list:
    toc_match = re.search(r"(?:^|\n)#{1,3}\s*Contents\b([\s\S]{0,8000})", text, re.IGNORECASE)
    if not toc_match:
        return []
    block = toc_match.group(1)
    pattern = re.compile(
        r"\b(0?[1-9]|1\d|2[0-5])\.\s+([A-Z][A-Za-z0-9 &,'/\-\(\):]+?)(?=\s+(?:0?[1-9]|1\d|2[0-5])\.\s+|$)"
    )
    seen = set()
    chapters = []
    for m in pattern.finditer(block):
        num = m.group(1).zfill(2)
        name = re.sub(r"\s+", " ", m.group(2)).strip()
        if num not in seen and len(name) >= 3:
            seen.add(num)
            chapters.append((num, name))
    return chapters


def split_markdown_by_chapters(text: str, stem: str) -> list:
    if len(text) <= MAX_CHARS_PER_PACK:
        return [(stem, text)]

    known_chapters = extract_toc_chapters(text)
    heading_re = re.compile(r"(?m)^(#{1,3}\s+(?:Chapter\s+\d+.*|\d+\.\s+.*))$")
    splits = list(heading_re.finditer(text))

    if len(splits) >= 2:
        parts = []
        if splits[0].start() > 200:
            parts.append((f"{stem} - Intro", text[: splits[0].start()].strip()))
        for idx, m in enumerate(splits):
            start = m.start()
            end = splits[idx + 1].start() if idx + 1 < len(splits) else len(text)
            title = m.group(1).lstrip("#").strip()[:70]
            chunk = text[start:end].strip()
            if chunk:
                parts.append((f"{stem} - {title}", chunk))
        return parts

    if known_chapters:
        parts = []
        cur_num = known_chapters[0][0]
        cur_name = known_chapters[0][1]
        parts.append((f"{stem} ({cur_num}-{cur_name[:30]})", text))
        # Fall through to clean chunking below if still huge

    # Clean paragraph-boundary chunking
    chunks = []
    pos = 0
    part_num = 1
    while pos < len(text):
        end = min(len(text), pos + MAX_CHARS_PER_PACK - 1500)
        if end < len(text):
            nl = text.rfind("\n\n", pos + 2000, end)
            if nl > pos:
                end = nl
        chunks.append((f"{stem} (Part {part_num})", text[pos:end].strip()))
        pos = end
        part_num += 1
    return chunks


# --- SOURCE DISCOVERY ---
def discover_sources():
    chat_records = []
    core_records = []
    kb_records = []

    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in ALLOWED_EXTS:
                continue
            if p.name.lower() == "readme.md" or p.name.startswith("."):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            parts = p.relative_to(CHATS_DIR).parts
            subject = parts[0].lower() if len(parts) >= 2 else "miscellaneous"
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            rec = {
                "doc_id": rel,
                "subject": subject,
                "title": human_title(p.stem),
                "rel_path": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "date": git_last_commit_date(p),
                "mtime": p.stat().st_mtime,
                "content": txt,
                "chars": len(txt),
            }
            if subject in CORE_SUBJECTS:
                core_records.append(rec)
            else:
                chat_records.append(rec)

    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in ALLOWED_EXTS:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            core_records.append({
                "doc_id": rel,
                "subject": "core",
                "title": human_title(p.stem),
                "rel_path": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "date": git_last_commit_date(p),
                "mtime": p.stat().st_mtime,
                "content": txt,
                "chars": len(txt),
            })

    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in ALLOWED_EXTS:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            for idx, (ch_title, ch_txt) in enumerate(split_markdown_by_chapters(txt, p.stem), 1):
                kb_records.append({
                    "doc_id": rel,
                    "virtual_id": f"{rel}#part{idx}",
                    "subject": "kb",
                    "title": human_title(ch_title),
                    "rel_path": rel,
                    "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                    "date": git_last_commit_date(p),
                    "mtime": p.stat().st_mtime,
                    "content": ch_txt,
                    "chars": len(ch_txt),
                })

    return chat_records, core_records, kb_records


# --- INJECT INTER-URL LINKS INTO DISTILLED FILES ---
def inject_links_into_distilled(graph: dict, doc_to_pack_url: dict) -> None:
    neighbors = graph.get("neighbors", {})
    if not DISTILLED_DIR.exists():
        return

    for doc_id, doc_meta in graph.get("docs", {}).items():
        dist_rel = doc_meta.get("distilled_rel")
        if not dist_rel or not dist_rel.startswith("distilled/"):
            continue
        p = Path(dist_rel)
        if not p.exists():
            continue

        raw = read_text_safe(p)
        # Strip prior semantic block so repeated runs remain idempotent
        clean = re.sub(
            rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
            "\n",
            raw,
        ).rstrip()

        links = neighbors.get(doc_id, [])
        if not links:
            p.write_text(clean + "\n", encoding="utf-8")
            continue

        sec = [
            "",
            SEMANTIC_HEADER_START,
            "## 🔗 Semantically Related URLs (Inter-URL Links)",
        ]
        for ln in links[:5]:
            nid = ln["doc_id"]
            pack_url = doc_to_pack_url.get(nid, "")
            target_url = ln.get("target_url") or ln.get("raw_url")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Full Pack]({pack_url})" if pack_url else ""
            sec.append(
                f"- **[{ln['subject']}] {ln['title']}** (`sim={ln['score']:.2f}`{reason}) → "
                f"[Summary/Doc]({target_url}){pack_str}"
            )
        sec.append(SEMANTIC_HEADER_END)
        p.write_text(clean + "\n" + "\n".join(sec) + "\n", encoding="utf-8")


# --- PACK BUILDER (2-PASS SO PACKS LINK TO INTER-PACK URLS) ---
def pack_subject_records(all_records: list) -> tuple:
    by_subject = defaultdict(list)
    for r in all_records:
        by_subject[r["subject"]].append(r)

    planned_packs = {}
    doc_to_pack_url = {}

    for subject, recs in sorted(by_subject.items()):
        # Sort chronologically (oldest -> newest) so part numbers stay append-friendly
        recs_sorted = sorted(recs, key=lambda x: (x["date"], x["rel_path"]))
        chunks = []
        cur = []
        cur_len = 0

        for r in recs_sorted:
            block_len = len(r["content"]) + 120
            if cur and cur_len + block_len > MAX_CHARS_PER_PACK:
                chunks.append(cur)
                cur = []
                cur_len = 0
            cur.append(r)
            cur_len += block_len
        if cur:
            chunks.append(cur)

        total = len(chunks)
        subj_packs = []
        for idx, items in enumerate(chunks, 1):
            fname = f"{slugify(subject)}-p{idx}.md"
            pack_rel = f"_ai_bundles/packs/{fname}"
            pack_url = f"{RAW_BASE}/{pack_rel}"
            for it in items:
                doc_to_pack_url[it["doc_id"]] = pack_url
            subj_packs.append({
                "subject": subject,
                "part": idx,
                "total": total,
                "filename": fname,
                "rel_path": pack_rel,
                "url": pack_url,
                "items": items,
            })
        planned_packs[subject] = subj_packs

    return planned_packs, doc_to_pack_url


def write_packs_with_semantic_links(planned_packs: dict, doc_to_pack_url: dict, graph: dict) -> dict:
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    neighbors = graph.get("neighbors", {})
    docs_meta = graph.get("docs", {})
    pack_metadata = {}

    for subject, subj_packs in planned_packs.items():
        pack_metadata[subject] = []
        for pk in subj_packs:
            # Aggregate top cross-pack / cross-doc semantic neighbors for this pack
            agg = {}
            pack_doc_ids = {it["doc_id"] for it in pk["items"]}
            for it in pk["items"]:
                for nb in neighbors.get(it["doc_id"], []):
                    nid = nb["doc_id"]
                    if nid in pack_doc_ids:
                        continue
                    target_pack_url = doc_to_pack_url.get(nid, "")
                    dest_url = target_pack_url or nb.get("target_url") or nb.get("raw_url")
                    if dest_url == pk["url"]:
                        continue
                    prev = agg.get(dest_url)
                    if not prev or nb["score"] > prev["score"]:
                        agg[dest_url] = {
                            "url": dest_url,
                            "subject": nb["subject"],
                            "title": nb["title"],
                            "score": nb["score"],
                            "shared": nb.get("shared_concepts", [])[:3],
                            "is_pack": bool(target_pack_url),
                        }

            top_cross_links = sorted(agg.values(), key=lambda x: x["score"], reverse=True)[:5]

            out_lines = [
                f"# Subject Pack: {subject} (Part {pk['part']}/{pk['total']})",
                f"> Pack URL: {pk['url']}",
                f"> Files included: {len(pk['items'])}",
                "",
            ]
            if top_cross_links:
                out_lines.append("## 🔗 Semantically Related Inter-URLs")
                for ln in top_cross_links:
                    kind = "Pack" if ln["is_pack"] else "Doc"
                    shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                    out_lines.append(
                        f"- [{ln['subject']} · {kind}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}"
                    )
                out_lines.append("")

            for it in pk["items"]:
                out_lines.append(f"---\nFILE: {it['rel_path']}\nDATE: {it['date']}\n---\n")
                out_lines.append(it["content"].strip())
                out_lines.append("")

            full_text = "\n".join(out_lines).strip() + "\n"
            (PACKS_DIR / pk["filename"]).write_text(full_text, encoding="utf-8")

            pack_metadata[subject].append({
                "part": pk["part"],
                "total": pk["total"],
                "filename": pk["filename"],
                "rel_path": pk["rel_path"],
                "url": pk["url"],
                "chars": len(full_text),
                "tokens_est": estimate_tokens(len(full_text)),
                "titles": [it["title"] for it in pk["items"]],
                "doc_ids": [it["doc_id"] for it in pk["items"]],
                "related_urls": top_cross_links,
            })

    return pack_metadata


# --- HOT CORE, HOT RECENT & 2-LEVEL INDEX ---
def build_hot_core(core_records: list) -> list:
    priority_names = {
        "mentor profile": 0,
        "weak areas & mistake radar": 1,
        "mock scoreboard": 2,
        "semantic synthesis": 3,
        "preparation timeline": 4,
    }
    ordered = sorted(
        core_records,
        key=lambda r: (priority_names.get(r["title"].lower(), 99), r["title"]),
    )

    chunks = []
    cur = []
    cur_len = 0
    for r in ordered:
        block = f"---\nFILE: {r['rel_path']}\n---\n{r['content'].strip()}\n"
        if cur and cur_len + len(block) > HOT_CORE_SPLIT_CHARS:
            chunks.append(cur)
            cur = []
            cur_len = 0
        cur.append(block)
        cur_len += len(block)
    if cur:
        chunks.append(cur)

    written = []
    for idx, blocks in enumerate(chunks or [[]], 1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        rel = f"_ai_bundles/{fname}"
        header = f"# Hot Core Context (Part {idx}/{max(1, len(chunks))})\n\n"
        content = header + ("\n".join(blocks) if blocks else "_No core files yet._\n")
        (OUT_DIR / fname).write_text(content, encoding="utf-8")
        written.append({"filename": fname, "rel_path": rel, "url": f"{RAW_BASE}/{rel}", "chars": len(content)})
    return written


def build_hot_recent(chat_records: list, journal: dict, doc_to_pack_url: dict) -> dict:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=RECENT_DAYS)).strftime("%Y-%m-%d")
    recent = [r for r in chat_records if r["date"] >= cutoff]
    if not recent:
        recent = sorted(chat_records, key=lambda x: (x["date"], x["mtime"]), reverse=True)[:15]
    else:
        recent.sort(key=lambda x: (x["date"], x["mtime"]), reverse=True)
    recent = recent[:HOT_RECENT_MAX_CHATS]

    chats_j = journal.get("chats", {})
    lines = [
        f"# Hot Recent Digest (Last {RECENT_DAYS} Days)",
        f"> Generated `{date.today().isoformat()}` | Compact summaries + direct distilled & pack URLs.",
        "",
    ]
    cur_len = sum(len(x) for x in lines)

    for r in recent:
        jrec = chats_j.get(r["rel_path"], {})
        summary = (jrec.get("summary") or r["content"][:280].replace("\n", " ")).strip()
        dist_rel = jrec.get("distilled_path", "")
        dist_url = f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}" if dist_rel else ""
        pack_url = doc_to_pack_url.get(r["doc_id"], r["raw_url"])
        concepts = ", ".join((jrec.get("concepts") or [])[:5])

        entry = [
            f"### [{r['subject']}] {r['title']} ({r['date']})",
            f"- **Summary:** {summary[:380]}",
        ]
        if concepts:
            entry.append(f"- **Concepts:** {concepts}")
        links_str = f"[Full Pack]({pack_url})"
        if dist_url:
            links_str += f" | [Distilled]({dist_url})"
        links_str += f" | [Raw]({r['raw_url']})"
        entry.append(f"- **URLs:** {links_str}\n")

        block = "\n".join(entry)
        if cur_len + len(block) > HOT_RECENT_MAX_CHARS:
            break
        lines.append(block)
        cur_len += len(block)

    out_path = OUT_DIR / "hot-recent.md"
    txt = "\n".join(lines)
    out_path.write_text(txt, encoding="utf-8")
    return {"rel_path": "_ai_bundles/hot-recent.md", "url": f"{RAW_BASE}/_ai_bundles/hot-recent.md", "chars": len(txt)}


def build_topic_indexes(pack_metadata: dict, journal: dict) -> list:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    chats_j = journal.get("chats", {})
    topic_entries = []

    for subject, packs in sorted(pack_metadata.items()):
        fname = f"llms-{slugify(subject)}.txt"
        rel = f"_ai_bundles/topics/{fname}"
        lines = [
            f"# Topic Index: {subject}",
            f"> Total Packs: {len(packs)} | Total Tokens Est: {sum(p['tokens_est'] for p in packs):,}",
            "",
            "## Subject Packs (Full Transcripts)",
        ]
        for pk in packs:
            titles_preview = "; ".join(pk["titles"][:5])
            if len(pk["titles"]) > 5:
                titles_preview += f" (+{len(pk['titles']) - 5} more)"
            lines.append(f"- **Part {pk['part']}/{pk['total']}** (~{pk['tokens_est']:,} tok): {pk['url']}")
            lines.append(f"  - Includes: {titles_preview}")

        # Add compact distilled pointers for this subject
        subj_distilled = [
            (rel_p, rec)
            for rel_p, rec in chats_j.items()
            if rec.get("subject") == subject and rec.get("distilled_path")
        ]
        if subj_distilled:
            subj_distilled.sort(key=lambda x: x[1].get("date", ""), reverse=True)
            lines.extend(["", "## Distilled Notes (Compact)"])
            for _, rec in subj_distilled[:40]:
                durl = f"{RAW_BASE}/{urllib.parse.quote(rec['distilled_path'])}"
                lines.append(f"- **{rec['title']}** ({rec.get('date', '')}): {durl}")

        (TOPICS_DIR / fname).write_text("\n".join(lines) + "\n", encoding="utf-8")
        topic_entries.append({
            "subject": subject,
            "packs_count": len(packs),
            "url": f"{RAW_BASE}/{rel}",
            "rel_path": rel,
        })
    return topic_entries


def build_semantic_bundles(graph: dict, doc_to_pack_url: dict, journal: dict) -> list:
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    docs_meta = graph.get("docs", {})
    clusters = graph.get("clusters", [])
    duplicates = graph.get("duplicates", [])
    chats_j = journal.get("chats", {})

    cluster_outputs = []
    llms_sem_lines = [
        "# Inter-URL Semantic Concept Index",
        f"> Updated `{graph.get('updated_at', '')}` | Clusters across ALL folders: {len(clusters)}",
        "> Use these URLs when a question spans multiple subjects or dates.",
        "",
        "## Semantic Concept Clusters",
    ]

    for cl in clusters:
        slug = cl["slug"]
        rel_pack = f"_ai_bundles/semantic/{slug}.md"
        pack_url = f"{RAW_BASE}/{rel_pack}"

        pack_lines = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            f"> Cluster URL: {pack_url}",
            "",
        ]
        pack_urls_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_j.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            source_pack = doc_to_pack_url.get(did, "")
            dist_url = dm.get("distilled_url") or dm.get("raw_url")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"]
            if source_pack:
                u_parts.append(f"[Full Pack]({source_pack})")
                pack_urls_seen.add(source_pack)
            block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            block_txt = "\n".join(block)

            if sum(len(x) for x in pack_lines) + len(block_txt) <= SEMANTIC_PACK_MAX_CHARS:
                pack_lines.append(block_txt)

        (SEMANTIC_DIR / f"{slug}.md").write_text("\n".join(pack_lines), encoding="utf-8")

        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | subjects: {', '.join(cl['subjects'])}): {pack_url}"
        )
        if pack_urls_seen:
            llms_sem_lines.append(f"  - Source Packs: {', '.join(sorted(pack_urls_seen)[:4])}")

        cluster_outputs.append({
            "cluster_id": cl["cluster_id"],
            "slug": slug,
            "label": cl["label"],
            "subjects": cl["subjects"],
            "concepts": cl["concepts"],
            "size": cl["size"],
            "url": pack_url,
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(pack_urls_seen),
        })

    if duplicates:
        llms_sem_lines.extend(["", "## Cross-Folder Near-Duplicate Alerts (Avoid Double-Loading)"])
        for dup in duplicates[:15]:
            llms_sem_lines.append(f"- `{dup['a']}` <-> `{dup['b']}` (sim={dup['score']:.2f})")

    (OUT_DIR / "llms-semantic.txt").write_text("\n".join(llms_sem_lines) + "\n", encoding="utf-8")
    return cluster_outputs


def build_root_llms_txt(hot_core_list: list, hot_recent_info: dict, topic_entries: list, semantic_clusters: list) -> None:
    lines = [
        f"# AI Knowledge Base Index ({REPO})",
        f"> Pages UI: {PAGES_BASE}/",
        "> Two-step routing: Fetch one index below first, then load the exact pack/semantic URL.",
        "",
        "## 1. Inter-URL Semantic Routing (Cross-Folder Concepts)",
        f"- Semantic Cluster Map ({len(semantic_clusters)} cross-folder clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "",
        "## 2. Always-Load Core & Recent Context",
    ]
    for hc in hot_core_list:
        lines.append(f"- Core ({hc['filename']}): {hc['url']}")
    lines.append(f"- Recent 14-Day Digest: {hot_recent_info['url']}")

    lines.extend(["", "## 3. Subject Topic Indexes"])
    for tp in topic_entries:
        lines.append(f"- **{tp['subject']}** ({tp['packs_count']} packs): {tp['url']}")

    Path("llms.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


# --- SEARCH INDEX & JOURNEY PAYLOAD ---
def build_search_index(graph: dict, doc_to_pack_url: dict, journal: dict) -> None:
    docs_meta = graph.get("docs", {})
    neighbors = graph.get("neighbors", {})
    chats_j = journal.get("chats", {})

    items = []
    for doc_id, dm in docs_meta.items():
        jrec = chats_j.get(doc_id, {})
        nbs = []
        for nb in neighbors.get(doc_id, [])[:5]:
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": doc_to_pack_url.get(nb["doc_id"]) or nb.get("target_url") or nb.get("raw_url"),
            })
        items.append({
            "doc_id": doc_id,
            "type": dm.get("doc_type", "chat"),
            "subject": dm.get("subject", "miscellaneous"),
            "title": dm.get("title", doc_id),
            "date": dm.get("date", ""),
            "concepts": dm.get("concepts", []),
            "summary": jrec.get("summary") or dm.get("summary", ""),
            "pack_url": doc_to_pack_url.get(doc_id, ""),
            "distilled_url": dm.get("distilled_url", ""),
            "raw_url": dm.get("raw_url", ""),
            "related": nbs,
        })

    (OUT_DIR / "search-index.json").write_text(
        json.dumps({"updated_at": date.today().isoformat(), "items": items}, ensure_ascii=False),
        encoding="utf-8",
    )


def build_journey_payload(journal: dict) -> dict:
    chats = journal.get("chats", {})
    mistakes = []
    mocks = []
    topic_counts = {}
    error_counts = {}

    for rel, rec in chats.items():
        for m in rec.get("mistakes", []):
            subj = (m.get("subject") or rec.get("subject") or "General").strip()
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

    today = date.today()
    prelims_days = (date(2027, 8, 15) - today).days
    mains_days = (date(2027, 9, 20) - today).days

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats),
        "mistakes": sorted(mistakes, key=lambda x: x["date"], reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": sorted(topic_counts.items(), key=lambda x: x[1], reverse=True)[:12],
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }


# --- INTERACTIVE PAGES UI ---
HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Knowledge Base — Semantic & SBI PO 2027</title>
<style>
  :root { --bg:#0b1020; --card:#131a2e; --border:#243052; --txt:#e8edf8; --muted:#95a3c4; --acc:#5aa9ff; --ok:#3dd68c; --warn:#f5b74f; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--txt); line-height:1.5; }
  header { padding:18px 20px; border-bottom:1px solid var(--border); background:#0f162b; }
  h1 { margin:0 0 6px; font-size:1.3rem; }
  .sub { color:var(--muted); font-size:0.9rem; }
  .wrap { max-width:1160px; margin:0 auto; padding:18px 16px 48px; }
  .nav { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:16px; }
  .tab { background:var(--card); border:1px solid var(--border); color:var(--txt); padding:9px 14px; border-radius:8px; cursor:pointer; font-weight:600; }
  .tab.active { background:var(--acc); color:#071224; border-color:var(--acc); }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(310px,1fr)); gap:12px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px; }
  .card h3 { margin:0 0 6px; font-size:1rem; }
  .meta { font-size:0.82rem; color:var(--muted); margin-bottom:8px; }
  .pill { display:inline-block; background:#1c2745; color:#b7ccf8; padding:2px 8px; border-radius:999px; font-size:0.75rem; margin:2px 4px 2px 0; }
  .btn { background:#1d2b4e; color:var(--txt); border:1px solid #32477d; padding:6px 10px; border-radius:6px; cursor:pointer; font-size:0.82rem; margin:4px 6px 0 0; }
  .btn:hover { border-color:var(--acc); color:var(--acc); }
  .btn.primary { background:#15365e; border-color:var(--acc); color:#cfe6ff; }
  input[type=search], select { width:100%; padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:#0f162b; color:var(--txt); margin-bottom:12px; font-size:0.95rem; }
  .hidden { display:none; }
  .rel-list { margin:8px 0 0; padding-left:16px; font-size:0.82rem; color:var(--muted); }
  .rel-list a { color:var(--acc); text-decoration:none; }
  table { width:100%; border-collapse:collapse; font-size:0.86rem; }
  th, td { text-align:left; padding:8px; border-bottom:1px solid var(--border); }
  .toast { position:fixed; bottom:18px; right:18px; background:var(--ok); color:#062013; padding:10px 14px; border-radius:8px; font-weight:700; display:none; z-index:99; }
</style>
</head>
<body>
<header>
  <div class="wrap" style="padding:0;">
    <h1>AI Knowledge Base — Inter-URL Semantic & SBI PO 2027</h1>
    <div class="sub" id="statsLine">Loading KB metadata...</div>
  </div>
</header>
<div class="wrap">
  <div class="nav">
    <button class="tab active" data-tab="quick">⚡ Quick & Search</button>
    <button class="tab" data-tab="packs">📚 Subject Packs</button>
    <button class="tab" data-tab="semantic">🧠 Semantic Clusters</button>
    <button class="tab" data-tab="journey">🎯 Journey & Mistakes</button>
  </div>

  <section id="panel-quick">
    <div class="grid" id="quickCards"></div>
    <h2 style="margin:20px 0 10px;font-size:1.1rem;">🔎 Cross-Folder Semantic Search</h2>
    <input type="search" id="searchInput" placeholder="Search concepts, formulas, mistakes, Oliveboard, Apps Script...">
    <div class="grid" id="searchResults"></div>
  </section>

  <section id="panel-packs" class="hidden">
    <select id="subjectFilter"></select>
    <div class="grid" id="packCards"></div>
  </section>

  <section id="panel-semantic" class="hidden">
    <input type="search" id="semanticFilter" placeholder="Filter semantic clusters by concept or subject...">
    <div class="grid" id="semanticCards"></div>
  </section>

  <section id="panel-journey" class="hidden">
    <div class="grid" id="journeyStats"></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Weak Topics Radar</h2>
    <div class="card" id="weakTopicsBox"></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Recent Mistakes & Drills</h2>
    <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Mock Scoreboard</h2>
    <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
  </section>
</div>
<div class="toast" id="toast">Copied!</div>

<script>
const KB = __DATA_JSON__;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  setTimeout(() => { t.style.display = 'none'; }, 1600);
}
function copyText(txt, label) {
  navigator.clipboard.writeText(txt).then(() => toast(label || 'Copied URL!'));
}
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

document.getElementById('statsLine').textContent =
  `Updated ${KB.updated} | ${KB.total_packs} Packs | ${KB.semantic_clusters.length} Semantic Clusters | ${KB.journey.total_distilled} Distilled Chats | Prelims in ${KB.journey.prelims_days}d`;

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.tab;
    ['quick','packs','semantic','journey'].forEach(p => {
      document.getElementById('panel-' + p).classList.toggle('hidden', p !== target);
    });
  });
});

function renderQuick() {
  const box = document.getElementById('quickCards');
  box.innerHTML = KB.quick_links.map(q => `
    <div class="card">
      <h3>${esc(q.title)}</h3>
      <div class="meta">${esc(q.desc)}</div>
      <button class="btn primary" onclick="copyText('${esc(q.url)}','Copied ${esc(q.title)}')">Copy URL</button>
      <a class="btn" href="${esc(q.url)}" target="_blank">Open Raw</a>
    </div>
  `).join('');
}

function renderSearch(query) {
  const q = (query || '').trim().toLowerCase();
  const resBox = document.getElementById('searchResults');
  const terms = q ? q.split(/\s+/) : [];
  let matches = KB.search_items.map(it => {
    const hay = (it.title + ' ' + it.subject + ' ' + it.concepts.join(' ') + ' ' + it.summary).toLowerCase();
    let score = 0;
    if (!terms.length) score = 1;
    else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
    return { it, score };
  }).filter(x => x.score > 0);
  matches.sort((a,b) => b.score - a.score);

  resBox.innerHTML = matches.slice(0, 24).map(({it}) => {
    const bundle = [it.pack_url || it.distilled_url || it.raw_url, ...it.related.map(r => r.url)].filter(Boolean);
    const uniqBundle = [...new Set(bundle)].slice(0, 6).join('\\n');
    const relHtml = it.related.slice(0, 3).map(r =>
      `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${r.score.toFixed(2)})</li>`
    ).join('');
    return `
      <div class="card">
        <h3>[${esc(it.subject)}] ${esc(it.title)}</h3>
        <div class="meta">${esc(it.date)} · ${(it.concepts || []).slice(0,4).map(c => `<span class="pill">${esc(c)}</span>`).join('')}</div>
        <div style="font-size:0.86rem;color:#c8d4f0;">${esc((it.summary || '').slice(0, 190))}</div>
        ${relHtml ? `<ul class="rel-list">${relHtml}</ul>` : ''}
        <div style="margin-top:8px;">
          ${it.pack_url ? `<button class="btn" onclick="copyText('${esc(it.pack_url)}','Copied Pack URL')">Copy Pack</button>` : ''}
          ${it.distilled_url ? `<button class="btn" onclick="copyText('${esc(it.distilled_url)}','Copied Distilled URL')">Copy Distilled</button>` : ''}
          <button class="btn primary" onclick="copyText(${JSON.stringify(uniqBundle)},'Copied Doc + Related URLs')">Copy Semantic Bundle</button>
        </div>
      </div>
    `;
  }).join('') || '<div class="meta">No matching notes found.</div>';
}

function renderPacks() {
  const sel = document.getElementById('subjectFilter');
  const subjects = Object.keys(KB.packs_by_subject).sort();
  sel.innerHTML = `<option value="__all">All Subjects (${subjects.length})</option>` +
    subjects.map(s => `<option value="${esc(s)}">${esc(s)} (${KB.packs_by_subject[s].length} packs)</option>`).join('');

  function draw() {
    const chosen = sel.value;
    const list = [];
    subjects.forEach(s => {
      if (chosen === '__all' || chosen === s) {
        KB.packs_by_subject[s].forEach(p => list.push({ s, p }));
      }
    });
    document.getElementById('packCards').innerHTML = list.map(({s, p}) => {
      const relUrls = (p.related_urls || []).map(r => r.url);
      const bundle = [p.url, ...relUrls].slice(0, 6).join('\\n');
      const relList = (p.related_urls || []).slice(0, 3).map(r =>
        `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${r.score.toFixed(2)})</li>`
      ).join('');
      return `
        <div class="card">
          <h3>${esc(s)} — Part ${p.part}/${p.total}</h3>
          <div class="meta">~${p.tokens_est.toLocaleString()} tokens · ${p.titles.length} files</div>
          <div style="font-size:0.83rem;color:#c8d4f0;">${esc(p.titles.slice(0,4).join(' · '))}</div>
          ${relList ? `<ul class="rel-list">${relList}</ul>` : ''}
          <div style="margin-top:8px;">
            <button class="btn" onclick="copyText('${esc(p.url)}','Copied Pack URL')">Copy Pack URL</button>
            <button class="btn primary" onclick="copyText(${JSON.stringify(bundle)},'Copied Pack + Inter-URL Links')">Copy + Related URLs</button>
          </div>
        </div>
      `;
    }).join('');
  }
  sel.onchange = draw;
  draw();
}

function renderSemantic(filter) {
  const q = (filter || '').trim().toLowerCase();
  const list = KB.semantic_clusters.filter(c => {
    if (!q) return true;
    return (c.label + ' ' + c.subjects.join(' ') + ' ' + c.concepts.join(' ')).toLowerCase().includes(q);
  });
  document.getElementById('semanticCards').innerHTML = list.map(c => {
    const bundle = [c.url, ...(c.source_pack_urls || []).slice(0, 4)].join('\\n');
    return `
      <div class="card">
        <h3>${esc(c.label)}</h3>
        <div class="meta">${c.size} linked docs · Folders: ${esc(c.subjects.join(', '))}</div>
        <div>${c.concepts.slice(0,6).map(x => `<span class="pill">${esc(x)}</span>`).join('')}</div>
        <div style="margin-top:10px;">
          <button class="btn" onclick="copyText('${esc(c.url)}','Copied Cluster URL')">Copy Cluster URL</button>
          <button class="btn primary" onclick="copyText(${JSON.stringify(bundle)},'Copied Cluster + Source Packs')">Copy Cluster + Packs</button>
          <a class="btn" href="${esc(c.url)}" target="_blank">View</a>
        </div>
      </div>
    `;
  }).join('') || '<div class="meta">No clusters match filter.</div>';
}

function renderJourney() {
  const j = KB.journey;
  document.getElementById('journeyStats').innerHTML = `
    <div class="card"><h3>SBI PO Prelims (Aug 2027)</h3><div style="font-size:1.6rem;font-weight:700;color:var(--acc);">${j.prelims_days} days</div></div>
    <div class="card"><h3>SBI PO Mains (Sep 2027)</h3><div style="font-size:1.6rem;font-weight:700;color:var(--warn);">${j.mains_days} days</div></div>
    <div class="card"><h3>Distilled Chats</h3><div style="font-size:1.6rem;font-weight:700;color:var(--ok);">${j.total_distilled}</div></div>
    <div class="card"><h3>Tracked Mistakes</h3><div style="font-size:1.6rem;font-weight:700;">${j.mistakes.length}</div></div>
  `;
  document.getElementById('weakTopicsBox').innerHTML = j.top_topics.length
    ? j.top_topics.map(([k, v]) => `<span class="pill">${esc(k)} (${v}x)</span>`).join('')
    : '<span class="meta">No [TRACK] mistakes logged yet.</span>';

  document.getElementById('mistakesTable').innerHTML = `
    <tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>` +
    (j.mistakes.slice(0, 40).map(m =>
      `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
    ).join('') || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

  document.getElementById('mocksTable').innerHTML = `
    <tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>` +
    (j.mocks.slice(0, 30).map(m =>
      `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
    ).join('') || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
}

renderQuick();
renderSearch('');
renderPacks();
renderSemantic('');
renderJourney();
document.getElementById('searchInput').addEventListener('input', e => renderSearch(e.target.value));
document.getElementById('semanticFilter').addEventListener('input', e => renderSemantic(e.target.value));
</script>
</body>
</html>
"""


def main() -> None:
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})

    chat_records, core_records, kb_records = discover_sources()
    all_pack_sources = chat_records + kb_records

    planned_packs, doc_to_pack_url = pack_subject_records(all_pack_sources)
    inject_links_into_distilled(graph, doc_to_pack_url)
    pack_metadata = write_packs_with_semantic_links(planned_packs, doc_to_pack_url, graph)

    hot_core_list = build_hot_core(core_records)
    hot_recent_info = build_hot_recent(chat_records, journal, doc_to_pack_url)
    topic_entries = build_topic_indexes(pack_metadata, journal)
    semantic_clusters = build_semantic_bundles(graph, doc_to_pack_url, journal)
    build_root_llms_txt(hot_core_list, hot_recent_info, topic_entries, semantic_clusters)
    build_search_index(graph, doc_to_pack_url, journal)

    packs_json_payload = {
        "updated": date.today().isoformat(),
        "repo": REPO,
        "llms_txt": f"{RAW_BASE}/llms.txt",
        "llms_semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "hot_core": hot_core_list,
        "hot_recent": hot_recent_info,
        "topics": topic_entries,
        "semantic_clusters": semantic_clusters,
        "packs_by_subject": pack_metadata,
    }
    Path("packs.json").write_text(json.dumps(packs_json_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    search_data = load_json_safe(OUT_DIR / "search-index.json", {"items": []})
    quick_links = [
        {
            "title": "llms.txt (Master 2-Level + Semantic Index)",
            "desc": "Always paste this first when starting an AI Studio routing session.",
            "url": f"{RAW_BASE}/llms.txt",
        },
        {
            "title": "llms-semantic.txt (Inter-URL Concept Map)",
            "desc": "Routes across folders by semantic topic and highlights near-duplicates.",
            "url": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        },
        {
            "title": "hot-core.md (Mentor, Mistakes, Semantic Synthesis)",
            "desc": "Core profile, SBI PO tracker, and cross-URL synthesis.",
            "url": hot_core_list[0]["url"] if hot_core_list else f"{RAW_BASE}/_ai_bundles/hot-core.md",
        },
        {
            "title": "hot-recent.md (14-Day Distilled Digest)",
            "desc": "Compact summaries + direct URLs to latest packs and distilled notes.",
            "url": hot_recent_info["url"],
        },
    ]

    ui_payload = {
        "updated": date.today().isoformat(),
        "total_packs": sum(len(v) for v in pack_metadata.values()),
        "quick_links": quick_links,
        "packs_by_subject": pack_metadata,
        "semantic_clusters": semantic_clusters,
        "search_items": search_data.get("items", [])[:500],
        "journey": build_journey_payload(journal),
    }
    safe_json = json.dumps(ui_payload, ensure_ascii=False).replace("</", "<\\/")
    html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

    Path("index.html").write_text(html_out, encoding="utf-8")
    Path("packs.html").write_text(html_out, encoding="utf-8")
    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"build-kb.py complete: subjects={len(pack_metadata)}, packs={ui_payload['total_packs']}, "
        f"semantic_clusters={len(semantic_clusters)}"
    )


if __name__ == "__main__":
    main()
