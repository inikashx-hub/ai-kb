#!/usr/bin/env python3
"""
ai-kb Bundle Builder (Tiered Hybrid + 2-Level Index + Static 1-Turn Packs)
Zero external dependencies (Python 3 stdlib only).
"""

import datetime
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Dict, List, Optional, Tuple

GITHUB_OWNER = os.environ.get("KB_GITHUB_OWNER", "inikashx-hub")
GITHUB_REPO = os.environ.get("KB_GITHUB_REPO", "ai-kb")
GITHUB_BRANCH = os.environ.get("KB_GITHUB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/{GITHUB_BRANCH}"

CORE_DIR = Path("core")
CHATS_DIR = Path("chats")
PACKS_CONFIG_FILE = Path("packs.json")

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"

MAX_BUNDLE_BYTES = 34_000       # Safe ceiling below ~35-40 KB URL-Context truncation
MAX_INDEX_BYTES = 30_000        # Safe ceiling for llms.txt & llms-<topic>.txt
MAX_RECENT_DAYS = 14
MAX_RECENT_TOTAL_BYTES = 32_000
MAX_RECENT_INLINE_BYTES = 8_000
URL_LIMIT_WARN = 20


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def sanitize_slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "untitled"


def truncate_chars(text: str, limit: int = 140) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 3].rstrip() + "..."


def get_git_updated_ts(path: Path) -> Optional[int]:
    try:
        out = subprocess.check_output(
            ["git", "log", "-1", "--format=%ct", "--", path.as_posix()],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out.isdigit():
            return int(out)
    except Exception:
        pass
    return None


def parse_updated_info(path: Path, text: str) -> Tuple[str, int]:
    # Prefer explicit **Updated:** YYYY-MM-DD or frontmatter updated: YYYY-MM-DD
    m = re.search(r"(?:\*\*Updated:\*\*|^updated:)\s*(\d{4}-\d{2}-\d{2})", text, re.MULTILINE | re.IGNORECASE)
    if m:
        date_str = m.group(1)
        try:
            dt = datetime.datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
            return date_str, int(dt.timestamp())
        except ValueError:
            pass

    git_ts = get_git_updated_ts(path)
    if git_ts is not None:
        dt = datetime.datetime.fromtimestamp(git_ts, tz=datetime.timezone.utc)
        return dt.strftime("%Y-%m-%d"), git_ts

    stat_ts = int(path.stat().st_mtime)
    dt = datetime.datetime.fromtimestamp(stat_ts, tz=datetime.timezone.utc)
    return dt.strftime("%Y-%m-%d"), stat_ts


def extract_doc_info(path: Path, text: str, is_chat: bool) -> dict:
    rel_posix = path.as_posix()
    lines = text.splitlines()

    title = path.stem
    for ln in lines[:20]:
        m = re.match(r"^#\s+(.+)$", ln.strip())
        if m:
            title = m.group(1).strip()
            break

    # Extract headings excluding ## User / ## Model
    headings: List[str] = []
    for ln in lines:
        m = re.match(r"^#{2,3}\s+(.+)$", ln.strip())
        if m:
            h = m.group(1).strip()
            if h.lower() not in ("user", "model"):
                headings.append(h)

    # Extract User prompts cleanly for chats
    prompts: List[str] = []
    if is_chat:
        raw_prompts = re.findall(
            r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
            text,
            flags=re.MULTILINE | re.DOTALL,
        )
        seen_p = set()
        for p in raw_prompts:
            snippet = truncate_chars(p, 130)
            if snippet and snippet not in seen_p:
                seen_p.add(snippet)
                prompts.append(snippet)
                if len(prompts) >= 3:
                    break

    # Fallback preview snippet
    preview = ""
    if prompts:
        preview = prompts[0]
    else:
        for ln in lines:
            s = ln.strip()
            if not s or s.startswith("#") or s.startswith("**Updated:**") or s == "---":
                continue
            preview = truncate_chars(s, 130)
            break

    updated_str, updated_ts = parse_updated_info(path, text)
    parts = path.parts
    if is_chat:
        topic = sanitize_slug(parts[1]) if len(parts) >= 3 else "general-chats"
    else:
        topic = "core"

    return {
        "path": path,
        "rel": rel_posix,
        "title": title,
        "is_chat": is_chat,
        "topic": topic,
        "updated": updated_str,
        "updated_ts": updated_ts,
        "size": utf8_len(text),
        "text": text,
        "headings": list(dict.fromkeys(headings))[:6],
        "prompts": prompts,
        "preview": preview,
    }


def split_utf8_safe(text: str, max_bytes: int) -> List[str]:
    raw = text.encode("utf-8")
    out: List[str] = []
    pos = 0
    n = len(raw)
    step = max(256, max_bytes)
    while pos < n:
        slice_bytes = raw[pos : pos + step]
        piece = slice_bytes.decode("utf-8", errors="ignore")
        consumed = len(piece.encode("utf-8"))
        if consumed == 0:
            pos += 1
            continue
        out.append(piece)
        pos += consumed
    return out


def split_markdown_cleanly(rel_path: str, title: str, text: str, max_bytes: int) -> List[str]:
    """
    Splits Markdown into chunks strictly <= max_bytes UTF-8, preserving heading context
    and balancing ``` code fences if forced to split inside a long code block.
    """
    header_overhead = 220
    budget = max(4_000, max_bytes - header_overhead)
    if utf8_len(text) <= max_bytes:
        return [text]

    lines = text.splitlines(keepends=True)
    chunks: List[str] = []
    buf: List[str] = []
    buf_bytes = 0
    current_heading = ""
    open_fence: Optional[str] = None

    def flush_chunk(is_continuation: bool) -> None:
        nonlocal buf, buf_bytes
        if not buf:
            return
        body = "".join(buf).rstrip()
        if open_fence is not None:
            body += "\n```"
        chunks.append(body)
        buf = []
        buf_bytes = 0
        if is_continuation:
            ctx = f"[Context: {title} | {rel_path}" + (f" | {current_heading}" if current_heading else "") + "]\n\n"
            if open_fence is not None:
                ctx += f"```{open_fence}\n"
            buf.append(ctx)
            buf_bytes = utf8_len(ctx)

    for ln in lines:
        stripped = ln.strip()
        if open_fence is None:
            m_head = re.match(r"^(#{1,3}\s+.+)$", stripped)
            if m_head and m_head.group(1).lower() not in ("## user", "## model"):
                current_heading = m_head.group(1)

        ln_bytes = utf8_len(ln)
        if ln_bytes > budget:
            if buf:
                flush_chunk(is_continuation=True)
            for piece in split_utf8_safe(ln, budget):
                ctx = f"[Context: {title} | {rel_path}]\n\n" if chunks else ""
                if open_fence is not None:
                    ctx += f"```{open_fence}\n"
                chunk_body = (ctx + piece).rstrip()
                if open_fence is not None:
                    chunk_body += "\n```"
                chunks.append(chunk_body)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush_chunk(is_continuation=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        # Update fence state AFTER appending line
        if stripped.startswith("```"):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        body = "".join(buf).rstrip()
        if body:
            chunks.append(body)

    total = len(chunks)
    if total == 1:
        return chunks

    labeled: List[str] = []
    for idx, body in enumerate(chunks, start=1):
        prefix = f"<!-- FILE: {rel_path} [Part {idx}/{total}] -->\n"
        labeled.append(prefix + body)
    return labeled


def pack_docs_into_parts(docs: List[dict], max_bytes: int) -> List[Tuple[str, List[dict]]]:
    """
    Packs a list of docs into <= max_bytes bundles. Returns [(markdown_text, [included_docs])].
    """
    parts: List[Tuple[str, List[dict]]] = []
    cur_blocks: List[str] = []
    cur_docs: List[dict] = []
    cur_bytes = 0

    def flush() -> None:
        nonlocal cur_blocks, cur_docs, cur_bytes
        if cur_blocks:
            parts.append(("\n\n---\n\n".join(cur_blocks).strip() + "\n", cur_docs))
            cur_blocks = []
            cur_docs = []
            cur_bytes = 0

    for doc in docs:
        wrapper_prefix = f"<!-- FILE: {doc['rel']} | Updated: {doc['updated']} -->\n"
        sub_budget = max_bytes - utf8_len(wrapper_prefix) - 64
        pieces = split_markdown_cleanly(doc["rel"], doc["title"], doc["text"], sub_budget)

        for piece in pieces:
            block = wrapper_prefix + piece
            block_bytes = utf8_len(block) + 8
            if cur_blocks and (cur_bytes + block_bytes > max_bytes):
                flush()
            cur_blocks.append(block)
            if doc not in cur_docs:
                cur_docs.append(doc)
            cur_bytes += block_bytes

    flush()
    return parts


def collect_docs() -> Tuple[List[dict], List[dict]]:
    core_docs: List[dict] = []
    chat_docs: List[dict] = []

    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*.md")):
            txt = p.read_text(encoding="utf-8", errors="replace")
            core_docs.append(extract_doc_info(p, txt, is_chat=False))

    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*.md")):
            txt = p.read_text(encoding="utf-8", errors="replace")
            doc = extract_doc_info(p, txt, is_chat=True)
            if re.search(r"^tier:\s*hot\b", txt, flags=re.MULTILINE | re.IGNORECASE):
                core_docs.append(doc)
            else:
                chat_docs.append(doc)

    return core_docs, chat_docs


def write_hot_core(core_docs: List[dict]) -> List[str]:
    if not core_docs:
        out = OUT_DIR / "hot-core.md"
        out.write_text(
            "# Hot Core Knowledge Base\n\n"
            "_No files in `core/` yet. Add `[core]` to any Drive chat/folder or place Markdown files under `core/`._\n",
            encoding="utf-8",
        )
        return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    parts = pack_docs_into_parts(core_docs, MAX_BUNDLE_BYTES - 200)
    urls: List[str] = []
    total = len(parts)
    for idx, (body, _) in enumerate(parts, start=1):
        fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md"
        header = f"# Hot Core Knowledge Base (Part {idx}/{total})\n\n" if total > 1 else "# Hot Core Knowledge Base\n\n"
        (OUT_DIR / fname).write_text(header + body, encoding="utf-8")
        urls.append(f"{RAW_BASE}/_ai_bundles/{fname}")
    return urls


def write_cold_and_2level_index(
    chat_docs: List[dict],
    hot_core_urls: List[str],
    pack_urls_by_topic: Dict[str, List[str]],
) -> Dict[str, List[str]]:
    """
    Writes _ai_bundles/cold/*.md, _ai_bundles/topics/llms-<topic>.txt (sharded if >30 KB),
    and Master _ai_bundles/llms.txt. Returns {rel_path: [cold_urls]}.
    """
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)

    docs_by_topic: Dict[str, List[dict]] = {}
    for d in chat_docs:
        docs_by_topic.setdefault(d["topic"], []).append(d)

    doc_to_cold_urls: Dict[str, List[str]] = {}
    master_topic_rows: List[str] = []

    for topic in sorted(docs_by_topic.keys()):
        tdocs = sorted(docs_by_topic[topic], key=lambda x: x["rel"])
        bundles = pack_docs_into_parts(tdocs, MAX_BUNDLE_BYTES - 160)

        topic_entries: List[str] = []
        for idx, (body, inc_docs) in enumerate(bundles, start=1):
            content_hash = hashlib.sha256(body.encode("utf-8")).hexdigest()[:8]
            fname = f"{topic}-{idx:02d}-{content_hash}.md"
            cold_path = COLD_DIR / fname
            cold_path.write_text(body, encoding="utf-8")

            cold_url = f"{RAW_BASE}/_ai_bundles/cold/{fname}"
            kb_size = utf8_len(body) / 1024.0
            for d in inc_docs:
                doc_to_cold_urls.setdefault(d["rel"], [])
                if cold_url not in doc_to_cold_urls[d["rel"]]:
                    doc_to_cold_urls[d["rel"]].append(cold_url)

            # Build per-bundle index block guaranteeing every doc in the bundle is represented
            entry_lines = [
                f"### Bundle: {cold_url} ({kb_size:.1f} KB)",
            ]
            for d in inc_docs:
                entry_lines.append(f"- **File:** `{d['rel']}` | **Title:** {d['title']} | **Updated:** {d['updated']}")
                if d["headings"]:
                    entry_lines.append(f"  - Sections: {', '.join(d['headings'][:4])}")
                if d["prompts"]:
                    p_str = " | ".join(f'"{p}"' for p in d["prompts"][:2])
                    entry_lines.append(f"  - Prompts: {p_str}")
                elif d["preview"]:
                    entry_lines.append(f"  - Preview: {d['preview']}")
            topic_entries.append("\n".join(entry_lines))

        # Shard llms-<topic>.txt if total entries exceed MAX_INDEX_BYTES
        shard_texts: List[str] = []
        cur_entries: List[str] = []
        cur_bytes = 0
        header_base = f"# Topic Index: {topic} ({len(tdocs)} file(s), {len(bundles)} cold bundle(s))\n"
        pack_list = pack_urls_by_topic.get(topic, [])
        if pack_list:
            header_base += f"# 1-Turn Static Pack ({len(pack_list)} part(s)): {pack_list[0]}\n"
        header_base += "\n"

        for ent in topic_entries:
            eb = utf8_len(ent) + 2
            if cur_entries and (utf8_len(header_base) + cur_bytes + eb > MAX_INDEX_BYTES):
                shard_texts.append(header_base + "\n\n".join(cur_entries) + "\n")
                cur_entries = []
                cur_bytes = 0
            cur_entries.append(ent)
            cur_bytes += eb
        if cur_entries:
            shard_texts.append(header_base + "\n\n".join(cur_entries) + "\n")

        shard_urls: List[str] = []
        for s_idx, s_body in enumerate(shard_texts, start=1):
            t_fname = f"llms-{topic}.txt" if len(shard_texts) == 1 else f"llms-{topic}-{s_idx}.txt"
            (TOPICS_DIR / t_fname).write_text(s_body, encoding="utf-8")
            shard_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{t_fname}")

        sample_titles = ", ".join(d["title"] for d in tdocs[:5])
        if len(tdocs) > 5:
            sample_titles += f", +{len(tdocs) - 5} more"

        row_lines = [
            f"## Topic: `{topic}` ({len(tdocs)} files, {len(bundles)} cold bundles)",
            f"- Index URL(s): " + " | ".join(shard_urls),
        ]
        if pack_list:
            row_lines.append(f"- 1-Turn Pack ({len(pack_list)} part(s)): `{topic}-p1..p{len(pack_list)}.md` -> {pack_list[0]}")
        row_lines.append(f"- Topics/Chats: {sample_titles}")
        master_topic_rows.append("\n".join(row_lines))

    master_lines = [
        "# ai-kb Master Directory (2-Level Index)",
        "",
        "## Tier 1 (Always-Ready Bundles)",
        *[f"- Hot Core: {u}" for u in hot_core_urls],
        f"- Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
        f"- All 1-Turn Static Packs: {RAW_BASE}/_ai_bundles/packs-list.txt",
        "",
        "## Routing Instructions",
        "1. If the user's question matches a topic below with <=20 pack parts, suggest the Static Pack URLs for 1-turn reading.",
        "2. Otherwise, output ONLY the matching Topic Index URL(s) (`llms-<topic>.txt`) first, then pick exact Cold Bundle URLs from inside it.",
        "",
        f"## Tier 2 Topic Indexes ({len(docs_by_topic)} topics, {len(chat_docs)} total chat files)",
        "",
        *master_topic_rows,
        "",
    ]

    master_text = "\n".join(master_lines)
    if utf8_len(master_text) > MAX_INDEX_BYTES:
        # Trim sample titles gracefully if repo ever reaches hundreds of topics
        compact_rows = [
            re.sub(r"\n- Topics/Chats:.*", "", r) for r in master_topic_rows
        ]
        master_lines = master_lines[: master_lines.index("## Tier 2 Topic Indexes" if False else master_topic_rows[0])]
        # Rebuild compact version
        master_text = "\n".join(
            [
                "# ai-kb Master Directory (2-Level Index - Compact)",
                "",
                *[f"- Hot Core: {u}" for u in hot_core_urls],
                f"- Hot Recent (14d Digest): {RAW_BASE}/_ai_bundles/hot-recent.md",
                f"- Static Packs List: {RAW_BASE}/_ai_bundles/packs-list.txt",
                "",
                *compact_rows,
                "",
            ]
        )

    (OUT_DIR / "llms.txt").write_text(master_text, encoding="utf-8")
    return doc_to_cold_urls


def build_packs(core_docs: List[dict], chat_docs: List[dict]) -> Tuple[Dict[str, List[str]], Dict[str, List[str]]]:
    """
    Generates static hash-free packs under _ai_bundles/packs/ and _ai_bundles/packs-list.txt.
    Returns (pack_urls_by_topic, doc_to_pack_urls).
    """
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    all_docs = core_docs + chat_docs

    pack_specs: Dict[str, List[dict]] = {}

    # 1. Custom packs from packs.json (takes priority if pack name overlaps)
    if PACKS_CONFIG_FILE.exists():
        try:
            cfg = json.loads(PACKS_CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(cfg, dict):
                for raw_name, patterns in cfg.items():
                    pname = sanitize_slug(str(raw_name))
                    if not isinstance(patterns, list):
                        continue
                    matched = [
                        d for d in all_docs
                        if any(fnmatch.fnmatch(d["rel"], pat) for pat in patterns)
                    ]
                    if matched:
                        pack_specs[pname] = matched
        except Exception as exc:
            print(f"Warning: failed parsing packs.json: {exc}")

    # 2. Auto topic-folder packs (chats/<topic>/*.md -> <topic>-p1..pN.md)
    by_topic: Dict[str, List[dict]] = {}
    root_chats: List[dict] = []
    for d in chat_docs:
        parts = d["path"].parts
        if len(parts) >= 3:
            by_topic.setdefault(d["topic"], []).append(d)
        else:
            root_chats.append(d)

    for topic, docs in sorted(by_topic.items()):
        if topic not in pack_specs:
            pack_specs[topic] = sorted(docs, key=lambda x: x["rel"])

    # 3. Per-chat static packs for root chats/*.md -> chat-<slug>-p1..pN.md
    small_root_chats: List[dict] = []
    for d in root_chats:
        pname = f"chat-{sanitize_slug(d['path'].stem)}"
        if pname not in pack_specs:
            pack_specs[pname] = [d]
        if d["size"] <= MAX_BUNDLE_BYTES:
            small_root_chats.append(d)

    if len(small_root_chats) > 1 and "study-chats" not in pack_specs:
        pack_specs["study-chats"] = sorted(small_root_chats, key=lambda x: x["rel"])

    pack_urls_by_topic: Dict[str, List[str]] = {}
    doc_to_pack_urls: Dict[str, List[str]] = {}
    packs_list_lines: List[str] = [
        "# ai-kb Static 1-Turn Packs",
        f"# Paste up to {URL_LIMIT_WARN} part URLs directly into a single AI Studio turn.",
        "",
    ]

    for pname in sorted(pack_specs.keys()):
        pdocs = pack_specs[pname]
        parts = pack_docs_into_parts(pdocs, MAX_BUNDLE_BYTES - 160)
        urls: List[str] = []
        total_kb = 0.0
        total_parts = len(parts)

        for idx, (body, inc_docs) in enumerate(parts, start=1):
            fname = f"{pname}-p{idx}.md"
            full_text = f"# Pack: {pname} (Part {idx}/{total_parts})\n\n" + body
            (PACKS_DIR / fname).write_text(full_text, encoding="utf-8")
            url = f"{RAW_BASE}/_ai_bundles/packs/{fname}"
            urls.append(url)
            total_kb += utf8_len(full_text) / 1024.0
            for d in inc_docs:
                doc_to_pack_urls.setdefault(d["rel"], [])
                if url not in doc_to_pack_urls[d["rel"]]:
                    doc_to_pack_urls[d["rel"]].append(url)

        if pname in by_topic:
            pack_urls_by_topic[pname] = urls
        elif pname == "study-chats":
            pack_urls_by_topic["general-chats"] = urls

        warn = f" [>{URL_LIMIT_WARN} parts: split across turns]" if total_parts > URL_LIMIT_WARN else ""
        packs_list_lines.append(f"## {pname} ({total_parts} part(s), {total_kb:.1f} KB){warn}")
        packs_list_lines.extend(urls)
        packs_list_lines.append("")

    (OUT_DIR / "packs-list.txt").write_text("\n".join(packs_list_lines), encoding="utf-8")
    return pack_urls_by_topic, doc_to_pack_urls


def write_hot_recent(
    all_docs: List[dict],
    doc_to_pack_urls: Dict[str, List[str]],
    doc_to_cold_urls: Dict[str, List[str]],
) -> None:
    now_ts = int(datetime.datetime.now(tz=datetime.timezone.utc).timestamp())
    cutoff_ts = now_ts - (MAX_RECENT_DAYS * 86400)

    recent_docs = sorted(
        [d for d in all_docs if d["updated_ts"] >= cutoff_ts],
        key=lambda x: (-x["updated_ts"], x["rel"]),
    )

    if not recent_docs:
        (OUT_DIR / "hot-recent.md").write_text(
            f"# Hot Recent (Last {MAX_RECENT_DAYS} Days)\n\n_No files updated in the last {MAX_RECENT_DAYS} days._\n",
            encoding="utf-8",
        )
        return

    header = (
        f"# Hot Recent Digest (Last {MAX_RECENT_DAYS} Days)\n\n"
        f"Covers {len(recent_docs)} recently updated file(s), including large >25 KB study chats via direct Pack/Cold links.\n\n"
        "## Recent Activity Digest\n\n"
    )
    digest_budget = 18_000
    digest_blocks: List[str] = []
    cur_bytes = utf8_len(header)

    for d in recent_docs:
        kb_size = d["size"] / 1024.0
        packs = doc_to_pack_urls.get(d["rel"], [])
        colds = doc_to_cold_urls.get(d["rel"], [])
        lines = [f"- **{d['title']}** (`{d['rel']}`, {kb_size:.1f} KB, Updated: {d['updated']})"]
        if packs:
            pack_ref = packs[0] if len(packs) == 1 else f"{packs[0]} .. ({len(packs)} parts)"
            lines.append(f"  - Pack: {pack_ref}")
        if colds:
            lines.append(f"  - Cold: {colds[0]}")
        if d["prompts"]:
            lines.append("  - Prompts: " + " | ".join(f'"{p}"' for p in d["prompts"][:2]))
        elif d["headings"]:
            lines.append("  - Sections: " + ", ".join(d["headings"][:4]))

        block = "\n".join(lines) + "\n"
        if cur_bytes + utf8_len(block) > digest_budget and digest_blocks:
            digest_blocks.append(f"\n_...and {len(recent_docs) - len(digest_blocks)} more recent files (see `llms.txt`)._\n")
            break
        digest_blocks.append(block)
        cur_bytes += utf8_len(block)

    # Append full text of compact recent docs (<= 8 KB) while staying <= MAX_RECENT_TOTAL_BYTES
    inline_blocks: List[str] = []
    for d in recent_docs:
        if d["size"] > MAX_RECENT_INLINE_BYTES:
            continue
        block = f"### {d['title']} (`{d['rel']}`, Updated: {d['updated']})\n\n{d['text'].strip()}\n"
        projected = cur_bytes + utf8_len("\n## Compact Notes (Full Inline)\n\n") + sum(utf8_len(x) + 8 for x in inline_blocks) + utf8_len(block)
        if projected > MAX_RECENT_TOTAL_BYTES:
            break
        inline_blocks.append(block)

    out_parts = [header + "".join(digest_blocks)]
    if inline_blocks:
        out_parts.append("\n## Compact Notes (Full Inline)\n\n" + "\n---\n\n".join(inline_blocks) + "\n")

    (OUT_DIR / "hot-recent.md").write_text("".join(out_parts), encoding="utf-8")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for sub in (COLD_DIR, TOPICS_DIR, PACKS_DIR):
        if sub.exists():
            shutil.rmtree(sub)

    core_docs, chat_docs = collect_docs()
    hot_core_urls = write_hot_core(core_docs)
    pack_urls_by_topic, doc_to_pack_urls = build_packs(core_docs, chat_docs)
    doc_to_cold_urls = write_cold_and_2level_index(chat_docs, hot_core_urls, pack_urls_by_topic)
    write_hot_recent(core_docs + chat_docs, doc_to_pack_urls, doc_to_cold_urls)

    print(
        f"Built bundles: {len(core_docs)} core, {len(chat_docs)} chat docs, "
        f"{len(list(COLD_DIR.glob('*.md')))} cold chunks, "
        f"{len(list(TOPICS_DIR.glob('*.txt')))} topic index(es), "
        f"{len(list(PACKS_DIR.glob('*.md')))} pack part(s)."
    )


if __name__ == "__main__":
    main()
