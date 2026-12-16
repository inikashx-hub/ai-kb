/**
 * Pure, zero-dependency protocol, coordinate mapping, Privacy Mode,
 * and HTTP-fallback escalation helpers for Live Streamed Browser Take Control
 * and persistent container/Chromium execution.
 */
export declare const TAKEOVER_VIEWPORT_WIDTH = 1280;
export declare const TAKEOVER_VIEWPORT_HEIGHT = 760;
export declare const TAKEOVER_STREAM_DEFAULT_MAX_FPS = 12;
export declare const TAKEOVER_SESSION_IDLE_TTL_MS: number;
export declare const BROWSER_PROFILE_PRUNE_AGE_MS: number;
export interface TakeoverPointerCoords {
    x: number;
    y: number;
}
export interface PersistentBrowserSessionRecord {
    sessionId: string;
    workspaceId: string;
    runId: string;
    jobId: string;
    threadId: string;
    profileDir: string;
    handoffDownloadsDir: string;
    url: string;
    title: string;
    controller: 'agent' | 'human';
    privacyMode: boolean;
    reason: string;
    runner: string;
    interactiveElements: any[];
    createdAt: string;
    updatedAt: string;
    expiresAtMs: number;
}
export declare function normalizeCanvasPointerCoordinates({ clientX, clientY, rectLeft, rectTop, rectWidth, rectHeight, viewportWidth, viewportHeight, }?: {
    clientX?: number;
    clientY?: number;
    rectLeft?: number;
    rectTop?: number;
    rectWidth?: number;
    rectHeight?: number;
    viewportWidth?: number;
    viewportHeight?: number;
}): TakeoverPointerCoords;
export declare function isSensitiveBrowserField(meta?: Record<string, any>): boolean;
export declare function sanitizeTakeoverControlMessage(raw?: Record<string, any>): Record<string, any>;
export declare function buildHttpFallbackApprovalRequest({ approvalId, callId, args, reason, errorDetail, modelNodeId, jobId, runtime, }?: {
    approvalId?: string;
    callId?: string;
    args?: Record<string, any>;
    reason?: string;
    errorDetail?: string;
    modelNodeId?: string;
    jobId?: string;
    runtime?: string;
}): {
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
        url: string;
        reason: string;
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: {
            url?: undefined;
            allowHttpFallback: boolean;
        } | {
            url: string;
            allowHttpFallback: boolean;
        };
        inputSchema: {
            type: string;
            properties: {
                url: {
                    type: string;
                    description: string;
                };
                selector: {
                    type: string;
                    description: string;
                };
                maxChars: {
                    type: string;
                    description: string;
                };
                allowHttpFallback: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
        summary: string;
        jobId: string;
        runtime: string;
    };
};
export declare function normalizePersistentBrowserSessionRecord(row?: Record<string, any>): PersistentBrowserSessionRecord | null;
export declare function parseSseLines(raw: string): Array<Record<string, any>>;
//# sourceMappingURL=browser-stream.d.ts.map