import type { WorkspaceSlotDef } from "../studio/domain-packs.js";
export declare const WORKSPACE_SLOTS: WorkspaceSlotDef[];
export declare function sanitizeAccessToken(rawToken?: string): string;
export declare function resolveWorkspaceSlots(slotDefsOrPack?: any): WorkspaceSlotDef[];
export declare function extractTransientWorkspaceTokens(rawHeaderOrReq: any, slotDefs?: any): Record<string, string>;
export declare function mergeWorkspaceTokenMaps(transientTokens?: Record<string, any>, vaultedTokens?: Record<string, any>, slotDefs?: any): Record<string, string>;
/**
 * Pure runtime-agnostic Google Workspace 5-slot router, REST request builders,
 * Morning Brief & Schedule Digest builders, and Gemini Function Declarations.
 */
export declare const WORKSPACE_OAUTH_SCOPES: string[];
export declare const WORKSPACE_READ_TOOLS: Set<string>;
export declare const WORKSPACE_WRITE_TOOLS: Set<string>;
export declare const WORKSPACE_TOOL_NAMES: Set<string>;
export declare function isWorkspaceTool(name?: string): boolean;
export declare function isWorkspaceWriteTool(name?: string): boolean;
export declare function normalizeWorkspaceSlotId(rawSlot?: string, slotDefsOrPack?: any): string;
export declare function getDefaultFallbackSlot(slotDefsOrPack?: any): WorkspaceSlotDef;
export declare function getSlotConfig(slotId?: string, slotDefsOrPack?: any): WorkspaceSlotDef;
export declare function routeWorkspaceSlot({ slot, subject, topicScope, query, connectedSlots, slotDefs, }?: {
    slot?: string;
    subject?: string;
    topicScope?: string;
    query?: string;
    connectedSlots?: string[] | Record<string, any> | null;
    slotDefs?: any;
}): {
    slot: string;
    label: string;
    reason: string;
    connected: boolean;
};
export declare function buildCalendarListRequest({ timeMin, timeMax, maxResults, q, }?: {
    timeMin?: string;
    timeMax?: string;
    maxResults?: number;
    q?: string;
}): {
    method: string;
    url: string;
};
export declare function normalizeCalendarEventItem(item?: any, slot?: string, slotDefs?: any): {
    id: string;
    slot: string;
    summary: string;
    description: string;
    location: string;
    start: string;
    end: string;
    allDay: boolean;
    htmlLink: string;
    status: string;
};
export declare function normalizeCalendarListResponse(json?: any, slot?: string, slotDefs?: any): any;
export declare function buildCalendarCreateRequest({ summary, startIso, endIso, description, location, timeZone, }?: {
    summary?: string;
    startIso?: string;
    endIso?: string;
    description?: string;
    location?: string;
    timeZone?: string;
}): {
    method: string;
    url: string;
    body: {
        summary: string;
        description: string;
        location?: string | undefined;
        start: {
            dateTime: string;
            timeZone: string;
        };
        end: {
            dateTime: string;
            timeZone: string;
        };
    };
};
export declare function buildGmailSearchRequest({ q, maxResults, unreadOnly }?: {
    q?: string;
    maxResults?: number;
    unreadOnly?: boolean;
}): {
    method: string;
    url: string;
};
export declare function buildGmailMessageRequest(messageId?: string): {
    method: string;
    url: string;
};
export declare function classifyExamGmailMessage(msg?: any, alertKeywords?: string[] | null): {
    isExamAlert: boolean;
    matchedKeyword: string;
};
export declare function normalizeGmailMessageSummary(rawMsg?: any, slot?: string, { slotDefs, alertKeywords }?: {
    slotDefs?: any;
    alertKeywords?: string[] | null;
}): {
    isExamAlert: boolean;
    matchedKeyword: string;
    id: string;
    threadId: string;
    slot: string;
    subject: string;
    from: string;
    date: string;
    snippet: string;
    unread: any;
};
export declare function buildGmailSendOrDraftRequest({ mode, to, subject, body, }?: {
    mode?: string;
    to?: string;
    subject?: string;
    body?: string;
}): {
    method: string;
    url: string;
    body: {
        raw: string;
        message?: undefined;
    };
} | {
    method: string;
    url: string;
    body: {
        raw?: undefined;
        message: {
            raw: string;
        };
    };
};
export declare function buildDriveListRequest({ q, pageSize, folderId, markdownOnly, }?: {
    q?: string;
    pageSize?: number;
    folderId?: string;
    markdownOnly?: boolean;
}): {
    method: string;
    url: string;
};
export declare function buildDriveGetMetaRequest(fileId?: string): {
    method: string;
    url: string;
};
export declare function buildDriveListFoldersRequest({ q, pageSize }?: {
    q?: string;
    pageSize?: number;
}): {
    method: string;
    url: string;
};
export declare function buildDriveReadRequest(fileId?: string, mimeType?: string): {
    method: string;
    url: string;
};
export declare function buildDriveCreateNoteRequest({ name, content, mimeType, folderId, appProperties, }?: {
    name?: string;
    content?: string;
    mimeType?: string;
    folderId?: string;
    appProperties?: Record<string, string>;
}): {
    method: string;
    url: string;
    contentType: string;
    body: string;
};
export declare function buildDriveUpdateNoteRequest({ fileId, name, content, mimeType, appProperties, }?: {
    fileId?: string;
    name?: string;
    content?: string;
    mimeType?: string;
    appProperties?: Record<string, string>;
}): {
    method: string;
    url: string;
    contentType: string;
    body: string;
};
export declare function normalizeDriveFileItem(file?: any, slot?: string, slotDefs?: any): {
    id: string;
    slot: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId: string | undefined;
    size: number;
    webViewLink: string;
    parents: any;
    appProperties: Record<string, string> | undefined;
    canEdit: any;
    isAppCreated: boolean;
};
export declare function buildTasksListRequest({ tasklistId, showCompleted, maxResults, }?: {
    tasklistId?: string;
    showCompleted?: boolean;
    maxResults?: number;
}): {
    method: string;
    url: string;
};
export declare function buildTasksUpsertRequest({ tasklistId, taskId, title, notes, dueIso, status, }?: {
    tasklistId?: string;
    taskId?: string;
    title?: string;
    notes?: string;
    dueIso?: string;
    status?: string;
}): {
    method: string;
    url: string;
    body: {
        title?: string | undefined;
        notes?: string | undefined;
        due?: string | undefined;
        status: string;
    };
};
export declare function normalizeTaskItem(item?: any, slot?: string, slotDefs?: any): {
    id: string;
    slot: string;
    title: string;
    notes: string;
    due: string;
    status: string;
    updated: string;
};
export declare function buildMorningBriefPayload({ slotResults, weakTopics, recentMistakes, connectedSlotProfiles, slotDefs, pack, nowIso, }?: {
    slotResults?: Record<string, any>;
    weakTopics?: any[];
    recentMistakes?: any[];
    connectedSlotProfiles?: Record<string, any>;
    slotDefs?: any;
    pack?: any;
    nowIso?: string;
}): {
    generatedAt: string;
    packId: any;
    slotSummaries: Record<string, any>;
    calendarEvents: any[];
    alerts: any[];
    gmailMessages: any[];
    tasksDue: any[];
    weakTopics: any[];
    recentMistakes: any[];
    recommendedActions: any[];
};
export declare function buildScheduleDigest({ slotStates, morningBrief, slotDefs, pack, nowIso, }?: {
    slotStates?: Record<string, any>;
    morningBrief?: any;
    slotDefs?: any;
    pack?: any;
    nowIso?: string;
}): {
    version: number;
    packId: any;
    updatedAt: string;
    slots: Record<string, any>;
    upcomingEvents: any;
    dueTasks: any;
    examAlerts: any;
    weakTopics: any;
};
export declare function getWorkspaceToolDeclarations({ includeWrites, slotDefs }?: {
    includeWrites?: boolean;
    slotDefs?: any;
}): {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            subject: {
                type: string;
                description: string;
            };
            timeMin: {
                type: string;
                description: string;
            };
            timeMax: {
                type: string;
                description: string;
            };
            q: {
                type: string;
                description: string;
            };
            maxResults: {
                type: string;
                description: string;
            };
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            body?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required?: undefined;
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            summary: {
                type: string;
                description: string;
            };
            startIso: {
                type: string;
                description: string;
            };
            endIso: {
                type: string;
                description: string;
            };
            description: {
                type: string;
                description: string;
            };
            location: {
                type: string;
                description: string;
            };
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            q: {
                type: string;
                description: string;
            };
            unreadOnly: {
                type: string;
                description: string;
            };
            maxResults: {
                type: string;
                description: string;
            };
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required?: undefined;
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            to: {
                type: string;
                description: string;
            };
            subject: {
                type: string;
                description: string;
            };
            body: {
                type: string;
                description: string;
            };
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            q: {
                type: string;
                description: string;
            };
            pageSize: {
                type: string;
                description: string;
            };
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required?: undefined;
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            fileId: {
                type: string;
                description: string;
            };
            mimeType: {
                type: string;
                description: string;
            };
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            name: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                description: string;
            };
            fileId?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            fileId: {
                type: string;
                description: string;
            };
            name: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                description: string;
            };
            showCompleted?: undefined;
            maxResults?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            showCompleted: {
                type: string;
                description: string;
            };
            maxResults: {
                type: string;
                description: string;
            };
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot?: undefined;
        };
        required?: undefined;
    } | {
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            slot: {
                type: string;
                enum: string[];
                description: string;
            };
            taskId: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            notes: {
                type: string;
                description: string;
            };
            dueIso: {
                type: string;
                description: string;
            };
            status: {
                type: string;
                enum: string[];
                description: string;
            };
            focusSlot?: undefined;
        };
        required: string[];
    } | {
        required?: undefined;
        type: string;
        properties: {
            timeMin?: undefined;
            timeMax?: undefined;
            summary?: undefined;
            startIso?: undefined;
            endIso?: undefined;
            description?: undefined;
            location?: undefined;
            unreadOnly?: undefined;
            to?: undefined;
            subject?: undefined;
            body?: undefined;
            q?: undefined;
            pageSize?: undefined;
            mimeType?: undefined;
            fileId?: undefined;
            name?: undefined;
            content?: undefined;
            showCompleted?: undefined;
            maxResults?: undefined;
            slot?: undefined;
            taskId?: undefined;
            title?: undefined;
            notes?: undefined;
            dueIso?: undefined;
            status?: undefined;
            focusSlot: {
                type: string;
                enum: string[];
                description: string;
            };
        };
    };
}[];
export declare function getWorkspaceToolSchema(toolName?: string, { slotDefs }?: {
    slotDefs?: any;
}): {
    type: string;
    properties: {};
    required?: undefined;
} | {
    type: string;
    properties: Record<string, any>;
    required: any[];
};
export declare function buildWorkspaceWriteApprovalRequest({ approvalId, callId, toolName, args, slot, subject, topicScope, modelNodeId, jobId, runtime, slotDefs, }?: any): {
    kind: string;
    approvalCategory: string;
    question: string;
    detail: string;
    options: string[];
    modelNodeId: string;
    resolvedAnswer: string;
    pendingToolAction: {
        approvalId: string;
        callId: string;
        category: string;
        slot: string;
        slotLabel: string;
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: Record<string, any>;
        inputSchema: {
            type: string;
            properties: {};
            required?: undefined;
        } | {
            type: string;
            properties: Record<string, any>;
            required: any[];
        };
        summary: string;
        jobId: string;
        runtime: string;
    };
};
export declare function formatWorkspaceToolResultAsCitation({ slot, toolName, title, textSummary, url, existingSources, slotDefs, }?: any): {
    citeKey: any;
    addedSources: any[];
    allSources: any[];
};
export declare function googleFetchJsonOrText({ url, method, token, body, contentType, fetchFn, signal, }: {
    url: string;
    method?: string;
    token?: string;
    body?: any;
    contentType?: string;
    fetchFn?: typeof globalThis.fetch;
    signal?: AbortSignal | null;
}): Promise<any>;
export declare function executeWorkspaceProxyAction({ action, slot, subject, topicScope, args, tokensMap, confirmed, slotDefs, alertKeywords, fetchFn, signal, }?: any): Promise<{
    ok: boolean;
    slot: string;
    slotLabel: string;
    events: any;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    event: {
        id: string;
        slot: string;
        summary: string;
        description: string;
        location: string;
        start: string;
        end: string;
        allDay: boolean;
        htmlLink: string;
        status: string;
    };
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    messages: ({
        isExamAlert: boolean;
        matchedKeyword: string;
        id: string;
        threadId: string;
        slot: string;
        subject: string;
        from: string;
        date: string;
        snippet: string;
        unread: any;
    } | null)[];
    skippedCount: number;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    draftId: any;
    messageId: any;
    draftOnly?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    draftOnly: boolean;
    draftId: any;
    messageId: any;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    messageId: any;
    threadId: any;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    files: any;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    folders: any;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    file: {
        id: string;
        slot: string;
        name: string;
        mimeType: string;
        modifiedTime: string;
        headRevisionId: string | undefined;
        size: number;
        webViewLink: string;
        parents: any;
        appProperties: Record<string, string> | undefined;
        canEdit: any;
        isAppCreated: boolean;
    };
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    fileId: any;
    content: string;
    tasks?: undefined;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    tasks: any;
    task?: undefined;
} | {
    events?: undefined;
    event?: undefined;
    messages?: undefined;
    skippedCount?: undefined;
    draftOnly?: undefined;
    draftId?: undefined;
    messageId?: undefined;
    threadId?: undefined;
    files?: undefined;
    folders?: undefined;
    file?: undefined;
    fileId?: undefined;
    content?: undefined;
    tasks?: undefined;
    ok: boolean;
    slot: string;
    slotLabel: string;
    task: {
        id: string;
        slot: string;
        title: string;
        notes: string;
        due: string;
        status: string;
        updated: string;
    };
}>;
export declare function executeMorningBriefSync({ tokensMap, focusSlot, weakTopics, recentMistakes, connectedSlotProfiles, slotDefs, pack, fetchFn, signal, }?: any): Promise<{
    generatedAt: string;
    packId: any;
    slotSummaries: Record<string, any>;
    calendarEvents: any[];
    alerts: any[];
    gmailMessages: any[];
    tasksDue: any[];
    weakTopics: any[];
    recentMistakes: any[];
    recommendedActions: any[];
} | {
    generatedAt: string;
    packId: any;
    slotSummaries: Record<string, any>;
    calendarEvents: any[];
    alerts: any[];
    gmailMessages: any[];
    tasksDue: any[];
    weakTopics: any[];
    recentMistakes: any[];
    recommendedActions: any[];
    authExpiredSlots: string[];
}>;
export declare function executeWorkspaceTool({ toolName, args, tokensMap, topicScope, citedSources, confirmed, getWeakRadar, getCachedMorningBrief, onMorningBriefSynced, slotDefs, pack, fetchFn, signal, }?: any): Promise<{
    toolResult: any;
    addedSources: any[];
    allSources: any[];
    summary: string;
    layerLabel: string;
    durationMs: number;
} | {
    toolResult: {
        error: string;
        status?: number | undefined;
        slot?: string | undefined;
        authExpired?: boolean | undefined;
    };
    addedSources: never[];
    allSources: any;
    summary: string;
    layerLabel: string;
    durationMs: number;
}>;
//# sourceMappingURL=workspace-core.d.ts.map