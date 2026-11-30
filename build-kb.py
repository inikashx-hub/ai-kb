
```python
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
AUDIO_DIR = OUT_DIR / "audio"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
AUDIO_MANIFEST_PATH = AUDIO_DIR / "manifest.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_SEMANTIC_PACK_BYTES = 32_000
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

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
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default


def get_git_recent_dates(days: int) -> dict[Path, date]:
    recent_map: dict[Path, date] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", f"--since={days} days ago", "--name-only", "--format=__DATE__:%cs"],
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


def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return slug or "general"


def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize()
        for w in s.split()
    ) or "General"


def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)


def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")


def make_chapter_slug(num: int, title: str) -> str:
    body_slug = sanitize_slug(title)[:32].strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"


def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:25_000]
    raw = re.findall(
        r"\b(0?[1-9]|1\d|2[0-5])\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
        head,
    )
    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.split()).strip(" .:-")
        low = clean.lower()
        if len(clean) >= 6 and "answer:" not in low and "?" not in clean and " exam " not in low:
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 130:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None

    hits = []
    for num, ch_name in known_chapters:
        pat = rf"(?:^|\b)(?:0?{num}\.\s+)?{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?(?=\s|$)"
        if re.search(pat, cleaned, re.IGNORECASE):
            hits.append((num, f"{num}. {ch_name}", ch_name))
    return hits[0] if len(hits) == 1 else None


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
    raw = text.encode("utf-8")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        piece = raw[pos : pos + step].decode("utf-8", errors="ignore")
        consumed = utf8_len(piece)
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out


def split_plain_large_body(body: str, max_bytes: int, context_prefix: str = "") -> list[str]:
    if utf8_len(body) <= max_bytes and not context_prefix:
        return [body]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64)
    chunks: list[str] = []
    buf: list[str] = []
    buf_bytes = 0
    open_fence: str | None = None

    def flush(add_context: bool):
        nonlocal buf, buf_bytes
        if not buf:
            return
        text_out = "".join(buf).strip()
        if open_fence is not None:
            text_out += f"\n{FENCE}"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"{FENCE}{open_fence}\n"
            if prefix:
                buf.append(prefix)
                buf_bytes = utf8_len(prefix)

    for ln in body.splitlines(keepends=True):
        stripped = ln.strip()
        ln_bytes = utf8_len(ln)

        if ln_bytes > budget:
            if buf:
                flush(add_context=True)
            for piece in split_utf8_safe(ln, budget):
                ctx = (context_prefix + "\n\n") if (chunks and context_prefix) else ""
                if open_fence is not None:
                    ctx += f"{FENCE}{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += f"\n{FENCE}"
                chunks.append(chunk_text)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush(add_context=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        if stripped.startswith(FENCE):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        text_out = "".join(buf).strip()
        if text_out:
            chunks.append(text_out)

    return chunks or [body]


def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False

    for line in body.splitlines(keepends=True):
        if line.lstrip().startswith(FENCE):
            in_fence = not in_fence

        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc):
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
            chunks.append(sec)
            continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else ""
        for piece in split_plain_large_body(text, max_bytes, context_prefix=ctx):
            chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": piece})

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
    h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
    title = h1_match.group(1).strip() if h1_match else (fallback_title or path.stem)

    updated_date = None
    upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if upd_match:
        try:
            updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date()
        except ValueError:
            updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE))
    prompts, sections = [], []

    if is_chat:
        raw_prompts = re.findall(
            r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
            text,
            re.DOTALL | re.MULTILINE,
        )
        for p in raw_prompts[:4]:
            compact = " ".join(p.split())
            if compact:
                prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE)
        skip = {"conclusion", "summary", "summary checklist before applying:"}
        sections = [h.strip()[:90] for h in h3s if h.strip().lower() not in skip][:8]
    else:
        seen = set()
        for line in text.splitlines():
            for ch in find_chapter_markers(line, known_chapters):
                if ch not in seen:
                    seen.add(ch)
                    sections.append(ch)
                    if len(sections) >= 12:
                        break
            if len(sections) >= 12:
                break

    return {
        "title": title,
        "updated_date": updated_date,
        "prompts": prompts,
        "sections": sections,
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }


def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str:
    label = f" {part_label}" if part_label else ""
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"


def aggregate_inter_urls(
    doc_ids: list[str], exclude_pack_url: str, graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        for nb in neighbors.get(did, []):
            nid = nb["doc_id"]
            if nid in doc_set:
                continue
            pack_candidates = doc_to_pack_urls.get(nid, [])
            dest_url = pack_candidates[0] if pack_candidates else (nb.get("target_url") or nb.get("raw_url"))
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
                    "is_pack": bool(pack_candidates),
                }
    return sorted(agg.values(), key=lambda x: x["score"], reverse=True)[:5]


def inject_links_into_distilled(graph: dict, doc_to_pack_urls: dict[str, list[str]]) -> None:
    neighbors = graph.get("neighbors", {})
    for doc_id, doc_meta in graph.get("docs", {}).items():
        dist_rel = doc_meta.get("distilled_rel")
        if not dist_rel or not dist_rel.startswith("distilled/"):
            continue
        p = Path(dist_rel)
        if not p.exists():
            continue

        raw = p.read_text(encoding="utf-8", errors="ignore")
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
            p_urls = doc_to_pack_urls.get(nid, [])
            target_url = ln.get("target_url") or ln.get("raw_url")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Full Pack]({p_urls[0]})" if p_urls else ""
            sec.append(
                f"- **[{ln['subject']}] {ln['title']}** (`sim={ln['score']:.2f}`{reason}) → "
                f"[Summary/Doc]({target_url}){pack_str}"
            )
        sec.append(SEMANTIC_HEADER_END)
        p.write_text(clean + "\n" + "\n".join(sec) + "\n", encoding="utf-8")


def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]:
    if not hot_core_items:
        (OUT_DIR / "hot-core.md").write_text(
            "# Tier 1: Core Knowledge\nNo core files configured yet.\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    priority_names = {
        "mentor profile": 0,
        "weak areas & mistake radar": 1,
        "mock scoreboard": 2,
        "semantic synthesis": 3,
        "preparation timeline": 4,
    }
    ordered = sorted(
        hot_core_items,
        key=lambda x: (priority_names.get(x.get("title", "").lower(), 50), x["path"].as_posix()),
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


def write_cold_chunks(
    group_name: str, items: list[dict], graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> tuple[list[dict], dict[str, list[str]]]:
    chunks, current_blocks, current_meta, current_size = [], [], [], 0
    for item in items:
        block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
        block_size = utf8_len(block)
        if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1500):
            chunks.append((current_blocks, current_meta))
            current_blocks, current_meta, current_size = [], [], 0
        current_blocks.append(block)
        current_meta.append(item)
        current_size += block_size
    if current_blocks:
        chunks.append((current_blocks, current_meta))

    written = []
    doc_cold_map: dict[str, list[str]] = {}
    for idx, (blocks, metas) in enumerate(chunks, start=1):
        suffix = f"-part{idx}" if len(chunks) > 1 else ""
        doc_ids = [m["path"].as_posix() for m in metas]
        cross_links = aggregate_inter_urls(doc_ids, "", graph, doc_to_pack_urls)
        link_lines = []
        if cross_links:
            link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
            for ln in cross_links:
                shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                link_lines.append(f"- [{ln['subject']}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}")
            link_lines.append("")

        content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "\n".join(link_lines) + "".join(blocks)
        short_hash = hashlib.md5(content.encode("utf-8")).hexdigest()[:8]
        filename = f"cold-{group_name}{suffix}.{short_hash}.md"
        (COLD_DIR / filename).write_text(content, encoding="utf-8")
        url = f"{RAW_BASE}/_ai_bundles/cold/{filename}"

        titles, prompts, sections, previews = [], [], [], []
        per_doc_details = []
        seen_rel = set()
        for m in metas:
            rel_str = m["path"].as_posix()
            doc_cold_map.setdefault(rel_str, [])
            if url not in doc_cold_map[rel_str]:
                doc_cold_map[rel_str].append(url)

            d = m["updated_date"].isoformat() if m.get("updated_date") else ""
            lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
            full_t = f"{lbl} ({d})" if d else lbl
            if full_t not in titles:
                titles.append(full_t)
            prompts.extend(m.get("prompts", []))
            sections.extend(m.get("sections", []))
            if m.get("preview"):
                previews.append(m["preview"])

            if rel_str not in seen_rel:
                seen_rel.add(rel_str)
                per_doc_details.append({
                    "title": full_t,
                    "prompts": m.get("prompts", [])[:2],
                    "sections": m.get("sections", [])[:4],
                })

        written.append(
            {
                "url": url,
                "group": group_name,
                "bundle_name": f"{group_name}{suffix}",
                "kb_size": utf8_len(content) / 1024.0,
                "titles": titles,
                "prompts": list(dict.fromkeys(prompts))[:10],
                "sections": list(dict.fromkeys(sections))[:12],
                "preview": previews[0] if previews else "",
                "per_doc_details": per_doc_details,
            }
        )
    return written, doc_cold_map


def write_semantic_bundles(
    graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict
) -> list[dict]:
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    docs_meta = graph.get("docs", {})
    clusters = graph.get("clusters", [])
    duplicates = graph.get("duplicates", [])
    chats_j = journal.get("chats", {})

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
        rel_pack = f"_ai_bundles/semantic/{slug}.md"
        pack_url = f"{RAW_BASE}/{rel_pack}"

        pack_lines = [
            f"# Semantic Cluster: {cl['label']}",
            f"> Cross-Folder Subjects: {', '.join(cl['subjects'])} | Docs: {cl['size']}",
            f"> Core Concepts: {', '.join(cl['concepts'])}",
            f"> Cluster URL: {pack_url}",
            "",
        ]
        source_packs_seen = set()
        for did in cl["doc_ids"]:
            dm = docs_meta.get(did, {})
            jrec = chats_j.get(did, {})
            summary = jrec.get("summary") or dm.get("summary", "")
            facts = jrec.get("key_facts", [])[:4]
            p_urls = doc_to_pack_urls.get(did, [])
            dist_url = dm.get("distilled_url") or dm.get("raw_url")

            block = [
                f"## [{dm.get('subject', 'general')}] {dm.get('title', did)}",
                f"- **Summary:** {summary}",
            ]
            for f in facts:
                block.append(f"  - {f}")
            u_parts = [f"[Primary]({dist_url})"]
            if p_urls:
                u_parts.append(f"[Full Pack]({p_urls[0]})")
                source_packs_seen.add(p_urls[0])
            block.append(f"- **Links:** {' | '.join(u_parts)}\n")
            block_txt = "\n".join(block)

            if utf8_len("\n".join(pack_lines) + block_txt) <= MAX_SEMANTIC_PACK_BYTES:
                pack_lines.append(block_txt)

        (SEMANTIC_DIR / f"{slug}.md").write_text("\n".join(pack_lines), encoding="utf-8")

        llms_sem_lines.append(
            f"- **{cl['label']}** ({cl['size']} docs | folders: {', '.join(cl['subjects'])}): {pack_url}"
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
            "doc_ids": cl["doc_ids"],
            "source_pack_urls": sorted(source_packs_seen),
        })

    if duplicates:
        llms_sem_lines.extend(["", "## Cross-Folder Near-Duplicate Alerts (Avoid Double-Loading)"])
        for dup in duplicates[:15]:
            llms_sem_lines.append(f"- `{dup['a']}` <-> `{dup['b']}` (sim={dup['score']:.2f})")

    (OUT_DIR / "llms-semantic.txt").write_text("\n".join(llms_sem_lines) + "\n", encoding="utf-8")
    return cluster_outputs


def write_2level_llms_index(
    cold_groups: dict[str, list[dict]],
    hot_core_urls: list[str],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    semantic_clusters: list[dict],
) -> dict[str, list[str]]:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    doc_to_cold_urls: dict[str, list[str]] = {}
    master_group_blocks: list[str] = []

    for group_name, items in sorted(cold_groups.items()):
        entries, g_map = write_cold_chunks(group_name, items, graph, doc_to_pack_urls)
        for rel_k, urls_v in g_map.items():
            doc_to_cold_urls.setdefault(rel_k, [])
            for u in urls_v:
                if u not in doc_to_cold_urls[rel_k]:
                    doc_to_cold_urls[rel_k].append(u)

        entry_blocks = []
        for ent in entries:
            el = [f"- URL: {ent['url']} ({ent['kb_size']:.1f} KB)", f"  Topic Group: {ent['bundle_name']}"]
            for doc_det in ent["per_doc_details"]:
                el.append(f"  - File: {doc_det['title']}")
                if doc_det["prompts"]:
                    el.append(f"    Questions: {' | '.join(doc_det['prompts'])}")
                if doc_det["sections"]:
                    el.append(f"    Sections: {' | '.join(doc_det['sections'])}")
            if ent["preview"]:
                el.append(f"  Preview: {ent['preview']}")
            el.append("")
            entry_blocks.append("\n".join(el))

        shards: list[list[str]] = []
        cur, cur_size = [], 0
        header_base = [
            f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s))",
            "# Output ONLY the 1 to 8 most relevant Cold Bundle URLs below for the user's question.",
            "",
        ]
        header_bytes = utf8_len("\n".join(header_base)) + 16
        for blk in entry_blocks:
            b_size = utf8_len(blk) + 2
            if cur and (header_bytes + cur_size + b_size > MAX_INDEX_BYTES):
                shards.append(cur)
                cur, cur_size = [], 0
            cur.append(blk)
            cur_size += b_size
        if cur:
            shards.append(cur)

        topic_urls: list[str] = []
        for s_idx, blks in enumerate(shards, start=1):
            suffix = f"-p{s_idx}" if len(shards) > 1 else ""
            fname = f"llms-{group_name}{suffix}.txt"
            (TOPICS_DIR / fname).write_text("\n".join(header_base + blks), encoding="utf-8")
            topic_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{fname}")

        sample_titles = []
        for ent in entries:
            for t in ent["titles"]:
                base_t = re.sub(r"\s*\[Part \d+/\d+.*?\]", "", t)
                if base_t not in sample_titles:
                    sample_titles.append(base_t)
                if len(sample_titles) >= 5:
                    break
            if len(sample_titles) >= 5:
                break

        g_lines = [
            f"## Group: `{group_name}` ({len(entries)} cold bundle(s))",
            f"- Topic Index: {' | '.join(topic_urls)}",
        ]
        if sample_titles:
            g_lines.append(f"- Includes: {', '.join(sample_titles)}")
        g_lines.append("")
        master_group_blocks.append("\n".join(g_lines))

    master_header = [
        "# Knowledge Base Master Directory (2-Level + Semantic Index)",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"# 1-Turn Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. For cross-folder topics or concepts, pick Semantic Cluster URLs from `llms-semantic.txt`; otherwise pick matching Topic Index URL(s) (`llms-*.txt`) below.",
        "2. In Turn 2, read that Topic Index or Semantic Cluster to load the exact 1 to 8 URLs.",
        "",
        f"## Tier 2 Topic Sub-Indexes ({len(cold_groups)} groups)",
        "",
    ]

    master_text = "\n".join(master_header + master_group_blocks)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        compact_blocks = [re.sub(r"\n- Includes:.*", "", b) for b in master_group_blocks]
        master_text = "\n".join(master_header + compact_blocks)

    (OUT_DIR / "llms.txt").write_text(master_text, encoding="utf-8")
    Path("llms.txt").write_text(master_text, encoding="utf-8")
    return doc_to_cold_urls


def write_pack_topic_index(pack_name: str, pack_title: str, part_entries: list[dict]) -> list[str]:
    entry_blocks = []
    total = len(part_entries)
    for idx, ent in enumerate(part_entries, start=1):
        el = [
            f"- URL: {ent['url']}",
            f"  Part: {idx}/{total}",
            f"  Files/Parts: {' | '.join(ent['titles'])}",
        ]
        if ent["prompts"]:
            el.append(f"  User Questions: {' | '.join(ent['prompts'])}")
        if ent["sections"]:
            el.append(f"  Topics/Chapters: {' | '.join(ent['sections'])}")
        if ent["preview"]:
            el.append(f"  Preview: {ent['preview']}")
        el.append("")
        entry_blocks.append("\n".join(el))

    chunks, cur, cur_size = [], [], 0
    for blk in entry_blocks:
        b_size = utf8_len(blk)
        if cur and (cur_size + b_size > MAX_INDEX_BYTES):
            chunks.append(cur)
            cur, cur_size = [], 0
        cur.append(blk)
        cur_size += b_size
    if cur:
        chunks.append(cur)

    index_urls = []
    for idx, blks in enumerate(chunks, start=1):
        suffix = f"-p{idx}" if len(chunks) > 1 else ""
        fname = f"{pack_name}-index{suffix}.md"
        header = [
            f"# Topic Index: {pack_title} ({total} Parts)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 8 most relevant Part URLs below for the user's question.",
            "",
        ]
        (PACKS_DIR / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{fname}")
    return index_urls


def write_static_packs(
    pack_items: dict[str, list[dict]], pack_meta: dict[str, dict], graph: dict
) -> tuple[dict[str, list[str]], dict[str, list[str]], dict[str, list[str]], dict[str, list[dict]]]:
    pack_urls: dict[str, list[str]] = {}
    pack_index_urls: dict[str, list[str]] = {}
    doc_to_pack_urls: dict[str, list[str]] = {}
    pack_related_urls: dict[str, list[dict]] = {}

    planned_chunks: dict[str, list[tuple[list[str], list[dict], str, str]]] = {}
    for pack_name, items in sorted(pack_items.items()):
        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in items:
            block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
            block_size = utf8_len(block)
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 1400):
                chunks.append((current_blocks, current_meta))
                current_blocks, current_meta, current_size = [], [], 0
            current_blocks.append(block)
            current_meta.append(item)
            current_size += block_size
        if current_blocks:
            chunks.append((current_blocks, current_meta))

        urls = []
        pack_entries = []
        for idx, (blocks, metas) in enumerate(chunks, start=1):
            filename = f"{pack_name}-p{idx}.md"
            url = f"{RAW_BASE}/_ai_bundles/packs/{filename}"
            urls.append(url)
            pack_entries.append((blocks, metas, filename, url))
            for m in metas:
                rel_str = m["path"].as_posix()
                doc_to_pack_urls.setdefault(rel_str, [])
                if url not in doc_to_pack_urls[rel_str]:
                    doc_to_pack_urls[rel_str].append(url)

        pack_urls[pack_name] = urls
        planned_chunks[pack_name] = pack_entries

    for pack_name, pack_entries in planned_chunks.items():
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}

        for idx, (blocks, metas, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            cross_links = aggregate_inter_urls(doc_ids, url, graph, doc_to_pack_urls)
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            link_lines = []
            if cross_links:
                link_lines.append("\n## 🔗 Semantically Related Inter-URLs")
                for ln in cross_links:
                    kind = "Pack" if ln["is_pack"] else "Doc"
                    shared = f" | concepts: {', '.join(ln['shared'])}" if ln["shared"] else ""
                    link_lines.append(
                        f"- [{ln['subject']} · {kind}] **{ln['title']}** (`sim={ln['score']:.2f}`{shared}): {ln['url']}"
                    )
                link_lines.append("")

            content = f"# Subject Pack: {pack_name} (Part {idx}/{total})\n" + "\n".join(link_lines) + "".join(blocks)
            (PACKS_DIR / filename).write_text(content, encoding="utf-8")

            titles, prompts, sections, previews = [], [], [], []
            for m in metas:
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
                full_t = f"{lbl} ({d})" if d else lbl
                if full_t not in titles:
                    titles.append(full_t)
                prompts.extend(m.get("prompts", []))
                sections.extend(m.get("sections", []))
                if m.get("preview"):
                    previews.append(m["preview"])

            part_entries.append(
                {
                    "url": url,
                    "titles": titles,
                    "prompts": list(dict.fromkeys(prompts))[:6],
                    "sections": list(dict.fromkeys(sections))[:8],
                    "preview": previews[0] if previews else "",
                }
            )

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT:
            pack_title = pack_meta.get(pack_name, {}).get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, pack_title, part_entries)
        else:
            pack_index_urls[pack_name] = []

    return pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls


def build_hot_recent_text(
    recent_docs: list[dict],
    distilled_by_source: dict[str, dict],
    doc_to_pack_urls: dict[str, list[str]],
    doc_to_cold_urls: dict[str, list[str]],
) -> str:
    if not recent_docs:
        return f"# Tier 1: Recent Changes\nNo files updated in the last {RECENT_DAYS} days.\n"

    recent_docs.sort(key=lambda x: (x["sort_d"], -x["body_bytes"]), reverse=True)

    header = (
        f"# Tier 1: Recent Distilled Summaries + Activity Digest (Last {RECENT_DAYS} Days)\n"
        f"Covers {len(recent_docs)} recently updated file(s) with distilled takeaways and direct Pack/Cold links.\n\n"
        "## Recent Activity Digest\n\n"
    )
    digest_blocks: list[str] = []
    cur_bytes = utf8_len(header)

    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        kb_sz = doc["body_bytes"] / 1024.0
        d_str = doc["sort_d"].isoformat() if doc["sort_d"] != date.min else "recent"
        packs = doc_to_pack_urls.get(rel_str, [])
        colds = doc_to_cold_urls.get(rel_str, [])

        lines = [f"- **{doc['title']}** (`{rel_str}`, {kb_sz:.1f} KB, Updated: {d_str})"]
        if packs:
            p_ref = packs[0] if len(packs) == 1 else f"{packs[0]} .. ({len(packs)} parts)"
            lines.append(f"  - Pack: {p_ref}")
        if colds:
            c_ref = colds[0] if len(colds) == 1 else f"{colds[0]} .. ({len(colds)} bundles)"
            lines.append(f"  - Cold: {c_ref}")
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
    inline_header = "\n## Recent Distilled & Compact Notes (Full Inline)\n"
    inline_bytes = utf8_len(inline_header)
    for doc in recent_docs:
        rel_str = doc["path"].as_posix()
        dist = distilled_by_source.get(rel_str)
        if dist and dist["body_bytes"] <= 10_000:
            blk = format_file_block(dist["path"], dist["body"])
        elif doc["body_bytes"] <= MAX_RECENT_FILE_BYTES:
            blk = format_file_block(doc["path"], doc["body"])
        else:
            continue

        b_size = utf8_len(blk)
        if cur_bytes + inline_bytes + b_size > MAX_RECENT_TOTAL_BYTES:
            break
        inline_blocks.append(blk)
        inline_bytes += b_size

    out = [header + "".join(digest_blocks)]
    if inline_blocks:
        out.append(inline_header + "".join(inline_blocks))
    return "".join(out)


def build_search_index(graph: dict, doc_to_pack_urls: dict[str, list[str]], journal: dict) -> list[dict]:
    docs_meta = graph.get("docs", {})
    neighbors = graph.get("neighbors", {})
    chats_j = journal.get("chats", {})

    items = []
    for doc_id, dm in docs_meta.items():
        jrec = chats_j.get(doc_id, {})
        nbs = []
        for nb in neighbors.get(doc_id, [])[:5]:
            p_urls = doc_to_pack_urls.get(nb["doc_id"], [])
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": p_urls[0] if p_urls else (nb.get("target_url") or nb.get("raw_url")),
            })
        p_urls = doc_to_pack_urls.get(doc_id, [])
        items.append({
            "doc_id": doc_id,
            "type": dm.get("doc_type", "chat"),
            "subject": dm.get("subject", "miscellaneous"),
            "title": dm.get("title", doc_id),
            "date": dm.get("date", ""),
            "concepts": dm.get("concepts", []),
            "summary": jrec.get("summary") or dm.get("summary", ""),
            "pack_url": p_urls[0] if p_urls else "",
            "distilled_url": dm.get("distilled_url", ""),
            "raw_url": dm.get("raw_url", ""),
            "related": nbs,
        })

    (OUT_DIR / "search-index.json").write_text(
        json.dumps({"updated_at": TODAY.isoformat(), "items": items}, ensure_ascii=False),
        encoding="utf-8",
    )
    return items


def build_journey_payload(journal: dict) -> dict:
    chats = journal.get("chats", {})
    mistakes = []
    mocks = []
    topic_counts: dict[str, int] = {}
    error_counts: dict[str, int] = {}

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

    prelims_days = (date(2027, 8, 15) - TODAY).days
    mains_days = (date(2027, 9, 20) - TODAY).days

    return {
        "prelims_days": prelims_days,
        "mains_days": mains_days,
        "total_distilled": len(chats),
        "mistakes": sorted(mistakes, key=lambda x: x["date"], reverse=True),
        "mocks": sorted(mocks, key=lambda x: x["date"], reverse=True),
        "top_topics": sorted(topic_counts.items(), key=lambda x: x[1], reverse=True)[:12],
        "error_breakdown": sorted(error_counts.items(), key=lambda x: x[1], reverse=True),
    }


def build_interview_scenarios(journal: dict) -> list[dict]:
    base = [
        {
            "id": "ge-first-speaker",
            "category": "SBI PO Group Exercise",
            "title": "Be Speaker #1 in Group Exercise (GE)",
            "framework": "P-R-E-P: Point (1 crisp stance) -> Reason (why) -> Example (banking/economy) -> Point (invite group)",
            "prompt": "Topic: 'Should public sector banks prioritize rural financial inclusion over short-term profitability?' Open the table as Speaker #1 in 30 seconds.",
            "sample_opener": "Good morning everyone. To kick things off, I believe profitability and financial inclusion are complementary rather than mutually exclusive—sustainable branch economics enables deeper rural credit over time. Let's evaluate both operational cost and digital onboarding models.",
        },
        {
            "id": "panel-intro",
            "category": "SBI PO Personal Interview",
            "title": "Panel Entry & Bio Icebreaker",
            "framework": "Past -> Present -> Future + Hook (give the panel 1 strong curiosity hook to ask next)",
            "prompt": "Good morning, please have a seat. Tell us briefly about yourself and why you are shifting into banking as a Probationary Officer.",
            "sample_opener": "Good morning Sir, good morning Ma'am. I'm from [City] with a background in [Field], and over the past year I've built systematic problem-solving habits around quantitative analysis and banking awareness—which drew me to SBI PO's blend of credit judgment and frontline leadership.",
        },
        {
            "id": "casual-small-talk",
            "category": "Conversation Initiation",
            "title": "Break the Ice With a Peer or Senior",
            "framework": "O-B-Q: Observation (shared setting) -> Bridge (brief personal note) -> Open Question (how/what)",
            "prompt": "You are waiting outside a seminar or mock-test center next to someone reviewing notes. Start a natural 2-sentence conversation without feeling awkward.",
            "sample_opener": "Hey, I noticed you're working through PracticeMock Mains puzzles—their floor-based sets have been brutal lately. How are you pacing yourself on the 2-variable ones?",
        },
        {
            "id": "unfamiliar-rbi",
            "category": "SBI PO Personal Interview",
            "title": "Bridge an Unfamiliar Banking / RBI Question",
            "framework": "Acknowledge Honestly -> Anchor Known Principle -> Ask/Frame Constructively",
            "prompt": "Panelist asks: 'What is your view on the RBI's recent liquidity framework changes and NBFC co-lending norms?' Open smoothly even if you only recall the broad concept.",
            "sample_opener": "Thank you for that question, Sir. While I don't want to guess exact circular numbers from memory, from a risk-management lens the RBI's priority is balancing credit flow through NBFC co-lending with stronger capital and liquidity buffers across banks.",
        },
    ]

    # Inject 2 dynamic scenarios from latest GA/mistakes in journal
    chats = sorted(
        journal.get("chats", {}).values(),
        key=lambda c: (c.get("date", ""), c.get("mtime", 0)),
        reverse=True,
    )
    for idx, c in enumerate(chats[:25]):
        subj = (c.get("subject") or "").lower()
        if any(k in subj for k in ("ga", "general", "bank", "english")):
            base.append({
                "id": f"dyn-{idx}",
                "category": f"From Your Notes ({c.get('subject', 'GA')})",
                "title": f"Explain: {c.get('title', 'Current Topic')[:55]}",
                "framework": "O-B-Q / Headline -> Impact on Banks -> Your Takeaway",
                "prompt": f"Summarize '{c.get('title', 'this topic')}' aloud in 30 seconds for an interview panel, then end with one follow-up angle.",
                "sample_opener": f"Sure—at its core, {c.get('summary', '')[:200]}",
            })
            if len(base) >= 6:
                break
    return base


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>AI KB — Packs, Semantic, Audio & SBI PO Interview</title>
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
    .wrap { max-width: 860px; margin: 0 auto; }
    h1 { font-size: 1.25rem; margin: 0 0 4px; }
    .sub { font-size: 0.84rem; color: var(--muted); margin-bottom: 12px; }
    .mode-nav { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
    .mode-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 8px 12px; border-radius: 10px; font-size: 0.83rem; font-weight: 600; cursor: pointer;
    }
    .mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .quick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .chip {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 6px 10px; border-radius: 999px; font-size: 0.8rem; cursor: pointer; white-space: nowrap;
    }
    .chip.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
    .chip.ok { background: var(--ok); border-color: var(--ok); color: #052e16; font-weight: 600; }
    .search, input[type="password"], textarea, select {
      width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--card); color: var(--text); font-size: 0.92rem; margin-bottom: 10px;
    }
    .tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 8px; margin-bottom: 10px; }
    .section-title {
      font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.06em;
      color: #93c5fd; margin: 16px 2px 8px; font-weight: 700;
    }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 12px;
      padding: 12px; margin-bottom: 10px;
    }
    .card.selected { border-color: var(--accent); background: var(--card2); }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .title { font-size: 0.96rem; font-weight: 600; line-height: 1.3; }
    .meta { font-size: 0.78rem; color: var(--muted); margin-top: 4px; line-height: 1.4; }
    .badge {
      display: inline-block; font-size: 0.72rem; padding: 2px 7px; border-radius: 999px;
      background: #1e293b; color: #cbd5e1; margin-right: 6px;
    }
    .badge.idx { background: #312e81; color: #c7d2fe; border: 1px solid #4f46e5; }
    .btns { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
    button {
      border: 1px solid var(--border); background: #223052; color: #fff;
      padding: 7px 11px; border-radius: 8px; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    }
    button.copy-btn { background: var(--accent); border-color: var(--accent); }
    button.copy-btn.idx-btn { background: #4f46e5; border-color: #6366f1; }
    button.copy-btn.copied { background: var(--ok); border-color: var(--ok); color: #052e16; }
    button.sel-btn.on { background: #1d4ed8; border-color: #60a5fa; }
    button.rec-btn { background: #b91c1c; border-color: #ef4444; }
    button.good-btn { background: #047857; border-color: #10b981; }
    details { margin-top: 8px; }
    summary { font-size: 0.78rem; color: var(--muted); cursor: pointer; }
    .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
    .part-btn { background: #0f172a; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px; }
    .batch-btn { background: #1e293b; border-color: #475569; font-size: 0.75rem; padding: 5px 9px; border-radius: 6px; }
    .rel-list { margin: 6px 0 0; padding-left: 16px; font-size: 0.78rem; color: var(--muted); }
    .rel-list a { color: #93c5fd; text-decoration: none; }
    .hidden { display: none; }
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
    .coach-box { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-top: 10px; font-size: 0.86rem; }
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
    <h1>AI KB — Packs, Semantic, Audio & SBI PO Interview</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Semantic Search</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey & Mistakes</button>
      <button class="mode-btn" data-mode="audio">🎙️ Audio & Interview</button>
    </div>

    <section id="view-packs">
      <input class="search" id="searchBox" type="search" placeholder="Search subject, chapter, or chat..." />
      <div class="tabs" id="subjectTabs"></div>
      <div id="listRoot"></div>
    </section>

    <section id="view-semantic" class="hidden">
      <input class="search" id="semanticSearchBox" type="search" placeholder="Filter cross-folder semantic clusters..." />
      <div id="semanticRoot"></div>
    </section>

    <section id="view-search" class="hidden">
      <input class="search" id="docSearchBox" type="search" placeholder="Search concepts, formulas, Oliveboard, Apps Script across all folders..." />
      <div id="docSearchRoot"></div>
    </section>

    <section id="view-journey" class="hidden">
      <div class="stats-grid" id="journeyStats"></div>
      <div class="section-title">Top Recurring Weak Topics</div>
      <div class="card" id="weakTopicsBox"></div>
      <div class="section-title">Recent Mistakes & Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>

    <section id="view-audio" class="hidden">
      <!-- Dedicated Conversation Initiation Toggle -->
      <div class="toggle-pill">
        <div>
          <div class="title">🗣️ Conversation Initiation Mode</div>
          <div class="meta">Focus on the first 5–30s: 3-2-1 speak-first countdown, reaction-delay timer, and opener frameworks (O-B-Q / P-R-E-P).</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="initiationToggle" checked />
          <span class="slider"></span>
        </label>
      </div>

      <!-- Browser-Only Live AI Coach Toggle -->
      <div class="toggle-pill">
        <div>
          <div class="title">🤖 Browser-Only Live AI Coach (Local API Key)</div>
          <div class="meta">Optional: stays strictly inside your phone's <code>localStorage</code>—never synced to GitHub. Unlocks <code>gemini-3.8-flash</code> audio scoring &amp; <code>gemini-3.8-live</code> WebSocket voice roleplay.</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="liveCoachToggle" />
          <span class="slider"></span>
        </label>
      </div>

      <div class="card hidden" id="liveKeyCard">
        <div class="title">Browser-Only Gemini API Key</div>
        <div class="meta">Saved only in this browser's <code>localStorage</code>. Direct calls go from your browser to Google API.</div>
        <div style="margin-top:8px;">
          <input type="password" id="browserApiKey" placeholder="Paste your Gemini API key (AIza...)" autocomplete="off" />
          <div class="btns">
            <button class="good-btn" id="saveBrowserKeyBtn">Save Key Locally</button>
            <button id="clearBrowserKeyBtn">Forget Key</button>
            <select id="liveModelSelect" style="width:auto;margin:0;padding:6px 10px;">
              <option value="gemini-3.8-live">Live Voice: gemini-3.8-live</option>
              <option value="gemini-3.1-flash-live-preview">Live Voice: gemini-3.1-flash-live-preview</option>
            </select>
          </div>
          <div class="meta" id="keyStatusMsg"></div>
        </div>
      </div>

      <!-- Practice & Progress Stats -->
      <div class="stats-grid" id="speakingStats"></div>

      <!-- Practice Studio Card -->
      <div class="card">
        <div class="row">
          <div>
            <div class="title" id="scenarioTitle">Practice Drill</div>
            <div class="meta" id="scenarioCat"></div>
          </div>
          <div class="btns">
            <button id="nextScenarioBtn">Next Prompt</button>
            <button id="toggleHintBtn">Show Framework</button>
          </div>
        </div>
        <div style="margin-top:10px;font-size:0.95rem;" id="scenarioPrompt"></div>
        <div class="coach-box hidden" id="scenarioHintBox"></div>

        <div style="margin-top:12px;">
          <div class="btns">
            <button class="copy-btn" id="startDrillBtn">▶ 3-2-1 Start Speaking</button>
            <button class="rec-btn hidden" id="stopDrillBtn">⏹ Stop Recording</button>
            <button class="good-btn hidden" id="aiAnalyzeBtn">🤖 Get Gemini 3.8 Feedback</button>
            <button class="idx-btn copy-btn hidden" id="liveConnectBtn">📞 Start Live Roleplay</button>
            <button class="rec-btn hidden" id="liveSendTurnBtn">🎙️ Record &amp; Send Turn</button>
            <button class="hidden" id="liveDisconnectBtn">End Call</button>
          </div>
          <div class="meter-wrap"><div class="meter-fill" id="micMeter"></div></div>
          <div class="meta" id="drillTimerLine">Ready. Tap Start Speaking (or toggle Browser-Only Live AI Coach above).</div>
          <audio id="userPlayback" controls class="hidden"></audio>
        </div>

        <div class="coach-box hidden" id="aiFeedbackBox"></div>

        <!-- Self Rating & Logging -->
        <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
          <div class="meta">Log Confidence (updates streak &amp; avg start delay):</div>
          <div class="parts" style="margin-top:6px;">
            <button class="part-btn" onclick="logPracticeScore(1)">1 (Froze)</button>
            <button class="part-btn" onclick="logPracticeScore(2)">2 (Hesitated)</button>
            <button class="part-btn" onclick="logPracticeScore(3)">3 (Okay)</button>
            <button class="part-btn" onclick="logPracticeScore(4)">4 (Smooth)</button>
            <button class="part-btn good-btn" onclick="logPracticeScore(5)">5 (Confident!)</button>
            <button id="exportTrackBtn">Copy [TRACK] Log for AI Studio</button>
          </div>
        </div>
      </div>

      <!-- Pre-generated Audio Overviews -->
      <div class="section-title">🎧 Daily Gemini Audio Overviews (TTS)</div>
      <div id="audioTracksRoot"></div>

      <!-- Recent Practice History -->
      <div class="section-title">📈 Speaking &amp; Initiation Progress Log</div>
      <div class="card" style="overflow-x:auto;"><table id="speakingLogTable"></table></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo"></div>
    <div class="btns">
      <button id="mixClearBtn">Clear</button>
      <button class="copy-btn" id="mixCopyBtn">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById('kb-data').textContent);
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const DISCOVERY_LINE = "Read the Master Knowledge Base Index via URL context and output only the matching Semantic Cluster, Topic Index (`llms-*.txt`), or Cold Bundle URLs for my question.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;
    let activeSubject = "all";
    const selected = new Set();
    let visibleClusters = [];
    let visibleSearchItems = [];

    function esc(s) {
      return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function copyText(text, btn, labelAfter) {
      const done = () => {
        if (!btn) return;
        const orig = btn.textContent;
        btn.textContent = labelAfter || "Copied!";
        btn.classList.add("copied", "ok");
        setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied", "ok"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }

    function effectiveUrls(p) {
      return (p.index_urls && p.index_urls.length > 0) ? p.index_urls : p.urls;
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      if (selected.size === 0) { bar.classList.remove("show"); return; }
      let totalUrls = 0;
      DATA.packs.forEach(p => { if (selected.has(p.name)) totalUrls += effectiveUrls(p).length; });
      bar.classList.add("show");
      info.textContent = `Selected: ${selected.size} pack(s) • ${totalUrls} / 20 URLs`;
      info.classList.toggle("over", totalUrls > 20);
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey", "audio"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
      });
    });

    function renderQuick() {
      document.getElementById("subInfo").textContent =
        `${DATA.repo} • ${DATA.packs.length} pack(s) • ${(DATA.semantic_clusters || []).length} semantic clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\n") : DATA.quick.core;
      const items = [
        { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\n" + DISCOVERY_LINE },
        { label: "Copy llms-semantic.txt", text: DATA.quick.semantic + "\n" + DISCOVERY_LINE },
        { label: "Copy Core + Recent", text: coreJoined + "\n" + DATA.quick.recent + "\n" + PROMPT_LINE },
        { label: "Copy Core Only", text: coreJoined + "\n" + PROMPT_LINE }
      ];
      items.forEach(it => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {};
      DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; });
      const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({
        slug: s.slug,
        label: `${s.label} (${counts[s.slug] || 0})`
      }))];
      all.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function renderList() {
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      });

      const groups = new Map();
      filtered.forEach(p => {
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      });

      if (groups.size === 0) {
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${subjObj.label} yet. Create a "${subjObj.label}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }

      groups.forEach((packs, subjLabel) => {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${subjLabel} (${packs.length})`;
        root.appendChild(h);

        packs.forEach(p => {
          const isLarge = p.index_urls && p.index_urls.length > 0;
          const card = document.createElement("div");
          card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div");
          row.className = "row";

          const left = document.createElement("div");
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = p.title;
          left.appendChild(title);

          const meta = document.createElement("div");
          meta.className = "meta";
          const badge = document.createElement("span");
          badge.className = "badge" + (isLarge ? " idx" : "");
          badge.textContent = isLarge
            ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)`
            : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`;
          meta.appendChild(badge);
          const sumSpan = document.createElement("span");
          sumSpan.textContent = p.summary;
          meta.appendChild(sumSpan);
          left.appendChild(meta);

          const btns = document.createElement("div");
          btns.className = "btns";

          const selBtn = document.createElement("button");
          selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : "");
          selBtn.textContent = selected.has(p.name) ? "✓" : "+";
          selBtn.onclick = () => {
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          };

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {
            const txt = isLarge
              ? (p.index_urls.join("\n") + "\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\n") + "\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          };

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);

          const rels = p.related_urls || [];
          if (!isLarge && rels.length > 0 && p.urls.length + rels.length <= 20) {
            const relBtn = document.createElement("button");
            relBtn.textContent = "+Links";
            relBtn.title = "Copy Pack URLs + Top Inter-URL Semantic Neighbors";
            relBtn.onclick = () => {
              const allU = [...new Set([...p.urls, ...rels.map(r => r.url)])].slice(0, 20);
              copyText(allU.join("\n") + "\n" + PROMPT_LINE, relBtn, "Copied!");
            };
            btns.appendChild(relBtn);
          }

          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1 || rels.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches, parts & ${rels.length} semantic link(s)`
              : `Parts (${p.urls.length}) & ${rels.length} semantic link(s)`;
            det.appendChild(sum);

            if (isLarge) {
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${start + 1}–P${end}`;
                bb.onclick = () => copyText(slice.join("\n") + "\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }
              det.appendChild(batchDiv);
            }

            if (p.urls.length > 1) {
              const partsDiv = document.createElement("div");
              partsDiv.className = "parts";
              p.urls.forEach((u, idx) => {
                const pb = document.createElement("button");
                pb.className = "part-btn";
                pb.textContent = `P${idx + 1}`;
                pb.onclick = () => copyText(u + "\n" + PROMPT_LINE, pb, "✓");
                partsDiv.appendChild(pb);
              });
              det.appendChild(partsDiv);
            }

            if (rels.length > 0) {
              const ul = document.createElement("ul");
              ul.className = "rel-list";
              rels.forEach(r => {
                const li = document.createElement("li");
                li.innerHTML = `[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim=${Number(r.score).toFixed(2)})`;
                ul.appendChild(li);
              });
              det.appendChild(ul);
            }
            card.appendChild(det);
          }

          root.appendChild(card);
        });
      });
    }

    function copySemanticCluster(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      copyText(c.url + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySemanticBundle(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      const bundle = [...new Set([c.url, ...(c.source_pack_urls || []).slice(0, 5)])].slice(0, 20);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySearchBundle(idx, btn) {
      const it = visibleSearchItems[idx];
      if (!it) return;
      const primary = it.pack_url || it.distilled_url || it.raw_url;
      const bundle = [...new Set([primary, ...(it.related || []).map(r => r.url)].filter(Boolean))].slice(0, 8);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function renderSemanticClusters() {
      const q = document.getElementById("semanticSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("semanticRoot");
      visibleClusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return (c.label + " " + c.subjects.join(" ") + " " + c.concepts.join(" ")).toLowerCase().includes(q);
      });
      root.innerHTML = visibleClusters.map((c, idx) => `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta">${c.size} linked docs • Folders: ${esc(c.subjects.join(", "))}</div>
              <div class="meta">${c.concepts.slice(0, 6).map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>
            </div>
            <div class="btns">
              <button class="copy-btn" onclick="copySemanticCluster(${idx}, this)">Copy Cluster</button>
              <button onclick="copySemanticBundle(${idx}, this)">+Source Packs</button>
            </div>
          </div>
        </div>
      `).join("") || '<div class="card meta">No semantic clusters built yet. Run workflow once to generate.</div>';
    }

    function renderDocSearch() {
      const q = document.getElementById("docSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("docSearchRoot");
      const terms = q ? q.split(/\s+/) : [];
      const scored = (DATA.search_items || []).map(it => {
        const hay = (it.title + " " + it.subject + " " + (it.concepts || []).join(" ") + " " + (it.summary || "")).toLowerCase();
        let score = 0;
        if (!terms.length) score = 1;
        else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
        return { it, score };
      }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);

      visibleSearchItems = scored.map(x => x.it);
      root.innerHTML = visibleSearchItems.map((it, idx) => {
        const rels = (it.related || []).slice(0, 3).map(r =>
          `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${Number(r.score).toFixed(2)})</li>`
        ).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">[${esc(it.subject)}] ${esc(it.title)}</div>
                <div class="meta">${esc(it.date)} • ${(it.concepts || []).slice(0, 5).map(c => `<span class="badge">${esc(c)}</span>`).join("")}</div>
                <div class="meta">${esc((it.summary || "").slice(0, 190))}</div>
                ${rels ? `<ul class="rel-list">${rels}</ul>` : ""}
              </div>
              <div class="btns">
                <button class="copy-btn" onclick="copySearchBundle(${idx}, this)">Copy + Related</button>
              </div>
            </div>
          </div>
        `;
      }).join("") || '<div class="card meta">No matching notes found.</div>';
    }

    function renderJourney() {
      const j = DATA.journey || { prelims_days: 0, mains_days: 0, total_distilled: 0, mistakes: [], mocks: [], top_topics: [] };
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (Aug 2027)</div><div class="stat-num" style="color:#60a5fa;">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (Sep 2027)</div><div class="stat-num" style="color:var(--warn);">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num" style="color:var(--ok);">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>
      `;
      document.getElementById("weakTopicsBox").innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join("")
        : '<span class="meta">No [TRACK] items logged yet.</span>';

      document.getElementById("mistakesTable").innerHTML =
        "<tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

      document.getElementById("mocksTable").innerHTML =
        "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>" +
        (j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
    }

    /* ===== AUDIO OVERVIEWS & CONVERSATION INITIATION PRACTICE ===== */
    const LS_KEY_API = "ai_kb_browser_gemini_key";
    const LS_KEY_LOGS = "ai_kb_speaking_logs_v1";
    const LS_KEY_INIT = "ai_kb_initiation_mode_v1";
    const LS_KEY_LIVE_ON = "ai_kb_live_coach_on_v1";

    let curScenarioIdx = 0;
    let mediaRecorder = null;
    let recordedChunks = [];
    let recordedBlob = null;
    let recordedMime = "";
    let recStream = null;
    let meterCtx = null;
    let meterTimer = null;
    let recStartedAt = 0;
    let speechLatencySec = null;
    let lastDurationSec = 0;

    // Live WebSocket state
    let liveWs = null;
    let liveAudioCtx = null;
    let livePlayTime = 0;
    let liveTurnChunks = [];
    let liveProcessor = null;
    let liveTurnRecording = false;
    let liveInputRate = 16000;

    function getSpeakingLogs() {
      try { return JSON.parse(localStorage.getItem(LS_KEY_LOGS) || "[]"); }
      catch (e) { return []; }
    }

    function saveSpeakingLogs(arr) {
      localStorage.setItem(LS_KEY_LOGS, JSON.stringify(arr.slice(0, 200)));
    }

    function computeStreak(logs) {
      const days = new Set(logs.map(l => (l.ts || "").slice(0, 10)).filter(Boolean));
      let streak = 0;
      const d = new Date();
      for (let i = 0; i < 60; i++) {
        const iso = d.toISOString().slice(0, 10);
        if (days.has(iso)) streak++;
        else if (i > 0) break;
        d.setDate(d.getDate() - 1);
      }
      return streak;
    }

    function getActiveScenarios() {
      const all = DATA.interview_scenarios || [];
      const initOnly = document.getElementById("initiationToggle").checked;
      if (!initOnly) return all;
      const filtered = all.filter(s => s.id === "ge-first-speaker" || s.id === "panel-intro" || s.id === "casual-small-talk" || s.id === "unfamiliar-rbi");
      return filtered.length ? filtered : all;
    }

    function renderScenario() {
      const list = getActiveScenarios();
      if (!list.length) return;
      curScenarioIdx = curScenarioIdx % list.length;
      const sc = list[curScenarioIdx];
      const initOnly = document.getElementById("initiationToggle").checked;
      document.getElementById("scenarioTitle").textContent = (initOnly ? "🗣️ Opener Drill: " : "🎯 Interview Q: ") + sc.title;
      document.getElementById("scenarioCat").textContent = sc.category;
      document.getElementById("scenarioPrompt").textContent = sc.prompt;
      document.getElementById("scenarioHintBox").innerHTML =
        `<div><b>Framework:</b> ${esc(sc.framework)}</div>` +
        `<div style="margin-top:6px;"><b>Model Opener:</b> ${esc(sc.sample_opener)}</div>`;
    }

    function renderAudioTracks() {
      const root = document.getElementById("audioTracksRoot");
      const tracks = (DATA.audio_manifest && DATA.audio_manifest.tracks) || [];
      if (!tracks.length) {
        root.innerHTML = '<div class="card meta">No audio overviews generated yet. Run the workflow once with GEMINI_API_KEY set to synthesize today\'s 2-speaker MP3 briefings.</div>';
        return;
      }
      root.innerHTML = tracks.map(tr => {
        const src = tr.pages_path || tr.raw_url;
        const lines = (tr.transcript || []).map(l => `<div>${esc(l)}</div>`).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">${esc(tr.title || tr.label)}</div>
                <div class="meta">${esc(tr.date)} • ${esc(tr.tts_model || "gemini-3.8-flash-tts")} • ${esc(tr.size_kb || "")} KB</div>
                <div class="meta">${(tr.topics || []).map(t => `<span class="badge">${esc(t)}</span>`).join("")}</div>
              </div>
              <div class="btns">
                <a class="part-btn" style="text-decoration:none;color:#93c5fd;" href="${esc(src)}" target="_blank">Download</a>
              </div>
            </div>
            <audio controls preload="none" src="${esc(src)}"></audio>
            ${lines ? `<details><summary>Show 2-Speaker Transcript</summary><div class="meta" style="margin-top:6px;">${lines}</div></details>` : ""}
          </div>
        `;
      }).join("");
    }

    function renderSpeakingStatsAndTable() {
      const logs = getSpeakingLogs();
      const streak = computeStreak(logs);
      const lats = logs.map(l => l.latency).filter(v => typeof v === "number" && v >= 0);
      const avgLat = lats.length ? (lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1) + "s" : "-";
      const avgConf = logs.length ? (logs.reduce((a, b) => a + (b.score || 3), 0) / logs.length).toFixed(1) + "/5" : "-";
      const initCount = logs.filter(l => l.mode === "initiation").length;

      document.getElementById("speakingStats").innerHTML = `
        <div class="card"><div class="meta">Daily Streak</div><div class="stat-num" style="color:var(--ok);">${streak}d</div></div>
        <div class="card"><div class="meta">Initiation Drills</div><div class="stat-num" style="color:#60a5fa;">${initCount}</div></div>
        <div class="card"><div class="meta">Avg Start Delay</div><div class="stat-num" style="color:var(--warn);">${avgLat}</div></div>
        <div class="card"><div class="meta">Avg Confidence</div><div class="stat-num">${avgConf}</div></div>
      `;

      document.getElementById("speakingLogTable").innerHTML =
        "<tr><th>Date</th><th>Mode</th><th>Scenario</th><th>Start Delay</th><th>Duration</th><th>Conf</th></tr>" +
        (logs.slice(0, 25).map(l =>
          `<tr><td>${esc((l.ts || "").slice(0, 10))}</td><td>${esc(l.mode)}</td><td>${esc(l.title)}</td><td>${l.latency !== null && l.latency !== undefined ? l.latency + "s" : "-"}</td><td>${l.duration || 0}s</td><td>${l.score}/5</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No practice sessions logged yet.</td></tr>');
    }

    function updateCoachModeUI() {
      const liveOn = document.getElementById("liveCoachToggle").checked;
      localStorage.setItem(LS_KEY_LIVE_ON, liveOn ? "1" : "0");
      document.getElementById("liveKeyCard").classList.toggle("hidden", !liveOn);
      const savedKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(liveOn && savedKey));
      if (recordedBlob && liveOn && savedKey) {
        document.getElementById("aiAnalyzeBtn").classList.remove("hidden");
      } else {
        document.getElementById("aiAnalyzeBtn").classList.add("hidden");
      }
      document.getElementById("keyStatusMsg").textContent = savedKey
        ? "Key saved locally in browser (ready for Gemini 3.8 Flash scoring & Live voice)."
        : "No key saved. Local timer + playback + TTS audio overviews still work fully offline.";
    }

    function pickRecorderMime() {
      if (typeof MediaRecorder === "undefined") return "";
      const cands = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"];
      for (const c of cands) {
        try { if (MediaRecorder.isTypeSupported(c)) return c; } catch (e) {}
      }
      return "";
    }

    async function beginLocalRecording() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        document.getElementById("drillTimerLine").textContent = "Microphone API unavailable in this browser context.";
        return;
      }
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      const timerLine = document.getElementById("drillTimerLine");
      startBtn.disabled = true;

      for (let n = 3; n >= 1; n--) {
        timerLine.textContent = `Speak as soon as beep/GO appears... ${n}`;
        await new Promise(r => setTimeout(r, 750));
      }

      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recordedMime = pickRecorderMime();
        mediaRecorder = recordedMime ? new MediaRecorder(recStream, { mimeType: recordedMime }) : new MediaRecorder(recStream);
        recordedChunks = [];
        recordedBlob = null;
        speechLatencySec = null;
        recStartedAt = Date.now();

        mediaRecorder.ondataavailable = ev => { if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data); };
        mediaRecorder.onstop = () => {
          lastDurationSec = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000));
          const mimeOut = (recordedMime || mediaRecorder.mimeType || "audio/webm").split(";")[0];
          recordedBlob = new Blob(recordedChunks, { type: mimeOut });
          const pb = document.getElementById("userPlayback");
          pb.src = URL.createObjectURL(recordedBlob);
          pb.classList.remove("hidden");
          const latTxt = speechLatencySec !== null ? `Started in ${speechLatencySec}s` : "Low mic level";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${latTxt}). Play back or rate below!`;
          updateCoachModeUI();
          stopMicMeter();
        };

        // Acoustic voice-onset detector via AnalyserNode
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          meterCtx = new AudioCtx();
          const src = meterCtx.createMediaStreamSource(recStream);
          const analyser = meterCtx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const dataArr = new Uint8Array(analyser.fftSize);
          let hotTicks = 0;

          meterTimer = setInterval(() => {
            analyser.getByteTimeDomainData(dataArr);
            let sum = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const v = (dataArr[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArr.length);
            document.getElementById("micMeter").style.width = Math.min(100, Math.round(rms * 350)) + "%";
            if (speechLatencySec === null && rms > 0.025) {
              hotTicks++;
              if (hotTicks >= 2) {
                speechLatencySec = Number(((Date.now() - recStartedAt) / 1000).toFixed(1));
              }
            } else if (rms <= 0.025) {
              hotTicks = 0;
            }
            const elapsed = Math.round((Date.now() - recStartedAt) / 1000);
            const initMode = document.getElementById("initiationToggle").checked;
            const latStr = speechLatencySec !== null ? `Voice detected at ${speechLatencySec}s` : "Speak now!";
            timerLine.textContent = `GO! Recording ${elapsed}s${initMode ? "/30s target" : ""} • ${latStr}`;
          }, 80);
        }

        mediaRecorder.start(250);
        startBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");
      } catch (err) {
        timerLine.textContent = "Mic error: " + err.message;
      } finally {
        startBtn.disabled = false;
      }
    }

    function stopMicMeter() {
      if (meterTimer) { clearInterval(meterTimer); meterTimer = null; }
      if (meterCtx) { try { meterCtx.close(); } catch (e) {} meterCtx = null; }
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      document.getElementById("micMeter").style.width = "0%";
      document.getElementById("startDrillBtn").classList.remove("hidden");
      document.getElementById("stopDrillBtn").classList.add("hidden");
    }

    function stopLocalRecording() {
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
      } else {
        stopMicMeter();
      }
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || "");
          resolve(res.split(",")[1] || "");
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }

    async function analyzeRecordedWithGemini() {
      const apiKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      if (!apiKey || !recordedBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.innerHTML = "Analyzing your spoken initiation with <code>gemini-3.8-flash</code>...";

      const sc = getActiveScenarios()[curScenarioIdx] || {};
      const initMode = document.getElementById("initiationToggle").checked;
      const audioB64 = await blobToBase64(recordedBlob);
      const mimeType = (recordedBlob.type || "audio/webm").split(";")[0];

      const prompt =
        `You are an SBI PO interview & conversation initiation coach.\n` +
        `Scenario: ${sc.prompt || ""}\n` +
        `Mode: ${initMode ? "Conversation Initiation (first 5-30 seconds)" : "Full Interview Answer"}\n` +
        `Measured mic onset delay: ${speechLatencySec !== null ? speechLatencySec + "s" : "unknown"}\n` +
        `Evaluate the user's spoken audio and return JSON with keys:\n` +
        `transcript, opener_score (1-10), confidence_score (1-10), filler_words (array), ` +
        `feedback (concise actionable critique), better_opener (ideal 2-sentence opener), partner_reply (in-character response + follow-up question).`;

      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{
                role: "user",
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: mimeType, data: audioB64 } }
                ]
              }],
              generationConfig: { responseMimeType: "application/json" }
            })
          }
        );
        const raw = await resp.json();
        if (!resp.ok) throw new Error((raw.error && raw.error.message) || resp.statusText);
        const txt = raw.candidates[0].content.parts[0].text;
        const fb = JSON.parse(txt);
        box.innerHTML =
          `<div><b>Opener Score:</b> ${esc(fb.opener_score)}/10 • <b>Confidence:</b> ${esc(fb.confidence_score)}/10</div>` +
          `<div class="meta" style="margin-top:4px;"><b>Transcript:</b> "${esc(fb.transcript)}"</div>` +
          `<div style="margin-top:6px;"><b>Fillers:</b> ${esc((fb.filler_words || []).join(", ") || "None detected")}</div>` +
          `<div style="margin-top:6px;"><b>Coaching:</b> ${esc(fb.feedback)}</div>` +
          `<div style="margin-top:6px;"><b>Stronger Opener:</b> ${esc(fb.better_opener)}</div>` +
          `<div style="margin-top:6px;color:#93c5fd;"><b>Partner Reply:</b> ${esc(fb.partner_reply)}</div>`;

        if (fb.partner_reply && window.speechSynthesis) {
          const u = new SpeechSynthesisUtterance(fb.partner_reply);
          u.rate = 1.02;
          window.speechSynthesis.speak(u);
        }
      } catch (err) {
        box.innerHTML = `<span style="color:#fca5a5;">Coach error: ${esc(err.message)}</span>`;
      }
    }

    /* ===== GEMINI 3.8 LIVE WEBSOCKET ROLEPLAY (Turn-Based clientContent, Browser-Only) ===== */
    function downsampleFloat32ToInt16(floatArr, inRate, outRate) {
      if (inRate === outRate) {
        const out = new Int16Array(floatArr.length);
        for (let i = 0; i < floatArr.length; i++) {
          const s = Math.max(-1, Math.min(1, floatArr[i]));
          out[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return out;
      }
      const ratio = inRate / outRate;
      const newLen = Math.round(floatArr.length / ratio);
      const out = new Int16Array(newLen);
      for (let i = 0; i < newLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = floatArr[idx] || 0;
        const b = floatArr[Math.min(floatArr.length - 1, idx + 1)] || a;
        const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      return out;
    }

    function bytesToBase64(bytes) {
      let bin = "";
      const step = 8192;
      for (let i = 0; i < bytes.length; i += step) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
      }
      return btoa(bin);
    }

    function playPcm24kBase64(b64) {
      if (!liveAudioCtx) return;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const pcm16 = new Int16Array(bytes.buffer);
      const f32 = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) f32[i] = pcm16[i] / 32768.0;
      const buf = liveAudioCtx.createBuffer(1, f32.length, 24000);
      buf.getChannelData(0).set(f32);
      const src = liveAudioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(liveAudioCtx.destination);
      const now = liveAudioCtx.currentTime;
      if (livePlayTime < now) livePlayTime = now;
      src.start(livePlayTime);
      livePlayTime += buf.duration;
    }

    async function connectLiveRoleplay() {
      const apiKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      if (!apiKey) return;
      const model = document.getElementById("liveModelSelect").value || "gemini-3.8-live";
      const sc = getActiveScenarios()[curScenarioIdx] || {};
      const initMode = document.getElementById("initiationToggle").checked;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.innerHTML = `Connecting to <code>${esc(model)}</code>...`;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      liveAudioCtx = new AudioCtx();
      await liveAudioCtx.resume();
      liveInputRate = liveAudioCtx.sampleRate || 48000;
      livePlayTime = 0;

      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
      liveWs = new WebSocket(wsUrl);

      liveWs.onopen = () => {
        const sys =
          `You are roleplaying a realistic conversation partner / SBI PO interviewer for: "${sc.prompt || "General conversation"}". ` +
          `${initMode ? "Let the user initiate first! Reply warmly and concisely (2-3 sentences), give brief encouragement if they hesitated, and ask one natural open-ended follow-up so they practice continuing." : "Conduct a crisp SBI PO interview turn."}`;
        liveWs.send(JSON.stringify({
          setup: {
            model: "models/" + model,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: sys }] },
            outputAudioTranscription: {}
          }
        }));
      };

      liveWs.onmessage = async ev => {
        const rawText = ev.data instanceof Blob ? await ev.data.text() : ev.data;
        let msg = {};
        try { msg = JSON.parse(rawText); } catch (e) { return; }
        if (msg.setupComplete) {
          box.innerHTML = `<b>Connected to ${esc(model)}!</b> Tap <b>Record &amp; Send Turn</b> to speak first.`;
          document.getElementById("liveConnectBtn").classList.add("hidden");
          document.getElementById("liveSendTurnBtn").classList.remove("hidden");
          document.getElementById("liveDisconnectBtn").classList.remove("hidden");
          return;
        }
        const scObj = msg.serverContent;
        if (!scObj) return;
        if (scObj.outputTranscription && scObj.outputTranscription.text) {
          box.innerHTML += `<span>${esc(scObj.outputTranscription.text)}</span>`;
        }
        const parts = (scObj.modelTurn && scObj.modelTurn.parts) || [];
        parts.forEach(p => {
          if (p.inlineData && p.inlineData.data) playPcm24kBase64(p.inlineData.data);
        });
        if (scObj.turnComplete) {
          box.innerHTML += "<hr style='border-color:#283454;'>";
        }
      };

      liveWs.onerror = () => {
        box.innerHTML += `<div style="color:#fca5a5;">Live WebSocket error. Check key/model permissions.</div>`;
      };
      liveWs.onclose = () => disconnectLiveRoleplay();
    }

    async function toggleLiveSpeakTurn() {
      const btn = document.getElementById("liveSendTurnBtn");
      const box = document.getElementById("aiFeedbackBox");
      if (!liveTurnRecording) {
        try {
          recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const src = liveAudioCtx.createMediaStreamSource(recStream);
          liveProcessor = liveAudioCtx.createScriptProcessor(4096, 1, 1);
          liveTurnChunks = [];
          liveProcessor.onaudioprocess = e => {
            liveTurnChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
          };
          src.connect(liveProcessor);
          liveProcessor.connect(liveAudioCtx.destination);
          liveTurnRecording = true;
          btn.textContent = "📤 Tap to Send Spoken Turn";
        } catch (err) {
          box.innerHTML += `<div style="color:#fca5a5;">Mic error: ${esc(err.message)}</div>`;
        }
      } else {
        liveTurnRecording = false;
        btn.textContent = "🎙️ Record & Send Turn";
        if (liveProcessor) { try { liveProcessor.disconnect(); } catch (e) {} liveProcessor = null; }
        if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }

        const totalLen = liveTurnChunks.reduce((a, b) => a + b.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        liveTurnChunks.forEach(c => { merged.set(c, offset); offset += c.length; });
        const pcm16 = downsampleFloat32ToInt16(merged, liveInputRate, 16000);
        const b64 = bytesToBase64(new Uint8Array(pcm16.buffer));
        if (liveWs && liveWs.readyState === 1 && b64) {
          box.innerHTML += `<div class="meta"><i>[You spoke ${Math.round(totalLen / liveInputRate)}s]</i></div><div><b>Partner:</b> </div>`;
          liveWs.send(JSON.stringify({
            clientContent: {
              turns: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/pcm;rate=16000", data: b64 } }] }],
              turnComplete: true
            }
          }));
        }
      }
    }

    function disconnectLiveRoleplay() {
      liveTurnRecording = false;
      if (liveProcessor) { try { liveProcessor.disconnect(); } catch (e) {} liveProcessor = null; }
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      if (liveWs) { try { liveWs.close(); } catch (e) {} liveWs = null; }
      if (liveAudioCtx) { try { liveAudioCtx.close(); } catch (e) {} liveAudioCtx = null; }
      document.getElementById("liveSendTurnBtn").classList.add("hidden");
      document.getElementById("liveSendTurnBtn").textContent = "🎙️ Record & Send Turn";
      document.getElementById("liveDisconnectBtn").classList.add("hidden");
      updateCoachModeUI();
    }

    function logPracticeScore(score) {
      const sc = getActiveScenarios()[curScenarioIdx] || { title: "Drill" };
      const initMode = document.getElementById("initiationToggle").checked;
      const logs = getSpeakingLogs();
      logs.unshift({
        ts: new Date().toISOString(),
        mode: initMode ? "initiation" : "interview",
        title: sc.title,
        latency: speechLatencySec,
        duration: lastDurationSec,
        score: score
      });
      saveSpeakingLogs(logs);
      renderSpeakingStatsAndTable();
      document.getElementById("drillTimerLine").textContent = `Logged ${score}/5! Streak updated.`;
    }

    function initAudioAndInterview() {
      const initEl = document.getElementById("initiationToggle");
      const liveEl = document.getElementById("liveCoachToggle");
      initEl.checked = localStorage.getItem(LS_KEY_INIT) !== "0";
      liveEl.checked = localStorage.getItem(LS_KEY_LIVE_ON) === "1";

      initEl.addEventListener("change", () => {
        localStorage.setItem(LS_KEY_INIT, initEl.checked ? "1" : "0");
        curScenarioIdx = 0;
        renderScenario();
      });
      liveEl.addEventListener("change", updateCoachModeUI);

      document.getElementById("saveBrowserKeyBtn").onclick = () => {
        const val = document.getElementById("browserApiKey").value.trim();
        if (val) localStorage.setItem(LS_KEY_API, val);
        document.getElementById("browserApiKey").value = "";
        updateCoachModeUI();
      };
      document.getElementById("clearBrowserKeyBtn").onclick = () => {
        localStorage.removeItem(LS_KEY_API);
        disconnectLiveRoleplay();
        updateCoachModeUI();
      };
      document.getElementById("nextScenarioBtn").onclick = () => {
        curScenarioIdx++;
        renderScenario();
      };
      document.getElementById("toggleHintBtn").onclick = () => {
        document.getElementById("scenarioHintBox").classList.toggle("hidden");
      };
      document.getElementById("startDrillBtn").onclick = beginLocalRecording;
      document.getElementById("stopDrillBtn").onclick = stopLocalRecording;
      document.getElementById("aiAnalyzeBtn").onclick = analyzeRecordedWithGemini;
      document.getElementById("liveConnectBtn").onclick = connectLiveRoleplay;
      document.getElementById("liveSendTurnBtn").onclick = toggleLiveSpeakTurn;
      document.getElementById("liveDisconnectBtn").onclick = disconnectLiveRoleplay;
      document.getElementById("exportTrackBtn").onclick = () => {
        const sc = getActiveScenarios()[curScenarioIdx] || { title: "Initiation Drill" };
        const logs = getSpeakingLogs();
        const latest = logs[0] || { score: 3, latency: speechLatencySec };
        const tag = `[TRACK | Subject: Interview | Topic: ${sc.title} | Platform: Self | Error: ${latest.score <= 2 ? "Time-Trap" : "Fluency-Practice"} | Action: Practice 30s opener daily (start delay ${latest.latency ?? "-"}s, confidence ${latest.score}/5)]`;
        copyText(tag, document.getElementById("exportTrackBtn"), "Copied [TRACK]!");
      };

      renderScenario();
      renderAudioTracks();
      renderSpeakingStatsAndTable();
      updateCoachModeUI();
    }

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("semanticSearchBox").addEventListener("input", renderSemanticClusters);
    document.getElementById("docSearchBox").addEventListener("input", renderDocSearch);
    document.getElementById("mixClearBtn").onclick = () => { selected.clear(); updateMixBar(); renderList(); };
    document.getElementById("mixCopyBtn").onclick = () => {
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {
        if (selected.has(p.name)) {
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }
      });
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\n") + "\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    };

    try {
      renderQuick();
      renderTabs();
      renderList();
      renderSemanticClusters();
      renderDocSearch();
      renderJourney();
      initAudioAndInterview();
    } catch (err) {
      document.getElementById("subInfo").textContent = "Render error: " + err.message;
    }
  </script>
</body>
</html>
"""


def build_one_tap_html(data_payload: dict) -> str:
    safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/")
    return HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)


def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    shutil.rmtree(SEMANTIC_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})
    audio_manifest = load_json_safe(
        AUDIO_MANIFEST_PATH,
        load_json_safe(AUDIO_MANIFEST_TRACKER, {"last_generated_date": "", "tracks": []}),
    )

    git_recent_dates = get_git_recent_dates(RECENT_DAYS)
    hot_core_items = []
    recent_docs = []
    distilled_by_source: dict[str, dict] = {}
    cold_groups: dict[str, list[dict]] = {}
    auto_packs: dict[str, list[dict]] = {}
    pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str):
        if pname not in pack_meta:
            pack_meta[pname] = {
                "subject_slug": subj_slug,
                "subject_label": subj_label,
                "title": title,
                "sort_key": sort_key,
                "files": [],
            }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str):
        register_pack_meta(pname, subj_slug, subj_label, title, sort_key)
        if source_title and source_title not in pack_meta[pname]["files"]:
            pack_meta[pname]["files"].append(source_title)
        auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [
        p for d in (Path("kb"),) if d.exists()
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    ]
    multi_root_kb_books = len(root_kb_books) > 1

    distilled_to_source = {
        rec.get("distilled_path"): rel_p
        for rel_p, rec in journal.get("chats", {}).items()
        if rec.get("distilled_path")
    }

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            parts = path.parts

            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*(.+?)\s*-->", raw_text)
                m_src_line = re.search(r"-\s*\*\*Source:\*\*\s*`([^`]+)`", raw_text)
                rel_dist = path.as_posix()
                src_rel = (
                    m_src.group(1).strip() if m_src
                    else (m_src_line.group(1).strip() if m_src_line
                          else distilled_to_source.get(rel_dist, f"chats/{path.relative_to(root_dir).as_posix()}"))
                )
                clean_body = re.sub(
                    rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                    "\n",
                    body,
                )
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", clean_body, flags=re.MULTILINE).strip()
                info = extract_doc_info(path, clean_body)
                distilled_by_source[src_rel] = {
                    "path": path,
                    "body": clean_body,
                    "body_bytes": utf8_len(clean_body),
                    "title": info["title"],
                }
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "title": info["title"],
                    "updated_date": info["updated_date"],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "preview": info["preview"],
                }
                add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"])
                if len(parts) > 2:
                    sub_slug, sub_label = normalize_subject(parts[1], "miscellaneous")
                    pname = f"distilled-{sub_slug}"
                    add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"])
                continue

            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE))
            known_chapters = [] if is_chat_doc else extract_toc_chapters(body)
            top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = (
                root_dir.name == "core"
                or (root_dir.name == "kb" and len(parts) > 2 and parts[1] == "core")
                or meta.get("tier") == "hot"
            )

            body_bytes = utf8_len(body)
            if top_info["updated_date"] is not None:
                is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS
                sort_d = top_info["updated_date"]
            elif path in git_recent_dates:
                is_recent = True
                sort_d = git_recent_dates[path]
            else:
                is_recent = False
                sort_d = date.min

            if is_recent:
                recent_docs.append({
                    "path": path,
                    "title": top_info["title"],
                    "body": body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": top_info["prompts"],
                    "sections": top_info["sections"],
                })

            if is_hot:
                for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1):
                    hot_core_items.append(
                        {
                            "path": path,
                            "body": part_body,
                            "part_label": f"[Part {idx}]" if idx > 1 else "",
                            "title": top_info["title"],
                            "updated_date": top_info["updated_date"],
                            "prompts": top_info["prompts"],
                            "sections": top_info["sections"],
                            "preview": top_info["preview"],
                        }
                    )
                continue

            if root_dir.name == "chats":
                if len(parts) > 2:
                    group_key = sanitize_slug(parts[1])
                elif top_info["updated_date"] is not None:
                    group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"
                else:
                    group_key = "chats-general"
            else:
                raw_sub = parts[1] if len(parts) > 2 else "general"
                group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "general-awareness")
                    book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-"
                else:
                    subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness")
                    book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug)
                ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_label = f"[Part {idx}/{total_parts} — {ch['title']}]"
                    part_info = extract_doc_info(
                        path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters
                    )
                    item = {
                        "path": path,
                        "body": ch["text"],
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500)
                total_parts = len(body_parts)
                for idx, part_body in enumerate(body_parts, start=1):
                    part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else ""
                    part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"])
                    item = {
                        "path": path,
                        "body": part_body,
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if sub_pack:
                        add_pack_item(
                            sub_pack, subj_slug, subj_label,
                            sub_title, sub_sort,
                            item, top_info["title"],
                        )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs)
    if hot_core_items:
        all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {}
    if PACKS_CONFIG.exists():
        cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8"))
        for custom_name, patterns in cfg.items():
            matched_items = []
            for src_name, src_items in sorted(all_pack_sources.items()):
                if any(fnmatch(src_name, pat) for pat in patterns):
                    matched_items.extend(src_items)
            if matched_items:
                cname = f"custom-{sanitize_slug(custom_name)}"
                custom_packs[cname] = matched_items
                register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}")
                pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs, **custom_packs}
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(combined_packs, pack_meta, graph)

    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    search_items = build_search_index(graph, doc_to_pack_urls, journal)

    ordered_pack_names = sorted(pack_urls.keys(), key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [
        "# 1-Turn Dynamic Packs (Grouped by Subject)",
        "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.",
        "",
    ]
    by_subject_lines: dict[str, list[str]] = {}
    current_subject = None

    for pname in ordered_pack_names:
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        meta_p = pack_meta[pname]
        s_slug = meta_p["subject_slug"]
        s_label = meta_p["subject_label"]

        if s_label != current_subject:
            pack_lines.append("# ========================================")
            pack_lines.append(f"# SUBJECT: {s_label}")
            pack_lines.append("# ========================================")
            pack_lines.append("")
            current_subject = s_label

        if idx_urls:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)",
                *idx_urls,
                "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.",
                "",
            ]
        else:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)",
                *urls,
                "Read every URL above via URL context and answer my question with exact FILE citations.",
                "",
            ]

        pack_lines.extend(block)
        by_subject_lines.setdefault(
            s_slug,
            [f"# 1-Turn Packs — Subject: {s_label}", ""],
        ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")
    for s_slug, s_lines in by_subject_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS}
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        if m["subject_slug"] not in seen_subj:
            seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = []
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "")
        html_packs.append(
            {
                "name": pname,
                "title": m["title"],
                "subject_slug": m["subject_slug"],
                "subject_label": m["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related_urls": pack_related_urls.get(pname, []),
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
        "semantic_clusters": semantic_clusters,
        "search_items": search_items[:500],
        "journey": build_journey_payload(journal),
        "audio_manifest": audio_manifest,
        "interview_scenarios": build_interview_scenarios(journal),
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"{len(semantic_clusters)} semantic cluster(s), and {len(audio_manifest.get('tracks', []))} audio track(s)."
    )


if __name__ == "__main__":
    main()
