import json
import os
import re
import shutil
import subprocess
import urllib.parse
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
MAX_PART_BYTES = int(os.environ.get("KB_MAX_PART_BYTES", "30000"))          # Safe below ~32 KB Playground/chat browse cutoff
MAX_INDEX_BYTES = int(os.environ.get("KB_MAX_INDEX_BYTES", "28000"))        # Keeps Topic/llms indexes untruncated
MAX_SEMANTIC_PACK_BYTES = int(os.environ.get("KB_MAX_SEMANTIC_BYTES", "29000"))
MAX_URLS_PER_PROMPT = 20                                                    # Gemini URL Context cap
MAX_RECENT_FILE_BYTES = 20_000
MAX_RECENT_TOTAL_BYTES = 29_000
MAX_RECENT_DIGEST_BYTES = 22_000
RECENT_DAYS = 14

EXCLUDED_HOT_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("KB_EXCLUDE_HOT_SUBJECTS", "miscellaneous").split(",")
    if s.strip()
}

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


def get_git_created_timestamps() -> dict[Path, float]:
    """First-added commit timestamp per path for stable oldest-first chronological packing."""
    created: dict[Path, float] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", "--diff-filter=A", "--reverse", "--name-only", "--format=__TS__:%ct"],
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
                except ValueError:
                    pass
            else:
                p = Path(line)
                if p not in created and cur_ts > 0:
                    created[p] = cur_ts
    except Exception:
        pass
    return created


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


def compact_outside_fences(text: str) -> str:
    """Zero-loss whitespace & divider compaction outside fenced code blocks."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    out: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    blank_streak = 0

    for ln in lines:
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                blank_streak = 0
                out.append(ln)
                continue
            s = ln.strip()
            if s in {"---", "***", "___"}:
                continue
            if not s:
                blank_streak += 1
                if blank_streak <= 1:
                    out.append("")
            else:
                blank_streak = 0
                out.append(ln.rstrip())
        else:
            out.append(ln)
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
    return "\n".join(out).strip()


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
    """Fence-aware ~350 KB splitter that prefers clean ## User / heading boundaries."""
    if utf8_len(body) <= max_bytes and not context_prefix:
        return [body]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64)
    lines = body.splitlines(keepends=True)
    n = len(lines)
    if n == 0:
        return [body]

    # Precompute fence state entering each line (CommonMark fence-aware)
    in_fence_at: list[bool] = []
    fence_hdr_at: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    active_hdr = ""

    for ln in lines:
        in_fence_at.append(in_fence)
        fence_hdr_at.append(active_hdr if in_fence else "")
        s = ln.rstrip("\r\n")
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                active_hdr = s
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s):
                in_fence = False
                fence_char = ""
                fence_len = 0
                active_hdr = ""

    chunks: list[str] = []
    start = 0
    soft_floor = int(budget * 0.55)

    while start < n:
        prefix = ""
        if chunks and context_prefix:
            prefix += context_prefix + "\n\n"
        if in_fence_at[start]:
            hdr = fence_hdr_at[start] or FENCE
            prefix += hdr + "\n"

        cur_bytes = utf8_len(prefix)
        if cur_bytes + utf8_len(lines[start]) > budget:
            # Single gigantic line fallback
            raw_ln = lines[start]
            for piece in split_utf8_safe(raw_ln, max(2_000, budget - utf8_len(prefix) - 32)):
                part = (prefix + piece).strip()
                if in_fence_at[start]:
                    part += f"\n{FENCE}"
                if part:
                    chunks.append(part)
            start += 1
            continue

        best_turn = -1
        best_head = -1
        best_blank = -1
        best_line = -1
        end = start

        while end < n:
            ln = lines[end]
            lb = utf8_len(ln)
            if end > start and cur_bytes + lb > budget:
                break
            if end > start and cur_bytes >= soft_floor and not in_fence_at[end]:
                if re.match(r"^##\s+User\b", ln):
                    best_turn = end
                elif re.match(r"^#{1,2}\s+\S", ln):
                    best_head = end
                elif ln.strip() == "":
                    best_blank = end + 1
                best_line = end
            cur_bytes += lb
            end += 1

        if end >= n:
            chunk = (prefix + "".join(lines[start:n])).strip()
            if chunk:
                chunks.append(chunk)
            break

        split_idx = next((c for c in (best_turn, best_head, best_blank, best_line, end) if c > start), end)
        chunk = (prefix + "".join(lines[start:split_idx])).rstrip()
        if split_idx < n and in_fence_at[split_idx]:
            tok = (fence_hdr_at[split_idx].lstrip()[:3]) if fence_hdr_at[split_idx] else FENCE
            chunk += f"\n{tok}"
        if chunk.strip():
            chunks.append(chunk.strip())
        start = split_idx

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
    """Fence-aware metadata extractor so code blocks never leak fake ## User or ### headings."""
    lines = text.splitlines()
    in_fence = False
    fence_char = ""
    fence_len = 0

    title = fallback_title or path.stem
    found_h1 = False
    updated_date = None
    is_chat = False
    prompts: list[str] = []
    sections: list[str] = []
    seen_sec: set[str] = set()
    skip_h3 = {"conclusion", "summary", "summary checklist before applying:"}

    i = 0
    while i < len(lines):
        ln = lines[i]
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
                i += 1
                continue

            if not found_h1:
                m_h1 = re.match(r"^#\s+(.+)$", ln)
                if m_h1:
                    title = m_h1.group(1).strip()
                    found_h1 = True

            if updated_date is None and "**Updated:**" in ln:
                m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", ln)
                if m_upd:
                    try:
                        updated_date = datetime.strptime(m_upd.group(1), "%Y-%m-%d").date()
                    except ValueError:
                        updated_date = None

            if re.match(r"^##\s+(User|Model)\s*$", ln):
                is_chat = True
                if re.match(r"^##\s+User\s*$", ln) and len(prompts) < 5:
                    j = i + 1
                    p_buf: list[str] = []
                    while j < len(lines) and not re.match(r"^(---|##\s+(Model|User|Other)\b)", lines[j].strip()):
                        s = lines[j].strip()
                        if s and not s.startswith("[Attachment:"):
                            p_buf.append(s)
                            if len(" ".join(p_buf)) >= 120:
                                break
                        j += 1
                    compact = " ".join(" ".join(p_buf).split())
                    if compact:
                        prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))
            elif re.match(r"^###\s+(.+)$", ln):
                h3 = ln.lstrip("#").strip()
                if h3 and h3.lower() not in skip_h3 and h3 not in seen_sec and len(sections) < 8:
                    seen_sec.add(h3)
                    sections.append(h3[:90])
            elif not is_chat and len(sections) < 12:
                for ch in find_chapter_markers(ln, known_chapters):
                    if ch not in seen_sec:
                        seen_sec.add(ch)
                        sections.append(ch)
                        if len(sections) >= 12:
                            break
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
        i += 1

    return {
        "title": title,
        "updated_date": updated_date,
        "prompts": prompts[:4],
        "sections": sections[:12],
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


def sort_items_oldest_first(items: list[dict]) -> list[dict]:
    return sorted(
        items,
        key=lambda x: (float(x.get("created_ts", 0.0)), x["path"].as_posix(), int(x.get("part_idx", 0))),
    )


def write_cold_chunks(
    group_name: str, items: list[dict], graph: dict, doc_to_pack_urls: dict[str, list[str]]
) -> tuple[list[dict], dict[str, list[str]]]:
    ordered_items = sort_items_oldest_first(items)
    group_dir = COLD_DIR / group_name
    group_dir.mkdir(parents=True, exist_ok=True)

    chunks, current_blocks, current_meta, current_size = [], [], [], 0
    for item in ordered_items:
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

        content = f"# Cold Knowledge Bundle: {group_name}{suffix} (Oldest-First)\n" + "\n".join(link_lines) + "".join(blocks)
        # Stable filename (no rotating hash -> prevents git rename/rename conflicts & repo bloat)
        filename = f"cold-{group_name}{suffix}.md"
        (group_dir / filename).write_text(content, encoding="utf-8")
        url = f"{RAW_BASE}/_ai_bundles/cold/{group_name}/{filename}"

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
            f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s), 350 KB/URL, Oldest-First)",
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
        "# Knowledge Base Master Directory (2-Level + Semantic Index · 350 KB/URL Oldest-First)",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Study Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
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


def write_pack_topic_index(
    pack_name: str, subj_slug: str, pack_title: str, part_entries: list[dict]
) -> list[str]:
    entry_blocks = []
    total = len(part_entries)
    for idx, ent in enumerate(part_entries, start=1):
        el = [
            f"- URL: {ent['url']}",
            f"  Part: {idx}/{total} ({ent['kb_size']:.1f} KB)",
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

    subj_dir = PACKS_DIR / subj_slug
    subj_dir.mkdir(parents=True, exist_ok=True)

    index_urls = []
    for idx, blks in enumerate(chunks, start=1):
        suffix = f"-p{idx}" if len(chunks) > 1 else ""
        fname = f"{pack_name}-index{suffix}.md"
        header = [
            f"# Topic Index: {pack_title} ({total} Parts · 350 KB/URL · Oldest-First)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 8 most relevant Part URLs below for the user's question.",
            "",
        ]
        (subj_dir / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{subj_slug}/{fname}")
    return index_urls


def write_static_packs(
    pack_items: dict[str, list[dict]], pack_meta: dict[str, dict], graph: dict
) -> tuple[dict[str, list[str]], dict[str, list[str]], dict[str, list[str]], dict[str, list[dict]]]:
    pack_urls: dict[str, list[str]] = {}
    pack_index_urls: dict[str, list[str]] = {}
    doc_to_pack_urls: dict[str, list[str]] = {}
    pack_related_urls: dict[str, list[dict]] = {}

    planned_chunks: dict[str, list[tuple[list[str], list[dict], str, str, str]]] = {}
    for pack_name, items in sorted(pack_items.items()):
        subj_slug = pack_meta[pack_name]["subject_slug"]
        ordered_items = sort_items_oldest_first(items)

        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in ordered_items:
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
            url = f"{RAW_BASE}/_ai_bundles/packs/{subj_slug}/{filename}"
            urls.append(url)
            pack_entries.append((blocks, metas, subj_slug, filename, url))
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
        subj_slug = pack_meta[pack_name]["subject_slug"]
        subj_dir = PACKS_DIR / subj_slug
        subj_dir.mkdir(parents=True, exist_ok=True)

        for idx, (blocks, metas, s_slug, filename, url) in enumerate(pack_entries, start=1):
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

            content = (
                f"# Subject Pack: {pack_name} (Part {idx}/{total} · Oldest-First)\n"
                + "\n".join(link_lines)
                + "".join(blocks)
            )
            (subj_dir / filename).write_text(content, encoding="utf-8")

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
                    "kb_size": utf8_len(content) / 1024.0,
                    "titles": titles,
                    "prompts": list(dict.fromkeys(prompts))[:6],
                    "sections": list(dict.fromkeys(sections))[:8],
                    "preview": previews[0] if previews else "",
                }
            )

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT:
            pack_title = pack_meta.get(pack_name, {}).get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, subj_slug, pack_title, part_entries)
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
        return f"# Tier 1: Recent Study Changes\nNo study files updated in the last {RECENT_DAYS} days.\n"

    recent_docs.sort(key=lambda x: (x["sort_d"], -x["body_bytes"]), reverse=True)

    header = (
        f"# Tier 1: Recent Study Summaries + Activity Digest (Last {RECENT_DAYS} Days · Excludes Miscellaneous)\n"
        f"Covers {len(recent_docs)} recently updated study file(s) with distilled takeaways and direct Pack/Cold links.\n\n"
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
        if dist and dist["body_bytes"] <= 15_000:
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
  <title>AI KB — Packs (350 KB · Oldest-First), Semantic, Audio & SBI PO Interview</title>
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
    <h1>AI KB — Packs, Semantic, Audio &amp; SBI PO Interview</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Semantic Search</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey &amp; Mistakes</button>
      <button class="mode-btn" data-mode="audio">🎙️ Audio &amp; Interview</button>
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
      <div class="section-title">Recent Mistakes &amp; Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>

    <section id="view-audio" class="hidden">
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

      <div class="stats-grid" id="speakingStats"></div>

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

        <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
          <div class="meta">Log Confidence (updates streak &amp; avg start delay):</div>
          <div class="parts" style="margin-top:6px;">
            <button class="part-btn" onclick="logPracticeScore(1)">1 (Froze)</button>
            <button class="part-btn" onclick="logPracticeScore(2)">2 (Hesitated)</button>
            <button class="part-btn" onclick="logPracticeScore(3)">3 (Started OK)</button>
            <button class="part-btn" onclick="logPracticeScore(4)">4 (Smooth)</button>
            <button class="part-btn" onclick="logPracticeScore(5)">5 (Natural)</button>
            <button class="batch-btn" id="copySpeakingTrackBtn">📋 Copy [TRACK] Log</button>
          </div>
        </div>
      </div>

      <div class="section-title">Daily Gemini Audio Overviews (Zero-Quota Listening)</div>
      <div id="audioTracksRoot"></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo">0 URLs selected</div>
    <div class="btns">
      <button onclick="clearMix()">Clear</button>
      <button class="copy-btn" id="copyMixBtn" onclick="copyMix()">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById("kb-data").textContent);
    const MAX_URLS = DATA.max_urls || 20;
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;

    let activeSubject = "all";
    let activeQuery = "";
    let activeSemQuery = "";
    let activeDocQuery = "";
    let searchItems = null;
    const selectedPacks = new Set();

    const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
    const BROWSER_KEY_STORE = "ai_kb_browser_gemini_key";
    const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
    const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
    let scenarioIdx = 0;
    let mediaRec = null;
    let recChunks = [];
    let lastAudioBlob = null;
    let lastAudioMime = "audio/webm";
    let audioCtx = null;
    let meterRaf = null;
    let speechStartMs = 0;
    let firstVoiceMs = null;
    let lastStartDelaySec = null;
    let lastDurationSec = 0;
    let liveWs = null;
    let liveReplyParts = [];
    let liveMicRec = null;
    let liveMicChunks = [];

    document.getElementById("subInfo").textContent =
      `${DATA.repo} • ${DATA.packs.length} pack(s) (350 KB · Oldest-First) • ${(DATA.semantic_clusters || []).length} clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;

    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    async function copyText(txt, btn) {
      try {
        await navigator.clipboard.writeText(txt);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = txt;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      if (btn) {
        const prev = btn.textContent;
        btn.classList.add("copied");
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.classList.remove("copied"); btn.textContent = prev; }, 1400);
      }
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey", "audio"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
        if (mode === "search" && !searchItems) {
          try {
            const resp = await fetch("_ai_bundles/search-index.json");
            const payload = await resp.json();
            searchItems = payload.items || [];
          } catch { searchItems = []; }
          renderDocSearch();
        }
        if (mode === "audio") initAudioAndSpeakingUI();
      };
    });

    function renderQuick() {
      const root = document.getElementById("quickBar");
      root.innerHTML = "";
      const items = [
        { label: "⚡ Copy Core + Recent", cls: "chip ok", fn: b => copyText(DATA.quick.core_plus_recent.join("\n") + "\n\n" + PROMPT_LINE, b) },
        { label: "🧠 Copy Semantic Map", cls: "chip", fn: b => copyText(DATA.quick.llms_semantic + "\n\n" + PROMPT_LINE, b) },
        { label: "📚 Copy Master llms.txt", cls: "chip", fn: b => copyText(DATA.quick.llms + "\n\n" + PROMPT_LINE, b) },
        { label: "🎯 Copy Mentor Pack", cls: "chip", fn: b => copyText(DATA.quick.llms_mentor + "\n\n" + PROMPT_LINE, b) }
      ];
      items.forEach(it => {
        const btn = document.createElement("button");
        btn.className = it.cls;
        btn.textContent = it.label;
        btn.onclick = () => it.fn(btn);
        root.appendChild(btn);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const allBtn = document.createElement("button");
      allBtn.className = "chip" + (activeSubject === "all" ? " active" : "");
      allBtn.textContent = "All";
      allBtn.onclick = () => { activeSubject = "all"; renderTabs(); renderList(); };
      tabs.appendChild(allBtn);

      DATA.subjects.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function buildCard(pack) {
      const card = document.createElement("div");
      const overLimit = pack.urls.length > MAX_URLS;
      const hasIndex = pack.index_urls && pack.index_urls.length > 0;
      const isSel = selectedPacks.has(pack.name);
      card.className = "card" + (isSel ? " selected" : "");

      const row = document.createElement("div");
      row.className = "row";
      const left = document.createElement("div");
      const title = document.createElement("div");
      title.className = "title";
      title.textContent = pack.title;

      const meta = document.createElement("div");
      meta.className = "meta";
      const badge = `<span class="badge">${pack.subject_label}</span>`;
      const idxBadge = (overLimit && hasIndex) ? `<span class="badge idx">Index: ${pack.index_urls.length} URL</span>` : "";
      meta.innerHTML = `${badge}${idxBadge}${pack.urls.length} URL(s) • ${pack.kb.toFixed(1)} KB • ${pack.files.length} file(s)`;
      left.appendChild(title);
      left.appendChild(meta);

      const btns = document.createElement("div");
      btns.className = "btns";

      if (overLimit && hasIndex) {
        const idxBtn = document.createElement("button");
        idxBtn.className = "copy-btn idx-btn";
        idxBtn.textContent = "Copy Index";
        idxBtn.onclick = () => copyText(pack.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, idxBtn);
        btns.appendChild(idxBtn);
      } else {
        const copyBtn = document.createElement("button");
        copyBtn.className = "copy-btn";
        copyBtn.textContent = "Copy";
        copyBtn.onclick = () => copyText(pack.urls.join("\n") + "\n\n" + PROMPT_LINE, copyBtn);
        btns.appendChild(copyBtn);
      }

      if (pack.related && pack.related.length > 0) {
        const linkBtn = document.createElement("button");
        linkBtn.title = "Copy pack + top semantic cross-folder links";
        linkBtn.textContent = "+Links";
        linkBtn.onclick = () => {
          const combined = Array.from(new Set([...pack.urls.slice(0, 15), ...pack.related.map(r => r.url)])).slice(0, MAX_URLS);
          copyText(combined.join("\n") + "\n\n" + PROMPT_LINE, linkBtn);
        };
        btns.appendChild(linkBtn);
      }

      const selBtn = document.createElement("button");
      selBtn.className = "sel-btn" + (isSel ? " on" : "");
      selBtn.textContent = isSel ? "✓ Added" : "+";
      selBtn.onclick = () => {
        if (selectedPacks.has(pack.name)) selectedPacks.delete(pack.name);
        else selectedPacks.add(pack.name);
        renderList();
        updateMixBar();
      };
      btns.appendChild(selBtn);

      row.appendChild(left);
      row.appendChild(btns);
      card.appendChild(row);

      if (pack.urls.length > 1 || (pack.related && pack.related.length)) {
        const det = document.createElement("details");
        if (overLimit) det.open = true;
        const sum = document.createElement("summary");
        sum.textContent = overLimit
          ? `Parts (${pack.urls.length} URLs — use Copy Index or copy 20-URL batch)`
          : `Parts (${pack.urls.length} URLs) & Semantic Links`;
        det.appendChild(sum);

        if (overLimit) {
          const batchWrap = document.createElement("div");
          batchWrap.className = "parts";
          for (let start = 0; start < pack.urls.length; start += MAX_URLS) {
            const slice = pack.urls.slice(start, start + MAX_URLS);
            const b = document.createElement("button");
            b.className = "batch-btn";
            b.textContent = `Batch P${start + 1}–P${start + slice.length}`;
            b.onclick = () => copyText(slice.join("\n") + "\n\n" + PROMPT_LINE, b);
            batchWrap.appendChild(b);
          }
          det.appendChild(batchWrap);
        }

        if (pack.urls.length > 1) {
          const partsDiv = document.createElement("div");
          partsDiv.className = "parts";
          pack.urls.forEach((u, i) => {
            const pb = document.createElement("button");
            pb.className = "part-btn";
            pb.textContent = `P${i + 1}`;
            pb.onclick = () => copyText(u + "\n\n" + PROMPT_LINE, pb);
            partsDiv.appendChild(pb);
          });
          det.appendChild(partsDiv);
        }

        if (pack.related && pack.related.length) {
          const ul = document.createElement("ul");
          ul.className = "rel-list";
          pack.related.forEach(r => {
            const li = document.createElement("li");
            li.innerHTML = `🔗 [${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim ${r.score.toFixed(2)})`;
            ul.appendChild(li);
          });
          det.appendChild(ul);
        }
        card.appendChild(det);
      }
      return card;
    }

    function renderList() {
      const root = document.getElementById("listRoot");
      root.innerHTML = "";
      const q = activeQuery.trim().toLowerCase();
      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject !== activeSubject) return false;
        if (!q) return true;
        return p.title.toLowerCase().includes(q) || p.subject_label.toLowerCase().includes(q) ||
          p.files.some(f => f.toLowerCase().includes(q));
      });
      if (!filtered.length) {
        root.innerHTML = `<div class="card"><div class="meta">No matching packs found.</div></div>`;
        return;
      }
      const sections = [
        ["distilled", "Distilled Knowledge"],
        ["subject", "Subject Packs (350 KB · Oldest-First)"],
        ["subtopic", "Topic, Chapter & Mega-Chat Packs"],
        ["custom", "Custom Combos (packs.json)"]
      ];
      sections.forEach(([kind, heading]) => {
        const items = filtered.filter(p => p.kind === kind);
        if (!items.length) return;
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${heading} (${items.length})`;
        root.appendChild(h);
        items.forEach(p => root.appendChild(buildCard(p)));
      });
    }

    function renderSemantic() {
      const root = document.getElementById("semanticRoot");
      root.innerHTML = "";
      const q = activeSemQuery.trim().toLowerCase();
      const clusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return c.label.toLowerCase().includes(q) ||
          c.subjects.join(" ").toLowerCase().includes(q) ||
          c.concepts.join(" ").toLowerCase().includes(q);
      });
      if (!clusters.length) {
        root.innerHTML = `<div class="card"><div class="meta">No semantic clusters match yet.</div></div>`;
        return;
      }
      clusters.forEach(c => {
        const card = document.createElement("div");
        card.className = "card";
        card.innerHTML = `
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta"><span class="badge">${c.size} docs</span> Folders: ${esc(c.subjects.join(", "))}<br>Concepts: ${esc(c.concepts.slice(0, 6).join(", "))}</div>
            </div>
            <div class="btns">
              <button class="copy-btn">Copy Cluster</button>
              <button class="idx-btn copy-btn">Copy Cluster+Sources</button>
            </div>
          </div>`;
        const btns = card.querySelectorAll("button");
        btns[0].onclick = () => copyText(c.url + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const all = [c.url, ...(c.source_pack_urls || [])].slice(0, MAX_URLS);
          copyText(all.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        root.appendChild(card);
      });
    }

    function renderDocSearch() {
      const root = document.getElementById("docSearchRoot");
      root.innerHTML = "";
      if (!searchItems) return;
      const q = activeDocQuery.trim().toLowerCase();
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const scored = [];
      searchItems.forEach(it => {
        const hay = `${it.title} ${it.subject} ${(it.concepts || []).join(" ")} ${it.summary}`.toLowerCase();
        if (!tokens.length) scored.push({ sc: 1, it });
        else {
          let hits = 0;
          tokens.forEach(t => { if (hay.includes(t)) hits++; });
          if (hits > 0) scored.push({ sc: hits, it });
        }
      });
      scored.sort((a, b) => b.sc - a.sc || (b.it.date || "").localeCompare(a.it.date || ""));
      if (!scored.length) {
        root.innerHTML = `<div class="card"><div class="meta">No documents matched.</div></div>`;
        return;
      }
      scored.slice(0, 30).forEach(({ it }) => {
        const card = document.createElement("div");
        card.className = "card";
        const target = it.distilled_url || it.pack_url || it.raw_url;
        card.innerHTML = `
          <div class="row">
            <div>
              <div class="title">${esc(it.title)}</div>
              <div class="meta"><span class="badge">${esc(it.subject)}</span>${esc(it.date)} • ${esc((it.concepts || []).slice(0, 5).join(", "))}</div>
              <div class="meta">${esc((it.summary || "").slice(0, 200))}</div>
            </div>
            <div class="btns">
              <button class="copy-btn">Copy</button>
              <button class="idx-btn copy-btn">+Related</button>
            </div>
          </div>`;
        const btns = card.querySelectorAll("button");
        btns[0].onclick = () => copyText(target + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const urls = Array.from(new Set([target, ...(it.related || []).map(r => r.url)])).slice(0, MAX_URLS);
          copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        root.appendChild(card);
      });
    }

    function renderJourney() {
      const j = DATA.journey;
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (~Aug 2027)</div><div class="stat-num">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (~Sep 2027)</div><div class="stat-num">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>`;

      const wt = document.getElementById("weakTopicsBox");
      wt.innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join(" ")
        : `<div class="meta">No [TRACK | ...] or mock errors logged yet.</div>`;

      const mt = document.getElementById("mistakesTable");
      mt.innerHTML = "<tr><th>Date</th><th>Subject / Topic</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.length ? j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> · ${esc(m.topic)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") : "<tr><td colspan='4' class='meta'>Pending first tracked mistake.</td></tr>");

      const mkt = document.getElementById("mocksTable");
      mkt.innerHTML = "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>%ile</th><th>Weakest</th></tr>" +
        (j.mocks.length ? j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") : "<tr><td colspan='6' class='meta'>No mock scorecards logged yet.</td></tr>");
    }

    function getSpeakLogs() {
      try { return JSON.parse(localStorage.getItem(SPEAK_LOGS_KEY) || "[]"); } catch { return []; }
    }

    function saveSpeakLogs(logs) {
      localStorage.setItem(SPEAK_LOGS_KEY, JSON.stringify(logs.slice(0, 200)));
    }

    function renderSpeakingStats() {
      const logs = getSpeakLogs();
      const delays = logs.map(l => l.delay).filter(d => typeof d === "number");
      const avgDelay = delays.length ? (delays.reduce((a, b) => a + b, 0) / delays.length).toFixed(1) + "s" : "-";
      const avgScore = logs.length ? (logs.reduce((a, b) => a + (b.score || 0), 0) / logs.length).toFixed(1) + "/5" : "-";
      const days = new Set(logs.map(l => l.date));
      document.getElementById("speakingStats").innerHTML = `
        <div class="card"><div class="meta">Drills Logged</div><div class="stat-num">${logs.length}</div></div>
        <div class="card"><div class="meta">Active Days</div><div class="stat-num">${days.size}</div></div>
        <div class="card"><div class="meta">Avg Start Delay</div><div class="stat-num">${avgDelay}</div></div>
        <div class="card"><div class="meta">Avg Confidence</div><div class="stat-num">${avgScore}</div></div>`;
    }

    function renderScenario() {
      const list = DATA.interview_scenarios || [];
      if (!list.length) return;
      const sc = list[scenarioIdx % list.length];
      const initMode = document.getElementById("initiationToggle").checked;
      document.getElementById("scenarioTitle").textContent = sc.title;
      document.getElementById("scenarioCat").textContent = sc.category + (initMode ? " • Focus: First 5s Initiation" : " • Full Answer");
      document.getElementById("scenarioPrompt").textContent = sc.prompt;
      document.getElementById("scenarioHintBox").innerHTML =
        `<b>Framework:</b> ${esc(sc.framework)}<br><br><b>Model 2-Sentence Opener:</b> ${esc(sc.sample_opener)}`;
    }

    function refreshLiveCoachVisibility() {
      const enabled = document.getElementById("liveCoachToggle").checked;
      localStorage.setItem(LIVE_TOGGLE_STORE, enabled ? "1" : "0");
      document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);
      const hasKey = !!(localStorage.getItem(BROWSER_KEY_STORE) || "").trim();
      document.getElementById("aiAnalyzeBtn").classList.toggle("hidden", !(enabled && hasKey && lastAudioBlob));
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(enabled && hasKey));
      document.getElementById("keyStatusMsg").textContent = hasKey
        ? "Key saved locally in this browser (never pushed to GitHub)."
        : "Paste your Gemini API key above to enable Browser-Only Live AI Coach.";
    }

    function renderAudioTracks() {
      const root = document.getElementById("audioTracksRoot");
      const tracks = (DATA.audio && DATA.audio.tracks) || [];
      if (!tracks.length) {
        root.innerHTML = `<div class="card"><div class="meta">No Gemini Audio Overviews generated yet. Run the GitHub workflow to build today's MP3 briefings.</div></div>`;
        return;
      }
      root.innerHTML = "";
      tracks.forEach(tr => {
        const card = document.createElement("div");
        card.className = "card";
        const src = tr.pages_path || tr.rel_path || tr.raw_url;
        const txLines = (tr.transcript || []).map(l => `<div>${esc(l)}</div>`).join("");
        card.innerHTML = `
          <div class="title">${esc(tr.title || tr.label)}</div>
          <div class="meta"><span class="badge">${esc(tr.date)}</span>${esc(tr.label)} • ${esc(tr.tts_model || "gemini-tts")} • ${esc(tr.size_kb)} KB</div>
          <audio controls preload="none" src="${esc(src)}"></audio>
          ${txLines ? `<details><summary>Show Dialogue Transcript (${(tr.transcript || []).length} turns)</summary><div class="meta" style="margin-top:6px;">${txLines}</div></details>` : ""}`;
        root.appendChild(card);
      });
    }

    let audioUIInited = false;
    function initAudioAndSpeakingUI() {
      if (audioUIInited) return;
      audioUIInited = true;

      const initToggle = document.getElementById("initiationToggle");
      initToggle.checked = localStorage.getItem(INIT_TOGGLE_STORE) !== "0";
      initToggle.onchange = () => {
        localStorage.setItem(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0");
        renderScenario();
      };

      const liveToggle = document.getElementById("liveCoachToggle");
      liveToggle.checked = localStorage.getItem(LIVE_TOGGLE_STORE) === "1";
      liveToggle.onchange = refreshLiveCoachVisibility;

      const savedKey = localStorage.getItem(BROWSER_KEY_STORE) || "";
      if (savedKey) document.getElementById("browserApiKey").value = savedKey;

      document.getElementById("saveBrowserKeyBtn").onclick = () => {
        const k = document.getElementById("browserApiKey").value.trim();
        if (k) localStorage.setItem(BROWSER_KEY_STORE, k);
        refreshLiveCoachVisibility();
      };
      document.getElementById("clearBrowserKeyBtn").onclick = () => {
        localStorage.removeItem(BROWSER_KEY_STORE);
        document.getElementById("browserApiKey").value = "";
        refreshLiveCoachVisibility();
      };

      document.getElementById("nextScenarioBtn").onclick = () => {
        scenarioIdx++;
        renderScenario();
        document.getElementById("aiFeedbackBox").classList.add("hidden");
      };
      document.getElementById("toggleHintBtn").onclick = () => {
        document.getElementById("scenarioHintBox").classList.toggle("hidden");
      };
      document.getElementById("copySpeakingTrackBtn").onclick = () => {
        const logs = getSpeakLogs();
        const latest = logs[0] || { topic: "Conversation Initiation", score: 3, delay: 2.0 };
        const txt = `[TRACK | Subject: Interview & Communication | Topic: ${latest.topic || "Initiation"} | Platform: Self-Drill | Error: Delay ${latest.delay ?? "-"}s, Score ${latest.score}/5 | Action: Practice 30s speak-first opener daily]`;
        copyText(txt, document.getElementById("copySpeakingTrackBtn"));
      };

      document.getElementById("startDrillBtn").onclick = startSpeakingDrill;
      document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
      document.getElementById("aiAnalyzeBtn").onclick = analyzeWithGemini38;
      document.getElementById("liveConnectBtn").onclick = startLiveSession;
      document.getElementById("liveSendTurnBtn").onclick = recordAndSendLiveTurn;
      document.getElementById("liveDisconnectBtn").onclick = closeLiveSession;

      renderScenario();
      renderSpeakingStats();
      renderAudioTracks();
      refreshLiveCoachVisibility();
    }

    async function startSpeakingDrill() {
      const timerLine = document.getElementById("drillTimerLine");
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      startBtn.disabled = true;

      for (const n of ["3...", "2...", "1...", "SPEAK NOW!"]) {
        timerLine.textContent = n;
        if (n !== "SPEAK NOW!") await new Promise(r => setTimeout(r, 650));
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recChunks = [];
        lastAudioMime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
        mediaRec = new MediaRecorder(stream, { mimeType: lastAudioMime });
        mediaRec.ondataavailable = e => { if (e.data.size > 0) recChunks.push(e.data); };
        mediaRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          if (meterRaf) cancelAnimationFrame(meterRaf);
          document.getElementById("micMeter").style.width = "0%";
          lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
          lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
          const pb = document.getElementById("userPlayback");
          pb.src = URL.createObjectURL(lastAudioBlob);
          pb.classList.remove("hidden");
          const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s start delay` : "no voice onset detected";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}). Listen back or log score.`;
          startBtn.disabled = false;
          startBtn.classList.remove("hidden");
          stopBtn.classList.add("hidden");
          refreshLiveCoachVisibility();
        };

        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);

        speechStartMs = Date.now();
        firstVoiceMs = null;
        lastStartDelaySec = null;
        mediaRec.start();
        startBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");

        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
          const pct = Math.min(100, Math.round((peak / 45) * 100));
          document.getElementById("micMeter").style.width = pct + "%";
          if (firstVoiceMs === null && peak > 11) {
            firstVoiceMs = Date.now();
            lastStartDelaySec = Number(((firstVoiceMs - speechStartMs) / 1000).toFixed(2));
          }
          const elapsed = ((Date.now() - speechStartMs) / 1000).toFixed(1);
          timerLine.textContent = `Recording ${elapsed}s` + (lastStartDelaySec !== null ? ` • Voice onset: ${lastStartDelaySec}s` : " • Waiting for first word...");
          meterRaf = requestAnimationFrame(tick);
        };
        tick();
      } catch (err) {
        timerLine.textContent = "Microphone error: " + err.message;
        startBtn.disabled = false;
      }
    }

    function stopSpeakingDrill() {
      if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
    }

    window.logPracticeScore = function(score) {
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Initiation Drill" };
      const logs = getSpeakLogs();
      logs.unshift({
        date: new Date().toISOString().slice(0, 10),
        topic: sc.title,
        score: score,
        delay: lastStartDelaySec,
        duration: lastDurationSec
      });
      saveSpeakLogs(logs);
      renderSpeakingStats();
      document.getElementById("drillTimerLine").textContent = `Logged confidence ${score}/5!`;
    };

    async function blobToBase64(blob) {
      const ab = await blob.arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(ab);
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }

    async function analyzeWithGemini38() {
      const key = (localStorage.getItem(BROWSER_KEY_STORE) || "").trim();
      if (!key || !lastAudioBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = "Analyzing speaking clarity & initiation with gemini-3.8-flash...";
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % list.length];
      try {
        const b64 = await blobToBase64(lastAudioBlob);
        const prompt = `Evaluate this SBI PO candidate's spoken opener for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/filler words in first 5s, (2) Structure (O-B-Q/P-R-E-P), (3) One sharper 2-sentence model opener.`;
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: lastAudioMime, data: b64 } }] }]
          })
        });
        const data = await resp.json();
        const txt = (((data.candidates || [])[0] || {}).content || {}).parts?.[0]?.text || JSON.stringify(data);
        box.textContent = txt;
      } catch (err) {
        box.textContent = "Analysis failed: " + err.message;
      }
    }

    function playPcm24k(chunksB64) {
      const rawChunks = chunksB64.map(b => Uint8Array.from(atob(b), c => c.charCodeAt(0)));
      const totalLen = rawChunks.reduce((a, b) => a + b.length, 0);
      const pcm = new Uint8Array(totalLen);
      let off = 0;
      rawChunks.forEach(c => { pcm.set(c, off); off += c.length; });
      const wav = new ArrayBuffer(44 + totalLen);
      const v = new DataView(wav);
      const wStr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      wStr(0, "RIFF"); v.setUint32(4, 36 + totalLen, true); wStr(8, "WAVE"); wStr(12, "fmt ");
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      wStr(36, "data"); v.setUint32(40, totalLen, true);
      new Uint8Array(wav, 44).set(pcm);
      const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      new Audio(url).play().catch(() => {});
    }

    function startLiveSession() {
      const key = (localStorage.getItem(BROWSER_KEY_STORE) || "").trim();
      if (!key) return;
      const model = document.getElementById("liveModelSelect").value;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = `Connecting to ${model} Live API...`;
      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`;
      liveWs = new WebSocket(wsUrl);
      liveReplyParts = [];

      liveWs.onopen = () => {
        const list = DATA.interview_scenarios || [];
        const sc = list[scenarioIdx % list.length];
        liveWs.send(JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: `You are an SBI PO Interview panelist & communication coach. Prompt the candidate briefly to speak first on: ${sc.prompt}. Give 2-sentence encouraging corrections after they speak.` }] }
          }
        }));
        box.textContent = "Live connected! Tap 'Record & Send Turn' and speak first.";
        document.getElementById("liveConnectBtn").classList.add("hidden");
        document.getElementById("liveSendTurnBtn").classList.remove("hidden");
        document.getElementById("liveDisconnectBtn").classList.remove("hidden");
      };

      liveWs.onmessage = async ev => {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
        const parts = msg.serverContent?.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.inlineData?.data) liveReplyParts.push(p.inlineData.data);
          if (p.text) box.textContent += "\n" + p.text;
        }
        if (msg.serverContent?.turnComplete && liveReplyParts.length) {
          playPcm24k(liveReplyParts);
          liveReplyParts = [];
        }
      };

      liveWs.onerror = () => { box.textContent = "Live WebSocket error (check API key or model availability)."; };
      liveWs.onclose = () => closeLiveSession();
    }

    async function recordAndSendLiveTurn() {
      const btn = document.getElementById("liveSendTurnBtn");
      if (liveMicRec && liveMicRec.state === "recording") {
        liveMicRec.stop();
        btn.textContent = "🎙️ Record & Send Turn";
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveMicChunks = [];
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      src.connect(proc);
      proc.connect(ctx.destination);
      proc.onaudioprocess = e => {
        const f32 = e.inputBuffer.getChannelData(0);
        const i16 = new Int16Array(f32.length);
        for (let i = 0; i < f32.length; i++) i16[i] = Math.max(-32768, Math.min(32767, f32[i] * 32767));
        liveMicChunks.push(new Uint8Array(i16.buffer));
      };
      liveMicRec = {
        state: "recording",
        stop: async () => {
          liveMicRec.state = "stopped";
          proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop()); ctx.close();
          const total = liveMicChunks.reduce((a, b) => a + b.length, 0);
          const merged = new Uint8Array(total);
          let off = 0; liveMicChunks.forEach(c => { merged.set(c, off); off += c.length; });
          const b64 = await blobToBase64(new Blob([merged]));
          if (liveWs && liveWs.readyState === WebSocket.OPEN) {
            liveWs.send(JSON.stringify({
              realtimeInput: { mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: b64 }] }
            }));
            liveWs.send(JSON.stringify({ clientContent: { turnComplete: true } }));
          }
        }
      };
      btn.textContent = "⏹ Send Spoken Turn";
    }

    function closeLiveSession() {
      if (liveWs) { try { liveWs.close(); } catch {} liveWs = null; }
      document.getElementById("liveSendTurnBtn").classList.add("hidden");
      document.getElementById("liveDisconnectBtn").classList.add("hidden");
      refreshLiveCoachVisibility();
    }

    function getSelectedUrls() {
      const urls = [];
      DATA.packs.forEach(p => {
        if (!selectedPacks.has(p.name)) return;
        if (p.urls.length > MAX_URLS && p.index_urls && p.index_urls.length) urls.push(...p.index_urls);
        else urls.push(...p.urls);
      });
      return Array.from(new Set(urls));
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      const urls = getSelectedUrls();
      if (!selectedPacks.size) { bar.classList.remove("show"); return; }
      bar.classList.add("show");
      info.className = "bar-info" + (urls.length > MAX_URLS ? " over" : "");
      info.textContent = urls.length > MAX_URLS
        ? `${urls.length} URLs (over ${MAX_URLS}-URL limit!)`
        : `${selectedPacks.size} pack(s) • ${urls.length} / ${MAX_URLS} URLs`;
    }

    function clearMix() { selectedPacks.clear(); renderList(); updateMixBar(); }
    function copyMix() {
      const urls = getSelectedUrls();
      if (urls.length) copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, document.getElementById("copyMixBtn"));
    }

    document.getElementById("searchBox").addEventListener("input", e => { activeQuery = e.target.value; renderList(); });
    document.getElementById("semanticSearchBox").addEventListener("input", e => { activeSemQuery = e.target.value; renderSemantic(); });
    document.getElementById("docSearchBox").addEventListener("input", e => { activeDocQuery = e.target.value; renderDocSearch(); });

    renderQuick();
    renderTabs();
    renderList();
    renderSemantic();
    renderJourney();
  </script>
</body>
</html>
"""


def build_one_tap_html(
    packs: list[dict],
    quick_urls: dict,
    subjects: list[dict],
    semantic_clusters: list[dict],
    journey: dict,
    audio_manifest: dict,
    interview_scenarios: list[dict],
) -> None:
    payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "max_urls": MAX_URLS_PER_PROMPT,
        "quick": quick_urls,
        "subjects": subjects,
        "packs": packs,
        "semantic_clusters": semantic_clusters,
        "journey": journey,
        "audio": audio_manifest,
        "interview_scenarios": interview_scenarios,
    }
    safe_json = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)
    (OUT_DIR / "packs.html").write_text(html_out, encoding="utf-8")
    Path("index.html").write_text(html_out, encoding="utf-8")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Remove legacy output folders cleanly while preserving _ai_bundles/audio/
    for d in (COLD_DIR, TOPICS_DIR, PACKS_DIR, SEMANTIC_DIR):
        shutil.rmtree(d, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"docs": {}, "clusters": [], "neighbors": {}, "duplicates": []})
    audio_manifest = load_json_safe(
        AUDIO_MANIFEST_PATH if AUDIO_MANIFEST_PATH.exists() else AUDIO_MANIFEST_TRACKER,
        {"tracks": []},
    )
    packs_cfg = load_json_safe(PACKS_CONFIG, {})
    recent_dates = get_git_recent_dates(RECENT_DAYS)
    git_created = get_git_created_timestamps()

    hot_core_items: list[dict] = []
    cold_groups: dict[str, list[dict]] = {}
    recent_docs: list[dict] = []
    distilled_by_source: dict[str, dict] = {}
    all_raw_items: list[dict] = []

    auto_packs: dict[str, list[dict]] = {}
    auto_pack_meta: dict[str, dict] = {}
    subject_seen: dict[str, str] = {slug: label for slug, label in CORE_SUBJECTS}

    def add_to_pack(
        pack_name: str, item: dict, kind: str, title: str, subj_slug: str, subj_label: str, sort_key: str
    ) -> None:
        auto_packs.setdefault(pack_name, []).append(item)
        auto_pack_meta[pack_name] = {
            "kind": kind,
            "title": title,
            "subject": subj_slug,
            "subject_slug": subj_slug,
            "subject_label": subj_label,
            "sort_key": sort_key,
        }
        subject_seen[subj_slug] = subj_label

    # 1. Distilled knowledge cards
    if Path("distilled").exists():
        for path in sorted(Path("distilled").rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or path.name.startswith("."):
                continue
            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue
            source_m = re.search(r"<!--\s*source-(?:path|segment):\s*(.+?)\s*-->", raw_text)
            src_rel = source_m.group(1).strip() if source_m else ""
            clean_body = re.sub(r"<!--\s*source-(?:path|segment):[^>]+-->\s*", "", raw_text)
            clean_body = re.sub(
                rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                "\n",
                clean_body,
            ).strip()
            info = extract_doc_info(path, clean_body, fallback_title=path.stem)
            rel_parts = path.relative_to("distilled").parts
            subj_slug, subj_label = normalize_subject(rel_parts[0], "miscellaneous") if len(rel_parts) >= 2 else ("miscellaneous", "Miscellaneous")
            cr_ts = git_created.get(Path(src_rel), git_created.get(path, path.stat().st_mtime)) if src_rel else git_created.get(path, path.stat().st_mtime)
            item = {
                "path": path,
                "body": clean_body,
                "part_label": "",
                "part_idx": 0,
                "created_ts": cr_ts,
                "title": info["title"],
                "updated_date": info["updated_date"],
                "prompts": info["prompts"],
                "sections": info["sections"],
                "preview": info["preview"],
                "body_bytes": utf8_len(clean_body),
            }
            if src_rel and " - Part " not in path.stem:
                distilled_by_source[src_rel] = item
            add_to_pack(
                "distilled-all",
                item,
                "distilled",
                "All Distilled Knowledge (All Subjects)",
                "distilled",
                "Distilled",
                "00-distilled-00",
            )
            add_to_pack(
                f"distilled-{subj_slug}",
                item,
                "distilled",
                f"Distilled — {subj_label}",
                "distilled",
                "Distilled",
                f"00-distilled-01-{subj_slug}",
            )

    # 2. Raw core/, chats/, kb/
    for folder in ("core", "chats", "kb"):
        root_dir = Path(folder)
        if not root_dir.exists():
            continue
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or path.name.startswith("."):
                continue
            if path.name.lower() == "readme.md" or path.parent.name.startswith("."):
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue

            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            if not body:
                continue

            parts = path.parts
            is_hot = meta.get("tier") == "hot" or (len(parts) >= 2 and parts[0] == "core") or (len(parts) >= 3 and parts[0] == "kb" and parts[1] == "core")
            compacted_body = compact_outside_fences(body)
            body_bytes = utf8_len(compacted_body)
            prelim_info = extract_doc_info(path, body, fallback_title=path.stem)
            allow_chapter_split = (
                not is_hot
                and parts[0] == "kb"
                and not prelim_info["is_chat"]
                and body_bytes > MAX_PART_BYTES
            )
            known_chapters = extract_toc_chapters(compacted_body) if allow_chapter_split else []
            info = extract_doc_info(path, body, fallback_title=path.stem, known_chapters=known_chapters) if known_chapters else prelim_info
            info["title"] = " ".join(re.sub(r"\[(kb|core)\]", "", info["title"], flags=re.IGNORECASE).split()) or path.stem

            sort_d = info["updated_date"] or recent_dates.get(path) or date.min
            cr_ts = git_created.get(path, path.stat().st_mtime)
            subj_for_hot = normalize_subject(parts[1], "miscellaneous")[0] if (parts[0] == "chats" and len(parts) > 2) else ("miscellaneous" if parts[0] == "chats" else "kb")
            if (
                not is_hot
                and (info["updated_date"] or path in recent_dates)
                and (sort_d == date.min or (TODAY - sort_d).days <= RECENT_DAYS)
                and subj_for_hot not in EXCLUDED_HOT_SUBJECTS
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

            if not is_hot and known_chapters:
                doc_items = []
                ch_chunks = split_compendium_by_chapters(compacted_body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_text = ch["text"]
                    ch_info = extract_doc_info(path, part_text, fallback_title=info["title"], known_chapters=known_chapters)
                    doc_items.append(
                        {
                            "path": path,
                            "body": part_text,
                            "part_label": f"[Part {idx}/{total_parts} · {ch['title']}]",
                            "part_idx": idx,
                            "created_ts": cr_ts,
                            "title": info["title"],
                            "updated_date": info["updated_date"],
                            "prompts": ch_info["prompts"],
                            "sections": ch_info["sections"] or [ch["title"]],
                            "preview": ch_info["preview"],
                            "chapter_num": ch["num"],
                            "chapter_name": ch["raw_name"],
                        }
                    )
            else:
                chunks = split_plain_large_body(compacted_body, MAX_PART_BYTES - 1500)
                total_parts = len(chunks)
                doc_items = []
                for idx, chunk in enumerate(chunks, start=1):
                    c_info = info if total_parts == 1 else extract_doc_info(path, chunk, fallback_title=info["title"])
                    doc_items.append(
                        {
                            "path": path,
                            "body": chunk,
                            "part_label": f"[Part {idx}/{total_parts}]" if total_parts > 1 else "",
                            "part_idx": idx,
                            "created_ts": cr_ts,
                            "title": info["title"],
                            "updated_date": info["updated_date"],
                            "prompts": c_info["prompts"],
                            "sections": c_info["sections"],
                            "preview": c_info["preview"],
                        }
                    )

            if is_hot:
                hot_core_items.extend(doc_items)
                continue

            all_raw_items.extend(doc_items)

            if len(parts) > 2:
                subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                group_key = f"{subj_slug}-{sanitize_slug(parts[2])}" if len(parts) > 3 else subj_slug
            else:
                subj_slug, subj_label = "miscellaneous", "Miscellaneous"
                group_key = f"{parts[0]}-{sanitize_slug(path.stem)[:28]}"
            cold_groups.setdefault(group_key, []).extend(doc_items)

            rank = subject_rank_prefix(subj_slug)
            if len(parts) > 2:
                for it in doc_items:
                    add_to_pack(
                        subj_slug,
                        it,
                        "subject",
                        f"{subj_label} (All · Oldest-First)",
                        subj_slug,
                        subj_label,
                        f"{rank}-{subj_slug}-00",
                    )
                if len(parts) > 3 and not known_chapters:
                    topic_raw = " / ".join(parts[2:-1])
                    topic_slug = sanitize_slug("-".join(parts[2:-1]))
                    sub_pack = f"{subj_slug}-{topic_slug}"
                    for it in doc_items:
                        add_to_pack(
                            sub_pack,
                            it,
                            "subtopic",
                            f"{subj_label} -> {prettify_label(topic_raw)}",
                            subj_slug,
                            subj_label,
                            f"{rank}-{subj_slug}-01-{topic_slug}",
                        )
                elif not known_chapters and body_bytes > MAX_PART_BYTES:
                    sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                    for it in doc_items:
                        add_to_pack(
                            sub_pack,
                            it,
                            "subtopic",
                            f"{subj_label} -> {info['title']}",
                            subj_slug,
                            subj_label,
                            f"{rank}-{subj_slug}-01-{sub_pack}",
                        )
            else:
                for it in doc_items:
                    add_to_pack(
                        "miscellaneous",
                        it,
                        "subject",
                        "Miscellaneous (All · Oldest-First)",
                        "miscellaneous",
                        "Miscellaneous",
                        f"{rank}-miscellaneous-00",
                    )
                if not known_chapters and body_bytes > MAX_PART_BYTES:
                    sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                    for it in doc_items:
                        add_to_pack(
                            sub_pack,
                            it,
                            "subtopic",
                            f"Miscellaneous -> {info['title']}",
                            "miscellaneous",
                            "Miscellaneous",
                            f"{rank}-miscellaneous-01-{sub_pack}",
                        )

            if known_chapters:
                book_prefix = sanitize_slug(path.stem)[:14]
                for it in doc_items:
                    c_num = it.get("chapter_num", 0)
                    c_name = it.get("chapter_name", "Overview")
                    c_slug = make_chapter_slug(c_num, c_name) if c_num > 0 else "ch00-toc"
                    c_title = f"{c_num}. {c_name}" if c_num > 0 else "Table of Contents"
                    sub_pack = f"{book_prefix}-{c_slug}"
                    add_to_pack(
                        sub_pack,
                        it,
                        "subtopic",
                        f"{subj_label} -> {info['title']} -> {c_title}",
                        subj_slug,
                        subj_label,
                        f"{rank}-{subj_slug}-02-{book_prefix}-{c_num:02d}",
                    )

    for raw_name, patterns in packs_cfg.items():
        if not isinstance(patterns, list) or not patterns:
            continue
        pname = f"custom-{sanitize_slug(raw_name)}"
        matched = [it for it in all_raw_items if any(fnmatch(it["path"].as_posix(), pat) for pat in patterns)]
        if matched:
            auto_packs[pname] = matched
            auto_pack_meta[pname] = {
                "kind": "custom",
                "title": f"Custom: {raw_name}",
                "subject": "custom",
                "subject_slug": "custom",
                "subject_label": "Custom Combos",
                "sort_key": f"99-{pname}",
            }
            subject_seen["custom"] = "Custom Combos"

    hot_core_urls = write_hot_core_bundles(hot_core_items)
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(
        auto_packs, auto_pack_meta, graph
    )
    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(
        cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters
    )

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    # Manifest text lists
    list_lines = [f"# Static Pack Manifest ({REPO}) · 350 KB/URL · Oldest-First", ""]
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
            f"# Subject Pack List: {s_slug} (350 KB · Oldest-First)\n\n" + "\n".join(lines),
            encoding="utf-8",
        )

    packs_payload = []
    for pname in sorted_pack_names:
        meta = auto_pack_meta[pname]
        items = auto_packs[pname]
        total_kb = sum(utf8_len(it["body"]) for it in items) / 1024.0
        files = sorted({it["path"].as_posix() for it in items})
        packs_payload.append(
            {
                "name": pname,
                "title": meta["title"],
                "kind": meta["kind"],
                "subject": meta["subject_slug"],
                "subject_label": meta["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related": pack_related_urls.get(pname, []),
                "kb": total_kb,
                "files": files,
            }
        )

    subjects_list = [
        {"slug": slug, "label": subject_seen[slug]}
        for slug, _ in CORE_SUBJECTS
        if slug in subject_seen
    ]
    for slug in sorted(subject_seen.keys()):
        if slug not in SUBJECT_RANK and slug != "custom":
            subjects_list.append({"slug": slug, "label": subject_seen[slug]})
    if "custom" in subject_seen:
        subjects_list.append({"slug": "custom", "label": subject_seen["custom"]})

    quick_urls = {
        "core_plus_recent": hot_core_urls + [f"{RAW_BASE}/_ai_bundles/hot-recent.md"],
        "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
        "llms_semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "llms_mentor": f"{RAW_BASE}/_ai_bundles/packs/distilled/distilled-all-p1.md"
        if "distilled-all" in pack_urls
        else hot_core_urls[0],
    }

    build_search_index(graph, doc_to_pack_urls, journal)
    journey = build_journey_payload(journal)
    interview_scenarios = build_interview_scenarios(journal)
    build_one_tap_html(
        packs_payload,
        quick_urls,
        subjects_list,
        semantic_clusters,
        journey,
        audio_manifest,
        interview_scenarios,
    )
    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built 350KB oldest-first bundles: {len(packs_payload)} packs, "
        f"{len(semantic_clusters)} semantic clusters, {len(audio_manifest.get('tracks', []))} audio tracks, "
        f"{len(cold_groups)} cold groups."
    )


if __name__ == "__main__":
    main()
