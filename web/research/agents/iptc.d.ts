/**
 * Interactive Stateful Programmatic Tool Calling (I-PTC, arXiv:2611.01446).
 *
 * Allows an agent to compose read-only tool calls in compact JavaScript loops,
 * filter/aggregate intermediate payloads before returning to the model context,
 * self-correct from errors inline, and persist JSON state across turns in a run.
 *
 * Pure, runtime-agnostic definitions & admission policies (zero Node/DOM globals).
 */
export declare const PTC_TOOL_NAME = "ptc_exec";
export declare const PTC_DEFAULT_TIMEOUT_MS = 8000;
export declare const PTC_MIN_TIMEOUT_MS = 1000;
export declare const PTC_MAX_TIMEOUT_MS = 15000;
export declare const PTC_MAX_CODE_CHARS = 24000;
export declare const PTC_DEFAULT_MAX_CALLS = 16;
export declare const PTC_MAX_CALLS_CAP = 24;
export declare const PTC_MAX_BATCH_SIZE = 6;
export declare const PTC_MAX_STATE_BYTES: number;
export declare const PTC_MAX_STDOUT_CHARS = 6000;
export declare const PTC_MAX_RESULT_CHARS = 12000;
export declare const PTC_MAX_VAR_VALUE_CHARS = 16000;
export declare const PTC_FORBIDDEN_NESTED_TOOLS: Set<string>;
export declare const PTC_BUILTIN_READ_TOOLS: Set<string>;
export interface PtcCodeHarnessBindingSpec {
    method: string;
    toolName: string;
    signature: string;
    description: string;
}
export declare const PTC_CODE_TOOL_BINDINGS: readonly PtcCodeHarnessBindingSpec[];
export interface PtcCodeCallOptions {
    sessionId?: string;
}
export interface PtcCodeHarnessApi {
    readonly sessionId: string;
    localize(query: string, opts?: PtcCodeCallOptions & {
        topK?: number;
        maxFiles?: number;
    }): Promise<any>;
    glob(pattern?: string, opts?: PtcCodeCallOptions & {
        dirPath?: string;
        maxResults?: number;
    }): Promise<any>;
    grep(pattern: string, opts?: PtcCodeCallOptions & {
        glob?: string;
        caseInsensitive?: boolean;
        includeSnippets?: boolean;
        contextLines?: number;
        maxResults?: number;
    }): Promise<any>;
    readFile(path: string, opts?: PtcCodeCallOptions & {
        startLine?: number;
        endLine?: number;
    }): Promise<any>;
    readFiles(paths: string[], opts?: PtcCodeCallOptions & {
        startLine?: number;
        endLine?: number;
    }): Promise<any[]>;
    diagnostics(path?: string, opts?: PtcCodeCallOptions): Promise<any>;
    diff(opts?: PtcCodeCallOptions): Promise<any>;
    lspSymbols(path: string, opts?: PtcCodeCallOptions): Promise<any>;
    lspHover(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
    lspDefinition(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
    lspReferences(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
    traceSymbol(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<{
        ok: boolean;
        path: string;
        line: number;
        column: number;
        hover: any;
        definition: any;
        references: any;
    }>;
}
export declare const PTC_EXEC_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            code: {
                type: string;
                description: string;
            };
            resetState: {
                type: string;
                description: string;
            };
            timeoutMs: {
                type: string;
                description: string;
            };
            initialVars: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export interface PtcValidatedArgs {
    ok: boolean;
    error?: string;
    code: string;
    resetState: boolean;
    timeoutMs: number;
    initialVars: Record<string, any>;
}
export interface PtcNestedAdmissionResult {
    allowed: boolean;
    policyBlocked?: boolean;
    requiresApproval?: boolean;
    reason?: string;
    layerLabel?: string;
}
export interface PtcCallTraceEntry {
    seq: number;
    toolName: string;
    ok: boolean;
    policyBlocked?: boolean;
    durationMs: number;
    error?: string;
}
/**
 * Normalize & size-bound a persistent JSON-serializable I-PTC state map.
 */
export declare function normalizePtcState(rawState: unknown, { maxBytes }?: {
    maxBytes?: number;
}): {
    state: Record<string, any>;
    bytes: number;
    truncated: boolean;
};
export declare function validatePtcExecArgs(rawArgs?: any): PtcValidatedArgs;
/**
 * Fail-closed gate for every nested `callTool(name, args)` inside `ptc_exec`.
 * Guarantees write/mutating, credential, VM-exec, recursive, and out-of-scope tools
 * cannot bypass human-in-the-loop approval or Progent/CaMeL/DLP policies.
 */
export declare function classifyPtcNestedToolAdmission(rawToolName?: string, rawArgs?: any, { mcpLookup, allowedConnectors, progentPolicy, ifcState, capabilityVars, racState, sessionId, runId, workspaceId, round, }?: {
    mcpLookup?: Map<string, any> | null;
    allowedConnectors?: any[];
    progentPolicy?: any;
    ifcState?: any;
    capabilityVars?: Record<string, any>;
    racState?: any;
    sessionId?: string;
    runId?: string;
    workspaceId?: string;
    round?: number;
}): PtcNestedAdmissionResult & {
    racViolationKind?: string;
    racRuleId?: string;
};
/**
 * Self-contained ESM script executed inside an isolated `node --permission` subprocess
 * (zero fs, zero child_process, zero worker_threads, empty env).
 * Protocol: parent writes one init NDJSON message on stdin containing { nonce, code, state, vars, maxCalls, maxBatch },
 * and replies to { nonce, type: 'tool_call', id, name, args } frames emitted on stdout.
 */
export declare function buildPtcSandboxWorkerSource(): string;
/**
 * Bound & sanitize all outputs returned from `ptc_exec` back to the LLM context.
 */
export declare function sanitizePtcExecutionResult({ ok, result, stdout, error, nextState, toolCallTrace, durationMs, resetState, }?: {
    ok?: boolean;
    result?: any;
    stdout?: string;
    error?: string;
    nextState?: Record<string, any>;
    toolCallTrace?: PtcCallTraceEntry[];
    durationMs?: number;
    resetState?: boolean;
}): {
    normalizedState: Record<string, any>;
    stateBytes: number;
    stateTruncated: boolean;
    flagged: boolean;
    plannerResult: {
        ok: boolean;
        result: any;
        resultTruncated?: boolean | undefined;
        stdout: string;
        error?: string | undefined;
        resetState: boolean;
        stateKeys: string[];
        stateBytes: number;
        stateTruncated?: boolean | undefined;
        toolCallsExecuted: number;
        toolCallTrace: {
            seq: number;
            toolName: string;
            ok: boolean;
            policyBlocked?: boolean | undefined;
            durationMs: number;
            error?: string | undefined;
        }[];
        durationMs: number;
    };
};
//# sourceMappingURL=iptc.d.ts.map