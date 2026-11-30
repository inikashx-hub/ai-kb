# Subject Pack: miscellaneous (Part 31/35)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing** (`sim=0.78` | concepts: llm routing): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors** (`sim=0.71` | concepts: github actions): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Mock Scoreboard** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Mock%20Scoreboard.md
- [core · Doc] **Preparation Timeline** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.68`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md


---
## FILE: `chats/miscellaneous/Optimizing Two-Step LLM Routing.md` [Part 8/12]

```javascript
function resolveKbTarget_(file, baseName, rootId) {
  const rawName = file.getName();
  let isCoreTag = CONFIG.KB_CORE_TAG_REGEX.test(rawName);
  let isKbTag = CONFIG.KB_TAG_REGEX.test(rawName);
  let folderHasKb = false;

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
        if (CONFIG.KB_CORE_TAG_REGEX.test(segs[i])) { isCoreTag = true; folderHasKb = true; }
        if (CONFIG.KB_TAG_REGEX.test(segs[i])) { isKbTag = true; folderHasKb = true; }
        if (segs[i].toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase()) folderHasKb = true;
        chain.unshift(segs[i]);
      }
    }
    cur = parent;
  }

  const kbIdx = chain.findIndex(n => n.toLowerCase() === CONFIG.KB_FOLDER_NAME.toLowerCase());
  const inKbFolder = kbIdx !== -1;
  const byFolder = folderHasKb || inKbFolder;
  if (!isCoreTag && !isKbTag && !inKbFolder) return { targetPath: null, byFolder: false };

  const relFolders = inKbFolder ? chain.slice(kbIdx + 1) : chain;
  const cleanFile = baseName
    .replace(/\s*\[(kb|core)\]\s*/gi, ' ')
    .replace(/[#?%\\/:*|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';

  const cleanFolders = relFolders
    .map(f => sanitizePathSlug_(f.replace(/\s*\[(kb|core)\]\s*/gi, ' ')))
    .filter(Boolean);

  if (isCoreTag || (cleanFolders.length > 0 && cleanFolders[0] === 'core')) {
    return { targetPath: `core/${cleanFile}.md`, byFolder };
  }
  if (cleanFolders.length > 0) {
    return { targetPath: `chats/${cleanFolders.join('/')}/${cleanFile}.md`, byFolder };
  }
  return { targetPath: `chats/${cleanFile}.md`, byFolder };
}

function pushBatchToGitHubRepo_(owner, repo, branch, ops, commitMessage, token) {
  const baseApi = `https://api.github.com/repos/${owner}/${repo}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };

  const refResp = UrlFetchApp.fetch(`${baseApi}/git/ref/heads/${branch}`, { method: 'get', headers, muteHttpExceptions: true });
  if (refResp.getResponseCode() !== 200) {
    console.error(`KB ref fetch failed (${refResp.getResponseCode()}): ${refResp.getContentText()}`);
    return false;
  }
  const headSha = JSON.parse(refResp.getContentText()).object.sha;

  const commitResp = UrlFetchApp.fetch(`${baseApi}/git/commits/${headSha}`, { method: 'get', headers, muteHttpExceptions: true });
  if (commitResp.getResponseCode() !== 200) {
    console.error(`KB commit fetch failed (${commitResp.getResponseCode()}): ${commitResp.getContentText()}`);
    return false;
  }
  const baseTreeSha = JSON.parse(commitResp.getContentText()).tree.sha;

  const treeEntries = [];
  for (const op of ops) {
    if (op.content === null) {
      const chk = UrlFetchApp.fetch(`${baseApi}/contents/${encodeURI(op.path)}?ref=${branch}`, {
        method: 'get', headers, muteHttpExceptions: true
      });
      if (chk.getResponseCode() === 200) {
        treeEntries.push({ path: op.path, mode: '100644', type: 'blob', sha: null });
      }
      continue;
    }
    const blobResp = UrlFetchApp.fetch(`${baseApi}/git/blobs`, {
      method: 'post', contentType: 'application/json', headers,
      payload: JSON.stringify({ content: op.content, encoding: 'utf-8' }), muteHttpExceptions: true
    });
    if (blobResp.getResponseCode() !== 201) {
      console.error(`KB blob failed (${blobResp.getResponseCode()}): ${blobResp.getContentText()}`);
      return false;
    }
    const blobSha = JSON.parse(blobResp.getContentText()).sha;
    treeEntries.push({ path: op.path, mode: '100644', type: 'blob', sha: blobSha });
  }

  if (treeEntries.length === 0) return true;

  const treeResp = UrlFetchApp.fetch(`${baseApi}/git/trees`, {
    method: 'post', contentType: 'application/json', headers,
    payload: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }), muteHttpExceptions: true
  });
  if (treeResp.getResponseCode() !== 201) {
    console.error(`KB tree failed (${treeResp.getResponseCode()}): ${treeResp.getContentText()}`);
    return false;
  }
  const newTreeSha = JSON.parse(treeResp.getContentText()).sha;

  const newCommitResp = UrlFetchApp.fetch(`${baseApi}/git/commits`, {
    method: 'post', contentType: 'application/json', headers,
    payload: JSON.stringify({ message: commitMessage, tree: newTreeSha, parents: [headSha] }), muteHttpExceptions: true
  });
  if (newCommitResp.getResponseCode() !== 201) {
    console.error(`KB commit create failed (${newCommitResp.getResponseCode()}): ${newCommitResp.getContentText()}`);
    return false;
  }
  const newCommitSha = JSON.parse(newCommitResp.getContentText()).sha;

  const patchResp = UrlFetchApp.fetch(`${baseApi}/git/refs/heads/${branch}`, {
    method: 'patch', contentType: 'application/json', headers,
    payload: JSON.stringify({ sha: newCommitSha }), muteHttpExceptions: true
  });
  if (patchResp.getResponseCode() !== 200) {
    console.error(`KB ref update failed (${patchResp.getResponseCode()}): ${patchResp.getContentText()}`);
    return false;
  }
  return true;
}

function collectAssets_(turns) {
  const assets = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.type === 'image_b64' && item.data && item.data.length < 7000000) {
        assets.push({ mimeType: item.mimeType || 'image/png', dataB64: item.data });
      } else if (item.type === 'image_drive') {
        try {
          const blob = DriveApp.getFileById(item.fileId).getBlob();
          const bytes = blob.getBytes();
          if (bytes.length < 5 * 1024 * 1024) {
            assets.push({ mimeType: blob.getContentType() || 'image/png', dataB64: Utilities.base64Encode(bytes) });
          }
        } catch (e) {}
      }
    }
  }
  return assets;
}

function requeueAllPastChats() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.SCAN_STATE_KEY);
  props.deleteProperty(CONFIG.DISPATCH_STATE_KEY);
  props.deleteProperty(CONFIG.KB_DISPATCH_STATE_KEY);

  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let resetCount = 0;
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    for (const id of Object.keys(state.files || {})) {
      const st = state.files[id];
      delete st.t; delete st.pt; delete st.qt; delete st.qa;
      delete st.tc; delete st.th; delete st.part; delete st.partStartTc;
      delete st.kbT; delete st.kbP; delete st.kbTarget; delete st.kbByFolder;
      delete st.isPlainText; delete st.oversize;
      resetCount++;
    }
    stateFile.setContent(JSON.stringify(state));
  } finally {
    lock.releaseLock();
  }
  console.log(`Reset ${resetCount} chat(s). Running full sync...`);
  syncCleanMarkdown_({ forcePdfFlush: true, forceKbFlush: true, drainAllKb: true });
}

function doPost(e) {
  try {
    const { secret } = getSecrets_();
    const payload = JSON.parse(e.postData.contents);
    if (!payload || payload.secret !== secret) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    if (payload.action === 'get_pdf') {
      const existing = DriveApp.getFileById(payload.fileId);
      if (existing.isTrashed()) {
        return jsonResponse_({ ok: false, error: 'Existing PDF is trashed' });
      }
      const bytes = existing.getBlob().getBytes();
      return jsonResponse_({ ok: true, pdfB64: Utilities.base64Encode(bytes) });
    }

    const pdfFolder = getOrCreateFolder_(CONFIG.PDF_FOLDER_NAME);
    const props = PropertiesService.getScriptProperties();
    const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const stateFile = getOrCreateStateFile_(props, mdFolder);
      let state;
      try { state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8')); }
      catch (err) { state = { version: 2, migratedFromProps: true, folderSignatures: {}, files: {} }; }
      if (!state.files) state.files = {};

      const prev = state.files[payload.sourceId] ? Object.assign({}, state.files[payload.sourceId]) : {};

      if (payload.mode === 'append' && typeof payload.expectedTc === 'number' &&
          typeof prev.tc === 'number' && prev.tc !== payload.expectedTc) {
        return jsonResponse_({ ok: false, error: 'Stale delta: expectedTc mismatch' });
      }

      if (prev.p && payload.mode !== 'new_part') {
        try {
          const old = DriveApp.getFileById(prev.p);
          if (!old.isTrashed()) old.setTrashed(true);
        } catch (err) {}
      }
      const dupes = pdfFolder.getFilesByName(payload.pdfName);
      while (dupes.hasNext()) {
        const df = dupes.next();
        if (!df.isTrashed()) df.setTrashed(true);
      }

      const bytes = Utilities.base64Decode(payload.pdfB64);
      const blob = Utilities.newBlob(bytes, 'application/pdf', payload.pdfName);
      const created = pdfFolder.createFile(blob);

      prev.p = created.getId();
      prev.pt = payload.updatedMs;
      if (typeof payload.nextTc === 'number') prev.tc = payload.nextTc;
      if (payload.nextTh) prev.th = payload.nextTh;
      prev.part = payload.part || 1;
      prev.partStartTc = payload.partStartTc || 0;
      prev.doPostTs = Date.now();
      delete prev.qa;

      state.files[payload.sourceId] = prev;
      stateFile.setContent(JSON.stringify(state));

      return jsonResponse_({ ok: true, pdfId: created.getId() });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function pushJobToGitHub_(path, obj, token) {
  const url = `https://api.github.com/repos/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/contents/${path}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };

  let sha = null;
  const getResp = UrlFetchApp.fetch(url, { method: 'get', headers, muteHttpExceptions: true });
  if (getResp.getResponseCode() === 200) {
    try { sha = JSON.parse(getResp.getContentText()).sha; } catch (e) {}
  }

  const body = {
    message: `Queue ${path}`,
    content: Utilities.base64Encode(JSON.stringify(obj), Utilities.Charset.UTF_8),
    branch: CONFIG.GITHUB_BRANCH
  };
  if (sha) body.sha = sha;

  const putResp = UrlFetchApp.fetch(url, {
    method: 'put', contentType: 'application/json', headers,
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
  const code = putResp.getResponseCode();
  if (code !== 200 && code !== 201) {
    console.error(`GitHub PUT failed (${code}): ${putResp.getContentText()}`);
    return false;
  }
  return true;
}

function triggerGitHubWorkflow_(token) {
  const url = `https://api.github.com/repos/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/actions/workflows/build-pdfs.yml/dispatches`;
  const resp = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: CONFIG.GITHUB_BRANCH }), muteHttpExceptions: true
  });
  const code = resp.getResponseCode();
  if (code !== 204 && code !== 200) {
    console.error(`GitHub workflow trigger failed (${code}): ${resp.getContentText()}`);
  }
}

/* ===== Text Cleaning & Extraction (Exact Original Engine) ===== */

function joinStreamText_(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (/^[,.;:!?)}\]\'"*]/.test(b) || /[(\[{\"\'*-]$/.test(a)) return a + b;
  return a + ' ' + b;
}

function cleanTextArtifacts_(raw) {
  let text = String(raw || '').replace(/\r\n/g, '\n').replace(/\f/g, '\n');
  if (((text.match(/^[ \t]*```/gm) || []).length % 2) === 1) text += '\n```';

  const code = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => {
    const tok = `\u0000CD_${code.length}\u0000`;
    code.push(m);
    return tok;
  });

  const math = [];
  const stashMath = m => {
    const tok = `\u0000MT_${math.length}\u0000`;
    math.push(m);
    return tok;
  };
  text = text
    .replace(/(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$/g, stashMath)
    .replace(/(?<!\\)\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)(?<!\\)\$(?!\d)/g, stashMath);

  text = text
    .replace(/!?\[([^\]]*)\]\((?:https?:\/\/|mailto:)[^)\s]+\)/gi, '$1')
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]+>/gi, '')
    .replace(/\b(?:https?:\/\/|mailto:)[^\s)\]>"]+/gi, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[(?:cite_start|cite_end|cite:[^\]]*|source|citation needed)\]/gi, '')
    .replace(/\[(?:\d+(?:\s*[-–,]\s*\d+)*)\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\*\*([^\n*]+?)\*\*/g, (_, inner) => {
      const lead = (/^\s+/.exec(inner) || [''])[0], trail = (/\s+$/.exec(inner) || [''])[0], core = inner.trim();
      return core ? `${lead}**${core}**${trail}` : '';
    })
    .replace(/([.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/([A-Za-z0-9.!?,:;])[ \t]+\*(?=[.,;:!?)]|$)/g, '$1*')
    .replace(/^[ \t]*(?:[-=]{2,}[ \t]*)?Page[ \t]+\d+(?:[ \t]+of[ \t]+\d+)?(?:[ \t]*[-=]{2,})?[ \t]*$/gim, '')
    .replace(/([A-Za-z]{2,})-\n([A-Za-z]{2,})/g, '$1$2');

  const lines = text.split('\n'), out = [];
  let tbl = [];
  const isSep = l => l.includes('|') && /^\|?\s*:?[-–—]{1,}:?\s*(\|\s*:?[-–—]{1,}:?\s*)+\|?$/.test(l.trim());
  const isStruct = l => {
    const t = l.trim();
    return !t || /^#{1,6}\s/.test(t) || /^[-*+]\s/.test(t) || /^\d+[.)]\s/.test(t) ||
           /^>\s?/.test(t) || /^(-{3,}|\*{3,}|_{3,})$/.test(t) || /^\u0000(?:CD|MT)_\d+\u0000$/.test(t);
  };
  const flushTbl = () => {
    if (!tbl.length) return;
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    const splitR = r => r.replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').replace(/\\\|/g, '\u0000P\u0000')
      .split('|').map(c => c.replace(/\u0000P\u0000/g, '|').trim());
    const parsed = tbl.map(splitR);
    const cols = Math.max(...parsed.map(r => r.length));
    tbl.forEach((rawRow, idx) => {
      const cells = parsed[idx].slice(0, cols);
      while (cells.length < cols) cells.push('');
      if (isSep(rawRow)) {
        out.push('| ' + cells.map(c => (c.startsWith(':') && c.endsWith(':')) ? ':---:' : (c.startsWith(':') ? ':---' : (c.endsWith(':') ? '---:' : '---'))).join(' | ') + ' |');
      } else {
        out.push('| ' + cells.map(c => c.replace(/\|/g, '\\|')).join(' | ') + ' |');
      }
    });
    out.push('');
    tbl = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim();
    const isTbl = /^\|.*\|$/.test(t) || (t.includes('|') && (tbl.length > 0 || (i + 1 < lines.length && isSep(lines[i + 1]))));
    if (isTbl) { tbl.push(t); continue; }
    flushTbl();
    if (out.length && !isStruct(line) && !isStruct(out[out.length - 1]) && !/  $/.test(out[out.length - 1])) {
      out[out.length - 1] = out[out.length - 1].replace(/\s+$/, '') + ' ' + t;
    } else {
      out.push(line);
    }
  }
  flushTbl();

  return out.join('\n')
    .replace(/(\S) {2,}/g, '$1 ')
    .replace(/\u0000MT_(\d+)\u0000/g, (_, i) => math[Number(i)])
    .replace(/\u0000CD_(\d+)\u0000/g, (_, i) => code[Number(i)])
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractCleanChat_(data, file) {
  const title = file.getName().replace(/\.(json|prompt|txt)$/i, '') || 'Untitled prompt';
  const model = data.runSettings?.model ? String(data.runSettings.model).replace(/^models\//, '') : 'unknown';
  const updatedIso = file.getLastUpdated().toISOString();
  const rawSys = data.systemInstruction
    ? (typeof data.systemInstruction === 'string'
        ? data.systemInstruction
        : (data.systemInstruction.text || (data.systemInstruction.parts || []).map(p => p.text || '').join('')))
    : '';
  const systemInstruction = rawSys ? cleanTextArtifacts_(rawSys) : '';

  const rawTurns = [];
  const appendItem = (role, item, joiner) => {
    const lastTurn = rawTurns[rawTurns.length - 1];
    if (lastTurn && lastTurn.role === role) {
      const lastItem = lastTurn.items[lastTurn.items.length - 1];
      if (lastItem && lastItem.type === item.type && (item.type === 'text' || item.type === 'thought')) {
        lastItem.text = joiner(lastItem.text, item.text);
        return;
      }
      lastTurn.items.push(item);
    } else {
      rawTurns.push({ role, items: [item] });
    }
  };

  const extractRawParts = (role, parts) => {
    for (const p of (parts || [])) {
      if (!p) continue;
      const th = Boolean(p.thought || p.isThought);
      if (th && !CONFIG.INCLUDE_THOUGHTS) continue;
      if (p.text) appendItem(role, { type: th ? 'thought' : 'text', text: String(p.text) }, (a, b) => a + b);
      else if (p.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('image/')) {
        appendItem(role, { type: 'image_b64', mimeType: p.inlineData.mimeType, data: p.inlineData.data }, null);
      } else if (p.executableCode?.code) {
        appendItem(role, { type: 'text', text: `\n\`\`\`${(p.executableCode.language || 'python').toLowerCase()}\n${p.executableCode.code}\n\`\`\`\n` }, joinStreamText_);
      } else if (p.codeExecutionResult?.output) {
        appendItem(role, { type: 'text', text: `\n**Execution Output:**\n\`\`\`text\n${p.codeExecutionResult.output}\n\`\`\`\n` }, joinStreamText_);
      }
    }
  };

  if (Array.isArray(data.chunkedPrompt?.chunks)) {
    for (const c of data.chunkedPrompt.chunks) {
      const role = String(c.role || '').toLowerCase() === 'user' ? 'User' : (String(c.role || '').toLowerCase() === 'model' ? 'Model' : 'Other');
      if (Array.isArray(c.parts)) extractRawParts(role, c.parts);
      else {
        const th = Boolean(c.isThought || c.thought);
        if ((!th || CONFIG.INCLUDE_THOUGHTS) && c.text) appendItem(role, { type: th ? 'thought' : 'text', text: String(c.text) }, joinStreamText_);
        if (c.inlineImage?.data) appendItem(role, { type: 'image_b64', mimeType: c.inlineImage.mimeType || 'image/png', data: c.inlineImage.data }, null);
        if (c.driveImage?.id) appendItem(role, { type: 'image_drive', fileId: c.driveImage.id }, null);
      }
    }
  } else if (Array.isArray(data.contents)) {
    for (const c of data.contents) {
      extractRawParts(String(c.role || '').toLowerCase() === 'user' ? 'User' : 'Model', c.parts);
    }
  }

  const turns = [];
  for (const turn of rawTurns) {
    const cleanedItems = [];
    for (const item of turn.items) {
      if (item.type === 'text' || item.type === 'thought') {
        const clean = cleanTextArtifacts_(item.text);
        if (clean) cleanedItems.push({ type: item.type, text: clean });
      } else cleanedItems.push(item);
    }
    if (cleanedItems.length) turns.push({ role: turn.role, items: cleanedItems });
  }
  return { title, model, updatedIso, systemInstruction, turns };
}

function formatTurnsMd_(turns) {
  const lines = [];
  for (const turn of turns) {
    const body = turn.items.filter(i => i.type === 'text' || i.type === 'thought')
      .map(i => i.type === 'thought' ? `<details>\n<summary>Thinking Process</summary>\n\n${i.text}\n\n</details>` : i.text)
      .join('\n\n');
    if (body.trim()) lines.push(`## ${turn.role}`, '', body, '', '---', '');
  }
  return lines;
}

function renderCleanMd_(chat) {
  const lines = [`# ${chat.title}`, ''];
  if (CONFIG.INCLUDE_METADATA) {
    lines.push(`> **Model:** ${chat.model} | **Updated:** ${chat.updatedIso.replace('T', ' ').slice(0, 16)} UTC`, '', '---', '');
  }
  if (chat.systemInstruction) lines.push('## System Instructions', '', chat.systemInstruction, '', '---', '');
  lines.push(...formatTurnsMd_(chat.turns));
  return lines.join('\n').trim() + '\n';
}

function renderContinuationMd_(chat, turns, startIdx, endIdx, partNum) {
  const lines = [];
  if (partNum) lines.push(`# ${chat.title} (Part ${partNum})`, '');
  const rangeLabel = `Turns ${startIdx + 1}–${endIdx}`;
  if (CONFIG.INCLUDE_METADATA) {
    lines.push(`> **Continuation (${rangeLabel})** | **Model:** ${chat.model} | **Updated:** ${chat.updatedIso.replace('T', ' ').slice(0, 16)} UTC`, '', '---', '');
  } else {
    lines.push(`> **Continuation (${rangeLabel})**`, '', '---', '');
  }
  lines.push(...formatTurnsMd_(turns));
  return lines.join('\n').trim() + '\n';
}

function getSourceFolders_() {
  const out = [];
  const seenIds = new Set();
  const addFolder = f => {
    if (f && !f.isTrashed() && !seenIds.has(f.getId())) {
      seenIds.add(f.getId());
      out.push(f);
    }
  };
  for (const n of [...CONFIG.SOURCE_FOLDER_NAMES, CONFIG.KB_FOLDER_NAME]) {
    const it = DriveApp.getFoldersByName(n);
    while (it.hasNext()) addFolder(it.next());
  }
  const queries = [
    `title contains '${CONFIG.KB_FOLDER_NAME}' and trashed = false`,
    `title contains 'core' and trashed = false`
  ];
  for (const qStr of queries) {
    try {
      const q = DriveApp.searchFolders(qStr);
      while (q.hasNext()) {
        const f = q.next();
        const name = f.getName().trim();
        if (/^kb$/i.test(name) || /\[(kb|core)\]/i.test(name) || /\/kb(\/|$)/i.test(name)) {
          addFolder(f);
        }
      }
    } catch (e) {}
  }
  return out;
}

function getOrCreateFolder_(name) {
  const it = DriveApp.getFoldersByName(name);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFolder(name);
}

function cleanName_(raw) {
  return raw.replace(/\.(json|prompt|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled prompt';
}
```

### Apply Steps
1. Replace **all** of `Untitled.gs` (Select All → Delete → Paste) and **Save**.
2. Click **Deploy → Manage deployments → Edit (✏️) → Version: New version → Deploy** so your live Web App runs the fixed `doPost(e)`.
3. Run **`syncCleanMarkdown`** once to confirm it finishes cleanly in seconds.

*(Note: Since you don't even need `WEB_APP_URL` in Apps Script for `render.py`—your GitHub Secret already holds it—removing the `WEB_APP_URL` gate means Phase 2 will also work immediately on the next idle 4h batch or `flushPendingPdfsNow()`.)*

---

## User

You are messing out again. Apps script sends so many jobs tomy private GitHub repository. You are breaking my established architecture

---

## Model

You're right to stop here—here is **exactly** why those 38 jobs fired (and why ~194 more would fire next if we don't stop them right now):

1. **The exact cause of the flood:**
   * Your old `_sync_state.json` (`120` chats, matching your `119` PDFs) intentionally never tracked the **232 abandoned May-2026 `md_sync_*` keys** from your pre-PDF script.
   * When `migrateLegacyPropsAndUnlockUI()` imported those 232 `md_sync_*` keys (`t` and `m`, **no `p` or `pt`**) into `_sync_state.json`, Phase 2 saw `232` entries with `!prev.p` and started queuing all of them (`38` before hitting the 190s time guard, which also blocked Phase 3 so `KB tracked: 0` showed).
   * *(The good news in the screenshot: `Version 10 doPost` is completing in 6–7s, meaning the `render.py` / `doPost` contract itself is working properly.)*

---

### Run This Right Now to Stop All Further PDF Jobs (5 Seconds)

Paste this function at the bottom of `Untitled.gs`, select **`stopPdfFloodAndRestoreBaseline`**, and tap **Run** *(and if you don't want the current 38-job batch in GitHub Actions to finish rendering those May-2026 chats, tap **Cancel workflow** in `AI-Studio-pdf-worker → Actions`)*:

```javascript
function stopPdfFloodAndRestoreBaseline() {
  const props = PropertiesService.getScriptProperties();
  const mdFolder = getOrCreateFolder_(CONFIG.MD_FOLDER_NAME);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const stateFile = getOrCreateStateFile_(props, mdFolder);
    const state = JSON.parse(stateFile.getBlob().getDataAsString('UTF-8'));
    let settled = 0, withPdf = 0, kbCount = 0;

    for (const id of Object.keys(state.files || {})) {
      const rec = state.files[id];
      if (!rec) continue;
      if (rec.kbTarget) kbCount++;
      if (rec.p) {
        withPdf++;
      } else if (rec.t && !rec.pt) {
        // Settle legacy md_sync_ records so Phase 2 never mass-queues old chats
        rec.pt = rec.t;
        delete rec.qa;
        delete rec.qt;
        settled++;
      }
    }

    stateFile.setContent(JSON.stringify(state));
    props.setProperty(CONFIG.SCAN_STATE_KEY, new Date().toISOString());
    props.setProperty(CONFIG.DISPATCH_STATE_KEY, String(Date.now()));

    Logger.log(`Baseline restored! Settled ${settled} legacy records (0 more floods). Existing PDFs: ${withPdf}, KB entries: ${kbCount}`);
  } finally {
    lock.releaseLock();
  }
}
```

### What This Fixes Immediately
* Marks all un-rendered legacy `md_sync_*` records as baseline-settled (`pt = t`) so **0 more old chats get queued**, while any chat you actually edit or create from now on updates `t` and syncs normally.
* Resets the scan cursor and 4-hour PDF timer so your next 15-minute `syncCleanMarkdown` run returns to **~5 seconds** and Phase 3 (`ai-kb`) runs unblocked.

Run `stopPdfFloodAndRestoreBaseline` and share the log line so we confirm `Settled ...` and `Existing PDFs` look right!

---

## User

I have made dynamic incremental processing of chats in the architecture

---

## Model

Understood — your architecture is **strictly dynamic incremental** (`sinceIso` delta scans + turn-prefix `tc`/`th` `append` / `new_part` PDFs), so untouched older chats should never be mass-queued.

Here is where things stand right now:
1. **Your dynamic incremental engine itself is intact** in `Untitled.gs` (`hashTurns_`, `expectedTc`, `renderContinuationMd_`, `append`/`new_part`, and `Version 10 doPost` completing in ~6–7s in your screenshot confirms `AI-Studio-pdf-worker` is communicating properly with it).
2. **The only thing that violated incremental behavior** was `migrateLegacyPropsAndUnlockUI()` importing the 232 old untouched `md_sync_*` records (which had `t` and `m` but no `pt`/`p`), making Phase 2 treat them as newly modified.

### To Confirm Strict Incremental Mode Is Restored
1. If you haven't already, run **`stopPdfFloodAndRestoreBaseline`** once (from the previous message) so the remaining ~194 legacy `md_sync_*` records get `pt = t` and **0 more old chats** queue on the next 4-hour window.
2. Check your next 15-minute `syncCleanMarkdown` run in **Executions** — it should drop back to your normal **~5–10 seconds** with `PDF queued: 0` unless you actually edited or added a chat.

Let me know what `stopPdfFloodAndRestoreBaseline` logs (or when your next `syncCleanMarkdown` run completes), and whether you want to inspect anything in `AI-Studio-pdf-worker` (**#3**) next!

---

## User

Before updating AI-Studio-pdf-worker repository, you have to understand it's current status through the URLS

---

## Model

Here is the exact status of **`inikashx-hub/AI-Studio-pdf-worker`** based on your 24 URLs (before making any changes):

### 1. Current Workflow (`.github/workflows/build-pdfs.yml`)
From `FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 9/14, Part 11/14]:
* **Trigger & Concurrency:** `workflow_dispatch` only, `permissions: contents: write`, `concurrency: group: ai-studio-pdf-renderer` with `cancel-in-progress: false`, `timeout-minutes: 30`.
* **Caching (`actions/cache@v4`):** Caches `/tmp/apt-cache`, `~/.cache/pip`, and `/tmp/mj/node_modules` under key `pdf-deps-${{ runner.os }}-v1`.
* **Runtime Setup:** Still executes `sudo apt-get update -qq`, `apt-get install` (Pango, HarfBuzz, Fontconfig, Noto Emoji/Core, Symbola), `fc-cache -f`, `pip install` (`weasyprint`, `markdown-it-py`, `pygments`, `beautifulsoup4`, `requests`, `pypdf`), and `npm install mathjax-full@3` (only on cache miss).
* **Execution:** Passes `GAS_WEBHOOK_URL`, `GAS_SECRET`, `GITHUB_TOKEN`, and `GITHUB_REPO` to `python3 render.py`.

### 2. Current Renderer (`render.py`)
From `FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/9, Part 9/9]:
* **Rendering Stack:** `markdown-it-py` (`commonmark`, `table`, `strikethrough`), `Pygments`, `mermaid.ink` SVGs, `MathJax@3` via Node subprocess, `BeautifulSoup` auto-sized tables (`>= 5` columns wrapped in `.wide-page` landscape), `fix_inline_bullets`, and `WeasyPrint`.
* **Option A Incremental Modes (`mode`):**
  * `'full'`: Renders entire chat (`Page X of Y`).
  * `'new_part'`: Renders only continuation turns (`Cont. · Page X of Y`) as `(Part N).pdf`.
  * `'append'`: Renders only new turns (`delta_bytes`), calls `GAS_WEBHOOK_URL` (`action: 'get_pdf'`, 3 retries, `timeout=120`) to fetch `existingPdfId`, merges via `pypdf.PdfWriter()`, and POSTs back `{ secret, mode, sourceId, updatedMs, pdfName, pdfB64, expectedTc, nextTc, nextTh, part, partStartTc }` (4 retries, `timeout=180`, handles `lock timeout`).
* **Queue Cleanup (`delete_github_job`):** Loops through sorted `jobs/*.json`, extracts blob SHA via `git rev-parse HEAD:{rel_path}` (with GitHub Contents GET fallback), and deletes each job one-by-one via GitHub Contents API (`DELETE`).

---

### What Remaining Upgrades Actually Make Sense for `AI-Studio-pdf-worker`
1. **`.git` History Pruning (Highest Value Long-Term):** Every queued `jobs/*.json` (including embedded base64 assets) and every `Done jobs/...` deletion stays forever in `.git` history. Since `AI-Studio-pdf-worker` is a stateless worker queue, a tiny **scheduled monthly orphan-branch reset** (or manual trigger) keeps repo size near ~0 MB permanently.
2. **Pre-Upload Merged Size Guard (`render.py`):** Right now `Code.gs` only checks if the *existing* PDF is `< 15 MB` before queueing. If an image-heavy `append` pushes `old_bytes + delta_bytes` past ~18–20 MB inside `render.py`, `doPost` can still fail—falling back automatically to `new_part` (`(Part N+1).pdf`) or verifying `delete_github_job` HTTP `200` status makes `render.py` resilient.
3. **Optional — Pre-Built `ghcr.io` Container (`build-pdfs.yml`):** Replaces runtime `apt-get`/`fc-cache`/`pip`/`npm` steps (and `/tmp/apt-cache` permissions) with a pre-built Docker image, cutting remaining setup time (~25–35s → ~5–10s). *(Honest note: since your `actions/cache@v4` already works, this is purely a speed/polish optimization, not an urgent fix.)*

---

### Before I Write Any Update for `AI-Studio-pdf-worker`
Since you added extra enhancements after those chats in `ai-kb` and Apps Script:
* Do your live **`render.py`** and **`.github/workflows/build-pdfs.yml`** still match the exact versions above (`[Part 8/9]` and `[Part 9/14]`), **or** did you modify either file afterward? *(If you modified either one, paste it first so we merge cleanly without touching your existing setup.)*
* Also, let me know which of the 3 upgrades above (`history pruning`, `render.py guards`, `ghcr.io container`) you want included!

---

## User

I hasn't updated anything since the upgrade in your URLs that took place on yesterday

---

## Model

Since `render.py` (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/9]) [1.1] and `.github/workflows/build-pdfs.yml` (`FILE: chats/Optimizing Two-Step LLM Routing.md` [Part 9/14]) [1.4] match your live repo, here are the exact surgical upgrades for **`inikashx-hub/AI-Studio-pdf-worker`**—without rewriting your CSS, MathJax, Mermaid, or incremental `pypdf` logic.

*(Why I kept `actions/cache@v4` instead of `ghcr.io`: on clean GitHub-hosted `ubuntu-latest` VMs, pulling a ~500 MB private Docker image from `ghcr.io` takes ~15–25s anyway—roughly the same as cached `apt`/`pip`—so fixing the `/tmp/apt-cache` permissions and skipping setup when `jobs/` is empty gives better savings with zero Docker maintenance.)*

---

### 1. `render.py` — 2 Surgical Edits (Keep Everything Else Identical)

**Edit A — Retry on `409`/`5xx` and log failures in `delete_github_job`:** Replace your existing `delete_github_job` function (`FILE: chats/Fixing GitHub Actions Workflow Errors.md` [Part 8/9]) [1.1] with:

```python
def delete_github_job(rel_path: str, token: str, repo: str):
    if not token or not repo:
        return
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'}
    sha = None
    try:
        p = subprocess.run(['git', 'rev-parse', f'HEAD:{rel_path}'], capture_output=True, text=True)
        if p.returncode == 0:
            sha = p.stdout.strip()
    except Exception:
        pass
    url = f'https://api.github.com/repos/{repo}/contents/{urllib.parse.quote(rel_path)}'
    if not sha:
        r_get = requests.get(url, headers=headers, timeout=20)
        if r_get.status_code == 200:
            sha = r_get.json().get('sha')
    if not sha:
        return
```
