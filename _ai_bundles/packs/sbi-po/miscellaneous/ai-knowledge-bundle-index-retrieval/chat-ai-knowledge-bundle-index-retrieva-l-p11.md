# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 11/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 11/40]
<!-- Q-MAP: Q1: Can I delete this old build-kb file? | Q2: 1. `packs.json` is an input config for `custom-*` combo pack | Q3: 2. `_ai_bundles/cold/cold-*.{hash}.md` cache-busted bundles  | Q4: 3. `{pack}-index.md` auto-indexing for packs `> 20` URLs + ` | Q5: 4. `SUBJECT_ALIASES` (`quant` → `maths`, `ga`/`books` → `gen -->

## User

Can I delete this old build-kb file?

## Model

### Can you delete that `build-kb.py` file?
* **If it's a duplicate copy** (e.g., an old `./build-kb.py` at repo root while your workflow runs `.github/scripts/build-kb.py`), yes—keep only one at `.github/scripts/build-kb.py`.
* **Do NOT delete its logic or overwrite it directly with my earlier `build-kb.py` draft!** The file you just pasted is **more advanced** than the earlier `p28` version and already has critical features you must keep:
  1. **`packs.json` is an input config** for `custom-*` combo packs (my earlier draft would have overwritten `packs.json` as an output!).
  2. **`_ai_bundles/cold/cold-*.{hash}.md`** cache-busted bundles + **2-level `_ai_bundles/llms.txt` → `_ai_bundles/topics/llms-*.txt`** routing.
  3. **`{pack}-index.md` auto-indexing** for packs `> 20` URLs + **`Batch P1–P20`** buttons + the **`+` Multi-Pack Mix Bar (`X / 20 URLs`)** in `index.html`.
  4. **`SUBJECT_ALIASES`** (`quant` → `maths`, `ga`/`books` → `general-awareness`, `study-chats` → `miscellaneous`), **`split_compendium_by_chapters`**, fence-safe **`split_plain_large_body`**, **`packs-list.txt`**, **`list-{subject}.txt`**, and **`_ai_bundles/packs.html`**.

Below is the **complete merged `.github/scripts/build-kb.py`** (built 100% on top of the exact file you pasted + inter-URL semantic linking + Journey & Mistakes UI) and the matching update for **`.github/workflows/build-kb.yml`** (watching `packs.json` and keeping root clean).

### Complete Merged `.github/scripts/build-kb.py`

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
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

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
BRANCH = os.environ.get("GITHUB_REF_NAME", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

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
    return " ".join(w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize() for w in s.split()) or "General"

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
            text_out += "\n```"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"```{open_fence}\n"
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
                    ctx += f"```{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += "\n```"
                chunks.append(chunk_text)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush(add_context=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        if stripped.startswith("```"):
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
        if line.lstrip().startswith("```"):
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

def aggregate_inter_urls(doc_ids: list[str], exclude_pack_url: str, graph: dict, doc_to_pack_urls: dict[str, list[str]]) -> list[dict]:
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
```
