# Topic Index: Miscellaneous (All · Oldest-First) (97 Parts · 350 KB/URL · Oldest-First)
# This pack has > 20 parts. Output ONLY the 1 to 8 most relevant Part URLs below for the user's question.

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p1.md
  Part: 1/97 (21.1 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 1/13] (2026-11-28)
  User Questions: I needed GitHub to run the jobs that are sent by Google apps script to convert and save Google AI Studio chats... | But, all the re-runs are failed | App script gives .md files
  Topics/Chapters: Fixing GitHub Actions Workflow Errors | 1. Why it failed (`libgdk-pixbuf2.0-0` error) | 2. Fix the next step too (prevent a second error on `pip install`) | 3. Updated `build-pdfs.yml` | 4. Two quick things to double-check in your repo | How to run your updated workflow properly | If a brand-new run (`#31`+) ALSO fails | Step 1: Make sure your edit is saved first

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p2.md
  Part: 2/97 (26.4 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 2/13] (2026-11-28)
  User Questions: Still, there are many errors appear in pdfs such as $, /etc
  Topics/Chapters: Let's inspect the Markdown/HTML logic so we fix all 3 at once | What I need to fix all of it cleanly | Designing the Math + Markdown pipeline in `render.py`:

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p3.md
  Part: 3/97 (25.5 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 3/13] (2026-11-28)
  Preview: 1. Step A: Fix missing-newline bullets (`:* `, `.* `, `).* `) BEFORE math extraction — wait: should  ... utting into `render.py` so there are zero syntax errors, zero missing imports, and zero regressions!

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p4.md
  Part: 4/97 (27.6 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 4/13] (2026-11-28)
  Topics/Chapters: Why the PDF had errors | Fix: Render real publication-grade LaTeX equations + fix `:*` / `.*` bullets
  Preview: Let's trace `preprocess_markdown(md_text)` line by line: 1. Imports at top: python import os, re, js ...  check why `$HS`/`$$S$$` happened in the first place, paste your Apps Script `.md` → `.json` code!).

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p5.md
  Part: 5/97 (25.8 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 5/13] (2026-11-28)
  User Questions: It found one queued job(the current chat). What about the past chats? | /** * Syncs AI Studio chats -> Clean .md in Drive -> Private GitHub Actions -> PDFs via doPost * Reads GITHUB_...
  Topics/Chapters: Why `#43` only found 1 job (and where the past chats went) | Important check *before* you re-render past chats | How to re-generate all past chats with the new renderer | 2 Bugs Found in Your Apps Script | How to fix Apps Script + re-render all past chats cleanly

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p6.md
  Part: 6/97 (22.9 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 6/13] (2026-11-28)
  User Questions: Just give me a complete updated script instead of editing between the lines
  Topics/Chapters: Order to run it | Why it exited in 1 second | What to do right now | What to do next

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p7.md
  Part: 7/97 (24.2 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 7/13] (2026-11-28)
  User Questions: There are still errors | Give me complete updated YAML code and Python code for the GitHub repository
  Topics/Chapters: Why MathJax fell back (and how to fix it in 10 seconds) | Exact Fix | How to verify & re-generate | 1. `.github/workflows/build-pdfs.yml` | 2. `render.py` | After committing both files on GitHub

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p8.md
  Part: 8/97 (15.6 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 8/13] (2026-11-28)
  User Questions: Execution limits on GitHub free tier
  Topics/Chapters: Check `.github/workflows/build-pdfs.yml` on GitHub | Next step once `build-pdfs.yml` is fixed | Fix it in 15 seconds on Mobile | Now run it! | 1. Monthly Usage Quotas (GitHub Free — Private Repo) | 2. Per-Run & Concurrency Limits | 3. How much of the 2,000 minutes your workflow actually uses | Where to check your live usage

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p9.md
  Part: 9/97 (25.6 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 9/13] (2026-11-28)
  User Questions: Does it affect long session chats differently? | Let's say, I begin a new 10k token chat inside a 500k token session that has been processed already.
  Topics/Chapters: 1. GitHub Actions Free Tier Limits (Not usually the bottleneck, with small caveats) | 2. The **Real** Bottlenecks for Long Session Chats (File Size & API Limits!) | 1. GitHub Free Tier Limits (Time, RAM, Storage) | 2. Size Limits in Your Current Code (The Real Gotchas for Long Chats) | Quick fix if you expect > 1 MB chats (chats with several images) | What happens on that 10k-token update | The 5 specific limits you'll hit around 500k+ tokens | Practical ways to handle this smoothly

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p10.md
  Part: 10/97 (27.0 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 10/13] (2026-11-28)
  User Questions: Is there a way to render only new 10k tokens instead of 500k tokens every single time? | Option A
  Topics/Chapters: Core idea (how Apps Script detects "only new turns") | Two ways to handle the PDF output | Let's Double-Check Every Line of `Code.gs`, `render.py`, and `build-pdfs.yml` | How it behaves on your 500k + 10k scenario | 1. GitHub: `.github/workflows/build-pdfs.yml`

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p11.md
  Part: 11/97 (17.9 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 11/13] (2026-11-28)
  Topics/Chapters: 2. GitHub: `render.py` | 3. Google Apps Script (`Code.gs`)
  Preview: yaml name: Build AI Studio PDFs on: workflow_dispatch: permissions: contents: write concurrency: gro ... Delivered ({mode}): {pdf_name}") if __name__ == '__main__': main() 3. Google Apps Script (`Code.gs`)

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p12.md
  Part: 12/97 (23.5 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 12/13] (2026-11-28)
  Topics/Chapters: Order to deploy
  Preview: javascript / Syncs AI Studio chats -> Clean .md in Drive -> Private GitHub Actions -> Incremental PD ... `th`) — from then on, any follow-up tokens added to an existing chat will only render the new turns!

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p13.md
  Part: 13/97 (7.6 KB)
  Files/Parts: Fixing GitHub Actions Workflow Errors [Part 13/13] (2026-11-28)
  User Questions: I updated all the three files. How much are we going to save in comparison with previous method especially for...
  Topics/Chapters: 1. GitHub Actions Free Tier Minutes (2,000 min/month) | 2. GitHub Repository Size & Git History Bloat (Private Repo) | 3. Google Apps Script Quotas & Reliability

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p14.md
  Part: 14/97 (21.8 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 1/19] (2026-11-27)
  User Questions: Thinking of ways to get RAG like functionality in normal Google AI Studio instead of using API with the help o... | Compare method 1 and 2 | How can we optimise the method 2 for accuracy and user experience? | Can we combine method 1 and method 2 to balance their respective weaknesses in one architecture?
  Topics/Chapters: Optimizing Two-Step LLM Routing | First, Two Crucial Rules for GitHub + URL Context | Method 1: The "Saved Prompt + Sharded Bundles" Setup (Best for < 20 Files / Medium KBs) | Method 2: The `llms.txt` Two-Step "Router" (True Retrieval for Large Repos) | Method 3: GitHub Pages + "Google Search Grounding" + "URL Context" (Zero-Manual-URL Search | Method 4: Need Private Repos? Use AI Studio's Native GitHub Sync (or Upload Bundles) | Watch Out for These Gotchas | At a Glance

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p15.md
  Part: 15/97 (24.7 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 2/19] (2026-11-27)
  User Questions: Give me a step by step guide to set up GitHub essentials for the hybrid | Help me to fill the blanks to create repository | Should I create separate folder for .txt and .md files? | I meant the code that you have given in the previous chats for creating new files in repository
  Topics/Chapters: Step 1: Create a Public Repo with This Folder Structure | Step 2: Add the Builder Script (`scripts/build_kb.py`) | Step 3: Add the GitHub Action (`.github/workflows/build-kb.yml`) | Step 4: Verify Permissions & First Build | Step 5: Connect Your 3 Static URLs to Google AI Studio | Screen 1 (General) | Screen 2 (Configuration) | Quick Tip for Adding Folders on Mobile (Next Screen)

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p16.md
  Part: 16/97 (17.4 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 3/19] (2026-11-27)
  User Questions: I already have a private repository in GitHub that gets jobs from Google apps script with 15 minutes trigger t... | Where should I upload a knowledge base before uploading python script?
  Topics/Chapters: First: The Privacy Fork (Public vs. Private) | If You Go with Path A: Connecting Your Existing Pipeline to `ai-kb` | 3 Optimizations Specifically for AI Studio Chat Logs | Updated `scripts/build_kb.py` (Tailored to Your AI Studio Chat Format) | What `llms.txt` Will Look Like for Your Sample Chat | One Small Tip on Organizing `kb/` | Which Subfolder Inside `kb/` Should You Use? | How to Upload Them on Mobile Right Now

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p17.md
  Part: 17/97 (26.0 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 4/19] (2026-11-27)
  User Questions: I have just pasted the python code | I updated them | There is no temperature toggle | How does our RAG perform against Claude, Chatgpt and NotebookLM?
  Topics/Chapters: Fix 1: Update `.github/workflows/build-kb.yml` | Fix 2: Update `build-kb.py` (So It Reads `chats/` Directly) | Check That It Worked | Step 1: Set Up Google AI Studio | Step 2: Test It Right Now (2-Turn Test) | What to Set Instead (Tap the Tune/Sliders Icon at Top Right): | 1. Why Turn 1 Asked You to Paste the 3 URLs | 2. Why `hot-recent.md` Only Showed Chapter 1 of `chats/document.md`

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p18.md
  Part: 18/97 (27.7 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 5/19] (2026-11-27)
  User Questions: Upgrade the script
  Topics/Chapters: How to Apply It | Evidence Scope & Archive Structure | 1. Volume, Year-Wise Consistency & Cross-Chapter Distribution | 2. The Nine Recurring Question-Setting Hooks

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p19.md
  Part: 19/97 (22.5 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 6/19] (2026-11-27)
  User Questions: It read 11 to 18 chapters rather than the scheme chapter
  Topics/Chapters: 3. Chronological Evolution (2019 -> 2026) & Exam-Tier Split | 4. Practical Takeaways: The Examiner's 8-Field Scheme Checklist | What Your Transcript Just Proved | Patched `build-kb.py` (Zero Truncation + Direct Chapter Routing) | Also Update Rule 2 in Your AI Studio System Instructions

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p20.md
  Part: 20/97 (24.3 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 7/19] (2026-11-27)
  User Questions: # Knowledge Base Index (Tier 2 Cold Bundles) # Note: Core docs and recent compact chats are pre-loaded in Tier...
  Topics/Chapters: The Fix (3 Tweaks in `build-kb.py`) | After You Commit

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p21.md
  Part: 21/97 (27.9 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 8/19] (2026-11-27)
  User Questions: # Knowledge Base Index (Tier 2 Cold Bundles) # Note: Core docs and recent compact chats are pre-loaded in Tier...
  Topics/Chapters: The Permanent Fix for `build-kb.py`

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p22.md
  Part: 22/97 (27.5 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 9/19] (2026-11-27)
  User Questions: # Untitled prompt ## You Comprehensive analysis of examiner's question setting pattern for important days ques... | I need it in one turn | Option 1
  Topics/Chapters: Quick Verify After Commit | How to Shave Off That Extra First Turn (3 Turns → 2 Turns) | Option 1: Static "Subject Packs" via URL Context *(Best if You Want Pure GitHub + URL Togg | Option 2: Single Master File (`all-kb.md`) via `+` → Google Drive *(Best for 1-Turn Over E | Option 3: GitHub Pages + Search Grounding *(1-Turn, Zero Pasting — With Indexing Lag)* | Which 1-Turn Route Do You Want? | Step 1: Update `build-kb.py`

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p23.md
  Part: 23/97 (25.7 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 10/19] (2026-11-27)
  User Questions: So, packs are chosen by you. I need flexibility | How to create custom packs.json?
  Topics/Chapters: Step 3: Grab Your 1-Turn Packs & Pin Them! | Step 1: Update `build-kb.py` (Zero Hardcoding + `packs.json` Support) | Step 1: Check Your Exact Auto-Pack Names First | Step 2: Create `packs.json` at the Repo Root | Step 3: Make `packs.json` Auto-Rebuild on Edit | Step 4: Grab Your Custom Pack URLs

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p24.md
  Part: 24/97 (16.7 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 11/19] (2026-11-27)
  User Questions: My knowledge base is going to include many files in the future. How can I work about it? | Before automate the pipeline, I just want to know any compute or storage obstacles for the free tier since I m... | Let's resolve compute issue first. | The reason for creating Google AI Studio - Google drive- Google apps script- GitHub pipeline through private r...
  Topics/Chapters: 1. Keep Every Folder / Pack Under ~250 KB (~7 URLs Max) | 2. Protect `llms.txt` from Crossing 35 KB (Use a "2-Level Index" Later) | 3. Automate Sorting in Your 15-Minute Sync Pipeline | 4. Keep Tier 1 (`core/` and `hot-recent.md`) Strictly Lean | 5. Use the 80/20 Daily Workflow + NotebookLM for Static Archives | 1. Private Repo Compute: GitHub Actions 2,000-Minute Cap *(Will Hit Mid-Month!)* | 2. `ai-kb` Storage & Git History Bloat *(Silent Repo Killer!)* | 3. Google Apps Script Quotas *(90 Min/Day Trigger Limit)*

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p25.md
  Part: 25/97 (21.2 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 12/19] (2026-11-27)
  User Questions: Apps script code: /** * Syncs AI Studio chats -> Clean .md in Drive -> Private GitHub Actions -> Incremental P...

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p26.md
  Part: 26/97 (15.9 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 13/19] (2026-11-27)
  Topics/Chapters: Fix 1: Cache Dependencies in `build-pdfs.yml` (Private Repo) | Fix 2: Batch + Idle-Debounce + Incremental Scan in Google Apps Script | Expected Compute After This Patch

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p27.md
  Part: 27/97 (27.0 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 14/19] (2026-11-27)
  User Questions: Give me the complete updated javascript code; so that, I can paste and delete the old one
  Topics/Chapters: Quick Checklist After Pasting

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p28.md
  Part: 28/97 (27.8 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 15/19] (2026-11-27)
  User Questions: Should I update version in apps script? | Updated it | Compare the 3 choices across various parameters | Choice A
  Topics/Chapters: If You Still Want to Sync the Version (Optional) | 1. Quick Compute Check | 2. Next Up: Storage & Connecting to `ai-kb` (at 50 Chats/Day) | Side-by-Side Comparison | How They Compare on the 5 Things That Matter Most | Practical Recommendation for Your Setup | How You Control What Goes to `ai-kb` | Step 1: Give Apps Script Write Access to `ai-kb` (Important!)

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p29.md
  Part: 29/97 (21.0 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 16/19] (2026-11-27)
  User Questions: I don't know how to edit the token
  Topics/Chapters: Quick Test to Verify End-to-End | Step 1: Check Your Token Prefix in Apps Script | Step 2: Grant Access to `ai-kb` on GitHub | How to Run Your First `ai-kb` Sync Test | What to Look For in the Execution Log

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p30.md
  Part: 30/97 (27.8 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 17/19] (2026-11-27)
  User Questions: I renamed it in drive. But, app script still shows 0 processed
  Topics/Chapters: Quick 2-Step Fix

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p31.md
  Part: 31/97 (27.9 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 18/19] (2026-11-27)
  User Questions: Still no
  Topics/Chapters: Replace Your Code in `Untitled 2.gs` with This Complete Version

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p32.md
  Part: 32/97 (18.2 KB)
  Files/Parts: Optimizing Two-Step LLM Routing [Part 19/19] (2026-11-27)
  Preview: javascript if (blobResp.getResponseCode() !== 201) { console.error(`KB blob failed (${blobResp.getRe ... de `English[KB]` are your AI Studio JSON/chat files or `.md`/`.txt` files, not PDFs or Google Docs.)

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p33.md
  Part: 33/97 (27.9 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 1/25]
  Topics/Chapters: Banking & Insurance General Awareness Compendium | AffairsCloud Self Evaluation Archive · Topic-Wise Previous Year Questions (2019 - 2026) | Included Topic Chapters | 1. RBI & Monetary Policy (224) | 02. Banking & Financial Awareness (642) | 3. Indian Economy & Union Budget (156) | 04. Government Schemes & Initiatives (342) | 5. Appointments & Resignations (139)
  Preview: AFFAIRSCLOUD SELF EVALUATION ARCHIVE Banking & Insurance General Awareness Compendium AffairsCloud S ... tors (WTDs),including the Managing Director and Chief Executive Officer (MD & CEO), on their boards?

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p34.md
  Part: 34/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 2/25]
  Preview: Answer: Private banks and wholly owned subsidiaries of foreign banks SBI PO MAINS Exam 2023 · 2023 · ... on IDBI PGDBF Assistant Manager Exam 2019 · 2019 · Demonetization Process · Static Banking & Finance

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p35.md
  Part: 35/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 3/25]
  Preview: 204. The bi-monthly policy is decided by which of the following? Answer: RBI IDBI PGDBF Assistant Ma ... roup? Answer: UAE IBPS PO Mains Exam 2024 · Shift 2 · 2024 · Cross-border Payments · Current Affairs

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p36.md
  Part: 36/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 4/25]
  Preview: 99. LIC announced that it has raised its shareholding in Bank of Maharashtra from 4.05 per cent to \ ... ich year? Answer: 2002 SBI PO Mains Exam 2023 · 2023 · ETF market history · Static Banking & Finance

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p37.md
  Part: 37/97 (27.9 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 5/25]
  Preview: 224. The District Level Review Committee (DLRC) meetings should be convened by the Lead Banks at lea ... : i.Banking Ombudsman IBPS RRB Clerk Mains Exam · 2021 · Ombudsman Scheme · Static Banking & Finance

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p38.md
  Part: 38/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 6/25]
  Preview: 361. What is the minimum net capital required for setting up a 'New Umbrella Entity' (NUE) in India? ... ollowing state has the maximum number of Operational Special Economic Zones(SEZ)? Answer: Tamil Nadu

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p39.md
  Part: 39/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 7/25]
  Preview: ESIC UDC Mains Exam 2019 · 2019 · Economic Infrastructure · Static Banking & Finance 501. The amount ... r: Perpetual bond SBI Clerk Mains Exam 2019 · Shift 1 · 2019 · Bond Types · Static Banking & Finance

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p40.md
  Part: 40/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 8/25]
  Preview: 622. According to the Insurance regulator, IRDAI data, as on March 31, 2018, the total unclaimed mon ... s 2020 · 2020 · Macroeconomy & Budget 107. GST Compensation in Budget Answer: Not provided in source

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p41.md
  Part: 41/97 (27.9 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 9/25]
  Preview: RBI Assistant Mains 2020 · 2020 · GST Compensation · Current Affairs 108. JSW Energy Ltd plans to in ... rent Affairs 72. What is the National Mission for Hydrogen (NMH) targeted towards? Answer: 2029-2030

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p42.md
  Part: 42/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 10/25]
  Preview: IBPS PO Mains Exam 2024 · Shift 1 · 2024 · Energy Missions · Current Affairs 73. 'BharatNet (Rural B ...  Answer: -Rajasthan. IBPS RRB CLERK Mains Exam 2022 · 2022 · State Welfare Schemes · Current Affairs

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p43.md
  Part: 43/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 11/25]
  Preview: 188. What is Jan Samarth Portal? Answer: Jansamarth is a one stop digital platform for linking gover ... sic Income Answer: Sikkim NIACL AO Mains Exam 2019 · 2019 · State Government Schemes · Covered in AC

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p44.md
  Part: 44/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 12/25]
  Preview: 318. Pradhan Mantri Vaya Vandana Yojana: Minimum Entry Age Answer: 60 years NIACL AO Mains Exam 2019 ... 19 · 2019 · International Leadership · Covered in AC 111. Vikramjit Singh Sahney is the president of

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p45.md
  Part: 45/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 13/25]
  Preview: Answer: International Chamber of Commerce (ICC) - India IBPS RRB PO Mains Exam 2019 · 2019 · Chamber ... tional Prize 2019: Jokha Alharthi wins for Celestial Bodies is related to which country Answer: Oman

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p46.md
  Part: 46/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 14/25]
  Preview: LIC AAO Mains Exam 2019 · 2019 · Literary Awards · Covered in AC 109. Paani film (Marathi) won the b ... mbai (48th) SBI Clerk Mains Exam 2024 - 2025 · Shift 1 · 2025 · Global Power Index · Current Affairs

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p47.md
  Part: 47/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 15/25]
  Preview: 19. According to the World Bank's Logistics Performance Index (LPI) 2023, India has improved its log ... g 2020 Answer: IIT Bombay IBPS RRB Clerk Mains Exam 2019 · 2019 · University Ranking · Covered in AC

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p48.md
  Part: 48/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 16/25]
  Preview: 142. India's rank has slipped five places to 141 among 163 countries on the Global Peace Index 2019. ...  with BSNl? Answer: SBI IBPS RRB Clerk Mains Exam · 2021 · Bharat InstaPay partner · Current Affairs

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p49.md
  Part: 49/97 (27.9 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 17/25]
  Preview: 89. Name the mobile application that was launched by Filpkart? Answer: Shopsy app IBPS RRB PO Mains  ... ) placed all 7 satellites from Singapore into a circular Near \_\_\_\_\_\_\_Orbit (NEO).- Equatorial

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p50.md
  Part: 50/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 18/25]
  Preview: Answer: Not provided in source IBPS Clerk Mains Exam 2023 · 2023 · Space Mission Details · Current A ... eh Answer: Maitri Bridge Repco Bank Clerk Exam 2019 · 2019 · Military Infrastructure · Covered in AC

- URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous/miscellaneous-p51.md
  Part: 51/97 (27.8 KB)
  Files/Parts: Banking & Insurance General Awareness Compendium [Part 19/25]
  Preview: 207. Which of the following space agency is to send Dragonfly drone to explore Titan, Saturn's large ...  Exam 2019 · 2019 · Athlete Profile · Covered in AC 131. The winner of Ranji Trophy Answer: Vidarbha
