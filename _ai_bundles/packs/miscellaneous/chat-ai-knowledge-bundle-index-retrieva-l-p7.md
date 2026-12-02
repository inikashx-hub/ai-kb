# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 7/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 7/40]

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

## Model

Thank you for pasting your live **`render.py`**—that caught a critical schema mismatch before execution. Your `render.py` expects `jobs/<id>.json` with `mdText`, `assets`, `baseName`, `pdfName`, `updatedMs`, `nextTc`, `nextTh`, `part`, `partStartTc`, and calls `doPost(e)` with `secret` (`CALLBACK_SECRET`), `action: 'get_pdf'`, and `pdfName` (not the simplified `turns` / `WEB_APP_URL` schema from `p30`–`p31`).

Below are **both complete, schema-aligned files**:
1. **Complete `render.py`** (`inikashx-hub/AI-Studio-pdf-worker`) — merged directly into your exact script with the `18 MB` `new_part` rollover guard and `delete_github_job` retry/SHA refresh.
2. **Complete `Untitled.gs`** (Google Apps Script) — rebuilt on your exact `p21`–`p23` + `render.py` webhook/job schema, migrated to `_sync_state.json` with `LockService` atomic merges, OOM file filters, folder move/rename detection, `25`-file cooldown fix, anti-flood baseline protection, and the **CommonMark line-by-line `cleanTextArtifacts_()` fence parser fix**.

*(Note: Because `render.py` works with your existing `.github/workflows/build-pdfs.yml` and `ai-kb` files from my previous message (`Mentor Profile.md`, `distill.py`, `semantic.py`, `build-kb.py`, `build-kb.yml`), those 5 `ai-kb` files and `squash-history.yml` remain ready as provided—and if you'd like to paste `build-pdfs.yml`, I'll return that merged in full too.)*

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
            timeout=120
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

def build_pdf_bytes(md_text, assets, footer_prefix='Page '):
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

    css = build_css(footer_prefix)
    full_html = f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}</style></head><body>{body_html}{assets_html}</body></html>'
    return HTML(string=full_html).write_pdf()

def fetch_existing_pdf(file_id):
    for attempt in range(1, 4):
        try:
            resp = requests.post(
                GAS_WEBHOOK_URL,
                json={'secret': GAS_SECRET, 'action': 'get_pdf', 'fileId': file_id},
                timeout=120
            )
            try:
                res_json = resp.json()
            except Exception:
                raise RuntimeError(
                    f"Non-JSON get_pdf response (status={resp.status_code}): {resp.text[:400]}"
                )
            if not res_json.get('ok'):
                raise RuntimeError(f"get_pdf failed for {file_id}: {res_json}")
            return base64.b64decode(res_json['pdfB64'])
        except Exception as e:
            if attempt < 3 and 'timed out' in str(e).lower():
                time.sleep(attempt * 10)
                continue
            raise

def merge_pdfs(old_bytes, delta_bytes):
    writer = PdfWriter()
    writer.append(io.BytesIO(old_bytes))
```
