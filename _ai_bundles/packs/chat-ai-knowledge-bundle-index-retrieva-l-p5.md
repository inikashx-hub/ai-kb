# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 5/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 5/31]

```python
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

## User

import os, io, re, json, base64, html, time, subprocess, requests from bs4 import BeautifulSoup, NavigableString from markdown_it import MarkdownIt from pygments import highlight from pygments.lexers import get_lexer_by_name, TextLexer from pygments.formatters import HtmlFormatter from pypdf import PdfWriter from weasyprint import HTML

GAS_WEBHOOK_URL = os.environ['GAS_WEBHOOK_URL'] GAS_SECRET = os.environ['GAS_SECRET'] GITHUB_TOKEN = os.environ['GITHUB_TOKEN'] GITHUB_REPO = os.environ['GITHUB_REPO']

formatter = HtmlFormatter(noclasses=True, style='friendly')

MJ_SCRIPT = r""" const { mathjax } = require('/tmp/mj/node_modules/mathjax-full/js/mathjax.js'); const { TeX } = require('/tmp/mj/node_modules/mathjax-full/js/input/tex.js'); const { SVG } = require('/tmp/mj/node_modules/mathjax-full/js/output/svg.js'); const { liteAdaptor } = require('/tmp/mj/node_modules/mathjax-full/js/adaptors/liteAdaptor.js'); const { RegisterHTMLHandler } = require('/tmp/mj/node_modules/mathjax-full/js/handlers/html.js'); const { AllPackages } = require('/tmp/mj/node_modules/mathjax-full/js/input/tex/AllPackages.js');

const adaptor = liteAdaptor; RegisterHTMLHandler(adaptor); const tex = new TeX({ packages: AllPackages }); const svg = new SVG({ fontCache: 'none' }); const doc = mathjax.document('', { InputJax: tex, OutputJax: svg });

let input = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { input += chunk; }); process.stdin.on('end', => { const items = JSON.parse(input || '[]'); const out = items.map(({ expr, display }) => { try { const node = doc.convert(expr, { display: !!display }); return adaptor.innerHTML(node); } catch (e) { return null; } }); process.stdout.write(JSON.stringify(out)); }); """

def render_code(code, lang, attrs): lang_clean = (lang or '').strip.lower if lang_clean == 'mermaid': try: b64 = base64.urlsafe_b64encode(code.strip.encode('utf-8')).decode('ascii').rstrip('=') r = requests.get(f' timeout=15) if r.status_code == 200 and '<svg' in r.text: return f'<div class="diagram">{r.text}</div>' except Exception: pass try: lexer = get_lexer_by_name(lang_clean) if lang_clean else TextLexer except Exception: lexer = TextLexer highlighted = highlight(code, lexer, formatter) badge = f'<div class="code-lang">{lang_clean.upper}</div>' if lang_clean else '' return f'<div class="code-card">{badge}{highlighted}</div>'

md = MarkdownIt('commonmark', {'html': False, 'linkify': False, 'highlight': render_code}).enable(['table', 'strikethrough'])

BASE_CSS = """ body { font-family: "Liberation Sans", "DejaVu Sans", "Noto Color Emoji", Arial, sans-serif; font-size: 10pt; line-height: 1.55; color: #1e293b; } h1 { font-size: 17pt; color: #0f172a; border-bottom: 2px solid #2563eb; padding-bottom: 6px; margin: 0 0 10px; break-after: avoid; } h2 { font-size: 12pt; color: #1e40af; background: #eff6ff; padding: 4px 10px; border-radius: 5px; margin: 16px 0 8px; break-after: avoid; } h3, h4 { color: #0f172a; margin: 12px 0 5px; break-after: avoid; } p { margin: 0 0 8px; orphans: 3; widows: 3; } blockquote { margin: 8px 0; padding: 6px 12px; border-left: 3px solid #94a3b8; background: #f8fafc; color: #475569; } hr { border: none; border-top: 1px solid #e2e8f0; margin: 12px 0; } ul, ol { margin: 4px 0 10px; padding-left: 20px; } li { margin-bottom: 3px; } code { font-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace; font-size: 8.5pt; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; } .code-card { border: 1px solid #cbd5e1; border-radius: 6px; margin: 8px 0 12px; overflow: hidden; break-inside: avoid-page; } .code-lang { font-size: 7.5pt; font-weight: bold; background: #e2e8f0; color: #475569; padding: 2px 8px; } .code-card pre { margin: 0 !important; padding: 8px 10px !important; white-space: pre-wrap; word-break: break-word; font-size: 8pt; line-height: 1.4; } .diagram { text-align: center; margin: 10px 0; break-inside: avoid; } .diagram svg, img { max-width: 100%; max-height: 520px; height: auto; } .math-inline { display: inline; } .math-inline svg { display: inline; max-width: 100%; overflow: visible; color: inherit; } .math-display { display: block; text-align: center; margin: 8px 0 10px; break-inside: avoid; } .math-display svg { display: inline-block; max-width: 100%; overflow: visible; color: inherit; } .math-fallback { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace; font-size: 9pt; background: #f8fafc; padding: 1px 4px; border-radius: 3px; } .wide-page { page: wide; } table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 10px 0 14px; font-size: 8.8pt; line-height: 1.4; } table.compact-tbl { font-size: 7.8pt; line-height: 1.32; } thead { display: table-header-group; } tr { break-inside: avoid; } th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; overflow-wrap: break-word; word-wrap: break-word; } th { background: #e2e8f0; color: #0f172a; font-weight: bold; } tbody tr:nth-child(even) { background: #f8fafc; } """

def build_css(footer_prefix='Page '): page_css = f""" @page {{ size: A4 portrait; margin: 14mm 13mm; @bottom-right {{ content: "{footer_prefix}" counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }} }} @page wide {{ size: A4 landscape; margin: 11mm 12mm; @bottom-right {{ content: "{footer_prefix}" counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }} }} """ return page_css + BASE_CSS

def fix_inline_bullets(text): out_lines = [] for line in text.split('\n'): if not line.strip: out_lines.append(line) continue m_lead = re.match(r'^(\s*(?:[-*+]|\d+[.)])\s+)', line) pos = len(m_lead.group(1)) if m_lead else 0 is_list_line = bool(m_lead)

        in_italic = False res = [line[:pos]] i = pos n = len(line) split_count = 0

        while i < n: if line[i] == '*': j = i while j < n and line[j] == '*': j += 1 if (j - i) == 1: prev_ch = line[i - 1] if i > pos else '' next_ch = line[i + 1] if i + 1 < n else '' if not in_italic and prev_ch in (':', '.', ')') and next_ch == ' ': res.append('\n\n* ' if (split_count == 0 and not is_list_line) else '\n* ') split_count += 1 i += 2 continue else: in_italic = not in_italic res.append(line[i:j]) i = j continue res.append(line[i]) i += 1 out_lines.append(''.join(res)) return '\n'.join(out_lines)

def render_math_batch(math_items): if not math_items: return [] try: proc = subprocess.run( ['node', '-e', MJ_SCRIPT], input=json.dumps(math_items), text=True, capture_output=True, timeout=120 ) if proc.returncode == 0 and proc.stdout: return json.loads(proc.stdout) print(f"MathJax error (code={proc.returncode}): {proc.stderr[:400]}") except Exception as e: print(f"MathJax exception: {e}") return [None] * len(math_items)

def prepare_markdown_and_math(md_text): code_store = []

    def stash_fenced(m): token = f'\uE000C{len(code_store)}\uE001' code_store.append(m.group(2)) return m.group(1) + token

    def stash_inline_code(m): token = f'\uE000C{len(code_store)}\uE001' code_store.append(m.group(0)) return token

    text = re.sub(r'(^|\n)([ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$))', stash_fenced, md_text) text = re.sub(r'(`+)([^\n]*?)\1', stash_inline_code, text)

    math_items = []

    def stash_math(expr, display): token = f'\uE000M{len(math_items)}\uE001' math_items.append({'expr': expr.strip, 'display': display}) return token

    text = re.sub(r'(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$', lambda m: stash_math(m.group(1), True), text) text = re.sub(r'(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]', lambda m: stash_math(m.group(1), True), text) text = re.sub(r'(?<!\\)\\\((.+?)(?<!\\)\\\)', lambda m: stash_math(m.group(1), False), text) text = re.sub(r'(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)', lambda m: stash_math(m.group(1), False), text)

    text = fix_inline_bullets(text)

    for idx, original_code in enumerate(code_store): text = text.replace(f'\uE000C{idx}\uE001', original_code)

    return text, math_items

def build_pdf_bytes(md_text, assets, footer_prefix='Page '): clean_md, math_items = prepare_markdown_and_math(md_text) soup = BeautifulSoup(md.render(clean_md), 'html.parser') for a in soup.find_all('a'): a.unwrap

    for tbl in soup.find_all('table'): for cell in tbl.find_all(['th', 'td']): for txt_node in list(cell.find_all(string=True)): if txt_node.parent and txt_node.parent.name in ('code', 'pre'): continue val = str(txt_node) if re.search(r'<br\s*/?>', val, re.I): parts = re.split(r'<br\s*/?>', val, flags=re.I) new_nodes = [] for idx, part in enumerate(parts): if part: new_nodes.append(NavigableString(part)) if idx < len(parts) - 1: new_nodes.append(soup.new_tag('br')) if new_nodes: txt_node.replace_with(*new_nodes)

        rows = tbl.find_all('tr') if rows: col_count = max(len(r.find_all(['th', 'td'])) for r in rows) if col_count > 0: max_lens = * col_count for r in rows: for idx, cell in enumerate(r.find_all(['th', 'td'])): if idx < col_count: for seg in cell.get_text('\n').split('\n'): max_lens[idx] = max(max_lens[idx], len(seg.strip)) weights = [max(8, min(45, l + 2)) for l in max_lens] total_w = sum(weights) colgroup = soup.new_tag('colgroup') for w in weights: colgroup.append(soup.new_tag('col', style=f'width: {(w / total_w) * 100:.1f}%;')) tbl.insert(0, colgroup) if col_count >= 5: tbl['class'] = tbl.get('class', []) + ['compact-tbl'] wrapper = soup.new_tag('div', attrs={'class': 'wide-page'}) tbl.wrap(wrapper)

    rendered_svgs = render_math_batch(math_items) body_html = str(soup) for idx, item in enumerate(math_items): svg_markup = rendered_svgs[idx] if idx < len(rendered_svgs) else None cls = 'math-display' if item['display'] else 'math-inline' if svg_markup: replacement = f'<span class="{cls}">{svg_markup}</span>' else: replacement = f'<span class="{cls} math-fallback">{html.escape(item["expr"])}</span>' body_html = body_html.replace(f'\uE000M{idx}\uE001', replacement)

    assets_html = '' for asset in assets: mime = asset.get('mimeType', 'image/png') b64 = asset.get('dataB64', '') if b64: assets_html += f'<div class="diagram"><img src="data:{mime};base64,{b64}" /></div>'

    css = build_css(footer_prefix) full_html = f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}</style></head><body>{body_html}{assets_html}</body></html>' return HTML(string=full_html).write_pdf

def fetch_existing_pdf(file_id): for attempt in range(1, 4): try: resp = requests.post( GAS_WEBHOOK_URL, json={'secret': GAS_SECRET, 'action': 'get_pdf', 'fileId': file_id}, timeout=120 ) try: res_json = resp.json except Exception: raise RuntimeError( f"Non-JSON get_pdf response (status={resp.status_code}): {resp.text[:400]}" ) if not res_json.get('ok'): raise RuntimeError(f"get_pdf failed for {file_id}: {res_json}") return base64.b64decode(res_json['pdfB64']) except Exception as e: if attempt < 3 and 'timed out' in str(e).lower: time.sleep(attempt * 10) continue raise

def merge_pdfs(old_bytes, delta_bytes): writer = PdfWriter writer.append(io.BytesIO(old_bytes)) writer.append(io.BytesIO(delta_bytes)) out = io.BytesIO writer.write(out) return out.getvalue

def delete_github_job(rel_path): sha = None try: p = subprocess.run(['git', 'rev-parse', f'HEAD:{rel_path}'], text=True, capture_output=True, timeout=10) if p.returncode == 0: sha = p.stdout.strip except Exception: pass

    url = f' headers = {'Authorization': f'Bearer {GITHUB_TOKEN}', 'Accept': 'application/vnd.github+json'} if not sha: r = requests.get(url, headers=headers, timeout=20) if r.status_code == 200: sha = r.json.get('sha') if sha: requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': sha}, timeout=20)

def main: if not os.path.isdir('jobs'): print('No jobs directory found.') return

    job_files = sorted(f for f in os.listdir('jobs') if f.endswith('.json')) print(f'Found {len(job_files)} queued jobs.')

    for fname in job_files: path = os.path.join('jobs', fname) with open(path, 'r', encoding='utf-8') as f: job = json.load(f)

        mode = job.get('mode', 'full') footer_prefix = 'Cont. · Page ' if mode in ('append', 'new_part') else 'Page ' delta_bytes = build_pdf_bytes(job['mdText'], job.get('assets', []), footer_prefix=footer_prefix)

        if mode == 'append' and job.get('existingPdfId'): old_bytes = fetch_existing_pdf(job['existingPdfId']) final_pdf_bytes = merge_pdfs(old_bytes, delta_bytes) else: final_pdf_bytes = delta_bytes

        pdf_b64 = base64.b64encode(final_pdf_bytes).decode('ascii') pdf_name = job.get('pdfName') or f"{job['baseName']}.pdf"

        for attempt in range(1, 5): try: resp = requests.post( GAS_WEBHOOK_URL, json={ 'secret': GAS_SECRET, 'mode': mode, 'sourceId': job['sourceId'], 'updatedMs': job['updatedMs'], 'pdfName': pdf_name, 'pdfB64': pdf_b64, 'expectedTc': job.get('expectedTc', 0), 'nextTc': job.get('nextTc'), 'nextTh': job.get('nextTh'), 'part': job.get('part', 1), 'partStartTc': job.get('partStartTc', 0) }, timeout=180 ) try: res_json = resp.json except Exception: raise RuntimeError( f"Non-JSON response for {fname} " f"(status={resp.status_code}, url={resp.url}): {resp.text[:500]}" )

                if res_json.get('ok'): break

                err_msg = str(res_json.get('error', res_json)) if 'lock timeout' in err_msg.lower and attempt < 4: wait_s = attempt * 15 print(f"Lock busy for {fname}, retrying in {wait_s}s (attempt {attempt}/4)...") time.sleep(wait_s) continue raise RuntimeError(f"Callback failed for {fname}: {res_json}") except Exception as e: if attempt < 4 and ('lock timeout' in str(e).lower or 'timed out' in str(e).lower): wait_s = attempt * 15 print(f"Retrying {fname} in {wait_s}s (attempt {attempt}/4): {e}") time.sleep(wait_s) continue raise

        delete_github_job(f'jobs/{fname}') print(f"Delivered ({mode}): {pdf_name}")

if __name__ == '__main__': main

---

## Model

Thank you for pasting your live **`render.py`**—that caught a critical schema mismatch before execution. Your `render.py` expects `jobs/<id>.json` with `mdText`, `assets`, `baseName`, `pdfName`, `updatedMs`, `nextTc`, `nextTh`, `part`, `partStartTc`, and calls `doPost(e)` with `secret` (`CALLBACK_SECRET`), `action: 'get_pdf'`, and `pdfName` (not the simplified `turns` / `WEB_APP_URL` schema from `p30`–`p31`).

Below are **both complete, schema-aligned files**:
1. **Complete `render.py`** (`inikashx-hub/AI-Studio-pdf-worker`) — merged directly into your exact script with the `18 MB` `new_part` rollover guard and `delete_github_job` retry/SHA refresh.
2. **Complete `Untitled.gs`** (Google Apps Script) — rebuilt on your exact `p21`–`p23` + `render.py` webhook/job schema, migrated to `_sync_state.json` with `LockService` atomic merges, OOM file filters, folder move/rename detection, `25`-file cooldown fix, anti-flood baseline protection, and the **CommonMark line-by-line `cleanTextArtifacts_()` fence parser fix**.

*(Note: Because `render.py` works with your existing `.github/workflows/build-pdfs.yml` and `ai-kb` files from my previous message (`Mentor Profile.md`, `distill.py`, `semantic.py`, `build-kb.py`, `build-kb.yml`), those 5 `ai-kb` files and `squash-history.yml` remain ready as provided—and if you'd like to paste `build-pdfs.yml`, I'll return that merged in full too.)*

---

## 1. `inikashx-hub/AI-Studio-pdf-worker` — Complete `render.py`

```python
import os, io, re, json, base64, html, time, subprocess, requests
from bs4 import BeautifulSoup, NavigableString
from markdown_it import MarkdownIt
from pygments import highlight
from pygments.lexers import get_lexer_by_name, TextLexer
from pygments.formatters import HtmlFormatter
from pypdf import PdfWriter
from weasyprint import HTML

GAS_WEBHOOK_URL = os.environ['GAS_WEBHOOK_URL']
GAS_SECRET = os.environ['GAS_SECRET']
GITHUB_TOKEN = os.environ['GITHUB_TOKEN']
GITHUB_REPO = os.environ['GITHUB_REPO']

MAX_UPLOAD_PDF_BYTES = 18 * 1024 * 1024  # Safe ceiling below Apps Script doPost RAM cap

formatter = HtmlFormatter(noclasses=True, style='friendly')

MJ_SCRIPT = r"""
const { mathjax } = require('/tmp/mj/node_modules/mathjax-full/js/mathjax.js');
const { TeX } = require('/tmp/mj/node_modules/mathjax-full/js/input/tex.js');
const { SVG } = require('/tmp/mj/node_modules/mathjax-full/js/output/svg.js');
const { liteAdaptor } = require('/tmp/mj/node_modules/mathjax-full/js/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require('/tmp/mj/node_modules/mathjax-full/js/handlers/html.js');
const { AllPackages } = require('/tmp/mj/node_modules/mathjax-full/js/input/tex/AllPackages.js');

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const tex = new TeX({ packages: AllPackages });
const svg = new SVG({ fontCache: 'none' });
const doc = mathjax.document('', { InputJax: tex, OutputJax: svg });

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const items = JSON.parse(input || '[]');
  const out = items.map(({ expr, display }) => {
    try {
      const node = doc.convert(expr, { display: !!display });
      return adaptor.innerHTML(node);
    } catch (e) {
      return null;
    }
  });
  process.stdout.write(JSON.stringify(out));
});
"""

def render_code(code, lang, attrs):
    lang_clean = (lang or '').strip().lower()
    if lang_clean == 'mermaid':
        try:
            b64 = base64.urlsafe_b64encode(code.strip().encode('utf-8')).decode('ascii').rstrip('=')
            r = requests.get(f'https://mermaid.ink/svg/{b64}?bgColor=white', timeout=15)
            if r.status_code == 200 and '<svg' in r.text:
                return f'<div class="diagram">{r.text}</div>'
        except Exception:
            pass
    try:
        lexer = get_lexer_by_name(lang_clean) if lang_clean else TextLexer()
    except Exception:
        lexer = TextLexer()
    highlighted = highlight(code, lexer, formatter)
    badge = f'<div class="code-lang">{lang_clean.upper()}</div>' if lang_clean else ''
    return f'<div class="code-card">{badge}{highlighted}</div>'

md = MarkdownIt('commonmark', {'html': False, 'linkify': False, 'highlight': render_code}).enable(['table', 'strikethrough'])

BASE_CSS = """
body {
  font-family: "Liberation Sans", "DejaVu Sans", "Noto Color Emoji", Arial, sans-serif;
  font-size: 10pt; line-height: 1.55; color: #1e293b;
}
h1 { font-size: 17pt; color: #0f172a; border-bottom: 2px solid #2563eb; padding-bottom: 6px; margin: 0 0 10px; break-after: avoid; }
h2 { font-size: 12pt; color: #1e40af; background: #eff6ff; padding: 4px 10px; border-radius: 5px; margin: 16px 0 8px; break-after: avoid; }
h3, h4 { color: #0f172a; margin: 12px 0 5px; break-after: avoid; }
p { margin: 0 0 8px; orphans: 3; widows: 3; }
blockquote { margin: 8px 0; padding: 6px 12px; border-left: 3px solid #94a3b8; background: #f8fafc; color: #475569; }
hr { border: none; border-top: 1px solid #e2e8f0; margin: 12px 0; }
ul, ol { margin: 4px 0 10px; padding-left: 20px; }
li { margin-bottom: 3px; }
code { font-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace; font-size: 8.5pt; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; }
.code-card { border: 1px solid #cbd5e1; border-radius: 6px; margin: 8px 0 12px; overflow: hidden; break-inside: avoid-page; }
.code-lang { font-size: 7.5pt; font-weight: bold; background: #e2e8f0; color: #475569; padding: 2px 8px; }
.code-card pre { margin: 0 !important; padding: 8px 10px !important; white-space: pre-wrap; word-break: break-word; font-size: 8pt; line-height: 1.4; }
.diagram { text-align: center; margin: 10px 0; break-inside: avoid; }
.diagram svg, img { max-width: 100%; max-height: 520px; height: auto; }
.math-inline { display: inline; }
.math-inline svg { display: inline; max-width: 100%; overflow: visible; color: inherit; }
.math-display { display: block; text-align: center; margin: 8px 0 10px; break-inside: avoid; }
.math-display svg { display: inline-block; max-width: 100%; overflow: visible; color: inherit; }
.math-fallback { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace; font-size: 9pt; background: #f8fafc; padding: 1px 4px; border-radius: 3px; }
.wide-page { page: wide; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 10px 0 14px; font-size: 8.8pt; line-height: 1.4; }
table.compact-tbl { font-size: 7.8pt; line-height: 1.32; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; overflow-wrap: break-word; word-wrap: break-word; }
th { background: #e2e8f0; color: #0f172a; font-weight: bold; }
tbody tr:nth-child(even) { background: #f8fafc; }
"""

def build_css(footer_prefix='Page '):
    page_css = f"""
@page {{
  size: A4 portrait;
  margin: 14mm 13mm;
  @bottom-right {{ content: "{footer_prefix}" counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }}
}}
@page wide {{
  size: A4 landscape;
  margin: 11mm 12mm;
  @bottom-right {{ content: "{footer_prefix}" counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }}
}}
"""
    return page_css + BASE_CSS

def fix_inline_bullets(text):
    out_lines = []
    for line in text.split('\n'):
        if not line.strip():
            out_lines.append(line)
            continue
        m_lead = re.match(r'^(\s*(?:[-*+]|\d+[.)])\s+)', line)
        pos = len(m_lead.group(1)) if m_lead else 0
        is_list_line = bool(m_lead)

        in_italic = False
        res = [line[:pos]]
        i = pos
        n = len(line)
        split_count = 0

        while i < n:
            if line[i] == '*':
                j = i
                while j < n and line[j] == '*':
                    j += 1
                if (j - i) == 1:
                    prev_ch = line[i - 1] if i > pos else ''
                    next_ch = line[i + 1] if i + 1 < n else ''
                    if not in_italic and prev_ch in (':', '.', ')') and next_ch == ' ':
                        res.append('\n\n* ' if (split_count == 0 and not is_list_line) else '\n* ')
                        split_count += 1
                        i += 2
                        continue
                    else:
```
