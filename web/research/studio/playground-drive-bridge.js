// Google Drive bidirectional markdown bridge for Playground runs: hashing, conflict detection, 3-way merge, and draft queue.
export const DEFAULT_DRIVE_BRIDGE_CONFIG = {
    enabled: false,
    folderName: 'AIKB-Playground',
    autoSync: false,
    conflictStrategy: 'manual',
};
export const DEFAULT_PLAYGROUND_DRIVE_CONFIG = {
    enabled: false,
    folderName: 'AIKB-Playground',
    autoSync: false,
    conflictStrategy: 'manual',
    triggerMarker: 'append ai-kb',
    triggerMode: 'filename',
    inboxFolderId: '',
    inboxFolderName: '',
    includeReplayFooter: true,
};
function stripControlAndNewlines(val, maxLen = 200) {
    return String(val ?? '')
        .replace(/[\r\n\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function sanitizeBridgeFilename(raw, fallback = 'playground-run.md') {
    const cleaned = String(raw ?? '')
        .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
        .replace(/\.\.+/g, '.')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[.\-\s]+|[.\s]+$/g, '')
        .slice(0, 120);
    if (!cleaned)
        return fallback;
    return cleaned.toLowerCase().endsWith('.md') ? cleaned : `${cleaned}.md`;
}
export function normalizeDriveBridgeConfig(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const strat = src.conflictStrategy;
    const base = {
        enabled: Boolean(src.enabled),
        folderName: String(src.folderName || DEFAULT_DRIVE_BRIDGE_CONFIG.folderName).trim() || DEFAULT_DRIVE_BRIDGE_CONFIG.folderName,
        autoSync: Boolean(src.autoSync),
        conflictStrategy: strat === 'prefer_local' || strat === 'prefer_remote' ? strat : 'manual',
    };
    const hasUiKeys = 'triggerMarker' in src ||
        'triggerMode' in src ||
        'inboxFolderId' in src ||
        'inboxFolderName' in src ||
        'includeReplayFooter' in src ||
        'workspaceSlot' in src;
    if (!hasUiKeys) {
        return base;
    }
    return {
        ...base,
        ...(typeof src.workspaceSlot === 'string' && src.workspaceSlot.trim()
            ? { workspaceSlot: src.workspaceSlot.trim().slice(0, 64) }
            : {}),
        triggerMarker: stripControlAndNewlines(src.triggerMarker ?? DEFAULT_PLAYGROUND_DRIVE_CONFIG.triggerMarker, 64) || DEFAULT_PLAYGROUND_DRIVE_CONFIG.triggerMarker,
        triggerMode: src.triggerMode === 'folder' ? 'folder' : 'filename',
        inboxFolderId: stripControlAndNewlines(src.inboxFolderId ?? '', 128),
        inboxFolderName: stripControlAndNewlines(src.inboxFolderName ?? '', 128),
        includeReplayFooter: src.includeReplayFooter !== undefined ? Boolean(src.includeReplayFooter) : true,
    };
}
export function computeNormalizedContentHash(text) {
    const norm = String(text || '').replace(/\r\n/g, '\n').trim();
    let h = 2166136261;
    for (let i = 0; i < norm.length; i++) {
        h ^= norm.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}`;
}
export function buildBridgeFilename(run = {}) {
    const slug = String(run.title || run.id || 'playground-run')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'playground-run';
    const datePart = String(run.createdAt || new Date().toISOString()).slice(0, 10).replace(/[^0-9-]/g, '') || '2026-01-01';
    if (run.applyMarker && run.config?.triggerMode !== 'folder') {
        const marker = stripControlAndNewlines(run.config?.triggerMarker || 'append ai-kb', 40)
            .replace(/[\\/:*?"<>|]+/g, '')
            .trim();
        if (marker) {
            return sanitizeBridgeFilename(`${datePart}-${slug} [${marker}].md`, `${datePart}-${slug}.md`);
        }
    }
    return `${datePart}-${slug}.md`;
}
export function classifyDriveItem(item = {}, config, folderName) {
    const obj = item && typeof item === 'object' ? item : {};
    if (!config) {
        const mime = String(obj.mimeType || '').toLowerCase();
        const name = String(obj.name || '').toLowerCase();
        if (mime.includes('folder'))
            return 'folder';
        if (mime.includes('markdown') || name.endsWith('.md'))
            return 'markdown';
        if (mime.includes('json') || name.endsWith('.json'))
            return 'json';
        return 'other';
    }
    const appProps = obj.appProperties && typeof obj.appProperties === 'object'
        ? obj.appProperties
        : {};
    const caps = obj.capabilities && typeof obj.capabilities === 'object'
        ? obj.capabilities
        : {};
    const name = String(obj.name || 'Untitled.md');
    const fileId = String(obj.fileId || obj.id || '');
    const mimeType = String(obj.mimeType || 'text/markdown');
    const modifiedTime = String(obj.modifiedTime || '');
    const headRevisionId = obj.headRevisionId ? String(obj.headRevisionId) : undefined;
    const webViewLink = obj.webViewLink ? String(obj.webViewLink) : undefined;
    const ownedByMe = obj.ownedByMe === undefined ? true : Boolean(obj.ownedByMe);
    const canEdit = caps.canEdit !== undefined ? Boolean(caps.canEdit) : obj.canEdit !== undefined ? Boolean(obj.canEdit) : ownedByMe;
    const isAppCreated = Boolean(obj.isAppCreated ||
        appProps.aikbSource === 'playground' ||
        obj.ownership === 'app_created');
    const marker = String(config.triggerMarker || 'append ai-kb').trim().toLowerCase();
    const mode = config.triggerMode === 'folder' ? 'folder' : 'filename';
    const activeFolder = String(folderName || config.inboxFolderName || '').trim().toLowerCase();
    const appMarker = String(appProps.aikbMarker || '').trim().toLowerCase();
    const escapedMarker = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const markerBoundaryRe = marker ? new RegExp(`(?:^|[\\s[\\]()_.,])${escapedMarker}(?:$|[\\s[\\]()_.,])`, 'i') : null;
    const isTriggered = mode === 'filename'
        ? Boolean(markerBoundaryRe && (markerBoundaryRe.test(name.toLowerCase()) || appMarker === marker))
        : Boolean(activeFolder && markerBoundaryRe && (markerBoundaryRe.test(activeFolder) || appMarker === marker));
    const markerState = isTriggered
        ? 'triggered'
        : isAppCreated
            ? 'draft'
            : 'external';
    const ownership = isAppCreated ? 'app_created' : 'external';
    const contentHash = String(obj.contentHash || appProps.aikbHash || '');
    return {
        fileId,
        name,
        mimeType,
        modifiedTime,
        headRevisionId,
        webViewLink,
        canEdit,
        isAppCreated,
        markerState,
        ownership,
        contentHash,
    };
}
export function serializePlaygroundRunToMarkdown(run = {}) {
    const title = stripControlAndNewlines(run.title || 'Playground Run', 180) || 'Playground Run';
    const id = stripControlAndNewlines(run.id || '', 120);
    const model = stripControlAndNewlines(run.model || '', 120);
    const systemInstruction = String(run.systemInstruction || '');
    const prompt = String(run.prompt || '');
    const response = String(run.response || run.output || '');
    const updatedAt = stripControlAndNewlines(run.updatedAt || run.createdAt || new Date().toISOString(), 64);
    const lines = [
        '---',
        `id: ${id}`,
        `title: ${title}`,
        `model: ${model}`,
        `updatedAt: ${updatedAt}`,
        '---',
        '',
        `# ${title}`,
        '',
    ];
    if (systemInstruction.trim()) {
        lines.push('## System Instruction', systemInstruction, '');
    }
    lines.push('## Prompt', prompt, '', '## Output', response, '');
    if (Array.isArray(run.citations) && run.citations.length > 0) {
        lines.push('## Citations');
        for (const c of run.citations) {
            if (!c || typeof c !== 'object')
                continue;
            const rec = c;
            const cTitle = stripControlAndNewlines(rec.title || 'Source', 160);
            const rawUrl = typeof rec.url === 'string' ? stripControlAndNewlines(rec.url, 300) : '';
            const cUrl = /^https?:\/\//i.test(rawUrl) ? ` (${rawUrl})` : '';
            lines.push(`- ${cTitle}${cUrl}`);
        }
        lines.push('');
    }
    if (run.includeReplayFooter && run.replayMeta && typeof run.replayMeta === 'object') {
        const safeJson = JSON.stringify(run.replayMeta).replace(/-->/g, '--\\u003e');
        lines.push(`<!-- ai-kb-replay:${safeJson} -->`, '');
    }
    return lines.join('\n');
}
function parseReplayComment(text) {
    const re = /<!--\s*ai-kb-replay:([\s\S]*?)-->/gi;
    let lastMatch = null;
    let hit;
    while ((hit = re.exec(text)) !== null) {
        lastMatch = hit;
    }
    if (!lastMatch)
        return null;
    try {
        const parsed = JSON.parse(lastMatch[1].trim());
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : null;
    }
    catch (err) {
        console.warn('[playground-drive-bridge] Malformed replay footer JSON:', err instanceof Error ? err.message : String(err));
        return null;
    }
}
export function parseDriveMarkdownToPlayground(markdown, _fileName) {
    const text = String(markdown || '').replace(/\r\n/g, '\n');
    const meta = {};
    const replayMeta = parseReplayComment(text);
    const cleanMarkdown = text.replace(/<!--\s*ai-kb-replay:[\s\S]*?-->/gi, '').trim();
    let body = cleanMarkdown;
    const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {
        body = body.slice(fm[0].length);
        for (const line of fm[1].split('\n')) {
            const idx = line.indexOf(':');
            if (idx > 0)
                meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
    }
    const sysHeadingMatch = body.match(/(?:^|\n)##\s+System Instruction\n/i);
    const promptHeadingMatch = body.match(/(?:^|\n)##\s+Prompt\n/i);
    const outputHeadingRe = /(?:^|\n)##\s+Output\n/gi;
    let lastOutputMatch = null;
    let m;
    while ((m = outputHeadingRe.exec(body)) !== null) {
        lastOutputMatch = m;
    }
    const citHeadingMatch = lastOutputMatch
        ? body.slice((lastOutputMatch.index ?? 0) + lastOutputMatch[0].length).match(/(?:^|\n)##\s+Citations\n/i)
        : null;
    const sysStart = sysHeadingMatch ? (sysHeadingMatch.index ?? 0) + sysHeadingMatch[0].length : -1;
    const promptIdx = promptHeadingMatch ? (promptHeadingMatch.index ?? 0) : -1;
    const promptStart = promptHeadingMatch ? promptIdx + promptHeadingMatch[0].length : 0;
    const outputStart = lastOutputMatch ? (lastOutputMatch.index ?? body.length) : body.length;
    const systemInstruction = sysStart >= 0
        ? body.slice(sysStart, promptIdx >= sysStart ? promptIdx : outputStart).trim()
        : '';
    const promptText = promptHeadingMatch && outputStart >= promptStart
        ? body.slice(promptStart, outputStart).trim()
        : sysStart >= 0
            ? ''
            : body.slice(0, outputStart).trim();
    let outputText = '';
    if (lastOutputMatch) {
        const afterOutput = body.slice((lastOutputMatch.index ?? 0) + lastOutputMatch[0].length);
        outputText = citHeadingMatch && citHeadingMatch.index !== undefined
            ? afterOutput.slice(0, citHeadingMatch.index).trim()
            : afterOutput.trim();
    }
    return {
        id: meta.id || '',
        title: meta.title || 'Imported Run',
        model: meta.model || '',
        updatedAt: meta.updatedAt || new Date().toISOString(),
        systemInstruction,
        prompt: promptText,
        output: outputText,
        response: outputText,
        cleanMarkdown,
        contentHash: computeNormalizedContentHash(text),
        replayMeta,
        rawMarkdown: text,
    };
}
export function checkDuplicateDraft(queueOrOpts = [], markdown = '') {
    if (!Array.isArray(queueOrOpts)) {
        const targetHash = String(queueOrOpts?.contentHash || '');
        if (!targetHash)
            return { isDuplicate: false, matchedId: null, matchedName: null };
        const queueMatch = (queueOrOpts.queueEntries || []).find(e => e.contentHash === targetHash);
        if (queueMatch) {
            return {
                isDuplicate: true,
                matchedId: queueMatch.writtenFileId || queueMatch.queueId || queueMatch.id || null,
                matchedName: queueMatch.targetFileName || queueMatch.filename || queueMatch.title || 'Queued Draft',
            };
        }
        const driveMatch = (queueOrOpts.driveItems || []).find(item => item.contentHash === targetHash);
        if (driveMatch) {
            return {
                isDuplicate: true,
                matchedId: driveMatch.fileId || null,
                matchedName: driveMatch.name || null,
            };
        }
        return { isDuplicate: false, matchedId: null, matchedName: null };
    }
    const hash = computeNormalizedContentHash(markdown);
    return queueOrOpts.find(e => e.contentHash === hash) || null;
}
function getQueueEntryId(item) {
    return String(item.queueId || item.id || '');
}
export function enqueueDraftEntry(queue = [], entry = {}) {
    const markdown = String(entry.markdownBody ?? entry.markdown ?? '');
    const now = new Date().toISOString();
    const safeName = entry.targetFileName
        ? sanitizeBridgeFilename(entry.targetFileName, buildBridgeFilename())
        : entry.filename
            ? sanitizeBridgeFilename(entry.filename, buildBridgeFilename())
            : buildBridgeFilename();
    const isUiShape = 'queueId' in entry || 'targetFileName' in entry || 'markdownBody' in entry;
    const normalized = isUiShape
        ? {
            ...entry,
            queueId: String(entry.queueId || entry.id || `drvq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
            targetFileName: safeName,
            markdownBody: markdown,
            contentHash: entry.contentHash || computeNormalizedContentHash(markdown),
            status: entry.status || 'pending',
            createdAt: entry.createdAt || now,
        }
        : {
            id: String(entry.id || `drv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
            filename: safeName,
            markdown,
            contentHash: entry.contentHash || computeNormalizedContentHash(markdown),
            status: entry.status || 'pending',
            createdAt: entry.createdAt || now,
            updatedAt: now,
            ...(entry.error ? { error: entry.error } : {}),
        };
    return [...queue, normalized];
}
export function updateQueueEntry(queue = [], id, patch = {}) {
    const now = new Date().toISOString();
    const safePatch = { ...patch };
    if (typeof safePatch.targetFileName === 'string') {
        safePatch.targetFileName = sanitizeBridgeFilename(safePatch.targetFileName, safePatch.targetFileName);
    }
    if (typeof safePatch.filename === 'string') {
        safePatch.filename = sanitizeBridgeFilename(safePatch.filename, safePatch.filename);
    }
    return queue.map(item => getQueueEntryId(item) === id
        ? {
            ...item,
            ...safePatch,
            ...('updatedAt' in item ? { updatedAt: now } : {}),
        }
        : item);
}
export function removeQueueEntry(queue = [], id) {
    return queue.filter(item => getQueueEntryId(item) !== id);
}
export function detectDriveConflict(localOrOpts, remoteHash = '', baseHash = '') {
    if (localOrOpts && typeof localOrOpts === 'object') {
        const linked = localOrOpts.linkedDoc || {};
        if (localOrOpts.remoteHeadRevisionId &&
            linked.headRevisionId &&
            localOrOpts.remoteHeadRevisionId !== linked.headRevisionId) {
            return { hasConflict: true, reason: 'remote_revision_changed', remoteChanged: true };
        }
        if (localOrOpts.remoteContentHash &&
            linked.contentHash &&
            localOrOpts.remoteContentHash !== linked.contentHash) {
            return { hasConflict: true, reason: 'remote_hash_changed', remoteChanged: true };
        }
        if (!localOrOpts.remoteHeadRevisionId &&
            !localOrOpts.remoteContentHash &&
            localOrOpts.remoteModifiedTime &&
            linked.modifiedTime &&
            localOrOpts.remoteModifiedTime !== linked.modifiedTime) {
            return { hasConflict: true, reason: 'remote_modified_time_changed', remoteChanged: true };
        }
        return { hasConflict: false, reason: '', remoteChanged: false };
    }
    const localHash = String(localOrOpts || '');
    if (!localHash || !remoteHash || localHash === remoteHash)
        return { conflict: false, kind: 'none' };
    if (baseHash && localHash === baseHash)
        return { conflict: false, kind: 'remote_ahead' };
    if (baseHash && remoteHash === baseHash)
        return { conflict: false, kind: 'local_ahead' };
    return { conflict: true, kind: 'diverged' };
}
function computeLcsOps(a, b) {
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
        if (i < n && j < m && a[i] === b[j]) {
            ops.push({ type: 'same', line: a[i], aIdx: i, bIdx: j });
            i++;
            j++;
        }
        else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
            ops.push({ type: 'del', line: a[i], aIdx: i, bIdx: j });
            i++;
        }
        else {
            ops.push({ type: 'add', line: b[j], aIdx: i, bIdx: j });
            j++;
        }
    }
    return ops;
}
export function diffMarkdownLines(a, b) {
    const la = String(a || '').replace(/\r\n/g, '\n').split('\n');
    const lb = String(b || '').replace(/\r\n/g, '\n').split('\n');
    return computeLcsOps(la, lb).map(({ type, line }) => ({ type, line }));
}
function collectAnchoredEdits(base, side) {
    const ops = computeLcsOps(base, side);
    const inserts = Array.from({ length: base.length + 1 }, () => []);
    const replacements = new Array(base.length).fill(null);
    let k = 0;
    while (k < ops.length) {
        if (ops[k].type === 'same') {
            k++;
            continue;
        }
        const dels = [];
        const adds = [];
        const anchor = ops[k].aIdx;
        while (k < ops.length && ops[k].type !== 'same') {
            if (ops[k].type === 'del')
                dels.push(ops[k].aIdx);
            else
                adds.push(ops[k].line);
            k++;
        }
        if (dels.length === 0) {
            inserts[anchor].push(...adds);
        }
        else if (dels.length === 1 && adds.length === 1) {
            replacements[dels[0]] = [adds[0]];
        }
        else {
            replacements[dels[0]] = adds;
            for (let d = 1; d < dels.length; d++)
                replacements[dels[d]] = [];
        }
    }
    return { inserts, replacements };
}
export function mergeDriveMarkdownThreeWay(baseOrOpts, local = '', remote = '') {
    if (baseOrOpts && typeof baseOrOpts === 'object') {
        const baseSec = baseOrOpts.base || { systemInstruction: '', prompt: '', output: '' };
        const localSec = baseOrOpts.local;
        const remoteSec = baseOrOpts.remote;
        const specs = [
            { field: 'systemInstruction', label: 'System Instruction' },
            { field: 'prompt', label: 'Prompt' },
            { field: 'output', label: 'Output' },
        ];
        const sections = [];
        const conflictFields = [];
        let autoMergedCount = 0;
        let hasAnyChanges = false;
        for (const { field, label } of specs) {
            const bVal = String(baseSec[field] || '');
            const lVal = String(localSec[field] || '');
            const rVal = String(remoteSec[field] || '');
            const diffLines = diffMarkdownLines(lVal, rVal);
            if (lVal === rVal) {
                sections.push({ field, label, status: 'same', local: lVal, remote: rVal, merged: lVal, diffLines });
                continue;
            }
            hasAnyChanges = true;
            if (baseOrOpts.base && lVal === bVal) {
                sections.push({ field, label, status: 'remote_only', local: lVal, remote: rVal, merged: rVal, diffLines });
                autoMergedCount += 1;
            }
            else if (baseOrOpts.base && rVal === bVal) {
                sections.push({ field, label, status: 'local_only', local: lVal, remote: rVal, merged: lVal, diffLines });
                autoMergedCount += 1;
            }
            else {
                const lineMerge = mergeDriveMarkdownThreeWay(bVal, lVal, rVal);
                const status = lineMerge.hasConflicts ? 'conflict' : 'auto_merged';
                if (lineMerge.hasConflicts)
                    conflictFields.push(field);
                else
                    autoMergedCount += 1;
                sections.push({
                    field,
                    label,
                    status,
                    local: lVal,
                    remote: rVal,
                    merged: lineMerge.merged,
                    diffLines,
                });
            }
        }
        return {
            sections,
            mergedSections: {
                systemInstruction: sections[0].merged,
                prompt: sections[1].merged,
                output: sections[2].merged,
            },
            conflictFields,
            hasConflicts: conflictFields.length > 0,
            hasAnyChanges,
            autoMergedCount,
        };
    }
    const bLines = String(baseOrOpts || '').replace(/\r\n/g, '\n').split('\n');
    const lLines = String(local || '').replace(/\r\n/g, '\n').split('\n');
    const rLines = String(remote || '').replace(/\r\n/g, '\n').split('\n');
    const lEdits = collectAnchoredEdits(bLines, lLines);
    const rEdits = collectAnchoredEdits(bLines, rLines);
    const out = [];
    let hasConflicts = false;
    const pushLines = (a, b) => {
        if (a.length === 0) {
            out.push(...b);
        }
        else if (b.length === 0 || a.join('\n') === b.join('\n')) {
            out.push(...a);
        }
        else {
            hasConflicts = true;
            out.push('<<<<<<< LOCAL', ...a, '=======', ...b, '>>>>>>> REMOTE');
        }
    };
    for (let i = 0; i <= bLines.length; i++) {
        pushLines(lEdits.inserts[i], rEdits.inserts[i]);
        if (i === bLines.length)
            break;
        const lr = lEdits.replacements[i];
        const rr = rEdits.replacements[i];
        if (lr === null && rr === null)
            out.push(bLines[i]);
        else if (lr === null)
            out.push(...rr);
        else if (rr === null)
            out.push(...lr);
        else
            pushLines(lr, rr);
    }
    return { merged: out.join('\n'), hasConflicts };
}
export function buildDriveBridgeSnapshotOps(input = {}) {
    if (input && typeof input.parsed === 'object' && input.parsed !== null) {
        const branchId = input.branchId === 'B' ? 'B' : 'A';
        const allowEmpty = Boolean(input.allowEmpty);
        const p = input.parsed;
        const ops = [];
        if (typeof p.systemInstruction === 'string' && (allowEmpty || p.systemInstruction.trim())) {
            ops.push({ op: 'replace', path: '/systemInstruction', value: p.systemInstruction });
        }
        if (typeof p.prompt === 'string' && (allowEmpty || p.prompt.trim())) {
            ops.push({ op: 'replace', path: '/prompt', value: p.prompt });
        }
        const outVal = typeof p.output === 'string' ? p.output : typeof p.response === 'string' ? p.response : '';
        if ((typeof p.output === 'string' || typeof p.response === 'string') && (allowEmpty || outVal.trim())) {
            ops.push({ op: 'replace', path: `/branch${branchId}/outputText`, value: outVal });
        }
        return ops;
    }
    const ops = [];
    if (typeof input.model === 'string' && input.model.trim()) {
        ops.push({ op: 'replace', path: '/branchA/model', value: input.model });
    }
    if (typeof input.prompt === 'string') {
        ops.push({ op: 'replace', path: '/prompt', value: input.prompt });
    }
    const outVal = typeof input.output === 'string' ? input.output : typeof input.response === 'string' ? input.response : undefined;
    if (outVal !== undefined) {
        ops.push({ op: 'replace', path: '/branchA/outputText', value: outVal });
    }
    return ops;
}
//# sourceMappingURL=playground-drive-bridge.js.map