"""Shared markdown parsing, TOC/chapter splitting, question extraction, and search tokenization."""

import json
import math
import re
from pathlib import Path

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


DEFAULT_SBI_CONFUSABLE_PAIRS: tuple[tuple[tuple[str, ...], str, str], ...] = (
    # Reasoning
    (("only a few", "syllogism"), "Only a few", "Only"),
    (("reverse syllogism", "possibility", "definite"), "Definite conclusion", "Possibility"),
    (("inequality", "cross multiply", "unknown sign"), "Unknown-sign cross-multiply", "Sign case-split"),
    (("either", "neither"), "Either-Or", "Neither-Nor"),
    (("seating", "puzzle", "floor", "box"), "Uncertain seating/floor", "Fixed-slot seating"),
    # GA / Banking
    (("sdf", "standing deposit"), "SDF (no collateral)", "Reverse Repo (collateralized)"),
    (("reverse repo", "laf"), "Reverse Repo (collateralized)", "SDF (no collateral)"),
    (("repo", "msf", "bank rate", "monetary", "mpc", "rbi"), "Repo Rate", "MSF / Bank Rate"),
    (("crr", "slr"), "CRR (cash w/ RBI)", "SLR (liquid assets w/ bank)"),
    (("psl", "smf", "weaker"), "PSL SMF (10%)", "Weaker Sections (12%)"),
    (("cet1", "ccb", "basel", "tier 1", "capital"), "CET1 (5.5%)", "CCB (2.5%)"),
    (("nbfc", "scheduled commercial"), "NBFC", "Scheduled Commercial Bank"),
    # Quant / DI
    (("si", "ci", "simple interest", "compound interest", "interest"), "SI", "CI (2yr/3yr diff)"),
    (("percent", "percentage", "successive", "base"), "% Change Base", "Successive %"),
    (("profit", "loss", "markup", "discount"), "Markup / Discount %", "Effective Profit %"),
    (("ratio", "mixture", "alligation"), "Ratio bundling", "Alligation cross-rule"),
    (("time and work", "time & work", "pipes", "cistern", "efficiency"), "Time & Work bundling", "Pipes (+/- rate)"),
    (("speed", "distance", "tsd", "boat", "train", "stream"), "Average Speed", "Relative Speed"),
    (("data sufficiency", "sufficiency"), "Statement I/II alone", "Combined (I + II)"),
    (("probability", "permutation", "combination", "at least"), "At least (complement)", "Exact case"),
    # English
    (("few", "little", "fewer", "less", "quantifier"), "Few / Little", "Fewer / Less"),
    (("elder", "older", "farther", "further", "later", "latter"), "Elder / Farther", "Older / Further"),
    (("inversion", "rarely", "hardly", "seldom", "never"), "Negative-adverb inversion", "Standard S-V order"),
    (("latinate", "senior", "junior", "preferable", "comparative"), "Latinate (-ior + to)", "Standard (-er + than)"),
    (("participial", "-ing", "-ed"), "Participial (-ing cause)", "Participial (-ed state)"),
    (("phrasal", "preposition", "error spotting", "grammar"), "Confusable phrasal verbs", "Preposition collocations"),
)

_LECTOR_SKIP_SUBJECTS = {"core", "miscellaneous", "misc"}
_LECTOR_STOP = {"the", "and", "for", "with", "from", "into", "vs", "of", "in", "to", "a", "an", "on", "or", "by", "at"}
_LECTOR_GENERIC_TOKENS = {
    "verb", "verbs", "noun", "nouns", "adverb", "adverbs", "grammar",
    "rule", "rules", "question", "questions", "problem", "problems",
    "concept", "concepts", "topic", "topics", "basics", "error", "errors",
    "spotting", "trap", "traps", "drill", "drills", "type", "types",
    "level", "prelims", "mains", "banking", "exam", "change", "number",
    "numbers", "rate", "rates", "difference", "method", "practice",
}
_LECTOR_SUBJ_ALIASES = {
    "ga": "general awareness",
    "quant": "maths",
    "quantitative aptitude": "maths",
    "math": "maths",
    "quants": "maths",
    "lr": "reasoning",
    "di": "maths",
    "eng": "english",
}


def _lector_norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


def _lector_tokens(text: str) -> set[str]:
    return {w for w in _lector_norm(text).split() if len(w) >= 3 and w not in _LECTOR_STOP}


def _lector_is_valid_doc(doc_id: str, meta: dict) -> bool:
    if not isinstance(meta, dict) or not doc_id or doc_id.startswith("core/"):
        return False
    if _lector_norm(meta.get("doc_type", "")) == "topic mastery":
        return False
    if _lector_norm(meta.get("subject", "")) in _LECTOR_SKIP_SUBJECTS:
        return False
    return True


def _lector_is_valid_concept(raw: str) -> bool:
    c = str(raw or "").strip()
    if not c or len(c) < 5 or c.isdigit():
        return False
    if re.fullmatch(r"[\d\s/.,:-]+", c) or not any(ch.isalpha() for ch in c):
        return False
    c_norm = _lector_norm(c)
    if "/" in c and re.fullmatch(r"[^a-z]*\d+\s*/\s*\d+[^a-z]*", c_norm):
        return False
    return True


def _lector_truncate(text: str, max_len: int = 70) -> str:
    clean = re.sub(r"[|\r\n]+", " ", str(text or "")).strip()
    clean = re.sub(r"\s+", " ", clean)
    return clean if len(clean) <= max_len else clean[: max(1, max_len - 1)].rstrip() + "…"


def _lector_fallback_pair(subject: str, topic: str) -> str:
    hay = _lector_norm(f"{subject} {topic}")
    if not hay:
        return ""
    topic_low = _lector_norm(topic)
    best: tuple[int, str, str] | None = None
    for keywords, side_a, side_b in DEFAULT_SBI_CONFUSABLE_PAIRS:
        score = 0
        for kw in keywords:
            kw_n = _lector_norm(kw)
            if not kw_n:
                continue
            if re.search(rf"\b{re.escape(kw_n)}\b", hay):
                score += 2 if len(kw_n.split()) > 1 else 1
        if score > 0 and (best is None or score > best[0]):
            best = (score, side_a, side_b)
    if not best:
        return ""
    _, side_a, side_b = best
    a_core = _lector_norm(re.sub(r"\([^)]*\)", "", side_a))
    b_core = _lector_norm(re.sub(r"\([^)]*\)", "", side_b))
    if len(b_core) > len(a_core):
        b_hit = bool(b_core and re.search(rf"\b{re.escape(b_core)}\b", topic_low))
        rem = re.sub(rf"\b{re.escape(b_core)}\b", " ", topic_low) if b_hit else topic_low
        a_hit = bool(a_core and re.search(rf"\b{re.escape(a_core)}\b", rem))
    else:
        a_hit = bool(a_core and re.search(rf"\b{re.escape(a_core)}\b", topic_low))
        rem = re.sub(rf"\b{re.escape(a_core)}\b", " ", topic_low) if a_hit else topic_low
        b_hit = bool(b_core and re.search(rf"\b{re.escape(b_core)}\b", rem))
    if a_hit and not b_hit:
        return side_b
    if b_hit and not a_hit:
        return side_a
    return f"{side_a} vs. {side_b}"


def pick_confusable_neighbor(
    subject: str,
    topic: str,
    graph: dict | None,
    *,
    max_len: int = 70,
    use_fallback: bool = True,
    dual_hypergraph: dict | None = None,
) -> str:
    """LECTOR (arXiv:2508.03275) + MisEdu-RAG dual-hypergraph: pick 1 confusable neighbor."""
    g = graph if isinstance(graph, dict) else {}
    topic_norm = _lector_norm(topic)
    subj_norm = _lector_norm(subject)
    subj_alias = _LECTOR_SUBJ_ALIASES.get(subj_norm, subj_norm)
    topic_tokens = _lector_tokens(topic)
    specific_topic_tokens = topic_tokens - _LECTOR_GENERIC_TOKENS

    if g and topic_tokens:
        docs = g.get("docs") or {}
        neighbors = g.get("neighbors") or {}
        best_doc_id = ""
        best_score = 0
        for doc_id, meta in docs.items():
            if not _lector_is_valid_doc(doc_id, meta):
                continue
            d_subj = _lector_norm(meta.get("subject", ""))
            title_tokens = _lector_tokens(f"{meta.get('title', '')} {meta.get('topic_slug', '')}")
            d_tokens = _lector_tokens(
                f"{meta.get('title', '')} {meta.get('topic_slug', '')} {' '.join(meta.get('concepts') or [])}"
            )
            specific_doc_tokens = d_tokens - _LECTOR_GENERIC_TOKENS
            title_hits = len(topic_tokens & title_tokens)
            specific_exact_hits = len(specific_topic_tokens & specific_doc_tokens)
            exact_hits = len(topic_tokens & d_tokens)
            specific_stem_hits = sum(
                1
                for t in specific_topic_tokens
                if len(t) >= 5
                and t not in specific_doc_tokens
                and any(
                    len(d) >= 5 and (d.startswith(t[:5]) or t.startswith(d[:5]))
                    for d in specific_doc_tokens
                )
            )
            if title_hits == 0 and specific_exact_hits == 0 and specific_stem_hits < 2:
                continue
            overlap = title_hits * 5 + specific_exact_hits * 3 + specific_stem_hits
            if not overlap:
                continue
            same_subj = bool(subj_alias and subj_alias in d_subj)
            if subj_alias and subj_alias not in {"general", "mixed", "all"} and d_subj and not same_subj and exact_hits < 2:
                continue
            subj_bonus = 2 if same_subj else 0
            score = overlap + subj_bonus
            if score > best_score:
                best_score = score
                best_doc_id = doc_id

        # Tier 1: Direct semantic_graph doc neighbors (excluding self, core/, topic_mastery)
        if best_doc_id:
            best_doc_title_norm = _lector_norm((docs.get(best_doc_id) or {}).get("title", ""))
            for nb in (neighbors.get(best_doc_id) or []):
                if not isinstance(nb, dict):
                    continue
                nb_id = str(nb.get("doc_id") or "")
                nb_title = str(nb.get("title") or "").strip()
                nb_norm = _lector_norm(nb_title)
                if not nb_title or nb_id == best_doc_id or not _lector_is_valid_doc(nb_id, nb):
                    continue
                if nb_norm == topic_norm or nb_norm == best_doc_title_norm:
                    continue
                return _lector_truncate(nb_title, max_len)

        # Tier 2: Compendium chapter_neighbors (when populated)
        chapter_neighbors = g.get("chapter_neighbors") or {}
        if isinstance(chapter_neighbors, dict) and chapter_neighbors:
            best_ch_hit = ""
            best_ch_score = 0
            for ch_key, ch_nbs in chapter_neighbors.items():
                if not isinstance(ch_nbs, list) or not ch_nbs:
                    continue
                for nb in ch_nbs:
                    if not isinstance(nb, dict):
                        continue
                    nb_id = str(nb.get("doc_id") or "")
                    label = str(nb.get("matched_label") or nb.get("title") or "").strip()
                    if not label or not _lector_is_valid_doc(nb_id, nb):
                        continue
                    if _lector_norm(label) == topic_norm:
                        continue
                    shared = " ".join(nb.get("shared_concepts") or [])
                    c_tokens = _lector_tokens(f"{label} {shared} {ch_key}")
                    sc = len(topic_tokens & c_tokens)
                    if sc > best_ch_score:
                        best_ch_score = sc
                        best_ch_hit = label
            if best_ch_hit:
                return _lector_truncate(best_ch_hit, max_len)

        # Tier 3: Same-cluster sibling doc (when cluster has 2+ valid study docs)
        for cl in (g.get("clusters") or []):
            if not isinstance(cl, dict):
                continue
            cl_docs = [d for d in (cl.get("doc_ids") or []) if d in docs and _lector_is_valid_doc(d, docs[d])]
            if best_doc_id and best_doc_id in cl_docs and len(cl_docs) >= 2:
                for sib_id in cl_docs:
                    if sib_id == best_doc_id:
                        continue
                    sib_title = str((docs.get(sib_id) or {}).get("title") or "").strip()
                    sib_norm = _lector_norm(sib_title)
                    if sib_title and sib_norm != topic_norm and sib_norm != _lector_norm((docs.get(best_doc_id) or {}).get("title", "")):
                        return _lector_truncate(sib_title, max_len)

        # Tier 4: Best-matching contrast concept from matched doc (prefer topic-relevant contrast concepts)
        if best_doc_id:
            meta = docs.get(best_doc_id) or {}
            scored_concepts: list[tuple[int, str]] = []
            for concept in (meta.get("concepts") or []):
                c_clean = str(concept or "").strip()
                c_norm = _lector_norm(c_clean)
                if not _lector_is_valid_concept(c_clean) or c_norm == topic_norm:
                    continue
                c_tokens = _lector_tokens(c_clean)
                if c_tokens and c_tokens.issubset(topic_tokens):
                    continue
                is_contrast = bool(re.search(r"\bvs\.?\b", c_norm)) or "/" in c_clean
                tok_overlap = len(topic_tokens & c_tokens)
                if not is_contrast and (len(c_tokens) < 2 or tok_overlap == 0):
                    continue
                c_score = (10 if is_contrast else 0) + tok_overlap * 4 + (1 if len(c_tokens) >= 2 else 0)
                scored_concepts.append((c_score, c_clean))
            if scored_concepts:
                scored_concepts.sort(key=lambda x: x[0], reverse=True)
                return _lector_truncate(scored_concepts[0][1], max_len)

    # Tier 4.5: MisEdu-RAG dual-hypergraph (prefer real Conf: High error-instance / web-trap contrast pairs before static fallback)
    if isinstance(dual_hypergraph, dict) and dual_hypergraph:
        dh_hit = lookup_dual_hypergraph_misconceptions(
            dual_hypergraph,
            subject=subject,
            topic=topic,
            limit=3,
        )
        if dh_hit and dh_hit.get("confusable_neighbor"):
            return _lector_truncate(dh_hit["confusable_neighbor"], max_len)

    # Tier 5: Canonical SBI PO semantic-interference fallback when graph has no hit
    if use_fallback:
        fb = _lector_fallback_pair(subject, topic)
        if fb:
            return _lector_truncate(fb, max_len)
    return ""


def build_confusable_pairs_summary(
    graph: dict | None,
    *,
    limit: int = 8,
    include_fallback: bool = True,
    focus_topics: list[tuple[str, str]] | None = None,
    dual_hypergraph: dict | None = None,
) -> str:
    """Summarize LECTOR confusable pairs from semantic_graph.json (+ optional dual-hypergraph, focus topics and SBI PO fallback)."""
    g = graph if isinstance(graph, dict) else {}
    docs = g.get("docs") or {}
    neighbors = g.get("neighbors") or {}
    pairs: list[str] = []
    seen: set[str] = set()

    def _add(line: str, key: str = "") -> bool:
        if len(pairs) >= limit:
            return False
        dedup = _lector_norm(key or line)
        if not dedup or dedup in seen:
            return False
        seen.add(dedup)
        pairs.append(line)
        return True

    # 1. Live graph neighbor pairs
    for doc_id, nbs in neighbors.items():
        meta = docs.get(doc_id) or {}
        if not _lector_is_valid_doc(doc_id, meta):
            continue
        t1 = str(meta.get("title") or "").strip()
        if not t1:
            continue
        for nb in (nbs or []):
            if not isinstance(nb, dict):
                continue
            nb_id = str(nb.get("doc_id") or "")
            t2 = str(nb.get("title") or "").strip()
            if not t2 or nb_id == doc_id or not _lector_is_valid_doc(nb_id, nb):
                continue
            if t1.lower() == t2.lower():
                continue
            key = "|".join(sorted((t1.lower(), t2.lower())))
            if _add(f"- {t1} <-> {t2}", key):
                break
        if len(pairs) >= limit:
            return "\n".join(pairs)

    # 2. Focus topics from Radar / recent mistakes
    for subj, topic in (focus_topics or []):
        if len(pairs) >= limit:
            break
        hit = pick_confusable_neighbor(
            subj,
            topic,
            g,
            use_fallback=include_fallback,
            dual_hypergraph=dual_hypergraph,
        )
        if hit:
            _add(f"- {subj} · {topic} <-> {hit}", f"{topic}|{hit}")

    # 3. Live graph contrast concepts (vs. / /)
    if len(pairs) < limit:
        for doc_id, meta in docs.items():
            if not _lector_is_valid_doc(doc_id, meta):
                continue
            title = str(meta.get("title") or "").strip()
            for concept in (meta.get("concepts") or []):
                c = str(concept or "").strip()
                if not _lector_is_valid_concept(c):
                    continue
                if re.search(r"\bvs\.?\b", _lector_norm(c)) or "/" in c:
                    _add(f"- {title}: {c}" if title else f"- {c}", c)
                    if len(pairs) >= limit:
                        return "\n".join(pairs)

    # 4. Live chapter_neighbors pairs
    if len(pairs) < limit:
        for ch_key, ch_nbs in (g.get("chapter_neighbors") or {}).items():
            if not isinstance(ch_nbs, list):
                continue
            for nb in ch_nbs:
                if not isinstance(nb, dict):
                    continue
                label = str(nb.get("matched_label") or nb.get("title") or "").strip()
                nb_id = str(nb.get("doc_id") or "")
                if label and _lector_is_valid_doc(nb_id, nb):
                    _add(f"- {ch_key.split('#')[-1]} <-> {label}", f"{ch_key}|{label}")
                    break
            if len(pairs) >= limit:
                return "\n".join(pairs)

    # 4.5. MisEdu-RAG dual-hypergraph high-confidence / web-trap pairs
    if isinstance(dual_hypergraph, dict) and dual_hypergraph and len(pairs) < limit:
        for line in build_dual_hypergraph_summary(dual_hypergraph, limit=limit - len(pairs)).splitlines():
            clean_line = line.strip()
            if clean_line.startswith("- ") and "None linked" not in clean_line:
                _add(clean_line, clean_line)
                if len(pairs) >= limit:
                    return "\n".join(pairs)

    # 5. Canonical SBI PO core fallback pairs (keeps Daily Brief contrast-paired even on sparse graphs)
    if include_fallback and len(pairs) < limit:
        for _kws, side_a, side_b in DEFAULT_SBI_CONFUSABLE_PAIRS:
            _add(f"- {side_a} vs. {side_b} (SBI PO core pair)", f"{side_a}|{side_b}")
            if len(pairs) >= limit:
                break

    return "\n".join(pairs[:limit]) or "- None indexed yet."


_DH_TRACK_RE = re.compile(r"\[TRACK\s*\|([^\]]+)\]", re.IGNORECASE)
_DH_TRAP_SIGNAL_RE = re.compile(
    r"\b(common\s+trap|common\s+mistake|frequent(?:ly)?\s+confus\w*|students?\s+(?:often\s+)?confus\w*|"
    r"watch\s+out|be\s+careful|distractor|pitfall|trick\s+question|edge\s+case|misconception|"
    r"do\s+not\s+confuse|don['’]?t\s+confuse|not\s+to\s+be\s+confused|negative\s+marking\s+trap|"
    r"wrong\s+option|often\s+confused\s+with)\b",
    re.IGNORECASE,
)
_DH_CONTRAST_PATTERNS = (
    re.compile(
        r"(?:do\s+not|don['’]?t|never|often|frequently|students?\s+(?:often\s+)?)\s*confuse\s+([A-Za-z0-9 %()./&'-]{2,42}?)\s+with\s+"
        r"([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for|under|during)\b)",
        re.IGNORECASE,
    ),
    re.compile(
        r"([A-Za-z0-9 %()./&'-]{2,42}?)\s+is\s+(?:often\s+)?confused\s+with\s+"
        r"([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for)\b)",
        re.IGNORECASE,
    ),
    re.compile(
        r"([A-Za-z0-9 %()./&'-]{2,42}?)\s+not\s+to\s+be\s+confused\s+with\s+"
        r"([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for)\b)",
        re.IGNORECASE,
    ),
    re.compile(r"\b([A-Za-z0-9 %()'-]{2,30})\s+vs\.?\s+([A-Za-z0-9 %()'-]{2,30})\b", re.IGNORECASE),
)


def _dh_is_template_value(val: str) -> bool:
    s = str(val or "").strip()
    if not s:
        return True
    if s.startswith("<") and s.endswith(">"):
        return True
    return any(tok in s for tok in ("<Exact Topic>", "<Specific 1-line", "<Quant/"))


def _dh_normalize_subject(raw: str) -> str:
    s = _lector_norm(raw)
    if not s or s in {"all", "all study", "study", "general", "mixed"}:
        return ""
    if any(k in s for k in ("quant", "math", "data interpretation", "arithmetic")) or s == "di":
        return "quant"
    if any(k in s for k in ("reason", "puzzle", "syllogism")) or s == "lr":
        return "reasoning"
    if any(k in s for k in ("eng", "grammar", "vocab")):
        return "english"
    if s == "ga" or any(k in s for k in ("general awareness", "banking", "monetary", "rbi", "economy", "descriptive")):
        return "general awareness"
    return s


def normalize_error_category(raw: str) -> str:
    s = _lector_norm(raw)
    if not s:
        return "Unknown"
    if any(k in s for k in ("concept", "formula", "logic", "rule", "confus")):
        return "Conceptual"
    if any(k in s for k in ("calc", "arith", "sign", "silly", "decimal", "base")):
        return "Calculation"
    if any(k in s for k in ("time", "speed", "pace", "slow", "skip")):
        return "Time-Trap"
    if any(k in s for k in ("read", "misread", "wording", "statement", "negat")):
        return "Reading"
    if any(k in s for k in ("guess", "fluke", "blind", "random")):
        return "Guessing"
    return "Unknown"


def normalize_conf_level(raw: str) -> str:
    s = _lector_norm(raw)
    if not s:
        return ""
    if s.startswith("hi") or "sure" in s:
        return "High"
    if s.startswith("med"):
        return "Med"
    if s.startswith("lo"):
        return "Low"
    return ""


def _dh_extract_contrast(sentence: str) -> tuple[str, str] | None:
    clean = re.sub(r"\s+", " ", str(sentence or "")).strip()
    for pat in _DH_CONTRAST_PATTERNS:
        m = pat.search(clean)
        if not m:
            continue
        a = m.group(1).strip(" ,.")
        b = m.group(2).strip(" ,.")
        if len(a) >= 2 and len(b) >= 2 and _lector_norm(a) != _lector_norm(b):
            return (_lector_truncate(a, 46), _lector_truncate(b, 46))
    return None


def _dh_infer_error_type(text: str) -> str:
    low = _lector_norm(text)
    if any(k in low for k in ("time trap", "lengthy", "skip first", "waste time", "speed trap")):
        return "Time-Trap"
    if any(k in low for k in ("calculat", "decimal", "rounding", "percent base", "wrong base", "denominator", "sign error")):
        return "Calculation"
    if any(k in low for k in ("misread", "read carefully", "wording", "only a few", "at least", "never assume")):
        return "Reading"
    if any(k in low for k in ("wild guess", "negative marking", "blind guess")):
        return "Guessing"
    return "Conceptual"


def parse_track_tags_from_text(
    text: str,
    *,
    source: str = "track_tag",
    default_date: str = "",
) -> list[dict]:
    """Parse canonical [TRACK | ...] mistake entries, ignoring fenced code blocks and template placeholders."""
    scan = re.sub(r"```[\s\S]*?```", " ", str(text or ""))
    entries: list[dict] = []
    for m in _DH_TRACK_RE.finditer(scan):
        fields: dict[str, str] = {}
        for seg in m.group(1).split("|"):
            if ":" not in seg:
                continue
            k, v = seg.split(":", 1)
            k_clean = k.strip().lower()
            v_clean = v.strip()
            if k_clean and v_clean:
                fields[k_clean] = v_clean
        raw_subj = fields.get("subject", "")
        raw_topic = fields.get("topic", "")
        raw_err = fields.get("error", "")
        if _dh_is_template_value(raw_subj) or _dh_is_template_value(raw_topic):
            continue
        if raw_err and _dh_is_template_value(raw_err):
            continue
        subj = _dh_normalize_subject(raw_subj) or "general awareness"
        topic = raw_topic.strip()
        topic_norm = _lector_norm(topic)
        if not topic_norm:
            continue
        err_type = normalize_error_category(raw_err)
        conf = normalize_conf_level(fields.get("conf") or fields.get("confidence") or "")
        raw_action = fields.get("action", "")
        action = "" if _dh_is_template_value(raw_action) else _lector_truncate(raw_action, 160)
        raw_platform = fields.get("platform", "")
        platform = "Self" if _dh_is_template_value(raw_platform) else _lector_truncate(raw_platform, 40)
        date = str(fields.get("date") or default_date or "").strip()[:10]
        entries.append({
            "id": f"err:{re.sub(r'[^a-z0-9]+', '-', subj).strip('-')}:{re.sub(r'[^a-z0-9]+', '-', topic_norm).strip('-')}:{err_type.lower()}",
            "subject": subj,
            "topic": _lector_truncate(topic, 90),
            "normalized_topic": topic_norm,
            "error_type": err_type,
            "conf": conf,
            "action": action,
            "platform": platform,
            "date": date,
            "source": source,
            "count": 1,
            "tokens": sorted(_lector_tokens(f"{subj} {topic} {action}")),
        })
    return entries


def extract_trap_patterns_from_text(
    text: str,
    *,
    url: str = "",
    title: str = "",
    subject: str = "",
    topic: str = "",
    date: str = "",
    max_patterns: int = 6,
) -> list[dict]:
    """Deterministically extract distractor/trap sentences and contrast pairs from web explanations."""
    clean_text = str(text or "").replace("\r\n", "\n")
    if not clean_text.strip():
        return []
    subj = _dh_normalize_subject(subject)
    topic_label = _lector_truncate(topic or title or "General", 80)
    topic_norm = _lector_norm(topic_label) or "general"
    segments = [
        re.sub(r"^[-*#>\d.)\s]+", "", s).strip()
        for s in re.split(r"(?<=[.!?])\s+|\n+", clean_text)
    ]
    seen: set[str] = set()
    out: list[dict] = []
    for seg in segments:
        if len(seg) < 20 or len(seg) > 360:
            continue
        if not _DH_TRAP_SIGNAL_RE.search(seg):
            continue
        norm_seg = _lector_norm(seg)
        if not norm_seg or norm_seg in seen:
            continue
        seen.add(norm_seg)
        contrast = _dh_extract_contrast(seg)
        out.append({
            "id": f"trap:{re.sub(r'[^a-z0-9]+', '-', norm_seg)[:40].strip('-')}",
            "subject": subj or "general awareness",
            "topic": topic_label,
            "normalized_topic": topic_norm,
            "error_type": _dh_infer_error_type(seg),
            "trap_text": _lector_truncate(seg, 200),
            "pair_source": contrast[0] if contrast else "",
            "pair_target": contrast[1] if contrast else "",
            "source_url": str(url or "").strip(),
            "source_title": _lector_truncate(title, 90),
            "date": str(date or "").strip()[:10],
            "tokens": sorted(_lector_tokens(f"{topic_label} {seg}")),
            "occurrences": 1,
        })
        if len(out) >= max(1, min(12, max_patterns)):
            break
    return out


WEB_TRAPS_REL_PATH = "tracker/dual_hypergraph_web_traps.json"


def _normalize_web_trap_record(raw: dict, idx: int = 0) -> dict | None:
    """Normalize a web trap record from either Node (camelCase) or Python (snake_case)."""
    if not isinstance(raw, dict):
        return None
    trap_text = str(raw.get("trap_text") or raw.get("trapText") or "").strip()
    if not trap_text:
        return None
    pair_source = str(raw.get("pair_source") or raw.get("pairSource") or "").strip()
    pair_target = str(raw.get("pair_target") or raw.get("pairTarget") or "").strip()
    topic = str(raw.get("topic") or "").strip()
    subj = _dh_normalize_subject(raw.get("subject", "")) or "general awareness"
    norm_topic = _lector_norm(raw.get("normalized_topic") or raw.get("normalizedTopic") or topic) or "general"
    err_type = normalize_error_category(raw.get("error_type") or raw.get("errorType") or "")
    source_url = str(raw.get("source_url") or raw.get("sourceUrl") or "").strip()
    source_title = str(raw.get("source_title") or raw.get("sourceTitle") or "").strip()
    date = str(raw.get("date") or "").strip()[:10]
    raw_tokens = raw.get("tokens") or raw.get("linkedConcepts") or raw.get("linked_concepts")
    base_tokens = set(_lector_tokens(f"{topic} {pair_source} {pair_target}"))
    if isinstance(raw_tokens, list) and raw_tokens:
        base_tokens.update(str(t).strip().lower() for t in raw_tokens if str(t).strip())
        tokens = sorted(base_tokens)
    else:
        base_tokens.update(_lector_tokens(trap_text))
        tokens = sorted(base_tokens)
    tid = str(raw.get("id") or f"trap:{re.sub(r'[^a-z0-9]+', '-', _lector_norm(trap_text))[:40].strip('-') or idx}")
    try:
        occ = max(1, int(raw.get("occurrences") or 1))
    except (TypeError, ValueError):
        occ = 1
    return {
        "id": tid,
        "subject": subj,
        "topic": _lector_truncate(topic or "General", 80),
        "normalized_topic": norm_topic,
        "error_type": err_type,
        "trap_text": _lector_truncate(trap_text, 200),
        "pair_source": pair_source,
        "pair_target": pair_target,
        "source_url": source_url,
        "source_title": _lector_truncate(source_title, 90),
        "date": date,
        "tokens": tokens,
        "occurrences": occ,
    }


def load_persisted_web_traps(root_dir: str | Path | None = None) -> list[dict]:
    """Load web-extracted distractor/trap records written by Node into tracker/dual_hypergraph_web_traps.json."""
    base = Path(root_dir) if root_dir else Path.cwd()
    fp = base / WEB_TRAPS_REL_PATH
    if not fp.is_file():
        return []
    try:
        raw = json.loads(fp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    items = raw.get("web_traps") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
    if not isinstance(items, list):
        return []
    out: list[dict] = []
    seen: set[str] = set()
    for idx, item in enumerate(items):
        norm = _normalize_web_trap_record(item, idx=idx)
        if not norm or norm["id"] in seen:
            continue
        seen.add(norm["id"])
        out.append(norm)
    return out


def load_radar_and_mentor_tracks(root_dir: str | Path | None = None) -> list[dict]:
    """Load real [TRACK | ...] mistake entries from mentor-profile.md and core/Weak Areas & Mistake Radar.md."""
    base = Path(root_dir) if root_dir else Path.cwd()
    tracks: list[dict] = []
    for rel, src in (
        ("mentor-profile.md", "mentor_profile"),
        ("core/Weak Areas & Mistake Radar.md", "radar"),
    ):
        fp = base / rel
        if not fp.is_file():
            continue
        try:
            raw = fp.read_text(encoding="utf-8")
        except OSError:
            continue
        tracks.extend(parse_track_tags_from_text(raw, source=src))
    return tracks


def load_dual_hypergraph_from_disk(
    root_dir: str | Path | None = None,
    *,
    graph: dict | None = None,
    include_canonical: bool = True,
) -> dict | None:
    """Load unified MisEdu-RAG dual hypergraph merging local [TRACK | ...] tags,
    persisted tracker/dual_hypergraph_web_traps.json, and any graph['dual_hypergraph'] traps."""
    tracks = load_radar_and_mentor_tracks(root_dir)
    persisted_traps = load_persisted_web_traps(root_dir)
    graph_dh = graph.get("dual_hypergraph") if isinstance(graph, dict) else None
    graph_traps = graph_dh.get("web_traps") if isinstance(graph_dh, dict) else None
    graph_tracks = graph_dh.get("error_instances") if isinstance(graph_dh, dict) else None

    merged_traps: list[dict] = []
    seen_trap_ids: set[str] = set()
    for src_list in (persisted_traps, graph_traps or []):
        for idx, raw in enumerate(src_list):
            norm = _normalize_web_trap_record(raw, idx=idx)
            if not norm or norm["id"] in seen_trap_ids:
                continue
            seen_trap_ids.add(norm["id"])
            merged_traps.append(norm)

    merged_tracks: list[dict] = list(tracks)
    if isinstance(graph_tracks, list) and not tracks:
        merged_tracks.extend(t for t in graph_tracks if isinstance(t, dict))

    if not merged_tracks and not merged_traps:
        return graph_dh if isinstance(graph_dh, dict) and graph_dh else None

    return build_dual_hypergraph_index(
        tracks=merged_tracks,
        web_traps=merged_traps,
        include_canonical=include_canonical,
    )


def build_dual_hypergraph_index(
    *,
    tracks: list[dict] | None = None,
    web_traps: list[dict] | None = None,
    concepts: list[dict] | None = None,
    include_canonical: bool = True,
) -> dict:
    """Build MisEdu-RAG concept + error-instance dual hypergraph for Python LECTOR & distill/precache."""
    concept_edges: list[dict] = []
    seen_cids: set[str] = set()
    if include_canonical:
        for idx, (kws, side_a, side_b) in enumerate(DEFAULT_SBI_CONFUSABLE_PAIRS):
            cid = f"concept:canonical:{idx}"
            seen_cids.add(cid)
            concept_edges.append({
                "id": cid,
                "label": f"{side_a} vs {side_b}",
                "subject": "",
                "keywords": list(kws),
                "contrast_pair": [side_a, side_b],
                "source": "canonical",
            })
    for g in (concepts or []):
        if not isinstance(g, dict) or not g.get("keywords"):
            continue
        cid = str(g.get("id") or f"concept:custom:{len(concept_edges)}")
        if cid in seen_cids:
            continue
        seen_cids.add(cid)
        concept_edges.append({
            "id": cid,
            "label": str(g.get("label") or cid),
            "subject": _dh_normalize_subject(g.get("subject", "")),
            "keywords": [str(k) for k in g.get("keywords") or [] if k],
            "contrast_pair": list(g["contrast_pair"]) if g.get("contrast_pair") else None,
            "source": str(g.get("source") or "kb"),
        })

    err_map: dict[str, dict] = {}
    for raw in (tracks or []):
        if not isinstance(raw, dict):
            continue
        topic = str(raw.get("topic") or "").strip()
        topic_norm = _lector_norm(raw.get("normalized_topic") or topic)
        if not topic_norm or _dh_is_template_value(topic):
            continue
        subj = _dh_normalize_subject(raw.get("subject", "")) or "general awareness"
        err_type = normalize_error_category(raw.get("error_type") or raw.get("error") or "")
        conf = normalize_conf_level(raw.get("conf") or raw.get("confidence") or "")
        eid = str(raw.get("id") or f"err:{re.sub(r'[^a-z0-9]+', '-', subj)}:{re.sub(r'[^a-z0-9]+', '-', topic_norm)}:{err_type.lower()}")
        prev = err_map.get(eid)
        if not prev:
            err_map[eid] = {
                "id": eid,
                "subject": subj,
                "topic": _lector_truncate(topic, 90),
                "normalized_topic": topic_norm,
                "error_type": err_type,
                "conf": conf,
                "action": _lector_truncate(raw.get("action", ""), 160),
                "date": str(raw.get("date") or "")[:10],
                "count": max(1, int(raw.get("count") or 1)),
                "tokens": sorted(set(raw.get("tokens") or _lector_tokens(f"{subj} {topic} {raw.get('action', '')}"))),
                "contrast_pair": list(raw["contrast_pair"]) if raw.get("contrast_pair") else None,
            }
        else:
            prev["count"] += max(1, int(raw.get("count") or 1))
            if conf == "High" or (conf == "Med" and prev["conf"] == "Low") or not prev["conf"]:
                prev["conf"] = conf
            if raw.get("date") and str(raw["date"])[:10] > prev["date"]:
                prev["date"] = str(raw["date"])[:10]
            if raw.get("action") and len(str(raw["action"])) > len(prev["action"]):
                prev["action"] = _lector_truncate(raw["action"], 160)

    traps_list: list[dict] = []
    seen_traps: set[str] = set()
    for idx, raw_t in enumerate(web_traps or []):
        t = _normalize_web_trap_record(raw_t, idx=idx)
        if not t:
            continue
        tid = t["id"]
        if tid in seen_traps:
            continue
        seen_traps.add(tid)
        traps_list.append(t)
        if t.get("pair_source") and t.get("pair_target"):
            cid = f"concept:web:{tid}"
            if cid not in seen_cids:
                seen_cids.add(cid)
                concept_edges.append({
                    "id": cid,
                    "label": f"{t['pair_source']} vs {t['pair_target']}",
                    "subject": _dh_normalize_subject(t.get("subject", "")),
                    "keywords": [t["pair_source"], t["pair_target"], str(t.get("topic") or "")],
                    "contrast_pair": [t["pair_source"], t["pair_target"]],
                    "source": "web",
                })

    errors_list = list(err_map.values())
    error_hyperedges: list[dict] = []
    for err in errors_list:
        conf_mult = 1.85 if err["conf"] == "High" else 1.0
        error_hyperedges.append({
            "id": f"eh:{err['id']}",
            "subject": err["subject"],
            "normalized_topic": err["normalized_topic"],
            "error_type": err["error_type"],
            "high_conf_count": err["count"] if err["conf"] == "High" else 0,
            "total_count": err["count"],
            "weight": round(math.log1p(err["count"]) * conf_mult, 4),
            "top_action": err["action"],
        })

    return {
        "version": 1,
        "concept_hyperedges": concept_edges,
        "error_instances": errors_list,
        "web_traps": traps_list,
        "error_hyperedges": error_hyperedges,
        "stats": {
            "concept_hyperedge_count": len(concept_edges),
            "error_instance_count": len(errors_list),
            "high_conf_count": sum(e["count"] for e in errors_list if e.get("conf") == "High"),
            "web_trap_count": len(traps_list),
            "error_hyperedge_count": len(error_hyperedges),
        },
    }


def _dh_choose_contrast_side(pair: list[str] | tuple[str, str], hay_norm: str) -> str:
    a, b = str(pair[0]), str(pair[1])
    a_core = _lector_norm(re.sub(r"\([^)]*\)", "", a))
    b_core = _lector_norm(re.sub(r"\([^)]*\)", "", b))
    a_hit = bool(a_core and re.search(rf"\b{re.escape(a_core)}\b", hay_norm))
    b_hit = bool(b_core and re.search(rf"\b{re.escape(b_core)}\b", hay_norm))
    if a_hit and not b_hit:
        return b
    if b_hit and not a_hit:
        return a
    return f"{a} vs. {b}"


def lookup_dual_hypergraph_misconceptions(
    dual_hypergraph: dict | None,
    *,
    subject: str = "",
    topic: str = "",
    keywords: list[str] | None = None,
    limit: int = 3,
) -> dict | None:
    """Return linked contrast neighbor + ranked learner error instances & web traps for a study unit."""
    if not isinstance(dual_hypergraph, dict):
        return None
    subj_norm = _dh_normalize_subject(subject)
    hay_text = f"{topic} {' '.join(keywords or [])}".strip()
    hay_norm = _lector_norm(hay_text)
    if not hay_norm:
        return None
    hay_tokens = _lector_tokens(hay_text)

    matched_errors: list[tuple[float, int, dict]] = []
    for err in (dual_hypergraph.get("error_instances") or []):
        e_subj = _dh_normalize_subject(err.get("subject", ""))
        e_topic = _lector_norm(err.get("normalized_topic") or err.get("topic") or "")
        e_tokens = set(err.get("tokens") or _lector_tokens(e_topic))
        overlap = len(hay_tokens & e_tokens)
        phrase_hit = bool(e_topic and e_topic in hay_norm)
        if not phrase_hit and overlap == 0:
            continue
        if subj_norm and e_subj and subj_norm != e_subj and not phrase_hit and overlap < 2:
            continue
        is_hi = 1 if err.get("conf") == "High" else 0
        conf_mult = 1.85 if is_hi else (1.15 if err.get("conf") == "Med" else 1.0)
        sc = ((4.0 if phrase_hit else 0.0) + overlap * 1.5 + math.log1p(int(err.get("count") or 1))) * conf_mult
        matched_errors.append((sc, is_hi, err))
    matched_errors.sort(key=lambda x: (x[1], x[0]), reverse=True)

    matched_traps: list[tuple[float, dict]] = []
    for trap in (dual_hypergraph.get("web_traps") or []):
        t_subj = _dh_normalize_subject(trap.get("subject", ""))
        pair_a = str(trap.get("pair_source") or "")
        pair_b = str(trap.get("pair_target") or "")
        t_tokens = set(trap.get("tokens") or _lector_tokens(f"{trap.get('topic', '')} {pair_a} {pair_b}"))
        overlap = len(hay_tokens & t_tokens)
        pair_hit = bool(
            (pair_a and _lector_norm(pair_a) in hay_norm)
            or (pair_b and _lector_norm(pair_b) in hay_norm)
        )
        if not pair_hit and overlap == 0:
            continue
        if subj_norm and t_subj and subj_norm != t_subj and not pair_hit and overlap < 2:
            continue
        sc = (3.5 if pair_hit else 0.0) + overlap * 1.2 + math.log1p(int(trap.get("occurrences") or 1))
        matched_traps.append((sc, trap))
    matched_traps.sort(key=lambda x: x[0], reverse=True)

    if not matched_errors and not matched_traps:
        return None

    confusable = ""
    if matched_errors and matched_errors[0][2].get("contrast_pair"):
        confusable = _dh_choose_contrast_side(matched_errors[0][2]["contrast_pair"], hay_norm)
    if not confusable and matched_traps:
        for _sc, tr in matched_traps:
            if tr.get("pair_source") and tr.get("pair_target"):
                confusable = _dh_choose_contrast_side([tr["pair_source"], tr["pair_target"]], hay_norm)
                break
    if not confusable:
        best_c_sc = 0
        for ce in (dual_hypergraph.get("concept_hyperedges") or []):
            pair = ce.get("contrast_pair")
            if not pair or len(pair) < 2:
                continue
            sc = sum(
                2 if " " in _lector_norm(k) else 1
                for k in (ce.get("keywords") or [])
                if _lector_norm(k) and re.search(rf"\b{re.escape(_lector_norm(k))}\b", hay_norm)
            )
            if sc > best_c_sc:
                best_c_sc = sc
                confusable = _dh_choose_contrast_side(pair, hay_norm)

    top_err = matched_errors[0][2] if matched_errors else None
    top_trap = matched_traps[0][1] if matched_traps else None
    has_hi = any(e[1] == 1 for e in matched_errors)
    if top_err:
        exact_trap = f"{top_err['error_type']}{' (High-Conf)' if top_err.get('conf') == 'High' else ''}: {top_err.get('action') or top_err.get('topic')}"
    else:
        exact_trap = str(top_trap.get("trap_text") or "") if top_trap else ""
    return {
        "confusable_neighbor": _lector_truncate(confusable, 70),
        "has_high_conf_mistake": has_hi,
        "dominant_error_type": (top_err or top_trap or {}).get("error_type", "Conceptual"),
        "exact_trap": _lector_truncate(exact_trap, 180),
        "action_drill": _lector_truncate(top_err.get("action", ""), 140) if top_err else "",
        "matched_errors": [e[2] for e in matched_errors[:limit]],
        "matched_traps": [t[1] for t in matched_traps[:limit]],
    }


def build_dual_hypergraph_summary(dual_hypergraph: dict | None, *, limit: int = 6) -> str:
    """Summarize top dual-hypergraph misconception links (Conf: High errors first, then web traps)."""
    if not isinstance(dual_hypergraph, dict):
        return "- None linked yet."
    lines: list[str] = []
    errs = sorted(
        dual_hypergraph.get("error_instances") or [],
        key=lambda e: (1 if e.get("conf") == "High" else 0, int(e.get("count") or 1)),
        reverse=True,
    )
    for err in errs:
        if len(lines) >= limit:
            break
        badge = "High-Conf" if err.get("conf") == "High" else (err.get("error_type") or "Gap")
        act = f": {err['action']}" if err.get("action") else ""
        lines.append(f"- {err.get('topic', 'Topic')} [{badge}]{act}")
    for trap in (dual_hypergraph.get("web_traps") or []):
        if len(lines) >= limit:
            break
        if trap.get("pair_source") and trap.get("pair_target"):
            lines.append(f"- {trap['pair_source']} vs. {trap['pair_target']} (web trap)")
        elif trap.get("trap_text"):
            lines.append(f"- {trap.get('topic', 'Concept')}: {_lector_truncate(trap['trap_text'], 80)}")
    return "\n".join(lines[:limit]) or "- None linked yet."



