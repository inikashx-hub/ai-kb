# Subject Pack: c-ai-knowledg-f37c-bdb1 (Part 6/42 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 6/42]
<!-- Q-MAP: #1: Complete File 5: `.github/workflows/build-kb.yml | #2: Execution Checklist | Q1: Apps Script: Replace your script with `Untitled.gs`… | Q2: `AI-Studio-pdf-worker`: Commit… | Q3: `ai-kb`: Add `GEMINI_API_KEY` in Settings→Secrets and variables… -->

```python
  .tab { background:var(--card); border:1px solid var(--border); color:var(--txt); padding:9px 14px; border-radius:8px; cursor:pointer; font-weight:600; }
  .tab.active { background:var(--acc); color:#071224; border-color:var(--acc); }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(310px,1fr)); gap:12px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px; }
  .card h3 { margin:0 0 6px; font-size:1rem; }
  .meta { font-size:0.82rem; color:var(--muted); margin-bottom:8px; }
  .pill { display:inline-block; background:#1c2745; color:#b7ccf8; padding:2px 8px; border-radius:999px; font-size:0.75rem; margin:2px 4px 2px 0; }
  .btn { background:#1d2b4e; color:var(--txt); border:1px solid #32477d; padding:6px 10px; border-radius:6px; cursor:pointer; font-size:0.82rem; margin:4px 6px 0 0; }
  .btn:hover { border-color:var(--acc); color:var(--acc); }
  .btn.primary { background:#15365e; border-color:var(--acc); color:#cfe6ff; }
  input[type=search], select { width:100%; padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:#0f162b; color:var(--txt); margin-bottom:12px; font-size:0.95rem; }
  .hidden { display:none; }
  .rel-list { margin:8px 0 0; padding-left:16px; font-size:0.82rem; color:var(--muted); }
  .rel-list a { color:var(--acc); text-decoration:none; }
  table { width:100%; border-collapse:collapse; font-size:0.86rem; }
  th, td { text-align:left; padding:8px; border-bottom:1px solid var(--border); }
  .toast { position:fixed; bottom:18px; right:18px; background:var(--ok); color:#062013; padding:10px 14px; border-radius:8px; font-weight:700; display:none; z-index:99; }
</style>
</head>
<body>
<header>
  <div class="wrap" style="padding:0;">
    <h1>AI Knowledge Base — Inter-URL Semantic & SBI PO 2027</h1>
    <div class="sub" id="statsLine">Loading KB metadata...</div>
  </div>
</header>
<div class="wrap">
  <div class="nav">
    <button class="tab active" data-tab="quick">⚡ Quick & Search</button>
    <button class="tab" data-tab="packs">📚 Subject Packs</button>
    <button class="tab" data-tab="semantic">🧠 Semantic Clusters</button>
    <button class="tab" data-tab="journey">🎯 Journey & Mistakes</button>
  </div>

  <section id="panel-quick">
    <div class="grid" id="quickCards"></div>
    <h2 style="margin:20px 0 10px;font-size:1.1rem;">🔎 Cross-Folder Semantic Search</h2>
    <input type="search" id="searchInput" placeholder="Search concepts, formulas, mistakes, Oliveboard, Apps Script...">
    <div class="grid" id="searchResults"></div>
  </section>

  <section id="panel-packs" class="hidden">
    <select id="subjectFilter"></select>
    <div class="grid" id="packCards"></div>
  </section>

  <section id="panel-semantic" class="hidden">
    <input type="search" id="semanticFilter" placeholder="Filter semantic clusters by concept or subject...">
    <div class="grid" id="semanticCards"></div>
  </section>

  <section id="panel-journey" class="hidden">
    <div class="grid" id="journeyStats"></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Weak Topics Radar</h2>
    <div class="card" id="weakTopicsBox"></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Recent Mistakes & Drills</h2>
    <div class="card" style="overflow-x:auto;"><table id="mistakesTable"></table></div>
    <h2 style="margin:18px 0 8px;font-size:1.05rem;">Mock Scoreboard</h2>
    <div class="card" style="overflow-x:auto;"><table id="mocksTable"></table></div>
  </section>
</div>
<div class="toast" id="toast">Copied!</div>

<script>
const KB = __DATA_JSON__;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  setTimeout(() => { t.style.display = 'none'; }, 1600);
}
function copyText(txt, label) {
  navigator.clipboard.writeText(txt).then(() => toast(label || 'Copied URL!'));
}
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

document.getElementById('statsLine').textContent =
  `Updated ${KB.updated} | ${KB.total_packs} Packs | ${KB.semantic_clusters.length} Semantic Clusters | ${KB.journey.total_distilled} Distilled Chats | Prelims in ${KB.journey.prelims_days}d`;

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.tab;
    ['quick','packs','semantic','journey'].forEach(p => {
      document.getElementById('panel-' + p).classList.toggle('hidden', p !== target);
    });
  });
});

function renderQuick() {
  const box = document.getElementById('quickCards');
  box.innerHTML = KB.quick_links.map(q => `
    <div class="card">
      <h3>${esc(q.title)}</h3>
      <div class="meta">${esc(q.desc)}</div>
      <button class="btn primary" onclick="copyText('${esc(q.url)}','Copied ${esc(q.title)}')">Copy URL</button>
      <a class="btn" href="${esc(q.url)}" target="_blank">Open Raw</a>
    </div>
  `).join('');
}

function renderSearch(query) {
  const q = (query || '').trim().toLowerCase();
  const resBox = document.getElementById('searchResults');
  const terms = q ? q.split(/\s+/) : [];
  let matches = KB.search_items.map(it => {
    const hay = (it.title + ' ' + it.subject + ' ' + it.concepts.join(' ') + ' ' + it.summary).toLowerCase();
    let score = 0;
    if (!terms.length) score = 1;
    else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
    return { it, score };
  }).filter(x => x.score > 0);
  matches.sort((a,b) => b.score - a.score);

  resBox.innerHTML = matches.slice(0, 24).map(({it}) => {
    const bundle = [it.pack_url || it.distilled_url || it.raw_url, ...it.related.map(r => r.url)].filter(Boolean);
    const uniqBundle = [...new Set(bundle)].slice(0, 6).join('\\n');
    const relHtml = it.related.slice(0, 3).map(r =>
      `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${r.score.toFixed(2)})</li>`
    ).join('');
    return `
      <div class="card">
        <h3>[${esc(it.subject)}] ${esc(it.title)}</h3>
        <div class="meta">${esc(it.date)} · ${(it.concepts || []).slice(0,4).map(c => `<span class="pill">${esc(c)}</span>`).join('')}</div>
        <div style="font-size:0.86rem;color:#c8d4f0;">${esc((it.summary || '').slice(0, 190))}</div>
        ${relHtml ? `<ul class="rel-list">${relHtml}</ul>` : ''}
        <div style="margin-top:8px;">
          ${it.pack_url ? `<button class="btn" onclick="copyText('${esc(it.pack_url)}','Copied Pack URL')">Copy Pack</button>` : ''}
          ${it.distilled_url ? `<button class="btn" onclick="copyText('${esc(it.distilled_url)}','Copied Distilled URL')">Copy Distilled</button>` : ''}
          <button class="btn primary" onclick="copyText(${JSON.stringify(uniqBundle)},'Copied Doc + Related URLs')">Copy Semantic Bundle</button>
        </div>
      </div>
    `;
  }).join('') || '<div class="meta">No matching notes found.</div>';
}

function renderPacks() {
  const sel = document.getElementById('subjectFilter');
  const subjects = Object.keys(KB.packs_by_subject).sort();
  sel.innerHTML = `<option value="__all">All Subjects (${subjects.length})</option>` +
    subjects.map(s => `<option value="${esc(s)}">${esc(s)} (${KB.packs_by_subject[s].length} packs)</option>`).join('');

  function draw() {
    const chosen = sel.value;
    const list = [];
    subjects.forEach(s => {
      if (chosen === '__all' || chosen === s) {
        KB.packs_by_subject[s].forEach(p => list.push({ s, p }));
      }
    });
    document.getElementById('packCards').innerHTML = list.map(({s, p}) => {
      const relUrls = (p.related_urls || []).map(r => r.url);
      const bundle = [p.url, ...relUrls].slice(0, 6).join('\\n');
      const relList = (p.related_urls || []).slice(0, 3).map(r =>
        `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${r.score.toFixed(2)})</li>`
      ).join('');
      return `
        <div class="card">
          <h3>${esc(s)} — Part ${p.part}/${p.total}</h3>
          <div class="meta">~${p.tokens_est.toLocaleString()} tokens · ${p.titles.length} files</div>
          <div style="font-size:0.83rem;color:#c8d4f0;">${esc(p.titles.slice(0,4).join(' · '))}</div>
          ${relList ? `<ul class="rel-list">${relList}</ul>` : ''}
          <div style="margin-top:8px;">
            <button class="btn" onclick="copyText('${esc(p.url)}','Copied Pack URL')">Copy Pack URL</button>
            <button class="btn primary" onclick="copyText(${JSON.stringify(bundle)},'Copied Pack + Inter-URL Links')">Copy + Related URLs</button>
          </div>
        </div>
      `;
    }).join('');
  }
  sel.onchange = draw;
  draw();
}

function renderSemantic(filter) {
  const q = (filter || '').trim().toLowerCase();
  const list = KB.semantic_clusters.filter(c => {
    if (!q) return true;
    return (c.label + ' ' + c.subjects.join(' ') + ' ' + c.concepts.join(' ')).toLowerCase().includes(q);
  });
  document.getElementById('semanticCards').innerHTML = list.map(c => {
    const bundle = [c.url, ...(c.source_pack_urls || []).slice(0, 4)].join('\\n');
    return `
      <div class="card">
        <h3>${esc(c.label)}</h3>
        <div class="meta">${c.size} linked docs · Folders: ${esc(c.subjects.join(', '))}</div>
        <div>${c.concepts.slice(0,6).map(x => `<span class="pill">${esc(x)}</span>`).join('')}</div>
        <div style="margin-top:10px;">
          <button class="btn" onclick="copyText('${esc(c.url)}','Copied Cluster URL')">Copy Cluster URL</button>
          <button class="btn primary" onclick="copyText(${JSON.stringify(bundle)},'Copied Cluster + Source Packs')">Copy Cluster + Packs</button>
          <a class="btn" href="${esc(c.url)}" target="_blank">View</a>
        </div>
      </div>
    `;
  }).join('') || '<div class="meta">No clusters match filter.</div>';
}

function renderJourney() {
  const j = KB.journey;
  document.getElementById('journeyStats').innerHTML = `
    <div class="card"><h3>SBI PO Prelims (Aug 2027)</h3><div style="font-size:1.6rem;font-weight:700;color:var(--acc);">${j.prelims_days} days</div></div>
    <div class="card"><h3>SBI PO Mains (Sep 2027)</h3><div style="font-size:1.6rem;font-weight:700;color:var(--warn);">${j.mains_days} days</div></div>
    <div class="card"><h3>Distilled Chats</h3><div style="font-size:1.6rem;font-weight:700;color:var(--ok);">${j.total_distilled}</div></div>
    <div class="card"><h3>Tracked Mistakes</h3><div style="font-size:1.6rem;font-weight:700;">${j.mistakes.length}</div></div>
  `;
  document.getElementById('weakTopicsBox').innerHTML = j.top_topics.length
    ? j.top_topics.map(([k, v]) => `<span class="pill">${esc(k)} (${v}x)</span>`).join('')
    : '<span class="meta">No [TRACK] mistakes logged yet.</span>';

  document.getElementById('mistakesTable').innerHTML = `
    <tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>` +
    (j.mistakes.slice(0, 40).map(m =>
      `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
    ).join('') || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

  document.getElementById('mocksTable').innerHTML = `
    <tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>` +
    (j.mocks.slice(0, 30).map(m =>
      `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
    ).join('') || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
}

renderQuick();
renderSearch('');
renderPacks();
renderSemantic('');
renderJourney();
document.getElementById('searchInput').addEventListener('input', e => renderSearch(e.target.value));
document.getElementById('semanticFilter').addEventListener('input', e => renderSemantic(e.target.value));
</script>
</body>
</html>
"""

def main() -> None:
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})

    chat_records, core_records, kb_records = discover_sources()
    all_pack_sources = chat_records + kb_records

    planned_packs, doc_to_pack_url = pack_subject_records(all_pack_sources)
    inject_links_into_distilled(graph, doc_to_pack_url)
    pack_metadata = write_packs_with_semantic_links(planned_packs, doc_to_pack_url, graph)

    hot_core_list = build_hot_core(core_records)
    hot_recent_info = build_hot_recent(chat_records, journal, doc_to_pack_url)
    topic_entries = build_topic_indexes(pack_metadata, journal)
    semantic_clusters = build_semantic_bundles(graph, doc_to_pack_url, journal)
    build_root_llms_txt(hot_core_list, hot_recent_info, topic_entries, semantic_clusters)
    build_search_index(graph, doc_to_pack_url, journal)

    packs_json_payload = {
        "updated": date.today().isoformat(),
        "repo": REPO,
        "llms_txt": f"{RAW_BASE}/llms.txt",
        "llms_semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        "hot_core": hot_core_list,
        "hot_recent": hot_recent_info,
        "topics": topic_entries,
        "semantic_clusters": semantic_clusters,
        "packs_by_subject": pack_metadata,
    }
    Path("packs.json").write_text(json.dumps(packs_json_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    search_data = load_json_safe(OUT_DIR / "search-index.json", {"items": []})
    quick_links = [
        {
            "title": "llms.txt (Master 2-Level + Semantic Index)",
            "desc": "Always paste this first when starting an AI Studio routing session.",
            "url": f"{RAW_BASE}/llms.txt",
        },
        {
            "title": "llms-semantic.txt (Inter-URL Concept Map)",
            "desc": "Routes across folders by semantic topic and highlights near-duplicates.",
            "url": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
        },
        {
            "title": "hot-core.md (Mentor, Mistakes, Semantic Synthesis)",
            "desc": "Core profile, SBI PO tracker, and cross-URL synthesis.",
            "url": hot_core_list[0]["url"] if hot_core_list else f"{RAW_BASE}/_ai_bundles/hot-core.md",
        },
        {
            "title": "hot-recent.md (14-Day Distilled Digest)",
            "desc": "Compact summaries + direct URLs to latest packs and distilled notes.",
            "url": hot_recent_info["url"],
        },
    ]

    ui_payload = {
        "updated": date.today().isoformat(),
        "total_packs": sum(len(v) for v in pack_metadata.values()),
        "quick_links": quick_links,
        "packs_by_subject": pack_metadata,
        "semantic_clusters": semantic_clusters,
        "search_items": search_data.get("items", [])[:500],
        "journey": build_journey_payload(journal),
    }
    safe_json = json.dumps(ui_payload, ensure_ascii=False).replace("</", "<\\/")
    html_out = HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

    Path("index.html").write_text(html_out, encoding="utf-8")
    Path("packs.html").write_text(html_out, encoding="utf-8")
    Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"build-kb.py complete: subjects={len(pack_metadata)}, packs={ui_payload['total_packs']}, "
        f"semantic_clusters={len(semantic_clusters)}"
    )

if __name__ == "__main__":
    main()
```

---

### Complete File 5: `.github/workflows/build-kb.yml`

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "kb/**"
      - "core/**"
      - ".github/scripts/**"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: build-ai-kb
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Run packed distillation (distill.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python .github/scripts/distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python .github/scripts/semantic.py

      - name: Build bundles, semantic packs & Pages UI (build-kb.py)
        run: python .github/scripts/build-kb.py

      - name: Commit generated KB artifacts
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git pull --rebase origin main || true
          git add distilled/ tracker/ core/ _ai_bundles/ index.html packs.html packs.json llms.txt .nojekyll
          if ! git diff --cached --quiet; then
            git commit -m "Rebuild distilled, semantic links & KB bundles [skip ci]"
            git push origin main
          else
            echo "No changes to commit."
          fi

      - name: Setup GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: "."

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

---

### Execution Checklist
1. **Apps Script:** Replace your script with **`Untitled.gs`** above, save, run `syncCleanMarkdown` once (and confirm `stopPdfFloodAndRestoreBaseline()` was already settled if needed), then **Deploy → Manage deployments → Edit → New version**.
2. **`AI-Studio-pdf-worker`:** Commit `.github/workflows/squash-history.yml` and apply the two surgical blocks to `render.py` and `.github/workflows/build-pdfs.yml` (or paste your current `render.py` + `build-pdfs.yml` here for full merged versions).
3. **`ai-kb`:** Add `GEMINI_API_KEY` in **Settings → Secrets and variables → Actions**, commit `core/Mentor Profile.md`, `.github/scripts/distill.py`, `.github/scripts/semantic.py`, `.github/scripts/build-kb.py`, and `.github/workflows/build-kb.yml`, then manually run **Build AI Knowledge Bundles → Run workflow** once to populate `distilled/`, `tracker/embeddings.json`, `tracker/semantic_graph.json`, `_ai_bundles/llms-semantic.txt`, and the upgraded **GitHub Pages UI**.

---
