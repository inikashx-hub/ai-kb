# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 10/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 10/31]

```python
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None

                body_parts = split_plain_large_body(body, MAX_PART_BYTES - 1500)
                total_parts = len(body_parts)
                for idx, part_body in enumerate(body_parts, start=1):
                    part_label = f"[Part {idx}/{total_parts}]" if total_parts > 1 else ""
                    part_info = extract_doc_info(path, part_body, fallback_title=top_info["title"])
                    item = {
                        "path": path,
                        "body": part_body,
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if sub_pack:
                        add_pack_item(
                            sub_pack, subj_slug, subj_label,
                            sub_title, sub_sort,
                            item, top_info["title"],
                        )

    hot_core_urls = write_hot_core_bundles(hot_core_items)

    all_pack_sources = dict(auto_packs)
    if hot_core_items:
        all_pack_sources["core"] = hot_core_items

    custom_packs: dict[str, list[dict]] = {}
    if PACKS_CONFIG.exists():
        cfg = json.loads(PACKS_CONFIG.read_text(encoding="utf-8"))
        for custom_name, patterns in cfg.items():
            matched_items = []
            for src_name, src_items in sorted(all_pack_sources.items()):
                if any(fnmatch(src_name, pat) for pat in patterns):
                    matched_items.extend(src_items)
            if matched_items:
                cname = f"custom-{sanitize_slug(custom_name)}"
                custom_packs[cname] = matched_items
                register_pack_meta(cname, "custom", "Custom Combos", prettify_label(custom_name), f"90_custom_{cname}")
                pack_meta[cname]["files"] = [f"Matched: {', '.join(patterns)}"]

    combined_packs = {**auto_packs, **custom_packs}
    pack_urls, pack_index_urls, doc_to_pack_urls, pack_related_urls = write_static_packs(combined_packs, pack_meta, graph)

    inject_links_into_distilled(graph, doc_to_pack_urls)
    semantic_clusters = write_semantic_bundles(graph, doc_to_pack_urls, journal)
    doc_to_cold_urls = write_2level_llms_index(cold_groups, hot_core_urls, graph, doc_to_pack_urls, semantic_clusters)

    recent_text = build_hot_recent_text(recent_docs, distilled_by_source, doc_to_pack_urls, doc_to_cold_urls)
    (OUT_DIR / "hot-recent.md").write_text(recent_text, encoding="utf-8")

    search_items = build_search_index(graph, doc_to_pack_urls, journal)

    ordered_pack_names = sorted(pack_urls.keys(), key=lambda n: (pack_meta[n]["sort_key"], n))

    pack_lines = [
        "# 1-Turn Dynamic Packs (Grouped by Subject)",
        "# Packs > 20 parts automatically use a 1-URL Topic Index so they fit AI Studio's URL Context cap.",
        "",
    ]
    by_subject_lines: dict[str, list[str]] = {}
    current_subject = None

    for pname in ordered_pack_names:
        urls = pack_urls[pname]
        idx_urls = pack_index_urls.get(pname, [])
        meta_p = pack_meta[pname]
        s_slug = meta_p["subject_slug"]
        s_label = meta_p["subject_label"]

        if s_label != current_subject:
            pack_lines.append("# ========================================")
            pack_lines.append(f"# SUBJECT: {s_label}")
            pack_lines.append("# ========================================")
            pack_lines.append("")
            current_subject = s_label

        if idx_urls:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} Parts — Topic Index)",
                *idx_urls,
                "Read the Topic Index above via URL context and output ONLY the 1 to 8 most relevant Part URLs for my question.",
                "",
            ]
        else:
            block = [
                f"## PACK: {meta_p['title']} [{pname}] ({len(urls)} URLs)",
                *urls,
                "Read every URL above via URL context and answer my question with exact FILE citations.",
                "",
            ]

        pack_lines.extend(block)
        by_subject_lines.setdefault(
            s_slug,
            [f"# 1-Turn Packs — Subject: {s_label}", ""],
        ).extend(block)

    (OUT_DIR / "packs-list.txt").write_text("\n".join(pack_lines), encoding="utf-8")
    for s_slug, s_lines in by_subject_lines.items():
        (PACKS_DIR / f"list-{s_slug}.txt").write_text("\n".join(s_lines), encoding="utf-8")

    seen_subj = {slug: label for slug, label in CORE_SUBJECTS}
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        if m["subject_slug"] not in seen_subj:
            seen_subj[m["subject_slug"]] = m["subject_label"]

    html_packs = []
    for pname in ordered_pack_names:
        m = pack_meta[pname]
        files_preview = ", ".join(m["files"][:3]) + ("..." if len(m["files"]) > 3 else "")
        html_packs.append(
            {
                "name": pname,
                "title": m["title"],
                "subject_slug": m["subject_slug"],
                "subject_label": m["subject_label"],
                "urls": pack_urls[pname],
                "index_urls": pack_index_urls.get(pname, []),
                "related_urls": pack_related_urls.get(pname, []),
                "summary": files_preview,
            }
        )

    html_payload = {
        "repo": REPO,
        "built": TODAY.isoformat(),
        "quick": {
            "llms": f"{RAW_BASE}/_ai_bundles/llms.txt",
            "semantic": f"{RAW_BASE}/_ai_bundles/llms-semantic.txt",
            "core": hot_core_urls[0],
            "core_urls": hot_core_urls,
            "recent": f"{RAW_BASE}/_ai_bundles/hot-recent.md",
        },
        "subjects": [{"slug": k, "label": v} for k, v in seen_subj.items()],
        "packs": html_packs,
        "semantic_clusters": semantic_clusters,
        "search_items": search_items[:500],
        "journey": build_journey_payload(journal),
    }
    html_text = build_one_tap_html(html_payload)
    (OUT_DIR / "packs.html").write_text(html_text, encoding="utf-8")
    Path("index.html").write_text(html_text, encoding="utf-8")
    if not Path(".nojekyll").exists():
        Path(".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {len(pack_urls)} pack(s) across {len(seen_subj)} subject(s), "
        f"{len(distilled_by_source)} distilled chat(s), {len(cold_groups)} cold group(s), "
        f"{len(semantic_clusters)} semantic cluster(s), and {len(list(TOPICS_DIR.glob('*.txt')))} topic index(es)."
    )

if __name__ == "__main__":
    main()
```

---

### Updated `.github/workflows/build-kb.yml` (Preserves `packs.json` Input Config)

*(Notice `packs.json` is watched under `on.push.paths` and **not** overwritten/staged by `git add`.)*

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "kb/**"
      - "core/**"
      - "packs.json"
      - ".github/scripts/**"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: build-ai-kb
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Run packed distillation (distill.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "13.0"
        run: python .github/scripts/distill.py

      - name: Build inter-URL semantic graph & synthesis (semantic.py)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python .github/scripts/semantic.py

      - name: Build bundles, semantic packs & Pages UI (build-kb.py)
        run: python .github/scripts/build-kb.py

      - name: Commit generated KB artifacts
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git pull --rebase origin main || true
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if ! git diff --cached --quiet; then
            git commit -m "Rebuild distilled, semantic links & KB bundles [skip ci]"
            git push origin main
          else
            echo "No changes to commit."
          fi

      - name: Setup GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: "."

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

---

## User

Can I delete this old javascript file?

---

## Model

### Can you delete this old JavaScript file?
* **Yes — if you have two `.gs` files in the same Google Apps Script project** (for example `Code.gs` + `Untitled.gs`), **you must keep only ONE `.gs` file and delete the duplicate**. Apps Script shares a single global namespace across all `.gs` files, so having two files with `const CONFIG`, `syncCleanMarkdown`, or `doPost` causes identifier collisions or silent function overrides.
* **Do NOT delete its logic in favor of my previous `Untitled.gs` draft!** Just like your `build-kb.py`, this `11:06AM` script is actually newer and already contains important improvements we must keep:
  1. Uses your live `ScriptProperties` keys (`last_scan_iso`, `last_pdf_dispatch_ts`, `last_kb_dispatch_ts`, `sync_state_file_id_v2`).
  2. Has `collectCandidateFiles_()` (detects files moved **out** of `[KB]` folders and trashed files via `clearedKbIds` + `kbByFolder`), `drainAllKb` (`flushKbSyncNow()`), `oversize` skipping, and `doPostTs` concurrency protection in `saveSyncStatePatch_()`.
* **The only 2 things missing in your `11:06AM` file are:**
  1. The **CommonMark line-by-line fence parser** in `cleanTextArtifacts_()` (your `11:06AM` file still has `/```[\s\S]*?```/`, which breaks whenever exported code contains backtick regexes like in `distill.py`).
  2. The **`stopPdfFloodAndRestoreBaseline()` + `baselineSettled` guard** (so legacy `md_sync_*` records without `p` don't flood Phase 2).

---

### Complete Merged `.gs` File (Your `11:06AM` Script + Both Fixes)

*(Delete any duplicate `.gs` file in your Apps Script project, paste this into your single remaining `.gs` file, save, run `stopPdfFloodAndRestoreBaseline` once if any legacy PDFs are still un-settled, then **Deploy → Manage deployments → Edit → New version**.)*

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs + Selective Batched Public KB Sync (Choice A)
 * Built directly on your 11:06AM Code.gs/render.py contract + CommonMark fence fix + baseline flood protection.
 * Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Project Settings -> Script Properties.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',
  STATE_FILE_NAME: '_sync_state.json',

  // Private PDF Worker Repo
  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  // Public Selective Knowledge Base Repo (Choice A)
  KB_GITHUB_OWNER: 'inikashx-hub',
  KB_GITHUB_REPO: 'ai-kb',
  KB_GITHUB_BRANCH: 'main',
  KB_FOLDER_NAME: 'KB',
  KB_TAG_REGEX: /\[kb\]/i,
  KB_CORE_TAG_REGEX: /\[core\]/i,
  KB_IDLE_MINUTES: 15,
  KB_BATCH_HOURS: 4,
  KB_MAX_BATCH_FILES: 25,

  INCLUDE_THOUGHTS: false,
  INCLUDE_METADATA: true,
  STATE_FILE_ID_KEY: 'sync_state_file_id_v2',
  SCAN_STATE_KEY: 'last_scan_iso',
  DISPATCH_STATE_KEY: 'last_pdf_dispatch_ts',
  KB_DISPATCH_STATE_KEY: 'last_kb_dispatch_ts',

  PDF_IDLE_MINUTES: 25,
  PDF_BATCH_HOURS: 4,
  PDF_MAX_JOBS_PER_RUN: 10,
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024,
  MAX_JSON_BYTES: 15 * 1024 * 1024
};

function getSecrets_() {
  const props = PropertiesService.getScriptProperties();
  const token = (props.getProperty('GITHUB_TOKEN') || '').trim();
  const kbToken = (props.getProperty('AI_KB_TOKEN') || token).trim();
  const secret = (props.getProperty('CALLBACK_SECRET') || '').trim();
  if (!token || !secret) {
    throw new Error('Missing GITHUB_TOKEN or CALLBACK_SECRET in Project Settings -> Script Properties.');
  }
  return { token, kbToken, secret };
}

function hashTurns_(turns) {
  const raw = JSON.stringify(turns);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
}

function syncCleanMarkdown() {
  syncCleanMarkdown_({ forcePdfFlush: false, forceKbFlush: false, drainAllKb: false });
}

function flushPendingPdfsNow() {
  syncCleanMarkdown_({ forcePdfFlush: true, forceKbFlush: false, drainAllKb: false });
}

function flushKbSyncNow() {
  syncCleanMarkdown_({ forcePdfFlush: false, forceKbFlush: true, drainAllKb: true });
}

function syncCleanMarkdown_(opts) {
  const options = opts || {};
  const forcePdfFlush = Boolean(options.forcePdfFlush);
  const forceKbFlush = Boolean(options.forceKbFlush);
  const drainAllKb = Boolean(options.drainAllKb);

  const cache = CacheService.getScriptCache();
  if (cache.get('gh_sync_running')) return;
  cache.put('gh_sync_running', '1', 300);

  const startTime = Date.now();
  const fullScan = forcePdfFlush || forceKbFlush;

  try {
    const { token, kbToken } = getSecrets_();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const rootId = DriveApp.getRootFolder().getId();
    const props = PropertiesService.getScriptProperties();

    const state = loadSyncState_(props, mdFolder);
    const lastScanIso = props.getProperty(CONFIG.SCAN_STATE_KEY) || '';
    const sinceIso = (!fullScan && lastScanIso)
      ? new Date(Math.max(0, new Date(lastScanIso).getTime() - 5 * 60 * 1000)).toISOString()
      : '';
    const scanWindowEndIso = new Date().toISOString();

    const sourceData = collectCandidateFiles_(mdFolder, pdfFolder, state, sinceIso, fullScan);
    let patchedFiles = {};
    let patchedCount = 0;
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive (0 GitHub minutes)
    for (const item of sourceData.files) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      const file = item.file;
      if (file.isTrashed()) continue;
      if (file.getName() === CONFIG.STATE_FILE_NAME) continue;

      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (/\.(pdf|png|jpe?g|gif|webp|mp4|mp3|wav|zip|tar|gz)$/i.test(file.getName())) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const prev = state.files[id] ? Object.assign({}, state.files[id]) : {};

      const baseName = cleanName_(file.getName());
      const kbInfo = resolveKbTarget_(file, baseName, rootId);
      const targetKbPath = kbInfo.targetPath || '';
      const kbByFolder = Boolean(kbInfo.byFolder);
      const isPlainText = /\.(md|txt)$/i.test(file.getName());

      const needsMd = !prev.oversize && (prev.t !== updatedMs || !prev.m);
      const needsKbPathSync =
        (targetKbPath !== (prev.kbTarget || '')) ||
        (targetKbPath !== (prev.kbP || '')) ||
        (kbByFolder !== Boolean(prev.kbByFolder));

      if (!needsMd && !needsKbPathSync) continue;

      if (isPlainText) {
        if (targetKbPath) {
          prev.t = updatedMs;
          prev.m = id;
          prev.isPlainText = true;
          prev.kbTarget = targetKbPath;
          prev.kbByFolder = kbByFolder;
        } else {
          delete prev.kbTarget;
          prev.kbByFolder = false;
        }
        state.files[id] = prev;
        patchedFiles[id] = prev;
        patchedCount++;
      } else {
        if (needsMd) {
          if (file.getSize() > CONFIG.MAX_JSON_BYTES) {
            prev.t = updatedMs;
            prev.oversize = true;
            state.files[id] = prev;
            patchedFiles[id] = prev;
            patchedCount++;
            continue;
          }

          let rawStr = file.getBlob().getDataAsString('UTF-8');
          let data;
          try { data = JSON.parse(rawStr); } catch (e) { rawStr = null; continue; }
          rawStr = null;
          if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) { data = null; continue; }

          const chat = extractCleanChat_(data, file);
          data = null;
          const mdName = `${baseName}.md`;
          let fullMdText = renderCleanMd_(chat);

          let mdId = prev.m || null;
          if (!mdId) {
            const byName = mdFolder.getFilesByName(mdName);
            while (byName.hasNext()) {
              const ef = byName.next();
              if (!ef.isTrashed()) { mdId = ef.getId(); break; }
            }
          }
          let updated = false;
          if (mdId && !prev.isPlainText) {
            try {
              const ex = DriveApp.getFileById(mdId);
              if (!ex.isTrashed()) {
                ex.setContent(fullMdText);
                if (ex.getName() !== mdName) ex.setName(mdName);
                updated = true;
              }
            } catch (e) {}
          }
          if (!updated) mdId = mdFolder.createFile(Utilities.newBlob(fullMdText, 'text/markdown', mdName)).getId();
          fullMdText = null;

          prev.t = updatedMs;
          prev.m = mdId;
          prev.isPlainText = false;
          prev.oversize = false;
          delete prev.baselineSettled;
          mdCount++;
        }

        if (targetKbPath) prev.kbTarget = targetKbPath;
        else delete prev.kbTarget;
        prev.kbByFolder = kbByFolder;

        state.files[id] = prev;
        patchedFiles[id] = prev;
        patchedCount++;
      }

      if (patchedCount >= 20) {
        saveSyncStatePatch_(props, mdFolder, patchedFiles, null, startTime);
        patchedFiles = {};
        patchedCount = 0;
      }
    }

    // Clear KB targets for files trashed or moved out of KB folders
    for (const id of sourceData.clearedKbIds) {
      if (!state.files[id]) continue;
      const prev = Object.assign({}, state.files[id]);
      delete prev.kbTarget;
      prev.kbByFolder = false;
      state.files[id] = prev;
      patchedFiles[id] = prev;
      patchedCount++;
    }

    if (patchedCount > 0 || sourceData.folderSignaturesDirty) {
      saveSyncStatePatch_(
        props,
        mdFolder,
        patchedFiles,
        sourceData.folderSignaturesDirty ? sourceData.newFolderSignatures : null,
        startTime
      );
    }

    if (!paused && !fullScan) {
      props.setProperty(CONFIG.SCAN_STATE_KEY, scanWindowEndIso);
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing (Exact render.py schema)
    const lastPdfMs = Number(props.getProperty(CONFIG.DISPATCH_STATE_KEY) || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      const pdfPatches = {};
      const candidates = [];

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || prev.isPlainText || prev.oversize) continue;
        if (prev.baselineSettled && prev.pt === prev.t) continue;
        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;
        candidates.push({ id, t: prev.t });
      }
      candidates.sort((a, b) => b.t - a.t);

      for (const cand of candidates) {
        if (queuedPdfCount >= CONFIG.PDF_MAX_JOBS_PER_RUN) break;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        const id = cand.id;
        const prev = Object.assign({}, state.files[id]);

        let file;
        try { file = DriveApp.getFileById(id); } catch (e) { continue; }
        if (file.isTrashed() || file.getSize() > CONFIG.MAX_JSON_BYTES) continue;

        const updatedMs = file.getLastUpdated().getTime();
        if (!forcePdfFlush && (Date.now() - updatedMs < pdfIdleMs)) continue;

        const baseName = cleanName_(file.getName());

        // Self-heal missing prev.p if settled PDF already exists in AI Studio PDF folder
        if (!prev.p && prev.pt === updatedMs) {
          const exIt = pdfFolder.getFilesByName(`${baseName}.pdf`);
          if (exIt.hasNext()) {
            const ef = exIt.next();
            if (!ef.isTrashed()) {
              prev.p = ef.getId();
              state.files[id] = prev;
              pdfPatches[id] = prev;
              continue;
            }
          }
        }

        let rawStr = file.getBlob().getDataAsString('UTF-8');
        let data;
        try { data = JSON.parse(rawStr); } catch (e) { rawStr = null; continue; }
        rawStr = null;
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) { data = null; continue; }

        const chat = extractCleanChat_(data, file);
        data = null;
        const fullMdText = renderCleanMd_(chat);

        const fullTc = chat.turns.length;
        const fullTh = hashTurns_(chat.turns);
        let mode = 'full', part = 1, partStartTc = 0, expectedTc = 0, existingPdfId = null;
        let pdfName = `${baseName}.pdf`, turnsForPdf = chat.turns, jobMdText = fullMdText, skipQueue = false;

        if (prev.p && typeof prev.tc === 'number' && prev.tc > 0 && prev.tc <= fullTc && prev.th) {
          const prefixHash = hashTurns_(chat.turns.slice(0, prev.tc));
          if (prefixHash === prev.th) {
            try {
              const existingPdf = DriveApp.getFileById(prev.p);
              if (!existingPdf.isTrashed()) {
                const curPart = prev.part || 1;
                const curPdfName = curPart > 1 ? `${baseName} (Part ${curPart}).pdf` : `${baseName}.pdf`;
                if (fullTc === prev.tc) {
                  if (existingPdf.getName() !== curPdfName) existingPdf.setName(curPdfName);
                  prev.pt = updatedMs;
                  skipQueue = true;
                } else if (existingPdf.getSize() < CONFIG.MAX_SINGLE_PDF_BYTES) {
                  mode = 'append'; part = curPart; partStartTc = prev.partStartTc || 0;
                  expectedTc = prev.tc; existingPdfId = prev.p; pdfName = curPdfName;
                  turnsForPdf = chat.turns.slice(prev.tc);
                  jobMdText = renderContinuationMd_(chat, turnsForPdf, prev.tc, fullTc, null);
                } else {
                  mode = 'new_part'; part = curPart + 1; partStartTc = prev.tc;
                  expectedTc = prev.tc; existingPdfId = null; pdfName = `${baseName} (Part ${part}).pdf`;
                  turnsForPdf = chat.turns.slice(prev.tc);
                  jobMdText = renderContinuationMd_(chat, turnsForPdf, prev.tc, fullTc, part);
                }
              }
            } catch (e) {}
          }
        }

        if (!skipQueue) {
          const assets = collectAssets_(turnsForPdf);
          let jobPayload = {
            sourceId: id, updatedMs, baseName, pdfName, mode, existingPdfId,
            expectedTc, nextTc: fullTc, nextTh: fullTh, part, partStartTc,
            mdText: jobMdText, assets
          };
          if (pushJobToGitHub_(`jobs/${id}.json`, jobPayload, token)) {
            prev.qt = updatedMs;
            prev.qa = Date.now();
            queuedPdfCount++;
          }
          jobPayload = null;
        }
        state.files[id] = prev;
        pdfPatches[id] = prev;
      }

      if (Object.keys(pdfPatches).length > 0) {
        saveSyncStatePatch_(props, mdFolder, pdfPatches, null, startTime);
      }

      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused && candidates.length <= CONFIG.PDF_MAX_JOBS_PER_RUN) {
          props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
        }
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo (with 25-file cooldown fix)
    const lastKbMs = Number(props.getProperty(CONFIG.KB_DISPATCH_STATE_KEY) || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const dirtyIds = [];

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || !prev.m) continue;
        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;
        dirtyIds.push(id);
      }

      let cursor = 0;
      while (cursor < dirtyIds.length) {
        if (Date.now() - startTime > 240000) { paused = true; break; }

        const kbOps = [];
        const pendingStateUpdates = [];

        while (cursor < dirtyIds.length) {
          const id = dirtyIds[cursor];
          const prev = Object.assign({}, state.files[id]);
          const targetPath = prev.kbTarget || null;
          const oldPath = prev.kbP || null;
          let srcFile;
          try { srcFile = DriveApp.getFileById(id); } catch (e) { cursor++; continue; }

          const opsForFile = [];
          if (srcFile.isTrashed() || !targetPath) {
            if (oldPath) {
              opsForFile.push({ path: oldPath, content: null });
              delete prev.kbP; delete prev.kbT; delete prev.kbTarget;
              prev.kbByFolder = false;
            }
          } else {
            const updatedMs = srcFile.getLastUpdated().getTime();
            if (!forceKbFlush && (Date.now() - updatedMs < kbIdleMs)) { cursor++; continue; }
            let mdText = '';
            try {
              const mdFile = DriveApp.getFileById(prev.m);
              if (mdFile.isTrashed()) { cursor++; continue; }
              mdText = mdFile.getBlob().getDataAsString('UTF-8');
            } catch (e) { cursor++; continue; }

            if (oldPath && oldPath !== targetPath) {
              opsForFile.push({ path: oldPath, content: null });
            }
            opsForFile.push({ path: targetPath, content: mdText });
            prev.kbP = targetPath;
            prev.kbT = prev.t;
          }

          if (kbOps.length > 0 && kbOps.length + opsForFile.length > CONFIG.KB_MAX_BATCH_FILES) {
            break;
          }
          for (const op of opsForFile) kbOps.push(op);
          if (opsForFile.length > 0 || !targetPath) {
            pendingStateUpdates.push({ id, prev });
          }
          cursor++;

          if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) break;
        }

        if (kbOps.length > 0) {
          const pushed = pushBatchToGitHubRepo_(
            CONFIG.KB_GITHUB_OWNER,
            CONFIG.KB_GITHUB_REPO,
            CONFIG.KB_GITHUB_BRANCH,
            kbOps,
            `sync: batch update ${kbOps.length} KB file(s) from Drive`,
            kbToken
          );
          if (pushed) {
            kbSyncedCount += pendingStateUpdates.length;
            const kbPatches = {};
            for (const item of pendingStateUpdates) {
              state.files[item.id] = item.prev;
              kbPatches[item.id] = item.prev;
            }
            saveSyncStatePatch_(props, mdFolder, kbPatches, null, startTime);
          } else {
            break;
          }
        } else if (pendingStateUpdates.length > 0) {
          const kbPatches = {};
          for (const item of pendingStateUpdates) {
            state.files[item.id] = item.prev;
            kbPatches[item.id] = item.prev;
          }
          saveSyncStatePatch_(props, mdFolder, kbPatches, null, startTime);
        }

        if (!drainAllKb) break;
      }

      const hasMoreKbPending = cursor < dirtyIds.length;
      if (!hasMoreKbPending && !paused && kbSyncedCount > 0) {
        props.setProperty(CONFIG.KB_DISPATCH_STATE_KEY, String(Date.now()));
      }
    }

    console.log(paused
      ? `Paused at time guard. Scanned: ${sourceData.files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}.`
      : `Done! Scanned: ${sourceData.files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}`);
  } finally {
    cache.remove('gh_sync_running');
  }
}

/* ===== Drive-Backed State (_sync_state.json) ===== */

function getOrCreateStateFile_(props, mdFolder) {
  const cachedId = props.getProperty(CONFIG.STATE_FILE_ID_KEY) || props.getProperty('gh_state_file_id');
  if (cachedId) {
    try {
      const f = DriveApp.getFileById(cachedId);
      if (!f.isTrashed()) {
        props.setProperty(CONFIG.STATE_FILE_ID_KEY, f.getId());
        return f;
      }
    } catch (e) {}
  }
  const iter = mdFolder.getFilesByName(CONFIG.STATE_FILE_NAME);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) {
      props.setProperty(CONFIG.STATE_FILE_ID_KEY, f.getId());
      return f;
    }
  }
  const created = mdFolder.createFile(
    CONFIG.STATE_FILE_NAME,
    JSON.stringify({ version: 2, migratedFromProps: true, folderSignatures: {}, files: {} }),
    MimeType.PLAIN_TEXT
  );
  props.setProperty(CONFIG.STATE_FILE_ID_KEY, created.getId());
  return created;
}

function loadSyncState_(props, mdFolder) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
```
