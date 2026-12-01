# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 16/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 16/31]

```python
            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE))
            known_chapters = [] if is_chat_doc else extract_toc_chapters(body)
            top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = (
                root_dir.name == "core"
                or (root_dir.name == "kb" and len(parts) > 2 and parts[1] == "core")
                or meta.get("tier") == "hot"
            )

            body_bytes = utf8_len(body)
            if top_info["updated_date"] is not None:
                is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS
                sort_d = top_info["updated_date"]
            elif path in git_recent_dates:
                is_recent = True
                sort_d = git_recent_dates[path]
            else:
                is_recent = False
                sort_d = date.min

            if is_recent:
                recent_docs.append({
                    "path": path,
                    "title": top_info["title"],
                    "body": body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": top_info["prompts"],
                    "sections": top_info["sections"],
                })

            if is_hot:
                for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1):
                    hot_core_items.append(
                        {
                            "path": path,
                            "body": part_body,
                            "part_label": f"[Part {idx}]" if idx > 1 else "",
                            "title": top_info["title"],
                            "updated_date": top_info["updated_date"],
                            "prompts": top_info["prompts"],
                            "sections": top_info["sections"],
                            "preview": top_info["preview"],
                        }
                    )
                continue

            if root_dir.name == "chats":
                if len(parts) > 2:
                    group_key = sanitize_slug(parts[1])
                elif top_info["updated_date"] is not None:
                    group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"
                else:
                    group_key = "chats-general"
            else:
                raw_sub = parts[1] if len(parts) > 2 else "general"
                group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "general-awareness")
                    book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-"
                else:
                    subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness")
                    book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug)
                ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_label = f"[Part {idx}/{total_parts} — {ch['title']}]"
                    part_info = extract_doc_info(
                        path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters
                    )
                    item = {
                        "path": path,
                        "body": ch["text"],
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500)
                total_parts = len(body_parts)
                for idx, part_body in enumerate(body_parts, start=1):
                    part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else ""
                    part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"])
                    item = {
                        "path": path,
                        "body": part_body,
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if sub_pack:
                        add_pack_item(
                            sub_pack, subj_slug, subj_label,
                            sub_title, sub_sort,
                            item, top_info["title"],
                        )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs)
    if hot_core_items:
        all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {}
    if PACKS_CONFIG.exists():
        cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8"))
        for custom_name, patterns in cfg.items():
            matched_items = []
            for src_name, src_items in sorted(all_pack_sources.items()):
                if any(fnmatch(src_name, pat) for pat in patterns):
                    matched_items.extend(src_items)
            if matched_items:
                cname = f"custom-{sanitize_slug(custom_name)}"
                custom_packs[cname] = matched_items
                register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}")
                pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs, **custom_packs}
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(combined_packs, pack_meta, graph)

    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    search_items = build_search_index(graph, doc_to_pack_urls, journal)

    ordered_pack_names = sorted(pack_urls.keys(), key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [
        "# 1-Turn Dynamic Packs (Grouped by Subject)",
        "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.",
        "",
    ]
    by_subject_lines: dict[str, list[str]] = {}
    current_subject = None

    for pname in ordered_pack_names:
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        meta_p = pack_meta[pname]
        s_slug = meta_p["subject_slug"]
        s_label = meta_p["subject_label"]

        if s_label != current_subject:
            pack_lines.append("# ========================================")
            pack_lines.append(f"# SUBJECT: {s_label}")
            pack_lines.append("# ========================================")
            pack_lines.append("")
            current_subject = s_label

        if idx_urls:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)",
                *idx_urls,
                "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.",
                "",
            ]
        else:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)",
                *urls,
                "Read every URL above via URL context and answer my question with exact FILE citations.",
                "",
            ]

        pack_lines.extend(block)
        by_subject_lines.setdefault(
            s_slug,
            [f"# 1-Turn Packs — Subject: {s_label}", ""],
        ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")
    for s_slug, s_lines in by_subject_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS}
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        if m["subject_slug"] not in seen_subj:
            seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = []
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "")
        html_packs.append(
            {
                "name": pname,
                "title": m["title"],
                "subject_slug": m["subject_slug"],
                "subject_label": m["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related_urls": pack_related_urls.get(pname, []),
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
        "semantic_clusters": semantic_clusters,
        "search_items": search_items[:500],
        "journey": build_journey_payload(journal),
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"{len(semantic_clusters)} semantic cluster(s), and {len(list(TOPICS_DIR.glob('*.txt')))} topic index(es)."
    )

if __name__ == "__main__":
    main()
```

Say **`4`** (or **`Next`**) when you're ready for File 4: **`.github/workflows/build-kb.yml`**.

---

## User

Why does GitHub copilot prints hello to goodbye?

---

## Model

That string is **only a Git commit message** on commit `82ce41d`—it does **not** mean any Go / `fmt.Println` code is inside your files.

### Why it happened
When you paste or replace an entire large file (like `build-kb.py`) in GitHub's Web/Mobile editor and tap Copilot's **Generate commit message** icon (or accept its suggestion), Copilot often falls back to a generic placeholder example like `"Update fmt.Println output from 'Hello' to 'Goodbye'"` if the diff is too large or truncated for its summary window.

* **Is it harmless?** Yes—your actual Python code in `build-kb.py` is untouched, and run **#41** is running normally.
* **How to avoid it next time:** Type a quick manual title (e.g. `Update build-kb.py`) in the commit summary box instead of tapping the Copilot commit-message generator on large pastes.

---

### One Thing to Check Right Below It (Run `#40` ❌)
Notice **Run `#40`** (`Add semantic.py...`) failed after **`6m 6s`**. Since you hadn't reached **File 4 (`.github/workflows/build-kb.yml`)** yet—or if a step errored during `distill.py` / `semantic.py` / `build-kb.py`:

1. Wait 1–2 minutes for **Run `#41`** (`In progress`) to finish.
2. Tap **Run `#40`** (and `#41` if it also fails) → tap **`build-bundles`** → tap the red step to view the exact error line and paste/screenshot it here so we can fix it immediately.
3. Say **`4`** whenever you're ready for **File 4: `.github/workflows/build-kb.yml`** (and **`5`** for **`core/Mentor Profile.md`**).

---

## Model

That screenshot explains everything clearly—and **you do NOT need to set up billing**:

### What Your Rate Limits Screenshot Shows
* **Rows 1–3 (`29/20`, `29/20`, `23/20` RPD — red):** Your 3 flagship `20 RPD` models (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`) hit their daily 20-request cap from multiple workflow runs + initial chat backfilling today.
* **Row 4 (`1.58K / 30K` TPM · `16 / 1K` RPD):** That is **`gemini-embedding-001`** (`semantic.py`). It already embedded ~16 batches cleanly using barely 5% of its `30K TPM` limit and `1.6%` of its `1,000 RPD` quota.
* **Row 5 (`12.93K / 250K` TPM · `4 / 500` RPD):** That is **`gemini-3.5-flash-lite`** (`500 RPD`!). It still has **496 requests remaining today** and handles overflow automatically whenever the `20 RPD` models cap out.

> **Tip for today's backfill:** Until the `20 RPD` counters reset (midnight Pacific Time / ~1:30 PM IST), you can leave `gemini-3.5-flash-lite` first in `GEMINI_MODELS` below for one run to finish backfilling your older chats using those 496 remaining calls, then move `gemini-4-hydrogen` back to the front for normal daily runs (`~15 calls/day` at 5 chats/call).

---

### File 4 of 5: `.github/workflows/build-kb.yml`

*(Notice `concurrency` prevents overlapping runs from burning duplicate quota, `tracker/` and `core/` are included in `git add`, `packs.json` is preserved as input-only, and `_site/` is staged cleanly for Pages.)*

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "semantic.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Distill new/updated chats into distilled/ (packed 5-chat batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: distill, semantic link & rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
          if [ -f llms.txt ]; then cp llms.txt _site/; fi
          cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: _site

  deploy-pages:
    needs: build-bundles
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

Say **`5`** (or **`Next`**) for **File 5 of 5: `core/Mentor Profile.md`** (or paste the error log from `#40` / `#41` if either failed).

---

## User

I can't click page tabs

---

## Model

Found the exact bug immediately from your screenshot—notice `subInfo`, `quickBar`, `subjectTabs`, and `listRoot` are all empty and none of the buttons work.

### Why it froze
In `build-kb.py`, `HTML_TEMPLATE` was a normal triple-quoted Python string (`"""..."""`) instead of a **raw string (`r"""..."""`)**. That caused Python to convert JavaScript's `"\n"` into literal line breaks inside double-quoted JS strings (like `TOPIC_INDEX_LINE` and `join("\n")`), throwing a JS `SyntaxError` so the entire `<script>` block never ran.

Changing `HTML_TEMPLATE = r"""` (plus adding a defensive `try/catch` around initial renders) fixes it immediately.

---

### Updated `build-kb.py` (Complete Fixed File)

*(Replace `build-kb.py` at repo root with this file and commit—Pages will rebuild automatically.)*

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_SEMANTIC_PACK_BYTES = 32_000
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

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
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default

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
    chunks: list[str] = []
    buf: list[str] = []
    buf_bytes = 0
    open_fence: str | None = None

    def flush(add_context: bool):
        nonlocal buf, buf_bytes
        if not buf:
            return
        text_out = "".join(buf).strip()
        if open_fence is not None:
            text_out += f"\n{FENCE}"
        if text_out:
            chunks.append(text_out)
        buf = []
        buf_bytes = 0
        if add_context:
            prefix = ""
            if context_prefix:
                prefix += context_prefix + "\n\n"
            if open_fence is not None:
                prefix += f"{FENCE}{open_fence}\n"
            if prefix:
                buf.append(prefix)
                buf_bytes = utf8_len(prefix)

    for ln in body.splitlines(keepends=True):
        stripped = ln.strip()
        ln_bytes = utf8_len(ln)

        if ln_bytes > budget:
            if buf:
                flush(add_context=True)
            for piece in split_utf8_safe(ln, budget):
                ctx = (context_prefix + "\n\n") if (chunks and context_prefix) else ""
                if open_fence is not None:
                    ctx += f"{FENCE}{open_fence}\n"
                chunk_text = (ctx + piece).strip()
                if open_fence is not None:
                    chunk_text += f"\n{FENCE}"
                chunks.append(chunk_text)
            continue

        if buf_bytes + ln_bytes > budget and buf:
            flush(add_context=True)

        buf.append(ln)
        buf_bytes += ln_bytes

        if stripped.startswith(FENCE):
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
    h1_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
    title = h1_match.group(1).strip() if h1_match else (fallback_title or path.stem)

    updated_date = None
    upd_match = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if upd_match:
        try:
            updated_date = datetime.strptime(upd_match.group(1), "%Y-%m-%d").date()
        except ValueError:
            updated_date = None

    is_chat = bool(re.search(r"^##\s+(User|Model)\s*$", text, re.MULTILINE))
```
