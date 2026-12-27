"""Chapter splitting, contextual slice headers, compendium checks, and embedding payloads."""

from __future__ import annotations

import re
from pathlib import Path

from kb_parse import (
    extract_toc_chapters,
    match_known_chapter as _kb_match_known_chapter,
    strip_md_noise,
)
from kb_semantic.constants import (
    COMPENDIUM_MIN_CHARS,
    MAX_EMBED_TEXT_CHARS,
    MAX_KB_CHAPTER_VECTORS,
    MAX_KB_PER_CHAPTER_VECTORS,
    STRUCTURED_COMPENDIUM_MIN_CHARS,
    clean_display_title,
    sha1_text,
)

def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str] | None:
    hit = _kb_match_known_chapter(line, known_chapters)
    return (hit[0], hit[1]) if hit else None


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= STRUCTURED_COMPENDIUM_MIN_CHARS:
        return False
    if re.search(r"(?m)^##\s+(User|Model)\b", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    has_toc = "table of contents" in head_low or "included topic chapters" in head_low
    q_count = len(re.findall(r"(?m)^(?:[#\s*\-]*)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    is_structured_qa = has_toc or (q_count >= 8 and ans_count >= 5)
    if len(text) > COMPENDIUM_MIN_CHARS:
        return is_structured_qa
    return is_structured_qa


_GENERIC_CTX_LABELS = {
    "statements",
    "statement",
    "conclusions",
    "conclusion",
    "overview",
    "summary",
    "notes",
    "note",
    "introduction",
    "intro",
    "answer",
    "answers",
    "solution",
    "solutions",
    "question",
    "questions",
    "examples",
    "example",
    "table",
    "details",
    "misc",
}

_CTX_META_PREFIX_RE = re.compile(
    r"^(?:>\s*)?(?:source|updated|last updated|engine|cumulative sessions? folded|"
    r"current baseline|session log|generated|compiled|tags?|subject|exam|status|date)\s*:",
    re.I,
)


def _is_meaningful_ctx_text(text: str, min_len: int = 12) -> bool:
    cleaned = re.sub(r"[*_`:#|]+", " ", str(text or "")).strip()
    cleaned = " ".join(cleaned.split())
    if len(cleaned) < min_len:
        return False
    low = cleaned.lower().rstrip(".:;,")
    if low in _GENERIC_CTX_LABELS:
        return False
    words = [w for w in re.split(r"\s+", low) if any(ch.isalnum() for ch in w)]
    if len(words) < 2 and len(low) < 18:
        return False
    return True


def _trim_cols_part(cols: list[str], max_len: int = 76) -> str:
    kept: list[str] = []
    cur = "Cols: "
    for col in cols[:5]:
        c = " ".join(str(col or "").split()).strip()
        if not c:
            continue
        sep = ", " if kept else ""
        if len(cur) + len(sep) + len(c) <= max_len:
            cur += sep + c
            kept.append(c)
        elif not kept:
            cut = c[: max(0, max_len - len(cur))].rsplit(" ", 1)[0].strip()
            if cut:
                cur += cut
                kept.append(cut)
            break
        else:
            break
    return cur.strip() if kept else ""


def extract_window_context_hint(window_text: str, max_len: int = 72) -> str:
    """
    Zero-LLM deterministic contextual hint for a chunk window (arXiv:2504.19754):
    Extracts the first compact markdown heading, bold subheader, numbered question/section,
    or markdown table header without rewriting chunk content.
    """
    lines = [raw_ln.strip() for raw_ln in str(window_text or "").splitlines()[:8] if raw_ln.strip()]
    for ln in lines:
        if _CTX_META_PREFIX_RE.match(ln):
            continue
        m = re.match(r"^#{1,6}\s+(.+)$", ln)
        if m:
            hint = re.sub(r"[*_`]+", "", m.group(1)).strip().rstrip(":")
            if _is_meaningful_ctx_text(hint, min_len=8):
                return hint[:max_len].strip()
        if ln.startswith("**") and ln.endswith("**") and 4 <= len(ln) <= max_len + 4:
            hint = ln.strip("* ").strip().rstrip(":")
            if _is_meaningful_ctx_text(hint, min_len=8):
                return hint[:max_len].strip()
    for ln in lines:
        if ln.startswith("|") and ln.endswith("|") and not re.match(r"^\|[\s:\-|]+\|$", ln):
            cols = [re.sub(r"[*_`]+", "", c).strip() for c in ln.strip("|").split("|") if c.strip()]
            if len(cols) >= 2:
                return _trim_cols_part(cols, max_len=max_len).replace("Cols:", "Table:", 1).strip()
        m_num = re.match(r"^(?:Q\d+[.):]\s+|(?:\d+\.)+\s+[A-Z]).+$", ln)
        if m_num:
            clean = re.sub(r"[*_`]+", "", ln).strip()
            if _is_meaningful_ctx_text(clean, min_len=10):
                return clean[:max_len].strip()
    return ""


def extract_part1_context_anchor(first_text: str, max_len: int = 160) -> str:
    """
    Extract a compact deterministic anchor from Part 1 of a chapter/doc:
    table column names (if a table appears early) plus the first key formula/rule/stem line,
    capped cleanly at ~160 chars so mid-chapter slices (Part 2..N) retain schema & rules.
    """
    cols_part = ""
    rule_part = ""
    for raw_ln in str(first_text or "").splitlines()[:60]:
        ln = raw_ln.strip()
        if not ln or ln.startswith(("Chapter:", "Context:", "Anchor:", "Prev:", "<!--")):
            continue
        if _CTX_META_PREFIX_RE.match(ln):
            continue
        if ln.startswith("|") and ln.endswith("|"):
            if not re.match(r"^\|[\s:\-|]+\|$", ln) and not cols_part:
                cols = [re.sub(r"[*_`]+", "", c).strip() for c in ln.strip("|").split("|") if c.strip()]
                if len(cols) >= 2:
                    cols_part = _trim_cols_part(cols, max_len=76)
            continue
        if re.match(r"^#{1,6}\s+", ln) or re.match(r"^[\-*_]{3,}$", ln):
            continue
        clean = re.sub(r"[*_`]+", "", ln).lstrip("-•*> ").strip()
        clean = " ".join(clean.replace("|", " ").split())
        if _CTX_META_PREFIX_RE.match(clean) or re.match(r"^note\s*:", clean, re.I):
            continue
        if _is_meaningful_ctx_text(clean, min_len=16) and not rule_part:
            rule_part = clean
        if cols_part and rule_part:
            break

    if cols_part and rule_part:
        joined = f"{cols_part}; {rule_part}"
    else:
        joined = cols_part or rule_part
    if len(joined) <= max_len:
        return joined
    cut = joined[: max_len - 3].rsplit(" ", 1)[0].strip()
    return (cut or joined[: max_len - 3]).strip() + "..."


def extract_prev_slice_tail(prev_text: str, max_len: int = 120) -> str:
    """
    Extract the last non-empty sentence/clause from Part i-1 so mid-chapter slices preserve
    local referent continuity across chunk boundaries.
    """
    clean_lines: list[str] = []
    for raw_ln in str(prev_text or "").splitlines():
        ln = raw_ln.strip()
        if not ln or ln.startswith(("Chapter:", "Context:", "Anchor:", "Prev:", "<!--")):
            continue
        if re.match(r"^[\-*_=]{3,}$", ln):
            continue
        if _CTX_META_PREFIX_RE.match(ln):
            continue
        clean_lines.append(ln)
    if not clean_lines:
        return ""
    tail_block = " ".join(clean_lines[-3:])
    tail_block = re.sub(r"[*_`]+", "", tail_block)
    tail_block = " ".join(tail_block.replace("|", " ").split()).strip()
    if not tail_block:
        return ""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?।])\s+", tail_block) if s.strip()]
    last_sent = ""
    for cand in reversed(sentences):
        if _is_meaningful_ctx_text(cand, min_len=14):
            last_sent = cand
            break
    if not last_sent:
        return ""
    if len(last_sent) <= max_len:
        return last_sent
    tail_slice = last_sent[-(max_len - 3) :]
    if " " in tail_slice:
        tail_slice = tail_slice.split(" ", 1)[1]
    return "..." + tail_slice.strip()


def _strip_slice_prefix_lines(text: str) -> str:
    lines = str(text or "").splitlines()
    idx = 0
    while idx < len(lines) and (
        lines[idx].startswith("Chapter: ")
        or lines[idx].startswith("Context: ")
        or lines[idx].startswith("Anchor: ")
        or lines[idx].startswith("Prev: ")
    ):
        idx += 1
    return "\n".join(lines[idx:]).lstrip("\n")


def _build_contextual_slice_header(
    ch_title: str,
    idx: int,
    tot: int,
    doc_context_prefix: str = "",
    window_hint: str = "",
    part1_anchor: str = "",
    prev_tail: str = "",
) -> str:
    parts: list[str] = []
    doc_ctx = " ".join(str(doc_context_prefix or "").replace("|", " ").split())[:80].strip()
    if doc_ctx:
        parts.append(doc_ctx)
    ch_clean = " ".join(str(ch_title or "").replace("|", " ").split())[:80].strip()
    if ch_clean and ch_clean.lower() != doc_ctx.lower():
        parts.append(ch_clean)
    hint_clean = " ".join(str(window_hint or "").replace("|", " ").split())[:72].strip()
    if hint_clean and hint_clean.lower() not in {p.lower() for p in parts}:
        parts.append(hint_clean)
    suffix = f" (Part {idx}/{tot})" if tot > 1 else ""
    header_lines: list[str] = []
    if parts:
        header_lines.append(f"Context: {' | '.join(parts)}{suffix}")
    else:
        header_lines.append(f"Chapter: {ch_title}{suffix}")

    if idx > 1 and tot > 1:
        anchor_clean = " ".join(str(part1_anchor or "").split())[:160].strip()
        if anchor_clean and anchor_clean.lower() not in (hint_clean.lower(), ch_clean.lower()):
            header_lines.append(f"Anchor: {anchor_clean}")
        tail_clean = " ".join(str(prev_tail or "").split())[:120].strip()
        if tail_clean and tail_clean.lower() != anchor_clean.lower():
            header_lines.append(f"Prev: {tail_clean}")

    return "\n".join(header_lines) + "\n"


def slice_chapter_body(
    ch_num: int,
    ch_title: str,
    body: str,
    base_char_start: int,
    max_windows: int = 12,
    doc_context_prefix: str = "",
    include_context_prefix: bool = False,
) -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Sub-slice a long chapter into line-aligned overlapping windows so Q6-Q120+
    inside 40KB+ chapters get full semantic vector coverage with exact char spans.
    When `include_context_prefix=True` or `doc_context_prefix` is non-empty,
    prepends a compact deterministic `Context: <doc> | <chapter> | <heading>` header plus,
    for mid-chapter slices (`Part > 1`), the compact Part-1 anchor and previous-slice tail sentence.
    Returns list of (ch_num, sub_idx, sub_total, ch_title, text, char_start, char_end).
    """
    stripped = body.strip()
    if not stripped:
        return []
    lead_ws = len(body) - len(body.lstrip())
    trail_ws = len(body) - len(body.rstrip())
    clean_start = base_char_start + lead_ws
    clean_end = base_char_start + len(body) - trail_ws
    use_ctx = bool(include_context_prefix or str(doc_context_prefix or "").strip())

    if use_ctx:
        prefix_base = _build_contextual_slice_header(
            ch_title, 1, 1, doc_context_prefix, extract_window_context_hint(stripped)
        )
    else:
        prefix_base = f"Chapter: {ch_title}\n"
    if len(prefix_base) + len(stripped) <= MAX_EMBED_TEXT_CHARS:
        txt = (prefix_base + stripped)[:MAX_EMBED_TEXT_CHARS]
        return [(ch_num, 1, 1, ch_title, txt, clean_start, clean_end)]

    lines = body.splitlines(keepends=True)
    header_budget = (
        min(
            520,
            len(
                _build_contextual_slice_header(
                    ch_title,
                    99,
                    99,
                    doc_context_prefix,
                    "X" * 48,
                    part1_anchor="A" * 160,
                    prev_tail="P" * 120,
                )
            ),
        )
        if use_ctx
        else len(f"Chapter: {ch_title} (Part 99/99)\n")
    )
    budget = max(800, MAX_EMBED_TEXT_CHARS - header_budget)
    overlap_budget = min(180, budget // 4)

    windows: list[tuple[str, int, int]] = []
    cur_buf: list[tuple[str, int, int]] = []
    cur_len = 0
    pos = 0

    def emit_buf(buf: list[tuple[str, int, int]]) -> None:
        if not buf:
            return
        raw_chunk = "".join(x[0] for x in buf)
        w_txt = raw_chunk.strip()
        if not w_txt:
            return
        c0 = buf[0][1] + (len(raw_chunk) - len(raw_chunk.lstrip()))
        c1 = buf[-1][2] - (len(raw_chunk) - len(raw_chunk.rstrip()))
        windows.append((w_txt, c0, c1))

    for ln in lines:
        ln_start = base_char_start + pos
        ln_end = ln_start + len(ln)
        if len(ln) > budget:
            emit_buf(cur_buf)
            cur_buf, cur_len = [], 0
            step = max(200, budget - overlap_budget)
            for step_pos in range(0, len(ln), step):
                raw_piece = ln[step_pos : step_pos + budget]
                piece = raw_piece.strip()
                if piece:
                    p0 = ln_start + step_pos + (len(raw_piece) - len(raw_piece.lstrip()))
                    p1 = ln_start + min(len(ln), step_pos + budget) - (len(raw_piece) - len(raw_piece.rstrip()))
                    windows.append((piece, p0, p1))
                if step_pos + budget >= len(ln):
                    break
            pos += len(ln)
            continue

        if cur_buf and cur_len + len(ln) > budget:
            emit_buf(cur_buf)
            overlap_buf: list[tuple[str, int, int]] = []
            ov_len = 0
            for item in reversed(cur_buf):
                if ov_len + len(item[0]) <= overlap_budget and ov_len + len(item[0]) + len(ln) <= budget:
                    overlap_buf.append(item)
                    ov_len += len(item[0])
                else:
                    break
            overlap_buf.reverse()
            cur_buf = overlap_buf
            cur_len = ov_len

        cur_buf.append((ln, ln_start, ln_end))
        cur_len += len(ln)
        pos += len(ln)

    emit_buf(cur_buf)

    cap = max(1, max_windows)
    if len(windows) > cap:
        step = len(windows) / float(cap)
        windows = [windows[int(i * step)] for i in range(cap)]

    tot = len(windows)
    part1_anchor = extract_part1_context_anchor(body[:8000] or windows[0][0]) if (use_ctx and windows) else ""
    out = []
    for idx, (w_txt, c0, c1) in enumerate(windows, 1):
        if use_ctx:
            prev_tail = extract_prev_slice_tail(windows[idx - 2][0]) if idx > 1 else ""
            hdr = _build_contextual_slice_header(
                ch_title,
                idx,
                tot,
                doc_context_prefix,
                extract_window_context_hint(w_txt),
                part1_anchor=part1_anchor if idx > 1 else "",
                prev_tail=prev_tail,
            )
        else:
            hdr = f"Chapter: {ch_title} (Part {idx}/{tot})\n" if tot > 1 else prefix_base
        out.append((ch_num, idx, tot, ch_title, (hdr + w_txt)[:MAX_EMBED_TEXT_CHARS], c0, c1))
    return out


def split_kb_chapters(txt: str, book_stem: str = "") -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Split a compendium into chapter sub-slices:
    [(ch_num, sub_idx, sub_total, ch_title, embed_text, char_start, char_end), ...]
    """
    known_chapters = extract_toc_chapters(txt)
    raw_sections: list[tuple[int, str, list[tuple[str, int, int]]]] = []

    if known_chapters:
        by_num: dict[int, dict] = {}
        cur_items: list[tuple[str, int, int]] = []
        pre_items: list[tuple[str, int, int]] = []
        cur_num, cur_title = 0, "Header / TOC"
        pos = 0
        in_toc, seen_qa, in_fence, seen_toc_first = False, False, False, False
        seen_toc_nums: set[int] = set()

        def flush_cur() -> None:
            if not cur_items or cur_num <= 0:
                return
            sec_raw = "".join(x[0] for x in cur_items)
            if not sec_raw.strip():
                return
            c0 = cur_items[0][1]
            c1 = cur_items[-1][2]
            prev = by_num.get(cur_num)
            if prev:
                prev["chunks"].append((sec_raw, c0, c1))
            else:
                by_num[cur_num] = {"num": cur_num, "title": cur_title, "chunks": [(sec_raw, c0, c1)]}

        first_known_num = known_chapters[0][0]
        for line in txt.splitlines(keepends=True):
            ln_start = pos
            ln_end = pos + len(line)
            s_line = line.strip()
            if s_line.startswith("```"):
                in_fence = not in_fence
            low = line.lower()
            if not in_fence:
                if "included topic chapters" in low or "table of contents" in low:
                    in_toc = True
                    seen_toc_first = False
                    pre_items.clear()
                    pos = ln_end
                    continue

                ch_hit = match_known_chapter(line, known_chapters)
                cleaned_ln = strip_md_noise(line)
                has_q_count = bool(re.search(r"(?:\(\d+(?:\s*Qs?)?\)|[/\-–—|:]\s*\d+\s*Qs?|\b\d+\s*Qs?)\s*$", cleaned_ln, re.I))
                is_md_heading = bool(re.match(r"^#{1,3}\s+", s_line))

                if in_toc and not seen_qa:
                    if ch_hit:
                        is_first_ch = ch_hit[0] == first_known_num
                        has_real_prev = len(cur_items) >= 3 and sum(len(x[0]) for x in cur_items) >= 180
                        if has_real_prev or (is_first_ch and (has_q_count or is_md_heading or seen_toc_first)):
                            in_toc = False
                        elif (ch_hit[0] in seen_toc_nums) and (has_q_count or is_md_heading):
                            in_toc = False
                        else:
                            seen_toc_nums.add(ch_hit[0])
                            if is_first_ch:
                                seen_toc_first = True
                            pos = ln_end
                            continue
                    else:
                        inline_nums = [int(n) for n in re.findall(r"\b(0?[1-9]|[1-9]\d|1\d\d)\.\s+[A-Z]", line)]
                        if len(inline_nums) >= 2:
                            seen_toc_nums.update(inline_nums)
                            if first_known_num in seen_toc_nums:
                                seen_toc_first = True
                            pos = ln_end
                            continue
                        if s_line in {"---", "***", "___"} and len(seen_toc_nums) >= 2:
                            in_toc = False
                        elif is_md_heading and len(seen_toc_nums) >= 2:
                            in_toc = False

                if "answer:" in low:
                    if not seen_qa and cur_num == 0:
                        cur_num = first_known_num
                        cur_title = f"{cur_num}. {known_chapters[0][1]}"
                        cur_items = list(pre_items)
                        pre_items.clear()
                    in_toc = False
                    seen_qa = True

                if ch_hit and (seen_qa or not in_toc):
                    flush_cur()
                    cur_num, cur_title = ch_hit
                    cur_items = [(line, ln_start, ln_end)]
                    pre_items.clear()
                    pos = ln_end
                    continue

            if cur_num > 0:
                cur_items.append((line, ln_start, ln_end))
            elif not in_toc:
                if not line.strip():
                    pre_items.clear()
                else:
                    pre_items.append((line, ln_start, ln_end))
            pos = ln_end

        flush_cur()
        for k in sorted(by_num.keys()):
            s = by_num[k]
            chunks = s["chunks"]
            # Drop single-line TOC stub if an actual body chunk also exists for this chapter
            if len(chunks) > 1:
                filtered = [
                    ch for ch in chunks
                    if len([ln for ln in ch[0].splitlines() if ln.strip()]) > 1 or len(ch[0].strip()) >= 140
                ]
                if filtered:
                    chunks = filtered
            if chunks:
                raw_sections.append((s["num"], s["title"], chunks))

    if not raw_sections:
        heading_re = re.compile(r"(?m)^(#{1,3}\s+.+|(?:0?[1-9]|[1-9]\d|1\d\d)\.\s+[A-Z][^\n]{2,100})$")
        matches = list(heading_re.finditer(txt))
        if len(matches) >= 3:
            for idx, m in enumerate(matches):
                start = m.start()
                end = matches[idx + 1].start() if idx + 1 < len(matches) else len(txt)
                raw_slice = txt[start:end]
                if len(raw_slice.strip()) < 180:
                    continue
                ch_title = strip_md_noise(m.group(1))[:70]
                raw_sections.append((len(raw_sections) + 1, ch_title, [(raw_slice, start, end)]))

    if not raw_sections:
        step = max(2000, len(txt) // min(MAX_KB_CHAPTER_VECTORS, max(1, len(txt) // 2000)))
        for idx, p0 in enumerate(range(0, len(txt), step), 1):
            p1 = min(len(txt), p0 + MAX_EMBED_TEXT_CHARS - 40)
            if txt[p0:p1].strip():
                raw_sections.append((idx, f"Part {idx}", [(txt[p0:p1], p0, p1)]))
            if len(raw_sections) >= MAX_KB_CHAPTER_VECTORS:
                break

    if not raw_sections:
        fallback_title = clean_display_title(book_stem) if book_stem else "Overview"
        end_p = min(len(txt), MAX_EMBED_TEXT_CHARS - 40)
        raw_sections = [(1, fallback_title, [(txt[:end_p], 0, end_p)])]

    all_ch_windows: list[tuple[int, str, list[tuple[int, int, int, str, str, int, int]]]] = []
    for ch_num, ch_title, chunks in raw_sections:
        ch_windows: list[tuple[int, int, int, str, str, int, int]] = []
        for body_raw, c0, _c1 in chunks:
            ch_windows.extend(
                slice_chapter_body(
                    ch_num,
                    ch_title,
                    body_raw,
                    c0,
                    max_windows=MAX_KB_PER_CHAPTER_VECTORS,
                    doc_context_prefix=book_stem,
                    include_context_prefix=True,
                )
            )
        if ch_windows:
            all_ch_windows.append((ch_num, ch_title, ch_windows))

    total_w = sum(len(cw[2]) for cw in all_ch_windows)
    allocs = [len(cw[2]) for cw in all_ch_windows]
    if total_w > MAX_KB_CHAPTER_VECTORS and all_ch_windows:
        allocs = [
            max(1 if len(cw[2]) == 1 else 2, int(round(MAX_KB_CHAPTER_VECTORS * (len(cw[2]) / total_w))))
            for cw in all_ch_windows
        ]
        while sum(allocs) > MAX_KB_CHAPTER_VECTORS:
            idx_max = max(range(len(allocs)), key=lambda idx: allocs[idx])
            if allocs[idx_max] <= 1:
                break
            allocs[idx_max] -= 1

    slices: list[tuple[int, int, int, str, str, int, int]] = []
    for (ch_num, ch_title, ch_windows), cap in zip(all_ch_windows, allocs):
        if len(ch_windows) > cap:
            step = len(ch_windows) / float(cap)
            ch_windows = [ch_windows[int(i * step)] for i in range(cap)]
        tot = len(ch_windows)
        raw_bodies = [_strip_slice_prefix_lines(w[4]) for w in ch_windows]
        part1_anchor = extract_part1_context_anchor("\n".join(raw_bodies[:3])) if raw_bodies else ""
        for s_idx, (w, body_part) in enumerate(zip(ch_windows, raw_bodies), 1):
            prev_tail = extract_prev_slice_tail(raw_bodies[s_idx - 2]) if s_idx > 1 else ""
            hdr = _build_contextual_slice_header(
                ch_title,
                s_idx,
                tot,
                doc_context_prefix=book_stem,
                window_hint=extract_window_context_hint(body_part),
                part1_anchor=part1_anchor if s_idx > 1 else "",
                prev_tail=prev_tail,
            )
            slices.append((ch_num, s_idx, tot, ch_title, (hdr + body_part)[:MAX_EMBED_TEXT_CHARS], w[5], w[6]))

    return slices[:MAX_KB_CHAPTER_VECTORS]


def make_embed_payload(doc_title: str, raw_text: str) -> tuple[str, str]:
    """Official gemini-embedding-2 asymmetric document prefix: title: {title} | text: {content}"""
    t = " ".join(str(doc_title or "none").replace("|", " ").split())[:100] or "none"
    content = raw_text.encode("utf-8", "replace").decode("utf-8").strip()[:MAX_EMBED_TEXT_CHARS]
    prefixed = f"title: {t} | text: {content}"
    return prefixed, sha1_text(prefixed)
