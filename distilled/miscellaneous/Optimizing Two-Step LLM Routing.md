<!-- source-path: chats/miscellaneous/Optimizing Two-Step LLM Routing.md -->
<!-- source-sha256: 94e0f5ae0863bba168b3ee1754a135f6036ce0de1bf61cf89d53b0d362b78304 -->
<!-- distill-mode: llm -->
<!-- distill-model: gemini-3.6-flash -->

# Optimizing Two-Step LLM Routing (Distilled)

> **Source:** `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` | **Updated:** 2026-11-30 | **Engine:** `gemini-3.6-flash`

---

## TL;DR
Architected a two-stage LLM pipeline migrating Apps Script state from `ScriptProperties` (500 KB limit) to Drive-backed `_sync_state.json`, powering a 2-level `llms.txt` RAG index, an auto-rolling WeasyPrint PDF generator (>18 MB split), and a Gemini API model cascade telemetry tracker.

---

## Key Concepts, Rules & Formulas

### System Quotas & Thresholds
* **Apps Script (GAS) & Drive**: `ScriptProperties` hard cap **500 KB** total (UI locks at **>50 keys**). V8 Heap guards: `MAX_JSON_BYTES = 18 MB`, `MAX_SINGLE_PDF_BYTES = 15 MB`. Execution time guards: 120s (Phase 1), 190s (Phase 2), 240s (Phase 3). `LockService.waitLock(20000)`.
* **RAG & Routing Limits**: `MAX_PART_BYTES = 35 KB` (URL context cap), `MAX_INDEX_BYTES = 30 KB` (`llms.txt` shards), `MAX_URLS_PER_PROMPT = 20`. `hot-core.md` combined budget $\le 34 \text{ KB}$ (1-URL context window).
* **Batching & Debounce Timers**:
  * *PDF Worker*: `DISPATCH_INTERVAL = 4h`, `IDLE_DEBOUNCE = 25m`, `PDF_DELAY = 1000ms`.
  * *KB Sync*: `KB_DISPATCH_INTERVAL = 4h`, `KB_IDLE_DEBOUNCE = 15m`, `KB_MAX_BATCH_FILES = 25`.
  * *Distillator*: Sleep delay 4.0s/call (`MAX_DISTILL_PER_RUN = 15–25`).

### Model Routing Cascade Chain
1. `gemini-4-hydrogen` (Primary reasoning)
2. `gemini-3.8-flash` (First fallback)
3. `gemini-3.6-flash` (Second fallback)
4. `gemini-3.5-flash-lite` (High-quota safety net)
5. Offline Extractive Python Parser (Zero-API local fallback)

---

## Final Working Code / Config / Decisions ONLY

### 1. Settling GAS State to Prevent PDF Floods (`Untitled 2.gs`)
```javascript
function stopPdfFloodAndRestoreBaseline() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    for (const id of Object.keys(state.files || {})) {
      const rec = state.files[id];
      if (rec && rec.t && !rec.pt && !rec.p) {
        rec.pt = rec.t; // Mark legacy records as baseline-settled
        delete rec.qa; delete rec.qt;
      }
    }
    stateFile.setContent(JSON.stringify(state));
    props.setProperty(CONFIG.SCAN_STATE_KEY, new Date().toISOString());
    props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));
  } finally { lock.releaseLock(); }
}
```

### 2. PDF Auto-Rollover & Conflict-Free Job Deletion (`render.py`)
```python
# >18MB PDF Auto-Rollover
if upload_mode == 'append' and len(final_pdf_bytes) > 18 * 1024 * 1024:
    upload_mode = 'new_part'
    upload_part = int(job.get('part') or 1) + 1
    upload_pdf_name = f"{job['baseName']} (Part {upload_part}).pdf"
    part_md = f"# {job['baseName']} (Part {upload_part})\n\n" + re.sub(r'^#\s+.*?\n+', '', job['mdText'], count=1)
    final_pdf_bytes = weasyprint.HTML(string=build_html(part_md, job.get('assets', []), upload_pdf_name, True)).write_pdf()

# GitHub Job File Deletion Handling 409/422/5xx SHA Stale Errors
def delete_github_job(rel_path: str, token: str, repo: str):
    r_del = requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': sha}, timeout=20)
    if r_del.status_code in (409, 422, 500, 502, 503):
        r_get = requests.get(url, headers=headers, timeout=20)
        if r_get.status_code == 200:
            requests.delete(url, headers=headers, json={'message': f'Done {rel_path}', 'sha': r_get.json().get('sha')}, timeout=20)
```

### 3. Single-Pass Telemetry Extraction & Aggregation (`distill.py`)
```python
EXTRACTION_PROMPT = """Extract content into two blocks separated by '===TELEMETRY===':
1. DENSE CHEAT SHEET (Markdown format).
===TELEMETRY===
Valid JSON: {"subject": "string", "topic": "string", "mistakes": [{"subtopic": "string", "cause": "Concept Gap|Silly Calculation|Time Trap / Speed|Misread / Option Trap", "rule_to_fix": "string"}]}"""

def extract_and_aggregate(chat_text: str, client: genai.Client) -> tuple[str, dict]:
    res = client.models.generate_content(model="gemini-2.5-flash", contents=[EXTRACTION_PROMPT, chat_text])
    raw = res.text or ""
    if "===TELEMETRY===" in raw:
        summary, json_str = raw.split("===TELEMETRY===", 1)
        try: telemetry = json.loads(re.sub(r"```json|```", "", json_str).strip())
        except Exception: telemetry = {"subject": "General", "topic": "Misc", "mistakes": []}
        return summary.strip(), telemetry
    return raw.strip(), {"subject": "General", "topic": "Misc", "mistakes": []}
```

---

## Gotchas & Pitfalls

* **GAS Legacy State Floods**: Migrating legacy `md_sync_*` properties to `_sync_state.json` without `pt` (PDF updated) forces the renderer to compile hundreds of historical Markdown files. Run `stopPdfFloodAndRestoreBaseline()` immediately post-migration.
* **Cold-Start GAS OOM (31s Crash)**: Scanning folders without pre-existing `folderSignatures` triggers a full sweep of all files. Skip deep scanning if `!hasBaselineSigs`, filter out binary MIME types, and bypass files `>18 MB`.
* **LaTeX Math Corruption**: Native JS `String.replace(str, val)` evaluates `$$` as a `$` character substitution. Use replacer functions `() => val` when inserting LaTeX blocks.
* **GAS UI Lockout**: Exceeding 50 `ScriptProperties` keys locks the GAS admin UI into read-only mode. Keep only core operational tokens in properties; offload sync state to Drive.
* **GitHub Actions Commit Race**: High-volume runs cause git push collisions. Pipeline scripts must run `git pull --rebase origin main` before invoking `git push`.
