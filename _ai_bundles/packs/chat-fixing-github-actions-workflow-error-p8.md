# Subject Pack: chat-fixing-github-actions-workflow-error (Part 8/9)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: google apps script): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.63`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [core · Doc] **Mock Scoreboard** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [miscellaneous · Pack] **document** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/9]

- Wait: OR if you WANT continuous numbering `701, 702...`, even `render.py` can check `len(PdfReader(...).pages)`? No, checking the rendered text of `delta` in Python takes 1 line with `pypdf` (`PdfReader(io.BytesIO(delta_bytes)).pages[0].extract_text()`)? No, don't do double renders! Putting **`"Cont. (Turns X–Y) · Page " counter(page) " of " counter(pages)`** (or `"Continued · Page " counter(page) " of " counter(pages)`) in `@bottom-right` on appended pages is **100% consistent, zero off-by-one risk, and works with `"of " counter(pages)` cleanly for that update section**!!
That's genuinely cleaner and more readable when skimming a 700-page PDF (`Page 700 of 700` → `Continued · Page 1 of 4` → `Continued · Page 2 of 4`)!

---

### Let's Double-Check Every Line of `Code.gs`, `render.py`, and `build-pdfs.yml`

#### Check `Code.gs` carefully:
1. Helper `hashTurns_(turns)`:
   ```javascript
   function hashTurns_(turns) {
     const raw = JSON.stringify(turns);
     const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
     return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
   }
   ```
   Wait: check `(b & 0xff).toString(16)` in Apps Script! In Google Apps Script, `computeDigest` returns signed bytes `-128..127`, so `(b & 0xff).toString(16)` gives exact unsigned hex `00..ff`! Zero issues, deterministic across runs!

2. Helper `renderTurnsMd_(chat, turns, opts)` (replaces/extends `renderCleanMd_`):
   - For the `.md` file in Google Drive (`AI Studio Markdown`): STILL calls `renderFullMd_(chat)` so the Drive `.md` file is always the complete full conversation!
   - For GitHub PDF job payload (`jobMdText`):
     - If `mode === 'full'`: `renderFullMd_(chat)` (same as before!)
     - If `mode === 'new_part'`: `renderContinuationMd_(chat, deltaTurns, startTurnIdx, part)` (with `# Title (Part N)` + `> Continued from Turn X | Model | Updated` + `deltaTurns`)
     - If `mode === 'append'`: `renderContinuationMd_(chat, deltaTurns, startTurnIdx, null)` (with `> Continued (Turns X–Y) | Model | Updated` + `deltaTurns`)
   - Wait: verify `startTurnIdx` is 1-based for display (`Turns ${startTurnIdx + 1}–${endTurnIdx}`)! If `prev.tc = 84` and `chat.turns.length = 88`, `Turns 85–88`! Nice!

3. Decision logic in `syncCleanMarkdown()` for `needsPdf`:
   Let's trace ALL cases when `needsPdf` is `true`!
   - Remember:
     ```javascript
     const needsMd = prev.t !== updatedMs || !prev.m;
     const jobInFlight = prev.qa && (Date.now() - prev.qa < 15 * 60 * 1000);
     const needsPdf = (prev.pt !== updatedMs || !prev.p) && !jobInFlight;
     ```
   - Inside `if (needsPdf)`:
     ```javascript
     const fullTc = chat.turns.length;
     const fullTh = hashTurns_(chat.turns);
     let mode = 'full';
     let part = 1;
     let partStartTc = 0;
     let expectedTc = 0;
     let existingPdfId = null;
     let targetPdfName = `${baseName}.pdf`;
     let turnsForPdf = chat.turns;

     if (prev.p && typeof prev.tc === 'number' && prev.tc > 0 && prev.tc <= fullTc && prev.th) {
       const prefixHash = hashTurns_(chat.turns.slice(0, prev.tc));
       if (prefixHash === prev.th) {
         if (fullTc === prev.tc) {
           // Only metadata/timestamp changed (no new turns in chat.turns) — skip or re-use
           // Wait: what if file was renamed or metadata edited without adding turns?
           // Safest: skip expensive PDF re-render if turns are 100% identical AND pdf still exists!
         }
       }
     }
     ```
     **HOLD ON! CHECK THAT EDGE CASE!!** What if `fullTc === prev.tc` AND `prefixHash === prev.th`?! Suppose Google Drive touched `updatedMs` (or someone opened AI Studio without adding a turn, OR added an empty/thought-only turn when `INCLUDE_THOUGHTS: false`)!
     - If `prev.p` still exists and isn't trashed, and `chat.turns` is **100% identical** (`fullTc === prev.tc && prefixHash === prev.th`), there are **ZERO new turns** to render!
     - We can simply update `prev.pt = updatedMs` without wasting a GitHub Actions run!
     - What if `fullTc > prev.tc` AND `prefixHash === prev.th`?
       Check `existingFile = DriveApp.getFileById(prev.p)`:
       - If `!existingFile.isTrashed()`:
         - Check `existingFile.getSize()`:
           - If `< 15 * 1024 * 1024` (under 15 MB):
             - `mode = 'append'`!
             - `part = prev.part || 1`
             - `partStartTc = prev.partStartTc || 0`
             - `expectedTc = prev.tc`
             - `existingPdfId = prev.p`
             - `targetPdfName = part > 1 ? `${baseName} (Part ${part}).pdf` : `${baseName}.pdf``
             - `turnsForPdf = chat.turns.slice(prev.tc)`
           - If `>= 15 * 1024 * 1024` (15 MB rollover!):
             - `mode = 'new_part'`!
             - `part = (prev.part || 1) + 1`
             - `partStartTc = prev.tc`
             - `expectedTc = prev.tc`
             - `existingPdfId = null`
             - `targetPdfName = `${baseName} (Part ${part}).pdf``
             - `turnsForPdf = chat.turns.slice(prev.tc)`
       - If `existingFile` WAS trashed / deleted by user:
         - Fall back cleanly to `mode = 'full'` (`part = 1, partStartTc = 0, expectedTc = 0, turnsForPdf = chat.turns`)!
     - What if `prefixHash !== prev.th` (user edited/deleted an earlier turn) OR `prev.tc` wasn't saved yet?
       - `mode = 'full'` (`part = 1, partStartTc = 0, expectedTc = 0, turnsForPdf = chat.turns`)!

   **WAIT — CHECK ONE DETAIL ON `doPost(e)` WHEN `mode === 'new_part'` vs `mode === 'append'` vs `mode === 'full'`!** Look at `doPost(e)` in their original script (lines 166–177):
   ```javascript
   if (prev.p) {
     try {
       const old = DriveApp.getFileById(prev.p);
       if (!old.isTrashed()) old.setTrashed(true);
     } catch (err) {}
   }
   const dupes = pdfFolder.getFilesByName(payload.pdfName);
   while (dupes.hasNext()) {
     const df = dupes.next();
     if (!df.isTrashed()) df.setTrashed(true);
   }
   ```
   **LOOK WHAT WOULD HAPPEN IF WE KEPT `if (prev.p) old.setTrashed(true)` WHEN `mode === 'new_part'`!!** IF `mode === 'new_part'` (rolling over to `Part 2` because `Part 1` exceeded 15 MB), `prev.p` IS `Part 1`! If `doPost` trashed `prev.p`, it would DELETE `Part 1`!! **WHAT A CATCH!!** Let's fix that cleanly:
   - In `doPost(e)`:
     - Only trash `prev.p` when `payload.mode !== 'new_part'`! (Wait: when `mode === 'new_part'`, we WANT to keep `Part 1` untouched in Drive, and only trash any pre-existing file named `payload.pdfName` i.e. `Part 2`!)
     - And when `mode === 'full'`, also clean up any old `(Part 2)`, `(Part 3)`? Actually trashing `prev.p` and `dupes` (by `payload.pdfName`) handles normal replacement, and if `mode === 'full'` and `prev.part > 1`, trashing `prev.p` + `dupes` handles it cleanly too (or even better: `getFilesByName(payload.pdfName)` cleans up `Chat Name.pdf`, and `prev.p` cleans up the previous active file).
     - And when `mode === 'append'`: check `if (typeof payload.expectedTc === 'number' && typeof prev.tc === 'number' && prev.tc !== payload.expectedTc)` → reject (`{ ok: false, error: 'Stale delta: expectedTc mismatch' }`) so out-of-order concurrent callbacks can NEVER duplicate turns!
     - On success in `doPost(e)`, save:
       ```javascript
       prev.p = created.getId();
       prev.pt = payload.updatedMs;
       prev.tc = payload.nextTc;
       prev.th = payload.nextTh;
       prev.part = payload.part || 1;
       prev.partStartTc = payload.partStartTc || 0;
       delete prev.qa;
       ```

4. **Check `requeueAllPastChats()` with the new fields!**
   In `requeueAllPastChats()`:
   ```javascript
   delete st.t;
   delete st.pt;
   delete st.qt;
   delete st.qa;
   delete st.tc;
   delete st.th;
   delete st.part;
   delete st.partStartTc;
   ```
   Wait: should `requeueAllPastChats()` clear `tc`/`th`/`part`/`partStartTc`? **YES!** Because `requeueAllPastChats()` is explicitly for doing a fresh full reset of all past chats! Clearing `tc`/`th`/`part`/`partStartTc` ensures every chat gets a clean full render from Turn 0 and records its baseline `tc`/`th`! (And for normal day-to-day runs, you do NOT run `requeueAllPastChats()` — only `syncCleanMarkdown` runs!)

5. **Check `render.py` with `mode == 'append'` vs `'full'` vs `'new_part'`:**
   Let's trace `render.py` step by step:
   - Read job JSON:
     ```python
     mode = job.get('mode', 'full')
     is_continuation = mode in ('append', 'new_part')
     footer_label = 'Continued · Page ' if is_continuation else 'Page '
     delta_bytes = build_pdf_bytes(job['mdText'], job.get('assets', []), footer_label=footer_label)
     ```
   - If `mode == 'append'` and `job.get('existingPdfId')`:
     1. Call `fetch_existing_pdf(job['existingPdfId'])` (with retry loop up to 4 attempts on timeout/network errors):
        ```python
        resp = requests.post(
            GAS_WEBHOOK_URL,
            json={'secret': GAS_SECRET, 'action': 'get_pdf', 'fileId': existing_pdf_id},
            timeout=120
        )
        ```
        Decode `base64.b64decode(res_json['pdfB64'])` → `old_bytes`.
     2. Merge with `pypdf`:
        ```python
        writer = PdfWriter()
        writer.append(io.BytesIO(old_bytes))
        writer.append(io.BytesIO(delta_bytes))
        buf = io.BytesIO()
        writer.write(buf)
        final_pdf_bytes = buf.getvalue()
        ```
     3. Backwards compatibility: if a job in `jobs/` was created by an *older* script (so `mode` isn't in `job`), `mode` defaults to `'full'`, `final_pdf_bytes = delta_bytes`, and everything works seamlessly!
   - When sending final PDF back to `GAS_WEBHOOK_URL`:
     ```python
     json={
         'secret': GAS_SECRET,
         'mode': mode,
         'sourceId': job['sourceId'],
         'updatedMs': job['updatedMs'],
         'pdfName': job.get('pdfName') or f"{job['baseName']}.pdf",
         'pdfB64': pdf_b64,
         'expectedTc': job.get('expectedTc', 0),
         'nextTc': job.get('nextTc'),
         'nextTh': job.get('nextTh'),
         'part': job.get('part', 1),
         'partStartTc': job.get('partStartTc', 0)
     }
     ```
     (Notice `timeout=180` for `requests.post` so even larger merged PDFs never hit a 90s timeout!)
   - Also keep the local `git rev-parse` `delete_github_job` fix so > 1 MB jobs always delete cleanly!

6. **WAIT — CHECK ONE SUBTLE EDGE CASE IN `Code.gs`!**
   Look at `Code.gs` lines 97–99 (`assets`): In the original `Code.gs`, `assets` looped over `chat.turns`. Now, for `turnsForPdf` (`chat.turns` in `full` mode, or `chat.turns.slice(prev.tc)` in `append`/`new_part` mode): We loop over **`turnsForPdf`** when collecting `assets`! Wait: what if `assets` has a `dataB64` image inside a new turn — does it render cleanly in `delta_bytes`? YES! And old images from previous turns are ALREADY baked into `old.pdf`, so they aren't re-uploaded or duplicated!

7. **WAIT — CHECK ONE MORE EDGE CASE IN `Code.gs`!**
   Look at `if (fullTc === prev.tc)` inside `needsPdf` when `prefixHash === prev.th`! Suppose `prev.p` exists and is NOT trashed, and `fullTc === prev.tc` and `prefixHash === prev.th`:
   - That means `updatedMs` changed on Drive (e.g. file touched/renamed or thought added when `INCLUDE_THOUGHTS: false`), **but the visible turns are 100% unchanged**!
   - If the user **renamed** the chat file in Drive (`file.getName()` changed, so `baseName` changed -> `targetPdfName !== existingFile.getName()`), we should handle that too!
   - Look how easy:
     ```javascript
     if (fullTc === prev.tc) {
       if (existingFile.getName() !== targetPdfName) existingFile.setName(targetPdfName);
       prev.pt = updatedMs;
       skipPdfQueue = true;
     }
     ```
     So if the user just renamed the file in Drive, Apps Script renames the existing PDF in Drive **in 0.1 seconds without even calling GitHub Actions!**

Let's review ALL THREE files one last time for syntax errors, missing imports, indentation, or missing edge cases:
- `build-pdfs.yml`: includes `pypdf` and `mathjax-full@3` ✅
- `render.py`: imports `io`, `PdfWriter` from `pypdf`, `fetch_existing_pdf`, `pypdf` merge, MathJax v3 SVG, `fix_inline_bullets`, `git rev-parse` `delete_github_job`, 4-attempt retry loop ✅
- `Code.gs`: `hashTurns_`, `renderContinuationMd_`, `CacheService` sync lock + brief `ScriptLock` per key, `get_pdf` action in `doPost(e)`, `expectedTc` guard, `mode === 'new_part'` preserves `Part 1`, 15 MB rollover threshold, `requeueAllPastChats()` ✅

Let's present the 3 complete, drop-in files cleanly with simple deployment steps!Here are all three complete, ready-to-paste files implementing **Option A** (incremental turn-only rendering + `pypdf` PDF merging [2.1.1], with automatic rollover to `(Part 2).pdf` if a single PDF ever exceeds 15 MB).

### How it behaves on your 500k + 10k scenario
* **First time a chat is processed (or if you edit an earlier message):** Full render, saving the turn count (`tc`) and SHA-256 prefix hash (`th`).
* **Next 10k-token follow-up:** Apps Script verifies the first `tc` turns match `th`, then sends **only the new 10k turns** (`~40 KB`) to GitHub. GitHub renders only those new pages (~2–3s), fetches the existing PDF from Drive, stitches them together with `pypdf` (< 0.5s), and saves the updated single PDF back to Drive.
* **Safety rollover:** If a single PDF ever crosses **15 MB**, it automatically preserves `Part 1` and starts `Chat Name (Part 2).pdf` so `doPost` never hits Apps Script's memory/upload cap.

---

### 1. GitHub: `.github/workflows/build-pdfs.yml`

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
        run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests pypdf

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

---

### 2. GitHub: `render.py`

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
    writer.append(io.BytesIO(delta_bytes))
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()

def delete_github_job(rel_path):
    sha = None
    try:
        p = subprocess.run(['git', 'rev-parse', f'HEAD:{rel_path}'], text=True, capture_output=True, timeout=10)
        if p.returncode == 0:
            sha = p.stdout.strip()
    except Exception:
        pass

    url = f'https://api.github.com/repos/{GITHUB_REPO}/contents/{rel_path}'
    headers = {'Authorization': f'Bearer {GITHUB_TOKEN}', 'Accept': 'application/vnd.github+json'}
    if not sha:
        r = requests.get(url, headers=headers, timeout=20)
        if r.status_code == 200:
            sha = r.json().get('sha')
    if sha:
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

        mode = job.get('mode', 'full')
        footer_prefix = 'Cont. · Page ' if mode in ('append', 'new_part') else 'Page '
        delta_bytes = build_pdf_bytes(job['mdText'], job.get('assets', []), footer_prefix=footer_prefix)

        if mode == 'append' and job.get('existingPdfId'):
            old_bytes = fetch_existing_pdf(job['existingPdfId'])
            final_pdf_bytes = merge_pdfs(old_bytes, delta_bytes)
        else:
            final_pdf_bytes = delta_bytes

        pdf_b64 = base64.b64encode(final_pdf_bytes).decode('ascii')
        pdf_name = job.get('pdfName') or f"{job['baseName']}.pdf"

        for attempt in range(1, 5):
            try:
                resp = requests.post(
                    GAS_WEBHOOK_URL,
                    json={
                        'secret': GAS_SECRET,
                        'mode': mode,
                        'sourceId': job['sourceId'],
                        'updatedMs': job['updatedMs'],
                        'pdfName': pdf_name,
                        'pdfB64': pdf_b64,
                        'expectedTc': job.get('expectedTc', 0),
                        'nextTc': job.get('nextTc'),
                        'nextTh': job.get('nextTh'),
                        'part': job.get('part', 1),
                        'partStartTc': job.get('partStartTc', 0)
                    },
                    timeout=180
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
        print(f"Delivered ({mode}): {pdf_name}")

if __name__ == '__main__':
    main()
```

---

### 3. Google Apps Script (`Code.gs`)

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Private GitHub Actions -> Incremental PDFs via doPost()
 * Reads GITHUB_TOKEN and CALLBACK_SECRET safely from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_PREFIX: 'gh_sync_',
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024
};

function getSecrets_() {
  const props = PropertiesService.getScriptProperties();
  const token = (props.getProperty('GITHUB_TOKEN') || '').trim();
  const secret = (props.getProperty('CALLBACK_SECRET') || '').trim();
  if (!token || !secret) {
    throw new Error('Missing GITHUB_TOKEN or CALLBACK_SECRET in Project Settings -> Script Properties.');
  }
  return { token, secret };
}

function hashTurns_(turns) {
  const raw = JSON.stringify(turns);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
}

function syncCleanMarkdown() {
  const cache = CacheService.getScriptCache();
  if (cache.get('gh_sync_running')) return;
  cache.put('gh_sync_running', '1', 300);

  const startTime = Date.now();

  try {
    const { token } = getSecrets_();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
```
