/**
 * Shared Context Store (SCS) — Pointers, Content-Addressed Deduplication & Poll Deltas
 * (Step 6: arXiv:2601.11595 — Jayanti & Han, Context-Aware Multi-Agent Collaboration)
 *
 * Writes verbose MCP tool outputs, async task polling snapshots (`tasks/get`),
 * and multi-agent intermediate artifacts once into a content-addressed store,
 * returning compact `scs://<workspace>/<scope>/<key>@v<rev>` pointers and
 * incremental deltas to the LLM context instead of repeating blobs.
 *
 * Pure zero-dependency TypeScript (works identically in Node, Workers, and Browsers).
 */
export interface ScsListItem {
    uri: string;
    versionedUri: string;
    scope: ScsScope;
    entryKey: string;
    revision: number;
    revisionCount: number;
    sha256: string;
    bytes: number;
    status: string;
    toolName: string;
    connectorId: string;
    taskId: string;
    authorRole: string;
    quarantined: boolean;
    varHandle: string;
    hitCount: number;
    pollCount: number;
    unchangedPollCount: number;
    summary: string;
    updatedAt: string;
}
export declare const SCS_VERSION = 1;
export declare const SCS_TOOL_NAME = "scs_read";
export declare const DEFAULT_SCS_MAX_ENTRIES = 128;
export declare const DEFAULT_SCS_MAX_REVISIONS_PER_KEY = 6;
export declare const DEFAULT_SCS_POLL_THRESHOLD_BYTES = 384;
export declare const DEFAULT_SCS_TOOL_THRESHOLD_BYTES = 1200;
export declare const DEFAULT_SCS_MAX_PAYLOAD_CHARS = 240000;
export declare const DEFAULT_SCS_READ_MAX_CHARS = 12000;
export declare const SCS_READ_TOOL_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            uri: {
                type: string;
                description: string;
            };
            jsonPath: {
                type: string;
                description: string;
            };
            startLine: {
                type: string;
                description: string;
            };
            endLine: {
                type: string;
                description: string;
            };
            fromRevision: {
                type: string;
                description: string;
            };
            offsetChars: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export type ScsScope = 'task_poll' | 'mcp_tool' | 'multi_agent' | 'duet' | 'resource' | 'context';
export interface ScsDeltaSummary {
    unchanged: boolean;
    previousRevision: number | null;
    currentRevision: number;
    previousSha256: string;
    currentSha256: string;
    kind: 'initial' | 'unchanged' | 'json_diff' | 'text_diff';
    addedKeys: string[];
    changedKeys: string[];
    removedKeys: string[];
    changedFieldsPreview: Record<string, unknown>;
    addedLinesCount: number;
    removedLinesCount: number;
    summary: string;
}
export interface ScsPointerRef {
    uri: string;
    versionedUri: string;
    workspaceId: string;
    scope: ScsScope;
    entryKey: string;
    revision: number;
    sha256: string;
    bytes: number;
    pointerBytes: number;
    unchanged: boolean;
    dedupHit: boolean;
    summary: string;
    status?: string;
    toolName?: string;
    connectorId?: string;
    taskId?: string;
    authorRole?: string;
    quarantined: boolean;
    varHandle?: string;
    delta: ScsDeltaSummary;
}
export interface ScsRevisionRecord {
    revision: number;
    sha256: string;
    bytes: number;
    serialized: string;
    summary: string;
    status: string;
    pollNumber: number | null;
    createdAt: string;
}
export interface ScsEntryRecord {
    entryKey: string;
    scope: ScsScope;
    workspaceId: string;
    uri: string;
    latestRevision: number;
    latestSha256: string;
    latestBytes: number;
    status: string;
    toolName: string;
    connectorId: string;
    taskId: string;
    authorRole: string;
    origin: string;
    quarantined: boolean;
    varHandle: string;
    confidentiality: string;
    integrity: string;
    tags: string[];
    hitCount: number;
    pollCount: number;
    unchangedPollCount: number;
    createdAt: string;
    updatedAt: string;
    revisions: ScsRevisionRecord[];
}
export interface ScsStats {
    entriesCount: number;
    totalRevisions: number;
    writesCount: number;
    dedupHits: number;
    pollPayloadsOffloaded: number;
    pollDeltaHits: number;
    pollUnchangedHits: number;
    readsCount: number;
    totalOriginalBytes: number;
    totalPointerBytes: number;
    bytesSaved: number;
    tokensSavedEst: number;
    savedPct: number;
}
export interface ScsSnapshot {
    version: number;
    workspaceId: string;
    entries: Record<string, ScsEntryRecord>;
    order: string[];
    stats: ScsStats;
}
export declare function isScsUri(uri?: string): boolean;
export declare function buildScsUri({ workspaceId, scope, entryKey, revision, }?: {
    workspaceId?: string;
    scope?: string;
    entryKey?: string;
    revision?: number | null;
}): string;
export declare function parseScsUri(rawUri?: string): {
    ok: boolean;
    uri: string;
    baseUri: string;
    workspaceId: string;
    scope: ScsScope;
    entryKey: string;
    revision: number | null;
    error?: string;
};
export declare function computeScsPayloadDelta(prevSerialized: string | null, nextSerialized: string, prevSha256: string | null, nextSha256: string, prevRevision: number | null, currentRevision: number): ScsDeltaSummary;
export declare function formatScsPointerMarker(pointer: ScsPointerRef): string;
export declare function createSharedContextStore({ workspaceId, maxEntries, maxRevisionsPerKey, initialSnapshot, onMutate, }?: {
    workspaceId?: string;
    maxEntries?: number;
    maxRevisionsPerKey?: number;
    initialSnapshot?: ScsSnapshot | null;
    onMutate?: ((snapshot: ScsSnapshot) => void) | null;
}): {
    workspaceId: string;
    write: (rawKey: string, payload: unknown, meta?: {
        scope?: ScsScope | string;
        status?: string;
        pollNumber?: number | null;
        toolName?: string;
        connectorId?: string;
        taskId?: string;
        authorRole?: string;
        origin?: string;
        quarantined?: boolean;
        varHandle?: string;
        confidentiality?: string;
        integrity?: string;
        tags?: string[];
    }) => {
        pointer: ScsPointerRef;
        entry: ScsEntryRecord;
        delta: ScsDeltaSummary;
        unchanged: boolean;
        dedupHit: boolean;
        bytesOriginal: number;
        bytesPointer: number;
        bytesSaved: number;
        tokensSavedEst: number;
    };
    read: (uriOrKey: string, opts?: {
        jsonPath?: string;
        startLine?: number;
        endLine?: number;
        fromRevision?: number;
        offsetChars?: number;
        maxChars?: number;
        allowQuarantined?: boolean;
    }) => {
        ok: boolean;
        error: string;
        blocked?: undefined;
        quarantined?: undefined;
        varHandle?: undefined;
        uri?: undefined;
    } | {
        ok: boolean;
        blocked: boolean;
        quarantined: boolean;
        uri: string;
        varHandle: string;
        error: string;
    } | {
        blocked?: undefined;
        quarantined?: undefined;
        varHandle?: undefined;
        ok: boolean;
        uri: string;
        error: string | undefined;
    } | {
        blocked?: undefined;
        quarantined?: undefined;
        varHandle?: undefined;
        error?: undefined;
        ok: boolean;
        uri: string;
        versionedUri: string;
        revision: number;
        latestRevision: number;
        sha256: string;
        status: string;
        mode: string;
        totalBytes: number;
        returnedChars: number;
        truncated: boolean;
        content: string;
        value?: {} | null | undefined;
        delta?: ScsDeltaSummary | undefined;
    };
    offloadPollUpdate: ({ taskId, connectorId, connectorName, toolName, status, pollNumber, statusMessage, payload, thresholdBytes, }: {
        taskId: string;
        connectorId?: string;
        connectorName?: string;
        toolName?: string;
        status?: string;
        pollNumber?: number;
        statusMessage?: string;
        payload?: unknown;
        thresholdBytes?: number;
    }) => {
        pointer: ScsPointerRef;
        entry: ScsEntryRecord;
        delta: ScsDeltaSummary;
        unchanged: boolean;
        dedupHit: boolean;
        bytesOriginal: number;
        bytesPointer: number;
        bytesSaved: number;
        tokensSavedEst: number;
        offloaded: boolean;
        marker: string;
        compactStatusMessage: string;
    };
    offloadToolPayload: ({ scope, entryKey, toolName, connectorId, origin, payload, thresholdBytes, quarantined, varHandle, authorRole, forceOffload, }: {
        scope?: ScsScope;
        entryKey: string;
        toolName?: string;
        connectorId?: string;
        origin?: string;
        payload: unknown;
        thresholdBytes?: number;
        quarantined?: boolean;
        varHandle?: string;
        authorRole?: string;
        forceOffload?: boolean;
    }) => {
        pointer: ScsPointerRef;
        entry: ScsEntryRecord;
        delta: ScsDeltaSummary;
        unchanged: boolean;
        dedupHit: boolean;
        bytesOriginal: number;
        bytesPointer: number;
        bytesSaved: number;
        tokensSavedEst: number;
        offloaded: boolean;
        marker: string;
    };
    list: ({ scope, limit }?: {
        scope?: string;
        limit?: number;
    }) => ScsListItem[];
    buildManifest: ({ scope, maxItems, maxChars, }?: {
        scope?: string;
        maxItems?: number;
        maxChars?: number;
    }) => string;
    clear: (scope?: string) => {
        ok: boolean;
        removed: number;
    };
    getStats: () => ScsStats;
    exportSnapshot: () => ScsSnapshot;
};
export type SharedContextStore = ReturnType<typeof createSharedContextStore>;
//# sourceMappingURL=mcp-shared-context.d.ts.map