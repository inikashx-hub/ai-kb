/**
 * Pure runtime-agnostic Server-Side Event Ingestion helpers
 * (Gmail History/Watch, Google Calendar SyncToken/Watch, and External Webhooks).
 */
export declare const INGESTION_SOURCE_KINDS: readonly ['gmail_alert', 'calendar_change', 'webhook_event'];
export declare const EVENT_URGENCY_LEVELS: readonly ['low', 'normal', 'high', 'urgent'];
export declare const DEFAULT_INGEST_POLL_INTERVAL_MS = 180000;
export declare const WATCH_RENEWAL_BUFFER_MS: number;
export declare const DEFAULT_CALENDAR_WATCH_TTL_SEC: number;
export type EventUrgency = (typeof EVENT_URGENCY_LEVELS)[number];
export type IngestionSourceKind = (typeof INGESTION_SOURCE_KINDS)[number];
export declare function createEventHash(text?: string): string;
export declare function sanitizeIngestionText(raw?: any, maxLen?: number): string;
export declare function sanitizeShallowPayloadMeta(raw?: any, maxKeys?: number): Record<string, string | number | boolean>;
export declare function computeEventDedupHash({ sourceKind, sourceId, slotId, externalId, title, occurredAt, }?: {
    sourceKind?: string;
    sourceId?: string;
    slotId?: string;
    externalId?: string;
    title?: string;
    occurredAt?: string;
}): string;
export declare function normalizeUrgencyLevel(raw?: string): EventUrgency;
export declare function urgencyToExpectedUtility(urgency?: string, base?: number): number;
export declare function normalizeIngestedEvent(raw?: any, { nowMs }?: {
    nowMs?: number;
}): {
    id: string;
    dedupHash: string;
    sourceKind: "calendar_change" | "gmail_alert" | "webhook_event";
    sourceId: string;
    slotId: string;
    subject: string;
    title: string;
    summary: string;
    urgency: "high" | "low" | "normal" | "urgent";
    expectedUtility: number;
    topicTags: any;
    externalId: string;
    occurredAt: string;
    ingestedAtMs: number;
    payloadMeta: Record<string, string | number | boolean>;
};
export declare function normalizeWebhookSourceRecord(raw?: any, { nowMs }?: {
    nowMs?: number;
}): {
    id: string;
    label: string;
    subject: string;
    topicTags: any;
    defaultPriority: "high" | "low" | "normal" | "urgent";
    targetRoutineId: string;
    autoTriage: boolean;
    enabled: boolean;
    hasSecret: boolean;
    lastEventAtMs: number;
    eventCount: number;
    createdAt: string;
    updatedAt: string;
};
export declare function normalizeWebhookPayloadToEvent({ source, body, nowMs }?: {
    source?: any;
    body?: any;
    nowMs?: number;
}): {
    id: string;
    dedupHash: string;
    sourceKind: "calendar_change" | "gmail_alert" | "webhook_event";
    sourceId: string;
    slotId: string;
    subject: string;
    title: string;
    summary: string;
    urgency: "high" | "low" | "normal" | "urgent";
    expectedUtility: number;
    topicTags: any;
    externalId: string;
    occurredAt: string;
    ingestedAtMs: number;
    payloadMeta: Record<string, string | number | boolean>;
};
export declare function buildGmailProfileRequest(): {
    method: string;
    url: string;
};
export declare function buildGmailHistoryListRequest({ startHistoryId, maxResults, pageToken, }?: {
    startHistoryId?: string;
    maxResults?: number;
    pageToken?: string;
}): {
    method: string;
    url: string;
};
export declare function buildGmailWatchRequest({ topicName, labelIds }?: {
    topicName?: string;
    labelIds?: string[];
}): {
    method: string;
    url: string;
    body: {
        topicName: string;
        labelIds: string[];
    };
};
export declare function extractGmailAddedMessageIds(historyJson?: any): {
    messageIds: string[];
    historyId: string;
    nextPageToken: string;
};
export declare function decodePubSubPushMessage(body?: any): {
    ok: boolean;
    emailAddress: string;
    historyId: string;
    messageId: string;
    publishTime: string;
    subscription: string;
    error?: undefined;
} | {
    emailAddress?: undefined;
    historyId?: undefined;
    messageId?: undefined;
    publishTime?: undefined;
    subscription?: undefined;
    ok: boolean;
    error: any;
};
export declare function evaluateGmailAlertEvent(normalizedMsg?: any, { slot, pack, slotDefs, nowMs }?: {
    slot?: string;
    pack?: any;
    slotDefs?: any;
    nowMs?: number;
}): {
    id: string;
    dedupHash: string;
    sourceKind: "calendar_change" | "gmail_alert" | "webhook_event";
    sourceId: string;
    slotId: string;
    subject: string;
    title: string;
    summary: string;
    urgency: "high" | "low" | "normal" | "urgent";
    expectedUtility: number;
    topicTags: any;
    externalId: string;
    occurredAt: string;
    ingestedAtMs: number;
    payloadMeta: Record<string, string | number | boolean>;
};
export declare function buildCalendarSyncRequest({ syncToken, timeMin, maxResults, pageToken, }?: {
    syncToken?: string;
    timeMin?: string;
    maxResults?: number;
    pageToken?: string;
}): {
    method: string;
    url: string;
};
export declare function buildCalendarWatchRequest({ channelId, address, token, ttlSec, }?: {
    channelId?: string;
    address?: string;
    token?: string;
    ttlSec?: number;
}): {
    method: string;
    url: string;
    body: {
        id: string;
        type: string;
        address: string;
        token?: string | undefined;
        params: {
            ttl: string;
        };
    };
};
export declare function normalizeCalendarSyncDelta(calJson?: any, { slot, slotDefs, nowMs, emitEvents }?: {
    slot?: string;
    slotDefs?: any;
    nowMs?: number;
    emitEvents?: boolean;
}): {
    slotId: string;
    nextSyncToken: string;
    nextPageToken: string;
    rawCount: any;
    events: {
        id: string;
        dedupHash: string;
        sourceKind: "calendar_change" | "gmail_alert" | "webhook_event";
        sourceId: string;
        slotId: string;
        subject: string;
        title: string;
        summary: string;
        urgency: "high" | "low" | "normal" | "urgent";
        expectedUtility: number;
        topicTags: any;
        externalId: string;
        occurredAt: string;
        ingestedAtMs: number;
        payloadMeta: Record<string, string | number | boolean>;
    }[];
};
//# sourceMappingURL=event-ingestion.d.ts.map