/**
 * Project Unified Library Hub, workspace backup snapshots, cloud sync merge,
 * Cloudflare Edge API endpoint resolution, reminders, and notifications.
 */
export declare const WORKSPACE_BACKUP_SCHEMA = "ai-kb-project-backup-v1";
export declare const LIBRARY_FILTER_GROUPS: string[];
export declare const LIBRARY_ORIGIN_META: Record<string, {
    key: string;
    label: string;
    tagClass: string;
}>;
export declare function classifyLibraryStorageOrigin({ url, b2Url, relPath, storage, originHint, urls, }?: {
    url?: string;
    b2Url?: string;
    relPath?: string;
    storage?: string;
    originHint?: string;
    urls?: string[];
}): string;
export declare function normalizeCustomLibraryNote(rawNote: any, fallbackIso?: string): {
    id: string;
    title: string;
    subject: string;
    content: string;
    createdAt: string;
    updatedAt: string;
} | null;
interface MemoryTombstone {
    id: string;
    text: string;
    discardedAt: string;
}
export declare function buildWorkspaceBackupSnapshot({ threads, activeThreadId, instructions, instructionsUpdatedAt, projectMemory, pinnedIds, customArtifacts, artifactStates, btwEphemeral, roleRouting, edgeRelayUrl, customLibraryNotes, memoryEntries, memoryTombstones, discardedMemoryIds, outboxItems, followups, companionNode, exportedAt, }?: any): {
    schema: string;
    version: number;
    exportedAt: string;
    btwEphemeral: boolean;
    roleRouting: Record<string, any>;
    edgeRelayUrl: string;
    instructions: string;
    instructionsUpdatedAt?: string | undefined;
    projectMemory: string;
    memoryEntries: any[];
    memoryTombstones?: MemoryTombstone[] | undefined;
    discardedMemoryIds?: string[] | undefined;
    pinnedIds: string[];
    activeThreadId: any;
    threads: any[];
    customArtifacts: {
        id: string;
        title: string;
        type: string;
        artifactKey?: string | undefined;
        version: number;
        sourceLabel: string;
        createdAt: string;
        content: string;
    }[];
    artifactStates?: Record<string, unknown> | undefined;
    customLibraryNotes: ({
        id: string;
        title: string;
        subject: string;
        content: string;
        createdAt: string;
        updatedAt: string;
    } | null)[];
    outboxItems: any[];
    followups: any[];
    companionNode: Record<string, unknown> | null;
};
export declare function parseWorkspaceBackupSnapshot(rawInput: any): {
    ok: boolean;
    error: string;
    data?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    data: {
        schema: string;
        version: number;
        exportedAt: string;
        btwEphemeral: boolean;
        roleRouting: Record<string, any> | null;
        edgeRelayUrl: string;
        instructions: any;
        instructionsUpdatedAt?: any;
        projectMemory: any;
        memoryEntries: any[];
        memoryTombstones?: MemoryTombstone[] | undefined;
        discardedMemoryIds?: string[] | undefined;
        outboxItems: any;
        followups: any;
        companionNode: Record<string, unknown> | null;
        pinnedIds: unknown[] | null;
        activeThreadId: any;
        threads: any[];
        customArtifacts: any;
        artifactStates?: Record<string, unknown> | undefined;
        customLibraryNotes: any;
    };
};
export declare function buildUnifiedLibraryCatalog({ builtInPinned, topics, packs, semanticClusters, sidxShards, audioTracks, artifacts, mcpResources, customNotes, b2BaseUrl, }?: {
    builtInPinned?: any[];
    topics?: any[];
    packs?: any[];
    semanticClusters?: any[];
    sidxShards?: any[];
    audioTracks?: any[];
    artifacts?: any[];
    mcpResources?: any[];
    customNotes?: any[];
    b2BaseUrl?: string;
}): any[];
export declare function filterUnifiedLibrary(items?: any[], { filterGroup, origin, query }?: {
    filterGroup?: string;
    origin?: string;
    query?: string;
}): any[];
export declare function formatLibraryOriginStats(items?: any[]): Record<string, number>;
export declare function isWorkersDevOrigin(originOrUrl?: string): boolean;
export declare function resolveEdgeApiEndpoints(rawRelayUrl?: string, locationOrigin?: string): {
    origin: string;
    wsOrigin: string;
    autoDetected: boolean;
    healthUrl: string;
    stateUrl: string;
    syncUrl: string;
    wsTicketUrl: string;
    wsUrl: (ticket: string, clientId?: string) => string;
    pinThreadUrl: (threadId: string) => string;
    notificationsReadUrl: string;
    remindersUrl: string;
    reminderDeleteUrl: (reminderId: string) => string;
    sharesUrl: string;
    shareDeleteUrl: (token: string) => string;
    vaultSnapshotUrl: string;
    vaultNotesUrl: string;
    vaultTracksUrl: string;
    mcpConnectorsUrl: string;
    mcpRefreshUrl: (id: string) => string;
    mcpToggleUrl: (id: string) => string;
    mcpDeleteUrl: (id: string) => string;
    mcpAttestUrl: (id: string) => string;
    mcpExtensionPolicyUrl: (id: string) => string;
    mcpTasksUrl: (id?: string) => string;
    mcpCancelTaskUrl: (taskId: string) => string;
    mcpReadResourceUrl: string;
    mcpEcosystemUrl: string;
    mcpRoutingConfigUrl: string;
    mcpRoutingSimulateUrl: string;
    mcpPoolUrl: (id?: string) => string;
    mcpReconnectUrl: (id: string) => string;
    mcpPoolResetUrl: string;
    jobResolveToolUrl: (jobId: string) => string;
    jobsUrl: string;
    quotaUrl: string;
    outboxUrl: string;
    outboxItemUrl: (id: string) => string;
    followupsUrl: string;
    followupItemUrl: (id: string) => string;
    standingRulesUrl: string;
    standingRuleItemUrl: (id: string) => string;
    standingRulesEvaluateUrl: string;
    chatsUrl: string;
    chatOrganizeUrl: string;
    chatSearchUrl: string;
    chatEmbedUrl: string;
    chatItemUrl: (id: string) => string;
    nodeStatusUrl: string;
    nodePairUrl: string;
    nodeRenewUrl: string;
    nodeRevokeUrl: string;
    routineRunsUrl: (id: string) => string;
    routineRunItemUrl: (id: string, runId: string) => string;
    knowledgeGraphUrl: string;
    knowledgeGraphQueryUrl: string;
    knowledgeGraphCompareUrl: string;
    knowledgeGraphHistoryUrl: string;
    knowledgeGraphResolveUrl: string;
    knowledgeGraphConsolidateUrl: string;
    indexMvccUrl: string;
    indexMvccConsolidateUrl: string;
    indexMvccDeltaUrl: string;
} | null;
export declare function mergeCloudAndLocalWorkspaceState(localState?: any, cloudState?: any): {
    threads: any[];
    activeThreadId: any;
    pinnedIds: string[];
    customNotes: any[];
    projectMemory: string;
    memoryEntries: any[];
    memoryTombstones?: MemoryTombstone[] | undefined;
    discardedMemoryIds?: string[] | undefined;
    outboxItems: any[];
    followups: any[];
    companionNode: Record<string, unknown> | null;
    instructions: string;
    instructionsUpdatedAt?: string | undefined;
    roleRouting: Record<string, any> | null;
    btwEphemeral: any;
};
export declare function parseReminderPresetMs(presetKey?: string, nowMs?: number): {
    delayMs: number;
    fireAtMs: number;
    label: string;
    valid?: undefined;
} | {
    delayMs: number;
    fireAtMs: number;
    label: string;
    valid: boolean;
};
export declare function sortNotificationsNewestFirst(list?: any[]): any[];
export declare function formatNotificationTimeLabel(isoStr?: string, nowMs?: number): string;
export declare function validateEdgeRelayTargetUrl(rawUrl?: string, opts?: {
    allowedOrigins?: string[];
}): {
    ok: boolean;
    error: string;
    url?: undefined;
    origin?: undefined;
    pathname?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    url: string;
    origin: string;
    pathname: string;
};
export {};
//# sourceMappingURL=library-edge.d.ts.map