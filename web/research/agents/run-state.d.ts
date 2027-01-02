/**
 * Pure durable agent run state machine, checkpoint step normalizers,
 * slice continuation planner, and Cloud Sandbox mode constants.
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */
export declare const AGENT_RUN_STATES: string[];
export declare const TERMINAL_RUN_STATES: Set<string>;
export declare const RUN_EVENT_TYPES: {
    CREATED: string;
    QUEUED: string;
    STEP: string;
    MODEL_FALLBACK: string;
    CONTEXT_COMPACTED: string;
    PAUSED: string;
    RESUMED: string;
    STATE: string;
    SETTLED: string;
};
export declare const SANDBOX_MODES: Set<string>;
export declare const DEFAULT_SANDBOX_MODE = "cloud_vm";
export declare const DEFAULT_MAX_RUN_STEPS = 48;
export declare const MAX_ALLOWED_RUN_STEPS = 128;
export declare const DEFAULT_RUN_SLICE_ROUNDS = 4;
export declare const DEFAULT_WORKER_ALARM_DELAY_MS = 50;
export declare const DEFAULT_MAX_CONCURRENT_RUNS = 8;
export declare const DEFAULT_STALE_HEARTBEAT_MS = 90000;
export declare const DEFAULT_MAX_COOLDOWN_RETRIES = 6;
export declare const DEFAULT_COOLDOWN_BASE_MS = 15000;
export declare const DEFAULT_COOLDOWN_MAX_MS = 300000;
export interface JobCooldownMeta {
    retryCount: number;
    maxRetries: number;
    nextRetryAtMs: number;
    nextRetryAt: string;
    lastError: string;
}
export declare function readJobCooldownMeta(checkpoint: unknown): JobCooldownMeta | null;
export declare function extractRetryAfterMs(errOrMsg: unknown): number;
export declare function isRetryableJobError(errOrMsg: unknown): boolean;
export declare function computeCooldownDelayMs(retryAttempt: number, errOrMsg?: unknown, opts?: {
    baseMs?: number;
    maxMs?: number;
    jitterFn?: () => number;
}): number;
export declare function planJobCooldownRetry(input: {
    err?: unknown;
    errMsg?: string;
    retryCount?: number;
    maxRetries?: number;
    nowMs?: number;
    cancelled?: boolean;
    baseMs?: number;
    maxMs?: number;
    jitterFn?: () => number;
}): {
    shouldRetry: boolean;
    nextRetryCount: number;
    maxRetries: number;
    delayMs: number;
    nextRetryAtMs: number;
    nextRetryAt: string;
    reason: string;
};
export declare function normalizeSandboxMode(raw?: string): 'cloud_vm' | 'browser_tier0';
export declare function normalizeRunState(raw?: string): string;
export declare function isTerminalRunState(state?: string): boolean;
export declare function isPausedRunState(state?: string): boolean;
export declare function canTransitionRunState(fromState?: string, toState?: string): boolean;
export interface RunHeartbeatTarget {
    status?: string;
    heartbeatMs?: number | string;
    heartbeat_ms?: number | string;
    updatedAtMs?: number | string;
    updated_at_ms?: number | string;
}
export interface RunHeartbeatOptions {
    nowMs?: number;
    staleAfterMs?: number | string | null;
    hasActiveController?: boolean;
    hasScheduledSlice?: boolean;
}
export interface RunQueueCandidate {
    status?: string;
    queueSeq?: number | string | null;
    queue_seq?: number | string | null;
    updatedAtMs?: number | string | null;
    updated_at_ms?: number | string | null;
    createdAt?: string | number | null;
    created_at?: string | number | null;
    [key: string]: unknown;
}
export interface RunSlicePlanInput {
    currentRound?: number | string;
    maxSteps?: number | string;
    sliceRounds?: number | string;
    roundsExecutedInSlice?: number;
}
export interface RunStepRecordInput {
    seq?: number | string;
    kind?: string;
    round?: number | string;
    toolName?: string;
    name?: string;
    status?: string;
    summary?: string;
    durationMs?: number | string;
    createdAt?: string;
}
export declare function clampMaxRunSteps(raw: unknown, fallback?: number): number;
export declare function clampSliceRounds(raw: unknown, fallback?: number): number;
/**
 * Determine whether a run marked `running` should be considered orphaned
 * after an isolate eviction, crash, or stale heartbeat.
 *
 * Passing a finite numeric `staleAfterMs <= 0` intentionally acts as a
 * force-stale override (used by Worker DO `onBoot` orphan reaping) when
 * no active controller or scheduled slice is attached.
 */
export declare function isRunStaleHeartbeat(run?: RunHeartbeatTarget | null | undefined, { nowMs, staleAfterMs, hasActiveController, hasScheduledSlice, }?: RunHeartbeatOptions): boolean;
/**
 * Select waiting runs to admit into active execution slots in FIFO order,
 * prioritizing crash-recovered `paused_resumable` runs ahead of fresh `queued` runs.
 */
export declare function selectRunnableQueueCandidates<T extends RunQueueCandidate = RunQueueCandidate>(runs?: T[], { maxConcurrent, nowMs }?: {
    maxConcurrent?: number | string | null;
    nowMs?: number;
}): {
    activeCount: number;
    availableSlots: number;
    selected: T[];
    nextCooldownWakeAtMs: number;
};
/**
 * Determine whether another execution slice should be scheduled or budget is exhausted.
 */
export declare function planNextRunSlice({ currentRound, maxSteps, sliceRounds, roundsExecutedInSlice, }?: RunSlicePlanInput): {
    shouldContinue: boolean;
    pauseForSlice: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    roundsInNextSlice?: undefined;
} | {
    shouldContinue: boolean;
    pauseForSlice: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    roundsInNextSlice: number;
};
export declare function normalizeRunStepRecord(raw?: RunStepRecordInput | null | undefined, fallbackSeq?: number): {
    seq: number;
    kind: string;
    round: number;
    toolName: string;
    status: string;
    summary: string;
    durationMs: number;
    createdAt: string;
};
export declare function formatRunStatusBadge(state?: string): {
    label: string;
    tone: string;
};
//# sourceMappingURL=run-state.d.ts.map