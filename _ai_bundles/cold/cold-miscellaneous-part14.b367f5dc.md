# Cold Knowledge Bundle: miscellaneous-part14


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 14/14]

function renderQuick { const j = DATA.journey || { total_chats: 0, mistakes: [] }; document.getElementById("subInfo").textContent = `${DATA.repo} • ${DATA.packs.length} pack(s) • ${j.total_chats} SBI PO chats tracked • Built ${DATA.built}`; const qb = document.getElementById("quickBar"); const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\\n") : DATA.quick.core; const items = [ { label: "Copy Core + Recent (Mentor)", text: coreJoined + "\\n" + DATA.quick.recent + "\\n" + PROMPT_LINE }, { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\\n" + DISCOVERY_LINE }, { label: "Copy Core Only", text: coreJoined + "\\n" + PROMPT_LINE } ]; items.forEach(it => { const b = document.createElement("button"); b.className = "chip"; b.textContent = it.label; b.onclick = => copyText(it.text, b, "Copied!"); qb.appendChild(b); }); }

    function renderTabs { const tabs = document.getElementById("subjectTabs"); tabs.innerHTML = ""; const counts = {}; DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; }); const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({ slug: s.slug, label: `${s.label} (${counts[s.slug] || 0})` }))]; all.forEach(s => { const b = document.createElement("button"); b.className = "chip" + (activeSubject === s.slug ? " active" : ""); b.textContent = s.label; b.onclick = => { activeSubject = s.slug; renderTabs; renderList; }; tabs.appendChild(b); }); }

    function renderList { const q = document.getElementById("searchBox").value.trim.toLowerCase; const root = document.getElementById("listRoot"); root.innerHTML = "";

      const filtered = DATA.packs.filter(p => { if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false; if (!q) return true; return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase.includes(q); });

      const groups = new Map; filtered.forEach(p => { if (!groups.has(p.subject_label)) groups.set(p.subject_label, []); groups.get(p.subject_label).push(p); });

      if (groups.size === 0) { const empty = document.createElement("div"); empty.className = "card meta"; empty.textContent = "No matching packs found yet."; root.appendChild(empty); return; }

      groups.forEach((packs, subjLabel) => { const h = document.createElement("div"); h.className = "section-title"; h.textContent = `${subjLabel} (${packs.length})`; root.appendChild(h);

        packs.forEach(p => { const isLarge = p.index_urls && p.index_urls.length > 0; const card = document.createElement("div"); card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div"); row.className = "row";

          const left = document.createElement("div"); const title = document.createElement("div"); title.className = "title"; title.textContent = p.title; left.appendChild(title);

          const meta = document.createElement("div"); meta.className = "meta"; const badge = document.createElement("span"); badge.className = "badge" + (isLarge ? " idx" : ""); badge.textContent = isLarge ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)` : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`; meta.appendChild(badge); const sumSpan = document.createElement("span"); sumSpan.textContent = p.summary; meta.appendChild(sumSpan); left.appendChild(meta);

          const btns = document.createElement("div"); btns.className = "btns";

          const selBtn = document.createElement("button"); selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : ""); selBtn.textContent = selected.has(p.name) ? "✓" : "+"; selBtn.onclick = => { if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name); updateMixBar; renderList; };

          const copyBtn = document.createElement("button"); copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : ""); copyBtn.textContent = isLarge ? "Copy Index" : "Copy"; copyBtn.onclick = => { const txt = isLarge ? (p.index_urls.join("\\n") + "\\n" + TOPIC_INDEX_LINE) : (p.urls.join("\\n") + "\\n" + PROMPT_LINE); copyText(txt, copyBtn, "Copied!"); };

          btns.appendChild(selBtn); btns.appendChild(copyBtn); row.appendChild(left); row.appendChild(btns); card.appendChild(row);

          if (p.urls.length > 1) { const det = document.createElement("details"); const sum = document.createElement("summary"); sum.textContent = isLarge ? `20-URL batches & individual parts (${p.urls.length} parts)` : `Copy individual part (${p.urls.length} parts)`; det.appendChild(sum);

            if (isLarge) { const batchDiv = document.createElement("div"); batchDiv.className = "parts"; for (let start = 0; start < p.urls.length; start += 20) { const end = Math.min(start + 20, p.urls.length); const slice = p.urls.slice(start, end); const bb = document.createElement("button"); bb.className = "batch-btn"; bb.textContent = `Batch P${start + 1}–P${end}`; bb.onclick = => copyText(slice.join("\\n") + "\\n" + PROMPT_LINE, bb, "Copied!"); batchDiv.appendChild(bb); } det.appendChild(batchDiv); }

            const partsDiv = document.createElement("div"); partsDiv.className = "parts"; p.urls.forEach((u, idx) => { const pb = document.createElement("button"); pb.className = "part-btn"; pb.textContent = `P${idx + 1}`; pb.onclick = => copyText(u + "\\n" + PROMPT_LINE, pb, "✓"); partsDiv.appendChild(pb); }); det.appendChild(partsDiv); card.appendChild(det); } root.appendChild(card); }); }); }

    function renderJourney { const j = DATA.journey || { total_chats: 0, subjects: {}, errors: {}, mocks: [], mistakes: [] }; const now = new Date; const prelimsDays = Math.max(0, Math.ceil((new Date("2027-08-01") - now) / 86400000)); const mainsDays = Math.max(0, Math.ceil((new Date("2027-09-15") - now) / 86400000));

      const grid = document.getElementById("kpiGrid"); const kpis = [ { val: prelimsDays + "d", lbl: "SBI PO Prelims (Aug 2027)" }, { val: mainsDays + "d", lbl: "SBI PO Mains (Sep 2027)" }, { val: String(j.total_chats), lbl: "Exam Chats Tracked" }, { val: String(j.mistakes.length), lbl: "Mistakes Logged" } ]; grid.innerHTML = kpis.map(k => `<div class="kpi"><div class="kpi-val">${k.val}</div><div class="kpi-lbl">${k.lbl}</div></div>`).join("");

      const ja = document.getElementById("journeyActions"); ja.innerHTML = ""; const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\\n") : DATA.quick.core; const drillBtn = document.createElement("button"); drillBtn.className = "chip active"; drillBtn.textContent = `Copy Revision Drill (${jSubject})`; drillBtn.onclick = => { const prompt = `${coreJoined}\\n${DATA.quick.recent}\\nRead my Weak Areas & Mistake Radar above via URL context and give me a targeted 5-question SBI PO speed drill for ${jSubject === "All" ? "my weakest topics" : jSubject}, highlighting traps to avoid.`; copyText(prompt, drillBtn, "Copied Drill!"); }; ja.appendChild(drillBtn);

      const errChips = ["Concept", "Silly", "Speed", "Misread"] .map(e => `${e}: ${(j.errors && j.errors[e]) || 0}`).join(" • "); const errBadge = document.createElement("span"); errBadge.className = "chip"; errBadge.textContent = errChips; ja.appendChild(errBadge);

      const subjTabs = document.getElementById("jSubjTabs"); subjTabs.innerHTML = ""; ["All", "Maths", "Reasoning", "English", "General Awareness"].forEach(s => { const b = document.createElement("button"); b.className = "chip" + (jSubject === s ? " active" : ""); b.textContent = s === "All" ? "All Subjects" : `${s} (${(j.subjects && j.subjects[s]) || 0})`; b.onclick = => { jSubject = s; renderJourney; }; subjTabs.appendChild(b); });

      const platTabs = document.getElementById("jPlatTabs"); platTabs.innerHTML = ""; ["All", "Oliveboard", "PracticeMock", "Guidely", "Smartkeeda"].forEach(pl => { const b = document.createElement("button"); b.className = "chip" + (jPlatform === pl ? " active" : ""); b.textContent = pl; b.onclick = => { jPlatform = pl; renderJourney; }; platTabs.appendChild(b); });

      const mockRoot = document.getElementById("mockTableRoot"); const filteredMocks = (j.mocks || []).filter(m => jPlatform === "All" || m.platform === jPlatform); if (!filteredMocks.length) { mockRoot.innerHTML = `<div class="meta">No mock scorecards logged yet. Drop scorecard screenshots into a chat (e.g. <code>Mock Score Log [core]</code> or any subject chat) and they appear here automatically.</div>`; } else { mockRoot.innerHTML = `<table><thead><tr><th>Date</th><th>Platform</th><th>Test</th><th>Score</th><th>%ile</th><th>Acc</th></tr></thead><tbody>` + filteredMocks.map(m => `<tr><td>${m.date}</td><td>${m.platform}</td><td>${m.test}</td><td>${m.score}</td><td>${m.pct}</td><td>${m.acc}</td></tr>`).join("") + `</tbody></table>`; }

      const mRoot = document.getElementById("mistakeListRoot"); const filteredM = (j.mistakes || []).filter(m => (jSubject === "All" || m.subject === jSubject) && (jPlatform === "All" || m.platform === jPlatform) ); if (!filteredM.length) { mRoot.innerHTML = `<div class="card meta">No mistakes logged for this filter yet.</div>`; } else { mRoot.innerHTML = filteredM.map(m => ` <div class="card"> <div class="title">${m.subject} — ${m.topic}</div> <div class="meta" style="margin:6px 0;"> <span class="badge err-${m.error_type}">${m.error_type}</span> <span class="badge">${m.platform}</span> <span>${m.date}</span> </div> <div class="meta" style="color:#cbd5e1;"><strong>Breakdown:</strong> ${m.what}</div> <div class="meta" style="color:#6ee7b7; margin-top:4px;"><strong>Fix Rule:</strong> ${m.rule}</div> </div> `).join(""); } }

    document.getElementById("tabPacksBtn").onclick = => { document.getElementById("packsView").style.display = "block"; document.getElementById("journeyView").style.display = "none"; document.getElementById("tabPacksBtn").classList.add("active"); document.getElementById("tabJourneyBtn").classList.remove("active"); updateMixBar; };

    document.getElementById("tabJourneyBtn").onclick = => { document.getElementById("packsView").style.display = "none"; document.getElementById("journeyView").style.display = "block"; document.getElementById("tabJourneyBtn").classList.add("active"); document.getElementById("tabPacksBtn").classList.remove("active"); updateMixBar; renderJourney; };

    document.getElementById("searchBox").addEventListener("input", renderList); document.getElementById("mixClearBtn").onclick = => { selected.clear; updateMixBar; renderList; }; document.getElementById("mixCopyBtn").onclick = => { const urls = []; let hasIndex = false; DATA.packs.forEach(p => { if (selected.has(p.name)) { if (p.index_urls && p.index_urls.length > 0) hasIndex = true; urls.push(...effectiveUrls(p)); } }); const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE; copyText([...new Set(urls)].join("\\n") + "\\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!"); };

    renderQuick; renderTabs; renderList; </script> </body> </html> """

def build_one_tap_html(data_payload: dict) -> str: safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/") return HTML_TEMPLATE.replace("__PAYLOAD_JSON__", safe_json)

def main: scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists] if not scan_dirs: raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True) shutil.rmtree(COLD_DIR, ignore_errors=True) shutil.rmtree(TOPICS_DIR, ignore_errors=True) shutil.rmtree(PACKS_DIR, ignore_errors=True) COLD_DIR.mkdir(parents=True, exist_ok=True) TOPICS_DIR.mkdir(parents=True, exist_ok=True) PACKS_DIR.mkdir(parents=True, exist_ok=True)

    git_recent_dates = get_git_recent_dates(RECENT_DAYS) hot_core_items = [] recent_docs = [] distilled_by_source: dict[str, dict] = {} cold_groups: dict[str, list[dict]] = {} auto_packs: dict[str, list[dict]] = {} pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str): if pname not in pack_meta: pack_meta[pname] = { "subject_slug": subj_slug, "subject_label": subj_label, "title": title, "sort_key": sort_key, "files": [], }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str): register_pack_meta(pname, subj_slug, subj_label, title, sort_key) if source_title and source_title not in pack_meta[pname]["files"]: pack_meta[pname]["files"].append(source_title) auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [ p for d in (Path("kb"),) if d.exists for p in d.iterdir if p.is_file and p.suffix.lower in ALLOWED_EXTS ] multi_root_kb_books = len(root_kb_books) > 1

    for root_dir in scan_dirs: for path in sorted(root_dir.rglob("*")): if not path.is_file or path.suffix.lower not in ALLOWED_EXTS: continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore") meta, body = parse_frontmatter(raw_text) body = clean_chat_wrapper(body) parts = path.parts

            if root_dir.name == "distilled": m_src = re.search(r"<!--\s*source-path:\s*([^\s>]+)\s*-->", raw_text) src_rel = m_src.group(1).strip if m_src else f"chats/{path.relative_to(root_dir).as_posix}" clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", body, flags=re.MULTILINE).strip info = extract_doc_info(path, clean_body) distilled_by_source[src_rel] = { "path": path, "body": clean_body, "body_bytes": utf8_len(clean_body), "title": info["title"], } item = { "path": path, "body": clean_body, "part_label": "", "title": info["title"], "updated_date": info["updated_date"], "prompts": info["prompts"], "sections": info["sections"], "preview": info["preview"], } add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"]) if len(parts) > 2: sub_slug, sub_label = normalize_subject(parts, "miscellaneous") pname = f"distilled-{sub_slug}" add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"]) continue

            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE)) known_chapters = [] if is_chat_doc else extract_toc_chapters(body) top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = ( root_dir.name == "core" or (root_dir.name == "kb" and len(parts) > 2 and parts == "core") or meta.get("tier") == "hot" )

            body_bytes = utf8_len(body) if top_info["updated_date"] is not None: is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS sort_d = top_info["updated_date"] elif path in git_recent_dates: is_recent = True sort_d = git_recent_dates[path] else: is_recent = False sort_d = date.min

            if is_recent: recent_docs.append({ "path": path, "title": top_info["title"], "body": body, "body_bytes": body_bytes, "sort_d": sort_d, "prompts": top_info["prompts"], "sections": top_info["sections"], })

            if is_hot: for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1): hot_core_items.append( { "path": path, "body": part_body, "part_label": f"[Part {idx}]" if idx > 1 else "", "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": top_info["prompts"], "sections": top_info["sections"], "preview": top_info["preview"], } ) continue

            if root_dir.name == "chats": if len(parts) > 2: group_key = sanitize_slug(parts) elif top_info["updated_date"] is not None: group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}" else: group_key = "chats-general" else: raw_sub = parts if len(parts) > 2 else "general" group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES: if len(parts) > 2: subj_slug, subj_label = normalize_subject(parts, "general-awareness") book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-" else: subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness") book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug) ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters) total_parts = len(ch_chunks) for idx, ch in enumerate(ch_chunks, start=1): part_label = f"[Part {idx}/{total_parts} — {ch['title']}]" part_info = extract_doc_info( path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters ) item = { "path": path, "body": ch["text"], "part_label": part_label, "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": part_info["prompts"], "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"], "preview": part_info["preview"], } cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item( subj_slug, subj_slug, subj_label, f"{subj_label} (All)", f"{rank}_{subj_slug}_00", item, top_info["title"], ) if ch["num"] > 0: ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}" add_pack_item( ch_pack, subj_slug, subj_label, ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}", item, top_info["title"], ) else: if len(parts) > 2: subj_slug, subj_label = normalize_subject(parts, "miscellaneous") rank = subject_rank_prefix(subj_slug) if len(parts) > 3: topic_slug = sanitize_slug(parts) sub_pack = f"{subj_slug}-{topic_slug}" sub_title = f"{subj_label}: {prettify_label(parts)}" sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}" else: sub_pack = None sub_title = None sub_sort = None else: default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous" subj_slug, subj_label = normalize_subject("", default_subj) rank = subject_rank_prefix(subj_slug) if body_bytes > MAX_PART_BYTES: sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}" sub_title = top_info["title"] sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}" else: sub_pack = None sub_title = None sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500) total_parts = len(body_parts) for idx, part_body in enumerate(body_parts, start=1): part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else "" part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"]) item = { "path": path, "body": part_body, "part_label": part_label, "title": top_info["title"], "updated_date": top_info["updated_date"], "prompts": part_info["prompts"], "sections": part_info["sections"], "preview": part_info["preview"], } cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item( subj_slug, subj_slug, subj_label, f"{subj_label} (All)", f"{rank}_{subj_slug}_00", item, top_info["title"], ) if sub_pack: add_pack_item( sub_pack, subj_slug, subj_label, sub_title, sub_sort, item, top_info["title"], )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs) if hot_core_items: all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {} if PACKS_CONFIG.exists: cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8")) for custom_name, patterns in cfg.items: matched_items = [] for src_name, src_items in sorted(all_pack_sources.items): if any(fnmatch(src_name, pat) for pat in patterns): matched_items.extend(src_items) if matched_items: cname = f"custom-{sanitize_slug(custom_name)}" custom_packs[cname] = matched_items register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}") pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs,** custom_packs} pack_urls, pack_index_urls, doc_to_pack_urls = write_static_packs(combined_packs, pack_meta)

    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls) (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    ordered_pack_names = sorted(pack_urls.keys, key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [ "# 1-Turn Dynamic Packs (Grouped by Subject)", "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.", "", ] by_subject_lines: dict[str, list[str]] = {} current_subject = None

    for pname in ordered_pack_names: urls = pack_urls[pname] idx_urls = pack_index_urls.get(pname, []) meta_p = pack_meta[pname] s_slug = meta_p["subject_slug"] s_label = meta_p["subject_label"]

        if s_label != current_subject: pack_lines.append("# ========================================") pack_lines.append(f"# SUBJECT: {s_label}") pack_lines.append("# ========================================") pack_lines.append("") current_subject = s_label

        if idx_urls: block = [ f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)", *idx_urls, "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.", "", ] else: block = [ f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)", *urls, "Read every URL above via URL context and answer my question with exact FILE citations.", "", ]

        pack_lines.extend(block) by_subject_lines.setdefault( s_slug, [f"# 1-Turn Packs — Subject: {s_label}", ""], ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8") for s_slug, s_lines in by_subject_lines.items: (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS} for pname in ordered_pack_names: m = pack_meta[pname] if m["subject_slug"] not in seen_subj: seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = [] for pname in ordered_pack_names: m = pack_meta[pname] files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "") html_packs.append( { "name": pname, "title": m["title"], "subject_slug": m["subject_slug"], "subject_label": m["subject_label"], "urls": pack_urls[pname], "index_urls": pack_index_urls.get(pname, []), "summary": files_preview, } )

    html_payload = { "repo": REPO, "built": TODAY.isoformat, "quick": { "llms": f"{RAW_BASE}/_ai_bundles/llms.txt", "core": hot_core_urls, "core_urls": hot_core_urls, "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md", }, "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items], "packs": html_packs, "journey": build_journey_payload, } html_text = build_one_tap_html(html_payload) (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8") Path("index.html").write_text(html_text, encoding="utf-8") if not Path(".nojekyll").exists: Path(".nojekyll").write_text("", encoding="utf-8")

    print( f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), " f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s)." )

if __name__ == "__main__": main ```

---

### File 4 (Edit in Place): `.github/workflows/build-kb.yml`

```yaml name: Build AI Knowledge Bundles

on: push: branches: ["main"] paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  workflow_dispatch:

permissions: contents: write pages: write id-token: write

concurrency: group: "build-and-pages" cancel-in-progress: false

jobs: build-bundles: runs-on: ubuntu-latest timeout-minutes: 15 steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4 with: fetch-depth: 0

      - name: Distill chats & update SBI PO Mistake Tracker
        env: GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }} GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite" MAX_DISTILL_CALLS_PER_RUN: "16" DISTILL_SLEEP_SEC: "13.0" run: python3 distill.py

      - name: Build Hot/Cold bundles, 2-level index, and Pages UI
        run: | python3 build-kb.py if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then cp _ai_bundles/packs.html index.html fi touch .nojekyll

      - name: Commit updated distilled notes, tracker, and bundles
        run: | git config user.name "github-actions[bot]" git config user.email "41898282+github-actions[bot]@users.noreply.github.com" git add distilled/ tracker/ core/ _ai_bundles/ index.html .nojekyll if git diff --staged --quiet; then echo "No bundle changes to commit." else git commit -m "chore: distill chats, update tracker, and rebuild bundles [skip ci]" git pull --rebase origin main || true git push fi

      - name: Stage static site for GitHub Pages
        run: | mkdir -p _site cp index.html .nojekyll _site/ cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3 with: path: _site

  deploy-pages: needs: build-bundles runs-on: ubuntu-latest environment: name: github-pages url: ${{ steps.deployment.outputs.page_url }} steps:
      - name: Deploy to GitHub Pages
        id: deployment uses: actions/deploy-pages@v4 ```

---

### Quick Setup Checklist
1. Add **`GEMINI_API_KEY`** under **`inikashx-hub/ai-kb` → Settings → Secrets and variables → Actions**.
2. Commit `core/Mentor Profile.md`, `distill.py`, updated `build-kb.py`, and updated `.github/workflows/build-kb.yml`.
3. Run **Build AI Knowledge Bundles → Run workflow** once to generate your first batch (`up to 80 chats`), populate `core/Weak Areas & Mistake Radar.md`, and turn on the **Journey & Mistakes** tab on your GitHub Pages site!
4. Paste the Coaching Protocol from `core/Mentor Profile.md` into your Google AI Studio **System Instructions** for your Maths / Reasoning / English / GA chats, and tap **`Copy Core + Recent (Mentor)`** in your Pages UI whenever starting a session!

---
