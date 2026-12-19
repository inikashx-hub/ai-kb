/**
 * Universal SQLite adapters (Node node:sqlite DatabaseSync & Cloudflare DO ctx.storage.sql)
 * plus workflow scheduler tick & alarm deadline planners.
 */
export interface SqlAdapter {
    all(sql: string, ...params: any[]): any[];
    get(sql: string, ...params: any[]): any;
    run(sql: string, ...params: any[]): {
        changes: number;
    };
    exec(sql: string): void;
    transaction<T>(fn: () => T): T;
    readSnapshot<T>(fn: () => T): T;
}
export declare function wrapNodeSqlite(db: any): SqlAdapter;
export declare function wrapDoSqlite(sqlStorage: any, storageCtx?: any): SqlAdapter;
export declare function planSchedulerTick({ nowMs, lastDueCheckMs, lastIngestMs, lastConsolidateMs, lastPrewarmMs, lastUserActivityMs, activeRunsCount, dueCheckIntervalMs, ingestIntervalMs, consolidateIntervalMs, consolidateIdleGapMs, consolidateMaxDelayMs, prewarmIntervalMs, }?: {
    activeRunsCount?: number;
    consolidateIdleGapMs?: number;
    consolidateIntervalMs?: number;
    consolidateMaxDelayMs?: number;
    dueCheckIntervalMs?: number;
    ingestIntervalMs?: number;
    lastConsolidateMs?: number;
    lastDueCheckMs?: number;
    lastIngestMs?: number;
    lastPrewarmMs?: number;
    lastUserActivityMs?: number;
    nowMs?: number;
    prewarmIntervalMs?: number;
}): {
    runDueTimers: boolean;
    runEventIngestion: boolean;
    runKgConsolidation: boolean;
    isOffPeakIdle: boolean;
    runIdlePrewarm: boolean;
    nextIntervalMs: number;
};
export declare function computeNextWorkflowDeadlineMs({ nowMs, minReminderMs, minRoutineMs, minFollowupMs, lastIngestMs, ingestIntervalMs, lastConsolidateMs, consolidateIntervalMs, maxSleepMs, minSleepMs, }?: {
    consolidateIntervalMs?: number;
    ingestIntervalMs?: number;
    lastConsolidateMs?: number;
    lastIngestMs?: number;
    maxSleepMs?: number;
    minFollowupMs?: number;
    minReminderMs?: number;
    minRoutineMs?: number;
    minSleepMs?: number;
    nowMs?: number;
}): {
    reason: string;
    targetAtMs: number;
    delayMs: number;
    wakeAtMs: number;
};
//# sourceMappingURL=sql-adapters.d.ts.map