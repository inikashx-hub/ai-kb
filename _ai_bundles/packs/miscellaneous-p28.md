# Subject Pack: miscellaneous (Part 28/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 5/12]

```python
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
```

---

### File 2: `.github/workflows/build-kb.yml`

```yaml
name: Build AI Knowledge Base Bundles

on:
  push:
    branches:
      - main
    paths:
      - "core/**"
      - "chats/**"
      - "packs.json"
      - ".github/scripts/build-kb.py"
      - ".github/workflows/build-kb.yml"
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: build-kb-${{ github.ref }}
  cancel-in-progress: true

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository (full history for accurate file dates)
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.12"

      - name: Build _ai_bundles
        run: python .github/scripts/build-kb.py

      - name: Commit updated bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add _ai_bundles
          if [ -n "$(git status --porcelain)" ]; then
            git commit -m "chore: rebuild _ai_bundles (2-level index + digest) [skip ci]"
            git pull --rebase origin main || true
            git push
          else
            echo "No bundle changes to commit."
          fi
```

---

### Verify After Pushing Both Files to `inikashx-hub/ai-kb`
1. Go to **Actions → Build AI Knowledge Base Bundles → Run workflow** (or wait for the automatic `on: push` run).
2. Confirm `_ai_bundles/llms.txt`, `_ai_bundles/topics/llms-*.txt`, `_ai_bundles/hot-recent.md`, and `_ai_bundles/packs/` generate cleanly and every file stays `<= 34–35 KB`.

Want to tackle **#3** next (`AI-Studio-pdf-worker`: pre-built **`ghcr.io` container** + **batched `jobs/*.json` push/delete** + **scheduled Git history pruning**)?

---

## User

Should I delete the exiting .py file to add the new .py file?

---

## Model

**No — just edit the existing file in place** (unless you specifically want to move it to a different folder):

1. Open your existing `build-kb.py` file on GitHub → tap the **Edit (pencil) icon** → **Select All → Delete → Paste** the new code → **Commit changes**.
   * *Why:* Editing in place keeps a clean Git history and avoids accidentally leaving two copies behind.
2. **Check the file path matches `build-kb.yml`:**
   * If your existing file is already at **`.github/scripts/build-kb.py`**, you don't need to change anything in `build-kb.yml`.
   * If your existing file is at a different path (for example **`scripts/build-kb.py`**), either:
     * **Keep it there** and change those two lines in `.github/workflows/build-kb.yml` (`paths:` and `run: python ...`) to match your existing path, **or**
     * **Move it** by creating `.github/scripts/build-kb.py` and **then deleting** the old `.py` file so there's only one copy.

---

## User

I have provided the old .py code. How does our new replacement affect the establishment pipeline?

---

## Model

**Good catch pasting your real `.py` file first — DO NOT replace it with the earlier generic script!**

Your actual `.py` file has several major features built on top of the earlier design that my previous generic draft didn't include. Overwriting blindly would have **dropped**:
1. **Your 1-Tap GitHub Pages Web UI:** `index.html`, `_ai_bundles/packs.html`, and `.nojekyll` (subject tabs, search, `+` mix bar, `Batch P1–P20`, `Copy Index`).
2. **`kb/` Compendium & Chapter Splitter:** `extract_toc_chapters()`, `split_compendium_by_chapters()`, and auto-generated chapter packs (`ch01-...`).
3. **`CORE_SUBJECTS` + `SUBJECT_ALIASES` + Subfolder Topic Packs:** (`maths`, `reasoning`, `english`, `general-awareness`, `miscellaneous`, plus `list-<subject>.txt`).
4. **Auto `>20`-part Topic Indexes:** `_ai_bundles/packs/<pack>-index.md`.
5. **Non-Markdown extensions (`ALLOWED_EXTS`):** `.txt`, `.json`, `.yaml`, `.csv`, `.py`, `.ts`, `.js`.

---

### What Actually Needs Upgrading in Your Real `.py` + `build-kb.yml`
I merged **only** the missing Upgrade #2 improvements directly into your existing script—leaving **100% of your URLs, packs, compendium chapter splitter, and GitHub Pages UI intact**:

1. **2-Level `llms.txt` Index (`_ai_bundles/llms.txt` → `_ai_bundles/topics/llms-<group>.txt`):**
   * Previously, `_ai_bundles/llms.txt` wrote every Cold Bundle into one flat file (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]) [4.1], which truncates past ~35–40 KB.
   * Now, `_ai_bundles/llms.txt` stays a tiny Master Directory (`<= 30 KB`) linking `_ai_bundles/topics/llms-<group>.txt` (auto-sharded if >30 KB), and every file inside a multi-chat Cold bundle keeps its own prompts/sections instead of getting dropped after 10 total prompts.
2. **Fixes Empty `hot-recent.md` for Large Chats (`> 25 KB`):**
   * Previously, `if is_recent and body_bytes <= MAX_RECENT_FILE_BYTES:` skipped every ~10k-token chat (`~45 KB`) and compendium (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 8/14]) [4.1].
   * Now, `hot-recent.md` (`<= 34 KB` total) includes a **Recent Activity Digest** for *all* files updated in the last 14 days (with direct Pack/Index/Cold URLs + prompts), followed by full inline content for compact files `<= 25 KB`.
3. **Hard `<= 35 KB` Splitting & `hot-core.md` Overflow Guard:**
   * Fixes `split_plain_large_body()` and `split_compendium_by_chapters()` so huge single-paragraph code blocks split safely by line/UTF-8 bytes and preserve balanced ` ``` ` code fences.
   * Auto-splits `hot-core.md` into `hot-core-p2.md`, etc., only if `core/` ever crosses `34 KB` (and wires `Copy Core` in `index.html` to copy all core parts).
4. **Critical `build-kb.yml` Fixes:**
   * Adds `concurrency:`, `fetch-depth: 0` (fixes `get_git_recent_files` dates!), `- "kb/**"` & `- "packs.json"` path triggers, and **`git add _ai_bundles index.html .nojekyll`** so your root `index.html` commits cleanly.

---

### Merged Replacement: `build-kb.py` (Keep at Your Existing Script Path)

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
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
PACKS_CONFIG = Path("packs.json")

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe cap for llms.txt & llms-<group>.txt shards
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000  # Keep hot-recent.md safely under ~35 KB truncation
MAX_RECENT_DIGEST_BYTES = 16_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

CORE_SUBJECTS = [
    ("maths", "Maths"),
    ("reasoning", "Reasoning"),
    ("english", "English"),
    ("general-awareness", "General Awareness"),
    ("miscellaneous", "Miscellaneous"),
]
SUBJECT_RANK = {slug: f"{idx:02d}" for idx, (slug, _) in enumerate(CORE_SUBJECTS)}
SUBJECT_ALIASES = {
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

def get_git_recent_dates(days: int) -> dict[Path, date]:
    """Returns {Path: last_commit_date} for files committed in the last `days` days."""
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
    return " ".join(w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize() for w in s.split()) or "General"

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
    """
    Splits any body <= max_bytes UTF-8 cleanly by paragraph -> line -> UTF-8 byte boundary,
    balancing ``` code fences if forced to split mid-codeblock. """ if utf8_len(body) <= max_bytes and not context_prefix: return [body]

    budget = max(4_000, max_bytes - utf8_len(context_prefix) - 64) chunks: list[str] = [] buf: list[str] = [] buf_bytes = 0 open_fence: str | None = None

    def flush(add_context: bool): nonlocal buf, buf_bytes if not buf: return text_out = "".join(buf).strip if open_fence is not None: text_out += "\n```"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"```{open_fence}\n" if prefix: buf.append(prefix) buf_bytes = utf8_len(prefix)

    for ln in body.splitlines(keepends=True): stripped = ln.strip ln_bytes = utf8_len(ln)

        if ln_bytes > budget: if buf: flush(add_context=True) for piece in split_utf8_safe(ln, budget): ctx = (context_prefix + "\n\n") if (chunks and context_prefix) else "" if open_fence is not None: ctx += f"```{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += "\n```" chunks.append(chunk_text) continue

        if buf_bytes + ln_bytes > budget and buf: flush(add_context=True)

        buf.append(ln) buf_bytes += ln_bytes

        if stripped.startswith("```"):
            if open_fence is None:
                open_fence = stripped[3:].strip()
            else:
                open_fence = None

    if buf:
        text_out = "".join(buf).strip()
        if text_out:
            chunks.append(text_out)

    return chunks or [body]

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

    chunks: list[dict] = [] for sec in sections: text = sec["text"] if not text: continue if utf8_len(text) <= max_bytes: chunks.append(sec) continue

        ctx = f"## [Chapter Context: {sec['title']}]" if sec["num"] > 0 else "" sub_pieces = split_plain_large_body(text, max_bytes, context_prefix=ctx) for piece in sub_pieces: chunks.append({"num": sec["num"], "title": sec["title"], "raw_name": sec["raw_name"], "text": piece})

    return chunks

def make_preview(text: str) -> str: clean_lines = [ strip_md_noise(ln) for ln in text.splitlines if ln.strip and not ln.strip.startswith("## [Chapter Context:") ] joined = " ".join(ln for ln in clean_lines if ln) if len(joined) <= 200: return joined return f"{joined[:100]} ... {joined[-100:]}"

def extract_doc_info( path: Path, text: str, fallback_title: str = "", known_chapters: list[tuple[int, str]] | None = None ) -> dict: h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE) title = h1_match.group(1).strip if h1_match else (fallback_title or path.stem)

    updated_date = None upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text) if upd_match: try: updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date except ValueError: updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE)) prompts, sections = [], []

    if is_chat: raw_prompts = re.findall( r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)", text, re.DOTALL | re.MULTILINE, ) for p in raw_prompts[:4]: compact = " ".join(p.split) if compact: prompts.append(compact[:110] + ("..." if len(compact) > 110 else ""))

        h3s = re.findall(r"^###\s+(.+)$", text, re.MULTILINE) skip = {"conclusion", "summary", "summary checklist before applying:"} sections = [h.strip[:90] for h in h3s if h.strip.lower not in skip][:8] else: seen = set for line in text.splitlines: for ch in find_chapter_markers(line, known_chapters): if ch not in seen: seen.add(ch) sections.append(ch) if len(sections) >= 12: break if len(sections) >= 12: break

    return { "title": title, "updated_date": updated_date, "prompts": prompts, "sections": sections, "preview": make_preview(text) if not is_chat else "", "is_chat": is_chat, }

def format_file_block(rel_path: Path, body: str, part_label: str = "") -> str: label = f" {part_label}" if part_label else "" return f"\n\n---\n## FILE: `{rel_path.as_posix()}`{label}\n\n{body}\n"

def write_hot_core_bundles(hot_core_items: list[dict]) -> list[str]: if not hot_core_items: (OUT_DIR / "hot-core.md").write_text( "# Tier 1: Core Knowledge\nNo core files configured yet.\n", encoding="utf-8", ) return [f"{RAW_BASE}/_ai_bundles/hot-core.md"]

    chunks, current_blocks, current_size = [], [], 0 for item in hot_core_items: block = format_file_block(item["path"], item["body"], item.get("part_label", "")) b_size = utf8_len(block) if current_blocks and (current_size + b_size > MAX_PART_BYTES - 500): chunks.append(current_blocks) current_blocks, current_size = [], 0 current_blocks.append(block) current_size += b_size if current_blocks: chunks.append(current_blocks)

    urls: list[str] = [] total = len(chunks) for idx, blocks in enumerate(chunks, start=1): fname = "hot-core.md" if idx == 1 else f"hot-core-p{idx}.md" header = f"# Tier 1: Core Knowledge (Part {idx}/{total})\n" if total > 1 else "# Tier 1: Core Knowledge\n" (OUT_DIR / fname).write_text(header + "".join(blocks), encoding="utf-8") urls.append(f"{RAW_BASE}/_ai_bundles/{fname}") return urls

def write_cold_chunks(group_name: str, items: list[dict]) -> tuple[list[dict], dict[str, list[str]]]: chunks, current_blocks, current_meta, current_size = [], [], [], 0 for item in items: block = format_file_block(item["path"], item["body"], item.get("part_label", "")) block_size = utf8_len(block) if current_blocks and (current_size + block_size > MAX_PART_BYTES - 500): chunks.append((current_blocks, current_meta)) current_blocks, current_meta, current_size = [], [], 0 current_blocks.append(block) current_meta.append(item) current_size += block_size if current_blocks: chunks.append((current_blocks, current_meta))

    written = [] doc_cold_map: dict[str, list[str]] = {} for idx, (blocks, metas) in enumerate(chunks, start=1): suffix = f"-part{idx}" if len(chunks) > 1 else "" content = f"# Cold Knowledge Bundle: {group_name}{suffix}\n" + "".join(blocks) short_hash = hashlib.md5(content.encode("utf-8")).hexdigest[:8] filename = f"cold-{group_name}{suffix}.{short_hash}.md" (COLD_DIR / filename).write_text(content, encoding="utf-8") url = f"{RAW_BASE}/_ai_bundles/cold/{filename}"

        titles, prompts, sections, previews = [], [], [], [] per_doc_details = [] seen_rel = set for m in metas: rel_str = m["path"].as_posix doc_cold_map.setdefault(rel_str, []) if url not in doc_cold_map[rel_str]: doc_cold_map[rel_str].append(url)

            d = m["updated_date"].isoformat if m.get("updated_date") else "" lbl = f"{m.get('title', m['path'].stem)} {m.get('part_label', '')}".strip full_t = f"{lbl} ({d})" if d else lbl if full_t not in titles: titles.append(full_t) prompts.extend(m.get("prompts", [])) sections.extend(m.get("sections", [])) if m.get("preview"): previews.append(m["preview"])

            if rel_str not in seen_rel: seen_rel.add(rel_str) per_doc_details.append({ "title": full_t, "prompts": m.get("prompts", [])[:2], "sections": m.get("sections", [])[:4], })

        written.append( { "url": url, "group": group_name, "bundle_name": f"{group_name}{suffix}", "kb_size": utf8_len(content) / 1024.0, "titles": titles, "prompts": list(dict.fromkeys(prompts))[:10], "sections": list(dict.fromkeys(sections))[:12], "preview": previews if previews else "", "per_doc_details": per_doc_details, } ) return written, doc_cold_map

def write_2level_llms_index( cold_groups: dict[str, list[dict]], hot_core_urls: list[str], pack_urls: dict[str, list[str]], pack_index_urls: dict[str, list[str]], ) -> dict[str, list[str]]: """ Writes _ai_bundles/cold/*.md, _ai_bundles/topics/llms-<group>.txt (sharded <= 30 KB), and Master _ai_bundles/llms.txt (<= 30 KB). Returns {rel_path: [cold_urls]}. """ TOPICS_DIR.mkdir(parents=True, exist_ok=True) doc_to_cold_urls: dict[str, list[str]] = {} master_group_blocks: list[str] = []

    for group_name, items in sorted(cold_groups.items): entries, g_map = write_cold_chunks(group_name, items) for rel_k, urls_v in g_map.items: doc_to_cold_urls.setdefault(rel_k, []) for u in urls_v: if u not in doc_to_cold_urls[rel_k]: doc_to_cold_urls[rel_k].append(u)

        entry_blocks = [] for ent in entries: el = [f"- URL: {ent['url']} ({ent['kb_size']:.1f} KB)", f" Topic Group: {ent['bundle_name']}"] for doc_det in ent["per_doc_details"]: el.append(f" - File: {doc_det['title']}") if doc_det["prompts"]: el.append(f" Questions: {' | '.join(doc_det['prompts'])}") if doc_det["sections"]: el.append(f" Sections: {' | '.join(doc_det['sections'])}") if ent["preview"]: el.append(f" Preview: {ent['preview']}") el.append("") entry_blocks.append("\n".join(el))

        # Shard topic index <= MAX_INDEX_BYTES
        shards: list[list[str]] = [] cur, cur_size = [], 0 header_base = [ f"# Topic Cold Index: {group_name} ({len(entries)} cold bundle(s))", "# Output ONLY the 1 to 8 most relevant Cold Bundle URLs below for the user's question.", "", ] header_bytes = utf8_len("\n".join(header_base)) + 16 for blk in entry_blocks: b_size = utf8_len(blk) + 2 if cur and (header_bytes + cur_size + b_size > MAX_INDEX_BYTES): shards.append(cur) cur, cur_size = [], 0 cur.append(blk) cur_size += b_size if cur: shards.append(cur)

        topic_urls: list[str] = [] for s_idx, blks in enumerate(shards, start=1): suffix = f"-p{s_idx}" if len(shards) > 1 else "" fname = f"llms-{group_name}{suffix}.txt" (TOPICS_DIR / fname).write_text("\n".join(header_base + blks), encoding="utf-8") topic_urls.append(f"{RAW_BASE}/_ai_bundles/topics/{fname}")

        sample_titles = [] for ent in entries: for t in ent["titles"]: base_t = re.sub(r"\s*\[Part \d+/\d+.*?\]", "", t) if base_t not in sample_titles: sample_titles.append(base_t) if len(sample_titles) >= 5: break if len(sample_titles) >= 5: break

        g_lines = [ f"## Group: `{group_name}` ({len(entries)} cold bundle(s))", f"- Topic Index: " + " | ".join(topic_urls), ] if sample_titles: g_lines.append(f"- Includes: {', '.join(sample_titles)}") g_lines.append("") master_group_blocks.append("\n".join(g_lines))
```
