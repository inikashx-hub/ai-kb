/**
 * Pure runtime-agnostic Server-Side Event Ingestion helpers
 * (Gmail History/Watch, Google Calendar SyncToken/Watch, and External Webhooks).
 */
import { DEFAULT_DOMAIN_PACK_ID } from '../studio/domain-packs.js';
import { classifyExamGmailMessage, normalizeCalendarEventItem, normalizeWorkspaceSlotId, resolveWorkspaceSlots, } from './workspace-core.js';
export const INGESTION_SOURCE_KINDS = ['gmail_alert', 'calendar_change', 'webhook_event'];
export const EVENT_URGENCY_LEVELS = ['low', 'normal', 'high', 'urgent'];
export const DEFAULT_INGEST_POLL_INTERVAL_MS = 180_000;
export const WATCH_RENEWAL_BUFFER_MS = 6 * 3_600_000;
export const DEFAULT_CALENDAR_WATCH_TTL_SEC = 7 * 24 * 3600;
const SECRET_KEY_RE = /(?:token|secret|password|authorization|cookie|api[_-]?key)/i;
export function createEventHash(text = '') {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const s = String(text || '');
    for (let i = 0; i < s.length; i += 1) {
        const ch = s.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `evt-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
export function sanitizeIngestionText(raw = '', maxLen = 280) {
    return String(raw ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
export function sanitizeShallowPayloadMeta(raw = {}, maxKeys = 16) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {};
    const limit = Number.isFinite(Number(maxKeys)) ? Math.max(0, Math.trunc(Number(maxKeys))) : 16;
    const out = {};
    const keys = Object.keys(raw);
    const maxInspect = Math.max(limit * 4, 64);
    const inspectLimit = Math.min(keys.length, maxInspect);
    let count = 0;
    for (let i = 0; i < inspectLimit && count < limit; i += 1) {
        const k = keys[i];
        const v = raw[k];
        const cleanKey = String(k || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
        if (!cleanKey || SECRET_KEY_RE.test(cleanKey))
            continue;
        if (v === null || v === undefined)
            continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            out[cleanKey] = typeof v === 'string' ? sanitizeIngestionText(v, 200) : v;
            count += 1;
        }
    }
    return out;
}
export function computeEventDedupHash({ sourceKind = 'webhook_event', sourceId = '', slotId = '', externalId = '', title = '', occurredAt = '', } = {}) {
    const cleanKind = String(sourceKind || 'webhook_event').trim().toLowerCase();
    const cleanExt = String(externalId || '').trim();
    if (cleanExt) {
        return createEventHash(`${cleanKind}:${sourceId}:${slotId}:${cleanExt}`);
    }
    return createEventHash(`${cleanKind}:${sourceId}:${slotId}:${sanitizeIngestionText(title, 140)}:${String(occurredAt || '').slice(0, 24)}`);
}
export function normalizeUrgencyLevel(raw = 'normal') {
    const clean = String(raw || 'normal').trim().toLowerCase();
    if (EVENT_URGENCY_LEVELS.includes(clean))
        return clean;
    if (clean === 'critical' || clean === 'high_priority')
        return 'urgent';
    if (clean === 'medium')
        return 'normal';
    return 'normal';
}
export function urgencyToExpectedUtility(urgency = 'normal', base = 0.68) {
    const u = normalizeUrgencyLevel(urgency);
    if (u === 'urgent')
        return 0.92;
    if (u === 'high')
        return 0.84;
    if (u === 'low')
        return 0.52;
    return Math.max(0.45, Math.min(0.95, Number(base) || 0.72));
}
export function normalizeIngestedEvent(raw = {}, { nowMs = Date.now() } = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const rawKind = String(src.sourceKind || 'webhook_event').trim().toLowerCase();
    const sourceKind = INGESTION_SOURCE_KINDS.includes(rawKind)
        ? rawKind
        : 'webhook_event';
    const sourceId = sanitizeIngestionText(src.sourceId || sourceKind, 64).replace(/[^a-zA-Z0-9_.:-]/g, '-');
    const slotId = sanitizeIngestionText(src.slotId || '', 32).toLowerCase();
    const subject = sanitizeIngestionText(src.subject || slotId || 'General', 48) || 'General';
    const title = sanitizeIngestionText(src.title || 'Workspace Event', 140) || 'Workspace Event';
    const summary = sanitizeIngestionText(src.summary || '', 360);
    const urgency = normalizeUrgencyLevel(src.urgency);
    const externalId = sanitizeIngestionText(src.externalId || '', 120);
    const rawIngested = Number(src.ingestedAtMs);
    const ingestedAtMs = Number.isFinite(rawIngested) && rawIngested > 0 ? Math.trunc(rawIngested) : nowMs;
    const occurredAt = String(src.occurredAt || new Date(ingestedAtMs).toISOString()).slice(0, 48);
    const dedupHash = String(src.dedupHash || '').trim().slice(0, 64) ||
        computeEventDedupHash({ sourceKind, sourceId, slotId, externalId, title, occurredAt });
    const topicTags = Array.isArray(src.topicTags)
        ? src.topicTags.map((t) => sanitizeIngestionText(t, 40)).filter(Boolean).slice(0, 10)
        : [];
    const utilRaw = Number(src.expectedUtility);
    const expectedUtility = Number.isFinite(utilRaw)
        ? Number(Math.max(0.1, Math.min(0.98, utilRaw)).toFixed(3))
        : urgencyToExpectedUtility(urgency);
    return {
        id: sanitizeIngestionText(src.id || `ing-${dedupHash.slice(-10)}`, 64),
        dedupHash,
        sourceKind,
        sourceId,
        slotId,
        subject,
        title,
        summary,
        urgency,
        expectedUtility,
        topicTags,
        externalId,
        occurredAt,
        ingestedAtMs: Math.trunc(ingestedAtMs),
        payloadMeta: sanitizeShallowPayloadMeta(src.payloadMeta || src.meta || {}),
    };
}
export function normalizeWebhookSourceRecord(raw = {}, { nowMs = Date.now() } = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const label = sanitizeIngestionText(src.label || src.name || 'Custom Webhook', 80) || 'Custom Webhook';
    const rawId = String(src.id || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    const id = rawId && rawId.length >= 3 ? rawId : `wh-${createEventHash(`${label}:${nowMs}`).slice(-8)}`;
    const subject = sanitizeIngestionText(src.subject || 'General', 48) || 'General';
    const topicTags = Array.isArray(src.topicTags)
        ? src.topicTags.map((t) => sanitizeIngestionText(t, 32)).filter(Boolean).slice(0, 10)
        : String(src.topicTags || '')
            .split(',')
            .map(t => sanitizeIngestionText(t, 32))
            .filter(Boolean)
            .slice(0, 10);
    const defaultPriority = normalizeUrgencyLevel(src.defaultPriority || 'normal');
    const targetRoutineId = String(src.targetRoutineId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    const autoTriage = Boolean(src.autoTriage && targetRoutineId);
    const nowIso = new Date(nowMs).toISOString();
    return {
        id,
        label,
        subject,
        topicTags,
        defaultPriority,
        targetRoutineId,
        autoTriage,
        enabled: src.enabled !== false,
        hasSecret: Boolean(src.hasSecret ?? src.secretHash ?? false),
        lastEventAtMs: Number.isFinite(Number(src.lastEventAtMs)) ? Math.max(0, Math.trunc(Number(src.lastEventAtMs))) : 0,
        eventCount: Math.max(0, Number.parseInt(String(src.eventCount ?? 0), 10) || 0),
        createdAt: String(src.createdAt || nowIso).slice(0, 48),
        updatedAt: String(src.updatedAt || nowIso).slice(0, 48),
    };
}
export function normalizeWebhookPayloadToEvent({ source = {}, body = {}, nowMs = Date.now() } = {}) {
    const src = source && typeof source === 'object' ? source : {};
    const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const title = sanitizeIngestionText(payload.title || payload.event || payload.type || payload.subject || `${src.label || 'Webhook'} Triggered`, 140) || 'Webhook Triggered';
    const summary = sanitizeIngestionText(payload.summary || payload.message || payload.text || payload.description || payload.snippet || '', 360);
    const subject = sanitizeIngestionText(payload.subject || payload.topic || src.subject || 'General', 48) || 'General';
    const urgency = normalizeUrgencyLevel(payload.urgency || payload.priority || src.defaultPriority || 'normal');
    const externalId = sanitizeIngestionText(payload.eventKey || payload.deliveryId || payload.id || payload.eventId || '', 120);
    const occurredAt = String(payload.occurredAt || payload.timestamp || new Date(nowMs).toISOString()).slice(0, 48);
    const tagSet = new Set();
    const addBoundedTags = (list, maxScan) => {
        if (!Array.isArray(list))
            return;
        const scanLimit = Math.min(list.length, maxScan);
        for (let i = 0; i < scanLimit && tagSet.size < 10; i += 1) {
            const clean = sanitizeIngestionText(list[i], 32);
            if (clean)
                tagSet.add(clean);
        }
    };
    addBoundedTags(src.topicTags, 32);
    addBoundedTags(payload.tags, 32);
    const topicTags = Array.from(tagSet);
    return normalizeIngestedEvent({
        sourceKind: 'webhook_event',
        sourceId: src.id || 'webhook',
        slotId: '',
        subject,
        title,
        summary: summary || `Inbound webhook event from ${src.label || src.id || 'external source'}.`,
        urgency,
        externalId,
        occurredAt,
        ingestedAtMs: nowMs,
        topicTags,
        payloadMeta: payload,
    }, { nowMs });
}
export function buildGmailProfileRequest() {
    return {
        method: 'GET',
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
    };
}
export function buildGmailHistoryListRequest({ startHistoryId = '', maxResults = 25, pageToken = '', } = {}) {
    const hid = String(startHistoryId || '').trim();
    if (!hid)
        throw new Error('Gmail startHistoryId is required.');
    const params = new URLSearchParams({
        startHistoryId: hid,
        historyTypes: 'messageAdded',
        maxResults: String(Math.max(1, Math.min(100, Math.trunc(Number.isFinite(Number(maxResults)) && Number(maxResults) > 0 ? Number(maxResults) : 25)))),
    });
    if (pageToken)
        params.set('pageToken', String(pageToken).trim());
    return {
        method: 'GET',
        url: `https://gmail.googleapis.com/gmail/v1/users/me/history?${params.toString()}`,
    };
}
export function buildGmailWatchRequest({ topicName = '', labelIds = ['INBOX'] } = {}) {
    const topic = String(topicName || '').trim();
    if (!topic || !topic.startsWith('projects/')) {
        throw new Error('Valid GCP Pub/Sub topicName (projects/.../topics/...) is required.');
    }
    return {
        method: 'POST',
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/watch',
        body: {
            topicName: topic,
            labelIds: Array.isArray(labelIds) && labelIds.length ? labelIds : ['INBOX'],
        },
    };
}
export function extractGmailAddedMessageIds(historyJson = {}) {
    const records = Array.isArray(historyJson?.history) ? historyJson.history : [];
    const seen = new Set();
    const messageIds = [];
    for (const rec of records) {
        const added = Array.isArray(rec?.messagesAdded) ? rec.messagesAdded : [];
        for (const item of added) {
            const msg = item?.message || item;
            const id = String(msg?.id || '').trim();
            const labels = Array.isArray(msg?.labelIds) ? msg.labelIds : [];
            if (labels.includes('DRAFT') || labels.includes('TRASH') || labels.includes('SPAM'))
                continue;
            if (id && !seen.has(id)) {
                seen.add(id);
                messageIds.push(id);
            }
        }
    }
    return {
        messageIds,
        historyId: String(historyJson?.historyId || '').trim(),
        nextPageToken: String(historyJson?.nextPageToken || '').trim(),
    };
}
const MAX_PUBSUB_DATA_CHARS = 16 * 1024;
export function decodePubSubPushMessage(body = {}) {
    const msg = body?.message && typeof body.message === 'object' ? body.message : null;
    if (!msg || typeof msg.data !== 'string' || !msg.data.trim()) {
        return { ok: false, error: 'Missing Pub/Sub message.data payload.' };
    }
    const rawData = msg.data.trim();
    if (rawData.length > MAX_PUBSUB_DATA_CHARS) {
        return { ok: false, error: 'Pub/Sub message.data exceeds maximum allowed size.' };
    }
    try {
        let b64 = rawData.replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4)
            b64 += '=';
        const jsonStr = typeof Buffer !== 'undefined'
            ? Buffer.from(b64, 'base64').toString('utf8')
            : (() => {
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1)
                    bytes[i] = bin.charCodeAt(i);
                return new TextDecoder('utf-8').decode(bytes);
            })();
        const parsed = JSON.parse(jsonStr);
        const emailAddress = sanitizeIngestionText(parsed?.emailAddress || '', 160).toLowerCase();
        const historyId = String(parsed?.historyId || '').trim();
        if (!historyId && !emailAddress) {
            return { ok: false, error: 'Decoded Pub/Sub payload missing emailAddress/historyId.' };
        }
        return {
            ok: true,
            emailAddress,
            historyId,
            messageId: String(msg.messageId || '').trim(),
            publishTime: String(msg.publishTime || '').trim(),
            subscription: String(body.subscription || '').trim(),
        };
    }
    catch (err) {
        return { ok: false, error: err?.message || 'Invalid base64 JSON in Pub/Sub message.' };
    }
}
export function evaluateGmailAlertEvent(normalizedMsg = {}, { slot = 'misc', pack = null, slotDefs = null, nowMs = Date.now() } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs || pack);
    const slotId = normalizeWorkspaceSlotId(slot, slots) || 'misc';
    const slotCfg = slots.find(s => s.id === slotId) || slots[0];
    const slotAlertKws = Array.isArray(slotCfg?.gmailAlertKeywords) ? slotCfg.gmailAlertKeywords : [];
    const packAlertKws = Array.isArray(pack?.gmailAlertKeywords) ? pack.gmailAlertKeywords : [];
    const mergedKws = Array.from(new Set([...packAlertKws, ...slotAlertKws]));
    const alertCheck = classifyExamGmailMessage(normalizedMsg, mergedKws.length ? mergedKws : null);
    const hay = `${normalizedMsg.subject || ''} ${normalizedMsg.snippet || ''}`;
    const isUrgent = /\b(admit card|exam date|cutoff|result|scorecard|interview|reschedule|deadline|urgent)\b/i.test(hay);
    const urgency = isUrgent ? 'urgent' : alertCheck.isExamAlert ? 'high' : normalizedMsg.unread ? 'normal' : 'low';
    const expectedUtility = isUrgent ? 0.91 : alertCheck.isExamAlert ? 0.82 : normalizedMsg.unread ? 0.64 : 0.4;
    const parsedOccurred = Date.parse(String(normalizedMsg.date || ''));
    const occurredMs = Number.isFinite(parsedOccurred) ? parsedOccurred : nowMs;
    return normalizeIngestedEvent({
        sourceKind: 'gmail_alert',
        sourceId: `gmail:${slotId}`,
        slotId,
        subject: slotCfg?.label || slotId,
        title: normalizedMsg.subject || '(No Subject)',
        summary: `${normalizedMsg.from ? `${normalizedMsg.from} — ` : ''}${normalizedMsg.snippet || ''}`.trim(),
        urgency,
        expectedUtility,
        topicTags: [slotId, alertCheck.matchedKeyword, alertCheck.isExamAlert ? 'exam_alert' : 'inbox'].filter(Boolean),
        externalId: normalizedMsg.id || normalizedMsg.threadId || '',
        occurredAt: new Date(occurredMs).toISOString(),
        ingestedAtMs: nowMs,
        payloadMeta: {
            from: normalizedMsg.from || '',
            matchedKeyword: alertCheck.matchedKeyword || '',
            isExamAlert: alertCheck.isExamAlert,
            unread: Boolean(normalizedMsg.unread),
            packId: pack?.id || DEFAULT_DOMAIN_PACK_ID,
        },
    }, { nowMs });
}
export function buildCalendarSyncRequest({ syncToken = '', timeMin = '', maxResults = 50, pageToken = '', } = {}) {
    const params = new URLSearchParams({
        showDeleted: 'true',
        maxResults: String(Math.max(1, Math.min(100, Math.trunc(Number.isFinite(Number(maxResults)) && Number(maxResults) > 0 ? Number(maxResults) : 50)))),
    });
    if (syncToken) {
        params.set('syncToken', String(syncToken).trim());
    }
    else {
        params.set('singleEvents', 'false');
        const start = timeMin || new Date(Date.now() - 24 * 3_600_000).toISOString();
        params.set('timeMin', start);
    }
    if (pageToken)
        params.set('pageToken', String(pageToken).trim());
    return {
        method: 'GET',
        url: `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    };
}
export function buildCalendarWatchRequest({ channelId = '', address = '', token = '', ttlSec = DEFAULT_CALENDAR_WATCH_TTL_SEC, } = {}) {
    const cleanId = String(channelId || '').trim();
    const cleanAddr = String(address || '').trim();
    if (!cleanId)
        throw new Error('Calendar watch channelId is required.');
    if (!/^https:\/\//i.test(cleanAddr))
        throw new Error('Calendar watch webhook address must be HTTPS.');
    const ttl = Math.max(300, Math.min(2_592_000, Math.trunc(Number.isFinite(Number(ttlSec)) && Number(ttlSec) > 0 ? Number(ttlSec) : DEFAULT_CALENDAR_WATCH_TTL_SEC)));
    return {
        method: 'POST',
        url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events/watch',
        body: {
            id: cleanId,
            type: 'web_hook',
            address: cleanAddr,
            ...(token ? { token: String(token).slice(0, 256) } : {}),
            params: { ttl: String(ttl) },
        },
    };
}
export function normalizeCalendarSyncDelta(calJson = {}, { slot = 'misc', slotDefs = null, nowMs = Date.now(), emitEvents = true } = {}) {
    const slots = resolveWorkspaceSlots(slotDefs);
    const slotId = normalizeWorkspaceSlotId(slot, slots) || 'misc';
    const slotCfg = slots.find(s => s.id === slotId) || slots[0];
    const items = Array.isArray(calJson?.items) ? calJson.items : [];
    const nextSyncToken = String(calJson?.nextSyncToken || '').trim();
    const nextPageToken = String(calJson?.nextPageToken || '').trim();
    const events = [];
    if (emitEvents) {
        for (const rawItem of items) {
            if (!rawItem || !rawItem.id)
                continue;
            const norm = normalizeCalendarEventItem(rawItem, slotId, slots);
            const isCancelled = rawItem.status === 'cancelled';
            const startMs = Date.parse(norm.start || '');
            const hoursAway = Number.isFinite(startMs) ? (startMs - nowMs) / 3_600_000 : null;
            const isNearTerm = hoursAway !== null && hoursAway >= -2 && hoursAway <= 48;
            const urgency = isCancelled && isNearTerm ? 'urgent' : isNearTerm ? 'high' : 'normal';
            const title = isCancelled
                ? `Calendar Event Cancelled: ${norm.summary}`
                : `Calendar Update: ${norm.summary}`;
            const summary = [
                isCancelled ? 'Removed or cancelled on primary calendar.' : `Scheduled ${norm.start || 'soon'}.`,
                norm.location ? `Location: ${norm.location}` : '',
            ]
                .filter(Boolean)
                .join(' ');
            events.push(normalizeIngestedEvent({
                sourceKind: 'calendar_change',
                sourceId: `calendar:${slotId}`,
                slotId,
                subject: slotCfg?.label || slotId,
                title,
                summary,
                urgency,
                expectedUtility: isCancelled || isNearTerm ? 0.86 : 0.65,
                topicTags: [slotId, isCancelled ? 'cancelled' : 'scheduled', isNearTerm ? 'near_term' : 'upcoming'],
                externalId: `${rawItem.id}:${rawItem.etag || rawItem.updated || norm.start || rawItem.status || ''}`,
                occurredAt: String(rawItem.updated || norm.start || new Date(nowMs).toISOString()),
                ingestedAtMs: nowMs,
                payloadMeta: {
                    eventId: rawItem.id,
                    status: norm.status,
                    start: norm.start,
                    end: norm.end,
                    allDay: norm.allDay,
                },
            }, { nowMs }));
        }
    }
    return {
        slotId,
        nextSyncToken,
        nextPageToken,
        rawCount: items.length,
        events,
    };
}
//# sourceMappingURL=event-ingestion.js.map