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
export declare function normalizeSandboxMode(raw?: string): 'cloud_vm' | 'browser_tier0';
export declare function normalizeRunState(raw?: string): string;
export declare function isTerminalRunState(state?: string): boolean;
export declare function isPausedRunState(state?: string): boolean;
export declare function canTransitionRunState(fromState?: string, toState?: string): boolean;
export declare function clampMaxRunSteps(raw: any, fallback?: number): number;
export declare function clampSliceRounds(raw: any, fallback?: number): number;
/**
 * Determine whether a run marked `running` should be considered orphaned
 * after an isolate eviction, crash, or stale heartbeat.
 */
export declare function isRunStaleHeartbeat(run?: any, { nowMs, staleAfterMs, hasActiveController, hasScheduledSlice, }?: any): boolean;
/**
 * Select waiting runs to admit into active execution slots in FIFO order,
 * prioritizing crash-recovered `paused_resumable` runs ahead of fresh `queued` runs.
 */
export declare function selectRunnableQueueCandidates(runs?: any[], { maxConcurrent }?: any): {
    activeCount: number;
    availableSlots: number;
    selected: any[];
};
/**
 * Determine whether another execution slice should be scheduled or budget is exhausted.
 */
export declare function planNextRunSlice({ currentRound, maxSteps, sliceRounds, roundsExecutedInSlice, }?: any): {
    shouldContinue: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    pauseForSlice?: undefined;
    roundsInNextSlice?: undefined;
} | {
    shouldContinue: boolean;
    pauseForSlice: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    roundsInNextSlice: number;
};
export declare function normalizeRunStepRecord(raw?: any, fallbackSeq?: number): {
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