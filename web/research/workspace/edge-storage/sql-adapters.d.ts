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
export declare function planSchedulerTick({ nowMs, lastDueCheckMs, lastIngestMs, lastConsolidateMs, firstTickMs, lastPrewarmMs, lastUserActivityMs, activeRunsCount, dueCheckIntervalMs, ingestIntervalMs, consolidateIntervalMs, consolidateIdleGapMs, consolidateMaxDelayMs, prewarmIntervalMs, }?: {
    activeRunsCount?: number | undefined;
    consolidateIdleGapMs?: number | undefined;
    consolidateIntervalMs?: number | undefined;
    consolidateMaxDelayMs?: number | undefined;
    dueCheckIntervalMs?: number | undefined;
    firstTickMs?: number | undefined;
    ingestIntervalMs?: number | undefined;
    lastConsolidateMs?: number | undefined;
    lastDueCheckMs?: number | undefined;
    lastIngestMs?: number | undefined;
    lastPrewarmMs?: number | undefined;
    lastUserActivityMs?: number | undefined;
    nowMs?: number | undefined;
    prewarmIntervalMs?: number | undefined;
}): {
    runDueTimers: boolean;
    runEventIngestion: boolean;
    runKgConsolidation: boolean;
    isOffPeakIdle: boolean;
    runIdlePrewarm: boolean;
    nextIntervalMs: number;
};
export declare function computeNextWorkflowDeadlineMs({ nowMs, minReminderMs, minRoutineMs, minFollowupMs, lastIngestMs, ingestIntervalMs, lastConsolidateMs, consolidateIntervalMs, maxSleepMs, minSleepMs, }?: {
    consolidateIntervalMs?: number | undefined;
    ingestIntervalMs?: number | undefined;
    lastConsolidateMs?: number | undefined;
    lastIngestMs?: number | undefined;
    maxSleepMs?: number | undefined;
    minFollowupMs?: number | undefined;
    minReminderMs?: number | undefined;
    minRoutineMs?: number | undefined;
    minSleepMs?: number | undefined;
    nowMs?: number | undefined;
}): {
    reason: string;
    targetAtMs: number;
    delayMs: number;
    wakeAtMs: number;
};
//# sourceMappingURL=sql-adapters.d.ts.map