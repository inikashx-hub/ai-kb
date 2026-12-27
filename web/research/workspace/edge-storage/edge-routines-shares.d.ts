import type { SqlAdapter } from './sql-adapters.js';
export interface EdgeRoutinesSharesDeps {
    sql: SqlAdapter;
    emitBroadcast: (event: Record<string, unknown>) => void;
    makeUid: (prefix?: string) => string;
    onScheduleMutated?: ((evt: Record<string, unknown>) => void) | null;
    onFollowupChanged?: ((fu: unknown) => void) | null;
    dispatchFollowupTurn?: ((ctx: Record<string, unknown>) => Promise<unknown>) | null;
    hasGeminiKeys?: () => boolean;
    getMeta: (key: string, fallback?: string) => string;
    setMeta: (key: string, value: string, nowIso?: string) => void;
    bumpRevision: (nowIso?: string) => number;
    getActiveDomainPack: (requestedId?: string) => {
        id: string;
        workspaceSlots?: Array<{
            id: string;
            label?: string;
            [key: string]: unknown;
        }>;
        [key: string]: unknown;
    };
    addNotification: (opts?: Record<string, unknown>) => unknown;
    addOutboxItem: (rawItem?: Record<string, unknown>) => unknown;
    resolveVaultedTokensAsync: (opts?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}
export declare function createEdgeRoutinesSharesSlice(deps: EdgeRoutinesSharesDeps): {
    listRoutines: (opts?: {
        limit?: number;
    }) => {
        id: any;
        title: any;
        enabled: boolean;
        scheduleKind: any;
        scheduleValue: any;
        timezoneOffsetMin: number;
        goalPrompt: any;
        topicScope: any;
        targetRole: any;
        allowedConnectors: string[];
        notifyMode: any;
        eventSource: any;
        codeLoopConfig: {
            enabled: boolean;
            maxLoopDays: number;
            autoOpenDraftPr: boolean;
            requireVerification: boolean;
            baseBranch: string;
            maxIterations: number;
        };
        hasWebhookSecret: boolean;
        lastRunAt: any;
        nextRunMs: number;
        lastJobId: any;
        lastStatus: any;
        updatedAt: any;
    }[];
    upsertRoutineRecord: (input: any) => {
        id?: any;
        title?: any;
        enabled?: boolean | undefined;
        scheduleKind?: any;
        scheduleValue?: any;
        timezoneOffsetMin?: number | undefined;
        goalPrompt?: any;
        topicScope?: any;
        targetRole?: any;
        allowedConnectors?: string[] | undefined;
        notifyMode?: any;
        eventSource?: any;
        codeLoopConfig?: {
            enabled: boolean;
            maxLoopDays: number;
            autoOpenDraftPr: boolean;
            requireVerification: boolean;
            baseBranch: string;
            maxIterations: number;
        } | undefined;
        hasWebhookSecret?: boolean | undefined;
        lastRunAt?: any;
        nextRunMs?: number | undefined;
        lastJobId?: any;
        lastStatus?: any;
        updatedAt?: any;
        webhookSecret: any;
    };
    revealRoutineWebhookSecret: (routineId: string) => {
        id: any;
        webhookSecret: string;
    } | null;
    rotateRoutineWebhookSecret: (routineId: string) => {
        id: any;
        webhookSecret: string;
        updatedAt: string;
    } | null;
    ensureRoutineRunsTable: () => void;
    createRoutineRunEntry: (raw?: any, nowMs?: number) => {
        runId: string;
        routineId: string;
        threadId: string;
        targetRole: string;
        jobId: string;
        triggerSource: string;
        status: string;
        startedAt: string;
        startedAtMs: number;
        finishedAt: string;
        finishedAtMs: number;
        durationMs: number;
        modelUsed: string;
        summary: string;
        outputText: string;
        toolCalls: any[];
        findingsHash: string;
        deliveryStatus: string;
        error: string;
    };
    settleRoutineRunEntry: (runId?: string, patch?: any, nowMs?: number) => {
        runId: string;
        routineId: string;
        threadId: string;
        targetRole: string;
        jobId: string;
        triggerSource: string;
        status: string;
        startedAt: string;
        startedAtMs: number;
        finishedAt: string;
        finishedAtMs: number;
        durationMs: number;
        modelUsed: string;
        summary: string;
        outputText: string;
        toolCalls: any[];
        findingsHash: string;
        deliveryStatus: string;
        error: string;
    } | null;
    listRoutineRuns: (routineId?: string, limit?: number) => {
        runId: string;
        routineId: string;
        threadId: string;
        targetRole: string;
        jobId: string;
        triggerSource: string;
        status: string;
        startedAt: string;
        startedAtMs: number;
        finishedAt: string;
        finishedAtMs: number;
        durationMs: number;
        modelUsed: string;
        summary: string;
        outputText: string;
        toolCalls: any[];
        findingsHash: string;
        deliveryStatus: string;
        error: string;
    }[];
    getRoutineRunEntry: (routineId?: string, runId?: string) => {
        runId: string;
        routineId: string;
        threadId: string;
        targetRole: string;
        jobId: string;
        triggerSource: string;
        status: string;
        startedAt: string;
        startedAtMs: number;
        finishedAt: string;
        finishedAtMs: number;
        durationMs: number;
        modelUsed: string;
        summary: string;
        outputText: string;
        toolCalls: any[];
        findingsHash: string;
        deliveryStatus: string;
        error: string;
    } | null;
    createShareRecord: (snapshotInput?: any) => {
        schema: string;
        token: string;
        title: string;
        role: string;
        updatedAt: string;
        sharedAt: string;
        nodes: any;
        artifacts: any;
    };
    getShareRecord: (token: string) => any;
    deleteShareRecord: (token: string) => boolean;
    createReminder: ({ threadId, message, delayMs, fireAtMs }?: any) => {
        id: string;
        threadId: string;
        message: string;
        fireAtMs: number;
        status: string;
        createdAt: string;
    };
    listReminders: (limit?: number) => {
        id: any;
        threadId: any;
        message: any;
        fireAtMs: number;
        status: any;
        createdAt: any;
    }[];
    listFollowups: ({ status, limit }?: {
        limit?: number | undefined;
        status?: string | undefined;
    }) => {
        id: any;
        threadId: any;
        targetRole: any;
        dueAtMs: number;
        prompt: any;
        reason: any;
        status: any;
        createdAt: any;
    }[];
    addFollowup: (raw?: any) => {
        id: string;
        threadId: string;
        targetRole: string;
        dueAtMs: number;
        prompt: string;
        reason: string;
        status: string;
        createdAt: string;
    };
    cancelFollowup: (id: string) => {
        ok: boolean;
        id: string;
        cancelled: boolean;
        status: string;
    };
    triggerFollowupById: (followupId: string) => Promise<{
        ok: boolean;
        skipped: boolean;
        followupId: any;
        status: string;
    } | {
        skipped?: undefined;
        ok: boolean;
        followupId: any;
        status: string;
    } | null>;
    getLocalNodeStatus: (nowMs?: number) => {
        node: null;
        lease: {
            valid: boolean;
            status: string;
            remainingMs: number;
            reason: string;
        };
    } | {
        node: {
            nodeId: any;
            nodeName: any;
            platform: any;
            status: any;
            capabilities: any[];
            leaseExpiresAtMs: number;
            pairedAt: any;
            lastHeartbeatAt: any;
        };
        lease: {
            valid: boolean;
            status: string;
            remainingMs: number;
            reason: string;
        };
    };
    pairLocalNode: (data?: any, nowMs?: number) => {
        ok: boolean;
        node: {
            nodeId: string;
            nodeName: string;
            platform: string;
            status: string;
            capabilities: string[];
            leaseExpiresAtMs: number;
            pairedAt: string;
            lastHeartbeatAt: string;
            leaseDurationMs: number;
        };
        lease: {
            valid: boolean;
            status: string;
            remainingMs: number;
            reason: string;
        };
    };
    renewLocalNodeLease: (nodeId?: string, leaseMs?: number, nowMs?: number) => {
        ok: boolean;
        error: string;
    } | {
        node: null;
        lease: {
            valid: boolean;
            status: string;
            remainingMs: number;
            reason: string;
        };
        error?: undefined;
        ok: boolean;
    } | {
        node: {
            nodeId: any;
            nodeName: any;
            platform: any;
            status: any;
            capabilities: any[];
            leaseExpiresAtMs: number;
            pairedAt: any;
            lastHeartbeatAt: any;
        };
        lease: {
            valid: boolean;
            status: string;
            remainingMs: number;
            reason: string;
        };
        error?: undefined;
        ok: boolean;
    };
    revokeLocalNode: (nodeId?: string, nowMs?: number) => {
        ok: boolean;
        error: string;
        nodeId?: undefined;
        status?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        nodeId: any;
        status: string;
    };
    recordLocalNodeHeartbeat: (nodeId?: string, nowMs?: number) => boolean;
    buildRoutineScheduleEnrichment: (readDigestFn?: (() => unknown) | null) => string;
};
//# sourceMappingURL=edge-routines-shares.d.ts.map