/**
 * Pure shared helpers for phone-off cloud background execution continuity,
 * exponential WebSocket reconnection, job settlement notifications,
 * and wake-up catch-up digests.
 *
 * Shared across Browser UI, Express server, Worker, and unit tests (no node:* imports).
 */
export declare const DEFAULT_CLOUD_JOB_TTL_MS: number;
export declare const DEFAULT_CLOUD_MAX_JOBS = 128;
export declare const DEFAULT_WAKE_CATCHUP_MIN_INTERVAL_MS = 3000;
export interface HighlightMeta {
    priority: number;
    badge: string;
    actionLabel: string;
    url: string;
    summary: string;
}
export interface CatchupHighlight extends HighlightMeta {
    id: string;
    kind: string;
    status: string;
    threadId: string;
    modelUsed: string;
    updatedAt: string;
    updatedAtMs: number;
    error: string;
}
export interface MissedActivityBriefItem {
    id: string;
    status: string;
    badge: string;
    summary: string;
    actionLabel: string;
    url: string;
    threadId: string;
    updatedAtMs: number;
    kind: string;
    modelUsed: string;
}
export interface PhoneOffCatchupDigest {
    ok: true;
    checkedAt: string;
    checkedAtMs: number;
    sinceMs: number;
    offlineDurationMs: number;
    offlineDurationLabel: string;
    cloud: {
        runtime: 'worker' | 'express';
        alwaysOn: true;
        schedulerActive: boolean;
        checkpointing: boolean;
        uptimeSec: number;
        lastBootAtMs: number;
        retentionMs: number;
        retentionDays: number;
        maxJobs: number;
        nextWakeAtMs: number;
        nextWakeLabel: string;
        pushSubscriptionCount: number;
        pushReady: boolean;
        fallbackKeyCount: number;
        quotaCascadeReady: true;
        noWeeklyFreeze: true;
    };
    reaper: unknown;
    counts: {
        running: number;
        queued: number;
        pausedResumable: number;
        waitingApproval: number;
        completedSince: number;
        failedSince: number;
        totalCompleted: number;
        totalFailed: number;
    };
    needsAttention: boolean;
    recentHighlights: CatchupHighlight[];
}
export declare function parseSinceTimestampMs(raw?: unknown, fallbackMs?: number): number;
export declare function computeReconnectBackoffMs(attempt?: number, { baseMs, maxMs }?: {
    baseMs?: number;
    maxMs?: number;
}): number;
export declare function shouldTriggerWakeCatchup({ lastCatchupAtMs, nowMs, minIntervalMs, }?: {
    lastCatchupAtMs?: number;
    nowMs?: number;
    minIntervalMs?: number;
}): boolean;
export declare function formatRelativeDurationShort(ms?: number): string;
export declare function buildJobSettlementNotification({ jobId, runId, threadId, status, text, error, modelUsed, }?: {
    jobId?: string;
    runId?: string;
    threadId?: string;
    status?: string;
    text?: string;
    error?: string;
    modelUsed?: string;
}): {
    title: string;
    body: string;
    kind: string;
    url: string;
    threadId: string;
    runId: string;
    jobId: string;
    requiresInput: boolean;
    extraPush: {
        modelUsed: string;
        status: string;
    };
};
export declare function computeNextScheduledWakeMs({ reminders, routines, alarmAtMs, fallbackIntervalMs, nowMs, }?: {
    reminders?: ReadonlyArray<Record<string, unknown>>;
    routines?: ReadonlyArray<Record<string, unknown>>;
    alarmAtMs?: number;
    fallbackIntervalMs?: number;
    nowMs?: number;
}): number;
export declare function buildHighlightMeta(status?: string, error?: string, threadId?: string): HighlightMeta;
export declare function buildPhoneOffCatchupDigest({ jobs, runs, sinceMs, nowMs, uptimeSec, schedulerActive, retentionMs, maxJobs, lastBootAtMs, reaperStats, runtime, nextWakeAtMs, pushSubscriptionCount, fallbackKeyCount, checkpointing, }?: {
    jobs?: ReadonlyArray<Record<string, unknown>>;
    runs?: ReadonlyArray<Record<string, unknown>>;
    sinceMs?: number;
    nowMs?: number;
    uptimeSec?: number;
    schedulerActive?: boolean;
    retentionMs?: number;
    maxJobs?: number;
    lastBootAtMs?: number;
    reaperStats?: unknown;
    runtime?: string;
    nextWakeAtMs?: number;
    pushSubscriptionCount?: number;
    fallbackKeyCount?: number;
    checkpointing?: boolean;
}): PhoneOffCatchupDigest;
export declare function buildMissedActivityBriefItems(digest?: {
    recentHighlights?: ReadonlyArray<Record<string, unknown>>;
} | null, maxItems?: number): MissedActivityBriefItem[];
//# sourceMappingURL=phone-off-cloud.d.ts.map