# Subject Pack: distilled-miscellaneous (Part 2/3)


---
## FILE: `distilled/miscellaneous/Optimizing Two-Step LLM Routing.md`

# Optimizing Two-Step LLM Routing (Distilled)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-27 | **Engine:** `gemini-3.6-flash+partial` | **Segments:** 16
- **Source:** `chats/Optimizing Two-Step LLM Routing.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/Optimizing%20Two-Step%20LLM%20Routing.md))
- **Concepts:** google apps script, drive chat syncing, github tree api batch commit, knowledge base publishing, pdf generation debouncing, markdown text sanitization, latex math stashing, folder tag resolution, google drive api, github git data api, markdown sync, state management, propertyservice, knowledge base, batch commits

## Segment-by-Segment Notes

### Turns 1-7 (`extractive`)
First, Two Crucial Rules for GitHub + URL Context Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**

- First, Two Crucial Rules for GitHub + URL Context
- Always use `raw.githubusercontent.com` (or GitHub Gist `/raw`), NOT `github.com/user/repo/blob/...`:**
- Public repos only:**
- Method 1: The "Saved Prompt + Sharded Bundles" Setup (Best for < 20 Files / Medium KBs)
- Organize your repo into topic files** (e.g., `docs/architecture.md`, `docs/api-spec.md`, `notes/decisions.md`).

### Turns 8-12 (`extractive`)
The 2 Code Files (Exact Paths Required) `scripts/build_kb.py`** → The Python builder script.

- The 2 Code Files (Exact Paths Required)
- `scripts/build_kb.py`** → The Python builder script.
- `.github/workflows/build-kb.yml`** → The GitHub Action workflow.
- (GitHub Actions only detects workflows inside `.github/workflows/`, and that workflow specifically runs `scripts/build_kb.py`, so those folder names must match exactly.)*
- Your Knowledge Files (`.md` and `.txt`)

### Turns 13-17 (`extractive`)
Your folder is named **`chats/`** at the root (instead of `kb/chats/`). Your Python file is at the root named **`build-kb.py`** (with a hyphen, instead of `scripts/build_kb.py`).

- Your folder is named **`chats/`** at the root (instead of `kb/chats/`).
- Your Python file is at the root named **`build-kb.py`** (with a hyphen, instead of `scripts/build_kb.py`).
- Fix 1: Update `.github/workflows/build-kb.yml`
- Open **`.github/workflows`** → tap **`build-kb.yml`** → tap the **pencil icon (✏️)** to edit.
- Replace everything with this:

### Turns 18-18 (`extractive`)
Auto-Splits Giant Files (<65 KB Chunks):** Splits large books/compendiums like `document.md` cleanly at `#` / `##` chapter boundaries (ignoring `#` inside code blocks) so URL Context reads **100% of every fetched part**  Protects `hot-recent.md`:** Never dumps huge (>40 KB) compendiums into `hot-recent.md`, and caps `hot-recent.md` at 70 KB total (newest chats first) so Turn 1 stays fast and complete.

- Auto-Splits Giant Files (<65 KB Chunks):** Splits large books/compendiums like `document.md` cleanly at `#` / `##` chapter boundaries (ignoring `#` inside code blocks) so URL Context reads **100% of every fetched part** 
- Protects `hot-recent.md`:** Never dumps huge (>40 KB) compendiums into `hot-recent.md`, and caps `hot-recent.md` at 70 KB total (newest chats first) so Turn 1 stays fast and complete.
- Dual-Mode Indexing (`Chats` vs. `Compendiums`):**
- For **AI Studio chats** (`## User` / `## Model`): extracts **User Questions + `###` subheadings**.
- For **Books / Compendiums** (like `document.md`): extracts **`#`, `##`, and `###` chapter titles** so `llms.txt` points straight to the exact chapter part.

### Turns 19-20 (`extractive`)
Untitled prompt Evidence Scope & Archive Structure

- Untitled prompt
- Evidence Scope & Archive Structure
- `FILE: chats/document.md [Part 5/13]`** contains the tail of Chapter 2 (*Banking & Financial Awareness*, Q593–Q642), the entire Chapter 3 (*Indian Economy & Union Budget*, 156 Qs: Q1–Q156), and the start of Chapter 4 (*G
- `FILE: chats/document.md [Part 6/13]`** contains Chapter 4 (*Government Schemes & Initiatives*) Q72–Q286 retrieved before browse snippet truncation.
- `FILE: chats/document.md [Part 7/13]`** begins in Chapter 5 (*Appointments & Resignations*) and continues into Chapter 6 (*Awards & Honours*), confirming that Chapter 4 ends inside Part 6. *(Note: Chapter 4 Q20–Q71 in Pa

### Turns 21-21 (`extractive`)
Knowledge Base Index (Tier 2 Cold Bundles) Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.

- Knowledge Base Index (Tier 2 Cold Bundles)
- Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.
- Part 1’s Table of Contents poisoned Parts 2–23:**
- Body chapter headers didn't match the old regex:**
- The Fix (3 Tweaks in `build-kb.py`)

### Turns 22-23 (`extractive`)
Knowledge Base Index (Tier 2 Cold Bundles) Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.

- Knowledge Base Index (Tier 2 Cold Bundles)
- Note: Core docs and recent compact chats are pre-loaded in Tier 1. Large compendiums are split into full-read <=35KB Cold parts below.
- Why `18. Countries...` still leaked onto Parts 2–23:**
- Why body chapters didn't override it:**
- (Good news: Thanks to the new `Preview:` lines, you can already see right in `llms.txt` that **all 342 questions of Chapter 4 live cleanly inside `Part 9`, `Part 10`, and `Part 11`**!)*

### Turns 24-25 (`extractive`)
Option 1: Static "Subject Packs" via URL Context *(Best if You Want Pure GitHub + URL Toggle)* Pack A (Schemes & Economy):** `schemes-1.md`, `schemes-2.md`, `schemes-3.md`, `economy.md`, `hot-recent.md`

- Option 1: Static "Subject Packs" via URL Context *(Best if You Want Pure GitHub + URL Toggle)*
- Pack A (Schemes & Economy):** `schemes-1.md`, `schemes-2.md`, `schemes-3.md`, `economy.md`, `hot-recent.md`
- Pack B (Static GK, Days, Awards & Sports):** `days.md`, `awards-sports.md`, `static-gk.md`, `hot-recent.md`
- Pack C (Banking & RBI):** `rbi.md`, `banking-1.md`, `banking-2.md`, `banking-3.md`, `hot-recent.md`
- How 1-Turn works:**

### Turns 26-30 (`extractive`)
Auto-Packs by Folder & Chapter (Zero Hardcoding):** Any folder you create (e.g., `chats/quant/`, `chats/coding/`) automatically becomes its own pack (`quant-p1.md`, `coding-p1.md`).

- Auto-Packs by Folder & Chapter (Zero Hardcoding):**
- Any folder you create (e.g., `chats/quant/`, `chats/coding/`) automatically becomes its own pack (`quant-p1.md`, `coding-p1.md`).
- Any multi-chapter book automatically creates **one pack per chapter** using its own TOC title (`ch04-government-schemes-p1..p3.md`, `ch13-important-days-p1.md`, etc.)—works on *any* subject or PDF you upload in the futur
- Optional `packs.json` to Bundle Your Own Custom Packs:**
- One Prompt Supports Both Modes:**

### Turns 31-31 (`extractive`)
Drive saves become instant again (tiny JSONs instead of multi-MB ones), and your AI Studio quota goes much further. Your private converter doesn't have to keep re-rendering a giant 150-page PDF every time you send one new prompt!

- Drive saves become instant again (tiny JSONs instead of multi-MB ones), and your AI Studio quota goes much further.
- Your private converter doesn't have to keep re-rendering a giant 150-page PDF every time you send one new prompt!
- How to Cut Your Private Repo Compute by ~85–90%
- Separate Fast `.md` Conversion from Heavy `.pdf` Rendering
- `.md` conversion (`JSON → .md`)** is pure text parsing—converting 25 AI Studio JSONs in one Python batch takes **< 2 seconds** (or can even run directly inside Google Apps Script using `JSON.parse()` for **0 GitHub minut

### Turns 32-32 (`gemini-3.6-flash`)
This unit addresses key compute overhead and daily quota bottlenecks within a Google Apps Script to private GitHub Actions workflow designed for converting AI Studio chat sessions into Markdown and PDF format. The setup is patched by implementing dependency caching for apt, pip, and MathJax inside the GitHub Action workflow, reducing boot times by ~75%. Google Apps Script is optimized using a 25-minute idle debounce delay, a 4-hour batch trigger policy, incremental Drive search queries based on modified timestamps, and a manual PDF flush function.

- Dependency caching for apt (/tmp/apt-cache), pip (~/.cache/pip), and MathJax (/tmp/mj/node_modules) cuts GitHub Action setup time by ~75%
- PDF queueing is debounced until a chat has been idle for at least 25 minutes (PDF_IDLE_MINUTES: 25)
- GitHub Actions workflow dispatch is batched to run at most once every 4 hours (PDF_BATCH_HOURS: 4), capping monthly usage between 180–250 minutes out of the 2,000-minute free limit
- Incremental Drive folder scanning uses modifiedDate > sinceIso with a 5-minute safety overlap to reduce Apps Script execution to ~1–3 seconds per run
- Apps Script ScriptProperties has a 500 KB total storage cap, capable of holding ~2,000 chat records at ~230 bytes per entry

### Turns 33-36 (`gemini-3.6-flash`)
Presents the complete Google Apps Script codebase for cleaning AI Studio prompts, rendering clean Markdown files, and queuing PDF generation jobs to GitHub Actions. Clarifies Apps Script deployment rules, noting that code updates execute immediately for time-based triggers without requiring Web App redeployment. Evaluates three KB sync architectures (Selective Sync, Auto-Distill, and Raw Sync) across storage growth, Git bloat, LLM turn compatibility, and API reliance.

- Time-driven triggers and manual execution functions run the latest saved Apps Script code automatically without re-deploying the Web App URL.
- Updating an Apps Script Web App without altering its endpoint URL requires selecting 'Manage Deployments' -> Edit (pencil icon) -> 'New version' -> Deploy.
- Choice A (Selective Sync) limits growth to ~5–15 MB/month and preserves 1-Turn pack compatibility; Choice B (Auto-Distill) yields ~15x compression (~4.5 MB/month) but requires API calls; Choice C (Raw 50/day sync) expands at ~67.5 MB/month and risks severe Git bloat.

### Turns 37-37 (`extractive`)
How You Control What Goes to `ai-kb` Tag in filename:** Add **`[kb]`** anywhere in the chat title/filename (e.g., `Percentages Tricks [kb]`) → syncs to `chats/<your-subject-folder>/...` in `ai-kb` (the `[kb]` tag is automatically stripped from the GitHub fi

- How You Control What Goes to `ai-kb`
- Tag in filename:** Add **`[kb]`** anywhere in the chat title/filename (e.g., `Percentages Tricks [kb]`) → syncs to `chats/<your-subject-folder>/...` in `ai-kb` (the `[kb]` tag is automatically stripped from the GitHub fi
- Core cheat sheets:** Add **`[core]`** in the filename (e.g., `Math Formulas [core]`) → syncs to `core/` in `ai-kb` (always loaded in Tier 1 `hot-core.md`).
- Or use a `KB` folder:** Put files inside a folder named **`KB`** inside your AI Studio folder (e.g., `Google AI Studio/KB/Maths/...` or `Google AI Studio/KB/core/...`) → auto-syncs everything inside `KB/` without needing
- Step 1: Give Apps Script Write Access to `ai-kb` (Important!)

### Turns 38-38 (`extractive`)
Step 1: Check Your Token Prefix in Apps Script In Google Apps Script, tap **Project Settings (⚙️ gear icon)** on the left.

- Step 1: Check Your Token Prefix in Apps Script
- In Google Apps Script, tap **Project Settings (⚙️ gear icon)** on the left.
- Scroll down to **Script Properties** and look at `GITHUB_TOKEN`:
- If it starts with **`ghp_`** *(Classic token)* → **You don’t need to change anything!** It already works on both repos.
- If it starts with **`github_pat_`** *(Fine-grained token)* → Follow Step 2 below.

### Turns 39-39 (`gemini-3.6-flash`)
Debugged a Google Apps Script automation that processes Google AI Studio chats, generates clean Markdown files, queues PDFs for GitHub workflow rendering, and selectively syncs knowledge base content to a public GitHub repository. Addressed a Drive folder hierarchy bug where typing slashes in folder names created literal flat folder titles at root rather than nested paths. Updated Apps Script traversal logic (resolveKbTarget_) and implemented low-level Git Data API calls for batched commit tree creation.

- Google Drive UI creates flat folder names containing literal slashes (e.g., 'Google AI Studio/KB/English') when users type path strings instead of creating nested subfolders.
- Apps Script PropertiesService state map tracks file update timestamps (t), Markdown IDs (m), PDF IDs (p), turn counts (tc), and target GitHub KB paths (kbTarget).
- Selective knowledge base publishing filters files by folder context or [kb] / [core] tags, routing outputs to core/ or chats/ directory structures in GitHub.
- Batched commits to GitHub repositories without git CLI rely on GitHub Git Data API endpoint chain: fetch ref SHA -> get base tree SHA -> create blobs -> build tree -> create commit -> patch ref.

### Turns 40-40 (`gemini-3.6-flash`)
Complete Google Apps Script implementation for orchestrating AI Studio chat syncing to Markdown, PDF generation, and public Knowledge Base publishing. The script parses chat JSONs, sanitizes text while preserving math LaTeX and code blocks, and detects [kb] / [core] tags on both files and parent folder names (e.g., English[KB]). It manages dual GitHub repository integrations: queueing PDF build jobs to a private worker repository and executing batched Git tree commits to a public ai-kb repository.

- Folder & File tagging: Detects [kb] and [core] tags on folder names (e.g., English[KB]) up to 6 levels deep in Drive hierarchy, mapping output paths to core/*.md or chats/*/*.md.
- Dispatch Timing & Thresholds: Debounces PDF builds with 25-minute chat idle time and 4-hour batch intervals; debounces KB syncs with 15-minute idle time, 4-hour batch intervals, and max 25 files per commit payload.
- Single PDF Size Threshold: Sets MAX_SINGLE_PDF_BYTES to 15 MB (15 * 1024 * 1024 bytes) before splitting chat PDFs into multi-part continuation documents.
- Text & Artifact Cleaning: Uses placeholder stashing (\u0000CD_n\u0000 for code blocks, \u0000MT_n\u0000 for LaTeX math) during regex text sanitization to prevent corrupting code syntax or equations.


---
## FILE: `distilled/miscellaneous/document - Part 01.md`

# document — Distilled Archive (Part 1/2)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Source Segment:** `chats/document.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/document.md))

### Section 1 (`gemini-3.6-flash`)
This section presents compiled exam questions focusing on RBI operations, monetary policy tools, regulatory frameworks, and financial directives from 2019 to 2026. It details key parameters governing liquidity management, priority sector lending quotas, central bank digital initiatives, and bank penalty mechanisms. Operational details such as account maintenance rules, remittance caps, and money market instrument structures are thoroughly outlined.

- Under the Currency Distribution and Exchange Scheme (CDES), banks receive an incentive of Rs 65 per bag for coin distribution.
- Urban Co-operative Banks have an overall Priority Sector Lending (PSL) target of 60%, while Small Finance Banks must achieve 75%.
- Statutory Liquidity Ratio (SLR) must be maintained by banks on a daily basis, with a statutory maximum ceiling of 40%.
- The Liberalised Remittance Scheme (LRS) allows resident individuals to remit up to USD 250,000 per financial year.
- The minimum maturity period for a Certificate of Deposit (CD) issued by commercial banks in India is 7 days.

### Section 2 (`gemini-3.6-flash`)
This section collates banking and financial awareness previous year questions spanning exam papers from 2019 to 2026. It covers regulatory exposure limits, RBI Act provisions, digital payment parameters, and structural bank metrics. Key highlights include NEFT operating parameters, payment instrument rules, and financial inclusion program definitions.

- NEFT operates 24x7 in 48 half-hourly daily batches; Tier-III to VI PoS cash withdrawal limit is Rs 2,000 per day.
- Urban Co-operative Bank exposure limits are revised to 10% (single borrower) and 25% (group) of Tier-I capital.
- RTGS Unique Transaction Reference (UTR) numbers consist of 22 characters, and BHIM UPI operates in 20 languages.
- Individual Sovereign Gold Bond (SGB) subscription limits range from a minimum of 1 gram to a maximum of 4 kg.
- The minimum equity capital required for setting up a Small Finance Bank (SFB) under the 'on tap' regime is Rs 200 crore.

### Section 3 (`gemini-3.6-flash`)
Unit 2 compiles recent financial regulations, policy updates, and banking exam questions from 2022 to 2024. Critical regulatory thresholds include the Debt Recovery Tribunal (DRT) limit set at Rs 20 Lakhs, e-way bill generation threshold at Rs 50,000, and a minimum Net Owned Fund (NOF) requirement of Rs 10 crore for NBFCs by March 2027. Key digital banking milestones feature Peru becoming the first South American nation to adopt UPI, HDFC Bank issuing India's first Electronic Bank Guarantee with NeSL, and voice-based payments via Hello UPI. Institutional actions include LIC increasing its Bank of Maharashtra stake to 7.10% through a QIP and DICGC launching the Daava Soochak portal to track claims without any time limit for DEA fund refunds.

- A savings or current account turns inoperative if no customer-induced transactions occur for 24 months (2 years).
- Asset Reconstruction Companies (ARCs) must hold a minimum Net Owned Fund (NOF) of Rs 1000 crore to act as Resolution Applicants under the Insolvency and Bankruptcy Code (IBC).
- Foreign Reinsurance Branches (FRBs) had their minimum capital requirements reduced from Rs 100 crore to Rs 50 crore.
- Under amended Prevention of Money Laundering (PMLA) rules, any individual/entity holding a 10% shareholding threshold is considered a beneficial owner.
- Standard transaction limits include Rs 5,000 per transaction for NFC payments, Rs 10,000 for UPI ATM withdrawals, and Rs 50,000 per transaction for walk-in remittances to Nepal.

### Section 4 (`gemini-3.6-flash`)
Unit 1 synthesizes historical General Awareness and Banking Awareness questions from previous years' IBPS PO, RRB, SBI PO, and RBI Assistant Mains exams spanning 2020 to 2022. Key regulatory highlights include DICGC deposit insurance extending up to Rs 5 lakhs (covering 50.9% of total assessable bank deposits), SFBs needing a 15% minimum Capital Adequacy Ratio (CAR), and SEBI's USD 7 billion cap on mutual funds foreign investment. Key institutional developments include IndusInd Bank becoming the first Indian bank to offer cross-border remittances over UPI and Shivalik Mercantile Co-operative Bank transiting into an SFB. Standard operational rules detailed include the 3-month validity for demand drafts, 6-year partial withdrawal timeline for PPF accounts, and Rs 50/g discount on SGB digital applications.

- IndusInd Bank became the 1st Indian bank to go live on UPI for cross-border payments and NRI remittances.
- Small Finance Banks (SFBs) must maintain a minimum Capital Adequacy Ratio (CAR) of 15%, while New Umbrella Entities (NUE) require Rs 500 crore paid-up capital and Rs 300 crore net worth.
- Public Provident Fund (PPF) permits partial withdrawals starting from 6 years, with a minimum required annual deposit of Rs 500.
- Under corporate governance rules, eligible companies must spend at least 2% of their average net profits over the last 3 years on CSR.
- The Advisory Board for Banking Frauds (ABBF), set up by the CVC and chaired by T M Bhasin, examines banking frauds exceeding Rs 50 crore.

### Section 5 (`gemini-3.6-flash`)
This collection covers memory-based questions from 2019-2026 banking and insurance exams focusing on financial product terminology, regulatory mechanisms, legal frameworks, and digital banking platforms. Key structural details covered include public sector bank mergers, ownership breakdowns for Regional Rural Banks, insurance actuarial metrics like Human Life Value (HLV), and transaction identifiers like CVV, MMID, and IFSC codes. Macroeconomic indicators such as GDP definitions, WPI/CPI indices, and national accounts publication norms are also cataloged.

- Regional Rural Banks (RRBs) are co-owned in a 50:15:35 shareholding ratio by the Central Government, State Government, and Sponsor Bank respectively.
- The standard validity period of a cheque is 3 months from the date of issue.
- Commercial Paper in global financial markets is an unsecured promissory note with a maximum maturity of 270 days.
- Small Finance Banks and Bharat Bill Payment Operating Units (BBPOUs) require a minimum capital/net worth threshold of Rs. 100 crore.
- Under section 80C of the Income Tax Act, the maximum aggregate tax deduction limit for eligible investments is Rs. 1.5 lakh.
- Negotiable instruments allow 3 grace days when calculating the due date of a bill of exchange.

### Section 6 (`gemini-3.6-flash`)
This segment compiles historical exam questions from 2019 through 2026 focusing on the Indian Economy, Union Budget allocations, taxation, export statistics, and key flagship government schemes. It details critical metrics and guidelines for social welfare and infrastructure programs including PMMY, DAY-NRLM, SMILE, PMJJBY, and PM SVANidhi. The compilation also highlights sector-specific policies such as FDI limits, Sarfaesi threshold revisions, and agricultural pricing structures.

- Spices Board of India operates under the Ministry of Commerce and Industry.
- Under DAY-NRLM, the minimum number of members permitted in a Self-Help Group (SHG) in remote/tribal areas is 5 members.
- PMJJBY entry age limit is 18 to 50 years with an annual premium of Rs. 436.
- Under Budget 2021, the minimum loan size for debt recovery under the SARFAESI Act 2002 was reduced from Rs. 50 lakhs to Rs. 20 lakhs.
- The approved FDI limit for the Defence sector under approved routes was raised to 74%.
- The 11-digit IFSC code reserves its 5th character as '0' (zero) for future use.

### Section 7 (`gemini-3.6-flash`)
This segment detailed government welfare initiatives, infrastructure targets, and key policy parameters asked in major bank examinations from 2021 to 2024. Key topics covered include funding limits for startup funds, financial outlays for PLI schemes, and scheme operational durations. It highlights parameters of flagship programs like PMAY-G, National Quantum Mission, and PM-JANMAN alongside MSME support frameworks.

- PMAY-G implementation for FY 2024-2029 has an outlay of Rs 3,06,137 crore, including a state share of Rs 1 Lakh crore.
- Navratna status allows IREDA to invest up to Rs 1,000 crore without prior GoI approval, while Fund of Funds for Startups (FFS) was approved with Rs 10,000 crore corpus.
- National Quantum Mission is launched for an 8-year duration, and PRITHVI scheme spans 2021 to 2026.
- Mahila Samman Savings Certificate (MSSC) allows partial withdrawals up to 40% of the eligible balance.
- Stand-Up India Scheme loans are repayable over 7 years with a maximum moratorium period of 18 months.

### Section 8 (`gemini-3.6-flash`)
This segment compiles memory-based questions on central government schemes and major leadership appointments from bank mains exams between 2019 and 2026. Key scheme data includes financial targets, age limits, and organizational managers, such as PMJDY financial inclusion parameters and Agriculture Infrastructure Fund allocations. It also tracks historical and recent appointments across regulatory bodies, international agencies, financial institutions, and central ministries.

- Spectrum auction in Dec 2020 was approved for Rs 3,92,332.70 crore offering a total of 2251.25 MHz.
- Agriculture Infrastructure Fund has a financial outlay of Rs 1 Lakh crore for the duration of FY 2020 to 2029.
- Pradhan Mantri Laghu Vyapari Maan-Dhan Yojana offers Rs 3,000 monthly pension for age group 18-40 years with GST turnover limit up to Rs 1.5 crore.
- Under PMJDY, one woman per SHG is eligible for an overdraft limit of Rs 5,000, while general PMJDY accounts offer an overdraft up to Rs 10,000.
- Key 2025-2026 appointments: Shaji K.V. (NABARD Chairman), Pralhad Joshi (MNRE Minister), R. Doraiswamy (LIC MD & CEO), and Ravneet Kaur (CCI Chair).

### Section 9 (`gemini-3.6-flash`)
This section consolidates high-frequency exam questions spanning 2019 to 2026 covering key administrative appointments, civilian and domain-specific awards, and major international summits. High-profile national and international developments include the 72nd National Film Awards hosted in Ekta Nagar, Gujarat, and key Nobel Prize milestones across physics, chemistry, literature, and economics. International event venues and themes are detailed, such as the 17th BRICS Summit in Rio de Janeiro, COP 28 in the UAE, COP 29 in Azerbaijan, and the WEF 2025 theme 'Collaboration for the Intelligent Age'.

- The 72nd National Film Awards were presented in Ekta Nagar, Gujarat, with 'Article 370' among the winning films.
- Nobel Prizes are awarded across six categories (excluding Mathematics), including attosecond science (Physics 2023) and Lithium-Ion battery development (Chemistry 2019).
- Booker Prize awards a prize money of £50,000, while Vigyan Ratna represents the lifetime achievement category of Rashtriya Vigyan Puraskar.
- Rio de Janeiro, Brazil hosted the 17th BRICS Summit (2025), while France hosted the inaugural International Space Summit 2026.
- WEF 55th Annual Meeting (2025) in Switzerland centered on the theme 'Collaboration for the Intelligent Age'.

### Section 10 (`gemini-3.6-flash`)
A comprehensive compilation of competitive examination questions spanning 2019 to 2026 focusing on global and national summits, economic outlooks, and multi-sectoral indices. Key details highlight international events such as G20 hostings (Japan 2019, Saudi Arabia 2020, India 2022) and UN/WEF conferences alongside domestic urban rankings like Swachh Vayu Survekshan (Lucknow ranked 1st in 2026 for >10L population). Additionally, major economic indicators and index rankings are documented, including India's 38th rank in the WIPO Global Innovation Index 2025, NABARD NAFIS rural household average income of Rs 12,698, and IMF's 3.0% global growth projection for 2026.

- Lucknow secured 1st rank in Swachh Vayu Survekshan 2026 for cities with population above 10 lakh.
- IMF July 2026 WEO projected global economic growth rate at 3.0%, while S&P upgraded India's credit rating to BBB in August 2025.
- According to WIPO's Global Innovation Index 2025, India ranked 38th globally; NABARD's NAFIS reported average monthly rural household income of Rs 12,698 in FY22-23.
- India ranked 2nd globally in the supply of seafarers under the BIMCO-ICS Seafarer Workforce Report 2026.
- Global Peace Index 2025 named Iceland as the most peaceful country, while USA ranked 1st in Network Readiness Index 2024.

### Section 11 (`gemini-4-hydrogen`)
This unit spans three General Awareness sections across 2019–2026 banking mains exams: the conclusion of 2019 Global Reports and Indices, the complete 135-question MoUs, Partnerships, and Acquisitions archive, and the opening 2026 Science, Technology, and Defence questions. It tracks major bank stake acquisitions, multilateral development loans, fintech and UPI global tie-ups, and corporate mergers alongside sovereign and international infrastructure agreements. Notable 2026 updates include RBI's 9.99% stake approval for LIC in ICICI Bank, NIPL's UPI expansion to Uzbekistan, and ISRO-CNES collaboration on TRISHNA.

- Banking stake acquisitions and mergers: RBI approved LIC to acquire up to 9.99% in ICICI Bank (Sept 2026) and SBIFML up to 9.99% in IndusInd Bank; PNB amalgamated with OBC and United Bank of India; LVB merged with Indiabulls Housing Finance; IndusInd Bank merged with BFIL; and RXIL was formed as a SIDBI-NSE JV on Feb 25, 2016.
- Multilateral and EV financing deals: World Bank and SIDBI launched a USD 1 billion default guarantee fund for 2/3-wheeler EVs alongside a USD 300 million NITI Aayog EV risk-sharing instrument; ADB signed a USD 350 million SMILE logistics loan and USD 451 million (TN CKIC) / USD 200 million (Maharashtra roads) loans; IFC extended USD 500 million each to Axis Bank (blue finance) and HDFC Bank (SHG microloans).
- 2025-2026 banking and fintech MoUs: PNB launched LUXURA Metal and Parakram Credit Cards with the Indian Army and partnered with BHASHINI; BoB tied up with Mizuho Bank for M&A financing; NIPL partnered with Uzbekistan (Aug 2026) and Universal Postal Union (July 2025) for UPI; and India-EU Marine Plastic Agreement totals Rs. 391 crore.
- Corporate M&A and investments: Tata Steel merged 7 metal companies and committed GBP 1.2 billion at Port Talbot; HSBC AMC acquired 100% of L&T Investment Management for USD 425 million; Manipal Hospitals acquired Columbia Asia for Rs. 2,100 crore; ArcelorMittal Nippon Steel committed Rs. 60,000 crore at Hazira; and CCI approved the Zee-BEPL-Sony merger.
- 2019 indices and 2026 science/infra highlights: India ranked 141/163 in Global Peace Index 2019 (Iceland 1st) and 78th in Global Corruption Index 2019, while HDFC Bank topped Forbes World's Best Bank survey; in 2026, GRSE built ORV Sagar Manthan, South Central Railway achieved 100% electrification, Prasar Bharati launched WAVES OTT, and New Pamban Bridge is India's first vertical lift sea bridge.

### Section 12 (`gemini-4-hydrogen`)
This unit compiles previous year General Awareness questions from 2019 to 2026 banking and insurance mains examinations covering Science, Technology, Space Missions, Infrastructure, and Defence. It spans ISRO and global space milestones, indigenous naval and missile platforms, bilateral and multilateral military exercises, and emerging AI, digital, and clean-energy initiatives. Key focus areas include exact orbital altitudes, project costs, missile ranges, ship classes, and institutional partnerships frequently tested in SBI PO, IBPS PO, RBI, and LIC exams.

- Space benchmarks: Union Cabinet approved ISRO's Third Launch Pad at SDSC Sriharikota at Rs. 3984.86 crore; Orbital Venus Mission is targeted for 2028; Gaganyaan targets 400 km orbit, SSLV-D2 targeted 450 km circular orbit, XPoSaT was PSLV-C58's 60th mission (260 tons), Aditya-L1 stays 16 days in Earth-bound orbit, and JWST sits 1.5 million km from Earth.
- Ocean and domestic tech milestones: Matsya 6000 is India's first crewed deep-sea submersible (3 humans), BRO built the world's highest motorable road at Mig La Pass (Oct 2025), Bhashini targets 22 Indian languages, BHISHM Cubes treat up to 200 emergency patients, and KLI submarine cable links Kochi to 11 Lakshadweep islands.
- Defence platforms and ranges: Pralay missile range is 150 to 500 km; INS Vagir is Kalvari-class (Project 75), INS Imphal is 3rd Project 15B Visakhapatnam-class ship, INS Vela is 4th Scorpene-class submarine, INS Nistar is India's first indigenous Diving Support Vessel, and C-Dome is the naval version of Israel's Iron Dome.
- Key military exercises: Zapad 9th edition (Russia and Belarus), Bright Star (Egypt), Surya Kiran (India-Nepal), LA PEROUSE (France-hosted), Nomadic Elephant (India-Mongolia), Yudh Abhyas and Vajra Prahar (India-US), Dustlik (India-Uzbekistan), Garuda (India-France), Pitch Black (India-Australia), Simbex (India-Singapore), Mitra Shakti (India-Sri Lanka), and Ekuverin (India-Maldives).
- AI, rail, and tech acronyms: AADIVANI is MoTA's AI tribal language translator, Sayuj is STPI's startup AI platform, SARAH stands for Smart AI Resource Assistant for Health (WHO), KAVACH is deployed on 1,465 route km, RFID powers FASTag, and NavIC's C stands for Constellation.
