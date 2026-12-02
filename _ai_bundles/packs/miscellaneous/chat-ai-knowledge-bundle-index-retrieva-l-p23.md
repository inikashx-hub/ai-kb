# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 23/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 23/40]

```python
                    rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                    "\n",
                    body,
                )
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", clean_body, flags=re.MULTILINE).strip()
                info = extract_doc_info(path, clean_body)
                distilled_by_source[src_rel] = {
                    "path": path,
                    "body": clean_body,
                    "body_bytes": utf8_len(clean_body),
                    "title": info["title"],
                }
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "title": info["title"],
                    "updated_date": info["updated_date"],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "preview": info["preview"],
                }
                add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"])
                if len(parts) > 2:
                    sub_slug, sub_label = normalize_subject(parts[1], "miscellaneous")
                    pname = f"distilled-{sub_slug}"
                    add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"])
                continue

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
