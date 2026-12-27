import { DEFAULT_SBI_PO_SLOTS, MAX_PACK_SLOTS, normalizePackSlot } from "../studio/domain-packs.js";
import { bytesToBase64Url, utf8ToBytes } from "./duet-core.js";
import { mergeToolSources } from "../studio/project-helpers.js";
// ============================================================================
// Consolidated from src/research/workspace/workspace-token-helpers.ts
// ============================================================================
export const WORKSPACE_SLOTS = DEFAULT_SBI_PO_SLOTS;
export function sanitizeAccessToken(rawToken = '') {
    if (typeof rawToken !== 'string')
        return '';
    const clean = rawToken.replace(/[\r\n\x00-\x1f]/g, '').trim();
    if (clean.length < 16 || clean.length > 4096)
        return '';
    return clean;
}
export function resolveWorkspaceSlots(slotDefsOrPack = null) {
    if (!slotDefsOrPack)
        return WORKSPACE_SLOTS;
    const rawList = Array.isArray(slotDefsOrPack)
        ? slotDefsOrPack
        : Array.isArray(slotDefsOrPack?.workspaceSlots)
            ? slotDefsOrPack.workspaceSlots
            : null;
    if (!rawList || !rawList.length)
        return WORKSPACE_SLOTS;
    const out = [];
    const seen = new Set();
    for (let i = 0; i < Math.min(MAX_PACK_SLOTS, rawList.length); i += 1) {
        const norm = normalizePackSlot(rawList[i], i);
        if (!seen.has(norm.id)) {
            seen.add(norm.id);
            out.push(norm);
        }
    }
    return out.length ? out : WORKSPACE_SLOTS;
}
export function extractTransientWorkspaceTokens(rawHeaderOrReq, slotDefs = null) {
    let rawHeader = '';
    if (typeof rawHeaderOrReq === 'string') {
        rawHeader = rawHeaderOrReq;
    }
    else if (rawHeaderOrReq?.headers) {
        if (typeof rawHeaderOrReq.headers.get === 'function') {
            rawHeader = rawHeaderOrReq.headers.get('x-google-workspace-tokens') || '';
        }
        else if (typeof rawHeaderOrReq.headers === 'object') {
            rawHeader =
                rawHeaderOrReq.headers['x-google-workspace-tokens'] ||
                    rawHeaderOrReq.headers['X-Google-Workspace-Tokens'] ||
                    '';
        }
    }
    else if (typeof rawHeaderOrReq?.get === 'function') {
        rawHeader = rawHeaderOrReq.get('x-google-workspace-tokens') || '';
    }
    const out = {};
    const trimmed = String(rawHeader || '').trim();
    if (!trimmed)
        return out;
    const slots = resolveWorkspaceSlots(slotDefs);
    try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            return out;
        for (const def of slots) {
            const tok = parsed[def.id];
            if (typeof tok === 'string') {
                const clean = tok.replace(/[\r\n\x00-\x1f]/g, '').trim();
                if (clean.length >= 16 && clean.length <= 4096) {
                    out[def.id] = clean;
                }
            }
        }
    }
    catch {
        return out;
    }
    return out;
}
export function mergeWorkspaceTokenMaps(transientTokens = {}, vaultedTokens = {}, slotDefs = null) {
    const slots = resolveWorkspaceSlots(slotDefs);
    const merged = {};
    for (const def of slots) {
        const tTok = sanitizeAccessToken(transientTokens?.[def.id] || '');
        const vTok = sanitizeAccessToken(vaultedTokens?.[def.id] || '');
        if (tTok) {
            merged[def.id] = tTok;
        }
        else if (vTok) {
            merged[def.id] = vTok;
        }
    }
    return merged;
}
/**
 * Pure runtime-agnostic Google Workspace 5-slot router, REST request builders,
 * Morning Brief & Schedule Digest builders, and Gemini Function Declarations.
 */
export const WORKSPACE_OAUTH_SCOPES = [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.compose',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/tasks',
];
const DEFAULT_SLOT_MAP = new Map(WORKSPACE_SLOTS.map(s => [s.id, s]));
export const WORKSPACE_READ_TOOLS = new Set([
    'ws_calendar_list_events',
    'ws_gmail_search_messages',
    'ws_drive_search_files',
    'ws_drive_list_folders',
    'ws_drive_read_file',
    'ws_tasks_list',
    'ws_morning_brief_sync',
]);
export const WORKSPACE_WRITE_TOOLS = new Set([
    'ws_calendar_create_event',
    'ws_gmail_create_draft',
    'ws_gmail_send_draft',
    'ws_drive_save_note',
    'ws_drive_update_note',
    'ws_tasks_upsert',
]);
export const WORKSPACE_TOOL_NAMES = new Set([
    ...WORKSPACE_READ_TOOLS,
    ...WORKSPACE_WRITE_TOOLS,
]);
export function isWorkspaceTool(name = '') {
    return WORKSPACE_TOOL_NAMES.has(String(name || '').trim());
}
export function isWorkspaceWriteTool(name = '') {
    return WORKSPACE_WRITE_TOOLS.has(String(name || '').trim());
}
export function normalizeWorkspaceSlotId(rawSlot = '', slotDefsOrPack = null) {
    const s = String(rawSlot || '').trim().toLowerCase();
    if (!s || s === 'auto')
        return '';
    const slots = resolveWorkspaceSlots(slotDefsOrPack);
    const slotMap = slots === WORKSPACE_SLOTS ? DEFAULT_SLOT_MAP : new Map(slots.map(def => [def.id, def]));
    if (slotMap.has(s))
        return s;
    if (s === 'reasoning' || s === 'reason' || s === 'lr')
        return slotMap.has('reasoning') ? 'reasoning' : '';
    if (s === 'maths' || s === 'math' || s === 'quant' || s === 'qa' || s === 'di')
        return slotMap.has('maths') ? 'maths' : '';
    if (s === 'english' || s === 'eng' || s === 'verbal' || s === 'rc')
        return slotMap.has('english') ? 'english' : '';
    if (s === 'ga' || s === 'general_awareness' || s === 'general-awareness' || s === 'banking' || s === 'awareness') {
        return slotMap.has('ga') ? 'ga' : '';
    }
    if (s === 'misc' || s === 'miscellaneous' || s === 'other' || s === 'default')
        return slotMap.has('misc') ? 'misc' : '';
    for (const def of slots) {
        if (String(def.shortLabel || '').trim().toLowerCase() === s)
            return def.id;
        if (String(def.label || '').trim().toLowerCase() === s)
            return def.id;
        if (Array.isArray(def.defaultSubjects) && def.defaultSubjects.some(ds => String(ds).trim().toLowerCase() === s)) {
            return def.id;
        }
    }
    return '';
}
export function getDefaultFallbackSlot(slotDefsOrPack = null) {
    const slots = resolveWorkspaceSlots(slotDefsOrPack);
    return slots.find(s => s.id === 'misc') || slots[slots.length - 1] || WORKSPACE_SLOTS[WORKSPACE_SLOTS.length - 1];
}
export function getSlotConfig(slotId = '', slotDefsOrPack = null) {
    const slots = resolveWorkspaceSlots(slotDefsOrPack);
    const slotMap = slots === WORKSPACE_SLOTS ? DEFAULT_SLOT_MAP : new Map(slots.map(def => [def.id, def]));
    const norm = normalizeWorkspaceSlotId(slotId, slots);
    if (norm && slotMap.has(norm))
        return slotMap.get(norm);
    return getDefaultFallbackSlot(slots);
}
const SLOT_KEYWORD_REGEX_CACHE = new WeakMap();
function compileKeywordRegex(rawKw) {
    const kw = String(rawKw || '').trim().toLowerCase();
    if (!kw)
        return null;
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return kw.length <= 4
        ? new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`)
        : new RegExp(`(?:^|[^a-z0-9])${escaped}`);
}
function getCompiledSlotRegexes(def) {
    const cached = SLOT_KEYWORD_REGEX_CACHE.get(def);
    if (cached)
        return cached;
    const subjectRes = (Array.isArray(def.defaultSubjects) ? def.defaultSubjects : [])
        .map(compileKeywordRegex)
        .filter((r) => r !== null);
    const keywordRes = (Array.isArray(def.keywords) ? def.keywords : [])
        .map(compileKeywordRegex)
        .filter((r) => r !== null);
    const entry = { subjectRes, keywordRes };
    SLOT_KEYWORD_REGEX_CACHE.set(def, entry);
    return entry;
}
function matchesCompiledSlot(def, hay, includeSubjects) {
    const { subjectRes, keywordRes } = getCompiledSlotRegexes(def);
    if (includeSubjects && subjectRes.some(r => r.test(hay)))
        return true;
    return keywordRes.some(r => r.test(hay));
}
export function routeWorkspaceSlot({ slot = '', subject = '', topicScope = '', query = '', connectedSlots = null, slotDefs = null, } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs);
    const fallbackDef = getDefaultFallbackSlot(slots);
    const connectedSet = connectedSlots
        ? new Set((Array.isArray(connectedSlots) ? connectedSlots : Object.keys(connectedSlots)).map(k => normalizeWorkspaceSlotId(k, slots)).filter(Boolean))
        : null;
    const finalize = (slotId, reason) => {
        const cfg = getSlotConfig(slotId, slots);
        const isConnected = connectedSet ? connectedSet.has(cfg.id) : false;
        return {
            slot: cfg.id,
            label: cfg.label,
            reason,
            connected: isConnected,
        };
    };
    const explicit = normalizeWorkspaceSlotId(slot, slots);
    if (explicit)
        return finalize(explicit, 'explicit_slot');
    const subjNorm = normalizeWorkspaceSlotId(subject, slots);
    if (subjNorm)
        return finalize(subjNorm, 'subject');
    const subjHay = `${subject || ''} ${topicScope || ''}`.toLowerCase();
    if (subjHay.trim()) {
        for (const def of slots) {
            if (slots.length > 1 && def.id === fallbackDef.id && def.id === 'misc')
                continue;
            if (matchesCompiledSlot(def, subjHay, true)) {
                return finalize(def.id, 'topic_scope');
            }
        }
    }
    const queryHay = String(query || '').toLowerCase();
    if (queryHay.trim()) {
        for (const def of slots) {
            if (slots.length > 1 && def.id === fallbackDef.id && def.id === 'misc')
                continue;
            if (matchesCompiledSlot(def, queryHay, false)) {
                return finalize(def.id, 'query_keyword');
            }
        }
    }
    return finalize(fallbackDef.id, fallbackDef.id === 'misc' ? 'default_misc' : 'default_fallback');
}
export function buildCalendarListRequest({ timeMin = '', timeMax = '', maxResults = 15, q = '', } = {}) {
    const now = new Date();
    const start = timeMin || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
    const startMs = Date.parse(start);
    if (!Number.isFinite(startMs))
        throw new Error('Valid ISO timeMin timestamp is required.');
    const end = timeMax || new Date(startMs + 7 * 24 * 60 * 60 * 1000).toISOString();
    if (timeMax && !Number.isFinite(Date.parse(String(end)))) {
        throw new Error('Valid ISO timeMax timestamp is required.');
    }
    const rawMax = Number(maxResults);
    const safeMax = Math.max(1, Math.min(50, Math.trunc(Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 15)));
    const params = new URLSearchParams({
        singleEvents: 'true',
        orderBy: 'startTime',
        timeMin: start,
        timeMax: end,
        maxResults: String(safeMax),
    });
    if (q && String(q).trim())
        params.set('q', String(q).trim().slice(0, 200));
    return {
        method: 'GET',
        url: `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    };
}
export function normalizeCalendarEventItem(item = {}, slot = 'misc', slotDefs = null) {
    const startRaw = item?.start?.dateTime || item?.start?.date || '';
    const endRaw = item?.end?.dateTime || item?.end?.date || '';
    return {
        id: String(item?.id || ''),
        slot: getSlotConfig(slot, slotDefs).id,
        summary: String(item?.summary || '(Untitled event)').slice(0, 240),
        description: String(item?.description || '').slice(0, 800),
        location: String(item?.location || '').slice(0, 160),
        start: String(startRaw),
        end: String(endRaw),
        allDay: Boolean(item?.start?.date && !item?.start?.dateTime),
        htmlLink: String(item?.htmlLink || ''),
        status: String(item?.status || 'confirmed'),
    };
}
export function normalizeCalendarListResponse(json = {}, slot = 'misc', slotDefs = null) {
    const items = Array.isArray(json?.items) ? json.items : [];
    return items
        .filter((it) => it && it.status !== 'cancelled')
        .map((it) => normalizeCalendarEventItem(it, slot, slotDefs));
}
export function buildCalendarCreateRequest({ summary = '', startIso = '', endIso = '', description = '', location = '', timeZone = 'Asia/Kolkata', } = {}) {
    const cleanSummary = String(summary || '').trim().slice(0, 240);
    if (!cleanSummary)
        throw new Error('Calendar event summary is required.');
    const startMs = Date.parse(String(startIso || ''));
    if (!Number.isFinite(startMs))
        throw new Error('Valid ISO startIso timestamp is required.');
    const endMs = Number.isFinite(Date.parse(String(endIso || '')))
        ? Date.parse(String(endIso))
        : startMs + 45 * 60 * 1000;
    return {
        method: 'POST',
        url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        body: {
            summary: cleanSummary,
            description: String(description || '').slice(0, 2000),
            ...(location ? { location: String(location).slice(0, 160) } : {}),
            start: { dateTime: new Date(startMs).toISOString(), timeZone: String(timeZone || 'Asia/Kolkata') },
            end: { dateTime: new Date(Math.max(endMs, startMs + 5 * 60_000)).toISOString(), timeZone: String(timeZone || 'Asia/Kolkata') },
        },
    };
}
export function buildGmailSearchRequest({ q = '', maxResults = 10, unreadOnly = false } = {}) {
    let finalQ = String(q || '').trim().slice(0, 240);
    if (unreadOnly && !/\bis:unread\b/i.test(finalQ)) {
        finalQ = finalQ ? `${finalQ} is:unread` : 'is:unread';
    }
    const rawMax = Number(maxResults);
    const safeMax = Math.max(1, Math.min(25, Math.trunc(Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 10)));
    const params = new URLSearchParams({
        maxResults: String(safeMax),
    });
    if (finalQ)
        params.set('q', finalQ);
    return {
        method: 'GET',
        url: `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    };
}
export function buildGmailMessageRequest(messageId = '') {
    const id = encodeURIComponent(String(messageId || '').trim());
    if (!id)
        throw new Error('Gmail message ID is required.');
    return {
        method: 'GET',
        url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
    };
}
const EXAM_ALERT_RE = /\b(sbi|ibps|rbi|sebi|nabard|admit card|scorecard|oliveboard|practicemock|guidely|smartkeeda|testbook|notification|exam|prelims|mains|cutoff|percentile|mock)\b/i;
export function classifyExamGmailMessage(msg = {}, alertKeywords = null) {
    const hay = `${msg.subject || ''} ${msg.from || ''} ${msg.snippet || ''}`;
    const kwList = Array.isArray(alertKeywords) ? alertKeywords.map(k => String(k || '').trim()).filter(Boolean) : [];
    if (kwList.length) {
        const escaped = kwList.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const customRe = new RegExp(`\\b(${escaped.join('|')})\\b`, 'i');
        const match = hay.match(customRe);
        return {
            isExamAlert: Boolean(match),
            matchedKeyword: match ? match[1].toLowerCase() : '',
        };
    }
    const match = hay.match(EXAM_ALERT_RE);
    return {
        isExamAlert: Boolean(match),
        matchedKeyword: match ? match[1].toLowerCase() : '',
    };
}
export function normalizeGmailMessageSummary(rawMsg = {}, slot = 'misc', { slotDefs = null, alertKeywords = null } = {}) {
    const headers = Array.isArray(rawMsg?.payload?.headers) ? rawMsg.payload.headers : [];
    const getHeader = (name) => {
        const h = headers.find((x) => String(x?.name || '').toLowerCase() === name.toLowerCase());
        return String(h?.value || '').trim();
    };
    const subject = getHeader('Subject') || String(rawMsg?.subject || '(No Subject)');
    const from = getHeader('From') || String(rawMsg?.from || '');
    const date = getHeader('Date') || String(rawMsg?.date || '');
    const snippet = String(rawMsg?.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 320);
    const labelIds = Array.isArray(rawMsg?.labelIds) ? rawMsg.labelIds : [];
    const base = {
        id: String(rawMsg?.id || ''),
        threadId: String(rawMsg?.threadId || ''),
        slot: getSlotConfig(slot, slotDefs).id,
        subject: subject.slice(0, 220),
        from: from.slice(0, 160),
        date: date.slice(0, 80),
        snippet,
        unread: labelIds.includes('UNREAD'),
    };
    return {
        ...base,
        ...classifyExamGmailMessage(base, alertKeywords),
    };
}
export function buildGmailSendOrDraftRequest({ mode = 'draft', to = '', subject = '', body = '', } = {}) {
    const cleanTo = String(to || '').trim().replace(/[\r\n]/g, '');
    const cleanSubject = String(subject || 'Study Follow-Up').trim().replace(/[\r\n]/g, '').slice(0, 220);
    const cleanBody = String(body || '').trim().slice(0, 12000);
    if (!cleanTo ||
        cleanTo.length > 254 ||
        !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(cleanTo)) {
        throw new Error('Valid recipient email address ("to") is required.');
    }
    const mime = [
        `To: ${cleanTo}`,
        `Subject: ${cleanSubject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        '',
        cleanBody,
    ].join('\r\n');
    const raw = bytesToBase64Url(utf8ToBytes(mime));
    if (mode === 'send') {
        return {
            method: 'POST',
            url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
            body: { raw },
        };
    }
    return {
        method: 'POST',
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
        body: { message: { raw } },
    };
}
function escapeDriveQueryLiteral(raw = '') {
    return String(raw || '').trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
export function buildDriveListRequest({ q = '', pageSize = 12, folderId = '', markdownOnly = false, } = {}) {
    const term = escapeDriveQueryLiteral(q);
    const cleanFolderId = escapeDriveQueryLiteral(folderId);
    const clauses = ['trashed = false', "mimeType != 'application/vnd.google-apps.folder'"];
    if (cleanFolderId) {
        clauses.push(`'${cleanFolderId}' in parents`);
    }
    if (markdownOnly) {
        clauses.push("(mimeType = 'text/markdown' or mimeType = 'text/plain' or mimeType = 'application/vnd.google-apps.document' or name contains '.md')");
    }
    if (term) {
        clauses.push(`(name contains '${term}' or fullText contains '${term}')`);
    }
    const params = new URLSearchParams({
        q: clauses.join(' and '),
        pageSize: String(Math.max(1, Math.min(40, Math.trunc(Number.isFinite(Number(pageSize)) && Number(pageSize) > 0 ? Number(pageSize) : 12)))),
        orderBy: 'modifiedTime desc',
        fields: 'files(id,name,mimeType,modifiedTime,headRevisionId,size,webViewLink,parents,appProperties,capabilities(canEdit))',
    });
    return {
        method: 'GET',
        url: `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    };
}
export function buildDriveGetMetaRequest(fileId = '') {
    const id = encodeURIComponent(String(fileId || '').trim());
    if (!id)
        throw new Error('Google Drive fileId is required.');
    const fields = 'id,name,mimeType,modifiedTime,headRevisionId,size,webViewLink,parents,appProperties,capabilities(canEdit)';
    return {
        method: 'GET',
        url: `https://www.googleapis.com/drive/v3/files/${id}?fields=${encodeURIComponent(fields)}`,
    };
}
export function buildDriveListFoldersRequest({ q = '', pageSize = 20 } = {}) {
    const term = escapeDriveQueryLiteral(q);
    const clauses = ['trashed = false', "mimeType = 'application/vnd.google-apps.folder'"];
    if (term) {
        clauses.push(`name contains '${term}'`);
    }
    const params = new URLSearchParams({
        q: clauses.join(' and '),
        pageSize: String(Math.max(1, Math.min(40, Math.trunc(Number.isFinite(Number(pageSize)) && Number(pageSize) > 0 ? Number(pageSize) : 20)))),
        orderBy: 'modifiedTime desc',
        fields: 'files(id,name,mimeType,modifiedTime,webViewLink,parents)',
    });
    return {
        method: 'GET',
        url: `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    };
}
export function buildDriveReadRequest(fileId = '', mimeType = '') {
    const id = encodeURIComponent(String(fileId || '').trim());
    if (!id)
        throw new Error('Google Drive fileId is required.');
    const mime = String(mimeType || '').toLowerCase();
    if (mime.startsWith('application/vnd.google-apps.document') || mime === 'application/vnd.google-apps.spreadsheet') {
        const exportMime = mime.endsWith('.spreadsheet') ? 'text/csv' : 'text/plain';
        return {
            method: 'GET',
            url: `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(exportMime)}`,
        };
    }
    return {
        method: 'GET',
        url: `https://www.googleapis.com/drive/v3/files/${id}?alt=media`,
    };
}
function sanitizeDriveAppProperties(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        const key = String(k || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
        if (!key)
            continue;
        out[key] = String(v ?? '').slice(0, 120);
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
function randomBoundaryToken() {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        const bytes = new Uint8Array(12);
        globalThis.crypto.getRandomValues(bytes);
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    return `${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
}
function createMultipartBoundary(prefix, parts) {
    let boundary = `${prefix}_${Date.now().toString(36)}_${randomBoundaryToken()}`;
    while (parts.some(p => p.includes(boundary))) {
        boundary = `${prefix}_${Date.now().toString(36)}_${randomBoundaryToken()}`;
    }
    return boundary;
}
const DRIVE_MIME_TYPE_RE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
function sanitizeDriveMimeType(raw = 'text/markdown') {
    const candidate = String(raw || '').replace(/[\r\n]/g, '').trim();
    if (!candidate || !DRIVE_MIME_TYPE_RE.test(candidate)) {
        return 'text/markdown';
    }
    return candidate.toLowerCase();
}
export function buildDriveCreateNoteRequest({ name = '', content = '', mimeType = 'text/markdown', folderId = '', appProperties, } = {}) {
    const cleanName = String(name || `Study-Note-${Date.now()}.md`).trim().slice(0, 140);
    const cleanContent = String(content || '').slice(0, 60000);
    if (!cleanContent.trim()) {
        throw new Error('Note content cannot be empty.');
    }
    const safeMimeType = sanitizeDriveMimeType(mimeType);
    const meta = { name: cleanName, mimeType: safeMimeType };
    const cleanFolder = String(folderId || '').trim();
    if (cleanFolder)
        meta.parents = [cleanFolder];
    const safeProps = sanitizeDriveAppProperties(appProperties);
    if (safeProps)
        meta.appProperties = safeProps;
    const metaJson = JSON.stringify(meta);
    const boundary = createMultipartBoundary('aikb_drive', [metaJson, cleanContent]);
    const multipartBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        metaJson,
        `--${boundary}`,
        `Content-Type: ${safeMimeType}; charset=UTF-8`,
        '',
        cleanContent,
        `--${boundary}--`,
    ].join('\r\n');
    return {
        method: 'POST',
        url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,modifiedTime,headRevisionId,parents,appProperties,capabilities(canEdit)',
        contentType: `multipart/related; boundary=${boundary}`,
        body: multipartBody,
    };
}
export function buildDriveUpdateNoteRequest({ fileId = '', name = '', content = '', mimeType = 'text/markdown', appProperties, } = {}) {
    const id = encodeURIComponent(String(fileId || '').trim());
    if (!id)
        throw new Error('Google Drive fileId is required to update a draft.');
    const cleanContent = String(content || '').slice(0, 60000);
    if (!cleanContent.trim()) {
        throw new Error('Note content cannot be empty.');
    }
    const safeMimeType = sanitizeDriveMimeType(mimeType);
    const meta = { mimeType: safeMimeType };
    const cleanName = String(name || '').trim().slice(0, 140);
    if (cleanName)
        meta.name = cleanName;
    const safeProps = sanitizeDriveAppProperties(appProperties);
    if (safeProps)
        meta.appProperties = safeProps;
    const metaJson = JSON.stringify(meta);
    const boundary = createMultipartBoundary('aikb_drive_upd', [metaJson, cleanContent]);
    const multipartBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        metaJson,
        `--${boundary}`,
        `Content-Type: ${safeMimeType}; charset=UTF-8`,
        '',
        cleanContent,
        `--${boundary}--`,
    ].join('\r\n');
    return {
        method: 'PATCH',
        url: `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart&fields=id,name,mimeType,webViewLink,modifiedTime,headRevisionId,parents,appProperties,capabilities(canEdit)`,
        contentType: `multipart/related; boundary=${boundary}`,
        body: multipartBody,
    };
}
export function normalizeDriveFileItem(file = {}, slot = 'misc', slotDefs = null) {
    const rawProps = file?.appProperties && typeof file.appProperties === 'object' ? file.appProperties : undefined;
    const appProperties = sanitizeDriveAppProperties(rawProps);
    const canEdit = typeof file?.capabilities?.canEdit === 'boolean' ? file.capabilities.canEdit : undefined;
    return {
        id: String(file?.id || ''),
        slot: getSlotConfig(slot, slotDefs).id,
        name: String(file?.name || 'Untitled File').slice(0, 200),
        mimeType: String(file?.mimeType || ''),
        modifiedTime: String(file?.modifiedTime || ''),
        headRevisionId: file?.headRevisionId ? String(file.headRevisionId) : undefined,
        size: file?.size ? Number(file.size) : 0,
        webViewLink: String(file?.webViewLink || ''),
        parents: Array.isArray(file?.parents) ? file.parents.map((p) => String(p)) : undefined,
        appProperties,
        canEdit,
        isAppCreated: appProperties?.aikbSource === 'playground',
    };
}
export function buildTasksListRequest({ tasklistId = '@default', showCompleted = false, maxResults = 20, } = {}) {
    const listId = encodeURIComponent(String(tasklistId || '@default'));
    const params = new URLSearchParams({
        showCompleted: showCompleted ? 'true' : 'false',
        showHidden: 'false',
        maxResults: String(Math.max(1, Math.min(50, Math.trunc(Number.isFinite(Number(maxResults)) && Number(maxResults) > 0 ? Number(maxResults) : 20)))),
    });
    return {
        method: 'GET',
        url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks?${params.toString()}`,
    };
}
export function buildTasksUpsertRequest({ tasklistId = '@default', taskId = '', title = '', notes = '', dueIso = '', status = 'needsAction', } = {}) {
    const listId = encodeURIComponent(String(tasklistId || '@default'));
    const cleanTitle = String(title || '').trim().slice(0, 240);
    if (!taskId && !cleanTitle) {
        throw new Error('Task title is required when creating a Google Task.');
    }
    let normalizedDueIso = '';
    if (dueIso) {
        const dueMs = Date.parse(String(dueIso));
        if (!Number.isFinite(dueMs)) {
            throw new Error('Valid ISO dueIso timestamp is required when setting a Google Task due date.');
        }
        normalizedDueIso = new Date(dueMs).toISOString();
    }
    const payload = {
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(notes ? { notes: String(notes).slice(0, 4000) } : {}),
        ...(normalizedDueIso ? { due: normalizedDueIso } : {}),
        status: status === 'completed' ? 'completed' : 'needsAction',
    };
    if (taskId) {
        return {
            method: 'PATCH',
            url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${encodeURIComponent(String(taskId).trim())}`,
            body: payload,
        };
    }
    return {
        method: 'POST',
        url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks`,
        body: payload,
    };
}
export function normalizeTaskItem(item = {}, slot = 'misc', slotDefs = null) {
    return {
        id: String(item?.id || ''),
        slot: getSlotConfig(slot, slotDefs).id,
        title: String(item?.title || '(Untitled Task)').slice(0, 220),
        notes: String(item?.notes || '').slice(0, 500),
        due: String(item?.due || ''),
        status: String(item?.status || 'needsAction'),
        updated: String(item?.updated || ''),
    };
}
export function buildMorningBriefPayload({ slotResults = {}, weakTopics = [], recentMistakes = [], connectedSlotProfiles = {}, slotDefs = null, pack = null, nowIso = new Date().toISOString(), } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs || pack);
    const packShort = String(pack?.shortLabel || pack?.name || 'SBI PO').trim() || 'SBI PO';
    const defaultAlertSlot = slots.find(s => s.id === 'ga')?.id || slots[0]?.id || 'misc';
    const calendarEvents = [];
    const gmailMessages = [];
    const alerts = [];
    const tasksDue = [];
    const slotSummaries = {};
    for (const def of slots) {
        const res = slotResults?.[def.id] || {};
        const profile = connectedSlotProfiles?.[def.id] || {};
        const evs = Array.isArray(res.events) ? res.events : [];
        const msgs = Array.isArray(res.messages) ? res.messages : [];
        const tks = Array.isArray(res.tasks) ? res.tasks : [];
        for (const ev of evs)
            calendarEvents.push({ ...ev, slot: def.id, slotLabel: def.shortLabel });
        for (const m of msgs) {
            const enriched = { ...m, slot: def.id, slotLabel: def.shortLabel };
            gmailMessages.push(enriched);
            if (enriched.isExamAlert || enriched.unread)
                alerts.push(enriched);
        }
        for (const tk of tks) {
            if (tk.status !== 'completed') {
                tasksDue.push({ ...tk, slot: def.id, slotLabel: def.shortLabel });
            }
        }
        slotSummaries[def.id] = {
            slot: def.id,
            label: def.label,
            shortLabel: def.shortLabel,
            email: String(profile.email || ''),
            connected: Boolean(res.connected || profile.connected),
            eventCount: evs.length,
            unreadAlertCount: msgs.filter((m) => m.isExamAlert || m.unread).length,
            openTaskCount: tks.filter((t) => t.status !== 'completed').length,
            error: String(res.error || ''),
        };
    }
    calendarEvents.sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
    tasksDue.sort((a, b) => {
        const da = a.due || '9999';
        const db = b.due || '9999';
        return da.localeCompare(db);
    });
    const normalizedWeak = (Array.isArray(weakTopics) ? weakTopics : [])
        .slice(0, 6)
        .map(w => (Array.isArray(w) ? { topic: String(w[0] || ''), count: Number(w[1] || 1) } : w));
    const normalizedMistakes = (Array.isArray(recentMistakes) ? recentMistakes : []).slice(0, 6);
    const recommendedActions = [];
    if (normalizedWeak.length > 0) {
        const topWeak = normalizedWeak[0];
        const routed = routeWorkspaceSlot({ query: topWeak.topic || '', slotDefs: slots });
        recommendedActions.push({
            id: 'act-weak-drill',
            kind: 'start_worker',
            label: `Drill: ${String(topWeak.topic || 'Weak Topic').slice(0, 42)}`,
            slot: routed.slot,
            topic: String(topWeak.topic || ''),
        });
    }
    if (alerts.length > 0) {
        recommendedActions.push({
            id: 'act-alert-task',
            kind: 'add_task',
            label: `Task from Alert: ${String(alerts[0].subject || 'Alert Update').slice(0, 36)}`,
            slot: alerts[0].slot || defaultAlertSlot,
            title: `Review: ${String(alerts[0].subject || '').slice(0, 100)}`,
        });
    }
    if (calendarEvents.length === 0 && normalizedWeak.length > 0) {
        recommendedActions.push({
            id: 'act-schedule-block',
            kind: 'schedule_block',
            label: `Schedule 45m ${normalizedWeak[0].topic || packShort} Block`,
            slot: routeWorkspaceSlot({ query: normalizedWeak[0].topic || '', slotDefs: slots }).slot,
            summary: `${packShort} Focus: ${String(normalizedWeak[0].topic || 'Review').slice(0, 60)}`,
        });
    }
    return {
        generatedAt: nowIso,
        packId: pack?.id || '',
        slotSummaries,
        calendarEvents: calendarEvents.slice(0, 12),
        alerts: alerts.slice(0, 10),
        gmailMessages: gmailMessages.slice(0, 12),
        tasksDue: tasksDue.slice(0, 14),
        weakTopics: normalizedWeak,
        recentMistakes: normalizedMistakes,
        recommendedActions,
    };
}
export function buildScheduleDigest({ slotStates = {}, morningBrief = null, slotDefs = null, pack = null, nowIso = new Date().toISOString(), } = {}) {
    const slotsDef = resolveWorkspaceSlots(slotDefs || pack);
    const slots = {};
    for (const def of slotsDef) {
        const st = slotStates?.[def.id] || {};
        slots[def.id] = {
            label: def.label,
            email: String(st.email || '').slice(0, 120),
            connected: Boolean(st.connected || st.email),
        };
    }
    return {
        version: 1,
        packId: pack?.id || morningBrief?.packId || '',
        updatedAt: nowIso,
        slots,
        upcomingEvents: (morningBrief?.calendarEvents || []).slice(0, 8).map((ev) => ({
            slot: ev.slot,
            summary: String(ev.summary || '').slice(0, 140),
            start: ev.start,
            end: ev.end,
        })),
        dueTasks: (morningBrief?.tasksDue || []).slice(0, 10).map((tk) => ({
            slot: tk.slot,
            title: String(tk.title || '').slice(0, 140),
            due: tk.due || '',
        })),
        examAlerts: (morningBrief?.alerts || []).slice(0, 8).map((al) => ({
            slot: al.slot,
            subject: String(al.subject || '').slice(0, 140),
            from: String(al.from || '').slice(0, 80),
            isExamAlert: Boolean(al.isExamAlert),
        })),
        weakTopics: (morningBrief?.weakTopics || []).slice(0, 6),
    };
}
function buildWorkspaceToolDefs(slotDefsOrPack = null) {
    const slots = resolveWorkspaceSlots(slotDefsOrPack);
    const slotIds = slots.map(s => s.id);
    const slotListTxt = slotIds.join(', ');
    const slotEnum = ['auto', ...slotIds];
    const focusEnum = ['all', ...slotIds];
    return [
        {
            name: 'ws_calendar_list_events',
            accessLevel: 'read',
            description: `Read upcoming Google Calendar events for a Workspace slot (${slotListTxt}). Auto-routes by topic/query when slot is omitted.`,
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot or "auto".' },
                    subject: { type: 'STRING', description: 'Optional domain topic hint for slot routing.' },
                    timeMin: { type: 'STRING', description: 'Optional ISO-8601 start bound.' },
                    timeMax: { type: 'STRING', description: 'Optional ISO-8601 end bound.' },
                    q: { type: 'STRING', description: 'Optional search filter.' },
                    maxResults: { type: 'INTEGER', description: 'Max events (1-50).' },
                },
            },
        },
        {
            name: 'ws_calendar_create_event',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Schedule a focus block on Google Calendar for the routed Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    summary: { type: 'STRING', description: 'Calendar event title.' },
                    startIso: { type: 'STRING', description: 'Start time in ISO-8601 format.' },
                    endIso: { type: 'STRING', description: 'End time in ISO-8601 format (defaults to +45m).' },
                    description: { type: 'STRING', description: 'Session notes or topic focus.' },
                    location: { type: 'STRING', description: 'Optional location or platform.' },
                },
                required: ['summary', 'startIso'],
            },
        },
        {
            name: 'ws_gmail_search_messages',
            accessLevel: 'read',
            description: `Search Gmail messages across a Workspace slot (${slotListTxt}).`,
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    q: { type: 'STRING', description: 'Gmail search query.' },
                    unreadOnly: { type: 'BOOLEAN', description: 'Filter unread emails only.' },
                    maxResults: { type: 'INTEGER', description: 'Max messages to return (1-25).' },
                },
            },
        },
        {
            name: 'ws_gmail_create_draft',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Create a Gmail draft in the routed Google Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    to: { type: 'STRING', description: 'Recipient email address.' },
                    subject: { type: 'STRING', description: 'Email subject line.' },
                    body: { type: 'STRING', description: 'Plain-text email body.' },
                },
                required: ['to', 'subject', 'body'],
            },
        },
        {
            name: 'ws_gmail_send_draft',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Send an email via Gmail from the routed Google Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    to: { type: 'STRING', description: 'Recipient email address.' },
                    subject: { type: 'STRING', description: 'Email subject line.' },
                    body: { type: 'STRING', description: 'Plain-text email body.' },
                },
                required: ['to', 'subject', 'body'],
            },
        },
        {
            name: 'ws_drive_search_files',
            accessLevel: 'read',
            description: 'Search files/notes in Google Drive for the routed Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    q: { type: 'STRING', description: 'Filename or keyword query.' },
                    pageSize: { type: 'INTEGER', description: 'Max files (1-40).' },
                },
            },
        },
        {
            name: 'ws_drive_list_folders',
            accessLevel: 'read',
            description: 'List folders in Google Drive for the routed Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    q: { type: 'STRING', description: 'Optional folder name query.' },
                    pageSize: { type: 'INTEGER', description: 'Max folders (1-40).' },
                },
            },
        },
        {
            name: 'ws_drive_read_file',
            accessLevel: 'read',
            description: 'Read text/markdown/CSV contents from a Google Drive file ID in the routed Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    fileId: { type: 'STRING', description: 'Google Drive file ID.' },
                    mimeType: { type: 'STRING', description: 'Optional MIME type hint.' },
                },
                required: ['fileId'],
            },
        },
        {
            name: 'ws_drive_save_note',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Save a note, brief, or document to Google Drive in the routed slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    name: { type: 'STRING', description: 'Filename (e.g., Architecture-ADR-01.md).' },
                    content: { type: 'STRING', description: 'Markdown or text note content.' },
                },
                required: ['name', 'content'],
            },
        },
        {
            name: 'ws_drive_update_note',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Update an existing note or document in Google Drive for the routed slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    fileId: { type: 'STRING', description: 'Existing Google Drive file ID to update.' },
                    name: { type: 'STRING', description: 'Optional updated filename.' },
                    content: { type: 'STRING', description: 'Updated markdown or text note content.' },
                },
                required: ['fileId', 'content'],
            },
        },
        {
            name: 'ws_tasks_list',
            accessLevel: 'read',
            description: 'List pending Google Tasks in the routed Workspace slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    showCompleted: { type: 'BOOLEAN', description: 'Include completed tasks.' },
                    maxResults: { type: 'INTEGER', description: 'Max tasks (1-50).' },
                },
            },
        },
        {
            name: 'ws_tasks_upsert',
            accessLevel: 'write',
            description: '[WRITE — requires user approval] Create or update a task in Google Tasks for the routed slot.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    slot: { type: 'STRING', enum: slotEnum, description: 'Target Google account slot.' },
                    taskId: { type: 'STRING', description: 'Optional existing task ID to update.' },
                    title: { type: 'STRING', description: 'Task title.' },
                    notes: { type: 'STRING', description: 'Optional task details.' },
                    dueIso: { type: 'STRING', description: 'Optional due date ISO-8601.' },
                    status: { type: 'STRING', enum: ['needsAction', 'completed'], description: 'Task status.' },
                },
                required: ['title'],
            },
        },
        {
            name: 'ws_morning_brief_sync',
            accessLevel: 'read',
            description: 'Aggregate today’s Calendar events, Gmail alerts, and due Google Tasks across all connected Workspace slots alongside tracked Weak Radar.',
            parameters: {
                type: 'OBJECT',
                properties: {
                    focusSlot: { type: 'STRING', enum: focusEnum, description: 'Optional slot filter or "all".' },
                },
            },
        },
    ];
}
export function getWorkspaceToolDeclarations({ includeWrites = true, slotDefs = null } = {}) {
    return buildWorkspaceToolDefs(slotDefs)
        .filter(d => includeWrites || d.accessLevel !== 'write')
        .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
export function getWorkspaceToolSchema(toolName = '', { slotDefs = null } = {}) {
    const defs = buildWorkspaceToolDefs(slotDefs);
    const def = defs.find(d => d.name === String(toolName || '').trim());
    if (!def)
        return { type: 'object', properties: {} };
    const props = {};
    for (const [k, v] of Object.entries(def.parameters?.properties || {})) {
        props[k] = {
            type: String(v.type || 'STRING').toLowerCase(),
            ...(v.description ? { description: v.description } : {}),
            ...(Array.isArray(v.enum) ? { enum: v.enum } : {}),
        };
    }
    return {
        type: 'object',
        properties: props,
        required: Array.isArray(def.parameters?.required) ? [...def.parameters.required] : [],
    };
}
export function buildWorkspaceWriteApprovalRequest({ approvalId = '', callId = '', toolName = '', args = {}, slot = '', subject = '', topicScope = '', modelNodeId = '', jobId = '', runtime = 'express', slotDefs = null, } = {}) {
    const routed = routeWorkspaceSlot({
        slot: args?.slot || slot,
        subject,
        topicScope,
        query: JSON.stringify(args || {}),
        slotDefs,
    });
    const schema = getWorkspaceToolSchema(toolName, { slotDefs });
    const cleanArgs = {
        ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}),
        slot: routed.slot,
    };
    const summaryParts = [];
    for (const [k, v] of Object.entries(cleanArgs).slice(0, 5)) {
        if (v === undefined || v === '')
            continue;
        summaryParts.push(`${k}: ${String(v).slice(0, 64)}`);
    }
    const detail = summaryParts.join(' · ') || 'Review editable Google Workspace parameters below before executing.';
    return {
        kind: 'mcp_write_approval',
        approvalCategory: 'workspace',
        question: `Approve Google Workspace action "${toolName}" on ${routed.label} account?`,
        detail,
        options: ['Approve & Run', 'Deny'],
        modelNodeId: String(modelNodeId || ''),
        resolvedAnswer: '',
        pendingToolAction: {
            approvalId: String(approvalId || `appr-ws-${Date.now().toString(36)}`).slice(0, 80),
            callId: String(callId || `tc-ws-${Date.now().toString(36)}`).slice(0, 80),
            category: 'workspace',
            slot: routed.slot,
            slotLabel: routed.label,
            serverId: `google-workspace:${routed.slot}`,
            serverName: `Google Workspace (${routed.label})`,
            toolName: String(toolName || '').slice(0, 64),
            rawToolName: String(toolName || '').slice(0, 64),
            args: cleanArgs,
            inputSchema: schema,
            summary: `Workspace (${routed.label}) → ${toolName}(${detail})`.slice(0, 320),
            jobId: String(jobId || '').slice(0, 64),
            runtime: String(runtime || 'express').slice(0, 24),
        },
    };
}
export function formatWorkspaceToolResultAsCitation({ slot = 'misc', toolName = '', title = '', textSummary = '', url = '', existingSources = [], slotDefs = null, } = {}) {
    const cfg = getSlotConfig(slot, slotDefs);
    const cleanText = String(textSummary || '').trim().slice(0, 12000);
    if (!cleanText) {
        return {
            citeKey: '',
            addedSources: [],
            allSources: Array.isArray(existingSources) ? existingSources : [],
        };
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    for (let i = 0; i < cleanText.length; i += 1) {
        const ch = cleanText.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    const sourceId = `ws-${cfg.id}-${toolName}-${cleanText.length}-${h1.toString(36)}${h2.toString(36)}`;
    const merged = mergeToolSources(existingSources, [
        {
            id: sourceId,
            title: title || `${cfg.label} Workspace · ${toolName}`,
            category: `Workspace · ${cfg.shortLabel}`,
            url: String(url || ''),
            relPath: '',
            subject: cfg.label,
            text: cleanText,
        },
    ]);
    const assigned = merged.addedSources[0] || merged.allSources.find(s => s.id === sourceId) || null;
    return {
        citeKey: assigned?.citeKey || '',
        addedSources: merged.addedSources,
        allSources: merged.allSources,
    };
}
export async function googleFetchJsonOrText({ url, method = 'GET', token = '', body = null, contentType = 'application/json', fetchFn = globalThis.fetch, signal = null, }) {
    const headers = {
        Authorization: `Bearer ${token}`,
    };
    let payload = undefined;
    if (method !== 'GET' && body !== null && body !== undefined) {
        headers['Content-Type'] = contentType;
        payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const resp = await fetchFn(url, {
        method,
        headers,
        ...(payload !== undefined ? { body: payload } : {}),
        ...(signal ? { signal } : {}),
    });
    const text = await resp.text();
    if (!resp.ok) {
        let errMsg = `Google Workspace API returned HTTP ${resp.status}`;
        try {
            const parsed = JSON.parse(text);
            if (parsed?.error?.message)
                errMsg = `${parsed.error.message} (HTTP ${resp.status})`;
        }
        catch {
            errMsg = text ? `${text.slice(0, 180)} (HTTP ${resp.status})` : errMsg;
        }
        const err = new Error(errMsg);
        err.httpStatus = resp.status;
        err.status = resp.status === 401 || resp.status === 403 ? resp.status : 502;
        throw err;
    }
    const respCt = String(resp.headers?.get?.('content-type') || '').toLowerCase();
    if (respCt.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
        try {
            return JSON.parse(text);
        }
        catch {
            return text;
        }
    }
    return text;
}
export async function executeWorkspaceProxyAction({ action = '', slot = '', subject = '', topicScope = '', args = {}, tokensMap = {}, confirmed = false, slotDefs = null, alertKeywords = null, fetchFn = globalThis.fetch, signal = null, } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs);
    const normalizedAction = String(action || '').trim();
    const writeMap = {
        calendar_create_event: 'ws_calendar_create_event',
        ws_calendar_create_event: 'ws_calendar_create_event',
        gmail_create_draft: 'ws_gmail_create_draft',
        ws_gmail_create_draft: 'ws_gmail_create_draft',
        gmail_send_draft: 'ws_gmail_send_draft',
        ws_gmail_send_draft: 'ws_gmail_send_draft',
        drive_save_note: 'ws_drive_save_note',
        ws_drive_save_note: 'ws_drive_save_note',
        drive_update_note: 'ws_drive_update_note',
        ws_drive_update_note: 'ws_drive_update_note',
        tasks_upsert: 'ws_tasks_upsert',
        ws_tasks_upsert: 'ws_tasks_upsert',
    };
    const isMutation = Boolean(writeMap[normalizedAction]);
    if (isMutation && confirmed !== true) {
        const err = new Error('Explicit user confirmation (confirmed: true) is required before mutating Google Workspace.');
        err.status = 403;
        throw err;
    }
    const routed = routeWorkspaceSlot({
        slot: args?.slot || slot,
        subject,
        topicScope,
        query: args?.q || args?.summary || args?.title || args?.subject || args?.name || '',
        connectedSlots: Object.keys(tokensMap || {}),
        slotDefs: slots,
    });
    const token = tokensMap?.[routed.slot] || '';
    if (!token) {
        const err = new Error(`Google account slot "${routed.label}" (${routed.slot}) is not signed in. Click Sign In and connect your ${routed.label} Google account first.`);
        err.status = 401;
        err.slot = routed.slot;
        throw err;
    }
    const runSlotCall = async (fn) => {
        try {
            return await fn();
        }
        catch (err) {
            if (err && typeof err === 'object' && !err.slot) {
                err.slot = routed.slot;
            }
            throw err;
        }
    };
    if (normalizedAction === 'calendar_list_events' || normalizedAction === 'ws_calendar_list_events') {
        const reqDef = buildCalendarListRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        const events = normalizeCalendarListResponse(json, routed.slot, slots);
        return { ok: true, slot: routed.slot, slotLabel: routed.label, events };
    }
    if (normalizedAction === 'calendar_create_event' || normalizedAction === 'ws_calendar_create_event') {
        const reqDef = buildCalendarCreateRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return {
            ok: true,
            slot: routed.slot,
            slotLabel: routed.label,
            event: normalizeCalendarEventItem(json, routed.slot, slots),
        };
    }
    if (normalizedAction === 'gmail_search_messages' || normalizedAction === 'ws_gmail_search_messages') {
        const listReq = buildGmailSearchRequest(args);
        const listJson = await runSlotCall(() => googleFetchJsonOrText({ ...listReq, token, fetchFn, signal }));
        const rawMax = Number(args?.maxResults);
        const clampedMax = Math.max(1, Math.min(25, Math.trunc(Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 8)));
        const refs = Array.isArray(listJson?.messages) ? listJson.messages.slice(0, clampedMax) : [];
        const slotDef = getSlotConfig(routed.slot, slots);
        const mergedAlertKws = [
            ...(Array.isArray(alertKeywords) ? alertKeywords : []),
            ...(Array.isArray(slotDef?.gmailAlertKeywords) ? slotDef.gmailAlertKeywords : []),
        ];
        let skippedCount = 0;
        const details = [];
        const GMAIL_FETCH_CONCURRENCY = 5;
        for (let i = 0; i < refs.length; i += GMAIL_FETCH_CONCURRENCY) {
            const batch = refs.slice(i, i + GMAIL_FETCH_CONCURRENCY);
            const batchResults = await Promise.all(batch.map(async (m) => {
                try {
                    const msgReq = buildGmailMessageRequest(m.id);
                    const rawMsg = await runSlotCall(() => googleFetchJsonOrText({ ...msgReq, token, fetchFn, signal }));
                    return normalizeGmailMessageSummary(rawMsg, routed.slot, {
                        slotDefs: slots,
                        alertKeywords: mergedAlertKws.length ? mergedAlertKws : null,
                    });
                }
                catch (err) {
                    const e = err;
                    if (e?.name === 'AbortError' || signal?.aborted)
                        throw err;
                    const httpStatus = Number(e?.httpStatus || e?.status || 0);
                    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
                        throw err;
                    }
                    skippedCount += 1;
                    return null;
                }
            }));
            details.push(...batchResults);
        }
        return {
            ok: true,
            slot: routed.slot,
            slotLabel: routed.label,
            messages: details.filter(Boolean),
            skippedCount,
        };
    }
    if (normalizedAction === 'gmail_create_draft' || normalizedAction === 'ws_gmail_create_draft') {
        const rawBody = String(args?.body ?? args?.bodyText ?? '');
        const bodyText = args?.appendActionFooter
            ? `${rawBody.trim()}\n\n---\nNext steps:\n- [ ] Review & follow up`
            : rawBody;
        const reqDef = buildGmailSendOrDraftRequest({ mode: 'draft', ...args, body: bodyText });
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, draftId: json?.id || '', messageId: json?.message?.id || '' };
    }
    if (normalizedAction === 'gmail_send_draft' || normalizedAction === 'ws_gmail_send_draft') {
        const sendMode = args?.draftOnly ? 'draft' : 'send';
        const reqDef = buildGmailSendOrDraftRequest({ mode: sendMode, ...args });
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return sendMode === 'draft'
            ? { ok: true, slot: routed.slot, slotLabel: routed.label, draftOnly: true, draftId: json?.id || '', messageId: json?.message?.id || '' }
            : { ok: true, slot: routed.slot, slotLabel: routed.label, messageId: json?.id || '', threadId: json?.threadId || '' };
    }
    if (normalizedAction === 'drive_search_files' || normalizedAction === 'ws_drive_search_files') {
        const reqDef = buildDriveListRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        const files = (Array.isArray(json?.files) ? json.files : []).map((f) => normalizeDriveFileItem(f, routed.slot, slots));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, files };
    }
    if (normalizedAction === 'drive_list_folders' || normalizedAction === 'ws_drive_list_folders') {
        const reqDef = buildDriveListFoldersRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        const folders = (Array.isArray(json?.files) ? json.files : []).map((f) => normalizeDriveFileItem(f, routed.slot, slots));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, folders };
    }
    if (normalizedAction === 'drive_get_file_meta' || normalizedAction === 'ws_drive_get_file_meta') {
        const reqDef = buildDriveGetMetaRequest(args?.fileId);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, file: normalizeDriveFileItem(json, routed.slot, slots) };
    }
    if (normalizedAction === 'drive_read_file' || normalizedAction === 'ws_drive_read_file') {
        const reqDef = buildDriveReadRequest(args?.fileId, args?.mimeType);
        const content = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        const textContent = typeof content === 'string' ? content.slice(0, 60000) : JSON.stringify(content, null, 2).slice(0, 60000);
        return { ok: true, slot: routed.slot, slotLabel: routed.label, fileId: args?.fileId || '', content: textContent };
    }
    if (normalizedAction === 'drive_save_note' || normalizedAction === 'ws_drive_save_note') {
        const reqDef = buildDriveCreateNoteRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, file: normalizeDriveFileItem(json, routed.slot, slots) };
    }
    if (normalizedAction === 'drive_update_note' || normalizedAction === 'ws_drive_update_note') {
        const reqDef = buildDriveUpdateNoteRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, file: normalizeDriveFileItem(json, routed.slot, slots) };
    }
    if (normalizedAction === 'tasks_list' || normalizedAction === 'ws_tasks_list') {
        const reqDef = buildTasksListRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        const tasks = (Array.isArray(json?.items) ? json.items : []).map((t) => normalizeTaskItem(t, routed.slot, slots));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, tasks };
    }
    if (normalizedAction === 'tasks_upsert' || normalizedAction === 'ws_tasks_upsert') {
        const reqDef = buildTasksUpsertRequest(args);
        const json = await runSlotCall(() => googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal }));
        return { ok: true, slot: routed.slot, slotLabel: routed.label, task: normalizeTaskItem(json, routed.slot, slots) };
    }
    const err = new Error(`Unsupported Workspace action: ${normalizedAction}`);
    err.status = 400;
    throw err;
}
export async function executeMorningBriefSync({ tokensMap = {}, focusSlot = 'all', weakTopics = [], recentMistakes = [], connectedSlotProfiles = {}, slotDefs = null, pack = null, fetchFn = globalThis.fetch, signal = null, } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs || pack);
    const slotResults = {};
    const normFocus = focusSlot && focusSlot !== 'all' ? normalizeWorkspaceSlotId(focusSlot, slots) : '';
    const targetSlots = normFocus
        ? slots.filter(s => s.id === normFocus)
        : slots;
    const now = new Date();
    const timeMin = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
    const timeMax = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const defaultGmailQuery = String(pack?.defaultGmailQuery ||
        'SBI OR IBPS OR RBI OR Mock OR Oliveboard OR PracticeMock OR newer_than:7d');
    const packAlertKeywords = Array.isArray(pack?.gmailAlertKeywords) && pack.gmailAlertKeywords.length
        ? pack.gmailAlertKeywords
        : null;
    const isAuthErr = (e) => e?.status === 401 ||
        /\b(?:invalid authentication credentials|invalid credentials|token has been expired or revoked|oauth token expired|invalid_token)\b/i.test(String(e?.message || ''));
    await Promise.all(targetSlots.map(async (def) => {
        const token = tokensMap?.[def.id] || '';
        if (!token) {
            slotResults[def.id] = { connected: false, events: [], messages: [], tasks: [] };
            return;
        }
        const res = { connected: true, events: [], messages: [], tasks: [], error: '', authExpired: false };
        await Promise.all([
            executeWorkspaceProxyAction({
                action: 'calendar_list_events',
                slot: def.id,
                args: { timeMin, timeMax, maxResults: 8 },
                tokensMap,
                slotDefs: slots,
                fetchFn,
                signal,
            })
                .then(out => { res.events = out.events || []; })
                .catch(e => {
                res.error = res.error || e.message;
                if (isAuthErr(e))
                    res.authExpired = true;
            }),
            executeWorkspaceProxyAction({
                action: 'gmail_search_messages',
                slot: def.id,
                args: { q: defaultGmailQuery, maxResults: 6 },
                tokensMap,
                slotDefs: slots,
                alertKeywords: packAlertKeywords,
                fetchFn,
                signal,
            })
                .then(out => { res.messages = out.messages || []; })
                .catch(e => {
                res.error = res.error || e.message;
                if (isAuthErr(e))
                    res.authExpired = true;
            }),
            executeWorkspaceProxyAction({
                action: 'tasks_list',
                slot: def.id,
                args: { showCompleted: false, maxResults: 10 },
                tokensMap,
                slotDefs: slots,
                fetchFn,
                signal,
            })
                .then(out => { res.tasks = out.tasks || []; })
                .catch(e => {
                res.error = res.error || e.message;
                if (isAuthErr(e))
                    res.authExpired = true;
            }),
        ]);
        slotResults[def.id] = res;
    }));
    const authExpiredSlots = Object.entries(slotResults)
        .filter(([, r]) => r?.authExpired)
        .map(([slotId]) => slotId);
    const payload = buildMorningBriefPayload({
        slotResults,
        weakTopics,
        recentMistakes,
        connectedSlotProfiles,
        slotDefs: slots,
        pack,
    });
    return authExpiredSlots.length > 0 ? { ...payload, authExpiredSlots } : payload;
}
export async function executeWorkspaceTool({ toolName = '', args = {}, tokensMap = {}, topicScope = '', citedSources = [], confirmed = false, getWeakRadar = null, getCachedMorningBrief = null, onMorningBriefSynced = null, slotDefs = null, pack = null, fetchFn = globalThis.fetch, signal = null, } = {}) {
    const t0 = Date.now();
    const name = String(toolName || '').trim();
    const slots = resolveWorkspaceSlots(slotDefs || pack);
    const fallbackSlot = getDefaultFallbackSlot(slots);
    if (name === 'ws_morning_brief_sync') {
        const focusSlot = String(args?.focusSlot || 'all').trim() || 'all';
        const forceRefresh = args?.force === true || args?.refresh === true;
        let cachedHit = null;
        if (!forceRefresh && typeof getCachedMorningBrief === 'function') {
            try {
                cachedHit = await getCachedMorningBrief(focusSlot);
            }
            catch (err) {
                console.warn('[workspace-core] getCachedMorningBrief failed:', err instanceof Error ? err.message : String(err));
                cachedHit = null;
            }
        }
        let brief = cachedHit?.brief || null;
        const prewarmed = Boolean(brief);
        if (!brief) {
            const radar = typeof getWeakRadar === 'function' ? await getWeakRadar() : { topTopics: [], mistakes: [] };
            brief = await executeMorningBriefSync({
                tokensMap,
                focusSlot,
                weakTopics: radar?.topTopics || [],
                recentMistakes: radar?.mistakes || [],
                slotDefs: slots,
                pack,
                fetchFn,
                signal,
            });
            if (typeof onMorningBriefSynced === 'function') {
                try {
                    await onMorningBriefSynced({ brief, focusSlot });
                }
                catch (err) {
                    console.warn('[workspace-core] onMorningBriefSynced failed:', err instanceof Error ? err.message : String(err));
                }
            }
        }
        const calList = Array.isArray(brief?.calendarEvents) ? brief.calendarEvents : [];
        const taskList = Array.isArray(brief?.tasksDue) ? brief.tasksDue : [];
        const alertList = Array.isArray(brief?.alerts) ? brief.alerts : [];
        const weakList = Array.isArray(brief?.weakTopics) ? brief.weakTopics : [];
        const textSummary = [
            `Morning Brief (${brief.generatedAt || ''})${prewarmed ? ' [pre-warmed]' : ''}`,
            `Calendar Events: ${calList.map((e) => `[${e.slotLabel}] ${e.summary} (${e.start})`).join('; ') || 'None'}`,
            `Gmail Alerts: ${alertList.map((a) => `[${a.slotLabel}] ${a.subject}`).join('; ') || 'None'}`,
            `Due Tasks: ${taskList.map((t) => `[${t.slotLabel}] ${t.title}`).join('; ') || 'None'}`,
            `Weak Radar: ${weakList.map((w) => `${w.topic} (${w.count})`).join(', ') || 'None'}`,
        ].join('\n');
        const cited = formatWorkspaceToolResultAsCitation({
            slot: fallbackSlot.id,
            toolName: name,
            title: pack?.capabilities?.briefTitle || 'Morning Workspace Brief & Weak Radar',
            textSummary,
            existingSources: citedSources,
            slotDefs: slots,
        });
        return {
            toolResult: {
                ok: true,
                citeKey: cited.citeKey,
                brief,
                ...(prewarmed ? { prewarmed: true, ageMs: Number(cachedHit?.ageMs || 0) } : {}),
            },
            addedSources: cited.addedSources,
            allSources: cited.allSources,
            summary: `Morning Brief${prewarmed ? ' (pre-warmed)' : ''}: ${calList.length} events, ${taskList.length} tasks, ${alertList.length} alerts${cited.citeKey ? ` [${cited.citeKey}]` : ''}`,
            layerLabel: 'Workspace · Morning Brief',
            durationMs: Date.now() - t0,
        };
    }
    try {
        const res = await executeWorkspaceProxyAction({
            action: name,
            slot: args?.slot || '',
            topicScope,
            args,
            tokensMap,
            confirmed,
            slotDefs: slots,
            alertKeywords: Array.isArray(pack?.gmailAlertKeywords) ? pack.gmailAlertKeywords : null,
            fetchFn,
            signal,
        });
        const textSummary = JSON.stringify(res, null, 2);
        const cited = formatWorkspaceToolResultAsCitation({
            slot: res.slot,
            toolName: name,
            title: `${res.slotLabel} · ${name.replace(/^ws_/, '')}`,
            textSummary,
            existingSources: citedSources,
            slotDefs: slots,
        });
        return {
            toolResult: { ...res, citeKey: cited.citeKey },
            addedSources: cited.addedSources,
            allSources: cited.allSources,
            summary: `${res.slotLabel}: ${name.replace(/^ws_/, '')}${cited.citeKey ? ` [${cited.citeKey}]` : ''}`,
            layerLabel: `Workspace · ${res.slotLabel}`,
            durationMs: Date.now() - t0,
        };
    }
    catch (err) {
        const errObj = err;
        const authExpired = errObj?.status === 401 ||
            /\b(?:invalid authentication credentials|invalid credentials|token has been expired or revoked|oauth token expired|invalid_token)\b/i.test(String(errObj?.message || ''));
        return {
            toolResult: {
                error: String(errObj?.message || 'Workspace action failed'),
                ...(errObj?.status ? { status: errObj.status } : {}),
                ...(errObj?.slot ? { slot: errObj.slot } : {}),
                ...(authExpired ? { authExpired: true } : {}),
            },
            addedSources: [],
            allSources: citedSources,
            summary: `Workspace error: ${String(errObj?.message || '').slice(0, 72)}`,
            layerLabel: 'Workspace',
            durationMs: Date.now() - t0,
        };
    }
}
//# sourceMappingURL=workspace-core.js.map