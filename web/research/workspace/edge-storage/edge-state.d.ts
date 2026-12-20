/**
 * Shared pure-ESM persistence & workspace-state core used by both
 * server-edge (Express + node:sqlite) and Cloudflare Durable Object SQLite.
 */
import { computeNextRoutineRunMs } from '../duet-core.js';
import type { SqlAdapter } from './sql-adapters.js';
export declare const WORKSPACE_TOKEN_VAULT_META_KEY = "workspaceTokenVaultEnc";
export declare const DEFAULT_AUTO_DIGEST_STALE_MS: number;
export declare function createEdgeStateCore({ sql, getEnv, fetchImpl, waitUntil, quotaPolicy, emitBroadcast, makeUid, getSigningSecret, getSealKey, fallbackSealKeys, loadExtraVaultEncAsync, saveExtraVaultEncAsync, readScheduleDigestTimestampMs, saveScheduleDigestDoc, getWeakRadar, onDomainPacksMerged, onFollowupChanged, onScheduleMutated, onNotificationCreated, reverseStandingRuleAuditInSnapshot, dispatchFollowupTurn, hasGeminiKeys, autoDigestStaleMs, }?: {
    sql: SqlAdapter;
    getEnv?: () => Record<string, any>;
    fetchImpl?: typeof globalThis.fetch;
    waitUntil?: ((p: Promise<any>) => void) | null;
    quotaPolicy?: any;
    emitBroadcast?: (evt: any) => void;
    makeUid?: (prefix?: string) => string;
    getSigningSecret?: () => string | Promise<string>;
    getSealKey?: (() => string | Promise<string>) | null;
    fallbackSealKeys?: string[] | (() => string[] | Promise<string[]>);
    loadExtraVaultEncAsync?: (() => Promise<string>) | null;
    saveExtraVaultEncAsync?: ((sealed: string, nowIso: string) => Promise<void>) | null;
    readScheduleDigestTimestampMs?: (() => number | Promise<number>) | null;
    saveScheduleDigestDoc?: ((serialized: string, nowIso: string, digest: any) => Promise<void>) | null;
    getWeakRadar?: (() => Promise<any>) | null;
    onDomainPacksMerged?: ((merged: any, ctx: any) => any) | null;
    onFollowupChanged?: ((fu: any) => void) | null;
    onScheduleMutated?: ((ev: any) => void) | null;
    onNotificationCreated?: ((notif: any) => void) | null;
    reverseStandingRuleAuditInSnapshot?: boolean;
    dispatchFollowupTurn?: ((ctx: any) => Promise<any>) | null;
    hasGeminiKeys?: () => boolean;
    autoDigestStaleMs?: number;
}): {
    getMeta: (key: string, fallback?: string) => string;
    setMeta: (key: string, value: any, nowIso?: string) => void;
    getRevision: () => number;
    bumpRevision: (nowIso?: string) => number;
    getQuotaLog: () => import("../duet-core.js").QuotaLogEvent[];
    getQuotaSummary: (nowMs?: number) => {
        used5hTotal: number;
        used5hAutonomous: number;
        used5hInteractive: number;
        used24hTotal: number;
        used24hAutonomous: number;
        used24hInteractive: number;
        max5hTotal: any;
        max24hTotal: any;
        max5hAutonomous: any;
        max24hAutonomous: any;
        pct5hTotal: number;
        pct5hAutonomous: number;
        pct24hTotal: number;
        pct24hAutonomous: number;
        peakRatio: number;
        allowAutonomous: boolean;
        tier: string;
        nextReset5hMs: any;
        updatedAt: string;
    };
    recordQuotaUsage: (evt?: any, nowMs?: number) => {
        used5hTotal: number;
        used5hAutonomous: number;
        used5hInteractive: number;
        used24hTotal: number;
        used24hAutonomous: number;
        used24hInteractive: number;
        max5hTotal: any;
        max24hTotal: any;
        max5hAutonomous: any;
        max24hAutonomous: any;
        pct5hTotal: number;
        pct5hAutonomous: number;
        pct24hTotal: number;
        pct24hAutonomous: number;
        peakRatio: number;
        allowAutonomous: boolean;
        tier: string;
        nextReset5hMs: any;
        updatedAt: string;
    };
    getMemoryEntries: () => any[];
    saveMemoryEntries: (entries: any[], nowIso?: string) => any[];
    runMemorySleepConsolidation: ({ nowMs, maxActiveEpisodes, minUtility, minNoveltyThreshold, }?: {
        nowMs?: number;
        maxActiveEpisodes?: number;
        minUtility?: number;
        minNoveltyThreshold?: number;
    }) => {
        ok: boolean;
        projectMemory: string;
        projectMemoryLength: number;
        forgottenEpisodesCount: number;
        retainedEpisodesCount: number;
        prunedMemoryEntriesCount: number;
        nemoriSkippedEntriesCount: number;
        forgottenMemoryEntriesCount: number;
        prunedIngestedEventsCount: number;
        lightMem: {
            summaryText: string;
            recentEvents: string[];
            temporalTrajectory: string[];
            behavioralRegularity: string[];
            includedCount: number;
            excludedQuarantinedCount: number;
        };
        snapshotSeq: number;
    };
    listStandingRules: () => import("../../security/standing-rules.js").StandingRule[];
    saveStandingRules: (rules?: any[], nowIso?: string) => import("../../security/standing-rules.js").StandingRule[];
    getStandingRuleAuditLog: () => import("../../security/standing-rules.js").StandingRuleAuditEntry[];
    getStandingRulesSnapshot: (nowMs?: number) => {
        rules: import("../../security/standing-rules.js").StandingRule[];
        auditLog: import("../../security/standing-rules.js").StandingRuleAuditEntry[];
        metrics: {
            totalCount: number;
            activeCount: number;
            pausedCount: number;
            autoApprovedToday: number;
            taintSuspendedCount: number;
            hardBlockedCategoriesCount: number;
        };
        hardBlockCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        hardBlockedCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
    };
    upsertStandingRule: (input?: any, meta?: any) => {
        ok: boolean;
        hardBlocked: boolean;
        category: any;
        error: any;
    } | {
        rules: import("../../security/standing-rules.js").StandingRule[];
        auditLog: import("../../security/standing-rules.js").StandingRuleAuditEntry[];
        metrics: {
            totalCount: number;
            activeCount: number;
            pausedCount: number;
            autoApprovedToday: number;
            taintSuspendedCount: number;
            hardBlockedCategoriesCount: number;
        };
        hardBlockCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        hardBlockedCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        hardBlocked?: undefined;
        category?: undefined;
        error?: undefined;
        ok: boolean;
        rule: any;
    };
    toggleStandingRule: (ruleId?: string, patch?: any) => {
        ok: boolean;
        status: number;
        error: any;
    } | {
        rules: import("../../security/standing-rules.js").StandingRule[];
        auditLog: import("../../security/standing-rules.js").StandingRuleAuditEntry[];
        metrics: {
            totalCount: number;
            activeCount: number;
            pausedCount: number;
            autoApprovedToday: number;
            taintSuspendedCount: number;
            hardBlockedCategoriesCount: number;
        };
        hardBlockCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        hardBlockedCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        status?: undefined;
        error?: undefined;
        ok: boolean;
        rule: import("../../security/standing-rules.js").StandingRule;
    };
    deleteStandingRule: (ruleId?: string) => {
        ok: boolean;
        status: number;
        error: string;
    } | {
        rules: import("../../security/standing-rules.js").StandingRule[];
        auditLog: import("../../security/standing-rules.js").StandingRuleAuditEntry[];
        metrics: {
            totalCount: number;
            activeCount: number;
            pausedCount: number;
            autoApprovedToday: number;
            taintSuspendedCount: number;
            hardBlockedCategoriesCount: number;
        };
        hardBlockCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        hardBlockedCategories: import("../../security/standing-rules.js").HardBlockCategoryInfo[];
        status?: undefined;
        error?: undefined;
        ok: boolean;
        deleted: boolean;
    };
    recordStandingRuleDecision: (entry?: any, nowMs?: number) => import("../../security/standing-rules.js").StandingRuleAuditEntry[];
    evaluateStandingRuleForTool: ({ toolName, args, connectorId, workspaceSlot, taintedReasons, meta, nowMs, }?: any) => {
        decision: string;
        matched: boolean;
        hardBlocked: boolean;
        hardBlockCategory: string;
        hardBlockCategoryLabel: string;
        taintedSuspended: boolean;
        suspendedRule: {
            id: any;
            label: any;
        } | null;
        matchedRule: null;
        promotionEligible: boolean;
        policy: string;
        reason: string;
    } | {
        decision: string;
        matched: boolean;
        hardBlocked: boolean;
        hardBlockCategory: string;
        hardBlockCategoryLabel: string;
        taintedSuspended: boolean;
        suspendedRule: null;
        matchedRule: any;
        promotionEligible: boolean;
        policy: string;
        reason: string;
    };
    getDomainPacksState: () => any;
    getActiveDomainPack: (requestedId?: string) => any;
    setActiveDomainPackId: (packId?: string) => any;
    upsertDomainPack: (rawPack?: any, targetId?: string) => any;
    deleteOrResetDomainPack: (packId?: string) => any;
    importDomainPack: (rawText?: string, { activate }?: {
        activate?: boolean;
    }) => any;
    issuePushActionToken: ({ jobId, approvalId, runId, threadId, ttlMs, }?: any) => Promise<string>;
    verifyAndConsumePushActionToken: (token: string, { expectedJobId, expectedApprovalId }?: {
        expectedApprovalId?: string | undefined;
        expectedJobId?: string | undefined;
    }) => Promise<{
        ok: true;
        payload: any;
    } | {
        ok: boolean;
        reason: string;
    }>;
    getOrCreateVapidKeys: () => Promise<{
        publicKey: string;
        privateKey: string;
        subject: string;
    }>;
    dispatchWebPush: (payloadObj: any) => Promise<{
        sent: number;
        removed: number;
    }>;
    addNotification: ({ kind, threadId, title, body, url, extraPush }: any) => {
        id: string;
        kind: any;
        threadId: any;
        title: any;
        body: any;
        createdAt: string;
        read: boolean;
    };
    triggerBrowserTakeoverAlert: ({ sessionId, runId, jobId, threadId, title, reason, summary, url, }?: any) => Promise<{
        ok: boolean;
        deepLink: string;
        outboxItem: {
            id: string;
            kind: string;
            title: string;
            summary: string;
            threadId: string;
            jobId: string;
            routineId: string;
            sessionId: string;
            runId: string;
            url: string;
            contentPreview: string;
            artifacts: any;
            status: string;
            priority: string;
            createdAt: string;
            readAt: string | null;
        };
        notification: {
            id: string;
            kind: any;
            threadId: any;
            title: any;
            body: any;
            createdAt: string;
            read: boolean;
        };
    }>;
    loadWorkspaceVaultAsync: (force?: boolean) => Promise<any>;
    saveWorkspaceVaultAsync: (nextVault: any, nowIso?: string) => Promise<import("../workspace-vault.js").WorkspaceVaultStore>;
    getWorkspaceVaultStatusesSync: ({ packId, slotDefs, nowMs }?: any) => {
        slot: string;
        packId: string;
        label: string;
        shortLabel: string;
        accent: string;
        description: string;
        email: string;
        displayName: string;
        connectedAt: string;
        updatedAt: string;
        connected: boolean;
        vaultBacked: boolean;
        expiringSoon: boolean;
        needsReconnect: boolean;
        status: string;
        authMode: string;
        hasRefreshToken: boolean;
        autoRefreshEligible: boolean;
        lastRefreshedAtMs: number;
        refreshError: string;
        expiredReason: string;
        expiresAtMs: number;
        ttlRemainingMs: number;
        scopes: string[];
        source: string;
    }[];
    getWorkspaceVaultStatusesAsync: ({ packId, slotDefs, nowMs }?: any) => Promise<{
        slot: string;
        packId: string;
        label: string;
        shortLabel: string;
        accent: string;
        description: string;
        email: string;
        displayName: string;
        connectedAt: string;
        updatedAt: string;
        connected: boolean;
        vaultBacked: boolean;
        expiringSoon: boolean;
        needsReconnect: boolean;
        status: string;
        authMode: string;
        hasRefreshToken: boolean;
        autoRefreshEligible: boolean;
        lastRefreshedAtMs: number;
        refreshError: string;
        expiredReason: string;
        expiresAtMs: number;
        ttlRemainingMs: number;
        scopes: string[];
        source: string;
    }[]>;
    emitWorkspaceVaultBroadcast: (packId?: string) => {
        slot: string;
        packId: string;
        label: string;
        shortLabel: string;
        accent: string;
        description: string;
        email: string;
        displayName: string;
        connectedAt: string;
        updatedAt: string;
        connected: boolean;
        vaultBacked: boolean;
        expiringSoon: boolean;
        needsReconnect: boolean;
        status: string;
        authMode: string;
        hasRefreshToken: boolean;
        autoRefreshEligible: boolean;
        lastRefreshedAtMs: number;
        refreshError: string;
        expiredReason: string;
        expiresAtMs: number;
        ttlRemainingMs: number;
        scopes: string[];
        source: string;
    }[];
    upsertWorkspaceVaultTokensAsync: (entries?: any, { packId, slotDefs, nowMs }?: any) => Promise<{
        ok: boolean;
        updatedSlots: string[];
        packId: any;
        statuses: {
            slot: string;
            packId: string;
            label: string;
            shortLabel: string;
            accent: string;
            description: string;
            email: string;
            displayName: string;
            connectedAt: string;
            updatedAt: string;
            connected: boolean;
            vaultBacked: boolean;
            expiringSoon: boolean;
            needsReconnect: boolean;
            status: string;
            authMode: string;
            hasRefreshToken: boolean;
            autoRefreshEligible: boolean;
            lastRefreshedAtMs: number;
            refreshError: string;
            expiredReason: string;
            expiresAtMs: number;
            ttlRemainingMs: number;
            scopes: string[];
            source: string;
        }[];
    }>;
    markVaultedSlotExpiredAsync: ({ packId, slot, reason, nowMs, }?: any) => Promise<{
        ok: boolean;
        changed: any;
        notified: boolean;
        statuses: {
            slot: string;
            packId: string;
            label: string;
            shortLabel: string;
            accent: string;
            description: string;
            email: string;
            displayName: string;
            connectedAt: string;
            updatedAt: string;
            connected: boolean;
            vaultBacked: boolean;
            expiringSoon: boolean;
            needsReconnect: boolean;
            status: string;
            authMode: string;
            hasRefreshToken: boolean;
            autoRefreshEligible: boolean;
            lastRefreshedAtMs: number;
            refreshError: string;
            expiredReason: string;
            expiresAtMs: number;
            ttlRemainingMs: number;
            scopes: string[];
            source: string;
        }[];
    }>;
    deleteVaultedSlotTokenAsync: ({ packId, slot, nowMs }?: any) => Promise<{
        ok: boolean;
        removed: boolean;
        packId: any;
        statuses: {
            slot: string;
            packId: string;
            label: string;
            shortLabel: string;
            accent: string;
            description: string;
            email: string;
            displayName: string;
            connectedAt: string;
            updatedAt: string;
            connected: boolean;
            vaultBacked: boolean;
            expiringSoon: boolean;
            needsReconnect: boolean;
            status: string;
            authMode: string;
            hasRefreshToken: boolean;
            autoRefreshEligible: boolean;
            lastRefreshedAtMs: number;
            refreshError: string;
            expiredReason: string;
            expiresAtMs: number;
            ttlRemainingMs: number;
            scopes: string[];
            source: string;
        }[];
    }>;
    resolveVaultedTokensAsync: ({ packId, slotDefs, nowMs, refreshGoogleTokenFn, }?: any) => Promise<{
        [x: string]: string;
    }>;
    loadCredentialVaultAsync: (force?: boolean) => Promise<any>;
    listCredentialEntriesSync: ({ targetUrl }?: {
        targetUrl?: string | undefined;
    }) => import("../../security/credential-vault.js").RedactedCredentialEntry[];
    listCredentialEntriesAsync: ({ targetUrl }?: {
        targetUrl?: string | undefined;
    }) => Promise<import("../../security/credential-vault.js").RedactedCredentialEntry[]>;
    upsertCredentialEntryAsync: (input?: any, { nowMs }?: {
        nowMs?: number | undefined;
    }) => Promise<{
        ok: boolean;
        error: string | undefined;
        entry?: undefined;
        entries?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        entry: import("../../security/credential-vault.js").RedactedCredentialEntry | null | undefined;
        entries: import("../../security/credential-vault.js").RedactedCredentialEntry[];
    }>;
    deleteCredentialEntryAsync: (entryId?: string, { nowMs }?: {
        nowMs?: number | undefined;
    }) => Promise<{
        ok: boolean;
        removed: boolean;
        entries: import("../../security/credential-vault.js").RedactedCredentialEntry[];
    }>;
    getCredentialEntryForServerAsync: ({ entryId, targetUrl }?: {
        entryId?: string | undefined;
        targetUrl?: string | undefined;
    }) => Promise<{
        ok: boolean;
        error: string;
        entry?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        entry: any;
    }>;
    saveScheduleDigestPayload: (raw?: any, nowIso?: string) => {
        version: number;
        updatedAt: string;
        slots: {
            [k: string]: {
                label: string;
                email: string;
                connected: boolean;
            };
        };
        upcomingEvents: any;
        dueTasks: any;
        examAlerts: any;
        weakTopics: any;
    };
    refreshScheduleDigestFromVaultAsync: ({ force, packId }?: {
        force?: boolean | undefined;
        packId?: string | undefined;
    }) => Promise<any>;
    listOutboxItems: ({ status, limit }?: {
        limit?: number | undefined;
        status?: string | undefined;
    }) => {
        id: any;
        kind: any;
        title: any;
        summary: any;
        threadId: any;
        jobId: any;
        routineId: any;
        contentPreview: any;
        artifacts: any[];
        status: any;
        priority: any;
        createdAt: any;
        readAt: any;
    }[];
    addOutboxItem: (rawItem?: any) => {
        id: string;
        kind: string;
        title: string;
        summary: string;
        threadId: string;
        jobId: string;
        routineId: string;
        sessionId: string;
        runId: string;
        url: string;
        contentPreview: string;
        artifacts: any;
        status: string;
        priority: string;
        createdAt: string;
        readAt: string | null;
    };
    markOutboxItemRead: (id: string) => {
        ok: boolean;
        id: string;
        status: string;
        readAt: string;
    };
    dismissOutboxItem: (id: string) => {
        ok: boolean;
        id: string;
        status: string;
    };
    clearOutbox: () => {
        ok: boolean;
        cleared: boolean;
    };
    listRoutines: () => {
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
    kgStore: {
        ensureSchema: () => void;
        ensureTigerIndex: () => import("../../data/tiger-graph.js").TigerTemporalGraphIndex;
        getSnapshotSeq: () => number;
        computeAndRecordSourceDiff: ({ sourceKind, sourceKey, stateObj, nowMs }?: Record<string, any>) => {
            changed: boolean;
            isNew: boolean;
            changedFields: string[];
            prevDigest: string;
            nextDigest: string;
        };
        upsertGraphUpdates: ({ entities, edges, episodes, runId, stepSeq, authorRole, stepEvidenceHash, selfAuthored, predictCalibrate, bypassPredictCalibrate, minNoveltyThreshold, existingMemoryText, nowMs, }?: Record<string, any>) => {
            entityUpserts: number;
            edgeUpserts: number;
            episodeUpserts: number;
            quarantinedAdded: number;
            escalationBlockedCount: number;
            predictCalibrateSkippedCount: number;
            snapshotSeq: number;
        };
        retireGraphFact: ({ entityKey, edgeId, validToMs }?: {
            entityKey?: string;
            edgeId?: string;
            validToMs?: number;
        }) => {
            ok: boolean;
            retiredEntities: number;
            retiredEdges: number;
            validToMs: number;
            snapshotSeq: number;
        };
        getEntityHistory: ({ entityKey, edgeId, limit }?: {
            entityKey?: string;
            edgeId?: string;
            limit?: number;
        }) => {
            entityVersions: any;
            edgeVersions: any;
        };
        updateEpisodeEmbedding: ({ episodeId, vec, vecKind, nowMs, }?: Record<string, any>) => {
            ok: boolean;
            error: string;
            episodeId?: undefined;
            vecKind?: undefined;
            vecDim?: undefined;
            snapshotSeq?: undefined;
        } | {
            error?: undefined;
            ok: boolean;
            episodeId: string;
            vecKind: string;
            vecDim: number;
            snapshotSeq: number;
        };
        indexEpisodicGistsAndFacts: ({ maxEpisodes, nowMs }?: {
            maxEpisodes?: number;
            nowMs?: number;
        }) => {
            episodesIndexed: any;
            factsIndexed: number;
            causalLinksIndexed: number;
            ok: boolean;
            snapshotSeq: number;
        };
        getEpisodeFactsAndLinks: ({ episodeId, includeQuarantined, limit }?: Record<string, any>) => {
            ok: boolean;
            error: string;
            quarantined?: undefined;
            episode?: undefined;
            facts?: undefined;
            outgoingLinks?: undefined;
            incomingLinks?: undefined;
        } | {
            ok: boolean;
            quarantined: boolean;
            error: string;
            episode?: undefined;
            facts?: undefined;
            outgoingLinks?: undefined;
            incomingLinks?: undefined;
        } | {
            quarantined?: undefined;
            error?: undefined;
            ok: boolean;
            episode: {
                id: any;
                title: any;
                summary: any;
                occurredAtMs: number;
                eventDateIso: any;
                durationMs: number;
                outcomeTag: any;
                metricValue: number | null;
                gistText: any;
                taintStatus: string;
            };
            facts: any;
            outgoingLinks: any;
            incomingLinks: any;
        };
        queryEpisodicTimelineSync: (opts?: Record<string, any>) => any;
        queryEpisodicTimeline: (opts?: Record<string, any>) => Promise<any>;
        queryRelevantGraphContext: (opts?: Record<string, any>) => {
            entities: any;
            edges: any;
            episodes: any[];
            contextText: string;
            temporalSpec: {
                hasFilter: boolean;
                mode: string;
                asOfMs: number;
                startMs: number;
                endMs: number | null;
                label: string;
                nowMs?: undefined;
            } | {
                hasFilter: boolean;
                mode: string;
                asOfMs: number;
                startMs: number;
                endMs: number | null;
                label: string;
                nowMs: number;
            };
            snapshotSeq: number;
            temporalComparison?: any;
            episodicTimeline?: any;
            vectorSearchStats: Record<string, any>;
        };
        compareGraphTimeWindows: ({ baselineWindow, targetWindow, query, topicScope, sourceKind, entityTypes, limit, nowMs, }?: Record<string, any>) => {
            snapshotSeq: number;
            baseline: {
                temporalSpec: {
                    hasFilter: boolean;
                    mode: string;
                    asOfMs: number;
                    startMs: number;
                    endMs: number | null;
                    label: string;
                    nowMs?: undefined;
                } | {
                    hasFilter: boolean;
                    mode: string;
                    asOfMs: number;
                    startMs: number;
                    endMs: number | null;
                    label: string;
                    nowMs: number;
                };
                episodeTotal: any;
                topEpisodes: any[];
                entities: any;
            };
            target: {
                temporalSpec: {
                    hasFilter: boolean;
                    mode: string;
                    asOfMs: number;
                    startMs: number;
                    endMs: number | null;
                    label: string;
                    nowMs?: undefined;
                } | {
                    hasFilter: boolean;
                    mode: string;
                    asOfMs: number;
                    startMs: number;
                    endMs: number | null;
                    label: string;
                    nowMs: number;
                };
                episodeTotal: any;
                topEpisodes: any[];
                entities: any;
            };
            spiked: any[];
            resolved: any[];
            persisted: any[];
            comparisonSummary: string;
        };
        listGraphSnapshot: (opts?: Record<string, any>) => {
            snapshotSeq: number;
            entities: any;
            edges: any;
            episodes: any;
            temporalSpec: {
                hasFilter: boolean;
                mode: string;
                asOfMs: number;
                startMs: number;
                endMs: number | null;
                label: string;
                nowMs?: undefined;
            } | {
                hasFilter: boolean;
                mode: string;
                asOfMs: number;
                startMs: number;
                endMs: number | null;
                label: string;
                nowMs: number;
            };
            stats: {
                entityCount: any;
                edgeCount: any;
                episodeCount: any;
                quarantinedCount: number;
                vectorizedCount: number;
                entityVersionCount: number;
                edgeVersionCount: number;
                tigerEdgeCount: number;
                factCount: number;
                causalLinkCount: number;
                bySource: Record<string, number>;
            };
        };
        iterateGraphSnapshot: (opts?: Record<string, any>) => {
            snapshotSeq: number;
            length: number;
            toArray(): any[];
            next(): IteratorResult<any, any>;
            reset(): void;
            kind: string;
            [Symbol.iterator](): /*elided*/ any;
        };
        resolveQuarantinedEpisode: ({ episodeId, action, endorsedBy, endorsementId, }?: {
            episodeId?: string;
            action?: string;
            endorsedBy?: string;
            endorsementId?: string;
        }) => {
            ok: boolean;
            error: string;
            tampered?: undefined;
            action?: undefined;
            episodeId?: undefined;
            taintStatus?: undefined;
            summary?: undefined;
            sourceKind?: undefined;
            trustRole?: undefined;
            provenanceHash?: undefined;
            endorsed?: undefined;
            endorsedBy?: undefined;
            endorsedAt?: undefined;
            snapshotSeq?: undefined;
            episode?: undefined;
        } | {
            ok: boolean;
            action: string;
            episodeId: string;
            snapshotSeq: number;
            tampered?: undefined;
            error?: undefined;
            taintStatus?: undefined;
            summary?: undefined;
            sourceKind?: undefined;
            trustRole?: undefined;
            provenanceHash?: undefined;
            endorsed?: undefined;
            endorsedBy?: undefined;
            endorsedAt?: undefined;
            episode?: undefined;
        } | {
            ok: boolean;
            tampered: boolean;
            error: string;
            action?: undefined;
            episodeId?: undefined;
            taintStatus?: undefined;
            summary?: undefined;
            sourceKind?: undefined;
            trustRole?: undefined;
            provenanceHash?: undefined;
            endorsed?: undefined;
            endorsedBy?: undefined;
            endorsedAt?: undefined;
            snapshotSeq?: undefined;
            episode?: undefined;
        } | {
            tampered?: undefined;
            error?: undefined;
            ok: boolean;
            action: string;
            episodeId: string;
            taintStatus: string;
            summary: any;
            sourceKind: any;
            trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            provenanceHash: string;
            endorsed: boolean;
            endorsedBy: string;
            endorsedAt: string;
            snapshotSeq: number;
            episode: {
                id: string;
                episodeId: string;
                taintStatus: string;
                trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
                provenanceHash: string;
                endorsed: boolean;
                endorsedBy: string;
                endorsedAt: string;
            };
        };
        projectMemorySummary: ({ existingMemory, maxChars }?: {
            existingMemory?: string;
            maxChars?: number;
        }) => string;
        pruneOldRecords: ({ maxSnapshots, maxEpisodes, maxEntities }?: {
            maxSnapshots?: number;
            maxEpisodes?: number;
            maxEntities?: number;
        }) => {
            ok: boolean;
            snapshotSeq: number;
        };
        runSleepMaintenance: ({ nowMs, existingMemory, maxActiveEpisodes, maxSnapshots, maxEntities, minUtility, halfLifeDays, gracePeriodDays, maxChars, }?: {
            nowMs?: number;
            existingMemory?: string;
            maxActiveEpisodes?: number;
            maxSnapshots?: number;
            maxEntities?: number;
            minUtility?: number;
            halfLifeDays?: number;
            gracePeriodDays?: number;
            maxChars?: number;
        }) => {
            ok: boolean;
            consolidatedMemory: string;
            lightMem: {
                summaryText: string;
                recentEvents: string[];
                temporalTrajectory: string[];
                behavioralRegularity: string[];
                includedCount: number;
                excludedQuarantinedCount: number;
            };
            forgottenCount: number;
            retainedCount: number;
            forgetIds: string[];
            snapshotSeq: number;
        };
    };
    docHistory: {
        ensureSchema: () => void;
        resetMemoryCache: () => void;
        commitDoc: ({ keyPath, docKey, content, source, reason, updatedAt, updateWorkspaceDocs, }?: {
            keyPath?: string;
            docKey?: string;
            content?: string;
            source?: string;
            reason?: string;
            updatedAt?: string;
            updateWorkspaceDocs?: boolean;
        }) => {
            ok: boolean;
            docKey: string;
            keyPath: string;
            version: number;
            rootId: string;
            hash61: string;
            deduplicated: boolean;
            updatedAt: string;
        };
        listVersions: (keyPath?: string) => any;
        listHistory: (keyPath?: string) => {
            ok: boolean;
            keyPath: string;
            versions: any;
            stats: {
                docCount: number;
                totalVersions: number;
            };
            docs?: undefined;
        } | {
            keyPath?: undefined;
            versions?: undefined;
            ok: boolean;
            docs: any;
            stats: {
                docCount: number;
                totalVersions: number;
            };
        };
        diffVersions: (keyPath?: string, fromVer?: string | number, toVer?: string | number) => {
            ok: boolean;
            error: string;
        } | {
            additions: number;
            deletions: number;
            rawDiff: string;
            error?: undefined;
            ok: boolean;
            keyPath: string;
            fromVersion: any;
            toVersion: any;
            fromHash61: any;
            toHash61: any;
        };
        getStats: () => {
            docCount: number;
            totalVersions: number;
        };
    };
    aeroSketch: {
        ensureSchema: () => void;
        resetMemoryCache: () => void;
        record: (rawObs?: {}, { streamKey, tsMs }?: {
            streamKey?: string | undefined;
            tsMs?: number | undefined;
        }) => {
            ok: boolean;
            recorded: number;
            stats: {
                streamKey: any;
                engine: any;
                dim: 6;
                totalSamples: any;
                tailSize: any;
                blockCount: any;
                minTsMs: any;
                maxTsMs: any;
            };
        };
        recordBatch: (observations?: any[], { streamKey }?: {
            streamKey?: string | undefined;
        }) => {
            ok: boolean;
            recorded: number;
            stats: {
                streamKey: any;
                engine: any;
                dim: 6;
                totalSamples: any;
                tailSize: any;
                blockCount: any;
                minTsMs: any;
                maxTsMs: any;
            };
        };
        mergeSnapshot: (snapshot?: any, { streamKey }?: {
            streamKey?: string | undefined;
        }) => {
            ok: boolean;
            mergedTailCount: any;
            mergedBlockCount: any;
            stats: {
                streamKey: any;
                engine: any;
                dim: 6;
                totalSamples: any;
                tailSize: any;
                blockCount: any;
                minTsMs: any;
                maxTsMs: any;
            };
        };
        query: ({ streamKey, fromMs, toMs, windowMs, comparePrevMs, }?: {
            streamKey?: string;
            fromMs?: number | null;
            toMs?: number | null;
            windowMs?: number | null;
            comparePrevMs?: number | null;
        }) => {
            streamKey: any;
            stats: {
                streamKey: any;
                engine: any;
                dim: 6;
                totalSamples: any;
                tailSize: any;
                blockCount: any;
                minTsMs: any;
                maxTsMs: any;
            };
            summary: {
                empty: boolean;
                sampleCount: number;
                means: {
                    [k: string]: number;
                };
                mins: {
                    [k: string]: number;
                };
                maxs: {
                    [k: string]: number;
                };
                stddevs: {
                    [k: string]: number;
                };
                pairs: {
                    queryHardness__retrievalLatencyMs?: undefined;
                    mistakeRate__queryHardness?: undefined;
                    mistakeRate__quotaPressure?: undefined;
                };
            } | {
                empty: boolean;
                sampleCount: number;
                means: {
                    [k: string]: number;
                };
                mins: {
                    [k: string]: number;
                };
                maxs: {
                    [k: string]: number;
                };
                stddevs: {
                    [k: string]: number;
                };
                pairs: {
                    queryHardness__retrievalLatencyMs: {
                        correlation: number;
                        slopeBPerA: number;
                        covariance: number;
                    };
                    mistakeRate__queryHardness: {
                        correlation: number;
                        slopeBPerA: number;
                        covariance: number;
                    };
                    mistakeRate__quotaPressure: {
                        correlation: number;
                        slopeBPerA: number;
                        covariance: number;
                    };
                };
            };
            previousSummary?: any;
            recentSamples: any;
        };
        listStreams: () => any;
    };
    cavIndex: {
        ensureSchema: () => void;
        resetMemoryCache: () => void;
        recordStandingRulesAndAudit: ({ rules, auditLog, nowMs }?: {
            rules?: any[] | null;
            auditLog?: any[] | null;
            nowMs?: number;
        }) => {
            changed: number;
        };
        recordTaintStatus: ({ workspaceId, taintState, episodes, nowMs, }?: {
            workspaceId?: string;
            taintState?: any;
            episodes?: any[] | null;
            nowMs?: number;
        }) => {
            changed: number;
        };
        syncFromLiveState: ({ threads, kgEpisodes, standingRules, standingAudit, workspaceId, workspaceTaint, nowMs, }?: {
            threads?: any[] | null;
            kgEpisodes?: any[] | null;
            standingRules?: any[] | null;
            standingAudit?: any[] | null;
            workspaceId?: string;
            workspaceTaint?: any;
            nowMs?: number;
        }) => {
            ok: boolean;
            changed: number;
        };
        removeEntry: (namespace: string, key: string, { nowIso }?: {
            nowIso?: string | undefined;
        }) => boolean;
        getMerkleState: () => {
            ok: boolean;
            rootHash: string;
            version: number;
            entryCount: any;
            namespaceRoots: Record<string, string>;
            updatedAtMs: number;
        };
        getProof: (namespace: string, key: string) => {
            ok: boolean;
            error: string;
            rootHash: string;
            namespace?: undefined;
            key?: undefined;
            version?: undefined;
            entryHash?: undefined;
            payload?: undefined;
            siblings?: undefined;
            namespaceRoot?: undefined;
            namespaceRoots?: undefined;
        } | {
            error?: undefined;
            ok: boolean;
            namespace: string;
            key: string;
            version: any;
            entryHash: any;
            payload: any;
            siblings: {
                position: 'left' | 'right';
                hash: string;
            }[];
            namespaceRoot: string;
            namespaceRoots: Record<string, string>;
            rootHash: string;
        };
        getDeltaSince: (sinceVersion?: number, { namespaces, limit, includeProofs }?: {
            namespaces?: string[] | null;
            limit?: number;
            includeProofs?: boolean;
        }) => {
            ok: boolean;
            sinceVersion: number;
            latestVersion: number;
            rootHash: string;
            namespaceRoots: Record<string, string>;
            entries: any;
        };
        applyRemoteDelta: (entries?: any[], { verifyProofs, expectedRemoteRoot }?: {
            verifyProofs?: boolean;
            expectedRemoteRoot?: string;
        }) => {
            rootHash: string;
            version: number;
            entryCount: any;
            namespaceRoots: Record<string, string>;
            updatedAtMs: number;
            ok: boolean;
            appliedCount: number;
            rejected: any[];
        };
        diffAgainstRemote: (remoteSummary?: any) => {
            inSync: boolean;
            localRoot: string;
            remoteRoot: string;
            differingNamespaces: string[];
            localSummary: {
                ok: boolean;
                rootHash: string;
                version: number;
                entryCount: any;
                namespaceRoots: Record<string, string>;
                updatedAtMs: number;
            };
        };
        verifyIntegrityAgainstLive: (liveInputs?: any) => {
            ok: boolean;
            valid: boolean;
            checkedCount: any;
            mismatches: any[];
            rootHash: string;
        };
    };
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
        threadId: any;
        message: any;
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
        status: string;
    };
    triggerFollowupById: (followupId: string) => Promise<any>;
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
    buildRoutineScheduleEnrichment: (readDigestFn?: (() => any) | null) => string;
    computeNextRoutineRunMs: typeof computeNextRoutineRunMs;
    getLastUserActivityMs: () => number;
    recordUserActivity: (nowMs?: number, _source?: string) => number;
    getPrewarmBriefRecord: () => any;
    getPrewarmedMorningBrief: (focusSlot?: string, { maxAgeMs, nowMs, packId }?: any) => {
        brief: any;
        warmedAtMs: number;
        ageMs: number;
        prewarmed: boolean;
        source: string;
        packId: string;
        focusSlot: string;
        verified: boolean;
    } | null;
    savePrewarmedMorningBrief: ({ brief, focusSlot, packId, warmedAtMs, source, }?: any) => {
        focusSlot: string;
        packId: string;
        warmedAtMs: number;
        source: string;
        verified: boolean;
        brief: any;
    } | null;
    getPrewarmState: (nowMs?: number) => {
        entries: import("../duet-core.js").PrewarmEvidenceEntry[];
        entriesByKey: {
            [k: string]: import("../duet-core.js").PrewarmEvidenceEntry;
        };
        stats: {
            lastRunAtMs: number;
            lastDecision: string;
            lastReason: string;
            budgetTier: string;
            warmedCount: number;
            lastAcquiredKeys: any;
            hits: number;
            cacheHits: number;
            misses: number;
            cacheMisses: number;
            briefHits: number;
            briefMisses: number;
            budgetSkipped: number;
        };
    };
    savePrewarmState: ({ entries, statsPatch }?: {
        entries?: any[];
        statsPatch?: Record<string, any>;
    }, nowMs?: number) => {
        entries: import("../duet-core.js").PrewarmEvidenceEntry[];
        stats: {
            lastRunAtMs: number;
            lastDecision: string;
            lastReason: string;
            budgetTier: string;
            warmedCount: number;
            lastAcquiredKeys: any;
            hits: number;
            cacheHits: number;
            misses: number;
            cacheMisses: number;
            briefHits: number;
            briefMisses: number;
            budgetSkipped: number;
        };
    };
    recordPrewarmCacheHit: (matchedKeys?: string[], kind?: string, nowMs?: number) => {
        entries: import("../duet-core.js").PrewarmEvidenceEntry[];
        stats: {
            lastRunAtMs: number;
            lastDecision: string;
            lastReason: string;
            budgetTier: string;
            warmedCount: number;
            lastAcquiredKeys: any;
            hits: number;
            cacheHits: number;
            misses: number;
            cacheMisses: number;
            briefHits: number;
            briefMisses: number;
            budgetSkipped: number;
        };
    };
    invalidatePrewarmCaches: (_reason?: string, nowMs?: number) => void;
    selectPrewarmedEvidence: ({ queryText, topicScope, nowMs, maxItems }?: any) => {
        matched: import("../duet-core.js").PrewarmEvidenceEntry[];
        matchedKeys: string[];
        briefMatch: boolean;
        briefAgeMs: number | null;
        summaryText: string;
    };
};
//# sourceMappingURL=edge-state.d.ts.map