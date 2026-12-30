# Subject Pack: c-ai-knowledg-f37c-bdb1 (Part 36/42 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 36/42]
<!-- Q-MAP: #1: [Image attached] How can I use my dashboard page… | Q2: How to Use Each of the 5 Tabs | Q1: Tag/folder chats in Drive: Move or save key study… | #7: How can I manage appending [KB] to Google drive… | Q2: Only Promote High-Signal Chats (~15–25/day, Not All… | Q4: Batch Moves & Never Tag Active Chats Mid-Session | Q6: Keep `kb/` Static Reference Books Out of Drive `KB/ | Q1: Official GitHub Limits | #17: Practical Rule of Thumb for `ai-kb | Q1: What to Do With Each File Type (`.json` vs `.md` vs… | #21: Quick Summary Rule | Q2: Never put `[KB]` on a folder AND its files—either… | Q1: `Untitled.gs` has a 15-minute idle + 4-hour batch… | Q1: New or Short Topic Chats→Append `[KB]` at the… | Q3: One Exception: Keep `[core]` On Permanently | Q1: Study all day inside `Google AI Studio/ /` (no… | Q3: Wait for the automatic 4h sync (or tap…→1 Git commit, 1… | Q1: What Breaks Right Now on a 1M-Token Chat | Q2: `Untitled.gs` `15 MB` raw JSON ceiling… | Q2: How to Handle 1M-Token Threads Cleanly (2-Part… | Q2: `semantic.py` embeds per segment (the same way it… -->

## User

*[Image attached]*

How can I use my dashboard page effectively?

---

## Model

Your dashboard is live and clean (`26 packs`, `4 semantic clusters`, `258d` to Prelims). Here is the fastest daily workflow for getting the most out of every button and tab on that screen:

---

### 1. The 4 Top Quick Buttons (Start Any AI Studio Chat in 1 Tap)
* **Daily Study / Mock Review (`Copy Core + Recent`):** Your default opener. Loads `hot-core.md` (Mentor Profile, `Due Today` spaced-repetition queue, Mistake Radar, Mock Scoreboard, Semantic Synthesis) + `hot-recent.md` (last 14 days' summaries). Paste into Turn 1 when starting a Maths, Reasoning, English, or mock-analysis session.
* **Quick Question (`Copy Core Only`):** Use when you only want your profile + mistake radar without the 14-day recent digest.
* **Search Across Everything (`Copy llms.txt (2-Level)`):** Starts a 2-turn discovery loop—AI reads the master index first, picks the right Topic Index (`llms-*.txt`) or Semantic Cluster, and then loads only the `1–8` exact packs needed.
* **Unsure Which Folder (`Copy llms-semantic.txt`):** Best when a topic spans multiple folders (or landed in `miscellaneous`)—routes by concept clusters and flags duplicate files.

---

### 2. How to Use Each of the 5 Tabs

#### `📚 Subject Packs` (Deep Study & Exact Reference)
* **Fastest overview (`Distilled` cards):** Copy **`Distilled (All)`** or **`Distilled: English`** (`1 URL`) whenever you want high-density summaries of multiple chats without burning context on raw transcripts.
* **Cross-linked deep dive (`+Links` button):** On smaller packs (`<= 20` URLs), tapping **`+Links`** copies that pack **plus** its top semantically related cross-folder packs in one tap.
* **Huge packs (`> 20` URLs):** The button automatically switches to **`Copy Index`** so you stay under AI Studio's 20-URL cap (or expand the card → **`Batch P1–P20`** to step through manually).
* **Custom Mix (`+` button):** Tap **`+`** on 2–3 packs across different subjects; the bottom bar tracks **`X / 20 URLs`** so you never overshoot before tapping **`Copy Mix`**.

#### `🧠 Semantic Clusters` (Cross-Folder Thinking)
* Groups related notes across folders into `4` (and growing) unified concept packs (`<= 32 KB` each).
* Tap **`Copy Cluster`** for a crisp combined digest, or **`+Source Packs`** to bundle the cluster digest alongside its full source packs.

#### `🔎 Semantic Search` (Find Any Specific Concept or Error)
* Search `"adjectives"`, `"Oliveboard"`, `"ratio"`, `"doPost"`, etc., across all indexed files.
* Tap **`Copy + Related`** on any result to grab that document along with its top semantic neighbor URLs across folders.

#### `🎯 Journey & Mistakes` (Your SBI PO 2027 Tracker)
* Check your **`258d` Prelims / Mains countdown**, recurring weak topics, and Oliveboard / PracticeMock / Guidely / Smartkeeda scores.
* **Routine:** Before a practice block, check your top weak topics here → tap **`Copy Core + Recent`** → paste into AI Studio and ask: *"Give me a 10-question timed Mains drill targeting my `Due Today` and top Mistake Radar topics."*

#### `🎙️ Audio & Interview` (Daily 5-Minute Speaking + Commute Audio)
* **Commute listening:** Play the daily **2-speaker MP3 briefings** (`Daily Study & Mistake Briefing` & `SBI PO Initiation & Interview Drill`) directly on your phone.
* **Fix conversation initiation freeze (5 min/day):**
  1. Leave **`🗣️ Conversation Initiation Mode`** ON.
  2. Tap **`▶ 3-2-1 Start Speaking`** and try to start talking before **`2.0s`** (track your **Avg Start Delay** dropping over time).
  3. Peek **`Show Framework`** (`O-B-Q` or `P-R-E-P`) only if stuck, then tap **`1–5`** confidence to keep your **Daily Streak** alive.
  4. Toggle **`🤖 Browser-Only Live AI Coach`** ON whenever you want `gemini-3.8-flash` feedback on filler words/openers or `gemini-3.8-live` voice roleplay (your key stays only in browser `localStorage`), and tap **`Copy [TRACK] Log`** occasionally to save speaking stats into a KB chat.

---

### Two Quick Setup Habits to Light Up `Maths (0)` & `Reasoning (0)`
1. **Tag/folder chats in Drive:** Move or save key study chats under **`Google AI Studio/KB/Maths`**, **`Reasoning`**, **`English`**, and **`General Awareness`** (or put `[kb]` on important files) so those `0` tabs populate automatically.
2. **Keep `core/Mentor Profile.md` in System Instructions:** That `[TRACK | ...]` tag rule is what feeds **`🎯 Journey & Mistakes`**, **`Due Today`**, and your **Daily Audio Briefing** automatically.

---

## User

How can I manage appending [KB] to Google drive folders to optimise GitHub pushes given the compute and storage constraints?

---

## Model

Your `Untitled.gs`, `build-kb.py`, and `build-kb.yml` already have strong batching built in—so **how you organize `[KB]` in Google Drive** directly controls how many GitHub pushes fire, how many Gemini `20 RPD` distillation calls run, and how fast `_site/` grows toward GitHub Pages' `1 GB` cap.

Here is the optimal way to manage `[KB]` folders and file tags given your exact code:

---

### 1. Don't Put `[KB]` on Your Main `Google AI Studio/` Folder
In your `Untitled.gs` (`resolveKbTarget_` and `collectCandidateFiles_`):
* Any folder named `KB` or tagged `[KB]` sets `isKbFolder = true`, which **syncs every file inside it** to `ai-kb` and makes Apps Script run a full `folder.getFiles()` sweep on that folder every trigger.
* **Best setup — 3 Drive tiers:**
  1. **`Google AI Studio/` (Untagged default):** All 70–80 daily chats land here first. Drive still builds clean `.md` (`AI Studio Markdown`) and `WeasyPrint` PDFs (`AI Studio PDF`), using **0 GitHub `ai-kb` pushes, 0 Pages storage, and 0 `distill.py` calls**.
  2. **`Google AI Studio/KB/` (Single curated parent folder):** Put flat subject folders directly inside `KB/` (`Maths`, `Reasoning`, `English`, `General Awareness`, `Core`, `Miscellaneous`). You **do not** need `[KB]` on the subfolder names once they are inside `KB/`.
  3. **File-level `[kb]` / `[core]` tags:** If a chat lives outside `KB/` (or you want to keep a mixed folder clean), append `[kb]` or `[core]` only to **individual valuable chat filenames** instead of tagging the whole folder.

---

### 2. Only Promote High-Signal Chats (~15–25/day, Not All 80)
Every `15 KB` chat synced to `chats/` duplicates across `chats/`, `_ai_bundles/packs/`, and `_ai_bundles/cold/` (`~3x` repo weight—or `4x` if inside nested sub-folders):
* **Keep throwaway/scratch chats out of `KB/`:** Only move or tag `[kb]` for chats worth remembering (solved Mains DI/puzzles, error/mock reviews with `[TRACK]` tags, grammar rules, key architecture notes).
* **Math at ~20 curated chats/day:**
  * Over 300 days to SBI PO Mains ≈ `6,000` files (`~90 MB` raw, `~250 MB` `_site/`—comfortably below Pages' `1 GB` cap and ~2,000 files/dir).
  * In `distill.py` (10 chats/call), 20 chats/day = **only `2` `gemini-4-hydrogen` calls/day** (well inside `20 RPD`).

---

### 3. Keep `KB/` Folders Flat (1 Level Deep) Unless Necessary
Look at `build-kb.py`:
* `KB/Maths/Ratio.md` → `chats/maths/Ratio.md` → creates **1 pack** (`maths-pN`) + `cold-maths`.
* `KB/Maths/DI/Ratio.md` (nested sub-folder) → `chats/maths/di/Ratio.md` → creates **both** `maths-pN` **and** `maths-di-pN` (doubling pack files and pushing `_ai_bundles/packs/` toward GitHub's `3,000`-file directory threshold twice as fast).
* **Rule:** Keep `KB/<Subject>/` flat (`1` level under `KB/`) unless a subtopic genuinely needs its own standalone `Copy` pack in `index.html`.

---

### 4. Batch Moves & Never Tag Active Chats Mid-Session
* **`Untitled.gs` coalesces automatically:** `KB_IDLE_MINUTES: 15`, `KB_BATCH_HOURS: 4`, and `KB_MAX_BATCH_FILES: 25` combine up to **25 updated files into 1 single Git Tree commit** every 4 hours.
* **Best habit:** Finish your study chats first; move/tag `[kb]` once at the end of a block (or evening). That avoids pushing half-finished chats that get edited and re-distilled 3 times in one afternoon.
* **Bulk-adding >25 old files?** If you move a folder of 80 old chats into `KB/` and tap `flushKbSyncNow()`, `drainAllKb: true` creates 4 commits (`25 + 25 + 25 + 5`), and `build-kb.yml`'s `concurrency: group: "build-and-pages"` keeps 1 running + 1 pending—so intermediate runs collapse automatically without burning redundant `distill.py` cycles.

---

### 5. Use an `Archive/` Folder Outside `KB/` as Your Storage Valve
* `Untitled.gs` (`clearedKbIds`) tracks `kbByFolder` and **automatically deletes files from `ai-kb`** if you move them **out** of `KB/` (or remove `[kb]` from the filename).
* When old monthly Current Affairs chats or superseded routing chats pile up, move them from `KB/...` into **`Google AI Studio/Archive/`** (outside `KB/`).
* Your original Drive JSON, Drive `.md`, and Drive PDF stay safe in Drive, while `ai-kb` auto-prunes the file from `chats/`, `distilled/`, `embeddings.json`, and `_ai_bundles/` on the next sync.

---

### 6. Keep `kb/` Static Reference Books Out of Drive `KB/`
* Large static compendiums (like multi-chapter GK/Banking books) belong directly in GitHub's `kb/` directory—committed **once**, never re-swept by Apps Script's hourly `isKbFolder` scan, and excluded from `distill.py` API calls.

---

## User

GitHub file directory constraints

---

## Model

Here are GitHub's official **file, directory, repository, and Pages constraints** (from GitHub Docs as of 2026), mapped directly onto your `ai-kb` and `AI-Studio-pdf-worker` folders:

---

### 1. Official GitHub Limits

#### Files & Pushes
* **Hard single-file push limit:** **`100 MiB`** (`git push` is rejected if any file in the push or history exceeds 100 MiB) ``.
* **Single-file warning:** **`50 MiB`** (triggers a Git warning on push) ``.
* **Browser web upload limit:** **`25 MiB`** per file via GitHub's web UI ``.
* **Single `git push` size limit:** **`2 GiB`** total across a single push ``.

#### Directories, Paths & Repo Size
* **Directory width (files in ONE folder):** **`3,000` entries in a single directory** ``. Beyond 3,000 entries (especially frequently modified ones), Git tree maintenance slows down and degrades basic Git operations ``.
* **Max file path length:** **`4,096` characters** on GitHub/Linux `` *(note: local Windows clones still hit the `260`-char `MAX_PATH` unless `core.longpaths = true` is set)*.
* **Total repository size:** Recommended **`< 1 GB`** (strongly **`< 5 GB`**; soft warning starts around `5 GB` and hard on-disk caps apply above `10–100 GB`) ``.
* **Total refs (branches/tags):** **`50,000`** ``.

#### GitHub Pages (`_site/`)
* **Published site size cap:** **`1 GB`** hard limit ``.
* **Deployment timeout:** **`10 minutes`** per Pages deploy ``.
* **Soft build frequency limit:** **`10 builds / hour`** ``.
* **Soft bandwidth limit:** **`100 GB / month`** ``.

---

### 2. How Each Constraint Affects Your Specific Directories

| Path in Your Repo | Closest Limit | When You'd Hit It | How You Stay Safe |
| --- | --- | --- | --- |
| **`_ai_bundles/packs/`** | **`3,000` files in 1 folder** `` | `~3,000` pack files (≈ `100 MB` of packs, or sooner if nested folders create sub-packs) | Keep `KB/<Subject>/` flat (`1` level) and only tag high-signal chats `[kb]`. If it ever crosses ~2,000 files, shard into `_ai_bundles/packs/<subject>/...`. |
| **`_ai_bundles/cold/`** | **`3,000` files in 1 folder** + **`.git` bloat** `` | Same `3,000`-file directory cap, plus content-hashed `cold-*.{hash}.md` filenames leave old blobs in Git history | Shard by `<group>/` if needed later, and run a **monthly `Squash Git History` workflow** on `ai-kb` once `.git` passes ~300–500 MB. |
| **`chats/miscellaneous/`** (or any single Drive subject folder) | **`3,000` files in 1 folder** `` | Dumping `3,000+` chats into a single folder like `miscellaneous` | Split by subject (`Maths`, `Reasoning`, `English`, `General Awareness`)—and if one subject grows huge over time, split by year (e.g., `Maths-2027`). |
| **`tracker/embeddings.json`** | **`50 MiB` warning / `100 MiB` hard block** `` | At `~2.1 KB` per embedded unit (`float16` base64), `50 MiB` ≈ `~24,000` units; `100 MiB` ≈ `~48,000` units | Safe for ~2+ years; later shard by year (`embeddings-2027.json`). |
| **`_ai_bundles/audio/`** | **`1 GB` Pages / `< 1 GB` repo** `` `` | Would hit `~800 MB/year` if unpruned | **Already solved:** `audio.py` prunes MP3s older than 7 days (`~15 MB` steady state). |
| **`_site/` (Pages Deploy)** | **`1 GB` site / `10 builds/hr`** `` | `~10,000–15,000` full chats across `packs/` + `cold/` | Curated `[kb]` tagging + moving stale chats to `Drive/Archive` + `KB_BATCH_HOURS: 4` (keeps builds well under `10/hr`). |
| **`AI-Studio-pdf-worker/jobs/`** | **`.git` history bloat** `` | Queued JSONs with base64 assets leave heavy blobs after deletion | **Already solved** by your weekly `Squash Git History` workflow (and `jobs/` only holds pending files, `<= 10` at a time). |

### Practical Rule of Thumb for `ai-kb`
As long as you keep **every single folder under ~`2,000` files**, **`tracker/embeddings.json` under `40 MB`**, **`_site/` under `700 MB`**, and **squash `.git` history in `ai-kb` every 1–3 months**, you will stay comfortably clear of every GitHub file, directory, and Pages ceiling through SBI PO 2027.

---

## User

I have .JSON, .md, and .pdf topic-wise chat files in Google drive. I am confused about which files are moved to subject folder and which files/folders should be appended with [KB]

---

## Model

The confusion usually comes from having three copies of the same chat (`.json`, `.md`, `.pdf`). Here is the exact rule based on what your `Untitled.gs` code actually scans:

---

### 1. What to Do With Each File Type (`.json` vs `.md` vs `.pdf`)

| File Type | Where It Belongs | Move to Subject Folder / Tag `[KB]`? | Why (Per Your `Untitled.gs`) |
| --- | --- | --- | --- |
| **`.json` / AI Studio prompt files** *(no extension or `.json`)* | `Google AI Studio/` (and its subject subfolders) | **YES — Move & tag ONLY these** | **Master source of truth.** Moving/tagging one `.json` chat automatically updates its `.md`, its `.pdf`, and pushes to GitHub `ai-kb`. |
| **Auto-generated `.md` files** *(inside `AI Studio Markdown/`)* | Stay inside **`AI Studio Markdown/`** | **NO — Leave untouched** | `Untitled.gs` intentionally excludes `AI Studio Markdown/` (`visited` skips it). Moving them out creates duplicate notes. *(Only tag/move standalone `.md`/`.txt` notes that do **not** have a `.json` source.)* |
| **`.pdf` files** *(inside `AI Studio PDF/` or Drive)* | Stay inside **`AI Studio PDF/`** | **NO — Never tag `[KB]` or put in `KB/`** | `Untitled.gs` explicitly skips all `.pdf` files (`mime === 'application/pdf'`). *(If you ever want a reference PDF book in `ai-kb`, convert it to `.md` and put it directly in GitHub's `kb/` folder.)* |

---

### 2. Which Folder/File Should Get `[KB]`? (Pick ONE Setup)

Your `Untitled.gs` (`resolveKbTarget_`) supports two clean patterns inside `Google AI Studio/`—pick whichever matches how you already organize Drive:

#### Option A (Recommended): Folder-Based — Zero `[KB]` Tags Needed
Create one parent folder named **`KB`** inside **`Google AI Studio/`**, with **flat** subject folders inside it:

```text
Google AI Studio/
├── (Scratch / throwaway .json chats stay here — NOT synced to GitHub)
├── Archive/                    ← Move finished/stale chats here to remove from ai-kb
└── KB/                         ← Folder named "KB" activates sync for everything inside
    ├── Maths/                  → ai-kb/chats/maths/<Chat>.md
    ├── Reasoning/              → ai-kb/chats/reasoning/<Chat>.md
    ├── English/                → ai-kb/chats/english/<Chat>.md
    ├── General Awareness/      → ai-kb/chats/general-awareness/<Chat>.md
    ├── Core/                   → ai-kb/core/<Chat>.md  (always loaded in hot-core.md)
    └── Miscellaneous/          → ai-kb/chats/miscellaneous/<Chat>.md
```
* **Which files move here?** Only the **keeper `.json` chats** you want in `ai-kb` (`~15–25/day`).
* **Do you append `[KB]` anywhere?** **No.** Naming the parent folder `KB` already triggers sync for everything inside it.

---

#### Option B (Best if You Already Moved ALL `.json` Chats Into Topic Folders)
If you want **all** topic `.json` chats (both scratch and keepers) sorted into topic folders inside `Google AI Studio/`:

```text
Google AI Studio/
├── Maths/                      ← NO [KB] on the folder name!
│   ├── Quick Doubt 12          (stays in Drive + PDF only; NOT pushed to GitHub)
│   └── DI Ratio Traps [KB]     → ai-kb/chats/maths/DI Ratio Traps.md
├── Reasoning/                  ← NO [KB] on the folder name!
│   ├── Floor Puzzle Practice
│   └── Mains Puzzle Rules [KB] → ai-kb/chats/reasoning/Mains Puzzle Rules.md
└── Core/ (or tag [core] on file)
    └── Mock Score Log [core]   → ai-kb/core/Mock Score Log.md
```
* **Folder names:** **Do NOT** append `[KB]` to the subject folders (otherwise every quick doubt inside them floods GitHub).
* **File names:** Append **`[KB]`** (or **`[core]`**) **only to the specific `.json` keeper files** you want pushed to `ai-kb`. `Untitled.gs` automatically reads the parent folder (`Maths`) to route it to `chats/maths/` and strips `[KB]` from the final Markdown filename.

---

### Quick Summary Rule
1. **Never move/tag `.pdf` files or `AI Studio Markdown/*.md` files**—only organize your **`.json` AI Studio chats**.
2. **Never put `[KB]` on a folder AND its files**—either move **keepers only** into `Google AI Studio/KB/<Subject>/` (Option A), **or** move **all `.json` chats** into `Google AI Studio/<Subject>/` and append `[KB]` **only to keeper filenames** (Option B).

---

## User

I prefer option B. When should I append [KB] since I update topic-wise chat sessions daily?

---

## Model

With **Option B** (`Google AI Studio/<Subject>/ChatName [KB]`), **timing matters mainly for two reasons in your code**:
1. **`Untitled.gs`** has a **15-minute idle + 4-hour batch window**, so every 4-hour window in which a `[KB]` chat changes triggers a new Git commit and a `distill.py` + `semantic.py` + `build-kb.py` run.
2. **`distill.py`** trims chats longer than **`14,000` chars** (`55%` head + `45%` tail), and **`build-kb.py`** splits chats over **`35 KB`** into multi-part packs.

Here is the optimal daily rule for Option B:

---

### 1. New or Short Topic Chats → Append `[KB]` at the End of Your Study Session
* **While actively chatting:** Leave `[KB]` **off** (`DI Ratio Dec-01`). You still get automatic Drive `.md` backups and `WeasyPrint` PDFs without pushing half-finished drafts to GitHub.
* **When done for the day (or once the chat settles):** Rename the `.json` file to append **`[KB]`** (`DI Ratio Dec-01 [KB]`).
  * Renaming updates `modifiedDate`, so `Untitled.gs` picks it up automatically, **skips re-rendering the PDF** (since turn hashes didn't change, `skipQueue = true`), and pushes all finished `[KB]` chats from your study session in **one batched Git Tree commit** (triggering just **1** `distill.py` run).

---

### 2. Ongoing Topic Chats Updated Daily → Cap at ~3–7 Days Per Thread
If you keep adding turns to a `[KB]` chat across multiple days:
* **If it's already tagged `[KB]` and you update it once a day:** Leave `[KB]` on—don't keep toggling `[KB]` on and off. The 15-min idle + 4-hour batching handles 1 daily update cleanly.
* **Don't let ONE living chat grow forever (> 1 week / ~14–35 KB):**
  * Once a single chat crosses **`14 KB`**, `distill.py` starts dropping middle turns when summarizing.
  * Once it crosses **`35 KB`**, `build-kb.py` splits it into parts and re-hashes `cold/` files on every single day's edit.
* **Best habit for daily ongoing topics:** Roll over into a fresh topic chat every **3–7 days** (or per subtopic), e.g.:
  * `Maths/Puzzles & DI - Wk1 [KB]` → when it feels long (~10–15 KB), freeze it and start `Maths/Puzzles & DI - Wk2` (pasting Week 1's `distilled/` or pack URL in Turn 1 for instant continuity!).
  * Append `[KB]` to `Wk2` once it has solid material or at the end of your daily block.

---

### 3. One Exception: Keep `[core]` On Permanently
* For compact living trackers like **`Mock Score Log [core]`**, leave **`[core]`** on from Day 1. Because those stay small (`< 10 KB`) and go straight into `core/` → `hot-core.md` (bypassing heavy chat bloat), updating them daily is cheap and keeps **`🎯 Journey & Mistakes`** fresh.

### Simple Daily Routine (10 Seconds at Night)
1. Study all day inside `Google AI Studio/<Subject>/` (no `[KB]` needed while active).
2. At the end of the day, append **`[KB]`** to the worthy `.json` chats you wrapped up (and roll over any ongoing topic chat that's getting long).
3. Wait for the automatic 4h sync (or tap `flushKbSyncNow` once before bed) → **1 Git commit, 1 `distill.py` run, 1 Pages update.**

---

## User

But, my topic-wise chat thread sessions are long(1M tokens)

---

## Model

If your topic-wise threads reach **1M tokens** (~3–4 MB of clean Markdown, and often **5–15+ MB** as raw Google AI Studio JSON with thinking tokens/images), **two critical bottlenecks happen in your current setup**—plus one huge opportunity to solve them cleanly:

---

### 1. What Breaks Right Now on a 1M-Token Chat
1. **`distill.py` drops 99.6% of the thread:**
   * `MAX_PER_CHAT_CHARS` is currently `14,000` (~3,500 tokens: first `7.7 KB` + last `6.2 KB`).
   * On a 1M-token chat, all middle turns are ignored—and every time you append new turns, `sha1(whole_file)` changes and **overwrites** yesterday's distilled summary with only the new tail + Day 1's head.
2. **`Untitled.gs` `15 MB` raw JSON ceiling (`MAX_JSON_BYTES`):**
   * A 1M-token AI Studio JSON (especially if thinking chunks or screenshots are present) can cross `15 MB`. Once it does, `Untitled.gs` marks `prev.oversize = true` and stops updating both Drive Markdown and `ai-kb` (because parsing `>20–25 MB` JSONs in Apps Script triggers V8 Out-of-Memory errors).
3. **`build-kb.py` churn (`~115` pack parts + `~115` `cold/` hashes):**
   * `build-kb.py` handles reading it cleanly via `Topic Index` (`>20` parts), **but** appending 5 turns to the end of a 4 MB file shifts/re-hashes `~115` `cold-*.{hash}.md` files in Git history on every update, and `render.py` has to merge/roll over huge PDFs.

---

### 2. How to Handle 1M-Token Threads Cleanly (2-Part Solution)

#### A. Upgrade `distill.py` + `semantic.py` to **Turn-Segment Delta Caching** *(Recommended!)*
Because `Untitled.gs` writes predictable `## User` / `## Model` turn blocks, we can treat a 1M-token chat just like chapters in a book:
1. **`distill.py` splits any chat `> 30 KB` along `## User` boundaries into stable `~45 KB` segments (`Turns 1–20`, `Turns 21–40`, ...)** and caches each segment's `sha1` inside `tracker/journal.json`.
   * **Initial pass:** Distills segments newest-first across runs using `gemini-4-hydrogen` (`~2–3` segments per `110 KB` call) with **0% lost middle turns**.
   * **Daily appends:** When you add 10–20 turns to the end of a 1M-token thread today, Segments `1..79` match their `sha1` (**`0` API calls**) and **only the new tail segment (`Segment 80`) gets distilled** (`1` API call!), assembling the full multi-section `distilled/<subject>/<Chat>.md` intact.
2. **`semantic.py` embeds per segment** (the same way it already embeds `kb/` chapters)—so semantic search and `## 🔗 Semantically Related Inter-URLs` pinpoint the exact middle segment of your 1M-token thread instead of blurring 1M tokens into one vector.

#### B. Practical Drive Hygiene for 1M-Token Threads
* **Watch the `12–15 MB` JSON ceiling in Drive:** Even with Segment-Delta distillation, once an AI Studio chat's raw file in `Google AI Studio/` approaches **`~10–12 MB`** (or `~500K–700K` tokens with screenshots), **start a `Part 2` thread** (pasting the distilled summary + `Topic Index` of `Part 1` in Turn 1). That keeps Apps Script fast (`< 15 MB` JSON OOM wall) and prevents multi-hour PDF re-renders if an early turn ever changes.
* **When to append `[KB]`:**
  * **Before Segment-Delta upgrade:** Don't put `[KB]` on a 1M-token thread yet (or `distill.py` will miss the middle).
  * **After Segment-Delta upgrade:** Keep `[KB]` on permanently for active threads (and update once a day—15-min idle + 4h batching handles daily appends in 1 commit, and only the new tail segment costs 1 API call).

---

Would you like me to output the **Segment-Delta `distill.py` + `semantic.py`** (plus an optional tweak in `build-kb.py` to keep `cold/` stable for multi-MB chats) right now?

---
