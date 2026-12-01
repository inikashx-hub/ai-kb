# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 18/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 18/31]

```python
    .batch-btn { background: #1e293b; border-color: #475569; font-size: 0.75rem; padding: 5px 9px; border-radius: 6px; }
    .rel-list { margin: 6px 0 0; padding-left: 16px; font-size: 0.78rem; color: var(--muted); }
    .rel-list a { color: #93c5fd; text-decoration: none; }
    .hidden { display: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .stat-num { font-size: 1.45rem; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { text-align: left; padding: 7px; border-bottom: 1px solid var(--border); }
    .bar {
      position: fixed; left: 0; right: 0; bottom: 0; background: #0f172a;
      border-top: 1px solid var(--border); padding: 10px 12px; display: none;
      align-items: center; justify-content: space-between; gap: 10px; z-index: 20;
    }
    .bar.show { display: flex; }
    .bar-info { font-size: 0.84rem; }
    .bar-info.over { color: #fca5a5; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>AI KB — 1-Tap Subject Packs & Inter-URL Semantic</h1>
    <div class="sub" id="subInfo"></div>
    <div class="quick" id="quickBar"></div>

    <div class="mode-nav">
      <button class="mode-btn active" data-mode="packs">📚 Subject Packs</button>
      <button class="mode-btn" data-mode="semantic">🧠 Semantic Clusters</button>
      <button class="mode-btn" data-mode="search">🔎 Semantic Search</button>
      <button class="mode-btn" data-mode="journey">🎯 Journey & Mistakes</button>
    </div>

    <section id="view-packs">
      <input class="search" id="searchBox" type="search" placeholder="Search subject, chapter, or chat..." />
      <div class="tabs" id="subjectTabs"></div>
      <div id="listRoot"></div>
    </section>

    <section id="view-semantic" class="hidden">
      <input class="search" id="semanticSearchBox" type="search" placeholder="Filter cross-folder semantic clusters..." />
      <div id="semanticRoot"></div>
    </section>

    <section id="view-search" class="hidden">
      <input class="search" id="docSearchBox" type="search" placeholder="Search concepts, formulas, Oliveboard, Apps Script across all folders..." />
      <div id="docSearchRoot"></div>
    </section>

    <section id="view-journey" class="hidden">
      <div class="stats-grid" id="journeyStats"></div>
      <div class="section-title">Top Recurring Weak Topics</div>
      <div class="card" id="weakTopicsBox"></div>
      <div class="section-title">Recent Mistakes & Drills</div>
      <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
      <div class="section-title">Mock Scoreboard</div>
      <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo"></div>
    <div class="btns">
      <button id="mixClearBtn">Clear</button>
      <button class="copy-btn" id="mixCopyBtn">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById('kb-data').textContent);
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const DISCOVERY_LINE = "Read the Master Knowledge Base Index via URL context and output only the matching Semantic Cluster, Topic Index (`llms-*.txt`), or Cold Bundle URLs for my question.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;
    let activeSubject = "all";
    const selected = new Set();
    let visibleClusters = [];
    let visibleSearchItems = [];

    function esc(s) {
      return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function copyText(text, btn, labelAfter) {
      const done = () => {
        if (!btn) return;
        const orig = btn.textContent;
        btn.textContent = labelAfter || "Copied!";
        btn.classList.add("copied", "ok");
        setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied", "ok"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }

    function effectiveUrls(p) {
      return (p.index_urls && p.index_urls.length > 0) ? p.index_urls : p.urls;
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      if (selected.size === 0) { bar.classList.remove("show"); return; }
      let totalUrls = 0;
      DATA.packs.forEach(p => { if (selected.has(p.name)) totalUrls += effectiveUrls(p).length; });
      bar.classList.add("show");
      info.textContent = `Selected: ${selected.size} pack(s) • ${totalUrls} / 20 URLs`;
      info.classList.toggle("over", totalUrls > 20);
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
      });
    });

    function renderQuick() {
      document.getElementById("subInfo").textContent =
        `${DATA.repo} • ${DATA.packs.length} pack(s) • ${(DATA.semantic_clusters || []).length} semantic clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\n") : DATA.quick.core;
      const items = [
        { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\n" + DISCOVERY_LINE },
        { label: "Copy llms-semantic.txt", text: DATA.quick.semantic + "\n" + DISCOVERY_LINE },
        { label: "Copy Core + Recent", text: coreJoined + "\n" + DATA.quick.recent + "\n" + PROMPT_LINE },
        { label: "Copy Core Only", text: coreJoined + "\n" + PROMPT_LINE }
      ];
      items.forEach(it => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {};
      DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; });
      const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({
        slug: s.slug,
        label: `${s.label} (${counts[s.slug] || 0})`
      }))];
      all.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function renderList() {
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      });

      const groups = new Map();
      filtered.forEach(p => {
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      });

      if (groups.size === 0) {
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${subjObj.label} yet. Create a "${subjObj.label}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }

      groups.forEach((packs, subjLabel) => {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${subjLabel} (${packs.length})`;
        root.appendChild(h);

        packs.forEach(p => {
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
            ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)`
            : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`;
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
          selBtn.onclick = () => {
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          };

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {
            const txt = isLarge
              ? (p.index_urls.join("\n") + "\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\n") + "\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          };

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);

          const rels = p.related_urls || [];
          if (!isLarge && rels.length > 0 && p.urls.length + rels.length <= 20) {
            const relBtn = document.createElement("button");
            relBtn.textContent = "+Links";
            relBtn.title = "Copy Pack URLs + Top Inter-URL Semantic Neighbors";
            relBtn.onclick = () => {
              const allU = [...new Set([...p.urls, ...rels.map(r => r.url)])].slice(0, 20);
              copyText(allU.join("\n") + "\n" + PROMPT_LINE, relBtn, "Copied!");
            };
            btns.appendChild(relBtn);
          }

          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1 || rels.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches, parts & ${rels.length} semantic link(s)`
              : `Parts (${p.urls.length}) & ${rels.length} semantic link(s)`;
            det.appendChild(sum);

            if (isLarge) {
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${start + 1}–P${end}`;
                bb.onclick = () => copyText(slice.join("\n") + "\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }
              det.appendChild(batchDiv);
            }

            if (p.urls.length > 1) {
              const partsDiv = document.createElement("div");
              partsDiv.className = "parts";
              p.urls.forEach((u, idx) => {
                const pb = document.createElement("button");
                pb.className = "part-btn";
                pb.textContent = `P${idx + 1}`;
                pb.onclick = () => copyText(u + "\n" + PROMPT_LINE, pb, "✓");
                partsDiv.appendChild(pb);
              });
              det.appendChild(partsDiv);
            }

            if (rels.length > 0) {
              const ul = document.createElement("ul");
              ul.className = "rel-list";
              rels.forEach(r => {
                const li = document.createElement("li");
                li.innerHTML = `[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim=${Number(r.score).toFixed(2)})`;
                ul.appendChild(li);
              });
              det.appendChild(ul);
            }
            card.appendChild(det);
          }

          root.appendChild(card);
        });
      });
    }

    function copySemanticCluster(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      copyText(c.url + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySemanticBundle(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      const bundle = [...new Set([c.url, ...(c.source_pack_urls || []).slice(0, 5)])].slice(0, 20);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySearchBundle(idx, btn) {
      const it = visibleSearchItems[idx];
      if (!it) return;
      const primary = it.pack_url || it.distilled_url || it.raw_url;
      const bundle = [...new Set([primary, ...(it.related || []).map(r => r.url)].filter(Boolean))].slice(0, 8);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function renderSemanticClusters() {
      const q = document.getElementById("semanticSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("semanticRoot");
      visibleClusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return (c.label + " " + c.subjects.join(" ") + " " + c.concepts.join(" ")).toLowerCase().includes(q);
      });
      root.innerHTML = visibleClusters.map((c, idx) => `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta">${c.size} linked docs • Folders: ${esc(c.subjects.join(", "))}</div>
              <div class="meta">${c.concepts.slice(0, 6).map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>
            </div>
            <div class="btns">
              <button class="copy-btn" onclick="copySemanticCluster(${idx}, this)">Copy Cluster</button>
              <button onclick="copySemanticBundle(${idx}, this)">+Source Packs</button>
            </div>
          </div>
        </div>
      `).join("") || '<div class="card meta">No semantic clusters built yet. Run workflow once to generate.</div>';
    }

    function renderDocSearch() {
      const q = document.getElementById("docSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("docSearchRoot");
      const terms = q ? q.split(/\s+/) : [];
      const scored = (DATA.search_items || []).map(it => {
        const hay = (it.title + " " + it.subject + " " + (it.concepts || []).join(" ") + " " + (it.summary || "")).toLowerCase();
        let score = 0;
        if (!terms.length) score = 1;
        else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
        return { it, score };
      }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);

      visibleSearchItems = scored.map(x => x.it);
      root.innerHTML = visibleSearchItems.map((it, idx) => {
        const rels = (it.related || []).slice(0, 3).map(r =>
          `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${Number(r.score).toFixed(2)})</li>`
        ).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">[${esc(it.subject)}] ${esc(it.title)}</div>
                <div class="meta">${esc(it.date)} • ${(it.concepts || []).slice(0, 5).map(c => `<span class="badge">${esc(c)}</span>`).join("")}</div>
                <div class="meta">${esc((it.summary || "").slice(0, 190))}</div>
                ${rels ? `<ul class="rel-list">${rels}</ul>` : ""}
              </div>
              <div class="btns">
                <button class="copy-btn" onclick="copySearchBundle(${idx}, this)">Copy + Related</button>
              </div>
            </div>
          </div>
        `;
      }).join("") || '<div class="card meta">No matching notes found.</div>';
    }

    function renderJourney() {
      const j = DATA.journey || { prelims_days: 0, mains_days: 0, total_distilled: 0, mistakes: [], mocks: [], top_topics: [] };
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (Aug 2027)</div><div class="stat-num" style="color:#60a5fa;">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (Sep 2027)</div><div class="stat-num" style="color:var(--warn);">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num" style="color:var(--ok);">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>
      `;
      document.getElementById("weakTopicsBox").innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join("")
        : '<span class="meta">No [TRACK] items logged yet.</span>';

      document.getElementById("mistakesTable").innerHTML =
        "<tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

      document.getElementById("mocksTable").innerHTML =
        "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>" +
        (j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
    }

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("semanticSearchBox").addEventListener("input", renderSemanticClusters);
    document.getElementById("docSearchBox").addEventListener("input", renderDocSearch);
    document.getElementById("mixClearBtn").onclick = () => { selected.clear(); updateMixBar(); renderList(); };
    document.getElementById("mixCopyBtn").onclick = () => {
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {
        if (selected.has(p.name)) {
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }
      });
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\n") + "\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    };

    try {
      renderQuick();
      renderTabs();
      renderList();
      renderSemanticClusters();
      renderDocSearch();
      renderJourney();
    } catch (err) {
      document.getElementById("subInfo").textContent = "Render error: " + err.message;
    }
  </script>
</body>
</html>
"""

def build_one_tap_html(data_payload: dict) -> str:
    safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/")
    return HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    shutil.rmtree(SEMANTIC_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})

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

    distilled_to_source = {
        rec.get("distilled_path"): rel_p
        for rel_p, rec in journal.get("chats", {}).items()
        if rec.get("distilled_path")
    }

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
            parts = path.parts

            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*(.+?)\s*-->", raw_text)
                m_src_line = re.search(r"-\s*\*\*Source:\*\*\s*`([^`]+)`", raw_text)
                rel_dist = path.as_posix()
                src_rel = (
                    m_src.group(1).strip() if m_src
                    else (m_src_line.group(1).strip() if m_src_line
                          else distilled_to_source.get(rel_dist, f"chats/{path.relative_to(root_dir).as_posix()}"))
                )
                clean_body = re.sub(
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
```
