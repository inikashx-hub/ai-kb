# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 6/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 6/31]

```python
                        in_italic = not in_italic
                res.append(line[i:j])
                i = j
                continue
            res.append(line[i])
            i += 1
        out_lines.append(''.join(res))
    return '\n'.join(out_lines)

def render_math_batch(math_items):
    if not math_items:
        return []
    try:
        proc = subprocess.run(
            ['node', '-e', MJ_SCRIPT],
            input=json.dumps(math_items),
            text=True,
            capture_output=True,
            timeout=120
        )
        if proc.returncode == 0 and proc.stdout:
            return json.loads(proc.stdout)
        print(f"MathJax error (code={proc.returncode}): {proc.stderr[:400]}")
    except Exception as e:
        print(f"MathJax exception: {e}")
    return [None] * len(math_items)

def prepare_markdown_and_math(md_text):
    code_store = []

    def stash_fenced(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(2))
        return m.group(1) + token

    def stash_inline_code(m):
        token = f'\uE000C{len(code_store)}\uE001'
        code_store.append(m.group(0))
        return token

    text = re.sub(r'(^|\n)([ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$))', stash_fenced, md_text)
    text = re.sub(r'(`+)([^\n]*?)\1', stash_inline_code, text)

    math_items = []

    def stash_math(expr, display):
        token = f'\uE000M{len(math_items)}\uE001'
        math_items.append({'expr': expr.strip(), 'display': display})
        return token

    text = re.sub(r'(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$', lambda m: stash_math(m.group(1), True), text)
    text = re.sub(r'(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]', lambda m: stash_math(m.group(1), True), text)
    text = re.sub(r'(?<!\\)\\\((.+?)(?<!\\)\\\)', lambda m: stash_math(m.group(1), False), text)
    text = re.sub(r'(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)(?<!\\)\$(?!\d)', lambda m: stash_math(m.group(1), False), text)

    text = fix_inline_bullets(text)

    for idx, original_code in enumerate(code_store):
        text = text.replace(f'\uE000C{idx}\uE001', original_code)

    return text, math_items

def build_pdf_bytes(md_text, assets, footer_prefix='Page '):
    clean_md, math_items = prepare_markdown_and_math(md_text)
    soup = BeautifulSoup(md.render(clean_md), 'html.parser')
    for a in soup.find_all('a'):
        a.unwrap()

    for tbl in soup.find_all('table'):
        for cell in tbl.find_all(['th', 'td']):
            for txt_node in list(cell.find_all(string=True)):
                if txt_node.parent and txt_node.parent.name in ('code', 'pre'):
                    continue
                val = str(txt_node)
                if re.search(r'<br\s*/?>', val, re.I):
                    parts = re.split(r'<br\s*/?>', val, flags=re.I)
                    new_nodes = []
                    for idx, part in enumerate(parts):
                        if part:
                            new_nodes.append(NavigableString(part))
                        if idx < len(parts) - 1:
                            new_nodes.append(soup.new_tag('br'))
                    if new_nodes:
                        txt_node.replace_with(*new_nodes)

        rows = tbl.find_all('tr')
        if rows:
            col_count = max(len(r.find_all(['th', 'td'])) for r in rows)
            if col_count > 0:
                max_lens = [4] * col_count
                for r in rows:
                    for idx, cell in enumerate(r.find_all(['th', 'td'])):
                        if idx < col_count:
                            for seg in cell.get_text('\n').split('\n'):
                                max_lens[idx] = max(max_lens[idx], len(seg.strip()))
                weights = [max(8, min(45, l + 2)) for l in max_lens]
                total_w = sum(weights)
                colgroup = soup.new_tag('colgroup')
                for w in weights:
                    colgroup.append(soup.new_tag('col', style=f'width: {(w / total_w) * 100:.1f}%;'))
                tbl.insert(0, colgroup)
                if col_count >= 5:
                    tbl['class'] = tbl.get('class', []) + ['compact-tbl']
                    wrapper = soup.new_tag('div', attrs={'class': 'wide-page'})
                    tbl.wrap(wrapper)

    rendered_svgs = render_math_batch(math_items)
    body_html = str(soup)
    for idx, item in enumerate(math_items):
        svg_markup = rendered_svgs[idx] if idx < len(rendered_svgs) else None
        cls = 'math-display' if item['display'] else 'math-inline'
        if svg_markup:
            replacement = f'<span class="{cls}">{svg_markup}</span>'
        else:
            replacement = f'<span class="{cls} math-fallback">{html.escape(item["expr"])}</span>'
        body_html = body_html.replace(f'\uE000M{idx}\uE001', replacement)

    assets_html = ''
    for asset in assets:
        mime = asset.get('mimeType', 'image/png')
        b64 = asset.get('dataB64', '')
        if b64:
            assets_html += f'<div class="diagram"><img src="data:{mime};base64,{b64}" /></div>'

    css = build_css(footer_prefix)
    full_html = f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}</style></head><body>{body_html}{assets_html}</body></html>'
    return HTML(string=full_html).write_pdf()

def fetch_existing_pdf(file_id):
    for attempt in range(1, 4):
        try:
            resp = requests.post(
                GAS_WEBHOOK_URL,
                json={'secret': GAS_SECRET, 'action': 'get_pdf', 'fileId': file_id},
                timeout=120
            )
            try:
                res_json = resp.json()
            except Exception:
                raise RuntimeError(
                    f"Non-JSON get_pdf response (status={resp.status_code}): {resp.text[:400]}"
                )
            if not res_json.get('ok'):
                raise RuntimeError(f"get_pdf failed for {file_id}: {res_json}")
            return base64.b64decode(res_json['pdfB64'])
        except Exception as e:
            if attempt < 3 and 'timed out' in str(e).lower():
                time.sleep(attempt * 10)
                continue
            raise

def merge_pdfs(old_bytes, delta_bytes):
    writer = PdfWriter()
    writer.append(io.BytesIO(old_bytes))
    writer.append(io.BytesIO(delta_bytes))
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()

def delete_github_job(rel_path):
    sha = None
    try:
        p = subprocess.run(['git', 'rev-parse', f'HEAD:{rel_path}'], text=True, capture_output=True, timeout=10)
        if p.returncode == 0:
            sha = p.stdout.strip()
    except Exception:
        pass

    url = f'https://api.github.com/repos/{GITHUB_REPO}/contents/{rel_path}'
    headers = {'Authorization': f'Bearer {GITHUB_TOKEN}', 'Accept': 'application/vnd.github+json'}
    if not sha:
        r = requests.get(url, headers=headers, timeout=20)
        if r.status_code == 200:
            sha = r.json().get('sha')
        elif r.status_code == 404:
            return

    for attempt in range(1, 4):
        if not sha:
            r = requests.get(url, headers=headers, timeout=20)
            if r.status_code == 200:
                sha = r.json().get('sha')
            elif r.status_code == 404:
                return
        if not sha:
            return

        resp = requests.delete(
            url,
            headers=headers,
            json={'message': f'Done {rel_path}', 'sha': sha},
            timeout=20
        )
        if resp.status_code in (200, 204, 404):
            return
        if resp.status_code in (409, 422, 500, 502, 503):
            sha = None
            print(f"[WARN] delete_github_job attempt {attempt}/3 HTTP {resp.status_code}: {resp.text[:200]}")
            time.sleep(1.5 * attempt)
            continue
        print(f"[WARN] delete_github_job failed HTTP {resp.status_code}: {resp.text[:200]}")
        return

def main():
    if not os.path.isdir('jobs'):
        print('No jobs directory found.')
        return

    job_files = sorted(f for f in os.listdir('jobs') if f.endswith('.json'))
    print(f'Found {len(job_files)} queued jobs.')

    for fname in job_files:
        path = os.path.join('jobs', fname)
        with open(path, 'r', encoding='utf-8') as f:
            job = json.load(f)

        mode = job.get('mode', 'full')
        part = int(job.get('part', 1))
        part_start_tc = int(job.get('partStartTc', 0))
        base_name = job.get('baseName') or re.sub(r'(?:\s*\(Part\s+\d+\))?\.pdf$', '', job.get('pdfName', 'Chat.pdf'), flags=re.I)
        pdf_name = job.get('pdfName') or f"{base_name}.pdf"

        footer_prefix = 'Cont. · Page ' if mode in ('append', 'new_part') else 'Page '
        delta_bytes = build_pdf_bytes(job['mdText'], job.get('assets', []), footer_prefix=footer_prefix)

        if mode == 'append' and job.get('existingPdfId'):
            old_bytes = fetch_existing_pdf(job['existingPdfId'])
            merged_bytes = merge_pdfs(old_bytes, delta_bytes)
            if len(merged_bytes) > MAX_UPLOAD_PDF_BYTES:
                part += 1
                part_start_tc = int(job.get('expectedTc', 0))
                mode = 'new_part'
                pdf_name = f"{base_name} (Part {part}).pdf"
                final_pdf_bytes = delta_bytes
                print(f"[INFO] Merged PDF ({len(merged_bytes)} bytes) exceeds 18MB cap; rolling over {fname} to {pdf_name}.")
            else:
                final_pdf_bytes = merged_bytes
        else:
            final_pdf_bytes = delta_bytes

        pdf_b64 = base64.b64encode(final_pdf_bytes).decode('ascii')

        for attempt in range(1, 5):
            try:
                resp = requests.post(
                    GAS_WEBHOOK_URL,
                    json={
                        'secret': GAS_SECRET,
                        'mode': mode,
                        'sourceId': job['sourceId'],
                        'updatedMs': job['updatedMs'],
                        'pdfName': pdf_name,
                        'pdfB64': pdf_b64,
                        'expectedTc': job.get('expectedTc', 0),
                        'nextTc': job.get('nextTc'),
                        'nextTh': job.get('nextTh'),
                        'part': part,
                        'partStartTc': part_start_tc
                    },
                    timeout=180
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
        print(f"Delivered ({mode}): {pdf_name}")

if __name__ == '__main__':
    main()
```

---

## 2. Google Apps Script — Complete `Untitled.gs` (100% Aligned with `render.py` + `_sync_state.json`)

```javascript
/**
 * Syncs AI Studio chats -> Clean .md in Drive -> Batched Private PDFs (render.py schema) + Public ai-kb Sync.
 * - Uses Drive-backed _sync_state.json (sync_state_file_id_v2 / gh_state_file_id) with LockService merges.
 * - Reads GITHUB_TOKEN, CALLBACK_SECRET, and optional AI_KB_TOKEN from Script Properties.
 * - Supports [kb] / [core] on BOTH folder names (e.g. "English[KB]") and file names, plus "KB/" subfolders.
 */
const CONFIG = {
  SOURCE_FOLDER_NAMES: ['Google AI Studio', 'AI Studio'],
  MD_FOLDER_NAME: 'AI Studio Markdown',
  PDF_FOLDER_NAME: 'AI Studio PDF',

  // Private PDF Worker Repo
  GITHUB_OWNER: 'inikashx-hub',
  GITHUB_REPO: 'AI-Studio-pdf-worker',
  GITHUB_BRANCH: 'main',

  // Public Selective Knowledge Base Repo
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
  STATE_FILE_NAME: '_sync_state.json',
  STATE_PROP_KEY: 'sync_state_file_id_v2',
  LEGACY_STATE_PROP_KEY: 'gh_state_file_id',

  PDF_IDLE_MINUTES: 25,
  PDF_BATCH_HOURS: 4,
  PDF_MAX_JOBS_PER_RUN: 10,
  MAX_SINGLE_PDF_BYTES: 15 * 1024 * 1024,
  MAX_JSON_BYTES: 15 * 1024 * 1024,
  CHECKPOINT_EVERY_FILES: 20,

  IGNORED_EXTENSIONS_REGEX: /\.(pdf|png|jpe?g|gif|webp|zip|rar|7z|mp3|mp4|wav|mov|epub|docx?|xlsx?|pptx?|exe|bin)$/i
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

function getOrCreateStateFile_(props, mdFolder) {
  const savedId = props.getProperty(CONFIG.STATE_PROP_KEY) || props.getProperty(CONFIG.LEGACY_STATE_PROP_KEY);
  if (savedId) {
    try {
      const f = DriveApp.getFileById(savedId);
      if (!f.isTrashed()) {
        if (!props.getProperty(CONFIG.STATE_PROP_KEY)) {
          props.setProperty(CONFIG.STATE_PROP_KEY, f.getId());
        }
        return f;
      }
    } catch (e) {}
  }

  const it = mdFolder.getFilesByName(CONFIG.STATE_FILE_NAME);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) {
      props.setProperty(CONFIG.STATE_PROP_KEY, f.getId());
      return f;
    }
  }

  const initial = {
    version: 2,
    lastScanMs: Number(props.getProperty('gh_last_scan_ms') || 0),
    lastPdfDispatchMs: Number(props.getProperty('gh_last_pdf_dispatch_ms') || 0),
    lastKbDispatchMs: Number(props.getProperty('gh_last_kb_dispatch_ms') || 0),
    folderSignatures: {},
    files: {}
  };
  const created = mdFolder.createFile(CONFIG.STATE_FILE_NAME, JSON.stringify(initial), MimeType.PLAIN_TEXT);
  props.setProperty(CONFIG.STATE_PROP_KEY, created.getId());
  return created;
}

function readState_(stateFile) {
  try {
    const raw = stateFile.getBlob().getDataAsString('UTF-8');
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version || 2,
        lastScanMs: Number(parsed.lastScanMs || 0),
        lastPdfDispatchMs: Number(parsed.lastPdfDispatchMs || 0),
        lastKbDispatchMs: Number(parsed.lastKbDispatchMs || 0),
        folderSignatures: parsed.folderSignatures || {},
        files: parsed.files || {}
      };
    }
  } catch (e) {
    console.warn('State parse fallback: ' + e.message);
  }
  return { version: 2, lastScanMs: 0, lastPdfDispatchMs: 0, lastKbDispatchMs: 0, folderSignatures: {}, files: {} };
}

function commitStateDelta_(stateFile, dirtyFilesMap, deletedIds, metaUpdates) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const latest = readState_(stateFile);
    if (metaUpdates) {
      if (metaUpdates.lastScanMs !== undefined) latest.lastScanMs = metaUpdates.lastScanMs;
      if (metaUpdates.lastPdfDispatchMs !== undefined) latest.lastPdfDispatchMs = metaUpdates.lastPdfDispatchMs;
      if (metaUpdates.lastKbDispatchMs !== undefined) latest.lastKbDispatchMs = metaUpdates.lastKbDispatchMs;
      if (metaUpdates.folderSignatures) latest.folderSignatures = metaUpdates.folderSignatures;
    }
    if (deletedIds && deletedIds.length) {
      for (const id of deletedIds) delete latest.files[id];
    }
    if (dirtyFilesMap) {
      for (const id of Object.keys(dirtyFilesMap)) {
        const cur = latest.files[id] || {};
        const upd = dirtyFilesMap[id];
        // Preserve newer PDF delivery fields written concurrently by doPost
        if (cur.pt && (!upd.pt || cur.pt > upd.pt) && cur.p) {
          upd.p = cur.p;
          upd.pt = cur.pt;
          upd.tc = cur.tc;
          upd.th = cur.th;
          upd.part = cur.part;
          upd.partStartTc = cur.partStartTc;
          delete upd.qa;
        }
        latest.files[id] = upd;
      }
    }
    stateFile.setContent(JSON.stringify(latest));
    return latest;
  } finally {
    lock.releaseLock();
  }
}

function hashTurns_(turns) {
  const raw = JSON.stringify(turns);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + ((b & 0xff).toString(16))).slice(-2)).join('');
}

function syncCleanMarkdown() {
  syncCleanMarkdown_(false, false);
}

function flushPendingPdfsNow() {
  syncCleanMarkdown_(true, false);
}

function flushKbSyncNow() {
  syncCleanMarkdown_(false, true);
}

function syncCleanMarkdown_(forcePdfFlush, forceKbFlush) {
  const cache = CacheService.getScriptCache();
  if (cache.get('gh_sync_running')) return;
  cache.put('gh_sync_running', '1', 300);

  const startTime = Date.now();
  const fullScan = forcePdfFlush || forceKbFlush;

  try {
    const { token, kbToken } = getSecrets_();
    const props = PropertiesService.getScriptProperties();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    let state = readState_(stateFile);

    const rootId = DriveApp.getRootFolder().getId();
    const visited = new Set([mdFolder.getId(), pdfFolder.getId()]);
    const sourceFolders = getSourceFolders_();

    // Detect folder renames/moves via folder signature map
    const folderSigs = Object.assign({}, state.folderSignatures || {});
    let folderTopologyChanged = false;
    for (const sf of sourceFolders) {
      const sig = sf.getName() + '|' + sf.getLastUpdated().getTime();
      if (folderSigs[sf.getId()] !== sig) {
        folderTopologyChanged = true;
        folderSigs[sf.getId()] = sig;
      }
    }

    const lastScanMs = Number(state.lastScanMs || 0);
    const sinceIso = (!fullScan && !folderTopologyChanged && lastScanMs > 0)
      ? new Date(lastScanMs - 5 * 60 * 1000).toISOString()
      : '';

    const files = [];
    for (const f of sourceFolders) collectFiles_(f, visited, files, sinceIso);

    const seen = new Set(files.map(f => f.getId()));
    try {
      const baseQ = 'mimeType = "application/vnd.google-makersuite.prompt" and trashed = false';
      const fullQ = sinceIso ? `${baseQ} and modifiedDate > "${sinceIso}"` : baseQ;
      const q = DriveApp.searchFiles(fullQ);
      while (q.hasNext()) {
        const pf = q.next();
        if (!seen.has(pf.getId())) { seen.add(pf.getId()); files.push(pf); }
      }
    } catch (e) {}

    const dirtyFiles = {};
    const deletedIds = [];
    let mdCount = 0, queuedPdfCount = 0, kbSyncedCount = 0, paused = false;

    // PHASE 1: Fast Markdown sync in Drive
    for (let i = 0; i < files.length; i++) {
      if (Date.now() - startTime > 120000) { paused = true; break; }
      const file = files[i];
      if (file.isTrashed()) continue;
      const fname = file.getName();
      if (fname === CONFIG.STATE_FILE_NAME || fname.startsWith('.')) continue;
      if (CONFIG.IGNORED_EXTENSIONS_REGEX.test(fname)) continue;

      const mime = file.getMimeType();
      if (mime.startsWith('application/vnd.google-apps.') || mime.startsWith('image/') ||
          mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf') continue;
      if (file.getSize() > CONFIG.MAX_JSON_BYTES) continue;

      const id = file.getId();
      const updatedMs = file.getLastUpdated().getTime();
      const prev = Object.assign({}, state.files[id] || {});
      const targetKbPath = resolveKbTarget_(file, cleanName_(fname), rootId);

      const needsMd = prev.t !== updatedMs || !prev.m;
      const needsKbPathSync = (targetKbPath || '') !== (prev.kbTarget || '') || (targetKbPath || '') !== (prev.kbP || '');
      if (!needsMd && !needsKbPathSync) continue;

      if (needsMd) {
        let data = null;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) {}

        if (data && (data.chunkedPrompt || data.contents || data.runSettings)) {
          const chat = extractCleanChat_(data, file);
          const baseName = cleanName_(fname);
          const mdName = `${baseName}.md`;
          const fullMdText = renderCleanMd_(chat);

          let mdId = prev.m || null;
          if (!mdId) {
            const byName = mdFolder.getFilesByName(mdName);
            while (byName.hasNext()) {
              const ef = byName.next();
              if (!ef.isTrashed()) { mdId = ef.getId(); break; }
            }
          }
          let updated = false;
          if (mdId) {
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

          prev.t = updatedMs;
          prev.m = mdId;
          delete prev.isPlainText;
          delete prev.baselineSettled;
          mdCount++;
        } else if (targetKbPath && /\.(md|txt)$/i.test(fname)) {
          prev.t = updatedMs;
          prev.m = id;
          prev.isPlainText = true;
        } else {
          continue;
        }
      }

      if (targetKbPath) prev.kbTarget = targetKbPath;
      else delete prev.kbTarget;

      state.files[id] = prev;
      dirtyFiles[id] = prev;

      if (Object.keys(dirtyFiles).length % CONFIG.CHECKPOINT_EVERY_FILES === 0) {
        state = commitStateDelta_(stateFile, dirtyFiles, null, { folderSignatures: folderSigs });
        for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
      }
    }

    const meta1 = { folderSignatures: folderSigs };
    if (!paused) meta1.lastScanMs = startTime;
    if (Object.keys(dirtyFiles).length > 0 || !paused || folderTopologyChanged) {
      state = commitStateDelta_(stateFile, dirtyFiles, null, meta1);
      for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
    }

    // PHASE 2: Batched + Idle-Debounced Private PDF Queueing
    const lastPdfMs = Number(state.lastPdfDispatchMs || 0);
    const canDispatchPdf = forcePdfFlush || (Date.now() - lastPdfMs >= CONFIG.PDF_BATCH_HOURS * 60 * 60 * 1000);
    const pdfIdleMs = CONFIG.PDF_IDLE_MINUTES * 60 * 1000;

    if (canDispatchPdf && !paused) {
      const candidates = [];
      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || prev.isPlainText) continue;
        if (prev.baselineSettled && prev.pt === prev.t) continue;
        const jobInFlight = prev.qa && (Date.now() - prev.qa < 20 * 60 * 1000);
        const needsPdf = (prev.pt !== prev.t || !prev.p) && !jobInFlight;
        if (!needsPdf) continue;
        if (!forcePdfFlush && (Date.now() - prev.t < pdfIdleMs)) continue;
        candidates.push({ id, prev });
      }
      // Process newest chats first
      candidates.sort((a, b) => (b.prev.t || 0) - (a.prev.t || 0));

      for (const item of candidates) {
        if (queuedPdfCount >= CONFIG.PDF_MAX_JOBS_PER_RUN) break;
        if (Date.now() - startTime > 190000) { paused = true; break; }

        const id = item.id;
        const prev = Object.assign({}, item.prev);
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
              dirtyFiles[id] = prev;
              continue;
            }
          }
        }

        let data;
        try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
        if (!data || (!data.chunkedPrompt && !data.contents && !data.runSettings)) continue;

        const chat = extractCleanChat_(data, file);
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
          const jobPayload = {
            sourceId: id, updatedMs, baseName, pdfName, mode, existingPdfId,
            expectedTc, nextTc: fullTc, nextTh: fullTh, part, partStartTc,
            mdText: jobMdText, assets
          };
          if (pushJobToGitHub_(`jobs/${id}.json`, jobPayload, token)) {
            prev.qt = updatedMs;
            prev.qa = Date.now();
            queuedPdfCount++;
          }
        }
        dirtyFiles[id] = prev;
      }

      const meta2 = {};
      if (queuedPdfCount > 0) {
        triggerGitHubWorkflow_(token);
        if (!paused && candidates.length <= CONFIG.PDF_MAX_JOBS_PER_RUN) {
          meta2.lastPdfDispatchMs = Date.now();
        }
      }
      if (Object.keys(dirtyFiles).length > 0 || meta2.lastPdfDispatchMs !== undefined) {
        state = commitStateDelta_(stateFile, dirtyFiles, null, meta2);
        for (const k of Object.keys(dirtyFiles)) delete dirtyFiles[k];
      }
    }

    // PHASE 3: Batched Selective Sync to Public ai-kb Repo
    const lastKbMs = Number(state.lastKbDispatchMs || 0);
    const canDispatchKb = forceKbFlush || (Date.now() - lastKbMs >= CONFIG.KB_BATCH_HOURS * 60 * 60 * 1000);
    const kbIdleMs = CONFIG.KB_IDLE_MINUTES * 60 * 1000;
    let kbTrackedCount = 0;

    if (canDispatchKb && !paused) {
      const kbOps = [];
      const pendingStateUpdates = [];
      let totalNeedingKb = 0;

      for (const id of Object.keys(state.files)) {
        const prev = state.files[id];
        if (!prev || !prev.t || !prev.m) continue;
        const targetPath = prev.kbTarget || null;
        const oldPath = prev.kbP || null;
        if (targetPath) kbTrackedCount++;
        if (!targetPath && !oldPath) continue;
        if (targetPath && prev.kbT === prev.t && oldPath === targetPath) continue;
        if (!forceKbFlush && (Date.now() - prev.t < kbIdleMs)) continue;
        totalNeedingKb++;

        if (kbOps.length >= CONFIG.KB_MAX_BATCH_FILES) continue;
        if (Date.now() - startTime > 240000) { paused = true; break; }

        let srcFile;
        try { srcFile = DriveApp.getFileById(id); } catch (e) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            deletedIds.push(id);
          }
          continue;
        }

        if (srcFile.isTrashed() || !targetPath) {
          if (oldPath) {
            kbOps.push({ path: oldPath, content: null });
            const next = Object.assign({}, prev);
            delete next.kbP; delete next.kbT; delete next.kbTarget;
            pendingStateUpdates.push({ id, prev: next });
          }
          continue;
        }

        const updatedMs = srcFile.getLastUpdated().getTime();
        if (!forceKbFlush && (Date.now() - updatedMs < kbIdleMs)) continue;

        let mdText = '';
        try {
          const mdFile = DriveApp.getFileById(prev.m);
          if (mdFile.isTrashed()) continue;
          mdText = mdFile.getBlob().getDataAsString('UTF-8');
        } catch (e) { continue; }

        if (oldPath && oldPath !== targetPath) {
          kbOps.push({ path: oldPath, content: null });
        }
        kbOps.push({ path: targetPath, content: mdText });
        const next = Object.assign({}, prev);
        next.kbP = targetPath;
        next.kbT = prev.t;
        pendingStateUpdates.push({ id, prev: next });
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
          kbSyncedCount = pendingStateUpdates.length;
          for (const item of pendingStateUpdates) dirtyFiles[item.id] = item.prev;
          const meta3 = {};
          // Cooldown trap fix: only start cooldown timer when backlog is cleared
          if (!paused && totalNeedingKb <= CONFIG.KB_MAX_BATCH_FILES) {
            meta3.lastKbDispatchMs = Date.now();
          }
          commitStateDelta_(stateFile, dirtyFiles, deletedIds, meta3);
        }
      }
    }

    console.log(paused
      ? `Paused at time guard. Scanned: ${files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}.`
      : `Done! Scanned: ${files.length}, MD: ${mdCount}, KB tracked: ${kbTrackedCount}, PDF queued: ${queuedPdfCount}, ai-kb synced: ${kbSyncedCount}`);
  } finally {
    cache.remove('gh_sync_running');
  }
}

function sanitizePathSlug_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
}

function resolveKbTarget_(file, baseName, rootId) {
  const rawName = file.getName();
  let isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  let isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);

  const chain = [];
  let cur = file;
  for (let depth = 0; depth < 6; depth++) {
    const parents = cur.getParents();
    if (!parents.hasNext()) break;
    const parent = parents.next();
    if (rootId && parent.getId() === rootId) break;
    const pName = parent.getName();
    if (CONFIG.SOURCE_FOLDER_NAMES.some(n => n.toLowerCase() === pName.toLowerCase())) break;
    const segs = pName.split('/').map(s => s.trim()).filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) {
      if (!CONFIG.SOURCE_FOLDER_NAMES.some(n => n.toLowerCase() === segs[i].toLowerCase())) {
        if (CONFIG.KB_CORE_TAG_REGEX.test(segs[i])) isCoreTag = true;
        if (CONFIG.KB_TAG_REGEX.test(segs[i])) isKbTag = true;
        chain.unshift(segs[i]);
      }
    }
    cur = parent;
  }

  const kbIdx = chain.findIndex(n => n.toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase());
  const inKbFolder = kbIdx !== -1;
  if (!isCoreTag && !isKbTag && !inKbFolder) return null;

  const relFolders = inKbFolder ? chain.slice(kbIdx + 1) : chain;
  const cleanFile = baseName
    .replace(/\s*\[(kb|core)\]\s*/gi, ' ')
    .replace(/[#?%\\/:*|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';
```
