/**
 * Pure headless web runner utilities, strict SSRF validator, HTML-to-Markdown
 * & interactive DOM locator extractor, [W#] citations, and structured Execution Trace.
 */
export declare const WEB_INTERACTIVE_TOOLS: Set<string>;
export declare const WEB_CREDENTIAL_TOOLS: Set<string>;
export declare const WEB_RUNNER_TOOL_NAMES: Set<string>;
export declare const TRACE_STEP_KINDS: Set<string>;
export interface PublicWebUrlValidation {
    ok: boolean;
    error?: string;
    url?: string;
    origin?: string;
    hostname?: string;
}
export interface AxInteractiveElement {
    somId: number;
    backendNodeId: number;
    frameId: string;
    role: string;
    tag: string;
    type: string;
    label: string;
    valuePreview?: string;
    selector: string;
}
export declare function isWebRunnerTool(name?: string): boolean;
export declare function isWebInteractiveTool(name?: string): boolean;
export declare function isWebCredentialTool(name?: string): boolean;
export declare function validatePublicWebUrl(rawUrl?: string, { allowLoopbackForTest }?: {
    allowLoopbackForTest?: boolean | undefined;
}): PublicWebUrlValidation;
export declare function extractReadableHtmlDocument(rawHtml?: string, baseUrl?: string, maxChars?: number): {
    title: string;
    textMarkdown: string;
    headings: {
        level: number;
        text: string;
    }[];
    links: {
        url: string;
        text: string;
    }[];
    interactiveElements: {
        tag: string;
        type: string;
        selector: string;
        label: string;
    }[];
    tables: import("../mcp/web-search-layout.js").ExtractedTable[];
    layoutGraph: import("../mcp/web-search-layout.js").SymbolicLayoutGraph;
    layoutGraphSummary: import("../mcp/web-search-layout.js").LayoutGraphSummary;
    colpaliPatches: import("../mcp/web-search-layout.js").ColPaliPagePatch[];
    pageCount: number;
    publishedDate?: string | undefined;
};
export declare const INTERACTIVE_AX_ROLES: Set<string>;
export declare function extractAxTreeInteractiveElements(axNodes?: any[], { maxElements }?: {
    maxElements?: number;
}): {
    elements: AxInteractiveElement[];
    bySomId: Map<number, AxInteractiveElement>;
};
export declare function computeQuadCenterPoint(quad?: number[]): {
    x: number;
    y: number;
    width: number;
    height: number;
} | null;
export declare function resolveKeyDescriptor(rawKey?: string): {
    key: string;
    code: string;
    windowsVirtualKeyCode: number;
    text?: string;
} | null;
export declare function resolveInteractiveTargetSpec(args?: Record<string, any>, elements?: any[]): {
    somId: number;
    backendNodeId: number;
    selector: string;
};
export declare function detectLoginOr2faWall({ url, title, textMarkdown, interactiveElements, }?: {
    url?: string;
    title?: string;
    textMarkdown?: string;
    interactiveElements?: any[];
}): {
    detected: boolean;
    reason: string;
};
export declare function getWebRunnerToolDeclarations({ includeInteractive }?: {
    includeInteractive?: boolean;
}): {
    name: string;
    description: string;
    parameters: {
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
            sessionId: {
                type: string;
                description: string;
            };
            keepSession: {
                type: string;
                description: string;
            };
            bypassShadowCache: {
                type: string;
                description: string;
            };
            action?: undefined;
            somId?: undefined;
            backendNodeId?: undefined;
            x?: undefined;
            y?: undefined;
            key?: undefined;
            deltaX?: undefined;
            deltaY?: undefined;
            value?: undefined;
            submitConfirm?: undefined;
            entryId?: undefined;
            fieldTypes?: undefined;
            usernameSelector?: undefined;
            passwordSelector?: undefined;
            totpSelector?: undefined;
            submitAfterFill?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            maxChars?: undefined;
            keepSession?: undefined;
            bypassShadowCache?: undefined;
            url: {
                type: string;
                description: string;
            };
            action: {
                type: string;
                enum: string[];
                description: string;
            };
            selector: {
                type: string;
                description: string;
            };
            somId: {
                type: string;
                description: string;
            };
            backendNodeId: {
                type: string;
                description: string;
            };
            x: {
                type: string;
                description: string;
            };
            y: {
                type: string;
                description: string;
            };
            key: {
                type: string;
                description: string;
            };
            deltaX: {
                type: string;
                description: string;
            };
            deltaY: {
                type: string;
                description: string;
            };
            sessionId: {
                type: string;
                description: string;
            };
            value: {
                type: string;
                description: string;
            };
            submitConfirm: {
                type: string;
                description: string;
            };
            entryId?: undefined;
            fieldTypes?: undefined;
            usernameSelector?: undefined;
            passwordSelector?: undefined;
            totpSelector?: undefined;
            submitAfterFill?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            maxChars?: undefined;
            keepSession?: undefined;
            bypassShadowCache?: undefined;
            action?: undefined;
            selector?: undefined;
            somId?: undefined;
            backendNodeId?: undefined;
            x?: undefined;
            y?: undefined;
            key?: undefined;
            deltaX?: undefined;
            deltaY?: undefined;
            value?: undefined;
            submitConfirm?: undefined;
            url: {
                type: string;
                description: string;
            };
            sessionId: {
                type: string;
                description: string;
            };
            entryId: {
                type: string;
                description: string;
            };
            fieldTypes: {
                type: string;
                items: {
                    type: string;
                    enum: string[];
                };
                description: string;
            };
            usernameSelector: {
                type: string;
                description: string;
            };
            passwordSelector: {
                type: string;
                description: string;
            };
            totpSelector: {
                type: string;
                description: string;
            };
            submitAfterFill: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
}[];
export declare function getWebRunnerToolSchema(toolName?: string): {
    type: string;
    properties: {};
    required?: undefined;
} | {
    type: string;
    properties: Record<string, any>;
    required: string[];
};
export declare function buildWebInteractiveApprovalRequest({ approvalId, callId, args, modelNodeId, jobId, runtime, previewImage, }?: {
    approvalId?: string;
    callId?: string;
    args?: Record<string, any>;
    modelNodeId?: string;
    jobId?: string;
    runtime?: string;
    previewImage?: string;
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
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: {
            [x: string]: any;
        };
        inputSchema: {
            type: string;
            properties: {};
            required?: undefined;
        } | {
            type: string;
            properties: Record<string, any>;
            required: string[];
        };
        summary: string;
        previewImage?: string | undefined;
        jobId: string;
        runtime: string;
    };
};
export declare function buildWebCredentialApprovalRequest({ approvalId, callId, args, modelNodeId, jobId, runtime, previewImage, candidateEntries, passkeyRequired, }?: {
    approvalId?: string;
    callId?: string;
    args?: Record<string, any>;
    modelNodeId?: string;
    jobId?: string;
    runtime?: string;
    previewImage?: string;
    candidateEntries?: any[];
    passkeyRequired?: boolean;
}): {
    kind: string;
    approvalCategory: string;
    requiresInput: boolean;
    question: string;
    detail: string;
    options: string[];
    modelNodeId: string;
    resolvedAnswer: string;
    pendingToolAction: {
        approvalId: string;
        callId: string;
        kind: string;
        category: string;
        requiresInput: boolean;
        hardBlocked: boolean;
        promotionEligible: boolean;
        passkeyRequired: boolean;
        url: string;
        targetOrigin: string;
        candidateEntries: any[];
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: {
            [x: string]: any;
        };
        inputSchema: {
            type: string;
            properties: {};
            required?: undefined;
        } | {
            type: string;
            properties: Record<string, any>;
            required: string[];
        };
        summary: string;
        previewImage?: string | undefined;
        jobId: string;
        runtime: string;
    };
};
export declare function nextWebCiteKey(existingSources?: any[]): string;
export declare function formatWebCitationSource({ url, title, text, runner, existingSources, }?: {
    url?: string;
    title?: string;
    text?: string;
    runner?: string;
    existingSources?: any[];
}): {
    citeKey: any;
    addedSources: any[];
    allSources: any[];
};
export declare function classifyToolTraceKind(toolName?: string): string;
export declare function normalizeTraceStep(raw?: Record<string, any>): {
    id: string;
    kind: string;
    toolName: string;
    slot: string;
    status: string;
    summary: string;
    durationMs: number;
    citeKeys: string[];
    ts: string;
};
export declare function appendTraceStep(existingList?: any[], nextRaw?: Record<string, any>, maxEntries?: number): {
    id: string;
    kind: string;
    toolName: string;
    slot: string;
    status: string;
    summary: string;
    durationMs: number;
    citeKeys: string[];
    ts: string;
}[];
//# sourceMappingURL=web-runner.d.ts.map