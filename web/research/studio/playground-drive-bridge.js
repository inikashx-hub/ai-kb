/**
 * Shared Google Drive Bridge pure engine for AI Studio Playground.
 *
 * Complements an existing Google AI Studio -> Google Drive -> Apps Script -> ai-kb
 * pipeline using shared Drive naming/folder conventions (default marker: "append ai-kb").
 * Handles marker detection, clean markdown serialization/parsing, invisible replay
 * metadata footers, content-hash deduplication, conflict detection, append-queue
 * state transitions, and RFC 6902 patch ops for undoable imports.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
export const DEFAULT_DRIVE_BRIDGE_CONFIG = {
    workspaceSlot: '',
    inboxFolderId: '',
    inboxFolderName: '',
    triggerMode: 'filename',
    triggerMarker: 'append ai-kb',
    filenameTemplate: '{date}-{slug}-{marker}.md',
    includeReplayFooter: true,
};
const REPLAY_FOOTER_REGEX = /\n*<!--\s*aikb-playground-meta:\s*(\{[\s\S]*?\})\s*-->\s*$/i;
const MAX_QUEUE_ENTRIES = 40;
export function normalizeDriveBridgeConfig(raw) {
    const triggerMode = raw?.triggerMode === 'folder' ? 'folder' : 'filename';
    const rawMarker = String(raw?.triggerMarker ?? DEFAULT_DRIVE_BRIDGE_CONFIG.triggerMarker).trim();
    const rawTemplate = String(raw?.filenameTemplate ?? DEFAULT_DRIVE_BRIDGE_CONFIG.filenameTemplate).trim();
    return {
        workspaceSlot: String(raw?.workspaceSlot ?? '').trim().toLowerCase().slice(0, 48),
        inboxFolderId: String(raw?.inboxFolderId ?? '').trim().slice(0, 160),
        inboxFolderName: String(raw?.inboxFolderName ?? '').trim().slice(0, 160),
        triggerMode,
        triggerMarker: (rawMarker || DEFAULT_DRIVE_BRIDGE_CONFIG.triggerMarker).slice(0, 80),
        filenameTemplate: (rawTemplate || DEFAULT_DRIVE_BRIDGE_CONFIG.filenameTemplate).slice(0, 120),
        includeReplayFooter: typeof raw?.includeReplayFooter === 'boolean'
            ? raw.includeReplayFooter
            : DEFAULT_DRIVE_BRIDGE_CONFIG.includeReplayFooter,
    };
}
function normalizeMarkerToken(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
/**
 * Strips the invisible Playground replay metadata HTML comment footer so
 * human-visible markdown and content hashes match Apps Script output.
 */
export function stripReplayFooter(markdown) {
    const text = String(markdown || '').replace(/\r\n/g, '\n');
    const match = text.match(REPLAY_FOOTER_REGEX);
    if (!match) {
        return { cleanMarkdown: text.trim(), replayMeta: null };
    }
    let replayMeta = null;
    try {
        const parsed = JSON.parse(match[1]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            replayMeta = parsed;
        }
    }
    catch {
        replayMeta = null;
    }
    return {
        cleanMarkdown: text.slice(0, match.index).trim(),
        replayMeta,
    };
}
/**
 * Deterministic 32-bit FNV-1a hex content hash over normalized markdown
 * (ignoring line endings, trailing whitespace, and replay metadata footer).
 */
export function computeNormalizedContentHash(markdown) {
    const { cleanMarkdown } = stripReplayFooter(markdown);
    const normalized = cleanMarkdown
        .split('\n')
        .filter((line) => !/^_Captured:\s.+_$/.test(line.trim()))
        .map((line) => line.replace(/[ \t]+$/g, ''))
        .join('\n')
        .trim()
        .toLowerCase();
    let hash = 0x811c9dc5;
    for (let i = 0; i < normalized.length; i += 1) {
        hash ^= normalized.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return `md-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
export function isAppCreatedDriveFile(file) {
    if (file.isAppCreated === true)
        return true;
    const props = file.appProperties;
    if (!props || typeof props !== 'object')
        return false;
    return props.aikbSource === 'playground';
}
export function detectMarkerState(params) {
    const normMarker = normalizeMarkerToken(params.config.triggerMarker);
    const appCreated = isAppCreatedDriveFile({
        appProperties: params.appProperties,
        isAppCreated: params.isAppCreated,
    });
    if (normMarker) {
        if (params.config.triggerMode === 'filename') {
            const normName = normalizeMarkerToken(params.name);
            if (normName.includes(normMarker)) {
                return 'triggered';
            }
        }
        else {
            const normFolderName = normalizeMarkerToken(params.folderName || params.config.inboxFolderName);
            const inInboxFolder = Boolean(params.config.inboxFolderId) &&
                Array.isArray(params.parents) &&
                params.parents.includes(params.config.inboxFolderId);
            if (inInboxFolder && normFolderName.includes(normMarker)) {
                return 'triggered';
            }
            if (!params.config.inboxFolderId && normFolderName.includes(normMarker) && params.folderName) {
                return 'triggered';
            }
        }
    }
    return appCreated ? 'draft' : 'external';
}
export function classifyDriveItem(raw, config, folderName = '') {
    const name = String(raw.name || 'Untitled').slice(0, 200);
    const appCreated = isAppCreatedDriveFile({
        appProperties: raw.appProperties,
        isAppCreated: raw.isAppCreated,
    });
    const canEdit = Boolean(raw.canEdit);
    const ownership = appCreated && (canEdit || raw.canEdit === undefined)
        ? 'app_created'
        : 'external_readonly';
    const markerState = detectMarkerState({
        name,
        parents: raw.parents,
        folderName,
        config,
        isAppCreated: appCreated,
        appProperties: raw.appProperties,
    });
    return {
        fileId: String(raw.fileId || raw.id || ''),
        name,
        mimeType: String(raw.mimeType || ''),
        modifiedTime: String(raw.modifiedTime || ''),
        headRevisionId: raw.headRevisionId ? String(raw.headRevisionId) : undefined,
        webViewLink: raw.webViewLink ? String(raw.webViewLink) : undefined,
        parents: Array.isArray(raw.parents) ? raw.parents.map((p) => String(p)) : undefined,
        appProperties: raw.appProperties && typeof raw.appProperties === 'object' ? { ...raw.appProperties } : undefined,
        canEdit: raw.canEdit,
        isAppCreated: appCreated,
        markerState,
        ownership,
        contentHash: raw.appProperties?.aikbHash || undefined,
    };
}
function slugifyTitle(raw) {
    const cleaned = String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 56);
    return cleaned || 'playground-run';
}
export function buildBridgeFilename(params) {
    const datePart = String(params.createdAt || new Date().toISOString()).slice(0, 10);
    const slug = slugifyTitle(params.title);
    const marker = params.applyMarker ? params.config.triggerMarker.trim() : '';
    const template = params.config.filenameTemplate || DEFAULT_DRIVE_BRIDGE_CONFIG.filenameTemplate;
    let name = template
        .replace(/\{date\}/gi, datePart)
        .replace(/\{slug\}/gi, slug)
        .replace(/\{marker\}/gi, marker);
    // Clean up duplicate separators when marker is omitted
    name = name
        .replace(/\s+/g, ' ')
        .replace(/[-_]{2,}/g, '-')
        .replace(/[-_\s]+(?=\.md$)/i, '')
        .replace(/^[-_\s]+/, '')
        .trim();
    if (!/\.md$/i.test(name)) {
        name = `${name}.md`;
    }
    return name.slice(0, 140);
}
export function serializePlaygroundRunToMarkdown(input) {
    const title = String(input.title || 'AI Studio Playground Run').trim().slice(0, 140);
    const ts = String(input.createdAt || new Date().toISOString());
    const parts = [`# ${title}`];
    const metaBits = [`Captured: ${ts.slice(0, 19).replace('T', ' ')} UTC`];
    if (input.replayMeta?.model)
        metaBits.push(`Model: ${input.replayMeta.model}`);
    if (input.replayMeta?.thinkingLevel)
        metaBits.push(`Thinking: ${input.replayMeta.thinkingLevel}`);
    if (input.replayMeta?.branchId)
        metaBits.push(`Branch: ${input.replayMeta.branchId}`);
    if (typeof input.replayMeta?.sourceRevision === 'number') {
        metaBits.push(`Rev: ${input.replayMeta.sourceRevision}`);
    }
    parts.push('', `_${metaBits.join(' · ')}_`);
    const sys = String(input.systemInstruction || '').trim();
    if (sys) {
        parts.push('', '## System Instruction', '', sys);
    }
    parts.push('', '## Prompt', '', String(input.prompt || '').trim() || '(Empty prompt)');
    parts.push('', '## Response', '', String(input.output || '').trim() || '(Empty response)');
    const citations = Array.isArray(input.citations)
        ? input.citations.filter((c) => c && c.title)
        : [];
    if (citations.length > 0) {
        const lines = citations.map((c) => (c.url ? `- [${c.title}](${c.url})` : `- ${c.title}`));
        parts.push('', '## Citations', '', ...lines);
    }
    const body = parts.join('\n').trim();
    if (input.includeReplayFooter !== false && input.replayMeta) {
        const footerPayload = {
            ...input.replayMeta,
            exportedAt: ts,
        };
        return `${body}\n\n<!-- aikb-playground-meta: ${JSON.stringify(footerPayload)} -->\n`;
    }
    return `${body}\n`;
}
function splitTopSections(cleanMarkdown) {
    const lines = cleanMarkdown.replace(/\r\n/g, '\n').split('\n');
    let title = '';
    const preambleLines = [];
    const sections = [];
    let currentHeading = '';
    let currentLines = [];
    const flush = () => {
        if (currentHeading) {
            sections.push({
                heading: currentHeading.toLowerCase(),
                body: currentLines.join('\n').trim(),
            });
        }
        currentHeading = '';
        currentLines = [];
    };
    for (const line of lines) {
        const h1 = line.match(/^#\s+(.+)$/);
        if (h1 && !title && !currentHeading && sections.length === 0) {
            title = h1[1].trim();
            continue;
        }
        const h2 = line.match(/^#{2,3}\s+(.+)$/);
        if (h2) {
            flush();
            currentHeading = h2[1].trim();
            continue;
        }
        if (currentHeading) {
            currentLines.push(line);
        }
        else {
            preambleLines.push(line);
        }
    }
    flush();
    return {
        title,
        sections,
        preamble: preambleLines.join('\n').trim(),
    };
}
export function parseDriveMarkdownToPlayground(rawContent, fileName = '') {
    const { cleanMarkdown, replayMeta } = stripReplayFooter(rawContent);
    const contentHash = computeNormalizedContentHash(cleanMarkdown);
    const { title: parsedTitle, sections, preamble } = splitTopSections(cleanMarkdown);
    const fallbackTitle = String(fileName || 'Imported Drive Note').replace(/\.md$/i, '').trim();
    const title = parsedTitle || fallbackTitle;
    let systemInstruction = '';
    let prompt = '';
    let output = '';
    const userTurns = [];
    const modelTurns = [];
    for (const sec of sections) {
        const h = sec.heading;
        if (/^(system|system instruction|system prompt|instructions?)\b/.test(h)) {
            systemInstruction = systemInstruction ? `${systemInstruction}\n\n${sec.body}` : sec.body;
        }
        else if (/^(prompt|user|user prompt|human|question|query|task)\b/.test(h)) {
            userTurns.push(sec.body);
        }
        else if (/^(response|model|assistant|output|answer|reply|gemini)\b/.test(h)) {
            modelTurns.push(sec.body);
        }
    }
    if (userTurns.length > 0 || modelTurns.length > 0) {
        prompt = userTurns.join('\n\n---\n\n').trim();
        output = modelTurns.join('\n\n---\n\n').trim();
    }
    else {
        // Support plain "User: ... / Model: ..." transcript exports or freeform markdown
        const turnRegex = /(?:^|\n)\s*\*\*(User|Human|Prompt|Model|Assistant|Gemini)\s*:?\*\*\s*\n?/gi;
        const matches = Array.from(cleanMarkdown.matchAll(turnRegex));
        if (matches.length >= 2) {
            const parsedUsers = [];
            const parsedModels = [];
            for (let i = 0; i < matches.length; i += 1) {
                const m = matches[i];
                const role = (m[1] || '').toLowerCase();
                const start = (m.index ?? 0) + m[0].length;
                const end = i + 1 < matches.length ? (matches[i + 1].index ?? cleanMarkdown.length) : cleanMarkdown.length;
                const text = cleanMarkdown.slice(start, end).trim();
                if (!text)
                    continue;
                if (role === 'user' || role === 'human' || role === 'prompt')
                    parsedUsers.push(text);
                else
                    parsedModels.push(text);
            }
            prompt = parsedUsers.join('\n\n---\n\n');
            output = parsedModels.join('\n\n---\n\n');
        }
        else {
            prompt = (preamble || cleanMarkdown).trim();
            output = '';
        }
    }
    return {
        title,
        systemInstruction: systemInstruction.trim(),
        prompt: prompt.trim(),
        output: output.trim(),
        replayMeta,
        cleanMarkdown,
        contentHash,
    };
}
export function checkDuplicateDraft(params) {
    const hash = String(params.contentHash || '').trim();
    if (!hash) {
        return { isDuplicate: false, reason: 'none', matchedId: null, matchedName: null };
    }
    const queueHit = params.queueEntries.find((entry) => entry.queueId !== params.excludeQueueId &&
        entry.status !== 'failed' &&
        entry.contentHash === hash);
    if (queueHit) {
        return {
            isDuplicate: true,
            reason: 'matches_queue',
            matchedId: queueHit.queueId,
            matchedName: queueHit.targetFileName,
        };
    }
    const driveHit = params.driveItems.find((item) => item.contentHash && item.contentHash === hash);
    if (driveHit) {
        return {
            isDuplicate: true,
            reason: 'matches_drive',
            matchedId: driveHit.fileId,
            matchedName: driveHit.name,
        };
    }
    return { isDuplicate: false, reason: 'none', matchedId: null, matchedName: null };
}
export function detectDriveConflict(params) {
    if (!params.linkedDoc) {
        return { hasConflict: false, reason: 'none' };
    }
    const timeChanged = Boolean(params.remoteModifiedTime) &&
        Boolean(params.linkedDoc.modifiedTime) &&
        params.remoteModifiedTime !== params.linkedDoc.modifiedTime;
    const hashChanged = Boolean(params.remoteContentHash) &&
        Boolean(params.linkedDoc.contentHash) &&
        params.remoteContentHash !== params.linkedDoc.contentHash;
    const headRevisionChanged = Boolean(params.remoteHeadRevisionId) &&
        Boolean(params.linkedDoc.headRevisionId) &&
        params.remoteHeadRevisionId !== params.linkedDoc.headRevisionId;
    if (timeChanged && hashChanged)
        return { hasConflict: true, reason: 'both_changed' };
    if (hashChanged)
        return { hasConflict: true, reason: 'content_hash_changed' };
    if (headRevisionChanged)
        return { hasConflict: true, reason: 'head_revision_changed' };
    if (timeChanged)
        return { hasConflict: true, reason: 'modified_time_changed' };
    return { hasConflict: false, reason: 'none' };
}
function normalizeSectionText(raw) {
    return String(raw || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/g, ''))
        .join('\n')
        .trim();
}
function splitLinesForDiff(text) {
    const norm = normalizeSectionText(text);
    return norm ? norm.split('\n') : [];
}
/**
 * Computes a clean line-level diff between `before` and `after` Markdown text.
 * Uses trim-prefix/suffix + DP LCS on medium sections, with a graceful line-set fallback
 * if either side exceeds the bounded DP window.
 */
export function diffMarkdownLines(before, after) {
    const a = splitLinesForDiff(before);
    const b = splitLinesForDiff(after);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) {
        start += 1;
    }
    let endA = a.length - 1;
    let endB = b.length - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) {
        endA -= 1;
        endB -= 1;
    }
    const out = [];
    for (let i = 0; i < start; i += 1) {
        out.push({ kind: 'same', line: a[i] });
    }
    const midA = a.slice(start, endA + 1);
    const midB = b.slice(start, endB + 1);
    if (midA.length * midB.length <= 16000) {
        const m = midA.length;
        const n = midB.length;
        const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
        for (let i = m - 1; i >= 0; i -= 1) {
            for (let j = n - 1; j >= 0; j -= 1) {
                dp[i][j] = midA[i] === midB[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }
        let i = 0;
        let j = 0;
        while (i < m && j < n) {
            if (midA[i] === midB[j]) {
                out.push({ kind: 'same', line: midA[i] });
                i += 1;
                j += 1;
            }
            else if (dp[i + 1][j] >= dp[i][j + 1]) {
                out.push({ kind: 'del', line: midA[i] });
                i += 1;
            }
            else {
                out.push({ kind: 'add', line: midB[j] });
                j += 1;
            }
        }
        while (i < m) {
            out.push({ kind: 'del', line: midA[i] });
            i += 1;
        }
        while (j < n) {
            out.push({ kind: 'add', line: midB[j] });
            j += 1;
        }
    }
    else {
        for (const line of midA)
            out.push({ kind: 'del', line });
        for (const line of midB)
            out.push({ kind: 'add', line });
    }
    for (let i = endA + 1; i < a.length; i += 1) {
        out.push({ kind: 'same', line: a[i] });
    }
    return out;
}
function findUniqueAnchors(base, target) {
    const basePos = new Map();
    for (let i = 0; i < base.length; i += 1) {
        const line = base[i];
        basePos.set(line, basePos.has(line) ? -1 : i);
    }
    const targetPos = new Map();
    for (let j = 0; j < target.length; j += 1) {
        const line = target[j];
        targetPos.set(line, targetPos.has(line) ? -1 : j);
    }
    const pairs = [];
    for (const [line, bi] of basePos.entries()) {
        if (bi < 0)
            continue;
        const ti = targetPos.get(line);
        if (ti !== undefined && ti >= 0) {
            pairs.push({ bi, ti });
        }
    }
    if (pairs.length === 0)
        return [];
    pairs.sort((a, b) => a.bi - b.bi);
    // Patience LIS on target index `ti` in O(k log k)
    const tailIdx = [];
    const prevIdx = new Array(pairs.length).fill(-1);
    for (let idx = 0; idx < pairs.length; idx += 1) {
        const ti = pairs[idx].ti;
        let lo = 0;
        let hi = tailIdx.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (pairs[tailIdx[mid]].ti < ti)
                lo = mid + 1;
            else
                hi = mid;
        }
        if (lo > 0)
            prevIdx[idx] = tailIdx[lo - 1];
        tailIdx[lo] = idx;
    }
    const lis = [];
    let cur = tailIdx.length > 0 ? tailIdx[tailIdx.length - 1] : -1;
    while (cur >= 0) {
        lis.push(pairs[cur]);
        cur = prevIdx[cur];
    }
    lis.reverse();
    return lis;
}
function extractHunksRange(base, target, offsetBase) {
    let start = 0;
    while (start < base.length && start < target.length && base[start] === target[start]) {
        start += 1;
    }
    let endBase = base.length - 1;
    let endTarget = target.length - 1;
    while (endBase >= start && endTarget >= start && base[endBase] === target[endTarget]) {
        endBase -= 1;
        endTarget -= 1;
    }
    const midBase = base.slice(start, endBase + 1);
    const midTarget = target.slice(start, endTarget + 1);
    const m = midBase.length;
    const n = midTarget.length;
    if (m === 0 && n === 0)
        return [];
    const absStart = offsetBase + start;
    if (m === 0 || n === 0) {
        return [{ baseStart: absStart, baseEnd: absStart + m, replacement: midTarget }];
    }
    if (m * n > 20000) {
        const anchors = findUniqueAnchors(midBase, midTarget);
        if (anchors.length > 0) {
            const out = [];
            let bCur = 0;
            let tCur = 0;
            for (const anchor of anchors) {
                if (anchor.bi > bCur || anchor.ti > tCur) {
                    out.push(...extractHunksRange(midBase.slice(bCur, anchor.bi), midTarget.slice(tCur, anchor.ti), absStart + bCur));
                }
                bCur = anchor.bi + 1;
                tCur = anchor.ti + 1;
            }
            if (bCur < m || tCur < n) {
                out.push(...extractHunksRange(midBase.slice(bCur), midTarget.slice(tCur), absStart + bCur));
            }
            return out;
        }
        return [{ baseStart: absStart, baseEnd: absStart + m, replacement: midTarget }];
    }
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i -= 1) {
        for (let j = n - 1; j >= 0; j -= 1) {
            dp[i][j] = midBase[i] === midTarget[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    const hunks = [];
    let i = 0;
    let j = 0;
    while (i < m || j < n) {
        if (i < m && j < n && midBase[i] === midTarget[j]) {
            i += 1;
            j += 1;
            continue;
        }
        const baseStart = absStart + i;
        const replacement = [];
        while (i < m || j < n) {
            if (i < m && j < n && midBase[i] === midTarget[j])
                break;
            if (i < m && (j >= n || dp[i + 1][j] >= dp[i][j + 1])) {
                i += 1;
            }
            else if (j < n) {
                replacement.push(midTarget[j]);
                j += 1;
            }
        }
        hunks.push({ baseStart, baseEnd: absStart + i, replacement });
    }
    return hunks;
}
function extractHunksAgainstBase(base, target) {
    return extractHunksRange(base, target, 0);
}
function mergeLinesThreeWay(baseText, localText, remoteText) {
    const base = splitLinesForDiff(baseText);
    const local = splitLinesForDiff(localText);
    const remote = splitLinesForDiff(remoteText);
    const localHunks = extractHunksAgainstBase(base, local);
    const remoteHunks = extractHunksAgainstBase(base, remote);
    if (localHunks.length === 0)
        return { merged: normalizeSectionText(remoteText), conflicted: false };
    if (remoteHunks.length === 0)
        return { merged: normalizeSectionText(localText), conflicted: false };
    const out = [];
    let cursor = 0;
    let li = 0;
    let ri = 0;
    let conflicted = false;
    const hunksEqual = (a, b) => a.baseStart === b.baseStart &&
        a.baseEnd === b.baseEnd &&
        a.replacement.length === b.replacement.length &&
        a.replacement.every((line, idx) => line === b.replacement[idx]);
    const hunksOverlap = (a, b) => {
        if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) {
            return a.baseStart === b.baseStart;
        }
        if (a.baseStart === a.baseEnd) {
            return a.baseStart >= b.baseStart && a.baseStart <= b.baseEnd;
        }
        if (b.baseStart === b.baseEnd) {
            return b.baseStart >= a.baseStart && b.baseStart <= a.baseEnd;
        }
        return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
    };
    while (li < localHunks.length || ri < remoteHunks.length) {
        const lh = localHunks[li];
        const rh = remoteHunks[ri];
        if (lh && rh && hunksOverlap(lh, rh)) {
            while (cursor < Math.min(lh.baseStart, rh.baseStart)) {
                out.push(base[cursor]);
                cursor += 1;
            }
            if (hunksEqual(lh, rh)) {
                out.push(...lh.replacement);
                cursor = Math.max(lh.baseEnd, rh.baseEnd);
            }
            else {
                // Consume any chained overlaps on both sides
                const spanEnd = Math.max(lh.baseEnd, rh.baseEnd);
                const localBlock = [...lh.replacement];
                const remoteBlock = [...rh.replacement];
                conflicted = true;
                out.push('<<<<<<< Local Playground');
                if (localBlock.length > 0)
                    out.push(...localBlock);
                out.push('=======');
                if (remoteBlock.length > 0)
                    out.push(...remoteBlock);
                out.push('>>>>>>> Google Drive');
                cursor = spanEnd;
            }
            li += 1;
            ri += 1;
            continue;
        }
        const pickLocal = Boolean(lh) && (!rh || lh.baseStart < rh.baseStart);
        const chosen = pickLocal ? lh : rh;
        if (!chosen)
            break;
        while (cursor < chosen.baseStart) {
            out.push(base[cursor]);
            cursor += 1;
        }
        out.push(...chosen.replacement);
        cursor = Math.max(cursor, chosen.baseEnd);
        if (pickLocal)
            li += 1;
        else
            ri += 1;
    }
    while (cursor < base.length) {
        out.push(base[cursor]);
        cursor += 1;
    }
    return { merged: out.join('\n').trim(), conflicted };
}
const SECTION_LABELS = [
    { field: 'systemInstruction', label: 'System Instruction' },
    { field: 'prompt', label: 'Prompt' },
    { field: 'output', label: 'Response' },
];
/**
 * 3-way Markdown merge across System Instruction, Prompt, and Response sections.
 * Disjoint section edits and disjoint line edits merge automatically; overlapping
 * line edits produce a structured conflict outcome with git-style markers and line diffs.
 */
export function mergeDriveMarkdownThreeWay(params) {
    const sections = [];
    const mergedSections = {
        systemInstruction: '',
        prompt: '',
        output: '',
    };
    const conflictFields = [];
    let autoMergedCount = 0;
    for (const { field, label } of SECTION_LABELS) {
        const base = normalizeSectionText(params.base?.[field] ?? '');
        const local = normalizeSectionText(params.local[field]);
        const remote = normalizeSectionText(params.remote[field]);
        const diffLines = diffMarkdownLines(local, remote);
        if (local === remote) {
            mergedSections[field] = local;
            sections.push({
                field,
                label,
                status: 'same',
                base,
                local,
                remote,
                merged: local,
                diffLines,
            });
            continue;
        }
        if (local === base) {
            mergedSections[field] = remote;
            autoMergedCount += 1;
            sections.push({
                field,
                label,
                status: 'remote_only',
                base,
                local,
                remote,
                merged: remote,
                diffLines,
            });
            continue;
        }
        if (remote === base) {
            mergedSections[field] = local;
            autoMergedCount += 1;
            sections.push({
                field,
                label,
                status: 'local_only',
                base,
                local,
                remote,
                merged: local,
                diffLines,
            });
            continue;
        }
        // Both local and remote modified this section relative to base.
        const lineMerge = params.base ? mergeLinesThreeWay(base, local, remote) : { merged: '', conflicted: true };
        if (!lineMerge.conflicted) {
            mergedSections[field] = lineMerge.merged;
            autoMergedCount += 1;
            sections.push({
                field,
                label,
                status: 'auto_merged',
                base,
                local,
                remote,
                merged: lineMerge.merged,
                diffLines,
            });
        }
        else {
            const conflictText = lineMerge.merged ||
                ['<<<<<<< Local Playground', local, '=======', remote, '>>>>>>> Google Drive']
                    .filter((part, idx, arr) => part !== '' || (idx !== 1 && idx !== arr.length - 2))
                    .join('\n');
            mergedSections[field] = conflictText;
            conflictFields.push(field);
            sections.push({
                field,
                label,
                status: 'conflict',
                base,
                local,
                remote,
                merged: conflictText,
                diffLines,
            });
        }
    }
    return {
        hasConflicts: conflictFields.length > 0,
        hasAnyChanges: sections.some((s) => s.status !== 'same'),
        autoMergedCount,
        conflictFields,
        sections,
        mergedSections,
    };
}
function isValidReplayAxes(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return false;
    const rec = raw;
    return (typeof rec.conciseness === 'number' &&
        typeof rec.citationStrictness === 'number' &&
        typeof rec.trapDepth === 'number' &&
        typeof rec.formality === 'number');
}
export function buildDriveBridgeSnapshotOps(params) {
    const ops = [];
    const allowEmpty = params.allowEmpty === true;
    if (allowEmpty || params.parsed.systemInstruction) {
        ops.push({
            op: 'replace',
            path: '/systemInstruction',
            value: params.parsed.systemInstruction,
        });
    }
    if (allowEmpty || params.parsed.prompt) {
        ops.push({
            op: 'replace',
            path: '/prompt',
            value: params.parsed.prompt,
        });
    }
    if (allowEmpty || params.parsed.output) {
        ops.push({
            op: 'replace',
            path: params.branchId === 'B' ? '/branchB/outputText' : '/branchA/outputText',
            value: params.parsed.output,
        });
    }
    const meta = params.parsed.replayMeta;
    if (meta && typeof meta.structuredOutput === 'boolean') {
        ops.push({
            op: 'replace',
            path: '/structuredOutput',
            value: meta.structuredOutput,
        });
    }
    if (meta && typeof meta.targetRecall === 'number' && Number.isFinite(meta.targetRecall)) {
        ops.push({
            op: 'replace',
            path: '/targetRecall',
            value: meta.targetRecall,
        });
    }
    if (meta && isValidReplayAxes(meta.dimSteerAxes)) {
        ops.push({
            op: 'replace',
            path: '/dimSteerAxes',
            value: {
                conciseness: meta.dimSteerAxes.conciseness,
                citationStrictness: meta.dimSteerAxes.citationStrictness,
                trapDepth: meta.dimSteerAxes.trapDepth,
                formality: meta.dimSteerAxes.formality,
            },
        });
    }
    return ops;
}
export function enqueueDraftEntry(queue, entry) {
    const next = [entry, ...queue.filter((item) => item.queueId !== entry.queueId)];
    return next.slice(0, MAX_QUEUE_ENTRIES);
}
export function updateQueueEntry(queue, queueId, patch) {
    return queue.map((item) => (item.queueId === queueId ? { ...item, ...patch } : item));
}
export function removeQueueEntry(queue, queueId) {
    return queue.filter((item) => item.queueId !== queueId);
}
//# sourceMappingURL=playground-drive-bridge.js.map