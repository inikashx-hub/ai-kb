"""Shared markdown parsing, TOC/chapter splitting, question extraction, and search tokenization."""

import re

SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

_GENERIC_Q_HEADING_RE = re.compile(
    r"^#{2,3}\s+(?:"
    r"User|Model|Other|Summary|TL;DR|Conclusion|Table of Contents|"
    r"Included Topic Chapters|Key Takeaways(?:\s*&\s*Formulas)?|"
    r"Key Concepts,\s*Rules(?:\s*&\s*Formulas)?|"
    r"Final Working Code\s*/\s*Config\s*/\s*Decisions(?:\s+ONLY)?|"
    r"Gotchas(?:\s*&\s*Pitfalls)?|Semantically Related URLs.*|Related"
    r")\b",
    re.IGNORECASE,
)

_SEARCH_SPECIAL_RE = re.compile(
    r"(?:₹|rs\.?\s*|\$)(?P<curr>\d{1,8}(?:\.\d+)?)"
    r"|(?P<time>\b\d{1,2}:\d{2}:\d{2}\b)"
    r"|(?P<ratio>\b\d{1,5}:\d{1,5}\b)"
    r"|(?P<frac>\b\d{1,5}/\d{1,5}\b)"
    r"|(?P<pct>\b\d{1,6}(?:\.\d+)?%)"
    r"|(?P<word>[a-z0-9][a-z0-9_.\-%]*)",
    re.IGNORECASE,
)


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8", errors="replace"))


def smart_truncate(text: str, max_len: int = 110) -> str:
    s = " ".join(str(text or "").split())
    if len(s) <= max_len:
        return s
    cut = s[: max_len - 1]
    sp = cut.rfind(" ")
    if sp >= int(max_len * 0.55):
        cut = cut[:sp]
    return cut.rstrip(" .,:;-") + "…"


def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())


def strip_distiller_comments(text: str) -> str:
    """Remove distiller/tracker HTML metadata comments and legacy SEMANTIC_LINKS blocks."""
    s = str(text or "")
    s = re.sub(
        rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
        "\n",
        s,
    )
    s = re.sub(r"<!--[\s\S]*?-->\s*", "", s)
    return s.strip()


def strip_source_url_noise(text: str) -> str:
    """Strip GitHub raw URLs and distiller engine metadata banners before search indexing."""
    s = strip_distiller_comments(text)
    s = re.sub(r"\(\s*\[raw\]\(https?://[^)]+\)\s*\)", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\[raw\]\(https?://[^)]+\)", "", s, flags=re.IGNORECASE)
    s = re.sub(r"https?://raw\.githubusercontent\.com/\S+", "", s, flags=re.IGNORECASE)
    s = re.sub(r"https?://github\.com/\S+", "", s, flags=re.IGNORECASE)
    s = re.sub(
        r"(?mi)^[-*>\s]*\*\*(?:Source|Engine|Exam/Subj/Topic):\*\*.*$",
        "",
        s,
    )
    return s


def normalize_comma_numbers(text: str) -> str:
    return re.sub(r"\b\d{1,3}(?:,\d{2})*,\d{3}\b", lambda m: m.group(0).replace(",", ""), text)


def _isolate_toc_region(body: str) -> str:
    head = body[:32_000]
    m_start = re.search(r"(?im)^.*\b(?:table of contents|included topic chapters)\b.*$", head)
    region = head[m_start.end():] if m_start else head
    m_qa = re.search(r"(?im)(?:\bAnswer\s*:|^#{1,4}\s*(?:Q\.?\s*1\b|Chapter\s+1\b))", region)
    if m_start and m_qa:
        region = region[: m_qa.start()]
    elif not m_start:
        m_ans = re.search(r"(?im)\bAnswer\s*:", region)
        if m_ans:
            region = region[: m_ans.start()]
    return region[:28_000]


def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    toc_region = _isolate_toc_region(body)
    chunks: list[str] = []
    for line in toc_region.splitlines():
        for part in re.split(r"\s*\|\s*| {2,}|\t+", line):
            s = part.strip()
            if s:
                chunks.append(s)

    raw: list[tuple[str, str]] = []
    toc_item_re = re.compile(
        r"^(0?[1-9]\d{0,2})\.\s+([A-Z][A-Za-z0-9&,'/():–\-* ]{2,88}?)(?:\s*\(\d+(?:\s*Qs?)?\)|\s*/\s*\d+\s*Qs.*)?$"
    )
    for chunk in chunks:
        sub_chunks = re.split(r"(?<=\S)\s+(?=\d{1,3}\.\s+[A-Z*])", chunk)
        for sub in sub_chunks:
            sub_clean = strip_md_noise(sub)
            m_it = toc_item_re.match(sub_clean)
            if m_it:
                raw.append((m_it.group(1), m_it.group(2)))

    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.replace("**", "").split()).strip(" .:-|")
        low = clean.lower()
        if (
            len(clean) >= 3
            and "answer:" not in low
            and "?" not in clean
            and " exam " not in low
            and not re.match(r"^(?:which|what|who|when|where|why|how|name|find)\b", low)
        ):
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    stripped = line.strip()
    is_heading = stripped.startswith("#") or (
        len(stripped) >= 4 and stripped.startswith("**") and stripped.endswith("**")
    )
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 140:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None
    if re.match(r"^(?:Q\d+|\d{1,4}\))", cleaned, re.IGNORECASE):
        return None

    hits = []
    suffix = r"(?:\s*(?:\(\d+(?:\s*Qs?)?\)|[/\-–—|:]\s*\d+\s*Qs?.*|\d+\s*Qs?(?:\s+p\.\s*\d+)?))?$"
    for num, ch_name in known_chapters:
        esc = re.escape(ch_name)
        pat_numbered = rf"^(?:chapter\s+)?0?{num}[.:\-–]\s+{esc}{suffix}"
        pat_exact = rf"^{esc}{suffix}"
        if re.match(pat_numbered, cleaned, re.IGNORECASE) or (
            (is_heading or len(cleaned) <= len(ch_name) + 28)
            and re.match(pat_exact, cleaned, re.IGNORECASE)
        ):
            hits.append((num, f"{num}. {ch_name}", ch_name))
    return hits[0] if len(hits) == 1 else None


def tokenize_search_terms(
    text: str,
    stopwords: set[str] | tuple[str, ...] = (),
    short_whitelist: set[str] | tuple[str, ...] = (),
) -> list[str]:
    clean = strip_source_url_noise(text)
    norm = normalize_comma_numbers(clean.lower())
    out: list[str] = []
    for m in _SEARCH_SPECIAL_RE.finditer(norm):
        if m.group("time"):
            continue
        if m.group("curr"):
            cnum = m.group("curr").strip(".")
            if cnum:
                out.append(f"rs{cnum}"[:32])
                if len(cnum) >= 2:
                    out.append(cnum[:32])
            continue
        tok = (m.group("ratio") or m.group("frac") or m.group("pct") or m.group("word") or "").strip("_.-")
        if not tok:
            continue
        if tok.isdigit() and len(tok) == 1:
            continue
        if len(tok) < 3 and not any(ch.isdigit() for ch in tok) and tok not in short_whitelist:
            continue
        if tok in stopwords:
            continue
        if len(tok) >= 16 and re.fullmatch(r"[0-9a-f]{16,}", tok):
            continue
        out.append(tok[:32])
    return out


def extract_all_user_questions_from_chunk(chunk_text: str) -> list[str]:
    """Extract compact Q&A fingerprints of ## User turns, Q# items, numbered Qs (+ Answer), and rule headings."""
    lines = chunk_text.splitlines()
    in_fence = False
    fence_char = ""
    fence_len = 0
    questions: list[str] = []
    seen_q: set[str] = set()
    max_items = 260
    i = 0
    while i < len(lines) and len(questions) < max_items:
        ln = lines[i]
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
                i += 1
                continue
            if re.match(r"^##\s+User\s*$", ln):
                j = i + 1
                buf = []
                while j < len(lines) and not re.match(r"^(---|##\s+(Model|User|Other)\b|#{1,3}\s+)", lines[j].strip()):
                    s = lines[j].strip()
                    if s and not s.startswith("[Attachment:") and not s.startswith("<!--"):
                        buf.append(strip_md_noise(s))
                        if len(" ".join(buf)) >= 145:
                            break
                    j += 1
                q_str = smart_truncate(" ".join(buf), 135)
                if q_str and q_str not in seen_q:
                    seen_q.add(q_str)
                    questions.append(q_str)
            else:
                stripped = ln.strip()
                unbolded = re.sub(r"^(?:\*\*|[-*+]\s+)+", "", stripped)
                is_q_item = bool(re.match(r"^(?:#+\s*)?Q\d{1,4}[.):]\s+\S", unbolded, re.IGNORECASE))
                is_heading_item = bool(re.match(r"^#{2,3}\s+(?:\d{1,3}[.)]\s+|\S)", stripped)) and not _GENERIC_Q_HEADING_RE.match(stripped)

                nxt_non_blank = ""
                is_num_candidate = bool(re.match(r"^\d{1,4}[.)]\s+\S", unbolded)) and (
                    ln.startswith(("0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "**"))
                    or stripped.startswith("- **")
                )
                if is_num_candidate:
                    for k in range(i + 1, min(len(lines), i + 5)):
                        ns = lines[k].strip()
                        if not ns:
                            continue
                        ns_unb = re.sub(r"^(?:\*\*|[-*+]\s+)+", "", ns)
                        if re.match(r"^(?:---|\d{1,4}[.)]\s+|#{1,3}\s+|##\s+(?:User|Model|Other)\b)", ns_unb):
                            break
                        nxt_non_blank = ns
                        break
                is_top_numbered_q = is_num_candidate and (
                    "?" in stripped
                    or "answer" in nxt_non_blank.lower()
                    or (bool(re.match(r"^\d{1,4}[.)]\s+\S", ln.strip())) and len(stripped) >= 24)
                )

                if is_q_item or is_heading_item or is_top_numbered_q:
                    q_base = smart_truncate(strip_md_noise(ln), 135)
                    ans_suffix = ""
                    if is_q_item or is_top_numbered_q:
                        for k in range(i + 1, min(len(lines), i + 5)):
                            ns = lines[k].strip()
                            if not ns:
                                continue
                            ns_unb = re.sub(r"^(?:\*\*|[-*+]\s+)+", "", ns)
                            if re.match(r"^(?:---|\d{1,4}[.)]\s+|#{1,3}\s+|##\s+(?:User|Model|Other)\b)", ns_unb):
                                break
                            ns_clean = strip_md_noise(ns)
                            m_ans = re.match(r"^(?:Answer|Ans)\s*[:\-]\s*(.+)$", ns_clean, re.IGNORECASE)
                            if m_ans:
                                ans_clean = smart_truncate(m_ans.group(1), 65)
                                if ans_clean:
                                    ans_suffix = f" → {ans_clean}"
                                break
                    q_str = f"{q_base}{ans_suffix}" if q_base else ""
                    if q_str and q_str not in seen_q:
                        seen_q.add(q_str)
                        questions.append(q_str)
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
        i += 1
    return questions[:max_items]


def _format_qmap_item(questions: list[str], idx: int) -> str:
    q = questions[idx]
    m_num = re.match(r"^(?:Q?(\d{1,4})[.):]\s+)(.+)$", q, re.IGNORECASE)
    label = f"Q{m_num.group(1)}" if m_num else f"#{idx + 1}"
    body = m_num.group(2) if m_num else q
    if " → " in body:
        q_part, a_part = body.split(" → ", 1)
        snippet = f"{smart_truncate(q_part, 42)}→{smart_truncate(a_part, 24)}"
    else:
        snippet = smart_truncate(body, 54)
    return f"{label}: {snippet}"


def build_compact_qmap(questions: list[str], max_bytes: int = 1200) -> str:
    """Build a compressed sparse Q-MAP spanning ALL questions across a chunk."""
    if not questions:
        return ""
    total = len(questions)
    formatted_cache: dict[int, str] = {}

    def fmt(idx: int) -> str:
        if idx not in formatted_cache:
            formatted_cache[idx] = _format_qmap_item(questions, idx)
        return formatted_cache[idx]

    max_slots = min(total, max(2, min(24, max_bytes // 35)))
    for slots in range(max_slots, 1, -1):
        if total <= slots:
            indices = list(range(total))
        else:
            step = (total - 1) / max(1, slots - 1)
            indices = sorted({round(i * step) for i in range(slots)})
            if indices[-1] != total - 1:
                indices[-1] = total - 1
        cand = " | ".join(fmt(i) for i in indices)
        if utf8_len(cand) <= max_bytes:
            return cand

    first_only = fmt(0)
    if total == 1 or utf8_len(first_only) >= max_bytes:
        return first_only[: max(24, max_bytes)]
    both = f"{first_only} | {fmt(total - 1)}"
    return both if utf8_len(both) <= max_bytes else first_only

