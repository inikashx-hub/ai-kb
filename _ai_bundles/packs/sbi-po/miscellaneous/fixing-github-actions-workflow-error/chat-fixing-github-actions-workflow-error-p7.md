# Subject Pack: chat-fixing-github-actions-workflow-error (Part 7/13 · Oldest-First)


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 7/13]
<!-- Q-MAP: Q1: There are still errors | Q2: 1. `mathjax-full` 4.x (`4.0.0` / `4.1.x`) WAS RELEASED IN 20 | Q3: 2. Whereas `mathjax-full@3` (`3.2.2`) uses `/tmp/mj/node_mod | Q4: 1. In `.github/workflows/build-pdfs.yml`, verify this step i | Q5: 2. In `render.py`, inside `render_math_batch(math_items)`: | Q6: 3. Verify quickly with 1 test PDF before re-queuing all 117  | Q7: 1. Remember in run `#43`, `.github/workflows/build-pdfs.yml` | Q8: 2. Important version detail: Even if you added `npm install  -->

## User

There are still errors

## Model

**search** npm "mathjax-full" latest version 4.0 OR 3.2 "mathjax-full" v4 require "mathjax-full/js" OH!! LOOK AT RESULT `1.1.3` AND `1.2.1` AND `2.1.1`!!
1. `mathjax-full` 4.x (`4.0.0` / `4.1.x`) WAS RELEASED IN 2025–2026 (`1.1.3`, `1.2.1`), AND in **MathJax v4**, the package was restructured (`@mathjax/src` / ESM vs `cjs` — look at `2.1.1`: in v4 it uses `mathjax-full/mjs/...` or `@mathjax/src/cjs/...`, or `mathjax` npm package!)!
2. Whereas **`mathjax-full@3`** (`3.2.2`) uses `/tmp/mj/node_modules/mathjax-full/js/...`!!
   Wait: let's verify BOTH:
   - What happens if someone runs `npm install mathjax-full` in November 2026? Look at `1.2.1`: `mathjax-full` v4.0.0 was published in 2025, AND in v4 `mathjax-full/js/...` vs `cjs/...` changed (`2.1.1`!) — OR `mathjax-full@3` (`npm install --no-save --prefix /tmp/mj mathjax-full@3`) is the exact stable v3 layout we wrote (`mathjax-full/js/...`)!
   Let's check `2.1.1` and search `"mathjax-full" "4.0" "AllPackages"` just to be 1000% sure!**search** "mathjax-full" "4.0" "AllPackages" OR "cjs" Look at `1.1.1`, `1.2.1`, and `1.3.1`!! **WHAT A MASSIVE CATCH!!**
- Look at `1.2.1`: in `mathjax-full` **4.x** (`mathjax-full@4`, which became `latest` in 2025–2026!), `js/` was moved to **`cjs/`** and **`mjs/`** (`mathjax-full/cjs/mathjax.js` instead of `mathjax-full/js/mathjax.js`), AND fonts changed (`mathjax-modern-font` / `tex` `fontCache`)!
- Whereas pinning **`mathjax-full@3`** (`npm install --no-save --prefix /tmp/mj mathjax-full@3`) guarantees the exact `/tmp/mj/node_modules/mathjax-full/js/...` paths, built-in SVG path glyphs (`fontCache: 'none'`), and zero v4 breaking changes!!

AND look at **one more thing** in `render_math_batch` inside `render.py`: In `render.py`, `render_math_batch` currently catches ALL exceptions silently (`except Exception: pass`)! If we print a clear warning to `stdout`/`stderr` whenever `node` fails (e.g. `print("MathJax error:", proc.returncode, proc.stderr[:400])`), we will **never** be blind if anything goes wrong with `node` or `mathjax-full`!

Let's ALSO check:
- Did the user even add the `Install MathJax` step to `.github/workflows/build-pdfs.yml` yet?
  Remember in Run `#43`, the step wasn't there yet — AND even if they add `npm install --no-save --prefix /tmp/mj mathjax-full` without `@3`, `npm` in 2026 installs **v4**, where `require('.../mathjax-full/js/...')` would fail! Pinning **`mathjax-full@3`** in `.github/workflows/build-pdfs.yml` fixes BOTH cases at once!

Let's double-check the exact **`build-pdfs.yml`** step and the exact **`render.py`** update (just improving `render_math_batch` to log any error cleanly + keeping everything else intact):
1. In **`.github/workflows/build-pdfs.yml`**, verify this step is present right after `Install Python packages`:
   ```yaml
      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full@3
   ```
   *(Notice **`@3`** at the end! `mathjax-full` v4 changed folder paths from `js/` to `cjs/`, whereas `mathjax-full@3` matches our `require('/tmp/mj/node_modules/mathjax-full/js/...')` paths 100%!)*
2. In **`render.py`**, inside `render_math_batch(math_items)`:
   Log `proc.stderr` if `proc.returncode != 0` (and raise or print so we see it in GitHub Actions logs immediately if `node` ever has an issue!). Wait: printing `print(f"MathJax fallback (code={proc.returncode}): {proc.stderr[:300]}")` (instead of crashing, or raising if MathJax is expected) keeps PDFs building while making any failure visible in the GitHub Actions log! Even better: let's log `print(...)` when `proc.returncode != 0` or an exception occurs.
3. **Verify quickly with 1 test PDF before re-queuing all 117 again!**
   Look! Instead of re-running `requeueAllPastChats()` on all 117 chats right away, tell them:
   - First update `.github/workflows/build-pdfs.yml` with `mathjax-full@3` (and optionally test by pushing 1 chat, OR check the `Build AI Studio PDFs` log on GitHub Actions to confirm `Install MathJax for LaTeX equations` shows ✅ AND zero `MathJax fallback` messages appear in `Render PDFs`!).
   - Once you see that 1 PDF renders crisp real math equations (no gray boxes!), run **`requeueAllPastChats`** → **`syncCleanMarkdown`** in Apps Script to refresh the remaining past PDFs!
   *(Wait: how can they re-test just **Solving Math Questions Under 30s** quickly without resetting all 117 first? Or in Apps Script, `requeueAllPastChats` is already easy, OR even simpler: in Google Drive, just edit/rename or touch `"Solving Math Questions Under 30s"`, or run a 3-line test? Actually `requeueAllPastChats` only takes 2 runs of `syncCleanMarkdown`—so checking the **`Install MathJax` step + 1 run** first, then running `requeueAllPastChats` once confirmed, is super clean!)*

Let's celebrate briefly what ALREADY improved dramatically in this PDF (`Page 1 of 6` .. `Page 6 of 6`):
- ✅ Every single `$HS` / `$LS` / `$MS` / `$$$` / `$$S$$` corruption is **100% gone!**
- ✅ Every single stray `:*` and `.*` broken bullet is **100% gone!** All lists (`I.`, `II.`, `III.`, `Lowest = L`, `Middle = M`, `Highest = H`, `*What to do:*`, `*Rule of thumb:*`) are now clean!
- ✅ Every single math expression was accurately detected (all the gray boxes!).
- ❌ **Only one thing left:** MathJax didn't run on GitHub Actions, so `render.py` fell back to the gray monospace `.math-fallback` boxes (`\text{Sum}...`, `\mathbf{3S}`, `\frac{S}{K}`, `\implies`).

And explain the **2 exact reasons** + **1-line fix** (`mathjax-full@3` in `.github/workflows/build-pdfs.yml`) clearly and concisely!Look at how much cleaner this PDF already is:
* ✅ **All broken `$HS` / `$$$` / `$$S$$` errors are completely gone**
* ✅ **All broken `:*` and `.*` bullets are completely fixed** (all lists, bold labels, and `*What to do:*` / `*Rule of thumb:*` italics rendered cleanly)
* ✅ **Every formula was detected** — those gray monospace pills (`.math-fallback`) appear only because **MathJax didn't run**, so `render.py` fell back to printing the raw LaTeX text.

### Why MathJax fell back (and how to fix it in 10 seconds)

There are two reasons `render_math_batch` fell back to raw text:
1. Remember in run `#43`, **`.github/workflows/build-pdfs.yml`** didn't have the **`Install MathJax`** step yet.
2. **Important version detail:** Even if you added `npm install ... mathjax-full`, `npm` now installs **MathJax v4** by default, which moved its files from `js/` to `cjs/` — breaking `require('.../mathjax-full/js/...')` . Pinning **`mathjax-full@3`** fixes that immediately.

### Exact Fix

1. Open **`.github/workflows/build-pdfs.yml`** and make sure this step (with **`@3`**) is right after `Install Python packages`:

```yaml
      - name: Install Python packages
        run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests

      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full@3
```

2. *(Optional, for visibility)* In **`render.py`**, inside `render_math_batch(math_items)`, replace the silent `pass` with a log print so GitHub Actions tells you if MathJax ever fails:

```python
def render_math_batch(math_items):
    if not math_items:
        return []
    try:
        proc = subprocess.run(
            ['node', '-e', MJ_SCRIPT],
            input=json.dumps(math_items),
            text=True,
            capture_output=True,
            timeout=30
        )
        if proc.returncode == 0 and proc.stdout:
            return json.loads(proc.stdout)
        print(f"MathJax error (code={proc.returncode}): {proc.stderr[:400]}")
    except Exception as e:
        print(f"MathJax exception: {e}")
    return [None] * len(math_items)
```

### How to verify & re-generate
1. Commit the **`mathjax-full@3`** update in `.github/workflows/build-pdfs.yml`.
2. In Apps Script, run **`requeueAllPastChats`** (and **`syncCleanMarkdown`** once more if it pauses at the 220s guard).
3. In GitHub **Actions**, check that the new run shows a green **`Install MathJax for LaTeX equations`** step — then open **`Solving Math Questions Under 30s.pdf`** in Drive and all those gray boxes will be crisp textbook math equations!

## User

Give me complete updated YAML code and Python code for the GitHub repository

## Model

Here are the complete, clean files for your GitHub repository.

### 1. `.github/workflows/build-pdfs.yml`

```yaml
name: Build AI Studio PDFs

on:
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: ai-studio-pdf-renderer
  cancel-in-progress: false

jobs:
  render:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install WeasyPrint dependencies and Emoji/Symbol fonts
        run: |
          sudo apt-get update -qq
          sudo apt-get install -y -qq libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0 fontconfig fonts-noto-color-emoji fonts-noto-core fonts-symbola
          fc-cache -f

      - name: Install Python packages
        run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests

      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full@3

      - name: Render PDFs and send back to Google Drive
        env:
          GAS_WEBHOOK_URL: ${{ secrets.GAS_WEBHOOK_URL }}
          GAS_SECRET: ${{ secrets.GAS_SECRET }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPO: ${{ github.repository }}
        run: python3 render.py
```

### 2. `render.py`

```python
import os, re, json, base64, html, time, subprocess, requests
from bs4 import BeautifulSoup, NavigableString
from markdown_it import MarkdownIt
from pygments import highlight
from pygments.lexers import get_lexer_by_name, TextLexer
from pygments.formatters import HtmlFormatter
from weasyprint import HTML

GAS_WEBHOOK_URL = os.environ['GAS_WEBHOOK_URL']
GAS_SECRET = os.environ['GAS_SECRET']
GITHUB_TOKEN = os.environ['GITHUB_TOKEN']
GITHUB_REPO = os.environ['GITHUB_REPO']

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

CSS = """
@page {
  size: A4 portrait;
  margin: 14mm 13mm;
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }
}
@page wide {
  size: A4 landscape;
  margin: 11mm 12mm;
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #64748b; }
}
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
                        in_italic = not in_italic
                res.append(line[i:j])
                i = j
                continue
            res.append(line[i])
            i += 1
        out_lines.append(''.join(res))
    return '\n'.join(out_lines)

def render_math_batch(math_items):
    if not math_items:
        return []
    try:
        proc = subprocess.run(
            ['node', '-e', MJ_SCRIPT],
            input=json.dumps(math_items),
            text=True,
            capture_output=True,
            timeout=60
        )
        if proc.returncode == 0 and proc.stdout:
            return json.loads(proc.stdout)
        print(f"MathJax error (code={proc.returncode}): {proc.stderr[:400]}")
    except Exception as e:
        print(f"MathJax exception: {e}")
    return [None] * len(math_items)

def prepare_markdown_and_math(md_text):
    code_store = []

    def stash_fenced(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(2))
        return m.group(1) + token

    def stash_inline_code(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(0))
        return token

    text = re.sub(r'(^|\n)([ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$))', stash_fenced, md_text)
    text = re.sub(r'(`+)([^\n]*?)\1', stash_inline_code, text)

    math_items = []

    def stash_math(expr, display):
        token = f'\uE000M{len(math_items)}\uE001'
        math_items.append({'expr': expr.strip(), 'display': display})
        return token

    text = re.sub(r'(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$', lambda m: stash_math(m.group(1), True), text)
    text = re.sub(r'(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]', lambda m: stash_math(m.group(1), True), text)
    text = re.sub(r'(?<!\\)\\\((.+?)(?<!\\)\\\)', lambda m: stash_math(m.group(1), False), text)
    text = re.sub(r'(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)', lambda m: stash_math(m.group(1), False), text)

    text = fix_inline_bullets(text)

    for idx, original_code in enumerate(code_store):
        text = text.replace(f'\uE000C{idx}\uE001', original_code)

    return text, math_items

def build_pdf_bytes(md_text, assets):
    clean_md, math_items = prepare_markdown_and_math(md_text)
    soup = BeautifulSoup(md.render(clean_md), 'html.parser')
    for a in soup.find_all('a'):
        a.unwrap()

    for tbl in soup.find_all('table'):
        for cell in tbl.find_all(['th', 'td']):
            for txt_node in list(cell.find_all(string=True)):
                if txt_node.parent and txt_node.parent.name in ('code', 'pre'):
                    continue
                val = str(txt_node)
                if re.search(r'<br\s*/?>', val, re.I):
                    parts = re.split(r'<br\s*/?>', val, flags=re.I)
                    new_nodes = []
                    for idx, part in enumerate(parts):
                        if part:
                            new_nodes.append(NavigableString(part))
                        if idx < len(parts) - 1:
                            new_nodes.append(soup.new_tag('br'))
                    if new_nodes:
                        txt_node.replace_with(*new_nodes)

        rows = tbl.find_all('tr')
        if rows:
            col_count = max(len(r.find_all(['th', 'td'])) for r in rows)
            if col_count > 0:
                max_lens = [4] * col_count
                for r in rows:
                    for idx, cell in enumerate(r.find_all(['th', 'td'])):
                        if idx < col_count:
                            for seg in cell.get_text('\n').split('\n'):
                                max_lens[idx] = max(max_lens[idx], len(seg.strip()))
                weights = [max(8, min(45, l + 2)) for l in max_lens]
                total_w = sum(weights)
                colgroup = soup.new_tag('colgroup')
                for w in weights:
                    colgroup.append(soup.new_tag('col', style=f'width: {(w / total_w) * 100:.1f}%;'))
                tbl.insert(0, colgroup)
                if col_count >= 5:
                    tbl['class'] = tbl.get('class', []) + ['compact-tbl']
                    wrapper = soup.new_tag('div', attrs={'class': 'wide-page'})
                    tbl.wrap(wrapper)

    rendered_svgs = render_math_batch(math_items)
    body_html = str(soup)
    for idx, item in enumerate(math_items):
        svg_markup = rendered_svgs[idx] if idx < len(rendered_svgs) else None
        cls = 'math-display' if item['display'] else 'math-inline'
        if svg_markup:
            replacement = f'<span class="{cls}">{svg_markup}</span>'
        else:
            replacement = f'<span class="{cls} math-fallback">{html.escape(item["expr"])}</span>'
        body_html = body_html.replace(f'\uE000M{idx}\uE001', replacement)

    assets_html = ''
    for asset in assets:
        mime = asset.get('mimeType', 'image/png')
        b64 = asset.get('dataB64', '')
        if b64:
            assets_html += f'<div class="diagram"><img src="data:{mime};base64,{b64}" /></div>'

    full_html = f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{CSS}</style></head><body>{body_html}{assets_html}</body></html>'
    return HTML(string=full_html).write_pdf()

def delete_github_job(rel_path):
    url = f'https://api.github.com/repos/{GITHUB_REPO}/contents/{rel_path}'
    headers = {'Authorization': f'Bearer {GITHUB_TOKEN}', 'Accept': 'application/vnd.github+json'}
    r = requests.get(url, headers=headers, timeout=20)
    if r.status_code == 200:
        sha = r.json().get('sha')
        requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': sha}, timeout=20)

def main():
    if not os.path.isdir('jobs'):
        print('No jobs directory found.')
        return

    job_files = sorted(f for f in os.listdir('jobs') if f.endswith('.json'))
    print(f'Found {len(job_files)} queued jobs.')

    for fname in job_files:
        path = os.path.join('jobs', fname)
        with open(path, 'r', encoding='utf-8') as f:
            job = json.load(f)

        pdf_bytes = build_pdf_bytes(job['mdText'], job.get('assets', []))
        pdf_b64 = base64.b64encode(pdf_bytes).decode('ascii')

        for attempt in range(1, 5):
            try:
                resp = requests.post(
                    GAS_WEBHOOK_URL,
                    json={
                        'secret': GAS_SECRET,
                        'sourceId': job['sourceId'],
                        'updatedMs': job['updatedMs'],
                        'pdfName': f"{job['baseName']}.pdf",
                        'pdfB64': pdf_b64
                    },
                    timeout=90
                )
                try:
                    res_json = resp.json()
                except Exception:
                    raise RuntimeError(
                        f"Non-JSON response for {fname} "
                        f"(status={resp.status_code}, url={resp.url}): {resp.text[:500]}"
                    )

                if res_json.get('ok'):
                    break

                err_msg = str(res_json.get('error', res_json))
                if 'lock timeout' in err_msg.lower() and attempt < 4:
                    wait_s = attempt * 15
                    print(f"Lock busy for {fname}, retrying in {wait_s}s (attempt {attempt}/4)...")
                    time.sleep(wait_s)
                    continue
                raise RuntimeError(f"Callback failed for {fname}: {res_json}")
            except Exception as e:
                if attempt < 4 and ('lock timeout' in str(e).lower() or 'timed out' in str(e).lower()):
                    wait_s = attempt * 15
                    print(f"Retrying {fname} in {wait_s}s (attempt {attempt}/4): {e}")
                    time.sleep(wait_s)
                    continue
                raise

        delete_github_job(f'jobs/{fname}')
        print(f"Delivered: {job['baseName']}.pdf")

if __name__ == '__main__':
    main()
```

### After committing both files on GitHub
1. In Google Apps Script, run **`requeueAllPastChats`** once (and **`syncCleanMarkdown`** once more if it pauses at the 220s guard).
2. In GitHub **Actions**, check the new run to confirm **`Install MathJax for LaTeX equations`** succeeds ✅ — then inspect **`Solving Math Questions Under 30s.pdf`** in Drive!
