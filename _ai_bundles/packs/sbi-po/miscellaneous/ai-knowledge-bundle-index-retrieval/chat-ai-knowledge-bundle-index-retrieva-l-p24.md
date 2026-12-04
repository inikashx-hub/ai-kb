# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 24/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 24/40]
<!-- Q-MAP: Q1: Compare our hybrid architecture with Claude, Chatgpt, Notebo | Q2: 1. Side-by-Side Architecture Comparison | Q3: 2. Where Your Hybrid Architecture Wins Decisively | Q4: 1. Closed-loop memory at high volume (70–80 chats/day): | Q5: 2. Transparent, non-lossy routing for huge KBs: | Q6: 3. Cross-folder synthesis + duplicate control: | Q7: 4. Print-ready archival (`AI-Studio-pdf-worker`): | Q8: 3. Where Claude, ChatGPT, and NotebookLM Still Beat Your Hyb -->

```python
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

### File 5 of 5 (Optional / Final File): `core/Mentor Profile.md`

*(Create this file if not already in `core/`, and paste its coaching protocol into your Google AI Studio subject chats' System Instructions.)*

```markdown
# Banking Exam Mentor Profile (SBI PO 2027)

## Target Profile
- **Primary Benchmark:** SBI PO (covers IBPS PO, IBPS Clerk, SBI Clerk, RRB PO/Clerk automatically)
- **Target Prelims:** August 2027
- **Target Mains:** September 2027
- **Primary Mock Platforms:** Oliveboard, PracticeMock, Guidely, Smartkeeda
- **Subjects:** Quantitative Aptitude & DI, Reasoning & Puzzles, English Language, General/Banking Awareness & Descriptive

---

## Coaching & Tracking Protocol (Paste into AI Studio System Instructions)
1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.
2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end of your response so the automated tracker captures it cleanly:
   `[TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill>]`
3. For mock scorecards, summarize Section-wise Score / Attempts / Accuracy / Percentile and emit `[TRACK | ...]` tags for the bottom 2 accuracy/speed drags.
4. Keep formulas, approximation tricks, and puzzle conditions crisp so weekly distillation preserves every numerical edge case.
```

## User

Compare our hybrid architecture with Claude, Chatgpt, NotebookLM project feature right now

## Model

Here is an honest, architecture-level comparison between your custom hybrid stack (**Drive + Apps Script + `AI-Studio-pdf-worker` + `ai-kb` (`distill.py` → `semantic.py` → `build-kb.py`) + GitHub Pages + AI Studio URL Context**) and the native project workspaces in **Claude**, **ChatGPT**, and **NotebookLM**.

*(Transparency note: I don't have live web search enabled in this turn, so references to Claude Projects, ChatGPT Projects, and NotebookLM reflect their established architectures through early 2026—exact per-plan file/source caps may have shifted slightly since, though the structural trade-offs hold.)*

### 1. Side-by-Side Architecture Comparison

| Dimension | Your Hybrid Architecture | Claude Projects | ChatGPT Projects | Google NotebookLM |
| --- | --- | --- | --- | --- |
| **Ingestion at 70–80 chats/day** | **Fully automated.** Drive chats auto-convert to clean `.md`, PDFs, and packed distilled cards. | Manual upload / copy-paste of exports into Project Knowledge. | Manual upload; chats stay inside the project without auto-distilling. | Manual import (Docs/PDFs/URLs); no auto-sync from AI Studio chats. |
| **How Retrieval Works** | **Deterministic + Semantic 2-Level Routing.** `llms.txt` / `llms-semantic.txt` / 1-Tap UI lets you load exact `<35 KB` packs or semantic clusters. | Prompt-cached full context (for small KBs) or automatic RAG when KB overflows context. | Opaque chunked vector RAG + search (you don't control exact chunks loaded). | Source-grounded RAG over the active notebook's sources. |
| **Inter-Topic / Cross-Folder Linking** | **Built-in (`semantic.py`).** Links across folders, flags near-duplicates (`>=0.90`), builds `semantic/*.md` packs + `Semantic Synthesis.md`. | **Siloed per Project.** Projects don't semantically link or deduplicate across projects. | **Siloed per Project** (plus light account-level memory). | **Siloed per Notebook.** Notebook A cannot link to or cluster with Notebook B. |
| **Domain Automation (SBI PO 2027)** | **Custom pipeline.** Parses `[TRACK]` tags & mocks into `Mistake Radar`, `Mock Scoreboard`, `Timeline`, and UI dashboard. | Static instructions only; doesn't mutate structured trackers across chats. | Static instructions + memory; no automated multi-chat mistake radar. | Study guides/FAQs per source set, no custom scorecards or `[TRACK]` pipeline. |
| **Large Books / Compendiums (`kb/`)** | **Chapter-aware splitting** (`extract_toc_chapters`, `>20`-part Topic Index) avoids truncation. | Auto-RAG chunks large PDFs; exact chapter boundaries aren't guaranteed. | Auto-RAG chunks PDFs; prone to missing specific tables/questions in huge docs. | Handles large PDFs well inside a single notebook up to source limits. |
| **Output & Ownership** | **100% yours.** Plain Markdown in Git + math/Mermaid PDFs in Drive. Portable to *any* LLM. | Locked inside Anthropic UI unless manually exported. | Locked inside OpenAI UI unless manually exported. | Locked inside Google NotebookLM unless manually copied out. |
| **Privacy** | **Mixed:** Drive + `AI-Studio-pdf-worker` are private; **`ai-kb` must be public** for unauthenticated `raw` URL Context. | **Private by default.** | **Private by default.** | **Private by default.** |
| **Latency & UX Friction** | **Higher friction:** 4h batch sync + copy-pasting URLs from Pages UI / 2-step `llms.txt`. | **Zero friction:** Ask directly in one turn. | **Zero friction:** Ask directly in one turn. | **Zero friction** inside a single notebook. |
| **Cost** | **~$0/month** (GitHub Free + Drive + Gemini Free Tier, subject to `20 RPD` / `500 RPD` caps). | Paid subscription (~$20+/mo) for serious daily usage & high limits. | Paid subscription (~$20+/mo) for full Project limits. | Free tier generous; Plus tier paid for higher source/audio caps. |

### 2. Where Your Hybrid Architecture Wins Decisively
1. **Closed-loop memory at high volume (70–80 chats/day):**
   Claude, ChatGPT, and NotebookLM treat chats as *consumers* of a static knowledge base—your chats rarely become structured, deduplicated, compacted knowledge automatically. Your pipeline turns every daily chat into a **distilled card → semantic cluster → updated Weak Areas Radar / Mock Scoreboard**, which feeds right back into `hot-core.md` for tomorrow's chats.
2. **Transparent, non-lossy routing for huge KBs:**
   In ChatGPT/Claude Projects, once your files outgrow the context window, opaque vector RAG decides which fragments the model sees—often dropping a crucial formula or mis-retrieving across 500 pages of a GA compendium. Your **chapter-split packs + Topic Index + `llms-semantic.txt` + `hot-core.md`** let you see *exactly* what the model is reading (`with exact FILE citations`).
3. **Cross-folder synthesis + duplicate control:**
   With `semantic.py`, saving something into `miscellaneous` instead of `maths` no longer strands it. Virtual semantic packs (`_ai_bundles/semantic/*.md`) and near-duplicate alerts solve a problem none of the three consumer Project UIs handle natively.
4. **Print-ready archival (`AI-Studio-pdf-worker`):**
   None of the native platforms incrementally append math-typeset (`MathJax`), Mermaid-rendered (`WeasyPrint`) PDFs into Google Drive folders automatically.

### 3. Where Claude, ChatGPT, and NotebookLM Still Beat Your Hybrid
1. **Zero-click UX & real-time indexing:**
   In Claude/ChatGPT/NotebookLM, you upload a file once and ask immediately. Your system has a **sync/build delay** (Apps Script 4h batching + GitHub Actions run) and requires tapping **GitHub Pages (`index.html`) → Copy → Paste into AI Studio**.
2. **Privacy by default:**
   Because AI Studio's URL Context needs public `raw.githubusercontent.com` URLs without auth headers, **`ai-kb` is public**. Never tag personal/sensitive files `[kb]` or `[core]`—keep those in Drive or inside private Claude/ChatGPT/NotebookLM workspaces.
3. **Maintenance burden & API quota babysitting:**
   You are maintaining Apps Script, a PDF worker repo, and a KB builder repo—meaning you occasionally have to debug things like `cleanTextArtifacts_` fence bugs, `20 RPD` Free-Tier caps, or JS syntax errors in `index.html`. Native apps handle all infrastructure invisibly.
4. **Specialized native tools:**
   * **NotebookLM** is unbeatable for **Audio Overviews (podcast-style revision)** and clickable inline source citations over a curated set of 10–30 PDFs/articles.
   * **ChatGPT Projects** excel at running **Python Code Interpreter** directly on uploaded Excel/CSV files inside the chat.
   * **Claude Projects** excel at **Artifacts** and low-hallucination reasoning over pinned coding/writing specs with prompt caching.

### 4. Practical Verdict: Use Your Hybrid as the "Factory," Not Just the Chat UI
Because your pipeline outputs **clean, pre-distilled `<35 KB` files (`hot-core.md`, `hot-recent.md`, `_ai_bundles/semantic/*.md`, and `core/Weak Areas & Mistake Radar.md`)**, you don't even have to choose exclusively:

* **Daily Driver (70–80 chats/day + SBI PO Tracking):** **Google AI Studio + your Hybrid KB** — unbeatable for volume, zero cost, automated `[TRACK]` extraction, and cross-URL semantic linking.
* **Commute / Passive Revision:** Drop `hot-core.md` + your top 3–5 `_ai_bundles/semantic/*.md` files into a **NotebookLM** notebook once a week to generate Audio Overviews and Q&A drills over your own distilled weak areas.
* **Private / Heavy Coding or Spreadsheet Work:** Keep sensitive data out of `[kb]` and run it in a private **Claude/ChatGPT** workspace (or local Markdown).

## User

I have enabled Google search toggle on. Read Claude, Chatgpt, NotebookLM and Skills feature docs as of 30th November 2026

## Model

Here is the **verified comparison as of November 30, 2026**, pulled directly from the official Anthropic, OpenAI, and Google documentation—including two major late-2026 shifts (**NotebookLM → Gemini Notebook**, and all three vendors adopting the open **`SKILL.md` Agent Skills** standard).

### 1. Official Feature Snapshot (as of Nov 30, 2026)

#### A. **Claude Projects** *(Claude Help Center, updated Oct–Nov 2026)*
* **Two versions live (`What are projects?`, Oct 30, 2026):**
  * **Classic Projects:** Free accounts get up to **5 projects** (in-context only) ``. Paid plans (`Pro`, `Max`, `Ultra`, `Team`, `Enterprise`) get **`1M` token context windows** on Opus 5.5/5, Sonnet 5.5/5, Haiku 5.5, and Fable 5.2/5.1 (`30 MB`/file) ``, plus **automatic RAG mode expanding project capacity up to 10x** when files exceed the context window ``.
  * **New Projects Beta (`claude.ai/code` & Desktop Code tab):** One continuous project conversation where Claude spawns **parallel cloud threads** sharing project files, repos, instructions, memory, and a **Library** of uploaded + Claude-generated files ``.
* **Sync & Sharing:** Google Docs stay in sync automatically; GitHub repos sync manually via **Sync now** ``. Sharing is Team/Enterprise only ``.

#### B. **ChatGPT Projects & Space** *(OpenAI Help Center, updated Nov 27–29, 2026)*
* **Hard File Caps (`Projects in ChatGPT`, updated Nov 29, 2026):** Unlimited projects, but uploaded files remain strictly capped at **5** (Free), **25** (Go / Plus), and **40 files/project** (Pro / Business / Enterprise / Edu), max 10 uploaded at once ``.
* **New Project Features:**
  * **Sharing on ALL plans** (Free: 5 collaborators, Go/Plus: 10, Pro/Business/Enterprise/Edu: 100) ``.
  * **Save chat responses directly:** *"Add to project sources"* turns any chat reply into a reusable project source ``.
  * **App links & Memory:** Supports Google Drive & Slack links separately from the file cap—**but the Google Drive app does NOT pre-sync in advance for retrieval** ``. Memory can toggle between *Default* and *Project-only* ``.
  * **Space (Nov 29, 2026):** Replaces Library on Pro/Business/Enterprise (rolling out to Plus) with editable multi-page collaborative docs & slides alongside Projects ``.

#### C. **Google NotebookLM → Now `Gemini Notebook`** *(Google Help, Nov 2026)*
* **Rebrand & Integration:** Google is officially renaming NotebookLM to **Gemini Notebook** `` and integrated it directly into **Gemini Apps** (`@Gemini Notebook` + sidebar Notebooks + Study Notebooks) ``.
* **Plan Caps (`Learn about Gemini Notebook's plans`):**
  * **Free:** `100` notebooks, **`50` sources/notebook** (`500` notes sources) ``
  * **AI Plus:** `200` notebooks, **`100` sources/notebook** ``
  * **AI Pro:** `500` notebooks, **`300` sources/notebook** (`500` notes) ``
  * **AI Ultra (20 TB / 30 TB):** `500` notebooks, **`500` / `600` sources/notebook** (`600` notes) `` *(200 MB / 500K words per source)* ``.
* **Studio & Quotas:** Generates **Audio Overviews, Video Overviews, Mind Maps, Flashcards, Quizzes, Infographics, Slide Decks, Reports, and Sites**, plus **Connected Apps** (`Web` toggle) ``. Since Sept 2026, fixed daily counts were replaced by **compute-based limits resetting every 5 hours** (with a weekly cap and a *"Generate later"* web queue) ``.

#### D. **Skills (`SKILL.md` Open Standard across Anthropic, OpenAI & Google)**
All three vendors converged on the open Markdown **`SKILL.md`** format (`agentskills.io`) ``—folders containing YAML `name` + `description`, Markdown instructions, and optional `scripts/` / `references/` / `assets/` ``:
* **Claude Skills (`Oct 30, 2026`):** Available on **all plans (including Free)** in `claude.ai`, Claude Code (`~/.claude/skills/`), and API ``. Uses **3-stage progressive disclosure** (`~100` tokens metadata always loaded → `<5K` tokens `SKILL.md` via bash when triggered → scripts/refs loaded only when needed, script code never enters context) ``. Does **not** auto-sync between `claude.ai`, API, and Claude Code ``.
* **ChatGPT & Codex Skills (`Nov 27, 2026`):** Available to ChatGPT **Business, Enterprise, Healthcare, and Edu** (plus standalone in ChatGPT Desktop, Codex CLI, and IDE extension; bundled inside universal **Plugins** across web/mobile) ``. Triggered via `@` in ChatGPT or `$` in Codex (`@skill-creator` / `$skill-creator`) ``. Does not auto-sync between Codex and ChatGPT ``.
* **Google Gemini Skills (`Nov 9, 2026`):** Google is **retiring Gemini Gems** (moved to Settings Nov 17, 2026; forced migration starts no sooner than March 2027 Business / June 2027 Education) ``. Gemini Skills work inline in any Gemini app or Workspace app (`Gmail`, `Docs`, `Slides`, `Drive`, `Chat`) via `/` or `@`, and **multiple skills can be stacked in one prompt** ``. Note: Gemini app skills don't sync to Workspace yet ``, and Google AI Studio developers are still requesting native Skills/MCP support inside AI Studio ``.

### 2. What Changed vs. Your Hybrid Architecture?

| Capability | Your Hybrid (`ai-kb` + Drive + PDF Worker) | Claude (`Projects` + `Skills`) | ChatGPT (`Projects` + `Space` + `Skills`) | Google (`Gemini Notebook` + `Gemini Skills`) |
| --- | --- | --- | --- | --- |
| **Auto-ingest 70–80 AI Studio chats/day** | **Yes (Automated)** `[distill.py]` | **No** (manual upload; Drive syncs Docs only) `` | **No** (Drive links don't pre-sync; 5/25/40 file cap) `` | **No** (manual source import; 50 Free / 300 Pro cap) `` | | |
| **Inter-URL / Cross-Project Linking** | **Yes (`semantic.py`)** — clusters across all folders + duplicate flags | **No** (RAG stays inside one project) `` | **No** (account memory only; shared projects siloed) `` | **No** (cross-notebook search is a hard gap) `` | | |
| **Structured Coaching Tracker (`[TRACK]` → Radar/Scoreboard)** | **Yes (Automated)** (`journal.json` + Pages dashboard) | **No** (Skills execute tasks in sandboxes ``, don't maintain cross-chat Git trackers) | **No** (*"Add to project sources"* is manual per reply) `` | **No** (generates static Study Guides/Quizzes/Flashcards per notebook) `` | | |
| **Progressive Disclosure Pattern** | **Yes (for Knowledge):** `llms.txt` → `llms-semantic.txt` → `<35 KB` packs | **Yes (for Procedures):** 3-stage `SKILL.md` (`~100` tok startup) `` | **Yes (for Procedures):** `SKILL.md` progressive disclosure `` | **Yes (for Procedures):** `/` or `@` inline `SKILL.md` stacking `` | | |
| **Parallel / Visual / Study UX** | Clean GitHub Pages UI + Drive PDFs | Beta parallel cloud threads (`Claude Code`) `` + Artifacts `` | Canvas, `GPT-Live` Voice in Projects, `Space` pages `` | Audio/Video Overviews, Mind Maps, Flashcards, Quizzes `` | | |
| **Cost for Heavy Daily Scale** | **~$0/mo** (Gemini Free Tier + GitHub/Drive) | Paid (`Pro`/`Max`/`Ultra`) needed for RAG & `1M` context `` | Paid needed beyond 5 files / heavy GPT-6 usage `` | Free (`50` sources, 5h compute cap); Pro/Ultra paid `` | | |

### 3. Two Practical Takeaways for Your Project Today
1. **Your Knowledge Pipeline Still Has No Native Equivalent:** Even as of Nov 30, 2026, **Claude Projects**, **ChatGPT Projects**, **Gemini Notebook**, and **Skills** still treat knowledge bases as **upload-and-query** (or isolated workspaces)—none of them automatically ingest 70–80 daily chats, pack-distill them on free-tier limits, build a cross-folder semantic cluster graph, and regenerate an SBI PO Mistake Radar & Mock Scoreboard.
2. **You Can Turn `core/Mentor Profile.md` Into a Portable `SKILL.md`:**
   Because **Claude**, **ChatGPT/Codex**, and the **Gemini App** all now use the exact same **`SKILL.md` open standard** ``—and Anthropic specifically frames it as *"Projects say 'here's what you need to know,' Skills say 'here's how to do things'"* ``—you can add a lightweight `skills/sbi-po-mentor/SKILL.md` in `ai-kb` (with your `[TRACK | ...]` protocol and `llms.txt` / `llms-semantic.txt` 2-step routing rules).
   * In the **Gemini App**, you can invoke it inline via `/sbi-po-mentor` alongside any other skill ``.
   * In **Claude** or **ChatGPT/Codex**, the same `SKILL.md` file works without rewriting ``.
   * In **Google AI Studio** (where native `SKILL.md` isn't live yet ``), you keep pasting `core/Mentor Profile.md` into System Instructions as usual.
