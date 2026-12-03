import json
import math
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import Counter, defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

CORE_DIR = Path("core")
OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
SIDX_DIR = OUT_DIR / "sidx"
AUDIO_DIR = OUT_DIR / "audio"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
DAILY_DECK_PATH = CORE_DIR / "Daily Rapid-Fire Deck.json"
AUDIO_MANIFEST_PATH = AUDIO_DIR / "manifest.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = int(os.environ.get("KB_MAX_PART_BYTES", "30000"))          # Safely under ~32 KB browse limit
MAX_INDEX_BYTES = int(os.environ.get("KB_MAX_INDEX_BYTES", "28000"))        # Keeps Topic/llms indexes untruncated
MAX_SEMANTIC_PACK_BYTES = int(os.environ.get("KB_MAX_SEMANTIC_BYTES", "28000"))
MAX_SIDX_BYTES = int(os.environ.get("KB_MAX_SIDX_BYTES", "27500"))          # Hard cap per search catalog/root
MAX_URLS_PER_PROMPT = 20                                                    # Gemini URL Context cap
MEGA_SESSION_RAW_PARTS = 4                                                  # >4 parts (~120KB+) isolates from Subject (All) & slims sidx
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
    "kb": ("general-awareness", "General Awareness"),
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

SIDX_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "what", "when",
    "where", "which", "your", "will", "into", "about", "there", "these", "those",
    "their", "then", "than", "some", "such", "also", "only", "more", "most",
    "very", "just", "like", "been", "were", "they", "them", "here", "each",
    "file", "part", "chat", "model", "user", "using", "based", "given", "below",
    "above", "following", "among", "none", "both", "neither", "either",
    "answer", "question", "questions", "option", "options", "correct", "incorrect",
    "statement", "statements", "exam", "shift", "mains", "prelims", "page",
    "http", "https", "raw", "github", "githubusercontent", "com", "main", "bundles",
    "packs", "chats", "distilled", "updated", "created", "summary", "takeaways",
    "other", "system", "instructions", "attachment", "prompt", "untitled",
}
SIDX_SHORT_WHITELIST = {"di", "ga", "gk", "si", "ci", "rc", "po", "ai", "kb", "ge"}


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default


def get_git_created_timestamps() -> dict[Path, float]:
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


def parse_topic_mastery_stem(stem: str) -> tuple[str, str, str]:
    low = stem.lower()
    for prefix in ("general-awareness-", "reasoning-", "english-", "maths-", "miscellaneous-"):
        if low.startswith(prefix):
            subj = prefix.rstrip("-")
            t_slug = sanitize_slug(low[len(prefix) :])
            return subj, t_slug, prettify_label(t_slug)
    return "general-awareness", sanitize_slug(stem), prettify_label(stem)


def extract_topic_stem(path: Path, clean_title: str, base_root: str) -> tuple[str, str]:
    parts = path.parts
    if len(parts) > 3 and parts[0] == base_root:
        raw_sub = " ".join(parts[2:-1])
        return sanitize_slug(raw_sub), prettify_label(raw_sub)

    t = clean_display_title(clean_title)
    t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
    t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
    t = " ".join(t.split()).strip(" -_:.") or clean_title
    return sanitize_slug(t)[:40], t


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
    lines = body.splitlines(keepends=True)
    n = len(lines)
    if n == 0:
        return [body]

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
    soft_floor = int(budget * 0.50)

    while start < n:
        prefix = ""
        if chunks and context_prefix:
            prefix += context_prefix + "\n\n"
        if in_fence_at[start]:
            hdr = fence_hdr_at[start] or FENCE
            prefix += hdr + "\n"

        cur_bytes = utf8_len(prefix)
        if cur_bytes + utf8_len(lines[start]) > budget:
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
        best_qa = -1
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
                elif re.match(r"^(?:\*\*)?(?:Q?\d{1,4}[.)])\s+\S", ln.strip()):
                    best_qa = end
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

        split_idx = next((c for c in (best_turn, best_head, best_qa, best_blank, best_line, end) if c > start), end)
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
    lines = text.splitlines()
    in_fence = False
    fence_char = ""
    fence_len = 0

    title = clean_display_title(fallback_title or path.stem)
    found_h1 = False
    updated_date = None
    is_chat = False
    prompts: list[str] = []
    sections: list[str] = []
    seen_sec: set[str] = set()
    bold_terms: list[str] = []
    seen_bold: set[str] = set()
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
                    title = clean_display_title(m_h1.group(1).strip())
                    found_h1 = True

            if updated_date is None and "**Updated:**" in ln:
                m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", ln)
                if m_upd:
                    try:
                        updated_date = datetime.strptime(m_upd.group(1), "%Y-%m-%d").date()
                    except ValueError:
                        updated_date = None

            if len(bold_terms) < 16:
                for bm in re.findall(r"\*\*([A-Za-z0-9][A-Za-z0-9 &/'\-]{2,42})\*\*", ln):
                    b_clean = " ".join(bm.split()).strip(" .:-")
                    if b_clean and b_clean.lower() not in {"model", "updated", "answer", "note"} and b_clean not in seen_bold:
                        seen_bold.add(b_clean)
                        bold_terms.append(b_clean)

            if re.match(r"^##\s+(User|Model)\s*$", ln):
                is_chat = True
                if re.match(r"^##\s+User\s*$", ln) and len(prompts) < 6:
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
            elif re.match(r"^#{2,3}\s+(.+)$", ln):
                h3 = strip_md_noise(ln)
                if h3 and h3.lower() not in skip_h3 and h3.lower() not in {"user", "model", "other", "system instructions"} and h3 not in seen_sec and len(sections) < 12:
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
        "bold_terms": bold_terms[:16],
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }


def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str:
    label = f" {part_label}" if part_label else ""
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"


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
        m = re.search(r"#ch0*(\d+)", matched_unit_id)
        if m:
            ch_num = int(m.group(1))
            hits = [r for r in records if r.get("chapter_num") == ch_num]
            if hits:
                hits.sort(key=lambda r: (pref_score(r), -r.get("part_idx", 0)), reverse=True)
                return hits[0]["url"]

    if matched_label:
        lbl_low = matched_label.lower()
        lbl_toks = set(re.findall(r"[a-z0-9]{3,}", lbl_low))
        best_r = None
        best_sc = 0
        for r in records:
            hay = " ".join([r.get("part_label", ""), *r.get("sections", [])]).lower()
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
                idx = min(len(doc_only_parts) - 1, max(0, seg_num - 1))
                return doc_only_parts[idx]["url"]

    ranked = sorted(records, key=lambda r: (pref_score(r), -r.get("part_idx", 0)), reverse=True)
    return ranked[0]["url"]


def aggregate_inter_urls(
    doc_ids: list[str],
    exclude_pack_url: str,
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    doc_set = set(doc_ids)
    agg: dict[str, dict] = {}

    for did in doc_ids:
        for nb in neighbors.get(did, []):
            nid = nb["doc_id"]
            if nid in doc_set:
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


def inject_links_into_distilled(
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
) -> None:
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
            resolved_pack = resolve_pack_url(
                nid,
                ln.get("matched_unit_id", ""),
                ln.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
            )
            target_url = ln.get("target_url") or ln.get("raw_url")
            shared = ", ".join(ln.get("shared_concepts", [])[:4])
            reason = f" · shared: `{shared}`" if shared else ""
            pack_str = f" | [Exact Pack]({resolved_pack})" if resolved_pack else ""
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
        "daily practice brief": 2,
        "mock scoreboard": 3,
        "semantic synthesis": 4,
        "preparation timeline": 5,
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
    group_name: str,
    items: list[dict],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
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
        cross_links = aggregate_inter_urls(doc_ids, "", graph, doc_to_pack_urls, part_records_by_doc)
        link_lines = []
        if cross_links:
            link_lines.append("\n## 🔗 Related")
            for ln in cross_links[:3]:
                link_lines.append(f"- [{ln['subject']}] {ln['title']} (`{ln['score']:.2f}`): {ln['url']}")
            link_lines.append("")

        content = f"# Cold Knowledge Bundle: {group_name}{suffix} (Oldest-First)\n" + "\n".join(link_lines) + "".join(blocks)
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

        written.append({
            "url": url,
            "group": group_name,
            "bundle_name": f"{group_name}{suffix}",
            "kb_size": utf8_len(content) / 1024.0,
            "titles": titles,
            "prompts": list(dict.fromkeys(prompts))[:10],
            "sections": list(dict.fromkeys(sections))[:12],
            "preview": previews[0] if previews else "",
            "per_doc_details": per_doc_details,
        })
    return written, doc_cold_map


def write_semantic_bundles(
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    journal: dict,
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
    part_records_by_doc: dict[str, list[dict]],
    semantic_clusters: list[dict],
    sidx_root_url: str,
) -> dict[str, list[str]]:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    doc_to_cold_urls: dict[str, list[str]] = {}
    master_group_blocks: list[str] = []

    for group_name, items in sorted(cold_groups.items()):
        entries, g_map = write_cold_chunks(
            group_name, items, graph, doc_to_pack_urls, part_records_by_doc
        )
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
            f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s), <=30 KB/URL, Oldest-First)",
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
        "# Knowledge Base Master Directory (2-Level + Mini Search + Semantic · <=30KB/URL)",
        f"# Mini Search Catalog (Fastest Direct Lookup): {sidx_root_url}",
        f"# Inter-URL Semantic Map ({len(semantic_clusters)} clusters): {RAW_BASE}/_ai_bundles/llms-semantic.txt",
        f"# Hot Core: {' | '.join(hot_core_urls)}",
        f"# Hot Recent (14d Study Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"# 1-Turn Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. Prefer Mini Search Catalog (`sidx/root.md`) for direct <=30KB pack/pattern/mastery lookup, or `llms-semantic.txt` for cross-subject concepts.",
        "2. In Turn 2, load ONLY the exact 1 to 12 <=30KB target URLs returned.",
        "",
        f"## Tier 2 Topic Sub-Indexes ({len(cold_groups)} groups)",
        "",
    ]

    master_text = "\n".join(master_header + master_group_blocks)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        compact_blocks = [re.sub(r"\n- Includes:.*", "", b) for b in master_group_blocks]
        master_text = "\n".join(master_header + compact_blocks)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        master_text = "\n".join(
            master_header + [b.splitlines()[0] + "\n" + b.splitlines()[1] + "\n" for b in master_group_blocks if len(b.splitlines()) >= 2]
        )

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
            f"# Topic Index: {pack_title} ({total} Parts · <=30 KB/URL · Oldest-First)",
            f"# This pack has > {MAX_URLS_PER_PROMPT} parts. Output ONLY the 1 to 12 most relevant Part URLs below for the user's question.",
            "",
        ]
        (subj_dir / fname).write_text("\n".join(header + blks), encoding="utf-8")
        index_urls.append(f"{RAW_BASE}/_ai_bundles/packs/{subj_slug}/{fname}")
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

    planned_chunks: dict[str, list[tuple[list[str], list[dict], str, str, str]]] = {}

    # Pass 1: Plan all pack chunks & pre-register part_records_by_doc BEFORE resolving inter-URL links
    for pack_name, items in sorted(pack_items.items()):
        meta_p = pack_meta[pack_name]
        subj_slug = meta_p["subject_slug"]
        ordered_items = sort_items_oldest_first(items)

        chunks, current_blocks, current_meta, current_size = [], [], [], 0
        for item in ordered_items:
            block = format_file_block(item["path"], item["body"], item.get("part_label", ""))
            block_size = utf8_len(block)
            if current_blocks and (current_size + block_size > MAX_PART_BYTES - 700):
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
            url = f"{RAW_BASE}/_ai_bundles/packs/{subj_slug}/{filename}"
            urls.append(url)
            pack_entries.append((blocks, metas, subj_slug, filename, url))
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
                    "chapter_num": m.get("chapter_num", 0),
                    "chapter_name": m.get("chapter_name", ""),
                    "is_compendium": bool(m.get("is_compendium", False)),
                    "is_kb_pattern": bool(m.get("is_kb_pattern", False)),
                    "is_topic_mastery": bool(m.get("is_topic_mastery", False)),
                    "date": d,
                    "created_ts": float(m.get("created_ts", 0.0)),
                    "prompts": m.get("prompts", []),
                    "sections": m.get("sections", []),
                    "bold_terms": m.get("bold_terms", []),
                    "preview": m.get("preview", "") or make_preview(m["body"]),
                    "body": m["body"],
                }
                part_records_by_doc[rel_str].append(rec)
                all_pack_part_records.append(rec)

        pack_urls[pack_name] = urls
        planned_chunks[pack_name] = pack_entries

    # Pass 2: Write pack files with complete cross-links & update exact kb_size
    rec_by_url_doc = {(r["url"], r["doc_id"]): r for r in all_pack_part_records}
    for pack_name, pack_entries in planned_chunks.items():
        part_entries = []
        total = len(pack_entries)
        agg_pack_links: dict[str, dict] = {}
        meta_p = pack_meta[pack_name]
        subj_slug = meta_p["subject_slug"]
        subj_dir = PACKS_DIR / subj_slug
        subj_dir.mkdir(parents=True, exist_ok=True)

        for idx, (blocks, metas, s_slug, filename, url) in enumerate(pack_entries, start=1):
            doc_ids = [m["path"].as_posix() for m in metas]
            cross_links = aggregate_inter_urls(doc_ids, url, graph, doc_to_pack_urls, part_records_by_doc)
            for ln in cross_links:
                prev = agg_pack_links.get(ln["url"])
                if not prev or ln["score"] > prev["score"]:
                    agg_pack_links[ln["url"]] = ln

            link_lines = []
            if cross_links:
                link_lines.append("\n## 🔗 Related")
                for ln in cross_links[:3]:
                    link_lines.append(f"- [{ln['subject']}] {ln['title']} (`{ln['score']:.2f}`): {ln['url']}")
                link_lines.append("")

            content = (
                f"# Subject Pack: {pack_name} (Part {idx}/{total} · Oldest-First)\n"
                + "\n".join(link_lines)
                + "".join(blocks)
            )
            (subj_dir / filename).write_text(content, encoding="utf-8")
            kb_size = utf8_len(content) / 1024.0

            titles, prompts, sections, previews = [], [], [], []
            for m in metas:
                rel_str = m["path"].as_posix()
                if (url, rel_str) in rec_by_url_doc:
                    rec_by_url_doc[(url, rel_str)]["kb_size"] = kb_size
                d = m["updated_date"].isoformat() if m.get("updated_date") else ""
                lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip()
                full_t = f"{lbl} ({d})" if d else lbl
                if full_t not in titles:
                    titles.append(full_t)
                prompts.extend(m.get("prompts", []))
                sections.extend(m.get("sections", []))
                if m.get("preview"):
                    previews.append(m["preview"])

            part_entries.append({
                "url": url,
                "kb_size": kb_size,
                "titles": titles,
                "prompts": list(dict.fromkeys(prompts))[:6],
                "sections": list(dict.fromkeys(sections))[:8],
                "preview": previews[0] if previews else "",
            })

        pack_related_urls[pack_name] = sorted(agg_pack_links.values(), key=lambda x: x["score"], reverse=True)[:5]
        if len(pack_urls[pack_name]) > MAX_URLS_PER_PROMPT or (meta_p["kind"] == "subtopic" and len(pack_urls[pack_name]) > MEGA_SESSION_RAW_PARTS):
            pack_title = meta_p.get("title", pack_name)
            pack_index_urls[pack_name] = write_pack_topic_index(pack_name, subj_slug, pack_title, part_entries)
        else:
            pack_index_urls[pack_name] = []

    return pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls, part_records_by_doc, all_pack_part_records


def sidx_tokenize(text: str) -> list[str]:
    raw_tokens = re.findall(r"[a-z0-9][a-z0-9_-]*", text.lower())
    out: list[str] = []
    for tok in raw_tokens:
        t = tok.strip("_-")
        if not t:
            continue
        if t.isdigit():
            if len(t) == 4 and t.startswith("20"):
                out.append(t)
            continue
        if len(t) < 3 and t not in SIDX_SHORT_WHITELIST:
            continue
        if t in SIDX_STOPWORDS:
            continue
        out.append(t[:32])
    return out


def slice_journal_segments_for_part(jrec: dict, part_idx: int, total_parts: int) -> list[dict]:
    segs = jrec.get("segments") or []
    if not segs or total_parts <= 1:
        return segs
    n = len(segs)
    start = int(((part_idx - 1) / total_parts) * n)
    end = max(start + 1, int((part_idx / total_parts) * n))
    return segs[start:end]


def build_index_units(
    all_pack_part_records: list[dict],
    journal: dict,
    graph: dict,
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
) -> list[dict]:
    chats_j = journal.get("chats", {})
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
    units: list[dict] = []

    for rec in chosen.values():
        if rec["kind"] == "subject" and rec["doc_id"] in doc_has_dedicated:
            continue

        did = rec["doc_id"]
        jrec = chats_j.get(did, {})
        grec = docs_g.get(did, {})
        subj = rec["subject"] if rec["kind"] != "distilled" else "distilled"

        disp_title = rec["title"]
        if rec.get("part_label"):
            disp_title = f"{disp_title} {rec['part_label']}"

        part_segs = slice_journal_segments_for_part(jrec, rec.get("part_idx", 1), rec.get("total_parts", 1))
        if part_segs:
            j_concepts = list(dict.fromkeys(c for s in part_segs for c in (s.get("concepts") or [])))
            seg_subtypes = list(dict.fromkeys(st for s in part_segs for st in (s.get("solved_subtypes") or [])))
            seg_shifts = [ts for s in part_segs for ts in (s.get("thought_shifts") or []) if isinstance(ts, dict)]
            m_topics = [f"{m.get('subject', '')} {m.get('topic', '')}" for s in part_segs for m in (s.get("mistakes") or [])]
            seg_sum = " ".join(s.get("summary", "") for s in part_segs if s.get("summary"))[:200]
        else:
            j_concepts = list(jrec.get("concepts") or grec.get("concepts") or [])
            seg_subtypes = list(jrec.get("solved_subtypes") or [])
            seg_shifts = list(jrec.get("thought_shifts") or [])
            m_topics = [f"{m.get('subject', '')} {m.get('topic', '')}" for m in (jrec.get("mistakes") or [])]
            seg_sum = (jrec.get("summary") or "")[:200]

        shift_phrases = [
            f"{ts.get('subtype', '')} {ts.get('habit', '')} {ts.get('trigger', '')}".strip()
            for ts in seg_shifts[:4]
        ]

        hi_toks = sidx_tokenize(" ".join([
            disp_title, subj, rec.get("topic_label", ""),
            *rec.get("sections", [])[:8],
            *j_concepts[:10],
            *seg_subtypes[:6],
            *shift_phrases[:4],
            *m_topics[:6],
            *rec.get("prompts", [])[:4],
            *rec.get("bold_terms", [])[:8],
        ]))
        top_kw = [t for t, _ in Counter(hi_toks).most_common(18)]

        sections_enriched = list(dict.fromkeys([
            *rec.get("sections", [])[:6],
            *seg_subtypes[:4],
            *[f"{ts.get('habit', '')[:35]} -> {ts.get('trigger', '')[:45]}" for ts in seg_shifts[:2] if ts.get("habit") and ts.get("trigger")],
        ]))[:8]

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

        units.append({
            "unit_key": f"{did}::{rec['url']}",
            "group_id": group_id,
            "group_title": group_title,
            "pack_name": rec["pack_name"],
            "doc_id": did,
            "url": rec["url"],
            "title": disp_title[:95],
            "subject": subj,
            "kind": rec["kind"],
            "topic_slug": rec.get("topic_slug", ""),
            "is_compendium": bool(rec.get("is_compendium", False)),
            "is_kb_pattern": bool(rec.get("is_kb_pattern", False)),
            "is_topic_mastery": bool(rec.get("is_topic_mastery", False)),
            "chapter_num": rec.get("chapter_num", 0),
            "part_idx": rec.get("part_idx", 1),
            "date": rec.get("date", ""),
            "kb_size": round(rec.get("kb_size", 0.0), 1),
            "concepts": [str(c) for c in j_concepts[:12]],
            "sections": sections_enriched,
            "prompts": rec.get("prompts", [])[:3],
            "preview": (seg_sum or rec.get("preview") or "")[:200],
            "top_keywords": top_kw,
        })

    for cl in semantic_clusters:
        units.append({
            "unit_key": f"cluster::{cl['slug']}",
            "group_id": f"cluster::{cl['slug']}",
            "group_title": f"Cluster: {cl['label']}",
            "pack_name": cl["slug"],
            "doc_id": cl["url"],
            "url": cl["url"],
            "title": f"Cluster: {cl['label']}",
            "subject": "core-semantic",
            "kind": "semantic",
            "topic_slug": "",
            "is_compendium": False,
            "is_kb_pattern": False,
            "is_topic_mastery": False,
            "chapter_num": 0,
            "part_idx": 1,
            "date": TODAY.isoformat(),
            "kb_size": 0.0,
            "concepts": cl["concepts"][:10],
            "sections": cl["subjects"],
            "prompts": [],
            "preview": f"Cross-subject cluster ({cl['size']} docs): {', '.join(cl['concepts'][:6])}",
            "top_keywords": sidx_tokenize(f"{cl['label']} {' '.join(cl['concepts'])}")[:14],
        })

    for idx, hu in enumerate(hot_core_urls, 1):
        units.append({
            "unit_key": f"hotcore::{idx}",
            "group_id": f"hotcore::{idx}",
            "group_title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "pack_name": f"hot-core-{idx}",
            "doc_id": hu,
            "url": hu,
            "title": f"Core Profile, Brief & Trackers (Part {idx})" if len(hot_core_urls) > 1 else "Core Profile, Daily Brief, Mistake Radar & Mocks",
            "subject": "core-semantic",
            "kind": "core",
            "topic_slug": "",
            "is_compendium": False,
            "is_kb_pattern": False,
            "is_topic_mastery": False,
            "chapter_num": 0,
            "part_idx": idx,
            "date": TODAY.isoformat(),
            "kb_size": 0.0,
            "concepts": ["mentor-profile", "daily-brief", "weak-areas", "mistake-radar", "mock-scoreboard", "timeline", "semantic-synthesis"],
            "sections": ["Mentor Profile", "Weak Areas", "Daily Practice Brief", "Mock Scoreboard"],
            "prompts": [],
            "preview": "Core SBI PO 2027 profile, daily think-first trap brief, Due Today drills, and mock scores.",
            "top_keywords": ["mentor", "daily", "brief", "weak", "mistake", "radar", "mock", "scoreboard", "timeline", "synthesis"],
        })

    return units


def render_grouped_catalog_text(
    title: str,
    groups: list[dict],
    extra_header: list[str] | None = None,
    subject_catalog_lines: list[str] | None = None,
) -> str:
    seen_urls: dict[str, str] = {}
    url_list: list[tuple[str, str]] = []

    for g in groups:
        for u in g["urls"]:
            if u not in seen_urls:
                uid = f"U{len(url_list) + 1}"
                seen_urls[u] = uid
                url_list.append((uid, u))

    lines = [
        f"# {title}",
        "# INSTRUCTIONS: Do NOT browse nested links yet. Output ONE code block with ONLY the 1 to 12 most relevant full URLs from [URL_TABLE] (or [SUBJECT_CATALOGS] if needed).",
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
    for g in groups:
        uids = [seen_urls[u] for u in g["urls"]]
        u_str = ",".join(uids)
        kw_str = ", ".join(g["keywords"][:8])
        hint_parts = []
        if g["sections"]:
            hint_parts.append("Sec: " + "; ".join(g["sections"][:3]))
        if g["prompts"]:
            hint_parts.append("Q: " + " | ".join(g["prompts"][:2]))
        elif kw_str:
            hint_parts.append("KW: " + kw_str)
        hint = " • ".join(hint_parts)[:150]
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
            txt = txt[:MAX_SIDX_BYTES].rsplit("\n", 1)[0] + "\n"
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


def build_sidx(
    index_units: list[dict],
    hot_core_urls: list[str],
    semantic_clusters: list[dict],
    pack_index_urls: dict[str, list[str]],
    distilled_pack_urls_by_doc: dict[str, str],
) -> tuple[str, list[dict]]:
    SIDX_DIR.mkdir(parents=True, exist_ok=True)

    grouped_map: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for u in index_units:
        grouped_map[(u["subject"], u["group_id"])].append(u)

    catalog_groups_by_subj: dict[str, list[dict]] = defaultdict(list)
    mastery_lines: list[str] = []
    kb_pattern_lines: list[str] = []

    for (subj, gid), g_units in grouped_map.items():
        g_units.sort(key=lambda x: (x.get("chapter_num", 0), x.get("part_idx", 1), x["url"]))
        p_name = g_units[0]["pack_name"]
        idx_urls = pack_index_urls.get(p_name, [])
        all_urls = list(dict.fromkeys(u["url"] for u in g_units))
        did = g_units[0]["doc_id"]

        if g_units[0].get("is_topic_mastery"):
            mastery_lines.append(f"- [{subj}] {g_units[0]['group_title']}: {all_urls[0]}")
        elif g_units[0].get("is_kb_pattern"):
            kb_pattern_lines.append(f"- {g_units[0]['group_title']}: {all_urls[0]}")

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
        for u in g_units:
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

        total_kb = sum(u.get("kb_size", 0.0) for u in g_units)
        meta_lbl = f"{len(all_urls)} part(s)" + (f", {total_kb:.0f}KB" if total_kb > 0 else "")
        if len(all_urls) > MEGA_SESSION_RAW_PARTS:
            meta_lbl += " · Distilled+Index+Tail"

        catalog_groups_by_subj[subj].append({
            "subject": subj,
            "group_id": gid,
            "title": g_units[0]["group_title"][:85],
            "meta": meta_lbl,
            "is_compendium": any(u.get("is_compendium") for u in g_units),
            "is_kb_pattern": any(u.get("is_kb_pattern") for u in g_units),
            "is_topic_mastery": any(u.get("is_topic_mastery") for u in g_units),
            "chapter_num": g_units[0].get("chapter_num", 0),
            "keywords": kws[:12],
            "sections": secs[:5],
            "prompts": qs[:3],
            "urls": compact_urls,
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
    if mastery_lines:
        extra_hdr.extend(["", "[TOPIC_MASTERY]"] + mastery_lines[:20])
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
        prioritized_groups.extend(catalog_groups_by_subj[subj])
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
        )
        if utf8_len(cand_txt) <= MAX_SIDX_BYTES:
            chosen_root_groups = candidate
        elif len(chosen_root_groups) == 0:
            chosen_root_groups = candidate
            break

    root_text = render_grouped_catalog_text(
        "Mini Search Catalog (<=28KB Direct Content Router)",
        chosen_root_groups,
        extra_header=extra_hdr,
        subject_catalog_lines=subj_cat_lines,
    )
    if utf8_len(root_text) > MAX_SIDX_BYTES:
        trimmed_hdr = extra_hdr[:6]
        root_text = render_grouped_catalog_text(
            "Mini Search Catalog (<=28KB Subject Router)",
            [],
            extra_header=trimmed_hdr,
            subject_catalog_lines=subj_cat_lines,
        )

    (SIDX_DIR / "root.md").write_text(root_text, encoding="utf-8")
    return f"{RAW_BASE}/_ai_bundles/sidx/root.md", cat_files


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
        if dist and dist["body_bytes"] <= 14_000:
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


def build_search_index(
    index_units: list[dict],
    graph: dict,
    doc_to_pack_urls: dict[str, list[str]],
    part_records_by_doc: dict[str, list[dict]],
    kb_pattern_by_doc_ch: dict[tuple[str, int], str],
) -> list[dict]:
    neighbors = graph.get("neighbors", {})
    items = []
    for u in index_units:
        did = u["doc_id"]
        nbs = []
        if u.get("is_compendium") and u.get("chapter_num", 0) > 0:
            pat_u = kb_pattern_by_doc_ch.get((did, u["chapter_num"]))
            if pat_u:
                nbs.append({
                    "title": f"Examiner Pattern Analysis (Ch{u['chapter_num']:02d})",
                    "subject": u["subject"],
                    "score": 1.0,
                    "url": pat_u,
                })
        for nb in neighbors.get(did, [])[:4]:
            resolved = resolve_pack_url(
                nb["doc_id"],
                nb.get("matched_unit_id", ""),
                nb.get("matched_label", ""),
                doc_to_pack_urls,
                part_records_by_doc,
            )
            nbs.append({
                "title": nb["title"],
                "subject": nb["subject"],
                "score": nb["score"],
                "url": resolved or nb.get("target_url") or nb.get("raw_url"),
            })
        items.append({
            "doc_id": did,
            "kind": u["kind"],
            "subject": u["subject"],
            "title": u["title"],
            "date": u["date"],
            "kb": u["kb_size"],
            "url": u["url"],
            "concepts": u["concepts"],
            "keywords": u["top_keywords"],
            "sections": u["sections"],
            "prompts": u["prompts"],
            "summary": u["preview"],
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
            "framework": "P-R-E-P: Point (1 crisp stance) -> Reason (why) -> Example (banking/economy) -> Point (invite group)",
            "prompt": "Should public sector banks prioritize rural financial inclusion over short-term profitability? Open the table as Speaker #1 in 25 seconds.",
            "sample_opener": "Good morning everyone. I believe profitability and financial inclusion reinforce each other—sustainable branch economics enables deeper rural credit over time.",
        },
        {
            "id": "panel-intro",
            "category": "SBI PO Personal Interview",
            "title": "Rapid-Fire Intro & Banking Motivation",
            "framework": "Past -> Present -> Future + Hook (give 1 hook for the next question)",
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
                "prompt": f"Summarize '{c.get('title', 'this topic')}' aloud in 25 seconds for an interview panel.",
                "sample_opener": f"At its core, {c.get('summary', '')[:190]}",
            })
            if len(base) >= 6:
                break
    return base


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>AI KB — Packs (&lt;=30 KB · Oldest-First), Mini Search, Audio &amp; SBI PO</title>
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
    .search, input[type="password"], input[type="text"], textarea, select {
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
    .meta.ok-txt { color: #6ee7b7; font-weight: 600; }
    .meta.warn-txt { color: #fcd34d; font-weight: 600; }
    .badge {
      display: inline-block; font-size: 0.72rem; padding: 2px 7px; border-radius: 999px;
      background: #1e293b; color: #cbd5e1; margin-right: 6px;
    }
    .badge.idx { background: #312e81; color: #c7d2fe; border: 1px solid #4f46e5; }
    .btns { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; align-items: center; }
    button {
      border: 1px solid var(--border); background: #223052; color: #fff;
      padding: 7px 11px; border-radius: 8px; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    }
    button.copy-btn { background: var(--accent); border-color: var(--accent); }
    button.copy-btn.idx-btn { background: #4f46e5; border-color: #6366f1; }
    button.copy-btn.copied, button.copied { background: var(--ok) !important; border-color: var(--ok) !important; color: #052e16 !important; }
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
    .hidden { display: none !important; }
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
    .coach-box { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-top: 10px; font-size: 0.86rem; white-space: pre-wrap; }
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
    <h1>AI KB — Packs (&lt;=30 KB), Mini Search, Audio &amp; SBI PO</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Mini Search</button>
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
      <input class="search" id="docSearchBox" type="search" placeholder="Search parts, subtypes, or thought-process traps..." />
      <div class="tabs" id="docSearchSubjTabs"></div>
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
          <div class="title">🗣️ Conversation Initiation Mode (Rapid-Fire)</div>
          <div class="meta">Focus on the first 5s: 0 ms hardware TTS prompts, voice-onset delay timer, and <code>thinkingLevel: MINIMAL</code> (0.39s) when live.</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="initiationToggle" checked />
          <span class="slider"></span>
        </label>
      </div>

      <div class="toggle-pill">
        <div>
          <div class="title">🤖 Browser-Only Live AI Coach (Local Key)</div>
          <div class="meta">Stays strictly inside this browser. Unlocks 4G Ultra-Light SSE Coach (<code>gemini-3.8-flash-lite</code>), <code>gemini-4-live</code>, and optional <code>Phonic 1.1</code>.</div>
        </div>
        <label class="switch">
          <input type="checkbox" id="liveCoachToggle" />
          <span class="slider"></span>
        </label>
      </div>

      <div class="card hidden" id="liveKeyCard">
        <div class="title">Browser-Only Gemini Key &amp; 4G Transport Mode</div>
        <div class="meta">Auto-saves locally (with tab-memory fallback if Brave/browser clears storage).</div>
        <div style="margin-top:8px;">
          <input type="password" id="browserApiKey" placeholder="Paste Gemini API key (AIza...)" autocomplete="off" spellcheck="false" />
          <div class="btns" style="margin-bottom:8px;">
            <button type="button" class="good-btn" id="saveBrowserKeyBtn">Save Key Locally</button>
            <button type="button" id="toggleShowKeyBtn">👁️ Show</button>
            <button type="button" id="clearBrowserKeyBtn">Forget Key</button>
          </div>
          <div class="meta" id="keyStatusMsg" style="margin-bottom:10px;"></div>

          <label class="meta" for="coachModeSelect"><b>Transport Mode (Pick for 4G vs Wi-Fi):</b></label>
          <select id="coachModeSelect" style="margin-top:4px;">
            <option value="rapid-deck">⚡ Rapid-Fire Local Deck (0 ms on 4G · Batch AI Audit)</option>
            <option value="lite-4g">💬 4G Ultra-Light Live (~2 KB/turn · flash-lite SSE + en-IN TTS)</option>
            <option value="gemini4-live">🎧 Gemini 4 Live Voice (Wi-Fi/5G · Streaming + Hybrid VAD)</option>
            <option value="phonic-11">🎙️ Phonic 1.1 Realism (Optional Paid · pcm_8000)</option>
          </select>

          <details id="phonicConfigDetails" class="hidden">
            <summary>Phonic 1.1 Optional Session Token Config (Never puts API key in GitHub)</summary>
            <div style="margin-top:8px;">
              <input type="password" id="phonicSessionToken" placeholder="Paste short-lived ph_session_... token" autocomplete="off" />
              <input type="text" id="phonicMinterUrl" placeholder="Optional: Token Minter Web App URL (if using Apps Script)" />
              <div class="btns">
                <button type="button" class="good-btn" id="savePhonicBtn">Save Phonic Config</button>
                <button type="button" id="clearPhonicBtn">Clear Phonic</button>
              </div>
              <div class="meta" id="phonicStatusMsg"></div>
            </div>
          </details>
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
            <button type="button" id="speakPromptBtn">🔊 Ask Aloud</button>
            <button type="button" id="nextScenarioBtn">Next Prompt</button>
            <button type="button" id="toggleHintBtn">Show Framework</button>
          </div>
        </div>
        <div style="margin-top:10px;font-size:0.95rem;" id="scenarioPrompt"></div>
        <div class="coach-box hidden" id="scenarioHintBox"></div>

        <div style="margin-top:12px;">
          <div class="btns" id="drillActionBtns">
            <button type="button" class="copy-btn" id="startDrillBtn">▶ Rapid-Fire Go (0 ms)</button>
            <button type="button" class="rec-btn hidden" id="stopDrillBtn">⏹ Done Answering</button>
            <button type="button" class="hidden" id="stopBlitzBtn">⏹ Stop Blitz</button>
            <button type="button" class="good-btn hidden" id="aiAnalyzeBtn">🤖 Audit Answer (gemini-3.8-flash)</button>
            <button type="button" class="idx-btn copy-btn hidden" id="blitzRunBtn">⚡ Start 6-Q Blitz (0 ms/Q)</button>
            <button type="button" class="good-btn hidden" id="blitzAuditBtn">🤖 Audit Answered Blitz</button>

            <button type="button" class="idx-btn copy-btn hidden" id="lite4gStartBtn">💬 Start 4G Dynamic Panelist</button>
            <button type="button" class="rec-btn hidden" id="lite4gTurnBtn">🎙️ Speak Reply (4G Lite)</button>
            <button type="button" class="hidden" id="lite4gStopBtn">End 4G Round</button>

            <button type="button" class="idx-btn copy-btn hidden" id="liveConnectBtn">📞 Connect Neural Voice</button>
            <button type="button" class="rec-btn hidden" id="livePttBtn">🎙️ Push-to-Talk (Speak)</button>
            <button type="button" class="hidden" id="liveDisconnectBtn">End Call</button>
          </div>
          <div class="btns hidden" id="lite4gFallbackRow" style="margin-top:8px;">
            <input type="text" id="lite4gTextInput" placeholder="Optional quick reply if mic STT is blocked on Brave..." style="margin:0;flex:1;" />
            <button type="button" class="copy-btn" id="lite4gSendTextBtn">Send</button>
          </div>
          <div class="meter-wrap"><div class="meter-fill" id="micMeter"></div></div>
          <div class="meta" id="drillTimerLine">Ready. Pick Rapid-Fire Deck (0 ms on 4G) or enable Browser-Only Live AI Coach above.</div>
          <audio id="userPlayback" controls class="hidden"></audio>
        </div>

        <div class="coach-box hidden" id="aiFeedbackBox"></div>

        <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
          <div class="meta">Log Confidence (updates streak &amp; avg start delay):</div>
          <div class="parts" style="margin-top:6px;">
            <button type="button" class="part-btn" onclick="logPracticeScore(1)">1 (Froze)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(2)">2 (Hesitated)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(3)">3 (Started OK)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(4)">4 (Smooth)</button>
            <button type="button" class="part-btn" onclick="logPracticeScore(5)">5 (Natural)</button>
            <button type="button" class="batch-btn" id="copySpeakingTrackBtn">📋 Copy [TRACK] Log</button>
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
    const RESUME_LINE = "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (mastered subtypes vs. recurring thought-process traps), and the final solved problems from my previous session. Skip basics I already crush, watch for my habitual blind spots, and get ready for my next question + thought process.";
    const TOPIC_INDEX_LINE = "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context and output ONE text code block containing ONLY the 1 to 12 most relevant Part URLs for my question, followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";
    const SIDX_LINE = "Do NOT browse nested links or answer the main question yet. Read ONLY the Mini Search Catalog URL above via URL context and output ONE copy-ready text code block containing ONLY the 1 to 12 most relevant full content URLs from [URL_TABLE] / [TOPIC_MASTERY] / [KB_PATTERNS] (or [SUBJECT_CATALOGS] if needed), followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";

    const memStore = {};
    let lsBlocked = false;
    function safeGet(k, defVal = "") {
      try {
        const v = localStorage.getItem(k);
        return v !== null ? v : (k in memStore ? memStore[k] : defVal);
      } catch (e) {
        lsBlocked = true;
        return k in memStore ? memStore[k] : defVal;
      }
    }
    function safeSet(k, v) {
      memStore[k] = v;
      try {
        localStorage.setItem(k, v);
        lsBlocked = false;
        return true;
      } catch (e) {
        lsBlocked = true;
        return false;
      }
    }
    function safeDel(k) {
      delete memStore[k];
      try { localStorage.removeItem(k); } catch (e) {}
    }

    let activeSubject = "all";
    let activeQuery = "";
    let activeSemQuery = "";
    let activeDocQuery = "";
    let activeSearchSubj = "all-study";
    let searchItems = null;
    const selectedPacks = new Set();
    const selectedExtraUrls = new Set();

    const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
    const BROWSER_KEY_STORE = "ai_kb_browser_gemini_key";
    const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
    const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
    const COACH_MODE_STORE = "ai_kb_coach_mode_v2";
    const PHONIC_TOKEN_STORE = "ai_kb_phonic_session_token";
    const PHONIC_MINTER_STORE = "ai_kb_phonic_minter_url";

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

    let blitzActive = false;
    let blitzCount = 0;
    let blitzNotes = [];

    let lite4gActive = false;
    let lite4gHistory = [];
    let speechRec = null;
    let lite4gTurnRec = null;

    let liveWs = null;
    let liveEngine = "";
    let liveStreamCtx = null;
    let liveStreamProc = null;
    let liveStreamSrc = null;
    let liveMicStream = null;
    let livePttMuted = true;
    let playCtx = null;
    let nextPlayTime = 0;
    let activePlayNodes = [];

    document.getElementById("subInfo").textContent =
      `${DATA.repo} • ${DATA.packs.length} pack(s) (<=30KB · Oldest-First) • ${(DATA.sidx_shards || []).length} catalog(s) • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;

    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function flashBtn(btn, label) {
      if (!btn) return;
      const prev = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = prev;
      btn.classList.add("copied");
      btn.textContent = label;
      setTimeout(() => {
        btn.classList.remove("copied");
        btn.textContent = btn.dataset.origLabel;
      }, 1500);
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
      flashBtn(btn, "Copied ✓");
    }

    function speakLocal(text, onEnd, cancelPrev = true) {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (onEnd) onEnd();
      };
      const clean = String(text || "").trim();
      if (!clean || !("speechSynthesis" in window)) {
        finish();
        return;
      }
      const fallbackMs = Math.min(9000, Math.max(1600, clean.length * 75));
      const guard = setTimeout(finish, fallbackMs);
      try {
        if (cancelPrev) window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        const voices = window.speechSynthesis.getVoices() || [];
        const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
        if (enIn) u.voice = enIn;
        u.lang = enIn ? enIn.lang : "en-IN";
        u.rate = 1.06;
        u.onend = () => { clearTimeout(guard); finish(); };
        u.onerror = () => { clearTimeout(guard); finish(); };
        window.speechSynthesis.speak(u);
      } catch (e) {
        clearTimeout(guard);
        finish();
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
        if (mode === "search") {
          if (!searchItems) {
            try {
              const resp = await fetch("_ai_bundles/search-index.json");
              const payload = await resp.json();
              searchItems = payload.items || [];
            } catch { searchItems = []; }
          }
          renderSearchSubjTabs();
          renderDocSearch();
        }
        if (mode === "audio") initAudioAndSpeakingUI();
      };
    });

    function renderQuick() {
      const root = document.getElementById("quickBar");
      root.innerHTML = "";
      const items = [
        { label: "🔍 Copy Mini Search Catalog", cls: "chip ok", fn: b => copyText(DATA.quick.sidx_root + "\n\n" + SIDX_LINE, b) },
        { label: "⚡ Copy Core + Recent", cls: "chip", fn: b => copyText(DATA.quick.core_plus_recent.join("\n") + "\n\n" + PROMPT_LINE, b) },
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
      const badge = `<span class="badge">${esc(pack.subject_label)}</span>`;
      const idxBadge = (overLimit && hasIndex) ? `<span class="badge idx">Index: ${pack.index_urls.length} URL</span>` : "";
      const fTitles = pack.file_titles || [];
      const topicPreview = fTitles.length
        ? `<br><b>Topics:</b> ${esc(fTitles.slice(0, 5).join(", "))}${fTitles.length > 5 ? ` (+${fTitles.length - 5} more)` : ""}`
        : "";
      meta.innerHTML = `${badge}${idxBadge}${pack.urls.length} URL(s) • ${pack.kb.toFixed(1)} KB • ${pack.files.length} file(s)${topicPreview}`;
      left.appendChild(title);
      left.appendChild(meta);

      const btns = document.createElement("div");
      btns.className = "btns";

      if (pack.resume_urls && pack.resume_urls.length > 0) {
        const resBtn = document.createElement("button");
        resBtn.className = "good-btn";
        resBtn.title = "Copy Mentor Core + Topic Mastery + Latest Session Tail to resume seamlessly";
        resBtn.textContent = `🚀 Resume (${pack.resume_urls.length})`;
        resBtn.onclick = () => copyText(pack.resume_urls.join("\n") + "\n\n" + RESUME_LINE, resBtn);
        btns.appendChild(resBtn);
      }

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

      if (pack.urls.length > 1 || fTitles.length > 0 || (pack.related && pack.related.length)) {
        const det = document.createElement("details");
        if (overLimit) det.open = true;
        const sum = document.createElement("summary");
        sum.textContent = overLimit
          ? `Parts (${pack.urls.length} URLs — use Copy Index or copy 20-URL batch)`
          : `Files/Topics (${fTitles.length || pack.files.length}) • ${pack.urls.length} URL(s)`;
        det.appendChild(sum);

        if (fTitles.length) {
          const fList = document.createElement("div");
          fList.className = "meta";
          fList.innerHTML = `<b>Included:</b> ${esc(fTitles.join(" · "))}`;
          det.appendChild(fList);
        }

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
        if (activeSubject !== "all" && p.subject !== activeSubject && p.source_subject !== activeSubject) return false;
        if (!q) return true;
        return p.title.toLowerCase().includes(q) || p.subject_label.toLowerCase().includes(q) ||
          (p.file_titles || []).some(t => t.toLowerCase().includes(q)) ||
          p.files.some(f => f.toLowerCase().includes(q));
      });
      if (!filtered.length) {
        root.innerHTML = `<div class="card"><div class="meta">No matching packs found.</div></div>`;
        return;
      }
      const sections = [
        ["topic_rollup", "Topic Mastery & Session Continuity (🚀 Resume Ready)"],
        ["distilled", "Distilled Knowledge & KB Patterns"],
        ["subject", "Subject Packs (<=30 KB · Oldest-First)"],
        ["subtopic", "Topic, Chapter & Mega-Session Packs"],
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

    function renderSearchSubjTabs() {
      const box = document.getElementById("docSearchSubjTabs");
      box.innerHTML = "";
      const opts = [["all-study", "All Study (No Misc)"], ["all", "Everything"]];
      DATA.subjects.forEach(s => {
        if (s.slug !== "custom") opts.push([s.slug, s.label]);
      });
      opts.forEach(([key, label]) => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSearchSubj === key ? " active" : "");
        b.textContent = label;
        b.onclick = () => { activeSearchSubj = key; renderSearchSubjTabs(); renderDocSearch(); };
        box.appendChild(b);
      });
    }

    function renderDocSearch() {
      const root = document.getElementById("docSearchRoot");
      root.innerHTML = "";

      const qRaw = activeDocQuery.trim().toLowerCase();
      if (!qRaw && (DATA.sidx_shards || []).length) {
        const shBox = document.createElement("div");
        shBox.className = "card";
        shBox.innerHTML = `<div class="title">🔍 Subject Search Catalogs (&lt;=28 KB, Direct URLs)</div><div class="meta">Or search above to copy exact parts/patterns/traps in 1 turn with 0 index bloat:</div><div class="parts"></div>`;
        const pWrap = shBox.querySelector(".parts");
        DATA.sidx_shards.forEach(sh => {
          const b = document.createElement("button");
          b.className = "batch-btn";
          b.textContent = `${sh.label} (${sh.range}, ${sh.kb}KB)`;
          b.onclick = () => copyText(sh.url + "\n\n" + SIDX_LINE, b);
          pWrap.appendChild(b);
        });
        root.appendChild(shBox);
      }

      if (!searchItems) return;
      const tokens = qRaw ? qRaw.split(/[^a-z0-9_-]+/).filter(Boolean) : [];
      const scored = [];
      searchItems.forEach(it => {
        if (activeSearchSubj === "all-study" && it.subject === "miscellaneous") return;
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && it.subject !== activeSearchSubj) return;

        if (!tokens.length) {
          scored.push({ sc: it.kind === "topic_rollup" ? 12 : (it.kind === "core" ? 10 : 1), it });
          return;
        }
        const fTitle = `${it.title} ${(it.sections || []).join(" ")}`.toLowerCase();
        const fKey = `${(it.keywords || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.prompts || []).join(" ")}`.toLowerCase();
        const fSum = (it.summary || "").toLowerCase();
        let sc = 0;
        let matchedCount = 0;
        if (qRaw.length >= 4 && fTitle.includes(qRaw)) sc += 30;
        if (qRaw.length >= 4 && fKey.includes(qRaw)) sc += 18;
        tokens.forEach(t => {
          let hit = false;
          if (fTitle.includes(t)) { sc += 12; hit = true; }
          if (fKey.includes(t)) { sc += 7; hit = true; }
          if (fSum.includes(t)) { sc += 2; hit = true; }
          if (hit) matchedCount++;
        });
        if (matchedCount > 0) {
          sc += matchedCount * 8;
          if (it.kind === "topic_rollup") sc += 5;
          else if (it.kind === "subtopic") sc += 3;
          scored.push({ sc, it });
        }
      });

      scored.sort((a, b) => b.sc - a.sc || (b.it.date || "").localeCompare(a.it.date || ""));
      if (!scored.length) {
        root.innerHTML += `<div class="card"><div class="meta">No matching parts, patterns, or chapters found.</div></div>`;
        return;
      }
      scored.slice(0, 35).forEach(({ it }) => {
        const isSel = selectedExtraUrls.has(it.url);
        const card = document.createElement("div");
        card.className = "card" + (isSel ? " selected" : "");
        const kbStr = it.kb ? ` • ${it.kb} KB` : "";
        card.innerHTML = `
          <div class="row">
            <div>
              <div class="title">${esc(it.title)}</div>
              <div class="meta"><span class="badge">${esc(it.subject)}</span><span class="badge idx">${esc(it.kind)}</span>${esc(it.date)}${kbStr}</div>
              <div class="meta">${esc((it.sections || []).slice(0, 3).join(" · ") || (it.summary || "").slice(0, 180))}</div>
            </div>
            <div class="btns">
              <button class="copy-btn">Copy</button>
              <button class="idx-btn copy-btn">+Related</button>
              <button class="sel-btn ${isSel ? "on" : ""}">${isSel ? "✓ Added" : "+"}</button>
            </div>
          </div>`;
        const btns = card.querySelectorAll("button");
        btns[0].onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE, btns[0]);
        btns[1].onclick = () => {
          const urls = Array.from(new Set([it.url, ...(it.related || []).map(r => r.url)])).slice(0, MAX_URLS);
          copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
        };
        btns[2].onclick = () => {
          if (selectedExtraUrls.has(it.url)) selectedExtraUrls.delete(it.url);
          else selectedExtraUrls.add(it.url);
          renderDocSearch();
          updateMixBar();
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
        : `<div class="meta">No [TRACK | ...] or implicit cognitive traps logged yet.</div>`;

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
      try { return JSON.parse(safeGet(SPEAK_LOGS_KEY, "[]")); } catch { return []; }
    }

    function saveSpeakLogs(logs) {
      safeSet(SPEAK_LOGS_KEY, JSON.stringify(logs.slice(0, 200)));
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
      safeSet(LIVE_TOGGLE_STORE, enabled ? "1" : "0");
      document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);

      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      const hasKey = key.length >= 10;
      const mode = document.getElementById("coachModeSelect").value;
      safeSet(COACH_MODE_STORE, mode);

      const statusEl = document.getElementById("keyStatusMsg");
      if (hasKey) {
        const mask = key.length > 10 ? `${key.slice(0, 6)}...${key.slice(-4)}` : "****";
        statusEl.className = lsBlocked ? "meta warn-txt" : "meta ok-txt";
        statusEl.textContent = lsBlocked
          ? `✓ Key active for this tab (${mask}) — browser blocked persistent localStorage.`
          : `✓ Saved locally (${mask}) — unlocked below!`;
      } else {
        statusEl.className = "meta";
        statusEl.textContent = "Paste your Gemini API key above and tap Save Key Locally.";
      }

      document.getElementById("phonicConfigDetails").classList.toggle("hidden", mode !== "phonic-11");
      const pToken = safeGet(PHONIC_TOKEN_STORE, "").trim();
      const pMinter = safeGet(PHONIC_MINTER_STORE, "").trim();
      const hasPhonic = !!(pToken || pMinter);
      document.getElementById("phonicStatusMsg").textContent = hasPhonic
        ? (pToken ? "✓ Phonic session token ready." : "✓ Phonic token minter URL saved.")
        : "Optional: paste a short-lived ph_session_... token (or minter URL) to unlock Phonic 1.1.";

      const isRapid = !enabled || mode === "rapid-deck";
      const isLite4g = enabled && mode === "lite-4g";
      const isNeural = enabled && (mode === "gemini4-live" || mode === "phonic-11");

      document.getElementById("startDrillBtn").classList.toggle("hidden", !isRapid || blitzActive);
      document.getElementById("blitzRunBtn").classList.toggle("hidden", !isRapid || blitzActive);
      document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);
      document.getElementById("aiAnalyzeBtn").classList.toggle("hidden", !(enabled && hasKey && lastAudioBlob && isRapid && !blitzActive));
      document.getElementById("blitzAuditBtn").classList.toggle("hidden", !(enabled && hasKey && blitzNotes.length > 0 && isRapid && !blitzActive));

      document.getElementById("lite4gStartBtn").classList.toggle("hidden", !(isLite4g && hasKey && !lite4gActive));
      document.getElementById("lite4gTurnBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      document.getElementById("lite4gStopBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
      if (!isLite4g) document.getElementById("lite4gFallbackRow").classList.add("hidden");

      const neuralReady = (mode === "gemini4-live" && hasKey) || (mode === "phonic-11" && hasPhonic);
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(isNeural && neuralReady && !liveWs));
      document.getElementById("livePttBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
      document.getElementById("liveDisconnectBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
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
      initToggle.checked = safeGet(INIT_TOGGLE_STORE, "1") !== "0";
      initToggle.onchange = () => {
        safeSet(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0");
        renderScenario();
      };

      const liveToggle = document.getElementById("liveCoachToggle");
      liveToggle.checked = safeGet(LIVE_TOGGLE_STORE, "0") === "1";
      liveToggle.onchange = refreshLiveCoachVisibility;

      const modeSel = document.getElementById("coachModeSelect");
      const savedMode = safeGet(COACH_MODE_STORE, "rapid-deck");
      if ([...modeSel.options].some(o => o.value === savedMode)) modeSel.value = savedMode;
      modeSel.onchange = () => {
        closeLiveSession();
        stopLite4gSession();
        refreshLiveCoachVisibility();
      };

      const keyInput = document.getElementById("browserApiKey");
      const savedKey = safeGet(BROWSER_KEY_STORE, "");
      if (savedKey) keyInput.value = savedKey;

      const saveKeyAction = (explicitBtn) => {
        const k = keyInput.value.replace(/\s+/g, "").trim();
        if (!k) {
          const st = document.getElementById("keyStatusMsg");
          st.className = "meta warn-txt";
          st.textContent = "⚠️ Input is empty. Paste your AIza... Gemini key first.";
          return;
        }
        keyInput.value = k;
        safeSet(BROWSER_KEY_STORE, k);
        flashBtn(explicitBtn, "Saved ✓");
        refreshLiveCoachVisibility();
      };

      document.getElementById("saveBrowserKeyBtn").onclick = () => saveKeyAction(document.getElementById("saveBrowserKeyBtn"));
      keyInput.addEventListener("input", () => {
        const v = keyInput.value.replace(/\s+/g, "").trim();
        if (v.length >= 25 && v.startsWith("AIza")) {
          safeSet(BROWSER_KEY_STORE, v);
          refreshLiveCoachVisibility();
        }
      });

      document.getElementById("toggleShowKeyBtn").onclick = () => {
        const showBtn = document.getElementById("toggleShowKeyBtn");
        if (keyInput.type === "password") {
          keyInput.type = "text";
          showBtn.textContent = "🙈 Hide";
        } else {
          keyInput.type = "password";
          showBtn.textContent = "👁️ Show";
        }
      };

      document.getElementById("clearBrowserKeyBtn").onclick = () => {
        safeDel(BROWSER_KEY_STORE);
        keyInput.value = "";
        flashBtn(document.getElementById("clearBrowserKeyBtn"), "Cleared");
        refreshLiveCoachVisibility();
      };

      const pTok = document.getElementById("phonicSessionToken");
      const pMin = document.getElementById("phonicMinterUrl");
      pTok.value = safeGet(PHONIC_TOKEN_STORE, "");
      pMin.value = safeGet(PHONIC_MINTER_STORE, "");
      document.getElementById("savePhonicBtn").onclick = () => {
        safeSet(PHONIC_TOKEN_STORE, pTok.value.trim());
        safeSet(PHONIC_MINTER_STORE, pMin.value.trim());
        flashBtn(document.getElementById("savePhonicBtn"), "Saved ✓");
        refreshLiveCoachVisibility();
      };
      document.getElementById("clearPhonicBtn").onclick = () => {
        safeDel(PHONIC_TOKEN_STORE);
        safeDel(PHONIC_MINTER_STORE);
        pTok.value = ""; pMin.value = "";
        refreshLiveCoachVisibility();
      };

      document.getElementById("speakPromptBtn").onclick = () => {
        const list = DATA.interview_scenarios || [];
        const sc = list[scenarioIdx % Math.max(1, list.length)];
        if (sc) speakLocal(sc.prompt);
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

      document.getElementById("startDrillBtn").onclick = () => { blitzActive = false; startSpeakingDrill(); };
      document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
      document.getElementById("stopBlitzBtn").onclick = () => { blitzActive = false; stopSpeakingDrill(); };
      document.getElementById("aiAnalyzeBtn").onclick = analyzeWithGemini38;
      document.getElementById("blitzRunBtn").onclick = startSixQuestionBlitz;
      document.getElementById("blitzAuditBtn").onclick = auditBlitzSession;

      document.getElementById("lite4gStartBtn").onclick = startLite4gSession;
      document.getElementById("lite4gTurnBtn").onclick = toggleLite4gTurn;
      document.getElementById("lite4gStopBtn").onclick = stopLite4gSession;
      document.getElementById("lite4gSendTextBtn").onclick = () => {
        const inp = document.getElementById("lite4gTextInput");
        const val = inp.value.trim();
        if (val) { inp.value = ""; sendLite4gToGemini(val, null); }
      };

      document.getElementById("liveConnectBtn").onclick = startNeuralLiveSession;
      document.getElementById("livePttBtn").onclick = toggleLivePushToTalk;
      document.getElementById("liveDisconnectBtn").onclick = closeLiveSession;

      renderScenario();
      renderSpeakingStats();
      renderAudioTracks();
      refreshLiveCoachVisibility();
    }

    function startSixQuestionBlitz() {
      blitzActive = true;
      blitzCount = 0;
      blitzNotes = [];
      document.getElementById("aiFeedbackBox").classList.add("hidden");
      refreshLiveCoachVisibility();
      startSpeakingDrill();
    }

    async function startSpeakingDrill() {
      const timerLine = document.getElementById("drillTimerLine");
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };

      startBtn.disabled = true;
      timerLine.textContent = blitzActive ? `Blitz Q${blitzCount + 1}/6 — Listen & speak immediately...` : "Asking question aloud (0 ms)...";

      await new Promise(resolve => speakLocal(sc.prompt, resolve));

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recChunks = [];
        lastAudioMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : (MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4");
        mediaRec = new MediaRecorder(stream, { mimeType: lastAudioMime });
        mediaRec.ondataavailable = e => { if (e.data.size > 0) recChunks.push(e.data); };
        mediaRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          if (meterRaf) cancelAnimationFrame(meterRaf);
          try { if (audioCtx) audioCtx.close(); } catch (e) {}
          document.getElementById("micMeter").style.width = "0%";
          lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
          lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
          const pb = document.getElementById("userPlayback");
          pb.src = URL.createObjectURL(lastAudioBlob);
          pb.classList.remove("hidden");

          const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s onset` : "no onset";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}).`;
          startBtn.disabled = false;
          stopBtn.classList.add("hidden");

          if (blitzNotes.length < 6 && (blitzActive || blitzCount > 0)) {
            blitzNotes.push({
              prompt: sc.prompt,
              title: sc.title,
              delay: lastStartDelaySec,
              duration: lastDurationSec,
              blob: lastAudioBlob
            });
            blitzCount++;
            if (blitzActive && blitzCount < Math.min(6, list.length)) {
              scenarioIdx++;
              renderScenario();
              setTimeout(() => startSpeakingDrill(), 300);
              return;
            }
            blitzActive = false;
            timerLine.textContent = `Rapid-Fire Blitz ended (${blitzNotes.length} clip(s) saved for audit).`;
          }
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
        document.getElementById("blitzRunBtn").classList.add("hidden");
        stopBtn.classList.remove("hidden");
        document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);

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
          timerLine.textContent = (blitzActive ? `Q${blitzCount + 1}/6 • ` : "") +
            `Speak ${elapsed}s` + (lastStartDelaySec !== null ? ` • Onset: ${lastStartDelaySec}s` : " • Listening...");
          meterRaf = requestAnimationFrame(tick);
        };
        tick();
      } catch (err) {
        timerLine.textContent = "Microphone error: " + err.message;
        startBtn.disabled = false;
        blitzActive = false;
        refreshLiveCoachVisibility();
      }
    }

    function stopSpeakingDrill() {
      if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
    }

    async function blobToBase64(blob) {
      const ab = await blob.arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(ab);
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }

    async function analyzeWithGemini38() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key || !lastAudioBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = "Auditing answer clarity & 5s initiation with gemini-3.8-flash...";
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % list.length];
      try {
        const b64 = await blobToBase64(lastAudioBlob);
        const prompt = `Evaluate this SBI PO candidate's spoken answer for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure (O-B-Q/P-R-E-P), (3) One sharper 2-sentence model opener.`;
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: lastAudioMime.split(";")[0], data: b64 } }] }]
          })
        });
        const data = await resp.json();
        box.textContent = (((data.candidates || [])[0] || {}).content || {}).parts?.[0]?.text || JSON.stringify(data);
      } catch (err) {
        box.textContent = "Audit failed: " + err.message;
      }
    }

    async function auditBlitzSession() {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key || !blitzNotes.length) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = `Uploading ${blitzNotes.length} compressed rapid-fire clips (~${Math.round(blitzNotes.reduce((a, b) => a + b.blob.size, 0)/1024)} KB) for 1-call SBI PO Panel Audit...`;
      try {
        const parts = [{
          text: "You are an SBI PO Interview Panelist auditing a Rapid-Fire Blitz. For each numbered question + audio clip, score Fluency/Onset, Banking/Logical sharpness, and give 1 better 2-sentence model reply:\n" +
            blitzNotes.map((n, i) => `Q${i+1}: ${n.prompt} (Onset: ${n.delay ?? "-"}s, Dur: ${n.duration}s)`).join("\n")
        }];
        for (const n of blitzNotes) {
          const b64 = await blobToBase64(n.blob);
          parts.push({ inlineData: { mimeType: lastAudioMime.split(";")[0], data: b64 } });
        }
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts }] })
        });
        const data = await resp.json();
        box.textContent = (((data.candidates || [])[0] || {}).content || {}).parts?.[0]?.text || JSON.stringify(data);
      } catch (err) {
        box.textContent = "Blitz audit failed: " + err.message;
      }
    }

    function startLite4gSession() {
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      lite4gActive = true;
      lite4gHistory = [];
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.textContent = `Panelist: ${sc.prompt}\n`;
      document.getElementById("lite4gFallbackRow").classList.remove("hidden");
      document.getElementById("drillTimerLine").textContent = "4G Lite Panelist active. Tap 'Speak Reply (4G Lite)' or type below.";
      speakLocal(sc.prompt);
      refreshLiveCoachVisibility();
    }

    function stopLite4gSession() {
      lite4gActive = false;
      try { if (speechRec) speechRec.stop(); } catch (e) {}
      try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch (e) {}
      try { window.speechSynthesis.cancel(); } catch (e) {}
      refreshLiveCoachVisibility();
    }

    function toggleLite4gTurn() {
      const btn = document.getElementById("lite4gTurnBtn");
      if (btn.dataset.listening === "1") {
        btn.dataset.listening = "0";
        btn.textContent = "🎙️ Speak Reply (4G Lite)";
        try { if (speechRec) speechRec.stop(); } catch (e) {}
        try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch (e) {}
        return;
      }

      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRec) {
        let finalTranscript = "";
        speechRec = new SpeechRec();
        speechRec.lang = "en-IN";
        speechRec.interimResults = true;
        speechRec.continuous = true;
        btn.dataset.listening = "1";
        btn.textContent = "⏹ Send Spoken Reply";
        document.getElementById("drillTimerLine").textContent = "Listening (4G text mode)... tap Send when finished.";

        speechRec.onresult = ev => {
          let txt = "";
          for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " ";
          finalTranscript = txt.trim();
          document.getElementById("drillTimerLine").textContent = "Heard: " + finalTranscript.slice(-90);
        };
        speechRec.onerror = ev => {
          btn.dataset.listening = "0";
          btn.textContent = "🎙️ Speak Reply (4G Lite)";
          document.getElementById("drillTimerLine").textContent = `Speech STT unavailable (${ev.error}) — recording compressed Opus audio (~25KB)...`;
          recordCompressedOpusForLite4g();
        };
        speechRec.onend = () => {
          btn.dataset.listening = "0";
          btn.textContent = "🎙️ Speak Reply (4G Lite)";
          if (finalTranscript.trim()) sendLite4gToGemini(finalTranscript.trim(), null);
        };
        try { speechRec.start(); return; } catch (e) {}
      }
      recordCompressedOpusForLite4g();
    }

    async function recordCompressedOpusForLite4g() {
      const btn = document.getElementById("lite4gTurnBtn");
      if (lite4gTurnRec && lite4gTurnRec.state === "recording") {
        lite4gTurnRec.stop();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
        lite4gTurnRec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 16000 });
        lite4gTurnRec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        lite4gTurnRec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          btn.dataset.listening = "0";
          btn.textContent = "🎙️ Speak Reply (4G Lite)";
          const blob = new Blob(chunks, { type: mime });
          sendLite4gToGemini(null, { blob, mime: mime.split(";")[0] });
        };
        lite4gTurnRec.start();
        btn.dataset.listening = "1";
        btn.textContent = "⏹ Send Audio (16kbps)";
        document.getElementById("drillTimerLine").textContent = "Recording 16kbps Opus... tap Send when done.";
      } catch (err) {
        document.getElementById("drillTimerLine").textContent = "Mic blocked: " + err.message + " (use text box below)";
      }
    }

    async function sendLite4gToGemini(userText, audioObj) {
      const key = safeGet(BROWSER_KEY_STORE, "").trim();
      if (!key) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      const t0 = performance.now();

      if (userText) {
        box.textContent += `\nYou: ${userText}\nPanelist: `;
        lite4gHistory.push({ role: "user", parts: [{ text: userText }] });
      } else if (audioObj) {
        box.textContent += `\nYou: [Voice turn ${(audioObj.blob.size/1024).toFixed(1)}KB]\nPanelist: `;
        const b64 = await blobToBase64(audioObj.blob);
        lite4gHistory.push({ role: "user", parts: [{ text: "Candidate spoken answer (transcribe internally if needed and respond):" }, { inlineData: { mimeType: audioObj.mime, data: b64 } }] });
      }
      lite4gHistory = lite4gHistory.slice(-6);

      const sysText = `You are a sharp SBI PO Rapid-Fire Interviewer. Active topic: ${sc.prompt}. Give 1 brief reaction on clarity/logic + immediately ask 1 crisp rapid-fire follow-up question (MAX 40 words total, plain conversational text).`;

      for (const model of ["gemini-3.8-flash-lite", "gemini-3.5-flash-lite", "gemini-3.8-flash"]) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: sysText }] },
                contents: lite4gHistory
              })
            }
          );
          if (!resp.ok) continue;

          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          let fullReply = "";
          let firstSpoken = false;
          let sentenceBuf = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            for (const ln of lines) {
              if (!ln.startsWith("data:")) continue;
              const jStr = ln.slice(5).trim();
              if (!jStr || jStr === "[DONE]") continue;
              try {
                const obj = JSON.parse(jStr);
                const chunk = obj.candidates?.[0]?.content?.parts?.[0]?.text || "";
                if (chunk) {
                  fullReply += chunk;
                  sentenceBuf += chunk;
                  box.textContent += chunk;
                  const matchSent = sentenceBuf.match(/^([\s\S]*?[.?!])\s+([\s\S]*)$/);
                  if (matchSent) {
                    if (!firstSpoken) {
                      firstSpoken = true;
                      const ms = Math.round(performance.now() - t0);
                      document.getElementById("drillTimerLine").textContent = `4G Lite replied in ${ms} ms (${model})`;
                      speakLocal(matchSent[1], null, true);
                    } else {
                      speakLocal(matchSent[1], null, false);
                    }
                    sentenceBuf = matchSent[2];
                  }
                }
              } catch (e) {}
            }
          }
          if (sentenceBuf.trim()) {
            speakLocal(sentenceBuf.trim(), null, !firstSpoken);
          }
          if (fullReply.trim()) {
            lite4gHistory.push({ role: "model", parts: [{ text: fullReply.trim() }] });
            box.textContent += "\n";
            return;
          }
        } catch (e) {}
      }
      box.textContent += "(4G Lite request failed — check API key or network)\n";
    }

    function ensurePlayCtx(sampleRate) {
      if (!playCtx || playCtx.state === "closed") {
        playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate });
        nextPlayTime = 0;
      }
      if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
      return playCtx;
    }

    function playPcmChunkStream(b64, sampleRate) {
      try {
        const ctx = ensurePlayCtx(sampleRate);
        const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const view = new DataView(raw.buffer);
        const samples = Math.floor(raw.byteLength / 2);
        const f32 = new Float32Array(samples);
        for (let i = 0; i < samples; i++) f32[i] = view.getInt16(i * 2, true) / 32768.0;
        const buf = ctx.createBuffer(1, samples, sampleRate);
        buf.copyToChannel(f32, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        const now = ctx.currentTime;
        if (nextPlayTime < now + 0.04) nextPlayTime = now + 0.06;
        src.start(nextPlayTime);
        nextPlayTime += buf.duration;
        activePlayNodes.push(src);
        src.onended = () => { activePlayNodes = activePlayNodes.filter(n => n !== src); };
      } catch (e) {}
    }

    function clearPlayQueue() {
      activePlayNodes.forEach(n => { try { n.stop(); } catch (e) {} });
      activePlayNodes = [];
      nextPlayTime = 0;
    }

    function downsampleFloat32(f32, srcRate, dstRate) {
      if (!srcRate || srcRate === dstRate) return f32;
      const ratio = srcRate / dstRate;
      const outLen = Math.max(1, Math.floor(f32.length / ratio));
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = f32[idx] || 0;
        const b = f32[Math.min(idx + 1, f32.length - 1)] || 0;
        out[i] = a + (b - a) * frac;
      }
      return out;
    }

    async function resolvePhonicToken() {
      const direct = safeGet(PHONIC_TOKEN_STORE, "").trim();
      if (direct) return direct;
      const minter = safeGet(PHONIC_MINTER_STORE, "").trim();
      if (!minter) return "";
      const resp = await fetch(minter, { method: "POST" });
      const data = await resp.json();
      return data.session_token || data.token || "";
    }

    async function startNeuralLiveSession() {
      const mode = document.getElementById("coachModeSelect").value;
      const box = document.getElementById("aiFeedbackBox");
      const status = document.getElementById("drillTimerLine");
      const list = DATA.interview_scenarios || [];
      const sc = list[scenarioIdx % Math.max(1, list.length)];
      const initMode = document.getElementById("initiationToggle").checked;

      box.classList.remove("hidden");
      liveEngine = mode;
      livePttMuted = true;

      try {
        if (mode === "phonic-11") {
          const tok = await resolvePhonicToken();
          if (!tok) { box.textContent = "Missing Phonic session_token (or minter URL)."; return; }
          box.textContent = "Connecting to Phonic 1.1 (pcm_8000, push-to-talk)...";
          liveWs = new WebSocket(`wss://api.phonic.ai/v1/sts/ws?session_token=${encodeURIComponent(tok)}`);
          liveWs.onopen = async () => {
            liveWs.send(JSON.stringify({
              type: "config",
              model: "phonic-1.1",
              input_format: "pcm_8000",
              output_format: "pcm_8000",
              push_to_talk: true,
              system_prompt: `You are an SBI PO Interview panelist & communication coach. Open briefly with this prompt and evaluate clarity, hesitation, and structure in 1-2 crisp sentences: ${sc.prompt}`
            }));
            await initMicStreamer(8000);
            box.textContent = "Phonic 1.1 connected! Tap Push-to-Talk to speak.";
            refreshLiveCoachVisibility();
          };
          liveWs.onmessage = async ev => {
            const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
            if (msg.type === "audio_chunk" && msg.audio) {
              playPcmChunkStream(msg.audio, 8000);
              if (msg.text) box.textContent += msg.text;
            } else if (msg.type === "user_finished_speaking") {
              status.textContent = "Phonic 1.1 responding...";
            } else if (msg.type === "assistant_finished_speaking") {
              box.textContent += "\n";
              status.textContent = "Your turn — tap Push-to-Talk.";
            } else if (msg.type === "interrupted") {
              clearPlayQueue();
            } else if (msg.type === "error") {
              box.textContent += `\nPhonic error: ${JSON.stringify(msg)}`;
            }
          };
        } else {
          const key = safeGet(BROWSER_KEY_STORE, "").trim();
          if (!key) return;
          box.textContent = `Connecting to gemini-4-live (v1beta, thinking=${initMode ? "MINIMAL" : "MEDIUM"})...`;
          liveWs = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`);
          liveWs.onopen = async () => {
            liveWs.send(JSON.stringify({
              setup: {
                model: "models/gemini-4-live",
                generationConfig: {
                  responseModalities: ["AUDIO"],
                  thinkingConfig: { thinkingLevel: initMode ? "MINIMAL" : "MEDIUM" }
                },
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    disabled: false,
                    endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
                    silenceDurationMs: initMode ? 350 : 600
                  }
                },
                contextWindowCompression: { slidingWindow: {} },
                systemInstruction: {
                  parts: [{
                    text: `You are an SBI PO Rapid-Fire Interviewer & coach. Prompt: ${sc.prompt}. Wait for the candidate to speak first, then give sharp 1-2 sentence feedback + rapid follow-up.`
                  }]
                }
              }
            }));
            await initMicStreamer(16000);
            box.textContent = "Gemini 4 Live ready! Tap Push-to-Talk to speak.";
            refreshLiveCoachVisibility();
          };
          liveWs.onmessage = async ev => {
            const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
            if (msg.serverContent?.interrupted) clearPlayQueue();
            const parts = msg.serverContent?.modelTurn?.parts || [];
            for (const p of parts) {
              if (p.inlineData?.data) playPcmChunkStream(p.inlineData.data, 24000);
              if (p.text) box.textContent += p.text;
            }
            const istat = msg.serverContent?.interactionStatus;
            if (istat === "IDLE" || (!istat && msg.serverContent?.turnComplete)) {
              status.textContent = "Your turn — tap Push-to-Talk.";
            } else if (istat && istat !== "IDLE") {
              status.textContent = `Gemini 4 Live (${istat})...`;
            }
          };
        }
        liveWs.onerror = () => { box.textContent += "\nWebSocket error (check network/key/token)."; };
        liveWs.onclose = () => closeLiveSession();
      } catch (err) {
        box.textContent = "Connection error: " + err.message;
        closeLiveSession();
      }
    }

    async function initMicStreamer(targetSampleRate) {
      liveMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveStreamCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: targetSampleRate });
      const actualRate = liveStreamCtx.sampleRate || targetSampleRate;
      liveStreamSrc = liveStreamCtx.createMediaStreamSource(liveMicStream);
      liveStreamProc = liveStreamCtx.createScriptProcessor(4096, 1, 1);
      liveStreamSrc.connect(liveStreamProc);
      liveStreamProc.connect(liveStreamCtx.destination);

      liveStreamProc.onaudioprocess = e => {
        if (livePttMuted || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
        const rawF32 = e.inputBuffer.getChannelData(0);
        const f32 = downsampleFloat32(rawF32, actualRate, targetSampleRate);
        const i16 = new Int16Array(f32.length);
        let peak = 0;
        for (let i = 0; i < f32.length; i++) {
          const s = Math.max(-1, Math.min(1, f32[i]));
          peak = Math.max(peak, Math.abs(s));
          i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        document.getElementById("micMeter").style.width = Math.min(100, Math.round(peak * 180)) + "%";
        const u8 = new Uint8Array(i16.buffer);
        let bin = "";
        for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
        const b64 = btoa(bin);

        if (liveEngine === "phonic-11") {
          liveWs.send(JSON.stringify({ type: "audio_chunk", audio: b64 }));
        } else {
          liveWs.send(JSON.stringify({
            realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } }
          }));
        }
      };
    }

    function toggleLivePushToTalk() {
      const btn = document.getElementById("livePttBtn");
      const status = document.getElementById("drillTimerLine");
      if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;

      if (livePttMuted) {
        clearPlayQueue();
        livePttMuted = false;
        btn.textContent = "⏹ Done Speaking (Send)";
        status.textContent = "Streaming live audio... tap Done when finished.";
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "unmute" }));
      } else {
        livePttMuted = true;
        document.getElementById("micMeter").style.width = "0%";
        btn.textContent = "🎙️ Push-to-Talk (Speak)";
        status.textContent = "Waiting for reply...";
        if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "mute" }));
        else liveWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      }
    }

    function closeLiveSession() {
      livePttMuted = true;
      clearPlayQueue();
      try { if (liveStreamProc) liveStreamProc.disconnect(); } catch (e) {}
      try { if (liveStreamSrc) liveStreamSrc.disconnect(); } catch (e) {}
      try { if (liveMicStream) liveMicStream.getTracks().forEach(t => t.stop()); } catch (e) {}
      try { if (liveStreamCtx) liveStreamCtx.close(); } catch (e) {}
      liveStreamProc = liveStreamSrc = liveMicStream = liveStreamCtx = null;
      if (liveWs) { try { liveWs.close(); } catch (e) {} liveWs = null; }
      document.getElementById("micMeter").style.width = "0%";
      refreshLiveCoachVisibility();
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

    function getSelectedUrls() {
      const urls = [];
      DATA.packs.forEach(p => {
        if (!selectedPacks.has(p.name)) return;
        if (p.urls.length > MAX_URLS && p.index_urls && p.index_urls.length) urls.push(...p.index_urls);
        else urls.push(...p.urls);
      });
      selectedExtraUrls.forEach(u => urls.push(u));
      return Array.from(new Set(urls));
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      const urls = getSelectedUrls();
      if (!selectedPacks.size && !selectedExtraUrls.size) { bar.classList.remove("show"); return; }
      bar.classList.add("show");
      info.className = "bar-info" + (urls.length > MAX_URLS ? " over" : "");
      info.textContent = urls.length > MAX_URLS
        ? `${urls.length} URLs (over ${MAX_URLS}-URL limit!)`
        : `${urls.length} / ${MAX_URLS} URLs selected`;
    }

    function clearMix() { selectedPacks.clear(); selectedExtraUrls.clear(); renderList(); renderDocSearch(); updateMixBar(); }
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
    sidx_shards: list[dict],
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
        "sidx_shards": [
            {
                "id": sh.get("id", ""),
                "label": sh["label"],
                "range": sh["range"],
                "kb": sh["kb"],
                "url": sh["url"],
            }
            for sh in sidx_shards
        ],
    }
    safe_json = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)
    (OUT_DIR / "packs.html").write_text(html_out, encoding="utf-8")
    Path("index.html").write_text(html_out, encoding="utf-8")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for d in (COLD_DIR, TOPICS_DIR, PACKS_DIR, SEMANTIC_DIR, SIDX_DIR):
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True, exist_ok=True)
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
    distilled_by_topic: dict[tuple[str, str], list[dict]] = defaultdict(list)
    distilled_topic_labels: dict[tuple[str, str], str] = {}
    raw_sources_by_topic: dict[tuple[str, str], list[dict]] = defaultdict(list)
    topic_mastery_keys: set[tuple[str, str]] = set()
    kb_pattern_meta: dict[str, tuple[str, int]] = {}
    all_raw_items: list[dict] = []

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
        source_subject: str | None = None,
    ) -> None:
        auto_packs.setdefault(pack_name, []).append(item)
        auto_pack_meta[pack_name] = {
            "kind": kind,
            "title": title,
            "subject": subj_slug,
            "subject_slug": subj_slug,
            "source_subject": source_subject or subj_slug,
            "subject_label": subj_label,
            "sort_key": sort_key,
        }
        subject_seen[subj_slug] = subj_label

    # 1. Distilled knowledge cards & pre-cached KB examiner-pattern cards
    if Path("distilled").exists():
        for path in sorted(Path("distilled").rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS or path.name.startswith("."):
                continue
            raw_text = path.read_text(encoding="utf-8", errors="ignore").strip()
            if not raw_text:
                continue

            source_m = re.search(r"<!--\s*source-(?:path|segment):\s*([^|\n>]+)", raw_text)
            src_rel = source_m.group(1).strip() if source_m else ""
            ch_m = re.search(r"\|\s*chapter:\s*(\d+)", raw_text)
            ch_num_meta = int(ch_m.group(1)) if ch_m else 0
            is_kb_pat = "pattern-analysis" in raw_text[:400]

            clean_body = re.sub(r"<!--\s*source-(?:path|segment):[^>]+-->\s*", "", raw_text)
            clean_body = re.sub(
                rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                "\n",
                clean_body,
            ).strip()
            info = extract_doc_info(path, clean_body, fallback_title=path.stem)
            rel_parts = path.relative_to("distilled").parts

            if len(rel_parts) >= 2 and rel_parts[0] == "kb":
                if src_rel.startswith(("kb/", "chats/")) and len(Path(src_rel).parts) >= 3:
                    subj_slug, subj_label = normalize_subject(Path(src_rel).parts[1], "general-awareness")
                else:
                    subj_slug, subj_label = "general-awareness", "General Awareness"
                cr_ts = git_created.get(path, path.stat().st_mtime)
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "part_idx": 0,
                    "created_ts": cr_ts,
                    "source_subject": subj_slug,
                    "topic_slug": "kb-patterns",
                    "topic_label": "KB Examiner Patterns",
                    "title": info["title"],
                    "chapter_num": ch_num_meta,
                    "chapter_name": info["title"],
                    "is_kb_pattern": is_kb_pat,
                    "updated_date": info["updated_date"] or TODAY,
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "bold_terms": info["bold_terms"],
                    "preview": info["preview"],
                    "body_bytes": utf8_len(clean_body),
                }
                if is_kb_pat and src_rel and ch_num_meta > 0:
                    kb_pattern_meta[path.as_posix()] = (src_rel, ch_num_meta)
                add_to_pack(
                    "distilled-kb-patterns",
                    item,
                    "distilled",
                    "KB Examiner Pattern Analyses (Pre-Cached)",
                    "distilled",
                    "Distilled",
                    "00-distilled-00a-kb",
                    source_subject=subj_slug,
                )
                add_to_pack(
                    "distilled-all",
                    item,
                    "distilled",
                    "All Distilled Knowledge (All Subjects)",
                    "distilled",
                    "Distilled",
                    "00-distilled-00",
                    source_subject="distilled",
                )
                continue

            subj_slug, subj_label = normalize_subject(rel_parts[0], "miscellaneous") if len(rel_parts) >= 2 else ("miscellaneous", "Miscellaneous")
            cr_ts = git_created.get(Path(src_rel), git_created.get(path, path.stat().st_mtime)) if src_rel else git_created.get(path, path.stat().st_mtime)
            t_slug, t_label = extract_topic_stem(Path(src_rel) if src_rel else path, info["title"], "chats" if src_rel else "distilled")

            item = {
                "path": path,
                "body": clean_body,
                "part_label": "",
                "part_idx": 0,
                "created_ts": cr_ts,
                "source_subject": subj_slug,
                "topic_slug": t_slug,
                "topic_label": t_label,
                "title": info["title"],
                "updated_date": info["updated_date"],
                "prompts": info["prompts"],
                "sections": info["sections"],
                "bold_terms": info["bold_terms"],
                "preview": info["preview"],
                "body_bytes": utf8_len(clean_body),
            }
            if src_rel and " - Part " not in path.stem:
                distilled_by_source[src_rel] = item
            distilled_by_topic[(subj_slug, t_slug)].append(item)
            distilled_topic_labels[(subj_slug, t_slug)] = t_label

            add_to_pack(
                "distilled-all",
                item,
                "distilled",
                "All Distilled Knowledge (All Subjects)",
                "distilled",
                "Distilled",
                "00-distilled-00",
                source_subject="distilled",
            )
            add_to_pack(
                f"distilled-{subj_slug}",
                item,
                "distilled",
                f"Distilled — {subj_label}",
                "distilled",
                "Distilled",
                f"00-distilled-01-{subj_slug}",
                source_subject=subj_slug,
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

            if is_topic_mastery:
                subj_slug, t_slug, t_label = parse_topic_mastery_stem(path.stem)
                _, subj_label = normalize_subject(subj_slug)
            elif len(parts) > 2:
                subj_slug, subj_label = normalize_subject(parts[1], "general-awareness" if parts[0] == "kb" else "miscellaneous")
                t_slug, t_label = extract_topic_stem(path, info["title"], folder)
            elif parts[0] == "kb":
                subj_slug, subj_label = "general-awareness", "General Awareness"
                t_slug, t_label = extract_topic_stem(path, info["title"], folder)
            else:
                subj_slug, subj_label = "miscellaneous", "Miscellaneous"
                t_slug, t_label = extract_topic_stem(path, info["title"], folder)

            sort_d = info["updated_date"] or recent_dates.get(path) or date.min
            cr_ts = git_created.get(path, path.stat().st_mtime)

            if (
                not is_hot
                and not is_topic_mastery
                and (info["updated_date"] or path in recent_dates)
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

            if not is_hot and known_chapters:
                doc_items = []
                ch_chunks = split_compendium_by_chapters(compacted_body, MAX_PART_BYTES - 900, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_text = ch["text"]
                    ch_info = extract_doc_info(path, part_text, fallback_title=info["title"], known_chapters=known_chapters)
                    doc_items.append({
                        "path": path,
                        "body": part_text,
                        "part_label": f"[Part {idx}/{total_parts} · {ch['title']}]",
                        "part_idx": idx,
                        "created_ts": cr_ts,
                        "source_subject": subj_slug,
                        "topic_slug": t_slug,
                        "topic_label": t_label,
                        "title": info["title"],
                        "updated_date": info["updated_date"],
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
                chunks = split_plain_large_body(compacted_body, MAX_PART_BYTES - 900)
                total_parts = len(chunks)
                doc_items = []
                for idx, chunk in enumerate(chunks, start=1):
                    c_info = info if total_parts == 1 else extract_doc_info(path, chunk, fallback_title=info["title"])
                    doc_items.append({
                        "path": path,
                        "body": chunk,
                        "part_label": f"[Part {idx}/{total_parts}]" if total_parts > 1 else "",
                        "part_idx": idx,
                        "created_ts": cr_ts,
                        "source_subject": subj_slug,
                        "topic_slug": t_slug,
                        "topic_label": t_label,
                        "title": info["title"],
                        "updated_date": info["updated_date"] or (TODAY if is_topic_mastery else None),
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
                pname = f"mastery-{subj_slug}-{t_slug}"[:55].strip("-")
                topic_mastery_keys.add((subj_slug, t_slug))
                for it in doc_items:
                    add_to_pack(
                        pname,
                        it,
                        "topic_rollup",
                        f"{subj_label} -> {t_label} (Cognitive Mastery Profile)",
                        subj_slug,
                        subj_label,
                        f"{rank}-{subj_slug}-000-{t_slug}",
                        source_subject=subj_slug,
                    )
                continue

            all_raw_items.extend(doc_items)
            if not known_chapters and parts[0] == "chats":
                raw_sources_by_topic[(subj_slug, t_slug)].append({
                    "rel_path": path.as_posix(),
                    "created_ts": cr_ts,
                    "title": info["title"],
                })

            if len(parts) > 2:
                group_key = f"{subj_slug}-{sanitize_slug(parts[2])}" if len(parts) > 3 else subj_slug
            elif parts[0] == "kb":
                group_key = f"kb-{sanitize_slug(path.stem)[:28]}"
            else:
                group_key = f"{parts[0]}-{sanitize_slug(path.stem)[:28]}"
            cold_groups.setdefault(group_key, []).extend(doc_items)

            rank = subject_rank_prefix(subj_slug)
            if known_chapters:
                book_prefix = sanitize_slug(path.stem)[:14]
                chapters_grouped: dict[tuple[int, str], list[dict]] = defaultdict(list)
                for it in doc_items:
                    chapters_grouped[(it.get("chapter_num", 0), it.get("chapter_name", "Overview"))].append(it)
                for (c_num, c_name), c_items in chapters_grouped.items():
                    c_slug = make_chapter_slug(c_num, c_name) if c_num > 0 else "ch00-toc"
                    c_title = f"{c_num}. {c_name}" if c_num > 0 else "Table of Contents"
                    sub_pack = f"{book_prefix}-{c_slug}"
                    for it in c_items:
                        add_to_pack(
                            sub_pack,
                            it,
                            "subtopic",
                            f"{subj_label} -> {info['title']} -> {c_title}",
                            subj_slug,
                            subj_label,
                            f"{rank}-{subj_slug}-02-{book_prefix}-{c_num:02d}",
                        )
            else:
                if len(doc_items) <= MEGA_SESSION_RAW_PARTS:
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
                if len(parts) > 3:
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
                elif len(doc_items) > 1 or body_bytes > MAX_PART_BYTES:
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

    # 3. Fallback concatenated Topic Distilled Rollup ONLY if precache.py hasn't built core/topic-mastery/ yet
    topic_rollup_names: dict[tuple[str, str], str] = {}
    for (subj_slug, t_slug) in topic_mastery_keys:
        topic_rollup_names[(subj_slug, t_slug)] = f"mastery-{subj_slug}-{t_slug}"[:55].strip("-")

    for (subj_slug, t_slug), d_items in distilled_by_topic.items():
        if subj_slug in EXCLUDED_HOT_SUBJECTS or (subj_slug, t_slug) in topic_mastery_keys:
            continue
        raw_count = len(raw_sources_by_topic.get((subj_slug, t_slug), []))
        if len(d_items) >= 2 or raw_count >= 2:
            t_label = distilled_topic_labels.get((subj_slug, t_slug), prettify_label(t_slug))
            rollup_name = f"topic-{subj_slug}-{t_slug}-distilled"[:55].strip("-")
            topic_rollup_names[(subj_slug, t_slug)] = rollup_name
            rank = subject_rank_prefix(subj_slug)
            _, subj_label = normalize_subject(subj_slug)
            for it in d_items:
                add_to_pack(
                    rollup_name,
                    it,
                    "topic_rollup",
                    f"{subj_label} -> {t_label} (All Sessions Distilled)",
                    subj_slug,
                    subj_label,
                    f"{rank}-{subj_slug}-00a-{t_slug}",
                    source_subject=subj_slug,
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
                "source_subject": "custom",
                "subject_label": "Custom Combos",
                "sort_key": f"99-{pname}",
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
        p_urls = doc_to_pack_urls.get(pat_rel, [])
        if p_urls:
            kb_pattern_by_doc_ch[(src_rel, ch_n)] = p_urls[0]

    distilled_pack_urls_by_doc: dict[str, str] = {}
    for src_rel, d_item in distilled_by_source.items():
        d_path_str = d_item["path"].as_posix()
        d_recs = part_records_by_doc.get(d_path_str, [])
        pref = [r["url"] for r in d_recs if r.get("kind") == "topic_rollup"] or [
            r["url"] for r in d_recs if r.get("pack_name", "").startswith("distilled-") and r["pack_name"] != "distilled-all"
        ]
        if pref:
            distilled_pack_urls_by_doc[src_rel] = pref[0]

    inject_links_into_distilled(graph, doc_to_pack_urls, part_records_by_doc)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, part_records_by_doc, journal)

    index_units = build_index_units(
        all_pack_part_records, journal, graph, hot_core_urls, semantic_clusters
    )
    sidx_root_url, sidx_shards = build_sidx(
        index_units, hot_core_urls, semantic_clusters, pack_index_urls, distilled_pack_urls_by_doc
    )

    doc_to_cold_urls = write_2level_llms_index(
        cold_groups,
        hot_core_urls,
        graph,
        doc_to_pack_urls,
        part_records_by_doc,
        semantic_clusters,
        sidx_root_url,
    )

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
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

    topic_resume_map: dict[str, list[str]] = {}
    for (subj_slug, t_slug), rollup_name in topic_rollup_names.items():
        raw_srcs = sorted(
            raw_sources_by_topic.get((subj_slug, t_slug), []),
            key=lambda x: (x["created_ts"], x["rel_path"]),
        )
        tail_urls: list[str] = []
        if raw_srcs:
            latest_rel = raw_srcs[-1]["rel_path"]
            lat_recs = sorted(
                part_records_by_doc.get(latest_rel, []),
                key=lambda r: (r["kind"] != "subtopic", r.get("part_idx", 1)),
            )
            lat_urls_dedup = list(dict.fromkeys(r["url"] for r in lat_recs))
            tail_urls = lat_urls_dedup[-2:]

        tm_raw_rel = f"core/topic-mastery/{subj_slug}-{t_slug}.md"
        sister_urls: list[str] = []
        for nb in (graph.get("neighbors", {}).get(tm_raw_rel) or [])[:2]:
            if nb.get("doc_type") == "topic_mastery" and nb.get("score", 0) >= 0.72:
                u_nb = resolve_pack_url(nb["doc_id"], "", "", doc_to_pack_urls, part_records_by_doc)
                if u_nb:
                    sister_urls.append(u_nb)
                    break

        r_urls = list(dict.fromkeys(hot_core_urls[:1] + pack_urls.get(rollup_name, [])[:2] + tail_urls + sister_urls))
        topic_resume_map[rollup_name] = r_urls[:6]

    packs_payload = []
    for pname in sorted_pack_names:
        meta = auto_pack_meta[pname]
        items = auto_packs[pname]
        total_kb = sum(utf8_len(it["body"]) for it in items) / 1024.0
        files = sorted({it["path"].as_posix() for it in items})
        file_titles = list(dict.fromkeys(it.get("title", it["path"].stem) for it in sort_items_oldest_first(items)))
        packs_payload.append({
            "name": pname,
            "title": meta["title"],
            "kind": meta["kind"],
            "subject": meta["subject_slug"],
            "source_subject": meta.get("source_subject", meta["subject_slug"]),
            "subject_label": meta["subject_label"],
            "urls": pack_urls[pname],
            "index_urls": pack_index_urls.get(pname, []),
            "resume_urls": topic_resume_map.get(pname, []),
            "related": pack_related_urls.get(pname, []),
            "kb": total_kb,
            "files": files,
            "file_titles": file_titles,
        })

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
        "sidx_root": sidx_root_url,
        "core_plus_recent": hot_core_urls + [f"{RAW_BASE}/_ai_bundles/hot-recent.md"],
        "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
        "llms_semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "llms_mentor": f"{RAW_BASE}/_ai_bundles/packs/distilled/distilled-all-p1.md"
        if "distilled-all" in pack_urls
        else hot_core_urls[0],
    }

    build_search_index(index_units, graph, doc_to_pack_urls, part_records_by_doc, kb_pattern_by_doc_ch)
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
        sidx_shards,
    )
    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built <=30KB synchronized bundles: {len(packs_payload)} packs, "
        f"{len(index_units)} searchable units, {len(sidx_shards)} catalog(s), "
        f"{len(topic_resume_map)} resume-ready topics, {len(kb_pattern_meta)} KB pattern docs, "
        f"{len(semantic_clusters)} semantic clusters, {len(audio_manifest.get('tracks', []))} audio tracks."
    )


if __name__ == "__main__":
    main()
