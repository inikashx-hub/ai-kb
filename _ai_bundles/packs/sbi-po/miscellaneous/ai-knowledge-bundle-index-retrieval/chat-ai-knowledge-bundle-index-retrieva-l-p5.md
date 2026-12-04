# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 5/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 5/40]

```python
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
```
