# Semantic Cluster: Google Apps Script / ${Sc.Title} / <Exact Topic>
> Cross-Folder Subjects: miscellaneous | Docs: 3
> Core Concepts: google apps script, ${sc.title}, <exact topic>, audio briefing, batch processing, build-kb.yml, bundle, changed
> Cluster URL: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/google-apps-script-sc-title-exact-topic.md

## [miscellaneous] AI Knowledge Bundle Index Retrieva l
- **Summary:** (20 segments) Verification steps for validating automated GitHub Actions workflow runs after deploying index retrieval and script updates. Outlines expected log signatures for vector cache resets in semantic.py, segment-delta execution in distill.py, and audio generation via Gemini TTS. Confirms workflow for appending [KB] tags to drive files to trigger study bundle updates. This update resolves GitHub Actions Step 10 deployment failures and Python script execution errors within the AI Knowledge Bundle pipeline. Workflow configuration `build-kb.yml` is updated to perform clean git resets against origin/main to eliminate rename and content mer
  - Git merge conflict exit code 128 resolved by replacing git pull --rebase with git fetch origin main and git reset --hard origin/main.
  - distill.py batch limits dropped to PACK_MAX_UNITS = 6 and PACK_MAX_CHARS = 75_000 to remain within 180s HTTP timeout window.
  - Error string truncation fixed (err_txt[:320]) to ensure is_daily_quota_error() detects PerDay RPD limit resets accurately.
  - Free-tier 20 RPD Gemini quota resets daily at 1:30 PM IST.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/AI%20Knowledge%20Bundle%20Index%20Retrieva%20l.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-ai-knowledge-bundle-index-retrieva-l-p1.md)

## [miscellaneous] Fixing GitHub Actions Workflow Errors
- **Summary:** (8 segments) Unit 1 presents the complete drop-in implementation of Option A for incremental PDF rendering and stitching. Google Apps Script tracks turn count (tc) and a SHA-256 prefix hash (th) to queue only new delta turns to GitHub Actions when earlier turns are untouched. render.py compiles the delta markdown into PDF bytes using WeasyPrint and MathJax v3, retrieves the base PDF from Google Drive via a get_pdf webhook, and merges them using pypdf. If the existing PDF exceeds 15 MB, it automatically rolls over to a new (Part N).pdf file while preserving previous parts. Analysis of GitHub Actions workflow optimization using incremental rend
  - Apps Script consumer limits: 90 min/day trigger runtime limit, 20,000 URL Fetch calls/day, 6 min script runtime execution limit, and 50 MB UrlFetchApp payload cap.
  - GitHub Actions execution savings: On 500k-token chats, execution minutes drop by 75%–90% per update (~0.7 min vs 2.5–9 min), maintaining monthly consumption around 150–250 mins (~8%–12% of 2,000 free mins).
  - Rendering & Git bloat efficiency: MathJax/WeasyPrint render time is reduced by ~95%+, and Git history commit size drops by ~98% (50x–100x less bloat, pushing ~40–60 KB JSON instead of 2.5–6 MB).
  - PDF rollover safety: Implements a 15 MB PDF size rollover threshold to split multi-part PDFs and prevent Apps Script Drive blob and memory overhead failures.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Fixing%20GitHub%20Actions%20Workflow%20Errors.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md)

## [miscellaneous] Optimizing Two-Step LLM Routing
- **Summary:** (16 segments) Debugged a Google Apps Script automation that processes Google AI Studio chats, generates clean Markdown files, queues PDFs for GitHub workflow rendering, and selectively syncs knowledge base content to a public GitHub repository. Addressed a Drive folder hierarchy bug where typing slashes in folder names created literal flat folder titles at root rather than nested paths. Updated Apps Script traversal logic (resolveKbTarget_) and implemented low-level Git Data API calls for batched commit tree creation. Complete Google Apps Script implementation for orchestrating AI Studio chat syncing to Markdown, PDF generation, and public Kn
  - Folder & File tagging: Detects [kb] and [core] tags on folder names (e.g., English[KB]) up to 6 levels deep in Drive hierarchy, mapping output paths to core/*.md or chats/*/*.md.
  - Dispatch Timing & Thresholds: Debounces PDF builds with 25-minute chat idle time and 4-hour batch intervals; debounces KB syncs with 15-minute idle time, 4-hour batch intervals, and max 25 files per commit payload.
  - Single PDF Size Threshold: Sets MAX_SINGLE_PDF_BYTES to 15 MB (15 * 1024 * 1024 bytes) before splitting chat PDFs into multi-part continuation documents.
  - Text & Artifact Cleaning: Uses placeholder stashing (\u0000CD_n\u0000 for code blocks, \u0000MT_n\u0000 for LaTeX math) during regex text sanitization to prevent corrupting code syntax or equations.
- **Links:** [Primary](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/distilled/miscellaneous/Optimizing%20Two-Step%20LLM%20Routing.md) | [Full Pack](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md)
