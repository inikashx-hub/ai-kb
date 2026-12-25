from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import random
import re
import struct
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

CORE_DIR = Path("core")

from kb_parse import (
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

from kb_build.constants import (
    CORE_SUBJECTS,
    DEFAULT_EXAM,
    FENCE,
    MAX_PART_BYTES,
    MEGA_SESSION_RAW_PARTS,
    RAW_BASE,
    SEMANTIC_HEADER_END,
    SEMANTIC_HEADER_START,
    SUBJECT_ALIASES,
    SUBJECT_RANK,
)

def _sha1_short_local(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:4]

def _clean_display_title_local(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")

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

    prev_rule = False
    for ln in lines:
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", ln)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                blank_streak = 0
                prev_rule = False
                out.append(ln)
                continue
            s = ln.strip()
            if s in {"---", "***", "___"}:
                if out and not prev_rule:
                    out.append("---")
                    prev_rule = True
                blank_streak = 0
                continue
            if not s:
                blank_streak += 1
                if blank_streak <= 1:
                    out.append("")
            else:
                blank_streak = 0
                prev_rule = False
                out.append(ln.rstrip())
        else:
            out.append(ln)
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", ln):
                in_fence = False
                fence_char = ""
                fence_len = 0
    while out and out[-1] in {"", "---"}:
        out.pop()
    return "\n".join(out).strip()


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower()
    return slug or "general"


def short_slug(name: str, max_len: int = 36) -> str:
    s = sanitize_slug(name)
    if len(s) <= max_len:
        return s
    return f"{s[: max(8, max_len - 5)].rstrip('-')}-{_sha1_short_local(s)}"


def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq", "di", "sbi", "po", "ibps"} else w.capitalize()
        for w in s.split()
    ) or "General"


def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)


def parse_topic_mastery_path(p: Path) -> tuple[str, str, str, str]:
    rel = p.relative_to(CORE_DIR / "topic-mastery").parts
    if len(rel) >= 3:
        exam = sanitize_slug(rel[0])
        subj = normalize_subject(rel[1], "general-awareness")[0]
        t_slug = short_slug(Path(rel[2]).stem, 36)
        return exam, subj, t_slug, prettify_label(Path(rel[2]).stem)
    if len(rel) == 2:
        subj = normalize_subject(rel[0], "general-awareness")[0]
        t_slug = short_slug(Path(rel[1]).stem, 36)
        return DEFAULT_EXAM, subj, t_slug, prettify_label(Path(rel[1]).stem)
    stem = p.stem.lower()
    for prefix in ("general-awareness-", "reasoning-", "english-", "maths-", "miscellaneous-"):
        if stem.startswith(prefix):
            subj = prefix.rstrip("-")
            raw_t = stem[len(prefix) :]
            return DEFAULT_EXAM, subj, short_slug(raw_t, 36), prettify_label(raw_t)
    return DEFAULT_EXAM, "general-awareness", short_slug(stem, 36), prettify_label(stem)


def infer_exam_subject_topic(
    path: Path, clean_title: str, base_root: str, fm_meta: dict[str, str] | None = None
) -> tuple[str, str, str, str, str]:
    fm = fm_meta or {}
    parts = path.parts
    exam = sanitize_slug(fm["exam"]) if fm.get("exam") else DEFAULT_EXAM
    topic_folder = ""

    if len(parts) >= 4 and parts[0] == base_root and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(parts[2])
        raw_subj = parts[3] if len(parts) >= 5 else ("general-awareness" if base_root == "kb" else "miscellaneous")
        subj_slug, subj_label = normalize_subject(raw_subj, "general-awareness" if base_root == "kb" else "miscellaneous")
        if len(parts) >= 6:
            topic_folder = " ".join(parts[4:-1])
    elif len(parts) > 2 and parts[0] == base_root:
        subj_slug, subj_label = normalize_subject(parts[1], "general-awareness" if base_root == "kb" else "miscellaneous")
        if len(parts) > 3:
            topic_folder = " ".join(parts[2:-1])
    elif base_root == "kb":
        subj_slug, subj_label = "general-awareness", "General Awareness"
    else:
        subj_slug, subj_label = "miscellaneous", "Miscellaneous"

    if fm.get("topic"):
        t_label = " ".join(fm["topic"].split())
        t_slug = short_slug(t_label, 36)
    elif topic_folder:
        t_label = prettify_label(topic_folder)
        t_slug = short_slug(topic_folder, 36)
    else:
        t = _clean_display_title_local(clean_title)
        t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
        t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
        t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
        t_label = " ".join(t.split()).strip(" -_:.") or clean_title
        t_slug = short_slug(t_label, 36)

    return exam, subj_slug, subj_label, t_slug, t_label


def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")


def make_chapter_slug(num: int, title: str) -> str:
    body_slug = short_slug(title, 32).strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"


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
    raw = text.encode("utf-8", errors="replace")
    out: list[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        end = min(n, pos + step)
        if end < n:
            while end > pos and (raw[end] & 0xC0) == 0x80:
                end -= 1
            if end == pos:
                end = min(n, pos + step)
        piece = raw[pos:end].decode("utf-8", errors="ignore")
        if piece:
            out.append(piece)
        pos = max(end, pos + 1)
    return out


def truncate_lines_to_bytes(text: str, max_bytes: int) -> str:
    if utf8_len(text) <= max_bytes:
        return text
    out_lines: list[str] = []
    cur_bytes = 0
    for ln in text.splitlines():
        lb = utf8_len(ln) + 1
        if cur_bytes + lb > max_bytes:
            break
        out_lines.append(ln)
        cur_bytes += lb
    return "\n".join(out_lines).rstrip() + "\n"


def split_plain_large_body_rich(body: str, max_bytes: int, context_prefix: str = "") -> list[dict]:
    """Fence-aware <=30KB splitter tracking turn ranges, fraction spans, and all User questions."""
    total_len = max(1, len(body))
    if utf8_len(body) <= max_bytes and not context_prefix:
        qs = extract_all_user_questions_from_chunk(body)
        turns = len(re.findall(r"(?m)^##\s+User\s*$", body))
        return [{
            "text": body,
            "turn_start": 1 if turns >= 1 else 0,
            "turn_end": turns,
            "frac_start": 0.0,
            "frac_end": 1.0,
            "questions": qs,
        }]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 96)
    lines = body.splitlines(keepends=True)
    n = len(lines)
    if n == 0:
        return [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]

    in_fence_at: list[bool] = []
    fence_hdr_at: list[str] = []
    fence_tok_at: list[str] = []
    line_char_start: list[int] = []
    line_turn_num: list[int] = []
    line_heading_at: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    active_hdr = ""
    active_tok = ""
    active_heading = ""
    char_pos = 0
    turn_counter = 0

    for ln in lines:
        line_char_start.append(char_pos)
        char_pos += len(ln)
        in_fence_at.append(in_fence)
        fence_hdr_at.append(active_hdr if in_fence else "")
        fence_tok_at.append(active_tok if in_fence else "")
        line_heading_at.append(active_heading)
        s = ln.rstrip("\r\n")
        if not in_fence:
            m = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s)
            if m and not (m.group(1).startswith("`") and "`" in (m.group(2) or "")):
                in_fence = True
                fence_char = m.group(1)[0]
                fence_len = len(m.group(1))
                active_hdr = s
                active_tok = m.group(1)
            elif re.match(r"^##\s+User\s*$", s):
                turn_counter += 1
                active_heading = ""
            else:
                mh = re.match(r"^#{1,3}\s+(.+)$", s)
                if mh:
                    htxt = strip_md_noise(mh.group(1))
                    if htxt and htxt.lower() not in {"user", "model", "other"}:
                        active_heading = htxt[:72]
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s):
                in_fence = False
                fence_char = ""
                fence_len = 0
                active_hdr = ""
                active_tok = ""
        line_turn_num.append(turn_counter)

    chunks: list[dict] = []
    start = 0
    soft_floor = int(budget * 0.50)
    pref_floor = int(budget * 0.68)

    while start < n:
        prefix = ""
        if chunks and context_prefix:
            prefix += context_prefix + "\n\n"
        elif chunks and not in_fence_at[start] and line_heading_at[start] and not lines[start].lstrip().startswith("#"):
            prefix += f"## [Continued: {line_heading_at[start]}]\n\n"
        if in_fence_at[start]:
            hdr = fence_hdr_at[start] or FENCE
            prefix += hdr + "\n"

        cur_bytes = utf8_len(prefix)
        if cur_bytes + utf8_len(lines[start]) > budget:
            raw_ln = lines[start]
            close_tok = fence_tok_at[start] or FENCE
            reserve_close = (len(close_tok) + 2) if in_fence_at[start] else 0
            for piece in split_utf8_safe(raw_ln, max(2_000, budget - cur_bytes - reserve_close - 32)):
                part = (prefix + piece).strip()
                if in_fence_at[start]:
                    part += f"\n{close_tok}"
                if part:
                    t_num = line_turn_num[start]
                    chunks.append({
                        "text": part,
                        "turn_start": t_num,
                        "turn_end": t_num,
                        "frac_start": line_char_start[start] / total_len,
                        "frac_end": (line_char_start[start] + len(raw_ln)) / total_len,
                        "questions": extract_all_user_questions_from_chunk(part),
                    })
            start += 1
            continue

        pref_turn = pref_head = pref_qa = pref_blank = pref_line = -1
        best_turn = best_head = best_qa = best_blank = best_line = -1
        end = start

        while end < n:
            ln = lines[end]
            lb = utf8_len(ln)
            if end > start and cur_bytes + lb > budget:
                break
            if end > start and cur_bytes >= soft_floor and not in_fence_at[end]:
                is_pref = cur_bytes >= pref_floor
                if re.match(r"^##\s+User\b", ln):
                    best_turn = end
                    if is_pref:
                        pref_turn = end
                elif re.match(r"^#{1,2}\s+\S", ln):
                    best_head = end
                    if is_pref:
                        pref_head = end
                elif re.match(r"^(?:[#\s*\-]*)?(?:Q?\d{1,4}[.)])\s+\S", ln.strip()):
                    best_qa = end
                    if is_pref:
                        pref_qa = end
                elif ln.strip() == "":
                    best_blank = end + 1
                    if is_pref:
                        pref_blank = end + 1
                best_line = end
                if is_pref:
                    pref_line = end
            cur_bytes += lb
            end += 1

        split_idx = n if end >= n else next(
            (c for c in (pref_turn, pref_head, pref_qa, pref_blank, pref_line, best_turn, best_head, best_qa, best_blank, best_line, end) if c > start),
            end,
        )
        chunk_txt = (prefix + "".join(lines[start:split_idx])).rstrip()
        if split_idx < n and in_fence_at[split_idx]:
            tok = fence_tok_at[split_idx] or FENCE
            chunk_txt += f"\n{tok}"

        if chunk_txt.strip():
            ts = next((line_turn_num[k] for k in range(start, split_idx) if line_turn_num[k] > 0), line_turn_num[start])
            te = max(line_turn_num[start:split_idx] or [0])
            c0 = line_char_start[start]
            c1 = line_char_start[split_idx] if split_idx < n else total_len
            chunks.append({
                "text": chunk_txt.strip(),
                "turn_start": ts,
                "turn_end": te,
                "frac_start": c0 / total_len,
                "frac_end": c1 / total_len,
                "questions": extract_all_user_questions_from_chunk(chunk_txt),
            })
        start = split_idx

    return chunks or [{"text": body, "turn_start": 0, "turn_end": 0, "frac_start": 0.0, "frac_end": 1.0, "questions": []}]


def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False
    toc_lines_seen = 0
    fence_char, fence_len = "", 0

    for line in body.splitlines(keepends=True):
        s_line = line.rstrip("\r\n")
        if not in_fence:
            m_f = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$", s_line)
            if m_f and not (m_f.group(1).startswith("`") and "`" in (m_f.group(2) or "")):
                in_fence = True
                fence_char = m_f.group(1)[0]
                fence_len = len(m_f.group(1))
        else:
            if re.match(rf"^[ \t]{{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", s_line):
                in_fence = False
                fence_char = ""
                fence_len = 0

        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
                toc_lines_seen = 0
            if in_toc:
                if s_line.strip() in {"---", "***", "___"} and toc_lines_seen >= 2:
                    in_toc = False
                elif re.match(r"^#{1,3}\s+\S", s_line) and toc_lines_seen >= 2:
                    in_toc = False
                elif re.search(r"\b\d{1,2}\.\s+[A-Z]", s_line):
                    toc_lines_seen += 1
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw_name = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw_name}"
                in_toc = False
                seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters)
            if ch_hit and (seen_qa or not in_toc or (re.match(r"^#{1,3}\s+", s_line) and toc_lines_seen >= 1)):
                in_toc = False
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
            chunks.append({
                "num": sec["num"],
                "title": sec["title"],
                "raw_name": sec["raw_name"],
                "text": text,
                "frac_start": 0.0,
                "frac_end": 1.0,
                "questions": extract_all_user_questions_from_chunk(text),
            })
            continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else ""
        for piece in split_plain_large_body_rich(text, max_bytes, context_prefix=ctx):
            chunks.append({
                "num": sec["num"],
                "title": sec["title"],
                "raw_name": sec["raw_name"],
                "text": piece["text"],
                "frac_start": piece["frac_start"],
                "frac_end": piece["frac_end"],
                "questions": piece["questions"],
            })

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

    title = _clean_display_title_local(fallback_title or path.stem)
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
                    title = _clean_display_title_local(m_h1.group(1).strip())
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
                if re.match(r"^##\s+User\s*$", ln) and len(prompts) < 8:
                    j = i + 1
                    p_buf: list[str] = []
                    while j < len(lines) and not re.match(r"^(---|##\s+(Model|User|Other)\b|#{1,3}\s+)", lines[j].strip()):
                        s = lines[j].strip()
                        if s and not s.startswith("[Attachment:"):
                            p_buf.append(s)
                            if len(" ".join(p_buf)) >= 110:
                                break
                        j += 1
                    compact = " ".join(" ".join(p_buf).split())
                    if compact:
                        prompts.append(compact[:95] + ("..." if len(compact) > 95 else ""))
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
        "prompts": prompts[:6],
        "sections": sections[:12],
        "bold_terms": bold_terms[:16],
        "preview": make_preview(text) if not is_chat else "",
        "is_chat": is_chat,
    }


def format_file_block(rel_path: Path, body: str, part_label: str = "", q_map: list[str] | None = None) -> str:
    label = f" {part_label}" if part_label else ""
    q_hdr = ""
    if q_map:
        q_str = build_compact_qmap(q_map, max_bytes=1200)
        if q_str:
            q_hdr = f"<!-- Q-MAP: {q_str} -->\n"
    return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n{q_hdr}\n{body}\n"
