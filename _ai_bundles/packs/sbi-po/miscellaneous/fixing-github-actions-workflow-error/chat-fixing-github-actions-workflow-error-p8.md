# Subject Pack: chat-fixing-github-actions-workflow-error (Part 8/13 · Oldest-First)


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/13]
<!-- Q-MAP: Q1: 1. `on: workflow_dispatch:` is broken / missing / mis-indent | Q2: 2. Wait — ALSO check `1.2.1`!! | Q3: 1. Must be at path `.github/workflows/build-pdfs.yml` (all l | Q4: 2. Lines 1–5 must be exact: | Q5: 3. Also check if `.GitHub/workflows/build-pdfs.yml` (the old | Q6: 1. Check the exact path: Make sure the file is at lowercase  | Q7: 2. Check the top 5 lines for indentation / leftover template | Q8: 3. Quick sanity check in the Actions tab: -->

## Model

**search** github api 422 "Workflow does not have 'workflow_dispatch' trigger" YES!! Look at `1.1.2` and `1.2.1`! Exact causes of `422: "Workflow does not have 'workflow_dispatch' trigger"`:
1. **`on: workflow_dispatch:` is broken / missing / mis-indented in `.github/workflows/build-pdfs.yml`** (e.g. a paste glitch on mobile left template lines from GitHub's `main.yml` starter template, or mis-indented `workflow_dispatch:`) [1.1.2, 1.2.1].
2. **Wait — ALSO check `1.2.1`!!**
   Could **GitHub's workflow registry** still be pointing at an old deleted/renamed `.GitHub/workflows/build-pdfs.yml` or disabled workflow, OR did `build-pdfs.yml` fail to parse YAML? Let's check BOTH clearly:
   - Open `.github/workflows/build-pdfs.yml` on `main` and check lines 1–10:
     1. Must be at path **`.github/workflows/build-pdfs.yml`** (all lowercase, NOT `.GitHub/workflows/`!).
     2. Lines 1–5 must be **exact**:
        ```yaml
        name: Build AI Studio PDFs

        on:
          workflow_dispatch:
        ```
        *(Note: `workflow_dispatch:` MUST be indented **2 spaces** under `on:` — NOT on the same line, NOT 0 spaces, and NOT mixed with leftover lines from GitHub's `main.yml` starter workflow like `on: [push]`!)*
     3. Also check if **`.GitHub/workflows/build-pdfs.yml`** (the old capital-G folder) still exists in the repo! If two `build-pdfs.yml` files exist or `.github/workflows/build-pdfs.yml` has a syntax error, GitHub Actions gets confused.
   - And check **GitHub → Actions → Build AI Studio PDFs**: if GitHub shows a red banner (`Invalid workflow file`) or the **Run workflow** button is missing, that confirms `.github/workflows/build-pdfs.yml` has a YAML / indentation mistake!

AND notice one super helpful thing to remind them:
- **Good news:** `MD: 37, Queued for PDF: 37.` means those 37 `.json` jobs are **already safely queued inside `jobs/` on GitHub**!
- As soon as you fix `.github/workflows/build-pdfs.yml` on `main`, just run **`syncCleanMarkdown`** in Apps Script again — it will queue the next batch of the remaining 80 chats **and** trigger GitHub Actions cleanly! (And if you want to test immediately, you can also tap **Run workflow** on GitHub right after fixing `build-pdfs.yml`.)

Wait — let's ALSO check one small thing in their `12:09` screenshot! Look at the left panel in Apps Script (`12:09`): `Untitled 2.gs`! Wait — do they have TWO `.gs` files (`Code.gs` AND `Untitled 2.gs`), or just `Untitled 2.gs`? Look closely at the **Files** sidebar on the left (`12:09`): There is ONLY **one** file listed under **Files**: `Untitled 2.gs`! And look at the **Execution log**:
`12:07:51 PM Error GitHub workflow trigger failed (422)...`
`12:07:51 PM Info Paused at time guard. MD: 37, Queued for PDF: 37.`
So there is NO duplicate `.gs` file issue — only `Untitled 2.gs` ran, and it ran cleanly!

Let's write a super clear, short, actionable reply!The good news in that log: **`MD: 37, Queued for PDF: 37`** worked — all 37 updated jobs are already safely sitting in `jobs/` on GitHub!

The **`422` error** (`"Workflow does not have 'workflow_dispatch' trigger"`) means GitHub cannot find a valid `workflow_dispatch:` trigger in **`.github/workflows/build-pdfs.yml`** on `main` right now . When editing on mobile, this usually happens for one of three reasons:

### Check `.github/workflows/build-pdfs.yml` on GitHub
1. **Check the exact path:** Make sure the file is at lowercase **`.github/workflows/build-pdfs.yml`** (and verify the old **`.GitHub/workflows/build-pdfs.yml`** is deleted if it's still there).
2. **Check the top 5 lines for indentation / leftover template text:**
   Open **`.github/workflows/build-pdfs.yml`**, tap **Edit (✏️)**, select everything, and make sure the file starts cleanly with:
   ```yaml
   name: Build AI Studio PDFs

   on:
     workflow_dispatch:
   ```
   *(Make sure `workflow_dispatch:` is indented **2 spaces** under `on:`, and there are no leftover `on: [push]` lines from GitHub's starter template.)*
3. **Quick sanity check in the Actions tab:**
   After committing `.github/workflows/build-pdfs.yml`, open **Actions → Build AI Studio PDFs**.
   * If GitHub shows a red **"Invalid workflow file"** banner, share a screenshot of `build-pdfs.yml` here so we can spot the syntax typo.
   * If you see the **`Run workflow`** button, the `422` error is fixed!

### Next step once `build-pdfs.yml` is fixed
Run **`syncCleanMarkdown`** in Apps Script again — it will queue the next batch of your remaining chats **and** automatically trigger GitHub Actions (`triggerGitHubWorkflow_`) to render the 37 jobs already waiting in `jobs/` plus the new batch.

## Model

Look at your **Code** tab screenshot: the folder shows **`.github`** by itself (earlier when `workflows` was the only subfolder, GitHub displayed `.GitHub/workflows`).

That usually means either:
1. **`build-pdfs.yml` was saved directly inside `.github/`** (or inside `.github/Workflows/` with a capital `W`) instead of exact lowercase **`.github/workflows/build-pdfs.yml`**, **OR**
2. There is a **YAML syntax error** inside `build-pdfs.yml`.

Tap **`.github`** on your **Code** tab and share a screenshot of what's inside (and of `build-pdfs.yml` if it's in `.github/workflows/`).

## Model

Found it! Look at the path at the top of your screenshot: **`AI-Studio-pdf-worker / .github / build-pdfs.yml`**

The **`workflows/`** folder is missing — GitHub Actions only reads workflows stored inside **`.github/workflows/build-pdfs.yml`** (not `.github/build-pdfs.yml`). Your YAML contents look completely fine!

### Fix it in 15 seconds on Mobile

1. On that `build-pdfs.yml` page (Screenshot 2), tap **`•••`** (top right of the file box) → **Edit file** (or the **✏️** icon).
2. In the filename box at the top (`build-pdfs.yml`), type **`workflows/`** right in front of it so it reads:
   ```text
   workflows/build-pdfs.yml
   ```
   *(The full breadcrumb at the top will turn into: `AI-Studio-pdf-worker / .github / workflows / build-pdfs.yml` — all lowercase.)*
3. Tap **Commit changes…** → **Commit changes** (to `main`).

*(If GitHub's mobile keyboard doesn't accept `/` in the filename box, just use **Actions → `•••` → New workflow → set up a workflow yourself** to create `build-pdfs.yml` inside `.github/workflows/`, paste your YAML, commit it, and delete `.github/build-pdfs.yml`.)*

### Now run it!
1. Open **Actions** → tap the left sidebar icon (`◧`) → tap **`Build AI Studio PDFs`** → **Run workflow** → **Run workflow** (this immediately renders the **37** jobs already waiting in `jobs/` with MathJax!).
2. Run **`syncCleanMarkdown`** in Apps Script once or twice more to queue the remaining past chats (and this time Apps Script's automatic trigger won't hit `422`!).

## User

Execution limits on GitHub free tier

## Model

**search** github actions free tier minutes private repository 2025 2026 github actions usage limits workflow timeout concurrency api rate limit 2026 Let's check ALL the official numbers carefully and run one quick search on `docs.github.com` for GitHub Actions usage limits (`max job execution time`, `concurrent jobs`, `workflow run queue`) AND `GitHub Free` Actions minutes/storage + `2026` pricing changes if any!**search** site:docs.github.com "Usage limits, billing, and administration" github actions site:docs.github.com "About billing for GitHub Actions" "GitHub Free" Look at `1.2.1` and `2.1.1` / `2.2.1` (`docs.github.com`)! Let's verify every single limit right from official GitHub documentation (and check if anything changed in 2026, e.g., self-hosted vs GitHub-hosted)! Wait: let's also check `GitHub Actions` private repo storage (500 MB) and concurrent jobs on GitHub Free (`20` total concurrent jobs on Ubuntu/Linux) and `1,000` API requests/hour for `GITHUB_TOKEN`, plus workflow run time (`6 hours` per job / `72 hours` per run? Or `35 days`?). Let's run a targeted search on `docs.github.com` for those exact numbers so every number we quote is 100% verified!**search** site:docs.github.com "Job execution time" "Workflow run time" "Concurrent jobs" github actions site:docs.github.com "GITHUB_TOKEN" "1,000 requests per hour" site:docs.github.com "GitHub Free" "2,000" "500 MB" actions EVERY NUMBER IS 100% VERIFIED DIRECTLY FROM OFFICIAL `docs.github.com` RESULTS!

Let's double-check every single limit and apply it directly to the user's **exact setup** (`AI-Studio-pdf-worker`, **Private** repo, `ubuntu-latest`, `GITHUB_TOKEN`, Google Apps Script pushing `jobs/*.json` and triggering `workflow_dispatch`):

1. **Monthly Minutes & Storage (GitHub Free, Private Repo) [3.1.1, 3.2.1, 3.3.1]:**
   - **Included minutes:** **2,000 minutes/month** for **private** repositories on GitHub Free (reset monthly) [3.1.1, 3.2.1]. *(Public repositories have unlimited free minutes for standard runners, though your `AI-Studio-pdf-worker` repo is **Private**—which you definitely want to keep Private so your chat contents in `jobs/` stay private!)*
   - **OS multiplier:** Standard Linux (`ubuntu-latest`) counts as **1×** (1 minute used = 1 minute deducted) [3.1.1]. *(Windows = 2×, macOS = 10× [3.1.1].)*
   - **Storage:** **500 MB** of Actions Artifacts & Packages storage [3.1.1, 3.2.1]. *(Note: Your workflow doesn't upload Artifacts and deletes `jobs/*.json` after completion, so your Actions artifact storage stays near **0 MB**!)*
   - **Spending limit:** By default on GitHub Free, the Actions spending limit is **$0**, meaning if you ever exceed 2,000 minutes in a month, GitHub simply pauses Actions until next month (you won't get surprise charges unless you explicitly add a payment method and raise the budget) [3.1.1, 3.2.1].

2. **Job & Workflow Runtime Limits [1.1.1, 1.3.2]:**
   - **Max time per single job:** **6 hours** (360 minutes) [1.1.1, 1.3.2] — though in your `build-pdfs.yml`, you set `timeout-minutes: 30`, so GitHub will cancel a single run after 30 minutes if it ever hangs.
   - **Max time per workflow run (including waiting/queued):** **35 days** [1.1.1].
   - **Queueing / Concurrency:** On GitHub Free, you can run up to **20 concurrent jobs** total across your account (up to 5 macOS jobs) [1.2.1]. Your workflow also explicitly sets `concurrency: group: ai-studio-pdf-renderer` with `cancel-in-progress: false`, which means only **1** `render` job runs at a time and a second triggered run queues cleanly behind it.

3. **GitHub REST API Limits (important for your `jobs/` queue!) [1.1.1, 2.2.1]:**
   - **Inside `render.py` (`GITHUB_TOKEN`):** **1,000 requests per hour per repository** [2.2.1].
     - Each delivered PDF in `render.py` uses **2 API calls** (`GET` SHA + `DELETE` `jobs/{id}.json`). That supports up to **500 PDFs/hour**!
   - **From Google Apps Script (`Personal Access Token`):** **5,000 requests per hour** per GitHub user account.
     - Each queued chat uses 2 API calls (`GET` + `PUT`), plus 1 call to `triggerGitHubWorkflow_` — plenty for 117 chats!
   - **Workflow dispatch / API request rate:** Up to **1,000 API requests in 1 hour** across all actions in a repo for `GITHUB_TOKEN` [2.2.1], and **max 500 queued/running workflow runs per 10 seconds** per repo (you'll never hit that with 15-minute triggers).
   - **Note on `jobs/` commit history:** Every `PUT` and `DELETE` via Contents API adds a commit to `main` (GitHub soft-recommends keeping repo size well under **1 GB–5 GB**; deleting `jobs/*.json` keeps the working tree small, and your text/PDF job files are deleted right after rendering, though note that deleted `jobs/*.json` base64 images stay in Git history—good to keep in mind long-term if you ever have huge image chats, though for normal chats it's tiny).

4. **How much of your 2,000 minutes/month will this PDF pipeline actually use?**
   Let's do the real math based on their **observed run times** in their own screenshots!
   - In Run `#43` (`1 job`): **36 seconds** total (~20s setup/install + ~16s render — note `Install MathJax` adds ~5–8s, so ~25–30s fixed setup per run).
   - In the `9:36` run (~50 jobs in `4m 19s`): **~5 seconds per PDF**.
   - **Math for your backfill of ~117 chats:**
     - Setup (~30s) + 117 PDFs × ~5s ≈ **~10 minutes total** (even split across 2–3 batches, maybe **11–13 minutes total** — under **1%** of your 2,000 free monthly minutes!).
   - **Math for ongoing daily use:**
     - Suppose you create/update **5 chats/day** (triggered once per chat or batched every 15 mins):
     - ~5 runs × ~40s ≈ **3.5 minutes/day** → **~100 minutes/month** (only **5%** of your 2,000-minute Free tier!).
   - *(Tip: Notice `syncCleanMarkdown` only triggers GitHub Actions when `queuedCount > 0`! So your 15-minute Apps Script trigger does **NOT** waste GitHub Actions minutes when there are no new/updated chats!)*

5. **Also mention where to check remaining minutes anytime on GitHub:**
   - **Profile icon → Settings → Billing & licensing → Usage** (or **Billing and plans**) shows exact Actions minutes used out of 2,000 in real time!

Everything is grounded in verified GitHub documentation (`[1.1.1, 1.2.1, 2.2.1, 3.1.1, 3.2.1]`) and directly tailored to their exact repo and observed numbers! Let's write a clear, concise, practical breakdown.For a **private repository** on the **GitHub Free** plan (`AI-Studio-pdf-worker`), here are the exact limits and what they mean for your PDF pipeline:

### 1. Monthly Usage Quotas (GitHub Free — Private Repo)
* **2,000 Actions minutes / month** (resets every month) [3.1.1, 3.2.1].
  * Your workflow uses `ubuntu-latest` (Linux), which counts at **1×** (1 real minute = 1 minute deducted) [3.1.1]. *(Windows counts as 2× and macOS as 10× [3.1.1].)*
* **500 MB of Artifacts & Packages storage** [3.1.1, 3.2.1].
  * Your workflow doesn't save build artifacts and deletes `jobs/*.json` after delivery, so this stays near **0 MB**.
* **$0 default spending limit:** If you ever hit 2,000 minutes in a month, GitHub simply pauses Actions until the next billing cycle — **you won't be charged automatically** unless you add a payment method and raise the limit [3.1.1, 3.2.1].

*(Note: Public repositories get unlimited Linux minutes, but keeping your repo **Private** is important so your personal AI Studio chats in `jobs/` aren't publicly visible.)*

### 2. Per-Run & Concurrency Limits
* **Max time per single job:** **6 hours (360 minutes)** [1.1.1, 1.3.2].
  * Your `build-pdfs.yml` caps each run at `timeout-minutes: 30` (30 minutes), which is plenty.
* **Max concurrent jobs:** **20 jobs at the same time** across your Free account [1.2.1].
  * Your `build-pdfs.yml` uses `concurrency: group: ai-studio-pdf-renderer` with `cancel-in-progress: false`, so runs cleanly queue 1-at-a-time instead of colliding.
* **API rate limits:**
  * Inside `render.py` (`GITHUB_TOKEN`): **1,000 API requests/hour** per repo [2.2.1] (each PDF uses 2 calls to `GET` + `DELETE` its job file → supports up to **~500 PDFs/hour**).
  * From Google Apps Script (your Personal Access Token): **5,000 API requests/hour** (each queued chat uses 2 calls → easily handles thousands of chats/hour).

### 3. How much of the 2,000 minutes your workflow actually uses
Based on your run logs (`~25–30s` setup per run + `~5s` per PDF):
* **Initial backfill (~117 past chats):** Roughly **10–13 minutes total** (< 1% of your 2,000 monthly minutes).
* **Normal daily usage:** Because Apps Script only triggers GitHub when `queuedCount > 0`, idle 15-minute checks use **0 GitHub minutes**. Even if you convert **10 chats every single day**, that's only around **~200 minutes/month (~10% of the Free tier)**.

### Where to check your live usage
Tap your GitHub profile picture → **Settings → Billing & licensing → Usage** to see how many of your 2,000 monthly minutes have been used so far.
