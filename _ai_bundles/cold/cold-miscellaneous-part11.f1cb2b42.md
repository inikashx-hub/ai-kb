# Cold Knowledge Bundle: miscellaneous-part11


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 11/12]

```python
      document.getElementById("subInfo").textContent = `${{DATA.repo}} • ${{DATA.packs.length}} pack(s) • Built ${{DATA.built}}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\\n") : DATA.quick.core;
      const items = [
        {{ label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\\n" + DISCOVERY_LINE }},
        {{ label: "Copy Core + Recent", text: coreJoined + "\\n" + DATA.quick.recent + "\\n" + PROMPT_LINE }},
        {{ label: "Copy Core Only", text: coreJoined + "\\n" + PROMPT_LINE }}
      ];
      items.forEach(it => {{
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      }});
    }}

    function renderTabs() {{
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {{}};
      DATA.packs.forEach(p => {{ counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; }});
      const all = [{{ slug: "all", label: `All (${{DATA.packs.length}})` }}, ...DATA.subjects.map(s => ({{
        slug: s.slug,
        label: `${{s.label}} (${{counts[s.slug] || 0}})`
      }}))];
      all.forEach(s => {{
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => {{ activeSubject = s.slug; renderTabs(); renderList(); }};
        tabs.appendChild(b);
      }});
    }}

    function renderList() {{
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {{
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      }});

      const groups = new Map();
      filtered.forEach(p => {{
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      }});

      if (groups.size === 0) {{
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${{subjObj.label}} yet. Create a "${{subjObj.label}}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }}

      groups.forEach((packs, subjLabel) => {{
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${{subjLabel}} (${{packs.length}})`;
        root.appendChild(h);

        packs.forEach(p => {{
          const isLarge = p.index_urls && p.index_urls.length > 0;
          const card = document.createElement("div");
          card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div");
          row.className = "row";

          const left = document.createElement("div");
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = p.title;
          left.appendChild(title);

          const meta = document.createElement("div");
          meta.className = "meta";
          const badge = document.createElement("span");
          badge.className = "badge" + (isLarge ? " idx" : "");
          badge.textContent = isLarge
            ? `${{p.urls.length}} parts • Topic Index (${{p.index_urls.length}} URL)`
            : `${{p.urls.length}} URL${{p.urls.length > 1 ? "s" : ""}}`;
          meta.appendChild(badge);
          const sumSpan = document.createElement("span");
          sumSpan.textContent = p.summary;
          meta.appendChild(sumSpan);
          left.appendChild(meta);

          const btns = document.createElement("div");
          btns.className = "btns";

          const selBtn = document.createElement("button");
          selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : "");
          selBtn.textContent = selected.has(p.name) ? "✓" : "+";
          selBtn.onclick = () => {{
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          }};

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {{
            const txt = isLarge
              ? (p.index_urls.join("\\n") + "\\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\\n") + "\\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          }};

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);
          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1) {{
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches & individual parts (${{p.urls.length}} parts)`
              : `Copy individual part (${{p.urls.length}} parts)`;
            det.appendChild(sum);

            if (isLarge) {{
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {{
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${{start + 1}}–P${{end}}`;
                bb.onclick = () => copyText(slice.join("\\n") + "\\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }}
              det.appendChild(batchDiv);
            }}

            const partsDiv = document.createElement("div");
            partsDiv.className = "parts";
            p.urls.forEach((u, idx) => {{
              const pb = document.createElement("button");
              pb.className = "part-btn";
              pb.textContent = `P${{idx + 1}}`;
              pb.onclick = () => copyText(u + "\\n" + PROMPT_LINE, pb, "✓");
              partsDiv.appendChild(pb);
            }});
            det.appendChild(partsDiv);
            card.appendChild(det);
          }}

          root.appendChild(card);
        }});
      }});
    }}

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("mixClearBtn").onclick = () => {{ selected.clear(); updateMixBar(); renderList(); }};
    document.getElementById("mixCopyBtn").onclick = () => {{
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {{
        if (selected.has(p.name)) {{
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }}
      }});
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\\n") + "\\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    }};

    renderQuick();
    renderTabs();
    renderList();
  </script>
</body>
</html>
"""

def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)

    git_recent_dates = get_git_recent_dates(RECENT_DAYS)
    hot_core_items = []
    recent_docs = []
    distilled_by_source: dict[str, dict] = {}
    cold_groups: dict[str, list[dict]] = {}
    auto_packs: dict[str, list[dict]] = {}
    pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str):
        if pname not in pack_meta:
            pack_meta[pname] = {
                "subject_slug": subj_slug,
                "subject_label": subj_label,
                "title": title,
                "sort_key": sort_key,
                "files": [],
            }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str):
        register_pack_meta(pname, subj_slug, subj_label, title, sort_key)
        if source_title and source_title not in pack_meta[pname]["files"]:
            pack_meta[pname]["files"].append(source_title)
        auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [
        p for d in (Path("kb"),) if d.exists()
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    ]
    multi_root_kb_books = len(root_kb_books) > 1

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            parts = path.parts

            # Handle distilled/ cheat sheets separately (packs + hot-recent summaries, skip cold/)
            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*([^\s>]+)\s*-->", raw_text)
                src_rel = m_src.group(1).strip() if m_src else f"chats/{path.relative_to(root_dir).as_posix()}"
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", body, flags=re.MULTILINE).strip()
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
    pack_urls, pack_index_urls, doc_to_pack_urls = write_static_packs(combined_packs, pack_meta)

    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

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
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"and {len(list(TOPICS_DIR.glob('*.txt')))} topic index(es)."
    )

if __name__ == "__main__":
    main()
```

---

### File 3 (Edit in Place): `.github/workflows/build-kb.yml`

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
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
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

      - name: Distill new/updated chats into distilled/
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite"
          MAX_DISTILL_PER_RUN: "15"
        run: python3 distill.py

      - name: Build Hot/Cold bundles and llms.txt
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes and bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ _ai_bundles/ index.html .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: distill chats and rebuild AI knowledge bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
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

---

### Setup Steps (1 Minute)
1. In **`inikashx-hub/ai-kb` → Settings → Secrets and variables → Actions → New repository secret**:
   * Name: **`GEMINI_API_KEY`**
   * Value: your Google AI Studio API key *(optional—without it, `distill.py` runs in offline extractive mode and upgrades automatically once you add the key)*.
2. Add **`distill.py`** at repo root, edit **`build-kb.py`**, and edit **`.github/workflows/build-kb.yml`**.
3. Go to **Actions → Build AI Knowledge Bundles → Run workflow** to trigger the first distillation batch (processes up to 15 chats per run so rate limits stay happy).

---

## User

I want to use Google AI Studio as a real-time mentor for banking examinations that have subjects such as Maths, English, Reasoning and General Awareness. Also, I take mock tests from coaching platforms and I share the questions in topic chats to discuss my approachs, mistakes etc,. I want my entire preparation journey be tracked

---

## Model

Your existing **Drive → Apps Script → `ai-kb` (`distill.py` + `build-kb.py` + GitHub Pages)** pipeline is already 90% of a full AI mentorship and tracking platform. You only need to add **one structured memory loop** so every topic chat automatically updates a living student dossier inside `core/` (`hot-core.md`).

Here is the complete blueprint for turning Google AI Studio into a **real-time banking exam mentor** with full journey tracking:

---

### 1. Drive Folder Setup (Your Existing Apps Script Picks This Up Automatically)
Keep one clean subfolder per exam section inside `Google AI Studio/KB/` (or `Maths[KB]`, etc.):
* `KB/Maths/` — Arithmetic, DI, Number Series, Quadratic, Speed Math chats
* `KB/Reasoning/` — Puzzles, Seating, Syllogism, Inequalities, Input-Output, Critical Reasoning
* `KB/English/` — RC, Cloze Test, Para Jumbles, Error Spotting, Vocab
* `KB/GA/` — Banking/RBI Circulars, Current Affairs, Static Financial Awareness
* `KB/Core/` *(maps to `core/` → `hot-core.md`)* — Put one ongoing chat or `.md` file **`Mock Score Log [core]`** here where you drop mock scorecard screenshots or 1-line scores after each test.

*(Because your `Untitled.gs` already resolves `KB/<Subject>/` → `chats/<subject>/` and `[core]` → `core/`, zero Apps Script changes are required.)*

---

### 2. The "Living Mentor Memory" Inside `ai-kb` (`core/` + `tracker/`)
Because **`hot-core.md`** is pasted at the start of every session (`Copy Core + Recent` in your 1-Tap Web UI), putting compact auto-updated trackers inside `core/` gives Gemini instant memory of your entire journey:

1. **`core/Mentor Profile.md`** *(Static / updated monthly — ~1 KB)*
   * Target exams (e.g., IBPS PO/Clerk, SBI PO, RRB PO, RBI Assistant), Prelims vs Mains cutoffs, sectional timing targets, and your preferred solving style.
2. **`core/Weak Areas & Mistake Radar.md`** *(Auto-updated by GitHub Actions — ~6–10 KB)*
   * Subject-by-subject breakdown of **Recurring Mistakes** (Concept gap vs Silly calculation error vs Time trap vs Option trap), last practiced date, and a prioritized **Top 10 Revision Queue**.
3. **`core/Mock Test Progress.md`** *(Auto-updated from `Mock Score Log` + topic chats — ~3–5 KB)*
   * Chronological table of mocks (`Date | Platform | Exam | Score | %ile | Maths | Reas | Eng | GA | Main Bottleneck`) + trend summary.
4. **`tracker/journal.json`** *(Full machine-readable history — unlimited size)*
   * Keeps your complete multi-month timeline forever so `core/*.md` only shows the rolling active summary and **`hot-core.md` always stays safely under 34 KB** (1 URL).

---

### 3. How Auto-Tracking Works (Zero Manual Data Entry)
Right inside **`distill.py`** (which already inspects every new/updated chat via `gemini-4-hydrogen` / fallback chain):
1. Whenever you share mock questions and discuss your approaches in `Maths`, `Reasoning`, `English`, or `GA` topic chats, `distill.py` extracts **both**:
   * The **study cheat sheet** → saved to `distilled/<subject>/...`
   * A compact **structured telemetry block** (`subject`, `subtopics`, `mock_platform`, `mistakes_made`, `root_cause: concept | silly | speed | misread`, `fixed_takeaways`, `needs_revision: true/false`) → saved to `tracker/journal.json`.
2. Right after `distill.py`, a small tracker aggregator regenerates:
   * `core/Weak Areas & Mistake Radar.md`
   * `core/Preparation Timeline.md` (weekly log of topics drilled & mistakes resolved)
   * *(Optional)* A **Journey / Progress** section right inside your GitHub Pages `index.html` so you can see your weak topics & mock trends at a glance on mobile!

---

### 4. Real-Time Mentor System Prompt (Use in AI Studio *System Instructions*)
Save this as your System Instruction template in your topic chats so Gemini coaches like a strict banking mentor *and* tags mistakes cleanly for `distill.py`:

```text
You are my real-time Banking Exam Mentor (IBPS/SBI/RRB/RBI Prelims & Mains).
Context loaded via URLs includes my Weak Areas, Mock Log, and Distilled Notes.

COACHING RULES:
1. Diagnose First: When I share a question + my attempt (or screenshot), identify EXACTLY where my thinking broke down before showing the final solution.
2. Exam-Speed Methods Only: Prioritize banking-exam shortcuts (ratio/percentage equivalents, unit digit/approximation, option elimination, puzzle anchor rules, 15-second skip judgment) over lengthy textbook algebra.
3. Call Out Traps & Patterns: If a mistake matches a recurring pattern from my Weak Areas / Mistake Radar, remind me immediately.
4. Active Recall: Ask me 1 quick follow-up variation or checkpoint question on weak concepts before moving on.
5. Structured Memory Tagging: At the end of every mistake/mock review turn, output a tiny 1-line summary tag:
   [TRACK | Subject: <Maths/Reasoning/English/GA> | Topic: <Subtopic> | Error: <Concept/Silly/Speed/Misread/None> | Action: <1-line rule to remember>]
```

---

### 5. Your Daily 2-Step Routine
* **Before practicing / reviewing a mock:** Open your GitHub Pages 1-Tap UI → tap **`Copy Core + Recent`** (or select **Core** + **`Distilled: <Subject>`**) → paste into Google AI Studio → drop your mock screenshot or rough working.
* **After a mock:** Paste your scorecard screenshot into your **`Mock Score Log [core]`** chat and say *"Log this mock and tell me which 2 topics to drill next."*
* **Behind the scenes:** Drive → Apps Script (every 15 min) → GitHub (`distill.py` + `tracker` + `build-kb.py`) updates your Mistake Radar, Revision Queue, and Distilled packs automatically.

---

### Want Me to Build the Tracker Layer Into Your Repo Right Now?
Tell me just 3 quick things so I tailor `core/Mentor Profile.md`, the `distill.py` telemetry extractor, and the System Prompt to you:


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 12/12]

1. **Which banking exams** are you targeting right now (e.g., IBPS PO, SBI PO, RRB PO, Clerk, RBI Grade B/Assistant) and approximate **Prelims/Mains target months**?
2. **Which mock platforms** do you mainly use (e.g., Oliveboard, Testbook, PracticeMock, Guidely, Smartkeeda)?
3. Do you also want a **Journey / Mistake Tracker tab** added directly inside your **`index.html` GitHub Pages UI** alongside the Subject Packs?

---

## User

Banking exams: SBI PO level since all other banking examinations covered automatically even though I take other exam Mocks. Approximate exam date: August 2027(Prelims), September 2027(Mains). Mock Platforms: Oliveboard, Practice mock, Guidely and Smartkeeda. Journey and Mistake tracker. I have about 70-80 chats per day. So, be conscious of any usage constraints without compromising quality of distillation

---
