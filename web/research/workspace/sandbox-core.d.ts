/**
 * Pure browser WASM Sandbox core utilities:
 * - Gemini function declarations (`wasm_run_python`, `wasm_run_js`)
 * - Input validation & timeout clamping
 * - OPFS scratch path sanitization & LRU eviction planner
 * - Output sanitization (via `scanAndSanitizeInboundContent`) & SVG/table normalization
 * - Client-tool pause/resume request builders & starter study snippets
 */
export declare const SANDBOX_TOOL_NAMES: Set<string>;
export declare const VM_WORKSPACE_TOOL_NAMES: Set<string>;
export declare const ALL_SANDBOX_TOOL_NAMES: Set<string>;
export declare const VM_EXEC_ALLOWED_COMMANDS: Set<string>;
export declare const VM_DEV_EXEC_ALLOWED_COMMANDS: Set<string>;
export declare const DEV_EXEC_BLOCKED_PATTERNS: RegExp[];
export declare const SANDBOX_LANGUAGES: Set<string>;
export declare const SANDBOX_CACHE_NAME = "aikb-wasm-runtime-v1";
export declare const SANDBOX_AUTO_RUN_STORAGE_KEY = "aikb_sandbox_auto_run_v1";
export declare const SANDBOX_MIN_TIMEOUT_MS = 1000;
export declare const SANDBOX_MAX_TIMEOUT_MS = 15000;
export declare const SANDBOX_DEFAULT_TIMEOUT_MS = 8000;
export declare const SANDBOX_MAX_CODE_CHARS = 32000;
export declare const SANDBOX_MAX_STDOUT_CHARS = 16000;
export declare const SANDBOX_MAX_FILES = 16;
export declare const SANDBOX_MAX_THREAD_DIRS = 5;
export declare const SANDBOX_MAX_SCRATCH_BYTES: number;
export declare const SANDBOX_MAX_INPUT_FILES_BYTES: number;
export interface SandboxTableData {
    columns: string[];
    rows: string[][];
}
export interface SanitizedSandboxResult {
    ok: boolean;
    language: string;
    stdout: string;
    stderr: string;
    returnValue: string;
    sanitizedStdout: string;
    tableData: SandboxTableData | null;
    svgOutput: string;
    filesCreated: string[];
    durationMs: number;
    flagged: boolean;
    error?: string;
}
export declare const SANDBOX_STARTER_SNIPPETS: {
    id: string;
    label: string;
    language: string;
    title: string;
    code: string;
}[];
export declare function getPackSandboxSnippets(pack?: Record<string, any> | null): any[];
export declare function isSandboxTool(name?: string): boolean;
export declare function isVmWorkspaceTool(name?: string): boolean;
export declare function isAnySandboxTool(name?: string): boolean;
export declare const SERVER_ESCALATION_TOOL_NAMES: Set<string>;
export declare function shouldEscalateSandboxTool({ toolName, code, args, isAutonomous, isBackground, sandboxMode, autoRun, hasOpenTab, }?: {
    toolName?: string;
    code?: string;
    args?: Record<string, any>;
    isAutonomous?: boolean;
    isBackground?: boolean;
    sandboxMode?: string;
    autoRun?: boolean;
    hasOpenTab?: boolean;
}): {
    escalate: boolean;
    tier: string;
    reason: string;
    detectedPackages: string[];
};
export declare function normalizeSandboxLanguage(raw?: string): string;
export declare function getSandboxLanguageForTool(toolName?: string): string;
export declare function clampSandboxTimeout(rawMs: unknown): number;
export declare function sanitizeScratchThreadId(rawId?: string): string;
export declare function sanitizeScratchFilename(rawName?: string): string;
export declare function normalizeWorkspaceRelPath(rawPath?: string, { allowEmpty }?: {
    allowEmpty?: boolean | undefined;
}): string | null;
export declare function getSandboxToolDeclarations({ includeVmTools }?: {
    includeVmTools?: boolean;
}): {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            code: {
                type: string;
                description: string;
            };
            inputFiles: {
                type: string;
                description: string;
            };
            timeoutMs: {
                type: string;
                description: string;
            };
            dirPath?: undefined;
            maxChars?: undefined;
            content?: undefined;
            path?: undefined;
            oldText?: undefined;
            newText?: undefined;
            command?: undefined;
            args?: undefined;
            cwd?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            code?: undefined;
            inputFiles?: undefined;
            dirPath: {
                type: string;
                description: string;
            };
            maxChars?: undefined;
            content?: undefined;
            path?: undefined;
            oldText?: undefined;
            newText?: undefined;
            command?: undefined;
            args?: undefined;
            cwd?: undefined;
            timeoutMs?: undefined;
        };
        required?: undefined;
    } | {
        type: string;
        properties: {
            code?: undefined;
            inputFiles?: undefined;
            dirPath?: undefined;
            path: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
            content?: undefined;
            oldText?: undefined;
            newText?: undefined;
            command?: undefined;
            args?: undefined;
            cwd?: undefined;
            timeoutMs?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            code?: undefined;
            inputFiles?: undefined;
            dirPath?: undefined;
            maxChars?: undefined;
            path: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                description: string;
            };
            oldText?: undefined;
            newText?: undefined;
            command?: undefined;
            args?: undefined;
            cwd?: undefined;
            timeoutMs?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            code?: undefined;
            inputFiles?: undefined;
            dirPath?: undefined;
            maxChars?: undefined;
            content?: undefined;
            path: {
                type: string;
                description: string;
            };
            oldText: {
                type: string;
                description: string;
            };
            newText: {
                type: string;
                description: string;
            };
            command?: undefined;
            args?: undefined;
            cwd?: undefined;
            timeoutMs?: undefined;
        };
        required: string[];
    } | {
        type: string;
        properties: {
            code?: undefined;
            inputFiles?: undefined;
            dirPath?: undefined;
            maxChars?: undefined;
            content?: undefined;
            path?: undefined;
            oldText?: undefined;
            newText?: undefined;
            command: {
                type: string;
                description: string;
            };
            args: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            cwd: {
                type: string;
                description: string;
            };
            timeoutMs: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
}[];
export declare function getSandboxToolSchema(toolName?: string): {
    type: string;
    properties: {};
    required?: undefined;
} | {
    type: string;
    properties: Record<string, any>;
    required: string[];
};
export declare function validateSandboxArgs(toolName?: string, rawArgs?: Record<string, any>): Record<string, any>;
export declare function validateVmToolArgs(toolName?: string, rawArgs?: Record<string, any>): Record<string, any>;
export declare function buildSandboxClientToolRequest({ approvalId, callId, toolName, args, modelNodeId, jobId, runtime, }?: {
    approvalId?: string;
    callId?: string;
    toolName?: string;
    args?: Record<string, any>;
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
        isClientSandbox: boolean;
        language: string;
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
        jobId: string;
        runtime: string;
    };
};
export declare function sanitizeSvgMarkup(rawSvg?: string): string;
export declare function parseSandboxTableData(raw: unknown): SandboxTableData | null;
export declare function sanitizeSandboxResult(rawResult?: Record<string, any>, { toolName, language }?: {
    toolName?: string;
    language?: string;
}): SanitizedSandboxResult;
export declare function planOpfsScratchEviction(entries?: Array<{
    threadId?: string;
    lastUsedMs?: number;
    bytes?: number;
}>, { activeThreadId, maxThreads, maxTotalBytes, }?: {
    activeThreadId?: string;
    maxThreads?: number;
    maxTotalBytes?: number;
}): string[];
export declare function buildSavedSandboxArtifact({ title, language, code, result, threadTitle, }?: {
    title?: string;
    language?: string;
    code?: string;
    result?: Record<string, any> | null;
    threadTitle?: string;
}): {
    id: string;
    title: string;
    type: string;
    artifactKey: string;
    content: string;
    sourceLabel: string;
    sandboxSnapshot: {
        language: string;
        code: string;
    };
};
//# sourceMappingURL=sandbox-core.d.ts.map