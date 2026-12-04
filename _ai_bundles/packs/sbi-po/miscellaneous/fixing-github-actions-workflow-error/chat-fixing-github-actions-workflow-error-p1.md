# Subject Pack: chat-fixing-github-actions-workflow-error (Part 1/13 · Oldest-First)


---
## FILE: `chats/Fixing GitHub Actions Workflow Errors.md` [Part 1/13]
<!-- Q-MAP: Q1: I needed GitHub to run the jobs that are sent by Google apps | Q2: 1. Folder casing (`.GitHub` → `.github`): In your screenshot | Q3: 2. Repository Secrets & Trigger: Since `on:` only lists `wor | Q4: But, all the re-runs are failed | Q5: 1. Open your repository on GitHub and tap the Actions tab (y | Q6: 2. Select Build AI Studio PDFs. | Q7: 3. Tap Run workflow → make sure branch `main` is selected →  | Q8: 1. Check `.GitHub/workflows/build-pdfs.yml` on `main` to ver -->

# Fixing GitHub Actions Workflow Errors

> **Model:** gemini-4-hydrogen | **Updated:** 2026-11-28 15:14 UTC

## User

I needed GitHub to run the jobs that are sent by Google apps script to convert and save Google AI Studio chats as publication-grade pdfs dynamically in Google drive But, GitHub showed error

## Model

The failure in your workflow run (`exit code 100`) is caused by an outdated Linux package name in your `build-pdfs.yml` file after a recent GitHub Actions runner update.

### 1. Why it failed (`libgdk-pixbuf2.0-0` error)
Your workflow uses `runs-on: ubuntu-latest`. Between October and November 2026, GitHub migrated `ubuntu-latest` from Ubuntu 24.04 to **Ubuntu 26.04**.

* In Ubuntu 26.04, the legacy transitional package **`libgdk-pixbuf2.0-0`** was removed; the actual package name is **`libgdk-pixbuf-2.0-0`** (with a hyphen before `2.0-0`).
* Additionally, modern **WeasyPrint** (v53+, including current releases installed via `pip`) no longer uses `libgdk-pixbuf` or Cairo at all. Its official Ubuntu system dependencies are simply:
  ```bash
  libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libharfbuzz-subset0
  ```

**How to fix line 24:**
In `.GitHub/workflows/build-pdfs.yml` (step `Install WeasyPrint dependencies and Emoji/Symbol fonts`), either:
* **Remove `libgdk-pixbuf2.0-0`** (and make sure `libharfbuzz-subset0` is included), **or**
* **Rename `libgdk-pixbuf2.0-0` to `libgdk-pixbuf-2.0-0`**.

*(Alternatively, pinning `runs-on: ubuntu-24.04` temporarily avoids the Ubuntu 26.04 changes, though updating the package name is the better long-term fix.)*

### 2. Fix the next step too (prevent a second error on `pip install`)
Once `apt-get` succeeds, line 28 (`pip install -q weasyprint ...`) is very likely to fail on Ubuntu 24.04 / 26.04 with `error: externally-managed-environment` (PEP 668) because Ubuntu blocks bare `pip install` into system Python.

Fix this by either adding `--break-system-packages` (safe inside a temporary GitHub Actions runner) or adding `actions/setup-python@v5` before that step:

```yaml
      - name: Install Python packages
        run: python3 -m pip install --break-system-packages -q weasyprint markdown-it-py pygments beautifulsoup4 requests
```

### 3. Updated `build-pdfs.yml`
*(Note: The right side of line 24 was cropped in your screenshot—if you had additional font packages there beyond Noto/Symbola, keep them in the `apt-get install` list below.)*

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
    timeout-minutes: 25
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

      - name: Render PDFs and send back to Google Drive
        env:
          GAS_WEBHOOK_URL: ${{ secrets.GAS_WEBHOOK_URL }}
          GAS_SECRET: ${{ secrets.GAS_SECRET }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPO: ${{ github.repository }}
        run: python3 render.py
```

### 4. Two quick things to double-check in your repo
1. **Folder casing (`.GitHub` → `.github`):** In your screenshots, the folder is named `.GitHub/workflows`. Although run `#30` executed, GitHub Actions officially expects lowercase `.github/workflows`. Renaming `.GitHub` to `.github` prevents case-sensitivity issues on Linux runners and with GitHub API calls.
2. **Repository Secrets & Trigger:** Since `on:` only lists `workflow_dispatch:`, pushing a file into `jobs/` alone won't start the job unless your Google Apps Script also calls GitHub's `dispatches` API endpoint (or you trigger it manually in the Actions tab). Also verify that `GAS_WEBHOOK_URL` and `GAS_SECRET` are added under **Settings → Secrets and variables → Actions**.

## User

But, all the re-runs are failed

## Model

In GitHub Actions, **clicking Re-run (`↻`) on a failed run (like `#30`) does NOT use your new edits** — it always re-runs using the **exact old commit and old `build-pdfs.yml`** from when that run originally started.

### How to run your updated workflow properly
Instead of clicking **Re-run** on `#30`:
1. Open your repository on GitHub and tap the **Actions** tab (you may need to tap the `•••` or menu icon on mobile).
2. Select **Build AI Studio PDFs**.
3. Tap **Run workflow** → make sure branch **`main`** is selected → tap **Run workflow**.

That will start a **brand-new run** (e.g. `#31`) using your updated `build-pdfs.yml`.

### If a brand-new run (`#31`+) ALSO fails
1. Check `.GitHub/workflows/build-pdfs.yml` on `main` to verify your edited file actually saved and committed.
2. Open the new failed run, expand the **red `✕` step**, and share a screenshot (or paste the error lines) here so we can fix the exact error.

## Model

You're very close—you just tapped the **`•••`** button (**New workflow**), which is for creating a brand-new template file instead of running your existing one.

Also, your screenshot still shows **`30 workflow runs`** (latest `#30` from **Nov 24, 18:19**), which confirms no new `#31` run has been started yet.

### Step 1: Make sure your edit is saved first
1. Go to the **Code** tab → **`.GitHub/workflows`** → **`build-pdfs.yml`**.
2. Confirm you've replaced the `apt-get` and `pip install` lines with the fix from earlier and **committed the changes** to `main`.
   *(If you haven't edited it yet, tap the **pencil icon (✏️)**, paste the updated YAML, and tap **Commit changes**.)*

### Step 2: Start a brand-new run (`#31`) on Mobile
Go back to the **Actions** screen (your first screenshot above), and **do not tap `•••` (New workflow)**. Instead, use either of these two ways to open your workflow:

* **Option A (Sidebar icon):** Tap the **small square sidebar icon (`◧`) to the LEFT of "All workflows"**, then tap **`Build AI Studio PDFs`**.
* **Option B (Easier shortcut):** Tap on run **`#30`**, then at the very top of the page tap **`← Build AI Studio PDFs`**.

Once you are on the **`Build AI Studio PDFs`** page:
1. Tap **`Run workflow`** (inside the blue/gray banner near the top).
2. Make sure **`Branch: main`** is selected.
3. Tap the green **`Run workflow`** button.

After a few seconds, refresh the page and **`#31`** will appear at the top. If `#31` shows any new red error, open `#31` and share a screenshot of the failed step!

## Model

That explains everything! Seeing **`No workflows found`** is because your folder is named **`.GitHub/workflows`** (with a capital **G** and **H** — likely from phone autocorrect).

GitHub Actions is **strictly case-sensitive** and only discovers workflows inside an all-lowercase **`.github/workflows/`** directory.

### Easiest way to fix it on Mobile (1 minute)

1. Go to **Actions** → tap **`•••`** → **New workflow** (the screen you saw earlier).
2. Tap **`set up a workflow yourself →`**.
   *(This automatically creates the exact lowercase `.github/workflows/` folder for you.)*
3. Change the filename at the top from `main.yml` to **`build-pdfs.yml`**.
4. Paste the corrected workflow below into the editor and tap **Commit changes…** → **Commit changes** (to `main`):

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
    timeout-minutes: 25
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

      - name: Render PDFs and send back to Google Drive
        env:
          GAS_WEBHOOK_URL: ${{ secrets.GAS_WEBHOOK_URL }}
          GAS_SECRET: ${{ secrets.GAS_SECRET }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPO: ${{ github.repository }}
        run: python3 render.py
```

5. **Clean up the old folder:** Go to **Code** → **`.GitHub/workflows`** → **`build-pdfs.yml`** → tap **`•••`** → **Delete file** → **Commit changes** (deleting the file removes the old `.GitHub` folder automatically).

### Now run it!
Go back to **Actions** → tap the left sidebar icon (`◧`) → you will now see **`Build AI Studio PDFs`** listed under **Workflows**! Tap it → **Run workflow** → **Run workflow**.

*(This also fixes your Google Apps Script integration, because Apps Script's API dispatch call looks for `.github/workflows/build-pdfs.yml` too.)*

## Model

Great news: **your GitHub Actions workflow is now completely fixed!**
`Install WeasyPrint dependencies` and `Install Python packages` both passed (green checkmarks ✅), and `render.py` actually ran and found **`117 queued jobs`**.

The new error is inside **`render.py` at line 163**:
```python
res_json = resp.json()
requests.exceptions.JSONDecodeError: Expecting value: line 1 column 1 (char 0)
```
This means `render.py` made an HTTP request (almost certainly to your **Google Apps Script webhook** `GAS_WEBHOOK_URL`), and instead of returning JSON, the server returned either **an empty response** or **an HTML page** (such as a Google login or Apps Script error page).

### Check these 4 things first (most common Google Apps Script causes)

1. **Web App access must be "Anyone":**
   In Google Apps Script → **Deploy → Manage deployments**, make sure:
   * **Execute as:** `Me`
   * **Who has access:** **`Anyone`** *(if it's set to "Only myself", Google returns an HTML Sign-In page instead of JSON).*
2. **Check `GAS_WEBHOOK_URL` in GitHub Secrets:**
   In GitHub → **Settings → Secrets and variables → Actions**, verify `GAS_WEBHOOK_URL` is the **`.../exec`** URL (not `/dev`), with no extra spaces or missing characters.
3. **Check Apps Script "Executions" for crashes:**
   Open your Google Apps Script project → **Executions** (left menu) and look at the latest `doPost` run. If `doPost(e)` threw an error (for example, Drive permission error, missing folder ID, or bad payload), Google returns an HTML error page instead of JSON.
4. **Make sure `doPost(e)` returns JSON:**
   Every return path in your Apps Script `doPost(e)` must return:
   ```javascript
   return ContentService
     .createTextOutput(JSON.stringify({ ok: true }))
     .setMimeType(ContentService.MimeType.JSON);
   ```
   *(If you edit Apps Script code, you must click **Deploy → Manage deployments → Edit (✏️) → Version: New version → Deploy** for the live `/exec` URL to update.)*

### How to see the exact hidden message in 10 seconds
If the 4 checks above look right, open **`render.py`** in GitHub, tap **Edit (✏️)**, and right **above line 163** (`res_json = resp.json()`), add two debug lines:

```python
print("Status:", resp.status_code, "Final URL:", resp.url)
print("Response preview:", resp.text[:500])
```

Run the workflow again — the Actions log will print the exact HTTP status and Google response body.
*(You can also paste `render.py`—especially lines 120–171—here and I'll pinpoint the exact bug for you.)*

## User

App script gives .md files

## Model

Got it — **that first part (Apps Script sending `.md` files into GitHub's `jobs/` folder) already worked**, which is why the log printed:
> `Found 117 queued jobs.`

The crash at **`render.py` line 163 (`res_json = resp.json()`)** is happening at the **next step** — when `render.py` makes an HTTP request (using Python's `requests` library) and receives **HTML or an empty reply instead of JSON**. Usually that's when `render.py` tries to send the finished PDF back to your Google Apps Script webhook (`GAS_WEBHOOK_URL`) so Drive can save it.

### Two quick ways to pinpoint and fix it right now:

1. **Share `render.py` (especially lines 120–171):**
   Open `render.py` in your repo and paste its contents (or screenshots of lines 120–171) here — along with your Google Apps Script code (especially `doPost`, if it has one). That will show us the exact URL and payload at line 163.

2. **Check if your Apps Script Web App (`GAS_WEBHOOK_URL`) is actually set up to receive PDFs:**
   * If your Apps Script **only** pushes `.md` files to GitHub and doesn't yet have a **`doPost(e)`** function deployed as a **Web App** (with **"Who has access: Anyone"**), or if `GAS_WEBHOOK_URL` in GitHub Secrets points to the wrong/old URL, `resp.json()` will immediately fail with this exact `JSONDecodeError`.
   * If you want to see the exact HTTP error in the GitHub log right away, add these 2 lines right above line 163 (`res_json = resp.json()`) in `render.py`:
     ```python
     print("Status:", resp.status_code, "URL:", resp.url)
     print("Body:", resp.text[:500])
     ```

## Model

Thanks — seeing `render.py` makes the exact failure point 100% clear.

Your PDF rendering (`build_pdf_bytes`) **already succeeded**. The crash happens on **lines 152–163**, right when `render.py` tries to send the finished PDF back to your Google Apps Script webhook (`GAS_WEBHOOK_URL`):

```python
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
res_json = resp.json()   # <-- crashes here
```

`render.py` expects Google Apps Script (`doPost`) to reply with JSON like `{"ok": true}`, but `GAS_WEBHOOK_URL` returned **HTML or an empty response instead of JSON**.

### Step 1: Make `render.py` print Google's exact hidden error
In **`render.py`**, tap **Edit (✏️)** and replace line **163** (`res_json = resp.json()`) with this (keep the same 8-space indentation):

```python
        try:
            res_json = resp.json()
        except Exception:
            raise RuntimeError(
                f"Non-JSON response for {fname} "
                f"(status={resp.status_code}, url={resp.url}): {resp.text[:500]}"
            )
```

Commit that and run the workflow again. Look at what the new error prints:
* **URL starts with `accounts.google.com` or HTML mentions Sign-In:** In Google Apps Script → **Deploy → Manage deployments → Edit (✏️)**, set **Who has access** to **`Anyone`** (and deploy a **New version**).
* **Body says `Script function not found: doPost`:** Your Apps Script deployment does not have a `doPost(e)` function deployed yet (or needs a **New version** deployment).
* **Body says `Exception: ...`:** `doPost(e)` crashed inside Google Apps Script — check that error message (and Apps Script → **Executions**).
* **Status `404` / `Page Not Found`:** Double-check your `GAS_WEBHOOK_URL` secret in GitHub (**Settings → Secrets and variables → Actions**) to verify it matches the exact **`.../exec`** deployment URL.

### Step 2: Paste your Google Apps Script code if you'd like me to check it
If you paste your Apps Script code (or screenshot the new `Non-JSON response` error after running Step 1), I can tell you the exact fix on the Apps Script side too.

## Model

That diagnostic line nailed it: **`status=401`** (Unauthorized) with a Google Sign-In HTML page (`<!DOCTYPE html>...`).

This happens when Google Apps Script blocks GitHub Actions from accessing your webhook URL. There are two exact causes to check:

### 1. Set "Who has access" to `Anyone` in Apps Script (most common)
By default, Apps Script Web Apps are set to **`Only myself`** (or `Anyone with a Google account`), which rejects GitHub Actions with **`401`** because GitHub isn't signed into your Google account.

1. Open your project at **`script.google.com`**.
2. Click **Deploy → Manage deployments**.
3. Click the **Edit (✏️)** icon on your Web App deployment.
4. Set:
   * **Execute as:** **`Me`**
   * **Who has access:** **`Anyone`** *(not "Only myself" and not "Anyone with Google account")*
5. Under **Version**, choose **New version** (if available) and click **Deploy**.

*(Note: If you are using a work/school Google Workspace account and **`Anyone`** isn't listed, your admin blocks public Web Apps — you'll need to host the Apps Script on a personal `@gmail.com` account instead.)*

### 2. Verify `GAS_WEBHOOK_URL` ends in `/exec` (not `/dev`)
1. Copy the **Web app URL** shown in **Deploy → Manage deployments** — it must look like:
   ```text
   https://script.google.com/macros/s/AKfycb.../exec
   ```
   *(If your secret uses a test URL ending in **`/dev`**, Google always returns **`401`** to external requests.)*
2. In your GitHub repository → **Settings → Secrets and variables → Actions** → update **`GAS_WEBHOOK_URL`** so it matches that exact **`.../exec`** URL (no extra spaces).

Once those two are set, trigger **`Build AI Studio PDFs`** again in GitHub **Actions**. You should start seeing `Delivered: ....pdf` in the logs! (If it throws a new error, share the screenshot and we'll fix that too.)

## Model

**Awesome — it's working!** You can see lines 58–60 delivering finished PDFs (`RBI's Ways and Means Advances Explained.pdf`, `Foot Ulcer Image Generation.pdf`, `Solving Age Problems Using Shortcuts.pdf`, plus the ~50 jobs above them) straight into your Google Drive, and those completed jobs were automatically removed from `jobs/`.

### Why it stopped at line 67 (`Lock timeout`)
```text
{'ok': False, 'error': 'Lock timeout: another process was holding the lock for too long.'}
```
This happened because your **scheduled Google Apps Script trigger** (scanning Drive for `.md` files and queuing jobs) started running at the **same time** `render.py` was calling `doPost` to save PDFs. Both scripts share Google Apps Script's `ScriptLock`, and the background trigger held the lock longer than `doPost`'s `waitLock(...)` timeout.

Right now `render.py` gives up immediately if Apps Script says `Lock timeout` once.

### Fix: Add automatic retry when Apps Script's lock is busy
In **`render.py`**, replace lines **152–174** (from `resp = requests.post(` down to `print(f"Delivered: {job['baseName']}.pdf")`) with this retry-safe version (keep the same 8-space indentation inside `for fname in job_files:`):

```python
        import time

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
```

### What happens when you run it again
1. The ~50+ PDFs that already printed `Delivered:` were **already deleted from `jobs/`**, so it won't redo them — it will pick up right where it stopped (`1SP_ZBHHEN3_TAwtgf5TZHeNK_3J3UTGX.json`).
2. Whenever your Apps Script trigger temporarily holds the lock, `render.py` will pause (`15s`, `30s`, `45s`) until Apps Script finishes, then continue delivering the rest of the queue automatically.

*(Optional long-term tip for Apps Script: if your background Drive-scanner trigger holds `LockService.getScriptLock()` across slow GitHub API uploads, changing the scanner so it only locks briefly when updating `PropertiesService`—instead of holding the lock during the whole scan—will stop it from blocking `doPost` in the first place.)*
