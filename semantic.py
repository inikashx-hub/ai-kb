import base64
import hashlib
import json
import math
import os
import re
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

try:
    import numpy as np
except ImportError:
    np = None

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
DISTILLED_KB_DIR = DISTILLED_DIR / "kb"
KB_DIR = Path("kb")
CORE_DIR = Path("core")
TRACKER_DIR = Path("tracker")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
EMBED_SHARDS_DIR = TRACKER_DIR / "embeddings"
LEGACY_EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
SYNTHESIS_PATH = CORE_DIR / "Semantic Synthesis.md"
SKIP_CORE_FILES = {"Semantic Synthesis.md", "Daily Practice Brief.md", "Daily Rapid-Fire Deck.json"}

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"

EXCLUDED_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("SEMANTIC_EXCLUDE_SUBJECTS", "miscellaneous").split(",")
    if s.strip()
}

EMBED_MODEL = "gemini-embedding-2"
EMBED_DIMS = 768  # MRL full stored dim; build-kb.py slices [:256] + int8 for 4G browser shards
EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "40"))
MAX_EMBED_TEXT_CHARS = 2200
MAX_KB_CHAPTER_VECTORS = int(os.environ.get("MAX_KB_CHAPTER_VECTORS", "200"))
COMPENDIUM_MIN_CHARS = 40_000
MAX_SYNTHESIS_CHARS = 24_000
DUPLICATE_THRESHOLD = 0.90

SYNTH_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "MEDIUM"),
    ("gemini-3.6-flash", "HIGH"),
]

MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
}

SUBJECT_ALIASES = {
    "distilled": "distilled",
    "maths": "maths",
    "math": "maths",
    "quant": "maths",
    "quantitative-aptitude": "maths",
    "reasoning": "reasoning",
    "logical-reasoning": "reasoning",
    "english": "english",
    "general-awareness": "general-awareness",
    "ga": "general-awareness",
    "banking-ga": "general-awareness",
    "gk": "general-awareness",
    "books": "general-awareness",
    "kb": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}

STOPWORDS = {
    "this", "that", "with", "from", "have", "what", "when", "where", "which",
    "your", "will", "into", "about", "there", "these", "those", "their", "then",
    "than", "some", "such", "also", "only", "more", "most", "very", "just",
    "like", "been", "were", "they", "them", "here", "each", "file", "part",
    "chat", "distilled", "summary", "takeaways", "model", "user", "using",
}


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception:
            pass
    return datetime.now(timezone(timedelta(hours=-8))).date().isoformat()


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    data = load_json_safe(QUOTA_PATH, {})
    if isinstance(data, dict) and data.get("pacific_date") == p_day:
        data.setdefault("counts", {})
        data.setdefault("exhausted", {})
        return data
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}}


def save_quota_state(qstate: dict) -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    QUOTA_PATH.write_text(json.dumps(qstate, indent=2, ensure_ascii=False), encoding="utf-8")


def record_quota_hit(qstate: dict, model: str, exhausted: bool = False) -> None:
    counts = qstate.setdefault("counts", {})
    counts[model] = int(counts.get(model, 0)) + 1
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def is_daily_quota_error(full_err_txt: str) -> bool:
    low = full_err_txt.lower()
    return any(tok in low for tok in ("perday", "generaterequestsperday", "free_tier_requests", "rpd", "daily"))


def parse_synth_specs() -> list[tuple[str, str]]:
    raw = os.environ.get("GEMINI_SYNTH_MODELS", "").strip()
    if not raw:
        return list(SYNTH_SPECS_DEFAULT)
    out: list[tuple[str, str]] = []
    for tok in raw.split(","):
        tok = tok.strip()
        if not tok:
            continue
        if ":" in tok:
            m, lvl = tok.split(":", 1)
            m, lvl = m.strip(), lvl.strip().upper()
        else:
            m = tok
            lvl = dict(SYNTH_SPECS_DEFAULT).get(m, "MEDIUM")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = "LOW" if lvl == "MINIMAL" and "LOW" in allowed else "MEDIUM"
        out.append((m, lvl))
    return out or list(SYNTH_SPECS_DEFAULT)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or "miscellaneous"


def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)


def parse_topic_mastery_path(p: Path) -> tuple[str, str, str]:
    """Parse core/topic-mastery/<exam>/<subj>/<topic>.md (with fallback for flat paths)."""
    rel = p.relative_to(CORE_DIR / "topic-mastery").parts
    if len(rel) >= 3:
        return sanitize_slug(rel[0]), canonical_subject(rel[1]), sanitize_slug(Path(rel[2]).stem)
    stem = p.stem.lower()
    for prefix in ("general-awareness-", "reasoning-", "english-", "maths-"):
        if stem.startswith(prefix):
            return DEFAULT_EXAM, prefix.rstrip("-"), sanitize_slug(stem[len(prefix) :])
    return DEFAULT_EXAM, "core", sanitize_slug(stem)


def infer_path_exam_subject(rel: str, root_name: str) -> tuple[str, str]:
    parts = Path(rel).parts
    if len(parts) >= 4 and parts[0] == root_name and sanitize_slug(parts[1]) == "exams":
        exam = sanitize_slug(parts[2])
        subj = canonical_subject(parts[3]) if len(parts) >= 5 else ("general-awareness" if root_name == "kb" else "miscellaneous")
        return exam, subj
    if len(parts) >= 3 and parts[0] == root_name:
        return DEFAULT_EXAM, canonical_subject(parts[1])
    return DEFAULT_EXAM, ("general-awareness" if root_name == "kb" else "miscellaneous")


def encode_f16_b64(vec: list[float]) -> str:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    unit = [max(-65500.0, min(65500.0, float(v) / norm)) for v in vec]
    raw = struct.pack(f"<{len(unit)}e", *unit)
    return base64.b64encode(raw).decode("ascii")


def decode_f16_b64(b64: str) -> list[float]:
    raw = base64.b64decode(b64.encode("ascii"))
    n = len(raw) // 2
    return list(struct.unpack(f"<{n}e", raw))


def cosine_dense_py(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if (na > 0 and nb > 0) else 0.0


def tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
    return [t for t in tokens if t not in STOPWORDS]


def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem


def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())


def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:28_000]
    raw = re.findall(
        r"\b(0?[1-9]|[1-4]\d)\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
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


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str] | None:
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
            hits.append((num, f"{num}. {ch_name}"))
    return hits[0] if len(hits) == 1 else None


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= COMPENDIUM_MIN_CHARS:
        return False
    if re.search(r"(?m)^##\s+(User|Model)\b", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    if "table of contents" in head_low or "included topic chapters" in head_low:
        return True
    q_count = len(re.findall(r"(?m)^(?:[#\s*\-]*)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    return q_count >= 8 and ans_count >= 5


def slice_chapter_body(
    ch_num: int, ch_title: str, body: str, base_char_start: int
) -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Sub-slice a long chapter into ~1,950-char line-aligned windows so Q6-Q120+
    inside 40KB+ chapters get full semantic vector coverage with exact char spans.
    Returns list of (ch_num, sub_idx, sub_total, ch_title, text, char_start, char_end).
    """
    prefix_base = f"Chapter: {ch_title}\n"
    if len(prefix_base) + len(body) <= MAX_EMBED_TEXT_CHARS:
        txt = (prefix_base + body)[:MAX_EMBED_TEXT_CHARS]
        return [(ch_num, 1, 1, ch_title, txt, base_char_start, base_char_start + len(body))]

    lines = body.splitlines(keepends=True)
    header_budget = len(f"Chapter: {ch_title} (Part 99/99)\n")
    budget = max(800, MAX_EMBED_TEXT_CHARS - header_budget)

    windows: list[tuple[str, int, int]] = []
    cur_buf: list[str] = []
    cur_len = 0
    win_start = 0
    pos = 0

    for ln in lines:
        if len(ln) > budget:
            if cur_buf:
                windows.append(("".join(cur_buf).strip(), base_char_start + win_start, base_char_start + pos))
                cur_buf, cur_len = [], 0
            for step_pos in range(0, len(ln), budget):
                piece = ln[step_pos : step_pos + budget].strip()
                if piece:
                    windows.append((piece, base_char_start + pos + step_pos, base_char_start + pos + min(len(ln), step_pos + budget)))
            pos += len(ln)
            win_start = pos
            continue

        if cur_buf and cur_len + len(ln) > budget:
            windows.append(("".join(cur_buf).strip(), base_char_start + win_start, base_char_start + pos))
            cur_buf = []
            cur_len = 0
            win_start = pos

        cur_buf.append(ln)
        cur_len += len(ln)
        pos += len(ln)

    if cur_buf:
        windows.append(("".join(cur_buf).strip(), base_char_start + win_start, base_char_start + pos))

    # Cap per-chapter windows at 12 while sampling evenly if extraordinarily massive
    if len(windows) > 12:
        step = len(windows) / 12.0
        windows = [windows[int(i * step)] for i in range(12)]

    tot = len(windows)
    out = []
    for idx, (w_txt, c0, c1) in enumerate(windows, 1):
        hdr = f"Chapter: {ch_title} (Part {idx}/{tot})\n" if tot > 1 else prefix_base
        out.append((ch_num, idx, tot, ch_title, (hdr + w_txt)[:MAX_EMBED_TEXT_CHARS], c0, c1))
    return out


def split_kb_chapters(txt: str, book_stem: str) -> list[tuple[int, int, int, str, str, int, int]]:
    """
    Split a compendium into chapter sub-slices:
    [(ch_num, sub_idx, sub_total, ch_title, embed_text, char_start, char_end), ...]
    """
    known_chapters = extract_toc_chapters(txt)
    raw_sections: list[tuple[int, str, str, int, int]] = []

    if known_chapters:
        by_num: dict[int, dict] = {}
        cur_lines: list[str] = []
        cur_num, cur_title = 0, "Header / TOC"
        cur_start = 0
        pos = 0
        in_toc, seen_qa, in_fence = False, False, False

        for line in txt.splitlines(keepends=True):
            if line.lstrip().startswith("```"):
                in_fence = not in_fence
            low = line.lower()
            if not in_fence:
                if "included topic chapters" in low or "table of contents" in low:
                    in_toc = True
                if "answer:" in low:
                    if not seen_qa and cur_num == 0:
                        cur_num = known_chapters[0][0]
                        cur_title = f"{cur_num}. {known_chapters[0][1]}"
                        cur_start = pos
                    in_toc = False
                    seen_qa = True
                ch_hit = match_known_chapter(line, known_chapters)
                if ch_hit and (seen_qa or not in_toc):
                    if cur_lines and cur_num > 0:
                        sec_body = "".join(cur_lines).strip()
                        prev = by_num.get(cur_num)
                        if prev:
                            prev["text"] += "\n" + sec_body
                            prev["end"] = pos
                        else:
                            by_num[cur_num] = {"num": cur_num, "title": cur_title, "text": sec_body, "start": cur_start, "end": pos}
                    cur_num, cur_title = ch_hit
                    cur_lines = [line]
                    cur_start = pos
                    pos += len(line)
                    continue
            cur_lines.append(line)
            pos += len(line)

        if cur_lines and cur_num > 0:
            sec_body = "".join(cur_lines).strip()
            prev = by_num.get(cur_num)
            if prev:
                prev["text"] += "\n" + sec_body
                prev["end"] = pos
            else:
                by_num[cur_num] = {"num": cur_num, "title": cur_title, "text": sec_body, "start": cur_start, "end": pos}

        for k in sorted(by_num.keys()):
            s = by_num[k]
            if s["text"].strip():
                raw_sections.append((s["num"], s["title"], s["text"], s["start"], s["end"]))

    if not raw_sections:
        heading_re = re.compile(r"(?m)^(#{1,2}\s+.+|\d{1,2}\.\s+[A-Z][^\n]{4,80})$")
        matches = list(heading_re.finditer(txt))
        if len(matches) >= 3:
            for idx, m in enumerate(matches):
                start = m.start()
                end = matches[idx + 1].start() if idx + 1 < len(matches) else len(txt)
                body = txt[start:end].strip()
                if len(body) < 180:
                    continue
                ch_title = strip_md_noise(m.group(1))[:70]
                raw_sections.append((len(raw_sections) + 1, ch_title, body, start, end))

    if not raw_sections:
        step = max(2000, len(txt) // min(MAX_KB_CHAPTER_VECTORS, max(1, len(txt) // 2000)))
        for idx, pos in enumerate(range(0, len(txt), step), 1):
            slice_txt = txt[pos : pos + MAX_EMBED_TEXT_CHARS - 40].strip()
            if slice_txt:
                raw_sections.append((idx, f"Part {idx}", slice_txt, pos, min(len(txt), pos + step)))
            if len(raw_sections) >= MAX_KB_CHAPTER_VECTORS:
                break

    if not raw_sections:
        raw_sections = [(1, "Overview", txt[: MAX_EMBED_TEXT_CHARS - 40], 0, len(txt))]

    slices: list[tuple[int, int, int, str, str, int, int]] = []
    for ch_num, ch_title, body, c_start, _c_end in raw_sections:
        slices.extend(slice_chapter_body(ch_num, ch_title, body, c_start))
        if len(slices) >= MAX_KB_CHAPTER_VECTORS:
            break

    return slices[:MAX_KB_CHAPTER_VECTORS]


def make_embed_payload(doc_title: str, raw_text: str) -> tuple[str, str]:
    """Official gemini-embedding-2 asymmetric document prefix: title: {title} | text: {content}"""
    t = " ".join(str(doc_title or "none").replace("|", " ").split())[:100] or "none"
    content = raw_text.encode("utf-8", "replace").decode("utf-8").strip()[:MAX_EMBED_TEXT_CHARS]
    prefixed = f"title: {t} | text: {content}"
    return prefixed, sha1_text(prefixed)


def add_compendium_doc(
    rel: str,
    p: Path,
    exam: str,
    subj: str,
    txt: str,
    docs: list[dict],
    embed_units: list[dict],
) -> None:
    clean_title = clean_display_title(p.stem)
    slices = split_kb_chapters(txt, clean_title)
    unit_ids = []
    seen_uids: set[str] = set()
    outline_titles = []
    seen_titles = set()

    for ch_num, sub_idx, sub_total, ch_title, ch_text, c_start, c_end in slices:
        if ch_title not in seen_titles:
            seen_titles.add(ch_title)
            outline_titles.append(ch_title)

        uid = f"{rel}#ch{ch_num:02d}" if sub_total == 1 else f"{rel}#ch{ch_num:02d}_s{sub_idx:02d}"
        if uid in seen_uids:
            uid = f"{uid}_{len(seen_uids) + 1:02d}"
        seen_uids.add(uid)

        lbl = ch_title if sub_total == 1 else f"{ch_title} (Part {sub_idx}/{sub_total})"
        prefixed, sha = make_embed_payload(f"{clean_title} - {lbl}", ch_text)
        unit_ids.append(uid)
        embed_units.append({
            "unit_id": uid,
            "doc_id": rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": sanitize_slug(clean_title)[:40],
            "facet": "chapter",
            "seg_idx": ch_num,
            "sub_idx": sub_idx,
            "sub_total": sub_total,
            "turn_range": ch_title,
            "char_start": c_start,
            "char_end": c_end,
            "label": lbl,
            "date": "",
            "text": prefixed,
            "sha1": sha,
        })

    outline = ", ".join(outline_titles[:10])
    docs.append({
        "doc_id": rel,
        "doc_type": "kb",
        "exam": exam,
        "subject": subj,
        "topic_slug": sanitize_slug(clean_title)[:40],
        "title": clean_title,
        "date": "",
        "source_rel": rel,
        "distilled_rel": "",
        "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
        "distilled_url": "",
        "concepts": tokenize(clean_title + " " + outline)[:12],
        "summary": f"Reference chapters: {outline}"[:260],
        "embed_text": f"Reference Book: {clean_title}\n{outline}\n{txt[:1200]}",
        "sha1": sha1_text(txt[:5000]),
        "stem_norm": normalize_stem(rel),
        "unit_ids": unit_ids,
    })


def load_all_journal_chats() -> dict[str, dict]:
    chats: dict[str, dict] = {}
    if JOURNAL_SHARDS_DIR.exists():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            for rel, rec in (data.get("chats") or {}).items():
                if isinstance(rec, dict):
                    chats[rel] = rec
    if not chats and LEGACY_JOURNAL_PATH.exists():
        leg = load_json_safe(LEGACY_JOURNAL_PATH, {})
        for rel, rec in (leg.get("chats") or {}).items():
            if isinstance(rec, dict):
                chats[rel] = rec
    return chats


def collect_documents(chats_journal: dict[str, dict]) -> tuple[list[dict], list[dict]]:
    docs = []
    embed_units = []

    def add_seg_point_cloud(
        chat_rel: str,
        exam: str,
        subj: str,
        topic_slug: str,
        topic_label: str,
        title: str,
        date_str: str,
        seg: dict,
        is_single: bool,
        unit_ids: list[str],
        doc_texts: list[str],
    ) -> None:
        s_idx = int(seg.get("idx", 1))
        t_range = seg.get("turn_range", f"Segment {s_idx}")
        c_start = int(seg.get("char_start", 0) or 0)
        c_end = int(seg.get("char_end", 0) or 0)
        base_uid = chat_rel if is_single else f"{chat_rel}#seg{s_idx:03d}"

        s_concepts = [str(c).strip().lower() for c in (seg.get("concepts") or []) if str(c).strip()]
        s_subtypes = [str(st).strip() for st in (seg.get("solved_subtypes") or []) if str(st).strip()]
        s_facts = " | ".join(seg.get("key_facts") or [])
        s_hooks = [str(h).strip() for h in (seg.get("problem_hooks") or []) if str(h).strip()]
        s_shifts = [
            f"{ts.get('subtype', '')}: {ts.get('habit', '')} -> {ts.get('trigger', '')}".strip()
            for ts in (seg.get("thought_shifts") or [])
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger")
        ]
        s_mistakes = [
            f"{m.get('topic', '')} ({m.get('error', '')}): {m.get('action', '')}"
            for m in (seg.get("mistakes") or [])
        ]
        s_recalls = [
            f"Q: {ar.get('q', '')} | A: {ar.get('a', '')}"
            for ar in (seg.get("active_recall") or [])
            if isinstance(ar, dict) and ar.get("q")
        ]

        # Facet 1: Concept + Rules + Summary
        concept_txt = (
            f"Exam: {exam} | Subject: {subj} | Topic: {topic_label}\n"
            f"Subtypes: {', '.join(s_subtypes)}\n"
            f"Concepts: {', '.join(s_concepts)}\n"
            f"Summary: {seg.get('summary', '')}\n"
            f"Rules/Shortcuts: {s_facts}"
        )
        p_c, sha_c = make_embed_payload(f"{title} ({t_range})", concept_txt)
        uid_c = f"{base_uid}#c"
        unit_ids.append(uid_c)
        doc_texts.append(concept_txt[:450])
        embed_units.append({
            "unit_id": uid_c,
            "doc_id": chat_rel,
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "facet": "concept",
            "seg_idx": s_idx,
            "sub_idx": 1,
            "sub_total": 1,
            "turn_range": t_range,
            "char_start": c_start,
            "char_end": c_end,
            "label": t_range if not is_single else "Concepts",
            "date": date_str,
            "text": p_c,
            "sha1": sha_c,
        })

        # Facet 2: Cognitive Traps + Thought Shifts + Mistakes
        if s_shifts or s_mistakes or s_recalls:
            trap_txt = (
                f"Topic: {topic_label} ({subj}) | Thought-Process Traps & Corrections\n"
                + ("Shifts: " + " | ".join(s_shifts) + "\n" if s_shifts else "")
                + ("Mistakes: " + " | ".join(s_mistakes) + "\n" if s_mistakes else "")
                + ("Trap Checks: " + " | ".join(s_recalls) if s_recalls else "")
            )
            p_t, sha_t = make_embed_payload(f"{title} ({t_range} Traps)", trap_txt)
            uid_t = f"{base_uid}#t"
            unit_ids.append(uid_t)
            doc_texts.append(trap_txt[:350])
            embed_units.append({
                "unit_id": uid_t,
                "doc_id": chat_rel,
                "exam": exam,
                "subject": subj,
                "topic_slug": topic_slug,
                "facet": "trap",
                "seg_idx": s_idx,
                "sub_idx": 1,
                "sub_total": 1,
                "turn_range": t_range,
                "char_start": c_start,
                "char_end": c_end,
                "label": f"{t_range} · Traps" if not is_single else "Traps & Shifts",
                "date": date_str,
                "text": p_t,
                "sha1": sha_t,
            })

        # Facet 3: Problem-Hook Sub-Groups (1-4 hooks each -> crisp constraint matching without dilution)
        if s_hooks:
            for grp_i in range(0, len(s_hooks), 4):
                sub_hooks = s_hooks[grp_i : grp_i + 4]
                p_idx = (grp_i // 4) + 1
                prob_txt = f"Topic: {topic_label} ({subj}) | Solved Problems ({t_range}):\n" + "\n".join(f"- {h}" for h in sub_hooks)
                p_p, sha_p = make_embed_payload(f"{title} ({t_range} Problems {p_idx})", prob_txt)
                uid_p = f"{base_uid}#p{p_idx}"
                unit_ids.append(uid_p)
                embed_units.append({
                    "unit_id": uid_p,
                    "doc_id": chat_rel,
                    "exam": exam,
                    "subject": subj,
                    "topic_slug": topic_slug,
                    "facet": "problems",
                    "seg_idx": s_idx,
                    "sub_idx": p_idx,
                    "sub_total": (len(s_hooks) + 3) // 4,
                    "turn_range": t_range,
                    "char_start": c_start,
                    "char_end": c_end,
                    "label": f"{t_range} · Problems" if not is_single else "Problems",
                    "date": date_str,
                    "text": p_p,
                    "sha1": sha_p,
                })

    # 1. Distilled study chats (miscellaneous excluded)
    seen_chat_sources = set()
    for chat_rel, rec in chats_journal.items():
        exam = sanitize_slug(rec.get("exam") or DEFAULT_EXAM)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        if subj in EXCLUDED_SUBJECTS:
            continue
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        title = clean_display_title(rec.get("title", Path(chat_rel).stem))
        topic_slug = sanitize_slug(rec.get("topic_slug") or title)[:40]
        topic_label = rec.get("topic_label") or title
        date_str = rec.get("date", "")
        segs = rec.get("segments") or []

        concepts = {str(c).strip().lower() for c in (rec.get("concepts") or []) if str(c).strip()}
        for m in (rec.get("mistakes") or []):
            t_norm = str(m.get("topic", "")).strip().lower()
            if t_norm and t_norm != "general":
                concepts.add(t_norm)

        unit_ids: list[str] = []
        doc_texts: list[str] = []
        if segs:
            is_single = len(segs) == 1
            for s in segs:
                add_seg_point_cloud(
                    chat_rel, exam, subj, topic_slug, topic_label, title, date_str, s, is_single, unit_ids, doc_texts
                )
        else:
            synth_seg = {
                "idx": 1,
                "turn_range": "Full",
                "char_start": 0,
                "char_end": int(rec.get("clean_chars", 0) or 0),
                "summary": rec.get("summary", ""),
                "key_facts": rec.get("key_facts") or [],
                "concepts": sorted(concepts),
                "problem_hooks": rec.get("problem_hooks") or [],
                "solved_subtypes": rec.get("solved_subtypes") or [],
                "thought_shifts": rec.get("thought_shifts") or [],
                "mistakes": rec.get("mistakes") or [],
                "active_recall": rec.get("active_recall") or [],
            }
            add_seg_point_cloud(
                chat_rel, exam, subj, topic_slug, topic_label, title, date_str, synth_seg, True, unit_ids, doc_texts
            )

        combined_doc_text = "\n".join(doc_texts)[:6000]
        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "exam": exam,
            "subject": subj,
            "topic_slug": topic_slug,
            "title": title,
            "date": date_str,
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted(concepts),
            "summary": rec.get("summary", ""),
            "embed_text": combined_doc_text,
            "sha1": rec.get("sha1") or sha1_text(combined_doc_text),
            "stem_norm": normalize_stem(chat_rel),
            "unit_ids": unit_ids,
        })

    # 2. Un-distilled raw study chats & compendiums inside chats/
    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if rel in seen_chat_sources:
                continue
            txt = read_text_safe(p).strip()
            if len(txt) < 40:
                continue

            exam, subj = infer_path_exam_subject(rel, "chats")
            # Always embed non-chat reference compendiums even if sitting in chats/ (miscellaneous)
            if is_non_chat_compendium(txt):
                add_compendium_doc(rel, p, exam, subj, txt, docs, embed_units)
                continue

            if subj in EXCLUDED_SUBJECTS:
                continue

            clean_title = clean_display_title(p.stem)
            t_slug = sanitize_slug(clean_title)[:40]
            raw_txt = f"Subject: {subj}\n{txt[:MAX_EMBED_TEXT_CHARS]}"
            prefixed, sha = make_embed_payload(clean_title, raw_txt)
            uid = f"{rel}#c"
            docs.append({
                "doc_id": rel,
                "doc_type": "chat",
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(clean_title)[:6],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": raw_txt,
                "sha1": sha,
                "stem_norm": normalize_stem(rel),
                "unit_ids": [uid],
            })
            embed_units.append({
                "unit_id": uid,
                "doc_id": rel,
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "facet": "concept",
                "seg_idx": 1,
                "sub_idx": 1,
                "sub_total": 1,
                "turn_range": "Full",
                "char_start": 0,
                "char_end": len(txt),
                "label": "",
                "date": "",
                "text": prefixed,
                "sha1": sha,
            })

    # 3. Core study docs + 5-layer topic-mastery L1 profiles
    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            if p.name in SKIP_CORE_FILES:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            is_tm = "topic-mastery" in p.parts
            clean_title = clean_display_title(p.stem)
            if is_tm:
                exam, subj, t_slug = parse_topic_mastery_path(p)
                doc_type = "topic_mastery"
                facet = "mastery"
            else:
                exam, subj, t_slug = DEFAULT_EXAM, "core", sanitize_slug(p.stem)
                doc_type = "core"
                facet = "core"

            prefixed, sha = make_embed_payload(clean_title, txt)
            uid = f"{rel}#{facet}"
            docs.append({
                "doc_id": rel,
                "doc_type": doc_type,
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(clean_title)[:8],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": txt[:MAX_EMBED_TEXT_CHARS],
                "sha1": sha,
                "stem_norm": normalize_stem(rel),
                "unit_ids": [uid],
            })
            embed_units.append({
                "unit_id": uid,
                "doc_id": rel,
                "exam": exam,
                "subject": subj,
                "topic_slug": t_slug,
                "facet": facet,
                "seg_idx": 0,
                "sub_idx": 1,
                "sub_total": 1,
                "turn_range": "",
                "char_start": 0,
                "char_end": len(txt),
                "label": "",
                "date": "",
                "text": prefixed,
                "sha1": sha,
            })

    # 4. Pre-cached KB Examiner Pattern cards (distilled/kb/*-pattern.md)
    if DISTILLED_KB_DIR.exists():
        for p in sorted(DISTILLED_KB_DIR.glob("*-pattern.md")):
            if not p.is_file():
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            src_m = re.search(r"<!--\s*source-path:\s*([^|\n>]+)", txt)
            src_rel = src_m.group(1).strip() if src_m else ""
            ch_m = re.search(r"\|\s*chapter:\s*(\d+)", txt)
            ch_num = int(ch_m.group(1)) if ch_m else 0
            exam, subj = infer_path_exam_subject(src_rel, "kb" if src_rel.startswith("kb/") else "chats") if src_rel else (DEFAULT_EXAM, "general-awareness")
            clean_title = clean_display_title(p.stem)
            prefixed, sha = make_embed_payload(clean_title, txt)
            uid = f"{rel}#pattern"
            docs.append({
                "doc_id": rel,
                "doc_type": "kb_pattern",
                "exam": exam,
                "subject": subj,
                "topic_slug": "kb-patterns",
                "title": clean_title,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(clean_title)[:8],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": txt[:MAX_EMBED_TEXT_CHARS],
                "sha1": sha,
                "stem_norm": normalize_stem(rel),
                "unit_ids": [uid],
            })
            embed_units.append({
                "unit_id": uid,
                "doc_id": rel,
                "exam": exam,
                "subject": subj,
                "topic_slug": "kb-patterns",
                "facet": "pattern",
                "seg_idx": ch_num,
                "sub_idx": 1,
                "sub_total": 1,
                "turn_range": "",
                "char_start": 0,
                "char_end": len(txt),
                "label": "Pattern Analysis",
                "date": "",
                "text": prefixed,
                "sha1": sha,
            })

    # 5. KB compendiums
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            exam, subj = infer_path_exam_subject(rel, "kb")
            if subj in EXCLUDED_SUBJECTS:
                continue
            add_compendium_doc(rel, p, exam, subj, txt, docs, embed_units)

    return docs, embed_units


def load_sharded_embeddings() -> tuple[dict[str, dict], bool]:
    """Load vectors from sharded tracker/embeddings/*.json, migrating legacy tracker/embeddings.json cleanly."""
    items: dict[str, dict] = {}
    migrated = False

    if LEGACY_EMBEDDINGS_PATH.exists():
        leg = load_json_safe(LEGACY_EMBEDDINGS_PATH, {})
        if isinstance(leg, dict) and leg.get("model") == EMBED_MODEL and int(leg.get("dims", 0)) == EMBED_DIMS:
            for uid, rec in (leg.get("items") or {}).items():
                if isinstance(rec, dict):
                    items[uid] = rec
            migrated = True

    if EMBED_SHARDS_DIR.exists():
        for p in sorted(EMBED_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            if isinstance(data, dict) and data.get("model") == EMBED_MODEL and int(data.get("dims", 0)) == EMBED_DIMS:
                for uid, rec in (data.get("items") or {}).items():
                    if isinstance(rec, dict):
                        items[uid] = rec

    return items, migrated


def save_sharded_embeddings(
    items: dict[str, dict],
    embed_units: list[dict],
) -> None:
    EMBED_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    unit_by_id = {u["unit_id"]: u for u in embed_units}
    by_subj: dict[str, dict[str, dict]] = defaultdict(dict)
    unit_meta_index: dict[str, dict] = {}

    for uid, rec in sorted(items.items()):
        u = unit_by_id.get(uid)
        if not u:
            continue
        subj = sanitize_slug(u.get("subject", "general"))
        by_subj[subj][uid] = rec
        unit_meta_index[uid] = {
            "doc_id": u["doc_id"],
            "exam": u["exam"],
            "subject": subj,
            "topic_slug": u["topic_slug"],
            "facet": u["facet"],
            "seg_idx": u["seg_idx"],
            "sub_idx": u.get("sub_idx", 1),
            "sub_total": u.get("sub_total", 1),
            "turn_range": u["turn_range"],
            "char_start": u["char_start"],
            "char_end": u["char_end"],
            "label": u["label"],
        }

    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    written_files = []
    shard_summary = {}

    for subj, s_items in sorted(by_subj.items()):
        p = EMBED_SHARDS_DIR / f"{subj}.json"
        p.write_text(
            json.dumps({
                "version": 5,
                "model": EMBED_MODEL,
                "dims": EMBED_DIMS,
                "subject": subj,
                "updated_at": now_str,
                "count": len(s_items),
                "items": s_items,
            }, ensure_ascii=False),
            encoding="utf-8",
        )
        written_files.append(p.name)
        shard_summary[subj] = {
            "path": p.as_posix(),
            "count": len(s_items),
            "size_kb": round(p.stat().st_size / 1024.0, 1),
        }

    for stale in EMBED_SHARDS_DIR.glob("*.json"):
        if stale.name != "manifest.json" and stale.name not in written_files:
            stale.unlink()

    (EMBED_SHARDS_DIR / "manifest.json").write_text(
        json.dumps({
            "version": 5,
            "model": EMBED_MODEL,
            "dims": EMBED_DIMS,
            "updated_at": now_str,
            "total_vectors": sum(len(v) for v in by_subj.values()),
            "shards": shard_summary,
            "unit_meta": unit_meta_index,
        }, ensure_ascii=False),
        encoding="utf-8",
    )

    if LEGACY_EMBEDDINGS_PATH.exists():
        LEGACY_EMBEDDINGS_PATH.unlink()


def batch_embed_gemini(texts: list[str], api_key: str) -> list[list[float]]:
    if not texts:
        return []
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{EMBED_MODEL}:batchEmbedContents?key={urllib.parse.quote(api_key)}"
    )
    requests_payload = [
        {
            "model": f"models/{EMBED_MODEL}",
            "content": {"parts": [{"text": t.encode("utf-8", "replace").decode("utf-8")}]},
            "outputDimensionality": EMBED_DIMS,
        }
        for t in texts
    ]
    body = json.dumps({"requests": requests_payload}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    embs = raw.get("embeddings", [])
    return [e.get("values", []) for e in embs]


def refresh_embeddings(
    embed_units: list[dict],
    items: dict[str, dict],
    api_key: str,
    quota_state: dict,
) -> tuple[dict[str, list[float]], int]:
    active_ids = {u["unit_id"] for u in embed_units}
    for k in list(items.keys()):
        if k not in active_ids:
            del items[k]

    need_api = []
    for u in embed_units:
        prev = items.get(u["unit_id"])
        if not prev or prev.get("sha1") != u["sha1"] or not prev.get("vec_f16"):
            need_api.append(u)

    # Prioritize Topic Mastery & recent chats first
    need_api.sort(
        key=lambda u: (u["facet"] in ("mastery", "concept", "trap"), u["date"], u["unit_id"]),
        reverse=True,
    )

    api_batches = 0
    stop_api = False
    if api_key and need_api and not quota_state.get("exhausted", {}).get(EMBED_MODEL):
        for i in range(0, len(need_api), EMBED_BATCH_SIZE):
            if stop_api or api_batches >= MAX_EMBED_BATCHES:
                break
            batch = need_api[i : i + EMBED_BATCH_SIZE]
            if api_batches > 0:
                est_tokens = sum(len(b["text"]) for b in batch) // 3.5
                sleep_s = max(EMBED_SLEEP_SEC, 18.0 if est_tokens > 8500 else EMBED_SLEEP_SEC)
                time.sleep(sleep_s)

            for attempt in range(2):
                try:
                    vecs = batch_embed_gemini([b["text"] for b in batch], api_key)
                    api_batches += 1
                    record_quota_hit(quota_state, EMBED_MODEL, exhausted=False)
                    if len(vecs) == len(batch):
                        for unit, vec in zip(batch, vecs):
                            if vec:
                                items[unit["unit_id"]] = {
                                    "sha1": unit["sha1"],
                                    "vec_f16": encode_f16_b64(vec),
                                }
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")[:260]
                    print(f"[WARN] Embedding API HTTP {e.code}: {err_txt}")
                    if e.code == 429:
                        if is_daily_quota_error(err_txt):
                            record_quota_hit(quota_state, EMBED_MODEL, exhausted=True)
                            stop_api = True
                            break
                        if attempt == 0:
                            time.sleep(35.0)
                            continue
                        stop_api = True
                        break
                    if e.code in (401, 403) or (e.code == 400 and "api key" in err_txt.lower()):
                        stop_api = True
                        break
                    if e.code == 400:
                        # Skip malformed batch without killing remaining batches
                        break
                    if e.code in (500, 503) and attempt == 0:
                        time.sleep(8.0)
                        continue
                    break
                except Exception as e:
                    print(f"[WARN] Embedding API failed: {e}")
                    break

    dense_vecs = {}
    for u in embed_units:
        rec = items.get(u["unit_id"])
        if rec and rec.get("sha1") == u["sha1"] and rec.get("vec_f16"):
            try:
                dense_vecs[u["unit_id"]] = decode_f16_b64(rec["vec_f16"])
            except Exception:
                pass

    return dense_vecs, api_batches


def build_tfidf_dicts(docs: list[dict]) -> tuple[list[dict[str, float]], list[str]]:
    n_docs = max(1, len(docs))
    doc_tokens = []
    df: Counter = Counter()
    for d in docs:
        toks = tokenize(d["embed_text"] + " " + " ".join(d["concepts"] * 2))
        tf = Counter(toks)
        doc_tokens.append(tf)
        for term in tf:
            df[term] += 1

    vecs = []
    for tf in doc_tokens:
        total = sum(tf.values()) or 1
        w = {}
        for term, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
            w[term] = (cnt / total) * idf
        norm = math.sqrt(sum(v * v for v in w.values())) or 1.0
        vecs.append({t: val / norm for t, val in w.items()})
    return vecs, sorted(df.keys())


def compute_similarity_numpy(
    docs: list[dict], dense_vecs: dict[str, list[float]]
) -> tuple:
    """
    OOM-safe chunked Multi-Vector Chamfer (MaxSim) + TF-IDF + Concept-Tag similarity.
    Uses np.maximum.reduceat over contiguous doc slices so 50K+ vectors fit inside <400 MB RAM.
    """
    n_docs = len(docs)
    if n_docs == 0:
        return (
            np.zeros((0, 0), dtype=np.float32),
            np.zeros((0, 0), dtype=np.float32),
            np.zeros((0, 0), dtype=bool),
            [],
            np.zeros((0, EMBED_DIMS), dtype=np.float32),
            {},
        )

    tfidf_dicts, vocab = build_tfidf_dicts(docs)
    if vocab:
        vocab_idx = {t: idx for idx, t in enumerate(vocab)}
        t_mat = np.zeros((n_docs, len(vocab)), dtype=np.float32)
        for i, d_tf in enumerate(tfidf_dicts):
            for term, val in d_tf.items():
                t_mat[i, vocab_idx[term]] = val
        tfidf_sim = np.clip(t_mat @ t_mat.T, 0.0, 1.0)
    else:
        tfidf_sim = np.zeros((n_docs, n_docs), dtype=np.float32)

    all_tags = sorted({c for d in docs for c in d["concepts"]})
    if all_tags:
        tag_idx = {c: idx for idx, c in enumerate(all_tags)}
        c_mat = np.zeros((n_docs, len(all_tags)), dtype=np.float32)
        for i, d in enumerate(docs):
            for c in d["concepts"]:
                c_mat[i, tag_idx[c]] = 1.0
        inter = c_mat @ c_mat.T
        deg = c_mat.sum(axis=1, keepdims=True)
        union = deg + deg.T - inter
        tag_sim = np.where(union > 0.0, inter / np.maximum(union, 1.0), 0.0).astype(np.float32)
    else:
        tag_sim = np.zeros((n_docs, n_docs), dtype=np.float32)

    valid_vecs = []
    valid_unit_ids = []
    active_docs = []
    doc_slices: dict[int, tuple[int, int]] = {}

    for d_idx, d in enumerate(docs):
        start_u = len(valid_vecs)
        for uid in d["unit_ids"]:
            vec = dense_vecs.get(uid)
            if vec and len(vec) == EMBED_DIMS:
                valid_vecs.append(vec)
                valid_unit_ids.append(uid)
        end_u = len(valid_vecs)
        if end_u > start_u:
            active_docs.append(d_idx)
            doc_slices[d_idx] = (start_u, end_u)

    gem_peak = np.full((n_docs, n_docs), -1.0, dtype=np.float32)
    dir_chamfer = np.full((n_docs, n_docs), -1.0, dtype=np.float32)

    m_units = len(valid_vecs)
    u_mat = np.zeros((0, EMBED_DIMS), dtype=np.float32)
    if m_units > 0 and active_docs:
        u_mat = np.array(valid_vecs, dtype=np.float32)
        norms = np.linalg.norm(u_mat, axis=1, keepdims=True)
        norms = np.where(norms > 1e-8, norms, 1.0)
        u_mat /= norms

        doc_starts = np.array([doc_slices[d_idx][0] for d_idx in active_docs], dtype=np.int64)
        active_arr = np.array(active_docs, dtype=np.int64)

        batch_start = 0
        while batch_start < len(active_docs):
            batch_docs = []
            unit_count = 0
            while batch_start < len(active_docs) and (not batch_docs or unit_count < 384):
                d_i = active_docs[batch_start]
                s_i, e_i = doc_slices[d_i]
                batch_docs.append((d_i, s_i, e_i))
                unit_count += (e_i - s_i)
                batch_start += 1

            u_lo = batch_docs[0][1]
            u_hi = batch_docs[-1][2]
            sub_sim = np.clip(u_mat[u_lo:u_hi] @ u_mat.T, 0.0, 1.0)
            u_to_doc_max = np.maximum.reduceat(sub_sim, doc_starts, axis=1)

            for d_i, s_i, e_i in batch_docs:
                block = u_to_doc_max[s_i - u_lo : e_i - u_lo]
                dir_chamfer[d_i, active_arr] = block.mean(axis=0)
                gem_peak[d_i, active_arr] = block.max(axis=0)

    has_both = (gem_peak >= 0.0) & (gem_peak.T >= 0.0)
    sym_chamfer = np.where(has_both, 0.5 * (dir_chamfer + dir_chamfer.T), 0.0)
    subset_chamfer = np.where(has_both, np.maximum(dir_chamfer, dir_chamfer.T), 0.0)

    neighbor_gem = 0.55 * np.maximum(gem_peak, 0.0) + 0.30 * subset_chamfer + 0.15 * sym_chamfer
    cluster_gem = 0.50 * np.maximum(gem_peak, 0.0) + 0.50 * sym_chamfer

    neighbor_mat = np.where(
        has_both,
        np.clip(0.80 * neighbor_gem + 0.12 * tfidf_sim + 0.08 * tag_sim, 0.0, 1.0),
        np.clip(0.85 * tfidf_sim + 0.15 * tag_sim, 0.0, 1.0),
    )
    cluster_mat = np.where(
        has_both,
        np.clip(0.80 * cluster_gem + 0.12 * tfidf_sim + 0.08 * tag_sim, 0.0, 1.0),
        np.clip(0.85 * tfidf_sim + 0.15 * tag_sim, 0.0, 1.0),
    )
    return neighbor_mat, cluster_mat, has_both, valid_unit_ids, u_mat, doc_slices


def find_best_matched_unit_numpy(
    d_i: int, d_j: int, u_mat, doc_slices: dict[int, tuple[int, int]], valid_unit_ids: list[str]
) -> str:
    if d_i not in doc_slices or d_j not in doc_slices:
        return ""
    s_i, e_i = doc_slices[d_i]
    s_j, e_j = doc_slices[d_j]
    sub = u_mat[s_i:e_i] @ u_mat[s_j:e_j].T
    best_j_local = int(np.unravel_index(np.argmax(sub), sub.shape)[1])
    return valid_unit_ids[s_j + best_j_local]


def compute_similarity_pure(docs: list[dict], dense_vecs: dict[str, list[float]]) -> tuple:
    n_docs = len(docs)
    tfidf_dicts, _ = build_tfidf_dicts(docs)

    def cos_sp(a: dict, b: dict) -> float:
        if not a or not b:
            return 0.0
        if len(a) > len(b):
            a, b = b, a
        return sum(val * b.get(k, 0.0) for k, val in a.items())

    neighbor_mat = [[0.0] * n_docs for _ in range(n_docs)]
    cluster_mat = [[0.0] * n_docs for _ in range(n_docs)]
    has_both = [[False] * n_docs for _ in range(n_docs)]
    best_uid_map: dict[tuple[int, int], str] = {}

    for i in range(n_docs):
        sa = set(docs[i]["concepts"])
        u1_list = [(u, dense_vecs[u]) for u in docs[i]["unit_ids"] if u in dense_vecs]
        for j in range(i, n_docs):
            if i == j:
                neighbor_mat[i][j] = cluster_mat[i][j] = 1.0
                continue
            tf_sim = cos_sp(tfidf_dicts[i], tfidf_dicts[j])
            sb = set(docs[j]["concepts"])
            tag_sim = (len(sa & sb) / len(sa | sb)) if (sa and sb) else 0.0
            u2_list = [(u, dense_vecs[u]) for u in docs[j]["unit_ids"] if u in dense_vecs]

            if u1_list and u2_list:
                sims = [[max(0.0, cosine_dense_py(v1, v2)) for _, v2 in u2_list] for _, v1 in u1_list]
                row_max = [max(r) for r in sims]
                col_max = [max(sims[r][c] for r in range(len(u1_list))) for c in range(len(u2_list))]
                peak = max(row_max)
                dir_ij = sum(row_max) / len(row_max)
                dir_ji = sum(col_max) / len(col_max)
                sym_c = 0.5 * (dir_ij + dir_ji)
                sub_c = max(dir_ij, dir_ji)

                n_gem = 0.55 * peak + 0.30 * sub_c + 0.15 * sym_c
                c_gem = 0.50 * peak + 0.50 * sym_c
                neighbor_mat[i][j] = neighbor_mat[j][i] = min(1.0, 0.80 * n_gem + 0.12 * tf_sim + 0.08 * tag_sim)
                cluster_mat[i][j] = cluster_mat[j][i] = min(1.0, 0.80 * c_gem + 0.12 * tf_sim + 0.08 * tag_sim)
                has_both[i][j] = has_both[j][i] = True

                best_r, best_c = 0, 0
                best_v = -1.0
                for r_i, row in enumerate(sims):
                    for c_i, val in enumerate(row):
                        if val > best_v:
                            best_v, best_r, best_c = val, r_i, c_i
                best_uid_map[(i, j)] = u2_list[best_c][0]
                best_uid_map[(j, i)] = u1_list[best_r][0]
            else:
                sc = min(1.0, 0.85 * tf_sim + 0.15 * tag_sim)
                neighbor_mat[i][j] = neighbor_mat[j][i] = cluster_mat[i][j] = cluster_mat[j][i] = sc

    return neighbor_mat, cluster_mat, has_both, best_uid_map


def cluster_documents(docs: list[dict], score_mat, mostly_dense: bool) -> list[dict]:
    order = sorted(
        range(len(docs)),
        key=lambda idx: (docs[idx]["doc_type"] != "chat", docs[idx]["date"], docs[idx]["doc_id"]),
        reverse=True,
    )
    clusters = []
    max_cluster_size = 12
    sim_threshold = 0.68 if mostly_dense else 0.24

    for idx in order:
        best_cl = -1
        best_sim = 0.0
        for cl_i, cl in enumerate(clusters):
            if len(cl["members"]) >= max_cluster_size:
                continue
            sample = cl["members"][:3]
            sim = sum(float(score_mat[idx][m_idx]) for m_idx in sample) / len(sample)
            if sim >= sim_threshold and sim > best_sim:
                best_sim = sim
                best_cl = cl_i

        if best_cl >= 0:
            clusters[best_cl]["members"].append(idx)
        else:
            clusters.append({"members": [idx]})

    final_clusters = []
    singletons = []
    for cl in clusters:
        if len(cl["members"]) >= 2:
            final_clusters.append([docs[i] for i in cl["members"]])
        else:
            singletons.extend([docs[i] for i in cl["members"]])

    if singletons:
        by_subj = defaultdict(list)
        for s in singletons:
            by_subj[s["subject"]].append(s)
        for members in by_subj.values():
            for i in range(0, len(members), max_cluster_size):
                final_clusters.append(members[i : i + max_cluster_size])

    labeled = []
    used_slugs = set()
    for idx, members in enumerate(final_clusters, 1):
        concept_counts: Counter = Counter()
        subjects: Counter = Counter()
        for m in members:
            subjects[m["subject"]] += 1
            for c in m["concepts"]:
                concept_counts[c] += 1

        top_terms = [w for w, _ in concept_counts.most_common(3)]
        if not top_terms:
            top_terms = tokenize(members[0]["title"])[:3] or [members[0]["subject"]]
        label = " / ".join(t.replace("-", " ").title() for t in top_terms)
        base_slug = re.sub(r"[^a-z0-9]+", "-", "-".join(top_terms).lower()).strip("-") or f"cluster-{idx}"
        slug = base_slug
        n = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{n}"
            n += 1
        used_slugs.add(slug)

        labeled.append({
            "cluster_id": f"c{idx:03d}",
            "slug": slug,
            "label": label,
            "subjects": sorted(subjects.keys()),
            "concepts": [w for w, _ in concept_counts.most_common(8)],
            "doc_ids": [m["doc_id"] for m in members],
            "size": len(members),
        })

    labeled.sort(key=lambda c: c["size"], reverse=True)
    return labeled


def compute_synthesis_hash(clusters: list[dict], doc_map: dict) -> str:
    active = [c for c in clusters if c["size"] >= 2][:8]
    payload = [
        {
            "slug": c["slug"],
            "docs": [(did, doc_map[did]["sha1"]) for did in sorted(c["doc_ids"]) if did in doc_map],
        }
        for c in active
    ]
    return sha1_text(json.dumps(payload, sort_keys=True))


def synthesize_clusters(
    clusters: list[dict],
    doc_map: dict,
    chats_journal: dict[str, dict],
    api_key: str,
    prev_graph: dict,
    quota_state: dict,
    synth_specs: list[tuple[str, str]],
) -> tuple[str | None, str]:
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = [c for c in clusters if c["size"] >= 2][:8]
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    synth_hash = compute_synthesis_hash(clusters, doc_map)

    if (
        SYNTHESIS_PATH.exists()
        and prev_graph.get("synthesis_hash") == synth_hash
        and os.environ.get("FORCE_SYNTHESIS", "0") != "1"
    ):
        print("[INFO] Cluster hash unchanged; reusing cached Semantic Synthesis.md (0 RPD spent).")
        return None, synth_hash

    if not active:
        return (
            "# Cross-URL Semantic Synthesis (Study Subjects)\n\n"
            f"> Updated `{now_str}` — Waiting for 2+ semantically connected study chats (`maths`, `reasoning`, `english`, `GA`, `kb`) to form active clusters.\n",
            synth_hash,
        )

    if enabled and api_key:
        blocks = []
        for cl in active:
            member_notes = []
            for did in cl["doc_ids"][:8]:
                d = doc_map[did]
                jrec = chats_journal.get(did, {})
                shifts = "; ".join(
                    f"{ts.get('habit', '')} -> {ts.get('trigger', '')}"
                    for ts in (jrec.get("thought_shifts") or [])[:2]
                    if isinstance(ts, dict)
                )
                shift_str = f" | Shifts: {shifts}" if shifts else ""
                member_notes.append(f"- [{d['subject']}] {d['title']}: {d['summary'][:200]}{shift_str}")
            blocks.append(
                f"CLUSTER: {cl['label']} (slug: {cl['slug']}, subjects: {', '.join(cl['subjects'])})\n"
                + "\n".join(member_notes)
            )

        prompt = (
            "Synthesize cross-chat study & cognitive patterns for an SBI PO / Banking aspirant.\n"
            "For each cluster below, write concise cross-URL insights: "
            "(1) common concept thread across subjects/dates, "
            "(2) shared thought-process bottlenecks or recurring traps, and "
            "(3) one concrete 5-second mental trigger / drill.\n"
            "Format cleanly in Markdown with ## headings per cluster (keep total under 2,600 words).\n\n"
            + "\n\n".join(blocks)
        )

        for model, thinking_lvl in synth_specs:
            if quota_state.get("exhausted", {}).get(model):
                continue
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            )
            use_thinking = True
            for _ in range(2):
                payload: dict = {"contents": [{"role": "user", "parts": [{"text": prompt}]}]}
                if use_thinking and thinking_lvl:
                    payload["generationConfig"] = {"thinkingConfig": {"thinkingLevel": thinking_lvl}}
                body = json.dumps(payload).encode("utf-8")
                req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=120) as resp:
                        raw = json.loads(resp.read().decode("utf-8"))
                    record_quota_hit(quota_state, model, exhausted=False)
                    cands = raw.get("candidates") or []
                    parts = (cands[0].get("content") or {}).get("parts") if cands else []
                    txt = ""
                    for p in (parts or []):
                        if p.get("text") and not p.get("thought"):
                            txt = p["text"].strip()
                            break
                    if not txt and parts:
                        txt = (parts[0].get("text") or "").strip()
                    if txt:
                        out_md = (
                            "# Cross-URL Semantic Synthesis (Study Subjects)\n\n"
                            f"> Updated `{now_str}` | Engine: `{model}:{thinking_lvl.lower()}` | Clusters Synthesized: {len(active)}\n\n"
                            + txt
                        )
                        if len(out_md) > MAX_SYNTHESIS_CHARS:
                            out_md = out_md[: MAX_SYNTHESIS_CHARS - 20].rstrip() + "\n"
                        return out_md.rstrip() + "\n", synth_hash
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] Synthesis model {model} ({thinking_lvl}) HTTP {e.code}: {err_txt[:220]}")
                    if e.code == 400 and use_thinking and "thinking" in err_txt.lower():
                        use_thinking = False
                        continue
                    if e.code == 429:
                        record_quota_hit(quota_state, model, exhausted=is_daily_quota_error(err_txt))
                    break
                except Exception as e:
                    print(f"[WARN] Synthesis model {model} failed: {e}")
                    break

    lines = [
        "# Cross-URL Semantic Synthesis (Study Subjects)",
        "",
        f"> Updated `{now_str}` | Deterministic Semantic Summary | Active Clusters: {len(active)}",
        "",
    ]
    for cl in active:
        lines.append(f"## {cl['label']}")
        lines.append(f"- **Cross-Subject Scope:** {', '.join(cl['subjects'])} ({cl['size']} linked docs)")
        lines.append(f"- **Core Concepts:** {', '.join(cl['concepts'][:6])}")
        for did in cl["doc_ids"][:5]:
            d = doc_map[did]
            lines.append(f"  - `{d['doc_id']}` — {d['summary'][:160]}")
        lines.append("")
    out_md = "\n".join(lines)
    if len(out_md) > MAX_SYNTHESIS_CHARS:
        out_md = out_md[: MAX_SYNTHESIS_CHARS - 20].rstrip() + "\n"
    return out_md, synth_hash


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    EMBED_SHARDS_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    chats_journal = load_all_journal_chats()
    prev_graph = load_json_safe(GRAPH_PATH, {})
    quota_state = load_quota_state()
    synth_specs = parse_synth_specs()

    docs, embed_units = collect_documents(chats_journal)
    doc_map = {d["doc_id"]: d for d in docs}
    unit_labels = {u["unit_id"]: u["label"] for u in embed_units}
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    emb_items, _ = load_sharded_embeddings()
    dense_vecs, embed_batches = refresh_embeddings(embed_units, emb_items, api_key, quota_state)
    save_sharded_embeddings(emb_items, embed_units)

    if np is not None:
        neighbor_mat, cluster_mat, has_both, valid_unit_ids, u_mat, doc_slices = compute_similarity_numpy(
            docs, dense_vecs
        )
        pure_uid_map = None
    else:
        print("[WARN] numpy not installed; using pure-Python Chamfer fallback.")
        neighbor_mat, cluster_mat, has_both, pure_uid_map = compute_similarity_pure(docs, dense_vecs)
        valid_unit_ids, u_mat, doc_slices = [], None, {}

    dense_docs = sum(1 for d in docs if any(u in dense_vecs for u in d["unit_ids"]))
    mostly_dense = bool(docs) and (dense_docs >= len(docs) * 0.7)
    min_threshold = 0.56 if mostly_dense else 0.18

    neighbors = {}
    duplicates = []
    seen_dup_pairs = set()
    n_docs = len(docs)

    for i in range(n_docs):
        d1 = docs[i]
        scored = []
        same_stem_kept = 0
        c1 = set(d1["concepts"])

        for j in range(n_docs):
            if i == j:
                continue
            d2 = docs[j]
            raw_sim = round(float(neighbor_mat[i][j]), 4)
            shared = sorted(c1 & set(d2["concepts"]))

            if (
                raw_sim >= DUPLICATE_THRESHOLD
                and d1["subject"] != d2["subject"]
                and d1["doc_type"] == "chat"
                and d2["doc_type"] == "chat"
            ):
                pair_key = tuple(sorted([d1["doc_id"], d2["doc_id"]]))
                if pair_key not in seen_dup_pairs:
                    seen_dup_pairs.add(pair_key)
                    duplicates.append({
                        "a": d1["doc_id"],
                        "b": d2["doc_id"],
                        "score": raw_sim,
                        "shared_concepts": shared[:5],
                    })

            if raw_sim < min_threshold:
                continue

            is_same_stem = bool(
                d1["stem_norm"] and d1["stem_norm"] == d2["stem_norm"] and d1["subject"] == d2["subject"]
            )
            if is_same_stem and same_stem_kept >= 1:
                continue
            if is_same_stem:
                same_stem_kept += 1

            cross_bonus = 0.02 if d1["subject"] != d2["subject"] else 0.0
            scored.append((raw_sim + cross_bonus, raw_sim, j, d2, shared, bool(has_both[i][j])))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_links = []
        for _, raw_sim, j, d2, shared, used_dense in scored[:5]:
            if pure_uid_map is not None:
                matched_uid = pure_uid_map.get((i, j), "")
            else:
                matched_uid = find_best_matched_unit_numpy(i, j, u_mat, doc_slices, valid_unit_ids)
            matched_lbl = unit_labels.get(matched_uid, "")
            disp_title = f"{d2['title']} · {matched_lbl}" if matched_lbl else d2["title"]
            top_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "exam": d2["exam"],
                "subject": d2["subject"],
                "topic_slug": d2["topic_slug"],
                "title": disp_title,
                "matched_unit_id": matched_uid,
                "matched_label": matched_lbl,
                "score": raw_sim,
                "shared_concepts": shared[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": "gemini2+chamfer" if used_dense else "tfidf",
            })
        neighbors[d1["doc_id"]] = top_links

    clusters = cluster_documents(docs, cluster_mat, mostly_dense)
    synth_md, synth_hash = synthesize_clusters(
        clusters, doc_map, chats_journal, api_key, prev_graph, quota_state, synth_specs
    )
    if synth_md is not None:
        SYNTHESIS_PATH.write_text(synth_md, encoding="utf-8")

    graph = {
        "version": 5,
        "embed_model": EMBED_MODEL,
        "embed_dims": EMBED_DIMS,
        "numpy_accelerated": np is not None,
        "excluded_subjects": sorted(EXCLUDED_SUBJECTS),
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "synthesis_hash": synth_hash,
        "doc_count": len(docs),
        "embed_unit_count": len(embed_units),
        "gemini_embedded_units": len(dense_vecs),
        "embed_api_batches": embed_batches,
        "clusters": clusters,
        "duplicates": sorted(duplicates, key=lambda x: x["score"], reverse=True)[:30],
        "neighbors": neighbors,
        "docs": {
            d["doc_id"]: {
                "doc_type": d["doc_type"],
                "exam": d["exam"],
                "subject": d["subject"],
                "topic_slug": d["topic_slug"],
                "title": d["title"],
                "date": d["date"],
                "distilled_rel": d["distilled_rel"],
                "raw_url": d["raw_url"],
                "distilled_url": d["distilled_url"],
                "concepts": d["concepts"],
                "summary": d["summary"][:280],
                "unit_ids": d["unit_ids"],
                "unit_labels": {uid: unit_labels.get(uid, "") for uid in d["unit_ids"] if unit_labels.get(uid)},
            }
            for d in docs
        },
    }
    GRAPH_PATH.write_text(json.dumps(graph, indent=2, ensure_ascii=False), encoding="utf-8")
    save_quota_state(quota_state)

    print(
        f"semantic.py complete ({EMBED_MODEL}, Chamfer+MRL768): study_docs={len(docs)}, "
        f"point_cloud_units={len(embed_units)}, gemini_units={len(dense_vecs)}, embed_batches={embed_batches}, "
        f"clusters={len(clusters)}, duplicates={len(duplicates)}"
    )


if __name__ == "__main__":
    main()
