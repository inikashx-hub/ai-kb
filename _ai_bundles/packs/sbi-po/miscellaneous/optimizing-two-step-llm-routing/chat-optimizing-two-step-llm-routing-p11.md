# Subject Pack: chat-optimizing-two-step-llm-routing (Part 11/19 · Oldest-First)


---
## FILE: `chats/Optimizing Two-Step LLM Routing.md` [Part 11/19]
<!-- Q-MAP: Q1: 1. Wait ~15 seconds for the GitHub Action to finish. | Q2: 2. Open `_ai_bundles/packs-list.txt` → tap Raw in your repo. | Q3: 3. Copy the `schemes` block (just ~3 URLs + instruction line | Q4: 4. Open a fresh AI Studio chat, tap the `schemes` clipboard  | Q5: So, packs are chosen by you. I need flexibility | Q6: 1. Auto-Packs by Folder & Chapter (Zero Hardcoding): | Q7: 2. Optional `packs.json` to Bundle Your Own Custom Packs: | Q8: 3. One Prompt Supports Both Modes: -->

### Step 3: Grab Your 1-Turn Packs & Pin Them!
1. Wait ~15 seconds for the GitHub Action to finish.
2. Open **`_ai_bundles/packs-list.txt`** → tap **Raw** in your repo.
3. Copy the **`schemes`** block (just ~3 URLs + instruction line!) and pin it in your **Gboard Clipboard**. Pin `rbi-economy`, `static-gk`, `study-chats`, etc. too.
4. Open a **fresh AI Studio chat**, tap the **`schemes`** clipboard pin, type your question right below it:
   > *"Comprehensive analysis of the examiner's question setting pattern for scheme questions"*
   and hit **Run**—you’ll get the full analysis across **all 342 scheme questions in 1 single turn**!

## User

So, packs are chosen by you. I need flexibility

## Model

Fair point—hardcoding subjects in Python locks you in.

Here is how to make it **100% user-controlled and flexible** so you never have to touch Python again:

1. **Auto-Packs by Folder & Chapter (Zero Hardcoding):**
   * Any folder you create (e.g., `chats/quant/`, `chats/coding/`) automatically becomes its own pack (`quant-p1.md`, `coding-p1.md`).
   * Any multi-chapter book automatically creates **one pack per chapter** using its own TOC title (`ch04-government-schemes-p1..p3.md`, `ch13-important-days-p1.md`, etc.)—works on *any* subject or PDF you upload in the future.
2. **Optional `packs.json` to Bundle Your Own Custom Packs:**
   Whenever *you* decide you want specific chapters or folders combined into a single 1-turn pack, just drop a tiny `packs.json` file at your repo root using wildcards—no Python changes needed.
3. **One Prompt Supports Both Modes:**
   Paste any pack URLs (or mix chapters on the fly, up to 20 URLs) for **1-turn** answers, **or** paste `llms.txt` whenever a question spans unknown topics for **2-turn** auto-routing.

### Step 1: Update `build-kb.py` (Zero Hardcoding + `packs.json` Support)

Replace **`build-kb.py`** with this flexible version:

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
PACKS_DIR = OUT_DIR / "packs"
PACKS_CONFIG = Path("packs.json")

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 40_000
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

def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())

def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return slug or "general"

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

def split_compendium_by_chapters(
    body: str, max_bytes: int, known_chapters: list[tuple[int, str]]
) -> list[dict]:
    sections: list[dict] = []
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw_name = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False

    for line in body.splitlines(keepends=True):
        if line.lstrip().startswith("```"): in_fence = not in_fence

        low = line.lower if not in_fence: if "included topic chapters" in low or "table of contents" in low: in_toc = True if "answer:" in low: if not seen_qa and cur_num == 0 and known_chapters: cur_num = known_chapters cur_raw_name = known_chapters cur_title = f"{cur_num}. {cur_raw_name}" in_toc = False seen_qa = True

            ch_hit = match_known_chapter(line, known_chapters) if ch_hit and (seen_qa or not in_toc): if cur_lines: sections.append( {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip} ) cur_num, cur_title, cur_raw_name = ch_hit cur_lines = [line] continue

        cur_lines.append(line)

    if cur_lines: sections.append( {"num": cur_num, "title": cur_title, "raw_name": cur_raw_name, "text": "".join(cur_lines).strip} )

    chunks: list[dict] = [] for sec in sections: text = sec["text"] if not text: continue if len(text.encode("utf-8")) <= max_bytes: chunks.append(sec) continue

        buf, buf_bytes, part_idx = [], 0, 1 for para in text.split("\n\n"): p_bytes = len(para.encode("utf-8")) + 2 if buf and (buf_bytes + p_bytes > max_bytes): chunk_body = "\n\n".join(buf).strip if part_idx > 1 and sec["num"] > 0: chunk_body = f"## [Chapter Context: {sec['title']}]\n\n{chunk_body}" chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": chunk_body}) buf, buf_bytes = [], 0 part_idx += 1 buf.append(para) buf_bytes += p_bytes if buf: chunk_body = "\n\n".join(buf).strip if part_idx > 1 and sec["num"] > 0: chunk_body = f"## [Chapter Context: {sec['title']}]\n\n{chunk_body}" chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": chunk_body})

    return chunks

def split_plain_large_body(body: str, max_bytes: int) -> list[str]: if len(body.encode("utf-8")) <= max_bytes: return [body] chunks, buf, buf_bytes = [], [], 0 for para in body.split("\n\n"): p_bytes = len(para.encode("utf-8")) + 2 if buf and (buf_bytes + p_bytes > max_bytes): chunks.append("\n\n".join(buf).strip) buf, buf_bytes = [], 0 buf.append(para) buf_bytes += p_bytes if buf: chunks.append("\n\n".join(buf).strip) return chunks

def make_preview(text: str) -> str: clean_lines = [ strip_md_noise(ln) for ln in text.splitlines if ln.strip and not ln.strip.startswith("## [Chapter Context:") ] joined = " ".join(ln for ln in clean_lines if ln) if len(joined) <= 200: return joined return f"{joined[:100]} ... {joined[-100:]}"

def extract_doc_info( path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None ) -> dict: h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE) title = h1_match.group(1).strip if h1_match else (fallback_title or path.stem)

    updated_date = None upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text) if upd_match: try: updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date except ValueError: updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE)) prompts, sections = [], []

    if is_chat: raw_prompts = re.findall( r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)", text, re.DOTALL | re.MULTILINE, ) for p in raw_prompts[:4]: compact = " ".join(p.split) if compact: prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE) skip = {"conclusion", "summary", "summary checklist before applying:"} sections = [h.strip[:90] for h in h3s if h.strip.lower not in skip][:8] else: seen = set for line in text.splitlines: for ch in find_chapter_markers(line, known_chapters): if ch not in seen: seen.add(ch) sections.append(ch) if len(sections) >= 12: break if len(sections) >= 12: break

    return { "title": title, "updated_date": updated_date, "prompts": prompts, "sections": sections, "preview": make_preview(text) if not is_chat else "", }

def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str: label = f" {part_label}" if part_label else "" return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"

def write_cold_chunks(group_name: str, items: list[dict]) -> list[dict]: chunks, current_blocks, current_meta, current_size = [], [], [], 0 for item in items: block = format_file_block(item["path"], item["body"], item.get("part_label", "")) block_size = len(block.encode("utf-8")) if current_blocks and (current_size + block_size > MAX_PART_BYTES): chunks.append((current_blocks, current_meta)) current_blocks, current_meta, current_size = [], [], 0 current_blocks.append(block) current_meta.append(item) current_size += block_size if current_blocks: chunks.append((current_blocks, current_meta))

    written = [] for idx, (blocks, metas) in enumerate(chunks, start=1): suffix = f"-part{idx}" if len(chunks) > 1 else "" content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "".join(blocks) short_hash = hashlib.md5(content.encode("utf-8")).hexdigest[:8] filename = f"cold-{group_name}{suffix}.{short_hash}.md" (COLD_DIR / filename).write_text(content, encoding="utf-8")

        titles, prompts, sections, previews = [], [], [], [] for m in metas: d = m["updated_date"].isoformat if m["updated_date"] else "" lbl = f"{m['title']} {m.get('part_label', '')}".strip full_t = f"{lbl} ({d})" if d else lbl if full_t not in titles: titles.append(full_t) prompts.extend(m["prompts"]) sections.extend(m["sections"]) if m["preview"]: previews.append(m["preview"])

        written.append( { "url": f"{RAW_BASE}/_ai_bundles/cold/{filename}", "group": f"{group_name}{suffix}", "titles": titles, "prompts": list(dict.fromkeys(prompts))[:10], "sections": list(dict.fromkeys(sections))[:12], "preview": previews if previews else "", } ) return written

def write_static_packs(pack_items: dict[str, list[dict]]) -> dict[str, list[str]]: pack_urls: dict[str, list[str]] = {} for pack_name, items in sorted(pack_items.items): chunks, current_blocks, current_size = [], [], 0 for item in items: block = format_file_block(item["path"], item["body"], item.get("part_label", "")) block_size = len(block.encode("utf-8")) if current_blocks and (current_size + block_size > MAX_PART_BYTES): chunks.append(current_blocks) current_blocks, current_size = [], 0 current_blocks.append(block) current_size += block_size if current_blocks: chunks.append(current_blocks)

        urls = [] total = len(chunks) for idx, blocks in enumerate(chunks, start=1): filename = f"{pack_name}-p{idx}.md" content = f"# Subject Pack: {pack_name} (Part {idx}/{total})\n" + "".join(blocks) (PACKS_DIR / filename).write_text(content, encoding="utf-8") urls.append(f"{RAW_BASE}/_ai_bundles/packs/{filename}") pack_urls[pack_name] = urls return pack_urls

def main: scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb")) if d.exists] if not scan_dirs: raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True) shutil.rmtree(COLD_DIR, ignore_errors=True) shutil.rmtree(PACKS_DIR, ignore_errors=True) COLD_DIR.mkdir(parents=True, exist_ok=True) PACKS_DIR.mkdir(parents=True, exist_ok=True)

    git_recent = get_git_recent_files(RECENT_DAYS) hot_core_blocks = [] hot_core_items = [] recent_candidates = [] cold_groups: dict[str, list[dict]] = {} auto_packs: dict[str, list[dict]] = {}

    for root_dir in scan_dirs: for path in sorted(root_dir.rglob("*")): if not path.is_file or path.suffix.lower not in ALLOWED_EXTS: continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore") meta, body = parse_frontmatter(raw_text) body = clean_chat_wrapper(body) known_chapters = extract_toc_chapters(body) top_info = extract_doc_info(path, body, known_chapters=known_chapters) parts = path.parts

            is_hot = ( root_dir.name == "core" or (root_dir.name == "kb" and len(parts) > 2 and parts == "core") or meta.get("tier") == "hot" )

            if is_hot: hot_core_blocks.append(format_file_block(path, body)) hot_core_items.append({"path": path, "body": body, "part_label": ""}) continue

            body_bytes = len(body.encode("utf-8")) if top_info["updated_date"] is not None: is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS sort_d = top_info["updated_date"] else: is_recent = path in git_recent sort_d = TODAY if is_recent else date.min

            if is_recent and body_bytes <= MAX_RECENT_FILE_BYTES: blk = format_file_block(path, body) recent_candidates.append((sort_d, blk, len(blk.encode("utf-8"))))

            if root_dir.name == "chats": if len(parts) > 2: group_key = sanitize_slug(parts) elif top_info["updated_date"] is not None: group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}" else: group_key = "chats-general" else: raw_sub = parts if len(parts) > 2 else "general" group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES: ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters) total_parts = len(ch_chunks) for idx, ch in enumerate(ch_chunks, start=1): part_label = f"[Part {idx}/{total_parts} — {ch['title']}]" part_info = extract_doc_info( path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters ) item = { "path": path, "body": ch["text"], "part_label": part_label, "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": part_info["prompts"], "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"], "preview": part_info["preview"], } cold_groups.setdefault(group_key, []).append(item) if ch["num"] > 0: ch_pack = make_chapter_slug(ch["num"], ch["raw_name"]) auto_packs.setdefault(ch_pack, []).append(item) else: if root_dir.name == "chats" and len(parts) > 2: pack_name = sanitize_slug(parts) elif root_dir.name == "kb" and len(parts) > 2: pack_name = sanitize_slug(parts) else: pack_name = "study-chats"

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500) total_parts = len(body_parts) for idx, part_body in enumerate(body_parts, start=1): part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else "" part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"]) item = { "path": path, "body": part_body, "part_label": part_label, "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": part_info["prompts"], "sections": part_info["sections"], "preview": part_info["preview"], } cold_groups.setdefault(group_key, []).append(item) auto_packs.setdefault(pack_name, []).append(item)

    core_text = ( "# Tier 1: Core Knowledge\n" + "".join(hot_core_blocks) if hot_core_blocks else "# Tier 1: Core Knowledge\nNo core files configured yet." ) (OUT_DIR / "hot-core.md").write_text(core_text, encoding="utf-8")

    recent_candidates.sort(key=lambda x: x, reverse=True) selected_recent, recent_bytes = [], 0 for _, blk, b_size in recent_candidates: if selected_recent and (recent_bytes + b_size > MAX_RECENT_TOTAL_BYTES): break selected_recent.append(blk) recent_bytes += b_size

    recent_text = ( f"# Tier 1: Recent Compact Chats (Last {RECENT_DAYS} Days)\n" + "".join(selected_recent) if selected_recent else f"# Tier 1: Recent Changes\nNo compact chats updated in the last {RECENT_DAYS} days." ) (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    # Apply optional user-defined packs.json (wildcard rules over auto-packs & core)
    all_pack_sources = dict(auto_packs) if hot_core_items: all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {} if PACKS_CONFIG.exists: cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8")) for custom_name, patterns in cfg.items: matched_items = [] for src_name, src_items in sorted(all_pack_sources.items): if any(fnmatch(src_name, pat) for pat in patterns): matched_items.extend(src_items) if matched_items: custom_packs[f"custom-{sanitize_slug(custom_name)}"] = matched_items

    combined_packs = {**auto_packs,** custom_packs} pack_urls = write_static_packs(combined_packs)

    pack_lines = [ "# 1-Turn Dynamic Packs (Auto-generated from folders, chapters, and optional packs.json)", "# Mix and match any URLs below in Turn 1, or define your own combos in packs.json.", "", ] for pname, urls in pack_urls.items: pack_lines.append(f"## PACK: {pname} ({len(urls)} URLs)") for u in urls: pack_lines.append(u) pack_lines.append("Read every URL above via URL context and answer my question with exact FILE citations.") pack_lines.append("") (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")

    index_entries = [] for group_name, items in sorted(cold_groups.items): index_entries.extend(write_cold_chunks(group_name, items))

    lines = [ "# Knowledge Base Index (Tier 2 Cold Bundles)", "# Use static pack URLs from packs-list.txt for 1-turn, or llms.txt for 2-turn discovery.", "", ] for entry in index_entries: lines.append(f"- URL: {entry['url']}") lines.append(f" Topic Group: {entry['group']}") lines.append(f" Files/Parts: {' | '.join(entry['titles'])}") if entry["prompts"]: lines.append(f" User Questions: {' | '.join(entry['prompts'])}") if entry["sections"]: lines.append(f" Topics/Chapters: {' | '.join(entry['sections'])}") if entry["preview"]: lines.append(f" Preview: {entry['preview']}") lines.append("")

    (OUT_DIR / "llms.txt").write_text("\n".join(lines), encoding="utf-8") print(f"Built {len(pack_urls)} pack(s) and {len(index_entries)} cold bundle(s).")

if __name__ == "__main__": main ```

*(Also add `"packs.json"` under `paths:` in `.github/workflows/build-kb.yml` if you later create a `packs.json` so editing `packs.json` auto-triggers a rebuild!)*

---

### Step 2: How You Control Packs Yourself (`packs.json` — Optional)
Without `packs.json`, `_ai_bundles/packs-list.txt` automatically gives you separate static URLs for every folder and every chapter (`ch01-...`, `ch04-...`, `ch13-...`, `study-chats`).

Whenever *you* want to merge any topics into your own custom 1-turn pack, just create **`packs.json`** at the root of `ai-kb`:
```json { "my-schemes-and-budget": ["ch03-*", "ch04-*"], "daily-revision": ["core", "study-chats", "ch13-*"] } ```
It builds `custom-my-schemes-and-budget-p1..pN.md` and `custom-daily-revision-p1..pN.md` automatically, completely under your control.

---

### Step 3: Universal System Instructions (Handles Both 1-Turn & 2-Turn)
Use this single System Instruction in Google AI Studio:

```markdown You are a strict, retrieval-grounded assistant for my knowledge base.

### Rules
1. Read EVERY URL provided in the user prompt via URL context before answering.
2. If the provided URLs are Subject/Chapter/Chat packs (not `llms.txt` alone), answer the user's question immediately in the same turn using ONLY facts found in those files, citing exact `FILE:` paths.
3. If `llms.txt` is provided and the answer is not in the other loaded files, DO NOT guess—output a single `text` code block with the 1 to 8 most relevant Cold Bundle URLs from `llms.txt` plus:
   `Read every URL above via URL context and answer my previous question with exact FILE citations.`
4. Never fabricate or extrapolate beyond retrieved content.
```

Now **you** decide on every query: paste 1 chapter pack, mix 3 chapters together, define custom combos in `packs.json`, or drop `llms.txt` when you want Gemini to discover across the whole repo!

## User

How to create custom packs.json?

## Model

Here is the step-by-step guide to creating and using **`packs.json`** in your `inikashx-hub/ai-kb` repository.

### Step 1: Check Your Exact Auto-Pack Names First
1. Open **`_ai_bundles/packs-list.txt`** → tap **Raw** in your repo.
2. Look at the `## PACK: ...` names (for example: `ch01-rbi-monetary-policy`, `ch03-indian-economy-union-budget`, `ch04-government-schemes-initiatives`, `ch13-important-days-themes`, `study-chats`, etc.).

You can match those exact names **or** use `*` wildcards (like `"ch04-*"`).

### Step 2: Create `packs.json` at the Repo Root
1. Go to the **main root page** of `ai-kb` (same level as `README.md` and `build-kb.py`).
2. Tap **Add file** → **Create new file**.
3. Name the file **`packs.json`**.
4. Paste your custom groups using valid JSON (here is a starter example you can customize):

```json
{
  "economy-and-schemes": [
    "ch01-*",
    "ch03-*",
    "ch04-*"
  ],
  "static-quick": [
    "ch11-*",
    "ch12-*",
    "ch13-*"
  ],
  "math-and-core": [
    "core",
    "study-chats"
  ]
}
```

#### Rules to Remember Inside `packs.json`:
* **Strict JSON syntax:** Use double quotes `"..."`, put commas between items, and **no trailing comma** after the last item or last bracket (and no `#` or `//` comments).
* **Wildcards supported:**
  * `"ch04-*"` → matches Chapter 4 automatically
  * `"study-chats"` → matches standalone chats
  * `"core"` → matches files inside `core/` (if you add any)
* **Stay under 20 URLs per pack:** Keep each custom pack focused (around 2–5 chapters/folders, so it stays around ~3–12 URLs of 35 KB each—well within AI Studio’s 20-URL limit).

5. Tap **Commit changes...**.

### Step 3: Make `packs.json` Auto-Rebuild on Edit
Right now, `.github/workflows/build-kb.yml` only triggers when `chats/**`, `core/**`, or `build-kb.py` changes. Add `"packs.json"` so editing `packs.json` triggers a rebuild automatically:

1. Open **`.github/workflows/build-kb.yml`** → tap the **pencil icon (✏️)**.
2. Add `- "packs.json"` under `paths:`:
```yaml
    paths:
      - "chats/**"
      - "core/**"
      - "build-kb.py"
      - "packs.json"
```
3. Tap **Commit changes...**.

### Step 4: Grab Your Custom Pack URLs
1. Wait ~15 seconds for the GitHub Action to turn green ✅ (under **More ▾ → Actions**).
2. Open **`_ai_bundles/packs-list.txt`** → **Raw**.
3. Scroll down to see your new **`## PACK: custom-economy-and-schemes`**, **`custom-static-quick`**, and **`custom-math-and-core`** URL blocks—copy whichever ones you use most and pin them in Gboard Clipboard for instant 1-turn chats!

## User

My knowledge base is going to include many files in the future. How can I work about it?

## Model

GitHub itself won’t be your bottleneck—even **3,000 Markdown chats** only take ~40–50 MB of text.

The **only two real scaling ceilings** are inside Google AI Studio Playground:
1. **The 20-URL per-request cap** (a single 1-turn pack becomes unusable once it grows past ~10–15 URLs).
2. **The ~35–40 KB browse snippet limit** (if `llms.txt` itself grows past ~35 KB, Playground will truncate the bottom of your index!).

Here is the exact playbook to scale this architecture cleanly to **hundreds or thousands of files**:

### 1. Keep Every Folder / Pack Under ~250 KB (~7 URLs Max)
Right now, standalone files without a subfolder go into `study-chats`. Once you have 50–100 chats, `study-chats` would blow past 20 URLs and break 1-turn mode.
* **The Fix:** Never dump everything flat into `chats/`. Always group into focused subfolders—and split big folders by sub-topic or year if one gets too large:
  ```text
  chats/
  ├── quant/
  ├── reasoning/
  ├── english/
  ├── ga-compendium/
  ├── coding/
  └── archive-2025/
  ```
* Because `build-kb.py` automatically turns every subfolder into its own pack, each pack stays compact (**2–7 URLs**), fast, and 100% 1-turn compatible.

### 2. Protect `llms.txt` from Crossing 35 KB (Use a "2-Level Index" Later)
Right now your `llms.txt` (with 23 Cold parts) is around **~12 KB**—plenty of headroom.
* Up to about **60–80 Cold Bundles (~2.5 MB of text)**, one single `llms.txt` works cleanly as long as you keep entries concise (skip long `Preview:` lines once you have many bundles).
* **Once `llms.txt` nears ~30 KB (100+ bundles):** Switch `build-kb.py` to a **2-Level Index**:
  * **`llms.txt`** (<10 KB) becomes a tiny **Master Directory** listing only folder/topic indexes (`llms-quant.txt`, `llms-ga.txt`, `llms-coding.txt`).
  * Each **`llms-<topic>.txt`** (<35 KB) lists the Cold Bundles for that topic.
  * When you know the subject (e.g., Quant), paste **`llms-quant.txt`** + your question for **2-turn** lookup across hundreds of Quant files.

### 3. Automate Sorting in Your 15-Minute Sync Pipeline
You shouldn't sort hundreds of chats into folders manually on your phone.
* In your **private repo’s 15-minute sync script**, add simple **title/keyword rules** (or read a tag like `#quant` / `#coding` / `#ga` in your prompt) to automatically save synced `.md` files into the right subfolder (`chats/quant/`, `chats/ga/`, etc.) inside `ai-kb`.
* Anything without a matched keyword can fall back to `chats/misc-YYYY-MM/` so no single folder ever balloons uncontrollably.

### 4. Keep Tier 1 (`core/` and `hot-recent.md`) Strictly Lean
* **`core/` (`hot-core.md`):** Treat this like RAM—keep **only** master cheat sheets, formula lists, and key rules here (**stay under ~30–35 KB total** so it never gets truncated).
* **`hot-recent.md`:** Our script already caps this at 40 KB (last 14 days, compact files only). Older chats automatically roll out into `cold/` and their topic packs, so Tier 1 stays fast forever.

### 5. Use the 80/20 Daily Workflow + NotebookLM for Static Archives
As your library grows large:
* **Daily Active Topics (1-Turn):** Keep only your **3–5 most-used Subject Packs** (or custom `packs.json` bundles) pinned in Gboard Clipboard.
* **Long-Tail / Older Files (2-Turn):** Use `llms.txt` (or `llms-<topic>.txt`) so you don't have to manage 30 clipboard pins.
* **Massive Static Books / Archives (Bonus Trick):** If you ever accumulate **dozens of huge static PDFs/compendiums** (10+ MB), **NotebookLM (Gemini Notebook)** lets you upload **50 sources per notebook** (up to 500,000 words each) on the free tier—so you can bundle 30–50 static `.md` files per consolidated `.md` and keep giant static archives there, while keeping your **live, 15-minute-updated AI Studio chats** in this GitHub hybrid.

Whenever you're ready to **wire up your private repo's 15-minute Apps Script pipeline** with automatic keyword-to-folder routing (or add the 2-level `llms-<topic>.txt` index), just let me know!
