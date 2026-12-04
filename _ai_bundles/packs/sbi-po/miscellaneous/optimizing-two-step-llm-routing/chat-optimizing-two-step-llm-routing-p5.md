# Subject Pack: chat-optimizing-two-step-llm-routing (Part 5/19 · Oldest-First)


---
## FILE: `chats/Optimizing Two-Step LLM Routing.md` [Part 5/19]
<!-- Q-MAP: Q1: Upgrade the script | Q2: 1. Auto-Splits Giant Files (<65 KB Chunks): Splits large boo | Q3: 2. Protects `hot-recent.md`: Never dumps huge (>40 KB) compe | Q4: 3. Dual-Mode Indexing (`Chats` vs. `Compendiums`): | Q5: 1. Open `build-kb.py` at the root of `inikashx-hub/ai-kb` →  | Q6: 2. Select all and replace with this upgraded script: -->

## User

Upgrade the script

## Model

Here is the upgraded **`build-kb.py`** with all three script improvements built in:

1. **Auto-Splits Giant Files (<65 KB Chunks):** Splits large books/compendiums like `document.md` cleanly at `#` / `##` chapter boundaries (ignoring `#` inside code blocks) so URL Context reads **100% of every fetched part** without cutting off mid-book.
2. **Protects `hot-recent.md`:** Never dumps huge (>40 KB) compendiums into `hot-recent.md`, and caps `hot-recent.md` at 70 KB total (newest chats first) so Turn 1 stays fast and complete.
3. **Dual-Mode Indexing (`Chats` vs. `Compendiums`):**
   * For **AI Studio chats** (`## User` / `## Model`): extracts **User Questions + `###` subheadings**.
   * For **Books / Compendiums** (like `document.md`): extracts **`#`, `##`, and `###` chapter titles** so `llms.txt` points straight to the exact chapter part.

### How to Apply It
1. Open **`build-kb.py`** at the root of `inikashx-hub/ai-kb` → tap the **pencil icon (✏️)**.
2. Select all and replace with this upgraded script:

```python
import hashlib
import os
import re
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_COLD_BYTES = 65_000          # Small enough that URL Context reads 100% without truncation
MAX_RECENT_FILE_BYTES = 40_000   # Huge compendiums go straight to Cold chunks, not hot-recent
MAX_RECENT_TOTAL_BYTES = 70_000  # Keep hot-recent.md fast and lightweight
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

def get_git_recent_files(days: int) -> set[Path]:
    try:
        out = subprocess.check_output(
            ["git", "log", f"--since={days} days ago", "--name-only", "--pretty=format:"],
            text=True,
        )
        return {Path(line.strip()) for line in out.splitlines() if line.strip()}
    except Exception:
        return set()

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

def split_by_heading_pattern(text: str, pattern: str) -> list[str]:
    """Split markdown text on heading lines outside fenced code blocks."""
    regex = re.compile(pattern)
    sections, current = [], []
    in_fence = False

    for line in text.splitlines(keepends=True):
        if line.lstrip().startswith("```"): in_fence = not in_fence if not in_fence and regex.match(line) and current: sections.append("".join(current).strip) current = [line] else: current.append(line)

    if current: sections.append("".join(current).strip) return [s for s in sections if s]

def split_large_body(body: str, max_bytes: int) -> list[str]: """Split huge files cleanly at chapters (H1/H2), then H3, then paragraphs.""" if len(body.encode("utf-8")) <= max_bytes: return [body]

    pieces = [] for sec in split_by_heading_pattern(body, r"^#{1,2}\s+"): if len(sec.encode("utf-8")) <= max_bytes: pieces.append(sec) continue

        for sub in split_by_heading_pattern(sec, r"^#{3}\s+"): if len(sub.encode("utf-8")) <= max_bytes: pieces.append(sub) continue

            # Fallback: split oversized section by paragraph breaks
            buf, buf_bytes = [], 0 for para in sub.split("\n\n"): p_bytes = len(para.encode("utf-8")) + 2 if buf and (buf_bytes + p_bytes > max_bytes): pieces.append("\n\n".join(buf).strip) buf, buf_bytes = [], 0 buf.append(para) buf_bytes += p_bytes if buf: pieces.append("\n\n".join(buf).strip)

    # Merge adjacent small sections back up to max_bytes
    merged, cur, cur_bytes = [], [], 0 for p in pieces: p_bytes = len(p.encode("utf-8")) + 2 if cur and (cur_bytes + p_bytes > max_bytes): merged.append("\n\n".join(cur)) cur, cur_bytes = [], 0 cur.append(p) cur_bytes += p_bytes if cur: merged.append("\n\n".join(cur))

    return merged

def extract_doc_info(path: Path, text: str, fallback_title: str = "") -> dict: h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE) title = h1_match.group(1).strip if h1_match else (fallback_title or path.stem)

    updated_date = None upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text) if upd_match: try: updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date except ValueError: updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE)) prompts = [] sections = []

    if is_chat: raw_prompts = re.findall( r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)", text, re.DOTALL | re.MULTILINE, ) for p in raw_prompts[:4]: compact = " ".join(p.split) if compact: prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE) skip = {"conclusion", "summary", "summary checklist before applying:"} sections = [h.strip[:90] for h in h3s if h.strip.lower not in skip][:8] else:
        # Non-chat compendium / notes: capture H1, H2, and H3 chapter headings
        hs = re.findall(r"^#{1,3}\s+(.+)$", text, re.MULTILINE) skip = {"table of contents", "contents", "index"} seen = set for h in hs: clean_h = " ".join(h.split)[:90] if clean_h and clean_h.lower not in skip and clean_h not in seen: seen.add(clean_h) sections.append(clean_h) if len(sections) >= 12: break

    return { "title": title, "updated_date": updated_date, "prompts": prompts, "sections": sections, }

def sanitize_slug(name: str) -> str: slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower return slug or "general"

def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str: label = f" {part_label}" if part_label else "" return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"

def write_cold_chunks(group_name: str, items: list[dict]) -> list[dict]: chunks = [] current_blocks, current_meta, current_size = [], [], 0

    for item in items: block = format_file_block(item["path"], item["body"], item.get("part_label", "")) block_size = len(block.encode("utf-8")) if current_blocks and (current_size + block_size > MAX_COLD_BYTES): chunks.append((current_blocks, current_meta)) current_blocks, current_meta, current_size = [], [], 0 current_blocks.append(block) current_meta.append(item) current_size += block_size

    if current_blocks: chunks.append((current_blocks, current_meta))

    written = [] for idx, (blocks, metas) in enumerate(chunks, start=1): suffix = f"-part{idx}" if len(chunks) > 1 else "" content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "".join(blocks) short_hash = hashlib.md5(content.encode("utf-8")).hexdigest[:8] filename = f"cold-{group_name}{suffix}.{short_hash}.md" (COLD_DIR / filename).write_text(content, encoding="utf-8")

        titles, prompts, sections, summaries, keywords = [], [], [], [], [] seen_titles = set for m in metas: d = m["updated_date"].isoformat if m["updated_date"] else "" lbl = f"{m['title']} {m.get('part_label', '')}".strip full_t = f"{lbl} ({d})" if d else lbl if full_t not in seen_titles: seen_titles.add(full_t) titles.append(full_t) prompts.extend(m["prompts"]) sections.extend(m["sections"]) if m["summary"]: summaries.append(m["summary"]) if m["keywords"]: keywords.append(m["keywords"])

        written.append( { "url": f"{RAW_BASE}/_ai_bundles/cold/{filename}", "group": f"{group_name}{suffix}", "titles": titles, "prompts": list(dict.fromkeys(prompts))[:10], "sections": list(dict.fromkeys(sections))[:16], "summaries": list(dict.fromkeys(summaries)), "keywords": list(dict.fromkeys(keywords)), } ) return written

def main: scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb")) if d.exists] if not scan_dirs: raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True) shutil.rmtree(COLD_DIR, ignore_errors=True) COLD_DIR.mkdir(parents=True, exist_ok=True)

    git_recent = get_git_recent_files(RECENT_DAYS) hot_core_blocks = [] recent_candidates = [] # (sort_date, block, byte_size) cold_groups: dict[str, list[dict]] = {}

    for root_dir in scan_dirs: for path in sorted(root_dir.rglob("*")): if not path.is_file or path.suffix.lower not in ALLOWED_EXTS: continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore") meta, body = parse_frontmatter(raw_text) body = clean_chat_wrapper(body) top_info = extract_doc_info(path, body) parts = path.parts

            is_hot = ( root_dir.name == "core" or (root_dir.name == "kb" and len(parts) > 2 and parts == "core") or meta.get("tier") == "hot" )

            if is_hot: hot_core_blocks.append(format_file_block(path, body)) continue

            # Tier 1 Recent check (only compact files <= MAX_RECENT_FILE_BYTES)
            body_bytes = len(body.encode("utf-8")) if top_info["updated_date"] is not None: is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS sort_d = top_info["updated_date"] else: is_recent = path in git_recent sort_d = TODAY if is_recent else date.min

            if is_recent and body_bytes <= MAX_RECENT_FILE_BYTES: blk = format_file_block(path, body) recent_candidates.append((sort_d, blk, len(blk.encode("utf-8"))))

            # Determine Tier 2 Cold group
            if root_dir.name == "chats": if len(parts) > 2: group_key = sanitize_slug(parts) elif top_info["updated_date"] is not None: group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}" else: group_key = "chats-general" else: raw_sub = parts if len(parts) > 2 else "general" group_key = sanitize_slug(raw_sub) if group_key == "chats" and top_info["updated_date"] is not None: group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"

            # Split giant files into <65 KB parts and index each part's own headings
            body_parts = split_large_body(body, MAX_COLD_BYTES - 1500) total_parts = len(body_parts) for idx, part_body in enumerate(body_parts, start=1): part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else "" part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"]) cold_groups.setdefault(group_key, []).append( { "path": path, "body": part_body, "part_label": part_label, "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": part_info["prompts"], "sections": part_info["sections"], "summary": meta.get("summary", ""), "keywords": meta.get("keywords", ""), } )

    # Write Tier 1 Core
    core_text = ( "# Tier 1: Core Knowledge\n" + "".join(hot_core_blocks) if hot_core_blocks else "# Tier 1: Core Knowledge\nNo core files configured yet." ) (OUT_DIR / "hot-core.md").write_text(core_text, encoding="utf-8")

    # Write Tier 1 Recent (newest first, capped at MAX_RECENT_TOTAL_BYTES)
    recent_candidates.sort(key=lambda x: x, reverse=True) selected_recent, recent_bytes = [], 0 for _, blk, b_size in recent_candidates: if selected_recent and (recent_bytes + b_size > MAX_RECENT_TOTAL_BYTES): break selected_recent.append(blk) recent_bytes += b_size

    recent_text = ( f"# Tier 1: Recent Compact Chats (Last {RECENT_DAYS} Days)\n" + "".join(selected_recent) if selected_recent else f"# Tier 1: Recent Changes\nNo compact chats updated in the last {RECENT_DAYS} days (large compendiums are indexed in llms.txt)." ) (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    # Write Tier 2 Cold Bundles & llms.txt
    index_entries = [] for group_name, items in sorted(cold_groups.items): index_entries.extend(write_cold_chunks(group_name, items))

    lines = [ "# Knowledge Base Index (Tier 2 Cold Bundles)", "# Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read Cold parts below.", "", ] for entry in index_entries: lines.append(f"- URL: {entry['url']}") lines.append(f" Topic Group: {entry['group']}") lines.append(f" Files/Parts: {' | '.join(entry['titles'])}") if entry["prompts"]: lines.append(f" User Questions: {' | '.join(entry['prompts'])}") if entry["sections"]: lines.append(f" Topics/Chapters: {' | '.join(entry['sections'])}") if entry["summaries"]: lines.append(f" Summary: {' | '.join(entry['summaries'])}") if entry["keywords"]: lines.append(f" Keywords: {' | '.join(entry['keywords'])}") lines.append("")

    (OUT_DIR / "llms.txt").write_text("\n".join(lines), encoding="utf-8") print(f"Built {len(index_entries)} cold bundle(s) and updated Tier 1 + llms.txt.")

if __name__ == "__main__": main ```

3. Tap **Commit changes...**.

---

### Quick Test After Commit
1. Wait ~15 seconds (check **More ▾ → Actions** until green ✅).
2. In Google AI Studio, turn **Grounding with Google Search → OFF** (leave only **URL context → ON**).
3. Start a **fresh chat**, paste your **3 pinned URLs + a question about Chapter 4 of `document.md`** (e.g., *"Which exact Cold Bundle has Chapter 4 Government Schemes, and what topics/years are inside it?"*), and watch it route cleanly to the exact `<65 KB` part!

---

## User

# Untitled prompt

---

## You

Read every URL above via URL context and answer my previous question with exact FILE citations. Comprehensive analysis of the examiner's question setting pattern for scheme questions

---

## AI Studio

Tier 1 contains no relevant compendium files, so I am requesting Part 1 (the only bundle in `llms.txt` listing `Included Topic Chapters`) alongside evenly spaced Parts 4, 8, and 12 to map the archive and locate all scheme questions.

```text
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.b4ef2929.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part4.c8517c24.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part8.1bd816b5.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part12.c260178d.md
Read every URL above via URL context and answer my previous question with exact FILE citations.
```

## You

Read every URL above via URL context and answer my previous question with exact FILE citations.

## AI Studio

Part 1 identifies Chapter 4 (*Government Schemes & Initiatives*, 342 questions) and Chapter 3 (*Indian Economy & Union Budget*, 156 questions), which fall between Part 4 (Chapter 2) and Part 8 (Chapter 7), so please load Parts 5, 6, and 7 to read those chapters in full.

```text
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part5.5b52c641.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part6.2c69a78c.md
https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part7.a6658fe9.md
Read every URL above via URL context and answer my previous question with exact FILE citations.
```

## You

Read every URL above via URL context and answer my previous question with exact FILE citations.
