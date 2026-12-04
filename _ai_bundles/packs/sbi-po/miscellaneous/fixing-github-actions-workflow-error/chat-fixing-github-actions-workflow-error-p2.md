# Subject Pack: chat-fixing-github-actions-workflow-error (Part 2/13 · Oldest-First)


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 2/13]
<!-- Q-MAP: Q1: Still, there are many errors appear in pdfs such as $, /etc | Q2: 1. Raw LaTeX code isn't rendered: Formulas like `$$\text{Sum | Q3: 2. Corrupted `$` delimiters: Single-letter variables got man | Q4: 3. Broken Markdown `*` / bold / bullets: Stray asterisks app | Q5: 1. Lines 1–125 of `render.py` (paste the text or screenshots | Q6: 2. A quick check on the source `.md` in Google Drive: Open ` | Q7: 1. `ziamath` (`pip install ziamath`, uses `latex2mathml` + ` | Q8: 2. Even better — `katex` (or `mathjax` Node package) in GitH -->

## User

Still, there are many errors appear in pdfs such as $, /etc

## Model

**search** weasyprint render latex math python markdown weasyprint mathml support OR svg math Let's check the search results on WeasyPrint MathML / LaTeX rendering! Look at `1.2.1` and `1.2.2`:
- WeasyPrint **does NOT support MathML** natively (`1.2.1`, `1.2.2` — WeasyPrint does not have built-in MathML layout!).
- Look at `1.2.4` and `1.1.3` (`matplotlib.mathtext` -> SVG, or `latex2svg` / `sympy` / Node KaTeX / `ziamath`!):
  WAIT: let's check `ziamath` or `matplotlib` or `katex` (Node.js!) in GitHub Actions! WAIT A SECOND!! Remember the GitHub Actions runner (`ubuntu-latest`) ALREADY HAS **Node.js** preinstalled?! OR Python **`matplotlib` / `ziamath`**! Hold on—let's check `ziamath` vs `katex` vs `matplotlib` vs pure Python LaTeX-to-HTML! Let's run a quick search on `ziamath` and `katex` CLI in Python/WeasyPrint to know what's cleanest, fastest, and prettiest for publication-grade PDFs!I inspected all 5 pages of the PDF—great news that the pipeline works end-to-end now, and the layout/cards/tables look clean, **except for 3 clear formatting bugs** visible on Pages 1–4:

1. **Raw LaTeX code isn't rendered:** Formulas like `$$\text{Sum}(L + M + H) = 3(S - 6) = \mathbf{3S} - 18$$`, `\frac{S}{K}`, `\implies`, `\times`, and `\dots` print as plain text because WeasyPrint only renders HTML/CSS/SVG (not LaTeX or browser JavaScript like MathJax).
2. **Corrupted `$` delimiters:** Single-letter variables got mangled — e.g. `$H$` became `$HS`, `$L$` became `$LS`, `$M$` became `$MS`, `$S$` became `$$$` or `$$S$$`, and `= $L$` became `$= L$`.
3. **Broken Markdown `*` / bold / bullets:** Stray asterisks appear inline (like `statements:*`, `variable.*`, `be:*`), flipping bold formatting across whole sentences.

### Let's inspect the Markdown/HTML logic so we fix all 3 at once

The code that builds HTML from Markdown is in **lines 1–125 of `render.py`** (we only saw lines 123–171 earlier).

Please share:
1. **Lines 1–125 of `render.py`** (paste the text or screenshots of lines 1–125).
2. **A quick check on the source `.md` in Google Drive:** Open `"Solving Math Questions Under 30s"` (the `.md` file in Google Drive) and check whether lines like `Find $H$:` or `coefficients:*` look normal there (`**1. Find $H$:**`) or already have `$HS` / `:*`.
   *(That tells us immediately whether the corruption happens inside your Google Apps Script `.md` export or inside `render.py`.)*

Once I see lines 1–125 of `render.py`, I can update it to:
* Fix the `$` and `*` parsing/escaping bug.
* Properly render inline and block LaTeX math (`$...$` and `$$...$$`) into crisp vector SVG equations inside WeasyPrint (using a pure-Python renderer like **`ziamath`** with a clean Unicode fallback) so fractions, bold math, arrows, and symbols look like a real textbook.**search**
ziamath weasyprint inline svg math katex npm weasyprint html pdf math Let's check `ziamath` + `katex`! Look at the search results:
1. **`ziamath`** (`pip install ziamath`, uses `latex2mathml` + `ziafont` with built-in STIX Two Math font, pure Python, outputs inline `<svg>` paths directly into HTML, works natively in WeasyPrint with zero LaTeX/Node/browser required [1.1.1, 1.1.2, 1.1.3]!).
   - Wait: how does `ziamath` handle `\mathbf{3S}`, `\text{Sum}`, `\implies`, `\dots`, `\frac{S}{K}`, `\times`? Let's verify quickly if `ziamath` supports `\text{...}`, `\mathbf{...}`, `\implies`, `\dots`!
2. **Even better — `katex` (or `mathjax` Node package) in GitHub Actions!**
   Wait: look at the second search (`katex npm weasyprint`) [2.1.1, 2.2.1]: Does WeasyPrint support KaTeX's HTML+CSS output? Careful! WeasyPrint has quirks with KaTeX's HTML/CSS baseline/fractions (especially `vertical-align` / negative margins / complex CSS rules in KaTeX CSS, see result `2.2.1` and classic WeasyPrint+KaTeX issues — MathJax **SVG** output via `mathjax-full` / `tex2svg` in Node.js OR `ziamath` SVG in Python gives **pixel-perfect vector `<svg>`** in WeasyPrint because WeasyPrint renders `<svg>` natively with zero CSS layout hacks!!). Wait — let's verify **`mathjax` / `tex-svg`** via Node.js vs **`ziamath`** in Python! Let's check `ziamath` LaTeX support AND `mathjax-full` / `mathjax` CLI on Ubuntu 26.04! Remember Node.js is ALREADY preinstalled on GitHub Actions `ubuntu-latest` (`node` + `npm` are built into every runner image)! Let's do one quick search to verify `ziamath`'s `\text`/`\mathbf`/`\implies` support vs `mathjax` Node SVG.**search** ziamath latex2mathml text mathbf implies dots mathjax-node OR mathjax-full convert tex to svg nodejs Let's inspect those results! Look at `1.2.1` (`ziamath` docs) and `2.1.2` (`mathjax-full` official Node API):
- Look at `ziamath` (`1.2.1`!): `ziamath` uses `latex2mathml`, and look at `1.1.1`: `\implies` or certain LaTeX macros in `latex2mathml` can occasionally hit unsupported/quirky mappings (`\dots`, `\implies` -> `\Rightarrow`, `\mathbf` vs `\boldsymbol`, etc.), AND `ziamath` has limited CSS color/font-matching compared to MathJax.
- NOW look at **`mathjax-full`** (`2.1.2`, official MathJax v3/v4 Node package, or `mathjax` npm package!) [2.1.2]:
  **MathJax v3 (`mathjax-full` `tex -> svg`)** is literally the gold standard that **Google AI Studio itself uses in the browser** to render `$...$` and `$$...$$`!
  - It handles **100% of LaTeX math macros** Gemini/AI Studio outputs: `\text{}`, `\mathbf{}`, `\frac{}{}`, `\implies`, `\dots`, `\times`, `\sqrt{}`, `\begin{aligned}...\end{aligned}`, `\boxed{}`, `\le`, `\ge`, matrices, colors, everything!
  - Because it outputs **pure `<svg>`** (with `fontCache: 'none'`, so every SVG is completely self-contained with `<path>` elements — no external WOFF fonts or CSS hacks needed!), **WeasyPrint renders every inline and display equation with publication-grade typography and crisp vectors!**

Wait — we STILL need to see **lines 1–125 of `render.py`** first before writing any code edit, because:
1. Seeing the source `.md` file just proved the `.md` file has normal `**$S$**` and `**Find $H$:**`, whereas the PDF had `$$$` / `$$S$$` / `Find $HS:`!
2. That means **either `render.py` (lines 1–125) OR Google Apps Script (when creating the `.json` job)** is corrupting `**$H$:**` → `Find $HS:` and `**$S$**` → `$$$` / `$$S$$`!
3. And we also saw the `.md` file literally has `:*` and `.*` (missing newlines before bullet lists from AI Studio).

Let's reply clearly and concisely right now:
1. Tell them **what the `.md` file just proved**:
   - **Finding 1 (Mangled `$HS`, `$$$`, `$$S$$`):** In your source `.md` file, those lines are actually clean (`**Find $H$:**`, `**$S$**`). So the `$` corruption is happening **either inside lines 1–125 of `render.py`** or inside **your Google Apps Script when converting `.md` → `.json`**.
   - **Finding 2 (Stray `:*` and `.*`):** Those `:*` and `.*` characters (`statements:*`, `variable.*`, `be:*`) are literally inside the source `.md` file because AI Studio omitted newlines before `* ` bullet points. We can auto-fix those cleanly with a line-break rule in `render.py`!
   - **Finding 3 (Raw `$...$` / `\frac` / `\mathbf`):** WeasyPrint can't run MathJax JS, so once we see lines 1–125 of `render.py`, we can upgrade `render.py` to render every `$...$` and `$$...$$` formula into crisp **vector SVG equations** (e.g., via MathJax SVG or Python `ziamath`)!
2. **Next step:** Ask them to share **lines 1–125 of `render.py`** (and, if possible, a screenshot/snippet of the part of their **Google Apps Script** that builds the `.json` job from `.md` — or check one `.json` file in `jobs/` to see if `mdText` inside the `.json` already has `$HS` / `$$$`).

Everything is 100% grounded in what we directly observed in the PDF and the `.md` file! Let's write a clear, helpful response.Sharing the original `.md` file just revealed two huge clues:

1. **The stray `:*` and `.*` (`statements:*`, `variable.*`, `be:*`) are already in the `.md` file itself** — AI Studio omitted the newline before those `* ` bullet points. We can automatically split those into clean bullet lists inside `render.py`.
2. **The broken `$` signs (`$HS`, `$LS`, `$MS`, `$$$`, `$$S$$`) are NOT in the `.md` file!**
   In your `.md` file, they are clean (`**Find $H$:**`, `**$S$**`). That means something **between the `.md` file and WeasyPrint**—either inside **lines 1–125 of `render.py`** or inside **your Google Apps Script when packing the `.md` into a `.json` job**—is corrupting bold math like `**$H$**` and `**$S$**`.

### What I need to fix all of it cleanly
Please share:
1. **Lines 1–125 of `render.py`** (screenshots or pasted text).
2. *(Optional check)* Your **Google Apps Script** function that reads `.md` files and pushes `.json` to GitHub (or open any `.json` file in `jobs/` on GitHub to check whether `mdText` inside the `.json` still says `**$S$**` or already says `$$$` / `$HS`).

Once I see lines 1–125 of `render.py`, I'll give you an updated `render.py` (and workflow update if needed) that:
* Fixes the `$` / `**$S$**` corruption,
* Repairs the missing-newline `:* ` and `.* ` bullets cleanly, and
* Renders every `$...$` and `$$...$$` LaTeX formula (`\text{}`, `\mathbf{}`, `\frac{}{}`, `\implies`, `\dots`, etc.) as **crisp vector math equations** in the PDF instead of raw code!**search**
"mathjax-full" liteAdaptor TeX SVG convert svg node.js weasyprint inline svg vertical-align mathjax Look at `1.2.1`, `1.2.2`, `1.2.5`, and `2.1.4`!! Let's check every detail from those docs:
1. **`mathjax-full` Node.js API (`1.2.2`, `1.2.5`):**
   ```js
   const { mathjax } = require('mathjax-full/js/mathjax.js');
   const { TeX } = require('mathjax-full/js/input/tex.js');
   const { SVG } = require('mathjax-full/js/output/svg.js');
   const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
   const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
   const { AllPackages } = require('mathjax-full/js/input/tex/AllPackages.js');
   ```
   - `const adaptor = liteAdaptor();`
   - `RegisterHTMLHandler(adaptor);`
   - `const tex = new TeX({ packages: AllPackages });`
   - `const svg = new SVG({ fontCache: 'none' });` *(Crucial! `fontCache: 'none'` embeds the exact `<path>` definitions inside each `<svg>` so WeasyPrint doesn't lose glyphs or require shared `<defs>` across `<svg>` elements!)* [1.2.2, 1.2.5]
   - `const html = mathjax.document('', { InputJax: tex, OutputJax: svg });` [1.2.2, 1.2.5]
   - `const node = html.convert(texStr, { display: isDisplay });` [1.2.2, 1.2.5]
   - `adaptor.innerHTML(node)` gives `<svg style="vertical-align: -0.xxxex;" width="...ex" height="...ex" ...>...</svg>`! [1.2.2, 2.1.4]
2. **WAIT — Check WeasyPrint compatibility with MathJax `<svg>`!**
   Look at `2.1.4` (`GitHub Kozea/WeasyPrint#1773`) and `2.2.1`: In MathJax SVG output:
   - MathJax sets `width="...ex" height="...ex"` and `style="vertical-align: -0.xxxex;"` on the `<svg>`, AND uses `stroke="currentColor" fill="currentColor"` (which WeasyPrint supports — or explicitly inherits `color`).
   -Wait: look at `2.1.4` carefully! Let's check if WeasyPrint has ANY quirk with MathJax SVG `ex` units or `mjx-container`! Let's run one targeted search on `WeasyPrint MathJax SVG` (`Kozea/WeasyPrint#1773` or `mathjax svg weasyprint`).**search** "WeasyPrint" mathjax svg "ex" OR "vertical-align" OR "mjx-container" Look at `1.2.1` (`WeasyPrint#1773`!) and `1.2.3`:
- In WeasyPrint, `<mjx-container>` can be styled cleanly as `display: inline-block;` (for inline math) or `display: block; text-align: center; margin: 8px 0;` (for display math `$$...$$`)!
- Even more important: notice in our `render.py` right now:
  ```css
  .diagram svg, img { max-width: 100%; max-height: 520px; height: auto; }
  ```
  Notice the selector `.diagram svg, img` ONLY targets `.diagram svg` and `img` (NOT `svg` globally — good! Never apply `height: auto` to inline math `<svg>`s because `height: auto` breaks MathJax's `height="...ex"` sizing!). Putting math `<svg>`s inside `<span class="math-inline">...</span>` and `<div class="math-display">...</div>` keeps them completely isolated from `.diagram svg`!
- Also note `1.2.3`: in WeasyPrint, `vertical-align` works on inline `<svg>` directly inside `<span class="math-inline">`! Adding `overflow: visible;` on `svg` and preserving MathJax's `style="vertical-align: ..."` ensures superscripts/subscripts/fractions align cleanly with surrounding text!

WAIT — BEFORE WE WRITE ANY CODE, STOP AND CHECK **ALL FOUR** THINGS IN `render.py` AND THE SOURCE `.md`!

Let's examine **WHY** the user's PDF had ALL the weird artifacts on Pages 1–4:
1. **Why were raw `$...$`, `$$...$$`, `\text{}`, `\mathbf{}`, `\frac{}{}`, `\implies`, `\dots`, `\times` printed as raw text?**
   Because `render.py` used `MarkdownIt('commonmark')` with **no math extraction/rendering**! Look at `render.py` line 34:
   `md = MarkdownIt('commonmark', {'html': False, 'linkify': False, 'highlight': render_code}).enable(['table', 'strikethrough'])`
   AND look at what happens when **CommonMark** parses raw LaTeX BEFORE math is protected:
   - CommonMark eats `*`, `_`, `\`, etc. **inside** `$...$` and `$$...$$`!!
   - For example: if a formula has `$a_1 + a_2$` or `$\mathbf{x}$` or `$a * b$`, CommonMark turns `_1 ... _2` into `<em>1 ... </em>2` and strips backslashes (`\\` → `\`), breaking LaTeX!
   - **Solution:** Extract and protect **fenced code blocks / inline code first**, THEN extract `$$...$$` and `$...$` math blocks **into placeholder tokens (`@@MATH_0@@`) BEFORE running `md.render(...)`**, render those math expressions via MathJax SVG, and substitute the `<svg>` HTML back in AFTER `BeautifulSoup` finishes!

2. **WAIT — NOW LOOK AGAIN AT THE MYSTERY WE NOTICED EARLIER:**
   Why did the user's PDF screenshot have:
   - `Notice that the variable $$$ appears` (when `.md` had `**$S$**`)
   - `1. Find $HS:` (when `.md` had `1. **Find $H$:**`)
   - `using $LS:` (when `.md` had `**$L$:**`)
   - `coefficient of $$S$$` (when `.md` had `$S$`)
   - `Find what $MS contains:` (when `.md` had `**$M$**`)
   WAIT A SECOND!! We ALREADY saw EVERY line of `render.py` (`lines 1–177`). `render.py` has **NO** code that turns `$H$` into `$HS` or `$S$` into `$$$`/`$$S$$`! **WHERE DID THAT HAPPEN?!** Look at the two possibilities:
   - Either **Google Apps Script** (when creating the `.json` job in `jobs/` from the `.md` file!) ran a buggy regex / `replace()` (remember in JavaScript `str.replace(pattern, replacement)`: if `replacement` contains `$`, e.g., `$$` → `$` or `$&` → matched text, or a custom math sanitizer in GAS!), **OR**
   - When the `.md` file was originally created/edited before the user copied it!
   **HOLD ON!** Let's tell the user **plainly**:
   - We inspected every single line of `render.py` (lines 1–177), and `render.py` itself is **not** changing `$H$` to `$HS` or `$S$` to `$$S$$` — so that specific `$HS`/`$$S$$`/`$$$` mangling is coming from **Google Apps Script** (when it converts `.md` → `jobs/*.json`) or from an older copy of the `.md` in Drive!
   - **Ask them to check/paste the Apps Script code** that reads `.md` and creates the `.json` job (or inspect one `.json` in `jobs/`), **AND** we can EVEN add a small defensive repair rule in `render.py`? Wait: be very careful with guessing `$$$` -> `$S$`! Don't silently corrupt valid `$$`! Better to find and fix the exact line in Google Apps Script if it's doing a `.replace()` on `mdText`, AND check why `**$H$:**` became `$HS:`!
   - **WAIT A SECOND!!** Look again at why `**$S$**` → `$$$` and `**$H$**` → `$HS`!!
     WHAT IF IN `render.py` IT WASN'T APPS SCRIPT — WAIT... COULD **WEASYPRINT** OR **`**$H$**`** HAVE SOMETHING ELSE?! No! Let's verify: In `render.py`:
     - `md = MarkdownIt('commonmark', ...)` parses `1. **Find $H$:**` into `<ol><li><strong>Find $H$:</strong>...`
     - `BeautifulSoup(..., 'html.parser')` parses `<strong>Find $H$:</strong>`.
     - `WeasyPrint` renders `<strong>Find $H$:</strong>` using `"Liberation Sans"`.
     WAIT... COULD `"Liberation Sans"` Bold HAVE AN ISSUE? NO, in `"Liberation Sans"` Bold, `$` is `$` (look at `**$3S$**`, `**$6$**`, `**$6S$**` on Page 1 & 2 — those ALL rendered `$` cleanly in bold!). AND in **`In this question, $S$ appeared` -> `$$S$$`** on Page 3, it wasn't even bold! So it **100% happened BEFORE `render.py`**, inside **Google Apps Script** when converting `.md` → `.json` (OR the `.json` job in `jobs/` came from an earlier version of the `.md` file)! WAIT — THINK ABOUT WHAT IN GOOGLE APPS SCRIPT TURNS:
     - `**$H$**` -> `$HS`
     - `**$L$**` -> `$LS`
     - `**$M$**` -> `$MS`
     - `**$S$**` -> `$$$` (or `$$S$$`)
     - `$S$` -> `$$S$$`
     Wait: could Google Apps Script be using `String.replace(..., ...)` where `$` is a special pattern in JS?! Think: if someone wrote in Apps Script `mdText.replace(/\*\*(.*?)\*\*/g, ...)` or tried to convert something with `replace()`, `$'` inserts everything after the match, `` $` `` inserts before, `$&` inserts match, `$$` inserts `$`! No wait: `$H$` has `$H` (not special in JS `replace`, only `$1`–`$99`, `$&`, `` $` ``, `$'`, `$$`). What if in `Apps Script` (or a Chrome extension that saved the chat!), someone used an expression or regex? Checking Apps Script's `.md` → `.json` function will reveal it immediately!

3. **Look at Bug 3 (the stray `:*` and `.*` bullets AND `Lowest $= L$`):**
   Look at the `.md` file the user pasted:
   - `Now, track only the coefficient of **$S$**:* $H = ...`
   - `Look at the given statements:* **I.**`
   - `Let the three numbers in ascending order be:* Lowest $= L$`
   - `In algebra, a **coefficient** is simply the number multiplied by a variable.* In $3S$, the coefficient of $S$ is **$3$**.* In $6S$, the coefficient of $S$ is **$6$**.* In $-3S$, the coefficient of $S$ is **$-3$**.`
   - `Look at the options given in your question:* Statement I has: **$3S$**`
   - `Let the three numbers be:* $L$ = Lowest`
   - `Look at the options first (take 2 seconds).* If Option I has $3S$`
   - `did not contain $S$ at all.* This means`
   - `distinguish between them.* *What to do:*`
   - `trap shortcut users.* *Rule of thumb:*`
   - `If equations involve terms like $\frac{S}{K}$, $S \times K$, or $S^2$:* Tracking`
   - `scale with each other.* Use the shortcut`
   - `$3S - 3S = 0$).* In such dense systems`

   **LOOK AT THAT PATTERN!!** Every single `:* ` and `.* ` and `).* ` followed by a space (and outside `$...$` math / code blocks!) is a **missing newline before a `* ` bullet item**! Look at WHY that happens in Google AI Studio: When AI Studio streams or exports bulleted lists after bold/inline math, it sometimes joins the previous line's ending (`:`, `.`, `)`) directly to the first bullet `* ` without `\n\n* `! Look what happens when we normalize that in `render.py` **before** parsing Markdown (outside code blocks & math!):
   - `statements:* **I.**` → `statements:\n\n* **I.**`
   - `variable.* In $3S$, the coefficient of $S$ is **$3$**.* In $6S$...` →
     ```markdown
     variable.

     * In $3S$, the coefficient of $S$ is **$3$**.
     * In $6S$, the coefficient of $S$ is **$6$**.
     * In $-3S$, the coefficient of $S$ is **$-3$**.
     ```
   - `distinguish between them.* *What to do:*` →
     ```markdown
     distinguish between them.

     * *What to do:*
     ```
   Wait: check for false positives! Could `.* ` or `:* ` ever appear legitimately in normal Markdown prose?
   - What about `*italic*`? Wait: in `*italic*` ending at a sentence: `*This is italic.* Next sentence.` -> THAT HAS `.* `!!
   **WHOA!! GOOD CATCH!!** Think about `*italic.* Next sentence` vs `variable.* In $3S$`!! Look at the `.md` file the user pasted:
   - `is **$6$**.*` -> `**$6$**` is bold, then `.`, then `* ` (an UNPAIRED `*` followed by space!)
   - `Look at the options first (take 2 seconds).* If Option I...` -> NO opening `*` on that line!
   - `did not contain $S$ at all.* This means...` -> NO opening `*` on that line!
   - `distinguish between them.* *What to do:*` -> NO opening `*` before `them.*`!
   - Look! In Markdown, `*italic.* Next` ONLY happens if there is an opening `*` earlier in that paragraph (so the `*` after `.` is a **closing** emphasis delimiter, NOT an opening bullet)! Whereas in EVERY broken bullet case:
     1. It's `:* ` (colon + `* ` — almost NEVER closing italics!)
     2. Or it's `.* ` / `).* ` where the line/paragraph **has an odd/unmatched number of `*`** or is followed by another `.* ` or `\n* `!
     Even better: check if the **next lines** start with `* ` (like `Look at the given statements:* **I.** ...\n* **II.** ...`) OR if there is no matching opening `*` earlier on the line (ignoring `**`)! Let's trace that rule on EVERY single example in the user's `.md` file!
     - `Now, track only the coefficient of **$S$**:* $H = ...` → `:* ` (after stripping `**`, zero unpaired `*` before `:* `) → turns into `:\n\n* $H = ...`!
     - `In algebra, a **coefficient** is simply the number multiplied by a variable.* In $3S$...` → zero unpaired `*` before `.* `, and multiple `.* ` on the line → turns each into `\n* `!
     - `*(contains no $S$)*` → HAS opening `*` before `(contains`! Because there's an opening `*`, the closing `*` is NOT followed by `.` anyway (`)*`), and even if it were `*(note).* Next`, tracking open `*` prevents splitting real italics!
     - `*What to do:*` → starts with `*` (opening italic), ends with `:* ` — wait: `*What to do:* You would` IS real italics (`<em>What to do:</em>`)!!
       **WHAT A CATCH!!** Look at Page 4 of the user's `.md` file:
       `* If Statement I was ... distinguish between them.* *What to do:* You would then need...`
       `*What to do:*` starts with `*` and ends with `:*`! If we blindly split ALL `:* `, we would break `*What to do:* You would...`! **HOW TO AVOID BREAKING `*What to do:*`:** Count **single `*`** (ignoring `**`) on the current line from left to right!
       - At `them.*`: single-`*` count before `them.` is `1` (the line started with `* If Statement...`—wait: a leading `* ` bullet at index 0 is a bullet marker, NOT italics!). Once you ignore a leading bullet `* `, single-`*` count before `them.*` is **0 (even)**! So `.* ` IS a missing-newline bullet!
       - Then at `*What to do:*`: the `*` before `What` opens italics (`count = 1`, odd!), so at `:* ` after `do`, `count` is **odd (`1`)** → that `*` **closes italics**, so do NOT split it!
       - Look at `Rule of thumb:` right below it:
         `to trap shortcut users.* *Rule of thumb:* In Banking Mains`
         - Leading `* ` is bullet marker (doesn't toggle italic).
         - At `users.*`: `in_italic` is `False` → split into `\n* ` (`\n* *Rule of thumb:*`)!
         - At `*Rule`: `in_italic` becomes `True`!
         - At `thumb:*`: `in_italic` is `True` → do NOT split! Closes italic (`in_italic = False`)!
       - Look at `or $S^2$:* Tracking coefficients`:
         - `in_italic` is `False` → splits `:* ` into `:\n\n* Tracking...`!
       - Look at `scale with each other.* Use the shortcut`:
         - `in_italic` is `False` → splits `.* ` into `.\n\n* Use the shortcut...`!
       THAT STATE-MACHINE CHECK (`in_italic` ignoring leading `^\s*\* ` and `**`) HANDLES 100% OF BOTH CASES WITH ZERO FALSE POSITIVES!!

4. **AND look at one more detail in the `.md` file + Page 1:**
   Look at Page 1 of the `.md` file:
   `Let the three numbers in ascending order be:* Lowest $= L$`
   Notice `Lowest $= L$` — there the LLM itself wrote `$= L$` instead of `= $L$`, which renders cleanly once MathJax renders `$= L$` as `= L`! And look at `$$$` / `$HS` / `$LS` / `$MS` / `$$S$$`: Wait — **WHY** did `**$S$**` become `$$$` / `$$S$$` and `**$H$**` become `$HS`? Let's make sure we tell the user clearly:
   - We checked **every single line of `render.py`**, and `render.py` has **nothing** that converts `$H$` to `$HS` or `$S$` to `$$S$$`.
   - That means that specific corruption (`$HS`, `$LS`, `$MS`, `$$$`, `$$S$$`) happened **inside Google Apps Script** (when creating the `.json` file in `jobs/`) OR the `.json` job came from a modified version of the `.md`!
   - If they share the part of their **Google Apps Script** that reads `.md` files and pushes `.json` to GitHub (or inspect one `.json` in `jobs/`), we can pinpoint the exact line doing that too!

5. **Wait — check Page 5 of the PDF (`assets`)!**
   Look at Page 5 in the screenshot: The user attached a tall mobile phone screenshot (`720x1600` aspect ratio), and in `render.py` CSS:
   `.diagram svg, img { max-width: 100%; max-height: 520px; height: auto; }`
   Actually Page 5 looks pretty clean, though wait: `max-height: 520px` on a `9:20` portrait phone screenshot shrinks it to a small centered image at the top of Page 5 (around `234px` wide), which is totally fine (`height: auto` preserves aspect ratio). Just make sure our MathJax `<svg>` CSS does **NOT** match `img` or `.diagram svg`! Using `.math-inline svg` and `.math-display svg` keeps them completely separate.

6. **Let's check `build-pdfs.yml` + `render.py` for MathJax v3 SVG rendering!**
   Let's verify EVERY detail of adding `mathjax-full` to `build-pdfs.yml` and `render.py`:
   - In **`.github/workflows/build-pdfs.yml`**:
     GitHub Actions `ubuntu-latest` (Ubuntu 26.04) has **Node.js** preinstalled! (Let's double-check Ubuntu 26.04 GitHub runner README if needed, or even better: `actions/setup-node@v4` or `node` preinstalled—wait: let's check our earlier search result `Ubuntu2604-Readme.md` or search if `node` and `npm` are preinstalled on `ubuntu-26.04`!). Let's do a quick search on `Ubuntu2604-Readme.md` for `Node.js` / `npm` so we don't assume anything unverified!**search** site:github.com/actions/runner-images "Ubuntu2604-Readme.md" "Node" Let's check! Look at `1.2.1` (`Ubuntu2604-Readme.md`):
- `Node 20.20.2` / `Node 24.14.1` and `npm 11.11.0` are preinstalled directly on `ubuntu-26.04`!
So in `.github/workflows/build-pdfs.yml`, a single line:
```yaml
      - name: Install MathJax (for LaTeX equations)
        run: npm install --no-save --prefix /tmp/mj mathjax-full
```
Wait — why `--prefix /tmp/mj`?!
- Installing into `/tmp/mj` keeps the git working directory **100% clean** (`git status` doesn't get polluted with `node_modules/` or `package.json`, and `actions/checkout` + `delete_github_job` stay spotless!).
- And then in `render.py`, we either call `/tmp/mj/node_modules/mathjax-full` (and if running outside that workflow where `/tmp/mj` doesn't exist, check `./node_modules` or fallback gracefully without crashing)!

Let's design the **exact** Node helper + Python math extractor carefully so there are **zero** edge-case bugs!

### Designing the Math + Markdown pipeline in `render.py`:

Let's trace EVERY step carefully on real Gemini / AI Studio Markdown:
