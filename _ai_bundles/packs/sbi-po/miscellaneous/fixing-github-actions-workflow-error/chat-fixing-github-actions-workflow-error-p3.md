# Subject Pack: chat-fixing-github-actions-workflow-error (Part 3/13 · Oldest-First)


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 3/13]
<!-- Q-MAP: Q1: 1. Step A: Fix missing-newline bullets (`:* `, `.* `, `).* ` | Q2: 2. Step B: How to extract `$...$` and `$$...$$` cleanly WITH | Q3: 3. Step C: Wait — What happens when `$S$` or `$\mathbf{3S}$` | Q4: 4. Step D: Test EVERY LaTeX construct from `Solving Math Que | Q5: 5. Step E: Look closely at `CSS` and Math SVG sizing in Weas | Q6: 6. Step F: Check `render.py` for how `@@MATH_0@@` interacts  | Q7: 7. Wait — ALSO check the `render.py` bullet fixer with `\uE0 | Q8: 8. WAIT — Let's ALSO check one MORE thing about `$$S$$` and  -->

1. **Step A: Fix missing-newline bullets (`:* `, `.* `, `).* `) BEFORE math extraction** — wait: should we fix missing-newline bullets BEFORE or AFTER protecting code & math?
   **AFTER protecting fenced code blocks (` ```...``` `), inline code (`` `...` ``), and math (`$$...$$`, `$...$`)!** Why?
   - Inside code blocks, `:* ` or `.* ` is code (`foo.* bar`), NOT a bullet!
   - Inside math, `$S^2$:* Tracking` has `:* ` **right after** the closing `$` of `$S^2$` (now placeholder `@@MATH_5@@`), so `@@MATH_5@@:* Tracking` STILL triggers cleanly right after `@@MATH_5@@`!
   - Let's verify that!
     Look at the `.md` file:
     - `Now, track only the coefficient of **$S$**:* $H = ...` → after math placeholder: `**@@MATH_0@@**:* @@MATH_1@@` → `:* ` is right outside `**...**`!
     - `If equations involve terms like $\frac{S}{K}$, $S \times K$, or $S^2$:* Tracking...` → after math placeholder: `or @@MATH_2@@:* Tracking...` → `:* ` is right outside `@@MATH_2@@`!
     - `$3S - 3S = 0$).* In such dense systems...` → after math placeholder: `@@MATH_3@@).* In such dense systems` → `).* ` is right outside `@@MATH_3@@`!
     - `is **$6$**.* In $6S$` → after math placeholder: `is **@@MATH_4@@**.* In @@MATH_5@@` → `.* ` is right outside `**...**`!
     - **Wait:** what if a line in `.md` is `statements:* **I.**`?
       After `:* ` is replaced with `\n\n* ` (the first item in a list needs `\n\n* ` if previous line was a paragraph, and subsequent `.* ` items on the same line need `\n* `!), let's check CommonMark! In **CommonMark** (`MarkdownIt('commonmark')`): Look! In CommonMark, a list CAN interrupt a paragraph with a single `\n* ` (except empty list items or ordered lists starting != 1), **AND** using `\n\n* ` for the first break and `\n* ` for subsequent ones — OR just `\n* ` after a paragraph (wait: if `statements:\n* **I.**` is in CommonMark, let's check! Yes, in CommonMark `text\n* item` starts a `<ul>`, though if the previous line ended with `1.` or something, `\n\n* ` is ALWAYS safe after `:* ` or `.* ` — wait: if you put `\n\n* ` between `item1` and `item2`, CommonMark creates a *loose* list with `<p>` inside `<li>` and slightly larger spacing, whereas `\n* ` creates a *tight* list! So `\n\n* ` if the current line wasn't already a list item, or simply `\n* ` works in CommonMark when the item has non-empty content!). Wait: what if `Now, track only the coefficient of **$S$**:* $H = ...` is followed on the next line by `* $L = ...`? Look at the `.md` file:
       ```markdown
       Now, track only the coefficient of **$S$**:* $H = ...
       * $L = ...
       * $M = ...
       ```
       If `:* ` becomes `\n\n* `, then:
       ```markdown
       Now, track only the coefficient of **$S$**:

       * $H = ...
       * $L = ...
       * $M = ...
       ```
       ALL THREE bullets (`$H`, `$L`, `$M`) join into ONE tight `<ul>` list!! AND what about:
       ```markdown
       In algebra, a **coefficient** is simply the number multiplied by a variable.* In $3S$, the coefficient of $S$ is **$3$**.* In $6S$, the coefficient of $S$ is **$6$**.* In $-3S$, the coefficient of $S$ is **$-3$**.
       ```
       If the FIRST replacement on a non-list line uses `\n\n* ` and subsequent ones on the same paragraph use `\n* `, then ALL THREE bullets (`In $3S$...`, `In $6S$...`, `In $-3S$...`) form ONE clean tight `<ul>` list!! Let's also check: what if a bullet line ALREADY starts with `* ` (like `* If Statement I was ... distinguish between them.* *What to do:*`)? Since the line ALREADY starts with `* `, splitting `.* ` with `\n* ` keeps both bullets in the SAME tight `<ul>` list!

2. **Step B: How to extract `$...$` and `$$...$$` cleanly WITHOUT false positives on currency like `$50` or `$100`!**
   THIS IS SUPER IMPORTANT! In Banking/Quant exams (like SBI Clerk Mains!), currency like `$50` and `$100` can appear in word problems (`He bought 2 shirts for $50 and sold them for $75`)! Let's make sure our LaTeX regex does **NOT** treat `$50 and sold them for $75` as a math block! Check standard Pandoc / KaTeX / MathJax `$...$` rules:
   - **Code blocks & inline code first:** Protect ```` ```...``` ```` (fenced code) and `` `...` `` (inline code) first with placeholders so `$PATH` or `$variable` in code is NEVER treated as LaTeX!
   - **Display math `$$...$$` (and `\[...\]`):**
     `(?<!\\)\$\$(.+?)(?<!\\)\$\$` (`re.DOTALL`) — matches multi-line or single-line `$$...$$`. *(Wait: in the user's `.md` file, notice lines like `$$\text{Average} = S - 6$$ $$\text{Total} (L + M + H) = 3 \times (S - 6) = \mathbf{3S} - 18$$` have TWO `$$...$$` blocks on the same line! Using non-greedy `.+?` matches each separately! And if someone wrote `\[ ... \]`, we can support `(?<!\\)\\\[(.+?)(?<!\\)\\\]` too!)*
   - **Inline math `$...$` (and `\(...\)`):**
     What defines valid Pandoc/AI Studio inline math `$...$` vs currency `$50 ... $75`?
     - Cannot span across blank lines (no `\n\n` inside `$...$`, and usually single-line `[^\n]+?`).
     - Opening `$` must NOT be preceded by `\` (escaped `\$`) or `$` (`$$`), and must NOT be followed by whitespace (`$ 50` is currency, not math!).
     - Closing `$` must NOT be preceded by whitespace (`50 $`), must NOT be preceded by `\` (`\$`), and must NOT be immediately followed by a digit (`$50$5` or `$50` followed by `0`). Wait: what about `$3S$`? `3` is inside, closing `$` is followed by punctuation `,`, `.`, `:`, space, `)`, etc., NOT a digit! What about `$50 and $75`? Opening `$` is followed by `5` and closing `$` is followed by `7`? Wait: in `$50 and $75`, the second `$` is followed by `7` (a digit!) AND preceded by a space (`and `)! Because the closing `$` of `$...$` cannot be preceded by a space (`and `) and cannot be followed by a digit (`75`), `$50 and $75` will **NOT** match as math!!
     - Let's double check: what about `($3S$)` or `**$S$**` or `$3$:` or `$H - L = N - 10$`?
       - `**$S$**`: opening `$` not preceded by `\`, followed by `S` (not space); closing `$` preceded by `S` (not space), followed by `*` (not digit) → **MATCHES!**
       - `$3S$`: opening `$` followed by `3`, closing `$` preceded by `S`, followed by `,`/space → **MATCHES!**
       - `**$3$**`: opening `$` followed by `3`, closing `$` preceded by `3`, followed by `*` → **MATCHES!**
       - `$50 and $75`: at `$50 `, after `and ` there is a space before `$75` so `$75`'s `$` is preceded by space → NOT a closing `$`! Wait: what about `$50 to $75`? Same! What about `costs $50-$75`? Look: in `$50-$75`, `-` is before `$`, and `7` is after `$`! Adding `(?!\d)` after the closing `$` rejects `$50-$75` because `7` follows the closing `$`!
       - What about `$$` empty? Rejected because inner content is non-empty (`[^\s$]` or `(?!\s)...(?<!\s)`).
       - Let's check: single-character `$S$`!
         If inline math is only 1 char (`$S$`, `$L$`, `$H$`, `$3$`): Pattern: `(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)` Wait: test that on `$S$`:
         - `(?<!\\)\$` matches first `$`
         - `(?!\s)` checks `S` is not whitespace
         - `((?:\\\$|[^$\n])+?)` matches `S`
         - `(?<!\s)(?<!\\)` checks `S` is not whitespace or `\`
         - `\$` matches closing `$`
         - `(?!\d)` checks char after closing `$` is not a digit!
         Wait: what if inside `(?:\\\$|[^$\n])+?` there's `\text{a}` ending in `}`? Works! What if it's `$100` (only ONE `$` on the line)? No closing `$`, doesn't match! What if there are TWO currency amounts on one line like `between $50 and $100`? First `$` has no closing `$` before a non-digit because the second `$` is preceded by a space AND followed by `1`! Wait: what if someone writes `I paid $50, and he paid $100`? Still space before second `$` AND digit after second `$` -> doesn't match! What if someone writes `I paid $50 and got $100 back`? Same! What if someone writes `I paid $50. Also $100.`? Same! What if someone writes `$3$`, `$6$`, `$-3$`? Matches! What if someone writes `\$$50$` (an escaped dollar sign followed by math)? `(?<!\\)\$` skips `\$`! (And then in unescaping `\$` outside math, we can turn `\$` into `$`!) Wait: what if `math_expr` is `3S` vs `x \text{ is } 5`? What if a single line has `Price is $50 and tax is $5` where `50` has a typo `$50and$5`? Won't match because `5` is after `$`! Wait: what if `**$S$**` vs `$50 (or $100)`? Space before `$100` and `1` after `$100` -> won't match!

3. **Step C: Wait — What happens when `**$S$**` or `**$\mathbf{3S}$**` is bolded in Markdown (`**$...$**`)?**
   - In `Solving Math Questions Under 30s.md`, notice lines like `**$S$**` or `**$+3S$**` or `**$6S$**`!
   - When we replace `$S$` with `@@MATH_0@@`, the Markdown becomes `**@@MATH_0@@**`!
   - `MarkdownIt` turns `**@@MATH_0@@**` into `<strong>@@MATH_0@@</strong>`.
   - Then `@@MATH_0@@` is replaced by `<span class="math-inline"><svg>...</svg></span>`.
   - Notice: inside `<svg>`, MathJax paths have their own stroke/fill (`currentColor`), so inside `<strong>` it inherits `#0f172a`/`#1e293b` cleanly!
   - Wait: what about **`**Find $H$:**`**?
     It becomes `**Find @@MATH_0@@:**` → `<strong>Find <span class="math-inline"><svg>...</svg></span>:</strong>`! Looks completely natural!

4. **Step D: Test EVERY LaTeX construct from `Solving Math Questions Under 30s.md` through MathJax v3 (`AllPackages`)!**
   Let's check every single one in the user's `.md` file:
   - `\text{Sum}(L + M + H) = 3(S - 6) = \mathbf{3S} - 18` → valid TeX!
   - `H - L = N - 10 \implies L = H - (N - 10)` → `\implies` is in `ams` (included in `AllPackages`)!
   - `\dots` → valid!
   - `\times` → valid!
   - `\frac{S}{K}` → valid!
   - `S^2` → valid!
   - `3S - 6K - N - 23` → valid!
   - What if some future AI Studio chat has a weird broken LaTeX expression that throws a TeX error in MathJax?
     In our tiny Node script, wrap `html.convert(...)` in `try { ... } catch (e) { ... }` per expression! If MathJax ever throws on a bizarre expression (or if `mathjax-full` isn't installed), return `null` so Python falls back cleanly to escaped HTML text instead of crashing the whole PDF build!

5. **Step E: Look closely at `CSS` and Math SVG sizing in WeasyPrint!**
   Wait: MathJax v3 SVG generates `<svg style="vertical-align: -0.566ex;" xmlns="http://www.w3.org/2000/svg" width="12.345ex" height="2.123ex" viewBox="0 -750 5456 938" ...>`! Let's verify how WeasyPrint renders `<svg width="...ex" height="...ex" style="vertical-align: -0.566ex;">`:
   - In CSS, `1ex` is roughly half of `1em` (`~0.5em`, i.e., `x-height`), matching MathJax's font-metric `ex` units!
   - In `.math-display`, wrapping the `<svg>` in `<div class="math-display">...</div>` with:
     ```css
     .math-inline {
       display: inline;
       white-space: nowrap;
     }
     .math-inline svg {
       display: inline;
       overflow: visible;
       max-width: 100%;
     }
     .math-display {
       display: block;
       text-align: center;
       margin: 8px 0 10px;
       overflow-x: visible;
       break-inside: avoid;
     }
     .math-display svg {
       display: inline-block;
       max-width: 100%;
       overflow: visible;
     }
     ```
   - Wait: in `render.py` lines 55–56:
     ```css
     .diagram svg, img { max-width: 100%; max-height: 520px; height: auto; }
     ```
     Notice `.diagram svg` only matches `<svg>` inside `.diagram`, NOT `.math-inline svg` or `.math-display svg`! AND notice `overflow: visible;` ensures accents/superscripts aren't clipped at SVG bounding boxes in WeasyPrint!
   - Wait: what if `math-display` is very wide? `max-width: 100%;` keeps it from overflowing the page width! (Though if `max-width: 100%` shrinks width without `height: auto`, wait: if an SVG has both `width="80ex"` and `height="3ex"` and gets constrained by `max-width: 100%`, `preserveAspectRatio="xMidYMid meet"` is standard in SVG so WeasyPrint scales proportionally inside the box, though setting `max-width: 100%;` on display math is safe.)
   - Wait: what about `<mjx-container>` vs inner `<svg>`?
     In our Node script, `adaptor.innerHTML(node)` returns the `<svg ...>...</svg>` directly (without needing `<mjx-container>` custom tags!). Wait: let's double-check whether `html.convert(texStr, { display: isDisplay })` returns `<mjx-container><svg>...</svg></mjx-container>` so `adaptor.innerHTML(node)` is `<svg ...>...</svg>`! YES! Look at result `1.2.2`: `const node = html.convert(tex, { display }); return adaptor.innerHTML(node);` returns `<svg ...>...</svg>` directly!

6. **Step F: Check `render.py` for how `@@MATH_0@@` interacts with `BeautifulSoup` and `<table>`!**
   Look at `render.py` lines 75–116:
   - `soup = BeautifulSoup(md.render(md_text), 'html.parser')`
   - In `<table>`, `render.py` loops over `cell.find_all(string=True)` to replace `<br>` and measure `len(seg.strip())` for column widths!
   - **Notice how nice our order is:**
     If we keep `@@MATH_0@@` as placeholders during `md.render(...)` and `BeautifulSoup` table calculation, OR substitute `<span class="math-inline">...</span>` **after** `str(soup)` (Wait: if we replace `@@MATH_0@@` *after* `str(soup)`, then `len(seg.strip())` sees `"@@MATH_0@@"` (10 chars) instead of the raw `\mathbf{...}` string — which is actually much closer to the rendered width than 50 chars of LaTeX markup! Even better, we can estimate display width or replace `@@MATH_0@@` right after `str(soup)` so `BeautifulSoup` doesn't waste time parsing thousands of SVG `<path>` tags!).
   - Wait: what if a placeholder string like `@@MATH_0@@` gets wrapped by `MarkdownIt` inside `<strong>`, `<td>`, `<li>`, `<p>`, `<h3>`?
     **WAIT A SECOND — CHECK THIS EDGE CASE!!** Does `MarkdownIt('commonmark')` treat `@@MATH_0@@` as plain text, with NO special Markdown meaning?
     - `@` has NO special meaning in CommonMark!
     - `_` DOES have special meaning in CommonMark (`_0_` could become `<em>0</em>` if there are two underscores like `@@MATH_0@@ ... @@MATH_1@@`!!)!
     **WHOA!! WHAT A CATCH!!** STOP AND TRACE WHAT WOULD HAPPEN IF PLACEHOLDERS WERE `@@MATH_0@@` AND A LINE HAD TWO FORMULAS: `Compare @@MATH_0@@ and @@MATH_1@@`!! In CommonMark, `_0@@ and @@MATH_` would turn into `<em>0@@ and @@MATH</em>`!! That would DESTROY both placeholders!! **THANK GOODNESS WE CAUGHT THAT!!** Use **ZERO underscores, asterisks, brackets, or punctuation** in placeholder tokens — use pure alphanumeric + Unicode private-use sentinel or `XMATHTOKEN0X` / `\uE000MATH0\uE001` (Private Use Area Unicode characters `\uE000` and `\uE001` + uppercase letters + digits: `\uE000M0\uE001`, `\uE000C0\uE001`)! Let's check:
     - Can `\uE000M0\uE001` EVER collide with anything in CommonMark (`*`, `_`, `[`, `]`, `<`, `>`, `\`, `` ` ``, `$`)? **NEVER!**
     - Can `\uE000M0\uE001` EVER be escaped by `html.escape` or `MarkdownIt`? **NEVER!**
     - Can `\uE000M0\uE001` EVER appear naturally in a user's AI Studio chat? **Practically ZERO chance** (and even if it did, only our own generated index keys `0..N-1` are substituted)!
     - Can `BeautifulSoup(..., 'html.parser')` preserve `\uE000M0\uE001` cleanly? **YES!**

7. **Wait — ALSO check the `render.py` bullet fixer with `\uE000M0\uE001`!**
   Let's trace `fix_inline_bullets(text)` on the exact `.md` file the user pasted! After code & math are replaced by `\uE000C0\uE001` and `\uE000M0\uE001`:
   - Line in `.md`:
     `Now, track only the coefficient of **$S$**:* $H = \text{Total} - (L + M) = \mathbf{+3S} + \dots$`
     Becomes:
     `Now, track only the coefficient of **\uE000M3\uE001**:* \uE000M4\uE001`
   - When `fix_inline_bullets` sees `:* ` outside italics:
     Does the line start with `* `? No. Is `in_italic` True? No. So `:* ` becomes `:\n\n* `!
   - Next line:
     `In algebra, a **coefficient** is simply the number multiplied by a variable.* In $3S$, the coefficient of $S$ is **$3$**.* In $6S$, the coefficient of $S$ is **$6$**.* In $-3S$, the coefficient of $S$ is **$-3$**.`
     Becomes:
     ```markdown
     In algebra, a **coefficient** is simply the number multiplied by a variable.

     * In $3S$, the coefficient of $S$ is **$3$**.
     * In $6S$, the coefficient of $S$ is **$6$**.
     * In $-3S$, the coefficient of $S$ is **$-3$**.
     ```
   - Next line:
     `* If Statement I was $(6S - 4K \dots)$ and Statement III was $(6S - 6K \dots)$, tracking only $S$ will not distinguish between them.* *What to do:* You would then need to track a second variable (e.g., track $K$ as well) or solve the full expression.`
     Becomes:
     ```markdown
     * If Statement I was ... will not distinguish between them.
     * *What to do:* You would then need to track a second variable (e.g., track $K$ as well) or solve the full expression.
     ```
     (And `*What to do:*` stays intact as italic *What to do:* because `in_italic` is True at `:*`!)
   - Next line:
     `### Method 2: Complete 30-Second Algebraic Solution`
     `Let the three numbers in ascending order be:* Lowest $= L$`
     Becomes:
     ```markdown
     Let the three numbers in ascending order be:

     * Lowest $= L$
     * Middle $= M$
     * Highest $= H$
     ```
   - Next line:
     `Look at the given statements:* **I.** starts with $3S$ ❌`
     Becomes:
     ```markdown
     Look at the given statements:

     * **I.** starts with $3S$ ❌
     * **II.** starts with $2S$ ❌
     * **III.** starts with **$6S$** *(Only statement III is valid)*
     ```
   - **AND WAIT:** what about `$$\text{Average} = S - 6$$ $$\text{Total} (L + M + H) = 3 \times (S - 6) = \mathbf{3S} - 18$$` (two display math blocks on one line)?
     In CSS, `.math-display` has `display: block;` so each `$$...$$` renders cleanly centered on its own line!
   - **AND WAIT:** what about lines like `### 1. ...` or emoji `👉` / `❌` on Page 1–3?
     Look at Page 1 & 2 of the PDF screenshot:
     - On Page 1: `❌` rendered in color (`Noto Color Emoji`)!
     - On Page 2: `👉` rendered in color!
     - Look at `render.py` line 44:
       `font-family: "Liberation Sans", "DejaVu Sans", "Noto Color Emoji", Arial, sans-serif;`
       That already renders emojis nicely!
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
