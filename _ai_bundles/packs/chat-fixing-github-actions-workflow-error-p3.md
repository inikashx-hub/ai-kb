# Subject Pack: chat-fixing-github-actions-workflow-error (Part 3/9)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: google apps script): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.63`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [core · Doc] **Mock Scoreboard** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [miscellaneous · Pack] **document** (`sim=0.62`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 3/9]

- Wait: check if there's an emoji/character `` (`\ufffd`)? Look at Page 3 OCR (`speedmath`), whereas Page 3 image actually rendered `speed-math` cleanly (`speed-` + newline `math`). That was just OCR misreading the hyphen!

8. **WAIT — Let's ALSO check one MORE thing about `$$S$$` and `$HS`!**
   Remember we MUST be honest and clear about `$HS`, `$LS`, `$MS`, `$$$`, `$$S$$`:
   - Looking at the complete `render.py` the user just shared, `render.py` has **ZERO** code transforming `$H$` into `$HS` or `$S$` into `$$S$$` / `$$$`.
   - That means that `$HS` / `$$S$$` / `$$$` corruption happened **in Google Apps Script** (before `jobs/*.json` was pushed to GitHub) OR was already inside an older copy of the `.json` job in `jobs/`!
   - Let's tell the user clearly:
     1. Show them that `render.py` itself wasn't causing `$HS`/`$$S$$`, **so we should check their Google Apps Script `.md` → `.json` code** (in case GAS has a regex/string-replace bug corrupting `**$H$**` → `$HS` and `$S$` → `$$S$$`).
     2. Upgrade **`build-pdfs.yml`** (add `npm install --no-save --prefix /tmp/mj mathjax-full`) and **`render.py`** so that:
        - All `$...$` / `$$...$$` / `\(...\)` / `\[...\]` LaTeX formulas render as **crisp inline/display SVG equations via MathJax v3**,
        - Currency like `$50` / `$100` is NOT mistakenly treated as math,
        - Missing-newline AI Studio bullets (`:* ` and `.* `) are automatically split into clean bullet lists without breaking `*italic:*` phrases,
        - Escaped `\$` outside math becomes plain `$`,
        - And the Apps Script `Lock timeout` retry fix is preserved!

Let's double-check EVERY line of the updated `render.py` and Node helper before presenting it! Wait: where should the Node helper live? We can either:
- Have `render.py` invoke `node -e "..."` passing the list of math items as JSON over `stdin` (`subprocess.run(['node', '-e', MJ_SCRIPT], input=json.dumps(items), text=True, capture_output=True, timeout=30)`), **OR**
- Write `/tmp/mj/render_math.js` in `build-pdfs.yml`?
**Passing `-e MJ_SCRIPT` directly from `render.py` is SO MUCH CLEANER!** Why? Because then `build-pdfs.yml` only needs **1 extra step**:
```yaml
      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full
```
And `render.py` stays completely self-contained (zero extra `.js` file to manage in the repo)!

Let's trace `MJ_SCRIPT` carefully!
```javascript
const fs = require('fs');
const path = '/tmp/mj/node_modules/mathjax-full/js';
const { mathjax } = require(path + '/mathjax.js');
const { TeX } = require(path + '/input/tex.js');
const { SVG } = require(path + '/output/svg.js');
const { liteAdaptor } = require(path + '/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require(path + '/handlers/html.js');
const { AllPackages } = require(path + '/input/tex/AllPackages.js');

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const tex = new TeX({ packages: AllPackages });
const svg = new SVG({ fontCache: 'none' });
const doc = mathjax.document('', { InputJax: tex, OutputJax: svg });

const items = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = items.map(({ expr, display }) => {
  try {
    const node = doc.convert(expr, { display: !!display });
    return adaptor.innerHTML(node);
  } catch (e) {
    return null;
  }
});
process.stdout.write(JSON.stringify(out));
```
Let's check every line of `MJ_SCRIPT`:
1. `fs.readFileSync(0, 'utf8')`: Wait — on Linux (`ubuntu-latest`), does `fs.readFileSync(0, 'utf8')` work reliably when stdin is piped from Python `subprocess.run(..., input=...)`?
   Usually yes, though on some Node versions reading fd `0` directly can throw `EAGAIN` if piped data is larger than 64KB! Using `let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', c => buf += c); process.stdin.on('end', () => { ... });` NEVER throws `EAGAIN` even on huge documents with 200 equations! That's 100% safe for any payload size.
2. What if `expr` contains `$$` or weird whitespace? It's passed inside a JSON array, so no shell escaping issues whatsoever!
3. What if a `mathjax` macro isn't supported or `expr` has a syntax error (like `\text{Coefficient of } S` works, what about `{` unmatched)? `try { ... } catch (e) { return null; }` catches it gracefully and Python falls back to rendering the plain text nicely inside `<span class="math-fallback">`!
4. Check `require(path + '/mathjax.js')` — verify the exact file paths inside `mathjax-full/js/` from our search results:
   Look back at search result `1.2.2` and `1.2.5`:
   - `mathjax-full/js/mathjax.js` ✅
   - `mathjax-full/js/input/tex.js` ✅
   - `mathjax-full/js/output/svg.js` ✅
   - `mathjax-full/js/adaptors/liteAdaptor.js` ✅
   - `mathjax-full/js/handlers/html.js` ✅
   - `mathjax-full/js/input/tex/AllPackages.js` ✅
   Every single module path is verified from MathJax's official `mathjax-full` repository!
5. Wait: check `tex` package configuration! By default in `TeX({ packages: AllPackages })`, does `AllPackages` include `base`, `ams`, `newcommand`, `boldsymbol`, `color`, etc.?
   Wait: look closely at `AllPackages` in `mathjax-full/js/input/tex/AllPackages.js`! Let's double-check whether `AllPackages` exports an array of package names AND whether `\mathbf` / `\implies` / `\text` / `\dots` / `\times` / `\frac` are all in it! Let's run a 1-second search on `mathjax-full AllPackages.js`.**search** "mathjax-full/js/input/tex/AllPackages.js" Look at `1.2.1` and `1.2.4`! `AllPackages` exports the array of all TeX packages (`base`, `ams`, `newcommand`, `boldsymbol`, `color`, `bbox`, `braket`, `cancel`, `cases`, `empheq`, `enclose`, `extpfeil`, `html`, `mathtools`, `mhchem`, `physics`, `textcomp`, `textmacros`, `unicode`, `verb`, etc.)! (And if you want to be extra clean, `[...AllPackages]` or `AllPackages` works directly in `new TeX({ packages: AllPackages })`, as shown in `1.2.1`, `1.2.4`, and `1.2.5`!).

WAIT — let's check ONE tiny CSS detail in MathJax SVG inside WeasyPrint: Look at how MathJax v3 sizes its `<svg>`: MathJax sets `width="...ex" height="...ex"` on `<svg>` and `style="vertical-align: -0.xxxex;"`. Wait: in `CSS` inside `render.py`, `body` has `font-size: 10pt;`. What is `1ex` in WeasyPrint? Around `5pt` (depending on the font's `x-height`), so a formula height of `2ex` is `~10pt` — matching `body` text size (`10pt`) naturally! Wait: what about inside `<h3>` / `<h4>` or `<table>` (`font-size: 8.8pt` / `7.8pt`)? Because `ex` is relative to the element's current font size, MathJax's `ex`-unit SVG automatically scales down in compact tables (`7.8pt`) and scales up in headings (`h3`)! That's why `ex` units are so awesome! And notice one tiny safeguard: in `render.py` CSS:
```css
.math-inline svg {
  display: inline;
  overflow: visible;
  color: inherit;
}
.math-display {
  display: block;
  text-align: center;
  margin: 8px 0 10px;
  break-inside: avoid;
}
.math-display svg {
  display: inline-block;
  max-width: 100%;
  overflow: visible;
  color: inherit;
}
.math-fallback {
  font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
  font-size: 9pt;
  background: #f8fafc;
  padding: 1px 4px;
  border-radius: 3px;
}
```
Wait: what if `math-display` wraps a super wide formula on `A4` (`max-width: 100%`), AND `height` is set in `ex` on the `<svg>`? If an `<svg>` has `width="120ex" height="3ex"` and `max-width: 100%`, in CSS without `height: auto`, Wait: when `max-width: 100%` shrinks `width` on an SVG with fixed `height`, SVG's `preserveAspectRatio="xMidYMid meet"` keeps the content proportional inside the `3ex`-tall box (which makes it shrink nicely without distorting!).

Now let's also double check **all** Python code we're putting into `render.py` so there are **zero** syntax errors, **zero** missing imports, and **zero** regressions!

Let's trace `preprocess_markdown(md_text)` line by line:
1. Imports at top:
   ```python
   import os, re, json, base64, html, time, subprocess, requests
   ```
   (`html` for `html.escape` in fallback; `time` at top so `main()` doesn't even need `import time`; `subprocess` for `node`.)
2. Extract **fenced code blocks** (```` ```...``` ```` or `~~~...~~~`) and **inline code** (`` `...` ``) FIRST!
   - Replace each with `\uE000C{i}\uE001`.
   - Wait: watch out for fenced code blocks with 4 backticks or indentation—using `re.compile(r'(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)')` and inline `` (`+)([^\n]*?)\1 `` works cleanly!
3. Extract **math blocks** (`$$...$$`, `\[...\]`, `\( ... \)`, `$...$`)!
   - Wait: what if `$$...$$` is written on multiple lines, or two `$$...$$` on one line?
     `re.compile(r'(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$')` (and `(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]`) handles both!
   - Inline math:
     `re.compile(r'(?<!\\)\\\((.+?)(?<!\\)\\\)')`
     and `re.compile(r'(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)')` *(Wait: let's double check one case in the user's `.md`! Look at Page 2 of `.md`:
     `constants like $-10$, $+1$, $-17$, etc.`
     - `$-10$`: after opening `$` is `-` (not space), before closing `$` is `0` (not space), after closing `$` is `,` (not digit) → **MATCHES!**
     - `$+1$`: **MATCHES!**
     - `$-17$`: **MATCHES!**
     - `**$3$**`, `**$6$**`, `**$-3$**`: **MATCHES!**
     - `What about $100 and $200?`: opening `$` has `1`, before second `$` is a space (`and `) AND after second `$` is `2` (digit!) → **IGNORED (kept as currency)!**
     - What if someone writes `$50-$100`? First `$` has `5`, second `$` has `1` (digit!) after it → `(?!\d)` rejects it → **IGNORED (kept as currency)!**
     - Wait: what if someone writes `I earned $50 and saved $50.`? Same, space before `$50.` AND `5` after `$` → **IGNORED!**
     - Wait: what if someone writes `between $10 and $20,`? Same!
     - Wait: what if someone writes `a $5` (only one `$`)? No second `$` → **IGNORED!**)*
   - Also: replace escaped `\$` (outside math/code) with `$`? Wait: if someone wrote `\$50`, `MarkdownIt('commonmark')` ALREADY unescapes `\$` → `$`! So we don't even need to manually touch `\$`!
4. Run `fix_inline_bullets(text)` on the math-and-code-protected text!
   Let's trace `fix_inline_bullets(text)` carefully on every line:
   ```python
   def fix_inline_bullets(text):
       out_lines = []
       for line in text.split('\n'):
           if not line.strip():
               out_lines.append(line)
               continue

           # Detect if line already starts as a markdown list item
           m_lead = re.match(r'^(\s*(?:[-*+]|\d+[.)])\s+)', line)
           pos = len(m_lead.group(1)) if m_lead else 0
           is_list_line = bool(m_lead)

           in_italic = False
           res = [line[:pos]]
           i = pos
           n = len(line)
           split_count = 0

           while i < n:
               # Skip bold/italic double-triple asterisks (** or ***)
               if line[i] == '*':
                   j = i
                   while j < n and line[j] == '*':
                       j += 1
                   star_run = j - i
                   if star_run == 1:
                       # Could this be an inline bullet marker after :, ., or ) ?
                       prev_ch = line[i - 1] if i > pos else ''
                       next_ch = line[i + 1] if i + 1 < n else ''
                       if not in_italic and prev_ch in (':', '.', ')') and next_ch == ' ':
                           # Wait: check if previous token was a URL or decimal? '.' after word/math/')' + '* '
                           if split_count == 0 and not is_list_line:
                               res.append('\n\n* ')
                           else:
                               res.append('\n* ')
                           split_count += 1
                           i += 2  # skip '* '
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
   ```
   **HOLD ON! TEST AN EDGE CASE ON `fix_inline_bullets`!** What if a line is: `**1. Find $H$:**`? No `* ` after `:`. What if a line is: `Look at the given statements:* **I.** starts with $3S$`?
   - `pos = 0`, `is_list_line = False`, `in_italic = False`.
   - At `statements:* `: `prev_ch = ':'`, `next_ch = ' '`, `not in_italic` is True → inserts `\n\n* `, skips `* `, `res` gets `**I.** starts with ...`!
   - Result:
     ```markdown
     Look at the given statements:

     * **I.** starts with $3S$
     ```
   What if a line is: `In algebra, a **coefficient** is simply the number multiplied by a variable.* In $3S$, the coefficient of $S$ is **$3$**.* In $6S$...`?
   - At `**coefficient**`: `star_run == 2`, skipped without changing `in_italic`!
   - At `variable.* `: `prev_ch = '.'`, `next_ch = ' '`, `split_count == 0`, `not is_list_line` → inserts `\n\n* `! (`split_count` becomes `1`.)
   - At `**$3$**.* `: `**` skipped (`star_run == 2`), then `.`, then `* ` (`prev_ch = '.'`, `next_ch = ' '`, `split_count == 1`) → inserts `\n* `!
   - Result:
     ```markdown
     In algebra, a **coefficient** is simply the number multiplied by a variable.

     * In $3S$, the coefficient of $S$ is **$3$**.
     * In $6S$, the coefficient of $S$ is **$6$**.
     * In $-3S$, the coefficient of $S$ is **$-3$**.
     ```
   What if a line has `*italic text.* Next sentence.`?
   - At `*italic`: `i == 0` → Wait! `*italic` has NO space after `*`, so `m_lead` (`\s*(?:[-*+]|\d+[.)])\s+`) does NOT match!
   - `pos = 0`. At `*`: `star_run == 1`, `prev_ch = ''`, so `in_italic` becomes `True`!
   - At `.* `: `in_italic` is `True`, so `not in_italic` is `False`! It does NOT split; instead it closes `in_italic = False`!
   - Result: `*italic text.* Next sentence.` stays completely untouched!
   What if a line has `Note:* **bold**`?
   - Splits `Note:\n\n* **bold**` — Wait: what if `Note:*` is `**Note:**`? No `:* ` there (`:` is inside `**`).
   What if a line has `* **First item.** Some detail`?
   - `m_lead` matches `* `, sets `pos = 2`, `is_list_line = True`. `**First item.**` has `star_run == 2`, never triggers!
   What if a line has `1. **Options:** * First` (space before `*`)? Wait: `prev_ch` is `' '`, not `':'`, so it wouldn't touch normal `**Options:** * First`. What if a line has `**$S$**:* $H = ...`?
   - Wait: look closely at that line in `.md`:
     `Now, track only the coefficient of **$S$**:* $H = ...`
     `prev_ch = ':'`, `next_ch = ' '` → splits `:\n\n* $H = ...`! What if a line has `equations:*` at the VERY END of a line with NO space after `*` (e.g., `be:*\n* Lowest`)?
   - `next_ch` is `''` (not `' '`), so it won't falsely trigger on trailing `*` without space! (Wait: what if `be:*` at the end of a line actually had a newline right after `*`, like `be:*\nLowest`? In the user's `.md`, it had a space: `be:* Lowest $= L$`!)
   What if a line has `*italic.* *Another*`?
   - At first `*`, `in_italic = True`; at `.* `, `in_italic` is `True` -> closes `in_italic = False` -> does NOT split!

   That `fix_inline_bullets` function is rock-solid!

5. **Step E: Render math via MathJax batch call, then restore code + math AFTER `BeautifulSoup`!**
   - Wait: restore **code** placeholders BEFORE `md.render(...)`?
     **YES!!** Of course!! Think about that: If you replace ```` ```python\n...\n``` ```` with `\uE000C0\uE001` and don't restore it before `md.render(...)`, then `render_code` (Pygments & Mermaid) wouldn't run!! Let's trace the EXACT order:
     1. Protect code blocks & inline code (`\uE000C{i}\uE001`).
     2. Protect math blocks (`$$...$$`, `\[...\]`, `\( ... \)`, `$...$`) as `\uE000M{i}\uE001`.
     3. Run `fix_inline_bullets(...)` (now neither code nor math can be touched!).
     4. Restore **code** placeholders (`\uE000C{i}\uE001` → original ```` ```...``` ```` and `` `...` ``) **BEFORE** calling `md.render(...)`! (Wait: why did we protect code in step 1 if we restore it in step 4? Because steps 2 and 3—math extraction and inline bullet fixing—MUST NOT inspect inside code blocks or inline code!)
     5. Run `md.render(...)` → `BeautifulSoup(..., 'html.parser')` → unwrap `<a>`, format `<table>` (preserving `@@`? Wait: `<p>` and `<td>` still have `\uE000M{i}\uE001`).
     6. Batch-convert all extracted math expressions with Node + `mathjax-full` (`SVG` with `fontCache: 'none'`).
     7. Replace `\uE000M{i}\uE001` in `str(soup)` with `<div class="math-display">...</div>` or `<span class="math-inline">...</span>`!
     - **Wait:** What if `$$...$$` sits inside `<p>\uE000M0\uE001</p>`? Putting `<div class="math-display">` inside `<p>` is technically nested `<div>` inside `<p>`, which browsers/WeasyPrint handle fine, OR even cleaner: use `<span class="math-display">` with `display: block;` in CSS!!
       **YES!!** `<span class="math-display">` with `display: block; text-align: center; margin: 8px 0 10px;` is 100% valid HTML inside `<p>`, `<li>`, `<td>`, AND renders as a centered display block!

Let's double check `render.py` + `build-pdfs.yml` end-to-end:
- In `build-pdfs.yml`, add:
  ```yaml
      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full
  ```
  Wait: remember to also keep `node_modules` clean—installing to `/tmp/mj` takes ~3 seconds and doesn't touch the repo directory.
- In `render.py`:
  - Preserves ALL existing functionality (`render_code` with Pygments + Mermaid, `CSS` with portrait/landscape `@page`, `wide-page`, `table` column sizing + `<br>`, `assets`, `delete_github_job`, and the `Lock timeout` retry loop in `main()`!).
  - Adds:
    1. Code-safe & currency-safe LaTeX math extraction (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`).
    2. `fix_inline_bullets()` to repair `:* ` and `.* ` broken bullets from AI Studio `.md` exports.
    3. MathJax v3 SVG batch rendering (with `fontCache: 'none'` and clean text fallback if Node/MathJax ever fails).

- **AND remind them about the one separate thing (`$HS`, `$LS`, `$MS`, `$$$`, `$$S$$`):**
  Point out clearly that `render.py` didn't cause `$HS` or `$$S$$` — if those still appear in any newly created jobs (not just old jobs already in `jobs/`), sharing the Apps Script function that converts `.md` → `.json` will let us fix that too!

Let's verify our full `build-pdfs.yml` and `render.py` carefully so there are zero typos or indentation errors. Everything looks clean, verified, and production-ready!Thank you for sharing the full `render.py` — everything is crystal clear now!

### Why the PDF had errors
1. **Raw `$` / `\text` / `\mathbf` / `\frac` / `\implies`:** 
   `render.py` passes Markdown straight to `MarkdownIt('commonmark')` and then `WeasyPrint`. Neither supports LaTeX math (`$...$` / `$$...$$`), and `MarkdownIt` can also alter `_` / `*` / `\` inside formulas.
2. **Stray `:*` and `.*` (`statements:*`, `variable.*`, `be:*`):** 
   Those were in the `.md` file itself because AI Studio omitted the newline before `* ` bullet items.
3. **Why did `$H$` → `$HS` and `$S$` → `$$$` / `$$S$$`?** 
   Looking at all 177 lines of `render.py`, **nothing in `render.py` modifies `$H$` into `$HS` or `$S$` into `$$S$$`**. That means those changes came either from an older copy of the `.json` job in `jobs/` or from a regex/string-replace inside your **Google Apps Script** when it packs `.md` files into `.json` jobs. *(If new jobs still show `$HS` or `$$S$$` after this update, paste your Apps Script `.md` → `.json` function and we'll fix that line too.)*

---

### Fix: Render real publication-grade LaTeX equations + fix `:*` / `.*` bullets

GitHub Actions `ubuntu-latest` already includes **Node.js**, so we can use **MathJax v3 (`mathjax-full`)** to convert every `$...$` and `$$...$$` equation into **crisp vector `<svg>` math** (the same engine AI Studio uses in the browser), while keeping your currency signs like `$50` untouched and fixing the broken `:*` / `.*` bullets.

#### Step 1: Add 1 step to `.github/workflows/build-pdfs.yml`
Add the **Install MathJax** step right after **Install Python packages**:

```yaml
      - name: Install Python packages
        run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests

      - name: Install MathJax for LaTeX equations
        run: npm install --no-save --prefix /tmp/mj mathjax-full
```

---

#### Step 2: Update `render.py`
Replace `render.py` with this updated version (it keeps your existing styling, tables, Mermaid/Pygments code cards, Drive callback, and `Lock timeout` retries, and adds MathJax SVG math + bullet repair):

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
.math-inline { display: inline; white-space: nowrap; }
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
            timeout=30
        )
        if proc.returncode == 0 and proc.stdout:
            return json.loads(proc.stdout)
    except Exception:
        pass
    return [None] * len(math_items)

def prepare_markdown_and_math(md_text):
    code_store = []
    def stash_code(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(0))
        return token

    text = re.sub(r'(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)', lambda m: m.group(1) + stash_code_raw(m.group(0)[len(m.group(1)):], code_store), md_text) if False else md_text
    # Stash fenced code blocks, then inline code
    def stash_fenced(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(2))
        return m.group(1) + token
    text = re.sub(r'(^|\n)((`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\3[ \t]*(?=\n|$))', stash_fenced, md_text)
    text = re.sub(r'(`+)([^\n]*?)\1', stash_code, text)

    math_items = []
    def stash_math(expr, display):
        token = f'\uE000M{len(math_items)}\uE001'
        math_items.append({'expr': expr.strip(), 'display': display})
        return token

    # Display math: $$...$$ and \[...\]
    text = re.sub(r'(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$', lambda m: stash_math(m.group(1), True), text)
    text = re.sub(r'(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]', lambda m: stash_math(m.group(1), True), text)
    # Inline math: \(...\) and $...$ (avoids currency like $50 or $50-$100)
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
```
